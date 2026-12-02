const ANDROID_NATIVE_RESTART_MESSAGE =
  "Started restart trampoline to apply update bundle";
const ANDROID_WATCHDOG_RESTART_MESSAGE =
  "Recovery watchdog detected crash marker, relaunching app";

export function hasNativeRestartEvidenceAfterMarker(
  logs: string,
  marker: string,
  nitroEvent?: "reloaded" | "recovered",
) {
  const markerIndex = logs.lastIndexOf(marker);
  if (nitroEvent) {
    const message =
      nitroEvent === "recovered"
        ? "Started fallback Nitro UI runtime after failed bundle"
        : "Reloaded Nitro UI release runtime";
    return markerIndex >= 0 && logs.indexOf(message, markerIndex) > markerIndex;
  }
  return (
    markerIndex >= 0 &&
    (logs.indexOf(ANDROID_NATIVE_RESTART_MESSAGE, markerIndex) > markerIndex ||
      logs.indexOf(ANDROID_WATCHDOG_RESTART_MESSAGE, markerIndex) > markerIndex)
  );
}

export function isAndroidRecoveryProcessReady(observation: {
  appId: string;
  focusedPackage: string | null;
  hasNativeRestartEvidence: boolean;
  processId: string;
}) {
  return (
    observation.hasNativeRestartEvidence &&
    observation.processId.trim().length > 0 &&
    observation.focusedPackage === observation.appId
  );
}

export function advanceAndroidRestartWait(
  state: { clearedObservations: number },
  observation: {
    hasNativeRestartEvidence: boolean;
    hasTargetStaging: boolean;
    processReady: boolean;
  },
) {
  const countsAsCleared =
    observation.hasNativeRestartEvidence &&
    observation.hasTargetStaging &&
    observation.processReady;

  return {
    clearedObservations: countsAsCleared ? state.clearedObservations + 1 : 0,
  };
}
