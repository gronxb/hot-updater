@file:OptIn(HotUpdaterTestingApi::class)

package com.margelo.nitro.hotupdater

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.view.Choreographer
import androidx.fragment.app.FragmentActivity
import com.hotupdater.HotUpdaterCheckOptions
import com.hotupdater.HotUpdaterClient
import com.hotupdater.HotUpdaterOptions
import com.hotupdater.HotUpdaterUpdate
import com.hotupdater.HotUpdaterUpdateStatus
import com.hotupdater.HotUpdaterUpdateStrategy
import com.margelo.nitro.core.Promise
import com.margelo.nitro.renderer.ActivityAttachment
import com.margelo.nitro.renderer.AndroidHost
import com.margelo.nitro.renderer.OTAAssetProvider
import com.margelo.nitro.renderer.OTAAssetRegistry
import com.margelo.nitro.renderer.OTABitmapAsset
import com.margelo.nitroui.runtime.NitroActivity
import com.margelo.nitroui.runtime.NitroActivityInitializer
import com.margelo.nitroui.runtime.OTABundleDescriptor
import com.margelo.nitroui.runtime.OTABundleProvider
import org.json.JSONObject
import java.io.File
import java.util.concurrent.CountDownLatch

/**
 * Hot Updater for a Nitro UI host. [HotUpdaterActivityInitializer] calls
 * [register] automatically for every [NitroActivity]; apps may also call
 * [register] explicitly before `super.onCreate`. JavaScript passes the server
 * to `HotUpdater.init`.
 */
object HotUpdater {
    internal const val TAG = "HotUpdaterNitro"
    private val mainHandler = Handler(Looper.getMainLooper())

    /**
     * When `true`, Hot Updater holds OTA launch verification until
     * [confirmLaunch] (or JS `HotUpdater.confirmLaunch()`) is called instead of
     * automatically confirming after the default 500ms frame window.
     */
    @JvmStatic
    var manualLaunchConfirmation: Boolean
        get() = HotUpdaterOTAProvider.manualLaunchConfirmation
        set(value) = HotUpdaterOTAProvider.setManualLaunchConfirmation(value, fromJS = false)

    /**
     * Explicitly marks the running OTA bundle as healthy and verified.
     * Safe to call multiple times or when running the embedded bundle.
     */
    @JvmStatic
    fun confirmLaunch() = HotUpdaterOTAProvider.confirmLaunch()

    /**
     * Registers Hot Updater as Nitro UI's OTA bundle and asset provider.
     * Idempotent so Activity recreation does not advance Nitro UI's boot generation.
     */
    @JvmStatic
    fun register(context: Context) {
        HotUpdaterBridge.attach(context)
        if (NitroActivity.otaBundleProvider !== HotUpdaterOTAProvider) {
            NitroActivity.otaBundleProvider = HotUpdaterOTAProvider
        }
        if (OTAAssetRegistry.provider !== HotUpdaterAssetProvider) {
            OTAAssetRegistry.provider = HotUpdaterAssetProvider
        }
    }

    /** Asks the attached NitroActivity for a new runtime, which resolves its bundle again. */
    internal fun reload() {
        checkNotNull(AndroidHost.reload) { "Nitro UI Activity is not attached." }
        mainHandler.post { AndroidHost.reload?.invoke() }
    }
}

/** Resolves OTA-delivered bitmaps and fonts from the active bundle's `assets/` directory. */
internal object HotUpdaterAssetProvider : OTAAssetProvider {
    private data class Snapshot(
        val images: Map<String, Map<Int, File>>,
        val fonts: Map<String, File>,
    )

    private val imageExtensions = setOf("png", "jpg", "jpeg", "webp")
    private val fontExtensions = setOf("ttf", "otf")

    @Volatile
    private var snapshot = Snapshot(emptyMap(), emptyMap())

    fun setBundleDirectory(directory: File?) {
        snapshot = scan(directory)
    }

    override fun resolveImage(
        name: String,
        displayScale: Int,
    ): OTABitmapAsset? {
        val variants = snapshot.images[name] ?: return null
        for (scale in preferredScales(displayScale)) {
            val file = variants[scale]
            if (file != null) return OTABitmapAsset(file, scale)
        }
        return null
    }

    override fun hasImage(name: String): Boolean = snapshot.images.containsKey(name)

    override fun resolveFont(name: String): File? = snapshot.fonts[name]

    private fun preferredScales(displayScale: Int): IntArray =
        when {
            displayScale >= 3 -> intArrayOf(3, 2, 1)
            displayScale == 2 -> intArrayOf(2, 1, 3)
            else -> intArrayOf(1, 2, 3)
        }

    private fun scan(directory: File?): Snapshot {
        val assetsDir = directory?.let { File(it, "assets") }
        val files = assetsDir?.listFiles() ?: return Snapshot(emptyMap(), emptyMap())
        val images = mutableMapOf<String, MutableMap<Int, File>>()
        val fonts = mutableMapOf<String, File>()
        for (file in files) {
            if (!file.isFile) continue
            val ext = file.extension.lowercase()
            val stem = file.nameWithoutExtension
            when {
                ext in imageExtensions -> {
                    val parsed = parseScaledAssetName(stem)
                    if (parsed != null) {
                        images.getOrPut(parsed.first) { mutableMapOf() }[parsed.second] = file
                    } else {
                        images.getOrPut(stem) { mutableMapOf() }[1] = file
                    }
                }
                ext in fontExtensions -> {
                    fonts[stem] = file
                }
            }
        }
        return Snapshot(images, fonts)
    }

    private fun parseScaledAssetName(stem: String): Pair<String, Int>? {
        if (stem.length <= 3 || !stem.endsWith("x")) return null
        if (stem[stem.length - 3] != '@') return null
        val scale = stem[stem.length - 2].digitToIntOrNull() ?: return null
        if (scale !in 1..3) return null
        return stem.substring(0, stem.length - 3) to scale
    }
}

internal object HotUpdaterOTAProvider : OTABundleProvider {
    private const val CANONICAL_SOURCE_URL = "app:///main.hbc"

    // Wait past the first rendered frame so React initial render, effects, and
    // OTABundleProvider's main-Looper UncaughtErrorReporter dispatch run before
    // the OTA bundle is marked verified.
    private const val LAUNCH_CONFIRMATION_DELAY_MS = 500L
    private val mainHandler = Handler(Looper.getMainLooper())

    // Main thread only: Nitro UI resolves bundles, recovers from start failures,
    // and notifies foreground launches on the main Looper.
    private var nativeManualLaunchConfirmation = false
    private var jsManualLaunchConfirmation: Boolean? = null
    private var runtimeStarts = 0
    private var fallbackStart = false
    private var pendingFallbackReload = false
    private var pendingEmbeddedFallback = false
    private var bootGeneration = 0L
    private var activeBundle: OTABundleDescriptor? = null
    private var launchConfirmed = false
    private var recoveryReloadRequested = false
    private var foregroundNotified = false
    private var pendingFrameCallback: Choreographer.FrameCallback? = null
    private var pendingConfirmation: Runnable? = null
    private var pendingReloadAttachment: ActivityAttachment? = null

    val manualLaunchConfirmation: Boolean
        get() = runOnMain { effectiveManualLaunchConfirmation }

    private val effectiveManualLaunchConfirmation: Boolean
        get() = jsManualLaunchConfirmation ?: nativeManualLaunchConfirmation

    private fun <T> runOnMain(block: () -> T): T {
        if (Looper.myLooper() == Looper.getMainLooper()) {
            return block()
        }
        var result: T? = null
        var failure: Throwable? = null
        val latch = CountDownLatch(1)
        val posted =
            mainHandler.post {
                try {
                    result = block()
                } catch (t: Throwable) {
                    failure = t
                } finally {
                    latch.countDown()
                }
            }
        check(posted) { "Main Looper is not accepting tasks." }
        latch.await()
        failure?.let { throw it }
        @Suppress("UNCHECKED_CAST")
        return result as T
    }

    private fun cancelPendingConfirmation() {
        pendingFrameCallback?.let { Choreographer.getInstance().removeFrameCallback(it) }
        pendingFrameCallback = null
        pendingConfirmation?.let { mainHandler.removeCallbacks(it) }
        pendingConfirmation = null
    }

    private fun beginBootState(bundle: OTABundleDescriptor?) {
        cancelPendingConfirmation()
        pendingReloadAttachment = null
        bootGeneration += 1
        activeBundle = bundle
        launchConfirmed = false
        recoveryReloadRequested = false
        foregroundNotified = false
        jsManualLaunchConfirmation = null
    }

    private fun scheduleAutomaticConfirmation(generation: Long) {
        cancelPendingConfirmation()
        // Defer confirmation past the first frame and a short startup window so
        // uncaught React render or effect errors posted by UncaughtErrorReporter
        // roll back before the OTA bundle is marked verified.
        val frameCallback =
            Choreographer.FrameCallback {
                pendingFrameCallback = null
                if (
                    generation != bootGeneration ||
                    launchConfirmed ||
                    recoveryReloadRequested ||
                    effectiveManualLaunchConfirmation
                ) {
                    return@FrameCallback
                }
                val runnable =
                    Runnable {
                        pendingConfirmation = null
                        if (
                            generation != bootGeneration ||
                            launchConfirmed ||
                            recoveryReloadRequested ||
                            effectiveManualLaunchConfirmation
                        ) {
                            return@Runnable
                        }
                        confirmLaunchInternal()
                    }
                pendingConfirmation = runnable
                mainHandler.postDelayed(runnable, LAUNCH_CONFIRMATION_DELAY_MS)
            }
        pendingFrameCallback = frameCallback
        Choreographer.getInstance().postFrameCallback(frameCallback)
    }

    fun setManualLaunchConfirmation(
        enabled: Boolean,
        fromJS: Boolean,
    ) = runOnMain {
        if (fromJS) {
            jsManualLaunchConfirmation = enabled
        } else {
            nativeManualLaunchConfirmation = enabled
        }
        if (effectiveManualLaunchConfirmation) {
            cancelPendingConfirmation()
        } else if (
            foregroundNotified &&
            !launchConfirmed &&
            !recoveryReloadRequested &&
            activeBundle?.isOTA == true &&
            pendingFrameCallback == null &&
            pendingConfirmation == null
        ) {
            scheduleAutomaticConfirmation(bootGeneration)
        }
    }

    fun confirmLaunch() =
        runOnMain {
            cancelPendingConfirmation()
            if (launchConfirmed || recoveryReloadRequested) return@runOnMain
            confirmLaunchInternal()
        }

    private fun triggerRecoveryReload(generation: Long) {
        if (generation != bootGeneration) return
        val reload = AndroidHost.reload
        if (reload != null) {
            pendingReloadAttachment = null
            reload.invoke()
            return
        }
        // If an Activity configuration change detached AndroidHost before the
        // uncaught error drained, defer the reload until the recreated Activity attaches.
        val attachment =
            object : ActivityAttachment {
                override fun onActivityAttached(activity: FragmentActivity) {
                    if (pendingReloadAttachment !== this) return
                    pendingReloadAttachment = null
                    if (generation != bootGeneration) return
                    mainHandler.post { AndroidHost.reload?.invoke() }
                }

                override fun onActivityDetached() {}
            }
        pendingReloadAttachment = attachment
        AndroidHost.register(attachment)
    }

    override fun resolveBundle(embeddedAssetName: String): OTABundleDescriptor? {
        runtimeStarts += 1
        fallbackStart = pendingFallbackReload
        pendingFallbackReload = false
        pendingEmbeddedFallback = false
        val client = HotUpdaterBridge.configuredClient()
        val file = client.beginRuntime()
        HotUpdaterAssetProvider.setBundleDirectory(file?.parentFile)
        if (file == null) {
            beginBootState(null)
            return null
        }
        val descriptor =
            OTABundleDescriptor(
                filePath = file.absolutePath,
                sourceURL = CANONICAL_SOURCE_URL,
                isOTA = true,
            )
        beginBootState(descriptor)
        return descriptor
    }

    override fun handleLaunchFailure(
        bundle: OTABundleDescriptor,
        error: Throwable,
    ): OTABundleDescriptor? {
        val filePath = bundle.filePath ?: return null
        val client = HotUpdaterBridge.configuredClient()
        if (!client.rejectFailedLaunch(File(filePath))) {
            // Already-verified or second-hop OTA failure: let willBootEmbedded() force recovery to embedded.
            return null
        }
        fallbackStart = true
        val fallback = client.beginRuntime()
        HotUpdaterAssetProvider.setBundleDirectory(fallback?.parentFile)
        pendingEmbeddedFallback = fallback == null
        if (fallback == null) {
            beginBootState(null)
            return null
        }
        val descriptor =
            OTABundleDescriptor(
                filePath = fallback.absolutePath,
                sourceURL = CANONICAL_SOURCE_URL,
                isOTA = true,
            )
        beginBootState(descriptor)
        return descriptor
    }

    override fun willBootEmbedded() {
        HotUpdaterAssetProvider.setBundleDirectory(null)
        if (!pendingEmbeddedFallback) {
            fallbackStart = true
            HotUpdaterBridge.configuredClient().recoverToEmbedded()
        }
        pendingEmbeddedFallback = false
        beginBootState(null)
    }

    private fun confirmLaunchInternal() {
        val client = HotUpdaterBridge.configuredClientOrNull() ?: return
        client.markLaunchCompleted()
        launchConfirmed = true
        when {
            fallbackStart -> Log.i(HotUpdater.TAG, "Started fallback Nitro UI runtime after failed bundle")
            runtimeStarts > 1 -> Log.i(HotUpdater.TAG, "Reloaded Nitro UI release runtime")
        }
        fallbackStart = false
    }

    override fun notifyForegroundLaunch(bundle: OTABundleDescriptor) {
        foregroundNotified = true
        if (!bundle.isOTA) {
            cancelPendingConfirmation()
            if (!launchConfirmed) confirmLaunchInternal()
            return
        }
        if (launchConfirmed || recoveryReloadRequested) return
        if (effectiveManualLaunchConfirmation) {
            cancelPendingConfirmation()
            return
        }
        scheduleAutomaticConfirmation(bootGeneration)
    }

    override fun reportUncaughtError(
        source: String,
        message: String,
    ) {
        Log.e(HotUpdater.TAG, "Uncaught Nitro UI error ($source): $message")
        val bundle = activeBundle ?: return
        if (launchConfirmed || recoveryReloadRequested || !bundle.isOTA) return
        val client = HotUpdaterBridge.configuredClient()
        // Only roll back an unverified OTA on its first launch. Already-verified
        // stable bundles return false from rejectFailedLaunch and must stay in place.
        val rejected = bundle.filePath?.let { client.rejectFailedLaunch(File(it)) } == true
        if (!rejected) return
        cancelPendingConfirmation()
        recoveryReloadRequested = true
        pendingFallbackReload = true
        val generation = bootGeneration
        mainHandler.post { triggerRecoveryReload(generation) }
    }
}

/** Only Hot Updater's E2E app replaces the process client. */
@RequiresOptIn(message = "Only Hot Updater's E2E app replaces the process client. An app uses HotUpdater.register(this).")
@Retention(AnnotationRetention.BINARY)
@Target(AnnotationTarget.CLASS)
annotation class HotUpdaterTestingApi

/**
 * The E2E app's client, which takes each launch's channel and signing key. An
 * app leaves the client to HotUpdater.register(this), which reads the manifest.
 */
@HotUpdaterTestingApi
object HotUpdaterBridge {
    @Volatile
    private var client: HotUpdaterClient? = null

    @Volatile
    private var applicationContext: Context? = null

    internal fun configuredClientOrNull(): HotUpdaterClient? =
        client ?: applicationContext?.let(::processClient)

    internal fun configuredClient(): HotUpdaterClient =
        configuredClientOrNull()
            ?: error("Call HotUpdater.register(this) before starting Nitro UI.")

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
}

/** Nitro UI runs it for each NitroActivity, registering Hot Updater's OTA providers before startup. */
object HotUpdaterActivityInitializer : NitroActivityInitializer {
    override fun onCreate(activity: NitroActivity) = HotUpdater.register(activity)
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

        override fun getManifest(): String = JSONObject(HotUpdaterBridge.configuredClient().manifest()).toString()

        override fun getActiveUpdateState(): String = JSONObject(HotUpdaterBridge.configuredClient().activeUpdateState()).toString()

        override fun setCohort(value: String) = HotUpdaterBridge.configuredClient().setCohort(value)

        override fun clearCrashHistory(): Boolean = HotUpdaterBridge.configuredClient().clearCrashHistory()

        override fun reload() = HotUpdater.reload()

        override fun setManualLaunchConfirmation(enabled: Boolean) =
            HotUpdaterOTAProvider.setManualLaunchConfirmation(enabled, fromJS = true)

        override fun confirmLaunch() = HotUpdaterOTAProvider.confirmLaunch()

        override fun resetChannel(): Promise<Boolean> = Promise.async { HotUpdaterBridge.configuredClient().resetChannel() }

        override fun checkForUpdate(
            strategy: UpdateStrategy,
            nativeCompatibilityKey: String?,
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
                    nativeCompatibilityKey,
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
