#if canImport(Testing)
import Foundation
import Testing

@testable import HotUpdaterCore

struct InstallReportTests {
    @Test
    func aRestartKeepsTheLastFinishedAttemptWhileAnotherWasInterrupted() throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: directory) }
        let store = InstallReports(directory: directory)
        #expect(store.lastReport() == nil)
        store.begin(releaseId: "first", bundleId: "one")
        store.finish(.success(.init(method: .manifest, patchFallback: false)))
        let first = try #require(store.lastReport())

        store.begin(releaseId: "second", bundleId: "two")
        store.markPatchFallback()
        let index = try #require(store.beginTransfer(path: "main.hbc", method: .file))
        store.received(index, bytes: 9, total: nil)
        #expect(InstallReports(directory: directory).lastReport() == first)

        store.finish(.failure(URLError(.cancelled)))
        let persisted = try #require(InstallReports(directory: directory).lastReport())
        let failed = try #require(JSONSerialization.jsonObject(with: Data(persisted.utf8)) as? [String: Any])
        #expect(failed["releaseId"] as? String == "second")
        #expect(failed["outcome"] as? String == "failed")
        #expect(failed["patchFallback"] as? Bool == true)
        #expect(failed["downloadedBytes"] as? Int == 9)
        #expect(failed["error"] as? [String: String] == ["phase": "downloading", "code": "CANCELLED"])
        let files = try #require(failed["transfers"] as? [[String: Any]])
        #expect(files.count == 1)
        #expect(files[0]["outcome"] as? String == "failed")
        #expect(store.progress() == nil)
    }
}
#endif
