internal import Foundation
internal import HotUpdaterCore
@_spi(Testing) internal import HotUpdaterNitro
internal import NitroUIRenderer
internal import NitroUIRuntime
internal import UIKit

/// Invoked automatically by Nitro UI 0.8+'s `nitroUI.ios.appInitializer` hook
/// when `JSRuntime(modules: .app + .installed)` initializes app modules, before
/// `NitroUIAppDelegate` resolves its startup bundle.
@_cdecl("hotUpdaterNitroInstallOTA")
public func hotUpdaterNitroInstallOTA() {
    if Thread.isMainThread {
        MainActor.assumeIsolated { HotUpdater.register() }
    } else {
        DispatchQueue.main.sync {
            MainActor.assumeIsolated { HotUpdater.register() }
        }
    }
}

/// Hot Updater for a Nitro UI host. Nitro UI 0.8+ auto-registers this provider
/// when `AppDelegate.runtimeModules` includes `.installed`. Apps can also call
/// `HotUpdater.register()` explicitly before `super.application(...)`.
public enum HotUpdater {
    /// When `true`, Hot Updater holds OTA launch verification until
    /// `HotUpdater.confirmLaunch()` (or JS `HotUpdater.confirmLaunch()`) is called,
    /// instead of automatically confirming after the default 500ms frame window.
    @MainActor public static var manualLaunchConfirmation: Bool {
        get { HotUpdaterOTAProvider.shared.manualLaunchConfirmation }
        set { HotUpdaterOTAProvider.shared.setManualLaunchConfirmation(newValue, fromJS: false) }
    }

    /// Explicitly marks the running OTA bundle as healthy and verified.
    /// Safe to call multiple times or when running the embedded bundle.
    @MainActor public static func confirmLaunch() {
        HotUpdaterOTAProvider.shared.confirmLaunch()
    }

    /// Registers Hot Updater as Nitro UI's OTA bundle and asset provider.
    /// Idempotent so repeated calls do not advance Nitro UI's boot generation.
    @MainActor public static func register() {
        HotUpdaterOTAProvider.shared.clientProvider = { HotUpdaterBridge.processClient() }
        HotUpdaterOTAProvider.shared.installLifecycleObserversIfNeeded()
        HotUpdaterBridge.reloadHandler = {
            guard let reloadable = UIApplication.shared.delegate as? any RuntimeReloadableAppDelegate else {
                return false
            }
            reloadable.reloadRuntime()
            return true
        }
        HotUpdaterBridge.setManualLaunchConfirmationHandler = { enabled in
            HotUpdaterOTAProvider.shared.setManualLaunchConfirmation(enabled, fromJS: true)
        }
        HotUpdaterBridge.confirmLaunchHandler = {
            HotUpdaterOTAProvider.shared.confirmLaunch()
        }
        if NitroUIAppDelegate.otaBundleProvider !== HotUpdaterOTAProvider.shared {
            NitroUIAppDelegate.otaBundleProvider = HotUpdaterOTAProvider.shared
        }
        if OTAAssetRegistry.provider !== HotUpdaterAssetProvider.shared {
            OTAAssetRegistry.provider = HotUpdaterAssetProvider.shared
        }
    }
}

/// Resolves OTA-delivered bitmaps and fonts from the active bundle's `assets/` directory.
private final class HotUpdaterAssetProvider: OTAAssetProvider, @unchecked Sendable {
    static let shared = HotUpdaterAssetProvider()

    private struct Snapshot: Sendable {
        let images: [String: [Int: URL]]
        let fonts: [String: URL]
    }

    private let lock = NSLock()
    private var snapshot = Snapshot(images: [:], fonts: [:])

    private static let imageExtensions: Set<String> = ["png", "jpg", "jpeg", "webp"]
    private static let fontExtensions: Set<String> = ["ttf", "otf"]

    func setBundleDirectory(_ directory: URL?) {
        let next = Self.scan(directory)
        lock.lock()
        snapshot = next
        lock.unlock()
    }

    func resolveImage(named name: String, displayScale: Int) -> OTABitmapAsset? {
        lock.lock()
        let variants = snapshot.images[name]
        lock.unlock()
        guard let variants, !variants.isEmpty else { return nil }
        for scale in Self.preferredScales(for: displayScale) {
            if let fileURL = variants[scale] {
                return OTABitmapAsset(fileURL: fileURL, scale: scale)
            }
        }
        return nil
    }

    func hasImage(named name: String) -> Bool {
        lock.lock()
        let exists = snapshot.images[name] != nil
        lock.unlock()
        return exists
    }

    func resolveFont(named name: String) -> URL? {
        lock.lock()
        let url = snapshot.fonts[name]
        lock.unlock()
        return url
    }

    private static func preferredScales(for displayScale: Int) -> [Int] {
        switch displayScale {
        case 3...: return [3, 2, 1]
        case 2: return [2, 1, 3]
        default: return [1, 2, 3]
        }
    }

    private static func scan(_ directory: URL?) -> Snapshot {
        guard let directory else { return Snapshot(images: [:], fonts: [:]) }
        let assetsDir = directory.appendingPathComponent("assets", isDirectory: true)
        guard let files = try? FileManager.default.contentsOfDirectory(
            at: assetsDir,
            includingPropertiesForKeys: [.isRegularFileKey],
            options: [.skipsHiddenFiles]
        ) else {
            return Snapshot(images: [:], fonts: [:])
        }
        var images: [String: [Int: URL]] = [:]
        var fonts: [String: URL] = [:]
        for file in files {
            guard (try? file.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile) == true else {
                continue
            }
            let ext = file.pathExtension.lowercased()
            let stem = file.deletingPathExtension().lastPathComponent
            if imageExtensions.contains(ext) {
                if let (name, scale) = parseScaledAssetName(stem) {
                    images[name, default: [:]][scale] = file
                } else {
                    images[stem, default: [:]][1] = file
                }
            } else if fontExtensions.contains(ext) {
                fonts[stem] = file
            }
        }
        return Snapshot(images: images, fonts: fonts)
    }

    private static func parseScaledAssetName(_ stem: String) -> (String, Int)? {
        guard stem.count > 3, stem.hasSuffix("x") else { return nil }
        let beforeX = stem.index(stem.endIndex, offsetBy: -2)
        let atIndex = stem.index(stem.endIndex, offsetBy: -3)
        guard stem[atIndex] == "@",
              let scale = Int(String(stem[beforeX])),
              (1...3).contains(scale) else {
            return nil
        }
        return (String(stem[..<atIndex]), scale)
    }
}

@MainActor
private final class HotUpdaterOTAProvider: OTABundleProvider {
    static let shared = HotUpdaterOTAProvider()

    private static let canonicalSourceURL = URL(string: "app:///main.hbc")!
    // Wait past the first rendered frame so React initial render, effects, and
    // NitroUIAppDelegate's MainActor UncaughtErrorReporter dispatch run before
    // the OTA bundle is marked verified.
    private static let launchConfirmationDelaySeconds: TimeInterval = 0.5

    var clientProvider: (@Sendable () -> HotUpdaterClient?)?
    private var nativeManualLaunchConfirmation = false
    private var jsManualLaunchConfirmation: Bool?
    private var lastEmbeddedFileURL: URL?
    private var backgroundLaunch: URL?
    private var pendingEmbeddedFallback = false
    private var bootGeneration: UInt64 = 0
    private var activeBundle: OTABundleDescriptor?
    private var launchConfirmed = false
    private var recoveryReloadRequested = false
    private var pendingBackgroundUncaughtError = false
    private var foregroundNotified = false
    private var pendingManualConfirmation = false
    private var pendingConfirmation: DispatchWorkItem?
    private var lifecycleObserversInstalled = false

    var manualLaunchConfirmation: Bool {
        jsManualLaunchConfirmation ?? nativeManualLaunchConfirmation
    }

    private var isActivePrewarm: Bool {
        ProcessInfo.processInfo.environment["ActivePrewarm"] == "1"
    }

    private var isInForeground: Bool {
        UIApplication.shared.applicationState != .background && !isActivePrewarm
    }

    func installLifecycleObserversIfNeeded() {
        guard !lifecycleObserversInstalled else { return }
        lifecycleObserversInstalled = true
        let armSynchronously: (Notification) -> Void = { notification in
            let isEnteringForeground =
                notification.name == UIScene.willEnterForegroundNotification
                || notification.name == UIApplication.willEnterForegroundNotification
            let run: @MainActor () -> Void = {
                guard self.backgroundLaunch != nil,
                      !self.isActivePrewarm,
                      isEnteringForeground || UIApplication.shared.applicationState != .background,
                      let client = self.clientProvider?() else { return }
                self.ensureForegroundVerification(client)
            }
            if Thread.isMainThread {
                MainActor.assumeIsolated(run)
            } else {
                DispatchQueue.main.async { MainActor.assumeIsolated(run) }
            }
        }
        // Use queue: nil so main-thread notifications run synchronously BEFORE
        // NitroUISceneDelegate.scene(_:willConnectTo:) mounts the root window.
        NotificationCenter.default.addObserver(
            forName: UIScene.willConnectNotification,
            object: nil,
            queue: nil,
            using: armSynchronously
        )
        NotificationCenter.default.addObserver(
            forName: UIScene.willEnterForegroundNotification,
            object: nil,
            queue: nil,
            using: armSynchronously
        )
        NotificationCenter.default.addObserver(
            forName: UIApplication.willEnterForegroundNotification,
            object: nil,
            queue: nil,
            using: armSynchronously
        )
    }

    private func ensureForegroundVerification(_ client: HotUpdaterClient) {
        guard let embedded = backgroundLaunch else { return }
        backgroundLaunch = nil
        _ = client.launchURL(embedded: embedded)
    }

    private func cancelPendingConfirmation() {
        pendingConfirmation?.cancel()
        pendingConfirmation = nil
    }

    private func beginBootState(bundle: OTABundleDescriptor?) {
        cancelPendingConfirmation()
        bootGeneration &+= 1
        activeBundle = bundle
        launchConfirmed = false
        recoveryReloadRequested = false
        pendingBackgroundUncaughtError = false
        foregroundNotified = false
        pendingManualConfirmation = false
        jsManualLaunchConfirmation = nil
    }

    private func scheduleAutomaticConfirmation(client: HotUpdaterClient) {
        cancelPendingConfirmation()
        let generation = bootGeneration
        // Defer confirmation past the first render/effect settle window so uncaught
        // React render or effect errors posted by UncaughtErrorReporter roll back
        // before the OTA bundle is marked verified.
        let workItem = DispatchWorkItem { [weak self] in
            MainActor.assumeIsolated {
                guard let self,
                      generation == self.bootGeneration,
                      !self.launchConfirmed,
                      !self.recoveryReloadRequested,
                      !self.manualLaunchConfirmation else { return }
                self.pendingConfirmation = nil
                self.launchConfirmed = true
                client.markLaunchCompleted()
            }
        }
        pendingConfirmation = workItem
        DispatchQueue.main.asyncAfter(deadline: .now() + Self.launchConfirmationDelaySeconds, execute: workItem)
    }

    func setManualLaunchConfirmation(_ enabled: Bool, fromJS: Bool) {
        if fromJS {
            jsManualLaunchConfirmation = enabled
        } else {
            nativeManualLaunchConfirmation = enabled
        }
        if manualLaunchConfirmation {
            cancelPendingConfirmation()
        } else if foregroundNotified,
                  !launchConfirmed,
                  !recoveryReloadRequested,
                  activeBundle?.isOTA == true,
                  pendingConfirmation == nil,
                  let client = clientProvider?() {
            scheduleAutomaticConfirmation(client: client)
        }
    }

    func confirmLaunch() {
        cancelPendingConfirmation()
        guard !launchConfirmed,
              !recoveryReloadRequested,
              !pendingBackgroundUncaughtError,
              let client = clientProvider?() else { return }
        if !isInForeground && !foregroundNotified {
            pendingManualConfirmation = true
            return
        }
        ensureForegroundVerification(client)
        pendingManualConfirmation = false
        launchConfirmed = true
        client.markLaunchCompleted()
    }

    func resolveBundle(embeddedFileURL: URL) -> OTABundleDescriptor? {
        lastEmbeddedFileURL = embeddedFileURL
        pendingEmbeddedFallback = false
        guard let client = clientProvider?() else {
            HotUpdaterAssetProvider.shared.setBundleDirectory(nil)
            beginBootState(bundle: nil)
            return nil
        }
        let inForeground = isInForeground
        backgroundLaunch = inForeground ? nil : embeddedFileURL
        let selected = client.beginRuntime(embedded: embeddedFileURL, verifiesContent: inForeground)
        let isOTA = selected.standardizedFileURL != embeddedFileURL.standardizedFileURL
        HotUpdaterAssetProvider.shared.setBundleDirectory(isOTA ? selected.deletingLastPathComponent() : nil)
        guard isOTA else {
            beginBootState(bundle: nil)
            return nil
        }
        let descriptor = OTABundleDescriptor(fileURL: selected, sourceURL: Self.canonicalSourceURL, isOTA: true)
        beginBootState(bundle: descriptor)
        return descriptor
    }

    func handleLaunchFailure(bundle: OTABundleDescriptor, error: any Error) -> OTABundleDescriptor? {
        guard let client = clientProvider?() else {
            HotUpdaterAssetProvider.shared.setBundleDirectory(nil)
            beginBootState(bundle: nil)
            return nil
        }
        ensureForegroundVerification(client)
        guard client.rejectFailedLaunch(bundle.fileURL) else {
            // Already-verified or second-hop OTA failure: let willBootEmbedded() force recovery to embedded.
            return nil
        }
        let embedded = lastEmbeddedFileURL ?? Bundle.main.bundleURL.appendingPathComponent("main.hbc")
        let inForeground = isInForeground
        backgroundLaunch = inForeground ? nil : embedded
        let fallback = client.beginRuntime(embedded: embedded, verifiesContent: inForeground)
        let isOTA = fallback.standardizedFileURL != embedded.standardizedFileURL
        HotUpdaterAssetProvider.shared.setBundleDirectory(isOTA ? fallback.deletingLastPathComponent() : nil)
        pendingEmbeddedFallback = !isOTA
        guard isOTA else {
            beginBootState(bundle: nil)
            return nil
        }
        let descriptor = OTABundleDescriptor(fileURL: fallback, sourceURL: Self.canonicalSourceURL, isOTA: true)
        beginBootState(bundle: descriptor)
        return descriptor
    }

    func willBootEmbedded() {
        HotUpdaterAssetProvider.shared.setBundleDirectory(nil)
        if !pendingEmbeddedFallback, let client = clientProvider?() {
            let embedded = lastEmbeddedFileURL ?? Bundle.main.bundleURL.appendingPathComponent("main.hbc")
            let inForeground = isInForeground
            backgroundLaunch = inForeground ? nil : embedded
            _ = client.recoverToEmbedded(embedded: embedded, verifiesContent: inForeground)
        }
        pendingEmbeddedFallback = false
        beginBootState(bundle: nil)
    }

    func notifyForegroundLaunch(bundle: OTABundleDescriptor) {
        guard let client = clientProvider?() else { return }
        foregroundNotified = true
        // Arm foreground verification immediately so native crashes during the
        // first rendered frame are still attributed even if didFinishLaunching saw .background.
        ensureForegroundVerification(client)
        if !bundle.isOTA {
            cancelPendingConfirmation()
            pendingManualConfirmation = false
            if !launchConfirmed {
                launchConfirmed = true
                client.markLaunchCompleted()
            }
            return
        }
        if pendingBackgroundUncaughtError {
            pendingBackgroundUncaughtError = false
            if !recoveryReloadRequested, client.rejectFailedLaunch(bundle.fileURL) {
                cancelPendingConfirmation()
                pendingManualConfirmation = false
                recoveryReloadRequested = true
                (UIApplication.shared.delegate as? any RuntimeReloadableAppDelegate)?.reloadRuntime()
                return
            }
        }
        if launchConfirmed || recoveryReloadRequested {
            return
        }
        if pendingManualConfirmation {
            pendingManualConfirmation = false
            cancelPendingConfirmation()
            launchConfirmed = true
            client.markLaunchCompleted()
            return
        }
        if manualLaunchConfirmation {
            cancelPendingConfirmation()
            return
        }
        scheduleAutomaticConfirmation(client: client)
    }

    func reportUncaughtError(source: String, message: String) {
        NSLog("[HotUpdater] Uncaught Nitro UI error (\(source)): \(message)")
        guard !launchConfirmed,
              !recoveryReloadRequested,
              let bundle = activeBundle,
              bundle.isOTA,
              let client = clientProvider?() else { return }
        if !isInForeground {
            // Do not arm foreground verification for a background-only launch,
            // but remember the error so transitioning this runtime to the foreground
            // rejects and reloads instead of confirming a broken OTA.
            pendingBackgroundUncaughtError = true
            return
        }
        ensureForegroundVerification(client)
        // Only roll back an unverified OTA on its first launch. Already-verified
        // stable bundles return false from rejectFailedLaunch and must stay in place.
        guard client.rejectFailedLaunch(bundle.fileURL) else { return }
        cancelPendingConfirmation()
        recoveryReloadRequested = true
        (UIApplication.shared.delegate as? any RuntimeReloadableAppDelegate)?.reloadRuntime()
    }
}
