public import HotUpdaterCore
internal import NitroModules

@MainActor
public enum HotUpdaterBridge {
    private static var client: HotUpdaterClient?

    fileprivate static func configuredClient() throws -> HotUpdaterClient {
        guard let client else { throw RuntimeError("Configure HotUpdaterBridge before starting Nitro UI.") }
        return client
    }

    /// Register the process client used by the release loader before starting JS.
    public static func configure(_ client: HotUpdaterClient) {
        self.client = client
    }
}

final class HybridUpdater: HybridUpdaterSpec {
    static func resetChannel() throws -> any Promise<Bool> {
        .async {
            let client = try await HotUpdaterBridge.configuredClient()
            return await client.resetChannel()
        }
    }

    static func checkForUpdate(strategy: UpdateStrategy, channel: String?) throws -> any Promise<(any HybridUpdateSpec)?> {
        .async {
            let client = try await HotUpdaterBridge.configuredClient()
            let check = HotUpdaterCheckOptions(updateStrategy: strategy == .appversion ? .appVersion : .fingerprint, channel: channel)
            guard let update = try await client.checkForUpdate(check) else { return nil }
            return try HybridUpdate(update)
        }
    }
}

final class HybridUpdate: HybridUpdateSpec {
    private let update: HotUpdaterUpdate

    init(_ update: HotUpdaterUpdate) throws {
        self.update = update
        try super.init()
    }

    var id: String { update.id }
    var releaseId: String? { update.releaseId }
    var message: String? { update.message }
    var transitionKind: String { update.transitionKind }
    var shouldForceUpdate: Bool { update.shouldForceUpdate }
    var status: UpdateStatus { update.status == .update ? .update : .rollback }

    func updateBundle() throws -> any Promise<Bool> {
        .async { [update] in try await update.updateBundle() }
    }
}
