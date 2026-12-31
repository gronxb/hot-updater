import { execFile } from "node:child_process";
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { afterEach, describe, expect, it } from "vitest";

const execFileAsync = promisify(execFile);
const bundleOtaScript = fileURLToPath(
  new URL("../scripts/bundle-ota.mjs", import.meta.url),
);

const frameworkId = "b".repeat(64);
const tempDirs: string[] = [];

async function createFixtureProject(options?: {
  collectedAssets?: Array<Record<string, unknown>>;
}) {
  const dir = await mkdtemp(path.join(tmpdir(), "hot-updater-bundle-ota-"));
  tempDirs.push(dir);

  await writeFile(
    path.join(dir, "package.json"),
    JSON.stringify({ name: "fixture-app", private: true }),
  );
  await writeFile(
    path.join(dir, "app.json"),
    JSON.stringify({
      name: "FixtureApp",
      entry: "src/index.tsx",
      ota: { enabled: true },
    }),
  );
  await mkdir(path.join(dir, "src"), { recursive: true });
  await writeFile(
    path.join(dir, "src/index.tsx"),
    "export default () => null;",
  );

  // Fake hermesc binary that writes bytecode + optional .map file
  const hermesDir = path.join(dir, "node_modules/nitro-hermes");
  await mkdir(hermesDir, { recursive: true });
  const fakeHermesc = path.join(hermesDir, "fake-hermesc.sh");
  await writeFile(
    fakeHermesc,
    `#!/bin/sh
OUT=""
MAP=0
while [ "$#" -gt 0 ]; do
  if [ "$1" = "-out" ]; then
    OUT="$2"
    shift 2
  elif [ "$1" = "-output-source-map" ]; then
    MAP=1
    shift
  else
    shift
  fi
done
printf "FAKEHBC" > "$OUT"
if [ "$MAP" = "1" ]; then
  printf '{"version":3,"sources":["main.js"],"mappings":"AAAA"}' > "$OUT.map"
fi
`,
  );
  await chmod(fakeHermesc, 0o755);
  await writeFile(
    path.join(hermesDir, "package.json"),
    JSON.stringify({ name: "nitro-hermes", main: "index.mjs", type: "module" }),
  );
  await writeFile(
    path.join(hermesDir, "index.mjs"),
    `export const hermescPath = ${JSON.stringify(fakeHermesc)};\n`,
  );

  // Fake nitro-ui-bundler/release
  const bundlerDir = path.join(dir, "node_modules/nitro-ui-bundler");
  await mkdir(bundlerDir, { recursive: true });
  await writeFile(
    path.join(bundlerDir, "package.json"),
    JSON.stringify({
      name: "nitro-ui-bundler",
      type: "module",
      exports: { "./release": "./release.mjs" },
    }),
  );
  const assetsJson = JSON.stringify(options?.collectedAssets ?? []);
  await writeFile(
    path.join(bundlerDir, "release.mjs"),
    `import { writeFile } from "node:fs/promises";
export const compilerFlags = ["-O"];
export async function buildFullSurfaceFramework() {
  return { frameworkId: ${JSON.stringify(frameworkId)}, specifiers: [] };
}
export async function bundleAppForStaticFramework(_entry, opts, _fw, emitSourceMap) {
  for (const asset of ${assetsJson}) opts.otaAssets.push(asset);
  return {
    app: "globalThis.__APP__ = 1;",
    appMaps: emitSourceMap ? [{ version: 3, sources: ["src/index.tsx"], mappings: "AAAA" }] : [],
  };
}
export async function composeHermesSourceMap(hermesMapPath, appMaps, destination, file) {
  await writeFile(
    destination,
    JSON.stringify({ version: 3, file, hermesMapPath, appMapCount: appMaps.length }),
  );
}
export function validateOTAAssetsAgainstEmbedded(collectedAssets, manifest) {
  const embeddedVectors = new Map(
    manifest.assets.filter((a) => a.kind === "vector").map((a) => [a.name, a.sha256]),
  );
  const bad = collectedAssets
    .filter((a) => a.kind === "vector" && embeddedVectors.get(a.name) !== a.sha256)
    .map((a) => a.name);
  if (bad.length > 0) {
    throw new Error(
      \`OTA updates cannot add or modify SVG assets (\${bad.join(", ")}). SVGs are compiled at native build time; ship a new native binary.\`,
    );
  }
}
`,
  );

  // Fake nitro-ui-cli package so createRequire resolves sibling packages
  const cliDir = path.join(dir, "node_modules/nitro-ui-cli");
  await mkdir(cliDir, { recursive: true });
  await writeFile(
    path.join(cliDir, "package.json"),
    JSON.stringify({ name: "nitro-ui-cli", version: "0.8.0" }),
  );

  return dir;
}

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

describe("bundle-ota.mjs", () => {
  it("emits composed source map beside the output bytecode when --sourcemap is set", async () => {
    const dir = await createFixtureProject();
    const outBundle = path.join(dir, "out/index.ios.bundle");
    const outAssets = path.join(dir, "out/assets");

    const { stdout } = await execFileAsync(
      "bun",
      [bundleOtaScript, "ios", outBundle, outAssets, "--sourcemap"],
      { cwd: dir },
    );

    expect(JSON.parse(stdout.trim())).toEqual({ frameworkId });
    expect(await readFile(outBundle, "utf8")).toBe("FAKEHBC");
    const map = JSON.parse(await readFile(`${outBundle}.map`, "utf8"));
    expect(map).toMatchObject({
      version: 3,
      file: "index.ios.bundle",
      appMapCount: 1,
    });
  });

  it("validates SVG assets against an explicit --embedded-manifest", async () => {
    const dir = await createFixtureProject({
      collectedAssets: [{ kind: "vector", name: "hero", sha256: "svg-v2" }],
    });
    const manifestPath = path.join(dir, "embedded-manifest.json");
    await writeFile(
      manifestPath,
      JSON.stringify({
        schemaVersion: 1,
        platform: "ios",
        frameworkId,
        assets: [{ kind: "vector", name: "hero", sha256: "svg-v1" }],
      }),
    );

    const outBundle = path.join(dir, "out/index.ios.bundle");
    const outAssets = path.join(dir, "out/assets");

    await expect(
      execFileAsync(
        "bun",
        [
          bundleOtaScript,
          "ios",
          outBundle,
          outAssets,
          "--embedded-manifest",
          manifestPath,
        ],
        { cwd: dir },
      ),
    ).rejects.toMatchObject({
      stderr: expect.stringContaining(
        "OTA updates cannot add or modify SVG assets (hero)",
      ),
    });

    // Updating the manifest to match succeeds
    await writeFile(
      manifestPath,
      JSON.stringify({
        schemaVersion: 1,
        platform: "ios",
        frameworkId,
        assets: [{ kind: "vector", name: "hero", sha256: "svg-v2" }],
      }),
    );
    const { stdout } = await execFileAsync(
      "bun",
      [
        bundleOtaScript,
        "ios",
        outBundle,
        outAssets,
        "--embedded-manifest",
        manifestPath,
      ],
      { cwd: dir },
    );
    expect(JSON.parse(stdout.trim())).toEqual({ frameworkId });
  });

  it("rejects an explicit manifest whose platform does not match the deploy target", async () => {
    const dir = await createFixtureProject();
    const manifestPath = path.join(dir, "android-manifest.json");
    await writeFile(
      manifestPath,
      JSON.stringify({
        schemaVersion: 1,
        platform: "android",
        frameworkId,
        assets: [],
      }),
    );

    await expect(
      execFileAsync(
        "bun",
        [
          bundleOtaScript,
          "ios",
          path.join(dir, "out/index.ios.bundle"),
          path.join(dir, "out/assets"),
          "--embedded-manifest",
          manifestPath,
        ],
        { cwd: dir },
      ),
    ).rejects.toMatchObject({
      stderr: expect.stringContaining(
        'Embedded manifest platform mismatch: expected "ios", got "android"',
      ),
    });
  });

  it("auto-discovers a local Android or iOS embedded-manifest.json matching frameworkId", async () => {
    const dir = await createFixtureProject({
      collectedAssets: [{ kind: "vector", name: "logo", sha256: "new-svg" }],
    });

    // Android auto-discovery path
    const androidManifestDir = path.join(
      dir,
      ".nitro/android/runtime-build/generated/nitroUI/framework/release/ota",
    );
    await mkdir(androidManifestDir, { recursive: true });
    await writeFile(
      path.join(androidManifestDir, "embedded-manifest.json"),
      JSON.stringify({
        schemaVersion: 1,
        platform: "android",
        frameworkId,
        assets: [],
      }),
    );

    await expect(
      execFileAsync(
        "bun",
        [
          bundleOtaScript,
          "android",
          path.join(dir, "out/index.android.bundle"),
          path.join(dir, "out/assets"),
        ],
        { cwd: dir },
      ),
    ).rejects.toMatchObject({
      stderr: expect.stringContaining(
        "OTA updates cannot add or modify SVG assets (logo)",
      ),
    });

    // iOS auto-discovery path (Nitro UI CLI default DerivedData: .nitro/build)
    const iosManifestDir = path.join(
      dir,
      ".nitro/build/Build/Intermediates.noindex/App.build/Release-iphonesimulator/App.build/DerivedSources/ota",
    );
    await mkdir(iosManifestDir, { recursive: true });
    await writeFile(
      path.join(iosManifestDir, "embedded-manifest.json"),
      JSON.stringify({
        schemaVersion: 1,
        platform: "ios",
        frameworkId,
        assets: [],
      }),
    );

    await expect(
      execFileAsync(
        "bun",
        [
          bundleOtaScript,
          "ios",
          path.join(dir, "out/index.ios.bundle"),
          path.join(dir, "out/assets"),
        ],
        { cwd: dir },
      ),
    ).rejects.toMatchObject({
      stderr: expect.stringContaining(
        "OTA updates cannot add or modify SVG assets (logo)",
      ),
    });
  });

  it("warns when SVG assets are bundled without an embedded manifest", async () => {
    const dir = await createFixtureProject({
      collectedAssets: [{ kind: "vector", name: "icon", sha256: "abc" }],
    });

    const { stdout, stderr } = await execFileAsync(
      "bun",
      [
        bundleOtaScript,
        "ios",
        path.join(dir, "out/index.ios.bundle"),
        path.join(dir, "out/assets"),
      ],
      { cwd: dir },
    );

    expect(JSON.parse(stdout.trim())).toEqual({ frameworkId });
    expect(stderr).toContain("Bundle references 1 SVG asset(s)");
  });
});
