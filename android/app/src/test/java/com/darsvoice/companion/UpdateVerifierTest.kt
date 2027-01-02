package com.darsvoice.companion

import com.darsvoice.companion.update.UpdateDecision
import com.darsvoice.companion.update.UpdateVerifier
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.security.MessageDigest

class UpdateVerifierTest {

    private fun validSha256(): String = "a".repeat(64)

    private fun sampleJson(
        versionCode: Int = 6,
        minSupported: Int = 5,
        mandatory: Boolean = false,
        apkUrl: String = "https://github.com/ShuvoRahmanShuv/DarsVoice/releases/download/v2.6.3/DarsVoice-v2.6.3-release.apk",
        sha256: String = validSha256(),
    ): String = """
        {
          "versionName": "2.6.3",
          "versionCode": $versionCode,
          "minSupportedVersionCode": $minSupported,
          "mandatory": $mandatory,
          "releaseNotes": "Performance and audio improvements.",
          "apkUrl": "$apkUrl",
          "fallbackApkUrl": "https://darsvoice-api.bayan-studio.workers.dev/download/android",
          "apkSizeBytes": 42000000,
          "sha256": "$sha256",
          "signingCertSha256": "${"b".repeat(64)}",
          "pubDate": "2027-01-03T00:00:00Z"
        }
    """.trimIndent()

    @Test
    fun parsesValidHttpsManifestAndEvaluatesDecisions() {
        val m = UpdateVerifier.parseManifest(sampleJson(versionCode = 6, minSupported = 5, mandatory = false)).getOrThrow()
        assertEquals("2.6.3", m.versionName)
        assertEquals(6, m.versionCode)
        assertEquals(UpdateDecision.UP_TO_DATE, UpdateVerifier.evaluateUpdate(m, 6))
        assertEquals(UpdateDecision.UP_TO_DATE, UpdateVerifier.evaluateUpdate(m, 7))
        assertEquals(UpdateDecision.OPTIONAL_UPDATE, UpdateVerifier.evaluateUpdate(m, 5))
        assertEquals(UpdateDecision.MANDATORY_UPDATE, UpdateVerifier.evaluateUpdate(m, 4))

        val forced = UpdateVerifier.parseManifest(sampleJson(versionCode = 6, mandatory = true)).getOrThrow()
        assertEquals(UpdateDecision.MANDATORY_UPDATE, UpdateVerifier.evaluateUpdate(forced, 5))
    }

    @Test
    fun rejectsNonHttpsAndUntrustedDownloadHosts() {
        assertTrue(UpdateVerifier.parseManifest(sampleJson(apkUrl = "http://github.com/a.apk")).isFailure)
        assertTrue(UpdateVerifier.parseManifest(sampleJson(apkUrl = "https://evil.example.com/a.apk")).isFailure)
        assertTrue(UpdateVerifier.parseManifest(sampleJson(sha256 = "not-a-sha")).isFailure)
        assertTrue(UpdateVerifier.parseManifest(sampleJson(versionCode = 0)).isFailure)
    }

    @Test
    fun enforcesCooldownAndDeferRules() {
        val now = 1_000_000_000L
        assertFalse(UpdateVerifier.shouldAutoCheck(false, 0L, now))
        assertTrue(UpdateVerifier.shouldAutoCheck(true, 0L, now))
        assertFalse(UpdateVerifier.shouldAutoCheck(true, now - 10_000L, now, cooldownMs = 60_000L))
        assertTrue(UpdateVerifier.shouldAutoCheck(true, now - 61_000L, now, cooldownMs = 60_000L))

        assertTrue(UpdateVerifier.isDeferred(6, 6, now + 10_000L, now, mandatory = false))
        assertFalse(UpdateVerifier.isDeferred(6, 6, now + 10_000L, now, mandatory = true))
        assertFalse(UpdateVerifier.isDeferred(7, 6, now + 10_000L, now, mandatory = false))
        assertFalse(UpdateVerifier.isDeferred(6, 6, now - 1L, now, mandatory = false))
    }

    @Test
    fun verifiesRealSha256AndRejectsCorruptedFile() {
        val tmp = File.createTempFile("dv-upd-", ".apk")
        try {
            val payload = "darsvoice-signed-apk-bytes".toByteArray()
            tmp.writeBytes(payload)
            val expected = MessageDigest.getInstance("SHA-256").digest(payload)
                .joinToString("") { "%02x".format(it) }
            assertTrue(UpdateVerifier.verifySha256(tmp, expected))
            assertFalse(UpdateVerifier.verifySha256(tmp, "0".repeat(64)))

            // Corrupt 1 byte
            payload[0] = (payload[0].toInt() xor 0xFF).toByte()
            tmp.writeBytes(payload)
            assertFalse(UpdateVerifier.verifySha256(tmp, expected))
        } finally {
            tmp.delete()
        }
    }

    @Test
    fun detectsSigningCertificateMatchAndMismatch() {
        val certA = "b33d6ba39f2720739b6f8f211cc4be633864dfca1437af3d67de2c0306c68327"
        val certDebug = "8b138e2daa90588292d51bce97d37df74eb81dc7421f47fd9e1149042fcd692c"
        assertTrue(UpdateVerifier.verifySigningCertMatch(setOf(certA), setOf(certA.uppercase())))
        assertFalse(UpdateVerifier.verifySigningCertMatch(setOf(certDebug), setOf(certA)))
        assertFalse(UpdateVerifier.verifySigningCertMatch(emptySet(), setOf(certA)))
    }
}
