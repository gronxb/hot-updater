import { getPackageManager, p } from "@hot-updater/cli-tools";
import type { BuildAdapter, BuildRuntime } from "@hot-updater/plugin-core";

import { declaredAppDependencies, resolveAppRuntime } from "./appRuntime";

export const runtimeConflicts = (
  runtime: BuildRuntime,
  deps: Readonly<Record<string, string>>,
) =>
  (runtime.conflictingPackages ?? []).filter((pkg) => Boolean(deps[pkg.name]));

export function ensureNoConflicts(
  adapter: string | BuildAdapter,
  cwd: string,
): void {
  const deps = declaredAppDependencies(cwd);
  const runtime = resolveAppRuntime(adapter, deps);
  if (!runtime) return;
  for (const conflict of runtimeConflicts(runtime, deps)) {
    const manager = getPackageManager(cwd);
    const command = manager === "npm" ? "uninstall" : "remove";
    p.log.error(conflict.message);
    p.log.info(
      `Remove ${conflict.name} from this app: ${manager} ${command} ${conflict.name}`,
    );
    process.exit(1);
  }
}
