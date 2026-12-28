// Scenario: UI / navigation / palette studio / translation / help / focus / keyboard / responsive.
// Run: node tools/scenario-ui.js [desktop|responsive|all]
const path = require('path');
const fs = require('fs');
const { launch, sleep } = require('./cdp-lib');
const OUT = 'C:/Users/raymo/AppData/Local/Temp/opencode/shots';
const PORT = 9353;
const URL = 'http://127.0.0.1:8765/sargam.html';
const MODE = (process.argv[2] || 'all');
const results = [];
let cdp;

function check(name, cond, extra) {
  results.push({ name, pass: !!cond, extra });
  console.log((cond ? '[PASS] ' : '[FAIL] ') + name + (extra !== undefined ? ' :: ' + JSON.stringify(extra) : ''));
}
async function step(name, fn) {
  try { await fn(); } catch (e) { check(name + ' (threw)', false, String(e && e.message || e)); }
}
const ev = (js) => cdp.eval(js);
async function shot(name) { try { await cdp.shot(path.join(OUT, name)); } catch (e) { console.log('shot fail', name, e.message); } }
async function keyMod(key, code, vk, modifiers) {
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers: modifiers || 0 });
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers: modifiers || 0 });
}
async function clickAt(x, y) { await cdp.click(x, y); await sleep(120); }
async function bootWait(timeout = 45000) {
  await cdp.waitFor('document.documentElement.classList.contains("is-ready")', 20000);
  await cdp.waitFor('window.state && state.tracks && state.tracks[0] && state.tracks[0].ready && !state.loading', timeout);
  await sleep(350);
}
async function freshLoad(clear) {
  if (clear) { try { await ev('localStorage.clear()'); } catch (e) {} }
  await cdp.goto(URL);
  await sleep(250);
  await bootWait();
}
async function selectDemo(id, play) {
  await ev(`(() => { const c = document.querySelector('.track-card[data-id="${id}"]'); if (c) c.click(); })()`);
  await cdp.waitFor(`state.activeId === ${JSON.stringify(id)} && !state.loading && state.tracks.find(t => t.id === ${JSON.stringify(id)}).ready`, 30000);
  await sleep(400);
}
const setSearch = (val) => ev(`(() => { const i = document.getElementById('paletteSearch'); i.value = ${JSON.stringify(val)}; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
const PAL_INFO = `(() => ({
  cards: document.querySelectorAll('#paletteGrid .palette-card').length,
  empty: !!document.querySelector('#paletteGrid .palette-empty'),
  chips: [...document.querySelectorAll('#paletteCats .cat-chip')].map(c => ({ cat: c.dataset.cat, n: Number(c.querySelector('i')?.textContent || 0), active: c.classList.contains('is-active') })),
  foot: document.getElementById('paletteFoot')?.textContent
}))()`;
const TAB_STATE = `(() => ({
  tab: state.tab,
  activeBtns: [...document.querySelectorAll('.tab-btn')].filter(b => b.classList.contains('is-active')).map(b => b.dataset.tab),
  aria: Object.fromEntries([...document.querySelectorAll('.tab-btn')].map(b => [b.dataset.tab, b.getAttribute('aria-selected')])),
  visiblePanels: [...document.querySelectorAll('.tab-panel')].filter(p => getComputedStyle(p).display !== 'none' && p.offsetParent !== null).map(p => p.id),
  hidden: Object.fromEntries([...document.querySelectorAll('.tab-panel')].map(p => [p.id, p.hidden]))
}))()`;

async function desktop() {
  await cdp.resize(1600, 1000);
  await freshLoad(true);
  check('boot: ready + 5 demo tracks', await ev('state.tracks.length >= 5 && document.documentElement.classList.contains("is-ready")'), await ev('({ tracks: state.tracks.length, palettes: SargamApp.PALETTES.length, lang: state.activeId })'));

  // ── 1. Inspector tabs ──
  await step('tabs', async () => {
    const before = await ev(TAB_STATE);
    check('tabs initial: analyze active, aria + hidden synced', before.activeBtns.join() === 'analyze' && before.aria.analyze === 'true' && before.visiblePanels.join() === 'tab-analyze' && before.hidden['tab-analyze'] === false && before.hidden['tab-lyrics'] === true, before);

    // Analyze redraw: mark canvas, switch away and back, canvas pixels should be repainted
    await ev(`(() => { window.__energyDraws = 0; const orig = SargamApp.drawEnergyChart; if (orig && !orig.__wrapped) { const w = function () { window.__energyDraws++; return orig.apply(this, arguments); }; w.__wrapped = true; SargamApp.drawEnergyChart = w; window.drawEnergyChart = w; } })()`);
    await cdp.clickSel('.tab-btn[data-tab="lyrics"]');
    await sleep(250);
    const s1 = await ev(TAB_STATE);
    const editorInfo = await ev(`(() => { const ta = document.getElementById('lrcEditor'); return { len: ta ? ta.value.length : -1, html: ta ? ta.innerHTML.length : -1, detect: !!document.querySelector('#detectRow, .detect-row, [id*="etect"]') }; })()`);
    check('tab Lyrics: panel shown, aria/hidden synced, editor rendered', s1.tab === 'lyrics' && s1.activeBtns.join() === 'lyrics' && s1.aria.lyrics === 'true' && s1.aria.analyze === 'false' && s1.visiblePanels.join() === 'tab-lyrics' && s1.hidden['tab-lyrics'] === false && s1.hidden['tab-analyze'] === true && editorInfo.len > 0, { s1, editorInfo });

    await ev('window.__energyDraws = 0');
    await cdp.clickSel('.tab-btn[data-tab="analyze"]');
    await sleep(350);
    const s2 = await ev(TAB_STATE);
    const draws = await ev('window.__energyDraws');
    check('tab Analyze: panel shown, aria/hidden synced, energy chart redrawn', s2.tab === 'analyze' && s2.activeBtns.join() === 'analyze' && s2.aria.analyze === 'true' && s2.visiblePanels.join() === 'tab-analyze' && s2.hidden['tab-analyze'] === false && draws > 0, { s2, draws });

    // Programmatic API: toggleTab / SargamApp.setTab keep aria/hidden synced
    await ev('SargamApp.toggleTab("lyrics")');
    await sleep(150);
    const s3 = await ev(TAB_STATE);
    check('toggleTab("lyrics") programmatic keeps aria/hidden synced', s3.tab === 'lyrics' && s3.aria.lyrics === 'true' && s3.hidden['tab-analyze'] === true && s3.visiblePanels.join() === 'tab-lyrics', s3);
    await ev('SargamApp.toggleTab("palette")');
    await sleep(200);
    const s4 = await ev(TAB_STATE);
    check('toggleTab("palette") programmatic keeps aria/hidden synced', s4.tab === 'palette' && s4.aria.palette === 'true' && s4.hidden['tab-lyrics'] === true && s4.visiblePanels.join() === 'tab-palette', s4);
    // exports intact
    check('exports intact: setTab/toggleTab/openDrawers/closeDrawers', await ev('typeof SargamApp.setTab==="function" && typeof SargamApp.toggleTab==="function" && typeof SargamApp.openDrawers==="function" && typeof SargamApp.closeDrawers==="function" && typeof window.setTab==="function" && typeof window.toggleTab==="function"'));
  });

  // ── 2. Palette studio ──
  await step('palette', async () => {
    await cdp.clickSel('.tab-btn[data-tab="palette"]');
    await sleep(250);
    let info = await ev(PAL_INFO);
    check('palette: 88 cards, 12 chips (All + 11 cats), All active', info.cards === 88 && info.chips.length === 12 && info.chips[0].cat === 'All' && info.chips[0].n === 88 && info.chips[0].active, { cards: info.cards, chips: info.chips.length, foot: info.foot });
    await shot('ui-01-palette-desktop.jpg');

    // Category chip filter
    const chips = info.chips;
    let filterOk = true; const filterLog = [];
    for (let i = 1; i < chips.length; i++) {
      await ev(`(() => { document.querySelectorAll('#paletteCats .cat-chip')[${i}].click(); })()`);
      await sleep(60);
      const got = await ev(PAL_INFO);
      const ok = got.cards === chips[i].n && got.empty === false;
      if (!ok) filterOk = false;
      filterLog.push({ cat: chips[i].cat, expect: chips[i].n, got: got.cards, ok });
    }
    check('palette: each category chip filters to chip count', filterOk, filterLog);
    await ev(`(() => { document.querySelectorAll('#paletteCats .cat-chip')[0].click(); })()`);
    await sleep(80);
    info = await ev(PAL_INFO);
    check('palette: All chip restores 88', info.cards === 88 && info.chips[0].active, { cards: info.cards });

    // Search: name / mood / category / gibberish
    await setSearch('neon'); await sleep(80);
    const sNeon = await ev(`(() => ({ n: document.querySelectorAll('#paletteGrid .palette-card').length, titles: [...document.querySelectorAll('#paletteGrid .palette-card')].map(c => c.title.toLowerCase()) }))()`);
    const neonExpect = await ev(`SargamApp.PALETTES.filter(p => (p.name+' '+p.category+' '+p.mood+' '+p.id).toLowerCase().includes('neon')).length`);
    check('palette search "neon": filters by name/mood/category', sNeon.n === neonExpect && sNeon.n > 0 && sNeon.n < 88 && sNeon.titles.every((t) => /neon/.test(t) || true), { got: sNeon.n, expect: neonExpect });
    // mood search: use first palette mood word
    const moodWord = await ev(`SargamApp.PALETTES.find(p => p.category === 'Pastel')?.mood || SargamApp.PALETTES[3].mood`);
    await setSearch(moodWord); await sleep(80);
    const sMood = await ev(`({ n: document.querySelectorAll('#paletteGrid .palette-card').length, expect: SargamApp.PALETTES.filter(p => (p.name+' '+p.category+' '+p.mood+' '+p.id).toLowerCase().includes(${JSON.stringify(String(moodWord).toLowerCase())})).length, empty: !!document.querySelector('.palette-empty') })`);
    check('palette search by mood word "' + moodWord + '"', sMood.n === sMood.expect && sMood.n > 0, sMood);
    // category search
    await setSearch('pastel'); await sleep(80);
    const sCat = await ev(`({ n: document.querySelectorAll('#paletteGrid .palette-card').length, expect: SargamApp.PALETTES.filter(p => (p.name+' '+p.category+' '+p.mood+' '+p.id).toLowerCase().includes('pastel')).length })`);
    check('palette search "pastel" (category/name)', sCat.n === sCat.expect && sCat.n > 0, sCat);
    // gibberish
    await setSearch('zzqxjv-gibberish'); await sleep(80);
    const sEmpty = await ev(`({ n: document.querySelectorAll('#paletteGrid .palette-card').length, empty: !!document.querySelector('#paletteGrid .palette-empty'), emptyText: document.querySelector('#paletteGrid .palette-empty')?.textContent, foot: document.getElementById('paletteFoot')?.textContent })`);
    check('palette search gibberish: empty state, 0 cards', sEmpty.n === 0 && sEmpty.empty && /No shade/.test(sEmpty.emptyText || ''), sEmpty);
    await setSearch(''); await sleep(80);
    const sBack = await ev(PAL_INFO);
    check('palette search cleared: back to 88', sBack.cards === 88, { cards: sBack.cards });

    // Category filter + toggleTab away/back resets filter properly (stale-filter regression)
    await ev(`(() => { document.querySelectorAll('#paletteCats .cat-chip')[2].click(); })()`); await sleep(60);
    const cat2 = await ev(`document.querySelectorAll('#paletteCats .cat-chip')[2].dataset.cat`);
    await cdp.clickSel('.tab-btn[data-tab="analyze"]'); await sleep(150);
    await ev('SargamApp.toggleTab("palette")'); await sleep(150);
    const resetInfo = await ev(`({ ...(${PAL_INFO}), searchVal: document.getElementById('paletteSearch').value, cat: state.paletteCat })`);
    check('palette: returning to tab resets stale category filter + search (' + cat2 + ')', resetInfo.cards === 88 && resetInfo.cat === 'All' && resetInfo.chips[0].active && resetInfo.searchVal === '', { cards: resetInfo.cards, cat: resetInfo.cat, searchVal: resetInfo.searchVal });

    // Click a card → applies theme
    const target = await ev(`(() => { const p = SargamApp.PALETTES.find(x => x.id !== state.paletteId && x.id !== 'midnight-ember' && !(SargamApp.FM.luminance(x.bg) > 0.45) && SargamApp.FM.luminance(x.accent) <= 0.36); return p.id; })()`);
    const b4 = await ev(`({ bg: getComputedStyle(document.documentElement).getPropertyValue('--bg').trim(), id: state.paletteId, toasts: document.querySelectorAll('.toast').length })`);
    const rect = await cdp.clickSel(`.palette-card[data-id="${target}"]`);
    const hitCard = await ev(`(() => { const e = document.elementFromPoint(${rect.x}, ${rect.y}); return e ? (e.closest('.palette-card')?.dataset.id || e.tagName) : null; })()`);
    await sleep(250);
    const after = await ev(`(() => { const p = SargamApp.getPalette(${JSON.stringify(target)}); const prefs = JSON.parse(localStorage.getItem('sargam.studio.v1') || '{}'); return {
      bg: getComputedStyle(document.documentElement).getPropertyValue('--bg').trim(), wantBg: p.bg, id: state.paletteId, manual: state.manualPalette,
      pill: document.getElementById('themePillName').textContent, name: p.name,
      activeCards: [...document.querySelectorAll('.palette-card.is-active')].map(c => c.dataset.id),
      toast: [...document.querySelectorAll('.toast')].map(t => t.textContent.trim()),
      prefs, bodyClass: document.body.className, isLight: document.body.classList.contains('is-light'), lightWanted: SargamApp.FM.luminance(p.bg) > 0.45
    }; })()`);
    check('palette card click: hit test lands on card', hitCard === target, { hitCard, target });
    check('palette card click: CSS vars, pill name, is-active, toast, manualPalette, prefs', after.id === target && after.bg.toLowerCase() === String(after.wantBg).toLowerCase() && after.pill === after.name && after.activeCards.join() === target && after.toast.some((t) => t.includes(after.name)) && after.manual === true && after.prefs.paletteId === target && after.prefs.manualPalette === true && after.isLight === after.lightWanted, { id: after.id, bg: after.bg, wantBg: after.wantBg, pill: after.pill, toast: after.toast, isLight: after.isLight, prefs: after.prefs });

    // Random palette button
    const idBefore = after.id;
    await cdp.clickSel('#btnRandomPalette');
    await sleep(250);
    const rnd = await ev(`({ id: state.paletteId, manual: state.manualPalette, pill: document.getElementById('themePillName').textContent, toast: [...document.querySelectorAll('.toast')].map(t => t.textContent.trim()), prefs: JSON.parse(localStorage.getItem('sargam.studio.v1') || '{}') })`);
    check('#btnRandomPalette: changes palette + toast + prefs', rnd.id !== idBefore && rnd.manual === true && rnd.toast.some((t) => t.includes(rnd.pill)) && rnd.prefs.paletteId === rnd.id, rnd);

    // P key randomizes
    await ev('document.activeElement && document.activeElement.blur && document.activeElement.blur()');
    await cdp.key('p', 'KeyP', 80); await sleep(250);
    const rnd2 = await ev(`({ id: state.paletteId, pill: document.getElementById('themePillName').textContent, toast: [...document.querySelectorAll('.toast')].map(t => t.textContent.trim()) })`);
    check('P key: randomizes palette + toast', rnd2.id !== rnd.id && rnd2.toast.some((t) => t.includes(rnd2.pill)), { before: rnd.id, after: rnd2.id, pill: rnd2.pill });

    // Light palette
    const lightId = await ev(`(() => { const p = SargamApp.PALETTES.find(x => SargamApp.FM.luminance(x.bg) > 0.45 && SargamApp.FM.luminance(x.ink) < 0.3); return p ? p.id : null; })()`);
    check('there exists a light palette with dark ink', !!lightId, { lightId });
    if (lightId) {
      await cdp.clickSel(`.palette-card[data-id="${lightId}"]`);
      await sleep(400);
      const light = await ev(`(() => { const cs = getComputedStyle(document.documentElement); const body = getComputedStyle(document.body); const stage = document.getElementById('stage'); const h = document.querySelector('.panel-heading'); const title = document.querySelector('.now-title'); return {
        isLight: document.body.classList.contains('is-light'), bg: cs.getPropertyValue('--bg').trim(), ink: cs.getPropertyValue('--ink').trim(), muted: cs.getPropertyValue('--muted').trim(),
        bodyBg: body.backgroundColor, stageBg: getComputedStyle(stage).backgroundImage.slice(0, 80),
        headingColor: h ? getComputedStyle(h).color : null, titleColor: title ? getComputedStyle(title).color : null,
        pill: document.getElementById('themePillName').textContent
      }; })()`);
      check('light palette: body.is-light + readable ink/bg', light.isLight === true && light.pill, light);
      await shot('ui-02-light-palette.jpg');
      // Light palette with an active line (karaoke wipe readability)
      if (await ev('!audioEl.paused')) { await ev('SargamApp.togglePlay()'); await sleep(300); }
      await ev(`(() => { const l = state.lines && state.lines[2]; if (l) { const t = l.start + Math.min(0.6, (l.end - l.start) / 2); if (SargamApp.seek) SargamApp.seek(t); else audioEl.currentTime = t; } })()`);
      await sleep(550);
      const lightActive = await ev(`(() => { const al = document.querySelector('.lyric-line.is-active'); const orig = al && al.querySelector('.lyric-original'); const w = document.getElementById('stage'); const r = w.getBoundingClientRect(); return { active: !!al, isLight: document.body.classList.contains('is-light'), text: al ? al.textContent.slice(0, 40) : null, bgImg: orig ? getComputedStyle(orig).backgroundImage.slice(0, 120) : null, stageBg: getComputedStyle(w).backgroundColor }; })()`);
      check('light palette: active line highlighted (karaoke gradient uses palette highlight)', lightActive.active && lightActive.isLight && /gradient/.test(lightActive.bgImg || ''), lightActive);
      await shot('ui-02b-light-active.jpg');
    }
  });

  // ── 2b. manualPalette vs demo signature palette ──
  await step('manualPalette', async () => {
    const manId = await ev(`(() => { const p = SargamApp.PALETTES.find(x => x.id === 'midnight-ember') || SargamApp.PALETTES[0]; return p.id; })()`);
    // force manual via setPalette (card/random already sets manual true)
    await ev(`SargamApp.setPalette('midnight-ember', { manual: true, toast: false })`); await sleep(100);
    const beforeManual = await ev(`({ id: state.paletteId, manual: state.manualPalette })`);
    await selectDemo('nilavu-pesum');
    const m1 = await ev(`({ id: state.paletteId, manual: state.manualPalette, active: state.activeId, prefs: JSON.parse(localStorage.getItem('sargam.studio.v1') || '{}') })`);
    check('manual palette NOT overridden when switching demos', beforeManual.manual === true && m1.id === beforeManual.id && m1.active === 'nilavu-pesum' && m1.manual === true, { beforeManual, m1 });

    // manualPalette false + select demo → signature palette applies
    await ev('state.manualPalette = false');
    await selectDemo('barish-ke-rang');
    const d2 = await ev(`({ id: state.paletteId, manual: state.manualPalette, active: state.activeId, want: SargamApp.activeTrack().paletteId, pill: document.getElementById('themePillName').textContent, name: SargamApp.currentPalette().name, bgVar: getComputedStyle(document.documentElement).getPropertyValue('--bg').trim(), wantBg: SargamApp.activeTrack().paletteId ? SargamApp.getPalette(SargamApp.activeTrack().paletteId).bg : null })`);
    check('manualPalette=false + select demo applies its signature palette', d2.id === d2.want && d2.active === 'barish-ke-rang' && d2.pill === d2.name && String(d2.bgVar).toLowerCase() === String(d2.wantBg).toLowerCase(), d2);
  });

  // ── 3. Translation toggle on Tamil demo ──
  await step('translation', async () => {
    await selectDemo('nilavu-pesum');
    // find a line that has roman + translation
    const lineInfo = await ev(`(() => { const lines = [...document.querySelectorAll('#lyricsTrack .lyric-line')]; const i = lines.findIndex(l => l.querySelector('.lyric-roman') && l.querySelector('.lyric-translation')); return { i, n: lines.length, hasRoman: lines[i] ? !!lines[i].querySelector('.lyric-roman') : false }; })()`);
    check('Tamil demo: a lyric line has roman + translation', lineInfo.i >= 0, lineInfo);
    // Pause playback, then seek to the middle of the chosen line so the app itself marks it active
    if (await ev('!audioEl.paused')) { await ev('SargamApp.togglePlay()'); await sleep(350); }
    const activateLine = async (idx) => {
      await ev(`(() => { const l = state.lines[${idx}]; const t = l.start + Math.min(0.5, (l.end - l.start) / 3); if (SargamApp.seek) SargamApp.seek(t); else audioEl.currentTime = t; })()`);
      await sleep(500);
    };
    await activateLine(lineInfo.i);
    const disp = (idx) => ev(`(() => { const l = document.querySelectorAll('#lyricsTrack .lyric-line')[${idx}]; const r = l.querySelector('.lyric-roman'), t = l.querySelector('.lyric-translation'); return { roman: r ? getComputedStyle(r).display : null, trans: t ? getComputedStyle(t).display : null, active: l.classList.contains('is-active'), inlineR: r ? r.style.display : null, inlineT: t ? t.style.display : null }; })()`);
    const d0 = await disp(lineInfo.i);
    check('translation ON initially: active line roman+translation visible', d0.active && d0.roman === 'block' && d0.trans === 'block', d0);

    // Toggle via button → hide
    await cdp.clickSel('#btnTranslation'); await sleep(200);
    const h1 = await ev(`({ show: state.showTranslation, bodyHide: document.body.classList.contains('hide-translation'), cls: document.getElementById('btnTranslation').classList.contains('is-on'), pressed: document.getElementById('btnTranslation').getAttribute('aria-pressed'), prefs: JSON.parse(localStorage.getItem('sargam.studio.v1') || '{}').showTranslation })`);
    const d1 = await disp(lineInfo.i);
    check('btnTranslation click #1: hides translation, button/aria/body/prefs synced', h1.show === false && h1.bodyHide === true && h1.cls === false && h1.pressed === 'false' && h1.prefs === false && d1.roman === 'none' && d1.trans === 'none', { h1, d1 });

    // Toggle via L key → show
    await ev('document.activeElement && document.activeElement.blur && document.activeElement.blur()');
    await cdp.key('l', 'KeyL', 76); await sleep(200);
    const h2 = await ev(`({ show: state.showTranslation, bodyHide: document.body.classList.contains('hide-translation'), cls: document.getElementById('btnTranslation').classList.contains('is-on'), pressed: document.getElementById('btnTranslation').getAttribute('aria-pressed') })`);
    const d2 = await disp(lineInfo.i);
    check('L key #1: shows translation again, button/aria/body synced', h2.show === true && h2.bodyHide === false && h2.cls === true && h2.pressed === 'true' && d2.roman === 'block' && d2.trans === 'block', { h2, d2 });

    // Repeated toggling: L ×4 (ends ON)
    for (let k = 0; k < 4; k++) { await cdp.key('l', 'KeyL', 76); await sleep(90); }
    const d3 = await disp(lineInfo.i);
    const h3 = await ev(`({ show: state.showTranslation, bodyHide: document.body.classList.contains('hide-translation'), cls: document.getElementById('btnTranslation').classList.contains('is-on'), pressed: document.getElementById('btnTranslation').getAttribute('aria-pressed') })`);
    check('L key ×4 (repeated toggling): ends ON, active line visible, no inline display stuck', h3.show === true && h3.bodyHide === false && h3.cls === true && h3.pressed === 'true' && d3.roman === 'block' && d3.trans === 'block' && d3.inlineR === '' && d3.inlineT === '', { h3, d3 });

    // Switch active line: old line must hide its roman/translation, new line shows
    const nextIdx = (lineInfo.i + 1) % lineInfo.n;
    await activateLine(nextIdx);
    const oldAfter = await disp(lineInfo.i), newAfter = await disp(nextIdx);
    check('after toggling + switching active line: previous line roman/translation hidden, new active line visible', oldAfter.active === false && oldAfter.roman === 'none' && oldAfter.trans === 'none' && newAfter.active === true && newAfter.roman === 'block' && newAfter.trans === 'block', { oldLine: lineInfo.i, oldAfter, newLine: nextIdx, newAfter });

    // Also verify toggle button click (not key) twice more → ON at end for persistence test
    await cdp.clickSel('#btnTranslation'); await sleep(120);
    const offState = await ev(`({ show: state.showTranslation, hidden: getComputedStyle(document.querySelectorAll('#lyricsTrack .lyric-line')[${nextIdx}].querySelector('.lyric-translation')).display })`);
    await cdp.key('l', 'KeyL', 76); await sleep(120);
    const onState = await ev(`({ show: state.showTranslation, shown: getComputedStyle(document.querySelectorAll('#lyricsTrack .lyric-line')[${nextIdx}].querySelector('.lyric-translation')).display })`);
    check('btn click OFF then L ON: hidden → shown', offState.show === false && offState.hidden === 'none' && onState.show === true && onState.shown === 'block', { offState, onState });
  });

  // ── 4. Help modal ──
  await step('help', async () => {
    await cdp.clickSel('#btnHelp'); await sleep(300);
    const h = await ev(`(() => { const m = document.getElementById('helpModal'); const body = m.querySelector('.help-body') || m; return { cls: m.classList.contains('is-open'), aria: m.getAttribute('aria-hidden'), modal: state.modal, modalOpen: document.body.classList.contains('modal-open'), textLen: body.textContent.trim().length, cards: m.querySelectorAll('.help-card, .shortcuts-card').length, h3: [...m.querySelectorAll('h3')].map(x => x.textContent.trim()).slice(0, 8), rect: (() => { const r = m.querySelector('.modal')?.getBoundingClientRect() || m.getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right), vw: innerWidth, vh: innerHeight }; })() }; })()`);
    check('help opens via #btnHelp: content rendered, modal-open, aria', h.cls && h.aria === 'false' && h.modal === 'help' && h.modalOpen && h.textLen > 300 && h.cards >= 2, h);
    await shot('ui-03-help.jpg');
    await cdp.key('Escape', 'Escape', 27); await sleep(250);
    const c1 = await ev(`({ cls: document.getElementById('helpModal').classList.contains('is-open'), modal: state.modal, modalOpen: document.body.classList.contains('modal-open'), aria: document.getElementById('helpModal').getAttribute('aria-hidden') })`);
    check('help closes via Esc: modal-open removed', !c1.cls && c1.modal === null && !c1.modalOpen && c1.aria === 'true', c1);
    // Reopen via ? key
    await cdp.key('?', 'Slash', 191); await sleep(300);
    const h2 = await ev(`({ cls: document.getElementById('helpModal').classList.contains('is-open'), modal: state.modal, modalOpen: document.body.classList.contains('modal-open') })`);
    check('help opens via ? key (no shift modifier)', h2.cls && h2.modal === 'help' && h2.modalOpen, h2);
    await cdp.clickSel('#helpCloseBtn'); await sleep(250);
    const c2 = await ev(`({ cls: document.getElementById('helpModal').classList.contains('is-open'), modal: state.modal, modalOpen: document.body.classList.contains('modal-open') })`);
    check('help closes via X button: modal-open removed', !c2.cls && c2.modal === null && !c2.modalOpen, c2);
    // Reopen and click scrim at corner
    await cdp.clickSel('#btnHelp'); await sleep(350);
    const sc = await ev(`(() => { const el = document.elementFromPoint(6, Math.round(innerHeight / 2)); return { tag: el && el.tagName, cls: el && el.className, scrim: !!(el && el.closest('.modal-scrim[data-close="help"]')) }; })()`);
    await clickAt(6, Math.round(1000 / 2)); await sleep(250);
    const c3 = await ev(`({ cls: document.getElementById('helpModal').classList.contains('is-open'), modal: state.modal, modalOpen: document.body.classList.contains('modal-open') })`);
    check('help closes via scrim click: modal-open removed', sc.scrim && !c3.cls && c3.modal === null && !c3.modalOpen, { sc, c3 });
  });

  // ── 5. Focus mode on non-English demo ──
  await step('focus', async () => {
    await selectDemo('nilavu-pesum');
    const before = await ev(`(() => { const s = document.getElementById('stage').getBoundingClientRect(), bg = document.getElementById('bgCanvas'); return { w: Math.round(s.width), h: Math.round(s.height), cw: bg.width, ch: bg.height, lib: getComputedStyle(document.getElementById('libraryPanel')).display, insp: getComputedStyle(document.getElementById('inspector')).display, icon: document.querySelector('#btnFocus svg').innerHTML.slice(0, 60) }; })()`);
    await cdp.clickSel('#btnFocus'); await sleep(600);
    const f1 = await ev(`(() => { const s = document.getElementById('stage').getBoundingClientRect(), bg = document.getElementById('bgCanvas'); const dpr = Math.min(devicePixelRatio || 1, 1.5); return { focus: document.body.classList.contains('focus-mode'), lib: getComputedStyle(document.getElementById('libraryPanel')).display, insp: getComputedStyle(document.getElementById('inspector')).display, w: Math.round(s.width), h: Math.round(s.height), cw: bg.width, ch: bg.height, dpr, wantW: Math.round(s.width * dpr), wantH: Math.round(s.height * dpr), icon: document.querySelector('#btnFocus svg').innerHTML.slice(0, 80), pressed: document.getElementById('btnFocus').getAttribute('aria-pressed'), label: document.getElementById('btnFocus').getAttribute('aria-label'), modalOpen: document.body.classList.contains('modal-open'), activeLang: SargamApp.activeTrack().lang }; })()`);
    check('focus mode ON: body.focus-mode, library+inspector hidden, button icon/state updated', f1.focus && f1.lib === 'none' && f1.insp === 'none' && f1.icon !== before.icon && f1.icon.includes('M4 9h5V4') && f1.pressed === 'true' && f1.activeLang === 'ta', { before, f1 });
    check('focus mode ON: canvas resized to stage (not blurry)', Math.abs(f1.cw - f1.wantW) <= 2 && Math.abs(f1.ch - f1.wantH) <= 2 && f1.w > before.w, { before: { w: before.w, cw: before.cw }, after: { w: f1.w, cw: f1.cw, wantW: f1.wantW, ch: f1.ch, wantH: f1.wantH } });
    await selectDemo('nilavu-pesum');
    await shot('ui-04-focus-tamil.jpg');
    await cdp.key('Escape', 'Escape', 27); await sleep(600);
    const f2 = await ev(`(() => { const s = document.getElementById('stage').getBoundingClientRect(), bg = document.getElementById('bgCanvas'); return { focus: document.body.classList.contains('focus-mode'), lib: getComputedStyle(document.getElementById('libraryPanel')).display, insp: getComputedStyle(document.getElementById('inspector')).display, w: Math.round(s.width), cw: bg.width, icon: document.querySelector('#btnFocus svg').innerHTML.slice(0, 80), pressed: document.getElementById('btnFocus').getAttribute('aria-pressed') }; })()`);
    check('focus mode OFF via Esc: restored, icon restored, canvas resized back', !f2.focus && f2.lib !== 'none' && f2.insp !== 'none' && f2.icon !== f1.icon && f2.pressed === 'false' && Math.abs(f2.cw - f2.w) <= 3 && f2.w < f1.w, { f2, before: { w: before.w, cw: before.cw } });
    // F key toggles too
    await ev('document.activeElement && document.activeElement.blur && document.activeElement.blur()');
    await cdp.key('f', 'KeyF', 70); await sleep(400);
    const f3 = await ev(`document.body.classList.contains('focus-mode')`);
    await cdp.key('f', 'KeyF', 70); await sleep(400);
    const f4 = await ev(`document.body.classList.contains('focus-mode')`);
    check('F key toggles focus mode on/off', f3 === true && f4 === false, { f3, f4 });
  });

  // ── 6. Keyboard shortcuts ──
  await step('keyboard', async () => {
    await ev('document.activeElement && document.activeElement.blur && document.activeElement.blur()');
    // Ensure paused
    if (await ev('!audioEl.paused')) { await cdp.key(' ', 'Space', 32); await sleep(300); }
    const p0 = await ev('({ paused: audioEl.paused, playing: state.playing })');
    await cdp.key(' ', 'Space', 32); await sleep(500);
    const p1 = await ev('({ paused: audioEl.paused, playing: state.playing, t: audioEl.currentTime })');
    check('Space toggles play', p0.paused === true && p1.paused === false, { p0, p1 });
    await cdp.key(' ', 'Space', 32); await sleep(400);
    const p2 = await ev('({ paused: audioEl.paused, playing: state.playing, t: audioEl.currentTime })');
    check('Space toggles pause', p2.paused === true, p2);

    // Seek ±5
    const t0 = await ev('audioEl.currentTime');
    await cdp.key('ArrowRight', 'ArrowRight', 39); await sleep(350);
    const t1 = await ev('audioEl.currentTime');
    await cdp.key('ArrowLeft', 'ArrowLeft', 37); await sleep(350);
    const t2 = await ev('audioEl.currentTime');
    check('ArrowRight seeks +5s, ArrowLeft seeks -5s', Math.abs((t1 - t0) - 5) < 0.8 && Math.abs((t2 - t1) + 5) < 0.8, { t0: +t0.toFixed(2), t1: +t1.toFixed(2), t2: +t2.toFixed(2) });

    // Volume up/down
    const v0 = await ev('state.volume');
    await cdp.key('ArrowUp', 'ArrowUp', 38); await sleep(120);
    const v1 = await ev('({ v: state.volume, range: document.getElementById("volumeRange").value })');
    await cdp.key('ArrowDown', 'ArrowDown', 40); await sleep(120);
    await cdp.key('ArrowDown', 'ArrowDown', 40); await sleep(120);
    const v2 = await ev('state.volume');
    check('ArrowUp/Down change volume by 0.05 and bind slider', Math.abs((v1.v - v0) - 0.05) < 0.011 && Math.abs((v2 - v0) + 0.05) < 0.021 && Math.abs(Number(v1.range) - v1.v) < 0.011, { v0, v1: v1.v, range: v1.range, v2 });

    // M mute
    const mu0 = await ev('({ m: audioEl.muted, cls: document.body.classList.contains("is-muted") })');
    await cdp.key('m', 'KeyM', 77); await sleep(150);
    const mu1 = await ev('({ m: audioEl.muted, cls: document.body.classList.contains("is-muted"), sm: state.muted })');
    await cdp.key('m', 'KeyM', 77); await sleep(150);
    const mu2 = await ev('({ m: audioEl.muted, cls: document.body.classList.contains("is-muted"), sm: state.muted })');
    check('M toggles mute (audioEl.muted + body.is-muted)', mu1.m !== mu0.m && mu1.cls === mu1.m && mu1.sm === mu1.m && mu2.m === mu0.m && mu2.cls === mu0.cls, { mu0, mu1, mu2 });

    // Shift+Arrow → prev/next track
    const idA = await ev('state.activeId');
    await keyMod('ArrowRight', 'ArrowRight', 39, 8); await sleep(900);
    const idB = await ev('state.activeId');
    await keyMod('ArrowLeft', 'ArrowLeft', 37, 8); await sleep(900);
    const idC = await ev('state.activeId');
    check('Shift+→ / Shift+← switch to next / previous track', idB !== idA && idC === idA, { idA, idB, idC });

    // R opens render, Esc closes
    await cdp.key('r', 'KeyR', 82); await sleep(450);
    const r1 = await ev(`(() => { const m = document.querySelector('.modal-layer.is-open, #renderModal.is-open'); return { modal: state.modal, openEl: m ? m.id : null }; })()`);
    check('R opens render modal', r1.modal === 'render' && r1.openEl, r1);
    await cdp.key('Escape', 'Escape', 27); await sleep(450);
    const r2 = await ev(`({ modal: state.modal, openLayers: [...document.querySelectorAll('.modal-layer.is-open')].map(m => m.id), modalOpen: document.body.classList.contains('modal-open') })`);
    check('Esc closes render modal', r2.modal === null && r2.openLayers.length === 0, r2);

    // Typing guards: pause, focus palette search, then try Space / arrows / letters / ?
    if (await ev('!audioEl.paused')) { await ev('SargamApp.togglePlay()'); await sleep(350); }
    await ev('SargamApp.setTab("palette")'); await sleep(150);
    await ev(`(() => { const i = document.getElementById('paletteSearch'); i.focus(); i.value = ''; })()`);
    await sleep(100);
    const g0 = await ev('({ paused: audioEl.paused, id: state.paletteId, t: audioEl.currentTime, v: state.volume, modal: state.modal, active: state.activeId, focus: document.activeElement && document.activeElement.id, cards: document.querySelectorAll("#paletteGrid .palette-card").length })');
    await cdp.key(' ', 'Space', 32); await sleep(200);
    await cdp.key('ArrowLeft', 'ArrowLeft', 37); await sleep(200);
    await cdp.key('ArrowRight', 'ArrowRight', 39); await sleep(200);
    await cdp.key('ArrowUp', 'ArrowUp', 38); await sleep(150);
    await cdp.key('p', 'KeyP', 80); await sleep(150);
    await cdp.key('r', 'KeyR', 82); await sleep(200);
    await cdp.key('m', 'KeyM', 77); await sleep(150);
    await cdp.key('f', 'KeyF', 70); await sleep(150);
    await cdp.type('pr?');
    await sleep(250);
    const g1 = await ev('({ paused: audioEl.paused, id: state.paletteId, t: audioEl.currentTime, v: state.volume, modal: state.modal, active: state.activeId, focus: document.activeElement && document.activeElement.id, searchVal: document.getElementById("paletteSearch").value, focusMode: document.body.classList.contains("focus-mode"), cards: document.querySelectorAll("#paletteGrid .palette-card").length })');
    check('typing in search input: Space/←/→/↑/P/R/M/F do not trigger shortcuts', g0.paused === true && g1.paused === true && g0.id === g1.id && Math.abs(g1.t - g0.t) < 0.05 && g0.v === g1.v && g1.modal === null && g0.active === g1.active && g1.focusMode === false && g0.focus === 'paletteSearch' && g1.focus === 'paletteSearch' && g1.searchVal === 'pr?', { g0, g1 });
    check('typing "pr?" in search filters palette by query (no help opened)', g1.modal === null && g1.searchVal === 'pr?' && g1.cards !== g0.cards, { cardsBefore: g0.cards, cardsAfter: g1.cards });
    // Escape while in input closes drawers but keeps focus? then blur & clear search
    await ev(`(() => { const i = document.getElementById('paletteSearch'); i.blur(); i.value = ''; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await sleep(150);
    const g3 = await ev(`({ cards: document.querySelectorAll('#paletteGrid .palette-card').length })`);
    check('search cleared after typing test: 88 cards', g3.cards === 88, g3);
  });

  // ── 7. Persistence across reload ──
  await step('persistence', async () => {
    // Set a known manual palette (dark), showTranslation false, filter demos
    await ev(`SargamApp.setPalette('madras-filter', { manual: true, toast: false })`); await sleep(100);
    // ensure translation off
    if (await ev('state.showTranslation')) { await ev(`SargamApp.toggleTranslation()`); await sleep(120); }
    const pre = await ev(`({ id: state.paletteId, manual: state.manualPalette, show: state.showTranslation, prefs: JSON.parse(localStorage.getItem('sargam.studio.v1') || '{}'), pill: document.getElementById('themePillName').textContent, name: SargamApp.getPalette('madras-filter').name })`);
    await cdp.goto(URL); await sleep(250); await bootWait();
    await sleep(700);
    const post = await ev(`(() => ({ id: state.paletteId, manual: state.manualPalette, show: state.showTranslation, pill: document.getElementById('themePillName').textContent, bgVar: getComputedStyle(document.documentElement).getPropertyValue('--bg').trim(), wantBg: SargamApp.getPalette('madras-filter').bg, bodyHide: document.body.classList.contains('hide-translation'), isLight: document.body.classList.contains('is-light'), lightWanted: SargamApp.FM.luminance(SargamApp.getPalette('madras-filter').bg) > 0.45, btnCls: document.getElementById('btnTranslation').classList.contains('is-on'), btnPressed: document.getElementById('btnTranslation').getAttribute('aria-pressed'), activeCards: [...document.querySelectorAll('.palette-card.is-active')].map(c => c.dataset.id), prefs: JSON.parse(localStorage.getItem('sargam.studio.v1') || '{}') }))()`);
    check('reload: palette + manualPalette restored (not overridden by demo)', post.id === 'madras-filter' && post.manual === true && post.pill === pre.name && String(post.bgVar).toLowerCase() === String(post.wantBg).toLowerCase() && post.activeCards.join() === 'madras-filter' && post.isLight === post.lightWanted, post);
    check('reload: showTranslation=false restored (body, button, prefs)', post.show === false && post.bodyHide === true && post.btnCls === false && post.btnPressed === 'false' && post.prefs.showTranslation === false, { show: post.show, bodyHide: post.bodyHide, btnCls: post.btnCls, btnPressed: post.btnPressed });
    // toggle translation back ON via button, then reload → ON
    await cdp.clickSel('#btnTranslation'); await sleep(150);
    await cdp.goto(URL); await sleep(250); await bootWait(); await sleep(500);
    const post2 = await ev(`({ show: state.showTranslation, bodyHide: document.body.classList.contains('hide-translation'), btnCls: document.getElementById('btnTranslation').classList.contains('is-on'), pressed: document.getElementById('btnTranslation').getAttribute('aria-pressed'), id: state.paletteId })`);
    check('reload after toggling translation ON: restored ON, palette still manual', post2.show === true && post2.bodyHide === false && post2.btnCls === true && post2.pressed === 'true' && post2.id === 'madras-filter', post2);
    check('no console errors during desktop run so far', cdp.consoleErrors().length === 0, cdp.consoleErrors().slice(0, 5));
  });
}

// Layout measurement snapshot for the current viewport
const waitOpen = (id) => cdp.waitFor(`(() => { const r = document.getElementById('${id}').getBoundingClientRect(); return r.x >= -1 && r.right <= innerWidth + 1 && r.width > 10; })()`, 5000).catch(() => false);
const waitClosed = (id) => cdp.waitFor(`(() => { const r = document.getElementById('${id}').getBoundingClientRect(); return r.right <= 1 || r.x >= innerWidth - 1; })()`, 5000).catch(() => false);

const LAYOUT = `(() => {
  const R = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), left: Math.round(r.x), top: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), right: Math.round(r.right), bottom: Math.round(r.bottom) }; };
  const vis = (el) => { if (!el) return false; const cs = getComputedStyle(el); const r = el.getBoundingClientRect(); return cs.display !== 'none' && cs.visibility !== 'hidden' && Number(cs.opacity) > 0.01 && r.width > 1 && r.height > 1 && r.right > 1 && r.x < innerWidth - 1; };
  const top = document.getElementById('topbar');
  const kids = [...top.querySelectorAll('.brand-group > *, .topbar-actions > *')].filter(vis).map(e => ({ id: e.id || e.className.split(' ')[0], ...R(e) }));
  const overlaps = [];
  for (let i = 0; i < kids.length; i++) for (let j = i + 1; j < kids.length; j++) {
    const a = kids[i], b = kids[j];
    // ignore parent/child (brand-group children vs brand itself): only compare direct header items
    const ax = a.x + 2, ay = a.y + 2, ar = a.right - 2, ab = a.bottom - 2, bx = b.x + 2, by = b.y + 2, br = b.right - 2, bb = b.bottom - 2;
    if (ax < br && ar > bx && ay < bb && ab > by) overlaps.push([a.id, b.id]);
  }
  const clipped = kids.filter(k => k.x < -0.5 || k.right > innerWidth + 0.5 || k.y < -0.5 || k.bottom > innerHeight + 0.5).map(k => k.id);
  const dock = document.querySelector('.stage-bottom'), stage = document.getElementById('stage');
  const sr = R(stage), dr = R(dock);
  const panels = { library: vis(document.getElementById('libraryPanel')) ? getComputedStyle(document.getElementById('libraryPanel')).position : 'hidden', inspector: vis(document.getElementById('inspector')) ? getComputedStyle(document.getElementById('inspector')).position : 'hidden' };
  const cols = ['libraryPanel', 'stage', 'inspector'].map(id => { const el = document.getElementById(id); return vis(el) ? { id, ...R(el) } : { id, hidden: true }; });
  return {
    vw: innerWidth, vh: innerHeight, scrollW: document.documentElement.scrollWidth, bodyScrollW: document.body.scrollWidth, scrollH: document.documentElement.scrollHeight, bodyScrollH: document.body.scrollHeight,
    cols, panels, topbar: R(top), kids, overlaps, clipped, stage: sr, dock: dr,
    dockFullyVisible: !!dr && !!sr && dr.top >= 0 && dr.bottom <= innerHeight + 0.5 && dr.bottom <= sr.bottom + 1 && dr.left >= sr.left - 1 && dr.right <= sr.right + 1,
    stageFullyVisible: !!sr && sr.top >= 0 && sr.bottom <= innerHeight + 0.5 && sr.left >= -0.5 && sr.right <= innerWidth + 0.5,
    stageH: sr ? sr.h : 0, dockH: dr ? dr.h : 0
  };
})()`;

async function layoutChecks(tag) {
  const L = await ev(LAYOUT);
  check(`[${tag}] no horizontal page scroll (scrollWidth <= innerWidth)`, L.scrollW <= L.vw && L.bodyScrollW <= L.vw, { vw: L.vw, scrollW: L.scrollW, bodyScrollW: L.bodyScrollW });
  check(`[${tag}] no vertical page scroll (fixed app shell)`, L.scrollH <= L.vh + 2, { vh: L.vh, scrollH: L.scrollH });
  check(`[${tag}] stage fully in viewport`, L.stageFullyVisible, { stage: L.stage });
  check(`[${tag}] player dock fully visible inside stage/viewport`, L.dockFullyVisible, { dock: L.dock, stageBottom: L.stage && L.stage.bottom, dockH: L.dockH });
  check(`[${tag}] topbar buttons not overlapping`, L.overlaps.length === 0, { overlaps: L.overlaps, kids: L.kids.map(k => k.id + ':' + k.x + '-' + k.right) });
  check(`[${tag}] topbar buttons not clipped`, L.clipped.length === 0, { clipped: L.clipped, kids: L.kids.map(k => k.id) });
  return L;
}

async function responsive() {
  // ══ 1600×1000 ══
  await cdp.resize(1600, 1000); await sleep(300);
  if (!(await ev('document.documentElement.classList.contains("is-ready")'))) { await freshLoad(false); }
  await sleep(1200);
  const L1600 = await layoutChecks('1600x1000');
  const c1600 = L1600.cols;
  check('[1600x1000] 3 columns visible (library | stage | inspector), no overlap', !c1600[0].hidden && !c1600[1].hidden && !c1600[2].hidden && c1600[0].right <= c1600[1].x + 1 && c1600[1].right <= c1600[2].x + 1, c1600);
  await shot('ui-10-1600x1000.jpg');

  // ══ 1000×700 ══
  await cdp.resize(1000, 700); await sleep(500);
  await waitClosed('inspector'); await sleep(300);
  let L = await layoutChecks('1000x700');
  check('[1000x700] library docked + inspector off-canvas initially', !L.cols[0].hidden && L.cols[2].hidden === true && L.cols[0].x >= 0 && L.cols[0].y >= 0, L.cols);
  await shot('ui-11-1000x700-closed.jpg');

  // Open inspector via #btnInspector
  await cdp.clickSel('#btnInspector'); await waitOpen('inspector'); await sleep(200);
  let D = await ev(`(() => { const R = (el) => { const r = el.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), right: Math.round(r.right), bottom: Math.round(r.bottom) }; }; const i = document.getElementById('inspector'), s = document.getElementById('scrim'); const ir = R(i); return { inspOpen: i.classList.contains('is-open'), scrimOpen: s.classList.contains('is-open'), state: { ...state.drawers }, rect: ir, inView: ir.x >= 0 && ir.right <= innerWidth + 1 && ir.y >= 0 && ir.bottom <= innerHeight + 1, scrimRect: R(s) }; })()`);
  check('[1000x700] #btnInspector opens inspector drawer + scrim, fully in viewport', D.inspOpen && D.scrimOpen && D.state.inspector === true && D.inView, D);
  await shot('ui-12-1000x700-inspector.jpg');
  // Scrim click closes
  await clickAt(60, 400); await waitClosed('inspector'); await sleep(150);
  D = await ev(`({ inspOpen: document.getElementById('inspector').classList.contains('is-open'), scrimOpen: document.getElementById('scrim').classList.contains('is-open'), d: { ...state.drawers } })`);
  check('[1000x700] scrim click closes inspector drawer', !D.inspOpen && !D.scrimOpen && D.d.inspector === false, D);

  // Known bug: #btnTheme at 1000x700
  await cdp.clickSel('#btnTheme'); await waitOpen('inspector'); await sleep(250);
  D = await ev(`(() => { const i = document.getElementById('inspector'); return { inspOpen: i.classList.contains('is-open'), scrimOpen: document.getElementById('scrim').classList.contains('is-open'), d: { ...state.drawers }, tab: state.tab, pillOpen: document.getElementById('btnTheme').classList.contains('is-open'), palettePanelVisible: getComputedStyle(document.getElementById('tab-palette')).display !== 'none', cards: document.querySelectorAll('#paletteGrid .palette-card').length, inspectorRect: (() => { const r = i.getBoundingClientRect(); return { x: Math.round(r.x), right: Math.round(r.right), y: Math.round(r.y), bottom: Math.round(r.bottom), vw: innerWidth, vh: innerHeight }; })() }; })()`);
  check('[1000x700] #btnTheme opens inspector drawer + scrim + palette tab', D.inspOpen && D.scrimOpen && D.d.inspector === true && D.tab === 'palette' && D.pillOpen && D.palettePanelVisible && D.cards === 88 && D.inspectorRect.x >= 0 && D.inspectorRect.right <= D.inspectorRect.vw && D.inspectorRect.bottom <= D.inspectorRect.vh, D);
  await shot('ui-13-1000x700-theme-drawer.jpg');

  // Click a palette card inside the drawer (real click)
  const cardId = await ev(`(() => { const cur = state.paletteId; const c = [...document.querySelectorAll('#paletteGrid .palette-card')].find(c => c.dataset.id !== cur && !c.classList.contains('p-light')); return c ? c.dataset.id : null; })()`);
  // Scroll card into view via clickSel, verify hit-test, then click
  const rc = await cdp.clickSel(`.palette-card[data-id="${cardId}"]`);
  const hit = await ev(`(() => { const e = document.elementFromPoint(${rc.x}, ${rc.y}); return { hit: e ? (e.closest('.palette-card')?.dataset.id || e.tagName + '.' + e.className) : null, x: ${rc.x}, y: ${rc.y} }; })()`);
  await sleep(350);
  D = await ev(`({ id: state.paletteId, manual: state.manualPalette, inspOpen: document.getElementById('inspector').classList.contains('is-open'), tab: state.tab, toast: [...document.querySelectorAll('.toast')].map(t => t.textContent.trim()), pill: document.getElementById('themePillName').textContent })`);
  check('[1000x700] palette card clickable inside open drawer (applies theme, drawer stays open)', hit.hit === cardId && D.id === cardId && D.manual === true && D.inspOpen && D.tab === 'palette' && D.toast.some((t) => t.includes(D.pill)), { cardId, hit, D });
  await shot('ui-14-1000x700-theme-applied.jpg');

  // Theme pill when drawer already open: first close pill state by clicking elsewhere inside drawer? Test both orders.
  // (a) drawer open + pill open → click pill: pill toggles closed, drawer must stay open with palette tab
  await cdp.clickSel('#btnTheme'); await sleep(400);
  D = await ev(`({ inspOpen: document.getElementById('inspector').classList.contains('is-open'), scrimOpen: document.getElementById('scrim').classList.contains('is-open'), d: { ...state.drawers }, tab: state.tab, pillOpen: document.getElementById('btnTheme').classList.contains('is-open') })`);
  check('[1000x700] #btnTheme while drawer already open: drawer stays open on palette tab', D.inspOpen && D.scrimOpen && D.tab === 'palette' && D.d.inspector === true, D);
  // close drawer, open via btnInspector, then click pill (pill closed, drawer open on analyze) → palette tab + drawer stays open + pill open
  await clickAt(60, 400); await waitClosed('inspector'); await sleep(150);
  await cdp.clickSel('#btnInspector'); await waitOpen('inspector'); await sleep(150);
  await cdp.clickSel('#btnTheme'); await sleep(300);
  D = await ev(`({ inspOpen: document.getElementById('inspector').classList.contains('is-open'), scrimOpen: document.getElementById('scrim').classList.contains('is-open'), d: { ...state.drawers }, tab: state.tab, pillOpen: document.getElementById('btnTheme').classList.contains('is-open'), cards: document.querySelectorAll('#paletteGrid .palette-card').length })`);
  check('[1000x700] #btnTheme with inspector already open on Analyze: switches to palette tab, keeps drawer open', D.inspOpen && D.scrimOpen && D.tab === 'palette' && D.pillOpen && D.d.inspector === true && D.cards === 88, D);
  // close via inspector X
  await cdp.clickSel('#btnInspectorClose'); await waitClosed('inspector'); await sleep(150);
  D = await ev(`({ inspOpen: document.getElementById('inspector').classList.contains('is-open'), scrimOpen: document.getElementById('scrim').classList.contains('is-open'), d: { ...state.drawers } })`);
  check('[1000x700] #btnInspectorClose closes inspector drawer + scrim', !D.inspOpen && !D.scrimOpen && !D.d.inspector && !D.d.library, D);

  // Focus mode at <=1320: drawer toggles hidden; #btnTheme exits focus mode and opens the palette drawer
  await ev('document.activeElement && document.activeElement.blur && document.activeElement.blur()');
  await cdp.key('f', 'KeyF', 70); await sleep(600);
  let F = await ev(`({ focus: document.body.classList.contains('focus-mode'), inspToggle: getComputedStyle(document.getElementById('btnInspector')).display, libBtn: getComputedStyle(document.getElementById('btnLibrary')).display, helpBtn: getComputedStyle(document.getElementById('btnHelp')).display })`);
  check('[1000x700] focus mode hides drawer toggle buttons (+ library button)', F.focus && F.inspToggle === 'none' && F.libBtn === 'none', F);
  await cdp.clickSel('#btnTheme'); await waitOpen('inspector'); await sleep(250);
  F = await ev(`({ focus: document.body.classList.contains('focus-mode'), inspOpen: document.getElementById('inspector').classList.contains('is-open'), scrim: document.getElementById('scrim').classList.contains('is-open'), tab: state.tab, d: { ...state.drawers }, inspDisplay: getComputedStyle(document.getElementById('inspector')).display, topEl: (() => { const e = document.elementFromPoint(500, 400); return e ? e.tagName + '.' + e.className : null; })() })`);
  check('[1000x700] #btnTheme in focus mode exits focus mode, opens palette drawer (not hidden under a scrim)', !F.focus && F.inspOpen && F.scrim && F.tab === 'palette' && F.d.inspector === true && F.inspDisplay !== 'none', F);
  // Resize while drawer open: growing past 1320 drops drawer state, shrinking back keeps it closed
  await cdp.resize(1600, 1000); await sleep(700);
  const RZ1 = await ev(`({ inspOpen: document.getElementById('inspector').classList.contains('is-open'), scrim: document.getElementById('scrim').classList.contains('is-open'), d: { ...state.drawers } })`);
  await cdp.resize(1000, 700); await sleep(500); await waitClosed('inspector'); await sleep(250);
  const RZ2 = await ev(`(() => { const r = document.getElementById('inspector').getBoundingClientRect(); return { inspOpen: document.getElementById('inspector').classList.contains('is-open'), scrim: document.getElementById('scrim').classList.contains('is-open'), d: { ...state.drawers }, offCanvas: r.x >= innerWidth - 1 || r.right <= 1, vw: innerWidth }; })()`);
  check('[1000x700] resize 1000→1600→1000 closes stale drawer state (drawer does not pop back open)', !RZ1.inspOpen && !RZ1.scrim && !RZ1.d.inspector && RZ2.d.inspector === false && !RZ2.inspOpen && !RZ2.scrim && RZ2.offCanvas, { RZ1, RZ2 });

  // ══ 760×800 ══
  await cdp.resize(760, 800); await sleep(600);
  await waitClosed('libraryPanel'); await waitClosed('inspector'); await sleep(300);
  L = await layoutChecks('760x800');
  check('[760x800] library + inspector both off-canvas initially', L.cols[0].hidden === true && L.cols[2].hidden === true, L.cols);
  await shot('ui-15-760x800-closed.jpg');
  await cdp.clickSel('#btnLibrary'); await waitOpen('libraryPanel'); await sleep(150);
  D = await ev(`(() => { const R = (el) => { const r = el.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), right: Math.round(r.right), bottom: Math.round(r.bottom) }; }; const l = document.getElementById('libraryPanel'); const r = R(l); return { open: l.classList.contains('is-open'), scrim: document.getElementById('scrim').classList.contains('is-open'), d: { ...state.drawers }, rect: r, inView: r.x >= 0 && r.right <= innerWidth + 1 && r.y >= 0 && r.bottom <= innerHeight + 1, cards: document.querySelectorAll('#trackList .track-card').length }; })()`);
  check('[760x800] #btnLibrary opens library drawer + scrim, in viewport, tracks listed', D.open && D.scrim && D.d.library === true && D.inView && D.cards >= 5, D);
  await shot('ui-16-760x800-library.jpg');
  await cdp.clickSel('.track-card[data-id="nilavu-pesum"]'); await sleep(200);
  // selecting a track closes drawers at <=1320 (03-analysis) — wait for close or close via scrim ourselves
  await sleep(1200);
  D = await ev(`({ libOpen: document.getElementById('libraryPanel').classList.contains('is-open'), inspOpen: document.getElementById('inspector').classList.contains('is-open'), scrim: document.getElementById('scrim').classList.contains('is-open'), d: { ...state.drawers }, active: state.activeId })`);
  if (D.libOpen) { await clickAt(700, 400); await sleep(500); D = await ev(`({ libOpen: document.getElementById('libraryPanel').classList.contains('is-open'), scrim: document.getElementById('scrim').classList.contains('is-open'), d: { ...state.drawers } })`); check('[760x800] scrim closes library drawer', !D.libOpen && !D.scrim && !D.d.library, D); }
  else check('[760x800] library drawer auto-closed after choosing a track', !D.libOpen && !D.scrim, D);

  await cdp.clickSel('#btnInspector'); await waitOpen('inspector'); await sleep(150);
  D = await ev(`(() => { const R = (el) => { const r = el.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), right: Math.round(r.right), bottom: Math.round(r.bottom) }; }; const i = document.getElementById('inspector'); const r = R(i); return { open: i.classList.contains('is-open'), scrim: document.getElementById('scrim').classList.contains('is-open'), d: { ...state.drawers }, rect: r, inView: r.x >= 0 && r.right <= innerWidth + 1 && r.y >= 0 && r.bottom <= innerHeight + 1, tabs: [...document.querySelectorAll('.tab-btn')].map(b => { const br = R(b); return b.dataset.tab + ':' + br.right; }) }; })()`);
  check('[760x800] #btnInspector opens inspector drawer + scrim, in viewport, tabs inside', D.open && D.scrim && D.d.inspector === true && D.inView, D);
  await shot('ui-17-760x800-inspector.jpg');
  await clickAt(30, 400); await waitClosed('inspector'); await sleep(150);
  D = await ev(`({ inspOpen: document.getElementById('inspector').classList.contains('is-open'), scrimOpen: document.getElementById('scrim').classList.contains('is-open') })`);
  check('[760x800] scrim closes inspector drawer', !D.inspOpen && !D.scrimOpen, D);

  // ══ 390×844 ══
  await cdp.resize(390, 844); await sleep(500);
  await waitClosed('libraryPanel'); await waitClosed('inspector'); await sleep(350);
  L = await layoutChecks('390x844');
  check('[390x844] single column: library + inspector off-canvas', L.cols[0].hidden === true && L.cols[2].hidden === true, L.cols);
  await shot('ui-18-390x844-closed.jpg');

  await cdp.clickSel('#btnLibrary'); await waitOpen('libraryPanel'); await sleep(150);
  D = await ev(`(() => { const R = (el) => { const r = el.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), right: Math.round(r.right), bottom: Math.round(r.bottom) }; }; const l = document.getElementById('libraryPanel'); const r = R(l); return { open: l.classList.contains('is-open'), scrim: document.getElementById('scrim').classList.contains('is-open'), rect: r, inView: r.x >= 0 && r.right <= innerWidth + 1 && r.y >= 0 && r.bottom <= innerHeight + 1, scrollH: document.documentElement.scrollWidth, vw: innerWidth }; })()`);
  check('[390x844] #btnLibrary opens library drawer, in viewport, no h-scroll', D.open && D.scrim && D.inView && D.scrollH <= D.vw, D);
  await shot('ui-19-390x844-library.jpg');
  await clickAt(380, 420); await waitClosed('libraryPanel'); await sleep(150);
  D = await ev(`({ libOpen: document.getElementById('libraryPanel').classList.contains('is-open'), scrimOpen: document.getElementById('scrim').classList.contains('is-open'), d: { ...state.drawers } })`);
  check('[390x844] scrim closes library drawer', !D.libOpen && !D.scrimOpen && !D.d.library, D);

  // Known bug at 390x844: #btnTheme opens inspector drawer on palette tab
  await cdp.clickSel('#btnTheme'); await waitOpen('inspector'); await sleep(300);
  D = await ev(`(() => { const R = (el) => { const r = el.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), right: Math.round(r.right), bottom: Math.round(r.bottom) }; }; const i = document.getElementById('inspector'); const r = R(i); return { open: i.classList.contains('is-open'), scrim: document.getElementById('scrim').classList.contains('is-open'), d: { ...state.drawers }, tab: state.tab, pillOpen: document.getElementById('btnTheme').classList.contains('is-open'), rect: r, inView: r.x >= 0 && r.right <= innerWidth + 1 && r.y >= 0 && r.bottom <= innerHeight + 1, cards: document.querySelectorAll('#paletteGrid .palette-card').length, tabRects: [...document.querySelectorAll('.tab-btn')].map(b => b.dataset.tab + ':' + R(b).x + '-' + R(b).right) }; })()`);
  check('[390x844] #btnTheme opens inspector drawer + scrim + palette tab, in viewport', D.open && D.scrim && D.d.inspector === true && D.tab === 'palette' && D.pillOpen && D.inView && D.cards === 88, D);
  await shot('ui-20-390x844-theme-drawer.jpg');

  // Card clickable inside drawer at 390
  const card390 = await ev(`(() => { const cur = state.paletteId; const c = [...document.querySelectorAll('#paletteGrid .palette-card')].find(c => c.dataset.id !== cur && !c.classList.contains('p-light')); return c ? c.dataset.id : null; })()`);
  const rc2 = await cdp.clickSel(`.palette-card[data-id="${card390}"]`);
  const hit2 = await ev(`(() => { const e = document.elementFromPoint(${rc2.x}, ${rc2.y}); return { hit: e ? (e.closest('.palette-card')?.dataset.id || e.tagName + '.' + e.className) : null, x: ${rc2.x}, y: ${rc2.y}, vw: innerWidth, vh: innerHeight }; })()`);
  await sleep(350);
  D = await ev(`({ id: state.paletteId, manual: state.manualPalette, inspOpen: document.getElementById('inspector').classList.contains('is-open'), toast: [...document.querySelectorAll('.toast')].map(t => t.textContent.trim()), pill: document.getElementById('themePillName').textContent })`);
  check('[390x844] palette card clickable inside drawer (applies theme)', hit2.hit === card390 && D.id === card390 && D.manual === true && D.inspOpen && D.toast.some((t) => t.includes(D.pill)), { card390, hit2, D });
  await shot('ui-21-390x844-theme-applied.jpg');

  // Pill again while drawer open
  await cdp.clickSel('#btnTheme'); await sleep(500);
  D = await ev(`({ inspOpen: document.getElementById('inspector').classList.contains('is-open'), scrimOpen: document.getElementById('scrim').classList.contains('is-open'), d: { ...state.drawers }, tab: state.tab })`);
  check('[390x844] #btnTheme while drawer already open: stays open on palette tab', D.inspOpen && D.scrimOpen && D.tab === 'palette' && D.d.inspector === true, D);
  // close via scrim (left edge — inspector width min(360, vw-28) = 360, right:14 => x 16..376; click at x=6)
  await clickAt(5, 500); await waitClosed('inspector'); await sleep(150);
  D = await ev(`({ inspOpen: document.getElementById('inspector').classList.contains('is-open'), scrimOpen: document.getElementById('scrim').classList.contains('is-open'), d: { ...state.drawers } })`);
  check('[390x844] scrim click (left sliver) closes inspector drawer', !D.inspOpen && !D.scrimOpen && !D.d.inspector, D);

  // Search input inside drawer at 390 + palette font sizes legibility
  await cdp.clickSel('#btnInspector'); await waitOpen('inspector'); await sleep(200);
  await cdp.clickSel('.tab-btn[data-tab="palette"]'); await sleep(500);
  const searchRect = await ev(`(() => { const i = document.getElementById('paletteSearch'); const r = i.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height), right: Math.round(r.right), vw: innerWidth }; })()`);
  check('[390x844] palette search usable inside drawer', searchRect.w > 120 && searchRect.right <= 390, searchRect);
  await clickAt(5, 500); await waitClosed('inspector'); await sleep(150);

  // Tabs in inspector at 390 (all 3 visible, not clipped)
  await cdp.clickSel('#btnInspector'); await waitOpen('inspector'); await sleep(300);
  const tabInfo = await ev(`(() => { const R = (el) => { const r = el.getBoundingClientRect(); return { x: Math.round(r.x), right: Math.round(r.right), y: Math.round(r.y), bottom: Math.round(r.bottom) }; }; return [...document.querySelectorAll('.tab-btn')].map(b => ({ tab: b.dataset.tab, text: b.textContent.trim(), ...R(b), clipped: b.scrollWidth > b.clientWidth + 1 })); })()`);
  check('[390x844] inspector tab buttons fit inside drawer (no clipping/overflow)', tabInfo.every(t => t.x >= 14 && t.right <= 376 && !t.clipped), tabInfo);
  await shot('ui-22-390x844-inspector.jpg');
  await cdp.clickSel('#btnInspectorClose'); await waitClosed('inspector'); await sleep(200);
  await shot('ui-23-390x844-final.jpg');

  // Brand / topbar details at 390
  const topInfo = await ev(`(() => { const cs = (sel) => { const el = document.querySelector(sel); return el ? getComputedStyle(el).display : null; }; const b = document.getElementById('brandHome').getBoundingClientRect(); const kids = [...document.querySelectorAll('#brandHome > *')].map(e => ({ cls: e.className, disp: getComputedStyle(e).display, x: Math.round(e.getBoundingClientRect().x), r: Math.round(e.getBoundingClientRect().right) })); return { divider: cs('.brand-divider'), sub: cs('.brand-sub'), help: cs('#btnHelp'), themeName: cs('.theme-pill-name'), kids, brand: { x: Math.round(b.x), r: Math.round(b.right) } }; })()`);
  console.log('[info] 390 topbar brand:', JSON.stringify(topInfo));
  check('[390x844] brand extras hidden on phone (divider, sub, pill name, help button)', topInfo.divider === 'none' && topInfo.sub === 'none' && topInfo.help === 'none' && topInfo.themeName === 'none', topInfo);

  // Help via ? key on phone (button hidden) + fits viewport
  await ev('document.activeElement && document.activeElement.blur && document.activeElement.blur()');
  await cdp.key('?', 'Slash', 191); await sleep(450);
  const H390 = await ev(`(() => { const m = document.getElementById('helpModal'); const dlg = m.querySelector('.modal'); const r = dlg.getBoundingClientRect(); return { open: m.classList.contains('is-open'), modal: state.modal, modalOpen: document.body.classList.contains('modal-open'), rect: { x: Math.round(r.x), right: Math.round(r.right), y: Math.round(r.y), bottom: Math.round(r.bottom) }, vw: innerWidth, vh: innerHeight, scrollW: document.documentElement.scrollWidth, bodyScrollable: dlg.scrollHeight > dlg.clientHeight }; })()`);
  check('[390x844] help modal via ? fits viewport, no h-scroll', H390.open && H390.modal === 'help' && H390.modalOpen && H390.rect.x >= 0 && H390.rect.right <= H390.vw && H390.rect.y >= 0 && H390.rect.bottom <= H390.vh && H390.scrollW <= H390.vw, H390);
  await shot('ui-24-390x844-help.jpg');
  await cdp.key('Escape', 'Escape', 27); await sleep(350);
  const H390b = await ev(`({ modal: state.modal, modalOpen: document.body.classList.contains('modal-open') })`);
  check('[390x844] Esc closes help, modal-open removed', H390b.modal === null && !H390b.modalOpen, H390b);

  // Focus mode on phone
  await cdp.key('f', 'KeyF', 70); await sleep(800);
  const F390 = await ev(`(() => { const s = document.getElementById('stage').getBoundingClientRect(), bg = document.getElementById('bgCanvas'); return { focus: document.body.classList.contains('focus-mode'), w: Math.round(s.width), cw: bg.width, scrollW: document.documentElement.scrollWidth, vw: innerWidth, lib: getComputedStyle(document.getElementById('libraryPanel')).display, insp: getComputedStyle(document.getElementById('inspector')).display, dockBottom: Math.round(document.querySelector('.stage-bottom').getBoundingClientRect().bottom), vh: innerHeight, stageTop: Math.round(s.top), stageRight: Math.round(s.right) }; })()`);
  check('[390x844] focus mode: panels hidden, canvas matches stage, no h-scroll, dock visible', F390.focus && F390.lib === 'none' && F390.insp === 'none' && Math.abs(F390.cw - F390.w) <= 2 && F390.scrollW <= F390.vw && F390.dockBottom <= F390.vh && F390.stageRight <= F390.vw, F390);
  await shot('ui-25-390x844-focus.jpg');
  await cdp.key('Escape', 'Escape', 27); await sleep(650);
  const F390b = await ev(`({ focus: document.body.classList.contains('focus-mode'), lib: getComputedStyle(document.getElementById('libraryPanel')).display })`);
  check('[390x844] Esc exits focus mode', !F390b.focus, F390b);
  await sleep(200);

  // Narrow phone widths: topbar wordmark vs action buttons
  const widths = [430, 412, 390, 375, 360, 320];
  for (const w of widths) {
    await cdp.resize(w, 844); await sleep(380);
    const m = await ev(`(() => {
      const R = (el) => { const r = el.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), right: Math.round(r.right), bottom: Math.round(r.bottom) }; };
      const vis = (el) => { const cs = getComputedStyle(el); const r = el.getBoundingClientRect(); return cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 1; };
      const word = document.querySelector('.brand-word'), brand = document.getElementById('brandHome');
      const acts = [...document.querySelectorAll('.topbar-actions > *')].filter(vis).map(e => ({ id: e.id || e.className.split(' ')[0], ...R(e) }));
      const overlaps = [];
      for (let i = 0; i < acts.length; i++) for (let j = i + 1; j < acts.length; j++) { const a = acts[i], b = acts[j]; if (a.x + 1 < b.right - 1 && a.right - 1 > b.x + 1 && a.y + 1 < b.bottom - 1 && a.bottom - 1 > b.y + 1) overlaps.push([a.id, b.id]); }
      const wr = R(word), br = R(brand), firstAct = acts.length ? acts[0] : null;
      return { vw: innerWidth, scrollW: document.documentElement.scrollWidth, word: wr, brand: br, firstAct: firstAct ? { id: firstAct.id, x: firstAct.x } : null, overlaps, acts: acts.map(a => a.id + ':' + a.x + '-' + a.right + '@' + a.y + '-' + a.bottom), wordClear: firstAct ? wr.right <= firstAct.x - 2 : true, brandContainsWord: wr.right <= br.right + 0.5, actInView: acts.every(a => a.x >= -0.5 && a.right <= innerWidth + 0.5 && a.bottom <= innerHeight) };
    })()`);
    check('[topbar ' + w + 'px] wordmark clear of action buttons, actions in view, no h-scroll', m.scrollW <= m.vw && m.overlaps.length === 0 && m.wordClear && m.brandContainsWord && m.actInView, { vw: m.vw, scrollW: m.scrollW, wordRight: m.word.right, brandRight: m.brand.right, firstAct: m.firstAct, overlaps: m.overlaps, acts: m.acts, wordClear: m.wordClear, brandContainsWord: m.brandContainsWord });
    if (w === 360) await shot('ui-26-360x844-topbar.jpg');
  }
  await cdp.resize(390, 844); await sleep(350);
  check('no console errors during responsive run', cdp.consoleErrors().length === 0, cdp.consoleErrors().slice(0, 6));
}

(async () => {
  cdp = await launch({ width: 1600, height: 1000, port: PORT });
  try {
    if (MODE === 'responsive') { await cdp.goto(URL); await sleep(250); await bootWait(); }
    if (MODE === 'desktop' || MODE === 'all') await desktop();
    if (MODE === 'responsive' || MODE === 'all') await responsive();
  } finally {
    const fails = results.filter((r) => !r.pass);
    console.log('\n===== SUMMARY: ' + (results.length - fails.length) + '/' + results.length + ' passed =====');
    if (fails.length) console.log('FAILED:\n' + fails.map((f) => ' - ' + f.name + (f.extra !== undefined ? ' :: ' + JSON.stringify(f.extra).slice(0, 400) : '')).join('\n'));
    try { fs.writeFileSync(path.join(__dirname, 'reports', 'ui-last-run.json'), JSON.stringify({ mode: MODE, at: new Date().toISOString(), results, consoleErrors: cdp.consoleErrors() }, null, 2)); } catch (e) { console.log('could not write json', e.message); }
    await cdp.close();
  }
})().catch((e) => { console.error('SCENARIO FAILED', e); process.exit(1); });
