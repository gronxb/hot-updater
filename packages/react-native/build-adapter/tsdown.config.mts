import { defineConfig } from "tsdown";

export default defineConfig({
  entry: ["index.ts"],
  format: ["esm", "cjs"],
  outDir: "../lib/build-adapter",
  fixedExtension: true,
  dts: true,
  // Inline only the CLI helpers this Node entry uses. Mobile consumers don't
  // install the build toolchain or load this subpath through Metro.
  failOnWarn: true,
});
