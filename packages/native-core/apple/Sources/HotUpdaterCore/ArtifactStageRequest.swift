import Foundation

/// The artifact parameters accepted by both the native checker and the JS bridge.
struct ArtifactStageRequest {
    typealias Reject = (String, String, NSError) -> Void
    private typealias StagePlan = (assets: [String: ChangedAssetDescriptor], fileResolver: ArtifactFileResolver?)

    let bundleId: String
    let manifestUrl: URL
    let manifestFileHash: String
    let archiveUrl: URL?
    let assets: [String: ChangedAssetDescriptor]
    let fileResolver: ArtifactFileResolver?
    let selection: PersistedSelection?
    /// The binary's native target, which a manifest that requires one must equal.
    let nativeCompatibilityKey: String?

    static func parse(_ data: [AnyHashable: Any], protocolV2: Bool,
                      onFilesResponse: ((Int, String?) -> Void)?,
                      reject: Reject) -> Self? {
        // Invalid update parameters are an invalid update response.
        guard let bundleId = data["bundleId"] as? String, !bundleId.isEmpty else {
            let error = UpdateFailure.invalidResponse.error(description: "Missing or empty 'bundleId'")
            reject("MISSING_BUNDLE_ID", error.localizedDescription, error)
            return nil
        }

        guard let manifestFileHash = data["manifestFileHash"] as? String,
              !manifestFileHash.isEmpty else {
            let error = UpdateFailure.invalidResponse.with(resource: .manifest)
                .error(description: "Missing manifest file hash")
            reject("INVALID_MANIFEST", error.localizedDescription, error)
            return nil
        }
        let manifestUrlString = data["manifestUrl"] as? String ?? ""
        guard let manifestUrl = URL(string: manifestUrlString) else {
            let error = UpdateFailure.invalidResponse.with(resource: .manifest).error(
                description: "Invalid 'manifestUrl' provided: \(manifestUrlString)"
            )
            reject("INVALID_FILE_URL", error.localizedDescription, error)
            return nil
        }
        let archiveUrl: URL?
        if let archiveUrlString = data["archiveUrl"] as? String {
            guard let parsedArchiveUrl = URL(string: archiveUrlString) else {
                let error = UpdateFailure.invalidResponse.with(resource: .archive).error(
                    description: "Invalid 'archiveUrl' provided: \(archiveUrlString)"
                )
                reject("INVALID_FILE_URL", error.localizedDescription, error)
                return nil
            }
            archiveUrl = parsedArchiveUrl
        } else {
            archiveUrl = nil
        }
        let planned: StagePlan?
        if protocolV2 {
            planned = Self.parseArtifactInstall(data, onFilesResponse: onFilesResponse, rejecter: reject)
        } else {
            // Legacy: v1 and early v2 clients call updateBundle.
            switch Self.parseFileResolver(data, required: false, onResponse: onFilesResponse) {
            case .failure(let error):
                reject("INVALID_FILE_URL", error.localizedDescription, error)
                return nil
            case .success(let resolver):
                planned = Self.parseAssets(data, requireFileHash: resolver == nil, rejecter: reject)
                    .map { ($0, resolver) }
            }
        }
        guard let planned else { return nil }
        let selection = (data["selection"] as? [String: Any]).flatMap(ArtifactStageRequest.parseSelection)
        return Self(bundleId: bundleId, manifestUrl: manifestUrl, manifestFileHash: manifestFileHash,
                    archiveUrl: archiveUrl, assets: planned.assets, fileResolver: planned.fileResolver, selection: selection,
                    nativeCompatibilityKey: data["nativeCompatibilityKey"] as? String)
    }

    private static func parseSafeByteSize(_ value: Any?) -> Int64? {
        guard let number = value as? NSNumber,
              String(cString: number.objCType) != "c" else {
            return nil
        }
        let doubleValue = number.doubleValue
        guard doubleValue.isFinite,
              doubleValue >= 0,
              doubleValue <= 9_007_199_254_740_991,
              doubleValue.rounded(.towardZero) == doubleValue else {
            return nil
        }
        return Int64(doubleValue)
    }

    /// Every changed file with its hash and URL or Hermes patch; without
    /// `requireFileHash`, also entries that hold only the Hermes patch.
    private static func parseAssets(_ data: [AnyHashable: Any],
                                    requireFileHash: Bool,
                                    rejecter reject: Reject) -> [String: ChangedAssetDescriptor]? {
        guard let assetsPayload = data["assets"] as? [String: [String: Any]] else {
            let error = UpdateFailure.invalidResponse.with(resource: .manifest)
                .error(description: "Missing manifest assets")
            reject("INVALID_MANIFEST", error.localizedDescription, error)
            return nil
        }
        return assetsPayload.reduce(into: [String: ChangedAssetDescriptor]()) { partialResult, entry in
            let fileHash = entry.value["fileHash"] as? String ?? ""
            guard !fileHash.isEmpty || !requireFileHash else {
                return
            }

            let patch = (entry.value["patch"] as? [String: Any]).flatMap(parsePatch)
            let filePayload = entry.value["file"] as? [String: Any]
            let fileUrl = (filePayload?["url"] as? String).flatMap { URL(string: $0) }
            let fileCompression = filePayload?["compression"] as? String
            guard fileUrl != nil || patch != nil,
                  !fileHash.isEmpty || fileUrl == nil else {
                return
            }

            partialResult[entry.key] = ChangedAssetDescriptor(
                fileUrl: fileUrl,
                fileHash: fileHash,
                fileCompression: fileCompression,
                patch: patch
            )
        }
    }

    /// The resolver that asks `filesUrl` for the files native downloads one
    /// by one, with the update check's headers and timeout; nil when
    /// `filesUrl` is missing and not `required`.
    private static func parseFileResolver(_ data: [AnyHashable: Any],
                                          required: Bool,
                                          onResponse: ((Int, String?) -> Void)?) -> Result<ArtifactFileResolver?, NSError> {
        let filesUrlString = data["filesUrl"] as? String ?? ""
        if filesUrlString.isEmpty && !required {
            return .success(nil)
        }
        guard !filesUrlString.isEmpty, let filesUrl = URL(string: filesUrlString) else {
            return .failure(UpdateFailure.invalidResponse.with(resource: .file).error(
                description: "Invalid 'filesUrl' provided: \(filesUrlString)"
            ))
        }
        // The update check's headers, which the artifact files request repeats.
        let headers = (data["requestHeaders"] as? [String: Any] ?? [:])
            .compactMapValues { $0 as? String }
        let timeout = (data["requestTimeout"] as? NSNumber).map { $0.doubleValue / 1000 }
            .flatMap { $0 > 0 ? $0 : nil } ?? HTTPArtifactFileResolver.defaultTimeout
        return .success(HTTPArtifactFileResolver(
            filesUrl: filesUrl,
            headers: headers,
            timeout: timeout,
            onResponse: onResponse
        ))
    }

    /// Artifact protocol v2: the Hermes patch as the only planned asset, and
    /// the resolver that asks `filesUrl` for the files native downloads one
    /// by one.
    private static func parseArtifactInstall(_ data: [AnyHashable: Any],
                                             onFilesResponse: ((Int, String?) -> Void)?,
                                             rejecter reject: Reject) -> StagePlan? {
        let fileResolver: ArtifactFileResolver?
        switch parseFileResolver(data, required: true, onResponse: onFilesResponse) {
        case .failure(let error):
            reject("INVALID_FILE_URL", error.localizedDescription, error)
            return nil
        case .success(let resolver):
            fileResolver = resolver
        }
        var assets: [String: ChangedAssetDescriptor] = [:]
        if let patchPayload = data["patch"] as? [String: Any],
           let assetPath = patchPayload["assetPath"] as? String,
           let patch = parsePatch(patchPayload) {
            assets[assetPath] = ChangedAssetDescriptor(
                fileUrl: nil,
                fileHash: "",
                fileCompression: nil,
                patch: patch
            )
        }
        return (assets, fileResolver)
    }

    private static func parsePatch(_ payload: [String: Any]) -> BsdiffPatchDescriptor? {
        guard let algorithm = payload["algorithm"] as? String,
              let baseBundleId = payload["baseBundleId"] as? String,
              let baseFileHash = payload["baseFileHash"] as? String,
              let patchFileHash = payload["patchFileHash"] as? String,
              let patchUrlString = payload["patchUrl"] as? String,
              let patchUrl = URL(string: patchUrlString)
        else {
            return nil
        }

        return BsdiffPatchDescriptor(
            algorithm: algorithm,
            baseBundleId: baseBundleId,
            baseFileHash: baseFileHash,
            patchFileHash: patchFileHash,
            patchUrl: patchUrl,
            byteSize: parseSafeByteSize(payload["byteSize"])
        )
    }

    static func parseSelection(_ data: [String: Any]) -> PersistedSelection? {
        guard let kind = data["kind"] as? String,
              let bundleId = data["bundleId"] as? String,
              let channel = data["channel"] as? String else {
            return nil
        }
        return PersistedSelection(
            kind: kind,
            releaseId: data["releaseId"] as? String,
            bundleId: bundleId,
            catalogId: data["catalogId"] as? String,
            scopeKey: data["scopeKey"] as? String,
            generation: (data["generation"] as? NSNumber)?.int64Value,
            catalogHash: data["catalogHash"] as? String,
            channel: channel,
            selectionContextHash: data["selectionContextHash"] as? String,
            label: releaseLabel(data["label"])
        )
    }

}
