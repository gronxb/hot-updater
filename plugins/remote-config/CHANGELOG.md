# @hot-updater/plugin-remote-config

## 1.3.0

### Patch Changes

- Updated dependencies [fd519a4]
  - @hot-updater/protocol@1.3.0

## 1.2.15

### Patch Changes

- @hot-updater/protocol@1.2.15

## 1.2.14

### Patch Changes

- @hot-updater/protocol@1.2.14

## 1.2.13

### Patch Changes

- @hot-updater/protocol@1.2.13

## 1.2.12

### Patch Changes

- Updated dependencies [e06e10f]
- Updated dependencies [aa0f330]
  - @hot-updater/protocol@1.2.12

## 1.2.11

### Patch Changes

- @hot-updater/protocol@1.2.11

## 1.2.10

### Patch Changes

- @hot-updater/protocol@1.2.10

## 1.2.9

### Patch Changes

- 65353a2: Fix concurrency and state-machine edge cases verified with TLA-ts model checking:
  - **`@hot-updater/plugin-core`:**
    - Preserve commit-time root version checks for read-only transactions that perform rooted `findMany` range scans so concurrent writes trigger a rerun instead of returning torn snapshots.
    - Ensure `flush()` and `beforeRead()` follow up with a full compaction when overlapping a weaker non-forced, single-group, or earlier-snapshot compaction.
  - **`@hot-updater/plugin-remote-config`:**
    - Partition in-flight fetches by device context so switching channel or cohort mid-fetch starts a fresh request instead of joining a stale context's request, and guard `fetched` / `lastFetchStatus` against out-of-order responses.
  - **`@hot-updater/react-native`:**
    - Key `stageBundle` in-flight deduplication and session-installed guards by `(bundleId, channel, releaseId)`, guard `clearInflightUpdate` by promise identity, and prevent pre-reset installs from overwriting `resetChannel()` state.
    - Serialize per-partition Release Catalog cache updates with monotonic `(sequence, generation)` guards so late older responses never regress the persistent cache, and clear cached entries when the server returns `404` with `x-hot-updater-catalog: none`.
    - Prevent `startForegroundTimeout` from firing `onTimeout` more than once across background/foreground transitions.

- @hot-updater/protocol@1.2.9

## 1.2.8

### Patch Changes

- @hot-updater/protocol@1.2.8

## 1.2.7

### Patch Changes

- @hot-updater/protocol@1.2.7

## 1.2.6

### Patch Changes

- Updated dependencies [86117c0]
  - @hot-updater/protocol@1.2.6

## 1.2.5

### Patch Changes

- Updated dependencies [3d1a0e9]
- Updated dependencies [9f32ff0]
  - @hot-updater/protocol@1.2.5

## 1.2.4

### Patch Changes

- @hot-updater/protocol@1.2.4

## 1.2.3

### Patch Changes

- @hot-updater/protocol@1.2.3

## 1.2.2

### Patch Changes

- 1a83853: On Cloudflare Workers, a client that disconnects mid-request no longer makes later requests in the same isolate fail with 500 or 503. When a shared Release Catalog read, schema check, Remote Config read, Drizzle first use, or aggregate batching check or compaction fails for a request that was waiting on it, that request now runs it once more instead of returning the error.
- @hot-updater/protocol@1.2.2

## 1.2.1

### Patch Changes

- @hot-updater/protocol@1.2.1

## 1.2.0

### Patch Changes

- 819ef19: Let mobile framework SDKs and build adapters describe how to configure the app, check its native loader, compute fingerprints and prepare native builds. The CLI uses these capabilities for custom adapters and keeps compatibility with previously published adapters and recorded fingerprints.

  New adapters can declare the executable entry in their OTA manifest and native artifact. Patch generation, server delivery and native loading use that entry. Older manifests retain their original file-selection behavior.

  Insights names its framework-independent client entry. Existing SDK imports continue to work. Client plugin authors can import their test harness from `@hot-updater/test-utils/client`; the existing `/react-native` entry remains available.

- Updated dependencies [819ef19]
- Updated dependencies [657a6a0]
- Updated dependencies [ba720fd]
- Updated dependencies [13cb1ee]
- Updated dependencies [ad99046]
- Updated dependencies [7709b2b]
- Updated dependencies [b03f1be]
- Updated dependencies [d4341b4]
- Updated dependencies [a823198]
- Updated dependencies [ed37acf]
- Updated dependencies [b70e4ef]
- Updated dependencies [c01ee70]
- Updated dependencies [e833260]
- Updated dependencies [97f063d]
- Updated dependencies [20006f2]
- Updated dependencies [f424a4e]
- Updated dependencies [3d95e55]
- Updated dependencies [211e584]
- Updated dependencies [8e77373]
  - @hot-updater/protocol@1.2.0

## 1.2.0-rc.65

### Patch Changes

- Updated dependencies [13cb1ee]
  - @hot-updater/protocol@1.2.0-rc.65

## 1.2.0-rc.64

### Patch Changes

- Updated dependencies [b70e4ef]
  - @hot-updater/protocol@1.2.0-rc.64

## 1.2.0-rc.63

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.63

## 1.2.0-rc.62

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.62

## 1.2.0-rc.61

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.61

## 1.2.0-rc.60

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.60

## 1.2.0-rc.59

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.59

## 1.2.0-rc.58

### Patch Changes

- Updated dependencies [7709b2b]
- Updated dependencies [8e77373]
  - @hot-updater/protocol@1.2.0-rc.58

## 1.2.0-rc.57

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.57

## 1.2.0-rc.56

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.56

## 1.2.0-rc.55

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.55

## 1.2.0-rc.54

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.54

## 1.2.0-rc.53

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.53

## 1.2.0-rc.52

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.52

## 1.2.0-rc.51

### Patch Changes

- Updated dependencies [c01ee70]
- Updated dependencies [e833260]
  - @hot-updater/protocol@1.2.0-rc.51

## 1.2.0-rc.50

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.50

## 1.2.0-rc.49

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.49

## 1.2.0-rc.48

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.48

## 1.2.0-rc.47

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.47

## 1.2.0-rc.46

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.46

## 1.2.0-rc.45

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.45

## 1.2.0-rc.44

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.44

## 1.2.0-rc.43

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.43

## 1.2.0-rc.42

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.42

## 1.2.0-rc.41

### Patch Changes

- Updated dependencies [97f063d]
  - @hot-updater/protocol@1.2.0-rc.41

## 1.2.0-rc.40

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.40

## 1.2.0-rc.39

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.39

## 1.2.0-rc.38

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.38

## 1.2.0-rc.37

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.37

## 1.2.0-rc.36

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.36

## 1.2.0-rc.35

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.35

## 1.2.0-rc.34

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.34

## 1.2.0-rc.33

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.33

## 1.2.0-rc.32

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.32

## 1.2.0-rc.31

### Patch Changes

- Updated dependencies [d4341b4]
  - @hot-updater/protocol@1.2.0-rc.31

## 1.2.0-rc.30

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.30

## 1.2.0-rc.29

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.29

## 1.2.0-rc.28

### Patch Changes

- Updated dependencies [b03f1be]
  - @hot-updater/protocol@1.2.0-rc.28

## 1.2.0-rc.27

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.27

## 1.2.0-rc.26

### Patch Changes

- Updated dependencies [f424a4e]
  - @hot-updater/protocol@1.2.0-rc.26

## 1.2.0-rc.25

### Patch Changes

- Updated dependencies [211e584]
  - @hot-updater/protocol@1.2.0-rc.25

## 1.2.0-rc.24

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.24

## 1.2.0-rc.23

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.23

## 1.2.0-rc.22

### Patch Changes

- Updated dependencies [a823198]
  - @hot-updater/protocol@1.2.0-rc.22

## 1.2.0-rc.21

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.21

## 1.2.0-rc.20

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.20

## 1.2.0-rc.19

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.19

## 1.2.0-rc.18

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.18

## 1.2.0-rc.17

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.17

## 1.2.0-rc.16

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.16

## 1.2.0-rc.15

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.15

## 1.2.0-rc.14

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.14

## 1.2.0-rc.13

### Patch Changes

- Updated dependencies [ad99046]
- Updated dependencies [20006f2]
- Updated dependencies [3d95e55]
  - @hot-updater/protocol@1.2.0-rc.13

## 1.2.0-rc.12

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.12

## 1.2.0-rc.11

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.11

## 1.2.0-rc.10

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.10

## 1.2.0-rc.9

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.9

## 1.2.0-rc.8

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.8

## 1.2.0-rc.7

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.7

## 1.2.0-rc.6

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.6

## 1.2.0-rc.5

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.5

## 1.2.0-rc.4

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.4

## 1.2.0-rc.3

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.3

## 1.2.0-rc.2

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.2

## 1.2.0-rc.1

### Patch Changes

- @hot-updater/protocol@1.2.0-rc.1

## 1.2.0-rc.0

### Patch Changes

- Updated dependencies [8c675a2]
- Updated dependencies [28dfe97]
- Updated dependencies [84b21f0]
- Updated dependencies [0050ff3]
- Updated dependencies [1ad0ebe]
- Updated dependencies [89cd5ce]
- Updated dependencies [79c81f6]
- Updated dependencies [4d8e0d2]
- Updated dependencies [ed37acf]
- Updated dependencies [4e4ddfb]
- Updated dependencies [f017e61]
- Updated dependencies [5e7a045]
  - @hot-updater/plugin-core@1.2.0-rc.0
  - @hot-updater/protocol@1.2.0-rc.0

## 1.1.22

### Patch Changes

- @hot-updater/protocol@1.1.22

## 1.1.21

### Patch Changes

- @hot-updater/protocol@1.1.21

## 1.1.20

### Patch Changes

- @hot-updater/protocol@1.1.20

## 1.1.19

### Patch Changes

- @hot-updater/protocol@1.1.19

## 1.1.18

### Patch Changes

- @hot-updater/protocol@1.1.18

## 1.1.17

### Patch Changes

- @hot-updater/protocol@1.1.17

## 1.1.16

### Patch Changes

- @hot-updater/protocol@1.1.16

## 1.1.15

### Patch Changes

- @hot-updater/protocol@1.1.15

## 1.1.14

### Patch Changes

- @hot-updater/protocol@1.1.14

## 1.1.13

### Patch Changes

- @hot-updater/protocol@1.1.13

## 1.1.12

### Patch Changes

- @hot-updater/protocol@1.1.12

## 1.1.11

### Patch Changes

- @hot-updater/protocol@1.1.11

## 1.1.10

### Patch Changes

- @hot-updater/protocol@1.1.10

## 1.1.9

### Patch Changes

- @hot-updater/protocol@1.1.9

## 1.1.8

### Patch Changes

- @hot-updater/protocol@1.1.8

## 1.1.7

### Patch Changes

- @hot-updater/protocol@1.1.7

## 1.1.6

### Patch Changes

- @hot-updater/protocol@1.1.6

## 1.1.5

### Patch Changes

- @hot-updater/protocol@1.1.5

## 1.1.4

### Patch Changes

- @hot-updater/protocol@1.1.4

## 1.1.3

### Patch Changes

- @hot-updater/protocol@1.1.3

## 1.1.2

### Patch Changes

- @hot-updater/protocol@1.1.2

## 1.1.1

### Patch Changes

- @hot-updater/protocol@1.1.1

## 1.1.0

### Patch Changes

- Updated dependencies [99d0356]
  - @hot-updater/protocol@1.1.0

## 1.0.8

### Patch Changes

- @hot-updater/protocol@1.0.8

## 1.0.7

### Patch Changes

- @hot-updater/protocol@1.0.7

## 1.0.6

### Patch Changes

- Updated dependencies [5702bf5]
  - @hot-updater/protocol@1.0.6

## 1.0.5

### Patch Changes

- @hot-updater/protocol@1.0.5

## 1.0.4

### Patch Changes

- @hot-updater/protocol@1.0.4

## 1.0.3

### Patch Changes

- @hot-updater/protocol@1.0.3

## 1.0.2

### Patch Changes

- @hot-updater/protocol@1.0.2

## 1.0.1

### Patch Changes

- Updated dependencies [4e7c9c9]
  - @hot-updater/protocol@1.0.1

## 1.0.0

### Major Changes

- adb0e40: Hot Updater 1.0, the first stable release of v1. Deploys create Releases that the server compiles into one cacheable Release Catalog per app scope, and `createHotUpdater` runs a storage adapter, a database adapter, and plugins such as Insights, Remote Config, and client API keys. v1 runs on new infrastructure and needs a new native app build: follow the [upgrade guide](https://hot-updater.dev/docs/guides/upgrade-to-v1) and [BREAKING_CHANGES.md](https://github.com/gronxb/hot-updater/blob/main/BREAKING_CHANGES.md) to move from v0.

### Patch Changes

- Updated dependencies [adb0e40]
  - @hot-updater/protocol@1.0.0

## 1.0.0-rc.47

### Patch Changes

- Updated dependencies [ccf3e2f]
- Updated dependencies [ccf3e2f]
  - @hot-updater/protocol@1.0.0-rc.47

## 1.0.0-rc.46

### Patch Changes

- Updated dependencies [47638d6]
  - @hot-updater/protocol@1.0.0-rc.46

## 1.0.0-rc.45

### Patch Changes

- @hot-updater/protocol@1.0.0-rc.45

## 1.0.0-rc.44

### Patch Changes

- @hot-updater/protocol@1.0.0-rc.44

## 1.0.0-rc.43

### Patch Changes

- @hot-updater/protocol@1.0.0-rc.43

## 1.0.0-rc.42

### Minor Changes

- 72fd2de: The CLI manages Remote Config and reads Insights, as the Console does, on the server `hot-updater api-key` finds: `database` and `plugins` in `hot-updater.config.ts`, the server's admin routes through `standaloneRepository`, or the server file passed last.
  - **`hot-updater remote-config`:** `show` (`--version-number` for a published version), `versions`, `publish <file>`, `rollback <version>`, and `preview`. `publish` takes a template or what `show --json` printed, validates it, lists what it adds, changes, and removes, and asks first (`-y` to skip, `--dry-run` to stop before it). It publishes after the version the file was read at, or `--expected-version`, so a newer publish is never replaced, and the active template publishes nothing. `preview` evaluates the active template, a version, or a `--file` for a device's platform, channel, app version, cohort, fingerprint, and time.
  - **`hot-updater insights`:** `overview`, `failures`, `events`, and `installations`, with the Console's words: a bundle's Downloaded, Launched, and Crashed reports, update failure rates and their stages and reasons, reports by outcome or installation, and installations by install or user ID. `--bundle` takes the ID shown in the Console and reads the bundle's platform and channel; `--window` is `24h`, `7d`, or `30d`.
  - **Plugins:** `createRemoteConfigAdminApi(fetchAdmin)` is Remote Config over a server's admin routes, answering as `RemoteConfigApi` does, and `createInsightsAdminReads(fetchAdmin)` and `createInsightsReads(api)` are the Insights reads over the admin routes or the plugin's API. The Console and the CLI share them.

### Patch Changes

- @hot-updater/protocol@1.0.0-rc.42

## 1.0.0-rc.41

### Minor Changes

- 545f059: `HotUpdater.init` returns the app's HotUpdater instance: every HotUpdater method, including `wrap`, and each client plugin's API under the plugin's id, typed from `plugins`.
  - **Client plugin contract:** `setup(context)` returns `{ hooks, api }`, either of them, or nothing. `api` is what the app calls, as `hotUpdater.<id>`; a plugin id cannot be the name of an instance member, such as `reload` or `wrap`. A `setup` that returns hooks at the top level, as before, is reported through `onError` and gets no hooks. `ClientPluginApi`, `ClientPluginApis`, and `HotUpdaterClientSetup` type it; `HotUpdaterInstance` and `HotUpdaterCore` type the instance.
  - **Insights:** `setUser` moves from the plugin object to `hotUpdater.insights.setUser`. `insights()` keeps its context, device state, and delivery queue per `setup`, so one plugin object set up by two instances reports through each instance's own server. The launch report waits for native launch verification, so a user set right after `init` is on the first report.
  - **Remote Config:** the reads, `fetch`, `activate`, and `subscribe` are on `hotUpdater.remoteConfig`; the plugin object has only `id` and `setup`.
  - **Tests:** `setupClientPlugin` returns the plugin's `api`, and `setupClientPlugins` the plugins' `apis` by id.

- 545f059: Add Remote Config: change values the app reads without a new build or bundle.
  - **Server:** `remoteConfig()` from `@hot-updater/server/plugins/remote-config` stores templates of parameters (String, Number, Boolean, or JSON, each with a default value or the app's in-app default) and conditions on platform, channel, app version range, cohort, a percentage of installs over the numeric cohorts, fingerprint, and a date and time range on the server's clock. Conditions are ordered: the first one that matches and that a parameter has a value for decides it. Every publish is a version; `hotUpdater.api.remoteConfig` publishes against the version an edit started from (`conflict` otherwise), rolls back by publishing a copy, lists versions, and resolves what a device gets. Devices fetch `GET /remote-config` on the client handler, which answers only their values, cacheable for five seconds with an `ETag`, from one keyed read of the active template that each server reuses for five seconds. Admin routes manage templates for the Console. Templates are at most 60,000 characters of JSON. `hot-updater db migrate` creates its `remote_config_active` and `remote_config_versions` tables.
  - **App:** `remoteConfig({ defaults, minimumFetchIntervalMs })` from `@hot-updater/react-native` goes in `HotUpdater.init`'s `plugins`, fetches on its `baseURL`, headers, and timeout, and is `hotUpdater.remoteConfig` on the instance `init` returns, typed by its `defaults`. `getValue`, `getString`, `getNumber`, `getBoolean`, and `getAll` read synchronously: the active remote value, else the in-app default, else `null`, with `remote` and `default` sources. `false`, `0`, and `""` are values; a key `defaults` declares is typed non-null and any other key `T | null`; `fetch`, `activate`, and `fetchAndActivate` move new values in, with a 12-hour minimum fetch interval, which a failed fetch does not start, and which `fetch({ force: true })` and a change of channel, app version, cohort, or fingerprint skip; `lastFetchStatus` and `fetchedAtMs` report the last fetch. Activated values persist on the device and load before `init` returns, and `subscribe` reports activations.
  - **Console:** a Remote Config page edits a draft's parameters and conditions, previews what a device gets, publishes it with a summary of changes, and lists versions to view and roll back, over the database or a self-hosted server's admin API.
  - **Managed servers:** the AWS, Cloudflare, Firebase, and Supabase servers run `remoteConfig()` beside `insights()` and `apiKeys()`, and their initialization schema creates its tables.
  - **`standaloneRepository`:** `fetchAdmin(path, init?)` sends any method, body, and headers to the server's admin handler, after the repository's headers.

### Patch Changes

- Updated dependencies [545f059]
- Updated dependencies [545f059]
  - @hot-updater/protocol@1.0.0-rc.41
