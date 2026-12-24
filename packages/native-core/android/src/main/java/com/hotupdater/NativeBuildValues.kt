package com.hotupdater

import android.content.Context

/** What the build writes before the MIN_BUNDLE_ID it embeds: MIN_BUNDLE_ID_CODE_MARKER in @hot-updater/protocol. */
private const val MIN_BUNDLE_ID_CODE_MARKER = "HOT_UPDATER_MIN_BUNDLE_ID:"

/** The MIN_BUNDLE_ID in the literal the build embedded. */
internal fun minBundleIdOf(embedded: String): String = embedded.removePrefix(MIN_BUNDLE_ID_CODE_MARKER)

internal object NativeBuildValues {
    const val DEFAULT_CHANNEL = "production"

    fun getAppVersion(context: Context): String? =
        try {
            val packageInfo =
                if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.TIRAMISU) {
                    context.packageManager.getPackageInfo(
                        context.packageName,
                        android.content.pm.PackageManager.PackageInfoFlags
                            .of(0),
                    )
                } else {
                    @Suppress("DEPRECATION")
                    context.packageManager.getPackageInfo(context.packageName, 0)
                }
            packageInfo.versionName
        } catch (e: Exception) {
            null
        }

    fun getChannel(context: Context): String =
        NativeConfigUtils.getString(
            context,
            NativeConfigUtils.CHANNEL_META_DATA_KEY,
        ) ?: DEFAULT_CHANNEL

    /**
     * The bundle ID of the bundle this build ships (MIN_BUNDLE_ID),
     * written by the generateHotUpdaterMinBundleId build task
     */
    fun getMinBundleId(): String {
        if (BuildConfig.DEBUG) {
            return "00000000-0000-0000-0000-000000000000"
        }
        return minBundleIdOf(HotUpdaterMinBundleId.get())
    }

    /** The configured override, or the fingerprint embedded in the binary. */
    fun getFingerprintHash(): String? =
        NativeRuntimeDefaults.fingerprintHash?.takeIf { it.isNotEmpty() }
            ?: NativeRuntimeDefaults.buildFingerprintHash
}
