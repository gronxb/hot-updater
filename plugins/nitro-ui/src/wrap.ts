import type { HotUpdaterInstallProgress } from "@hot-updater/protocol";
import {
  type ComponentType,
  createElement,
  type FC,
  Fragment,
  useEffect,
  useState,
} from "react";

export interface RunUpdateProcessResponse {
  status: "ROLLBACK" | "UPDATE" | "UP_TO_DATE";
  shouldForceUpdate: boolean;
  message: string | null;
  id: string;
}

export type UpdateStatus =
  | "CHECK_FOR_UPDATE"
  | "UPDATING"
  | "UPDATE_PROCESS_COMPLETED";

export interface HotUpdaterFallbackComponentProps {
  status: Exclude<UpdateStatus, "UPDATE_PROCESS_COMPLETED">;
  /** The download's progress, from 0 to 1. */
  progress: number;
  message: string | null;
}

/**
 * The update flow `HotUpdater.wrap` runs when the wrapped root mounts. The
 * server and plugins come from `HotUpdater.init`.
 */
export interface HotUpdaterWrapOptions {
  updateStrategy: "fingerprint" | "appVersion";
  fallbackComponent?: FC<HotUpdaterFallbackComponentProps>;
  onProgress?: (progress: number) => void;
  reloadOnForceUpdate?: boolean;
  onUpdateProcessCompleted?: (response: RunUpdateProcessResponse) => void;
}

interface WrapUpdate {
  readonly id: string;
  readonly message?: string;
  readonly shouldForceUpdate: boolean;
  readonly status: "UPDATE" | "ROLLBACK";
  updateBundle(): Promise<boolean>;
}

/** What a wrapped root needs from the SDK. */
export interface WrapContext {
  checkForUpdate(options: {
    updateStrategy: HotUpdaterWrapOptions["updateStrategy"];
  }): Promise<WrapUpdate | null>;
  reload(): Promise<void>;
  getBundleId(): string;
  subscribe(
    listener: (progress: HotUpdaterInstallProgress) => void,
  ): () => void;
  onError(error: Error): void;
}

function progressOf(install: HotUpdaterInstallProgress): number {
  if (install.phase !== "downloading") return 1;
  const { downloadedBytes, totalBytes } = install;
  return downloadedBytes !== null && totalBytes
    ? Math.min(downloadedBytes / totalBytes, 1)
    : 0;
}

export function createWrap(context: WrapContext) {
  // Progress is read only where it is rendered or reported, so progress
  // updates don't re-render the wrapped app.
  function useProgress(): number {
    const [progress, setProgress] = useState(0);
    useEffect(
      () => context.subscribe((install) => setProgress(progressOf(install))),
      [],
    );
    return progress;
  }

  function ProgressReporter({
    onProgress,
  }: {
    onProgress: (progress: number) => void;
  }) {
    const progress = useProgress();
    useEffect(() => onProgress(progress), [progress]);
    return null;
  }

  function Fallback({
    component,
    status,
    message,
  }: {
    component: FC<HotUpdaterFallbackComponentProps>;
    status: HotUpdaterFallbackComponentProps["status"];
    message: string | null;
  }) {
    const progress = useProgress();
    return createElement(component, { status, progress, message });
  }

  return ({ reloadOnForceUpdate = true, ...options }: HotUpdaterWrapOptions) =>
    <P extends object>(App: ComponentType<P>): ComponentType<P> => {
      async function runUpdate(
        setStatus: (status: UpdateStatus) => void,
        setMessage: (message: string | null) => void,
      ) {
        try {
          const update = await context.checkForUpdate({
            updateStrategy: options.updateStrategy,
          });
          setMessage(update?.message ?? null);
          if (!update) {
            options.onUpdateProcessCompleted?.({
              status: "UP_TO_DATE",
              shouldForceUpdate: false,
              message: null,
              id: context.getBundleId(),
            });
            return;
          }
          const response: RunUpdateProcessResponse = {
            id: update.id,
            status: update.status,
            shouldForceUpdate: update.shouldForceUpdate,
            message: update.message ?? null,
          };
          if (!update.shouldForceUpdate) {
            void update
              .updateBundle()
              .catch((error: unknown) => context.onError(toError(error)));
            options.onUpdateProcessCompleted?.(response);
            return;
          }
          setStatus("UPDATING");
          if (!(await update.updateBundle()))
            throw new Error(
              "New update was found but failed to download the bundle.",
            );
          if (reloadOnForceUpdate) await context.reload();
          options.onUpdateProcessCompleted?.(response);
        } catch (error) {
          context.onError(toError(error));
        } finally {
          setStatus("UPDATE_PROCESS_COMPLETED");
        }
      }

      function HotUpdaterRoot(props: P) {
        const [status, setStatus] = useState<UpdateStatus>("CHECK_FOR_UPDATE");
        const [message, setMessage] = useState<string | null>(null);
        useEffect(() => {
          void runUpdate(setStatus, setMessage);
        }, []);

        const content =
          options.fallbackComponent && status !== "UPDATE_PROCESS_COMPLETED"
            ? createElement(Fallback, {
                component: options.fallbackComponent,
                status,
                message,
              })
            : createElement(App, props);
        if (!options.onProgress) return content;
        return createElement(
          Fragment,
          null,
          content,
          createElement(ProgressReporter, { onProgress: options.onProgress }),
        );
      }

      return HotUpdaterRoot;
    };
}

function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}
