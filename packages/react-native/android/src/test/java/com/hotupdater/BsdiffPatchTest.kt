package com.hotupdater

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.util.Base64

class BsdiffPatchTest {
    @get:Rule
    val temporaryFolder = TemporaryFolder()

    @Test
    fun `applies bsdiff patch and verifies patched output hash`() {
        val base = "console.log(\"base bundle\");\n".toByteArray()
        val expected = "console.log(\"patched bundle\");\n".toByteArray()
        val patch = Base64.getDecoder().decode(BSDIFF_PATCH_FIXTURE_BASE64)
        val baseFile = temporaryFolder.newFile("base.bundle").apply { writeBytes(base) }
        val patchFile = temporaryFolder.newFile("patch.bsdiff").apply { writeBytes(patch) }
        val outputFile = temporaryFolder.newFile("output.bundle")

        BsdiffPatch.apply(baseFile, patchFile, outputFile)

        assertArrayEquals(expected, outputFile.readBytes())
        assertTrue(HashUtils.verifyHash(outputFile, HashUtils.calculateSHA256(outputFile)))
        assertFalse(HashUtils.verifyHash(outputFile, HashUtils.calculateSHA256(baseFile)))
    }

    @Test
    fun `rejects invalid bsdiff patch`() {
        val base = "console.log(\"base bundle\");\n".toByteArray()
        val invalidPatch = "not-a-bsdiff-patch-with-header".toByteArray()

        assertThrows(IllegalArgumentException::class.java) {
            BsdiffPatch.apply(base, invalidPatch)
        }
    }

    @Test
    fun `applies a Brotli patch`() {
        val patched = applyBrotli("console.log(\"base bundle\");\n".toByteArray(), decode(BROTLI_PATCH_FIXTURE_BASE64))
        assertArrayEquals("console.log(\"patched bundle\");\n".toByteArray(), patched)
    }

    @Test
    fun `applies a Brotli patch larger than its buffers`() {
        val base = ByteArray(200_000) { "0123456789abcdef"[it % 16].code.toByte() }
        val expected =
            ByteArray(150_000) { (base[it] + if (it % 16 == 0) 1 else 0).toByte() } +
                (0 until 10_000).joinToString("") { "extra-%05d;".format(it % 7) }.toByteArray()

        assertArrayEquals(expected, applyBrotli(base, decode(LARGE_BROTLI_PATCH_BASE64)))
    }

    @Test
    fun `rejects a damaged Brotli patch`() {
        val base = "console.log(\"base bundle\");\n".toByteArray()
        val patch = decode(BROTLI_PATCH_FIXTURE_BASE64)
        val header = patch.copyOf(24)

        for ((name, damaged) in mapOf(
            "empty" to ByteArray(0),
            "header cut short" to patch.copyOf(10),
            "header only" to header,
            "truncated" to patch.copyOf(patch.size / 2),
            "corrupt" to header + ByteArray(40) { 0xFF.toByte() },
            "another magic" to "ENDSLEY/BSDIFF42".toByteArray() + patch.copyOfRange(16, patch.size),
            "compressed with bzip2" to decode(BSDIFF_PATCH_FIXTURE_BASE64),
        )) {
            assertNull(name, applyBrotli(base, damaged))
        }
        assertNull("read as bzip2", apply(base, patch, BsdiffPatchAlgorithm.BZIP2))
    }

    private fun decode(base64: String): ByteArray = Base64.getDecoder().decode(base64)

    private fun applyBrotli(
        base: ByteArray,
        patch: ByteArray,
    ): ByteArray? = apply(base, patch, BsdiffPatchAlgorithm.BROTLI)

    /** The patched bytes, or null when the patch is refused and leaves no output. */
    private fun apply(
        base: ByteArray,
        patch: ByteArray,
        algorithm: BsdiffPatchAlgorithm,
    ): ByteArray? {
        val directory = temporaryFolder.newFolder()
        val baseFile = File(directory, "base").apply { writeBytes(base) }
        val patchFile = File(directory, "patch").apply { writeBytes(patch) }
        val outputFile = File(directory, "output")
        if (runCatching { BsdiffPatch.apply(baseFile, patchFile, outputFile, algorithm) }.isSuccess) {
            return outputFile.readBytes()
        }
        assertEquals(setOf("base", "patch"), directory.list()?.toSet())
        return null
    }

    companion object {
        const val BSDIFF_PATCH_FIXTURE_BASE64 =
            "RU5EU0xFWS9CU0RJRkY0Mx8AAAAAAAAAQlpoOTFBWSZTWb12MIEAAAB5gEQYAADQYQAIPsXOACAAIo0A0NAaNCgAGgZMgHAtYscVxxRtTt4nmaj70g4gQSF5+T4u5IpwoSF67GEC"

        /** The patch above, with its blocks compressed with Brotli. */
        const val BROTLI_PATCH_FIXTURE_BASE64 =
            "RU5EU0xFWS9CU0RJRkY0Mx8AAAAAAAAAHzYA+B+pWR/SsgrgoxR23MbWd+nxDgk6USuYyIFT4i3QC9gbgRF4ockBIEjHc028LPNbBgU="

        /** A valid Brotli patch that produces `console.log("another bundle");`. */
        const val OTHER_OUTPUT_BROTLI_PATCH_BASE64 =
            "RU5EU0xFWS9CU0RJRkY0Mx8AAAAAAAAAHzYA+B+pWR/SsgrgoxR23MbWd+nxDgk6USuYyIFT4i3wC8gbgRF4eccBIEjHc03MML9lUA=="

        /** Adds to 150,000 bytes of the base and appends 120,000. */
        private const val LARGE_BROTLI_PATCH_BASE64 =
            "RU5EU0xFWS9CU0RJRkY0M7AeBAAAAAAAX8cehP95YMcaiFQNx52Jon7IhFsBeSB+xCMKh6jZlWYSHnW3hMnRaSSAuuzDOcAGYzynQQKv4A4ACNI6AcmyHdebCXPAZw=="
    }
}
