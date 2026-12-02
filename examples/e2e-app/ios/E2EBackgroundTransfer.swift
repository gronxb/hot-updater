#if compiler(>=6.0)
public import Foundation
#else
import Foundation
#endif
import os
import UIKit

/// The simulator wakes a fresh process for this held background transfer. Its
/// task identifier ties that OS callback to the process that staged the OTA.
@MainActor
@objc(HUE2EBackgroundTransfer)
public final class E2EBackgroundTransfer: NSObject, @preconcurrency URLSessionDownloadDelegate {
    @objc public static let shared = E2EBackgroundTransfer()

    private struct Wake {
        let id: String
        let sourcePID: Int32
        let nonce: String
        let completion: () -> Void
        let run: @MainActor () -> Bool
        var hasBody = false
        var completed = false
    }

    private var session: URLSession?
    private var wake: Wake?
    private var prefix: String { (Bundle.main.bundleIdentifier ?? "hotupdater") + ".e2e-headless." }
    private let log = Logger(subsystem: Bundle.main.bundleIdentifier ?? "hotupdater", category: "OTA")

    private func validNonce(_ value: String) -> Bool {
        value.utf8.count == 32 && value.utf8.allSatisfy { (48...57).contains($0) || (97...102).contains($0) }
    }

    private func connect(_ id: String) -> URLSession {
        let config = URLSessionConfiguration.background(withIdentifier: id)
        config.isDiscretionary = false
        config.sessionSendsLaunchEvents = true
        let next = URLSession(configuration: config, delegate: self, delegateQueue: .main)
        session = next
        return next
    }

    @objc(armWithURL:error:)
    public func arm(url: URL) throws {
        let nonce = url.lastPathComponent
        guard UIApplication.shared.applicationState == .active,
              let config = UserDefaults.standard.string(forKey: "HOT_UPDATER_E2E_RUNTIME_CONFIG_URL").flatMap(URL.init(string:)),
              config.scheme == "http", url.scheme == config.scheme, url.port == config.port,
              ["127.0.0.1", "localhost", "[::1]"].contains(config.host ?? ""),
              ["127.0.0.1", "localhost", "[::1]"].contains(url.host ?? ""),
              url.path == "/e2e/headless-transfer/" + nonce, validNonce(nonce),
              url.fragment == nil, url.query == nil, url.user == nil, url.password == nil else {
            throw NSError(domain: "HotUpdaterE2E", code: 1, userInfo: [
                NSLocalizedDescriptionKey: "The foreground example needs its leased QA transfer URL."
            ])
        }
        session?.invalidateAndCancel()
        let id = "\(prefix)\(getpid()).\(nonce)"
        var request = URLRequest(url: url)
        request.setValue(String(getpid()), forHTTPHeaderField: "x-hot-updater-e2e-source-pid")
        let task = connect(id).downloadTask(with: request)
        task.priority = URLSessionTask.highPriority
        task.resume()
    }

    /// Returns false for other sessions, leaving their host to handle them.
    @objc(handleSession:completion:run:)
    public func handle(session id: String, completion: @escaping () -> Void, run: @escaping @MainActor () -> Bool) -> Bool {
        guard id.hasPrefix(prefix) else { return false }
        let components = id.dropFirst(prefix.count).split(separator: ".")
        guard components.count == 2, let sourcePID = Int32(components[0]), sourcePID > 0,
              validNonce(String(components[1])), sourcePID != getpid(), wake == nil else {
            completion()
            return true
        }
        wake = Wake(id: id, sourcePID: sourcePID, nonce: String(components[1]), completion: completion, run: run)
        _ = connect(id)
        return true
    }

    public func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didFinishDownloadingTo location: URL) {
        guard let current = wake, current.id == session.configuration.identifier,
              downloadTask.originalRequest?.url?.lastPathComponent == current.nonce,
              (downloadTask.response as? HTTPURLResponse)?.statusCode == 200,
              let size = try? location.resourceValues(forKeys: [.fileSizeKey]).fileSize, size == 65_536,
              let actual = try? Data(contentsOf: location) else { return }
        var expected = Data(repeating: 0x61, count: 65_536)
        expected.replaceSubrange(0..<32, with: current.nonce.utf8)
        expected[65_535] = 0x43
        wake?.hasBody = actual == expected
    }

    public func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        guard session.configuration.identifier == wake?.id else { return }
        wake?.completed = error == nil
    }

    public func urlSessionDidFinishEvents(forBackgroundURLSession session: URLSession) {
        guard let current = wake, current.id == session.configuration.identifier else { return }
        defer {
            wake = nil
            self.session = nil
            session.finishTasksAndInvalidate()
            current.completion()
        }
        let app = UIApplication.shared
        let scenes = app.connectedScenes.compactMap { $0 as? UIWindowScene }
        let foreground = scenes.filter { $0.activationState == .foregroundActive || $0.activationState == .foregroundInactive }
        let windows = scenes.flatMap(\.windows).filter { !$0.isHidden }.count
        guard current.completed, current.hasBody, app.applicationState == .background, foreground.isEmpty else { return }
        log.info("HotUpdaterE2EBackgroundWake:\(current.nonce, privacy: .public) from=\(current.sourcePID, privacy: .public) pid=\(getpid(), privacy: .public) state=background foregroundScenes=0 windows=\(windows, privacy: .public)")
        guard current.run() else { return }
        log.info("HotUpdaterE2EBackgroundTransfer:\(current.nonce, privacy: .public) from=\(current.sourcePID, privacy: .public) pid=\(getpid(), privacy: .public) state=background foregroundScenes=0 windows=\(windows, privacy: .public) bytes=65536")
    }
}
