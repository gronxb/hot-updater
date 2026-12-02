package com.hotupdater

/** The archive path emitted by the build adapter and its legacy manifest conventions. */
class ArtifactEntry(
    val path: String,
    private val legacyLaunchMatch: (String) -> Boolean = { false },
    private val legacyInstallMatch: (String) -> Boolean = { false },
) {
    fun matchesLaunch(assetPath: String) = assetPath == path || legacyLaunchMatch(assetPath)

    fun matchesInstall(assetPath: String) = assetPath == path || legacyInstallMatch(assetPath)
}
