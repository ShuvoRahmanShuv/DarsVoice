package com.darsvoice.companion.network

import com.darsvoice.companion.model.MaleVoice
import com.darsvoice.companion.model.TargetLanguage
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.util.concurrent.TimeUnit

data class BootstrapInfo(
    val csrfToken: String,
    val apiKeyConfigured: Boolean,
    val model: String,
    val quotaSummary: String,
)

data class MintedSession(
    val sessionId: String,
    val wsUrl: String,
    val model: String,
    val expireTimeIso: String,
    val sourceBookTitle: String?,
    val quotaSummary: String,
)

class BackendException(message: String, val code: String = "BACKEND_ERROR", val httpStatus: Int = 0) :
    Exception(message)

class DarsVoiceBackendClient(
    private val http: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(25, TimeUnit.SECONDS)
        .writeTimeout(15, TimeUnit.SECONDS)
        .build(),
) {
    private val jsonType = "application/json; charset=utf-8".toMediaType()

    @Volatile
    private var csrfToken: String? = null

    suspend fun bootstrap(baseUrl: String): BootstrapInfo = withContext(Dispatchers.IO) {
        val clean = baseUrl.trimEnd('/')
        val req = Request.Builder().url("$clean/api/bootstrap").get().build()
        http.newCall(req).execute().use { res ->
            val body = res.body?.string().orEmpty()
            if (!res.isSuccessful) {
                throw BackendException("Bootstrap failed (HTTP ${res.code})", httpStatus = res.code)
            }
            val obj = JSONObject(body)
            val token = obj.optString("csrfToken", "")
            csrfToken = token
            BootstrapInfo(
                csrfToken = token,
                apiKeyConfigured = obj.optBoolean("apiKeyConfigured", false),
                model = obj.optString("model", "gemini-4-live-translate"),
                quotaSummary = formatQuota(obj.optJSONObject("quota")),
            )
        }
    }

    suspend fun inspectSourceBook(
        baseUrl: String,
        lectureTitle: String,
        targetLanguage: TargetLanguage,
    ): String? = withContext(Dispatchers.IO) {
        val clean = baseUrl.trimEnd('/')
        val token = csrfToken ?: bootstrap(clean).csrfToken
        val payload = JSONObject()
            .put("lectureTitle", lectureTitle)
            .put("arabic", "")
            .put("translation", "")
            .put("targetLanguage", targetLanguage.code)
        val req = Request.Builder()
            .url("$clean/api/kb/inspect")
            .header("x-darsvoice-csrf", token)
            .post(payload.toString().toRequestBody(jsonType))
            .build()
        http.newCall(req).execute().use { res ->
            if (!res.isSuccessful) return@withContext null
            val obj = JSONObject(res.body?.string().orEmpty())
            val sb = obj.optJSONObject("sourceBook") ?: return@withContext null
            if (sb.optBoolean("identified", false)) sb.optString("englishTitle").ifBlank { null } else null
        }
    }

    suspend fun mintSessionToken(
        baseUrl: String,
        targetLanguage: TargetLanguage,
        voice: MaleVoice,
        lectureTitle: String,
        replaceSessionId: String? = null,
        personalGeminiKey: String? = null,
    ): MintedSession = withContext(Dispatchers.IO) {
        val clean = baseUrl.trimEnd('/')
        val token = csrfToken ?: bootstrap(clean).csrfToken
        val payload = JSONObject()
            .put("targetLanguage", targetLanguage.code)
            .put("voiceId", voice.id)
            .put("lectureTitle", lectureTitle)
        if (!replaceSessionId.isNullOrBlank()) {
            payload.put("replaceSessionId", replaceSessionId)
        }
        val rb = Request.Builder()
            .url("$clean/api/session/token")
            .header("x-darsvoice-csrf", token)
        if (!personalGeminiKey.isNullOrBlank()) {
            rb.header("x-user-gemini-key", personalGeminiKey.trim())
        }
        val req = rb.post(payload.toString().toRequestBody(jsonType)).build()
        http.newCall(req).execute().use { res ->
            val raw = res.body?.string().orEmpty()
            val obj = runCatching { JSONObject(raw) }.getOrNull()
            if (!res.isSuccessful) {
                val msg = obj?.optString("error").orEmpty().ifBlank { "Token request failed (HTTP ${res.code})" }
                val code = obj?.optString("code").orEmpty().ifBlank { "TOKEN_ERROR" }
                throw BackendException(msg, code = code, httpStatus = res.code)
            }
            val j = obj ?: throw BackendException("Invalid token JSON response.")
            MintedSession(
                sessionId = j.getString("sessionId"),
                wsUrl = j.getString("wsUrl"),
                model = j.getString("model"),
                expireTimeIso = j.optString("expireTime", ""),
                sourceBookTitle = j.optString("sourceBookTitle").ifBlank { null },
                quotaSummary = formatQuota(j.optJSONObject("quota")),
            )
        }
    }

    suspend fun sendHeartbeat(
        baseUrl: String,
        sessionId: String,
        deltaAudioSeconds: Double,
        personalGeminiKey: String? = null,
    ): String? = withContext(Dispatchers.IO) {
        val clean = baseUrl.trimEnd('/')
        val token = csrfToken ?: return@withContext null
        val payload = JSONObject()
            .put("sessionId", sessionId)
            .put("deltaAudioSeconds", deltaAudioSeconds)
        val rb = Request.Builder()
            .url("$clean/api/session/heartbeat")
            .header("x-darsvoice-csrf", token)
        if (!personalGeminiKey.isNullOrBlank()) rb.header("x-user-gemini-key", personalGeminiKey.trim())
        runCatching {
            http.newCall(rb.post(payload.toString().toRequestBody(jsonType)).build()).execute().use { res ->
                if (!res.isSuccessful) return@use null
                val obj = JSONObject(res.body?.string().orEmpty())
                formatQuota(obj.optJSONObject("quota"))
            }
        }.getOrNull()
    }

    suspend fun endSession(baseUrl: String, sessionId: String) = withContext(Dispatchers.IO) {
        val clean = baseUrl.trimEnd('/')
        val token = csrfToken ?: return@withContext
        val payload = JSONObject().put("sessionId", sessionId)
        val req = Request.Builder()
            .url("$clean/api/session/end")
            .header("x-darsvoice-csrf", token)
            .post(payload.toString().toRequestBody(jsonType))
            .build()
        runCatching { http.newCall(req).execute().close() }
    }

    suspend fun reportRateLimit(baseUrl: String, sessionId: String?, message: String) =
        withContext(Dispatchers.IO) {
            val clean = baseUrl.trimEnd('/')
            val token = csrfToken ?: return@withContext
            val payload = JSONObject()
                .put("sessionId", sessionId ?: "")
                .put("message", message.take(180))
                .put("cooldownSeconds", 60)
            val req = Request.Builder()
                .url("$clean/api/session/rate-limit")
                .header("x-darsvoice-csrf", token)
                .post(payload.toString().toRequestBody(jsonType))
                .build()
            runCatching { http.newCall(req).execute().close() }
        }

    private fun formatQuota(q: JSONObject?): String {
        if (q == null) return "Free Tier ($0)"
        val used = q.optDouble("dailyMinutesUsed", 0.0)
        val limit = q.optInt("dailyMinutesLimit", 180)
        val sessions = q.optInt("sessionsStartedToday", 0)
        val sessLim = q.optInt("dailySessionLimit", 40)
        return "Free Tier ($0) · ${"%.1f".format(used)}/${limit}m · ${sessions}/${sessLim} sess"
    }
}
