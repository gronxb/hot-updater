#if canImport(Testing)
import Foundation
import Testing

@testable import HotUpdaterCore

struct DownloadSessionTests {
    // A background-session transfer the app starts while in the background is
    // always discretionary: the system may send it hours later, after the
    // link the server signed for it expired.
    @Test
    func downloadStartedInTheBackgroundRunsInTheAppProcess() {
        #expect(DownloadSessionKind.forDownload(startingIn: .background) == .inProcess)
    }

    // While the app is still on screen, the background session starts at
    // once and keeps the transfer going after the user leaves the app.
    @Test
    func downloadStartedWhileInactiveContinuesOutOfProcess() {
        #expect(DownloadSessionKind.forDownload(startingIn: .inactive) == .outOfProcess)
    }

    @Test
    func downloadStartedWhileActiveRunsInTheAppProcess() {
        #expect(DownloadSessionKind.forDownload(startingIn: .active) == .inProcess)
    }

    @Test
    func inProcessOnlyDownloadRunsInProcessWhileInactive() {
        let sessions = RecordedSessions()
        let service = sessions.makeService(appState: { .inactive })
        _ = service.session(for: .outOfProcess)
        #expect(sessions.identifiers == [sessions.backgroundIdentifier])

        let completed = DispatchSemaphore(value: 0)
        var outcome: Result<URL, Error>?
        _ = service.downloadFile(
            from: URL(string: "https://example.invalid/manifest.json")!,
            to: FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString).path,
            inProcessOnly: true,
            fileSizeHandler: nil,
            progressHandler: { _ in }
        ) { result in
            outcome = result
            completed.signal()
        }
        #expect(sessions.identifiers == [sessions.backgroundIdentifier, nil])

        service.cancelInProcessTransfers()
        #expect(completed.wait(timeout: .now() + 5) == .success)
        if case .failure(let error as URLError) = outcome {
            #expect(error.code == .cancelled)
        } else {
            Issue.record("Expected URLError.cancelled, got \(String(describing: outcome))")
        }
    }

    // A background-session task retried after the app was suspended is
    // discretionary too, so it must give up before the links it got expire.
    @Test
    func backgroundTransfersGiveUpWithinTheLinkLifetime() {
        let configuration = URLSessionDownloadService.makeBackgroundConfiguration(
            identifier: "com.hotupdater.test.\(UUID().uuidString)"
        )
        #expect(configuration.timeoutIntervalForResource <= 30 * 60)
        #expect(configuration.isDiscretionary == false)
    }

    // The app creates the service on the main thread while it launches. The
    // background session waits for the system's download daemon, and is still
    // needed then to receive a transfer that outlived the process.
    @Test @MainActor
    func creatingTheServiceOnTheMainThreadCreatesTheBackgroundSessionElsewhere() {
        let creating = DispatchSemaphore(value: 0)
        let sessions = RecordedSessions(whileCreatingBackgroundSession: { creating.signal() })
        let service = sessions.makeService()

        withExtendedLifetime(service) {
            #expect(creating.wait(timeout: .now() + 30) == .success)
        }
        #expect(sessions.identifiers == [sessions.backgroundIdentifier])
        #expect(!sessions.createdOnMainThread)
    }

    @Test
    func theFirstDownloadCreatesTheInProcessSession() {
        let sessions = RecordedSessions()
        let service = sessions.makeService()
        _ = service.session(for: .outOfProcess)
        #expect(sessions.identifiers == [sessions.backgroundIdentifier])

        startDownload(service)?.cancel()
        startDownload(service)?.cancel()
        #expect(sessions.identifiers == [sessions.backgroundIdentifier, nil])
    }

    // A background-session transfer started from here on would be
    // discretionary, as above.
    @Test
    func downloadRunsInTheAppProcessIfTheAppEntersTheBackgroundWhileWaiting() {
        var states: [DownloadAppState] = [.inactive, .background]
        let sessions = RecordedSessions()
        let service = sessions.makeService(appState: { states.removeFirst() })

        startDownload(service)?.cancel()
        #expect(sessions.identifiers == [sessions.backgroundIdentifier, nil])
    }

    // A process must not create two background sessions with one identifier.
    @Test
    func concurrentCallersShareOneBackgroundSession() {
        let sessions = RecordedSessions()
        let service = sessions.makeService()
        DispatchQueue.concurrentPerform(iterations: 16) { _ in
            _ = service.session(for: .outOfProcess)
        }
        #expect(sessions.identifiers == [sessions.backgroundIdentifier])
    }

    // While the background session waits for the daemon, a download in the
    // app's process still starts, and UIKit can still stop it.
    @Test
    func inProcessDownloadsDoNotWaitForTheBackgroundSession() {
        let creating = DispatchSemaphore(value: 0)
        let daemonAnswers = DispatchSemaphore(value: 0)
        let sessions = RecordedSessions(whileCreatingBackgroundSession: {
            creating.signal()
            daemonAnswers.wait()
        })
        let cancelled = DispatchSemaphore(value: 0)
        Thread.detachNewThread {
            let service = sessions.makeService()
            creating.wait()
            _ = startDownload(service) { result in
                if case .failure(let error) = result, (error as? URLError)?.code == .cancelled {
                    cancelled.signal()
                }
            }
            service.cancelInProcessTransfers()
        }
        #expect(cancelled.wait(timeout: .now() + 30) == .success)
        daemonAnswers.signal()
    }

    // Creating a task on the background session waits for the daemon too.
    // UIKit calls `cancelInProcessTransfers` on the main thread.
    @Test
    func cancellingDoesNotWaitForABackgroundTaskBeingCreated() {
        let creating = DispatchSemaphore(value: 0)
        let daemonAnswers = DispatchSemaphore(value: 0)
        let sessions = RecordedSessions(whileCreatingBackgroundTask: {
            creating.signal()
            daemonAnswers.wait()
        })
        let service = sessions.makeService(appState: { .inactive })
        let started = DispatchSemaphore(value: 0)
        Thread.detachNewThread {
            startDownload(service)?.cancel()
            started.signal()
        }
        #expect(creating.wait(timeout: .now() + 30) == .success)

        let cancelled = DispatchSemaphore(value: 0)
        Thread.detachNewThread {
            service.cancelInProcessTransfers()
            cancelled.signal()
        }
        #expect(cancelled.wait(timeout: .now() + 5) == .success)
        daemonAnswers.signal()
        #expect(started.wait(timeout: .now() + 30) == .success)
    }
}

private func startDownload(
    _ service: URLSessionDownloadService,
    completion: @escaping (Result<URL, Error>) -> Void = { _ in }
) -> URLSessionDownloadTask? {
    service.downloadFile(
        from: URL(string: "https://example.invalid/never")!,
        to: FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString).path,
        fileSizeHandler: nil,
        progressHandler: { _ in },
        completion: completion
    )
}

/// Records the sessions a service creates. Hands out in-process sessions whose
/// requests never finish, so no test reaches the system's daemon or a network.
final class RecordedSessions {
    let backgroundIdentifier = "com.hotupdater.test.\(UUID().uuidString)"
    private let whileCreatingBackgroundSession: () -> Void
    private let whileCreatingBackgroundTask: () -> Void
    private let lock = NSLock()
    private var recorded: [(identifier: String?, onMainThread: Bool)] = []

    init(
        whileCreatingBackgroundSession: @escaping () -> Void = {},
        whileCreatingBackgroundTask: @escaping () -> Void = {}
    ) {
        self.whileCreatingBackgroundSession = whileCreatingBackgroundSession
        self.whileCreatingBackgroundTask = whileCreatingBackgroundTask
    }

    /// In creation order; nil for the app's own session.
    var identifiers: [String?] {
        lock.lock()
        defer { lock.unlock() }
        return recorded.map(\.identifier)
    }

    var createdOnMainThread: Bool {
        lock.lock()
        defer { lock.unlock() }
        return recorded.contains(where: \.onMainThread)
    }

    func makeService(appState: @escaping () -> DownloadAppState = { .active }) -> URLSessionDownloadService {
        URLSessionDownloadService(
            backgroundSessionIdentifier: backgroundIdentifier,
            appState: appState
        ) { configuration, delegate in
            self.lock.lock()
            self.recorded.append((configuration.identifier, Thread.isMainThread))
            self.lock.unlock()
            let inProcess = URLSessionConfiguration.ephemeral
            inProcess.protocolClasses = [UnansweredRequest.self]
            let session = URLSession(configuration: inProcess, delegate: delegate, delegateQueue: nil)
            guard configuration.identifier != nil else {
                return session
            }
            self.whileCreatingBackgroundSession()
            return SlowTaskSession(session, whileCreatingTask: self.whileCreatingBackgroundTask)
        }
    }
}

/// Creates tasks on `session` after `whileCreatingTask` returns.
private final class SlowTaskSession: URLSession, @unchecked Sendable {
    private let session: URLSession
    private let whileCreatingTask: () -> Void

    init(_ session: URLSession, whileCreatingTask: @escaping () -> Void) {
        self.session = session
        self.whileCreatingTask = whileCreatingTask
        super.init()
    }

    override func downloadTask(with url: URL) -> URLSessionDownloadTask {
        whileCreatingTask()
        return session.downloadTask(with: url)
    }
}

private final class UnansweredRequest: URLProtocol {
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {}
    override func stopLoading() {}
}
#endif
