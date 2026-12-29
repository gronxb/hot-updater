package com.hotupdater

import android.content.Context
import java.io.File
import java.util.UUID

/** State read from the native selection and persisted receipts for this client. */
data class HotUpdaterRuntimeState(
    val bundleId: String,
    val minBundleId: String,
    val releaseId: String?,
    val releaseLabel: Long?,
    val activeReleaseId: String?,
    val channel: String,
    val defaultChannel: String,
    val cohort: String,
    val appVersion: String?,
    val fingerprintHash: String?,
    val launchStatus: String,
    val crashHistory: List<String>,
)

/** Keep one client for the process. Confirm a launch after its first content appears. */
class HotUpdaterClient
    @JvmOverloads
    constructor(
        context: Context,
        val options: HotUpdaterOptions,
        builtInBundleId: UUID = UUID.fromString(NativeBuildValues.getMinBundleId()),
        // Legacy default for existing hosts. Runtime SDKs pass their adapter's OTA entry.
        artifactEntryPath: String = "index.android.bundle",
    ) {
        private val host = RuntimeUpdateHost(context.applicationContext, options, builtInBundleId.toString(), artifactEntryPath)
        private val checker = NativeUpdateChecker(host, OkHttpUpdateCheckTransport())

        init {
            host.configureRecovery(checker, options)
        }

        /** Null selects the embedded asset. A downloaded file stays in place while the runtime uses it. */
        fun launchFile(): File? = host.launchFile()

        /** Select once for each new JavaScript runtime, including in-process reloads. */
        @JvmOverloads
        fun beginRuntime(verifiesContent: Boolean = true): File? = host.launchFile(newRuntime = true, verifiesContent = verifiesContent)

        /** Release crash attribution when the host permanently disposes this runtime. */
        fun endRuntime() = host.endRuntime()

        /** One retry after the native loader failed to evaluate this unverified file. */
        fun rejectFailedLaunch(file: File) = host.rejectFailedLaunch(file)

        /** Force-recovers client state to the embedded asset when the host boots embedded after an unbootable OTA. */
        @JvmOverloads
        fun recoverToEmbedded(verifiesContent: Boolean = true) = host.recoverToEmbedded(verifiesContent = verifiesContent)

        fun markLaunchCompleted() = host.markLaunchCompleted()

        /** Clears the staged selection and restores the build-time channel for future checks. */
        suspend fun resetChannel(): Boolean = checker.resetChannel(host::resetChannel)

        fun readAsset(path: String): ByteArray = host.readAsset(path)

        fun runtimeState() = host.runtimeState()

        /** The running bundle's manifest.json, empty before the runtime launches. */
        fun manifest(): Map<String, Any?> = host.manifest()

        /** The next launch's selection, the last stable one, and whether the next launch awaits verification. */
        fun activeUpdateState(): Map<String, Any?> = host.selections()

        fun getInstallProgress(): String? = host.getInstallProgress()

        fun getLastInstallReport(): String? = host.getLastInstallReport()

        val isDebugBuild get() = BuildConfig.DEBUG
        val installId get() = host.installId

        fun getStorageItem(key: String) = host.getStorageItem(key)

        fun setStorageItem(
            key: String,
            value: String?,
        ) = host.setStorageItem(key, value)

        fun takeUpdateEvents() = host.takeUpdateEvents()

        fun launchReport() = host.launchReport()

        fun setCohort(value: String) = host.setCohort(NativeUpdateChecker.normalizeAndValidateCohort(value))

        /** Lets the bundles in the crash history install again. */
        fun clearCrashHistory(): Boolean = host.clearCrashHistory()

        suspend fun checkForUpdate(check: HotUpdaterCheckOptions): HotUpdaterUpdate? =
            checker.checkForUpdate(NativeCheckRequest(options, check))
    }

private class RuntimeUpdateHost(
    private val context: Context,
    private val options: HotUpdaterOptions,
    private val floor: String,
    artifactEntryPath: String,
) : QueuedUpdateCheckState {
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
    private val pluginStorage = KeyValueStorageService(environment.keyValueStorageFile(context))
    private val identity = InstallIdentityService.create(context)
    val installId get() = identity.getInstallId()

    override fun getStorageItem(key: String) = pluginStorage.getItem(key)

    override fun setStorageItem(
        key: String,
        value: String?,
    ) = pluginStorage.setItem(key, value)

    fun takeUpdateEvents() =
        NativeUpdateEventQueue(::getStorageItem, ::setStorageItem, build = {
            NativeUpdateEventQueue.buildOf(getAppVersion(), floor, getCohort())
        }).take()

    fun getInstallProgress() = storage.getInstallProgress()

    fun getLastInstallReport() = storage.getLastInstallReport()

    fun launchReport() = storage.notifyAppReady()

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
            installReportFile = environment.installReportFile(context),
            artifactEntry = ArtifactEntry(artifactEntryPath),
        )
    private val cohorts = CohortService(context)
    private val cache = ReleaseCatalogCacheService(environment.releaseCatalogCacheDirectory(context))
    private var launch: LaunchSelection? = null
    private var visibleLaunch = false
    private var firstContentShown = false
    private val crashWatch = RuntimeCrashWatch(File(environment.filesRoot(context), "bundle-store"), floor)
    private lateinit var recovery: PostCrashUpdateCheck

    private companion object {
        const val RECOVERY_REQUEST_KEY = "hot-updater/runtime-recovery-request"
        const val RECOVERY_STRATEGY_KEY = "hot-updater/runtime-recovery-strategy"
        const val RECOVERY_SERVER_KEY = "hot-updater/runtime-recovery-server"

        /** The native target of the last check, with the build it ran on: only that build checks after a crash with it. */
        const val RECOVERY_COMPATIBILITY_STORAGE_KEY = "hot-updater/runtime-recovery-compatibility-key"
    }

    fun configureRecovery(
        checker: NativeUpdateChecker,
        options: HotUpdaterOptions,
    ) {
        recovery =
            PostCrashUpdateCheck(
                ::getStorageItem,
                ::setStorageItem,
                whenUiShown = { it() },
                check = checker::checkForUpdate,
                isRestartProcess = { false },
                pendingBuild = floor,
                readRequest = {
                    readAtomicRecoveryRequest(options) ?: readLegacyRecoveryRequest(options)
                },
            )
    }

    private fun readAtomicRecoveryRequest(options: HotUpdaterOptions): NativeCheckRequest? =
        runCatching {
            val raw = getStorageItem(RECOVERY_REQUEST_KEY) ?: return null
            val json = org.json.JSONObject(raw)
            val strategy =
                HotUpdaterUpdateStrategy.values().find { it.value == json.optString("updateStrategy") }
                    ?: return null
            val nativeCompatibilityKey =
                json
                    .optString("nativeCompatibilityKey")
                    .takeIf { it.isNotEmpty() && json.optString("build") == floor }
            val server = json.optJSONObject("server")
            if (server != null) {
                val headersObj = server.optJSONObject("requestHeaders")
                val headers = headersObj?.keys()?.asSequence()?.associateWith { headersObj.getString(it) } ?: emptyMap()
                val timeout = server.optLong("requestTimeoutMillis").takeIf { it > 0 }
                NativeCheckRequest(
                    server.getString("baseURL"),
                    strategy,
                    headers,
                    requestTimeoutMillis = timeout ?: options.requestTimeoutMillis,
                    nativeCompatibilityKey = nativeCompatibilityKey,
                )
            } else {
                options.baseURL.takeIf { it.isNotEmpty() }?.let {
                    NativeCheckRequest(options, HotUpdaterCheckOptions(strategy, nativeCompatibilityKey = nativeCompatibilityKey))
                }
            }
        }.getOrNull()

    private fun readLegacyRecoveryRequest(options: HotUpdaterOptions): NativeCheckRequest? {
        val value = getStorageItem(RECOVERY_STRATEGY_KEY)
        return HotUpdaterUpdateStrategy.values().find { it.value == value }?.let { strategy ->
            val nativeCompatibilityKey = recoveryNativeCompatibilityKey()
            // The server a JavaScript check named, such as HotUpdater.init's, is kept
            // with its headers and wins; a host without a server has only that one.
            recoveryServer()?.let { (baseURL, headers, timeout) ->
                NativeCheckRequest(
                    baseURL,
                    strategy,
                    headers,
                    requestTimeoutMillis = timeout ?: options.requestTimeoutMillis,
                    nativeCompatibilityKey = nativeCompatibilityKey,
                )
            } ?: options.baseURL.takeIf { it.isNotEmpty() }?.let {
                NativeCheckRequest(options, HotUpdaterCheckOptions(strategy, nativeCompatibilityKey = nativeCompatibilityKey))
            }
        }
    }

    override fun recordRecoveryRequest(request: NativeCheckRequest) {
        val payload =
            org.json
                .JSONObject()
                .put("updateStrategy", request.updateStrategy.value)
                .put("build", floor)
        request.nativeCompatibilityKey?.let { payload.put("nativeCompatibilityKey", it) }
        if (request.baseURL != options.baseURL) {
            payload.put(
                "server",
                org.json
                    .JSONObject()
                    .put("baseURL", request.baseURL)
                    .put("requestHeaders", org.json.JSONObject(request.requestHeaders))
                    .put("requestTimeoutMillis", request.requestTimeoutMillis),
            )
        }
        setStorageItem(RECOVERY_REQUEST_KEY, payload.toString())
    }

    private fun recoveryNativeCompatibilityKey(): String? =
        runCatching {
            val recorded = org.json.JSONObject(getStorageItem(RECOVERY_COMPATIBILITY_STORAGE_KEY) ?: return null)
            recorded.getString("nativeCompatibilityKey").takeIf { recorded.optString("build") == floor }
        }.getOrNull()

    private fun recoveryServer(): Triple<String, Map<String, String>, Long?>? =
        runCatching {
            val server = org.json.JSONObject(getStorageItem(RECOVERY_SERVER_KEY) ?: return null)
            val headers = server.optJSONObject("requestHeaders")
            Triple(
                server.getString("baseURL"),
                headers?.keys()?.asSequence()?.associateWith { headers.getString(it) } ?: emptyMap(),
                server.optLong("requestTimeoutMillis").takeIf { it > 0 },
            )
        }.getOrNull()

    private fun consumeCrash() =
        crashWatch.consume()?.also {
            if (it.shouldRollback) recovery.clearPending() else recovery.markPending()
        }

    @Synchronized
    fun launchFile(
        newRuntime: Boolean = false,
        verifiesContent: Boolean = true,
    ): File? {
        if (newRuntime) {
            launch = null
            visibleLaunch = false
            firstContentShown = false
            crashWatch.disarm()
        }
        val selected = launch ?: storage.prepareLaunch(consumeCrash()).also { launch = it }
        if (verifiesContent && !visibleLaunch) {
            storage.markLaunchStarted(selected.launchedBundleId)
            crashWatch.arm(selected.launchedBundleId, selected.shouldRollbackOnCrash)
            visibleLaunch = true
            recovery.startIfPending()
        }
        return selected.launchedBundleId?.let { File(selected.bundleUrl) }
    }

    @Synchronized
    fun endRuntime() {
        if (visibleLaunch && !firstContentShown) launch?.let { storage.clearLaunchStarted(it.launchedBundleId) }
        crashWatch.disarm()
        visibleLaunch = false
        firstContentShown = false
        launch = null
    }

    @Synchronized
    fun rejectFailedLaunch(file: File): Boolean {
        val failed = launch ?: return false
        val id = failed.launchedBundleId ?: return false
        if (!visibleLaunch || firstContentShown || !failed.shouldRollbackOnCrash || File(failed.bundleUrl) != file) return false
        if (!crashWatch.reject(id)) return false
        launch = null
        visibleLaunch = false
        crashWatch.disarm()
        return true
    }

    @Synchronized
    fun recoverToEmbedded(verifiesContent: Boolean = true) {
        val failedId = launch?.launchedBundleId
        crashWatch.disarm()
        val selection = storage.recoverToEmbedded(failedId)
        launch = selection
        visibleLaunch = verifiesContent
        firstContentShown = false
        if (verifiesContent) {
            storage.markLaunchStarted(null)
            crashWatch.arm(null, false)
            recovery.startIfPending()
        }
    }

    @Synchronized
    fun markLaunchCompleted() {
        if (!visibleLaunch || firstContentShown) return
        launch?.let {
            firstContentShown = true
            storage.markLaunchCompleted(it.launchedBundleId)
            crashWatch.arm(it.launchedBundleId, false)
        }
    }

    @Synchronized
    override fun getBundleId(): String? {
        launch?.let { return it.launchedBundleId }
        storage.settlePreviousLaunch(::consumeCrash)
        return storage.peekLaunchBundleId()
    }

    @Synchronized
    fun readAsset(path: String): ByteArray =
        storage.readAsset(checkNotNull(launch) { "The runtime has not launched." }.launchedBundleId, path)

    @Synchronized
    fun manifest(): Map<String, Any?> = launch?.let { storage.getManifestForBundle(it.launchedBundleId) } ?: emptyMap()

    fun selections(): Map<String, Any?> = storage.getActiveUpdateState()

    fun setCohort(cohort: String) = cohorts.setCohort(cohort)

    fun clearCrashHistory() = storage.clearCrashHistory()

    fun runtimeState(): HotUpdaterRuntimeState {
        val bundle = getBundleId()
        val state = storage.getActiveUpdateState()
        val active = state["activeSelection"] as? Map<*, *>
        val running = state["runningSelection"] as? Map<*, *>
        val receipt = running?.takeIf { bundle != null && it["bundleId"] == bundle }
        return HotUpdaterRuntimeState(
            bundleId = bundle ?: floor,
            minBundleId = floor,
            releaseId = receipt?.get("releaseId") as? String,
            releaseLabel = releaseLabel(receipt?.get("label")),
            activeReleaseId = active?.get("releaseId") as? String,
            channel =
                (active?.get("channel") as? String)?.takeIf { it.isNotEmpty() }
                    ?: preferences.getItem("HotUpdaterChannel")?.takeIf { it.isNotEmpty() }
                    ?: getDefaultChannel(),
            defaultChannel = getDefaultChannel(),
            cohort = getCohort(),
            appVersion = getAppVersion(),
            fingerprintHash = getFingerprintHash(),
            launchStatus = storage.notifyAppReady()["status"] as String,
            crashHistory = getCrashHistory(),
        )
    }

    override fun getAppVersion() = NativeBuildValues.getAppVersion(context)

    override fun getMinBundleId() = floor

    override fun getFingerprintHash() = environment.fingerprintHash(context)

    override fun getDefaultChannel() = environment.defaultChannel(context)

    override fun getChannel() =
        getActiveUpdateState().activeSelection?.channel?.takeIf { it.isNotEmpty() }
            ?: preferences.getItem("HotUpdaterChannel")?.takeIf { it.isNotEmpty() }
            ?: getDefaultChannel()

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
            nativeCompatibilityKey,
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
