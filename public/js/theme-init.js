(function initDarsVoiceTheme() {
  try {
    var saved = localStorage.getItem('darsvoice-theme-v11');
    var meta = document.querySelector('meta[name="color-scheme"]');
    if (!meta) return;
    if (saved === 'light') {
      meta.content = 'light';
    } else if (saved === 'system') {
      meta.content = 'light dark';
    } else {
      // Default to DarsVoice Obsidian Studio Dark theme
      meta.content = 'dark';
    }
  } catch (_) {
    // Storage unavailable; default dark meta stays active
  }
})();
