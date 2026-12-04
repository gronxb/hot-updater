import type { Bundle, Platform } from "@hot-updater/protocol";

import type { AnyHotUpdaterPlugin } from "../serverPlugin/definePlugin";
import type { ConfiguredDatabase } from "./databaseConfig";

export type { Bundle, Platform } from "@hot-updater/protocol";

export * from "./utils";
export * from "./public";

/**
 * A value, or a function that returns it, called on first use: an
 * adapter shared by servers and the CLI takes its credentials so, as a
 * string from a server's own environment or as `secret("<name>")` from
 * `hot-updater.config.ts`, which loads without reading a secret.
 */
export type Lazy<T> = T | (() => T | Promise<T>);

/** The value of a `Lazy`, calling its function. */
export const resolveLazy = async <T>(value: Lazy<T>): Promise<T> =>
  typeof value === "function" ? await (value as () => T | Promise<T>)() : value;

/**
 * The brand of a `SecretRef`, `Symbol.for("@hot-updater/secret-ref")` at
 * runtime: `hot-updater`'s `secret()` sets it, and the CLI recognizes a
 * reference by it, so a plain string or function is none.
 */
declare const secretRefBrand: unique symbol;

/**
 * `secret("<name>")` in `hot-updater.config.ts`: the secret the config's
 * `secrets` adapter holds as `name`. Called, it reads the value, the
 * environment first, so it is a `Lazy<string>` any adapter credential
 * takes; the build credentials, such as `signing.keystore`, take only a
 * reference, which the CLI resolves by `name` for its kind.
 */
export type SecretRef = (() => Promise<string>) & {
  readonly [secretRefBrand]: true;
  /** The secret's name in the config's `secrets` adapter. */
  readonly name: string;
};

export interface BuildAdapterArgs {
  cwd: string;
}

export interface BuildAdapterConfig {
  outDir?: string;
}

/**
 * One input of a native fingerprint, listed in fingerprint.json so doctor and
 * deploy can show what changed. A build adapter's fingerprint returns these.
 */
export type NativeFingerprintSource =
  | {
      type: "file" | "dir";
      filePath: string;
      reasons: string[];
      hash: string | null;
      debugInfo?: unknown;
    }
  | {
      type: "contents";
      id: string;
      contents: string | Uint8Array;
      reasons: string[];
      hash: string | null;
      debugInfo?: unknown;
    };

/** What a build adapter's fingerprint computes for one platform. */
export interface NativeFingerprint {
  /**
   * What computed `hash`, such as `hot-updater/interface@1`. fingerprint.json
   * records it, so a hash that changes with its engine is reported as such.
   */
  engine?: string;
  hash: string;
  sources: NativeFingerprintSource[];
}

/** The `fingerprint` settings of hot-updater.config.ts, for one platform. */
export interface NativeFingerprintOptions {
  platform: Platform;
  extraSources?: FingerprintExtraSources;
  ignorePaths?: string[];
  nativeVersion?: string | number;
  debug?: boolean;
}

/**
 * Computes the native fingerprint of a project for one platform. A build
 * adapter implements it to fingerprint the native interface its framework
 * exposes to JavaScript.
 */
export type NativeFingerprintProvider = (
  options: NativeFingerprintOptions,
) => Promise<NativeFingerprint>;

/** An adapter's preparation of native sources and environment for CocoaPods. */
export type PreparePods = (context: {
  cwd: string;
  sourceDir: string;
  /** Run a build step in the app directory, with progress and a diagnostic on failure. */
  run: (title: string, executable: string, args: string[]) => Promise<void>;
}) => Promise<{ codegen?: boolean; env?: Record<string, string> }>;

/** An integration issue an app runtime can report through the CLI. */
export interface RuntimeDiagnostic {
  type: "error" | "warning";
  platform: Platform | "project";
  code: string;
  message: string;
  resolution: string;
  paths?: string[];
  commands?: string[];
}

/** SDK-owned loader checks. Paths are relative to the app root. */
export interface RuntimeHostChecks {
  files: Readonly<Record<Platform, readonly string[]>>;
  inspect: (
    platform: Platform,
    files: readonly { path: string; source: string }[],
  ) => {
    bundleProviderConfigured?: boolean;
    issues: RuntimeDiagnostic[];
  };
  /** The host's channel and public key are expected in the native project files. */
  checkNativeConfig?: boolean;
  /** Some hosts are generated at build time and can be absent during setup. */
  missingNativeProject?: RuntimeDiagnostic;
  /** Some native module discoverers only consider app runtime dependencies. */
  devOnlySdk?: RuntimeDiagnostic;
}

/** Native integrations and diagnostics provided by a sandbox launcher. */
export interface NativeBuildSandboxSupport {
  platforms: readonly Platform[];
  /** Human-readable owner used in a refusal. */
  label?: string;
  /** Fallback for projects that obtain the Android Gradle plugin version from their framework. */
  androidGradlePluginMajor?: (cwd: string) => number | null;
  /** Runtime-specific sandbox restrictions and unverified combinations. Errors block a native build. */
  diagnose?: (context: {
    platform: Platform;
    cwd: string;
    scheme: string;
  }) => readonly RuntimeDiagnostic[];
}

/** A mobile framework's SDK and tooling contract. A custom adapter may declare its own. */
export interface BuildRuntime {
  id: string;
  sdkPackage: string;
  /** Additional app dependencies that identify this framework before installing the OTA SDK. */
  frameworkPackages?: readonly string[];
  clientPluginExports?: Readonly<Record<string, string>>;
  conflictingPackages?: readonly {
    name: string;
    code: string;
    message: string;
  }[];
  host?: RuntimeHostChecks;
  /** Omit when the SDK does not supply a sandbox launcher. */
  sandbox?: NativeBuildSandboxSupport;
  /** Runs once before pod install, when the iOS project actually uses CocoaPods. */
  preparePods?: PreparePods;
  /** Gradle project property a framework uses for its Windows CMake object path limit. */
  windowsCmakeObjectPathMaxProperty?: string;
}

/** Config and native package paths resolved by the build adapter's linker. */
export interface NativeBuildLinkedInputs {
  readonly config: Readonly<Record<string, unknown>>;
  readonly packages: readonly {
    readonly name: string;
    readonly root: string;
    readonly extras: readonly string[];
  }[];
}

export type NativeBuildLinkedInputsProvider = (options: {
  platform: Platform;
  env: Record<string, string | undefined>;
}) => Promise<NativeBuildLinkedInputs>;

/**
 * Gradle source a build leaves out while a project property has a value,
 * such as React Native's template's JavaScriptCore dependency while
 * `hermesEnabled` is `true`. A build adapter names it so a dynamic version
 * reached only through it leaves the build cacheable.
 */
export interface NativeBuildKeyGradleBranch {
  /**
   * The Gradle project property, read as Gradle does from
   * `ORG_GRADLE_PROJECT_<property>`, else the Android project's
   * `gradle.properties`.
   */
  readonly property: string;
  /** The property's value that leaves `source` out. */
  readonly value: string;
  /**
   * The source left out: a dependency it declares through a variable whose
   * version Gradle resolves anew doesn't make the build uncacheable.
   */
  readonly source: RegExp;
}

/**
 * What a framework's native build reads beyond what the native build key
 * covers for every build (the repository's files, the native projects,
 * Gradle, Xcode, CocoaPods, lockfiles, signing, and toolchains), so the key
 * policy holds no framework's knowledge. A build adapter without it is keyed
 * with React Native's rules.
 */
export interface NativeBuildKeyRules {
  /**
   * Prefixes of the environment variables the build reads whatever the
   * project names, by platform, such as React Native's `RCT_`.
   */
  readonly envPrefixes?: Readonly<Partial<Record<Platform, readonly string[]>>>;
  /** Environment variables the build reads, such as `BABEL_ENV`. */
  readonly envNames?: readonly string[];
  /**
   * Prefixes of the variables the app bundles, such as Expo's
   * `EXPO_PUBLIC_`: public whatever their name, so they key the build even
   * when named like a credential.
   */
  readonly publicEnvPrefixes?: readonly string[];
  /**
   * The framework's JavaScript config files, matched against their path
   * from the app, such as `metro.config.js`: each `process.env` read by name
   * keys the build, and a read by a computed name makes it uncacheable.
   */
  readonly configFiles?: readonly RegExp[];
  /**
   * Folders of a package that only one platform's build reads, beyond
   * `android`, `ios`, `apple`, and `macos`, such as React Native's
   * `ReactAndroid`: the other platform's key leaves them out.
   */
  readonly platformDirs?: Readonly<
    Partial<Record<Platform, readonly string[]>>
  >;
  /** Gradle source the framework's build leaves out by a project property. */
  readonly gradleBranches?: readonly NativeBuildKeyGradleBranch[];
}

/** Instructions for native config files regenerated by a framework's prebuild. */
export interface GeneratedNativeProject {
  command: string;
  channelInstructions(channel: string): string;
  overwritesChannel: string;
  configureLoader: readonly string[];
  configurePublicKey: readonly string[];
  /**
   * Where the project answers App Store export compliance, which the
   * prebuild writes into Info.plist as `ITSAppUsesNonExemptEncryption`,
   * such as Expo's `ios.config.usesNonExemptEncryption in the app config`.
   */
  exportComplianceSetting?: string;
}

export interface BuildAdapter {
  /** Maps compiler output paths (relative to buildPath) to archive names, omitting build-only files. */
  archiveFiles?: (
    files: readonly string[],
  ) => readonly { source: string; name: string }[];
  /** Device SDK and native integration this adapter builds for. */
  runtime?: BuildRuntime;
  nativeBuild?: {
    /** The configuration that generates this app's native project, when applicable. */
    generatedProject?: () => GeneratedNativeProject | null;
    /** Framework version or settings checks that belong to this build adapter. */
    diagnose?: () => readonly RuntimeDiagnostic[];
    /** Override the runtime's sandbox launcher support for this build system. */
    sandbox?: NativeBuildSandboxSupport;
    /** Native linker inputs for the build cache. */
    linkedNativeInputs?: NativeBuildLinkedInputsProvider;
    /** Installed adapter package whose manifest declares its build-time hotUpdater.fingerprint export. */
    fingerprintPackage?: string;
    /** Validate the host's build-time fingerprint integration before deriving a deploy target. */
    validateFingerprint?: () => void;
    /** Digest of the runtime’s linked native modules, used in the native build cache key. */
    linkedNativeHash?: (platform: Platform) => Promise<string>;
    /** What the framework's build reads, for the native build cache key. */
    buildKeyRules?: NativeBuildKeyRules;
    /** The executable entry's relative path in an OTA manifest, also used to register a built-in patch base. */
    artifactEntry?: { ios: string; android: string };
    /** Enforce the embedded entry and identity before tracking a release. Defaults to true with an explicit embeddedBundle. */
    verifyEmbeddedBundle?: boolean;
    /** The executable bundle file name inside each platform’s native artifact. */
    embeddedBundle?: { ios: string; android: string };
    /**
     * A file next to `embeddedBundle` naming what the native build compiled
     * for an update's bytecode to run against, such as Nitro UI's static
     * framework ID. Registering a build records its contents with the
     * built-in bundle, and a deploy passes them to `build` as `builtInTarget`.
     */
    builtInTargetFile?: { ios: string; android: string };
    /** Read the built-in UUID and fingerprint from the Apple host's Info.plist. */
    iosInfoPlistIdentity?: boolean;
    /**
     * Fingerprints the native interface JavaScript depends on. The CLI
     * records the adapter's name and result in fingerprint.json.
     */
    fingerprint?: NativeFingerprintProvider;
    /**
     * Legacy adapters without runtime metadata can inherit the fingerprint
     * of a known React Native app. Set false to require appVersion instead.
     */
    allowDefaultFingerprint?: boolean;
    /** Resolves the public key embedded by the native build configuration. */
    getBundleSigningPublicKey?: () => Promise<{
      readonly publicKey: string;
    } | null>;
    /** Resolves native configuration files that must affect the fingerprint. */
    getFingerprintExtraSources?: () => Promise<readonly string[]>;
    /**
     * What `prebuild` would write into a platform's native project, read
     * without writing it, for commands that only look the project up, such
     * as `native-build find`. A value it leaves out is read from the native
     * project as it is.
     */
    getNativeProjectValues?: (args: { platform: Platform }) => Promise<{
      /**
       * The app version the prebuild writes as the app's own: Android's
       * `defaultConfig` `versionName`, which a product flavor's still
       * overrides, and the iOS app's Info.plist.
       */
      readonly appVersion?: string;
      /** The channel the native build would embed. */
      readonly channel?: string;
      /**
       * The trust-anchor file the prebuild embeds as the bundle signing
       * public key, such as the Expo config plugin's `publicKeyPath`.
       */
      readonly publicKeyPath?: string;
    }>;
    prebuild?: (args: { platform: Platform }) => Promise<void>;
    postbuild?: (args: { platform: Platform }) => Promise<void>;
  };
  build: (args: {
    platform: Platform;
    /**
     * The `builtInTargetFile` contents of the native build this update
     * patches from, the deploy scope's store build or its newest: absent when
     * that build recorded none, or the scope has no registered build.
     */
    builtInTarget?: string;
  }) => Promise<{
    buildPath: string;
    bundleId: string;
    stdout: string | null;
  }>;
  name: string;
}

/**
 * Android native build gradle configuration.
 */
/** The options of a native build scheme's `sandbox`, which turn it on. */
export interface NativeBuildSandboxOptions {
  /**
   * The URL scheme the sandbox build registers, which its preview links and
   * QR codes open: lower case, a letter then up to 63 letters, digits, `+`,
   * `.` or `-`, none the app registers itself, and not `http`, `https`,
   * `file`, `data`, `javascript`, `true` or `false`. A build keeps the scheme it
   * was built with, so a changed one takes effect at the next sandbox build.
   *
   * @default "hu-sandbox-<bundleIdentifier | packageName>"
   */
  urlScheme?: string;
}

export interface NativeBuildAndroidScheme {
  /**
   * Android application module build variant.
   *
   * @example Debug, Release
   * @default Release
   */
  variant?: string;

  /**
   * Artifact type.
   *
   * If `true`, the generated artifact type is `.aab`.
   * If `false`, the generated artifact type is `.apk`.
   *
   * @default true
   */
  aab?: boolean;

  /**
   * Android application module name.
   *
   * @default app
   */
  appModuleName?: string;

  /**
   * Android application package name.
   */
  packageName: string;

  /**
   * Android application ID.
   *
   * @default same as packageName
   */
  applicationId?: string;

  /**
   * Signs a release variant with a keystore the CLI resolves: `keystore` is
   * `secret("<name>")`, the `android-keystore` the config's `secrets` adapter
   * holds as `<name>`, which the `HOT_UPDATER_ANDROID_KEYSTORE_*`
   * environment variables override. Debug variants keep the debug keystore
   * and resolve nothing. Without it, the variant's own `signingConfig` signs.
   *
   * @example { keystore: secret("release-keystore") }
   */
  signing?: { keystore: SecretRef };

  /**
   * Builds the app with the sandbox native layer, for testing OTA bundles on
   * a device, as a separate app: the application ID gets a `.sandbox` suffix.
   * It embeds the project's channel, as any scheme's build does, and reaches
   * Google Play's internal testing only. No other build compiles the layer.
   * An object turns it on with options: `urlScheme` is the URL scheme its
   * preview links and QR codes open, `hu-sandbox-<packageName>` by default.
   *
   * @default false
   * @example { urlScheme: "acme-preview" }
   */
  sandbox?: boolean | NativeBuildSandboxOptions;
}

export type IosBuildDestination =
  | { id: string }
  | { name: string }
  | "ios-device"
  | "ios-simulator";
// TODO: support other apple platforms
// | "mac"
// | "mac-catalyst"
// | "visionos-device"
// | "visionos-simulator"
// | "tvos"
// | "tvos-simulator"
// | "watchos"
// | "watchos-simulator";

/**
 * Supported Apple platforms for building and deployment
 */
export const supportedIosPlatforms = {
  ios: "ios",
  // TODO: support other apple platforms
  // macos: "macos",
  // visionos: "visionos",
  // tvos: "tvos",
  // watchos: "watchos",
} as const;

/**
 * Type representing a supported Apple platform
 */
export type ApplePlatform =
  (typeof supportedIosPlatforms)[keyof typeof supportedIosPlatforms];

/**
 * iOS native build configuration.
 */
export interface NativeBuildIosScheme {
  /**
   * The bundle identifier of the app.
   */
  bundleIdentifier: string;
  /**
   * Apple platform for build & archive
   *
   * @default ios
   */
  platform?: ApplePlatform;

  /**
   * The Xcode scheme to build.
   *
   * @example "app"
   */
  scheme: string;

  /**
   * The build configuration to use (e.g., "Debug", "Release").
   *
   * @default "Release"
   */
  configuration?: "Debug" | "Release" | string;

  /**
   * The destination for the build.
   *
   * @default "['generic/platform=iOS']"
   */
  destination?: IosBuildDestination[];

  /**
   * Path to a plist file that specifies options for exporting the archive
   * into an `.ipa`. A device build needs it unless `signing.ascApiKey` is
   * set, which exports for App Store Connect with automatic signing.
   *
   * @example "exportOptions.plist"
   */
  exportOptionsPlist?: string;

  /**
   * Path to an .xcconfig file to include additional build settings.
   */
  xcconfig?: string;

  /**
   * Install CocoaPods dependencies before building. When omitted, the CLI
   * checks for ios/Podfile after the build adapter finishes prebuild. Set
   * false when another step manages pods or the Podfile is a placeholder.
   */
  installPods?: boolean;

  /**
   * Additional parameters passed to xcodebuild.
   *
   * @example ["-quiet", "-allowProvisioningUpdates"]
   */
  extraParams?: string[];

  /**
   * Additional parameters for exportArchive command.
   *
   * @example ["-allowProvisioningUpdates"]
   */
  exportExtraParams?: string[];

  /**
   * Convenience shortcut option for simulator builds.
   * When true, this option should not be used together with the destination option.
   *
   * @default false
   */
  simulator?: boolean;

  /**
   * Signs a device build with automatic signing, authenticated by an App
   * Store Connect API key the CLI resolves: `ascApiKey` is `secret("<name>")`,
   * the `asc-api-key` the config's `secrets` adapter holds as `<name>`,
   * which the `HOT_UPDATER_ASC_KEY*` environment variables override.
   * Simulator builds resolve nothing. Without it, the project's signing
   * settings and Xcode's accounts sign.
   *
   * @example { ascApiKey: secret("asc-api-key") }
   */
  signing?: { ascApiKey: SecretRef };

  /**
   * Builds the app with the sandbox native layer, for testing OTA bundles on
   * a device. It has the bundle identifier its Xcode configuration builds,
   * which `bundleIdentifier` must name: the store app's by default, which it
   * replaces on a device, or its own from a separate configuration. It
   * embeds the project's channel, as any scheme's build does, and its `.ipa`
   * is for TestFlight internal testing only, never App Store review. No other build
   * compiles the layer. An object turns it on with options: `urlScheme` is
   * the URL scheme its preview links and QR codes open,
   * `hu-sandbox-<bundleIdentifier>` by default.
   *
   * @default false
   * @example { urlScheme: "acme-preview" }
   */
  sandbox?: boolean | NativeBuildSandboxOptions;
}

export interface PlatformConfig {
  /**
   * Android platform configuration.
   */
  android?: {
    /**
     * Android manifest paths.
     *
     * @default all AndroidManifest.xml files in the android directory
     * @example ["android/app/src/main/AndroidManifest.xml"]
     */
    androidManifestPaths?: string[];
  };

  /**
   * iOS platform configuration.
   */
  ios?: {
    /**
     * iOS info.plist paths.
     *
     * @default all Info.plist files in the ios directory
     * @example ["ios/HotUpdaterExample/Info.plist"]
     */
    infoPlistPaths?: string[];
  };
}

export interface NativeBuildArgs {
  /**
   * Android specific configuration schemes.
   */
  android?: Record<string, NativeBuildAndroidScheme>;

  /**
   * iOS specific configuration schemes.
   */
  ios?: Record<string, NativeBuildIosScheme>;
}

export interface StoragePutInput {
  /** Complete object key below the provider's configured base path. */
  readonly key: string;
  readonly body: ReadableStream<Uint8Array>;
  readonly contentLength?: number;
  readonly contentType: string;
}

export interface StoragePutResult {
  readonly storageUri: string;
}

export interface StorageGetInput {
  readonly storageUri: string;
}

export interface StorageGetResult {
  readonly response: Response | null;
}

export interface StorageExistsInput {
  readonly storageUri: string;
}

export interface StorageExistsResult {
  readonly exists: boolean;
}

export interface StorageDeleteInput {
  readonly storageUri: string;
}

export interface StorageDeleteResult {
  readonly deleted: true;
}

export interface StorageObject {
  /** Object key relative to the storage adapter's configured base path. */
  readonly key: string;
  readonly storageUri: string;
  readonly size: number;
  readonly lastModifiedAt?: Date;
}

export interface StorageGetDownloadUrlInput {
  readonly storageUri: string;
}

export interface StorageGetDownloadUrlResult {
  readonly url: string;
}

/**
 * Runtime-independent object storage contract.
 *
 * `storageUri` values are hierarchical identifiers in the form
 * `protocol://bucket/slash-separated-encoded-key`.
 *
 * SDK clients, platform bindings, credentials, and local file I/O belong to
 * provider implementations and consumers, never to this interface.
 */
export interface StorageAdapter {
  readonly name: string;
  /**
   * Protocol this plugin resolves and stores in database storage URIs.
   * @example "s3", "r2", "supabase-storage".
   */
  readonly protocol: string;
  readonly put?: (input: StoragePutInput) => Promise<StoragePutResult>;
  readonly get?: (input: StorageGetInput) => Promise<StorageGetResult>;
  /** Resolves the URL an update client uses to download the object. */
  readonly getDownloadUrl?: (
    input: StorageGetDownloadUrlInput,
  ) => Promise<StorageGetDownloadUrlResult>;
  /**
   * Returns true when an object can be safely reused by deploy. Providers may
   * validate more than physical existence when download readiness is required.
   */
  readonly exists?: (input: StorageExistsInput) => Promise<StorageExistsResult>;
  /** Deletes exactly the object referenced by `storageUri`. */
  readonly delete?: (input: StorageDeleteInput) => Promise<StorageDeleteResult>;
  /** Lists objects below the optional base-path-relative prefix. */
  readonly listObjects?: (prefix?: string) => Promise<StorageObject[]>;
  /** Deletes only the exact base-path-relative keys supplied by the caller. */
  readonly deleteObjects?: (keys: readonly string[]) => Promise<void>;
}

/**
 * What a secrets adapter is given with each call. It carries no secret: an
 * adapter reads its own credentials, such as a token or a CLI sign-in.
 */
export interface SecretsContext {
  /** The project directory the CLI runs in. */
  readonly cwd: string;
}

/**
 * Where the CLI reads the secrets `secret("<name>")` names in a config: build
 * credentials, such as a keystore, and adapter credentials. Values
 * are strings: binary is base64, and a credential with several fields is one
 * JSON value per name. `localSecrets()`, an export of `hot-updater`, keeps them
 * in files on this machine, and `infisical()`, another, in an Infisical
 * project; a store of your own implements this.
 */
export interface SecretsAdapter {
  readonly name: string;
  /**
   * Reads `names` in one call. A name the store does not hold maps to
   * `undefined`; any other failure, such as a missing permission or an
   * unreachable store, throws.
   */
  readonly get: (
    names: readonly string[],
    context: SecretsContext,
  ) => Promise<Readonly<Record<string, string | undefined>>>;
  /**
   * Stores `value` as `name`, replacing what it held. Every adapter stores:
   * the CLI keeps the keys it issues and imports here, and nowhere else. A
   * write the store refuses, such as with a read-only token, throws.
   */
  readonly set: (
    name: string,
    value: string,
    context: SecretsContext,
  ) => Promise<void>;
  /** Where the user finds `name` in the store, such as a URL or a path, for messages. */
  readonly describe?: (name: string) => string;
}

/**
 * Built-in local PEM signing, with the RSA private key from a file or from
 * the config's `secrets` adapter.
 */
export type LocalSigningConfig =
  | {
      readonly enabled: true;
      /** Path to an RSA private key in PEM format. */
      readonly privateKeyPath: string;
      readonly privateKey?: never;
    }
  | {
      readonly enabled: true;
      /**
       * `secret("<name>")`, the RSA private key in PEM format that the
       * config's `secrets` adapter holds as `<name>`. The CLI reads it once
       * per run, when it first signs or derives the public key, and keeps it
       * in memory only.
       *
       * @example { enabled: true, privateKey: secret("bundle-signing-key") }
       */
      readonly privateKey: SecretRef;
      readonly privateKeyPath?: never;
    }
  | {
      readonly enabled: false;
      readonly privateKeyPath?: string;
      readonly privateKey?: SecretRef;
    };

/**
 * Bundle signing with an RSA private key in PEM. `secret("<name>")` is the
 * shorthand of `{ enabled: true, privateKey: secret("<name>") }`. Without
 * `signing`, bundles are unsigned and deploy warns; `enabled: false` turns
 * signing off without the warning.
 */
export type SigningConfig = SecretRef | LocalSigningConfig;

/**
 * Extra fingerprint sources.
 *
 * - `string[]`: shared, applied to both the iOS and Android fingerprint.
 * - object: scoped per platform, so a change to one platform's native inputs
 *   leaves the other platform's fingerprint untouched.
 */
export type FingerprintExtraSources =
  | string[]
  | {
      ios?: string[];
      android?: string[];
    };

export type ConfigInput = {
  /**
   * @hidden
   * Local cache directory used by Hot Updater CLI. Set to `null` to disable.
   *
   * @default "node_modules/.hot-updater"
   */
  cacheDir?: string | null;
  /**
   * The strategy used to update the app.
   *
   * If `fingerprint`, the bundle will be updated if the fingerprint of the app is changed.
   * @docs https://hot-updater.dev/docs/guides/update-strategies/fingerprint
   * If `appVersion`, the bundle will be updated if the target app version is valid.
   * @docs https://hot-updater.dev/docs/guides/update-strategies/app-version
   *
   * `hot-updater init` writes `fingerprint` for a new project; a config that
   * sets none keeps `appVersion`, so upgrading never retargets shipped apps.
   *
   * @default "appVersion"
   */
  updateStrategy: "fingerprint" | "appVersion";
  /**
   * The fingerprint configuration.
   */
  fingerprint?: {
    /**
     * The extra sources to be included in the fingerprint.
     *
     * An array applies the sources to both platforms. Use the object form when
     * the native inputs differ per platform, so that an iOS-only change does
     * not move the Android fingerprint (and vice versa).
     *
     * @example ["resources/**", ".gitignore"]
     * @example { ios: ["ios/.env"], android: ["android/local.properties"] }
     */
    extraSources?: FingerprintExtraSources;
    /**
     * The paths to be ignored in the fingerprint. The bare and Rock adapters
     * apply them to `extraSources`.
     */
    ignorePaths?: string[];
    /**
     * A version you change when JavaScript starts to depend on a native change
     * the fingerprint can't see, such as a native module without a codegen
     * spec, a new permission, or a manually linked library. Changing it
     * changes the fingerprint.
     *
     * @example 2
     */
    nativeVersion?: string | number;
    /**
     * Passed to the build adapter's fingerprint, which may use it for its own
     * diagnostics. fingerprint.json never records them.
     */
    debug?: boolean;
  };
  /**
   * Optional pre-generated patch artifacts for faster OTA delivery.
   *
   * When enabled, `hot-updater deploy` tries to prepare binary patches against
   * up to `maxBaseBundles` recent compatible bundles. Patch generation is an
   * optimization only; the original manifest asset remains the fallback path.
   *
   * @default { enabled: true, maxBaseBundles: 3 }
   */
  patch?: {
    /**
     * Enable automatic patch generation during deploy.
     *
     * @default true
     */
    enabled?: boolean;
    /**
     * Maximum number of compatible older bundles to prepare patches for.
     * Must be a positive integer.
     *
     * @default 3
     */
    maxBaseBundles?: number;
  };
  console?: {
    /**
     * Git repository URL
     * If git commit hash exists in console, it allows viewing commit history from the git repository
     */
    gitUrl?: string;

    /**
     * Console port
     * @default 1422
     */
    port?: number;
  };
  platform?: PlatformConfig;
  nativeBuild?: NativeBuildArgs;
  /**
   * Signs each bundle with RSA-SHA256, which the app verifies with the
   * public key it embeds. `secret("bundle-signing-key")` reads the RSA
   * private key in PEM from the config's `secrets` adapter; the object
   * forms take it from a secret (`privateKey`) or a file
   * (`privateKeyPath`). Without `signing`, bundles are unsigned and deploy
   * warns; `{ enabled: false }` turns signing off without the warning.
   *
   * @example
   * ```ts
   * signing: secret("bundle-signing-key"),
   * ```
   */
  signing?: SigningConfig;
  /**
   * Where the CLI reads the secrets the config names with `secret("<name>")`,
   * after the environment, and stores the keys it issues. It is the only
   * store: nothing is kept on this machine under it.
   *
   * @default localSecrets()
   */
  secrets?: SecretsAdapter;
  build: (args: BuildAdapterArgs) => Promise<BuildAdapter> | BuildAdapter;
  /** Where the CLI uploads bundles: the same adapter as the server's `storage`. */
  storage: StorageAdapter;
  /**
   * The server's database, which the CLI opens itself, or
   * `standaloneRepository(...)`, which reaches a self-hosted server through
   * its admin API.
   */
  database: ConfiguredDatabase;
  /**
   * The plugins the server runs, as its definition lists them. Over the
   * server's database the CLI runs them as the server does; with
   * `standaloneRepository`, they run on the server.
   */
  plugins?: readonly AnyHotUpdaterPlugin[];
};

export interface NativeBuildOptions {
  outputPath?: string;
  interactive: boolean;
  scheme?: string;
}
