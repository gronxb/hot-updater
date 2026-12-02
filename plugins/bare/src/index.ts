import {
  reactNativeCli,
  type ReactNativeCliAdapterConfig,
} from "@hot-updater/react-native/adapter";

export type BareAdapterConfig = ReactNativeCliAdapterConfig & {
  enableHermes: boolean;
};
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
