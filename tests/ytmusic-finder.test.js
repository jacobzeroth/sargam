'use strict';

/**
 * Sargam YouTube Music finder client tests (dependency-free, mock fetch).
 * Run: node tests/ytmusic-finder.test.js
 */
const assert = require('assert');
const YTM = require('../src/ytmusic-finder.js');

const tests = [];
function test(name, fn) { tests.push({ name: name, fn: fn }); }

test('UMD: Node require exposes the SargamYtMusic API', () => {
  for (const k of ['buildLyricsUrl', 'mapResponse', 'hasUsableTitle', 'trackDurationOf', 'findOnline']) {
    assert.strictEqual(typeof YTM[k], 'function', k);
  }
});

test('hasUsableTitle: real titles accepted, generic/missing rejected', () => {
  assert.strictEqual(YTM.hasUsableTitle({ title: 'Aeroplane' }), true);
  assert.strictEqual(YTM.hasUsableTitle('Aeroplane'), true);
  assert.strictEqual(YTM.hasUsableTitle({ title: 'Unknown Track' }), false);
  assert.strictEqual(YTM.hasUsableTitle({ title: 'unknown  track' }), false);
  assert.strictEqual(YTM.hasUsableTitle({ title: '' }), false);
  assert.strictEqual(YTM.hasUsableTitle(null), false);
  assert.strictEqual(YTM.hasUsableTitle({}), false);
});

test('buildLyricsUrl: encodes params, strips trailing slash, omits empty fields', () => {
  const url = YTM.buildLyricsUrl('http://127.0.0.1:8787/', { title: 'Aero Plane & Co', artist: 'Paal Dabba', album: '', duration: 168.4 });
  assert.ok(url.startsWith('http://127.0.0.1:8787/lyrics?'), url);
  assert.ok(url.includes('title=Aero+Plane+%26+Co') || url.includes('title=Aero%20Plane%20%26%20Co'), url);
  assert.ok(url.includes('artist=Paal+Dabba') || url.includes('artist=Paal%20Dabba'), url);
  assert.ok(url.includes('duration=168'), url);
  assert.ok(!url.includes('album='), 'empty album omitted: ' + url);
  const bare = YTM.buildLyricsUrl('http://127.0.0.1:8787', { title: 'X' });
  assert.ok(!bare.includes('duration=') && !bare.includes('artist='), bare);
});

test('trackDurationOf: track.duration > analysis.duration > opts.duration', () => {
  assert.strictEqual(YTM.trackDurationOf({ duration: 12, analysis: { duration: 9 } }, { duration: 7 }), 12);
  assert.strictEqual(YTM.trackDurationOf({ analysis: { duration: 9 } }, { duration: 7 }), 9);
  assert.strictEqual(YTM.trackDurationOf({}, { duration: 7 }), 7);
  assert.strictEqual(YTM.trackDurationOf({ duration: 0 }, {}), null);
});

test('mapResponse: found synced/plain, not-found, needs-info, error, garbage', () => {
  const found = YTM.mapResponse({ status: 'found', sync: 'synced', lyrics: '[00:01.00] hi', title: 'Aeroplane', artist: 'Paal Dabba', videoId: 'SXWIeMZy2UY', duration: 169, score: 4.25 });
  assert.strictEqual(found.status, 'found');
  assert.strictEqual(found.sync, 'synced');
  assert.strictEqual(found.meta.videoId, 'SXWIeMZy2UY');
  assert.strictEqual(YTM.mapResponse({ status: 'found', lyrics: 'plain words' }).sync, 'plain');
  assert.strictEqual(YTM.mapResponse({ status: 'found', lyrics: '  ' }).status, 'not-found');
  assert.strictEqual(YTM.mapResponse({ status: 'not-found' }).status, 'not-found');
  assert.deepStrictEqual(YTM.mapResponse({ status: 'needs-info', field: 'title' }), { status: 'needs-info', field: 'title' });
  assert.strictEqual(YTM.mapResponse({ status: 'error', error: 'boom' }).error, 'boom');
  assert.strictEqual(YTM.mapResponse(null).status, 'error');
  assert.strictEqual(YTM.mapResponse('nope').status, 'error');
});

test('findOnline: guards (no base URL, no usable title) never call fetch', async () => {
  let called = false;
  const fetchFn = async () => { called = true; return { ok: true, status: 200, json: async () => ({}) }; };
  assert.strictEqual((await YTM.findOnline({ title: 'X' }, { fetchFn })).status, 'error');
  assert.strictEqual((await YTM.findOnline({ title: 'Unknown' }, { baseUrl: 'http://127.0.0.1:8787', fetchFn })).status, 'needs-info');
  assert.strictEqual(called, false);
});

test('findOnline: found path builds the right URL and maps the response', async () => {
  let seenUrl = null;
  const fetchFn = async (url) => {
    seenUrl = url;
    return { ok: true, status: 200, json: async () => ({ status: 'found', sync: 'synced', lyrics: '[00:16.80] lyric', title: 'Aeroplane', artist: 'Paal Dabba', videoId: 'SXWIeMZy2UY', duration: 169 }) };
  };
  const res = await YTM.findOnline({ title: 'Aeroplane', artist: 'Paal Dabba', duration: 18.1 }, { baseUrl: 'http://127.0.0.1:8787/', fetchFn });
  assert.strictEqual(res.status, 'found');
  assert.strictEqual(res.sync, 'synced');
  assert.ok(seenUrl.startsWith('http://127.0.0.1:8787/lyrics?'), seenUrl);
  assert.ok(seenUrl.includes('duration=18'), seenUrl);
});

test('findOnline: HTTP errors and network failures become typed errors, never throws', async () => {
  const http500 = await YTM.findOnline({ title: 'X Song' }, { baseUrl: 'http://127.0.0.1:8787', fetchFn: async () => ({ ok: false, status: 500, json: async () => ({}) }) });
  assert.strictEqual(http500.status, 'error');
  assert.ok(/500/.test(http500.error), http500.error);
  const netErr = await YTM.findOnline({ title: 'X Song' }, { baseUrl: 'http://127.0.0.1:8787', fetchFn: async () => { throw new Error('Failed to fetch'); } });
  assert.strictEqual(netErr.status, 'error');
  assert.ok(/Failed to fetch/.test(netErr.error), netErr.error);
  const badJson = await YTM.findOnline({ title: 'X Song' }, { baseUrl: 'http://127.0.0.1:8787', fetchFn: async () => ({ ok: true, status: 200, json: async () => { throw new Error('no json'); } }) });
  assert.strictEqual(badJson.status, 'error');
});

(async () => {
  let passed = 0;
  const failures = [];
  for (const t of tests) {
    try {
      await t.fn();
      passed++;
      console.log('ok   - ' + t.name);
    } catch (e) {
      failures.push(t.name);
      console.error('FAIL - ' + t.name + '\n       ' + (e && e.message ? e.message : e));
    }
  }
  console.log('\n' + passed + '/' + tests.length + ' tests passed' + (failures.length ? ' — FAILURES: ' + failures.join('; ') : ''));
  process.exit(failures.length ? 1 : 0);
})();
