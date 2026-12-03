import fs from "node:fs";
import path from "node:path";

import type { BuildType, UpdateStrategy } from "./ConfigBuilder";
import { getCwd } from "./cwd";
import { readConfigUpdateStrategy } from "./hotUpdaterConfig";
import { p } from "./prompts";

/** The credential init gives an app, through the server's clientAuth plugin. */
export interface AppClientCredential {
  /** Its name in output, such as "API key". */
  readonly label: string;
  /** The request header that carries it. */
  readonly header: string;
  readonly value: string;
}

/** A client plugin the server's plugins ask an app to add. */
export interface AppClientPlugin {
  /** The module that exports it. */
  readonly module: string;
  /** The export, which the app calls with no arguments. */
  readonly name: string;
}

interface AppSetup {
  readonly build?: BuildType;
  readonly credential?: AppClientCredential;
  readonly clientPlugins?: readonly AppClientPlugin[];
}

/** The SDK, which exports `HotUpdater` and built-in client plugins such as `insights`. */
const RN_SDK = "@hot-updater/react-native";
const NITRO_SDK = "@hot-updater/nitro-ui";

/** Managed servers declare built-ins using their original React Native export. */
export function appClientPlugins(
  build: BuildType | undefined,
  plugins: readonly AppClientPlugin[],
): AppClientPlugin[] {
  if (build !== "nitro-ui") return [...plugins];
  return plugins.flatMap((plugin) => {
    if (plugin.module !== RN_SDK) return [plugin];
    return plugin.name === "insights" || plugin.name === "remoteConfig"
      ? [{ ...plugin, module: NITRO_SDK }]
      : [];
  });
}

/**
 * The app's import lines for `HotUpdater` and `clientPlugins`: one line per
 * module, the SDK's first, so a built-in plugin joins `HotUpdater`'s import.
 * The agent scaffold renders the same lines in hot-updater's
 * `commands/infra/clientAuth.ts`, which imports no package.
 */
export const renderAppImports = (
  clientPlugins: readonly AppClientPlugin[],
  sdkModule: string = RN_SDK,
): string[] => {
  const namesByModule = new Map<string, string[]>([
    [sdkModule, ["HotUpdater"]],
  ]);
  for (const { module, name } of clientPlugins) {
    const names = namesByModule.get(module) ?? [];
    if (!names.includes(name)) names.push(name);
    namesByModule.set(module, names);
  }
  return [...namesByModule].map(
    ([module, names]) =>
      `import { ${names.join(", ")} } from ${JSON.stringify(module)};`,
  );
};

/** The runtime guide a provider's init hands to the app owner. */
export const appSetupUrl = (
  reactNativeGuide: string,
  build: BuildType,
): string =>
  build === "nitro-ui"
    ? "https://hot-updater.dev/docs/get-started/nitro-ui"
    : reactNativeGuide;

export const runtimeSetupGuide = (build: BuildType): string =>
  appSetupUrl("https://hot-updater.dev/docs/get-started/app-setup", build);

/**
 * The app code init prints: `src/hotUpdater.ts`, which exports the instance
 * `HotUpdater.init` returns with the server's URL, the header that carries
 * the client credential when the server takes one, and the client plugins
 * the server's plugins ask for; and `App.tsx`, which wraps the app's root
 * with the instance's `wrap`, checking with `updateStrategy`: the one
 * hot-updater.config.ts sets, or null when that can't be read from it.
 */
export const renderAppSetup = ({
  build,
  baseURL,
  credential,
  clientPlugins = [],
  updateStrategy,
}: AppSetup & {
  readonly baseURL: string;
  readonly updateStrategy: UpdateStrategy | null;
}): string => {
  if (build === "nitro-ui") {
    const plugins = appClientPlugins(build, clientPlugins);
    return [
      "Configure the native HotUpdaterClient in your iOS and Android hosts.",
      `baseURL: ${JSON.stringify(baseURL)}`,
      ...(credential
        ? [
            `requestHeaders: ${JSON.stringify({ [credential.header]: credential.value })}`,
          ]
        : []),
      "Register this client with HotUpdaterBridge before starting JavaScript.",
      "",
      ...renderAppImports(plugins, NITRO_SDK),
      ...(plugins.length
        ? [
            `HotUpdater.init({ plugins: [${plugins.map(({ name }) => `${name}()`).join(", ")}] });`,
          ]
        : []),
      "",
      `const update = await HotUpdater.checkForUpdate({ updateStrategy: "${updateStrategy ?? "appVersion"}" });`,
      "// A successful install takes effect on the next app launch or runtime reload.",
      "if (update) await update.updateBundle();",
    ].join("\n");
  }
  return [
    "// src/hotUpdater.ts",
    ...renderAppImports(clientPlugins),
    "",
    "export const hotUpdater = HotUpdater.init({",
    `  baseURL: ${JSON.stringify(baseURL)},`,
    ...(credential === undefined
      ? []
      : [
          "  requestHeaders: {",
          `    ${JSON.stringify(credential.header)}: ${JSON.stringify(credential.value)},`,
          "  },",
        ]),
    ...(clientPlugins.length === 0
      ? []
      : [
          `  plugins: [${clientPlugins.map(({ name }) => `${name}()`).join(", ")}],`,
        ]),
    "});",
    "",
    "// App.tsx",
    'import { hotUpdater } from "./src/hotUpdater";',
    "",
    "function App() {",
    "  return null; // Replace with your app root.",
    "}",
    "",
    "// Checks for an update when App mounts. For your own flow, call",
    "// hotUpdater.checkForUpdate() instead.",
    ...(updateStrategy === null
      ? ["// Use the updateStrategy hot-updater.config.ts sets."]
      : []),
    `export default hotUpdater.wrap({ updateStrategy: "${updateStrategy ?? "fingerprint"}" })(App);`,
  ].join("\n");
};

/** The `updateStrategy` hot-updater.config.ts in `cwd` sets, if it says. */
const readProjectUpdateStrategy = (cwd: string): UpdateStrategy | null => {
  try {
    return readConfigUpdateStrategy(
      fs.readFileSync(path.join(cwd, "hot-updater.config.ts"), "utf-8"),
    );
  } catch {
    return null;
  }
};

/**
 * Prints the app code, when the URL is known, and the app's credential. The
 * code checks with the strategy of the hot-updater.config.ts init wrote in
 * `cwd`, so the app and the config agree.
 */
export const printAppSetup = ({
  baseURL,
  cwd = getCwd(),
  ...setup
}: AppSetup & {
  readonly baseURL?: string;
  /** Required, so each init passes its server plugins' client plugins. */
  readonly clientPlugins: readonly AppClientPlugin[];
  /** The project root, which holds hot-updater.config.ts. */
  readonly cwd?: string;
}): void => {
  if (baseURL !== undefined) {
    p.note(
      renderAppSetup({
        baseURL,
        ...setup,
        updateStrategy: readProjectUpdateStrategy(cwd),
      }),
      setup.build === "nitro-ui" ? NITRO_SDK : RN_SDK,
    );
  }
  const { credential } = setup;
  if (credential !== undefined) {
    p.note(credential.value, credential.label);
    p.log.message(
      `Store this ${credential.label} separately in a secure place.`,
    );
  }
};
