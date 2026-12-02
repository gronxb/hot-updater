import Foundation
import HotUpdaterCrashMarker

/// A launch writes its state in normal code. The fatal handler only links
/// that complete file into the bundle store under the crash marker's name.
final class RuntimeCrashMonitor {
    private let marker: URL
    private let candidate: URL
    private let slot: Int32
    private let build: String

    init(marker: URL, build: String) {
        self.build = build
        self.marker = marker
        candidate = HotUpdaterCrashMarker.candidateURL(for: marker)
        slot = hu_crash_watch_register(candidate.path, marker.path)
    }

    deinit { disarm() }

    func consume() -> PendingCrashRecovery? { HotUpdaterCrashMarker.consume(at: marker, forBuild: build) }

    func arm(_ bundleId: String?, shouldRollback: Bool) {
        do {
            try FileManager.default.createDirectory(at: marker.deletingLastPathComponent(), withIntermediateDirectories: true)
        } catch {
            disarm()
            return
        }
        if HotUpdaterCrashMarker.write(bundleId: bundleId, shouldRollback: shouldRollback, to: candidate, build: build) {
            hu_crash_watch_arm(slot)
        } else {
            disarm()
        }
    }

    /// Called by the native loader when it failed to evaluate the selected release.
    func reject(_ bundleId: String) -> Bool {
        HotUpdaterCrashMarker.write(bundleId: bundleId, shouldRollback: true, to: marker, build: build)
    }

    func disarm() { hu_crash_watch_disarm(slot) }
}
