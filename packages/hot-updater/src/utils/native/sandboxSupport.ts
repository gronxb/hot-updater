import type {
  BuildAdapter,
  Platform,
  NativeBuildSandboxSupport,
} from "@hot-updater/plugin-core";

import { resolveAppRuntime, declaredAppDependencies } from "../appRuntime";

export type SandboxAdapter = Pick<
  BuildAdapter,
  "name" | "nativeBuild" | "runtime"
>;
export function sandboxSupport(
  adapter: SandboxAdapter | string | undefined,
  cwd: string,
  runtimeHint?: string,
): NativeBuildSandboxSupport {
  if (typeof adapter === "object" && adapter.nativeBuild?.sandbox)
    return adapter.nativeBuild.sandbox;
  const runtime = adapter ?? runtimeHint;
  return (
    (runtime
      ? resolveAppRuntime(runtime, declaredAppDependencies(cwd))?.sandbox
      : undefined) ?? { platforms: [] }
  );
}

export function sandboxSupportIssue(
  support: NativeBuildSandboxSupport,
  adapter: SandboxAdapter | string | undefined,
  platform: Platform,
  scheme: string,
) {
  if (support.platforms.includes(platform)) return undefined;
  const name = typeof adapter === "string" ? adapter : adapter?.name;
  const owner =
    support.label ??
    (name ? `The ${name} build adapter` : "This build adapter");
  return {
    message: `${owner} does not support the sandbox launcher requested by scheme ${scheme}.`,
    resolution: "Remove sandbox: true from the scheme.",
  };
}
