import { reactNativeRuntimeCapabilities } from "@hot-updater-internal/react-native-tools/runtime";
import { legacyReactNativeSandbox } from "@hot-updater-internal/react-native-tools/sandbox";
import { nitroUIRuntime } from "@hot-updater/nitro-ui/adapter";
import type { BuildRuntime } from "@hot-updater/plugin-core";

/**
 * Legacy: the Node tooling of runtimes whose released adapters set no
 * `BuildAdapter.runtime`, by runtime ID, from the adapter's name: React
 * Native's adapters from before `runtime`, and Nitro UI's 1.2.0-rc.64
 * `nitroUI()`. The CLI bundles only this tooling, never a device runtime.
 */
const legacyRuntimeTooling: Readonly<
  Record<string, (adapterName: string) => Partial<BuildRuntime>>
> = {
  "react-native": (adapterName) => ({
    ...reactNativeRuntimeCapabilities,
    sandbox: legacyReactNativeSandbox(adapterName),
  }),
  "nitro-ui": () => nitroUIRuntime,
};

/** Legacy: a packaged runtime with the tooling its released adapters lacked. */
export const withLegacyRuntimeTooling = (
  runtime: BuildRuntime,
  adapterName: string,
): BuildRuntime =>
  Object.hasOwn(legacyRuntimeTooling, runtime.id)
    ? { ...runtime, ...legacyRuntimeTooling[runtime.id]!(adapterName) }
    : runtime;
