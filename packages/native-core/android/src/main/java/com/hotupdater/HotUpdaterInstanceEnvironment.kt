package com.hotupdater

import android.content.Context
import java.io.File

/**
 * Where an instance keeps its native state and which configuration it reads,
 * chosen by [RuntimeClientOptions.name].
 *
 * The main instance reads the host's configured defaults. Named instances use
 * their own options and storage directories beside the main bundle store.
 * The install id and the cohort belong to the device and stay shared.
 */
internal class HotUpdaterInstanceEnvironment private constructor(
    val name: String,
    private val channel: String?,
    private val fingerprintHash: String?,
    private val publicKey: String?,
    private val bundleAssetName: String,
    // An initialized main instance keeps its configuration snapshot.
    private val mainValues: MainImplValues? = null,
) {
    companion object {
        const val MAIN_NAME = "main"

        /** The family every main isolation key is in, whatever its version and channel. */
        const val MAIN_PREFERENCES_PREFIX = "HotUpdaterPrefs_"

        // Main's sweep deletes every other HotUpdaterPrefs_ file, so named
        // families must not start with it. Names have no underscore, so one
        // name's family is never a prefix of another's.
        private const val INSTANCE_PREFERENCES_PREFIX = "HotUpdaterInstancePrefs_"

        /** Beside `bundle-store` in the app's files directory: one directory per named instance. */
        const val INSTANCES_DIRECTORY = "hot-updater-instances"
        private const val INSTANCES_NO_BACKUP_DIRECTORY = "instances"
        private const val RELEASE_CATALOG_CACHE_DIRECTORY = "release-catalog-cache"
        private val NAME_PATTERN = Regex("^[a-z0-9-]{1,32}$")

        fun main(
            bundleAssetName: String,
            values: MainImplValues? = null,
        ) = HotUpdaterInstanceEnvironment(MAIN_NAME, null, null, null, bundleAssetName, values)

        /** A runtime supplies its own embedded asset, including for the main instance. */
        fun forRuntime(
            options: RuntimeClientOptions,
            values: MainImplValues? = null,
        ): HotUpdaterInstanceEnvironment {
            validateName(options.name)
            return environment(options, values)
        }

        internal fun validateName(name: String) {
            require(NAME_PATTERN.matches(name)) {
                "HotUpdater instance name must be 1 to 32 lowercase letters, digits, or hyphens: \"$name\""
            }
        }

        private fun environment(
            options: RuntimeClientOptions,
            values: MainImplValues?,
        ): HotUpdaterInstanceEnvironment =
            HotUpdaterInstanceEnvironment(
                name = options.name,
                channel = options.channel?.takeIf { it.isNotEmpty() },
                fingerprintHash = options.fingerprintHash?.takeIf { it.isNotEmpty() },
                publicKey = options.publicKey?.takeIf { it.isNotEmpty() },
                bundleAssetName = options.bundleAssetName,
                mainValues = if (options.name == MAIN_NAME) values else null,
            )
    }

    val isMain: Boolean
        get() = name == MAIN_NAME

    /** The directory that holds `bundle-store` and `bundle-manifest-temp`. */
    fun filesRoot(context: Context): File? =
        if (isMain) {
            context.filesDir
        } else {
            context.filesDir?.let { File(File(it, INSTANCES_DIRECTORY), name) }
        }

    /** Install diagnostics belong to the device and instance that received the bytes. */
    internal fun installReportFile(context: Context): File =
        if (isMain) NoBackupStorage.file(context, "install-report-v1.json") else File(noBackupRoot(context), "install-report-v1.json")

    /** Each directory trims to its own entries, so one instance never evicts another's. */
    fun releaseCatalogCacheDirectory(context: Context): File =
        if (isMain) {
            File(context.noBackupFilesDir, "hot-updater-release-catalog-cache")
        } else {
            File(noBackupRoot(context), RELEASE_CATALOG_CACHE_DIRECTORY)
        }

    /** The prefix of every isolation key of this instance, which its preferences sweep owns. */
    val preferencesPrefix: String
        get() = if (isMain) MAIN_PREFERENCES_PREFIX else "$INSTANCE_PREFERENCES_PREFIX${name}_"

    /**
     * The key that names this instance's preferences and stamps its bundle
     * metadata; a new key discards the stored bundles.
     *
     * With a fingerprint, the key is the fingerprint, the build's
     * [minBundleId], and the channel: a host release that ships the same
     * artifact keeps its downloads, while a new build, whose embedded bundle
     * is newer, starts from it. Without one, the app version takes the
     * fingerprint's and the build's place, as the appVersion strategy's
     * releases are keyed by it: a new build of the same version keeps the
     * stored bundles newer than its embedded one, and
     * [BundleFileStorageService] discards the older ones.
     */
    fun isolationKey(
        context: Context,
        minBundleId: String = NativeBuildValues.getMinBundleId(),
    ): String {
        if (isMain) {
            // A host-provided isolation key is
            // used verbatim. It is main's own key, so a named instance never
            // uses it.
            val override = if (mainValues != null) mainValues.isolationKey else NativeRuntimeDefaults.isolationKey
            override?.takeIf { it.isNotEmpty() }?.let { return it }
        }

        val fingerprintHash = fingerprintHash(context)
        val appChannel = defaultChannel(context)
        val baseKey =
            if (!fingerprintHash.isNullOrEmpty()) {
                "${fingerprintHash}_$minBundleId"
            } else {
                NativeBuildValues.getAppVersion(context) ?: "unknown"
            }

        return "$preferencesPrefix${baseKey}_$appChannel"
    }

    /** The channel the instance's build ships with, before any runtime switch. */
    fun defaultChannel(context: Context): String =
        if (isMain) {
            mainValues?.channel ?: NativeBuildValues.getChannel(context)
        } else {
            channel
                ?: NativeConfigUtils.getManifestString(context, NativeConfigUtils.CHANNEL_META_DATA_KEY)
                ?: NativeBuildValues.DEFAULT_CHANNEL
        }

    fun fingerprintHash(context: Context): String? =
        if (isMain) {
            if (mainValues != null) mainValues.fingerprintHash else NativeBuildValues.getFingerprintHash()
        } else {
            // Every instance's bundle comes from the project the build
            // fingerprinted.
            fingerprintHash ?: NativeRuntimeDefaults.buildFingerprintHash
        }

    /** The PEM key bundles must be signed with, or null when signing is off. */
    fun publicKey(context: Context): String? =
        if (isMain) {
            if (mainValues != null) mainValues.publicKey else SignatureVerifier.getPublicKeyFromConfig(context)
        } else {
            publicKey ?: NativeConfigUtils.getManifestString(context, NativeConfigUtils.PUBLIC_KEY_META_DATA_KEY)
        }

    /** The JavaScript bundle embedded in the app that the instance launches without an update. */
    val fallbackBundleURL: String
        get() = "assets://$bundleAssetName"

    /**
     * Whether [other] resolves to the same configuration, so both can share
     * this name's state: an option left out and one that names the value the
     * manifest or the default gives are the same.
     */
    fun hasSameConfiguration(
        other: HotUpdaterInstanceEnvironment,
        context: Context,
    ): Boolean =
        name == other.name &&
            defaultChannel(context) == other.defaultChannel(context) &&
            fingerprintHash(context) == other.fingerprintHash(context) &&
            publicKey(context) == other.publicKey(context) &&
            bundleAssetName == other.bundleAssetName

    internal fun noBackupRoot(context: Context): File = File(NoBackupStorage.file(context, INSTANCES_NO_BACKUP_DIRECTORY), name)
}
