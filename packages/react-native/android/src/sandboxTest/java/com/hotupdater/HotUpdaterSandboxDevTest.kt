package com.hotupdater

import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.lang.reflect.Modifier

class HotUpdaterSandboxDevTest {
    @get:Rule
    val folder = TemporaryFolder()

    private fun refused(block: () -> Unit): Boolean =
        try {
            block()
            false
        } catch (error: java.io.IOException) {
            true
        }

    @Test
    fun `an asset the server names outside the session is refused before anything is written`() {
        val session = File(folder.root, "dev/sessions/one")
        val target = HotUpdaterSandboxDevFetcher.Companion::assetTarget
        // What a server or anyone on the network path could answer, each with a way out of the session.
        assertTrue(refused { target(session, "raw", "/assets", "logo", "../seed") })
        assertTrue(refused { target(session, "raw", "/assets", "logo", "../../../../../bundle-store/metadata.json") })
        assertTrue(refused { target(session, "raw", "/assets", "logo", "png/../../x") })
        assertTrue(refused { target(session, "raw", "/assets", "logo", "") })
        assertTrue(refused { target(session, "raw", "/assets", "../logo", "png") })
        assertTrue(refused { target(session, "raw", "/assets", "..", "png") })
        assertTrue(refused { target(session, "raw", "/assets", "a\\..\\..\\x", "png") })
        assertTrue(refused { target(session, "raw", "assets/../../x", "logo", "png") })
        assertTrue(refused { target(session, "raw", "/assets/?unstable_path=./../..", "", "png") })
        assertFalse(File(folder.root, "dev").exists())
    }

    @Test
    fun `a location with dot segments flattens into one name inside the session`() {
        val session = File(folder.root, "dev/sessions/one")
        // `..` in a location never reaches the file system: the name keeps only
        // [a-z0-9_], as React Native's getAndroidResourceIdentifier names it.
        assertEquals(
            File(session, "raw/__x_logo.png").canonicalFile,
            HotUpdaterSandboxDevFetcher.assetTarget(session, "raw", "/assets/../../x", "logo", "png").canonicalFile,
        )
        assertEquals(
            File(session, "raw/unstable_path2f2f2f2f2fbundlestore_metadata.json").canonicalFile,
            HotUpdaterSandboxDevFetcher
                .assetTarget(session, "raw", "/assets/?unstable_path=./../../../../bundle-store", "metadata", "json")
                .canonicalFile,
        )
    }

    @Test
    fun `an asset goes where React Native reads it, inside the session`() {
        val session = File(folder.root, "dev/sessions/one")
        assertEquals(
            File(session, "drawable-mdpi/src_logo.png").canonicalFile,
            HotUpdaterSandboxDevFetcher.assetTarget(session, "drawable-mdpi", "/assets/src", "logo", "png").canonicalFile,
        )
        assertEquals(
            File(session, "raw/font.ttf").canonicalFile,
            HotUpdaterSandboxDevFetcher.assetTarget(session, "raw", "/assets", "font", "ttf").canonicalFile,
        )
    }

    @Test
    fun `an asset Metro serves from outside the project root takes the name React Native reads`() {
        val session = File(folder.root, "dev/sessions/one")
        // Expo serves every asset through `unstable_path`, and in a workspace each
        // dependency's with `../`, as for expo-router's in an app at apps/mobile.
        // The list has Metro's raw path; the bundle has it URL-encoded by Expo's
        // getAssets.js. The names are what React Native's
        // getAndroidResourceIdentifier (@react-native/asset-utils
        // src/AndroidPathUtils.js) gives the bundle's encoded location.
        assertEquals(
            File(
                session,
                "drawable-mdpi/unstable_path2f2f2fnode_modules2fexporouter2fassets2freactnavigation2felements_backiconmask.png",
            ).canonicalFile,
            HotUpdaterSandboxDevFetcher
                .assetTarget(
                    session,
                    "drawable-mdpi",
                    "/assets/?unstable_path=./../../node_modules/expo-router/assets/react-navigation/elements",
                    "back-icon-mask",
                    "png",
                ).canonicalFile,
        )
        assertEquals(
            File(session, "drawable-mdpi/unstable_path2fassets2fimages_logoglow.png").canonicalFile,
            HotUpdaterSandboxDevFetcher
                .assetTarget(session, "drawable-mdpi", "/assets/?unstable_path=./assets/images", "logo-glow", "png")
                .canonicalFile,
        )
        assertEquals(
            File(session, "raw/unstable_path2fassets2ffonts_geistmonoregular.ttf").canonicalFile,
            HotUpdaterSandboxDevFetcher
                .assetTarget(session, "raw", "/assets/?unstable_path=./assets/fonts", "GeistMono-Regular", "ttf")
                .canonicalFile,
        )
        // encodeURIComponent, not form encoding: a space is %20 and a plus %2B.
        assertEquals(
            "unstable_path2fa20b2fc2bd_logo",
            HotUpdaterSandboxDevFetcher.resourceName("/assets/?unstable_path=./a b/c+d", "logo"),
        )
    }

    private fun files() = HotUpdaterSandboxDevFiles(File(folder.root, "dev"))

    private fun HotUpdaterSandboxDevFiles.withSession(id: String): HotUpdaterSandboxDevFiles {
        session(id).mkdirs()
        bundle(id).writeText("bundle")
        return this
    }

    private fun claim(
        session: String = "one",
        witness: Int = 7,
        at: Long = 1_000,
    ) = HotUpdaterSandboxDevClaim(session, "http://localhost:8081", witness, at)

    @Test
    fun `a relaunch with its helper alive runs the session`() {
        val files = files().withSession("one")
        files.writeClaim(claim())
        val session = files.takeSession({ it == 7 }, 1_500)
        assertEquals("one", session?.id)
        assertEquals("http://localhost:8081", session?.host)
        assertEquals(files.bundle("one"), session?.bundle)
    }

    @Test
    fun `a stored claim runs the shelf's bundle once, and a gone bundle arms nothing`() {
        val shelf = testShelf(folder.newFolder())
        installTestBundle(shelf.source, "ota")
        shelf.add("ota", "pr-1", null, 0)
        val files = files()
        val claim = HotUpdaterSandboxDevClaim("", "", 7, 1_000, "ota")
        assertEquals(claim, HotUpdaterSandboxDevClaim.parse(claim.toJson()))
        files.writeClaim(claim)
        val session = files.takeSession({ it == 7 }, 1_500, shelf::stored)
        assertEquals("ota", session?.stored?.bundleId)
        assertEquals(File(shelf.root, "ota/index.android.bundle"), session?.bundle)
        assertNull(files.takeSession({ it == 7 }, 1_500, shelf::stored))

        shelf.remove("ota")
        files.writeClaim(claim)
        assertNull(files.takeSession({ it == 7 }, 1_500, shelf::stored))
        assertFalse(files.claim.exists())
    }

    @Test
    fun `a handoff goes to whichever side claims it first, and only once`() {
        val files = files()
        // The relaunch's helper first: the screen's call-off loses, so its guard stays.
        files.writeHandoff("first")
        assertTrue(files.claimHandoff("first"))
        assertFalse(files.claimHandoff("first"))
        // The screen first: the helper's late request loses and does nothing.
        files.writeHandoff("second")
        assertTrue(files.claimHandoff("second"))
        assertFalse(files.claimHandoff("second"))
        // A new handoff leaves another's alone: one taken stays taken, one pending stays its own.
        files.writeHandoff("third")
        assertTrue(files.claimHandoff("third"))
        files.writeHandoff("fourth")
        files.writeHandoff("fifth")
        assertFalse(files.claimHandoff("third"))
        assertFalse(files.claimHandoff(null))
        assertTrue(files.claimHandoff("fourth"))
        assertTrue(files.claimHandoff("fifth"))
    }

    @Test
    fun `a starting process clears what earlier handoffs left, and nothing else`() {
        val files = files().withSession("one")
        files.writeHandoff("taken")
        assertTrue(files.claimHandoff("taken"))
        files.writeHandoff("pending")
        files.writeClaim(claim())
        files.clearHandoffs()
        assertEquals(listOf("claim.json", "sessions"), files.root.list()?.sorted())
        assertFalse(files.claimHandoff("pending"))
    }

    @Test
    fun `of two sides claiming a handoff at once, exactly one wins`() {
        val files = files()
        repeat(200) { round ->
            files.writeHandoff("t$round")
            val start = java.util.concurrent.CyclicBarrier(2)
            val wins =
                java.util.concurrent.atomic
                    .AtomicInteger()
            val sides =
                List(2) {
                    Thread {
                        start.await()
                        if (files.claimHandoff("t$round")) wins.incrementAndGet()
                    }
                }
            sides.forEach(Thread::start)
            sides.forEach(Thread::join)
            assertEquals("round $round", 1, wins.get())
        }
    }

    @Test
    fun `the helper lives until the claim is gone, so the claim goes only after the helper is checked`() {
        val files = files().withSession("one")
        files.writeClaim(claim())
        // HotUpdaterSandboxRelaunchActivity kills itself as soon as the claim is gone.
        val session = files.takeSession({ it == 7 && files.claim.exists() }, 1_500)
        assertEquals("one", session?.id)
        assertFalse(files.claim.exists())
    }

    @Test
    fun `the app's own process is the one its application names, never the relaunch helper's`() {
        val dev = HotUpdaterSandboxDev
        assertTrue("an application with android:process", dev.isMainProcessName("com.x:app", "com.x", "com.x:app"))
        assertFalse(dev.isMainProcessName("com.x:app", "com.x", "com.x"))
        assertTrue(dev.isMainProcessName("com.x", "com.x", "com.x"))
        assertTrue(dev.isMainProcessName(null, "com.x", "com.x"))
        assertFalse(dev.isMainProcessName("com.x", "com.x", "com.x:hotupdater_restart"))
        assertFalse(dev.isMainProcessName("com.x:hotupdater_restart", "com.x", "com.x:hotupdater_restart"))
        assertFalse(dev.isMainProcessName("com.x", "com.x", null))
    }

    @Test
    fun `an icon tap after an abandoned relaunch finds its helper gone`() {
        val files = files().withSession("one")
        files.writeClaim(claim())
        assertNull(files.takeSession({ false }, 1_500))
        assertFalse(files.claim.exists())
    }

    @Test
    fun `a claim is read once, so a crash re-arms nothing`() {
        val files = files().withSession("one")
        files.writeClaim(claim())
        assertNotNull(files.takeSession({ true }, 1_500))
        assertNull(files.takeSession({ true }, 1_500))
    }

    @Test
    fun `a claim too old, or from before a reboot, arms nothing`() {
        val files = files().withSession("one")
        files.writeClaim(claim(at = 1_000))
        assertNull(files.takeSession({ true }, 1_000 + HotUpdaterSandboxDevFiles.CLAIM_MAX_AGE_MS + 1))
        files.writeClaim(claim(at = 1_000))
        assertNull(files.takeSession({ true }, 500))
    }

    @Test
    fun `a claim without its bundle or a corrupt one arms nothing`() {
        val files = files()
        files.writeClaim(claim(session = "gone"))
        assertNull(files.takeSession({ true }, 1_500))
        files.root.mkdirs()
        files.claim.writeText("{")
        assertNull(files.takeSession({ true }, 1_500))
        assertFalse(files.claim.exists())
    }

    @Test
    fun `a normal process removes everything, a dev process keeps its own session and values`() {
        val files = files().withSession("one").withSession("two")
        files.keyValueFile.writeText("{}")
        val running = HotUpdaterSandboxDevSession("one", "host", files.bundle("one"))
        files.retireStale(running).forEach(File::deleteRecursively)
        assertTrue(files.bundle("one").isFile)
        assertFalse(files.session("two").exists())
        assertTrue(files.keyValueFile.isFile)
        files.retireStale(null).forEach(File::deleteRecursively)
        assertEquals(
            emptyList<File>(),
            files.root
                .walk()
                .filter { it.isFile }
                .toList(),
        )
    }

    @Test
    fun `a session fetched while the last one's cleanup runs survives it`() {
        val files = files().withSession("old")
        val retired = files.retireStale(null)
        // A connect's fetch, before the cleanup thread gets to run.
        files.withSession("new")
        retired.forEach(File::deleteRecursively)
        assertTrue("the cleanup deleted a session fetched after it", files.bundle("new").isFile)
        assertFalse(files.session("old").exists())
    }

    @Test
    fun `what a killed process left to delete goes at the next launch`() {
        val files = files().withSession("old")
        files.retireStale(null)
        files.retireStale(null).forEach(File::deleteRecursively)
        assertEquals(
            emptyList<File>(),
            files.root
                .walk()
                .filter { it.isFile }
                .toList(),
        )
    }

    @Test
    fun `a stored claim carries its release to the session, and an older claim reads without one`() {
        val root = folder.newFolder("claim")
        val shelf = testShelf(root)
        installTestBundle(shelf.source, "ota")
        shelf.add("ota", "pr-1", null, 0)
        val files = HotUpdaterSandboxDevFiles(File(root, "dev"))
        val claim = HotUpdaterSandboxDevClaim("", "", 7, 1_000, "ota", "019a0000-0000-7000-8000-0000000000a1")
        assertEquals(claim, HotUpdaterSandboxDevClaim.parse(claim.toJson()))
        files.writeClaim(claim)
        assertEquals("019a0000-0000-7000-8000-0000000000a1", files.takeSession({ it == 7 }, 1_500, shelf::stored)?.stored?.releaseId)
        val older = """{"sessionId":"","host":"","witnessPid":7,"elapsedRealtime":1000,"storedBundleId":"ota"}"""
        assertEquals(HotUpdaterSandboxDevClaim("", "", 7, 1_000, "ota"), HotUpdaterSandboxDevClaim.parse(older))
        files.writeClaim(HotUpdaterSandboxDevClaim.parse(older)!!)
        assertNull(files.takeSession({ it == 7 }, 1_500, shelf::stored)?.stored?.releaseId)
    }

    @Test
    fun `a stored session names its release with no catalog, scope, or generation`() {
        val bundle = HotUpdaterSandboxStoredBundle("b-r1", File("x"), "file://x", emptyMap(), "019a0000-0000-7000-8000-0000000000a1")
        val state = HotUpdaterSandboxDevStorage(Recording(), "no", bundle).getActiveUpdateState()

        @Suppress("UNCHECKED_CAST")
        val active = state["activeSelection"] as Map<String, Any?>
        assertEquals("019a0000-0000-7000-8000-0000000000a1", active["releaseId"])
        assertEquals("b-r1", active["bundleId"])
        assertEquals("BUNDLE", active["kind"])
        assertEquals(HotUpdaterSandboxDev.STORED_CHANNEL, active["channel"])
        listOf("catalogId", "scopeKey", "generation", "catalogHash", "selectionContextHash").forEach {
            assertTrue(it, active.containsKey(it) && active[it] == null)
        }
        assertNull(state["stableSelection"])
        assertEquals(false, state["verificationPending"])
        // A row that never knew its release, and a dev session: nothing selected.
        assertNull(HotUpdaterSandboxDevStorage(Recording(), "no", bundle.copy(releaseId = null)).getActiveUpdateState()["activeSelection"])
        assertNull(HotUpdaterSandboxDevStorage(Recording()).getActiveUpdateState()["activeSelection"])
    }

    private class Recording : BundleStorageService {
        val calls = ArrayList<String>()

        private fun record(name: String) {
            calls += name
        }

        override fun setBundleURL(localPath: String?) = true.also { record("setBundleURL") }

        override fun getCachedBundleURL() = "cached".also { record("getCachedBundleURL") }

        override fun getFallbackBundleURL() = "assets://index.android.bundle"

        override fun prepareLaunch(pendingRecovery: PendingCrashRecovery?) =
            LaunchSelection("ota", "ota", true).also { record("prepareLaunch") }

        override fun settlePreviousLaunch(pendingRecovery: () -> PendingCrashRecovery?) {
            record("settlePreviousLaunch")
            pendingRecovery()
        }

        override fun peekLaunchBundleId() = "ota".also { record("peekLaunchBundleId") }

        override suspend fun updateBundle(
            bundleId: String,
            manifestUrl: String,
            manifestFileHash: String,
            assets: Map<String, ChangedAssetDescriptor>,
            archiveUrl: String?,
            fileResolver: ArtifactFileResolver?,
            selection: PersistedSelection?,
            nativeCompatibilityKey: String?,
            progressCallback: (UpdateProgressPayload) -> Unit,
        ) = UpdateBundleResult(BundleDelivery.PATCH, false).also { record("updateBundle") }

        override fun acceptReleaseCatalog(
            catalogId: String,
            scopeKey: String,
            generation: Long,
            catalogHash: String,
            channel: String,
            selectionContextHash: String,
        ) = false.also { record("acceptReleaseCatalog") }

        override fun getActiveUpdateState() =
            mapOf<String, Any?>("activeSelection" to mapOf("channel" to "pr-1")).also {
                record("getActiveUpdateState")
            }

        override fun isReleaseSelectionCurrent(
            catalogId: String,
            scopeKey: String,
            generation: Long,
            catalogHash: String,
            channel: String,
            selectionContextHash: String,
        ) = false.also { record("isReleaseSelectionCurrent") }

        override suspend fun commitReleaseSelection(selection: PersistedSelection) = false.also { record("commitReleaseSelection") }

        override fun markLaunchStarted(launchedBundleId: String?) = record("markLaunchStarted")

        override fun clearLaunchStarted(launchedBundleId: String?) = record("clearLaunchStarted")

        override fun markLaunchCompleted(currentBundleId: String?) = record("markLaunchCompleted")

        override fun notifyAppReady() = mapOf<String, Any?>("status" to "UPDATE_APPLIED").also { record("notifyAppReady") }

        override fun getCrashHistory() = CrashedHistory(bundles = mutableListOf()).also { record("getCrashHistory") }

        override fun clearCrashHistory() = true.also { record("clearCrashHistory") }

        override fun getBaseURL() = "base".also { record("getBaseURL") }

        override fun getBaseURLForBundle(bundleId: String?) = "base".also { record("getBaseURLForBundle") }

        override fun getBundleId() = "ota".also { record("getBundleId") }

        override fun getManifest() = mapOf<String, Any?>("a" to 1).also { record("getManifest") }

        override fun getManifestForBundle(bundleId: String?) = mapOf<String, Any?>("a" to 1).also { record("getManifestForBundle") }

        override suspend fun resetChannel() = false.also { record("resetChannel") }

        override suspend fun resetChannelIfSelectionCurrent(
            catalogId: String,
            scopeKey: String,
            generation: Long,
            catalogHash: String,
            channel: String,
            selectionContextHash: String,
        ) = false.also { record("resetChannelIfSelectionCurrent") }
    }

    @Test
    fun `the dev storage never reaches the normal selection's store`() =
        runBlocking {
            val normal = Recording()
            val dev = HotUpdaterSandboxDevStorage(normal)
            var settled = false

            assertFalse(dev.setBundleURL("x"))
            assertNull(dev.getCachedBundleURL())
            dev.settlePreviousLaunch {
                settled = true
                null
            }
            assertNull(dev.peekLaunchBundleId())
            // An install that resolved at all would switch its JavaScript to the request's channel.
            assertTrue(
                "a dev install resolved",
                try {
                    dev.updateBundle("b", "u", "h", emptyMap(), null, null, null) {}
                    false
                } catch (error: HotUpdaterException) {
                    true
                },
            )
            // So would a committed selection.
            assertFalse("a dev selection committed", dev.commitReleaseSelection(PersistedSelection.bareBundle("b")))
            assertTrue(dev.acceptReleaseCatalog("c", "s", 1, "h", "ch", "sc"))
            assertNull(dev.getActiveUpdateState()["activeSelection"])
            assertNull(dev.getActiveUpdateState()["stableSelection"])
            assertTrue(dev.isReleaseSelectionCurrent("c", "s", 1, "h", "ch", "sc"))
            dev.markLaunchStarted("b")
            dev.clearLaunchStarted("b")
            dev.markLaunchCompleted("b")
            assertEquals("UNCHANGED", dev.notifyAppReady()["status"])
            assertTrue(dev.getCrashHistory().bundles.isEmpty())
            assertTrue(dev.clearCrashHistory())
            assertEquals("", dev.getBaseURL())
            assertEquals("", dev.getBaseURLForBundle("b"))
            assertNull(dev.getBundleId())
            assertTrue(dev.getManifest().isEmpty())
            assertTrue(dev.getManifestForBundle("b").isEmpty())
            // Nothing changed, so the JavaScript keeps the session's channel: on true it
            // would take the build's default channel and check the normal catalog.
            assertFalse(dev.resetChannel())
            assertFalse(dev.resetChannelIfSelectionCurrent("c", "s", 1, "h", "ch", "sc"))

            assertFalse("a dev session consumed a crash marker", settled)
            assertEquals(emptyList<String>(), normal.calls)
        }

    @Test
    fun `the dev storage declares every method itself, so none falls through to a default`() {
        val declared =
            HotUpdaterSandboxDevStorage::class.java.declaredMethods
                .map { it.name }
                .toSet()
        val missing =
            BundleStorageService::class.java.methods
                .filter { Modifier.isAbstract(it.modifiers) || it.isDefault }
                .map { it.name }
                .filterNot { it in declared }
        assertEquals(emptyList<String>(), missing)
    }

    private class Preferences : PreferencesService {
        val values = HashMap<String, String?>()

        override fun getItem(key: String) = values[key]

        override fun setItem(
            key: String,
            value: String?,
        ) {
            values[key] = value
        }
    }

    @Test
    fun `a dev process reads a channel without releases and writes nothing`() {
        val normal = Preferences().apply { values[HotUpdaterSandboxDev.CHANNEL_STORAGE_KEY] = "pr-1" }
        val dev = HotUpdaterSandboxDevPreferences(normal)
        assertEquals(HotUpdaterSandboxDev.DEV_CHANNEL, dev.getItem(HotUpdaterSandboxDev.CHANNEL_STORAGE_KEY))
        dev.setItem(HotUpdaterSandboxDev.CHANNEL_STORAGE_KEY, "pr-2")
        assertEquals("pr-1", normal.getItem(HotUpdaterSandboxDev.CHANNEL_STORAGE_KEY))
    }

    @Test
    fun `hosts normalize as a person types them`() {
        assertEquals("http://192.168.0.2:8081", HotUpdaterSandboxDevHost.normalize(" 192.168.0.2 "))
        assertEquals("http://192.168.0.2:9000", HotUpdaterSandboxDevHost.normalize("192.168.0.2:9000/"))
        assertEquals("https://dev.example.com:8081", HotUpdaterSandboxDevHost.normalize("https://dev.example.com"))
        assertEquals("http://[::1]:8081", HotUpdaterSandboxDevHost.normalize("[::1]"))
        assertNull(HotUpdaterSandboxDevHost.normalize(""))
        assertNull(HotUpdaterSandboxDevHost.normalize("ftp://host"))
        assertNull(HotUpdaterSandboxDevHost.normalize("host/path"))
        assertNull(HotUpdaterSandboxDevHost.normalize("two words"))
        assertEquals("[::1]", HotUpdaterSandboxDevHost.hostname("http://[::1]:8081").let { "[$it]" })
        assertEquals("localhost", HotUpdaterSandboxDevHost.hostname("http://localhost:8081"))
    }

    @Test
    fun `recent hosts come first, each once`() {
        assertEquals(
            listOf("http://a:1", "http://10.0.2.2:8081", "http://localhost:8081"),
            HotUpdaterSandboxDevHost.listed(true, listOf("http://a:1", "http://localhost:8081").take(1)),
        )
        assertEquals(
            listOf("http://localhost:8081"),
            HotUpdaterSandboxDevHost.listed(false, listOf("http://localhost:8081")),
        )
    }

    @Test
    fun `an Expo manifest names the entry and the transform, never its dev settings`() {
        val manifest =
            """{"launchAsset":{"url":"http://127.0.0.1:8099/examples/expo-52/index.ts.bundle?platform=android&dev=true&hot=false""" +
                """&transform.engine=hermes&transform.bytecode=1&unstable_transformProfile=hermes-stable"}}"""
        assertEquals(
            HotUpdaterSandboxDevEntry(
                path = "examples/expo-52/index.ts",
                query = "&transform.engine=hermes&unstable_transformProfile=hermes-stable",
            ),
            HotUpdaterSandboxDevFetcher.entryOfManifest(manifest),
        )
        assertNull(HotUpdaterSandboxDevFetcher.entryOfManifest("React Native packager is running."))
        assertNull(HotUpdaterSandboxDevFetcher.entryOfManifest("""{"launchAsset":{}}"""))
    }

    @Test
    fun `assets take the names React Native reads beside a bundle file`() {
        assertEquals("src_assets_logo", HotUpdaterSandboxDevFetcher.resourceName("/assets/src/assets", "logo"))
        assertEquals("node_modules_foo_logo2", HotUpdaterSandboxDevFetcher.resourceName("/assets/node_modules/foo", "logo-2"))
        assertEquals("xhdpi", HotUpdaterSandboxDevFetcher.scaleFolder(2.0))
    }
}
