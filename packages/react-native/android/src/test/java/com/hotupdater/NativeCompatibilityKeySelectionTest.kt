package com.hotupdater

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * A Release that requires a native target is selected only on a binary with
 * that target, wherever selection reads Releases.
 */
class NativeCompatibilityKeySelectionTest {
    private companion object {
        const val BUILT_IN = "01900000-0000-7000-8000-000000000000"
        const val BUNDLE_1 = "01910000-0000-7000-8000-000000000001"
        const val BUNDLE_2 = "01910000-0000-7000-8000-000000000002"
        const val BUNDLE_3 = "01910000-0000-7000-8000-000000000003"
        const val RELEASE_1 = "01920000-0000-7000-8000-000000000001"
        const val RELEASE_2 = "01920000-0000-7000-8000-000000000002"
        const val RELEASE_3 = "01920000-0000-7000-8000-000000000003"
        val SCOPE = ReleaseCatalogScope.AppVersion(platform = "android", channelKey = ReleaseCatalogs.encodeChannelKey("production"))
    }

    @Test
    fun `a binary without a native target skips a release that requires one`() {
        val catalog = catalog(release(RELEASE_2, BUNDLE_2, target = "framework-a"), release(RELEASE_1, BUNDLE_1))

        assertEquals(RELEASE_1, select(catalog, nativeCompatibilityKey = null)?.releaseId)
        assertEquals(RELEASE_1, select(catalog, nativeCompatibilityKey = "framework-b")?.releaseId)
    }

    @Test
    fun `a binary with the release's native target selects it`() {
        val catalog = catalog(release(RELEASE_2, BUNDLE_2, target = "framework-a"), release(RELEASE_1, BUNDLE_1))

        val desired = select(catalog, nativeCompatibilityKey = "framework-a")

        assertEquals(RELEASE_2, desired?.releaseId)
        assertEquals(DesiredReleaseStatus.UPDATE, desired?.status)
    }

    @Test
    fun `an active release of another native target rolls back to one that runs`() {
        val catalog = catalog(release(RELEASE_2, BUNDLE_2, target = "framework-a"), release(RELEASE_1, BUNDLE_1, target = "framework-b"))

        val desired = select(catalog, nativeCompatibilityKey = "framework-b", currentBundleId = BUNDLE_2, activeReleaseId = RELEASE_2)

        assertEquals(RELEASE_1, desired?.releaseId)
        assertEquals(DesiredReleaseStatus.ROLLBACK, desired?.status)
    }

    @Test
    fun `an active release that no older release replaces falls back to the built-in bundle`() {
        val catalog = catalog(release(RELEASE_2, BUNDLE_2, target = "framework-a"))

        val desired = select(catalog, nativeCompatibilityKey = null, currentBundleId = BUNDLE_2, activeReleaseId = RELEASE_2)

        assertEquals(SelectionKind.BUILTIN, desired?.kind)
        assertEquals(BUILT_IN, desired?.bundleId)
    }

    @Test
    fun `an active release of the binary's native target is kept`() {
        val catalog = catalog(release(RELEASE_2, BUNDLE_2, target = "framework-a"))

        val desired = select(catalog, nativeCompatibilityKey = "framework-a", currentBundleId = BUNDLE_2, activeReleaseId = RELEASE_2)

        assertEquals(RELEASE_2, desired?.releaseId)
        assertEquals(DesiredReleaseStatus.UPDATE, desired?.status)
    }

    @Test
    fun `a forced release of another native target forces nothing`() {
        val catalog =
            catalog(
                release(RELEASE_3, BUNDLE_3),
                release(RELEASE_2, BUNDLE_2, target = "framework-a", force = true),
                release(RELEASE_1, BUNDLE_1),
            )

        val skipped = select(catalog, nativeCompatibilityKey = null, currentBundleId = BUNDLE_1, activeReleaseId = RELEASE_1)
        assertEquals(RELEASE_3, skipped?.releaseId)
        assertFalse(skipped!!.shouldForceUpdate)

        val passed = select(catalog, nativeCompatibilityKey = "framework-a", currentBundleId = BUNDLE_1, activeReleaseId = RELEASE_1)
        assertEquals(RELEASE_3, passed?.releaseId)
        assertTrue(passed!!.shouldForceUpdate)
    }

    @Test
    fun `the catalog keeps a valid native target`() {
        val target = "sha256:" + "a".repeat(64)
        val parsed = ReleaseCatalogs.parse(wire(target), SCOPE)

        assertNotNull(parsed)
        assertEquals(target, parsed!!.releases.single().nativeCompatibilityKey)
        assertNull(parsed.rollbackReleases.single().nativeCompatibilityKey)
        assertNotNull(ReleaseCatalogs.parse(wire("A".repeat(128)), SCOPE))
    }

    @Test
    fun `a malformed native target invalidates the catalog`() {
        for (nativeCompatibilityKey in listOf<Any>(
            "",
            "a".repeat(129),
            "frame work",
            "framework/a",
            "frameworké",
            42,
            true,
            JSONObject.NULL,
        )) {
            assertNull("nativeCompatibilityKey $nativeCompatibilityKey", ReleaseCatalogs.parse(wire(nativeCompatibilityKey), SCOPE))
        }
    }

    private fun release(
        releaseId: String,
        bundleId: String,
        target: String? = null,
        force: Boolean = false,
    ) = ReleaseCatalogDescriptor(
        releaseId = releaseId,
        kind = ReleaseCatalogs.KIND_BUNDLE,
        bundleId = bundleId,
        rolloutCohortCount = 1000,
        targetCohorts = emptyList(),
        shouldForceUpdate = force,
        message = null,
        nativeCompatibilityKey = target,
    )

    private fun catalog(vararg releases: ReleaseCatalogDescriptor) =
        ReleaseCatalog(
            schemaVersion = 1,
            catalogId = "catalog-1",
            scopeKey = "v1:app-version:android:cHJvZHVjdGlvbg",
            generation = 1,
            catalogHash = "sha256:" + "b".repeat(64),
            fallbackPolicy = ReleaseCatalogs.FALLBACK_POLICY,
            releases = releases.toList(),
            rollbackReleases = releases.toList(),
        )

    private fun select(
        catalog: ReleaseCatalog,
        nativeCompatibilityKey: String?,
        currentBundleId: String = BUILT_IN,
        activeReleaseId: String? = null,
    ) = ReleaseSelector.selectDesiredRelease(
        catalog,
        ReleaseSelectionInput(
            builtInBundleId = BUILT_IN,
            currentBundleId = currentBundleId,
            activeReleaseId = activeReleaseId,
            minBundleId = BUILT_IN,
            cohort = null,
            crashedBundleIds = emptyList(),
            nativeCompatibilityKey = nativeCompatibilityKey,
        ),
    )

    private fun wire(nativeCompatibilityKey: Any): String {
        fun descriptor(
            releaseId: String,
            bundleId: String,
        ) = JSONObject()
            .put("releaseId", releaseId)
            .put("kind", "BUNDLE")
            .put("bundleId", bundleId)
            .put("rolloutCohortCount", 1000)
            .put("targetCohorts", JSONArray())
            .put("shouldForceUpdate", false)
            .put("message", JSONObject.NULL)
        return JSONObject()
            .put("schemaVersion", 1)
            .put("catalogId", "catalog-1")
            .put("scopeKey", "v1:app-version:android:${ReleaseCatalogs.encodeChannelKey("production")}")
            .put("generation", 1)
            .put("catalogHash", "sha256:" + "a".repeat(64))
            .put("fallbackPolicy", ReleaseCatalogs.FALLBACK_POLICY)
            .put("releases", JSONArray().put(descriptor(RELEASE_2, BUNDLE_2).put("nativeCompatibilityKey", nativeCompatibilityKey)))
            .put("rollbackReleases", JSONArray().put(descriptor(RELEASE_1, BUNDLE_1)))
            .toString()
    }
}
