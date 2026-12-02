import Foundation

/// The native key-value store behind the host's `getStorageItem`.
protocol NativeUpdateEventStorage: AnyObject {
    func storageItem(_ key: String) -> String?
    func setStorageItem(_ key: String, value: String?)
}

protocol QueuedNativeUpdateHost: NativeUpdateHost, NativeUpdateEventStorage {}

extension QueuedNativeUpdateHost {
    func recordEvent(_ name: String, payload: [String: Any], occurredAt: Date, cohort: String) {
        NativeUpdateEvents.append(name: name, payload: payload, occurredAt: occurredAt,
                                  build: NativeUpdateEvents.build(appVersion: appVersion, minBundleId: minBundleId, cohort: cohort), to: self)
    }

    func removeEvent(_ name: String) { NativeUpdateEvents.remove(name: name, from: self) }
}

// MARK: - Events

/// Plugin hook calls for the next `HotUpdater.init` to replay, oldest first,
/// as a JSON array of `{ name, payload, occurredAt }`. One lock guards every
/// append and take in the process, so a take never loses an append.
enum NativeUpdateEvents {
    static let storageKey = "hot-updater/native-update-events"
    static let maxEventsPerName = 20

    private static let lock = NSLock()

    /// What an event is reported under: the native build (its app version and
    /// the minimum bundle ID its build generated) and the cohort.
    static func build(appVersion: String?, minBundleId: String, cohort: String) -> String {
        "\(appVersion ?? "")|\(minBundleId)|\(normalizeCohortValue(cohort))"
    }

    /// Appends an event of the native `build` it happened in, dropping the
    /// oldest of the same name beyond `maxEventsPerName`.
    static func append(
        name: String,
        payload: [String: Any],
        occurredAt: Date,
        build: String,
        to storage: NativeUpdateEventStorage
    ) {
        lock.lock()
        defer { lock.unlock() }

        var events = read(storage)
        events.append([
            "name": name,
            "payload": payload,
            "occurredAt": NSNumber(value: Int64((occurredAt.timeIntervalSince1970 * 1000).rounded())),
            "build": build,
        ] as [String: Any])
        let sameName = events.indices.filter { (events[$0] as? [String: Any])?["name"] as? String == name }
        if sameName.count > maxEventsPerName {
            for index in sameName.prefix(sameName.count - maxEventsPerName).reversed() {
                events.remove(at: index)
            }
        }
        guard let data = try? JSONSerialization.data(withJSONObject: events),
              let value = String(data: data, encoding: .utf8) else {
            NSLog("[HotUpdater] Failed to queue \(name)")
            return
        }
        storage.setStorageItem(storageKey, value: value)
    }

    /// The queued events as a JSON array, or nil when there are none; the
    /// queue is cleared either way.
    /// Drops every queued event named `name`.
    static func remove(name: String, from storage: NativeUpdateEventStorage) {
        lock.lock()
        defer { lock.unlock() }
        let kept = read(storage).filter { ($0 as? [String: Any])?["name"] as? String != name }
        guard !kept.isEmpty,
              let data = try? JSONSerialization.data(withJSONObject: kept) else {
            storage.setStorageItem(storageKey, value: nil)
            return
        }
        storage.setStorageItem(storageKey, value: String(data: data, encoding: .utf8))
    }

    /// Takes the events of the current native `build` and cohort, clearing the
    /// queue. An event of another, such as the app version before an upgrade
    /// or a cohort set since, is dropped so none is reported against a release
    /// or cohort it did not happen in.
    static func take(from storage: NativeUpdateEventStorage, build: String) -> String? {
        lock.lock()
        defer { lock.unlock() }

        guard let stored = storage.storageItem(storageKey) else {
            return nil
        }
        storage.setStorageItem(storageKey, value: nil)
        let events = (parse(stored) ?? []).filter { ($0 as? [String: Any])?["build"] as? String == build }
        guard !events.isEmpty,
              let data = try? JSONSerialization.data(withJSONObject: events) else {
            return nil
        }
        return String(data: data, encoding: .utf8)
    }

    private static func read(_ storage: NativeUpdateEventStorage) -> [Any] {
        storage.storageItem(storageKey).flatMap(parse) ?? []
    }

    private static func parse(_ value: String) -> [Any]? {
        try? JSONSerialization.jsonObject(with: Data(value.utf8)) as? [Any]
    }
}
