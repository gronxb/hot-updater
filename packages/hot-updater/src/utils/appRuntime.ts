import { readFileSync } from "node:fs";
import path from "node:path";

export type AppRuntime = "react-native" | "nitro-ui";
type Dependencies = Readonly<Record<string, string>>;

/** Only the target manifest identifies the app. Node resolution can find sibling SDKs. */
export function declaredAppDependencies(cwd: string): Dependencies {
  try {
    const manifest = JSON.parse(
      readFileSync(path.join(cwd, "package.json"), "utf8"),
    );
    return {
      ...manifest.peerDependencies,
      ...manifest.optionalDependencies,
      ...manifest.devDependencies,
      ...manifest.dependencies,
    };
  } catch {
    return {};
  }
}

const rnAdapters = new Set([
  "react-native-cli",
  "react-native",
  "bare",
  "expo",
  "rock",
  "one",
]);

/** An official adapter identifies its runtime even when both SDKs are installed. */
export function appRuntime(
  adapter: string,
  dependencies: Dependencies,
): AppRuntime | undefined {
  if (adapter === "nitro-ui") return "nitro-ui";
  if (rnAdapters.has(adapter)) return "react-native";
  const nitro = Boolean(
    dependencies["@hot-updater/nitro-ui"] || dependencies["nitro-ui-core"],
  );
  const reactNative = Boolean(
    dependencies["@hot-updater/react-native"] || dependencies["react-native"],
  );
  if (nitro === reactNative) return undefined;
  return nitro ? "nitro-ui" : "react-native";
}
