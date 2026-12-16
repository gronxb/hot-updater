import { readFileSync } from "node:fs";
import path from "node:path";

import {
  loadE2eTarget,
  listE2eTargets,
  nativeAppPath,
  otherNativeAppPath,
  REPOSITORY_ROOT,
  DEFAULT_E2E_TARGET,
  BROWNFIELD_E2E_TARGET,
  type E2eTarget,
} from "./targets.ts";

export const otaProfiles = [
  "standalone-kysely",
  "standalone-drizzle",
  "standalone-prisma",
  "standalone-dynamodb",
  "standalone-mongodb",
  "aws",
  "azure",
  "cloudflare",
  "firebase",
  "supabase",
  "vercel",
] as const;

/** Ordered manifests shared by direct runs, prepared runs and PR discovery. */
export const suiteManifests = {
  default: ["e2e/scenario-names.json"],
  brownfield: ["e2e/brownfield-scenario-names.json"],
  "native-target": [
    "e2e/scenario-names.json",
    "e2e/native-target-scenario-names.json",
  ],
} as const;

const platforms = ["ios", "android"] as const;
export function otaMatrix() {
  return listE2eTargets().flatMap((example) => {
    const target = loadE2eTarget(example);
    return otaProfiles.flatMap((profile) =>
      platforms.map((platform) => ({ target, profile, platform })),
    );
  });
}

function buildContract(target: E2eTarget) {
  const { appDir, dir, brownfield, runtime } = target;
  const nativeDir = brownfield ? dir : appDir;
  const artifacts = (
    brownfield ? [nativeAppPath] : [nativeAppPath, otherNativeAppPath]
  ).flatMap((resolve) =>
    platforms.map((platform) => ({
      kind: platform === "ios" ? "directory" : "file",
      relativePath: path.relative(
        path.join(REPOSITORY_ROOT, nativeDir),
        resolve(target, platform, REPOSITORY_ROOT, {}),
      ),
    })),
  );
  const inputs = [
    dir,
    "e2e/mobile/build.ts",
    "e2e/shared",
    "e2e/runner-contract.json",
    ...(runtime === "nitro-ui"
      ? [
          "packages/native-core",
          "plugins/nitro-ui",
          "e2e/nitro-ui",
          "packages/protocol",
          "e2e/local/prepare.ts",
          "e2e/run.ts",
        ]
      : ["examples/e2e-app"]),
    ...(dir === appDir ? [] : [appDir]),
  ];
  return { artifacts, inputs };
}

export function runnerCatalog() {
  const matrix = otaMatrix();
  const suites = Object.fromEntries(
    Object.entries(suiteManifests).map(([suite, files]) => [
      suite,
      files.flatMap(
        (file) =>
          JSON.parse(
            readFileSync(path.join(REPOSITORY_ROOT, file), "utf8"),
          ) as string[],
      ),
    ]),
  );
  const targets = listE2eTargets().map((name) => {
    const target = loadE2eTarget(name);
    const cells = matrix.filter((cell) => cell.target.name === name);
    return {
      name,
      appDir: target.appDir,
      brownfield: !!target.brownfield,
      androidPageSize: target.android.pageSize,
      suite: target.suite,
      ...(target.runtime === "nitro-ui"
        ? {
            exclusive: JSON.parse(
              readFileSync(
                path.join(REPOSITORY_ROOT, "e2e/nitro-ui/scenario-names.json"),
                "utf8",
              ),
            ) as string[],
          }
        : {}),
      matrix: Object.fromEntries(
        platforms.map((platform) => [
          platform,
          cells.filter((c) => c.platform === platform).map((c) => c.profile),
        ]),
      ),
      build: buildContract(target),
    };
  });
  return {
    version: 1,
    profiles: otaProfiles,
    defaultTarget: DEFAULT_E2E_TARGET,
    brownfieldTarget: BROWNFIELD_E2E_TARGET,
    suites,
    targets,
  };
}
