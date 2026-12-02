import Foundation

/// The file a launch leaves when its process dies before first content. Each
/// instance keeps its own in its own bundle store, so only that instance's
/// next start reads it, rolls back the bundle it names, and records the crash
/// in its own history. The file's location says whose it is.
enum HotUpdaterCrashMarker {
    static let filename = PendingCrashRecovery.markerFilename

    /// `<documents>/bundle-store/recovery-crash-marker.json` for main,
    /// `<documents>/hot-updater-instances/<name>/bundle-store/...` otherwise.
    static func url(for environment: HotUpdaterInstanceEnvironment, documentsPath: String) -> URL {
        URL(fileURLWithPath: environment.bundleStorePath(documentsPath: documentsPath), isDirectory: true)
            .appendingPathComponent(filename)
    }

    /// Bundle staging prunes files inside the store while the old runtime can
    /// still crash. Keep its complete candidate beside the store on the same volume.
    static func candidateURL(for marker: URL) -> URL {
        marker.deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("hot-updater-recovery-launch.json")
    }

    /// Reads and deletes the marker; nil when there is none.
    static func consume(at url: URL, forBuild build: String? = nil) -> PendingCrashRecovery? {
        guard FileManager.default.fileExists(atPath: url.path) else {
            return nil
        }

        defer {
            try? FileManager.default.removeItem(at: url)
        }

        do {
            let data = try Data(contentsOf: url)
            let json = try JSONSerialization.jsonObject(with: data) as? [String: Any] ?? [:]
            if let build, json["build"] as? String != build { return nil }
            return PendingCrashRecovery.from(json: json)
        } catch {
            NSLog("[HotUpdaterRecovery] Failed to read crash marker: \(error)")
            return nil
        }
    }

    @discardableResult
    static func write(bundleId: String?, shouldRollback: Bool, to url: URL, build: String? = nil) -> Bool {
        do {
            try FileManager.default.createDirectory(
                at: url.deletingLastPathComponent(),
                withIntermediateDirectories: true,
                attributes: nil
            )

            var payload: [String: Any] = [
                "bundleId": bundleId ?? NSNull(),
                "shouldRollback": shouldRollback,
            ]
            payload["build"] = build
            let data = try JSONSerialization.data(withJSONObject: payload)
            try data.write(to: url, options: .atomic)
            return true
        } catch {
            NSLog("[HotUpdaterRecovery] Failed to write crash marker: \(error)")
            return false
        }
    }
}
