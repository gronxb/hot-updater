# Nitro UI cold-launch test

This test drives a Nitro UI 0.2.1 Release app on a dedicated iOS simulator or Android emulator. It authenticates a JS update check, switches to a preview channel, loads the OTA on the next cold launch, then resets the channel and returns to the embedded app. Its local server uses the real catalog and artifact handlers, an in-memory database and in-memory object storage.

## Prepare the app and server

From a built Hot Updater checkout, with the repository's Node.js and pnpm versions, Bun and the native toolchain installed:

```sh
export HU_REPO="$(git rev-parse --show-toplevel)"
export QA_RUN="$(mktemp -d)"
export HOT_UPDATER_HOME="$QA_RUN/cli-home"
export NITRO_QA_ADMIN_TOKEN="$(bun -p 'require("node:crypto").randomBytes(32).toString("hex")')"
export NITRO_QA_CLIENT_KEY="$(bun -p 'require("node:crypto").randomBytes(32).toString("base64url")')"
export NITRO_QA_PORT=49628
cd "$QA_RUN"
bunx create-nitro-ui@0.2.1 NitroHotUpdateQA
cd NitroHotUpdateQA
node "$HU_REPO/e2e/nitro-ui/install-checkout.mjs"
cp "$HU_REPO"/e2e/nitro-ui/fixtures/{server.mjs,hot-updater.config.ts} .
cp "$HU_REPO/e2e/nitro-ui/fixtures/App.tsx" src/App.tsx
bun server.mjs &
QA_SERVER_PID=$!
```

The installer packs the current SDK and native core, applies the versioned loader patch and links the checkout's built CLI and server packages into the temporary app. The server binds to `127.0.0.1` and authorizes admin and storage writes with the admin token. Its client routes accept the registered `x-api-key`. Stopping the server discards the releases and uploaded bytes. Keep this shell for the rest of the test.

## Build the embedded release

Follow [Connect the native host](../../docs/content/docs/(latest)/get-started/nitro-ui.mdx#connect-the-native-host) in the generated app. Use `http://127.0.0.1:49628` as its base URL (substitute your chosen port), `nitro-qa` as its native default channel and `NITRO_QA_CLIENT_KEY` as its client credential. Only the client key belongs in the binary. Leave `nitro-qa` empty. Use the fixture unchanged so the embedded app displays `Edit src/App.tsx to get started.`.

**iOS.** Add the Info.plist build setting from the guide for the bundle ID. Also add a string key `NITRO_QA_CLIENT_KEY` with value `$(NITRO_QA_CLIENT_KEY)` and read that key in the app delegate's `requestHeaders`. Export `NITRO_DEVICE` as the simulator UDID, then build from the app directory:

```sh
export NITRO_PLATFORM=ios
xcodebuild -project ios/NitroUI.xcodeproj -scheme NitroUI -configuration Release \
  -destination "platform=iOS Simulator,id=$NITRO_DEVICE" -derivedDataPath "$QA_RUN/ios-build" \
  HOT_UPDATER_MIN_BUNDLE_ID="$(bun -p 'Bun.randomUUIDv7()')" \
  NITRO_QA_CLIENT_KEY="$NITRO_QA_CLIENT_KEY" build >"$QA_RUN/ios-build.log" 2>&1
export NITRO_APP_PATH="$QA_RUN/ios-build/Build/Products/Release-iphonesimulator/NitroUI.app"
```

**Android.** In the QA app manifest, allow loopback HTTP with `android:usesCleartextTraffic="true"` on the application. In the app module's `android { ... }` block, supply the client key as a QA-only BuildConfig field:

```kotlin
buildFeatures { buildConfig = true }
defaultConfig {
    val qaKey = providers.environmentVariable("NITRO_QA_CLIENT_KEY").get()
    buildConfigField("String", "NITRO_QA_CLIENT_KEY", "\"$qaKey\"")
}
```

Use `BuildConfig.NITRO_QA_CLIENT_KEY` in the activity's `requestHeaders`. Export `NITRO_DEVICE` as the emulator serial and build for its ABI:

```sh
export NITRO_PLATFORM=android
adb -s "$NITRO_DEVICE" reverse "tcp:$NITRO_QA_PORT" "tcp:$NITRO_QA_PORT"
(cd android && ./gradlew :app:assembleRelease "-PnitroUIAbis=$(adb -s "$NITRO_DEVICE" shell getprop ro.product.cpu.abi | tr -d '\r')")
export NITRO_APP_PATH="$PWD/android/app/build/outputs/apk/release/app-release.apk"
```

## Deploy and assert

In `src/App.tsx`, replace **only** the `screenText` literal with `Installed from Hot Updater OTA.`. Keep the original binary. From the app directory, deploy with the checkout's CLI:

```sh
node "$HU_REPO/packages/hot-updater/dist/index.mjs" deploy \
  -p "$NITRO_PLATFORM" -c nitro-qa-preview -t 1.0.0 -m "Nitro UI cold-launch QA"
```

Export the printed release ID as `NITRO_RELEASE_ID`. Then run:

```sh
(cd "$HU_REPO" && pnpm exec e2e run --config e2e/nitro-ui/e2e.config.ts)
kill "$QA_SERVER_PID"
```

The test reinstalls only `com.example.nitrohotupdateqa`. The fixture's **Check preview** action displays `JS staged <release ID>` after `updateBundle()` succeeds. The next process displays the OTA text. **Check for updates** verifies the steady-state selection, including a recheck if the updated process first adopts its running release's receipt. After **Reset channel**, the native loader should cold-start the embedded app and its default channel should have no update. The report is under `.e2e/<platform>` beside this file.
