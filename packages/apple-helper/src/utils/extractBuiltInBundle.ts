import fs from "fs";
import path from "path";

import { legacyEmbeddedBundle } from "@hot-updater/protocol/native-artifact";
import { execa } from "execa";

import { escapeUnzipPattern } from "./escapeUnzipPattern";

/**
 * Copies the runtime adapter’s embedded bundle from a simulator app or IPA to `outputPath`:
 * the built-in bundle, byte for byte, which no rebuild reproduces. With
 * `required: false`, a file the app lacks copies nothing and returns false.
 */
export const extractBuiltInBundle = async ({
  artifactPath,
  outputPath,
  embeddedBundleFile = legacyEmbeddedBundle.ios,
  required = true,
}: {
  embeddedBundleFile?: string;
  artifactPath: string;
  outputPath: string;
  required?: boolean;
}): Promise<boolean> => {
  if (
    !embeddedBundleFile ||
    embeddedBundleFile.includes("/") ||
    embeddedBundleFile.includes("\\") ||
    embeddedBundleFile.includes("\0") ||
    embeddedBundleFile === "." ||
    embeddedBundleFile === ".."
  ) {
    throw new Error("The embedded bundle must be a file name inside the app.");
  }
  await fs.promises.mkdir(path.dirname(outputPath), { recursive: true });
  if (path.extname(artifactPath) === ".app") {
    const source = path.join(artifactPath, embeddedBundleFile);
    if (!fs.existsSync(source)) {
      if (!required) return false;
      throw new Error(
        `${path.basename(artifactPath)} has no ${embeddedBundleFile}. Import a release build.`,
      );
    }
    await fs.promises.copyFile(source, outputPath);
    return true;
  }
  const { stdout } = await execa("unzip", ["-Z1", artifactPath]);
  const entry = stdout
    .split("\n")
    .find(
      (name) =>
        /^Payload\/[^/]+\.app\/[^/]+$/u.test(name.trim()) &&
        name.trim().endsWith(`/${embeddedBundleFile}`),
    )
    ?.trim();
  if (entry === undefined) {
    if (!required) return false;
    throw new Error(
      `${path.basename(artifactPath)} has no Payload/<App>.app/${embeddedBundleFile}.`,
    );
  }
  await execa("unzip", ["-p", artifactPath, escapeUnzipPattern(entry)], {
    stdout: { file: outputPath },
  });
  return true;
};

/**
 * Unpacks a `.app` that `archiveAppBundle` stored as one zip file into
 * `outputPath`, which then holds the `.app` directory.
 */
export const extractAppBundle = async ({
  archivePath,
  outputPath,
}: {
  archivePath: string;
  outputPath: string;
}): Promise<void> => {
  await fs.promises.mkdir(outputPath, { recursive: true });
  await execa("ditto", ["-x", "-k", archivePath, outputPath]);
};

/**
 * A `.app` directory as one zip file, the way Finder and Xcode archive it,
 * so a simulator build uploads and downloads as a single artifact.
 */
export const archiveAppBundle = async ({
  appPath,
  outputPath,
}: {
  appPath: string;
  outputPath: string;
}): Promise<void> => {
  await fs.promises.mkdir(path.dirname(outputPath), { recursive: true });
  await fs.promises.rm(outputPath, { force: true });
  await execa("ditto", [
    "-c",
    "-k",
    "--sequesterRsrc",
    "--keepParent",
    appPath,
    outputPath,
  ]);
};
