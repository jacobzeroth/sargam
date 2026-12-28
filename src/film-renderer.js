/* Sargam Film Renderer — builds the exported lyric film frame by frame on Canvas 2D.
   Also powers the live cover art so the player and the rendered film share one visual DNA. */
(function (global) {
  'use strict';

  var STACKS = {
    en: '"Manrope", "Noto Sans", sans-serif',
    ta: '"Noto Sans Tamil", "Nirmala UI", "Latha", sans-serif',
    hi: '"Noto Sans Devanagari", "Nirmala UI", "Mangal", sans-serif',
    ur: '"Noto Nastaliq Urdu", "Noto Sans Arabic", "Nirmala UI", serif',
    pa: '"Noto Sans Gurmukhi", "Nirmala UI", "Raavi", sans-serif',
    pnb: '"Noto Nastaliq Urdu", "Noto Sans Arabic", "Jameel Noori Nastaleeq", serif',
    sd: '"Noto Sans Arabic", "Nirmala UI", sans-serif',
    ps: '"Noto Sans Arabic", "Nirmala UI", sans-serif',
    ar: '"Noto Sans Arabic", "Nirmala UI", sans-serif',
    mr: '"Noto Sans Devanagari", "Nirmala UI", sans-serif',
    ne: '"Noto Sans Devanagari", "Nirmala UI", sans-serif',
    bn: '"Noto Sans Bengali", "Nirmala UI", "Vrinda", sans-serif',
    te: '"Noto Sans Telugu", "Nirmala UI", "Gautami", sans-serif',
    kn: '"Noto Sans Kannada", "Nirmala UI", "Tunga", sans-serif',
    ml: '"Noto Sans Malayalam", "Nirmala UI", "Kartika", sans-serif',
    gu: '"Noto Sans Gujarati", "Nirmala UI", "Shruti", sans-serif',
    si: '"Noto Sans Sinhala", "Nirmala UI", "Iskoola Pota", sans-serif',
    or: '"Noto Sans Oriya", "Nirmala UI", "Kalinga", sans-serif'
  };
  var RTL = { ur: 1, pnb: 1, sd: 1, ps: 1, ar: 1 };
  var DISPLAY = '"Fraunces", "Iowan Old Style", Georgia, serif';
  var UI = '"Manrope", "Segoe UI", sans-serif';

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function easeOut(t) { t = clamp(t, 0, 1); return 1 - Math.pow(1 - t, 3); }
  function easeInOut(t) { t = clamp(t, 0, 1); return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2; }
  function frac(v) { return v - Math.floor(v); }
  function hashStr(s) { var h = 2166136261; s = String(s || ''); for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
  function rng(seed) { var a = seed >>> 0; return function () { a |= 0; a = (a + 0x6D2B79F5) | 0; var t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
  function hexToRgb(hex) {
    hex = String(hex || '#000000').replace('#', '');
    if (hex.length === 3) hex = hex[0] + hex[0] + hex[1] + hex[1] + hex[2] + hex[2];
    var n = parseInt(hex, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  function rgba(hex, a) { var c = hexToRgb(hex); return 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + clamp(a, 0, 1) + ')'; }
  function luminance(hex) { var c = hexToRgb(hex).map(function (v) { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; }
  function fmt(t) { t = Math.max(0, Number(t) || 0); var m = Math.floor(t / 60), s = Math.floor(t % 60); return m + ':' + (s < 10 ? '0' : '') + s; }
  function norm(s) { return String(s || '').toLowerCase().replace(/[\s\u200c\u200d.,!?;:'"“”‘’\-–—()]+/g, ' ').trim(); }
  function isRtlLang(code) { return !!RTL[code]; }
  function stackFor(code) { return STACKS[code] || STACKS.en; }
  function fontStr(weight, size, code) { return weight + ' ' + Math.max(1, Math.round(size * 100) / 100) + 'px ' + stackFor(code); }
  function nativeWeight(code) { return code === 'ur' || code === 'pnb' ? 500 : 600; }

  function roundRect(ctx, x, y, w, h, r) {
    r = Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
  function setSpacing(ctx, px) { try { if ('letterSpacing' in ctx) ctx.letterSpacing = Math.max(0, px) + 'px'; } catch (e) { /* ignore */ } }
  function spaced(ctx, text, x, y, spacing, align) {
    setSpacing(ctx, spacing);
    var prev = ctx.textAlign; if (align) ctx.textAlign = align;
    ctx.fillText(text, x, y);
    if (align) ctx.textAlign = prev;
    setSpacing(ctx, 0);
  }
  function wrapText(ctx, text, maxW) {
    var words = String(text || '').trim().split(/\s+/).filter(Boolean);
    if (!words.length) return [''];
    maxW = Math.max(1, Number(maxW) || 1);
    function breakToken(tok) {
      // very long single token: hard-break by graphemes so nothing overflows maxW
      var chars = Array.from(tok), part = '';
      for (var c = 0; c < chars.length; c++) {
        if (part && ctx.measureText(part + chars[c]).width > maxW) { lines.push(part); part = chars[c]; }
        else part += chars[c];
      }
      return part;
    }
    var lines = [], cur = '';
    for (var i = 0; i < words.length; i++) {
      var w = words[i];
      if (ctx.measureText(w).width > maxW) {
        // Word cannot fit on a line of its own: flush the current line, then split it.
        if (cur) { lines.push(cur); cur = ''; }
        cur = breakToken(w);
        continue;
      }
      var test = cur ? cur + ' ' + w : w;
      if (ctx.measureText(test).width <= maxW) cur = test;
      else { if (cur) lines.push(cur); cur = w; }
    }
    if (cur) lines.push(cur);
    return lines;
  }
  // Fit text into width by stepping size down, then wrapping into at most maxLines at final size.
  function layoutBlock(ctx, text, o) {
    var size = o.size, lines = [], minSize = o.minSize || size * 0.62;
    for (; size >= minSize; size -= Math.max(1, o.step || 2)) {
      ctx.font = o.font(size);
      var w = ctx.measureText(text).width;
      if (w <= o.maxW) { lines = [text]; break; }
      if (o.maxLines > 1) {
        var wrapped = wrapText(ctx, text, o.maxW);
        if (wrapped.length <= o.maxLines) { lines = wrapped; size = Math.max(size, minSize); break; }
      }
      if (size - Math.max(1, o.step || 2) < minSize) {
        ctx.font = o.font(minSize); size = minSize;
        lines = o.maxLines > 1 ? wrapText(ctx, text, o.maxW).slice(0, o.maxLines) : [text];
      }
    }
    ctx.font = o.font(size);
    var lh = size * (o.lineHeight || 1.22);
    return { size: size, lines: lines, lh: lh, height: lines.length * lh, width: Math.max.apply(null, lines.map(function (l) { return ctx.measureText(l).width; })) };
  }
  /* ---------- Word-level typography for karaoke lines ---------- */
  // Same fitting rules as layoutBlock, but wraps and positions every word separately so the
  // film renderer can light up the word being sung with its own shimmer sweep. Words keep a
  // 1:1 mapping with line.words, so the highlight can never drift onto a neighbouring word.
  function layoutWordBlock(ctx, words, o) {
    var minSize = o.minSize || o.size * 0.62, step = Math.max(1, o.step || 2);
    var lhF = o.lineHeight || 1.22;
    function build(sz) {
      ctx.font = o.font(sz);
      // Guarantee a readable word gap even in connected scripts (Nastaliq etc.) where the
      // space advance is narrow.
      var spaceW = Math.max(ctx.measureText(' ').width, sz * 0.14);
      var rows = [], cur = [], curW = 0, maxRowW = 0, i, wText, wW, dx;
      for (i = 0; i < words.length; i++) {
        wText = words[i].text || '';
        wW = ctx.measureText(wText).width;
        dx = cur.length ? curW + spaceW : 0;
        if (cur.length && dx + wW > o.maxW) {
          rows.push({ items: cur, width: curW });
          if (curW > maxRowW) maxRowW = curW;
          cur = []; curW = 0; dx = 0;
        }
        cur.push({ wi: i, text: wText, w: wW, dx: dx });
        curW = dx + wW;
      }
      if (cur.length) { rows.push({ items: cur, width: curW }); if (curW > maxRowW) maxRowW = curW; }
      var lh = sz * lhF;
      return { size: sz, lh: lh, rows: rows, height: rows.length * lh, width: maxRowW };
    }
    var size = o.size, out = build(size);
    for (; size >= minSize; size -= step) {
      out = build(size);
      if (out.rows.length <= o.maxLines) break;
      if (size - step < minSize) { out = build(minSize); break; }
    }
    return out;
  }

  // Current word: lit highlight→accent gradient with a soft white shimmer band that travels
  // across the word (left→right in LTR, right→left in RTL), looping with the song time.
  function drawShimmerWord(ctx, text, x, y, w, t, p, u, rtl, fillX, align, size) {
    var x0 = x, x1 = x + w, ww = Math.max(1, w);
    var hi = p.highlight || '#fff3d9', ac = p.accent || '#e9b872';
    ctx.save();
    ctx.textAlign = align;
    ctx.shadowColor = rgba(ac, 0.72); ctx.shadowBlur = 24 * u;
    var base = ctx.createLinearGradient(rtl ? x1 : x0, 0, rtl ? x0 : x1, 0);
    base.addColorStop(0, rgba(hi, 1)); base.addColorStop(1, rgba(ac, 1));
    ctx.fillStyle = base;
    ctx.fillText(text, fillX, y);
    ctx.shadowBlur = 0;
    // moving white band, clipped to the word's box so it only re-tints the glyphs
    var bandW = Math.max(u * 24, ww * 0.55);
    var span = ww + bandW * 2;
    var phase = ((t * 1.25) % 1 + 1) % 1;
    var cx = rtl ? (x1 + bandW - phase * span) : (x0 - bandW + phase * span);
    ctx.beginPath();
    ctx.rect(x - 6 * u, y - size * 1.28, w + 12 * u, size * 2.3);
    ctx.clip();
    var g = ctx.createLinearGradient(cx - bandW, 0, cx + bandW, 0);
    g.addColorStop(0, 'rgba(255,255,255,0)');
    g.addColorStop(0.5, 'rgba(255,255,255,0.96)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillText(text, fillX, y);
    ctx.restore();
  }

  function fitSize(ctx, text, weight, maxSize, minSize, maxW, code) {
    for (var s = maxSize; s >= minSize; s -= 2) {
      ctx.font = fontStr(weight, s, code);
      if (ctx.measureText(text).width <= maxW) return s;
    }
    return minSize;
  }

  /* ---------- Per-song camera choreography (keyframed camera movement) ----------
     Every song gets its own deterministic camera plan: a list of keyframes
     (time → zoom / pan / roll) built from the track's id, tempo, detected
     sections and energy curve. Consecutive keyframes are joined with a quintic
     smooth ease, so the camera glides between poses with zero-velocity holds at
     each shot boundary. Different songs map to different move styles (push-in,
     drift, breathe, tilt, sway, orbit, pulse, crane) and carry their own seeded
     amplitudes/phases, so no two songs move the same way. */
  var CAMERA_STYLES = ['push-in', 'drift', 'breathe', 'tilt', 'sway', 'orbit', 'pulse', 'crane'];
  var CAMERA_MIN_ZOOM = 1.022;   // keyframe zoom floor
  var CAMERA_MAX_PAN = 0.016;    // ≤ 1.6 % of frame width/height
  var CAMERA_MAX_ROLL = 0.008;   // ≤ ~0.46° of roll
  var CAMERA_BASS_BOOST = 0.006; // extra live zoom from bass energy
  // Typography rides the same camera with damped travel (parallax) so lyrics and
  // title cards keep a safe title margin even at the edges of the camera envelope.
  var CAMERA_TYPE_ZOOM_DAMP = 0.45;
  var CAMERA_TYPE_PAN_DAMP = 0.35;
  var CAMERA_TYPE_ROLL_DAMP = 0.35;

  function mix32(h) { h ^= h >>> 16; h = Math.imul(h, 0x7feb352d); h ^= h >>> 15; h = Math.imul(h, 0x846ca68b); h ^= h >>> 16; return h >>> 0; }
  function smooth(u) { u = clamp(u, 0, 1); return u * u * u * (u * (u * 6 - 15) + 10); }
  function energyAt(track, time) {
    var pts = track && track.analysis && track.analysis.energyCurve;
    if (!pts || !pts.length) return 0.5;
    var best = pts[0], bd = Math.abs(pts[0].t - time);
    for (var i = 1; i < pts.length; i++) {
      var d = Math.abs(pts[i].t - time);
      if (d < bd) { bd = d; best = pts[i]; }
    }
    return clamp(Number(best.v) || 0, 0, 1);
  }

  // Smallest zoom at which a panned + rolled scene still covers every output pixel.
  // A screen point s maps to source p = c + R(-rot)·(s − c − (xW, yH)) / zoom;
  // requiring all four corners to land inside [0,W]×[0,H] gives the closed form below.
  function cameraCoverZoom(W, H, x, y, rot) {
    W = Math.max(1, Number(W) || 1); H = Math.max(1, Number(H) || 1);
    x = Number(x) || 0; y = Number(y) || 0; rot = Number(rot) || 0;
    // Keep the signed sin/cos inside the pan cross-terms (they mix x, y and roll);
    // only the pure roll overhead uses absolute values.
    var ar = W / H, cs = Math.cos(rot), sn = Math.sin(rot), c = Math.abs(cs), s = Math.abs(sn);
    var zx = c + s / ar + 2 * Math.abs(x * cs + y * sn / ar);
    var zy = ar * s + c + 2 * Math.abs(x * ar * sn - y * cs);
    return Math.max(zx, zy) * 1.0006; // hairline margin so rounding never exposes a pixel
  }

  // Split a camera pose into the scene layer (full move, zoom lifted to cover the
  // frame) and the typography layer (damped parallax move for title-safe text).
  function cameraLayers(cam, W, H) {
    var x = Number(cam && cam.x) || 0, y = Number(cam && cam.y) || 0, rot = Number(cam && cam.rot) || 0;
    var z = Number(cam && cam.zoom) || 1;
    var cover = cameraCoverZoom(W, H, x, y, rot);
    return {
      scene: { zoom: Math.max(z, cover), x: x, y: y, rot: rot },
      type: { zoom: 1 + (z - 1) * CAMERA_TYPE_ZOOM_DAMP, x: x * CAMERA_TYPE_PAN_DAMP, y: y * CAMERA_TYPE_PAN_DAMP, rot: rot * CAMERA_TYPE_ROLL_DAMP }
    };
  }

  // Cache key for the renderer's camera plan: exact duration, output size and an
  // analysis fingerprint, so re-analysing the same track id rebuilds the plan.
  function cameraPlanKey(track, dur, W, H) {
    var an = (track && track.analysis) || {};
    var secs = Array.isArray(an.sections) ? an.sections : [];
    var ec = Array.isArray(an.energyCurve) ? an.energyCurve : [];
    var sig = (Number(an.bpm) || 0) + ':' + secs.length + ':' + ec.length;
    for (var i = 0; i < secs.length; i++) sig += '|' + Math.round((Number(secs[i] && secs[i].start) || 0) * 100);
    var step = Math.max(1, Math.ceil(ec.length / 12));
    for (var j = 0; j < ec.length; j += step) sig += ',' + Math.round((Number(ec[j] && ec[j].v) || 0) * 100);
    return String((track && track.id) || 'sargam') + '|' + (Number(dur) || 0).toFixed(3) + '|' + Math.round(Number(W) || 0) + 'x' + Math.round(Number(H) || 0) + '|' + sig;
  }

  function buildCameraPlan(track, duration) {
    duration = Math.max(1, Number(duration) || 1);
    var id = String((track && track.id) || 'sargam');
    var seed = mix32(hashStr(id + '|cam'));
    var style = CAMERA_STYLES[seed % CAMERA_STYLES.length];
    var r = rng(seed);
    var dir = r() < 0.5 ? -1 : 1;
    var phase = r() * Math.PI * 2;
    var phase2 = r() * Math.PI * 2;
    var jitter = 0.9 + r() * 0.25;

    // 1 · Shot boundaries: detected section starts when they give enough cuts,
    //     otherwise bar-aligned cuts from the tempo.
    var an = (track && track.analysis) || {};
    var bpm = clamp(Number(an.bpm || (track && track.bpm) || 110) || 110, 50, 200);
    var beat = 60 / bpm;
    var cuts = [0];
    var secs = Array.isArray(an.sections) ? an.sections : [];
    for (var i = 0; i < secs.length; i++) {
      var s0 = Number(secs[i] && secs[i].start);
      if (isFinite(s0) && s0 > cuts[cuts.length - 1] + duration * 0.05 && s0 < duration - duration * 0.05) cuts.push(s0);
    }
    if (cuts.length < 4) {
      cuts = [0];
      var bars = Math.max(4, Math.min(8, Math.round(duration / (beat * 16)) + 2));
      for (var b = 1; b < bars; b++) cuts.push((duration * b) / bars);
    }
    cuts.push(duration);

    // 2 · One camera keyframe per cut, shaped by the song's style + energy.
    var keys = [];
    var n = cuts.length;
    for (var j = 0; j < n; j++) {
      var tt = cuts[j];
      var p = n > 1 ? j / (n - 1) : 0;
      var e = energyAt(track, Math.min(duration, tt + 0.05));
      var amp = (0.62 + 0.55 * e) * jitter;
      var kf = { t: tt, zoom: 1.035, x: 0, y: 0, rot: 0 };
      if (style === 'push-in') {
        kf.zoom = 1.025 + 0.055 * p + (e - 0.5) * 0.012;
        kf.x = (-0.5 + p) * 0.016 * dir * amp;
        kf.y = Math.sin(p * Math.PI) * 0.006 * amp;
        kf.rot = (p - 0.5) * 0.003 * dir;
      } else if (style === 'drift') {
        kf.x = (p - 0.5) * 2 * 0.011 * dir * amp;
        kf.y = Math.sin(p * Math.PI * 2 + phase) * 0.005 * amp;
        kf.zoom = 1.045 + Math.sin(p * Math.PI * 2 + phase2) * 0.018;
        kf.rot = Math.sin(p * Math.PI) * 0.0025 * dir;
      } else if (style === 'breathe') {
        kf.zoom = 1.055 + (j % 2 ? -1 : 1) * 0.022 + (e - 0.5) * 0.014;
        kf.x = (j % 2 ? -1 : 1) * 0.003 * dir * amp;
        kf.y = Math.sin(p * Math.PI * 2) * 0.004 * amp;
        kf.rot = (j % 2 ? -1 : 1) * 0.0018 * dir;
      } else if (style === 'tilt') {
        kf.y = (0.5 - p) * 2 * 0.011 * dir * amp;
        kf.x = Math.sin(p * Math.PI * 2 + phase) * 0.005 * amp;
        kf.zoom = 1.05 + Math.sin(p * Math.PI) * 0.015 + (e - 0.5) * 0.01;
        kf.rot = (p - 0.5) * 0.003 * dir;
      } else if (style === 'sway') {
        kf.x = (j % 2 ? -1 : 1) * 0.009 * dir * amp;
        kf.zoom = 1.05 + (j % 2 ? -0.012 : 0.012) + (e - 0.5) * 0.01;
        kf.y = Math.sin(p * Math.PI) * 0.004 * amp;
        kf.rot = (j % 2 ? -1 : 1) * 0.0025 * dir * amp;
      } else if (style === 'orbit') {
        var ang = p * Math.PI * 1.5 * dir + phase;
        kf.x = Math.cos(ang) * 0.009 * amp;
        kf.y = Math.sin(ang) * 0.007 * amp;
        kf.zoom = 1.055 + Math.sin(ang + 1.2) * 0.016;
        kf.rot = Math.sin(ang) * 0.0035;
      } else if (style === 'pulse') {
        kf.zoom = 1.035 + (j % 2 ? 0.036 : 0) + (e - 0.5) * 0.016;
        kf.x = (j % 2 ? 1 : -1) * 0.004 * dir * amp;
        kf.y = (j % 2 ? 1 : -1) * 0.003 * amp;
        kf.rot = (j % 2 ? 1 : -1) * 0.003 * dir;
      } else { // crane
        kf.zoom = 1.085 - 0.05 * p + (e - 0.5) * 0.012;
        kf.y = (p - 0.5) * 2 * 0.01 * dir * amp + Math.sin(p * Math.PI) * 0.004;
        kf.x = (0.5 - p) * 0.008 * dir;
        kf.rot = Math.sin(p * Math.PI * 2) * 0.002;
      }
      // Clamp into the safe camera envelope (no exposed edges, no disorienting moves).
      kf.zoom = clamp(kf.zoom, CAMERA_MIN_ZOOM, 1.13);
      kf.x = clamp(kf.x, -CAMERA_MAX_PAN, CAMERA_MAX_PAN);
      kf.y = clamp(kf.y, -CAMERA_MAX_PAN, CAMERA_MAX_PAN);
      kf.rot = clamp(kf.rot, -CAMERA_MAX_ROLL, CAMERA_MAX_ROLL);
      keys.push(kf);
    }
    return { style: style, id: id, duration: duration, cuts: cuts, keys: keys };
  }

  function poseOf(k) { return { zoom: k.zoom, x: k.x, y: k.y, rot: k.rot }; }
  function cameraAt(plan, t) {
    var ks = plan && plan.keys;
    if (!ks || !ks.length) return { zoom: 1, x: 0, y: 0, rot: 0 };
    t = Number(t);
    if (Number.isNaN(t)) return { zoom: 1, x: 0, y: 0, rot: 0 };
    var n = ks.length;
    if (t <= ks[0].t) return poseOf(ks[0]);
    if (t >= ks[n - 1].t) return poseOf(ks[n - 1]);
    for (var i = 0; i < n - 1; i++) {
      var a = ks[i], b = ks[i + 1], span = b.t - a.t;
      if (t < a.t) return poseOf(a);
      if (!(span > 0.0001)) continue; // skip duplicate / non-positive spans instead of jumping
      if (t < b.t) {
        var e = smooth((t - a.t) / span);
        return {
          zoom: lerp(a.zoom, b.zoom, e),
          x: lerp(a.x, b.x, e),
          y: lerp(a.y, b.y, e),
          rot: lerp(a.rot, b.rot, e)
        };
      }
    }
    return poseOf(ks[n - 1]);
  }
  function applyCamera(ctx, cam, W, H) {
    ctx.translate(W / 2 + cam.x * W, H / 2 + cam.y * H);
    ctx.rotate(cam.rot || 0);
    ctx.scale(cam.zoom, cam.zoom);
    ctx.translate(-W / 2, -H / 2);
  }

  /* ---------- Generated cover art / equaliser ---------- */
  function drawBars(ctx, x, y, w, h, o, seed) {
    var n = o.bars || 16, barW = Math.max(1.4, w / (n * 1.75)), gap = (w - n * barW) / Math.max(1, n - 1);
    var audio = o.audio || {}, energy = audio.energy != null ? audio.energy : 0.35;
    var spec = audio.spectrum, t = o.t || 0, pulse = audio.bass != null ? audio.bass : 0;
    for (var i = 0; i < n; i++) {
      var v;
      if (spec && spec.length) { v = spec[Math.floor((i / n) * (spec.length - 1) * 0.72 + 2)] || 0; v = clamp(v, 0.05, 1); }
      else {
        var base = 0.2 + 0.62 * Math.abs(Math.sin(seed * 0.013 + i * 0.91 + Math.sin(i * 2.3 + seed)));
        v = clamp(base * (0.55 + energy * 0.55) + pulse * 0.28 * Math.abs(Math.sin(t * 3 + i)), 0.1, 1);
      }
      var bh = Math.max(2, h * v);
      ctx.fillStyle = rgba(o.palette.highlight, 0.35 + v * 0.6);
      roundRect(ctx, x + i * (barW + gap), y + h - bh, barW, bh, barW / 2);
      ctx.fill();
    }
  }

  function drawCoverImage(ctx, img, x, y, w, h) {
    var iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
    if (!iw || !ih) return false;
    var s = Math.max(w / iw, h / ih), dw = iw * s, dh = ih * s;
    ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
    return true;
  }

  function drawArt(ctx, x, y, w, h, o) {
    o = o || {};
    var p = o.palette || {};
    var t = o.t || 0, seed = hashStr((o.title || 'sargam') + '|' + (o.motif || 'rain'));
    var lang = o.lang || 'en', rtl = isRtlLang(lang), motif = o.motif || 'rain';
    var radius = o.radius != null ? o.radius : Math.min(w, h) * 0.085;
    var u = Math.min(w, h) / 300;
    ctx.save();
    roundRect(ctx, x, y, w, h, radius);
    ctx.clip();
    var img = o.image, drawn = false;
    if (img && (img.naturalWidth || img.width)) drawn = drawCoverImage(ctx, img, x, y, w, h);
    var title = (lang !== 'en' && o.titleNative) ? o.titleNative : (o.title || 'Untitled');
    if (drawn) {
      var sh = ctx.createLinearGradient(0, y + h * 0.35, 0, y + h);
      sh.addColorStop(0, 'rgba(0,0,0,0)'); sh.addColorStop(1, 'rgba(0,0,0,0.78)');
      ctx.fillStyle = sh; ctx.fillRect(x, y, w, h);
      ctx.fillStyle = 'rgba(255,255,255,0.86)';
      ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left';
      ctx.font = '700 ' + (w * 0.03) + 'px ' + UI; setSpacing(ctx, w * 0.008);
      ctx.fillText('SARGAM ORIGINAL', x + w * 0.065, y + h * 0.095);
      setSpacing(ctx, 0);
      var tS = fitSize(ctx, o.title || 'Untitled', 800, w * 0.08, w * 0.042, w * 0.66, 'en');
      ctx.font = '800 ' + tS + 'px ' + UI; ctx.fillStyle = '#ffffff';
      ctx.fillText(o.title || 'Untitled', x + w * 0.06, y + h * 0.82);
      ctx.font = '600 ' + (w * 0.032) + 'px ' + UI; ctx.fillStyle = 'rgba(255,255,255,0.72)';
      if (o.artist) ctx.fillText(String(o.artist).toUpperCase(), x + w * 0.062, y + h * 0.915);
      drawBars(ctx, x + w * 0.73, y + h * 0.76, w * 0.2, h * 0.14, o, seed);
      ctx.restore(); return;
    }

    // ---- Procedural album art ----
    var base = ctx.createLinearGradient(x, y, x + w, y + h);
    base.addColorStop(0, p.bg2 || '#1a130c'); base.addColorStop(0.52, p.glowB || '#311b0e'); base.addColorStop(1, p.bg || '#0b0907');
    ctx.fillStyle = base; ctx.fillRect(x, y, w, h);
    var g1 = ctx.createRadialGradient(x + w * 0.18, y + h * 0.22, 0, x + w * 0.18, y + h * 0.22, Math.max(w, h) * 0.95);
    g1.addColorStop(0, rgba(p.glowA || '#6a4522', 0.95)); g1.addColorStop(0.48, rgba(p.glowA || '#6a4522', 0.42)); g1.addColorStop(1, rgba(p.glowA || '#6a4522', 0));
    ctx.fillStyle = g1; ctx.fillRect(x, y, w, h);
    var g2 = ctx.createRadialGradient(x + w * 0.88, y + h * 0.86, 0, x + w * 0.88, y + h * 0.86, Math.max(w, h) * 0.72);
    g2.addColorStop(0, rgba(p.accent2 || '#d07a4a', 0.55)); g2.addColorStop(0.55, rgba(p.accent2 || '#d07a4a', 0.16)); g2.addColorStop(1, rgba(p.accent2 || '#d07a4a', 0));
    ctx.fillStyle = g2; ctx.fillRect(x, y, w, h);

    var r = rng(seed), i;
    // fine orbit rings
    ctx.save();
    ctx.strokeStyle = rgba(p.ink || '#fff', 0.12); ctx.lineWidth = Math.max(1, u * 1.1);
    var ox = x + w * 0.76, oy = y + h * 0.3;
    for (i = 0; i < 3; i++) { ctx.beginPath(); ctx.arc(ox, oy, Math.min(w, h) * (0.15 + i * 0.095), 0, Math.PI * 2); ctx.stroke(); }
    ctx.restore();

    if (motif === 'fields') {
      // sun low over rolling fields
      var sx = x + w * 0.7, sy = y + h * 0.42, sr = Math.min(w, h) * 0.21;
      var sg = ctx.createRadialGradient(sx, sy, sr * 0.15, sx, sy, sr * 2.3);
      sg.addColorStop(0, rgba(p.highlight || '#fff3d9', 0.85)); sg.addColorStop(0.36, rgba(p.accent || '#e9b872', 0.55)); sg.addColorStop(1, rgba(p.accent || '#e9b872', 0));
      ctx.fillStyle = sg; ctx.beginPath(); ctx.arc(sx, sy, sr * 2.3, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = rgba(p.highlight || '#fff3d9', 0.92); ctx.beginPath(); ctx.arc(sx, sy, sr * 0.78, 0, Math.PI * 2); ctx.fill();
      // layered fields
      function hill(yBase, amp, phase, color) {
        ctx.beginPath(); ctx.moveTo(x, y + h); ctx.lineTo(x, y + h * yBase);
        ctx.bezierCurveTo(x + w * 0.28, y + h * (yBase - amp), x + w * 0.55, y + h * (yBase + amp * 0.7), x + w, y + h * (yBase - amp * 0.4));
        ctx.lineTo(x + w, y + h); ctx.closePath(); ctx.fillStyle = color; ctx.fill();
      }
      hill(0.6, 0.07, 0, rgba(p.bg2 || '#1a130c', 0.8));
      hill(0.69, 0.06, 1, rgba(p.glowA || '#6a4522', 0.85));
      hill(0.8, 0.045, 2, rgba(p.glowB || '#311b0e', 0.92));
      // mustard blossom dots
      for (i = 0; i < 34; i++) {
        var fx = x + r() * w, fy = y + h * (0.66 + r() * 0.26);
        ctx.fillStyle = rgba(i % 3 ? p.accent : p.accent2, 0.35 + r() * 0.45);
        ctx.beginPath(); ctx.arc(fx, fy, (0.8 + r() * 1.4) * u, 0, Math.PI * 2); ctx.fill();
      }
    } else {
      // luminous moon / sun disc
      var cx = x + w * (motif === 'moon' || motif === 'stars' ? 0.72 : 0.77);
      var cy = y + h * (motif === 'moon' || motif === 'stars' ? 0.31 : 0.36);
      var rad = Math.min(w, h) * (motif === 'moon' ? 0.18 : 0.14);
      var mg = ctx.createRadialGradient(cx, cy, rad * 0.2, cx, cy, rad * 3.2);
      mg.addColorStop(0, rgba(p.highlight || '#fff3d9', 0.72)); mg.addColorStop(0.35, rgba(p.accent || '#e9b872', 0.42)); mg.addColorStop(1, rgba(p.accent || '#e9b872', 0));
      ctx.fillStyle = mg; ctx.beginPath(); ctx.arc(cx, cy, rad * 3.2, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = rgba(p.highlight || '#fff3d9', 0.9); ctx.beginPath(); ctx.arc(cx, cy, rad, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = rgba(p.glowA || '#6a4522', 0.55); ctx.beginPath(); ctx.arc(cx + rad * 0.36, cy - rad * 0.18, rad * 0.9, 0, Math.PI * 2); ctx.fill();
      // stars
      var ns = motif === 'stars' ? 46 : (motif === 'moon' ? 30 : 14);
      for (i = 0; i < ns; i++) {
        var stx = x + r() * w, sty = y + r() * h * 0.62, a = 0.25 + 0.65 * Math.abs(Math.sin(t * 0.7 + i * 1.7));
        ctx.fillStyle = rgba(motif === 'rain' ? p.highlight : p.highlight, a * 0.75);
        ctx.beginPath(); ctx.arc(stx, sty, (0.6 + r() * 1.5) * u, 0, Math.PI * 2); ctx.fill();
      }
      if (motif === 'stars') {
        ctx.strokeStyle = rgba(p.accent || '#e9b872', 0.3); ctx.lineWidth = Math.max(0.8, u * 0.9);
        var pts = []; for (i = 0; i < 7; i++) pts.push([x + w * (0.08 + r() * 0.46), y + h * (0.1 + r() * 0.42)]);
        ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]);
        for (i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
        ctx.stroke();
        for (i = 0; i < pts.length; i++) { ctx.fillStyle = rgba(p.highlight || '#fff', 0.8); ctx.beginPath(); ctx.arc(pts[i][0], pts[i][1], 1.6 * u, 0, Math.PI * 2); ctx.fill(); }
      }
      if (motif === 'monsoon') {
        // soft heavy clouds
        for (i = 0; i < 5; i++) {
          var clx = x + w * (0.1 + i * 0.2), cly = y + h * (0.16 + (i % 2) * 0.07);
          var cg = ctx.createRadialGradient(clx, cly, 0, clx, cly, w * 0.24);
          cg.addColorStop(0, rgba(p.bg || '#0b0907', 0.55)); cg.addColorStop(1, rgba(p.bg || '#0b0907', 0));
          ctx.fillStyle = cg; ctx.fillRect(clx - w * 0.24, cly - w * 0.24, w * 0.48, w * 0.48);
        }
      }
      if (motif === 'rain' || motif === 'monsoon') {
        // neon rain streaks
        var rainN = motif === 'monsoon' ? 36 : 54;
        ctx.lineCap = 'round';
        for (i = 0; i < rainN; i++) {
          var rx = x + r() * w * 1.15, r0 = r(), sp = 0.3 + r() * 0.45, len = h * (0.07 + r() * 0.09), al = 0.1 + r() * 0.28;
          var ry = y + frac(r0 + t * sp * 0.26) * (h * 1.05) - h * 0.1;
          ctx.strokeStyle = rgba(i % 5 === 0 ? p.accent : p.highlight || '#fff', al);
          ctx.lineWidth = (0.7 + r() * 0.8) * u;
          ctx.beginPath(); ctx.moveTo(rx, ry); ctx.lineTo(rx - len * 0.24, ry + len); ctx.stroke();
        }
      }
      // horizon / water ripples
      ctx.strokeStyle = rgba(p.ink || '#fff', 0.13); ctx.lineWidth = Math.max(0.8, u);
      for (i = 0; i < 4; i++) {
        var yy = y + h * (0.63 + i * 0.055);
        ctx.beginPath();
        for (var xx = 0; xx <= 40; xx++) {
          var px = x + (xx / 40) * w, py = yy + Math.sin(xx * 0.38 + t * 0.45 + i * 1.7) * (h * 0.012 + i * u);
          xx === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py);
        }
        ctx.stroke();
      }
    }

    // shared dust bokeh
    for (i = 0; i < 14; i++) {
      var bx = x + r() * w, by = y + r() * h, br = (2 + r() * 10) * u;
      var bg = ctx.createRadialGradient(bx, by, 0, bx, by, br);
      var bc = i % 3 === 0 ? (p.accent2 || '#d07a4a') : (p.accent || '#e9b872');
      bg.addColorStop(0, rgba(bc, 0.34)); bg.addColorStop(1, rgba(bc, 0));
      ctx.fillStyle = bg; ctx.fillRect(bx - br, by - br, br * 2, br * 2);
    }

    // bottom shade for typography legibility
    var bs = ctx.createLinearGradient(0, y + h * 0.42, 0, y + h);
    bs.addColorStop(0, rgba(p.bg || '#000', 0)); bs.addColorStop(1, rgba(p.bg || '#000', p.bg && luminance(p.bg) > 0.5 ? 0.72 : 0.82));
    ctx.fillStyle = bs; ctx.fillRect(x, y + h * 0.35, w, h * 0.65);

    // equaliser bars bottom right
    drawBars(ctx, x + w * 0.735, y + h * 0.755, w * 0.195, h * 0.155, o, seed);

    // brand micro-tag
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = rgba(p.highlight || '#fff', 0.74); ctx.font = '700 ' + (3.0 * u) + 'px ' + UI;
    spaced(ctx, 'SARGAM ORIGINAL', x + w * 0.062, y + h * 0.1, 1.2 * u);
    // title + artist
    var maxTitleW = w * 0.66;
    var titleStack = lang === 'en' ? UI : stackFor(lang);
    var tWeight = lang === 'en' ? 800 : nativeWeight(lang);
    var tS = fitSize(ctx, title, tWeight, w * 0.082, w * 0.042, maxTitleW, lang);
    ctx.font = fontStr(tWeight, tS, lang);
    ctx.fillStyle = p.highlight || '#fff';
    if (rtl) { ctx.textAlign = 'left'; ctx.direction = 'ltr'; }
    ctx.fillText(title, x + w * 0.06, y + h * 0.82);
    ctx.textAlign = 'left'; ctx.direction = 'ltr';
    if (o.artist) {
      ctx.font = '600 ' + (3.2 * u) + 'px ' + UI; ctx.fillStyle = rgba(p.ink || '#fff', 0.65);
      spaced(ctx, String(o.artist).toUpperCase(), x + w * 0.062, y + h * 0.915, 0.9 * u);
    }
    // hairline inner border
    ctx.strokeStyle = rgba(p.ink || '#fff', 0.16); ctx.lineWidth = Math.max(1, u);
    roundRect(ctx, x + 0.5 * u, y + 0.5 * u, w - u, h - u, radius); ctx.stroke();
    ctx.restore();
  }

  /* ---------- Backdrop ambience ---------- */
  function drawBackdrop(ctx, W, H, st, t, ax, ay) {
    var p = st.palette || {};
    var u = Math.min(W, H) / 1080;
    var energy = st.audio && st.audio.energy != null ? st.audio.energy : 0.35;
    var pulse = st.audio && st.audio.bass != null ? st.audio.bass : 0;
    var g = ctx.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, p.bg2 || '#1a130c'); g.addColorStop(0.48, p.bg || '#0b0907'); g.addColorStop(1, p.bg2 || '#1a130c');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);

    // slow drifting aurora glows
    var gx = W * (0.82 + Math.sin(t * 0.13) * 0.035), gy = H * (0.13 + Math.cos(t * 0.11) * 0.035);
    var r1 = Math.max(W, H) * 0.58;
    var rg = ctx.createRadialGradient(gx, gy, 0, gx, gy, r1);
    rg.addColorStop(0, rgba(p.glowA || '#6a4522', 0.58 + energy * 0.14 + pulse * 0.08)); rg.addColorStop(0.45, rgba(p.glowA || '#6a4522', 0.2)); rg.addColorStop(1, rgba(p.glowA || '#6a4522', 0));
    ctx.fillStyle = rg; ctx.fillRect(0, 0, W, H);
    var bx = W * (0.06 + Math.cos(t * 0.09) * 0.03), by = H * 0.96, r2 = Math.max(W, H) * 0.52;
    var bg = ctx.createRadialGradient(bx, by, 0, bx, by, r2);
    bg.addColorStop(0, rgba(p.accent2 || '#d07a4a', 0.26 + energy * 0.08)); bg.addColorStop(0.55, rgba(p.accent2 || '#d07a4a', 0.07)); bg.addColorStop(1, rgba(p.accent2 || '#d07a4a', 0));
    ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
    var cx = W * 0.46, cy = H * (0.5 + Math.sin(t * 0.08) * 0.04), r3 = Math.max(W, H) * 0.42;
    var cg = ctx.createRadialGradient(cx, cy, 0, cx, cy, r3);
    cg.addColorStop(0, rgba(p.accent || '#e9b872', 0.08 + energy * 0.06)); cg.addColorStop(1, rgba(p.accent || '#e9b872', 0));
    ctx.fillStyle = cg; ctx.fillRect(0, 0, W, H);

    // concentric sound rings around the artwork
    var rings = 5;
    for (var i = 0; i < rings; i++) {
      var rad = (185 + i * 86) * u + Math.sin(t * 0.55 + i * 0.9) * (7 + pulse * 14) * u;
      ctx.beginPath(); ctx.arc(ax, ay, rad, 0, Math.PI * 2);
      ctx.strokeStyle = rgba(i % 2 ? p.accent : p.ink || '#fff', (0.075 - i * 0.009) + pulse * 0.035);
      ctx.lineWidth = Math.max(1, 1.2 * u); ctx.stroke();
    }

    // drifting dust motes
    var rr = rng(hashStr((st.track && st.track.id) || 'sargam') + 17);
    for (var k = 0; k < 38; k++) {
      var px = frac(rr() + t * (0.002 + rr() * 0.006)) * W;
      var py = frac(rr() + Math.sin(t * 0.17 + k) * 0.018 + t * 0.0015) * H;
      var pr = (0.9 + rr() * 2.6) * u;
      var al = (0.1 + rr() * 0.26) * (0.7 + 0.5 * Math.sin(t * 0.7 + k * 1.9));
      var col = k % 4 === 0 ? (p.accent2 || '#d07a4a') : (k % 3 === 0 ? p.accent : p.highlight || '#fff');
      ctx.fillStyle = rgba(col, Math.max(0.03, al));
      ctx.beginPath(); ctx.arc(px, py, pr, 0, Math.PI * 2); ctx.fill();
    }

    // vignette
    var vg = ctx.createRadialGradient(W * 0.5, H * 0.5, Math.min(W, H) * 0.32, W * 0.5, H * 0.5, Math.max(W, H) * 0.78);
    vg.addColorStop(0, rgba(p.bg2 || '#000', 0)); vg.addColorStop(1, rgba(p.bg2 || '#000', luminance(p.bg2 || p.bg || '#000') > 0.45 ? 0.48 : 0.62));
    ctx.fillStyle = vg; ctx.fillRect(0, 0, W, H);
  }

  function drawMark(ctx, cx, cy, r, color) {
    ctx.save();
    ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineCap = 'round';
    ctx.lineWidth = r * 0.18;
    ctx.beginPath(); ctx.arc(cx, cy - r * 0.02, r * 0.2, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(cx, cy, r * 0.52, Math.PI * 1.13, Math.PI * 1.87); ctx.stroke();
    ctx.beginPath(); ctx.arc(cx, cy, r * 0.9, Math.PI * 1.17, Math.PI * 1.83); ctx.stroke();
    // flame
    ctx.beginPath(); ctx.moveTo(cx, cy - r * 1.02); ctx.quadraticCurveTo(cx + r * 0.26, cy - r * 0.72, cx + r * 0.1, cy - r * 0.52); ctx.quadraticCurveTo(cx, cy - r * 0.42, cx - r * 0.1, cy - r * 0.52); ctx.quadraticCurveTo(cx - r * 0.26, cy - r * 0.72, cx, cy - r * 1.02); ctx.fill();
    ctx.restore();
  }

  function findActiveLine(lines, t) {
    if (!lines || !lines.length) return -1;
    for (var i = 0; i < lines.length; i++) {
      var l = lines[i];
      if (t >= l.start && t < l.end) return i;
      if (t < l.start) return -1;
    }
    return -1;
  }
  function sectionAt(lines, idx) {
    if (!lines || idx < 0 || idx >= lines.length) return '';
    if (lines[idx].sectionResolved) return lines[idx].sectionResolved;
    for (var i = idx; i >= 0; i--) if (lines[i].section) return lines[i].section;
    return '';
  }

  /* ---------- FilmRenderer ---------- */
  function FilmRenderer(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.W = canvas.width || 1920; this.H = canvas.height || 1080;
    this.grain = null;
  }
  FilmRenderer.prototype.resize = function (w, h) {
    this.W = this.canvas.width = Math.round(w); this.H = this.canvas.height = Math.round(h);
    this.grain = null;
  };
  FilmRenderer.prototype._makeGrain = function () {
    var tile = document.createElement('canvas'); tile.width = tile.height = 160;
    var g = tile.getContext('2d'), img = g.createImageData(160, 160), r = rng(991);
    for (var i = 0; i < img.data.length; i += 4) { var v = Math.floor(r() * 255); img.data[i] = img.data[i + 1] = img.data[i + 2] = v; img.data[i + 3] = 16 + Math.floor(r() * 22); }
    g.putImageData(img, 0, 0);
    this.grain = this.ctx.createPattern(tile, 'repeat');
  };
  FilmRenderer.prototype._layout = function () {
    var W = this.W, H = this.H, ratio = W / H;
    if (ratio > 1.35) {
      var u = H / 1080, pad = 104 * u, artS = 306 * u, artX = W - pad - artS, artY = 118 * u;
      return { mode: 'landscape', u: u, pad: pad, artX: artX, artY: artY, artS: artS, lyrX: pad, lyrW: artX - pad - 96 * u, targetY: 590 * u, activeSize: 78 * u, sideSize: 45 * u, prevN: 2, nextN: 2, maxActiveLines: 2, subSize: 34 * u, romanSize: 27 * u, headY: 64 * u, footTitleY: H - 96 * u, progY: H - 62 * u, timeY: H - 32 * u, footX: pad, spine: false };
    }
    if (ratio < 0.78) {
      var up = W / 1080, padP = 82 * up, artSP = 288 * up, artXP = (W - artSP) / 2, artYP = 144 * up;
      return { mode: 'portrait', u: up, pad: padP, artX: artXP, artY: artYP, artS: artSP, lyrX: 86 * up, lyrW: W - 172 * up, targetY: 1215 * up, activeSize: 62 * up, sideSize: 38 * up, prevN: 1, nextN: 1, maxActiveLines: 3, subSize: 38 * up, romanSize: 30 * up, headY: 74 * up, footTitleY: H - 190 * up, progY: H - 132 * up, timeY: H - 88 * up, footX: padP };
    }
    var us = H / 1080, pads = 68 * us, artSS = 236 * us, artXS = W - pads - artSS, artYS = 120 * us;
    return { mode: 'square', u: us, pad: pads, artX: artXS, artY: artYS, artS: artSS, lyrX: 72 * us, lyrW: artXS - 72 * us - 64 * us, targetY: 600 * us, activeSize: 54 * us, sideSize: 34 * us, prevN: 1, nextN: 1, maxActiveLines: 2, subSize: 29 * us, romanSize: 23 * us, headY: 56 * us, footTitleY: H - 118 * us, progY: H - 80 * us, timeY: H - 44 * us, footX: pads };
  };
  // Fixed masthead / footer scrims: keep the HUD legible when the moving scene passes beneath it.
  FilmRenderer.prototype._drawHudScrims = function (st, L) {
    var ctx = this.ctx, p = st.palette || {}, u = L.u, W = this.W, H = this.H, bg = p.bg || '#0b0907';
    ctx.save();
    var topEnd = L.headY + 48 * u;
    var tg = ctx.createLinearGradient(0, 0, 0, topEnd);
    tg.addColorStop(0, rgba(bg, 0.82)); tg.addColorStop(0.55, rgba(bg, 0.38)); tg.addColorStop(1, rgba(bg, 0));
    ctx.fillStyle = tg; ctx.fillRect(0, 0, W, topEnd);
    var botStart = L.footTitleY - 88 * u;
    var bgr = ctx.createLinearGradient(0, botStart, 0, H);
    bgr.addColorStop(0, rgba(bg, 0)); bgr.addColorStop(0.55, rgba(bg, 0.7)); bgr.addColorStop(1, rgba(bg, 0.92));
    ctx.fillStyle = bgr; ctx.fillRect(0, botStart, W, H - botStart);
    ctx.restore();
  };
  FilmRenderer.prototype._drawHeader = function (st, L) {
    var ctx = this.ctx, p = st.palette, u = L.u;
    ctx.save();
    var my = L.headY, mx = L.footX + 20 * u;
    drawMark(ctx, mx, my + 2 * u, 17 * u, p.accent);
    ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
    ctx.fillStyle = p.highlight || '#fff'; ctx.font = '600 ' + (27 * u) + 'px ' + DISPLAY;
    spaced(ctx, 'SARGAM', mx + 31 * u, my + 3 * u, 4.2 * u);
    ctx.fillStyle = rgba(p.ink, 0.46); ctx.font = '700 ' + (13 * u) + 'px ' + UI;
    spaced(ctx, 'LYRIC FILM', (L.mode === 'portrait' ? L.footX + 230 * u : mx + 196 * u), my + 4 * u, 3.4 * u);
    ctx.textAlign = 'right';
    ctx.fillStyle = rgba(p.ink, 0.56); ctx.font = '700 ' + (13.5 * u) + 'px ' + UI;
    spaced(ctx, 'NOW PLAYING', this.W - L.footX, my + 4 * u, 3.2 * u, 'right');
    ctx.restore();
  };
  FilmRenderer.prototype._drawFooter = function (st, L, t, dur) {
    var ctx = this.ctx, p = st.palette, u = L.u, track = st.track || {};
    var prog = clamp(dur > 0 ? t / dur : 0, 0, 1);
    ctx.save();
    ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left';
    // title / artist line
    ctx.fillStyle = rgba(p.ink, 0.68); ctx.font = '600 ' + (21 * u) + 'px ' + UI;
    var line = (track.title || 'Untitled') + '  —  ' + (track.artist || 'Unknown artist');
    var maxTw = (L.mode === 'portrait' ? this.W - 2 * L.footX : L.lyrW + 360 * u);
    while (ctx.measureText(line).width > maxTw && ctx.font.indexOf('21') >= 0) { ctx.font = '600 ' + (16 * u) + 'px ' + UI; break; }
    ctx.fillText(line, L.footX, L.footTitleY);
    ctx.textAlign = 'right'; ctx.fillStyle = rgba(p.ink, 0.44); ctx.font = '700 ' + (12.5 * u) + 'px ' + UI;
    spaced(ctx, (track.keyShort || (track.langName || 'SONG')) + '  ·  ' + (track.genre || 'ORIGINAL'), this.W - L.footX, L.footTitleY - 2 * u, 2.2 * u, 'right');
    // progress line
    var x0 = L.footX, x1 = this.W - L.footX, y = L.progY, w = x1 - x0;
    ctx.lineCap = 'round';
    ctx.strokeStyle = rgba(p.ink, 0.16); ctx.lineWidth = 4 * u;
    ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.stroke();
    if (prog > 0.001) {
      ctx.strokeStyle = rgba(p.ink, 0.24); ctx.lineWidth = 4 * u;
      ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x0 + w * prog, y); ctx.stroke();
      var pg = ctx.createLinearGradient(x0, 0, x1, 0);
      pg.addColorStop(0, p.accent); pg.addColorStop(1, p.highlight || '#fff');
      ctx.strokeStyle = pg; ctx.lineWidth = 4.5 * u; ctx.shadowColor = rgba(p.accent, 0.55); ctx.shadowBlur = 14 * u;
      ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x0 + w * prog, y); ctx.stroke();
      ctx.shadowBlur = 0; ctx.shadowColor = 'transparent';
      var kx = x0 + w * prog;
      ctx.fillStyle = rgba(p.accent, 0.22); ctx.beginPath(); ctx.arc(kx, y, 14 * u, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = p.highlight || '#fff'; ctx.beginPath(); ctx.arc(kx, y, 6.5 * u, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = p.accent; ctx.lineWidth = 2.5 * u; ctx.beginPath(); ctx.arc(kx, y, 6.5 * u, 0, Math.PI * 2); ctx.stroke();
    }
    // timestamps
    ctx.fillStyle = rgba(p.ink, 0.58); ctx.font = '600 ' + (18 * u) + 'px ' + UI; ctx.textAlign = 'left';
    ctx.fillText(fmt(t), x0, L.timeY);
    ctx.textAlign = 'right'; ctx.fillText(fmt(dur), x1, L.timeY);
    ctx.restore();
  };
  FilmRenderer.prototype._drawArtwork = function (st, L, t) {
    var p = st.palette, u = L.u, art = L.artS, x = L.artX, y = L.artY, track = st.track || {};
    var ctx = this.ctx;
    ctx.save();
    ctx.shadowColor = rgba(p.bg, 0.75); ctx.shadowBlur = 46 * u; ctx.shadowOffsetY = 24 * u;
    roundRect(ctx, x, y, art, art, 26 * u); ctx.fillStyle = p.bg2; ctx.fill();
    ctx.restore();
    drawArt(ctx, x, y, art, art, {
      palette: p, motif: st.motif || track.motif || 'rain', title: track.title, titleNative: track.titleNative,
      artist: track.artist, lang: track.lang || 'en', image: st.coverImage || null, audio: st.audio,
      t: t, radius: 26 * u
    });
  };
  FilmRenderer.prototype._cardBlock = function (st, L, t, mode, alpha) {
    var ctx = this.ctx, p = st.palette, u = L.u, tr = st.track || {}, lang = tr.lang || 'en';
    var portrait = L.mode === 'portrait';
    var rtl = isRtlLang(lang);
    ctx.save();
    ctx.globalAlpha = alpha;
    var cx, cy, maxW, align;
    if (portrait) { cx = this.W / 2; cy = L.targetY - 40 * u; maxW = L.lyrW; align = 'center'; }
    else { align = rtl ? 'right' : 'left'; cx = rtl ? L.lyrX + L.lyrW : L.lyrX; cy = L.targetY - 10 * u; maxW = L.lyrW; }
    var titleText = lang === 'en' ? tr.title : (tr.titleNative || tr.title);
    var weight = lang === 'en' ? 600 : nativeWeight(lang) + 100;
    var tSize = portrait ? 94 * u : 124 * u;
    var dir = rtl ? 'rtl' : 'ltr';
    ctx.textAlign = align; ctx.textBaseline = 'alphabetic'; ctx.direction = dir;
    ctx.font = fontStr(weight, tSize, lang);
    var lines = wrapText(ctx, titleText, maxW);
    if (lines.length > 2) { tSize *= 0.78; ctx.font = fontStr(weight, tSize, lang); lines = wrapText(ctx, titleText, maxW); }
    if (lines.length > 2) { tSize *= 0.82; ctx.font = fontStr(weight, tSize, lang); lines = wrapText(ctx, titleText, maxW); }
    var titleFont = fontStr(weight, tSize, lang);
    var lh = tSize * ((lang === 'ur' || lang === 'pnb') ? 1.5 : (portrait ? 1.28 : 1.16));
    // Measure real glyph bounds (ascent/descent) so the kicker and credits never collide with
    // tall scripts — Devanagari/Gurmukhi headlines, Tamil marks or Nastaliq ascenders.
    function bounds(font, size, text) {
      ctx.font = font; ctx.direction = dir;
      var m = ctx.measureText(text);
      var asc = m.actualBoundingBoxAscent, desc = m.actualBoundingBoxDescent;
      ctx.direction = 'ltr';
      return {
        asc: (typeof asc === 'number' && isFinite(asc)) ? asc : size * 0.78,
        desc: (typeof desc === 'number' && isFinite(desc)) ? desc : size * 0.24
      };
    }
    var titleAsc = 0, titleDesc = 0, tb = [];
    for (var i = 0; i < lines.length; i++) {
      var b = bounds(titleFont, tSize, lines[i]); tb.push(b);
      if (b.asc > titleAsc) titleAsc = b.asc;
    }
    titleDesc = tb[tb.length - 1].desc;
    var kicker = mode === 'outro' ? 'UNTIL THE LAST NOTE' : 'A SARGAM LYRIC FILM';
    var kickerFont = '700 ' + (16 * u) + 'px ' + UI;
    var kb = bounds(kickerFont, 16 * u, kicker);
    var sub1Font = '500 ' + (38 * u) + 'px ' + UI;
    var sub1Text = tr.artist || '';
    var s2Size = (mode === 'outro' ? 30 : 28) * u;
    var sub2Font = 'italic 400 ' + s2Size + 'px ' + DISPLAY;
    var sub2Text = mode === 'outro' ? 'Thank you for listening' : ((tr.genre || 'Original') + (tr.year ? '  ·  ' + tr.year : '') + (tr.moodLine ? '  ·  ' + tr.moodLine : ''));
    var s1b = bounds(sub1Font, 38 * u, sub1Text);
    var s2b = bounds(sub2Font, s2Size, sub2Text);
    var kickerGapPx = 30 * u;
    var gapTitleSub = (portrait ? 40 : 36) * u;
    var gapSubSub = (portrait ? 52 : 48) * u;
    var blockH = kb.asc + kb.desc + kickerGapPx + titleAsc + (lines.length - 1) * lh + titleDesc + gapTitleSub + s1b.asc + s1b.desc + gapSubSub + s2b.asc + s2b.desc;
    var yTop = cy - blockH / 2;
    var kBase = yTop + kb.asc;
    var tBase = kBase + kb.desc + kickerGapPx + titleAsc;
    var s1 = tBase + (lines.length - 1) * lh + titleDesc + gapTitleSub + s1b.asc;
    var s2 = s1 + s1b.desc + gapSubSub + s2b.asc;
    // kicker
    ctx.fillStyle = p.accent; ctx.font = kickerFont; ctx.direction = 'ltr';
    spaced(ctx, kicker, cx, kBase, 4.2 * u, align);
    // title lines
    for (var j = 0; j < lines.length; j++) {
      ctx.font = titleFont;
      ctx.fillStyle = p.highlight || '#fff';
      ctx.shadowColor = rgba(p.accent, 0.24); ctx.shadowBlur = 36 * u;
      ctx.textAlign = align; ctx.direction = dir;
      ctx.fillText(lines[j], cx, tBase + j * lh);
    }
    ctx.shadowBlur = 0; ctx.shadowColor = 'transparent';
    // artist + descriptor
    ctx.textAlign = align; ctx.direction = 'ltr';
    ctx.fillStyle = rgba(p.ink, mode === 'outro' ? 0.78 : 0.86); ctx.font = sub1Font;
    ctx.fillText(sub1Text, cx, s1);
    ctx.fillStyle = rgba(p.ink, 0.5); ctx.font = sub2Font;
    ctx.fillText(sub2Text, cx, s2);
    ctx.restore();
  };

  FilmRenderer.prototype.renderFrame = function (t, st) {
    var ctx = this.ctx, W = this.W, H = this.H, p = st.palette || {}, L = this._layout();
    var lines = st.lines || [], dur = st.duration || (st.analysis && st.analysis.duration) || 1, track = st.track || {};
    var lang = track.lang || 'en', rtl = isRtlLang(lang), u = L.u;
    if (!this.grain) this._makeGrain();

    // Per-song camera choreography — cached per track, exact film length, output size and analysis.
    var planKey = cameraPlanKey(track, dur, W, H);
    if (!this._camPlan || this._camPlan.key !== planKey) {
      this._camPlan = { key: planKey, plan: buildCameraPlan(track, dur) };
    }
    var cam = cameraAt(this._camPlan.plan, t);
    // Bass-reactive breathing on top of the keyframed move (live + export audio feed this).
    var af = st.audio || {};
    if (af.bass) cam.zoom *= 1 + clamp(af.bass, 0, 1) * CAMERA_BASS_BOOST;
    // Scene layer gets the full move with a coupled cover-zoom floor; the
    // typography layer follows the same move, damped, inside the title-safe band.
    var layers = cameraLayers(cam, W, H);

    // Opaque base fill first so a cropped edge can never show through.
    ctx.fillStyle = p.bg2 || '#1a130c'; ctx.fillRect(0, 0, W, H);

    // 1 · Scene layer (backdrop + cover art): full keyframed pan + roll + zoom.
    ctx.save();
    applyCamera(ctx, layers.scene, W, H);
    var ax = L.artX + L.artS / 2, ay = L.artY + L.artS / 2;
    drawBackdrop(ctx, W, H, st, t, ax, ay);
    this._drawArtwork(st, L, t);
    ctx.restore();

    // 2 · Fixed HUD scrims before the moving typography and masthead.
    this._drawHudScrims(st, L);

    // 3 · Typography layer (title cards + lyrics): same camera, damped parallax,
    //     clipped to the title-safe band between the masthead and footer.
    var firstStart = lines.length ? lines[0].start : 0;
    var lastEnd = lines.length ? lines[lines.length - 1].end : dur;
    var introVisible = lines.length && firstStart > 0.9 && t < firstStart - 0.04;
    var outroVisible = lines.length && t >= lastEnd - 0.025;
    var active = findActiveLine(lines, t);
    var typeTop = L.headY + 34 * u, typeBottom = L.footTitleY - 30 * u;
    ctx.save();
    ctx.beginPath(); ctx.rect(0, typeTop, W, Math.max(1, typeBottom - typeTop)); ctx.clip();
    applyCamera(ctx, layers.type, W, H);
    if (introVisible) {
      var ai = easeOut(clamp(t / 0.85, 0, 1)) * clamp((firstStart - 0.08 - t) / 0.85, 0, 1);
      this._cardBlock(st, L, t, 'intro', clamp(ai, 0, 1));
    } else if (outroVisible) {
      var ao = clamp((t - lastEnd + 0.05) / 0.75, 0, 1);
      this._cardBlock(st, L, t, 'outro', easeOut(ao));
    } else {
      this._drawLyrics(st, L, t, active, lines, lang, rtl);
    }
    ctx.restore();

    // 4 · Fixed editorial frame: masthead + footer stay put over the moving scene.
    this._drawHeader(st, L);
    this._drawFooter(st, L, t, dur);

    // 5 · film grain (screen space)
    if (this.grain) {
      ctx.save(); ctx.globalAlpha = 0.5; ctx.fillStyle = this.grain; ctx.fillRect(0, 0, W, H); ctx.restore();
    }
  };

  FilmRenderer.prototype._drawLyrics = function (st, L, t, active, lines, lang, rtl) {
    var ctx = this.ctx, p = st.palette || {}, u = L.u, tr = st.track || {};
    var WTL = global.SargamWords || null;
    if (!lines.length) {
      ctx.save();
      ctx.fillStyle = rgba(p.ink, 0.6); ctx.font = 'italic 400 ' + (44 * u) + 'px ' + DISPLAY; ctx.textAlign = 'left';
      ctx.fillText('Add lyrics to turn this song into a film.', L.lyrX, L.targetY);
      ctx.restore(); return;
    }
    var showT = st.showTranslation !== false, showR = st.showRoman !== false;
    var maxW = L.lyrW;
    function lineBlock(i, role) {
      var ln = lines[i], code = ln.lang || lang, rtlL = isRtlLang(code) || rtl;
      var isActive = role === 'active';
      var size = isActive ? L.activeSize : L.sideSize;
      var weight = code === 'en' ? (isActive ? 800 : 700) : (isActive ? nativeWeight(code) + 100 : nativeWeight(code));
      var lhF = (code === 'ur' || code === 'pnb') ? 1.62 : (code === 'en' ? 1.14 : 1.28);
      var fontAt = function (sz) { return fontStr(weight, sz, code); };
      var text = ln.text || '';
      var blkOpts = { font: fontAt, size: size, minSize: isActive ? size * 0.64 : size * 0.78, step: 2, maxW: isActive ? maxW : maxW * 0.9, maxLines: isActive ? L.maxActiveLines : 2, lineHeight: lhF };
      var blk = layoutBlock(ctx, text, blkOpts);
      var out = { i: i, ln: ln, code: code, rtl: rtlL, active: isActive, blk: blk, wblk: null, kickerH: 0, roman: null, trans: null, lhF: lhF, weight: weight };
      if (isActive && WTL && WTL.wordsMatchLine && ln.words && ln.words.length && WTL.wordsMatchLine(ln.words, text)) {
        // Word-timed active line: render word-by-word (same box metrics feed roman/translation/neighbours).
        var wblk = layoutWordBlock(ctx, ln.words, blkOpts);
        if (wblk && wblk.rows.length) {
          out.wblk = wblk;
          out.blk = { size: wblk.size, lines: [], lh: wblk.lh, height: wblk.height, width: wblk.width };
        }
      }
      if (isActive) {
        out.kickerH = 38 * u;
        var nt = norm(text);
        if (showR && ln.roman && norm(ln.roman) !== nt) {
          out.roman = layoutBlock(ctx, ln.roman, { font: function (s) { return '600 ' + s + 'px ' + UI; }, size: L.romanSize, minSize: L.romanSize * 0.72, step: 1.5, maxW: maxW, maxLines: 2, lineHeight: 1.3 });
        }
        if (showT && ln.translation && norm(ln.translation) !== nt) {
          out.trans = layoutBlock(ctx, ln.translation, { font: function (s) { return 'italic 400 ' + s + 'px ' + DISPLAY; }, size: L.subSize, minSize: L.subSize * 0.72, step: 1.5, maxW: maxW, maxLines: 2, lineHeight: 1.32 });
        }
      }
      out.height = blk.height + out.kickerH + (out.roman ? out.roman.height + 10 * u : 0) + (out.trans ? out.trans.height + 14 * u : 0);
      return out;
    }
    function drawTextLines(linesArr, x, y, lh, font, color, align, dir, maxW) {
      ctx.font = font; ctx.fillStyle = color; ctx.textAlign = align; ctx.direction = dir || 'ltr';
      var xx = align === 'right' ? x + maxW : x;
      for (var k = 0; k < linesArr.length; k++) ctx.fillText(linesArr[k], xx, y + k * lh);
      ctx.direction = 'ltr';
    }

    ctx.save();
    if (active >= 0) {
      var A = lineBlock(active, 'active');
      var trans = easeOut(clamp((t - A.ln.start) / 0.4, 0, 1));
      var slide = (1 - trans) * 16 * u;
      var startY = L.targetY - A.height / 2 + slide;
      var align = A.rtl ? 'right' : 'left';
      var ax = L.lyrX;
      // section kicker
      var sec = sectionAt(lines, active);
      var y = startY + trans * 0;
      ctx.fillStyle = rgba(p.accent, 0.95 * trans + 0.05);
      ctx.font = '700 ' + (15 * u) + 'px ' + UI; ctx.textBaseline = 'alphabetic';
      var kick = (sec ? sec.toUpperCase() + '   ·   ' : '') + ('0' + (active + 1)).slice(-2) + ' / ' + ('0' + lines.length).slice(-2);
      var kx = A.rtl ? L.lyrX + maxW : L.lyrX;
      spaced(ctx, kick, kx, y + 18 * u, 3.2 * u, A.rtl ? 'right' : 'left');
      var origY = y + A.kickerH + A.blk.lh * 0.82;
      var font = fontStr(A.weight, A.blk.size, A.code);
      ctx.globalAlpha = trans;
      if (A.wblk && WTL) {
        // Word-by-word karaoke: words already sung glow in the highlight colour, the word being
        // sung runs the shimmer sweep, upcoming words stay dimmed. RTL rows lay out right-to-left.
        var wWords = A.ln.words, wb = A.wblk;
        var curWi = WTL.activeWordIndex ? WTL.activeWordIndex(wWords, t) : -1;
        var spokenWi = WTL.lastSpokenIndex ? WTL.lastSpokenIndex(wWords, t) : curWi;
        ctx.font = font; ctx.textBaseline = 'alphabetic';
        ctx.direction = A.rtl ? 'rtl' : 'ltr';
        ctx.textAlign = A.rtl ? 'right' : 'left';
        for (var wr = 0; wr < wb.rows.length; wr++) {
          var wRow = wb.rows[wr], wRowY = origY + wr * wb.lh;
          var wRowX = A.rtl ? (ax + maxW - wRow.width) : ax;
          for (var wk = 0; wk < wRow.items.length; wk++) {
            var wIt = wRow.items[wk], wi = wIt.wi;
            var wX = wRowX + wIt.dx;
            var wFillX = A.rtl ? wX + wIt.w : wX;
            if (wi === curWi) {
              drawShimmerWord(ctx, wIt.text, wX, wRowY, wIt.w, t, p, u, A.rtl, wFillX, A.rtl ? 'right' : 'left', wb.size);
            } else if (wi <= spokenWi) {
              ctx.fillStyle = p.highlight || '#fff3d9';
              ctx.shadowColor = rgba(p.accent || '#e9b872', 0.3); ctx.shadowBlur = 12 * u;
              ctx.fillText(wIt.text, wFillX, wRowY);
              ctx.shadowBlur = 0;
            } else {
              ctx.fillStyle = rgba(p.ink || '#ffffff', 0.4);
              ctx.fillText(wIt.text, wFillX, wRowY);
            }
          }
        }
        ctx.direction = 'ltr';
      } else {
        // base unsung text
        drawTextLines(A.blk.lines, ax, origY, A.blk.lh, font, rgba(p.ink, 0.4), align, A.rtl ? 'rtl' : 'ltr', maxW);
        // karaoke wipe (fallback for lines without word timings)
        var pgr = clamp((t - A.ln.start) / Math.max(0.05, A.ln.end - A.ln.start), 0, 1);
        if (pgr > 0.001) {
          ctx.save();
          ctx.beginPath();
          var bw = Math.min(maxW, A.blk.width + 14 * u), bx = A.rtl ? (ax + maxW - bw) : ax;
          if (A.rtl) ctx.rect(bx + bw * (1 - pgr), startY, bw * pgr + 8 * u, A.kickerH + A.blk.height + 12 * u);
          else ctx.rect(bx, startY, bw * pgr, A.kickerH + A.blk.height + 12 * u);
          ctx.clip();
          var grad;
          if (A.rtl) grad = ctx.createLinearGradient(ax + maxW, 0, ax + maxW - bw, 0); else grad = ctx.createLinearGradient(ax, 0, ax + bw, 0);
          grad.addColorStop(0, p.highlight || '#fff'); grad.addColorStop(1, p.accent || '#e9b872');
          ctx.shadowColor = rgba(p.accent, 0.42); ctx.shadowBlur = 30 * u;
          drawTextLines(A.blk.lines, ax, origY, A.blk.lh, font, grad, align, A.rtl ? 'rtl' : 'ltr', maxW);
          ctx.restore();
        }
      }
      ctx.globalAlpha = 1;
      var cy = y + A.kickerH + A.blk.height + 6 * u;
      if (A.roman) {
        cy += 10 * u;
        drawTextLines(A.roman.lines, ax, cy + A.roman.lh * 0.72, A.roman.lh, '600 ' + A.roman.size + 'px ' + UI, rgba(p.accent, 0.95 * trans), align, 'ltr', maxW);
        cy += A.roman.height - A.roman.lh * 0.28;
      }
      if (A.trans) {
        cy += (A.roman ? 8 * u : 10 * u);
        drawTextLines(A.trans.lines, ax, cy + A.trans.lh * 0.78, A.trans.lh, 'italic 400 ' + A.trans.size + 'px ' + DISPLAY, rgba(p.ink, 0.82 * trans), align, 'ltr', maxW);
      }
      // previous neighbours
      var gap = 30 * u, py = startY - gap;
      for (var n = 1; n <= L.prevN; n++) {
        var idx = active - n; if (idx < 0) break;
        var B = lineBlock(idx, 'side');
        py -= B.height;
        this._drawSide(B, L, ax, maxW, py, (n === 1 ? 0.36 : 0.2), p);
        py -= gap;
      }
      // next neighbours
      var ny = startY + A.height + gap;
      for (var m = 1; m <= L.nextN; m++) {
        var j = active + m; if (j >= lines.length) break;
        var C = lineBlock(j, 'side');
        this._drawSide(C, L, ax, maxW, ny, (m === 1 ? 0.5 : 0.25), p);
        ny += C.height + gap;
      }
    } else {
      // gap between lines or before first line — show surrounding lines gently
      var nextIdx = lines.findIndex(function (l) { return l.start > t; });
      if (nextIdx < 0) nextIdx = lines.length - 1;
      var items = [];
      for (var q = Math.max(0, nextIdx - L.prevN); q <= Math.min(lines.length - 1, nextIdx + L.nextN); q++) items.push(lineBlock(q, 'side'));
      var total = items.reduce(function (s, it) { return s + it.height + 24 * u; }, 0);
      var yy = L.targetY - total / 2;
      for (var z = 0; z < items.length; z++) {
        this._drawSide(items[z], L, L.lyrX, maxW, yy, z === L.prevN ? 0.55 : 0.28, p);
        yy += items[z].height + 24 * u;
      }
    }
    ctx.restore();
  };

  FilmRenderer.prototype._drawSide = function (B, L, ax, maxW, y, alpha, p) {
    var ctx = this.ctx;
    var font = fontStr(B.weight, B.blk.size, B.code);
    ctx.save(); ctx.globalAlpha = alpha;
    var align = B.rtl ? 'right' : 'left';
    ctx.font = font; ctx.fillStyle = p.ink || '#fff'; ctx.textAlign = align; ctx.textBaseline = 'alphabetic';
    ctx.direction = B.rtl ? 'rtl' : 'ltr';
    var xx = align === 'right' ? ax + maxW : ax;
    for (var i = 0; i < B.blk.lines.length; i++) ctx.fillText(B.blk.lines[i], xx, y + B.blk.lh * 0.82 + i * B.blk.lh);
    ctx.restore();
  };

  global.SargamFilm = {
    FilmRenderer: FilmRenderer,
    drawArt: drawArt,
    drawMark: drawMark,
    stackFor: stackFor,
    fontStr: fontStr,
    rgba: rgba,
    hexToRgb: hexToRgb,
    luminance: luminance,
    formatTime: fmt,
    findActiveLine: findActiveLine,
    sectionAt: sectionAt,
    isRtl: isRtlLang,
    CAMERA_STYLES: CAMERA_STYLES,
    CAMERA_TYPE_ZOOM_DAMP: CAMERA_TYPE_ZOOM_DAMP,
    CAMERA_TYPE_PAN_DAMP: CAMERA_TYPE_PAN_DAMP,
    CAMERA_TYPE_ROLL_DAMP: CAMERA_TYPE_ROLL_DAMP,
    CAMERA_BASS_BOOST: CAMERA_BASS_BOOST,
    buildCameraPlan: buildCameraPlan,
    cameraAt: cameraAt,
    cameraCoverZoom: cameraCoverZoom,
    cameraLayers: cameraLayers,
    cameraPlanKey: cameraPlanKey,
    wrapText: wrapText,
    layoutWordBlock: layoutWordBlock
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = global.SargamFilm;
})(typeof window !== 'undefined' ? window : globalThis);
