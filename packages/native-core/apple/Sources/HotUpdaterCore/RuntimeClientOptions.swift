import Foundation

// MARK: - Public API

/// Selects the catalog for the installed native build.
public enum RuntimeUpdateStrategy: Int, Sendable {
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
public enum RuntimeUpdateStatus: Int, Sendable {
    case update
    case rollback
}

/// The update server and request defaults of a native client.
public struct RuntimeClientOptions: Sendable {
    /// The server exposing the Hot Updater v1 client HTTP protocol. Empty
    /// when each check supplies its own, as the app's JavaScript does.
    public let baseURL: String
    /// Sent with every request; a check's own headers override them.
    public let requestHeaders: [String: String]
    /// Seconds each request may take, unless a check sets its own.
    public let requestTimeout: TimeInterval
    /// Bundle containing the native configuration and embedded resources.
    public let bundle: Bundle
    /// Storage namespace for this runtime.
    public let name: String
    /// Channel this native build ships with.
    public let channel: String?
    /// Selects the fingerprint update strategy, over the fingerprint the
    /// build embedded.
    public let fingerprintHash: String?
    /// The PEM key bundle signatures are verified with, over the
    /// `HOT_UPDATER_PUBLIC_KEY` Info.plist key.
    public let publicKey: String?

    public init(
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
}

/// Options for a single update check.
public struct RuntimeCheckOptions: Sendable {
    public let updateStrategy: RuntimeUpdateStrategy
    /// Checks this channel instead of the current one. The switch is only
    /// persisted once the returned update is staged.
    public let channel: String?
    /// Merged over the instance's headers; these win.
    public let requestHeaders: [String: String]
    /// Seconds each request may take; nil uses the instance's.
    public let requestTimeout: TimeInterval?
    /// The server for this check, over the instance's. A runtime SDK whose
    /// app passes the server in JavaScript sets it on every check. A check
    /// to another server sends only its own headers, never the instance's.
    public let baseURL: String?
    /// The native target of this binary, an opaque ID its runtime SDK
    /// defines. A Release that requires a native target is selected only when
    /// it equals this one, and a bundle whose manifest requires one is
    /// downloaded only then. Nil selects only Releases that require none.
    public let nativeCompatibilityKey: String?

    public init(
        updateStrategy: RuntimeUpdateStrategy,
        channel: String? = nil,
        requestHeaders: [String: String] = [:],
        requestTimeout: TimeInterval? = nil,
        baseURL: String? = nil,
        nativeCompatibilityKey: String? = nil
    ) {
        self.updateStrategy = updateStrategy
        self.channel = channel
        self.requestHeaders = requestHeaders
        self.requestTimeout = requestTimeout
        self.baseURL = baseURL
        self.nativeCompatibilityKey = nativeCompatibilityKey
    }
}
