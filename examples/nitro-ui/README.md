# Nitro UI OTA example

The Nitro UI 0.2.1 iOS and Android hosts register a Hot Updater client before starting JavaScript. The app checks an empty default channel, stages a preview release, displays it after a cold launch and can switch back to its embedded bundle.

From a built Hot Updater checkout with Bun, Xcode or the Android toolchain, run the scenario on a dedicated simulator or emulator:

```sh
pnpm -w e2e -- --target nitro-ui --platform ios --device <simulator-UDID>
pnpm -w e2e -- --target nitro-ui --platform android --device <emulator-serial>
```

The runner starts an authenticated loopback server and supplies its port and client key when launching the app. Android uses R8 and the local debug signing identity for the installable Release APK. See [the cold-launch test](../../e2e/nitro-ui/README.md).

To inspect or typecheck the example on its own, run these commands from this directory after building the repository:

```sh
node ../../e2e/nitro-ui/install-checkout.mjs
bun run typecheck
```

The installer packs this checkout's SDK and native core, applies the Nitro UI 0.2.1 loader patch, then runs Nitro code generation. For a manual Xcode build, pass a new UUIDv7 as the `HOT_UPDATER_MIN_BUNDLE_ID` build setting. See the [Nitro UI integration guide](<../../docs/content/docs/(latest)/get-started/nitro-ui.mdx>).
