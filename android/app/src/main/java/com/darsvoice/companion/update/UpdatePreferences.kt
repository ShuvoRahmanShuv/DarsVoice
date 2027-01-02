package com.darsvoice.companion.update

import android.content.Context

class UpdatePreferences(context: Context) {
    private val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    var autoCheckEnabled: Boolean
        get() = prefs.getBoolean(KEY_AUTO_CHECK, true)
        set(value) {
            prefs.edit().putBoolean(KEY_AUTO_CHECK, value).apply()
        }

    var lastCheckedAtMs: Long
        get() = prefs.getLong(KEY_LAST_CHECKED_MS, 0L)
        set(value) {
            prefs.edit().putLong(KEY_LAST_CHECKED_MS, value).apply()
        }

    var deferredVersionCode: Int
        get() = prefs.getInt(KEY_DEFERRED_CODE, 0)
        private set(value) {
            prefs.edit().putInt(KEY_DEFERRED_CODE, value).apply()
        }

    var deferredUntilMs: Long
        get() = prefs.getLong(KEY_DEFERRED_UNTIL_MS, 0L)
        private set(value) {
            prefs.edit().putLong(KEY_DEFERRED_UNTIL_MS, value).apply()
        }

    fun deferVersion(versionCode: Int, untilMs: Long) {
        prefs.edit()
            .putInt(KEY_DEFERRED_CODE, versionCode)
            .putLong(KEY_DEFERRED_UNTIL_MS, untilMs)
            .apply()
    }

    fun clearDefer() {
        prefs.edit()
            .remove(KEY_DEFERRED_CODE)
            .remove(KEY_DEFERRED_UNTIL_MS)
            .apply()
    }

    companion object {
        private const val PREFS_NAME = "darsvoice_update_prefs"
        private const val KEY_AUTO_CHECK = "auto_check_enabled"
        private const val KEY_LAST_CHECKED_MS = "last_checked_ms"
        private const val KEY_DEFERRED_CODE = "deferred_version_code"
        private const val KEY_DEFERRED_UNTIL_MS = "deferred_until_ms"
    }
}
