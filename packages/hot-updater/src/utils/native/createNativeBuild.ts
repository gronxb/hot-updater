import fs from "fs";
import path from "path";

import type { BuildAdapter } from "@hot-updater/plugin-core";
import { NIL_UUID, type Platform } from "@hot-updater/protocol";

/** The kinds of artifact `native-build android` and `native-build ios` produce. */
export type NativeBuildArtifactKind = "apk" | "aab" | "ipa" | "app";

/**
 * What a native build compiled in, whichever of `fingerprintHash` and
 * `appVersion` the update strategy selects by.
 */
export type NativeBuildTarget =
  | { fingerprintHash: string; appVersion: null }
  | { fingerprintHash: null; appVersion: string };

/**
 * What `native-build android` and `native-build ios` built: the artifact under the output
 * path, and the values compiled into it that select its updates.
 */
export type NativeBuildResult = NativeBuildTarget & {
  platform: Platform;
  /** The `nativeBuild` scheme built. */
  scheme: string;
  /**
   * The MIN_BUNDLE_ID the app reports, the ID of the built-in bundle: the
   * nil UUID for a debug SDK that reports no built-in bundle.
   */
  minBundleId: string;
  /** The default channel compiled in. */
  channel: string;
  artifactPath: string;
  artifactKind: NativeBuildArtifactKind;
  /** File name in the native app when the build adapter supplies its own layout. */
  embeddedBundleFile?: string;
  /** The build adapter's `builtInTargetFile`, next to the embedded bundle. */
  builtInTargetFile?: string;
  /** The corresponding path in OTA manifests. Absent on builds cached by older CLIs. */
  artifactEntryFile?: string;
  /**
   * The build number the artifact reports, its `CFBundleVersion` or
   * `versionCode`: null when it can't be read, and absent from a build
   * cached before it was recorded.
   */
  buildNumber?: string | null;
  /**
   * The app version the artifact reports, its `CFBundleShortVersionString`
   * or `versionName`, whatever the update strategy: null when it can't be
   * read, and absent from a build cached before it was recorded.
   */
  nativeAppVersion?: string | null;
  /**
   * The `method` of the export options an `.ipa` was exported with, as they
   * say it: absent for an import, which has none, and for any other
   * artifact.
   */
  exportMethod?: string;
};

/**
 * What `createNativeBuild` built, before the command checks the artifact:
 * its channel is undefined when the build's own reader couldn't read it
 * exactly, and the command reads it from the artifact.
 */
export type BuiltNativeBuild = NativeBuildResult extends infer Result
  ? Result extends NativeBuildResult
    ? Omit<Result, "channel"> & { channel: string | undefined }
    : never
  : never;

const ARTIFACT_KINDS: Record<string, NativeBuildArtifactKind> = {
  ".apk": "apk",
  ".aab": "aab",
  ".ipa": "ipa",
  ".app": "app",
};

/** The channel an app without a default channel reports. */
const DEFAULT_CHANNEL = "production";

/**
 * Runs the build and the adapter's postbuild, then copies the output to
 * `outputPath`, and disposes of the build's temporary directory whether the
 * copy is made or not. The adapter's prebuild has already run, in
 * `prepareNativeBuild`.
 */
export const createNativeBuild = async ({
  platform,
  scheme,
  minBundleId,
  target,
  debug,
  outputPath,
  buildAdapter,
  builder,
}: {
  platform: Platform;
  scheme: string;
  minBundleId: string;
  target: NativeBuildTarget;
  /** Whether this build uses a debug scheme. */
  debug: boolean;
  outputPath: string;
  buildAdapter: BuildAdapter;
  builder: () => Promise<{
    buildDirectory: string;
    buildArtifactPath: string;
    /** The `method` of the export options an `.ipa` was exported with. */
    exportMethod?: string;
    /**
     * What the built app reports at runtime, read from the artifact, which
     * an `xcconfig`, `extraParams`, flavors and build types shape.
     */
    builtApp?: {
      appVersion: string | null;
      /** The artifact's `CFBundleVersion` or `versionCode`. */
      buildNumber?: string | null;
      /**
       * null for none, which the native SDK reports as `production`, and
       * undefined when the artifact's cannot be read exactly.
       */
      channel?: string | null;
    };
    /**
     * Removes `buildDirectory` when it is temporary, once the artifact is
     * copied out of it.
     */
    dispose?: () => Promise<void>;
  }>;
}): Promise<BuiltNativeBuild> => {
  const { buildDirectory, buildArtifactPath, builtApp, exportMethod, dispose } =
    await builder();
  try {
    // run postbuild hook
    await buildAdapter.nativeBuild?.postbuild?.({ platform });

    const artifactKind = ARTIFACT_KINDS[path.extname(buildArtifactPath)];
    if (!artifactKind) {
      throw new Error(`Unexpected native build artifact: ${buildArtifactPath}`);
    }

    // Never the project's: the artifact's channel, or none read yet.
    const channel =
      builtApp?.channel === undefined
        ? undefined
        : (builtApp.channel ?? DEFAULT_CHANNEL);
    const builtTarget: NativeBuildTarget =
      target.appVersion !== null && builtApp?.appVersion
        ? { fingerprintHash: null, appVersion: builtApp.appVersion }
        : target;

    // copy artifacts to outputPath
    await fs.promises.mkdir(outputPath, { recursive: true });
    await fs.promises.rm(outputPath, {
      recursive: true,
      force: true,
    });
    await fs.promises.cp(buildDirectory, outputPath, {
      recursive: true,
    });

    return {
      platform,
      scheme,
      // A standalone Apple host reads the supplied build ID from Info.plist
      // in every configuration. RN and Android debug SDKs report nil.
      minBundleId:
        debug &&
        !(platform === "ios" && buildAdapter.nativeBuild?.iosInfoPlistIdentity)
          ? NIL_UUID
          : minBundleId,
      channel,
      ...builtTarget,
      artifactPath: path.join(
        outputPath,
        path.relative(buildDirectory, buildArtifactPath),
      ),
      artifactKind,
      ...(buildAdapter.nativeBuild?.artifactEntry && {
        artifactEntryFile: buildAdapter.nativeBuild.artifactEntry[platform],
      }),
      ...(buildAdapter.nativeBuild?.embeddedBundle && {
        embeddedBundleFile: buildAdapter.nativeBuild.embeddedBundle[platform],
      }),
      ...(buildAdapter.nativeBuild?.builtInTargetFile && {
        builtInTargetFile: buildAdapter.nativeBuild.builtInTargetFile[platform],
      }),
      ...(builtApp?.buildNumber === undefined
        ? {}
        : { buildNumber: builtApp.buildNumber }),
      // Read from the artifact; a build that read none reports null, not
      // the project's version, which the artifact may not carry.
      nativeAppVersion: builtApp?.appVersion || null,
      ...(exportMethod === undefined ? {} : { exportMethod }),
    };
  } finally {
    await dispose?.();
  }
};
