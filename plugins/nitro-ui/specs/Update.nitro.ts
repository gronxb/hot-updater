// oxlint-disable-next-line no-unused-vars -- Nitrogen reads the base class of this ambient declaration.
import { Android, type HybridObject, iOS } from "nitro-core";

export * from "#nitro/Update";

export type UpdateStatus = "UPDATE" | "ROLLBACK";

@iOS({ language: "swift", implementation: { className: "HybridUpdate" } })
@Android({ language: "kotlin", implementation: { className: "HybridUpdate" } })
export declare class Update extends HybridObject {
  readonly id: string;
  readonly releaseId?: string;
  readonly message?: string;
  readonly transitionKind: string;
  readonly shouldForceUpdate: boolean;
  readonly status: UpdateStatus;
  updateBundle(): Promise<boolean>;
}
