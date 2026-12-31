# DarsVoice v2.6.0 — Translation Quality, Guest Accounts & Learning Experience

Free Forever (`$0`) real-time voice translation for classical Arabic Islamic lectures (Al-Masjid al-Haram & Al-Masjid an-Nabawi), now expanded with bidirectional Bangla ↔ English translation, first-party guest accounts & security hardening, and a complete web Learning Experience.

## What's New (v2.4 → v2.6)

### v2.4 — Multilingual Bangla ↔ English Quality Hardening
- Bidirectional `bn ↔ en` plus classical `ar` source handling (legacy clients omitting `sourceLanguage` default cleanly to `'ar'`).
- Bengali-aware Islamic Knowledge Base retrieval (`214` entries) and adaptive two-pass translation with morphological matching.
- Hardened malformed Gemini JSON recovery, bounded transient retries (`429`/`503`), Bangla TTS inflection pronunciation fixes, hyphenated stutter detection, and cross-chunk duplicate sentence suppression.

### v2.5 — Accounts, Guest Mode, Quotas & Same-Origin Security
- First-party **same-origin API proxy** via Cloudflare Pages Functions + Worker Service Binding (`API_WORKER -> darsvoice-api`), keeping `dv_session` host-only, `HttpOnly; Secure; SameSite=Lax` with zero auth tokens in `localStorage`.
- Immediate **Guest Mode** with saved work sessions (up to `50`), CSRF protection, strict ownership isolation (`404` on cross-user access), and atomic conditional D1 quota enforcement (`00:00 UTC` reset):
  - Global shared free-tier safety caps: `40` sessions/day, `180` min/day.
  - Guest tier: `8` sessions/day, `30` min/day, `80` chunks/day, `1` concurrent, `25` saved transcripts (`30-day` expiry), `100` bookmarks.
  - Google tier (when configured): `25` sessions/day, `120` min/day, `240` chunks/day, `2` concurrent, `200` saved transcripts (no expiry), `500` bookmarks, `14-day` cookie.
- Privacy-safe diagnostics stripping keys, cookies, tokens, and audio payloads.

### v2.6 — Learning Experience (Web Studio)
- **Transcript History (`/dars-room?tab=history`, `/api/transcripts*`):** Save text-only transcripts (zero raw audio stored) with separated Original Source vs Translated Text, search, source/target language filters, sorting, pagination, single deletion, and confirmed Delete All History (`DELETE_ALL_HISTORY`).
- **Bookmarks (`/dars-room?tab=bookmarks`, `/api/bookmarks*`):** Bookmark full transcripts, individual segments, verified timestamps, or selected passages; search, edit title, delete, jump straight back to the highlighted segment, and automatic cascade cleanup (zero orphaned bookmarks).
- **Honest UTF-8 SRT Export (`/api/transcripts/:id/srt`):** Sequential `1..N` cues, exact `HH:MM:SS,mmm --> HH:MM:SS,mmm`, non-overlapping timestamps, Bengali combining-mark-safe wrapping, and sanitized filenames. Mode B (Studio Male TTS) measures real cumulative 16 kHz PCM chunk bounds (`timing_verified = 1`); untimed Mode A streams return `422 TIMING_DATA_UNAVAILABLE` rather than fabricating timestamps.
- **Tutorial Videos (`/tutorials`):** Extensible beginner-to-advanced library of 8 tutorials across 5 categories with search, level filters, written step-by-step walkthroughs, and Studio deep-links.
- **Help Centre (`/help`):** Self-hosted searchable documentation across 10 categories accurately matched to real product behavior.
- **Updated Privacy Policy (`/privacy`):** Clearly distinguishes D1/SQLite stored text history from transient Google Gemini Free-Tier API processing (never claiming zero third-party retention).

## Honest Release Disclosures
- **Google Sign-In status:** Temporarily unavailable in production (guest-only mode active; backend safely returns `503 GOOGLE_AUTH_NOT_CONFIGURED` and the UI hides the sign-in button until dedicated production Google OAuth credentials are provisioned). Full Guest Mode works immediately.
- **Tutorial videos:** All 8 tutorial entries are honestly marked **Official Video Pending Publication** (`youtubeVideoId: null`) with complete written walkthroughs until official recordings are published.
- **Native clients:** Android (`com.darsvoice.companion`) and Windows 11 Tauri desktop installers remain compatible with the backend for live audio translation; native History/Bookmarks/SRT UI screens are web-only in v2.6.
- **Android hardware:** Physical Samsung Galaxy A24 verification remains pending manual testing (desktop Chrome/Edge and mobile-UA `390×844` verified live).
- **Male narrators only:** Verified male voices only across every client and mode.
