import Foundation

/// One serialized install per bundle store, with file transfers running concurrently.
final class InstallReports {
    enum Method: String { case bsdiff, file, archive }
    enum Phase: String { case downloading, verifying, staging }
    enum Outcome: String { case downloading, downloaded, applied, failed }

    private struct Transfer {
        let path: String
        let method: Method
        var previousBytes: Int64? = 0
        var received: Int64?
        var expected: Int64?
        var outcome = Outcome.downloading

        var downloadedBytes: Int64? { InstallReports.addBytes(previousBytes, received) }
        var totalBytes: Int64? { InstallReports.addBytes(previousBytes, expected) }

        mutating func retry() {
            previousBytes = downloadedBytes
            received = nil
            expected = nil
            outcome = .downloading
        }

        var dictionary: [String: Any] {
            ["path": path, "method": method.rawValue, "outcome": outcome.rawValue,
             "downloadedBytes": downloadedBytes as Any, "totalBytes": totalBytes as Any]
        }
    }

    private struct Attempt {
        let releaseId: String?
        let bundleId: String
        let start = DispatchTime.now()
        var phase = Phase.downloading
        var patchFallback = false
        var plannedPaths: Set<String>?
        var transfers = [Transfer]()
        var latest = [Method: [String: Int]]()
    }

    private let lock = NSLock()
    private var attempt: Attempt?
    private var unpersistedReport: String?
    private let file: URL

    init(directory: URL) {
        file = directory.appendingPathComponent("install-report-v1.json")
    }

    func begin(releaseId: String?, bundleId: String) {
        lock.lock()
        defer { lock.unlock() }
        attempt = Attempt(releaseId: releaseId, bundleId: bundleId)
    }

    func plan(_ paths: Set<String>) {
        lock.lock()
        defer { lock.unlock() }
        attempt?.plannedPaths = paths
    }

    func markPatchFallback() {
        lock.lock()
        defer { lock.unlock() }
        attempt?.patchFallback = true
    }

    func setPhase(_ phase: Phase) {
        lock.lock()
        defer { lock.unlock() }
        attempt?.phase = phase
    }

    func beginTransfer(path: String, method: Method) -> Int? {
        lock.lock()
        defer { lock.unlock() }
        attempt?.phase = .downloading
        if let existing = attempt?.latest[method]?[path] {
            attempt?.transfers[existing].retry()
            return existing
        }
        guard let index = attempt?.transfers.count else { return nil }
        attempt?.latest[method, default: [:]][path] = index
        attempt?.transfers.append(Transfer(path: path, method: method))
        return index
    }

    func received(_ index: Int, bytes: Int64, total: Int64?) {
        lock.lock()
        defer { lock.unlock() }
        guard bytes >= 0, attempt?.transfers.indices.contains(index) == true else { return }
        let previous = attempt?.transfers[index].received ?? 0
        attempt?.transfers[index].received = max(previous, bytes)
        if let total, total >= 0 { attempt?.transfers[index].expected = total }
    }

    func setOutcome(_ index: Int, _ outcome: Outcome) {
        lock.lock()
        defer { lock.unlock() }
        attempt?.transfers[index].outcome = outcome
        if outcome == .downloaded { attempt?.phase = .verifying }
    }

    func processed(path: String, method: Method, outcome: Outcome) {
        lock.lock()
        defer { lock.unlock() }
        guard let index = attempt?.latest[method]?[path] else { return }
        attempt?.transfers[index].outcome = outcome
    }

    func progress() -> String? {
        lock.lock()
        let current = attempt
        lock.unlock()
        guard let current else { return nil }
        var value = Self.fields(current)
        value["phase"] = current.transfers.contains { $0.outcome == .downloading } ? "downloading" : current.phase.rawValue
        // A failed payload contributes only its observed cost; a fallback can revise the plan.
        let started = Set(current.transfers.filter { $0.outcome != .failed }.map(\.path))
        let complete = current.plannedPaths?.isSubset(of: started) == true
        let expected = current.transfers.reduce(Int64?.some(0)) { sum, item in
            Self.addBytes(sum, item.outcome == .failed ? item.downloadedBytes : item.totalBytes)
        }
        value["totalBytes"] = (complete ? expected : nil) as Any
        return Self.json(value)
    }

    func lastReport() -> String? {
        lock.lock()
        defer { lock.unlock() }
        if let unpersistedReport { return unpersistedReport }
        return try? String(contentsOf: file, encoding: .utf8)
    }

    func finish(_ result: Result<UpdateDelivery, Error>) {
        lock.lock()
        defer { lock.unlock() }
        guard var current = attempt else { return }
        attempt = nil
        for index in current.transfers.indices where current.transfers[index].outcome == .downloading || current.transfers[index].outcome == .downloaded {
            current.transfers[index].outcome = .failed
        }
        var value = Self.fields(current)
        value["durationMs"] = (DispatchTime.now().uptimeNanoseconds - current.start.uptimeNanoseconds) / 1_000_000
        switch result {
        case .success(let delivery):
            value["patchFallback"] = delivery.patchFallback
            value["outcome"] = "staged"
        case .failure(let error):
            value["patchFallback"] = current.patchFallback
            value["outcome"] = "failed"
            value["error"] = Self.failure(error, phase: current.phase)
        }
        guard let json = Self.json(value) else { return }
        // Read the persisted report across clients for the same instance. A
        // write failure only makes this result local to the current client.
        do {
            try NoBackupStorage.write(Data(json.utf8), to: file)
            unpersistedReport = nil
        } catch {
            unpersistedReport = json
            NSLog("[HotUpdater] Could not persist the last install report: %@", error.localizedDescription)
        }
    }

    private static func fields(_ current: Attempt) -> [String: Any] {
        let total = current.transfers.reduce(Int64?.some(0)) { Self.addBytes($0, $1.downloadedBytes) }
        return ["releaseId": current.releaseId as Any, "bundleId": current.bundleId,
                "downloadedBytes": total as Any, "transfers": current.transfers.map(\.dictionary)]
    }

    private static func addBytes(_ lhs: Int64?, _ rhs: Int64?) -> Int64? {
        guard let lhs, let rhs else { return nil }
        let (sum, overflow) = lhs.addingReportingOverflow(rhs)
        return overflow ? nil : sum
    }

    private static func json(_ value: [String: Any]) -> String? {
        guard let data = try? JSONSerialization.data(withJSONObject: value, options: [.sortedKeys]) else { return nil }
        return String(decoding: data, as: UTF8.self)
    }

    private static func failure(_ error: Error, phase: Phase) -> [String: String] {
        var stage = phase
        let classification = UpdateFailureClassifier.classify(error, during: phase == .staging ? .storage : .transfer)
        let code: String
        if UpdateFailureError.unwrap(error) is StaleReleaseSelectionError {
            code = "SUPERSEDED"
        } else if classification?.transport == .cancelled || error is CancellationError {
            code = "CANCELLED"
        } else {
            switch classification?.reason {
            case .http: stage = .downloading; code = "HTTP"
            case .network: stage = .downloading; code = "NETWORK"
            case .hashMismatch: stage = .verifying; code = "HASH_MISMATCH"
            case .signature: stage = .verifying; code = "SIGNATURE_INVALID"
            case .patch: stage = .verifying; code = "PATCH"
            case .extract: stage = .verifying; code = "EXTRACT"
            case .storage: stage = .staging; code = "STORAGE"
            case .invalidResponse: code = "INVALID_RESPONSE"
            case .unknown, nil: code = "UNKNOWN"
            }
        }
        return ["phase": stage.rawValue, "code": code]
    }
}
