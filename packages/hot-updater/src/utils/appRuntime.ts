import { readFileSync } from "node:fs";
import path from "node:path";

import { reactNativeRuntimeCapabilities } from "@hot-updater-internal/react-native-tools/runtime";
import { legacyReactNativeSandbox } from "@hot-updater-internal/react-native-tools/sandbox";
import {
  packagedRuntimeGuides,
  runtimeGuideForBuild,
} from "@hot-updater/cli-tools";
import { nitroUIRuntime } from "@hot-updater/nitro-ui/adapter";
import type { BuildAdapter, BuildRuntime } from "@hot-updater/plugin-core";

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
  // Legacy: adapters and custom wrappers from before BuildAdapter.runtime.
  const name = typeof adapter === "string" ? adapter : adapter.name;
  const legacy = packagedRuntimeGuides.find((guide) =>
    guide.legacyAdapterNames.includes(name),
  );
  const candidates = legacy ? [legacy] : declaredAppRuntimes(dependencies);
  if (candidates.length !== 1) return undefined;
  const guide = candidates[0]!;
  // The CLI bundles only the oldest adapters' missing Node tooling, never the device runtimes.
  if (guide.id === runtimeGuideForBuild("bare").id)
    return {
      ...guide,
      ...reactNativeRuntimeCapabilities,
      sandbox: legacyReactNativeSandbox(name),
    };
  if (guide.id === nitroUIRuntime.id) return nitroUIRuntime;
  return guide;
}

export const appRuntime = (adapter: Adapter, dependencies: Dependencies) =>
  resolveAppRuntime(adapter, dependencies)?.id;
