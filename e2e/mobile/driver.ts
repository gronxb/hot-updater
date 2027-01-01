import type { Device, OpenAppOptions } from "@e2e-dev/mobile";
import { expect } from "e2e";
import type { Locator, Screen } from "e2e";

import type { ControlClient, JsonObject } from "../shared/control-client.ts";
import type {
  ScenarioAppDriver,
  AssertTextOptions,
  ControlOptions,
  LaunchOptions,
} from "../shared/scenarios/types.ts";
import {
  E2E_SCREEN_URLS,
  TEST_ID_SCREEN_PATHS,
} from "../shared/screen-routes/index.js";
import type { E2eTargetFixture } from "../shared/target-fixtures.ts";
import type { IosAlert } from "./ios-alert.ts";
import { isIosLinkMaybeSent, isIosLinkNotSent } from "./ios-link-timeout.ts";

const inputFields: Record<string, string> = {
  "cohort-input": "cohortInput",
  "runtime-channel-input": "runtimeChannelInput",
};
const actionFields: Record<string, string> = {
  "action-activate-remote-config": "updateActionResult",
  "action-apply-captured-update": "updateActionResult",
  "action-apply-captured-update-in-background": "updateActionResult",
  "action-apply-cohort-input": "cohortActionResult",
  "action-capture-current-channel-update": "updateActionResult",
  "action-fetch-and-activate-remote-config": "updateActionResult",
  "action-fetch-remote-config": "updateActionResult",
  "action-install-current-channel-update": "updateActionResult",
  "action-install-fingerprint-update": "updateActionResult",
  "action-install-runtime-channel-update": "updateActionResult",
  "action-reset-runtime-channel": "channelActionResult",
  "action-restore-initial-cohort": "cohortActionResult",
  "action-set-cohort-qa": "cohortActionResult",
};
const resultFields: Record<string, string> = {
  "channel-action-result": "channelActionResult",
  "cohort-action-result": "cohortActionResult",
  "update-action-result": "updateActionResult",
};

// An action route has started once its result leaves idle; the control
// client's own screen-state wait then allows a minute for the result.
const ROUTE_START_TIMEOUT_MS = 60_000;

// Scenarios list alternatives a result may contain; any one satisfies them.
// Each is normalized the way the SDK normalizes the text it is matched against.
function containsAnyOf(texts: readonly string[]): string | RegExp {
  const normalized = texts.map((text) => text.replace(/\s+/gu, " ").trim());
  if (normalized.length === 0)
    throw new Error("A text assertion needs at least one expected value");
  if (normalized.length === 1) return normalized[0]!;
  return new RegExp(
    normalized
      .map((text) => text.replace(/[$()*+.?[\\\]^{|}]/g, "\\$&"))
      .join("|"),
  );
}

// The runner cancels an attempt's SDK steps with this code on a timeout or an
// interrupt; such a step says nothing about the app.
function isCancelledStep(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { code?: unknown }).code === "CANCELLED"
  );
}

type DriverOptions = {
  readonly client: Pick<
    ControlClient,
    "postJson" | "readScreenStateField" | "runJob" | "waitForScreenStateField"
  >;
  readonly device: Pick<Device, "home" | "openApp" | "openLink">;
  readonly screen: Pick<Screen, "getByTestId" | "getByRole" | "getByText">;
  /** How the target's app shows a test ID; `screen-routes` by default. */
  readonly ui?: E2eTargetFixture["ui"];
  readonly iosAlert: { get(): Promise<IosAlert | null> };
  readonly appId: string;
  readonly launchArguments?: string[];
  readonly platform: "ios" | "android";
  readonly signal: AbortSignal;
  readonly initialValues?: JsonObject;
};

export class MobileAppDriver implements ScenarioAppDriver {
  private readonly options: DriverOptions;
  private readonly values: JsonObject;
  private activeScreenPath?: string;
  private backgrounded = false;
  private pendingRecovery?: "crash" | "reload";
  private pendingLaunchFailure = false;
  private verifiedLaunchFailures = 0;
  private caughtLinkTimeouts = 0;

  get expectedLaunchFailures() {
    return this.verifiedLaunchFailures;
  }

  get expectedLinkTimeouts() {
    return this.caughtLinkTimeouts;
  }

  get platform() {
    return this.options.platform;
  }

  constructor(options: DriverOptions) {
    this.options = options;
    this.values = { ...options.initialValues };
  }

  private get usesControlSelector() {
    return this.options.ui === "control-selector";
  }

  async assertText(
    stage: string,
    testID: string,
    contains: string | readonly string[],
    options: AssertTextOptions = {},
  ) {
    await this.runStage(stage, async () => {
      const resolved = this.resolve(contains);
      const expected = (Array.isArray(resolved) ? resolved : [resolved]).map(
        String,
      );
      const field = resultFields[testID];
      if (options.exactText && field) {
        await this.options.client.waitForScreenStateField(
          `${stage}: wait ${field} exact`,
          field,
          {
            expectedValue: expected[0],
            rejectValues: ["idle"],
            rejectSubstrings: [" -> checking"],
          },
        );
      }
      const target = await this.openScreen(testID, options.ensureForeground);
      this.options.signal.throwIfAborted();
      // The matcher waits up to config.assertionTimeout for one visible node
      // with the text, so no separate visibility check runs first.
      await (options.exactText
        ? expect(target).toHaveText(
            this.usesControlSelector
              ? `${testID}: ${expected[0]}`
              : expected[0]!,
          )
        : expect(target).toContainText(containsAnyOf(expected)));
    });
  }

  async background(stage: string) {
    await this.runStage(stage, async () => {
      this.options.signal.throwIfAborted();
      await this.options.device.home();
      this.backgrounded = true;
      // The next screen opens its route again, which brings the app forward.
      this.activeScreenPath = undefined;
    });
  }

  async control(
    stage: string,
    pathName: string,
    body?: JsonObject,
    options: ControlOptions = {},
  ) {
    await this.runStage(stage, async () => {
      const resolved = this.resolve(body) as JsonObject | undefined;
      const client = this.options.client;
      const result = await (pathName.startsWith("/e2e/jobs/")
        ? client.runJob(stage, pathName, resolved)
        : client.postJson(stage, pathName, resolved));
      Object.assign(this.values, result);
      for (const [source, target] of Object.entries(
        options.saveResultFieldsAs ?? {},
      )) {
        if (Object.hasOwn(result, source)) this.values[target] = result[source];
      }
      if (options.saveResultAs) {
        const value =
          result[options.saveResultAs] ??
          result.bundleId ??
          result.builtInBundleId;
        if (typeof value === "string")
          this.values[options.saveResultAs] = value;
      }
      // Observe native recovery before any navigation can start a dead app.
      // A crash after main's launch monitoring ends the app with nothing to
      // restart it: its proved exit is the evidence.
      if (
        (this.pendingRecovery === "crash" &&
          (pathName === "/e2e/wait-for-crash-recovery" ||
            pathName === "/e2e/jobs/wait-for-app-exit")) ||
        (this.pendingRecovery === "reload" &&
          pathName === "/e2e/jobs/wait-for-metadata" &&
          resolved?.verificationPending === false)
      ) {
        if (this.pendingLaunchFailure) this.verifiedLaunchFailures += 1;
        this.pendingLaunchFailure = false;
        this.pendingRecovery = undefined;
        this.activeScreenPath = undefined;
      }
    });
  }

  async launch(stage: string, options: LaunchOptions = {}) {
    await this.runStage(stage, async () => {
      const launchState = await this.options.client.postJson(
        `${stage}: prepare launch`,
        "/e2e/prepare-app-launch",
        {},
      );
      const recovering = options.expectCrash || options.allowDisconnect;
      this.pendingLaunchFailure = false;
      this.pendingRecovery = options.expectCrash
        ? "crash"
        : options.allowDisconnect
          ? "reload"
          : undefined;
      try {
        await this.openApp({
          relaunch: !(
            this.options.platform === "android" &&
            launchState.alreadyFocused &&
            !recovering
          ),
        });
      } catch (error) {
        this.options.signal.throwIfAborted();
        if (!recovering || isCancelledStep(error)) throw error;
        this.pendingLaunchFailure = true;
        // The next control assertions must establish recovery; no UI action is
        // permitted to hide this disconnect by opening the app again.
        console.log(`[e2e-launch:awaiting-recovery] ${String(error)}`);
      }
      if (!recovering) await this.waitForStartupCheck(stage, launchState);
    });
  }

  async reload(stage: string) {
    await this.runStage(stage, async () => {
      await this.options.client.postJson(
        `${stage}: terminate app`,
        "/e2e/terminate-app",
        {},
      );
      const launchState = await this.options.client.postJson(
        `${stage}: prepare launch`,
        "/e2e/prepare-app-launch",
        {},
      );
      await this.openApp({ relaunch: true });
      await this.waitForStartupCheck(stage, launchState);
    });
  }

  async resetAppState(stage: string) {
    await this.runStage(stage, async () => {
      await this.options.client.postJson(
        `${stage}: reset local app state`,
        "/e2e/reset-local-app-state",
        {},
      );
      const launchState = await this.options.client.postJson(
        `${stage}: prepare launch`,
        "/e2e/prepare-app-launch",
        {},
      );
      await this.openApp({ relaunch: true });
      await this.waitForStartupCheck(stage, launchState);
    });
  }

  async tap(stage: string, testID: string) {
    await this.runStage(stage, async () => {
      const field = actionFields[testID];
      if (field) {
        await this.options.client.postJson(
          `${stage}: reset ${field}`,
          "/e2e/screen-state",
          { [field]: "idle" },
        );
        const action = await this.openScreen(testID, true, true);
        if (this.usesControlSelector) await action.tap();
        else if (this.options.platform === "ios") {
          await this.acceptAppLinkUntil(async () => {
            const value = await this.options.client.readScreenStateField(field);
            return value !== undefined && value !== "idle";
          }, ROUTE_START_TIMEOUT_MS);
        }
        await this.options.client.waitForScreenStateField(
          `${stage}: wait ${field}`,
          field,
          { rejectValues: ["idle"], rejectSubstrings: [" -> checking"] },
        );
        return;
      }
      const target = await this.findVisible(testID);
      this.options.signal.throwIfAborted();
      await target.tap();
      if (testID === "action-reload-app") this.activeScreenPath = undefined;
    });
  }

  async terminate(stage: string) {
    await this.runStage(stage, async () => {
      await this.options.client.postJson(stage, "/e2e/terminate-app", {});
      this.activeScreenPath = undefined;
    });
  }

  async typeText(stage: string, testID: string, text: string) {
    await this.runStage(stage, async () => {
      const resolved = String(this.resolve(text));
      const target = await this.findVisible(testID);
      this.options.signal.throwIfAborted();
      try {
        await target.fill(resolved);
      } catch (error) {
        // React Native 0.74's Android ReactEditText overrides requestFocus() to
        // return isFocused() without taking focus, so AccessibilityNodeInfo
        // ACTION_FOCUS returns false until the field is tapped first.
        if (
          this.options.platform !== "android" ||
          !(error instanceof Error) ||
          !/Field focus was refused/i.test(error.message)
        ) {
          throw error;
        }
        await target.tap();
        this.options.signal.throwIfAborted();
        await target.fill(resolved);
      }
      const field = inputFields[testID];
      if (field && this.usesControlSelector) {
        await this.options.client.waitForScreenStateField(
          `${stage}: wait for app input`,
          field,
          { expectedValue: resolved },
        );
      } else if (field) {
        await this.options.client.postJson(
          `${stage}: patch ${field}`,
          "/e2e/screen-state",
          { [field]: resolved },
        );
      }
    });
  }

  async verifyConsoleInsights(sinceMs: number) {
    this.options.signal.throwIfAborted();
    if (this.pendingRecovery)
      throw new Error("Native recovery evidence is missing");
    const evidence = await this.options.client.postJson(
      "verify Console Insights",
      "/e2e/verify-console-insights",
      { sinceMs },
    );
    console.log(`[e2e-console-insights] ${JSON.stringify(evidence)}`);
    return evidence;
  }

  /**
   * A `control-selector` app shows one control at a time, named by its test
   * ID, with native text and textbox roles and no testID routes.
   */
  private async openSelectedControl(testID: string, ensureForeground: boolean) {
    const screen = this.options.screen;
    if (ensureForeground && this.activeScreenPath !== testID) {
      if (this.backgrounded) await this.openApp({ relaunch: false });
      const diagnostics = screen.getByText("Diagnostics", { exact: true });
      const select = screen.getByText("Open control", { exact: true });
      try {
        await diagnostics.tap();
      } catch (error) {
        // After a long cold Xcode build, agent-device's first iOS XCTest runner
        // connection can drain or time out before reconnecting cleanly on the next tap.
        if (
          this.options.platform !== "ios" ||
          !(error instanceof Error) ||
          !/Runner session became terminal during connect|Daemon request timed out/i.test(
            error.message,
          )
        )
          throw error;
        console.warn(
          `[e2e-driver:ios-tap-reconnect] reconnecting Diagnostics tap after transient runner error: ${error.message}`,
        );
        this.options.signal.throwIfAborted();
        await diagnostics.tap();
      }
      // Opening the selector is idempotent. A focus change can consume the
      // first tap while Android dismisses the previous field's keyboard.
      await expect
        .poll(
          async () => {
            if (await select.isVisible()) return true;
            this.options.signal.throwIfAborted();
            await diagnostics.tap();
            return select.isVisible();
          },
          { timeout: 30_000 },
        )
        .toBe(true);
      await screen.getByRole("textbox").fill(testID);
      await screen.getByText("Open control", { exact: true }).tap();
      this.activeScreenPath = testID;
    }
    if (Object.hasOwn(inputFields, testID)) return screen.getByRole("textbox");
    if (testID.startsWith("action-"))
      return screen.getByText(testID, { exact: true });
    return screen.getByText(`${testID}: `, { exact: false });
  }

  private async findVisible(testID: string): Promise<Locator> {
    const target = await this.openScreen(testID);
    this.options.signal.throwIfAborted();
    await expect(target).toBeVisible();
    return target;
  }

  // Brings the screen that shows testID forward and returns a locator for its
  // visible node, without waiting for it.
  private async openScreen(
    testID: string,
    ensureForeground = true,
    alwaysOpen = false,
  ): Promise<Locator> {
    this.options.signal.throwIfAborted();
    if (this.pendingRecovery)
      throw new Error("Native recovery must be verified before UI interaction");
    if (this.usesControlSelector)
      return this.openSelectedControl(testID, ensureForeground);
    const screenPath =
      (TEST_ID_SCREEN_PATHS as Record<string, string>)[testID] ?? "ready";
    let openedLink = false;
    if (ensureForeground) {
      const opensRoute = alwaysOpen || this.activeScreenPath !== screenPath;
      // An app-bound Android link already brings the selected app forward.
      if (this.options.platform === "android" && !opensRoute)
        await this.openApp({ relaunch: false });
      if (opensRoute) {
        this.options.signal.throwIfAborted();
        await this.openRouteLink(
          (E2E_SCREEN_URLS as Record<string, string>)[screenPath],
        );
        openedLink = true;
        this.activeScreenPath = screenPath;
      }
    }
    const target = this.options.screen.getByTestId(testID, { visible: true });
    // Mapped action routes execute on entry. Their control-plane result wait
    // observes progress without foregrounding an app that may be restarting.
    if (alwaysOpen) return target;
    if (openedLink && this.options.platform === "ios")
      await this.acceptAppLinkUntil(() => target.isVisible());
    return target;
  }

  // A slow Simulator does not fail a route by itself. A link that was never sent
  // goes out once more. One that may have arrived is not sent again, since an
  // action route runs on entry: the caller's wait for the route decides, and fails
  // as it would have if the link never got through.
  private async openRouteLink(url: string) {
    const open = () =>
      this.options.device.openLink(url, { app: this.options.appId });
    try {
      await open();
    } catch (error) {
      if (this.options.platform !== "ios") throw error;
      const message = String(error);
      const maybeSent = isIosLinkMaybeSent(message);
      if (!maybeSent && !isIosLinkNotSent(message)) throw error;
      // The SDK recorded the failed step; the run's result accepts this many.
      this.caughtLinkTimeouts += 1;
      if (maybeSent) {
        console.log(`[e2e-link:maybe-sent] ${url} ${message}`);
        return;
      }
      console.log(`[e2e-link:resend] ${url} ${message}`);
      this.options.signal.throwIfAborted();
      await open();
    }
  }

  // iOS may ask to open a route in the app first. The poll only reads
  // (whether the route got through, else the system alert) so no step fails
  // and recovers inside it. A read that throws ends the poll and is rethrown
  // as is; the expected dialog is accepted once, after the poll, and any
  // other alert fails at once.
  private async acceptAppLinkUntil(
    routed: () => Promise<boolean>,
    timeout?: number,
  ) {
    let outcome = null as { alert?: IosAlert; error?: unknown } | null;
    await expect
      .poll(
        async () => {
          try {
            this.options.signal.throwIfAborted();
            if (await routed()) outcome = {};
            else {
              const alert = await this.options.iosAlert.get();
              if (alert) outcome = { alert };
            }
          } catch (error) {
            outcome = { error };
          }
          return outcome !== null;
        },
        {
          ...(timeout === undefined ? {} : { timeout }),
          message: "the iOS route neither opened nor asked to open the app",
        },
      )
      .toBe(true);
    this.options.signal.throwIfAborted();
    if (outcome?.error !== undefined) throw outcome.error;
    if (outcome?.alert) await this.acceptAppLinkAlert(outcome.alert);
  }

  private async acceptAppLinkAlert(alert: IosAlert) {
    // The native getter observes SpringBoard without activating the AUT.
    // Only these English/Korean app-open dialogs are supported; other prompts
    // stay visible and fail the scenario instead of granting a permission.
    const koreanTitle = /^[“‘"]HotUpdaterExample[”’"]에서 열겠습니까\?$/;
    // agent-device 0.21.44's preferredAlertTitle filters scroll-bar labels in
    // English only. Its Korean descendant label is not the alert's root name;
    // prove the expected app against the exact root locator before tapping.
    const reportedScrollBar = alert.title === "수직 스크롤 막대, 1페이지";
    const korean = koreanTitle.test(alert.title) || reportedScrollBar;
    const english =
      /^Open (?:this page )?in [“‘"]HotUpdaterExample[”’"]\?$/.test(
        alert.title,
      );
    const affirmative = korean ? "열기" : "Open";
    const negative = korean ? "취소" : "Cancel";
    if (
      (!korean && !english) ||
      alert.buttons.length !== 2 ||
      !alert.buttons.includes(affirmative) ||
      !alert.buttons.includes(negative)
    ) {
      throw new Error(
        `Unexpected iOS alert blocks the app link: ${alert.title}`,
      );
    }
    await this.options.screen
      .getByRole("alert", reportedScrollBar ? koreanTitle : alert.title)
      .getByRole("button", affirmative)
      .tap();
  }

  private async waitForStartupCheck(stage: string, launchState: JsonObject) {
    const epoch = launchState.startupCheckEpoch;
    if (typeof epoch !== "string" || !epoch) {
      throw new Error(
        "Prepare app launch did not return a startup check epoch",
      );
    }
    await this.options.client.waitForScreenStateField(
      `${stage}: wait startup check`,
      "startupCheckSettledEpoch",
      { expectedValue: epoch },
    );
  }

  private async openApp(options: OpenAppOptions) {
    this.options.signal.throwIfAborted();
    if (options.relaunch) this.activeScreenPath = undefined;
    // A relaunch of the pinned app carries the target's launchArguments.
    await this.options.device.openApp(this.options.appId, {
      ...options,
      ...(this.options.launchArguments
        ? { launchArguments: this.options.launchArguments }
        : {}),
    });
    this.backgrounded = false;
  }

  private resolve(value: unknown): unknown {
    if (typeof value === "string") {
      if (value.startsWith("$") && value.indexOf("$", 1) === -1)
        return this.value(value.slice(1));
      return value.replace(/\$([A-Za-z0-9_]+)/g, (_, key: string) =>
        String(this.value(key)),
      );
    }
    if (Array.isArray(value)) return value.map((item) => this.resolve(item));
    if (value && typeof value === "object")
      return Object.fromEntries(
        Object.entries(value).map(([key, item]) => [key, this.resolve(item)]),
      );
    return value;
  }

  private value(key: string) {
    if (!Object.hasOwn(this.values, key))
      throw new Error(`Missing scenario value: ${key}`);
    return this.values[key];
  }

  private async runStage(stage: string, operation: () => Promise<void>) {
    this.options.signal.throwIfAborted();
    console.log(`[e2e-stage:start] ${stage}`);
    try {
      await operation();
      this.options.signal.throwIfAborted();
      console.log(`[e2e-stage:done] ${stage}`);
    } catch (error) {
      console.log(`[e2e-stage:failed] ${stage}`);
      throw error;
    }
  }
}
