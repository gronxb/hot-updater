package com.hotupdater

import android.util.Log
import java.io.File
import java.io.InputStream
import java.security.MessageDigest

/**
 * Utility class for file hash operations
 */
object HashUtils {
    private const val BUFFER_SIZE = 64 * 1024
    private const val HEX_DIGITS = "0123456789abcdef"

    /**
     * Calculates SHA256 hash of a file
     * @param file The file to hash
     * @return Hex string of the hash (lowercase)
     */
    fun calculateSHA256(file: File): String = file.inputStream().use(::calculateSHA256)

    /** The SHA-256 of what is left of [input], which stays open. */
    internal fun calculateSHA256(input: InputStream): String {
        val digest = MessageDigest.getInstance("SHA-256")
        val buffer = ByteArray(BUFFER_SIZE)
        var bytesRead: Int
        while (input.read(buffer).also { bytesRead = it } != -1) {
            digest.update(buffer, 0, bytesRead)
        }
        return toHex(digest.digest())
    }

    /**
     * Copies [input] to [destination] and returns the SHA-256 of the bytes it
     * wrote. A failure leaves whatever was written, for the caller to delete.
     */
    internal fun copyAndHash(
        input: InputStream,
        destination: File,
    ): String {
        val digest = MessageDigest.getInstance("SHA-256")
        destination.outputStream().use { output ->
            val buffer = ByteArray(BUFFER_SIZE)
            var bytesRead: Int
            while (input.read(buffer).also { bytesRead = it } != -1) {
                digest.update(buffer, 0, bytesRead)
                output.write(buffer, 0, bytesRead)
            }
        }
        return toHex(digest.digest())
    }

    private fun toHex(bytes: ByteArray): String {
        val hex = CharArray(bytes.size * 2)
        bytes.forEachIndexed { index, byte ->
            hex[index * 2] = HEX_DIGITS[(byte.toInt() ushr 4) and 0xF]
            hex[index * 2 + 1] = HEX_DIGITS[byte.toInt() and 0xF]
        }
        return String(hex)
    }

    /**
     * Verifies file hash
     * @param file File to verify
     * @param expectedHash Expected SHA256 hash (hex string, case-insensitive)
     * @return true if hash matches
     */
    fun verifyHash(
        file: File,
        expectedHash: String,
    ): Boolean {
        val actualHash = calculateSHA256(file)
        val matches = actualHash.equals(expectedHash, ignoreCase = true)

        if (!matches) {
            Log.d("HashUtils", "Hash mismatch - Expected: $expectedHash, Actual: $actualHash")
        }

        return matches
    }
}
