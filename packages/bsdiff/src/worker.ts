import hdiffWasmModule from "../assets/hdiff.wasm";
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

installPrecompiledWasm(hdiffWasmModule);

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
