import { TapGestureRecognizer, Text } from "nitro-ui-renderer";
import { useMemo } from "react";

export function Action({ label, run }: { label: string; run: () => void }) {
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
