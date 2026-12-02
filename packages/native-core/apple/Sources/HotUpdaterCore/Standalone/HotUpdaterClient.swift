import Foundation

/// An app-owned native runtime. Keep one client for the process and call
/// launchURL once before starting the runtime, then confirm its first content.
public final class HotUpdaterClient: @unchecked Sendable {
    private let host: RuntimeUpdateHost
    private let checker: NativeUpdateChecker
    private let options: HotUpdaterOptions

    /// `artifactEntryPath` is the path in the update manifest, independent of the embedded resource's name.
    public init(options: HotUpdaterOptions, builtInBundleId: UUID, artifactEntryPath: String = "index.ios.bundle") throws {
        _ = try NativeUpdateChecker.validatedBaseURL(options.baseURL)
        self.options = options
        host = try RuntimeUpdateHost(options: options, builtInBundleId: builtInBundleId, artifactEntryPath: artifactEntryPath)
        checker = NativeUpdateChecker(host: host)
    }

    @MainActor public func launchURL(embedded: URL) -> URL {
        host.launchURL(embedded: embedded)
    }

    @MainActor public func markLaunchCompleted() {
        host.markLaunchCompleted()
    }

    /// Clears the staged selection and restores the build-time channel for future checks.
    public func resetChannel() async -> Bool {
        await checker.resetChannel()
    }

    public func checkForUpdate(_ check: HotUpdaterCheckOptions) async throws -> HotUpdaterUpdate? {
        try await checker.checkForUpdate(NativeCheckRequest(options, check))
    }
}

private final class RuntimeUpdateHost: NativeUpdateHost {
    let minBundleId: String
    var appVersion: String? { HotUpdaterInstanceEnvironment.appVersion }

    private let storage: BundleFileStorageService
    private let environment: HotUpdaterInstanceEnvironment
    private let cache: ReleaseCatalogCacheService
    private let cohorts = CohortService()
    private let lock = LaunchPreparationLock()
    private var launch: LaunchSelection?

    init(options: HotUpdaterOptions, builtInBundleId: UUID, artifactEntryPath: String) throws {
        let config = RuntimeConfiguration(bundle: options.bundle, overrides: .init(
            fingerprintHash: options.fingerprintHash, publicKey: options.publicKey, channel: options.channel
        ))
        let instance = try HotUpdaterInstanceEnvironment(options: options, config: config)
        environment = instance
        let floor = builtInBundleId.uuidString.lowercased()
        minBundleId = floor
        let files = FileManagerService()
        let preferences = VersionedPreferencesService()
        let key = instance.isolationKey(appVersion: HotUpdaterInstanceEnvironment.appVersion, minBundleId: floor)
        preferences.configure(isolationKey: key)
        storage = BundleFileStorageService(
            fileSystem: files,
            downloadService: URLSessionDownloadService(backgroundSessionIdentifier: instance.backgroundSessionIdentifier),
            preferences: preferences, isolationKey: key, instance: instance, builtInBundleIdProvider: { floor },
            artifactEntry: ArtifactEntry(path: artifactEntryPath)
        )
        cache = ReleaseCatalogCacheService(rootDirectory: instance.releaseCatalogCacheDirectory(in: files))
    }

    func launchURL(embedded: URL) -> URL {
        lock.withLock {
            let selected = launch ?? storage.prepareLaunch(bundle: environment.bundle, pendingRecovery: nil, embedded: embedded)
            launch = selected
            storage.markLaunchStarted(bundleId: selected.launchedBundleId)
            return selected.launchedBundleId == nil ? embedded : selected.bundleURL ?? embedded
        }
    }

    func markLaunchCompleted() {
        lock.withLock {
            if let launch { storage.markLaunchCompleted(bundleId: launch.launchedBundleId) }
        }
    }

    func bundleId() -> String? {
        lock.withLock {
            if let launch { return launch.launchedBundleId }
            storage.settlePreviousLaunch { nil }
            return storage.peekLaunchBundleId()
        }
    }

    func defaultChannel() -> String { environment.defaultChannel() }
    func channel() -> String {
        (activeUpdateState()["activeSelection"] as? [String: Any])?["channel"] as? String ?? defaultChannel()
    }
    func cohort() -> String { cohorts.getCohort() }
    func fingerprintHash() -> String? { environment.fingerprintHash() }
    func crashHistory() -> [String] { storage.getCrashHistory().bundles.map { $0.bundleId } }
    func activeUpdateState() -> [String: Any] { storage.getActiveUpdateState() }

    func acceptReleaseCatalog(_ params: [String: Any]) -> Bool {
        guard let g = ReleaseSelectionGuardParams(params) else { return false }
        return storage.acceptReleaseCatalog(catalogId: g.catalogId, scopeKey: g.scopeKey, generation: g.generation,
                                            catalogHash: g.catalogHash, channel: g.channel, selectionContextHash: g.selectionContextHash)
    }

    func isReleaseSelectionCurrent(_ params: [String: Any]) -> Bool {
        guard let g = ReleaseSelectionGuardParams(params) else { return false }
        return storage.isReleaseSelectionCurrent(catalogId: g.catalogId, scopeKey: g.scopeKey, generation: g.generation,
                                                 catalogHash: g.catalogHash, channel: g.channel, selectionContextHash: g.selectionContextHash)
    }

    func commitReleaseSelection(_ params: [String: Any]) async throws -> Bool {
        guard let data = params["selection"] as? [String: Any], let selection = ArtifactStageRequest.parseSelection(data) else {
            throw NativeUpdateCheckError.hotUpdater("Invalid release selection")
        }
        return lock.commitReleaseSelection(selection, in: storage) {}
    }

    func updateBundle(_ params: [String: Any], onFilesResponse: ((Int, String?) -> Void)?,
                      progress: @escaping (Double) -> Void) async throws -> Any? {
        var rejection: NativeUpdateRejection?
        guard let request = ArtifactStageRequest.parse(params, protocolV2: params["filesUrl"] != nil, onFilesResponse: onFilesResponse,
                                                       reject: { rejection = NativeUpdateRejection(code: $0, message: $1, userInfo: $2.userInfo) }) else {
            throw rejection ?? NativeUpdateCheckError.hotUpdater("Invalid artifact")
        }
        let delivery: UpdateDelivery = try await withCheckedThrowingContinuation { continuation in
            storage.updateBundle(bundleId: request.bundleId, manifestUrl: request.manifestUrl, manifestFileHash: request.manifestFileHash,
                                 archiveUrl: request.archiveUrl, assets: request.assets, fileResolver: request.fileResolver,
                                 selection: request.selection, progressHandler: { progress($0.progress) }) { result in
                continuation.resume(with: result)
            }
        }
        return delivery.dictionary
    }

    func resetChannel() async -> Bool { (try? lock.resetChannel(in: storage) {}.get()) ?? false }
    func resetChannelIfSelectionCurrent(_ params: [String: Any]) async -> Bool {
        guard let g = ReleaseSelectionGuardParams(params) else { return false }
        return (try? lock.resetChannelIfSelectionCurrent(g, in: storage) {}.get()) ?? false
    }
    func releaseCatalogCache(_ partition: String) -> String? { cache.get(partition: partition) }
    func setReleaseCatalogCache(_ partition: String, value: String) -> Bool { cache.set(partition: partition, value: value) }
    func removeReleaseCatalogCache(_ partition: String) { _ = cache.remove(partition: partition) }
}
