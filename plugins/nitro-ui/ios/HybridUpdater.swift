public import HotUpdaterCore
internal import NitroModules
public import Foundation

public enum HotUpdaterBridge {
    private static let lock = NSLock()
    private static var client: HotUpdaterClient?

    fileprivate static func configuredClient() throws -> HotUpdaterClient {
        lock.lock()
        defer { lock.unlock() }
        guard let client else { throw RuntimeError("Configure HotUpdaterBridge before starting Nitro UI.") }
        return client
    }

    /// Create a client for the OTA layout emitted by nitroUI().
    public static func makeClient(options: HotUpdaterOptions, builtInBundleId: UUID) throws -> HotUpdaterClient {
        try HotUpdaterClient(options: options, builtInBundleId: builtInBundleId, artifactEntryPath: "index.ios.bundle")
    }

    /// Register the process client used by the release loader before starting JS.
    public static func configure(_ client: HotUpdaterClient) {
        lock.lock()
        defer { lock.unlock() }
        self.client = client
    }
}

// Nitro converts a Swift error with String(describing:). The native client's
// LocalizedError and CustomNSError types carry their public reason in localizedDescription.
private func withUpdateError<T>(_ operation: () async throws -> T) async throws -> T {
    do { return try await operation() } catch { throw RuntimeError(error.localizedDescription) }
}

final class HybridUpdater: HybridUpdaterSpec {
    static func readAsset(path: String) throws -> any Promise<ArrayBuffer> {
        .async {
            let data = try HotUpdaterBridge.configuredClient().readAsset(path)
            return try ArrayBuffer.copy(data: data)
        }
    }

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

    static func getRuntimeState() throws -> any Promise<RuntimeState> {
        .async {
            let state = try HotUpdaterBridge.configuredClient().runtimeState()
            return RuntimeState(
                bundleId: state.bundleId, minBundleId: state.minBundleId,
                releaseId: state.releaseId, releaseLabel: state.releaseLabel.map(Double.init),
                activeReleaseId: state.activeReleaseId, channel: state.channel, defaultChannel: state.defaultChannel,
                cohort: state.cohort, appVersion: state.appVersion, fingerprintHash: state.fingerprintHash,
                launchStatus: state.launchStatus, crashHistory: state.crashHistory
            )
        }
    }

    static func setCohort(value: String) throws -> any Promise<Void> {
        .async {
            try await withUpdateError { try HotUpdaterBridge.configuredClient().setCohort(value) }
        }
    }

    static func resetChannel() throws -> any Promise<Bool> {
        .async {
            let client = try HotUpdaterBridge.configuredClient()
            return await client.resetChannel()
        }
    }

    static func checkForUpdate(strategy: UpdateStrategy, channel: String?) throws -> any Promise<(any HybridUpdateSpec)?> {
        .async {
            let client = try HotUpdaterBridge.configuredClient()
            let check = HotUpdaterCheckOptions(updateStrategy: strategy == .appversion ? .appVersion : .fingerprint, channel: channel)
            guard let update = try await withUpdateError({ try await client.checkForUpdate(check) }) else { return nil }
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
