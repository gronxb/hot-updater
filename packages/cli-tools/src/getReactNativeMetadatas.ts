import type { ReactNativeMetadata } from "@hot-updater-internal/react-native-tools/metadata";

import { legacyBuildAdapter } from "./legacyBuildAdapter";

export type { ReactNativeMetadata } from "@hot-updater-internal/react-native-tools/metadata";

/** Legacy: the Node-only metadata helper formerly lived on cli-tools' root entry. */
export const getReactNativeMetadatas = (cwd?: string): ReactNativeMetadata =>
  legacyBuildAdapter().getReactNativeMetadatas(cwd);
