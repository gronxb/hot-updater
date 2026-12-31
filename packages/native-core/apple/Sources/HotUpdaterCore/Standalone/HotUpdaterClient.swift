import Foundation

/// State read from the native selection and persisted receipts for this client.
public struct HotUpdaterRuntimeState: Sendable {
    public let bundleId: String
    public let minBundleId: String
    public let releaseId: String?
    public let releaseLabel: Int64?
    public let activeReleaseId: String?
    public let channel: String
    public let defaultChannel: String
    public let cohort: String
    public let appVersion: String?
    public let fingerprintHash: String?
    public let launchStatus: String
    public let crashHistory: [String]
}

/// An app-owned native runtime. Keep one client for the process and call
/// launchURL once before starting the runtime, then confirm its first content.
public final class HotUpdaterClient: @unchecked Sendable {
    private let host: RuntimeUpdateHost
    private let checker: NativeUpdateChecker
    public let options: HotUpdaterOptions

    /// Runtime SDKs supply their adapter's OTA entry independently of the embedded resource.
    /// Legacy: existing host initializers retain the original default entry.
    public init(options: HotUpdaterOptions, builtInBundleId: UUID, artifactEntryPath: String = "index.ios.bundle") throws {
        // Empty when the app's JavaScript supplies the server with each check.
        if !options.baseURL.isEmpty { _ = try NativeUpdateChecker.validatedBaseURL(options.baseURL) }
        self.options = options
        host = try RuntimeUpdateHost(options: options, builtInBundleId: builtInBundleId, artifactEntryPath: artifactEntryPath)
        checker = NativeUpdateChecker(host: host)
        host.configureRecovery(checker, options: options)
    }

    @MainActor public func launchURL(embedded: URL) -> URL {
        host.launchURL(embedded: embedded)
    }

    /// Select once for each new JavaScript runtime, including in-process reloads.
    @MainActor public func beginRuntime(embedded: URL, verifiesContent: Bool = true) -> URL {
        host.launchURL(embedded: embedded, newRuntime: true, verifiesContent: verifiesContent)
    }

    /// Release crash attribution when the host permanently disposes this runtime.
    @MainActor public func endRuntime() { host.endRuntime() }

    /// Call only when the native loader failed to run this file. A true result
    /// permits one fresh runtime to load the release selected by the next beginRuntime.
    @MainActor public func rejectFailedLaunch(_ failedURL: URL) -> Bool {
        host.rejectFailedLaunch(failedURL)
    }

    /// Force-recovers the client state to the embedded bundle when the host
    /// falls back directly to embedded after an unbootable OTA launch.
    @MainActor public func recoverToEmbedded(embedded: URL, verifiesContent: Bool = true) -> URL {
        host.recoverToEmbedded(embedded: embedded, verifiesContent: verifiesContent)
    }

    @MainActor public func markLaunchCompleted() {
        host.markLaunchCompleted()
    }

    /// Clears the staged selection and restores the build-time channel for future checks.
    public func resetChannel() async -> Bool {
        await checker.resetChannel()
    }

    public var installId: String { host.installId }
    public func storageItem(_ key: String) -> String? { host.storageItem(key) }
    public func setStorageItem(_ key: String, value: String?) { host.setStorageItem(key, value: value) }
    public func launchReport() -> [String: Any] { host.launchReport() }
    public func getInstallProgress() -> String? { host.getInstallProgress() }
    public func getLastInstallReport() -> String? { host.getLastInstallReport() }
    public func takeUpdateEvents() -> String? {
        NativeUpdateEvents.take(from: host, build: NativeUpdateEvents.build(
            appVersion: host.appVersion, minBundleId: host.minBundleId, cohort: host.cohort()))
    }

    public func readAsset(_ path: String) throws -> Data { try host.readAsset(path) }

    public func runtimeState() -> HotUpdaterRuntimeState {
        host.runtimeState()
    }

    /// The running bundle's manifest.json, empty before the runtime launches.
    public func manifest() -> [String: Any] { host.manifest() }

    /// The next launch's selection, the last stable one, and whether the next launch awaits verification.
    public func activeUpdateState() -> [String: Any] { host.activeUpdateState() }

    public func setCohort(_ value: String) throws {
        host.setCohort(try NativeUpdateChecker.normalizeAndValidateCohort(value))
    }

    /// Lets the bundles in the crash history install again.
    public func clearCrashHistory() -> Bool { host.clearCrashHistory() }

    public func checkForUpdate(_ check: HotUpdaterCheckOptions) async throws -> HotUpdaterUpdate? {
        try await checker.checkForUpdate(NativeCheckRequest(options, check))
    }
}

private final class RuntimeUpdateHost: QueuedNativeUpdateHost {
    let minBundleId: String
    var appVersion: String? { HotUpdaterInstanceEnvironment.appVersion }

    private let pluginStorage: KeyValueStorageService
    var installId: String { storage.getInstallId() }
    func storageItem(_ key: String) -> String? { pluginStorage.getItem(key) }
    func setStorageItem(_ key: String, value: String?) { pluginStorage.setItem(key, value: value) }
    func launchReport() -> [String: Any] { storage.notifyAppReady() }
    func getInstallProgress() -> String? { storage.getInstallProgress() }
    func getLastInstallReport() -> String? { storage.getLastInstallReport() }
    private let storage: BundleFileStorageService
    private let environment: HotUpdaterInstanceEnvironment
    private let cache: ReleaseCatalogCacheService
    private let cohorts = CohortService()
    private let lock = LaunchPreparationLock()
    private var launch: LaunchSelection?
    private var visibleLaunch = false
    private var firstContentShown = false
    private let crashWatch: RuntimeCrashMonitor
    private var recovery: HotUpdaterPostCrashUpdateCheck?

    private static let recoveryRequestKey = "hot-updater/runtime-recovery-request"
    private static let recoveryStrategyKey = "hot-updater/runtime-recovery-strategy"
    private static let recoveryServerKey = "hot-updater/runtime-recovery-server"
    /// The native target of the last check, with the build it ran on: only
    /// that build checks after a crash with it.
    private static let recoveryCompatibilityStorageKey = "hot-updater/runtime-recovery-compatibility-key"

    private var nativeBaseURL = ""

    func configureRecovery(_ checker: NativeUpdateChecker, options: HotUpdaterOptions) {
        // A UI launch starts recovery. Keep the strategy on disk and use the current
        // native host's credentials and server, which may change with a binary upgrade.
        // The server a JavaScript check named instead, such as HotUpdater.init's, is kept
        // with its headers and wins, and a host without a server has only that one.
        nativeBaseURL = options.baseURL
        recovery = HotUpdaterPostCrashUpdateCheck(
            storage: pluginStorage,
            pendingBuild: minBundleId,
            whenShown: { $0() },
            readRequest: { [pluginStorage, minBundleId] in
                if let raw = pluginStorage.getItem(Self.recoveryRequestKey)?.data(using: .utf8),
                   let json = try? JSONSerialization.jsonObject(with: raw) as? [String: Any],
                   let strategyName = json["updateStrategy"] as? String {
                    let strategy: RuntimeUpdateStrategy
                    switch strategyName {
                    case "appVersion": strategy = .appVersion
                    case "fingerprint": strategy = .fingerprint
                    default: return nil
                    }
                    let nativeCompatibilityKey: String? =
                        (json["build"] as? String) == minBundleId
                            ? (json["nativeCompatibilityKey"] as? String)
                            : nil
                    if let server = json["server"] as? [String: Any],
                       let baseURL = server["baseURL"] as? String {
                        return NativeCheckRequest(
                            baseURL: baseURL,
                            updateStrategy: strategy,
                            requestHeaders: server["requestHeaders"] as? [String: String] ?? [:],
                            requestTimeout: server["requestTimeout"] as? TimeInterval ?? options.requestTimeout,
                            nativeCompatibilityKey: nativeCompatibilityKey
                        )
                    }
                    if options.baseURL.isEmpty { return nil }
                    return NativeCheckRequest(options, HotUpdaterCheckOptions(updateStrategy: strategy, nativeCompatibilityKey: nativeCompatibilityKey))
                }

                let nativeCompatibilityKey = pluginStorage.getItem(Self.recoveryCompatibilityStorageKey)
                    .flatMap { $0.data(using: .utf8) }
                    .flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: String] }
                    .flatMap { $0["build"] == minBundleId ? $0["nativeCompatibilityKey"] : nil }
                let strategy: RuntimeUpdateStrategy
                switch pluginStorage.getItem(Self.recoveryStrategyKey) {
                case "appVersion": strategy = .appVersion
                case "fingerprint": strategy = .fingerprint
                default: return nil
                }
                guard let json = pluginStorage.getItem(Self.recoveryServerKey)?.data(using: .utf8),
                      let server = try? JSONSerialization.jsonObject(with: json) as? [String: Any],
                      let baseURL = server["baseURL"] as? String else {
                    if options.baseURL.isEmpty { return nil }
                    return NativeCheckRequest(options, HotUpdaterCheckOptions(updateStrategy: strategy, nativeCompatibilityKey: nativeCompatibilityKey))
                }
                return NativeCheckRequest(
                    baseURL: baseURL,
                    updateStrategy: strategy,
                    requestHeaders: server["requestHeaders"] as? [String: String] ?? [:],
                    requestTimeout: server["requestTimeout"] as? TimeInterval ?? options.requestTimeout,
                    nativeCompatibilityKey: nativeCompatibilityKey
                )
            },
            check: { [weak checker] request in
                guard let update = try await checker?.checkForUpdate(request) else { return .noUpdate }
                return try await update.updateBundle() ? .staged(bundleId: update.bundleId) : .superseded
            }
        )
    }

    func recordRecoveryRequest(_ request: NativeCheckRequest) {
        var payload: [String: Any] = [
            "updateStrategy": request.updateStrategy.name,
            "build": minBundleId,
        ]
        if let nativeCompatibilityKey = request.nativeCompatibilityKey {
            payload["nativeCompatibilityKey"] = nativeCompatibilityKey
        }
        if request.baseURL != nativeBaseURL {
            payload["server"] = [
                "baseURL": request.baseURL,
                "requestHeaders": request.requestHeaders,
                "requestTimeout": request.requestTimeout,
            ]
        }
        if let json = try? JSONSerialization.data(withJSONObject: payload) {
            setStorageItem(Self.recoveryRequestKey, value: String(decoding: json, as: UTF8.self))
        }
    }

    private func consumeCrash() -> PendingCrashRecovery? { recovery?.consumeMarker(crashWatch.consume) }


    init(options: HotUpdaterOptions, builtInBundleId: UUID, artifactEntryPath: String) throws {
        let config = RuntimeConfiguration(bundle: options.bundle, overrides: .init(
            fingerprintHash: options.fingerprintHash ?? RuntimeConfiguration.infoValue(forKey: "HOT_UPDATER_FINGERPRINT_HASH", bundle: options.bundle),
            publicKey: options.publicKey, channel: options.channel
        ))
        let instance = try HotUpdaterInstanceEnvironment(options: options, config: config)
        environment = instance
        let floor = builtInBundleId.uuidString.lowercased()
        minBundleId = floor
        let files = FileManagerService()
        crashWatch = RuntimeCrashMonitor(marker: HotUpdaterCrashMarker.url(for: instance, documentsPath: files.documentsPath()), build: floor)
        pluginStorage = KeyValueStorageService(directory: instance.keyValueStorageDirectory(in: files))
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

    func launchURL(embedded: URL, newRuntime: Bool = false, verifiesContent: Bool = true) -> URL {
        let result = lock.withLock {
            if newRuntime {
                launch = nil
                visibleLaunch = false
                firstContentShown = false
                crashWatch.disarm()
            }
            let selected = launch ?? storage.prepareLaunch(bundle: environment.bundle, pendingRecovery: consumeCrash(), embedded: embedded)
            launch = selected
            if verifiesContent && !visibleLaunch {
                storage.markLaunchStarted(bundleId: selected.launchedBundleId)
                crashWatch.arm(selected.launchedBundleId, shouldRollback: selected.shouldRollbackOnCrash)
                visibleLaunch = true
            }
            return selected.launchedBundleId == nil ? embedded : selected.bundleURL ?? embedded
        }
        if verifiesContent { recovery?.startIfNeeded() }
        return result
    }

    func endRuntime() {
        lock.withLock {
            if visibleLaunch, !firstContentShown, let launch {
                _ = storage.clearLaunchStarted(bundleId: launch.launchedBundleId)
            }
            crashWatch.disarm()
            visibleLaunch = false
            firstContentShown = false
            launch = nil
        }
    }

    func rejectFailedLaunch(_ url: URL) -> Bool {
        lock.withLock {
            guard visibleLaunch, !firstContentShown, let failed = launch,
                  failed.shouldRollbackOnCrash, let id = failed.launchedBundleId,
                  failed.bundleURL?.standardizedFileURL == url.standardizedFileURL,
                  crashWatch.reject(id) else { return false }
            launch = nil
            visibleLaunch = false
            crashWatch.disarm()
            return true
        }
    }

    func recoverToEmbedded(embedded: URL, verifiesContent: Bool = true) -> URL {
        lock.withLock {
            let failedId = launch?.launchedBundleId
            crashWatch.disarm()
            let selection = storage.recoverToEmbedded(failedBundleId: failedId)
            launch = selection
            visibleLaunch = verifiesContent
            firstContentShown = false
            if verifiesContent {
                storage.markLaunchStarted(bundleId: nil)
                crashWatch.arm(nil, shouldRollback: false)
            }
        }
        if verifiesContent { recovery?.startIfNeeded() }
        return embedded
    }

    func markLaunchCompleted() {
        lock.withLock {
            guard visibleLaunch, !firstContentShown, let launch else { return }
            firstContentShown = true
            storage.markLaunchCompleted(bundleId: launch.launchedBundleId)
            crashWatch.arm(launch.launchedBundleId, shouldRollback: false)
        }
    }

    func bundleId() -> String? {
        lock.withLock {
            if let launch { return launch.launchedBundleId }
            storage.settlePreviousLaunch(pendingRecovery: consumeCrash)
            return storage.peekLaunchBundleId()
        }
    }

    func readAsset(_ path: String) throws -> Data {
        try lock.withLock {
            guard let launch else { throw CocoaError(.fileNoSuchFile) }
            return try storage.readAsset(path: path, bundleId: launch.launchedBundleId, embedded: environment.bundle)
        }
    }

    func manifest() -> [String: Any] {
        lock.withLock {
            guard let launch else { return [:] }
            return storage.getManifest(forBundleId: launch.launchedBundleId)
        }
    }

    func setCohort(_ cohort: String) { cohorts.setCohort(cohort) }

    func runtimeState() -> HotUpdaterRuntimeState {
        let bundle = bundleId()
        let state = activeUpdateState()
        let active = state["activeSelection"] as? [String: Any]
        let running = state["runningSelection"] as? [String: Any]
        let receipt = bundle != nil && running?["bundleId"] as? String == bundle ? running : nil
        let activeChannel = (active?["channel"] as? String).flatMap { $0.isEmpty ? nil : $0 }
        return HotUpdaterRuntimeState(
            bundleId: bundle ?? minBundleId, minBundleId: minBundleId,
            releaseId: receipt?["releaseId"] as? String, releaseLabel: releaseLabel(receipt?["label"]),
            activeReleaseId: active?["releaseId"] as? String,
            channel: activeChannel ?? defaultChannel(), defaultChannel: defaultChannel(),
            cohort: cohort(), appVersion: appVersion, fingerprintHash: fingerprintHash(),
            launchStatus: storage.notifyAppReady()["status"] as? String ?? "UNCHANGED",
            crashHistory: crashHistory()
        )
    }

    func defaultChannel() -> String { environment.defaultChannel() }
    func channel() -> String {
        let activeChannel = ((activeUpdateState()["activeSelection"] as? [String: Any])?["channel"] as? String)
            .flatMap { $0.isEmpty ? nil : $0 }
        return activeChannel ?? defaultChannel()
    }
    func cohort() -> String { cohorts.getCohort() }
    func fingerprintHash() -> String? { environment.fingerprintHash() }
    func crashHistory() -> [String] { storage.getCrashHistory().bundles.map { $0.bundleId } }
    func clearCrashHistory() -> Bool { storage.clearCrashHistory() }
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
                                 selection: request.selection, nativeCompatibilityKey: request.nativeCompatibilityKey,
                                 progressHandler: { progress($0.progress) }) { result in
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
