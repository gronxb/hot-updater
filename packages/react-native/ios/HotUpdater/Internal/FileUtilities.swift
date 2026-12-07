import Foundation

enum FileUtilities {
    static func readUpToCount(from handle: FileHandle, count: Int) throws -> Data? {
        guard count >= 0 else {
            throw NSError(
                domain: "FileUtilities",
                code: 1,
                userInfo: [NSLocalizedDescriptionKey: "Invalid read size: \(count)"]
            )
        }

        if count == 0 {
            return Data()
        }

        if #available(macOS 10.15.4, iOS 13.4, watchOS 6.2, tvOS 13.4, *) {
            return try handle.read(upToCount: count)
        }

        return handle.readData(ofLength: count)
    }

    /// Writes all of `data`, throwing on failure. `FileHandle.write(_:)`
    /// reports a failure such as a full disk by raising an Objective-C
    /// exception, which Swift cannot catch and which ends the app.
    static func write(_ data: Data, to handle: FileHandle) throws {
        if #available(macOS 10.15.4, iOS 13.4, watchOS 6.2, tvOS 13.4, *) {
            try handle.write(contentsOf: data)
            return
        }

        try data.withUnsafeBytes { buffer in
            var offset = 0
            while offset < buffer.count {
                let written = Foundation.write(
                    handle.fileDescriptor,
                    buffer.baseAddress! + offset,
                    buffer.count - offset
                )
                if written < 0 {
                    if errno == EINTR { continue }
                    throw POSIXError(POSIXErrorCode(rawValue: errno) ?? .EIO)
                }
                offset += written
            }
        }
    }

    static func normalizedRelativePath(from rawPath: String) -> String? {
        let candidate = rawPath.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !candidate.isEmpty,
              !candidate.contains("\0"),
              !candidate.contains("\\"),
              !candidate.hasPrefix("/"),
              candidate.range(of: #"^[A-Za-z]:"#, options: .regularExpression) == nil
        else {
            return nil
        }

        let components = candidate.split(separator: "/").map(String.init)
        guard !components.isEmpty,
              components.count == candidate.split(separator: "/", omittingEmptySubsequences: false).count,
              !components.contains(".."),
              !components.contains(".")
        else {
            return nil
        }

        return components.joined(separator: "/")
    }

    static func fileURL(for relativePath: String, destinationRoot: String) throws -> URL {
        let rootURL = URL(fileURLWithPath: destinationRoot, isDirectory: true)
        let targetURL = rootURL.appendingPathComponent(relativePath)
        let standardizedRoot = rootURL.standardizedFileURL.path
        let standardizedTarget = targetURL.standardizedFileURL.path

        guard standardizedTarget == standardizedRoot ||
                standardizedTarget.hasPrefix(standardizedRoot + "/") else {
            throw NSError(
                domain: "FileUtilities",
                code: 2,
                userInfo: [NSLocalizedDescriptionKey: "Path traversal attempt detected: \(relativePath)"]
            )
        }

        return targetURL
    }
}
