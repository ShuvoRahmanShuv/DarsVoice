package com.darsvoice.companion.ui

import android.annotation.SuppressLint
import android.view.ViewGroup
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import com.darsvoice.companion.ui.theme.DvColors

/**
 * Controller bridging Compose/Activity actions to the official YouTube IFrame Player
 * running inside DarsVoice's embedded WebView (same screen, zero app switching).
 */
class YouTubePlayerController {
    private var webView: WebView? = null
    private var pendingVideoId: String? = null
    private var pendingAutoPlay: Boolean = false
    private var pendingVolume: Int? = null
    private var ready = false

    internal fun attach(view: WebView) {
        webView = view
    }

    internal fun markReady() {
        ready = true
        pendingVolume?.let { setVolume(it) }
        val vid = pendingVideoId
        if (!vid.isNullOrBlank()) {
            loadVideo(vid, pendingAutoPlay)
        }
    }

    internal fun detach() {
        ready = false
        webView?.let { wv ->
            runCatching {
                wv.loadUrl("about:blank")
                wv.stopLoading()
                wv.destroy()
            }
        }
        webView = null
    }

    fun loadVideo(videoId: String, autoPlay: Boolean = true) {
        pendingVideoId = videoId
        pendingAutoPlay = autoPlay
        if (!ready) return
        val js = if (autoPlay) {
            "window.dvPlayer && window.dvPlayer.load('$videoId', true);"
        } else {
            "window.dvPlayer && window.dvPlayer.load('$videoId', false);"
        }
        eval(js)
    }

    fun play() {
        if (ready) eval("window.dvPlayer && window.dvPlayer.play();")
    }

    fun pause() {
        if (ready) eval("window.dvPlayer && window.dvPlayer.pause();")
    }

    fun setVolume(percent: Int) {
        val clamped = percent.coerceIn(0, 100)
        pendingVolume = clamped
        if (ready) eval("window.dvPlayer && window.dvPlayer.setVolume($clamped);")
    }

    private fun eval(script: String) {
        webView?.post {
            runCatching { webView?.evaluateJavascript(script, null) }
        }
    }
}

private class DarsVoicePlayerBridge(
    private val controller: YouTubePlayerController,
    private val onReady: () -> Unit,
    private val onState: (state: Int, currentTime: Double) -> Unit,
    private val onTitle: (title: String) -> Unit,
    private val onError: (code: Int, message: String) -> Unit,
) {
    @JavascriptInterface
    fun onPlayerReady() {
        controller.markReady()
        onReady()
    }

    @JavascriptInterface
    fun onPlayerState(state: Int, currentTime: Double) {
        onState(state, currentTime)
    }

    @JavascriptInterface
    fun onVideoTitle(title: String) {
        if (title.isNotBlank()) onTitle(title)
    }

    @JavascriptInterface
    fun onPlayerError(code: Int) {
        val msg = when (code) {
            2 -> "This lecture link is invalid. Check the YouTube URL and try again."
            5 -> "Playback could not start in the built-in player. Try opening in YouTube."
            100 -> "This lecture is private or no longer available."
            101, 150 -> "The channel does not allow playing this video inside other apps. Tap Open in YouTube below."
            153 -> "YouTube refused embedded playback for this video. Tap Open in YouTube below."
            else -> "The lecture could not be played here (error $code). You can still open it in YouTube."
        }
        onError(code, msg)
    }
}

private fun buildYouTubeEmbedHtml(): String = """
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body, #player-wrap, #yt-player { width: 100%; height: 100%; background: #050806; overflow: hidden; }
  </style>
</head>
<body>
  <div id="player-wrap"><div id="yt-player"></div></div>
  <script>
    var player = null;
    var pollTimer = null;
    var lastTime = -1;
    function notifyState(st) {
      var t = (player && typeof player.getCurrentTime === 'function') ? player.getCurrentTime() : 0;
      lastTime = t;
      try {
        var d = player && player.getVideoData ? player.getVideoData() : null;
        if (d && d.title) window.DarsVoicePlayerBridge.onVideoTitle(String(d.title));
      } catch (e) {}
      window.DarsVoicePlayerBridge.onPlayerState(st, t);
    }
    window.dvPlayer = {
      load: function(vid, autoPlay) {
        if (!player) return;
        if (autoPlay) player.loadVideoById({ videoId: vid });
        else player.cueVideoById({ videoId: vid });
      },
      play: function() { if (player) player.playVideo(); },
      pause: function() { if (player) player.pauseVideo(); },
      setVolume: function(pct) {
        if (!player) return;
        var clamped = Math.max(0, Math.min(100, Math.round(Number(pct) || 0)));
        if (clamped <= 0) {
          if (typeof player.setVolume === 'function') player.setVolume(0);
          if (typeof player.mute === 'function') player.mute();
        } else {
          if (typeof player.unMute === 'function') player.unMute();
          if (typeof player.setVolume === 'function') player.setVolume(clamped);
        }
      },
      getState: function() {
        if (!player) return { volume: 0, muted: false };
        return {
          volume: typeof player.getVolume === 'function' ? player.getVolume() : 0,
          muted: typeof player.isMuted === 'function' ? Boolean(player.isMuted()) : false
        };
      }
    };
    window.onYouTubeIframeAPIReady = function() {
      player = new YT.Player('yt-player', {
        width: '100%',
        height: '100%',
        playerVars: {
          enablejsapi: 1,
          playsinline: 1,
          rel: 0,
          modestbranding: 1,
          controls: 1,
          origin: 'https://darsvoice.pages.dev'
        },
        events: {
          onReady: function() {
            window.DarsVoicePlayerBridge.onPlayerReady();
            if (!pollTimer) {
              pollTimer = setInterval(function() {
                if (!player || typeof player.getPlayerState !== 'function') return;
                var st = player.getPlayerState();
                var t = player.getCurrentTime ? player.getCurrentTime() : 0;
                if (st === 1 || Math.abs(t - lastTime) > 2.5) {
                  lastTime = t;
                  window.DarsVoicePlayerBridge.onPlayerState(st, t);
                }
              }, 800);
            }
          },
          onStateChange: function(ev) { notifyState(ev.data); },
          onError: function(ev) { window.DarsVoicePlayerBridge.onPlayerError(ev.data); }
        }
      });
    };
  </script>
  <script src="https://www.youtube.com/iframe_api"></script>
</body>
</html>
""".trimIndent()

@SuppressLint("SetJavaScriptEnabled")
@Composable
fun EmbeddedYouTubePlayer(
    controller: YouTubePlayerController,
    videoId: String,
    onPlayerReady: () -> Unit,
    onPlayerState: (state: Int, currentTime: Double) -> Unit,
    onVideoTitle: (title: String) -> Unit,
    onPlayerError: (code: Int, message: String) -> Unit,
    modifier: Modifier = Modifier,
) {
    val html = remember { buildYouTubeEmbedHtml() }

    DisposableEffect(controller) {
        onDispose { controller.detach() }
    }

    Box(
        modifier = modifier
            .aspectRatio(16f / 9f)
            .clip(RoundedCornerShape(16.dp))
            .background(DvColors.Obsidian),
    ) {
        AndroidView(
            modifier = Modifier.fillMaxSize(),
            factory = { ctx ->
                WebView(ctx).apply {
                    layoutParams = ViewGroup.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.MATCH_PARENT
                    )
                    setBackgroundColor(android.graphics.Color.parseColor("#050806"))
                    settings.javaScriptEnabled = true
                    settings.domStorageEnabled = true
                    settings.mediaPlaybackRequiresUserGesture = false
                    settings.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
                    webChromeClient = WebChromeClient()
                    webViewClient = object : WebViewClient() {
                        override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                            val host = request?.url?.host?.lowercase().orEmpty()
                            val allowed = host.endsWith("youtube.com") ||
                                host.endsWith("youtube-nocookie.com") ||
                                host.endsWith("ytimg.com") ||
                                host.endsWith("googlevideo.com") ||
                                host.endsWith("google.com") ||
                                host == "darsvoice.pages.dev"
                            return !allowed
                        }
                    }
                    addJavascriptInterface(
                        DarsVoicePlayerBridge(
                            controller = controller,
                            onReady = onPlayerReady,
                            onState = onPlayerState,
                            onTitle = onVideoTitle,
                            onError = onPlayerError,
                        ),
                        "DarsVoicePlayerBridge"
                    )
                    controller.attach(this)
                    controller.loadVideo(videoId, autoPlay = true)
                    // Use darsvoice.pages.dev base URL so YouTube receives valid origin + Referer (avoids Error 153).
                    loadDataWithBaseURL("https://darsvoice.pages.dev", html, "text/html", "UTF-8", null)
                }
            },
            update = {
                // New video IDs are routed cleanly through controller.loadVideo from Activity state.
            },
        )
    }
}
