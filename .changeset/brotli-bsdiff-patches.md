---
"@hot-updater/bsdiff": minor
"@hot-updater/native-core": minor
"@hot-updater/protocol": minor
"@hot-updater/react-native": minor
"@hot-updater/server": minor
"hot-updater": minor
---

Compress bsdiff patches with Brotli (`bsdiff-brotli`, 4 MB sliding window `lgwin=22`) instead of bzip2, cutting patch decompression time 5–7x on a single thread while shrinking patch transfer sizes by ~14% and keeping mobile decoder memory low.

- `@hot-updater/bsdiff`: Drop `bzip2` from `hdiff.wasm` (shrinking the WASM binary from ~122 KB to ~25 KB) and compress `ENDSLEY/BSDIFF43` patches with Brotli (`lgwin=22`).
- `hot-updater` & `@hot-updater/server`: Publish single-format `.bsdiff.br` patches and serve `"bsdiff-brotli"` for `.bsdiff.br` rows while continuing to serve `"bsdiff"` for existing `.bsdiff` patches with no database schema migration.
- `@hot-updater/native-core` & `@hot-updater/react-native`: Decompress `"bsdiff-brotli"` patches using the existing Android (`BrotliInputStream`) and Apple (`COMPRESSION_BROTLI`) decoders while keeping legacy `"bsdiff"` (bzip2) support and full-file fallback intact. Older v1.2 native binaries ignore `"bsdiff-brotli"` and fall back cleanly to downloading the full JS bundle.

Based on the native decompression prototype and benchmarks by @HealGaren (#2173).
