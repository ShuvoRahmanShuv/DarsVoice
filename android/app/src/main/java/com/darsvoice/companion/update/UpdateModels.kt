package com.darsvoice.companion.update

data class AndroidUpdateManifest(
    val versionName: String,
    val versionCode: Int,
    val minSupportedVersionCode: Int,
    val mandatory: Boolean,
    val releaseNotes: String,
    val apkUrl: String,
    val fallbackApkUrl: String?,
    val apkSizeBytes: Long,
    val sha256: String,
    val signingCertSha256: String?,
    val legacyMigrationNote: String?,
    val pubDate: String,
)

enum class UpdateDecision {
    UP_TO_DATE,
    OPTIONAL_UPDATE,
    MANDATORY_UPDATE,
}

enum class UpdatePhase(val label: String) {
    IDLE("Ready"),
    CHECKING("Checking..."),
    UP_TO_DATE("Up to date"),
    UPDATE_AVAILABLE("Update available"),
    MANDATORY_UPDATE("Required update"),
    PERMISSION_REQUIRED("Permission needed"),
    DOWNLOADING("Downloading"),
    VERIFYING("Verifying checksum"),
    INSTALLING("Installing"),
    INSTALLED("Installed"),
    FAILED("Update failed"),
}

data class UpdateUiState(
    val phase: UpdatePhase = UpdatePhase.IDLE,
    val installedVersionName: String = "",
    val installedVersionCode: Int = 0,
    val manifest: AndroidUpdateManifest? = null,
    val latestVersionName: String? = null,
    val latestVersionCode: Int? = null,
    val releaseNotes: String = "",
    val mandatory: Boolean = false,
    val apkSizeBytes: Long = 0L,
    val downloadedBytes: Long = 0L,
    val totalBytes: Long = 0L,
    val progressPercent: Int = 0,
    val lastCheckedAtMs: Long = 0L,
    val autoCheckEnabled: Boolean = true,
    val promptVisible: Boolean = false,
    val queuedUntilSessionEnds: Boolean = false,
    val errorMessage: String? = null,
    val signatureMismatchNote: String? = null,
    val pendingUserActionIntent: android.content.Intent? = null,
)
