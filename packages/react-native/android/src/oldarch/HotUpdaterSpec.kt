package com.hotupdater

import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReadableMap

abstract class HotUpdaterSpec internal constructor(
    context: ReactApplicationContext,
) : ReactContextBaseJavaModule(context) {
    abstract fun updateBundle(
        params: ReadableMap,
        promise: Promise,
    )

    abstract fun installArtifact(
        params: ReadableMap,
        promise: Promise,
    )

    abstract fun acceptReleaseCatalog(params: ReadableMap): Boolean

    abstract fun getInstallProgress(): String?

    abstract fun getLastInstallReport(): String?

    abstract fun getActiveUpdateState(): String

    abstract fun getReleaseCatalogCache(
        partition: String,
        promise: Promise,
    )

    abstract fun setReleaseCatalogCache(
        partition: String,
        payload: String,
        promise: Promise,
    )

    abstract fun removeReleaseCatalogCache(
        partition: String,
        promise: Promise,
    )

    abstract fun isReleaseSelectionCurrent(params: ReadableMap): Boolean

    abstract fun commitReleaseSelection(
        params: ReadableMap,
        promise: Promise,
    )

    abstract fun reload(promise: Promise)

    abstract fun reloadProcess(promise: Promise)

    abstract fun notifyAppReady(): String

    abstract fun getCrashHistory(): String

    abstract fun clearCrashHistory(): Boolean

    abstract fun getBaseURL(): String?

    abstract fun setCohort(customId: String)

    abstract fun getCohort(): String

    abstract fun getBundleId(): String?

    abstract fun getManifest(): String

    abstract fun getInstallId(): String

    abstract fun getStorageItem(key: String): String?

    abstract fun setStorageItem(
        key: String,
        value: String?,
    )

    abstract fun takeNativeUpdateEvents(): String?

    abstract fun beginBackgroundTask(): Double

    abstract fun endBackgroundTask(taskId: Double)

    abstract fun resetChannel(promise: Promise)

    abstract fun resetChannelIfSelectionCurrent(
        params: ReadableMap,
        promise: Promise,
    )
}
