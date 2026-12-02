package com.hotupdater

/** Native configuration for an app-owned runtime. Its embedded asset is supplied by the host. */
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
        bundleAssetName: String,
    ) : RuntimeClientOptions(baseURL, requestHeaders, requestTimeoutMillis, name, channel, fingerprintHash, publicKey, bundleAssetName)
