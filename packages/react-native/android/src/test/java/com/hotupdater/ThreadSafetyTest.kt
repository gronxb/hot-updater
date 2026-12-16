package com.hotupdater

import android.app.Activity
import android.app.Application
import android.content.Context
import android.content.ContextWrapper
import com.facebook.react.bridge.Callback
import com.facebook.react.bridge.CatalystInstance
import com.facebook.react.bridge.JavaScriptContextHolder
import com.facebook.react.bridge.JavaScriptModule
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.UIManager
import com.facebook.react.turbomodule.core.interfaces.CallInvokerHolder
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.io.IOException
import java.net.URL
import java.security.MessageDigest
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicReference
import kotlin.concurrent.thread

class ThreadSafetyTest {
    @get:Rule
    val temporaryFolder = TemporaryFolder()

    @get:Rule
    val recoveryMonitoring = RecoveryMonitoringRule()

    @Test
    fun `activityStartGate off-main cancel prevents pending action from firing before posted runnable runs`() {
        val mainThread = FakeMainThread()
        val application = RecordingApplication()
        val activity = Activity()
        val gate =
            ActivityStartGate(
                application = application,
                processHasStartedActivity = { false },
                showsReactView = { true },
                watchLayout = { _, _ -> {} },
                mainThread = mainThread,
            )
        var runs = 0

        gate.runWhenActivityStarted { runs += 1 }
        assertEquals(0, runs)

        // Cancel off the main thread; the main-thread runnable is still queued.
        mainThread.current = false
        gate.runWhenActivityStarted(null)
        mainThread.current = true

        // Activity starts on the main thread before the posted cancel runnable drains.
        application.startActivity(activity)
        mainThread.runAll()

        assertEquals(0, runs)
    }

    @Test
    fun `heldContent resolveHeld racing with creditExpiredToMain does not double-credit main`() {
        val mainThread = FakeMainThread()
        var now = 1_000L
        val inResolve = CountDownLatch(1)
        val allowReturn = CountDownLatch(1)
        val credits = CopyOnWriteArrayList<Pair<String, Long>>()
        val held =
            HotUpdaterHeldContent(
                mainThread = mainThread,
                clock = { now },
                resolve = {
                    inResolve.countDown()
                    assertTrue(allowReturn.await(5, TimeUnit.SECONDS))
                    HotUpdaterRootOwner(HotUpdaterInstanceEnvironment.MAIN_NAME)
                },
                credit = { name, generation -> credits += name to generation },
            )

        held.hold(11, mapOf(HotUpdaterInstanceEnvironment.MAIN_NAME to 1L))

        val resolver = thread { held.resolveHeld() }
        assertTrue(inResolve.await(5, TimeUnit.SECONDS))

        now += HotUpdaterHeldContent.HOLD_MS
        held.creditExpiredToMain()
        allowReturn.countDown()
        resolver.join(5_000)

        assertEquals(listOf(HotUpdaterInstanceEnvironment.MAIN_NAME to 1L), credits.toList())
    }

    @Test
    fun `heldContent resolveHeld racing with eviction does not double-credit main`() {
        val mainThread = FakeMainThread()
        val inResolve = CountDownLatch(1)
        val allowReturn = CountDownLatch(1)
        val credits = CopyOnWriteArrayList<Pair<String, Long>>()
        val held =
            HotUpdaterHeldContent(
                mainThread = mainThread,
                clock = { 1_000L },
                resolve = { tag ->
                    if (tag == 1) {
                        inResolve.countDown()
                        assertTrue(allowReturn.await(5, TimeUnit.SECONDS))
                        HotUpdaterRootOwner(HotUpdaterInstanceEnvironment.MAIN_NAME)
                    } else {
                        null
                    }
                },
                credit = { name, generation -> credits += name to generation },
            )

        held.hold(1, mapOf(HotUpdaterInstanceEnvironment.MAIN_NAME to 1L))

        val resolver = thread { held.resolveHeld() }
        assertTrue(inResolve.await(5, TimeUnit.SECONDS))

        // Fill past MAX_HELD (1024) to evict tag 1 and credit main.
        for (tag in 2..1026) {
            held.hold(tag, mapOf(HotUpdaterInstanceEnvironment.MAIN_NAME to 2L))
        }
        allowReturn.countDown()
        resolver.join(5_000)

        assertEquals(1, credits.count { it == (HotUpdaterInstanceEnvironment.MAIN_NAME to 1L) })
    }

    @Test
    fun `hotUpdaterModule invalidate before initialize does not leak destroyed runtime`() {
        val context = InstanceTestContext(temporaryFolder.root)
        val widget =
            HotUpdaterInstanceEnvironment.of(
                HotUpdaterOptions(
                    "https://updates.example.com",
                    name = "module-lifecycle-widget",
                    bundleAssetName = "widget.android.bundle",
                ),
            )
        val launchURL = HotUpdaterInstanceRegistry.shared.launchURL(context, widget)
        val manager = HotUpdaterRecoveryManager(context, widget, FakeMainThread())
        manager.startMonitoring(
            bundleId = "b1",
            shouldRollback = true,
            onContentAppeared = {},
            onCrashOfAnotherInstance = {},
            onRecoveryRestartRequested = null,
            launchURL = launchURL,
        )

        val reactContext = TestReactApplicationContext(context, launchURL)
        val module = HotUpdaterModule(reactContext)

        // Teardown occurs before lazy initialize() finishes on another thread.
        module.invalidate()
        module.initialize()

        // No live runtime should remain registered for widget; an unattributed JS error
        // must still infer widget rather than seeing a leaked registered runtime.
        val exception = RuntimeException("boom")
        HotUpdaterRecoveryManager.handleJavaScriptException(exception, null)
        assertTrue(
            "Invalidated HotUpdaterModule must not leak a registered runtime into recovery attribution",
            File(widget.filesRoot(context), "bundle-store/recovery-crash-marker.json").exists(),
        )
    }

    @Test
    fun `recoveryManager consumePendingCrashRecovery synchronizes with recoveryLock`() {
        val context = InstanceTestContext(temporaryFolder.root)
        val widget =
            HotUpdaterInstanceEnvironment.of(
                HotUpdaterOptions("https://updates.example.com", name = "widget", bundleAssetName = "widget.android.bundle"),
            )
        val manager = HotUpdaterRecoveryManager(context, widget, FakeMainThread())
        val markerFile = File(widget.filesRoot(context), "bundle-store/recovery-crash-marker.json")
        markerFile.parentFile?.mkdirs()
        markerFile.writeText("{\"bundleId\":\"old\",\"shouldRollback\":false}\n")

        val lockField = HotUpdaterRecoveryManager::class.java.getDeclaredField("recoveryLock").apply { isAccessible = true }
        val recoveryLock = lockField.get(null)!!

        val lockHeld = CountDownLatch(1)
        val consumedEarly = AtomicBoolean(false)
        val consumerFinished = CountDownLatch(1)
        val consumed = AtomicReference<PendingCrashRecovery?>()

        val writer =
            thread {
                synchronized(recoveryLock) {
                    lockHeld.countDown()
                    // Hold recoveryLock briefly while writer replaces the crash marker.
                    Thread.sleep(150)
                    markerFile.writeText("{\"bundleId\":\"new-rollback\",\"shouldRollback\":true}\n")
                }
            }

        assertTrue(lockHeld.await(5, TimeUnit.SECONDS))
        val consumer =
            thread {
                val result = manager.consumePendingCrashRecovery()
                consumed.set(result)
                if (writer.isAlive) consumedEarly.set(true)
                consumerFinished.countDown()
            }

        assertTrue(consumerFinished.await(5, TimeUnit.SECONDS))
        writer.join(5_000)
        consumer.join(5_000)

        assertFalse("consumePendingCrashRecovery must wait for recoveryLock", consumedEarly.get())
        assertEquals("new-rollback", consumed.get()?.launchedBundleId)
        assertEquals(true, consumed.get()?.shouldRollback)
    }

    @Test
    fun `hotUpdaterImpl updateBundle does not resurrect channel after concurrent resetChannel`() =
        runBlocking {
            val context = InstanceTestContext(temporaryFolder.root)
            val enteredChannelWrite = CountDownLatch(1)
            val allowChannelWrite = CountDownLatch(1)
            val backing = HashMap<String, String>()
            val prefs =
                object : PreferencesService {
                    override fun getItem(key: String): String? = synchronized(backing) { backing[key] }

                    override fun setItem(
                        key: String,
                        value: String?,
                    ) {
                        if (key == "HotUpdaterChannel" && value == "beta") {
                            enteredChannelWrite.countDown()
                            assertTrue(allowChannelWrite.await(5, TimeUnit.SECONDS))
                        }
                        synchronized(backing) {
                            if (value == null) backing.remove(key) else backing[key] = value
                        }
                    }
                }
            val impl =
                HotUpdaterImpl(
                    context = context,
                    bundleStorage = FakeBundleStorageService(bundleId = null),
                    preferences = prefs,
                    environment = HotUpdaterInstanceEnvironment.main,
                    activityStartGate = ActivityStartGate(null, mainThread = FakeMainThread()),
                    isDevelopmentBuild = true,
                )

            val updater =
                launch(Dispatchers.IO) {
                    impl.updateBundle(
                        bundleId = "b1",
                        manifestUrl = "https://example.com/manifest.json",
                        manifestFileHash = "hash",
                        assets = emptyMap(),
                        channel = "beta",
                        progressCallback = {},
                    )
                }

            assertTrue(enteredChannelWrite.await(5, TimeUnit.SECONDS))
            val resetDone = CompletableDeferred<Boolean>()
            val resetter =
                launch(Dispatchers.IO) {
                    resetDone.complete(impl.resetChannel())
                }
            // Wait briefly: if resetChannel can run while updateBundle writes channel, it completes now.
            delay(100)
            allowChannelWrite.countDown()
            updater.join()
            resetter.join()

            assertTrue(resetDone.await())
            assertEquals(impl.getDefaultChannel(), impl.getChannel())
        }

    @Test
    fun `hotUpdaterImpl resetChannel waiting on updateBundle does not block launchPreparationLock`() =
        runBlocking {
            val context = InstanceTestContext(temporaryFolder.root)
            val downloadStarted = CompletableDeferred<Unit>()
            val finishDownload = CompletableDeferred<Unit>()
            val storageMutex = kotlinx.coroutines.sync.Mutex()
            val storage =
                object : BundleStorageService by FakeBundleStorageService(bundleId = "b1", nextLaunchBundleId = "b1") {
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
                    ): UpdateBundleResult {
                        storageMutex.lock()
                        try {
                            downloadStarted.complete(Unit)
                            finishDownload.await()
                            return UpdateBundleResult(BundleDelivery.MANIFEST, patchFallback = false)
                        } finally {
                            storageMutex.unlock()
                        }
                    }

                    override suspend fun resetChannel(): Boolean {
                        storageMutex.lock()
                        storageMutex.unlock()
                        return true
                    }
                }
            val impl =
                HotUpdaterImpl(
                    context = context,
                    bundleStorage = storage,
                    preferences = SimpleInMemoryPreferences(),
                    environment = HotUpdaterInstanceEnvironment.main,
                    activityStartGate = ActivityStartGate(null, mainThread = FakeMainThread()),
                    isDevelopmentBuild = true,
                )

            val updater =
                launch(Dispatchers.IO) {
                    impl.updateBundle(
                        bundleId = "b2",
                        manifestUrl = "https://example.com/manifest.json",
                        manifestFileHash = "hash",
                        assets = emptyMap(),
                        channel = "production",
                        progressCallback = {},
                    )
                }
            downloadStarted.await()

            val resetter = launch(Dispatchers.IO) { impl.resetChannel() }
            delay(100)

            // Startup / update-check must still acquire launchPreparationLock without stalling for the download.
            val checkThreadResult = CompletableDeferred<String?>()
            val reader =
                thread {
                    checkThreadResult.complete(impl.getBundleIdForUpdateCheck())
                }
            try {
                val bundleId = withTimeout(500) { checkThreadResult.await() }
                assertEquals("b1", bundleId)
            } finally {
                finishDownload.complete(Unit)
                reader.join(5_000)
                updater.join()
                resetter.join()
            }
        }

    @Test
    fun `bundleStorage recoverInterruptedPromotions does not race with updateBundle promotion`() =
        runBlocking {
            val rootDir = temporaryFolder.newFolder()
            val bundleId = "01920000-0000-7000-8000-000000000001"
            val oldContent = "old-bundle-content"
            val newContent = "new-bundle-content"
            createCompleteBundle(rootDir, bundleId, oldContent)

            val backupCreated = CountDownLatch(1)
            val allowSwap = CountDownLatch(1)
            val renamer: (File, File) -> Boolean = { source, destination ->
                val ok = source.renameTo(destination)
                if (ok && destination.name == "$bundleId.install-backup") {
                    backupCreated.countDown()
                    assertTrue(allowSwap.await(5, TimeUnit.SECONDS))
                }
                ok
            }
            val service =
                createStorageService(
                    rootDir = rootDir,
                    downloadService = servingDownloadService(bundleId, newContent),
                    directoryRenamer = renamer,
                )
            // First launch so prepareLaunch takes the later-launch branch (calls recoverInterruptedPromotions).
            service.prepareLaunch(null)

            val manifest = manifestJson(bundleId, mapOf("index.android.bundle" to sha256Hex(newContent)))
            val assets =
                mapOf(
                    "index.android.bundle" to
                        ChangedAssetDescriptor(
                            fileHash = sha256Hex(newContent),
                            fileUrl = "https://cdn.example.com/$bundleId/index.android.bundle",
                        ),
                )

            val updateDeferred =
                async(Dispatchers.IO) {
                    service.updateBundle(
                        bundleId = bundleId,
                        manifestUrl = "https://cdn.example.com/$bundleId/manifest.json",
                        manifestFileHash = sha256Hex(manifest),
                        assets = assets,
                        progressCallback = {},
                    )
                }

            assertTrue(backupCreated.await(5, TimeUnit.SECONDS))
            val recoveryAttempt =
                thread {
                    service.prepareLaunch(null)
                }
            // Give prepareLaunch time to attempt recoverInterruptedPromotions while backupDir is live.
            Thread.sleep(100)
            allowSwap.countDown()
            recoveryAttempt.join(5_000)

            val result = updateDeferred.await()
            assertEquals(BundleDelivery.MANIFEST, result.delivery)
            assertEquals(newContent, File(rootDir, "bundle-store/$bundleId/index.android.bundle").readText())
        }

    @Test
    fun `bundleStorage resetChannel does not delete active updateBundle staging tmp directory`() =
        runBlocking {
            val rootDir = temporaryFolder.newFolder()
            val bundleId = "01920000-0000-7000-8000-000000000002"
            val content = "bundle-v2"
            val manifest = manifestJson(bundleId, mapOf("index.android.bundle" to sha256Hex(content)))

            val enteredAssetDownload = CountDownLatch(1)
            val allowAssetDownload = CountDownLatch(1)
            val tmpExistedAfterReset = AtomicBoolean(false)
            val downloadService =
                object : DownloadService {
                    override suspend fun downloadFile(
                        fileUrl: URL,
                        destination: File,
                        fileSizeCallback: ((Long) -> Unit)?,
                        progressCallback: (DownloadProgress) -> Unit,
                    ): DownloadResult {
                        if (fileUrl.path.endsWith("/manifest.json")) {
                            destination.parentFile?.mkdirs()
                            destination.writeText(manifest)
                            return DownloadResult.Success(destination)
                        }
                        enteredAssetDownload.countDown()
                        assertTrue(allowAssetDownload.await(5, TimeUnit.SECONDS))
                        val tmpDir = File(rootDir, "bundle-store/$bundleId.tmp")
                        tmpExistedAfterReset.set(tmpDir.exists())
                        destination.parentFile?.mkdirs()
                        destination.writeText(content)
                        return DownloadResult.Success(destination)
                    }
                }
            val service = createStorageService(rootDir = rootDir, downloadService = downloadService)
            val assets =
                mapOf(
                    "index.android.bundle" to
                        ChangedAssetDescriptor(
                            fileHash = sha256Hex(content),
                            fileUrl = "https://cdn.example.com/$bundleId/index.android.bundle",
                        ),
                )

            val updateDeferred =
                async(Dispatchers.IO) {
                    runCatching {
                        service.updateBundle(
                            bundleId = bundleId,
                            manifestUrl = "https://cdn.example.com/$bundleId/manifest.json",
                            manifestFileHash = sha256Hex(manifest),
                            assets = assets,
                            progressCallback = {},
                        )
                    }
                }

            assertTrue(enteredAssetDownload.await(5, TimeUnit.SECONDS))
            assertTrue(service.resetChannel())
            allowAssetDownload.countDown()
            updateDeferred.await()

            assertTrue("resetChannel must not delete active staging .tmp directory", tmpExistedAfterReset.get())
        }

    @Test
    fun `bundleStorage prepareLaunch applies pendingRecovery after settlePreviousLaunch already ran`() {
        val rootDir = temporaryFolder.newFolder()
        val preferences = SimpleInMemoryPreferences()
        createCompleteBundle(rootDir, "stable-bundle", "stable")
        createCompleteBundle(rootDir, "staging-bundle", "staging")
        writeMetadata(
            rootDir,
            BundleMetadata(
                isolationKey = TEST_ISOLATION_KEY,
                stableBundleId = "stable-bundle",
                stagingBundleId = "staging-bundle",
                verificationPending = true,
            ),
        )
        val service = createStorageService(rootDir = rootDir, preferences = preferences)

        // Update check settles previous launch before React Native starts (no crash marker yet).
        service.settlePreviousLaunch { null }

        // Then launch preparation receives a pending crash recovery for staging-bundle.
        val selection =
            service.prepareLaunch(
                PendingCrashRecovery(launchedBundleId = "staging-bundle", shouldRollback = true),
            )

        assertEquals("stable-bundle", selection.launchedBundleId)
        assertTrue(service.getCrashHistory().contains("staging-bundle"))
    }

    @Test
    fun `bundleStorage getCachedBundleURL does not clear newly committed bundle URL after concurrent updateBundle`() =
        runBlocking {
            val rootDir = temporaryFolder.newFolder()
            val bundleA = "01920000-0000-7000-8000-00000000000a"
            val bundleB = "01920000-0000-7000-8000-00000000000b"
            val bundleADir = createCompleteBundle(rootDir, bundleA, "bundle-a")
            val bundleAPath = File(bundleADir, "index.android.bundle").absolutePath
            writeMetadata(
                rootDir,
                BundleMetadata(
                    isolationKey = TEST_ISOLATION_KEY,
                    stableBundleId = null,
                    stagingBundleId = bundleA,
                    verificationPending = false,
                ),
            )

            val readOldUrl = CountDownLatch(1)
            val updateFinished = CountDownLatch(1)
            val readCount = AtomicInteger(0)
            val backing = HashMap<String, String>().apply { put("HotUpdaterBundleURL", bundleAPath) }
            val prefs =
                object : PreferencesService {
                    override fun getItem(key: String): String? {
                        val value = synchronized(backing) { backing[key] }
                        // Pause on the second read (inside extractBundleIdFromCurrentURL) right before findBundleFile(bundleA).
                        if (key == "HotUpdaterBundleURL" && readCount.incrementAndGet() == 2) {
                            readOldUrl.countDown()
                            assertTrue(updateFinished.await(5, TimeUnit.SECONDS))
                        }
                        return value
                    }

                    override fun setItem(
                        key: String,
                        value: String?,
                    ) {
                        synchronized(backing) {
                            if (value == null) backing.remove(key) else backing[key] = value
                        }
                    }
                }

            val contentB = "bundle-b"
            val manifestB = manifestJson(bundleB, mapOf("index.android.bundle" to sha256Hex(contentB)))
            val service =
                createStorageService(
                    rootDir = rootDir,
                    preferences = prefs,
                    downloadService = servingDownloadService(bundleB, contentB),
                )

            val reader = thread { service.getCachedBundleURL() }
            assertTrue(readOldUrl.await(5, TimeUnit.SECONDS))

            // Commit bundleB and remove bundleA while reader is paused mid-getCachedBundleURL().
            service.updateBundle(
                bundleId = bundleB,
                manifestUrl = "https://cdn.example.com/$bundleB/manifest.json",
                manifestFileHash = sha256Hex(manifestB),
                assets =
                    mapOf(
                        "index.android.bundle" to
                            ChangedAssetDescriptor(
                                fileHash = sha256Hex(contentB),
                                fileUrl = "https://cdn.example.com/$bundleB/index.android.bundle",
                            ),
                    ),
                progressCallback = {},
            )
            // Simulate cleanup removing bundleA (bundleA was previous unverified/old staging).
            bundleADir.deleteRecursively()
            updateFinished.countDown()
            reader.join(5_000)

            val storedUrl = prefs.getItem("HotUpdaterBundleURL")
            assertNotNull("getCachedBundleURL must not clobber bundleB's URL with null", storedUrl)
            assertTrue("Expected bundleB path, got $storedUrl", storedUrl!!.contains(bundleB))
        }

    @Test
    fun `bundleStorage getActiveBundleMetadataSnapshot is not poisoned by concurrent in-place promotion`() =
        runBlocking {
            val rootDir = temporaryFolder.newFolder()
            val bundleId = "01920000-0000-7000-8000-00000000000c"
            val oldContent = "old-content"
            val newContent = "new-content"
            val bundleDir = createCompleteBundle(rootDir, bundleId, oldContent)
            val prefs =
                SimpleInMemoryPreferences(
                    mutableMapOf("HotUpdaterBundleURL" to File(bundleDir, "index.android.bundle").absolutePath),
                )
            writeMetadata(
                rootDir,
                BundleMetadata(
                    isolationKey = TEST_ISOLATION_KEY,
                    stableBundleId = bundleId,
                    stagingBundleId = bundleId,
                    verificationPending = false,
                ),
            )

            val backupCreated = CountDownLatch(1)
            val allowSwap = CountDownLatch(1)
            val renamer: (File, File) -> Boolean = { source, destination ->
                val ok = source.renameTo(destination)
                if (ok && destination.name == "$bundleId.install-backup") {
                    backupCreated.countDown()
                    assertTrue(allowSwap.await(5, TimeUnit.SECONDS))
                }
                ok
            }
            val manifest = manifestJson(bundleId, mapOf("index.android.bundle" to sha256Hex(newContent)))
            val service =
                createStorageService(
                    rootDir = rootDir,
                    preferences = prefs,
                    downloadService = servingDownloadService(bundleId, newContent),
                    directoryRenamer = renamer,
                )

            val updateDeferred =
                async(Dispatchers.IO) {
                    service.updateBundle(
                        bundleId = bundleId,
                        manifestUrl = "https://cdn.example.com/$bundleId/manifest.json",
                        manifestFileHash = sha256Hex(manifest),
                        assets =
                            mapOf(
                                "index.android.bundle" to
                                    ChangedAssetDescriptor(
                                        fileHash = sha256Hex(newContent),
                                        fileUrl = "https://cdn.example.com/$bundleId/index.android.bundle",
                                    ),
                            ),
                        progressCallback = {},
                    )
                }

            assertTrue(backupCreated.await(5, TimeUnit.SECONDS))
            val readerResult = AtomicReference<Map<String, Any?>>()
            val readerDone = CountDownLatch(1)
            val reader =
                thread {
                    readerResult.set(service.getManifest())
                    readerDone.countDown()
                }
            // If getManifest() does not synchronize on releaseStateLock, it finishes immediately
            // while finalBundleDir is transiently moved to .install-backup and sees emptyMap().
            val finishedDuringSwap = readerDone.await(150, TimeUnit.MILLISECONDS)
            allowSwap.countDown()
            updateDeferred.await()
            reader.join(5_000)

            assertFalse("getManifest() must wait for releaseStateLock during bundle promotion", finishedDuringSwap)
            assertEquals(bundleId, service.getBundleId())
            assertFalse("Metadata cache must not be poisoned empty", service.getManifest().isEmpty())
            assertEquals(bundleId, readerResult.get()?.get("bundleId"))
        }

    @Test
    fun `nativeUpdateChecker concurrent updateBundle waiters join single staging attempt`() =
        runBlocking {
            val state = MinimalUpdateCheckState()
            val checkGate = CompletableDeferred<Unit>()
            val checkEntered = CompletableDeferred<Unit>()
            var blockNextCheck = false
            val transport =
                object : UpdateCheckTransport {
                    override suspend fun get(request: UpdateCheckRequest): UpdateCheckResponse {
                        if (blockNextCheck) {
                            blockNextCheck = false
                            checkEntered.complete(Unit)
                            checkGate.await()
                        }
                        return when {
                            request.url.contains("/release-catalogs/") -> {
                                catalogResponse(generation = 1, bundleId = BUNDLE_B, releaseId = RELEASE_B)
                            }

                            request.url.contains("/artifacts/v2/") -> {
                                UpdateCheckResponse(404, "Not Found", emptyMap(), "")
                            }

                            else -> {
                                artifactResponse(BUNDLE_B)
                            }
                        }
                    }
                }
            val checker = NativeUpdateChecker(state, transport)

            val update = checker.checkForUpdate(CHECK_OPTIONS)!!
            state.nextStageError = IOException("transient failure")

            // Hold checker.mutex with an in-flight checkForUpdate so both waiters queue together.
            blockNextCheck = true
            val holdingCheck = async(Dispatchers.IO) { checker.checkForUpdate(CHECK_OPTIONS) }
            checkEntered.await()

            val first = async(Dispatchers.IO) { runCatching { update.updateBundle() } }
            val second = async(Dispatchers.IO) { runCatching { update.updateBundle() } }
            delay(100)
            checkGate.complete(Unit)

            holdingCheck.await()
            val r1 = first.await()
            val r2 = second.await()

            assertTrue("Expected IOException, got ${r1.exceptionOrNull()}", r1.exceptionOrNull() is IOException)
            assertTrue("Expected IOException, got ${r2.exceptionOrNull()}", r2.exceptionOrNull() is IOException)
            assertEquals("Concurrent waiters must join a single staging attempt", 1, state.stageCount.get())
        }

    @Test
    fun `nativeUpdateChecker cancelled stagingScope does not deadlock mutex`() =
        runBlocking {
            val state = MinimalUpdateCheckState()
            val transport =
                object : UpdateCheckTransport {
                    override suspend fun get(request: UpdateCheckRequest): UpdateCheckResponse =
                        when {
                            request.url.contains("/release-catalogs/") -> {
                                catalogResponse(generation = 1, bundleId = BUNDLE_B, releaseId = RELEASE_B)
                            }

                            request.url.contains("/artifacts/v2/") -> {
                                UpdateCheckResponse(404, "Not Found", emptyMap(), "")
                            }

                            else -> {
                                artifactResponse(BUNDLE_B)
                            }
                        }
                }
            val cancelledScope = CoroutineScope(SupervisorJob().apply { cancel() } + Dispatchers.IO)
            val checker = NativeUpdateChecker(state, transport, stagingScope = cancelledScope)

            val update = checker.checkForUpdate(CHECK_OPTIONS)!!
            runCatching { update.updateBundle() }

            // Subsequent checkForUpdate must NOT deadlock on checker.mutex.
            val next = withTimeout(1_000) { checker.checkForUpdate(CHECK_OPTIONS) }
            assertNotNull(next)
        }

    @Test
    fun `nativeUpdateChecker leaveSwitchedChannel error uses request cohort instead of racy requestCohort`() =
        runBlocking {
            val state =
                MinimalUpdateCheckState().apply {
                    channelName = "pr-2"
                    cohortValue = "alpha"
                    launchedBundleId = BUNDLE_A
                }
            val resetEntered = CompletableDeferred<Unit>()
            val allowResetFailure = CompletableDeferred<Unit>()
            state.onResetChannel = {
                resetEntered.complete(Unit)
                allowResetFailure.await()
                throw IOException("reset boom")
            }
            val pr2ChannelKey = ReleaseCatalogs.encodeChannelKey("pr-2")
            val transport =
                object : UpdateCheckTransport {
                    override suspend fun get(request: UpdateCheckRequest): UpdateCheckResponse =
                        when {
                            request.url.contains("/release-catalogs/") && request.url.contains(pr2ChannelKey) -> {
                                emptyCatalogResponse(channel = "pr-2", generation = 2)
                            }

                            request.url.contains("/release-catalogs/") -> {
                                emptyCatalogResponse(channel = "production", generation = 3)
                            }

                            else -> {
                                artifactResponse(BUNDLE_B)
                            }
                        }
                }
            val checker = NativeUpdateChecker(state, transport)

            val leaveUpdate = checker.checkForUpdate(CHECK_OPTIONS)!!
            assertEquals("USE_BUILTIN", leaveUpdate.transitionKind)

            // Run another check under a different cohort before leaveSwitchedChannel fails.
            state.cohortValue = "beta"
            state.channelName = "production"
            checker.checkForUpdate(CHECK_OPTIONS)
            // Restore channel to pr-2 so leaveSwitchedChannel calls resetChannelIfSelectionCurrent and fails.
            state.channelName = "pr-2"
            state.acceptLastGuardAgain()

            val leaving = async(Dispatchers.IO) { runCatching { leaveUpdate.updateBundle() } }
            resetEntered.await()
            allowResetFailure.complete(Unit)
            assertTrue(leaving.await().isFailure)

            val raw = state.getStorageItem(NativeUpdateEventQueue.STORAGE_KEY)
            assertNotNull(raw)
            val entries = JSONArray(raw!!)
            var errorBuild: String? = null
            for (i in 0 until entries.length()) {
                val entry = entries.getJSONObject(i)
                if (entry.optString("name") == "onUpdateError") {
                    errorBuild = entry.optString("build")
                }
            }
            assertEquals("1.2.0|$MIN_BUNDLE_ID|alpha", errorBuild)
        }

    @Test
    fun `progressFanout concurrent reports deliver monotonically increasing progress`() {
        val fanout = ProgressFanout()
        val firstEntered = CountDownLatch(1)
        val allowFirst = CountDownLatch(1)
        val observed = CopyOnWriteArrayList<Double>()

        fanout.add { value ->
            if (value == 0.2) {
                firstEntered.countDown()
                assertTrue(allowFirst.await(5, TimeUnit.SECONDS))
            }
            observed.add(value)
        }

        val t1 = thread { fanout.report(0.2) }
        assertTrue(firstEntered.await(5, TimeUnit.SECONDS))
        val t2 = thread { fanout.report(0.8) }
        // Give t2 a chance to overtake t1 if delivery isn't serialized.
        Thread.sleep(100)
        allowFirst.countDown()
        t1.join(5_000)
        t2.join(5_000)

        assertEquals(listOf(0.2, 0.8), observed.toList())
    }

    @Test
    fun `keyValueStorage multiple instances for same file do not lose concurrent writes`() {
        val file = File(temporaryFolder.newFolder(), "hot-updater/storage.json")
        val s1 = KeyValueStorageService(file)
        val s2 = KeyValueStorageService(file)

        // Prime both caches.
        assertNull(s1.getItem("seed"))
        assertNull(s2.getItem("seed"))

        val pool = Executors.newFixedThreadPool(4)
        try {
            val futures =
                (0 until 4).map { worker ->
                    pool.submit {
                        val target = if (worker % 2 == 0) s1 else s2
                        repeat(25) { i ->
                            target.setItem("worker-$worker-$i", "$worker:$i")
                        }
                    }
                }
            futures.forEach { it.get(10, TimeUnit.SECONDS) }
        } finally {
            pool.shutdownNow()
        }

        val reloaded = KeyValueStorageService(file)
        for (worker in 0 until 4) {
            for (i in 0 until 25) {
                assertEquals("$worker:$i", reloaded.getItem("worker-$worker-$i"))
            }
        }
    }

    @Test
    fun `versionedPreferences deleteStalePreferences preserves active xml backup file`() {
        val dir = temporaryFolder.newFolder("shared_prefs")
        val activeXml = File(dir, "HotUpdaterPrefs_k1.xml").apply { writeText("<map/>") }
        val activeBak = File(dir, "HotUpdaterPrefs_k1.xml.bak").apply { writeText("<map/>") }
        val staleXml = File(dir, "HotUpdaterPrefs_old.xml").apply { writeText("<map/>") }
        val staleBak = File(dir, "HotUpdaterPrefs_old.xml.bak").apply { writeText("<map/>") }

        VersionedPreferencesService.deleteStalePreferences(dir, "HotUpdaterPrefs_", "HotUpdaterPrefs_k1")

        assertTrue(activeXml.exists())
        assertTrue("Active .xml.bak must not be deleted during concurrent apply()", activeBak.exists())
        assertFalse(staleXml.exists())
        assertFalse(staleBak.exists())
    }

    // --- Helpers ---

    private class RecordingApplication : Application() {
        private val callbacks = mutableListOf<ActivityLifecycleCallbacks>()

        override fun registerActivityLifecycleCallbacks(callback: ActivityLifecycleCallbacks) {
            callbacks += callback
        }

        fun startActivity(activity: Activity) {
            callbacks.toList().forEach { it.onActivityStarted(activity) }
        }
    }

    private class TestReactApplicationContext(
        private val baseContext: Context,
        private val bundleSourceURL: String?,
    ) : ReactApplicationContext(baseContext) {
        override fun getApplicationContext(): Context = baseContext

        override fun getSharedPreferences(
            name: String,
            mode: Int,
        ) = baseContext.getSharedPreferences(name, mode)

        override fun getFilesDir(): File = baseContext.filesDir

        override fun getNoBackupFilesDir(): File = baseContext.noBackupFilesDir

        override fun isBridgeless(): Boolean = true

        override fun getFabricUIManager(): UIManager? = null

        override fun getSourceURL(): String? = bundleSourceURL

        override fun <T : JavaScriptModule> getJSModule(jsInterface: Class<T>): T = throw UnsupportedOperationException()

        override fun <T : NativeModule> hasNativeModule(nativeModuleInterface: Class<T>): Boolean = false

        override fun getNativeModules(): Collection<NativeModule> = emptyList()

        override fun <T : NativeModule> getNativeModule(nativeModuleInterface: Class<T>): T? = null

        override fun getNativeModule(moduleName: String): NativeModule? = null

        @Suppress("DEPRECATION")
        override fun getCatalystInstance(): CatalystInstance = throw UnsupportedOperationException()

        @Suppress("DEPRECATION")
        override fun hasActiveCatalystInstance(): Boolean = false

        override fun hasActiveReactInstance(): Boolean = true

        @Suppress("DEPRECATION")
        override fun hasCatalystInstance(): Boolean = false

        override fun hasReactInstance(): Boolean = true

        override fun destroy() = Unit

        override fun handleException(e: Exception) = Unit

        override fun getJavaScriptContextHolder(): JavaScriptContextHolder? = null

        override fun getJSCallInvokerHolder(): CallInvokerHolder? = null

        override fun registerSegment(
            segmentId: Int,
            path: String,
            callback: Callback,
        ) = Unit
    }

    private class SimpleInMemoryPreferences(
        private val values: MutableMap<String, String> = mutableMapOf(),
    ) : PreferencesService {
        override fun getItem(key: String): String? = synchronized(values) { values[key] }

        override fun setItem(
            key: String,
            value: String?,
        ) {
            synchronized(values) {
                if (value == null) values.remove(key) else values[key] = value
            }
        }
    }

    private class LocalTestFileSystem(
        private val rootDir: File,
    ) : FileSystemService {
        override fun fileExists(path: String): Boolean = File(path).exists()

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

        override fun createDirectory(path: String): Boolean = File(path).let { it.exists() || it.mkdirs() }

        override fun getInternalFilesDir(): File = rootDir

        override fun contentsOfDirectory(path: String): List<String> = File(path).list()?.toList() ?: emptyList()
    }

    private fun createStorageService(
        rootDir: File,
        preferences: PreferencesService = SimpleInMemoryPreferences(),
        downloadService: DownloadService =
            object : DownloadService {
                override suspend fun downloadFile(
                    fileUrl: URL,
                    destination: File,
                    fileSizeCallback: ((Long) -> Unit)?,
                    progressCallback: (DownloadProgress) -> Unit,
                ): DownloadResult = DownloadResult.Error(IllegalStateException("Unexpected download: $fileUrl"))
            },
        directoryRenamer: (File, File) -> Boolean = { source, destination -> source.renameTo(destination) },
    ): BundleFileStorageService =
        BundleFileStorageService(
            context = ContextWrapper(null),
            fileSystem = LocalTestFileSystem(rootDir),
            downloadService = downloadService,
            preferences = preferences,
            isolationKey = TEST_ISOLATION_KEY,
            defaultChannelProvider = { "production" },
            fingerprintHashProvider = { null },
            minBundleIdProvider = { MIN_BUNDLE_ID },
            publicKeyProvider = { null },
            fallbackBundleURL = "assets://index.android.bundle",
            artifactEntry = reactNativeArtifactEntry,
            directoryRenamer = directoryRenamer,
        )

    private fun servingDownloadService(
        bundleId: String,
        content: String,
    ): DownloadService {
        val manifest = manifestJson(bundleId, mapOf("index.android.bundle" to sha256Hex(content)))
        return object : DownloadService {
            override suspend fun downloadFile(
                fileUrl: URL,
                destination: File,
                fileSizeCallback: ((Long) -> Unit)?,
                progressCallback: (DownloadProgress) -> Unit,
            ): DownloadResult {
                destination.parentFile?.mkdirs()
                if (fileUrl.path.endsWith("/manifest.json")) {
                    destination.writeText(manifest)
                } else {
                    destination.writeText(content)
                }
                return DownloadResult.Success(destination)
            }
        }
    }

    private fun createCompleteBundle(
        rootDir: File,
        bundleId: String,
        content: String,
    ): File {
        val dir = File(rootDir, "bundle-store/$bundleId").apply { mkdirs() }
        File(dir, "index.android.bundle").writeText(content)
        File(dir, "manifest.json").writeText(
            manifestJson(bundleId, mapOf("index.android.bundle" to sha256Hex(content))),
        )
        return dir
    }

    private fun writeMetadata(
        rootDir: File,
        metadata: BundleMetadata,
    ) {
        val storeDir = File(rootDir, "bundle-store").apply { mkdirs() }
        assertTrue(metadata.saveToFile(File(storeDir, "metadata.json")))
    }

    private fun manifestJson(
        bundleId: String,
        assets: Map<String, String>,
    ): String {
        val assetObj = JSONObject()
        assets.forEach { (path, hash) ->
            assetObj.put(path, JSONObject().put("fileHash", hash))
        }
        return JSONObject()
            .put("bundleId", bundleId)
            .put("assets", assetObj)
            .toString()
    }

    private fun sha256Hex(content: String): String =
        MessageDigest
            .getInstance("SHA-256")
            .digest(content.toByteArray(Charsets.UTF_8))
            .joinToString("") { "%02x".format(it) }

    private class MinimalUpdateCheckState : QueuedUpdateCheckState {
        var launchedBundleId: String? = null
        var defaultChannelName = "production"
        var channelName = "production"
        var cohortValue = "500"
        var nextStageError: Exception? = null
        var onResetChannel: (suspend () -> Boolean)? = null
        val stageCount = AtomicInteger()
        private val accepted = mutableListOf<ReleaseSelectionGuard>()
        private val cache = mutableMapOf<String, String>()
        private val storage = mutableMapOf<String, String>()
        private var lastPr2Guard: ReleaseSelectionGuard? = null

        fun acceptLastGuardAgain() {
            synchronized(accepted) { lastPr2Guard?.let { accepted.add(it) } }
        }

        override fun getAppVersion(): String = "1.2.0"

        override fun isOffline(): Boolean = false

        override fun getBundleId(): String? = launchedBundleId

        override fun getMinBundleId(): String = MIN_BUNDLE_ID

        override fun getDefaultChannel(): String = defaultChannelName

        override fun getChannel(): String = channelName

        override fun getCohort(): String = cohortValue

        override fun getFingerprintHash(): String? = null

        override fun getCrashHistory(): List<String> = emptyList()

        override fun getActiveUpdateState(): ActiveSelections = ActiveSelections(null, null)

        override fun acceptReleaseCatalog(guard: ReleaseSelectionGuard): Boolean {
            synchronized(accepted) {
                accepted.add(guard)
                if (guard.channel == "pr-2") lastPr2Guard = guard
            }
            return true
        }

        override fun isReleaseSelectionCurrent(guard: ReleaseSelectionGuard): Boolean =
            synchronized(accepted) { accepted.lastOrNull() == guard }

        override suspend fun commitReleaseSelection(selection: PersistedSelection): Boolean = true

        override suspend fun resetChannelIfSelectionCurrent(guard: ReleaseSelectionGuard): Boolean {
            onResetChannel?.let { return it() }
            if (!isReleaseSelectionCurrent(guard)) return false
            channelName = defaultChannelName
            return true
        }

        override suspend fun updateBundle(
            request: StageBundleRequest,
            onProgress: (Double) -> Unit,
        ): UpdateBundleResult {
            stageCount.incrementAndGet()
            nextStageError?.let {
                nextStageError = null
                throw it
            }
            return UpdateBundleResult(BundleDelivery.MANIFEST, patchFallback = false)
        }

        override fun getReleaseCatalogCache(partition: String): String? = synchronized(cache) { cache[partition] }

        override fun setReleaseCatalogCache(
            partition: String,
            payload: String,
        ): Boolean {
            synchronized(cache) { cache[partition] = payload }
            return true
        }

        override fun removeReleaseCatalogCache(partition: String): Boolean {
            synchronized(cache) { cache.remove(partition) }
            return true
        }

        override fun getStorageItem(key: String): String? = synchronized(storage) { storage[key] }

        override fun setStorageItem(
            key: String,
            value: String?,
        ) {
            synchronized(storage) {
                if (value == null) storage.remove(key) else storage[key] = value
            }
        }
    }

    private fun catalogResponse(
        generation: Long,
        bundleId: String,
        releaseId: String,
    ): UpdateCheckResponse {
        val channelKey = ReleaseCatalogs.encodeChannelKey("production")
        val release =
            JSONObject()
                .put("releaseId", releaseId)
                .put("kind", "BUNDLE")
                .put("bundleId", bundleId)
                .put("rolloutCohortCount", 1000)
                .put("targetCohorts", JSONArray())
                .put("shouldForceUpdate", false)
                .put("message", JSONObject.NULL)
        val body =
            JSONObject()
                .put("schemaVersion", 1)
                .put("catalogId", "catalog-1")
                .put("scopeKey", "v1:app-version:android:$channelKey")
                .put("generation", generation)
                .put("catalogHash", "sha256:" + "a".repeat(64))
                .put("fallbackPolicy", "BUILTIN_IF_ACTIVE_INELIGIBLE")
                .put("releases", JSONArray().put(release))
                .put("rollbackReleases", JSONArray().put(release))
                .toString()
        return UpdateCheckResponse(200, "OK", emptyMap(), body)
    }

    private fun emptyCatalogResponse(
        channel: String,
        generation: Long,
    ): UpdateCheckResponse {
        val channelKey = ReleaseCatalogs.encodeChannelKey(channel)
        val body =
            JSONObject()
                .put("schemaVersion", 1)
                .put("catalogId", "catalog-$channel")
                .put("scopeKey", "v1:app-version:android:$channelKey")
                .put("generation", generation)
                .put("catalogHash", "sha256:" + "b".repeat(64))
                .put("fallbackPolicy", "BUILTIN_IF_ACTIVE_INELIGIBLE")
                .put("releases", JSONArray())
                .put("rollbackReleases", JSONArray())
                .toString()
        return UpdateCheckResponse(200, "OK", emptyMap(), body)
    }

    private fun artifactResponse(bundleId: String): UpdateCheckResponse {
        val body =
            JSONObject()
                .put("artifactProtocolVersion", 1)
                .put("manifestUrl", "https://cdn.example.com/$bundleId/manifest.json")
                .put("manifestFileHash", "sig:manifest")
                .put("archiveUrl", "https://cdn.example.com/$bundleId/bundle.tar.br")
                .put(
                    "assets",
                    JSONObject().put(
                        "index.android.bundle",
                        JSONObject()
                            .put("fileHash", "hash-bundle")
                            .put(
                                "file",
                                JSONObject()
                                    .put("url", "https://cdn.example.com/$bundleId/index.android.bundle")
                                    .put("compression", "br"),
                            ),
                    ),
                ).toString()
        return UpdateCheckResponse(200, "OK", emptyMap(), body)
    }

    companion object {
        private const val TEST_ISOLATION_KEY = "test-isolation-key"
        private const val MIN_BUNDLE_ID = "01900000-0000-7000-8000-000000000000"
        private const val BUNDLE_A = "01910000-0000-7000-8000-00000000000a"
        private const val BUNDLE_B = "01920000-0000-7000-8000-00000000000b"
        private const val RELEASE_B = "01920000-0000-7000-8000-0000000000b1"
        private val CHECK_OPTIONS =
            NativeCheckRequest(
                baseURL = "https://updates.example.com/api",
                updateStrategy = HotUpdaterUpdateStrategy.APP_VERSION,
            )
    }
}
