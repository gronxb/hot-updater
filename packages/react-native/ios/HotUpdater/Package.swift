// swift-tools-version: 5.10
import PackageDescription

let coreSources = [
    "Core",
    "HotUpdaterInstanceRouter.swift",
    "HotUpdaterLaunchRecovery.swift",
    "HotUpdaterMainBundle.swift",
    "LaunchSelections.swift",
    "KeyValueStorageService.swift",
    "NativeUpdateEvents.swift",
    "HotUpdaterObjCAPI.swift",
    "HotUpdaterConfig.swift",
    "JavaScriptBackgroundTasks.swift",
    "NotificationExtension.swift",
    "PostCrashUpdateCheck.swift",
]

let coreExcludedFiles = [
    "Bsdiff",
    "BsdiffPatchBridge.h",
    "BsdiffPatchBridge.mm",
    "HotUpdater-Bridging-Header.h",
    "HotUpdater.mm",
    "HotUpdaterAsync.swift",
    "HotUpdaterImpl.swift",
    "HotUpdaterInterface.swift",
    "HotUpdaterMinBundleId.m",
    "HotUpdaterFingerprintHash.m",
    "HotUpdaterNativeUpdates.swift",
]

let package = Package(
    name: "HotUpdater",
    platforms: [
        .iOS(.v13),
        .macOS(.v10_15)
    ],
    products: [
        .library(
            name: "HotUpdaterCore",
            targets: ["HotUpdaterCore"]
        )
    ],
    dependencies: [],
    targets: [
        .target(
            name: "HotUpdaterRecovery",
            path: "Recovery",
            exclude: ["HotUpdaterRecoveryHooks.mm"],
            sources: ["HotUpdaterRecovery.mm"],
            publicHeadersPath: ".",
            cxxSettings: [.define("RCT_NEW_ARCH_ENABLED")]
        ),
        .target(
            name: "HotUpdaterBsdiffPatch",
            path: "Internal/Bsdiff",
            publicHeadersPath: "include",
            linkerSettings: [
                .linkedFramework("Foundation"),
                .linkedLibrary("bz2"),
            ]
        ),
        // React Native's full native module cannot be built through SPM yet,
        // but the pure-Swift update core can be.
        .target(
            name: "HotUpdaterCore",
            dependencies: ["HotUpdaterBsdiffPatch"],
            path: "Internal",
            exclude: coreExcludedFiles,
            sources: coreSources
        ),
        .testTarget(
            name: "HotUpdaterTest",
            dependencies: ["HotUpdaterCore", "HotUpdaterRecovery"],
            path: "Test",
            exclude: ["Sandbox"]
        ),
        // The sandbox layer's logic, which needs neither React Native nor UIKit.
        .target(
            name: "HotUpdaterSandboxCore",
            path: "Sandbox",
            exclude: [
                "README.md",
                "HotUpdaterSandboxBridge.swift",
                "HotUpdaterSandboxDesign.swift",
                "HotUpdaterSandboxDevOverride.m",
                "HotUpdaterSandboxEntryPoints.h",
                "HotUpdaterSandboxEntryPoints.m",
                "HotUpdaterSandboxFonts.swift",
                "HotUpdaterSandboxGate.m",
                "HotUpdaterSandboxLiveDevServer.swift",
                "HotUpdaterSandboxLiveHost.swift",
                "HotUpdaterSandboxMarker.m",
                "HotUpdaterSandboxScanner.swift",
                "HotUpdaterSandboxScreen.swift",
                "HotUpdaterSandboxViews.swift",
            ],
            sources: [
                "HotUpdaterSandboxCoordinator.swift",
                "HotUpdaterSandboxDevHost.swift",
                "HotUpdaterSandboxDevServer.swift",
                "HotUpdaterSandboxHomeModel.swift",
                "HotUpdaterSandboxLastLaunch.swift",
                "HotUpdaterSandboxLaunchPolicy.swift",
                "HotUpdaterSandboxLink.swift",
                "HotUpdaterSandboxShelf.swift",
            ],
            swiftSettings: [.define("HOT_UPDATER_SANDBOX_LAYER")]
        ),
        .target(
            name: "HotUpdaterSandboxEntryPoints",
            path: "Sandbox",
            exclude: [
                "README.md",
                "HotUpdaterSandboxBridge.swift",
                "HotUpdaterSandboxCoordinator.swift",
                "HotUpdaterSandboxDesign.swift",
                "HotUpdaterSandboxDevServer.swift",
                "HotUpdaterSandboxFonts.swift",
                "HotUpdaterSandboxGate.m",
                "HotUpdaterSandboxHomeModel.swift",
                "HotUpdaterSandboxLastLaunch.swift",
                "HotUpdaterSandboxLaunchPolicy.swift",
                "HotUpdaterSandboxLink.swift",
                "HotUpdaterSandboxLiveHost.swift",
                "HotUpdaterSandboxMarker.m",
                "HotUpdaterSandboxScanner.swift",
                "HotUpdaterSandboxScreen.swift",
                "HotUpdaterSandboxShelf.swift",
                "HotUpdaterSandboxViews.swift",
            ],
            sources: ["HotUpdaterSandboxEntryPoints.m"],
            publicHeadersPath: ".",
            cSettings: [.define("HOT_UPDATER_SANDBOX_LAYER", to: "1")]
        ),
        .testTarget(
            name: "HotUpdaterSandboxTest",
            dependencies: ["HotUpdaterSandboxCore", "HotUpdaterSandboxEntryPoints"],
            path: "Test/Sandbox",
            // The header the tests import, which a target's cSettings don't reach.
            swiftSettings: [.unsafeFlags(["-Xcc", "-DHOT_UPDATER_SANDBOX_LAYER=1"])]
        ),
    ]
) 
