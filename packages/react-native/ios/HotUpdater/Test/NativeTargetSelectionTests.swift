#if canImport(Testing)
import Foundation
import Testing

@testable import HotUpdaterCore

private let builtIn = "01900000-0000-7000-8000-000000000000"
private let bundle1 = "01910000-0000-7000-8000-000000000001"
private let bundle2 = "01910000-0000-7000-8000-000000000002"
private let bundle3 = "01910000-0000-7000-8000-000000000003"
private let release1 = "01920000-0000-7000-8000-000000000001"
private let release2 = "01920000-0000-7000-8000-000000000002"
private let release3 = "01920000-0000-7000-8000-000000000003"

/// A Release that requires a native target is selected only on a binary with
/// that target, wherever selection reads Releases.
struct NativeCompatibilityKeySelectionTests {
    @Test
    func aBinaryWithoutANativeCompatibilityKeySkipsAReleaseThatRequiresOne() {
        let catalog = makeCatalog([release(release2, bundle2, target: "framework-a"), release(release1, bundle1)])

        #expect(select(catalog, nativeCompatibilityKey: nil)?.releaseId == release1)
        #expect(select(catalog, nativeCompatibilityKey: "framework-b")?.releaseId == release1)
    }

    @Test
    func aBinaryWithTheReleasesNativeCompatibilityKeySelectsIt() {
        let catalog = makeCatalog([release(release2, bundle2, target: "framework-a"), release(release1, bundle1)])

        let desired = select(catalog, nativeCompatibilityKey: "framework-a")

        #expect(desired?.releaseId == release2)
        #expect(desired?.status == .update)
    }

    @Test
    func anActiveReleaseOfAnotherNativeCompatibilityKeyRollsBackToOneThatRuns() {
        let catalog = makeCatalog([
            release(release2, bundle2, target: "framework-a"),
            release(release1, bundle1, target: "framework-b"),
        ])

        let desired = select(
            catalog,
            nativeCompatibilityKey: "framework-b",
            currentBundleId: bundle2,
            activeReleaseId: release2
        )

        #expect(desired?.releaseId == release1)
        #expect(desired?.status == .rollback)
    }

    @Test
    func anActiveReleaseThatNoOlderReleaseReplacesFallsBackToTheBuiltInBundle() {
        let catalog = makeCatalog([release(release2, bundle2, target: "framework-a")])

        let desired = select(catalog, nativeCompatibilityKey: nil, currentBundleId: bundle2, activeReleaseId: release2)

        #expect(desired?.kind == .builtin)
        #expect(desired?.bundleId == builtIn)
    }

    @Test
    func anActiveReleaseOfTheBinarysNativeCompatibilityKeyIsKept() {
        let catalog = makeCatalog([release(release2, bundle2, target: "framework-a")])

        let desired = select(catalog, nativeCompatibilityKey: "framework-a", currentBundleId: bundle2, activeReleaseId: release2)

        #expect(desired?.releaseId == release2)
        #expect(desired?.status == .update)
    }

    @Test
    func aForcedReleaseOfAnotherNativeCompatibilityKeyForcesNothing() {
        let catalog = makeCatalog([
            release(release3, bundle3),
            release(release2, bundle2, target: "framework-a", force: true),
            release(release1, bundle1),
        ])

        let skipped = select(catalog, nativeCompatibilityKey: nil, currentBundleId: bundle1, activeReleaseId: release1)
        #expect(skipped?.releaseId == release3)
        #expect(skipped?.shouldForceUpdate == false)

        let passed = select(catalog, nativeCompatibilityKey: "framework-a", currentBundleId: bundle1, activeReleaseId: release1)
        #expect(passed?.releaseId == release3)
        #expect(passed?.shouldForceUpdate == true)
    }

    @Test
    func theCatalogKeepsAValidNativeCompatibilityKey() throws {
        let target = "sha256:" + String(repeating: "a", count: 64)
        let parsed = try #require(parseReleaseCatalog(wire(nativeCompatibilityKey: target), expectedScope: scope))

        #expect(parsed.releases.first?.nativeCompatibilityKey == target)
        #expect(parsed.rollbackReleases.first?.nativeCompatibilityKey == nil)
        #expect(parseReleaseCatalog(wire(nativeCompatibilityKey: String(repeating: "A", count: 128)), expectedScope: scope) != nil)
    }

    @Test(arguments: [
        "", String(repeating: "a", count: 129), "frame work", "framework/a", "framework\u{E9}", 42, true, NSNull(),
    ] as [Any])
    func aMalformedNativeCompatibilityKeyInvalidatesTheCatalog(nativeCompatibilityKey: Any) {
        #expect(parseReleaseCatalog(wire(nativeCompatibilityKey: nativeCompatibilityKey), expectedScope: scope) == nil)
    }
}

private let scope = ReleaseCatalogScope(
    platform: .ios,
    channelKey: try! encodeChannelKey("production"),
    strategy: .appVersion,
    fingerprintHash: nil
)

private func release(_ releaseId: String, _ bundleId: String, target: String? = nil, force: Bool = false) -> ReleaseCatalogDescriptor {
    ReleaseCatalogDescriptor(
        releaseId: releaseId,
        kind: .bundle,
        bundleId: bundleId,
        rolloutCohortCount: 1000,
        targetCohorts: [],
        shouldForceUpdate: force,
        message: nil,
        nativeCompatibilityKey: target
    )
}

private func makeCatalog(_ releases: [ReleaseCatalogDescriptor]) -> ReleaseCatalog {
    ReleaseCatalog(
        schemaVersion: 1,
        catalogId: "catalog-1",
        scopeKey: "v1:app-version:ios:cHJvZHVjdGlvbg",
        generation: 1,
        catalogHash: "sha256:" + String(repeating: "b", count: 64),
        fallbackPolicy: "BUILTIN_IF_ACTIVE_INELIGIBLE",
        releases: releases,
        rollbackReleases: releases
    )
}

private func select(
    _ catalog: ReleaseCatalog,
    nativeCompatibilityKey: String?,
    currentBundleId: String = builtIn,
    activeReleaseId: String? = nil
) -> DesiredRelease? {
    selectDesiredRelease(catalog, input: ReleaseSelectionInput(
        builtInBundleId: builtIn,
        currentBundleId: currentBundleId,
        activeReleaseId: activeReleaseId,
        runningReleaseId: nil,
        minBundleId: builtIn,
        cohort: nil,
        crashedBundleIds: [],
        nativeCompatibilityKey: nativeCompatibilityKey
    ))
}

private func wire(nativeCompatibilityKey: Any) -> String {
    func descriptor(_ releaseId: String, _ bundleId: String) -> [String: Any] {
        [
            "releaseId": releaseId,
            "kind": "BUNDLE",
            "bundleId": bundleId,
            "rolloutCohortCount": 1000,
            "targetCohorts": [String](),
            "shouldForceUpdate": false,
            "message": NSNull(),
        ]
    }
    var targeted = descriptor(release2, bundle2)
    targeted["nativeCompatibilityKey"] = nativeCompatibilityKey
    let object: [String: Any] = [
        "schemaVersion": 1,
        "catalogId": "catalog-1",
        "scopeKey": "v1:app-version:ios:\(try! encodeChannelKey("production"))",
        "generation": 1,
        "catalogHash": "sha256:" + String(repeating: "a", count: 64),
        "fallbackPolicy": "BUILTIN_IF_ACTIVE_INELIGIBLE",
        "releases": [targeted],
        "rollbackReleases": [descriptor(release1, bundle1)],
    ]
    let data = try! JSONSerialization.data(withJSONObject: object, options: [.sortedKeys])
    return String(decoding: data, as: UTF8.self)
}
#endif
