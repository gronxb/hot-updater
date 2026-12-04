@file:OptIn(HotUpdaterTestingApi::class)

package com.margelo.nitro.hotupdater

import android.app.Activity
import android.app.Application
import android.content.Context
import android.os.Bundle
import android.util.Log
import android.view.ViewTreeObserver
import com.hotupdater.HotUpdaterCheckOptions
import com.hotupdater.HotUpdaterClient
import com.hotupdater.HotUpdaterOptions
import com.hotupdater.HotUpdaterUpdate
import com.hotupdater.HotUpdaterUpdateStatus
import com.hotupdater.HotUpdaterUpdateStrategy
import com.margelo.nitro.core.Promise
import com.margelo.nitroui.runtime.NitroActivity
import com.margelo.nitroui.runtime.NitroActivityInitializer
import com.margelo.nitroui.runtime.NitroStartErrorListener
import org.json.JSONObject
import java.io.File
import java.lang.ref.WeakReference

/**
 * Hot Updater for a Nitro UI host. The app returns [bundle] from
 * `NitroActivity.releaseBundleFile()`; its JavaScript passes the server to
 * `HotUpdater.init`.
 */
object HotUpdater {
    private const val TAG = "HotUpdaterNitro"

    // Main thread only: Nitro UI selects bundles, reports start errors and
    // draws there. They name the start in the log lines below, which the E2E
    // harness also reads.
    private var runtimeStarts = 0
    private var fallbackStart: FallbackStart? = null

    private val rejectedBundles = mutableSetOf<String>()

    // Nitro UI keeps its runtime when a configuration change recreates the
    // Activity, and the new one selects no bundle, so this follows every
    // NitroActivity the app creates.
    private var reloadingActivity = WeakReference<NitroActivity>(null)
    private val hostingActivities =
        object : Application.ActivityLifecycleCallbacks {
            override fun onActivityCreated(activity: Activity, savedInstanceState: Bundle?) {
                (activity as? NitroActivity)?.let { reloadingActivity = WeakReference(it) }
            }

            override fun onActivityStarted(activity: Activity) = Unit

            override fun onActivityResumed(activity: Activity) = Unit

            override fun onActivityPaused(activity: Activity) = Unit

            override fun onActivityStopped(activity: Activity) = Unit

            override fun onActivitySaveInstanceState(activity: Activity, outState: Bundle) = Unit

            override fun onActivityDestroyed(activity: Activity) = Unit
        }
    private var followsActivities = false

    // A bundle that throws while it starts is rejected, which selects the
    // previous one. A reload requested during the report runs it in the same
    // process instead of stopping. A bundle that fails again after its
    // rejection wasn't rolled back, so the app stops instead of reloading it.
    private val startErrors =
        NitroStartErrorListener { activity, bundle, _ ->
            if (bundle != null &&
                HotUpdaterBridge.processClient(activity).rejectFailedLaunch(bundle) &&
                rejectedBundles.add(bundle.absolutePath)
            ) {
                fallbackStart = FallbackStart.RELOAD_REQUESTED
                activity.reloadRuntime()
            }
        }

    /**
     * The bundle a new runtime runs, or null for the embedded one. Each call
     * starts a launch the SDK confirms when the Activity next draws. If Nitro
     * UI reports that it failed to start, the SDK rejects it and reloads Nitro
     * UI with the previous bundle.
     */
    @JvmStatic
    fun bundle(activity: Activity): File? {
        val client = HotUpdaterBridge.processClient(activity)
        (activity as? NitroActivity)?.let { reloadingActivity = WeakReference(it) }
        if (!followsActivities) {
            followsActivities = true
            activity.application.registerActivityLifecycleCallbacks(hostingActivities)
        }
        if (startErrors !in NitroActivity.startErrorListeners) NitroActivity.startErrorListeners += startErrors
        // A fallback draws with the start it replaces, whose listener is already waiting.
        if (fallbackStart == FallbackStart.RELOAD_REQUESTED) {
            fallbackStart = FallbackStart.RUNNING
            return client.beginRuntime()
        }
        fallbackStart = null
        runtimeStarts += 1
        val file = client.beginRuntime()
        confirmOnFirstDraw(activity, client)
        return file
    }

    private enum class FallbackStart {
        RELOAD_REQUESTED,
        RUNNING,
    }

    /** Asks the NitroActivity created last for a new runtime, which selects its bundle again. */
    internal fun reload() {
        val activity = checkNotNull(reloadingActivity.get()) { "Return HotUpdater.bundle(this) from releaseBundleFile()." }
        activity.runOnUiThread { activity.reloadRuntime() }
    }

    private fun confirmOnFirstDraw(
        activity: Activity,
        client: HotUpdaterClient,
    ) {
        val view = activity.window?.decorView ?: return
        view.viewTreeObserver.addOnPreDrawListener(
            object : ViewTreeObserver.OnPreDrawListener {
                override fun onPreDraw(): Boolean {
                    if (view.viewTreeObserver.isAlive) view.viewTreeObserver.removeOnPreDrawListener(this)
                    client.markLaunchCompleted()
                    when {
                        fallbackStart == FallbackStart.RUNNING -> Log.i(TAG, "Started fallback Nitro UI runtime after failed bundle")
                        runtimeStarts > 1 -> Log.i(TAG, "Reloaded Nitro UI release runtime")
                    }
                    return true
                }
            },
        )
    }
}

/** Only Hot Updater's E2E app replaces the process client. */
@RequiresOptIn(message = "Only Hot Updater's E2E app replaces the process client. An app returns HotUpdater.bundle(this).")
@Retention(AnnotationRetention.BINARY)
@Target(AnnotationTarget.CLASS)
annotation class HotUpdaterTestingApi

/**
 * The E2E app's client, which takes each launch's channel and signing key. An
 * app leaves the client to HotUpdater.bundle(this), which reads the manifest.
 */
@HotUpdaterTestingApi
object HotUpdaterBridge {
    @Volatile
    private var client: HotUpdaterClient? = null

    @Volatile
    private var applicationContext: Context? = null

    internal fun configuredClient(): HotUpdaterClient =
        client ?: processClient(
            checkNotNull(applicationContext) { "Return HotUpdater.bundle(this) from releaseBundleFile()." },
        )

    internal fun attach(context: Context) {
        applicationContext = context.applicationContext
    }

    @Synchronized
    internal fun processClient(context: Context): HotUpdaterClient =
        client ?: makeClient(
            context.applicationContext,
            // JavaScript supplies the server with each check (HotUpdater.init).
            HotUpdaterOptions(baseURL = "", bundleAssetName = "main.js"),
        ).also { client = it }

    /** Create a client for the OTA layout emitted by nitroUI(). */
    fun makeClient(
        context: Context,
        options: HotUpdaterOptions,
    ): HotUpdaterClient = HotUpdaterClient(context, options, artifactEntryPath = "index.android.bundle")

    /** Register the process client before Nitro UI starts, to replace the default one. */
    fun configure(client: HotUpdaterClient) {
        this.client = client
    }

    // A Debug build loads JavaScript from the dev server without asking for a release bundle.}

/** Nitro UI runs it for each NitroActivity, including a Debug one that starts from the dev server without [HotUpdater.bundle]. */
object HotUpdaterActivityInitializer : NitroActivityInitializer {
    override fun onCreate(activity: NitroActivity) = HotUpdaterBridge.attach(activity)
}

class HybridUpdater : HybridUpdaterSpec() {
    companion object : HybridUpdaterSpec.Companion {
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

        override fun getRuntimeState(): RuntimeState {
            val client = HotUpdaterBridge.configuredClient()
            val state = client.runtimeState()
            return RuntimeState(
                state.bundleId,
                state.minBundleId,
                state.releaseId,
                state.releaseLabel?.toDouble(),
                state.activeReleaseId,
                state.channel,
                state.defaultChannel,
                state.cohort,
                client.installId,
                state.appVersion,
                state.fingerprintHash,
                state.launchStatus,
                state.crashHistory.toTypedArray(),
            )
        }

        override fun setCohort(value: String) = HotUpdaterBridge.configuredClient().setCohort(value)

        override fun clearCrashHistory(): Boolean = HotUpdaterBridge.configuredClient().clearCrashHistory()

        override fun reload() = HotUpdater.reload()

        override fun resetChannel(): Promise<Boolean> = Promise.async { HotUpdaterBridge.configuredClient().resetChannel() }

        override fun checkForUpdate(
            strategy: UpdateStrategy,
            channel: String?,
        ): Promise<HybridUpdateSpec?> = check(HotUpdaterCheckOptions(strategy.native(), channel))

        override fun checkForUpdateFrom(
            baseURL: String,
            requestHeaders: String,
            requestTimeout: Double,
            strategy: UpdateStrategy,
            channel: String?,
        ): Promise<HybridUpdateSpec?> =
            check(
                HotUpdaterCheckOptions(
                    strategy.native(),
                    channel,
                    headers(requestHeaders),
                    requestTimeout.toLong(),
                    baseURL,
                ),
            )

        override fun checkForUpdateOnNativeTarget(
            strategy: UpdateStrategy,
            nativeTarget: String?,
            channel: String?,
            baseURL: String?,
            requestHeaders: String?,
            requestTimeout: Double?,
        ): Promise<HybridUpdateSpec?> =
            check(
                HotUpdaterCheckOptions(
                    strategy.native(),
                    channel,
                    requestHeaders?.let { headers(it) } ?: emptyMap(),
                    requestTimeout?.toLong(),
                    baseURL,
                    nativeTarget,
                ),
            )

        private fun headers(json: String): Map<String, String> {
            val headers = runCatching { JSONObject(json) }.getOrNull() ?: return emptyMap()
            return headers.keys().asSequence().associateWith { headers.getString(it) }
        }

        private fun UpdateStrategy.native() =
            when (this) {
                UpdateStrategy.APPVERSION -> HotUpdaterUpdateStrategy.APP_VERSION
                UpdateStrategy.FINGERPRINT -> HotUpdaterUpdateStrategy.FINGERPRINT
            }

        private fun check(options: HotUpdaterCheckOptions): Promise<HybridUpdateSpec?> =
            Promise.async { HotUpdaterBridge.configuredClient().checkForUpdate(options)?.let(::HybridUpdate) }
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
