import type { FingerprintOptions, FingerprintResult } from "./common";

/** Invokes the provider resolved for this adapter without leaking CLI-only options. */
export async function nativeFingerprint(
  _cwd: string,
  {
    provider,
    adapter,
    runtime: _runtime,
    validateFingerprint: _validate,
    fingerprintPackage: _package,
    ...options
  }: FingerprintOptions,
): Promise<FingerprintResult> {
  if (!provider)
    throw new Error(
      `The ${adapter ?? "configured"} build adapter has no native fingerprint provider.`,
    );
  return provider(options);
}
