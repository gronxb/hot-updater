package com.hotupdater

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class EmbeddedMinBundleIdTest {
    private val id = "019a2b3c-4d5e-7000-8000-000000000000"

    @Test
    fun `drops the marker the build writes before MIN_BUNDLE_ID`() {
        assertEquals(id, minBundleIdOf("HOT_UPDATER_MIN_BUNDLE_ID:$id"))
    }

    @Test
    fun `reports this build's MIN_BUNDLE_ID without its marker`() {
        val embedded = HotUpdaterMinBundleId.get()
        assertTrue(embedded.startsWith("HOT_UPDATER_MIN_BUNDLE_ID:"))
        assertTrue(
            minBundleIdOf(embedded).matches(
                Regex("[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}"),
            ),
        )
    }
}
