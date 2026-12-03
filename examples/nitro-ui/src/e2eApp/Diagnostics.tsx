import {
  HotUpdater,
  type HotUpdaterInstallReport,
  type HotUpdaterRuntimeState,
  type HotUpdaterUpdate,
} from "@hot-updater/nitro-ui";
import {
  Application,
  Keyboard,
  Text,
  TextInput,
  View,
} from "nitro-ui-renderer";
import { useEffect, useRef, useState } from "react";

import { Action } from "../Action";
import { OtaImage } from "./OtaImage";
import { E2E_SCENARIO_MARKER } from "./patchSurface";
import {
  armHeadlessTransfer,
  configURL,
  initialize,
  plugins,
  publishScreenState,
  QAHost,
  readScreenState,
  type ScreenState,
} from "./runtime";

const initial: ScreenState = {
  channelActionResult: "idle",
  cohortActionResult: "idle",
  cohortInput: null,
  runtimeChannelInput: "beta",
  startupCheckEpoch: "",
  startupCheckSettledEpoch: "",
  updateActionResult: "idle",
};

const resultFields = {
  "update-action-result": "updateActionResult",
  "channel-action-result": "channelActionResult",
  "cohort-action-result": "cohortActionResult",
} as const;

const errorMessage = (error: unknown) =>
  error instanceof Error ? error.message : String(error);
const target = (update: HotUpdaterUpdate) =>
  update.releaseId ? `Release ${update.releaseId}` : "built-in bundle";

export function Diagnostics({
  open,
  onOpen,
  onClose,
}: {
  open: boolean;
  onOpen: () => void;
  onClose: () => void;
}) {
  const [control, setControl] = useState("");
  const [command, setCommand] = useState("");
  const [status, setStatus] = useState("");
  const [fields, setFields] = useState<ScreenState>(initial);
  const [snapshot, setSnapshot] = useState<HotUpdaterRuntimeState | null>(null);
  const [report, setReport] = useState<HotUpdaterInstallReport | null>(null);
  const initialCohort = useRef<string | undefined>(undefined);
  const captured = useRef<HotUpdaterUpdate | null>(null);
  const writes = useRef(Promise.resolve());

  function write(patch: Partial<ScreenState>) {
    setFields((previous) => ({ ...previous, ...patch }));
    const posted = writes.current.then(() => publishScreenState(patch));
    writes.current = posted.catch((error) => setStatus(errorMessage(error)));
    return posted;
  }

  async function refresh() {
    const [current, lastReport] = await Promise.all([
      HotUpdater.getRuntimeState(),
      HotUpdater.getLastInstallReport(),
    ]);
    setReport(lastReport);
    if (!current)
      throw new Error("Rebuild the example with the current Nitro UI SDK.");
    initialCohort.current ??= current.cohort;
    setSnapshot(current);
    return current;
  }

  useEffect(() => {
    if (!configURL) return;
    let mounted = true;
    async function start() {
      const saved = await readScreenState();
      if (!mounted) return;
      setFields((previous) => ({ ...previous, ...saved }));
      await refresh();
      let reloading = false;
      try {
        const update = await HotUpdater.checkForUpdate({
          updateStrategy: "appVersion",
        });
        if (
          mounted &&
          update?.shouldForceUpdate &&
          (await update.updateBundle())
        ) {
          Application.reloadRuntime();
          reloading = true;
        }
      } finally {
        if (mounted && !reloading && saved.startupCheckEpoch) {
          await write({ startupCheckSettledEpoch: saved.startupCheckEpoch });
        }
      }
    }
    void start().catch((error) => setStatus(errorMessage(error)));
    return () => {
      mounted = false;
    };
  }, []);

  async function openControl() {
    await Keyboard.dismiss();
    await writes.current;
    if (configURL) {
      const saved = await readScreenState();
      setFields((previous) => ({ ...previous, ...saved }));
    }
    await refresh();
    setControl(command.trim());
    setStatus("");
  }

  async function install(
    label: string,
    strategy: "appVersion" | "fingerprint",
    channel?: string,
  ) {
    try {
      await write({ updateActionResult: `${label} -> checking` });
      const update = await HotUpdater.checkForUpdate({
        updateStrategy: strategy,
        channel,
        ...(channel === undefined && strategy === "appVersion"
          ? { onError: (error: Error) => console.error(error) }
          : {}),
      });
      if (!update) {
        await write({ updateActionResult: `${label} -> no-update` });
        return;
      }
      const installed = await update.updateBundle();
      const result = !installed
        ? "skipped"
        : update.transitionKind === "ADOPT_RELEASE"
          ? `adopted ID ${update.id}`
          : update.transitionKind === "USE_BUILTIN"
            ? "selected BUILTIN"
            : `installed ID ${update.id}`;
      await write({ updateActionResult: `${label} -> ${result}` });
    } catch (error) {
      await write({
        updateActionResult: `${label} -> error ${errorMessage(error)}`,
      });
    }
  }

  async function applyCaptured() {
    const update = captured.current;
    if (!update)
      return write({ updateActionResult: "captured-update -> missing" });
    try {
      const installed = await update.updateBundle();
      await write({
        updateActionResult: installed
          ? `captured-update -> installed ${target(update)}`
          : "captured-update -> skipped",
      });
    } catch (error) {
      await write({
        updateActionResult: `captured-update -> error ${errorMessage(error)}`,
      });
    }
  }

  async function applyCohort(value: string, verb = "set") {
    try {
      if (!(await HotUpdater.setCohort(value)))
        throw new Error("Cohort selection unavailable");
      const current = await refresh();
      await write({
        cohortInput: current.cohort,
        cohortActionResult: `${verb} -> ${current.cohort}`,
      });
    } catch (error) {
      await write({
        cohortActionResult: `${verb} -> error ${errorMessage(error)}`,
      });
    }
  }

  const actions: Record<string, () => void | Promise<void>> = {
    "action-arm-headless-transfer": async () => {
      try {
        await armHeadlessTransfer();
        await write({ updateActionResult: "headless-transfer -> scheduled" });
      } catch (error) {
        await write({
          updateActionResult: `headless-transfer -> error ${errorMessage(error)}`,
        });
      }
    },
    "action-install-current-channel-update": () =>
      install("current-channel", "appVersion"),
    "action-install-fingerprint-update": () =>
      install("fingerprint", "fingerprint"),
    "action-install-runtime-channel-update": async () => {
      const channel = fields.runtimeChannelInput.trim().toLowerCase();
      if (!channel)
        return write({ channelActionResult: "runtime-channel -> invalid" });
      await write({ channelActionResult: `runtime-channel -> ${channel}` });
      await install(`runtime-channel:${channel}`, "appVersion", channel);
    },
    "action-reset-runtime-channel": async () =>
      write({
        channelActionResult: `reset -> ${await HotUpdater.resetChannel()}`,
      }),
    "action-apply-cohort-input": () => applyCohort(fields.cohortInput ?? ""),
    "action-set-cohort-qa": () => applyCohort("qa"),
    "action-restore-initial-cohort": () =>
      applyCohort(initialCohort.current ?? "", "restore"),
    "action-reinitialize-hot-updater": () => {
      initialize();
    },
    "action-reload-app": () => Application.reloadRuntime(),
    "action-refresh-runtime-snapshot": async () => {
      await refresh();
    },
    "action-capture-current-channel-update": async () => {
      const update = await HotUpdater.checkForUpdate({
        updateStrategy: "appVersion",
      });
      captured.current = update;
      await write({
        updateActionResult: `captured-update -> ${update ? target(update) : "no-update"}`,
      });
    },
    "action-apply-captured-update": applyCaptured,
    "action-apply-captured-update-in-background": async () => {
      if (!captured.current)
        return write({ updateActionResult: "captured-update -> missing" });
      const background = QAHost.waitForBackground();
      await write({
        updateActionResult: "captured-update -> waiting for background",
      });
      await background;
      await applyCaptured();
    },
  };

  const remote = plugins?.remoteConfig;
  if (remote) {
    actions["action-fetch-remote-config"] = async () => {
      await remote.fetch();
      await write({
        updateActionResult: `remote-config fetch -> ${remote.lastFetchStatus}`,
      });
    };
    actions["action-activate-remote-config"] = async () => {
      await write({
        updateActionResult: `remote-config activate -> ${await remote.activate()}`,
      });
    };
    actions["action-fetch-and-activate-remote-config"] = async () => {
      await write({
        updateActionResult: `remote-config fetchAndActivate -> ${await remote.fetchAndActivate()}`,
      });
    };
  }

  const readouts: Record<string, string | undefined> = {
    "runtime-scenario-marker": E2E_SCENARIO_MARKER,
    "runtime-bundle-id": snapshot?.bundleId,
    "runtime-reported-bundle-id":
      snapshot?.activeReleaseId ?? snapshot?.bundleId,
    "runtime-release-label": snapshot?.releaseLabel
      ? `v${snapshot.releaseLabel}`
      : "none",
    "runtime-release-state":
      (snapshot &&
        JSON.stringify({
          appliedPatchReleaseId:
            report?.outcome === "staged" &&
            report.transfers.some(
              (t) =>
                t.method === "bsdiff" &&
                t.outcome === "applied" &&
                (t.downloadedBytes ?? 0) > 0,
            )
              ? report.releaseId
              : null,
          activeReleaseId: snapshot.activeReleaseId ?? null,
          appVersion: snapshot.appVersion ?? null,
          fingerprintHash: snapshot.fingerprintHash ?? null,
          channel: snapshot.channel,
        })) ||
      undefined,
    "runtime-current-cohort": snapshot?.cohort,
    "runtime-initial-cohort": initialCohort.current,
    "runtime-current-channel": snapshot?.channel,
    "runtime-default-channel": snapshot?.defaultChannel,
    "runtime-channel-switched": String(
      snapshot?.channel !== snapshot?.defaultChannel,
    ),
    "launch-status-result":
      (snapshot && `Current Launch Status: ${snapshot.launchStatus}`) ||
      undefined,
    "crash-history-count": snapshot?.crashHistory.length.toString(),
    "runtime-remote-config":
      remote &&
      (["e2e_message", "e2e_limit", "e2e_flag"] as const)
        .map((key) => {
          const value = remote.getValue(key);
          return `${key.slice(4)}=${value.asString()}(${value.getSource()})`;
        })
        .join(" "),
  };
  for (const [id, field] of Object.entries(resultFields))
    readouts[id] = fields[field];

  function showSelector() {
    onOpen();
    setControl("");
    setCommand("");
    setStatus("");
  }

  return (
    <>
      <Action label="Diagnostics" run={showSelector} />
      {open && (
        <View layout={{ alignItems: "center", justifyContent: "center" }}>
          {!control ? (
            <>
              <TextInput
                key="command"
                placeholder="Control ID"
                layout={{ width: 290 }}
                onTextChanged={({ text }) => setCommand(text)}
              />
              <Action
                label="Open control"
                run={() =>
                  void openControl().catch((error) =>
                    setStatus(errorMessage(error)),
                  )
                }
              />
            </>
          ) : control === "cohort-input" ||
            control === "runtime-channel-input" ? (
            <TextInput
              key={control}
              placeholder={control}
              layout={{ width: 290 }}
              defaultValue={
                control === "cohort-input"
                  ? (fields.cohortInput ?? "")
                  : fields.runtimeChannelInput
              }
              onTextChanged={({ text }) => {
                void write(
                  control === "cohort-input"
                    ? { cohortInput: text }
                    : { runtimeChannelInput: text },
                ).catch((error) => setStatus(errorMessage(error)));
              }}
            />
          ) : control === "runtime-ota-image" ? (
            <OtaImage />
          ) : actions[control] ? (
            <Action
              label={control}
              run={() =>
                void Promise.resolve()
                  .then(actions[control])
                  .catch((error) => setStatus(errorMessage(error)))
              }
            />
          ) : (
            <Text>{`${control}: ${readouts[control] ?? "unavailable"}`}</Text>
          )}
          {status ? <Text>{status}</Text> : null}
          <Action label="Back to app" run={onClose} />
        </View>
      )}
    </>
  );
}
