package com.hotupdater

/** Which Release catalog an update check reads: the app version's or the fingerprint's. */
enum class HotUpdaterUpdateStrategy(
    internal val value: String,
    internal val releaseStrategy: ReleaseStrategy,
) {
    APP_VERSION("appVersion", ReleaseStrategy.APP_VERSION),
    FINGERPRINT("fingerprint", ReleaseStrategy.FINGERPRINT),
}

/** Whether an update moves the app forward or rolls it back. */
enum class HotUpdaterUpdateStatus {
    UPDATE,
    ROLLBACK,
}

/** Server, request defaults and storage namespace for one native runtime. */
open class RuntimeClientOptions
    constructor(
        /**
         * The update server's absolute HTTP(S) URL. Empty when each check
         * supplies its own, as the app's JavaScript does.
         */
        val baseURL: String,
        /** Sent with every request; a check's own headers override them. */
        val requestHeaders: Map<String, String> = emptyMap(),
        /** Each request's timeout, unless a check sets its own. */
        val requestTimeoutMillis: Long = 5_000,
        /** Isolates the state of this runtime by name. */
        val name: String = HotUpdaterInstanceEnvironment.MAIN_NAME,
        /**
         * The default channel the instance's build ships with, before any
         * runtime switch; null reads the manifest's `com.hotupdater.CHANNEL`,
         * then `production`. It is part of the storage key, so it must not
         * change after the first launch. A check can select another channel.
         */
        val channel: String? = null,
        /**
         * The fingerprint hash of the fingerprint strategy; null reads the
         * fingerprint the build embedded, and without one the instance uses
         * the appVersion strategy's storage key.
         */
        val fingerprintHash: String? = null,
        /**
         * The PEM public key bundles must be signed with; null reads the
         * manifest's `com.hotupdater.PUBLIC_KEY`, and without one signing is off.
         */
        val publicKey: String? = null,
        /**
         * The JavaScript bundle embedded in the app's assets that a named instance
         * launches when it has no update. Assets of every library merge into the
         * app's, so each named instance embeds its bundle under its own name.
         */
        val bundleAssetName: String,
    )

/** Options for a single update check. */
class HotUpdaterCheckOptions(
    val updateStrategy: HotUpdaterUpdateStrategy,
    /**
     * Checks this channel instead of the current one, as JavaScript's
     * `checkForUpdate({ channel })` does: the switch is saved only once the
     * update is staged, and checking another channel while the runtime channel
     * is already switched requires resetting the channel first.
     */
    val channel: String? = null,
    /** Merged over the instance's headers; these win. */
    val requestHeaders: Map<String, String> = emptyMap(),
    /** Each request's timeout; null uses the instance's. */
    val requestTimeoutMillis: Long? = null,
    /**
     * The server for this check, over the instance's. A runtime SDK whose app
     * passes the server in JavaScript sets it on every check. A check to
     * another server sends only its own headers, never the instance's.
     */
    val baseURL: String? = null,
    /**
     * The native target of this binary, an opaque ID its runtime SDK defines.
     * A Release that requires a native target is selected only when it equals
     * this one, and a bundle whose manifest requires one is downloaded only
     * then. Null selects only Releases that require none.
     */
    val nativeCompatibilityKey: String? = null,
)

/**
 * One check's settings: the instance's, with the check's own over them, as
 * JavaScript's `checkForUpdate` merges them.
 */
internal class NativeCheckRequest(
    val baseURL: String,
    val updateStrategy: HotUpdaterUpdateStrategy,
    val requestHeaders: Map<String, String> = emptyMap(),
    val channel: String? = null,
    val requestTimeoutMillis: Long = 5_000,
    /**
     * Selects with no floor: a Release whose bundle is older than the
     * built-in one is eligible. Only the sandbox's explicit channel open sets
     * it; the built-in bundle's ID stays what it is, and nothing persists it.
     */
    val allowsOlderThanBuiltIn: Boolean = false,
    /** The binary's native target, which selection and staging require of a Release that names one. */
    val nativeCompatibilityKey: String? = null,
) {
    constructor(instance: RuntimeClientOptions, check: HotUpdaterCheckOptions, allowsOlderThanBuiltIn: Boolean = false) : this(
        baseURL = check.baseURL ?: instance.baseURL,
        updateStrategy = check.updateStrategy,
        // A check that names another server starts from no headers, so the
        // native server's credentials never reach it.
        requestHeaders =
            LinkedHashMap(
                if ((check.baseURL ?: instance.baseURL) == instance.baseURL) instance.requestHeaders else emptyMap(),
            ).apply {
                // Header names are case-insensitive: the check's spelling replaces the instance's.
                check.requestHeaders.forEach { (name, value) ->
                    keys.removeAll { it.equals(name, ignoreCase = true) }
                    put(name, value)
                }
            },
        channel = check.channel,
        requestTimeoutMillis = check.requestTimeoutMillis ?: instance.requestTimeoutMillis,
        allowsOlderThanBuiltIn = allowsOlderThanBuiltIn,
        nativeCompatibilityKey = check.nativeCompatibilityKey,
    )
}

/**
 * The update a check found, with the fields of JavaScript's
 * `CheckForUpdateResult`.
 */
class HotUpdaterUpdate internal constructor(
    /** [releaseId], or the bundle ID when the update names no Release. */
    val id: String,
    val releaseId: String?,
    val status: HotUpdaterUpdateStatus,
    /** A required update: the device should not keep running its current bundle. */
    val shouldForceUpdate: Boolean,
    val message: String?,
    /** How many of the 1000 rollout cohorts receive the Release. */
    val rolloutCohortCount: Int,
    /** Cohorts that receive the Release whatever [rolloutCohortCount] says. */
    val targetCohorts: List<String>,
    /** The release's label, shown `v<label>`: null for the built-in bundle, a release without one, and a server before labels. */
    val label: Long? = null,
    /** `INSTALL`, `ADOPT_RELEASE`, or `USE_BUILTIN`. */
    val transitionKind: String,
    /** The update selects the bundle the app already launches, so staging it only records the selection. */
    internal val runsCurrentBundle: Boolean,
    /** What staging this update produces; a staging already running for it is joined. */
    internal val targetKey: String,
    private val install: suspend (((Double) -> Unit)?) -> Boolean,
) {
    /**
     * Downloads and stages the update for the next launch, or commits a
     * selection that needs no download, and joins a staging already running
     * for it. Waits without a deadline; cancelling the caller ends the wait,
     * not the download. Returns false when the selection was superseded.
     *
     * @param onProgress receives the progress as a fraction from 0 to 1,
     * throttled, on any thread.
     */
    suspend fun updateBundle(onProgress: ((Double) -> Unit)? = null): Boolean = install(onProgress)
}
