import { getPackageManager, p } from "@hot-updater/cli-tools";

import { appRuntime, declaredAppDependencies } from "./appRuntime";

/** Check the target app's own dependencies. A sibling can hoist expo-updates. */
export function hasExpoUpdates(cwd: string, adapter?: string): boolean {
  const deps = declaredAppDependencies(cwd);
  return (
    Boolean(deps["expo-updates"]) &&
    (adapter === undefined || appRuntime(adapter, deps) === "react-native")
  );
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
