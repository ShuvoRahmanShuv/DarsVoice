package com.darsvoice.companion.model

enum class TargetLanguage(
    val code: String,
    val label: String,
    val shortLabel: String,
) {
    ENGLISH("en", "English", "English"),
    BENGALI("bn", "বাংলা", "বাংলা"),
}

/**
 * Strictly API-verified male-only narrator catalog matching the DarsVoice website.
 * Zero female voices exist anywhere in the Android companion app.
 */
enum class MaleVoice(
    val id: String,
    val displayName: String,
    val description: String,
    val licenseNote: String = "Gemini Live Free Tier",
) {
    AUTO("auto", "Match Lecturer (Male)", "Calm scholarly default"),
    CHARON("Charon", "Charon · Deep Male", "Calm, warm, scholarly"),
    ORUS("Orus", "Orus · Firm Male", "Measured, authoritative"),
    ALNILAM("Alnilam", "Alnilam · Steady Male", "Balanced lecture cadence"),
    ALGIEBA("Algieba", "Algieba · Warm Male", "Smooth, gentle narration"),
    FENRIR("Fenrir", "Fenrir · Resonant Male", "Clear, resonant delivery"),
    PUCK("Puck", "Puck · Neutral Male", "Crisp, neutral narration");

    val isMaleVerified: Boolean get() = true
}

enum class SessionPhase(val label: String) {
    IDLE("Idle"),
    STARTING("Starting"),
    CONNECTING("Connecting"),
    WAITING_AUDIO("Waiting Audio"),
    LIVE("Live Translating"),
    RECONNECTING("Reconnecting"),
    PAUSED("Paused"),
    ERROR("Error"),
}

data class DiagnosticEvent(
    val timestamp: String,
    val tag: String,
    val detail: String,
)

data class ServiceUiState(
    val phase: SessionPhase = SessionPhase.IDLE,
    val statusDetail: String = "Paste a YouTube lecture link and tap Translate.",
    val lectureUrl: String = "",
    val lectureVideoId: String? = null,
    val lectureTitle: String = "",
    val playerState: String = "EMPTY",
    val embedErrorMessage: String? = null,
    val sourceBookTitle: String? = null,
    val targetLanguage: TargetLanguage = TargetLanguage.ENGLISH,
    val selectedVoice: MaleVoice = MaleVoice.AUTO,
    val backendBaseUrl: String = DEFAULT_BACKEND_URL,
    val originalVideoVolume: Float = 0.22f,
    val lastNonZeroOriginalVolume: Float = 0.22f,
    val translatedVolume: Float = 1.0f,
    val translatedMuted: Boolean = false,
    val autoDuckSource: Boolean = true,
    val isTranslatorSpeaking: Boolean = false,
    val audioUsageMode: String = "USAGE_MEDIA + ALLOW_CAPTURE_BY_NONE",
    val captureSilentWarning: String? = null,
    val errorMessage: String? = null,
    val networkOnline: Boolean = true,
    val inputFramesSent: Long = 0L,
    val inputDurationSec: Double = 0.0,
    val inputLastRms: Float = 0f,
    val inputRawRms: Float = 0f,
    val inputSentRms: Float = 0f,
    val inputPeakRms: Float = 0f,
    val feedbackPeakWhilePaused: Float = 0f,
    val outputChunksReceived: Long = 0L,
    val outputBytesReceived: Long = 0L,
    val outputDecodedSamples: Long = 0L,
    val outputDurationSec: Double = 0.0,
    val outputLastRms: Float = 0f,
    val outputPeakRms: Float = 0f,
    val firstAudioLatencyMs: Long? = null,
    val reconnectCount: Int = 0,
    val renewalCount: Int = 0,
    val quotaSummary: String = "Free Tier ($0)",
    val events: List<DiagnosticEvent> = emptyList(),
) {
    companion object {
        const val DEFAULT_BACKEND_URL = "https://darsvoice-api.bayan-studio.workers.dev"
        const val LOCAL_BACKEND_URL = "http://127.0.0.1:3000"
    }
}
