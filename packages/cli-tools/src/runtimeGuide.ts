import type { BuildRuntime } from "@hot-updater/plugin-core";

import adapters from "./generated/initAdapters";
import descriptors from "./generated/runtimeGuides";

/** Metadata for SDKs included in the interactive initializer. */
export interface RuntimeGuide extends BuildRuntime {
  frameworkPackages: readonly string[];
  legacyAdapterNames: readonly string[];
  setupGuide: string;
  clientConfig: "javascript" | "native";
  runtimePackages: readonly string[];
  legacyClientPluginModules?: Readonly<Record<string, readonly string[]>>;
  defaultUpdateStrategy: "fingerprint" | "appVersion";
}

/** SDK-owned metadata bundled with the CLI for setup before installing a device SDK. */
export const packagedRuntimeGuides = descriptors as readonly RuntimeGuide[];

/** Omitted build is the historical React Native CLI setup signature. */
export function runtimeGuideForBuild(build = "bare"): RuntimeGuide {
  const runtime = Object.hasOwn(adapters, build)
    ? adapters[build as keyof typeof adapters].runtime
    : build;
  const guide = packagedRuntimeGuides.find(
    ({ id, legacyAdapterNames }) =>
      id === runtime || legacyAdapterNames.includes(build),
  );
  if (!guide)
    throw new Error(`No runtime setup guide for build adapter ${build}.`);
  return guide;
}
