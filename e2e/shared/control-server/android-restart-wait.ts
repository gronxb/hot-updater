/**
 * Whether the logs show, after the current launch's marker, any of the
 * target's native restart messages (`E2eTargetFixture.android.restartEvidence`).
 */
export function hasNativeRestartEvidenceAfterMarker(
  logs: string,
  marker: string,
  messages: readonly string[],
) {
  const markerIndex = logs.lastIndexOf(marker);
  return (
    markerIndex >= 0 &&
    messages.some((message) => logs.indexOf(message, markerIndex) > markerIndex)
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
