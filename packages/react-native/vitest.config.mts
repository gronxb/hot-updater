import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

import { defineConfig } from "vitest/config";

const root = dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  root,
  test: {
    include: [
      "src/**/*.spec.ts",
      "build-adapter/**/*.spec.ts",
      "plugin/src/**/*.spec.ts",
    ],
    exclude: ["lib/**"],
  },
});
