# React Native 0.89 example

A bare React Native 0.89 app on Hot Updater, from the community template. The
iOS app builds with Swift Package Manager, which `init` sets up by default from
React Native 0.89, not CocoaPods: `@hot-updater/react-native` is autolinked
through its own `Package.swift`. The iOS and Android Integration workflows
build this app, so the library keeps compiling against the newest React Native.

## iOS

```sh
pnpm install
pnpm --filter @hot-updater/react-native build
pnpm spm
pnpm ios
```

`pnpm spm` (`react-native spm update`) plays the role of `pod install`: it runs
codegen, downloads React Native's prebuilt XCFrameworks and writes the SwiftPM
packages under `ios/build/` (gitignored). Run it after cloning; later builds
pick up native dependency changes themselves. With `installPods: true`,
`hot-updater build:ios` runs it for you. In Xcode, open `ios/HotUpdaterExample.xcodeproj`.

The app shows the `MIN_BUNDLE_ID` this build shipped and the time it encodes.

## Deploy

Fill in `.env.hotupdater` (see `hot-updater.config.ts`), then:

```sh
pnpm hot-updater deploy -p ios
```
