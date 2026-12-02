import { HotUpdater } from "@hot-updater/nitro-ui";
import { Text, View } from "nitro-ui-renderer";
import { useState } from "react";

import { Action } from "./Action";
import { Diagnostics } from "./e2eApp/Diagnostics";

const screenText = "Edit src/App.tsx to get started.";

export function App() {
  const [diagnostics, setDiagnostics] = useState(false);
  const [status, setStatus] = useState("Ready");
  const [stagedId, setStagedId] = useState("");

  async function check(channel?: string) {
    const options = { updateStrategy: "appVersion", channel } as const;
    const update = await HotUpdater.checkForUpdate(options);
    if (update === null) {
      setStatus("Up to date");
      return;
    }
    if (!(await update.updateBundle())) {
      setStatus("Release selection changed");
      return;
    }
    setStagedId(update.id);
    // A fresh runtime can first adopt the running release's receipt. Once
    // that transition commits, another check should return null.
    const next = await HotUpdater.checkForUpdate(options);
    setStatus(next === null ? "Up to date" : "Ready for next launch");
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
        </>
      )}
    </View>
  );
}
