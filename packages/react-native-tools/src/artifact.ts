/** Metro's OTA entries and the resources the React Native loaders embed. */
export const reactNativeArtifactLayout = {
  artifactEntry: { ios: "index.ios.bundle", android: "index.android.bundle" },
  embeddedBundle: { ios: "main.jsbundle", android: "index.android.bundle" },
  // Legacy RN builds report unreadable sandbox metadata as a warning. The
  // embedded bundle is still required when it is extracted for registration.
  verifyEmbeddedBundle: false,
} as const;

/** Retain sourcemaps for monitoring plugins locally and publish compiled bytecode in place of its JS source. */
export function reactNativeArchiveFiles(files: readonly string[]) {
  const entries = new Map<string, string>();
  const assets: { source: string; name: string }[] = [];
  for (const source of files) {
    if (source.endsWith(".map")) continue;
    if (source.endsWith(".bundle.hbc")) {
      entries.set(source.slice(0, -4), source);
    } else if (source.endsWith(".bundle")) {
      if (!entries.has(source)) entries.set(source, source);
    } else {
      assets.push({ source, name: source });
    }
  }
  for (const [name, source] of entries) assets.push({ source, name });
  return assets;
}
