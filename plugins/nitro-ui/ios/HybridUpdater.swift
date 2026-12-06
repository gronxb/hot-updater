public import HotUpdaterCore
internal import NitroModules
public import Foundation
internal import UIKit

/// Hot Updater for a Nitro UI host. The app returns `bundle()` from
/// `NitroUIAppDelegate.releaseBundleURL()`; its JavaScript passes the server
/// to `HotUpdater.init`.
public enum HotUpdater {
    /// The bundle a new runtime runs: the installed update, or the embedded
    /// one. Each call starts a launch the SDK confirms once a scene shows its
    /// main window. If Nitro UI reports that it failed to start, the SDK
    /// rejects it and reloads Nitro UI with the previous bundle.
    @MainActor public static func bundle(
        embedded: URL = Bundle.main.bundleURL.appendingPathComponent("main.hbc")
    ) -> URL {
        guard let client = HotUpdaterBridge.processClient() else { return embedded }
        HotUpdaterBridge.launches += 1
        // A launch in the background, such as a silent push's, may never show,
        // so it counts once the app comes to the foreground, as in React Native.
        let inForeground = UIApplication.shared.applicationState != .background
        HotUpdaterBridge.backgroundLaunch = inForeground ? nil : embedded
        return client.beginRuntime(embedded: embedded, verifiesContent: inForeground)
    }
}

/// The E2E app's client, which takes each launch's channel and signing key.
/// An app leaves the client to `HotUpdater.bundle()`, which reads Info.plist.
@_spi(Testing) public enum HotUpdaterBridge {
    public typealias Client = HotUpdaterClient

    private static let lock = NSLock()
    private static var client: HotUpdaterClient?
    private static var observers: [NSObjectProtocol] = []
    /// Counts `HotUpdater.bundle()` calls, so a window shown for one launch
    /// doesn't confirm the next.
    @MainActor fileprivate static var launches = 0
    /// The embedded bundle of a launch that began in the background.
    @MainActor fileprivate static var backgroundLaunch: URL?
    /// Bundles rejected after a failed start in this process.
    @MainActor private static var rejectedBundles: Set<URL> = []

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
            let created = try makeClient(builtInBundleId: floor)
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

    /// Lets the QA host override its build settings without linking the core separately.
    public static func makeClient(builtInBundleId: UUID, channel: String? = nil, publicKey: String? = nil) throws -> Client {
        try makeClient(
            options: HotUpdaterOptions(baseURL: "", channel: channel, publicKey: publicKey),
            builtInBundleId: builtInBundleId
        )
    }

    /// Register the process client before Nitro UI starts, to replace the one
    /// `HotUpdater.bundle()` creates from Info.plist.
    public static func configure(_ client: HotUpdaterClient) {
        lock.lock()
        defer { lock.unlock() }
        register(client)
    }

    /// Counts a launch that began in the background, once the app shows it.
    @MainActor private static func foreground(_ client: HotUpdaterClient) {
        guard let embedded = backgroundLaunch else { return }
        backgroundLaunch = nil
        _ = client.launchURL(embedded: embedded)
    }

    @MainActor private static func isMainWindow(_ window: UIWindow) -> Bool {
        guard let delegate = window.windowScene?.delegate as? UIWindowSceneDelegate,
              let main = delegate.window ?? nil else { return false }
        return main === window
    }

    /// Called under the lock. Nitro UI makes the window JavaScript registered
    /// its scene delegate's `window` after showing it, so other windows, such
    /// as an overlay or a splash, don't confirm a launch. This package doesn't
    /// link NitroUIRuntime, so it names its failure and reload notifications.
    private static func register(_ client: HotUpdaterClient) {
        self.client = client
        observers.forEach(NotificationCenter.default.removeObserver)
        let showForeground: (Notification) -> Void = { _ in
            MainActor.assumeIsolated {
                guard backgroundLaunch != nil else { return }
                foreground(client)
                let shown = UIApplication.shared.connectedScenes
                    .compactMap { ($0 as? UIWindowScene)?.windows.first(where: isMainWindow) }
                    .contains { !$0.isHidden }
                if shown { client.markLaunchCompleted() }
            }
        }
        observers = [
            NotificationCenter.default.addObserver(
                forName: UIApplication.willEnterForegroundNotification, object: nil, queue: .main, using: showForeground
            ),
            NotificationCenter.default.addObserver(
                forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main, using: showForeground
            ),
            NotificationCenter.default.addObserver(
                forName: UIWindow.didBecomeVisibleNotification, object: nil, queue: nil
            ) { notification in
                guard let window = notification.object as? UIWindow else { return }
                let launch = MainActor.assumeIsolated { launches }
                // The scene delegate takes the window after it becomes visible.
                DispatchQueue.main.async {
                    MainActor.assumeIsolated {
                        guard launch == launches, isMainWindow(window) else { return }
                        // A window shown in the background confirms nothing until the app comes to the foreground.
                        if backgroundLaunch != nil {
                            guard UIApplication.shared.applicationState != .background else { return }
                            foreground(client)
                        }
                        client.markLaunchCompleted()
                    }
                }
            },
            NotificationCenter.default.addObserver(
                forName: Notification.Name("NitroUIRuntimeDidFailToStart"), object: nil, queue: nil
            ) { notification in
                // A bundle that fails again after its rejection wasn't rolled
                // back, so the app stops instead of reloading it.
                guard let failed = notification.userInfo?[NSURLErrorKey] as? URL,
                      MainActor.assumeIsolated({
                          // A failed start fails in the background too.
                          foreground(client)
                          return client.rejectFailedLaunch(failed) && rejectedBundles.insert(failed.standardizedFileURL).inserted
                      }) else { return }
                // Rejecting selects the previous bundle. A reload requested
                // during the report runs it in this process instead of stopping.
                reload()
            },
        ]
    }

    /// Asks Nitro UI for a new runtime, which selects its bundle again.
    fileprivate static func reload() {
        NotificationCenter.default.post(name: Notification.Name("NitroUIReloadRuntime"), object: nil)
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

    static func reload() throws {
        if Thread.isMainThread { HotUpdaterBridge.reload() } else { DispatchQueue.main.async(execute: HotUpdaterBridge.reload) }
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
