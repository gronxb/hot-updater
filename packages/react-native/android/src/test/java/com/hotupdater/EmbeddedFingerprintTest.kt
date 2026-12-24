package com.hotupdater

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class EmbeddedFingerprintTest {
    private val hash = "5de1cdbfefdc1f0b4a1b3c36ed83c246dff317dd540c0393ca76fa758026ec8f"

    @Test
    fun `drops the marker the build writes before the fingerprint`() {
        assertEquals(hash, fingerprintOf("HOT_UPDATER_FINGERPRINT:$hash"))
    }

    @Test
    fun `reads no fingerprint in an app built without one`() {
        assertNull(fingerprintOf(""))
    }

    @Test
    fun `reports this build's fingerprint without its marker`() {
        // The example app the tests build with has a fingerprint.json.
        val embedded = HotUpdaterBuildFingerprintHash.get()
        assertTrue(embedded.startsWith("HOT_UPDATER_FINGERPRINT:"))

        val reported = fingerprintOf(embedded).orEmpty()
        assertTrue(reported.isNotEmpty())
        assertFalse(reported.contains("HOT_UPDATER_FINGERPRINT"))
        assertTrue(embedded.endsWith(reported))
    }
}
