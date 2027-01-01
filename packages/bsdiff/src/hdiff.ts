import { promisify } from "node:util";
import { brotliCompress, constants as zlibConstants } from "node:zlib";

import { HdiffError } from "./errors.js";
import { createRawBsdiffPatch } from "./internal/bsdiff.js";
import { type Bytes, type BytesLike, toUint8Array } from "./internal/bytes.js";
import { validateExecutionHbc } from "./internal/hermes-validate.js";

const compressBrotliAsync = promisify(brotliCompress);

const HEADER_MAGIC = new TextEncoder().encode("ENDSLEY/BSDIFF43");

export const BSDIFF_HEADER_SIZE = 24;

/**
 * 4 MB Brotli sliding window (`2^22`), keeping low-end mobile decoder memory
 * small (~4 MB instead of 16–20 MB) with ~0.2% size overhead.
 */
export const DEFAULT_BSDIFF_BROTLI_LGWIN = 22;

/**
 * Maximum Brotli quality for smallest patch transfers on mobile networks,
 * matching `.br` asset and `bundle.tar.br` compression in the deploy pipeline.
 */
export const DEFAULT_BSDIFF_BROTLI_QUALITY = 11;

export interface HdiffOptions {
  /** Brotli window size exponent (`BROTLI_PARAM_LGWIN`). Defaults to 22 (4 MB). */
  readonly lgwin?: number;
  /** Brotli compression quality (`BROTLI_PARAM_QUALITY`). Defaults to 11. */
  readonly quality?: number;
}

async function validateHbcPair(
  base: BytesLike,
  next: BytesLike,
): Promise<{ baseBytes: Bytes; nextBytes: Bytes }> {
  const baseBytes = toUint8Array(base);
  const nextBytes = toUint8Array(next);

  const baseMeta = await validateExecutionHbc(baseBytes);
  const nextMeta = await validateExecutionHbc(nextBytes);

  if (baseMeta.version !== nextMeta.version) {
    throw new HdiffError(
      "BYTECODE_VERSION_MISMATCH",
      `HBC version mismatch: base=${baseMeta.version}, next=${nextMeta.version}`,
    );
  }

  return { baseBytes, nextBytes };
}

function hasValidBsdiffHeader(bytes: Bytes): boolean {
  if (bytes.byteLength < BSDIFF_HEADER_SIZE) {
    return false;
  }
  for (let i = 0; i < HEADER_MAGIC.byteLength; i += 1) {
    if (bytes[i] !== HEADER_MAGIC[i]) {
      return false;
    }
  }
  return true;
}

/**
 * Generates an uncompressed `ENDSLEY/BSDIFF43` patch (24-byte header followed
 * by raw bsdiff control/diff/extra blocks).
 */
export async function hdiffRaw(
  base: BytesLike,
  next: BytesLike,
): Promise<Bytes> {
  const { baseBytes, nextBytes } = await validateHbcPair(base, next);
  return await createRawBsdiffPatch(baseBytes, nextBytes);
}

/**
 * Compresses an uncompressed `ENDSLEY/BSDIFF43` patch with Brotli using a
 * bounded sliding window (4 MB by default).
 */
export async function compressBsdiffBrotli(
  rawPatch: BytesLike,
  options: HdiffOptions = {},
): Promise<Bytes> {
  const rawBytes = toUint8Array(rawPatch);
  if (!hasValidBsdiffHeader(rawBytes)) {
    throw new HdiffError(
      "PATCH_FAILED",
      "Invalid ENDSLEY/BSDIFF43 header for Brotli compression",
    );
  }

  const rawBlocks = rawBytes.subarray(BSDIFF_HEADER_SIZE);
  const lgwin = options.lgwin ?? DEFAULT_BSDIFF_BROTLI_LGWIN;
  const quality = options.quality ?? DEFAULT_BSDIFF_BROTLI_QUALITY;
  const compressedBlocks = new Uint8Array(
    await compressBrotliAsync(rawBlocks, {
      params: {
        [zlibConstants.BROTLI_PARAM_LGWIN]: lgwin,
        [zlibConstants.BROTLI_PARAM_QUALITY]: quality,
        [zlibConstants.BROTLI_PARAM_SIZE_HINT]: rawBlocks.byteLength,
      },
    }),
  );

  const patch = new Uint8Array(
    BSDIFF_HEADER_SIZE + compressedBlocks.byteLength,
  );
  patch.set(rawBytes.subarray(0, BSDIFF_HEADER_SIZE), 0);
  patch.set(compressedBlocks, BSDIFF_HEADER_SIZE);
  return patch;
}

/**
 * Generates a Brotli-compressed `ENDSLEY/BSDIFF43` (`bsdiff-brotli`) patch
 * with a 4 MB window (`lgwin=22`) in a single pass.
 */
export async function hdiff(
  base: BytesLike,
  next: BytesLike,
  options?: HdiffOptions,
): Promise<Bytes> {
  const raw = await hdiffRaw(base, next);
  return await compressBsdiffBrotli(raw, options);
}
