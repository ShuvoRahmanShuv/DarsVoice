package com.darsvoice.companion.update

import org.json.JSONObject
import java.io.File
import java.io.FileInputStream
import java.net.URI
import java.security.MessageDigest

object UpdateVerifier {

    const val DEFAULT_COOLDOWN_MS: Long = 6L * 60L * 60L * 1000L // 6 hours
    const val DEFAULT_DEFER_MS: Long = 24L * 60L * 60L * 1000L // 24 hours
    const val EXPECTED_PACKAGE_NAME: String = "com.darsvoice.companion"

    private val ALLOWED_HOSTS = setOf(
        "github.com",
        "objects.githubusercontent.com",
        "release-assets.githubusercontent.com",
        "darsvoice.pages.dev",
        "darsvoice-api.bayan-studio.workers.dev",
    )

    private val HEX_64_RE = Regex("^[0-9a-f]{64}$")

    fun parseManifest(rawJson: String, allowLocalhostForTest: Boolean = false): Result<AndroidUpdateManifest> =
        runCatching {
            val root = JSONObject(rawJson)
            val versionName = root.optString("versionName", "").trim()
            require(versionName.isNotEmpty()) { "Missing versionName in update manifest" }

            val versionCode = root.optInt("versionCode", 0)
            require(versionCode > 0) { "versionCode must be a positive integer" }

            val minCode = root.optInt("minSupportedVersionCode", 1).coerceAtLeast(1)
            val mandatory = root.optBoolean("mandatory", false)
            val releaseNotes = root.optString("releaseNotes", "").trim()

            val apkUrl = root.optString("apkUrl", "").trim()
            require(isAllowedDownloadUrl(apkUrl, allowLocalhostForTest)) {
                "Rejected untrusted or non-HTTPS APK URL"
            }

            val fallbackRaw = root.optString("fallbackApkUrl", "").trim().takeIf { it.isNotEmpty() }
            if (fallbackRaw != null) {
                require(isAllowedDownloadUrl(fallbackRaw, allowLocalhostForTest)) {
                    "Rejected untrusted or non-HTTPS fallback APK URL"
                }
            }

            val apkSizeBytes = root.optLong("apkSizeBytes", 0L)
            require(apkSizeBytes > 0L) { "apkSizeBytes must be positive" }

            val sha256 = root.optString("sha256", "").trim().lowercase()
            require(HEX_64_RE.matches(sha256)) { "Invalid SHA-256 checksum in update manifest" }

            val certShaRaw = root.optString("signingCertSha256", "")
                .replace(":", "")
                .trim()
                .lowercase()
                .takeIf { it.isNotEmpty() }
            if (certShaRaw != null) {
                require(HEX_64_RE.matches(certShaRaw)) { "Invalid signingCertSha256 fingerprint" }
            }

            val migrationNote = root.optString("legacyMigrationNote", "").trim().takeIf { it.isNotEmpty() }
            val pubDate = root.optString("pubDate", "").trim()

            AndroidUpdateManifest(
                versionName = versionName,
                versionCode = versionCode,
                minSupportedVersionCode = minCode,
                mandatory = mandatory,
                releaseNotes = releaseNotes,
                apkUrl = apkUrl,
                fallbackApkUrl = fallbackRaw,
                apkSizeBytes = apkSizeBytes,
                sha256 = sha256,
                signingCertSha256 = certShaRaw,
                legacyMigrationNote = migrationNote,
                pubDate = pubDate,
            )
        }

    fun isAllowedDownloadUrl(url: String, allowLocalhostForTest: Boolean = false): Boolean {
        val uri = runCatching { URI(url) }.getOrNull() ?: return false
        val host = uri.host?.lowercase() ?: return false
        val scheme = uri.scheme?.lowercase() ?: return false
        if (allowLocalhostForTest && scheme == "http" && (host == "127.0.0.1" || host == "localhost")) {
            return true
        }
        return scheme == "https" && ALLOWED_HOSTS.contains(host)
    }

    fun evaluateUpdate(manifest: AndroidUpdateManifest, currentVersionCode: Int): UpdateDecision {
        if (manifest.versionCode <= currentVersionCode) {
            return UpdateDecision.UP_TO_DATE
        }
        return if (manifest.mandatory || currentVersionCode < manifest.minSupportedVersionCode) {
            UpdateDecision.MANDATORY_UPDATE
        } else {
            UpdateDecision.OPTIONAL_UPDATE
        }
    }

    fun shouldAutoCheck(
        autoCheckEnabled: Boolean,
        lastCheckedAtMs: Long,
        nowMs: Long,
        cooldownMs: Long = DEFAULT_COOLDOWN_MS,
    ): Boolean {
        if (!autoCheckEnabled) return false
        if (lastCheckedAtMs <= 0L) return true
        return (nowMs - lastCheckedAtMs) >= cooldownMs
    }

    fun isDeferred(
        versionCode: Int,
        deferredVersionCode: Int,
        deferredUntilMs: Long,
        nowMs: Long,
        mandatory: Boolean,
    ): Boolean {
        if (mandatory) return false
        return versionCode == deferredVersionCode && nowMs < deferredUntilMs
    }

    fun computeFileSha256(file: File): String {
        val digest = MessageDigest.getInstance("SHA-256")
        FileInputStream(file).use { input ->
            val buf = ByteArray(16 * 1024)
            while (true) {
                val read = input.read(buf)
                if (read <= 0) break
                digest.update(buf, 0, read)
            }
        }
        return digest.digest().joinToString("") { "%02x".format(it) }
    }

    fun verifySha256(file: File, expectedHex: String): Boolean {
        val normalized = expectedHex.replace(":", "").trim().lowercase()
        if (!HEX_64_RE.matches(normalized) || !file.exists()) return false
        return computeFileSha256(file) == normalized
    }

    fun verifySigningCertMatch(installedCertsSha256: Set<String>, apkCertsSha256: Set<String>): Boolean {
        if (installedCertsSha256.isEmpty() || apkCertsSha256.isEmpty()) return false
        val a = installedCertsSha256.map { it.replace(":", "").lowercase() }.toSet()
        val b = apkCertsSha256.map { it.replace(":", "").lowercase() }.toSet()
        return a.intersect(b).isNotEmpty()
    }

    fun normalizeHexSha256(bytes: ByteArray): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(bytes)
        return digest.joinToString("") { "%02x".format(it) }
    }
}
