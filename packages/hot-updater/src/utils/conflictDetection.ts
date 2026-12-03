import { readFileSync } from "node:fs";
import path from "node:path";

import { getPackageManager, p } from "@hot-updater/cli-tools";

const reactNativeAdapters = new Set([
  "react-native-cli",
  "bare",
  "expo",
  "rock",
  "one",
]);

/** Check the target app's own dependencies. A sibling can hoist expo-updates. */
export function hasExpoUpdates(cwd: string, adapter?: string): boolean {
  if (adapter === "nitro-ui") return false;
  try {
    const manifest = JSON.parse(
      readFileSync(path.join(cwd, "package.json"), "utf8"),
    );
    const sections = [
      manifest.dependencies,
      manifest.devDependencies,
      manifest.optionalDependencies,
      manifest.peerDependencies,
    ];
    const declares = (name: string) =>
      sections.some((dependencies) => dependencies?.[name] != null);
    return (
      declares("expo-updates") &&
      (adapter === undefined ||
        reactNativeAdapters.has(adapter) ||
        declares("react-native") ||
        declares("@hot-updater/react-native"))
    );
  } catch {
    return false;
  }
}

export function ensureNoConflicts(adapter: string, cwd: string): void {
  if (!hasExpoUpdates(cwd, adapter)) return;

  const manager = getPackageManager(cwd);
  const command = manager === "npm" ? "uninstall" : "remove";
  p.log.error(
    "expo-updates and Hot Updater both load the React Native bundle at startup.",
  );
  p.log.info(
    `Remove expo-updates from this app: ${manager} ${command} expo-updates`,
  );
  process.exit(1);
}
