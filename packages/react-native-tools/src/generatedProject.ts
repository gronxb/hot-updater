import fs from "node:fs";
import path from "node:path";

import type { GeneratedNativeProject } from "@hot-updater/plugin-core";

/**
 * The Expo config file of a project that uses Expo CNG (Continuous Native
 * Generation), in a project with the expo package installed: its
 * `app.config.{js,mjs,ts,mts,cjs,cts}`, which takes `app.json` and can
 * override it, so it decides the build's config, else `app.json` with an
 * `expo` key. Null otherwise.
 */
export function expoConfigFile(cwd: string): string | null {
  if (!isExpo(cwd)) {
    return null;
  }

  // Check app.config.{js,mjs,ts,mts,cjs,cts} files
  const configExtensions = ["js", "mjs", "cjs", "ts", "mts", "cts"];
  const extension = configExtensions.find((ext) =>
    fs.existsSync(path.join(cwd, `app.config.${ext}`)),
  );
  if (extension !== undefined) {
    return `app.config.${extension}`;
  }

  // Check app.json
  const appJsonPath = path.join(cwd, "app.json");
  if (fs.existsSync(appJsonPath)) {
    try {
      const appJsonContent = fs.readFileSync(appJsonPath, "utf-8");
      const appJson = JSON.parse(appJsonContent);
      if (appJson.expo) {
        return "app.json";
      }
    } catch {
      // Invalid JSON
    }
  }
  return null;
}

export function isExpo(projectPath: string): boolean {
  try {
    const packageJson = JSON.parse(
      fs.readFileSync(path.join(projectPath, "package.json"), "utf-8"),
    );
    return [
      packageJson.dependencies,
      packageJson.devDependencies,
      packageJson.optionalDependencies,
      packageJson.peerDependencies,
    ].some((dependencies) => dependencies?.expo != null);
  } catch {
    return false;
  }
}

/**
 * Whether `projectPath` is a One app: it depends on `one` and has a vite
 * config. `one prebuild` always generates its native folders.
 */
export function isOne(projectPath: string): boolean {
  try {
    const packageJson = JSON.parse(
      fs.readFileSync(path.join(projectPath, "package.json"), "utf-8"),
    );
    const dependsOnOne = [
      packageJson.dependencies,
      packageJson.devDependencies,
    ].some((dependencies) => dependencies?.one != null);
    return (
      dependsOnOne &&
      ["ts", "mts", "js", "mjs", "cts", "cjs"].some((ext) =>
        fs.existsSync(path.join(projectPath, `vite.config.${ext}`)),
      )
    );
  } catch {
    return false;
  }
}

const PREBUILD_MESSAGES = {
  expo: {
    command: "npx expo prebuild",
    exportComplianceSetting:
      "ios.config.usesNonExemptEncryption in the app config",
    regenerates: [
      "Expo CNG project: npx expo prebuild regenerates the native files.",
      "Configure the @hot-updater/expo plugin in app.json or app.config.*:",
    ],
    entry: '"plugins": [["@hot-updater/expo", { "channel": "production" }]]',
    removesKey:
      "Expo CNG project: npx expo prebuild removes this key. Export it with --output and set publicKeyPath in the @hot-updater/expo plugin:",
    keyEntry: [
      '"plugins": [["@hot-updater/expo", {',
      '  "channel": "production",',
      '  "publicKeyPath": "./keys/public-key.pem"',
      "}]]",
    ],
  },
  one: {
    command: "npx one prebuild",
    regenerates: [
      "One app: npx one prebuild regenerates the native files.",
      "Add hotUpdaterPatches from @hot-updater/one/patches to native.app.patches in vite.config.ts:",
    ],
    entry: 'patches: hotUpdaterPatches({ channel: "production" })',
    removesKey:
      "One app: npx one prebuild removes this key. Export it with --output and set publicKeyPath in hotUpdaterPatches:",
    keyEntry: [
      "patches: hotUpdaterPatches({",
      '  channel: "production",',
      '  publicKeyPath: "./keys/public-key.pem",',
      "})",
    ],
  },
} as const;

export function expoGeneratedProject(
  cwd: string,
): GeneratedNativeProject | null {
  const file = expoConfigFile(cwd);
  if (!file) return null;
  const m = PREBUILD_MESSAGES.expo;
  return {
    command: m.command,
    configureLoader: [m.regenerates.join("\n"), m.entry],
    configurePublicKey: [m.removesKey, m.keyEntry.join("\n")],
    overwritesChannel: "expo prebuild replaces what was written here.",
    exportComplianceSetting: m.exportComplianceSetting,
    channelInstructions: (channel) =>
      (file === "app.json"
        ? [
            `Set the channel in ${file}:`,
            `"plugins": [["@hot-updater/expo", { "channel": ${JSON.stringify(channel)} }]]`,
          ]
        : [
            `Read the channel from an environment variable in ${file}:`,
            'plugins: [["@hot-updater/expo", {',
            '  channel: process.env.PREVIEW_CHANNEL ?? "production",',
            "}]]",
            `Then build with PREVIEW_CHANNEL=${channel}.`,
          ]
      ).join("\n"),
  };
}

/**
 * Legacy: an Expo adapter whose generated project names no
 * `exportComplianceSetting` answers export compliance in the app config.
 */
export function legacyExportComplianceSetting(
  adapter: string | undefined,
): string | undefined {
  return adapter === "expo"
    ? PREBUILD_MESSAGES.expo.exportComplianceSetting
    : undefined;
}

/** Legacy: older adapters do not report their generated native project. */
export function legacyGeneratedProject(
  cwd: string,
  adapter: string | undefined,
  runtime: string | undefined,
): GeneratedNativeProject | null {
  if (adapter && runtime !== "react-native") return null;
  const expo = expoGeneratedProject(cwd);
  if (expo) return expo;
  if (adapter !== "one" || !isOne(cwd)) return null;
  const m = PREBUILD_MESSAGES.one;
  return {
    command: m.command,
    configureLoader: [m.regenerates.join("\n"), m.entry],
    configurePublicKey: [m.removesKey, m.keyEntry.join("\n")],
    overwritesChannel: "one prebuild replaces what was written here.",
    channelInstructions: (channel) =>
      `Set the channel in vite.config.ts:\npatches: hotUpdaterPatches({ channel: ${JSON.stringify(channel)} })`,
  };
}
