import Foundation

/// The archive entry the build adapter emits and the entries older installations can load.
struct ArtifactEntry {
    let path: String
    private let legacyMatch: ((String) -> Bool)?

    init(path: String, legacyMatch: ((String) -> Bool)? = nil) {
        self.path = path
        self.legacyMatch = legacyMatch
    }

    func matches(_ assetPath: String) -> Bool {
        assetPath == path || legacyMatch?(assetPath) == true
    }
}
