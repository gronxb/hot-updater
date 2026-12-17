---
"@hot-updater/protocol": patch
"@hot-updater/native-core": patch
"@hot-updater/react-native": patch
"@hot-updater/test-utils": patch
---

Harden release selection, update check, and crash rollback idempotency across TypeScript, Android, and iOS:

- Avoid forced rollback-then-update ping-pong when a bare bundle's `bundleId` is shared with a newer cohort-ineligible Release.
- Clear a disabled or cohort-ineligible staged Release when the app is still running the built-in bundle instead of leaving it staged for the next launch.
- Reject explicit switches to an empty target scope with `EMPTY_TARGET_SCOPE` even when the active receipt is unauthenticated.
- Ignore pre-transition `selectionContextHash` in receipt equality checks so repeated update checks after `INSTALL`, `ADOPT_RELEASE`, or `USE_BUILTIN` settle in one hop.
- Clear `stagingSelection` on crash rollback to the built-in bundle and ignore empty channel strings in Standalone clients.
