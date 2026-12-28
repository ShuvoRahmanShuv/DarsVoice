package com.darsvoice.companion.util

import java.net.URI
import java.net.URLDecoder

data class DeepLinkPayload(
    val videoId: String?,
    val canonicalUrl: String?,
    val targetLangCode: String?,
    val voiceId: String?,
    val autoStart: Boolean,
)

sealed class YouTubeParseResult {
    data class Video(val videoId: String, val canonicalUrl: String) : YouTubeParseResult()
    data class Channel(val handle: String, val channelUrl: String, val streamsUrl: String) : YouTubeParseResult()
    data class Invalid(val message: String) : YouTubeParseResult()
}

object YouTubeUrlParser {
    private val VIDEO_ID_REGEX = Regex("^[A-Za-z0-9_-]{11}$")
    private val DISALLOWED_IDS = setOf("dQw4w9WgXcQ")
    private val ALLOWED_HOSTS = setOf(
        "youtube.com",
        "www.youtube.com",
        "m.youtube.com",
        "music.youtube.com",
        "youtu.be",
        "www.youtu.be",
    )

    val HARAMAIN_CHANNELS = listOf(
        "Al-Masjid al-Haram" to "https://www.youtube.com/@twjehdm/streams",
        "Al-Masjid an-Nabawi" to "https://www.youtube.com/@wmngovksa/streams",
    )

    fun isValidVideoId(id: String?): Boolean {
        if (id == null) return false
        return VIDEO_ID_REGEX.matches(id) && !DISALLOWED_IDS.contains(id)
    }

    fun parse(rawInput: String?): YouTubeParseResult {
        val raw = rawInput?.trim().orEmpty()
        if (raw.isEmpty()) {
            return YouTubeParseResult.Invalid("Paste an official YouTube lecture URL.")
        }

        val normalized = if (raw.startsWith("http://") || raw.startsWith("https://")) {
            raw
        } else if (raw.startsWith("youtube.com/") || raw.startsWith("www.youtube.com/") ||
            raw.startsWith("m.youtube.com/") || raw.startsWith("youtu.be/")
        ) {
            "https://$raw"
        } else {
            return YouTubeParseResult.Invalid(
                "Enter a valid official YouTube URL (watch, youtu.be, live, embed, or shorts)."
            )
        }

        val uri = try {
            URI(normalized)
        } catch (_: Exception) {
            return YouTubeParseResult.Invalid("Malformed YouTube URL.")
        }

        val host = uri.host?.lowercase() ?: return YouTubeParseResult.Invalid("Missing URL host.")
        if (!ALLOWED_HOSTS.contains(host)) {
            return YouTubeParseResult.Invalid("Only official youtube.com or youtu.be URLs are allowed.")
        }

        val path = uri.path.orEmpty().trim('/')
        val segments = if (path.isEmpty()) emptyList() else path.split('/')

        if (host == "youtu.be" || host == "www.youtu.be") {
            val candidate = segments.firstOrNull()
            return if (isValidVideoId(candidate)) {
                YouTubeParseResult.Video(candidate!!, "https://www.youtube.com/watch?v=$candidate")
            } else {
                YouTubeParseResult.Invalid("Invalid youtu.be video ID.")
            }
        }

        // Channel handle URLs (e.g. /@twjehdm or /@wmngovksa/streams)
        val first = segments.firstOrNull().orEmpty()
        if (first.startsWith("@") && first.length >= 3) {
            return YouTubeParseResult.Channel(
                handle = first,
                channelUrl = "https://www.youtube.com/$first",
                streamsUrl = "https://www.youtube.com/$first/streams",
            )
        }

        // /watch?v=VIDEO_ID
        if (first == "watch") {
            val v = extractQueryParam(uri.rawQuery, "v")
            return if (isValidVideoId(v)) {
                YouTubeParseResult.Video(v!!, "https://www.youtube.com/watch?v=$v")
            } else {
                YouTubeParseResult.Invalid("Missing or invalid YouTube watch video ID.")
            }
        }

        // /live/ID, /embed/ID, /shorts/ID
        if ((first == "live" || first == "embed" || first == "shorts") && segments.size >= 2) {
            val candidate = segments[1]
            return if (isValidVideoId(candidate)) {
                YouTubeParseResult.Video(candidate, "https://www.youtube.com/watch?v=$candidate")
            } else {
                YouTubeParseResult.Invalid("Invalid YouTube $first video ID.")
            }
        }

        return YouTubeParseResult.Invalid("Unsupported YouTube path. Paste a specific lecture video or live URL.")
    }

    fun parseDeepLink(rawUri: String?): DeepLinkPayload? {
        if (rawUri.isNullOrBlank()) return null
        val uri = runCatching { URI(rawUri.trim()) }.getOrNull() ?: return null
        val scheme = uri.scheme?.lowercase().orEmpty()
        val host = uri.host?.lowercase().orEmpty()
        val isCustom = scheme == "darsvoice" && host == "open"
        val isWeb = scheme == "https" && host == "darsvoice.pages.dev" &&
            uri.path.orEmpty().startsWith("/dars-room")
        if (!isCustom && !isWeb) return null

        val vParam = decodeParam(extractQueryParam(uri.rawQuery, "v"))
        val urlParam = decodeParam(extractQueryParam(uri.rawQuery, "url"))
        val resolvedVideo = when {
            isValidVideoId(vParam) -> YouTubeParseResult.Video(vParam!!, "https://www.youtube.com/watch?v=$vParam")
            !urlParam.isNullOrBlank() -> parse(urlParam) as? YouTubeParseResult.Video
            else -> null
        }
        val langRaw = decodeParam(extractQueryParam(uri.rawQuery, "lang"))?.lowercase()
        val lang = if (langRaw == "en" || langRaw == "bn") langRaw else null
        val voice = decodeParam(extractQueryParam(uri.rawQuery, "voice"))?.takeIf { it.isNotBlank() }
        val autoRaw = decodeParam(extractQueryParam(uri.rawQuery, "autostart"))?.lowercase()
        val autoStart = autoRaw == "1" || autoRaw == "true"

        return DeepLinkPayload(
            videoId = resolvedVideo?.videoId,
            canonicalUrl = resolvedVideo?.canonicalUrl,
            targetLangCode = lang,
            voiceId = voice,
            autoStart = autoStart,
        )
    }

    private fun decodeParam(raw: String?): String? {
        if (raw.isNullOrBlank()) return null
        return runCatching { URLDecoder.decode(raw, "UTF-8") }.getOrDefault(raw)
    }

    private fun extractQueryParam(rawQuery: String?, key: String): String? {
        if (rawQuery.isNullOrBlank()) return null
        for (pair in rawQuery.split('&')) {
            val idx = pair.indexOf('=')
            if (idx <= 0) continue
            if (pair.substring(0, idx) == key) {
                return pair.substring(idx + 1)
            }
        }
        return null
    }
}
