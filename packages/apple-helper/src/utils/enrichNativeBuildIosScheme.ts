import fs from "fs";
import path from "path";

import { usesSwiftPackageManager } from "@hot-updater-internal/react-native-tools/sandbox";
import {
  getCwd,
  p,
  type ResolvedNativeBuildIosScheme,
} from "@hot-updater/cli-tools";

const resolveExportOptionsPlist = (exportOptionsPlist?: string) => {
  const resolvedExportOptionsPlist = exportOptionsPlist
    ? path.isAbsolute(exportOptionsPlist)
      ? exportOptionsPlist
      : path.resolve(getCwd(), exportOptionsPlist)
    : undefined;

  if (
    resolvedExportOptionsPlist &&
    !fs.existsSync(resolvedExportOptionsPlist)
  ) {
    p.log.error(
      `exportOptionsPlist doesn't exist in ${resolvedExportOptionsPlist}`,
    );
    process.exit(1);
  }

  return resolvedExportOptionsPlist;
};

/**
 * Validated scheme filled nullish values with default values.
 */
export type EnrichedNativeBuildIosScheme = ResolvedNativeBuildIosScheme &
  Required<
    Pick<
      ResolvedNativeBuildIosScheme,
      "platform" | "installPods" | "configuration" | "destination" | "simulator"
    >
  > & { hotUpdaterSchemeName: string };
export const enrichNativeBuildIosScheme = async ({
  scheme,
  hotUpdaterSchemeName,
}: {
  scheme: ResolvedNativeBuildIosScheme;
  hotUpdaterSchemeName: string;
}): Promise<EnrichedNativeBuildIosScheme> => {
  const iosDir = path.join(getCwd(), "ios");
  return {
    platform: "ios",
    configuration: "Release",
    destination: [],
    simulator: false,
    ...scheme,
    // The adapter may have generated the iOS project during prebuild.
    installPods:
      scheme.installPods ??
      (fs.existsSync(path.join(iosDir, "Podfile")) ||
        usesSwiftPackageManager(iosDir)),
    exportOptionsPlist: resolveExportOptionsPlist(scheme.exportOptionsPlist),
    hotUpdaterSchemeName,
  };
};
