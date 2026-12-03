import fs from "fs";
import { createRequire } from "node:module";
import path from "path";

import { getMajor, getMinor, getPatch } from "verkit";

export interface ReactNativeMetadata {
  packagePath: string;
  versionRaw: string;
  version: {
    major: number;
    minor: number;
    patch?: number;
  };
}
export const readReactNativeMetadatas = (cwd: string): ReactNativeMetadata => {
  const require = createRequire(import.meta.url);
  const packagePath = path.dirname(
    require.resolve("react-native/package.json", { paths: [cwd] }),
  );
  const packageJson = JSON.parse(
    fs.readFileSync(path.join(packagePath, "package.json"), "utf-8"),
  );
  const versionRaw: string = packageJson.version;
  const major = getMajor(versionRaw);
  const minor = getMinor(versionRaw);
  const patch = getPatch(versionRaw);

  return {
    packagePath,
    versionRaw,
    version: { major, minor, patch },
  };
};
