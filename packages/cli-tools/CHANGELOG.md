# @hot-updater/cli-tools

## 0.36.22

### Patch Changes

- @hot-updater/core@0.36.22
- @hot-updater/plugin-core@0.36.22

## 0.36.21

### Patch Changes

- @hot-updater/core@0.36.21
- @hot-updater/plugin-core@0.36.21

## 0.36.20

### Patch Changes

- @hot-updater/core@0.36.20
- @hot-updater/plugin-core@0.36.20

## 0.36.19

### Patch Changes

- @hot-updater/core@0.36.19
- @hot-updater/plugin-core@0.36.19

## 0.36.18

### Patch Changes

- @hot-updater/core@0.36.18
- @hot-updater/plugin-core@0.36.18

## 0.36.17

### Patch Changes

- 20a470d: Read evaluated Expo config through the target app's public expo/config entry when choosing its JavaScript engine. Honor dynamic and platform-specific engine settings and preserve config errors.

  Resolve fingerprint dependencies, React Native metadata, and legacy Hermes binaries from the target app, including hoisted installations.

  - @hot-updater/core@0.36.17
  - @hot-updater/plugin-core@0.36.17

## 0.36.16

### Patch Changes

- @hot-updater/core@0.36.16
- @hot-updater/plugin-core@0.36.16

## 0.36.15

### Patch Changes

- 0e10e8a: Stop installing dotenv during init. Generate configs with Node's built-in environment loader, allow CI to supply environment variables without a local env file, and preserve existing environment setup when merging configs.

  Remove direct dotenv dependencies from examples and server examples, replace react-native-dotenv in mobile examples with explicit public configuration, and update the documentation. Preserve public E2E build settings for manual launches.

  - @hot-updater/core@0.36.15
  - @hot-updater/plugin-core@0.36.15

## 0.36.14

### Patch Changes

- @hot-updater/core@0.36.14
- @hot-updater/plugin-core@0.36.14

## 0.36.13

### Patch Changes

- @hot-updater/core@0.36.13
- @hot-updater/plugin-core@0.36.13

## 0.36.12

### Patch Changes

- @hot-updater/core@0.36.12
- @hot-updater/plugin-core@0.36.12

## 0.36.11

### Patch Changes

- @hot-updater/core@0.36.11
- @hot-updater/plugin-core@0.36.11

## 0.36.10

### Patch Changes

- Updated dependencies [4efa3ef]
  - @hot-updater/plugin-core@0.36.10
  - @hot-updater/core@0.36.10

## 0.36.9

### Patch Changes

- Updated dependencies [ee20ef2]
  - @hot-updater/plugin-core@0.36.9
  - @hot-updater/core@0.36.9

## 0.36.8

### Patch Changes

- @hot-updater/core@0.36.8
- @hot-updater/plugin-core@0.36.8

## 0.36.7

### Patch Changes

- @hot-updater/core@0.36.7
- @hot-updater/plugin-core@0.36.7

## 0.36.6

### Patch Changes

- @hot-updater/core@0.36.6
- @hot-updater/plugin-core@0.36.6

## 0.36.5

### Patch Changes

- @hot-updater/core@0.36.5
- @hot-updater/plugin-core@0.36.5

## 0.36.4

### Patch Changes

- @hot-updater/core@0.36.4
- @hot-updater/plugin-core@0.36.4

## 0.36.3

### Patch Changes

- @hot-updater/core@0.36.3
- @hot-updater/plugin-core@0.36.3

## 0.36.2

### Patch Changes

- Updated dependencies [be04a41]
  - @hot-updater/plugin-core@0.36.2
  - @hot-updater/core@0.36.2

## 0.36.1

### Patch Changes

- @hot-updater/core@0.36.1
- @hot-updater/plugin-core@0.36.1

## 0.36.0

### Patch Changes

- 9759e8a: Reduce S3 management query work by skipping legacy UUIDv7 artifact traversal, deriving channels from canonical manifest keys, and batching multi-bundle deletion scans and commits. Store new bundle artifacts below `bundles/<bundle-id>` while preserving legacy reads, and add exact target app version filters to the CLI and Console. Add an exclusive-maintenance `hot-updater storage prune` command for orphaned bundle objects and unreferenced shared assets, with an explicit `--dry-run` candidate table, a recent-object protection window, and fail-closed reference validation safeguards.
- Updated dependencies [9759e8a]
  - @hot-updater/plugin-core@0.36.0
  - @hot-updater/core@0.36.0

## 0.35.12

### Patch Changes

- fd30452: Support firebase-admin v14 by using the modular Admin SDK APIs.
- 6e8b32e: Replace the semver dependency with verkit.
- Updated dependencies [6e8b32e]
  - @hot-updater/plugin-core@0.35.12
  - @hot-updater/core@0.35.12

## 0.35.11

### Patch Changes

- Updated dependencies [1a3a621]
  - @hot-updater/plugin-core@0.35.11
  - @hot-updater/core@0.35.11

## 0.35.10

### Patch Changes

- ce8d254: feat: support platform-scoped `fingerprint.extraSources`

  `fingerprint.extraSources` now accepts `{ ios?: string[], android?: string[] }`
  in addition to `string[]`. An array keeps the existing behavior (shared by both
  platforms); the object form only feeds the fingerprint of the platform it is
  scoped to, so an iOS-only native input no longer moves the Android fingerprint
  (and vice versa).

  The default config no longer sets `extraSources: []`, which the config deep
  merge would otherwise use to clobber a user-supplied object.

- Updated dependencies [ce8d254]
  - @hot-updater/plugin-core@0.35.10
  - @hot-updater/core@0.35.10

## 0.35.9

### Patch Changes

- 8688b1a: chore: migrate to TypeScript 7 and OXC
- f9bb26d: Declare init inputs in each provider package through a shared contract, ask
  once before saving credential inputs, and support prompt-free infrastructure
  reconciliation with `init --env-file .env.hotupdater`.
  - @hot-updater/core@0.35.9
  - @hot-updater/plugin-core@0.35.9

## 0.35.8

### Patch Changes

- 4f9fab2: Render spinner, progress, and task output statically in CI and non-interactive
  terminals, and update the embedded Clack runtime to 1.7.0.
  - @hot-updater/core@0.35.8
  - @hot-updater/plugin-core@0.35.8

## 0.35.7

### Patch Changes

- @hot-updater/core@0.35.7
- @hot-updater/plugin-core@0.35.7

## 0.35.6

### Patch Changes

- @hot-updater/core@0.35.6
- @hot-updater/plugin-core@0.35.6

## 0.35.5

### Patch Changes

- @hot-updater/core@0.35.5
- @hot-updater/plugin-core@0.35.5

## 0.35.4

### Patch Changes

- @hot-updater/core@0.35.4
- @hot-updater/plugin-core@0.35.4

## 0.35.3

### Patch Changes

- @hot-updater/core@0.35.3
- @hot-updater/plugin-core@0.35.3

## 0.35.2

### Patch Changes

- @hot-updater/core@0.35.2
- @hot-updater/plugin-core@0.35.2

## 0.35.1

### Patch Changes

- @hot-updater/core@0.35.1
- @hot-updater/plugin-core@0.35.1

## 0.35.0

### Patch Changes

- @hot-updater/core@0.35.0
- @hot-updater/plugin-core@0.35.0

## 0.34.0

### Patch Changes

- Updated dependencies [088f6c1]
- Updated dependencies [7244b65]
  - @hot-updater/plugin-core@0.34.0
  - @hot-updater/core@0.34.0

## 0.33.2

### Patch Changes

- @hot-updater/core@0.33.2
- @hot-updater/plugin-core@0.33.2

## 0.33.1

### Patch Changes

- Updated dependencies [a5c4467]
  - @hot-updater/plugin-core@0.33.1
  - @hot-updater/core@0.33.1

## 0.33.0

### Patch Changes

- 070a86f: Fix copied bundle promotion to upload Brotli Hermes bundle assets expected by manifest-driven update checks.
- Updated dependencies [e914f56]
  - @hot-updater/plugin-core@0.33.0
  - @hot-updater/core@0.33.0

## 0.32.0

### Patch Changes

- 4e6d2ec: Use deterministic content-addressed storage keys for manifest assets, require storage plugins to implement object existence checks, skip uploads when the object already exists, limit deploy upload concurrency, stream hashing/compression work to reduce memory pressure, and report upload progress through 100%.
- Updated dependencies [4e6d2ec]
  - @hot-updater/plugin-core@0.32.0
  - @hot-updater/core@0.32.0

## 0.31.4

### Patch Changes

- @hot-updater/core@0.31.4
- @hot-updater/plugin-core@0.31.4

## 0.31.3

### Patch Changes

- @hot-updater/core@0.31.3
- @hot-updater/plugin-core@0.31.3

## 0.31.2

### Patch Changes

- @hot-updater/core@0.31.2
- @hot-updater/plugin-core@0.31.2

## 0.31.1

### Patch Changes

- @hot-updater/core@0.31.1
- @hot-updater/plugin-core@0.31.1

## 0.31.0

### Patch Changes

- Updated dependencies [5b0a0f5]
- Updated dependencies [5b0a0f5]
  - @hot-updater/core@0.31.0
  - @hot-updater/plugin-core@0.31.0

## 0.30.12

### Patch Changes

- @hot-updater/plugin-core@0.30.12

## 0.30.11

### Patch Changes

- @hot-updater/plugin-core@0.30.11

## 0.30.10

### Patch Changes

- @hot-updater/plugin-core@0.30.10

## 0.30.9

### Patch Changes

- @hot-updater/plugin-core@0.30.9

## 0.30.8

### Patch Changes

- 6019156: refactor(cli-tools): extract `promoteBundle` from `@hot-updater/console` so it can be reused by the CLI

  `promoteBundle` and `createCopiedBundleArchive` move from `@hot-updater/console`'s server-only `lib/server/promoteBundle.ts` into `@hot-updater/cli-tools`. The console's RPC handler now imports from `@hot-updater/cli-tools`. UUIDv7 helpers (`createUUIDv7`, `extractTimestampFromUUIDv7`, `createUUIDv7WithSameTimestamp`) move to `@hot-updater/plugin-core` since they are generic primitives, not console-specific.

  Pure refactor — no behavior change. Existing test coverage moves with the function. This unblocks an upcoming `hot-updater promote` CLI command that calls the same implementation as the console UI.

- Updated dependencies [6019156]
  - @hot-updater/plugin-core@0.30.8

## 0.30.7

### Patch Changes

- 03fd179: Run the `hot-updater` CLI from native ESM on Node 20 so TypeScript config
  files load through ESM import conditions.

  Require Node.js 20.19.0 or newer for the CLI package surface.

  Run the `hot-updater` CLI bin from the native ESM entrypoint and stop emitting
  a CommonJS build for the CLI entry.

  Bump the `hot-updater` CLI package's vulnerable `kysely` and
  `fast-xml-parser` dependency entries to patched versions without pnpm
  overrides.

  - @hot-updater/plugin-core@0.30.7

## 0.30.6

### Patch Changes

- @hot-updater/plugin-core@0.30.6

## 0.30.5

### Patch Changes

- @hot-updater/plugin-core@0.30.5

## 0.30.4

### Patch Changes

- @hot-updater/plugin-core@0.30.4

## 0.30.3

### Patch Changes

- @hot-updater/plugin-core@0.30.3

## 0.30.2

### Patch Changes

- @hot-updater/plugin-core@0.30.2

## 0.30.1

### Patch Changes

- @hot-updater/plugin-core@0.30.1

## 0.30.0

### Minor Changes

- 83c01c8: fix: keep target cohorts additive to rollout

### Patch Changes

- Updated dependencies [83c01c8]
  - @hot-updater/plugin-core@0.30.0

## 0.29.8

### Patch Changes

- @hot-updater/plugin-core@0.29.8

## 0.29.7

### Patch Changes

- @hot-updater/plugin-core@0.29.7

## 0.29.6

### Patch Changes

- 80cce61: feat(cli): merge init config on re-run
  - @hot-updater/plugin-core@0.29.6

## 0.29.5

### Patch Changes

- Updated dependencies [52208f4]
  - @hot-updater/plugin-core@0.29.5

## 0.29.4

### Patch Changes

- @hot-updater/plugin-core@0.29.4

## 0.29.3

### Patch Changes

- Updated dependencies [d1ffb83]
  - @hot-updater/plugin-core@0.29.3

## 0.29.2

### Patch Changes

- 2a1bc80: fix: node deps bundling
  - @hot-updater/plugin-core@0.29.2

## 0.29.1

### Patch Changes

- @hot-updater/core@0.29.1
- @hot-updater/plugin-core@0.29.1

## 0.29.0

### Minor Changes

- a935992: feat: Rollout feature with control from 1% to 100%

### Patch Changes

- d0fe908: fix(console): rebuild copied bundles with fresh uuidv7 ids
- Updated dependencies [a935992]
- Updated dependencies [d0fe908]
  - @hot-updater/plugin-core@0.29.0
  - @hot-updater/core@0.29.0

## 0.28.0

### Patch Changes

- @hot-updater/core@0.28.0
- @hot-updater/plugin-core@0.28.0

## 0.27.1

### Patch Changes

- @hot-updater/core@0.27.1
- @hot-updater/plugin-core@0.27.1

## 0.27.0

### Minor Changes

- 81f9437: feat(android): for safe reloading, Android reloads the process (#869)

### Patch Changes

- Updated dependencies [81f9437]
  - @hot-updater/core@0.27.0
  - @hot-updater/plugin-core@0.27.0

## 0.26.2

### Patch Changes

- @hot-updater/core@0.26.2
- @hot-updater/plugin-core@0.26.2

## 0.26.1

### Patch Changes

- @hot-updater/core@0.26.1
- @hot-updater/plugin-core@0.26.1

## 0.26.0

### Patch Changes

- @hot-updater/core@0.26.0
- @hot-updater/plugin-core@0.26.0

## 0.25.14

### Patch Changes

- @hot-updater/core@0.25.14
- @hot-updater/plugin-core@0.25.14

## 0.25.13

### Patch Changes

- @hot-updater/core@0.25.13
- @hot-updater/plugin-core@0.25.13

## 0.25.12

### Patch Changes

- @hot-updater/core@0.25.12
- @hot-updater/plugin-core@0.25.12

## 0.25.11

### Patch Changes

- @hot-updater/core@0.25.11
- @hot-updater/plugin-core@0.25.11

## 0.25.10

### Patch Changes

- 90f9610: Improve native build logging stream handling and make iOS child process
  termination on Ctrl+C more reliable.
- Updated dependencies [03c5adc]
  - @hot-updater/plugin-core@0.25.10
  - @hot-updater/core@0.25.10

## 0.25.9

### Patch Changes

- Updated dependencies [6b22072]
  - @hot-updater/plugin-core@0.25.9

## 0.25.8

### Patch Changes

- @hot-updater/plugin-core@0.25.8

## 0.25.7

### Patch Changes

- @hot-updater/plugin-core@0.25.7

## 0.25.6

### Patch Changes

- @hot-updater/plugin-core@0.25.6

## 0.25.5

### Patch Changes

- @hot-updater/plugin-core@0.25.5

## 0.25.4

### Patch Changes

- 8c83ff2: Add support for hot-updater.config.mjs
  - @hot-updater/plugin-core@0.25.4

## 0.25.3

### Patch Changes

- @hot-updater/plugin-core@0.25.3

## 0.25.2

### Patch Changes

- @hot-updater/plugin-core@0.25.2

## 0.25.1

### Patch Changes

- @hot-updater/plugin-core@0.25.1

## 0.25.0

### Patch Changes

- @hot-updater/plugin-core@0.25.0

## 0.24.7

### Patch Changes

- 294e324: fix: update babel plugin path in documentation and plugin files
- Updated dependencies [294e324]
  - @hot-updater/plugin-core@0.24.7

## 0.24.6

### Patch Changes

- 9d7b6af: feat(aws): sso template with fromSSO
  - @hot-updater/plugin-core@0.24.6

## 0.24.5

### Patch Changes

- @hot-updater/plugin-core@0.24.5

## 0.24.4

### Patch Changes

- Updated dependencies [7ed539f]
  - @hot-updater/plugin-core@0.24.4

## 0.24.3

### Patch Changes

- @hot-updater/plugin-core@0.24.3

## 0.24.2

### Patch Changes

- @hot-updater/plugin-core@0.24.2

## 0.24.1

### Patch Changes

- @hot-updater/plugin-core@0.24.1

## 0.24.0

### Patch Changes

- @hot-updater/plugin-core@0.24.0

## 0.23.1

### Patch Changes

- @hot-updater/plugin-core@0.23.1

## 0.23.0

### Patch Changes

- @hot-updater/plugin-core@0.23.0

## 0.22.2

### Patch Changes

- @hot-updater/plugin-core@0.22.2

## 0.22.1

### Patch Changes

- @hot-updater/plugin-core@0.22.1

## 0.22.0

### Patch Changes

- @hot-updater/plugin-core@0.22.0

## 0.21.15

### Patch Changes

- @hot-updater/plugin-core@0.21.15

## 0.21.14

### Patch Changes

- @hot-updater/plugin-core@0.21.14

## 0.21.13

### Patch Changes

- @hot-updater/plugin-core@0.21.13

## 0.21.12

### Patch Changes

- Updated dependencies [5c4b98e]
  - @hot-updater/plugin-core@0.21.12

## 0.21.11

### Patch Changes

- d6c3a65: chore(cli-tools): peerDeps
- e2b67d7: fix(cli-tools): esm only package bundle
- Updated dependencies [e2b67d7]
  - @hot-updater/plugin-core@0.21.11

## 0.21.10

### Patch Changes

- @hot-updater/plugin-core@0.21.10

## 0.21.9

### Patch Changes

- aa399a6: chore: deps picocolors
- Updated dependencies [aa399a6]
  - @hot-updater/plugin-core@0.21.9

## 0.21.8

### Patch Changes

- 3fe8c81: feat(plugin-core): reduced deps for edge-runtime
- Updated dependencies [3fe8c81]
  - @hot-updater/plugin-core@0.21.8
