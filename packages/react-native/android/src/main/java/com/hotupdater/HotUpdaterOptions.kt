package com.hotupdater

/** Native configuration for a React Native instance. */
class HotUpdaterOptions
    @JvmOverloads
    constructor(
        baseURL: String,
        requestHeaders: Map<String, String> = emptyMap(),
        requestTimeoutMillis: Long = 5_000,
        name: String = HotUpdaterInstanceEnvironment.MAIN_NAME,
        channel: String? = null,
        fingerprintHash: String? = null,
        publicKey: String? = null,
        bundleAssetName: String = REACT_NATIVE_BUNDLE_ASSET,
    ) : RuntimeClientOptions(baseURL, requestHeaders, requestTimeoutMillis, name, channel, fingerprintHash, publicKey, bundleAssetName)
