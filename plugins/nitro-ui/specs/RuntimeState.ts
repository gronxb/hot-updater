export interface RuntimeState {
  bundleId: string;
  minBundleId: string;
  releaseId?: string;
  releaseLabel?: number;
  activeReleaseId?: string;
  channel: string;
  defaultChannel: string;
  cohort: string;
  installId: string;
  appVersion?: string;
  fingerprintHash?: string;
  launchStatus: string;
  crashHistory: string[];
}
