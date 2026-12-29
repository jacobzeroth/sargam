/* ══════════════════════════════════════════════════════════════
   Sargam build — inlines fonts, CSS, and modules into a single HTML
   and writes the static site folder (`public/`) for Vercel.
   ══════════════════════════════════════════════════════════════ */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Portable: ROOT is the folder containing this file, so the project builds from
// wherever it is extracted. SARGAM_OUT can override the single-file output path.
const ROOT = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.join(ROOT, 'src');
const OUT_ROOT = process.env.SARGAM_OUT || path.join(ROOT, '..', 'sargam.html');
const OUT_DIR = path.join(ROOT, 'index.html');
const PUBLIC_DIR = path.join(ROOT, 'public');
const STATIC_DIR = path.join(SRC, 'static');

const fontFiles = [
  { file: 'Fraunces-Roman.woff2', family: 'Fraunces', weight: '300 900', style: 'normal', display: 'swap', unicode: 'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD' },
  { file: 'Fraunces-Italic.woff2', family: 'Fraunces', weight: '300 900', style: 'italic', display: 'swap', unicode: 'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD' },
  { file: 'Manrope.woff2', family: 'Manrope', weight: '400 800', style: 'normal', display: 'swap', unicode: 'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD' },
  { file: 'NotoSansTamil.woff2', family: 'Noto Sans Tamil', weight: '400 800', style: 'normal', display: 'swap', unicode: 'U+0B80-0BFF' },
  { file: 'NotoSansDevanagari.woff2', family: 'Noto Sans Devanagari', weight: '400 800', style: 'normal', display: 'swap', unicode: 'U+0900-097F, U+1CD0-1CF6, U+1CD8-1CF9, U+200C-200D, U+20B9' },
  { file: 'NotoSansGurmukhi.woff2', family: 'Noto Sans Gurmukhi', weight: '400 800', style: 'normal', display: 'swap', unicode: 'U+0A00-0A7F' },
  { file: 'NotoNastaliqUrdu.woff2', family: 'Noto Nastaliq Urdu', weight: '400 700', style: 'normal', display: 'swap', unicode: 'U+0600-06FF, U+0750-077F, U+08A0-08FF, U+FB50-FDFF, U+FE70-FEFF' },
];

function readB64(p) {
  const buf = fs.readFileSync(p);
  return buf.toString('base64');
}

function buildFontFaces() {
  let css = '/* fonts */\n';
  for (const f of fontFiles) {
    const fp = path.join(SRC, '..', 'assets', 'fonts', f.file);
    if (!fs.existsSync(fp)) {
      console.warn('Font missing:', fp);
      continue;
    }
    const b64 = readB64(fp);
    const url = `url("data:font/woff2;base64,${b64}") format("woff2")`;
    css += `@font-face{font-family:'${f.family}';font-weight:${f.weight};font-style:${f.style};font-display:${f.display};src:${url};unicode-range:${f.unicode};}\n`;
  }
  return css;
}

function readCSS() {
  const files = ['styles.css', 'styles-2.css', 'styles-2b.css', 'styles-3.css', 'styles-3b.css', 'styles-3c.css', 'styles-ads.css'];
  let out = '';
  for (const f of files) {
    const p = path.join(SRC, f);
    if (!fs.existsSync(p)) { console.warn('CSS missing:', p); continue; }
    out += fs.readFileSync(p, 'utf8') + '\n';
  }
  return out;
}

function readModules() {
  const order = [
    'palettes.js',
    'language-engine.js',
    'word-timing.js',
    'lyrics-finder.js',
    'ytmusic-finder.js',
    'audio-transcribe.js',
    'audio-analysis.js',
    'demo-tracks.js',
    'demo-synth.js',
    'film-renderer.js',
    'app/01-core.js',
    'app/02-player.js',
    'app/03-analysis.js',
    'app/04-lyrics.js',
    'app/05-import.js',
    'app/06-export.js',
    'app/07-ui.js',
    'app/09-discover.js',
    'app/08-boot.js',
    'app/10-ads.js',
    'app/11-pwa.js',
  ];
  let out = '';
  for (const f of order) {
    const p = path.join(SRC, f);
    if (!fs.existsSync(p)) { console.warn('Module missing:', p); continue; }
    let content = fs.readFileSync(p, 'utf8');
    // Escape </script> to <\/script> so inline script doesn't terminate early
    content = content.replace(/<\/script>/gi, '<\\/script>');
    // Escape $ in replacement string to prevent String.replace interpreting $` $' $& $$ as special patterns
    content = content.replace(/\$/g, '$$$$');
    out += `/* module: ${f} */\n` + content + '\n';
  }
  return out;
}

/* ── Google AdSense config ───────────────────────────────────────────────
   Read from ads.config.json (tracked) with env vars taking precedence
   (ADSENSE_CLIENT, ADSENSE_SLOT_LIBRARY, ADSENSE_SLOT_STUDIO) so the same
   repo can be configured per-host (e.g. Vercel project settings). Empty
   values mean ads are off and the app stays a clean, ad-free studio. */
function readAdsConfig() {
  const raw = { adsenseClient: '', slotLibrary: '', slotStudio: '' };
  const file = path.join(ROOT, 'ads.config.json');
  if (fs.existsSync(file)) {
    try { Object.assign(raw, JSON.parse(fs.readFileSync(file, 'utf8'))); }
    catch (e) { console.warn('ads.config.json is not valid JSON — ignoring it:', e.message); }
  }
  const env = process.env;
  if (env.ADSENSE_CLIENT) raw.adsenseClient = env.ADSENSE_CLIENT;
  if (env.ADSENSE_SLOT_LIBRARY) raw.slotLibrary = env.ADSENSE_SLOT_LIBRARY;
  if (env.ADSENSE_SLOT_STUDIO) raw.slotStudio = env.ADSENSE_SLOT_STUDIO;

  const clientRaw = String(raw.adsenseClient || '').trim();
  const m = /^(?:ca-)?pub-(\d{10,})$/.exec(clientRaw);
  if (clientRaw && !m) console.warn('Ignoring invalid AdSense client ID:', clientRaw, '(expected ca-pub-XXXXXXXXXXXXXXXX)');
  const digits = (v) => String(v == null ? '' : v).replace(/[^\d]/g, '');
  return {
    adsenseClient: m ? 'ca-pub-' + m[1] : '',
    slotLibrary: digits(raw.slotLibrary),
    slotStudio: digits(raw.slotStudio),
  };
}

function copyDirFiles(fromDir, toDir) {
  if (!fs.existsSync(fromDir)) return 0;
  fs.mkdirSync(toDir, { recursive: true });
  let n = 0;
  for (const ent of fs.readdirSync(fromDir, { withFileTypes: true })) {
    const src = path.join(fromDir, ent.name);
    const dst = path.join(toDir, ent.name);
    if (ent.isDirectory()) { n += copyDirFiles(src, dst); continue; }
    fs.copyFileSync(src, dst);
    n++;
  }
  return n;
}

function build() {
  const templatePath = path.join(SRC, 'index.template.html');
  let html = fs.readFileSync(templatePath, 'utf8');
  const ads = readAdsConfig();

  const fontsCSS = buildFontFaces();
  const stylesCSS = readCSS();
  const modulesJS = readModules();

  // AdSense loader: only emitted when a publisher ID is configured. AdSense
  // auto ads (if switched on in the account) and our manual slots both use it.
  const adsHead = ads.adsenseClient
    ? `<meta name="google-adsense-account" content="${ads.adsenseClient}">\n<script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${ads.adsenseClient}" crossorigin="anonymous"></script>`
    : '';

  html = html.replace('<!--__ADSENSE_HEAD__-->', adsHead);
  html = html.replace('/*__ADS_CONFIG__*/null', JSON.stringify(ads));
  html = html.replace('/*__FONTS__*/', fontsCSS);
  html = html.replace('/*__STYLES__*/', stylesCSS);
  html = html.replace('/*__MODULES__*/', modulesJS);

  fs.writeFileSync(OUT_DIR, html, 'utf8');
  // The sibling copy (..\sargam.html) is skipped gracefully on hosts that do
  // not allow writes outside the project directory (e.g. Vercel builds).
  let rootCopy = true;
  try { fs.writeFileSync(OUT_ROOT, html, 'utf8'); } catch (e) { rootCopy = false; }

  // Static site output for Vercel (vercel.json → outputDirectory: "public")
  fs.mkdirSync(PUBLIC_DIR, { recursive: true });
  fs.writeFileSync(path.join(PUBLIC_DIR, 'index.html'), html);

  const privacySrc = path.join(SRC, 'privacy.html');
  if (fs.existsSync(privacySrc)) {
    const privacy = fs.readFileSync(privacySrc, 'utf8');
    fs.writeFileSync(path.join(PUBLIC_DIR, 'privacy.html'), privacy);
    fs.writeFileSync(path.join(ROOT, 'privacy.html'), privacy);
  }

  // ads.txt is mandatory for AdSense once the site is live
  const adsTxt = path.join(PUBLIC_DIR, 'ads.txt');
  if (ads.adsenseClient) {
    const pub = ads.adsenseClient.replace(/^ca-/, '');
    fs.writeFileSync(adsTxt, `google.com, ${pub}, DIRECT, f08c47fec0942fa0\n`, 'utf8');
  } else if (fs.existsSync(adsTxt)) {
    fs.unlinkSync(adsTxt);
  }

  // robots.txt, sitemap.xml, social preview image, PWA files (manifest, sw.js, icons/, .well-known/)
  const staticCount = copyDirFiles(STATIC_DIR, PUBLIC_DIR);
  // GitHub Pages serves the repo root, so mirror the same static files there too.
  // The manifest, service worker and links use relative URLs, so they work under /sargam/.
  const rootStaticCount = copyDirFiles(STATIC_DIR, ROOT);

  const kb = (html.length / 1024).toFixed(1);
  console.log(`✓ Built ${kb} KB → ${OUT_DIR}`);
  if (rootCopy) console.log(`✓ Copied to ${OUT_ROOT}`);
  console.log(`✓ Static site → ${PUBLIC_DIR}${staticCount ? ` (+${staticCount} static files)` : ''}`);
  console.log(`✓ Mirrored ${rootStaticCount} static files → ${ROOT} (GitHub Pages mirror)`);
  console.log(ads.adsenseClient
    ? `✓ Google Ads: ${ads.adsenseClient} (library slot: ${ads.slotLibrary || 'unset'}, studio slot: ${ads.slotStudio || 'unset'})`
    : '• Google Ads: off (set adsenseClient in ads.config.json or ADSENSE_CLIENT to enable)');
}

build();
