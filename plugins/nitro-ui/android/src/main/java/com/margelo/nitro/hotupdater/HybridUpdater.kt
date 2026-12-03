package com.margelo.nitro.hotupdater

import android.content.Context
import com.hotupdater.HotUpdaterCheckOptions
import com.hotupdater.HotUpdaterClient
import com.hotupdater.HotUpdaterOptions
import com.hotupdater.HotUpdaterUpdate
import com.hotupdater.HotUpdaterUpdateStatus
import com.hotupdater.HotUpdaterUpdateStrategy
import com.margelo.nitro.core.ArrayBuffer
import com.margelo.nitro.core.Promise
import org.json.JSONObject

object HotUpdaterBridge {
    @Volatile
    private var client: HotUpdaterClient? = null

    internal fun configuredClient(): HotUpdaterClient = checkNotNull(client) { "Configure HotUpdaterBridge before starting Nitro UI." }

    /** Create a client for the OTA layout emitted by nitroUI(). */
    fun makeClient(
        context: Context,
        options: HotUpdaterOptions,
    ): HotUpdaterClient = HotUpdaterClient(context, options, artifactEntryPath = "index.android.bundle")

    fun configure(client: HotUpdaterClient) {
        this.client = client
    }
}

class HybridUpdater : HybridUpdaterSpec() {
    companion object : HybridUpdaterSpec.Companion {
        override fun readAsset(path: String): Promise<ArrayBuffer> =
            Promise.async { ArrayBuffer.copy(HotUpdaterBridge.configuredClient().readAsset(path)) }

        override fun getPluginContext(): String {
            val client = HotUpdaterBridge.configuredClient()
            val state = client.runtimeState()
            return JSONObject()
                .put("baseURL", client.options.baseURL)
                .put("requestHeaders", JSONObject(client.options.requestHeaders))
                .put("requestTimeout", client.options.requestTimeoutMillis)
                .put("platform", "android")
                .put("isDebugBuild", client.isDebugBuild)
                .put("installId", client.installId)
                .put("appVersion", state.appVersion)
                .put("fingerprintHash", state.fingerprintHash)
                .put("minBundleId", state.minBundleId)
                .put("bundleId", state.bundleId)
                .put("releaseId", state.releaseId)
                .put("activeReleaseId", state.activeReleaseId)
                .put("channel", state.channel)
                .put("cohort", state.cohort)
                .put("launch", JSONObject(client.launchReport()))
                .toString()
        }

        override fun getInstallProgress(): String? = HotUpdaterBridge.configuredClient().getInstallProgress()

        override fun getLastInstallReport(): String? = HotUpdaterBridge.configuredClient().getLastInstallReport()

        override fun getPluginStorageItem(key: String): String? = HotUpdaterBridge.configuredClient().getStorageItem(key)

        override fun setPluginStorageItem(
            key: String,
            value: String?,
        ) = HotUpdaterBridge.configuredClient().setStorageItem(key, value)

        override fun takePluginEvents(): String? = HotUpdaterBridge.configuredClient().takeUpdateEvents()

        override fun getRuntimeState(): Promise<RuntimeState> =
            Promise.async {
                val state = HotUpdaterBridge.configuredClient().runtimeState()
                RuntimeState(
                    state.bundleId,
                    state.minBundleId,
                    state.releaseId,
                    state.releaseLabel?.toDouble(),
                    state.activeReleaseId,
                    state.channel,
                    state.defaultChannel,
                    state.cohort,
                    state.appVersion,
                    state.fingerprintHash,
                    state.launchStatus,
                    state.crashHistory.toTypedArray(),
                )
            }

        override fun setCohort(value: String): Promise<Unit> = Promise.async { HotUpdaterBridge.configuredClient().setCohort(value) }

        override fun resetChannel(): Promise<Boolean> = Promise.async { HotUpdaterBridge.configuredClient().resetChannel() }

        override fun checkForUpdate(
            strategy: UpdateStrategy,
            channel: String?,
        ): Promise<HybridUpdateSpec?> =
            Promise.async {
                val client = HotUpdaterBridge.configuredClient()
                val checkStrategy =
                    when (strategy) {
                        UpdateStrategy.APPVERSION -> HotUpdaterUpdateStrategy.APP_VERSION
                        UpdateStrategy.FINGERPRINT -> HotUpdaterUpdateStrategy.FINGERPRINT
                    }
                client.checkForUpdate(HotUpdaterCheckOptions(checkStrategy, channel))?.let(::HybridUpdate)
            }
    }
}

class HybridUpdate(
    private val update: HotUpdaterUpdate,
) : HybridUpdateSpec() {
    override val id get() = update.id
    override val releaseId get() = update.releaseId
    override val message get() = update.message
    override val transitionKind get() = update.transitionKind
    override val shouldForceUpdate get() = update.shouldForceUpdate
    override val status get() = if (update.status == HotUpdaterUpdateStatus.UPDATE) UpdateStatus.UPDATE else UpdateStatus.ROLLBACK

    override fun updateBundle(): Promise<Boolean> = Promise.async { update.updateBundle() }

    companion object : HybridUpdateSpec.Companion
}
