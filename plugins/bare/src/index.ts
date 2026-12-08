import {
  reactNativeCli,
  type ReactNativeCliAdapterConfig,
} from "@hot-updater/react-native/adapter";

/**
 * @deprecated Use `ReactNativeCliAdapterConfig` from
 * `@hot-updater/react-native/adapter`.
 */
export type BareAdapterConfig = ReactNativeCliAdapterConfig & {
  enableHermes: boolean;
};
/**
 * @deprecated `@hot-updater/bare` is deprecated. Use `reactNativeCli()` from
 * `@hot-updater/react-native/adapter`, then uninstall `@hot-updater/bare`.
 */
export const bare =
  (config: BareAdapterConfig): ReturnType<typeof reactNativeCli> =>
  (args) => ({
    ...reactNativeCli({
      ...config,
      enableHermes: config.enableHermes ?? false,
    })(args),
    name: "bare",
  });

export {
  reactNativeCliFingerprint as bareFingerprint,
  getHermesCommand,
  compileHermes,
} from "@hot-updater/react-native/adapter";
