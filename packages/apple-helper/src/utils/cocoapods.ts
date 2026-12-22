import fs from "fs";
import path from "path";

import { getCwd, getReactNativeMetadatas, p } from "@hot-updater/cli-tools";
import { execa } from "execa";

/** Whether React Native's `spm add` set the Xcode project up, not CocoaPods. */
const usesSwiftPackageManager = (sourceDir: string): boolean =>
  fs.existsSync(sourceDir) &&
  fs.readdirSync(sourceDir).some((name) => {
    if (!name.endsWith(".xcodeproj")) return false;
    const project = path.join(sourceDir, name, "project.pbxproj");
    return (
      fs.existsSync(project) &&
      /XCLocalSwiftPackageReference\s+"build\/generated\/autolinking"/u.test(
        fs.readFileSync(project, "utf-8"),
      )
    );
  });

/**
 * Writes the Swift packages the project references under `ios/build`, which
 * git ignores: a clean checkout does not build without them.
 */
const updateSwiftPackages = async (): Promise<void> => {
  const cwd = getCwd();
  const script = path.join(
    getReactNativeMetadatas(cwd).packagePath,
    "scripts",
    "setup-apple-spm.js",
  );
  const spinner = p.spinner();
  spinner.start("Running React Native spm update");
  try {
    await execa("node", [script, "update", "--yes"], { cwd });
  } catch (error) {
    spinner.error("React Native spm update failed");
    throw new Error(`react-native spm update failed: ${error}`);
  }
  spinner.stop("Swift packages updated");
};

/**
 * Installs the iOS project's native dependencies: `pod install`, or, for a
 * project React Native builds with Swift Package Manager, `spm update`. Such a
 * project keeps its template's Podfile, and `pod install` would integrate
 * CocoaPods into it again.
 */
export const installPodsIfNeeded = async (sourceDir: string): Promise<void> => {
  if (usesSwiftPackageManager(sourceDir)) {
    await updateSwiftPackages();
    return;
  }

  const podfilePath = path.join(sourceDir, "Podfile");

  // Check if Podfile exists
  const fileExist = fs.existsSync(podfilePath);

  if (!fileExist) {
    p.log.info("No Podfile found, skipping CocoaPods installation");
    return;
  }

  const gemfilePaths = [
    path.join(sourceDir, "Gemfile"),
    path.join(getCwd(), "Gemfile"),
  ];
  const shouldUseBundler = (
    await Promise.all(gemfilePaths.map(checkShouldUseBundler))
  ).some(Boolean);

  try {
    if (shouldUseBundler) {
      p.log.info("Using bundler for CocoaPods installation");

      const bundleSpinner = p.spinner();
      bundleSpinner.start("Installing Ruby gems");
      await execa("bundle", ["install"], { cwd: sourceDir });
      bundleSpinner.stop("Ruby gems installed");

      const podSpinner = p.spinner();
      podSpinner.start("Installing CocoaPods dependencies");
      await execa("bundle", ["exec", "pod", "install"], {
        cwd: sourceDir,
        env: preparePodInstallEnvVars(),
      });
      podSpinner.stop("CocoaPods dependencies installed");
    } else {
      const spinner = p.spinner();
      spinner.start("Installing CocoaPods dependencies");
      await execa("pod", ["install"], {
        cwd: sourceDir,
        env: preparePodInstallEnvVars(),
      });
      spinner.stop("CocoaPods dependencies installed");
    }
  } catch (error) {
    throw new Error(`pod install failed: ${error}`);
  }
};

const checkShouldUseBundler = async (gemfilePath: string): Promise<boolean> => {
  try {
    if (!fs.existsSync(gemfilePath)) {
      return false;
    }

    const gemfileContent = await fs.promises.readFile(gemfilePath, "utf-8");
    return gemfileContent.includes("cocoapods");
  } catch {
    return false;
  }
};

const preparePodInstallEnvVars = (): Record<string, string> => {
  const { minor } = getReactNativeMetadatas().version;
  const usePrebuiltReactNative = minor >= 81;

  return {
    RCT_IGNORE_PODS_DEPRECATION: "1",
    RCT_USE_RN_DEP:
      process.env["RCT_USE_RN_DEP"] !== undefined
        ? String(process.env["RCT_USE_RN_DEP"])
        : usePrebuiltReactNative
          ? "1"
          : "0",
    RCT_USE_PREBUILT_RNCORE:
      process.env["RCT_USE_PREBUILT_RNCORE"] !== undefined
        ? String(process.env["RCT_USE_PREBUILT_RNCORE"])
        : usePrebuiltReactNative
          ? "1"
          : "0",
  };
};
