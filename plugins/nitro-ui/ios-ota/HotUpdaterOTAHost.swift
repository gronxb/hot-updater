public import Foundation
public import HotUpdaterCore
@_spi(Testing) internal import HotUpdaterNitro
internal import NitroUIRenderer
internal import NitroUIRuntime
internal import UIKit

/// Hot Updater for a Nitro UI host. Call `HotUpdater.register()` in
/// `AppDelegate.application(_:didFinishLaunchingWithOptions:)` before
/// `super.application(...)`; JavaScript passes the server to `HotUpdater.init`.
public enum HotUpdater {
    /// Registers Hot Updater as Nitro UI's OTA bundle and asset provider.
    /// Nitro UI resolves the startup bundle, handles bounded fallback on start
    /// or mount failure, resolves OTA bitmaps and fonts, and confirms foreground
    /// launches through these hooks.
    @MainActor public static func register() {
        HotUpdaterOTAProvider.shared.clientProvider = { HotUpdaterBridge.processClient() }
        HotUpdaterBridge.reloadHandler = {
            (UIApplication.shared.delegate as? any RuntimeReloadableAppDelegate)?.reloadRuntime()
        }
        NitroUIAppDelegate.otaBundleProvider = HotUpdaterOTAProvider.shared
        OTAAssetRegistry.provider = HotUpdaterAssetProvider.shared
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
            includingPropertiesForKeys: nil,
            options: [.skipsHiddenFiles]
        ) else {
            return Snapshot(images: [:], fonts: [:])
        }
        var images: [String: [Int: URL]] = [:]
        var fonts: [String: URL] = [:]
        for file in files {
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

    var clientProvider: (@Sendable () -> HotUpdaterClient?)?
    private var lastEmbeddedFileURL: URL?
    private var backgroundLaunch: URL?
    private var pendingEmbeddedFallback = false

    private var isInForeground: Bool {
        UIApplication.shared.applicationState != .background
            && ProcessInfo.processInfo.environment["ActivePrewarm"] != "1"
    }

    private func ensureForegroundVerification(_ client: HotUpdaterClient) {
        guard let embedded = backgroundLaunch else { return }
        backgroundLaunch = nil
        _ = client.launchURL(embedded: embedded)
    }

    func resolveBundle(embeddedFileURL: URL) -> OTABundleDescriptor? {
        lastEmbeddedFileURL = embeddedFileURL
        pendingEmbeddedFallback = false
        guard let client = clientProvider?() else {
            HotUpdaterAssetProvider.shared.setBundleDirectory(nil)
            return nil
        }
        let inForeground = isInForeground
        backgroundLaunch = inForeground ? nil : embeddedFileURL
        let selected = client.beginRuntime(embedded: embeddedFileURL, verifiesContent: inForeground)
        let isOTA = selected.standardizedFileURL != embeddedFileURL.standardizedFileURL
        HotUpdaterAssetProvider.shared.setBundleDirectory(isOTA ? selected.deletingLastPathComponent() : nil)
        guard isOTA else { return nil }
        return OTABundleDescriptor(fileURL: selected, sourceURL: Self.canonicalSourceURL, isOTA: true)
    }

    func handleLaunchFailure(bundle: OTABundleDescriptor, error: any Error) -> OTABundleDescriptor? {
        guard let client = clientProvider?() else {
            HotUpdaterAssetProvider.shared.setBundleDirectory(nil)
            return nil
        }
        ensureForegroundVerification(client)
        guard client.rejectFailedLaunch(bundle.fileURL) else { return nil }
        let embedded = lastEmbeddedFileURL ?? Bundle.main.bundleURL.appendingPathComponent("main.hbc")
        let inForeground = isInForeground
        backgroundLaunch = inForeground ? nil : embedded
        let fallback = client.beginRuntime(embedded: embedded, verifiesContent: inForeground)
        let isOTA = fallback.standardizedFileURL != embedded.standardizedFileURL
        HotUpdaterAssetProvider.shared.setBundleDirectory(isOTA ? fallback.deletingLastPathComponent() : nil)
        pendingEmbeddedFallback = !isOTA
        guard isOTA else { return nil }
        return OTABundleDescriptor(fileURL: fallback, sourceURL: Self.canonicalSourceURL, isOTA: true)
    }

    func willBootEmbedded() {
        HotUpdaterAssetProvider.shared.setBundleDirectory(nil)
        if !pendingEmbeddedFallback, let client = clientProvider?() {
            let embedded = lastEmbeddedFileURL ?? Bundle.main.bundleURL.appendingPathComponent("main.hbc")
            let inForeground = isInForeground
            backgroundLaunch = inForeground ? nil : embedded
            _ = client.beginRuntime(embedded: embedded, verifiesContent: inForeground)
        }
        pendingEmbeddedFallback = false
    }

    func notifyForegroundLaunch(bundle: OTABundleDescriptor) {
        guard let client = clientProvider?() else { return }
        ensureForegroundVerification(client)
        client.markLaunchCompleted()
    }

    func reportUncaughtError(source: String, message: String) {
        NSLog("[HotUpdater] Uncaught Nitro UI error (\(source)): \(message)")
    }
}
