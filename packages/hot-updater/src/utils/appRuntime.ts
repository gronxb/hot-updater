import { readFileSync } from "node:fs";
import path from "node:path";

import { packagedRuntimeGuides } from "@hot-updater/cli-tools";
import type { BuildAdapter, BuildRuntime } from "@hot-updater/plugin-core";

import { withFallbackRuntimeTooling } from "./runtimeToolingFallback";

type Adapter = string | Pick<BuildAdapter, "name" | "runtime">;
type Dependencies = Readonly<Record<string, string>>;

/** Only the target manifest identifies the app. Node resolution can find sibling SDKs. */
export function declaredAppDependencies(cwd: string): Dependencies {
  try {
    const manifest = JSON.parse(
      readFileSync(path.join(cwd, "package.json"), "utf8"),
    );
    return {
      ...manifest.peerDependencies,
      ...manifest.optionalDependencies,
      ...manifest.devDependencies,
      ...manifest.dependencies,
    };
  } catch {
    return {};
  }
}

export const declaredAppRuntimes = (
  dependencies: Dependencies,
): BuildRuntime[] =>
  packagedRuntimeGuides.filter((guide) =>
    [guide.sdkPackage, ...guide.frameworkPackages].some((name) =>
      Boolean(dependencies[name]),
    ),
  );

/** Explicit framework metadata wins, including on wrappers that change the adapter's name. */
export function resolveAppRuntime(
  adapter: Adapter,
  dependencies: Dependencies,
): BuildRuntime | undefined {
  if (typeof adapter !== "string" && adapter.runtime) return adapter.runtime;
  // Adapters without BuildAdapter.runtime can still identify the runtime by name.
  const name = typeof adapter === "string" ? adapter : adapter.name;
  const match = packagedRuntimeGuides.find((guide) =>
    guide.adapterAliases.includes(name),
  );
  const candidates = match ? [match] : declaredAppRuntimes(dependencies);
  if (candidates.length !== 1) return undefined;
  return withFallbackRuntimeTooling(candidates[0]!, name);
}

export const appRuntime = (adapter: Adapter, dependencies: Dependencies) =>
  resolveAppRuntime(adapter, dependencies)?.id;
