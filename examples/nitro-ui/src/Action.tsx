import { TapGestureRecognizer, Text } from "nitro-ui-renderer";
import { useLayoutEffect, useRef, useState } from "react";

export function Action({ label, run }: { label: string; run: () => void }) {
  const callback = useRef(run);
  useLayoutEffect(() => {
    callback.current = run;
  }, [run]);
  // Replacing a recognizer detaches its Android touch and accessibility listeners.
  const [gestures] = useState(() => {
    const gesture = new TapGestureRecognizer();
    gesture.onTap = () => callback.current();
    return [gesture];
  });
  return (
    <Text gestureRecognizers={gestures} layout={{ marginVertical: 12 }}>
      {label}
    </Text>
  );
}
