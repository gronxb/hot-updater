package com.hotupdater

import android.util.Log
import androidx.core.util.AtomicFile
import org.json.JSONObject
import java.io.File

/** Publish a complete candidate before installing the signal and Java exception observers. */
internal class RuntimeCrashWatch(
    private val directory: File,
    private val build: String,
) {
    private val marker = File(directory, "recovery-crash-marker.json")

    // Staging may clean the whole bundle store while this runtime is still running.
    private val candidate = AtomicFile(File(directory.parentFile, "hot-updater-recovery-launch.json"))
    private val slot = RuntimeCrashMonitor.registerPaths(candidate.baseFile.absolutePath, marker.absolutePath)

    fun consume(): PendingCrashRecovery? {
        if (!marker.exists()) return null
        return try {
            val json = JSONObject(marker.readText())
            if (json.optString("build") == build) PendingCrashRecovery.fromJson(json) else null
        } catch (error: Exception) {
            Log.w("HotUpdaterRecovery", "Could not read the previous crash marker", error)
            null
        } finally {
            marker.delete()
        }
    }

    fun disarm() = RuntimeCrashMonitor.disarm(slot)

    fun arm(
        bundleId: String?,
        shouldRollback: Boolean,
    ) {
        if ((directory.isDirectory || directory.mkdirs()) && write(candidate, bundleId, shouldRollback)) {
            RuntimeCrashMonitor.watch(slot)
        } else {
            disarm()
        }
    }

    fun reject(bundleId: String) = write(AtomicFile(marker), bundleId, true)

    private fun write(
        file: AtomicFile,
        bundleId: String?,
        shouldRollback: Boolean,
    ): Boolean =
        try {
            val bytes =
                JSONObject()
                    .put("build", build)
                    .put("bundleId", bundleId ?: JSONObject.NULL)
                    .put("shouldRollback", shouldRollback)
                    .toString()
                    .toByteArray(Charsets.UTF_8)
            val stream = file.startWrite()
            try {
                stream.write(bytes)
                file.finishWrite(stream)
            } catch (error: Exception) {
                file.failWrite(stream)
                throw error
            }
            true
        } catch (error: Exception) {
            Log.w("HotUpdaterRecovery", "Could not persist the current launch", error)
            false
        }
}

internal object RuntimeCrashMonitor {
    init {
        System.loadLibrary("hotupdater_runtime_recovery")
    }

    external fun registerPaths(
        candidate: String,
        marker: String,
    ): Int

    external fun disarm(slot: Int)

    private external fun arm(slot: Int)

    private external fun onUncaught()

    private var installed = false

    @Synchronized
    fun watch(slot: Int) {
        if (slot < 0) return
        if (!installed) {
            val previous = Thread.getDefaultUncaughtExceptionHandler()
            if (previous != null) {
                Thread.setDefaultUncaughtExceptionHandler { thread, error ->
                    try {
                        onUncaught()
                    } finally {
                        previous.uncaughtException(thread, error)
                    }
                }
                installed = true
            }
        }
        arm(slot)
    }
}
