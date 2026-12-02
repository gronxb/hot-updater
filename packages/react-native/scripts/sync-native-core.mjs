// Compile the shared sources into the historical native module. This keeps
// existing ObjC class names, Kotlin internal access and consumers of the AAR.
import { cp, mkdir, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const sdk = fileURLToPath(new URL("../", import.meta.url));
const require = createRequire(import.meta.url);
const core = path.dirname(
  require.resolve("@hot-updater/native-core/package.json"),
);

async function copy(source, destination, filter) {
  const to = path.join(sdk, destination);
  await mkdir(path.dirname(to), { recursive: true });
  await cp(path.join(core, source), to, { recursive: true, filter });
}

const internal = "ios/HotUpdater/Internal";
for (const directory of [
  internal + "/Core",
  internal + "/Bsdiff",
  "android/core",
]) {
  await rm(path.join(sdk, directory), { recursive: true, force: true });
}
await copy(
  "apple/Sources/HotUpdaterCore",
  internal + "/Core",
  (file) => path.basename(file) !== "Standalone",
);
await copy("apple/Sources/HotUpdaterBsdiffPatch", internal + "/Bsdiff");
await copy(
  "android/src/main/java",
  "android/core/src/main/java",
  (file) => path.basename(file) !== "Standalone",
);
for (const script of [
  "consumer-rules.pro",
  "hot-updater-min-bundle-id.gradle",
  "hot-updater-fingerprint.gradle",
  "resolve-hot-updater-cli.js",
]) {
  await copy("android/" + script, "android/core/" + script);
}
