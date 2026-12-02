import fs from "node:fs";
import path from "node:path";

import { findSandboxGradleBlocker } from "@hot-updater/android-helper";
import {
  type ConfigResponse,
  MINIMUM_EXPO_SDK,
  readExpoSdk,
} from "@hot-updater/cli-tools";

import {
  nitroSandboxIssue,
  sandboxRockRefusal,
  usesSwiftPackageManager,
} from "../../utils/native/sandbox";
import { resolveSandboxApplicationId } from "../../utils/version/getAndroidVersion";
import type { NativeCheckIssue } from "./issues";

/** Build adapters no iOS sandbox build has run on yet. */
const UNQUALIFIED_ADAPTERS = new Set(["rock", "one"]);

/** The supported Expo SDKs sandbox builds have run on. */
const QUALIFIED_EXPO_SDKS = new Set([55, 57, 58]);

const readText = (file: string) =>
  fs.existsSync(file) ? fs.readFileSync(file, "utf-8") : null;

/** The package names a `google-services.json` has a client for. */
const readClientPackages = (file: string): string[] => {
  try {
    const { client } = JSON.parse(fs.readFileSync(file, "utf-8")) as {
      client?: {
        client_info?: { android_client_info?: { package_name?: string } };
      }[];
    };
    return (client ?? []).flatMap(
      (entry) => entry.client_info?.android_client_info?.package_name ?? [],
    );
  } catch {
    return [];
  }
};

/**
 * The `google-services.json` a variant's build reads: the plugin looks in the
 * most specific source set first, and then the module's root.
 */
const findGoogleServices = (
  moduleDir: string,
  variant: string,
): string | null => {
  const words = variant
    .split(/(?=[A-Z])/u)
    .map((word) => word.toLowerCase())
    .filter(Boolean);
  const candidates = [
    path.join("src", variant),
    ...words.map((word) => path.join("src", word)),
    ...words.map((word) => word),
    "",
  ];
  for (const candidate of candidates) {
    const file = path.join(moduleDir, candidate, "google-services.json");
    if (fs.existsSync(file)) return file;
  }
  return null;
};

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

/**
 * Each `sandbox: true` scheme against the project: what a build would refuse,
 * a `google-services.json` with no client for the sandbox's application ID, and
 * what no sandbox build has run on yet.
 */
export const checkSandboxSchemes = async (
  config: ConfigResponse,
  cwd: string,
  runtime?: "react-native" | "nitro-ui",
): Promise<NativeCheckIssue[]> => {
  const ios = Object.entries(config.nativeBuild?.ios ?? {}).filter(
    ([, scheme]) => scheme?.sandbox,
  );
  const android = Object.entries(config.nativeBuild?.android ?? {}).filter(
    ([, scheme]) => scheme?.sandbox,
  );
  if (ios.length === 0 && android.length === 0) return [];
  const issues: NativeCheckIssue[] = [];
  const unqualified = (
    platform: NativeCheckIssue["platform"],
    what: string,
  ): NativeCheckIssue => ({
    type: "warning",
    platform,
    code: "SANDBOX_UNQUALIFIED",
    message: `Sandbox builds aren't tested with ${what} yet.`,
    resolution: "Check the sandbox build on a device before you rely on it.",
  });

  const adapter =
    runtime === "nitro-ui"
      ? "nitro-ui"
      : await Promise.resolve(config.build({ cwd }))
          .then(({ name }) => name)
          .catch(() => undefined);
  if (adapter === "nitro-ui") {
    for (const [platform, schemes] of [
      ["ios", ios],
      ["android", android],
    ] as const) {
      for (const [scheme] of schemes) {
        issues.push({
          type: "error",
          code: "SANDBOX_BUILD_BLOCKED",
          platform,
          ...nitroSandboxIssue(scheme),
        });
      }
    }
    return issues;
  }
  if (adapter && UNQUALIFIED_ADAPTERS.has(adapter) && ios.length > 0) {
    issues.push(unqualified("ios", `the ${adapter} build adapter`));
  }
  if (adapter === "rock") {
    for (const [name] of android) {
      const [message, resolution = ""] = sandboxRockRefusal(name).split("\n");
      issues.push({
        type: "error",
        platform: "android",
        code: "SANDBOX_BUILD_BLOCKED",
        message: message!,
        resolution,
      });
    }
  }
  if (adapter === "expo") {
    const sdk = readExpoSdk(cwd)?.sdk ?? null;
    // Below the minimum, doctor's Expo SDK error says what to do.
    const supported = sdk === null || sdk >= MINIMUM_EXPO_SDK;
    if (supported && (sdk === null || !QUALIFIED_EXPO_SDKS.has(sdk))) {
      issues.push(
        unqualified(
          "project",
          sdk === null ? "this Expo SDK" : `Expo SDK ${sdk}`,
        ),
      );
    }
  }

  const iosDir = path.join(cwd, "ios");
  if (ios.length > 0) {
    if (usesSwiftPackageManager(iosDir)) {
      issues.push({
        type: "error",
        platform: "ios",
        code: "SANDBOX_BUILD_BLOCKED",
        message: "Sandbox builds don't support Swift Package Manager yet.",
        resolution: "Build with CocoaPods, or remove sandbox: true.",
      });
    }
    if (linksFrameworks(iosDir)) {
      issues.push(unqualified("ios", "use_frameworks"));
    }
    if (hasAppExtension(iosDir)) {
      issues.push(unqualified("ios", "app extensions"));
    }
  }

  for (const [name, scheme] of android) {
    if (!scheme) continue;
    const blocker = findSandboxGradleBlocker(scheme);
    if (blocker) {
      const [message, resolution = ""] = blocker.split("\n");
      issues.push({
        type: "error",
        platform: "android",
        code: "SANDBOX_BUILD_BLOCKED",
        message: `${name}: ${message}`,
        resolution,
      });
    }
    const moduleDir = path.join(cwd, "android", scheme.appModuleName ?? "app");
    const googleServices = findGoogleServices(
      moduleDir,
      scheme.variant ?? "Release",
    );
    if (googleServices) {
      const applicationId = await resolveSandboxApplicationId(scheme);
      if (!readClientPackages(googleServices).includes(applicationId)) {
        issues.push({
          type: "warning",
          platform: "android",
          code: "SANDBOX_GOOGLE_SERVICES_CLIENT_MISSING",
          message: `${path.relative(cwd, googleServices)} has no client for ${applicationId}.`,
          resolution: `Add ${applicationId} to the Firebase project, then download the file again.`,
          paths: [path.relative(cwd, googleServices)],
        });
      }
    }
  }
  return issues;
};
