import { readFileSync } from "node:fs";
import path from "node:path";

/** An older platform-helper caller has no adapter descriptor. Inspect only the target app. */
export function isDeclaredReactNativeApp(cwd: string): boolean {
  try {
    const manifest = JSON.parse(
      readFileSync(path.join(cwd, "package.json"), "utf8"),
    );
    return [
      manifest.dependencies,
      manifest.devDependencies,
      manifest.optionalDependencies,
      manifest.peerDependencies,
    ].some(
      (dependencies) =>
        dependencies?.["react-native"] ||
        dependencies?.["@hot-updater/react-native"] ||
        dependencies?.expo,
    );
  } catch {
    return false;
  }
}

// Expo's root plugin can be linked in an RN app independently of its build adapter.
export const reactNativeWindowsCmakeProperty =
  "expo.android.cmakeObjectPathMax";

/** Compatibility for older Android helper callers that supplied no adapter capabilities. */
export const defaultWindowsCmakePropertyForApp = (cwd: string) =>
  isDeclaredReactNativeApp(cwd) ? reactNativeWindowsCmakeProperty : null;
