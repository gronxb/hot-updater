import fs from "fs";
import { createRequire } from "node:module";
import path from "path";

import { readReactNativeMetadatas } from "@hot-updater-internal/react-native-tools/metadata";
import { execa } from "execa";

const require = createRequire(import.meta.url);

/**
 * Returns the Hermes OS binary folder name for the current platform.
 */
function getHermesOSBin(): string {
  switch (process.platform) {
    case "win32":
      return "win64-bin";
    case "darwin":
      return "osx-bin";
    default:
      return "linux64-bin";
  }
}

/**
 * Returns the Hermes executable name for the current platform.
 */
function getHermesOSExe(): string {
  const hermesExecutableName = "hermesc";
  return process.platform === "win32"
    ? `${hermesExecutableName}.exe`
    : hermesExecutableName;
}

/**
 * Resolves the `hermes-compiler` package the app's react-native depends on.
 * A react-native that doesn't declare it (before 0.83) bundles its own
 * hermesc, and any `hermes-compiler` Node resolution reaches from there, such
 * as one pnpm hoists for another app in the workspace, compiles bytecode its
 * Hermes runtime refuses to load.
 */
function getHermesCompilerPackagePath(reactNativePath: string): string | null {
  const manifest = JSON.parse(
    fs.readFileSync(path.join(reactNativePath, "package.json"), "utf8"),
  ) as { dependencies?: Record<string, string> };
  if (!manifest.dependencies?.["hermes-compiler"]) return null;
  try {
    return path.dirname(
      require.resolve("hermes-compiler/package.json", {
        paths: [reactNativePath],
      }),
    );
  } catch {
    return null;
  }
}

/**
 * Returns the path to the react-native compose-source-maps.js script.
 */
function getComposeSourceMapsPath(cwd: string): string | null {
  const rnPackagePath = readReactNativeMetadatas(cwd).packagePath;
  const composeSourceMaps = path.join(
    rnPackagePath,
    "scripts",
    "compose-source-maps.js",
  );
  return fs.existsSync(composeSourceMaps) ? composeSourceMaps : null;
}

/**
 * Finds the Hermes command.
 * If Hermes is bundled with react-native, returns the hermesc path.
 * Otherwise, returns the path from node_modules/hermes-engine or hermesvm.
 *
 * @returns Full path to the Hermes executable
 */
export async function getHermesCommand(cwd: string): Promise<string> {
  const fileExists = (file: string): boolean => {
    try {
      return fs.statSync(file).isFile();
    } catch {
      return false;
    }
  };

  const reactNativePath = readReactNativeMetadatas(cwd).packagePath;
  const hermesCompilerPath = getHermesCompilerPackagePath(reactNativePath);

  // Since react-native 0.83+, Hermes compiler in 'hermes-compiler' package
  if (hermesCompilerPath) {
    const engine = path.join(
      hermesCompilerPath,
      "hermesc",
      getHermesOSBin(),
      getHermesOSExe(),
    );
    if (fileExists(engine)) {
      return engine;
    }
  }

  // Since react-native 0.69, Hermes is bundled with it.
  const bundledHermesEngine = path.join(
    reactNativePath,
    "sdks",
    "hermesc",
    getHermesOSBin(),
    getHermesOSExe(),
  );
  if (fileExists(bundledHermesEngine)) {
    return bundledHermesEngine;
  }

  // Prefer hermes-engine if it exists.
  const hermesEngine = path.join(
    "node_modules",
    "hermes-engine",
    getHermesOSBin(),
    getHermesOSExe(),
  );
  if (fileExists(hermesEngine)) {
    return hermesEngine;
  }

  // Otherwise, fallback to hermesvm.
  return path.join("node_modules", "hermesvm", getHermesOSBin(), "hermes");
}

/**
 * Compiles a JS bundle into an HBC file using the Hermes compiler,
 * and merges the source maps if enabled.
 *
 * @param cwd - The current working directory
 * @param inputJsFile - Path to the input JS file
 * @param sourcemap - (Optional) Final sourcemap file path
 * @returns The full path to the compiled HBC file
 */
export async function compileHermes({
  cwd,
  sourcemap,
  inputJsFile,
}: {
  cwd: string;
  sourcemap?: boolean;
  inputJsFile: string;
}): Promise<{ hermesVersion: string }> {
  const outputHbcFile = `${inputJsFile}.hbc`;

  const hermesArgs = [
    "-w",
    "-O",
    "-emit-binary",
    "-max-diagnostic-width=80",
    "-out",
    outputHbcFile, // output file
    inputJsFile, // input file
  ];

  if (sourcemap) {
    hermesArgs.push("-output-source-map");
  }

  const hermesCommand = await getHermesCommand(cwd);

  const version = await execa(hermesCommand, ["--version"]);

  try {
    await execa(hermesCommand, hermesArgs);
  } catch (error) {
    if (error instanceof Error) {
      throw new Error(`Failed to compile with Hermes: ${error.message}`);
    }
    throw new Error(`Failed to compile with Hermes: ${error}`);
  }

  if (sourcemap) {
    const sourceMapFile = `${inputJsFile}.map`;
    const hermesSourceMapFile = `${inputJsFile}.hbc.map`;

    if (!fs.existsSync(hermesSourceMapFile)) {
      throw new Error(
        `Hermes-generated sourcemap file (${hermesSourceMapFile}) not found.`,
      );
    }

    const composeSourceMapsPath = getComposeSourceMapsPath(cwd);
    if (!composeSourceMapsPath) {
      throw new Error(
        "Could not find react-native's compose-source-maps.js script.",
      );
    }

    try {
      await execa("node", [
        composeSourceMapsPath,
        sourceMapFile,
        hermesSourceMapFile,
        "-o",
        hermesSourceMapFile,
      ]);
    } catch (error) {
      if (error instanceof Error) {
        throw new Error(
          `Failed to run compose-source-maps script: ${error.message}`,
        );
      }
      throw new Error(`Failed to run compose-source-maps script: ${error}`);
    }
  }

  return { hermesVersion: version.stdout };
}
