package com.hotupdater

import android.content.Context
import java.io.File
import java.util.UUID

/** Keep one client for the process. Confirm a launch after its first content appears. */
class HotUpdaterClient
    @JvmOverloads
    constructor(
        context: Context,
        private val options: HotUpdaterOptions,
        builtInBundleId: UUID = UUID.fromString(NativeBuildValues.getMinBundleId()),
        artifactEntryPath: String = "index.android.bundle",
    ) {
        private val host = RuntimeUpdateHost(context.applicationContext, options, builtInBundleId.toString(), artifactEntryPath)
        private val checker = NativeUpdateChecker(host, OkHttpUpdateCheckTransport())

        /** Null selects the embedded asset. A downloaded file stays in place while the runtime uses it. */
        fun launchFile(): File? = host.launchFile()

        fun markLaunchCompleted() = host.markLaunchCompleted()

        /** Clears the staged selection and restores the build-time channel for future checks. */
        suspend fun resetChannel(): Boolean = checker.resetChannel(host::resetChannel)

        suspend fun checkForUpdate(check: HotUpdaterCheckOptions): HotUpdaterUpdate? =
            checker.checkForUpdate(NativeCheckRequest(options, check))
    }

private class RuntimeUpdateHost(
    private val context: Context,
    options: HotUpdaterOptions,
    private val floor: String,
    artifactEntryPath: String,
) : UpdateCheckState {
    private val defaults = MainImplValues.read(context)
    private val environment =
        HotUpdaterInstanceEnvironment.forRuntime(
            options,
            MainImplValues(
                options.channel?.takeIf { it.isNotEmpty() } ?: defaults.channel,
                options.fingerprintHash?.takeIf { it.isNotEmpty() } ?: defaults.fingerprintHash,
                options.publicKey?.takeIf { it.isNotEmpty() } ?: defaults.publicKey,
                defaults.isolationKey,
            ),
        )
    private val isolationKey = environment.isolationKey(context, floor)
    private val preferences = VersionedPreferencesService(context, isolationKey, environment.preferencesPrefix)
    private val storage =
        BundleFileStorageService(
            context,
            FileManagerService(context, environment.filesRoot(context)),
            OkHttpDownloadService(),
            preferences,
            isolationKey,
            defaultChannelProvider = ::getDefaultChannel,
            fingerprintHashProvider = ::getFingerprintHash,
            minBundleIdProvider = { floor },
            publicKeyProvider = { environment.publicKey(context) },
            fallbackBundleURL = environment.fallbackBundleURL,
            artifactEntry = ArtifactEntry(artifactEntryPath),
        )
    private val cohorts = CohortService(context)
    private val cache = ReleaseCatalogCacheService(environment.releaseCatalogCacheDirectory(context))
    private var launch: LaunchSelection? = null

    @Synchronized
    fun launchFile(): File? {
        val selected = launch ?: storage.prepareLaunch(null).also { launch = it }
        storage.markLaunchStarted(selected.launchedBundleId)
        return selected.launchedBundleId?.let { File(selected.bundleUrl) }
    }

    @Synchronized
    fun markLaunchCompleted() {
        launch?.let { storage.markLaunchCompleted(it.launchedBundleId) }
    }

    @Synchronized
    override fun getBundleId(): String? {
        launch?.let { return it.launchedBundleId }
        storage.settlePreviousLaunch { null }
        return storage.peekLaunchBundleId()
    }

    override fun getAppVersion() = NativeBuildValues.getAppVersion(context)

    override fun getMinBundleId() = floor

    override fun getFingerprintHash() = environment.fingerprintHash(context)

    override fun getDefaultChannel() = environment.defaultChannel(context)

    override fun getChannel() =
        getActiveUpdateState().activeSelection?.channel ?: preferences.getItem("HotUpdaterChannel") ?: getDefaultChannel()

    override fun getCohort() = cohorts.getCohort()

    override fun getCrashHistory() = storage.getCrashHistory().bundles.map { it.bundleId }

    override fun getActiveUpdateState() = ActiveSelections.from(storage.getActiveUpdateState())

    override fun acceptReleaseCatalog(guard: ReleaseSelectionGuard) =
        with(guard) {
            storage.acceptReleaseCatalog(catalogId, scopeKey, generation, catalogHash, channel, selectionContextHash)
        }

    override fun isReleaseSelectionCurrent(guard: ReleaseSelectionGuard) =
        with(guard) {
            storage.isReleaseSelectionCurrent(catalogId, scopeKey, generation, catalogHash, channel, selectionContextHash)
        }

    override suspend fun commitReleaseSelection(selection: PersistedSelection) = storage.commitReleaseSelection(selection)

    private suspend fun resetStorage(reset: suspend () -> Boolean): Boolean {
        val success = reset()
        if (success) preferences.setItem("HotUpdaterChannel", null)
        return success
    }

    suspend fun resetChannel(): Boolean = resetStorage(storage::resetChannel)

    override suspend fun resetChannelIfSelectionCurrent(guard: ReleaseSelectionGuard): Boolean =
        resetStorage {
            with(guard) {
                storage.resetChannelIfSelectionCurrent(catalogId, scopeKey, generation, catalogHash, channel, selectionContextHash)
            }
        }

    override suspend fun updateBundle(
        request: StageBundleRequest,
        onProgress: (Double) -> Unit,
    ) = with(request) {
        storage.updateBundle(
            bundleId,
            manifestUrl,
            manifestFileHash,
            assets,
            archiveUrl,
            filesUrl?.let { HttpArtifactFileResolver(it, requestHeaders, requestTimeoutMillis, onFilesResponse) },
            selection,
        ) { onProgress(it.progress) }
    }

    override fun getReleaseCatalogCache(partition: String) = cache.get(partition)

    override fun setReleaseCatalogCache(
        partition: String,
        payload: String,
    ) = cache.set(partition, payload)

    override fun removeReleaseCatalogCache(partition: String) = cache.remove(partition)

    override fun isOffline() = NetworkState.hasNoActiveNetwork(context)
}
