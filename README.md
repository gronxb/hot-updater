# Hot Updater

Self-hosted over-the-air (OTA) updates for mobile frameworks. Build and sign iOS and Android apps for the stores, then deliver compatible JavaScript and asset updates to those installed apps.

[![npm](https://img.shields.io/npm/v/hot-updater)](https://www.npmjs.com/package/hot-updater)
[![pkg.pr.new](https://pkg.pr.new/badge/gronxb/hot-updater)](https://pkg.pr.new/~/gronxb/hot-updater)
[![Vercel OSS Program](https://vercel.com/oss/program-badge-2026.svg)](https://vercel.com/oss)

![Hot Updater](./docs/public/og.png)

## Supported frameworks

Start with the app you already build. Each guide takes you from installing its SDK to applying an update and rolling it back on the same Release binary.

| Framework | Install | Verify on a device | SDK reference |
| --- | --- | --- | --- |
| React Native (React Native CLI, Expo, Rock) | [Set up React Native](https://hot-updater.dev/docs/get-started/installation) | [First React Native OTA](https://hot-updater.dev/docs/get-started/test-ota) | [React Native SDK](https://hot-updater.dev/docs/react-native-api) |
| Nitro UI | [Set up Nitro UI](https://hot-updater.dev/docs/get-started/nitro/installation) | [First Nitro UI OTA](https://hot-updater.dev/docs/get-started/nitro/test-ota) | [Nitro UI SDK](https://hot-updater.dev/docs/nitro-ui-api) |

Working examples are in [examples/v0.85.0](./examples/v0.85.0) and [examples/nitro-ui](./examples/nitro-ui).

## Ship a native build to the stores

Configure a [release scheme](https://hot-updater.dev/docs/guides/native-build) and [signing credentials](https://hot-updater.dev/docs/native-builds/credentials) for each platform. With a scheme named `release`, run the command for your store from the app directory.

| Platform | Build and upload | Release path |
| --- | --- | --- |
| iOS | `npx hot-updater native-build ios --scheme release --submit testflight` | Test the signed IPA in [TestFlight](https://hot-updater.dev/docs/native-builds/testflight). For a public App Store release, select the processed build in App Store Connect and submit it for App Review. |
| Android | `npx hot-updater native-build android --scheme release --submit play-internal` | Test the signed app bundle on Google Play’s internal track. The CLI also supports closed testing, open testing, and [production rollout](https://hot-updater.dev/docs/native-builds/google-play). |

To automate this from a release branch, use the [release GitHub Action](https://hot-updater.dev/docs/guides/release-from-ci). For each platform and channel, it deploys an OTA when a compatible store build is on record. Otherwise it builds, signs, and uploads to TestFlight or Google Play internal testing.

## How updates work

1. The CLI uses your framework’s build adapter to turn an app change into a bundle and uploads it to your storage.
2. You publish a release for a platform, channel and compatibility target. Give incompatible apps separate channels when they share a server.
3. The app’s SDK checks for a compatible release and stages the download. The installed app loads it on the next launch or an explicit reload.

The CLI, server and Console are shared across supported frameworks. Each framework integration supplies its SDK, native loader and build tooling. See [how updates work](https://hot-updater.dev/docs/concepts/how-it-works) for the full lifecycle.

![Hot Updater demo](./demo.gif)

## Documentation

- [Choose infrastructure](https://hot-updater.dev/docs/get-started/choose-provider) and configure a provider for your app.
- [Deploy a release](https://hot-updater.dev/docs/guides/deploy), [roll it out to a cohort](https://hot-updater.dev/docs/guides/rollout-cohorts), and [manage releases in the Console](https://hot-updater.dev/docs/guides/console).
- [Sign bundles](https://hot-updater.dev/docs/guides/bundle-signing) and learn how [automatic crash rollback](https://hot-updater.dev/docs/concepts/automatic-rollback) restores a working bundle.

## Adapters and plugins

Choose the build adapter for your project: [React Native CLI](https://hot-updater.dev/docs/build-adapters/bare), [Expo (React Native)](https://hot-updater.dev/docs/build-adapters/expo), [Nitro UI](https://hot-updater.dev/docs/build-adapters/nitro-ui), or [Rock (React Native)](https://hot-updater.dev/docs/build-adapters/rock).

Storage and database adapters are independent of the framework. Follow the setup guide for your provider:
[Cloudflare](https://hot-updater.dev/docs/managed/cloudflare), [Supabase](https://hot-updater.dev/docs/managed/supabase), [AWS](https://hot-updater.dev/docs/managed/aws), [Firebase](https://hot-updater.dev/docs/managed/firebase), [Vercel](https://hot-updater.dev/docs/managed/vercel), or [Azure](https://hot-updater.dev/docs/managed/azure).
[Server and client plugins](https://hot-updater.dev/docs/concepts/plugin-system) add features such as Insights, Remote Config, and API keys.

## Bundle diffing

The native runtime can reuse unchanged files and download a BSDiff patch for a changed Hermes bundle. It compares the downloads it needs with the available archive and can fall back to a full download. See [bundle diffing](https://hot-updater.dev/docs/guides/bundle-diffing) for patch eligibility and fallback rules.

## AI skills

Install the [Hot Updater skill](https://github.com/hot-updater/skills/blob/main/skills/hot-updater/SKILL.md) to set up infrastructure, deploy an update, or upgrade an existing server with your coding agent.

```sh
npx skills add hot-updater/skills
```

```text
$hot-updater Set up infrastructure for this project.
```

The agent inspects the project, configures the provider, and verifies the result. See the [AI agent guide](https://hot-updater.dev/docs/guides/ai-agents) for setup and upgrade workflows.

## End-to-end tests

Contributors can run `pnpm -w e2e -- --platform ios` or the Android equivalent
with a local simulator or emulator. The command prepares local PGlite and S3
services and runs the same OTA scenarios used by the E2E bot, without cloud
accounts. See the [E2E guide](./e2e/README.md) for toolchain prerequisites,
device selection, and cleanup.

## License

Hot Updater is released under the [MIT License](./LICENSE), with one addition for the server and the Console. `@hot-updater/server` and `@hot-updater/console` use the MIT License with a hosted service attribution condition ([server](./packages/server/LICENSE), [Console](./packages/console/LICENSE)). If you offer either of them, or a service built on them, as a hosted service that other people use to update their own apps, you must show "Powered by hot-updater" with a link where that service's users can see it. The Console's sidebar already shows it. Running them for your own apps, or for apps you build for clients, needs no notice.

The "hot-updater" name and logo are covered by the [trademark policy](./TRADEMARK.md).
