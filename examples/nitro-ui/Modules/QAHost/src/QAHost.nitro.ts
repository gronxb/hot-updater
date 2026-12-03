// oxlint-disable-next-line no-unused-vars -- Nitrogen reads this ambient class's HybridObject base.
import { Android, iOS, type HybridObject } from "nitro-core";

export * from "#nitro/QAHost";

@iOS({ language: "swift", implementation: { className: "HybridQAHost" } })
@Android({ language: "kotlin", implementation: { className: "HybridQAHost" } })
export declare class QAHost extends HybridObject {
  static isHeadless(): boolean;
  static postContentFatal(bundleId: string): void;
  static reportHeadlessTask(bundleId: string): void;
  static armBackgroundTransfer(url: string): Promise<void>;
  static runtimeConfigURL(): string | undefined;
  /** The QA server's base URL and client key from the launch, as JSON. */
  static updateServer(): string;
  static waitForBackground(): Promise<void>;
}
