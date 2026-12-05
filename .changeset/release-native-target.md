---
"@hot-updater/protocol": minor
"@hot-updater/plugin-core": minor
"@hot-updater/server": minor
"hot-updater": minor
"@hot-updater/nitro-ui": minor
---

A release can name the native target its bundle requires, and a device selects it only when its own native target is the same. A build adapter's `build` returns it as `nativeTarget`, an opaque ID of 1 to 128 ASCII letters, digits, `.`, `_`, `:` or `-`. Deploy records it in `manifest.json`, which bundle signing covers, and in the new nullable column `releases.native_target`, which the 1.2.0 migration adds. The release catalog carries it as each descriptor's optional `nativeTarget`, and a descriptor whose `nativeTarget` is present but malformed makes the catalog invalid. A device without a native target, or with another one, selects updates, rollbacks and forced updates as if the release weren't there. A promoted release keeps its source's native target. A republished stored bundle takes the native target of its bundle's releases.

`nitroUI()` now compiles every update as the app bytecode a Release build of the same sources runs on its static framework, with `nitro-ui bundle --static-framework-output`, and records that framework's ID, which the bundler's `staticFrameworkId` computes from the framework packages as the Release build does, so the first update after a store build patches from the embedded bundle. App edits keep the framework. A build whose framework differs, after a React or Nitro UI update, keeps its bundle until a new binary ships. The adapter passes the app’s bundler plugin configuration to the framework ID helper so the store build and deploy use the same inputs. With Nitro UI 0.3.0, use the SDK’s backports. Nitro UI releases that ship those Release APIs work directly. The earlier `nativeBuild.builtInTargetFile` and `build({ builtInTarget })` contract, and the `built_in_target` bundle metadata it recorded, are removed.
