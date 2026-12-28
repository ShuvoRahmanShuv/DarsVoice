package com.darsvoice.companion

import com.darsvoice.companion.model.MaleVoice
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class MaleVoiceCatalogTest {
    @Test
    fun enforcesStrictlyMaleOnlyCatalog() {
        val forbidden = setOf("kore", "aoede", "fola", "emma", "sofia", "aliya", "jahnavi", "nina", "zephyr", "leda")
        assertTrue(MaleVoice.entries.isNotEmpty())
        for (v in MaleVoice.entries) {
            assertTrue("${v.id} must be male verified", v.isMaleVerified)
            assertFalse("Forbidden non-male voice detected: ${v.id}", forbidden.contains(v.id.lowercase()))
        }
    }
}
