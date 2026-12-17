export interface MobileContext {
  platform: "ios" | "android";
  sdkTargetName?: string;
  /** The E2E target: `examples/<target>`. */
  target: string;
  /** The app shell: the example app, or the brownfield host apps. */
  track: "greenfield" | "brownfield";
  deviceId: string;
  session: string;
  runId: string;
  headSha: string;
  profile: string;
  resultsDir: string;
  appPath: string;
  appId: string;
  scenarioNames: string[];
  controlBaseUrl: string;
  /** Present only for `nitro-ui-smoke-ios|android` targets. */
  nitroSmoke?: {
    releaseId: string;
  };
  /** The SDK `timeout`: bootstrap, reset, and the scenario body together. */
  testTimeoutMs: number;
  cleanupTimeoutMs: number;
}

export function otaTargetName(
  example: string,
  profile: string,
  platform: MobileContext["platform"],
): string {
  return `${example}-${profile}-${platform}`;
}

export function nitroSmokeTargetName(
  platform: MobileContext["platform"],
): string {
  return `nitro-ui-smoke-${platform}`;
}
