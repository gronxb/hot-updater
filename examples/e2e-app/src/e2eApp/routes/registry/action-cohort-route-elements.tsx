import { applyCohortInputActionRoute } from "../apply-cohort-input-action-route";
import { restoreInitialCohortActionRoute } from "../restore-initial-cohort-action-route";
import { setCohortQaActionRoute } from "../set-cohort-qa-action-route";

export const actionCohortRouteElements = [
  applyCohortInputActionRoute,
  restoreInitialCohortActionRoute,
  setCohortQaActionRoute,
] as const;
