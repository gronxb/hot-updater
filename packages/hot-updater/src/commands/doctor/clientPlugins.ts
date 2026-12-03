import fs from "node:fs/promises";

import { appClientPlugins, importsModuleValue } from "@hot-updater/cli-tools";
import type { PluginClientPlugin } from "@hot-updater/plugin-core";
import fg from "fast-glob";

/** Files that hold no app code of the project's own. */
const NOT_APP_CODE = [
  "**/node_modules/**",
  "ios/**",
  "android/**",
  "**/dist/**",
  "**/build/**",
  "**/.hot-updater/**",
  "**/.nitro/**",
  "**/*.d.{ts,cts,mts}",
  "**/*.{spec,test}.{js,jsx,ts,tsx,mjs,cjs,mts,cts}",
  "**/{__tests__,__fixtures__,__mocks__}/**",
  "hot-updater-infra/**",
  "hot-updater.config.*",
];

/**
 * The client plugins among `clientPlugins` that no source file of the app
 * in `cwd` imports, so none is passed to `HotUpdater.init({ plugins })`.
 */
export const findMissingClientPlugins = async ({
  clientPlugins,
  cwd,
  runtime = "react-native",
}: {
  readonly clientPlugins: readonly PluginClientPlugin[];
  readonly cwd: string;
  readonly runtime?: "react-native" | "nitro-ui";
}): Promise<PluginClientPlugin[]> => {
  const applicable = appClientPlugins(
    runtime === "nitro-ui" ? "nitro-ui" : undefined,
    clientPlugins,
  );
  if (applicable.length === 0) return [];
  const files = await fg("**/*.{ts,tsx,js,jsx,mjs,cjs,mts,cts}", {
    absolute: true,
    cwd,
    ignore: NOT_APP_CODE,
  });
  const sources = await Promise.all(
    files.map(async (file) => ({
      file,
      source: await fs.readFile(file, "utf8"),
    })),
  );
  return applicable.filter((plugin) => {
    const modules = [plugin.module];
    if (plugin.module === `@hot-updater/${runtime}`) {
      if (plugin.name === "insights")
        modules.push("@hot-updater/plugin-insights/client");
      if (plugin.name === "remoteConfig")
        modules.push("@hot-updater/plugin-remote-config/client");
    }
    return !sources.some(({ file, source }) =>
      modules.some(
        (module) =>
          source.includes(module) &&
          importsModuleValue(file, source, module, plugin.name),
      ),
    );
  });
};
