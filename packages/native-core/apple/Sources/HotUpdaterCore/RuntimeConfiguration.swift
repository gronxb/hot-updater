import Foundation

/// Configuration captured by one standalone runtime.
final class RuntimeConfiguration {
    static let shared = RuntimeConfiguration()

    struct Overrides: Equatable {
        var fingerprintHash: String?
        var publicKey: String?
        var channel: String?
        var isolationKey: String?
    }

    // A host changing several defaults holds this lock across the update.
    let lock = NSLock()
    var storedBundle: Bundle
    var storedOverrides: Overrides
    var storedBuildFingerprintHash: String?

    var bundle: Bundle {
        lock.lock(); defer { lock.unlock() }
        return storedBundle
    }
    var overrides: Overrides {
        lock.lock(); defer { lock.unlock() }
        return storedOverrides
    }
    var buildFingerprintHash: String? {
        lock.lock(); defer { lock.unlock() }
        return storedBuildFingerprintHash
    }

    func snapshot() -> (overrides: Overrides, bundle: Bundle, buildFingerprintHash: String?) {
        lock.lock()
        defer { lock.unlock() }
        return (storedOverrides, storedBundle, storedBuildFingerprintHash)
    }

    init(bundle: Bundle = .main, overrides: Overrides = Overrides()) {
        storedBundle = bundle
        storedOverrides = overrides
        storedBuildFingerprintHash = overrides.fingerprintHash
    }

    func infoValue(forKey key: String) -> String? {
        Self.infoValue(forKey: key, bundle: bundle)
    }

    static func infoValue(forKey key: String, bundle: Bundle) -> String? {
        for source in [bundle, Bundle.main] {
            if let value = source.object(forInfoDictionaryKey: key) as? String, !value.isEmpty {
                return value
            }
        }
        return nil
    }

}
