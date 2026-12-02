import { defineConfig } from "tsdown";

export default defineConfig([
  {
    entry: ["src/index.ts", "src/adapter.ts"],
    format: ["esm", "cjs"],
    outDir: "dist",
    dts: true,
    exports: true,
    failOnWarn: true,
    // Nitrogen writes these app-specific bindings after the SDK is installed.
    deps: { neverBundle: [/^#nitro\//u] },
  },
]);
