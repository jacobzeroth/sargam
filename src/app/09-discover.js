/* ═══ 09 · Discover: song/playlist search (YT Music backend), playlists, Liked Songs, Recently Played, play queue ═══ */
(function (global) {
  'use strict';
  // Get dependencies from SargamApp
  const SargamApp = global.SargamApp || {};
  const state = SargamApp.state;
  const YTM = SargamApp.YTM || global.SargamYtMusic || {};

  const $ = (id) => document.getElementById(id);
  const qs = (sel, root = document) => root.querySelector(sel);
  const qsa = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function fmtTime(sec) { sec = Math.max(0, Number(sec) || 0); const m = Math.floor(sec / 60), s = Math.floor(sec % 60); return m + ':' + pad2(s); }
  function hashStr(s) { let h = 2166136261; s = String(s || ''); for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
  function activeTrack() { return state.tracks.find((t) => t.id === state.activeId) || null; }
  function toast(html, icon = 'check', kind = '') { if (global.toast) global.toast(html, icon, kind); }
  function selectTrack(id, opts) { if (global.selectTrack) return global.selectTrack(id, opts); }
  function renderTrackList() { if (global.renderTrackList) global.renderTrackList(); }
  function findLyricsForTrack(track, opts) { if (global.findLyricsForTrack) return global.findLyricsForTrack(track, opts); }
  function trackDuration(t) { if (global.trackDuration) return global.trackDuration(t); return t && t.duration ? t.duration : 0; }

  const DISCOVER_KEY = 'sargam.discover.v1';
  const MOTIFS = ['rain', 'moon', 'monsoon', 'stars', 'fields'];
  let store = { playlists: [], liked: [], recent: [] };
  let lastSearchResults = [];
  let lastSearchType = 'songs';
  let searching = false;
  let openPl = null; // { id, title, tracks } for an opened search playlist/album

  /* ── Persistence ── */
  function validEntry(e) { return !!(e && typeof e === 'object' && typeof e.key === 'string' && e.key); }
  function loadDiscover() {
    try {
      const p = JSON.parse(localStorage.getItem(DISCOVER_KEY) || 'null');
      if (p && typeof p === 'object') {
        if (Array.isArray(p.playlists)) store.playlists = p.playlists.filter((pl) => pl && pl.id && typeof pl.name === 'string' && Array.isArray(pl.items));
        if (Array.isArray(p.liked)) store.liked = p.liked.filter(validEntry);
        if (Array.isArray(p.recent)) store.recent = p.recent.filter(validEntry).slice(0, 30);
        store.playlists.forEach((pl) => { pl.items = (pl.items || []).filter(validEntry); });
      }
    } catch (e) { /* fresh store */ }
  }
  function saveDiscover() {
    try { localStorage.setItem(DISCOVER_KEY, JSON.stringify(store)); } catch (e) { /* ignore */ }
  }

  /* ── Entries (playlist/liked/recent items) ── */
  function keyForTrack(t) {
    if (!t) return null;
    return t.videoId ? 'ytm:' + t.videoId : 'loc:' + t.id;
  }
  function entryForTrack(t) {
    if (!t) return null;
    return {
      key: keyForTrack(t), kind: t.videoId ? 'ytm' : 'local',
      trackId: t.videoId ? null : t.id, videoId: t.videoId || null,
      title: t.title || '', artist: t.artist || '', album: t.album || '',
      duration: Math.round(Number(trackDuration(t)) || 0), thumb: t._ytThumb || ''
    };
  }
  function entryForItem(it) {
    if (!it || !it.videoId) return null;
    return {
      key: 'ytm:' + it.videoId, kind: 'ytm', trackId: null, videoId: it.videoId,
      title: it.title || '', artist: it.artist || '', album: it.album || '',
      duration: it.duration || 0, thumb: it.thumb || ''
    };
  }
  function findEntrySnapshot(key) {
    if (!key) return null;
    const inLiked = store.liked.find((e) => e.key === key);
    if (inLiked) return inLiked;
    if (key.indexOf('loc:') === 0) {
      const t = state.tracks.find((x) => ('loc:' + x.id) === key);
      return t ? entryForTrack(t) : null;
    }
    if (key.indexOf('ytm:') === 0) {
      const vid = key.slice(4);
      const t = state.tracks.find((x) => x.videoId === vid);
      if (t) return entryForTrack(t);
      const r = lastSearchResults.find((x) => x.videoId === vid);
      if (r) return entryForItem(r);
      if (openPl) {
        const o = openPl.tracks.find((x) => x.videoId === vid);
        if (o) return entryForItem(o);
      }
    }
    return null;
  }
  function isLikedKey(key) {
    return !!key && store.liked.some((e) => e.key === key);
  }
  function toggleLikeKey(key) {
    if (!key) return;
    const i = store.liked.findIndex((e) => e.key === key);
    if (i >= 0) {
      store.liked.splice(i, 1);
      toast('Removed from <b>Liked Songs</b>', 'check');
    } else {
      const e = findEntrySnapshot(key);
      if (!e) return;
      store.liked.unshift(e);
      toast('<b>Liked</b> — added to Liked Songs', 'check');
    }
    saveDiscover();
    renderTrackList();
    refreshDiscoverViews();
  }
  function recordPlayed(track) {
    const e = entryForTrack(track);
    if (!e) return;
    if (store.recent[0] && store.recent[0].key === e.key) return;
    store.recent = store.recent.filter((x) => x.key !== e.key);
    store.recent.unshift(e);
    store.recent = store.recent.slice(0, 30);
    saveDiscover();
    if (state.libraryView === 'playlists' && state.activePlaylist === '__recent') renderPlaylistDetail();
  }

  /* ── Playback resolution + queue ── */
  function ensureYtmTrack(entry) {
    if (!entry || !entry.videoId) return null;
    const existing = state.tracks.find((t) => t.videoId === entry.videoId);
    if (existing) return existing;
    const backend = String(state.ytMusicBackend || '').trim();
    if (!backend || !YTM.audioUrl) return null;
    const t = {
      id: 'yt-' + entry.videoId, isDemo: false, source: 'ytmusic', videoId: entry.videoId,
      title: entry.title || 'Unknown title', titleNative: entry.title || '', artist: entry.artist || 'Unknown artist',
      album: entry.album || 'YouTube Music', year: new Date().getFullYear(), genre: 'YouTube Music',
      lang: 'en', langName: 'English', nativeName: 'English', langOverride: null,
      sound: '', bpm: null, rootPc: 0, mode: '', keyLabel: '', mood: '', moodLine: 'YouTube Music',
      paletteId: null, motif: MOTIFS[hashStr(entry.videoId) % MOTIFS.length], description: '',
      lines: [], audioUrl: YTM.audioUrl(backend, entry.videoId), file: null,
      coverUrl: null, coverImgEl: null, _ytThumb: entry.thumb || '',
      analysis: null, langInfo: null, ready: false, duration: entry.duration || 0
    };
    state.tracks.unshift(t);
    renderTrackList();
    return t;
  }
  function resolveEntryTrack(entry) {
    if (!entry) return null;
    if (entry.kind === 'ytm' || entry.videoId) return ensureYtmTrack(entry);
    const tid = entry.trackId || (entry.key && entry.key.indexOf('loc:') === 0 ? entry.key.slice(4) : null);
    return tid ? (state.tracks.find((t) => t.id === tid) || null) : null;
  }
  function maybeFindLyrics(t) {
    if (t && t.source === 'ytmusic' && t.ready && !(t.lines && t.lines.length) && !t._findTried) {
      t._findTried = true;
      Promise.resolve(findLyricsForTrack(t, { auto: true })).catch(() => {});
    }
  }
  function playResolvedTrack(t) {
    const p = selectTrack(t.id, { play: true });
    if (p && typeof p.then === 'function') p.then(() => maybeFindLyrics(t)).catch(() => {});
    else maybeFindLyrics(t);
  }
  function playEntry(entry, queueCtx) {
    const t = resolveEntryTrack(entry);
    if (!t) {
      toast('Could not play this: check the file is still in the library, or configure the YouTube Music backend in the Lyrics panel.', 'alert', 'error');
      return false;
    }
    state.queue = queueCtx || null;
    if (queueCtx) state.queue.index = queueCtx.index || 0;
    playResolvedTrack(t);
    return true;
  }
  function playQueueAt(index, dir) {
    const q = state.queue;
    if (!q || !q.items || !q.items.length) return false;
    const stepDir = dir < 0 ? -1 : 1;
    for (let ni = index; ni >= 0 && ni < q.items.length; ni += stepDir) {
      const t = resolveEntryTrack(q.items[ni]);
      if (!t) continue;
      q.index = ni;
      playResolvedTrack(t);
      return true;
    }
    return false;
  }
  function startQueue(playlistId, items, startIndex) {
    if (!items || !items.length) { toast('This playlist is empty.', 'alert', 'error'); return false; }
    state.queue = { playlistId: playlistId, items: items.slice(), index: 0 };
    return playQueueAt(startIndex || 0, 1);
  }
  function clearQueue() { state.queue = null; }

  /* ── Playlist operations ── */
  function findPlaylist(id) { return store.playlists.find((p) => p.id === id) || null; }
  function itemsOf(id) {
    if (id === '__liked') return store.liked;
    if (id === '__recent') return store.recent;
    const pl = findPlaylist(id);
    return pl ? pl.items : [];
  }
  function createPlaylist() {
    const input = $('txtNewPlaylist');
    const name = input ? input.value.trim() : '';
    if (!name) { toast('Name your playlist first.', 'alert', 'error'); return; }
    const pl = { id: 'pl-' + Date.now().toString(36) + '-' + Math.floor(Math.random() * 46656).toString(36), name: name, items: [] };
    store.playlists.push(pl);
    if (input) input.value = '';
    saveDiscover();
    renderPlaylists();
    refreshDiscoverViews();
    toast('<b>Playlist created</b> — ' + esc(name), 'check');
  }
  function deletePlaylist(id) {
    const pl = findPlaylist(id);
    if (!pl) return;
    store.playlists = store.playlists.filter((p) => p.id !== id);
    if (state.activePlaylist === id) state.activePlaylist = null;
    saveDiscover();
    renderPlaylists();
    renderPlaylistDetail();
    refreshDiscoverViews();
    toast('Deleted playlist <b>' + esc(pl.name) + '</b>', 'check');
  }
  function addEntryToPlaylist(pid, entry) {
    const pl = pid ? findPlaylist(pid) : null;
    if (!pl) { toast('Create a playlist first (Playlists tab), then add songs to it.', 'alert', 'error'); return false; }
    if (!entry || !entry.key) return false;
    if (pl.items.some((e) => e.key === entry.key)) { toast('Already in <b>' + esc(pl.name) + '</b>', 'check'); return false; }
    pl.items.push(entry);
    saveDiscover();
    if (state.activePlaylist === pl.id) renderPlaylistDetail();
    toast('Added to <b>' + esc(pl.name) + '</b>', 'check');
    return true;
  }
  function addCurrentToPlaylist() {
    const t = activeTrack();
    if (!t) { toast('Load a song first, then add it to a playlist.', 'alert', 'error'); return; }
    const sel = $('selAddPlaylist');
    addEntryToPlaylist(sel ? sel.value : '', entryForTrack(t));
  }

  /* ── Library views ── */
  function renderLibraryView() {
    const v = state.libraryView || 'tracks';
    qsa('[data-libview]').forEach((b) => b.classList.toggle('is-active', b.dataset.libview === v));
    const tracks = $('trackList'), filters = $('libraryFilters');
    const sp = $('searchPanel'), pp = $('playlistsPanel');
    if (tracks) tracks.hidden = v !== 'tracks';
    if (filters) filters.hidden = v !== 'tracks';
    if (sp) sp.hidden = v !== 'search';
    if (pp) pp.hidden = v !== 'playlists';
    if (v === 'playlists') { renderPlaylists(); renderPlaylistDetail(); }
  }
  function setLibraryView(v) {
    state.libraryView = (v === 'search' || v === 'playlists') ? v : 'tracks';
    renderLibraryView();
  }

  /* ── Search ── */
  function playlistOptionsHtml() {
    if (!store.playlists.length) return '<option value="">No playlists yet</option>';
    return store.playlists.map((p) => '<option value="' + esc(p.id) + '">' + esc(p.name) + '</option>').join('');
  }
  function thumbHtml(it) {
    return it.thumb
      ? '<img class="sr-thumb" src="' + esc(it.thumb) + '" alt="" loading="lazy" referrerpolicy="no-referrer">'
      : '<span class="sr-thumb sr-thumb-ph">♪</span>';
  }
  function likeBtnHtml(key) {
    return '<button class="mini-action like-btn' + (isLikedKey(key) ? ' is-liked' : '') + '" type="button" data-like="' + esc(key) + '" title="Like" aria-label="Like">♥</button>';
  }
  function addHtml(key) {
    return '<span class="sr-add"><select data-addsel aria-label="Playlist">' + playlistOptionsHtml() + '</select><button class="mini-action" type="button" data-add="' + esc(key) + '" title="Add to playlist">+ List</button></span>';
  }
  function songRowHtml(it) {
    const key = 'ytm:' + it.videoId;
    const sub = [it.artist, it.album].filter(Boolean).join(' · ');
    return '<div class="sr-row">' + thumbHtml(it)
      + '<span class="sr-meta"><span class="sr-title">' + esc(it.title || 'Unknown title') + '</span><span class="sr-sub">' + esc(sub) + '</span></span>'
      + '<span class="sr-dur">' + (it.duration ? fmtTime(it.duration) : '') + '</span>'
      + '<button class="mini-action" type="button" data-play="' + esc(it.videoId) + '">Play</button>'
      + likeBtnHtml(key) + addHtml(key) + '</div>';
  }
  function playlistRowHtml(it) {
    const id = it.playlistId || it.browseId || '';
    const sub = [it.artist, it.album].filter(Boolean).join(' · ');
    return '<div class="sr-row">' + thumbHtml(it)
      + '<span class="sr-meta"><span class="sr-title">' + esc(it.title || 'Untitled playlist') + '</span><span class="sr-sub">' + esc(sub || it.kind) + '</span></span>'
      + '<button class="mini-action" type="button" data-openpl="' + esc(id) + '">Open</button></div>';
  }
  function renderSearchResults() {
    const host = $('searchResults');
    if (!host) return;
    if (openPl) { renderOpenPlaylist(); return; }
    if (!lastSearchResults.length) {
      host.innerHTML = '<div class="library-empty">No results yet.<br>Search for a song or playlist above.</div>';
      return;
    }
    host.innerHTML = lastSearchResults.map((it) => (it.kind === 'song' || it.videoId) ? songRowHtml(it) : playlistRowHtml(it)).join('');
  }
  function renderOpenPlaylist() {
    const host = $('searchResults');
    if (!host || !openPl) return;
    const head = '<div class="pl-detail-head"><button class="mini-action" type="button" data-plback="1">← Back</button><span class="sr-title">' + esc(openPl.title || 'Playlist') + '</span><button class="mini-action" type="button" data-plplayall="1">Play all</button></div>';
    const rows = openPl.tracks.map((it, i) => {
      const key = 'ytm:' + it.videoId;
      const sub = [it.artist, it.album].filter(Boolean).join(' · ');
      return '<div class="sr-row">' + thumbHtml(it)
        + '<span class="sr-meta"><span class="sr-title">' + esc(it.title || 'Unknown title') + '</span><span class="sr-sub">' + esc(sub) + '</span></span>'
        + '<span class="sr-dur">' + (it.duration ? fmtTime(it.duration) : '') + '</span>'
        + '<button class="mini-action" type="button" data-plplay="' + i + '">Play</button>'
        + likeBtnHtml(key) + addHtml(key) + '</div>';
    }).join('');
    host.innerHTML = head + (rows || '<div class="library-empty">This playlist has no playable tracks.</div>');
  }
  async function openSearchPlaylist(id) {
    const note = $('searchNote');
    const backend = String(state.ytMusicBackend || '').trim();
    if (!backend || !id) return;
    if (note) note.textContent = 'Loading playlist…';
    const res = await YTM.getPlaylistTracks(backend, id, { timeoutMs: 20000 });
    if (!res || res.status !== 'ok') {
      if (note) note.textContent = 'Could not load that playlist' + (res && res.error ? ' (' + res.error + ')' : '') + '.';
      return;
    }
    openPl = { id: id, title: res.title || '', tracks: res.tracks || [] };
    if (note) note.textContent = openPl.tracks.length + ' tracks · YouTube Music';
    renderSearchResults();
  }
  async function doSearch() {
    const input = $('txtSongSearch'), note = $('searchNote');
    const q = input ? input.value.trim() : '';
    const typeEl = $('selSearchType');
    const type = typeEl ? typeEl.value : 'songs';
    if (!q) { if (note) note.textContent = 'Type a song, artist or playlist name, then press Search.'; return; }
    const backend = String(state.ytMusicBackend || '').trim();
    if (!backend) {
      if (note) note.innerHTML = 'No backend URL set — Search needs one. Paste the shared backend URL (see README), a local <b>http://127.0.0.1:8787</b> (run <b>backend/server.py</b>), or any deployed backend URL in the Lyrics panel.';
      const host = $('searchResults');
      if (host) host.innerHTML = '';
      return;
    }
    if (searching) return;
    searching = true;
    openPl = null;
    if (note) note.textContent = 'Searching YouTube Music…';
    const res = await YTM.searchSongs(backend, q, { type: type, limit: 20, timeoutMs: 20000 });
    searching = false;
    if (!res || res.status !== 'ok') {
      if (note) note.textContent = 'Search failed' + (res && res.error ? ' (' + res.error + ')' : '') + '. Is the backend running?';
      const host = $('searchResults');
      if (host) host.innerHTML = '';
      return;
    }
    lastSearchResults = res.results || [];
    lastSearchType = type;
    renderSearchResults();
    if (note) note.textContent = lastSearchResults.length ? (lastSearchResults.length + ' result' + (lastSearchResults.length === 1 ? '' : 's') + ' · YouTube Music') : 'No results found. Try another search.';
  }

  /* ── Playlists view ── */
  function allPlaylistRows() {
    const rows = [
      { id: '__liked', name: 'Liked Songs', items: store.liked, special: true },
      { id: '__recent', name: 'Recently Played', items: store.recent, special: true }
    ];
    store.playlists.forEach((p) => rows.push({ id: p.id, name: p.name, items: p.items || [], special: false }));
    return rows;
  }
  function renderPlaylists() {
    const host = $('playlistList');
    if (!host) return;
    const sel = $('selAddPlaylist');
    if (sel) sel.innerHTML = playlistOptionsHtml();
    const btnAdd = $('btnAddCurrent');
    if (btnAdd) btnAdd.disabled = !store.playlists.length;
    host.innerHTML = allPlaylistRows().map((pl) => {
      const count = pl.items.length + ' song' + (pl.items.length === 1 ? '' : 's');
      return '<div class="pl-row' + (state.activePlaylist === pl.id ? ' is-open' : '') + '"><span class="sr-thumb sr-thumb-ph">♪</span>'
        + '<span class="sr-meta"><span class="sr-title">' + esc(pl.name) + '</span><span class="sr-sub">' + esc(count) + '</span></span>'
        + '<button class="mini-action" type="button" data-plplay="' + esc(pl.id) + '">Play</button>'
        + '<button class="mini-action" type="button" data-plopen="' + esc(pl.id) + '">Open</button>'
        + (pl.special ? '' : '<button class="mini-action" type="button" data-pldel="' + esc(pl.id) + '" title="Delete playlist">Delete</button>')
        + '</div>';
    }).join('');
  }
  function renderPlaylistDetail() {
    const host = $('playlistDetail');
    if (!host) return;
    const id = state.activePlaylist;
    const pl = id ? allPlaylistRows().find((r) => r.id === id) : null;
    if (!pl) { host.hidden = true; host.innerHTML = ''; return; }
    host.hidden = false;
    const head = '<div class="pl-detail-head"><button class="mini-action" type="button" data-dback="1">← Back</button><span class="sr-title">' + esc(pl.name) + '</span><span class="sr-sub">' + pl.items.length + ' songs</span><button class="mini-action" type="button" data-dplayall="1">Play all</button></div>';
    const rows = pl.items.map((e, i) => {
      const sub = [e.artist, e.album].filter(Boolean).join(' · ');
      const thumb = e.thumb
        ? '<img class="sr-thumb" src="' + esc(e.thumb) + '" alt="" loading="lazy" referrerpolicy="no-referrer">'
        : '<span class="sr-thumb sr-thumb-ph">♪</span>';
      return '<div class="sr-row">' + thumb
        + '<span class="sr-meta"><span class="sr-title">' + esc(e.title || 'Unknown title') + '</span><span class="sr-sub">' + esc(sub) + '</span></span>'
        + '<span class="sr-dur">' + (e.duration ? fmtTime(e.duration) : '') + '</span>'
        + '<button class="mini-action" type="button" data-dplay="' + i + '">Play</button>'
        + '<button class="mini-action" type="button" data-drm="' + i + '" title="Remove from playlist">Remove</button></div>';
    }).join('');
    host.innerHTML = head + (rows || '<div class="library-empty">Nothing here yet.<br>Play or add songs to fill it.</div>');
  }
  function refreshDiscoverViews() {
    if (state.libraryView === 'search') renderSearchResults();
    if (state.libraryView === 'playlists') { renderPlaylists(); renderPlaylistDetail(); }
  }
  function entryForVideoId(vid) {
    const it = lastSearchResults.find((x) => x.videoId === vid);
    if (it) return entryForItem(it);
    if (openPl) {
      const o = openPl.tracks.find((x) => x.videoId === vid);
      if (o) return entryForItem(o);
    }
    const t = state.tracks.find((x) => x.videoId === vid);
    return t ? entryForTrack(t) : null;
  }

  /* ── Wiring ── */
  function wireDiscover() {
    loadDiscover();
    qsa('[data-libview]').forEach((b) => b.addEventListener('click', () => setLibraryView(b.dataset.libview)));

    const btnSearch = $('btnSongSearch');
    if (btnSearch) btnSearch.addEventListener('click', () => doSearch());
    const txtSearch = $('txtSongSearch');
    if (txtSearch) txtSearch.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); doSearch(); } });
    const selType = $('selSearchType');
    if (selType) selType.addEventListener('change', () => { if (txtSearch && txtSearch.value.trim()) doSearch(); });

    const srHost = $('searchResults');
    if (srHost) srHost.addEventListener('click', (e) => {
      const likeBtn = e.target.closest('[data-like]');
      if (likeBtn) { toggleLikeKey(likeBtn.dataset.like); return; }
      const backBtn = e.target.closest('[data-plback]');
      if (backBtn) { openPl = null; renderSearchResults(); const n = $('searchNote'); if (n) n.textContent = ''; return; }
      const playAll = e.target.closest('[data-plplayall]');
      if (playAll && openPl) { startQueue('ytm-pl:' + openPl.id, openPl.tracks.map((t) => entryForItem(t)).filter(Boolean), 0); return; }
      const plPlay = e.target.closest('[data-plplay]');
      if (plPlay && openPl) { startQueue('ytm-pl:' + openPl.id, openPl.tracks.map((t) => entryForItem(t)).filter(Boolean), Number(plPlay.dataset.plplay) || 0); return; }
      const openBtn = e.target.closest('[data-openpl]');
      if (openBtn) { openSearchPlaylist(openBtn.dataset.openpl); return; }
      const addBtn = e.target.closest('[data-add]');
      if (addBtn) {
        const row = addBtn.closest('.sr-row');
        const sel = row ? row.querySelector('[data-addsel]') : null;
        addEntryToPlaylist(sel ? sel.value : '', entryForVideoId(addBtn.dataset.add));
        return;
      }
      const playBtn = e.target.closest('[data-play]');
      if (playBtn) { const entry = entryForVideoId(playBtn.dataset.play); if (entry) playEntry(entry, null); }
    });

    const btnNew = $('btnNewPlaylist');
    if (btnNew) btnNew.addEventListener('click', createPlaylist);
    const txtNew = $('txtNewPlaylist');
    if (txtNew) txtNew.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); createPlaylist(); } });
    const btnAddCur = $('btnAddCurrent');
    if (btnAddCur) btnAddCur.addEventListener('click', addCurrentToPlaylist);

    const plHost = $('playlistList');
    if (plHost) plHost.addEventListener('click', (e) => {
      const del = e.target.closest('[data-pldel]');
      if (del) { deletePlaylist(del.dataset.pldel); return; }
      const open = e.target.closest('[data-plopen]');
      if (open) { state.activePlaylist = open.dataset.plopen; renderPlaylists(); renderPlaylistDetail(); return; }
      const play = e.target.closest('[data-plplay]');
      if (play) startQueue(play.dataset.plplay, itemsOf(play.dataset.plplay).slice(), 0);
    });

    const dtHost = $('playlistDetail');
    if (dtHost) dtHost.addEventListener('click', (e) => {
      const id = state.activePlaylist;
      const back = e.target.closest('[data-dback]');
      if (back) { state.activePlaylist = null; renderPlaylistDetail(); renderPlaylists(); return; }
      const playAll = e.target.closest('[data-dplayall]');
      if (playAll) { startQueue(id, itemsOf(id).slice(), 0); return; }
      const play = e.target.closest('[data-dplay]');
      if (play) { startQueue(id, itemsOf(id).slice(), Number(play.dataset.dplay) || 0); return; }
      const rm = e.target.closest('[data-drm]');
      if (rm) {
        const idx = Number(rm.dataset.drm);
        const items = itemsOf(id);
        if (items && idx >= 0 && idx < items.length) {
          items.splice(idx, 1);
          saveDiscover();
          renderPlaylistDetail();
          renderPlaylists();
          renderTrackList();
        }
      }
    });

    const tl = $('trackList');
    if (tl) tl.addEventListener('click', (e) => {
      const like = e.target && e.target.closest ? e.target.closest('[data-like]') : null;
      if (!like) return;
      e.stopPropagation();
      e.preventDefault();
      toggleLikeKey(like.dataset.like);
    }, true);

    renderLibraryView();
  }

  /* ── Exports ── */
  global.SargamApp = global.SargamApp || {};
  global.SargamApp.isLikedKey = isLikedKey;
  global.SargamApp.recordPlayed = recordPlayed;
  global.SargamApp.clearQueue = clearQueue;
  global.SargamApp.playQueueAt = playQueueAt;
  global.SargamApp.wireDiscover = wireDiscover;
  global.SargamApp.renderLibraryView = renderLibraryView;
  global.SargamApp.setLibraryView = setLibraryView;
  global.SargamApp.maybeFindLyrics = maybeFindLyrics;

  global.isLikedKey = isLikedKey;
  global.recordPlayed = recordPlayed;
  global.clearQueue = clearQueue;
  global.playQueueAt = playQueueAt;
  global.wireDiscover = wireDiscover;
  global.renderLibraryView = renderLibraryView;
  global.setLibraryView = setLibraryView;
  global.maybeFindLyrics = maybeFindLyrics;

  if (typeof module !== 'undefined' && module.exports) module.exports = global.SargamApp;
})(typeof window !== 'undefined' ? window : globalThis);
