/* ══════════════════════════════════════════════════════════════
   Sargam build — inlines fonts, CSS, and modules into a single HTML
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

const fontFiles = [
  { file: 'Fraunces-Roman.woff2', family: 'Fraunces', weight: '300 900', style: 'normal', display: 'swap', unicode: 'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD' },
  { file: 'Fraunces-Italic.woff2', family: 'Fraunces', weight: '300 900', style: 'italic', display: 'swap', unicode: 'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD' },
  { file: 'Manrope.woff2', family: 'Manrope', weight: '400 800', style: 'normal', display: 'swap', unicode: 'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD' },
  { file: 'NotoSansTamil.woff2', family: 'Noto Sans Tamil', weight: '400 800', style: 'normal', display: 'swap', unicode: 'U+0B80-0BFF' },
  { file: 'NotoSansDevanagari.woff2', family: 'Noto Sans Devanagari', weight: '400 800', style: 'normal', display: 'swap', unicode: 'U+0900-097F, U+1CD0-1CF6, U+1CF8-1CF9, U+200C-200D, U+20B9' },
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
  const files = ['styles.css', 'styles-2.css', 'styles-2b.css', 'styles-3.css', 'styles-3b.css', 'styles-3c.css'];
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

function build() {
  const templatePath = path.join(SRC, 'index.template.html');
  let html = fs.readFileSync(templatePath, 'utf8');

  const fontsCSS = buildFontFaces();
  const stylesCSS = readCSS();
  const modulesJS = readModules();

  html = html.replace('/*__FONTS__*/', fontsCSS);
  html = html.replace('/*__STYLES__*/', stylesCSS);
  html = html.replace('/*__MODULES__*/', modulesJS);

  fs.writeFileSync(OUT_ROOT, html, 'utf8');
  fs.writeFileSync(OUT_DIR, html, 'utf8');

  const kb = (html.length / 1024).toFixed(1);
  console.log(`✓ Built ${kb} KB → ${OUT_ROOT}`);
  console.log(`✓ Copied to ${OUT_DIR}`);
}

build();