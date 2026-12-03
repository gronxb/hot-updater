import type { FingerprintOptions } from "./common";
import { validateLegacyFingerprintSdk } from "./legacy";
export { isNativeSdkWithoutBuildFingerprintError } from "./legacy";

/** The adapter can validate the native build step that embeds its fingerprint. */
export function assertNativeSdkEmbedsFingerprint(
  cwd: string,
  options: Pick<
    FingerprintOptions,
    "adapter" | "runtime" | "validateFingerprint"
  >,
) {
  if (options.validateFingerprint) options.validateFingerprint();
  else validateLegacyFingerprintSdk(cwd, options.adapter, options.runtime);
}
