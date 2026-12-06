import fs from "node:fs";
import path from "node:path";

import type { BuildRuntime } from "@hot-updater/plugin-core";

import type { BuildType, UpdateStrategy } from "./ConfigBuilder";
import { getCwd } from "./cwd";
import onboarding from "./generated/runtimeOnboarding";
import { readConfigUpdateStrategy } from "./hotUpdaterConfig";
import { p } from "./prompts";
import { packagedRuntimeGuides, runtimeGuideForBuild } from "./runtimeGuide";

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

// Plugin export names are identifiers and may also name Object.prototype properties.
function ownExport<T>(
  exports: Readonly<Record<string, T>> | undefined,
  name: string,
) {
  return exports && Object.hasOwn(exports, name) ? exports[name] : undefined;
}

/** Prefer the target SDK's own re-export when it declares the same client factory. */
export function appClientPlugins(
  build: BuildType | BuildRuntime | undefined,
  plugins: readonly AppClientPlugin[],
): AppClientPlugin[] {
  const runtime =
    typeof build === "object" ? build : runtimeGuideForBuild(build);
  return plugins.flatMap((plugin) => {
    // Older plugin metadata names the SDK which first re-exported the factory.
    const sourceSdk = packagedRuntimeGuides.find(
      (guide) =>
        guide.sdkPackage === plugin.module ||
        ownExport(guide.clientPluginModuleAliases, plugin.name)?.includes(
          plugin.module,
        ),
    );
    const canonical =
      ownExport(sourceSdk?.clientPluginExports, plugin.name) ?? plugin.module;
    if (ownExport(runtime.clientPluginExports, plugin.name) === canonical)
      return [{ module: runtime.sdkPackage, name: plugin.name }];
    if (sourceSdk && sourceSdk.sdkPackage !== runtime.sdkPackage)
      return canonical === plugin.module
        ? []
        : [{ module: canonical, name: plugin.name }];
    return [plugin];
  });
}

/** Static instructions from the SDK, copied into each selected provider scaffold. */
export function runtimeAgentInstructions(
  build: BuildType | undefined,
): Readonly<Record<string, string>> {
  const { id } = runtimeGuideForBuild(build);
  return onboarding[id as keyof typeof onboarding].agent;
}

/**
 * The app's import lines for `HotUpdater` and `clientPlugins`: one line per
 * module, the SDK's first, so a built-in plugin joins `HotUpdater`'s import.
 * The agent scaffold renders the same lines in hot-updater's
 * `commands/infra/clientAuth.ts`, which imports no package.
 */
export const renderAppImports = (
  clientPlugins: readonly AppClientPlugin[],
  sdkModule: string = runtimeGuideForBuild().sdkPackage,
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
  fallbackGuide: string,
  build: BuildType,
): string => {
  const runtime = runtimeGuideForBuild(build);
  return runtime.clientConfig === "javascript"
    ? fallbackGuide
    : runtime.setupGuide;
};

export const runtimeSetupGuide = (build: BuildType): string =>
  runtimeGuideForBuild(build).setupGuide;

/** The SDK owns the snippet; init supplies only this app's deployment values. */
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
  const runtime = runtimeGuideForBuild(build);
  const plugins = appClientPlugins(runtime, clientPlugins);
  const template = onboarding[runtime.id as keyof typeof onboarding].app;
  const conditions: Record<string, boolean> = {
    credential: credential !== undefined,
    clientPlugins: plugins.length > 0,
    unknownStrategy: updateStrategy === null,
  };
  const values: Record<string, string> = {
    APP_IMPORTS: renderAppImports(plugins, runtime.sdkPackage).join("\n"),
    CLIENT_PLUGINS: plugins.map(({ name }) => `${name}()`).join(", "),
    BASE_URL: JSON.stringify(baseURL),
    CREDENTIAL_HEADER: JSON.stringify(credential?.header ?? ""),
    CREDENTIAL_VALUE: JSON.stringify(credential?.value ?? ""),
    REQUEST_HEADERS: JSON.stringify(
      credential ? { [credential.header]: credential.value } : {},
    ),
    UPDATE_STRATEGY: JSON.stringify(
      updateStrategy ?? runtime.defaultUpdateStrategy,
    ),
  };
  return template
    .replace(
      /^<!-- if (\w+) -->\n([\s\S]*?)^<!-- end -->\n/gm,
      (_, condition: string, lines: string) =>
        conditions[condition] ? lines : "",
    )
    .replace(/\{\{(\w+)\}\}/g, (_, name: string) => values[name]!);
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
      runtimeGuideForBuild(setup.build).sdkPackage,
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
