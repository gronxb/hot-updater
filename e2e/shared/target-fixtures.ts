import type { ScenarioAppDriver } from "./scenarios/types.ts";
import type { E2eTarget } from "./targets.ts";

/**
 * What the shared controller, driver and scenario runner ask a target about
 * its app, instead of checking the target's name. Each runtime a target
 * declares in its `e2e.json` has one, and `e2eTargetFixture` is the only
 * place that selects it.
 */
export type E2eTargetFixture = {
  /** The format of the images the control server writes for a deploy. */
  readonly imageFormat: "bmp" | "png";
  /**
   * How a Bundle's manifest names a fixture image: after its source path,
   * so a replaced image keeps its path, or after its contents, so each
   * Bundle has its own path for it and the control server finds it by hash.
   */
  readonly imageManifestPaths: "source-path" | "content";
  /**
   * Which of an update's files the app's built-in bundle carries, for a store
   * install's first update to reuse instead of downloading. With
   * `update-files`, a scenario names the few files the built-in bundle can't
   * give, and the reuse of every other is asserted. With `none`, the first
   * update downloads every file its manifest lists but a patched entry.
   */
  readonly builtInBundleCarries: "update-files" | "none";
  /** How the control server rewrites `src/e2eApp/patchSurface.ts`. */
  readonly patchSurface: {
    /** The expression the crash guard reads the running Bundle's ID with. */
    readonly runningBundleIdExpression: string;
    /**
     * The crash guard's lines that fail a Bundle after it shows content and
     * past the launch's monitoring.
     */
    postContentCrash(input: {
      bundleIdExpression: string;
      delayMs: number;
      logPrefix: string;
    }): string[];
    /**
     * The deploy asset guard that makes the bundler ship `images`, followed by
     * `lines`.
     */
    deployAssetGuard(
      images: readonly string[],
      guard: { start: string; end: string },
      lines: readonly string[],
    ): string;
    /**
     * Lines of the deploy asset guard that make an update need native code
     * the app's build doesn't have, so its release targets another native
     * build. Null when the target's updates carry no native target.
     */
    readonly otherNativeTarget: readonly string[] | null;
  };
  /**
   * The post-content fatal writes a crash marker that charges the running
   * Bundle without rolling it back before the process exits, and the exit
   * wait asserts it.
   */
  readonly postContentFatalPersistsCrashMarker: boolean;
  /** The host the app reaches the control server at. */
  readonly controlHost: "localhost" | "127.0.0.1";
  /**
   * A native launch from the control server (`simctl launch`, `am start`)
   * carries the run's launch arguments, because the app reads its
   * configuration from them at every start.
   */
  readonly nativeLaunchCarriesArguments: boolean;
  /** Launch arguments the app reads besides the shared runtime URLs. */
  launchValues(
    runtimeConfigUrl: string,
    env: NodeJS.ProcessEnv,
  ): Record<string, string | undefined>;
  readonly android: {
    /** The logcat tag of the app's JavaScript logs. */
    readonly appLogTag: string;
    /** The logcat filters, besides Hot Updater's own, of its restart logs. */
    readonly restartLogFilters: readonly string[];
    /**
     * The log lines, any of which after the launch's marker proves a native
     * restart: an update's reload, and main's crash recovery.
     */
    readonly restartEvidence: {
      readonly reloaded: readonly string[];
      readonly recovered: readonly string[];
    };
  };
  /**
   * The app's own evidence, beyond a background state with no foreground
   * scene, that a headless launch showed no UI.
   */
  headlessLaunchShowsNoUi(observation: { windows: number }): boolean;
  /**
   * Where an iOS build keeps its MIN_BUNDLE_ID: compiled into its Mach-O
   * files, or in its Info.plist.
   */
  readonly iosMinBundleIdIn: "executable" | "info-plist";
  /**
   * The bundler names an asset after its module's real path in the checkout,
   * so a dependency outside the checkout gives the OTA asset paths the native
   * build never packaged.
   */
  readonly assetPathsFollowCheckout: boolean;
  /**
   * How the driver reaches a test ID:
   * - `screen-routes`: a deep link opens the screen that shows it, found by
   *   `testID`; an action route runs on entry, and the control server writes
   *   an input's value to the screen state.
   * - `control-selector`: the Diagnostics screen opens one control named by
   *   its test ID, found by text and role; an action is tapped, an input
   *   reports its own value, and a value reads `<testID>: <value>`.
   */
  readonly ui: "screen-routes" | "control-selector";
  /** Checks of the app's own that run after a scenario, by scenario name. */
  readonly afterScenario: Readonly<
    Partial<Record<string, (app: ScenarioAppDriver) => Promise<void>>>
  >;
};

const ANDROID_NATIVE_RESTART_MESSAGE =
  "Started restart trampoline to apply update bundle";
const ANDROID_WATCHDOG_RESTART_MESSAGE =
  "Recovery watchdog detected crash marker, relaunching app";

/** The React Native examples, the brownfield host's included. */
export const reactNativeFixture: E2eTargetFixture = {
  imageFormat: "bmp",
  imageManifestPaths: "source-path",
  builtInBundleCarries: "update-files",
  patchSurface: {
    runningBundleIdExpression: "hotUpdater.getManifest().bundleId",
    postContentCrash: ({ bundleIdExpression, delayMs, logPrefix }) => [
      // Its own update check fails, as a bundle whose update flow
      // is broken: a fix reaches it only through a native check.
      // The SDK sends it with `fetch`, or on Android with
      // XMLHttpRequest, so both refuse the catalog request.
      "    const E2E_FETCH = globalThis.fetch;",
      "    globalThis.fetch = (input, init) => {",
      '      const url = typeof input === "string" ? input : String(input && input.url ? input.url : input);',
      '      if (url.includes("/release-catalogs/")) {',
      '        return Promise.reject(new Error("hot-updater e2e broken update check"));',
      "      }",
      "      return E2E_FETCH(input, init);",
      "    };",
      '    if (typeof globalThis.XMLHttpRequest === "function") {',
      "      const E2E_XHR_OPEN = globalThis.XMLHttpRequest.prototype.open;",
      "      globalThis.XMLHttpRequest.prototype.open = function (method, url, ...rest) {",
      '        if (String(url).includes("/release-catalogs/")) {',
      '          throw new Error("hot-updater e2e broken update check");',
      "        }",
      "        return E2E_XHR_OPEN.call(this, method, url, ...rest);",
      "      };",
      "    }",
      // A timer's fatal leaves React and promises; the log line
      // goes out first, so the exit wait can tell it apart.
      "    setTimeout(() => {",
      `      console.log(${JSON.stringify(logPrefix)} + ${bundleIdExpression});`,
      "      setTimeout(() => {",
      '        throw new Error("hot-updater e2e post-content crash bundle");',
      "      }, 500);",
      `    }, ${delayMs});`,
    ],
    // Metro discovers an image through `require` inside the patch surface's
    // function.
    deployAssetGuard: (images, guard, lines) =>
      [
        guard.start,
        ...images.map(
          (image) =>
            `  void Image.resolveAssetSource(require(${JSON.stringify(image)}));`,
        ),
        ...lines,
        `  ${guard.end}`,
      ].join("\n"),
    otherNativeTarget: null,
  },
  postContentFatalPersistsCrashMarker: false,
  controlHost: "localhost",
  nativeLaunchCarriesArguments: false,
  launchValues: () => ({}),
  android: {
    appLogTag: "ReactNativeJS",
    restartLogFilters: [],
    restartEvidence: {
      reloaded: [
        ANDROID_NATIVE_RESTART_MESSAGE,
        ANDROID_WATCHDOG_RESTART_MESSAGE,
      ],
      recovered: [
        ANDROID_NATIVE_RESTART_MESSAGE,
        ANDROID_WATCHDOG_RESTART_MESSAGE,
      ],
    },
  },
  // No foreground scene is the React Native examples' evidence; their
  // window count is not checked.
  headlessLaunchShowsNoUi: () => true,
  iosMinBundleIdIn: "executable",
  assetPathsFollowCheckout: true,
  ui: "screen-routes",
  afterScenario: {},
};

// An OTA image the binary also packages decodes from the update's own file.
const assertNitroOtaImageDecodes =
  (stage: string) => (app: ScenarioAppDriver) =>
    app.assertText(stage, "runtime-ota-image", "64x64", { exactText: true });

/** The Nitro UI example, `examples/nitro-ui`. */
export const nitroUiFixture: E2eTargetFixture = {
  // Nitro UI's bundler packages PNG, JPEG and WebP images, and no BMP.
  imageFormat: "png",
  imageManifestPaths: "content",
  // Its Release build packages no file an update lists: images go to the
  // asset catalog and the Android resources, where only the image module
  // finds them.
  builtInBundleCarries: "none",
  patchSurface: {
    runningBundleIdExpression: "runningBundleId",
    // Nitro UI has no Release JavaScript fatal path, so the example's QAHost
    // raises a native fatal.
    postContentCrash: ({ bundleIdExpression, delayMs }) => [
      `    crashAfterContent(${bundleIdExpression}, ${delayMs});`,
    ],
    // Nitro UI ships the images a bundle imports and uses, from the patch
    // surface's top level.
    deployAssetGuard: (images, guard, lines) => {
      const names = images.map((_, index) => `e2eDeployImage${index}`);
      return [
        guard.start,
        ...images.map(
          (image, index) =>
            `import ${names[index]} from ${JSON.stringify(image)};`,
        ),
        ...(images.length > 0
          ? [
              `Object.assign(globalThis, { e2eDeployImages: [${names.join(", ")}] });`,
            ]
          : []),
        ...lines,
        guard.end,
      ].join("\n");
    },
    // A Release build compiles the framework code its app uses into native
    // code. The example doesn't use `useColorScheme`, so an update that keeps
    // it needs another static framework.
    otherNativeTarget: [
      'import { useColorScheme as e2eOtherNativeTarget } from "nitro-ui-renderer";',
      "Object.assign(globalThis, { e2eOtherNativeTarget });",
    ],
  },
  postContentFatalPersistsCrashMarker: true,
  controlHost: "127.0.0.1",
  nativeLaunchCarriesArguments: true,
  launchValues: (runtimeConfigUrl, env) => ({
    NITRO_QA_BASE_URL: new URL("/hot-updater", runtimeConfigUrl).href,
    NITRO_QA_DEFAULT_CHANNEL: "production",
    NITRO_QA_CLIENT_KEY: env.NITRO_QA_CLIENT_KEY,
    NITRO_QA_PUBLIC_KEY: env.NITRO_QA_PUBLIC_KEY,
  }),
  android: {
    appLogTag: "NitroUI",
    restartLogFilters: ["NitroUI:I", "HotUpdaterNitro:I"],
    restartEvidence: {
      reloaded: ["Reloaded Nitro UI release runtime"],
      recovered: ["Started fallback Nitro UI runtime after failed bundle"],
    },
  },
  // Nitro UI's headless launch also has no window.
  headlessLaunchShowsNoUi: ({ windows }) => windows === 0,
  iosMinBundleIdIn: "info-plist",
  // Nitro generates its native resources in the prepared Bun example.
  assetPathsFollowCheckout: false,
  ui: "control-selector",
  afterScenario: {
    "multi-asset-replacement": assertNitroOtaImageDecodes(
      "decode the replaced OTA image in Nitro UI",
    ),
    "store-install-patches-from-built-in": assertNitroOtaImageDecodes(
      "decode an OTA image the binary also packages in Nitro UI",
    ),
  },
};

/** The fixture of a target's runtime. */
export function e2eTargetFixture(
  target: Pick<E2eTarget, "runtime">,
): E2eTargetFixture {
  return target.runtime === "nitro-ui" ? nitroUiFixture : reactNativeFixture;
}
