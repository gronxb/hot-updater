package com.hotupdater

import android.content.ContextWrapper
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.asCoroutineDispatcher
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.io.IOException
import java.net.ConnectException
import java.net.SocketTimeoutException
import java.net.URL
import java.net.UnknownHostException
import java.security.KeyPairGenerator
import java.security.Signature
import java.util.Base64
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import javax.net.ssl.SSLHandshakeException

class BundleFileStorageServiceTest {
    @get:Rule
    val temporaryFolder = TemporaryFolder()

    @Test
    fun `unfinished staging launch rolls back to stable on cold start`() {
        assertStagingLaunchAcrossColdStart(hasStableBundle = true)
    }

    @Test
    fun `unfinished staging launch rolls back to built in on cold start`() {
        assertStagingLaunchAcrossColdStart(hasStableBundle = false)
    }

    @Test
    fun `completed staging launch remains trusted on cold start`() {
        assertStagingLaunchAcrossColdStart(hasStableBundle = true, completesLaunch = true)
    }

    @Test
    fun `completed first OTA launch remains trusted on cold start`() {
        assertStagingLaunchAcrossColdStart(hasStableBundle = false, completesLaunch = true)
    }

    @Test
    fun `settling before the launch rolls back an unfinished launch and keeps its RECOVERED report`() {
        val rootDir = temporaryFolder.newFolder()
        val preferences = InMemoryPreferencesService()
        listOf("stable-bundle", "hung-bundle").forEach { bundleId ->
            val directory = createBundleDir(rootDir, bundleId)
            writeFile(directory, "index.android.bundle")
            writeManifest(directory, listOf("index.android.bundle"))
        }
        writeMetadata(
            rootDir,
            BundleMetadata(
                isolationKey = TEST_ISOLATION_KEY,
                stableBundleId = "stable-bundle",
                stagingBundleId = "hung-bundle",
                verificationPending = true,
            ),
        )
        val firstProcess = createService(rootDir, preferences)
        firstProcess.prepareLaunch(null)
        firstProcess.markLaunchStarted("hung-bundle")

        // A native update check reads the selection before React Native starts.
        val nextProcess = createService(rootDir, preferences)
        var consumed = 0
        nextProcess.settlePreviousLaunch {
            consumed++
            null
        }
        nextProcess.settlePreviousLaunch {
            consumed++
            null
        }

        assertEquals(1, consumed)
        assertEquals("stable-bundle", nextProcess.peekLaunchBundleId())
        assertFalse(loadMetadata(rootDir)!!.launchInProgress)
        assertTrue(nextProcess.getCrashHistory().contains("hung-bundle"))
        assertEquals("stable-bundle", nextProcess.prepareLaunch(null).launchedBundleId)
        assertEquals("RECOVERED", nextProcess.notifyAppReady()["status"])
    }

    @Test
    fun `settling rolls back a pending bundle whose file is gone`() {
        val rootDir = temporaryFolder.newFolder()
        val stableDir = createBundleDir(rootDir, "stable-bundle")
        writeFile(stableDir, "index.android.bundle")
        writeManifest(stableDir, listOf("index.android.bundle"))
        writeMetadata(
            rootDir,
            BundleMetadata(
                isolationKey = TEST_ISOLATION_KEY,
                stableBundleId = "stable-bundle",
                stagingBundleId = "missing-bundle",
                verificationPending = true,
            ),
        )
        val service = createService(rootDir, InMemoryPreferencesService())

        service.settlePreviousLaunch { null }

        // The selection no longer names the missing bundle, so a check reads what the launch runs.
        assertEquals("stable-bundle", loadMetadata(rootDir)!!.stagingBundleId)
        assertEquals("stable-bundle", service.peekLaunchBundleId())
        assertTrue(service.getCrashHistory().contains("missing-bundle"))
    }

    @Test
    fun `an isolation key change forgets the verified bundle it deletes`() {
        assertKeyChangeForgetsBundle(verificationPending = false)
    }

    @Test
    fun `an isolation key change forgets a pending bundle without calling it crashed`() {
        assertKeyChangeForgetsBundle(verificationPending = true)
    }

    private fun assertKeyChangeForgetsBundle(verificationPending: Boolean) {
        val rootDir = temporaryFolder.newFolder()
        val bundle = stageBundleUnderTestKey(rootDir, verificationPending)

        // A build of another key that writes nothing, such as one with no network.
        val otherBuild = createService(rootDir, isolationKey = "other-key")
        otherBuild.prepareLaunch(null)
        assertFalse(bundle.exists())

        // The original build finds its key again, and nothing it names.
        val back = createService(rootDir)
        assertNull(back.prepareLaunch(null).launchedBundleId)
        assertNull(back.getActiveUpdateState()["activeSelection"])
        assertNull(back.getActiveUpdateState()["stableSelection"])
        // It never launched here, so nothing refuses it when it is offered again.
        assertFalse(back.getCrashHistory().contains("ota-bundle"))
    }

    @Test
    fun `an isolation key change clears the metadata before it deletes the bundles`() {
        val rootDir = temporaryFolder.newFolder()
        val bundle = stageBundleUnderTestKey(rootDir)
        var bundleExistedAtWrite: Boolean? = null
        var written: BundleMetadata? = null

        createService(
            rootDir,
            isolationKey = "other-key",
            metadataWriter = { metadata, file ->
                bundleExistedAtWrite = bundle.exists()
                written = metadata
                metadata.saveToFile(file)
            },
        )

        // A crash after this write leaves only files that nothing names.
        assertEquals(true, bundleExistedAtWrite)
        assertEquals("other-key", written?.isolationKey)
        assertNull(written?.stagingBundleId)
        assertNull(written?.stagingSelection)
        assertFalse(bundle.exists())
    }

    @Test
    fun `a failed metadata write keeps the bundles and the next start cleans them`() {
        val rootDir = temporaryFolder.newFolder()
        val bundle = stageBundleUnderTestKey(rootDir)

        createService(rootDir, isolationKey = "other-key", metadataWriter = { _, _ -> false })

        // What is stored and what is on disk still agree.
        assertTrue(bundle.exists())
        assertEquals("ota-bundle", createService(rootDir).peekLaunchBundleId())

        createService(rootDir, isolationKey = "other-key")
        assertFalse(bundle.exists())
    }

    @Test
    fun `a key change reads metadata a released version wrote`() {
        val rootDir = temporaryFolder.newFolder()
        val bundle = stageBundleUnderTestKey(rootDir)
        writeReleasedMetadata(rootDir, stagingBundleId = "ota-bundle")

        createService(rootDir, isolationKey = "other-key")

        assertFalse(bundle.exists())
        assertNull(createService(rootDir).getActiveUpdateState()["activeSelection"])
    }

    // https://github.com/gronxb/hot-updater/issues/2053: the appVersion
    // strategy's key has no build in it, so a build installed over another of
    // the same app version finds the other's bundles.
    @Test
    fun `a build never launches a verified bundle older than the one it embeds`() {
        assertNewerBuildForgetsOlderBundle(verificationPending = false)
    }

    @Test
    fun `a build never launches a pending bundle older than the one it embeds`() {
        assertNewerBuildForgetsOlderBundle(verificationPending = true)
    }

    private fun assertNewerBuildForgetsOlderBundle(verificationPending: Boolean) {
        val rootDir = temporaryFolder.newFolder()
        val bundle = createCompleteBundle(rootDir, OTA_BUNDLE_ID, "ota")
        writeMetadata(
            rootDir,
            if (verificationPending) {
                BundleMetadata(
                    isolationKey = TEST_ISOLATION_KEY,
                    stagingBundleId = OTA_BUNDLE_ID,
                    verificationPending = true,
                    highestSeenCatalogs = OTA_HIGH_WATER,
                )
            } else {
                BundleMetadata(isolationKey = TEST_ISOLATION_KEY, stableBundleId = OTA_BUNDLE_ID, highestSeenCatalogs = OTA_HIGH_WATER)
            },
        )

        // Build B of the same app version embeds a bundle built after the OTA.
        val buildB = createService(rootDir, minBundleId = NEWER_BUILD_BUNDLE_ID)

        assertNull(buildB.prepareLaunch(null).launchedBundleId)
        assertFalse(bundle.exists())
        assertNull(buildB.getActiveUpdateState()["activeSelection"])
        assertNull(buildB.getActiveUpdateState()["stableSelection"])
        // It did not fail, so nothing refuses it on a build it is newer than.
        assertFalse(buildB.getCrashHistory().contains(OTA_BUNDLE_ID))
        // The scope is the same, so an older catalog is still refused.
        assertEquals(OTA_HIGH_WATER, loadMetadata(rootDir)?.highestSeenCatalogs)
    }

    @Test
    fun `a build keeps a newer staged bundle over an older stable one`() {
        val rootDir = temporaryFolder.newFolder()
        val stable = createCompleteBundle(rootDir, OTA_BUNDLE_ID, "ota")
        val staged = createCompleteBundle(rootDir, NEWER_OTA_BUNDLE_ID, "newer ota")
        writeMetadata(
            rootDir,
            BundleMetadata(
                isolationKey = TEST_ISOLATION_KEY,
                stableBundleId = OTA_BUNDLE_ID,
                stagingBundleId = NEWER_OTA_BUNDLE_ID,
                pendingTransition =
                    PendingSelectionTransition(
                        fromReleaseId = null,
                        fromBundleId = OTA_BUNDLE_ID,
                        toReleaseId = null,
                        toBundleId = NEWER_OTA_BUNDLE_ID,
                    ),
                verificationPending = true,
                highestSeenCatalogs = OTA_HIGH_WATER,
            ),
        )
        File(bundleStoreDir(rootDir), "$OTA_BUNDLE_ID.install-backup").mkdirs()

        val buildB = createService(rootDir, minBundleId = NEWER_BUILD_BUNDLE_ID)

        val launch = buildB.prepareLaunch(null)
        assertEquals(NEWER_OTA_BUNDLE_ID, launch.launchedBundleId)
        assertTrue(launch.shouldRollbackOnCrash)
        assertTrue(staged.exists())
        assertFalse(stable.exists())
        assertFalse(File(bundleStoreDir(rootDir), "$OTA_BUNDLE_ID.install-backup").exists())
        assertNull(loadMetadata(rootDir)?.stableBundleId)
        assertEquals(OTA_HIGH_WATER, loadMetadata(rootDir)?.highestSeenCatalogs)
        // A rollback of the staged bundle returns to the built-in one.
        assertEquals(NEWER_BUILD_BUNDLE_ID, loadMetadata(rootDir)?.pendingTransition?.fromBundleId)
    }

    @Test
    fun `a build keeps a stored bundle newer than the one it embeds`() {
        val rootDir = temporaryFolder.newFolder()
        val bundle = createCompleteBundle(rootDir, OTA_BUNDLE_ID, "ota")
        writeMetadata(rootDir, BundleMetadata(isolationKey = TEST_ISOLATION_KEY, stableBundleId = OTA_BUNDLE_ID))

        // The build the OTA was deployed for, or a rebuild from before it.
        val buildA = createService(rootDir, minBundleId = OLDER_BUILD_BUNDLE_ID)

        assertEquals(OTA_BUNDLE_ID, buildA.prepareLaunch(null).launchedBundleId)
        assertTrue(bundle.exists())
    }

    // The state a released version's cleanup left behind, under the same key:
    // an appVersion build of the same version, or the deprecated verbatim key.
    @Test
    fun `settling forgets a verified bundle without files`() {
        val rootDir = temporaryFolder.newFolder()
        writeMetadata(
            rootDir,
            BundleMetadata(isolationKey = TEST_ISOLATION_KEY, stagingBundleId = "ota-bundle", stagingSelection = otaSelection()),
        )
        assertSettlingForgetsTheBundle(rootDir)
    }

    @Test
    fun `settling forgets a bundle without files in metadata a released version wrote`() {
        val rootDir = temporaryFolder.newFolder()
        writeReleasedMetadata(rootDir, stagingBundleId = "ota-bundle")
        assertSettlingForgetsTheBundle(rootDir)
    }

    private fun assertSettlingForgetsTheBundle(rootDir: File) {
        val service = createService(rootDir)

        service.settlePreviousLaunch { null }

        assertNull(service.getActiveUpdateState()["activeSelection"])
        assertNull(service.prepareLaunch(null).launchedBundleId)
        assertTrue(service.getCrashHistory().bundles.isEmpty())
        assertEquals("UNCHANGED", service.notifyAppReady()["status"])
    }

    @Test
    fun `a channel reset keeps the running bundle until the next launch`() =
        runBlocking {
            val rootDir = temporaryFolder.newFolder()
            val running = createCompleteBundle(rootDir, "running-bundle", "running")
            val older = createCompleteBundle(rootDir, "older-bundle", "older")
            writeMetadata(rootDir, BundleMetadata(isolationKey = TEST_ISOLATION_KEY, stableBundleId = "running-bundle"))
            val service = createService(rootDir)
            assertEquals("running-bundle", service.prepareLaunch(null).launchedBundleId)

            assertTrue(service.resetChannel())
            // The running JavaScript still loads its files until React Native reloads.
            assertTrue(File(running, "index.android.bundle").exists())
            assertFalse(older.exists())
            assertNull(service.peekLaunchBundleId())

            // The next launch runs the built-in bundle and removes them.
            assertNull(service.prepareLaunch(null).launchedBundleId)
            assertFalse(running.exists())
            assertTrue(File(bundleStoreDir(rootDir), BundleMetadata.METADATA_FILENAME).exists())
        }

    @Test
    fun `accepting the same catalog again leaves the metadata alone`() {
        val rootDir = temporaryFolder.newFolder()
        var writes = 0
        val service =
            createService(
                rootDir,
                metadataWriter = { metadata, file ->
                    writes++
                    metadata.saveToFile(file)
                },
            )

        fun accept(
            generation: Long,
            context: String,
        ) = service.acceptReleaseCatalog("project-a", "scope-production", generation, "hash-$generation", "production", context)

        assertTrue(accept(1, "context-1"))
        val first = writes
        // Every launch's check sees the same catalog until a deploy.
        assertTrue(accept(1, "context-1"))
        assertTrue(accept(1, "context-1"))
        assertEquals(first, writes)

        // A new context or generation is stored.
        assertTrue(accept(1, "context-2"))
        assertEquals(first + 1, writes)
        assertTrue(accept(2, "context-2"))
        assertEquals(first + 2, writes)
        val metadata = loadMetadata(rootDir)
        assertEquals(CatalogHighWater(2, "hash-2"), metadata?.highestSeenCatalogs?.get("project-a|scope-production"))
        assertEquals("production\ncontext-2", metadata?.currentSelectionContexts?.get("project-a|scope-production"))
    }

    @Test
    fun `a built-in commit keeps the running bundle until the next launch`() =
        runBlocking {
            val rootDir = temporaryFolder.newFolder()
            val running = createCompleteBundle(rootDir, "running-bundle", "running")
            val older = createCompleteBundle(rootDir, "older-bundle", "older")
            writeMetadata(rootDir, BundleMetadata(isolationKey = TEST_ISOLATION_KEY, stableBundleId = "running-bundle"))
            val service = createService(rootDir)
            assertEquals("running-bundle", service.prepareLaunch(null).launchedBundleId)
            assertTrue(service.acceptReleaseCatalog("project-a", "scope-production", 1, "hash-1", "production", "context-1"))

            // The running bundle's own update check selects the built-in bundle.
            assertTrue(
                service.commitReleaseSelection(
                    PersistedSelection(
                        kind = "BUILTIN",
                        releaseId = "release-builtin",
                        bundleId = "builtin-bundle",
                        catalogId = "project-a",
                        scopeKey = "scope-production",
                        generation = 1,
                        catalogHash = "hash-1",
                        channel = "production",
                        selectionContextHash = "context-1",
                    ),
                ),
            )
            // The running JavaScript still loads its files until React Native reloads.
            assertTrue(File(running, "index.android.bundle").exists())
            assertEquals("file://${running.absolutePath}", service.getBaseURLForBundle("running-bundle"))
            assertFalse(older.exists())
            assertNull(service.peekLaunchBundleId())

            // The next launch runs the built-in bundle and removes them.
            assertNull(service.prepareLaunch(null).launchedBundleId)
            assertFalse(running.exists())
        }

    @Test
    fun `a committed receipt keeps its label for the next process`() =
        runBlocking {
            val rootDir = temporaryFolder.newFolder()
            createCompleteBundle(rootDir, "running-bundle", "running")
            writeMetadata(rootDir, BundleMetadata(isolationKey = TEST_ISOLATION_KEY, stableBundleId = "running-bundle"))
            val service = createService(rootDir)
            assertEquals("running-bundle", service.prepareLaunch(null).launchedBundleId)
            assertTrue(service.acceptReleaseCatalog("project-a", "scope-production", 2, "hash-2", "production", "context-2"))

            // A metadata-only adoption of the running bundle's Release, labeled.
            assertTrue(
                service.commitReleaseSelection(
                    PersistedSelection(
                        kind = "BUNDLE",
                        releaseId = "release-12",
                        bundleId = "running-bundle",
                        catalogId = "project-a",
                        scopeKey = "scope-production",
                        generation = 2,
                        catalogHash = "hash-2",
                        channel = "production",
                        selectionContextHash = "context-2",
                        label = 12,
                    ),
                ),
            )

            // A new process reads the receipt from the metadata file.
            val active = createService(rootDir).getActiveUpdateState()["activeSelection"] as Map<*, *>
            assertEquals(12.0, active["label"])
            assertEquals(12L, loadMetadata(rootDir)?.stableSelection?.label)
        }

    @Test
    fun `the running receipt keeps its label while a built-in rollback waits for a restart`() =
        runBlocking {
            val rootDir = temporaryFolder.newFolder()
            createCompleteBundle(rootDir, "running-bundle", "running")
            val labeled =
                PersistedSelection(
                    kind = "BUNDLE",
                    releaseId = "release-12",
                    bundleId = "running-bundle",
                    catalogId = "project-a",
                    scopeKey = "scope-production",
                    generation = 1,
                    catalogHash = "hash-1",
                    channel = "production",
                    selectionContextHash = "context-1",
                    label = 12,
                )
            writeMetadata(
                rootDir,
                BundleMetadata(
                    isolationKey = TEST_ISOLATION_KEY,
                    stableBundleId = "running-bundle",
                    stableSelection = labeled,
                ),
            )
            val service = createService(rootDir)
            assertEquals("running-bundle", service.prepareLaunch(null).launchedBundleId)
            assertTrue(service.acceptReleaseCatalog("project-a", "scope-production", 2, "hash-2", "production", "context-2"))

            // A rollback to the built-in bundle, for the next launch.
            assertTrue(
                service.commitReleaseSelection(
                    PersistedSelection(
                        kind = "BUILTIN",
                        releaseId = "release-builtin",
                        bundleId = "builtin-bundle",
                        catalogId = "project-a",
                        scopeKey = "scope-production",
                        generation = 2,
                        catalogHash = "hash-2",
                        channel = "production",
                        selectionContextHash = "context-2",
                    ),
                ),
            )

            val state = service.getActiveUpdateState()
            assertEquals("BUILTIN", (state["activeSelection"] as Map<*, *>)["kind"])
            val running = state["runningSelection"] as Map<*, *>
            assertEquals("running-bundle", running["bundleId"])
            assertEquals(12.0, running["label"])
            // A new process runs the built-in bundle.
            val restarted = createService(rootDir)
            assertFalse(restarted.getActiveUpdateState().containsKey("runningSelection"))
            restarted.prepareLaunch(null)
            assertTrue(restarted.getActiveUpdateState().containsKey("runningSelection"))
            assertNull(restarted.getActiveUpdateState()["runningSelection"])
        }

    @Test
    fun `a receipt an earlier SDK wrote has no label`() {
        val selection =
            PersistedSelection.fromJson(
                JSONObject(
                    """{"kind":"BUNDLE","releaseId":"release-3","bundleId":"running-bundle","catalogId":"project-a",""" +
                        """"scopeKey":"scope-production","generation":1,"catalogHash":"hash-1","channel":"production",""" +
                        """"selectionContextHash":"context-1"}""",
                ),
            )
        assertEquals("release-3", selection.releaseId)
        assertNull(selection.label)
        assertNull(selection.toMap()["label"])
        assertTrue(selection.toJson().isNull("label"))
        // Receipts that differ only by their label or pre-transition context hash select the same thing.
        assertTrue(selection.copy(label = 3).sameSelection(selection))
        assertTrue(selection.copy(selectionContextHash = "context-2").sameSelection(selection))
        assertFalse(selection.copy(generation = 2).sameSelection(selection))
    }

    @Test
    fun `a new process removes the bundle a reset kept`() =
        runBlocking {
            val rootDir = temporaryFolder.newFolder()
            val running = createCompleteBundle(rootDir, "running-bundle", "running")
            writeMetadata(rootDir, BundleMetadata(isolationKey = TEST_ISOLATION_KEY, stableBundleId = "running-bundle"))
            val service = createService(rootDir)
            assertEquals("running-bundle", service.prepareLaunch(null).launchedBundleId)
            assertTrue(service.resetChannel())
            assertTrue(running.exists())

            // Android's reload restarts the process, which launches from a new store.
            val nextProcess = createService(rootDir)
            assertNull(nextProcess.prepareLaunch(null).launchedBundleId)
            assertFalse(running.exists())
            assertEquals(listOf(BundleMetadata.METADATA_FILENAME), bundleStoreDir(rootDir).list()?.sorted())
        }

    @Test
    fun `an install after a channel reset keeps the running bundle until the next launch`() =
        runBlocking {
            val rootDir = temporaryFolder.newFolder()
            val running = createCompleteBundle(rootDir, "running-bundle", "running")
            writeMetadata(rootDir, BundleMetadata(isolationKey = TEST_ISOLATION_KEY, stableBundleId = "running-bundle"))
            val bundleContent = "next-bundle"
            val assets = linkedMapOf("index.android.bundle" to sha256(rootDir, bundleContent))
            val manifest = manifestJson("next-bundle", assets)
            val service =
                createService(
                    rootDir,
                    downloadService =
                        MappingDownloadService(
                            mapOf(
                                "https://example.com/manifest.json" to manifest,
                                "https://example.com/index.android.bundle" to bundleContent,
                            ),
                        ),
                )
            assertEquals("running-bundle", service.prepareLaunch(null).launchedBundleId)
            assertTrue(service.resetChannel())
            val stale = createCompleteBundle(rootDir, "stale-bundle", "stale")

            // The app stages the next bundle without a reload, as the running JavaScript does after a reset.
            service.updateBundle(
                bundleId = "next-bundle",
                manifestUrl = "https://example.com/manifest.json",
                manifestFileHash = sha256(rootDir, manifest),
                assets = assets.mapValues { (path, hash) -> ChangedAssetDescriptor("https://example.com/$path", hash) },
                progressCallback = {},
            )

            // The install's cleanup ran, and the running JavaScript still loads its files.
            assertFalse(stale.exists())
            assertTrue(File(running, "index.android.bundle").exists())
            assertEquals("file://${running.absolutePath}", service.getBaseURLForBundle("running-bundle"))
            assertEquals("next-bundle", loadMetadata(rootDir)?.stagingBundleId)

            // The next launch runs the staged bundle and removes the one the reset kept.
            assertEquals("next-bundle", service.prepareLaunch(null).launchedBundleId)
            assertFalse(running.exists())
            assertTrue(File(bundleStoreDir(rootDir), "next-bundle/index.android.bundle").exists())
        }

    @Test
    fun `an install keeps the running bundle even when the reset could not name it`() =
        runBlocking {
            val rootDir = temporaryFolder.newFolder()
            val running = createCompleteBundle(rootDir, "running-bundle", "running")
            writeMetadata(rootDir, BundleMetadata(isolationKey = TEST_ISOLATION_KEY, stableBundleId = "running-bundle"))
            val bundleContent = "next-bundle"
            val assets = linkedMapOf("index.android.bundle" to sha256(rootDir, bundleContent))
            val manifest = manifestJson("next-bundle", assets)
            val service =
                createService(
                    rootDir,
                    downloadService =
                        MappingDownloadService(
                            mapOf(
                                "https://example.com/manifest.json" to manifest,
                                "https://example.com/index.android.bundle" to bundleContent,
                            ),
                        ),
                )
            assertEquals("running-bundle", service.prepareLaunch(null).launchedBundleId)
            assertTrue(service.resetChannel())
            // The retained-bundle marker is lost; the running bundle still runs.
            File(bundleStoreDir(rootDir), "retained-bundle").delete()

            service.updateBundle(
                bundleId = "next-bundle",
                manifestUrl = "https://example.com/manifest.json",
                manifestFileHash = sha256(rootDir, manifest),
                assets = assets.mapValues { (path, hash) -> ChangedAssetDescriptor("https://example.com/$path", hash) },
                progressCallback = {},
            )

            assertTrue(File(running, "index.android.bundle").exists())
        }

    @Test
    fun `a channel reset before a launch removes every bundle`() =
        runBlocking {
            val rootDir = temporaryFolder.newFolder()
            val stable = createCompleteBundle(rootDir, "stable-bundle", "stable")
            writeMetadata(rootDir, BundleMetadata(isolationKey = TEST_ISOLATION_KEY, stableBundleId = "stable-bundle"))
            val service = createService(rootDir)

            assertTrue(service.resetChannel())
            assertFalse(stable.exists())
        }

    @Test
    fun `settling keeps the stable bundle when only the staged one lost its files`() {
        val rootDir = temporaryFolder.newFolder()
        val stable = createBundleDir(rootDir, "stable-bundle")
        writeFile(stable, "index.android.bundle")
        writeManifest(stable, listOf("index.android.bundle"))
        writeMetadata(
            rootDir,
            BundleMetadata(
                isolationKey = TEST_ISOLATION_KEY,
                stableBundleId = "stable-bundle",
                stagingBundleId = "ota-bundle",
                stagingSelection = otaSelection(),
            ),
        )
        val service = createService(rootDir)

        assertEquals("stable-bundle", service.prepareLaunch(null).launchedBundleId)

        val active = service.getActiveUpdateState()["activeSelection"] as Map<*, *>
        assertEquals("stable-bundle", active["bundleId"])
    }

    // A rollback to a stable bundle whose files were gone left its selection active.
    @Test
    fun `settling forgets a selection a rollback left without a bundle`() {
        val rootDir = temporaryFolder.newFolder()
        writeMetadata(rootDir, BundleMetadata(isolationKey = TEST_ISOLATION_KEY, stagingSelection = otaSelection()))
        val service = createService(rootDir)

        service.settlePreviousLaunch { null }

        assertNull(service.getActiveUpdateState()["activeSelection"])
    }

    @Test
    fun `settling keeps a built in selection and a pending bundle with files`() {
        val rootDir = temporaryFolder.newFolder()
        val pending = createBundleDir(rootDir, "pending-bundle")
        writeFile(pending, "index.android.bundle")
        writeManifest(pending, listOf("index.android.bundle"))
        writeMetadata(
            rootDir,
            BundleMetadata(isolationKey = TEST_ISOLATION_KEY, stagingBundleId = "pending-bundle", verificationPending = true),
        )
        createService(rootDir).settlePreviousLaunch { null }
        assertEquals("pending-bundle", loadMetadata(rootDir)!!.stagingBundleId)
        assertTrue(loadMetadata(rootDir)!!.verificationPending)

        writeMetadata(
            rootDir,
            BundleMetadata(
                isolationKey = TEST_ISOLATION_KEY,
                stagingSelection = otaSelection().copy(kind = "BUILTIN", bundleId = HotUpdaterImpl.getMinBundleId()),
            ),
        )
        val builtIn = createService(rootDir)
        builtIn.settlePreviousLaunch { null }
        assertEquals("BUILTIN", (builtIn.getActiveUpdateState()["activeSelection"] as Map<*, *>)["kind"])
    }

    @Test
    fun `metadata in another schema is not loaded`() {
        val rootDir = temporaryFolder.newFolder()
        val stableDir = createBundleDir(rootDir, "stable-bundle")
        writeFile(stableDir, "index.android.bundle")
        writeManifest(stableDir, listOf("index.android.bundle"))
        File(bundleStoreDir(rootDir), BundleMetadata.METADATA_FILENAME).writeText(
            JSONObject()
                .put("schema", "metadata-v3")
                .put("isolationKey", TEST_ISOLATION_KEY)
                .put("stableBundleId", "stable-bundle")
                .put("verificationPending", false)
                .toString(),
        )

        val preferences = InMemoryPreferencesService()
        preferences.setItem("HotUpdaterBundleURL", File(stableDir, "index.android.bundle").absolutePath)

        assertNull(loadMetadata(rootDir))
        val service = createService(rootDir, preferences)
        assertNull(service.prepareLaunch(null).launchedBundleId)
        assertNull(service.getBundleId())
        assertEquals("", service.getBaseURL())
    }

    private fun assertStagingLaunchAcrossColdStart(
        hasStableBundle: Boolean,
        completesLaunch: Boolean = false,
    ) {
        val rootDir = temporaryFolder.newFolder()
        val preferences = InMemoryPreferencesService()
        val stableBundleId = if (hasStableBundle) "stable-bundle" else null
        listOfNotNull(stableBundleId, "hung-bundle").forEach { bundleId ->
            val directory = createBundleDir(rootDir, bundleId)
            writeFile(directory, "index.android.bundle")
            writeManifest(directory, listOf("index.android.bundle"))
        }
        writeMetadata(
            rootDir,
            BundleMetadata(
                isolationKey = TEST_ISOLATION_KEY,
                stableBundleId = stableBundleId,
                stagingBundleId = "hung-bundle",
                verificationPending = true,
            ),
        )
        val firstProcess = createService(rootDir, preferences)
        val firstLaunch = firstProcess.prepareLaunch(null)
        assertEquals("hung-bundle", firstLaunch.launchedBundleId)
        assertTrue(firstLaunch.shouldRollbackOnCrash)
        firstProcess.markLaunchStarted("hung-bundle")

        assertEquals("hung-bundle", firstProcess.prepareLaunch(null).launchedBundleId)
        assertFalse(firstProcess.getCrashHistory().contains("hung-bundle"))
        if (completesLaunch) {
            firstProcess.markLaunchCompleted("hung-bundle")
        }

        // Issue #1321: simulate process termination without a crash marker.
        val secondProcess = createService(rootDir, preferences)
        val nextLaunch = secondProcess.prepareLaunch(null)
        assertEquals(if (completesLaunch) "hung-bundle" else stableBundleId, nextLaunch.launchedBundleId)
        assertFalse(nextLaunch.shouldRollbackOnCrash)
        assertEquals(!completesLaunch, secondProcess.getCrashHistory().contains("hung-bundle"))
        if (!completesLaunch) {
            assertEquals("RECOVERED", secondProcess.notifyAppReady()["status"])
        }
        val thirdProcess = createService(rootDir, preferences)
        assertEquals(nextLaunch.launchedBundleId, thirdProcess.prepareLaunch(null).launchedBundleId)
    }

    @Test
    fun `headless staging launch stays pending on the next cold start`() {
        val rootDir = temporaryFolder.newFolder()
        val preferences = InMemoryPreferencesService()
        listOf("stable-bundle", "staged-bundle").forEach { bundleId ->
            val directory = createBundleDir(rootDir, bundleId)
            writeFile(directory, "index.android.bundle")
            writeManifest(directory, listOf("index.android.bundle"))
        }
        writeMetadata(
            rootDir,
            BundleMetadata(
                isolationKey = TEST_ISOLATION_KEY,
                stableBundleId = "stable-bundle",
                stagingBundleId = "staged-bundle",
                verificationPending = true,
            ),
        )
        // Issue #1468: a headless JS task (a background FCM message) prepares the
        // launch without an activity, so first content never appears.
        val headlessLaunch = createService(rootDir, preferences).prepareLaunch(null)
        assertEquals("staged-bundle", headlessLaunch.launchedBundleId)
        assertTrue(headlessLaunch.shouldRollbackOnCrash)

        // The OS reclaims the cached process, then the user opens the app.
        val nextProcess = createService(rootDir, preferences)
        val nextLaunch = nextProcess.prepareLaunch(null)
        assertEquals("staged-bundle", nextLaunch.launchedBundleId)
        assertTrue(nextLaunch.shouldRollbackOnCrash)
        assertFalse(nextProcess.getCrashHistory().contains("staged-bundle"))
        assertEquals("PENDING", nextProcess.notifyAppReady()["status"])
    }

    @Test
    fun `peekLaunchBundleId reads the next launch without preparing it`() {
        val rootDir = temporaryFolder.newFolder()
        val preferences = InMemoryPreferencesService()
        assertNull(createService(rootDir, preferences).peekLaunchBundleId())
        listOf("stable-bundle", "staged-bundle").forEach { bundleId ->
            val directory = createBundleDir(rootDir, bundleId)
            writeFile(directory, "index.android.bundle")
            writeManifest(directory, listOf("index.android.bundle"))
        }
        val metadata =
            BundleMetadata(
                isolationKey = TEST_ISOLATION_KEY,
                stableBundleId = "stable-bundle",
                stagingBundleId = "staged-bundle",
                verificationPending = true,
            )
        writeMetadata(rootDir, metadata)
        val service = createService(rootDir, preferences)
        val saved = loadMetadata(rootDir)

        assertEquals("staged-bundle", service.peekLaunchBundleId())
        assertEquals("staged-bundle", service.peekLaunchBundleId())
        assertEquals(saved, loadMetadata(rootDir))
        val launch = service.prepareLaunch(null)
        assertEquals("staged-bundle", launch.launchedBundleId)
        assertTrue(launch.shouldRollbackOnCrash)
    }

    @Test
    fun `peekLaunchBundleId skips a staged bundle the launch would not load`() {
        val rootDir = temporaryFolder.newFolder()
        val preferences = InMemoryPreferencesService()
        val stableDirectory = createBundleDir(rootDir, "stable-bundle")
        writeFile(stableDirectory, "index.android.bundle")
        writeManifest(stableDirectory, listOf("index.android.bundle"))
        writeMetadata(
            rootDir,
            BundleMetadata(
                isolationKey = TEST_ISOLATION_KEY,
                stableBundleId = "stable-bundle",
                stagingBundleId = "missing-bundle",
                verificationPending = true,
            ),
        )
        assertEquals("stable-bundle", createService(rootDir, preferences).peekLaunchBundleId())

        val stagedDirectory = createBundleDir(rootDir, "staged-bundle")
        writeFile(stagedDirectory, "index.android.bundle")
        writeManifest(stagedDirectory, listOf("index.android.bundle"))
        writeMetadata(
            rootDir,
            BundleMetadata(
                isolationKey = TEST_ISOLATION_KEY,
                stableBundleId = "stable-bundle",
                stagingBundleId = "staged-bundle",
                verificationPending = true,
                launchInProgress = true,
            ),
        )
        // Settling rolls back a pending bundle whose launch never finished.
        val nextProcess = createService(rootDir, preferences)
        nextProcess.settlePreviousLaunch { null }
        assertEquals("stable-bundle", nextProcess.peekLaunchBundleId())
        assertFalse(loadMetadata(rootDir)!!.launchInProgress)
    }

    @Test
    fun `launch start records only the pending staged bundle`() {
        val rootDir = temporaryFolder.newFolder()
        val preferences = InMemoryPreferencesService()
        listOf("stable-bundle", "staged-bundle").forEach { bundleId ->
            val directory = createBundleDir(rootDir, bundleId)
            writeFile(directory, "index.android.bundle")
            writeManifest(directory, listOf("index.android.bundle"))
        }
        writeMetadata(
            rootDir,
            BundleMetadata(
                isolationKey = TEST_ISOLATION_KEY,
                stableBundleId = "stable-bundle",
                stagingBundleId = "staged-bundle",
                verificationPending = true,
            ),
        )
        val process = createService(rootDir, preferences)
        process.prepareLaunch(null)

        // The activity can start after JS staged another bundle, or after first
        // content already verified this one.
        process.markLaunchStarted("stable-bundle")
        assertFalse(loadMetadata(rootDir)!!.launchInProgress)
        process.markLaunchCompleted("staged-bundle")
        process.markLaunchStarted("staged-bundle")
        assertFalse(loadMetadata(rootDir)!!.launchInProgress)

        val nextLaunch = createService(rootDir, preferences).prepareLaunch(null)
        assertEquals("staged-bundle", nextLaunch.launchedBundleId)
        assertFalse(nextLaunch.shouldRollbackOnCrash)
    }

    // Issue #1469: a launch that ends before first content without a crash marker
    // may be a user leaving early rather than a hang.
    @Test
    fun `unfinished launch retries the bundle once before crash history`() =
        runBlocking {
            val rootDir = temporaryFolder.newFolder()
            val preferences = InMemoryPreferencesService()
            leaveUnfinishedLaunch(rootDir, preferences)

            // The next process still rolls back at once and reports RECOVERED.
            val recovered = createRetryService(rootDir, preferences)
            assertEquals("stable-bundle", recovered.prepareLaunch(null).launchedBundleId)
            assertEquals("RECOVERED", recovered.notifyAppReady()["status"])
            assertFalse(loadCrashedHistory(rootDir).contains("retried-bundle"))
            assertEquals(InterruptedLaunch("retried-bundle"), loadCrashedHistory(rootDir).interruptedLaunch)
            // The session that recovered refuses the bundle, even after first content.
            recovered.markLaunchCompleted("stable-bundle")
            assertTrue(recovered.getCrashHistory().contains("retried-bundle"))
            assertUpdateFailure(installRetriedBundle(recovered, rootDir), "BUNDLE_IN_CRASHED_HISTORY", null)

            // A later process installs it again.
            val retrying = createRetryService(rootDir, preferences)
            assertEquals("stable-bundle", retrying.prepareLaunch(null).launchedBundleId)
            assertFalse(retrying.getCrashHistory().contains("retried-bundle"))
            assertNull(installRetriedBundle(retrying, rootDir))

            // The retry ends before first content too: now crash history keeps it.
            val retryLaunch = createRetryService(rootDir, preferences)
            assertEquals("retried-bundle", retryLaunch.prepareLaunch(null).launchedBundleId)
            retryLaunch.markLaunchStarted("retried-bundle")
            val next = createRetryService(rootDir, preferences)
            assertEquals("stable-bundle", next.prepareLaunch(null).launchedBundleId)
            assertEquals("RECOVERED", next.notifyAppReady()["status"])
            assertTrue(loadCrashedHistory(rootDir).contains("retried-bundle"))
            assertNull(loadCrashedHistory(rootDir).interruptedLaunch)
            next.markLaunchCompleted("stable-bundle")
            val later = createRetryService(rootDir, preferences)
            later.prepareLaunch(null)
            assertUpdateFailure(installRetriedBundle(later, rootDir), "BUNDLE_IN_CRASHED_HISTORY", null)
        }

    @Test
    fun `retried bundle that reaches first content is verified`() =
        runBlocking {
            val rootDir = temporaryFolder.newFolder()
            val preferences = InMemoryPreferencesService()
            leaveUnfinishedLaunch(rootDir, preferences)
            val recovered = createRetryService(rootDir, preferences)
            recovered.prepareLaunch(null)
            recovered.markLaunchCompleted("stable-bundle")
            val retrying = createRetryService(rootDir, preferences)
            retrying.prepareLaunch(null)
            assertNull(installRetriedBundle(retrying, rootDir))

            val retryLaunch = createRetryService(rootDir, preferences)
            assertEquals("retried-bundle", retryLaunch.prepareLaunch(null).launchedBundleId)
            retryLaunch.markLaunchStarted("retried-bundle")
            retryLaunch.markLaunchCompleted("retried-bundle")

            assertEquals("UPDATE_APPLIED", retryLaunch.notifyAppReady()["status"])
            assertTrue(loadCrashedHistory(rootDir).bundles.isEmpty())
            assertNull(loadCrashedHistory(rootDir).interruptedLaunch)
            val next = createRetryService(rootDir, preferences).prepareLaunch(null)
            assertEquals("retried-bundle", next.launchedBundleId)
            assertFalse(next.shouldRollbackOnCrash)
        }

    @Test
    fun `retry waits for a session that showed content`() {
        val rootDir = temporaryFolder.newFolder()
        val preferences = InMemoryPreferencesService()
        leaveUnfinishedLaunch(rootDir, preferences)

        // A headless process consumes the unfinished launch and never renders.
        val headless = createRetryService(rootDir, preferences)
        assertEquals("stable-bundle", headless.prepareLaunch(null).launchedBundleId)
        assertTrue(headless.getCrashHistory().contains("retried-bundle"))

        // The user's next open is the first session that recovered.
        val opened = createRetryService(rootDir, preferences)
        opened.prepareLaunch(null)
        assertTrue(opened.getCrashHistory().contains("retried-bundle"))
        opened.markLaunchCompleted("stable-bundle")
        assertTrue(opened.getCrashHistory().contains("retried-bundle"))

        val later = createRetryService(rootDir, preferences)
        later.prepareLaunch(null)
        assertFalse(later.getCrashHistory().contains("retried-bundle"))
    }

    @Test
    fun `retry readies after content from the built-in bundle`() {
        val rootDir = temporaryFolder.newFolder()
        val preferences = InMemoryPreferencesService()
        leaveUnfinishedLaunch(rootDir, preferences, stableBundleId = null)
        val recovered = createRetryService(rootDir, preferences)
        assertNull(recovered.prepareLaunch(null).launchedBundleId)

        // First content of the built-in bundle reports no bundle ID.
        recovered.markLaunchCompleted(null)

        val later = createRetryService(rootDir, preferences)
        later.prepareLaunch(null)
        assertFalse(later.getCrashHistory().contains("retried-bundle"))
    }

    @Test
    fun `crash of a retried bundle adds it to crash history`() =
        runBlocking {
            val rootDir = temporaryFolder.newFolder()
            val preferences = InMemoryPreferencesService()
            leaveUnfinishedLaunch(rootDir, preferences)
            val recovered = createRetryService(rootDir, preferences)
            recovered.prepareLaunch(null)
            recovered.markLaunchCompleted("stable-bundle")
            val retrying = createRetryService(rootDir, preferences)
            retrying.prepareLaunch(null)
            assertNull(installRetriedBundle(retrying, rootDir))
            assertEquals("retried-bundle", createRetryService(rootDir, preferences).prepareLaunch(null).launchedBundleId)

            // That launch crashed before first content and left a crash marker.
            val next =
                createRetryService(rootDir, preferences)
                    .prepareLaunch(PendingCrashRecovery(launchedBundleId = "retried-bundle", shouldRollback = true))

            assertEquals("stable-bundle", next.launchedBundleId)
            assertTrue(loadCrashedHistory(rootDir).contains("retried-bundle"))
            assertNull(loadCrashedHistory(rootDir).interruptedLaunch)
        }

    @Test
    fun `clearing crash history drops a waiting retry`() {
        val rootDir = temporaryFolder.newFolder()
        val preferences = InMemoryPreferencesService()
        leaveUnfinishedLaunch(rootDir, preferences)
        val recovered = createRetryService(rootDir, preferences)
        recovered.prepareLaunch(null)

        assertTrue(recovered.clearCrashHistory())

        assertFalse(recovered.getCrashHistory().contains("retried-bundle"))
        assertNull(loadCrashedHistory(rootDir).interruptedLaunch)
    }

    @Test
    fun `malformed retry record keeps crash history`() {
        val rootDir = temporaryFolder.newFolder()
        File(bundleStoreDir(rootDir), CrashedHistory.CRASHED_HISTORY_FILENAME).writeText(
            """{"bundles":[{"bundleId":"crashed-bundle","crashedAt":1}],"maxHistorySize":10,"interruptedLaunch":{}}""",
        )

        val history = createService(rootDir).getCrashHistory()

        assertEquals(listOf("crashed-bundle"), history.bundles.map { it.bundleId })
        assertNull(history.interruptedLaunch)
    }

    @Test
    fun `resolveBundleFile uses single manifest bundle at root`() {
        val rootDir = temporaryFolder.newFolder("root-manifest-bundle")
        val service = createService(rootDir)
        val bundleDir = createBundleDir(rootDir, "bundle-root")
        val expectedBundleFile = writeFile(bundleDir, "foo.android.bundle")

        writeManifest(bundleDir, listOf("foo.android.bundle"))

        assertResolvedBundlePath(service, bundleDir, expectedBundleFile)
    }

    @Test
    fun `reading an asset keeps the running release's own bytes until relaunch`() {
        val root = temporaryFolder.newFolder()
        val service = createService(root)
        for ((id, bytes) in mapOf("running" to "old", "staged" to "new")) {
            val directory = createBundleDir(root, id)
            writeFile(directory, "assets/image.bmp", bytes)
            writeFile(directory, "assets/unlisted.bmp", bytes)
            writeManifest(directory, listOf("assets/image.bmp"))
        }
        assertEquals("old", service.readAsset("running", "assets/image.bmp").decodeToString())
        assertEquals("new", service.readAsset("staged", "assets/image.bmp").decodeToString())
        org.junit.Assert.assertThrows(IllegalArgumentException::class.java) { service.readAsset("running", "assets/unlisted.bmp") }
        org.junit.Assert.assertThrows(IllegalArgumentException::class.java) { service.readAsset("running", "../staged/assets/image.bmp") }
    }

    @Test
    fun `cold launch uses the host entry alongside another bundle asset`() {
        val root = temporaryFolder.newFolder()
        val directory = createBundleDir(root, OTA_BUNDLE_ID)
        val entry = writeFile(directory, "runtime.bin")
        writeFile(directory, "resources.android.bundle")
        writeManifest(directory, listOf("runtime.bin", "resources.android.bundle"))
        writeMetadata(root, BundleMetadata(isolationKey = TEST_ISOLATION_KEY, stableBundleId = OTA_BUNDLE_ID))

        val launch = createService(root, artifactEntry = ArtifactEntry("runtime.bin")).prepareLaunch(null)
        assertEquals(OTA_BUNDLE_ID, launch.launchedBundleId)
        assertEquals(entry.canonicalFile, File(launch.bundleUrl).canonicalFile)
    }

    @Test
    fun `resolveBundleFile uses single nested manifest bundle`() {
        val rootDir = temporaryFolder.newFolder("nested-manifest-bundle")
        val service = createService(rootDir)
        val bundleDir = createBundleDir(rootDir, "bundle-nested")
        val expectedBundleFile = writeFile(bundleDir, "dist/foo.android.bundle")

        writeManifest(bundleDir, listOf("dist/foo.android.bundle"))

        assertResolvedBundlePath(service, bundleDir, expectedBundleFile)
    }

    @Test
    fun `resolveBundleFile rejects a manifest with missing assets even when root index exists`() {
        val rootDir = temporaryFolder.newFolder("no-android-candidate")
        val service = createService(rootDir)
        val bundleDir = createBundleDir(rootDir, "bundle-no-candidate")
        writeFile(bundleDir, "index.android.bundle")

        writeManifest(bundleDir, listOf("index.ios.bundle", "assets/image.png"))

        assertNull(invokeResolveBundleFile(service, bundleDir))
    }

    @Test
    fun `resolveBundleFile rejects a manifest with multiple android bundle candidates`() {
        val rootDir = temporaryFolder.newFolder("multiple-android-candidates")
        val service = createService(rootDir)
        val bundleDir = createBundleDir(rootDir, "bundle-multiple-candidates")
        writeFile(bundleDir, "index.android.bundle")

        writeFile(bundleDir, "foo.android.bundle")
        writeFile(bundleDir, "dist/bar.android.bundle")
        writeManifest(bundleDir, listOf("foo.android.bundle", "dist/bar.android.bundle"))

        assertNull(invokeResolveBundleFile(service, bundleDir))
    }

    @Test
    fun `a declared manifest entry selects one executable alongside other bundle assets`() {
        val root = temporaryFolder.newFolder()
        val dir = createBundleDir(root, OTA_BUNDLE_ID)
        val service = createService(root)
        val entry = writeFile(dir, "index.android.bundle")
        writeFile(dir, "other.android.bundle")
        writeFile(dir, "data.bin")
        writeManifest(dir, listOf(entry.name, "other.android.bundle", "data.bin"))
        val file = File(dir, "manifest.json")
        val manifest = JSONObject(file.readText())
        for (invalid in listOf("missing.android.bundle", "../index.android.bundle", "data.bin")) {
            file.writeText(manifest.put("entryFile", invalid).toString())
            assertNull(invokeResolveBundleFile(service, dir))
        }
        file.writeText(manifest.put("entryFile", entry.name).toString())
        assertResolvedBundlePath(service, dir, entry)
    }

    @Test
    fun `resolveBundleFile returns null when manifest escapes root and no fallback exists`() {
        val rootDir = temporaryFolder.newFolder("escaped-manifest-path")
        val service = createService(rootDir)
        val bundleDir = createBundleDir(rootDir, "bundle-escaped-path")

        writeFile(bundleStoreDir(rootDir), "outside.android.bundle")
        writeManifest(bundleDir, listOf("../outside.android.bundle"))

        assertNull(invokeResolveBundleFile(service, bundleDir))
    }

    @Test
    fun `resolveBundleFile returns null when manifest target is missing and no fallback exists`() {
        val rootDir = temporaryFolder.newFolder("missing-manifest-target")
        val service = createService(rootDir)
        val bundleDir = createBundleDir(rootDir, "bundle-missing-target")

        writeManifest(bundleDir, listOf("dist/missing.android.bundle"))

        assertNull(invokeResolveBundleFile(service, bundleDir))
    }

    @Test
    fun `resolveBundleFile rejects root index without manifest`() {
        val rootDir = temporaryFolder.newFolder("legacy-root-index")
        val service = createService(rootDir)
        val bundleDir = createBundleDir(rootDir, "bundle-legacy")
        writeFile(bundleDir, "index.android.bundle")

        assertNull(invokeResolveBundleFile(service, bundleDir))
    }

    @Test
    fun `resolveBundleFile returns null when manifest and root index are both missing`() {
        val rootDir = temporaryFolder.newFolder("missing-everything")
        val service = createService(rootDir)
        val bundleDir = createBundleDir(rootDir, "bundle-invalid")

        assertNull(invokeResolveBundleFile(service, bundleDir))
    }

    @Test
    fun `launch seal selects a bundle without checking each file`() {
        val rootDir = temporaryFolder.newFolder("launch-seal")
        val stableDir = createBundleDir(rootDir, "stable-bundle")
        val entry = writeFile(stableDir, "index.android.bundle")
        val image = writeFile(stableDir, "assets/logo.png")
        writeManifest(stableDir, listOf("index.android.bundle", "assets/logo.png"))
        writeMetadata(
            rootDir,
            BundleMetadata(isolationKey = TEST_ISOLATION_KEY, stableBundleId = stableDir.name),
        )

        // The first launch checks every file the manifest names, then seals the directory.
        assertEquals(stableDir.name, createService(rootDir).prepareLaunch(null).launchedBundleId)
        assertTrue(File(stableDir, BundleFileStorageService.LAUNCH_SEAL_FILENAME).isFile)

        // A later process reads the seal and the entry file, not each asset.
        assertTrue(image.delete())
        val next = createService(rootDir).prepareLaunch(null)
        assertEquals(stableDir.name, next.launchedBundleId)
        assertEquals(entry.absolutePath, next.bundleUrl)
    }

    @Test
    fun `launch seal of another manifest falls back to the full check`() {
        val rootDir = temporaryFolder.newFolder("launch-seal-stale")
        val stableDir = createBundleDir(rootDir, "stable-bundle")
        writeFile(stableDir, "index.android.bundle")
        writeManifest(stableDir, listOf("index.android.bundle"))
        writeMetadata(
            rootDir,
            BundleMetadata(isolationKey = TEST_ISOLATION_KEY, stableBundleId = stableDir.name),
        )
        assertEquals(stableDir.name, createService(rootDir).prepareLaunch(null).launchedBundleId)

        // A replaced manifest naming a missing file invalidates the seal.
        writeManifest(stableDir, listOf("index.android.bundle", "assets/missing.png"))
        val manifest = File(stableDir, "manifest.json")
        assertTrue(manifest.setLastModified(manifest.lastModified() + 60_000))

        assertNull(createService(rootDir).prepareLaunch(null).launchedBundleId)
    }

    @Test
    fun `prepareLaunch rolls back invalid staging and selects stable bundle`() {
        val rootDir = temporaryFolder.newFolder("rollback-to-stable")
        val preferences = InMemoryPreferencesService()
        val service = createService(rootDir, preferences)

        val stagingDir = createBundleDir(rootDir, "staging-bundle")
        writeFile(stagingDir, "dist/staging.android.bundle")
        writeManifest(
            stagingDir,
            listOf(
                "dist/staging.android.bundle",
                "assets/missing.png",
            ),
        )

        val stableDir = createBundleDir(rootDir, "stable-bundle")
        val stableBundleFile = writeFile(stableDir, "dist/stable.android.bundle")
        writeManifest(stableDir, listOf("dist/stable.android.bundle"))

        writeMetadata(
            rootDir,
            BundleMetadata(
                isolationKey = TEST_ISOLATION_KEY,
                stableBundleId = stableDir.name,
                stagingBundleId = stagingDir.name,
                verificationPending = true,
            ),
        )

        val selection = service.prepareLaunch(null)
        val report = service.notifyAppReady()

        assertEquals(stableBundleFile.absolutePath, selection.bundleUrl)
        assertEquals(stableDir.name, selection.launchedBundleId)
        assertFalse(selection.shouldRollbackOnCrash)
        assertFalse(stagingDir.exists())
        assertEquals("RECOVERED", report["status"])
        assertEquals(stagingDir.name, report["fromBundleId"])
        assertEquals(stableDir.name, report["toBundleId"])
        assertEquals("appVersion", report["updateStrategy"])

        val metadata = loadMetadata(rootDir)
        assertNotNull(metadata)
        assertEquals(stableDir.name, metadata?.stagingBundleId)
        assertNull(metadata?.stableBundleId)
        assertFalse(metadata?.verificationPending ?: true)
        assertEquals(stableBundleFile.absolutePath, preferences.getItem("HotUpdaterBundleURL"))
    }

    @Test
    fun `prepareLaunch falls back to built in bundle when staging and stable are both invalid`() {
        val rootDir = temporaryFolder.newFolder("fallback-to-built-in")
        val service = createService(rootDir)

        val stagingDir = createBundleDir(rootDir, "staging-bundle")
        writeManifest(stagingDir, listOf("dist/missing.android.bundle"))

        val stableDir = createBundleDir(rootDir, "stable-bundle")
        writeManifest(stableDir, listOf("../outside.android.bundle"))

        writeMetadata(
            rootDir,
            BundleMetadata(
                isolationKey = TEST_ISOLATION_KEY,
                stableBundleId = stableDir.name,
                stagingBundleId = stagingDir.name,
                verificationPending = true,
            ),
        )

        val selection = service.prepareLaunch(null)
        val report = service.notifyAppReady()

        assertEquals("assets://index.android.bundle", selection.bundleUrl)
        assertNull(selection.launchedBundleId)
        assertFalse(selection.shouldRollbackOnCrash)
        assertFalse(stagingDir.exists())
        assertEquals("RECOVERED", report["status"])
        assertEquals(stagingDir.name, report["fromBundleId"])
        assertEquals(HotUpdaterImpl.getMinBundleId(), report["toBundleId"])
        assertEquals("appVersion", report["updateStrategy"])
    }

    @Test
    fun `getBundleId falls back to built in while staging verification is pending`() {
        val rootDir = temporaryFolder.newFolder("pending-staging-built-in")
        val service = createService(rootDir)

        val stagingDir = createBundleDir(rootDir, "staging-bundle")
        writeFile(stagingDir, "index.android.bundle")
        writeManifest(stagingDir, listOf("index.android.bundle"))

        writeMetadata(
            rootDir,
            BundleMetadata(
                isolationKey = TEST_ISOLATION_KEY,
                stableBundleId = null,
                stagingBundleId = stagingDir.name,
                verificationPending = true,
            ),
        )

        assertNull(service.getBundleId())
        assertEquals("", service.getBaseURL())
        assertTrue(service.getManifest().isEmpty())
    }

    @Test
    fun `getBundleId returns launched staging bundle while verification is pending`() {
        val rootDir = temporaryFolder.newFolder("pending-staging-active")
        val preferences = InMemoryPreferencesService()
        val service = createService(rootDir, preferences)

        val stagingDir = createBundleDir(rootDir, "staging-bundle")
        val stagingBundleFile = writeFile(stagingDir, "index.android.bundle")
        writeManifest(stagingDir, listOf("index.android.bundle"))

        writeMetadata(
            rootDir,
            BundleMetadata(
                isolationKey = TEST_ISOLATION_KEY,
                stableBundleId = null,
                stagingBundleId = stagingDir.name,
                verificationPending = true,
            ),
        )

        preferences.setItem("HotUpdaterBundleURL", stagingBundleFile.absolutePath)

        assertEquals(stagingDir.name, service.getBundleId())
    }

    @Test
    fun `markLaunchCompleted records update applied transition`() {
        val rootDir = temporaryFolder.newFolder("update-applied-transition")
        // JS reads the launch report on its own thread right after first
        // content saved the verified metadata and before it wrote the report.
        // That read waits for the report instead of answering UNCHANGED.
        val concurrentRead = ConcurrentLaunchReportRead()
        val service =
            createService(
                rootDir,
                metadataWriter = { metadata, file ->
                    val saved = metadata.saveToFile(file)
                    if (!metadata.verificationPending) {
                        concurrentRead.startOnce()
                    }
                    saved
                },
            )
        concurrentRead.service = service

        val stableDir = createBundleDir(rootDir, "stable-bundle")
        writeFile(stableDir, "index.android.bundle")
        writeManifest(stableDir, listOf("index.android.bundle"))

        val stagingDir = createBundleDir(rootDir, "staging-bundle")
        writeFile(stagingDir, "index.android.bundle")
        writeManifest(stagingDir, listOf("index.android.bundle"))

        writeMetadata(
            rootDir,
            BundleMetadata(
                isolationKey = TEST_ISOLATION_KEY,
                stableBundleId = stableDir.name,
                stagingBundleId = stagingDir.name,
                verificationPending = true,
            ),
        )

        assertEquals(stagingDir.name, service.prepareLaunch(null).launchedBundleId)
        assertEquals(mapOf("status" to "PENDING"), service.notifyAppReady())

        concurrentRead.arm()
        service.markLaunchCompleted(stagingDir.name)
        val expected =
            mapOf(
                "status" to "UPDATE_APPLIED",
                "fromBundleId" to stableDir.name,
                "toBundleId" to stagingDir.name,
                "updateStrategy" to "appVersion",
            )

        assertEquals(expected, concurrentRead.join())
        assertEquals(expected, service.notifyAppReady())
    }

    /**
     * Calls notifyAppReady once on its own thread, as JS does, from inside a
     * metadata write. The write waits until the read started and then up to a
     * second for it, so a read that doesn't wait for the writer's lock answers
     * while the write is unfinished.
     */
    private class ConcurrentLaunchReportRead {
        @Volatile
        var service: BundleFileStorageService? = null
        private val armed = AtomicBoolean(false)
        private val started = CountDownLatch(1)
        private val finished = CountDownLatch(1)

        @Volatile
        private var report: Map<String, Any?>? = null
        private var thread: Thread? = null

        fun arm() = armed.set(true)

        fun startOnce() {
            val service = service ?: return
            if (!armed.compareAndSet(true, false)) return
            thread =
                Thread {
                    started.countDown()
                    report = service.notifyAppReady()
                    finished.countDown()
                }.also { it.start() }
            started.await(5, TimeUnit.SECONDS)
            finished.await(1, TimeUnit.SECONDS)
        }

        /** The report the read returned, null if it never ran or didn't finish. */
        fun join(): Map<String, Any?>? {
            thread?.join(5_000)
            return report
        }
    }

    @Test
    fun `a bundle staged after this launch leaves the launch unchanged`() {
        val rootDir = temporaryFolder.newFolder()
        val preferences = InMemoryPreferencesService()
        val service = createService(rootDir, preferences)
        assertNull(service.prepareLaunch(null).launchedBundleId)
        assertEquals(mapOf("status" to "UNCHANGED"), service.notifyAppReady())

        // A download in this session stages the next launch's bundle.
        val stagedDir = createBundleDir(rootDir, "staged-bundle")
        writeFile(stagedDir, "index.android.bundle")
        writeManifest(stagedDir, listOf("index.android.bundle"))
        writeMetadata(
            rootDir,
            BundleMetadata(
                isolationKey = TEST_ISOLATION_KEY,
                stagingBundleId = stagedDir.name,
                verificationPending = true,
            ),
        )

        // A root that mounts again after its activity is recreated reads this
        // launch again. It must not wait for the staged bundle.
        assertEquals(mapOf("status" to "UNCHANGED"), service.notifyAppReady())

        val nextProcess = createService(rootDir, preferences)
        assertEquals(stagedDir.name, nextProcess.prepareLaunch(null).launchedBundleId)
        assertEquals(mapOf("status" to "PENDING"), nextProcess.notifyAppReady())
    }

    @Test
    fun `first OTA reuses a built in asset the build re-encoded from the same source`() =
        runBlocking {
            val rootDir = temporaryFolder.newFolder("first-ota-re-encoded-built-in")
            val bundleContent = "target-bundle"
            val sourceContent = "source-image"
            val packagedContent = "crunched-image"
            val assets =
                linkedMapOf(
                    "index.android.bundle" to sha256(rootDir, bundleContent),
                    "drawable-mdpi/image.png" to sha256(rootDir, sourceContent),
                    "drawable-mdpi/changed.png" to sha256(rootDir, "changed-image"),
                )
            val manifest = manifestJson("target-bundle", assets)
            val downloads =
                MappingDownloadService(
                    mapOf(
                        "https://example.com/manifest.json" to manifest,
                        "https://example.com/index.android.bundle" to bundleContent,
                        "https://example.com/drawable-mdpi/changed.png" to "changed-image",
                    ),
                )
            val service =
                createService(
                    rootDir,
                    downloadService = downloads,
                    builtInAssetResolver =
                        SourceMappingBuiltInAssetResolver(
                            mapOf(
                                "drawable-mdpi/image.png" to (sha256(rootDir, sourceContent) to packagedContent),
                                // The store build's source of this one is older.
                                "drawable-mdpi/changed.png" to (sha256(rootDir, "old-image") to "crunched-old"),
                            ),
                        ),
                )

            service.updateBundle(
                bundleId = "target-bundle",
                manifestUrl = "https://example.com/manifest.json",
                manifestFileHash = sha256(rootDir, manifest),
                assets = assets.mapValues { (path, hash) -> ChangedAssetDescriptor("https://example.com/$path", hash) },
                progressCallback = {},
            )

            assertEquals(
                setOf(
                    "https://example.com/manifest.json",
                    "https://example.com/drawable-mdpi/changed.png",
                    "https://example.com/index.android.bundle",
                ),
                downloads.calls.toSet(),
            )
            val targetDir = File(bundleStoreDir(rootDir), "target-bundle")
            assertEquals(packagedContent, File(targetDir, "drawable-mdpi/image.png").readText())
            assertEquals("changed-image", File(targetDir, "drawable-mdpi/changed.png").readText())
            assertFalse(File(targetDir, "builtin-assets.json").exists())
            assertEquals("target-bundle", loadMetadata(rootDir)?.stagingBundleId)
        }

    @Test
    fun `manifest driven install reuses matching built in asset before first OTA`() =
        runBlocking {
            val rootDir = temporaryFolder.newFolder("first-ota-manifest-install")
            val bundleContent = "target-bundle"
            val imageContent = "target-image"
            val assets =
                linkedMapOf(
                    "index.android.bundle" to sha256(rootDir, bundleContent),
                    "assets/image.png" to sha256(rootDir, imageContent),
                )
            val manifest = manifestJson("target-bundle", assets)
            val downloads =
                MappingDownloadService(
                    mapOf(
                        "https://example.com/manifest.json" to manifest,
                        "https://example.com/index.android.bundle" to bundleContent,
                    ),
                )
            val service =
                createService(
                    rootDir,
                    downloadService = downloads,
                    builtInAssetResolver =
                        MappingBuiltInAssetResolver(
                            mapOf("assets/image.png" to imageContent),
                        ),
                )

            val progress = CopyOnWriteArrayList<UpdateProgressPayload>()
            service.updateBundle(
                bundleId = "target-bundle",
                manifestUrl = "https://example.com/manifest.json",
                manifestFileHash = sha256(rootDir, manifest),
                assets =
                    assets.mapValues { (path, hash) ->
                        ChangedAssetDescriptor(
                            fileUrl = "https://example.com/$path",
                            fileHash = hash,
                        )
                    },
                progressCallback = { progress.add(it) },
            )

            assertEquals(1, progress.last().details?.totalFilesCount)
            assertEquals(
                listOf("index.android.bundle"),
                progress
                    .last()
                    .details
                    ?.files
                    ?.map { it.path },
            )
            assertTrue(progress.any { it.progress in 0.15..0.2 && it.details?.totalFilesCount == 0 })
            val targetDir = File(bundleStoreDir(rootDir), "target-bundle")
            assertEquals(bundleContent, File(targetDir, "index.android.bundle").readText())
            assertEquals(imageContent, File(targetDir, "assets/image.png").readText())
            assertEquals("target-bundle", loadMetadata(rootDir)?.stagingBundleId)
            assertEquals(
                listOf(
                    "https://example.com/manifest.json",
                    "https://example.com/index.android.bundle",
                ),
                downloads.calls,
            )
        }

    @Test
    fun `staging many local files reports progress twenty to thirty times`() =
        runBlocking {
            for ((files, reports) in listOf(39 to 39, 40 to 20, 59 to 30)) {
                val root = temporaryFolder.newFolder("staging-progress-$files")
                val builtIn = (listOf("index.android.bundle") + (1 until files).map { "assets/$it.png" }).associateWith { "content" }
                val hash = sha256(root, "content")
                val manifest = manifestJson("target", builtIn.mapValues { hash })
                val downloads = MappingDownloadService(mapOf("https://example.com/manifest.json" to manifest))
                val service = createService(root, downloadService = downloads, builtInAssetResolver = MappingBuiltInAssetResolver(builtIn))
                val progress = CopyOnWriteArrayList<UpdateProgressPayload>()

                service.updateBundle(
                    "target",
                    "https://example.com/manifest.json",
                    sha256(root, manifest),
                    builtIn.mapValues { (path, _) -> ChangedAssetDescriptor("https://example.com/$path", hash) },
                ) { progress.add(it) }

                // The manifest's own download also ends at 0.15, so the first report is left out.
                val staging = progress.map { it.progress }.filter { it > 0.15 && it < 0.2 }
                assertEquals("$files files", reports - 1, staging.size)
                assertEquals(staging.sorted(), staging)
                assertEquals("content", File(bundleStoreDir(root), "target/assets/${files - 1}.png").readText())
            }
        }

    @Test
    fun `an install copies built-in files in one batch that ends before the downloads`() =
        runBlocking {
            val manifestUrl = "https://example.com/manifest.json"
            for (copyFails in listOf(false, true)) {
                val root = temporaryFolder.newFolder()
                val hashes = mapOf("assets/image.png" to "image", "index.android.bundle" to "new").mapValues { sha256(root, it.value) }
                val manifest = manifestJson("target", hashes)
                val events = CopyOnWriteArrayList<String>()
                val builtIn =
                    object : BuiltInAssetResolver {
                        override fun copyIfMatches(
                            assetPath: String,
                            expectedHash: String,
                            destination: File,
                        ): Boolean {
                            events += "copy"
                            check(!copyFails) { "unreadable" }
                            return MappingBuiltInAssetResolver(mapOf("assets/image.png" to "image"))
                                .copyIfMatches(assetPath, expectedHash, destination)
                        }

                        override fun beginBatch() {
                            events += "begin"
                        }

                        override fun endBatch() {
                            events += "end"
                        }
                    }
                val resolver =
                    RecordingArtifactFileResolver {
                        events += "ask"
                        "https://example.com/$it"
                    }

                val downloads =
                    MappingDownloadService(mapOf(manifestUrl to manifest, "https://example.com/index.android.bundle" to "new"))

                val result =
                    runCatching {
                        createService(root, downloadService = downloads, builtInAssetResolver = builtIn).updateBundle(
                            "target",
                            manifestUrl,
                            sha256(root, manifest),
                            emptyMap(),
                            fileResolver = resolver,
                        ) {}
                    }

                assertEquals("$result", copyFails, result.isFailure)
                assertEquals(
                    // The install ends the batch again when it is over, which does nothing.
                    if (copyFails) listOf("begin", "copy", "end") else listOf("begin", "copy", "copy", "end", "ask", "end"),
                    events,
                )
            }
        }

    @Test
    fun `manifest driven install downloads original when matching current asset is corrupt`() =
        runBlocking {
            val rootDir = temporaryFolder.newFolder("corrupt-current-asset")
            val preferences = InMemoryPreferencesService()
            writeMetadata(rootDir, BundleMetadata(isolationKey = TEST_ISOLATION_KEY, stableBundleId = "active-bundle"))
            val targetContent = "verified-target-bundle"
            val targetHash = sha256(rootDir, targetContent)
            val activeDir = createBundleDir(rootDir, "active-bundle")
            val activeBundleFile = writeFile(activeDir, "index.android.bundle", "corrupt")
            File(activeDir, "manifest.json").writeText(
                manifestJson("active-bundle", mapOf("index.android.bundle" to targetHash)),
            )
            preferences.setItem("HotUpdaterBundleURL", activeBundleFile.absolutePath)

            val targetManifest =
                manifestJson("target-bundle", mapOf("index.android.bundle" to targetHash))
            val downloads =
                MappingDownloadService(
                    mapOf(
                        "https://example.com/manifest.json" to targetManifest,
                        "https://example.com/index.android.bundle" to targetContent,
                    ),
                )
            val service = createService(rootDir, preferences, downloads)

            service.updateBundle(
                bundleId = "target-bundle",
                manifestUrl = "https://example.com/manifest.json",
                manifestFileHash = sha256(rootDir, targetManifest),
                assets =
                    mapOf(
                        "index.android.bundle" to
                            ChangedAssetDescriptor(
                                fileUrl = "https://example.com/index.android.bundle",
                                fileHash = targetHash,
                            ),
                    ),
                progressCallback = {},
            )

            assertEquals(
                targetContent,
                File(bundleStoreDir(rootDir), "target-bundle/index.android.bundle").readText(),
            )
            assertTrue(downloads.calls.contains("https://example.com/index.android.bundle"))
        }

    @Test
    fun `a guarded channel reset keeps the channel for a stale selection`() =
        runBlocking {
            val rootDir = temporaryFolder.newFolder("guarded-reset")
            val service = createService(rootDir)

            fun accept(
                generation: Long,
                context: String,
            ) = service.acceptReleaseCatalog(
                catalogId = "project-a",
                scopeKey = "scope-pr-2",
                generation = generation,
                catalogHash = "hash-$generation",
                channel = "pr-2",
                selectionContextHash = context,
            )

            suspend fun reset(
                generation: Long,
                context: String,
            ) = service.resetChannelIfSelectionCurrent(
                catalogId = "project-a",
                scopeKey = "scope-pr-2",
                generation = generation,
                catalogHash = "hash-$generation",
                channel = "pr-2",
                selectionContextHash = context,
            )
            assertTrue(accept(3, "context-3"))
            // A newer catalog of the channel arrives before the leave.
            assertTrue(accept(4, "context-4"))

            assertFalse(reset(3, "context-3"))
            // Nothing was reset: the newer catalog's selection still stages.
            assertTrue(
                service.isReleaseSelectionCurrent(
                    catalogId = "project-a",
                    scopeKey = "scope-pr-2",
                    generation = 4,
                    catalogHash = "hash-4",
                    channel = "pr-2",
                    selectionContextHash = "context-4",
                ),
            )

            assertTrue(reset(4, "context-4"))
            assertFalse(
                service.isReleaseSelectionCurrent(
                    catalogId = "project-a",
                    scopeKey = "scope-pr-2",
                    generation = 4,
                    catalogHash = "hash-4",
                    channel = "pr-2",
                    selectionContextHash = "context-4",
                ),
            )
        }

    @Test
    fun `catalog high water rejects replay and survives channel reset`() =
        runBlocking {
            val rootDir = temporaryFolder.newFolder("release-high-water")
            val service = createService(rootDir)

            assertTrue(
                service.acceptReleaseCatalog(
                    catalogId = "project-a",
                    scopeKey = "scope-production",
                    generation = 2,
                    catalogHash = "hash-2",
                    channel = "production",
                    selectionContextHash = "context-2",
                ),
            )
            assertFalse(
                service.acceptReleaseCatalog(
                    catalogId = "project-a",
                    scopeKey = "scope-production",
                    generation = 1,
                    catalogHash = "hash-1",
                    channel = "production",
                    selectionContextHash = "context-1",
                ),
            )
            assertFalse(
                service.acceptReleaseCatalog(
                    catalogId = "project-a",
                    scopeKey = "scope-production",
                    generation = 2,
                    catalogHash = "different-hash",
                    channel = "production",
                    selectionContextHash = "context-2",
                ),
            )

            assertTrue(service.resetChannel())
            val metadata = loadMetadata(rootDir)
            assertEquals(
                CatalogHighWater(generation = 2, catalogHash = "hash-2"),
                metadata?.highestSeenCatalogs?.get("project-a|scope-production"),
            )
            // A selection made before the reset no longer stages.
            assertFalse(
                service.isReleaseSelectionCurrent(
                    catalogId = "project-a",
                    scopeKey = "scope-production",
                    generation = 2,
                    catalogHash = "hash-2",
                    channel = "production",
                    selectionContextHash = "context-2",
                ),
            )
            // The same catalog, checked again, selects again.
            assertTrue(
                service.acceptReleaseCatalog(
                    catalogId = "project-a",
                    scopeKey = "scope-production",
                    generation = 2,
                    catalogHash = "hash-2",
                    channel = "production",
                    selectionContextHash = "context-2",
                ),
            )
        }

    @Test
    fun `same bundle adoption refreshes its receipt without changing bytes`() =
        runBlocking {
            val rootDir = temporaryFolder.newFolder("same-bundle-adoption")
            val service = createService(rootDir)
            val bundleDir = createBundleDir(rootDir, "bundle-one")
            writeFile(bundleDir, "index.android.bundle")
            writeManifest(bundleDir, listOf("index.android.bundle"))
            val oldSelection =
                releaseSelection(
                    releaseId = "release-one",
                    bundleId = bundleDir.name,
                    generation = 1,
                    catalogHash = "hash-1",
                    selectionContextHash = "context-1",
                )
            writeMetadata(
                rootDir,
                BundleMetadata(
                    isolationKey = TEST_ISOLATION_KEY,
                    stagingBundleId = bundleDir.name,
                    stagingSelection = oldSelection,
                    pendingTransition =
                        PendingSelectionTransition(
                            fromReleaseId = "release-zero",
                            fromBundleId = "bundle-zero",
                            toReleaseId = "release-one",
                            toBundleId = bundleDir.name,
                        ),
                ),
            )
            assertTrue(
                service.acceptReleaseCatalog(
                    catalogId = "project-a",
                    scopeKey = "scope-production",
                    generation = 2,
                    catalogHash = "hash-2",
                    channel = "production",
                    selectionContextHash = "context-2",
                ),
            )
            val newSelection =
                releaseSelection(
                    releaseId = "release-two",
                    bundleId = bundleDir.name,
                    generation = 2,
                    catalogHash = "hash-2",
                    selectionContextHash = "context-2",
                )

            assertTrue(service.commitReleaseSelection(newSelection))

            assertTrue(bundleDir.isDirectory)
            assertEquals(newSelection, loadMetadata(rootDir)?.stagingSelection)
            assertFalse(loadMetadata(rootDir)?.verificationPending ?: true)
            // The launch reports the adopted Release as the one applied.
            assertEquals(
                PendingSelectionTransition("release-zero", "bundle-zero", "release-two", bundleDir.name),
                loadMetadata(rootDir)?.pendingTransition,
            )
        }

    @Test
    fun `a selection committed while first content arrives keeps the launch verified`() {
        val rootDir = temporaryFolder.newFolder("selection-during-launch-completion")
        val race = LaunchCompletionRace(rootDir)

        // The commit read the metadata before first content and writes it after.
        val service =
            race.run(
                pausesWrite = { it.verificationPending && it.stagingSelection == race.newSelection },
                first = { runBlocking { assertTrue(it.commitReleaseSelection(race.newSelection)) } },
                duringPause = { it.markLaunchCompleted(race.bundleId) },
            )

        val metadata = loadMetadata(rootDir)
        assertFalse(metadata?.verificationPending ?: true)
        assertEquals(race.newSelection, metadata?.stagingSelection)
        assertNull(metadata?.pendingTransition)
        assertEquals(
            mapOf(
                "status" to "UPDATE_APPLIED",
                "fromReleaseId" to "release-zero",
                "fromBundleId" to "bundle-zero",
                "toReleaseId" to "release-two",
                "toBundleId" to race.bundleId,
                "updateStrategy" to "appVersion",
            ),
            service.notifyAppReady(),
        )

        // The next launch runs the bundle as verified and reports nothing new.
        val nextProcess = createService(rootDir)
        val selection = nextProcess.prepareLaunch(null)
        assertEquals(race.bundleId, selection.launchedBundleId)
        assertFalse(selection.shouldRollbackOnCrash)
        nextProcess.markLaunchCompleted(race.bundleId)
        assertEquals(mapOf("status" to "UNCHANGED"), nextProcess.notifyAppReady())
    }

    @Test
    fun `first content arriving while a selection commits keeps the selection`() {
        val rootDir = temporaryFolder.newFolder("launch-completion-during-selection")
        val race = LaunchCompletionRace(rootDir)

        // First content read the metadata before the commit and writes it after.
        val service =
            race.run(
                pausesWrite = { !it.verificationPending && it.stagingSelection == race.oldSelection },
                first = { it.markLaunchCompleted(race.bundleId) },
                duringPause = { runBlocking { assertTrue(it.commitReleaseSelection(race.newSelection)) } },
            )

        val metadata = loadMetadata(rootDir)
        assertFalse(metadata?.verificationPending ?: true)
        assertEquals(race.newSelection, metadata?.stagingSelection)
        assertNull(metadata?.pendingTransition)
        assertEquals("UPDATE_APPLIED", service.notifyAppReady()["status"])
    }

    /**
     * A staged bundle pending its first content, whose Release a newer catalog
     * selects again. [run] pauses the metadata write [pausesWrite] matches
     * until the other writer returns, or a bound when that writer waits for
     * the paused one.
     */
    private inner class LaunchCompletionRace(
        private val rootDir: File,
    ) {
        val bundleId = "bundle-one"
        val oldSelection = releaseSelection("release-one", bundleId, 1, "hash-1", "context-1")
        val newSelection = releaseSelection("release-two", bundleId, 2, "hash-2", "context-2")

        fun run(
            pausesWrite: (BundleMetadata) -> Boolean,
            first: (BundleFileStorageService) -> Unit,
            duringPause: (BundleFileStorageService) -> Unit,
        ): BundleFileStorageService {
            val bundleDir = createBundleDir(rootDir, bundleId)
            writeFile(bundleDir, "index.android.bundle")
            writeManifest(bundleDir, listOf("index.android.bundle"))
            writeMetadata(
                rootDir,
                BundleMetadata(
                    isolationKey = TEST_ISOLATION_KEY,
                    stagingBundleId = bundleId,
                    stagingSelection = oldSelection,
                    verificationPending = true,
                    pendingTransition = PendingSelectionTransition("release-zero", "bundle-zero", "release-one", bundleId),
                ),
            )
            val paused = CountDownLatch(1)
            val otherWriterReturned = CountDownLatch(1)
            val hasPaused = AtomicBoolean(false)
            val service =
                createService(
                    rootDir,
                    metadataWriter = { metadata, file ->
                        if (pausesWrite(metadata) && hasPaused.compareAndSet(false, true)) {
                            paused.countDown()
                            otherWriterReturned.await(2, TimeUnit.SECONDS)
                        }
                        metadata.saveToFile(file)
                    },
                )
            val launch = service.prepareLaunch(null)
            assertEquals(bundleId, launch.launchedBundleId)
            assertTrue(launch.shouldRollbackOnCrash)
            assertTrue(service.acceptReleaseCatalog("project-a", "scope-production", 2, "hash-2", "production", "context-2"))

            val executor = Executors.newFixedThreadPool(2)
            try {
                val firstWrite = executor.submit { first(service) }
                assertTrue(paused.await(5, TimeUnit.SECONDS))
                val otherWrite =
                    executor.submit {
                        duringPause(service)
                        otherWriterReturned.countDown()
                    }
                firstWrite.get(10, TimeUnit.SECONDS)
                otherWrite.get(10, TimeUnit.SECONDS)
            } finally {
                executor.shutdownNow()
            }
            return service
        }
    }

    @Test
    fun `a committed selection makes another scope's selection stale`() =
        runBlocking {
            val rootDir = temporaryFolder.newFolder("selection-across-scopes")
            val service = createService(rootDir)
            val bundleDir = createBundleDir(rootDir, "bundle-one")
            writeFile(bundleDir, "index.android.bundle")
            writeManifest(bundleDir, listOf("index.android.bundle"))
            writeMetadata(
                rootDir,
                BundleMetadata(isolationKey = TEST_ISOLATION_KEY, stagingBundleId = bundleDir.name),
            )
            assertTrue(service.acceptReleaseCatalog("project-a", "scope-production", 1, "hash-1", "production", "context-1"))
            assertTrue(service.acceptReleaseCatalog("project-a", "scope-beta", 1, "hash-beta", "beta", "context-beta"))
            val beta =
                PersistedSelection(
                    kind = "BUNDLE",
                    releaseId = "release-beta",
                    bundleId = bundleDir.name,
                    catalogId = "project-a",
                    scopeKey = "scope-beta",
                    generation = 1,
                    catalogHash = "hash-beta",
                    channel = "beta",
                    selectionContextHash = "context-beta",
                )

            assertTrue(service.commitReleaseSelection(beta))

            // A production check kept from before the beta commit no longer stages.
            assertFalse(service.isReleaseSelectionCurrent("project-a", "scope-production", 1, "hash-1", "production", "context-1"))
            assertTrue(service.isReleaseSelectionCurrent("project-a", "scope-beta", 1, "hash-beta", "beta", "context-beta"))
        }

    @Test
    fun `crash restores the complete stable receipt but retains newer high water`() {
        val rootDir = temporaryFolder.newFolder("release-crash-ledger")
        val service = createService(rootDir)
        val stableDir = createBundleDir(rootDir, "bundle-one")
        writeFile(stableDir, "index.android.bundle")
        writeManifest(stableDir, listOf("index.android.bundle"))
        val stagingDir = createBundleDir(rootDir, "bundle-two")
        writeFile(stagingDir, "index.android.bundle")
        writeManifest(stagingDir, listOf("index.android.bundle"))
        val stableSelection =
            releaseSelection("release-one", stableDir.name, 1, "hash-1", "context-1")
        val stagingSelection =
            releaseSelection("release-two", stagingDir.name, 2, "hash-2", "context-2")
        writeMetadata(
            rootDir,
            BundleMetadata(
                isolationKey = TEST_ISOLATION_KEY,
                stableBundleId = stableDir.name,
                stagingBundleId = stagingDir.name,
                stableSelection = stableSelection,
                stagingSelection = stagingSelection,
                pendingUpdateStrategy = "appVersion",
                pendingTransition =
                    PendingSelectionTransition(
                        fromReleaseId = stableSelection.releaseId,
                        fromBundleId = stableSelection.bundleId,
                        toReleaseId = stagingSelection.releaseId,
                        toBundleId = stagingSelection.bundleId,
                    ),
                verificationPending = true,
                highestSeenCatalogs =
                    mapOf(
                        "project-a|scope-production" to
                            CatalogHighWater(generation = 2, catalogHash = "hash-2"),
                    ),
                currentSelectionContexts =
                    mapOf("project-a|scope-production" to "production\ncontext-2"),
            ),
        )

        val launch =
            service.prepareLaunch(
                PendingCrashRecovery(
                    launchedBundleId = stagingDir.name,
                    shouldRollback = true,
                ),
            )
        val report = service.notifyAppReady()
        val metadata = loadMetadata(rootDir)

        assertEquals(stableDir.name, launch.launchedBundleId)
        assertEquals("RECOVERED", report["status"])
        assertEquals("release-two", report["fromReleaseId"])
        assertEquals("release-one", report["toReleaseId"])
        assertEquals(stableSelection, metadata?.stagingSelection)
        assertEquals(
            CatalogHighWater(generation = 2, catalogHash = "hash-2"),
            metadata?.highestSeenCatalogs?.get("project-a|scope-production"),
        )
        assertTrue(service.getCrashHistory().contains(stagingDir.name))
    }

    @Test
    fun `manifest driven install moves blocking work off caller dispatcher`() {
        val rootDir = temporaryFolder.newFolder("manifest-install-dispatcher")
        val preferences = InMemoryPreferencesService()
        val downloadService = RecordingFailedDownloadService()
        val service = createService(rootDir, preferences, downloadService)
        val activeDir = createBundleDir(rootDir, "active-bundle")
        val activeBundleFile = writeFile(activeDir, "index.android.bundle")
        writeManifest(activeDir, listOf("index.android.bundle"))

        preferences.setItem("HotUpdaterBundleURL", activeBundleFile.absolutePath)

        Executors
            .newSingleThreadExecutor { runnable -> Thread(runnable, "manifest-caller") }
            .asCoroutineDispatcher()
            .use { callerDispatcher ->
                runBlocking(callerDispatcher) {
                    val result =
                        runCatching {
                            service.updateBundle(
                                bundleId = "target-bundle",
                                manifestUrl = "https://example.com/manifest.json",
                                manifestFileHash = "manifest-hash",
                                assets = emptyMap(),
                                progressCallback = {},
                            )
                        }
                    assertTrue(result.exceptionOrNull() is HotUpdaterException)
                }
            }

        val manifestCall = downloadService.calls.first()
        assertEquals("https://example.com/manifest.json", manifestCall.first)
        assertFalse(
            "Manifest install ran on the caller dispatcher: ${manifestCall.second}",
            manifestCall.second.contains("manifest-caller"),
        )
    }

    @Test
    fun `reused bytes cannot bypass mismatched descriptor contracts`() =
        runBlocking {
            for (kind in listOf("missing", "mismatch", "extra", "missing-original")) {
                val root = temporaryFolder.newFolder(kind)
                val hash = sha256(root, "target")
                val manifest = manifestJson("target", mapOf("index.android.bundle" to hash))
                val downloads = MappingDownloadService(mapOf("https://example.com/manifest.json" to manifest))
                val service =
                    createService(
                        root,
                        downloadService = downloads,
                        builtInAssetResolver = MappingBuiltInAssetResolver(mapOf("index.android.bundle" to "target")),
                    )
                val descriptors = mutableMapOf("index.android.bundle" to ChangedAssetDescriptor("https://example.com/bundle", hash))
                when (kind) {
                    "missing" -> {
                        descriptors.clear()
                    }

                    "mismatch" -> {
                        descriptors["index.android.bundle"] = ChangedAssetDescriptor("https://example.com/bundle", "wrong")
                    }

                    "extra" -> {
                        descriptors["extra.png"] = ChangedAssetDescriptor("https://example.com/extra", hash)
                    }

                    "missing-original" -> {
                        descriptors["index.android.bundle"] = ChangedAssetDescriptor(null, hash)
                    }
                }
                val result =
                    runCatching {
                        service.updateBundle(
                            "target",
                            "https://example.com/manifest.json",
                            sha256(root, manifest),
                            descriptors,
                        ) {}
                    }
                assertTrue("Contract $kind must fail closed", result.isFailure)
                assertNull(loadMetadata(root)?.stagingBundleId)
            }
        }

    @Test
    fun `cached target is repaired before activation`() =
        runBlocking {
            val root = temporaryFolder.newFolder("corrupt-cached-target")
            val hash = sha256(root, "correct")
            val manifest = manifestJson("target", mapOf("index.android.bundle" to hash))
            val cached = createBundleDir(root, "target")
            writeFile(cached, "manifest.json", manifest)
            writeFile(cached, "index.android.bundle", "CORRUPT")
            val downloads =
                MappingDownloadService(
                    mapOf(
                        "https://example.com/manifest.json" to manifest,
                        "https://example.com/bundle" to "correct",
                    ),
                )
            val service = createService(root, downloadService = downloads, builtInAssetResolver = MappingBuiltInAssetResolver(emptyMap()))
            service.updateBundle(
                "target",
                "https://example.com/manifest.json",
                sha256(root, manifest),
                mapOf("index.android.bundle" to ChangedAssetDescriptor("https://example.com/bundle", hash)),
            ) {}
            assertEquals("correct", File(cached, "index.android.bundle").readText())
            assertEquals("target", loadMetadata(root)?.stagingBundleId)
            assertTrue(downloads.calls.contains("https://example.com/bundle"))
        }

    @Test
    fun `failed final rename restores existing bundle`() =
        runBlocking {
            val root = temporaryFolder.newFolder("failed-final-rename")
            val preferences = InMemoryPreferencesService()
            val target = createCompleteBundle(root, "target", "old")
            val oldBundleFile = File(target, "index.android.bundle")
            preferences.setItem("HotUpdaterBundleURL", oldBundleFile.absolutePath)
            writeMetadata(
                root,
                BundleMetadata(
                    isolationKey = TEST_ISOLATION_KEY,
                    stagingBundleId = "target",
                ),
            )
            val manifest = manifestJson("target", mapOf("index.android.bundle" to sha256(root, "new")))
            val downloads =
                MappingDownloadService(
                    mapOf(
                        "https://example.com/manifest.json" to manifest,
                        "https://example.com/bundle" to "new",
                    ),
                )
            val service =
                createService(
                    root,
                    preferences = preferences,
                    downloadService = downloads,
                    builtInAssetResolver = MappingBuiltInAssetResolver(emptyMap()),
                    directoryRenamer = { source, destination ->
                        if (source.name == "target.tmp" && destination.name == "target") {
                            false
                        } else {
                            source.renameTo(destination)
                        }
                    },
                )

            val result =
                runCatching {
                    service.updateBundle(
                        "target",
                        "https://example.com/manifest.json",
                        sha256(root, manifest),
                        mapOf(
                            "index.android.bundle" to
                                ChangedAssetDescriptor("https://example.com/bundle", sha256(root, "new")),
                        ),
                    ) {}
                }

            assertUpdateFailure(
                result.exceptionOrNull(),
                "MOVE_OPERATION_FAILED",
                UpdateFailure.install(UpdateFailureReason.STORAGE),
            )
            assertEquals("old", oldBundleFile.readText())
            assertFalse(File(bundleStoreDir(root), "target.install-backup").exists())
            assertEquals(oldBundleFile.absolutePath, preferences.getItem("HotUpdaterBundleURL"))
            assertEquals("target", loadMetadata(root)?.stagingBundleId)
        }

    @Test
    fun `metadata write failure restores preference and existing bundle`() =
        runBlocking {
            val root = temporaryFolder.newFolder("failed-metadata-write")
            val preferences = InMemoryPreferencesService()
            val target = createCompleteBundle(root, "target", "old")
            val oldBundleFile = File(target, "index.android.bundle")
            preferences.setItem("HotUpdaterBundleURL", oldBundleFile.absolutePath)
            val previousMetadata =
                BundleMetadata(
                    isolationKey = TEST_ISOLATION_KEY,
                    stagingBundleId = "target",
                )
            writeMetadata(root, previousMetadata)
            val newHash = sha256(root, "new")
            val manifest = manifestJson("target", mapOf("index.android.bundle" to newHash))
            val service =
                createService(
                    root,
                    preferences = preferences,
                    downloadService =
                        MappingDownloadService(
                            mapOf(
                                "https://example.com/manifest.json" to manifest,
                                "https://example.com/bundle" to "new",
                            ),
                        ),
                    builtInAssetResolver = MappingBuiltInAssetResolver(emptyMap()),
                    metadataWriter = { _, _ -> false },
                )

            val result =
                runCatching {
                    service.updateBundle(
                        "target",
                        "https://example.com/manifest.json",
                        sha256(root, manifest),
                        mapOf(
                            "index.android.bundle" to ChangedAssetDescriptor("https://example.com/bundle", newHash),
                        ),
                    ) {}
                }

            assertUpdateFailure(
                result.exceptionOrNull(),
                "UNKNOWN_ERROR",
                UpdateFailure.install(UpdateFailureReason.STORAGE),
            )
            assertEquals("old", oldBundleFile.readText())
            assertFalse(File(bundleStoreDir(root), "target.install-backup").exists())
            assertEquals(oldBundleFile.absolutePath, preferences.getItem("HotUpdaterBundleURL"))
            assertEquals(previousMetadata.stagingBundleId, loadMetadata(root)?.stagingBundleId)
        }

    @Test
    fun `preference write failure aborts before metadata commit and restores existing bundle`() =
        runBlocking {
            val root = temporaryFolder.newFolder("failed-preference-write")
            val target = createCompleteBundle(root, "target", "old")
            val oldBundleFile = File(target, "index.android.bundle")
            var preferenceWrites = 0
            val preferences =
                InMemoryPreferencesService { key, _ ->
                    if (key == "HotUpdaterBundleURL") preferenceWrites++
                    preferenceWrites == 2
                }
            preferences.setItem("HotUpdaterBundleURL", oldBundleFile.absolutePath)
            writeMetadata(
                root,
                BundleMetadata(
                    isolationKey = TEST_ISOLATION_KEY,
                    stagingBundleId = "target",
                ),
            )
            val newHash = sha256(root, "new")
            val manifest = manifestJson("target", mapOf("index.android.bundle" to newHash))
            var metadataWrites = 0
            val service =
                createService(
                    root,
                    preferences = preferences,
                    downloadService =
                        MappingDownloadService(
                            mapOf(
                                "https://example.com/manifest.json" to manifest,
                                "https://example.com/bundle" to "new",
                            ),
                        ),
                    builtInAssetResolver = MappingBuiltInAssetResolver(emptyMap()),
                    metadataWriter = { metadata, file ->
                        metadataWrites++
                        metadata.saveToFile(file)
                    },
                )

            val result =
                runCatching {
                    service.updateBundle(
                        "target",
                        "https://example.com/manifest.json",
                        sha256(root, manifest),
                        mapOf(
                            "index.android.bundle" to ChangedAssetDescriptor("https://example.com/bundle", newHash),
                        ),
                    ) {}
                }

            assertUpdateFailure(
                result.exceptionOrNull(),
                "UNKNOWN_ERROR",
                UpdateFailure.install(UpdateFailureReason.STORAGE),
            )
            assertEquals(0, metadataWrites)
            assertEquals("old", oldBundleFile.readText())
            assertEquals(oldBundleFile.absolutePath, preferences.getItem("HotUpdaterBundleURL"))
        }

    @Test
    fun `startup restores interrupted promotion backup when final is absent`() {
        val root = temporaryFolder.newFolder("missing-final-recovery")
        val backup = createCompleteBundle(root, "target.install-backup", "old", manifestBundleId = "target")

        createService(root)

        val restored = File(bundleStoreDir(root), "target")
        assertEquals("old", File(restored, "index.android.bundle").readText())
        assertFalse(backup.exists())
    }

    @Test
    fun `startup keeps complete final when install backup also exists`() {
        val root = temporaryFolder.newFolder("complete-final-recovery")
        val final = createCompleteBundle(root, "target", "new")
        val backup = createCompleteBundle(root, "target.install-backup", "old", manifestBundleId = "target")

        createService(root)

        assertEquals("new", File(final, "index.android.bundle").readText())
        assertFalse(backup.exists())
    }

    @Test
    fun `startup rejects a re-encoded built in file that only a stored record vouches for`() {
        val root = temporaryFolder.newFolder("forged-built-in-record")
        val final = createCompleteBundle(root, "target", "new")
        writeFile(final, "drawable-mdpi/image.png", "tampered")
        File(final, "manifest.json").writeText(
            manifestJson(
                "target",
                mapOf(
                    "index.android.bundle" to sha256(root, "new"),
                    "drawable-mdpi/image.png" to sha256(root, "source"),
                ),
            ),
        )
        // A record in app storage is no proof: anything that writes the file can write it.
        File(final, "builtin-assets.json").writeText(
            JSONObject()
                .put("assets", JSONObject().put("drawable-mdpi/image.png", sha256(root, "tampered")))
                .toString(),
        )
        createCompleteBundle(root, "target.install-backup", "old", manifestBundleId = "target")

        createService(root, builtInAssetResolver = SourceMappingBuiltInAssetResolver(emptyMap()))

        assertEquals("old", File(bundleStoreDir(root), "target/index.android.bundle").readText())
    }

    @Test
    fun `startup keeps a re-encoded built in file that the APK vouches for`() {
        val root = temporaryFolder.newFolder("apk-vouched-built-in")
        val final = createCompleteBundle(root, "target", "new")
        writeFile(final, "drawable-mdpi/image.png", "crunched")
        File(final, "manifest.json").writeText(
            manifestJson(
                "target",
                mapOf(
                    "index.android.bundle" to sha256(root, "new"),
                    "drawable-mdpi/image.png" to sha256(root, "source"),
                ),
            ),
        )
        createCompleteBundle(root, "target.install-backup", "old", manifestBundleId = "target")

        createService(
            root,
            builtInAssetResolver =
                SourceMappingBuiltInAssetResolver(
                    mapOf("drawable-mdpi/image.png" to (sha256(root, "source") to "crunched")),
                ),
        )

        assertEquals("new", File(bundleStoreDir(root), "target/index.android.bundle").readText())
        assertEquals("crunched", File(bundleStoreDir(root), "target/drawable-mdpi/image.png").readText())
    }

    @Test
    fun `retry reuses completed staging files and replaces partial files without stale assets`() =
        runBlocking {
            val root = temporaryFolder.newFolder("interrupted-retry")
            val hashes = mapOf("index.android.bundle" to sha256(root, "correct"), "assets/image.png" to sha256(root, "image"))
            val manifest = manifestJson("target", hashes)
            val staging = createBundleDir(root, "target.tmp")
            writeFile(staging, "index.android.bundle", "partial")
            writeFile(staging, "assets/image.png", "image")
            writeFile(staging, "assets/obsolete.png", "obsolete")
            val downloads =
                MappingDownloadService(
                    mapOf(
                        "https://example.com/manifest.json" to manifest,
                        "https://example.com/index.android.bundle" to "correct",
                    ),
                )
            val service = createService(root, downloadService = downloads, builtInAssetResolver = MappingBuiltInAssetResolver(emptyMap()))
            service.updateBundle(
                "target",
                "https://example.com/manifest.json",
                sha256(root, manifest),
                hashes.mapValues { (path, hash) -> ChangedAssetDescriptor("https://example.com/$path", hash) },
            ) {}
            assertEquals(listOf("https://example.com/manifest.json", "https://example.com/index.android.bundle"), downloads.calls)
            val target = File(bundleStoreDir(root), "target")
            assertEquals("image", File(target, "assets/image.png").readText())
            assertEquals("correct", File(target, "index.android.bundle").readText())
            assertFalse(File(target, "assets/obsolete.png").exists())
        }

    @Test
    fun `the running bundle's manifest picks the files to copy`() =
        runBlocking {
            val root = temporaryFolder.newFolder("candidates")
            val target = mapOf("index.android.bundle" to "bundle-2", "assets/same.png" to "same")
            val hashes = target.mapValues { sha256(root, it.value) }
            val manifest = manifestJson("target", hashes, byteSizes = target.mapValues { it.value.length.toLong() })
            val current = createBundleDir(root, "current")
            // Holds the target's bytes, so a copy of it would pass: only the
            // manifest beside it tells it apart.
            target.forEach { (path, content) -> writeFile(current, path, content) }
            writeFile(current, "manifest.json", manifestJson("current", hashes + ("index.android.bundle" to sha256(root, "bundle-1"))))
            writeMetadata(root, BundleMetadata(isolationKey = TEST_ISOLATION_KEY, stableBundleId = "current"))
            val downloads =
                MappingDownloadService(
                    mapOf(
                        "https://example.com/manifest.json" to manifest,
                        "https://example.com/index.android.bundle" to "bundle-2",
                    ),
                )
            val service = createService(root, downloadService = downloads, builtInAssetResolver = MappingBuiltInAssetResolver(emptyMap()))

            service.updateBundle(
                "target",
                "https://example.com/manifest.json",
                sha256(root, manifest),
                hashes.mapValues { (path, hash) -> ChangedAssetDescriptor("https://example.com/$path", hash) },
            ) {}

            assertEquals(listOf("https://example.com/manifest.json", "https://example.com/index.android.bundle"), downloads.calls)
            assertEquals("same", File(bundleStoreDir(root), "target/assets/same.png").readText())
        }

    @Test
    fun `independent downloads overlap with at most sixteen active requests`() =
        runBlocking {
            val root = temporaryFolder.newFolder("parallel-originals")
            val paths = listOf("index.android.bundle") + (0..23).map { "assets/$it.png" }
            val hash = sha256(root, "content")
            val manifest = manifestJson("target", paths.associateWith { hash })
            val mapping =
                MappingDownloadService(
                    mapOf("https://example.com/manifest.json" to manifest) + paths.associate { "https://example.com/$it" to "content" },
                )
            val active = AtomicInteger()
            val maximum = AtomicInteger()
            val downloader =
                object : DownloadService {
                    override suspend fun downloadFile(
                        fileUrl: URL,
                        destination: File,
                        fileSizeCallback: ((Long) -> Unit)?,
                        progressCallback: (DownloadProgress) -> Unit,
                    ): DownloadResult {
                        val isAsset = fileUrl.path != "/manifest.json"
                        if (isAsset) {
                            val count = active.incrementAndGet()
                            maximum.updateAndGet { maxOf(it, count) }
                        }
                        try {
                            delay(25)
                            return mapping.downloadFile(fileUrl, destination, fileSizeCallback, progressCallback)
                        } finally {
                            if (isAsset) active.decrementAndGet()
                        }
                    }
                }
            val service = createService(root, downloadService = downloader, builtInAssetResolver = MappingBuiltInAssetResolver(emptyMap()))
            val progress = CopyOnWriteArrayList<UpdateProgressPayload>()
            service.updateBundle(
                "target",
                "https://example.com/manifest.json",
                sha256(root, manifest),
                paths.associateWith { ChangedAssetDescriptor("https://example.com/$it", hash) },
                progressCallback = progress::add,
            )
            assertTrue("Expected more than four concurrent requests, observed ${maximum.get()}", maximum.get() > 4)
            assertTrue("Concurrency must be bounded", maximum.get() <= 16)
            assertEquals(paths.size, progress.last().details?.completedFilesCount)
        }

    @Test
    fun `archive installs as one actual network file at equal planned bytes`() =
        runBlocking {
            val root = temporaryFolder.newFolder("archive-selected")
            val archiveBytes = Base64.getDecoder().decode(TarBrArchiveExtractorTest.VALID)
            val contents = mapOf("assets/image.png" to "image", "index.android.bundle" to "bundle")
            val hashes = contents.mapValues { sha256(root, it.value) }
            val manifest =
                manifestJson(
                    bundleId = "target",
                    assets = hashes,
                    byteSizes =
                        contents.mapValues {
                            it.value
                                .toByteArray()
                                .size
                                .toLong()
                        },
                    downloadByteSizes = mapOf("assets/image.png" to 50, "index.android.bundle" to 55),
                    archive = archiveJson(root, archiveBytes, tarByteSize = 3072),
                )
            val downloads =
                BinaryMappingDownloadService(
                    mapOf(
                        MANIFEST_URL to manifest.toByteArray(),
                        ARCHIVE_URL to archiveBytes,
                    ),
                )
            val service = createService(root, downloadService = downloads, builtInAssetResolver = MappingBuiltInAssetResolver(emptyMap()))
            val progress = CopyOnWriteArrayList<UpdateProgressPayload>()

            service.updateBundle(
                bundleId = "target",
                manifestUrl = MANIFEST_URL,
                manifestFileHash = sha256(root, manifest),
                assets = hashes.mapValues { (path, hash) -> ChangedAssetDescriptor("https://example.com/$path", hash) },
                archiveUrl = ARCHIVE_URL,
                progressCallback = progress::add,
            )

            assertEquals(listOf(MANIFEST_URL, ARCHIVE_URL), downloads.calls)
            assertEquals(
                listOf("bundle.tar.br"),
                progress
                    .last()
                    .details
                    ?.files
                    ?.map { it.path },
            )
            assertEquals(
                archiveBytes.size.toLong(),
                progress
                    .last()
                    .details
                    ?.files
                    ?.single()
                    ?.downloadedBytes,
            )
            val installed = File(bundleStoreDir(root), "target")
            assertEquals("bundle", File(installed, "index.android.bundle").readText())
            assertEquals("image", File(installed, "assets/image.png").readText())
            val installedManifest = JSONObject(File(installed, "manifest.json").readText())
            assertEquals(archiveBytes.size.toLong(), installedManifest.getJSONObject("archive").getLong("downloadByteSize"))
            assertEquals(6, installedManifest.getJSONObject("assets").getJSONObject("index.android.bundle").getLong("byteSize"))
        }

    @Test
    fun `full network plan accepts only bounded TAR framing overhead`() =
        runBlocking {
            val contents = mapOf("assets/image.png" to "image", "index.android.bundle" to "bundle")
            val logicalBytes = contents.values.sumOf { it.toByteArray().size.toLong() }
            val archiveBytes = Base64.getDecoder().decode(TarBrArchiveExtractorTest.VALID)
            val individualBytes = archiveBytes.size.toLong() - 1
            val downloadByteSizes =
                mapOf(
                    "assets/image.png" to individualBytes / 2,
                    "index.android.bundle" to individualBytes - individualBytes / 2,
                )

            val selectedRoot = temporaryFolder.newFolder("archive-framing-selected")
            val selectedHashes = contents.mapValues { sha256(selectedRoot, it.value) }
            val selectedManifest =
                manifestJson(
                    bundleId = "target",
                    assets = selectedHashes,
                    byteSizes =
                        contents.mapValues {
                            it.value
                                .toByteArray()
                                .size
                                .toLong()
                        },
                    downloadByteSizes = downloadByteSizes,
                    archive = archiveJson(selectedRoot, archiveBytes, tarByteSize = 3072),
                )
            val selectedDownloads =
                BinaryMappingDownloadService(
                    mapOf(MANIFEST_URL to selectedManifest.toByteArray(), ARCHIVE_URL to archiveBytes),
                )
            createService(
                selectedRoot,
                downloadService = selectedDownloads,
                builtInAssetResolver = MappingBuiltInAssetResolver(emptyMap()),
            ).updateBundle(
                bundleId = "target",
                manifestUrl = MANIFEST_URL,
                manifestFileHash = sha256(selectedRoot, selectedManifest),
                assets = selectedHashes.mapValues { (path, hash) -> ChangedAssetDescriptor("https://example.com/$path", hash) },
                archiveUrl = ARCHIVE_URL,
                progressCallback = {},
            )
            assertEquals(listOf(MANIFEST_URL, ARCHIVE_URL), selectedDownloads.calls)

            val declinedRoot = temporaryFolder.newFolder("archive-framing-declined")
            val declinedHashes = contents.mapValues { sha256(declinedRoot, it.value) }
            val minimumTarBytes = 1024L
            val firstByteOutsideBound = individualBytes + (minimumTarBytes - logicalBytes) + 1
            val declinedManifest =
                manifestJson(
                    bundleId = "target",
                    assets = declinedHashes,
                    byteSizes =
                        contents.mapValues {
                            it.value
                                .toByteArray()
                                .size
                                .toLong()
                        },
                    downloadByteSizes = downloadByteSizes,
                    archive =
                        archiveJson(declinedRoot, archiveBytes, tarByteSize = minimumTarBytes)
                            .put("downloadByteSize", firstByteOutsideBound),
                )
            val declinedDownloads =
                BinaryMappingDownloadService(
                    mapOf(MANIFEST_URL to declinedManifest.toByteArray()) +
                        contents.mapKeys { "https://example.com/${it.key}" }.mapValues { it.value.toByteArray() },
                )
            createService(
                declinedRoot,
                downloadService = declinedDownloads,
                builtInAssetResolver = MappingBuiltInAssetResolver(emptyMap()),
            ).updateBundle(
                bundleId = "target",
                manifestUrl = MANIFEST_URL,
                manifestFileHash = sha256(declinedRoot, declinedManifest),
                assets = declinedHashes.mapValues { (path, hash) -> ChangedAssetDescriptor("https://example.com/$path", hash) },
                archiveUrl = ARCHIVE_URL,
                progressCallback = {},
            )
            assertFalse(declinedDownloads.calls.contains(ARCHIVE_URL))
        }

    @Test
    fun `corrupt archive is discarded before exactly one ordinary file pass`() =
        runBlocking {
            val root = temporaryFolder.newFolder("archive-fallback")
            val archiveBytes = Base64.getDecoder().decode(TarBrArchiveExtractorTest.VALID)
            val corruptArchive = archiveBytes.clone().apply { this[lastIndex] = (this[lastIndex].toInt() xor 1).toByte() }
            val contents = mapOf("assets/image.png" to "image", "index.android.bundle" to "bundle")
            val hashes = contents.mapValues { sha256(root, it.value) }
            val manifest =
                manifestJson(
                    bundleId = "target",
                    assets = hashes,
                    byteSizes =
                        contents.mapValues {
                            it.value
                                .toByteArray()
                                .size
                                .toLong()
                        },
                    downloadByteSizes = contents.mapValues { 100L },
                    archive = archiveJson(root, archiveBytes, tarByteSize = 3072),
                )
            val downloads =
                BinaryMappingDownloadService(
                    mapOf(MANIFEST_URL to manifest.toByteArray(), ARCHIVE_URL to corruptArchive) +
                        contents.mapKeys { "https://example.com/${it.key}" }.mapValues { it.value.toByteArray() },
                )
            val service = createService(root, downloadService = downloads, builtInAssetResolver = MappingBuiltInAssetResolver(emptyMap()))
            val progress = CopyOnWriteArrayList<UpdateProgressPayload>()

            service.updateBundle(
                bundleId = "target",
                manifestUrl = MANIFEST_URL,
                manifestFileHash = sha256(root, manifest),
                assets = hashes.mapValues { (path, hash) -> ChangedAssetDescriptor("https://example.com/$path", hash) },
                archiveUrl = ARCHIVE_URL,
                progressCallback = progress::add,
            )

            assertEquals(1, downloads.calls.count { it == ARCHIVE_URL })
            assertEquals(1, downloads.calls.count { it == "https://example.com/index.android.bundle" })
            assertEquals(1, downloads.calls.count { it == "https://example.com/assets/image.png" })
            assertEquals(
                hashes.keys.sorted(),
                progress
                    .last()
                    .details
                    ?.files
                    ?.map { it.path },
            )
            assertFalse(File(bundleStoreDir(root), "target.archive.tmp").exists())
            assertFalse(File(bundleStoreDir(root), "target.local.tmp").exists())
        }

    @Test
    fun `partial local reuse keeps strict cost comparison with two network files`() =
        runBlocking {
            val root = temporaryFolder.newFolder("archive-one-remaining")
            val archiveBytes = Base64.getDecoder().decode(TarBrArchiveExtractorTest.VALID)
            val contents =
                mapOf(
                    "assets/image.png" to "image",
                    "assets/other.png" to "other",
                    "index.android.bundle" to "bundle",
                )
            val hashes = contents.mapValues { sha256(root, it.value) }
            val manifest =
                manifestJson(
                    bundleId = "target",
                    assets = hashes,
                    byteSizes =
                        contents.mapValues {
                            it.value
                                .toByteArray()
                                .size
                                .toLong()
                        },
                    downloadByteSizes = contents.mapValues { 1L },
                    archive = archiveJson(root, archiveBytes, tarByteSize = 3072),
                )
            val bundleUrl = "https://example.com/index.android.bundle"
            val otherUrl = "https://example.com/assets/other.png"
            val downloads =
                BinaryMappingDownloadService(
                    mapOf(
                        MANIFEST_URL to manifest.toByteArray(),
                        bundleUrl to "bundle".toByteArray(),
                        otherUrl to "other".toByteArray(),
                    ),
                )
            val service =
                createService(
                    rootDir = root,
                    downloadService = downloads,
                    builtInAssetResolver = MappingBuiltInAssetResolver(mapOf("assets/image.png" to "image")),
                )

            service.updateBundle(
                bundleId = "target",
                manifestUrl = MANIFEST_URL,
                manifestFileHash = sha256(root, manifest),
                assets = hashes.mapValues { (path, hash) -> ChangedAssetDescriptor("https://example.com/$path", hash) },
                archiveUrl = ARCHIVE_URL,
                progressCallback = {},
            )

            assertFalse(downloads.calls.contains(ARCHIVE_URL))
            assertEquals(1, downloads.calls.count { it == bundleUrl })
            assertEquals(1, downloads.calls.count { it == otherUrl })
        }

    @Test
    fun `artifact protocol v2 asks only for the files it downloads, in requests of 100`() =
        runBlocking {
            val root = temporaryFolder.newFolder("artifact-files-resolver")
            val reused = (0 until 10).associate { "drawable-mdpi/reused$it.png" to "reused$it" }
            val changed =
                mapOf("index.android.bundle" to "bundle") +
                    (0 until 149).associate { "drawable-mdpi/changed$it.png" to "changed$it" }
            val contents = reused + changed
            val hashes = contents.mapValues { sha256(root, it.value) }
            val manifest = manifestJson(bundleId = "target", assets = hashes)
            val downloads =
                BinaryMappingDownloadService(
                    mapOf(MANIFEST_URL to manifest.toByteArray()) +
                        changed.mapKeys { "https://cdn.example.com/${it.key}" }.mapValues { it.value.toByteArray() },
                )
            val resolver = RecordingArtifactFileResolver { path -> "https://cdn.example.com/$path" }

            createService(
                root,
                downloadService = downloads,
                builtInAssetResolver = MappingBuiltInAssetResolver(reused),
            ).updateBundle(
                bundleId = "target",
                manifestUrl = MANIFEST_URL,
                manifestFileHash = sha256(root, manifest),
                assets = emptyMap(),
                fileResolver = resolver,
                progressCallback = {},
            )

            assertEquals(listOf(50, 100), resolver.requests.map { it.size }.sorted())
            assertEquals(changed.keys, resolver.requests.flatten().toSet())
            assertEquals(
                setOf(MANIFEST_URL) + changed.keys.map { "https://cdn.example.com/$it" },
                downloads.calls.toSet(),
            )
            val targetDir = File(bundleStoreDir(root), "target")
            assertEquals("changed148", File(targetDir, "drawable-mdpi/changed148.png").readText())
            assertEquals("reused3", File(targetDir, "drawable-mdpi/reused3.png").readText())
        }

    @Test
    fun `artifact protocol v2 sends four files requests at a time`() =
        runBlocking {
            val root = temporaryFolder.newFolder("artifact-files-together")
            val contents =
                mapOf("index.android.bundle" to "bundle") +
                    (0 until 549).associate { "drawable-mdpi/changed$it.png" to "changed$it" }
            val manifest = manifestJson(bundleId = "target", assets = contents.mapValues { sha256(root, it.value) })
            val fourOpen = CountDownLatch(4)
            val open = AtomicInteger()
            val mostOpen = AtomicInteger()
            val resolver =
                object : ArtifactFileResolver {
                    override suspend fun resolve(paths: List<String>): Map<String, ResolvedArtifactFile> {
                        mostOpen.accumulateAndGet(open.incrementAndGet(), ::maxOf)
                        fourOpen.countDown()
                        check(withContext(Dispatchers.IO) { fourOpen.await(5, TimeUnit.SECONDS) }) { "requests are not concurrent" }
                        // Leaves time for a fifth request to open.
                        delay(50)
                        open.decrementAndGet()
                        return paths.associateWith { ResolvedArtifactFile("https://cdn.example.com/$it", null) }
                    }
                }

            createService(
                root,
                downloadService =
                    BinaryMappingDownloadService(
                        mapOf(MANIFEST_URL to manifest.toByteArray()) +
                            contents.mapKeys { "https://cdn.example.com/${it.key}" }.mapValues { it.value.toByteArray() },
                    ),
                builtInAssetResolver = MappingBuiltInAssetResolver(emptyMap()),
            ).updateBundle(
                bundleId = "target",
                manifestUrl = MANIFEST_URL,
                manifestFileHash = sha256(root, manifest),
                assets = emptyMap(),
                fileResolver = resolver,
                progressCallback = {},
            )

            assertEquals(4, mostOpen.get())
            assertEquals("changed548", File(File(bundleStoreDir(root), "target"), "drawable-mdpi/changed548.png").readText())
        }

    @Test
    fun `artifact protocol v2 sends no more files requests after one fails`() =
        runBlocking {
            val assets =
                (0 until 599).associate { "drawable-mdpi/changed$it.png" to "a".repeat(64) } +
                    ("index.android.bundle" to "b".repeat(64))
            val manifest = manifestJson(bundleId = "target", assets = assets)
            // The first request fails with an error, or answers a URL no download can use.
            for (badUrl in listOf(null, "file:///tmp/payload")) {
                val root = temporaryFolder.newFolder()
                val requests = AtomicInteger()
                val fourOpen = CountDownLatch(4)
                val resolver =
                    object : ArtifactFileResolver {
                        override suspend fun resolve(paths: List<String>): Map<String, ResolvedArtifactFile> {
                            val isFirst = requests.incrementAndGet() == 1
                            fourOpen.countDown()
                            withContext(Dispatchers.IO) { fourOpen.await(5, TimeUnit.SECONDS) }
                            if (isFirst && badUrl == null) throw java.io.IOException("offline")
                            if (!isFirst) delay(200)
                            return paths.associateWith {
                                ResolvedArtifactFile(if (isFirst) badUrl!! else "https://cdn.example.com/$it", null)
                            }
                        }
                    }
                val downloads = BinaryMappingDownloadService(mapOf(MANIFEST_URL to manifest.toByteArray()))

                val failure =
                    runCatching {
                        createService(
                            root,
                            downloadService = downloads,
                            builtInAssetResolver = MappingBuiltInAssetResolver(emptyMap()),
                        ).updateBundle(
                            bundleId = "target",
                            manifestUrl = MANIFEST_URL,
                            manifestFileHash = sha256(root, manifest),
                            assets = emptyMap(),
                            fileResolver = resolver,
                            progressCallback = {},
                        )
                    }.exceptionOrNull()

                val reason = if (badUrl == null) UpdateFailureReason.NETWORK else UpdateFailureReason.INVALID_RESPONSE
                assertEquals("$failure", reason, (failure as HotUpdaterException).failure?.reason)
                assertEquals(4, requests.get())
                assertEquals(listOf(MANIFEST_URL), downloads.calls)
            }
        }

    @Test
    fun `artifact protocol v2 rejects a file URL that is not absolute HTTP(S)`() =
        runBlocking {
            for (fileUrl in listOf("https://", "file:///tmp/payload", "ftp://cdn.example.com/index.android.bundle")) {
                val root = temporaryFolder.newFolder()
                val hashes = mapOf("index.android.bundle" to sha256(root, "bundle"))
                val manifest = manifestJson(bundleId = "target", assets = hashes)
                val downloads = BinaryMappingDownloadService(mapOf(MANIFEST_URL to manifest.toByteArray()))

                val error =
                    runCatching {
                        createService(
                            root,
                            downloadService = downloads,
                            builtInAssetResolver = MappingBuiltInAssetResolver(emptyMap()),
                        ).updateBundle(
                            bundleId = "target",
                            manifestUrl = MANIFEST_URL,
                            manifestFileHash = sha256(root, manifest),
                            assets = emptyMap(),
                            fileResolver = RecordingArtifactFileResolver { fileUrl },
                            progressCallback = {},
                        )
                    }.exceptionOrNull()

                assertUpdateFailure(
                    error,
                    "INVALID_FILE_URL",
                    UpdateFailure.download(UpdateFailureReason.INVALID_RESPONSE).copy(resource = UpdateFailureResource.FILE),
                )
                assertEquals(listOf(MANIFEST_URL), downloads.calls)
            }
        }

    @Test
    fun `artifact protocol v2 reports a malformed files response as an invalid response`() =
        runBlocking {
            val root = temporaryFolder.newFolder()
            val manifest = manifestJson(bundleId = "target", assets = mapOf("index.android.bundle" to sha256(root, "bundle")))
            val resolver =
                object : ArtifactFileResolver {
                    override suspend fun resolve(paths: List<String>): Map<String, ResolvedArtifactFile> =
                        throw InvalidUpdateResponseException("Artifact files response has no files")
                }

            val error =
                runCatching {
                    createService(
                        root,
                        downloadService = BinaryMappingDownloadService(mapOf(MANIFEST_URL to manifest.toByteArray())),
                        builtInAssetResolver = MappingBuiltInAssetResolver(emptyMap()),
                    ).updateBundle(
                        bundleId = "target",
                        manifestUrl = MANIFEST_URL,
                        manifestFileHash = sha256(root, manifest),
                        assets = emptyMap(),
                        fileResolver = resolver,
                        progressCallback = {},
                    )
                }.exceptionOrNull()

            assertEquals(
                UpdateFailure.download(UpdateFailureReason.INVALID_RESPONSE).copy(resource = UpdateFailureResource.FILE),
                (error as HotUpdaterException).failure,
            )
        }

    @Test
    fun `artifact protocol v2 asks for no file when it takes the archive`() =
        runBlocking {
            val root = temporaryFolder.newFolder("artifact-files-archive")
            val archiveBytes = Base64.getDecoder().decode(TarBrArchiveExtractorTest.VALID)
            val contents = mapOf("assets/image.png" to "image", "index.android.bundle" to "bundle")
            val hashes = contents.mapValues { sha256(root, it.value) }
            val manifest =
                manifestJson(
                    bundleId = "target",
                    assets = hashes,
                    byteSizes =
                        contents.mapValues {
                            it.value
                                .toByteArray()
                                .size
                                .toLong()
                        },
                    downloadByteSizes = contents.mapValues { 10_000L },
                    archive = archiveJson(root, archiveBytes, tarByteSize = 3072),
                )
            val downloads =
                BinaryMappingDownloadService(mapOf(MANIFEST_URL to manifest.toByteArray(), ARCHIVE_URL to archiveBytes))
            val resolver = RecordingArtifactFileResolver { path -> "https://cdn.example.com/$path" }

            createService(
                root,
                downloadService = downloads,
                builtInAssetResolver = MappingBuiltInAssetResolver(emptyMap()),
            ).updateBundle(
                bundleId = "target",
                manifestUrl = MANIFEST_URL,
                manifestFileHash = sha256(root, manifest),
                assets = emptyMap(),
                archiveUrl = ARCHIVE_URL,
                fileResolver = resolver,
                progressCallback = {},
            )

            assertEquals(emptyList<List<String>>(), resolver.requests)
            assertEquals(listOf(MANIFEST_URL, ARCHIVE_URL), downloads.calls)
        }

    @Test
    fun `first OTA reuses built in assets and downloads only changed files despite an archive`() =
        runBlocking {
            val root = temporaryFolder.newFolder("first-ota-built-in-over-archive")
            val archiveBytes = Base64.getDecoder().decode(TarBrArchiveExtractorTest.VALID)
            val unchanged = (0 until 40).associate { "drawable-mdpi/icon$it.png" to "icon$it" }
            val changed = mapOf("index.android.bundle" to "bundle", "drawable-mdpi/new.png" to "new")
            val contents = unchanged + changed
            val hashes = contents.mapValues { sha256(root, it.value) }
            val manifest =
                manifestJson(
                    bundleId = "target",
                    assets = hashes,
                    byteSizes =
                        contents.mapValues {
                            it.value
                                .toByteArray()
                                .size
                                .toLong()
                        },
                    downloadByteSizes = contents.mapValues { 300L },
                    archive =
                        archiveJson(root, archiveBytes, tarByteSize = 64 * 1024)
                            .put("downloadByteSize", 300L * contents.size),
                )
            val downloads =
                BinaryMappingDownloadService(
                    mapOf(MANIFEST_URL to manifest.toByteArray(), ARCHIVE_URL to archiveBytes) +
                        contents.mapKeys { "https://example.com/${it.key}" }.mapValues { it.value.toByteArray() },
                )
            // Half of the unchanged icons were re-encoded by the release build.
            val reEncoded = unchanged.keys.filterIndexed { index, _ -> index % 2 == 0 }.toSet()
            val resolver =
                object : BuiltInAssetResolver {
                    override fun copyIfMatches(
                        assetPath: String,
                        expectedHash: String,
                        destination: File,
                    ): Boolean {
                        if (assetPath in reEncoded) return false
                        val content = unchanged[assetPath] ?: return false
                        destination.parentFile?.mkdirs()
                        destination.writeText(content)
                        return true
                    }

                    override fun copyIfSourceMatches(
                        assetPath: String,
                        expectedHash: String,
                        destination: File,
                    ): String? {
                        if (assetPath !in reEncoded || hashes[assetPath] != expectedHash) return null
                        destination.parentFile?.mkdirs()
                        destination.writeText("crunched-$assetPath")
                        return HashUtils.calculateSHA256(destination)
                    }

                    override fun packagedHashIfSourceMatches(
                        assetPath: String,
                        expectedHash: String,
                    ): String? {
                        if (assetPath !in reEncoded || hashes[assetPath] != expectedHash) return null
                        return sha256(root, "crunched-$assetPath")
                    }
                }

            createService(root, downloadService = downloads, builtInAssetResolver = resolver).updateBundle(
                bundleId = "target",
                manifestUrl = MANIFEST_URL,
                manifestFileHash = sha256(root, manifest),
                assets = hashes.mapValues { (path, hash) -> ChangedAssetDescriptor("https://example.com/$path", hash) },
                archiveUrl = ARCHIVE_URL,
                progressCallback = {},
            )

            assertEquals(
                setOf(MANIFEST_URL) + changed.keys.map { "https://example.com/$it" },
                downloads.calls.toSet(),
            )
            assertEquals(3, downloads.calls.size)
        }

    @Test
    fun `many small network files take the archive even when it carries more bytes`() =
        runBlocking {
            val root = temporaryFolder.newFolder("archive-many-files")
            val archiveBytes = Base64.getDecoder().decode(TarBrArchiveExtractorTest.VALID)
            val icons = (0 until 40).associate { "assets/icon$it.png" to "icon$it" }
            val contents = mapOf("assets/large.png" to "large", "index.android.bundle" to "bundle") + icons
            val hashes = contents.mapValues { sha256(root, it.value) }
            val downloadByteSizes =
                mapOf("assets/large.png" to 500_000L, "index.android.bundle" to 100_000L) + icons.mapValues { 300L }
            // The large file is reused, so the archive carries 500 kB more than
            // the 41 files left; 41 requests still cost more than one archive.
            val manifest =
                manifestJson(
                    bundleId = "target",
                    assets = hashes,
                    byteSizes =
                        contents.mapValues {
                            it.value
                                .toByteArray()
                                .size
                                .toLong()
                        },
                    downloadByteSizes = downloadByteSizes,
                    archive =
                        archiveJson(root, archiveBytes, tarByteSize = 64 * 1024)
                            .put("downloadByteSize", downloadByteSizes.values.sum()),
                )
            val downloads =
                BinaryMappingDownloadService(
                    mapOf(MANIFEST_URL to manifest.toByteArray(), ARCHIVE_URL to archiveBytes) +
                        contents.mapKeys { "https://example.com/${it.key}" }.mapValues { it.value.toByteArray() },
                )
            val service =
                createService(
                    rootDir = root,
                    downloadService = downloads,
                    builtInAssetResolver = MappingBuiltInAssetResolver(mapOf("assets/large.png" to "large")),
                )

            service.updateBundle(
                bundleId = "target",
                manifestUrl = MANIFEST_URL,
                manifestFileHash = sha256(root, manifest),
                assets = hashes.mapValues { (path, hash) -> ChangedAssetDescriptor("https://example.com/$path", hash) },
                archiveUrl = ARCHIVE_URL,
                progressCallback = {},
            )

            // This archive is not the target's, so after trying it the install
            // falls back to the files: only the order shows the choice.
            assertEquals(listOf(MANIFEST_URL, ARCHIVE_URL), downloads.calls.take(2))
            assertFalse(downloads.calls.contains("https://example.com/assets/large.png"))
        }

    @Test
    fun `archive selection declines incomplete expensive and overflowing cost plans`() =
        runBlocking {
            data class CostCase(
                val name: String,
                val downloadSizes: Map<String, Long>,
                val archiveSize: Long,
                val tarSize: Long = 3072,
                val logicalSizes: (Map<String, String>) -> Map<String, Long> = { contents ->
                    contents.mapValues {
                        it.value
                            .toByteArray()
                            .size
                            .toLong()
                    }
                },
                val descriptors: (Map<String, String>) -> Map<String, ChangedAssetDescriptor>,
            )

            val cases =
                listOf(
                    CostCase("missing", mapOf("index.android.bundle" to 100), 1) { hashes ->
                        hashes.mapValues { (path, hash) -> ChangedAssetDescriptor("https://example.com/$path", hash) }
                    },
                    CostCase("larger", mapOf("index.android.bundle" to 50, "assets/image.png" to 50), 4000) { hashes ->
                        hashes.mapValues { (path, hash) -> ChangedAssetDescriptor("https://example.com/$path", hash) }
                    },
                    CostCase("zero-archive", mapOf("index.android.bundle" to 100, "assets/image.png" to 100), 0) { hashes ->
                        hashes.mapValues { (path, hash) -> ChangedAssetDescriptor("https://example.com/$path", hash) }
                    },
                    CostCase("short-tar", mapOf("index.android.bundle" to 100, "assets/image.png" to 100), 1, tarSize = 1023) { hashes ->
                        hashes.mapValues { (path, hash) -> ChangedAssetDescriptor("https://example.com/$path", hash) }
                    },
                    CostCase(
                        "negative-framing",
                        mapOf("index.android.bundle" to 100, "assets/image.png" to 100),
                        1,
                        tarSize = 1024,
                        logicalSizes = { contents -> contents.mapValues { 600L } },
                    ) { hashes ->
                        hashes.mapValues { (path, hash) -> ChangedAssetDescriptor("https://example.com/$path", hash) }
                    },
                    CostCase(
                        "logical-overflow",
                        mapOf("index.android.bundle" to 100, "assets/image.png" to 100),
                        1,
                        tarSize = 9_007_199_254_740_991,
                        logicalSizes = {
                            mapOf(
                                "index.android.bundle" to 9_007_199_254_740_991,
                                "assets/image.png" to 1,
                            )
                        },
                    ) { hashes ->
                        hashes.mapValues { (path, hash) -> ChangedAssetDescriptor("https://example.com/$path", hash) }
                    },
                    CostCase(
                        "framed-limit-overflow",
                        mapOf("index.android.bundle" to 9_007_199_254_740_991, "assets/image.png" to 0),
                        1,
                    ) { hashes ->
                        hashes.mapValues { (path, hash) -> ChangedAssetDescriptor("https://example.com/$path", hash) }
                    },
                    CostCase("unknown-patch", mapOf("index.android.bundle" to 100, "assets/image.png" to 100), 1) { hashes ->
                        hashes.mapValues { (path, hash) ->
                            ChangedAssetDescriptor(
                                fileUrl = "https://example.com/$path",
                                fileHash = hash,
                                patch =
                                    if (path == "index.android.bundle") {
                                        BsdiffPatchDescriptor("bsdiff", MIN_BUNDLE_ID, "a", "b", "https://example.com/patch")
                                    } else {
                                        null
                                    },
                            )
                        }
                    },
                    CostCase("known-patch", mapOf("index.android.bundle" to 100, "assets/image.png" to 1), 3) { hashes ->
                        hashes.mapValues { (path, hash) ->
                            ChangedAssetDescriptor(
                                fileUrl = "https://example.com/$path",
                                fileHash = hash,
                                patch =
                                    if (path == "index.android.bundle") {
                                        BsdiffPatchDescriptor("bsdiff", MIN_BUNDLE_ID, "a", "b", "https://example.com/patch", byteSize = 1)
                                    } else {
                                        null
                                    },
                            )
                        }
                    },
                    CostCase("negative-patch", mapOf("index.android.bundle" to 100, "assets/image.png" to 100), 1) { hashes ->
                        hashes.mapValues { (path, hash) ->
                            ChangedAssetDescriptor(
                                fileUrl = "https://example.com/$path",
                                fileHash = hash,
                                patch =
                                    if (path == "index.android.bundle") {
                                        BsdiffPatchDescriptor("bsdiff", MIN_BUNDLE_ID, "a", "b", "https://example.com/patch", byteSize = -1)
                                    } else {
                                        null
                                    },
                            )
                        }
                    },
                    CostCase("overflowing-patch", mapOf("index.android.bundle" to 100, "assets/image.png" to 100), 1) { hashes ->
                        hashes.mapValues { (path, hash) ->
                            ChangedAssetDescriptor(
                                fileUrl = "https://example.com/$path",
                                fileHash = hash,
                                patch =
                                    if (path == "index.android.bundle") {
                                        BsdiffPatchDescriptor(
                                            "bsdiff",
                                            MIN_BUNDLE_ID,
                                            "a",
                                            "b",
                                            "https://example.com/patch",
                                            byteSize = Long.MAX_VALUE,
                                        )
                                    } else {
                                        null
                                    },
                            )
                        }
                    },
                    CostCase(
                        "overflow",
                        mapOf("index.android.bundle" to 9_007_199_254_740_991, "assets/image.png" to 1),
                        1,
                    ) { hashes ->
                        hashes.mapValues { (path, hash) -> ChangedAssetDescriptor("https://example.com/$path", hash) }
                    },
                )

            for (case in cases) {
                val root = temporaryFolder.newFolder("archive-decline-${case.name}")
                val archiveBytes = Base64.getDecoder().decode(TarBrArchiveExtractorTest.VALID)
                val contents = mapOf("assets/image.png" to "image", "index.android.bundle" to "bundle")
                val hashes = contents.mapValues { sha256(root, it.value) }
                val manifest =
                    manifestJson(
                        bundleId = "target",
                        assets = hashes,
                        byteSizes = case.logicalSizes(contents),
                        downloadByteSizes = case.downloadSizes,
                        archive = archiveJson(root, archiveBytes, tarByteSize = case.tarSize).put("downloadByteSize", case.archiveSize),
                    )
                val downloads =
                    BinaryMappingDownloadService(
                        mapOf(MANIFEST_URL to manifest.toByteArray()) +
                            contents.mapKeys { "https://example.com/${it.key}" }.mapValues { it.value.toByteArray() },
                    )
                // The patches are for the built-in bundle, which runs and is
                // their base: they count.
                val service =
                    createService(
                        root,
                        downloadService = downloads,
                        builtInAssetResolver = PatchBaseBuiltInAssetResolver(baseFileHash = "a"),
                        minBundleId = MIN_BUNDLE_ID,
                    )

                service.updateBundle(
                    bundleId = "target",
                    manifestUrl = MANIFEST_URL,
                    manifestFileHash = sha256(root, manifest),
                    assets = case.descriptors(hashes),
                    archiveUrl = ARCHIVE_URL,
                    progressCallback = {},
                )

                assertFalse("${case.name} must decline archive", downloads.calls.contains(ARCHIVE_URL))
            }
        }

    @Test
    fun `download failures of the manifest or a file report network http or storage`() =
        runBlocking {
            val network = UpdateFailure.download(UpdateFailureReason.NETWORK)
            val cases =
                listOf(
                    Triple(HttpStatusException(404, "Not Found"), "DOWNLOAD_FAILED", UpdateFailure.http(404)),
                    Triple(
                        HttpStatusException(403, "Forbidden", originCode = "AccessDenied"),
                        "DOWNLOAD_FAILED",
                        UpdateFailure.http(403, originCode = "AccessDenied"),
                    ),
                    Triple(
                        UnknownHostException("example.com"),
                        "DOWNLOAD_FAILED",
                        network.copy(transport = UpdateFailureTransport.DNS),
                    ),
                    Triple(
                        SocketTimeoutException("timeout"),
                        "DOWNLOAD_FAILED",
                        network.copy(transport = UpdateFailureTransport.TIMEOUT),
                    ),
                    Triple(
                        ConnectException("Connection refused"),
                        "DOWNLOAD_FAILED",
                        network.copy(transport = UpdateFailureTransport.CONNECTION),
                    ),
                    Triple(
                        SSLHandshakeException("Chain validation failed"),
                        "DOWNLOAD_FAILED",
                        network.copy(transport = UpdateFailureTransport.TLS),
                    ),
                    Triple(IncompleteDownloadException(expectedSize = 10, actualSize = 4), "INCOMPLETE_DOWNLOAD", network),
                    Triple(
                        LocalStorageException(IOException("No space left on device")),
                        "DOWNLOAD_FAILED",
                        UpdateFailure.install(UpdateFailureReason.STORAGE),
                    ),
                )
            val resources = mapOf(MANIFEST_URL to UpdateFailureResource.MANIFEST, BUNDLE_URL to UpdateFailureResource.FILE)

            cases.forEachIndexed { index, (error, code, failure) ->
                resources.forEach { (failingUrl, resource) ->
                    val root = temporaryFolder.newFolder("download-failure-$index-${resource.value}")
                    val result = runOneFileUpdate(root, failures = mapOf(failingUrl to error))

                    assertUpdateFailure(result, code, failure.copy(resource = resource))
                    assertNull(loadMetadata(root)?.stagingBundleId)
                }
            }
        }

    @Test
    @Suppress("DEPRECATION")
    fun `verification failures report hash mismatch signature or invalid response`() =
        runBlocking {
            val hashMismatch = UpdateFailure.download(UpdateFailureReason.HASH_MISMATCH)
            val hashMismatchRoot = temporaryFolder.newFolder("manifest-hash-mismatch")
            assertUpdateFailure(
                runOneFileUpdate(hashMismatchRoot, manifestFileHash = sha256(hashMismatchRoot, "another manifest")),
                "SIGNATURE_VERIFICATION_FAILED",
                hashMismatch.copy(resource = UpdateFailureResource.MANIFEST),
            )

            assertUpdateFailure(
                runOneFileUpdate(temporaryFolder.newFolder("file-hash-mismatch"), servedFile = "tampered".toByteArray()),
                "SIGNATURE_VERIFICATION_FAILED",
                hashMismatch.copy(resource = UpdateFailureResource.FILE),
            )

            HotUpdaterConfig.publicKey = "configured-public-key"
            try {
                assertUpdateFailure(
                    runOneFileUpdate(temporaryFolder.newFolder("unsigned-with-public-key")),
                    "SIGNATURE_VERIFICATION_FAILED",
                    UpdateFailure.download(UpdateFailureReason.SIGNATURE).copy(resource = UpdateFailureResource.MANIFEST),
                )
            } finally {
                HotUpdaterConfig.publicKey = null
            }

            val invalidManifest =
                UpdateFailure.download(UpdateFailureReason.INVALID_RESPONSE).copy(resource = UpdateFailureResource.MANIFEST)
            val otherBundleRoot = temporaryFolder.newFolder("manifest-for-other-bundle")
            assertUpdateFailure(
                runOneFileUpdate(
                    otherBundleRoot,
                    manifest = manifestJson("other-bundle", mapOf("index.android.bundle" to sha256(otherBundleRoot, BUNDLE_CONTENT))),
                ),
                "INVALID_BUNDLE",
                invalidManifest,
            )
            assertUpdateFailure(
                runOneFileUpdate(temporaryFolder.newFolder("unparsable-manifest"), manifest = "not json"),
                "INVALID_BUNDLE",
                invalidManifest,
            )
            assertUpdateFailure(
                runOneFileUpdate(temporaryFolder.newFolder("missing-platform-bundle"), assetPath = "assets/image.png"),
                "INVALID_BUNDLE",
                invalidManifest,
            )
            val malformedUrlRoot = temporaryFolder.newFolder("malformed-file-url")
            assertUpdateFailure(
                runOneFileUpdate(
                    malformedUrlRoot,
                    descriptor = ChangedAssetDescriptor("not a url", sha256(malformedUrlRoot, BUNDLE_CONTENT)),
                ),
                "UNKNOWN_ERROR",
                invalidManifest.copy(resource = UpdateFailureResource.FILE),
            )
        }

    @Test
    fun `install failures report extract or storage`() =
        runBlocking {
            val brotliRoot = temporaryFolder.newFolder("corrupt-brotli-file")
            val truncatedBrotli = Base64.getDecoder().decode(TarBrArchiveExtractorTest.VALID).let { it.copyOf(it.size / 2) }
            assertUpdateFailure(
                runOneFileUpdate(
                    brotliRoot,
                    descriptor = ChangedAssetDescriptor(BUNDLE_URL, sha256(brotliRoot, BUNDLE_CONTENT), fileCompression = "br"),
                    servedFile = truncatedBrotli,
                ),
                "DOWNLOAD_FAILED",
                UpdateFailure.install(UpdateFailureReason.EXTRACT).copy(resource = UpdateFailureResource.FILE),
            )

            val stagingRoot = temporaryFolder.newFolder("staging-directory-blocked")
            File(bundleStoreDir(stagingRoot), "target.tmp").writeText("a file where the staging directory belongs")
            assertUpdateFailure(
                runOneFileUpdate(stagingRoot),
                "DIRECTORY_CREATION_FAILED",
                UpdateFailure.install(UpdateFailureReason.STORAGE),
            )
        }

    @Test
    fun `unanticipated failures report unknown in the stage they happened in`() =
        runBlocking {
            val downloadRoot = temporaryFolder.newFolder("unknown-download-failure")
            val failedService = createService(downloadRoot)
            val downloadResult =
                runCatching {
                    failedService.updateBundle("target", MANIFEST_URL, "hash", emptyMap()) {}
                }.exceptionOrNull()
            assertUpdateFailure(
                downloadResult,
                "UNKNOWN_ERROR",
                UpdateFailure.download(UpdateFailureReason.UNKNOWN).copy(resource = UpdateFailureResource.MANIFEST),
            )
            assertEquals("downloadFile should not be called in these tests", downloadResult?.message)
            val report = JSONObject(failedService.getLastInstallReport()!!)
            assertEquals("failed", report.getString("outcome"))
            assertEquals("UNKNOWN", report.getJSONObject("error").getString("code"))
            assertEquals(0, report.getJSONArray("transfers").length())
            assertNull(failedService.getInstallProgress())

            val installResult =
                runOneFileUpdate(
                    temporaryFolder.newFolder("unknown-install-failure"),
                    directoryRenamer = { source, destination ->
                        if (source.name == "target.tmp") throw SecurityException("Promotion denied")
                        source.renameTo(destination)
                    },
                )
            assertUpdateFailure(installResult, "UNKNOWN_ERROR", UpdateFailure.install(UpdateFailureReason.UNKNOWN))
            assertEquals("Promotion denied", installResult?.message)
        }

    @Test
    fun `a bundle built from changed files reports manifest delivery`() =
        runBlocking {
            val root = temporaryFolder.newFolder("manifest-delivery")
            val hash = sha256(root, BUNDLE_CONTENT)
            val manifest = manifestJson("target", mapOf("index.android.bundle" to hash))
            val downloads =
                BinaryMappingDownloadService(mapOf(MANIFEST_URL to manifest.toByteArray(), BUNDLE_URL to BUNDLE_CONTENT.toByteArray()))
            val service = createService(root, downloadService = downloads, builtInAssetResolver = MappingBuiltInAssetResolver(emptyMap()))
            val assets = mapOf("index.android.bundle" to ChangedAssetDescriptor(BUNDLE_URL, hash))

            val downloaded = service.updateBundle("target", MANIFEST_URL, sha256(root, manifest), assets) {}
            // Installing it again reuses the staged file, so nothing is downloaded.
            val reused = service.updateBundle("target", MANIFEST_URL, sha256(root, manifest), assets) {}

            assertEquals(UpdateBundleResult(BundleDelivery.MANIFEST, patchFallback = false), downloaded)
            assertEquals(UpdateBundleResult(BundleDelivery.MANIFEST, patchFallback = false), reused)
            assertEquals(1, downloads.calls.count { it == BUNDLE_URL })
        }

    @Test
    fun `a bundle installed from the archive reports archive delivery`() =
        runBlocking {
            val root = temporaryFolder.newFolder("archive-delivery")
            val archiveBytes = Base64.getDecoder().decode(TarBrArchiveExtractorTest.VALID)
            val contents = mapOf("assets/image.png" to "image", "index.android.bundle" to "bundle")
            val hashes = contents.mapValues { sha256(root, it.value) }
            val manifest =
                manifestJson(
                    bundleId = "target",
                    assets = hashes,
                    byteSizes = contents.mapValues { it.value.length.toLong() },
                    downloadByteSizes = mapOf("assets/image.png" to 50, "index.android.bundle" to 55),
                    archive = archiveJson(root, archiveBytes, tarByteSize = 3072),
                )
            val downloads =
                BinaryMappingDownloadService(mapOf(MANIFEST_URL to manifest.toByteArray(), ARCHIVE_URL to archiveBytes))

            val service = createService(root, downloadService = downloads, builtInAssetResolver = MappingBuiltInAssetResolver(emptyMap()))
            val observed = mutableListOf<JSONObject>()
            val result =
                service.updateBundle(
                    bundleId = "target",
                    manifestUrl = MANIFEST_URL,
                    manifestFileHash = sha256(root, manifest),
                    assets = hashes.mapValues { (path, hash) -> ChangedAssetDescriptor("https://example.com/$path", hash) },
                    archiveUrl = ARCHIVE_URL,
                ) { observed += JSONObject(service.getInstallProgress()!!) }

            assertTrue(observed.any { it.optLong("totalBytes", -1) == archiveBytes.size.toLong() })
            assertNull(service.getInstallProgress())
            val transfer = JSONObject(service.getLastInstallReport()!!).getJSONArray("transfers").getJSONObject(0)
            assertEquals("archive", transfer.getString("method"))
            assertEquals("applied", transfer.getString("outcome"))
            assertEquals(archiveBytes.size.toLong(), transfer.getLong("downloadedBytes"))
            assertEquals(UpdateBundleResult(BundleDelivery.ARCHIVE, patchFallback = false), result)
            assertEquals(listOf(MANIFEST_URL, ARCHIVE_URL), downloads.calls)
        }

    @Test
    fun `a file produced by a patch reports patch delivery`() =
        runBlocking {
            val patchUpdate = PatchUpdate(temporaryFolder.newFolder("patch-delivery"))

            val result = patchUpdate.run(servedPatch = patchUpdate.patchBytes)

            assertEquals(UpdateBundleResult(BundleDelivery.PATCH, patchFallback = false), result.getOrThrow())
            assertEquals(listOf(MANIFEST_URL, PATCH_URL), patchUpdate.downloads.calls)
            assertEquals(PATCHED_CONTENT, File(bundleStoreDir(patchUpdate.root), "target/index.android.bundle").readText())
        }

    @Test
    fun `an install with only a patch to download asks for a URL only when the patch cannot be used`() =
        runBlocking {
            val image = "drawable-mdpi/a.png"
            val bundle = "index.android.bundle"
            val patched = UpdateBundleResult(BundleDelivery.PATCH, patchFallback = false)
            val fellBack = UpdateBundleResult(BundleDelivery.MANIFEST, patchFallback = true)
            val notTried = UpdateBundleResult(BundleDelivery.MANIFEST, patchFallback = false)

            suspend fun requests(
                delivery: UpdateBundleResult,
                otherFiles: Map<String, String> = emptyMap(),
            ): List<List<String>> {
                val update = PatchUpdate(temporaryFolder.newFolder())
                val resolver = RecordingArtifactFileResolver { ASKED_URL + it }
                val result =
                    update.run(
                        servedPatch = update.patchBytes.takeIf { delivery != fellBack },
                        patchBaseBundleId = if (delivery == notTried) "other" else "base-bundle",
                        resolver = resolver,
                        otherFiles = otherFiles,
                    )
                assertEquals(delivery, result.getOrThrow())
                if (delivery == patched && otherFiles.isEmpty()) assertEquals(listOf(MANIFEST_URL, PATCH_URL), update.downloads.calls)
                for ((path, content) in otherFiles + (bundle to PATCHED_CONTENT)) {
                    assertEquals(content, File(bundleStoreDir(update.root), "target/$path").readText())
                }
                return resolver.requests
            }

            assertEquals(emptyList<List<String>>(), requests(patched))
            assertEquals(listOf(listOf(bundle)), requests(fellBack))
            assertEquals(listOf(listOf(bundle)), requests(notTried))
            // Another file needs a request anyway, so the bundle's URL comes with it.
            for (delivery in listOf(patched, fellBack)) {
                assertEquals(listOf(listOf(image, bundle)), requests(delivery, mapOf(image to "new a")))
            }
        }

    @Test
    fun `a file patched from the built-in bundle has its URL asked for only when the patch cannot be used`() =
        runBlocking {
            for ((packagedContent, isPatchServed) in listOf(BASE_CONTENT to true, BASE_CONTENT to false, "another build" to true)) {
                val update = BuiltInPatchUpdate(temporaryFolder.newFolder())
                val resolver = RecordingArtifactFileResolver { BUNDLE_URL }

                update.run(packagedContent, resolver = resolver, isPatchServed = isPatchServed)

                val isPatched = packagedContent == BASE_CONTENT && isPatchServed
                assertEquals(if (isPatched) emptyList() else listOf(listOf("index.android.bundle")), resolver.requests)
                assertEquals(PATCHED_CONTENT, File(bundleStoreDir(update.root), "target/index.android.bundle").readText())
            }
        }

    @Test
    fun `a files request that fails after a patch reports the request, not the patch`() =
        runBlocking {
            val update = PatchUpdate(temporaryFolder.newFolder("ask-fails"))
            val resolver =
                object : ArtifactFileResolver {
                    override suspend fun resolve(paths: List<String>): Map<String, ResolvedArtifactFile> =
                        throw HttpStatusException(500, "Internal Server Error")
                }

            val progress = CopyOnWriteArrayList<UpdateProgressPayload>()

            val result = update.run(servedPatch = null, resolver = resolver) { progress.add(it) }

            val failure = result.exceptionOrNull() as HotUpdaterException
            assertEquals(UpdateFailure.http(500).copy(resource = UpdateFailureResource.FILE), failure.failure)
            assertEquals(listOf(MANIFEST_URL, PATCH_URL), update.downloads.calls)
            assertEquals(
                "failed",
                progress
                    .last()
                    .details
                    ?.files
                    ?.single()
                    ?.status,
            )
        }

    @Test
    fun `a deferred files request returning an invalid URL after a corrupt patch reports downloading phase`() =
        runBlocking {
            val update = PatchUpdate(temporaryFolder.newFolder("ask-invalid-after-corrupt-patch"))
            val resolver =
                object : ArtifactFileResolver {
                    override suspend fun resolve(paths: List<String>): Map<String, ResolvedArtifactFile> =
                        paths.associateWith { ResolvedArtifactFile("file:///tmp/payload", null) }
                }

            val result = update.run(servedPatch = "not a bsdiff patch".toByteArray(), resolver = resolver)

            val failure = result.exceptionOrNull() as HotUpdaterException
            assertEquals(UpdateFailureReason.INVALID_RESPONSE, failure.failure?.reason)
            assertEquals(UpdateFailureResource.FILE, failure.failure?.resource)
            val report = JSONObject(createService(update.root).getLastInstallReport()!!)
            val error = report.getJSONObject("error")
            assertEquals("downloading", error.getString("phase"))
            assertEquals("INVALID_RESPONSE", error.getString("code"))
        }

    @Test
    fun `a patch that cannot produce its file falls back to the file`() =
        runBlocking {
            val corruptPatch = PatchUpdate(temporaryFolder.newFolder("patch-fallback-corrupt"))
            assertEquals(
                UpdateBundleResult(BundleDelivery.MANIFEST, patchFallback = true),
                corruptPatch.run(servedPatch = "not a bsdiff patch".toByteArray()).getOrThrow(),
            )
            assertEquals(listOf(MANIFEST_URL, PATCH_URL, BUNDLE_URL), corruptPatch.downloads.calls)
            val report = JSONObject(createService(corruptPatch.root).getLastInstallReport()!!)
            val transfers = report.getJSONArray("transfers")
            assertEquals("staged", report.getString("outcome"))
            assertTrue(report.getBoolean("patchFallback"))
            assertEquals("not a bsdiff patch".length + PATCHED_CONTENT.length, report.getInt("downloadedBytes"))
            assertEquals(2, transfers.length())
            assertEquals("failed", transfers.getJSONObject(0).getString("outcome"))
            assertEquals("bsdiff", transfers.getJSONObject(0).getString("method"))
            assertEquals("applied", transfers.getJSONObject(1).getString("outcome"))
            assertEquals("file", transfers.getJSONObject(1).getString("method"))
            assertNull(createService(temporaryFolder.newFolder("isolated-report")).getLastInstallReport())

            val unreachablePatch = PatchUpdate(temporaryFolder.newFolder("patch-fallback-http"))
            assertEquals(
                UpdateBundleResult(BundleDelivery.MANIFEST, patchFallback = true),
                unreachablePatch.run(servedPatch = null).getOrThrow(),
            )

            val corruptBase = PatchUpdate(temporaryFolder.newFolder("patch-fallback-base"))
            File(bundleStoreDir(corruptBase.root), "base-bundle/index.android.bundle").writeText("corrupt base")
            assertEquals(
                UpdateBundleResult(BundleDelivery.MANIFEST, patchFallback = true),
                corruptBase.run(servedPatch = corruptBase.patchBytes).getOrThrow(),
            )
            assertFalse(corruptBase.downloads.calls.contains(PATCH_URL))

            // A patch for a bundle other than the running one is never attempted.
            val otherBase = PatchUpdate(temporaryFolder.newFolder("patch-for-other-base"))
            assertEquals(
                UpdateBundleResult(BundleDelivery.MANIFEST, patchFallback = false),
                otherBase.run(servedPatch = otherBase.patchBytes, patchBaseBundleId = "other-bundle").getOrThrow(),
            )
            assertEquals(listOf(MANIFEST_URL, BUNDLE_URL), otherBase.downloads.calls)
        }

    @Test
    fun `a Brotli patch produces its file`() =
        runBlocking {
            val update = PatchUpdate(temporaryFolder.newFolder("brotli-patch"))
            val patch = Base64.getDecoder().decode(BsdiffPatchTest.BROTLI_PATCH_FIXTURE_BASE64)

            val result = update.run(servedPatch = patch, algorithm = "bsdiff-brotli")

            assertEquals(UpdateBundleResult(BundleDelivery.PATCH, patchFallback = false), result.getOrThrow())
            assertEquals(listOf(MANIFEST_URL, PATCH_URL), update.downloads.calls)
            assertEquals(PATCHED_CONTENT, File(bundleStoreDir(update.root), "target/index.android.bundle").readText())
        }

    @Test
    fun `a Brotli patch that cannot produce its file falls back to the file`() =
        runBlocking {
            val brotliPatch = Base64.getDecoder().decode(BsdiffPatchTest.BROTLI_PATCH_FIXTURE_BASE64)
            val bzip2Patch = Base64.getDecoder().decode(BsdiffPatchTest.BSDIFF_PATCH_FIXTURE_BASE64)
            // Applies, but its output is not what the manifest names.
            val otherOutput = Base64.getDecoder().decode(BsdiffPatchTest.OTHER_OUTPUT_BROTLI_PATCH_BASE64)
            // Each is served with the hash it has, so only applying it finds the fault.
            for ((name, algorithm, patch) in listOf(
                Triple("corrupt", "bsdiff-brotli", brotliPatch.copyOf(24) + ByteArray(40) { 0xFF.toByte() }),
                Triple("truncated", "bsdiff-brotli", brotliPatch.copyOf(brotliPatch.size / 2)),
                Triple("another-output", "bsdiff-brotli", otherOutput),
                Triple("bzip2-named-brotli", "bsdiff-brotli", bzip2Patch),
                Triple("brotli-named-bzip2", "bsdiff", brotliPatch),
            )) {
                val update = PatchUpdate(temporaryFolder.newFolder(name))
                assertEquals(
                    name,
                    UpdateBundleResult(BundleDelivery.MANIFEST, patchFallback = true),
                    update.run(servedPatch = patch, algorithm = algorithm).getOrThrow(),
                )
                assertEquals(name, listOf(MANIFEST_URL, PATCH_URL, BUNDLE_URL), update.downloads.calls)
                assertEquals(name, PATCHED_CONTENT, File(bundleStoreDir(update.root), "target/index.android.bundle").readText())
            }
        }

    @Test
    fun `a patch of an unknown algorithm is never requested`() =
        runBlocking {
            val update = PatchUpdate(temporaryFolder.newFolder("unknown-algorithm"))

            val result = update.run(servedPatch = update.patchBytes, algorithm = "bsdiff-unknown")

            assertEquals(UpdateBundleResult(BundleDelivery.MANIFEST, patchFallback = false), result.getOrThrow())
            assertEquals(listOf(MANIFEST_URL, BUNDLE_URL), update.downloads.calls)
        }

    @Test
    fun `with no OTA bundle, a patch for the built-in bundle applies to its packaged file`() =
        runBlocking {
            val builtInPatch = BuiltInPatchUpdate(temporaryFolder.newFolder("built-in-patch"))

            val result = builtInPatch.run(packagedContent = BASE_CONTENT)

            assertEquals(UpdateBundleResult(BundleDelivery.PATCH, patchFallback = false), result)
            assertEquals(listOf(MANIFEST_URL, PATCH_URL), builtInPatch.downloads.calls)
            assertEquals(PATCHED_CONTENT, File(bundleStoreDir(builtInPatch.root), "target/index.android.bundle").readText())
            assertFalse(File(builtInPatch.root, "bundle-manifest-temp").walk().any { it.name.endsWith(".base") })
        }

    @Test
    fun `a built-in bundle whose packaged bytes differ downloads the file instead`() =
        runBlocking {
            val builtInPatch = BuiltInPatchUpdate(temporaryFolder.newFolder("built-in-patch-mismatch"))

            // Store processing rewrote the packaged file the patch was made from.
            val result = builtInPatch.run(packagedContent = "console.log(\"store-processed\");\n")

            assertEquals(UpdateBundleResult(BundleDelivery.MANIFEST, patchFallback = true), result)
            assertEquals(listOf(MANIFEST_URL, BUNDLE_URL), builtInPatch.downloads.calls)
            assertEquals(PATCHED_CONTENT, File(bundleStoreDir(builtInPatch.root), "target/index.android.bundle").readText())
        }

    @Test
    fun `a patch for the built-in bundle is not attempted while an OTA bundle runs or in a Debug build`() =
        runBlocking {
            val otaRunning = PatchUpdate(temporaryFolder.newFolder("built-in-patch-ota-running"))
            assertEquals(
                UpdateBundleResult(BundleDelivery.MANIFEST, patchFallback = false),
                otaRunning.run(servedPatch = otaRunning.patchBytes, patchBaseBundleId = MIN_BUNDLE_ID).getOrThrow(),
            )
            assertEquals(listOf(MANIFEST_URL, BUNDLE_URL), otaRunning.downloads.calls)

            // A Debug build reports the nil UUID, and has no built-in bundle.
            val debugBuild = BuiltInPatchUpdate(temporaryFolder.newFolder("built-in-patch-debug"), minBundleId = NIL_UUID)
            assertEquals(
                UpdateBundleResult(BundleDelivery.MANIFEST, patchFallback = false),
                debugBuild.run(packagedContent = BASE_CONTENT, patchBaseBundleId = NIL_UUID),
            )
            assertEquals(listOf(MANIFEST_URL, BUNDLE_URL), debugBuild.downloads.calls)
        }

    @Test
    fun `the archive choice leaves out a patch this device cannot apply`() =
        runBlocking {
            val root = temporaryFolder.newFolder("archive-ignores-inapplicable-patch")
            val archiveBytes = Base64.getDecoder().decode(TarBrArchiveExtractorTest.VALID)
            val contents = mapOf("assets/image.png" to "image", "index.android.bundle" to "bundle")
            val hashes = contents.mapValues { sha256(root, it.value) }
            val manifest =
                manifestJson(
                    bundleId = "target",
                    assets = hashes,
                    byteSizes = contents.mapValues { it.value.length.toLong() },
                    downloadByteSizes = mapOf("assets/image.png" to 50, "index.android.bundle" to 55),
                    archive = archiveJson(root, archiveBytes, tarByteSize = 3072),
                )
            val downloads =
                BinaryMappingDownloadService(mapOf(MANIFEST_URL to manifest.toByteArray(), ARCHIVE_URL to archiveBytes))
            // A tiny patch, but for a bundle this device does not run.
            val otherBasePatch =
                BsdiffPatchDescriptor(
                    algorithm = "bsdiff",
                    baseBundleId = "other-bundle",
                    baseFileHash = sha256(root, BASE_CONTENT),
                    patchFileHash = sha256(root, "patch"),
                    patchUrl = PATCH_URL,
                    byteSize = 1,
                )

            val result =
                createService(root, downloadService = downloads, builtInAssetResolver = MappingBuiltInAssetResolver(emptyMap()))
                    .updateBundle(
                        bundleId = "target",
                        manifestUrl = MANIFEST_URL,
                        manifestFileHash = sha256(root, manifest),
                        assets =
                            hashes.mapValues { (path, hash) ->
                                ChangedAssetDescriptor(
                                    "https://example.com/$path",
                                    hash,
                                    patch = otherBasePatch.takeIf { path == "index.android.bundle" },
                                )
                            },
                        archiveUrl = ARCHIVE_URL,
                        progressCallback = {},
                    )

            assertEquals(UpdateBundleResult(BundleDelivery.ARCHIVE, patchFallback = false), result)
            assertEquals(listOf(MANIFEST_URL, ARCHIVE_URL), downloads.calls)
        }

    @Test
    fun `the archive choice prices a built-in patch only when the packaged file is its base`() =
        runBlocking {
            suspend fun install(packagedContent: String): Pair<UpdateBundleResult, List<String>> {
                val root = temporaryFolder.newFolder()
                val archiveBytes = Base64.getDecoder().decode(TarBrArchiveExtractorTest.VALID)
                val contents = mapOf("assets/image.png" to "image", "index.android.bundle" to "bundle")
                val hashes = contents.mapValues { sha256(root, it.value) }
                val manifest =
                    manifestJson(
                        bundleId = "target",
                        assets = hashes,
                        byteSizes = contents.mapValues { it.value.length.toLong() },
                        downloadByteSizes = mapOf("assets/image.png" to 50, "index.android.bundle" to 55),
                        archive = archiveJson(root, archiveBytes, tarByteSize = 3072),
                    )
                val downloads =
                    BinaryMappingDownloadService(
                        mapOf(MANIFEST_URL to manifest.toByteArray(), ARCHIVE_URL to archiveBytes) +
                            contents.mapKeys { "https://example.com/${it.key}" }.mapValues { it.value.toByteArray() },
                    )
                val builtInPatch =
                    BsdiffPatchDescriptor(
                        algorithm = "bsdiff",
                        baseBundleId = MIN_BUNDLE_ID,
                        baseFileHash = sha256(root, BASE_CONTENT),
                        patchFileHash = sha256(root, "patch"),
                        patchUrl = PATCH_URL,
                        byteSize = 1,
                    )
                val result =
                    createService(
                        root,
                        downloadService = downloads,
                        builtInAssetResolver = MappingBuiltInAssetResolver(mapOf("index.android.bundle" to packagedContent)),
                        minBundleId = MIN_BUNDLE_ID,
                    ).updateBundle(
                        bundleId = "target",
                        manifestUrl = MANIFEST_URL,
                        manifestFileHash = sha256(root, manifest),
                        assets =
                            hashes.mapValues { (path, hash) ->
                                ChangedAssetDescriptor(
                                    "https://example.com/$path",
                                    hash,
                                    patch = builtInPatch.takeIf { path == "index.android.bundle" },
                                )
                            },
                        archiveUrl = ARCHIVE_URL,
                        progressCallback = {},
                    )
                return result to downloads.calls
            }

            // Store processing rewrote the packaged file: the patch would
            // fall back to the whole file, so the archive is cheaper.
            val (rewritten, rewrittenCalls) = install("console.log(\"store-processed\");\n")
            assertEquals(UpdateBundleResult(BundleDelivery.ARCHIVE, patchFallback = false), rewritten)
            assertEquals(listOf(MANIFEST_URL, ARCHIVE_URL), rewrittenCalls)

            // The packaged file is the patch's base: the tiny patch wins.
            val (_, matchingCalls) = install(BASE_CONTENT)
            assertTrue(PATCH_URL in matchingCalls)
            assertFalse(ARCHIVE_URL in matchingCalls)
        }

    /**
     * Bundle "target" whose index.android.bundle can be produced by a bsdiff
     * patch against the built-in bundle, with no OTA bundle installed, or
     * downloaded whole.
     */
    private inner class BuiltInPatchUpdate(
        val root: File,
        private val minBundleId: String = MIN_BUNDLE_ID,
    ) {
        private val patchBytes: ByteArray = Base64.getDecoder().decode(BsdiffPatchTest.BSDIFF_PATCH_FIXTURE_BASE64)
        lateinit var downloads: BinaryMappingDownloadService

        suspend fun run(
            packagedContent: String,
            patchBaseBundleId: String = minBundleId,
            resolver: ArtifactFileResolver? = null,
            isPatchServed: Boolean = true,
        ): UpdateBundleResult {
            val targetHash = sha256(root, PATCHED_CONTENT)
            val manifest = manifestJson("target", mapOf("index.android.bundle" to targetHash))
            downloads =
                BinaryMappingDownloadService(
                    mapOf(
                        MANIFEST_URL to manifest.toByteArray(),
                        BUNDLE_URL to PATCHED_CONTENT.toByteArray(),
                        PATCH_URL to patchBytes,
                    ),
                    failures = if (isPatchServed) emptyMap() else mapOf(PATCH_URL to HttpStatusException(404, "Not Found")),
                )
            val service =
                createService(
                    root,
                    downloadService = downloads,
                    builtInAssetResolver = MappingBuiltInAssetResolver(mapOf("index.android.bundle" to packagedContent)),
                    minBundleId = minBundleId,
                )
            val descriptor =
                ChangedAssetDescriptor(
                    fileUrl = BUNDLE_URL.takeIf { resolver == null },
                    fileHash = targetHash,
                    patch =
                        BsdiffPatchDescriptor(
                            algorithm = "bsdiff",
                            baseBundleId = patchBaseBundleId,
                            // The packaged file's hash, recorded when its native build was registered.
                            baseFileHash = sha256(root, BASE_CONTENT),
                            patchFileHash = sha256(root, patchBytes),
                            patchUrl = PATCH_URL,
                        ),
                )
            return service.updateBundle(
                "target",
                MANIFEST_URL,
                sha256(root, manifest),
                mapOf("index.android.bundle" to descriptor),
                fileResolver = resolver,
            ) {}
        }
    }

    /**
     * Bundle "target" whose index.android.bundle can be produced by a bsdiff
     * patch against the running bundle "base-bundle", or downloaded whole.
     */
    private inner class PatchUpdate(
        val root: File,
    ) {
        val patchBytes: ByteArray = Base64.getDecoder().decode(BsdiffPatchTest.BSDIFF_PATCH_FIXTURE_BASE64)
        private val preferences = InMemoryPreferencesService()
        lateinit var downloads: BinaryMappingDownloadService

        init {
            val base = createBundleDir(root, "base-bundle")
            val baseFile = writeFile(base, "index.android.bundle", BASE_CONTENT)
            File(base, "manifest.json").writeText(
                manifestJson("base-bundle", mapOf("index.android.bundle" to sha256(root, BASE_CONTENT))),
            )
            writeMetadata(root, BundleMetadata(isolationKey = TEST_ISOLATION_KEY, stagingBundleId = "base-bundle"))
            preferences.setItem("HotUpdaterBundleURL", baseFile.absolutePath)
        }

        /** Serves [servedPatch] with its hash, or a 404 for the patch when it is null. */
        suspend fun run(
            servedPatch: ByteArray?,
            patchBaseBundleId: String = "base-bundle",
            algorithm: String = "bsdiff",
            resolver: ArtifactFileResolver? = null,
            otherFiles: Map<String, String> = emptyMap(),
            progressCallback: (UpdateProgressPayload) -> Unit = {},
        ): Result<UpdateBundleResult> {
            val targetHash = sha256(root, PATCHED_CONTENT)
            val manifest =
                manifestJson("target", mapOf("index.android.bundle" to targetHash) + otherFiles.mapValues { sha256(root, it.value) })
            downloads =
                BinaryMappingDownloadService(
                    buildMap {
                        put(MANIFEST_URL, manifest.toByteArray())
                        put(BUNDLE_URL, PATCHED_CONTENT.toByteArray())
                        put(ASKED_URL + "index.android.bundle", PATCHED_CONTENT.toByteArray())
                        otherFiles.forEach { (path, content) -> put(ASKED_URL + path, content.toByteArray()) }
                        servedPatch?.let { put(PATCH_URL, it) }
                    },
                    failures = if (servedPatch == null) mapOf(PATCH_URL to HttpStatusException(404, "Not Found")) else emptyMap(),
                )
            val service =
                createService(
                    root,
                    preferences = preferences,
                    downloadService = downloads,
                    builtInAssetResolver = MappingBuiltInAssetResolver(emptyMap()),
                )
            val descriptor =
                ChangedAssetDescriptor(
                    fileUrl = BUNDLE_URL.takeIf { resolver == null },
                    fileHash = targetHash,
                    patch =
                        BsdiffPatchDescriptor(
                            algorithm = algorithm,
                            baseBundleId = patchBaseBundleId,
                            baseFileHash = sha256(root, BASE_CONTENT),
                            patchFileHash = sha256(root, servedPatch ?: ByteArray(0)),
                            patchUrl = PATCH_URL,
                        ),
                )
            return runCatching {
                service.updateBundle(
                    bundleId = "target",
                    manifestUrl = MANIFEST_URL,
                    manifestFileHash = sha256(root, manifest),
                    assets = mapOf("index.android.bundle" to descriptor),
                    fileResolver = resolver,
                    progressCallback = progressCallback,
                )
            }
        }
    }

    /** A file needs its own signature, however it got into the new bundle. */
    @Test
    fun `a signed app refuses a file with another file's signature`() =
        runBlocking {
            for (source in listOf("downloaded", "built in", "current bundle", "patched")) {
                for (isOwnSignature in listOf(true, false)) {
                    val name = "$source ${if (isOwnSignature) "own" else "other"}"
                    val root = temporaryFolder.newFolder(name)
                    val hash = sha256(root, PATCHED_CONTENT)
                    val manifest = signedManifestJson(hash, signedHash = if (isOwnSignature) hash else sha256(root, "other"))
                    val patchBytes = Base64.getDecoder().decode(BsdiffPatchTest.BSDIFF_PATCH_FIXTURE_BASE64)
                    val preferences = InMemoryPreferencesService()
                    if (source == "current bundle" || source == "patched") {
                        val content = if (source == "patched") BASE_CONTENT else PATCHED_CONTENT
                        val base = createCompleteBundle(root, "base-bundle", content)
                        writeMetadata(root, BundleMetadata(isolationKey = TEST_ISOLATION_KEY, stagingBundleId = "base-bundle"))
                        preferences.setItem("HotUpdaterBundleURL", File(base, "index.android.bundle").absolutePath)
                    }
                    val patch =
                        BsdiffPatchDescriptor(
                            algorithm = "bsdiff",
                            baseBundleId = "base-bundle",
                            baseFileHash = sha256(root, BASE_CONTENT),
                            patchFileHash = sha256(root, patchBytes),
                            patchUrl = PATCH_URL,
                        )
                    val downloads =
                        BinaryMappingDownloadService(
                            mapOf(
                                MANIFEST_URL to manifest.toByteArray(),
                                BUNDLE_URL to PATCHED_CONTENT.toByteArray(),
                                PATCH_URL to patchBytes,
                            ),
                        )
                    val service =
                        createService(
                            root,
                            preferences = preferences,
                            downloadService = downloads,
                            builtInAssetResolver =
                                MappingBuiltInAssetResolver(
                                    if (source == "built in") mapOf("index.android.bundle" to PATCHED_CONTENT) else emptyMap(),
                                ),
                            publicKey = signingPublicKey,
                        )

                    val result =
                        runCatching {
                            service.updateBundle(
                                "target",
                                MANIFEST_URL,
                                "sig:" + sign(sha256(root, manifest)),
                                mapOf(
                                    "index.android.bundle" to
                                        ChangedAssetDescriptor(BUNDLE_URL, hash, patch = patch.takeIf { source == "patched" }),
                                ),
                            ) {}
                        }

                    val installed = File(bundleStoreDir(root), "target/index.android.bundle")
                    if (isOwnSignature) {
                        result.getOrThrow()
                        assertEquals(name, PATCHED_CONTENT, installed.readText())
                        val fileUrl = mapOf("downloaded" to BUNDLE_URL, "patched" to PATCH_URL)[source]
                        assertEquals(name, listOfNotNull(MANIFEST_URL, fileUrl), downloads.calls)
                    } else {
                        val failure = (result.exceptionOrNull() as HotUpdaterException).failure
                        assertEquals(name, UpdateFailureReason.SIGNATURE, failure?.reason)
                        assertEquals(name, UpdateFailureResource.FILE, failure?.resource)
                        assertFalse(name, installed.exists())
                    }
                }
            }
        }

    @Test
    fun `recovering an interrupted install still checks each file's signature`() {
        for (isOwnSignature in listOf(true, false)) {
            val root = temporaryFolder.newFolder()
            val interrupted = createCompleteBundle(root, "target", "new")
            val hash = sha256(root, "new")
            File(interrupted, "manifest.json").writeText(
                signedManifestJson(hash, signedHash = if (isOwnSignature) hash else sha256(root, "other")),
            )
            createCompleteBundle(root, "target.install-backup", "old", manifestBundleId = "target")

            createService(root, builtInAssetResolver = MappingBuiltInAssetResolver(emptyMap()), publicKey = signingPublicKey)

            assertEquals(if (isOwnSignature) "new" else "old", File(interrupted, "index.android.bundle").readText())
        }
    }

    /**
     * Updates "target" twice and says whether the first failure was remembered:
     * a remembered bundle is refused before the second makes any request.
     */
    private suspend fun rejectsAgainWithoutDownloading(
        root: File,
        assetPath: String = "index.android.bundle",
        manifest: String = manifestJson("target", mapOf(assetPath to sha256(root, BUNDLE_CONTENT))),
        manifestFileHash: String = sha256(root, manifest),
        descriptor: ChangedAssetDescriptor = ChangedAssetDescriptor(BUNDLE_URL, sha256(root, BUNDLE_CONTENT)),
        servedFile: ByteArray = BUNDLE_CONTENT.toByteArray(),
        failures: Map<String, Exception> = emptyMap(),
        publicKey: String? = null,
    ): Boolean {
        val downloads = BinaryMappingDownloadService(mapOf(MANIFEST_URL to manifest.toByteArray(), BUNDLE_URL to servedFile), failures)
        val service =
            createService(
                root,
                downloadService = downloads,
                builtInAssetResolver = MappingBuiltInAssetResolver(emptyMap()),
                publicKey = publicKey,
            )
        val assets = mapOf(assetPath to descriptor)
        assertNotNull(runCatching { service.updateBundle("target", MANIFEST_URL, manifestFileHash, assets) {} }.exceptionOrNull())
        // Crash history itself stays crash-only.
        assertTrue(loadCrashedHistory(root).bundles.isEmpty())
        val rejected = service.getCrashHistory().contains("target")
        val requests = downloads.calls.size
        val second = runCatching { service.updateBundle("target", MANIFEST_URL, manifestFileHash, assets) {} }.exceptionOrNull()
        if (rejected) {
            assertEquals(requests, downloads.calls.size)
            assertUpdateFailure(second, "BUNDLE_IN_CRASHED_HISTORY", null)
            assertTrue(second?.message.orEmpty().contains("failed verification"))
        } else {
            assertTrue(downloads.calls.size > requests)
        }
        return rejected
    }

    @Test
    fun `a download whose files prove bad is never requested again`() =
        runBlocking {
            val manifestHash = temporaryFolder.newFolder("manifest-hash")
            assertTrue(rejectsAgainWithoutDownloading(manifestHash, manifestFileHash = sha256(manifestHash, "another manifest")))
            assertTrue(rejectsAgainWithoutDownloading(temporaryFolder.newFolder("file-hash"), servedFile = "tampered".toByteArray()))
            assertTrue(rejectsAgainWithoutDownloading(temporaryFolder.newFolder("unsigned"), publicKey = "configured-public-key"))
            val otherBundle = temporaryFolder.newFolder("other-bundle")
            assertTrue(
                rejectsAgainWithoutDownloading(
                    otherBundle,
                    manifest = manifestJson("other-bundle", mapOf("index.android.bundle" to sha256(otherBundle, BUNDLE_CONTENT))),
                ),
            )
            assertTrue(rejectsAgainWithoutDownloading(temporaryFolder.newFolder("unparsable"), manifest = "not json"))
            assertTrue(rejectsAgainWithoutDownloading(temporaryFolder.newFolder("unsafe-path"), assetPath = "../index.android.bundle"))
            // Every file verified against the manifest, yet none is the platform bundle.
            assertTrue(rejectsAgainWithoutDownloading(temporaryFolder.newFolder("missing-platform-bundle"), assetPath = "assets/image.png"))
            val brotli = temporaryFolder.newFolder("brotli")
            assertTrue(
                rejectsAgainWithoutDownloading(
                    brotli,
                    descriptor = ChangedAssetDescriptor(BUNDLE_URL, sha256(brotli, BUNDLE_CONTENT), fileCompression = "br"),
                    servedFile = Base64.getDecoder().decode(TarBrArchiveExtractorTest.VALID).let { it.copyOf(it.size / 2) },
                ),
            )
        }

    @Test
    fun `failures that say nothing about the files keep retrying`() =
        runBlocking {
            for ((name, failure) in listOf(
                "network" to IOException("Connection reset"),
                "http" to HttpStatusException(503, "Service Unavailable"),
                "incomplete" to IncompleteDownloadException(expectedSize = 100, actualSize = 40),
            )) {
                assertFalse(name, rejectsAgainWithoutDownloading(temporaryFolder.newFolder(name), failures = mapOf(BUNDLE_URL to failure)))
            }
            // The manifest is signed, but this build has no key to check it with.
            assertFalse(rejectsAgainWithoutDownloading(temporaryFolder.newFolder("no-public-key"), manifestFileHash = "sig:c2lnbmF0dXJl"))
            val descriptorRoot = temporaryFolder.newFolder("descriptor-hash")
            // The artifact response, not the signed manifest, names another hash.
            assertFalse(
                rejectsAgainWithoutDownloading(
                    descriptorRoot,
                    descriptor = ChangedAssetDescriptor(BUNDLE_URL, sha256(descriptorRoot, "other")),
                ),
            )
        }

    @Test
    fun `a file proven bad is remembered when another file fails first`() =
        runBlocking {
            val root = temporaryFolder.newFolder()
            val imageUrl = "https://example.com/assets/image.png"
            val bundleHash = sha256(root, BUNDLE_CONTENT)
            val imageHash = sha256(root, "image")
            val manifest = manifestJson("target", mapOf("index.android.bundle" to bundleHash, "assets/image.png" to imageHash))
            val bundleStarted = CountDownLatch(1)
            val imageFailed = CountDownLatch(1)
            val served =
                BinaryMappingDownloadService(
                    mapOf(MANIFEST_URL to manifest.toByteArray(), BUNDLE_URL to "tampered".toByteArray()),
                    mapOf(imageUrl to HttpStatusException(404, "Not Found")),
                )
            // Both downloads run; the image fails first, the tampered bundle
            // after. The image waits for the bundle's download to start: its
            // failure cancels the downloads, and one cancelled before it
            // starts never proves its file bad.
            val downloads =
                object : DownloadService {
                    override suspend fun downloadFile(
                        fileUrl: URL,
                        destination: File,
                        fileSizeCallback: ((Long) -> Unit)?,
                        progressCallback: (DownloadProgress) -> Unit,
                    ): DownloadResult {
                        if (fileUrl.toString() == BUNDLE_URL) {
                            bundleStarted.countDown()
                            imageFailed.await(5, TimeUnit.SECONDS)
                            Thread.sleep(200)
                        } else if (fileUrl.toString() == imageUrl) {
                            assertTrue(bundleStarted.await(5, TimeUnit.SECONDS))
                        }
                        return served.downloadFile(fileUrl, destination, fileSizeCallback, progressCallback).also {
                            if (fileUrl.toString() == imageUrl) imageFailed.countDown()
                        }
                    }
                }
            val service = createService(root, downloadService = downloads, builtInAssetResolver = MappingBuiltInAssetResolver(emptyMap()))
            val assets =
                mapOf(
                    "index.android.bundle" to ChangedAssetDescriptor(BUNDLE_URL, bundleHash),
                    "assets/image.png" to ChangedAssetDescriptor(imageUrl, imageHash),
                )
            assertNotNull(runCatching { service.updateBundle("target", MANIFEST_URL, sha256(root, manifest), assets) {} }.exceptionOrNull())
            assertTrue(service.getCrashHistory().contains("target"))
        }

    @Test
    fun `a manifest that requires another native target is refused before its files`() =
        runBlocking {
            for ((index, case) in listOf<Triple<Any?, String?, Boolean>>(
                Triple("framework-a", "framework-a", true),
                Triple(null, null, true),
                Triple(null, "framework-a", true),
                Triple("framework-a", "framework-b", false),
                Triple("framework-a", null, false),
                Triple(42, "42", false),
            ).withIndex()) {
                val (required, device, installs) = case
                val root = temporaryFolder.newFolder("native-target-$index")
                val bundleHash = sha256(root, BUNDLE_CONTENT)
                val manifest =
                    JSONObject(manifestJson("target", mapOf("index.android.bundle" to bundleHash)))
                        .apply { if (required != null) put("nativeCompatibilityKey", required) }
                        .toString()
                val downloads =
                    BinaryMappingDownloadService(mapOf(MANIFEST_URL to manifest.toByteArray(), BUNDLE_URL to BUNDLE_CONTENT.toByteArray()))
                val service =
                    createService(root, downloadService = downloads, builtInAssetResolver = MappingBuiltInAssetResolver(emptyMap()))

                val error =
                    runCatching {
                        service.updateBundle(
                            "target",
                            MANIFEST_URL,
                            sha256(root, manifest),
                            mapOf("index.android.bundle" to ChangedAssetDescriptor(BUNDLE_URL, bundleHash)),
                            nativeCompatibilityKey = device,
                        ) {}
                    }.exceptionOrNull()

                val label = "required=$required device=$device"
                if (installs) {
                    assertNull(label, error)
                    assertTrue(label, downloads.calls.contains(BUNDLE_URL))
                    continue
                }
                assertEquals(label, listOf(MANIFEST_URL), downloads.calls.toList())
                assertUpdateFailure(
                    error,
                    "INVALID_BUNDLE",
                    UpdateFailure.download(UpdateFailureReason.INVALID_RESPONSE).copy(resource = UpdateFailureResource.MANIFEST),
                )
                assertTrue(label, error?.message.orEmpty().contains("native target"))
                // The bundle runs on its own target, so it is neither rejected nor remembered.
                assertFalse(label, service.getCrashHistory().contains("target"))
                assertTrue(label, loadCrashedHistory(root).rejectedBundles.isEmpty())
                assertNull(label, service.getCachedBundleURL())
            }
        }

    @Test
    fun `clearing crash history allows a rejected bundle again`() =
        runBlocking {
            val root = temporaryFolder.newFolder()
            assertTrue(rejectsAgainWithoutDownloading(root, servedFile = "tampered".toByteArray()))
            val service = createService(root)
            assertTrue(service.clearCrashHistory())
            assertFalse(service.getCrashHistory().contains("target"))
            assertTrue(loadCrashedHistory(root).rejectedBundles.isEmpty())
        }

    @Test
    fun `the bundle the device keeps is never rejected`() =
        runBlocking {
            val root = temporaryFolder.newFolder()
            writeMetadata(root, BundleMetadata(isolationKey = TEST_ISOLATION_KEY, stableBundleId = "target"))
            val error = runOneFileUpdate(root, servedFile = "tampered".toByteArray())
            assertUpdateFailure(
                error,
                "SIGNATURE_VERIFICATION_FAILED",
                UpdateFailure.download(UpdateFailureReason.HASH_MISMATCH).copy(resource = UpdateFailureResource.FILE),
            )
            assertFalse(createService(root).getCrashHistory().contains("target"))
        }

    @Test
    fun `rejected bundles are capped without evicting crashes`() {
        val history = CrashedHistory()
        history.addEntry("crashed")
        repeat(CrashedHistory.MAX_REJECTED_BUNDLES + 3) { history.addRejectedBundle("rejected-$it", "build", 1_000) }
        assertTrue(history.contains("crashed"))
        assertEquals(CrashedHistory.MAX_REJECTED_BUNDLES, history.rejectedBundles.size)
        assertFalse(history.isRejected("rejected-0", "build", 1_000))
        assertTrue(history.isRejected("rejected-${CrashedHistory.MAX_REJECTED_BUNDLES + 2}", "build", 1_000))

        val file = File(temporaryFolder.newFolder(), CrashedHistory.CRASHED_HISTORY_FILENAME)
        assertTrue(history.saveToFile(file))
        val loaded = CrashedHistory.loadFromFile(file)
        assertEquals(listOf("crashed"), loaded.bundles.map { it.bundleId })
        assertEquals(history.rejectedBundles.map { it.bundleId }, loaded.rejectedBundles.map { it.bundleId })
    }

    @Test
    fun `malformed rejected record keeps crash history`() {
        val file = File(temporaryFolder.newFolder(), CrashedHistory.CRASHED_HISTORY_FILENAME)
        file.writeText("""{"bundles":[{"bundleId":"crashed","crashedAt":1}],"maxHistorySize":10,"rejectedBundles":"bad"}""")
        val loaded = CrashedHistory.loadFromFile(file)
        assertTrue(loaded.contains("crashed"))
        assertTrue(loaded.rejectedBundles.isEmpty())
    }

    @Test
    fun `a refusal lasts a day, then the bundle is offered again`() =
        runBlocking {
            val root = temporaryFolder.newFolder()
            var now = 1_800_000_000_000L
            val hash = sha256(root, BUNDLE_CONTENT)
            val manifest = manifestJson("target", mapOf("index.android.bundle" to hash))
            val served =
                BinaryMappingDownloadService(mapOf(MANIFEST_URL to manifest.toByteArray(), BUNDLE_URL to "tampered".toByteArray()))
            val service =
                createService(
                    root,
                    downloadService = served,
                    builtInAssetResolver = MappingBuiltInAssetResolver(emptyMap()),
                    currentTimeMillis = { now },
                )
            val assets = mapOf("index.android.bundle" to ChangedAssetDescriptor(BUNDLE_URL, hash))

            suspend fun attempt(): Throwable? =
                runCatching { service.updateBundle("target", MANIFEST_URL, sha256(root, manifest), assets) {} }.exceptionOrNull()
            assertNotNull(attempt())
            assertTrue(service.getCrashHistory().contains("target"))
            val requests = served.calls.size

            // Still refused just before a day, with no request.
            now += 24L * 60 * 60 * 1000 - 1
            assertTrue(service.getCrashHistory().contains("target"))
            assertUpdateFailure(attempt(), "BUNDLE_IN_CRASHED_HISTORY", null)
            assertEquals(requests, served.calls.size)

            // A day after, it is offered and downloaded again.
            now += 1
            assertFalse(service.getCrashHistory().contains("target"))
            assertUpdateFailure(
                attempt(),
                "SIGNATURE_VERIFICATION_FAILED",
                UpdateFailure.download(UpdateFailureReason.HASH_MISMATCH).copy(resource = UpdateFailureResource.FILE),
            )
            assertTrue(served.calls.size > requests)
            // The new refusal starts a new day.
            assertTrue(service.getCrashHistory().contains("target"))

            // A refusal dated after now, as after the clock was set back, has expired.
            now -= 60_000
            assertFalse(service.getCrashHistory().contains("target"))
        }

    @Test
    fun `crash history is replaced whole, never left half written`() {
        val file = File(temporaryFolder.newFolder(), CrashedHistory.CRASHED_HISTORY_FILENAME)
        val history = CrashedHistory()
        history.addEntry("crashed")
        assertTrue(history.saveToFile(file))
        // A write killed before it finishes leaves only AtomicFile's .new file,
        // which the next read ignores.
        File(file.path + ".new").writeText("{\"bundles\":[{\"bundleId\":")
        assertTrue(CrashedHistory.loadFromFile(file).contains("crashed"))
        history.addRejectedBundle("rejected", "build", 1_000)
        assertTrue(history.saveToFile(file))
        assertTrue(CrashedHistory.loadFromFile(file).contains("crashed"))
        assertFalse(File(file.path + ".new").exists())
    }

    @Test
    fun `another build forgets rejected bundles but keeps crashes`() {
        val rootDir = temporaryFolder.newFolder()
        val history = CrashedHistory()
        history.addEntry("crashed")
        history.addRejectedBundle("rejected", "this-build", System.currentTimeMillis())
        assertTrue(history.saveToFile(crashedHistoryFile(rootDir)))

        // The same isolation key, as an appVersion build of the same version has.
        assertTrue(createService(rootDir, minBundleId = "this-build").getCrashHistory().contains("rejected"))
        val otherBuild = createService(rootDir, minBundleId = "other-build")
        assertTrue(otherBuild.getCrashHistory().contains("crashed"))
        assertFalse(otherBuild.getCrashHistory().contains("rejected"))
    }

    @Test
    fun `rejections that are not update failures carry no classification`() =
        runBlocking {
            val crashedRoot = temporaryFolder.newFolder("crashed-bundle")
            assertTrue(
                CrashedHistory(mutableListOf(CrashedBundleEntry(bundleId = "target", crashedAt = 1)))
                    .saveToFile(File(bundleStoreDir(crashedRoot), CrashedHistory.CRASHED_HISTORY_FILENAME)),
            )
            assertUpdateFailure(
                runOneFileUpdate(crashedRoot),
                "BUNDLE_IN_CRASHED_HISTORY",
                null,
            )

            val staleRoot = temporaryFolder.newFolder("stale-selection")
            val hash = sha256(staleRoot, BUNDLE_CONTENT)
            val manifest = manifestJson("target", mapOf("index.android.bundle" to hash))
            val served =
                BinaryMappingDownloadService(
                    mapOf(MANIFEST_URL to manifest.toByteArray(), BUNDLE_URL to BUNDLE_CONTENT.toByteArray()),
                )
            lateinit var service: BundleFileStorageService
            val downloads =
                object : DownloadService {
                    override suspend fun downloadFile(
                        fileUrl: URL,
                        destination: File,
                        fileSizeCallback: ((Long) -> Unit)?,
                        progressCallback: (DownloadProgress) -> Unit,
                    ): DownloadResult {
                        if (fileUrl.toString() == BUNDLE_URL) {
                            // A newer catalog is accepted while the selected bundle downloads.
                            service.acceptReleaseCatalog("project-a", "scope-production", 2, "hash-2", "production", "context-2")
                        }
                        return served.downloadFile(fileUrl, destination, fileSizeCallback, progressCallback)
                    }
                }
            service = createService(staleRoot, downloadService = downloads, builtInAssetResolver = MappingBuiltInAssetResolver(emptyMap()))
            assertTrue(service.acceptReleaseCatalog("project-a", "scope-production", 1, "hash-1", "production", "context-1"))

            val staleResult =
                runCatching {
                    service.updateBundle(
                        "target",
                        MANIFEST_URL,
                        sha256(staleRoot, manifest),
                        mapOf("index.android.bundle" to ChangedAssetDescriptor(BUNDLE_URL, hash)),
                        selection = releaseSelection("release-one", "target", 1, "hash-1", "context-1"),
                    ) {}
                }.exceptionOrNull()

            assertTrue("Expected a stale selection, got $staleResult", staleResult is StaleReleaseSelectionException)
            assertNull(loadMetadata(staleRoot)?.stagingBundleId)
        }

    @Test
    fun `a staging another check made stale keeps its verified files for the next staging`() =
        runBlocking {
            val root = temporaryFolder.newFolder("stale-keeps-files")
            val hash = sha256(root, BUNDLE_CONTENT)
            val manifest = manifestJson("target", mapOf("index.android.bundle" to hash))
            val served =
                BinaryMappingDownloadService(
                    mapOf(MANIFEST_URL to manifest.toByteArray(), BUNDLE_URL to BUNDLE_CONTENT.toByteArray()),
                )
            lateinit var service: BundleFileStorageService
            var sandboxChecked = false
            val downloads =
                object : DownloadService {
                    override suspend fun downloadFile(
                        fileUrl: URL,
                        destination: File,
                        fileSizeCallback: ((Long) -> Unit)?,
                        progressCallback: (DownloadProgress) -> Unit,
                    ): DownloadResult {
                        if (fileUrl.toString() == BUNDLE_URL && !sandboxChecked) {
                            sandboxChecked = true
                            // The sandbox's channel open checks the same catalog
                            // without the built-in floor while the app's own
                            // check downloads: another selection context.
                            assertTrue(
                                service.acceptReleaseCatalog("project-a", "scope-production", 1, "hash-1", "production", "context-sandbox"),
                            )
                        }
                        return served.downloadFile(fileUrl, destination, fileSizeCallback, progressCallback)
                    }
                }
            service = createService(root, downloadService = downloads, builtInAssetResolver = MappingBuiltInAssetResolver(emptyMap()))
            assertTrue(service.acceptReleaseCatalog("project-a", "scope-production", 1, "hash-1", "production", "context-app"))
            val stale =
                runCatching {
                    service.updateBundle(
                        bundleId = "target",
                        manifestUrl = MANIFEST_URL,
                        manifestFileHash = sha256(root, manifest),
                        assets = emptyMap(),
                        fileResolver = RecordingArtifactFileResolver { BUNDLE_URL },
                        selection = releaseSelection("release-one", "target", 1, "hash-1", "context-app"),
                        progressCallback = {},
                    )
                }.exceptionOrNull()
            assertTrue("Expected a stale selection, got $stale", stale is StaleReleaseSelectionException)
            assertEquals(1, served.calls.count { it == BUNDLE_URL })

            // The sandbox's staging of the same bundle reuses the downloaded
            // file: it asks for no file URLs, so a failing files request
            // (a server 500) can't fail it.
            var fileRequests = 0
            service.updateBundle(
                bundleId = "target",
                manifestUrl = MANIFEST_URL,
                manifestFileHash = sha256(root, manifest),
                assets = emptyMap(),
                fileResolver =
                    object : ArtifactFileResolver {
                        override suspend fun resolve(paths: List<String>): Map<String, ResolvedArtifactFile> {
                            fileRequests += 1
                            throw java.io.IOException("HTTP error 500")
                        }
                    },
                selection = releaseSelection("release-one", "target", 1, "hash-1", "context-sandbox"),
                progressCallback = {},
            )
            assertEquals(0, fileRequests)
            assertEquals(1, served.calls.count { it == BUNDLE_URL })
            assertEquals("target", loadMetadata(root)?.stagingBundleId)
        }

    @Test
    fun `a selection stays with its own staging`() =
        runBlocking {
            val root = temporaryFolder.newFolder("selection-per-staging")
            val hash = sha256(root, BUNDLE_CONTENT)
            val manifest = manifestJson("target", mapOf("index.android.bundle" to hash))
            val served =
                BinaryMappingDownloadService(
                    mapOf(MANIFEST_URL to manifest.toByteArray(), BUNDLE_URL to BUNDLE_CONTENT.toByteArray()),
                )
            var failNext = true
            val downloads =
                object : DownloadService {
                    override suspend fun downloadFile(
                        fileUrl: URL,
                        destination: File,
                        fileSizeCallback: ((Long) -> Unit)?,
                        progressCallback: (DownloadProgress) -> Unit,
                    ): DownloadResult {
                        if (failNext) {
                            failNext = false
                            return DownloadResult.Error(java.io.IOException("offline"))
                        }
                        return served.downloadFile(fileUrl, destination, fileSizeCallback, progressCallback)
                    }
                }
            val service = createService(root, downloadService = downloads, builtInAssetResolver = MappingBuiltInAssetResolver(emptyMap()))
            assertTrue(service.acceptReleaseCatalog("project-a", "scope-production", 1, "hash-1", "production", "context-1"))
            val assets = mapOf("index.android.bundle" to ChangedAssetDescriptor(BUNDLE_URL, hash))

            val failed =
                runCatching {
                    service.updateBundle(
                        "target",
                        MANIFEST_URL,
                        sha256(root, manifest),
                        assets,
                        selection = releaseSelection("release-one", "target", 1, "hash-1", "context-1"),
                    ) {}
                }
            assertTrue(failed.isFailure)

            // A later staging of the same bundle without a selection stages a
            // bare bundle, not the failed staging's Release.
            service.updateBundle("target", MANIFEST_URL, sha256(root, manifest), assets) {}
            val staging = loadMetadata(root)?.stagingSelection
            assertEquals("target", staging?.bundleId)
            assertNull(staging?.releaseId)
            // A check from before that staging no longer stages over it.
            assertFalse(service.isReleaseSelectionCurrent("project-a", "scope-production", 1, "hash-1", "production", "context-1"))
        }

    @Test
    fun `an isolation key change of one instance leaves the other's bundles`() {
        val (mainRoot, widgetRoot) = stageMainAndWidget()
        createService(widgetRoot, isolationKey = "changed-isolation-key")
        assertFalse(File(bundleStoreDir(widgetRoot), "widget-bundle").exists())
        assertMainAndWidget(mainRoot, widgetRoot, widget = false)

        val (nextMainRoot, nextWidgetRoot) = stageMainAndWidget()
        createService(nextMainRoot, isolationKey = "changed-isolation-key")
        assertFalse(File(bundleStoreDir(nextMainRoot), "main-bundle").exists())
        assertMainAndWidget(nextMainRoot, nextWidgetRoot, main = false)
    }

    @Test
    @Suppress("DEPRECATION")
    fun `a store under the old fingerprint key format is discarded once`() {
        val root = temporaryFolder.newFolder()
        // What main's key was before it held the build's min bundle id: the
        // fingerprint, the app version, and the channel.
        val oldKey = "HotUpdaterPrefs_app-fp_1.0.0_production"
        HotUpdaterConfig.fingerprintHash = "app-fp"
        try {
            val newKey = HotUpdaterInstanceEnvironment.main.isolationKey(InstanceTestContext(temporaryFolder.newFolder()), MIN_BUNDLE_ID)
            assertEquals("HotUpdaterPrefs_app-fp_${MIN_BUNDLE_ID}_production", newKey)
            createCompleteBundle(root, "old-bundle", "old-bundle")
            writeMetadata(root, BundleMetadata(isolationKey = oldKey, stableBundleId = "old-bundle"))

            // The first launch under the new key starts from the built-in bundle.
            val upgraded = createService(root, isolationKey = newKey)
            assertFalse(File(bundleStoreDir(root), "old-bundle").exists())
            assertNull(upgraded.prepareLaunch(null).launchedBundleId)

            // A bundle stored under the new key survives every later launch.
            createCompleteBundle(root, "new-bundle", "new-bundle")
            writeMetadata(root, BundleMetadata(isolationKey = newKey, stableBundleId = "new-bundle"))
            repeat(2) {
                assertEquals("new-bundle", createService(root, isolationKey = newKey).prepareLaunch(null).launchedBundleId)
                assertTrue(File(bundleStoreDir(root), "new-bundle/index.android.bundle").isFile)
            }
        } finally {
            HotUpdaterConfig.clear()
        }
    }

    @Test
    fun `a channel reset of one instance leaves the other's bundles`() =
        runBlocking {
            val (mainRoot, widgetRoot) = stageMainAndWidget()
            assertTrue(createService(widgetRoot).resetChannel())
            assertFalse(File(bundleStoreDir(widgetRoot), "widget-bundle").exists())
            assertMainAndWidget(mainRoot, widgetRoot, widget = false)

            val (nextMainRoot, nextWidgetRoot) = stageMainAndWidget()
            assertTrue(createService(nextMainRoot).resetChannel())
            assertFalse(File(bundleStoreDir(nextMainRoot), "main-bundle").exists())
            assertMainAndWidget(nextMainRoot, nextWidgetRoot, main = false)
        }

    @Test
    fun `an install of one instance cleans only its own old bundles and scratch`() =
        runBlocking {
            val (mainRoot, widgetRoot) = stageMainAndWidget()
            val mainScratch = File(mainRoot, "bundle-manifest-temp/in-use").apply { parentFile!!.mkdirs() }
            mainScratch.writeText("main download")
            assertNull(runOneFileUpdate(widgetRoot))
            assertTrue(File(bundleStoreDir(widgetRoot), "target").isDirectory)
            assertFalse(File(bundleStoreDir(widgetRoot), "widget-bundle-old").exists())
            assertTrue(mainScratch.isFile)
            assertMainAndWidget(mainRoot, widgetRoot, widget = false)

            val (nextMainRoot, nextWidgetRoot) = stageMainAndWidget()
            assertNull(runOneFileUpdate(nextMainRoot))
            assertFalse(File(bundleStoreDir(nextMainRoot), "main-bundle-old").exists())
            assertMainAndWidget(nextMainRoot, nextWidgetRoot, main = false)
        }

    @Test
    fun `a named instance reads its cached bundle URL from its own root`() {
        val (_, widgetRoot) = stageMainAndWidget()
        val bundleFile = File(bundleStoreDir(widgetRoot), "widget-bundle/index.android.bundle")
        val preferences = InMemoryPreferencesService()
        preferences.setItem("HotUpdaterBundleURL", bundleFile.absolutePath)

        assertEquals(bundleFile.absolutePath, createService(widgetRoot, preferences).getCachedBundleURL())
    }

    @Test
    fun `a named instance launches its own embedded bundle and verifies with its own key`() =
        runBlocking {
            val widgetRoot = temporaryFolder.newFolder("embedded")
            val widget =
                createService(
                    widgetRoot,
                    fallbackBundleURL = "assets://widget.android.bundle",
                    publicKey = "-----BEGIN PUBLIC KEY-----\nwidget\n-----END PUBLIC KEY-----",
                    downloadService = UnusedDownloadService,
                )
            assertEquals("assets://widget.android.bundle", widget.prepareLaunch(null).bundleUrl)

            // An unsigned manifest is refused when the instance's key turns signing on.
            val manifest = manifestJson("target", mapOf("index.android.bundle" to sha256(widgetRoot, BUNDLE_CONTENT)))
            val signed =
                createService(
                    widgetRoot,
                    publicKey = "-----BEGIN PUBLIC KEY-----\nwidget\n-----END PUBLIC KEY-----",
                    downloadService = BinaryMappingDownloadService(mapOf(MANIFEST_URL to manifest.toByteArray())),
                )
            val error =
                runCatching {
                    signed.updateBundle(
                        "target",
                        MANIFEST_URL,
                        sha256(widgetRoot, manifest),
                        mapOf("index.android.bundle" to ChangedAssetDescriptor(BUNDLE_URL, sha256(widgetRoot, BUNDLE_CONTENT))),
                    ) {}
                }.exceptionOrNull()
            assertTrue(error?.cause is SignatureVerificationException.UnsignedNotAllowed)
        }

    /**
     * Main's files directory and the named instance "widget"'s root beside it,
     * each with its stable bundle, an older bundle an install cleans up, its
     * metadata, and its crash history.
     */
    private fun stageMainAndWidget(): Pair<File, File> {
        val context = InstanceTestContext(temporaryFolder.newFolder())
        val mainRoot = HotUpdaterInstanceEnvironment.main.filesRoot(context)!!
        val widgetRoot =
            HotUpdaterInstanceEnvironment
                .of(HotUpdaterOptions("https://updates.example.com", name = "widget", bundleAssetName = "widget.android.bundle"))
                .filesRoot(context)!!
        listOf(mainRoot to "main-bundle", widgetRoot to "widget-bundle").forEach { (root, bundleId) ->
            createCompleteBundle(root, bundleId, bundleId)
            createCompleteBundle(root, "$bundleId-old", "$bundleId-old")
            writeMetadata(root, BundleMetadata(isolationKey = TEST_ISOLATION_KEY, stableBundleId = bundleId))
            assertTrue(CrashedHistory().apply { addEntry("$bundleId-crashed") }.saveToFile(crashedHistoryFile(root)))
        }
        return mainRoot to widgetRoot
    }

    private fun assertMainAndWidget(
        mainRoot: File,
        widgetRoot: File,
        main: Boolean = true,
        widget: Boolean = true,
    ) {
        listOf(Triple(mainRoot, "main-bundle", main), Triple(widgetRoot, "widget-bundle", widget))
            .filter { it.third }
            .forEach { (root, bundleId) ->
                assertTrue(bundleId, File(bundleStoreDir(root), "$bundleId/index.android.bundle").isFile)
                assertTrue(bundleId, File(bundleStoreDir(root), "$bundleId-old/index.android.bundle").isFile)
                assertEquals(bundleId, loadMetadata(root)?.stableBundleId)
                assertTrue(bundleId, loadCrashedHistory(root).contains("$bundleId-crashed"))
            }
    }

    private fun crashedHistoryFile(rootDir: File): File = File(bundleStoreDir(rootDir), CrashedHistory.CRASHED_HISTORY_FILENAME)

    /** Installs bundle "target" with one file, returning the failure, if any. */
    private suspend fun runOneFileUpdate(
        root: File,
        assetPath: String = "index.android.bundle",
        manifest: String = manifestJson("target", mapOf(assetPath to sha256(root, BUNDLE_CONTENT))),
        manifestFileHash: String = sha256(root, manifest),
        descriptor: ChangedAssetDescriptor = ChangedAssetDescriptor(BUNDLE_URL, sha256(root, BUNDLE_CONTENT)),
        servedFile: ByteArray = BUNDLE_CONTENT.toByteArray(),
        failures: Map<String, Exception> = emptyMap(),
        directoryRenamer: (File, File) -> Boolean = { source, destination -> source.renameTo(destination) },
    ): Throwable? {
        val service =
            createService(
                root,
                downloadService =
                    BinaryMappingDownloadService(
                        mapOf(MANIFEST_URL to manifest.toByteArray(), BUNDLE_URL to servedFile),
                        failures,
                    ),
                builtInAssetResolver = MappingBuiltInAssetResolver(emptyMap()),
                directoryRenamer = directoryRenamer,
            )
        return runCatching {
            service.updateBundle("target", MANIFEST_URL, manifestFileHash, mapOf(assetPath to descriptor)) {}
        }.exceptionOrNull()
    }

    private fun assertUpdateFailure(
        error: Throwable?,
        code: String,
        failure: UpdateFailure?,
    ) {
        assertTrue("Expected HotUpdaterException, got $error", error is HotUpdaterException)
        val updateError = error as HotUpdaterException
        assertEquals(code, updateError.code)
        assertEquals(failure, updateError.failure)
    }

    private fun createService(
        rootDir: File,
        preferences: InMemoryPreferencesService = InMemoryPreferencesService(),
        downloadService: DownloadService = UnusedDownloadService,
        builtInAssetResolver: BuiltInAssetResolver? = null,
        metadataWriter: (BundleMetadata, File) -> Boolean = { metadata, file -> metadata.saveToFile(file) },
        directoryRenamer: (File, File) -> Boolean = { source, destination -> source.renameTo(destination) },
        isolationKey: String = TEST_ISOLATION_KEY,
        publicKey: String? = null,
        fallbackBundleURL: String = "assets://index.android.bundle",
        artifactEntry: ArtifactEntry = reactNativeArtifactEntry,
        minBundleId: String = HotUpdaterImpl.getMinBundleId(),
        currentTimeMillis: () -> Long = { System.currentTimeMillis() },
    ): BundleFileStorageService =
        BundleFileStorageService(
            context = ContextWrapper(null),
            fileSystem = TestFileSystemService(rootDir),
            downloadService = downloadService,
            preferences = preferences,
            isolationKey = isolationKey,
            defaultChannelProvider = { "production" },
            // Not the fingerprint the test app's build embedded.
            fingerprintHashProvider = { null },
            minBundleIdProvider = { minBundleId },
            publicKeyProvider = { publicKey ?: SignatureVerifier.getPublicKeyFromConfig(ContextWrapper(null)) },
            fallbackBundleURL = fallbackBundleURL,
            artifactEntry = artifactEntry,
            builtInAssetResolver = builtInAssetResolver,
            metadataWriter = metadataWriter,
            directoryRenamer = directoryRenamer,
            currentTimeMillis = currentTimeMillis,
        )

    private fun releaseSelection(
        releaseId: String,
        bundleId: String,
        generation: Long,
        catalogHash: String,
        selectionContextHash: String,
    ): PersistedSelection =
        PersistedSelection(
            kind = "BUNDLE",
            releaseId = releaseId,
            bundleId = bundleId,
            catalogId = "project-a",
            scopeKey = "scope-production",
            generation = generation,
            catalogHash = catalogHash,
            channel = "production",
            selectionContextHash = selectionContextHash,
        )

    private fun createBundleDir(
        rootDir: File,
        bundleId: String,
    ): File = File(bundleStoreDir(rootDir), bundleId).apply { mkdirs() }

    private fun createCompleteBundle(
        rootDir: File,
        directoryName: String,
        content: String,
        manifestBundleId: String = directoryName,
    ): File {
        val directory = createBundleDir(rootDir, directoryName)
        writeFile(directory, "index.android.bundle", content)
        File(directory, "manifest.json").writeText(
            manifestJson(
                manifestBundleId,
                mapOf("index.android.bundle" to sha256(rootDir, content)),
            ),
        )
        return directory
    }

    private fun writeManifest(
        bundleDir: File,
        assetPaths: List<String>,
    ) {
        val assets =
            JSONObject().apply {
                assetPaths.forEach { assetPath ->
                    put(assetPath, JSONObject().put("fileHash", "$assetPath-hash"))
                }
            }

        File(bundleDir, "manifest.json").writeText(
            JSONObject()
                .put("bundleId", bundleDir.name)
                .put("assets", assets)
                .toString(),
        )
    }

    private fun otaSelection(): PersistedSelection =
        releaseSelection(
            releaseId = "ota-release",
            bundleId = "ota-bundle",
            generation = 1,
            catalogHash = "hash",
            selectionContextHash = "context",
        )

    /** A build under the test key that holds one downloaded bundle. */
    private fun stageBundleUnderTestKey(
        rootDir: File,
        verificationPending: Boolean = false,
    ): File {
        val bundle = createBundleDir(rootDir, "ota-bundle")
        writeFile(bundle, "index.android.bundle")
        writeManifest(bundle, listOf("index.android.bundle"))
        writeMetadata(
            rootDir,
            BundleMetadata(
                isolationKey = TEST_ISOLATION_KEY,
                stagingBundleId = "ota-bundle",
                stagingSelection = otaSelection(),
                verificationPending = verificationPending,
            ),
        )
        return bundle
    }

    /** metadata.json as a released version wrote it, without the selection fields. */
    private fun writeReleasedMetadata(
        rootDir: File,
        stagingBundleId: String,
    ) {
        bundleStoreDir(rootDir).mkdirs()
        File(bundleStoreDir(rootDir), BundleMetadata.METADATA_FILENAME).writeText(
            JSONObject()
                .put("schema", BundleMetadata.SCHEMA_VERSION)
                .put("isolationKey", TEST_ISOLATION_KEY)
                .put("stagingBundleId", stagingBundleId)
                .put("verificationPending", false)
                .put("updatedAt", 1793553150125L)
                .toString(),
        )
    }

    private fun writeMetadata(
        rootDir: File,
        metadata: BundleMetadata,
    ) {
        assertTrue(metadata.saveToFile(File(bundleStoreDir(rootDir), BundleMetadata.METADATA_FILENAME)))
    }

    private fun loadMetadata(rootDir: File): BundleMetadata? =
        BundleMetadata.loadFromFile(
            File(bundleStoreDir(rootDir), BundleMetadata.METADATA_FILENAME),
            TEST_ISOLATION_KEY,
        )

    private fun loadCrashedHistory(rootDir: File): CrashedHistory =
        CrashedHistory.loadFromFile(File(bundleStoreDir(rootDir), CrashedHistory.CRASHED_HISTORY_FILENAME))

    // Stages retried-bundle over stable-bundle, or over the built-in bundle, and
    // leaves a launch of it that could show UI but ended before first content.
    private fun leaveUnfinishedLaunch(
        rootDir: File,
        preferences: InMemoryPreferencesService,
        stableBundleId: String? = "stable-bundle",
    ) {
        listOfNotNull(stableBundleId, "retried-bundle").forEach { bundleId ->
            val directory = createBundleDir(rootDir, bundleId)
            writeFile(directory, "index.android.bundle")
            writeManifest(directory, listOf("index.android.bundle"))
        }
        writeMetadata(
            rootDir,
            BundleMetadata(
                isolationKey = TEST_ISOLATION_KEY,
                stableBundleId = stableBundleId,
                stagingBundleId = "retried-bundle",
                verificationPending = true,
            ),
        )
        val launch = createService(rootDir, preferences)
        assertEquals("retried-bundle", launch.prepareLaunch(null).launchedBundleId)
        launch.markLaunchStarted("retried-bundle")
    }

    // A process whose update check can download retried-bundle again.
    private fun createRetryService(
        rootDir: File,
        preferences: InMemoryPreferencesService,
    ): BundleFileStorageService =
        createService(
            rootDir,
            preferences,
            downloadService =
                MappingDownloadService(
                    mapOf(
                        MANIFEST_URL to retriedBundleManifest(rootDir),
                        BUNDLE_URL to RETRIED_BUNDLE_CONTENT,
                    ),
                ),
            builtInAssetResolver = MappingBuiltInAssetResolver(emptyMap()),
        )

    private fun retriedBundleManifest(rootDir: File): String =
        manifestJson(
            "retried-bundle",
            mapOf("index.android.bundle" to sha256(rootDir, RETRIED_BUNDLE_CONTENT)),
        )

    private suspend fun installRetriedBundle(
        service: BundleFileStorageService,
        rootDir: File,
    ): Throwable? =
        runCatching {
            service.updateBundle(
                bundleId = "retried-bundle",
                manifestUrl = MANIFEST_URL,
                manifestFileHash = sha256(rootDir, retriedBundleManifest(rootDir)),
                assets =
                    mapOf(
                        "index.android.bundle" to
                            ChangedAssetDescriptor(
                                fileUrl = BUNDLE_URL,
                                fileHash = sha256(rootDir, RETRIED_BUNDLE_CONTENT),
                            ),
                    ),
                progressCallback = {},
            )
        }.exceptionOrNull()

    private fun writeFile(
        rootDir: File,
        relativePath: String,
        content: String = "bundle-content",
    ): File =
        File(rootDir, relativePath).apply {
            parentFile?.mkdirs()
            writeText(content)
        }

    private fun bundleStoreDir(rootDir: File): File = File(rootDir, "bundle-store").apply { mkdirs() }

    private fun invokeResolveBundleFile(
        service: BundleFileStorageService,
        bundleDir: File,
    ): File? {
        val method =
            BundleFileStorageService::class.java.getDeclaredMethod(
                "resolveBundleFile",
                File::class.java,
                String::class.java,
            )
        method.isAccessible = true
        return method.invoke(service, bundleDir, bundleDir.name) as File?
    }

    private fun assertResolvedBundlePath(
        service: BundleFileStorageService,
        bundleDir: File,
        expected: File,
    ) {
        val resolved = invokeResolveBundleFile(service, bundleDir)

        assertNotNull(resolved)
        assertEquals(expected.canonicalFile.absolutePath, resolved?.canonicalFile?.absolutePath)
    }

    private class TestFileSystemService(
        private val internalFilesDir: File,
    ) : FileSystemService {
        override fun fileExists(path: String): Boolean = File(path).exists()

        override fun createDirectory(path: String): Boolean = File(path).mkdirs()

        override fun removeItem(path: String): Boolean = File(path).deleteRecursively()

        override fun moveItem(
            sourcePath: String,
            destinationPath: String,
        ): Boolean = File(sourcePath).renameTo(File(destinationPath))

        override fun copyItem(
            sourcePath: String,
            destinationPath: String,
        ): Boolean =
            try {
                File(sourcePath).copyRecursively(File(destinationPath), overwrite = true)
            } catch (_: Exception) {
                false
            }

        override fun contentsOfDirectory(path: String): List<String> = File(path).list()?.toList() ?: emptyList()

        override fun getInternalFilesDir(): File = internalFilesDir
    }

    private class InMemoryPreferencesService(
        private val shouldFailWrite: (String, String?) -> Boolean = { _, _ -> false },
    ) : PreferencesService {
        private val values = mutableMapOf<String, String?>()

        override fun getItem(key: String): String? = values[key]

        override fun setItem(
            key: String,
            value: String?,
        ) {
            if (shouldFailWrite(key, value)) {
                throw IllegalStateException("Injected preference write failure")
            }
            if (value == null) {
                values.remove(key)
            } else {
                values[key] = value
            }
        }
    }

    private object UnusedDownloadService : DownloadService {
        override suspend fun downloadFile(
            fileUrl: URL,
            destination: File,
            fileSizeCallback: ((Long) -> Unit)?,
            progressCallback: (DownloadProgress) -> Unit,
        ): DownloadResult = error("downloadFile should not be called in these tests")
    }

    private class RecordingFailedDownloadService : DownloadService {
        val calls = CopyOnWriteArrayList<Pair<String, String>>()

        override suspend fun downloadFile(
            fileUrl: URL,
            destination: File,
            fileSizeCallback: ((Long) -> Unit)?,
            progressCallback: (DownloadProgress) -> Unit,
        ): DownloadResult {
            calls += fileUrl.toString() to Thread.currentThread().name
            return DownloadResult.Error(IllegalStateException("expected download failure"))
        }
    }

    private class MappingDownloadService(
        private val contents: Map<String, String>,
    ) : DownloadService {
        val calls = CopyOnWriteArrayList<String>()

        override suspend fun downloadFile(
            fileUrl: URL,
            destination: File,
            fileSizeCallback: ((Long) -> Unit)?,
            progressCallback: (DownloadProgress) -> Unit,
        ): DownloadResult {
            calls += fileUrl.toString()
            val content =
                contents[fileUrl.toString()]
                    ?: return DownloadResult.Error(IllegalArgumentException("Unexpected URL: $fileUrl"))
            destination.parentFile?.mkdirs()
            destination.writeText(content)
            fileSizeCallback?.invoke(destination.length())
            progressCallback(DownloadProgress(1.0, destination.length(), destination.length()))
            return DownloadResult.Success(destination)
        }
    }

    private class BinaryMappingDownloadService(
        private val contents: Map<String, ByteArray>,
        private val failures: Map<String, Exception> = emptyMap(),
    ) : DownloadService {
        val calls = CopyOnWriteArrayList<String>()

        override suspend fun downloadFile(
            fileUrl: URL,
            destination: File,
            fileSizeCallback: ((Long) -> Unit)?,
            progressCallback: (DownloadProgress) -> Unit,
        ): DownloadResult = download(fileUrl, destination, fileSizeCallback, progressCallback)

        override suspend fun downloadFileOnce(
            fileUrl: URL,
            destination: File,
            fileSizeCallback: ((Long) -> Unit)?,
            progressCallback: (DownloadProgress) -> Unit,
        ): DownloadResult = download(fileUrl, destination, fileSizeCallback, progressCallback)

        private fun download(
            fileUrl: URL,
            destination: File,
            fileSizeCallback: ((Long) -> Unit)?,
            progressCallback: (DownloadProgress) -> Unit,
        ): DownloadResult {
            calls += fileUrl.toString()
            failures[fileUrl.toString()]?.let { return DownloadResult.Error(it) }
            val bytes = contents[fileUrl.toString()] ?: return DownloadResult.Error(IllegalArgumentException("Unexpected URL: $fileUrl"))
            destination.parentFile?.mkdirs()
            destination.writeBytes(bytes)
            fileSizeCallback?.invoke(bytes.size.toLong())
            progressCallback(DownloadProgress(1.0, bytes.size.toLong(), bytes.size.toLong()))
            return DownloadResult.Success(destination)
        }
    }

    private class RecordingArtifactFileResolver(
        private val urlOf: (String) -> String,
    ) : ArtifactFileResolver {
        val requests = CopyOnWriteArrayList<List<String>>()

        override suspend fun resolve(paths: List<String>): Map<String, ResolvedArtifactFile> {
            requests += paths
            return paths.associateWith { ResolvedArtifactFile(url = urlOf(it), compression = null) }
        }
    }

    /** Packaged assets whose bytes differ from the source the build recorded. */
    private class SourceMappingBuiltInAssetResolver(
        private val sources: Map<String, Pair<String, String>>,
    ) : BuiltInAssetResolver {
        override fun copyIfMatches(
            assetPath: String,
            expectedHash: String,
            destination: File,
        ): Boolean = false

        override fun copyIfSourceMatches(
            assetPath: String,
            expectedHash: String,
            destination: File,
        ): String? {
            val (sourceHash, packaged) = sources[assetPath] ?: return null
            if (sourceHash != expectedHash) return null
            destination.parentFile?.mkdirs()
            destination.writeText(packaged)
            return HashUtils.calculateSHA256(destination)
        }

        override fun packagedHashIfSourceMatches(
            assetPath: String,
            expectedHash: String,
        ): String? {
            val (sourceHash, packaged) = sources[assetPath] ?: return null
            if (sourceHash != expectedHash) return null
            return java.security.MessageDigest
                .getInstance("SHA-256")
                .digest(packaged.toByteArray())
                .joinToString("") { "%02x".format(it) }
        }
    }

    /** Packaged files that are the base of every patch made from [baseFileHash], and of nothing else. */
    private class PatchBaseBuiltInAssetResolver(
        private val baseFileHash: String,
    ) : BuiltInAssetResolver {
        override fun copyIfMatches(
            assetPath: String,
            expectedHash: String,
            destination: File,
        ): Boolean {
            if (expectedHash != baseFileHash) return false
            destination.parentFile?.mkdirs()
            destination.writeText("packaged $assetPath")
            return true
        }
    }

    private class MappingBuiltInAssetResolver(
        private val contents: Map<String, String>,
    ) : BuiltInAssetResolver {
        override fun copyIfMatches(
            assetPath: String,
            expectedHash: String,
            destination: File,
        ): Boolean {
            val content = contents[assetPath] ?: return false
            destination.parentFile?.mkdirs()
            destination.writeText(content)
            if (!HashUtils.verifyHash(destination, expectedHash)) {
                destination.delete()
                return false
            }
            return true
        }
    }

    private fun manifestJson(
        bundleId: String,
        assets: Map<String, String>,
        byteSizes: Map<String, Long> = emptyMap(),
        downloadByteSizes: Map<String, Long> = emptyMap(),
        archive: JSONObject? = null,
    ): String =
        JSONObject()
            .put("bundleId", bundleId)
            .put(
                "assets",
                JSONObject().apply {
                    assets.forEach { (path, hash) ->
                        put(
                            path,
                            JSONObject()
                                .put("fileHash", hash)
                                .apply {
                                    byteSizes[path]?.let { put("byteSize", it) }
                                    downloadByteSizes[path]?.let { put("downloadByteSize", it) }
                                },
                        )
                    }
                },
            ).apply {
                archive?.let { put("archive", it) }
            }.toString()

    /** A manifest of the platform bundle alone, whose entry has the signature of [signedHash]. */
    private fun signedManifestJson(
        fileHash: String,
        signedHash: String = fileHash,
    ): String =
        JSONObject(manifestJson("target", mapOf("index.android.bundle" to fileHash)))
            .apply { getJSONObject("assets").getJSONObject("index.android.bundle").put("signature", sign(signedHash)) }
            .toString()

    /** Signs a file's hash as deploy does. */
    private fun sign(fileHash: String): String {
        val signer = Signature.getInstance("SHA256withRSA")
        signer.initSign(signingKeys.private)
        signer.update(fileHash.chunked(2).map { it.toInt(16).toByte() }.toByteArray())
        return Base64.getEncoder().encodeToString(signer.sign())
    }

    private fun archiveJson(
        rootDir: File,
        bytes: ByteArray,
        tarByteSize: Long,
    ): JSONObject =
        JSONObject()
            .put("downloadFileHash", sha256(rootDir, bytes))
            .put("downloadByteSize", bytes.size)
            .put("tarByteSize", tarByteSize)

    private fun sha256(
        rootDir: File,
        content: String,
    ): String {
        val file = File.createTempFile("hash-", null, rootDir)
        return try {
            file.writeText(content)
            HashUtils.calculateSHA256(file)
        } finally {
            file.delete()
        }
    }

    private fun sha256(
        rootDir: File,
        bytes: ByteArray,
    ): String {
        val file = File.createTempFile("hash-", null, rootDir)
        return try {
            file.writeBytes(bytes)
            HashUtils.calculateSHA256(file)
        } finally {
            file.delete()
        }
    }

    companion object {
        private val signingKeys by lazy { KeyPairGenerator.getInstance("RSA").apply { initialize(2048) }.generateKeyPair() }
        private val signingPublicKey by lazy {
            "-----BEGIN PUBLIC KEY-----\n${Base64.getEncoder().encodeToString(signingKeys.public.encoded)}\n-----END PUBLIC KEY-----"
        }
        private const val TEST_ISOLATION_KEY = "test-isolation-key"
        private const val MIN_BUNDLE_ID = "0190a1b2-c3d4-7000-8000-000000000000"
        private const val NIL_UUID = "00000000-0000-0000-0000-000000000000"

        // A build, an OTA bundle deployed after it, and a later build.
        private const val OLDER_BUILD_BUNDLE_ID = "01a2089a-0000-7000-8000-000000000000"
        private const val OTA_BUNDLE_ID = "01a21b91-7c2e-7d3f-9a4b-5c6d7e8f9a0b"
        private const val NEWER_BUILD_BUNDLE_ID = "01a22794-0000-7000-8000-000000000000"
        private const val NEWER_OTA_BUNDLE_ID = "01a23000-1111-7222-8333-444444444444"
        private val OTA_HIGH_WATER = mapOf("project-a|scope-production" to CatalogHighWater(generation = 2, catalogHash = "hash-2"))
        private const val MANIFEST_URL = "https://example.com/manifest.json"
        private const val ARCHIVE_URL = "https://example.com/bundle.tar.br"
        private const val BUNDLE_URL = "https://example.com/index.android.bundle"
        private const val BUNDLE_CONTENT = "bundle"
        private const val RETRIED_BUNDLE_CONTENT = "retried-bundle"
        private const val PATCH_URL = "https://example.com/index.android.bundle.bsdiff"
        private const val ASKED_URL = "https://cdn.example.com/asked/"

        // The base and output of BsdiffPatchTest.BSDIFF_PATCH_FIXTURE_BASE64.
        private const val BASE_CONTENT = "console.log(\"base bundle\");\n"
        private const val PATCHED_CONTENT = "console.log(\"patched bundle\");\n"
    }
}
