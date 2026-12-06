import type { FingerprintOptions } from "./common";
import { validateDefaultFingerprintSdk } from "./fallback";
export { isNativeSdkWithoutBuildFingerprintError } from "./fallback";

/** The adapter can validate the native build step that embeds its fingerprint. */
export function assertNativeSdkEmbedsFingerprint(
  cwd: string,
  options: Pick<
    FingerprintOptions,
    "adapter" | "runtime" | "validateFingerprint"
  >,
) {
  if (options.validateFingerprint) options.validateFingerprint();
  else validateDefaultFingerprintSdk(cwd, options.adapter, options.runtime);
}
