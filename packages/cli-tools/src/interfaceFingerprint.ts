import type * as Tools from "@hot-updater-internal/react-native-tools/fingerprint";

import { legacyBuildAdapter } from "./legacyBuildAdapter";

export type {
  NativeDependency,
  NativeInterface,
} from "@hot-updater-internal/react-native-tools/fingerprint";

/** Legacy cli-tools exports. Only callers that request an RN operation load its Node tooling. */
export const INTERFACE_FINGERPRINT_ENGINE = "hot-updater/interface@1";
export const reactNativeConfigCommand: typeof Tools.reactNativeConfigCommand = (
  ...args
) => legacyBuildAdapter().reactNativeConfigCommand(...args);
export const autolinkingConfigCommand: typeof Tools.autolinkingConfigCommand = (
  ...args
) => legacyBuildAdapter().autolinkingConfigCommand(...args);
export const resolveExpoAutolinking: typeof Tools.resolveExpoAutolinking = (
  ...args
) => legacyBuildAdapter().resolveExpoAutolinking(...args);
export const readGradleFlags: typeof Tools.readGradleFlags = (...args) =>
  legacyBuildAdapter().readGradleFlags(...args);
export const readReactNativeInterface: typeof Tools.readReactNativeInterface = (
  ...args
) => legacyBuildAdapter().readReactNativeInterface(...args);
export const isCodegenSpecFile: typeof Tools.isCodegenSpecFile = (...args) =>
  legacyBuildAdapter().isCodegenSpecFile(...args);
export const createInterfaceFingerprint: typeof Tools.createInterfaceFingerprint =
  (...args) => legacyBuildAdapter().createInterfaceFingerprint(...args);
export const reactNativeCliFingerprint: typeof Tools.reactNativeCliFingerprint =
  (...args) => legacyBuildAdapter().reactNativeCliFingerprint(...args);
