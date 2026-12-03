import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

/** Legacy public root exports load the Node build entry only when called. */
export const legacyBuildAdapter = (): typeof import("./buildAdapterTools") =>
  require("@hot-updater/cli-tools/build-adapter");
