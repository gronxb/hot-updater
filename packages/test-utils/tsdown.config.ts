import { defineConfig } from "tsdown";

// Every config writes package.json's exports and the inlinedDependencies
// field, so the field lists the versions dist actually bundles.
const client = {
  import: { types: "./dist/client.d.mts", default: "./dist/client.mjs" },
  require: { types: "./dist/client.d.cts", default: "./dist/client.cjs" },
};
const exports = {
  customExports: {
    ".": {
      types: "./dist/index.d.mts",
      import: "./dist/index.mjs",
    },
    "./node": {
      import: { types: "./dist/node.d.mts", default: "./dist/node.mjs" },
      require: { types: "./dist/node.d.cts", default: "./dist/node.cjs" },
    },
    "./client": client,
    "./react-native": client,
  },
  inlinedDependencies: true,
  legacy: true,
};

export default defineConfig([
  {
    entry: ["src/index.ts"],
    format: ["esm"],
    outDir: "dist",
    clean: true,
    dts: true,
    failOnWarn: true,
    exports,
  },
  {
    entry: ["src/node.ts"],
    format: ["esm", "cjs"],
    outDir: "dist",
    clean: false,
    dts: true,
    failOnWarn: true,
    exports,
  },
  {
    // Client plugin tests run under Vitest or Jest, so both formats ship.
    entry: ["src/client.ts"],
    format: ["esm", "cjs"],
    outDir: "dist",
    clean: false,
    dts: true,
    failOnWarn: true,
    exports,
  },
]);
