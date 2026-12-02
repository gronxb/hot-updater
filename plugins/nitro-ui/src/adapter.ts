import { execFile } from "node:child_process";
import { copyFile, mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";

import type {
  BuildAdapter,
  BuildAdapterArgs,
  BuildAdapterConfig,
} from "@hot-updater/plugin-core";
import { uuidv7 } from "uuidv7";

const run = promisify(execFile);

export const nitroUI =
  ({ outDir = ".hot-updater/nitro-ui" }: BuildAdapterConfig = {}) =>
  ({ cwd }: BuildAdapterArgs): BuildAdapter => ({
    name: "nitro-ui",
    nativeBuild: { reactNativeFingerprintFallback: false },
    async build({ platform }) {
      const scratch = await mkdtemp(path.join(tmpdir(), "nitro-ui-"));
      const bytecode = path.join(scratch, "main.hbc");
      try {
        // Standalone HBC runs on the app's Hermes without depending on
        // chunk IDs from the machine that compiled its static framework.
        const { stdout } = await run(
          "bun",
          [
            "run",
            "nitro-ui",
            "bundle",
            "--release",
            "--platform",
            platform,
            "--output",
            bytecode,
            ...(platform === "ios"
              ? ["--asset-catalog", path.join(scratch, "Images.xcassets")]
              : ["--android-assets-dir", path.join(scratch, "res")]),
          ],
          { cwd },
        );
        const bundleId = uuidv7();
        const buildPath = path.resolve(cwd, outDir, platform, bundleId);
        await mkdir(buildPath, { recursive: true });
        await copyFile(
          bytecode,
          path.join(buildPath, `index.${platform}.bundle`),
        );
        return { buildPath, bundleId, stdout };
      } finally {
        await rm(scratch, { recursive: true, force: true });
      }
    },
  });
