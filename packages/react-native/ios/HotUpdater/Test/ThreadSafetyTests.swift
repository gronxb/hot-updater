#if canImport(Testing)
import Foundation
import Testing

@testable import HotUpdaterCore

struct ThreadSafetyTests {
    // MARK: - 1. HotUpdaterRecoveryCoordinator.releaseHeldContent AB-BA deadlock

    @Test
    func releaseHeldContentDoesNotDeadlockWithConcurrentRegister() throws {
        let root = try makeTempDir()
        defer { try? FileManager.default.removeItem(at: root) }
        let storage = makeStorage(root: root, preferences: ThreadSafeMemoryPreferences())
        let coordinator = HotUpdaterRecoveryCoordinator(sink: NoopCrashSlotSink())
        let widget = "widget"
        _ = coordinator.register(
            name: HotUpdaterInstanceEnvironment.mainName,
            markerURL: root.appendingPathComponent("main.json"),
            storage: storage
        )
        _ = coordinator.register(
            name: widget,
            markerURL: root.appendingPathComponent("widget.json"),
            storage: storage
        )
        _ = coordinator.startMonitoring(name: HotUpdaterInstanceEnvironment.mainName, bundleId: "m1", shouldRollback: true)
        _ = coordinator.startMonitoring(name: widget, bundleId: "w1", shouldRollback: true)

        let view = NSObject()
        _ = coordinator.holdUnclaimedContent(view)

        let bridgeLock = NSLock()
        let bridgeLocked = DispatchSemaphore(value: 0)
        let inOwnerCallback = DispatchSemaphore(value: 0)
        let doneA = DispatchSemaphore(value: 0)
        let doneB = DispatchSemaphore(value: 0)

        DispatchQueue.global(qos: .userInitiated).async {
            bridgeLock.lock()
            bridgeLocked.signal()
            inOwnerCallback.wait()
            // Simulates HotUpdaterNativeUpdateBridge.impl(for:) holding bridgeLock while registering.
            _ = coordinator.register(
                name: "second",
                markerURL: root.appendingPathComponent("second.json"),
                storage: storage
            )
            bridgeLock.unlock()
            doneA.signal()
        }

        DispatchQueue.global(qos: .userInitiated).async {
            bridgeLocked.wait()
            _ = coordinator.releaseHeldContent(owner: { _ in
                inOwnerCallback.signal()
                // Simulates HotUpdaterImplForRootObject acquiring bridgeLock inside owner callback.
                bridgeLock.lock()
                defer { bridgeLock.unlock() }
                return widget
            })
            doneB.signal()
        }

        let finishedA = doneA.wait(timeout: .now() + 2) == .success
        let finishedB = doneB.wait(timeout: .now() + 2) == .success
        #expect(finishedA && finishedB, "releaseHeldContent deadlocked with concurrent coordinator.register")
    }

    // MARK: - 2. HotUpdaterRecoveryCoordinator.chargeLoadFailure lock-gap claim leak

    @Test
    func chargeLoadFailureSetsAwaitingFatalAtomicallyBeforeFollowUpFatal() throws {
        let root = try makeTempDir()
        defer { try? FileManager.default.removeItem(at: root) }
        let storage = makeStorage(root: root, preferences: ThreadSafeMemoryPreferences())
        let coordinator = HotUpdaterRecoveryCoordinator(sink: NoopCrashSlotSink())
        let widget = "widget"
        _ = coordinator.register(
            name: widget,
            markerURL: root.appendingPathComponent("widget-load-fail.json"),
            storage: storage
        )
        _ = coordinator.startMonitoring(name: widget, bundleId: "b1", shouldRollback: true)

        var fired = false
        coordinator.onRollbackCharged = { (_: String) in
            guard !fired else { return }
            fired = true
            // Follow-up RCTFatal arrives immediately after chargeFatal drops coordinator.lock.
            if let claim = coordinator.chargeFatal(owner: widget) {
                coordinator.clearAttribution(claim: claim)
            }
        }

        coordinator.chargeLoadFailure(owner: widget)

        #expect(
            coordinator.activeClaimCount == 0,
            "chargeLoadFailure leaked a claim across the lock gap before awaitingFatalSince was set"
        )
    }

    @Test
    func runtimeResolvedReturnsResolvedGenerationAtomically() throws {
        let root = try makeTempDir()
        defer { try? FileManager.default.removeItem(at: root) }
        let storage = makeStorage(root: root, preferences: ThreadSafeMemoryPreferences())
        let coordinator = HotUpdaterRecoveryCoordinator(sink: NoopCrashSlotSink())
        let widget = "widget"
        let url1 = URL(fileURLWithPath: "/tmp/bundle-1/index.ios.bundle")
        let url2 = URL(fileURLWithPath: "/tmp/bundle-2/index.ios.bundle")
        _ = coordinator.register(
            name: widget,
            markerURL: root.appendingPathComponent("widget-gen.json"),
            storage: storage
        )
        let gen1 = coordinator.startMonitoring(name: widget, bundleId: "b1", shouldRollback: true, launchURL: url1)
        let resolvedGen = coordinator.resolveRuntimeGeneration(name: widget, runtimeBundleURL: url1)
        let gen2 = coordinator.startMonitoring(name: widget, bundleId: "b2", shouldRollback: true, launchURL: url2)

        #expect(resolvedGen == gen1)
        #expect(gen2 != gen1)
        #expect(coordinator.resolveRuntimeGeneration(name: widget, runtimeBundleURL: url1) == nil)
    }

    // MARK: - 3. JavaScriptBackgroundTasks early expiration token leak

    @Test
    func javaScriptBackgroundTasksDoesNotLeakTokenWhenExpirationFiresBeforeBeginReturns() {
        final class EarlyExpiringExecution: BackgroundExecution {
            weak var weakToken: BackgroundExecutionToken?
            var endCalls = 0
            func begin(name: String, expiration: @escaping () -> Void) -> BackgroundExecutionToken {
                // System expiration fires before begin() returns and inserts the token.
                expiration()
                let token = BackgroundExecutionToken { [weak self] in self?.endCalls += 1 }
                weakToken = token
                return token
            }
        }

        let execution = EarlyExpiringExecution()
        let tasks = JavaScriptBackgroundTasks(execution: execution)

        let id = tasks.begin()
        #expect(execution.weakToken == nil, "Expired token must not be retained in tokens dictionary")

        let endsBefore = execution.endCalls
        tasks.end(id)
        #expect(execution.endCalls == endsBefore, "end() must not invoke an already-expired token")
    }

    // MARK: - 4. URLSessionDownloadService callback vs cancelInProcessTransfers AB-BA deadlock

    @Test
    func urlSessionDownloadServiceReleasesStateLockBeforeInvokingDelegateCallbacks() {
        let service = URLSessionDownloadService(
            backgroundSessionIdentifier: "com.hotupdater.test.deadlock.\(UUID().uuidString)"
        )
        let dest = FileManager.default.temporaryDirectory
            .appendingPathComponent("dl-\(UUID().uuidString).bin").path
        let callerLock = NSLock()
        let callerLocked = DispatchSemaphore(value: 0)
        let enteredProgress = DispatchSemaphore(value: 0)
        let doneA = DispatchSemaphore(value: 0)
        let doneB = DispatchSemaphore(value: 0)

        let task = service.downloadFile(
            from: URL(string: "http://127.0.0.1:1/never")!,
            to: dest,
            fileSizeHandler: nil,
            progressHandler: { _ in
                enteredProgress.signal()
                callerLock.lock()
                callerLock.unlock()
            },
            completion: { _ in }
        )
        guard let task else {
            Issue.record("Expected download task")
            return
        }

        DispatchQueue.global(qos: .userInitiated).async {
            callerLock.lock()
            callerLocked.signal()
            enteredProgress.wait()
            service.cancelInProcessTransfers()
            callerLock.unlock()
            doneA.signal()
        }

        DispatchQueue.global(qos: .userInitiated).async {
            callerLocked.wait()
            service.urlSession(
                URLSession.shared,
                downloadTask: task,
                didWriteData: 16,
                totalBytesWritten: 16,
                totalBytesExpectedToWrite: 100
            )
            doneB.signal()
        }

        let finishedA = doneA.wait(timeout: .now() + 2) == .success
        let finishedB = doneB.wait(timeout: .now() + 2) == .success
        task.cancel()
        #expect(finishedA && finishedB, "URLSessionDownloadService deadlocked holding stateLock across progressHandler")
    }

    // MARK: - 5. BundleFileStorageService.prepareLaunch applies pendingRecovery after settlePreviousLaunch

    @Test
    func prepareLaunchAppliesPendingRecoveryAfterSettlePreviousLaunchRan() throws {
        let root = try makeTempDir()
        defer { try? FileManager.default.removeItem(at: root) }

        let prefs = ThreadSafeMemoryPreferences()
        _ = try createCompleteBundle(in: root, bundleId: "stable-bundle", content: "stable")
        _ = try createCompleteBundle(in: root, bundleId: "staging-bundle", content: "staging")
        try writeMetadata(
            in: root,
            BundleMetadata(
                isolationKey: "iso-test",
                stableBundleId: "stable-bundle",
                stagingBundleId: "staging-bundle",
                verificationPending: true
            )
        )
        let storage = makeStorage(root: root, preferences: prefs)

        // Update check settles previous launch before React Native starts (no crash marker yet).
        storage.settlePreviousLaunch { nil }

        // Then prepareLaunch receives a pending crash recovery for staging-bundle.
        let selection = storage.prepareLaunch(
            bundle: .main,
            pendingRecovery: PendingCrashRecovery(launchedBundleId: "staging-bundle", shouldRollback: true),
            embedded: nil
        )

        #expect(selection.launchedBundleId == "stable-bundle")
        #expect(storage.getCrashHistory().contains("staging-bundle"))
    }

    @Test
    func concurrentPrepareLaunchIsThreadSafe() throws {
        let root = try makeTempDir()
        defer { try? FileManager.default.removeItem(at: root) }

        let prefs = ThreadSafeMemoryPreferences()
        let storage = makeStorage(root: root, preferences: prefs)

        DispatchQueue.concurrentPerform(iterations: 16) { _ in
            _ = storage.prepareLaunch(bundle: .main, pendingRecovery: nil, embedded: nil)
        }
    }

    // MARK: - 6. BundleFileStorageService.getActiveBundleMetadataSnapshot cache poisoning

    @Test
    func getActiveBundleMetadataSnapshotIsNotPoisonedDuringConcurrentPromotion() throws {
        let root = try makeTempDir()
        defer { try? FileManager.default.removeItem(at: root) }

        let bundleId = "01920000-0000-7000-8000-0000000000c1"
        _ = try createCompleteBundle(in: root, bundleId: bundleId, content: "old-content")
        let prefs = ThreadSafeMemoryPreferences()
        let bundleFilePath = root
            .appendingPathComponent("bundle-store")
            .appendingPathComponent(bundleId)
            .appendingPathComponent("index.ios.bundle").path
        try prefs.setItem(bundleFilePath, forKey: "HotUpdaterBundleURL")
        try writeMetadata(
            in: root,
            BundleMetadata(
                isolationKey: "iso-test",
                stableBundleId: bundleId,
                stagingBundleId: bundleId,
                verificationPending: false
            )
        )

        let backupMoved = DispatchSemaphore(value: 0)
        let allowFinishPromotion = DispatchSemaphore(value: 0)
        let proxyFS = InterceptingFileSystem(root: root)
        proxyFS.onMoveItem = { src, dst in
            try FileManager.default.moveItem(atPath: src, toPath: dst)
            if dst.hasSuffix(".install-backup") {
                backupMoved.signal()
                allowFinishPromotion.wait()
            }
        }

        let newContent = Data("new-content".utf8)
        let newHash = sha256Hex(newContent)
        let manifestData = try makeManifest(bundleId: bundleId, assetHash: newHash)
        let manifestURL = URL(string: "https://cdn.example.com/\(bundleId)/manifest.json")!
        let assetURL = URL(string: "https://cdn.example.com/\(bundleId)/index.ios.bundle")!
        let downloads = FixedDownloadService(files: [manifestURL: manifestData, assetURL: newContent])

        let storage = makeStorage(root: root, preferences: prefs, fileSystem: proxyFS, downloadService: downloads)
        let updateDone = DispatchSemaphore(value: 0)
        DispatchQueue.global(qos: .userInitiated).async {
            storage.updateBundle(
                bundleId: bundleId,
                manifestUrl: manifestURL,
                manifestFileHash: sha256Hex(manifestData),
                archiveUrl: nil,
                assets: ["index.ios.bundle": ChangedAssetDescriptor(fileUrl: assetURL, fileHash: newHash)],
                fileResolver: nil,
                selection: nil,
                nativeCompatibilityKey: nil,
                progressHandler: { _ in },
                completion: { _ in updateDone.signal() }
            )
        }

        #expect(backupMoved.wait(timeout: .now() + 5) == .success)

        let readerDone = DispatchSemaphore(value: 0)
        let manifestLock = NSLock()
        var readerManifest: [String: Any] = [:]
        DispatchQueue.global(qos: .userInitiated).async {
            let m = storage.getManifest()
            manifestLock.lock()
            readerManifest = m
            manifestLock.unlock()
            readerDone.signal()
        }

        let finishedDuringSwap = readerDone.wait(timeout: .now() + 0.15) == .success
        allowFinishPromotion.signal()
        #expect(updateDone.wait(timeout: .now() + 5) == .success)
        if !finishedDuringSwap {
            #expect(readerDone.wait(timeout: .now() + 5) == .success)
        }

        #expect(!finishedDuringSwap, "getManifest() must synchronize on releaseStateLock during bundle promotion")
        #expect(storage.getBundleId() == bundleId)
        #expect(!storage.getManifest().isEmpty)
        manifestLock.lock()
        let observedBundleId = readerManifest["bundleId"] as? String
        manifestLock.unlock()
        #expect(observedBundleId == bundleId)
    }

    // MARK: - 7. BundleFileStorageService.resetChannel vs concurrent deletion & active .tmp

    @Test
    func resetChannelToleratesConcurrentlyDeletedBundleAndPreservesActiveStagingTmp() throws {
        let root = try makeTempDir()
        defer { try? FileManager.default.removeItem(at: root) }

        let oldDir = try createCompleteBundle(in: root, bundleId: "old-bundle", content: "old")
        let activeTmp = root.appendingPathComponent("bundle-store/new-bundle.tmp")
        try FileManager.default.createDirectory(at: activeTmp, withIntermediateDirectories: true)
        try Data("partial".utf8).write(to: activeTmp.appendingPathComponent("index.ios.bundle"))

        let proxyFS = InterceptingFileSystem(root: root)
        proxyFS.onFileExists = { path in
            let existed = FileManager.default.fileExists(atPath: path)
            // Simulate concurrent cleanupOldBundles removing old-bundle right between fileExists and removeItem.
            if existed && path == oldDir.path {
                try? FileManager.default.removeItem(atPath: path)
            }
            return existed
        }

        let storage = makeStorage(root: root, preferences: ThreadSafeMemoryPreferences(), fileSystem: proxyFS)
        let resetResult = storage.resetChannel()
        if case .failure(let error) = resetResult {
            Issue.record("resetChannel must not fail when an entry was concurrently removed: \(error)")
        }
        #expect(
            FileManager.default.fileExists(atPath: activeTmp.path),
            "resetChannel must not delete an in-progress .tmp staging directory"
        )
    }

    // MARK: - 8. VersionedPreferencesService concurrent configure + getItem/setItem

    @Test
    func versionedPreferencesServiceConcurrentConfigureAndAccessIsThreadSafe() {
        let suiteName = "com.hotupdater.test.prefs.\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: suiteName)!
        defer { defaults.removePersistentDomain(forName: suiteName) }

        let prefs = VersionedPreferencesService(userDefaults: defaults)
        prefs.configure(isolationKey: "hotupdater_initial_isolation_key_")

        DispatchQueue.concurrentPerform(iterations: 8) { worker in
            for i in 0..<200 {
                if worker % 2 == 0 {
                    prefs.configure(isolationKey: "hotupdater_long_isolation_key_\(worker)_\(i)_")
                } else {
                    try? prefs.setItem("val-\(i)", forKey: "k")
                    _ = try? prefs.getItem(forKey: "k")
                }
            }
        }
    }

    // MARK: - 9. RuntimeConfiguration / HotUpdaterInstanceEnvironment.mainValues torn read

    @Test
    func mainValuesReadsRuntimeConfigurationAtomicallyWithoutTornSnapshot() {
        let config = RuntimeConfiguration(
            bundle: .main,
            overrides: .init(fingerprintHash: nil, publicKey: nil, channel: "alpha", isolationKey: nil)
        )
        config.lock.lock()
        config.storedBuildFingerprintHash = "fp-alpha"
        config.lock.unlock()

        let env = HotUpdaterInstanceEnvironment.main(config: config)
        let stop = NSLock()
        var running = true
        let tornDetected = NSLock()
        var sawTorn = false

        let writerDone = DispatchSemaphore(value: 0)
        DispatchQueue.global(qos: .userInitiated).async {
            for i in 0..<20_000 {
                config.lock.lock()
                if i % 2 == 0 {
                    config.storedOverrides.channel = "alpha"
                    config.storedBuildFingerprintHash = "fp-alpha"
                } else {
                    config.storedOverrides.channel = "beta"
                    config.storedBuildFingerprintHash = "fp-beta"
                }
                config.lock.unlock()
            }
            stop.lock()
            running = false
            stop.unlock()
            writerDone.signal()
        }

        while true {
            stop.lock()
            let keepGoing = running
            stop.unlock()
            if !keepGoing { break }

            let v = env.mainValues()
            let validAlpha = v.defaultChannel == "alpha" && v.fingerprintHash == "fp-alpha"
            let validBeta = v.defaultChannel == "beta" && v.fingerprintHash == "fp-beta"
            if !validAlpha && !validBeta {
                tornDetected.lock()
                sawTorn = true
                tornDetected.unlock()
                break
            }
        }

        writerDone.wait()
        tornDetected.lock()
        let result = sawTorn
        tornDetected.unlock()
        #expect(!result, "mainValues() observed a torn RuntimeConfiguration snapshot")
    }

    // MARK: - Helpers

    private func makeTempDir() throws -> URL {
        let dir = FileManager.default.temporaryDirectory
            .appendingPathComponent("hot-updater-ts-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir
    }

    private func createCompleteBundle(in root: URL, bundleId: String, content: String) throws -> URL {
        let dir = root.appendingPathComponent("bundle-store/\(bundleId)", isDirectory: true)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let data = Data(content.utf8)
        try data.write(to: dir.appendingPathComponent("index.ios.bundle"))
        let manifest = try makeManifest(bundleId: bundleId, assetHash: sha256Hex(data))
        try manifest.write(to: dir.appendingPathComponent("manifest.json"))
        return dir
    }

    private func makeManifest(bundleId: String, assetHash: String) throws -> Data {
        let obj: [String: Any] = [
            "bundleId": bundleId,
            "assets": [
                "index.ios.bundle": ["fileHash": assetHash]
            ],
        ]
        return try JSONSerialization.data(withJSONObject: obj)
    }

    private func writeMetadata(in root: URL, _ metadata: BundleMetadata) throws {
        let storeDir = root.appendingPathComponent("bundle-store", isDirectory: true)
        try FileManager.default.createDirectory(at: storeDir, withIntermediateDirectories: true)
        let file = storeDir.appendingPathComponent(BundleMetadata.metadataFilename)
        #expect(metadata.save(to: file))
    }

    private func sha256Hex(_ data: Data) -> String {
        let tmp = FileManager.default.temporaryDirectory.appendingPathComponent("h-\(UUID().uuidString)")
        try? data.write(to: tmp)
        defer { try? FileManager.default.removeItem(at: tmp) }
        return HashUtils.calculateSHA256(fileURL: tmp) ?? ""
    }

    private func makeStorage(
        root: URL,
        preferences: PreferencesService,
        fileSystem: FileSystemService? = nil,
        downloadService: DownloadService? = nil
    ) -> BundleFileStorageService {
        BundleFileStorageService(
            fileSystem: fileSystem ?? InterceptingFileSystem(root: root),
            downloadService: downloadService ?? FixedDownloadService(files: [:]),
            preferences: preferences,
            isolationKey: "iso-test",
            builtInBundleIdProvider: { "01900000-0000-7000-8000-000000000000" },
            artifactEntry: ArtifactEntry(path: "index.ios.bundle")
        )
    }

    private final class NoopCrashSlotSink: HotUpdaterCrashSlotSink {
        func updateSlot(_ slot: Int, markerPath: String, bundleId: String?, shouldRollback: Bool) {}
        func attributeCrash(toSlot slot: Int) {}
    }

    private final class ThreadSafeMemoryPreferences: PreferencesService {
        private let lock = NSLock()
        private var store: [String: String] = [:]

        func setItem(_ value: String?, forKey key: String) throws {
            lock.lock()
            defer { lock.unlock() }
            if let value { store[key] = value } else { store.removeValue(forKey: key) }
        }

        func getItem(forKey key: String) throws -> String? {
            lock.lock()
            defer { lock.unlock() }
            return store[key]
        }
    }

    private final class InterceptingFileSystem: FileSystemService {
        private let root: URL
        var onMoveItem: ((String, String) throws -> Void)?
        var onFileExists: ((String) -> Bool)?

        init(root: URL) { self.root = root }

        func fileExists(atPath path: String) -> Bool {
            if let onFileExists { return onFileExists(path) }
            return FileManager.default.fileExists(atPath: path)
        }

        func createDirectory(atPath path: String) -> Bool {
            (try? FileManager.default.createDirectory(atPath: path, withIntermediateDirectories: true)) != nil
        }

        func removeItem(atPath path: String) throws {
            try FileManager.default.removeItem(atPath: path)
        }

        func moveItem(atPath srcPath: String, toPath dstPath: String) throws {
            if let onMoveItem {
                try onMoveItem(srcPath, dstPath)
            } else {
                try FileManager.default.moveItem(atPath: srcPath, toPath: dstPath)
            }
        }

        func copyItem(atPath srcPath: String, toPath dstPath: String) throws {
            try FileManager.default.copyItem(atPath: srcPath, toPath: dstPath)
        }

        func contentsOfDirectory(atPath path: String) throws -> [String] {
            try FileManager.default.contentsOfDirectory(atPath: path)
        }

        func attributesOfItem(atPath path: String) throws -> [FileAttributeKey: Any] {
            try FileManager.default.attributesOfItem(atPath: path)
        }

        func documentsPath() -> String { root.path }
        func applicationSupportPath() -> String { root.appendingPathComponent("AppSupport").path }
    }

    private final class FixedDownloadService: DownloadService {
        private let files: [URL: Data]
        init(files: [URL: Data]) { self.files = files }

        func downloadFile(
            from url: URL,
            to destination: String,
            fileSizeHandler: ((Int64) -> Void)?,
            progressHandler: @escaping (DownloadProgress) -> Void,
            completion: @escaping (Result<URL, Error>) -> Void
        ) -> URLSessionDownloadTask? {
            guard let data = files[url] else {
                completion(.failure(NSError(domain: "Test", code: 404)))
                return nil
            }
            let destURL = URL(fileURLWithPath: destination)
            try? FileManager.default.createDirectory(at: destURL.deletingLastPathComponent(), withIntermediateDirectories: true)
            do {
                try data.write(to: destURL)
                fileSizeHandler?(Int64(data.count))
                progressHandler(DownloadProgress(progress: 1.0, downloadedBytes: Int64(data.count), totalBytes: Int64(data.count)))
                completion(.success(destURL))
            } catch {
                completion(.failure(error))
            }
            return nil
        }
    }
}
#endif
