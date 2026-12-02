import Foundation

// MARK: - Public API

/// How the server matches the app to a Release catalog, as the
/// `updateStrategy` of `HotUpdater.init`.
@objc public enum HotUpdaterUpdateStrategy: Int {
    case appVersion
    case fingerprint

    /// The name JavaScript uses in plugin events.
    var name: String {
        switch self {
        case .appVersion: return "appVersion"
        case .fingerprint: return "fingerprint"
        }
    }
}

/// Whether an update moves the app forward or back.
@objc public enum HotUpdaterUpdateStatus: Int {
    case update
    case rollback
}

/// The values JavaScript passes to `HotUpdater.init`: the server and the
/// request defaults of a `HotUpdaterInstance`.
@objc public final class HotUpdaterOptions: NSObject, @unchecked Sendable {
    /// The server exposing the Hot Updater v1 client HTTP protocol.
    @objc public let baseURL: String
    /// Sent with every request; a check's own headers override them.
    @objc public let requestHeaders: [String: String]
    /// Seconds each request may take, unless a check sets its own.
    @objc public let requestTimeout: TimeInterval
    /// The bundle that holds the embedded `main.jsbundle` and the
    /// `HOT_UPDATER_*` Info.plist keys: a brownfield XCFramework passes its
    /// own bundle.
    @objc public let bundle: Bundle
    /// Keeps this instance's staged bundles, channel, and queued events apart
    /// from every other name's, like a Firebase app name: 1 to 32 of `a-z`,
    /// `0-9`, and `-`. Instances with the same name share them. `"main"`, the
    /// default, is the state the TurboModule and `HotUpdater.bundleURL()` use.
    @objc public let name: String
    /// The channel this build ships with, before any runtime switch, over
    /// the `HOT_UPDATER_CHANNEL` Info.plist key. Keep it the same from the
    /// first launch on: it is part of the storage isolation key, so a change
    /// deletes the downloaded bundles. To check another channel at runtime,
    /// pass `channel` to `checkForUpdate`.
    @objc public let channel: String?
    /// Selects the fingerprint update strategy, over the fingerprint the
    /// build embedded.
    @objc public let fingerprintHash: String?
    /// The PEM key bundle signatures are verified with, over the
    /// `HOT_UPDATER_PUBLIC_KEY` Info.plist key.
    @objc public let publicKey: String?

    /// `channel`, `fingerprintHash`, and `publicKey` left nil (or empty) read
    /// the instance's Info.plist: `bundle`'s, then, for `main`, the app's.
    /// Instances of one name share their state, so a second instance of a
    /// name with another bundle or another of these values throws.
    @objc public init(
        baseURL: String,
        requestHeaders: [String: String] = [:],
        requestTimeout: TimeInterval = 5,
        bundle: Bundle = .main,
        name: String = "main",
        channel: String? = nil,
        fingerprintHash: String? = nil,
        publicKey: String? = nil
    ) {
        self.baseURL = baseURL
        self.requestHeaders = requestHeaders
        self.requestTimeout = requestTimeout
        self.bundle = bundle
        self.name = name
        self.channel = channel
        self.fingerprintHash = fingerprintHash
        self.publicKey = publicKey
    }

    /// The initializer without the embedded values, for Objective-C, where
    /// the defaults above don't apply.
    @available(swift, obsoleted: 1.0, message: "Use init(baseURL:requestHeaders:requestTimeout:bundle:name:channel:fingerprintHash:publicKey:)")
    @objc(initWithBaseURL:requestHeaders:requestTimeout:bundle:name:)
    public convenience init(
        objcBaseURL baseURL: String,
        requestHeaders: [String: String],
        requestTimeout: TimeInterval,
        bundle: Bundle,
        name: String
    ) {
        self.init(
            baseURL: baseURL,
            requestHeaders: requestHeaders,
            requestTimeout: requestTimeout,
            bundle: bundle,
            name: name,
            channel: nil,
            fingerprintHash: nil,
            publicKey: nil
        )
    }

    /// The initializer without `name`, for Objective-C.
    @available(swift, obsoleted: 1.0, message: "Use init(baseURL:requestHeaders:requestTimeout:bundle:name:channel:fingerprintHash:publicKey:)")
    @objc(initWithBaseURL:requestHeaders:requestTimeout:bundle:)
    public convenience init(
        objcBaseURL baseURL: String,
        requestHeaders: [String: String],
        requestTimeout: TimeInterval,
        bundle: Bundle
    ) {
        self.init(
            baseURL: baseURL,
            requestHeaders: requestHeaders,
            requestTimeout: requestTimeout,
            bundle: bundle,
            name: "main",
            channel: nil,
            fingerprintHash: nil,
            publicKey: nil
        )
    }
}

/// The values JavaScript passes to `checkForUpdate`.
@objc public final class HotUpdaterCheckOptions: NSObject, @unchecked Sendable {
    @objc public let updateStrategy: HotUpdaterUpdateStrategy
    /// Checks this channel instead of the current one. The switch is only
    /// persisted once the returned update is staged.
    @objc public let channel: String?
    /// Merged over the instance's headers; these win.
    @objc public let requestHeaders: [String: String]
    /// Seconds each request may take; nil uses the instance's.
    public let requestTimeout: TimeInterval?

    public init(
        updateStrategy: HotUpdaterUpdateStrategy,
        channel: String? = nil,
        requestHeaders: [String: String] = [:],
        requestTimeout: TimeInterval? = nil
    ) {
        self.updateStrategy = updateStrategy
        self.channel = channel
        self.requestHeaders = requestHeaders
        self.requestTimeout = requestTimeout
    }

    @objc public convenience init(updateStrategy: HotUpdaterUpdateStrategy, channel: String?) {
        self.init(updateStrategy: updateStrategy, channel: channel, requestHeaders: [:], requestTimeout: nil)
    }

    /// The full initializer for Objective-C, where `requestTimeout` is seconds
    /// as an `NSNumber`, or nil for the instance's.
    @available(swift, obsoleted: 1.0, message: "Use init(updateStrategy:channel:requestHeaders:requestTimeout:)")
    @objc(initWithUpdateStrategy:channel:requestHeaders:requestTimeout:)
    public convenience init(
        updateStrategy: HotUpdaterUpdateStrategy,
        channel: String?,
        requestHeaders: [String: String],
        objcRequestTimeout: NSNumber?
    ) {
        self.init(
            updateStrategy: updateStrategy,
            channel: channel,
            requestHeaders: requestHeaders,
            requestTimeout: objcRequestTimeout?.doubleValue
        )
    }

    /// `requestTimeout` for Objective-C: seconds, or nil for the instance's.
    @available(swift, obsoleted: 1.0, message: "Use requestTimeout")
    @objc(requestTimeout) public var objcRequestTimeout: NSNumber? {
        requestTimeout.map { NSNumber(value: $0) }
    }
}

/// Objective-C and Swift facade over the selected native update.
@objc public final class HotUpdaterUpdate: NSObject, @unchecked Sendable {
    private let value: NativeUpdateResult

    init(_ value: NativeUpdateResult) { self.value = value }

    @objc(identifier) public var id: String { value.id }
    @objc public var releaseId: String? { value.releaseId }
    @objc public var status: HotUpdaterUpdateStatus { value.status == .update ? .update : .rollback }
    @objc public var shouldForceUpdate: Bool { value.shouldForceUpdate }
    @objc public var message: String? { value.message }
    @objc public var rolloutCohortCount: Int { value.rolloutCohortCount }
    @objc public var targetCohorts: [String] { value.targetCohorts }
    @objc public var transitionKind: String { value.transitionKind }
    @objc public var label: NSNumber? { value.label }

    var bundleId: String { value.bundleId }

    public func updateBundle(onProgress: ((Double) -> Void)? = nil) async throws -> Bool {
        try await value.updateBundle(onProgress: onProgress)
    }

    /// `updateBundle(onProgress:)` for Objective-C; completes on the main queue.
    @objc(updateBundleWithProgress:completion:)
    public func updateBundle(
        onProgress: ((Double) -> Void)?,
        completion: @escaping (Bool, Error?) -> Void
    ) {
        Task {
            do {
                let staged = try await value.updateBundle(onProgress: onProgress)
                DispatchQueue.main.async { completion(staged, nil) }
            } catch {
                DispatchQueue.main.async { completion(false, error) }
            }
        }
    }
}

extension HotUpdaterOptions {
    var runtimeOptions: RuntimeClientOptions {
        RuntimeClientOptions(baseURL: baseURL, requestHeaders: requestHeaders, requestTimeout: requestTimeout,
                             bundle: bundle, name: name, channel: channel, fingerprintHash: fingerprintHash, publicKey: publicKey)
    }
}

extension NativeCheckRequest {
    init(_ options: HotUpdaterOptions, _ check: HotUpdaterCheckOptions, allowsOlderThanBuiltIn: Bool = false) {
        let settings = RuntimeCheckOptions(updateStrategy: check.updateStrategy == .appVersion ? .appVersion : .fingerprint,
                                           channel: check.channel, requestHeaders: check.requestHeaders, requestTimeout: check.requestTimeout)
        self.init(options.runtimeOptions, settings, allowsOlderThanBuiltIn: allowsOlderThanBuiltIn)
    }
}

extension HotUpdaterInstanceEnvironment {
    static func main(config: HotUpdaterConfig) -> Self { main(config: config.state) }

    init(name: String, bundle: Bundle, config: HotUpdaterConfig = .shared,
         channel: String? = nil, fingerprintHash: String? = nil, publicKey: String? = nil) throws {
        try self.init(runtimeName: name, bundle: bundle, config: config.state,
                      channel: channel, fingerprintHash: fingerprintHash, publicKey: publicKey)
        // Main's runtime is told apart by the bundle it runs, so a named
        // instance embeds a bundle of its own.
        if name != Self.mainName, bundle == Bundle.main {
            throw NativeUpdateCheckError.hotUpdater(
                "A named HotUpdater instance needs its own bundle, not Bundle.main: \(name)"
            )
        }
    }

    init(options: HotUpdaterOptions, config: HotUpdaterConfig = .shared) throws {
        try self.init(name: options.name, bundle: options.bundle, config: config, channel: options.channel,
                      fingerprintHash: options.fingerprintHash, publicKey: options.publicKey)
    }
}

extension SignatureVerifier {
    static func getPublicKeyFromConfig(_ config: HotUpdaterConfig) -> String? {
        getPublicKeyFromConfig(config.state)
    }
}
