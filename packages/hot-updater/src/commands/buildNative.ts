import path from "path";

import {
  PLAY_TRACKS,
  buildAndroid,
  type EnrichedNativeBuildAndroidScheme,
  findPlayInternalRelease,
  assertPlaySigned,
  PlayVersionCodeUsedError,
  readBuiltApp,
  readBuiltPackageName,
  playTestingUrl,
  readBuiltVersionCode,
  readPlayHighestVersionCode,
  resolvePlayUploadServiceAccount,
  uploadToPlay,
} from "@hot-updater/android-helper";
import {
  assertBuildIsInternalOnly,
  assertIpaIsInternalOnly,
  assertTestFlightExportOptions,
  buildIos,
  distributeTestFlightBuild,
  type EnrichedNativeBuildIosScheme,
  exportsForRegisteredDevices,
  findInternalBetaGroup,
  findTestFlightBuild,
  installPodsIfNeeded,
  isVersionTrainClosed,
  prepareSandboxArchive,
  type SandboxArchivePlan,
  TestFlightBuildExistsError,
  type TestFlightBuildStatus,
  resolveTestFlightUploadKey,
  uploadToTestFlight,
} from "@hot-updater/apple-helper";
import {
  createMinBundleId,
  type CredentialRequest,
  type CredentialResolver,
  type Credentials,
  getConfiguredSecrets,
  getCwd,
  BuildFailedError,
  CredentialUnavailableError,
  createStep,
  failActiveStep,
  loadConfig,
  p,
  parseSecretReference,
  withCredentialResolver,
  withStep,
} from "@hot-updater/cli-tools";
import type {
  BuildAdapter,
  NativeBuildOptions,
  NativeBuildRow,
  NativeBuildSubmissionDestination,
  Platform,
  SecretsAdapter,
} from "@hot-updater/plugin-core";
import { assertCanonicalChannelName, NIL_UUID } from "@hot-updater/protocol";
import { ExecaError } from "execa";

import {
  type BuiltNativeBuild,
  createNativeBuild,
  type NativeBuildResult,
  type NativeBuildTarget,
} from "@/utils/native/createNativeBuild";
import {
  type NativeBuildSchemeOptions,
  prepareNativeBuild,
} from "@/utils/native/prepareNativeBuild";
import {
  isNativeBuildConflict,
  issueMinBundleId,
  NativeBuildUnreachableError,
  preflightNativeBuildRegistration,
  registerNativeBuild,
} from "@/utils/native/registerNativeBuild";
import { printBanner } from "@/utils/printBanner";

import {
  resolveAppRuntime,
  declaredAppDependencies,
} from "../utils/appRuntime";
import { ARTIFACT_PATH_WIDTH, ui } from "../utils/cli-ui";
import { loadServer } from "../utils/loadServer";
import { ensureAscApiKey } from "../utils/native/ascApiKey";
import { CredentialSetupRefusedError } from "../utils/native/issuedCredential";
import type { NativeBuildCacheHit } from "../utils/native/nativeBuildCache";
import { resolveNativeBuildScope } from "../utils/native/nativeBuildScope";
import {
  recordNativeBuildSubmission,
  storeVersionLabel,
} from "../utils/native/nativeBuildSubmission";
import {
  formatNativeBuildSummary,
  readArtifactSize,
} from "../utils/native/nativeBuildSummary";
import {
  checkGooglePlay,
  formatGooglePlayReadiness,
} from "../utils/native/playServiceAccount";
import {
  type IosDeviceRegistryStep,
  missingIpaDevices,
  registerApprovedDevices,
  resolveSchemeAscApiKey,
} from "../utils/native/registerApprovedDevices";
import {
  readIpaDevices,
  readIpaExpiry,
  reportIpaDevices,
} from "../utils/native/reportIpaDevices";
import {
  type NativeBuildCache,
  rememberTrackedBuild,
  reuseNativeBuild,
} from "../utils/native/reuseNativeBuild";
import {
  assertBuiltArtifact,
  assertSandboxBuildAllowed,
  readBuiltArtifact,
} from "../utils/native/sandbox";
import {
  resolvesAscApiKey,
  signsWithKeystore,
} from "../utils/native/signingCredentials";
import {
  isStoreBuildReusable,
  playPackageName,
  readUploadedTestFlightStatus,
  type StoreStatus,
  testFlightUploadNotice,
  uploadedTestFlightStatus,
} from "../utils/native/storeStatus";
import { resolveSandboxApplicationId } from "../utils/version/getAndroidVersion";

/**
 * `native-build ios` and `native-build android`: every build but a Debug
 * one is tracked, recorded in Hot Updater with its artifact, as an OTA
 * patch base and preview build; `submit` submits it to a store, and `json`
 * prints the result.
 */
export interface NativeBuildCreateOptions {
  /** The `nativeBuild` scheme; without it, a prompt at a terminal. */
  readonly scheme?: string;
  readonly outputPath?: string;
  readonly submit?: NativeBuildSubmissionDestination;
  readonly rollout?: number;
  /** A sandbox build's internal TestFlight group, checked before it is built. */
  readonly testflightGroup?: string;
  /** A sandbox build's What to Test in TestFlight. */
  readonly whatToTest?: string;
  /** iPhones to look for in the built `.ipa`, which says whether each is in. */
  readonly udid?: readonly string[];
  /**
   * Override the app's configured channel, stamp it into the artifact and
   * verify the embedded value before recording the build.
   */
  readonly channel?: string;
  /**
   * Builds, but records and submits nothing, as `npm publish --dry-run`
   * does: the checks run read-only, the store key is resolved but never
   * issued, and the artifact stays on this machine.
   */
  readonly dryRun?: boolean;
  /**
   * `false` (`--no-cache`) builds even when a build with the same native
   * build key can be reused, such as after a change outside the project
   * that no key covers, like a provisioning profile; the new build is still
   * recorded with its key.
   */
  readonly cache?: boolean;
  /**
   * Prints `{ dryRun, build, nativeBuild, registration, submission, cache }`
   * as one line of JSON, the last of the output: the build, its record or
   * null, why it has none (`registration.skipped`: "debug", "dry-run", or
   * null), the store it went to (`submission.destination`, skipped on a
   * dry run, or when the store already has a reused build, and `store`, what
   * the store says of a sandbox build this run submitted), and the build it
   * reused (`cache.hit`: "storage", "local", or null, with the key, why
   * none could be, and what changed). The record holds what the build's
   * artifact embeds, such as an app version an xcconfig sets, which the
   * project doesn't declare.
   */
  readonly json?: boolean;
}

/**
 * Why a build is not tracked: a Debug build has no built-in bundle, and a
 * dry run records nothing.
 */
export type NativeBuildTrackingSkip = "debug" | "dry-run";

const buildNativeInternal = async ({
  options: {
    submit: upload,
    rollout,
    dryRun = false,
    json = false,
    cache: useCache = true,
    testflightGroup,
    whatToTest,
    udid: udids = [],
    channel,
    ...schemeOptions
  },
  platform,
}: {
  options: NativeBuildCreateOptions;
  platform: Platform;
}): Promise<NativeBuildResult> => {
  // Without a scheme, prepareNativeBuild asks for one at a terminal and
  // refuses elsewhere with the --scheme form.
  const options: NativeBuildOptions = {
    ...schemeOptions,
    interactive: schemeOptions.scheme === undefined,
  };
  printBanner();
  const platformName = platform === "android" ? "Android" : "iOS";
  // One line from the prebuild through the pods, once nothing asks more.
  const preparing = createStep(`Preparing ${platformName}`);

  try {
    if (channel !== undefined) {
      try {
        assertCanonicalChannelName(channel);
      } catch (error) {
        throw new Error(
          `--channel ${channel} is no channel a release can target: ${error instanceof Error ? error.message : String(error)}.`,
        );
      }
    }
    // Signing and upload credentials are resolved only by a build that uses
    // them, and their temporary files are deleted once it finishes.
    // The prepared config's adapter, which the credentials resolve from
    // whatever config loads after it, such as the fingerprint's.
    let secrets: SecretsAdapter | undefined;
    return await withCredentialResolver(
      async (credentials) => {
        let ascApiKey: Credentials["asc-api-key"] | undefined;
        let serviceAccount: Credentials["play-service-account"] | undefined;
        // Why the build is not tracked, decided before it is built.
        let trackingSkipped: NativeBuildTrackingSkip | null = null;
        // A dry run's missing store key: reported, and the run fails at the end.
        let missingSubmitKey: string | undefined;
        // The store's page of the build this run submitted.
        let storeUrl: string | undefined;
        // What the store says of the build this run submitted.
        let storeStatus: StoreStatus | null = null;
        let storeNotice: string | null = null;
        const preparedConfig = await prepareNativeBuild({
          ...options,
          platform,
          preparing,
          // A scheme the store would refuse, or a missing signing or upload
          // credential, fails before the prebuild and the build, so a CI run
          // without one stops at once. The resolver keeps each credential for
          // the build, which resolves the signing ones again, an upload key
          // that signs too is one item, and a service account stays in
          // memory. Credentials asked for together share one secrets read.
          beforePrebuild: async ({
            scheme,
            secrets: configured,
            buildAdapter,
            iosScheme,
            androidScheme,
          }) => {
            if (
              rollout !== undefined &&
              (!Number.isInteger(rollout) ||
                rollout < 1 ||
                rollout > 100 ||
                !upload?.startsWith("play-") ||
                upload === "play-internal")
            ) {
              throw new NativeBuildFailure(
                "--rollout takes 1–100 with a Play closed, open, or production submission.",
              );
            }
            secrets = configured;
            await reportUploadFailure(() =>
              assertSandboxBuildAllowed({
                platform,
                scheme,
                iosScheme,
                androidScheme,
                submit: upload,
                buildAdapter,
              }),
            );
            if (
              (testflightGroup !== undefined || whatToTest !== undefined) &&
              !(upload === "testflight" && iosScheme?.sandbox)
            ) {
              throw new NativeBuildFailure(
                "--testflight-group and --what-to-test go with a sandbox scheme's --submit testflight.\nSet sandbox: true on the scheme, or remove them.",
              );
            }
            const uploadKey =
              upload === "testflight"
                ? await reportUploadFailure(async () =>
                    resolveTestFlightUploadKey({
                      scheme,
                      iosScheme: iosScheme!,
                    }),
                  )
                : undefined;
            const uploadServiceAccount = upload?.startsWith("play-")
              ? await reportUploadFailure(async () =>
                  resolvePlayUploadServiceAccount({
                    scheme,
                    androidScheme: androidScheme!,
                  }),
                )
              : undefined;
            if (uploadServiceAccount) {
              // Everything Google Play needs, each line passed or not,
              // before anything is tracked or built. A dry run builds
              // anyway, and fails at the end with the same lines.
              const keystore = androidSigningKeystore(androidScheme);
              const readiness = await checkGooglePlay({
                credentials,
                packageName: await playPackageName(androidScheme!),
                serviceAccount: uploadServiceAccount,
                ...(keystore ? { keystore } : {}),
              });
              if (!readiness.ready) {
                if (!dryRun) {
                  throw new NativeBuildFailure(
                    formatGooglePlayReadiness(readiness),
                  );
                }
                missingSubmitKey = formatGooglePlayReadiness(readiness);
              }
            }
            trackingSkipped = await prepareTracking({
              platform,
              scheme,
              json,
              channel,
              debug: /debug$/i.test(
                (platform === "android"
                  ? androidScheme?.variant
                  : iosScheme?.configuration) ?? "Release",
              ),
            });
            // The key the upload or the device build's signing resolves: a
            // developer without one signs in with their Apple Account here,
            // before anything is built, and Hot Updater issues it.
            const ascApiKeyName =
              uploadKey?.name ??
              (iosScheme &&
              resolvesAscApiKey(iosScheme) &&
              iosScheme.signing?.ascApiKey
                ? parseSecretReference(
                    iosScheme.signing.ascApiKey,
                    "signing.ascApiKey",
                  )
                : undefined);
            // A dry run never signs in: it only reads the keys it would use.
            if (ascApiKeyName && !dryRun) {
              try {
                const ensured = await ensureAscApiKey({
                  name: ascApiKeyName,
                  secrets,
                });
                // This build signs and uploads with the issued key from memory.
                if (ensured.status === "issued") secrets = ensured.secrets;
              } catch (e) {
                if (e instanceof CredentialSetupRefusedError) throw e;
                throw new NativeBuildFailure(
                  e instanceof Error ? e.message : String(e),
                  { cause: e },
                );
              }
            }
            /** A dry run's store key: one it lacks is reported, not fatal. */
            const submitKey = async <T>(resolve: () => Promise<T>) => {
              if (!dryRun) return resolve();
              try {
                return await resolve();
              } catch (error) {
                if (!(error instanceof CredentialUnavailableError)) throw error;
                missingSubmitKey ??= error.message;
                return undefined;
              }
            };
            [, ascApiKey, serviceAccount] = await Promise.all([
              resolveSigningCredentials(credentials, {
                iosScheme,
                androidScheme,
              }),
              uploadKey && submitKey(() => credentials.resolve(uploadKey)),
              uploadServiceAccount &&
                submitKey(() => credentials.resolve(uploadServiceAccount)),
            ]);
          },
        });
        if (!preparedConfig) {
          throw new NativeBuildFailure("Preparing the native build failed.");
        }
        const {
          buildAdapter,
          config,
          outputPath,
          scheme,
          target,
          androidSchemeConfig,
          iosSchemeConfig,
        } = preparedConfig;
        const schemeConfig = iosSchemeConfig ?? androidSchemeConfig;
        const sandbox = schemeConfig?.sandbox === true;
        // Again over what the adapter's prebuild wrote, such as the native
        // project or the export options.
        await reportUploadFailure(() =>
          assertSandboxBuildAllowed({
            platform,
            scheme,
            iosScheme: iosSchemeConfig,
            androidScheme: androidSchemeConfig,
            submit: upload,
            buildAdapter,
          }),
        );
        if (ascApiKey) {
          // The prebuild may write the export options, which it reads.
          await reportUploadFailure(() =>
            assertTestFlightExportOptions(iosSchemeConfig!),
          );
        }

        // The pods a scheme installs resolve before the key is computed, so
        // the key holds the Podfile.lock they resolved to, which a project
        // whose ios/ the prebuild generates has no other way to have. The
        // build then uses them as installed.
        const installsPods = platform === "ios" && iosSchemeConfig!.installPods;
        const pods = installsPods
          ? await installPodsIfNeeded(path.join(getCwd(), "ios"), {
              prepare:
                resolveAppRuntime(
                  buildAdapter,
                  declaredAppDependencies(getCwd()),
                )?.preparePods ?? null,
            })
          : null;
        preparing.succeed(
          [
            `Prepared ${platformName} ${target.appVersion ?? `fingerprint ${target.fingerprintHash.slice(0, 8)}`}`,
            buildAdapter.nativeBuild?.prebuild && "prebuild",
            pods?.codegen && "codegen",
            pods?.pods && "pods",
            pods?.swiftPackages && "Swift packages",
          ]
            .filter(Boolean)
            .join(" · "),
        );
        // A sandbox device build's version and build number follow the store.
        const sandboxArchive =
          sandbox && iosSchemeConfig && !iosSchemeConfig.simulator
            ? await reportUploadFailure(async () =>
                prepareSandboxArchive({
                  schemeConfig: iosSchemeConfig,
                  apiKey: await sandboxAscApiKey(
                    credentials,
                    iosSchemeConfig,
                    ascApiKey,
                  ),
                  updateStrategy: config.updateStrategy,
                }),
              )
            : undefined;
        // A group that doesn't exist or isn't internal stops before the build.
        const betaGroup =
          testflightGroup !== undefined && ascApiKey
            ? await reportUploadFailure(() =>
                findInternalBetaGroup({
                  bundleId: iosSchemeConfig!.bundleIdentifier,
                  name: testflightGroup,
                  apiKey: ascApiKey!,
                }),
              )
            : undefined;
        // An ad hoc export registers the registry's approved devices with
        // Apple first, and its .ipa must then list every one Apple enabled.
        const deviceRegistry =
          platform === "ios" &&
          iosSchemeConfig &&
          !iosSchemeConfig.simulator &&
          trackingSkipped !== "debug" &&
          (await exportsForRegisteredDevices(iosSchemeConfig))
            ? await runDeviceRegistry({
                config,
                scheme,
                iosScheme: iosSchemeConfig,
                credentials,
                dryRun,
              })
            : null;
        // A sandbox .aab's version code follows the store, as an .ipa's number.
        const highestVersionCode =
          sandbox && androidSchemeConfig && serviceAccount && !dryRun
            ? await reportUploadFailure(async () =>
                readPlayHighestVersionCode({
                  packageName: await playPackageName(androidSchemeConfig),
                  serviceAccount: serviceAccount!,
                }),
              )
            : null;
        // Debug builds are neither tracked nor cached.
        const cache: NativeBuildCache | null =
          trackingSkipped === "debug"
            ? null
            : await reuseNativeBuild({
                platform,
                scheme,
                cacheDir: config.cacheDir,
                outputPath,
                target,
                iosScheme: iosSchemeConfig,
                androidScheme: androidSchemeConfig,
                credentials,
                channel,
                noCache: !useCache,
                buildAdapter: buildAdapter.name,
                runtime: buildAdapter.runtime?.id,
                linkedNativeInputs:
                  buildAdapter.nativeBuild?.linkedNativeInputs,
                linkedNativeHash: buildAdapter.nativeBuild?.linkedNativeHash,
                buildKeyRules: buildAdapter.nativeBuild?.buildKeyRules,
              });
        // A store refuses a version it closed since this build was cached.
        const closedVersion = await closedVersionOfCachedBuild(
          cache?.hit ?? null,
          sandboxArchive,
        );
        if (closedVersion !== null) {
          p.log.info(`Cache skipped · version ${closedVersion} is closed`);
        }
        // A store takes a number once, so a sandbox build it may hold already
        // gets a new one; only the record says the store's build is this one.
        const takenNumber =
          sandbox && upload && closedVersion === null
            ? takenNumberOfCachedBuild(
                cache?.hit ?? null,
                sandboxArchive?.train?.highestBuildNumber ?? highestVersionCode,
                upload,
              )
            : null;
        if (takenNumber !== null) {
          p.log.info(`Cache skipped · the store has build ${takenNumber}`);
        }
        const reused =
          closedVersion === null && takenNumber === null
            ? (cache?.hit ?? null)
            : null;
        // The build's log, which the summary names.
        const buildLog: { path: string | null } = { path: null };
        const built: BuiltNativeBuild = reused
          ? reused.result
          : await buildNow({
              platform,
              platformName,
              scheme,
              channel,
              target,
              buildAdapter,
              outputPath,
              androidSchemeConfig,
              iosSchemeConfig: installsPods
                ? { ...iosSchemeConfig!, installPods: false }
                : iosSchemeConfig,
              credentials,
              sandboxArchive,
              minVersionCode:
                highestVersionCode === null
                  ? undefined
                  : highestVersionCode + 1,
              tracked: trackingSkipped === null,
              expectedDevices: deviceRegistry?.expected.map(({ udid }) => udid),
              logHeader: [...(cache?.logHeader ?? []), ""],
              onLog: (file) => {
                buildLog.path = file;
              },
            });
        // What the artifact holds, read before anything records it. A Debug
        // build is neither recorded nor patched from.
        const artifact =
          trackingSkipped === "debug"
            ? null
            : await reportUploadFailure(
                () =>
                  assertBuiltArtifact({
                    artifactPath: built.artifactPath,
                    platform,
                    scheme,
                    sandbox,
                    fingerprintHash: target.fingerprintHash,
                    ...(buildAdapter.nativeBuild?.embeddedBundle && {
                      runtimeArtifact: {
                        embeddedBundle: buildAdapter.nativeBuild.embeddedBundle,
                        iosInfoPlistIdentity:
                          buildAdapter.nativeBuild.iosInfoPlistIdentity,
                        ...(buildAdapter.nativeBuild.verifyEmbeddedBundle !==
                          false && { minBundleId: built.minBundleId }),
                      },
                    }),
                  }),
                stays(built.artifactPath),
              );
        // The channel the artifact embeds, as the artifact reader reads it:
        // null for none, which the native SDK reports as production, and
        // undefined when it can't be read. A Debug build, which is never
        // tracked, is read when it is needed.
        const read =
          trackingSkipped !== "debug"
            ? artifact
            : channel !== undefined || built.channel === undefined
              ? await readBuiltArtifact(built.artifactPath).catch(() => null)
              : null;
        const embedded =
          read === null
            ? undefined
            : typeof read.channel === "string" || read.channel === null
              ? read.channel
              : undefined;
        // The channel --channel asked for, read from the artifact itself:
        // one it doesn't embed, or can't be read, fails before anything
        // records it.
        if (channel !== undefined && embedded !== channel) {
          throw new NativeBuildFailure(
            [
              typeof embedded === "string"
                ? `The build embeds the ${embedded} channel, not ${channel}.`
                : `Couldn't read the channel the build embeds, so it can't be checked against --channel ${channel}.`,
              stays(built.artifactPath),
            ].join("\n"),
          );
        }
        // Recorded, cached and printed as the artifact's: the artifact
        // reader's, else what the build read of it, never the project's. One
        // neither can read fails before anything caches or records it.
        const recorded =
          embedded === undefined
            ? built.channel
            : (embedded ?? DEFAULT_CHANNEL);
        if (recorded === undefined) {
          throw new NativeBuildFailure(
            [
              "Couldn't read the channel the build embeds, so it can't be recorded.",
              platform === "android"
                ? "Install the Android SDK build-tools, whose aapt2 reads it, then build again."
                : "Check HOT_UPDATER_CHANNEL in the app's Info.plist, then build again.",
              stays(built.artifactPath),
            ].join("\n"),
          );
        }
        const result: NativeBuildResult = { ...built, channel: recorded };
        // An approved device Apple has enabled that the .ipa still lacks
        // fails the build before anything records it: the .ipa stays.
        if (deviceRegistry && deviceRegistry.expected.length > 0) {
          const listed = await readIpaDevices(
            path.resolve(getCwd(), result.artifactPath),
          );
          const missing = missingIpaDevices(
            deviceRegistry.expected,
            listed ?? [],
          );
          if (missing.length > 0) {
            throw new NativeBuildFailure(
              [
                `The .ipa lacks ${missing.length === 1 ? "1 approved device" : `${missing.length} approved devices`} Apple has enabled: ${missing.map(({ name }) => name).join(", ")}.`,
                "Apple can take a few minutes to add a new device. Build again.",
                stays(result.artifactPath),
              ].join("\n"),
            );
          }
        }
        // Pull requests find a sandbox build by the application ID the
        // Gradle files make; one the artifact disagrees with is never found.
        if (sandbox && platform === "android" && artifact?.appId) {
          const predicted = await resolveSandboxApplicationId(
            androidSchemeConfig!,
          );
          if (predicted !== artifact.appId) {
            p.log.warn(
              `The sandbox build's application ID is ${artifact.appId}, but its Gradle files read as ${predicted}, so later builds can't find this one to reuse.\nSet applicationId on the scheme to the ID without the .sandbox suffix.`,
            );
          }
        }
        if (!reused) await cache?.remember(result, null);
        if (dryRun) trackingSkipped = "dry-run";
        // A build reused from storage is tracked already; one reused from
        // this machine is tracked with the key it was cached under.
        let registered =
          trackingSkipped !== null
            ? null
            : reused?.source === "storage"
              ? reused.nativeBuild
              : await trackBuild(result, upload, {
                  buildAdapterName: buildAdapter.name,
                  buildKey: cache?.key.key ?? null,
                  sandbox,
                  // The artifact's, read above: what its links can open, and
                  // the app ID it reports.
                  sandboxUrlScheme: artifact?.entry.sandboxUrlScheme ?? null,
                  sandboxAppId: artifact?.appId ?? null,
                });
        if (registered && reused?.source !== "storage" && cache) {
          await rememberTrackedBuild(cache, registered.id);
        }
        if (
          registered &&
          deviceRegistry &&
          deviceRegistry.expected.length > 0
        ) {
          await markDevicesInBuild(
            platform,
            registered.id,
            deviceRegistry.expected.map(({ id }) => id),
          );
        }
        // Stores take a build number once. Recorded Play builds promote upward
        // or update the same public track for an explicit rollout change.
        // Without a record, a store lookup or refusal matches only the build
        // number, so it never authorizes recording this artifact.
        let existingSubmission: ExistingSubmission | null =
          upload &&
          !dryRun &&
          registered &&
          ((upload === "testflight" && registered.submitted_to === upload) ||
            (upload.startsWith("play-") &&
              registered.submitted_to?.startsWith("play-") &&
              (Object.keys(PLAY_TRACKS).indexOf(registered.submitted_to) >
                Object.keys(PLAY_TRACKS).indexOf(upload) ||
                (registered.submitted_to === upload &&
                  (upload === "play-internal" || rollout === undefined)))))
            ? {
                destination: registered.submitted_to!,
                version: registered.submitted_version,
                submittedAtMs: registered.submitted_at_ms,
                source: "recorded",
              }
            : null;
        if (existingSubmission) logAlreadySubmitted(existingSubmission);
        const apiKey = dryRun ? undefined : ascApiKey;
        if (apiKey && reused && !existingSubmission) {
          const existing = await reportUploadFailure(() =>
            findTestFlightBuild({ ipaPath: result.artifactPath, apiKey }),
          );
          if (existing.found) {
            existingSubmission = {
              destination: "testflight",
              version: storeVersionLabel(
                existing.shortVersion,
                existing.bundleVersion,
              ),
              submittedAtMs: null,
              source: "store",
            };
            // The store matched the version and build number, not this
            // artifact: nothing is recorded, as for a refused upload.
            logAlreadySubmitted(existingSubmission, {
              url: existing.testFlightUrl,
            });
          }
        }
        if (apiKey && !existingSubmission) {
          if (sandbox) {
            await reportUploadFailure(
              () => assertIpaIsInternalOnly(result.artifactPath),
              stays(result.artifactPath),
            );
          }
          const uploaded = await storeRefusal(
            reportUploadFailure(
              () =>
                withStep(
                  "Uploading to TestFlight",
                  () =>
                    uploadToTestFlight({
                      ipaPath: result.artifactPath,
                      apiKey,
                    }),
                  (uploaded) =>
                    `Uploaded ${storeVersionLabel(uploaded.shortVersion, uploaded.bundleVersion)} to TestFlight${uploaded.state === "COMPLETE" ? "" : " · processing"}`,
                ),
              stays(result.artifactPath),
            ),
            (cause) =>
              cause instanceof TestFlightBuildExistsError
                ? storeVersionLabel(cause.shortVersion, cause.bundleVersion)
                : undefined,
            "testflight",
          );
          // What App Store Connect said of the build, undefined with no answer.
          let testFlightStatus: TestFlightBuildStatus | null | undefined;
          if ("refused" in uploaded) {
            existingSubmission = uploaded.refused;
          } else if (sandbox) {
            ({ store: storeStatus, status: testFlightStatus } =
              await reportUploadFailure(async () => {
                const listed = await assertBuildIsInternalOnly({
                  ipaPath: result.artifactPath,
                  apiKey,
                });
                const status =
                  betaGroup || whatToTest !== undefined
                    ? await distributeTestFlightBuild({
                        build: {
                          appId: listed.appId,
                          shortVersion: uploaded.shortVersion,
                          bundleVersion: uploaded.bundleVersion,
                          testFlightUrl: listed.testFlightUrl,
                        },
                        ...(betaGroup ? { group: betaGroup } : {}),
                        ...(whatToTest === undefined ? {} : { whatToTest }),
                        apiKey,
                      })
                    : listed;
                return {
                  store: uploadedTestFlightStatus(uploaded, status),
                  status,
                };
              }));
          }
          if (!("refused" in uploaded) && uploaded.state === "COMPLETE") {
            storeUrl = uploaded.testFlightUrl;
            // Recorded once App Store Connect accepted the build. A build
            // still processing stays unrecorded: a later run that finds it
            // can't tell it is this artifact.
            registered = await recordSubmission(registered, "testflight", () =>
              storeVersionLabel(uploaded.shortVersion, uploaded.bundleVersion),
            );
            // After the record, which a slow or failed read can't hold up. A
            // sandbox build's state came with its audience check above.
            if (!sandbox) {
              ({ store: storeStatus, status: testFlightStatus } =
                await readUploadedTestFlightStatus({
                  bundleId:
                    artifact?.appId ?? iosSchemeConfig!.bundleIdentifier,
                  uploaded,
                  apiKey,
                }));
            }
          }
          if (!("refused" in uploaded)) {
            storeNotice = await testFlightUploadNotice({
              uploaded,
              status: testFlightStatus,
              ipaPath: result.artifactPath,
            });
          }
        }
        const playServiceAccount =
          dryRun || existingSubmission ? undefined : serviceAccount;
        if (playServiceAccount) {
          const playDestination = upload!;
          let existingVersionCode: number | undefined;
          // The artifact's, with the suffixes flavors and build types add.
          const androidProjectPath = path.join(getCwd(), "android");
          const packageName =
            (await readBuiltPackageName({
              artifactPath: result.artifactPath,
              androidProjectPath,
            })) ??
            artifact?.appId ??
            androidSchemeConfig!.applicationId;
          const playVersionLabel = async (versionCode: string | number) =>
            storeVersionLabel(
              await readVersionName(result, androidProjectPath),
              versionCode,
            );
          if (registered?.submitted_to?.startsWith("play-") || reused) {
            const versionCode = result.buildNumber
              ? Number(result.buildNumber)
              : await readBuiltVersionCode({
                  artifactPath: result.artifactPath,
                  androidProjectPath,
                });
            if (registered?.submitted_to?.startsWith("play-")) {
              existingVersionCode = versionCode;
            }
            if (
              upload === "play-internal" &&
              versionCode !== undefined &&
              (await reportUploadFailure(() =>
                findPlayInternalRelease({
                  versionCode,
                  packageName,
                  serviceAccount: playServiceAccount,
                }),
              ))
            ) {
              existingSubmission = {
                destination: "play-internal",
                version: await playVersionLabel(versionCode),
                submittedAtMs: null,
                source: "store",
              };
              // Matched by version code, not this artifact: not recorded.
              logAlreadySubmitted(existingSubmission);
            }
          }
          if (!existingSubmission) {
            // Google Play refuses a debug-signed .aab after the upload.
            await reportUploadFailure(
              () => assertPlaySigned(result.artifactPath),
              stays(result.artifactPath),
            );
            const versionCodeOfArtifact = async () =>
              result.buildNumber ??
              (await readBuiltVersionCode({
                artifactPath: result.artifactPath,
                androidProjectPath,
              })) ??
              null;
            const uploaded = await storeRefusal(
              reportUploadFailure(
                async () =>
                  withStep(
                    "Uploading to Google Play",
                    () =>
                      uploadToPlay({
                        aabPath: result.artifactPath,
                        packageName,
                        serviceAccount: playServiceAccount,
                        ...(playDestination === "play-internal"
                          ? {}
                          : {
                              track:
                                PLAY_TRACKS[
                                  playDestination as keyof typeof PLAY_TRACKS
                                ].track,
                            }),
                        ...(rollout === undefined ? {} : { rollout: rollout }),
                        ...(existingVersionCode === undefined
                          ? {}
                          : { existingVersionCode }),
                      }),
                    ({ versionCode, status }) =>
                      `${existingVersionCode === undefined ? "Uploaded" : "Promoted"} version code ${versionCode} to ${STORE_NAMES[playDestination]}${status === "draft" ? " · draft" : status === "inProgress" ? ` · ${rollout}% rollout` : ""}`,
                  ),
                stays(result.artifactPath),
              ),
              // The version code is read only once Google Play refused it.
              (cause) =>
                cause instanceof PlayVersionCodeUsedError
                  ? versionCodeOfArtifact().then((code) =>
                      code === null ? null : playVersionLabel(code),
                    )
                  : undefined,
              playDestination,
            );
            if ("refused" in uploaded) {
              existingSubmission = uploaded.refused;
            } else {
              const { versionCode, status } = uploaded;
              if (sandbox) {
                const state = status === "draft" ? "draft" : "ready";
                storeStatus = {
                  destination: "play-internal",
                  url: playTestingUrl(packageName),
                  version: await playVersionLabel(versionCode),
                  state,
                  expiresAtMs: null,
                  reusable: isStoreBuildReusable(state, null),
                };
              }
              // Google Play released the bundle on the selected track, as a draft
              // release when the app is not published yet.
              registered = await recordSubmission(
                registered,
                playDestination,
                () => playVersionLabel(versionCode),
              );
            }
          }
        }
        const alreadySubmitted = existingSubmission !== null;
        if (dryRun) {
          p.log.step(summarizeDryRun(result, upload, reused));
        }
        if (missingSubmitKey === undefined) {
          p.log.success(
            formatNativeBuildSummary({
              platformName,
              result,
              reused: reused !== null,
              elapsedMs: preparing.elapsedMs,
              byteSize: await readArtifactSize(
                path.resolve(getCwd(), result.artifactPath),
              ),
              logFilePath: buildLog.path,
              storeUrl,
            }),
          );
        }
        if (storeNotice) p.log.warn(storeNotice);
        if (platform === "ios" && result.artifactPath !== undefined) {
          await reportIpaDevices({
            artifactPath: path.resolve(getCwd(), result.artifactPath),
            scheme: preparedConfig.scheme,
            udids,
          });
        }
        if (json) {
          const ipaPath =
            platform === "ios" && result.artifactPath?.endsWith(".ipa")
              ? path.resolve(getCwd(), result.artifactPath)
              : null;
          console.log(
            JSON.stringify({
              dryRun,
              build: result,
              nativeBuild: registered,
              // When an ad hoc .ipa's profile expires, for a job that deploys
              // against the build later; null for a store's .ipa.
              ipa:
                ipaPath === null
                  ? null
                  : { expiresAtMs: await readIpaExpiry(ipaPath) },
              registration: { skipped: trackingSkipped },
              // What the build did with the iOS device registry, by name.
              devices: deviceRegistry?.report ?? null,
              submission: {
                destination: upload ?? null,
                skipped:
                  dryRun && upload
                    ? "dry-run"
                    : alreadySubmitted
                      ? "already-submitted"
                      : null,
                // The store's build that kept this one from uploading.
                existing: existingSubmission,
                // What the store says of the build this run submitted.
                store: storeStatus,
              },
              cache:
                cache && (closedVersion !== null || takenNumber !== null)
                  ? {
                      ...cache.report,
                      hit: null,
                      uncacheable:
                        closedVersion !== null
                          ? `App Store Connect closed version ${closedVersion}`
                          : `the store has build ${takenNumber}`,
                    }
                  : (cache?.report ?? {
                      hit: null,
                      key: null,
                      uncacheable:
                        "native build caching requires a release build",
                      changed: [],
                    }),
            }),
          );
        }
        if (missingSubmitKey !== undefined) {
          throw new NativeBuildFailure(
            `A real run couldn't submit to ${upload === "testflight" ? "TestFlight" : "Google Play"}.\n${missingSubmitKey}`,
          );
        }
        return result;
      },
      { secrets: () => secrets ?? getConfiguredSecrets() },
    );
  } catch (e) {
    return catchError(e);
  }
};

/**
 * Builds the app: issues the build's MIN_BUNDLE_ID, runs the platform's
 * build and the adapter's postbuild, and copies the output to `outputPath`.
 * A build that will be tracked, as a dry run's cached build may be later,
 * issues it past the bundles the registry holds (`issueMinBundleId`).
 */
const buildNow = async ({
  platform,
  platformName,
  scheme,
  channel,
  target,
  buildAdapter,
  outputPath,
  androidSchemeConfig,
  iosSchemeConfig,
  credentials,
  sandboxArchive,
  minVersionCode,
  tracked,
  expectedDevices,
  logHeader,
  onLog,
}: {
  platform: Platform;
  platformName: string;
  scheme: string;
  /** `--channel`: the channel the build embeds instead of the project's. */
  channel?: string;
  target: NativeBuildTarget;
  buildAdapter: BuildAdapter;
  outputPath: string;
  androidSchemeConfig?: EnrichedNativeBuildAndroidScheme;
  iosSchemeConfig?: EnrichedNativeBuildIosScheme;
  credentials: CredentialResolver;
  /** What a sandbox device build takes from App Store Connect. */
  sandboxArchive?: SandboxArchivePlan;
  /** The lowest version code a sandbox `.aab` may have, past the store's. */
  minVersionCode?: number;
  tracked: boolean;
  /** UDIDs an ad hoc `.ipa` must list, from the device registry. */
  expectedDevices?: readonly string[];
  /** Lines the build log starts with: the cache's key and what changed. */
  logHeader: string[];
  /** Receives the build log's path once the build has one. */
  onLog: (logFilePath: string | null) => void;
}): Promise<BuiltNativeBuild> => {
  let minBundleId: string;
  try {
    minBundleId = tracked ? await issueMinBundleId() : createMinBundleId();
  } catch (error) {
    throw new NativeBuildFailure(
      [
        "Can't reach the native build registry. Nothing was built.",
        error instanceof Error ? error.message : String(error),
        "Check the database in hot-updater.config.ts and its credentials.",
      ].join("\n"),
      { cause: error },
    );
  }

  const result = await createNativeBuild({
    platform,
    scheme,
    minBundleId,
    target,
    // The configuration or variant identifies a debug build, as for signing.
    debug: /debug$/i.test(
      platform === "android"
        ? androidSchemeConfig!.variant
        : iosSchemeConfig!.configuration,
    ),
    buildAdapter,
    outputPath,
    builder: async () => {
      const header = [
        `${platformName} ${scheme} with ${buildAdapter.name}`,
        `MIN_BUNDLE_ID     ${minBundleId}`,
        ...logHeader,
      ];
      const built =
        platform === "android"
          ? await buildAndroid({
              schemeConfig: androidSchemeConfig!,
              windowsCmakeObjectPathMaxProperty:
                resolveAppRuntime(
                  buildAdapter,
                  declaredAppDependencies(getCwd()),
                )?.windowsCmakeObjectPathMaxProperty ?? null,
              minBundleId,
              credentials,
              logHeader: header,
              ...(minVersionCode === undefined ? {} : { minVersionCode }),
              ...(channel === undefined ? {} : { channel }),
            })
          : await buildIos({
              schemeConfig:
                buildAdapter.nativeBuild?.iosInfoPlistIdentity &&
                target.fingerprintHash
                  ? {
                      ...iosSchemeConfig!,
                      extraParams: [
                        ...(iosSchemeConfig!.extraParams ?? []),
                        `HOT_UPDATER_FINGERPRINT_HASH=${target.fingerprintHash}`,
                      ],
                    }
                  : iosSchemeConfig!,
              minBundleId,
              credentials,
              sandbox: sandboxArchive,
              logHeader: header,
              ...(expectedDevices?.length ? { expectedDevices } : {}),
              ...(channel === undefined ? {} : { channel }),
            });
      onLog(built.logFilePath);
      return built;
    },
  });
  return result;
};

/**
 * The device registry's step of an ad hoc export, over the config's database:
 * a database or App Store Connect it can't reach fails the run before
 * anything is built.
 */
const runDeviceRegistry = async ({
  config,
  scheme,
  iosScheme,
  credentials,
  dryRun,
}: {
  config: Parameters<typeof loadServer>[0];
  scheme: string;
  iosScheme: EnrichedNativeBuildIosScheme;
  credentials: CredentialResolver;
  dryRun: boolean;
}): Promise<IosDeviceRegistryStep> => {
  let server: Awaited<ReturnType<typeof loadServer>>;
  try {
    server = await loadServer(config);
  } catch (error) {
    throw new NativeBuildFailure(
      [
        "Can't reach the server for its iOS devices. Nothing was built.",
        error instanceof Error ? error.message : String(error),
      ].join("\n"),
      { cause: error },
    );
  }
  try {
    return await registerApprovedDevices({
      core: server.core,
      scheme,
      ascApiKey: iosScheme.signing?.ascApiKey,
      exportOptionsPlist: iosScheme.exportOptionsPlist,
      resolveApiKey: () =>
        resolveSchemeAscApiKey(credentials, iosScheme.signing!.ascApiKey),
      dryRun,
    });
  } catch (error) {
    throw new NativeBuildFailure(
      [
        error instanceof Error ? error.message : String(error),
        "Nothing was built.",
      ].join("\n"),
      { cause: error },
    );
  } finally {
    await server.dispose();
  }
};

/**
 * Records which registry devices the tracked build's .ipa lists, over a
 * database of its own: the registry step disposed the one it read with, and
 * an adapter such as postgres() closes its connection when disposed. The
 * config loads as the build loaded it, for its platform, so a config that
 * picks its database by platform marks the registry the build read.
 */
const markDevicesInBuild = async (
  platform: Platform,
  buildId: string,
  ids: readonly string[],
) => {
  const server = await loadServer(await loadConfig({ platform, channel: "" }));
  try {
    await server.core.markIosDevicesInBuild({ buildId, ids });
  } catch (error) {
    // The build is tracked already: the Console still reads its .ipa.
    p.log.warn(
      `Couldn't record the build's devices in the registry: ${error instanceof Error ? error.message : String(error)}`,
    );
  } finally {
    await server.dispose();
  }
};

/**
 * The App Store Connect key a sandbox device build reads the store with: its
 * upload's, or the one it signs with.
 */
const sandboxAscApiKey = async (
  credentials: CredentialResolver,
  iosScheme: EnrichedNativeBuildIosScheme,
  uploadKey: Credentials["asc-api-key"] | undefined,
): Promise<Credentials["asc-api-key"] | undefined> =>
  uploadKey ??
  (resolvesAscApiKey(iosScheme) && iosScheme.signing?.ascApiKey
    ? await credentials.resolve({
        kind: "asc-api-key",
        name: parseSecretReference(
          iosScheme.signing.ascApiKey,
          "signing.ascApiKey",
        ),
      })
    : undefined);

/**
 * The version of a cached sandbox `.ipa` App Store Connect has closed since,
 * which a new build raises, or null when it can be reused.
 */
const closedVersionOfCachedBuild = async (
  hit: NativeBuildCacheHit | null,
  plan: SandboxArchivePlan | undefined,
): Promise<string | null> => {
  if (!hit || !plan?.train) return null;
  // One it can't read fails the check every build gets, after this.
  const appVersion = await readBuiltArtifact(hit.result.artifactPath).then(
    (info) => info.appVersion,
    () => null,
  );
  return typeof appVersion === "string" &&
    isVersionTrainClosed(appVersion, plan.train)
    ? appVersion
    : null;
};

/**
 * The build number of a cached sandbox build the store can't take: it holds that
 * number or a higher one, from this build or another, and only this build's
 * record says it is this one. Null to reuse the build.
 */
const takenNumberOfCachedBuild = (
  hit: NativeBuildCacheHit | null,
  highest: number | null,
  upload: NativeBuildSubmissionDestination,
): string | null => {
  const number = hit?.result.buildNumber ?? null;
  if (hit === null || highest === null || number === null) return null;
  if (!/^\d+$/u.test(number) || Number(number) > highest) return null;
  return hit.source === "storage" && hit.nativeBuild.submitted_to === upload
    ? null
    : number;
};

/**
 * Decides, before anything is built or any sign-in, whether the build is
 * tracked, and checks that it can be: a Debug build is not, which a line
 * says; any other build's server must answer the registry and its storage,
 * or the command stops here, in seconds, naming which it can't reach.
 */
const prepareTracking = async ({
  platform,
  scheme,
  json,
  debug,
  channel,
}: {
  platform: Platform;
  scheme: string;
  json: boolean;
  debug: boolean;
  /** `--channel`, which the build embeds instead of the project's. */
  channel?: string;
}): Promise<NativeBuildTrackingSkip | null> => {
  if (debug) {
    p.log.info(
      `Skipping native build registration for Debug scheme ${scheme}.`,
    );
    return "debug";
  }
  // The scope the build would have, read without writing the native
  // projects. An adapter whose prebuild generates them may leave nothing to
  // read yet: the registry is then checked without a scope.
  const scope = await resolveNativeBuildScope(
    await loadConfig({ platform, channel: "" }),
    { platform, scheme, json, ...(channel === undefined ? {} : { channel }) },
  ).catch(() => null);
  try {
    await preflightNativeBuildRegistration(scope);
  } catch (error) {
    throw new NativeBuildFailure(
      [
        error instanceof NativeBuildUnreachableError
          ? `Can't reach ${error.what}. Nothing was built.`
          : "Can't reach the server. Nothing was built.",
        error instanceof NativeBuildUnreachableError
          ? error.reason
          : error instanceof Error
            ? error.message
            : String(error),
        "Check the database and storage in hot-updater.config.ts.",
      ].join("\n"),
      { cause: error },
    );
  }
  return null;
};

/**
 * A build the store already has, which kept this run from uploading: from
 * the tracked build's record (with its time), the store's lookup of a
 * reused build, or the store's refusal of the build number.
 */
interface ExistingSubmission {
  readonly destination: NativeBuildSubmissionDestination;
  /** The store's label of the build, such as `1.7.0 (66)`. */
  readonly version: string | null;
  /** When Hot Updater recorded it, or null when the store said so. */
  readonly submittedAtMs: number | null;
  readonly source: "recorded" | "store";
}

const STORE_NAMES = {
  testflight: "TestFlight",
  ...Object.fromEntries(
    Object.entries(PLAY_TRACKS).map(([key, value]) => [key, value.name]),
  ),
} as Record<NativeBuildSubmissionDestination, string>;

/** `2026-10-27 04:02 UTC`. */
const formatUtc = (ms: number) =>
  `${new Date(ms).toISOString().slice(0, 16).replace("T", " ")} UTC`;

/**
 * Says the store already has the build, which this run doesn't upload
 * again: a store takes each build number once. A build the store refused,
 * which this run built to upload, needs a new build number.
 */
const logAlreadySubmitted = (
  existing: ExistingSubmission,
  { url, refused = false }: { url?: string; refused?: boolean } = {},
) =>
  p.log.step(
    [
      ui.block(
        `Already on ${refused && existing.destination.startsWith("play-") ? "Google Play" : STORE_NAMES[existing.destination]}`,
        [
          existing.version !== null && ui.kv("Version", existing.version),
          existing.submittedAtMs !== null &&
            ui.kv("Since", formatUtc(existing.submittedAtMs)),
          url !== undefined && ui.kv("Open", url),
        ],
      ),
      refused ? "Bump the build number to upload this build." : undefined,
    ]
      .filter(Boolean)
      .join("\n"),
  );

/**
 * The upload's result, or the build the store already has when it refused
 * the build number, from this or another upload: the run then skips the
 * upload as for a build it already submitted, and records nothing, since
 * the store's build may not be this artifact.
 */
const storeRefusal = async <T>(
  upload: Promise<T>,
  labelOf: (cause: unknown) => Promise<string | null> | string | undefined,
  destination: NativeBuildSubmissionDestination,
): Promise<T | { readonly refused: ExistingSubmission }> => {
  try {
    return await upload;
  } catch (error) {
    const cause = error instanceof NativeBuildFailure ? error.cause : error;
    const label = labelOf(cause);
    if (label === undefined) throw error;
    const refused: ExistingSubmission = {
      destination,
      version: await label,
      submittedAtMs: null,
      source: "store",
    };
    logAlreadySubmitted(refused, { refused: true });
    return { refused };
  }
};

/**
 * The version name the built `.apk` or `.aab` reports, or its scheme's app
 * version, or null when neither can be read: aapt2 reads the artifact.
 */
const readVersionName = async (
  result: NativeBuildResult,
  androidProjectPath: string,
): Promise<string | null> =>
  (
    await readBuiltApp({
      artifactPath: result.artifactPath,
      androidProjectPath,
    })
  )?.appVersion ?? result.appVersion;

/**
 * Records on the tracked build that the store took this run's upload of
 * it. An untracked build, such as a Debug one, records nothing. A failed
 * record fails the command, since the Console would not show the
 * submission; the store keeps the build. Public-track retries may need
 * reconciliation with the store before rerunning.
 */
const recordSubmission = async (
  build: NativeBuildRow | null,
  destination: NativeBuildSubmissionDestination,
  /** The store's label of the build, read only for a tracked build. */
  readVersion: () => string | Promise<string>,
): Promise<NativeBuildRow | null> => {
  if (!build) return build;
  const version = await readVersion();
  try {
    return await recordNativeBuildSubmission(build, destination, version);
  } catch (error) {
    throw new NativeBuildFailure(
      [
        `Couldn't record the ${destination === "testflight" ? "TestFlight upload" : "Google Play release"} of ${version} on native build ${build.id}.`,
        error instanceof Error ? error.message : String(error),
        "The store keeps the build; check its submission before rerunning.",
      ].join("\n"),
      { cause: error },
    );
  }
};

/** Where a build that was not submitted stays. */
/** The channel an app without a default channel reports. */
const DEFAULT_CHANNEL = "production";

const stays = (artifactPath: string) =>
  `The build stays at ${ui.fitPath(artifactPath, ARTIFACT_PATH_WIDTH - 5)}.`;

/**
 * Tracks the build, before any store submission: a build Hot Updater could
 * not track is submitted nowhere, and stays at its path.
 */
const trackBuild = async (
  result: NativeBuildResult,
  upload: NativeBuildCreateOptions["submit"],
  options: {
    readonly buildAdapterName: string;
    readonly buildKey: string | null;
    readonly sandbox: boolean;
    readonly sandboxUrlScheme: string | null;
    readonly sandboxAppId: string | null;
  },
) => {
  try {
    return await registerNativeBuild(result, options);
  } catch (error) {
    throw new NativeBuildFailure(
      [
        "Couldn't track the native build.",
        isNativeBuildConflict(error)
          ? `MIN_BUNDLE_ID ${result.minBundleId} is taken by another build.\nBuild again for a new MIN_BUNDLE_ID.`
          : error instanceof Error
            ? error.message
            : String(error),
        upload ? `Not submitted to ${STORE_NAMES[upload]}.` : undefined,
        stays(result.artifactPath),
      ]
        .filter(Boolean)
        .join("\n"),
      { cause: error },
    );
  }
};

/**
 * What a dry run skipped, as one line: the build, or the cache hit, is
 * printed above it.
 */
const summarizeDryRun = (
  result: NativeBuildResult,
  upload: NativeBuildCreateOptions["submit"],
  reused: NativeBuildCacheHit | null,
): string => {
  // A Debug build is not tracked, and one reused from storage is already.
  const skipped = [
    result.minBundleId !== NIL_UUID &&
      reused?.source !== "storage" &&
      "recorded",
    upload && `submitted to ${STORE_NAMES[upload]}`,
  ].filter(Boolean);
  return skipped.length === 0
    ? "Dry run: nothing to record or submit"
    : `Dry run: not ${skipped.join(" or ")}`;
};

/**
 * Resolves the credentials the build signs with: an iOS device build's
 * `signing.ascApiKey`, and a release variant's `signing.keystore`, as
 * `buildIos` and `buildAndroid` resolve them.
 */
const resolveSigningCredentials = async (
  credentials: CredentialResolver,
  {
    iosScheme,
    androidScheme,
  }: Pick<NativeBuildSchemeOptions, "iosScheme" | "androidScheme">,
): Promise<void> => {
  const ascApiKey = resolvesAscApiKey(iosScheme)
    ? iosScheme?.signing?.ascApiKey
    : undefined;
  const keystore = androidSigningKeystore(androidScheme);
  await Promise.all([
    ascApiKey &&
      credentials.resolve({
        kind: "asc-api-key",
        name: parseSecretReference(ascApiKey, "signing.ascApiKey"),
      }),
    keystore && credentials.resolve(keystore),
  ]);
};

/** The keystore a release variant's `signing.keystore` names, if any. */
const androidSigningKeystore = (
  androidScheme: NativeBuildSchemeOptions["androidScheme"],
): CredentialRequest<"android-keystore"> | undefined => {
  const keystore = signsWithKeystore(androidScheme)
    ? androidScheme?.signing?.keystore
    : undefined;
  return keystore
    ? {
        kind: "android-keystore",
        name: parseSecretReference(keystore, "signing.keystore"),
      }
    : undefined;
};

/**
 * A failure reported by its message alone, thrown so the credential
 * resolver deletes its temporary files before the process exits.
 */
class NativeBuildFailure extends Error {}

/**
 * Runs a store upload step, whose failure names what the store refused,
 * with `note` after it.
 */
const reportUploadFailure = async <T>(
  run: () => Promise<T>,
  note?: string,
): Promise<T> => {
  try {
    return await run();
  } catch (e) {
    throw new NativeBuildFailure(
      [e instanceof Error ? e.message : String(e), note]
        .filter(Boolean)
        .join("\n"),
      { cause: e },
    );
  }
};

const catchError = (e: unknown): never => {
  // A step still running, such as the preparation, ends before the error.
  failActiveStep();
  if (e instanceof CredentialSetupRefusedError) {
    // canSignIn or canPrompt reported why, with the command to run.
  } else if (e instanceof BuildFailedError) {
    // Its step's line said why it failed, and its logger printed the tool's
    // errors and the log's path: only a hint is left to print.
    if (e.hint) p.log.error(e.hint);
  } else if (e instanceof ExecaError) {
    console.error(e);
  } else if (
    e instanceof CredentialUnavailableError ||
    e instanceof NativeBuildFailure
  ) {
    p.log.error(e.message);
  } else if (e instanceof Error) {
    p.log.error(e.stack ?? e.message);
  } else {
    p.log.error(String(e));
  }
  process.exit(1);
};

/** `native-build ios` and `native-build android`. */
export const handleNativeBuildCreate = async (
  platform: Platform,
  options: NativeBuildCreateOptions,
): Promise<NativeBuildResult> => buildNativeInternal({ options, platform });
