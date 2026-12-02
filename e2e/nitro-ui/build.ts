import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { localCommand } from "../local/prepare.ts";
import type { NativeBuildOptions } from "../mobile/build.ts";
import { createE2eMinBundleId } from "../shared/built-in-bundle-id.ts";
import { iosDerivedDataDir } from "../shared/targets.ts";

/** Each build/deploy gets its own Bun install, Nitrogen outputs and native build tree. */
export async function withNitroExample<T>(
  repositoryRoot: string,
  env: NodeJS.ProcessEnv,
  signal: AbortSignal | undefined,
  run: (app: string) => Promise<T>,
): Promise<T> {
  const example = path.join(repositoryRoot, "examples/nitro-ui");
  const scratch = await fs.mkdtemp(path.join(tmpdir(), "hot-updater-nitro-"));
  try {
    const files = execFileSync(
      "git",
      [
        "ls-files",
        "-z",
        "--cached",
        "--others",
        "--exclude-standard",
        "--",
        ".",
      ],
      { cwd: example, encoding: "utf8" },
    )
      .split("\0")
      .filter(Boolean);
    for (const file of files) {
      const destination = path.join(scratch, file);
      await fs.mkdir(path.dirname(destination), { recursive: true });
      await fs.copyFile(path.join(example, file), destination);
    }
    await localCommand(
      process.execPath,
      [path.join(repositoryRoot, "e2e/nitro-ui/install-checkout.mjs")],
      { cwd: scratch, env, signal },
    );
    return await run(scratch);
  } finally {
    await fs.rm(scratch, { recursive: true, force: true });
  }
}

export async function buildNitro(
  options: NativeBuildOptions,
  repositoryRoot: string,
  env: NodeJS.ProcessEnv = process.env,
  signal?: AbortSignal,
): Promise<number> {
  // The standalone build entry has no outer run to forward bot cancellation.
  if (!signal) {
    const abort = new AbortController();
    const interrupt = () => abort.abort(new Error("Nitro UI build cancelled"));
    process.on("SIGINT", interrupt);
    process.on("SIGTERM", interrupt);
    try {
      return await buildNitro(options, repositoryRoot, env, abort.signal);
    } finally {
      process.off("SIGINT", interrupt);
      process.off("SIGTERM", interrupt);
    }
  }
  const { platform, target } = options;
  const device = options.deviceId ?? env.HOT_UPDATER_E2E_DEVICE_ID;
  const minId = createE2eMinBundleId(Date.now());
  const command = platform === "ios" ? "xcodebuild" : "./gradlew";
  const args =
    platform === "ios"
      ? [
          "-project",
          "NitroUI.xcodeproj",
          "-scheme",
          "NitroUI",
          "-configuration",
          "Release",
          "-destination",
          device
            ? `platform=iOS Simulator,id=${device}`
            : "generic/platform=iOS Simulator",
          "-derivedDataPath",
          "build",
          `HOT_UPDATER_MIN_BUNDLE_ID=${minId}`,
          "build",
        ]
      : [
          ":app:assembleRelease",
          `-PMIN_BUNDLE_ID=${minId}`,
          `-PnitroUIAbis=${env.HOT_UPDATER_E2E_ANDROID_ARCHITECTURES || "arm64-v8a,x86_64"}`,
        ];
  // Binary path overrides belong to the consumer (e.g. a split bot job
  // reading another worktree's cached app), never to the build writer.
  const output =
    platform === "ios"
      ? path.join(
          iosDerivedDataDir(target, repositoryRoot, env),
          "Build/Products/Release-iphonesimulator/NitroUI.app",
        )
      : path.join(
          repositoryRoot,
          "examples/nitro-ui/android/app/build/outputs/apk/release/app-release.apk",
        );
  if (options.dryRun) {
    console.log(
      JSON.stringify(
        { platform, target: target.name, command, args, output },
        null,
        2,
      ),
    );
    return 0;
  }
  await withNitroExample(repositoryRoot, env, signal, async (app) => {
    await localCommand(command, args, {
      cwd: path.join(app, platform),
      env,
      signal,
    });
    const built = path.join(
      app,
      platform === "ios"
        ? "ios/build/Build/Products/Release-iphonesimulator/NitroUI.app"
        : "android/app/build/outputs/apk/release/app-release.apk",
    );
    await fs.access(built);
    await fs.mkdir(path.dirname(output), { recursive: true });
    // Replace the entire product so an older app can't contribute obsolete resources.
    const staging = await fs.mkdtemp(
      path.join(path.dirname(output), ".nitro-build-"),
    );
    try {
      const staged = path.join(staging, path.basename(output));
      await fs.cp(built, staged, { recursive: true, verbatimSymlinks: true });
      await fs.rm(output, { recursive: true, force: true });
      await fs.rename(staged, output);
    } finally {
      await fs.rm(staging, { recursive: true, force: true });
    }
  });
  return 0;
}
