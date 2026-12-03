public import HotUpdaterCore
internal import NitroModules
public import Foundation

/// Hot Updater for a Nitro UI host. The app returns `bundle()` from
/// `NitroUIAppDelegate.releaseBundleURL()`; its JavaScript passes the server
/// to `HotUpdater.init`.
public enum HotUpdater {
    /// The bundle a new runtime runs: the installed update, or the embedded
    /// one. Each call starts a launch the SDK confirms once Nitro UI mounts
    /// its root window, and rejects if Nitro UI reports that it failed to start.
    @MainActor public static func bundle(
        embedded: URL = Bundle.main.bundleURL.appendingPathComponent("main.hbc")
    ) -> URL {
        guard let client = HotUpdaterBridge.processClient() else { return embedded }
        return client.beginRuntime(embedded: embedded)
    }

    /// The process's client: one registered with `HotUpdaterBridge.configure`,
    /// or one created from the app's Info.plist. Nil without a valid
    /// `HOT_UPDATER_MIN_BUNDLE_ID`.
    public static var client: HotUpdaterClient? { HotUpdaterBridge.processClient() }
}

public enum HotUpdaterBridge {
    private static let lock = NSLock()
    private static var client: HotUpdaterClient?
    private static var observers: [NSObjectProtocol] = []

    fileprivate static func configuredClient() throws -> HotUpdaterClient {
        guard let client = processClient() else {
            throw RuntimeError("Set HOT_UPDATER_MIN_BUNDLE_ID in Info.plist to the native build's built-in bundle ID.")
        }
        return client
    }

    fileprivate static func processClient() -> HotUpdaterClient? {
        lock.lock()
        defer { lock.unlock() }
        if let client { return client }
        guard let value = Bundle.main.object(forInfoDictionaryKey: "HOT_UPDATER_MIN_BUNDLE_ID") as? String,
              let floor = UUID(uuidString: value.trimmingCharacters(in: .whitespacesAndNewlines)) else {
            NSLog("[HotUpdater] HOT_UPDATER_MIN_BUNDLE_ID is missing from Info.plist; running the embedded bundle.")
            return nil
        }
        do {
            // JavaScript supplies the server with each check (HotUpdater.init).
            let created = try makeClient(options: HotUpdaterOptions(baseURL: ""), builtInBundleId: floor)
            register(created)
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

    /// Register the process client before Nitro UI starts, to replace the one
    /// `HotUpdater.bundle()` creates from Info.plist.
    public static func configure(_ client: HotUpdaterClient) {
        lock.lock()
        defer { lock.unlock() }
        register(client)
    }

    /// Called under the lock. Nitro UI posts these after it shows a root window
    /// and when a bundle throws while it starts; this package doesn't link
    /// NitroUIRuntime, so it names them.
    private static func register(_ client: HotUpdaterClient) {
        self.client = client
        observers.forEach(NotificationCenter.default.removeObserver)
        observers = [
            NotificationCenter.default.addObserver(
                forName: Notification.Name("NitroUIRootWindowDidMount"), object: nil, queue: nil
            ) { _ in
                MainActor.assumeIsolated { client.markLaunchCompleted() }
            },
            NotificationCenter.default.addObserver(
                forName: Notification.Name("NitroUIRuntimeDidFailToStart"), object: nil, queue: nil
            ) { notification in
                guard let failed = notification.userInfo?[NSURLErrorKey] as? URL else { return }
                MainActor.assumeIsolated {
                    // A reload while Nitro UI reports the error runs the previous bundle in this process.
                    // The object is Nitro UI's app delegate. This module can't link NitroUIRenderer, whose
                    // C++ interop hides the Nitro types its specs use, so it reloads by selector.
                    guard client.rejectFailedLaunch(failed) else { return }
                    let reload = NSSelectorFromString("reloadRuntime")
                    guard let delegate = notification.object as? NSObject, delegate.responds(to: reload) else { return }
                    delegate.perform(reload)
                }
            },
        ]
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
        try check(HotUpdaterCheckOptions(updateStrategy: strategy == .appversion ? .appVersion : .fingerprint, channel: channel))
    }

    static func checkForUpdateFrom(
        baseURL: String, requestHeaders: String, requestTimeout: Double, strategy: UpdateStrategy, channel: String?
    ) throws -> any Promise<(any HybridUpdateSpec)?> {
        let headers = (try? JSONSerialization.jsonObject(with: Data(requestHeaders.utf8))) as? [String: String] ?? [:]
        return try check(HotUpdaterCheckOptions(
            updateStrategy: strategy == .appversion ? .appVersion : .fingerprint, channel: channel,
            requestHeaders: headers, requestTimeout: requestTimeout / 1000, baseURL: baseURL
        ))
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
