/**
 * Layout used by released artifact readers and adapters that did not declare
 * their embedded bundle. New adapters declare their own layout.
 */
export const legacyEmbeddedBundle = {
  android: "index.android.bundle",
  ios: "main.jsbundle",
} as const;
