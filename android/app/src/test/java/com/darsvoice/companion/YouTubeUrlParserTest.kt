package com.darsvoice.companion

import com.darsvoice.companion.util.YouTubeParseResult
import com.darsvoice.companion.util.YouTubeUrlParser
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class YouTubeUrlParserTest {
    @Test
    fun parsesAllSixOfficialFormats() {
        val urls = listOf(
            "https://www.youtube.com/watch?v=FqjswWGKFF4",
            "https://youtu.be/FqjswWGKFF4",
            "https://www.youtube.com/live/FqjswWGKFF4?si=abc",
            "https://www.youtube.com/embed/FqjswWGKFF4",
            "https://www.youtube.com/shorts/FqjswWGKFF4",
            "https://m.youtube.com/watch?v=FqjswWGKFF4",
        )
        for (u in urls) {
            val res = YouTubeUrlParser.parse(u)
            assertTrue("Expected Video for $u, got $res", res is YouTubeParseResult.Video)
            assertEquals("FqjswWGKFF4", (res as YouTubeParseResult.Video).videoId)
        }
    }

    @Test
    fun detectsHaramainChannelsWithoutInventingVideoId() {
        val h = YouTubeUrlParser.parse("https://youtube.com/@twjehdm")
        assertTrue(h is YouTubeParseResult.Channel)
        assertEquals("@twjehdm", (h as YouTubeParseResult.Channel).handle)
        assertTrue(h.streamsUrl.endsWith("/@twjehdm/streams"))
    }

    @Test
    fun rejectsRickrollAndArbitraryText() {
        assertFalse(YouTubeUrlParser.isValidVideoId("dQw4w9WgXcQ"))
        assertTrue(YouTubeUrlParser.parse("https://www.youtube.com/watch?v=dQw4w9WgXcQ") is YouTubeParseResult.Invalid)
        assertTrue(YouTubeUrlParser.parse("alharamdars") is YouTubeParseResult.Invalid)
        assertTrue(YouTubeUrlParser.parse("https://evil.example/watch?v=FqjswWGKFF4") is YouTubeParseResult.Invalid)
    }
}
