import Foundation
import CryptoKit

/**
 * Utility class for file hash operations
 */
class HashUtils {
    /// Buffer size for file reading operations (64KB for optimal I/O performance)
    private static let BUFFER_SIZE = 65536

    /**
     * Calculates SHA256 hash of a file
     * @param fileURL URL of the file to hash
     * @return Hex string of the hash (lowercase), or nil if error occurs
     */
    static func calculateSHA256(fileURL: URL) -> String? {
        guard let fileHandle = try? FileHandle(forReadingFrom: fileURL) else {
            NSLog("[HashUtils] Failed to open file: \(fileURL.path)")
            return nil
        }

        defer {
            try? fileHandle.close()
        }

        var hasher = SHA256()

        // Read file in chunks with autoreleasepool for memory efficiency
        do {
            while try autoreleasepool(invoking: {
                guard let data = try FileUtilities.readUpToCount(
                    from: fileHandle,
                    count: BUFFER_SIZE
                ), !data.isEmpty else {
                    return false
                }
                hasher.update(data: data)
                return true
            }) { }
        } catch {
            NSLog("[HashUtils] Failed to read file: \(fileURL.path): \(error)")
            return nil
        }

        let digits = Array("0123456789abcdef".utf8)
        var hex = [UInt8]()
        hex.reserveCapacity(SHA256.byteCount * 2)
        for byte in hasher.finalize() {
            hex.append(digits[Int(byte >> 4)])
            hex.append(digits[Int(byte & 0x0f)])
        }
        return String(decoding: hex, as: UTF8.self)
    }

    /**
     * Verifies file hash
     * @param fileURL URL of the file to verify
     * @param expectedHash Expected SHA256 hash (hex string, case-insensitive)
     * @return true if hash matches, false otherwise
     */
    static func verifyHash(fileURL: URL, expectedHash: String) -> Bool {
        guard let actualHash = calculateSHA256(fileURL: fileURL) else {
            NSLog("[HashUtils] Failed to calculate hash")
            return false
        }

        let matches = actualHash.caseInsensitiveCompare(expectedHash) == .orderedSame

        if !matches {
            NSLog("[HashUtils] Hash mismatch - Expected: \(expectedHash), Actual: \(actualHash)")
        }

        return matches
    }
}
