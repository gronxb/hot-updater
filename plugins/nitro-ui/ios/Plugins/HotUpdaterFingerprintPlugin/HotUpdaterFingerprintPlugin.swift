import Foundation
import PackagePlugin

// Runs ios/scripts/generate-fingerprint-hash.zsh before every build of
// HotUpdaterNitro. Nitro UI links this package at
// <app>/.nitro/native/app-hotupdater, three levels below the app root.
@main
struct HotUpdaterFingerprintPlugin: BuildToolPlugin {
    func createBuildCommands(context: PluginContext, target: Target) throws -> [Command] {
        let script = context.package.directoryURL
            .appending(path: "ios/scripts/generate-fingerprint-hash.zsh")
        let outputDirectory = context.pluginWorkDirectoryURL
            .appending(path: "Fingerprint")
        // Keep scratch files inside the plugin's writable work directory so
        // Xcode's sandbox-exec profile permits mkdtemp during fingerprint hash.
        let tempDirectory = context.pluginWorkDirectoryURL
            .appending(path: "tmp")
        let appRoot = context.package.directoryURL
            .appending(path: "../../..")
            .standardized
        var environment: [String: String] = [
            "TMPDIR": tempDirectory.path(percentEncoded: false),
        ]
        for key in [
            "HOT_UPDATER_APP_ROOT",
            "HOT_UPDATER_FINGERPRINT_HASH",
            "CONFIGURATION",
            "NODE_BINARY",
            "PATH",
            "HOME",
        ] {
            if let value = ProcessInfo.processInfo.environment[key] {
                environment[key] = value
            }
        }
        return [
            .prebuildCommand(
                displayName: "[HotUpdater] Generate fingerprint",
                executable: URL(filePath: "/bin/zsh"),
                arguments: [
                    script.path(percentEncoded: false),
                    "--swift",
                    outputDirectory.path(percentEncoded: false),
                    appRoot.path(percentEncoded: false),
                ],
                environment: environment,
                outputFilesDirectory: outputDirectory
            ),
        ]
    }
}
