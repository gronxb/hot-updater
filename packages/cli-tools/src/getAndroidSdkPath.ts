export function getAndroidSdkPath() {
  const sdkRoot =
    process.env["ANDROID_HOME"] || process.env["ANDROID_SDK_ROOT"];
  if (!sdkRoot) {
    throw new Error(
      "Set ANDROID_HOME to the Android SDK installation directory.",
    );
  }
  return sdkRoot;
}
