import {
  HotUpdater,
  type HotUpdaterInstallReport,
} from "@hot-updater/nitro-ui";
import { Text, View } from "nitro-ui-renderer";
import { useEffect, useState } from "react";

import { Action } from "./Action";
import { Diagnostics } from "./e2eApp/Diagnostics";

const screenText = "Edit src/App.tsx to get started.";

const transferNames = {
  bsdiff: "BSDiff patch",
  file: "Full file",
  archive: "Archive",
} as const;

export function App() {
  const [diagnostics, setDiagnostics] = useState(false);
  const [status, setStatus] = useState("Ready");
  const [stagedId, setStagedId] = useState("");
  const [report, setReport] = useState<HotUpdaterInstallReport | null>(null);
  const appliedMethods = new Set(
    report?.transfers
      .filter((transfer) => transfer.outcome === "applied")
      .map((transfer) => transferNames[transfer.method]),
  );

  useEffect(() => {
    let mounted = true;
    void HotUpdater.getLastInstallReport().then((last) => {
      if (mounted) setReport(last);
    });
    return () => {
      mounted = false;
    };
  }, []);

  async function check(channel?: string) {
    const options = { updateStrategy: "appVersion", channel } as const;
    const update = await HotUpdater.checkForUpdate(options);
    if (update === null) {
      setStatus("Up to date");
      return;
    }
    const unsubscribe = HotUpdater.addListener("onInstallProgress", (event) => {
      const bytes = event.downloadedBytes;
      setStatus(
        bytes == null ? event.phase : `${event.phase} · ${bytes} bytes`,
      );
    });
    let staged: boolean;
    try {
      staged = await update.updateBundle();
    } finally {
      unsubscribe();
      setReport(await HotUpdater.getLastInstallReport());
    }
    if (!staged) {
      setStatus("Release selection changed");
      return;
    }
    setStagedId(update.id);
    if (update.transitionKind === "ADOPT_RELEASE") {
      const next = await HotUpdater.checkForUpdate(options);
      setStatus(next === null ? "Up to date" : "Update available");
    } else {
      setStatus("Ready for next launch");
    }
  }

  function run(action: () => Promise<void>) {
    setStatus("Working");
    void action().catch((error) => setStatus(String(error)));
  }

  return (
    <View layout={{ flex: 1, justifyContent: "center", alignItems: "center" }}>
      <Diagnostics
        open={diagnostics}
        onOpen={() => setDiagnostics(true)}
        onClose={() => setDiagnostics(false)}
      />
      {!diagnostics && (
        <>
          <Text>{screenText}</Text>
          <Action label="Check for updates" run={() => run(() => check())} />
          <Action
            label="Check preview"
            run={() =>
              run(async () => {
                const state = await HotUpdater.getRuntimeState();
                if (!state)
                  throw new Error(
                    "Rebuild the example with the current Nitro UI SDK.",
                  );
                await check(`${state.defaultChannel}-preview`);
              })
            }
          />
          <Action
            label="Reset channel"
            run={() =>
              run(async () => {
                if (await HotUpdater.resetChannel()) {
                  setStagedId("");
                  setStatus("Channel reset");
                } else {
                  setStatus("Reset did not complete");
                }
              })
            }
          />
          {stagedId ? <Text>{`JS staged ${stagedId}`}</Text> : null}
          <Text>{status}</Text>
          {report ? (
            <>
              <Text>{`Last install ${report.outcome} · ${report.releaseId ?? report.bundleId}`}</Text>
              {report.downloadedBytes != null && (
                <Text>{`Received ${report.downloadedBytes} bytes · ${report.transfers.length} ${report.transfers.length === 1 ? "transfer" : "transfers"}`}</Text>
              )}
              {appliedMethods.size > 0 && (
                <Text>{[...appliedMethods].join(" · ")}</Text>
              )}
              {report.outcome === "failed" && <Text>{report.error.code}</Text>}
            </>
          ) : (
            <Text>No install recorded</Text>
          )}
        </>
      )}
    </View>
  );
}
