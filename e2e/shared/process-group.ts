import type { ChildProcess } from "node:child_process";

export interface SignalProcessGroupOptions {
  readonly kill?: typeof process.kill;
  readonly platform?: NodeJS.Platform;
}

/**
 * Send a signal to a detached child's process group.
 *
 * Ignores `ESRCH` when the process group is already gone. On macOS (XNU),
 * `kill(-pgid, sig)` also returns `EPERM` instead of `ESRCH` when the group
 * leader has exited and only exiting zombie descendants remain in the group
 * awaiting reap; in that case, fall back to signaling `child` directly if it
 * has not yet exited, and otherwise treat the group as already stopping.
 */
export function signalProcessGroup(
  child: Pick<ChildProcess, "pid" | "exitCode" | "signalCode" | "kill">,
  signal: NodeJS.Signals,
  options: SignalProcessGroupOptions = {},
): void {
  if (!child.pid) return;
  const kill = options.kill ?? process.kill;
  const platform = options.platform ?? process.platform;
  try {
    kill(-child.pid, signal);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ESRCH") return;
    if (code === "EPERM" && platform === "darwin") {
      if (child.exitCode === null && child.signalCode === null) {
        try {
          child.kill(signal);
        } catch (fallbackError) {
          const fallbackCode = (fallbackError as NodeJS.ErrnoException).code;
          if (fallbackCode !== "ESRCH" && fallbackCode !== "EPERM") {
            throw fallbackError;
          }
        }
      }
      return;
    }
    throw error;
  }
}
