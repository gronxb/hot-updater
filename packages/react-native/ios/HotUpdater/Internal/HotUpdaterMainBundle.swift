import Foundation

extension ArtifactEntry {
    /// Legacy React Native manifests may contain a nested bundle or main.jsbundle.
    static let reactNative = ArtifactEntry(path: "index.ios.bundle") { path in
        let name = (path as NSString).lastPathComponent
        return name.hasSuffix(".bundle") || name == "main.jsbundle"
    }
}

/// The bundle and options main works with. Main is one service like any
/// name: its storage and isolation key come from the first bundle and values
/// it is given, so a main `HotUpdaterInstance` with another bundle, channel,
/// fingerprint hash, or public key would read them over state keyed by the
/// first.
final class HotUpdaterMainBundle {
    static let shared = HotUpdaterMainBundle()

    /// Lock order: this lock, then `HotUpdaterConfig`'s, which `claim` and
    /// `implEnvironment` take while holding it.
    private let lock = NSLock()
    private var bundle: Bundle?
    /// What main's impl was created from, which fixed its isolation key:
    /// the config's values, the bundle, and the values they resolved to.
    /// Nil until the impl exists.
    private var created: (
        overrides: HotUpdaterConfig.Overrides,
        bundle: Bundle,
        values: HotUpdaterInstanceEnvironment.MainValues
    )?
    private let config: HotUpdaterConfig

    init(config: HotUpdaterConfig = .shared) {
        self.config = config
    }

    /// Makes `options.bundle` main's and records `options`' channel,
    /// fingerprint hash, and public key in `config` for a main
    /// `HotUpdaterInstance`, before main's impl exists. A value left nil
    /// keeps what main has. Throws when main already works with another
    /// bundle, or already holds another of these values: from an earlier
    /// main instance, from the deprecated `HotUpdater.configure`, or because
    /// main's impl was created with another.
    func claim(_ options: HotUpdaterOptions) throws {
        try claim(
            options.bundle,
            channel: options.channel,
            fingerprintHash: options.fingerprintHash,
            publicKey: options.publicKey
        )
    }

    func claim(
        _ bundle: Bundle,
        channel: String? = nil,
        fingerprintHash: String? = nil,
        publicKey: String? = nil
    ) throws {
        lock.lock()
        defer { lock.unlock() }
        if let claimed = self.bundle, claimed != bundle {
            throw Self.conflict("bundle")
        }
        let channel = HotUpdaterInstanceEnvironment.optionValue(channel)
        let fingerprintHash = HotUpdaterInstanceEnvironment.optionValue(fingerprintHash)
        let publicKey = HotUpdaterInstanceEnvironment.optionValue(publicKey)
        if let created {
            // The impl's key is fixed: what this instance resolves to, its
            // options, then the config the impl was created with, then the
            // proposed bundle's Info.plist and the app's, must be it.
            let proposed = HotUpdaterInstanceEnvironment.resolveMain(
                overrides: HotUpdaterConfig.Overrides(
                    fingerprintHash: fingerprintHash ?? created.overrides.fingerprintHash,
                    publicKey: publicKey ?? created.overrides.publicKey,
                    channel: channel ?? created.overrides.channel,
                    isolationKey: created.overrides.isolationKey
                ),
                bundle: bundle,
                buildFingerprintHash: config.buildFingerprintHash
            )
            try Self.check(proposed.defaultChannel, against: created.values.defaultChannel, field: "channel")
            try Self.check(
                proposed.isolationFingerprintHash,
                against: created.values.isolationFingerprintHash,
                field: "fingerprintHash"
            )
            try Self.check(proposed.publicKey, against: created.values.publicKey, field: "publicKey")
        } else {
            // Checked and recorded in one step under the config's lock.
            try config.claimOptions(
                channel: channel,
                fingerprintHash: fingerprintHash,
                publicKey: publicKey,
                conflict: Self.conflict
            )
        }
        self.bundle = bundle
        config.bundle = bundle
    }

    /// Records the bundle `HotUpdater.bundleURL(bundle:)` launches main with,
    /// so a later instance with another bundle throws. That static API keeps
    /// recording each bundle it is given, as it always has.
    func note(_ bundle: Bundle) {
        lock.lock()
        defer { lock.unlock() }
        if self.bundle == nil {
            self.bundle = bundle
        }
        config.bundle = bundle
    }

    /// The environment main's impl is built from: main's values fixed from
    /// one read of `config`, which from then on a main instance must match.
    /// The impl reads only this snapshot, so a `configure` call racing its
    /// creation can't leave it apart from what is recorded here.
    /// The impl reads the bundle it was created with as main's bundle, so
    /// that bundle becomes main's: a later main instance with another bundle
    /// throws, as after a claim.
    func implEnvironment() -> HotUpdaterInstanceEnvironment {
        lock.lock()
        defer { lock.unlock() }
        let overrides = config.overrides
        let bundle = config.bundle
        let values = HotUpdaterInstanceEnvironment.resolveMain(
            overrides: overrides,
            bundle: bundle,
            buildFingerprintHash: config.buildFingerprintHash
        )
        if created == nil {
            created = (overrides, bundle, values)
            if self.bundle == nil {
                self.bundle = bundle
            }
        }
        return HotUpdaterInstanceEnvironment.main(config: config).snapshot(values)
    }

    /// A value the instance resolves to conflicts with the one main's impl
    /// uses whenever they differ, even where one of them is none.
    private static func check(_ value: String?, against inUse: String?, field: String) throws {
        guard value != inUse else {
            return
        }
        throw conflict(field)
    }

    private static func conflict(_ field: String) -> Error {
        NativeUpdateCheckError.hotUpdater(
            "HotUpdater instance \"\(HotUpdaterInstanceEnvironment.mainName)\" was already created with another \(field)"
        )
    }
}
