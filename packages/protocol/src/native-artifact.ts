/**
 * Reading an artifact built elsewhere (`.ipa`, `.aab`, `.apk`, a simulator
 * `.app.zip`), and whether it can be imported as a native build: what the
 * CLI's `native-build import` reads with. It has no dependencies and treats
 * the artifact as untrusted input. A subpath, so an app's JavaScript bundle,
 * which imports the root, never carries it.
 */
export { legacyEmbeddedBundle } from "./nativeArtifact/legacyLayout";
export {
  blobSource,
  NativeArtifactError,
  type ByteSource,
  type NativeArtifactProblemCode,
} from "./nativeArtifact/byteSource";
export {
  alreadyImportedProblem,
  checkNativeArtifact,
  sandboxArtifactProblem,
  type ImportableNativeBuild,
  type NativeArtifactCheck,
  type NativeArtifactProblem,
} from "./nativeArtifact/checkNativeArtifact";
export {
  normalizeIosUdid,
  readIpaInstallInfo,
  readProfileServiceUdid,
  readProvisioningProfile,
  type IpaDistribution,
  type IpaInstallInfo,
  type ProvisioningProfileInfo,
} from "./nativeArtifact/iosInstall";
export {
  FINGERPRINT_CODE_MARKER,
  MIN_BUNDLE_ID_CODE_MARKER,
  nativeArtifactKindOf,
  readNativeArtifact,
  type NativeArtifactInfo,
  type NativeArtifactKind,
  type UnreadableValue,
} from "./nativeArtifact/readNativeArtifact";
export {
  findZipEntry,
  openZipEntry,
  readZipDirectory,
  type ZipEntry,
} from "./nativeArtifact/zip";
export {
  createPreviewLink,
  isConfigurableSandboxUrlScheme,
  isRecordedUrlSchemeSyntax,
  isSandboxUrlScheme,
  parsePreviewLink,
  type PreviewLink,
  type PreviewLinkPlatform,
  recordedSandboxUrlScheme,
  SANDBOX_ACTIVITY,
  SANDBOX_APPLICATION_ID_SUFFIX,
  SANDBOX_CODE_MARKER,
  SANDBOX_INFO_PLIST_KEY,
  SANDBOX_META_DATA,
  SANDBOX_URL_SCHEME_INFO_PLIST_KEY,
  SANDBOX_URL_SCHEME_META_DATA,
  SANDBOX_URL_TYPE_NAME,
  sandboxUrlSchemeOf,
} from "./nativeArtifact/sandbox";
