/** Actual network transfer for one manifest path. A fallback adds a separate transfer. */
export interface HotUpdaterInstallTransfer {
  readonly path: string;
  readonly method: "bsdiff" | "file" | "archive";
  readonly downloadedBytes: number | null;
  readonly totalBytes: number | null;
  readonly outcome: "downloading" | "downloaded" | "applied" | "failed";
}

interface InstallAttempt {
  readonly releaseId: string | null;
  readonly bundleId: string;
  /** Counts payload bytes received across all attempts, including failed patches. */
  readonly downloadedBytes: number | null;
  readonly transfers: readonly HotUpdaterInstallTransfer[];
}

type InstallPhase = "downloading" | "verifying" | "staging";

export interface HotUpdaterInstallProgress extends InstallAttempt {
  readonly phase: InstallPhase;
  readonly totalBytes: number | null;
}

/** Last finished install on this device. A staged selection can still await reload. */
export type HotUpdaterInstallReport = InstallAttempt & {
  readonly durationMs: number;
  readonly patchFallback: boolean;
} & (
    | { readonly outcome: "staged"; readonly error?: never }
    | {
        readonly outcome: "failed";
        readonly error: { readonly phase: InstallPhase; readonly code: string };
      }
  );

type NativeReader = () => string | null | undefined;
type InstallListener = (progress: HotUpdaterInstallProgress) => void;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object";

const isCount = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0;

const isBytes = (value: unknown) => value === null || isCount(value);

const isPhase = (value: unknown) =>
  value === "downloading" || value === "verifying" || value === "staging";

function isTransfer(value: unknown): value is HotUpdaterInstallTransfer {
  return (
    isRecord(value) &&
    typeof value.path === "string" &&
    (value.method === "bsdiff" ||
      value.method === "file" ||
      value.method === "archive") &&
    isBytes(value.downloadedBytes) &&
    isBytes(value.totalBytes) &&
    (value.outcome === "downloading" ||
      value.outcome === "downloaded" ||
      value.outcome === "applied" ||
      value.outcome === "failed")
  );
}

function readAttempt(raw: string | null | undefined) {
  if (!raw) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (
    !isRecord(value) ||
    typeof value.bundleId !== "string" ||
    (value.releaseId !== null && typeof value.releaseId !== "string") ||
    !isBytes(value.downloadedBytes) ||
    !Array.isArray(value.transfers) ||
    !value.transfers.every(isTransfer)
  )
    return null;
  return value as Record<string, unknown> & InstallAttempt;
}

/** @internal Shared by SDKs that read native install diagnostics. */
export function createInstallReporting(
  getNative: () => {
    getInstallProgress?: NativeReader;
    getLastInstallReport?: NativeReader;
  },
) {
  const subscriptions = new Set<{
    notify: InstallListener;
    last?: HotUpdaterInstallProgress | null;
  }>();
  let timer: ReturnType<typeof setInterval> | undefined;
  let previous: string | null | undefined;
  let progress: HotUpdaterInstallProgress | null = null;

  function subscribe(notify: InstallListener) {
    const native = getNative();
    if (typeof native.getInstallProgress !== "function") return () => {};
    const subscription = { notify };
    subscriptions.add(subscription);
    if (timer === undefined) {
      timer = setInterval(() => {
        const raw = native.getInstallProgress?.();
        if (raw !== previous) {
          previous = raw;
          const value = readAttempt(raw);
          progress =
            value && isPhase(value.phase) && isBytes(value.totalBytes)
              ? (value as unknown as HotUpdaterInstallProgress)
              : null;
        }
        for (const item of subscriptions) {
          if (item.last === progress) continue;
          item.last = progress;
          if (progress) item.notify(progress);
        }
      }, 250);
    }
    return () => {
      subscriptions.delete(subscription);
      if (subscriptions.size !== 0) return;
      clearInterval(timer);
      timer = undefined;
      previous = undefined;
      progress = null;
    };
  }

  async function getLastInstallReport(): Promise<HotUpdaterInstallReport | null> {
    const native = getNative();
    if (typeof native.getLastInstallReport !== "function") return null;
    const value = readAttempt(native.getLastInstallReport());
    if (
      !value ||
      !isCount(value.durationMs) ||
      typeof value.patchFallback !== "boolean"
    )
      return null;
    if (value.outcome === "failed") {
      if (
        !isRecord(value.error) ||
        !isPhase(value.error.phase) ||
        typeof value.error.code !== "string"
      )
        return null;
    } else if (value.outcome !== "staged") return null;
    return value as unknown as HotUpdaterInstallReport;
  }

  return { subscribe, getLastInstallReport };
}
