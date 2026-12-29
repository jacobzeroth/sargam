# Android build (Trusted Web Activity)

Sargam's Android app is a **Trusted Web Activity (TWA)** that opens
<https://sargam-lyric-film.vercel.app/> full-screen, without browser chrome, using
a Bubblewrap-generated Android project.

| | |
|---|---|
| Package ID | `app.sargam.lyricfilm` |
| Version | `1.0.0` (versionCode `1`) |
| Host | `sargam-lyric-film.vercel.app` |
| minSdk / targetSdk / compileSdk | 24 / 36 / 36 |
| Launcher name | `Sargam` |
| Signed with | upload key `android/keystore/sargam-upload.keystore`, alias `sargam` |
| Upload certificate SHA-256 | `37:5E:99:69:5F:16:D6:CE:F4:6C:23:D0:E2:35:9D:42:8A:BF:BB:F2:5F:08:71:24:9B:BA:13:84:8A:F8:F0:F3` |

Ready-to-upload artifacts are in **`../store/release/`** (with `SHA256SUMS.txt`):

- `sargam-1.0.0.aab` — upload this to Google Play
- `sargam-1.0.0.apk` — signed APK for sideloading on a test phone

> **Back up `keystore/` now.** `sargam-upload.keystore` and its password are
> git-ignored and exist only on this machine. Keep a copy of the keystore and the
> password in a password manager / offline backup. Anyone with both can sign
> updates as you.

## Files

```
android/
  README.md              this file
  gen-twa.mjs            regenerates twa/ from twa-manifest.json (needs @bubblewrap/core)
  keystore/              NOT IN GIT — upload key, password, fingerprint
  twa/
    twa-manifest.json    Bubblewrap manifest (package, host, icons, versions, signing key)
    manifest-checksum.txt
    gradlew / gradlew.bat, gradle/wrapper/
    app/                 generated Android project (Java sources, resources, icons, splash)
```

## Prerequisites

- Node 20+, JDK 17, Android SDK command-line tools
- SDK packages: `platform-tools`, `platforms;android-36`, `build-tools;36.1.0`
  (Bubblewrap 1.28.1 expects build-tools 36.1.0), and accepted SDK licences
- Bubblewrap config at `~/.bubblewrap/config.json`:

```json
{ "jdkPath": "C:/Users/<you>/AppData/Local/Android/jdk17",
  "androidSdkPath": "C:/Users/<you>/AppData/Local/Android/Sdk" }
```

Two Windows quirks that Bubblewrap 1.28.1 trips over:

1. **No spaces in `jdkPath`.** `apksigner` is invoked through `cmd`, so
   `C:\Program Files\...` fails. Point `jdkPath` at a junction instead, e.g.
   `mklink /J %LOCALAPPDATA%\Android\jdk17 "C:\Program Files\Eclipse Adoptium\jdk-17.0.21.10002-hotspot"`.
2. **SDK root needs a `bin` or `tools` folder.** `bubblewrap doctor` and `build`
   validate `androidSdkPath` by looking for one. Make a junction:
   `mklink /J %LOCALAPPDATA%\Android\Sdk\bin %LOCALAPPDATA%\Android\Sdk\cmdline-tools\latest\bin`.

## Build the signed APK + AAB

From `android/twa` (PowerShell):

```powershell
$env:JAVA_HOME    = "$env:LOCALAPPDATA\Android\jdk17"
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
$env:BUBBLEWRAP_KEYSTORE_PASSWORD = (Get-Content '..\keystore\keystore-password.txt' -Raw).Trim()
$env:BUBBLEWRAP_KEY_PASSWORD = $env:BUBBLEWRAP_KEYSTORE_PASSWORD
npx --yes @bubblewrap/cli@1.28.1 build --skipPwaValidation
```

Outputs in `android/twa/`:

- `app-release-bundle.aab` — signed App Bundle (upload this)
- `app-release-signed.apk` — signed APK for device testing

`--skipPwaValidation` only skips Bubblewrap's remote PWA audit (its network check
is slow and can be flaky); the PWA manifest, icons and service worker are live
on the site. If you cloned the repo to a different folder, update
`signingKey.path` in `twa/twa-manifest.json` to your new keystore location
(`node gen-twa.mjs` also falls back to `android/keystore/` automatically).

Because the password comes from environment variables, Bubblewrap does not print
or prompt for it. Do not paste the password into shared logs or CI output.

## Version bump for the next release

1. Edit `twa/twa-manifest.json`: set `"appVersion": "1.0.1"` and
   `"appVersionCode": 2` (Play rejects a reused versionCode).
2. Regenerate the project + checksum (re-fetches icons from the live site):

   ```powershell
   node ..\gen-twa.mjs
   ```

   Alternatively `npx --yes @bubblewrap/cli@1.28.1 update --appVersionName 1.0.1`
   from `twa/` (interactive; bumps versionCode itself).
3. Rebuild as above, copy the new AAB into `../store/release/`, update checksums
   and release notes, then upload.

If the web app changed and you only want to test on a phone, rebuild the APK;
the TWA always loads the live site, so no app update is needed for web-only fixes.

## Signing and Play App Signing

The APK/AAB in `store/release/` are signed with the **upload key**. When you
upload the first AAB, Play Console turns on **Play App Signing**: Google generates
and holds the real *app signing key* and re-signs your bundle with it.

Chrome verifies the TWA against the **app signing key** certificate, so after the
first upload:

1. Open Play Console → your app → **Test and release → Setup → App integrity →
   App signing key certificate** and copy the **SHA-256 certificate fingerprint**.
2. Add it to `src/static/.well-known/assetlinks.json` in
   `sha256_cert_fingerprints` (keep the upload-key fingerprint too, as a
   comma-separated second string — the file format is a JSON array).
3. Rebuild and redeploy the site:

   ```powershell
   node build.mjs
   npx vercel deploy --prod --yes --project sargam-lyric-film
   ```

4. Confirm `https://sargam-lyric-film.vercel.app/.well-known/assetlinks.json`
   lists the new fingerprint.

Until this is done the app still opens the site, but Android 12+ cannot verify
the TWA and falls back to a Custom Tab with the URL bar visible.

Alternative: in **App integrity → App signing key certificate**, choose
**Export and upload a key** and upload a copy of `sargam-upload.keystore` (plus
alias/passwords). Then your upload key *is* the app signing key, and the
fingerprint already in `assetlinks.json` matches.

## Verify a build

```powershell
$bt = "$env:LOCALAPPDATA\Android\Sdk\build-tools\36.1.0"
& "$bt\apksigner.bat" verify --verbose --print-certs app-release-signed.apk
& "$bt\aapt2.exe" dump badging app-release-signed.apk | Select-String "^package:|^targetSdkVersion|^sdkVersion|^application-label|^launchable-activity"
```

Installing `app-release-signed.apk` on a phone with `adb install` launches the
live site full-screen (no address bar) once the signing-key fingerprint is listed
in `assetlinks.json`.
