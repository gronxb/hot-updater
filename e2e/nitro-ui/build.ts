import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { localCommand } from "../local/prepare.ts";
import type { NativeBuildOptions } from "../mobile/build.ts";
import { createE2eMinBundleId } from "../shared/built-in-bundle-id.ts";
import { publishedBin } from "../shared/published.ts";
import { iosDerivedDataDir, otherNativeAppPath } from "../shared/targets.ts";
import { prepareNitroProvider, readNitroProvider } from "./provider.ts";

/** Each build/deploy gets its own Bun install, Nitrogen outputs and native build tree. */
export async function prepareNitroExample(
  repositoryRoot: string,
  env: NodeJS.ProcessEnv,
  signal: AbortSignal | undefined,
): Promise<{ app: string; stop: () => Promise<void> }> {
  const example = path.join(repositoryRoot, "examples/nitro-ui");
  const scratch = await fs.mkdtemp(path.join(tmpdir(), "hot-updater-nitro-"));
  const stop = async () => {
    await fs.rm(scratch, { recursive: true, force: true });
  };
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
    // fingerprint.json may be generated (or globally ignored) in the setup
    // worktree; the deployed app and its native build need the same inputs.
    const fingerprint = path.join(example, "fingerprint.json");
    try {
      await fs.copyFile(fingerprint, path.join(scratch, "fingerprint.json"));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    await localCommand(
      process.execPath,
      [path.join(repositoryRoot, "e2e/nitro-ui/install-checkout.mjs")],
      { cwd: scratch, env, signal },
    );
    return { app: scratch, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}

export async function withNitroExample<T>(
  repositoryRoot: string,
  env: NodeJS.ProcessEnv,
  signal: AbortSignal | undefined,
  run: (app: string) => Promise<T>,
): Promise<T> {
  // Reuse a caller-owned prepared build directory so follow-up fixture builds
  // (e.g. same-version-native-upgrade) share the compiled DerivedData / Gradle cache.
  const reused = env.HOT_UPDATER_E2E_NITRO_BUILD_DIR;
  if (reused) return run(reused);
  const prepared = await prepareNitroExample(repositoryRoot, env, signal);
  try {
    return await run(prepared.app);
  } finally {
    await prepared.stop();
  }
}

export async function buildNitro(
  options: NativeBuildOptions,
  repositoryRoot: string,
  env: NodeJS.ProcessEnv = process.env,
  signal?: AbortSignal,
  fixtures?: readonly { minBundleId: string; output: string }[],
): Promise<number> {
  const { platform, target } = options;
  const device = options.deviceId ?? env.HOT_UPDATER_E2E_DEVICE_ID;
  const now = Date.now();
  const external = Boolean(env.HOT_UPDATER_E2E_PROFILE);
  const inspectable = Boolean(fixtures || external);
  const command = platform === "ios" ? "xcodebuild" : "./gradlew";
  const argsFor = (minId: string) =>
    platform === "ios"
      ? [
          "-project",
          "NitroUI.xcodeproj",
          "-scheme",
          "NitroUI",
          "-jobs",
          "4",
          "-configuration",
          "Release",
          "-destination",
          device
            ? `platform=iOS Simulator,id=${device}`
            : "generic/platform=iOS Simulator",
          "-derivedDataPath",
          "build",
          ...(device ? ["ONLY_ACTIVE_ARCH=YES"] : []),
          "build",
        ]
      : [
          "--max-workers=2",
          ...(inspectable ? ["-PhotUpdaterE2eInspectable=true"] : []),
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
  const products = fixtures ?? [
    ...(external
      ? [
          {
            minBundleId: createE2eMinBundleId(now - 1000),
            output: otherNativeAppPath(target, platform, repositoryRoot, {
              HOT_UPDATER_E2E_IOS_DERIVED_DATA_PATH:
                env.HOT_UPDATER_E2E_IOS_DERIVED_DATA_PATH,
            }),
          },
        ]
      : []),
    { minBundleId: createE2eMinBundleId(now), output },
  ];
  if (options.dryRun) {
    console.log(
      JSON.stringify(
        {
          platform,
          target: target.name,
          products: products.map(({ minBundleId, output }) => ({
            command,
            args: argsFor(minBundleId),
            output,
          })),
        },
        null,
        2,
      ),
    );
    return 0;
  }
  const cancellation = new AbortController();
  const interrupt = () =>
    cancellation.abort(new Error("Nitro UI build cancelled"));
  const buildSignal = signal ?? cancellation.signal;
  process.on("SIGINT", interrupt);
  process.on("SIGTERM", interrupt);
  try {
    const provider = external ? await readNitroProvider(env) : undefined;
    await withNitroExample(repositoryRoot, env, buildSignal, async (app) => {
      const nativeEnv = provider
        ? await prepareNitroProvider(app, provider, buildSignal, {
            skipFingerprint: Boolean(fixtures),
          })
        : env;
      // The same-version-upgrade fixture requires appVersion isolation. The
      // separately generated binaries must omit the fingerprint on both platforms.
      if (fixtures)
        await fs.rm(path.join(app, "fingerprint.json"), { force: true });
      let fingerprint: string | undefined;
      if (provider && platform === "ios" && !fixtures) {
        fingerprint = (
          await localCommand(
            process.execPath,
            [
              publishedBin("hot-updater", "hot-updater", app),
              "fingerprint",
              "hash",
              "-p",
              "ios",
            ],
            { cwd: app, env: nativeEnv, signal: buildSignal, capture: true },
          )
        ).trim();
        if (!/^[a-f\d]{64}$/i.test(fingerprint))
          throw new Error(
            "The Nitro UI fingerprint command returned an invalid iOS fingerprint",
          );
      }
      for (const { minBundleId, output } of products) {
        if (platform === "ios") {
          // Clear SwiftPM build-tool plugin outputs and HotUpdaterNitro
          // intermediates so sharing DerivedData across products/fixtures
          // always regenerates and recompiles the current build's ID and
          // fingerprint.
          const intermediates = path.join(
            app,
            "ios/build/Build/Intermediates.noindex",
          );
          await Promise.all([
            fs.rm(
              path.join(
                intermediates,
                "BuildToolPluginIntermediates/app-hotupdaternitro.output",
              ),
              { recursive: true, force: true },
            ),
            fs.rm(
              path.join(
                app,
                "ios/build/SourcePackages/plugins/app-hotupdaternitro.output",
              ),
              { recursive: true, force: true },
            ),
            fs.rm(path.join(intermediates, "HotUpdaterNitro.build"), {
              recursive: true,
              force: true,
            }),
          ]);
        }
        const buildEnv: NodeJS.ProcessEnv =
          platform === "ios"
            ? {
                ...nativeEnv,
                HOT_UPDATER_MIN_BUNDLE_ID: minBundleId,
                HOT_UPDATER_FINGERPRINT_HASH: fingerprint ?? "",
              }
            : nativeEnv;
        await localCommand(command, argsFor(minBundleId), {
          cwd: path.join(app, platform),
          env: buildEnv,
          signal: buildSignal,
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
          await fs.cp(built, staged, {
            recursive: true,
            verbatimSymlinks: true,
          });
          await fs.rm(output, { recursive: true, force: true });
          await fs.rename(staged, output);
        } finally {
          await fs.rm(staging, { recursive: true, force: true });
        }
      }
    });
  } finally {
    process.off("SIGINT", interrupt);
    process.off("SIGTERM", interrupt);
  }
  return 0;
}
