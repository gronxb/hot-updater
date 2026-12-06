import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { getCwd } from "@hot-updater/cli-tools";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  ensureFingerprintConfig,
  type FingerprintFile,
  type FingerprintResult,
} from "./common";
import {
  createAndInjectFingerprintFiles,
  createFingerprintJSON,
} from "./index";

const generated = vi.hoisted(() => ({
  ios: null as FingerprintResult | null,
  android: null as FingerprintResult | null,
}));

vi.mock("@hot-updater/cli-tools", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@hot-updater/cli-tools")>()),
  getCwd: vi.fn(),
}));

vi.mock("./common", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./common")>()),
  ensureFingerprintConfig: vi.fn(async () => ({ adapter: "bare" })),
}));

vi.mock("./nativeFingerprint", () => ({
  nativeFingerprint: vi.fn(
    async (_cwd: string, { platform }: { platform: "ios" | "android" }) =>
      generated[platform],
  ),
}));

const platform = (name: string): FingerprintResult => ({
  engine: "hot-updater/interface@1",
  hash: `${name}-hash`,
  sources: [
    {
      type: "contents",
      id: "dependency:react-native-screens",
      contents: "react-native-screens@4.30.1",
      reasons: ["native-dependency"],
      hash: `${name}-screens`,
    },
    {
      type: "file",
      filePath: "src/specs/NativeDevice.ts",
      reasons: ["app-codegen-spec"],
      hash: `${name}-spec`,
    },
  ],
});

const fingerprint: FingerprintFile = {
  ios: platform("ios"),
  android: platform("android"),
  inputs: { adapter: "bare" },
};

let project: string;
const fingerprintJson = () => path.join(project, "fingerprint.json");
const read = () => fs.readFile(fingerprintJson(), "utf8");

beforeEach(async () => {
  vi.clearAllMocks();
  project = await fs.mkdtemp(path.join(os.tmpdir(), "hot-updater-fp-json-"));
  vi.mocked(getCwd).mockReturnValue(project);
  generated.ios = platform("ios");
  generated.android = platform("android");
});

afterEach(async () => {
  await fs.rm(project, { recursive: true, force: true });
});

it("writes Nitro fingerprints when a sibling uses a hoisted RN SDK without build-time fingerprints", async () => {
  const sdkWithoutBuildFingerprint = path.join(
    project,
    "node_modules/@hot-updater/react-native",
  );
  await fs.mkdir(sdkWithoutBuildFingerprint, { recursive: true });
  await fs.writeFile(
    path.join(sdkWithoutBuildFingerprint, "package.json"),
    JSON.stringify({ version: "1.0.8" }),
  );
  const app = path.join(project, "apps/mobile");
  await fs.mkdir(app, { recursive: true });
  vi.mocked(getCwd).mockReturnValue(app);
  vi.mocked(ensureFingerprintConfig).mockResolvedValueOnce({
    adapter: "nitro-ui",
    debug: false,
    ignorePaths: [],
    nativeVersion: 1,
    provider: async ({ platform: name }) => platform(name),
    extraSources: undefined,
  });

  await createAndInjectFingerprintFiles();
  const saved = JSON.parse(
    await fs.readFile(path.join(app, "fingerprint.json"), "utf8"),
  );
  expect(saved.inputs.adapter).toBe("nitro-ui");
  expect(saved.ios.hash).toBe("ios-hash");
  expect(saved.android.hash).toBe("android-hash");
  await expect(createAndInjectFingerprintFiles()).rejects.toThrow(
    "@hot-updater/react-native@1.0.8",
  );
});

describe("fingerprint.json format", () => {
  it("writes JSON.stringify's two-space JSON with a final newline", async () => {
    await createFingerprintJSON(fingerprint);

    expect(await read()).toBe(`${JSON.stringify(fingerprint, null, 2)}\n`);
  });

  it("never records debugInfo", async () => {
    const withDebugInfo = {
      ...fingerprint,
      ios: {
        ...fingerprint.ios,
        sources: fingerprint.ios.sources.map((source) => ({
          ...source,
          debugInfo: { children: ["a", "b"] },
        })),
      },
    };

    const returned = await createFingerprintJSON(withDebugInfo);

    expect(returned).toBe(withDebugInfo);
    expect(await read()).not.toContain("debugInfo");
    expect(JSON.parse(await read())).toEqual(fingerprint);
  });
});

describe("rewriting fingerprint.json in the file's own style", () => {
  const changed: FingerprintFile = {
    ...fingerprint,
    ios: { ...fingerprint.ios, hash: "ios-next" },
  };
  const before = {
    ...fingerprint,
    ios: { ...fingerprint.ios, hash: "ios-before" },
  };

  it.each([
    ["tabs", "\t", "\n", true],
    ["four spaces", "    ", "\n", true],
    ["CRLF line endings", "  ", "\r\n", true],
    ["no final newline", "  ", "\n", false],
    ["tabs, CRLF, and no final newline", "\t", "\r\n", false],
  ])("keeps %s on a change", async (_, indent, eol, finalNewline) => {
    const style = (value: unknown) =>
      JSON.stringify(value, null, indent).replace(/\n/g, eol) +
      (finalNewline ? eol : "");
    await fs.writeFile(fingerprintJson(), style(before));

    await createFingerprintJSON(changed);

    expect(await read()).toBe(style(changed));
  });

  it("writes the default style over a file that isn't a fingerprint.json", async () => {
    await fs.writeFile(
      fingerprintJson(),
      "<<<<<<< HEAD\n\t{}\r\n=======\r\n\t{}\r\n>>>>>>> other",
    );

    await createFingerprintJSON(changed);

    expect(await read()).toBe(`${JSON.stringify(changed, null, 2)}\n`);
  });
});

describe("writing fingerprint.json only when its data changes", () => {
  it("leaves a file that records the same data as it was formatted", async () => {
    // As a formatter with tabs might leave it.
    const formatted = JSON.stringify(fingerprint, null, "\t");
    await fs.writeFile(fingerprintJson(), formatted);

    await createFingerprintJSON(fingerprint);

    expect(await read()).toBe(formatted);
  });

  it("leaves an equal file whose keys are in another order", async () => {
    const reordered = JSON.stringify({
      inputs: fingerprint.inputs,
      android: fingerprint.android,
      ios: {
        sources: fingerprint.ios.sources,
        hash: fingerprint.ios.hash,
        engine: fingerprint.ios.engine,
      },
    });
    await fs.writeFile(fingerprintJson(), reordered);

    await createFingerprintJSON(fingerprint);

    expect(await read()).toBe(reordered);
  });

  it("doesn't rewrite fingerprint.json when fingerprint create finds nothing new", async () => {
    await createAndInjectFingerprintFiles();
    const first = await read();
    const formatted = `${JSON.stringify(JSON.parse(first), null, 4)}\n`;
    await fs.writeFile(fingerprintJson(), formatted);

    await createAndInjectFingerprintFiles();

    expect(await read()).toBe(formatted);
  });

  it("rewrites fingerprint.json when fingerprint create finds a change", async () => {
    await fs.writeFile(fingerprintJson(), JSON.stringify(fingerprint));
    generated.android = { ...platform("android"), hash: "android-next" };

    await createAndInjectFingerprintFiles();

    expect(JSON.parse(await read()).android.hash).toBe("android-next");
  });

  it.each([
    [
      "merge conflict markers",
      "<<<<<<< HEAD\n{}\n=======\n{}\n>>>>>>> other\n",
    ],
    ["null", "null"],
    ["a missing platform", JSON.stringify({ ios: fingerprint.ios })],
    [
      "sources that aren't a list",
      JSON.stringify({
        ...fingerprint,
        android: { hash: "android-hash", sources: null },
      }),
    ],
    [
      "a source that isn't an object",
      JSON.stringify({
        ...fingerprint,
        ios: { ...fingerprint.ios, sources: [1] },
      }),
    ],
  ])("replaces a file with %s", async (_, text) => {
    await fs.writeFile(fingerprintJson(), text);

    await createFingerprintJSON(fingerprint);

    expect(JSON.parse(await read())).toEqual(fingerprint);
  });

  it("reports a generated fingerprint that isn't one", async () => {
    await expect(
      createFingerprintJSON({
        ...fingerprint,
        ios: { hash: "ios-hash" } as FingerprintResult,
      }),
    ).rejects.toThrow();
  });
});
