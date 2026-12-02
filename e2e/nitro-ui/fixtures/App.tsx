import { HotUpdater } from "@hot-updater/nitro-ui";
import { TapGestureRecognizer, Text, View } from "nitro-ui-renderer";
import { useMemo, useState } from "react";

const screenText = "Edit src/App.tsx to get started.";

function Action({ label, run }: { label: string; run: () => void }) {
  const gestures = useMemo(() => {
    const gesture = new TapGestureRecognizer();
    gesture.onTap = run;
    return [gesture];
  }, [run]);
  return (
    <Text gestureRecognizers={gestures} layout={{ marginVertical: 12 }}>
      {label}
    </Text>
  );
}

export function App() {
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
      <Text>{screenText}</Text>
      <Action label="Check for updates" run={() => run(() => check())} />
      <Action
        label="Check preview"
        run={() => run(() => check("nitro-qa-preview"))}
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
    </View>
  );
}
