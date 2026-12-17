import { createAgentDeviceClient, isAgentDeviceError } from "agent-device";

import type { MobileContext } from "./context.ts";

export type IosAlert = { title: string; buttons: string[] };

export function createIosAlertReader(
  target: Pick<MobileContext, "session" | "deviceId">,
  signal: AbortSignal,
  client: {
    command: Pick<
      ReturnType<typeof createAgentDeviceClient>["command"],
      "alert"
    >;
  } = createAgentDeviceClient({ session: `${target.session}-0` }),
) {
  return {
    async get(): Promise<IosAlert | null> {
      signal.throwIfAborted();
      try {
        // SDK 0.13.0 uses <session>-<worker slot>; this runner fixes workers=1.
        // alert get is a presented-surface query, unlike app snapshots which
        // can activate a background AUT. The pinned SDK bounds the native
        // getter at 10s and its RPC at 90s; private daemon teardown drains it.
        const value = await client.command.alert({
          action: "get",
          platform: "ios",
          ...(process.env.HOT_UPDATER_E2E_SIMLOCK_SESSION
            ? {}
            : { udid: target.deviceId }),
        });
        signal.throwIfAborted();
        // 0.21.44 answers a read with no alert as a status, not an error.
        if (value.status === "none") return null;
        if (
          typeof value.message !== "string" ||
          !Array.isArray(value.items) ||
          !value.items.every((item) => typeof item === "string")
        ) {
          throw new Error("Native iOS alert returned an invalid presentation");
        }
        return { title: value.message, buttons: value.items };
      } catch (error) {
        signal.throwIfAborted();
        // ALERT_UNRESOLVED is a prompt the runner could not read yet, or one
        // with no button; agent-device 0.21.22 reported both as not found, and
        // its own `alert wait` keeps waiting on either. The caller's wait for
        // the route still fails if nothing it accepts ever shows.
        if (
          isAgentDeviceError(error) &&
          (error.code === "ALERT_NOT_FOUND" ||
            error.details?.runnerErrorCode === "ALERT_NOT_FOUND" ||
            error.details?.runnerErrorCode === "ALERT_UNRESOLVED" ||
            error.details?.reason === "alert-not-found")
        )
          return null;
        throw error;
      }
    },
  };
}
