// swift-tools-version: 6.4

import Foundation
import PackageDescription

// Adapted from Margelo’s Nitro UI module manifest. See THIRD_PARTY_NOTICES.

let name = "HotUpdaterNitro"
let generated = "nitrogen/generated"
let nitroDependencies: [Target.Dependency] = [
  .product(name: "NitroModules", package: "nitro-core"),
]
let cxxSettings: [CXXSetting] = [
  .define("DEBUG", .when(configuration: .debug)),
  .define("NDEBUG", .when(configuration: .release)),
  .disableWarning("nullability-extension"),
]
let swiftSources = ["ios/HybridUpdater.swift", "\(generated)/apple/swift"]
let bridgeSources = ["c++", "HotUpdaterNitro-Swift-Cxx-Bridge.cpp", "HotUpdaterNitroAutolinking.cpp"]

// Bare-host integration. Nitrogen generates the bindings; this manifest owns the targets.
let package = Package(
  name: name,
  platforms: [.iOS(.v16), .macOS(.v13)],
  products: [
    .library(name: name, targets: ["\(name)Cxx", name, "\(name)SwiftBridge", "HotUpdaterOTA"])
  ],
  dependencies: [
    .package(path: "../nitro-core"),
    .package(path: "../nitro-ui-runtime"),
    .package(path: "../nitro-ui-renderer"),
    .package(path: nativeCorePath()),
  ],
  targets: [
    .target(
      name: "\(name)Cxx",
      dependencies: nitroDependencies,
      path: "\(generated)/shared/c++",
      exclude: ["include"],
      publicHeadersPath: "include",
      cxxSettings: cxxSettings
    ),
    .target(
      name: "\(name)AppleCxx",
      dependencies: [.target(name: "\(name)Cxx")] + nitroDependencies,
      path: "\(generated)/apple/\(name)AppleCxx",
      cxxSettings: cxxSettings
    ),
    .target(
      name: name,
      dependencies: [
        .target(name: "\(name)AppleCxx"),
        .product(name: "HotUpdaterCore", package: "apple"),
      ] + nitroDependencies,
      path: ".",
      exclude: excludes(in: ".", keeping: swiftSources),
      sources: swiftSources,
      cxxSettings: cxxSettings,
      swiftSettings: [
        // UIKit implementations run synchronously on the host's main thread.
        .swiftLanguageMode(.v5),
        .unsafeFlags(["-strict-concurrency=minimal"]),
        .enableUpcomingFeature("InternalImportsByDefault"),
        .enableUpcomingFeature("MemberImportVisibility"),
        .interoperabilityMode(.Cxx),
        .unsafeFlags(["-Xfrontend", "-clang-header-expose-decls=has-expose-attr-or-stdlib"]),
        .unsafeFlags([
          "-Xfrontend", "-clang-header-expose-module",
          "-Xfrontend", "NitroModules=NitroModules-Swift.h",
        ]),
      ],
      plugins: [
        .plugin(name: "HotUpdaterMinBundleIdPlugin"),
        .plugin(name: "HotUpdaterFingerprintPlugin"),
      ]
    ),
    .target(
      name: "\(name)SwiftBridge",
      dependencies: [.target(name: name), .target(name: "\(name)AppleCxx")] + nitroDependencies,
      path: "\(generated)/apple",
      exclude: excludes(in: "\(generated)/apple", keeping: bridgeSources) + ["c++/include"],
      sources: bridgeSources,
      publicHeadersPath: "c++/include",
      cxxSettings: cxxSettings + [
        .unsafeFlags(["-I${GENERATED_MODULEMAP_DIR}", "-fno-modules"])
      ]
    ),
    .target(
      name: "HotUpdaterOTA",
      dependencies: [
        .target(name: name),
        .product(name: "HotUpdaterCore", package: "apple"),
        .product(name: "NitroUIRuntime", package: "nitro-ui-runtime"),
        .product(name: "NitroUIRenderer", package: "nitro-ui-renderer"),
      ],
      path: "ios/ota",
      cxxSettings: cxxSettings,
      swiftSettings: [
        .enableUpcomingFeature("InternalImportsByDefault"),
        .enableUpcomingFeature("MemberImportVisibility"),
        .interoperabilityMode(.Cxx),
      ]
    ),
    .plugin(
      name: "HotUpdaterMinBundleIdPlugin",
      capability: .buildTool(),
      path: "ios/Plugins/HotUpdaterMinBundleIdPlugin"
    ),
    .plugin(
      name: "HotUpdaterFingerprintPlugin",
      capability: .buildTool(),
      path: "ios/Plugins/HotUpdaterFingerprintPlugin"
    ),
  ],
  cxxLanguageStandard: .cxx20
)

// Nitro UI copies this manifest into .nitro/native and links ios/ back to
// the installed SDK. Follow that link to resolve the SDK's dependency across
// Bun's standalone, hoisted and isolated node_modules layouts.
func nativeCorePath() -> String {
  var directory = URL(fileURLWithPath: Context.packageDirectory)
    .appendingPathComponent("ios")
    .resolvingSymlinksInPath()
    .deletingLastPathComponent()
  while directory.path != "/" {
    let package = directory.appendingPathComponent("node_modules/@hot-updater/native-core/apple")
    if FileManager.default.fileExists(atPath: package.appendingPathComponent("Package.swift").path) {
      return package.resolvingSymlinksInPath().path
    }
    directory.deleteLastPathComponent()
  }
  fatalError("Cannot find @hot-updater/native-core. Run bun install in the Nitro UI app.")
}

func excludes(in path: String, keeping sources: [String]) -> [String] {
  var parents: Set<String> = [""]
  for source in sources {
    var components = source.split(separator: "/").dropLast()
    while !components.isEmpty {
      parents.insert(components.joined(separator: "/"))
      components = components.dropLast()
    }
  }
  let root = URL(fileURLWithPath: Context.packageDirectory).appendingPathComponent(path)
  return parents.sorted().flatMap { parent in
    let entries =
      (try? FileManager.default.contentsOfDirectory(
        atPath: root.appendingPathComponent(parent).path)) ?? []
    return entries.sorted().compactMap { entry in
      let entryPath = parent.isEmpty ? entry : "\(parent)/\(entry)"
      return entry.hasPrefix(".") || sources.contains(entryPath) || parents.contains(entryPath)
        ? nil : entryPath
    }
  }
}
