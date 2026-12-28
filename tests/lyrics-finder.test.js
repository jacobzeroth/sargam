'use strict';

/**
 * Sargam lyrics-finder test suite (dependency-free, run with `node tests/lyrics-finder.test.js`).
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const LF = require('../src/lyrics-finder.js');

const SRC_PATH = path.join(__dirname, '..', 'src', 'lyrics-finder.js');

const tests = [];
function test(name, fn) { tests.push({ name: name, fn: fn }); }
function approx(actual, expected, msg) {
  assert.ok(Math.abs(actual - expected) <= 1e-6, (msg || 'approx') + ': expected ' + expected + ', got ' + actual);
}

/* ------------------------------------------------------------------ *
 *  Binary builders for synthetic media fixtures
 * ------------------------------------------------------------------ */
function concatBytes() {
  const arrays = [];
  for (let i = 0; i < arguments.length; i++) {
    const p = arguments[i];
    if (p instanceof Uint8Array) arrays.push(p);
    else if (Array.isArray(p)) arrays.push(Uint8Array.from(p));
    else throw new Error('bad part');
  }
  let total = 0;
  for (const a of arrays) total += a.length;
  const out = new Uint8Array(total);
  let off = 0;
  for (const a of arrays) { out.set(a, off); off += a.length; }
  return out;
}
function u32be(n) { return new Uint8Array([(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]); }
function u32le(n) { return new Uint8Array([n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255]); }
function synchsafe(n) { return new Uint8Array([(n >>> 21) & 127, (n >>> 14) & 127, (n >>> 7) & 127, n & 127]); }
function ascii(s) {
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 255;
  return out;
}
function utf8(s) { return new TextEncoder().encode(s); }
function encText(text, enc, bom) {
  if (enc === 0) {
    const out = new Uint8Array(text.length);
    for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i) & 255;
    return out;
  }
  if (enc === 1 || enc === 2) {
    const out = [];
    const le = enc === 1;
    if (bom) { if (le) out.push(0xff, 0xfe); else out.push(0xfe, 0xff); }
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      if (le) out.push(c & 255, (c >> 8) & 255);
      else out.push((c >> 8) & 255, c & 255);
    }
    return Uint8Array.from(out);
  }
  return utf8(text);
}
function encTerm(enc) { return (enc === 1 || enc === 2) ? new Uint8Array([0, 0]) : new Uint8Array([0]); }

/* ---- ID3 ---- */
function id3FrameObj(id, body) { return { id: id, body: body instanceof Uint8Array ? body : concatBytes(body) }; }
function id3Frame(id, body, ver) {
  const b = body instanceof Uint8Array ? body : concatBytes(body);
  if (ver === 2) {
    const sz = b.length;
    return concatBytes(ascii(id), [(sz >> 16) & 255, (sz >> 8) & 255, sz & 255], b);
  }
  const sizeBytes = ver === 4 ? synchsafe(b.length) : u32be(b.length);
  return concatBytes(ascii(id), sizeBytes, [0, 0], b);
}
function id3Tag(frames, opts) {
  opts = opts || {};
  const ver = opts.ver || 3;
  const parts = [];
  if (opts.extHeader) parts.push(opts.extHeader);
  for (const f of frames) parts.push(ver === 2 ? f : id3Frame(f.id, f.body, ver));
  if (opts.padding) parts.push(new Uint8Array(opts.padding));
  const body = concatBytes.apply(null, parts);
  const header = concatBytes(ascii('ID3'), [ver, 0, opts.flags || 0], synchsafe(body.length));
  return concatBytes(header, body);
}
function usltBody(text, enc, desc) {
  desc = desc || '';
  const wide = enc === 1 || enc === 2;
  return concatBytes([enc], ascii('eng'), encText(desc, enc === 3 ? 3 : enc, wide && desc.length > 0), encTerm(enc), encText(text, enc, wide));
}
function syltBody(entries, enc, tsFormat, contentType) {
  const wide = enc === 1 || enc === 2;
  const parts = [Uint8Array.from([enc]), ascii('eng'), Uint8Array.from([tsFormat === undefined ? 2 : tsFormat, contentType === undefined ? 1 : contentType]), encText('', enc, false), encTerm(enc)];
  for (const e of entries) {
    parts.push(encText(e.text, enc, wide && e.text.length > 0));
    parts.push(encTerm(enc));
    parts.push(u32be(e.time));
  }
  return concatBytes.apply(null, parts);
}

/* ---- MP4 ---- */
function atom(type, payload) {
  const body = payload instanceof Uint8Array ? payload : concatBytes(payload || new Uint8Array(0));
  return concatBytes(u32be(8 + body.length), ascii(type), body);
}
function atomExt(type, payload) {
  const body = payload instanceof Uint8Array ? payload : concatBytes(payload || new Uint8Array(0));
  const total = 16 + body.length;
  return concatBytes(u32be(1), ascii(type), u32be(0), u32be(total), body);
}
function mp4Data(text, typeInd) {
  typeInd = typeInd || 1;
  const payload = typeInd === 2 ? encText(text, 2, true) : utf8(text);
  return atom('data', concatBytes(u32be(typeInd), u32be(0), payload));
}
function mp4LyrAtom(text, opts) {
  opts = opts || {};
  const head = opts.extended ? atomExt : atom;
  return head('\u00A9lyr', mp4Data(text, opts.typeInd || 1));
}
function mp4File(text, opts) {
  opts = opts || {};
  const ftyp = atom('ftyp', concatBytes(ascii('M4A '), u32be(0), ascii('isomM4A ')));
  const ilst = atom('ilst', mp4LyrAtom(text, opts));
  const meta = atom('meta', concatBytes(new Uint8Array(4), atom('hdlr', new Uint8Array(24)), ilst));
  const moov = atom('moov', atom('udta', meta));
  const mdat = atom('mdat', new Uint8Array(64));
  return concatBytes(ftyp, moov, mdat);
}
function mp4NoLyrics() {
  const ftyp = atom('ftyp', concatBytes(ascii('M4A '), u32be(0), ascii('isomM4A ')));
  const moov = atom('moov', atom('mvhd', new Uint8Array(100)));
  const mdat = atom('mdat', new Uint8Array(32));
  return concatBytes(ftyp, moov, mdat);
}

/* ---- FLAC ---- */
function flacBlock(type, data, last) {
  const len = data.length;
  const hdr = new Uint8Array([(last ? 0x80 : 0) | type, (len >> 16) & 255, (len >> 8) & 255, len & 255]);
  return concatBytes(hdr, data);
}
function vorbisComment(entries, vendor) {
  vendor = vendor === undefined ? 'sargam-test' : vendor;
  const v = utf8(vendor);
  const parts = [u32le(v.length), v, u32le(entries.length)];
  for (const e of entries) {
    const b = utf8(e);
    parts.push(u32le(b.length), b);
  }
  return concatBytes.apply(null, parts);
}
function flacFile(entries, opts) {
  opts = opts || {};
  const streamInfo = flacBlock(0, new Uint8Array(34), false);
  const vcData = opts.rawVorbis || vorbisComment(entries);
  const vc = flacBlock(4, vcData, !opts.padAfter);
  let out = concatBytes(ascii('fLaC'), streamInfo, vc);
  if (opts.padAfter) out = concatBytes(out, flacBlock(1, new Uint8Array(8), true));
  return out;
}

/* ================================================================== *
 *  UMD / exports
 * ================================================================== */
test('UMD: Node require exposes the full SargamLyricsFinder API', function () {
  const keys = ['LRCLIB_BASE', 'hasUsableTitle', 'isKnownArtist', 'buildSearchUrls', 'normText', 'scoreCandidate', 'pickBest', 'extractEmbeddedLyrics', 'findOnline'];
  for (const k of keys) assert.ok(k in LF, 'missing key ' + k);
  assert.strictEqual(LF.LRCLIB_BASE, 'https://lrclib.net/api');
  assert.strictEqual(typeof LF.findOnline, 'function');
  assert.strictEqual(typeof LF.extractEmbeddedLyrics, 'function');
});

test('UMD: browser-like VM context exposes window.SargamLyricsFinder', function () {
  const src = fs.readFileSync(SRC_PATH, 'utf8');
  const win = {};
  const sandbox = { window: win, TextDecoder: TextDecoder, TextEncoder: TextEncoder, console: console, setTimeout: setTimeout, clearTimeout: clearTimeout };
  vm.runInNewContext(src, sandbox, { filename: 'lyrics-finder.js' });
  assert.ok(win.SargamLyricsFinder, 'window.SargamLyricsFinder missing');
  assert.strictEqual(typeof win.SargamLyricsFinder.buildSearchUrls, 'function');
  assert.strictEqual(win.SargamLyricsFinder.LRCLIB_BASE, 'https://lrclib.net/api');
  assert.strictEqual(win.SargamLyricsFinder.normText('  Café (Live) [HD] '), 'cafe');
  assert.strictEqual(win.SargamLyricsFinder.hasUsableTitle({ title: 'Song' }), false);
  assert.strictEqual(sandbox.SargamLyricsFinder, undefined, 'should attach to window, not the sandbox global');
});

test('UMD: no-window VM context falls back to globalThis', function () {
  const src = fs.readFileSync(SRC_PATH, 'utf8');
  const sandbox = { TextDecoder: TextDecoder, console: console };
  vm.runInNewContext(src, sandbox, { filename: 'lyrics-finder.js' });
  assert.ok(sandbox.SargamLyricsFinder, 'globalThis.SargamLyricsFinder missing');
  assert.strictEqual(typeof sandbox.SargamLyricsFinder.pickBest, 'function');
});

/* ================================================================== *
 *  hasUsableTitle / isKnownArtist
 * ================================================================== */
test('hasUsableTitle: accepts real titles, rejects missing/generic ones', function () {
  assert.strictEqual(LF.hasUsableTitle({ title: 'Kesariya' }), true);
  assert.strictEqual(LF.hasUsableTitle({ title: '  Tum Hi Ho  ' }), true);
  assert.strictEqual(LF.hasUsableTitle({ title: 'மழை' }), true);
  assert.strictEqual(LF.hasUsableTitle({ title: 'Song of the Wind' }), true);
  assert.strictEqual(LF.hasUsableTitle({ title: 'Audio Love' }), true);
  assert.strictEqual(LF.hasUsableTitle({ title: 'Track 9 Dreams' }), true);
  assert.strictEqual(LF.hasUsableTitle({ title: 'Untitled Love' }), true);
  assert.strictEqual(LF.hasUsableTitle('Just A String Title'), true);

  assert.strictEqual(LF.hasUsableTitle(null), false);
  assert.strictEqual(LF.hasUsableTitle(undefined), false);
  assert.strictEqual(LF.hasUsableTitle({}), false);
  assert.strictEqual(LF.hasUsableTitle({ title: '' }), false);
  assert.strictEqual(LF.hasUsableTitle({ title: '   ' }), false);
  assert.strictEqual(LF.hasUsableTitle({ title: 42 }), true); // numeric title "42" is not generic
  assert.strictEqual(LF.hasUsableTitle(42), false);
  for (const bad of ['Untitled', 'untitled song', 'Untitled Song', 'Unknown', 'Unknown Title', 'Unknown Track', 'unknown  track', 'Track 07', 'track 12', 'TRACK 3', 'audio', 'Song', '  song  ', 'AUDIO']) {
    assert.strictEqual(LF.hasUsableTitle({ title: bad }), false, 'expected generic: ' + bad);
  }
});

test('isKnownArtist: rejects blank and placeholder artists (case-insensitive)', function () {
  assert.strictEqual(LF.isKnownArtist('Arijit Singh'), true);
  assert.strictEqual(LF.isKnownArtist('  Shreya   Ghoshal '), true);
  assert.strictEqual(LF.isKnownArtist('Unknown Artist 2'), true);
  for (const bad of [null, undefined, '', '   ', 'Unknown artist', 'UNKNOWN ARTIST', 'unknown', 'Unknown', 'Various Artists', 'various artists', '  Various   Artists  ', 123, {}]) {
    assert.strictEqual(LF.isKnownArtist(bad), false, 'expected unknown: ' + String(bad));
  }
});

/* ================================================================== *
 *  buildSearchUrls
 * ================================================================== */
test('buildSearchUrls: full metadata produces two priority URLs', function () {
  const track = { title: '  Tum   Hi Ho  ', artist: '  Arijit   Singh ', album: '  Aashiqui   2 ' };
  const urls = LF.buildSearchUrls(track);
  assert.deepStrictEqual(urls, [
    'https://lrclib.net/api/search?track_name=Tum%20Hi%20Ho&artist_name=Arijit%20Singh&album_name=Aashiqui%202',
    'https://lrclib.net/api/search?q=Tum%20Hi%20Ho%20Arijit%20Singh'
  ]);
});

test('buildSearchUrls: album omitted when blank or "Single"; artist omitted when unknown', function () {
  for (const album of ['', '   ', 'Single', 'single', 'SINGLE', undefined, null]) {
    const urls = LF.buildSearchUrls({ title: 'Kesariya', artist: 'Arijit Singh', album: album });
    assert.strictEqual(urls[0], 'https://lrclib.net/api/search?track_name=Kesariya&artist_name=Arijit%20Singh');
    assert.strictEqual(urls[1], 'https://lrclib.net/api/search?q=Kesariya%20Arijit%20Singh');
  }
  const noArtist = LF.buildSearchUrls({ title: 'Kesariya', artist: 'Unknown artist', album: 'Brahmastra' });
  assert.strictEqual(noArtist[0], 'https://lrclib.net/api/search?track_name=Kesariya&album_name=Brahmastra');
  assert.strictEqual(noArtist[1], 'https://lrclib.net/api/search?q=Kesariya');

  const noArtistNoAlbum = LF.buildSearchUrls({ title: 'Kesariya', artist: 'Various Artists', album: 'Single' });
  assert.strictEqual(noArtistNoAlbum[0], 'https://lrclib.net/api/search?track_name=Kesariya');
  assert.strictEqual(noArtistNoAlbum[1], 'https://lrclib.net/api/search?q=Kesariya');
});

test('buildSearchUrls: encodes spaces, Unicode, &, %, + and strips nothing else from the title', function () {
  const track = { title: 'Why This Kolaveri Di & More? 100% +', artist: 'டி இமான்' };
  const urls = LF.buildSearchUrls(track);
  const encTitle = encodeURIComponent('Why This Kolaveri Di & More? 100% +');
  const encArtist = encodeURIComponent('டி இமான்');
  assert.strictEqual(urls[0], 'https://lrclib.net/api/search?track_name=' + encTitle + '&artist_name=' + encArtist);
  assert.strictEqual(urls[1], 'https://lrclib.net/api/search?q=' + encodeURIComponent('Why This Kolaveri Di & More? 100% + டி இமான்'));
  assert.ok(urls[0].indexOf('%26') !== -1 && urls[0].indexOf('%25') !== -1 && urls[0].indexOf('%2B') !== -1, 'special chars encoded');
  assert.ok(!/\s/.test(urls[0]) && !/\s/.test(urls[1]), 'no raw spaces in URLs');
});

test('buildSearchUrls: baseUrl override trims trailing slashes; unusable titles give []', function () {
  assert.deepStrictEqual(LF.buildSearchUrls({ title: 'Neon Monsoon' }, 'https://proxy.example/api///'), [
    'https://proxy.example/api/search?track_name=Neon%20Monsoon',
    'https://proxy.example/api/search?q=Neon%20Monsoon'
  ]);
  assert.deepStrictEqual(LF.buildSearchUrls({ title: 'Untitled' }), []);
  assert.deepStrictEqual(LF.buildSearchUrls({}), []);
  assert.deepStrictEqual(LF.buildSearchUrls(null), []);
  assert.deepStrictEqual(LF.buildSearchUrls(undefined, 'https://x'), []);
});

/* ================================================================== *
 *  normText
 * ================================================================== */
test('normText: lowercases, strips diacritics, brackets, dash suffixes and punctuation', function () {
  assert.strictEqual(LF.normText('  Café (From "Brahmastra") [Official Video]  '), 'cafe');
  assert.strictEqual(LF.normText('Tum Hi Ho - Remastered'), 'tum hi ho');
  assert.strictEqual(LF.normText('Kesariya (From "Brahmastra")'), 'kesariya');
  assert.strictEqual(LF.normText('Na Na Na [Live]!'), 'na na na');
  assert.strictEqual(LF.normText('Don\'t Stop, Believin\'...'), 'don t stop believin');
  assert.strictEqual(LF.normText('  Rock   &   Roll  '), 'rock roll');
  assert.strictEqual(LF.normText('Spider-Man'), 'spider man');
  assert.strictEqual(LF.normText('Élite Ünïcode'), 'elite unicode');
  assert.strictEqual(LF.normText(null), '');
  assert.strictEqual(LF.normText(undefined), '');
  assert.strictEqual(LF.normText('   '), '');
});

test('normText: keeps Unicode letters/numbers (Devanagari, Tamil, Arabic, digits)', function () {
  const hi = LF.normText('मुझको इतना बताए कोई');
  assert.ok(hi.length > 0 && /^[\u0900-\u097F ]+$/.test(hi), 'Devanagari only: ' + hi);
  assert.strictEqual(hi, LF.normText('  मुझको,  इतना... बताए कोई! '));
  const ta = LF.normText('மழை வருது 2026');
  assert.ok(/^[\u0B80-\u0BFF]+ [\u0B80-\u0BFF]+ 2026$/.test(ta), 'Tamil + digits: ' + ta);
  const ur = LF.normText('مجھ کو اتنا بتائے کوئی');
  assert.ok(ur.length > 0 && /^[\u0600-\u06FF ]+$/.test(ur), 'Arabic script only: ' + ur);
});

/* ================================================================== *
 *  scoreCandidate / pickBest
 * ================================================================== */
const TRACK = { title: 'Kesariya', artist: 'Arijit Singh', album: 'Brahmastra', duration: 268 };
function cand(over) {
  return Object.assign({ id: 1, trackName: 'Kesariya', artistName: 'Arijit Singh', albumName: 'Brahmastra', duration: 268, instrumental: false, plainLyrics: null, syncedLyrics: '[00:10.00] x' }, over || {});
}

test('scoreCandidate: exact title + artist + duration + synced = 30 + 20 + 35 + 12', function () {
  assert.strictEqual(LF.scoreCandidate(cand(), TRACK), 97);
  assert.strictEqual(LF.scoreCandidate(cand({ syncedLyrics: null, plainLyrics: 'x' }), TRACK), 85);
  assert.strictEqual(LF.scoreCandidate(cand({ plainLyrics: 'x' }), TRACK), 97, 'synced wins bonus when both exist');
});

test('scoreCandidate: duration bands (1.5 / 3.5 / 7 / 12 / >12 / >20)', function () {
  const base = { title: 'Kesariya', artist: 'Arijit Singh', duration: 200 };
  function scoreAt(delta) {
    return LF.scoreCandidate(cand({ duration: 200 + delta }), base);
  }
  assert.strictEqual(scoreAt(0), 97);
  assert.strictEqual(scoreAt(1.5), 97);
  assert.strictEqual(scoreAt(2), 87);
  assert.strictEqual(scoreAt(3.5), 87);
  assert.strictEqual(scoreAt(3.6), 74);
  assert.strictEqual(scoreAt(5), 74);
  assert.strictEqual(scoreAt(7), 74);
  assert.strictEqual(scoreAt(7.5), 62);
  assert.strictEqual(scoreAt(12), 62);
  assert.strictEqual(scoreAt(12.5), 37);
  assert.strictEqual(scoreAt(20), 37);
  assert.ok(Math.abs(scoreAt(20.01) - 36.9975) < 0.01, 'delta just over 20 heavily penalised, not rejected');
  assert.strictEqual(scoreAt(60), 27);
  assert.strictEqual(scoreAt(150), 4.5); // Shorts clip vs full song: exact match still barely positive
  assert.strictEqual(scoreAt(-1), 97, 'absolute difference used');
});

test('scoreCandidate: missing/non-positive duration skips the duration component', function () {
  const c = cand({ duration: undefined });
  assert.strictEqual(LF.scoreCandidate(c, TRACK), 62);
  assert.strictEqual(LF.scoreCandidate(cand({ duration: 0 }), TRACK), 62);
  assert.strictEqual(LF.scoreCandidate(cand({ duration: NaN }), TRACK), 62);
  assert.strictEqual(LF.scoreCandidate(cand({ duration: Infinity }), TRACK), 62);
  assert.strictEqual(LF.scoreCandidate(cand({ duration: '268' }), TRACK), 62);

  const noTrackDur = { title: 'Kesariya', artist: 'Arijit Singh' };
  assert.strictEqual(LF.scoreCandidate(cand({ duration: 268 }), noTrackDur), 62);
  assert.strictEqual(LF.scoreCandidate(cand({ duration: 268 }), noTrackDur, { duration: 0 }), 62);
  assert.strictEqual(LF.scoreCandidate(cand({ duration: 268 }), noTrackDur, { duration: -5 }), 62);
});

test('scoreCandidate: title similarity (exact 30, contains 18, Jaccard*16)', function () {
  const plainTrack = { title: 'Kesariya Song', artist: 'Arijit Singh' };
  const plain = function (trackName, artistName) {
    return LF.scoreCandidate(cand({ trackName: trackName, artistName: artistName, duration: undefined, syncedLyrics: null, plainLyrics: 'x' }), plainTrack);
  };
  assert.strictEqual(plain('Kesariya Song', 'Arijit Singh'), 50);
  assert.strictEqual(plain('Kesariya Song (From "Brahmastra")', 'Arijit Singh'), 50, 'bracketed suffix normalized away');
  assert.strictEqual(plain('Kesariya Song Lofi', 'Arijit Singh'), 38, 'candidate contains title -> 18');
  assert.strictEqual(plain('Kesariya', 'Arijit Singh'), 38, 'title contains candidate -> 18');
  approx(plain('Kesariya Tune', 'Arijit Singh'), 20 + 16 / 3, 'token Jaccard 1/3');
  approx(plain('Kesariya Tune Song', 'Arijit Singh'), 20 + 16 * (2 / 3), 'token Jaccard 2/3');
  assert.strictEqual(plain('Completely Different', 'Arijit Singh'), 20, 'no title overlap -> 0 title points');
  // missing title side
  const noTitleTrack = { artist: 'Arijit Singh' };
  assert.strictEqual(LF.scoreCandidate(cand({ duration: undefined, syncedLyrics: null, plainLyrics: 'x' }), noTitleTrack), 20);
  // plain single-token title: both contain each other's normalized text via prefix
  assert.strictEqual(LF.scoreCandidate(cand({ trackName: 'Kesariya Lofi', artistName: 'Arijit Singh', duration: undefined, syncedLyrics: null, plainLyrics: 'x' }), { title: 'Kesariya', artist: 'Arijit Singh' }), 38);
});

test('scoreCandidate: artist similarity (exact 20, contains 12, Jaccard*10, different 0, unknown skipped)', function () {
  const noDur = { duration: undefined, syncedLyrics: null, plainLyrics: 'x' };
  assert.strictEqual(LF.scoreCandidate(cand(Object.assign({ artistName: 'Arijit Singh' }, noDur)), TRACK), 50);
  assert.strictEqual(LF.scoreCandidate(cand(Object.assign({ artistName: 'Arijit' }, noDur)), TRACK), 42, 'contains -> 12');
  approx(LF.scoreCandidate(cand(Object.assign({ artistName: 'Arijit Kumar' }, noDur)), TRACK), 30 + 10 / 3, 'artist Jaccard');
  assert.strictEqual(LF.scoreCandidate(cand(Object.assign({ artistName: 'Neha Kakkar' }, noDur)), TRACK), 30, 'unknown/different artist -> 0 points, no penalty');
  assert.strictEqual(LF.scoreCandidate(cand(Object.assign({ artistName: '' }, noDur)), TRACK), 30, 'missing candidate artist -> 0 points');
  const unknownArtistTrack = { title: 'Kesariya', artist: 'Unknown artist', duration: 268 };
  assert.strictEqual(LF.scoreCandidate(cand(), unknownArtistTrack), 77, 'track artist unknown -> artist not scored');
});

test('scoreCandidate/track duration: track.duration > track.analysis.duration > opts.duration', function () {
  const c = cand({ duration: 102 });
  assert.strictEqual(LF.scoreCandidate(c, { title: 'Kesariya', artist: 'Arijit Singh', analysis: { duration: 100 } }), 87);
  assert.strictEqual(LF.scoreCandidate(c, { title: 'Kesariya', artist: 'Arijit Singh' }, { duration: 100 }), 87);
  assert.strictEqual(LF.scoreCandidate(c, { title: 'Kesariya', artist: 'Arijit Singh', duration: 0, analysis: { duration: 100 } }), 87, 'zero duration falls through to analysis');
  assert.strictEqual(LF.scoreCandidate(c, { title: 'Kesariya', artist: 'Arijit Singh', duration: 300, analysis: { duration: 100 } }, { duration: 100 }), 2, 'track.duration takes precedence (delta 198: 30+20-60+12)');
});

test('scoreCandidate: instrumental and lyric-less candidates are rejected', function () {
  assert.strictEqual(LF.scoreCandidate(cand({ instrumental: true }), TRACK), -Infinity);
  assert.strictEqual(LF.scoreCandidate(cand({ syncedLyrics: null, plainLyrics: null }), TRACK), -Infinity);
  assert.strictEqual(LF.scoreCandidate(cand({ syncedLyrics: '', plainLyrics: '   ' }), TRACK), -Infinity);
  assert.strictEqual(LF.scoreCandidate(cand({ syncedLyrics: '  \n ', plainLyrics: null }), TRACK), -Infinity);
  assert.strictEqual(LF.scoreCandidate(null, TRACK), -Infinity);
  assert.strictEqual(LF.scoreCandidate('nope', TRACK), -Infinity);
  assert.strictEqual(LF.scoreCandidate(cand({ instrumental: 'yes' }), TRACK), 97, 'only boolean true is instrumental');
});

test('pickBest: right version beats higher-title wrong-duration and lofi versions', function () {
  const list = [
    { id: 'wrong-dur', trackName: 'Kesariya', artistName: 'Arijit Singh', duration: 100, syncedLyrics: '[00:01.00] x', plainLyrics: null },
    { id: 'right', trackName: 'Kesariya', artistName: 'Arijit Singh', duration: 269, syncedLyrics: '[00:01.00] x', plainLyrics: null },
    { id: 'lofi', trackName: 'Kesariya Lofi', artistName: 'Arijit Singh', duration: 268, syncedLyrics: null, plainLyrics: 'x' }
  ];
  const best = LF.pickBest(list, TRACK);
  assert.ok(best);
  assert.strictEqual(best.candidate.id, 'right');
  assert.strictEqual(best.index, 1);
  assert.strictEqual(best.score, 97);
  assert.strictEqual(best.candidate, list[1], 'returns original candidate reference');
});

test('pickBest: prefers synced candidate on an otherwise exact tie', function () {
  const list = [
    { id: 'plain', trackName: 'Kesariya', artistName: 'Arijit Singh', duration: 268, syncedLyrics: null, plainLyrics: 'x' },
    { id: 'synced', trackName: 'Kesariya', artistName: 'Arijit Singh', duration: 268, syncedLyrics: '[00:01.00] x', plainLyrics: 'x' }
  ];
  const best = LF.pickBest(list, TRACK);
  assert.strictEqual(best.candidate.id, 'synced');
  assert.strictEqual(best.index, 1);
  assert.strictEqual(best.score, 97);
});

test('pickBest: deterministic tie-breaks (smaller duration diff, then earlier index)', function () {
  const track = { title: 'Song', artist: 'Artist', duration: 200 };
  const laterCloser = [
    { id: 'far', trackName: 'Song', artistName: 'Artist', duration: 203, syncedLyrics: '[00:01.00] a', plainLyrics: null }, // delta 3 -> 25
    { id: 'close', trackName: 'Song', artistName: 'Artist', duration: 201, syncedLyrics: '[00:01.00] b', plainLyrics: null } // delta 1 -> 35
  ];
  let best = LF.pickBest(laterCloser, track);
  assert.strictEqual(best.candidate.id, 'close');
  assert.strictEqual(best.index, 1);

  // Same score AND same delta: earlier index wins.
  const equal = [
    { id: 'a', trackName: 'Song', artistName: 'Artist', duration: 199, syncedLyrics: '[00:01.00] a', plainLyrics: null },
    { id: 'b', trackName: 'Song (Remastered)', artistName: 'Artist', duration: 201, syncedLyrics: '[00:01.00] b', plainLyrics: null }
  ];
  const first = LF.pickBest(equal, track);
  assert.strictEqual(first.candidate.id, 'a');
  assert.strictEqual(first.index, 0);
  for (let i = 0; i < 5; i++) {
    const again = LF.pickBest(equal, track);
    assert.strictEqual(again.candidate.id, first.candidate.id);
    assert.strictEqual(again.index, first.index);
    assert.strictEqual(again.score, first.score);
  }

  // Reversed input order must not change the winner when scores differ:
  // an exact-title match (97) beats a merely-containing title (85) from any position.
  // (Note: 'Song (Remastered)' above scores equal to 'Song' because normText strips
  // the bracketed suffix — that is why this case uses a genuinely weaker title.)
  const rev = [
    { id: 'b', trackName: 'Song Forever', artistName: 'Artist', duration: 201, syncedLyrics: '[00:01.00] b', plainLyrics: null },
    { id: 'a', trackName: 'Song', artistName: 'Artist', duration: 199, syncedLyrics: '[00:01.00] a', plainLyrics: null }
  ];
  const second = LF.pickBest(rev, track);
  assert.strictEqual(second.candidate.id, 'a');
  assert.strictEqual(second.index, 1);
});

test('pickBest: empty/all-invalid input -> null; no input mutation', function () {
  assert.strictEqual(LF.pickBest([], TRACK), null);
  assert.strictEqual(LF.pickBest(null, TRACK), null);
  assert.strictEqual(LF.pickBest([cand({ instrumental: true }), cand({ syncedLyrics: null, plainLyrics: '' }), null], TRACK), null);
  const list = [
    cand({ id: 1, duration: 260 }),
    cand({ id: 2, duration: 268 }),
    cand({ id: 3, trackName: 'Kesariya Lofi', syncedLyrics: null, plainLyrics: 'x' })
  ];
  const before = JSON.stringify(list);
  const refs = list.slice();
  const best = LF.pickBest(list, TRACK);
  assert.strictEqual(JSON.stringify(list), before, 'array/candidates mutated');
  assert.strictEqual(list.length, 3);
  for (let i = 0; i < list.length; i++) assert.strictEqual(list[i], refs[i]);
  assert.strictEqual(best.candidate.id, 2);
});

test('pickBest: far-duration candidates heavily penalised; closer duration wins, exact clip matches still eligible', function () {
  const far = { id: 'far', trackName: 'Kesariya', artistName: 'Arijit Singh', duration: 247.9, syncedLyrics: '[00:01.00] x', plainLyrics: 'x' }; // delta 20.1
  assert.ok(LF.scoreCandidate(far, TRACK) > 0 && LF.scoreCandidate(far, TRACK) < 37, 'far exact match penalised but positive');
  assert.strictEqual(LF.pickBest([far], TRACK).candidate.id, 'far');
  const edge = Object.assign({}, far, { id: 'edge', duration: 248 }); // delta 20 -> -25 + 62 = 37
  const best = LF.pickBest([far, edge], TRACK);
  assert.strictEqual(best.candidate.id, 'edge');
  assert.strictEqual(best.score, 37);
});

/* ------------------------------------------------------------------ *
 *  Runner (was missing: the suite registered tests but never ran them)
 * ------------------------------------------------------------------ */
let passed = 0;
const failures = [];
for (const t of tests) {
  try {
    t.fn();
    passed++;
    console.log('ok   - ' + t.name);
  } catch (e) {
    failures.push(t.name);
    console.error('FAIL - ' + t.name + '\n       ' + (e && e.message ? e.message : e));
  }
}
console.log('\n' + passed + '/' + tests.length + ' tests passed' + (failures.length ? ' — FAILURES: ' + failures.join('; ') : ''));
process.exit(failures.length ? 1 : 0);
