import { describeYouTubeError, isValidYouTubeVideoId, parseYouTubeInput } from './youtube-url.js';

const channel = new BroadcastChannel('darsvoice-player');
const statusEl = document.getElementById('player-status');
const titleEl = document.getElementById('video-title');
const urlForm = document.getElementById('player-url-form');
const urlInput = document.getElementById('player-url-input');
const fallbackBar = document.getElementById('player-fallback-bar');
const fallbackText = document.getElementById('player-fallback-text');
const openYtLink = document.getElementById('player-open-yt');
const autoplayPrompt = document.getElementById('player-autoplay-prompt');
const manualPlayBtn = document.getElementById('player-manual-play-btn');

const params = new URLSearchParams(window.location.search);
const rawParamV = params.get('v') || '';
const wantAutoplay = params.get('autoplay') === '1';
let pendingVideoId = isValidYouTubeVideoId(rawParamV) ? rawParamV : '';
let player = null;
let playerReady = false;
let lastErrorCode = null;
let autoplayCheckTimer = null;

const STATE_NAMES = {
  [-1]: 'UNSTARTED',
  0: 'ENDED',
  1: 'PLAYING',
  2: 'PAUSED',
  3: 'BUFFERING',
  5: 'CUED',
};

function post(type, payload = {}) {
  channel.postMessage({ type, ts: Date.now(), ...payload });
}

function setStatus(text) {
  if (statusEl) statusEl.textContent = text;
}

function showFallback(errInfo) {
  if (!fallbackBar) return;
  fallbackText.textContent = `${errInfo.title}: ${errInfo.message}`;
  if (openYtLink && pendingVideoId) {
    openYtLink.href = `https://www.youtube.com/watch?v=${pendingVideoId}`;
    openYtLink.hidden = false;
  }
  fallbackBar.hidden = false;
}

function hideFallback() {
  if (fallbackBar) fallbackBar.hidden = true;
}

function loadVideo(videoId, autoplay = false) {
  if (!isValidYouTubeVideoId(videoId)) {
    setStatus('Invalid YouTube video ID rejected.');
    return;
  }
  hideFallback();
  if (autoplayPrompt) autoplayPrompt.hidden = true;
  lastErrorCode = null;
  pendingVideoId = videoId;
  if (urlInput) urlInput.value = `https://www.youtube.com/watch?v=${videoId}`;

  const nextUrl = new URL(window.location.href);
  nextUrl.searchParams.set('v', videoId);
  window.history.replaceState({}, '', nextUrl.toString());

  if (player && playerReady) {
    try {
      player.unMute();
      player.setVolume(100);
    } catch {}
    if (autoplay) {
      player.loadVideoById(videoId);
    } else {
      player.cueVideoById(videoId);
    }
    post('PLAYER_VIDEO_LOADED', { videoId });
    setStatus('Lecture loaded. Keep YouTube at 100% volume — adjust Original Arabic & Translated Voice inside Dars Room.');
  }
}

window.onYouTubeIframeAPIReady = () => {
  player = new window.YT.Player('yt-player', {
    host: 'https://www.youtube.com',
    width: '100%',
    height: '100%',
    videoId: pendingVideoId || undefined,
    playerVars: {
      rel: 0,
      playsinline: 1,
      enablejsapi: 1,
      autoplay: wantAutoplay ? 1 : 0,
      origin: window.location.origin,
    },
    events: {
      onReady: () => {
        playerReady = true;
        try {
          player.unMute();
          player.setVolume(100);
        } catch {}
        post('PLAYER_READY', { videoId: pendingVideoId, autoplay: wantAutoplay });

        if (pendingVideoId && wantAutoplay) {
          try {
            player.playVideo();
          } catch {}
          clearTimeout(autoplayCheckTimer);
          autoplayCheckTimer = setTimeout(() => {
            const st = player?.getPlayerState ? player.getPlayerState() : -1;
            if (st !== 1 && st !== 3 && autoplayPrompt) {
              autoplayPrompt.hidden = false;
              setStatus('Browser paused autoplay — click "Start Unmuted Lecture Audio" below before capturing this tab in Dars Room.');
            }
          }, 1800);
        } else if (pendingVideoId) {
          setStatus('Official YouTube Player ready. Press Play here, then select this tab inside Dars Room.');
        } else {
          setStatus('Paste a valid YouTube lecture URL here or in Dars Room.');
        }
      },
      onStateChange: (event) => {
        const stateName = STATE_NAMES[event.data] || 'UNKNOWN';
        if (event.data === 1 || event.data === 3) {
          hideFallback();
          if (autoplayPrompt) autoplayPrompt.hidden = true;
          clearTimeout(autoplayCheckTimer);
        }
        let videoTitle = '';
        try {
          videoTitle = player.getVideoData?.()?.title || '';
          if (videoTitle && titleEl) {
            titleEl.textContent = videoTitle;
            document.title = `DarsVoice Player — ${videoTitle}`;
          }
        } catch {}
        post('PLAYER_STATE', {
          state: stateName,
          videoId: pendingVideoId,
          title: videoTitle,
        });
        setStatus(
          event.data === 1
            ? 'Playing unmuted Arabic audio — now switch to Dars Room, click Start Translation, and choose THIS tab.'
            : `YouTube state: ${stateName}`
        );
      },
      onError: (event) => {
        const code = event.data;
        if (lastErrorCode === code) return;
        lastErrorCode = code;
        const info = describeYouTubeError(
          code,
          pendingVideoId ? `https://www.youtube.com/watch?v=${pendingVideoId}` : ''
        );
        setStatus(`${info.title}: ${info.message}`);
        showFallback(info);
        post('PLAYER_ERROR', { code, title: info.title, message: info.message, videoId: pendingVideoId });
      },
    },
  });
};

manualPlayBtn?.addEventListener('click', () => {
  if (player && playerReady) {
    try {
      player.unMute();
      player.setVolume(100);
      player.playVideo();
    } catch {}
  }
});

channel.onmessage = (event) => {
  const msg = event.data;
  if (!msg || typeof msg !== 'object') return;
  if (msg.type === 'PING') {
    post('PONG', {
      ready: playerReady,
      videoId: pendingVideoId,
      state: playerReady && player?.getPlayerState ? STATE_NAMES[player.getPlayerState()] || 'UNKNOWN' : 'LOADING',
    });
  } else if (msg.type === 'LOAD_VIDEO' && isValidYouTubeVideoId(msg.videoId)) {
    loadVideo(msg.videoId, Boolean(msg.autoplay));
  } else if (msg.type === 'PLAY' && playerReady && !lastErrorCode) {
    try {
      player.unMute();
      player.setVolume(100);
      player.playVideo();
    } catch {}
  } else if (msg.type === 'PAUSE' && playerReady) {
    player.pauseVideo();
  }
};

urlForm?.addEventListener('submit', (e) => {
  e.preventDefault();
  const parsed = parseYouTubeInput(urlInput.value, window.location.origin);
  if (!parsed.ok) {
    setStatus(parsed.error);
    return;
  }
  loadVideo(parsed.videoId, true);
});

window.addEventListener('beforeunload', () => {
  clearTimeout(autoplayCheckTimer);
  post('PLAYER_CLOSING', { videoId: pendingVideoId });
});

if (pendingVideoId && urlInput) {
  urlInput.value = `https://www.youtube.com/watch?v=${pendingVideoId}`;
}

const ytScript = document.createElement('script');
ytScript.src = 'https://www.youtube.com/iframe_api';
document.head.appendChild(ytScript);
