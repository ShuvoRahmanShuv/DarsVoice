package com.darsvoice.companion.network

import android.util.Base64
import com.darsvoice.companion.audio.PcmMath
import com.darsvoice.companion.model.MaleVoice
import com.darsvoice.companion.model.TargetLanguage
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString
import org.json.JSONObject
import java.time.Instant
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import kotlin.math.pow

/**
 * Constrained ephemeral-token WebSocket client for `gemini-4-live-translate`.
 * Enforces single generation guard, proactive GoAway/pre-expiry renewal,
 * exponential backoff reconnect, and clean shutdown release.
 */
class GeminiLiveWebSocketClient(
    private val backend: DarsVoiceBackendClient,
    private val scope: CoroutineScope,
    private val onAudioChunk: (pcm24kBytes: ByteArray, sampleRate: Int, ttfaMs: Long?) -> Unit,
    private val onInterrupted: () -> Unit,
    private val onStatus: (connected: Boolean, reconnecting: Boolean, detail: String, renewalCount: Int, sourceBook: String?, quotaSummary: String?) -> Unit,
    private val onEvent: (tag: String, detail: String) -> Unit,
    private val onFatalError: (message: String) -> Unit,
) {
    private val wsClient = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(0, TimeUnit.MILLISECONDS)
        .pingInterval(25, TimeUnit.SECONDS)
        .build()

    private val generation = AtomicInteger(0)
    private val setupReady = AtomicBoolean(false)
    private val refreshInFlight = AtomicBoolean(false)

    @Volatile private var ws: WebSocket? = null
    @Volatile private var sessionId: String? = null
    @Volatile private var baseUrl: String = ""
    @Volatile private var targetLanguage: TargetLanguage = TargetLanguage.ENGLISH
    @Volatile private var voice: MaleVoice = MaleVoice.AUTO
    @Volatile private var lectureTitle: String = ""
    @Volatile private var personalKey: String? = null

    private var heartbeatJob: Job? = null
    private var renewJob: Job? = null
    private var reconnectJob: Job? = null

    @Volatile private var pendingAudioSec = 0.0
    @Volatile private var firstSpeechSentAtMs: Long? = null
    @Volatile private var firstAudioLatencyMs: Long? = null
    @Volatile private var recoveryAttempts = 0
    @Volatile private var renewalCount = 0

    val isReady: Boolean get() = setupReady.get() && ws != null

    fun start(
        baseUrl: String,
        targetLanguage: TargetLanguage,
        voice: MaleVoice,
        lectureTitle: String,
        personalKey: String?,
    ) {
        stop(releaseBackend = true)
        this.baseUrl = baseUrl
        this.targetLanguage = targetLanguage
        this.voice = voice
        this.lectureTitle = lectureTitle
        this.personalKey = personalKey
        this.recoveryAttempts = 0
        this.renewalCount = 0
        this.pendingAudioSec = 0.0
        this.firstSpeechSentAtMs = null
        this.firstAudioLatencyMs = null
        connect(replaceSessionId = null, isRecovery = false)
    }

    fun sendPcm16kChunk(pcm16kBytes: ByteArray, rms: Float) {
        val activeWs = ws ?: return
        if (!setupReady.get() || pcm16kBytes.isEmpty()) return
        if (rms >= PcmMath.SPEECH_RMS_THRESHOLD && firstSpeechSentAtMs == null) {
            firstSpeechSentAtMs = System.currentTimeMillis()
        }
        val b64 = Base64.encodeToString(pcm16kBytes, Base64.NO_WRAP)
        val payload = JSONObject().put(
            "realtimeInput",
            JSONObject().put(
                "audio",
                JSONObject()
                    .put("data", b64)
                    .put("mimeType", "audio/pcm;rate=16000")
            )
        )
        if (activeWs.send(payload.toString())) {
            pendingAudioSec += pcm16kBytes.size.toDouble() / 32000.0
        }
    }

    fun reconnectNowIfNeeded() {
        if (!setupReady.get() && baseUrl.isNotBlank() && reconnectJob?.isActive != true) {
            connect(replaceSessionId = sessionId, isRecovery = true)
        }
    }

    fun stop(releaseBackend: Boolean = true) {
        generation.incrementAndGet()
        setupReady.set(false)
        refreshInFlight.set(false)
        heartbeatJob?.cancel(); heartbeatJob = null
        renewJob?.cancel(); renewJob = null
        reconnectJob?.cancel(); reconnectJob = null

        val oldWs = ws
        val oldSession = sessionId
        ws = null
        sessionId = null
        oldWs?.close(1000, "Client stop")

        if (releaseBackend && oldSession != null && baseUrl.isNotBlank()) {
            val capturedUrl = baseUrl
            scope.launch(Dispatchers.IO) {
                backend.endSession(capturedUrl, oldSession)
            }
        }
    }

    private fun connect(replaceSessionId: String?, isRecovery: Boolean) {
        val myGen = generation.incrementAndGet()
        setupReady.set(false)
        onStatus(
            false,
            isRecovery,
            if (isRecovery) "Reconnecting Gemini Live session..." else "Minting short-lived ephemeral token...",
            renewalCount,
            null,
            null
        )

        scope.launch(Dispatchers.IO) {
            val minted = try {
                backend.mintSessionToken(
                    baseUrl = baseUrl,
                    targetLanguage = targetLanguage,
                    voice = voice,
                    lectureTitle = lectureTitle,
                    replaceSessionId = replaceSessionId,
                    personalGeminiKey = personalKey,
                )
            } catch (e: BackendException) {
                if (myGen != generation.get()) return@launch
                onEvent("token_error", e.message ?: "Token mint failed")
                onFatalError(e.message ?: "Could not start live translation session.")
                return@launch
            } catch (e: Exception) {
                if (myGen != generation.get()) return@launch
                onEvent("network_error", e.message ?: "Network unavailable")
                scheduleReconnect(myGen, e.message ?: "Network error")
                return@launch
            }

            if (myGen != generation.get()) {
                backend.endSession(baseUrl, minted.sessionId)
                return@launch
            }

            sessionId = minted.sessionId
            onEvent("api_accepted", "Token minted (${targetLanguage.code}, voice=${voice.id})")
            onStatus(false, isRecovery, "Connecting to Gemini 4 Live Translate...", renewalCount, minted.sourceBookTitle, minted.quotaSummary)

            val request = Request.Builder().url(minted.wsUrl).build()
            val newWs = wsClient.newWebSocket(request, object : WebSocketListener() {
                override fun onOpen(webSocket: WebSocket, response: Response) {
                    if (myGen != generation.get()) {
                        webSocket.close(1000, "Stale socket")
                        return
                    }
                    val setupMsg = JSONObject().put("setup", JSONObject().put("model", minted.model))
                    webSocket.send(setupMsg.toString())
                }

                override fun onMessage(webSocket: WebSocket, text: String) {
                    handleIncomingText(myGen, minted.expireTimeIso, text)
                }

                override fun onMessage(webSocket: WebSocket, bytes: ByteString) {
                    handleIncomingText(myGen, minted.expireTimeIso, bytes.utf8())
                }

                override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                    if (myGen != generation.get()) return
                    setupReady.set(false)
                    ws = null
                    val detail = t.message ?: "WebSocket failure"
                    onEvent("ws_failure", detail)
                    scheduleReconnect(myGen, detail)
                }

                override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                    if (myGen != generation.get()) return
                    setupReady.set(false)
                    ws = null
                    val closedSession = sessionId
                    sessionId = null
                    val low = reason.lowercase()
                    val isQuota = low.contains("quota") || low.contains("resource_exhausted") || low.contains("429")
                    if (isQuota) {
                        scope.launch(Dispatchers.IO) { backend.reportRateLimit(baseUrl, closedSession, reason) }
                        onFatalError("Gemini free-tier rate limit reached: $reason")
                        return
                    }
                    if (closedSession != null) {
                        scope.launch(Dispatchers.IO) { backend.endSession(baseUrl, closedSession) }
                    }
                    if (code == 1000) {
                        onEvent("ws_closed", "Closed cleanly (WS 1000)")
                    } else if (code == 1007 || low.contains("api key") || low.contains("permission")) {
                        onFatalError("Gemini rejected the session (WS $code: $reason)")
                    } else {
                        scheduleReconnect(myGen, "WS $code: $reason")
                    }
                }
            })
            ws = newWs
        }
    }

    private fun handleIncomingText(myGen: Int, expireTimeIso: String, raw: String) {
        if (myGen != generation.get()) return
        val msg = runCatching { JSONObject(raw) }.getOrNull() ?: return

        if (msg.has("setupComplete")) {
            setupReady.set(true)
            recoveryAttempts = 0
            startHeartbeat(myGen)
            scheduleProactiveRenewal(myGen, expireTimeIso)
            onEvent("ws_setup_complete", "setupComplete (${targetLanguage.code}, male voice=${voice.id})")
            onStatus(true, false, "Listening for Arabic speech...", renewalCount, null, null)
            return
        }

        if (msg.has("goAway")) {
            triggerRenewal(myGen, "goAway")
            return
        }

        val sc = msg.optJSONObject("serverContent") ?: return
        if (sc.optBoolean("interrupted", false)) {
            onInterrupted()
        }

        val parts = sc.optJSONObject("modelTurn")?.optJSONArray("parts") ?: return
        for (i in 0 until parts.length()) {
            val inline = parts.optJSONObject(i)?.optJSONObject("inlineData") ?: continue
            val dataB64 = inline.optString("data", "")
            if (dataB64.isEmpty()) continue
            val mime = inline.optString("mimeType", "audio/pcm;rate=24000")
            val srMatch = Regex("rate=(\\d+)").find(mime)
            val sr = srMatch?.groupValues?.getOrNull(1)?.toIntOrNull()?.coerceIn(8000, 48000) ?: 24000
            val pcm = runCatching { Base64.decode(dataB64, Base64.DEFAULT) }.getOrNull() ?: continue
            if (firstAudioLatencyMs == null && firstSpeechSentAtMs != null && !PcmMath.isLeadingZeroPcmChunk(pcm)) {
                firstAudioLatencyMs = (System.currentTimeMillis() - firstSpeechSentAtMs!!).coerceAtLeast(0L)
            }
            onAudioChunk(pcm, sr, firstAudioLatencyMs)
        }
    }

    private fun startHeartbeat(myGen: Int) {
        heartbeatJob?.cancel()
        heartbeatJob = scope.launch(Dispatchers.IO) {
            while (myGen == generation.get() && setupReady.get()) {
                delay(10_000L)
                val sid = sessionId ?: continue
                val delta = pendingAudioSec
                pendingAudioSec = 0.0
                val quota = backend.sendHeartbeat(baseUrl, sid, delta, personalKey)
                if (quota != null && myGen == generation.get()) {
                    onStatus(true, false, "Live translating Arabic -> ${targetLanguage.shortLabel}", renewalCount, null, quota)
                }
            }
        }
    }

    private fun scheduleProactiveRenewal(myGen: Int, expireTimeIso: String) {
        renewJob?.cancel()
        val expMs = runCatching { Instant.parse(expireTimeIso).toEpochMilli() }.getOrNull() ?: return
        val delayMs = (expMs - System.currentTimeMillis() - 120_000L).coerceAtLeast(15_000L)
        renewJob = scope.launch(Dispatchers.IO) {
            delay(delayMs)
            if (myGen == generation.get() && setupReady.get()) {
                triggerRenewal(myGen, "pre-expiry renewal")
            }
        }
    }

    private fun triggerRenewal(myGen: Int, reason: String) {
        if (myGen != generation.get() || !refreshInFlight.compareAndSet(false, true)) return
        renewalCount += 1
        onEvent("renewal", "Refreshing session (#$renewalCount, $reason)")
        val prevSession = sessionId
        val oldWs = ws
        ws = null
        setupReady.set(false)
        oldWs?.close(1000, "Proactive renewal")
        refreshInFlight.set(false)
        connect(replaceSessionId = prevSession, isRecovery = true)
    }

    private fun scheduleReconnect(myGen: Int, reason: String) {
        if (myGen != generation.get()) return
        if (recoveryAttempts >= 4) {
            onFatalError("Connection lost after 4 reconnect attempts ($reason). Tap Start Translation to resume.")
            return
        }
        recoveryAttempts += 1
        val delayMs = (1500.0 * 2.0.pow((recoveryAttempts - 1).toDouble())).toLong()
        onEvent("reconnect", "Attempt $recoveryAttempts/4 in ${delayMs}ms ($reason)")
        onStatus(false, true, "Reconnecting (${recoveryAttempts}/4)...", renewalCount, null, null)
        reconnectJob?.cancel()
        reconnectJob = scope.launch(Dispatchers.IO) {
            delay(delayMs)
            if (myGen == generation.get()) {
                connect(replaceSessionId = null, isRecovery = true)
            }
        }
    }
}
