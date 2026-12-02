import { armHeadlessTransferActionRoute } from "../arm-headless-transfer-action-route";
import { clearCrashHistoryActionRoute } from "../clear-crash-history-action-route";
import { resetRuntimeChannelActionRoute } from "../reset-runtime-channel-action-route";

export const actionRecoveryRouteElements = [
  armHeadlessTransferActionRoute,
  clearCrashHistoryActionRoute,
  resetRuntimeChannelActionRoute,
] as const;
