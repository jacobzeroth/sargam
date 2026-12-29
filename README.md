# Sargam — Lyric Film Studio

A self-contained lyric-video studio that runs entirely in the browser. Use it online at **<https://sargam-lyric-film.vercel.app/>** (installable as a PWA, and packaged for Android / Google Play — see "Android app & Google Play" below), or open `index.html` (or the single-file `sargam.html` one level up) — no install. Everything (fonts, audio synthesis, analysis, rendering) is inlined into one HTML file. Your audio is never uploaded: the only network calls are the optional LRCLIB lyrics lookup, the shared YouTube Music backend for search/lyrics/streaming (connected by default), a one-time lazy download of the Whisper speech model for on-device transcription, and Google ads when enabled (see below).

## Auto lyrics finder + word-level karaoke

Sargam can **automatically find synced lyrics** from LRCLIB when a song arrives without any, and then **light up every word as it is sung** — both in the player UI and in the rendered video.

- **How it works**: on import, Sargam first reads any lyrics embedded in the file's metadata (ID3 USLT/SYLT, MP4 `©lyr`, FLAC VORBIS_COMMENT). If none are found and `autoFindLyrics` is on (default), it searches LRCLIB (`https://lrclib.net/api/search`) using the track title/artist. The best match (by title/artist/duration score) is fetched, and if found, the lyrics replace the empty state with word-level timing data. The shared YouTube Music backend (connected by default — see "YouTube Music backend" below) is tried next, before on-device transcription.
- **Accuracy**: the word timings come from LRCLIB's `syncedLyrics` field, parsed with enhanced `<mm:ss.xx>` tag support. When Enhanced-LRC `<mm:ss.xx>` tags are present in user-edited lyrics, those are kept exact (`wordsExact = true`); otherwise word slots are estimated from syllable weight + punctuation pauses inside each line's window.
- **Download filenames**: tag-less downloads like `YTSave.to_Shorts_Media_<id>_Aeroplane-PaalDabba-ThinkIndie_008_vbr.mp3` are cleaned to title `Aeroplane` / artist `Paal Dabba` before lookup (ID3 tags still win when present), so LRCLIB actually finds the song instead of searching the junk filename.
- **Clips/excerpts**: a duration mismatch is a heavy score penalty, not a rejection — an exact title+artist match for a Shorts clip of a full song still applies (closer-duration candidates win when present), and lyric lines starting past the clip's actual end are dropped rather than piled onto the last half-second.
- **UI**: lines that carry word timings render each word as `<span class="lw">` inside `<span class="lyric-original has-words">`. The active word gets `.is-current` (shimmer gradient + white band sweep), recently sung words get `.is-sung` (highlight colour), and future words stay dimmed (`rgba(ink, 0.4)`). Lines without word timings keep the smooth left-to-right wipe fallback (`--p` property).
- **Control**: a top-right **Find lyrics** button (and a **Find lyrics** button in the empty state) triggers a manual search. There's also an **Auto-find on import** checkbox — when on, new imports without lyrics are looked up silently. When off, the button is the only way to search.
- **No regressions**: the feature never overwrites existing lyrics silently. If a track already has lines, the auto lookup steps aside. The feature works for all 5 demo languages including Urdu (RTL) and Punjabi (Gurmukhi).
- **Network note**: LRCLIB lookups are optional. When offline or when LRCLIB is unreachable, everything stays on-device — embedded metadata, auto-timed beat-grid lines, or manually pasted .lrc/SRT files. The app degrades gracefully; no video export is blocked. And when both embedded tags and LRCLIB miss, Sargam can still write the lyrics itself by transcribing the audio on-device (next section).

```powershell
# Quick test of the finder (requires fetch)
node -e "const LF = require('./src/lyrics-finder'); console.log('LRCLIB_BASE:', LF.LRCLIB_BASE); console.log('hasUsableTitle:', LF.hasUsableTitle({title: 'Test', artist: 'Test'}));"
```

## Discover: search, playlists, Liked Songs (Spotify-style)

The Library sidebar has three views — **Tracks**, **Search**, **Playlists**:

- **Search** (connected to the shared YouTube Music backend by default): search songs or playlists, play a song instantly (streamed through the backend's `/audio` proxy so analysis + the lyric film work on it), like it, or add it to a playlist. Opening a playlist result loads its tracks with Play-all / per-track play.
- **Playlists**: create/delete your own playlists (persisted in `localStorage`), add the currently playing song or search results, remove items, and play in order via a play queue (Next/Prev/shuffle/repeat follow the queue). **Liked Songs** (♥ on any track card or search row) and **Recently Played** are built-in special playlists.
- Streamed tracks start playing immediately while tempo/key/mood analysis and the lyrics lookup run in the background.

Backend extras for this: `GET /search?q=&type=songs|playlists&limit=`, `GET /playlist?id=`, `GET /audio?videoId=` (Range-aware proxy resolving a fresh direct URL via yt-dlp, cached ~25 min; needs `yt-dlp` from `backend/requirements.txt`).

## On-device transcription (when a file has no lyrics)

If a song arrives **without embedded lyrics, without an .lrc/.srt file, and LRCLIB finds nothing**, Sargam listens to the audio itself and writes the lyrics — with a timestamp for every word.

### Tech stack

- **Speech-to-text**: OpenAI **Whisper** (multilingual) via **Transformers.js** (`@huggingface/transformers@3.7.6`), loaded lazily from the pinned jsDelivr CDN **only on first transcription** — nothing downloads at app start.
- **Runtime**: ONNX Runtime Web. **WebGPU** is used automatically when available (fp32 encoder + q4 decoder, or fp16 + q4f16 when `shader-f16` exists); otherwise **WebAssembly** with the compact q8 build. If WebGPU fails, it retries once on WASM.
- **Models**: `Xenova/whisper-base` (default — better for Tamil/Hindi/Urdu) or `Xenova/whisper-tiny` (fast draft). First use downloads the model once (~77 MB base q8 / ~41 MB tiny q8, plus ~20 MB WASM runtime on the CPU path); the browser caches it afterwards. **Audio never leaves the device** — no API keys, no server.
- **Audio path**: file → decode → 16 kHz mono → 30 s windows stepped by 20 s (5 s overlap each side; each word is kept by the one window whose "core" contains its start, so overlap words are never doubled or lost) → Whisper word timestamps (`return_timestamps: "word"`, always with an explicit `language` + `task: "transcribe"`) → **Enhanced LRC** `<mm:ss.xx>` word tags.

### How it fits together

1. On import, embedded metadata lyrics win first, then the LRCLIB auto-find.
2. If both miss and **Auto-transcribe** is on (default), transcription starts automatically with a progress note in the Lyrics panel. The **Transcribe** button (panel + empty state) does the same on demand — and becomes **Cancel** while running.
3. The result is applied through the same lyric pipeline as found lyrics, so transcribed tracks get **exact word timings** (`wordsExact`), shown as `Transcribed on-device · whisper-base · Tamil` in the status note. Existing lyrics are never overwritten silently (manual re-transcribe asks first; a cancelled run applies nothing).

### Accuracy safeguards — "no silent mistakes"

- **Language: manual asks, auto never stalls.** Resolution order: your **Transcribe language** pick → track language override → a metadata guess from title/artist (only when confident; an "English" guess needs strong lexical evidence, since romanised Tamil/Hindi titles look Latin to a script classifier) → detected lyric language → your saved default. Pressing **Transcribe** manually still asks you to pick when nothing is confident. But an *auto* import never waits on that pick: it proceeds with the detector's best guess, labelled in the source note, and you can re-transcribe in another language any time if it sounds wrong. **Odia is not supported by Whisper** (reported, not faked); **Shahmukhi Punjabi is transcribed with the Urdu model** and labelled as such.
- **Word mapping is guarded**: stored `line.words` must map 1:1 onto `line.text` (`wordsMatchLine`) before either the player or the film renderer highlights word-by-word — exactly like Enhanced-LRC files. `[BLANK_AUDIO]`/music markers and punctuation-only artefacts are dropped; multi-token chunks are split proportionally; overlapping word ends are clamped to the next word's start.
- **Typed failures, no fake success**: cancelled · model-download offline · browser unsupported · undecodable audio · silent file · no singing heard. Each shows a specific message and leaves your existing lyrics/editor untouched.
- Transcription is chunked with progress + cancellation between chunks, and it never touches the live playback graph.

## YouTube Music backend (shared by default, local optional)

Sargam asks **YouTube Music** for lyrics (including timed/synced lines), search and streaming playback through a small backend with the same HTTP contract in two implementations:

- **Edge (shipped default, deployed)**: `backend/edge/handler.js` — framework-free JS against the Innertube JSON API, running on Cloudflare Workers (`backend/worker/`) at **https://sargam-ytmusic-backend.bookforge-sync.workers.dev**. The app connects to it on first run with **nothing to configure** — every online user gets Search/lyrics/playback out of the box. The same file also runs as a Supabase Edge Function via the wrapper in `supabase/functions/sargam/`.
- **Python (local / self-host)**: `backend/server.py` (stdlib + `ytmusicapi` + `yt-dlp`) for running your own instance. Two ways to use it: paste its URL into the backend field, or open the app with `?backend=<url>` in the link (connects + persists). The Python original resolves audio via yt-dlp; the edge version uses Innertube player clients that return direct audio URLs.

With a backend reachable the lyrics chain becomes embedded → LRCLIB → **YouTube Music backend** → Whisper; clear the backend field to disable it entirely. Only title/artist/duration are sent for lyrics — never audio; `/audio` streams song audio back only when you press Play on a search result. Endpoints: `GET /health`, `GET /lyrics?title=&artist=&album=&duration=` → `{status, sync, lyrics, title, artist, videoId, duration, score}`, `GET /search`, `GET /playlist`, `GET /audio?videoId=` (Range-aware). Scoring mirrors the LRCLIB finder (exact title+artist wins; duration is a heavy penalty, not a reject, so Shorts clips of full songs still match; past-the-end lines are trimmed on apply).

Run the Python one locally if you prefer it:

```powershell
cd sargam
python -m pip install -r backend/requirements.txt
python backend/server.py            # http://127.0.0.1:8787  (SARGAM_YTM_PORT to change)
```

Then paste `http://127.0.0.1:8787` into **Lyrics panel → YouTube Music lyrics backend** (or open `?backend=http://127.0.0.1:8787`).

Edge notes: YouTube intermittently throttles datacenter egress IPs (403/404 windows, worst on `/search`), so the edge handler retries across clients, falls back to scraping the `/search` page's embedded JSON when the search API refuses, and caches search/lyrics/audio answers per isolate. If a Play press lands in a throttle window it can fail once — pressing Play again usually succeeds. YouTube Music has no official public API, so this may break when YouTube changes its endpoints. Verify the Python backend anytime with `python backend/smoke_test.py --live`.

## Use online

- **Standalone site (Vercel, recommended)**: **<https://sargam-lyric-film.vercel.app/>** — the public site for everyone. Deployed from this repo with `vercel.json` (`buildCommand: node build.mjs --vercel`, `outputDirectory: public`, `installCommand` overridden so Vercel skips the Python `requirements.txt`). Only the built site is served: `index.html`, `privacy.html`, `manifest.webmanifest`, `sw.js`, `icons/`, `.well-known/assetlinks.json`, `robots.txt`, `sitemap.xml`, `og.jpg`, and `ads.txt` when configured — no source files. To deploy or update: `npx vercel deploy --prod --yes --project sargam-lyric-film` from the repo root (needs a logged-in Vercel CLI; the project is already linked). Production deploys alias to the URL above.
- **App (static mirror, GitHub Pages)**: <https://jacobzeroth.github.io/sargam/> (served from `main` root). After changing the app: `node build.mjs`, commit the rebuilt `index.html` plus the mirrored static files (`manifest.webmanifest`, `sw.js`, `icons/`, `.well-known/`, `privacy.html`, …), push — Pages redeploys automatically. The manifest and service worker use scope-relative URLs, so installing as a PWA also works from the `/sargam/` sub-path (`.nojekyll` keeps dot-folders like `.well-known/` publishable).
- **Backend (already deployed)**: the shared edge backend runs at <https://sargam-ytmusic-backend.bookforge-sync.workers.dev> and is the app's built-in default, so online users need no setup at all. Redeploy/update it anytime with `cd backend/worker && wrangler deploy` (needs a logged-in Cloudflare account; free plan is enough). The identical handler also deploys to Supabase Edge Functions (`supabase functions deploy sargam`) if you prefer that host — Supabase is **not** required for the site or the backend as shipped.
- **Backend (Python alternative)**: deploy `backend/` to any Python host (it binds `0.0.0.0:$PORT` automatically when `PORT` is set):
  - **Render (Blueprint)**: New + → Blueprint → pick this repo → Apply (uses `render.yaml`, free plan; it sleeps when idle, so the first call after a pause can take ~30–60 s to wake).
  - **Railway / Fly / VPS**: root directory `backend/` (includes a `Dockerfile`), start command `python server.py`.
  Then either paste its URL into the app's backend field or share `https://jacobzeroth.github.io/sargam/?backend=<your-backend-url>` — whoever opens that link is connected with zero setup (persisted in their browser; overridable/clearable in the Lyrics panel).
  Note: a public backend URL lets anyone who knows it fetch lyrics/search/audio streams (no keys — low risk), so keep the URL unlisted, or put the host behind its own auth if you share it widely.

## Android app & Google Play

Sargam is also packaged as a **Trusted Web Activity** for Android: the same live site, full-screen, with a launcher icon and splash screen, installable from Google Play as `app.sargam.lyricfilm`.

**Status:** PWA layer is live, and a signed App Bundle + APK are built and verified. **The app has not been uploaded or submitted to Google Play** — that requires your Play Console developer account (see the steps below).

| Item | Where |
|---|---|
| Upload this to Play | `store/release/sargam-1.0.0.aab` (signed, 2.0 MB) |
| Sideload on a test phone | `store/release/sargam-1.0.0.apk` (signed, 1.9 MB) |
| Store listing pack (copy, assets, form answers) | `store/listing.md` |
| Store images | `store/play-icon-512.png`, `store/feature-graphic-1024x500.jpg`, `store/screenshots/01…05-*.jpg` (1080×1920) |
| TWA project + build/version-bump guide | `android/README.md`, `android/twa/` |
| Upload keystore **(local only, git-ignored — back it up)** | `android/keystore/sargam-upload.keystore` + `keystore-password.txt`, alias `sargam` |

App facts: package `app.sargam.lyricfilm`, version `1.0.0` (versionCode `1`), minSdk 24, targetSdk/compileSdk 36, host `sargam-lyric-film.vercel.app`, launcher name `Sargam`. Built with Bubblewrap 1.28.1 (Gradle 8.11.1, AGP 8.9.1, androidx.browser TWA). The upload certificate SHA-256 is `37:5E:99:69:5F:16:D6:CE:F4:6C:23:D0:E2:35:9D:42:8A:BF:BB:F2:5F:08:71:24:9B:BA:13:84:8A:F8:F0:F3`.

### PWA layer (already live)

- `manifest.webmanifest` — standalone display, `#0B0907` theme/background, 11 icons (incl. maskable) in `icons/`
- `sw.js` — caches only the app shell and static assets (network-first navigation, cache-first icons/manifest/privacy); never caches API calls, audio streams, Whisper model files or ads
- `src/app/11-pwa.js` — registers the service worker on HTTPS top-level pages only, silently skipped elsewhere (e.g. `file://`)
- `/.well-known/assetlinks.json` — Digital Asset Links tying `app.sargam.lyricfilm` to the signing certificate. Currently lists the **upload key** fingerprint; after the first Play upload, add the **Play App Signing key** fingerprint (Console → Test and release → Setup → App integrity → App signing key certificate) to `sha256_cert_fingerprints`, run `node build.mjs`, redeploy Vercel. Without that step Android 12+ cannot verify the TWA and opens a Custom Tab with the URL bar.

### Publish to Google Play — steps only you can do

1. **Developer account:** create/verify one at <https://play.google.com/console> (one-time US$25). New personal accounts must verify identity, and apps need a closed test before production.
2. **Create the app:** name `Sargam — Lyric Film Studio`, default language, **Application**, **Free**, not a game, accept the developer programme policies.
3. **Upload the bundle:** Test and release → Testing → Internal testing (or Closed testing) → Create new release → upload `store/release/sargam-1.0.0.aab`. Keep Play App Signing enabled (default). Add the release notes from `store/listing.md`.
4. **Add testers and roll out the test track** (yourself + at least 12 testers for a new personal account).
5. **Fix TWA verification:** copy the app signing key SHA-256 from App integrity and add it to `src/static/.well-known/assetlinks.json`, rebuild + redeploy as described above. (Or choose "Export and upload a key" in App integrity and upload a copy of `sargam-upload.keystore` to make it the app signing key — then the existing fingerprint already matches.)
6. **Store listing:** paste the title, short and full descriptions from `store/listing.md`; upload the icon, feature graphic and 5 phone screenshots; set the privacy policy URL `https://sargam-lyric-film.vercel.app/privacy`; add your support email.
7. **App content forms:** follow the suggested answers in `store/listing.md` — ads: **No** (until AdSense is configured), app access: no login, content rating questionnaire, target audience 13+, Data safety. If you turn AdSense on before submitting, change the ads and Data safety answers as noted in `store/listing.md`.
8. **Closed test → production:** for new personal developer accounts, run a closed test with **at least 12 testers opted in for 14 continuous days**, then apply for production access. Fill the "how testers used the app" notes with real feedback. Once approved, promote the bundle to Production. First review can take several days.

Build/version-bump commands, Windows/Bubblewrap workarounds, and keystore backup guidance are in **`android/README.md`**. Never commit `android/keystore/`.

## Google Ads (AdSense)

The site has built-in **Google AdSense** support. It is **off until a publisher ID is configured** — with empty values the build emits no AdSense script, no ad boxes and no `ads.txt`, and the studio looks exactly as before.

**Turn ads on**

1. In your AdSense account (adsense.google.com), add the site `sargam-lyric-film.vercel.app` and complete verification/review.
2. Create responsive display ad units (Ads → By ad unit → Display ads → Responsive) and copy each unit's `data-ad-slot` ID. You need a publisher ID (`ca-pub-…`) and optionally up to two slot IDs.
3. Put them in **`ads.config.json`** (tracked in git, rebuild + redeploy), or set the Vercel project env vars and redeploy:

   | `ads.config.json` key | Env var | Where the ad appears |
   |---|---|---|
   | `adsenseClient` | `ADSENSE_CLIENT` | Publisher ID (`ca-pub-…`) — required to enable anything |
   | `slotLibrary` | `ADSENSE_SLOT_LIBRARY` | Bottom of the Library sidebar (`#adSlotLibrary`) |
   | `slotStudio` | `ADSENSE_SLOT_STUDIO` | Bottom of the Studio inspector (`#adSlotStudio`) |

   ```powershell
   # option A — edit ads.config.json, then:
   node build.mjs
   npx vercel deploy --prod --yes --project sargam-lyric-film

   # option B — env vars at build/deploy time (override ads.config.json)
   $env:ADSENSE_CLIENT='ca-pub-1234567890123456'; $env:ADSENSE_SLOT_LIBRARY='1111111111'; $env:ADSENSE_SLOT_STUDIO='2222222222'
   node build.mjs
   ```

**How it works**

- `build.mjs` validates the IDs, emits the AdSense loader + `google-adsense-account` meta tag in `<head>`, bakes `window.SARGAM_ADS` into the app, and writes **`public/ads.txt`** (`google.com, pub-…, DIRECT, f08c47fec0942fa0`) when a client ID is configured. Delete/clear the config and rebuild to remove `ads.txt` and all ads.
- `src/app/10-ads.js` fills the `<ins class="adsbygoogle">` units with the configured client/slot IDs and **only calls `adsbygoogle.push({})` once a slot is actually on screen** (IntersectionObserver). On narrow screens the sidebars are slide-in drawers, so their ads are requested only when the drawer is opened — avoiding zero-width ad errors.
- The loader in `<head>` also enables **AdSense Auto ads** if you switch them on in your AdSense account (Auto ads can place additional units itself; the two manual slots above are the predictable placements).
- **Consent / policy**: configure Google's consent message (Privacy & messaging → GDPR) in AdSense for EEA/UK visitors, and register **`ads.txt`** (it is served at `https://sargam-lyric-film.vercel.app/ads.txt` once enabled). The site ships a privacy policy at `/privacy` (linked from the Help modal) that covers on-device audio, the shared backend, local storage and Google advertising. Ads never overlay the studio and never block playback/export; ad blockers simply leave the reserved slot blank.

## Quick start

1. Open **<https://sargam-lyric-film.vercel.app/>** — or double-click **`index.html`** offline (Chrome or Edge recommended for video export).
2. Pick one of the five built-in demos, or drop in your own audio file (MP3/WAV/OGG/M4A).
3. Choose a palette, edit lyrics/translations, then press **Render Video** (top right) to download the lyric film as a video file.

## What's inside

- **Languages** — Tamil, English, Hindi, Urdu, Shahmukhi Punjabi, Sindhi, Pashto, Arabic, Marathi, Nepali, Bengali, Telugu, Kannada, Malayalam, Gujarati, Sinhala, Odia. Includes script detection, romanization and English translation for the active lyric line.
- **88 palettes** across 11 categories (Warm, Cool, Neon, Pastel, Nature, Royal, Retro, Sunset, Cosmic, Mono, Minimal), all contrast-checked.
- **5 original demo songs** — *Neon Monsoon* (English), *Nilavu Pesum* (Tamil), *Barish Ke Rang* (Hindi), *Chaand Ki Guftagu* (Urdu, RTL), *Sohni Dharti* (Punjabi). Audio is synthesized locally in the browser; nothing is downloaded.
- **Analysis** — tempo, key, sections, energy curve, mood and language are measured from the waveform.
- **Export studio** — 16:9 / 9:16 / 1:1, 720p / 1080p, 30 / 60 fps, full song or 15-second teaser, translation toggle. Rendered live in the browser via `MediaRecorder` from a canvas + Web Audio stream.

## Per-song camera keyframes

Every rendered lyric film gets its own keyframed camera move, generated deterministically from the song (never a shared template):

- **Shot boundaries** come from the song's detected sections (or a tempo-aligned bar grid when a track has no usable section data).
- **One keyframe per cut** stores `zoom`, `x`, `y` and `rot`. Each track id hashes to one of eight move styles — `push-in`, `drift`, `breathe`, `tilt`, `sway`, `orbit`, `pulse`, `crane` — plus its own direction, phase and amplitude. The energy curve at each cut scales the move; tempo shapes the fallback grid.
- **Between keyframes** the camera glides with a quintic smooth ease (zero velocity at each cut).
- **Safety envelope** — keyframe zoom stays within `[1.022, 1.13]`, pan within ±1.6% of the frame and roll within ±0.008 rad. Bass energy adds a small live "breath" on top (+0.6% max).
- **Guaranteed edge coverage** — at render time the scene zoom is lifted to the coupled cover-zoom floor for the current pose and output aspect (`cameraCoverZoom(W, H, x, y, rot)`), so a panned, rolled and zoomed-out scene still fills every pixel of 16:9, 9:16 and 1:1 frames. A flat base-fill strip can never appear.
- **What moves** — two layers follow the same camera move:
  - *Scene layer* (backdrop + cover art): full keyframed zoom, pan and roll.
  - *Typography layer* (title cards + lyrics): the same move with damped parallax (45% zoom, 35% pan/roll), clipped to the title-safe band between the masthead and footer, so lyrics keep a safe margin and never slide under the HUD.
  - Masthead, footer and film grain stay fixed over subtle top/bottom scrims.
- **Plan cache** — the renderer caches its plan by track id, exact duration, output size and an analysis fingerprint (bpm, section starts, energy curve), so re-analysing a song or changing aspect rebuilds the move.

The five demos map to five different styles: Neon Monsoon → tilt, Nilavu Pesum → sway, Barish Ke Rang → breathe, Chaand Ki Guftagu → orbit, Sohni Dharti → drift.

To inspect or reuse the camera plan in code:

```js
const tr  = SargamApp.activeTrack();
const dur = state.duration;
const plan = SargamFilm.buildCameraPlan(tr, dur);        // { style, cuts, keys:[{t, zoom, x, y, rot}] }
const pose = SargamFilm.cameraAt(plan, 12.5);            // interpolated pose at t seconds
const layers = SargamFilm.cameraLayers(pose, 1920, 1080); // { scene:{zoom,x,y,rot}, type:{zoom,x,y,rot} }
```

## Rebuilding

The single-file build inlines every module, stylesheet and font. Requires Node 18+.

```powershell
cd sargam
node build.mjs            # writes ..\sargam.html, .\index.html, .\privacy.html and the static site in .\public\
node tools/check-build.js # syntax-checks the inlined script
```

`build.mjs` is portable: it builds relative to its own folder and writes `sargam.html` next to that folder (override with the `SARGAM_OUT` environment variable). It always regenerates **`public/`** (the Vercel `outputDirectory`): `index.html`, `privacy.html`, `robots.txt`, `sitemap.xml`, `og.jpg`, plus every file under `src/static/` (`manifest.webmanifest`, `sw.js`, `icons/`, `.well-known/assetlinks.json`), and `ads.txt` when AdSense is configured. The same static files are mirrored to the repo root for the GitHub Pages mirror. `public/` and `.vercel/` are git-ignored.

## Tests

```powershell
node tests/camera.test.js          # per-song camera plan + coverage + type-safety contract (19 checks)
node tests/palettes.test.js        # 88 palettes, contrast, distinctness (23 checks)
node tests/audio-analysis.test.js  # tempo/key/sections/mood on synthetic signals
node tests/demo-tracks.test.js     # demo lyrics lengths, scripts, durations
node tests/language.test.js        # script detection, romanization, counts, mixed-language flags (58 checks)
node tests/lyrics-finder.test.js   # LRCLIB search, embedded extraction, pickBest, scoreCandidate (23 checks)
node tests/word-timing.test.js     # word tokenisation, estimated + exact (Enhanced LRC) word timings (26 checks)
node tests/audio-transcribe.test.js # language hints, 30s chunk cores + boundary jitter, Whisper chunk -> Enhanced LRC round-trip (30 checks)
node tests/ytmusic-finder.test.js  # YT Music backend client: URL building, response mapping, mock-fetch flows (8 checks)
node tools/scenario-ytmusic.js     # headless-Chrome: reference song gets synced YT Music lyrics via local backend (6 checks)
node tools/scenario-discover.js    # headless-Chrome: search -> stream/play -> like -> playlist -> queue (9 checks)
node tools/scenario-transcribe.js  # headless-Chrome end-to-end: real Whisper transcription (incl. >30s multi-chunk), cancel, no-stall auto language (16 checks)
node tools/probe-song.js <song>    # diagnostic: import timeline + audio structure for a real song file
```

Browser regression scenarios live in `tools/` and drive a headless Chrome over CDP against a local static server on port 8765 (run `python -m http.server 8765 --bind 127.0.0.1` from the folder above first):

| Scenario | Covers |
|---|---|
| `tools/scenario-camera.js` | per-song camera plans, styles, envelope, coupled cover-zoom + pixel coverage probe, rendered frames (10 checks) |
| `tools/scenario-export.js` | export studio end-to-end (56 checks) |
| `tools/scenario-film.js` | renderer frames for every demo / aspect ratio |
| `tools/scenario-demos.js`, `scenario-boot.js`, `scenario-play.js` | boot, demos, playback |
| `tools/scenario-file.js` | offline `file://` open |
| `tools/audit-static.js` | static reference/ID audit |

## Project layout

```
sargam/
  index.html            # built single-file app (also at ..\sargam.html)
  privacy.html          # built privacy policy (generated from src/privacy.html)
  vercel.json           # Vercel static-site config (build → public/)
  ads.config.json       # Google AdSense IDs (empty = ads off)
  build.mjs             # single-file + static-site build script
  backend/              # YouTube Music backend: edge/handler.js (shipped, Cloudflare Worker + Supabase wrapper), worker/, python server.py (local/self-host)
  supabase/functions/   # Supabase Edge Function wrapper for the shared edge handler
  store/                # Google Play listing pack: listing.md, icon, feature graphic, screenshots, release/sargam-1.0.0.aab + .apk
  android/              # TWA project (Bubblewrap) + android/README.md; android/keystore/ is git-ignored
  src/
    index.template.html
    privacy.html        # privacy policy source
    static/             # PWA files (manifest.webmanifest, sw.js, icons/, .well-known/assetlinks.json), robots.txt, sitemap.xml, og.jpg — copied into public/
    styles*.css         # incl. styles-ads.css (ad slots, hidden until configured)
    palettes.js         # 88 palettes
    language-engine.js  # script detection, romanization, translation helpers
    audio-analysis.js   # tempo, key, sections, energy, mood
    demo-tracks.js      # 5 original demo songs + lyrics
    word-timing.js      # word tokenisation + exact/estimated per-word karaoke timings
    lyrics-finder.js    # embedded-lyrics extraction + LRCLIB lookup
    ytmusic-finder.js   # client for the YouTube Music backend (shared edge default / local python)
    audio-transcribe.js # on-device Whisper transcription (Transformers.js, lazy CDN load)
    demo-synth.js       # in-browser audio synthesis for the demos
    film-renderer.js    # canvas lyric-film renderer + camera keyframes
    app/01-core.js … 08-boot.js
    app/10-ads.js       # optional Google AdSense slots (lazy, only when configured)
    app/11-pwa.js       # service-worker registration (HTTPS top-level pages only)
  assets/fonts/         # woff2 fonts (inlined at build time)
  tests/                # dependency-free Node contract tests
  tools/                # CDP scenarios, audits, reports
```
