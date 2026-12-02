package com.hotupdater

import android.content.Context

/** Process-wide defaults supplied by the host before it creates a native instance. */
internal object NativeRuntimeDefaults {
    @Volatile var fingerprintHash: String? = null

    @Volatile var channel: String? = null

    @Volatile var publicKey: String? = null

    @Volatile var isolationKey: String? = null

    @Volatile var buildFingerprintHash: String? = HotUpdaterBuildFingerprintHash.get().takeIf { it.isNotEmpty() }
}

/** The channel, fingerprint hash, public key, and isolation key override main's impl reads. */
internal class MainImplValues(
    val channel: String,
    val fingerprintHash: String?,
    val publicKey: String?,
    val isolationKey: String?,
) {
    companion object {
        /** HotUpdaterConfig's values, then the manifest's, as main's static entry points read them. */
        fun read(context: Context): MainImplValues =
            MainImplValues(
                NativeBuildValues.getChannel(context),
                NativeBuildValues.getFingerprintHash(),
                SignatureVerifier.getPublicKeyFromConfig(context),
                NativeRuntimeDefaults.isolationKey,
            )
    }
}
