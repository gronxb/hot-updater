declare global {
  /** Set by the static framework a Release build installs. */
  var __nitroUIFramework: { readonly id: string } | undefined;
}

/**
 * The ID of the static framework this Release build installed, which the
 * app bytecode of an update must be built for. A Debug build has none.
 */
export const installedFrameworkId = (): string | undefined =>
  globalThis.__nitroUIFramework?.id;
