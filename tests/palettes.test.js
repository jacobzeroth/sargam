'use strict';

/**
 * Sargam palette library contract tests (dependency-free).
 *
 * Validates src/palettes.js: 88 palettes across 11 categories, exact schema,
 * uppercase hex colours, unique slugs/names/signatures, WCAG 2.1 contrast
 * floors, light-palette rules, accent hue diversity and an anti-twin Lab guard.
 *
 * Run with: node D:\zeroth\sargam\tests\palettes.test.js
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const PALETTES = require('../src/palettes.js');
const SOURCE_PATH = path.join(__dirname, '..', 'src', 'palettes.js');
const SOURCE = fs.readFileSync(SOURCE_PATH, 'utf8');

// ---------------------------------------------------------------------------
// Contract constants
// ---------------------------------------------------------------------------

const EXPECTED_COUNT = 88;
const CATEGORIES = ['Warm', 'Cool', 'Neon', 'Pastel', 'Nature', 'Royal', 'Retro', 'Sunset', 'Cosmic', 'Mono', 'Minimal'];
const PALETTES_PER_CATEGORY = 8;
const METADATA_KEYS = ['id', 'name', 'category', 'mood'];
const COLOR_KEYS = ['bg', 'bg2', 'panel', 'panel2', 'ink', 'muted', 'accent', 'accent2', 'glowA', 'glowB', 'highlight'];
const EXPECTED_KEYS = METADATA_KEYS.concat(COLOR_KEYS);
const HEX_COLOR_RE = /^#[0-9A-F]{6}$/;
const KEBAB_CASE_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const NAME_CONNECTORS = new Set(['on', 'and', 'of', 'the', 'in', 'a', 'an', 'to', 'for', 'at', 'by', 'with']);

const FIRST_PALETTE = {
  id: 'midnight-ember',
  name: 'Midnight Ember',
  category: 'Warm',
  mood: 'Smoky & intimate',
  bg: '#0B0907',
  bg2: '#1A130C',
  panel: '#14100C',
  panel2: '#1E1711',
  ink: '#F7EFE2',
  muted: '#A5947F',
  accent: '#E9B872',
  accent2: '#D07A4A',
  glowA: '#6A4522',
  glowB: '#311B0E',
  highlight: '#FFF3D9'
};

/**
 * WCAG 2.1 contrast floors. The accent/bg floor is 4.0:1 on purpose: the
 * brief's hard minimum is 3.0:1, but every curated palette is held to 4.0:1.
 */
const CONTRAST_RULES = [
  { fg: 'ink', bgKey: 'bg', min: 7.0 },
  { fg: 'ink', bgKey: 'panel', min: 7.0 },
  { fg: 'ink', bgKey: 'panel2', min: 5.5 },
  { fg: 'highlight', bgKey: 'bg', min: 7.0 },
  { fg: 'highlight', bgKey: 'panel2', min: 4.5 },
  { fg: 'muted', bgKey: 'bg', min: 4.2 },
  { fg: 'muted', bgKey: 'panel', min: 4.2 },
  { fg: 'accent', bgKey: 'bg', min: 4.0 },
  { fg: 'accent2', bgKey: 'bg', min: 3.0 }
];

const LIGHT_LUMINANCE_THRESHOLD = 0.55;
const MIN_LIGHT_PALETTES = 14;
const LIGHT_PANEL_FLOOR = 0.55;
const LIGHT_INK_CEILING = 0.1;
const LIGHT_ACCENT_CEILING = 0.3;
const DARK_BG_CEILING = 0.05;
const DARK_INK_FLOOR = 0.7;
const MIN_LIGHT_CATEGORIES = 3;

const NEUTRAL_SATURATION = 0.18; // HSL saturation below this = near-neutral accent
const HUE_BUCKET_WIDTH = 30;
const HUE_BUCKETS = ['Red', 'Orange', 'Yellow', 'Chartreuse', 'Green', 'Spring', 'Cyan', 'Azure', 'Blue', 'Violet', 'Magenta', 'Rose'];
const MIN_OCCUPIED_BUCKETS = 8;
const MAX_BUCKET_SHARE = 0.25;
const MIN_ACCENTS_PER_FAMILY = 2;
const MAX_NEUTRAL_ACCENTS = 4;
const MIN_CHROMATIC_ACCENTS = 80;

/**
 * Anti-twin guard: weighted CIE76 Lab distance between palettes, averaged over
 * the roles that define a palette's first impression (weights sum to 7.9).
 * Larger = more distinct; the curated library's closest pair sits at ~9.3.
 */
const SIMILARITY_WEIGHTS = {
  bg: 1.3, panel2: 0.8, ink: 0.5, muted: 0.7, accent: 1.7,
  accent2: 1.0, glowA: 0.8, glowB: 0.8, highlight: 0.3
};
const SIMILARITY_WEIGHT_TOTAL = Object.values(SIMILARITY_WEIGHTS).reduce((a, b) => a + b, 0);
const TWIN_DISTANCE_FLOOR = 9.0;

// ---------------------------------------------------------------------------
// Colour maths (pure, dependency-free)
// ---------------------------------------------------------------------------

function hexToRgb(hex) {
  return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
}

function toLinear(channel) {
  const c = channel / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/** WCAG 2.1 relative luminance of an sRGB hex colour. */
function relativeLuminance(hex) {
  const [r, g, b] = hexToRgb(hex).map(toLinear);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG 2.1 contrast ratio, always >= 1. */
function contrastRatio(a, b) {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** RGB -> HSL with h in [0, 360), s and l in [0, 1]. */
function rgbToHsl(hex) {
  const [r, g, b] = hexToRgb(hex).map((v) => v / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return { h: 0, s: 0, l };
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  h *= 60;
  return { h: ((h % 360) + 360) % 360, s, l };
}

function hueBucketIndex(hue) {
  return Math.floor(hue / HUE_BUCKET_WIDTH) % HUE_BUCKETS.length;
}

/** CIE L*a*b* (D65, 2-degree observer) from an sRGB hex colour. */
const labCache = new Map();
function hexToLab(hex) {
  if (labCache.has(hex)) return labCache.get(hex);
  const [r, g, b] = hexToRgb(hex).map(toLinear);
  const x = (0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047;
  const y = (0.2126729 * r + 0.7151522 * g + 0.0721750 * b) / 1.0;
  const z = (0.0193339 * r + 0.1191920 * g + 0.9503041 * b) / 1.08883;
  const delta = 6 / 29;
  const f = (t) => (t > delta * delta * delta ? Math.cbrt(t) : t / (3 * delta * delta) + 4 / 29);
  const fx = f(x);
  const fy = f(y);
  const fz = f(z);
  const lab = [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
  labCache.set(hex, lab);
  return lab;
}

function deltaE76(hexA, hexB) {
  const a = hexToLab(hexA);
  const b = hexToLab(hexB);
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function paletteSimilarity(a, b) {
  let total = 0;
  for (const key of Object.keys(SIMILARITY_WEIGHTS)) {
    total += SIMILARITY_WEIGHTS[key] * deltaE76(a[key], b[key]);
  }
  return total / SIMILARITY_WEIGHT_TOTAL;
}

function closestPair(list) {
  let best = null;
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      const similarity = paletteSimilarity(list[i], list[j]);
      if (!best || similarity < best.similarity) {
        best = { a: list[i], b: list[j], similarity };
      }
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// Test harness
// ---------------------------------------------------------------------------

let passed = 0;
const failures = [];

function test(name, fn) {
  try {
    fn();
    passed++;
    console.log('  ok   ' + name);
  } catch (err) {
    failures.push({ name: name, err: err });
    console.log('  FAIL ' + name + '\n       ' + (err && err.message ? err.message : err));
  }
}

function assertNoIssues(issues, headline, limit) {
  const max = limit === undefined ? 12 : limit;
  if (issues.length === 0) return;
  const shown = issues.slice(0, max).map((issue) => '       - ' + issue).join('\n');
  const rest = issues.length > max ? '\n       ... and ' + (issues.length - max) + ' more' : '';
  assert.fail(headline + ' (' + issues.length + ' issue' + (issues.length === 1 ? '' : 's') + '):\n' + shown + rest);
}

function getLightPalettes() {
  return PALETTES.filter((p) => relativeLuminance(p.bg) > LIGHT_LUMINANCE_THRESHOLD);
}

function isEditorialName(name) {
  if (typeof name !== 'string' || name.length === 0 || name !== name.trim()) return false;
  if (/\d/.test(name) || !/^[A-Za-z& ]+$/.test(name) || /\s{2,}/.test(name)) return false;
  const words = name.split(' ');
  if (words.length < 2 || words.length > 4) return false;
  return words.every((word, i) => {
    if (word === '&') return i > 0 && i < words.length - 1;
    if (/^[A-Z][A-Za-z]*$/.test(word)) return true;
    return i > 0 && NAME_CONNECTORS.has(word);
  });
}

function isMoodPhrase(mood) {
  if (typeof mood !== 'string' || mood !== mood.trim() || /\s{2,}/.test(mood)) return false;
  if (!/^[A-Za-z& -]+$/.test(mood)) return false;
  const words = mood.split(' ');
  if (words.length < 2 || words.length > 4) return false;
  if (!words.includes('&')) return false;
  if (!/^[A-Z][a-z]+(?:-[a-z]+)*$/.test(words[0])) return false;
  return words.slice(1).every((word) => word === '&' || /^[a-z]+(?:-[a-z]+)*$/.test(word));
}

function collectAccentBuckets() {
  const buckets = new Array(HUE_BUCKETS.length).fill(0);
  const neutral = [];
  let chromatic = 0;
  for (const p of PALETTES) {
    const { h, s } = rgbToHsl(p.accent);
    if (s < NEUTRAL_SATURATION) {
      neutral.push({ id: p.id, saturation: s });
      continue;
    }
    buckets[hueBucketIndex(h)]++;
    chromatic++;
  }
  return { buckets, neutral, chromatic };
}

function formatBuckets(buckets) {
  return HUE_BUCKETS.map((name, i) => name + ' ' + buckets[i]).join(', ');
}

// ---------------------------------------------------------------------------
console.log('\n[1] Module shape & exports');

test('exports an array of exactly 88 palettes', function () {
  assert.ok(Array.isArray(PALETTES), 'module.exports should be an array, got ' + typeof PALETTES);
  assert.strictEqual(PALETTES.length, EXPECTED_COUNT, 'expected ' + EXPECTED_COUNT + ' palettes, found ' + PALETTES.length);
});

test('attaches the same array to globalThis for plain <script> use', function () {
  assert.ok(Array.isArray(globalThis.SARGAM_PALETTES), 'globalThis.SARGAM_PALETTES should be an array');
  assert.strictEqual(globalThis.SARGAM_PALETTES, PALETTES, 'global export and module.exports should be the same array');
  assert.strictEqual(globalThis.SARGAM_PALETTES.length, EXPECTED_COUNT);
});

test('loads in a browser-like sandbox with only window and no module/require', function () {
  const sandbox = { window: {} };
  vm.runInNewContext(SOURCE, sandbox, { filename: 'palettes.js' });
  const exported = sandbox.window.SARGAM_PALETTES;
  assert.ok(Array.isArray(exported), 'window.SARGAM_PALETTES should be an array');
  assert.strictEqual(exported.length, EXPECTED_COUNT, 'browser export should hold ' + EXPECTED_COUNT + ' palettes');
  assert.strictEqual(JSON.stringify(exported), JSON.stringify(PALETTES), 'browser export should deep-equal the Node export');
  assert.strictEqual(typeof sandbox.module, 'undefined', 'palette script must not require a CommonJS module object');
});

// ---------------------------------------------------------------------------
console.log('\n[2] Schema, metadata & ordering');

test('every palette has exactly the 15 expected keys', function () {
  const issues = [];
  PALETTES.forEach(function (p, i) {
    if (!p || typeof p !== 'object' || Array.isArray(p)) {
      issues.push('index ' + i + ': expected a plain object, got ' + typeof p);
      return;
    }
    const tag = typeof p.id === 'string' && p.id ? p.id : 'index ' + i;
    const keys = Object.keys(p);
    const missing = EXPECTED_KEYS.filter((k) => !Object.prototype.hasOwnProperty.call(p, k));
    const extra = keys.filter((k) => !EXPECTED_KEYS.includes(k));
    if (missing.length) issues.push(tag + ': missing key(s) ' + missing.join(', '));
    if (extra.length) issues.push(tag + ': unexpected key(s) ' + extra.join(', '));
    if (keys.length !== EXPECTED_KEYS.length && !missing.length && !extra.length) {
      issues.push(tag + ': expected ' + EXPECTED_KEYS.length + ' keys, found ' + keys.length);
    }
  });
  assertNoIssues(issues, 'palette key contract violated');
});

test('categories are the 11 allowed values with 8 palettes each, in blocks', function () {
  const issues = [];
  const counts = {};
  for (const p of PALETTES) counts[p.category] = (counts[p.category] || 0) + 1;
  for (const c of CATEGORIES) {
    if (counts[c] !== PALETTES_PER_CATEGORY) {
      issues.push(c + ': expected ' + PALETTES_PER_CATEGORY + ' palettes, found ' + (counts[c] || 0));
    }
  }
  for (const c of Object.keys(counts)) {
    if (!CATEGORIES.includes(c)) issues.push('unexpected category "' + c + '" (' + counts[c] + ' palettes)');
  }
  PALETTES.forEach(function (p, i) {
    const expected = CATEGORIES[Math.floor(i / PALETTES_PER_CATEGORY)];
    if (CATEGORIES.includes(p.category) && p.category !== expected) {
      issues.push('index ' + i + ' (' + p.id + '): category ' + p.category + ', expected ' + expected + ' in the grouped layout');
    }
  });
  assertNoIssues(issues, 'category layout violated');
});

test('ids are unique kebab-case slugs', function () {
  const issues = [];
  const seen = new Map();
  PALETTES.forEach(function (p, i) {
    const id = p.id;
    if (typeof id !== 'string' || !KEBAB_CASE_RE.test(id)) {
      issues.push('index ' + i + ': id ' + JSON.stringify(id) + ' is not a lowercase kebab-case slug');
    }
    if (seen.has(id)) {
      issues.push('duplicate id "' + id + '" at indexes ' + seen.get(id) + ' and ' + i);
    } else {
      seen.set(id, i);
    }
  });
  assertNoIssues(issues, 'id contract violated');
});

test('names are unique editorial titles', function () {
  const issues = [];
  const seen = new Map();
  PALETTES.forEach(function (p, i) {
    const tag = typeof p.id === 'string' && p.id ? p.id : 'index ' + i;
    if (!isEditorialName(p.name)) {
      issues.push(tag + ': name ' + JSON.stringify(p.name) + ' is not a 2-4 word title (letters and "&" only, no digits)');
    }
    if (seen.has(p.name)) {
      issues.push(tag + ': duplicate name "' + p.name + '" (also used by ' + seen.get(p.name) + ')');
    } else {
      seen.set(p.name, tag);
    }
  });
  assertNoIssues(issues, 'name contract violated');
});

test('moods are short lowercase "X & Y" phrases', function () {
  const issues = [];
  PALETTES.forEach(function (p) {
    if (!isMoodPhrase(p.mood)) {
      issues.push(p.id + ': mood ' + JSON.stringify(p.mood) + ' should be 2-4 words like "Smoky & intimate"');
    }
  });
  assertNoIssues(issues, 'mood contract violated');
});

test("first palette is Midnight Ember (Warm) with the brief's sample colours", function () {
  assert.deepStrictEqual(PALETTES[0], FIRST_PALETTE);
});

// ---------------------------------------------------------------------------
console.log('\n[3] Colour format, role distinctness & signatures');

test('all 11 colour fields are uppercase 6-digit hex literals', function () {
  const issues = [];
  for (const p of PALETTES) {
    for (const key of COLOR_KEYS) {
      const value = p[key];
      if (typeof value !== 'string' || !HEX_COLOR_RE.test(value)) {
        issues.push(p.id + '.' + key + ' = ' + JSON.stringify(value) + ' (expected #RRGGBB uppercase hex)');
      }
    }
  }
  assertNoIssues(issues, 'hex colour format violated', 20);
});

test('no palette repeats a colour across two of its own roles', function () {
  const issues = [];
  for (const p of PALETTES) {
    const byValue = new Map();
    for (const key of COLOR_KEYS) {
      if (byValue.has(p[key])) {
        issues.push(p.id + ': ' + byValue.get(p[key]) + ' and ' + key + ' are both ' + p[key]);
      } else {
        byValue.set(p[key], key);
      }
    }
  }
  assertNoIssues(issues, 'role collision within palette');
});

test('every palette has a unique bg + accent signature', function () {
  const issues = [];
  const seen = new Map();
  for (const p of PALETTES) {
    const signature = p.bg + '|' + p.accent;
    if (seen.has(signature)) {
      issues.push(p.id + ' shares bg+accent signature ' + signature + ' with ' + seen.get(signature));
    } else {
      seen.set(signature, p.id);
    }
  }
  assertNoIssues(issues, 'duplicate bg + accent signature');
});

// ---------------------------------------------------------------------------
console.log('\n[4] WCAG 2.1 contrast');

test('WCAG helpers are sane (black/white = 21:1, identical colours = 1:1)', function () {
  const close = (a, b, eps) => Math.abs(a - b) <= (eps === undefined ? 1e-9 : eps);
  assert.ok(close(relativeLuminance('#FFFFFF'), 1), 'white luminance should be 1, got ' + relativeLuminance('#FFFFFF'));
  assert.strictEqual(relativeLuminance('#000000'), 0, 'black luminance should be 0');
  assert.ok(
    close(relativeLuminance('#808080'), 0.2158605, 1e-6),
    'mid-grey luminance should be ~0.2159, got ' + relativeLuminance('#808080')
  );
  assert.ok(
    close(contrastRatio('#000000', '#FFFFFF'), 21),
    'black on white should be 21:1, got ' + contrastRatio('#000000', '#FFFFFF')
  );
  assert.ok(close(contrastRatio('#FFFFFF', '#000000'), 21), 'contrast ratio should be symmetric');
  assert.ok(close(contrastRatio('#777777', '#777777'), 1), 'identical colours should be 1:1');
});

test('all 88 palettes clear the 9 WCAG contrast floors', function () {
  const issues = [];
  for (const rule of CONTRAST_RULES) {
    for (const p of PALETTES) {
      const ratio = contrastRatio(p[rule.fg], p[rule.bgKey]);
      if (ratio + 1e-9 < rule.min) {
        issues.push(
          p.name + ' (' + p.id + '): ' + rule.fg + ' on ' + rule.bgKey + ' = ' + ratio.toFixed(2) + ':1, ' +
          'needs >= ' + rule.min.toFixed(1) + ':1 (' + p[rule.fg] + ' on ' + p[rule.bgKey] + ')'
        );
      }
    }
  }
  assertNoIssues(issues, 'WCAG contrast floors violated', 20);
});

// ---------------------------------------------------------------------------
console.log('\n[5] Light & dark palettes');

test('at least 14 palettes are light (bg relative luminance > 0.55)', function () {
  const light = getLightPalettes();
  assert.ok(
    light.length >= MIN_LIGHT_PALETTES,
    'expected >= ' + MIN_LIGHT_PALETTES + ' light palettes, found ' + light.length
  );
  assert.strictEqual(light.length, PALETTES.length - PALETTES.filter((p) => relativeLuminance(p.bg) <= LIGHT_LUMINANCE_THRESHOLD).length);
});

test('light palettes keep panels airy, inks deep and highlight the darkest tone', function () {
  const issues = [];
  for (const p of getLightPalettes()) {
    const bgL = relativeLuminance(p.bg);
    const panelL = relativeLuminance(p.panel);
    const panel2L = relativeLuminance(p.panel2);
    const inkL = relativeLuminance(p.ink);
    const highlightL = relativeLuminance(p.highlight);
    const accentL = relativeLuminance(p.accent);
    if (!(panelL > LIGHT_PANEL_FLOOR)) {
      issues.push(p.id + ': panel luminance ' + panelL.toFixed(3) + ' should be > ' + LIGHT_PANEL_FLOOR + ' (off-white or tinted)');
    }
    if (!(panel2L > LIGHT_PANEL_FLOOR)) {
      issues.push(p.id + ': panel2 luminance ' + panel2L.toFixed(3) + ' should be > ' + LIGHT_PANEL_FLOOR);
    }
    if (!(panelL > bgL)) issues.push(p.id + ': panel should be lighter than bg');
    if (!(inkL < LIGHT_INK_CEILING)) {
      issues.push(p.id + ': ink luminance ' + inkL.toFixed(3) + ' should be dark (< ' + LIGHT_INK_CEILING + ')');
    }
    if (!(highlightL < LIGHT_INK_CEILING)) {
      issues.push(
        p.id + ': highlight luminance ' + highlightL.toFixed(3) + ' should be dark (< ' + LIGHT_INK_CEILING + '), not near-white'
      );
    }
    if (!(highlightL < inkL)) {
      issues.push(
        p.id + ': highlight should be the deepest tinted tone (highlight ' + highlightL.toFixed(3) + ' vs ink ' + inkL.toFixed(3) + ')'
      );
    }
    if (!(accentL < LIGHT_ACCENT_CEILING)) {
      issues.push(p.id + ': accent luminance ' + accentL.toFixed(3) + ' should be deepened (< ' + LIGHT_ACCENT_CEILING + ')');
    }
  }
  assertNoIssues(issues, 'light palette structure violated');
});

test('light palettes span at least 3 categories', function () {
  const span = [...new Set(getLightPalettes().map((p) => p.category))];
  assert.ok(
    span.length >= MIN_LIGHT_CATEGORIES,
    'light palettes should span >= ' + MIN_LIGHT_CATEGORIES + ' categories, found ' + span.length + ' (' + span.join(', ') + ')'
  );
});

test('dark palettes keep near-black backgrounds, raised panels and luminous text', function () {
  const issues = [];
  for (const p of PALETTES) {
    if (relativeLuminance(p.bg) > LIGHT_LUMINANCE_THRESHOLD) continue;
    const bgL = relativeLuminance(p.bg);
    const bg2L = relativeLuminance(p.bg2);
    const panelL = relativeLuminance(p.panel);
    const panel2L = relativeLuminance(p.panel2);
    const inkL = relativeLuminance(p.ink);
    const highlightL = relativeLuminance(p.highlight);
    if (!(bgL < DARK_BG_CEILING)) issues.push(p.id + ': bg luminance ' + bgL.toFixed(3) + ' should be < ' + DARK_BG_CEILING);
    if (!(bg2L > bgL)) issues.push(p.id + ': bg2 should be lighter than bg');
    if (!(panelL > bgL)) issues.push(p.id + ': panel should be lighter than bg');
    if (!(panel2L > panelL)) issues.push(p.id + ': panel2 should be raised above panel');
    if (!(inkL > DARK_INK_FLOOR)) issues.push(p.id + ': ink luminance ' + inkL.toFixed(3) + ' should be luminous (> ' + DARK_INK_FLOOR + ')');
    if (!(highlightL > DARK_INK_FLOOR)) {
      issues.push(p.id + ': highlight luminance ' + highlightL.toFixed(3) + ' should be luminous (> ' + DARK_INK_FLOOR + ')');
    }
  }
  assertNoIssues(issues, 'dark palette structure violated');
});

// ---------------------------------------------------------------------------
console.log('\n[6] Accent hue diversity');

test('near-neutral accents are rare and confined to Mono palettes', function () {
  const issues = [];
  const accent = collectAccentBuckets();
  for (const entry of accent.neutral) {
    const palette = PALETTES.find((p) => p.id === entry.id);
    if (palette.category !== 'Mono') {
      issues.push(
        palette.id + ' (' + palette.category + '): accent ' + palette.accent + ' saturation ' +
        entry.saturation.toFixed(3) + ' is near-neutral outside Mono'
      );
    }
  }
  if (accent.neutral.length > MAX_NEUTRAL_ACCENTS) {
    issues.push(accent.neutral.length + ' near-neutral accents exceeds the allowance of ' + MAX_NEUTRAL_ACCENTS);
  }
  if (accent.chromatic < MIN_CHROMATIC_ACCENTS) {
    issues.push('only ' + accent.chromatic + ' chromatic accents, expected >= ' + MIN_CHROMATIC_ACCENTS);
  }
  assertNoIssues(issues, 'accent saturation policy violated');
});

test('accent hues fill at least 8 of the 12 30-degree buckets', function () {
  const accent = collectAccentBuckets();
  const occupied = accent.buckets.filter((n) => n > 0).length;
  assert.ok(
    occupied >= MIN_OCCUPIED_BUCKETS,
    'expected accents in >= ' + MIN_OCCUPIED_BUCKETS + ' hue buckets, found ' + occupied + ' (' + formatBuckets(accent.buckets) + ')'
  );
});

test('every hue family is represented by at least two accents', function () {
  const accent = collectAccentBuckets();
  const sparse = HUE_BUCKETS
    .map((name, i) => ({ name: name, count: accent.buckets[i] }))
    .filter((entry) => entry.count < MIN_ACCENTS_PER_FAMILY);
  assertNoIssues(
    sparse.map((entry) => entry.name + ': ' + entry.count + ' accent(s)'),
    'hue families with fewer than ' + MIN_ACCENTS_PER_FAMILY + ' accents'
  );
});

test('no hue bucket holds more than 25% of chromatic accents', function () {
  const accent = collectAccentBuckets();
  let maxIndex = 0;
  for (let i = 1; i < accent.buckets.length; i++) {
    if (accent.buckets[i] > accent.buckets[maxIndex]) maxIndex = i;
  }
  const share = accent.buckets[maxIndex] / accent.chromatic;
  assert.ok(
    share <= MAX_BUCKET_SHARE + 1e-12,
    HUE_BUCKETS[maxIndex] + ' holds ' + accent.buckets[maxIndex] + '/' + accent.chromatic + ' = ' +
    (share * 100).toFixed(1) + '% of chromatic accents, limit ' + (MAX_BUCKET_SHARE * 100).toFixed(0) + '%'
  );
});

// ---------------------------------------------------------------------------
console.log('\n[7] Distinctness guard');

test('no two palettes are near-twins (weighted Lab distance >= 9.0)', function () {
  const issues = [];
  for (let i = 0; i < PALETTES.length; i++) {
    for (let j = i + 1; j < PALETTES.length; j++) {
      const similarity = paletteSimilarity(PALETTES[i], PALETTES[j]);
      if (similarity < TWIN_DISTANCE_FLOOR) {
        issues.push(PALETTES[i].id + ' <-> ' + PALETTES[j].id + ': ' + similarity.toFixed(2));
      }
    }
  }
  issues.sort();
  assertNoIssues(issues, 'near-twin palettes found (floor ' + TWIN_DISTANCE_FLOOR.toFixed(1) + ')');
});

// ---------------------------------------------------------------------------
// Summary
// ---------------------------------------------------------------------------

function printSummary() {
  const light = getLightPalettes();
  const darkCount = PALETTES.length - light.length;
  const catCounts = {};
  for (const p of PALETTES) catCounts[p.category] = (catCounts[p.category] || 0) + 1;
  const accent = collectAccentBuckets();
  const occupied = accent.buckets.filter((n) => n > 0).length;
  let maxBucket = 0;
  for (let i = 1; i < accent.buckets.length; i++) {
    if (accent.buckets[i] > accent.buckets[maxBucket]) maxBucket = i;
  }
  const maxShare = accent.chromatic ? accent.buckets[maxBucket] / accent.chromatic : 0;
  const lightCategories = [...new Set(light.map((p) => p.category))];
  const closest = closestPair(PALETTES);
  const minima = CONTRAST_RULES.map((rule) => {
    let worst = null;
    for (const p of PALETTES) {
      const ratio = contrastRatio(p[rule.fg], p[rule.bgKey]);
      if (!worst || ratio < worst.ratio) worst = { ratio, rule, palette: p };
    }
    return worst;
  });

  const bar = '='.repeat(66);
  console.log('\n' + bar);
  console.log('Sargam palette library - summary');
  console.log(bar);
  console.log('Palettes            : ' + PALETTES.length + ' (' + CATEGORIES.length + ' categories x ' + PALETTES_PER_CATEGORY + ')');
  console.log('Categories          : ' + CATEGORIES.map((c) => c + ' ' + (catCounts[c] || 0)).join(', '));
  console.log('Light / dark        : ' + light.length + ' light (bg luminance > ' + LIGHT_LUMINANCE_THRESHOLD + ') / ' + darkCount + ' dark');
  console.log('Light category span : ' + lightCategories.length + ' categories (' + lightCategories.join(', ') + ')');
  console.log('Accent hue buckets  : ' + occupied + '/' + HUE_BUCKETS.length + ' occupied by ' + accent.chromatic +
    ' chromatic accents (' + accent.neutral.length + ' near-neutral excluded)');
  console.log('  ' + HUE_BUCKETS.map((name, i) => name + ' ' + accent.buckets[i]).join(' | '));
  console.log('  max bucket share  : ' + HUE_BUCKETS[maxBucket] + ' ' + accent.buckets[maxBucket] + '/' + accent.chromatic +
    ' = ' + (maxShare * 100).toFixed(1) + '% (limit ' + (MAX_BUCKET_SHARE * 100).toFixed(0) + '%)');
  console.log('Closest Lab pair    : ' + closest.a.name + ' <-> ' + closest.b.name + ' = ' + closest.similarity.toFixed(1) +
    ' (floor ' + TWIN_DISTANCE_FLOOR.toFixed(1) + ')');
  console.log('');
  console.log('Minimum WCAG 2.1 contrast ratio per pair across all ' + PALETTES.length + ' palettes:');
  console.log('  ' + 'pair'.padEnd(20) + 'floor'.padStart(7) + 'actual'.padStart(9) + '   minimum palette (colours)');
  for (const m of minima) {
    const label = m.rule.fg + ' / ' + m.rule.bgKey;
    console.log(
      '  ' + label.padEnd(20) + m.rule.min.toFixed(2).padStart(7) + m.ratio.toFixed(2).padStart(9) + '   ' +
      m.palette.name + ' (' + m.palette[m.rule.fg] + ' on ' + m.palette[m.rule.bgKey] + ')'
    );
  }
  console.log(bar);
}

/* ------------------------------------------------------------------ */
if (failures.length) {
  console.log('\n' + passed + ' passed, ' + failures.length + ' FAILED:');
  failures.forEach(function (f) { console.log(' - ' + f.name); });
  process.exitCode = 1;
} else {
  printSummary();
  console.log('\nAll ' + passed + ' tests passed.');
}
