package com.darsvoice.companion.update

import android.content.Context
import com.darsvoice.companion.model.MaleVoice
import com.darsvoice.companion.model.ServiceUiState
import com.darsvoice.companion.model.TargetLanguage

/**
 * Lightweight user preferences stored in app-private SharedPreferences so
 * language, male voice, volume levels, and server selection persist cleanly
 * across restarts and same-signature in-place app updates.
 */
class UserPreferences(context: Context) {
    private val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    fun load(): SavedSettings = SavedSettings(
        targetLanguage = TargetLanguage.entries.firstOrNull {
            it.code == prefs.getString(KEY_TARGET_LANG, TargetLanguage.ENGLISH.code)
        } ?: TargetLanguage.ENGLISH,
        selectedVoice = MaleVoice.entries.firstOrNull {
            it.id == prefs.getString(KEY_VOICE_ID, MaleVoice.AUTO.id)
        } ?: MaleVoice.AUTO,
        originalVideoVolume = prefs.getFloat(KEY_ORIG_VOLUME, 0.22f).coerceIn(0f, 1f),
        translatedVolume = prefs.getFloat(KEY_TRANS_VOLUME, 1.0f).coerceIn(0f, 1f),
        autoDuckSource = prefs.getBoolean(KEY_AUTO_DUCK, true),
        backendBaseUrl = prefs.getString(KEY_BACKEND_URL, ServiceUiState.DEFAULT_BACKEND_URL)
            ?.takeIf { it.isNotBlank() } ?: ServiceUiState.DEFAULT_BACKEND_URL,
    )

    fun saveTargetLanguage(lang: TargetLanguage) {
        prefs.edit().putString(KEY_TARGET_LANG, lang.code).apply()
    }

    fun saveVoice(voice: MaleVoice) {
        prefs.edit().putString(KEY_VOICE_ID, voice.id).apply()
    }

    fun saveOriginalVolume(vol: Float) {
        prefs.edit().putFloat(KEY_ORIG_VOLUME, vol.coerceIn(0f, 1f)).apply()
    }

    fun saveTranslatedVolume(vol: Float) {
        prefs.edit().putFloat(KEY_TRANS_VOLUME, vol.coerceIn(0f, 1f)).apply()
    }

    fun saveAutoDuck(enabled: Boolean) {
        prefs.edit().putBoolean(KEY_AUTO_DUCK, enabled).apply()
    }

    fun saveBackendUrl(url: String) {
        prefs.edit().putString(KEY_BACKEND_URL, url).apply()
    }

    data class SavedSettings(
        val targetLanguage: TargetLanguage,
        val selectedVoice: MaleVoice,
        val originalVideoVolume: Float,
        val translatedVolume: Float,
        val autoDuckSource: Boolean,
        val backendBaseUrl: String,
    )

    companion object {
        const val PREFS_NAME = "darsvoice_user_prefs"
        private const val KEY_TARGET_LANG = "target_language"
        private const val KEY_VOICE_ID = "selected_voice_id"
        private const val KEY_ORIG_VOLUME = "original_video_volume"
        private const val KEY_TRANS_VOLUME = "translated_volume"
        private const val KEY_AUTO_DUCK = "auto_duck_source"
        private const val KEY_BACKEND_URL = "backend_base_url"
    }
}
