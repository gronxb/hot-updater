import fs from "node:fs/promises";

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
  "**/*.d.ts",
];

const escapeRegExp = (text: string) =>
  text.replace(/[.*+?^${}()|[\]\\/]/gu, "\\$&");

/** Whether `source` imports the client plugin as a value: `name`, or all of `module`. */
export const importsClientPlugin = (
  source: string,
  { module, name }: PluginClientPlugin,
): boolean => {
  const from = `\\s*from\\s*["']${escapeRegExp(module)}["']`;
  if (new RegExp(`import\\s+\\*\\s+as\\s+[\\w$]+${from}`, "u").test(source)) {
    return true;
  }
  for (const match of source.matchAll(
    new RegExp(`import\\s+\\{([^}]*)\\}${from}`, "gu"),
  )) {
    const names = match[1]!
      .split(",")
      .map((entry) => entry.trim().split(/\s+as\s+/u)[0]);
    if (names.includes(name)) return true;
  }
  return false;
};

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
  if (clientPlugins.length === 0) return [];
  const files = await fg("**/*.{ts,tsx,js,jsx,mjs,cjs}", {
    absolute: true,
    cwd,
    ignore: NOT_APP_CODE,
  });
  const sources = await Promise.all(
    files.map((file) => fs.readFile(file, "utf8")),
  );
  return clientPlugins.flatMap((plugin) => {
    // Both device SDKs re-export the built-in factories from their client entries.
    const builtIn =
      plugin.module === "@hot-updater/react-native" &&
      (plugin.name === "insights" || plugin.name === "remoteConfig");
    const preferred = builtIn
      ? { ...plugin, module: `@hot-updater/${runtime}` }
      : plugin;
    const modules = builtIn
      ? [
          preferred.module,
          `@hot-updater/plugin-${plugin.name === "insights" ? "insights" : "remote-config"}/client`,
        ]
      : [preferred.module];
    return sources.some((source) =>
      modules.some(
        (module) =>
          source.includes(module) &&
          importsClientPlugin(source, { module, name: plugin.name }),
      ),
    )
      ? []
      : [preferred];
  });
};
