#if canImport(Testing)
import Darwin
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

    @Test
    func interruptedInProcessDownloadResumesWithRangeRequest() throws {
        let payload = Data((0..<53_319).map { UInt8($0 & 0xff) })
        let halfBytes = Int64(payload.count / 2)
        let firstChunkReceived = DispatchSemaphore(value: 0)
        var signaled = false
        let signalLock = NSLock()
        let server = try InterruptingLoopbackHTTPServer(
            payload: payload,
            interruptCount: 1,
            waitBeforeReset: { _ = firstChunkReceived.wait(timeout: .now() + 5) }
        )
        defer { server.stop() }

        let service = URLSessionDownloadService(
            backgroundSessionIdentifier: "com.hotupdater.test.\(UUID().uuidString)",
            appState: { .background }
        ) { configuration, delegate in
            URLSession(configuration: configuration, delegate: delegate, delegateQueue: nil)
        }
        let destination = FileManager.default.temporaryDirectory
            .appendingPathComponent("resumed-\(UUID().uuidString).bin").path
        defer { try? FileManager.default.removeItem(atPath: destination) }

        let completed = DispatchSemaphore(value: 0)
        var outcome: Result<URL, Error>?
        _ = service.downloadFile(
            from: server.url,
            to: destination,
            fileSizeHandler: nil,
            progressHandler: { progress in
                if progress.downloadedBytes >= halfBytes {
                    signalLock.lock()
                    let shouldSignal = !signaled
                    signaled = true
                    signalLock.unlock()
                    if shouldSignal {
                        firstChunkReceived.signal()
                    }
                }
            }
        ) { result in
            outcome = result
            completed.signal()
        }

        #expect(completed.wait(timeout: .now() + 15) == .success)
        let savedURL = try #require(try outcome?.get())
        let savedData = try Data(contentsOf: savedURL)
        #expect(savedData == payload)
        #expect(server.requestCount == 2)
        #expect(server.rangeHeaders == [nil, "bytes=\(payload.count / 2)-"])
    }

    @Test
    func interruptedInProcessDownloadStopsAfterOneFailedResume() throws {
        let payload = Data((0..<53_319).map { UInt8($0 & 0xff) })
        let chunkReceived = DispatchSemaphore(value: 0)
        var lastSignaledBytes: Int64 = 0
        let signalLock = NSLock()
        let server = try InterruptingLoopbackHTTPServer(
            payload: payload,
            interruptCount: 2,
            waitBeforeReset: { _ = chunkReceived.wait(timeout: .now() + 5) }
        )
        defer { server.stop() }

        let service = URLSessionDownloadService(
            backgroundSessionIdentifier: "com.hotupdater.test.\(UUID().uuidString)",
            appState: { .background }
        ) { configuration, delegate in
            URLSession(configuration: configuration, delegate: delegate, delegateQueue: nil)
        }
        let destination = FileManager.default.temporaryDirectory
            .appendingPathComponent("resumed-fail-\(UUID().uuidString).bin").path
        defer { try? FileManager.default.removeItem(atPath: destination) }

        let completed = DispatchSemaphore(value: 0)
        var outcome: Result<URL, Error>?
        _ = service.downloadFile(
            from: server.url,
            to: destination,
            fileSizeHandler: nil,
            progressHandler: { progress in
                signalLock.lock()
                let shouldSignal = progress.downloadedBytes > lastSignaledBytes
                if shouldSignal {
                    lastSignaledBytes = progress.downloadedBytes
                }
                signalLock.unlock()
                if shouldSignal {
                    chunkReceived.signal()
                }
            }
        ) { result in
            outcome = result
            completed.signal()
        }

        #expect(completed.wait(timeout: .now() + 15) == .success)
        if case .failure = outcome {
            // Expected after the single in-process resume also loses its connection.
        } else {
            Issue.record("Expected failure after second interruption, got \(String(describing: outcome))")
        }
        #expect(server.requestCount == 2)
    }
}

/// Loopback HTTP server that drops mid-body for the first `interruptCount`
/// requests and answers `Range: bytes=<offset>-` with `206 Partial Content`.
private final class InterruptingLoopbackHTTPServer: @unchecked Sendable {
    let url: URL
    private let listenFD: Int32
    private let payload: Data
    private let interruptCount: Int
    private let waitBeforeReset: () -> Void
    private let lock = NSLock()
    private var stopped = false
    private var ranges: [String?] = []

    var requestCount: Int {
        lock.lock()
        defer { lock.unlock() }
        return ranges.count
    }

    var rangeHeaders: [String?] {
        lock.lock()
        defer { lock.unlock() }
        return ranges
    }

    init(
        payload: Data,
        interruptCount: Int,
        waitBeforeReset: @escaping () -> Void = { Thread.sleep(forTimeInterval: 0.05) }
    ) throws {
        self.payload = payload
        self.interruptCount = interruptCount
        self.waitBeforeReset = waitBeforeReset

        let fd = Darwin.socket(AF_INET, SOCK_STREAM, 0)
        guard fd >= 0 else { throw POSIXError(.EIO) }
        var reuse: Int32 = 1
        setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &reuse, socklen_t(MemoryLayout<Int32>.size))

        var addr = sockaddr_in()
        addr.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
        addr.sin_family = sa_family_t(AF_INET)
        addr.sin_port = 0
        addr.sin_addr = in_addr(s_addr: inet_addr("127.0.0.1"))
        let bindResult = withUnsafePointer(to: &addr) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                Darwin.bind(fd, $0, socklen_t(MemoryLayout<sockaddr_in>.size))
            }
        }
        guard bindResult == 0, Darwin.listen(fd, 8) == 0 else {
            Darwin.close(fd)
            throw POSIXError(.EADDRINUSE)
        }
        var bound = sockaddr_in()
        var boundLen = socklen_t(MemoryLayout<sockaddr_in>.size)
        withUnsafeMutablePointer(to: &bound) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                _ = Darwin.getsockname(fd, $0, &boundLen)
            }
        }
        self.listenFD = fd
        self.url = URL(string: "http://127.0.0.1:\(UInt16(bigEndian: bound.sin_port))/bundle.tar.br")!

        Thread.detachNewThread { [weak self] in
            self?.acceptLoop()
        }
    }

    func stop() {
        lock.lock()
        stopped = true
        lock.unlock()
        Darwin.shutdown(listenFD, SHUT_RDWR)
        Darwin.close(listenFD)
    }

    private func acceptLoop() {
        while true {
            var clientAddr = sockaddr_in()
            var clientLen = socklen_t(MemoryLayout<sockaddr_in>.size)
            let clientFD = withUnsafeMutablePointer(to: &clientAddr) {
                $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                    Darwin.accept(listenFD, $0, &clientLen)
                }
            }
            if clientFD < 0 {
                lock.lock()
                let isStopped = stopped
                lock.unlock()
                if isStopped { return }
                continue
            }
            handle(clientFD)
        }
    }

    private func handle(_ clientFD: Int32) {
        defer { Darwin.close(clientFD) }
        var nosigpipe: Int32 = 1
        setsockopt(clientFD, SOL_SOCKET, SO_NOSIGPIPE, &nosigpipe, socklen_t(MemoryLayout<Int32>.size))

        var buffer = [UInt8](repeating: 0, count: 4096)
        let received = Darwin.recv(clientFD, &buffer, buffer.count, 0)
        guard received > 0 else { return }
        let requestText = String(decoding: buffer[..<received], as: UTF8.self)
        let rangeHeader = requestText
            .split(separator: "\r\n")
            .first(where: { $0.lowercased().hasPrefix("range:") })
            .map { $0.dropFirst("range:".count).trimmingCharacters(in: .whitespaces) }

        lock.lock()
        let attempt = ranges.count
        ranges.append(rangeHeader)
        lock.unlock()

        let etag = "\"test-archive-etag\""
        let lastModified = "Thu, 01 Jan 2026 00:00:00 GMT"
        let half = payload.count / 2

        if attempt < interruptCount {
            let start = parseRangeStart(rangeHeader) ?? 0
            let remaining = payload.count - start
            let sendCount = max(1, min(half, remaining / 2))
            let statusLine = start > 0 ? "HTTP/1.1 206 Partial Content\r\n" : "HTTP/1.1 200 OK\r\n"
            let contentRange = start > 0 ? "Content-Range: bytes \(start)-\(payload.count - 1)/\(payload.count)\r\n" : ""
            let header = statusLine
                + "Accept-Ranges: bytes\r\n"
                + "Content-Type: application/octet-stream\r\n"
                + "ETag: \(etag)\r\n"
                + "Last-Modified: \(lastModified)\r\n"
                + contentRange
                + "Content-Length: \(remaining)\r\n"
                + "Connection: close\r\n\r\n"
            sendAll(clientFD, Data(header.utf8))
            sendAll(clientFD, payload.subdata(in: start..<(start + sendCount)))
            waitBeforeReset()
            // Abruptly reset socket mid-body, like Node's stream error destruction.
            var lingerOpt = linger(l_onoff: 1, l_linger: 0)
            setsockopt(clientFD, SOL_SOCKET, SO_LINGER, &lingerOpt, socklen_t(MemoryLayout<linger>.size))
            return
        }

        let start = parseRangeStart(rangeHeader) ?? 0
        let rest = payload.subdata(in: start..<payload.count)
        let statusLine = start > 0 ? "HTTP/1.1 206 Partial Content\r\n" : "HTTP/1.1 200 OK\r\n"
        let contentRange = start > 0 ? "Content-Range: bytes \(start)-\(payload.count - 1)/\(payload.count)\r\n" : ""
        let header = statusLine
            + "Accept-Ranges: bytes\r\n"
            + "Content-Type: application/octet-stream\r\n"
            + "ETag: \(etag)\r\n"
            + "Last-Modified: \(lastModified)\r\n"
            + contentRange
            + "Content-Length: \(rest.count)\r\n"
            + "Connection: close\r\n\r\n"
        sendAll(clientFD, Data(header.utf8))
        sendAll(clientFD, rest)
    }

    private func parseRangeStart(_ header: String?) -> Int? {
        guard let header, header.hasPrefix("bytes="), header.hasSuffix("-") else { return nil }
        let number = header.dropFirst("bytes=".count).dropLast()
        return Int(number)
    }

    private func sendAll(_ fd: Int32, _ data: Data) {
        data.withUnsafeBytes { raw in
            guard let base = raw.baseAddress else { return }
            var sent = 0
            while sent < data.count {
                let n = Darwin.send(fd, base.advanced(by: sent), data.count - sent, 0)
                if n <= 0 { return }
                sent += n
            }
        }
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
