import fs from "node:fs";
import path from "node:path";

import { findSandboxGradleBlocker } from "@hot-updater/android-helper";
import { type ConfigResponse } from "@hot-updater/cli-tools";

import {
  sandboxSupport,
  sandboxSupportIssue,
  type SandboxAdapter,
} from "../../utils/native/sandboxSupport";
import { resolveSandboxApplicationId } from "../../utils/version/getAndroidVersion";
import type { NativeCheckIssue } from "./issues";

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
 * Each `sandbox: true` scheme against the project: what a build would refuse,
 * a `google-services.json` with no client for the sandbox's application ID, and
 * what no sandbox build has run on yet.
 */
export const checkSandboxSchemes = async (
  config: ConfigResponse,
  cwd: string,
  runtime?: string,
  selectedAdapter?: SandboxAdapter,
): Promise<NativeCheckIssue[]> => {
  const ios = Object.entries(config.nativeBuild?.ios ?? {}).filter(
    ([, scheme]) => scheme?.sandbox,
  );
  const android = Object.entries(config.nativeBuild?.android ?? {}).filter(
    ([, scheme]) => scheme?.sandbox,
  );
  if (ios.length === 0 && android.length === 0) return [];
  const issues: NativeCheckIssue[] = [];
  const adapter =
    selectedAdapter ??
    (await Promise.resolve(config.build({ cwd })).catch(() => undefined));
  const support = sandboxSupport(adapter, cwd, runtime);
  for (const [platform, schemes] of [
    ["ios", ios],
    ["android", android],
  ] as const) {
    for (const [name] of schemes) {
      const blocked = sandboxSupportIssue(support, adapter, platform, name);
      if (blocked) {
        issues.push({
          type: "error",
          code: "SANDBOX_BUILD_BLOCKED",
          platform,
          ...blocked,
        });
        continue;
      }
      for (const issue of support.diagnose?.({ platform, cwd, scheme: name }) ??
        []) {
        if (
          !issues.some(
            (existing) =>
              existing.platform === issue.platform &&
              existing.message === issue.message,
          )
        ) {
          issues.push(issue);
        }
      }
    }
  }
  if (!support.platforms.includes("android")) return issues;
  for (const [name, scheme] of android) {
    if (!scheme) continue;
    const blocker = findSandboxGradleBlocker(
      scheme,
      support.androidGradlePluginMajor ?? null,
    );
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
