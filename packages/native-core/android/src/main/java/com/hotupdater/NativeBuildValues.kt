package com.hotupdater

import android.content.Context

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
        return HotUpdaterMinBundleId.get()
    }

    /** The configured override, or the fingerprint embedded in the binary. */
    fun getFingerprintHash(): String? =
        NativeRuntimeDefaults.fingerprintHash?.takeIf { it.isNotEmpty() }
            ?: NativeRuntimeDefaults.buildFingerprintHash
}
