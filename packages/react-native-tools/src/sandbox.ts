import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

import type {
  NativeBuildSandboxSupport,
  Platform,
  RuntimeDiagnostic,
} from "@hot-updater/plugin-core";

import { MINIMUM_EXPO_SDK, readExpoSdk } from "./expoSdk.js";
import { isDeclaredReactNativeApp } from "./legacyApp.js";

/** React Native projects may take Android Gradle Plugin's version from RN's installed catalog. */
export function reactNativeGradlePluginMajor(cwd: string): number | null {
  try {
    const manifest = createRequire(path.join(cwd, "package.json")).resolve(
      "react-native/package.json",
    );
    const catalog = fs.readFileSync(
      path.join(path.dirname(manifest), "gradle/libs.versions.toml"),
      "utf8",
    );
    const match = /^\s*agp\s*=\s*"(\d+)/mu.exec(catalog);
    return match ? Number(match[1]) : null;
  } catch {
    return null;
  }
}

/** Whether an Xcode project builds with Swift Package Manager, not CocoaPods. */
export const usesSwiftPackageManager = (iosDir: string): boolean => {
  if (!fs.existsSync(iosDir)) return false;
  return fs.readdirSync(iosDir).some((name) => {
    if (!name.endsWith(".xcodeproj")) return false;
    const project = path.join(iosDir, name, "project.pbxproj");
    return (
      fs.existsSync(project) &&
      /XCLocalSwiftPackageReference\s+"build\/generated\/autolinking"/u.test(
        fs.readFileSync(project, "utf-8"),
      )
    );
  });
};

const readText = (file: string) =>
  fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null;

/**
 * Whether a Podfile links frameworks. The templates' lines depend on
 * `USE_FRAMEWORKS`, which is read here, and Expo's first line on
 * `ios.useFrameworks` in `Podfile.properties.json`.
 */
const linksFrameworks = (iosDir: string) => {
  if (process.env["USE_FRAMEWORKS"] !== undefined) return true;
  const lines = (readText(path.join(iosDir, "Podfile")) ?? "")
    .split("\n")
    .filter((line) => /^\s*use_frameworks!/u.test(line))
    .filter(
      (line) =>
        !/:linkage\s*=>\s*(linkage|ENV\[['"]USE_FRAMEWORKS)/u.test(line),
    );
  const fromProperties = (line: string) => line.includes("ios.useFrameworks");
  return (
    lines.some((line) => !fromProperties(line)) ||
    (lines.length > 0 &&
      podfileProperty(iosDir, "ios.useFrameworks") !== undefined)
  );
};

/** A value of Expo's generated `Podfile.properties.json`. */
const podfileProperty = (iosDir: string, key: string): unknown => {
  try {
    const properties = readText(path.join(iosDir, "Podfile.properties.json"));
    return properties === null
      ? undefined
      : (JSON.parse(properties) as Record<string, unknown>)[key];
  } catch {
    return undefined;
  }
};

/** Whether the Xcode project has an app extension target. */
const hasAppExtension = (iosDir: string) =>
  fs.existsSync(iosDir) &&
  fs
    .readdirSync(iosDir)
    .filter((name) => name.endsWith(".xcodeproj"))
    .some((name) =>
      readText(path.join(iosDir, name, "project.pbxproj"))?.includes(
        "com.apple.product-type.app-extension",
      ),
    );

const untested = (
  platform: Platform | "project",
  what: string,
): RuntimeDiagnostic => ({
  type: "warning",
  platform,
  code: "SANDBOX_UNQUALIFIED",
  message: `Sandbox builds aren't tested with ${what} yet.`,
  resolution: "Check the sandbox build on a device before you rely on it.",
});

type SandboxContext = Parameters<
  NonNullable<NativeBuildSandboxSupport["diagnose"]>
>[0];

function inspectSandbox({
  platform,
  cwd,
  scheme,
}: SandboxContext): RuntimeDiagnostic[] {
  if (platform !== "ios") return [];
  const iosDir = path.join(cwd, "ios");
  const issues: RuntimeDiagnostic[] = [];
  if (usesSwiftPackageManager(iosDir))
    issues.push({
      type: "error",
      code: "SANDBOX_BUILD_BLOCKED",
      platform,
      message: `The sandbox scheme ${scheme} builds with Swift Package Manager, which sandbox builds don't support yet.`,
      resolution: "Build with CocoaPods, or remove sandbox: true.",
    });
  if (linksFrameworks(iosDir))
    issues.push(untested(platform, "use_frameworks"));
  if (hasAppExtension(iosDir))
    issues.push(untested(platform, "app extensions"));
  return issues;
}

export const reactNativeSandbox = {
  platforms: ["ios", "android"],
  androidGradlePluginMajor: reactNativeGradlePluginMajor,
  diagnose: inspectSandbox,
} as const satisfies NativeBuildSandboxSupport;

export const rockSandbox: NativeBuildSandboxSupport = {
  ...reactNativeSandbox,
  platforms: ["ios"],
  diagnose: (context) => [
    untested(context.platform, "the rock build adapter"),
    ...inspectSandbox(context),
  ],
};

export const expoSandbox: NativeBuildSandboxSupport = {
  ...reactNativeSandbox,
  diagnose(context) {
    const issues = inspectSandbox(context);
    const sdk = readExpoSdk(context.cwd)?.sdk;
    if (
      sdk == null ||
      (sdk >= MINIMUM_EXPO_SDK && ![55, 57, 58].includes(sdk))
    ) {
      issues.unshift(
        untested("project", sdk == null ? "this Expo SDK" : `Expo SDK ${sdk}`),
      );
    }
    return issues;
  },
};

/** Support matrix of previously published adapters that do not declare capabilities. */
export function legacyReactNativeSandbox(
  name: string,
): NativeBuildSandboxSupport {
  if (name === "expo") return expoSandbox;
  if (name === "rock") return rockSandbox;
  if (name === "one")
    return {
      ...reactNativeSandbox,
      diagnose: (context) =>
        context.platform === "ios"
          ? [
              untested("ios", "the one build adapter"),
              ...inspectSandbox(context),
            ]
          : [],
    };
  return reactNativeSandbox;
}

/** Legacy: a helper invoked directly has only the app manifest to identify the host. */
export function legacyReactNativeGradlePluginMajor(cwd: string): number | null {
  return isDeclaredReactNativeApp(cwd)
    ? reactNativeGradlePluginMajor(cwd)
    : null;
}
