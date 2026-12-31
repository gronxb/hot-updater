public import HotUpdaterCore
internal import NitroModules
public import Foundation

/// The E2E app's client, which takes each launch's channel and signing key.
/// An app leaves the client to `HotUpdater.register()`, which reads Info.plist.
@_spi(Testing) public enum HotUpdaterBridge {
    public typealias Client = HotUpdaterClient

    private static let lock = NSLock()
    private static var client: HotUpdaterClient?
    @MainActor package static var reloadHandler: (@MainActor () -> Bool)?
    @MainActor package static var setManualLaunchConfirmationHandler: (@MainActor (Bool) -> Void)?
    @MainActor package static var confirmLaunchHandler: (@MainActor () -> Void)?

    /// Resolves the build's built-in bundle ID: an explicit UUID in Info.plist
    /// wins, Debug builds return the nil UUID (matching Android and React Native),
    /// and Release builds use the UUIDv7 generated at build time by
    /// `HotUpdaterMinBundleIdPlugin`.
    public static func builtInBundleId() -> UUID {
        if let value = Bundle.main.object(forInfoDictionaryKey: "HOT_UPDATER_MIN_BUNDLE_ID") as? String,
           let floor = UUID(uuidString: value.trimmingCharacters(in: .whitespacesAndNewlines)) {
            return floor
        }
        #if DEBUG
        return UUID(uuidString: "00000000-0000-0000-0000-000000000000")!
        #else
        let generated = (hotUpdaterBuildMinBundleId() as String)
            .trimmingCharacters(in: .whitespacesAndNewlines)
        if let floor = UUID(uuidString: generated) {
            return floor
        }
        preconditionFailure("HotUpdaterMinBundleIdPlugin produced an invalid UUIDv7: \(generated)")
        #endif
    }

    /// Resolves the build's native fingerprint hash: a non-empty Info.plist
    /// override wins, otherwise the hash generated at build time by
    /// `HotUpdaterFingerprintPlugin` is used.
    public static func builtInFingerprintHash() -> String? {
        if let value = Bundle.main.object(forInfoDictionaryKey: "HOT_UPDATER_FINGERPRINT_HASH") as? String {
            let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
            if !trimmed.isEmpty, !trimmed.hasPrefix("$(") {
                return trimmed
            }
        }
        let generated = (hotUpdaterBuildFingerprintHash() as String)
            .trimmingCharacters(in: .whitespacesAndNewlines)
        return generated.isEmpty ? nil : generated
    }

    fileprivate static func configuredClient() throws -> HotUpdaterClient {
        guard let client = processClient() else {
            throw RuntimeError("Cannot initialize the Hot Updater native client.")
        }
        return client
    }

    package static func processClient() -> HotUpdaterClient? {
        lock.lock()
        defer { lock.unlock() }
        if let client { return client }
        do {
            // JavaScript supplies the server with each check (HotUpdater.init).
            let created = try makeClient(builtInBundleId: builtInBundleId())
            self.client = created
            return created
        } catch {
            NSLog("[HotUpdater] Cannot create the update client: \(error)")
            return nil
        }
    }

    /// Create a client for the OTA layout emitted by nitroUI().
    public static func makeClient(options: HotUpdaterOptions, builtInBundleId: UUID) throws -> HotUpdaterClient {
        try HotUpdaterClient(options: options, builtInBundleId: builtInBundleId, artifactEntryPath: "index.ios.bundle")
    }

    /// Lets the QA host override its build settings without linking the core separately.
    public static func makeClient(builtInBundleId: UUID, channel: String? = nil, publicKey: String? = nil) throws -> Client {
        try makeClient(
            options: HotUpdaterOptions(
                baseURL: "",
                channel: channel,
                fingerprintHash: builtInFingerprintHash(),
                publicKey: publicKey
            ),
            builtInBundleId: builtInBundleId
        )
    }

    /// Register the process client before Nitro UI starts, to replace the one
    /// `HotUpdater.register()` creates from Info.plist.
    public static func configure(_ client: HotUpdaterClient) {
        lock.lock()
        defer { lock.unlock() }
        self.client = client
    }

    /// Asks Nitro UI for a new runtime, which resolves its bundle again.
    @MainActor fileprivate static func reload() throws {
        guard reloadHandler?() == true else {
            throw RuntimeError("HotUpdater OTA provider is not registered with a RuntimeReloadableAppDelegate.")
        }
    }

    @MainActor fileprivate static func setManualLaunchConfirmation(_ enabled: Bool) {
        setManualLaunchConfirmationHandler?(enabled)
    }

    @MainActor fileprivate static func confirmLaunch() {
        confirmLaunchHandler?()
    }
}

// Nitro converts a Swift error with String(describing:). The native client's
// LocalizedError and CustomNSError types carry their public reason in localizedDescription.
private func withUpdateError<T>(_ operation: () async throws -> T) async throws -> T {
    do { return try await operation() } catch { throw RuntimeError(error.localizedDescription) }
}

final class HybridUpdater: HybridUpdaterSpec {
    static func getPluginContext() throws -> String {
        let client = try HotUpdaterBridge.configuredClient()
        let state = client.runtimeState()
        var values: [String: Any] = [
            "baseURL": client.options.baseURL, "requestHeaders": client.options.requestHeaders,
            "requestTimeout": client.options.requestTimeout * 1000, "platform": "ios",
            "installId": client.installId, "minBundleId": state.minBundleId, "bundleId": state.bundleId,
            "channel": state.channel, "cohort": state.cohort, "launch": client.launchReport(),
        ]
        #if DEBUG
        values["isDebugBuild"] = true
        #else
        values["isDebugBuild"] = false
        #endif
        values["appVersion"] = state.appVersion
        values["fingerprintHash"] = state.fingerprintHash
        values["releaseId"] = state.releaseId
        values["activeReleaseId"] = state.activeReleaseId
        return String(decoding: try JSONSerialization.data(withJSONObject: values), as: UTF8.self)
    }

    static func getInstallProgress() throws -> String? {
        try HotUpdaterBridge.configuredClient().getInstallProgress()
    }

    static func getLastInstallReport() throws -> String? {
        try HotUpdaterBridge.configuredClient().getLastInstallReport()
    }

    static func getPluginStorageItem(key: String) throws -> String? {
        try HotUpdaterBridge.configuredClient().storageItem(key)
    }

    static func setPluginStorageItem(key: String, value: String?) throws {
        try HotUpdaterBridge.configuredClient().setStorageItem(key, value: value)
    }

    static func takePluginEvents() throws -> String? {
        try HotUpdaterBridge.configuredClient().takeUpdateEvents()
    }

    static func getRuntimeState() throws -> RuntimeState {
        let client = try HotUpdaterBridge.configuredClient()
        let state = client.runtimeState()
        return RuntimeState(
            bundleId: state.bundleId, minBundleId: state.minBundleId,
            releaseId: state.releaseId, releaseLabel: state.releaseLabel.map(Double.init),
            activeReleaseId: state.activeReleaseId, channel: state.channel, defaultChannel: state.defaultChannel,
            cohort: state.cohort, installId: client.installId, appVersion: state.appVersion,
            fingerprintHash: state.fingerprintHash, launchStatus: state.launchStatus, crashHistory: state.crashHistory
        )
    }

    static func getManifest() throws -> String {
        try json(HotUpdaterBridge.configuredClient().manifest())
    }

    static func getActiveUpdateState() throws -> String {
        try json(HotUpdaterBridge.configuredClient().activeUpdateState())
    }

    private static func json(_ value: [String: Any]) throws -> String {
        String(decoding: try JSONSerialization.data(withJSONObject: value), as: UTF8.self)
    }

    static func setCohort(value: String) throws {
        do { try HotUpdaterBridge.configuredClient().setCohort(value) } catch { throw RuntimeError(error.localizedDescription) }
    }

    static func clearCrashHistory() throws -> Bool {
        try HotUpdaterBridge.configuredClient().clearCrashHistory()
    }

    private static func onMain<T>(_ body: @MainActor () throws -> T) throws -> T {
        if Thread.isMainThread {
            return try MainActor.assumeIsolated(body)
        }
        return try DispatchQueue.main.sync {
            try MainActor.assumeIsolated(body)
        }
    }

    static func reload() throws {
        try onMain { try HotUpdaterBridge.reload() }
    }

    static func setManualLaunchConfirmation(enabled: Bool) throws {
        try onMain { HotUpdaterBridge.setManualLaunchConfirmation(enabled) }
    }

    static func confirmLaunch() throws {
        try onMain { HotUpdaterBridge.confirmLaunch() }
    }

    static func resetChannel() throws -> any Promise<Bool> {
        .async {
            let client = try HotUpdaterBridge.configuredClient()
            return await client.resetChannel()
        }
    }

    static func checkForUpdate(
        strategy: UpdateStrategy, nativeCompatibilityKey: String?, channel: String?,
        baseURL: String?, requestHeaders: String?, requestTimeout: Double?
    ) throws -> any Promise<(any HybridUpdateSpec)?> {
        try check(HotUpdaterCheckOptions(
            updateStrategy: strategy == .appversion ? .appVersion : .fingerprint, channel: channel,
            requestHeaders: requestHeaders.map { headers($0) } ?? [:], requestTimeout: requestTimeout.map { $0 / 1000 },
            baseURL: baseURL, nativeCompatibilityKey: nativeCompatibilityKey
        ))
    }

    private static func headers(_ json: String) -> [String: String] {
        (try? JSONSerialization.jsonObject(with: Data(json.utf8))) as? [String: String] ?? [:]
    }

    private static func check(_ options: HotUpdaterCheckOptions) throws -> any Promise<(any HybridUpdateSpec)?> {
        .async {
            let client = try HotUpdaterBridge.configuredClient()
            guard let update = try await withUpdateError({ try await client.checkForUpdate(options) }) else { return nil }
            return try HybridUpdate(update)
        }
    }
}

final class HybridUpdate: HybridUpdateSpec {
    private let update: HotUpdaterUpdate

    init(_ update: HotUpdaterUpdate) throws {
        self.update = update
        try super.init()
    }

    var id: String { update.id }
    var releaseId: String? { update.releaseId }
    var message: String? { update.message }
    var transitionKind: String { update.transitionKind }
    var shouldForceUpdate: Bool { update.shouldForceUpdate }
    var status: UpdateStatus { update.status == .update ? .update : .rollback }

    func updateBundle() throws -> any Promise<Bool> {
        .async { [update] in try await withUpdateError { try await update.updateBundle() } }
    }
}
