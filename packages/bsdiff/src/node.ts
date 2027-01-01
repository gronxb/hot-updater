import { readFileSync } from "node:fs";

import { HdiffError, type HdiffErrorCode } from "./errors.js";
import {
  compressBsdiffBrotli,
  DEFAULT_BSDIFF_BROTLI_LGWIN,
  DEFAULT_BSDIFF_BROTLI_QUALITY,
  hdiff,
  hdiffRaw,
  type HdiffOptions,
} from "./hdiff.js";
import { installPrecompiledWasm } from "./precompiled.js";

const HDIFF_WASM_URL = new URL("../assets/hdiff.wasm", import.meta.url);

installPrecompiledWasm(loadNodeWasmModule());

function loadNodeWasmModule(): WebAssembly.Module {
  try {
    return new WebAssembly.Module(readFileSync(HDIFF_WASM_URL));
  } catch {
    throw new HdiffError(
      "PATCH_FAILED",
      `Failed to load hdiff.wasm for Node runtime: ${HDIFF_WASM_URL.toString()}`,
    );
  }
}

export {
  compressBsdiffBrotli,
  DEFAULT_BSDIFF_BROTLI_LGWIN,
  DEFAULT_BSDIFF_BROTLI_QUALITY,
  hdiff,
  hdiffRaw,
  HdiffError,
  type HdiffErrorCode,
  type HdiffOptions,
};
