package com.hotupdater

import android.os.SystemClock
import org.json.JSONArray
import org.json.JSONObject
import kotlin.coroutines.cancellation.CancellationException

/** One serialized staging operation; its asset transfers can run in parallel. */
internal class InstallAttempt(
    private val bundleId: String,
    private val releaseId: String?,
    private val clock: () -> Long = SystemClock::elapsedRealtime,
) {
    private class Transfer(
        val path: String,
        val method: String,
        var bytes: Long? = null,
        var total: Long? = null,
        var outcome: String = "downloading",
    )

    private val started = clock()
    private val transfers = linkedMapOf<Pair<String, String>, Transfer>()
    private var phase = "downloading"
    private var plannedFiles: Set<String>? = null

    @Synchronized
    fun plan(paths: Set<String>) {
        plannedFiles = paths.toSet()
    }

    @Synchronized
    fun setPhase(value: String) {
        phase = value
    }

    @Synchronized
    fun begin(
        path: String,
        method: String,
    ) {
        phase = "downloading"
        transfers[path to method] = Transfer(path, method)
    }

    @Synchronized
    fun progress(
        path: String,
        method: String,
        value: DownloadProgress,
    ) {
        val transfer = transfers.getValue(path to method)
        transfer.bytes = value.transferredBytes
        transfer.total = value.transferTotalBytes
    }

    @Synchronized
    fun received(
        path: String,
        method: String,
        size: Long,
    ) {
        val transfer = transfers.getValue(path to method)
        transfer.bytes = transfer.bytes?.coerceAtLeast(size) ?: size
        transfer.outcome = "downloaded"
        phase = "verifying"
    }

    @Synchronized
    fun settle(
        path: String,
        method: String,
        applied: Boolean,
    ) {
        transfers[path to method]?.outcome = if (applied) "applied" else "failed"
    }

    private fun contents(): JSONObject {
        // A downloader which has not reported its bytes contributes an unknown
        // amount, even if the other concurrent downloads have all finished.
        val bytes = if (transfers.values.all { it.bytes != null }) transfers.values.sumOf { it.bytes!! } else null
        return JSONObject().apply {
            put("bundleId", bundleId)
            put("releaseId", releaseId ?: JSONObject.NULL)
            put("downloadedBytes", bytes ?: JSONObject.NULL)
            put(
                "transfers",
                JSONArray().apply {
                    for (transfer in transfers.values) {
                        put(
                            JSONObject().apply {
                                put("path", transfer.path)
                                put("method", transfer.method)
                                put("downloadedBytes", transfer.bytes ?: JSONObject.NULL)
                                put("totalBytes", transfer.total ?: JSONObject.NULL)
                                put("outcome", transfer.outcome)
                            },
                        )
                    }
                },
            )
        }
    }

    @Synchronized
    fun snapshot(): String =
        contents()
            .apply {
                put("phase", if (transfers.values.any { it.outcome == "downloading" }) "downloading" else phase)
                // A later fallback can revise this estimate. Unknown lengths or
                // any planned payload which has not started keep it indeterminate.
                val paths = plannedFiles
                val totals = transfers.values.map { if (it.outcome == "failed") it.bytes else it.total }
                val activePaths = transfers.values.filter { it.outcome != "failed" }.mapTo(mutableSetOf()) { it.path }
                val known = paths != null && activePaths.containsAll(paths)
                val total = if (known && totals.all { it != null }) totals.sumOf { it!! } else null
                put("totalBytes", total ?: JSONObject.NULL)
            }.toString()

    @Synchronized
    fun finish(
        result: UpdateBundleResult?,
        failure: Exception?,
    ): String {
        transfers.values.filter { it.outcome == "downloading" || it.outcome == "downloaded" }.forEach { it.outcome = "failed" }
        return contents()
            .apply {
                put("outcome", if (failure == null) "staged" else "failed")
                put("durationMs", (clock() - started).coerceAtLeast(0))
                val patchFallback =
                    result?.patchFallback ?: transfers.values.any {
                        it.method == "bsdiff" && it.outcome == "failed" && transfers.containsKey(it.path to "file")
                    }
                put("patchFallback", patchFallback)
                if (failure != null) {
                    val info = (failure as? HotUpdaterException)?.failure
                    val reason = info?.reason
                    val errorPhase =
                        when (reason) {
                            UpdateFailureReason.SIGNATURE, UpdateFailureReason.HASH_MISMATCH, UpdateFailureReason.PATCH,
                            UpdateFailureReason.EXTRACT,
                            -> "verifying"
                            UpdateFailureReason.HTTP, UpdateFailureReason.NETWORK -> "downloading"
                            UpdateFailureReason.STORAGE -> "staging"
                            else -> phase
                        }
                    val code =
                        when {
                            failure is CancellationException || info?.transport == UpdateFailureTransport.CANCELLED -> "CANCELLED"
                            failure is StaleReleaseSelectionException -> "SUPERSEDED"
                            else -> if (reason == UpdateFailureReason.SIGNATURE) "SIGNATURE_INVALID" else reason?.name ?: "UNKNOWN"
                        }
                    put("error", JSONObject().put("phase", errorPhase).put("code", code))
                }
            }.toString()
    }
}
