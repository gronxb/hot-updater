import Foundation

/// Main's programmatic configuration and recorded bundle.
///
/// `HotUpdaterOptions` of the `main` instance record their `channel`,
/// `fingerprintHash`, and `publicKey` here before main's impl exists; they
/// take priority over the `HOT_UPDATER_*` Info.plist keys. The deprecated
/// `HotUpdater.configure` writes the same values. Named instances never read
/// it.
@objcMembers
public class HotUpdaterConfig: NSObject {
    public static let shared = HotUpdaterConfig(state: .shared, log: { NSLog("%@", $0) })

    /// Main's values over its Info.plist keys. Nil means none; an empty
    /// fingerprint hash, which only `configure` can set, means none for the
    /// isolation key without falling back to Info.plist.
    typealias Overrides = RuntimeConfiguration.Overrides

    /// Which of main's values a main `HotUpdaterOptions` set, until a
    /// deprecated `configure` call takes them over.
    private struct OptionFields {
        var fingerprintHash = false
        var publicKey = false
        var channel = false

        static let all = OptionFields(fingerprintHash: true, publicKey: true, channel: true)
    }

    /// Guards the values. Lock order: `HotUpdaterMainBundle`'s lock, then
    /// this one. Code holding this lock never takes the other, and `log` runs
    /// after it is released.
    let state: RuntimeConfiguration
    private var lock: NSLock { state.lock }
    private let log: (String) -> Void
    /// Runs in `claimOptions` between its check and its record, with the
    /// lock held.
    private let onOptionsChecked: (() -> Void)?

    private var _optionFields = OptionFields()

    public override convenience init() {
        self.init(log: { NSLog("%@", $0) })
    }

    /// `log` receives the warning a `configure` call over main's options
    /// logs. `onOptionsChecked` runs inside `claimOptions` between its check
    /// and its record, to show no legacy write lands there.
    init(state: RuntimeConfiguration = RuntimeConfiguration(), log: @escaping (String) -> Void, onOptionsChecked: (() -> Void)? = nil) {
        self.state = state
        self.log = log
        self.onOptionsChecked = onOptionsChecked
        super.init()
    }

    /// The bundle that holds the embedded `main.jsbundle`, which
    /// `HotUpdater.bundleURL(bundle:)` records. A brownfield XCFramework passes
    /// its own bundle, so reloads find its embedded bundle and assets, and the
    /// `HOT_UPDATER_*` keys the CLI writes into its Info.plist apply.
    public var bundle: Bundle {
        get { lock.lock(); defer { lock.unlock() }; return state.storedBundle }
        set { lock.lock(); defer { lock.unlock() }; state.storedBundle = newValue }
    }

    /// The fingerprint this build embedded, or nil for an app without one.
    /// The core package compiles without the generated source, so
    /// `HotUpdaterImpl` sets it on `shared` before anything resolves an
    /// instance's values.
    var buildFingerprintHash: String? {
        get { lock.lock(); defer { lock.unlock() }; return state.storedBuildFingerprintHash }
        set { lock.lock(); defer { lock.unlock() }; state.storedBuildFingerprintHash = newValue }
    }

    /// Reads a `HOT_UPDATER_*` Info.plist value from `bundle`, then from the
    /// host app's main bundle.
    @objc(infoValueForKey:)
    public func infoValue(forKey key: String) -> String? {
        Self.infoValue(forKey: key, bundle: bundle)
    }

    /// A `HOT_UPDATER_*` Info.plist value from `bundle`, then from the host
    /// app's main bundle.
    static func infoValue(forKey key: String, bundle: Bundle) -> String? {
        RuntimeConfiguration.infoValue(forKey: key, bundle: bundle)
    }

    /// The values main reads; Hot Updater's own code uses this, never the
    /// deprecated properties below.
    var overrides: Overrides {
        get { lock.lock(); defer { lock.unlock() }; return state.storedOverrides }
        set { lock.lock(); defer { lock.unlock() }; state.storedOverrides = newValue }
    }

    /// Checks the values a main `HotUpdaterOptions` set against the ones
    /// main holds, then records them, in one step under the lock the
    /// deprecated `configure` and setters write under: a legacy write lands
    /// before it, and conflicts, or after it, and warns. nil keeps a value,
    /// and an empty held value is none, as main resolves it.
    /// - Throws: the conflict `conflict(field)` returns, recording nothing.
    func claimOptions(
        channel: String?,
        fingerprintHash: String?,
        publicKey: String?,
        conflict: (String) -> Error
    ) throws {
        lock.lock()
        defer { lock.unlock() }
        let fields: [(name: String, requested: String?, held: String?)] = [
            ("channel", channel, state.storedOverrides.channel),
            ("fingerprintHash", fingerprintHash, state.storedOverrides.fingerprintHash),
            ("publicKey", publicKey, state.storedOverrides.publicKey),
        ]
        for field in fields {
            guard let requested = field.requested,
                  let held = field.held, !held.isEmpty,
                  held != requested else {
                continue
            }
            throw conflict(field.name)
        }
        onOptionsChecked?()
        if let channel {
            state.storedOverrides.channel = channel
            _optionFields.channel = true
        }
        if let fingerprintHash {
            state.storedOverrides.fingerprintHash = fingerprintHash
            _optionFields.fingerprintHash = true
        }
        if let publicKey {
            state.storedOverrides.publicKey = publicKey
            _optionFields.publicKey = true
        }
    }

    /// The deprecated `configure` and setters: `update` writes the values,
    /// as it always has. When it changes a value main's options set, it logs
    /// one warning naming them; the `touched` values then belong to the
    /// legacy API, so a later call warns only after options set them again.
    private func replace(touching touched: OptionFields, _ update: (inout Overrides) -> Void) {
        lock.lock()
        let previous = state.storedOverrides
        update(&state.storedOverrides)
        let overrides = state.storedOverrides
        let fields = OptionFields(
            fingerprintHash: _optionFields.fingerprintHash && touched.fingerprintHash,
            publicKey: _optionFields.publicKey && touched.publicKey,
            channel: _optionFields.channel && touched.channel
        )
        _optionFields.fingerprintHash = _optionFields.fingerprintHash && !touched.fingerprintHash
        _optionFields.publicKey = _optionFields.publicKey && !touched.publicKey
        _optionFields.channel = _optionFields.channel && !touched.channel
        lock.unlock()

        var changes: [String] = []
        if fields.channel, previous.channel != overrides.channel {
            changes.append("channel \(Self.describe(previous.channel)) -> \(Self.describe(overrides.channel))")
        }
        if fields.fingerprintHash, previous.fingerprintHash != overrides.fingerprintHash {
            changes.append(
                "fingerprintHash \(Self.describe(previous.fingerprintHash)) -> \(Self.describe(overrides.fingerprintHash))"
            )
        }
        // Never the key itself.
        if fields.publicKey, previous.publicKey != overrides.publicKey {
            changes.append("publicKey")
        }
        guard !changes.isEmpty else {
            return
        }
        log(
            "[HotUpdater] HotUpdater.configure replaced values HotUpdaterOptions set: "
                + changes.joined(separator: ", ")
                + ". configure is deprecated: pass channel, fingerprintHash, and publicKey to HotUpdaterOptions."
        )
    }

    private static func describe(_ value: String?) -> String {
        value.map { "\"\($0)\"" } ?? "nil"
    }

    @available(*, deprecated, message: "Pass fingerprintHash to HotUpdaterOptions.")
    public var fingerprintHash: String? {
        get { overrides.fingerprintHash }
        set { replace(touching: OptionFields(fingerprintHash: true)) { $0.fingerprintHash = newValue } }
    }

    @available(*, deprecated, message: "Pass publicKey to HotUpdaterOptions.")
    public var publicKey: String? {
        get { overrides.publicKey }
        set { replace(touching: OptionFields(publicKey: true)) { $0.publicKey = newValue } }
    }

    @available(*, deprecated, message: "Pass channel to HotUpdaterOptions.")
    public var channel: String? {
        get { overrides.channel }
        set { replace(touching: OptionFields(channel: true)) { $0.channel = newValue } }
    }

    /// When set, used verbatim as the storage isolation key, bypassing the
    /// default `hotupdater_{fingerprint}_{minBundleId}_{channel}_` (fingerprint
    /// strategy) or `hotupdater_{appVersion}_{channel}_` composition.
    @available(*, deprecated, message: "Fingerprint downloads now survive native releases that ship the same artifact, so no isolation key is needed.")
    public var isolationKey: String? {
        get { overrides.isolationKey }
        set { replace(touching: OptionFields()) { $0.isolationKey = newValue } }
    }

    /// Replaces all four values. Deprecated with `HotUpdater.configure`.
    @available(*, deprecated, message: "Pass channel, fingerprintHash, and publicKey to HotUpdaterOptions. Fingerprint downloads now survive native releases that ship the same artifact.")
    @objc(configureWithFingerprintHash:publicKey:channel:isolationKey:)
    public func configureWithFingerprintHash(_ fingerprintHash: String?, publicKey: String?, channel: String?, isolationKey: String?) {
        replace(touching: .all) {
            $0 = Overrides(
                fingerprintHash: fingerprintHash,
                publicKey: publicKey,
                channel: channel,
                isolationKey: isolationKey
            )
        }
    }

    @available(*, deprecated, message: "Pass channel, fingerprintHash, and publicKey to HotUpdaterOptions.")
    public func clear() {
        replace(touching: .all) { $0 = Overrides() }
    }
}
