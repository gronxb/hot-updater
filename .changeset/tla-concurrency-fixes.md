---
"@hot-updater/plugin-core": patch
"@hot-updater/plugin-remote-config": patch
"@hot-updater/react-native": patch
---

Fix concurrency and state-machine edge cases verified with TLA-ts model checking:

- **`@hot-updater/plugin-core`:**
  - Preserve commit-time root version checks for read-only transactions that perform rooted `findMany` range scans so concurrent writes trigger a rerun instead of returning torn snapshots.
  - Ensure `flush()` and `beforeRead()` follow up with a full compaction when overlapping a weaker non-forced, single-group, or earlier-snapshot compaction.
- **`@hot-updater/plugin-remote-config`:**
  - Partition in-flight fetches by device context so switching channel or cohort mid-fetch starts a fresh request instead of joining a stale context's request, and guard `fetched` / `lastFetchStatus` against out-of-order responses.
- **`@hot-updater/react-native`:**
  - Key `stageBundle` in-flight deduplication and session-installed guards by `(bundleId, channel, releaseId)`, guard `clearInflightUpdate` by promise identity, and prevent pre-reset installs from overwriting `resetChannel()` state.
  - Serialize per-partition Release Catalog cache updates with monotonic `(sequence, generation)` guards so late older responses never regress the persistent cache, and clear cached entries when the server returns `404` with `x-hot-updater-catalog: none`.
  - Prevent `startForegroundTimeout` from firing `onTimeout` more than once across background/foreground transitions.
