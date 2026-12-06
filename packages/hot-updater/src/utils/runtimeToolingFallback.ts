import { reactNativeRuntimeCapabilities } from "@hot-updater-internal/react-native-tools/runtime";
import { fallbackReactNativeSandbox } from "@hot-updater-internal/react-native-tools/sandbox";
import { nitroUIRuntime } from "@hot-updater/nitro-ui/adapter";
import type { BuildRuntime } from "@hot-updater/plugin-core";

/**
 * Node tooling for adapters that don't declare `BuildAdapter.runtime`:
 * React Native's adapters from before `runtime`, and Nitro UI's 1.2.0-rc.64
 * `nitroUI()`. The CLI bundles only this tooling, never a device runtime.
 */
const fallbackRuntimeTooling: Readonly<
  Record<string, (adapterName: string) => Partial<BuildRuntime>>
> = {
  "react-native": (adapterName) => ({
    ...reactNativeRuntimeCapabilities,
    sandbox: fallbackReactNativeSandbox(adapterName),
  }),
  "nitro-ui": () => nitroUIRuntime,
};

/** Supply the tooling when the adapter does not declare its runtime. */
export const withFallbackRuntimeTooling = (
  runtime: BuildRuntime,
  adapterName: string,
): BuildRuntime =>
  Object.hasOwn(fallbackRuntimeTooling, runtime.id)
    ? { ...runtime, ...fallbackRuntimeTooling[runtime.id]!(adapterName) }
    : runtime;
