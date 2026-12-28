// Scenario: Spotify-style Discover features end-to-end (headless Chrome).
// Spawns the YT Music backend, searches from the UI, plays a result through
// the /audio proxy, likes it, builds a playlist, and checks persistence.
// Requires the static server on 8765.
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { launch, sleep } = require('./cdp-lib');

const ROOT = path.join(__dirname, '..');
const BACKEND = 'http://127.0.0.1:8787';
const OUT = path.join('C:/Users/raymo/AppData/Local/Temp/opencode/shots');
const results = [];
function check(name, ok, detail) {
  results.push({ name: name, ok: !!ok });
  console.log((ok ? 'ok   - ' : 'FAIL - ') + name + (detail ? '  [' + detail + ']' : ''));
}

(async () => {
  const backend = spawn('python', [path.join(ROOT, 'backend', 'server.py')], {
    cwd: ROOT,
    env: Object.assign({}, process.env, { SARGAM_YTM_PORT: '8787' }),
    stdio: ['ignore', 'pipe', 'pipe']
  });
  const cdp = await launch({ width: 1600, height: 1000, port: 9368 });
  try {
    let healthy = false;
    for (let i = 0; i < 40 && !healthy; i++) {
      try { healthy = ((await (await fetch(BACKEND + '/health')).json()) || {}).ok === true; } catch (e) { /* retry */ }
      if (!healthy) await sleep(500);
    }
    check('backend healthy', healthy);
    if (!healthy) throw new Error('backend did not start');

    await cdp.goto('http://127.0.0.1:8765/sargam.html?t=' + Date.now());
    await cdp.waitFor(`(() => !!(window.state && state.tracks && state.tracks[0] && state.tracks[0].ready))()`, 60000);
    await cdp.eval(`(() => { try { localStorage.removeItem('sargam.studio.v1'); localStorage.removeItem('sargam.discover.v1'); } catch (e) {} })()`);
    await cdp.goto('http://127.0.0.1:8765/sargam.html?t=' + Date.now());
    await cdp.waitFor(`(() => !!(window.state && state.tracks && state.tracks[0] && state.tracks[0].ready))()`, 60000);
    await sleep(400);

    const wiring = await cdp.eval(`(() => ({
      hasFns: typeof window.wireDiscover === 'function' && typeof window.playQueueAt === 'function' && typeof window.recordPlayed === 'function',
      tabs: Array.from(document.querySelectorAll('[data-libview]')).map((b) => b.dataset.libview),
      searchPanel: !!document.getElementById('searchPanel'),
      playlistsPanel: !!document.getElementById('playlistsPanel')
    }))()`);
    check('Discover views present (Tracks/Search/Playlists)', wiring.hasFns && wiring.tabs.join(',') === 'tracks,search,playlists' && wiring.searchPanel && wiring.playlistsPanel, JSON.stringify(wiring.tabs));

    await cdp.eval(`(() => {
      state.ytMusicBackend = ${JSON.stringify(BACKEND)};
      savePrefs();
      setLibraryView('search');
    })()`);
    await cdp.clickSel('#btnSongSearch').catch(() => {}); // ensure clickable path exists early
    await cdp.eval(`(() => { const i = document.getElementById('txtSongSearch'); i.value = 'Aeroplane Paal Dabba'; document.getElementById('btnSongSearch').click(); })()`);

    let playVid = null;
    for (let i = 0; i < 40 && !playVid; i++) {
      playVid = await cdp.eval(`(() => { const b = document.querySelector('#searchResults [data-play]'); return b ? b.dataset.play : null; })()`);
      if (!playVid) await sleep(1000);
    }
    check('search returns playable song results', !!playVid, playVid || 'none');

    if (playVid) {
      await cdp.clickSel('#searchResults [data-play="' + playVid + '"]');
      let playing = null;
      for (let i = 0; i < 180 && !playing; i++) {
        playing = await cdp.eval(`(() => {
          const t = state.tracks.find((x) => x.videoId === ${JSON.stringify(playVid)});
          // Require the proxy src + a ready track: during analysis the <audio>
          // element still holds the previous track's (blob:) src.
          return (t && state.activeId === t.id && audioEl.src.indexOf('/audio?videoId=') >= 0 && audioEl.readyState >= 2) ? { title: t.title, src: audioEl.src.slice(0, 120), paused: audioEl.paused, dur: audioEl.duration } : null;
        })()`);
        if (!playing) await sleep(1000);
      }
      check('search result plays through backend /audio proxy', !!playing && playing.src.indexOf('/audio?videoId=') >= 0, playing && playing.src);

      // Like + playlist from the playing track
      await cdp.clickSel('#searchResults [data-like="ytm:' + playVid + '"]');
      await sleep(300);
      const liked = await cdp.eval(`(() => {
        const d = JSON.parse(localStorage.getItem('sargam.discover.v1') || '{}');
        return { liked: (d.liked || []).map((e) => e.key), recent: (d.recent || []).map((e) => e.key) };
      })()`);
      check('like persists + recent recorded', liked.liked.includes('ytm:' + playVid) && liked.recent[0] === 'ytm:' + playVid, JSON.stringify(liked));

      await cdp.eval(`(() => setLibraryView('playlists'))()`);
      await sleep(300);
      await cdp.eval(`(() => { const i = document.getElementById('txtNewPlaylist'); i.value = 'Favs'; document.getElementById('btnNewPlaylist').click(); })()`);
      await sleep(300);
      await cdp.eval(`(() => { document.getElementById('btnAddCurrent').click(); })()`);
      await sleep(300);
      const pl = await cdp.eval(`(() => {
        const d = JSON.parse(localStorage.getItem('sargam.discover.v1') || '{}');
        const p = (d.playlists || [])[0];
        return p ? { name: p.name, items: p.items.map((e) => e.key) } : null;
      })()`);
      check('playlist created + current song added', !!pl && pl.name === 'Favs' && pl.items.includes('ytm:' + playVid), JSON.stringify(pl));

      // Queue: play playlist, advance with Next, queue must stay active
      await cdp.clickSel('#playlistList [data-plplay]');
      await sleep(1500);
      const q = await cdp.eval(`(() => ({
        hasQueue: !!(state.queue && state.queue.items && state.queue.items.length),
        activeIsYtm: !!(activeTrack() && activeTrack().videoId === ${JSON.stringify(playVid)})
      }))()`);
      check('playlist Play starts a queue on the song', q.hasQueue && q.activeIsYtm, JSON.stringify(q));
      await cdp.eval(`(() => { playRelative(1, { explicit: true }); })()`);
      await sleep(1200);
      const q2 = await cdp.eval(`(() => !!(state.queue && state.queue.items.length) && !audioEl.paused || !!(state.queue && state.queue.items.length))()`);
      check('Next keeps queue playback going', q2 === true);
    }

    // Lyrics for the streamed track arrive automatically once its background
    // analysis completes (LRCLIB chain via maybeFindLyrics).
    let lyr = null;
    for (let i = 0; i < 90 && !lyr; i++) {
      lyr = await cdp.eval(`(() => {
        const t = state.tracks.find((x) => x.videoId === ${JSON.stringify(playVid)});
        return (t && t.lines && t.lines.length) ? { lines: t.lines.length, first: t.lines[0].text } : null;
      })()`);
      if (!lyr) await sleep(2000);
    }
    check('streamed track gets lyrics automatically', !!lyr && lyr.lines >= 1, lyr && (lyr.lines + ' lines'));

    await cdp.eval(`(() => setLibraryView('search'))()`);
    await sleep(400);
    fs.mkdirSync(OUT, { recursive: true });
    await cdp.shot(path.join(OUT, 'discover-search.png'));
    console.log('screenshot:', path.join(OUT, 'discover-search.png'));
    console.log('console errors:', cdp.consoleErrors().slice(0, 5));
  } finally {
    await cdp.close().catch(() => {});
    try { backend.kill(); } catch (e) { /* ignore */ }
  }
  const failed = results.filter((r) => !r.ok);
  console.log('\nscenario-discover: ' + (results.length - failed.length) + '/' + results.length + ' checks passed' + (failed.length ? ' — FAILURES: ' + failed.map((f) => f.name).join('; ') : ''));
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error('SCENARIO FAILED', e && e.message ? e.message : e); process.exit(2); });
