package com.hotupdater

import android.content.ContextWrapper
import kotlinx.coroutines.asCoroutineDispatcher
import kotlinx.coroutines.runBlocking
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
import java.net.URL
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.Executors
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream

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
        assertEquals("STABLE", nextProcess.notifyAppReady()["status"])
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
            val recovered = createService(rootDir, preferences)
            assertEquals("stable-bundle", recovered.prepareLaunch(null).launchedBundleId)
            assertEquals("RECOVERED", recovered.notifyAppReady()["status"])
            assertFalse(loadCrashedHistory(rootDir).contains("retried-bundle"))
            assertEquals(InterruptedLaunch("retried-bundle"), loadCrashedHistory(rootDir).interruptedLaunch)
            // The session that recovered refuses the bundle, even after first content.
            recovered.markLaunchCompleted("stable-bundle")
            assertTrue(recovered.getCrashHistory().contains("retried-bundle"))
            assertEquals("BUNDLE_IN_CRASHED_HISTORY", updateError(recovered, "retried-bundle")?.code)

            // A later process may install it again.
            val retrying = createService(rootDir, preferences)
            assertEquals("stable-bundle", retrying.prepareLaunch(null).launchedBundleId)
            assertFalse(retrying.getCrashHistory().contains("retried-bundle"))
            stageRetriedBundle(rootDir)

            // The retry ends before first content too: now crash history keeps it.
            val retryLaunch = createService(rootDir, preferences)
            assertEquals("retried-bundle", retryLaunch.prepareLaunch(null).launchedBundleId)
            retryLaunch.markLaunchStarted("retried-bundle")
            val next = createService(rootDir, preferences)
            assertEquals("stable-bundle", next.prepareLaunch(null).launchedBundleId)
            assertEquals("RECOVERED", next.notifyAppReady()["status"])
            assertTrue(loadCrashedHistory(rootDir).contains("retried-bundle"))
            assertNull(loadCrashedHistory(rootDir).interruptedLaunch)
            next.markLaunchCompleted("stable-bundle")
            val later = createService(rootDir, preferences)
            later.prepareLaunch(null)
            assertEquals("BUNDLE_IN_CRASHED_HISTORY", updateError(later, "retried-bundle")?.code)
        }

    @Test
    fun `retried bundle that reaches first content is verified`() {
        val rootDir = temporaryFolder.newFolder()
        val preferences = InMemoryPreferencesService()
        leaveUnfinishedLaunch(rootDir, preferences)
        val recovered = createService(rootDir, preferences)
        recovered.prepareLaunch(null)
        recovered.markLaunchCompleted("stable-bundle")
        createService(rootDir, preferences).prepareLaunch(null)
        stageRetriedBundle(rootDir)

        val retryLaunch = createService(rootDir, preferences)
        assertEquals("retried-bundle", retryLaunch.prepareLaunch(null).launchedBundleId)
        retryLaunch.markLaunchCompleted("retried-bundle")

        assertTrue(loadCrashedHistory(rootDir).bundles.isEmpty())
        assertNull(loadCrashedHistory(rootDir).interruptedLaunch)
        val next = createService(rootDir, preferences).prepareLaunch(null)
        assertEquals("retried-bundle", next.launchedBundleId)
        assertFalse(next.shouldRollbackOnCrash)
    }

    @Test
    fun `retry waits for a session that showed content`() {
        val rootDir = temporaryFolder.newFolder()
        val preferences = InMemoryPreferencesService()
        leaveUnfinishedLaunch(rootDir, preferences)

        // A headless process consumes the unfinished launch and never renders.
        val headless = createService(rootDir, preferences)
        assertEquals("stable-bundle", headless.prepareLaunch(null).launchedBundleId)
        assertTrue(headless.getCrashHistory().contains("retried-bundle"))

        // The user's next open is the first session that recovered.
        val opened = createService(rootDir, preferences)
        opened.prepareLaunch(null)
        assertTrue(opened.getCrashHistory().contains("retried-bundle"))
        opened.markLaunchCompleted("stable-bundle")
        assertTrue(opened.getCrashHistory().contains("retried-bundle"))

        val later = createService(rootDir, preferences)
        later.prepareLaunch(null)
        assertFalse(later.getCrashHistory().contains("retried-bundle"))
    }

    @Test
    fun `retry readies after content from the built-in bundle`() {
        val rootDir = temporaryFolder.newFolder()
        val preferences = InMemoryPreferencesService()
        leaveUnfinishedLaunch(rootDir, preferences, stableBundleId = null)
        val recovered = createService(rootDir, preferences)
        recovered.prepareLaunch(null)

        // First content of the built-in bundle reports no bundle ID.
        recovered.markLaunchCompleted(null)

        val later = createService(rootDir, preferences)
        later.prepareLaunch(null)
        assertFalse(later.getCrashHistory().contains("retried-bundle"))
    }

    @Test
    fun `crash of a retried bundle adds it to crash history`() {
        val rootDir = temporaryFolder.newFolder()
        val preferences = InMemoryPreferencesService()
        leaveUnfinishedLaunch(rootDir, preferences)
        val recovered = createService(rootDir, preferences)
        recovered.prepareLaunch(null)
        recovered.markLaunchCompleted("stable-bundle")
        createService(rootDir, preferences).prepareLaunch(null)
        stageRetriedBundle(rootDir)
        assertEquals("retried-bundle", createService(rootDir, preferences).prepareLaunch(null).launchedBundleId)

        // That launch crashed before first content and left a crash marker.
        val next =
            createService(rootDir, preferences)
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
        val recovered = createService(rootDir, preferences)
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
    fun `resolveBundleFile allows legacy root index without manifest`() {
        val rootDir = temporaryFolder.newFolder("legacy-root-index")
        val service = createService(rootDir)
        val bundleDir = createBundleDir(rootDir, "bundle-legacy")
        val fallbackBundleFile = writeFile(bundleDir, "index.android.bundle")

        assertResolvedBundlePath(service, bundleDir, fallbackBundleFile)
    }

    @Test
    fun `resolveBundleFile returns null when manifest and root index are both missing`() {
        val rootDir = temporaryFolder.newFolder("missing-everything")
        val service = createService(rootDir)
        val bundleDir = createBundleDir(rootDir, "bundle-invalid")

        assertNull(invokeResolveBundleFile(service, bundleDir))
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
        assertEquals(stagingDir.name, report["crashedBundleId"])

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
        assertEquals(stagingDir.name, report["crashedBundleId"])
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
    fun `manifest driven install is disabled before first OTA`() {
        val rootDir = temporaryFolder.newFolder("first-ota-manifest-disabled")
        val service = createService(rootDir)

        assertFalse(invokeCanUseManifestDrivenInstall(service))
    }

    @Test
    fun `manifest driven install is enabled for active OTA bundle with manifest`() {
        val rootDir = temporaryFolder.newFolder("active-ota-manifest-enabled")
        val preferences = InMemoryPreferencesService()
        val service = createService(rootDir, preferences)
        val activeDir = createBundleDir(rootDir, "active-bundle")
        val activeBundleFile = writeFile(activeDir, "index.android.bundle")
        writeManifest(activeDir, listOf("index.android.bundle"))

        preferences.setItem("HotUpdaterBundleURL", activeBundleFile.absolutePath)

        assertTrue(invokeCanUseManifestDrivenInstall(service))
    }

    @Test
    fun `manifest driven install rejects unsafe asset paths`() {
        val rootDir = temporaryFolder.newFolder("active-ota-unsafe-manifest")
        val preferences = InMemoryPreferencesService()
        val service = createService(rootDir, preferences)
        val activeDir = createBundleDir(rootDir, "active-bundle")
        val activeBundleFile = writeFile(activeDir, "index.android.bundle")
        writeManifest(activeDir, listOf("../active-bundle_evil/index.android.bundle"))

        preferences.setItem("HotUpdaterBundleURL", activeBundleFile.absolutePath)

        assertFalse(invokeCanUseManifestDrivenInstall(service))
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
                                fileUrl = "https://example.com/bundle.zip",
                                fileHash = null,
                                manifestUrl = "https://example.com/manifest.json",
                                manifestFileHash = "manifest-hash",
                                changedAssets = emptyMap(),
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
    fun `zip decompression does not write sibling prefix traversal entries`() {
        val rootDir = temporaryFolder.newFolder("zip-sibling-prefix")
        val zipFile = File(rootDir, "bundle.zip")
        ZipOutputStream(zipFile.outputStream()).use { zip ->
            writeZipEntry(zip, "../bundle-temp_evil/escape.txt", "blocked")
            writeZipEntry(zip, "safe/kept.txt", "kept")
        }

        val destinationDir = File(rootDir, "bundle-temp")
        val extracted =
            ZipDecompressionStrategy().decompress(
                zipFile.absolutePath,
                destinationDir.absolutePath,
            ) {}

        assertTrue(extracted)
        assertTrue(File(destinationDir, "safe/kept.txt").isFile)
        assertFalse(File(rootDir, "bundle-temp_evil/escape.txt").exists())
    }

    @Test
    fun `a reset keeps running assets until the next launch`() =
        runBlocking {
            for (resetChannel in listOf(true, false)) {
                val root = temporaryFolder.newFolder()
                val preferences = InMemoryPreferencesService()
                val running = createBundleDir(root, "running-bundle")
                writeFile(running, "index.android.bundle")
                val asset = writeFile(running, "raw/deferred.lottie", "deferred")
                writeMetadata(root, BundleMetadata(isolationKey = TEST_ISOLATION_KEY, stableBundleId = running.name))
                val service = createService(root, preferences)
                assertEquals(running.name, service.prepareLaunch(null).launchedBundleId)

                if (resetChannel) {
                    assertTrue(service.resetChannel())
                } else {
                    service.updateBundle("builtin", null, null, null, null, null) {}
                }

                assertEquals("deferred", asset.readText())
                assertNull(createService(root, preferences).prepareLaunch(null).launchedBundleId)
                assertFalse(running.exists())
            }
        }

    private fun createService(
        rootDir: File,
        preferences: InMemoryPreferencesService = InMemoryPreferencesService(),
        downloadService: DownloadService = UnusedDownloadService,
    ): BundleFileStorageService =
        BundleFileStorageService(
            ContextWrapper(null),
            TestFileSystemService(rootDir),
            downloadService,
            DecompressService(),
            preferences,
            TEST_ISOLATION_KEY,
        )

    private fun createBundleDir(
        rootDir: File,
        bundleId: String,
    ): File = File(bundleStoreDir(rootDir), bundleId).apply { mkdirs() }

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
    // leaves a launch of it that ended before first content.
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

    // What an install of retried-bundle over the recovered stable bundle leaves.
    private fun stageRetriedBundle(rootDir: File) {
        val directory = createBundleDir(rootDir, "retried-bundle")
        writeFile(directory, "index.android.bundle")
        writeManifest(directory, listOf("index.android.bundle"))
        writeMetadata(
            rootDir,
            BundleMetadata(
                isolationKey = TEST_ISOLATION_KEY,
                stableBundleId = "stable-bundle",
                stagingBundleId = "retried-bundle",
                verificationPending = true,
            ),
        )
    }

    // The crash history check runs before any download.
    private suspend fun updateError(
        service: BundleFileStorageService,
        bundleId: String,
    ): HotUpdaterException? =
        runCatching {
            service.updateBundle(bundleId, "https://example.com/$bundleId.zip", null, null, null, null) {}
        }.exceptionOrNull() as? HotUpdaterException

    private fun writeFile(
        rootDir: File,
        relativePath: String,
        content: String = "bundle-content",
    ): File =
        File(rootDir, relativePath).apply {
            parentFile?.mkdirs()
            writeText(content)
        }

    private fun writeZipEntry(
        zip: ZipOutputStream,
        path: String,
        content: String,
    ) {
        zip.putNextEntry(ZipEntry(path))
        zip.write(content.toByteArray())
        zip.closeEntry()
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

    private fun invokeCanUseManifestDrivenInstall(service: BundleFileStorageService): Boolean {
        val method = BundleFileStorageService::class.java.getDeclaredMethod("canUseManifestDrivenInstall")
        method.isAccessible = true
        return method.invoke(service) as Boolean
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

    private class InMemoryPreferencesService : PreferencesService {
        private val values = mutableMapOf<String, String?>()

        override fun getItem(key: String): String? = values[key]

        override fun setItem(
            key: String,
            value: String?,
        ) {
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

    companion object {
        private const val TEST_ISOLATION_KEY = "test-isolation-key"
    }
}
