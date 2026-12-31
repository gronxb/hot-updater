import Foundation
import OSLog
#if canImport(HotUpdaterBsdiffPatch)
import HotUpdaterBsdiffPatch
#endif

private let bundleStorageLog = OSLog(
    subsystem: "com.hotupdater",
    category: "BundleStorage"
)

/// The patches this SDK can apply, by the `algorithm` the server names. Both are
/// `ENDSLEY/BSDIFF43` and differ in how the blocks after the header are compressed.
enum BsdiffPatchAlgorithm: String {
    case bzip2 = "bsdiff"
    case brotli = "bsdiff-brotli"
}

func hotUpdaterApplyBsdiffPatch(
    patchPath: String,
    basePath: String,
    outputPath: String,
    algorithm: BsdiffPatchAlgorithm = .bzip2
) -> Bool {
    var error: UnsafePointer<CChar>?
    let apply = algorithm == .brotli ? HotUpdaterApplyBrotliPatch : HotUpdaterApplyPatch
    let applied = apply(patchPath, basePath, outputPath, &error)
    if applied == 0, let error {
        NSLog("[BundleStorage] Failed to apply bsdiff patch: %@", String(cString: error))
    }
    return applied != 0
}

public typealias ManifestAssets = [String: Any]

public struct ChangedAssetDescriptor {
    public let fileUrl: URL?
    public let fileHash: String
    public let fileCompression: String?
    public let patch: BsdiffPatchDescriptor?

    public init(
        fileUrl: URL?,
        fileHash: String,
        fileCompression: String? = nil,
        patch: BsdiffPatchDescriptor? = nil
    ) {
        self.fileUrl = fileUrl
        self.fileHash = fileHash
        self.fileCompression = fileCompression
        self.patch = patch
    }
}

public struct BsdiffPatchDescriptor {
    public let algorithm: String
    public let baseBundleId: String
    public let baseFileHash: String
    public let patchFileHash: String
    public let patchUrl: URL
    public let byteSize: Int64?

    public init(
        algorithm: String,
        baseBundleId: String,
        baseFileHash: String,
        patchFileHash: String,
        patchUrl: URL,
        byteSize: Int64? = nil
    ) {
        self.algorithm = algorithm
        self.baseBundleId = baseBundleId
        self.baseFileHash = baseFileHash
        self.patchFileHash = patchFileHash
        self.patchUrl = patchUrl
        self.byteSize = byteSize
    }
}

public struct UpdateProgressPayload {
    public let progress: Double
    public let artifactType: String
    public let details: DiffProgressDetails?

    public struct DiffProgressFileSnapshot {
        public let path: String
        public let downloadPath: String
        public let status: String
        public let progress: Double
        public let order: Int
        public let downloadedBytes: Int64?
        public let totalBytes: Int64?

        public init(
            path: String,
            downloadPath: String? = nil,
            status: String,
            progress: Double,
            order: Int,
            downloadedBytes: Int64? = nil,
            totalBytes: Int64? = nil
        ) {
            self.path = path
            self.downloadPath = downloadPath ?? path
            self.status = status
            self.progress = progress
            self.order = order
            self.downloadedBytes = downloadedBytes
            self.totalBytes = totalBytes
        }

        public var userInfo: [String: Any] {
            var info: [String: Any] = [
                "path": path,
                "downloadPath": downloadPath,
                "status": status,
                "progress": progress,
                "order": order
            ]
            if let downloadedBytes {
                info["downloadedBytes"] = downloadedBytes
            }
            if let totalBytes {
                info["totalBytes"] = totalBytes
            }
            return info
        }
    }

    public struct DiffProgressDetails {
        public let totalFilesCount: Int
        public let completedFilesCount: Int
        public let files: [DiffProgressFileSnapshot]

        public init(
            totalFilesCount: Int,
            completedFilesCount: Int,
            files: [DiffProgressFileSnapshot] = []
        ) {
            self.totalFilesCount = totalFilesCount
            self.completedFilesCount = completedFilesCount
            self.files = files
        }

        public var userInfo: [String: Any] {
            return [
                "totalFilesCount": totalFilesCount,
                "completedFilesCount": completedFilesCount,
                "files": files.map(\.userInfo)
            ]
        }
    }

    public init(
        progress: Double,
        artifactType: String,
        details: DiffProgressDetails? = nil
    ) {
        self.progress = progress
        self.artifactType = artifactType
        self.details = details
    }

    public var userInfo: [String: Any] {
        [
            "artifactType": artifactType,
            "progress": progress,
            "details": details?.userInfo ?? NSNull()
        ]
    }
}

/// How a staged bundle arrived. `updateBundle` resolves with `dictionary`.
public struct UpdateDelivery: Equatable {
    public enum Method: String {
        /// A bsdiff patch produced at least one file.
        case patch
        /// Only changed files were downloaded, possibly none.
        case manifest
        /// The full tar.br archive was downloaded.
        case archive
    }

    public let method: Method
    /// A file's patch was tried, but the full file was downloaded instead.
    public let patchFallback: Bool

    public init(method: Method, patchFallback: Bool) {
        self.method = method
        self.patchFallback = patchFallback
    }

    public var dictionary: [String: Any] {
        [
            "delivery": method.rawValue,
            "patchFallback": patchFallback,
        ]
    }
}

public enum BundleStorageError: Error, CustomNSError {
    case directoryCreationFailed
    case downloadFailed(Error)
    case incompleteDownload(expected: Int64, actual: Int64)
    case invalidBundle
    case signatureVerificationFailed(SignatureVerificationError)
    case moveOperationFailed(Error)
    case bundleInCrashedHistory(String)
    /// A bundle whose files failed verification on this device. It keeps the
    /// crash-history code: both are bundles the device refuses to install.
    case bundleRejected(String)
    /// A bundle whose manifest requires a native target this binary lacks,
    /// nil when the manifest's is malformed. The bundle is not rejected: it
    /// runs on a binary with that target. It keeps the invalid bundle code.
    case nativeCompatibilityKeyMismatch(required: String?, device: String?)
    case unknown(Error?)

    // CustomNSError protocol implementation
    public static var errorDomain: String {
        return "HotUpdater"
    }

    public var errorCode: Int {
        return 0
    }

    public var errorCodeString: String {
        switch self {
        case .directoryCreationFailed: return "DIRECTORY_CREATION_FAILED"
        case .downloadFailed: return "DOWNLOAD_FAILED"
        case .incompleteDownload: return "INCOMPLETE_DOWNLOAD"
        case .invalidBundle, .nativeCompatibilityKeyMismatch: return "INVALID_BUNDLE"
        case .signatureVerificationFailed: return "SIGNATURE_VERIFICATION_FAILED"
        case .moveOperationFailed: return "MOVE_OPERATION_FAILED"
        case .bundleInCrashedHistory, .bundleRejected: return "BUNDLE_IN_CRASHED_HISTORY"
        case .unknown: return "UNKNOWN_ERROR"
        }
    }

    public var errorUserInfo: [String: Any] {
        var userInfo: [String: Any] = [:]

        switch self {
        case .directoryCreationFailed:
            userInfo[NSLocalizedDescriptionKey] = "Failed to create required directory for bundle storage"
            userInfo[NSLocalizedRecoverySuggestionErrorKey] = "Check app permissions and available disk space"

        case .downloadFailed(let underlyingError):
            userInfo[NSLocalizedDescriptionKey] = "Failed to download bundle from server"
            userInfo[NSUnderlyingErrorKey] = underlyingError
            userInfo[NSLocalizedRecoverySuggestionErrorKey] = "Check network connection and try again"

        case .incompleteDownload(let expected, let actual):
            userInfo[NSLocalizedDescriptionKey] = "Download incomplete: received \(actual) bytes, expected \(expected) bytes"
            userInfo[NSLocalizedRecoverySuggestionErrorKey] = "The download was interrupted. Check network connection and try again"

        case .invalidBundle:
            userInfo[NSLocalizedDescriptionKey] = "The manifest must identify one launchable bundle entry"
            userInfo[NSLocalizedRecoverySuggestionErrorKey] = "Check that the build adapter emitted the configured entry file"

        case .signatureVerificationFailed(let underlyingError):
            userInfo[NSLocalizedDescriptionKey] = "Bundle signature verification failed"
            userInfo[NSUnderlyingErrorKey] = underlyingError
            userInfo[NSLocalizedRecoverySuggestionErrorKey] = "The bundle signature is invalid. Update rejected for security"

        case .moveOperationFailed(let underlyingError):
            userInfo[NSLocalizedDescriptionKey] = "Failed to move bundle to final location"
            userInfo[NSUnderlyingErrorKey] = underlyingError
            userInfo[NSLocalizedRecoverySuggestionErrorKey] = "Check file system permissions"

        case .bundleInCrashedHistory(let bundleId):
            userInfo[NSLocalizedDescriptionKey] = "Bundle '\(bundleId)' is in crashed history and cannot be applied"
            userInfo[NSLocalizedRecoverySuggestionErrorKey] = "This bundle previously caused a crash and was blocked for safety"

        case .bundleRejected(let bundleId):
            userInfo[NSLocalizedDescriptionKey] = "Bundle '\(bundleId)' failed verification on this device and cannot be applied"
            userInfo[NSLocalizedRecoverySuggestionErrorKey] = "Its files did not match their hash or signature, so it is not downloaded again"

        case .nativeCompatibilityKeyMismatch(let required, let device):
            userInfo[NSLocalizedDescriptionKey] =
                "The bundle requires native target '\(required ?? "invalid")', and this binary has \(device.map { "'\($0)'" } ?? "none")"
            userInfo[NSLocalizedRecoverySuggestionErrorKey] = "Install a binary built with that native target to run this bundle"

        case .unknown(let underlyingError):
            userInfo[NSLocalizedDescriptionKey] = "An unknown error occurred during bundle update"
            if let error = underlyingError {
                userInfo[NSUnderlyingErrorKey] = error
            }
            userInfo[NSLocalizedRecoverySuggestionErrorKey] = "Please try again or contact support with error details"
        }

        return userInfo
    }
}

/**
 * Protocol for interacting with bundle storage system.
 * `updateBundle` operates asynchronously using a completion handler.
 * Other operations are synchronous.
 */
public protocol BundleStorageService {

    // Bundle URL operations
    func setBundleURL(localPath: String?) -> Result<Void, Error>
    func getCachedBundleURL() -> URL?
    func getFallbackBundleURL(bundle: Bundle) -> URL? // Synchronous as it's lightweight
    func prepareLaunch(bundle: Bundle, pendingRecovery: PendingCrashRecovery?) -> LaunchSelection
    func recoverToEmbedded(failedBundleId: String?) -> LaunchSelection
    /// Settles what the previous process left once per process, before the
    /// first read of the selection: a crash rollback and a launch that never
    /// finished. `prepareLaunch` runs it first; a native update check that runs
    /// before the runtime starts runs it earlier. `pendingRecovery` is called
    /// only when this run settles.
    func settlePreviousLaunch(pendingRecovery: () -> PendingCrashRecovery?)
    /// The bundle the next `prepareLaunch` would run, read without preparing
    /// the launch. Nil is the built-in bundle. Call `settlePreviousLaunch`
    /// first, or a bundle the next launch rolls back is returned.
    func peekLaunchBundleId() -> String?

    func getInstallProgress() -> String?
    func getLastInstallReport() -> String?

    // Bundle update
    /// Stages a bundle. `selection` is the Release selection the staging
    /// commits; it travels with this staging, and the staging fails as stale
    /// when it is no longer current.
    /// `nativeCompatibilityKey` is the binary's: a bundle whose manifest requires
    /// another, or any when it is nil, is refused before its files download.
    func updateBundle(bundleId: String, manifestUrl: URL, manifestFileHash: String, archiveUrl: URL?, assets: [String: ChangedAssetDescriptor], fileResolver: ArtifactFileResolver?, selection: PersistedSelection?, nativeCompatibilityKey: String?, progressHandler: @escaping (UpdateProgressPayload) -> Void, completion: @escaping (Result<UpdateDelivery, Error>) -> Void)
    /// Whether a staging of `selection` would still commit.
    func isSelectionCurrent(_ selection: PersistedSelection) -> Bool
    func acceptReleaseCatalog(catalogId: String, scopeKey: String, generation: Int64, catalogHash: String, channel: String, selectionContextHash: String) -> Bool
    func getActiveUpdateState() -> [String: Any]
    func isReleaseSelectionCurrent(catalogId: String, scopeKey: String, generation: Int64, catalogHash: String, channel: String, selectionContextHash: String) -> Bool
    func commitReleaseSelection(_ selection: PersistedSelection) -> Bool

    // Rollback support
    func markLaunchStarted(bundleId: String?)
    /// Forgets that the launch of `bundleId` started, leaving it pending: the
    /// next start launches it again instead of counting an unfinished launch.
    /// For a launch whose process another instance's crash takes down.
    /// Returns whether the launch had started.
    @discardableResult
    func clearLaunchStarted(bundleId: String?) -> Bool
    func markLaunchCompleted(bundleId: String?)
    func notifyAppReady() -> [String: Any]
    func getCrashHistory() -> CrashedHistory
    func clearCrashHistory() -> Bool
    func getInstallId() -> String

    /**
     * Gets the base URL for the current active bundle directory
     * @return Base URL string (e.g., "file:///data/.../bundle-store/abc123") or empty string
     */
    func getBaseURL() -> String
    func getBaseURL(forBundleId bundleId: String?) -> String

    /**
     * Gets the current active bundle ID from bundle storage.
     * Reads the required OTA manifest.json.
     */
    func getBundleId() -> String?

    /**
     * Gets the current manifest from bundle storage.
     * Returns an empty object when manifest.json is missing or invalid.
     */
    func getManifest() -> ManifestAssets
    func getManifest(forBundleId bundleId: String?) -> ManifestAssets

    /**
     * Restores the original bundle and clears downloaded bundle state.
     */
    func resetChannel() -> Result<Bool, Error>

    /**
     * Resets the channel only while the named Release selection is current,
     * checked and reset in one critical section with the catalog checks, so
     * a newer catalog accepted meanwhile keeps the channel. Success is false
     * for a stale selection.
     */
    func resetChannelIfSelectionCurrent(catalogId: String, scopeKey: String, generation: Int64, catalogHash: String, channel: String, selectionContextHash: String) -> Result<Bool, Error>
}

public extension BundleStorageService {
    func getInstallProgress() -> String? { nil }
    func getLastInstallReport() -> String? { nil }

    func settlePreviousLaunch(pendingRecovery _: () -> PendingCrashRecovery?) {}
    @discardableResult
    func clearLaunchStarted(bundleId _: String?) -> Bool { false }
    func peekLaunchBundleId() -> String? { nil }
    func isSelectionCurrent(_: PersistedSelection) -> Bool { false }
    func acceptReleaseCatalog(catalogId _: String, scopeKey _: String, generation _: Int64, catalogHash _: String, channel _: String, selectionContextHash _: String) -> Bool { false }
    func getActiveUpdateState() -> [String: Any] { [:] }
    func isReleaseSelectionCurrent(catalogId _: String, scopeKey _: String, generation _: Int64, catalogHash _: String, channel _: String, selectionContextHash _: String) -> Bool { false }
    func commitReleaseSelection(_: PersistedSelection) -> Bool { false }
    func resetChannelIfSelectionCurrent(catalogId _: String, scopeKey _: String, generation _: Int64, catalogHash _: String, channel _: String, selectionContextHash _: String) -> Result<Bool, Error> { .success(false) }
    func recoverToEmbedded(failedBundleId _: String?) -> LaunchSelection {
        LaunchSelection(bundleURL: nil, launchedBundleId: nil, shouldRollbackOnCrash: false)
    }
}

/// Whether an update may still start downloads. Once its background time ran
/// out, it starts none.
final class UpdateDownloads {
    private let lock = NSLock()
    private var stopped = false

    var isStopped: Bool {
        lock.lock()
        defer { lock.unlock() }
        return stopped
    }

    func stop() {
        lock.lock()
        stopped = true
        lock.unlock()
    }
}

/// Scratch files belong to one install, including asynchronous archive downloads.
struct InstallTemporaryDirectory {
    let path: String
    private let fileSystem: FileSystemService
    private static let lock = NSLock()
    private static var preparedRoots = Set<String>()

    fileprivate init(root: String, fileSystem: FileSystemService) throws {
        Self.lock.lock()
        defer { Self.lock.unlock() }

        // Only the first install in this process can reclaim interrupted installs
        // and files left directly in the root by older SDKs. Storage instances
        // sharing this root must see the same first-use decision.
        if !Self.preparedRoots.contains(root) {
            // Old files are best-effort cleanup; they cannot collide with a new UUID.
            for item in (try? fileSystem.contentsOfDirectory(atPath: root)) ?? [] {
                try? fileSystem.removeItem(atPath: (root as NSString).appendingPathComponent(item))
            }
            Self.preparedRoots.insert(root)
        }
        path = (root as NSString).appendingPathComponent(UUID().uuidString)
        self.fileSystem = fileSystem
        guard fileSystem.createDirectory(atPath: path) else {
            throw BundleStorageError.directoryCreationFailed
        }
    }

    func remove() {
        do {
            try fileSystem.removeItem(atPath: path)
        } catch {
            NSLog("[BundleStorage] Failed to remove install directory: \(error.localizedDescription)")
        }
    }
}

class BundleFileStorageService: BundleStorageService {
    private static let maximumSafeByteSize: Int64 = 9_007_199_254_740_991
    /// How often staging local files reports progress. Each report crosses to
    /// JavaScript, which can take longer than staging a small file.
    private static let localStagingProgressSteps = 20
    private static let nilUUID = "00000000-0000-0000-0000-000000000000"
    /// Files downloaded at once when the archive is not used.
    static let parallelFileDownloads = 16
    /// Files requests sent at once; each has the server read a manifest and
    /// sign its URLs.
    static let parallelFilesRequests = 4
    /// What one request costs beyond the first `parallelFileDownloads`, in
    /// bytes: each waits a round trip for a free slot, about 100 ms, which at
    /// 5 MB/s over 16 slots is the time of 32 KiB.
    private static let requestOverheadByteSize: Int64 = 32 * 1024

    private struct ActiveBundleMetadataSnapshot {
        let activeBundleId: String
        let bundleId: String?
        let manifest: ManifestAssets
    }

    private struct ParsedBundleManifest {
        let bundleId: String
        let assets: [String: ParsedManifestAsset]
        let entryFile: String?
        let archive: ParsedArchive?
    }

    private struct ParsedManifestAsset {
        let fileHash: String
        let signature: String?
        let byteSize: Int64?
        let downloadByteSize: Int64?
    }

    private struct ParsedArchive {
        let downloadFileHash: String
        let downloadByteSize: Int64
        let tarByteSize: Int64
    }

    private let fileSystem: FileSystemService
    private let downloadService: DownloadService
    private let backgroundExecution: BackgroundExecution
    /// The downloads of the update that runs, one at a time on
    /// `fileOperationQueue`.
    private let runningUpdateLock = NSLock()
    private var runningUpdateDownloads: UpdateDownloads?
    /// The wait before a download's second attempt; it doubles for each later one.
    private let downloadRetryDelay: TimeInterval
    private let preferences: PreferencesService
    private let isolationKey: String
    /// Whose store this is: main's `Documents/bundle-store`, or a named
    /// instance's own, with its public key and update strategy.
    private let instance: HotUpdaterInstanceEnvironment

    // Queue for potentially long-running sequences within updateBundle or for explicit background tasks.
    private let fileOperationQueue: DispatchQueue

    private var hasPreparedLaunch = false
    private let settleLock = NSLock()
    private var hasSettledPreviousLaunch = false
    private var currentLaunchReport: LaunchReport?
    // The staged bundle this process launched before its first content. Only that
    // launch is pending; a bundle staged later waits for the next launch.
    private var pendingLaunchBundleId: String?
    // Crash history is written at first content on the main thread while JavaScript can read it.
    private let crashedHistoryLock = NSLock()
    // A bundle waiting for its retry that this process keeps refusing, see InterruptedLaunch.
    private var retryHeldBundleId: String?
    // The bundle this process's last launch runs, under releaseStateLock. A
    // channel reset or built-in commit keeps its files, which its JavaScript still loads, and
    // names them in retainedBundleFilename for the next launch to remove, in
    // this process or, after a restart, the next one.
    private var runningBundleId: String?
    // The receipt of the bundle this process's last launch runs, under
    // releaseStateLock: a commit of the next launch's selection, such as a
    // built-in rollback that waits for a restart, leaves it, so the running
    // release keeps its label until it stops running. Set once a launch is
    // prepared.
    private var runningSelection: PersistedSelection?
    private var hasRunningSelection = false
    private static let retainedBundleFilename = "retained-bundle"
    private let activeBundleMetadataLock = NSLock()
    private var activeBundleMetadataSnapshot: ActiveBundleMetadataSnapshot?
    private let installs: InstallReports
    func getInstallProgress() -> String? { installs.progress() }
    func getLastInstallReport() -> String? { installs.lastReport() }

    private let artifactEntry: ArtifactEntry
    private let embeddedURL: (Bundle) -> URL?
    private let builtInBundleIdProvider: () -> String
    /// The wall clock, which dates a refused download.
    private let now: () -> Date

    private func nowMs() -> Double {
        now().timeIntervalSince1970 * 1000
    }
    private let builtInAssetResolver: BuiltInAssetResolver
    private let updateStrategyProvider: () -> UpdateStrategy
    private let metadataWriter: (BundleMetadata, URL) -> Bool
    private let releaseStateLock = NSRecursiveLock()

    /// App-wide: every instance's storage reads the same install identity
    /// file, so one lock and cache per file keep two instances that start at
    /// once from creating different ids.
    private static let installIdentityLock = NSLock()
    private static var installIdentities: [String: InstallIdentity] = [:]

    private let protectedBundleStoreEntries: Set<String> = [
        BundleMetadata.metadataFilename,
        CrashedHistory.crashedHistoryFilename,
        LaunchReport.launchReportFilename,
        "builtin-index-v1.json",
        // Written when a launch crashes, read at the next start.
        PendingCrashRecovery.markerFilename,
        BundleFileStorageService.retainedBundleFilename,
    ]

    private func createDiffProgressFiles(
        changedAssets: [String: ChangedAssetDescriptor]
    ) -> [UpdateProgressPayload.DiffProgressFileSnapshot] {
        return changedAssets.keys.sorted().enumerated().map { index, path in
            UpdateProgressPayload.DiffProgressFileSnapshot(
                path: path,
                downloadPath: path,
                status: "pending",
                progress: 0,
                order: index
            )
        }
    }

    private func updateDiffProgressFile(
        files: inout [UpdateProgressPayload.DiffProgressFileSnapshot],
        assetPath: String,
        status: String,
        progress: Double,
        downloadPath: String? = nil,
        downloadedBytes: Int64? = nil,
        totalBytes: Int64? = nil
    ) {
        guard let fileIndex = files.firstIndex(where: { $0.path == assetPath }) else {
            return
        }

        files[fileIndex] = UpdateProgressPayload.DiffProgressFileSnapshot(
            path: files[fileIndex].path,
            downloadPath: downloadPath ?? files[fileIndex].downloadPath,
            status: status,
            progress: max(0, min(progress, 1)),
            order: files[fileIndex].order,
            downloadedBytes: downloadedBytes ?? files[fileIndex].downloadedBytes,
            totalBytes: totalBytes ?? files[fileIndex].totalBytes
        )
    }

    private func calculateDiffOverallProgress(
        phase: String,
        files: [UpdateProgressPayload.DiffProgressFileSnapshot],
        manifestProgress: Double = 0
    ) -> Double {
        let normalizedManifestProgress = max(0, min(manifestProgress, 1))
        switch phase {
        case "manifest":
            return normalizedManifestProgress * 0.15
        case "downloading":
            guard !files.isEmpty else {
                return 0.92
            }

            let completedFilesCount = files.filter { $0.status == "downloaded" }.count
            let activeProgressUnits = files
                .filter { $0.status == "downloading" }
                .reduce(0.0) { partialResult, file in
                    partialResult + max(0, min(file.progress, 1))
                }
            let normalizedProgress =
                (Double(completedFilesCount) + activeProgressUnits) / Double(files.count)
            return max(0.2, min(0.2 + normalizedProgress * 0.72, 0.92))
        case "finalizing":
            return 0.97
        case "completed":
            return 1.0
        default:
            return 0
        }
    }

    private func emitDiffProgress(
        progressHandler: @escaping (UpdateProgressPayload) -> Void,
        phase: String,
        files: [UpdateProgressPayload.DiffProgressFileSnapshot],
        manifestProgress: Double = 0
    ) {
        let completedFilesCount = files.filter { $0.status == "downloaded" }.count
        progressHandler(
            UpdateProgressPayload(
                progress: calculateDiffOverallProgress(
                    phase: phase,
                    files: files,
                    manifestProgress: manifestProgress
                ),
                artifactType: "diff",
                details: UpdateProgressPayload.DiffProgressDetails(
                    totalFilesCount: files.count,
                    completedFilesCount: completedFilesCount,
                    files: files
                )
            )
        )
    }

    private func resetDiffProgressFile(
        files: inout [UpdateProgressPayload.DiffProgressFileSnapshot],
        assetPath: String,
        progressHandler: @escaping (UpdateProgressPayload) -> Void
    ) {
        updateDiffProgressFile(
            files: &files,
            assetPath: assetPath,
            status: "pending",
            progress: 0,
            downloadPath: assetPath
        )
        emitDiffProgress(
            progressHandler: progressHandler,
            phase: "downloading",
            files: files
        )
    }

    private func patchTempPath(
        tempDirectory: String,
        assetPath: String
    ) -> String {
        let safeName = assetPath
            .replacingOccurrences(of: "/", with: "__")
            .replacingOccurrences(of: "\\", with: "__")
        let patchDirectory = (tempDirectory as NSString).appendingPathComponent("patches")
        _ = fileSystem.createDirectory(atPath: patchDirectory)
        return (patchDirectory as NSString).appendingPathComponent("\(safeName).bsdiff")
    }

    /// Copies, with no OTA bundle installed, the packaged file each built-in
    /// patch was made from, when its bytes are the patch's base: store
    /// processing may have changed them. Only these patches are priced and
    /// applied; the others fall back to their files.
    private func prepareBuiltInPatchBases(
        downloads: [String: ChangedAssetDescriptor],
        currentBundleId: String?,
        tempDirectory: String
    ) -> [String: String] {
        guard currentBundleId == nil else { return [:] }
        var bases: [String: String] = [:]
        for (assetPath, descriptor) in downloads {
            guard let patch = descriptor.patch,
                  isPatchForRunningBundle(patch, currentBundleId: nil) else {
                continue
            }
            let basePath = patchBaseTempPath(
                tempDirectory: tempDirectory,
                assetPath: assetPath
            )
            if builtInAssetResolver.copyIfMatches(
                assetPath: assetPath,
                expectedHash: patch.baseFileHash,
                destination: basePath
            ) {
                bases[assetPath] = basePath
            } else {
                try? fileSystem.removeItem(atPath: basePath)
            }
        }
        return bases
    }

    /// Where the built-in bundle's file is copied to serve as a patch's base.
    private func patchBaseTempPath(
        tempDirectory: String,
        assetPath: String
    ) -> String {
        let safeName = assetPath
            .replacingOccurrences(of: "/", with: "__")
            .replacingOccurrences(of: "\\", with: "__")
        let patchDirectory = (tempDirectory as NSString).appendingPathComponent("patches")
        _ = fileSystem.createDirectory(atPath: patchDirectory)
        return (patchDirectory as NSString).appendingPathComponent("\(safeName).base")
    }

    private func patchDownloadPath(assetPath: String) -> String {
        return "\(assetPath).bsdiff"
    }

    /// Whether `patch` was made against the running bundle: the OTA bundle
    /// `currentBundleId`, or with none, the built-in bundle, whose ID is
    /// MIN_BUNDLE_ID once its native build is registered.
    private func isPatchForRunningBundle(
        _ patch: BsdiffPatchDescriptor,
        currentBundleId: String?
    ) -> Bool {
        guard BsdiffPatchAlgorithm(rawValue: patch.algorithm) != nil else { return false }
        if let currentBundleId {
            return currentBundleId == patch.baseBundleId
        }
        // A Debug build reports the nil UUID, and has no built-in bundle.
        guard let builtInBundleId = resolveBuiltInBundleId(),
              builtInBundleId != Self.nilUUID else {
            return false
        }
        return builtInBundleId == patch.baseBundleId
    }

    private func downloadPath(
        assetPath: String,
        changedAsset: ChangedAssetDescriptor
    ) -> String {
        if changedAsset.fileCompression == "br" {
            return "\(assetPath).br"
        }
        return assetPath
    }

    private func compressedTempPath(
        tempDirectory: String,
        assetPath: String,
        compression: String
    ) -> String {
        let safeName = assetPath
            .replacingOccurrences(of: "/", with: "__")
            .replacingOccurrences(of: "\\", with: "__")
        let compressedDirectory = (tempDirectory as NSString).appendingPathComponent("compressed")
        _ = fileSystem.createDirectory(atPath: compressedDirectory)
        return (compressedDirectory as NSString).appendingPathComponent("\(safeName).\(compression)")
    }

    /// Verifies a staged file whose bytes came from the download, a patch,
    /// or the built-in bundle. A failure that proves the file or its manifest
    /// entry bad (a hash, size, or signature that fails) is remembered; a
    /// local read failure is not.
    ///
    /// `hashVerified` is true when the step that wrote the file already matched
    /// its bytes against the entry's hash.
    private func verifyStagedAsset(
        atPath path: String,
        asset: ParsedManifestAsset,
        hashVerified: Bool = false,
        during phase: UpdatePhase,
        resource: UpdateFailureResource
    ) throws {
        do {
            try verifyManifestAssetFile(atPath: path, asset: asset, hashVerified: hashVerified)
        } catch {
            if case .signatureVerificationFailed(let cause)? = error as? BundleStorageError, cause.provesFileBad {
                throw UpdateFailureError.rejectingArtifact(error, during: phase, resource: resource)
            }
            throw UpdateFailureError.classifying(error, during: phase, resource: resource)
        }
    }

    /// Whether Brotli decoding failed on the input's bytes, not on creating or
    /// writing the output.
    private static func isBrotliDecodeFailure(_ error: Error) -> Bool {
        let error = error as NSError
        return error.domain == BrotliFileDecompressor.errorDomain &&
            BrotliFileDecompressor.inputErrorCodes.contains(error.code)
    }

    private func materializeDownloadedAsset(
        downloadedPath: String,
        destinationPath: String,
        changedAsset: ChangedAssetDescriptor
    ) throws {
        guard changedAsset.fileCompression == "br" else {
            return
        }

        try BrotliFileDecompressor.decompress(from: downloadedPath, to: destinationPath)
        try? fileSystem.removeItem(atPath: downloadedPath)
    }

    private func applyPatchAssetIfPossible(
        assetPath: String,
        changedAsset: ChangedAssetDescriptor,
        currentBundleId: String?,
        currentBundleDir: String?,
        builtInBasePath: String?,
        destinationPath: String,
        expectedHash: String,
        tempDirectory: String,
        files: inout [UpdateProgressPayload.DiffProgressFileSnapshot],
        progressHandler: @escaping (UpdateProgressPayload) -> Void
    ) -> Bool {
        guard let patch = changedAsset.patch,
              let algorithm = BsdiffPatchAlgorithm(rawValue: patch.algorithm),
              isPatchForRunningBundle(patch, currentBundleId: currentBundleId)
        else {
            return false
        }

        let sourcePath: String
        if currentBundleId == nil {
            // Copied and checked before the plan priced the patch.
            guard let builtInBasePath else { return false }
            sourcePath = builtInBasePath
        } else {
            guard let currentBundleDir else { return false }
            do {
                sourcePath = try FileUtilities.fileURL(
                    for: assetPath,
                    destinationRoot: currentBundleDir
                ).path
            } catch {
                return false
            }
            guard self.fileSystem.fileExists(atPath: sourcePath),
                  HashUtils.verifyHash(
                    fileURL: URL(fileURLWithPath: sourcePath),
                    expectedHash: patch.baseFileHash
                  )
            else {
                return false
            }
        }

        let patchPath = patchTempPath(
            tempDirectory: tempDirectory,
            assetPath: assetPath
        )

        var patchProducedFile = false
        defer {
            try? self.fileSystem.removeItem(atPath: patchPath)
            if currentBundleId == nil {
                try? self.fileSystem.removeItem(atPath: sourcePath)
            }
            if !patchProducedFile, self.fileSystem.fileExists(atPath: destinationPath) {
                try? self.fileSystem.removeItem(atPath: destinationPath)
            }
        }

        var updatedFiles = files
        defer {
            files = updatedFiles
        }

        defer {
            if !patchProducedFile { installs.processed(path: assetPath, method: .bsdiff, outcome: .failed) }
        }
        switch self.downloadFileSynchronously(
            from: patch.patchUrl,
            to: patchPath,
            transfer: (assetPath, .bsdiff),
            progressHandler: { progress in
                self.updateDiffProgressFile(
                    files: &updatedFiles,
                    assetPath: assetPath,
                    status: "downloading",
                    progress: progress.progress,
                    downloadPath: self.patchDownloadPath(assetPath: assetPath),
                    downloadedBytes: progress.downloadedBytes,
                    totalBytes: progress.totalBytes
                )
                self.emitDiffProgress(
                    progressHandler: progressHandler,
                    phase: "downloading",
                    files: updatedFiles
                )
            }
        ) {
        case .success(let patchFileURL):
            guard HashUtils.verifyHash(
                fileURL: patchFileURL,
                expectedHash: patch.patchFileHash
            ) else {
                resetDiffProgressFile(
                    files: &updatedFiles,
                    assetPath: assetPath,
                    progressHandler: progressHandler
                )
                return false
            }

            let applied = hotUpdaterApplyBsdiffPatch(
                patchPath: patchPath,
                basePath: sourcePath,
                outputPath: destinationPath,
                algorithm: algorithm
            )
            guard applied else {
                resetDiffProgressFile(
                    files: &updatedFiles,
                    assetPath: assetPath,
                    progressHandler: progressHandler
                )
                return false
            }

            guard HashUtils.verifyHash(
                fileURL: URL(fileURLWithPath: destinationPath),
                expectedHash: expectedHash
            ) else {
                resetDiffProgressFile(
                    files: &updatedFiles,
                    assetPath: assetPath,
                    progressHandler: progressHandler
                )
                return false
            }

            os_log(
                "HotUpdaterBsdiffPatchApplied asset=%{public}@ baseBundleId=%{public}@",
                log: bundleStorageLog,
                type: .default,
                assetPath,
                patch.baseBundleId
            )
            patchProducedFile = true
            return true
        case .failure:
            resetDiffProgressFile(
                files: &updatedFiles,
                assetPath: assetPath,
                progressHandler: progressHandler
            )
            return false
        }
    }

    /// Whether the file at `path`, from a bundle whose manifest lists `listed`
    /// for it, may hold the bytes of `asset`. Told without reading the file, so
    /// the copy still has to be checked.
    private func mayHoldAsset(
        _ asset: ParsedManifestAsset,
        atPath path: String,
        listed: ParsedManifestAsset?
    ) -> Bool {
        if let listed, listed.fileHash.caseInsensitiveCompare(asset.fileHash) != .orderedSame { return false }
        guard let size = fileSystem.regularFileSize(atPath: path) else { return false }
        return asset.byteSize == nil || asset.byteSize == size
    }

    private func verifyManifestAssetFile(
        atPath path: String,
        asset: ParsedManifestAsset,
        hashVerified: Bool = false
    ) throws {
        if let expectedByteSize = asset.byteSize {
            let size = try fileSystem.regularFileSize(atPath: path)
                ?? (fileSystem.attributesOfItem(atPath: path)[.size] as? NSNumber)?.int64Value
            guard size == expectedByteSize else {
                throw BundleStorageError.signatureVerificationFailed(.fileHashMismatch)
            }
        }

        if !hashVerified {
            guard let actualHash = HashUtils.calculateSHA256(fileURL: URL(fileURLWithPath: path)) else {
                throw BundleStorageError.signatureVerificationFailed(.fileReadFailed)
            }

            guard actualHash.caseInsensitiveCompare(asset.fileHash) == .orderedSame else {
                throw BundleStorageError.signatureVerificationFailed(.fileHashMismatch)
            }
        }

        let publicKey = instance.publicKey()
        guard SignatureVerifier.isSigningEnabled(publicKey: publicKey) else {
            return
        }

        guard let signature = asset.signature, !signature.isEmpty else {
            throw BundleStorageError.signatureVerificationFailed(.invalidSignatureFormat)
        }

        switch SignatureVerifier.verifyHashSignature(
            fileHash: asset.fileHash,
            signatureBase64: signature,
            publicKey: publicKey
        ) {
        case .success:
            return
        case .failure(let error):
            throw BundleStorageError.signatureVerificationFailed(error)
        }
    }

    public init(fileSystem: FileSystemService,
                downloadService: DownloadService,
                preferences: PreferencesService,
                isolationKey: String,
                instance: HotUpdaterInstanceEnvironment = .main,
                builtInBundleIdProvider: @escaping () -> String = { "" },
                artifactEntry: ArtifactEntry,
                embeddedURL: @escaping (Bundle) -> URL? = { _ in nil },
                builtInAssetResolver: BuiltInAssetResolver? = nil,
                updateStrategyProvider: (() -> UpdateStrategy)? = nil,
                downloadRetryDelay: TimeInterval = 1,
                metadataWriter: @escaping (BundleMetadata, URL) -> Bool = { metadata, file in
                    metadata.save(to: file)
                },
                now: @escaping () -> Date = Date.init,
                backgroundExecution: BackgroundExecution = SystemBackgroundExecution()) {
        self.now = now
        self.backgroundExecution = backgroundExecution

        self.fileSystem = fileSystem
        self.installs = InstallReports(directory: instance.keyValueStorageDirectory(in: fileSystem))
        self.downloadRetryDelay = downloadRetryDelay
        self.downloadService = downloadService
        self.preferences = preferences
        self.isolationKey = isolationKey
        self.instance = instance
        self.builtInBundleIdProvider = builtInBundleIdProvider
        self.artifactEntry = artifactEntry
        self.embeddedURL = embeddedURL
        self.builtInAssetResolver = builtInAssetResolver ?? IOSBuiltInAssetResolver(
            cacheURL: URL(fileURLWithPath: instance.bundleStorePath(documentsPath: fileSystem.documentsPath()), isDirectory: true)
                .appendingPathComponent("builtin-index-v1.json"),
            defaultBundle: { instance.bundle }, artifactEntryPath: artifactEntry.path, embeddedURL: embeddedURL
        )
        self.updateStrategyProvider = updateStrategyProvider ?? { instance.updateStrategy() }
        self.metadataWriter = metadataWriter

        // Create queue for file operations
        self.fileOperationQueue = DispatchQueue(label: "com.hotupdater.fileoperations",
                                               qos: .userInitiated,
                                               attributes: .concurrent)

        // Ensure bundle store directory exists
        _ = bundleStoreDir()

        // Clean up old bundles if isolationKey format changed
        checkAndCleanupIfIsolationKeyChanged()
        discardBundlesOlderThanBuiltIn()
        recoverInterruptedPromotions()
    }

    // MARK: - Metadata File Paths

    private func metadataFileURL() -> URL? {
        guard case .success(let storeDir) = bundleStoreDir() else {
            return nil
        }
        return URL(fileURLWithPath: storeDir).appendingPathComponent(BundleMetadata.metadataFilename)
    }

    private func crashedHistoryFileURL() -> URL? {
        guard case .success(let storeDir) = bundleStoreDir() else {
            return nil
        }
        return URL(fileURLWithPath: storeDir).appendingPathComponent(CrashedHistory.crashedHistoryFilename)
    }

    private func launchReportFileURL() -> URL? {
        guard case .success(let storeDir) = bundleStoreDir() else {
            return nil
        }
        return URL(fileURLWithPath: storeDir).appendingPathComponent(LaunchReport.launchReportFilename)
    }

    private func installIdentityFileURL() -> URL {
        NoBackupStorage.directory(in: fileSystem)
            .appendingPathComponent(InstallIdentity.installIdentityFilename)
    }

    // MARK: - Metadata Operations

    private func loadMetadataOrNull() -> BundleMetadata? {
        guard let file = metadataFileURL() else {
            return nil
        }
        return BundleMetadata.load(from: file, expectedIsolationKey: isolationKey)
    }

    private func saveMetadata(_ metadata: BundleMetadata) -> Bool {
        guard let file = metadataFileURL() else {
            return false
        }
        var updatedMetadata = metadata
        updatedMetadata.isolationKey = isolationKey
        return metadataWriter(updatedMetadata, file)
    }

    private func loadLaunchReport() -> LaunchReport? {
        if let currentLaunchReport {
            return currentLaunchReport
        }
        guard let file = launchReportFileURL(),
              let report = LaunchReport.load(from: file) else {
            return nil
        }
        currentLaunchReport = report
        return report
    }

    private func saveLaunchReport(_ report: LaunchReport?) {
        currentLaunchReport = report
        guard let file = launchReportFileURL() else {
            return
        }

        guard let report else {
            if FileManager.default.fileExists(atPath: file.path) {
                try? FileManager.default.removeItem(at: file)
            }
            return
        }

        _ = report.save(to: file)
    }

    /// Loads the install identity, creating it once when its file is missing.
    @discardableResult
    private func loadOrCreateInstallIdentity() -> InstallIdentity {
        Self.installIdentityLock.lock()
        defer { Self.installIdentityLock.unlock() }

        let file = installIdentityFileURL()
        if let identity = Self.installIdentities[file.path] {
            return identity
        }
        if let identity = InstallIdentity.load(from: file) {
            Self.installIdentities[file.path] = identity
            return identity
        }

        let identity = InstallIdentity()
        // Keep the new id for this process even when it cannot be saved.
        Self.installIdentities[file.path] = identity
        _ = identity.save(to: file)
        return identity
    }

    private func resolveBuiltInBundleId() -> String? {
        let bundleId = builtInBundleIdProvider().trimmingCharacters(in: .whitespacesAndNewlines)
        return bundleId.isEmpty ? nil : bundleId
    }

    private func createPendingTransition(
        fromBundleId: String,
        toBundleId: String
    ) -> PendingBundleTransition {
        PendingBundleTransition(
            fromBundleId: fromBundleId,
            toBundleId: toBundleId,
            updateStrategy: updateStrategyProvider()
        )
    }

    private func launchReport(for status: LaunchReportStatus, transition: PendingBundleTransition?) -> LaunchReport {
        LaunchReport(
            status: status,
            fromBundleId: transition?.fromBundleId,
            toBundleId: transition?.toBundleId,
            updateStrategy: transition?.updateStrategy
        )
    }

    private func createInitialMetadata() -> BundleMetadata {
        return BundleMetadata(
            isolationKey: isolationKey,
            stableBundleId: nil,
            stagingBundleId: nil,
            verificationPending: false,
            pendingTransition: nil
        )
    }

    private func getCurrentVerifiedBundleId(_ metadata: BundleMetadata) -> String? {
        if let stagingBundleId = metadata.stagingBundleId, !metadata.verificationPending {
            return stagingBundleId
        }
        return metadata.stableBundleId ?? resolveBuiltInBundleId()
    }

    private func getActiveBundleId() -> String? {
        releaseStateLock.lock()
        defer { releaseStateLock.unlock() }
        return getActiveBundleIdLocked()
    }

    private func getActiveBundleIdLocked() -> String? {
        guard let metadata = loadMetadataOrNull() else { return nil }
        if let cachedBundleId = getCachedBundleId(),
           cachedBundleId == metadata.stagingBundleId || cachedBundleId == metadata.stableBundleId {
            return cachedBundleId
        }

        if let stagingBundleId = metadata.stagingBundleId,
           metadata.verificationPending == false {
            return stagingBundleId
        }

        if let stableBundleId = metadata.stableBundleId {
            return stableBundleId
        }

        return nil
    }

    private func withActiveBundleMetadataLock<T>(_ body: () -> T) -> T {
        activeBundleMetadataLock.lock()
        defer { activeBundleMetadataLock.unlock() }
        return body()
    }

    private func clearActiveBundleMetadataSnapshot() {
        withActiveBundleMetadataLock {
            activeBundleMetadataSnapshot = nil
        }
    }

    private func getActiveBundleMetadataSnapshot() -> ActiveBundleMetadataSnapshot? {
        releaseStateLock.lock()
        defer { releaseStateLock.unlock() }

        guard let activeBundleId = getActiveBundleIdLocked(),
              case .success(let storeDir) = bundleStoreDir() else {
            clearActiveBundleMetadataSnapshot()
            return nil
        }

        if let snapshot = withActiveBundleMetadataLock({
            activeBundleMetadataSnapshot?.activeBundleId == activeBundleId
                ? activeBundleMetadataSnapshot
                : nil
        }) {
            return snapshot
        }

        let bundleDir = (storeDir as NSString).appendingPathComponent(activeBundleId)
        guard fileSystem.fileExists(atPath: bundleDir) else {
            clearActiveBundleMetadataSnapshot()
            return nil
        }

        let snapshot = resolveActiveBundleMetadataSnapshot(
            activeBundleId: activeBundleId,
            bundleDirectory: bundleDir
        )
        return withActiveBundleMetadataLock {
            activeBundleMetadataSnapshot = snapshot
            return snapshot
        }
    }

    private func resolveActiveBundleMetadataSnapshot(
        activeBundleId: String,
        bundleDirectory: String
    ) -> ActiveBundleMetadataSnapshot {
        let manifest = readManifest(in: bundleDirectory) ?? [:]
        let manifestBundleId =
            (manifest["bundleId"] as? String)?
            .trimmingCharacters(in: .whitespacesAndNewlines)
        let resolvedBundleId = manifestBundleId?.isEmpty == false ? manifestBundleId : nil

        return ActiveBundleMetadataSnapshot(
            activeBundleId: activeBundleId,
            bundleId: resolvedBundleId,
            manifest: manifest
        )
    }

    private func getBundleMetadataSnapshot(bundleId: String?) -> ActiveBundleMetadataSnapshot? {
        guard let activeBundleId = bundleId?.trimmingCharacters(in: .whitespacesAndNewlines),
              !activeBundleId.isEmpty,
              case .success(let storeDir) = bundleStoreDir() else {
            return nil
        }

        let bundleDir = (storeDir as NSString).appendingPathComponent(activeBundleId)
        guard fileSystem.fileExists(atPath: bundleDir) else {
            return nil
        }

        return resolveActiveBundleMetadataSnapshot(
            activeBundleId: activeBundleId,
            bundleDirectory: bundleDir
        )
    }

    private func readManifest(in bundleDirectory: String) -> [String: Any]? {
        let manifestPath = (bundleDirectory as NSString).appendingPathComponent("manifest.json")
        guard fileSystem.fileExists(atPath: manifestPath) else {
            return nil
        }

        do {
            let manifestData = try Data(contentsOf: URL(fileURLWithPath: manifestPath))
            return try JSONSerialization.jsonObject(with: manifestData) as? [String: Any]
        } catch {
            NSLog("[BundleStorage] Failed to read manifest at \(manifestPath): \(error.localizedDescription)")
            return nil
        }
    }

    private func parseBundleManifest(from manifest: [String: Any]) -> ParsedBundleManifest? {
        guard let manifestBundleId = (manifest["bundleId"] as? String)?
            .trimmingCharacters(in: .whitespacesAndNewlines),
            !manifestBundleId.isEmpty,
            let rawAssets = manifest["assets"] as? [String: Any]
        else {
            return nil
        }

        var assets: [String: ParsedManifestAsset] = [:]
        for (assetPath, assetValue) in rawAssets {
            guard FileUtilities.normalizedRelativePath(from: assetPath) == assetPath else {
                return nil
            }
            guard let asset = assetValue as? [String: Any],
                  let fileHash = asset["fileHash"] as? String,
                  !fileHash.isEmpty
            else {
                return nil
            }
            let signature = (asset["signature"] as? String)?
                .trimmingCharacters(in: .whitespacesAndNewlines)
            assets[assetPath] = ParsedManifestAsset(
                fileHash: fileHash,
                signature: signature?.isEmpty == false ? signature : nil,
                byteSize: Self.parseSafeByteSize(asset["byteSize"]),
                downloadByteSize: Self.parseSafeByteSize(asset["downloadByteSize"])
            )
        }

        let archive: ParsedArchive?
        if let payload = manifest["archive"] as? [String: Any],
           let downloadFileHash = payload["downloadFileHash"] as? String,
           Self.isPlainSHA256(downloadFileHash),
           let downloadByteSize = Self.parseSafeByteSize(payload["downloadByteSize"]),
           downloadByteSize > 0,
           let tarByteSize = Self.parseSafeByteSize(payload["tarByteSize"]),
           tarByteSize >= 1024 {
            archive = ParsedArchive(
                downloadFileHash: downloadFileHash,
                downloadByteSize: downloadByteSize,
                tarByteSize: tarByteSize
            )
        } else {
            archive = nil
        }

        let entryFile: String?
        if let value = manifest["entryFile"] {
            guard let declared = value as? String, assets[declared] != nil, artifactEntry.matches(declared) else { return nil }
            entryFile = declared
        } else {
            // Legacy: manifests written before the adapter declared the executable.
            let candidates = assets.keys.filter(artifactEntry.matches)
            entryFile = candidates.count == 1 ? candidates.first : nil
        }
        return ParsedBundleManifest(
            bundleId: manifestBundleId,
            assets: assets,
            entryFile: entryFile,
            archive: archive
        )
    }

    private static func parseSafeByteSize(_ value: Any?) -> Int64? {
        guard let number = value as? NSNumber,
              String(cString: number.objCType) != "c" else {
            return nil
        }
        let doubleValue = number.doubleValue
        guard doubleValue.isFinite,
              doubleValue >= 0,
              doubleValue <= Double(maximumSafeByteSize),
              doubleValue.rounded(.towardZero) == doubleValue else {
            return nil
        }
        return Int64(doubleValue)
    }

    private static func isPlainSHA256(_ value: String) -> Bool {
        value.count == 64 && value.allSatisfy {
            ("0"..."9").contains($0) || ("a"..."f").contains($0)
        }
    }

    private func copyVerifiedManifest(from source: String, to destination: String) throws {
        let manifestDirectory = (destination as NSString).deletingLastPathComponent
        guard fileSystem.createDirectory(atPath: manifestDirectory) else {
            throw BundleStorageError.directoryCreationFailed
        }
        if fileSystem.fileExists(atPath: destination) {
            try fileSystem.removeItem(atPath: destination)
        }
        do {
            try fileSystem.copyItem(atPath: source, toPath: destination)
        } catch {
            throw BundleStorageError.moveOperationFailed(error)
        }
    }

    private func shouldUseArchive(
        archive: ParsedArchive?,
        archiveUrl: URL?,
        downloads: [String: ChangedAssetDescriptor],
        assets: [String: ParsedManifestAsset],
        currentBundleId: String?,
        builtInPatchBases: [String: String]
    ) -> Bool {
        guard downloads.count >= 2,
              archive != nil,
              archiveUrl != nil,
              assets.values.allSatisfy({ $0.byteSize != nil }) else {
            return false
        }

        var individualLowerBound: Int64 = 0
        var hasOfferedPatch = false
        for (path, descriptor) in downloads {
            guard let originalByteSize = assets[path]?.downloadByteSize else {
                return false
            }
            let plannedByteSize: Int64
            // Only a patch this device applies saves bytes.
            if let patch = descriptor.patch,
               currentBundleId == nil
                ? builtInPatchBases[path] != nil
                : isPatchForRunningBundle(patch, currentBundleId: currentBundleId) {
                hasOfferedPatch = true
                guard let patchByteSize = patch.byteSize,
                      patchByteSize >= 0,
                      patchByteSize <= Self.maximumSafeByteSize else {
                    return false
                }
                plannedByteSize = min(originalByteSize, patchByteSize)
            } else {
                plannedByteSize = originalByteSize
            }
            let (sum, overflowed) = individualLowerBound.addingReportingOverflow(plannedByteSize)
            guard !overflowed,
                  sum <= Self.maximumSafeByteSize else { return false }
            individualLowerBound = sum
        }

        guard let archive else { return false }
        var logicalByteSize: Int64 = 0
        for asset in assets.values {
            guard let byteSize = asset.byteSize else { return false }
            let (sum, overflowed) = logicalByteSize.addingReportingOverflow(byteSize)
            guard !overflowed,
                  sum <= Self.maximumSafeByteSize else { return false }
            logicalByteSize = sum
        }
        let (tarOverhead, overheadUnderflowed) = archive.tarByteSize
            .subtractingReportingOverflow(logicalByteSize)
        guard !overheadUnderflowed,
              tarOverhead >= 0 else { return false }

        // Many small files cost more in requests than in bytes.
        let requestOverhead = Int64(max(0, downloads.count - Self.parallelFileDownloads))
            * Self.requestOverheadByteSize
        let (individualCost, costOverflowed) = individualLowerBound
            .addingReportingOverflow(requestOverhead)
        guard !costOverflowed,
              individualCost <= Self.maximumSafeByteSize else { return false }

        if archive.downloadByteSize <= individualCost {
            return true
        }

        guard downloads.count == assets.count,
              !hasOfferedPatch else {
            return false
        }
        let (archiveBound, boundOverflowed) = individualCost
            .addingReportingOverflow(tarOverhead)
        guard !boundOverflowed,
              archiveBound <= Self.maximumSafeByteSize else { return false }
        return archive.downloadByteSize <= archiveBound
    }

    /**
     * Checks if isolationKey has changed and cleans up old bundles if needed.
     * This handles migration when isolationKey format changes.
     */
    private func checkAndCleanupIfIsolationKeyChanged() {
        guard let metadataURL = metadataFileURL() else {
            return
        }

        let metadataPath = metadataURL.path

        guard fileSystem.fileExists(atPath: metadataPath) else {
            // First launch - no cleanup needed
            return
        }

        do {
            let jsonString = try String(contentsOf: metadataURL, encoding: .utf8)
            if let jsonData = jsonString.data(using: .utf8),
               let json = try JSONSerialization.jsonObject(with: jsonData) as? [String: Any],
               let storedKey = json[BundleMetadata.CodingKeys.isolationKey.rawValue] as? String {

                if storedKey != isolationKey {
                    NSLog("[BundleStorage] isolationKey changed: \(storedKey) -> \(isolationKey)")
                    NSLog("[BundleStorage] Cleaning up old bundles for migration")
                    cleanupAllBundlesForMigration()
                }
            }
        } catch {
            NSLog("[BundleStorage] Error checking isolationKey: \(error.localizedDescription)")
        }
    }

    /// A build never runs a stored bundle older than the one it embeds. The
    /// appVersion strategy's isolation key has no build in it, so a build
    /// installed over another of the same app version finds the other's
    /// bundles. One deployed before this build was made would run JavaScript
    /// older than the binary's own, and the Release selector, which treats a
    /// bundle at or below the built-in one as the built-in bundle, would never
    /// move the app off it. Bundle IDs order by time only as UUIDv7, so any
    /// other ID is left alone, as under a Debug build's nil built-in ID.
    ///
    /// Only the older slots go: a staged bundle newer than the built-in one
    /// stays, with its verification state, over a stable slot that is dropped.
    /// The catalog high-water marks stay too, since the scope is the same.
    private func discardBundlesOlderThanBuiltIn() {
        guard let builtInBundleId = resolveBuiltInBundleId(),
              isUUIDv7(builtInBundleId),
              let metadata = loadMetadataOrNull() else {
            return
        }
        func isOlder(_ bundleId: String?) -> Bool {
            guard let bundleId else { return false }
            return isUUIDv7(bundleId) && bundleId.jsLess(builtInBundleId)
        }
        let stagingIsOlder = isOlder(metadata.stagingBundleId)
        let stableIsOlder = isOlder(metadata.stableBundleId)
        guard stagingIsOlder || stableIsOlder else {
            return
        }

        var updated: BundleMetadata
        if stagingIsOlder || metadata.stagingBundleId == nil {
            // The bundle that would launch is older: start from the built-in one.
            updated = createInitialMetadata()
            updated.highestSeenCatalogs = metadata.highestSeenCatalogs
        } else {
            updated = metadata
            updated.stableBundleId = nil
            updated.stableSelection = nil
            // The staged bundle now follows the built-in one, which is what a
            // rollback returns to and what its reports name.
            if let transition = metadata.pendingTransition,
               transition.fromBundleId == metadata.stableBundleId {
                updated.pendingTransition = PendingBundleTransition(
                    fromBundleId: builtInBundleId,
                    toBundleId: transition.toBundleId,
                    updateStrategy: transition.updateStrategy
                )
            }
            if let transition = metadata.pendingSelectionTransition,
               transition.fromBundleId == metadata.stableBundleId {
                updated.pendingSelectionTransition = PendingSelectionTransition(
                    fromReleaseId: nil,
                    fromBundleId: builtInBundleId,
                    toReleaseId: transition.toReleaseId,
                    toBundleId: transition.toBundleId
                )
            }
            updated.updatedAt = Date().timeIntervalSince1970 * 1000
        }
        let discarded = [metadata.stagingBundleId, metadata.stableBundleId]
            .compactMap { $0 }
            .filter { $0 != updated.stagingBundleId && isUUIDv7($0) }
        NSLog("[BundleStorage] Discarding stored bundles older than the built-in bundle \(builtInBundleId): \(discarded)")

        // Saved before anything is deleted, as in cleanupAllBundlesForMigration.
        guard saveMetadata(updated), case .success(let storeDir) = bundleStoreDir() else {
            NSLog("[BundleStorage] Failed to save metadata; keeping bundles until the next start")
            return
        }
        for bundleId in discarded {
            let directory = (storeDir as NSString).appendingPathComponent(bundleId)
            // An interrupted install's backup would bring the directory back.
            for path in [directory, directory + ".install-backup"] where fileSystem.fileExists(atPath: path) {
                do {
                    try fileSystem.removeItem(atPath: path)
                } catch {
                    NSLog("[BundleStorage] Failed to remove bundle \(bundleId): \(error.localizedDescription)")
                }
            }
        }
    }

    /**
     * Removes all bundle directories during migration, and the metadata naming them.
     * Called when isolationKey changes, such as when another build is installed.
     */
    private func cleanupAllBundlesForMigration() {
        guard case .success(let storeDir) = bundleStoreDir() else {
            return
        }

        // Replaced atomically before anything is deleted: a crash after this write
        // leaves only files nothing names, and a failed write changes nothing, so
        // the next start repeats this. Left in place, the old metadata comes back
        // to life when its build is installed again.
        guard saveMetadata(createInitialMetadata()) else {
            NSLog("[BundleStorage] Failed to clear metadata; keeping bundles until the next start")
            return
        }

        do {
            let contents = try fileSystem.contentsOfDirectory(atPath: storeDir)
            var cleanedCount = 0

            for item in contents {
                let fullPath = (storeDir as NSString).appendingPathComponent(item)

                if protectedBundleStoreEntries.contains(item) {
                    continue
                }

                if fileSystem.fileExists(atPath: fullPath) {
                    try fileSystem.removeItem(atPath: fullPath)
                    cleanedCount += 1
                    NSLog("[BundleStorage] Migration: removed old bundle \(item)")
                }
            }

            NSLog("[BundleStorage] Migration cleanup complete: removed \(cleanedCount) bundles")
        } catch {
            NSLog("[BundleStorage] Error during migration cleanup: \(error.localizedDescription)")
        }
    }

    // MARK: - Crashed History Operations

    private func loadCrashedHistory() -> CrashedHistory {
        guard let file = crashedHistoryFileURL() else {
            return CrashedHistory()
        }
        return CrashedHistory.load(from: file)
    }

    private func saveCrashedHistory(_ history: CrashedHistory) -> Bool {
        guard let file = crashedHistoryFileURL() else {
            return false
        }
        return history.save(to: file)
    }

    // MARK: - State Machine Methods

    private func isVerificationPending(_ metadata: BundleMetadata) -> Bool {
        return metadata.verificationPending && metadata.stagingBundleId != nil
    }

    private func prepareMetadataForNewStagingBundle(
        _ metadata: BundleMetadata,
        bundleId: String,
        incomingSelection: PersistedSelection?
    ) -> BundleMetadata? {
        let currentVerifiedBundleId = getCurrentVerifiedBundleId(metadata).flatMap { $0 == bundleId ? nil : $0 }
        if let incomingSelection, !isSelectionCurrent(incomingSelection) {
            return nil
        }
        let currentVerifiedSelection: PersistedSelection? = {
            if metadata.stagingBundleId != nil, !metadata.verificationPending {
                return metadata.stagingSelection
            }
            return metadata.stableSelection
        }()?.bundleId == bundleId ? nil : ({
            if metadata.stagingBundleId != nil, !metadata.verificationPending {
                return metadata.stagingSelection
            }
            return metadata.stableSelection
        }())
        let stagingSelection = incomingSelection ?? PersistedSelection.bareBundle(bundleId)
        let fromSelection = currentVerifiedSelection
            ?? PersistedSelection.bareBundle(resolveBuiltInBundleId() ?? bundleId)
        let pendingTransition = currentVerifiedBundleId.map {
            createPendingTransition(fromBundleId: $0, toBundleId: bundleId)
        }
        return BundleMetadata(
            isolationKey: isolationKey,
            stableBundleId: currentVerifiedBundleId,
            stagingBundleId: bundleId,
            stableSelection: currentVerifiedSelection,
            stagingSelection: stagingSelection,
            verificationPending: true,
            pendingTransition: pendingTransition,
            pendingSelectionTransition: PendingSelectionTransition(
                fromReleaseId: fromSelection.releaseId,
                fromBundleId: fromSelection.bundleId,
                toReleaseId: stagingSelection.releaseId,
                toBundleId: stagingSelection.bundleId
            ),
            highestSeenCatalogs: metadata.highestSeenCatalogs,
            currentSelectionContexts: contextsAfterCommitting(metadata.currentSelectionContexts, incomingSelection),
            updatedAt: Date().timeIntervalSince1970 * 1000
        )
    }

    /// Rolls back the pending staging bundle. `unfinishedLaunch` means its launch
    /// ended before first content without a crash marker.
    @discardableResult
    private func rollbackPendingBundle(_ stagingId: String, unfinishedLaunch: Bool = false) -> Bool {
        releaseStateLock.lock()
        defer { releaseStateLock.unlock() }
        guard var metadata = loadMetadataOrNull(), metadata.stagingBundleId == stagingId else {
            return false
        }

        let pendingTransition = metadata.pendingTransition
        let pendingSelectionTransition = metadata.pendingSelectionTransition
        let stableSelection = metadata.stableSelection

        recordFailedLaunch(stagingId, unfinishedLaunch: unfinishedLaunch)

        let fallbackBundleId = metadata.stableBundleId.flatMap { candidate in
            if case .success(let storeDir) = bundleStoreDir() {
                let stableBundleDir = (storeDir as NSString).appendingPathComponent(candidate)
                if case .success(let bundlePath) = findBundleFile(
                    in: stableBundleDir,
                    expectedBundleId: candidate
                ), bundlePath != nil {
                    return candidate
                }
            }
            return nil
        }

        let fallbackSelection: PersistedSelection? =
            fallbackBundleId != nil || stableSelection?.kind == "BUILTIN" ? stableSelection : nil

        metadata = BundleMetadata(
            isolationKey: isolationKey,
            stableBundleId: nil,
            stagingBundleId: fallbackBundleId,
            stableSelection: nil,
            stagingSelection: fallbackSelection,
            verificationPending: false,
            pendingTransition: nil,
            pendingSelectionTransition: nil,
            highestSeenCatalogs: metadata.highestSeenCatalogs,
            currentSelectionContexts: metadata.currentSelectionContexts,
            updatedAt: Date().timeIntervalSince1970 * 1000
        )

        guard saveMetadata(metadata) else {
            return false
        }

        if let fallbackBundleId,
           case .success(let storeDir) = bundleStoreDir() {
            let fallbackBundleDir = (storeDir as NSString).appendingPathComponent(fallbackBundleId)
            if case .success(let bundlePath) = findBundleFile(
                in: fallbackBundleDir,
                expectedBundleId: fallbackBundleId
            ), let bundlePath {
                let _ = setBundleURL(localPath: bundlePath)
            }
        } else {
            let _ = setBundleURL(localPath: nil)
        }

        if case .success(let storeDir) = bundleStoreDir() {
            let stagingDir = (storeDir as NSString).appendingPathComponent(stagingId)
            try? fileSystem.removeItem(atPath: stagingDir)
        }

        saveLaunchReport(
            LaunchReport(
                status: .recovered,
                fromReleaseId: pendingSelectionTransition?.toReleaseId,
                fromBundleId: stagingId,
                toReleaseId: stableSelection?.releaseId,
                toBundleId: fallbackBundleId
                    ?? pendingTransition?.fromBundleId
                    ?? resolveBuiltInBundleId(),
                updateStrategy: pendingTransition?.updateStrategy ?? updateStrategyProvider()
            )
        )
        return true
    }

    private func applyPendingRecoveryIfNeeded(_ pendingRecovery: PendingCrashRecovery?) {
        releaseStateLock.lock()
        defer { releaseStateLock.unlock() }
        guard let metadata = loadMetadataOrNull(),
              let stagingBundleId = metadata.stagingBundleId,
              pendingRecovery?.shouldRollback == true,
              pendingRecovery?.launchedBundleId == stagingBundleId,
              isVerificationPending(metadata) else {
            return
        }

        _ = rollbackPendingBundle(stagingBundleId)
    }

    private func releaseScopeStateKey(catalogId: String, scopeKey: String) -> String {
        "\(catalogId)|\(scopeKey)"
    }

    /// The selection contexts that stay current once `selection` commits: only
    /// its own scope's, or none for a staging without a Release selection. A
    /// check made before this commit, of another scope such as another channel,
    /// no longer stages over it.
    private func contextsAfterCommitting(
        _ contexts: [String: String],
        _ selection: PersistedSelection?
    ) -> [String: String] {
        guard let catalogId = selection?.catalogId, let scopeKey = selection?.scopeKey else {
            return [:]
        }
        let stateKey = releaseScopeStateKey(catalogId: catalogId, scopeKey: scopeKey)
        return contexts.filter { $0.key == stateKey }
    }

    private func selectionContextValue(channel: String, selectionContextHash: String) -> String {
        "\(channel)\n\(selectionContextHash)"
    }

    func acceptReleaseCatalog(
        catalogId: String,
        scopeKey: String,
        generation: Int64,
        catalogHash: String,
        channel: String,
        selectionContextHash: String
    ) -> Bool {
        releaseStateLock.lock()
        defer { releaseStateLock.unlock() }
        let stored = loadMetadataOrNull()
        var metadata = stored ?? createInitialMetadata()
        let stateKey = releaseScopeStateKey(catalogId: catalogId, scopeKey: scopeKey)
        if let highestSeen = metadata.highestSeenCatalogs[stateKey] {
            if generation < highestSeen.generation { return false }
            if generation == highestSeen.generation, catalogHash != highestSeen.catalogHash {
                return false
            }
        }
        let highWater = CatalogHighWater(generation: generation, catalogHash: catalogHash)
        let context = selectionContextValue(channel: channel, selectionContextHash: selectionContextHash)
        // The same catalog in the same context, as every launch's check sees
        // until a deploy: the stored metadata already says so.
        if stored != nil,
           metadata.highestSeenCatalogs[stateKey] == highWater,
           metadata.currentSelectionContexts[stateKey] == context {
            return true
        }
        metadata.highestSeenCatalogs[stateKey] = highWater
        metadata.currentSelectionContexts[stateKey] = context
        metadata.updatedAt = Date().timeIntervalSince1970 * 1000
        return saveMetadata(metadata)
    }

    private func activeSelection(_ metadata: BundleMetadata) -> PersistedSelection? {
        metadata.stagingSelection
            ?? metadata.stagingBundleId.map(PersistedSelection.bareBundle)
            ?? metadata.stableSelection
            ?? metadata.stableBundleId.map(PersistedSelection.bareBundle)
    }

    func getActiveUpdateState() -> [String: Any] {
        releaseStateLock.lock()
        defer { releaseStateLock.unlock() }
        // The running bundle's receipt once a launch is prepared; before it,
        // the reader looks among the next launch's.
        let running: [String: Any] =
            hasRunningSelection ? ["runningSelection": runningSelection?.dictionary ?? NSNull()] : [:]
        guard let metadata = loadMetadataOrNull() else {
            return [
                "activeSelection": NSNull(),
                "stableSelection": NSNull(),
                "verificationPending": false,
                "highestSeenCatalogs": [:]
            ].merging(running) { current, _ in current }
        }
        let highWaters = metadata.highestSeenCatalogs.mapValues { highWater in
            [
                "generation": NSNumber(value: highWater.generation),
                "catalogHash": highWater.catalogHash
            ] as [String: Any]
        }
        return [
            "activeSelection": activeSelection(metadata)?.dictionary ?? NSNull(),
            "stableSelection": metadata.stableSelection?.dictionary ?? NSNull(),
            "verificationPending": metadata.verificationPending,
            "highestSeenCatalogs": highWaters
        ].merging(running) { current, _ in current }
    }

    func isReleaseSelectionCurrent(
        catalogId: String,
        scopeKey: String,
        generation: Int64,
        catalogHash: String,
        channel: String,
        selectionContextHash: String
    ) -> Bool {
        releaseStateLock.lock()
        defer { releaseStateLock.unlock() }
        guard let metadata = loadMetadataOrNull() else { return false }
        let stateKey = releaseScopeStateKey(catalogId: catalogId, scopeKey: scopeKey)
        return metadata.highestSeenCatalogs[stateKey] == CatalogHighWater(
            generation: generation,
            catalogHash: catalogHash
        ) && metadata.currentSelectionContexts[stateKey] == selectionContextValue(
            channel: channel,
            selectionContextHash: selectionContextHash
        )
    }

    func isSelectionCurrent(_ selection: PersistedSelection) -> Bool {
        guard let catalogId = selection.catalogId,
              let scopeKey = selection.scopeKey,
              let generation = selection.generation,
              let catalogHash = selection.catalogHash,
              let selectionContextHash = selection.selectionContextHash else {
            return false
        }
        return isReleaseSelectionCurrent(
            catalogId: catalogId,
            scopeKey: scopeKey,
            generation: generation,
            catalogHash: catalogHash,
            channel: selection.channel,
            selectionContextHash: selectionContextHash
        )
    }


    func commitReleaseSelection(_ selection: PersistedSelection) -> Bool {
        releaseStateLock.lock()
        defer { releaseStateLock.unlock() }
        guard isSelectionCurrent(selection) else { return false }
        var metadata = loadMetadataOrNull() ?? createInitialMetadata()
        if selection.kind == "BUNDLE" {
            if metadata.stagingSelection?.bundleId == selection.bundleId
                || metadata.stagingBundleId == selection.bundleId {
                metadata.stagingBundleId = selection.bundleId
                metadata.stagingSelection = selection
                // The launch of the staged bundle reports this Release as applied.
                if let transition = metadata.pendingSelectionTransition, transition.toBundleId == selection.bundleId {
                    metadata.pendingSelectionTransition = PendingSelectionTransition(
                        fromReleaseId: transition.fromReleaseId,
                        fromBundleId: transition.fromBundleId,
                        toReleaseId: selection.releaseId,
                        toBundleId: transition.toBundleId
                    )
                }
            } else if metadata.stableSelection?.bundleId == selection.bundleId
                || metadata.stableBundleId == selection.bundleId {
                metadata.stableBundleId = selection.bundleId
                metadata.stableSelection = selection
            } else {
                return false
            }
        } else {
            guard case .success = setBundleURL(localPath: nil) else { return false }
            metadata.stableBundleId = nil
            metadata.stableSelection = nil
            metadata.stagingBundleId = nil
            metadata.stagingSelection = selection
            metadata.verificationPending = false
            metadata.launchInProgress = false
            metadata.pendingTransition = nil
            metadata.pendingSelectionTransition = nil
        }
        metadata.updatedAt = Date().timeIntervalSince1970 * 1000
        metadata.currentSelectionContexts = contextsAfterCommitting(metadata.currentSelectionContexts, selection)
        guard saveMetadata(metadata) else { return false }
        // A metadata-only commit for the running bundle, such as its label
        // once its catalog has one, is the running receipt too.
        if selection.kind == "BUNDLE", selection.bundleId == runningBundleId {
            runningSelection = selection
        }
        do {
            try preferences.setItem(
                selection.channel,
                forKey: "HotUpdaterChannel"
            )
        } catch {
            return false
        }
        if selection.kind != "BUNDLE", case .success(let storeDir) = bundleStoreDir() {
            try? removeDownloadedBundles(in: storeDir)
        }
        return true
    }
    
    // MARK: - Directory Management
    
    /**
     * Ensures a directory exists at the specified path. Creates it if necessary.
     * Executes synchronously on the calling thread.
     * @param path The path where directory should exist
     * @return Result with the path or an error
     */
    private func ensureDirectoryExists(path: String) -> Result<String, Error> {
        if !self.fileSystem.fileExists(atPath: path) {
            if !self.fileSystem.createDirectory(atPath: path) {
                return .failure(BundleStorageError.directoryCreationFailed)
            }
        }
        return .success(path)
    }
    
    /**
     * Gets the path to the bundle store directory.
     * Executes synchronously on the calling thread.
     * @return Result with the directory path or error
     */
    func bundleStoreDir() -> Result<String, Error> {
        let path = instance.bundleStorePath(documentsPath: fileSystem.documentsPath())
        return ensureDirectoryExists(path: path)
    }
    
    /**
     * Gets the path to the temporary directory.
     * Executes synchronously on the calling thread.
     * @return Result with the directory path or error
     */
    func tempDir() -> Result<String, Error> {
        let path = instance.tempPath(documentsPath: fileSystem.documentsPath())
        return ensureDirectoryExists(path: path)
    }
    
    func createInstallDirectory() -> Result<InstallTemporaryDirectory, Error> {
        tempDir().flatMap { root in
            Result { try InstallTemporaryDirectory(root: root, fileSystem: fileSystem) }
        }
    }

    /**
     * Downloads `url`, trying again after a retryable failure (see
     * `DownloadError.isRetryable`) up to `DownloadError.maximumAttempts`
     * attempts in all, 1 and then 2 seconds apart, unless `retrying` is
     * false. The last attempt's result is returned, so a failure keeps what
     * classifies it. Blocks the calling thread.
     */
    private func downloadFileSynchronously(
        from url: URL,
        to destination: String,
        retrying: Bool = true,
        inProcessOnly: Bool = false,
        transfer: (path: String, method: InstallReports.Method)? = nil,
        progressHandler: @escaping (DownloadProgress) -> Void
    ) -> Result<URL, Error> {
        var attempt = 1
        while true {
            let index = transfer.flatMap { installs.beginTransfer(path: $0.path, method: $0.method) }
            let result = downloadFileOnce(
                from: url,
                to: destination,
                inProcessOnly: inProcessOnly,
                transferIndex: index
            ) { progress in
                if let index {
                    self.installs.received(index, bytes: progress.downloadedBytes, total: progress.totalBytes)
                }
                progressHandler(progress)
            }
            if let index {
                switch result {
                case .success(let file):
                    // Some adapters complete small downloads without a progress callback.
                    if let size = (try? fileSystem.attributesOfItem(atPath: file.path)[.size]) as? NSNumber {
                        installs.received(index, bytes: size.int64Value, total: size.int64Value)
                    }
                    installs.setOutcome(index, .downloaded)
                case .failure:
                    installs.setOutcome(index, .failed)
                }
            }
            guard case .failure(let error) = result,
                  retrying,
                  attempt < DownloadError.maximumAttempts,
                  DownloadError.isRetryable(error) else {
                return result
            }
            let delay = downloadRetryDelay * pow(2, Double(attempt - 1))
            NSLog("[BundleStorage] Download failed (attempt \(attempt)/\(DownloadError.maximumAttempts)): \(error.localizedDescription). Retrying in \(delay)s")
            if delay > 0 {
                Thread.sleep(forTimeInterval: delay)
            }
            attempt += 1
        }
    }

    private func downloadFileOnce(
        from url: URL,
        to destination: String,
        inProcessOnly: Bool = false,
        transferIndex: Int?,
        progressHandler: @escaping (DownloadProgress) -> Void
    ) -> Result<URL, Error> {
        let semaphore = DispatchSemaphore(value: 0)
        var finalResult: Result<URL, Error> = .failure(BundleStorageError.unknown(nil))

        runningUpdateLock.lock()
        let downloads = runningUpdateDownloads
        runningUpdateLock.unlock()
        if downloads?.isStopped == true {
            NSLog("[BundleStorage] Not downloading \(url.lastPathComponent): the update's background time ran out")
            return .failure(URLError(.cancelled))
        }

        let task = downloadService.downloadFile(
            from: url,
            to: destination,
            inProcessOnly: inProcessOnly,
            fileSizeHandler: nil,
            progressHandler: progressHandler
        ) { result in
            finalResult = result
            semaphore.signal()
        }
        // The background time ran out while this download started, after
        // the stop cancelled the ones running.
        if downloads?.isStopped == true {
            downloadService.cancelInProcessTransfers()
        }

        semaphore.wait()
        if let transferIndex {
            if let task {
                let expected = task.countOfBytesExpectedToReceive
                installs.received(transferIndex, bytes: task.countOfBytesReceived, total: expected >= 0 ? expected : nil)
            }
            if case .failure(let error) = finalResult,
               case DownloadError.incompleteDownload(let expected, let actual) = error {
                installs.received(transferIndex, bytes: actual, total: expected)
            }
        }
        return finalResult
    }

    private func setRunningUpdateDownloads(_ downloads: UpdateDownloads?) {
        runningUpdateLock.lock()
        runningUpdateDownloads = downloads
        runningUpdateLock.unlock()
    }
    
    // MARK: - Bundle File Operations
    
    /**
     * Finds the bundle file within a directory by checking direct paths.
     * Executes synchronously on the calling thread.
     * @param directoryPath Directory to search in
     * @return Result with path to bundle file or error
     */
    func findBundleFile(
        in directoryPath: String,
        expectedBundleId: String? = nil
    ) -> Result<String?, Error> {
        let directoryURL = URL(fileURLWithPath: directoryPath, isDirectory: true)
        return .success(completeEntryFile(in: directoryPath, expectedBundleId: expectedBundleId)
            .map { directoryURL.appendingPathComponent($0).path })
    }

    /// The manifest's entry file, relative to the directory, when every file
    /// the manifest names is there. Parses the manifest and checks each file.
    private func completeEntryFile(in directoryPath: String, expectedBundleId: String?) -> String? {
        let manifestPath = (directoryPath as NSString).appendingPathComponent("manifest.json")
        guard fileSystem.fileExists(atPath: manifestPath),
              let manifest = readManifest(in: directoryPath),
              let parsedManifest = parseBundleManifest(from: manifest),
              expectedBundleId == nil || parsedManifest.bundleId == expectedBundleId else {
            return nil
        }

        let directoryURL = URL(fileURLWithPath: directoryPath, isDirectory: true)
        for assetPath in parsedManifest.assets.keys {
            // The manifest holds only normalized relative paths
            // (parseBundleManifest), which stay inside the directory.
            let assetURL = directoryURL.appendingPathComponent(assetPath)
            guard fileSystem.isRegularFile(atPath: assetURL.path) else {
                return nil
            }
        }
        return parsedManifest.entryFile
    }

    // MARK: - Launch seal

    /// Names a bundle directory's entry file once every file its manifest
    /// names is there, so a launch selects the bundle with a few fixed reads
    /// instead of parsing the manifest and checking each file. The manifest's
    /// size and modification time tie the seal to the manifest it describes.
    static let launchSealFilename = ".launch-seal"

    /// The entry file a launch runs from this bundle directory: from its seal,
    /// or after a full check of a directory without a valid one, which then
    /// gets a seal. Nil when the directory is not a complete bundle.
    func launchEntryPath(in directory: String, bundleId: String) -> String? {
        let directoryURL = URL(fileURLWithPath: directory, isDirectory: true)
        if let entryFile = sealedEntryFile(in: directory, bundleId: bundleId) {
            return directoryURL.appendingPathComponent(entryFile).path
        }
        guard let entryFile = completeEntryFile(in: directory, expectedBundleId: bundleId) else { return nil }
        writeLaunchSeal(in: directory, bundleId: bundleId, entryFile: entryFile)
        return directoryURL.appendingPathComponent(entryFile).path
    }

    private func sealedEntryFile(in directory: String, bundleId: String) -> String? {
        #if os(tvOS)
        // tvOS keeps bundles in Caches, where the system can remove any file.
        return nil
        #else
        let seal = (directory as NSString).appendingPathComponent(Self.launchSealFilename)
        guard let text = try? String(contentsOfFile: seal, encoding: .utf8) else { return nil }
        let fields = text.components(separatedBy: "\n")
        guard fields.count >= 3,
              fields[0] == bundleId,
              FileUtilities.normalizedRelativePath(from: fields[1]) == fields[1],
              let stamp = manifestStamp(in: directory),
              fields[2] == stamp else { return nil }
        let entry = (directory as NSString).appendingPathComponent(fields[1])
        return fileSystem.isRegularFile(atPath: entry) ? fields[1] : nil
        #endif
    }

    private func manifestStamp(in directory: String) -> String? {
        let manifest = (directory as NSString).appendingPathComponent("manifest.json")
        guard let attributes = try? fileSystem.attributesOfItem(atPath: manifest),
              attributes[.type] as? FileAttributeType == .typeRegular,
              let size = attributes[.size] as? NSNumber,
              let modified = attributes[.modificationDate] as? Date else { return nil }
        return "\(size.int64Value):\(modified.timeIntervalSince1970)"
    }

    /// Best effort: a launch without a seal checks the directory in full.
    private func writeLaunchSeal(in directory: String, bundleId: String, entryFile: String) {
        #if !os(tvOS)
        guard let stamp = manifestStamp(in: directory) else { return }
        let seal = URL(fileURLWithPath: directory).appendingPathComponent(Self.launchSealFilename)
        try? Data("\(bundleId)\n\(entryFile)\n\(stamp)\n".utf8).write(to: seal, options: .atomic)
        #endif
    }
        
    /**
    * Cleans up old bundles, keeping only the requested bundle IDs.
    * Executes synchronously on the calling thread.
    * @param currentBundleId ID of the current active bundle (optional)
    * @param bundleId ID of the new bundle to keep (optional)
    * @return Result of operation
    */
    func cleanupOldBundles(currentBundleId: String?, bundleId: String?) -> Result<Void, Error> {
        cleanupOldBundles(bundleIdsToKeep: [currentBundleId, bundleId].compactMap { $0 })
    }

    private func cleanupOldBundles(bundleIdsToKeep: [String]) -> Result<Void, Error> {
        releaseStateLock.lock()
        defer { releaseStateLock.unlock() }
        return cleanupOldBundlesLocked(bundleIdsToKeep: bundleIdsToKeep)
    }

    private func cleanupOldBundlesLocked(bundleIdsToKeep: [String]) -> Result<Void, Error> {
        let storeDirResult = bundleStoreDir()

        guard case .success(let storeDir) = storeDirResult else {
            return .failure(storeDirResult.failureError ?? BundleStorageError.unknown(nil))
        }

        // List only directories that are not .tmp
        let contents: [String]
        do {
            contents = try self.fileSystem.contentsOfDirectory(atPath: storeDir)
        } catch let error {
            NSLog("[BundleStorage] Failed to list contents of bundle store directory: \(storeDir)")
            return .failure(BundleStorageError.unknown(error))
        }
        
        let bundles = contents.compactMap { item -> String? in
            let fullPath = (storeDir as NSString).appendingPathComponent(item)

            if protectedBundleStoreEntries.contains(item) || item.hasSuffix(".install-backup") {
                return nil
            }

            return (!item.hasSuffix(".tmp") && self.fileSystem.fileExists(atPath: fullPath)) ? fullPath : nil
        }
        // The bundle this process runs stays too: its JavaScript still loads
        // its files after a channel reset or built-in commit, until the next
        // launch removes it.
        var inUse = Set<String>()
        if let runningBundleId { inUse.insert(runningBundleId) }
        if let retained = retainedBundleId(in: storeDir) { inUse.insert(retained) }
        let bundleIdsToKeepSet = Set(bundleIdsToKeep).union(inUse)

        bundles.forEach { bundlePath in
            let bundleName = (bundlePath as NSString).lastPathComponent

            if !bundleIdsToKeepSet.contains(bundleName) {
                do {
                    try self.fileSystem.removeItem(atPath: bundlePath)
                    NSLog("[BundleStorage] Removing old bundle: \(bundleName)")
                } catch {
                    NSLog("[BundleStorage] Failed to remove old bundle at \(bundlePath): \(error)")
                }
            } else {
                NSLog("[BundleStorage] Keeping bundle: \(bundleName)")
            }
        }

        // Remove any leftover .tmp directories
        contents.forEach { item in
            if item.hasSuffix(".tmp") {
                let fullPath = (storeDir as NSString).appendingPathComponent(item)
                do {
                    try self.fileSystem.removeItem(atPath: fullPath)
                    NSLog("[BundleStorage] Removing stale tmp directory: \(item)")
                } catch {
                    NSLog("[BundleStorage] Failed to remove stale tmp directory \(fullPath): \(error)")
                }
            }
        }

        return .success(())
    }

    /// The queued cleanup for an install can run after another install has
    /// promoted its bundle. Keep the current selections as well as the
    /// original install's base and target.
    func cleanupAfterInstall(keeping bundleIds: [String]) -> Result<Void, Error> {
        releaseStateLock.lock()
        defer { releaseStateLock.unlock() }
        let metadata = loadMetadataOrNull()
        let selected = [metadata?.stagingBundleId, metadata?.stableBundleId].compactMap { $0 }
        return cleanupOldBundlesLocked(bundleIdsToKeep: bundleIds + selected)
    }

    private func scheduleCleanupOldBundles(bundleIdsToKeep: [String]) {
        let uniqueBundleIdsToKeep = Array(Set(bundleIdsToKeep.filter { !$0.isEmpty }))
        guard !uniqueBundleIdsToKeep.isEmpty else {
            return
        }

        self.fileOperationQueue.async(flags: .barrier) {
            let cleanupResult = self.cleanupAfterInstall(keeping: uniqueBundleIdsToKeep)
            if case .failure(let error) = cleanupResult {
                NSLog("[BundleStorage] Error during deferred cleanup: \(error)")
            }
        }
    }
    
    /**
     * Sets the current bundle URL in preferences.
     * Executes synchronously on the calling thread.
     * @param localPath Path to the bundle file (or nil to reset)
     * @return Result of operation
     */
    func setBundleURL(localPath: String?) -> Result<Void, Error> {
        do {
            NSLog("[BundleStorage] Setting bundle URL to: \(localPath ?? "nil")")
            try self.preferences.setItem(localPath, forKey: "HotUpdaterBundleURL")
            clearActiveBundleMetadataSnapshot()
            return .success(())
        } catch let error {
            return .failure(error)
        }
    }

    private func bundleId(for bundleURL: URL, storeDir: String) -> String? {
        let storeURL = URL(fileURLWithPath: storeDir, isDirectory: true).standardizedFileURL
        let bundleURL = bundleURL.standardizedFileURL
        let storePrefix = storeURL.path + "/"

        guard bundleURL.path.hasPrefix(storePrefix) else {
            return nil
        }

        return bundleURL.path
            .dropFirst(storePrefix.count)
            .split(separator: "/")
            .first
            .map(String.init)
    }

    private func getCachedBundleId() -> String? {
        guard let bundleURL = getCachedBundleURL(),
              case .success(let storeDir) = bundleStoreDir() else {
            return nil
        }

        return bundleId(for: bundleURL, storeDir: storeDir)
    }

    func resolveBundlePathAfterMove(
        _ bundlePath: String,
        from sourceDirectory: String,
        to destinationDirectory: String
    ) throws -> String {
        let sourceURL = URL(
            fileURLWithPath: sourceDirectory,
            isDirectory: true
        ).standardizedFileURL
        let bundleURL = URL(fileURLWithPath: bundlePath).standardizedFileURL
        let sourcePrefix = sourceURL.path + "/"

        guard bundleURL.path.hasPrefix(sourcePrefix) else {
            throw BundleStorageError.invalidBundle
        }

        let relativePath = String(bundleURL.path.dropFirst(sourcePrefix.count))
        guard FileUtilities.normalizedRelativePath(from: relativePath) == relativePath else {
            throw BundleStorageError.invalidBundle
        }

        return try FileUtilities.fileURL(
            for: relativePath,
            destinationRoot: destinationDirectory
        ).path
    }
    
    /**
     * Gets the URL to the cached bundle file if it exists.
     */
    func getCachedBundleURL() -> URL? {
        do {
            guard let savedURLString = try self.preferences.getItem(forKey: "HotUpdaterBundleURL") else {
                return nil
            }

            let savedURL = URL(string: savedURLString)
            let bundleURL = (
                (savedURL?.isFileURL == true ? savedURL : nil)
                    ?? URL(fileURLWithPath: savedURLString)
            ).standardizedFileURL
            guard self.fileSystem.fileExists(atPath: bundleURL.path),
                  case .success(let storeDir) = bundleStoreDir() else {
                return nil
            }

            let storeURL = URL(fileURLWithPath: storeDir, isDirectory: true).standardizedFileURL
            guard let bundleId = bundleId(for: bundleURL, storeDir: storeDir) else {
                return nil
            }

            let bundleDirectory = storeURL.appendingPathComponent(bundleId).path
            guard case .success(let resolvedBundlePath) = findBundleFile(
                in: bundleDirectory,
                expectedBundleId: bundleId
            ), let resolvedBundlePath else {
                return nil
            }
            return URL(fileURLWithPath: resolvedBundlePath)
        } catch {
            NSLog("[BundleStorage] Error getting cached bundle URL: \(error.localizedDescription)")
            return nil
        }
    }
    
    /**
     * Gets the URL to the fallback bundle included in the app.
     * @param bundle instance to lookup the JavaScript bundle resource.
     * @return URL to the fallback bundle or nil if not found
     */
    func getFallbackBundleURL(bundle: Bundle) -> URL? {
        return embeddedURL(bundle)
    }

    private func selectLaunchLocked(bundle: Bundle) -> LaunchSelection {
        guard let metadata = loadMetadataOrNull() else {
            return LaunchSelection(
                bundleURL: getFallbackBundleURL(bundle: bundle),
                launchedBundleId: nil,
                shouldRollbackOnCrash: false
            )
        }

        if let stagingId = metadata.stagingBundleId,
           case .success(let storeDir) = bundleStoreDir() {
            let stagingBundleDir = (storeDir as NSString).appendingPathComponent(stagingId)
            if let bundlePath = launchEntryPath(in: stagingBundleDir, bundleId: stagingId) {
                return LaunchSelection(
                    bundleURL: URL(fileURLWithPath: bundlePath),
                    launchedBundleId: stagingId,
                    shouldRollbackOnCrash: metadata.verificationPending
                )
            }

            if metadata.verificationPending, rollbackPendingBundle(stagingId) {
                return selectLaunchLocked(bundle: bundle)
            }
        }

        if let stableId = metadata.stableBundleId,
           case .success(let storeDir) = bundleStoreDir() {
            let stableBundleDir = (storeDir as NSString).appendingPathComponent(stableId)
            if let bundlePath = launchEntryPath(in: stableBundleDir, bundleId: stableId) {
                return LaunchSelection(
                    bundleURL: URL(fileURLWithPath: bundlePath),
                    launchedBundleId: stableId,
                    shouldRollbackOnCrash: false
                )
            }
        }

        return LaunchSelection(
            bundleURL: getFallbackBundleURL(bundle: bundle),
            launchedBundleId: nil,
            shouldRollbackOnCrash: false
        )
    }

    func peekLaunchBundleId() -> String? {
        releaseStateLock.lock()
        defer { releaseStateLock.unlock() }
        // Reads the store without bundleStoreDir(), which creates it.
        let storeDir = instance.bundleStorePath(documentsPath: fileSystem.documentsPath())
        let metadataFile = URL(fileURLWithPath: storeDir).appendingPathComponent(BundleMetadata.metadataFilename)
        guard let metadata = BundleMetadata.load(from: metadataFile, expectedIsolationKey: isolationKey) else {
            return nil
        }
        func hasBundleFile(_ bundleId: String) -> Bool {
            let directory = (storeDir as NSString).appendingPathComponent(bundleId)
            return launchEntryPath(in: directory, bundleId: bundleId) != nil
        }
        if let stagingBundleId = metadata.stagingBundleId, hasBundleFile(stagingBundleId) {
            return stagingBundleId
        }
        if let stableBundleId = metadata.stableBundleId, hasBundleFile(stableBundleId) {
            return stableBundleId
        }
        return nil
    }

    func settlePreviousLaunch(pendingRecovery: () -> PendingCrashRecovery?) {
        settleLock.lock()
        defer { settleLock.unlock() }
        settlePreviousLaunchLocked(pendingRecovery: pendingRecovery)
    }

    private func settlePreviousLaunchLocked(pendingRecovery: () -> PendingCrashRecovery?) {
        guard !hasSettledPreviousLaunch else { return }
        hasSettledPreviousLaunch = true
        // Cleared before the rollbacks below, so the launch reports their RECOVERED.
        // Under releaseStateLock, like every launch report access.
        releaseStateLock.lock()
        saveLaunchReport(nil)
        releaseStateLock.unlock()
        applyPendingRecoveryIfNeeded(pendingRecovery())
        releaseStateLock.lock()
        defer { releaseStateLock.unlock() }
        // Only a new storage instance consumes an unfinished launch. Repeated bundle
        // lookups or bridge reloads in this process must not reject its own launch.
        if let metadata = loadMetadataOrNull(),
           metadata.verificationPending,
           metadata.launchInProgress,
           let stagingBundleId = metadata.stagingBundleId {
            rollbackPendingBundle(stagingBundleId, unfinishedLaunch: true)
        }
        // A pending bundle whose file is gone rolls back, as selectLaunch does.
        if let metadata = loadMetadataOrNull(),
           metadata.verificationPending,
           let stagingBundleId = metadata.stagingBundleId,
           !hasBundleFiles(stagingBundleId) {
            rollbackPendingBundle(stagingBundleId)
        }
        forgetVerifiedBundlesWithoutFiles()
    }

    private func hasBundleFiles(_ bundleId: String) -> Bool {
        guard case .success(let storeDir) = bundleStoreDir() else { return false }
        let directory = (storeDir as NSString).appendingPathComponent(bundleId)
        return launchEntryPath(in: directory, bundleId: bundleId) != nil
    }

    /// Drops a verified bundle whose files are gone. The launch already skips it,
    /// so the state then says what runs, and a check installs the Release instead
    /// of adopting files that do not exist. It did not fail, so unlike a pending
    /// bundle's rollback this adds nothing to crash history. A released version's
    /// isolation key cleanup left such metadata for a later build of the same key.
    private func forgetVerifiedBundlesWithoutFiles() {
        guard var metadata = loadMetadataOrNull() else { return }
        func isGone(_ bundleId: String?, _ selection: PersistedSelection?) -> Bool {
            // A rollback can leave a selection without its id. A BUILTIN selection
            // and the built-in bundle as the stable one have no files by design.
            let named = bundleId ?? (selection?.kind == "BUNDLE" ? selection?.bundleId : nil)
            guard let named, named != resolveBuiltInBundleId() else { return false }
            return !hasBundleFiles(named)
        }
        let stagingIsGone = !metadata.verificationPending
            && isGone(metadata.stagingBundleId, metadata.stagingSelection)
        let stableIsGone = isGone(metadata.stableBundleId, metadata.stableSelection)
        guard stagingIsGone || stableIsGone else { return }
        if stagingIsGone {
            metadata.stagingBundleId = nil
            metadata.stagingSelection = nil
        }
        if stableIsGone {
            metadata.stableBundleId = nil
            metadata.stableSelection = nil
        }
        metadata.updatedAt = Date().timeIntervalSince1970 * 1000
        _ = saveMetadata(metadata)
    }

    func prepareLaunch(bundle: Bundle, pendingRecovery: PendingCrashRecovery?) -> LaunchSelection {
        prepareLaunch(bundle: bundle, pendingRecovery: pendingRecovery, embedded: embeddedURL(bundle))
    }

    func prepareLaunch(bundle: Bundle, pendingRecovery: PendingCrashRecovery?, embedded: URL?) -> LaunchSelection {
        builtInAssetResolver.use(bundle: bundle, embedded: embedded)
        loadOrCreateInstallIdentity()
        settleLock.lock()
        if hasPreparedLaunch {
            // A later launch in this process, after a reset or a reload.
            releaseStateLock.lock()
            saveLaunchReport(nil)
            releaseStateLock.unlock()
            applyPendingRecoveryIfNeeded(pendingRecovery)
        } else {
            let settledNow = !hasSettledPreviousLaunch
            settlePreviousLaunchLocked { pendingRecovery }
            if !settledNow, pendingRecovery != nil {
                applyPendingRecoveryIfNeeded(pendingRecovery)
            }
            hasPreparedLaunch = true
        }
        settleLock.unlock()
        // Select and retain the file in one critical section. An install
        // cleanup or built-in commit can run before the runtime opens it.
        releaseStateLock.lock()
        defer { releaseStateLock.unlock() }
        let selection = selectLaunchLocked(bundle: bundle)
        pendingLaunchBundleId = selection.shouldRollbackOnCrash ? selection.launchedBundleId : nil
        removeRetainedBundle(launching: selection.launchedBundleId)
        runningBundleId = selection.launchedBundleId
        hasRunningSelection = true
        let metadata = loadMetadataOrNull()
        runningSelection = [metadata?.stagingSelection, metadata?.stableSelection]
            .compactMap { $0 }
            .first { $0.kind == "BUNDLE" && $0.bundleId == selection.launchedBundleId }
        return selection
    }

    /// Forces recovery to the embedded bundle when a host cannot boot the
    /// selected OTA bundle (for example, a second-hop fallback or a corrupted
    /// previously verified bundle). Records the failed bundle in crash history,
    /// clears staged/stable OTA pointers, preserves/records a RECOVERED launch
    /// report pointing to the built-in bundle, and aligns running state with
    /// the embedded bundle.
    func recoverToEmbedded(failedBundleId: String?) -> LaunchSelection {
        releaseStateLock.lock()
        defer { releaseStateLock.unlock() }
        let metadata = loadMetadataOrNull()
        let previousReport = loadLaunchReport()
        let crashedId = failedBundleId ?? runningBundleId ?? metadata?.stagingBundleId
        let crashedReleaseId: String? = {
            guard let crashedId else { return previousReport?.fromReleaseId }
            if metadata?.stagingBundleId == crashedId,
               let transitionRelease = metadata?.pendingSelectionTransition?.toReleaseId {
                return transitionRelease
            }
            if runningSelection?.bundleId == crashedId, let releaseId = runningSelection?.releaseId {
                return releaseId
            }
            return [metadata?.stagingSelection, metadata?.stableSelection]
                .compactMap { $0 }
                .first { $0.kind == "BUNDLE" && $0.bundleId == crashedId }?
                .releaseId
                ?? previousReport?.fromReleaseId
        }()

        if let crashedId {
            recordFailedLaunch(crashedId, unfinishedLaunch: false)
            if case .success(let storeDir) = bundleStoreDir() {
                let failedDir = (storeDir as NSString).appendingPathComponent(crashedId)
                try? fileSystem.removeItem(atPath: failedDir)
            }
        }

        if let metadata {
            let cleared = BundleMetadata(
                isolationKey: isolationKey,
                stableBundleId: nil,
                stagingBundleId: nil,
                stableSelection: nil,
                stagingSelection: nil,
                verificationPending: false,
                pendingTransition: nil,
                pendingSelectionTransition: nil,
                highestSeenCatalogs: metadata.highestSeenCatalogs,
                currentSelectionContexts: metadata.currentSelectionContexts,
                updatedAt: Date().timeIntervalSince1970 * 1000
            )
            _ = saveMetadata(cleared)
        }
        _ = setBundleURL(localPath: nil)

        if crashedId != nil || previousReport?.status == .recovered {
            saveLaunchReport(
                LaunchReport(
                    status: .recovered,
                    fromReleaseId: crashedReleaseId,
                    fromBundleId: crashedId ?? previousReport?.fromBundleId ?? resolveBuiltInBundleId(),
                    toReleaseId: nil,
                    toBundleId: resolveBuiltInBundleId(),
                    updateStrategy: metadata?.pendingTransition?.updateStrategy ?? previousReport?.updateStrategy ?? updateStrategyProvider()
                )
            )
        }

        pendingLaunchBundleId = nil
        runningBundleId = nil
        hasRunningSelection = true
        runningSelection = nil
        return LaunchSelection(bundleURL: nil, launchedBundleId: nil, shouldRollbackOnCrash: false)
    }

    /// The bundles an install's cleanup keeps for the JavaScript this process
    /// runs: its launch's bundle, and the one a channel reset or built-in
    /// commit named in retainedBundleFilename. The next launch removes the
    /// retained one.
    private func bundlesInUseUntilNextLaunch(in storeDir: String) -> Set<String> {
        releaseStateLock.lock()
        defer { releaseStateLock.unlock() }
        return Set([runningBundleId, retainedBundleId(in: storeDir)].compactMap { $0 })
    }

    /// The bundle directory retainedBundleFilename names, nil without a valid one.
    private func retainedBundleId(in storeDir: String) -> String? {
        let marker = (storeDir as NSString).appendingPathComponent(Self.retainedBundleFilename)
        guard fileSystem.fileExists(atPath: marker) else { return nil }
        let retained = (try? String(contentsOfFile: marker, encoding: .utf8))?
            .trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        // Only a bundle directory's name: never the store itself or a path out of it.
        guard !retained.isEmpty, !retained.contains("/"), retained != ".", retained != "..",
              !protectedBundleStoreEntries.contains(retained) else { return nil }
        return retained
    }

    /// Removes the files a channel reset or built-in commit kept for the launch
    /// it replaced, unless this launch or the metadata uses them again.
    private func removeRetainedBundle(launching launchedBundleId: String?) {
        guard case .success(let storeDir) = bundleStoreDir() else { return }
        let marker = (storeDir as NSString).appendingPathComponent(Self.retainedBundleFilename)
        guard fileSystem.fileExists(atPath: marker) else { return }
        let retained = retainedBundleId(in: storeDir)
        try? fileSystem.removeItem(atPath: marker)
        let metadata = loadMetadataOrNull()
        guard let retained,
              retained != launchedBundleId,
              retained != metadata?.stableBundleId,
              retained != metadata?.stagingBundleId else { return }
        let path = (storeDir as NSString).appendingPathComponent(retained)
        if fileSystem.fileExists(atPath: path) {
            try? fileSystem.removeItem(atPath: path)
        }
    }
    
    // MARK: - Bundle Update
    
    /**
     * Updates the bundle from the specified URL. This operation is asynchronous.
     * @param bundleId ID of the bundle to update
     * @param manifestUrl URL of the complete target manifest
     * @param manifestFileHash Hash or signature of the target manifest
     * @param progressHandler Callback for download and extraction progress (0.0 to 1.0)
     * @param completion Callback with result of the operation
     */
    func updateBundle(bundleId: String, manifestUrl: URL, manifestFileHash: String, archiveUrl: URL? = nil, assets: [String: ChangedAssetDescriptor], fileResolver: ArtifactFileResolver? = nil, selection: PersistedSelection? = nil, nativeCompatibilityKey: String? = nil, progressHandler: @escaping (UpdateProgressPayload) -> Void, completion: @escaping (Result<UpdateDelivery, Error>) -> Void) {
        // The app keeps running while the update downloads, so its requests go
        // out while the links the server just signed are valid. When the
        // system suspends the app anyway, the update fails now: a request it
        // sent once the app runs again could carry an expired link.
        let downloads = UpdateDownloads()
        let backgroundTime = backgroundExecution.begin(name: "HotUpdater update") { [weak self] in
            NSLog("[BundleStorage] Background time ran out; stopping the downloads of \(bundleId)")
            downloads.stop()
            guard let self else { return }
            self.runningUpdateLock.lock()
            let isRunning = self.runningUpdateDownloads === downloads
            self.runningUpdateLock.unlock()
            if isRunning {
                self.downloadService.cancelInProcessTransfers()
            }
        }
        let completion: (Result<UpdateDelivery, Error>) -> Void = { result in
            self.installs.finish(result)
            if case .failure(let error) = result,
               (error as? UpdateFailureError)?.rejectsArtifact == true {
                self.recordRejectedBundle(bundleId)
            }
            backgroundTime.end()
            completion(result)
        }

        fileOperationQueue.async(flags: .barrier) {
            self.installs.begin(releaseId: selection?.releaseId, bundleId: bundleId)
            self.setRunningUpdateDownloads(downloads)
            defer { self.setRunningUpdateDownloads(nil) }
            // Checked in turn: an install queued behind one that refused this
            // bundle's files sees that refusal.
            if self.getCrashHistory().contains(bundleId) {
                NSLog("[BundleStorage] Bundle '\(bundleId)' is in crashed history, rejecting update")
                completion(.failure(
                    self.isBundleRejected(bundleId)
                        ? BundleStorageError.bundleRejected(bundleId)
                        : BundleStorageError.bundleInCrashedHistory(bundleId)
                ))
                return
            }
            let storeDirResult = self.bundleStoreDir()
            guard case .success(let storeDir) = storeDirResult else {
                completion(.failure(UpdateFailureError.classifying(
                    storeDirResult.failureError ?? BundleStorageError.unknown(nil),
                    during: .storage
                )))
                return
            }
            self.updateBundleFromManifest(
                bundleId: bundleId,
                manifestUrl: manifestUrl,
                manifestFileHash: manifestFileHash,
                archiveUrl: archiveUrl,
                changedAssets: assets,
                fileResolver: fileResolver,
                selection: selection,
                nativeCompatibilityKey: nativeCompatibilityKey,
                storeDir: storeDir,
                progressHandler: progressHandler,
                completion: completion
            )
        }
    }

    /// Asks `fileResolver` for the URLs of `downloads`, in requests of at
    /// most `artifactFilesRequestLimit` paths, `parallelFilesRequests` at a
    /// time. Once one fails, those still waiting are skipped.
    private func resolveFileUrls(
        fileResolver: ArtifactFileResolver,
        downloads: inout [String: ChangedAssetDescriptor]
    ) throws {
        let paths = downloads.keys.sorted()
        let lock = NSLock()
        var files: [String: ResolvedArtifactFile] = [:]
        var requestError: Error?
        let workers = OperationQueue()
        workers.maxConcurrentOperationCount = Self.parallelFilesRequests
        for start in stride(from: 0, to: paths.count, by: artifactFilesRequestLimit) {
            let chunk = Array(paths[start..<min(start + artifactFilesRequestLimit, paths.count)])
            workers.addOperation {
                lock.lock()
                let shouldSkip = requestError != nil
                lock.unlock()
                if shouldSkip { return }
                let response = Result { try self.requestFileUrls(fileResolver: fileResolver, paths: chunk) }
                lock.lock()
                defer { lock.unlock() }
                switch response {
                case .success(let resolved): files.merge(resolved) { current, _ in current }
                case .failure(let error): requestError = requestError ?? error
                }
            }
        }
        workers.waitUntilAllOperationsAreFinished()
        if let requestError { throw requestError }
        for (path, file) in files {
            guard let descriptor = downloads[path] else { continue }
            downloads[path] = ChangedAssetDescriptor(
                fileUrl: file.url,
                fileHash: descriptor.fileHash,
                fileCompression: file.compression,
                patch: descriptor.patch
            )
        }
    }

    /// One files request, whose answer must hold a usable URL for each of `paths`.
    private func requestFileUrls(
        fileResolver: ArtifactFileResolver,
        paths: [String]
    ) throws -> [String: ResolvedArtifactFile] {
        runningUpdateLock.lock()
        let downloads = runningUpdateDownloads
        runningUpdateLock.unlock()
        // The background time ran out, so nothing may download from the URLs.
        if downloads?.isStopped == true { throw BundleStorageError.downloadFailed(URLError(.cancelled)) }

        let response: [String: ResolvedArtifactFile]
        do {
            response = try fileResolver.resolve(paths: paths)
        } catch {
            throw BundleStorageError.downloadFailed(error)
        }
        var files: [String: ResolvedArtifactFile] = [:]
        for path in paths {
            guard let file = response[path] else { throw BundleStorageError.invalidBundle }
            // A download needs an absolute HTTP(S) URL with a host.
            guard ["http", "https"].contains(file.url.scheme?.lowercased() ?? ""),
                  file.url.host?.isEmpty == false else {
                throw UpdateFailureError(
                    underlying: NSError(domain: "HotUpdater", code: 0, userInfo: [
                        NSLocalizedDescriptionKey: "Invalid '\(path)' provided: \(file.url.absoluteString)"
                    ]),
                    failure: UpdateFailure.invalidResponse.with(resource: .file)
                )
            }
            files[path] = file
        }
        return files
    }

    /// How the per-file install produced one file.
    private enum AssetInstallOutcome {
        case patched
        /// `patchFallback` is true when a patch for the running bundle was
        /// offered but the original file was downloaded instead.
        case downloaded(patchFallback: Bool)
    }

    private func downloadManifestAsset(
        assetPath: String,
        expectedAsset: ParsedManifestAsset,
        changedAsset: ChangedAssetDescriptor,
        currentBundleId: String?,
        currentBundleDir: String?,
        builtInBasePath: String?,
        fileResolver: ArtifactFileResolver?,
        destinationPath: String,
        tempDirectory: String,
        progressFile: UpdateProgressPayload.DiffProgressFileSnapshot,
        progressHandler: @escaping (UpdateProgressPayload) -> Void
    ) throws -> AssetInstallOutcome {
        let expectedHash = expectedAsset.fileHash
        var diffFiles = [progressFile]
        let patched = applyPatchAssetIfPossible(
            assetPath: assetPath,
            changedAsset: changedAsset,
            currentBundleId: currentBundleId,
            currentBundleDir: currentBundleDir,
            builtInBasePath: builtInBasePath,
            destinationPath: destinationPath,
            expectedHash: expectedHash,
            tempDirectory: tempDirectory,
            files: &diffFiles,
            progressHandler: progressHandler
        )
        if patched {
            // The patch produced these bytes, so a mismatch is a patch failure.
            // They already match the manifest's hash, so a size or signature
            // that still fails is the manifest's own.
            do {
                try verifyStagedAsset(
                    atPath: destinationPath, asset: expectedAsset, hashVerified: true, during: .patch, resource: .patch
                )
                installs.processed(path: assetPath, method: .bsdiff, outcome: .applied)
            } catch {
                installs.processed(path: assetPath, method: .bsdiff, outcome: .failed)
                throw error
            }
            updateDiffProgressFile(
                files: &diffFiles,
                assetPath: assetPath,
                status: "downloaded",
                progress: 1
            )
            self.emitDiffProgress(
                progressHandler: progressHandler,
                phase: diffFiles.allSatisfy { $0.status == "downloaded" }
                    ? "finalizing"
                    : "downloading",
                files: diffFiles
            )
            return .patched
        }

        // An install with only a patch to download asked for no URL.
        var changedAsset = changedAsset
        if changedAsset.fileUrl == nil, let fileResolver {
            self.installs.setPhase(.downloading)
            var unresolved = [assetPath: changedAsset]
            do {
                try UpdateFailureError.during(.transfer, resource: .file) {
                    try resolveFileUrls(fileResolver: fileResolver, downloads: &unresolved)
                }
            } catch {
                updateDiffProgressFile(files: &diffFiles, assetPath: assetPath, status: "failed", progress: 0)
                emitDiffProgress(progressHandler: progressHandler, phase: "downloading", files: diffFiles)
                throw error
            }
            changedAsset = unresolved[assetPath] ?? changedAsset
        }

        guard let changedAssetFileUrl = changedAsset.fileUrl else {
            updateDiffProgressFile(
                files: &diffFiles,
                assetPath: assetPath,
                status: "failed",
                progress: 0
            )
            self.emitDiffProgress(
                progressHandler: progressHandler,
                phase: "downloading",
                files: diffFiles
            )
            // With no original file to fall back to, the patch decides the install.
            throw UpdateFailureError(
                underlying: BundleStorageError.downloadFailed(
                    NSError(domain: "HotUpdater", code: 0, userInfo: [
                        NSLocalizedDescriptionKey: "Changed asset fileUrl missing and patch could not be applied: \(assetPath)"
                    ])
                ),
                failure: UpdateFailure.patch.with(resource: .patch)
            )
        }

        let changedAssetDownloadPath = downloadPath(
            assetPath: assetPath,
            changedAsset: changedAsset
        )
        let downloadDestinationPath: String
        if changedAsset.fileCompression == "br" {
            downloadDestinationPath = compressedTempPath(
                tempDirectory: tempDirectory,
                assetPath: assetPath,
                compression: "br"
            )
        } else {
            downloadDestinationPath = destinationPath
        }

        // A patch for the running bundle was unusable, so the original file is requested instead.
        let patchWasTried = changedAsset.patch.map {
            isPatchForRunningBundle($0, currentBundleId: currentBundleId)
        } ?? false
        if patchWasTried { installs.markPatchFallback() }
        switch self.downloadFileSynchronously(
            from: changedAssetFileUrl,
            to: downloadDestinationPath,
            transfer: (assetPath, .file),
            progressHandler: { progress in
                self.updateDiffProgressFile(
                    files: &diffFiles,
                    assetPath: assetPath,
                    status: "downloading",
                    progress: progress.progress,
                    downloadPath: changedAssetDownloadPath,
                    downloadedBytes: progress.downloadedBytes,
                    totalBytes: progress.totalBytes
                )
                self.emitDiffProgress(
                    progressHandler: progressHandler,
                    phase: "downloading",
                    files: diffFiles
                )
            }
        ) {
        case .success(let downloadedFileURL):
            do {
                do {
                    try materializeDownloadedAsset(
                        downloadedPath: downloadedFileURL.path,
                        destinationPath: destinationPath,
                        changedAsset: changedAsset
                    )
                } catch {
                    throw Self.isBrotliDecodeFailure(error)
                        ? UpdateFailureError.rejectingArtifact(error, during: .extraction, resource: .file)
                        : UpdateFailureError.classifying(error, during: .extraction, resource: .file)
                }
                // Compressed files are checked after decoding, so their
                // mismatch is an extraction failure.
                let verificationPhase: UpdatePhase =
                    changedAsset.fileCompression == "br" ? .extraction : .verification
                try verifyStagedAsset(
                    atPath: destinationPath,
                    asset: expectedAsset,
                    during: verificationPhase,
                    resource: .file
                )
            } catch {
                installs.processed(path: assetPath, method: .file, outcome: .failed)
                updateDiffProgressFile(
                    files: &diffFiles,
                    assetPath: assetPath,
                    status: "failed",
                    progress: 1
                )
                self.emitDiffProgress(
                    progressHandler: progressHandler,
                    phase: "downloading",
                    files: diffFiles
                )
                throw error
            }
            installs.processed(path: assetPath, method: .file, outcome: .applied)
            updateDiffProgressFile(
                files: &diffFiles,
                assetPath: assetPath,
                status: "downloaded",
                progress: 1
            )
            self.emitDiffProgress(
                progressHandler: progressHandler,
                phase: diffFiles.allSatisfy { $0.status == "downloaded" }
                    ? "finalizing"
                    : "downloading",
                files: diffFiles
            )
            return .downloaded(patchFallback: patchWasTried)
        case .failure(let error):
            let lastKnownProgress = diffFiles.first(where: { $0.path == assetPath })?.progress ?? 0
            updateDiffProgressFile(
                files: &diffFiles,
                assetPath: assetPath,
                status: "failed",
                progress: lastKnownProgress
            )
            self.emitDiffProgress(
                progressHandler: progressHandler,
                phase: "downloading",
                files: diffFiles
            )
            let transferError: Error
            if let downloadError = error as? DownloadError,
               case .incompleteDownload(let expected, let actual) = downloadError {
                transferError = BundleStorageError.incompleteDownload(expected: expected, actual: actual)
            } else {
                transferError = BundleStorageError.downloadFailed(error)
            }
            throw UpdateFailureError.classifying(transferError, during: .transfer, resource: .file)
        }
    }

    // Retain only target files on retry; partial files are rehashed before reuse.
    private func pruneStagingDirectory(_ directory: String, assets: Set<String>, prefix: String = "") throws {
        for name in try fileSystem.contentsOfDirectory(atPath: directory) {
            let relativePath = prefix + name
            let path = (directory as NSString).appendingPathComponent(name)
            let type = try fileSystem.attributesOfItem(atPath: path)[.type] as? FileAttributeType
            if type == .typeDirectory, assets.contains(where: { $0.hasPrefix(relativePath + "/") }) {
                try pruneStagingDirectory(path, assets: assets, prefix: relativePath + "/")
            } else if type != .typeRegular || !assets.contains(relativePath) {
                try fileSystem.removeItem(atPath: path)
            }
        }
    }

    private func installArchive(
        archive: ParsedArchive,
        archiveUrl: URL,
        targetManifest: ParsedBundleManifest,
        preparedDirectory: String,
        tempDirectory: String,
        progressHandler: @escaping (UpdateProgressPayload) -> Void
    ) throws -> [UpdateProgressPayload.DiffProgressFileSnapshot] {
        let archiveScratch = (tempDirectory as NSString).appendingPathComponent("archive")
        try? fileSystem.removeItem(atPath: archiveScratch)
        guard fileSystem.createDirectory(atPath: archiveScratch) else {
            throw BundleStorageError.directoryCreationFailed
        }
        defer { try? fileSystem.removeItem(atPath: archiveScratch) }

        let compressedPath = (archiveScratch as NSString).appendingPathComponent("bundle.tar.br")
        let tarPath = (archiveScratch as NSString).appendingPathComponent("bundle.tar")
        let extractedDirectory = (archiveScratch as NSString).appendingPathComponent("extracted")
        var progressFiles = [UpdateProgressPayload.DiffProgressFileSnapshot(
            path: "bundle.tar.br",
            downloadPath: "bundle.tar.br",
            status: "pending",
            progress: 0,
            order: 0
        )]
        emitDiffProgress(
            progressHandler: progressHandler,
            phase: "downloading",
            files: progressFiles
        )

        var archiveApplied = false
        defer { installs.processed(path: "bundle.tar.br", method: .archive, outcome: archiveApplied ? .applied : .failed) }
        // One attempt: a failed archive falls back to per-file downloads, which retry.
        switch downloadFileSynchronously(
            from: archiveUrl,
            to: compressedPath,
            retrying: false,
            transfer: ("bundle.tar.br", .archive),
            progressHandler: { progress in
                self.updateDiffProgressFile(
                    files: &progressFiles,
                    assetPath: "bundle.tar.br",
                    status: "downloading",
                    progress: progress.progress,
                    downloadPath: "bundle.tar.br",
                    downloadedBytes: progress.downloadedBytes,
                    totalBytes: progress.totalBytes
                )
                self.emitDiffProgress(
                    progressHandler: progressHandler,
                    phase: "downloading",
                    files: progressFiles
                )
            }
        ) {
        case .success:
            break
        case .failure(let error):
            throw BundleStorageError.downloadFailed(error)
        }

        let compressedAttributes = try fileSystem.attributesOfItem(atPath: compressedPath)
        guard let compressedSize = compressedAttributes[.size] as? NSNumber,
              compressedSize.int64Value == archive.downloadByteSize,
              HashUtils.verifyHash(
                fileURL: URL(fileURLWithPath: compressedPath),
                expectedHash: archive.downloadFileHash
              ) else {
            throw UpdateFailureError(
                underlying: BundleStorageError.invalidBundle,
                failure: .hashMismatch
            )
        }

        try UpdateFailureError.during(.extraction) {
            try BrotliFileDecompressor.decompress(
                from: compressedPath,
                to: tarPath,
                expectedOutputByteSize: archive.tarByteSize
            )
        }

        let expectedFiles = try targetManifest.assets.reduce(
            into: [String: Int64](),
            { result, entry in
                guard let byteSize = entry.value.byteSize else {
                    throw BundleStorageError.invalidBundle
                }
                result[entry.key] = byteSize
            }
        )
        try UpdateFailureError.during(.extraction) {
            try TarArchiveExtractor.extract(
                from: tarPath,
                to: extractedDirectory,
                expectedFiles: expectedFiles
            )
            for (path, asset) in targetManifest.assets {
                let extractedPath = try FileUtilities.fileURL(
                    for: path,
                    destinationRoot: extractedDirectory
                ).path
                try verifyManifestAssetFile(atPath: extractedPath, asset: asset)
            }
        }

        try promoteVerifiedArchiveDirectory(
            preparedDirectory,
            withArchiveDirectory: extractedDirectory
        )

        updateDiffProgressFile(
            files: &progressFiles,
            assetPath: "bundle.tar.br",
            status: "downloaded",
            progress: 1,
            downloadedBytes: archive.downloadByteSize,
            totalBytes: archive.downloadByteSize
        )
        emitDiffProgress(
            progressHandler: progressHandler,
            phase: "finalizing",
            files: progressFiles
        )
        archiveApplied = true
        return progressFiles
    }

    private func promoteVerifiedArchiveDirectory(
        _ preparedDirectory: String,
        withArchiveDirectory archiveDirectory: String
    ) throws {
        let backupDirectory = preparedDirectory + ".archive-backup"
        try? fileSystem.removeItem(atPath: backupDirectory)
        try fileSystem.moveItem(atPath: preparedDirectory, toPath: backupDirectory)

        do {
            try fileSystem.moveItem(
                atPath: archiveDirectory,
                toPath: preparedDirectory
            )
        } catch {
            try? fileSystem.removeItem(atPath: preparedDirectory)
            do {
                try fileSystem.moveItem(atPath: backupDirectory, toPath: preparedDirectory)
            } catch let restoreError {
                throw BundleStorageError.moveOperationFailed(restoreError)
            }
            throw error
        }
        try? fileSystem.removeItem(atPath: backupDirectory)
    }

    private func recoverInterruptedPromotions() {
        guard case .success(let storeDir) = bundleStoreDir(),
              let entries = try? fileSystem.contentsOfDirectory(atPath: storeDir) else { return }
        for entry in entries where entry.hasSuffix(".install-backup") {
            let finalDirectory = (storeDir as NSString).appendingPathComponent(String(entry.dropLast(".install-backup".count)))
            do {
                try recoverInterruptedPromotion(finalDirectory: finalDirectory)
            } catch {
                NSLog("[BundleStorage] Cannot recover interrupted promotion: \(error)")
            }
        }
    }

    private func recoverInterruptedPromotion(finalDirectory: String) throws {
        let backup = finalDirectory + ".install-backup"
        guard fileSystem.fileExists(atPath: backup) else { return }
        if fileSystem.fileExists(atPath: finalDirectory) {
            if isCompleteBundleDirectory(finalDirectory) {
                try fileSystem.removeItem(atPath: backup)
                return
            }
            try fileSystem.removeItem(atPath: finalDirectory)
        }
        try fileSystem.moveItem(atPath: backup, toPath: finalDirectory)
    }

    private func isCompleteBundleDirectory(_ directory: String) -> Bool {
        let bundleId = (directory as NSString).lastPathComponent
        guard let manifest = readManifest(in: directory),
              let parsed = parseBundleManifest(from: manifest),
              parsed.bundleId == bundleId,
              case .success(let bundlePath) = findBundleFile(in: directory, expectedBundleId: bundleId),
              bundlePath != nil else { return false }
        return parsed.assets.allSatisfy { path, asset in
            guard let file = try? FileUtilities.fileURL(for: path, destinationRoot: directory) else { return false }
            return (try? verifyManifestAssetFile(atPath: file.path, asset: asset)) != nil
        }
    }

    private func promoteStagedBundle(
        bundleId: String,
        selection: PersistedSelection?,
        stagingDirectory: String,
        finalDirectory: String,
        bundlePathInStaging: String
    ) throws -> BundleMetadata {
        releaseStateLock.lock()
        defer { releaseStateLock.unlock() }
        let currentMetadata = loadMetadataOrNull() ?? createInitialMetadata()
        guard let updatedMetadata = prepareMetadataForNewStagingBundle(
            currentMetadata,
            bundleId: bundleId,
            incomingSelection: selection
        ) else {
            throw BundleStorageError.unknown(StaleReleaseSelectionError())
        }
        let finalBundlePath = try resolveBundlePathAfterMove(
            bundlePathInStaging, from: stagingDirectory, to: finalDirectory
        )
        // The install verified every file, so the first launch needs no full check.
        let stagingPrefix = URL(fileURLWithPath: stagingDirectory, isDirectory: true).standardizedFileURL.path + "/"
        let stagedEntry = URL(fileURLWithPath: bundlePathInStaging).standardizedFileURL.path
        if stagedEntry.hasPrefix(stagingPrefix) {
            writeLaunchSeal(in: stagingDirectory, bundleId: bundleId, entryFile: String(stagedEntry.dropFirst(stagingPrefix.count)))
        }
        let previousPreference = try preferences.getItem(forKey: "HotUpdaterBundleURL")
        let backup = finalDirectory + ".install-backup"
        try recoverInterruptedPromotion(finalDirectory: finalDirectory)
        if fileSystem.fileExists(atPath: finalDirectory) {
            try fileSystem.moveItem(atPath: finalDirectory, toPath: backup)
        }
        var promoted = false
        do {
            try fileSystem.moveItem(atPath: stagingDirectory, toPath: finalDirectory)
            promoted = true
            try setBundleURL(localPath: finalBundlePath).get()
            // Metadata is the durable activation point. Launch never uses an
            // untracked preference if this write fails or the process terminates.
            guard saveMetadata(updatedMetadata) else {
                throw UpdateFailureError(
                    underlying: BundleStorageError.unknown(NSError(domain: "HotUpdater", code: 0,
                        userInfo: [NSLocalizedDescriptionKey: "Failed to persist bundle activation metadata"])),
                    failure: .storage
                )
            }
        } catch {
            let installError = error
            let preferenceResult = setBundleURL(localPath: previousPreference)
            if promoted { try fileSystem.removeItem(atPath: finalDirectory) }
            if fileSystem.fileExists(atPath: backup) {
                try fileSystem.moveItem(atPath: backup, toPath: finalDirectory)
            }
            try preferenceResult.get()
            throw installError
        }
        try? fileSystem.removeItem(atPath: backup)
        return updatedMetadata
    }

    private func updateBundleFromManifest(
        bundleId: String,
        manifestUrl: URL,
        manifestFileHash: String,
        archiveUrl: URL?,
        changedAssets: [String: ChangedAssetDescriptor],
        fileResolver: ArtifactFileResolver?,
        selection: PersistedSelection?,
        nativeCompatibilityKey: String?,
        storeDir: String,
        progressHandler: @escaping (UpdateProgressPayload) -> Void,
        completion: @escaping (Result<UpdateDelivery, Error>) -> Void
    ) {
        let tempDirResult = createInstallDirectory()
        guard case .success(let directory) = tempDirResult else {
            completion(.failure(UpdateFailureError.classifying(
                tempDirResult.failureError ?? BundleStorageError.unknown(nil),
                during: .storage
            )))
            return
        }

        let tempDirectory = directory.path

        let currentBundleId = self.getCachedBundleId()
        let currentBundleDir = currentBundleId.map {
            (storeDir as NSString).appendingPathComponent($0)
        }
        let tempManifestPath = (tempDirectory as NSString).appendingPathComponent("manifest.json")
        let tmpDir = (storeDir as NSString).appendingPathComponent("\(bundleId).tmp")
        let realDir = (storeDir as NSString).appendingPathComponent(bundleId)
        var diffFiles: [UpdateProgressPayload.DiffProgressFileSnapshot] = []
        // The running step classifies the errors whose type does not.
        var failurePhase = UpdatePhase.storage
        var failureResource: UpdateFailureResource?

        do {
            try recoverInterruptedPromotion(finalDirectory: realDir)
            failurePhase = .transfer
            failureResource = .manifest
            self.emitDiffProgress(
                progressHandler: progressHandler,
                phase: "manifest",
                files: diffFiles,
                manifestProgress: 0
            )
            // Fetch the tiny manifest in-process (under the update's background task)
            // so nsurlsessiond XPC latency does not burn the brief .inactive window
            // before the archive download starts on the background URLSession.
            switch self.downloadFileSynchronously(
                from: manifestUrl,
                to: tempManifestPath,
                inProcessOnly: true,
                progressHandler: { progress in
                    self.emitDiffProgress(
                        progressHandler: progressHandler,
                        phase: "manifest",
                        files: diffFiles,
                        manifestProgress: progress.progress
                    )
                }
            ) {
            case .success:
                break
            case .failure(let error):
                if let downloadError = error as? DownloadError,
                   case .incompleteDownload(let expected, let actual) = downloadError {
                    throw BundleStorageError.incompleteDownload(expected: expected, actual: actual)
                }
                throw BundleStorageError.downloadFailed(error)
            }

            failurePhase = .verification
            installs.setPhase(.verifying)
            let manifestVerificationResult = SignatureVerifier.verifyBundle(
                fileURL: URL(fileURLWithPath: tempManifestPath),
                fileHash: manifestFileHash,
                publicKey: instance.publicKey()
            )
            guard case .success = manifestVerificationResult else {
                if case .failure(let error) = manifestVerificationResult {
                    let failure = BundleStorageError.signatureVerificationFailed(error)
                    throw error.provesFileBad
                        ? UpdateFailureError.rejectingArtifact(failure, during: .verification, resource: .manifest)
                        : failure
                }
                throw BundleStorageError.unknown(nil)
            }

            failurePhase = .manifest
            guard let manifestData = try? Data(contentsOf: URL(fileURLWithPath: tempManifestPath)) else {
                throw BundleStorageError.invalidBundle
            }
            // The manifest passed its hash and signature, so what it says is
            // the bundle's own and fails the same way again.
            let parsedManifestJson: Any
            do {
                parsedManifestJson = try JSONSerialization.jsonObject(with: manifestData)
            } catch {
                throw UpdateFailureError.rejectingArtifact(error, during: .manifest, resource: .manifest)
            }
            guard let manifestJson = parsedManifestJson as? [String: Any],
                  let targetManifest = parseBundleManifest(from: manifestJson),
                  targetManifest.bundleId == bundleId
            else {
                throw UpdateFailureError.rejectingArtifact(
                    BundleStorageError.invalidBundle,
                    during: .manifest,
                    resource: .manifest
                )
            }
            if let required = manifestJson["nativeCompatibilityKey"] {
                guard let required = required as? String, nativeCompatibilityKey.jsEquals(required) else {
                    throw BundleStorageError.nativeCompatibilityKeyMismatch(
                        required: required as? String,
                        device: nativeCompatibilityKey
                    )
                }
            }
            if fileResolver == nil {
                // Legacy: artifact protocol v1, where every file comes with its URL.
                // Validate the entire wire contract even when every byte can be reused.
                guard Set(targetManifest.assets.keys) == Set(changedAssets.keys) else {
                    throw BundleStorageError.invalidBundle
                }
            } else {
                // In v2, `assets` holds only the Hermes patch.
                guard Set(changedAssets.keys).isSubset(of: Set(targetManifest.assets.keys)) else {
                    throw BundleStorageError.invalidBundle
                }
            }
            for (path, asset) in targetManifest.assets {
                guard FileUtilities.normalizedRelativePath(from: path) == path,
                      path != "manifest.json" else {
                    throw UpdateFailureError.rejectingArtifact(
                        BundleStorageError.invalidBundle,
                        during: .manifest,
                        resource: .manifest
                    )
                }
                if fileResolver == nil {
                    guard let descriptor = changedAssets[path],
                          descriptor.fileUrl != nil,
                          descriptor.fileHash.caseInsensitiveCompare(asset.fileHash) == .orderedSame else {
                        throw BundleStorageError.invalidBundle
                    }
                }
                _ = try FileUtilities.fileURL(for: path, destinationRoot: tmpDir)
            }
            // In v2, the manifest names every file; URLs come once the install
            // knows which files it downloads.
            let plannedAssets: [String: ChangedAssetDescriptor] = fileResolver == nil
                ? changedAssets
                : targetManifest.assets.reduce(into: [:]) { planned, entry in
                    planned[entry.key] = ChangedAssetDescriptor(
                        fileUrl: nil,
                        fileHash: entry.value.fileHash,
                        patch: changedAssets[entry.key]?.patch
                    )
                }

            // Downloads, patches, and extraction below classify their own errors.
            failurePhase = .storage
            failureResource = nil
            guard self.fileSystem.createDirectory(atPath: tmpDir) else {
                throw BundleStorageError.directoryCreationFailed
            }
            try pruneStagingDirectory(tmpDir, assets: Set(targetManifest.assets.keys))
            builtInAssetResolver.beginBatch()
            defer { builtInAssetResolver.endBatch() }
            let sortedAssets = targetManifest.assets.sorted { $0.key < $1.key }
            let localDirectories = [currentBundleDir, realDir].compactMap { $0 }.filter { fileSystem.fileExists(atPath: $0) }
            let localManifests = localDirectories.map { readManifest(in: $0).flatMap(parseBundleManifest(from:)) }
            var downloads: [String: ChangedAssetDescriptor] = [:]
            let reportEvery = max(1, sortedAssets.count / Self.localStagingProgressSteps)
            for (index, asset) in sortedAssets.enumerated() {
                // Local preparation has its own progress interval, with no download files.
                if index % reportEvery == 0 {
                    progressHandler(UpdateProgressPayload(
                        progress: 0.15 + 0.05 * Double(index) / Double(max(1, sortedAssets.count)),
                        artifactType: "diff",
                        details: .init(totalFilesCount: 0, completedFilesCount: 0)
                    ))
                }
                let assetPath = asset.key
                let expectedAsset = asset.value
                let destinationPath = try FileUtilities.fileURL(for: assetPath, destinationRoot: tmpDir).path
                guard self.fileSystem.createDirectory(atPath: (destinationPath as NSString).deletingLastPathComponent) else {
                    throw BundleStorageError.directoryCreationFailed
                }
                if fileSystem.isRegularFile(atPath: destinationPath),
                   (try? verifyManifestAssetFile(atPath: destinationPath, asset: expectedAsset)) != nil {
                    continue
                }
                if fileSystem.fileExists(atPath: destinationPath) { try self.fileSystem.removeItem(atPath: destinationPath) }

                var reused = false
                // The cached target is only a candidate, just like the active OTA.
                for (directory, manifest) in zip(localDirectories, localManifests) {
                    guard let sourcePath = try? FileUtilities.fileURL(for: assetPath, destinationRoot: directory).path,
                          mayHoldAsset(expectedAsset, atPath: sourcePath, listed: manifest?.assets[assetPath]) else { continue }
                    do {
                        try self.fileSystem.copyItem(atPath: sourcePath, toPath: destinationPath)
                        try verifyManifestAssetFile(atPath: destinationPath, asset: expectedAsset)
                        reused = true
                        break
                    } catch {
                        try? self.fileSystem.removeItem(atPath: destinationPath)
                    }
                }
                if reused { continue }
                if builtInAssetResolver.copyIfMatches(assetPath: assetPath, expectedHash: expectedAsset.fileHash, destination: destinationPath) {
                    // The copy matches the manifest's hash, so a size or
                    // signature that still fails is the manifest's own.
                    try verifyStagedAsset(
                        atPath: destinationPath, asset: expectedAsset, hashVerified: true, during: .verification, resource: .file
                    )
                    continue
                }
                downloads[assetPath] = plannedAssets[assetPath]
            }

            var archiveInstalled = false
            var patchedFiles = false
            // The archive is chosen before any patch is tried, so only the
            // per-file install can fall back from a patch.
            var patchFallbacks = false
            let builtInPatchBases = prepareBuiltInPatchBases(
                downloads: downloads,
                currentBundleId: currentBundleId,
                tempDirectory: tempDirectory
            )
            builtInAssetResolver.endBatch()
            if shouldUseArchive(
                archive: targetManifest.archive,
                archiveUrl: archiveUrl,
                downloads: downloads,
                assets: targetManifest.assets,
                currentBundleId: currentBundleId,
                builtInPatchBases: builtInPatchBases
            ), let archive = targetManifest.archive, let archiveUrl {
                do {
                    installs.plan(["bundle.tar.br"])
                    diffFiles = try UpdateFailureError.during(.storage, resource: .archive) {
                        try installArchive(
                            archive: archive,
                            archiveUrl: archiveUrl,
                            targetManifest: targetManifest,
                            preparedDirectory: tmpDir,
                            tempDirectory: tempDirectory,
                            progressHandler: progressHandler
                        )
                    }
                    archiveInstalled = true
                } catch {
                    NSLog("[BundleStorage] tar.br optimization failed; falling back to individual files: \(error.localizedDescription)")
                    guard fileSystem.fileExists(atPath: tmpDir) else {
                        throw error
                    }
                }
            }

            if !archiveInstalled {
                installs.plan(Set(downloads.keys))
                if let fileResolver {
                    self.installs.setPhase(.downloading)
                    failurePhase = .transfer
                    failureResource = .file
                    // With only a patch to download, a URL is needed only if it cannot be used.
                    let hasOnlyAPatch = downloads.count == 1 && downloads.first?.value.patch != nil
                    if !hasOnlyAPatch { try resolveFileUrls(fileResolver: fileResolver, downloads: &downloads) }
                    failurePhase = .storage
                    failureResource = nil
                }
                diffFiles = createDiffProgressFiles(changedAssets: downloads)
                emitDiffProgress(progressHandler: progressHandler, phase: "downloading", files: diffFiles)
                let progressLock = NSLock()
                let workers = OperationQueue()
                workers.maxConcurrentOperationCount = Self.parallelFileDownloads
                var installError: Error?
                var installOutcomes: [AssetInstallOutcome] = []
                for progressFile in diffFiles {
                    let assetPath = progressFile.path
                    let expectedAsset = targetManifest.assets[assetPath]!
                    let descriptor = downloads[assetPath]!
                    let destinationPath = try FileUtilities.fileURL(for: assetPath, destinationRoot: tmpDir).path
                    // Separate temp namespaces also avoid collisions between flattened asset paths.
                    let workerTemp = (tempDirectory as NSString).appendingPathComponent(String(progressFile.order))
                    workers.addOperation {
                        progressLock.lock()
                        let shouldSkip = installError != nil
                        progressLock.unlock()
                        if shouldSkip { return }
                        do {
                            guard self.fileSystem.createDirectory(atPath: workerTemp) else { throw BundleStorageError.directoryCreationFailed }
                            let outcome = try self.downloadManifestAsset(
                                assetPath: assetPath, expectedAsset: expectedAsset, changedAsset: descriptor,
                                currentBundleId: currentBundleId, currentBundleDir: currentBundleDir,
                                builtInBasePath: builtInPatchBases[assetPath], fileResolver: fileResolver,
                                destinationPath: destinationPath, tempDirectory: workerTemp, progressFile: progressFile,
                                progressHandler: { payload in
                                    progressLock.lock()
                                    defer { progressLock.unlock() }
                                    if let snapshot = payload.details?.files.first,
                                       let index = diffFiles.firstIndex(where: { $0.path == assetPath }) {
                                        diffFiles[index] = snapshot
                                    }
                                    self.emitDiffProgress(progressHandler: progressHandler, phase: "downloading", files: diffFiles)
                                }
                            )
                            progressLock.lock()
                            installOutcomes.append(outcome)
                            progressLock.unlock()
                        } catch {
                            progressLock.lock()
                            // A file proven bad outranks another worker's
                            // failure, so the bundle is remembered either way.
                            let rejectsArtifact = (error as? UpdateFailureError)?.rejectsArtifact == true
                            let keptRejects = (installError as? UpdateFailureError)?.rejectsArtifact == true
                            if installError == nil || (rejectsArtifact && !keptRejects) { installError = error }
                            progressLock.unlock()
                        }
                    }
                }
                // Join all workers before cleaning scratch files, even after a failure.
                workers.waitUntilAllOperationsAreFinished()
                if let installError { throw installError }
                for outcome in installOutcomes {
                    switch outcome {
                    case .patched:
                        patchedFiles = true
                    case .downloaded(let patchFallback):
                        patchFallbacks = patchFallbacks || patchFallback
                    }
                }
            }

            self.emitDiffProgress(
                progressHandler: progressHandler,
                phase: "finalizing",
                files: diffFiles
            )

            installs.setPhase(.staging)
            let manifestDestination = (tmpDir as NSString).appendingPathComponent("manifest.json")
            try copyVerifiedManifest(from: tempManifestPath, to: manifestDestination)

            switch self.findBundleFile(in: tmpDir, expectedBundleId: bundleId) {
            case .success(let maybeBundlePath):
                guard let bundlePathInTmp = maybeBundlePath else {
                    // No single platform bundle file. When the verified
                    // manifest itself names none, or several, it is at fault;
                    // otherwise a local read failed.
                    throw UpdateFailureError(
                        underlying: BundleStorageError.invalidBundle,
                        failure: UpdateFailure.invalidResponse.with(resource: .manifest),
                        rejectsArtifact: targetManifest.entryFile == nil
                    )
                }

                let updatedMetadata = try promoteStagedBundle(
                    bundleId: bundleId,
                    selection: selection,
                    stagingDirectory: tmpDir,
                    finalDirectory: realDir,
                    bundlePathInStaging: bundlePathInTmp
                )
                directory.remove()
                self.scheduleCleanupOldBundles(
                    bundleIdsToKeep: [currentBundleId, updatedMetadata.stableBundleId, bundleId].compactMap { $0 }
                )
                progressHandler(UpdateProgressPayload(
                    progress: 1.0,
                    artifactType: "diff",
                    details: .init(
                        totalFilesCount: diffFiles.count,
                        completedFilesCount: diffFiles.filter { $0.status == "downloaded" }.count,
                        files: diffFiles
                    )
                ))
                let delivery: UpdateDelivery.Method =
                    archiveInstalled ? .archive : (patchedFiles ? .patch : .manifest)
                completion(.success(UpdateDelivery(method: delivery, patchFallback: patchFallbacks)))
            case .failure(let error):
                throw error
            }
        } catch {
            NSLog("[BundleStorage] Manifest-driven install failed: \(error.localizedDescription).")
            // Preserve staging for a hash-checked retry. Never trust its presence alone.
            directory.remove()
            completion(.failure(UpdateFailureError.classifying(
                error,
                during: failurePhase,
                resource: failureResource
            )))
        }
    }

    func markLaunchStarted(bundleId: String?) {
        // Unlike prepareLaunch, this can run while JavaScript stages a newer bundle.
        releaseStateLock.lock()
        defer { releaseStateLock.unlock() }
        guard let bundleId,
              var metadata = loadMetadataOrNull(),
              metadata.verificationPending,
              !metadata.launchInProgress,
              metadata.stagingBundleId == bundleId else {
            return
        }
        metadata.launchInProgress = true
        _ = saveMetadata(metadata)
    }

    @discardableResult
    func clearLaunchStarted(bundleId: String?) -> Bool {
        releaseStateLock.lock()
        defer { releaseStateLock.unlock() }
        guard let bundleId,
              var metadata = loadMetadataOrNull(),
              metadata.verificationPending,
              metadata.launchInProgress,
              metadata.stagingBundleId == bundleId else {
            return false
        }
        metadata.launchInProgress = false
        return saveMetadata(metadata)
    }

    func markLaunchCompleted(bundleId: String?) {
        // Before the guard: content from the built-in bundle (nil) also counts.
        readyInterruptedLaunchRetry(bundleId)
        // A Release selection can commit at the same time, from a native update
        // check or JavaScript; neither may save over the other's read.
        releaseStateLock.lock()
        defer { releaseStateLock.unlock() }
        guard let bundleId,
              var metadata = loadMetadataOrNull(),
              metadata.verificationPending,
              metadata.stagingBundleId == bundleId else {
            return
        }

        let pendingTransition = metadata.pendingTransition
        let pendingSelectionTransition = metadata.pendingSelectionTransition
        metadata.stableBundleId = nil
        metadata.stableSelection = nil
        metadata.verificationPending = false
        metadata.launchInProgress = false
        metadata.pendingTransition = nil
        metadata.pendingSelectionTransition = nil
        metadata.updatedAt = Date().timeIntervalSince1970 * 1000
        let _ = saveMetadata(metadata)
        saveLaunchReport(
            LaunchReport(
                status: .updateApplied,
                fromReleaseId: pendingSelectionTransition?.fromReleaseId,
                fromBundleId: pendingSelectionTransition?.fromBundleId ?? pendingTransition?.fromBundleId,
                toReleaseId: pendingSelectionTransition?.toReleaseId,
                toBundleId: pendingSelectionTransition?.toBundleId ?? pendingTransition?.toBundleId,
                updateStrategy: pendingTransition?.updateStrategy
            )
        )
    }

    func notifyAppReady() -> [String: Any] {
        // JavaScript reads on its own thread while first content verifies the
        // launch on the main thread. markLaunchCompleted saves the verified
        // metadata before the report, so a read between the two would answer a
        // final UNCHANGED; under the lock it sees both writes or neither.
        releaseStateLock.lock()
        defer { releaseStateLock.unlock() }
        guard let report = loadLaunchReport() else {
            if let launchedBundleId = pendingLaunchBundleId,
               let metadata = loadMetadataOrNull(),
               metadata.verificationPending,
               metadata.stagingBundleId == launchedBundleId {
                return ["status": "PENDING"]
            }
            return ["status": LaunchReportStatus.unchanged.rawValue]
        }

        var result: [String: Any] = ["status": report.status.rawValue]
        if let fromReleaseId = report.fromReleaseId {
            result["fromReleaseId"] = fromReleaseId
        }
        if let fromBundleId = report.fromBundleId {
            result["fromBundleId"] = fromBundleId
        }
        if let toBundleId = report.toBundleId {
            result["toBundleId"] = toBundleId
        }
        if let toReleaseId = report.toReleaseId {
            result["toReleaseId"] = toReleaseId
        }
        if let updateStrategy = report.updateStrategy {
            result["updateStrategy"] = updateStrategy.rawValue
        }
        return result
    }

    /**
     * Returns the bundles this device refuses to install: crash history, a
     * bundle waiting for its retry until a process that may retry it, and
     * bundles whose files were refused. Every update check excludes these.
     * @return The crashed history object
     */
    func getCrashHistory() -> CrashedHistory {
        crashedHistoryLock.lock()
        defer { crashedHistoryLock.unlock() }
        var history = loadCrashedHistory()
        if let interrupted = history.interruptedLaunch,
           !interrupted.retryReady || interrupted.bundleId == retryHeldBundleId,
           !history.contains(interrupted.bundleId) {
            history.bundles.append(CrashedBundleEntry(bundleId: interrupted.bundleId))
        }
        // Only this build's verification refused them: another build, with its
        // own key and checks, decides again.
        // A refusal lasts a day: a release refused for bytes that didn't arrive
        // as stored is offered again.
        for rejected in history.activeRejections(nativeBuildId: builtInBundleIdProvider(), now: nowMs())
        where !history.contains(rejected.bundleId) {
            history.bundles.append(CrashedBundleEntry(bundleId: rejected.bundleId, crashedAt: rejected.rejectedAt))
        }
        return history
    }

    private func isBundleRejected(_ bundleId: String) -> Bool {
        crashedHistoryLock.lock()
        defer { crashedHistoryLock.unlock() }
        let history = loadCrashedHistory()
        return history.isRejected(bundleId, nativeBuildId: builtInBundleIdProvider(), now: nowMs()) && !history.contains(bundleId)
    }

    /// Remembers that `bundleId`'s files proved bad, so no update check
    /// selects it again. The bundle this device runs or keeps is never
    /// recorded: an active bundle that checks exclude would send the device to
    /// the built-in bundle.
    private func recordRejectedBundle(_ bundleId: String) {
        let metadata = loadMetadataOrNull()
        guard bundleId != getCachedBundleId(),
              bundleId != metadata?.stableBundleId,
              bundleId != metadata?.stagingBundleId else {
            return
        }
        crashedHistoryLock.lock()
        defer { crashedHistoryLock.unlock() }
        var history = loadCrashedHistory()
        history.addRejectedBundle(bundleId, nativeBuildId: builtInBundleIdProvider(), now: nowMs())
        _ = saveCrashedHistory(history)
        NSLog("[BundleStorage] Bundle '\(bundleId)' failed verification; it will not be downloaded again")
    }

    /**
     * Clears the crashed bundle history.
     * @return true if clearing was successful
     */
    func clearCrashHistory() -> Bool {
        crashedHistoryLock.lock()
        defer { crashedHistoryLock.unlock() }
        var history = loadCrashedHistory()
        history.clear()
        retryHeldBundleId = nil
        return saveCrashedHistory(history)
    }

    /// A crash, or a second unfinished launch of the same bundle, adds the bundle
    /// to crash history. A first unfinished launch cannot tell a hang from a user
    /// leaving early, so it leaves the bundle one retry instead.
    private func recordFailedLaunch(_ bundleId: String, unfinishedLaunch: Bool) {
        crashedHistoryLock.lock()
        defer { crashedHistoryLock.unlock() }
        var history = loadCrashedHistory()
        let interrupted = history.interruptedLaunch
        if unfinishedLaunch, interrupted?.bundleId != bundleId {
            NSLog("[BundleStorage] Launch of \(bundleId) ended before first content; it gets one retry")
            history.interruptedLaunch = InterruptedLaunch(bundleId: bundleId)
            retryHeldBundleId = bundleId
        } else {
            history.addEntry(bundleId)
            if interrupted?.bundleId == bundleId {
                history.interruptedLaunch = nil
            }
        }
        _ = saveCrashedHistory(history)
    }

    /// First content appeared, so the app works again. A bundle waiting for its
    /// retry may be installed from the next process on. This process keeps
    /// refusing it, so the session that recovered never reloads into it. Content
    /// from that bundle verifies it.
    private func readyInterruptedLaunchRetry(_ currentBundleId: String?) {
        crashedHistoryLock.lock()
        defer { crashedHistoryLock.unlock() }
        var history = loadCrashedHistory()
        guard let interrupted = history.interruptedLaunch else {
            return
        }
        if interrupted.bundleId == currentBundleId {
            history.interruptedLaunch = nil
        } else if interrupted.retryReady {
            return
        } else {
            history.interruptedLaunch?.retryReady = true
            retryHeldBundleId = interrupted.bundleId
        }
        _ = saveCrashedHistory(history)
    }

    func getInstallId() -> String {
        loadOrCreateInstallIdentity().installId
    }

    /**
     * Gets the base URL for the current active bundle directory
     * Returns the file:// URL to the bundle directory without trailing slash
     */
    func getBaseURL() -> String {
        if let bundleId = getActiveBundleId() {
            if case .success(let storeDir) = bundleStoreDir() {
                let bundleDir = (storeDir as NSString).appendingPathComponent(bundleId)
                if fileSystem.fileExists(atPath: bundleDir) {
                    return "file://\(bundleDir)"
                }
            }
        }

        return ""
    }

    func getBaseURL(forBundleId bundleId: String?) -> String {
        guard let bundleId = bundleId?.trimmingCharacters(in: .whitespacesAndNewlines),
              !bundleId.isEmpty,
              case .success(let storeDir) = bundleStoreDir() else {
            return ""
        }

        let bundleDir = (storeDir as NSString).appendingPathComponent(bundleId)
        guard fileSystem.fileExists(atPath: bundleDir) else {
            return ""
        }

        return "file://\(bundleDir)"
    }

    func getBundleId() -> String? {
        return getActiveBundleMetadataSnapshot()?.bundleId
    }

    func readAsset(path: String, bundleId: String?, embedded: Bundle) throws -> Data {
        guard FileUtilities.normalizedRelativePath(from: path) == path else { throw CocoaError(.fileReadInvalidFileName) }
        let root: URL
        if let bundleId {
            guard case .success(let store) = bundleStoreDir() else { throw CocoaError(.fileNoSuchFile) }
            root = URL(fileURLWithPath: store, isDirectory: true).appendingPathComponent(bundleId, isDirectory: true)
            guard let manifest = readManifest(in: root.path).flatMap(parseBundleManifest(from:)),
                  manifest.bundleId == bundleId, manifest.assets[path] != nil else { throw CocoaError(.fileNoSuchFile) }
        } else {
            guard path.hasPrefix("assets/"), let resources = embedded.resourceURL else { throw CocoaError(.fileNoSuchFile) }
            root = resources
        }
        let url = root.appendingPathComponent(path).resolvingSymlinksInPath().standardizedFileURL
        guard url.path.hasPrefix(root.resolvingSymlinksInPath().standardizedFileURL.path + "/") else { throw CocoaError(.fileReadNoPermission) }
        return try Data(contentsOf: url)
    }

    func getManifest() -> ManifestAssets {
        return getActiveBundleMetadataSnapshot()?.manifest ?? [:]
    }

    func getManifest(forBundleId bundleId: String?) -> ManifestAssets {
        return getBundleMetadataSnapshot(bundleId: bundleId)?.manifest ?? [:]
    }

    func resetChannelIfSelectionCurrent(
        catalogId: String,
        scopeKey: String,
        generation: Int64,
        catalogHash: String,
        channel: String,
        selectionContextHash: String
    ) -> Result<Bool, Error> {
        // The catalog checks take the same recursive lock, so none accepts a
        // newer catalog between this check and the reset.
        releaseStateLock.lock()
        defer { releaseStateLock.unlock() }
        guard isReleaseSelectionCurrent(
            catalogId: catalogId,
            scopeKey: scopeKey,
            generation: generation,
            catalogHash: catalogHash,
            channel: channel,
            selectionContextHash: selectionContextHash
        ) else {
            return .success(false)
        }
        return resetChannel()
    }

    func resetChannel() -> Result<Bool, Error> {
        releaseStateLock.lock()
        defer { releaseStateLock.unlock() }
        guard case .success = setBundleURL(localPath: nil) else {
            return .failure(BundleStorageError.unknown(nil))
        }

        var clearedMetadata = loadMetadataOrNull() ?? BundleMetadata(isolationKey: isolationKey)
        clearedMetadata.stableBundleId = nil
        clearedMetadata.stagingBundleId = nil
        clearedMetadata.stableSelection = nil
        clearedMetadata.stagingSelection = nil
        clearedMetadata.verificationPending = false
        clearedMetadata.pendingTransition = nil
        clearedMetadata.pendingSelectionTransition = nil
        // Selections made before the reset no longer stage; the high-water
        // marks stay, so an older catalog is still refused.
        clearedMetadata.currentSelectionContexts = [:]
        clearedMetadata.updatedAt = Date().timeIntervalSince1970 * 1000

        guard saveMetadata(clearedMetadata) else {
            return .failure(BundleStorageError.unknown(nil))
        }

        saveLaunchReport(nil)

        guard case .success(let storeDir) = bundleStoreDir() else {
            return .failure(BundleStorageError.unknown(nil))
        }

        do {
            try removeDownloadedBundles(in: storeDir)
            return .success(true)
        } catch {
            return .failure(BundleStorageError.moveOperationFailed(error))
        }
    }

    /// Removes every downloaded bundle once the selection no longer names any,
    /// after a channel reset or a built-in commit. The running JavaScript still
    /// loads its own bundle's files, such as images, until the runtime
    /// reloads, so that one stays, named in retainedBundleFilename for the next
    /// launch to remove. Each entry goes on its own: one that fails doesn't
    /// stop the rest, and the first failure is thrown once every entry was
    /// tried. Called under releaseStateLock.
    private func removeDownloadedBundles(in storeDir: String) throws {
        var firstError: Error?
        for item in try fileSystem.contentsOfDirectory(atPath: storeDir) {
            if protectedBundleStoreEntries.contains(item)
                || item.hasSuffix(".install-backup")
                || item.hasSuffix(".tmp") {
                continue
            }
            do {
                if item == runningBundleId {
                    let marker = (storeDir as NSString).appendingPathComponent(Self.retainedBundleFilename)
                    try Data(item.utf8).write(to: URL(fileURLWithPath: marker), options: .atomic)
                    continue
                }

                let bundlePath = (storeDir as NSString).appendingPathComponent(item)
                if fileSystem.fileExists(atPath: bundlePath) {
                    try fileSystem.removeItem(atPath: bundlePath)
                }
            } catch {
                let nsError = error as NSError
                let isNotFound = (nsError.domain == NSCocoaErrorDomain && nsError.code == NSFileNoSuchFileError)
                    || (nsError.domain == NSPOSIXErrorDomain && nsError.code == Int(ENOENT))
                if isNotFound {
                    continue
                }
                NSLog("[BundleStorage] Failed to remove bundle store entry \(item): \(error)")
                firstError = firstError ?? error
            }
        }
        if let firstError {
            throw firstError
        }
    }
}

// Helper to get the associated error from a Result, if it's a failure
extension Result {
    var failureError: Failure? {
        guard case .failure(let error) = self else { return nil }
        return error
    }
}
