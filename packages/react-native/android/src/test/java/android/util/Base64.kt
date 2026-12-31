package android.util

import java.util.Base64 as JavaBase64

/**
 * Unit tests run against an android.jar whose Base64 returns null, so no
 * signature could be verified. The test classes come first, so this one decodes.
 */
object Base64 {
    const val DEFAULT = 0

    @JvmStatic
    fun decode(
        str: String,
        flags: Int,
    ): ByteArray {
        require(flags == DEFAULT) { "Only DEFAULT is supported" }
        return JavaBase64.getDecoder().decode(str.filterNot { it.isWhitespace() })
    }
}
