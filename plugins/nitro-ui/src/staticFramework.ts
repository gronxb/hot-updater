import { isNativeCompatibilityKey } from "@hot-updater/protocol";

const STATIC_FRAMEWORK_KEY_NAMESPACE = "nitro-ui.static-framework.v1:";

declare global {
  /** Set by the static framework a Release build installs. */
  var __nitroUIFramework: { readonly id: string } | undefined;
}

/**
 * The adapter and the app SDK use the same key encoding. The core treats
 * the resulting key as opaque and never needs to know this namespace.
 */
export const staticFrameworkCompatibilityKey = (
  frameworkId: string | undefined,
): string | undefined => {
  if (!frameworkId) return undefined;
  const key = `${STATIC_FRAMEWORK_KEY_NAMESPACE}${frameworkId}`;
  return isNativeCompatibilityKey(key) ? key : undefined;
};

/** A Debug build has no installed static framework and supplies no key. */
export const installedFrameworkCompatibilityKey = (): string | undefined =>
  staticFrameworkCompatibilityKey(globalThis.__nitroUIFramework?.id);
