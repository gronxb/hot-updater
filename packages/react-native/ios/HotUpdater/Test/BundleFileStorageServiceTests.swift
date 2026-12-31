#if canImport(Testing)
import Foundation
import Compression
import Testing

@testable import HotUpdaterCore

struct BundleFileStorageServiceTests {
    @Test
    func previousInstallCleanupCannotRemoveTheNextManifest() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let firstService = makeStorageService(documentsDirectory: root)
        let scratch = URL(fileURLWithPath: try firstService.tempDir().get())
        let abandoned = scratch.appendingPathComponent("manifest.json")
        try Data("old".utf8).write(to: abandoned)
        let first = try firstService.createInstallDirectory().get()
        #expect(!FileManager.default.fileExists(atPath: abandoned.path))

        let secondService = makeStorageService(documentsDirectory: root)
        let second = try secondService.createInstallDirectory().get()
        defer { second.remove() }
        #expect(first.path != second.path)
        #expect(FileManager.default.fileExists(atPath: first.path))
        let manifest = URL(fileURLWithPath: second.path).appendingPathComponent("manifest.json")
        try Data("second".utf8).write(to: manifest)

        // Force the ordering that failed: A cleans up after B's download.
        first.remove()
        #expect(!FileManager.default.fileExists(atPath: first.path))
        #expect(try Data(contentsOf: manifest) == Data("second".utf8))
    }


    @Test(arguments: ["missing", "corrupt", "invalid-format"])
    func failedPatchDownloadsOriginalInSameInstall(failure: String) throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let baseBytes = Data("previous verified hermes".utf8)
        let targetBytes = Data("new verified hermes".utf8)
        let baseHash = try #require(sha256(baseBytes, in: root))
        let targetHash = try #require(sha256(targetBytes, in: root))
        let base = try createBundleDirectory(documentsDirectory: root, bundleId: "base")
        try baseBytes.write(to: base.appendingPathComponent("index.ios.bundle"))
        try makeManifestData(bundleId: "base", assets: ["index.ios.bundle": baseHash])
            .write(to: base.appendingPathComponent("manifest.json"))
        try writeMetadata(documentsDirectory: root,
            BundleMetadata(isolationKey: testIsolationKey, stagingBundleId: "base"))
        let preferences = InMemoryPreferencesService()
        try preferences.setItem(base.appendingPathComponent("index.ios.bundle").path, forKey: "HotUpdaterBundleURL")
        let manifest = try makeManifestData(bundleId: "target", assets: ["index.ios.bundle": targetHash])
        let manifestURL = URL(string: "https://example.com/manifest.json")!
        let fileURL = URL(string: "https://example.com/index.ios.bundle")!
        let patchURL = URL(string: "https://example.com/bundle.bsdiff")!
        let invalidPatch = Data("invalid patch format".utf8)
        var responses = [manifestURL: manifest, fileURL: targetBytes]
        if failure != "missing" { responses[patchURL] = invalidPatch }
        let downloads = MappingDownloadService(contents: responses)
        let service = makeStorageService(documentsDirectory: root, preferences: preferences,
            downloadService: downloads, builtInAssetResolver: MappingBuiltInAssetResolver(contents: [:]))
        let result = updateBundle(service, bundleId: "target", manifestURL: manifestURL,
            manifestHash: try #require(sha256(manifest, in: root)),
            assets: ["index.ios.bundle": ChangedAssetDescriptor(fileUrl: fileURL, fileHash: targetHash,
                patch: BsdiffPatchDescriptor(algorithm: "bsdiff", baseBundleId: "base", baseFileHash: baseHash,
                    patchFileHash: failure == "invalid-format" ? try #require(sha256(invalidPatch, in: root)) : String(repeating: "0", count: 64),
                    patchUrl: patchURL))])
        #expect(result.failureError == nil)
        #expect((try? result.get()) == UpdateDelivery(method: .manifest, patchFallback: true))
        #expect(downloads.requestedURLs == [manifestURL, patchURL, fileURL])
        // The report survives a cold launch and excludes the manifest request.
        let restarted = makeStorageService(documentsDirectory: root, preferences: preferences)
        #expect(restarted.getInstallProgress() == nil)
        let persisted = try #require(restarted.getLastInstallReport())
        #expect(persisted == service.getLastInstallReport())
        let report = try #require(JSONSerialization.jsonObject(with: Data(persisted.utf8)) as? [String: Any])
        #expect(report["bundleId"] as? String == "target")
        #expect(report["outcome"] as? String == "staged")
        #expect(report["patchFallback"] as? Bool == true)
        let transfers = try #require(report["transfers"] as? [[String: Any]])
        #expect(transfers.compactMap { $0["method"] as? String } == ["bsdiff", "file"])
        #expect(transfers.compactMap { $0["outcome"] as? String } == ["failed", "applied"])
        if failure == "missing" {
            #expect(report["downloadedBytes"] is NSNull)
        } else {
            #expect(report["downloadedBytes"] as? Int == invalidPatch.count + targetBytes.count)
        }
        #expect(try Data(contentsOf: root.appendingPathComponent("bundle-store/target/index.ios.bundle")) == targetBytes)
    }

    // The app is suspended once its background time runs out, so a download
    // the update starts later would go out whenever the app runs again,
    // possibly after the links the server signed expired.
    @Test
    func updateStartsNoDownloadAfterItsBackgroundTimeRanOut() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let bytes = Data("new verified hermes".utf8)
        let fileHash = try #require(sha256(bytes, in: root))
        let manifest = try makeManifestData(bundleId: "target", assets: ["index.ios.bundle": fileHash])
        let manifestURL = URL(string: "https://example.com/manifest.json")!
        let fileURL = URL(string: "https://example.com/index.ios.bundle")!
        let backgroundTime = RecordingBackgroundExecution()
        let downloads = MappingDownloadService(contents: [manifestURL: manifest, fileURL: bytes])
        let expiring = ExpiringDownloadService(downloads, expiresDuring: manifestURL, backgroundTime: backgroundTime)
        let service = makeStorageService(documentsDirectory: root, downloadService: expiring,
            builtInAssetResolver: MappingBuiltInAssetResolver(contents: [:]), backgroundExecution: backgroundTime)

        let result = updateBundle(service, bundleId: "target", manifestURL: manifestURL,
            manifestHash: try #require(sha256(manifest, in: root)),
            assets: ["index.ios.bundle": ChangedAssetDescriptor(fileUrl: fileURL, fileHash: fileHash)])

        #expect(downloads.requestedURLs == [manifestURL])
        #expect(expiring.inProcessCancellations >= 1)
        let failure = (result.failureError as? UpdateFailureError)?.failure
        #expect(failure?.reason == .network)
        #expect(failure?.transport == .cancelled)
        #expect(backgroundTime.begun == 1)
        #expect(backgroundTime.ended == 1)
    }

    @Test
    func updateAsksForNoURLAfterItsBackgroundTimeRanOut() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let fixture = try makePatchFixture(in: root)
        let patch = try #require(fixture.assets["index.ios.bundle"]?.patch)
        let backgroundTime = RecordingBackgroundExecution()
        // The stop cancels the patch's download, as if the patch had failed.
        let downloads = MappingDownloadService(contents: [fixture.manifestURL: fixture.manifest])
        let resolver = RecordingArtifactFileResolver()
        let service = makeStorageService(
            documentsDirectory: root, preferences: fixture.preferences,
            downloadService: ExpiringDownloadService(downloads, expiresDuring: fixture.patchURL, backgroundTime: backgroundTime),
            builtInAssetResolver: MappingBuiltInAssetResolver(contents: [:]), backgroundExecution: backgroundTime
        )

        let result = updateBundle(service, bundleId: "target", manifestURL: fixture.manifestURL,
            manifestHash: fixture.manifestHash,
            assets: ["index.ios.bundle": ChangedAssetDescriptor(fileUrl: nil, fileHash: "", patch: patch)],
            fileResolver: resolver)

        #expect(resolver.requests.isEmpty)
        #expect(downloads.requestedURLs == [fixture.manifestURL, fixture.patchURL])
        let failure = (result.failureError as? UpdateFailureError)?.failure
        #expect(failure?.reason == .network)
        #expect(failure?.transport == .cancelled)
    }

    // UIKit ends background time on the main thread, which a download that
    // is starting may be waiting for (it reads the app state there), so the
    // end must not wait for that download.
    @Test
    func backgroundTimeEndsWhileADownloadIsStarting() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let bytes = Data("new verified hermes".utf8)
        let fileHash = try #require(sha256(bytes, in: root))
        let manifest = try makeManifestData(bundleId: "target", assets: ["index.ios.bundle": fileHash])
        let manifestURL = URL(string: "https://example.com/manifest.json")!
        let fileURL = URL(string: "https://example.com/index.ios.bundle")!
        let backgroundTime = RecordingBackgroundExecution()
        let downloads = MappingDownloadService(contents: [manifestURL: manifest, fileURL: bytes])
        let expiring = ExpiringWhileStartingDownloadService(downloads, backgroundTime: backgroundTime)
        let service = makeStorageService(documentsDirectory: root, downloadService: expiring,
            builtInAssetResolver: MappingBuiltInAssetResolver(contents: [:]), backgroundExecution: backgroundTime)

        let result = updateBundle(service, bundleId: "target", manifestURL: manifestURL,
            manifestHash: try #require(sha256(manifest, in: root)),
            assets: ["index.ios.bundle": ChangedAssetDescriptor(fileUrl: fileURL, fileHash: fileHash)])

        #expect(expiring.expirationsReturned == [true])
        // The download that was starting is cancelled, and none starts later.
        #expect(expiring.inProcessCancellations >= 1)
        #expect(downloads.requestedURLs == [manifestURL])
        #expect((result.failureError as? UpdateFailureError)?.failure.transport == .cancelled)
    }

    @Test
    func updateHoldsBackgroundTimeUntilItCompletes() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let bytes = Data("new verified hermes".utf8)
        let fileHash = try #require(sha256(bytes, in: root))
        let manifest = try makeManifestData(bundleId: "target", assets: ["index.ios.bundle": fileHash])
        let manifestURL = URL(string: "https://example.com/manifest.json")!
        let fileURL = URL(string: "https://example.com/index.ios.bundle")!
        let backgroundTime = RecordingBackgroundExecution()
        let downloads = HeldTimeDownloadService(
            MappingDownloadService(contents: [manifestURL: manifest, fileURL: bytes]),
            backgroundTime: backgroundTime
        )
        let service = makeStorageService(documentsDirectory: root, downloadService: downloads,
            builtInAssetResolver: MappingBuiltInAssetResolver(contents: [:]), backgroundExecution: backgroundTime)

        let result = updateBundle(service, bundleId: "target", manifestURL: manifestURL,
            manifestHash: try #require(sha256(manifest, in: root)),
            assets: ["index.ios.bundle": ChangedAssetDescriptor(fileUrl: fileURL, fileHash: fileHash)])

        #expect(result.failureError == nil)
        // Each download started while the update held background time.
        #expect(downloads.startedWhileHeld == [true, true])
        #expect(backgroundTime.begun == 1)
        #expect(backgroundTime.ended == 1)
    }

    @Test
    func updateBundleFetchesManifestInProcessOnlyAndAssetsNormally() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let bytes = Data("new verified hermes".utf8)
        let fileHash = try #require(sha256(bytes, in: root))
        let manifest = try makeManifestData(bundleId: "target", assets: ["index.ios.bundle": fileHash])
        let manifestURL = URL(string: "https://example.com/manifest.json")!
        let fileURL = URL(string: "https://example.com/index.ios.bundle")!
        let downloads = MappingDownloadService(contents: [manifestURL: manifest, fileURL: bytes])
        let service = makeStorageService(
            documentsDirectory: root,
            downloadService: downloads,
            builtInAssetResolver: MappingBuiltInAssetResolver(contents: [:])
        )

        let result = updateBundle(
            service,
            bundleId: "target",
            manifestURL: manifestURL,
            manifestHash: try #require(sha256(manifest, in: root)),
            assets: ["index.ios.bundle": ChangedAssetDescriptor(fileUrl: fileURL, fileHash: fileHash)]
        )

        #expect(result.failureError == nil)
        #expect(downloads.requestedURLs == [manifestURL, fileURL])
        #expect(downloads.requestedInProcessFlags == [true, false])
    }

    @Test
    func patchForAnotherBaseIsNotAFallback() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let baseBytes = Data("previous verified hermes".utf8)
        let targetBytes = Data("new verified hermes".utf8)
        let baseHash = try #require(sha256(baseBytes, in: root))
        let targetHash = try #require(sha256(targetBytes, in: root))
        let base = try createBundleDirectory(documentsDirectory: root, bundleId: "base")
        try baseBytes.write(to: base.appendingPathComponent("index.ios.bundle"))
        try makeManifestData(bundleId: "base", assets: ["index.ios.bundle": baseHash])
            .write(to: base.appendingPathComponent("manifest.json"))
        try writeMetadata(documentsDirectory: root,
            BundleMetadata(isolationKey: testIsolationKey, stagingBundleId: "base"))
        let preferences = InMemoryPreferencesService()
        try preferences.setItem(base.appendingPathComponent("index.ios.bundle").path, forKey: "HotUpdaterBundleURL")
        let manifest = try makeManifestData(bundleId: "target", assets: ["index.ios.bundle": targetHash])
        let manifestURL = URL(string: "https://example.com/manifest.json")!
        let fileURL = URL(string: "https://example.com/index.ios.bundle")!
        let patchURL = URL(string: "https://example.com/bundle.bsdiff")!
        let downloads = MappingDownloadService(contents: [manifestURL: manifest, fileURL: targetBytes])
        let service = makeStorageService(documentsDirectory: root, preferences: preferences,
            downloadService: downloads, builtInAssetResolver: MappingBuiltInAssetResolver(contents: [:]))
        // The patch was built against a bundle this device does not run.
        let result = updateBundle(service, bundleId: "target", manifestURL: manifestURL,
            manifestHash: try #require(sha256(manifest, in: root)),
            assets: ["index.ios.bundle": ChangedAssetDescriptor(fileUrl: fileURL, fileHash: targetHash,
                patch: BsdiffPatchDescriptor(algorithm: "bsdiff", baseBundleId: "other-base", baseFileHash: baseHash,
                    patchFileHash: String(repeating: "0", count: 64), patchUrl: patchURL))])
        #expect((try? result.get()) == UpdateDelivery(method: .manifest, patchFallback: false))
        #expect(downloads.requestedURLs == [manifestURL, fileURL])
    }

    @Test
    func peekLaunchBundleIdReadsTheStagedBundleWithoutPreparingTheLaunch() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        for bundleId in ["stable-bundle", "staged-bundle"] {
            let directory = try createBundleDirectory(documentsDirectory: root, bundleId: bundleId)
            try writeBundle(in: directory, bundleFileName: "index.ios.bundle")
            try writeManifest(in: directory, bundleId: bundleId)
        }
        try writeMetadata(documentsDirectory: root, BundleMetadata(
            isolationKey: testIsolationKey,
            stableBundleId: "stable-bundle",
            stagingBundleId: "staged-bundle",
            verificationPending: true
        ))
        let metadataFile = root.appendingPathComponent("bundle-store/\(BundleMetadata.metadataFilename)")
        let before = try Data(contentsOf: metadataFile)
        let service = makeStorageService(documentsDirectory: root)

        #expect(service.peekLaunchBundleId() == "staged-bundle")
        #expect(service.peekLaunchBundleId() == "staged-bundle")

        #expect(try Data(contentsOf: metadataFile) == before)
        let launch = service.prepareLaunch(bundle: .main, pendingRecovery: nil)
        #expect(launch.launchedBundleId == "staged-bundle")
        #expect(launch.shouldRollbackOnCrash)
    }

    @Test
    func resetChannelKeepsTheRunningBundleUntilTheNextLaunch() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        for bundleId in ["running-bundle", "older-bundle"] {
            let directory = try createBundleDirectory(documentsDirectory: root, bundleId: bundleId)
            try writeBundle(in: directory, bundleFileName: "index.ios.bundle")
            try writeManifest(in: directory, bundleId: bundleId)
        }
        try writeMetadata(documentsDirectory: root, BundleMetadata(
            isolationKey: testIsolationKey,
            stableBundleId: "running-bundle"
        ))
        let store = root.appendingPathComponent("bundle-store")
        func exists(_ path: String) -> Bool {
            FileManager.default.fileExists(atPath: store.appendingPathComponent(path).path)
        }
        let service = makeStorageService(documentsDirectory: root)
        #expect(service.prepareLaunch(bundle: .main, pendingRecovery: nil).launchedBundleId == "running-bundle")

        #expect(try service.resetChannel().get())
        // The running JavaScript still loads its files until React Native reloads.
        #expect(exists("running-bundle/index.ios.bundle"))
        #expect(!exists("older-bundle"))
        #expect(service.peekLaunchBundleId() == nil)

        // The next launch runs the built-in bundle and removes them.
        #expect(service.prepareLaunch(bundle: .main, pendingRecovery: nil).launchedBundleId == nil)
        #expect(!exists("running-bundle"))
        #expect(exists(BundleMetadata.metadataFilename))
    }

    @Test
    func aBuiltInCommitKeepsTheRunningBundleUntilTheNextLaunch() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        for bundleId in ["running-bundle", "older-bundle"] {
            let directory = try createBundleDirectory(documentsDirectory: root, bundleId: bundleId)
            try writeBundle(in: directory, bundleFileName: "index.ios.bundle")
            try writeManifest(in: directory, bundleId: bundleId)
        }
        try writeMetadata(documentsDirectory: root, BundleMetadata(
            isolationKey: testIsolationKey,
            stableBundleId: "running-bundle"
        ))
        let store = root.appendingPathComponent("bundle-store")
        func exists(_ path: String) -> Bool {
            FileManager.default.fileExists(atPath: store.appendingPathComponent(path).path)
        }
        let service = makeStorageService(documentsDirectory: root)
        #expect(service.prepareLaunch(bundle: .main, pendingRecovery: nil).launchedBundleId == "running-bundle")
        #expect(service.acceptReleaseCatalog(catalogId: "project-a", scopeKey: "scope-production",
            generation: 1, catalogHash: "hash-1", channel: "production", selectionContextHash: "context-1"))

        // The running bundle's own update check selects the built-in bundle.
        #expect(service.commitReleaseSelection(PersistedSelection(
            kind: SelectionKind.builtin.rawValue,
            releaseId: "release-builtin",
            bundleId: "builtin-bundle",
            catalogId: "project-a",
            scopeKey: "scope-production",
            generation: 1,
            catalogHash: "hash-1",
            channel: "production",
            selectionContextHash: "context-1"
        )))
        // The running JavaScript still loads its files until React Native reloads.
        #expect(exists("running-bundle/index.ios.bundle"))
        #expect(service.getBaseURL(forBundleId: "running-bundle").hasSuffix("/bundle-store/running-bundle"))
        #expect(service.getManifest(forBundleId: "running-bundle")["bundleId"] as? String == "running-bundle")
        #expect(!exists("older-bundle"))
        #expect(service.peekLaunchBundleId() == nil)

        // The next launch runs the built-in bundle and removes them.
        #expect(service.prepareLaunch(bundle: .main, pendingRecovery: nil).launchedBundleId == nil)
        #expect(!exists("running-bundle"))
        #expect(exists(BundleMetadata.metadataFilename))
    }

    @Test
    func aCommittedReceiptKeepsItsLabelForTheNextProcess() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let directory = try createBundleDirectory(documentsDirectory: root, bundleId: "running-bundle")
        try writeBundle(in: directory, bundleFileName: "index.ios.bundle")
        try writeManifest(in: directory, bundleId: "running-bundle")
        try writeMetadata(documentsDirectory: root, BundleMetadata(
            isolationKey: testIsolationKey,
            stableBundleId: "running-bundle"
        ))
        let service = makeStorageService(documentsDirectory: root)
        #expect(service.prepareLaunch(bundle: .main, pendingRecovery: nil).launchedBundleId == "running-bundle")
        #expect(service.acceptReleaseCatalog(catalogId: "project-a", scopeKey: "scope-production",
            generation: 2, catalogHash: "hash-2", channel: "production", selectionContextHash: "context-2"))

        // A metadata-only adoption of the running bundle's Release, labeled.
        #expect(service.commitReleaseSelection(PersistedSelection(
            kind: SelectionKind.bundle.rawValue,
            releaseId: "release-12",
            bundleId: "running-bundle",
            catalogId: "project-a",
            scopeKey: "scope-production",
            generation: 2,
            catalogHash: "hash-2",
            channel: "production",
            selectionContextHash: "context-2",
            label: 12
        )))

        // A new process reads the receipt from the metadata file.
        let restarted = makeStorageService(documentsDirectory: root)
        let state = restarted.getActiveUpdateState()
        let active = try #require(state["activeSelection"] as? [String: Any])
        #expect((active["label"] as? NSNumber)?.int64Value == 12)
        #expect(loadMetadata(documentsDirectory: root)?.stableSelection?.label == 12)
    }

    /// The native instance's getBundleId() names the running release, as
    /// JavaScript's names the selected one: the built-in bundle is
    /// MIN_BUNDLE_ID, and nothing runs before a launch.
    @Test
    func theRunningReleaseIdOfTheBuiltInBundleIsTheMinBundleId() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let service = makeStorageService(documentsDirectory: root)
        let selections = LaunchSelections()
        #expect(selections.runningReleaseId(in: service, minBundleId: runningMinBundleId) == nil)

        selections.launch(service.prepareLaunch(bundle: .main, pendingRecovery: nil))

        #expect(selections.runningReleaseId(in: service, minBundleId: runningMinBundleId) == runningMinBundleId)
    }

    @Test
    func theRunningReleaseIdOfADeployedReleaseIsItsReleaseNotItsArtifact() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let service = try launchableStorage(root, receipt: runningReceipt(releaseId: "release-1"))
        let selections = LaunchSelections()

        selections.launch(service.prepareLaunch(bundle: .main, pendingRecovery: nil))

        #expect(selections.runningReleaseId(in: service, minBundleId: runningMinBundleId) == "release-1")
    }

    /// ADOPT_RELEASE: a promote that reuses the running artifact is a
    /// metadata-only commit, and names the new release without a relaunch.
    @Test
    func theRunningReleaseIdFollowsAPromoteThatReusesTheRunningArtifact() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let service = try launchableStorage(root, receipt: runningReceipt(releaseId: "release-1"))
        let selections = LaunchSelections()
        selections.launch(service.prepareLaunch(bundle: .main, pendingRecovery: nil))
        #expect(service.acceptReleaseCatalog(catalogId: "project-a", scopeKey: "scope-production",
            generation: 2, catalogHash: "hash-2", channel: "production", selectionContextHash: "context-2"))

        #expect(service.commitReleaseSelection(runningReceipt(releaseId: "release-2", generation: 2)))

        #expect(selections.runningReleaseId(in: service, minBundleId: runningMinBundleId) == "release-2")
        #expect(selections.runningBundleId == "artifact-a")
    }

    /// A receipt an SDK before releases wrote names no release: the artifact
    /// stands in, as JavaScript's getBundleId() falls back to it.
    @Test
    func theRunningReleaseIdOfAReceiptWithoutAReleaseIsTheArtifact() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let service = try launchableStorage(root, receipt: runningReceipt(releaseId: nil))
        let selections = LaunchSelections()

        selections.launch(service.prepareLaunch(bundle: .main, pendingRecovery: nil))

        #expect(selections.runningReleaseId(in: service, minBundleId: runningMinBundleId) == "artifact-a")
    }

    @Test
    func theRunningReceiptKeepsItsLabelWhileABuiltInRollbackWaitsForARestart() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let directory = try createBundleDirectory(documentsDirectory: root, bundleId: "running-bundle")
        try writeBundle(in: directory, bundleFileName: "index.ios.bundle")
        try writeManifest(in: directory, bundleId: "running-bundle")
        try writeMetadata(documentsDirectory: root, BundleMetadata(
            isolationKey: testIsolationKey,
            stableBundleId: "running-bundle",
            stableSelection: PersistedSelection(
                kind: SelectionKind.bundle.rawValue,
                releaseId: "release-12",
                bundleId: "running-bundle",
                catalogId: "project-a",
                scopeKey: "scope-production",
                generation: 1,
                catalogHash: "hash-1",
                channel: "production",
                selectionContextHash: "context-1",
                label: 12
            )
        ))
        let service = makeStorageService(documentsDirectory: root)
        #expect(service.prepareLaunch(bundle: .main, pendingRecovery: nil).launchedBundleId == "running-bundle")
        #expect(service.acceptReleaseCatalog(catalogId: "project-a", scopeKey: "scope-production",
            generation: 2, catalogHash: "hash-2", channel: "production", selectionContextHash: "context-2"))

        // A rollback to the built-in bundle, for the next launch.
        #expect(service.commitReleaseSelection(PersistedSelection(
            kind: SelectionKind.builtin.rawValue,
            releaseId: "release-builtin",
            bundleId: "builtin-bundle",
            catalogId: "project-a",
            scopeKey: "scope-production",
            generation: 2,
            catalogHash: "hash-2",
            channel: "production",
            selectionContextHash: "context-2"
        )))

        let state = service.getActiveUpdateState()
        #expect((state["activeSelection"] as? [String: Any])?["kind"] as? String == SelectionKind.builtin.rawValue)
        let running = try #require(state["runningSelection"] as? [String: Any])
        #expect(running["bundleId"] as? String == "running-bundle")
        #expect((running["label"] as? NSNumber)?.int64Value == 12)
        // A new process runs the built-in bundle.
        let restarted = makeStorageService(documentsDirectory: root)
        #expect(restarted.getActiveUpdateState()["runningSelection"] == nil)
        _ = restarted.prepareLaunch(bundle: .main, pendingRecovery: nil)
        #expect(restarted.getActiveUpdateState()["runningSelection"] is NSNull)
    }

    @Test
    func aReceiptAnEarlierSDKWroteHasNoLabel() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        // Metadata as native built before labels wrote it: no `label` key.
        let earlier = """
        {"schema":"metadata-v2","isolation_key":"\(testIsolationKey)","stable_bundle_id":"running-bundle",        "stable_selection":{"kind":"BUNDLE","releaseId":"release-3","bundleId":"running-bundle","catalogId":"project-a",        "scopeKey":"scope-production","generation":1,"catalogHash":"hash-1","channel":"production","selectionContextHash":"context-1"},        "verification_pending":false,"launch_in_progress":false,"highest_seen_catalogs":{},"current_selection_contexts":{},"updated_at":1}
        """
        try FileManager.default.createDirectory(at: root.appendingPathComponent("bundle-store"), withIntermediateDirectories: true)
        try Data(earlier.utf8).write(to: root.appendingPathComponent("bundle-store/\(BundleMetadata.metadataFilename)"))
        let metadata = try #require(loadMetadata(documentsDirectory: root))
        let selection = try #require(metadata.stableSelection)
        #expect(selection.releaseId == "release-3")
        #expect(selection.label == nil)
        #expect(selection.dictionary["label"] is NSNull)
    }

    @Test
    func aNewProcessRemovesTheBundleAResetKept() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let directory = try createBundleDirectory(documentsDirectory: root, bundleId: "running-bundle")
        try writeBundle(in: directory, bundleFileName: "index.ios.bundle")
        try writeManifest(in: directory, bundleId: "running-bundle")
        try writeMetadata(documentsDirectory: root, BundleMetadata(
            isolationKey: testIsolationKey,
            stableBundleId: "running-bundle"
        ))
        let service = makeStorageService(documentsDirectory: root)
        #expect(service.prepareLaunch(bundle: .main, pendingRecovery: nil).launchedBundleId == "running-bundle")
        #expect(try service.resetChannel().get())
        #expect(FileManager.default.fileExists(atPath: directory.path))

        // A reload that restarts the process, as Android's does, launches from a new store.
        let nextProcess = makeStorageService(documentsDirectory: root)
        #expect(nextProcess.prepareLaunch(bundle: .main, pendingRecovery: nil).launchedBundleId == nil)
        #expect(!FileManager.default.fileExists(atPath: directory.path))
        let store = root.appendingPathComponent("bundle-store")
        #expect(try FileManager.default.contentsOfDirectory(atPath: store.path).sorted() == [BundleMetadata.metadataFilename])
    }

    /// The app stages the next bundle without a reload after a reset, as the
    /// running JavaScript does: the install's cleanup keeps the running bundle,
    /// whose files that JavaScript still loads, for the next launch to remove.
    @Test(arguments: [true, false])
    func anInstallAfterAResetKeepsTheRunningBundleUntilTheNextLaunch(keepsMarker: Bool) throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let running = try createBundleDirectory(documentsDirectory: root, bundleId: "running-bundle")
        try writeBundle(in: running, bundleFileName: "index.ios.bundle")
        try writeManifest(in: running, bundleId: "running-bundle")
        try writeMetadata(documentsDirectory: root, BundleMetadata(
            isolationKey: testIsolationKey,
            stableBundleId: "running-bundle"
        ))
        let store = root.appendingPathComponent("bundle-store")
        func exists(_ path: String) -> Bool {
            FileManager.default.fileExists(atPath: store.appendingPathComponent(path).path)
        }
        let bytes = Data("next bundle".utf8)
        let hash = try #require(sha256(bytes, in: root))
        let manifest = try makeManifestData(bundleId: "next-bundle", assets: ["index.ios.bundle": hash])
        let manifestURL = URL(string: "https://example.com/manifest.json")!
        let fileURL = URL(string: "https://example.com/index.ios.bundle")!
        let service = makeStorageService(
            documentsDirectory: root,
            downloadService: MappingDownloadService(contents: [manifestURL: manifest, fileURL: bytes]),
            builtInAssetResolver: MappingBuiltInAssetResolver(contents: [:])
        )
        #expect(service.prepareLaunch(bundle: .main, pendingRecovery: nil).launchedBundleId == "running-bundle")
        #expect(try service.resetChannel().get())
        if !keepsMarker {
            // A reset that couldn't name the bundle it kept: the running one still runs.
            try FileManager.default.removeItem(at: store.appendingPathComponent("retained-bundle"))
        }
        let stale = try createBundleDirectory(documentsDirectory: root, bundleId: "stale-bundle")
        try writeBundle(in: stale, bundleFileName: "index.ios.bundle")

        let result = updateBundle(service, bundleId: "next-bundle", manifestURL: manifestURL,
            manifestHash: try #require(sha256(manifest, in: root)),
            assets: ["index.ios.bundle": ChangedAssetDescriptor(fileUrl: fileURL, fileHash: hash)])
        #expect(result.failureError == nil)
        // The install's cleanup runs after it; the stale bundle's removal shows it ran.
        let deadline = Date().addingTimeInterval(5)
        while exists("stale-bundle"), Date() < deadline {
            Thread.sleep(forTimeInterval: 0.01)
        }
        #expect(!exists("stale-bundle"))
        #expect(exists("running-bundle/index.ios.bundle"))
        #expect(service.getBaseURL(forBundleId: "running-bundle").hasSuffix("/bundle-store/running-bundle"))
        #expect(exists("next-bundle/index.ios.bundle"))

        // The next launch runs the staged bundle; the one the reset named goes with it.
        #expect(service.prepareLaunch(bundle: .main, pendingRecovery: nil).launchedBundleId == "next-bundle")
        #expect(exists(BundleMetadata.metadataFilename))
        if keepsMarker {
            #expect(!exists("running-bundle"))
        }
    }

    /// A built-in commit removes every bundle it can: one that fails to go
    /// doesn't stop the rest, and the running bundle is still named for the
    /// next launch to remove.
    @Test
    func aBuiltInCommitRemovesTheOtherBundlesPastAFailure() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        for bundleId in ["a-stuck-bundle", "b-running-bundle", "c-older-bundle"] {
            let directory = try createBundleDirectory(documentsDirectory: root, bundleId: bundleId)
            try writeBundle(in: directory, bundleFileName: "index.ios.bundle")
            try writeManifest(in: directory, bundleId: bundleId)
        }
        try writeMetadata(documentsDirectory: root, BundleMetadata(
            isolationKey: testIsolationKey,
            stableBundleId: "b-running-bundle"
        ))
        let store = root.appendingPathComponent("bundle-store")
        func exists(_ path: String) -> Bool {
            FileManager.default.fileExists(atPath: store.appendingPathComponent(path).path)
        }
        let service = makeStorageService(
            documentsDirectory: root,
            fileSystem: FailingBundleRemovalFileSystemService(documentsDirectory: root, failing: "a-stuck-bundle")
        )
        #expect(service.prepareLaunch(bundle: .main, pendingRecovery: nil).launchedBundleId == "b-running-bundle")
        #expect(service.acceptReleaseCatalog(catalogId: "project-a", scopeKey: "scope-production",
            generation: 1, catalogHash: "hash-1", channel: "production", selectionContextHash: "context-1"))

        #expect(service.commitReleaseSelection(PersistedSelection(
            kind: SelectionKind.builtin.rawValue,
            releaseId: "release-builtin",
            bundleId: "builtin-bundle",
            catalogId: "project-a",
            scopeKey: "scope-production",
            generation: 1,
            catalogHash: "hash-1",
            channel: "production",
            selectionContextHash: "context-1"
        )))
        #expect(exists("a-stuck-bundle"))
        #expect(!exists("c-older-bundle"))
        #expect(exists("b-running-bundle/index.ios.bundle"))
        #expect((try? String(contentsOf: store.appendingPathComponent("retained-bundle"), encoding: .utf8)) == "b-running-bundle")

        // The next launch runs the built-in bundle and removes the running one.
        #expect(service.prepareLaunch(bundle: .main, pendingRecovery: nil).launchedBundleId == nil)
        #expect(!exists("b-running-bundle"))
    }

    @Test
    func resetChannelBeforeALaunchRemovesEveryBundle() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let directory = try createBundleDirectory(documentsDirectory: root, bundleId: "stable-bundle")
        try writeBundle(in: directory, bundleFileName: "index.ios.bundle")
        try writeManifest(in: directory, bundleId: "stable-bundle")
        try writeMetadata(documentsDirectory: root, BundleMetadata(
            isolationKey: testIsolationKey,
            stableBundleId: "stable-bundle"
        ))
        let service = makeStorageService(documentsDirectory: root)

        #expect(try service.resetChannel().get())
        #expect(!FileManager.default.fileExists(atPath: directory.path))
    }

    @Test
    func peekLaunchBundleIdSkipsAStagedBundleWithoutItsFile() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let stable = try createBundleDirectory(documentsDirectory: root, bundleId: "stable-bundle")
        try writeBundle(in: stable, bundleFileName: "index.ios.bundle")
        try writeManifest(in: stable, bundleId: "stable-bundle")
        let staged = try createBundleDirectory(documentsDirectory: root, bundleId: "staged-bundle")
        try writeManifest(in: staged, bundleId: "staged-bundle")
        try writeMetadata(documentsDirectory: root, BundleMetadata(
            isolationKey: testIsolationKey,
            stableBundleId: "stable-bundle",
            stagingBundleId: "staged-bundle"
        ))

        #expect(makeStorageService(documentsDirectory: root).peekLaunchBundleId() == "stable-bundle")
    }

    @Test
    func settlingBeforeTheLaunchRollsBackAnUnfinishedLaunchAndKeepsItsReport() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let preferences = InMemoryPreferencesService()
        try leaveUnfinishedLaunch(documentsDirectory: root, preferences: preferences)
        let nextProcess = makeStorageService(documentsDirectory: root, preferences: preferences)
        var consumed = 0

        // A native update check reads the selection before React Native starts.
        nextProcess.settlePreviousLaunch { consumed += 1; return nil }
        nextProcess.settlePreviousLaunch { consumed += 1; return nil }

        #expect(consumed == 1)
        #expect(nextProcess.peekLaunchBundleId() == "stable-bundle")
        #expect(nextProcess.prepareLaunch(bundle: .main, pendingRecovery: nil).launchedBundleId == "stable-bundle")
        #expect(nextProcess.notifyAppReady()["status"] as? String == "RECOVERED")
    }

    @Test
    func settlingRollsBackAPendingBundleWhoseFileIsGone() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let stable = try createBundleDirectory(documentsDirectory: root, bundleId: "stable-bundle")
        try writeBundle(in: stable, bundleFileName: "index.ios.bundle")
        try writeManifest(in: stable, bundleId: "stable-bundle")
        try writeMetadata(documentsDirectory: root, BundleMetadata(
            isolationKey: testIsolationKey,
            stableBundleId: "stable-bundle",
            stagingBundleId: "missing-bundle",
            verificationPending: true
        ))
        let service = makeStorageService(documentsDirectory: root)

        service.settlePreviousLaunch { nil }

        // The selection no longer names the missing bundle, so a check reads what the launch runs.
        #expect(loadMetadata(documentsDirectory: root)?.stagingBundleId == "stable-bundle")
        #expect(service.peekLaunchBundleId() == "stable-bundle")
        #expect(service.getCrashHistory().contains("missing-bundle"))
    }

    @Test
    func peekLaunchBundleIdIsNilWithoutDownloadedBundles() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }

        let service = makeStorageService(documentsDirectory: root)
        let store = root.appendingPathComponent("bundle-store").path
        let before = try? FileManager.default.contentsOfDirectory(atPath: store)

        #expect(service.peekLaunchBundleId() == nil)
        #expect((try? FileManager.default.contentsOfDirectory(atPath: store)) == before)
    }

    @Test(arguments: ["before-rename", "complete", "corrupt"])
    func interruptedPromotionKeepsCompleteBundle(state: String) throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let target = try createBundleDirectory(documentsDirectory: root, bundleId: "target")
        let bytes = Data("verified existing hermes".utf8)
        try bytes.write(to: target.appendingPathComponent("index.ios.bundle"))
        try makeManifestData(bundleId: "target", assets: ["index.ios.bundle": try #require(sha256(bytes, in: root))])
            .write(to: target.appendingPathComponent("manifest.json"))
        try writeMetadata(documentsDirectory: root,
            BundleMetadata(isolationKey: testIsolationKey, stableBundleId: "target"))
        let backup = root.appendingPathComponent("bundle-store/target.install-backup")
        if state != "before-rename" {
            try FileManager.default.copyItem(at: target, to: backup)
            if state == "corrupt" {
                try Data("truncated".utf8).write(to: target.appendingPathComponent("index.ios.bundle"))
            }
        } else {
            try FileManager.default.moveItem(at: target, to: backup)
        }
        let service = makeStorageService(documentsDirectory: root)
        let launch = service.prepareLaunch(bundle: .main, pendingRecovery: nil)
        #expect(launch.launchedBundleId == "target")
        #expect(FileManager.default.fileExists(atPath: target.appendingPathComponent("index.ios.bundle").path))
        #expect(try Data(contentsOf: target.appendingPathComponent("index.ios.bundle")) == bytes)
        #expect(!FileManager.default.fileExists(atPath: backup.path))
    }

    @Test
    func downloadedBundleWithoutManifestOrMetadataCannotLaunch() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let target = try createBundleDirectory(documentsDirectory: root, bundleId: "target")
        try writeBundle(in: target, bundleFileName: "index.ios.bundle")
        try Data("target".utf8).write(to: target.appendingPathComponent("BUNDLE_ID"))
        let preferences = InMemoryPreferencesService()
        try preferences.setItem(target.appendingPathComponent("index.ios.bundle").path, forKey: "HotUpdaterBundleURL")
        let service = makeStorageService(documentsDirectory: root, preferences: preferences)
        #expect(try service.findBundleFile(in: target.path, expectedBundleId: "target").get() == nil)
        #expect(service.getBundleId() == nil)
        #expect(service.prepareLaunch(bundle: .main, pendingRecovery: nil).launchedBundleId == nil)
        // A complete downloaded folder alone still cannot replace durable activation metadata.
        try writeManifest(in: target, bundleId: "target")
        let nextProcess = makeStorageService(documentsDirectory: root, preferences: preferences)
        #expect(nextProcess.prepareLaunch(bundle: .main, pendingRecovery: nil).launchedBundleId == nil)
    }

    @Test
    func metadataWriteFailureDoesNotActivateTarget() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        // A non-writable metadata destination is a deterministic persistence fault.
        let blockedMetadata = root.appendingPathComponent("bundle-store/metadata.json")
        try FileManager.default.createDirectory(at: blockedMetadata, withIntermediateDirectories: true)
        try Data("prevent atomic replacement".utf8).write(to: blockedMetadata.appendingPathComponent("occupied"))
        let bytes = Data("valid target hermes".utf8)
        let hash = try #require(sha256(bytes, in: root))
        let manifest = try makeManifestData(bundleId: "target", assets: ["index.ios.bundle": hash])
        let manifestURL = URL(string: "https://example.com/manifest.json")!
        let fileURL = URL(string: "https://example.com/index.ios.bundle")!
        let preferences = InMemoryPreferencesService()
        let downloads = MappingDownloadService(contents: [manifestURL: manifest, fileURL: bytes])
        let service = makeStorageService(documentsDirectory: root, preferences: preferences,
            downloadService: downloads, builtInAssetResolver: MappingBuiltInAssetResolver(contents: [:]))
        let result = updateBundle(service, bundleId: "target", manifestURL: manifestURL,
            manifestHash: try #require(sha256(manifest, in: root)),
            assets: ["index.ios.bundle": ChangedAssetDescriptor(fileUrl: fileURL, fileHash: hash)])
        let nextProcess = makeStorageService(documentsDirectory: root, preferences: preferences)
        let launch = nextProcess.prepareLaunch(bundle: .main, pendingRecovery: nil)
        #expect(result.failureError != nil, "A17: activation metadata persistence failure must not be success")
        #expect(updateFailure(of: result) == .storage)
        #expect(updateFailure(of: result)?.resource == nil)
        #expect(baseErrorCode(of: result) == "UNKNOWN_ERROR")
        #expect(launch.launchedBundleId != "target", "Failed install must not activate an untracked target")
    }

    @Test
    func failedReplacementPreservesExistingTarget() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let bytes = Data("valid already installed hermes".utf8)
        let hash = try #require(sha256(bytes, in: root))
        let manifest = try makeManifestData(bundleId: "target", assets: ["index.ios.bundle": hash])
        let target = try createBundleDirectory(documentsDirectory: root, bundleId: "target")
        try manifest.write(to: target.appendingPathComponent("manifest.json"))
        try bytes.write(to: target.appendingPathComponent("index.ios.bundle"))
        try writeMetadata(documentsDirectory: root,
            BundleMetadata(isolationKey: testIsolationKey, stableBundleId: "target"))
        let manifestURL = URL(string: "https://example.com/manifest.json")!
        let fileURL = URL(string: "https://example.com/index.ios.bundle")!
        let downloads = MappingDownloadService(contents: [manifestURL: manifest])
        let service = makeStorageService(documentsDirectory: root,
            fileSystem: FailingFinalPromotionFileSystem(documentsDirectory: root),
            downloadService: downloads, builtInAssetResolver: MappingBuiltInAssetResolver(contents: [:]))
        let result = updateBundle(service, bundleId: "target", manifestURL: manifestURL,
            manifestHash: try #require(sha256(manifest, in: root)),
            assets: ["index.ios.bundle": ChangedAssetDescriptor(fileUrl: fileURL, fileHash: hash)])
        let remains = FileManager.default.fileExists(atPath: target.appendingPathComponent("index.ios.bundle").path)
        #expect(result.failureError != nil)
        #expect(remains, "A10/A17: a failed final promotion must preserve the existing stable bundle")
    }

    // Issue #1321: a hung JS thread never reports content appeared or a crash.
    @Test(arguments: [false, true], [false, true])
    func stagingLaunchRecoversOnlyWhenUnfinished(hasStableBundle: Bool, completesLaunch: Bool) throws {
        let workingDirectory = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(workingDirectory) }
        let preferences = InMemoryPreferencesService()
        let stableBundleId: String? = hasStableBundle ? "stable-bundle" : nil
        if let stableBundleId {
            let directory = try createBundleDirectory(
                documentsDirectory: workingDirectory, bundleId: stableBundleId
            )
            try writeBundle(in: directory, bundleFileName: "index.ios.bundle")
            try writeManifest(in: directory, bundleId: stableBundleId)
        }
        let stagingDirectory = try createBundleDirectory(
            documentsDirectory: workingDirectory, bundleId: "hung-bundle"
        )
        try writeBundle(in: stagingDirectory, bundleFileName: "index.ios.bundle")
        try writeManifest(in: stagingDirectory, bundleId: "hung-bundle")
        try writeMetadata(
            documentsDirectory: workingDirectory,
            BundleMetadata(
                isolationKey: testIsolationKey,
                stableBundleId: stableBundleId,
                stagingBundleId: "hung-bundle",
                verificationPending: true
            )
        )
        let firstProcess = makeStorageService(
            documentsDirectory: workingDirectory, preferences: preferences
        )
        let firstLaunch = firstProcess.prepareLaunch(bundle: .main, pendingRecovery: nil)
        try #require(firstLaunch.launchedBundleId == "hung-bundle")
        try #require(firstLaunch.shouldRollbackOnCrash)
        firstProcess.markLaunchStarted(bundleId: "hung-bundle")

        // Repeated lookups in the current process must not consume its own marker.
        #expect(firstProcess.prepareLaunch(bundle: .main, pendingRecovery: nil).launchedBundleId == "hung-bundle")
        #expect(!firstProcess.getCrashHistory().contains("hung-bundle"))
        if completesLaunch {
            firstProcess.markLaunchCompleted(bundleId: "hung-bundle")
        }

        // Simulate process termination without a crash marker.
        let secondProcess = makeStorageService(
            documentsDirectory: workingDirectory, preferences: preferences
        )
        let nextLaunch = secondProcess.prepareLaunch(bundle: .main, pendingRecovery: nil)
        #expect(nextLaunch.launchedBundleId == (completesLaunch ? "hung-bundle" : stableBundleId))
        #expect(!nextLaunch.shouldRollbackOnCrash)
        #expect(secondProcess.getCrashHistory().contains("hung-bundle") == !completesLaunch)
        if !completesLaunch {
            #expect(secondProcess.notifyAppReady()["status"] as? String == "RECOVERED")
        }
        let thirdProcess = makeStorageService(
            documentsDirectory: workingDirectory, preferences: preferences
        )
        #expect(thirdProcess.prepareLaunch(bundle: .main, pendingRecovery: nil).launchedBundleId == nextLaunch.launchedBundleId)
    }

    @Test
    func backgroundStagingLaunchStaysPendingOnNextLaunch() throws {
        let workingDirectory = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(workingDirectory) }
        let preferences = InMemoryPreferencesService()
        for bundleId in ["stable-bundle", "staged-bundle"] {
            let directory = try createBundleDirectory(
                documentsDirectory: workingDirectory, bundleId: bundleId
            )
            try writeBundle(in: directory, bundleFileName: "index.ios.bundle")
            try writeManifest(in: directory, bundleId: bundleId)
        }
        try writeMetadata(
            documentsDirectory: workingDirectory,
            BundleMetadata(
                isolationKey: testIsolationKey,
                stableBundleId: "stable-bundle",
                stagingBundleId: "staged-bundle",
                verificationPending: true
            )
        )
        // Issue #1468: a background launch (a silent push) prepares the launch,
        // but its root may render nothing, so content never appears.
        let backgroundLaunch = makeStorageService(
            documentsDirectory: workingDirectory, preferences: preferences
        ).prepareLaunch(bundle: .main, pendingRecovery: nil)
        try #require(backgroundLaunch.launchedBundleId == "staged-bundle")
        try #require(backgroundLaunch.shouldRollbackOnCrash)

        // The system terminates the suspended app, then the user opens it.
        let nextProcess = makeStorageService(
            documentsDirectory: workingDirectory, preferences: preferences
        )
        let nextLaunch = nextProcess.prepareLaunch(bundle: .main, pendingRecovery: nil)
        #expect(nextLaunch.launchedBundleId == "staged-bundle")
        #expect(nextLaunch.shouldRollbackOnCrash)
        #expect(!nextProcess.getCrashHistory().contains("staged-bundle"))
        #expect(nextProcess.notifyAppReady()["status"] as? String == "PENDING")
    }

    @Test
    func launchStartRecordsOnlyThePendingStagedBundle() throws {
        let workingDirectory = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(workingDirectory) }
        let preferences = InMemoryPreferencesService()
        for bundleId in ["stable-bundle", "staged-bundle"] {
            let directory = try createBundleDirectory(
                documentsDirectory: workingDirectory, bundleId: bundleId
            )
            try writeBundle(in: directory, bundleFileName: "index.ios.bundle")
            try writeManifest(in: directory, bundleId: bundleId)
        }
        try writeMetadata(
            documentsDirectory: workingDirectory,
            BundleMetadata(
                isolationKey: testIsolationKey,
                stableBundleId: "stable-bundle",
                stagingBundleId: "staged-bundle",
                verificationPending: true
            )
        )
        let process = makeStorageService(
            documentsDirectory: workingDirectory, preferences: preferences
        )
        _ = process.prepareLaunch(bundle: .main, pendingRecovery: nil)

        // The app can enter the foreground after JavaScript staged another
        // bundle, or after first content already verified this one.
        process.markLaunchStarted(bundleId: "stable-bundle")
        #expect(loadMetadata(documentsDirectory: workingDirectory)?.launchInProgress == false)
        process.markLaunchCompleted(bundleId: "staged-bundle")
        process.markLaunchStarted(bundleId: "staged-bundle")
        #expect(loadMetadata(documentsDirectory: workingDirectory)?.launchInProgress == false)

        let nextLaunch = makeStorageService(
            documentsDirectory: workingDirectory, preferences: preferences
        ).prepareLaunch(bundle: .main, pendingRecovery: nil)
        #expect(nextLaunch.launchedBundleId == "staged-bundle")
        #expect(!nextLaunch.shouldRollbackOnCrash)
    }

    // Issue #1469: a launch that ends before first content without a crash
    // marker may be a user leaving early rather than a hang.
    @Test
    func unfinishedLaunchRetriesBundleOnceBeforeCrashHistory() throws {
        let workingDirectory = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(workingDirectory) }
        let preferences = InMemoryPreferencesService()
        try leaveUnfinishedLaunch(documentsDirectory: workingDirectory, preferences: preferences)

        // The next process still rolls back at once and reports RECOVERED.
        let recovered = try makeRetryService(documentsDirectory: workingDirectory, preferences: preferences)
        #expect(recovered.prepareLaunch(bundle: .main, pendingRecovery: nil).launchedBundleId == "stable-bundle")
        #expect(recovered.notifyAppReady()["status"] as? String == "RECOVERED")
        #expect(!loadCrashedHistory(documentsDirectory: workingDirectory).contains("retried-bundle"))
        #expect(loadCrashedHistory(documentsDirectory: workingDirectory).interruptedLaunch?.bundleId == "retried-bundle")
        // The session that recovered refuses the bundle, even after first content.
        recovered.markLaunchCompleted(bundleId: "stable-bundle")
        #expect(recovered.getCrashHistory().contains("retried-bundle"))
        #expect(baseErrorCode(of: try installRetriedBundle(recovered, documentsDirectory: workingDirectory))
            == "BUNDLE_IN_CRASHED_HISTORY")

        // A later process installs it again.
        let retrying = try makeRetryService(documentsDirectory: workingDirectory, preferences: preferences)
        #expect(retrying.prepareLaunch(bundle: .main, pendingRecovery: nil).launchedBundleId == "stable-bundle")
        #expect(!retrying.getCrashHistory().contains("retried-bundle"))
        #expect((try? installRetriedBundle(retrying, documentsDirectory: workingDirectory).get()) != nil)

        // The retry ends before first content too: now crash history keeps it.
        let retryLaunch = try makeRetryService(documentsDirectory: workingDirectory, preferences: preferences)
        #expect(retryLaunch.prepareLaunch(bundle: .main, pendingRecovery: nil).launchedBundleId == "retried-bundle")
        retryLaunch.markLaunchStarted(bundleId: "retried-bundle")
        let next = try makeRetryService(documentsDirectory: workingDirectory, preferences: preferences)
        #expect(next.prepareLaunch(bundle: .main, pendingRecovery: nil).launchedBundleId == "stable-bundle")
        #expect(next.notifyAppReady()["status"] as? String == "RECOVERED")
        #expect(loadCrashedHistory(documentsDirectory: workingDirectory).contains("retried-bundle"))
        #expect(loadCrashedHistory(documentsDirectory: workingDirectory).interruptedLaunch == nil)
        next.markLaunchCompleted(bundleId: "stable-bundle")
        let later = try makeRetryService(documentsDirectory: workingDirectory, preferences: preferences)
        _ = later.prepareLaunch(bundle: .main, pendingRecovery: nil)
        #expect(baseErrorCode(of: try installRetriedBundle(later, documentsDirectory: workingDirectory))
            == "BUNDLE_IN_CRASHED_HISTORY")
    }

    @Test
    func retriedBundleThatReachesFirstContentIsVerified() throws {
        let workingDirectory = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(workingDirectory) }
        let preferences = InMemoryPreferencesService()
        try leaveUnfinishedLaunch(documentsDirectory: workingDirectory, preferences: preferences)
        let recovered = try makeRetryService(documentsDirectory: workingDirectory, preferences: preferences)
        _ = recovered.prepareLaunch(bundle: .main, pendingRecovery: nil)
        recovered.markLaunchCompleted(bundleId: "stable-bundle")
        let retrying = try makeRetryService(documentsDirectory: workingDirectory, preferences: preferences)
        _ = retrying.prepareLaunch(bundle: .main, pendingRecovery: nil)
        #expect((try? installRetriedBundle(retrying, documentsDirectory: workingDirectory).get()) != nil)

        let retryLaunch = try makeRetryService(documentsDirectory: workingDirectory, preferences: preferences)
        #expect(retryLaunch.prepareLaunch(bundle: .main, pendingRecovery: nil).launchedBundleId == "retried-bundle")
        retryLaunch.markLaunchStarted(bundleId: "retried-bundle")
        retryLaunch.markLaunchCompleted(bundleId: "retried-bundle")

        #expect(retryLaunch.notifyAppReady()["status"] as? String == "UPDATE_APPLIED")
        #expect(loadCrashedHistory(documentsDirectory: workingDirectory).bundles.isEmpty)
        #expect(loadCrashedHistory(documentsDirectory: workingDirectory).interruptedLaunch == nil)
        let next = makeStorageService(documentsDirectory: workingDirectory, preferences: preferences)
            .prepareLaunch(bundle: .main, pendingRecovery: nil)
        #expect(next.launchedBundleId == "retried-bundle")
        #expect(!next.shouldRollbackOnCrash)
    }

    @Test
    func retryWaitsForSessionThatShowedContent() throws {
        let workingDirectory = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(workingDirectory) }
        let preferences = InMemoryPreferencesService()
        try leaveUnfinishedLaunch(documentsDirectory: workingDirectory, preferences: preferences)

        // A background launch consumes the unfinished launch and never renders.
        let background = makeStorageService(documentsDirectory: workingDirectory, preferences: preferences)
        #expect(background.prepareLaunch(bundle: .main, pendingRecovery: nil).launchedBundleId == "stable-bundle")
        #expect(background.getCrashHistory().contains("retried-bundle"))

        // The user's next open is the first session that recovered.
        let opened = makeStorageService(documentsDirectory: workingDirectory, preferences: preferences)
        _ = opened.prepareLaunch(bundle: .main, pendingRecovery: nil)
        #expect(opened.getCrashHistory().contains("retried-bundle"))
        opened.markLaunchCompleted(bundleId: "stable-bundle")
        #expect(opened.getCrashHistory().contains("retried-bundle"))

        let later = makeStorageService(documentsDirectory: workingDirectory, preferences: preferences)
        _ = later.prepareLaunch(bundle: .main, pendingRecovery: nil)
        #expect(!later.getCrashHistory().contains("retried-bundle"))
    }

    @Test
    func retryReadiesAfterContentFromBuiltInBundle() throws {
        let workingDirectory = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(workingDirectory) }
        let preferences = InMemoryPreferencesService()
        try leaveUnfinishedLaunch(
            documentsDirectory: workingDirectory, preferences: preferences, stableBundleId: nil
        )
        let recovered = makeStorageService(documentsDirectory: workingDirectory, preferences: preferences)
        #expect(recovered.prepareLaunch(bundle: .main, pendingRecovery: nil).launchedBundleId == nil)

        // First content of the built-in bundle reports no bundle ID.
        recovered.markLaunchCompleted(bundleId: nil)

        #expect(loadCrashedHistory(documentsDirectory: workingDirectory).interruptedLaunch?.retryReady == true)
        let later = makeStorageService(documentsDirectory: workingDirectory, preferences: preferences)
        _ = later.prepareLaunch(bundle: .main, pendingRecovery: nil)
        #expect(!later.getCrashHistory().contains("retried-bundle"))
    }

    @Test
    func crashOfRetriedBundleAddsItToCrashHistory() throws {
        let workingDirectory = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(workingDirectory) }
        let preferences = InMemoryPreferencesService()
        try leaveUnfinishedLaunch(documentsDirectory: workingDirectory, preferences: preferences)
        let recovered = try makeRetryService(documentsDirectory: workingDirectory, preferences: preferences)
        _ = recovered.prepareLaunch(bundle: .main, pendingRecovery: nil)
        recovered.markLaunchCompleted(bundleId: "stable-bundle")
        let retrying = try makeRetryService(documentsDirectory: workingDirectory, preferences: preferences)
        _ = retrying.prepareLaunch(bundle: .main, pendingRecovery: nil)
        #expect((try? installRetriedBundle(retrying, documentsDirectory: workingDirectory).get()) != nil)
        #expect(makeStorageService(documentsDirectory: workingDirectory, preferences: preferences)
            .prepareLaunch(bundle: .main, pendingRecovery: nil).launchedBundleId == "retried-bundle")

        // That launch crashed before first content and left a crash marker.
        let next = makeStorageService(documentsDirectory: workingDirectory, preferences: preferences)
            .prepareLaunch(
                bundle: .main,
                pendingRecovery: PendingCrashRecovery(launchedBundleId: "retried-bundle", shouldRollback: true)
            )

        #expect(next.launchedBundleId == "stable-bundle")
        #expect(loadCrashedHistory(documentsDirectory: workingDirectory).contains("retried-bundle"))
        #expect(loadCrashedHistory(documentsDirectory: workingDirectory).interruptedLaunch == nil)
    }

    @Test
    func clearingCrashHistoryDropsWaitingRetry() throws {
        let workingDirectory = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(workingDirectory) }
        let preferences = InMemoryPreferencesService()
        try leaveUnfinishedLaunch(documentsDirectory: workingDirectory, preferences: preferences)
        let recovered = makeStorageService(documentsDirectory: workingDirectory, preferences: preferences)
        _ = recovered.prepareLaunch(bundle: .main, pendingRecovery: nil)

        #expect(recovered.clearCrashHistory())

        #expect(!recovered.getCrashHistory().contains("retried-bundle"))
        #expect(loadCrashedHistory(documentsDirectory: workingDirectory).interruptedLaunch == nil)
    }

    @Test
    func malformedRetryRecordKeepsCrashHistory() throws {
        let workingDirectory = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(workingDirectory) }
        let storeDirectory = workingDirectory.appendingPathComponent("bundle-store", isDirectory: true)
        try FileManager.default.createDirectory(at: storeDirectory, withIntermediateDirectories: true)
        try Data(#"{"bundles":[{"bundleId":"crashed-bundle","crashedAt":1,"crashCount":1}],"maxHistorySize":10,"interruptedLaunch":{}}"#.utf8)
            .write(to: storeDirectory.appendingPathComponent(CrashedHistory.crashedHistoryFilename))

        let history = makeStorageService(documentsDirectory: workingDirectory).getCrashHistory()

        #expect(history.bundles.map(\.bundleId) == ["crashed-bundle"])
        #expect(history.interruptedLaunch == nil)
    }

    @Test
    func getBundleIdFallsBackToBuiltInWhileStagingVerificationIsPending() throws {
        let workingDirectory = try makeWorkingDirectory()
        defer {
            cleanupWorkingDirectory(workingDirectory)
        }

        let service = makeStorageService(documentsDirectory: workingDirectory)
        let stagingDirectory = try createBundleDirectory(
            documentsDirectory: workingDirectory,
            bundleId: "staging-bundle"
        )
        try writeBundle(in: stagingDirectory, bundleFileName: "index.ios.bundle")
        try writeManifest(in: stagingDirectory, bundleId: "staging-bundle")
        try writeMetadata(
            documentsDirectory: workingDirectory,
            BundleMetadata(
                isolationKey: testIsolationKey,
                stableBundleId: nil,
                stagingBundleId: "staging-bundle",
                verificationPending: true
            )
        )

        #expect(service.getBundleId() == nil)
        #expect(service.getBaseURL() == "")
        #expect(service.getManifest().isEmpty)
    }

    @Test
    func getBundleIdUsesStableBundleWhileNewStagingVerificationIsPending() throws {
        let workingDirectory = try makeWorkingDirectory()
        defer {
            cleanupWorkingDirectory(workingDirectory)
        }

        let service = makeStorageService(documentsDirectory: workingDirectory)
        let stableDirectory = try createBundleDirectory(
            documentsDirectory: workingDirectory,
            bundleId: "stable-bundle"
        )
        try writeBundle(in: stableDirectory, bundleFileName: "main.jsbundle")
        try writeManifest(
            in: stableDirectory,
            bundleId: "stable-bundle",
            assetPaths: ["main.jsbundle"]
        )

        let stagingDirectory = try createBundleDirectory(
            documentsDirectory: workingDirectory,
            bundleId: "staging-bundle"
        )
        try writeBundle(in: stagingDirectory, bundleFileName: "index.ios.bundle")
        try writeManifest(in: stagingDirectory, bundleId: "staging-bundle")

        try writeMetadata(
            documentsDirectory: workingDirectory,
            BundleMetadata(
                isolationKey: testIsolationKey,
                stableBundleId: "stable-bundle",
                stagingBundleId: "staging-bundle",
                verificationPending: true
            )
        )

        #expect(service.getBundleId() == "stable-bundle")
        #expect(service.getBaseURL().hasSuffix("/bundle-store/stable-bundle"))
        #expect(service.getManifest()["bundleId"] as? String == "stable-bundle")
        #expect(service.getManifest(forBundleId: "staging-bundle")["bundleId"] as? String == "staging-bundle")
    }

    @Test
    func notifyAppReadyReturnsUnchangedWithoutRecordedTransition() throws {
        let workingDirectory = try makeWorkingDirectory()
        defer {
            cleanupWorkingDirectory(workingDirectory)
        }

        let service = makeStorageService(documentsDirectory: workingDirectory)

        #expect(service.notifyAppReady()["status"] as? String == "UNCHANGED")
    }

    @Test
    func markLaunchCompletedRecordsUpdateAppliedTransition() throws {
        let workingDirectory = try makeWorkingDirectory()
        defer {
            cleanupWorkingDirectory(workingDirectory)
        }

        // JavaScript reads the launch report on its own thread right after
        // first content saved the verified metadata and before it wrote the
        // report. That read waits for the report instead of answering UNCHANGED.
        let concurrentRead = ConcurrentLaunchReportRead()
        let service = makeStorageService(
            documentsDirectory: workingDirectory,
            builtInBundleId: "builtin-bundle",
            metadataWriter: { metadata, file in
                let saved = metadata.save(to: file)
                if !metadata.verificationPending {
                    concurrentRead.startOnce()
                }
                return saved
            }
        )
        concurrentRead.service = service
        let stagingDirectory = try createBundleDirectory(
            documentsDirectory: workingDirectory,
            bundleId: "next-bundle"
        )
        try writeBundle(in: stagingDirectory, bundleFileName: "index.ios.bundle")
        try writeManifest(in: stagingDirectory, bundleId: "next-bundle")
        try writeMetadata(
            documentsDirectory: workingDirectory,
            BundleMetadata(
                isolationKey: testIsolationKey,
                stableBundleId: nil,
                stagingBundleId: "next-bundle",
                verificationPending: true,
                pendingTransition: PendingBundleTransition(
                    fromBundleId: "builtin-bundle",
                    toBundleId: "next-bundle",
                    updateStrategy: .fingerprint
                )
            )
        )

        #expect(service.prepareLaunch(bundle: .main, pendingRecovery: nil).launchedBundleId == "next-bundle")
        #expect(service.notifyAppReady()["status"] as? String == "PENDING")

        concurrentRead.arm()
        service.markLaunchCompleted(bundleId: "next-bundle")
        let concurrentReport = try #require(concurrentRead.join())
        #expect(concurrentReport["status"] as? String == "UPDATE_APPLIED")
        let report = service.notifyAppReady()

        #expect(report["status"] as? String == "UPDATE_APPLIED")
        #expect(report["fromBundleId"] as? String == "builtin-bundle")
        #expect(report["toBundleId"] as? String == "next-bundle")
        #expect(report["updateStrategy"] as? String == "fingerprint")
    }

    @Test
    func bundleStagedAfterThisLaunchLeavesLaunchUnchanged() throws {
        let workingDirectory = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(workingDirectory) }
        let preferences = InMemoryPreferencesService()
        let service = makeStorageService(documentsDirectory: workingDirectory, preferences: preferences)
        #expect(service.prepareLaunch(bundle: .main, pendingRecovery: nil).launchedBundleId == nil)
        #expect(service.notifyAppReady()["status"] as? String == "UNCHANGED")

        // A download in this session stages the next launch's bundle.
        let stagedDirectory = try createBundleDirectory(documentsDirectory: workingDirectory, bundleId: "staged-bundle")
        try writeBundle(in: stagedDirectory, bundleFileName: "index.ios.bundle")
        try writeManifest(in: stagedDirectory, bundleId: "staged-bundle")
        try writeMetadata(
            documentsDirectory: workingDirectory,
            BundleMetadata(
                isolationKey: testIsolationKey,
                stableBundleId: nil,
                stagingBundleId: "staged-bundle",
                verificationPending: true
            )
        )

        // A root that mounts again reads this launch again. It must not wait
        // for the staged bundle.
        #expect(service.notifyAppReady()["status"] as? String == "UNCHANGED")

        let nextProcess = makeStorageService(documentsDirectory: workingDirectory, preferences: preferences)
        #expect(nextProcess.prepareLaunch(bundle: .main, pendingRecovery: nil).launchedBundleId == "staged-bundle")
        #expect(nextProcess.notifyAppReady()["status"] as? String == "PENDING")
    }

    @Test
    func rollbackToBuiltInClearsStagingSelectionInsteadOfPersistingBareBuiltInBundle() throws {
        let workingDirectory = try makeWorkingDirectory()
        defer {
            cleanupWorkingDirectory(workingDirectory)
        }

        let service = makeStorageService(
            documentsDirectory: workingDirectory,
            builtInBundleId: "builtin-bundle"
        )
        let stagingDirectory = try createBundleDirectory(
            documentsDirectory: workingDirectory,
            bundleId: "first-ota-bundle"
        )
        try writeBundle(in: stagingDirectory, bundleFileName: "index.ios.bundle")
        try writeManifest(in: stagingDirectory, bundleId: "first-ota-bundle")

        // Model the metadata written when staging the first OTA from built-in:
        // stableBundleId is builtInBundleId, and JSON decoding synthesizes
        // stableSelection = bareBundle("builtin-bundle") with channel "".
        try writeMetadata(
            documentsDirectory: workingDirectory,
            BundleMetadata(
                isolationKey: testIsolationKey,
                stableBundleId: "builtin-bundle",
                stagingBundleId: "first-ota-bundle",
                verificationPending: true,
                pendingTransition: PendingBundleTransition(
                    fromBundleId: "builtin-bundle",
                    toBundleId: "first-ota-bundle",
                    updateStrategy: .appVersion
                )
            )
        )

        let selection = service.prepareLaunch(
            bundle: .main,
            pendingRecovery: PendingCrashRecovery(
                launchedBundleId: "first-ota-bundle",
                shouldRollback: true
            )
        )

        #expect(selection.launchedBundleId == nil)
        let state = service.getActiveUpdateState()
        #expect((state["activeSelection"] as? [String: Any]) == nil)
        #expect((state["stableSelection"] as? [String: Any]) == nil)
    }

    @Test
    func prepareLaunchRecordsRecoveredTransitionAfterPendingRollback() throws {
        let workingDirectory = try makeWorkingDirectory()
        defer {
            cleanupWorkingDirectory(workingDirectory)
        }

        let service = makeStorageService(
            documentsDirectory: workingDirectory,
            builtInBundleId: "builtin-bundle"
        )
        let stableDirectory = try createBundleDirectory(
            documentsDirectory: workingDirectory,
            bundleId: "stable-bundle"
        )
        try writeBundle(in: stableDirectory, bundleFileName: "main.jsbundle")
        try writeManifest(
            in: stableDirectory,
            bundleId: "stable-bundle",
            assetPaths: ["main.jsbundle"]
        )

        let stagingDirectory = try createBundleDirectory(
            documentsDirectory: workingDirectory,
            bundleId: "next-bundle"
        )
        try writeBundle(in: stagingDirectory, bundleFileName: "index.ios.bundle")
        try writeManifest(in: stagingDirectory, bundleId: "next-bundle")

        try writeMetadata(
            documentsDirectory: workingDirectory,
            BundleMetadata(
                isolationKey: testIsolationKey,
                stableBundleId: "stable-bundle",
                stagingBundleId: "next-bundle",
                verificationPending: true,
                pendingTransition: PendingBundleTransition(
                    fromBundleId: "stable-bundle",
                    toBundleId: "next-bundle",
                    updateStrategy: .appVersion
                )
            )
        )

        let selection = service.prepareLaunch(
            bundle: .main,
            pendingRecovery: PendingCrashRecovery(
                launchedBundleId: "next-bundle",
                shouldRollback: true
            )
        )
        let report = service.notifyAppReady()

        #expect(selection.launchedBundleId == "stable-bundle")
        #expect(report["status"] as? String == "RECOVERED")
        #expect(report["fromBundleId"] as? String == "next-bundle")
        #expect(report["toBundleId"] as? String == "stable-bundle")
        #expect(report["updateStrategy"] as? String == "appVersion")
    }

    @Test
    func prepareLaunchRecordsRecoveredTransitionToBuiltInBundle() throws {
        let workingDirectory = try makeWorkingDirectory()
        defer {
            cleanupWorkingDirectory(workingDirectory)
        }

        let service = makeStorageService(
            documentsDirectory: workingDirectory,
            builtInBundleId: "builtin-bundle"
        )
        let stagingDirectory = try createBundleDirectory(
            documentsDirectory: workingDirectory,
            bundleId: "next-bundle"
        )
        try writeBundle(in: stagingDirectory, bundleFileName: "index.ios.bundle")
        try writeManifest(in: stagingDirectory, bundleId: "next-bundle")

        try writeMetadata(
            documentsDirectory: workingDirectory,
            BundleMetadata(
                isolationKey: testIsolationKey,
                stableBundleId: nil,
                stagingBundleId: "next-bundle",
                verificationPending: true,
                pendingTransition: PendingBundleTransition(
                    fromBundleId: "builtin-bundle",
                    toBundleId: "next-bundle",
                    updateStrategy: .fingerprint
                )
            )
        )

        let selection = service.prepareLaunch(
            bundle: .main,
            pendingRecovery: PendingCrashRecovery(
                launchedBundleId: "next-bundle",
                shouldRollback: true
            )
        )
        let report = service.notifyAppReady()

        #expect(selection.launchedBundleId == nil)
        #expect(report["status"] as? String == "RECOVERED")
        #expect(report["fromBundleId"] as? String == "next-bundle")
        #expect(report["toBundleId"] as? String == "builtin-bundle")
        #expect(report["updateStrategy"] as? String == "fingerprint")
    }

    @Test
    func installIdPersistsForTheSameAppInstall() throws {
        let workingDirectory = try makeWorkingDirectory()
        defer {
            cleanupWorkingDirectory(workingDirectory)
        }

        let service = makeStorageService(documentsDirectory: workingDirectory)
        let firstInstallId = service.getInstallId()
        let secondInstallId = makeStorageService(documentsDirectory: workingDirectory).getInstallId()

        #expect(firstInstallId.isEmpty == false)
        #expect(firstInstallId == secondInstallId)
    }

    @Test
    func installIdLivesOutsideBackupsAndIgnoresBundleStoreCopy() throws {
        let workingDirectory = try makeWorkingDirectory()
        defer {
            cleanupWorkingDirectory(workingDirectory)
        }
        // An earlier release kept the id in the backed-up bundle store.
        let bundleStoreCopy = workingDirectory
            .appendingPathComponent("bundle-store", isDirectory: true)
            .appendingPathComponent(InstallIdentity.installIdentityFilename)
        try FileManager.default.createDirectory(
            at: bundleStoreCopy.deletingLastPathComponent(),
            withIntermediateDirectories: true
        )
        try Data(#"{"installId":"bundle-store-id"}"#.utf8).write(to: bundleStoreCopy)

        let installId = makeStorageService(documentsDirectory: workingDirectory).getInstallId()

        #expect(!installId.isEmpty)
        #expect(installId != "bundle-store-id")
        let directory = noBackupDirectory(documentsDirectory: workingDirectory)
        let identityFile = directory.appendingPathComponent(InstallIdentity.installIdentityFilename)
        #expect(InstallIdentity.load(from: identityFile)?.installId == installId)
        // The file keeps its own flag, not only the one it inherits.
        #expect(isExcludedFromBackup(directory))
        #expect(isExcludedFromBackup(identityFile))
        #expect(makeStorageService(documentsDirectory: workingDirectory).getInstallId() == installId)
        #expect(try Data(contentsOf: bundleStoreCopy) == Data(#"{"installId":"bundle-store-id"}"#.utf8))
    }

    @Test
    func prepareLaunchCreatesTheInstallIdOnce() throws {
        let workingDirectory = try makeWorkingDirectory()
        defer {
            cleanupWorkingDirectory(workingDirectory)
        }
        let identityFile = noBackupDirectory(documentsDirectory: workingDirectory)
            .appendingPathComponent(InstallIdentity.installIdentityFilename)

        _ = makeStorageService(documentsDirectory: workingDirectory)
            .prepareLaunch(bundle: .main, pendingRecovery: nil)
        let createdId = try #require(InstallIdentity.load(from: identityFile)?.installId)
        _ = makeStorageService(documentsDirectory: workingDirectory)
            .prepareLaunch(bundle: .main, pendingRecovery: nil)

        #expect(InstallIdentity.load(from: identityFile)?.installId == createdId)
        #expect(makeStorageService(documentsDirectory: workingDirectory).getInstallId() == createdId)
    }

    @Test
    func manifestDrivenInstallReusesMatchingBuiltInAssetBeforeFirstOTA() throws {
        let workingDirectory = try makeWorkingDirectory()
        defer {
            cleanupWorkingDirectory(workingDirectory)
        }
        let bundleData = Data("target-bundle".utf8)
        let imageData = Data("target-image".utf8)
        let assets = [
            "index.ios.bundle": try #require(sha256(bundleData, in: workingDirectory)),
            "assets/image.png": try #require(sha256(imageData, in: workingDirectory)),
        ]
        let manifestData = try makeManifestData(bundleId: "target-bundle", assets: assets)
        let manifestURL = try #require(URL(string: "https://example.com/manifest.json"))
        let bundleURL = try #require(URL(string: "https://example.com/index.ios.bundle"))
        let imageURL = try #require(URL(string: "https://example.com/assets/image.png"))
        let downloads = MappingDownloadService(contents: [
            manifestURL: manifestData,
            bundleURL: bundleData,
        ])
        let service = makeStorageService(
            documentsDirectory: workingDirectory,
            downloadService: downloads,
            builtInAssetResolver: MappingBuiltInAssetResolver(contents: [
                "assets/image.png": imageData,
            ])
        )
        let result = updateBundle(
            service,
            bundleId: "target-bundle",
            manifestURL: manifestURL,
            manifestHash: try #require(sha256(manifestData, in: workingDirectory)),
            assets: [
                "index.ios.bundle": ChangedAssetDescriptor(
                    fileUrl: bundleURL,
                    fileHash: assets["index.ios.bundle"]!
                ),
                "assets/image.png": ChangedAssetDescriptor(
                    fileUrl: imageURL,
                    fileHash: assets["assets/image.png"]!
                ),
            ]
        )

        if case .failure(let error) = result {
            Issue.record("Manifest install failed: \(error)")
        }
        let targetDirectory = workingDirectory
            .appendingPathComponent("bundle-store/target-bundle", isDirectory: true)
        #expect(try Data(contentsOf: targetDirectory.appendingPathComponent("index.ios.bundle")) == bundleData)
        #expect(try Data(contentsOf: targetDirectory.appendingPathComponent("assets/image.png")) == imageData)
        #expect(loadMetadata(documentsDirectory: workingDirectory)?.stagingBundleId == "target-bundle")
        #expect(downloads.requestedURLs == [manifestURL, bundleURL])
    }

    @Test
    func manifestDrivenInstallDownloadsOriginalWhenMatchingCurrentAssetIsCorrupt() throws {
        let workingDirectory = try makeWorkingDirectory()
        defer {
            cleanupWorkingDirectory(workingDirectory)
        }
        let preferences = InMemoryPreferencesService()
        let targetData = Data("verified-target-bundle".utf8)
        let targetHash = try #require(sha256(targetData, in: workingDirectory))
        let activeDirectory = try createBundleDirectory(
            documentsDirectory: workingDirectory,
            bundleId: "active-bundle"
        )
        try Data("corrupt".utf8).write(to: activeDirectory.appendingPathComponent("index.ios.bundle"))
        try makeManifestData(
            bundleId: "active-bundle",
            assets: ["index.ios.bundle": targetHash]
        ).write(to: activeDirectory.appendingPathComponent("manifest.json"))
        try preferences.setItem(
            activeDirectory.appendingPathComponent("index.ios.bundle").path,
            forKey: "HotUpdaterBundleURL"
        )
        let manifestURL = try #require(URL(string: "https://example.com/manifest.json"))
        let assetURL = try #require(URL(string: "https://example.com/index.ios.bundle"))
        let targetManifest = try makeManifestData(
            bundleId: "target-bundle",
            assets: ["index.ios.bundle": targetHash]
        )
        let downloads = MappingDownloadService(contents: [
            manifestURL: targetManifest,
            assetURL: targetData,
        ])
        let service = makeStorageService(
            documentsDirectory: workingDirectory,
            preferences: preferences,
            downloadService: downloads
        )

        let result = updateBundle(
            service,
            bundleId: "target-bundle",
            manifestURL: manifestURL,
            manifestHash: try #require(sha256(targetManifest, in: workingDirectory)),
            assets: [
                "index.ios.bundle": ChangedAssetDescriptor(
                    fileUrl: assetURL,
                    fileHash: targetHash
                ),
            ]
        )

        if case .failure(let error) = result {
            Issue.record("Manifest install failed: \(error)")
        }
        let installedBundle = workingDirectory
            .appendingPathComponent("bundle-store/target-bundle/index.ios.bundle")
        #expect(try Data(contentsOf: installedBundle) == targetData)
        #expect(downloads.requestedURLs.contains(assetURL))
    }

    @Test
    func builtInResolverRecoversFromCorruptCacheAndInvalidatesOnBundleReplacement() throws {
        let workingDirectory = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(workingDirectory) }
        let cacheURL = workingDirectory.appendingPathComponent("builtin-index-v1.json")
        let firstData = Data("first-built-in-image".utf8)
        let firstBundle = try makeFixtureBundle(
            in: workingDirectory,
            name: "First.bundle",
            version: "1",
            assetData: firstData
        )
        let resolver = IOSBuiltInAssetResolver(cacheURL: cacheURL, artifactEntryPath: ArtifactEntry.reactNative.path)
        resolver.use(bundle: firstBundle)
        let firstDestination = workingDirectory.appendingPathComponent("first.png")

        #expect(resolver.copyIfMatches(
            assetPath: "assets/image.png",
            expectedHash: try #require(sha256(firstData, in: workingDirectory)),
            destination: firstDestination.path
        ))
        try Data("{".utf8).write(to: cacheURL)
        let secondDestination = workingDirectory.appendingPathComponent("second.png")
        #expect(resolver.copyIfMatches(
            assetPath: "assets/image.png",
            expectedHash: try #require(sha256(firstData, in: workingDirectory)),
            destination: secondDestination.path
        ))

        let replacementData = Data("replacement-built-in-image".utf8)
        let replacementBundle = try makeFixtureBundle(
            in: workingDirectory,
            name: "Replacement.bundle",
            version: "2",
            assetData: replacementData
        )
        resolver.use(bundle: replacementBundle)
        let replacementDestination = workingDirectory.appendingPathComponent("replacement.png")
        #expect(resolver.copyIfMatches(
            assetPath: "assets/image.png",
            expectedHash: try #require(sha256(replacementData, in: workingDirectory)),
            destination: replacementDestination.path
        ))
        #expect(try Data(contentsOf: replacementDestination) == replacementData)
        let cachedPayload = try #require(
            JSONSerialization.jsonObject(with: Data(contentsOf: cacheURL)) as? [String: Any]
        )
        #expect((cachedPayload["packageIdentity"] as? String)?.contains("|2|") == true)
    }

    /// The index is written after the last copy and before the first download,
    /// also when staging fails half way.
    @Test(arguments: [false, true])
    func anInstallWritesTheIndexOfBuiltInFilesOnce(stagingFails: Bool) throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let image = Data("built-in-image".utf8)
        let bundle = try makeFixtureBundle(in: root, name: "Host.bundle", version: "1", assetData: image)
        try image.write(to: bundle.bundleURL.appendingPathComponent("assets/other.png"))
        let imageHash = try #require(sha256(image, in: root))
        let js = Data("new bundle".utf8)
        var assets = [
            "assets/image.png": imageHash, "assets/other.png": imageHash,
            "index.ios.bundle": try #require(sha256(js, in: root)),
        ]
        // A file cannot be staged below another file.
        if stagingFails { assets["assets/other.png/below.png"] = imageHash }
        let manifest = try makeManifestData(bundleId: "target", assets: assets)
        let manifestURL = URL(string: "https://example.com/manifest.json")!
        let cacheURL = root.appendingPathComponent("index.json")
        let resolver = RecordingArtifactFileResolver { path in
            // Asked for once the local files are staged.
            let index = try? String(data: Data(contentsOf: cacheURL), encoding: .utf8)
            #expect(index?.contains("image.png") == true && index?.contains("other.png") == true)
            return URL(string: "https://cdn.example.com/\(path)")!
        }
        let service = makeStorageService(
            documentsDirectory: root,
            downloadService: MappingDownloadService(contents: [
                manifestURL: manifest, URL(string: "https://cdn.example.com/index.ios.bundle")!: js,
            ]),
            builtInAssetResolver: IOSBuiltInAssetResolver(
                cacheURL: cacheURL, defaultBundle: { bundle }, artifactEntryPath: ArtifactEntry.reactNative.path
            )
        )
        var writtenWhileStaging = false

        let result = updateBundle(service, bundleId: "target", manifestURL: manifestURL,
            manifestHash: try #require(sha256(manifest, in: root)), assets: [:], fileResolver: resolver,
            progressHandler: {
                guard $0.progress > 0.15, $0.progress < 0.2 else { return }
                writtenWhileStaging = writtenWhileStaging || FileManager.default.fileExists(atPath: cacheURL.path)
            })

        #expect((result.failureError != nil) == stagingFails)
        #expect(!writtenWhileStaging)
        #expect(resolver.requests == (stagingFails ? [] : [["index.ios.bundle"]]))
        let index = try #require(String(data: Data(contentsOf: cacheURL), encoding: .utf8))
        #expect(index.contains("image.png") && index.contains("other.png"))
    }

    @Test(arguments: [(files: 39, reports: 39), (files: 40, reports: 20), (files: 59, reports: 30)])
    func stagingManyLocalFilesReportsProgressTwentyToThirtyTimes(files: Int, reports: Int) throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let data = Data("content".utf8)
        let hash = try #require(sha256(data, in: root))
        let paths = ["index.ios.bundle"] + (1..<files).map { "assets/\($0).png" }
        let manifest = try makeManifestData(
            bundleId: "target", assets: Dictionary(uniqueKeysWithValues: paths.map { ($0, hash) })
        )
        let manifestURL = URL(string: "https://example.com/manifest.json")!
        let service = makeStorageService(
            documentsDirectory: root, downloadService: MappingDownloadService(contents: [manifestURL: manifest]),
            builtInAssetResolver: MappingBuiltInAssetResolver(
                contents: Dictionary(uniqueKeysWithValues: paths.map { ($0, data) })
            )
        )
        var progress: [Double] = []

        let result = updateBundle(service, bundleId: "target", manifestURL: manifestURL,
            manifestHash: try #require(sha256(manifest, in: root)),
            assets: Dictionary(uniqueKeysWithValues: paths.map {
                ($0, ChangedAssetDescriptor(fileUrl: URL(string: "https://example.com/\($0)")!, fileHash: hash))
            }), progressHandler: { progress.append($0.progress) })

        #expect(result.failureError == nil)
        // The manifest's own download also ends at 0.15, so the first report is left out.
        let staging = progress.filter { $0 > 0.15 && $0 < 0.2 }
        #expect(staging.count == reports - 1)
        #expect(staging == staging.sorted())
    }

    @Test
    func builtInResolverUsesTheRegisteredBundleBeforeALaunch() throws {
        // A brownfield framework's native update check stages an update
        // before React Native passes the framework's bundle to a launch.
        let workingDirectory = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(workingDirectory) }
        let assetData = Data("framework-image".utf8)
        let frameworkBundle = try makeFixtureBundle(
            in: workingDirectory,
            name: "Framework.bundle",
            version: "1",
            assetData: assetData
        )
        let resolver = IOSBuiltInAssetResolver(
            cacheURL: workingDirectory.appendingPathComponent("builtin-index-v1.json"),
            defaultBundle: { frameworkBundle }, artifactEntryPath: ArtifactEntry.reactNative.path
        )
        let destination = workingDirectory.appendingPathComponent("destination.png")

        #expect(resolver.copyIfMatches(
            assetPath: "assets/image.png",
            expectedHash: try #require(sha256(assetData, in: workingDirectory)),
            destination: destination.path
        ))
        #expect(try Data(contentsOf: destination) == assetData)
    }

    @Test
    func diffCanReuseTheEmbeddedFileRegisteredAtLaunchUnderItsManifestEntry() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let data = Data("embedded runtime bytes".utf8)
        let bundle = try makeFixtureBundle(in: root, name: "Host.bundle", version: "1", assetData: data)
        let embedded = try #require(bundle.url(forResource: "main", withExtension: "jsbundle"))
        let resolver = IOSBuiltInAssetResolver(cacheURL: root.appendingPathComponent("index.json"), artifactEntryPath: "runtime.bin")
        resolver.use(bundle: bundle, embedded: embedded)
        let destination = root.appendingPathComponent("staged.bin")
        let bytes = try Data(contentsOf: embedded)
        #expect(resolver.copyIfMatches(assetPath: "runtime.bin", expectedHash: try #require(sha256(bytes, in: root)), destination: destination.path))
        #expect(try Data(contentsOf: destination) == bytes)
    }

    @Test
    func builtInResolverRejectsEscapingLogicalPath() throws {
        let workingDirectory = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(workingDirectory) }
        let fixtureBundle = try makeFixtureBundle(
            in: workingDirectory,
            name: "Fixture.bundle",
            version: "1",
            assetData: Data("image".utf8)
        )
        let resolver = IOSBuiltInAssetResolver(
            cacheURL: workingDirectory.appendingPathComponent("builtin-index-v1.json"), artifactEntryPath: ArtifactEntry.reactNative.path
        )
        resolver.use(bundle: fixtureBundle)

        #expect(resolver.copyIfMatches(
            assetPath: "../outside.png",
            expectedHash: "unused",
            destination: workingDirectory.appendingPathComponent("destination.png").path
        ) == false)
    }

    @Test
    func prepareLaunchRollsBackBundleWithMissingManifestAsset() throws {
        let workingDirectory = try makeWorkingDirectory()
        defer {
            cleanupWorkingDirectory(workingDirectory)
        }

        let service = makeStorageService(documentsDirectory: workingDirectory)
        let stableDirectory = try createBundleDirectory(
            documentsDirectory: workingDirectory,
            bundleId: "stable-bundle"
        )
        try writeBundle(in: stableDirectory, bundleFileName: "index.ios.bundle")
        try writeManifest(in: stableDirectory, bundleId: "stable-bundle")

        let stagingDirectory = try createBundleDirectory(
            documentsDirectory: workingDirectory,
            bundleId: "staging-bundle"
        )
        try writeBundle(in: stagingDirectory, bundleFileName: "index.ios.bundle")
        try writeManifest(
            in: stagingDirectory,
            bundleId: "staging-bundle",
            assetPaths: ["index.ios.bundle", "assets/missing.png"]
        )
        try writeMetadata(
            documentsDirectory: workingDirectory,
            BundleMetadata(
                isolationKey: testIsolationKey,
                stableBundleId: "stable-bundle",
                stagingBundleId: "staging-bundle",
                verificationPending: true
            )
        )

        let selection = service.prepareLaunch(bundle: .main, pendingRecovery: nil)

        #expect(selection.launchedBundleId == "stable-bundle")
        #expect(FileManager.default.fileExists(atPath: stagingDirectory.path) == false)
    }

    @Test
    func launchSealSelectsBundleWithoutCheckingEachFile() throws {
        let workingDirectory = try makeWorkingDirectory()
        defer {
            cleanupWorkingDirectory(workingDirectory)
        }

        let stableDirectory = try createBundleDirectory(
            documentsDirectory: workingDirectory,
            bundleId: "stable-bundle"
        )
        try writeBundle(in: stableDirectory, bundleFileName: "index.ios.bundle")
        let image = stableDirectory.appendingPathComponent("assets/logo.png")
        try FileManager.default.createDirectory(
            at: image.deletingLastPathComponent(),
            withIntermediateDirectories: true
        )
        try Data("png".utf8).write(to: image)
        try writeManifest(
            in: stableDirectory,
            bundleId: "stable-bundle",
            assetPaths: ["index.ios.bundle", "assets/logo.png"]
        )
        try writeMetadata(
            documentsDirectory: workingDirectory,
            BundleMetadata(
                isolationKey: testIsolationKey,
                stableBundleId: "stable-bundle",
                stagingBundleId: nil,
                verificationPending: false
            )
        )
        let seal = stableDirectory.appendingPathComponent(BundleFileStorageService.launchSealFilename)

        // The first launch checks every file the manifest names, then seals the directory.
        let first = makeStorageService(documentsDirectory: workingDirectory)
            .prepareLaunch(bundle: .main, pendingRecovery: nil)
        #expect(first.launchedBundleId == "stable-bundle")
        #expect(FileManager.default.fileExists(atPath: seal.path))

        // A later process reads the seal and the entry file, not each asset.
        try FileManager.default.removeItem(at: image)
        let next = makeStorageService(documentsDirectory: workingDirectory)
            .prepareLaunch(bundle: .main, pendingRecovery: nil)
        #expect(next.launchedBundleId == "stable-bundle")
        #expect(next.bundleURL?.lastPathComponent == "index.ios.bundle")
    }

    @Test
    func launchSealOfAnotherManifestFallsBackToFullCheck() throws {
        let workingDirectory = try makeWorkingDirectory()
        defer {
            cleanupWorkingDirectory(workingDirectory)
        }

        let stableDirectory = try createBundleDirectory(
            documentsDirectory: workingDirectory,
            bundleId: "stable-bundle"
        )
        try writeBundle(in: stableDirectory, bundleFileName: "index.ios.bundle")
        try writeManifest(in: stableDirectory, bundleId: "stable-bundle")
        try writeMetadata(
            documentsDirectory: workingDirectory,
            BundleMetadata(
                isolationKey: testIsolationKey,
                stableBundleId: "stable-bundle",
                stagingBundleId: nil,
                verificationPending: false
            )
        )
        let first = makeStorageService(documentsDirectory: workingDirectory)
            .prepareLaunch(bundle: .main, pendingRecovery: nil)
        #expect(first.launchedBundleId == "stable-bundle")

        // A replaced manifest naming a missing file invalidates the seal.
        try writeManifest(
            in: stableDirectory,
            bundleId: "stable-bundle",
            assetPaths: ["index.ios.bundle", "assets/missing.png"]
        )
        try FileManager.default.setAttributes(
            [.modificationDate: Date(timeIntervalSinceNow: 60)],
            ofItemAtPath: stableDirectory.appendingPathComponent("manifest.json").path
        )
        let next = makeStorageService(documentsDirectory: workingDirectory)
            .prepareLaunch(bundle: .main, pendingRecovery: nil)
        #expect(next.launchedBundleId == nil)
    }

    @Test
    func readingAnOtaAssetUsesTheRunningManifestsFiles() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let service = makeStorageService(documentsDirectory: root)
        for (id, bytes) in [("running", "old"), ("staged", "new")] {
            let directory = try createBundleDirectory(documentsDirectory: root, bundleId: id)
            let assets = directory.appendingPathComponent("assets")
            try FileManager.default.createDirectory(at: assets, withIntermediateDirectories: true)
            try Data(bytes.utf8).write(to: assets.appendingPathComponent("image.bmp"))
            try Data("unlisted".utf8).write(to: assets.appendingPathComponent("extra.bmp"))
            try writeManifest(in: directory, bundleId: id, assetPaths: ["assets/image.bmp"])
        }
        #expect(try service.readAsset(path: "assets/image.bmp", bundleId: "running", embedded: .main) == Data("old".utf8))
        #expect(try service.readAsset(path: "assets/image.bmp", bundleId: "staged", embedded: .main) == Data("new".utf8))
        #expect(throws: (any Error).self) { try service.readAsset(path: "assets/extra.bmp", bundleId: "running", embedded: .main) }
        #expect(throws: (any Error).self) { try service.readAsset(path: "assets/../image.bmp", bundleId: "running", embedded: .main) }
    }

    @Test
    func coldLaunchUsesTheConfiguredArtifactEntryAlongsideAnotherBundleAsset() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let entry = ArtifactEntry(path: "runtime.bin")
        let directory = try createBundleDirectory(documentsDirectory: root, bundleId: otaBundleId)
        try writeBundle(in: directory, bundleFileName: entry.path)
        try writeBundle(in: directory, bundleFileName: "resources.bundle")
        try writeManifest(in: directory, bundleId: otaBundleId, assetPaths: [entry.path, "resources.bundle"])
        try writeMetadata(documentsDirectory: root, BundleMetadata(isolationKey: testIsolationKey, stableBundleId: otaBundleId))

        let service = makeStorageService(documentsDirectory: root, artifactEntry: entry)
        let launch = service.prepareLaunch(bundle: .main, pendingRecovery: nil)
        #expect(launch.launchedBundleId == otaBundleId)
        #expect(launch.bundleURL?.lastPathComponent == entry.path)
    }

    @Test
    func aDeclaredManifestEntrySelectsOneExecutableAlongsideOtherBundleAssets() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let directory = try createBundleDirectory(documentsDirectory: root, bundleId: otaBundleId)
        let names = ["index.ios.bundle", "other.ios.bundle", "data.bin"]
        for name in names { try writeBundle(in: directory, bundleFileName: name) }
        try writeManifest(in: directory, bundleId: otaBundleId, assetPaths: names)
        let file = directory.appendingPathComponent("manifest.json")
        var manifest = try #require(try JSONSerialization.jsonObject(with: Data(contentsOf: file)) as? [String: Any])
        let service = makeStorageService(documentsDirectory: root)
        for invalid in ["missing.ios.bundle", "../index.ios.bundle", "data.bin"] {
            manifest["entryFile"] = invalid
            try JSONSerialization.data(withJSONObject: manifest).write(to: file)
            #expect(try service.findBundleFile(in: directory.path).get() == nil)
        }
        manifest["entryFile"] = names[0]
        try JSONSerialization.data(withJSONObject: manifest).write(to: file)
        #expect(try service.findBundleFile(in: directory.path).get() == directory.appendingPathComponent(names[0]).path)
    }

    @Test
    func getCachedBundleURLValidatesNestedManifestBundle() throws {
        let workingDirectory = try makeWorkingDirectory()
        defer {
            cleanupWorkingDirectory(workingDirectory)
        }

        let preferences = InMemoryPreferencesService()
        let service = makeStorageService(
            documentsDirectory: workingDirectory,
            preferences: preferences
        )
        let bundleDirectory = try createBundleDirectory(
            documentsDirectory: workingDirectory,
            bundleId: "nested-bundle"
        )
        let nestedDirectory = bundleDirectory.appendingPathComponent("dist", isDirectory: true)
        try FileManager.default.createDirectory(
            at: nestedDirectory,
            withIntermediateDirectories: true
        )
        try writeBundle(in: nestedDirectory, bundleFileName: "index.ios.bundle")
        try writeManifest(
            in: bundleDirectory,
            bundleId: "nested-bundle",
            assetPaths: ["dist/index.ios.bundle"]
        )
        let bundleURL = nestedDirectory.appendingPathComponent("index.ios.bundle")
        try preferences.setItem(bundleURL.path, forKey: "HotUpdaterBundleURL")
        try writeMetadata(
            documentsDirectory: workingDirectory,
            BundleMetadata(isolationKey: testIsolationKey, stableBundleId: "nested-bundle")
        )

        #expect(service.getCachedBundleURL() == bundleURL)
        #expect(service.getBundleId() == "nested-bundle")
    }

    @Test
    func preservesNestedBundlePathAfterDirectoryMove() throws {
        let workingDirectory = try makeWorkingDirectory()
        defer {
            cleanupWorkingDirectory(workingDirectory)
        }

        let service = makeStorageService(documentsDirectory: workingDirectory)
        let sourceDirectory = workingDirectory.appendingPathComponent("nested-bundle.tmp")
        let destinationDirectory = workingDirectory.appendingPathComponent("nested-bundle")
        let nestedDirectory = sourceDirectory.appendingPathComponent("dist", isDirectory: true)
        try FileManager.default.createDirectory(
            at: nestedDirectory,
            withIntermediateDirectories: true
        )
        try writeBundle(in: nestedDirectory, bundleFileName: "index.ios.bundle")
        let sourceBundleURL = nestedDirectory.appendingPathComponent("index.ios.bundle")

        let resolvedPath = try service.resolveBundlePathAfterMove(
            sourceBundleURL.path,
            from: sourceDirectory.path,
            to: destinationDirectory.path
        )

        #expect(
            resolvedPath == destinationDirectory
                .appendingPathComponent("dist/index.ios.bundle")
                .path
        )
    }

    @Test
    func aGuardedChannelResetKeepsTheChannelForAStaleSelection() throws {
        let workingDirectory = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(workingDirectory) }
        let service = makeStorageService(documentsDirectory: workingDirectory)
        let accept = { (generation: Int64, context: String) in
            service.acceptReleaseCatalog(
                catalogId: "project-a",
                scopeKey: "scope-pr-2",
                generation: generation,
                catalogHash: "hash-\(generation)",
                channel: "pr-2",
                selectionContextHash: context
            )
        }
        let reset = { (generation: Int64, context: String) in
            service.resetChannelIfSelectionCurrent(
                catalogId: "project-a",
                scopeKey: "scope-pr-2",
                generation: generation,
                catalogHash: "hash-\(generation)",
                channel: "pr-2",
                selectionContextHash: context
            )
        }
        #expect(accept(3, "context-3"))
        // A newer catalog of the channel arrives before the leave.
        #expect(accept(4, "context-4"))

        #expect(try reset(3, "context-3").get() == false)
        // Nothing was reset: the newer catalog's selection still stages.
        let kept = try #require(loadMetadata(documentsDirectory: workingDirectory))
        #expect(kept.currentSelectionContexts["project-a|scope-pr-2"] != nil)

        #expect(try reset(4, "context-4").get())
        let cleared = try #require(loadMetadata(documentsDirectory: workingDirectory))
        #expect(cleared.currentSelectionContexts.isEmpty)
    }

    @Test
    func acceptingTheSameCatalogAgainLeavesTheMetadataAlone() throws {
        let workingDirectory = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(workingDirectory) }
        var writes = 0
        let service = makeStorageService(
            documentsDirectory: workingDirectory,
            metadataWriter: { metadata, file in
                writes += 1
                return metadata.save(to: file)
            }
        )
        func accept(_ generation: Int64, _ context: String) -> Bool {
            service.acceptReleaseCatalog(
                catalogId: "project-a",
                scopeKey: "scope-production",
                generation: generation,
                catalogHash: "hash-\(generation)",
                channel: "production",
                selectionContextHash: context
            )
        }

        #expect(accept(1, "context-1"))
        let first = writes
        // Every launch's check sees the same catalog until a deploy.
        #expect(accept(1, "context-1"))
        #expect(accept(1, "context-1"))
        #expect(writes == first)

        // A new context or generation is stored.
        #expect(accept(1, "context-2"))
        #expect(writes == first + 1)
        #expect(accept(2, "context-2"))
        #expect(writes == first + 2)
        let metadata = try #require(loadMetadata(documentsDirectory: workingDirectory))
        #expect(metadata.highestSeenCatalogs["project-a|scope-production"]
            == CatalogHighWater(generation: 2, catalogHash: "hash-2"))
        #expect(metadata.currentSelectionContexts["project-a|scope-production"] == "production\ncontext-2")
    }

    @Test
    func catalogHighWaterRejectsReplayAndSurvivesChannelReset() throws {
        let workingDirectory = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(workingDirectory) }
        let service = makeStorageService(documentsDirectory: workingDirectory)

        #expect(service.acceptReleaseCatalog(
            catalogId: "project-a",
            scopeKey: "scope-production",
            generation: 2,
            catalogHash: "hash-2",
            channel: "production",
            selectionContextHash: "context-2"
        ))
        #expect(service.acceptReleaseCatalog(
            catalogId: "project-a",
            scopeKey: "scope-production",
            generation: 1,
            catalogHash: "hash-1",
            channel: "production",
            selectionContextHash: "context-1"
        ) == false)
        #expect(service.acceptReleaseCatalog(
            catalogId: "project-a",
            scopeKey: "scope-production",
            generation: 2,
            catalogHash: "different-hash",
            channel: "production",
            selectionContextHash: "context-2"
        ) == false)

        #expect(try service.resetChannel().get())
        let metadata = try #require(loadMetadata(documentsDirectory: workingDirectory))
        #expect(
            metadata.highestSeenCatalogs["project-a|scope-production"]
                == CatalogHighWater(generation: 2, catalogHash: "hash-2")
        )
        // A selection made before the reset no longer stages.
        #expect(service.isReleaseSelectionCurrent(
            catalogId: "project-a",
            scopeKey: "scope-production",
            generation: 2,
            catalogHash: "hash-2",
            channel: "production",
            selectionContextHash: "context-2"
        ) == false)
        // The same catalog, checked again, selects again.
        #expect(service.acceptReleaseCatalog(
            catalogId: "project-a",
            scopeKey: "scope-production",
            generation: 2,
            catalogHash: "hash-2",
            channel: "production",
            selectionContextHash: "context-2"
        ))
    }

    @Test
    func sameBundleAdoptionRefreshesReceiptWithoutChangingBytes() throws {
        let workingDirectory = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(workingDirectory) }
        let service = makeStorageService(documentsDirectory: workingDirectory)
        let bundleDirectory = try createBundleDirectory(
            documentsDirectory: workingDirectory,
            bundleId: "bundle-one"
        )
        try writeBundle(in: bundleDirectory, bundleFileName: "index.ios.bundle")
        try writeManifest(in: bundleDirectory, bundleId: "bundle-one")
        try writeMetadata(
            documentsDirectory: workingDirectory,
            BundleMetadata(
                isolationKey: testIsolationKey,
                stagingBundleId: "bundle-one",
                stagingSelection: releaseSelection(
                    releaseId: "release-one",
                    bundleId: "bundle-one",
                    generation: 1,
                    catalogHash: "hash-1",
                    selectionContextHash: "context-1"
                ),
                pendingSelectionTransition: PendingSelectionTransition(
                    fromReleaseId: "release-zero",
                    fromBundleId: "bundle-zero",
                    toReleaseId: "release-one",
                    toBundleId: "bundle-one"
                )
            )
        )
        #expect(service.acceptReleaseCatalog(
            catalogId: "project-a",
            scopeKey: "scope-production",
            generation: 2,
            catalogHash: "hash-2",
            channel: "production",
            selectionContextHash: "context-2"
        ))
        let nextSelection = releaseSelection(
            releaseId: "release-two",
            bundleId: "bundle-one",
            generation: 2,
            catalogHash: "hash-2",
            selectionContextHash: "context-2"
        )

        #expect(service.commitReleaseSelection(nextSelection))

        let metadata = try #require(loadMetadata(documentsDirectory: workingDirectory))
        #expect(FileManager.default.fileExists(atPath: bundleDirectory.path))
        #expect(metadata.stagingSelection?.releaseId == "release-two")
        #expect(metadata.stagingSelection?.generation == 2)
        #expect(metadata.verificationPending == false)
        // The launch reports the adopted Release as the one applied.
        #expect(metadata.pendingSelectionTransition?.toReleaseId == "release-two")
        #expect(metadata.pendingSelectionTransition?.fromReleaseId == "release-zero")
    }

    @Test
    func aSelectionCommittedWhileFirstContentArrivesKeepsTheLaunchVerified() throws {
        let workingDirectory = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(workingDirectory) }
        let race = LaunchCompletionRace(documentsDirectory: workingDirectory)

        // The commit read the metadata before first content and writes it after.
        let service = try race.run(
            pausesWrite: { $0.verificationPending && $0.stagingSelection?.releaseId == "release-two" },
            first: { #expect($0.commitReleaseSelection(race.newSelection)) },
            duringPause: { $0.markLaunchCompleted(bundleId: race.bundleId) }
        )

        let metadata = try #require(loadMetadata(documentsDirectory: workingDirectory))
        #expect(metadata.verificationPending == false)
        #expect(metadata.stagingSelection?.releaseId == "release-two")
        #expect(metadata.pendingSelectionTransition == nil)
        let report = service.notifyAppReady()
        #expect(report["status"] as? String == "UPDATE_APPLIED")
        #expect(report["fromReleaseId"] as? String == "release-zero")
        #expect(report["toReleaseId"] as? String == "release-two")
        #expect(report["toBundleId"] as? String == race.bundleId)

        // The next launch runs the bundle as verified and reports nothing new.
        let nextProcess = makeStorageService(documentsDirectory: workingDirectory)
        let selection = nextProcess.prepareLaunch(bundle: .main, pendingRecovery: nil)
        #expect(selection.launchedBundleId == race.bundleId)
        #expect(selection.shouldRollbackOnCrash == false)
        nextProcess.markLaunchCompleted(bundleId: race.bundleId)
        #expect(nextProcess.notifyAppReady()["status"] as? String == "UNCHANGED")
    }

    @Test
    func firstContentArrivingWhileASelectionCommitsKeepsTheSelection() throws {
        let workingDirectory = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(workingDirectory) }
        let race = LaunchCompletionRace(documentsDirectory: workingDirectory)

        // First content read the metadata before the commit and writes it after.
        let service = try race.run(
            pausesWrite: { !$0.verificationPending && $0.stagingSelection?.releaseId == "release-one" },
            first: { $0.markLaunchCompleted(bundleId: race.bundleId) },
            duringPause: { #expect($0.commitReleaseSelection(race.newSelection)) }
        )

        let metadata = try #require(loadMetadata(documentsDirectory: workingDirectory))
        #expect(metadata.verificationPending == false)
        #expect(metadata.stagingSelection?.releaseId == "release-two")
        #expect(metadata.stagingSelection?.generation == 2)
        #expect(metadata.pendingSelectionTransition == nil)
        #expect(service.notifyAppReady()["status"] as? String == "UPDATE_APPLIED")
    }

    @Test
    func aCommittedSelectionMakesAnotherScopesSelectionStale() throws {
        let workingDirectory = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(workingDirectory) }
        let service = makeStorageService(documentsDirectory: workingDirectory)
        let bundleDirectory = try createBundleDirectory(documentsDirectory: workingDirectory, bundleId: "bundle-one")
        try writeBundle(in: bundleDirectory, bundleFileName: "index.ios.bundle")
        try writeManifest(in: bundleDirectory, bundleId: "bundle-one")
        try writeMetadata(
            documentsDirectory: workingDirectory,
            BundleMetadata(isolationKey: testIsolationKey, stagingBundleId: "bundle-one")
        )
        #expect(service.acceptReleaseCatalog(catalogId: "project-a", scopeKey: "scope-production",
            generation: 1, catalogHash: "hash-1", channel: "production", selectionContextHash: "context-1"))
        #expect(service.acceptReleaseCatalog(catalogId: "project-a", scopeKey: "scope-beta",
            generation: 1, catalogHash: "hash-beta", channel: "beta", selectionContextHash: "context-beta"))
        let beta = PersistedSelection(
            kind: "BUNDLE",
            releaseId: "release-beta",
            bundleId: "bundle-one",
            catalogId: "project-a",
            scopeKey: "scope-beta",
            generation: 1,
            catalogHash: "hash-beta",
            channel: "beta",
            selectionContextHash: "context-beta"
        )

        #expect(service.commitReleaseSelection(beta))

        // A production check kept from before the beta commit no longer stages.
        #expect(service.isReleaseSelectionCurrent(catalogId: "project-a", scopeKey: "scope-production",
            generation: 1, catalogHash: "hash-1", channel: "production", selectionContextHash: "context-1") == false)
        #expect(service.isReleaseSelectionCurrent(catalogId: "project-a", scopeKey: "scope-beta",
            generation: 1, catalogHash: "hash-beta", channel: "beta", selectionContextHash: "context-beta"))
    }

    @Test
    func crashRestoresCompleteStableReceiptButRetainsNewerHighWater() throws {
        let workingDirectory = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(workingDirectory) }
        let service = makeStorageService(documentsDirectory: workingDirectory)
        let stableDirectory = try createBundleDirectory(
            documentsDirectory: workingDirectory,
            bundleId: "bundle-one"
        )
        try writeBundle(in: stableDirectory, bundleFileName: "index.ios.bundle")
        try writeManifest(in: stableDirectory, bundleId: "bundle-one")
        let stagingDirectory = try createBundleDirectory(
            documentsDirectory: workingDirectory,
            bundleId: "bundle-two"
        )
        try writeBundle(in: stagingDirectory, bundleFileName: "index.ios.bundle")
        try writeManifest(in: stagingDirectory, bundleId: "bundle-two")
        let stableSelection = releaseSelection(
            releaseId: "release-one",
            bundleId: "bundle-one",
            generation: 1,
            catalogHash: "hash-1",
            selectionContextHash: "context-1"
        )
        let stagingSelection = releaseSelection(
            releaseId: "release-two",
            bundleId: "bundle-two",
            generation: 2,
            catalogHash: "hash-2",
            selectionContextHash: "context-2"
        )
        try writeMetadata(
            documentsDirectory: workingDirectory,
            BundleMetadata(
                isolationKey: testIsolationKey,
                stableBundleId: "bundle-one",
                stagingBundleId: "bundle-two",
                stableSelection: stableSelection,
                stagingSelection: stagingSelection,
                verificationPending: true,
                pendingTransition: PendingBundleTransition(
                    fromBundleId: "bundle-one",
                    toBundleId: "bundle-two",
                    updateStrategy: .appVersion
                ),
                pendingSelectionTransition: PendingSelectionTransition(
                    fromReleaseId: "release-one",
                    fromBundleId: "bundle-one",
                    toReleaseId: "release-two",
                    toBundleId: "bundle-two"
                ),
                highestSeenCatalogs: [
                    "project-a|scope-production": CatalogHighWater(
                        generation: 2,
                        catalogHash: "hash-2"
                    ),
                ],
                currentSelectionContexts: [
                    "project-a|scope-production": "production\ncontext-2",
                ]
            )
        )

        let launch = service.prepareLaunch(
            bundle: .main,
            pendingRecovery: PendingCrashRecovery(
                launchedBundleId: "bundle-two",
                shouldRollback: true
            )
        )
        let report = service.notifyAppReady()
        let metadata = try #require(loadMetadata(documentsDirectory: workingDirectory))

        #expect(launch.launchedBundleId == "bundle-one")
        #expect(report["status"] as? String == "RECOVERED")
        #expect(report["fromReleaseId"] as? String == "release-two")
        #expect(report["toReleaseId"] as? String == "release-one")
        #expect(metadata.stagingSelection?.releaseId == "release-one")
        #expect(
            metadata.highestSeenCatalogs["project-a|scope-production"]
                == CatalogHighWater(generation: 2, catalogHash: "hash-2")
        )
        #expect(service.getCrashHistory().contains("bundle-two"))
    }

    @Test
    func appliesBsdiffPatchThroughSwiftPackageBridge() throws {
        let workingDirectory = try makeWorkingDirectory()
        defer {
            cleanupWorkingDirectory(workingDirectory)
        }

        let base = Data("console.log(\"base bundle\");\n".utf8)
        let expected = Data("console.log(\"patched bundle\");\n".utf8)
        let patch = try #require(Data(base64Encoded: bsdiffPatchFixtureBase64))

        let baseURL = workingDirectory.appendingPathComponent("base.bundle")
        let patchURL = workingDirectory.appendingPathComponent("patch.bsdiff")
        let outputURL = workingDirectory.appendingPathComponent("output.bundle")

        try base.write(to: baseURL)
        try patch.write(to: patchURL)

        let applied = hotUpdaterApplyBsdiffPatch(
            patchPath: patchURL.path,
            basePath: baseURL.path,
            outputPath: outputURL.path
        )

        #expect(applied)
        #expect(try Data(contentsOf: outputURL) == expected)
        let expectedHash = try #require(HashUtils.calculateSHA256(fileURL: outputURL))
        let baseHash = try #require(HashUtils.calculateSHA256(fileURL: baseURL))
        #expect(HashUtils.verifyHash(fileURL: outputURL, expectedHash: expectedHash))
        #expect(HashUtils.verifyHash(fileURL: outputURL, expectedHash: baseHash) == false)
    }

    @Test
    func appliesBrotliPatch() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        // Both the patch and its decompressed blocks exceed the reader's 64 KB buffers.
        let base = deterministicNoise(count: 200_000, seed: 1)
        let largeTarget = Data(base.prefix(150_000).map { $0 &+ 1 }) + deterministicNoise(count: 170_000, seed: 2)
        for (base, target) in [
            (Data("base bundle".utf8), Data("patched bundle".utf8)),
            (Data("base bundle".utf8), Data()),
            (base, largeTarget),
        ] {
            let patch = try makeBrotliPatch(from: base, to: target)
            #expect(try applyPatch(patch, to: base, algorithm: .brotli, in: root) == target)
        }
    }

    @Test
    func rejectsDamagedBrotliPatch() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let base = deterministicNoise(count: 100_000, seed: 1)
        let patch = try makeBrotliPatch(from: base, to: deterministicNoise(count: 200_000, seed: 2))
        let header = patch.prefix(24)
        let bzip2Patch = try #require(Data(base64Encoded: bsdiffPatchFixtureBase64))

        for damaged in [
            Data(),
            patch.prefix(10),
            header,
            patch.prefix(patch.count / 2),
            header + Data(repeating: 0xFF, count: 1000),
            // The blocks end before the size in the header is reached.
            header + (try brotliCompress(Data(count: 24))),
            Data("ENDSLEY/BSDIFF42".utf8) + patch.dropFirst(16),
            bzip2Patch,
        ] {
            #expect(try applyPatch(Data(damaged), to: base, algorithm: .brotli, in: root) == nil)
        }
        #expect(try applyPatch(patch, to: base, algorithm: .bzip2, in: root) == nil)
    }

    @Test
    func rejectsInvalidBsdiffPatchThroughSwiftPackageBridge() throws {
        let workingDirectory = try makeWorkingDirectory()
        defer {
            cleanupWorkingDirectory(workingDirectory)
        }

        let baseURL = workingDirectory.appendingPathComponent("base.bundle")
        let patchURL = workingDirectory.appendingPathComponent("invalid.bsdiff")
        let outputURL = workingDirectory.appendingPathComponent("output.bundle")

        try Data("console.log(\"base bundle\");\n".utf8).write(to: baseURL)
        try Data("not-a-bsdiff-patch".utf8).write(to: patchURL)

        let applied = hotUpdaterApplyBsdiffPatch(
            patchPath: patchURL.path,
            basePath: baseURL.path,
            outputPath: outputURL.path
        )

        #expect(applied == false)
        #expect(FileManager.default.fileExists(atPath: outputURL.path) == false)
    }
    @Test(arguments: ["missing", "mismatch", "extra", "missing-original"])
    func rejectsInconsistentDescriptorMapEvenWhenBuiltinMatches(kind: String) throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let bytes = Data("target hermes".utf8)
        let hash = try #require(sha256(bytes, in: root))
        let manifest = try makeManifestData(bundleId: "target", assets: ["index.ios.bundle": hash])
        let manifestURL = URL(string: "https://example.com/manifest.json")!
        let fileURL = URL(string: "https://example.com/index.ios.bundle")!
        let downloads = MappingDownloadService(contents: [manifestURL: manifest])
        let service = makeStorageService(documentsDirectory: root, downloadService: downloads,
            builtInAssetResolver: MappingBuiltInAssetResolver(contents: ["index.ios.bundle": bytes]))
        var descriptors = ["index.ios.bundle": ChangedAssetDescriptor(fileUrl: fileURL, fileHash: hash)]
        switch kind {
        case "missing": descriptors = [:]
        case "mismatch": descriptors["index.ios.bundle"] = ChangedAssetDescriptor(fileUrl: fileURL, fileHash: String(repeating: "0", count: 64))
        case "missing-original": descriptors["index.ios.bundle"] = ChangedAssetDescriptor(fileUrl: nil, fileHash: hash)
        default: descriptors["extra.png"] = ChangedAssetDescriptor(fileUrl: fileURL, fileHash: hash)
        }
        let result = updateBundle(service, bundleId: "target", manifestURL: manifestURL,
            manifestHash: try #require(sha256(manifest, in: root)), assets: descriptors)
        #expect(result.failureError != nil, "inconsistent descriptor maps must fail closed")
        #expect(updateFailure(of: result) == UpdateFailure.invalidResponse.with(resource: .manifest))
        #expect(loadMetadata(documentsDirectory: root)?.stagingBundleId == nil)
    }

    @Test
    func resumesVerifiedStagingAssetAfterInterruption() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let bytes = Data("completed before process termination".utf8)
        let hash = try #require(sha256(bytes, in: root))
        let manifest = try makeManifestData(bundleId: "target", assets: ["index.ios.bundle": hash])
        let manifestURL = URL(string: "https://example.com/manifest.json")!
        let fileURL = URL(string: "https://example.com/index.ios.bundle")!
        let tmp = root.appendingPathComponent("bundle-store/target.tmp")
        try FileManager.default.createDirectory(at: tmp, withIntermediateDirectories: true)
        try bytes.write(to: tmp.appendingPathComponent("index.ios.bundle"))
        // The retry can retrieve the manifest, but must reuse the already verified file.
        let downloads = MappingDownloadService(contents: [manifestURL: manifest])
        let service = makeStorageService(documentsDirectory: root, downloadService: downloads,
            builtInAssetResolver: MappingBuiltInAssetResolver(contents: [:]))
        let result = updateBundle(service, bundleId: "target", manifestURL: manifestURL,
            manifestHash: try #require(sha256(manifest, in: root)),
            assets: ["index.ios.bundle": ChangedAssetDescriptor(fileUrl: fileURL, fileHash: hash)])
        #expect(result.failureError == nil, "reuse completed staging bytes after rechecking their target hash")
        #expect((try? result.get()) == UpdateDelivery(method: .manifest, patchFallback: false))
        #expect(downloads.requestedURLs == [manifestURL])
    }

    @Test
    func repairsCorruptPreviouslyInstalledTargetBeforeActivation() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let bytes = Data("verified target".utf8)
        let hash = try #require(sha256(bytes, in: root))
        let manifest = try makeManifestData(bundleId: "target", assets: ["index.ios.bundle": hash])
        let target = try createBundleDirectory(documentsDirectory: root, bundleId: "target")
        try manifest.write(to: target.appendingPathComponent("manifest.json"))
        try Data("CORRUPT".utf8).write(to: target.appendingPathComponent("index.ios.bundle"))
        let manifestURL = URL(string: "https://example.com/manifest.json")!
        let fileURL = URL(string: "https://example.com/index.ios.bundle")!
        let downloads = MappingDownloadService(contents: [manifestURL: manifest, fileURL: bytes])
        let service = makeStorageService(documentsDirectory: root, downloadService: downloads,
            builtInAssetResolver: MappingBuiltInAssetResolver(contents: [:]))
        let result = updateBundle(service, bundleId: "target", manifestURL: manifestURL,
            manifestHash: try #require(sha256(manifest, in: root)),
            assets: ["index.ios.bundle": ChangedAssetDescriptor(fileUrl: fileURL, fileHash: hash)])
        #expect(result.failureError == nil)
        #expect(try Data(contentsOf: target.appendingPathComponent("index.ios.bundle")) == bytes,
            "cached target bytes must be verified/repaired before staging")
    }

    /// The running bundle's file holds the target's bytes, so a copy of it would
    /// pass: only the manifest beside it tells it apart.
    @Test
    func theRunningBundlesManifestPicksTheFilesToCopy() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let target = ["index.ios.bundle": Data("bundle-2".utf8), "assets/same.png": Data("same".utf8)]
        let hashes = try target.mapValues { try #require(sha256($0, in: root)) }
        let manifest = try makeManifestData(bundleId: "target", assets: hashes)
        let current = try createBundleDirectory(documentsDirectory: root, bundleId: "current")
        try FileManager.default.createDirectory(
            at: current.appendingPathComponent("assets"), withIntermediateDirectories: true
        )
        for (path, bytes) in target { try bytes.write(to: current.appendingPathComponent(path)) }
        let oldHash = try #require(sha256(Data("bundle-1".utf8), in: root))
        try makeManifestData(bundleId: "current", assets: hashes.merging(["index.ios.bundle": oldHash]) { $1 })
            .write(to: current.appendingPathComponent("manifest.json"))
        try writeMetadata(documentsDirectory: root,
            BundleMetadata(isolationKey: testIsolationKey, stableBundleId: "current"))
        let preferences = InMemoryPreferencesService()
        try preferences.setItem(current.appendingPathComponent("index.ios.bundle").path, forKey: "HotUpdaterBundleURL")
        let manifestURL = URL(string: "https://example.com/manifest.json")!
        let bundleURL = URL(string: "https://example.com/index.ios.bundle")!
        let downloads = MappingDownloadService(contents: [
            manifestURL: manifest, bundleURL: target["index.ios.bundle"]!,
        ])
        let service = makeStorageService(documentsDirectory: root,
            preferences: preferences, downloadService: downloads,
            builtInAssetResolver: MappingBuiltInAssetResolver(contents: [:]))

        let result = updateBundle(service, bundleId: "target", manifestURL: manifestURL,
            manifestHash: try #require(sha256(manifest, in: root)),
            assets: hashes.reduce(into: [:]) {
                $0[$1.key] = ChangedAssetDescriptor(
                    fileUrl: URL(string: "https://example.com/\($1.key)")!, fileHash: $1.value
                )
            })

        #expect(result.failureError == nil)
        #expect(downloads.requestedURLs == [manifestURL, bundleURL])
    }

    /// A file needs its own signature, however it got into the new bundle.
    @Test(arguments: ["downloaded", "built in", "current bundle", "patched"], [true, false])
    func aSignedAppRefusesAFileWithAnotherFilesSignature(source: String, isOwnSignature: Bool) throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let store = root.appendingPathComponent("hot-updater-instances/signed/bundle-store")
        let manifest = isOwnSignature ? signedManifest : manifestWithAnotherFilesSignature
        let manifestURL = URL(string: "https://example.com/manifest.json")!
        let fileURL = URL(string: "https://example.com/index.ios.bundle")!
        let patchURL = URL(string: "https://example.com/index.ios.bundle.bsdiff")!
        let base = Data("console.log(\"base bundle\");\n".utf8)
        let patch = try #require(Data(base64Encoded: bsdiffPatchFixtureBase64))
        let preferences = InMemoryPreferencesService()
        if source == "current bundle" || source == "patched" {
            let content = source == "patched" ? base : signedContent
            let current = store.appendingPathComponent("current")
            try FileManager.default.createDirectory(at: current, withIntermediateDirectories: true)
            try content.write(to: current.appendingPathComponent("index.ios.bundle"))
            try makeManifestData(bundleId: "current", assets: ["index.ios.bundle": try #require(sha256(content, in: root))])
                .write(to: current.appendingPathComponent("manifest.json"))
            try preferences.setItem(current.appendingPathComponent("index.ios.bundle").path, forKey: "HotUpdaterBundleURL")
        }
        let downloads = MappingDownloadService(contents: [
            manifestURL: Data(manifest.json.utf8), fileURL: signedContent, patchURL: patch,
        ])
        let service = makeStorageService(
            documentsDirectory: root, preferences: preferences, downloadService: downloads,
            builtInAssetResolver: MappingBuiltInAssetResolver(
                contents: source == "built in" ? ["index.ios.bundle": signedContent] : [:]
            ),
            instance: try HotUpdaterInstanceEnvironment(
                runtimeName: "signed", bundle: .main, channel: "production", publicKey: signedManifestPublicKey
            )
        )

        let result = updateBundle(service, bundleId: "target", manifestURL: manifestURL,
            manifestHash: "sig:" + manifest.signature,
            assets: ["index.ios.bundle": ChangedAssetDescriptor(
                fileUrl: fileURL, fileHash: try #require(sha256(signedContent, in: root)),
                patch: source != "patched" ? nil : BsdiffPatchDescriptor(
                    algorithm: "bsdiff", baseBundleId: "current", baseFileHash: try #require(sha256(base, in: root)),
                    patchFileHash: try #require(sha256(patch, in: root)), patchUrl: patchURL
                )
            )])

        #expect(updateFailure(of: result)?.reason == (isOwnSignature ? nil : .signature))
        #expect(updateFailure(of: result)?.resource == (isOwnSignature ? nil : source == "patched" ? .patch : .file))
        let installed = store.appendingPathComponent("target/index.ios.bundle")
        #expect((try? Data(contentsOf: installed)) == (isOwnSignature ? signedContent : nil))
        if isOwnSignature {
            let file = ["downloaded": fileURL, "patched": patchURL][source]
            #expect(downloads.requestedURLs == [manifestURL] + (file.map { [$0] } ?? []))
        }
    }

    @Test(arguments: [true, false])
    func recoveringAnInterruptedInstallStillChecksEachFilesSignature(isOwnSignature: Bool) throws {
        let manifest = isOwnSignature ? signedManifest : manifestWithAnotherFilesSignature
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let store = root.appendingPathComponent("hot-updater-instances/signed/bundle-store")
        let interrupted = store.appendingPathComponent("target")
        try FileManager.default.createDirectory(at: interrupted, withIntermediateDirectories: true)
        try Data(manifest.json.utf8).write(to: interrupted.appendingPathComponent("manifest.json"))
        try signedContent.write(to: interrupted.appendingPathComponent("index.ios.bundle"))
        let backup = store.appendingPathComponent("target.install-backup")
        try FileManager.default.copyItem(at: interrupted, to: backup)
        try Data().write(to: backup.appendingPathComponent("from-backup"))
        let service = makeStorageService(
            documentsDirectory: root, downloadService: MappingDownloadService(contents: [:]),
            instance: try HotUpdaterInstanceEnvironment(
                runtimeName: "signed", bundle: .main, channel: "production", publicKey: signedManifestPublicKey
            )
        )

        // Recovery comes first, whether or not the install then succeeds.
        _ = updateBundle(service, bundleId: "target",
            manifestURL: URL(string: "https://example.com/manifest.json")!,
            manifestHash: "sig:" + manifest.signature, assets: [:])

        let isBackupRestored = FileManager.default.fileExists(
            atPath: interrupted.appendingPathComponent("from-backup").path
        )
        #expect(isBackupRestored == !isOwnSignature)
        #expect(!FileManager.default.fileExists(atPath: backup.path))
    }

    @Test
    func progressCountsOnlyNetworkAssets() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let bytes = Data("target hermes".utf8)
        let image = Data("embedded image".utf8)
        let hash = try #require(sha256(bytes, in: root))
        let imageHash = try #require(sha256(image, in: root))
        let manifest = try makeManifestData(bundleId: "target", assets: ["index.ios.bundle": hash, "assets/image.png": imageHash])
        let manifestURL = URL(string: "https://example.com/manifest.json")!
        let fileURL = URL(string: "https://example.com/index.ios.bundle")!
        let imageURL = URL(string: "https://example.com/image.png")!
        let downloads = MappingDownloadService(contents: [manifestURL: manifest, fileURL: bytes])
        let service = makeStorageService(documentsDirectory: root, downloadService: downloads,
            builtInAssetResolver: MappingBuiltInAssetResolver(contents: ["assets/image.png": image]))
        let done = DispatchSemaphore(value: 0)
        var payloads: [UpdateProgressPayload] = []
        service.updateBundle(bundleId: "target", manifestUrl: manifestURL,
            manifestFileHash: try #require(sha256(manifest, in: root)),
            assets: ["index.ios.bundle": ChangedAssetDescriptor(fileUrl: fileURL, fileHash: hash),
                     "assets/image.png": ChangedAssetDescriptor(fileUrl: imageURL, fileHash: imageHash)],
            progressHandler: { payloads.append($0) }, completion: { result in
                if case .failure(let error) = result { Issue.record("unexpected failure: \(error)") }
                done.signal()
            })
        #expect(done.wait(timeout: .now() + 5) == .success)
        #expect(downloads.requestedURLs == [manifestURL, fileURL])
        #expect(payloads.last?.details?.totalFilesCount == 1,
            "locally reused files must not count as downloads")
    }

    @Test
    func freshOriginalInstallControl() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let bytes = Data("fresh original".utf8)
        let hash = try #require(sha256(bytes, in: root))
        let manifest = try makeManifestData(bundleId: "target", assets: ["index.ios.bundle": hash])
        let manifestURL = URL(string: "https://example.com/manifest.json")!
        let fileURL = URL(string: "https://example.com/index.ios.bundle")!
        let downloads = MappingDownloadService(contents: [manifestURL: manifest, fileURL: bytes])
        let service = makeStorageService(documentsDirectory: root, downloadService: downloads,
            builtInAssetResolver: MappingBuiltInAssetResolver(contents: [:]))
        let result = updateBundle(service, bundleId: "target", manifestURL: manifestURL,
            manifestHash: try #require(sha256(manifest, in: root)),
            assets: ["index.ios.bundle": ChangedAssetDescriptor(fileUrl: fileURL, fileHash: hash)])
        #expect(result.failureError == nil)
        #expect((try? result.get()) == UpdateDelivery(method: .manifest, patchFallback: false))
        #expect(try Data(contentsOf: root.appendingPathComponent("bundle-store/target/index.ios.bundle")) == bytes)
    }
    @Test
    func independentOriginalDownloadsOverlap() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let paths = ["index.ios.bundle"] + (0..<24).map { "assets/\($0).png" }
        let bytes = Data("target bytes".utf8)
        let hash = try #require(sha256(bytes, in: root))
        let hashes = Dictionary(uniqueKeysWithValues: paths.map { ($0, hash) })
        let manifest = try makeManifestData(bundleId: "target", assets: hashes)
        let manifestURL = URL(string: "https://example.com/manifest.json")!
        var contents = Dictionary(uniqueKeysWithValues: paths.map { (URL(string: "https://example.com/\($0)")!, bytes) })
        contents[manifestURL] = manifest
        let downloads = DelayedAuditDownloadService(contents: contents)
        let service = makeStorageService(documentsDirectory: root, downloadService: downloads,
            builtInAssetResolver: MappingBuiltInAssetResolver(contents: [:]))
        let result = updateBundle(service, bundleId: "target", manifestURL: manifestURL,
            manifestHash: try #require(sha256(manifest, in: root)),
            assets: Dictionary(uniqueKeysWithValues: paths.map { path in
                (path, ChangedAssetDescriptor(fileUrl: URL(string: "https://example.com/\(path)")!, fileHash: hash))
            }))
        #expect(result.failureError == nil)
        #expect(downloads.maximumConcurrentAssets <= 16)
        #expect(downloads.maximumConcurrentAssets > 4,
            "Independent downloads must overlap within the fixed concurrency limit")
    }

    @Test
    func installsArchiveWithinFullNetworkTarOverheadAllowance() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let longPath = "assets/" + String(repeating: "nested/", count: 15) + "image.png"
        let files = [
            "index.ios.bundle": Data("archive bundle".utf8),
            longPath: Data("archive image".utf8),
        ]
        let tar = try makeTar(files: files)
        let archive = try brotliCompress(tar)
        let archiveHash = try #require(sha256(archive, in: root))
        let manifest = try makeArchiveManifestData(
            bundleId: "target",
            files: files,
            archiveHash: archiveHash,
            archiveByteSize: archive.count,
            tarByteSize: tar.count,
            originalDownloadByteSize: max(0, (archive.count - 1) / files.count)
        )
        let manifestURL = URL(string: "https://example.com/manifest.json")!
        let archiveURL = URL(string: "https://example.com/bundle.tar.br")!
        let fileURLs = Dictionary(uniqueKeysWithValues: files.keys.map {
            ($0, URL(string: "https://example.com/files/\($0)")!)
        })
        let downloads = MappingDownloadService(contents: [
            manifestURL: manifest,
            archiveURL: archive,
        ])
        let service = makeStorageService(
            documentsDirectory: root,
            downloadService: downloads,
            builtInAssetResolver: MappingBuiltInAssetResolver(contents: [:])
        )
        let completed = DispatchSemaphore(value: 0)
        var result: Result<UpdateDelivery, Error> = .failure(BundleStorageError.unknown(nil))
        var live: [[String: Any]] = []
        var payloads: [UpdateProgressPayload] = []
        service.updateBundle(
            bundleId: "target",
            manifestUrl: manifestURL,
            manifestFileHash: try #require(sha256(manifest, in: root)),
            archiveUrl: archiveURL,
            assets: Dictionary(uniqueKeysWithValues: files.map { path, data in
                (path, ChangedAssetDescriptor(
                    fileUrl: fileURLs[path]!,
                    fileHash: try! #require(sha256(data, in: root))
                ))
            }),
            progressHandler: { payload in
                payloads.append(payload)
                if let json = service.getInstallProgress(),
                   let snapshot = try? JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any] {
                    live.append(snapshot)
                }
            },
            completion: { value in result = value; completed.signal() }
        )
        #expect(completed.wait(timeout: .now() + 5) == .success)
        if case .failure(let error) = result { Issue.record("archive install failed: \(error)") }
        #expect((try? result.get()) == UpdateDelivery(method: .archive, patchFallback: false))
        #expect(downloads.requestedURLs == [manifestURL, archiveURL])
        #expect(live.contains { $0["phase"] as? String == "downloading" && $0["totalBytes"] as? Int == archive.count })
        #expect(live.contains { $0["phase"] as? String == "staging" })
        #expect(service.getInstallProgress() == nil)
        let installed = root.appendingPathComponent("bundle-store/target")
        for (path, data) in files {
            #expect(try Data(contentsOf: installed.appendingPathComponent(path)) == data)
        }
        #expect(try Data(contentsOf: installed.appendingPathComponent("manifest.json")) == manifest)
        #expect(payloads.last?.details?.totalFilesCount == 1)
        #expect(payloads.last?.details?.completedFilesCount == 1)
        #expect(payloads.last?.details?.files.first?.path == "bundle.tar.br")
    }

    @Test
    func archiveBackupCleanupFailureKeepsPromotedArchive() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let files = [
            "index.ios.bundle": Data("archive bundle".utf8),
            "assets/image.png": Data("archive image".utf8),
        ]
        let tar = try makeTar(files: files)
        let archive = try brotliCompress(tar)
        let manifest = try makeArchiveManifestData(
            bundleId: "target",
            files: files,
            archiveHash: try #require(sha256(archive, in: root)),
            archiveByteSize: archive.count,
            tarByteSize: tar.count,
            originalDownloadByteSize: 4096
        )
        let manifestURL = URL(string: "https://example.com/manifest.json")!
        let archiveURL = URL(string: "https://example.com/bundle.tar.br")!
        let downloads = MappingDownloadService(contents: [
            manifestURL: manifest,
            archiveURL: archive,
        ])
        let fileSystem = FailingArchiveBackupRemovalFileSystemService(
            documentsDirectory: root
        )
        let service = makeStorageService(
            documentsDirectory: root,
            fileSystem: fileSystem,
            downloadService: downloads
        )
        let result = updateBundle(
            service,
            bundleId: "target",
            manifestURL: manifestURL,
            manifestHash: try #require(sha256(manifest, in: root)),
            archiveURL: archiveURL,
            assets: Dictionary(uniqueKeysWithValues: files.map { path, data in
                (path, ChangedAssetDescriptor(
                    fileUrl: URL(string: "https://example.com/files/\(path)")!,
                    fileHash: try! #require(sha256(data, in: root))
                ))
            })
        )
        if case .failure(let error) = result { Issue.record("archive install failed: \(error)") }
        #expect(downloads.requestedURLs == [manifestURL, archiveURL])
        let installed = root.appendingPathComponent("bundle-store/target")
        for (path, data) in files {
            #expect(try Data(contentsOf: installed.appendingPathComponent(path)) == data)
        }
        #expect(fileSystem.didFailBackupRemoval)
    }

    @Test
    func artifactProtocolV2AsksOnlyForTheFilesItDownloadsInRequestsOf100() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        var reused: [String: Data] = [:]
        for index in 0..<10 {
            reused["assets/reused\(index).png"] = Data("reused\(index)".utf8)
        }
        var changed: [String: Data] = ["index.ios.bundle": Data("bundle".utf8)]
        for index in 0..<149 {
            changed["assets/changed\(index).png"] = Data("changed\(index)".utf8)
        }
        let files = reused.merging(changed) { current, _ in current }
        let manifest = try makeManifestData(
            bundleId: "target",
            assets: try files.mapValues { try #require(sha256($0, in: root)) }
        )
        let manifestURL = URL(string: "https://example.com/manifest.json")!
        var contents = [manifestURL: manifest]
        for (path, data) in changed {
            contents[URL(string: "https://cdn.example.com/\(path)")!] = data
        }
        let downloads = MappingDownloadService(contents: contents)
        let resolver = RecordingArtifactFileResolver()
        let service = makeStorageService(
            documentsDirectory: root,
            downloadService: downloads,
            builtInAssetResolver: MappingBuiltInAssetResolver(contents: reused)
        )

        let result = updateBundle(
            service,
            bundleId: "target",
            manifestURL: manifestURL,
            manifestHash: try #require(sha256(manifest, in: root)),
            assets: [:],
            fileResolver: resolver
        )

        if case .failure(let error) = result { Issue.record("install failed: \(error)") }
        #expect(resolver.requests.map(\.count).sorted() == [50, 100])
        #expect(Set(resolver.requests.flatMap { $0 }) == Set(changed.keys))
        #expect(Set(downloads.requestedURLs) == Set([manifestURL] + changed.keys.map {
            URL(string: "https://cdn.example.com/\($0)")!
        }))
        let installed = root.appendingPathComponent("bundle-store/target")
        #expect(try Data(contentsOf: installed.appendingPathComponent("assets/changed148.png")) == changed["assets/changed148.png"])
        #expect(try Data(contentsOf: installed.appendingPathComponent("assets/reused3.png")) == reused["assets/reused3.png"])
    }

    @Test
    func artifactProtocolV2SendsFourFilesRequestsAtATime() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        var files: [String: Data] = ["index.ios.bundle": Data("bundle".utf8)]
        for index in 0..<549 {
            files["assets/changed\(index).png"] = Data("changed\(index)".utf8)
        }
        let manifest = try makeManifestData(
            bundleId: "target",
            assets: try files.mapValues { try #require(sha256($0, in: root)) }
        )
        let manifestURL = URL(string: "https://example.com/manifest.json")!
        var contents = [manifestURL: manifest]
        for (path, data) in files {
            contents[URL(string: "https://cdn.example.com/\(path)")!] = data
        }
        let resolver = MeetingArtifactFileResolver(expected: 4)
        let service = makeStorageService(
            documentsDirectory: root,
            downloadService: MappingDownloadService(contents: contents),
            builtInAssetResolver: MappingBuiltInAssetResolver(contents: [:])
        )

        let result = updateBundle(
            service,
            bundleId: "target",
            manifestURL: manifestURL,
            manifestHash: try #require(sha256(manifest, in: root)),
            assets: [:],
            fileResolver: resolver
        )

        if case .failure(let error) = result { Issue.record("install failed: \(error)") }
        #expect(resolver.mostOpen == 4)
    }

    @Test(arguments: [nil, "file:///tmp/payload"])
    func artifactProtocolV2SendsNoMoreFilesRequestsAfterOneFails(badURL: String?) throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        var assets = ["index.ios.bundle": String(repeating: "b", count: 64)]
        for index in 0..<599 {
            assets["assets/changed\(index).png"] = String(repeating: "a", count: 64)
        }
        let manifest = try makeManifestData(bundleId: "target", assets: assets)
        let manifestURL = URL(string: "https://example.com/manifest.json")!
        let resolver = FirstFailingArtifactFileResolver(badURL: badURL)
        let service = makeStorageService(
            documentsDirectory: root,
            downloadService: MappingDownloadService(contents: [manifestURL: manifest]),
            builtInAssetResolver: MappingBuiltInAssetResolver(contents: [:])
        )

        let result = updateBundle(
            service,
            bundleId: "target",
            manifestURL: manifestURL,
            manifestHash: try #require(sha256(manifest, in: root)),
            assets: [:],
            fileResolver: resolver
        )

        let failure = (result.failureError as? UpdateFailureError)?.failure
        #expect(failure?.reason == (badURL == nil ? .network : .invalidResponse))
        #expect(failure?.resource == .file)
        #expect(resolver.requests == 4)
    }

    @Test(arguments: [
        (hasImage: false, patchWorks: true, base: "base", asked: []),
        (hasImage: false, patchWorks: false, base: "base", asked: [["index.ios.bundle"]]),
        (hasImage: false, patchWorks: true, base: "other", asked: [["index.ios.bundle"]]),
        // The image needs a request anyway, so the bundle's URL comes with it.
        (hasImage: true, patchWorks: true, base: "base", asked: [["assets/image.png", "index.ios.bundle"]]),
        (hasImage: true, patchWorks: false, base: "base", asked: [["assets/image.png", "index.ios.bundle"]]),
    ] as [(Bool, Bool, String, [[String]])])
    func artifactProtocolV2WithOnlyAPatchAsksForAURLOnlyWhenThePatchCannotBeUsed(
        hasImage: Bool, patchWorks: Bool, base: String, asked: [[String]]
    ) throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let imagePath = "assets/image.png"
        let image = Data("image".utf8)
        let fixture = try makePatchFixture(in: root, extraTargetFiles: hasImage ? [imagePath: image] : [:])
        let patch = patchWorks ? fixture.patch : Data("not a bsdiff patch".utf8)
        let offered = try #require(fixture.assets["index.ios.bundle"]?.patch)
        let resolver = RecordingArtifactFileResolver()
        let service = makeStorageService(
            documentsDirectory: root,
            preferences: fixture.preferences,
            downloadService: MappingDownloadService(contents: [
                fixture.manifestURL: fixture.manifest,
                fixture.patchURL: patch,
                URL(string: "https://cdn.example.com/assets/image.png")!: image,
                URL(string: "https://cdn.example.com/index.ios.bundle")!: fixture.target,
            ]),
            builtInAssetResolver: MappingBuiltInAssetResolver(contents: [:])
        )

        let result = updateBundle(
            service,
            bundleId: "target",
            manifestURL: fixture.manifestURL,
            manifestHash: fixture.manifestHash,
            assets: ["index.ios.bundle": ChangedAssetDescriptor(fileUrl: nil, fileHash: "", patch: BsdiffPatchDescriptor(
                algorithm: offered.algorithm, baseBundleId: base, baseFileHash: offered.baseFileHash,
                patchFileHash: try #require(sha256(patch, in: root)), patchUrl: offered.patchUrl
            ))],
            fileResolver: resolver
        )

        let isPatched = patchWorks && base == "base"
        #expect((try? result.get()) == UpdateDelivery(method: isPatched ? .patch : .manifest, patchFallback: !patchWorks))
        #expect(resolver.requests == asked)
        let installed = root.appendingPathComponent("bundle-store/target")
        #expect(try Data(contentsOf: installed.appendingPathComponent("index.ios.bundle")) == fixture.target)
        #expect((try? Data(contentsOf: installed.appendingPathComponent(imagePath))) == (hasImage ? image : nil))
    }

    @Test
    func artifactProtocolV2ReportsAFilesRequestThatFailsAfterAPatch() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let fixture = try makePatchFixture(in: root)
        let patch = try #require(fixture.assets["index.ios.bundle"]?.patch)
        let downloads = MappingDownloadService(contents: [fixture.manifestURL: fixture.manifest])
        let service = makeStorageService(
            documentsDirectory: root, preferences: fixture.preferences, downloadService: downloads,
            builtInAssetResolver: MappingBuiltInAssetResolver(contents: [:])
        )
        var statuses: [String] = []

        let result = updateBundle(service, bundleId: "target", manifestURL: fixture.manifestURL,
            manifestHash: fixture.manifestHash,
            assets: ["index.ios.bundle": ChangedAssetDescriptor(fileUrl: nil, fileHash: "", patch: patch)],
            fileResolver: FailingArtifactFileResolver(),
            progressHandler: { statuses += $0.details?.files.map(\.status) ?? [] })

        #expect(updateFailure(of: result)?.reason == .invalidResponse)
        #expect(updateFailure(of: result)?.resource == .file)
        #expect(downloads.requestedURLs == [fixture.manifestURL, fixture.patchURL])
        #expect(statuses.last == "failed")
    }

    @Test
    func artifactProtocolV2ReportsDownloadingPhaseWhenDeferredFilesRequestFailsAfterCorruptPatch() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let fixture = try makePatchFixture(in: root)
        let patch = try #require(fixture.assets["index.ios.bundle"]?.patch)
        let corruptPatch = Data("not a bsdiff patch".utf8)
        let downloads = MappingDownloadService(contents: [
            fixture.manifestURL: fixture.manifest,
            fixture.patchURL: corruptPatch,
        ])
        let service = makeStorageService(
            documentsDirectory: root, preferences: fixture.preferences, downloadService: downloads,
            builtInAssetResolver: MappingBuiltInAssetResolver(contents: [:])
        )

        let result = updateBundle(service, bundleId: "target", manifestURL: fixture.manifestURL,
            manifestHash: fixture.manifestHash,
            assets: ["index.ios.bundle": ChangedAssetDescriptor(fileUrl: nil, fileHash: "", patch: patch)],
            fileResolver: FailingArtifactFileResolver())

        #expect(updateFailure(of: result)?.reason == .invalidResponse)
        #expect(updateFailure(of: result)?.resource == .file)
        let reportData = try #require(service.getLastInstallReport()?.data(using: .utf8))
        let report = try #require(try JSONSerialization.jsonObject(with: reportData) as? [String: Any])
        let error = try #require(report["error"] as? [String: Any])
        #expect(error["phase"] as? String == "downloading")
        #expect(error["code"] as? String == "INVALID_RESPONSE")
    }

    /// Without the built-in file its patch was made from, the patch is not tried.
    @Test(arguments: [(true, true), (true, false), (false, true)])
    func artifactProtocolV2AsksForABuiltInPatchsFileOnlyWhenThePatchCannotBeUsed(
        hasBase: Bool, isPatchServed: Bool
    ) throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let fixture = try makeBuiltInPatchFixture(in: root)
        let patch = try #require(fixture.assets["index.ios.bundle"]?.patch)
        let fileURL = URL(string: "https://cdn.example.com/index.ios.bundle")!
        var contents = fixture.responses.merging([fileURL: fixture.target]) { $1 }
        if !isPatchServed { contents[fixture.patchURL] = nil }
        let downloads = MappingDownloadService(contents: contents)
        let resolver = RecordingArtifactFileResolver()
        let service = makeStorageService(documentsDirectory: root, downloadService: downloads,
            builtInAssetResolver: MappingBuiltInAssetResolver(contents: hasBase ? ["index.ios.bundle": fixture.base] : [:]),
            builtInBundleId: builtInPatchBaseBundleId)

        let result = updateBundle(service, bundleId: "target", manifestURL: fixture.manifestURL,
            manifestHash: fixture.manifestHash,
            assets: ["index.ios.bundle": ChangedAssetDescriptor(fileUrl: nil, fileHash: "", patch: patch)],
            fileResolver: resolver)

        if case .failure(let error) = result { Issue.record("install failed: \(error)") }
        #expect(resolver.requests == (hasBase && isPatchServed ? [] : [["index.ios.bundle"]]))
        #expect(downloads.requestedURLs == [fixture.manifestURL] + (hasBase ? [fixture.patchURL] : [])
            + (hasBase && isPatchServed ? [] : [fileURL]))
    }

    @Test
    func artifactProtocolV2RejectsAFileURLThatIsNotAbsoluteHTTP() throws {
        for fileURL in ["https://", "file:///tmp/payload", "ftp://cdn.example.com/index.ios.bundle"] {
            let root = try makeWorkingDirectory()
            defer { cleanupWorkingDirectory(root) }
            let manifest = try makeManifestData(
                bundleId: "target",
                assets: ["index.ios.bundle": try #require(sha256(Data("bundle".utf8), in: root))]
            )
            let manifestURL = URL(string: "https://example.com/manifest.json")!
            let downloads = MappingDownloadService(contents: [manifestURL: manifest])
            let service = makeStorageService(
                documentsDirectory: root,
                downloadService: downloads,
                builtInAssetResolver: MappingBuiltInAssetResolver(contents: [:])
            )

            let result = updateBundle(
                service,
                bundleId: "target",
                manifestURL: manifestURL,
                manifestHash: try #require(sha256(manifest, in: root)),
                assets: [:],
                fileResolver: RecordingArtifactFileResolver { _ in URL(string: fileURL)! }
            )

            #expect(updateFailure(of: result) == UpdateFailure.invalidResponse.with(resource: .file), "\(fileURL)")
            #expect(downloads.requestedURLs == [manifestURL])
        }
    }

    @Test
    func artifactProtocolV2ReportsAMalformedFilesResponseAsAnInvalidResponse() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let manifest = try makeManifestData(
            bundleId: "target",
            assets: ["index.ios.bundle": try #require(sha256(Data("bundle".utf8), in: root))]
        )
        let manifestURL = URL(string: "https://example.com/manifest.json")!
        let service = makeStorageService(
            documentsDirectory: root,
            downloadService: MappingDownloadService(contents: [manifestURL: manifest]),
            builtInAssetResolver: MappingBuiltInAssetResolver(contents: [:])
        )

        let result = updateBundle(
            service,
            bundleId: "target",
            manifestURL: manifestURL,
            manifestHash: try #require(sha256(manifest, in: root)),
            assets: [:],
            fileResolver: FailingArtifactFileResolver()
        )

        #expect(updateFailure(of: result) == UpdateFailure.invalidResponse.with(resource: .file))
    }

    @Test
    func everyInstanceOfTheAppSharesOneInstallIdentity() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let main = makeStorageService(documentsDirectory: root)
        let named = makeStorageService(documentsDirectory: root)

        let installId = main.getInstallId()
        // Two instances that start at once share the id the first created,
        // even before (or without) it reaching the file.
        let file = NoBackupStorage.directory(in: TestFileSystemService(documentsDirectory: root))
            .appendingPathComponent(InstallIdentity.installIdentityFilename)
        try? FileManager.default.removeItem(at: file)

        #expect(named.getInstallId() == installId)
    }

    @Test
    func artifactProtocolV2AsksForNoFileWhenItTakesTheArchive() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let files = [
            "index.ios.bundle": deterministicNoise(count: 64, seed: 1),
            "assets/image.png": deterministicNoise(count: 64, seed: 2),
        ]
        let tar = try makeTar(files: files)
        let archive = try brotliCompress(tar)
        let manifest = try makeArchiveManifestData(
            bundleId: "target",
            files: files,
            archiveHash: try #require(sha256(archive, in: root)),
            archiveByteSize: archive.count,
            tarByteSize: tar.count,
            originalDownloadByteSize: 10_000
        )
        let manifestURL = URL(string: "https://example.com/manifest.json")!
        let archiveURL = URL(string: "https://example.com/bundle.tar.br")!
        let downloads = MappingDownloadService(contents: [manifestURL: manifest, archiveURL: archive])
        let resolver = RecordingArtifactFileResolver()
        let service = makeStorageService(
            documentsDirectory: root,
            downloadService: downloads,
            builtInAssetResolver: MappingBuiltInAssetResolver(contents: [:])
        )

        let result = updateBundle(
            service,
            bundleId: "target",
            manifestURL: manifestURL,
            manifestHash: try #require(sha256(manifest, in: root)),
            archiveURL: archiveURL,
            assets: [:],
            fileResolver: resolver
        )

        if case .failure(let error) = result { Issue.record("install failed: \(error)") }
        #expect((try? result.get()) == UpdateDelivery(method: .archive, patchFallback: false))
        #expect(resolver.requests.isEmpty)
        #expect(downloads.requestedURLs == [manifestURL, archiveURL])
    }

    @Test
    func firstOtaReusesBuiltInAssetsAndDownloadsOnlyChangedFilesDespiteAnArchive() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        var unchanged: [String: Data] = [:]
        for index in 0..<40 {
            unchanged["assets/icon\(index).png"] = deterministicNoise(count: 16, seed: UInt64(index + 1))
        }
        let changed = [
            "index.ios.bundle": deterministicNoise(count: 64, seed: 100),
            "assets/new.png": deterministicNoise(count: 16, seed: 101),
        ]
        let files = unchanged.merging(changed) { current, _ in current }
        let tar = try makeTar(files: files)
        let archive = try brotliCompress(tar)
        let manifest = try makeArchiveManifestData(
            bundleId: "target",
            files: files,
            archiveHash: try #require(sha256(archive, in: root)),
            archiveByteSize: archive.count,
            tarByteSize: tar.count,
            originalDownloadByteSize: 16
        )
        let manifestURL = URL(string: "https://example.com/manifest.json")!
        let archiveURL = URL(string: "https://example.com/bundle.tar.br")!
        var contents = [manifestURL: manifest, archiveURL: archive]
        for (path, data) in files {
            contents[URL(string: "https://example.com/\(path)")!] = data
        }
        let downloads = MappingDownloadService(contents: contents)
        let service = makeStorageService(
            documentsDirectory: root,
            downloadService: downloads,
            builtInAssetResolver: MappingBuiltInAssetResolver(contents: unchanged)
        )
        let result = updateBundle(
            service,
            bundleId: "target",
            manifestURL: manifestURL,
            manifestHash: try #require(sha256(manifest, in: root)),
            archiveURL: archiveURL,
            assets: Dictionary(uniqueKeysWithValues: try files.map { path, data in
                (path, ChangedAssetDescriptor(
                    fileUrl: URL(string: "https://example.com/\(path)")!,
                    fileHash: try #require(sha256(data, in: root))
                ))
            })
        )
        if case .failure(let error) = result { Issue.record("install failed: \(error)") }
        #expect((try? result.get()) == UpdateDelivery(method: .manifest, patchFallback: false))
        #expect(Set(downloads.requestedURLs) == Set([manifestURL] + changed.keys.map {
            URL(string: "https://example.com/\($0)")!
        }))
        #expect(downloads.requestedURLs.count == 3)
    }

    @Test
    func manySmallNetworkFilesTakeTheArchiveEvenWhenItCarriesMoreBytes() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        var files = [
            "index.ios.bundle": deterministicNoise(count: 64, seed: 1),
            "assets/large.png": deterministicNoise(count: 8192, seed: 2),
        ]
        for index in 0..<40 {
            files["assets/icon\(index).png"] = deterministicNoise(count: 16, seed: UInt64(index + 3))
        }
        let tar = try makeTar(files: files)
        let archive = try brotliCompress(tar)
        // The large file is reused, so the archive carries more bytes than the
        // 41 files left; 41 requests still cost more than one archive.
        let manifest = try makeArchiveManifestData(
            bundleId: "target",
            files: files,
            archiveHash: try #require(sha256(archive, in: root)),
            archiveByteSize: archive.count,
            tarByteSize: tar.count,
            originalDownloadByteSize: 16
        )
        #expect(archive.count > 16 * (files.count - 1))
        let manifestURL = URL(string: "https://example.com/manifest.json")!
        let archiveURL = URL(string: "https://example.com/bundle.tar.br")!
        var contents = [manifestURL: manifest, archiveURL: archive]
        for (path, data) in files {
            contents[URL(string: "https://example.com/\(path)")!] = data
        }
        let downloads = MappingDownloadService(contents: contents)
        let service = makeStorageService(
            documentsDirectory: root,
            downloadService: downloads,
            builtInAssetResolver: MappingBuiltInAssetResolver(contents: [
                "assets/large.png": files["assets/large.png"]!,
            ])
        )
        let result = updateBundle(
            service,
            bundleId: "target",
            manifestURL: manifestURL,
            manifestHash: try #require(sha256(manifest, in: root)),
            archiveURL: archiveURL,
            assets: Dictionary(uniqueKeysWithValues: try files.map { path, data in
                (path, ChangedAssetDescriptor(
                    fileUrl: URL(string: "https://example.com/\(path)")!,
                    fileHash: try #require(sha256(data, in: root))
                ))
            })
        )
        if case .failure(let error) = result { Issue.record("archive install failed: \(error)") }
        #expect((try? result.get()) == UpdateDelivery(method: .archive, patchFallback: false))
        #expect(downloads.requestedURLs == [manifestURL, archiveURL])
    }

    @Test
    func declinesFullNetworkArchiveBeyondTarOverheadAllowance() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let files = [
            "index.ios.bundle": deterministicNoise(count: 4096, seed: 1),
            "assets/image.png": deterministicNoise(count: 4096, seed: 2),
        ]
        let tar = try makeTar(files: files)
        let archive = try brotliCompress(tar)
        let logicalByteSize = files.values.reduce(0) { $0 + $1.count }
        #expect(archive.count > tar.count - logicalByteSize + files.count)
        let manifest = try makeArchiveManifestData(
            bundleId: "target",
            files: files,
            archiveHash: try #require(sha256(archive, in: root)),
            archiveByteSize: archive.count,
            tarByteSize: tar.count,
            originalDownloadByteSize: 1
        )
        let manifestURL = URL(string: "https://example.com/manifest.json")!
        let archiveURL = URL(string: "https://example.com/bundle.tar.br")!
        let bundleURL = URL(string: "https://example.com/index.ios.bundle")!
        let imageURL = URL(string: "https://example.com/assets/image.png")!
        let downloads = MappingDownloadService(contents: [
            manifestURL: manifest,
            bundleURL: files["index.ios.bundle"]!,
            imageURL: files["assets/image.png"]!,
        ])
        let service = makeStorageService(documentsDirectory: root, downloadService: downloads)
        let result = updateBundle(
            service,
            bundleId: "target",
            manifestURL: manifestURL,
            manifestHash: try #require(sha256(manifest, in: root)),
            archiveURL: archiveURL,
            assets: [
                "index.ios.bundle": ChangedAssetDescriptor(
                    fileUrl: bundleURL,
                    fileHash: try #require(sha256(files["index.ios.bundle"]!, in: root))
                ),
                "assets/image.png": ChangedAssetDescriptor(
                    fileUrl: imageURL,
                    fileHash: try #require(sha256(files["assets/image.png"]!, in: root))
                ),
            ]
        )
        if case .failure(let error) = result { Issue.record("per-file install failed: \(error)") }
        #expect(downloads.requestedURLs.contains(archiveURL) == false)
        #expect(Set(downloads.requestedURLs.dropFirst()) == Set([bundleURL, imageURL]))
    }

    @Test
    func partialLocalReuseRetainsStrictArchiveByteComparison() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let files = [
            "index.ios.bundle": Data("remote bundle".utf8),
            "assets/remote.png": Data("remote image".utf8),
            "assets/local.png": Data("local image".utf8),
        ]
        let tar = try makeTar(files: files)
        let archive = try brotliCompress(tar)
        let logicalByteSize = files.values.reduce(0) { $0 + $1.count }
        #expect(archive.count <= 2 + tar.count - logicalByteSize)
        let manifest = try makeArchiveManifestData(
            bundleId: "target",
            files: files,
            archiveHash: try #require(sha256(archive, in: root)),
            archiveByteSize: archive.count,
            tarByteSize: tar.count,
            originalDownloadByteSize: 1
        )
        let manifestURL = URL(string: "https://example.com/manifest.json")!
        let archiveURL = URL(string: "https://example.com/bundle.tar.br")!
        let bundleURL = URL(string: "https://example.com/index.ios.bundle")!
        let remoteURL = URL(string: "https://example.com/assets/remote.png")!
        let localURL = URL(string: "https://example.com/assets/local.png")!
        let downloads = MappingDownloadService(contents: [
            manifestURL: manifest,
            bundleURL: files["index.ios.bundle"]!,
            remoteURL: files["assets/remote.png"]!,
        ])
        let service = makeStorageService(
            documentsDirectory: root,
            downloadService: downloads,
            builtInAssetResolver: MappingBuiltInAssetResolver(contents: [
                "assets/local.png": files["assets/local.png"]!,
            ])
        )
        let result = updateBundle(
            service,
            bundleId: "target",
            manifestURL: manifestURL,
            manifestHash: try #require(sha256(manifest, in: root)),
            archiveURL: archiveURL,
            assets: [
                "index.ios.bundle": ChangedAssetDescriptor(
                    fileUrl: bundleURL,
                    fileHash: try #require(sha256(files["index.ios.bundle"]!, in: root))
                ),
                "assets/remote.png": ChangedAssetDescriptor(
                    fileUrl: remoteURL,
                    fileHash: try #require(sha256(files["assets/remote.png"]!, in: root))
                ),
                "assets/local.png": ChangedAssetDescriptor(
                    fileUrl: localURL,
                    fileHash: try #require(sha256(files["assets/local.png"]!, in: root))
                ),
            ]
        )
        if case .failure(let error) = result { Issue.record("per-file install failed: \(error)") }
        #expect(downloads.requestedURLs.contains(archiveURL) == false)
        #expect(Set(downloads.requestedURLs.dropFirst()) == Set([bundleURL, remoteURL]))
        #expect(downloads.requestedURLs.contains(localURL) == false)
    }

    @Test
    func archiveHashFailureFallsBackOnceAndKeepsLocalReuse() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let files = [
            "index.ios.bundle": Data("fallback bundle".utf8),
            "assets/remote.png": Data("fallback remote".utf8),
            "assets/local.png": Data("verified local".utf8),
        ]
        let tar = try makeTar(files: files)
        let archive = try brotliCompress(tar)
        let manifest = try makeArchiveManifestData(
            bundleId: "target",
            files: files,
            archiveHash: String(repeating: "0", count: 64),
            archiveByteSize: archive.count,
            tarByteSize: tar.count,
            originalDownloadByteSize: 4096
        )
        let manifestURL = URL(string: "https://example.com/manifest.json")!
        let archiveURL = URL(string: "https://example.com/bundle.tar.br")!
        let bundleURL = URL(string: "https://example.com/index.ios.bundle")!
        let remoteURL = URL(string: "https://example.com/assets/remote.png")!
        let localURL = URL(string: "https://example.com/assets/local.png")!
        let downloads = MappingDownloadService(contents: [
            manifestURL: manifest,
            archiveURL: archive,
            bundleURL: files["index.ios.bundle"]!,
            remoteURL: files["assets/remote.png"]!,
        ])
        let service = makeStorageService(
            documentsDirectory: root,
            downloadService: downloads,
            builtInAssetResolver: MappingBuiltInAssetResolver(contents: [
                "assets/local.png": files["assets/local.png"]!,
            ])
        )
        let result = updateBundle(
            service,
            bundleId: "target",
            manifestURL: manifestURL,
            manifestHash: try #require(sha256(manifest, in: root)),
            archiveURL: archiveURL,
            assets: [
                "index.ios.bundle": ChangedAssetDescriptor(
                    fileUrl: bundleURL,
                    fileHash: try #require(sha256(files["index.ios.bundle"]!, in: root))
                ),
                "assets/remote.png": ChangedAssetDescriptor(
                    fileUrl: remoteURL,
                    fileHash: try #require(sha256(files["assets/remote.png"]!, in: root))
                ),
                "assets/local.png": ChangedAssetDescriptor(
                    fileUrl: localURL,
                    fileHash: try #require(sha256(files["assets/local.png"]!, in: root))
                ),
            ]
        )
        if case .failure(let error) = result { Issue.record("fallback failed: \(error)") }
        // A failed archive attempt falls back to changed files.
        #expect((try? result.get()) == UpdateDelivery(method: .manifest, patchFallback: false))
        #expect(downloads.requestedURLs.first == manifestURL)
        #expect(downloads.requestedURLs.dropFirst().first == archiveURL)
        #expect(downloads.requestedURLs.filter { $0 == archiveURL }.count == 1)
        #expect(Set(downloads.requestedURLs.dropFirst(2)) == Set([bundleURL, remoteURL]))
        #expect(downloads.requestedURLs.contains(localURL) == false)
    }

    @Test(arguments: ["manifest", "file", "partial-file"])
    func retriesATransientDownloadFailure(resource: String) throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let bytes = Data("target hermes".utf8)
        let hash = try #require(sha256(bytes, in: root))
        let manifest = try makeManifestData(bundleId: "target", assets: ["index.ios.bundle": hash])
        let manifestURL = URL(string: "https://example.com/manifest.json")!
        let fileURL = URL(string: "https://example.com/index.ios.bundle")!
        let flakyURL = resource == "manifest" ? manifestURL : fileURL
        let downloads = MappingDownloadService(
            contents: [manifestURL: manifest, fileURL: bytes],
            transientFailures: [flakyURL: [resource == "partial-file" ? DownloadError.incompleteDownload(expected: Int64(bytes.count), actual: 4) : DownloadError.httpStatus(503)]]
        )
        let service = makeStorageService(documentsDirectory: root, downloadService: downloads,
            builtInAssetResolver: MappingBuiltInAssetResolver(contents: [:]))

        let result = updateBundle(service, bundleId: "target", manifestURL: manifestURL,
            manifestHash: try #require(sha256(manifest, in: root)),
            assets: ["index.ios.bundle": ChangedAssetDescriptor(fileUrl: fileURL, fileHash: hash)])

        #expect(result.failureError == nil)
        #expect(downloads.requestedURLs.filter { $0 == flakyURL }.count == 2)
        let raw = try #require(service.getLastInstallReport())
        let report = try #require(JSONSerialization.jsonObject(with: Data(raw.utf8)) as? [String: Any])
        switch resource {
        case "manifest": #expect(report["downloadedBytes"] as? Int == bytes.count)
        case "partial-file": #expect(report["downloadedBytes"] as? Int == 4 + bytes.count)
        default: #expect(report["downloadedBytes"] is NSNull)
        }
    }

    @Test
    func triesA404Once() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let bytes = Data("target hermes".utf8)
        let hash = try #require(sha256(bytes, in: root))
        let manifest = try makeManifestData(bundleId: "target", assets: ["index.ios.bundle": hash])
        let manifestURL = URL(string: "https://example.com/manifest.json")!
        let fileURL = URL(string: "https://example.com/index.ios.bundle")!
        let downloads = MappingDownloadService(
            contents: [manifestURL: manifest, fileURL: bytes],
            transientFailures: [fileURL: [DownloadError.httpStatus(404, originCode: "NoSuchKey")]]
        )
        let service = makeStorageService(documentsDirectory: root, downloadService: downloads,
            builtInAssetResolver: MappingBuiltInAssetResolver(contents: [:]))

        let result = updateBundle(service, bundleId: "target", manifestURL: manifestURL,
            manifestHash: try #require(sha256(manifest, in: root)),
            assets: ["index.ios.bundle": ChangedAssetDescriptor(fileUrl: fileURL, fileHash: hash)])

        #expect(updateFailure(of: result) == UpdateFailure.http(status: 404, originCode: "NoSuchKey").with(resource: .file))
        #expect(downloads.requestedURLs == [manifestURL, fileURL])
    }

    @Test
    func stopsAfterThreeAttemptsWithTheLastFailure() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let bytes = Data("target hermes".utf8)
        let hash = try #require(sha256(bytes, in: root))
        let manifest = try makeManifestData(bundleId: "target", assets: ["index.ios.bundle": hash])
        let manifestURL = URL(string: "https://example.com/manifest.json")!
        let fileURL = URL(string: "https://example.com/index.ios.bundle")!
        let downloads = MappingDownloadService(
            contents: [manifestURL: manifest, fileURL: bytes],
            transientFailures: [fileURL: [
                URLError(.timedOut),
                DownloadError.httpStatus(429),
                DownloadError.httpStatus(502, originCode: "SlowDown"),
            ]]
        )
        let service = makeStorageService(documentsDirectory: root, downloadService: downloads,
            builtInAssetResolver: MappingBuiltInAssetResolver(contents: [:]))

        let result = updateBundle(service, bundleId: "target", manifestURL: manifestURL,
            manifestHash: try #require(sha256(manifest, in: root)),
            assets: ["index.ios.bundle": ChangedAssetDescriptor(fileUrl: fileURL, fileHash: hash)])

        #expect(updateFailure(of: result) == UpdateFailure.http(status: 502, originCode: "SlowDown").with(resource: .file))
        let raw = try #require(service.getLastInstallReport())
        let report = try #require(JSONSerialization.jsonObject(with: Data(raw.utf8)) as? [String: Any])
        #expect(report["outcome"] as? String == "failed")
        #expect(report["error"] as? [String: String] == ["phase": "downloading", "code": "HTTP"])
        let transfers = try #require(report["transfers"] as? [[String: Any]])
        #expect(transfers.compactMap { $0["outcome"] as? String } == ["failed"])
        #expect(report["downloadedBytes"] is NSNull)
        #expect(downloads.requestedURLs.filter { $0 == fileURL }.count == DownloadError.maximumAttempts)
    }

    @Test
    func archiveIsTriedOnceBeforeItsFallback() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let files = [
            "index.ios.bundle": Data("fallback bundle".utf8),
            "assets/remote.png": Data("fallback remote".utf8),
        ]
        let tar = try makeTar(files: files)
        let archive = try brotliCompress(tar)
        let manifest = try makeArchiveManifestData(
            bundleId: "target",
            files: files,
            archiveHash: try #require(sha256(archive, in: root)),
            archiveByteSize: archive.count,
            tarByteSize: tar.count,
            originalDownloadByteSize: 4096
        )
        let manifestURL = URL(string: "https://example.com/manifest.json")!
        let archiveURL = URL(string: "https://example.com/bundle.tar.br")!
        let bundleURL = URL(string: "https://example.com/index.ios.bundle")!
        let remoteURL = URL(string: "https://example.com/assets/remote.png")!
        let downloads = MappingDownloadService(
            contents: [
                manifestURL: manifest,
                archiveURL: archive,
                bundleURL: files["index.ios.bundle"]!,
                remoteURL: files["assets/remote.png"]!,
            ],
            transientFailures: [archiveURL: [DownloadError.httpStatus(503)]]
        )
        let service = makeStorageService(documentsDirectory: root, downloadService: downloads,
            builtInAssetResolver: MappingBuiltInAssetResolver(contents: [:]))

        let result = updateBundle(service, bundleId: "target", manifestURL: manifestURL,
            manifestHash: try #require(sha256(manifest, in: root)),
            archiveURL: archiveURL,
            assets: [
                "index.ios.bundle": ChangedAssetDescriptor(
                    fileUrl: bundleURL,
                    fileHash: try #require(sha256(files["index.ios.bundle"]!, in: root))
                ),
                "assets/remote.png": ChangedAssetDescriptor(
                    fileUrl: remoteURL,
                    fileHash: try #require(sha256(files["assets/remote.png"]!, in: root))
                ),
            ])

        #expect((try? result.get()) == UpdateDelivery(method: .manifest, patchFallback: false))
        #expect(downloads.requestedURLs.filter { $0 == archiveURL }.count == 1)
        #expect(Set(downloads.requestedURLs.dropFirst(2)) == Set([bundleURL, remoteURL]))
    }

    @Test
    func onlyTransientDownloadFailuresAreRetryable() {
        let retryable: [Error] = [
            DownloadError.httpStatus(408),
            DownloadError.httpStatus(429),
            DownloadError.httpStatus(500),
            DownloadError.httpStatus(503, originCode: "SlowDown"),
            DownloadError.incompleteDownload(expected: 10, actual: 4),
            URLError(.timedOut),
            URLError(.cannotFindHost),
            URLError(.cannotConnectToHost),
            URLError(.networkConnectionLost),
            URLError(.notConnectedToInternet),
        ]
        let final: [Error] = [
            DownloadError.httpStatus(400),
            DownloadError.httpStatus(403, originCode: "ExpiredToken"),
            DownloadError.httpStatus(404),
            DownloadError.invalidContentLength,
            URLError(.cancelled),
            URLError(.serverCertificateUntrusted),
            URLError(.secureConnectionFailed),
            URLError(.badURL),
            CocoaError(.fileWriteOutOfSpace),
            NSError(domain: "HotUpdater", code: 0),
        ]

        for error in retryable {
            #expect(DownloadError.isRetryable(error), "\(error) should be retryable")
        }
        for error in final {
            #expect(!DownloadError.isRetryable(error), "\(error) should not be retryable")
        }
    }

    @Test
    func archivePromotionFailureRestoresPreparedFilesBeforeFallback() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let files = [
            "index.ios.bundle": Data("fallback bundle".utf8),
            "assets/remote.png": Data("fallback remote".utf8),
            "assets/local.png": Data("verified local".utf8),
        ]
        let tar = try makeTar(files: files)
        let archive = try brotliCompress(tar)
        let manifest = try makeArchiveManifestData(
            bundleId: "target",
            files: files,
            archiveHash: try #require(sha256(archive, in: root)),
            archiveByteSize: archive.count,
            tarByteSize: tar.count,
            originalDownloadByteSize: 4096
        )
        let manifestURL = URL(string: "https://example.com/manifest.json")!
        let archiveURL = URL(string: "https://example.com/bundle.tar.br")!
        let bundleURL = URL(string: "https://example.com/index.ios.bundle")!
        let remoteURL = URL(string: "https://example.com/assets/remote.png")!
        let localURL = URL(string: "https://example.com/assets/local.png")!
        let downloads = MappingDownloadService(contents: [
            manifestURL: manifest,
            archiveURL: archive,
            bundleURL: files["index.ios.bundle"]!,
            remoteURL: files["assets/remote.png"]!,
        ])
        let fileSystem = FailingArchivePromotionFileSystemService(
            documentsDirectory: root
        )
        let service = makeStorageService(
            documentsDirectory: root,
            fileSystem: fileSystem,
            downloadService: downloads,
            builtInAssetResolver: MappingBuiltInAssetResolver(contents: [
                "assets/local.png": files["assets/local.png"]!,
            ])
        )
        let result = updateBundle(
            service,
            bundleId: "target",
            manifestURL: manifestURL,
            manifestHash: try #require(sha256(manifest, in: root)),
            archiveURL: archiveURL,
            assets: [
                "index.ios.bundle": ChangedAssetDescriptor(
                    fileUrl: bundleURL,
                    fileHash: try #require(sha256(files["index.ios.bundle"]!, in: root))
                ),
                "assets/remote.png": ChangedAssetDescriptor(
                    fileUrl: remoteURL,
                    fileHash: try #require(sha256(files["assets/remote.png"]!, in: root))
                ),
                "assets/local.png": ChangedAssetDescriptor(
                    fileUrl: localURL,
                    fileHash: try #require(sha256(files["assets/local.png"]!, in: root))
                ),
            ]
        )
        if case .failure(let error) = result { Issue.record("fallback failed: \(error)") }
        #expect(downloads.requestedURLs.first == manifestURL)
        #expect(downloads.requestedURLs.dropFirst().first == archiveURL)
        #expect(Set(downloads.requestedURLs.dropFirst(2)) == Set([bundleURL, remoteURL]))
        #expect(downloads.requestedURLs.contains(localURL) == false)
        let installed = root.appendingPathComponent("bundle-store/target")
        #expect(try Data(contentsOf: installed.appendingPathComponent("assets/local.png")) == files["assets/local.png"])
        #expect(FileManager.default.fileExists(
            atPath: root.appendingPathComponent("bundle-store/target.tmp.archive-backup").path
        ) == false)
    }

    @Test
    func archivePromotionAndRestoreFailureAbortsWithoutPerFileFallback() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let stableDirectory = root.appendingPathComponent("bundle-store/stable")
        try FileManager.default.createDirectory(
            at: stableDirectory,
            withIntermediateDirectories: true
        )
        let stableSentinel = stableDirectory.appendingPathComponent("sentinel")
        try Data("stable".utf8).write(to: stableSentinel)
        let files = [
            "index.ios.bundle": Data("archive bundle".utf8),
            "assets/image.png": Data("archive image".utf8),
        ]
        let tar = try makeTar(files: files)
        let archive = try brotliCompress(tar)
        let manifest = try makeArchiveManifestData(
            bundleId: "target",
            files: files,
            archiveHash: try #require(sha256(archive, in: root)),
            archiveByteSize: archive.count,
            tarByteSize: tar.count,
            originalDownloadByteSize: 4096
        )
        let manifestURL = URL(string: "https://example.com/manifest.json")!
        let archiveURL = URL(string: "https://example.com/bundle.tar.br")!
        let downloads = MappingDownloadService(contents: [
            manifestURL: manifest,
            archiveURL: archive,
        ])
        let service = makeStorageService(
            documentsDirectory: root,
            fileSystem: FailingArchivePromotionAndRestoreFileSystemService(
                documentsDirectory: root
            ),
            downloadService: downloads
        )
        let result = updateBundle(
            service,
            bundleId: "target",
            manifestURL: manifestURL,
            manifestHash: try #require(sha256(manifest, in: root)),
            archiveURL: archiveURL,
            assets: Dictionary(uniqueKeysWithValues: files.map { path, data in
                (path, ChangedAssetDescriptor(
                    fileUrl: URL(string: "https://example.com/files/\(path)")!,
                    fileHash: try! #require(sha256(data, in: root))
                ))
            })
        )
        #expect(result.failureError != nil)
        #expect(updateFailure(of: result) == UpdateFailure.storage.with(resource: .archive))
        #expect(baseErrorCode(of: result) == "MOVE_OPERATION_FAILED")
        #expect(downloads.requestedURLs == [manifestURL, archiveURL])
        #expect(try Data(contentsOf: stableSentinel) == Data("stable".utf8))
    }

    @Test(arguments: [
        Int64?.none,
        Int64?.some(9_007_199_254_740_992),
        Int64?.some(1),
    ])
    func declinesArchiveWhenPatchCannotBeatStrictByteCost(
        patchByteSize: Int64?
    ) throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let files = [
            "index.ios.bundle": Data("original one".utf8),
            "assets/image.png": Data("original two".utf8),
        ]
        let tar = try makeTar(files: files)
        let archive = try brotliCompress(tar)
        let manifest = try makeArchiveManifestData(
            bundleId: "target",
            files: files,
            archiveHash: try #require(sha256(archive, in: root)),
            archiveByteSize: archive.count,
            tarByteSize: tar.count,
            originalDownloadByteSize: 1
        )
        let manifestURL = URL(string: "https://example.com/manifest.json")!
        let archiveURL = URL(string: "https://example.com/bundle.tar.br")!
        let bundleURL = URL(string: "https://example.com/index.ios.bundle")!
        let imageURL = URL(string: "https://example.com/assets/image.png")!
        let downloads = MappingDownloadService(contents: [
            manifestURL: manifest,
            bundleURL: files["index.ios.bundle"]!,
            imageURL: files["assets/image.png"]!,
        ])
        // The packaged file is the patch's base.
        let packagedBase = Data("packaged base".utf8)
        let service = makeStorageService(documentsDirectory: root, downloadService: downloads,
            builtInAssetResolver: MappingBuiltInAssetResolver(contents: ["index.ios.bundle": packagedBase]))
        let result = updateBundle(
            service,
            bundleId: "target",
            manifestURL: manifestURL,
            manifestHash: try #require(sha256(manifest, in: root)),
            archiveURL: archiveURL,
            assets: [
                "index.ios.bundle": ChangedAssetDescriptor(
                    fileUrl: bundleURL,
                    fileHash: try #require(sha256(files["index.ios.bundle"]!, in: root)),
                    // For the built-in bundle, which runs: the patch counts.
                    patch: BsdiffPatchDescriptor(
                        algorithm: "bsdiff",
                        baseBundleId: "builtin-bundle",
                        baseFileHash: try #require(sha256(packagedBase, in: root)),
                        patchFileHash: String(repeating: "1", count: 64),
                        patchUrl: URL(string: "https://example.com/index.ios.bundle.patch")!,
                        byteSize: patchByteSize
                    )
                ),
                "assets/image.png": ChangedAssetDescriptor(
                    fileUrl: imageURL,
                    fileHash: try #require(sha256(files["assets/image.png"]!, in: root))
                ),
            ]
        )
        if case .failure(let error) = result { Issue.record("per-file install failed: \(error)") }
        #expect(downloads.requestedURLs.contains(archiveURL) == false)
        // The patch is tried, and its file comes when the patch cannot.
        #expect(Set(downloads.requestedURLs.dropFirst()) == Set([
            bundleURL,
            imageURL,
            URL(string: "https://example.com/index.ios.bundle.patch")!,
        ]))
    }

    @Test
    func declinesArchiveWhenIndividualCostSumExceedsMaximumSafeInteger() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let files = [
            "index.ios.bundle": Data("original one".utf8),
            "assets/image.png": Data("original two".utf8),
        ]
        let tar = try makeTar(files: files)
        let archive = try brotliCompress(tar)
        let manifest = try makeArchiveManifestData(
            bundleId: "target",
            files: files,
            archiveHash: try #require(sha256(archive, in: root)),
            archiveByteSize: archive.count,
            tarByteSize: tar.count,
            originalDownloadByteSize: 4_503_599_627_370_496
        )
        let manifestURL = URL(string: "https://example.com/manifest.json")!
        let archiveURL = URL(string: "https://example.com/bundle.tar.br")!
        let bundleURL = URL(string: "https://example.com/index.ios.bundle")!
        let imageURL = URL(string: "https://example.com/assets/image.png")!
        let downloads = MappingDownloadService(contents: [
            manifestURL: manifest,
            bundleURL: files["index.ios.bundle"]!,
            imageURL: files["assets/image.png"]!,
        ])
        let service = makeStorageService(documentsDirectory: root, downloadService: downloads)
        let result = updateBundle(
            service,
            bundleId: "target",
            manifestURL: manifestURL,
            manifestHash: try #require(sha256(manifest, in: root)),
            archiveURL: archiveURL,
            assets: [
                "index.ios.bundle": ChangedAssetDescriptor(
                    fileUrl: bundleURL,
                    fileHash: try #require(sha256(files["index.ios.bundle"]!, in: root))
                ),
                "assets/image.png": ChangedAssetDescriptor(
                    fileUrl: imageURL,
                    fileHash: try #require(sha256(files["assets/image.png"]!, in: root))
                ),
            ]
        )
        if case .failure(let error) = result { Issue.record("per-file install failed: \(error)") }
        #expect(downloads.requestedURLs.contains(archiveURL) == false)
        #expect(Set(downloads.requestedURLs.dropFirst()) == Set([bundleURL, imageURL]))
    }

    @Test
    func strictByteWinStillDeclinesArchiveWithNegativeTarFraming() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let files = [
            "index.ios.bundle": Data(repeating: 1, count: 1024),
            "assets/image.png": Data(repeating: 2, count: 1024),
        ]
        let tar = try makeTar(files: files)
        let archive = try brotliCompress(tar)
        let manifest = try makeArchiveManifestData(
            bundleId: "target",
            files: files,
            archiveHash: try #require(sha256(archive, in: root)),
            archiveByteSize: 1,
            tarByteSize: 1024,
            originalDownloadByteSize: 100
        )
        let manifestURL = URL(string: "https://example.com/manifest.json")!
        let archiveURL = URL(string: "https://example.com/bundle.tar.br")!
        let bundleURL = URL(string: "https://example.com/index.ios.bundle")!
        let imageURL = URL(string: "https://example.com/assets/image.png")!
        let downloads = MappingDownloadService(contents: [
            manifestURL: manifest,
            bundleURL: files["index.ios.bundle"]!,
            imageURL: files["assets/image.png"]!,
        ])
        let service = makeStorageService(documentsDirectory: root, downloadService: downloads)
        let result = updateBundle(
            service,
            bundleId: "target",
            manifestURL: manifestURL,
            manifestHash: try #require(sha256(manifest, in: root)),
            archiveURL: archiveURL,
            assets: [
                "index.ios.bundle": ChangedAssetDescriptor(
                    fileUrl: bundleURL,
                    fileHash: try #require(sha256(files["index.ios.bundle"]!, in: root))
                ),
                "assets/image.png": ChangedAssetDescriptor(
                    fileUrl: imageURL,
                    fileHash: try #require(sha256(files["assets/image.png"]!, in: root))
                ),
            ]
        )
        if case .failure(let error) = result { Issue.record("per-file install failed: \(error)") }
        #expect(downloads.requestedURLs.contains(archiveURL) == false)
    }

    @Test
    func strictByteWinStillDeclinesArchiveWhenLogicalSumExceedsMaximumSafeInteger() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let files = [
            "index.ios.bundle": Data("bundle".utf8),
            "assets/image.png": Data("image".utf8),
        ]
        let tar = try makeTar(files: files)
        let archive = try brotliCompress(tar)
        let manifest = try makeArchiveManifestData(
            bundleId: "target",
            files: files,
            archiveHash: try #require(sha256(archive, in: root)),
            archiveByteSize: 1,
            tarByteSize: tar.count,
            originalDownloadByteSize: 100,
            logicalByteSizeOverride: 4_503_599_627_370_496
        )
        let manifestURL = URL(string: "https://example.com/manifest.json")!
        let archiveURL = URL(string: "https://example.com/bundle.tar.br")!
        let bundleURL = URL(string: "https://example.com/index.ios.bundle")!
        let imageURL = URL(string: "https://example.com/assets/image.png")!
        let downloads = MappingDownloadService(contents: [
            manifestURL: manifest,
            bundleURL: files["index.ios.bundle"]!,
            imageURL: files["assets/image.png"]!,
        ])
        let service = makeStorageService(documentsDirectory: root, downloadService: downloads)
        let result = updateBundle(
            service,
            bundleId: "target",
            manifestURL: manifestURL,
            manifestHash: try #require(sha256(manifest, in: root)),
            archiveURL: archiveURL,
            assets: [
                "index.ios.bundle": ChangedAssetDescriptor(
                    fileUrl: bundleURL,
                    fileHash: try #require(sha256(files["index.ios.bundle"]!, in: root))
                ),
                "assets/image.png": ChangedAssetDescriptor(
                    fileUrl: imageURL,
                    fileHash: try #require(sha256(files["assets/image.png"]!, in: root))
                ),
            ]
        )
        #expect(result.failureError != nil)
        // The downloaded file does not have the manifest's byteSize.
        #expect(updateFailure(of: result) == UpdateFailure.hashMismatch.with(resource: .file))
        #expect(downloads.requestedURLs.contains(archiveURL) == false)
    }

    @Test(arguments: ["http", "offline", "incomplete"])
    func classifiesManifestTransferFailures(kind: String) throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let manifestURL = URL(string: "https://example.com/manifest.json")!
        let fileURL = URL(string: "https://example.com/index.ios.bundle")!
        let transferError: Error
        let expected: (failure: UpdateFailure, code: String)
        switch kind {
        case "http":
            transferError = DownloadError.httpStatus(404, originCode: "NoSuchKey")
            expected = (.http(status: 404, originCode: "NoSuchKey"), "DOWNLOAD_FAILED")
        case "offline":
            transferError = URLError(.notConnectedToInternet)
            expected = (.network(transport: .offline), "DOWNLOAD_FAILED")
        default:
            // A response arrived, so the failure names no transport.
            transferError = DownloadError.incompleteDownload(expected: 100, actual: 40)
            expected = (.network, "INCOMPLETE_DOWNLOAD")
        }
        let service = makeStorageService(documentsDirectory: root,
            downloadService: MappingDownloadService(contents: [:], failures: [manifestURL: transferError]))
        let result = updateBundle(service, bundleId: "target", manifestURL: manifestURL,
            manifestHash: String(repeating: "0", count: 64),
            assets: ["index.ios.bundle": ChangedAssetDescriptor(fileUrl: fileURL, fileHash: String(repeating: "0", count: 64))])
        #expect(updateFailure(of: result) == expected.failure.with(resource: .manifest))
        #expect(baseErrorCode(of: result) == expected.code)
    }

    @Test(arguments: ["manifest-hash", "manifest-json", "manifest-bundle-id", "descriptor-set", "missing-bundle-file"])
    func classifiesInvalidUpdateContent(kind: String) throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let bytes = Data("target hermes".utf8)
        let hash = try #require(sha256(bytes, in: root))
        // Without a platform bundle file, the staged bundle cannot launch.
        let assetPath = kind == "missing-bundle-file" ? "assets/image.png" : "index.ios.bundle"
        let manifest = kind == "manifest-json"
            ? Data("not json".utf8)
            : try makeManifestData(bundleId: kind == "manifest-bundle-id" ? "other" : "target", assets: [assetPath: hash])
        let manifestURL = URL(string: "https://example.com/manifest.json")!
        let fileURL = URL(string: "https://example.com/\(assetPath)")!
        let service = makeStorageService(documentsDirectory: root,
            downloadService: MappingDownloadService(contents: [manifestURL: manifest, fileURL: bytes]),
            builtInAssetResolver: MappingBuiltInAssetResolver(contents: [:]))
        var descriptors = [assetPath: ChangedAssetDescriptor(fileUrl: fileURL, fileHash: hash)]
        if kind == "descriptor-set" {
            descriptors["assets/extra.png"] = ChangedAssetDescriptor(fileUrl: fileURL, fileHash: hash)
        }
        let result = updateBundle(service, bundleId: "target", manifestURL: manifestURL,
            manifestHash: kind == "manifest-hash" ? String(repeating: "0", count: 64) : try #require(sha256(manifest, in: root)),
            assets: descriptors)
        switch kind {
        case "manifest-hash":
            #expect(updateFailure(of: result) == UpdateFailure.hashMismatch.with(resource: .manifest))
            #expect(baseErrorCode(of: result) == "SIGNATURE_VERIFICATION_FAILED")
        case "manifest-json":
            #expect(updateFailure(of: result) == UpdateFailure.invalidResponse.with(resource: .manifest))
            #expect(result.failureError.map { UpdateFailureError.unwrap($0) is CocoaError } == true)
        default:
            #expect(updateFailure(of: result) == UpdateFailure.invalidResponse.with(resource: .manifest))
            #expect(baseErrorCode(of: result) == "INVALID_BUNDLE")
        }
        #expect(loadMetadata(documentsDirectory: root)?.stagingBundleId == nil)
    }

    @Test(arguments: ["hash", "network", "http", "brotli"])
    func classifiesAssetFailures(kind: String) throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let bytes = Data("target hermes".utf8)
        let hash = try #require(sha256(bytes, in: root))
        let manifest = try makeManifestData(bundleId: "target", assets: ["index.ios.bundle": hash])
        let manifestURL = URL(string: "https://example.com/manifest.json")!
        let fileURL = URL(string: "https://example.com/index.ios.bundle")!
        var contents = [manifestURL: manifest]
        var failures: [URL: Error] = [:]
        let expected: (failure: UpdateFailure, code: String)
        switch kind {
        case "hash":
            contents[fileURL] = Data("corrupted bytes".utf8)
            expected = (.hashMismatch, "SIGNATURE_VERIFICATION_FAILED")
        case "network":
            failures[fileURL] = URLError(.networkConnectionLost)
            expected = (.network(transport: .connection), "DOWNLOAD_FAILED")
        case "http":
            failures[fileURL] = DownloadError.httpStatus(503)
            expected = (.http(status: 503), "DOWNLOAD_FAILED")
        default:
            // Brotli cannot decode these bytes into the expected file.
            contents[fileURL] = Data("corrupted bytes".utf8)
            expected = (.extract, "UNKNOWN_ERROR")
        }
        let service = makeStorageService(documentsDirectory: root,
            downloadService: MappingDownloadService(contents: contents, failures: failures),
            builtInAssetResolver: MappingBuiltInAssetResolver(contents: [:]))
        let result = updateBundle(service, bundleId: "target", manifestURL: manifestURL,
            manifestHash: try #require(sha256(manifest, in: root)),
            assets: ["index.ios.bundle": ChangedAssetDescriptor(fileUrl: fileURL, fileHash: hash,
                fileCompression: kind == "brotli" ? "br" : nil)])
        #expect(updateFailure(of: result) == expected.failure.with(resource: .file))
        #expect((baseErrorCode(of: result) ?? "UNKNOWN_ERROR") == expected.code)
    }

    @Test
    func classifiesPatchedOutputThatFailsVerification() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let baseBytes = Data("console.log(\"base bundle\");\n".utf8)
        let targetBytes = Data("console.log(\"patched bundle\");\n".utf8)
        let patchBytes = try #require(Data(base64Encoded: bsdiffPatchFixtureBase64))
        let baseHash = try #require(sha256(baseBytes, in: root))
        let targetHash = try #require(sha256(targetBytes, in: root))
        let base = try createBundleDirectory(documentsDirectory: root, bundleId: "base")
        try baseBytes.write(to: base.appendingPathComponent("index.ios.bundle"))
        try makeManifestData(bundleId: "base", assets: ["index.ios.bundle": baseHash])
            .write(to: base.appendingPathComponent("manifest.json"))
        try writeMetadata(documentsDirectory: root,
            BundleMetadata(isolationKey: testIsolationKey, stagingBundleId: "base"))
        let preferences = InMemoryPreferencesService()
        try preferences.setItem(base.appendingPathComponent("index.ios.bundle").path, forKey: "HotUpdaterBundleURL")
        // The patch reproduces the target hash, but the manifest expects another size.
        let manifest = try JSONSerialization.data(withJSONObject: [
            "bundleId": "target",
            "assets": ["index.ios.bundle": ["fileHash": targetHash, "byteSize": targetBytes.count + 1]],
        ])
        let manifestURL = URL(string: "https://example.com/manifest.json")!
        let fileURL = URL(string: "https://example.com/index.ios.bundle")!
        let patchURL = URL(string: "https://example.com/index.ios.bundle.bsdiff")!
        let downloads = MappingDownloadService(contents: [manifestURL: manifest, patchURL: patchBytes, fileURL: targetBytes])
        let service = makeStorageService(documentsDirectory: root, preferences: preferences,
            downloadService: downloads, builtInAssetResolver: MappingBuiltInAssetResolver(contents: [:]))
        let result = updateBundle(service, bundleId: "target", manifestURL: manifestURL,
            manifestHash: try #require(sha256(manifest, in: root)),
            assets: ["index.ios.bundle": ChangedAssetDescriptor(fileUrl: fileURL, fileHash: targetHash,
                patch: BsdiffPatchDescriptor(algorithm: "bsdiff", baseBundleId: "base", baseFileHash: baseHash,
                    patchFileHash: try #require(sha256(patchBytes, in: root)), patchUrl: patchURL))])
        #expect(updateFailure(of: result) == UpdateFailure.patch.with(resource: .patch))
        #expect(baseErrorCode(of: result) == "SIGNATURE_VERIFICATION_FAILED")
        #expect(downloads.requestedURLs == [manifestURL, patchURL])
        // The bytes match the hash, so the manifest's size is at fault.
        #expect(service.getCrashHistory().contains("target"))
    }

    @Test
    func reportsPatchDelivery() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let fixture = try makePatchFixture(in: root)
        let downloads = MappingDownloadService(contents: [
            fixture.manifestURL: fixture.manifest,
            fixture.patchURL: fixture.patch,
            fixture.fileURL: fixture.target,
        ])
        let service = makeStorageService(documentsDirectory: root, preferences: fixture.preferences,
            downloadService: downloads, builtInAssetResolver: MappingBuiltInAssetResolver(contents: [:]))

        let result = updateBundle(service, bundleId: "target", manifestURL: fixture.manifestURL,
            manifestHash: fixture.manifestHash, assets: fixture.assets)

        #expect((try? result.get()) == UpdateDelivery(method: .patch, patchFallback: false))
        #expect(downloads.requestedURLs == [fixture.manifestURL, fixture.patchURL])
        #expect(try Data(contentsOf: root.appendingPathComponent("bundle-store/target/index.ios.bundle"))
            == fixture.target)
    }

    @Test
    func brotliPatchProducesItsFile() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let fixture = try makePatchFixture(in: root, algorithm: "bsdiff-brotli",
            patch: try makeBrotliPatch(from: patchFixtureBase, to: patchFixtureTarget))

        let (result, requestedURLs) = install(fixture, in: root)

        #expect((try? result.get()) == UpdateDelivery(method: .patch, patchFallback: false))
        #expect(requestedURLs == [fixture.manifestURL, fixture.patchURL])
        #expect(try Data(contentsOf: root.appendingPathComponent("bundle-store/target/index.ios.bundle"))
            == fixture.target)
    }

    @Test(arguments: ["corrupt", "truncated", "another-output", "bzip2-named-brotli", "brotli-named-bzip2"])
    func brotliPatchThatCannotProduceItsFileFallsBackToTheFile(kind: String) throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let brotliPatch = try makeBrotliPatch(from: patchFixtureBase, to: patchFixtureTarget)
        // Each is served with the hash it has, so only applying it finds the fault.
        let patch: Data = switch kind {
        case "corrupt": brotliPatch.prefix(24) + Data(repeating: 0xFF, count: 40)
        case "truncated": Data(brotliPatch.prefix(brotliPatch.count / 2))
        // Applies, but its output is not what the manifest names.
        case "another-output": try makeBrotliPatch(from: patchFixtureBase, to: Data("another bundle".utf8))
        case "bzip2-named-brotli": try #require(Data(base64Encoded: bsdiffPatchFixtureBase64))
        default: brotliPatch
        }
        let fixture = try makePatchFixture(in: root,
            algorithm: kind == "brotli-named-bzip2" ? "bsdiff" : "bsdiff-brotli", patch: patch)

        let (result, requestedURLs) = install(fixture, in: root)

        #expect((try? result.get()) == UpdateDelivery(method: .manifest, patchFallback: true))
        #expect(requestedURLs == [fixture.manifestURL, fixture.patchURL, fixture.fileURL])
        #expect(try Data(contentsOf: root.appendingPathComponent("bundle-store/target/index.ios.bundle"))
            == fixture.target)
    }

    @Test
    func patchOfAnUnknownAlgorithmIsNeverRequested() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let fixture = try makePatchFixture(in: root, algorithm: "bsdiff-unknown")

        let (result, requestedURLs) = install(fixture, in: root)

        #expect((try? result.get()) == UpdateDelivery(method: .manifest, patchFallback: false))
        #expect(requestedURLs == [fixture.manifestURL, fixture.fileURL])
    }

    @Test
    func reportsPatchDeliveryWithFallbackForAnotherFile() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let baseImage = Data("base image".utf8)
        let targetImage = Data("target image".utf8)
        let imagePath = "assets/image.png"
        let fixture = try makePatchFixture(in: root, extraBaseFiles: [imagePath: baseImage],
            extraTargetFiles: [imagePath: targetImage])
        let imageURL = URL(string: "https://example.com/assets/image.png")!
        let missingPatchURL = URL(string: "https://example.com/assets/image.png.bsdiff")!
        var assets = fixture.assets
        // The image's patch cannot be downloaded, so its full file is.
        assets[imagePath] = ChangedAssetDescriptor(fileUrl: imageURL,
            fileHash: try #require(sha256(targetImage, in: root)),
            patch: BsdiffPatchDescriptor(algorithm: "bsdiff", baseBundleId: "base",
                baseFileHash: try #require(sha256(baseImage, in: root)),
                patchFileHash: String(repeating: "0", count: 64), patchUrl: missingPatchURL))
        let downloads = MappingDownloadService(contents: [
            fixture.manifestURL: fixture.manifest,
            fixture.patchURL: fixture.patch,
            fixture.fileURL: fixture.target,
            imageURL: targetImage,
        ])
        let service = makeStorageService(documentsDirectory: root, preferences: fixture.preferences,
            downloadService: downloads, builtInAssetResolver: MappingBuiltInAssetResolver(contents: [:]))

        let result = updateBundle(service, bundleId: "target", manifestURL: fixture.manifestURL,
            manifestHash: fixture.manifestHash, assets: assets)

        #expect((try? result.get()) == UpdateDelivery(method: .patch, patchFallback: true))
        #expect(Set(downloads.requestedURLs) == [fixture.manifestURL, fixture.patchURL, missingPatchURL, imageURL])
        #expect(!downloads.requestedURLs.contains(fixture.fileURL))
    }

    @Test
    func archiveChosenOverOfferedPatchesIsNotAPatchFallback() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let files = [
            "index.ios.bundle": Data("archive bundle".utf8),
            "assets/image.png": Data("archive image".utf8),
        ]
        let tar = try makeTar(files: files)
        let archive = try brotliCompress(tar)
        let manifest = try makeArchiveManifestData(
            bundleId: "target",
            files: files,
            archiveHash: try #require(sha256(archive, in: root)),
            archiveByteSize: archive.count,
            tarByteSize: tar.count,
            originalDownloadByteSize: 4096
        )
        let manifestURL = URL(string: "https://example.com/manifest.json")!
        let archiveURL = URL(string: "https://example.com/bundle.tar.br")!
        let downloads = MappingDownloadService(contents: [manifestURL: manifest, archiveURL: archive])
        let service = makeStorageService(documentsDirectory: root, downloadService: downloads,
            builtInAssetResolver: MappingBuiltInAssetResolver(contents: [:]))
        // The archive is smaller than either patch for the running built-in
        // bundle, so no patch is tried.
        let result = updateBundle(service, bundleId: "target", manifestURL: manifestURL,
            manifestHash: try #require(sha256(manifest, in: root)), archiveURL: archiveURL,
            assets: Dictionary(uniqueKeysWithValues: try files.map { path, data in
                (path, ChangedAssetDescriptor(
                    fileUrl: URL(string: "https://example.com/files/\(path)")!,
                    fileHash: try #require(sha256(data, in: root)),
                    patch: BsdiffPatchDescriptor(algorithm: "bsdiff", baseBundleId: "builtin-bundle",
                        baseFileHash: String(repeating: "0", count: 64),
                        patchFileHash: String(repeating: "1", count: 64),
                        patchUrl: URL(string: "https://example.com/patches/\(path)")!,
                        byteSize: 4096)
                ))
            }))

        #expect((try? result.get()) == UpdateDelivery(method: .archive, patchFallback: false))
        #expect(downloads.requestedURLs == [manifestURL, archiveURL])
    }

    @Test
    func withNoOtaBundleAPatchForTheBuiltInBundleAppliesToItsPackagedFile() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let fixture = try makeBuiltInPatchFixture(in: root)
        let downloads = MappingDownloadService(contents: fixture.responses)
        let service = makeStorageService(documentsDirectory: root, downloadService: downloads,
            builtInAssetResolver: MappingBuiltInAssetResolver(contents: ["index.ios.bundle": fixture.base]),
            builtInBundleId: builtInPatchBaseBundleId)

        let result = updateBundle(service, bundleId: "target", manifestURL: fixture.manifestURL,
            manifestHash: fixture.manifestHash, assets: fixture.assets)

        #expect((try? result.get()) == UpdateDelivery(method: .patch, patchFallback: false))
        #expect(downloads.requestedURLs == [fixture.manifestURL, fixture.patchURL])
        #expect(try Data(contentsOf: root.appendingPathComponent("bundle-store/target/index.ios.bundle"))
            == fixture.target)
    }

    @Test
    func aBuiltInBundleWhosePackagedBytesDifferDownloadsTheFileInstead() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let fixture = try makeBuiltInPatchFixture(in: root)
        let downloads = MappingDownloadService(contents: fixture.responses)
        // Store processing rewrote the packaged file the patch was made from.
        let service = makeStorageService(documentsDirectory: root, downloadService: downloads,
            builtInAssetResolver: MappingBuiltInAssetResolver(
                contents: ["index.ios.bundle": Data("console.log(\"store-processed\");\n".utf8)]),
            builtInBundleId: builtInPatchBaseBundleId)

        let result = updateBundle(service, bundleId: "target", manifestURL: fixture.manifestURL,
            manifestHash: fixture.manifestHash, assets: fixture.assets)

        #expect((try? result.get()) == UpdateDelivery(method: .manifest, patchFallback: true))
        #expect(downloads.requestedURLs == [fixture.manifestURL, fixture.fileURL])
        #expect(try Data(contentsOf: root.appendingPathComponent("bundle-store/target/index.ios.bundle"))
            == fixture.target)
    }

    @Test
    func aPatchForTheBuiltInBundleIsNotAttemptedWhileAnOtaBundleRunsOrInADebugBuild() throws {
        let otaRoot = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(otaRoot) }
        // "base" runs, and the patch is for the built-in bundle.
        let otaFixture = try makePatchFixture(in: otaRoot)
        let builtInFixture = try makeBuiltInPatchFixture(in: otaRoot)
        let otaDownloads = MappingDownloadService(contents: builtInFixture.responses)
        let otaService = makeStorageService(documentsDirectory: otaRoot, preferences: otaFixture.preferences,
            downloadService: otaDownloads,
            builtInAssetResolver: MappingBuiltInAssetResolver(contents: ["index.ios.bundle": builtInFixture.base]),
            builtInBundleId: builtInPatchBaseBundleId)
        let otaResult = updateBundle(otaService, bundleId: "target", manifestURL: builtInFixture.manifestURL,
            manifestHash: builtInFixture.manifestHash, assets: builtInFixture.assets)
        #expect((try? otaResult.get()) == UpdateDelivery(method: .manifest, patchFallback: false))
        #expect(otaDownloads.requestedURLs == [builtInFixture.manifestURL, builtInFixture.fileURL])

        // A Debug build reports the nil UUID, and has no built-in bundle.
        let debugRoot = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(debugRoot) }
        let nilUUID = "00000000-0000-0000-0000-000000000000"
        let debugFixture = try makeBuiltInPatchFixture(in: debugRoot, baseBundleId: nilUUID)
        let debugDownloads = MappingDownloadService(contents: debugFixture.responses)
        let debugService = makeStorageService(documentsDirectory: debugRoot, downloadService: debugDownloads,
            builtInAssetResolver: MappingBuiltInAssetResolver(contents: ["index.ios.bundle": debugFixture.base]),
            builtInBundleId: nilUUID)
        let debugResult = updateBundle(debugService, bundleId: "target", manifestURL: debugFixture.manifestURL,
            manifestHash: debugFixture.manifestHash, assets: debugFixture.assets)
        #expect((try? debugResult.get()) == UpdateDelivery(method: .manifest, patchFallback: false))
        #expect(debugDownloads.requestedURLs == [debugFixture.manifestURL, debugFixture.fileURL])
    }

    @Test
    func theArchiveChoiceLeavesOutAPatchThisDeviceCannotApply() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let files = [
            "index.ios.bundle": Data("original one".utf8),
            "assets/image.png": Data("original two".utf8),
        ]
        let tar = try makeTar(files: files)
        let archive = try brotliCompress(tar)
        let manifest = try makeArchiveManifestData(
            bundleId: "target",
            files: files,
            archiveHash: try #require(sha256(archive, in: root)),
            archiveByteSize: archive.count,
            tarByteSize: tar.count,
            originalDownloadByteSize: 1
        )
        let manifestURL = URL(string: "https://example.com/manifest.json")!
        let archiveURL = URL(string: "https://example.com/bundle.tar.br")!
        let downloads = MappingDownloadService(contents: [manifestURL: manifest, archiveURL: archive])
        let service = makeStorageService(documentsDirectory: root, downloadService: downloads,
            builtInAssetResolver: MappingBuiltInAssetResolver(contents: [:]))
        // A tiny patch, but for a bundle this device does not run.
        let result = updateBundle(service, bundleId: "target", manifestURL: manifestURL,
            manifestHash: try #require(sha256(manifest, in: root)), archiveURL: archiveURL,
            assets: Dictionary(uniqueKeysWithValues: try files.map { path, data in
                (path, ChangedAssetDescriptor(
                    fileUrl: URL(string: "https://example.com/files/\(path)")!,
                    fileHash: try #require(sha256(data, in: root)),
                    patch: path == "index.ios.bundle"
                        ? BsdiffPatchDescriptor(algorithm: "bsdiff", baseBundleId: "other-base",
                            baseFileHash: String(repeating: "0", count: 64),
                            patchFileHash: String(repeating: "1", count: 64),
                            patchUrl: URL(string: "https://example.com/index.ios.bundle.bsdiff")!,
                            byteSize: 1)
                        : nil
                ))
            }))

        #expect((try? result.get()) == UpdateDelivery(method: .archive, patchFallback: false))
        #expect(downloads.requestedURLs == [manifestURL, archiveURL])
    }

    @Test(arguments: [false, true])
    func theArchiveChoicePricesABuiltInPatchOnlyWhenThePackagedFileIsItsBase(packagedIsBase: Bool) throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let files = [
            "index.ios.bundle": Data("original one".utf8),
            "assets/image.png": Data("original two".utf8),
        ]
        let tar = try makeTar(files: files)
        let archive = try brotliCompress(tar)
        let manifest = try makeArchiveManifestData(
            bundleId: "target",
            files: files,
            archiveHash: try #require(sha256(archive, in: root)),
            archiveByteSize: archive.count,
            tarByteSize: tar.count,
            originalDownloadByteSize: 1
        )
        let manifestURL = URL(string: "https://example.com/manifest.json")!
        let archiveURL = URL(string: "https://example.com/bundle.tar.br")!
        let fileURLs = Dictionary(uniqueKeysWithValues: files.keys.map {
            ($0, URL(string: "https://example.com/files/\($0)")!)
        })
        var responses = [manifestURL: manifest, archiveURL: archive]
        for (path, data) in files { responses[fileURLs[path]!] = data }
        let downloads = MappingDownloadService(contents: responses)
        let baseBytes = Data("console.log(\"base bundle\");\n".utf8)
        // Store processing may have rewritten the packaged file.
        let packaged = packagedIsBase ? baseBytes : Data("console.log(\"store-processed\");\n".utf8)
        let service = makeStorageService(documentsDirectory: root, downloadService: downloads,
            builtInAssetResolver: MappingBuiltInAssetResolver(contents: ["index.ios.bundle": packaged]),
            builtInBundleId: builtInPatchBaseBundleId)
        let result = updateBundle(service, bundleId: "target", manifestURL: manifestURL,
            manifestHash: try #require(sha256(manifest, in: root)), archiveURL: archiveURL,
            assets: Dictionary(uniqueKeysWithValues: try files.map { path, data in
                (path, ChangedAssetDescriptor(
                    fileUrl: fileURLs[path]!,
                    fileHash: try #require(sha256(data, in: root)),
                    patch: path == "index.ios.bundle"
                        ? BsdiffPatchDescriptor(algorithm: "bsdiff", baseBundleId: builtInPatchBaseBundleId,
                            baseFileHash: try #require(sha256(baseBytes, in: root)),
                            patchFileHash: String(repeating: "1", count: 64),
                            patchUrl: URL(string: "https://example.com/index.ios.bundle.bsdiff")!,
                            byteSize: 1)
                        : nil
                ))
            }))

        #expect(result.failureError == nil)
        if packagedIsBase {
            // The tiny patch wins over the archive.
            #expect(downloads.requestedURLs.contains(archiveURL) == false)
        } else {
            // The patch would fall back to the whole file: the archive is cheaper.
            #expect((try? result.get()) == UpdateDelivery(method: .archive, patchFallback: false))
            #expect(downloads.requestedURLs == [manifestURL, archiveURL])
        }
    }

    @Test
    func deliveryDictionaryIsWhatUpdateBundleResolves() {
        let dictionary = UpdateDelivery(method: .patch, patchFallback: true).dictionary
        #expect(dictionary["delivery"] as? String == "patch")
        let patchFallback = dictionary["patchFallback"] as AnyObject
        #expect(patchFallback as? Bool == true)
        // React Native reads a boolean NSNumber as a JS boolean.
        #expect(CFGetTypeID(patchFallback) == CFBooleanGetTypeID())
        #expect(JSONSerialization.isValidJSONObject(dictionary))
        #expect(UpdateDelivery(method: .manifest, patchFallback: false).dictionary["delivery"] as? String == "manifest")
        #expect(UpdateDelivery(method: .archive, patchFallback: false).dictionary["delivery"] as? String == "archive")
    }

    @Test(arguments: [
        ("manifest-hash", true), ("manifest-json", true), ("manifest-bundle-id", true),
        ("file-hash", true), ("file-brotli", true), ("unsafe-path", true),
        ("missing-bundle-file", true), ("descriptor-set", false),
        ("network", false), ("http", false), ("incomplete", false), ("public-key", false),
    ])
    func remembersOnlyFailuresThatProveTheFilesBad(kind: String, rejected: Bool) throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let bytes = Data("target hermes".utf8)
        let hash = try #require(sha256(bytes, in: root))
        let assetPath = kind == "missing-bundle-file" ? "assets/image.png"
            : kind == "unsafe-path" ? "../index.ios.bundle" : "index.ios.bundle"
        let manifest = kind == "manifest-json"
            ? Data("not json".utf8)
            : try makeManifestData(bundleId: kind == "manifest-bundle-id" ? "other" : "target", assets: [assetPath: hash])
        let manifestURL = URL(string: "https://example.com/manifest.json")!
        let fileURL = URL(string: "https://example.com/index.ios.bundle")!
        var contents = [manifestURL: manifest, fileURL: bytes]
        var failures: [URL: Error] = [:]
        switch kind {
        case "file-hash", "file-brotli":
            contents[fileURL] = Data("corrupted bytes".utf8)
        case "network":
            failures[fileURL] = URLError(.networkConnectionLost)
        case "http":
            failures[fileURL] = DownloadError.httpStatus(503)
        case "incomplete":
            failures[fileURL] = DownloadError.incompleteDownload(expected: 100, actual: 40)
        default:
            break
        }
        let downloads = MappingDownloadService(contents: contents, failures: failures)
        let service = makeStorageService(documentsDirectory: root, downloadService: downloads,
            builtInAssetResolver: MappingBuiltInAssetResolver(contents: [:]))
        var descriptors = [assetPath: ChangedAssetDescriptor(fileUrl: fileURL, fileHash: hash,
            fileCompression: kind == "file-brotli" ? "br" : nil)]
        if kind == "descriptor-set" {
            descriptors["assets/extra.png"] = ChangedAssetDescriptor(fileUrl: fileURL, fileHash: hash)
        }
        let manifestHash = kind == "manifest-hash" ? String(repeating: "0", count: 64)
            // A signed hash this build has no public key to verify.
            : kind == "public-key" ? "sig:c2lnbmF0dXJl"
            : try #require(sha256(manifest, in: root))
        let first = updateBundle(service, bundleId: "target", manifestURL: manifestURL,
            manifestHash: manifestHash, assets: descriptors)
        #expect(first.failureError != nil)
        #expect(service.getCrashHistory().contains("target") == rejected)
        #expect(loadCrashedHistory(documentsDirectory: root).bundles.isEmpty)

        let requestsBefore = downloads.requestedURLs.count
        let second = updateBundle(service, bundleId: "target", manifestURL: manifestURL,
            manifestHash: manifestHash, assets: descriptors)
        if rejected {
            // Refused before any request, and not reported as an update failure.
            #expect(downloads.requestedURLs.count == requestsBefore)
            #expect(baseErrorCode(of: second) == "BUNDLE_IN_CRASHED_HISTORY")
            #expect(updateFailure(of: second) == nil)
            #expect(second.failureError?.localizedDescription.contains("failed verification") == true)
        } else {
            #expect(downloads.requestedURLs.count > requestsBefore)
        }
    }

    @Test(arguments: [
        ("framework-a" as Any?, "framework-a" as String?, true),
        (nil, nil, true),
        (nil, "framework-a", true),
        ("framework-a", "framework-b", false),
        ("framework-a", nil, false),
        (42, "42", false),
    ])
    func aManifestThatRequiresAnotherNativeCompatibilityKeyIsRefusedBeforeItsFiles(
        required: Any?, device: String?, installs: Bool
    ) throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let bytes = Data("target hermes".utf8)
        let hash = try #require(sha256(bytes, in: root))
        var object: [String: Any] = ["bundleId": "target", "assets": ["index.ios.bundle": ["fileHash": hash]]]
        if let required { object["nativeCompatibilityKey"] = required }
        let manifest = try JSONSerialization.data(withJSONObject: object)
        let manifestURL = URL(string: "https://example.com/manifest.json")!
        let fileURL = URL(string: "https://example.com/index.ios.bundle")!
        let downloads = MappingDownloadService(contents: [manifestURL: manifest, fileURL: bytes])
        let service = makeStorageService(documentsDirectory: root, downloadService: downloads,
            builtInAssetResolver: MappingBuiltInAssetResolver(contents: [:]))

        let result = updateBundle(service, bundleId: "target", manifestURL: manifestURL,
            manifestHash: try #require(sha256(manifest, in: root)),
            assets: ["index.ios.bundle": ChangedAssetDescriptor(fileUrl: fileURL, fileHash: hash)],
            nativeCompatibilityKey: device)

        if installs {
            #expect(result.failureError == nil)
            #expect(downloads.requestedURLs.contains(fileURL))
            return
        }
        #expect(downloads.requestedURLs == [manifestURL])
        #expect(baseErrorCode(of: result) == "INVALID_BUNDLE")
        #expect(updateFailure(of: result) == UpdateFailure.invalidResponse.with(resource: .manifest))
        #expect(result.failureError?.localizedDescription.contains("native target") == true)
        // The bundle runs on its own target, so it is neither rejected nor
        // remembered, and nothing is staged.
        #expect(!service.getCrashHistory().contains("target"))
        #expect(loadCrashedHistory(documentsDirectory: root).rejectedBundles.isEmpty)
        #expect(service.getCachedBundleURL() == nil)
    }

    @Test
    func clearingCrashHistoryAllowsARejectedBundleAgain() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let service = makeStorageService(documentsDirectory: root,
            downloadService: MappingDownloadService(contents: [:]))
        let manifestURL = URL(string: "https://example.com/manifest.json")!
        _ = updateBundle(service, bundleId: "target", manifestURL: manifestURL,
            manifestHash: String(repeating: "0", count: 64), assets: [:])
        // The manifest request failed without bytes, so nothing is remembered.
        #expect(!service.getCrashHistory().contains("target"))

        let downloads = MappingDownloadService(contents: [manifestURL: Data("bad".utf8)])
        let rejecting = makeStorageService(documentsDirectory: root, downloadService: downloads)
        _ = updateBundle(rejecting, bundleId: "target", manifestURL: manifestURL,
            manifestHash: String(repeating: "0", count: 64), assets: [:])
        #expect(rejecting.getCrashHistory().contains("target"))
        #expect(rejecting.clearCrashHistory())
        #expect(!rejecting.getCrashHistory().contains("target"))
        #expect(loadCrashedHistory(documentsDirectory: root).rejectedBundles.isEmpty)
    }

    @Test
    func rejectedBundlesAreCappedWithoutEvictingCrashes() throws {
        var history = CrashedHistory()
        history.addEntry("crashed")
        for index in 0..<(CrashedHistory.maxRejectedBundles + 3) {
            history.addRejectedBundle("rejected-\(index)", nativeBuildId: "build", now: 1_000)
        }
        #expect(history.contains("crashed"))
        #expect(history.rejectedBundles.count == CrashedHistory.maxRejectedBundles)
        #expect(!history.isRejected("rejected-0", nativeBuildId: "build", now: 1_000))
        #expect(history.isRejected("rejected-\(CrashedHistory.maxRejectedBundles + 2)", nativeBuildId: "build", now: 1_000))

        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let file = root.appendingPathComponent(CrashedHistory.crashedHistoryFilename)
        #expect(history.save(to: file))
        let loaded = CrashedHistory.load(from: file)
        #expect(loaded.bundles.map(\.bundleId) == ["crashed"])
        #expect(loaded.rejectedBundles.map(\.bundleId) == history.rejectedBundles.map(\.bundleId))
    }

    @Test
    func malformedRejectedRecordKeepsCrashHistory() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let file = root.appendingPathComponent(CrashedHistory.crashedHistoryFilename)
        try Data(#"{"bundles":[{"bundleId":"crashed","crashedAt":1,"crashCount":1}],"maxHistorySize":10,"rejectedBundles":"bad"}"#.utf8)
            .write(to: file)
        let loaded = CrashedHistory.load(from: file)
        #expect(loaded.contains("crashed"))
        #expect(loaded.rejectedBundles.isEmpty)
    }

    @Test
    func theRunningBundleIsNeverRejected() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let bundle = try createBundleDirectory(documentsDirectory: root, bundleId: "target")
        try writeBundle(in: bundle, bundleFileName: "index.ios.bundle")
        try writeManifest(in: bundle, bundleId: "target")
        try writeMetadata(documentsDirectory: root,
            BundleMetadata(isolationKey: testIsolationKey, stableBundleId: "target"))
        let manifestURL = URL(string: "https://example.com/manifest.json")!
        let service = makeStorageService(documentsDirectory: root,
            downloadService: MappingDownloadService(contents: [manifestURL: Data("bad".utf8)]))
        let result = updateBundle(service, bundleId: "target", manifestURL: manifestURL,
            manifestHash: String(repeating: "0", count: 64), assets: [:])
        #expect(updateFailure(of: result) == UpdateFailure.hashMismatch.with(resource: .manifest))
        #expect(!service.getCrashHistory().contains("target"))
    }

    @Test
    func aRefusalLastsADayThenTheBundleIsOfferedAgain() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let manifestURL = URL(string: "https://example.com/manifest.json")!
        var clock = Date(timeIntervalSince1970: 1_800_000_000)
        let downloads = MappingDownloadService(contents: [manifestURL: Data("bad".utf8)])
        let service = makeStorageService(documentsDirectory: root, downloadService: downloads, now: { clock })
        _ = updateBundle(service, bundleId: "target", manifestURL: manifestURL,
            manifestHash: String(repeating: "0", count: 64), assets: [:])
        #expect(service.getCrashHistory().contains("target"))

        // Still refused just before a day, with no request.
        clock = clock.addingTimeInterval(24 * 60 * 60 - 1)
        #expect(service.getCrashHistory().contains("target"))
        let refused = updateBundle(service, bundleId: "target", manifestURL: manifestURL,
            manifestHash: String(repeating: "0", count: 64), assets: [:])
        #expect(baseErrorCode(of: refused) == "BUNDLE_IN_CRASHED_HISTORY")
        #expect(downloads.requestedURLs.count == 1)

        // A day after, it is offered and downloaded again.
        clock = clock.addingTimeInterval(1)
        #expect(!service.getCrashHistory().contains("target"))
        let retried = updateBundle(service, bundleId: "target", manifestURL: manifestURL,
            manifestHash: String(repeating: "0", count: 64), assets: [:])
        #expect(updateFailure(of: retried) == UpdateFailure.hashMismatch.with(resource: .manifest))
        #expect(downloads.requestedURLs.count == 2)
        // The new refusal starts a new day.
        #expect(service.getCrashHistory().contains("target"))

        // A refusal dated after now, as after the clock was set back, has expired.
        clock = clock.addingTimeInterval(-60)
        #expect(!service.getCrashHistory().contains("target"))
    }

    @Test
    func aKilledWriteKeepsThePreviousCrashHistory() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let file = root.appendingPathComponent(CrashedHistory.crashedHistoryFilename)
        var history = CrashedHistory()
        history.addEntry("crashed")
        #expect(history.save(to: file))
        // The write goes to a temporary file and replaces the history whole, so
        // no reader ever sees a partial file.
        let before = try FileManager.default.attributesOfItem(atPath: file.path)[.systemFileNumber] as? Int
        history.addRejectedBundle("rejected", nativeBuildId: "build", now: 1_000)
        #expect(history.save(to: file))
        let after = try FileManager.default.attributesOfItem(atPath: file.path)[.systemFileNumber] as? Int
        #expect(before != after)
        #expect(CrashedHistory.load(from: file).contains("crashed"))
    }

    @Test
    func anotherBuildForgetsRejectedBundlesButKeepsCrashes() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        var history = CrashedHistory()
        history.addEntry("crashed")
        history.addRejectedBundle("rejected", nativeBuildId: "builtin-bundle", now: Date().timeIntervalSince1970 * 1000)
        #expect(history.save(to: root
            .appendingPathComponent("bundle-store", isDirectory: true)
            .appendingPathComponent(CrashedHistory.crashedHistoryFilename)))

        // The same isolation key, as an appVersion build of the same version has.
        #expect(makeStorageService(documentsDirectory: root).getCrashHistory().contains("rejected"))
        let otherBuild = makeStorageService(documentsDirectory: root, builtInBundleId: "other-build")
        #expect(otherBuild.getCrashHistory().contains("crashed"))
        #expect(!otherBuild.getCrashHistory().contains("rejected"))
    }

    @Test
    func aBuiltInCopyWhoseManifestSizeFailsIsRemembered() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let bytes = Data("target hermes".utf8)
        let hash = try #require(sha256(bytes, in: root))
        // The packaged file matches the hash, but the manifest expects another size.
        let manifest = try JSONSerialization.data(withJSONObject: [
            "bundleId": "target",
            "assets": ["index.ios.bundle": ["fileHash": hash, "byteSize": bytes.count + 1]],
        ])
        let manifestURL = URL(string: "https://example.com/manifest.json")!
        let fileURL = URL(string: "https://example.com/index.ios.bundle")!
        let downloads = MappingDownloadService(contents: [manifestURL: manifest])
        let service = makeStorageService(documentsDirectory: root, downloadService: downloads,
            builtInAssetResolver: MappingBuiltInAssetResolver(contents: ["index.ios.bundle": bytes]))
        let result = updateBundle(service, bundleId: "target", manifestURL: manifestURL,
            manifestHash: try #require(sha256(manifest, in: root)),
            assets: ["index.ios.bundle": ChangedAssetDescriptor(fileUrl: fileURL, fileHash: hash)])
        #expect(baseErrorCode(of: result) == "SIGNATURE_VERIFICATION_FAILED")
        #expect(service.getCrashHistory().contains("target"))
        #expect(downloads.requestedURLs == [manifestURL])
    }

    @Test
    func aFileProvenBadIsRememberedWhenAnotherFileFailsFirst() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let bundleBytes = Data("target hermes".utf8)
        let imageBytes = Data("target image".utf8)
        let manifest = try makeManifestData(bundleId: "target", assets: [
            "index.ios.bundle": try #require(sha256(bundleBytes, in: root)),
            "assets/image.png": try #require(sha256(imageBytes, in: root)),
        ])
        let manifestURL = URL(string: "https://example.com/manifest.json")!
        let bundleURL = URL(string: "https://example.com/index.ios.bundle")!
        let imageURL = URL(string: "https://example.com/assets/image.png")!
        // Both downloads start; the image fails first, the corrupt bundle after.
        let downloads = StaggeredDownloadService(
            contents: [manifestURL: manifest, bundleURL: Data("corrupted bytes".utf8)],
            failures: [imageURL: DownloadError.httpStatus(404)],
            delays: [imageURL: 0.1, bundleURL: 0.4]
        )
        let service = makeStorageService(documentsDirectory: root, downloadService: downloads,
            builtInAssetResolver: MappingBuiltInAssetResolver(contents: [:]))
        let result = updateBundle(service, bundleId: "target", manifestURL: manifestURL,
            manifestHash: try #require(sha256(manifest, in: root)),
            assets: [
                "index.ios.bundle": ChangedAssetDescriptor(fileUrl: bundleURL,
                    fileHash: try #require(sha256(bundleBytes, in: root))),
                "assets/image.png": ChangedAssetDescriptor(fileUrl: imageURL,
                    fileHash: try #require(sha256(imageBytes, in: root))),
            ])
        #expect(result.failureError != nil)
        #expect(service.getCrashHistory().contains("target"))
    }

    @Test
    func anInstallQueuedBehindARefusalIsRefusedToo() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let bytes = Data("target hermes".utf8)
        let hash = try #require(sha256(bytes, in: root))
        let manifest = try makeManifestData(bundleId: "target", assets: ["index.ios.bundle": hash])
        let manifestURL = URL(string: "https://example.com/manifest.json")!
        let fileURL = URL(string: "https://example.com/index.ios.bundle")!
        // The first download is corrupt; a second would be intact.
        let downloads = SequencedDownloadService(contents: [
            manifestURL: [manifest, manifest],
            fileURL: [Data("corrupted bytes".utf8), bytes],
        ])
        let service = makeStorageService(documentsDirectory: root, downloadService: downloads,
            builtInAssetResolver: MappingBuiltInAssetResolver(contents: [:]))
        let assets = ["index.ios.bundle": ChangedAssetDescriptor(fileUrl: fileURL, fileHash: hash)]
        let manifestHash = try #require(sha256(manifest, in: root))
        // Both installs are queued before either runs.
        let group = DispatchGroup()
        var results: [Result<UpdateDelivery, Error>] = []
        let lock = NSLock()
        for _ in 0..<2 {
            group.enter()
            service.updateBundle(bundleId: "target", manifestUrl: manifestURL, manifestFileHash: manifestHash,
                assets: assets, progressHandler: { _ in }) { result in
                lock.lock()
                results.append(result)
                lock.unlock()
                group.leave()
            }
        }
        #expect(group.wait(timeout: .now() + 5) == .success)
        #expect(results.count == 2)
        #expect(results.allSatisfy { $0.failureError != nil })
        #expect(downloads.requestCount == 2)
        #expect(service.getCrashHistory().contains("target"))
        #expect(loadMetadata(documentsDirectory: root)?.stagingBundleId == nil)
    }

    @Test
    func aLocalReadFailureIsNotRemembered() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let bytes = Data("target hermes".utf8)
        let hash = try #require(sha256(bytes, in: root))
        let manifest = try makeManifestData(bundleId: "target", assets: ["index.ios.bundle": hash])
        let manifestURL = URL(string: "https://example.com/manifest.json")!
        let fileURL = URL(string: "https://example.com/index.ios.bundle")!
        // The verified manifest names the platform bundle, but staging can't stat it.
        let service = makeStorageService(documentsDirectory: root,
            fileSystem: FailingStagedBundleStatFileSystem(documentsDirectory: root),
            downloadService: MappingDownloadService(contents: [manifestURL: manifest, fileURL: bytes]),
            builtInAssetResolver: MappingBuiltInAssetResolver(contents: [:]))
        let result = updateBundle(service, bundleId: "target", manifestURL: manifestURL,
            manifestHash: try #require(sha256(manifest, in: root)),
            assets: ["index.ios.bundle": ChangedAssetDescriptor(fileUrl: fileURL, fileHash: hash)])
        #expect(baseErrorCode(of: result) == "INVALID_BUNDLE")
        #expect(!service.getCrashHistory().contains("target"))
    }

    @Test
    func crashedBundleRejectionIsNotClassified() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        var history = CrashedHistory()
        history.addEntry("target")
        #expect(history.save(to: root
            .appendingPathComponent("bundle-store", isDirectory: true)
            .appendingPathComponent(CrashedHistory.crashedHistoryFilename)))
        let service = makeStorageService(documentsDirectory: root)
        let result = updateBundle(service, bundleId: "target",
            manifestURL: URL(string: "https://example.com/manifest.json")!,
            manifestHash: String(repeating: "0", count: 64), assets: [:])
        let error = try #require(result.failureError)
        #expect(!(error is UpdateFailureError))
        #expect(baseErrorCode(of: result) == "BUNDLE_IN_CRASHED_HISTORY")
        #expect(UpdateFailureError.rejectionError(for: error).userInfo[UpdateFailure.stageKey] == nil)
    }

    @Test
    func staleSelectionAtActivationIsNotClassified() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let bytes = Data("target hermes".utf8)
        let hash = try #require(sha256(bytes, in: root))
        let manifest = try makeManifestData(bundleId: "target", assets: ["index.ios.bundle": hash])
        let manifestURL = URL(string: "https://example.com/manifest.json")!
        let fileURL = URL(string: "https://example.com/index.ios.bundle")!
        let service = makeStorageService(documentsDirectory: root,
            downloadService: MappingDownloadService(contents: [manifestURL: manifest, fileURL: bytes]),
            builtInAssetResolver: MappingBuiltInAssetResolver(contents: [:]))
        #expect(service.acceptReleaseCatalog(catalogId: "project-a", scopeKey: "scope-production",
            generation: 1, catalogHash: "hash-1", channel: "production", selectionContextHash: "context-1"))
        // A newer catalog arrives while the bundle downloads.
        #expect(service.acceptReleaseCatalog(catalogId: "project-a", scopeKey: "scope-production",
            generation: 2, catalogHash: "hash-2", channel: "production", selectionContextHash: "context-2"))

        let result = updateBundle(service, bundleId: "target", manifestURL: manifestURL,
            manifestHash: try #require(sha256(manifest, in: root)),
            assets: ["index.ios.bundle": ChangedAssetDescriptor(fileUrl: fileURL, fileHash: hash)],
            selection: releaseSelection(releaseId: "release-one", bundleId: "target",
                generation: 1, catalogHash: "hash-1", selectionContextHash: "context-1"))
        let error = try #require(result.failureError)
        #expect(!(error is UpdateFailureError))
        let rejection = UpdateFailureError.rejectionError(for: error)
        #expect(rejection.userInfo[UpdateFailure.stageKey] == nil)
        #expect(rejection.userInfo[UpdateFailure.reasonKey] == nil)
        #expect((rejection.userInfo[NSUnderlyingErrorKey] as? NSError)?.localizedDescription
            == "Release catalog selection is stale")
        #expect(loadMetadata(documentsDirectory: root)?.stagingBundleId == nil)
    }

    @Test
    func selectionStaysWithItsOwnStaging() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let bytes = Data("target hermes".utf8)
        let hash = try #require(sha256(bytes, in: root))
        let manifest = try makeManifestData(bundleId: "target", assets: ["index.ios.bundle": hash])
        let manifestURL = URL(string: "https://example.com/manifest.json")!
        let fileURL = URL(string: "https://example.com/index.ios.bundle")!
        let missingURL = URL(string: "https://example.com/missing.ios.bundle")!
        let service = makeStorageService(documentsDirectory: root,
            downloadService: MappingDownloadService(contents: [manifestURL: manifest, fileURL: bytes]),
            builtInAssetResolver: MappingBuiltInAssetResolver(contents: [:]))
        #expect(service.acceptReleaseCatalog(catalogId: "project-a", scopeKey: "scope-production",
            generation: 1, catalogHash: "hash-1", channel: "production", selectionContextHash: "context-1"))
        let manifestHash = try #require(sha256(manifest, in: root))

        let failed = updateBundle(service, bundleId: "target", manifestURL: manifestURL,
            manifestHash: manifestHash,
            assets: ["index.ios.bundle": ChangedAssetDescriptor(fileUrl: missingURL, fileHash: hash)],
            selection: releaseSelection(releaseId: "release-one", bundleId: "target",
                generation: 1, catalogHash: "hash-1", selectionContextHash: "context-1"))
        #expect(failed.failureError != nil)

        // A later staging of the same bundle without a selection stages a
        // bare bundle, not the failed staging's Release.
        let staged = updateBundle(service, bundleId: "target", manifestURL: manifestURL,
            manifestHash: manifestHash,
            assets: ["index.ios.bundle": ChangedAssetDescriptor(fileUrl: fileURL, fileHash: hash)])
        #expect(staged.failureError == nil)
        let selection = try #require(loadMetadata(documentsDirectory: root)?.stagingSelection)
        #expect(selection.bundleId == "target")
        #expect(selection.releaseId == nil)
        // A check from before that staging no longer stages over it.
        #expect(service.isReleaseSelectionCurrent(catalogId: "project-a", scopeKey: "scope-production",
            generation: 1, catalogHash: "hash-1", channel: "production", selectionContextHash: "context-1") == false)
    }

    #if os(macOS)
    @Test
    func tarExtractorReportsAFullDiskAsAStorageFailure() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let payload = deterministicNoise(count: 2 * 1024 * 1024, seed: 2087)
        let tarURL = root.appendingPathComponent("bundle.tar")
        try makeTar(files: ["index.ios.bundle": payload]).write(to: tarURL)

        try withFullDiskVolume(in: root) { volume in
            let error = #expect(throws: Error.self) {
                try TarArchiveExtractor.extract(
                    from: tarURL.path,
                    to: volume.appendingPathComponent("extracted").path,
                    expectedFiles: ["index.ios.bundle": Int64(payload.count)]
                )
            }
            #expect(error.flatMap {
                UpdateFailureClassifier.classify($0, during: .extraction)
            } == .storage)
        }
    }

    @Test
    func brotliDecompressorReportsAFullDiskAsAStorageFailure() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let compressedURL = root.appendingPathComponent("bundle.tar.br")
        try brotliCompress(Data(count: 4 * 1024 * 1024)).write(to: compressedURL)

        try withFullDiskVolume(in: root) { volume in
            let error = #expect(throws: Error.self) {
                try BrotliFileDecompressor.decompress(
                    from: compressedURL.path,
                    to: volume.appendingPathComponent("bundle.tar").path
                )
            }
            #expect(error.flatMap {
                UpdateFailureClassifier.classify($0, during: .extraction)
            } == .storage)
        }
    }
    #endif

    @Test
    func tarExtractorRejectsUnsafePathsAndWrongLogicalSizes() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let unsafeTar = try makeTar(files: ["../escape": Data("x".utf8)])
        let unsafeURL = root.appendingPathComponent("unsafe.tar")
        try unsafeTar.write(to: unsafeURL)
        #expect(throws: Error.self) {
            try TarArchiveExtractor.extract(
                from: unsafeURL.path,
                to: root.appendingPathComponent("unsafe-output").path,
                expectedFiles: ["index.ios.bundle": 1]
            )
        }

        let sizeTar = try makeTar(files: ["index.ios.bundle": Data("bytes".utf8)])
        let sizeURL = root.appendingPathComponent("size.tar")
        try sizeTar.write(to: sizeURL)
        #expect(throws: Error.self) {
            try TarArchiveExtractor.extract(
                from: sizeURL.path,
                to: root.appendingPathComponent("size-output").path,
                expectedFiles: ["index.ios.bundle": 4]
            )
        }

        let invalidMagicTar = try makeTar(
            files: ["index.ios.bundle": Data("bytes".utf8)],
            headerMagic: "badbad"
        )
        let invalidMagicURL = root.appendingPathComponent("invalid-magic.tar")
        try invalidMagicTar.write(to: invalidMagicURL)
        #expect(throws: Error.self) {
            try TarArchiveExtractor.extract(
                from: invalidMagicURL.path,
                to: root.appendingPathComponent("invalid-magic-output").path,
                expectedFiles: ["index.ios.bundle": 5]
            )
        }

        var partialTrailingBlockTar = sizeTar
        partialTrailingBlockTar.append(0)
        let partialTrailingBlockURL = root.appendingPathComponent("partial-trailing-block.tar")
        try partialTrailingBlockTar.write(to: partialTrailingBlockURL)
        #expect(throws: Error.self) {
            try TarArchiveExtractor.extract(
                from: partialTrailingBlockURL.path,
                to: root.appendingPathComponent("partial-trailing-output").path,
                expectedFiles: ["index.ios.bundle": 5]
            )
        }
    }

    @Test
    func metadataInAnotherSchemaIsNotLoaded() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let stable = try createBundleDirectory(documentsDirectory: root, bundleId: "stable-bundle")
        try writeBundle(in: stable, bundleFileName: "index.ios.bundle")
        try writeManifest(in: stable, bundleId: "stable-bundle")
        let metadata: [String: Any] = [
            "schema": "metadata-v3",
            "isolation_key": testIsolationKey,
            "stable_bundle_id": "stable-bundle",
            "verification_pending": false,
            "updated_at": 0,
        ]
        try JSONSerialization.data(withJSONObject: metadata).write(to: root
            .appendingPathComponent("bundle-store", isDirectory: true)
            .appendingPathComponent(BundleMetadata.metadataFilename))

        let preferences = InMemoryPreferencesService()
        try preferences.setItem(stable.appendingPathComponent("index.ios.bundle").path, forKey: "HotUpdaterBundleURL")

        #expect(loadMetadata(documentsDirectory: root) == nil)
        let service = makeStorageService(documentsDirectory: root, preferences: preferences)
        #expect(service.prepareLaunch(bundle: .main, pendingRecovery: nil).launchedBundleId == nil)
        #expect(service.getBundleId() == nil)
        #expect(service.getBaseURL() == "")
    }

    @Test
    func changedIsolationKeyRemovesTheBundles() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let stable = try createBundleDirectory(documentsDirectory: root, bundleId: "stable-bundle")
        try writeBundle(in: stable, bundleFileName: "index.ios.bundle")
        try writeManifest(in: stable, bundleId: "stable-bundle")
        try writeMetadata(documentsDirectory: root,
            BundleMetadata(isolationKey: "another-isolation-key", stableBundleId: "stable-bundle"))

        let service = makeStorageService(documentsDirectory: root)

        #expect(!FileManager.default.fileExists(atPath: stable.path))
        #expect(service.prepareLaunch(bundle: .main, pendingRecovery: nil).launchedBundleId == nil)
    }

    @Test
    func aStoreKeyedByTheOldFingerprintFormatIsWipedOnce() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let store = root.appendingPathComponent("bundle-store", isDirectory: true)
        let config = HotUpdaterConfig()
        try HotUpdaterMainBundle(config: config).claim(.main, fingerprintHash: "fingerprint")
        let main = HotUpdaterInstanceEnvironment.main(config: config)
        // Before: fingerprint + app version + channel.
        let oldKey = "hotupdater_fingerprint_1.0.0_production_"
        let newKey = main.isolationKey(appVersion: "1.0.0", minBundleId: "0199b0f2-6c3a-7000-8000-000000000001")
        #expect(newKey == "hotupdater_fingerprint_0199b0f2-6c3a-7000-8000-000000000001_production_")
        #expect(newKey != oldKey)
        let downloaded = try stageLaunchableBundle(in: store, bundleId: "downloaded-bundle", isolationKey: oldKey)

        // The first launch with the new key discards the old store.
        let upgraded = makeInstanceStorageService(documentsDirectory: root, instance: main, isolationKey: newKey)
        #expect(!FileManager.default.fileExists(atPath: downloaded.path))
        #expect(upgraded.peekLaunchBundleId() == nil)

        // A bundle staged under the new key survives the next launches.
        let next = try stageLaunchableBundle(in: store, bundleId: "next-bundle", isolationKey: newKey)
        for _ in 0..<2 {
            let relaunched = makeInstanceStorageService(documentsDirectory: root, instance: main, isolationKey: newKey)
            #expect(FileManager.default.fileExists(atPath: next.path))
            #expect(relaunched.peekLaunchBundleId() == "next-bundle")
        }
    }

    // MARK: - Instance names

    @Test
    func mainKeepsTodaysDirectories() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let service = makeStorageService(documentsDirectory: root)

        #expect(try service.bundleStoreDir().get() == root.appendingPathComponent("bundle-store").path)
        #expect(try service.tempDir().get() == root.appendingPathComponent("bundle-temp").path)
        #expect(!FileManager.default.fileExists(
            atPath: root.appendingPathComponent(HotUpdaterInstanceEnvironment.instancesDirectoryName).path
        ))
    }

    @Test
    func namedInstancesStageAndLaunchTheirOwnBundles() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let widget = try HotUpdaterInstanceEnvironment(name: "widget", bundle: namedTestBundle)
        let mainBytes = Data("main hermes".utf8)
        let widgetBytes = Data("widget hermes".utf8)
        let mainManifest = try makeManifestData(bundleId: "main-bundle",
            assets: ["index.ios.bundle": try #require(sha256(mainBytes, in: root))])
        let widgetManifest = try makeManifestData(bundleId: "widget-bundle",
            assets: ["index.ios.bundle": try #require(sha256(widgetBytes, in: root))])
        let downloads = MappingDownloadService(contents: [
            URL(string: "https://example.com/main/manifest.json")!: mainManifest,
            URL(string: "https://example.com/main/index.ios.bundle")!: mainBytes,
            URL(string: "https://example.com/widget/manifest.json")!: widgetManifest,
            URL(string: "https://example.com/widget/index.ios.bundle")!: widgetBytes,
        ])
        let resolver = MappingBuiltInAssetResolver(contents: [:])
        let main = makeStorageService(documentsDirectory: root, downloadService: downloads,
            builtInAssetResolver: resolver)
        let widgetService = makeInstanceStorageService(documentsDirectory: root, instance: widget,
            isolationKey: widgetIsolationKey, downloadService: downloads, builtInAssetResolver: resolver)

        for (service, name, bytes, manifest) in [
            (main, "main", mainBytes, mainManifest),
            (widgetService, "widget", widgetBytes, widgetManifest),
        ] {
            let result = updateBundle(service, bundleId: "\(name)-bundle",
                manifestURL: URL(string: "https://example.com/\(name)/manifest.json")!,
                manifestHash: try #require(sha256(manifest, in: root)),
                assets: ["index.ios.bundle": ChangedAssetDescriptor(
                    fileUrl: URL(string: "https://example.com/\(name)/index.ios.bundle")!,
                    fileHash: try #require(sha256(bytes, in: root)))])
            #expect(result.failureError == nil)
        }

        let widgetStore = instanceStoreDirectory(documentsDirectory: root, instance: widget)
        #expect(FileManager.default.fileExists(atPath: root.appendingPathComponent("bundle-store/main-bundle").path))
        #expect(!FileManager.default.fileExists(atPath: root.appendingPathComponent("bundle-store/widget-bundle").path))
        #expect(FileManager.default.fileExists(atPath: widgetStore.appendingPathComponent("widget-bundle").path))
        #expect(!FileManager.default.fileExists(atPath: widgetStore.appendingPathComponent("main-bundle").path))

        let mainLaunch = makeStorageService(documentsDirectory: root)
            .prepareLaunch(bundle: .main, pendingRecovery: nil)
        let widgetLaunch = makeInstanceStorageService(documentsDirectory: root, instance: widget,
            isolationKey: widgetIsolationKey).prepareLaunch(bundle: .main, pendingRecovery: nil)
        #expect(mainLaunch.launchedBundleId == "main-bundle")
        #expect(widgetLaunch.launchedBundleId == "widget-bundle")
        #expect(try Data(contentsOf: try #require(widgetLaunch.bundleURL)) == widgetBytes)
    }

    @Test(arguments: [true, false])
    func anIsolationKeyChangeLeavesTheOtherInstancesBundles(changeMain: Bool) throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let widget = try HotUpdaterInstanceEnvironment(name: "widget", bundle: namedTestBundle)
        let (mainBundle, widgetBundle) = try stageMainAndWidget(documentsDirectory: root, widget: widget)

        if changeMain {
            _ = makeInstanceStorageService(documentsDirectory: root, instance: .main, isolationKey: "main-key-2")
        } else {
            _ = makeInstanceStorageService(documentsDirectory: root, instance: widget, isolationKey: "widget-key-2")
        }

        #expect(FileManager.default.fileExists(atPath: mainBundle.path) != changeMain)
        #expect(FileManager.default.fileExists(atPath: widgetBundle.path) == changeMain)
        if changeMain {
            #expect(makeInstanceStorageService(documentsDirectory: root, instance: widget,
                isolationKey: widgetIsolationKey).peekLaunchBundleId() == "widget-bundle")
        } else {
            #expect(makeStorageService(documentsDirectory: root).peekLaunchBundleId() == "main-bundle")
        }
    }

    // MARK: - Metadata after an isolation key change

    @Test(arguments: [false, true])
    func anIsolationKeyChangeForgetsTheBundlesItDeletes(verificationPending: Bool) throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let bundle = try stageBundleUnderOriginalKey(root, verificationPending: verificationPending)

        // A build of another key that writes nothing, such as one with no network.
        let otherBuild = makeInstanceStorageService(documentsDirectory: root, instance: .main, isolationKey: "other-key")
        _ = otherBuild.prepareLaunch(bundle: .main, pendingRecovery: nil)
        #expect(FileManager.default.fileExists(atPath: bundle.path) == false)

        // The original build finds its key again, and nothing it names.
        let back = makeInstanceStorageService(documentsDirectory: root, instance: .main, isolationKey: originalKey)
        #expect(back.prepareLaunch(bundle: .main, pendingRecovery: nil).launchedBundleId == nil)
        #expect(back.getActiveUpdateState()["activeSelection"] is NSNull)
        #expect(back.getActiveUpdateState()["stableSelection"] is NSNull)
        // It never launched here, so nothing refuses it when it is offered again.
        #expect(back.getCrashHistory().contains("ota-bundle") == false)
    }

    // MARK: - A newer build under the same isolation key

    // https://github.com/gronxb/hot-updater/issues/2053: the appVersion
    // strategy's key has no build in it, so a build installed over another of
    // the same app version finds the other's bundles.
    @Test(arguments: [false, true])
    func aBuildNeverLaunchesAStoredBundleOlderThanTheOneItEmbeds(verificationPending: Bool) throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let bundle = try stageOtaBundle(root, verificationPending: verificationPending)

        // Build B of the same app version embeds a bundle built after the OTA.
        let buildB = makeStorageService(documentsDirectory: root, builtInBundleId: newerBuildBundleId)

        #expect(buildB.peekLaunchBundleId() == nil)
        #expect(buildB.prepareLaunch(bundle: .main, pendingRecovery: nil).launchedBundleId == nil)
        #expect(FileManager.default.fileExists(atPath: bundle.path) == false)
        #expect(buildB.getActiveUpdateState()["activeSelection"] is NSNull)
        #expect(buildB.getActiveUpdateState()["stableSelection"] is NSNull)
        // It did not fail, so nothing refuses it on a build it is newer than.
        #expect(buildB.getCrashHistory().contains(otaBundleId) == false)
        // The scope is the same, so an older catalog is still refused.
        #expect(try #require(loadMetadata(documentsDirectory: root)).highestSeenCatalogs == otaHighWater)
    }

    @Test
    func aBuildKeepsANewerStagedBundleOverAnOlderStableOne() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let stable = try createBundleDirectory(documentsDirectory: root, bundleId: otaBundleId)
        try writeBundle(in: stable, bundleFileName: "index.ios.bundle")
        try writeManifest(in: stable, bundleId: otaBundleId)
        let staged = try createBundleDirectory(documentsDirectory: root, bundleId: newerOtaBundleId)
        try writeBundle(in: staged, bundleFileName: "index.ios.bundle")
        try writeManifest(in: staged, bundleId: newerOtaBundleId)
        try writeMetadata(documentsDirectory: root, BundleMetadata(
            isolationKey: testIsolationKey,
            stableBundleId: otaBundleId,
            stagingBundleId: newerOtaBundleId,
            verificationPending: true,
            pendingTransition: PendingBundleTransition(
                fromBundleId: otaBundleId,
                toBundleId: newerOtaBundleId,
                updateStrategy: .appVersion
            ),
            highestSeenCatalogs: otaHighWater
        ))

        let buildB = makeStorageService(documentsDirectory: root, builtInBundleId: newerBuildBundleId)

        let launch = buildB.prepareLaunch(bundle: .main, pendingRecovery: nil)
        #expect(launch.launchedBundleId == newerOtaBundleId)
        #expect(launch.shouldRollbackOnCrash)
        #expect(FileManager.default.fileExists(atPath: staged.path))
        #expect(FileManager.default.fileExists(atPath: stable.path) == false)
        let metadata = try #require(loadMetadata(documentsDirectory: root))
        #expect(metadata.stableBundleId == nil)
        #expect(metadata.highestSeenCatalogs == otaHighWater)
        // A rollback of the staged bundle returns to the built-in one.
        #expect(metadata.pendingTransition?.fromBundleId == newerBuildBundleId)
        #expect(metadata.pendingTransition?.toBundleId == newerOtaBundleId)
    }

    @Test
    func aBuildKeepsAStoredBundleNewerThanTheOneItEmbeds() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let bundle = try stageOtaBundle(root)

        // The build the OTA was deployed for, or a rebuild from before it.
        let buildA = makeStorageService(documentsDirectory: root, builtInBundleId: olderBuildBundleId)

        #expect(buildA.prepareLaunch(bundle: .main, pendingRecovery: nil).launchedBundleId == otaBundleId)
        #expect(FileManager.default.fileExists(atPath: bundle.path))
    }

    @Test
    func anIsolationKeyChangeClearsTheMetadataBeforeItDeletesTheBundles() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let bundle = try stageBundleUnderOriginalKey(root)
        var bundleExistedAtWrite: Bool?
        var written: BundleMetadata?

        _ = makeInstanceStorageService(
            documentsDirectory: root,
            instance: .main,
            isolationKey: "other-key",
            metadataWriter: { metadata, file in
                bundleExistedAtWrite = FileManager.default.fileExists(atPath: bundle.path)
                written = metadata
                return metadata.save(to: file)
            }
        )

        // A crash after this write leaves only files that nothing names.
        #expect(bundleExistedAtWrite == true)
        #expect(written?.isolationKey == "other-key")
        #expect(written?.stagingBundleId == nil)
        #expect(written?.stagingSelection == nil)
        #expect(FileManager.default.fileExists(atPath: bundle.path) == false)
    }

    @Test
    func aFailedMetadataWriteKeepsTheBundlesAndTheNextStartCleansThem() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let bundle = try stageBundleUnderOriginalKey(root)

        _ = makeInstanceStorageService(
            documentsDirectory: root,
            instance: .main,
            isolationKey: "other-key",
            metadataWriter: { _, _ in false }
        )

        // What is stored and what is on disk still agree.
        #expect(FileManager.default.fileExists(atPath: bundle.path))
        #expect(makeInstanceStorageService(documentsDirectory: root, instance: .main, isolationKey: originalKey)
            .peekLaunchBundleId() == "ota-bundle")

        _ = makeInstanceStorageService(documentsDirectory: root, instance: .main, isolationKey: "other-key")
        #expect(FileManager.default.fileExists(atPath: bundle.path) == false)
    }

    @Test
    func aKeyChangeReadsMetadataAReleasedVersionWrote() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let bundle = try stageBundleUnderOriginalKey(root)
        try writeReleasedMetadata(root, stagingBundleId: "ota-bundle")

        _ = makeInstanceStorageService(documentsDirectory: root, instance: .main, isolationKey: "other-key")

        #expect(FileManager.default.fileExists(atPath: bundle.path) == false)
        let back = makeInstanceStorageService(documentsDirectory: root, instance: .main, isolationKey: originalKey)
        #expect(back.getActiveUpdateState()["activeSelection"] is NSNull)
    }

    /// The state a released version's cleanup left behind, under the same key:
    /// an appVersion build of the same version, or the deprecated verbatim key.
    @Test(arguments: [false, true])
    func settlingForgetsAVerifiedBundleWithoutFiles(releasedFormat: Bool) throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        if releasedFormat {
            try writeReleasedMetadata(root, stagingBundleId: "ota-bundle")
        } else {
            try writeMetadata(documentsDirectory: root, BundleMetadata(
                isolationKey: originalKey,
                stagingBundleId: "ota-bundle",
                stagingSelection: otaSelection
            ))
        }
        let service = makeInstanceStorageService(documentsDirectory: root, instance: .main, isolationKey: originalKey)

        service.settlePreviousLaunch { nil }

        #expect(service.getActiveUpdateState()["activeSelection"] is NSNull)
        #expect(service.prepareLaunch(bundle: .main, pendingRecovery: nil).launchedBundleId == nil)
        #expect(service.getCrashHistory().bundles.isEmpty)
        #expect(service.notifyAppReady()["status"] as? String == LaunchReportStatus.unchanged.rawValue)
    }

    @Test
    func settlingKeepsTheStableBundleWhenOnlyTheStagedOneLostItsFiles() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let stable = try createBundleDirectory(documentsDirectory: root, bundleId: "stable-bundle")
        try writeBundle(in: stable, bundleFileName: "index.ios.bundle")
        try writeManifest(in: stable, bundleId: "stable-bundle")
        try writeMetadata(documentsDirectory: root, BundleMetadata(
            isolationKey: originalKey,
            stableBundleId: "stable-bundle",
            stagingBundleId: "ota-bundle",
            stagingSelection: otaSelection
        ))
        let service = makeInstanceStorageService(documentsDirectory: root, instance: .main, isolationKey: originalKey)

        #expect(service.prepareLaunch(bundle: .main, pendingRecovery: nil).launchedBundleId == "stable-bundle")

        let active = try #require(service.getActiveUpdateState()["activeSelection"] as? [String: Any])
        #expect(active["bundleId"] as? String == "stable-bundle")
    }

    /// A rollback to a stable bundle whose files were gone left its selection active.
    @Test
    func settlingForgetsASelectionARollbackLeftWithoutABundle() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        try writeMetadata(documentsDirectory: root, BundleMetadata(
            isolationKey: originalKey,
            stagingSelection: otaSelection
        ))
        let service = makeInstanceStorageService(documentsDirectory: root, instance: .main, isolationKey: originalKey)

        service.settlePreviousLaunch { nil }

        #expect(service.getActiveUpdateState()["activeSelection"] is NSNull)
    }

    @Test
    func settlingKeepsWhatHasNoFilesByDesign() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let builtInSelection = PersistedSelection(
            kind: "BUILTIN",
            releaseId: "rollback-release",
            bundleId: "builtin-bundle",
            catalogId: "project-a",
            scopeKey: "scope-production",
            generation: 2,
            catalogHash: "hash",
            channel: "production",
            selectionContextHash: "context"
        )
        let pending = try createBundleDirectory(documentsDirectory: root, bundleId: "pending-bundle")
        try writeBundle(in: pending, bundleFileName: "index.ios.bundle")
        try writeManifest(in: pending, bundleId: "pending-bundle")
        // iOS records the built-in bundle as the stable one under a staged first OTA.
        try writeMetadata(documentsDirectory: root, BundleMetadata(
            isolationKey: originalKey,
            stableBundleId: "builtin-bundle",
            stagingBundleId: "pending-bundle",
            verificationPending: true
        ))
        let service = makeInstanceStorageService(documentsDirectory: root, instance: .main, isolationKey: originalKey)
        service.settlePreviousLaunch { nil }
        let metadata = try #require(BundleMetadata.load(
            from: bundleStoreMetadataURL(root),
            expectedIsolationKey: originalKey
        ))
        #expect(metadata.stableBundleId == "builtin-bundle")
        #expect(metadata.stagingBundleId == "pending-bundle")
        #expect(metadata.verificationPending)

        try writeMetadata(documentsDirectory: root, BundleMetadata(
            isolationKey: originalKey,
            stagingSelection: builtInSelection
        ))
        let builtIn = makeInstanceStorageService(documentsDirectory: root, instance: .main, isolationKey: originalKey)
        builtIn.settlePreviousLaunch { nil }
        let active = try #require(builtIn.getActiveUpdateState()["activeSelection"] as? [String: Any])
        #expect(active["kind"] as? String == "BUILTIN")
    }

    @Test(arguments: [true, false])
    func aChannelResetLeavesTheOtherInstancesBundles(resetMain: Bool) throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let widget = try HotUpdaterInstanceEnvironment(name: "widget", bundle: namedTestBundle)
        let (mainBundle, widgetBundle) = try stageMainAndWidget(documentsDirectory: root, widget: widget)
        let main = makeStorageService(documentsDirectory: root)
        let widgetService = makeInstanceStorageService(documentsDirectory: root, instance: widget,
            isolationKey: widgetIsolationKey)

        #expect(try (resetMain ? main : widgetService).resetChannel().get())

        #expect(FileManager.default.fileExists(atPath: mainBundle.path) != resetMain)
        #expect(FileManager.default.fileExists(atPath: widgetBundle.path) == resetMain)
        #expect(main.peekLaunchBundleId() == (resetMain ? nil : "main-bundle"))
        #expect(widgetService.peekLaunchBundleId() == (resetMain ? "widget-bundle" : nil))
    }

    @Test
    func deferredInstallCleanupKeepsNewerPromotedBundleAndRollbackTarget() throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let ids = ["old-target", "obsolete", "rollback", "latest"]
        for id in ids {
            let bundle = try createBundleDirectory(documentsDirectory: root, bundleId: id)
            try writeBundle(in: bundle, bundleFileName: "index.ios.bundle")
            try writeManifest(in: bundle, bundleId: id)
        }
        try writeMetadata(documentsDirectory: root, BundleMetadata(
            isolationKey: testIsolationKey, stableBundleId: "rollback", stagingBundleId: "latest", verificationPending: true
        ))
        let service = makeStorageService(documentsDirectory: root)
        try service.cleanupAfterInstall(keeping: ["old-target"]).get()
        #expect(service.prepareLaunch(bundle: .main, pendingRecovery: nil).launchedBundleId == "latest")
        #expect(FileManager.default.fileExists(atPath: root.appendingPathComponent("bundle-store/rollback/index.ios.bundle").path))
        #expect(!FileManager.default.fileExists(atPath: root.appendingPathComponent("bundle-store/obsolete").path))
    }

    @Test(arguments: [true, false])
    func cleaningOldBundlesLeavesTheOtherInstancesBundles(cleanMain: Bool) throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let widget = try HotUpdaterInstanceEnvironment(name: "widget", bundle: namedTestBundle)
        let (mainBundle, widgetBundle) = try stageMainAndWidget(documentsDirectory: root, widget: widget)
        let service = cleanMain
            ? makeStorageService(documentsDirectory: root)
            : makeInstanceStorageService(documentsDirectory: root, instance: widget, isolationKey: widgetIsolationKey)

        #expect(throws: Never.self) { try service.cleanupOldBundles(currentBundleId: nil, bundleId: nil).get() }

        #expect(FileManager.default.fileExists(atPath: mainBundle.path) != cleanMain)
        #expect(FileManager.default.fileExists(atPath: widgetBundle.path) == cleanMain)
    }

    @Test(arguments: [true, false])
    func committingTheBuiltInBundleLeavesTheOtherInstancesBundles(commitMain: Bool) throws {
        let root = try makeWorkingDirectory()
        defer { cleanupWorkingDirectory(root) }
        let widget = try HotUpdaterInstanceEnvironment(name: "widget", bundle: namedTestBundle)
        let (mainBundle, widgetBundle) = try stageMainAndWidget(documentsDirectory: root, widget: widget)
        let service = commitMain
            ? makeStorageService(documentsDirectory: root)
            : makeInstanceStorageService(documentsDirectory: root, instance: widget, isolationKey: widgetIsolationKey)
        #expect(service.acceptReleaseCatalog(catalogId: "project-a", scopeKey: "scope-production",
            generation: 1, catalogHash: "hash-1", channel: "production", selectionContextHash: "context-1"))

        #expect(service.commitReleaseSelection(PersistedSelection(
            kind: SelectionKind.builtin.rawValue,
            releaseId: "release-builtin",
            bundleId: "builtin-bundle",
            catalogId: "project-a",
            scopeKey: "scope-production",
            generation: 1,
            catalogHash: "hash-1",
            channel: "production",
            selectionContextHash: "context-1"
        )))

        #expect(FileManager.default.fileExists(atPath: mainBundle.path) != commitMain)
        #expect(FileManager.default.fileExists(atPath: widgetBundle.path) == commitMain)
    }
}

private let testIsolationKey = "test-isolation-key"
private let widgetIsolationKey = "widget-isolation-key"
private let runningMinBundleId = "0190a1b2-0000-7000-8000-000000000000"

/// `artifact-a`'s receipt, as a check's commit records it.
private func runningReceipt(releaseId: String?, generation: Int64 = 1) -> PersistedSelection {
    PersistedSelection(
        kind: SelectionKind.bundle.rawValue,
        releaseId: releaseId,
        bundleId: "artifact-a",
        catalogId: "project-a",
        scopeKey: "scope-production",
        generation: generation,
        catalogHash: "hash-\(generation)",
        channel: "production",
        selectionContextHash: "context-\(generation)"
    )
}

/// Storage whose stable bundle is `artifact-a`, with `receipt` as its receipt.
private func launchableStorage(_ root: URL, receipt: PersistedSelection) throws -> BundleFileStorageService {
    let directory = try createBundleDirectory(documentsDirectory: root, bundleId: "artifact-a")
    try writeBundle(in: directory, bundleFileName: "index.ios.bundle")
    try writeManifest(in: directory, bundleId: "artifact-a")
    try writeMetadata(documentsDirectory: root, BundleMetadata(
        isolationKey: testIsolationKey,
        stableBundleId: "artifact-a",
        stableSelection: receipt
    ))
    return makeStorageService(documentsDirectory: root)
}

private let originalKey = "original-key"

private let otaSelection = PersistedSelection(
    kind: "BUNDLE",
    releaseId: "ota-release",
    bundleId: "ota-bundle",
    catalogId: "project-a",
    scopeKey: "scope-production",
    generation: 1,
    catalogHash: "hash",
    channel: "production",
    selectionContextHash: "context"
)

private func bundleStoreMetadataURL(_ documentsDirectory: URL) -> URL {
    documentsDirectory
        .appendingPathComponent("bundle-store", isDirectory: true)
        .appendingPathComponent(BundleMetadata.metadataFilename)
}

/// A build under `originalKey` that holds one downloaded bundle.
private func stageBundleUnderOriginalKey(
    _ documentsDirectory: URL,
    verificationPending: Bool = false
) throws -> URL {
    let bundle = try createBundleDirectory(documentsDirectory: documentsDirectory, bundleId: "ota-bundle")
    try writeBundle(in: bundle, bundleFileName: "index.ios.bundle")
    try writeManifest(in: bundle, bundleId: "ota-bundle")
    try writeMetadata(documentsDirectory: documentsDirectory, BundleMetadata(
        isolationKey: originalKey,
        stagingBundleId: "ota-bundle",
        stagingSelection: otaSelection,
        verificationPending: verificationPending
    ))
    return bundle
}

// A build, an OTA bundle deployed after it, and a later build.
private let olderBuildBundleId = "01a2089a-0000-7000-8000-000000000000"
private let otaBundleId = "01a21b91-7c2e-7d3f-9a4b-5c6d7e8f9a0b"
private let newerBuildBundleId = "01a22794-0000-7000-8000-000000000000"
private let newerOtaBundleId = "01a23000-1111-7222-8333-444444444444"
private let otaHighWater = ["project-a|scope-production": CatalogHighWater(generation: 2, catalogHash: "hash-2")]

/// A downloaded OTA bundle under the test key: verified, or still pending.
private func stageOtaBundle(
    _ documentsDirectory: URL,
    verificationPending: Bool = false
) throws -> URL {
    let bundle = try createBundleDirectory(documentsDirectory: documentsDirectory, bundleId: otaBundleId)
    try writeBundle(in: bundle, bundleFileName: "index.ios.bundle")
    try writeManifest(in: bundle, bundleId: otaBundleId)
    try writeMetadata(documentsDirectory: documentsDirectory, verificationPending
        ? BundleMetadata(
            isolationKey: testIsolationKey,
            stagingBundleId: otaBundleId,
            verificationPending: true,
            highestSeenCatalogs: otaHighWater
        )
        : BundleMetadata(isolationKey: testIsolationKey, stableBundleId: otaBundleId, highestSeenCatalogs: otaHighWater))
    return bundle
}

/// metadata.json as a released version wrote it, without the selection fields.
private func writeReleasedMetadata(_ documentsDirectory: URL, stagingBundleId: String) throws {
    let json: [String: Any] = [
        "schema": "metadata-v2",
        "isolation_key": originalKey,
        "staging_bundle_id": stagingBundleId,
        "verification_pending": false,
        "updated_at": 1_793_553_150_125.0,
    ]
    let file = bundleStoreMetadataURL(documentsDirectory)
    try FileManager.default.createDirectory(
        at: file.deletingLastPathComponent(),
        withIntermediateDirectories: true
    )
    try JSONSerialization.data(withJSONObject: json).write(to: file)
}

private func makeInstanceStorageService(
    documentsDirectory: URL,
    instance: HotUpdaterInstanceEnvironment,
    isolationKey: String,
    downloadService: DownloadService = UnusedDownloadService(),
    builtInAssetResolver: BuiltInAssetResolver? = nil,
    metadataWriter: @escaping (BundleMetadata, URL) -> Bool = { metadata, file in metadata.save(to: file) }
) -> BundleFileStorageService {
    BundleFileStorageService(
        fileSystem: TestFileSystemService(documentsDirectory: documentsDirectory),
        downloadService: downloadService,
        preferences: InMemoryPreferencesService(),
        isolationKey: isolationKey,
        instance: instance,
        builtInBundleIdProvider: { "builtin-bundle" },
        artifactEntry: .reactNative,
        embeddedURL: { $0.url(forResource: "main", withExtension: "jsbundle") },
        builtInAssetResolver: builtInAssetResolver,
        downloadRetryDelay: 0,
        metadataWriter: metadataWriter
    )
}

private func instanceStoreDirectory(documentsDirectory: URL, instance: HotUpdaterInstanceEnvironment) -> URL {
    URL(fileURLWithPath: instance.bundleStorePath(documentsPath: documentsDirectory.path), isDirectory: true)
}

/// A launchable stable bundle in `store`, with metadata stamped with
/// `isolationKey`, as a download leaves it; returns its directory.
private func stageLaunchableBundle(in store: URL, bundleId: String, isolationKey: String) throws -> URL {
    let directory = store.appendingPathComponent(bundleId, isDirectory: true)
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    try writeBundle(in: directory, bundleFileName: "index.ios.bundle")
    try writeManifest(in: directory, bundleId: bundleId)
    #expect(BundleMetadata(isolationKey: isolationKey, stableBundleId: bundleId)
        .save(to: store.appendingPathComponent(BundleMetadata.metadataFilename)))
    return directory
}

/// A launchable bundle in main's store and in `widget`'s, each with its own
/// metadata; returns their directories.
private func stageMainAndWidget(
    documentsDirectory: URL,
    widget: HotUpdaterInstanceEnvironment
) throws -> (main: URL, widget: URL) {
    let stores: [(URL, String, String)] = [
        (documentsDirectory.appendingPathComponent("bundle-store", isDirectory: true), "main-bundle", testIsolationKey),
        (instanceStoreDirectory(documentsDirectory: documentsDirectory, instance: widget), "widget-bundle", widgetIsolationKey),
    ]
    var directories: [URL] = []
    for (store, bundleId, isolationKey) in stores {
        let directory = store.appendingPathComponent(bundleId, isDirectory: true)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        try writeBundle(in: directory, bundleFileName: "index.ios.bundle")
        try writeManifest(in: directory, bundleId: bundleId)
        #expect(BundleMetadata(isolationKey: isolationKey, stableBundleId: bundleId)
            .save(to: store.appendingPathComponent(BundleMetadata.metadataFilename)))
        directories.append(directory)
    }
    return (directories[0], directories[1])
}
private let bsdiffPatchFixtureBase64 =
    "RU5EU0xFWS9CU0RJRkY0Mx8AAAAAAAAAQlpoOTFBWSZTWb12MIEAAAB5gEQYAADQYQAIPsXOACAAIo0A0NAaNCgAGgZMgHAtYscVxxRtTt4nmaj70g4gQSF5+T4u5IpwoSF67GEC"

private func makeWorkingDirectory() throws -> URL {
    try FileManager.default.url(
        for: .itemReplacementDirectory,
        in: .userDomainMask,
        appropriateFor: FileManager.default.temporaryDirectory,
        create: true
    )
}

private func cleanupWorkingDirectory(_ workingDirectory: URL) {
    try? FileManager.default.removeItem(at: workingDirectory)
}

/// Calls `notifyAppReady` once on its own `Thread`, as JavaScript does, from
/// inside a metadata write. The write waits until the read started and then up
/// to a second for it, so a read that doesn't wait for the writer's lock
/// answers while the write is unfinished.
private final class ConcurrentLaunchReportRead: @unchecked Sendable {
    weak var service: BundleFileStorageService?
    private let condition = NSCondition()
    private var armed = false
    private var started = false
    private var finished = false
    private var report: [String: Any]?

    func arm() {
        condition.lock()
        armed = true
        condition.unlock()
    }

    func startOnce() {
        condition.lock()
        guard armed, let service else {
            condition.unlock()
            return
        }
        armed = false
        condition.unlock()
        Thread { [self] in
            condition.lock()
            started = true
            condition.broadcast()
            condition.unlock()
            let result = service.notifyAppReady()
            condition.lock()
            report = result
            finished = true
            condition.broadcast()
            condition.unlock()
        }.start()
        wait(seconds: 5) { started }
        wait(seconds: 1) { finished }
    }

    /// The report the read returned, nil if it never ran or didn't finish.
    func join() -> [String: Any]? {
        wait(seconds: 5) { finished }
        condition.lock()
        defer { condition.unlock() }
        return report
    }

    private func wait(seconds: TimeInterval, until done: () -> Bool) {
        let deadline = Date().addingTimeInterval(seconds)
        condition.lock()
        defer { condition.unlock() }
        while !done(), condition.wait(until: deadline) {}
    }
}

private func makeStorageService(
    documentsDirectory: URL,
    fileSystem: FileSystemService? = nil,
    preferences: PreferencesService = InMemoryPreferencesService(),
    downloadService: DownloadService = UnusedDownloadService(),
    builtInAssetResolver: BuiltInAssetResolver? = nil,
    builtInBundleId: String = "builtin-bundle",
    artifactEntry: ArtifactEntry = .reactNative,
    metadataWriter: @escaping (BundleMetadata, URL) -> Bool = { metadata, file in metadata.save(to: file) },
    now: @escaping () -> Date = Date.init,
    backgroundExecution: BackgroundExecution = SystemBackgroundExecution(),
    instance: HotUpdaterInstanceEnvironment = .main
) -> BundleFileStorageService {
    BundleFileStorageService(
        fileSystem: fileSystem ?? TestFileSystemService(
            documentsDirectory: documentsDirectory
        ),
        downloadService: downloadService,
        preferences: preferences,
        isolationKey: testIsolationKey,
        instance: instance,
        builtInBundleIdProvider: { builtInBundleId },
        artifactEntry: artifactEntry,
        embeddedURL: { $0.url(forResource: "main", withExtension: "jsbundle") },
        builtInAssetResolver: builtInAssetResolver,
        downloadRetryDelay: 0,
        metadataWriter: metadataWriter,
        now: now,
        backgroundExecution: backgroundExecution
    )
}

private func createBundleDirectory(
    documentsDirectory: URL,
    bundleId: String
) throws -> URL {
    let bundleDirectory = documentsDirectory
        .appendingPathComponent("bundle-store", isDirectory: true)
        .appendingPathComponent(bundleId, isDirectory: true)
    try FileManager.default.createDirectory(
        at: bundleDirectory,
        withIntermediateDirectories: true
    )
    return bundleDirectory
}

private func writeBundle(
    in bundleDirectory: URL,
    bundleFileName: String
) throws {
    let bundleURL = bundleDirectory.appendingPathComponent(bundleFileName)
    try Data("bundle-content\n".utf8).write(to: bundleURL)
}

private func writeManifest(
    in bundleDirectory: URL,
    bundleId: String,
    assetPaths: [String] = ["index.ios.bundle"]
) throws {
    let assets = assetPaths.reduce(into: [String: [String: String]]()) { result, path in
        result[path] = [
            "fileHash": "bundle-hash",
        ]
    }
    let manifest: [String: Any] = [
        "bundleId": bundleId,
        "assets": assets,
    ]
    let data = try JSONSerialization.data(withJSONObject: manifest)
    try data.write(to: bundleDirectory.appendingPathComponent("manifest.json"))
}

private func writeMetadata(
    documentsDirectory: URL,
    _ metadata: BundleMetadata
) throws {
    let metadataURL = documentsDirectory
        .appendingPathComponent("bundle-store", isDirectory: true)
        .appendingPathComponent(BundleMetadata.metadataFilename)
    #expect(metadata.save(to: metadataURL))
}

private func makeFixtureBundle(
    in directory: URL,
    name: String,
    version: String,
    assetData: Data
) throws -> Bundle {
    let bundleURL = directory.appendingPathComponent(name, isDirectory: true)
    let assetURL = bundleURL.appendingPathComponent("assets/image.png")
    try FileManager.default.createDirectory(
        at: assetURL.deletingLastPathComponent(),
        withIntermediateDirectories: true
    )
    try assetData.write(to: assetURL)
    try Data("fixture-bundle".utf8).write(
        to: bundleURL.appendingPathComponent("main.jsbundle")
    )
    let info: [String: Any] = [
        "CFBundleIdentifier": "com.hotupdater.fixture",
        "CFBundlePackageType": "BNDL",
        "CFBundleShortVersionString": "1.0",
        "CFBundleVersion": version,
    ]
    try PropertyListSerialization.data(
        fromPropertyList: info,
        format: .xml,
        options: 0
    ).write(to: bundleURL.appendingPathComponent("Info.plist"))
    return try #require(Bundle(url: bundleURL))
}

private func loadMetadata(documentsDirectory: URL) -> BundleMetadata? {
    let metadataURL = documentsDirectory
        .appendingPathComponent("bundle-store", isDirectory: true)
        .appendingPathComponent(BundleMetadata.metadataFilename)
    return BundleMetadata.load(
        from: metadataURL,
        expectedIsolationKey: testIsolationKey
    )
}

private func loadCrashedHistory(documentsDirectory: URL) -> CrashedHistory {
    CrashedHistory.load(from: documentsDirectory
        .appendingPathComponent("bundle-store", isDirectory: true)
        .appendingPathComponent(CrashedHistory.crashedHistoryFilename))
}

private let retriedBundleBytes = Data("retried-bundle".utf8)
private let retriedManifestURL = URL(string: "https://example.com/manifest.json")!
private let retriedFileURL = URL(string: "https://example.com/index.ios.bundle")!

/// Stages retried-bundle over stable-bundle, or over the built-in bundle, and
/// leaves a launch of it that could show UI but ended before first content.
private func leaveUnfinishedLaunch(
    documentsDirectory: URL,
    preferences: PreferencesService,
    stableBundleId: String? = "stable-bundle"
) throws {
    for bundleId in [stableBundleId, "retried-bundle"].compactMap({ $0 }) {
        let directory = try createBundleDirectory(documentsDirectory: documentsDirectory, bundleId: bundleId)
        try writeBundle(in: directory, bundleFileName: "index.ios.bundle")
        try writeManifest(in: directory, bundleId: bundleId)
    }
    try writeMetadata(
        documentsDirectory: documentsDirectory,
        BundleMetadata(
            isolationKey: testIsolationKey,
            stableBundleId: stableBundleId,
            stagingBundleId: "retried-bundle",
            verificationPending: true
        )
    )
    let launch = makeStorageService(documentsDirectory: documentsDirectory, preferences: preferences)
    try #require(launch.prepareLaunch(bundle: .main, pendingRecovery: nil).launchedBundleId == "retried-bundle")
    launch.markLaunchStarted(bundleId: "retried-bundle")
}

/// A process whose update check can download retried-bundle again.
private func makeRetryService(documentsDirectory: URL, preferences: PreferencesService) throws -> BundleFileStorageService {
    makeStorageService(
        documentsDirectory: documentsDirectory,
        preferences: preferences,
        downloadService: MappingDownloadService(contents: [
            retriedManifestURL: try retriedBundleManifest(in: documentsDirectory),
            retriedFileURL: retriedBundleBytes,
        ]),
        builtInAssetResolver: MappingBuiltInAssetResolver(contents: [:])
    )
}

// Sorted keys: the served manifest must match the hash the install checks.
private func retriedBundleManifest(in directory: URL) throws -> Data {
    try JSONSerialization.data(
        withJSONObject: [
            "bundleId": "retried-bundle",
            "assets": [
                "index.ios.bundle": ["fileHash": try #require(sha256(retriedBundleBytes, in: directory))],
            ],
        ],
        options: [.sortedKeys]
    )
}

private func installRetriedBundle(
    _ service: BundleFileStorageService,
    documentsDirectory: URL
) throws -> Result<UpdateDelivery, Error> {
    let manifest = try retriedBundleManifest(in: documentsDirectory)
    return updateBundle(
        service,
        bundleId: "retried-bundle",
        manifestURL: retriedManifestURL,
        manifestHash: try #require(sha256(manifest, in: documentsDirectory)),
        assets: ["index.ios.bundle": ChangedAssetDescriptor(
            fileUrl: retriedFileURL,
            fileHash: try #require(sha256(retriedBundleBytes, in: documentsDirectory))
        )]
    )
}

/// A staged bundle pending its first content, whose Release a newer catalog
/// selects again. `run` pauses the metadata write `pausesWrite` matches until
/// the other writer returns, or a bound when that writer waits for the paused
/// one.
private struct LaunchCompletionRace {
    let documentsDirectory: URL
    let bundleId = "bundle-one"
    let newSelection = releaseSelection(
        releaseId: "release-two",
        bundleId: "bundle-one",
        generation: 2,
        catalogHash: "hash-2",
        selectionContextHash: "context-2"
    )

    func run(
        pausesWrite: @escaping (BundleMetadata) -> Bool,
        first: @escaping (BundleFileStorageService) -> Void,
        duringPause: @escaping (BundleFileStorageService) -> Void
    ) throws -> BundleFileStorageService {
        let bundleDirectory = try createBundleDirectory(documentsDirectory: documentsDirectory, bundleId: bundleId)
        try writeBundle(in: bundleDirectory, bundleFileName: "index.ios.bundle")
        try writeManifest(in: bundleDirectory, bundleId: bundleId)
        try writeMetadata(
            documentsDirectory: documentsDirectory,
            BundleMetadata(
                isolationKey: testIsolationKey,
                stagingBundleId: bundleId,
                stagingSelection: releaseSelection(
                    releaseId: "release-one",
                    bundleId: bundleId,
                    generation: 1,
                    catalogHash: "hash-1",
                    selectionContextHash: "context-1"
                ),
                verificationPending: true,
                pendingSelectionTransition: PendingSelectionTransition(
                    fromReleaseId: "release-zero",
                    fromBundleId: "bundle-zero",
                    toReleaseId: "release-one",
                    toBundleId: bundleId
                )
            )
        )
        let paused = DispatchSemaphore(value: 0)
        let otherWriterReturned = DispatchSemaphore(value: 0)
        let pauseLock = NSLock()
        var hasPaused = false
        let service = makeStorageService(
            documentsDirectory: documentsDirectory,
            metadataWriter: { metadata, file in
                pauseLock.lock()
                let pauses = !hasPaused && pausesWrite(metadata)
                if pauses { hasPaused = true }
                pauseLock.unlock()
                if pauses {
                    paused.signal()
                    _ = otherWriterReturned.wait(timeout: .now() + 2)
                }
                return metadata.save(to: file)
            }
        )
        let launch = service.prepareLaunch(bundle: .main, pendingRecovery: nil)
        #expect(launch.launchedBundleId == bundleId)
        #expect(launch.shouldRollbackOnCrash)
        #expect(service.acceptReleaseCatalog(
            catalogId: "project-a",
            scopeKey: "scope-production",
            generation: 2,
            catalogHash: "hash-2",
            channel: "production",
            selectionContextHash: "context-2"
        ))

        // Own threads: parallel tests can hold every thread of the global queues.
        let firstReturned = DispatchSemaphore(value: 0)
        let otherReturned = DispatchSemaphore(value: 0)
        Thread {
            first(service)
            firstReturned.signal()
        }.start()
        #expect(paused.wait(timeout: .now() + 5) == .success)
        Thread {
            duringPause(service)
            otherWriterReturned.signal()
            otherReturned.signal()
        }.start()
        #expect(firstReturned.wait(timeout: .now() + 10) == .success)
        #expect(otherReturned.wait(timeout: .now() + 10) == .success)
        return service
    }
}

private func releaseSelection(
    releaseId: String,
    bundleId: String,
    generation: Int64,
    catalogHash: String,
    selectionContextHash: String
) -> PersistedSelection {
    PersistedSelection(
        kind: "BUNDLE",
        releaseId: releaseId,
        bundleId: bundleId,
        catalogId: "project-a",
        scopeKey: "scope-production",
        generation: generation,
        catalogHash: catalogHash,
        channel: "production",
        selectionContextHash: selectionContextHash
    )
}

private class TestFileSystemService: FileSystemService {
    private let documentsDirectory: URL

    init(documentsDirectory: URL) {
        self.documentsDirectory = documentsDirectory
    }

    func fileExists(atPath path: String) -> Bool {
        FileManager.default.fileExists(atPath: path)
    }

    func createDirectory(atPath path: String) -> Bool {
        do {
            try FileManager.default.createDirectory(
                atPath: path,
                withIntermediateDirectories: true
            )
            return true
        } catch {
            return false
        }
    }

    func removeItem(atPath path: String) throws {
        try FileManager.default.removeItem(atPath: path)
    }

    func moveItem(atPath srcPath: String, toPath dstPath: String) throws {
        try FileManager.default.moveItem(atPath: srcPath, toPath: dstPath)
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

    func documentsPath() -> String {
        documentsDirectory.path
    }

    func applicationSupportPath() -> String {
        applicationSupportDirectory(documentsDirectory: documentsDirectory).path
    }
}

private func applicationSupportDirectory(documentsDirectory: URL) -> URL {
    documentsDirectory.appendingPathComponent("ApplicationSupport", isDirectory: true)
}

private func noBackupDirectory(documentsDirectory: URL) -> URL {
    applicationSupportDirectory(documentsDirectory: documentsDirectory)
        .appendingPathComponent(NoBackupStorage.directoryName, isDirectory: true)
}

private final class FailingArchivePromotionFileSystemService:
    TestFileSystemService
{
    private var shouldFailArchivePromotion = true

    override func moveItem(atPath srcPath: String, toPath dstPath: String) throws {
        if shouldFailArchivePromotion,
           srcPath.hasSuffix("archive/extracted"),
           dstPath.hasSuffix("target.tmp") {
            shouldFailArchivePromotion = false
            throw NSError(
                domain: "FailingArchivePromotionFileSystemService",
                code: 1
            )
        }
        try super.moveItem(atPath: srcPath, toPath: dstPath)
    }
}

/// Fails to remove one bundle directory, and lists the store in name order so
/// that one comes first.
private final class FailingBundleRemovalFileSystemService: TestFileSystemService {
    private let failing: String

    init(documentsDirectory: URL, failing: String) {
        self.failing = failing
        super.init(documentsDirectory: documentsDirectory)
    }

    override func removeItem(atPath path: String) throws {
        if (path as NSString).lastPathComponent == failing {
            throw NSError(domain: "FailingBundleRemovalFileSystemService", code: 1)
        }
        try super.removeItem(atPath: path)
    }

    override func contentsOfDirectory(atPath path: String) throws -> [String] {
        try super.contentsOfDirectory(atPath: path).sorted()
    }
}

private final class FailingArchiveBackupRemovalFileSystemService:
    TestFileSystemService
{
    private(set) var didFailBackupRemoval = false

    override func removeItem(atPath path: String) throws {
        if !didFailBackupRemoval,
           path.hasSuffix(".archive-backup"),
           FileManager.default.fileExists(atPath: path) {
            didFailBackupRemoval = true
            throw NSError(
                domain: "FailingArchiveBackupRemovalFileSystemService",
                code: 1
            )
        }
        try super.removeItem(atPath: path)
    }
}

private final class FailingArchivePromotionAndRestoreFileSystemService:
    TestFileSystemService
{
    override func moveItem(atPath srcPath: String, toPath dstPath: String) throws {
        if srcPath.hasSuffix("archive/extracted") ||
            srcPath.hasSuffix("target.tmp.archive-backup") {
            throw NSError(
                domain: "FailingArchivePromotionAndRestoreFileSystemService",
                code: 1
            )
        }
        try super.moveItem(atPath: srcPath, toPath: dstPath)
    }
}

private final class InMemoryPreferencesService: PreferencesService {
    private var values: [String: String] = [:]

    func getItem(forKey key: String) throws -> String? {
        values[key]
    }

    func setItem(_ value: String?, forKey key: String) throws {
        values[key] = value
    }
}

private final class UnusedDownloadService: DownloadService {
    func downloadFile(
        from url: URL,
        to destination: String,
        fileSizeHandler: ((Int64) -> Void)?,
        progressHandler: @escaping (DownloadProgress) -> Void,
        completion: @escaping (Result<URL, Error>) -> Void
    ) -> URLSessionDownloadTask? {
        Issue.record("downloadFile should not be called")
        return nil
    }
}

/// Background time the test ends, as the system does before it suspends an
/// app that left the foreground.
private final class RecordingBackgroundExecution: BackgroundExecution {
    private let lock = NSLock()
    private var held: [(expiration: () -> Void, token: BackgroundExecutionToken)] = []
    private var begunCount = 0
    private var endedCount = 0

    var begun: Int { locked(lock) { begunCount } }
    var ended: Int { locked(lock) { endedCount } }
    /// Whether some background time is held and not ended.
    var isHeld: Bool { locked(lock) { begunCount > endedCount } }

    func begin(name: String, expiration: @escaping () -> Void) -> BackgroundExecutionToken {
        let token = BackgroundExecutionToken { [weak self] in
            guard let self else { return }
            locked(self.lock) { self.endedCount += 1 }
        }
        locked(lock) {
            begunCount += 1
            held.append((expiration, token))
        }
        return token
    }

    func expire() {
        let current = locked(lock) { held }
        for entry in current {
            entry.expiration()
            entry.token.end()
        }
    }
}

/// Runs out the update's background time while `url` downloads.
private final class ExpiringDownloadService: DownloadService {
    private let downloads: DownloadService
    private let url: URL
    private let backgroundTime: RecordingBackgroundExecution
    private let lock = NSLock()
    private var cancellations = 0

    init(_ downloads: DownloadService, expiresDuring url: URL, backgroundTime: RecordingBackgroundExecution) {
        self.downloads = downloads
        self.url = url
        self.backgroundTime = backgroundTime
    }

    var inProcessCancellations: Int { locked(lock) { cancellations } }

    func downloadFile(
        from url: URL,
        to destination: String,
        fileSizeHandler: ((Int64) -> Void)?,
        progressHandler: @escaping (DownloadProgress) -> Void,
        completion: @escaping (Result<URL, Error>) -> Void
    ) -> URLSessionDownloadTask? {
        downloads.downloadFile(
            from: url,
            to: destination,
            fileSizeHandler: fileSizeHandler,
            progressHandler: progressHandler
        ) { result in
            if url == self.url {
                self.backgroundTime.expire()
            }
            completion(result)
        }
    }

    func cancelInProcessTransfers() {
        locked(lock) { cancellations += 1 }
    }
}

/// Ends the update's background time from another thread while the first
/// download starts, as UIKit does on the main thread, and waits for the end
/// to return as that download waits for the main thread.
private final class ExpiringWhileStartingDownloadService: DownloadService {
    private let downloads: DownloadService
    private let backgroundTime: RecordingBackgroundExecution
    private let lock = NSLock()
    private var returned: [Bool] = []
    private var cancellations = 0

    init(_ downloads: DownloadService, backgroundTime: RecordingBackgroundExecution) {
        self.downloads = downloads
        self.backgroundTime = backgroundTime
    }

    var expirationsReturned: [Bool] { locked(lock) { returned } }
    var inProcessCancellations: Int { locked(lock) { cancellations } }

    func downloadFile(
        from url: URL,
        to destination: String,
        fileSizeHandler: ((Int64) -> Void)?,
        progressHandler: @escaping (DownloadProgress) -> Void,
        completion: @escaping (Result<URL, Error>) -> Void
    ) -> URLSessionDownloadTask? {
        if locked(lock, { returned.isEmpty }) {
            let ended = DispatchSemaphore(value: 0)
            // A thread of its own: the global queue may have no thread free
            // while tests run in parallel.
            Thread {
                self.backgroundTime.expire()
                ended.signal()
            }.start()
            let didReturn = ended.wait(timeout: .now() + 2) == .success
            locked(lock) { returned.append(didReturn) }
        }
        return downloads.downloadFile(
            from: url,
            to: destination,
            fileSizeHandler: fileSizeHandler,
            progressHandler: progressHandler,
            completion: completion
        )
    }

    func cancelInProcessTransfers() {
        locked(lock) { cancellations += 1 }
    }
}

/// Records whether the update held background time as each download started.
private final class HeldTimeDownloadService: DownloadService {
    private let downloads: DownloadService
    private let backgroundTime: RecordingBackgroundExecution
    private let lock = NSLock()
    private var held: [Bool] = []

    init(_ downloads: DownloadService, backgroundTime: RecordingBackgroundExecution) {
        self.downloads = downloads
        self.backgroundTime = backgroundTime
    }

    var startedWhileHeld: [Bool] { locked(lock) { held } }

    func downloadFile(
        from url: URL,
        to destination: String,
        fileSizeHandler: ((Int64) -> Void)?,
        progressHandler: @escaping (DownloadProgress) -> Void,
        completion: @escaping (Result<URL, Error>) -> Void
    ) -> URLSessionDownloadTask? {
        let isHeld = backgroundTime.isHeld
        locked(lock) { held.append(isHeld) }
        return downloads.downloadFile(
            from: url,
            to: destination,
            fileSizeHandler: fileSizeHandler,
            progressHandler: progressHandler,
            completion: completion
        )
    }
}

private final class MappingDownloadService: DownloadService {
    private let contents: [URL: Data]
    private let failures: [URL: Error]
    /// Failures answered once each, in order, before a URL's contents.
    private var transientFailures: [URL: [Error]]
    private let lock = NSLock()
    private var urls: [URL] = []
    private var requests: [(url: URL, inProcessOnly: Bool)] = []

    init(
        contents: [URL: Data],
        failures: [URL: Error] = [:],
        transientFailures: [URL: [Error]] = [:]
    ) {
        self.contents = contents
        self.failures = failures
        self.transientFailures = transientFailures
    }

    var requestedURLs: [URL] {
        lock.lock()
        defer { lock.unlock() }
        return urls
    }

    var requestedInProcessFlags: [Bool] {
        lock.lock()
        defer { lock.unlock() }
        return requests.map(\.inProcessOnly)
    }

    func downloadFile(
        from url: URL,
        to destination: String,
        fileSizeHandler: ((Int64) -> Void)?,
        progressHandler: @escaping (DownloadProgress) -> Void,
        completion: @escaping (Result<URL, Error>) -> Void
    ) -> URLSessionDownloadTask? {
        downloadFile(
            from: url,
            to: destination,
            inProcessOnly: false,
            fileSizeHandler: fileSizeHandler,
            progressHandler: progressHandler,
            completion: completion
        )
    }

    func downloadFile(
        from url: URL,
        to destination: String,
        inProcessOnly: Bool,
        fileSizeHandler: ((Int64) -> Void)?,
        progressHandler: @escaping (DownloadProgress) -> Void,
        completion: @escaping (Result<URL, Error>) -> Void
    ) -> URLSessionDownloadTask? {
        lock.lock()
        urls.append(url)
        requests.append((url, inProcessOnly))
        let transientFailure = transientFailures[url]?.isEmpty == false
            ? transientFailures[url]?.removeFirst()
            : nil
        lock.unlock()
        if let failure = transientFailure ?? failures[url] {
            completion(.failure(failure))
            return nil
        }
        guard let data = contents[url] else {
            completion(.failure(NSError(
                domain: "MappingDownloadService",
                code: 1,
                userInfo: [NSLocalizedDescriptionKey: "Unexpected URL: \(url)"]
            )))
            return nil
        }
        do {
            let destinationURL = URL(fileURLWithPath: destination)
            try FileManager.default.createDirectory(
                at: destinationURL.deletingLastPathComponent(),
                withIntermediateDirectories: true
            )
            try data.write(to: destinationURL)
            fileSizeHandler?(Int64(data.count))
            progressHandler(DownloadProgress(
                progress: 1,
                downloadedBytes: Int64(data.count),
                totalBytes: Int64(data.count)
            ))
            completion(.success(destinationURL))
        } catch {
            completion(.failure(error))
        }
        return nil
    }
}

/// Answers once `expected` requests are open at the same time, or fails.
private final class MeetingArtifactFileResolver: ArtifactFileResolver {
    private let condition = NSCondition()
    private let expected: Int
    private var open = 0
    private var most = 0

    init(expected: Int) {
        self.expected = expected
    }

    var mostOpen: Int {
        condition.lock()
        defer { condition.unlock() }
        return most
    }

    func resolve(paths: [String]) throws -> [String: ResolvedArtifactFile] {
        condition.lock()
        open += 1
        most = max(most, open)
        condition.broadcast()
        let deadline = Date(timeIntervalSinceNow: 5)
        while most < expected {
            guard condition.wait(until: deadline) else {
                condition.unlock()
                throw ArtifactFileResolverError.invalidResponse
            }
        }
        condition.unlock()
        // Leaves time for one request too many to open.
        Thread.sleep(forTimeInterval: 0.05)
        condition.lock()
        open -= 1
        condition.unlock()
        return Dictionary(uniqueKeysWithValues: paths.map {
            ($0, ResolvedArtifactFile(url: URL(string: "https://cdn.example.com/\($0)")!, compression: nil))
        })
    }
}

/// Once four requests are open, fails the first, with an error or by answering
/// `badURL`, and answers the others late.
private final class FirstFailingArtifactFileResolver: ArtifactFileResolver {
    private let condition = NSCondition()
    private let badURL: String?
    private var count = 0

    init(badURL: String?) {
        self.badURL = badURL
    }

    var requests: Int {
        condition.lock()
        defer { condition.unlock() }
        return count
    }

    func resolve(paths: [String]) throws -> [String: ResolvedArtifactFile] {
        condition.lock()
        count += 1
        let isFirst = count == 1
        condition.broadcast()
        let deadline = Date(timeIntervalSinceNow: 5)
        while count < 4, condition.wait(until: deadline) {}
        condition.unlock()
        if isFirst, badURL == nil { throw URLError(.notConnectedToInternet) }
        if !isFirst { Thread.sleep(forTimeInterval: 0.2) }
        return Dictionary(uniqueKeysWithValues: paths.map {
            let url = isFirst ? badURL! : "https://cdn.example.com/\($0)"
            return ($0, ResolvedArtifactFile(url: URL(string: url)!, compression: nil))
        })
    }
}

private final class FailingArtifactFileResolver: ArtifactFileResolver {
    func resolve(paths: [String]) throws -> [String: ResolvedArtifactFile] {
        throw ArtifactFileResolverError.invalidResponse
    }
}

private final class RecordingArtifactFileResolver: ArtifactFileResolver {
    private let lock = NSLock()
    private var recorded: [[String]] = []
    private let urlOf: (String) -> URL

    init(urlOf: @escaping (String) -> URL = { URL(string: "https://cdn.example.com/\($0)")! }) {
        self.urlOf = urlOf
    }

    var requests: [[String]] {
        lock.lock()
        defer { lock.unlock() }
        return recorded
    }

    func resolve(paths: [String]) throws -> [String: ResolvedArtifactFile] {
        lock.lock()
        recorded.append(paths)
        lock.unlock()
        return Dictionary(uniqueKeysWithValues: paths.map {
            ($0, ResolvedArtifactFile(url: urlOf($0), compression: nil))
        })
    }
}

private final class MappingBuiltInAssetResolver: BuiltInAssetResolver {
    private let contents: [String: Data]

    init(contents: [String: Data]) {
        self.contents = contents
    }

    func use(bundle _: Bundle, embedded _: URL?) {}

    func copyIfMatches(
        assetPath: String,
        expectedHash: String,
        destination: String
    ) -> Bool {
        guard let data = contents[assetPath] else { return false }
        let destinationURL = URL(fileURLWithPath: destination)
        do {
            try FileManager.default.createDirectory(
                at: destinationURL.deletingLastPathComponent(),
                withIntermediateDirectories: true
            )
            try data.write(to: destinationURL)
            guard HashUtils.verifyHash(fileURL: destinationURL, expectedHash: expectedHash) else {
                try? FileManager.default.removeItem(at: destinationURL)
                return false
            }
            return true
        } catch {
            return false
        }
    }
}

/// What the bsdiff fixture makes, and what the signed manifests list.
private let signedContent = Data("console.log(\"patched bundle\");\n".utf8)
/// Manifests of one file, signed with a key made for these tests.
private let signedManifest = (
    json: #"{"bundleId":"target","assets":{"index.ios.bundle":{"byteSize":31,"fileHash":"7750a4e966e7858293c8dd38dc5f18070d73595e602d274815e3c8f113d77282","signature":"ct8zm+H6VwusVc6VCyuVsZjnmEoDmSemaVtKCkVhGagLhuhWSzhW7LI1zDv2w46yYQ4biRwps62FMGpIA30t/LHwmYuRUz8AQWp90MX1B1VbjTwiq+phmor9IqrpRGeKZDbrzzhS2IEvOt7CVHDL/pSQGCtlmz4it6NyNIJo31QNxNqjEn4Jroj56HjQ+4NLvzHxeq6Li1nXyug8eLV7WY9C4SqdupNa7DlJJh6FwrhO+kqKnkmlhAI1uKgYPgG3mxa+U1XE7i763j5q8Hy6z4r1DYGzonf6TkXLx5+ZUvg4L0bf3k1EOLO3YqCfErXviv03rVD/SQcE+eHde49Eqw=="}}}"#,
    signature: "fHmHdkYm/XFa7GygtXWPIlqKn6uCE0TPR29LPHQ6niH7s1z0c1SlcAG1MHj2T+Sky3b2wp84iZQHUv3b6WJKaAg1V8Z5lCK5uDpBaaVI1Za4sHBL5ulwN/T3y/ZGARhNhI5F7BAc/YLDkmuAHZ8EGlQsmykxoKwxMwTP0BCirmUgA0daxSUxbfV4Qd5IsD4I3Gg0GB0BEptG6S7T/O7VK2gdjM5rsb1yTiduEzmysxTc6RtpR9/vpgZdPvH+di1iIWGnt6zjJuePQJA6J0Mu1NCqJLdK5hOVVlv6/kK8BAyBZjYVpL+eD7B5kf5EnTZ7Bnz5LGbRpnAoQUygTHu1zg=="
)
private let manifestWithAnotherFilesSignature = (
    json: #"{"bundleId":"target","assets":{"index.ios.bundle":{"byteSize":31,"fileHash":"7750a4e966e7858293c8dd38dc5f18070d73595e602d274815e3c8f113d77282","signature":"b3X2ovqfhpSt3oyXYxy5l7gtExTs12N+mzrltbxFGC8E6Rm/gTVTo2jEMNh52e97Ng0uzt/NIpOAP0kIVvXvdZzgmthfu1iWmyj9GpZNgSzc7ZfrpXoQAkh5KfjVk9xOBpVC67uHyk18Vg4CSQtqWpvP94bP3CQGnsFPNtnnM7ulkofwb2iFkaeu7zi4Y9W2CDHyYHlnD3v5YcwUuzUioIDIi8IuMqnmCkzKK3VO1YQC9D+dK7KWgcPKkNrjIOOzBeRR6/3rYdjS5B16bpgTzI8o7XFBxIYkOeG+KDIZ2XaYnQVFOK+3zQycsDz3fFDJumrSp/mpLlft5wcIipqrig=="}}}"#,
    signature: "Q2WaEGfXyxwY/einEvOQqSsOXN3DG+5SEO1nGYSifZsw6nkKgFhQTPg56i/0JfM92NKewiJy2Pialik4KRRRzwPnnsXI9b90Vq8HEdRfyuZa48uAUOV/RxfPpmTTzDk2TxNKdzXjhs94KHuZ/RIBAohH6eXRezYDtL57Ud0i3sSwNj7nDrGFZ7J0GyqLsfwHPdMlDZa2FhvYIDpttTiSI9ON3ZbW+F4SxVLFahx1a5/knD7Xy1Sg0l9QOsuvF6tsL96JVwOFmE3eaoXiOlKjiePySwrZBGc5PAqmjW7BwEBeGBHlDxerkfIir/jfNAwJ5qkgTNV87WeVxJttPBsUfw=="
)
private let signedManifestPublicKey = "-----BEGIN PUBLIC KEY-----\nMIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAtinrgQzDAFun0s9f6bzY\neH+DvNxp6taWFNLDI1a3/ZVKuYJlaQw5VEQQ7vyU45eTXRpY+XtyH0hquAWQnupu\nMANS8CWXGNz51rFQSF4ysl10GoLVy+c3A0Jv2qdTYYjdfu4huAapDNxsnT2qv/dW\nsvr/WdDrzaW2wturH+x6ntAQRCKoYUPt8sSj+7cFVktGLChnBtTlrqSpQ4t2D2KA\nXLIqb7STUGuK4WgWYzYTE08apFQAA7678KVkNB04TU1rsteNhKd6TZW9Gj9QJf2d\n+olkZdL6UHV2lrQLEUjIDV1Yl6kHhqT04zS1sr1G3CTX9ZfbEDIRMWEpVJR8MtIV\nnQIDAQAB\n-----END PUBLIC KEY-----"

private func makeManifestData(
    bundleId: String,
    assets: [String: String]
) throws -> Data {
    try JSONSerialization.data(withJSONObject: [
        "bundleId": bundleId,
        "assets": assets.mapValues { ["fileHash": $0] },
    ])
}

private func makeArchiveManifestData(
    bundleId: String,
    files: [String: Data],
    archiveHash: String,
    archiveByteSize: Int,
    tarByteSize: Int,
    originalDownloadByteSize: Int?,
    logicalByteSizeOverride: Int? = nil
) throws -> Data {
    let scratch = try makeWorkingDirectory()
    defer { cleanupWorkingDirectory(scratch) }
    let assets = try files.reduce(into: [String: [String: Any]]()) { result, entry in
        var asset: [String: Any] = [
            "fileHash": try #require(sha256(entry.value, in: scratch)),
            "byteSize": logicalByteSizeOverride ?? entry.value.count,
        ]
        if let originalDownloadByteSize {
            asset["downloadByteSize"] = originalDownloadByteSize
        }
        result[entry.key] = asset
    }
    return try JSONSerialization.data(withJSONObject: [
        "bundleId": bundleId,
        "assets": assets,
        "archive": [
            "downloadFileHash": archiveHash,
            "downloadByteSize": archiveByteSize,
            "tarByteSize": tarByteSize,
        ],
    ])
}

#if os(macOS)
/// Runs `body` with a directory on a freshly mounted 1 MB volume, so writing
/// more than that fails with ENOSPC as it does on a full device.
private func withFullDiskVolume(in root: URL, _ body: (URL) throws -> Void) throws {
    let image = root.appendingPathComponent("full-disk.dmg")
    let mountPoint = root.appendingPathComponent("full-disk", isDirectory: true)
    try FileManager.default.createDirectory(at: mountPoint, withIntermediateDirectories: true)
    try runHdiutil(["create", "-quiet", "-size", "1m", "-fs", "HFS+", "-volname", "full-disk", image.path])
    try runHdiutil(["attach", "-quiet", "-nobrowse", "-mountpoint", mountPoint.path, image.path])
    defer { try? runHdiutil(["detach", "-quiet", "-force", mountPoint.path]) }
    try body(mountPoint)
}

private func runHdiutil(_ arguments: [String]) throws {
    let process = Process()
    process.executableURL = URL(fileURLWithPath: "/usr/bin/hdiutil")
    process.arguments = arguments
    try process.run()
    process.waitUntilExit()
    guard process.terminationStatus == 0 else {
        throw NSError(
            domain: "hdiutil",
            code: Int(process.terminationStatus),
            userInfo: [NSLocalizedDescriptionKey: "hdiutil \(arguments.joined(separator: " ")) failed"]
        )
    }
}
#endif

private func makeTar(
    files: [String: Data],
    headerMagic: String = "ustar\0"
) throws -> Data {
    var tar = Data()
    for (index, entry) in files.sorted(by: { $0.key < $1.key }).enumerated() {
        let pathBytes = Data(entry.key.utf8)
        let headerPath: String
        if pathBytes.count > 100 {
            let pax = makePaxRecord(key: "path", value: entry.key)
            tar.append(try makeTarHeader(
                path: "PaxHeader/\(index)",
                size: pax.count,
                type: 120,
                magic: headerMagic
            ))
            tar.append(pax)
            appendTarPadding(to: &tar, payloadSize: pax.count)
            headerPath = "PaxFile/\(index)"
        } else {
            headerPath = entry.key
        }
        tar.append(try makeTarHeader(
            path: headerPath,
            size: entry.value.count,
            type: 48,
            magic: headerMagic
        ))
        tar.append(entry.value)
        appendTarPadding(to: &tar, payloadSize: entry.value.count)
    }
    tar.append(Data(repeating: 0, count: 1024))
    return tar
}

private func makeTarHeader(
    path: String,
    size: Int,
    type: UInt8,
    magic: String
) throws -> Data {
    let pathBytes = Data(path.utf8)
    let magicBytes = Data(magic.utf8)
    guard pathBytes.count <= 100, magicBytes.count == 6 else {
        throw NSError(domain: "TarTest", code: 1)
    }
    var header = Data(repeating: 0, count: 512)
    header.replaceSubrange(0..<pathBytes.count, with: pathBytes)
    writeTarOctal(0o644, to: &header, range: 100..<108)
    writeTarOctal(0, to: &header, range: 108..<116)
    writeTarOctal(0, to: &header, range: 116..<124)
    writeTarOctal(size, to: &header, range: 124..<136)
    writeTarOctal(0, to: &header, range: 136..<148)
    header.replaceSubrange(148..<156, with: Data(repeating: 32, count: 8))
    header[156] = type
    header.replaceSubrange(257..<263, with: magicBytes)
    header.replaceSubrange(263..<265, with: Data("00".utf8))
    let checksum = header.reduce(0) { $0 + Int($1) }
    let checksumText = String(format: "%06o\0 ", checksum)
    header.replaceSubrange(148..<156, with: Data(checksumText.utf8))
    return header
}

private func writeTarOctal(_ value: Int, to header: inout Data, range: Range<Int>) {
    let digits = String(value, radix: 8)
    let payload = String(repeating: "0", count: range.count - digits.count - 1) + digits + "\0"
    header.replaceSubrange(range, with: Data(payload.utf8))
}

private func appendTarPadding(to tar: inout Data, payloadSize: Int) {
    let padding = (512 - payloadSize % 512) % 512
    if padding > 0 {
        tar.append(Data(repeating: 0, count: padding))
    }
}

private func makePaxRecord(key: String, value: String) -> Data {
    let body = "\(key)=\(value)\n"
    var length = body.utf8.count + 2
    while true {
        let record = "\(length) \(body)"
        let actualLength = record.utf8.count
        if actualLength == length { return Data(record.utf8) }
        length = actualLength
    }
}

private func brotliCompress(_ input: Data) throws -> Data {
    var capacity = max(1024, input.count * 2)
    while capacity <= max(1024, input.count * 32) {
        var output = Data(count: capacity)
        let encoded = output.withUnsafeMutableBytes { outputBytes in
            input.withUnsafeBytes { inputBytes in
                compression_encode_buffer(
                    outputBytes.bindMemory(to: UInt8.self).baseAddress!,
                    capacity,
                    inputBytes.bindMemory(to: UInt8.self).baseAddress!,
                    input.count,
                    nil,
                    COMPRESSION_BROTLI
                )
            }
        }
        if encoded > 0 {
            output.count = encoded
            return output
        }
        capacity *= 2
    }
    throw NSError(domain: "BrotliTest", code: 1)
}

/// An `ENDSLEY/BSDIFF43` patch whose blocks are compressed with Brotli.
private func makeBrotliPatch(from base: Data, to target: Data) throws -> Data {
    func offset(_ value: Int) -> Data { withUnsafeBytes(of: UInt64(value).littleEndian) { Data($0) } }
    let addCount = min(base.count, target.count)
    let difference = Data(zip(target, base).map { $0 &- $1 })
    let blocks = offset(addCount) + offset(target.count - addCount) + offset(0)
        + difference + target.dropFirst(addCount)
    return Data("ENDSLEY/BSDIFF43".utf8) + offset(target.count) + (try brotliCompress(blocks))
}

/// The patched bytes, or nil when the patch is refused and leaves no output.
private func applyPatch(
    _ patch: Data,
    to base: Data,
    algorithm: BsdiffPatchAlgorithm,
    in root: URL
) throws -> Data? {
    let directory = root.appendingPathComponent(UUID().uuidString)
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    let baseURL = directory.appendingPathComponent("base")
    let patchURL = directory.appendingPathComponent("patch")
    let outputURL = directory.appendingPathComponent("output")
    try base.write(to: baseURL)
    try patch.write(to: patchURL)
    let applied = hotUpdaterApplyBsdiffPatch(
        patchPath: patchURL.path,
        basePath: baseURL.path,
        outputPath: outputURL.path,
        algorithm: algorithm
    )
    if applied { return try Data(contentsOf: outputURL) }
    #expect(try FileManager.default.contentsOfDirectory(atPath: directory.path).sorted() == ["base", "patch"])
    return nil
}

private func deterministicNoise(count: Int, seed: UInt64) -> Data {
    var state = seed
    return Data((0..<count).map { _ in
        state = state &* 6_364_136_223_846_793_005 &+ 1
        return UInt8(truncatingIfNeeded: state >> 32)
    })
}

private func sha256(_ data: Data, in directory: URL) -> String? {
    let fileURL = directory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: fileURL) }
    do {
        try data.write(to: fileURL)
        return HashUtils.calculateSHA256(fileURL: fileURL)
    } catch {
        return nil
    }
}

private func updateBundle(
    _ service: BundleFileStorageService,
    bundleId: String,
    manifestURL: URL,
    manifestHash: String,
    archiveURL: URL? = nil,
    assets: [String: ChangedAssetDescriptor],
    fileResolver: ArtifactFileResolver? = nil,
    selection: PersistedSelection? = nil,
    nativeCompatibilityKey: String? = nil,
    progressHandler: @escaping (UpdateProgressPayload) -> Void = { _ in }
) -> Result<UpdateDelivery, Error> {
    let completed = DispatchSemaphore(value: 0)
    var result: Result<UpdateDelivery, Error> = .failure(BundleStorageError.unknown(nil))
    service.updateBundle(
        bundleId: bundleId,
        manifestUrl: manifestURL,
        manifestFileHash: manifestHash,
        archiveUrl: archiveURL,
        assets: assets,
        fileResolver: fileResolver,
        selection: selection,
        nativeCompatibilityKey: nativeCompatibilityKey,
        progressHandler: progressHandler
    ) {
        result = $0
        completed.signal()
    }
    if completed.wait(timeout: .now() + 5) == .timedOut {
        return .failure(NSError(
            domain: "BundleFileStorageServiceTests",
            code: 1,
            userInfo: [NSLocalizedDescriptionKey: "Timed out waiting for update"]
        ))
    }
    return result
}

private struct PatchFixture {
    let preferences: InMemoryPreferencesService
    let manifest: Data
    let manifestHash: String
    let manifestURL = URL(string: "https://example.com/manifest.json")!
    let fileURL = URL(string: "https://example.com/index.ios.bundle")!
    let patchURL = URL(string: "https://example.com/index.ios.bundle.bsdiff")!
    let patch: Data
    let target: Data
    let assets: [String: ChangedAssetDescriptor]
}

private let patchFixtureBase = Data("console.log(\"base bundle\");\n".utf8)
private let patchFixtureTarget = Data("console.log(\"patched bundle\");\n".utf8)

/// A running "base" bundle and a "target" whose bundle file has a patch, by
/// default a working one.
private func makePatchFixture(
    in root: URL,
    algorithm: String = "bsdiff",
    patch: Data? = nil,
    extraBaseFiles: [String: Data] = [:],
    extraTargetFiles: [String: Data] = [:]
) throws -> PatchFixture {
    let baseBytes = patchFixtureBase
    let targetBytes = patchFixtureTarget
    let patchBytes = try patch ?? #require(Data(base64Encoded: bsdiffPatchFixtureBase64))
    let baseHash = try #require(sha256(baseBytes, in: root))
    let targetHash = try #require(sha256(targetBytes, in: root))
    let base = try createBundleDirectory(documentsDirectory: root, bundleId: "base")
    var baseHashes = ["index.ios.bundle": baseHash]
    try baseBytes.write(to: base.appendingPathComponent("index.ios.bundle"))
    for (path, data) in extraBaseFiles {
        let file = base.appendingPathComponent(path)
        try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        try data.write(to: file)
        let hash = try #require(sha256(data, in: root))
        baseHashes[path] = hash
    }
    try makeManifestData(bundleId: "base", assets: baseHashes)
        .write(to: base.appendingPathComponent("manifest.json"))
    try writeMetadata(documentsDirectory: root,
        BundleMetadata(isolationKey: testIsolationKey, stagingBundleId: "base"))
    let preferences = InMemoryPreferencesService()
    try preferences.setItem(base.appendingPathComponent("index.ios.bundle").path, forKey: "HotUpdaterBundleURL")

    var targetHashes = ["index.ios.bundle": targetHash]
    for (path, data) in extraTargetFiles {
        let hash = try #require(sha256(data, in: root))
        targetHashes[path] = hash
    }
    let manifest = try makeManifestData(bundleId: "target", assets: targetHashes)
    let patchURL = URL(string: "https://example.com/index.ios.bundle.bsdiff")!
    return PatchFixture(
        preferences: preferences,
        manifest: manifest,
        manifestHash: try #require(sha256(manifest, in: root)),
        patch: patchBytes,
        target: targetBytes,
        assets: ["index.ios.bundle": ChangedAssetDescriptor(
            fileUrl: URL(string: "https://example.com/index.ios.bundle")!,
            fileHash: targetHash,
            patch: BsdiffPatchDescriptor(algorithm: algorithm, baseBundleId: "base", baseFileHash: baseHash,
                patchFileHash: try #require(sha256(patchBytes, in: root)), patchUrl: patchURL)
        )]
    )
}

/// Installs the fixture's "target", and says what was requested to do so.
private func install(
    _ fixture: PatchFixture,
    in root: URL
) -> (result: Result<UpdateDelivery, Error>, requestedURLs: [URL]) {
    let downloads = MappingDownloadService(contents: [
        fixture.manifestURL: fixture.manifest,
        fixture.patchURL: fixture.patch,
        fixture.fileURL: fixture.target,
    ])
    let service = makeStorageService(documentsDirectory: root, preferences: fixture.preferences,
        downloadService: downloads, builtInAssetResolver: MappingBuiltInAssetResolver(contents: [:]))
    let result = updateBundle(service, bundleId: "target", manifestURL: fixture.manifestURL,
        manifestHash: fixture.manifestHash, assets: fixture.assets)
    return (result, downloads.requestedURLs)
}

private let builtInPatchBaseBundleId = "0190a1b2-c3d4-7000-8000-000000000000"

private struct BuiltInPatchFixture {
    let manifest: Data
    let manifestHash: String
    let manifestURL = URL(string: "https://example.com/manifest.json")!
    let fileURL = URL(string: "https://example.com/index.ios.bundle")!
    let patchURL = URL(string: "https://example.com/index.ios.bundle.bsdiff")!
    /// The built-in bundle's file the patch was made from.
    let base: Data
    let patch: Data
    let target: Data
    let assets: [String: ChangedAssetDescriptor]

    var responses: [URL: Data] {
        [manifestURL: manifest, patchURL: patch, fileURL: target]
    }
}

/// No OTA bundle, and a "target" whose bundle file has a working patch
/// against the built-in bundle's file.
private func makeBuiltInPatchFixture(
    in root: URL,
    baseBundleId: String = builtInPatchBaseBundleId
) throws -> BuiltInPatchFixture {
    let baseBytes = Data("console.log(\"base bundle\");\n".utf8)
    let targetBytes = Data("console.log(\"patched bundle\");\n".utf8)
    let patchBytes = try #require(Data(base64Encoded: bsdiffPatchFixtureBase64))
    let targetHash = try #require(sha256(targetBytes, in: root))
    let manifest = try makeManifestData(bundleId: "target", assets: ["index.ios.bundle": targetHash])
    return BuiltInPatchFixture(
        manifest: manifest,
        manifestHash: try #require(sha256(manifest, in: root)),
        base: baseBytes,
        patch: patchBytes,
        target: targetBytes,
        assets: ["index.ios.bundle": ChangedAssetDescriptor(
            fileUrl: URL(string: "https://example.com/index.ios.bundle")!,
            fileHash: targetHash,
            // The packaged file's hash, recorded when its native build was registered.
            patch: BsdiffPatchDescriptor(algorithm: "bsdiff", baseBundleId: baseBundleId,
                baseFileHash: try #require(sha256(baseBytes, in: root)),
                patchFileHash: try #require(sha256(patchBytes, in: root)),
                patchUrl: URL(string: "https://example.com/index.ios.bundle.bsdiff")!)
        )]
    )
}

private func updateFailure(of result: Result<UpdateDelivery, Error>) -> UpdateFailure? {
    (result.failureError as? UpdateFailureError)?.failure
}

/// The code `normalizeErrorCode` starts from; classification must not change it.
private func baseErrorCode(of result: Result<UpdateDelivery, Error>) -> String? {
    result.failureError.flatMap {
        (UpdateFailureError.unwrap($0) as? BundleStorageError)?.errorCodeString
    }
}
/// Answers each request for a URL with the next of its contents.
private final class SequencedDownloadService: DownloadService {
    private var contents: [URL: [Data]]
    private let lock = NSLock()
    private var requests = 0

    init(contents: [URL: [Data]]) {
        self.contents = contents
    }

    var requestCount: Int {
        lock.lock()
        defer { lock.unlock() }
        return requests
    }

    func downloadFile(from url: URL, to destination: String,
        fileSizeHandler: ((Int64) -> Void)?,
        progressHandler: @escaping (DownloadProgress) -> Void,
        completion: @escaping (Result<URL, Error>) -> Void) -> URLSessionDownloadTask? {
        lock.lock()
        requests += 1
        let data = contents[url]?.isEmpty == false ? contents[url]?.removeFirst() : nil
        lock.unlock()
        do {
            guard let data else { throw NSError(domain: "sequenced", code: 1) }
            let target = URL(fileURLWithPath: destination)
            try FileManager.default.createDirectory(at: target.deletingLastPathComponent(), withIntermediateDirectories: true)
            try data.write(to: target)
            completion(.success(target))
        } catch {
            completion(.failure(error))
        }
        return nil
    }
}

/// Answers each URL, with its contents or its failure, after its delay.
private final class StaggeredDownloadService: DownloadService {
    private let contents: [URL: Data]
    private let failures: [URL: Error]
    private let delays: [URL: TimeInterval]

    init(contents: [URL: Data], failures: [URL: Error], delays: [URL: TimeInterval]) {
        self.contents = contents
        self.failures = failures
        self.delays = delays
    }

    func downloadFile(from url: URL, to destination: String,
        fileSizeHandler: ((Int64) -> Void)?,
        progressHandler: @escaping (DownloadProgress) -> Void,
        completion: @escaping (Result<URL, Error>) -> Void) -> URLSessionDownloadTask? {
        DispatchQueue.global().asyncAfter(deadline: .now() + (delays[url] ?? 0)) {
            if let failure = self.failures[url] {
                completion(.failure(failure))
                return
            }
            do {
                guard let bytes = self.contents[url] else { throw NSError(domain: "staggered", code: 1) }
                let target = URL(fileURLWithPath: destination)
                try FileManager.default.createDirectory(at: target.deletingLastPathComponent(), withIntermediateDirectories: true)
                try bytes.write(to: target)
                completion(.success(target))
            } catch {
                completion(.failure(error))
            }
        }
        return nil
    }
}

private final class DelayedAuditDownloadService: DownloadService {
    private let contents: [URL: Data]
    private let lock = NSLock()
    private var activeAssets = 0
    private var maximum = 0
    init(contents: [URL: Data]) { self.contents = contents }
    var maximumConcurrentAssets: Int {
        lock.lock()
        defer { lock.unlock() }
        return maximum
    }
    func downloadFile(from url: URL, to destination: String,
        fileSizeHandler: ((Int64) -> Void)?,
        progressHandler: @escaping (DownloadProgress) -> Void,
        completion: @escaping (Result<URL, Error>) -> Void) -> URLSessionDownloadTask? {
        let isAsset = url.lastPathComponent != "manifest.json"
        lock.lock()
        if isAsset {
            activeAssets += 1
            maximum = max(maximum, activeAssets)
        }
        lock.unlock()
        DispatchQueue.global().asyncAfter(deadline: .now() + 0.1) {
            let result: Result<URL, Error>
            do {
                guard let bytes = self.contents[url] else {
                    throw NSError(domain: "audit", code: 1)
                }
                let target = URL(fileURLWithPath: destination)
                try FileManager.default.createDirectory(at: target.deletingLastPathComponent(), withIntermediateDirectories: true)
                try bytes.write(to: target)
                result = .success(target)
            } catch { result = .failure(error) }
            self.lock.lock()
            if isAsset { self.activeAssets -= 1 }
            self.lock.unlock()
            completion(result)
        }
        return nil
    }
}

private final class FailingStagedBundleStatFileSystem: TestFileSystemService {
    override func attributesOfItem(atPath path: String) throws -> [FileAttributeKey: Any] {
        if path.hasSuffix("/target.tmp/index.ios.bundle") {
            throw CocoaError(.fileReadUnknown)
        }
        return try super.attributesOfItem(atPath: path)
    }
}

private final class FailingFinalPromotionFileSystem: TestFileSystemService {
    override func moveItem(atPath srcPath: String, toPath dstPath: String) throws {
        if srcPath.hasSuffix("/target.tmp"), dstPath.hasSuffix("/target") {
            throw NSError(domain: "PRDReviewInjectedFinalMoveFailure", code: 1)
        }
        try super.moveItem(atPath: srcPath, toPath: dstPath)
    }
}

private func locked<T>(_ lock: NSLock, _ body: () -> T) -> T {
    lock.lock()
    defer { lock.unlock() }
    return body()
}
#endif
