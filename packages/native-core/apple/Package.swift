// swift-tools-version: 5.10
import PackageDescription

let package = Package(
    name: "HotUpdaterCore",
    platforms: [.iOS(.v13), .macOS(.v10_15)],
    products: [.library(name: "HotUpdaterCore", targets: ["HotUpdaterCore"])],
    targets: [
        .target(name: "HotUpdaterCore", dependencies: ["HotUpdaterBsdiffPatch"]),
        .target(name: "HotUpdaterBsdiffPatch", linkerSettings: [.linkedLibrary("bz2")]),
    ]
)
