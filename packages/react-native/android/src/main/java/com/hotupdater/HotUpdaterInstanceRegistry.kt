package com.hotupdater

import android.content.Context
import java.io.File

internal const val REACT_NATIVE_BUNDLE_ASSET = "index.android.bundle"
private val mainEnvironment = HotUpdaterInstanceEnvironment.main(REACT_NATIVE_BUNDLE_ASSET)
internal val HotUpdaterInstanceEnvironment.Companion.main get() = mainEnvironment

internal fun HotUpdaterInstanceEnvironment.Companion.main(values: MainImplValues) = main(REACT_NATIVE_BUNDLE_ASSET, values)

// Installed React Native releases used both custom and nested *.android.bundle files.
// Staging historically requires an index.android.bundle, including in a subdirectory.
internal val reactNativeArtifactEntry =
    ArtifactEntry(
        REACT_NATIVE_BUNDLE_ASSET,
        legacyLaunchMatch = { File(it).name.endsWith(".android.bundle") },
        legacyInstallMatch = { File(it).name == REACT_NATIVE_BUNDLE_ASSET },
    )

/** Metro and Re.Pack can package the same font under different Android resource types. */
internal fun reactNativeAlternateResourceType(
    type: String,
    filename: String,
): String? {
    if (filename.substringAfterLast('.') !in setOf("ttf", "otf", "ttc")) return null
    return when (type) {
        "raw" -> "font"
        "font" -> "raw"
        else -> null
    }
}

/**
 * The environment of [options]. `main`'s configuration lives in
 * [HotUpdaterConfig], where `HotUpdater.init` records its options.
 * @throws IllegalArgumentException when the name is not 1 to 32
 * lowercase letters, digits, or hyphens, or when `main` names a
 * bundle asset other than its own
 */
internal fun HotUpdaterInstanceEnvironment.Companion.of(options: HotUpdaterOptions): HotUpdaterInstanceEnvironment {
    validateName(options.name)
    if (options.name == MAIN_NAME) {
        require(options.bundleAssetName == REACT_NATIVE_BUNDLE_ASSET) {
            "HotUpdater instance \"main\" launches $REACT_NATIVE_BUNDLE_ASSET, not \"${options.bundleAssetName}\""
        }
        return main
    }
    require(options.bundleAssetName != REACT_NATIVE_BUNDLE_ASSET) {
        "A named HotUpdater instance needs its own bundleAssetName, not $REACT_NATIVE_BUNDLE_ASSET: \"${options.name}\""
    }
    return forRuntime(options)
}

internal fun MainInstanceConfiguration.createImpl(
    context: Context,
    create: (Context, HotUpdaterInstanceEnvironment) -> HotUpdaterImpl = { appContext, environment ->
        HotUpdaterImpl(appContext, environment)
    },
): HotUpdaterImpl = create(context, HotUpdaterInstanceEnvironment.main(snapshot(context)))

/**
 * The one [HotUpdaterImpl] of each named instance, so instances with the same
 * name share state, and the launch URLs they handed out, which tell each
 * React Native runtime's TurboModule which instance it serves. Main's impl is
 * `HotUpdater.getInstance`, which every static entry point uses.
 */
internal class HotUpdaterInstanceRegistry(
    private val create: (Context, HotUpdaterInstanceEnvironment) -> HotUpdaterImpl,
) {
    companion object {
        val shared = HotUpdaterInstanceRegistry { context, environment -> HotUpdaterImpl(context, environment) }
    }

    private val environments = HashMap<String, HotUpdaterInstanceEnvironment>()
    private val impls = HashMap<String, HotUpdaterImpl>()

    // The last launch URL each name handed out, which the runtime that loads
    // it reports back as its source URL.

    /** Every launch URL each name handed out: a runtime may still run an earlier one. */
    private val launchURLs = HashMap<String, MutableSet<String>>()

    /**
     * Records the configuration of [environment]'s name. A name reads one
     * configuration, since its stored bundles were verified and keyed with it.
     * @throws IllegalArgumentException when the name was registered with another
     */
    @Synchronized
    fun register(
        context: Context,
        environment: HotUpdaterInstanceEnvironment,
    ) {
        require(!environment.isMain) { "main's state belongs to HotUpdater.getInstance" }
        val registered = environments.getOrPut(environment.name) { environment }
        require(registered.hasSameConfiguration(environment, context)) {
            "HotUpdater instance \"${environment.name}\" was already created with another channel, " +
                "fingerprintHash, publicKey, or bundleAssetName"
        }
    }

    @Synchronized
    fun impl(
        context: Context,
        environment: HotUpdaterInstanceEnvironment,
    ): HotUpdaterImpl {
        register(context, environment)
        return impls.getOrPut(environment.name) { create(context, environment) }
    }

    /** The impl of [name], or null when no named instance of it has one yet. */
    @Synchronized
    fun impl(name: String): HotUpdaterImpl? = impls[name]

    /**
     * The bundle a React Native host of [environment] starts with, recorded
     * so the TurboModule of the runtime that loads it finds this instance.
     */
    fun launchURL(
        context: Context,
        environment: HotUpdaterInstanceEnvironment,
    ): String {
        // Reading it prepares the launch, which reads storage, so it runs
        // outside the registry's lock.
        val url = impl(context, environment).getJSBundleFile()
        synchronized(this) { launchURLs.getOrPut(environment.name) { mutableSetOf() }.add(url) }
        return url
    }

    /**
     * The name of the instance whose bundle a React Native runtime runs, from
     * the URL the runtime loaded it from: the launch URL a named instance
     * handed out, then a file inside a named instance's storage (a bundle it
     * staged, loaded after a reload), then main, which covers main's own
     * bundles, the development server, and URLs no instance knows. Only
     * names with an impl are candidates.
     */
    @Synchronized
    fun resolveName(
        context: Context,
        sourceURL: String?,
    ): String {
        // Crash recovery asks for every view it checks; without a named
        // instance, main's answer needs no path work.
        if (sourceURL.isNullOrEmpty() || impls.isEmpty()) return HotUpdaterInstanceEnvironment.MAIN_NAME

        // Two names that hand out the same URL, such as the same embedded
        // bundle, can't be told apart by it.
        launchURLs
            .filter { (name, urls) -> sourceURL in urls && name in impls }
            .keys
            .singleOrNull()
            ?.let { return it }

        val sourceSegments = pathSegments(canonicalPath(sourceURL.removePrefix("file://")))
        impls.keys
            .firstOrNull { name ->
                val root = environments[name]?.filesRoot(context) ?: return@firstOrNull false
                val rootSegments = pathSegments(canonicalPath(root.path))
                // Whole segments, so "app" never claims "app-2"'s files.
                sourceSegments.size > rootSegments.size && sourceSegments.subList(0, rootSegments.size) == rootSegments
            }?.let { return it }

        return HotUpdaterInstanceEnvironment.MAIN_NAME
    }

    // React Native may hold `/data/data/...` where `filesDir` is
    // `/data/user/0/...`, a symlink to the same directory.
    private fun canonicalPath(path: String): String =
        if (path.startsWith("/")) runCatching { File(path).canonicalPath }.getOrDefault(path) else path

    private fun pathSegments(path: String): List<String> {
        if (!path.startsWith("/")) return emptyList()
        val segments = ArrayList<String>()
        path.split('/').forEach { segment ->
            when (segment) {
                "", "." -> Unit
                ".." -> if (segments.isNotEmpty()) segments.removeAt(segments.size - 1)
                else -> segments += segment
            }
        }
        return segments
    }
}

/** The client plugins' key-value store, which also holds the native update event queue. */
internal fun HotUpdaterInstanceEnvironment.keyValueStorageFile(context: Context): File =
    if (isMain) {
        NoBackupStorage.file(context, KeyValueStorageService.FILENAME)
    } else {
        File(noBackupRoot(context), KeyValueStorageService.FILENAME)
    }
