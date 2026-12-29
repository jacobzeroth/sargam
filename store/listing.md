# Google Play Store listing pack

Everything on this page is ready to paste into Play Console. Replace anything in
`[square brackets]` with your own details. Character limits are enforced by Play
Console; the counts below were measured.

| Field | Limit | Value | Length |
|---|---|---|---|
| App name | 30 | `Sargam — Lyric Film Studio` | 26 |
| Short description | 80 | `Turn any song into a lyric film — 88 palettes, word karaoke.` | 60 |
| Full description | 4000 | below | 2184 |
| Release name | 30 | `1.0.0 (1)` | 9 |
| Release notes | 500 | below | 279 |

Category: **Music & Audio** (alternative: Video Players & Editors)
Tags: `music`, `karaoke`, `lyric video`, `video editor`, `Tamil`, `Hindi`, `Urdu`
App type: Application · Free · No in-app purchases

---

## Full description

```text
Sargam turns any song into a lyric film — word-timed karaoke that lights up each word as it is sung, wrapped in one of 88 colour palettes and rendered as a video right on your phone.

No account. No watermark. Your audio never leaves your device.

KARAOKE THAT FOLLOWS EVERY WORD
• Word-level highlighting in the player and in the exported video
• Automatic lyric lookup from your file's tags and LRCLIB
• On-device Whisper transcription when a song has no lyrics at all (the speech model downloads once)
• Timed lyrics from LRC and SRT files, or paste plain-text lyrics

BUILT FOR INDIC, LATIN AND RIGHT-TO-LEFT SONGS
• 18 detected languages including Tamil, English, Hindi, Urdu, Punjabi (Gurmukhi & Shahmukhi), Marathi, Bengali, Telugu, Kannada, Malayalam, Gujarati, Sindhi, Pashto, Arabic, Nepali, Sinhala and Odia
• Romanisation and English translation of the active line
• Right-to-left script support for Urdu, Shahmukhi, Sindhi, Pashto and Arabic

A STUDIO IN YOUR POCKET
• 88 contrast-checked palettes across 11 moods
• A camera move for every song, built from its tempo, energy and sections
• Export in 16:9, 9:16 or 1:1, 720p or 1080p, 30 or 60 fps, full song or a 15-second teaser
• Five original demo songs to try instantly — Neon Monsoon (English), Nilavu Pesum (Tamil), Barish Ke Rang (Hindi), Chaand Ki Guftagu (Urdu) and Sohni Dharti (Punjabi)

DISCOVER AND PLAY
• Search songs and playlists, stream them, and turn what you play into a lyric film
• Liked Songs, Recently Played and your own playlists
• Your collection and playlists stay on your device

PRIVATE BY DESIGN
• Audio is analysed and rendered on your device, not on a server
• Nothing to sign up for
• A song is only streamed when you tap Play

PLEASE NOTE
• Search, streaming and online lyrics need an internet connection and rely on YouTube Music, which is not affiliated with Sargam and may change or throttle its service — if a search or play fails, try again in a moment
• Whisper transcription downloads a speech model the first time you use it
• Video export runs in real time on your phone, so a full song takes about as long as the song itself; a recent device is recommended for 1080p and 60 fps
```

---

## Release notes (1.0.0 — versionCode 1)

```text
First release of Sargam on Android.
• Word-timed karaoke and lyric film export
• 88 palettes, 18 languages, right-to-left support
• Search and stream songs, playlists and Liked Songs
• On-device Whisper transcription when lyrics are missing
• Five original demos to try instantly
```

---

## Store assets in this folder

| Play Console slot | File | Requirement |
|---|---|---|
| App icon | `play-icon-512.png` | 512×512 PNG, 32-bit, ≤1 MB |
| Feature graphic | `feature-graphic-1024x500.jpg` | 1024×500 JPEG/PNG, no transparency |
| Phone screenshots | `screenshots/01-player.jpg` … `05-export-studio.jpg` | 1080×1920, 16:9–9:16, 2–8 images |
| Tablet screenshots | optional | not provided |

Screenshot order for the listing:

1. `01-player.jpg` — Now Playing with lyric film and word highlight
2. `02-tamil-karaoke.jpg` — Tamil demo *Nilavu Pesum* with translation
3. `03-search.jpg` — Discover search with live YouTube Music results
4. `04-palettes.jpg` — Palette studio (88 shades)
5. `05-export-studio.jpg` — Export studio

Screenshots were captured from the live app at <https://sargam-lyric-film.vercel.app/>
in a 360×640 CSS-pixel mobile viewport at DPR 3 (1080×1920).

---

## App content forms — suggested answers

These match the shipped build. **If you enable AdSense before submitting, change
the ads answers and re-do Data safety** (see the note at the end).

### Privacy policy

`https://sargam-lyric-film.vercel.app/privacy`

### Ads

- Does your app contain ads? **No** (the shipped build has no AdSense IDs configured; `ads.config.json` is empty).

### App access

- All functionality available without special access? **Yes** — no login. (YouTube Music search/streaming needs internet but no account.)

### Content rating (IARC questionnaire)

- Category: **Music & Audio** / utility
- Violence, sexuality, nudity, profanity, drugs, alcohol, tobacco, gambling: **No** to all
- Horror/fear, crude humour: **No**
- User-generated content shared with others: **No** (users can import their own audio and lyrics, but nothing is published or shared by the app)
- Social features / user interaction / location sharing: **No**
- Digital purchases: **No**
- Ads: **No**
- Expected result: Everyone / PEGI 3 / IARC 3+

### Target audience

- Age group: **13+** (Teen). Do **not** opt in to the Families programme — the app can search and stream music from YouTube Music, which is not curated for children.

### Data safety

With ads off (the shipped state):

- Does the app collect or share required user data types? **No** — nothing is stored on Sargam's servers and audio/rendering stays on-device.
- If Play Console asks you to itemise the search request, the only off-device data is the **search query** and **song title/artist** sent to fetch results and lyrics. Mark it as **App activity → In-app search history**, **not shared**, **processed ephemerally** (not stored), and **encrypted in transit**. The privacy policy covers this.
- Data types not collected: location, personal info, financial info, contacts, health, messages, photos/videos, audio files, files, calendar, device IDs, crash logs, diagnostics.
- Security practices: data is encrypted in transit (HTTPS).

### Advertising ID

- Does the app use advertising ID? **No** (while AdSense is off).

### Government apps / financial features / health

- All **No**.

### App category & contact details

- Category: **Music & Audio**
- Email: `[your support email]`
- Website (optional): `https://sargam-lyric-film.vercel.app/`
- Privacy policy: `https://sargam-lyric-film.vercel.app/privacy`

---

## If you turn on AdSense before submitting

Update these three things, or the listing will misdeclare:

1. **App content → Ads:** Yes, contains ads.
2. **Data safety:** Google AdSense collects device identifiers / advertising ID and app interaction data for advertising; declare "Device or other IDs" and "App activity" as collected/shared and update the Data safety section accordingly (Play Console's AdSense guidance covers the exact types).
3. **Advertising ID:** Yes, uses advertising ID (AdSense).
