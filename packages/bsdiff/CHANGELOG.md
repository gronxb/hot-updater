# @hot-updater/bsdiff

## 1.3.0

### Minor Changes

- fd519a4: Compress bsdiff patches with Brotli (`bsdiff-brotli`, 4 MB sliding window `lgwin=22`, `quality=11`) instead of bzip2, cutting patch decompression time 5–7x on a single thread while shrinking incremental OTA patch transfer sizes by ~20% and keeping mobile decoder memory low.
  - `@hot-updater/bsdiff`: Drop `bzip2` from `hdiff.wasm` (shrinking the WASM binary from ~122 KB to ~23 KB), tune bsdiff diff-extension and suffix-search tie-breaking for Hermes bytecode incremental OTAs while staying 100% standard `ENDSLEY/BSDIFF43`, and compress patches with Brotli (`lgwin=22`, `quality=11`).
  - `hot-updater` & `@hot-updater/server`: Publish single-format `.bsdiff.br` patches and serve `"bsdiff-brotli"` for `.bsdiff.br` rows while continuing to serve `"bsdiff"` for existing `.bsdiff` patches with no database schema migration.
  - `@hot-updater/native-core` & `@hot-updater/react-native`: Decompress `"bsdiff-brotli"` patches using the existing Android (`BrotliInputStream`) and Apple (`COMPRESSION_BROTLI`) decoders while keeping legacy `"bsdiff"` (bzip2) support and full-file fallback intact. Older v1.2 native binaries ignore `"bsdiff-brotli"` and fall back cleanly to downloading the full JS bundle.

  Based on the native decompression prototype and benchmarks by @HealGaren (#2173).

## 1.2.15

## 1.2.14

## 1.2.13

## 1.2.12

## 1.2.11

## 1.2.10

## 1.2.9

## 1.2.8

## 1.2.7

## 1.2.6

## 1.2.5

## 1.2.4

## 1.2.3

## 1.2.2

## 1.2.1

## 1.2.0

## 1.2.0-rc.65

## 1.2.0-rc.64

## 1.2.0-rc.63

## 1.2.0-rc.62

## 1.2.0-rc.61

## 1.2.0-rc.60

## 1.2.0-rc.59

## 1.2.0-rc.58

## 1.2.0-rc.57

## 1.2.0-rc.56

## 1.2.0-rc.55

## 1.2.0-rc.54

## 1.2.0-rc.53

## 1.2.0-rc.52

## 1.2.0-rc.51

## 1.2.0-rc.50

## 1.2.0-rc.49

## 1.2.0-rc.48

## 1.2.0-rc.47

## 1.2.0-rc.46

## 1.2.0-rc.45

## 1.2.0-rc.44

## 1.2.0-rc.43

## 1.2.0-rc.42

## 1.2.0-rc.41

## 1.2.0-rc.40

## 1.2.0-rc.39

## 1.2.0-rc.38

## 1.2.0-rc.37

## 1.2.0-rc.36

## 1.2.0-rc.35

## 1.2.0-rc.34

## 1.2.0-rc.33

## 1.2.0-rc.32

## 1.2.0-rc.31

## 1.2.0-rc.30

## 1.2.0-rc.29

## 1.2.0-rc.28

## 1.2.0-rc.27

## 1.2.0-rc.26

## 1.2.0-rc.25

## 1.2.0-rc.24

## 1.2.0-rc.23

## 1.2.0-rc.22

## 1.2.0-rc.21

## 1.2.0-rc.20

## 1.2.0-rc.19

## 1.2.0-rc.18

## 1.2.0-rc.17

## 1.2.0-rc.16

## 1.2.0-rc.15

## 1.2.0-rc.14

## 1.2.0-rc.13

## 1.2.0-rc.12

## 1.2.0-rc.11

## 1.2.0-rc.10

## 1.2.0-rc.9

## 1.2.0-rc.8

## 1.2.0-rc.7

## 1.2.0-rc.6

## 1.2.0-rc.5

## 1.2.0-rc.4

## 1.2.0-rc.3

## 1.2.0-rc.2

## 1.2.0-rc.1

## 1.2.0-rc.0

## 1.1.22

## 1.1.21

## 1.1.20

## 1.1.19

## 1.1.18

## 1.1.17

## 1.1.16

## 1.1.15

## 1.1.14

## 1.1.13

## 1.1.12

## 1.1.11

## 1.1.10

## 1.1.9

## 1.1.8

## 1.1.7

## 1.1.6

## 1.1.5

## 1.1.4

## 1.1.3

## 1.1.2

## 1.1.1

## 1.1.0

## 1.0.8

## 1.0.7

## 1.0.6

## 1.0.5

## 1.0.4

## 1.0.3

## 1.0.2

## 1.0.1

## 1.0.0

### Major Changes

- adb0e40: Hot Updater 1.0, the first stable release of v1. Deploys create Releases that the server compiles into one cacheable Release Catalog per app scope, and `createHotUpdater` runs a storage adapter, a database adapter, and plugins such as Insights, Remote Config, and client API keys. v1 runs on new infrastructure and needs a new native app build: follow the [upgrade guide](https://hot-updater.dev/docs/guides/upgrade-to-v1) and [BREAKING_CHANGES.md](https://github.com/gronxb/hot-updater/blob/main/BREAKING_CHANGES.md) to move from v0.

## 1.0.0-rc.47

## 1.0.0-rc.46

## 1.0.0-rc.45

## 1.0.0-rc.44

## 1.0.0-rc.43

## 1.0.0-rc.42

## 1.0.0-rc.41

## 1.0.0-rc.40

## 1.0.0-rc.39

## 1.0.0-rc.38

## 1.0.0-rc.37

## 1.0.0-rc.36

## 1.0.0-rc.35

## 1.0.0-rc.27

### Patch Changes

- Improve the readability of Console update failures by grouping check metrics separately, emphasizing nonzero failures, and making stage/reason details easier to scan. Preserve all report data and rate calculations. Prepare all public Hot Updater packages together as 1.0.0-rc.27.

## 1.0.0-rc.26

### Patch Changes

- c9cfed7: Restore the rc.14 Insights metric layout in bundle rows and details while preserving current data, rates, links, and download failure reporting. Release all public Hot Updater packages together as 1.0.0-rc.26.

## 1.0.0-rc.25

### Patch Changes

- c9cfed7: Release the legacy Hermes fallback correction at 1.0.0-rc.25 with all public Hot Updater packages on the same RC.

## 1.0.0-rc.24

### Patch Changes

- c9cfed7: Release the project-scoped Expo, fingerprint, React Native, and Hermes resolution fixes at 1.0.0-rc.24 so projects can install the same RC of every Hot Updater package.

## 1.0.0-rc.23

### Patch Changes

- c9cfed7: Release with the Expo SDK 58 config fix at 1.0.0-rc.23 so projects can install the same RC of every Hot Updater package.

## 1.0.0-rc.22

### Patch Changes

- c9cfed7: Released with every Hot Updater package at 1.0.0-rc.22, so a project can install the same RC of each one.

## 1.0.0-rc.21

### Patch Changes

- c9cfed7: Every package now shares one release candidate version: `hot-updater` and every `@hot-updater/*` package move to the same version, so an app, its server, and the console can pin one version.

## 1.0.0-rc.14

### Patch Changes

- Align all Hot Updater packages on 1.0.0-rc.14 for a coordinated release candidate. Future releases continue to use independent package versions.

## 1.0.0-rc.0

### Major Changes

- adb0e40: Release HotUpdater 1.0 with the Release Catalog architecture.

## 0.36.0

## 0.35.12

## 0.35.11

## 0.35.10

## 0.35.9

## 0.35.8

## 0.35.7

## 0.35.6

## 0.35.5

## 0.35.4

## 0.35.3

## 0.35.2

## 0.35.1

## 0.35.0

## 0.34.0

## 0.33.2

## 0.33.1

## 0.33.0

## 0.32.0

## 0.31.4

## 0.31.3

## 0.31.2

## 0.31.1

## 0.31.0

## 0.30.12

## 0.30.11

## 0.30.10

## 0.30.9

## 0.30.8

## 0.30.7

## 0.30.6

## 0.30.5

## 0.30.4

## 0.30.3

## 0.30.2

## 0.30.1

## 0.30.0

### Minor Changes

- 83c01c8: fix: keep target cohorts additive to rollout

## 0.29.8

## 0.29.7

## 0.29.6

## 0.29.5

## 0.29.4

## 0.29.3

## 0.29.2

## 0.29.1

## 0.29.0

### Patch Changes

- d0fe908: fix(console): rebuild copied bundles with fresh uuidv7 ids

## 0.28.0

## 0.27.1

## 0.27.0

### Minor Changes

- 81f9437: feat(android): for safe reloading, Android reloads the process (#869)

## 0.26.2

## 0.26.1

## 0.26.0

## 0.25.14

### Patch Changes

- f3fb785: feat(bsdiff): bsdiff core package
