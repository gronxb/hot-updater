import { createPublicKey } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

import {
  type ConfigResponse,
  getBundleSigningPublicKey,
  getCwd,
  loadConfig,
  p,
  readBundleSigningPublicKeyFile,
  readBundleSigningState,
} from "@hot-updater/cli-tools";

import { type Row, ui } from "../utils/cli-ui";
import { AndroidConfigParser } from "../utils/configParser/androidParser";
import { IosConfigParser } from "../utils/configParser/iosParser";
import { warnIfPrebuildGenerated } from "../utils/prebuildDetection";
import { canPrompt } from "../utils/prompt";
import { spkiFingerprint } from "../utils/signing/bundleSigningKey";

export const ANDROID_KEY = "com.hotupdater.PUBLIC_KEY";
export const IOS_KEY = "HOT_UPDATER_PUBLIC_KEY";

const canonicalizeRsaSpkiPublicKey = (publicKeyPem: string): string => {
  const trimmed = publicKeyPem.replaceAll("\\n", "\n").trim();
  if (
    !trimmed.startsWith("-----BEGIN PUBLIC KEY-----") ||
    !trimmed.endsWith("-----END PUBLIC KEY-----") ||
    trimmed.includes("PRIVATE KEY")
  ) {
    throw new Error("Bundle signing public key must be an SPKI PEM key.");
  }

  const publicKey = createPublicKey(trimmed);
  if (
    publicKey.asymmetricKeyType !== "rsa" ||
    (publicKey.asymmetricKeyDetails?.modulusLength ?? 0) < 2048
  ) {
    throw new Error("Bundle signing public key must be an RSA key.");
  }

  return publicKey.export({ format: "pem", type: "spki" }).toString();
};

const getPublicKeyIdentity = (publicKeyPem: string) => {
  const publicKey = createPublicKey(canonicalizeRsaSpkiPublicKey(publicKeyPem));
  const der = publicKey.export({ format: "der", type: "spki" });
  return { der, fingerprint: spkiFingerprint(der) };
};

const getTrustAnchorChange = (
  platform: "android" | "ios",
  existingPublicKey: string | null,
  nextPublicKey: ReturnType<typeof getPublicKeyIdentity>,
) => {
  if (!existingPublicKey) return null;

  try {
    const existing = getPublicKeyIdentity(existingPublicKey);
    if (existing.der.equals(nextPublicKey.der)) return null;
    return { platform, fingerprint: existing.fingerprint };
  } catch {
    return { platform, fingerprint: "invalid public key" };
  }
};

/**
 * Whether the adapter's `publicKeyPath`, relative to `cwd`, holds
 * `publicKey`, read as prebuild
 * reads it (`readBundleSigningPublicKeyFile`)
 * and compared as a key: `"missing"` without the file, and `"different"` for
 * another key or one prebuild can't read.
 */
const readTrustAnchorFile = async (
  cwd: string,
  publicKeyPath: string,
  publicKey: ReturnType<typeof getPublicKeyIdentity>,
): Promise<"same" | "missing" | "different"> => {
  try {
    await fs.access(path.resolve(cwd, publicKeyPath));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "missing";
    throw error;
  }
  try {
    const pem = await readBundleSigningPublicKeyFile(publicKeyPath, { cwd });
    return getPublicKeyIdentity(pem).der.equals(publicKey.der)
      ? "same"
      : "different";
  } catch {
    return "different";
  }
};

export interface KeysExportPublicOptions {
  output?: string;
  printOnly?: boolean;
  yes?: boolean;
}

export interface WriteResult {
  platform: "android" | "ios";
  paths: string[];
  success: boolean;
  error?: string;
}

async function writePublicKeyToAndroid(
  publicKey: string,
  androidManifestPaths: string[],
): Promise<WriteResult> {
  try {
    const androidParser = new AndroidConfigParser(androidManifestPaths);

    if (!(await androidParser.exists())) {
      return {
        platform: "android",
        paths: [],
        success: false,
        error: "No Android native config files found",
      };
    }

    const result = await androidParser.set(ANDROID_KEY, publicKey);
    return { platform: "android", paths: result.paths, success: true };
  } catch (error) {
    return {
      platform: "android",
      paths: [],
      success: false,
      error: (error as Error).message,
    };
  }
}

async function writePublicKeyToIos(
  publicKey: string,
  customPaths: string[],
): Promise<WriteResult> {
  try {
    const iosParser = new IosConfigParser(customPaths);

    if (!(await iosParser.exists())) {
      return {
        platform: "ios",
        paths: [],
        success: false,
        error: "No Info.plist files found",
      };
    }

    const result = await iosParser.set(IOS_KEY, publicKey);
    return { platform: "ios", paths: result.paths, success: true };
  } catch (error) {
    return {
      platform: "ios",
      paths: [],
      success: false,
      error: (error as Error).message,
    };
  }
}

/**
 * Writes the public key into each platform's native files that exist: what
 * `keys export-public --yes` writes, without its output.
 */
export const writePublicKeyToNativeFiles = async (
  publicKeyPEM: string,
  config: Pick<ConfigResponse, "platform">,
): Promise<WriteResult[]> => {
  const androidManifestPaths =
    config.platform.android.androidManifestPaths ?? [];
  const [androidExists, iosExists] = await Promise.all([
    new AndroidConfigParser(androidManifestPaths).exists(),
    new IosConfigParser(config.platform.ios.infoPlistPaths).exists(),
  ]);
  const results: WriteResult[] = [];
  if (androidExists) {
    results.push(
      await writePublicKeyToAndroid(publicKeyPEM.trim(), androidManifestPaths),
    );
  }
  if (iosExists) {
    results.push(
      await writePublicKeyToIos(
        publicKeyPEM.trim(),
        config.platform.ios.infoPlistPaths,
      ),
    );
  }
  return results;
};

function printPublicKeyInstructions(publicKeyPEM: string): void {
  console.log("");
  console.log(ui.title("Public key"));
  console.log("");
  console.log(publicKeyPEM);
  console.log("");
  console.log(ui.title("iOS"));
  console.log("<key>HOT_UPDATER_PUBLIC_KEY</key>");
  console.log(`<string>${publicKeyPEM.trim().replace(/\n/g, "\\n")}</string>`);
  console.log("");
  console.log(ui.title("Android"));
  console.log('<meta-data android:name="com.hotupdater.PUBLIC_KEY"');
  console.log(
    `  android:value="${publicKeyPEM.trim().replace(/\n/g, "\\n")}" />`,
  );
}

/** One row per native file, the platform on its first. */
const nativeCompatibilityKeyRows = (
  platform: "android" | "ios",
  paths: string[],
): Row[] =>
  paths.map((targetPath, index) => [
    index === 0 ? platform : "",
    ui.path(ui.fitPath(targetPath)),
  ]);

/** `sha256:91c83d6cf355997d…`: enough of a key's fingerprint to tell it apart. */
const shortFingerprint = (fingerprint: string) =>
  fingerprint.length > 23 ? `${fingerprint.slice(0, 23)}…` : fingerprint;

/**
 * Export public key for embedding in native configuration.
 * By default, writes the public key to iOS Info.plist and AndroidManifest.xml.
 * Use --output to write a trust-anchor file, or --print-only to display
 * the key without modifying files.
 *
 * The public key is read from the configured signing source.
 *
 * Usage: npx hot-updater keys export-public [--output ./keys/public-key.pem] [--print-only] [--yes]
 */
export const keysExportPublic = async (
  options: KeysExportPublicOptions = {},
) => {
  const cwd = getCwd();

  const config = await loadConfig(null);
  try {
    // A value signing doesn't take is refused below, with its next step.
    const { status } = readBundleSigningState(config.signing);
    if (status === "off" || status === "unsigned") {
      throw new Error(
        'hot-updater.config.ts signs no bundles.\nSet signing: secret("bundle-signing-key") first.',
      );
    }
    const publicKeyPEM = (await getBundleSigningPublicKey(config.signing, {
      cwd,
      secrets: config.secrets,
    }))!;

    if (options.output && options.printOnly) {
      throw new Error("--output and --print-only cannot be combined.");
    }

    if (options.output) {
      const outputPath = path.isAbsolute(options.output)
        ? options.output
        : path.join(cwd, options.output);
      await fs.mkdir(path.dirname(outputPath), { recursive: true });
      await fs.writeFile(
        outputPath,
        canonicalizeRsaSpkiPublicKey(publicKeyPEM),
        { flag: "wx", mode: 0o644 },
      );
      p.log.success(
        ui.line(["Public key written to", ui.path(ui.fitPath(outputPath))]),
      );
      return;
    }

    // PRINT-ONLY MODE: Show key and instructions without writing
    if (options.printOnly) {
      printPublicKeyInstructions(publicKeyPEM);
      return;
    }

    const prebuilt = await warnIfPrebuildGenerated({ config, publicKey: true });

    const androidManifestPaths =
      config.platform.android.androidManifestPaths ?? [];

    // Check which files exist (config already loaded above)
    const androidParser = new AndroidConfigParser(androidManifestPaths);
    const iosParser = new IosConfigParser(config.platform.ios.infoPlistPaths);

    const androidExists = await androidParser.exists();
    const iosExists = await iosParser.exists();

    if (!androidExists && !iosExists) {
      // In a generated native project, the adapter embeds the
      // publicKeyPath, and the warning above says how to set it.
      if (prebuilt?.publicKeyPath) {
        const { command, publicKeyPath } = prebuilt;
        const state = await readTrustAnchorFile(
          cwd,
          publicKeyPath,
          getPublicKeyIdentity(publicKeyPEM),
        );
        if (state === "same") {
          p.log.success(`${command} embeds ${publicKeyPath}.`);
          return;
        }
        const writeIt = `npx hot-updater keys export-public --output ${publicKeyPath}`;
        p.log.error(
          state === "missing"
            ? ui.withCommand(
                `${publicKeyPath} doesn't exist. Write it:`,
                writeIt,
              )
            : ui.withCommand(
                `${publicKeyPath} holds a different key than the signing key, so prebuild would embed a key that rejects new bundles. Delete it, then write it:`,
                writeIt,
              ),
        );
        return process.exit(1);
      }
      if (prebuilt) return process.exit(1);
      p.log.error("No native configuration files found.");
      p.log.info(
        "Tip: Use --print-only to display the key for manual configuration.",
      );
      process.exit(1);
    }

    p.log.step(
      ui.block("Native files", [
        ...(androidExists
          ? nativeCompatibilityKeyRows("android", androidManifestPaths)
          : []),
        ...(iosExists
          ? nativeCompatibilityKeyRows(
              "ios",
              config.platform.ios.infoPlistPaths,
            )
          : []),
      ]),
    );

    const [androidPublicKey, iosPublicKey] = await Promise.all([
      androidExists
        ? androidParser.get(ANDROID_KEY)
        : Promise.resolve({ value: null }),
      iosExists ? iosParser.get(IOS_KEY) : Promise.resolve({ value: null }),
    ]);
    const nextPublicKey = getPublicKeyIdentity(publicKeyPEM);
    const trustAnchorChanges = [
      getTrustAnchorChange("android", androidPublicKey.value, nextPublicKey),
      getTrustAnchorChange("ios", iosPublicKey.value, nextPublicKey),
    ].filter((change) => change !== null);

    if (trustAnchorChanges.length > 0) {
      p.log.warn(
        [
          ui.block("This replaces the native bundle signing key", [
            ui.kv("New", shortFingerprint(nextPublicKey.fingerprint)),
            ...trustAnchorChanges.map(
              ({ platform, fingerprint }): Row => [
                platform,
                shortFingerprint(fingerprint),
              ],
            ),
          ]),
          "Installed apps reject bundles signed with the new key.",
        ].join("\n"),
      );
    }

    // Confirmation prompt (unless --yes)
    if (!options.yes) {
      const message =
        trustAnchorChanges.length > 0
          ? "Replace the existing public key?"
          : "Write public key?";
      if (!canPrompt(message, "Re-run with -y to write it or -p to print it")) {
        process.exit(1);
      }
      const shouldContinue = await p.confirm({
        message,
        initialValue: trustAnchorChanges.length === 0,
      });

      if (p.isCancel(shouldContinue) || !shouldContinue) {
        p.cancel("Operation cancelled");
        process.exit(0);
      }
    }

    // Perform writes
    const results = await writePublicKeyToNativeFiles(publicKeyPEM, config);

    for (const result of results) {
      if (result.success) {
        p.log.success(
          ui.line([
            ui.platform(result.platform),
            `${result.paths.length} file(s) updated`,
          ]),
        );
      } else {
        p.log.error(`${result.platform}: ${result.error}`);
      }
    }

    // Summary
    const successCount = results.filter((r) => r.success).length;
    if (successCount === results.length) {
      p.log.success("Public key exported.");
    } else if (successCount > 0) {
      p.log.warn("Public key exported partially.");
    } else {
      p.log.error("Public key export failed.");
      process.exit(1);
    }
  } catch (error) {
    // The cause on lines of its own: a secrets adapter's says what to do.
    p.log.error(
      `Public key not exported.\n${ui.prose(error instanceof Error ? error.message : String(error))}`,
    );
    process.exit(1);
  }
};

export interface KeysRemoveOptions {
  yes?: boolean;
}

export interface RemoveResult {
  platform: "android" | "ios";
  paths: string[];
  success: boolean;
  found: boolean;
  error?: string;
}

async function removePublicKeyFromAndroid(
  androidManifestPaths: string[],
): Promise<RemoveResult> {
  try {
    const androidParser = new AndroidConfigParser(androidManifestPaths);

    if (!(await androidParser.exists())) {
      return {
        platform: "android",
        paths: [],
        success: true,
        found: false,
      };
    }

    // Check if key exists
    const existing = await androidParser.get(ANDROID_KEY);
    if (!existing.value) {
      return {
        platform: "android",
        paths: existing.paths,
        success: true,
        found: false,
      };
    }

    const result = await androidParser.remove(ANDROID_KEY);
    return {
      platform: "android",
      paths: result.paths,
      success: true,
      found: true,
    };
  } catch (error) {
    return {
      platform: "android",
      paths: [],
      success: false,
      found: true,
      error: (error as Error).message,
    };
  }
}

async function removePublicKeyFromIos(
  customPaths: string[],
): Promise<RemoveResult> {
  try {
    const iosParser = new IosConfigParser(customPaths);

    if (!(await iosParser.exists())) {
      return {
        platform: "ios",
        paths: [],
        success: true,
        found: false,
      };
    }

    // Check if key exists
    const existing = await iosParser.get(IOS_KEY);
    if (!existing.value) {
      return {
        platform: "ios",
        paths: existing.paths,
        success: true,
        found: false,
      };
    }

    const result = await iosParser.remove(IOS_KEY);
    return {
      platform: "ios",
      paths: result.paths,
      success: true,
      found: true,
    };
  } catch (error) {
    return {
      platform: "ios",
      paths: [],
      success: false,
      found: true,
      error: (error as Error).message,
    };
  }
}

/**
 * Removes the public key from each platform's native files that hold one:
 * what `keys remove --yes` removes, without its output. A platform without
 * a key has no result.
 */
export const removePublicKeyFromNativeFiles = async (
  config: Pick<ConfigResponse, "platform">,
): Promise<RemoveResult[]> => {
  const results = [
    await removePublicKeyFromIos(config.platform.ios.infoPlistPaths),
    await removePublicKeyFromAndroid(
      config.platform.android.androidManifestPaths ?? [],
    ),
  ];
  return results.filter((result) => result.found || !result.success);
};

/**
 * Remove public keys from native configuration files.
 * Automatically detects and removes keys from both iOS and Android.
 *
 * Usage: npx hot-updater keys remove [--yes]
 */
export const keysRemove = async (options: KeysRemoveOptions = {}) => {
  const config = await loadConfig(null);
  const androidManifestPaths =
    config.platform.android.androidManifestPaths ?? [];

  const androidParser = new AndroidConfigParser(androidManifestPaths);
  const iosParser = new IosConfigParser(config.platform.ios.infoPlistPaths);

  // Check what exists
  const [androidExists, iosExists] = await Promise.all([
    androidParser.exists(),
    iosParser.exists(),
  ]);

  if (!androidExists && !iosExists) {
    p.log.info("No native configuration files found.");
    return;
  }

  // Check for existing keys
  const [androidKey, iosKey] = await Promise.all([
    androidExists
      ? androidParser.get(ANDROID_KEY)
      : Promise.resolve({ value: null, paths: [] }),
    iosExists
      ? iosParser.get(IOS_KEY)
      : Promise.resolve({ value: null, paths: [] }),
  ]);

  const foundKeys: Row[] = [];
  if (iosKey.value) {
    foundKeys.push(
      ui.kv(
        "iOS",
        iosKey.paths.map((targetPath) => ui.path(targetPath)).join(", "),
      ),
    );
  }
  if (androidKey.value) {
    foundKeys.push(
      ui.kv(
        "Android",
        androidKey.paths.map((targetPath) => ui.path(targetPath)).join(", "),
      ),
    );
  }

  if (foundKeys.length === 0) {
    p.log.info("No public keys found in native files.");
    return;
  }

  p.log.step(ui.block("Public keys", foundKeys));

  // Confirmation prompt (unless --yes)
  if (!options.yes) {
    const message = "Remove public keys from these files?";
    if (!canPrompt(message)) return;
    const shouldContinue = await p.confirm({
      message,
      initialValue: false,
    });

    if (p.isCancel(shouldContinue) || !shouldContinue) {
      p.cancel("Operation cancelled");
      return;
    }
  }

  // Perform removal
  const results = await removePublicKeyFromNativeFiles(config);

  for (const result of results) {
    if (result.success && result.found) {
      p.log.success(
        ui.line([
          "Removed",
          ui.platform(result.platform),
          ui.path(result.paths.join(", ")),
        ]),
      );
    } else if (!result.success) {
      p.log.error(`${result.platform}: ${result.error}`);
    }
  }

  // Summary
  const successCount = results.filter((r) => r.success && r.found).length;
  if (successCount > 0) {
    p.log.success("Public keys removed.");
  }
};
