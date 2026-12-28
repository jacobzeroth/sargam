/*!
 * Sargam Procedural Demo Synthesizer (offline, dependency-free, deterministic)
 * ---------------------------------------------------------------------------
 * Renders original instrumental backing tracks for the five Sargam demo songs
 * directly as 32-bit float stereo PCM in pure JavaScript. No samples, no DOM,
 * no AudioContext and no randomness outside a seeded PRNG.
 *
 * Public API (exposed as global.SargamSynth and module.exports):
 *   renderPCM(track, { sampleRate = 44100 }) -> { left, right, sampleRate, duration }
 *   wavBytes(leftOrPcm, right?, sampleRate?) -> Uint8Array (44-byte RIFF + 16-bit stereo PCM)
 *   encodeWav(leftOrPcm, right?, sampleRate?) -> Blob (falls back to Uint8Array if no Blob)
 *   getDuration(track) -> seconds (totalBeats * 60 / bpm)
 *   midiToFreq(midi) -> Hz
 *
 * Usage:
 *   const pcm = SargamSynth.renderPCM(track);
 *   const bytes = SargamSynth.wavBytes(pcm.left, pcm.right, pcm.sampleRate);
 *   const url = URL.createObjectURL(new Blob([bytes], { type: 'audio/wav' }));
 *   // or: const blob = SargamSynth.encodeWav(pcm);
 */
(function (global) {
  'use strict';

  // =========================================================================
  // 1. Tiny math / seeded RNG / band-limited wavetables
  // =========================================================================
  const TS = 2048, TM = TS - 1, TWO_PI = Math.PI * 2;
  const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
  const m2f = (m) => 440 * Math.pow(2, (m - 69) / 12);

  function hashSeed(str) {
    let h = 2166136261 >>> 0;
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // Additive wavetables (all periodic, 1 full cycle + guard sample). Using
  // tables instead of live harmonic stacks keeps dense arrangements cheap.
  function makeTable(amps) {
    const t = new Float32Array(TS + 1);
    let pk = 1e-9;
    for (let i = 0; i < TS; i++) {
      let s = 0;
      for (let h = 0; h < amps.length; h++) if (amps[h]) s += amps[h] * Math.sin((TWO_PI * i * (h + 1)) / TS);
      t[i] = s; const a = s < 0 ? -s : s; if (a > pk) pk = a;
    }
    const k = 1 / pk;
    for (let i = 0; i < TS; i++) t[i] *= k;
    t[TS] = t[0];
    return t;
  }
  const TAB = {
    SIN: makeTable([1]),
    TRI: makeTable([1, 0, -1 / 9, 0, 1 / 25, 0, -1 / 49, 0, 1 / 81]),
    PAD: makeTable([1, 0.34, 0.2, 0.11, 0.08, 0.045, 0.03, 0.018]),
    GLASS: makeTable([1, 0.18, 0.42, 0.08, 0.22, 0.04, 0.11, 0.02, 0.05]),
    SAW: makeTable([1, 0.5, 0.34, 0.25, 0.2, 0.16, 0.13, 0.11, 0.09, 0.075, 0.06]),
    REED: makeTable([1, 0.62, 0.44, 0.28, 0.2, 0.14, 0.1, 0.065, 0.045, 0.03]),
    FLUTE: makeTable([1, 0.17, 0.07, 0.03, 0.012, 0.005]),
    BASS: makeTable([1, 0.46, 0.26, 0.14, 0.085, 0.045, 0.025]),
  };
  // Linear-interpolated wavetable read; p must be in [0,1).
  function wt(t, p) {
    const x = p * TS, i = x | 0; return t[i] + (x - i) * (t[i + 1] - t[i]);
  }

  // Noise banks rebuilt only when sampleRate changes. All seeded -> deterministic.
  const NM = (1 << 17), NMASK = NM - 1;
  let NOISE = null, NOISE_SR = 0;
  function buildNoise(sr) {
    if (NOISE && NOISE_SR === sr) return NOISE;
    const rnd = mulberry32(0x51A7C0DE);
    const w = new Float32Array(NM), hi = new Float32Array(NM), mid = new Float32Array(NM), lo = new Float32Array(NM);
    const aHi = 1 - Math.exp(-TWO_PI * 4200 / sr), aLo = 1 - Math.exp(-TWO_PI * 380 / sr);
    const a1 = 1 - Math.exp(-TWO_PI * 2200 / sr), a2 = 1 - Math.exp(-TWO_PI * 700 / sr);
    let lpHi = 0, lpLo = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < NM; i++) {
      const n = rnd() * 2 - 1; w[i] = n;
      lpHi += (n - lpHi) * aHi; hi[i] = n - lpHi;
      lpLo += (n - lpLo) * aLo; lo[i] = lpLo * 2.4;
      b1 += (n - b1) * a1; b2 += (b1 - b2) * a2; mid[i] = (b1 - b2) * 2.2;
    }
    NOISE = { w, hi, mid, lo, sr }; NOISE_SR = sr; return NOISE;
  }

  // =========================================================================
  // 2. Mix buses (dry + reverb send + tempo delay send) and note renderers
  // =========================================================================
  // M = { L, R (dry), RL, RR (reverb send), DL, DR (ping-pong delay send) }
  function writeOut(M, j, l, r, rev, dly) {
    M.L[j] += l; M.R[j] += r;
    if (rev) { M.RL[j] += l * rev; M.RR[j] += r * rev; }
    if (dly) { M.DL[j] += l * dly; M.DR[j] += r * dly; }
  }

  // --- Warm pad: two detuned wavetable voices per note spread hard L/R -------
  // Shared wavetable read is inlined in this hot loop for render speed.
  function padChord(M, sr, N, notes, t0, durSec, gain, o) {
    o = o || {};
    const tab = TAB[o.tab || 'PAD'];
    const attS = Math.max(8, (o.att || 0.25) * sr), relS = Math.max(16, (o.rel || 0.7) * sr);
    const durS = Math.max(1, Math.round(durSec * sr)), len = Math.min(N - t0, durS + relS);
    if (len <= 0) return;
    const det = o.det == null ? 0.0028 : o.det, rev = o.rev || 0, dly = o.dly || 0;
    const relC = Math.exp(-7.2 / relS), invAtt = 1 / attS;
    const beatS = o.pump ? Math.max(1, o.beatSec * sr) : 4e9, pump = o.pump || 0;
    const pDec = Math.exp(-5.2 / beatS);
    const L = M.L, R = M.R, RL = M.RL, RR = M.RR, DL = M.DL, DR = M.DR;
    const top = !!o.top, nn = notes.length;
    for (let ni = 0; ni < nn; ni++) {
      const f = m2f(notes[ni]);
      let pl = (ni * 0.137 + 0.11) % 1, pr = (ni * 0.291 + 0.57) % 1;
      const il = (f * (1 - det)) / sr, ir = (f * (1 + det * 1.18)) / sr;
      let env = 0, pe = 1, pc = beatS;
      const g = gain * (top ? 0.72 + 0.28 * (ni / Math.max(1, nn - 1)) : 1);
      for (let i = 0; i < len; i++) {
        if (i < attS) { env = i * invAtt; env = env * env * (3 - 2 * env); }
        else if (i >= durS) env *= relC;
        else env = 1;
        let duck = 1;
        if (pump) { if (--pc <= 0) { pc += beatS; pe = 1; } else pe *= pDec; duck = 1 - pump * pe; }
        pl += il; if (pl >= 1) pl -= 1; pr += ir; if (pr >= 1) pr -= 1;
        const xl = pl * TS, xr = pr * TS, fl = xl | 0, fr = xr | 0;
        const al = tab[fl] + (xl - fl) * (tab[fl + 1] - tab[fl]);
        const ar = tab[fr] + (xr - fr) * (tab[fr + 1] - tab[fr]);
        const a = env * g * duck, l = al * a, r = ar * a, j = t0 + i;
        L[j] += l; R[j] += r;
        if (rev) { RL[j] += l * rev; RR[j] += r * rev; }
        if (dly) { DL[j] += l * dly; DR[j] += r * dly; }
      }
    }
  }

  // --- Synth bass: sine sub + soft saw-ish harmonics, light saturation ------
  function bassNote(M, sr, N, midi, t0, durSec, gain, o) {
    o = o || {};
    const f = m2f(midi), inc = f / sr, inc2 = f * 1.004 / sr;
    const attS = Math.max(8, 0.006 * sr), relS = Math.max(16, 0.045 * sr);
    const durS = Math.max(1, Math.round(durSec * sr)), len = Math.min(N - t0, durS + relS);
    if (len <= 0) return;
    const relC = Math.exp(-6.9 / relS), rev = o.rev || 0, sub = o.sub == null ? 1 : o.sub;
    const tb = TAB.BASS, ts = TAB.SIN, L = M.L, R = M.R, RL = M.RL, RR = M.RR;
    let p1 = 0.03, p2 = 0.51, env = 0;
    for (let i = 0; i < len; i++) {
      if (i < attS) env = i / attS; else if (i >= durS) env *= relC;
      p1 += inc; if (p1 >= 1) p1 -= 1; p2 += inc2; if (p2 >= 1) p2 -= 1;
      const x1 = p1 * TS, i1 = x1 | 0, x2 = p2 * TS, i2 = x2 | 0;
      const s1 = ts[i1] + (x1 - i1) * (ts[i1 + 1] - ts[i1]);
      const s2 = tb[i2] + (x2 - i2) * (tb[i2 + 1] - tb[i2]);
      let s = (s1 * 0.72 * sub + s2 * 0.46) * env * gain;
      s = s / (1 + 0.32 * (s < 0 ? -s : s));
      const j = t0 + i;
      L[j] += s; R[j] += s;
      if (rev) { RL[j] += s * rev; RR[j] += s * rev; }
    }
  }

  // --- FM pluck: bell / santoor / tumbi / marimba-ish voice -----------------
  // o: { ratio=2, idx=0.38, decay=0.16, att=0.003, pan=0, rev, dly, bright, saw=0, idxSus=0.05 }
  function fmPluck(M, sr, N, midi, t0, ringSec, gain, o) {
    o = o || {};
    const f = m2f(midi), inc = f / sr, incM = inc * (o.ratio || 2);
    const dec = o.decay || 0.16, decC = Math.exp(-1 / (dec * sr));
    const idxC = Math.exp(-1 / ((o.idxDecay || dec * 0.45) * sr));
    const idx0 = o.idx == null ? 0.36 : o.idx, idxS = o.idxSus == null ? 0.03 : o.idxSus;
    const attS = Math.max(4, (o.att || 0.002) * sr), len = Math.min(N - t0, Math.round(ringSec * sr));
    if (len <= 0) return;
    const pan = o.pan || 0, ang = (pan + 1) * Math.PI * 0.25, gl = gain * Math.cos(ang), gr = gain * Math.sin(ang);
    const rev = o.rev || 0, dly = o.dly || 0, saw = o.saw || 0;
    const L = M.L, R = M.R, RL = M.RL, RR = M.RR, DL = M.DL, DR = M.DR;
    const sinT = TAB.SIN, sawT = TAB.SAW, k0 = idx0 - idxS;
    const fade = Math.min(len, Math.max(8, Math.round(0.008 * sr))), fadeAt = len - fade;
    let pc = 0.07, pm = 0.31, amp = 1, ie = 1;
    for (let i = 0; i < len; i++) {
      pc += inc; if (pc >= 1) pc -= 1; pm += incM; if (pm >= 1) pm -= 1;
      const xm = pm * TS, im = xm | 0;
      const mod = (sinT[im] + (xm - im) * (sinT[im + 1] - sinT[im])) * (idxS + k0 * ie);
      let cp = pc + mod; if (cp >= 1) cp -= 1; else if (cp < 0) cp += 1;
      const xc = cp * TS, ic = xc | 0;
      const car = sinT[ic] + (xc - ic) * (sinT[ic + 1] - sinT[ic]);
      let s;
      if (saw) { const xs = pc * TS, is = xs | 0; s = car * (1 - saw) + saw * (sawT[is] + (xs - is) * (sawT[is + 1] - sawT[is])); }
      else s = car;
      let a = i < attS ? i / attS : amp;
      if (i >= fadeAt) a *= (len - 1 - i) / fade;
      const l = s * a * gl, r = s * a * gr, j = t0 + i;
      L[j] += l; R[j] += r;
      if (rev) { RL[j] += l * rev; RR[j] += r * rev; }
      if (dly) { DL[j] += l * dly; DR[j] += r * dly; }
      if (i >= attS) { amp *= decC; ie *= idxC; }
    }
  }

  // --- Karplus-Strong plucked string (guitar / veena body) ------------------
  const KS = new Float32Array(4096);
  function ksNote(M, sr, N, midi, t0, ringSec, gain, o) {
    o = o || {};
    const f = m2f(midi), D = Math.max(2, Math.min(4000, Math.round(sr / f)));
    const len = Math.min(N - t0, Math.round(ringSec * sr));
    if (len <= 0) return;
    const nz = NOISE.w, off = (t0 * 7 + midi * 131) % NM;
    // Lowpassed noise excitation burst, brightness controls damping of excitation
    const bright = o.bright == null ? 0.55 : o.bright;
    let ex = 0;
    for (let i = 0; i < D; i++) {
      const n = nz[(off + i * 3) & NMASK];
      ex += (n - ex) * bright; KS[i] = ex * (i < 3 ? i / 3 : 1);
    }
    const t60 = o.t60 || 0.48, fb = Math.min(0.9994, Math.pow(0.001, 1 / (f * t60)));
    const pan = o.pan || 0, ang = (pan + 1) * Math.PI * 0.25, gl = gain * Math.cos(ang), gr = gain * Math.sin(ang);
    const rev = o.rev || 0, dly = o.dly || 0, damp = o.damp == null ? 0.5 : o.damp;
    const fade = Math.min(len, Math.round(0.012 * sr));
    let pos = 0, prev = 0;
    for (let i = 0; i < len; i++) {
      const cur = KS[pos];
      const s = cur;
      KS[pos] = fb * (cur * (1 - damp) + prev * damp);
      prev = cur; if (++pos >= D) pos = 0;
      let a = i < 4 ? i / 4 : 1;
      if (i >= len - fade) a *= (len - 1 - i) / fade;
      const l = s * a * gl, r = s * a * gr, j = t0 + i;
      M.L[j] += l; M.R[j] += r;
      if (rev) { M.RL[j] += l * rev; M.RR[j] += r * rev; }
      if (dly) { M.DL[j] += l * dly; M.DR[j] += r * dly; }
    }
  }

  // --- Lead voice: breathy flute / veena / sarangi-ish wavetable blend ------
  // Supports portamento (meend) from a previous pitch, delayed vibrato, breath noise.
  function leadWind(M, sr, N, midi, t0, durSec, gain, o) {
    o = o || {};
    const f = m2f(midi), fromF = o.fromMidi ? m2f(o.fromMidi) : f;
    const attS = Math.max(16, (o.att || 0.035) * sr), relS = Math.max(16, (o.rel || 0.16) * sr);
    const durS = Math.max(1, Math.round(durSec * sr)), len = Math.min(N - t0, durS + relS);
    if (len <= 0) return;
    const relC = Math.exp(-6.9 / relS), vibD = o.vibDepth == null ? 0.01 : o.vibDepth, vibR = (o.vibRate || 5.3) / sr;
    const vibDelay = (o.vibDelay == null ? 0.14 : o.vibDelay) * sr, vibRamp = 1 / Math.max(1, 0.22 * sr);
    const breath = o.breath || 0, reed = o.reed || 0, rev = o.rev || 0, dly = o.dly || 0;
    const pan = o.pan || 0, ang = (pan + 1) * Math.PI * 0.25, gl = gain * Math.cos(ang) * 1.4142, gr = gain * Math.sin(ang) * 1.4142;
    const nz = NOISE.mid, off = (t0 * 13 + midi * 977) & NMASK, mask = NMASK;
    const tf = TAB.FLUTE, tr = TAB.REED, ts = TAB.SIN;
    const L = M.L, R = M.R, RL = M.RL, RR = M.RR, DL = M.DL, DR = M.DR;
    const air = o.air || 0.035, bDecC = Math.exp(-1 / (0.055 * sr)), slideRaw = o.slide || 0.055;
    const slideC = Math.exp(-1 / Math.max(1, slideRaw * sr));
    let ph = 0.13, vl = 0, ve = 0, se = 1, env = 0, bDec = 1;
    for (let i = 0; i < len; i++) {
      if (i < attS) { env = i / attS; env = env * env * (3 - 2 * env); }
      else if (i >= durS) env *= relC;
      else env = 1;
      if (i > vibDelay) { ve += vibRamp; if (ve > 1) ve = 1; }
      vl += vibR; if (vl >= 1) vl -= 1;
      se *= slideC; bDec *= bDecC;
      const xv = vl * TS, iv = xv | 0;
      const vib = ts[iv] + (xv - iv) * (ts[iv + 1] - ts[iv]);
      let fm = (f + (fromF - f) * se) * (1 + vibD * ve * vib);
      ph += fm / sr; if (ph >= 1) ph -= 1;
      const xp = ph * TS, ip = xp | 0, fr = xp - ip;
      const a1 = tf[ip] + fr * (tf[ip + 1] - tf[ip]), a2 = tr[ip] + fr * (tr[ip + 1] - tr[ip]);
      const tone = a1 + (a2 - a1) * reed;
      const s = (tone + nz[(off + i) & mask] * (breath * (0.28 + 0.72 * bDec) + air)) * env;
      const l = s * gl, r = s * gr, j = t0 + i;
      L[j] += l; R[j] += r;
      if (rev) { RL[j] += l * rev; RR[j] += r * rev; }
      if (dly) { DL[j] += l * dly; DR[j] += r * dly; }
    }
  }

  // --- Synthwave saw lead: two detuned saws + delayed vibrato + portamento --
  function leadSaw(M, sr, N, midi, t0, durSec, gain, o) {
    o = o || {};
    const f = m2f(midi), fromF = o.fromMidi ? m2f(o.fromMidi) : f, slideC = Math.exp(-1 / Math.max(1, (o.slide || 0.04) * sr));
    const attS = Math.max(16, (o.att || 0.014) * sr), relS = Math.max(16, (o.rel || 0.14) * sr);
    const durS = Math.max(1, Math.round(durSec * sr)), len = Math.min(N - t0, durS + relS);
    if (len <= 0) return;
    const relC = Math.exp(-6.9 / relS), vibD = o.vibDepth == null ? 0.0052 : o.vibDepth, vibR = 5.7 / sr;
    const vibDelay = (o.vibDelay || 0.2) * sr, vibRamp = 1 / (0.3 * sr);
    const rev = o.rev || 0, dly = o.dly || 0, ts = TAB.SAW, tsin = TAB.SIN;
    const L = M.L, R = M.R, RL = M.RL, RR = M.RR, DL = M.DL, DR = M.DR;
    let p1 = 0.11, p2 = 0.63, vl = 0, ve = 0, se = 1, env = 0;
    for (let i = 0; i < len; i++) {
      if (i < attS) env = i / attS; else if (i >= durS) env *= relC; else env = 1;
      if (i > vibDelay) { ve += vibRamp; if (ve > 1) ve = 1; }
      vl += vibR; if (vl >= 1) vl -= 1;
      se *= slideC;
      const xv = vl * TS, iv = xv | 0;
      const vib = tsin[iv] + (xv - iv) * (tsin[iv + 1] - tsin[iv]);
      const fm = (f + (fromF - f) * se) * (1 + vibD * ve * vib), fr = fm / sr, det = 0.0036;
      p1 += fr * (1 - det); if (p1 >= 1) p1 -= 1;
      p2 += fr * (1 + det); if (p2 >= 1) p2 -= 1;
      const x1 = p1 * TS, i1 = x1 | 0, x2 = p2 * TS, i2 = x2 | 0;
      const w1 = ts[i1] + (x1 - i1) * (ts[i1 + 1] - ts[i1]);
      const w2 = ts[i2] + (x2 - i2) * (ts[i2 + 1] - ts[i2]);
      const sn = tsin[i1] + (x1 - i1) * (tsin[i1 + 1] - tsin[i1]);
      const s = (w1 * 0.62 + w2 * 0.62 + sn * 0.25) * env * gain;
      const l = s, r = s * 0.94, j = t0 + i;
      L[j] += l; R[j] += r;
      if (rev) { RL[j] += l * rev; RR[j] += r * rev; }
      if (dly) { DL[j] += l * dly; DR[j] += r * dly; }
    }
  }

  // --- Percussion: kick ------------------------------------------------------
  // o: {f0=130, f1=47, drop=.045, decay=.2, click=.25, rev, gain, soft}
  function kick(M, sr, N, t0, gain, o) {
    o = o || {};
    const f0 = o.f0 || 130, f1 = o.f1 || 47, dropC = Math.exp(-1 / ((o.drop || 0.045) * sr));
    const dec = o.decay || 0.2, decC = Math.exp(-1 / (dec * sr));
    const len = Math.min(N - t0, Math.round(dec * 5.6 * sr));
    if (len <= 0) return;
    const click = o.click == null ? 0.25 : o.click, rev = o.rev || 0, nz = NOISE.hi, off = (t0 * 3 + 17) & NMASK;
    const clkC = Math.exp(-1 / (0.0035 * sr)), ts = TAB.SIN, bend = o.bendUp ? 22 : 0;
    const L = M.L, R = M.R, RL = M.RL, RR = M.RR;
    let ph = 0, pe = 1, amp = 1, ce = 1, atk = Math.min(len, Math.round(0.0015 * sr)), fadeAt = len - 48;
    for (let i = 0; i < len; i++) {
      pe *= dropC; amp *= decC; ce *= clkC;
      ph += (f1 + (f0 - f1) * pe + bend * pe * pe) / sr; if (ph >= 1) ph -= 1;
      const x = ph * TS, ix = x | 0;
      let s = (ts[ix] + (x - ix) * (ts[ix + 1] - ts[ix])) * amp + nz[(off + i) & NMASK] * click * ce;
      if (i < atk) s *= i / atk;
      if (i > fadeAt) s *= (len - i) / 48;
      s *= gain;
      const j = t0 + i;
      L[j] += s; R[j] += s;
      if (rev) { RL[j] += s * rev; RR[j] += s * rev; }
    }
  }

  // --- Percussion: snare / clap ---------------------------------------------
  function snare(M, sr, N, t0, gain, o) {
    o = o || {};
    const dec = o.decay || 0.14, decC = Math.exp(-1 / (dec * sr));
    const len = Math.min(N - t0, Math.round(dec * 5.4 * sr));
    if (len <= 0) return;
    const clap = !!o.clap, tone = o.tone || 190, rev = o.rev == null ? 0.14 : o.rev;
    const pan = o.pan || 0, ang = (pan + 1) * Math.PI * 0.25, gl = gain * Math.cos(ang) * 1.414, gr = gain * Math.sin(ang) * 1.414;
    const nz = NOISE.mid, noff = (t0 * 5 + 91) & NMASK, nz2 = NOISE.w;
    const b1 = Math.round(0.011 * sr), b2 = Math.round(0.022 * sr), bdC = Math.exp(-1 / (0.0045 * sr));
    const toneInc = tone / sr, toneC = Math.exp(-1 / (0.055 * sr));
    const ts = TAB.SIN, L = M.L, R = M.R, RL = M.RL, RR = M.RR, fadeAt = len - 32;
    let amp = 1, te = 1, ph = 0.2, burst = 0;
    for (let i = 0; i < len; i++) {
      amp *= decC; te *= toneC;
      if (clap && (i === 0 || i === b1 || i === b2)) burst = 1;
      if (clap) burst *= bdC;
      const n = nz[(noff + i * 2) & NMASK] + (clap ? nz2[(noff + 311 + i) & NMASK] * 0.3 : 0);
      const x = ph * TS, ix = x | 0;
      let s = n * (amp * 0.9 + (clap ? burst * 0.95 : 0)) + (ts[ix] + (x - ix) * (ts[ix + 1] - ts[ix])) * te * (clap ? 0.28 : 0.5);
      ph += toneInc; if (ph >= 1) ph -= 1;
      s = s / (1 + 0.25 * (s < 0 ? -s : s)) * gain;
      if (i < 12) s *= i / 12;
      if (i > fadeAt) s *= (len - i) / 32;
      const l = s * gl, r = s * gr, j = t0 + i;
      L[j] += l; R[j] += r;
      if (rev) { RL[j] += l * rev; RR[j] += r * rev; }
    }
  }

  // --- Percussion: hats / shaker / metallic ticks ---------------------------
  // o: {bank='hi', decay=.03, pan=.15, rev, att=0, octave? }
  function hat(M, sr, N, t0, gain, o) {
    o = o || {};
    const nz = NOISE[o.bank || 'hi'], dec = o.decay || 0.03, decC = Math.exp(-1 / (dec * sr));
    const len = Math.min(N - t0, Math.round(dec * 6 * sr));
    if (len <= 0) return;
    const pan = o.pan == null ? 0.15 : o.pan, ang = (pan + 1) * Math.PI * 0.25, gl = gain * Math.cos(ang) * 1.414, gr = gain * Math.sin(ang) * 1.414;
    const rev = o.rev || 0, off = (t0 * 11 + 37) & NMASK, stride = o.stride || 1, attS = Math.max(1, (o.att || 0) * sr);
    let amp = 1;
    for (let i = 0; i < len; i++) {
      let s = nz[(off + i * stride) & NMASK] * amp;
      if (attS > 1 && i < attS) s *= i / attS;
      amp *= decC;
      if (i > len - 24) s *= (len - i) / 24;
      const l = s * gl, r = s * gr, j = t0 + i;
      M.L[j] += l; M.R[j] += r;
      if (rev) { M.RL[j] += l * rev; M.RR[j] += r * rev; }
    }
  }

  // --- Percussion: generic pitched hand-drum / tabla / dhol skin ------------
  // o: {f0, startMul=1.12, drop=.018, decay=.11, h2=.3, h3=.08, click=.1, rev=.12, pan, clickBank='mid'}
  function perc(M, sr, N, t0, gain, o) {
    o = o || {};
    const f0 = o.f0 || 220, sm = o.startMul == null ? 1.1 : o.startMul;
    const dropC = Math.exp(-1 / ((o.drop || 0.016) * sr)), dec = o.decay || 0.1, decC = Math.exp(-1 / (dec * sr));
    const len = Math.min(N - t0, Math.round(dec * 5.8 * sr));
    if (len <= 0) return;
    const h2 = o.h2 == null ? 0.3 : o.h2, h3 = o.h3 == null ? 0.07 : o.h3, click = o.click == null ? 0.1 : o.click;
    const rev = o.rev == null ? 0.12 : o.rev, pan = o.pan || 0, ang = (pan + 1) * Math.PI * 0.25;
    const gl = gain * Math.cos(ang) * 1.414, gr = gain * Math.sin(ang) * 1.414;
    const nz = NOISE[o.clickBank || 'mid'], off = (t0 * 7 + 53) & NMASK, clkC = Math.exp(-1 / (0.005 * sr));
    const ts = TAB.SIN, L = M.L, R = M.R, RL = M.RL, RR = M.RR;
    const atk = Math.min(len, Math.round(0.002 * sr)), fadeAt = len - 40, h3on = h3 > 0 ? 1 : 0;
    let ph = 0.04, pe = 1, amp = 1, ce = 1;
    for (let i = 0; i < len; i++) {
      pe *= dropC; amp *= decC; ce *= clkC;
      ph += (f0 * (1 + (sm - 1) * pe)) / sr; if (ph >= 1) ph -= 1;
      let p2 = ph + ph; if (p2 >= 1) p2 -= 1;
      const p3 = ph * 3 - (ph >= 2 / 3 ? 2 : ph >= 1 / 3 ? 1 : 0);
      const x1 = ph * TS, f1 = x1 | 0, x2 = p2 * TS, f2 = x2 | 0, x3 = p3 * TS, f3 = x3 | 0;
      let s = (ts[f1] + (x1 - f1) * (ts[f1 + 1] - ts[f1])
        + h2 * (ts[f2] + (x2 - f2) * (ts[f2 + 1] - ts[f2]))) * amp * 0.8;
      if (h3on) s += h3 * (ts[f3] + (x3 - f3) * (ts[f3 + 1] - ts[f3])) * amp * 0.8;
      s += nz[(off + i) & NMASK] * click * ce;
      if (i < atk) s *= i / atk;
      if (i > fadeAt) s *= (len - i) / 40;
      const l = s * gl, r = s * gr, j = t0 + i;
      L[j] += l; R[j] += r;
      if (rev) { RL[j] += l * rev; RR[j] += r * rev; }
    }
  }

  // --- Percussion: soft metallic chime / bell (FM) ---------------------------
  function bell(M, sr, N, midi, t0, gain, o) {
    o = o || {};
    const f = m2f(midi), inc = f / sr, ratio = o.ratio || 2.76, incM = inc * ratio;
    const dec = o.decay || 0.8, decC = Math.exp(-1 / (dec * sr));
    const len = Math.min(N - t0, Math.round(dec * 5.2 * sr));
    if (len <= 0) return;
    const idx0 = o.idx == null ? 0.25 : o.idx, idxC = Math.exp(-1 / (0.22 * sr));
    const pan = o.pan || 0, ang = (pan + 1) * Math.PI * 0.25, gl = gain * Math.cos(ang) * 1.414, gr = gain * Math.sin(ang) * 1.414;
    const rev = o.rev == null ? 0.55 : o.rev, dly = o.dly || 0, ts = TAB.SIN, L = M.L, R = M.R, RL = M.RL, RR = M.RR, DL = M.DL, DR = M.DR;
    const fadeAt = len - 60;
    let pc = 0.13, pm = 0.4, amp = 1, ie = 1;
    for (let i = 0; i < len; i++) {
      pc += inc; if (pc >= 1) pc -= 1; pm += incM; if (pm >= 1) pm -= 1;
      const xm = pm * TS, im = xm | 0;
      let cp = pc + (ts[im] + (xm - im) * (ts[im + 1] - ts[im])) * idx0 * ie; if (cp >= 1) cp -= 1; else if (cp < 0) cp += 1;
      const xc = cp * TS, ic = xc | 0, xp = pc * TS, ip = xp | 0;
      let s = (ts[ic] + (xc - ic) * (ts[ic + 1] - ts[ic]) + 0.22 * (ts[ip] + (xp - ip) * (ts[ip + 1] - ts[ip]))) * amp;
      if (i < 24) s *= i / 24;
      if (i > fadeAt) s *= (len - i) / 60;
      amp *= decC; ie *= idxC;
      const l = s * gl, r = s * gr, j = t0 + i;
      L[j] += l; R[j] += r;
      if (rev) { RL[j] += l * rev; RR[j] += r * rev; }
      if (dly) { DL[j] += l * dly; DR[j] += r * dly; }
    }
  }

  // --- Stereo rain/air ambience bed (uses filtered noise banks, slow LFO) ----
  function ambience(M, sr, N, gain, o) {
    o = o || {};
    const nz = NOISE, a = (o.rain == null ? 0.7 : o.rain), b = 1 - a;
    const lfoR = (o.lfoRate || 0.07) * TWO_PI / sr, lfoP = (o.lfoPhase || 0.2);
    const rev = o.rev || 0.25, pan = o.panWide == null ? 0.6 : o.panWide;
    const L = M.L, R = M.R, RL = M.RL, RR = M.RR;
    const gm = gain, gmR = gain * (1 - pan * 0.15), gmL = gain * (1 + pan * 0.15), nm = NOISE.mid, nl = NOISE.lo;
    let l1 = lfoP, l2 = lfoP + 2.1, mod = 0.68;
    for (let i = 0; i < N; i++) {
      // Slow LFOs update every 32 samples (sub-millisecond steps are inaudible at this depth)
      if ((i & 31) === 0) {
        l1 += lfoR * 32; if (l1 > TWO_PI) l1 -= TWO_PI; l2 += lfoR * 20.16; if (l2 > TWO_PI) l2 -= TWO_PI;
        mod = 0.68 + 0.2 * Math.sin(l1) + 0.12 * Math.sin(l2);
      }
      const i1 = (i + 17) & NMASK, i2 = (i + 7919) & NMASK;
      const l = (nm[i1] * a + nl[i1] * b) * mod * gmL, r = (nm[(i2 + 53) & NMASK] * a + nl[i2] * b) * mod * gmR;
      L[i] += l; R[i] += r;
      if (rev) { RL[i] += l * rev; RR[i] += r * rev; }
    }
  }

  // --- Noise riser / swell into a section boundary ---------------------------
  function riser(M, sr, N, t0, durSec, gain, o) {
    o = o || {};
    const len = Math.min(N - t0, Math.round(durSec * sr));
    if (len <= 0) return;
    const nz = NOISE.mid, wh = NOISE.hi, rev = o.rev == null ? 0.35 : o.rev, pan = 0.45;
    for (let i = 0; i < len; i++) {
      const t = i / len, env = Math.pow(t, 2.4) * (1 - Math.pow(t, 14));
      // opening filter illusion: blend band noise into brighter noise as it rises
      const x = nz[(i * 2 + 131) & NMASK] * (1 - 0.5 * t) + wh[(i + 71) & NMASK] * 0.4 * t;
      const n = nz[(i * 2 + 9001) & NMASK] * (1 - 0.5 * t) + wh[(i + 5000) & NMASK] * 0.4 * t;
      const l = x * env * gain * (1 + pan * 0.4), r = n * env * gain * (1 - pan * 0.4), j = t0 + i;
      M.L[j] += l; M.R[j] += r;
      if (rev) { M.RL[j] += l * rev; M.RR[j] += r * rev; }
    }
  }
  // =========================================================================
  // 3. Global FX: stereo Freeverb-style reverb, ping-pong delay, mastering
  // =========================================================================
  function reverb(M, sr, N, rt60, wet, damp) {
    const wetL = new Float32Array(N), wetR = new Float32Array(N);
    const scale = sr / 44100, baseL = [1116, 1188, 1277, 1356], baseR = [1139, 1211, 1300, 1379];
    damp = clamp(damp == null ? 0.28 : damp, 0.05, 0.7);
    const RL = M.RL, RR = M.RR, dc = 1 - damp;
    // 4 parallel damped combs per channel (slightly different lengths -> stereo)
    for (let c = 0; c < 4; c++) {
      for (let ch = 0; ch < 2; ch++) {
        const len = Math.max(64, Math.round((ch ? baseR[c] : baseL[c]) * scale));
        const buf = new Float32Array(len);
        const fb = clamp(Math.pow(10, (-3 * len) / (sr * rt60)), 0.45, 0.94), sum = ch ? wetR : wetL;
        let idx = 0, fs = 0;
        if (ch === 0) {
          const A = RL, B = RR;
          for (let i = 0; i < N; i++) {
            const o = buf[idx]; fs = o * dc + fs * damp;
            buf[idx] = A[i] * 0.82 + B[i] * 0.18 + fs * fb;
            sum[i] += o; if (++idx >= len) idx = 0;
          }
        } else {
          const A = RR, B = RL;
          for (let i = 0; i < N; i++) {
            const o = buf[idx]; fs = o * dc + fs * damp;
            buf[idx] = A[i] * 0.82 + B[i] * 0.18 + fs * fb;
            sum[i] += o; if (++idx >= len) idx = 0;
          }
        }
      }
    }
    // 2 series allpass diffusers per channel, then add wet return to dry mix
    const apL = [556, 441], apR = [579, 464], g = 0.5;
    for (let ch = 0; ch < 2; ch++) {
      const w = ch ? wetR : wetL, dry = ch ? M.R : M.L, aps = ch ? apR : apL;
      for (let a = 0; a < 2; a++) {
        const len = Math.max(32, Math.round(aps[a] * scale)), buf = new Float32Array(len);
        let idx = 0;
        for (let i = 0; i < N; i++) {
          const x = w[i], o = buf[idx];
          w[i] = o - g * x; buf[idx] = x + g * o;
          if (++idx >= len) idx = 0;
        }
      }
      for (let i = 0; i < N; i++) dry[i] += w[i] * wet;
    }
  }

  function pingDelay(M, sr, N, delaySamples, fb, wet) {
    const D = Math.max(1, Math.round(delaySamples));
    const A = new Float32Array(D), B = new Float32Array(D), DL = M.DL, DR = M.DR;
    let p = 0, lp = 0;
    const damp = 0.36;
    for (let i = 0; i < N; i++) {
      const a = A[p], b = B[p];
      const inp = DL[i] * 0.64 + DR[i] * 0.36;
      lp += (b - lp) * (1 - damp);
      A[p] = inp + lp * fb;
      B[p] = a * 0.965;
      if (++p >= D) p = 0;
      M.L[i] += a * wet; M.R[i] += b * wet;
    }
  }

  // DC removal, 20 ms fade-in, smooth ~1.5 s fade-out, soft-knee glue + peak 0.90
  function finish(M, sr, N) {
    const L = M.L, R = M.R;
    let sl = 0, sr2 = 0;
    for (let i = 0; i < N; i++) { sl += L[i]; sr2 += R[i]; }
    const ml = sl / N, mr = sr2 / N;
    const inS = Math.min(N, Math.max(1, Math.round(0.02 * sr))), outS = Math.min(N, Math.round(1.5 * sr));
    for (let i = 0; i < N; i++) {
      let g = 1;
      if (i < inS) g = i / inS;
      const rem = N - 1 - i;
      if (rem < outS) { const t = rem / outS; g *= t * t * (3 - 2 * t); }
      L[i] = (L[i] - ml) * g; R[i] = (R[i] - mr) * g;
    }
    let peak = 0, sum2 = 0;
    for (let i = 0; i < N; i++) {
      const a = L[i] < 0 ? -L[i] : L[i], b = R[i] < 0 ? -R[i] : R[i];
      if (a > peak) peak = a; if (b > peak) peak = b;
      sum2 += L[i] * L[i] + R[i] * R[i];
    }
    if (peak < 1e-7) return;
    const rms = Math.sqrt(sum2 / (2 * N)), r0 = rms / peak;
    // Soft-knee gain: shape normalized mix with tanh(d x)/tanh(d). Choose d so
    // the small-signal lift brings RMS near -15 dBFS while peaks stay gentle.
    const target = 0.178, G = clamp(target / Math.max(1e-6, 0.9 * r0), 1, 2.6);
    let lo = 1e-4, hi = 8;
    for (let it = 0; it < 26; it++) { const mid = 0.5 * (lo + hi); if (mid / Math.tanh(mid) < G) lo = mid; else hi = mid; }
    const d = 0.5 * (lo + hi), sc = 0.9 / Math.tanh(d), invPk = 1 / peak, th = Math.tanh;
    // y = 0.9 * tanh(d * x/peak) / tanh(d): peak maps to 0.90, peak-to-rms squeezed gently
    for (let i = 0; i < N; i++) {
      L[i] = th(L[i] * invPk * d) * sc;
      R[i] = th(R[i] * invPk * d) * sc;
    }
  }

  // =========================================================================
  // 4. Music theory, form, chord plans and phrase helpers
  // =========================================================================
  const MODES = {
    minor: [0, 2, 3, 5, 7, 8, 10], major: [0, 2, 4, 5, 7, 9, 11],
    mohanam: [0, 2, 4, 7, 9], bhairavi: [0, 1, 3, 5, 7, 8, 10],
    kirwani: [0, 2, 3, 5, 7, 8, 11], yaman: [0, 2, 4, 6, 7, 9, 11],
  };
  function getScale(mode) { return MODES[String(mode || 'minor').toLowerCase()] || MODES.minor; }
  function degMidi(base, scale, deg) {
    const n = scale.length, o = Math.floor(deg / n), k = deg - o * n;
    return base + 12 * o + scale[k];
  }
  function normSection(label) {
    const s = String(label || '').toLowerCase();
    if (/chorus|hook/.test(s)) return 'chorus';
    if (/pre|lift|build/.test(s)) return 'pre';
    if (/bridge/.test(s)) return 'bridge';
    if (/intro/.test(s)) return 'intro';
    if (/outro/.test(s)) return 'outro';
    return 'verse';
  }
  // Default 13-line arc: 0-3 Verse, 4 Pre-Chorus, 5-8 Chorus, 9-10 Bridge, 11-12 Chorus.
  function defaultSection(i, n) {
    const fl = (x) => Math.floor(n * x + 1e-9);
    if (i <= fl(0.25)) return 'Verse';
    if (i <= fl(0.38)) return 'Pre-Chorus';
    if (i <= fl(0.68)) return 'Chorus';
    if (i <= fl(0.82)) return 'Bridge';
    return 'Chorus';
  }
  function resolveSections(lines) {
    const n = lines.length, any = lines.some((l) => l && typeof l.section === 'string' && l.section.trim());
    const out = []; let prev = null;
    for (let i = 0; i < n; i++) {
      const raw = lines[i] && lines[i].section;
      let label;
      if (typeof raw === 'string' && raw.trim()) label = raw.trim();
      else if (!any) label = defaultSection(i, n);       // no labels anywhere: use default arc
      else if (prev) label = prev;                        // partial labels: inherit previous
      else label = defaultSection(0, n);
      out.push(normSection(label)); prev = label;
    }
    return out;
  }
  // tailCycle: last B entries of a looping progression, always ending on its final (tonic) chord
  function tailCycle(seq, B) {
    const out = [], L = seq.length;
    for (let i = 0; i < B; i++) {
      let k = (L - 1 - (B - 1 - i)) % L; if (k < 0) k += L; out.push(seq[k]);
    }
    return out;
  }
  function prepChordDefs(defs, rootPc) {
    const out = {};
    for (const name in defs) {
      const a = defs[name], notes = [];
      for (let i = 1; i < a.length; i++) notes.push(48 + rootPc + a[i]);
      out[name] = { name, bass: 36 + (((rootPc + a[0]) % 12 + 12) % 12), notes };
    }
    return out;
  }
  function buildBars(track, sections, G) {
    const introBars = Math.max(0, track.introBars == null ? 4 : track.introBars | 0);
    const outroBars = Math.max(0, track.outroBars == null ? 2 : track.outroBars | 0);
    const bpl = track.beatsPerLine == null ? 8 : track.beatsPerLine;
    const perBars = Math.max(1, Math.round(bpl / 4)), n = sections.length;
    const chords = [], types = [], inLine = [], local = [];
    const C = G.chords;
    // Intro
    for (let b = 0; b < introBars; b++) {
      chords.push(C[G.intro[b % G.intro.length]]); types.push('intro'); inLine.push(b % perBars); local.push(b);
    }
    // Lyric lines
    const cnt = {};
    for (let li = 0; li < n; li++) {
      const type = sections[li], seq = G.sec[type] || G.sec.verse;
      let c = cnt[type] || 0; cnt[type] = c + perBars;
      for (let k = 0; k < perBars; k++) {
        chords.push(C[seq[(c + k) % seq.length]]); types.push(type); inLine.push(k); local.push(c + k);
      }
    }
    // Outro (ends on tonic)
    const secEnd = {};
    for (const k in cnt) secEnd[k] = cnt[k] - 1;
    const outNames = tailCycle(G.outro, outroBars);
    for (let b = 0; b < outroBars; b++) {
      chords.push(C[outNames[b]]); types.push('outro'); inLine.push(b % perBars); local.push(b);
    }
    return {
      chords, types, inLine, local, secEnd, introBars, outroBars, perBars, totalBars: chords.length,
      lineBar: introBars, outroBar: introBars + n * perBars,
    };
  }

  function playWindPhrase(M, P, events, startBeat, gain, style, prevMidi) {
    let prev = prevMidi == null ? null : prevMidi, prevEnd = -99;
    for (let q = 0; q < events.length; q++) {
      const ev = events[q], deg = ev[0], beat = ev[1], dur = ev[2];
      const midi = degMidi(style.base, P.scale, deg), gap = beat - prevEnd;
      let from = null, slide = style.slide == null ? 0.045 : style.slide;
      if (prev != null && gap <= 0.34) from = prev; // legato meend between nearby notes
      else if (style.scoop && dur >= 1.1 && gap > 0.28) {
        from = degMidi(style.base, P.scale, deg - 1); slide = style.scoopSlide || 0.09;
      }
      const t0 = Math.round((startBeat + beat) * P.sb);
      const ds = Math.max(0.07, dur * P.spb * (style.gate || 0.95));
      if (t0 < P.N) leadWind(M, P.sr, P.N, midi, t0, ds, gain * (ev[3] || 1), {
        fromMidi: from, slide: slide, att: style.att, rel: style.rel,
        vibDepth: style.vibDepth, vibRate: style.vibRate, vibDelay: style.vibDelay,
        breath: style.breath, air: style.air, reed: style.reed, rev: style.rev, dly: style.dly,
      });
      prev = midi; prevEnd = beat + dur;
    }
    return prev;
  }
  function playSawPhrase(M, P, events, startBeat, gain, style, prevMidi) {
    let prev = prevMidi == null ? null : prevMidi, prevEnd = -99;
    for (let q = 0; q < events.length; q++) {
      const ev = events[q], deg = ev[0], beat = ev[1], dur = ev[2];
      const midi = degMidi(style.base, P.scale, deg), gap = beat - prevEnd;
      const from = (prev != null && gap <= 0.3) ? prev : null;
      const t0 = Math.round((startBeat + beat) * P.sb);
      const ds = Math.max(0.06, dur * P.spb * (style.gate || 0.93));
      if (t0 < P.N) leadSaw(M, P.sr, P.N, midi, t0, ds, gain * (ev[3] || 1), {
        fromMidi: from, slide: style.slide || 0.035, att: style.att, rel: style.rel,
        dec: style.dec, vibDepth: style.vibDepth, vibDelay: style.vibDelay, rev: style.rev, dly: style.dly,
      });
      prev = midi; prevEnd = beat + dur;
    }
    return prev;
  }

  // =========================================================================
  // 5. Genre data: chord voicings (bass semitone then pad offsets from tonic)
  // =========================================================================
  const GENRES = {
    synthwave: {
      chords: {
        Dm: [0, 0, 3, 7, 10, 14], Bb: [8, 8, 12, 15, 19], F: [3, 3, 7, 10, 14], C: [10, 10, 14, 17, 22],
        Gm: [5, 5, 8, 12, 15], Am: [7, 7, 10, 14, 17],
      },
      intro: ['Dm', 'Bb', 'F', 'C'],
      sec: {
        verse: ['Dm', 'Bb', 'F', 'C', 'Dm', 'Bb', 'Gm', 'Am'],
        pre: ['Bb', 'C', 'Gm', 'C'], chorus: ['Dm', 'Bb', 'F', 'C', 'Dm', 'Bb', 'F', 'C'],
        bridge: ['Dm', 'Gm', 'Bb', 'C'],
      },
      outro: ['Bb', 'C', 'F', 'Dm'],
    },
    'tamil-ballad': {
      chords: {
        G: [0, 0, 7, 12, 14, 19], D: [7, 7, 14, 19, 21], Em: [9, 9, 16, 19, 21], A: [2, 2, 9, 14, 16],
      },
      intro: ['G', 'D', 'Em', 'A'],
      sec: {
        verse: ['G', 'D', 'Em', 'A', 'G', 'D', 'Em', 'A'], pre: ['Em', 'A', 'G', 'A'],
        chorus: ['G', 'D', 'Em', 'A'], bridge: ['Em', 'G', 'A', 'D'],
      },
      outro: ['Em', 'A', 'D', 'G'],
    },
    'hindi-pop': {
      chords: {
        Am: [0, 0, 3, 7, 12, 14], F: [8, 8, 12, 15, 19], Dm: [5, 5, 8, 12, 17],
        E: [7, 7, 11, 14, 17], G: [10, 10, 14, 17, 21], C: [3, 3, 7, 10, 15],
      },
      intro: ['Am', 'F', 'Dm', 'E'],
      sec: {
        verse: ['Am', 'F', 'Dm', 'E', 'Am', 'F', 'Dm', 'E'], pre: ['F', 'E', 'F', 'E'],
        chorus: ['F', 'E', 'Am', 'Am', 'F', 'E', 'Am', 'Am'], bridge: ['Dm', 'F', 'Am', 'E'],
      },
      outro: ['F', 'E', 'Dm', 'Am'],
    },
    ghazal: {
      chords: {
        Eb: [0, 0, 4, 7, 11, 14], F: [2, 2, 6, 9, 14], Gm: [4, 4, 7, 11, 14], Cm: [9, 9, 12, 16, 19],
        Bb: [7, 7, 11, 14, 18],
      },
      intro: ['Eb', 'F', 'Gm', 'Cm'],
      sec: {
        verse: ['Eb', 'F', 'Gm', 'Cm', 'Eb', 'Bb', 'Gm', 'Cm'], pre: ['F', 'Bb', 'F', 'Bb'],
        chorus: ['Eb', 'Bb', 'Gm', 'Cm', 'Eb', 'Bb', 'Gm', 'Cm'], bridge: ['Gm', 'F', 'Bb', 'Cm'],
      },
      outro: ['Bb', 'Cm', 'Eb'],
    },
    bhangra: {
      chords: {
        Fm: [0, 0, 3, 7, 12, 15], Db: [8, 8, 12, 15, 20], Eb: [10, 10, 15, 19, 22], Cm: [7, 7, 10, 13, 19],
        Bbm: [5, 5, 8, 12, 17], Ab: [3, 3, 7, 10, 15],
      },
      intro: ['Fm', 'Db', 'Eb', 'Cm'],
      sec: {
        verse: ['Fm', 'Db', 'Eb', 'Cm', 'Fm', 'Db', 'Bbm', 'Cm'], pre: ['Db', 'Eb', 'Db', 'Eb'],
        chorus: ['Fm', 'Db', 'Eb', 'Cm', 'Fm', 'Db', 'Eb', 'Cm'], bridge: ['Db', 'Eb', 'Bbm', 'Cm'],
      },
      outro: ['Db', 'Eb', 'Fm'],
    },
  };

  // =========================================================================
  // 6. Genre 1 - SYNTHWAVE: "Neon Monsoon" (D minor, 102 BPM)
  //    Four-on-the-floor kick, gated/pumping pads, octave bass pulse, 16th
  //    FM arpeggios, gated snare/clap, open off-beat hats, saw lead + delay.
  // =========================================================================
  function renderSynthwave(M, P) {
    const sr = P.sr, N = P.N, sb = P.sb, spb = P.spb, S = P.scale, base = P.base;
    const ch = P.chords, ty = P.types, inL = P.inLine, loc = P.local, nB = P.totalBars;
    const introBars = P.introBars, outroBar = P.outroBar, perBars = P.perBars, nLines = P.sections.length;
    const T = (beat) => Math.round(beat * sb);

    // ---- Pads (lush detuned wavetable choir, side-chain pumped to the kick)
    for (let b = 0; b < nB; b++) {
      const c = ch[b], t = ty[b], t0 = T(b * 4), lastIntro = introBars - 1 - b;
      if (t === 'intro') {
        padChord(M, sr, N, c.notes, t0, 4 * spb + 0.15, lastIntro < 2 ? 0.135 : 0.155, {
          att: b === 0 ? 0.55 : 0.4, rel: 0.95, rev: 0.42, dly: 0.06, pump: lastIntro < 2 ? 0.15 : 0, beatSec: spb, top: true,
        });
      } else if (t === 'verse') {
        padChord(M, sr, N, c.notes, t0, 4 * spb + 0.02, 0.155, { att: 0.07, rel: 0.4, rev: 0.3, dly: 0.035, pump: 0.25, beatSec: spb });
      } else if (t === 'pre') {
        padChord(M, sr, N, c.notes, t0, 4 * spb + 0.02, 0.16, { att: 0.055, rel: 0.36, rev: 0.32, dly: 0.04, pump: 0.29, beatSec: spb });
      } else if (t === 'chorus') {
        padChord(M, sr, N, c.notes, t0, 4 * spb + 0.02, 0.172, { att: 0.045, rel: 0.34, rev: 0.34, dly: 0.05, pump: 0.34, beatSec: spb });
        padChord(M, sr, N, c.notes.map((m) => m + 12), t0, 4 * spb + 0.05, 0.03, {
          tab: 'GLASS', att: 0.1, rel: 0.55, rev: 0.48, dly: 0.2, pump: 0.3, beatSec: spb, det: 0.004,
        });
      } else if (t === 'bridge') {
        padChord(M, sr, N, c.notes, t0, 4 * spb + 0.15, 0.17, { att: 0.28, rel: 0.9, rev: 0.46, dly: 0.1, pump: 0.07, beatSec: spb, top: true });
      } else { // outro
        padChord(M, sr, N, c.notes, t0, 4 * spb + 0.15, 0.16, { att: 0.25, rel: 1.35, rev: 0.5, dly: 0.12, pump: 0.05, beatSec: spb, top: true });
      }
    }

    // ---- Pulsing octave bass (8th-note sequencer, driving 16th-feel chorus)
    const ptnV = [0, 0, 12, 0, 0, 12, 7, 12], ptnP = [0, 0, 12, 0, 12, 0, 12, 7], ptnC = [0, 0, 12, 0, 12, 0, 12, 7];
    for (let b = 0; b < nB; b++) {
      const c = ch[b], t = ty[b], bt = b * 4;
      if (t === 'intro') {
        if (b >= introBars - 2) {
          for (let e = 0; e < 8; e++) {
            const off = ptnV[e];
            bassNote(M, sr, N, c.bass + off, T(bt + e * 0.5), 0.5 * spb * 0.82, 0.225, { dec: 0.1, rev: 0.02 });
          }
        }
      } else if (t === 'verse' || t === 'pre' || t === 'chorus') {
        const ptn = t === 'verse' ? ptnV : t === 'pre' ? ptnP : ptnC;
        const g = t === 'verse' ? 0.25 : t === 'pre' ? 0.27 : 0.295, gate = t === 'chorus' ? 0.44 : 0.41;
        for (let e = 0; e < 8; e++) {
          const off = ptn[e];
          bassNote(M, sr, N, c.bass + off, T(bt + e * 0.5), 0.5 * spb * gate * 2 * 0.98, g, { dec: 0.09, rev: 0.025 });
        }
      } else if (t === 'bridge') {
        bassNote(M, sr, N, c.bass, T(bt), 1.85 * spb, 0.235, { dec: 0.2 });
        bassNote(M, sr, N, c.bass, T(bt + 2), 0.9 * spb, 0.225, { dec: 0.15 });
        bassNote(M, sr, N, c.bass + 7, T(bt + 3), 0.85 * spb, 0.23, { dec: 0.15 });
      } else { // outro
        if (b === nB - 1) {
          bassNote(M, sr, N, c.bass, T(bt), 3.7 * spb, 0.21, { dec: 0.5 });
        } else {
          for (let e = 0; e < 8; e++) bassNote(M, sr, N, c.bass + ptnV[e], T(bt + e * 0.5), 0.5 * spb * 0.82, 0.185, { dec: 0.12, rev: 0.04 });
        }
      }
    }

    // ---- 16th-note FM pluck arpeggio (the shimmering neon sequencer)
    const arp16 = [0, 2, 1, 3, 2, 4, 3, 2, 0, 2, 1, 3, 2, 4, 3, 4];
    const arp8 = [0, 2, 1, 3, 2, 4, 3, 2];
    for (let b = 0; b < nB; b++) {
      const c = ch[b], t = ty[b], bt = b * 4, arr = c.notes.map((m) => m + 12);
      let stepMod = 1, pat = arp16, gain = 0.06, decay = 0.11, idx = 0.34, rev = 0.32, dly = 0.34;
      if (t === 'intro') { gain = (introBars - 1 - b) < 2 ? 0.078 : 0.068; decay = 0.115; idx = 0.34; rev = 0.4; dly = 0.4; }
      else if (t === 'verse') { gain = 0.052; decay = 0.09; idx = 0.3; rev = 0.25; dly = 0.3; }
      else if (t === 'pre') { gain = 0.06; decay = 0.1; idx = 0.34; rev = 0.28; dly = 0.32; }
      else if (t === 'chorus') { gain = 0.075; decay = 0.105; idx = 0.41; rev = 0.3; dly = 0.34; }
      else if (t === 'bridge') { stepMod = 2; pat = arp8; gain = 0.064; decay = 0.24; idx = 0.3; rev = 0.5; dly = 0.46; }
      else { stepMod = 2; pat = arp8; gain = 0.064; decay = 0.22; idx = 0.3; rev = 0.48; dly = 0.42; if (b === nB - 1) stepMod = 4; }
      for (let s = 0; s < 16; s += stepMod) {
        const pi = pat[(stepMod === 1 ? s : (s / stepMod) | 0) % pat.length];
        const midi = arr[pi % arr.length];
        const pan = ((s % 2) ? 0.32 : -0.32) * (t === 'chorus' ? 1.1 : 0.82);
        const acc = s % 4 === 0 ? 1.12 : s % 2 === 0 ? 0.94 : 0.84;
        fmPluck(M, sr, N, midi, T(bt + s * 0.25), decay * 4.6, gain * acc, {
          ratio: 2, idx: idx, decay: decay, idxSus: 0.03, pan: pan, rev: rev, dly: dly,
        });
      }
      if (t === 'chorus') { // glassy octave sparkle on the off-beat quarters
        for (let k = 0; k < 4; k++) {
          const midi = arr[(k * 2 + 1) % arr.length] + 12;
          fmPluck(M, sr, N, midi, T(bt + k + 0.5), 0.5, 0.022, { ratio: 2, idx: 0.24, decay: 0.22, pan: k % 2 ? -0.5 : 0.5, rev: 0.55, dly: 0.5 });
        }
      }
    }

    // ---- Lead synth melodies (D minor scale degrees, 2-bar phrases)
    const V_A = [[0, 0, 1], [2, 1, 0.5], [4, 1.5, 0.5], [3, 2, 1], [2, 3, 0.75], [5, 4, 1.5], [4, 5.5, 0.5], [2, 6, 1], [0, 7, 0.8]];
    const V_B = [[4, 0, 0.75], [5, 0.75, 0.5], [6, 1.25, 0.75], [7, 2, 1.5], [6, 3.5, 0.5], [3, 4, 1], [1, 5, 0.5], [3, 5.5, 0.5], [4, 6, 1], [3, 7, 0.8]];
    const PRE = [[5, 0, 0.5], [5, 0.5, 0.5], [7, 1, 0.75], [6, 1.75, 0.5], [5, 2.25, 0.75], [4, 3, 0.75], [3, 4, 0.5], [4, 4.5, 0.5], [6, 5, 0.75], [7, 5.75, 0.75], [8, 6.5, 1.2]];
    const C1 = [[4, 0, 0.5], [7, 0.5, 1], [9, 1.5, 0.75], [8, 2.25, 0.75], [7, 3, 0.9], [5, 4, 0.75], [7, 4.75, 0.5], [6, 5.25, 0.75], [5, 6, 0.6], [4, 6.6, 0.5], [2, 7.1, 0.8]];
    const C2 = [[6, 0, 1], [9, 1, 1.5], [8, 2.5, 0.5], [6, 3, 0.75], [4, 3.75, 0.25], [3, 4, 1], [6, 5, 0.75], [8, 5.75, 0.5], [7, 6.25, 0.75], [6, 7, 0.9]];
    const C3 = [[7, 0, 1], [9, 1, 0.5], [8, 1.5, 0.5], [7, 2, 0.75], [6, 2.75, 0.5], [4, 3.25, 0.75], [5, 4, 1], [6, 5, 0.5], [7, 5.5, 0.75], [7, 6.25, 0.75], [5, 7, 0.9]];
    const BR1 = [[7, 0, 1.5], [6, 1.5, 0.5], [4, 2, 1.5], [2, 3.5, 0.5], [3, 4, 1], [5, 5, 0.75], [7, 5.75, 0.75], [6, 6.5, 0.5], [5, 7, 0.9]];
    const BR2 = [[5, 0, 1], [6, 1, 0.5], [7, 1.5, 1], [9, 2.5, 0.75], [5, 3.25, 0.75], [3, 4, 0.5], [4, 4.5, 0.5], [6, 5, 0.75], [7, 5.75, 0.75], [8, 6.5, 1.3]];
    const INTRO_M = [[7, 0, 1], [9, 1, 0.5], [8, 1.5, 0.5], [7, 2, 1], [6, 3, 0.75], [5, 4, 1], [6, 5, 0.5], [7, 5.5, 0.75], [9, 6.25, 0.75], [5, 7, 0.85]];
    const OUT_M = [[6, 0, 1], [9, 1, 1.5], [8, 2.5, 0.5], [6, 3, 0.9], [7, 4, 1], [6, 5, 0.6], [4, 5.6, 0.8], [2, 6.4, 0.8], [0, 7.2, 0.8]];
    const stV = { base: base, att: 0.016, rel: 0.16, dec: 0.26, gate: 0.93, vibDepth: 0.0048, vibDelay: 0.2, slide: 0.04, rev: 0.36, dly: 0.36 };
    if (introBars >= 1) {
      const a = Math.min(introBars * 2, 2); // only play 2 bars of the motif within intro
      playSawPhrase(M, P, INTRO_M.filter((e) => e[1] < a * 4), 0, 0.098, { ...stV, dec: 0.3, rev: 0.44, dly: 0.52, gate: 0.97 }, null);
    }
    for (let li = 0; li < nLines; li++) {
      const t = P.sections[li], bar = P.lineBar + li * perBars, beat = bar * 4, idx = Math.floor(loc[bar] / perBars);
      if (t === 'verse') playSawPhrase(M, P, idx % 2 ? V_B : V_A, beat, 0.108, stV, null);
      else if (t === 'pre') playSawPhrase(M, P, PRE, beat, 0.118, { ...stV, rev: 0.38, dly: 0.38 }, null);
      else if (t === 'chorus') {
        const phr = [C1, C2, C3, C2][idx % 4];
        playSawPhrase(M, P, phr, beat, 0.155, { ...stV, dec: 0.21, rev: 0.34, dly: 0.34 }, null);
        // bell doubling an octave above the hook (classic 80s sparkle)
        for (let k = 0; k < phr.length; k++) {
          const e = phr[k], m = degMidi(base + 12, S, e[0]);
          fmPluck(M, sr, N, m, T(beat + e[1]), Math.max(0.4, e[2] * spb * 2.2), 0.026, {
            ratio: 2, idx: 0.3, decay: 0.2, pan: k % 2 ? 0.36 : -0.36, rev: 0.5, dly: 0.5,
          });
        }
      } else if (t === 'bridge') playSawPhrase(M, P, idx % 2 ? BR2 : BR1, beat, 0.104, { ...stV, dec: 0.3, gate: 0.95, rev: 0.46, dly: 0.46 }, null);
      else if (t === 'outro') playSawPhrase(M, P, OUT_M, beat, 0.104, { base: base, att: 0.022, rel: 0.32, dec: 0.34, gate: 0.97, vibDepth: 0.005, vibDelay: 0.24, slide: 0.05, rev: 0.5, dly: 0.46 }, null);
    }

    // ---- Drums (TR-style synthetic kit)
    const introKickFrom = Math.max(0, introBars - 2);
    for (let b = 0; b < nB; b++) {
      const t = ty[b], bt = b * 4, lastInLine = inL[b] === perBars - 1;
      const lineIdx = Math.floor((b - P.lineBar) / perBars);
      if (t === 'intro') {
        if (b < introKickFrom) continue;
        for (let k = 0; k < 4; k++) kick(M, sr, N, T(bt + k), 0.38, { f0: 128, f1: 47, drop: 0.04, decay: 0.2, click: 0.18, rev: 0.035 });
        for (let e = 0; e < 8; e++) hat(M, sr, N, T(bt + e * 0.5), e % 2 ? 0.042 : 0.026, { decay: e % 2 ? 0.045 : 0.026, pan: 0.14, rev: 0.05 });
        if (b === introBars - 1) for (let k = 0; k < 4; k++) snare(M, sr, N, T(bt + 3 + k * 0.25), 0.055 + k * 0.028, { decay: 0.08, clap: false, rev: 0.2 });
      } else if (t === 'verse') {
        for (let k = 0; k < 4; k++) kick(M, sr, N, T(bt + k), 0.41, { f0: 128, f1: 47, drop: 0.04, decay: 0.2, click: 0.18, rev: 0.03 });
        snare(M, sr, N, T(bt + 1), 0.205, { decay: 0.14, clap: true, rev: 0.22, tone: 185 });
        snare(M, sr, N, T(bt + 3), 0.215, { decay: 0.15, clap: true, rev: 0.24, tone: 185 });
        for (let e = 0; e < 8; e++) hat(M, sr, N, T(bt + e * 0.5), e % 2 ? 0.046 : 0.028, { decay: e % 2 ? 0.042 : 0.025, pan: 0.14, rev: 0.04 });
        if (lastInLine) {
          hat(M, sr, N, T(bt + 3.75), 0.024, { decay: 0.025, pan: 0.14 });
          for (let k = 0; k < 4; k++) perc(M, sr, N, T(bt + 3 + k * 0.25), 0.09 + k * 0.02, { f0: 165 - k * 24, startMul: 1.35, drop: 0.04, decay: 0.13, h2: 0.22, click: 0.05, pan: k % 2 ? 0.28 : -0.28, rev: 0.2 });
        }
      } else if (t === 'pre') {
        for (let k = 0; k < 4; k++) kick(M, sr, N, T(bt + k), 0.42, { f0: 130, f1: 47, drop: 0.04, decay: 0.2, click: 0.19 });
        snare(M, sr, N, T(bt + 1), 0.21, { decay: 0.14, clap: true, rev: 0.22, tone: 188 });
        snare(M, sr, N, T(bt + 3), 0.22, { decay: 0.15, clap: true, rev: 0.24, tone: 188 });
        for (let s = 0; s < 16; s++) {
          if (s % 4 === 2) hat(M, sr, N, T(bt + s * 0.25), 0.04, { decay: 0.06, pan: 0.14, rev: 0.04 });
          else hat(M, sr, N, T(bt + s * 0.25), s % 2 ? 0.018 : 0.03, { decay: 0.022, pan: 0.14 });
        }
        if (lastInLine) for (let k = 0; k < 8; k++) snare(M, sr, N, T(bt + 2 + k * 0.25), 0.035 + k * 0.016, { decay: 0.07, clap: false, rev: 0.2 });
      } else if (t === 'chorus') {
        for (let k = 0; k < 4; k++) kick(M, sr, N, T(bt + k), 0.455, { f0: 132, f1: 46, drop: 0.042, decay: 0.21, click: 0.2, rev: 0.03 });
        snare(M, sr, N, T(bt + 1), 0.235, { decay: 0.155, clap: true, rev: 0.26, tone: 190 });
        snare(M, sr, N, T(bt + 3), 0.25, { decay: 0.16, clap: true, rev: 0.27, tone: 190 });
        for (let s = 0; s < 16; s++) {
          if (s % 4 === 0) hat(M, sr, N, T(bt + s * 0.25), 0.036, { decay: 0.025, pan: 0.12, rev: 0.03 });
          else if (s % 4 === 2) hat(M, sr, N, T(bt + s * 0.25), 0.052, { decay: 0.105, pan: 0.16, rev: 0.08 });
          else hat(M, sr, N, T(bt + s * 0.25), s % 4 === 1 ? 0.016 : 0.022, { decay: 0.02, pan: 0.12 });
        }
        if (lastInLine && idxLineIsOdd(lineIdx, P)) {
          for (let k = 0; k < 4; k++) perc(M, sr, N, T(bt + 3 + k * 0.25), 0.15 + k * 0.015, { f0: 168 - k * 26, startMul: 1.38, drop: 0.04, decay: 0.15, h2: 0.24, click: 0.06, pan: k % 2 ? 0.3 : -0.3, rev: 0.22 });
        }
      } else if (t === 'bridge') {
        const buildBar = lastInLine && (loc[b] >= P.secBuildFrom);
        kick(M, sr, N, T(bt), 0.29, { f0: 120, f1: 47, drop: 0.045, decay: 0.21, click: 0.14 });
        kick(M, sr, N, T(bt + 2.5), 0.25, { f0: 118, f1: 47, drop: 0.045, decay: 0.2, click: 0.12 });
        if (buildBar) { kick(M, sr, N, T(bt + 1), 0.26, { f0: 120, f1: 47 }); kick(M, sr, N, T(bt + 3), 0.27, { f0: 120, f1: 47 }); }
        snare(M, sr, N, T(bt + 3), 0.105, { decay: 0.12, clap: true, rev: 0.3, tone: 180 });
        for (let e = 0; e < 8; e++) hat(M, sr, N, T(bt + e * 0.5), e % 2 ? 0.03 : 0.02, { decay: e % 2 ? 0.05 : 0.025, pan: 0.14, rev: 0.06 });
        perc(M, sr, N, T(bt + 1), 0.055, { f0: 420, startMul: 1.04, drop: 0.008, decay: 0.035, h2: 0.18, click: 0.05, pan: -0.22, rev: 0.2 });
        perc(M, sr, N, T(bt + 3.5), 0.05, { f0: 460, startMul: 1.04, drop: 0.008, decay: 0.035, h2: 0.18, click: 0.05, pan: 0.22, rev: 0.2 });
        if (buildBar) for (let k = 0; k < 8; k++) snare(M, sr, N, T(bt + 2 + k * 0.25), 0.035 + k * 0.02, { decay: 0.065, clap: false, rev: 0.24 });
      } else if (t === 'outro') {
        if (b === outroBar && outroBar < nB) {
          kick(M, sr, N, T(bt), 0.27, { f0: 118, f1: 46, drop: 0.05, decay: 0.24, click: 0.1, rev: 0.08 });
          hat(M, sr, N, T(bt + 2), 0.026, { decay: 0.16, pan: 0.15, rev: 0.12 });
        }
      }
    }

    // ---- FX: neon rain bed, risers into chorus, noise crashes on chorus starts
    ambience(M, sr, N, 0.024, { rain: 0.22, lfoRate: 0.055, rev: 0.32 });
    if (introBars >= 1) riser(M, sr, N, T(introBars * 4 - 2), 2 * spb, 0.05, { rev: 0.4 });
    for (let li = 0; li < nLines; li++) {
      const t = P.sections[li], bar = P.lineBar + li * perBars;
      if (t === 'pre') {
        riser(M, sr, N, T((bar + perBars - 1) * 4 + 2), 2 * spb, 0.062, { rev: 0.42 });
      } else if (t === 'chorus') {
        const t0 = T(bar * 4);
        hat(M, sr, N, t0, 0.032, { decay: 0.55, pan: -0.2, rev: 0.65 });
        hat(M, sr, N, t0 + 17, 0.026, { decay: 0.5, pan: 0.3, rev: 0.65 });
      } else if (t === 'bridge' && li === nLines - 1) {
        riser(M, sr, N, T((bar + perBars - 1) * 4 + 2), 2 * spb, 0.05, { rev: 0.42 });
      }
    }
  }
  // helper kept outside the hot loops: fills on every second chorus line
  let _secBuildCache = 0;
  function idxLineIsOdd(lineIdx, P) { return (lineIdx & 1) === 1; }

  // Shared 16-step tabla / dholak theka player for the desi genres.
  // Pattern chars: X = dayan+bayan accent, D/d = dayan accent/soft, B/b = bayan.
  function playTablaBar(M, sr, N, t0, sb, pat, gain, cfg) {
    for (let s = 0; s < 16; s++) {
      const ch = pat.charAt(s);
      if (ch === '.' || ch === ' ') continue;
      const t = t0 + Math.round(s * 0.25 * sb), up = ch === ch.toUpperCase();
      if (ch === 'D' || ch === 'd' || ch === 'X') {
        perc(M, sr, N, t, gain * cfg.dgain * (up ? 1 : 0.56), {
          f0: cfg.dayan, startMul: 1.13, drop: 0.012, decay: cfg.ddec, h2: 0.34, h3: 0.08,
          click: 0.13, pan: 0.16, rev: cfg.rev, clickBank: 'mid',
        });
      }
      if (ch === 'B' || ch === 'b' || ch === 'X') {
        perc(M, sr, N, t, gain * cfg.bgain * (up ? 1 : 0.58), {
          f0: cfg.bayan, startMul: 0.65, drop: 0.034, decay: cfg.bdec, h2: 0.16, h3: 0.035,
          click: 0.03, pan: -0.15, rev: cfg.rev, clickBank: 'mid',
        });
      }
    }
  }

  // =========================================================================
  // 7. Genre 2 - TAMIL BALLAD: "Nilavu Pesum" (G Mohanam, 92 BPM)
  //    Open/sus voicings, bansuri-veena hybrid lead with gamaka, twinkly
  //    santoor arps, melodic bass, soft kick + bayan/dayan + shaker + chimes.
  // =========================================================================
  function renderTamil(M, P) {
    const sr = P.sr, N = P.N, sb = P.sb, spb = P.spb, S = P.scale, base = P.base;
    const ch = P.chords, ty = P.types, inL = P.inLine, loc = P.local, nB = P.totalBars;
    const introBars = P.introBars, outroBar = P.outroBar, perBars = P.perBars, nLines = P.sections.length;
    const T = (beat) => Math.round(beat * sb);

    // ---- Warm pad with slow swell (plus quiet glass halo in chorus)
    for (let b = 0; b < nB; b++) {
      const c = ch[b], t = ty[b], t0 = T(b * 4);
      if (t === 'intro') padChord(M, sr, N, c.notes, t0, 4 * spb + 0.12, 0.14, { att: b === 0 ? 0.75 : 0.45, rel: 1.0, rev: 0.48, dly: 0.08, det: 0.0024, top: true });
      else if (t === 'verse') padChord(M, sr, N, c.notes, t0, 4 * spb + 0.08, 0.128, { att: 0.2, rel: 0.68, rev: 0.4, dly: 0.06, det: 0.0024 });
      else if (t === 'pre') padChord(M, sr, N, c.notes, t0, 4 * spb + 0.08, 0.134, { att: 0.16, rel: 0.6, rev: 0.42, dly: 0.07, det: 0.0024 });
      else if (t === 'chorus') {
        padChord(M, sr, N, c.notes, t0, 4 * spb + 0.08, 0.15, { att: 0.13, rel: 0.62, rev: 0.42, dly: 0.07, det: 0.0026, top: true });
        padChord(M, sr, N, c.notes.map((m) => m + 12), t0, 4 * spb + 0.1, 0.027, { tab: 'GLASS', att: 0.25, rel: 0.8, rev: 0.58, dly: 0.22, det: 0.004 });
      } else if (t === 'bridge') padChord(M, sr, N, c.notes, t0, 4 * spb + 0.15, 0.143, { att: 0.42, rel: 1.15, rev: 0.54, dly: 0.13, det: 0.0028, top: true });
      else padChord(M, sr, N, c.notes, t0, 4 * spb + 0.15, 0.136, { att: 0.35, rel: 1.45, rev: 0.56, dly: 0.15, det: 0.0028, top: true });
    }

    // ---- Melodic bass
    const BV = [[0, 0, 0.9], [1, 0, 0.45], [1.5, 7, 0.45], [2, 12, 0.85], [3, 7, 0.5], [3.5, 0, 0.4]];
    const BP = [[0, 0, 0.75], [0.75, 7, 0.4], [1.5, 12, 0.45], [2, 7, 0.75], [2.75, 0, 0.4], [3.25, 7, 0.4], [3.5, 12, 0.4]];
    const BC = [[0, 0, 0.65], [0.75, 0, 0.38], [1.5, 7, 0.42], [2, 12, 0.8], [2.75, 7, 0.38], [3.25, 0, 0.42], [3.75, 7, 0.32]];
    for (let b = 0; b < nB; b++) {
      const c = ch[b], t = ty[b], bt = b * 4;
      let seq = BV, g = 0.265, gate = 0.9;
      if (t === 'intro') {
        if (b >= introBars - 2) { seq = [[0, 0, 1.7], [2, 7, 1.2], [3.25, 12, 0.55]]; g = 0.225; }
        else seq = null;
      } else if (t === 'verse') { seq = BV; g = 0.265; }
      else if (t === 'pre') { seq = BP; g = 0.28; }
      else if (t === 'chorus') { seq = BC; g = 0.30; }
      else if (t === 'bridge') { seq = [[0, 0, 1.8], [2.5, 7, 1.3], [3.5, 12, 0.45]]; g = 0.235; gate = 0.97; }
      else { seq = (b === nB - 1) ? [[0, 0, 3.6]] : [[0, 0, 1.8], [2, 7, 1.7]]; g = 0.22; gate = 0.97; }
      if (seq) for (let q = 0; q < seq.length; q++) {
        const e = seq[q];
        bassNote(M, sr, N, c.bass + e[1], T(bt + e[0]), e[2] * spb * gate, g, { dec: 0.14, sub: 1, rev: 0.03 });
      }
    }

    // ---- Twinkly santoor / veena pluck arpeggios + soft root plucks
    const arpSeq = [0, 2, 1, 3, 2, 4, 3, 2, 0, 1, 2, 3, 4, 3, 2, 1];
    const arpSeq8 = [0, 2, 1, 3, 2, 4, 3, 1];
    for (let b = 0; b < nB; b++) {
      const c = ch[b], t = ty[b], bt = b * 4, arr = c.notes.slice(1).map((m) => m + 12);
      let stepMod = 2, gain = 0.042, decay = 0.16, idx = 0.28, rev = 0.44, dly = 0.38;
      if (t === 'intro') { stepMod = 2; gain = 0.05; decay = 0.19; rev = 0.48; dly = 0.42; }
      else if (t === 'verse') { stepMod = 2; gain = 0.04; decay = 0.15; dly = 0.36; }
      else if (t === 'pre') { stepMod = 1; gain = 0.044; decay = 0.13; dly = 0.38; }
      else if (t === 'chorus') { stepMod = 1; gain = 0.054; decay = 0.13; idx = 0.31; rev = 0.44; dly = 0.4; }
      else if (t === 'bridge') { stepMod = 2; gain = 0.052; decay = 0.25; rev = 0.58; dly = 0.48; }
      else { stepMod = (b === nB - 1) ? 4 : 2; gain = 0.048; decay = 0.26; rev = 0.56; dly = 0.46; }
      for (let s = 0; s < 16; s += stepMod) {
        const idx2 = stepMod === 1 ? arpSeq[s] : arpSeq8[(s / stepMod) | 0];
        const midi = arr[idx2 % arr.length];
        fmPluck(M, sr, N, midi, T(bt + s * 0.25), decay * 4.8, gain * (s % 4 === 0 ? 1.08 : 0.9), {
          ratio: 2, idx: idx, decay: decay, idxSus: 0.035, pan: (s % 2 ? 0.34 : -0.34), rev: rev, dly: dly,
        });
      }
      // sparse veena-like root/fifth plucks add organic pluck body
      if (t === 'verse' || t === 'pre' || t === 'chorus') {
        const g2 = t === 'chorus' ? 0.068 : 0.058, ln = c.notes.length;
        fmPluck(M, sr, N, c.notes[0], T(bt), 1.3, g2, { ratio: 1.5, idx: 0.2, decay: 0.42, idxSus: 0.04, pan: -0.12, rev: 0.34, dly: 0.18 });
        fmPluck(M, sr, N, c.notes[Math.min(2, ln - 1)], T(bt + 2.5), 1.1, g2 * 0.8, { ratio: 1.5, idx: 0.18, decay: 0.38, idxSus: 0.04, pan: 0.16, rev: 0.34, dly: 0.2 });
      }
    }

    // ---- Expressive flute/veena lead (G Mohanam, 2-bar phrases with meend)
    const V1 = [[3, 0, 1], [4, 1, 0.5], [3, 1.5, 0.5], [2, 2, 1.25], [1, 3.25, 0.5], [1, 3.75, 0.75], [3, 4, 1], [4, 5, 0.75], [3, 5.75, 0.5], [2, 6.25, 0.75], [1, 7, 0.9]];
    const V2 = [[2, 0, 1.25], [4, 1.25, 0.75], [3, 2, 1], [2, 3, 0.5], [1, 3.5, 0.4], [1, 4, 1], [2, 5, 0.5], [3, 5.5, 0.75], [4, 6.25, 0.75], [1, 7, 0.9]];
    const V3 = [[0, 0, 0.5], [1, 0.5, 0.25], [2, 0.75, 0.75], [3, 1.5, 0.5], [4, 2, 1.25], [3, 3.25, 0.75], [3, 4, 0.75], [4, 4.75, 0.5], [5, 5.25, 0.75], [4, 6, 1], [3, 7, 1]];
    const V4 = [[5, 0, 0.75], [4, 0.75, 0.75], [3, 1.5, 0.75], [2, 2.25, 0.75], [4, 3, 1], [4, 4, 0.75], [3, 4.75, 0.5], [2, 5.25, 0.75], [1, 6, 0.75], [1, 6.75, 0.5], [2, 7.25, 0.75]];
    const PRE = [[2, 0, 0.5], [3, 0.5, 0.5], [4, 1, 0.75], [3, 1.75, 0.5], [2, 2.25, 0.75], [1, 3, 0.75], [1, 4, 0.5], [2, 4.5, 0.5], [3, 5, 0.75], [4, 5.75, 0.75], [5, 6.5, 1.3]];
    const C1 = [[5, 0, 1], [4, 1, 0.5], [3, 1.5, 0.5], [4, 2, 0.75], [5, 2.75, 0.75], [6, 3.5, 0.5], [5, 4, 0.75], [4, 4.75, 0.75], [3, 5.5, 0.5], [2, 6, 0.75], [1, 6.75, 0.4], [3, 7.15, 0.75]];
    const C2 = [[4, 0, 1.25], [5, 1.25, 0.75], [6, 2, 0.5], [5, 2.5, 0.75], [4, 3.25, 0.75], [4, 4, 0.5], [3, 4.5, 0.5], [2, 5, 0.75], [3, 5.75, 0.75], [1, 6.5, 1.3]];
    const C3 = [[3, 0, 0.5], [4, 0.5, 0.5], [5, 1, 1], [6, 2, 0.75], [5, 2.75, 0.75], [4, 3.5, 0.5], [3, 4, 1], [4, 5, 0.5], [5, 5.5, 0.75], [6, 6.25, 0.75], [5, 7, 0.9]];
    const C4 = [[5, 0, 1], [6, 1, 0.5], [5, 1.5, 0.5], [4, 2, 1], [3, 3, 0.5], [2, 3.5, 0.5], [4, 4, 0.75], [3, 4.75, 0.5], [2, 5.25, 0.75], [3, 6, 0.5], [1, 6.5, 1.0]];
    const BR1 = [[4, 0, 1.5], [3, 1.5, 0.5], [2, 2, 1.25], [1, 3.25, 0.5], [2, 3.75, 0.6], [0, 4, 1], [1, 5, 0.5], [2, 5.5, 0.75], [3, 6.25, 0.75], [4, 7, 1]];
    const BR2 = [[4, 0, 1], [3, 1, 0.5], [2, 1.5, 0.5], [3, 2, 0.75], [4, 2.75, 0.75], [5, 3.5, 0.5], [3, 4, 1], [2, 5, 0.5], [1, 5.5, 0.75], [2, 6.25, 0.5], [3, 6.75, 1.1]];
    const INTRO = [[0, 0, 0.75], [1, 0.75, 0.25], [2, 1, 0.75], [3, 1.75, 0.75], [4, 2.5, 1.25], [3, 3.75, 0.5], [2, 4, 1], [1, 5, 0.5], [2, 5.5, 0.5], [3, 6, 1], [1, 7, 0.8]];
    const OUT = [[3, 0, 0.75], [4, 0.75, 0.5], [3, 1.25, 0.75], [2, 2, 1], [1, 3, 0.9], [0, 4, 1.5], [1, 5.5, 0.5], [2, 6, 0.75], [0, 6.75, 1.2]];
    const st = { base: base, att: 0.045, rel: 0.22, vibDepth: 0.012, vibRate: 5.2, vibDelay: 0.16, breath: 0.03, air: 0.028, reed: 0.22, rev: 0.46, dly: 0.34, slide: 0.06, scoop: true, scoopSlide: 0.09, gate: 0.95 };
    if (introBars >= 1) {
      const beats = Math.min(introBars * 4, 8);
      playWindPhrase(M, P, INTRO.filter((e) => e[1] < beats), 0, 0.098, { ...st, rev: 0.5, dly: 0.42 }, null);
    }
    for (let li = 0; li < nLines; li++) {
      const t = P.sections[li], bar = P.lineBar + li * perBars, beat = bar * 4, idx = Math.floor(loc[bar] / perBars);
      if (t === 'verse') playWindPhrase(M, P, [V1, V2, V3, V4][idx % 4], beat, 0.118, st, null);
      else if (t === 'pre') playWindPhrase(M, P, PRE, beat, 0.128, { ...st, dly: 0.36 }, null);
      else if (t === 'chorus') playWindPhrase(M, P, [C1, C2, C3, C4][idx % 4], beat, 0.15, { ...st, vibDepth: 0.013, rev: 0.45, dly: 0.35 }, null);
      else if (t === 'bridge') playWindPhrase(M, P, idx % 2 ? BR2 : BR1, beat, 0.108, { ...st, vibDepth: 0.014, rev: 0.56, dly: 0.44 }, null);
      else if (t === 'outro') playWindPhrase(M, P, OUT.filter((e) => e[1] < (outroBarEnd(P) - bar) * 4), beat, 0.104, { ...st, rev: 0.55, dly: 0.42, vibDepth: 0.013 }, null);
    }

    // ---- Percussion: soft kick 1/3, bayan+dayan theka, 16th shaker, ghatam tick
    const tabCfg = { dayan: 392, bayan: 98, dgain: 1.0, bgain: 0.9, ddec: 0.12, bdec: 0.24, rev: 0.25 };
    const tpV = ['X...d...D...d.D.', 'X..d..D...d.D.d.'];
    for (let b = 0; b < nB; b++) {
      const t = ty[b], bt = b * 4, t0 = T(bt);
      let pat = null, tg = 0, kicks = [], kg = 0.3, sh = false, ghat = null;
      if (t === 'intro') {
        if (b >= introBars - 2) {
          pat = b === introBars - 2 ? 'X.......d.......' : 'X...d...D...d...'; tg = 0.045;
          kicks = [0, 2]; kg = 0.24; sh = true;
        }
      } else if (t === 'verse') {
        pat = tpV[b % 2]; tg = 0.062; kicks = [0, 2, 3.5]; kg = 0.3; if (inL[b] === perBars - 1) kicks.push(1.5); sh = true;
        ghat = b % 2 ? [6, 14] : [10, 14];
      } else if (t === 'pre') {
        pat = 'X..dD..dX..dD.d.'; tg = 0.07; kicks = [0, 2, 3.5]; kg = 0.32; sh = true; ghat = [2, 6, 10, 14];
      } else if (t === 'chorus') {
        pat = 'X..dD..dX.ddD.dD'; tg = 0.086; kicks = [0, 2, 3.5]; kg = 0.35; sh = true; ghat = [2, 6, 10, 14];
        if (inL[b] === perBars - 1) kicks.push(1.75);
      } else if (t === 'bridge') {
        pat = 'X.......d...D...'; tg = 0.058; kicks = [0]; kg = 0.24; sh = true;
      } else {
        pat = b === nB - 1 ? 'X...............' : 'X.......d.......'; tg = 0.05;
        kicks = b === outroBar ? [0] : []; kg = 0.21; sh = (b < nB - 1);
      }
      if (pat) playTablaBar(M, sr, N, t0, sb, pat, tg, { ...tabCfg, ddec: t === 'chorus' ? 0.115 : 0.125, bdec: t === 'chorus' ? 0.22 : 0.245 });
      for (let k = 0; k < kicks.length; k++) {
        const kb = kicks[k], gg = kg * (kb === 3.5 && t !== 'intro' ? 0.62 : 1);
        kick(M, sr, N, T(bt + kb), gg, { f0: 96, f1: 47, drop: 0.052, decay: 0.23, click: 0.05, rev: 0.04 });
      }
      if (sh) {
        const lastBar = b === nB - 1;
        const step = (lastBar && t === 'outro') ? 4 : (t === 'bridge' || t === 'outro' || (t === 'intro' && b < introBars - 1) ? 2 : 1);
        for (let s = 0; s < 16; s += step) {
          const off = (s % 4 === 2), g = (t === 'chorus' ? (off ? 0.032 : 0.015) : t === 'verse' || t === 'pre' ? (off ? 0.027 : 0.012) : 0.018);
          hat(M, sr, N, T(bt + s * 0.25), g, { decay: off ? 0.05 : 0.032, pan: 0.26, rev: 0.05, att: 0.001, stride: 1 });
        }
      }
      if (ghat) for (let q = 0; q < ghat.length; q++) {
        perc(M, sr, N, T(bt + ghat[q] * 0.25), t === 'chorus' ? 0.043 : 0.032, {
          f0: 360 + (q % 2) * 28, startMul: 1.16, drop: 0.01, decay: 0.045, h2: 0.22, h3: 0.06, click: 0.24, pan: 0.2, rev: 0.22, clickBank: 'mid',
        });
      }
    }

    // ---- Chimes, night ambience, riser into chorus
    const chime = (beat, deg, g, pan) => bell(M, sr, N, degMidi(base + 12, S, deg), T(beat), g, { ratio: 2.76, idx: 0.2, decay: 0.9, pan: pan, rev: 0.6, dly: 0.42 });
    if (introBars >= 1) { chime(0, 4, 0.032, -0.25); if (introBars >= 2) chime(2.5, 5, 0.026, 0.3); if (introBars >= 3) chime(8, 3, 0.026, 0.2); }
    for (let li = 0; li < nLines; li++) {
      const t = P.sections[li], bar = P.lineBar + li * perBars, beat = bar * 4;
      if (t === 'chorus') { chime(beat, 5, 0.026, -0.28); chime(beat + 2.5, 4, 0.022, 0.3); chime(beat + 5, 3, 0.02, -0.18); }
      else if (t === 'pre') riser(M, sr, N, T((bar + perBars - 1) * 4 + 2), 2 * spb, 0.042, { rev: 0.5 });
      else if (t === 'bridge' && li === nLines - 1) riser(M, sr, N, T((bar + perBars - 1) * 4 + 2), 2 * spb, 0.036, { rev: 0.5 });
      else if (t === 'outro' && li === 0) { chime(beat, 4, 0.026, -0.2); chime(beat + 2, 2, 0.022, 0.25); }
    }
    // gentle veena/santoor pickup on pre-chorus top
    ambience(M, sr, N, 0.026, { rain: 0.36, lfoRate: 0.06, lfoPhase: 1.1, rev: 0.35 });
  }
  function outroBarEnd(P) { return P.totalBars - P.outroBar; }

  // =========================================================================
  // 8. Genre 3 - HINDI INDIE POP: "Barish Ke Rang" (A Kirwani, 100 BPM)
  //    Karplus-Strong monsoon guitar strums, harmonium reed + pad, bouncy bass,
  //    flute hook, soft kit with tabla/dholak, shakers, claps and rain bed.
  // =========================================================================
  function renderHindiPop(M, P) {
    const sr = P.sr, N = P.N, sb = P.sb, spb = P.spb, S = P.scale, base = P.base;
    const ch = P.chords, ty = P.types, inL = P.inLine, loc = P.local, nB = P.totalBars;
    const introBars = P.introBars, outroBar = P.outroBar, perBars = P.perBars, nLines = P.sections.length;
    const T = (beat) => Math.round(beat * sb);

    // ---- Pad + harmonium-style reed layer
    for (let b = 0; b < nB; b++) {
      const c = ch[b], t = ty[b], t0 = T(b * 4);
      if (t === 'intro') {
        padChord(M, sr, N, c.notes, t0, 4 * spb + 0.06, 0.125, { att: b === 0 ? 0.6 : 0.32, rel: 0.85, rev: 0.42, dly: 0.07, det: 0.0025, top: true });
        if (b >= 1) padChord(M, sr, N, c.notes, t0, 4 * spb + 0.02, 0.05, { tab: 'REED', att: 0.12, rel: 0.4, rev: 0.3, dly: 0.04, det: 0.002, top: true });
      } else if (t === 'verse') {
        padChord(M, sr, N, c.notes, t0, 4 * spb + 0.03, 0.105, { att: 0.09, rel: 0.4, rev: 0.33, dly: 0.04, pump: 0.1, beatSec: spb, det: 0.0024 });
        padChord(M, sr, N, c.notes, t0, 4 * spb + 0.01, 0.06, { tab: 'REED', att: 0.07, rel: 0.34, rev: 0.28, dly: 0.03, det: 0.0018, top: true });
      } else if (t === 'pre') {
        padChord(M, sr, N, c.notes, t0, 4 * spb + 0.03, 0.112, { att: 0.08, rel: 0.36, rev: 0.34, dly: 0.04, pump: 0.13, beatSec: spb, det: 0.0024 });
        padChord(M, sr, N, c.notes, t0, 4 * spb + 0.01, 0.063, { tab: 'REED', att: 0.06, rel: 0.32, rev: 0.3, dly: 0.03, det: 0.0018, top: true });
      } else if (t === 'chorus') {
        padChord(M, sr, N, c.notes, t0, 4 * spb + 0.03, 0.128, { att: 0.07, rel: 0.36, rev: 0.36, dly: 0.05, pump: 0.15, beatSec: spb, top: true });
        padChord(M, sr, N, c.notes, t0, 4 * spb + 0.01, 0.072, { tab: 'REED', att: 0.055, rel: 0.32, rev: 0.3, dly: 0.04, det: 0.0018, top: true });
        padChord(M, sr, N, c.notes.map((m) => m + 12), t0, 4 * spb + 0.06, 0.021, { tab: 'GLASS', att: 0.2, rel: 0.6, rev: 0.5, dly: 0.18, det: 0.004 });
      } else if (t === 'bridge') {
        padChord(M, sr, N, c.notes, t0, 4 * spb + 0.1, 0.122, { att: 0.28, rel: 0.9, rev: 0.48, dly: 0.1, det: 0.0026, top: true });
        padChord(M, sr, N, c.notes, t0, 4 * spb + 0.04, 0.05, { tab: 'REED', att: 0.16, rel: 0.55, rev: 0.4, dly: 0.08, det: 0.002, top: true });
      } else {
        padChord(M, sr, N, c.notes, t0, 4 * spb + 0.1, 0.116, { att: 0.26, rel: 1.35, rev: 0.5, dly: 0.1, det: 0.0026, top: true });
        padChord(M, sr, N, c.notes, t0, 4 * spb + 0.04, 0.054, { tab: 'REED', att: 0.15, rel: 0.7, rev: 0.42, dly: 0.08, det: 0.002, top: true });
      }
    }

    // ---- Acoustic guitar: Karplus-Strong strums (D DU UDU groove)
    const STR_8 = [[0, 1, 1], [0.5, 1, 0.72], [1, -1, 0.82], [1.5, -1, 0.7], [2, 1, 0.95], [2.5, -1, 0.78], [3, 1, 0.88], [3.5, -1, 0.85]];
    const STR_INTRO = [[0, 1, 0.95], [0.5, -1, 0.7], [1.5, 1, 0.82], [2, 1, 0.9], [2.5, -1, 0.68], [3.5, -1, 0.76]];
    const STR_CH = [[0, 1, 1], [0.5, -1, 0.8], [0.75, -1, 0.42], [1, 1, 0.86], [1.5, -1, 0.72], [2, 1, 0.98], [2.5, -1, 0.82], [2.75, -1, 0.45], [3, 1, 0.9], [3.5, -1, 0.86]];
    const STR_BR = [[0, 1, 0.9], [1.5, -1, 0.7], [2.5, 1, 0.8]];
    const STR_OUT = [[0, 1, 0.95], [0.5, 1, 0.68], [1, -1, 0.78], [1.5, -1, 0.66], [2, 1, 0.88], [2.5, -1, 0.72]];
    function strum(c, bt, ev, g, t60, ring) {
      const down = ev[1] > 0, notes = c.notes, idxs = [];
      if (down) for (let k = 0; k < notes.length; k++) idxs.push(k);
      else for (let k = notes.length - 1; k >= Math.max(0, notes.length - 3); k--) idxs.push(k);
      const stagger = (down ? 0.011 : 0.008) * sr;
      const tBase = T(bt + ev[0]);
      for (let q = 0; q < idxs.length; q++) {
        const m = notes[idxs[q]];
        // up-strums hit the top strings a touch softer; down strums accent low strings
        const gn = g * ev[2] * (down ? (q === 0 ? 1.06 : 0.92) : 0.8) * (0.94 + 0.06 * ((q * 37 + m) % 5) / 4);
        ksNote(M, sr, N, m, tBase + Math.round(q * stagger), ring, gn, {
          t60: t60, bright: 0.56, damp: 0.5, pan: -0.17 + q * 0.035, rev: 0.28, dly: 0.1,
        });
      }
    }
    for (let b = 0; b < nB; b++) {
      const c = ch[b], t = ty[b], bt = b * 4;
      if (t === 'intro') strumAll(c, bt, STR_INTRO, b >= introBars - 2 ? 0.062 : 0.054, 0.32, 0.52);
      else if (t === 'verse') strumAll(c, bt, STR_8, 0.061, 0.3, 0.5);
      else if (t === 'pre') strumAll(c, bt, STR_8, 0.066, 0.32, 0.5);
      else if (t === 'chorus') strumAll(c, bt, STR_CH, 0.07, 0.33, 0.5);
      else if (t === 'bridge') strumAll(c, bt, STR_BR, 0.062, 0.42, 0.62);
      else strumAll(c, bt, b === nB - 1 ? STR_BR : STR_OUT, 0.058, 0.36, 0.6);
    }
    function strumAll(c, bt, pat, g, t60, ring) { for (let q = 0; q < pat.length; q++) strum(c, bt, pat[q], g, t60, ring); }

    // ---- Bouncy bass
    const BV = [[0, 0, 0.7], [0.75, 0, 0.38], [1.5, 7, 0.4], [2, 0, 0.65], [2.75, 12, 0.35], [3.25, 7, 0.4], [3.5, 0, 0.4]];
    const BP = [[0, 0, 0.42], [0.5, 0, 0.42], [1, 12, 0.42], [1.5, 0, 0.42], [2, 7, 0.42], [2.5, 0, 0.42], [3, 12, 0.42], [3.5, 7, 0.42]];
    const BC = [[0, 0, 0.6], [0.75, 0, 0.35], [1.5, 7, 0.4], [2, 12, 0.55], [2.5, 0, 0.35], [3, 7, 0.45], [3.5, 12, 0.35], [3.75, 7, 0.25]];
    for (let b = 0; b < nB; b++) {
      const c = ch[b], t = ty[b], bt = b * 4;
      let seq, g, gate = 0.88;
      if (t === 'intro') { seq = b >= introBars - 2 ? [[0, 0, 1.3], [1.5, 7, 0.45], [2, 0, 1.0], [3.25, 7, 0.45], [3.5, 12, 0.4]] : null; g = 0.235; }
      else if (t === 'verse') { seq = BV; g = 0.265; }
      else if (t === 'pre') { seq = BP; g = 0.275; gate = 0.82; }
      else if (t === 'chorus') { seq = BC; g = 0.295; gate = 0.86; }
      else if (t === 'bridge') { seq = [[0, 0, 1.7], [2, 7, 0.85], [3, 12, 0.8]]; g = 0.235; gate = 0.95; }
      else { seq = b === nB - 1 ? [[0, 0, 3.6]] : [[0, 0, 1.6], [1.5, 7, 0.45], [2, 12, 0.9], [3, 7, 0.8]]; g = 0.225; gate = 0.94; }
      if (seq) for (let q = 0; q < seq.length; q++) {
        const e = seq[q];
        bassNote(M, sr, N, c.bass + e[1], T(bt + e[0]), e[2] * spb * gate, g, { dec: 0.12, rev: 0.025 });
      }
    }

    // ---- Flute-ish lead with monsoon hook (A Kirwani)
    const V1 = [[0, 0, 0.75], [1, 0.75, 0.25], [2, 1, 0.75], [1, 1.75, 0.5], [0, 2.25, 0.75], [-1, 3, 0.5], [0, 3.5, 0.5], [2, 4, 0.75], [3, 4.75, 0.5], [4, 5.25, 0.75], [3, 6, 0.5], [2, 6.5, 0.6], [1, 7.1, 0.7]];
    const V2 = [[1, 0, 0.5], [2, 0.5, 0.5], [3, 1, 1], [4, 2, 0.75], [3, 2.75, 0.5], [2, 3.25, 0.75], [1, 4, 0.75], [0, 4.75, 0.5], [-1, 5.25, 0.75], [0, 6, 0.5], [1, 6.5, 0.6], [-1, 7.1, 0.7]];
    const PRE = [[2, 0, 0.5], [3, 0.5, 0.5], [4, 1, 0.75], [5, 1.75, 0.5], [4, 2.25, 0.5], [3, 2.75, 0.5], [2, 3.25, 0.75], [1, 4, 0.5], [-1, 4.5, 0.5], [1, 5, 0.5], [3, 5.5, 0.75], [4, 6.25, 0.6], [3, 6.9, 0.5], [1, 7.4, 0.5]];
    const H1 = [[2, 0, 0.5], [4, 0.5, 0.5], [5, 1, 0.75], [4, 1.75, 0.5], [3, 2.25, 0.5], [2, 2.75, 0.5], [1, 3.25, 0.75], [3, 4, 0.5], [4, 4.5, 0.5], [5, 5, 0.5], [4, 5.5, 0.75], [3, 6.25, 0.5], [1, 6.75, 0.5], [-1, 7.25, 0.7]];
    const H2 = [[0, 0, 0.75], [1, 0.75, 0.25], [2, 1, 0.75], [3, 1.75, 0.5], [4, 2.25, 0.75], [3, 3, 0.5], [2, 3.5, 0.5], [1, 4, 0.5], [2, 4.5, 0.5], [3, 5, 0.5], [4, 5.5, 0.75], [5, 6.25, 0.5], [4, 6.75, 0.5], [2, 7.25, 0.75]];
    const BR1 = [[3, 0, 1.25], [4, 1.25, 0.5], [3, 1.75, 0.75], [2, 2.5, 0.5], [1, 3, 0.5], [0, 3.5, 0.5], [2, 4, 1], [3, 5, 0.5], [4, 5.5, 0.75], [5, 6.25, 0.75], [4, 7, 1]];
    const BR2 = [[2, 0, 0.75], [1, 0.75, 0.5], [0, 1.25, 1], [-1, 2.25, 0.5], [0, 2.75, 0.5], [1, 3.25, 0.75], [3, 4, 0.75], [4, 4.75, 0.75], [3, 5.5, 0.5], [1, 6, 0.5], [-1, 6.5, 0.5], [1, 7, 1]];
    const INTRO = [[0, 0, 0.75], [2, 0.75, 0.75], [4, 1.5, 0.75], [3, 2.25, 0.5], [2, 2.75, 0.5], [1, 3.25, 0.75], [2, 4, 0.75], [4, 4.75, 0.5], [5, 5.25, 0.75], [4, 6, 0.5], [3, 6.5, 0.5], [2, 7, 0.9]];
    const OUT = [[3, 0, 0.75], [2, 0.75, 0.5], [1, 1.25, 0.75], [0, 2, 1.25], [-1, 3.25, 0.5], [0, 4, 0.75], [1, 4.75, 0.5], [2, 5.25, 0.75], [0, 6, 1.8]];
    const st = { base: base, att: 0.038, rel: 0.17, vibDepth: 0.01, vibRate: 5.35, vibDelay: 0.15, breath: 0.042, air: 0.038, reed: 0.12, rev: 0.42, dly: 0.32, slide: 0.045, scoop: true, scoopSlide: 0.07, gate: 0.93 };
    if (introBars >= 1) {
      const beats = Math.min(introBars * 4, 8);
      playWindPhrase(M, P, INTRO.filter((e) => e[1] < beats), 0, 0.098, { ...st, rev: 0.48, dly: 0.42 }, null);
    }
    for (let li = 0; li < nLines; li++) {
      const t = P.sections[li], bar = P.lineBar + li * perBars, beat = bar * 4, idx = Math.floor(loc[bar] / perBars);
      if (t === 'verse') playWindPhrase(M, P, idx % 2 ? V2 : V1, beat, 0.11, st, null);
      else if (t === 'pre') playWindPhrase(M, P, PRE, beat, 0.12, { ...st, dly: 0.34 }, null);
      else if (t === 'chorus') playWindPhrase(M, P, idx % 2 ? H2 : H1, beat, 0.145, { ...st, vibDepth: 0.011, rev: 0.42, dly: 0.34 }, null);
      else if (t === 'bridge') playWindPhrase(M, P, idx % 2 ? BR2 : BR1, beat, 0.102, { ...st, rev: 0.52, dly: 0.42 }, null);
      else if (t === 'outro') playWindPhrase(M, P, OUT.filter((e) => e[1] < (P.totalBars - P.outroBar - (bar - P.outroBar)) * 4), beat, 0.10, { ...st, rev: 0.5, dly: 0.4 }, null);
    }

    // ---- Twinkly arps (intro / pre / chorus / bridge)
    const arpSeq = [0, 2, 1, 3, 2, 4, 3, 2, 0, 1, 2, 3, 4, 3, 2, 1], arp8 = [0, 2, 1, 3, 2, 4, 3, 1];
    for (let b = 0; b < nB; b++) {
      const c = ch[b], t = ty[b], bt = b * 4;
      if (t === 'verse') continue;
      const arr = c.notes.slice(1).map((m) => m + 12);
      const stepMod = (t === 'chorus' || t === 'pre') ? 1 : 2;
      const g = t === 'chorus' ? 0.041 : t === 'pre' ? 0.037 : t === 'intro' ? 0.04 : t === 'bridge' ? 0.038 : (b === nB - 1 ? 0.03 : 0.036);
      const dec = t === 'chorus' || t === 'pre' ? 0.13 : 0.19, idx = 0.25, rev = 0.46, dly = 0.42;
      if (t === 'outro' && b === nB - 1) continue;
      for (let s = 0; s < 16; s += stepMod) {
        const pi = stepMod === 1 ? arpSeq[s] : arp8[(s / stepMod) | 0];
        fmPluck(M, sr, N, arr[pi % arr.length], T(bt + s * 0.25), dec * 4.6, g * (s % 4 === 0 ? 1.08 : 0.9), {
          ratio: 2, idx: idx, decay: dec, idxSus: 0.03, pan: s % 2 ? 0.36 : -0.36, rev: rev, dly: dly,
        });
      }
    }

    // ---- Drums & percussion: soft kick, clap/snare, shakers, tabla
    const tabCfg = { dayan: 330, bayan: 110, dgain: 1.0, bgain: 0.85, ddec: 0.1, bdec: 0.2, rev: 0.2 };
    for (let b = 0; b < nB; b++) {
      const t = ty[b], bt = b * 4, lastInLine = inL[b] === perBars - 1;
      const lineIdx = Math.floor((b - P.lineBar) / perBars);
      const buildBar = t === 'bridge' && lastInLine && loc[b] >= P.secEnd.bridge;
      if (t === 'intro') {
        if (b >= introBars - 2) {
          kick(M, sr, N, T(bt), 0.28, { f0: 115, f1: 46, drop: 0.05, decay: 0.22, click: 0.1, rev: 0.03 });
          kick(M, sr, N, T(bt + 2), 0.27, { f0: 115, f1: 46, drop: 0.05, decay: 0.22, click: 0.1, rev: 0.03 });
          for (let e = 0; e < 8; e++) hat(M, sr, N, T(bt + e * 0.5), e % 2 ? 0.024 : 0.014, { decay: e % 2 ? 0.045 : 0.03, pan: 0.27, rev: 0.04, att: 0.001 });
          if (b === introBars - 1) playTablaBar(M, sr, N, T(bt), sb, '..d...D.....d...', 0.036, tabCfg);
        }
      } else if (t === 'verse') {
        for (let k = 0; k < 3; k++) kick(M, sr, N, T(bt + [0, 2, 2.75][k]), k === 2 ? 0.15 : 0.33, { f0: 112, f1: 46, drop: 0.05, decay: 0.2, click: 0.11, rev: 0.03 });
        snare(M, sr, N, T(bt + 1), 0.105, { decay: 0.1, clap: false, rev: 0.16, tone: 195 });
        snare(M, sr, N, T(bt + 3), 0.115, { decay: 0.1, clap: false, rev: 0.17, tone: 195 });
        playTablaBar(M, sr, N, T(bt), sb, '..d...D...d.D...', 0.042, tabCfg);
        for (let s = 0; s < 16; s++) hat(M, sr, N, T(bt + s * 0.25), (s % 4 === 2 ? 0.026 : 0.011), { decay: s % 4 === 2 ? 0.045 : 0.026, pan: 0.28, rev: 0.04, att: 0.001 });
      } else if (t === 'pre') {
        for (let k = 0; k < 4; k++) kick(M, sr, N, T(bt + [0, 1.5, 2, 3.5][k]), 0.34, { f0: 114, f1: 46, drop: 0.048, decay: 0.2, click: 0.12, rev: 0.03 });
        snare(M, sr, N, T(bt + 1), 0.16, { decay: 0.12, clap: false, rev: 0.18, tone: 195 });
        snare(M, sr, N, T(bt + 3), 0.17, { decay: 0.12, clap: false, rev: 0.18, tone: 195 });
        playTablaBar(M, sr, N, T(bt), sb, '..d..D..d.d.D...', 0.048, tabCfg);
        for (let s = 0; s < 16; s++) hat(M, sr, N, T(bt + s * 0.25), (s % 4 === 2 ? 0.03 : 0.013), { decay: s % 4 === 2 ? 0.05 : 0.026, pan: 0.28, rev: 0.04, att: 0.001 });
        if (lastInLine) for (let k = 0; k < 8; k++) snare(M, sr, N, T(bt + 2 + k * 0.25), 0.032 + k * 0.016, { decay: 0.06, clap: false, rev: 0.18 });
      } else if (t === 'chorus') {
        for (let k = 0; k < 4; k++) { const kb = [0, 1.5, 2, 3.5][k]; kick(M, sr, N, T(bt + kb), kb === 2 ? 0.39 : 0.365, { f0: 116, f1: 45, drop: 0.05, decay: 0.21, click: 0.14, rev: 0.03 }); }
        for (let k = 0; k < 2; k++) {
          const sb2 = k ? 3 : 1;
          snare(M, sr, N, T(bt + sb2), 0.205, { decay: 0.13, clap: true, rev: 0.22, tone: 195, pan: 0 });
          snare(M, sr, N, T(bt + sb2) + Math.round(0.009 * sr), 0.068, { decay: 0.11, clap: true, rev: 0.24, tone: 190, pan: 0.22 });
        }
        playTablaBar(M, sr, N, T(bt), sb, 'X..dD..dX..dDd.D', 0.058, tabCfg);
        for (let s = 0; s < 16; s++) {
          if (s % 4 === 2) hat(M, sr, N, T(bt + s * 0.25), 0.034, { decay: 0.042, pan: 0.28, rev: 0.04, att: 0.001 });
          else hat(M, sr, N, T(bt + s * 0.25), s % 2 ? 0.012 : 0.016, { decay: 0.024, pan: 0.28, rev: 0.03, att: 0.001 });
        }
        for (let k = 0; k < 4; k++) hat(M, sr, N, T(bt + k + 0.5), 0.024, { decay: 0.09, pan: -0.12, rev: 0.08 });
        if (lastInLine && (lineIdx & 1)) for (let k = 0; k < 4; k++) perc(M, sr, N, T(bt + 3 + k * 0.25), 0.085 + k * 0.01, { f0: 190 - k * 28, startMul: 1.3, drop: 0.035, decay: 0.12, h2: 0.2, click: 0.05, pan: k % 2 ? 0.28 : -0.28, rev: 0.18 });
      } else if (t === 'bridge') {
        kick(M, sr, N, T(bt), 0.24, { f0: 110, f1: 46, drop: 0.052, decay: 0.22, click: 0.08, rev: 0.04 });
        if (buildBar) { kick(M, sr, N, T(bt + 2), 0.24, { f0: 110, f1: 46 }); }
        playTablaBar(M, sr, N, T(bt), sb, '..d.......D.....', 0.042, tabCfg);
        for (let e = 0; e < 8; e++) hat(M, sr, N, T(bt + e * 0.5), e % 2 ? 0.022 : 0.013, { decay: e % 2 ? 0.055 : 0.03, pan: 0.27, rev: 0.06, att: 0.001 });
        if (buildBar) for (let k = 0; k < 8; k++) snare(M, sr, N, T(bt + 2 + k * 0.25), 0.03 + k * 0.015, { decay: 0.06, clap: false, rev: 0.2 });
      } else { // outro
        if (b === outroBar) { kick(M, sr, N, T(bt), 0.25, { f0: 110, f1: 46, drop: 0.055, decay: 0.24, click: 0.07, rev: 0.05 }); kick(M, sr, N, T(bt + 2), 0.22, { f0: 110, f1: 46, drop: 0.055, decay: 0.22, click: 0.06, rev: 0.05 }); }
        if (b < nB - 1) for (let e = 0; e < 8; e++) hat(M, sr, N, T(bt + e * 0.5), e % 2 ? 0.018 : 0.011, { decay: 0.045, pan: 0.27, rev: 0.05, att: 0.001 });
      }
    }

    // ---- Rain ambience, risers, crashes
    ambience(M, sr, N, 0.036, { rain: 0.72, lfoRate: 0.08, lfoPhase: 0.7, rev: 0.3 });
    if (introBars >= 1) riser(M, sr, N, T(introBars * 4 - 2), 2 * spb, 0.05, { rev: 0.45 });
    for (let li = 0; li < nLines; li++) {
      const t = P.sections[li], bar = P.lineBar + li * perBars, beat = bar * 4;
      if (t === 'pre') riser(M, sr, N, T((bar + perBars - 1) * 4 + 2), 2 * spb, 0.055, { rev: 0.45 });
      else if (t === 'bridge' && li === nLines - 1) riser(M, sr, N, T((bar + perBars - 1) * 4 + 2), 2 * spb, 0.05, { rev: 0.45 });
      else if (t === 'chorus') { hat(M, sr, N, T(beat), 0.028, { decay: 0.45, pan: -0.2, rev: 0.6 }); hat(M, sr, N, T(beat) + 19, 0.022, { decay: 0.42, pan: 0.3, rev: 0.6 }); }
    }
  }

  // =========================================================================
  // 9. Genre 4 - GHAZAL-POP: "Chaand Ki Guftagu" (Eb Yaman, 86 BPM)
  //    Velvet reverb, slow soft boom + bayan/dayan theka, rolling santoor
  //    arpeggios, harmonium pad, lyrical sarangi-flute lead with long meend.
  // =========================================================================
  function renderGhazal(M, P) {
    const sr = P.sr, N = P.N, sb = P.sb, spb = P.spb, S = P.scale, base = P.base;
    const ch = P.chords, ty = P.types, inL = P.inLine, loc = P.local, nB = P.totalBars;
    const introBars = P.introBars, outroBar = P.outroBar, perBars = P.perBars, nLines = P.sections.length;
    const T = (beat) => Math.round(beat * sb);

    // ---- Lush pad + harmonium reed
    for (let b = 0; b < nB; b++) {
      const c = ch[b], t = ty[b], t0 = T(b * 4);
      if (t === 'intro') {
        padChord(M, sr, N, c.notes, t0, 4 * spb + 0.12, 0.145, { att: b === 0 ? 0.8 : 0.45, rel: 1.15, rev: 0.52, dly: 0.1, det: 0.0026, top: true });
        padChord(M, sr, N, c.notes, t0, 4 * spb + 0.04, 0.05, { tab: 'REED', att: 0.2, rel: 0.55, rev: 0.32, dly: 0.08, det: 0.002, top: true });
      } else if (t === 'verse') {
        padChord(M, sr, N, c.notes, t0, 4 * spb + 0.08, 0.125, { att: 0.22, rel: 0.72, rev: 0.42, dly: 0.07, det: 0.0025 });
        padChord(M, sr, N, c.notes, t0, 4 * spb + 0.02, 0.062, { tab: 'REED', att: 0.1, rel: 0.4, rev: 0.3, dly: 0.05, det: 0.0018, top: true });
      } else if (t === 'pre') {
        padChord(M, sr, N, c.notes, t0, 4 * spb + 0.08, 0.132, { att: 0.18, rel: 0.66, rev: 0.44, dly: 0.08, det: 0.0025 });
        padChord(M, sr, N, c.notes, t0, 4 * spb + 0.02, 0.067, { tab: 'REED', att: 0.09, rel: 0.38, rev: 0.32, dly: 0.06, det: 0.0018, top: true });
      } else if (t === 'chorus') {
        padChord(M, sr, N, c.notes, t0, 4 * spb + 0.08, 0.148, { att: 0.15, rel: 0.68, rev: 0.45, dly: 0.08, det: 0.0026, top: true });
        padChord(M, sr, N, c.notes, t0, 4 * spb + 0.02, 0.076, { tab: 'REED', att: 0.085, rel: 0.36, rev: 0.32, dly: 0.06, det: 0.0018, top: true });
        padChord(M, sr, N, c.notes.map((m) => m + 12), t0, 4 * spb + 0.1, 0.024, { tab: 'GLASS', att: 0.28, rel: 0.85, rev: 0.6, dly: 0.22, det: 0.004 });
      } else if (t === 'bridge') {
        padChord(M, sr, N, c.notes, t0, 4 * spb + 0.15, 0.142, { att: 0.4, rel: 1.1, rev: 0.54, dly: 0.14, det: 0.0028, top: true });
        padChord(M, sr, N, c.notes, t0, 4 * spb + 0.03, 0.052, { tab: 'REED', att: 0.18, rel: 0.6, rev: 0.42, dly: 0.1, det: 0.002, top: true });
      } else {
        padChord(M, sr, N, c.notes, t0, 4 * spb + 0.15, 0.136, { att: 0.35, rel: 1.55, rev: 0.56, dly: 0.16, det: 0.0028, top: true });
        padChord(M, sr, N, c.notes, t0, 4 * spb + 0.03, 0.054, { tab: 'REED', att: 0.16, rel: 0.75, rev: 0.44, dly: 0.12, det: 0.002, top: true });
      }
    }

    // ---- Bass: stately, melodic, with space
    const BV = [[0, 0, 1.35], [1.5, 0, 0.4], [2, 7, 0.85], [3, 12, 0.55], [3.5, 7, 0.4]];
    const BP = [[0, 0, 1.2], [1.5, 7, 0.45], [2, 12, 0.9], [3, 7, 0.45], [3.5, 0, 0.38]];
    const BC = [[0, 0, 0.95], [1, 0, 0.42], [2, 7, 0.85], [2.75, 12, 0.5], [3.5, 7, 0.42]];
    for (let b = 0; b < nB; b++) {
      const c = ch[b], t = ty[b], bt = b * 4;
      let seq, g;
      if (t === 'intro') { seq = b >= introBars - 2 ? [[0, 0, 1.7], [2, 7, 1.6]] : null; g = 0.22; }
      else if (t === 'verse') { seq = BV; g = 0.245; }
      else if (t === 'pre') { seq = BP; g = 0.26; }
      else if (t === 'chorus') { seq = BC; g = 0.285; }
      else if (t === 'bridge') { seq = [[0, 0, 1.9], [2.5, 7, 1.35]]; g = 0.225; }
      else { seq = b === nB - 1 ? [[0, 0, 3.6]] : [[0, 0, 1.8], [2, 7, 1.75]]; g = 0.215; }
      if (seq) for (let q = 0; q < seq.length; q++) {
        const e = seq[q];
        bassNote(M, sr, N, c.bass + e[1], T(bt + e[0]), e[2] * spb * 0.96, g, { dec: 0.22, rev: 0.04, sub: 1 });
      }
    }

    // ---- Santoor: rolling hammered-string arpeggios (16th patterns, low gain)
    const PAT = {
      intro: ['01232321..0123..', '..012321..2.3.1.'],
      verse: ['0..1..2..3..2.1.', '0..2..1..3..2.1.'],
      pre: ['01230123..0123..', '01230123..3.2.1.'],
      chorus: ['0123232101234321', '0123432101232321'],
      bridge: ['2...3...1...0...', '3...2...0...2...'],
      outro: ['0...2...1...3...', '0...2...1...3...'],
    };
    for (let b = 0; b < nB; b++) {
      const c = ch[b], t = ty[b], bt = b * 4, arr = c.notes.map((m) => m + 12);
      let pats = PAT[t], gi = b % 2, gain = 0.048, decay = 0.3, idx = 0.3, rev = 0.5, dly = 0.42;
      if (t === 'intro') { gain = 0.052; decay = 0.33; rev = 0.54; dly = 0.46; }
      else if (t === 'verse') { gain = 0.048; decay = 0.3; }
      else if (t === 'pre') { gain = 0.055; decay = 0.28; dly = 0.44; }
      else if (t === 'chorus') { gain = 0.061; decay = 0.3; idx = 0.33; rev = 0.5; dly = 0.46; }
      else if (t === 'bridge') { gain = 0.06; decay = 0.5; rev = 0.58; dly = 0.5; }
      else { gain = 0.052; decay = 0.48; rev = 0.56; dly = 0.46; if (b === nB - 1) { pats = ['0.......2.......', '0.......2.......']; } }
      const pat = pats[gi];
      for (let s = 0; s < 16; s++) {
        const ch2 = pat.charAt(s); if (ch2 === '.') continue;
        const di = ch2.charCodeAt(0) - 48, midi = arr[di % arr.length];
        fmPluck(M, sr, N, midi, T(bt + s * 0.25), decay * 4.6, gain * (s % 4 === 0 ? 1.1 : 0.9), {
          ratio: 2, idx: idx, decay: decay, idxSus: 0.04, pan: s % 2 ? 0.36 : -0.36, rev: rev, dly: dly,
        });
      }
    }

    // ---- Ghazal lead: sarangi-flute hybrid, long meend, deep vibrato
    const V1 = [[4, 0, 1.25], [5, 1.25, 0.5], [6, 1.75, 0.75], [7, 2.5, 1.25], [6, 3.75, 0.25], [5, 4, 1], [3, 5, 0.5], [4, 5.5, 0.75], [5, 6.25, 0.75], [3, 7, 0.9]];
    const V2 = [[2, 0, 1], [4, 1, 0.5], [5, 1.5, 0.75], [6, 2.25, 0.75], [7, 3, 1], [5, 4, 0.75], [4, 4.75, 0.5], [5, 5.25, 0.75], [6, 6, 0.5], [5, 6.5, 1.2]];
    const V3 = [[5, 0, 0.75], [6, 0.75, 0.5], [7, 1.25, 1.25], [8, 2.5, 0.5], [7, 3, 0.75], [6, 3.75, 0.5], [6, 4, 1], [5, 5, 0.5], [4, 5.5, 0.75], [3, 6.25, 0.75], [4, 7, 0.9]];
    const V4 = [[4, 0, 1], [5, 1, 0.5], [6, 1.5, 1], [7, 2.5, 0.75], [6, 3.25, 0.75], [6, 4, 0.75], [4, 4.75, 0.5], [5, 5.25, 0.75], [4, 6, 0.5], [2, 6.5, 1.2]];
    const PRE = [[3, 0, 0.75], [4, 0.75, 0.5], [5, 1.25, 0.75], [6, 2, 1], [7, 2.75, 0.75], [5, 3.5, 0.5], [4, 4, 1], [5, 5, 0.5], [6, 5.5, 0.75], [7, 6.25, 0.75], [8, 7, 1]];
    const C1 = [[7, 0, 1.25], [8, 1.25, 0.5], [9, 1.75, 1], [8, 2.75, 0.5], [7, 3.25, 0.75], [6, 4, 1], [5, 5, 0.5], [4, 5.5, 0.75], [6, 6.25, 0.75], [5, 7, 0.9]];
    const C2 = [[6, 0, 1], [7, 1, 0.5], [8, 1.5, 0.75], [9, 2.25, 0.75], [8, 3, 1], [7, 4, 1], [6, 5, 0.5], [5, 5.5, 0.75], [4, 6.25, 0.5], [5, 6.75, 1.1]];
    const C3 = [[4, 0, 0.75], [5, 0.75, 0.5], [6, 1.25, 0.75], [7, 2, 1], [8, 3, 0.5], [7, 3.5, 0.5], [6, 4, 1.25], [5, 5.25, 0.5], [4, 5.75, 0.5], [3, 6.25, 0.75], [4, 7, 0.9]];
    const C4 = [[5, 0, 1], [7, 1, 0.5], [8, 1.5, 0.75], [9, 2.25, 0.75], [8, 3, 0.5], [7, 3.5, 0.5], [8, 4, 0.75], [7, 4.75, 0.5], [6, 5.25, 0.75], [5, 6, 0.75], [4, 6.75, 0.4], [5, 7.15, 0.8]];
    const BR1 = [[6, 0, 1.5], [7, 1.5, 0.5], [8, 2, 1.25], [7, 3.25, 0.5], [6, 3.75, 0.5], [5, 4, 1], [3, 5, 0.5], [4, 5.5, 0.75], [5, 6.25, 0.75], [6, 7, 1]];
    const BR2 = [[4, 0, 1.25], [5, 1.25, 0.5], [6, 1.75, 1], [8, 2.75, 0.75], [7, 3.5, 0.5], [6, 4, 1], [5, 5, 0.5], [4, 5.5, 0.75], [5, 6.25, 0.75], [4, 7, 0.9]];
    const INTRO = [[7, 0, 1.25], [6, 1.25, 0.5], [5, 1.75, 0.5], [4, 2.25, 0.75], [2, 3, 0.5], [3, 3.5, 0.5], [3, 4, 1], [4, 5, 0.5], [5, 5.5, 0.75], [6, 6.25, 0.75], [5, 7, 0.9]];
    const OUT = [[5, 0, 1], [4, 1, 0.5], [2, 1.5, 1], [4, 2.75, 0.5], [5, 3.5, 0.5], [6, 4, 1], [7, 5, 0.5], [8, 5.5, 0.75], [7, 6.25, 0.75], [7, 7, 0.9]];
    const st = { base: base, att: 0.06, rel: 0.26, vibDepth: 0.016, vibRate: 4.8, vibDelay: 0.16, breath: 0.032, air: 0.03, reed: 0.28, rev: 0.52, dly: 0.4, slide: 0.075, scoop: true, scoopSlide: 0.12, gate: 0.965 };
    if (introBars >= 1) {
      const beats = Math.min(introBars * 4, 8);
      playWindPhrase(M, P, INTRO.filter((e) => e[1] < beats), 0, 0.094, { ...st, rev: 0.58, dly: 0.48 }, null);
    }
    for (let li = 0; li < nLines; li++) {
      const t = P.sections[li], bar = P.lineBar + li * perBars, beat = bar * 4, idx = Math.floor(loc[bar] / perBars);
      if (t === 'verse') playWindPhrase(M, P, [V1, V2, V3, V4][idx % 4], beat, 0.112, st, null);
      else if (t === 'pre') playWindPhrase(M, P, PRE, beat, 0.122, { ...st, dly: 0.42 }, null);
      else if (t === 'chorus') playWindPhrase(M, P, [C1, C2, C3, C4][idx % 4], beat, 0.144, { ...st, vibDepth: 0.016, rev: 0.5, dly: 0.4 }, null);
      else if (t === 'bridge') playWindPhrase(M, P, idx % 2 ? BR2 : BR1, beat, 0.103, { ...st, vibDepth: 0.018, rev: 0.6, dly: 0.48 }, null);
      else if (t === 'outro') playWindPhrase(M, P, OUT.filter((e) => e[1] < (P.totalBars - P.outroBar) * 4), beat, 0.10, { ...st, rev: 0.6, dly: 0.46, vibDepth: 0.017 }, null);
    }

    // ---- Percussion: soft boom, bayan/dayan theka, chorus shaker shimmer
    const tabCfg = { dayan: 466, bayan: 78, dgain: 1.0, bgain: 1.0, ddec: 0.12, bdec: 0.3, rev: 0.3 };
    const tpV = ['X...d...D...d.X.', 'X...d..dD...d.X.'];
    for (let b = 0; b < nB; b++) {
      const t = ty[b], bt = b * 4, t0 = T(bt), lastBar = b === nB - 1;
      let pat = null, tg = 0, booms = [];
      if (t === 'intro') {
        if (b >= introBars - 2) { pat = b === introBars - 1 ? 'X...d...D...d...' : 'X.......d.......'; tg = 0.048; booms = [[0, 0.21]]; }
      } else if (t === 'verse') { pat = tpV[b % 2]; tg = 0.07; booms = [[0, 0.245]]; }
      else if (t === 'pre') { pat = 'X..dD..dX..dD.X.'; tg = 0.078; booms = [[0, 0.265], [2.5, 0.14]]; }
      else if (t === 'chorus') { pat = 'X..dD..dX..dDd.X'; tg = 0.088; booms = [[0, 0.285], [2, 0.17]]; }
      else if (t === 'bridge') { pat = 'X.......d...X...'; tg = 0.058; booms = [[0, 0.22]]; }
      else { pat = lastBar ? 'X...............' : 'X.......d.......'; tg = 0.052; booms = b === outroBar ? [[0, 0.205]] : []; }
      if (pat) playTablaBar(M, sr, N, t0, sb, pat, tg, tabCfg);
      for (let k = 0; k < booms.length; k++) kick(M, sr, N, T(bt + booms[k][0]), booms[k][1], { f0: 84, f1: 41, drop: 0.062, decay: 0.3, click: 0.03, rev: 0.08 });
      if (t === 'chorus') {
        for (let e = 0; e < 8; e++) hat(M, sr, N, T(bt + e * 0.5), e % 2 ? 0.015 : 0.008, { decay: e % 2 ? 0.055 : 0.035, pan: 0.24, rev: 0.1, att: 0.002 });
      } else if (t === 'pre' && inL[b] === perBars - 1) {
        for (let e = 0; e < 8; e++) hat(M, sr, N, T(bt + e * 0.5), 0.006 + e * 0.0015, { decay: 0.04, pan: 0.24, rev: 0.08, att: 0.002 });
      }
    }

    // ---- Chimes, velvet ambience, risers and soft washes
    const chime = (beat, deg, g, pan) => bell(M, sr, N, degMidi(base + 12, S, deg), T(beat), g, { ratio: 2.76, idx: 0.19, decay: 1.25, pan: pan, rev: 0.65, dly: 0.5 });
    if (introBars >= 1) { chime(0, 4, 0.03, -0.25); if (introBars >= 2) chime(2.5, 5, 0.025, 0.3); if (introBars >= 3) chime(8, 6, 0.024, -0.15); }
    for (let li = 0; li < nLines; li++) {
      const t = P.sections[li], bar = P.lineBar + li * perBars, beat = bar * 4;
      if (t === 'chorus') { chime(beat, 5, 0.025, 0.28); chime(beat + 2.5, 4, 0.021, -0.3); hat(M, sr, N, T(beat), 0.024, { decay: 0.5, pan: -0.2, rev: 0.65 }); }
      else if (t === 'pre') riser(M, sr, N, T((bar + perBars - 1) * 4 + 2), 2 * spb, 0.042, { rev: 0.5 });
      else if (t === 'bridge' && li === nLines - 1) riser(M, sr, N, T((bar + perBars - 1) * 4 + 2), 2 * spb, 0.04, { rev: 0.5 });
      else if (t === 'outro' && li === 0) { chime(beat, 4, 0.026, -0.2); chime(beat + 2.5, 6, 0.021, 0.25); }
    }
    ambience(M, sr, N, 0.02, { rain: 0.28, lfoRate: 0.05, lfoPhase: 2.2, rev: 0.4 });
  }

  // Dhol helpers: low dagga thump + high tilli tap, slightly panned for width.
  function dholLow(M, sr, N, t, g) {
    perc(M, sr, N, t, g, { f0: 72, startMul: 1.55, drop: 0.032, decay: 0.19, h2: 0.26, h3: 0.06, click: 0.15, clickBank: 'mid', pan: -0.07, rev: 0.15 });
  }
  function dholHigh(M, sr, N, t, g, kind) {
    const f0 = kind === 'T' ? 330 : kind === 'K' ? 246 : kind === 'N' ? 288 : 258;
    const dec = kind === 'K' ? 0.045 : kind === 'T' ? 0.072 : 0.064;
    perc(M, sr, N, t, g, { f0: f0, startMul: 1.2, drop: 0.010, decay: dec, h2: 0.34, h3: 0.11, click: 0.28, clickBank: 'hi', pan: 0.19, rev: 0.15 });
  }
  function playDholBar(M, sr, N, t0, sb, pat, gain) {
    for (let s = 0; s < 16; s++) {
      const ch = pat.charAt(s); if (ch === '.') continue;
      const t = t0 + Math.round(s * 0.25 * sb), hg = gain * 0.58;
      if (ch === 'X') { dholLow(M, sr, N, t, gain); dholHigh(M, sr, N, t, hg * 1.05); }
      else if (ch === 'x') { dholLow(M, sr, N, t, gain * 0.72); dholHigh(M, sr, N, t, hg * 0.72); }
      else if (ch === 'G') dholLow(M, sr, N, t, gain * 0.95);
      else if (ch === 'g') dholLow(M, sr, N, t, gain * 0.58);
      else if (ch === 'T') dholHigh(M, sr, N, t, hg * 1.16, 'T');
      else if (ch === 't') dholHigh(M, sr, N, t, hg * 0.8);
      else if (ch === 'K') dholHigh(M, sr, N, t, hg * 1.08, 'K');
      else if (ch === 'N') dholHigh(M, sr, N, t, hg * 0.92, 'N');
    }
  }

  // =========================================================================
  // 10. Genre 5 - BHANGRA-POP: "Sohni Dharti" (F Bhairavi, 112 BPM)
  //     Driving dhol (dagga + tilli), characteristic tumbi ostinato, algoze
  //     flute lead, punchy bass, backbeat claps, chimta ticks, sunny pad.
  // =========================================================================
  function renderBhangra(M, P) {
    const sr = P.sr, N = P.N, sb = P.sb, spb = P.spb, S = P.scale, base = P.base;
    const ch = P.chords, ty = P.types, inL = P.inLine, loc = P.local, nB = P.totalBars;
    const introBars = P.introBars, outroBar = P.outroBar, perBars = P.perBars, nLines = P.sections.length;
    const T = (beat) => Math.round(beat * sb);

    // ---- Sunny pad (+ glass halo in chorus)
    for (let b = 0; b < nB; b++) {
      const c = ch[b], t = ty[b], t0 = T(b * 4), lastIntro = introBars - 1 - b;
      if (t === 'intro') {
        padChord(M, sr, N, c.notes, t0, 4 * spb + 0.03, lastIntro < 2 ? 0.128 : 0.118, { att: b === 0 ? 0.5 : 0.3, rel: 0.85, rev: 0.38, dly: 0.06, pump: lastIntro < 2 ? 0.14 : 0, beatSec: spb, det: 0.0026, top: true });
      } else if (t === 'verse') {
        padChord(M, sr, N, c.notes, t0, 4 * spb + 0.02, 0.108, { att: 0.08, rel: 0.36, rev: 0.31, dly: 0.04, pump: 0.18, beatSec: spb, det: 0.0024 });
      } else if (t === 'pre') {
        padChord(M, sr, N, c.notes, t0, 4 * spb + 0.02, 0.116, { att: 0.06, rel: 0.32, rev: 0.32, dly: 0.045, pump: 0.21, beatSec: spb, det: 0.0024 });
      } else if (t === 'chorus') {
        padChord(M, sr, N, c.notes, t0, 4 * spb + 0.02, 0.128, { att: 0.05, rel: 0.32, rev: 0.34, dly: 0.05, pump: 0.25, beatSec: spb, det: 0.0026, top: true });
        padChord(M, sr, N, c.notes.map((m) => m + 12), t0, 4 * spb + 0.05, 0.025, { tab: 'GLASS', att: 0.1, rel: 0.5, rev: 0.46, dly: 0.18, pump: 0.22, beatSec: spb, det: 0.004 });
      } else if (t === 'bridge') {
        padChord(M, sr, N, c.notes, t0, 4 * spb + 0.12, 0.13, { att: 0.3, rel: 0.95, rev: 0.46, dly: 0.1, det: 0.003, top: true });
      } else {
        padChord(M, sr, N, c.notes, t0, 4 * spb + 0.12, 0.12, { att: 0.3, rel: 1.4, rev: 0.48, dly: 0.12, det: 0.003, top: true });
      }
    }

    // ---- Tumbi ostinato (code 0=root, 5=fifth, 8=octave, m=muted ghost, -=rest)
    const T_INTRO = [0, '-', 5, '-', 0, '-', 5, '-', 0, '-', 5, '-', 8, 0, 5, 0];
    const T_A = [0, 'm', 5, 0, 0, 'm', 5, 0, 0, 'm', 5, 0, 8, 'm', 5, 0];
    const T_B = [0, '-', 0, 5, '-', 0, 5, 0, 8, '-', 5, 0, '-', 5, 0, 5];
    const T_PRE = [0, 0, 5, 0, 0, 5, 0, 5, 0, 0, 5, 0, 8, 5, 8, 5];
    const T_CH1 = [0, 5, 0, 5, 8, 5, 0, 5, 0, 5, 0, 5, 8, 5, 8, 5];
    const T_CH2 = [0, 5, 0, 5, 8, 5, 0, 5, 8, 5, 8, 5, 0, 5, 0, 5];
    const T_BR = [0, '-', '-', '-', 5, '-', '-', '-', 0, '-', '-', 5, '-', '-', 8, '-'];
    const T_OUT = [0, '-', 5, '-', 0, '-', 5, '-', 8, 0, 5, 0, '-', '-', '-', '-'];
    for (let b = 0; b < nB; b++) {
      const c = ch[b], t = ty[b], bt = b * 4, tumRoot = c.bass + 36;
      let pat = T_A, g = 0.048, dec = 0.075, idx = 0.36, rev = 0.22, dly = 0.18, ring = 0.42;
      const buildBar = t === 'bridge' && inL[b] === perBars - 1 && loc[b] >= P.secEnd.bridge;
      if (t === 'intro') { pat = T_INTRO; g = b >= introBars - 2 ? 0.054 : 0.047; dec = 0.09; rev = 0.28; dly = 0.22; ring = 0.48; }
      else if (t === 'verse') { pat = b % 2 ? T_B : T_A; g = 0.047; }
      else if (t === 'pre') { pat = T_PRE; g = 0.052; dec = 0.07; }
      else if (t === 'chorus') { pat = b % 2 ? T_CH2 : T_CH1; g = 0.055; dec = 0.07; idx = 0.39; rev = 0.24; dly = 0.2; }
      else if (t === 'bridge') {
        if (buildBar) { pat = T_PRE; g = 0.048; }
        else { pat = T_BR; g = 0.052; dec = 0.11; idx = 0.32; rev = 0.36; dly = 0.3; ring = 0.55; }
      } else {
        pat = T_OUT; g = 0.047; dec = 0.1; rev = 0.32; dly = 0.26; ring = 0.5;
        if (b === nB - 1) { pat = [0, '-', '-', '-', 5, '-', '-', '-', 8, '-', '-', '-', '-', '-', '-', '-']; dec = 0.14; g = 0.046; }
      }
      for (let s = 0; s < 16; s++) {
        const code = pat[s]; if (code === '-') continue;
        const off = code === 0 ? 0 : code === 5 ? 7 : 12, muted = code === 'm';
        const midi = tumRoot + off;
        fmPluck(M, sr, N, midi, T(bt + s * 0.25), ring, g * (muted ? 0.5 : (s % 4 === 0 ? 1.1 : 0.9)), {
          ratio: 3, idx: muted ? 0.26 : idx, idxSus: 0.06, decay: muted ? dec * 0.55 : dec, saw: 0.4, pan: (s % 2 ? 0.24 : -0.1), rev: rev, dly: dly,
        });
      }
    }

    // ---- Punchy bass
    const BV = [[0, 0, 0.42], [0.75, 0, 0.35], [1.5, 7, 0.38], [2, 0, 0.42], [2.75, 12, 0.35], [3.25, 7, 0.38], [3.5, 0, 0.35]];
    const BP = [[0, 0, 0.4], [0.5, 0, 0.38], [1, 12, 0.38], [1.5, 0, 0.38], [2, 7, 0.4], [2.5, 12, 0.38], [3, 0, 0.38], [3.5, 7, 0.38]];
    const BC = [[0, 0, 0.55], [0.75, 0, 0.3], [1, 12, 0.35], [1.5, 7, 0.35], [2, 0, 0.55], [2.5, 0, 0.3], [2.75, 12, 0.3], [3.25, 7, 0.35], [3.5, 12, 0.32], [3.75, 7, 0.25]];
    for (let b = 0; b < nB; b++) {
      const c = ch[b], t = ty[b], bt = b * 4;
      const buildBar = t === 'bridge' && inL[b] === perBars - 1 && loc[b] >= P.secEnd.bridge;
      let seq, g, gate = 0.82;
      if (t === 'intro') { seq = b >= introBars - 2 ? BP : null; g = 0.24; gate = 0.78; }
      else if (t === 'verse') { seq = BV; g = 0.27; gate = 0.8; }
      else if (t === 'pre') { seq = BP; g = 0.282; gate = 0.8; }
      else if (t === 'chorus') { seq = BC; g = 0.30; gate = 0.84; }
      else if (t === 'bridge') { seq = buildBar ? BP : [[0, 0, 1.4], [1.5, 7, 0.6], [2.5, 0, 0.6], [3.25, 7, 0.45]]; g = buildBar ? 0.265 : 0.232; gate = 0.9; }
      else { seq = b === nB - 1 ? [[0, 0, 3.6]] : [[0, 0, 1.2], [1.5, 7, 0.5], [2, 12, 0.9], [3, 7, 0.7]]; g = 0.228; gate = 0.93; }
      if (seq) for (let q = 0; q < seq.length; q++) {
        const e = seq[q];
        bassNote(M, sr, N, c.bass + e[1], T(bt + e[0]), e[2] * spb * gate, g, { dec: 0.085, rev: 0.02 });
      }
    }

    // ---- Algoze / flute lead (F Bhairavi, bright folk phrasing)
    const V1 = [[0, 0, 0.75], [2, 0.75, 0.5], [3, 1.25, 0.75], [4, 2, 1.25], [3, 3.25, 0.5], [2, 3.75, 0.5], [1, 4, 0.75], [2, 4.75, 0.5], [3, 5.25, 0.75], [4, 6, 0.75], [3, 6.75, 0.5], [2, 7.25, 0.6]];
    const V2 = [[4, 0, 1], [5, 1, 0.5], [4, 1.5, 0.5], [3, 2, 0.75], [2, 2.75, 0.75], [3, 3.5, 0.5], [4, 4, 0.75], [3, 4.75, 0.5], [2, 5.25, 0.75], [1, 6, 0.5], [0, 6.5, 1.1]];
    const V3 = [[4, 0, 1], [6, 1, 0.5], [5, 1.5, 0.75], [4, 2.25, 0.75], [3, 3, 0.5], [2, 3.5, 0.5], [1, 4, 0.75], [3, 4.75, 0.5], [4, 5.25, 0.75], [5, 6, 0.5], [4, 6.5, 0.5], [3, 7, 0.75]];
    const V4 = [[5, 0, 1], [4, 1, 0.5], [3, 1.5, 0.75], [2, 2.25, 0.75], [3, 3, 0.75], [4, 3.75, 0.5], [3, 4, 1], [2, 5, 0.5], [1, 5.5, 0.5], [2, 6.25, 0.5], [4, 6.75, 0.5], [5, 7.25, 0.6]];
    const PRE = [[3, 0, 0.5], [4, 0.5, 0.5], [5, 1, 0.75], [6, 1.75, 0.5], [7, 2.25, 0.75], [6, 3, 0.5], [5, 3.5, 0.5], [4, 4, 0.5], [3, 4.5, 0.5], [4, 5, 0.75], [5, 5.75, 0.75], [6, 6.5, 0.5], [7, 7.1, 0.75]];
    const H1 = [[7, 0, 1], [6, 1, 0.5], [5, 1.5, 0.5], [4, 2, 0.75], [5, 2.75, 0.5], [4, 3.25, 0.5], [3, 3.75, 0.25], [4, 4, 0.75], [3, 4.75, 0.5], [2, 5.25, 0.75], [3, 6, 0.75], [4, 6.75, 0.5], [6, 7.25, 0.7]];
    const H2 = [[4, 0, 0.75], [5, 0.75, 0.5], [6, 1.25, 0.75], [7, 2, 1], [6, 3, 0.5], [5, 3.5, 0.5], [4, 4, 0.75], [6, 4.75, 0.5], [5, 5.25, 0.75], [4, 6, 0.5], [3, 6.5, 0.5], [4, 7.25, 0.7]];
    const H3 = [[4, 0, 0.5], [4, 0.5, 0.25], [5, 0.75, 0.75], [6, 1.5, 0.5], [7, 2, 1], [8, 3, 0.5], [7, 3.5, 0.5], [6, 4, 0.75], [5, 5, 0.5], [4, 5.5, 0.75], [3, 6.25, 0.5], [4, 6.75, 0.75], [5, 7.5, 0.5]];
    const H4 = [[7, 0, 1], [8, 1, 0.5], [7, 1.5, 0.5], [6, 2, 0.75], [5, 2.75, 0.5], [4, 3.25, 0.5], [5, 4, 0.75], [4, 4.75, 0.5], [3, 5.25, 0.75], [2, 6, 0.75], [3, 6.75, 0.5], [4, 7.25, 0.75]];
    const BR1 = [[5, 0, 1.25], [4, 1.25, 0.5], [3, 1.75, 0.75], [4, 2.5, 0.5], [5, 3, 0.5], [6, 3.5, 0.5], [5, 4, 1], [4, 5, 0.5], [3, 5.5, 0.75], [4, 6.25, 0.75], [5, 7, 0.9]];
    const BR2 = [[3, 0, 1], [4, 1, 0.5], [5, 1.5, 0.75], [6, 2.25, 0.75], [5, 3, 0.5], [4, 3.5, 0.5], [3, 4, 1], [2, 5, 0.5], [1, 5.5, 0.5], [2, 6.25, 0.75], [4, 6.75, 0.5], [5, 7.2, 0.7]];
    const INTRO = [[4, 0, 0.75], [3, 0.75, 0.5], [2, 1.25, 0.75], [3, 2, 0.5], [4, 2.5, 0.5], [5, 3, 0.75], [4, 4, 0.75], [3, 4.75, 0.5], [1, 5.25, 0.75], [2, 6, 0.5], [3, 6.5, 0.75], [4, 7.25, 0.6]];
    const OUT = [[4, 0, 1], [5, 1, 0.5], [6, 1.5, 0.75], [5, 2.5, 0.75], [4, 3.25, 0.75], [3, 4, 0.75], [4, 4.75, 0.5], [3, 5.5, 0.75], [2, 6.25, 0.5], [0, 6.75, 1.2]];
    const st = { base: base, att: 0.03, rel: 0.15, vibDepth: 0.008, vibRate: 5.8, vibDelay: 0.13, breath: 0.04, air: 0.033, reed: 0.24, rev: 0.36, dly: 0.27, slide: 0.04, scoop: true, scoopSlide: 0.06, gate: 0.92 };
    if (introBars >= 1) {
      const beats = Math.min(introBars * 4, 8);
      playWindPhrase(M, P, INTRO.filter((e) => e[1] < beats), 0, 0.10, { ...st, rev: 0.44, dly: 0.36 }, null);
    }
    for (let li = 0; li < nLines; li++) {
      const t = P.sections[li], bar = P.lineBar + li * perBars, beat = bar * 4, idx = Math.floor(loc[bar] / perBars);
      if (t === 'verse') playWindPhrase(M, P, [V1, V2, V3, V4][idx % 4], beat, 0.112, st, null);
      else if (t === 'pre') playWindPhrase(M, P, PRE, beat, 0.122, { ...st, dly: 0.3 }, null);
      else if (t === 'chorus') playWindPhrase(M, P, [H1, H2, H3, H4][idx % 4], beat, 0.146, { ...st, vibDepth: 0.009, rev: 0.38, dly: 0.3 }, null);
      else if (t === 'bridge') playWindPhrase(M, P, idx % 2 ? BR2 : BR1, beat, 0.103, { ...st, rev: 0.5, dly: 0.4 }, null);
      else if (t === 'outro') playWindPhrase(M, P, OUT.filter((e) => e[1] < (P.totalBars - P.outroBar) * 4), beat, 0.10, { ...st, rev: 0.46, dly: 0.36 }, null);
    }

    // ---- Dhol, kick, handclaps, chimta and shaker layer
    const DP_INTRO = 'G..t..x.G..t..x.', DP_A = 'X..tG..xX..tG.xt', DP_B = 'X.t.G..xX..tG.xt';
    const DP_PRE = 'X..tG.txX..tGtxx', DP_CH1 = 'X..tG.txX..tGtxx', DP_CH2 = 'X.t.G.txX..tGtKx';
    const DP_BR = 'G...t...x...G...', DP_OUT = 'X..tG..xG..t....';
    const chcfg = (b) => ({ f0: 232, startMul: 1.28, drop: 0.026, decay: 0.1, h2: 0.22, click: 0.22, rev: 0.24, toneGain: 0.4 });
    for (let b = 0; b < nB; b++) {
      const t = ty[b], bt = b * 4, t0 = T(bt), lastInLine = inL[b] === perBars - 1;
      const buildBar = t === 'bridge' && lastInLine && loc[b] >= P.secEnd.bridge;
      let pat = null, dg = 0.36, kicks = [], kg = 0.27, claps = [], cg = 0, chim = false;
      if (t === 'intro') {
        if (b >= introBars - 2) {
          pat = b === introBars - 1 ? DP_A : DP_INTRO; dg = b === introBars - 1 ? 0.33 : 0.28;
          kicks = [0, 2]; kg = 0.26; claps = b === introBars - 1 ? [1, 3] : []; cg = 0.09; chim = true;
        }
      } else if (t === 'verse') {
        pat = b % 2 ? DP_B : DP_A; dg = 0.36; kicks = [0, 2]; kg = 0.275; if (lastInLine) kicks.push(3.5); claps = [1, 3]; cg = 0.105; chim = true;
      } else if (t === 'pre') {
        pat = DP_PRE; dg = 0.385; kicks = [0, 2, 3.5]; kg = 0.29; claps = [1, 3]; cg = 0.145; chim = true;
      } else if (t === 'chorus') {
        pat = b % 2 ? DP_CH2 : DP_CH1; dg = 0.42; kicks = [0, 2, 3.5]; kg = 0.32; claps = [1, 3]; cg = 0.21; chim = true;
      } else if (t === 'bridge') {
        if (buildBar) { pat = DP_PRE; dg = 0.37; kicks = [0, 2, 3.5]; kg = 0.29; claps = [1, 3]; cg = 0.13; chim = true; }
        else { pat = DP_BR; dg = 0.29; kicks = [0]; kg = 0.24; chim = false; }
      } else {
        pat = b === nB - 1 ? 'G...............' : DP_OUT; dg = 0.31; kicks = b === outroBar ? [0] : []; kg = 0.23; chim = b < nB - 1;
      }
      if (pat) playDholBar(M, sr, N, t0, sb, pat, dg);
      for (let k = 0; k < kicks.length; k++) kick(M, sr, N, T(bt + kicks[k]), kg * (kicks[k] === 3.5 ? 0.72 : 1), { f0: 108, f1: 45, drop: 0.045, decay: 0.2, click: 0.14, rev: 0.03 });
      for (let k = 0; k < claps.length; k++) {
        snare(M, sr, N, T(bt + claps[k]), cg, { decay: 0.11, clap: true, rev: 0.22, tone: 185 });
        if (cg > 0.13) snare(M, sr, N, T(bt + claps[k]) + Math.round(0.009 * sr), cg * 0.35, { decay: 0.1, clap: true, rev: 0.24, tone: 180, pan: 0.22 });
      }
      if (chim) {
        if (t === 'chorus' || t === 'pre') {
          for (let s = 1; s < 16; s += 2) {
            const strong = s === 1 || s === 9 || s === 13;
            perc(M, sr, N, T(bt + s * 0.25), strong ? 0.036 : 0.024, { f0: 1760 + (s % 4 === 1 ? 0 : 220), startMul: 1.01, drop: 0.003, decay: 0.032, h2: 0.5, h3: 0.24, click: 0.34, clickBank: 'hi', pan: s % 4 === 1 ? 0.28 : -0.24, rev: 0.16 });
          }
        } else {
          for (let e = 0; e < 8; e++) {
            if (e % 2 === 0) continue;
            perc(M, sr, N, T(bt + e * 0.5), 0.03, { f0: 1760, startMul: 1.01, drop: 0.003, decay: 0.038, h2: 0.5, h3: 0.24, click: 0.32, clickBank: 'hi', pan: 0.27, rev: 0.16 });
          }
        }
      }
      if (t === 'chorus' || (t === 'pre') || t === 'intro' && b >= introBars - 2) {
        const gS = t === 'chorus' ? 0.021 : t === 'pre' ? 0.017 : 0.014;
        for (let s = 0; s < 16; s++) hat(M, sr, N, T(bt + s * 0.25), s % 4 === 2 ? gS * 1.35 : gS * 0.75, { decay: s % 4 === 2 ? 0.04 : 0.024, pan: 0.3, rev: 0.04, att: 0.001 });
      }
      // dhol fill at the end of every second chorus line / pre line
      const lineIdx = Math.floor((b - P.lineBar) / perBars);
      if (lastInLine && (t === 'chorus' && (lineIdx & 1) || t === 'pre' || buildBar)) {
        const steps = 8;
        for (let k = 0; k < steps; k++) {
          const tt = T(bt + 2 + k * 0.25), f = k / (steps - 1);
          if (k % 2 === 0) dholHigh(M, sr, N, tt, (0.12 + 0.12 * f) * (dg / 0.42), k >= 6 ? 'T' : 'N');
          if (k >= 4 && k % 2 === 1) dholLow(M, sr, N, tt, (0.18 + 0.16 * f) * (dg / 0.42));
        }
      }
    }

    // ---- Chimes, air, risers, chorus wash
    const chime = (beat, deg, g, pan) => bell(M, sr, N, degMidi(base + 12, S, deg), T(beat), g, { ratio: 2.76, idx: 0.18, decay: 0.85, pan: pan, rev: 0.55, dly: 0.38 });
    if (introBars >= 1) { chime(0, 5, 0.028, -0.25); if (introBars >= 2) chime(2.5, 6, 0.023, 0.28); }
    for (let li = 0; li < nLines; li++) {
      const t = P.sections[li], bar = P.lineBar + li * perBars, beat = bar * 4;
      if (t === 'chorus') {
        chime(beat, 7, 0.024, 0.28); chime(beat + 2.5, 6, 0.02, -0.3);
        hat(M, sr, N, T(beat), 0.03, { decay: 0.5, pan: -0.2, rev: 0.6 }); hat(M, sr, N, T(beat) + 21, 0.024, { decay: 0.45, pan: 0.3, rev: 0.6 });
      } else if (t === 'pre') riser(M, sr, N, T((bar + perBars - 1) * 4 + 2), 2 * spb, 0.052, { rev: 0.42 });
      else if (t === 'bridge' && li === nLines - 1) riser(M, sr, N, T((bar + perBars - 1) * 4 + 2), 2 * spb, 0.055, { rev: 0.42 });
      else if (t === 'outro' && li === 0) chime(beat, 5, 0.025, -0.2);
    }
    ambience(M, sr, N, 0.017, { rain: 0.2, lfoRate: 0.065, lfoPhase: 0.5, rev: 0.3 });
  }

  // =========================================================================
  // 11. Public API: orchestration, WAV encoding, UMD export
  // =========================================================================
  /**
   * Render an instrumental demo track to stereo float PCM (pure, synchronous).
   * @param {object} track  { bpm, rootPc, mode, sound, lines, introBars?, beatsPerLine?, outroBars? }
   * @param {{sampleRate?: number}} [opts]
   * @returns {{left: Float32Array, right: Float32Array, sampleRate: number, duration: number}}
   */
  function renderPCM(track, opts) {
    track = track || {};
    const sampleRate = Math.max(8000, Math.round((opts && opts.sampleRate) || 44100));
    const bpm = clamp(Number(track.bpm) || 100, 40, 260);
    const sound = String(track.sound || 'synthwave').toLowerCase();
    const lines = Array.isArray(track.lines) ? track.lines : [];
    const bpl = track.beatsPerLine == null ? 8 : Number(track.beatsPerLine) || 8;
    const introBars = Math.max(0, track.introBars == null ? 4 : track.introBars | 0);
    const outroBars = Math.max(0, track.outroBars == null ? 2 : track.outroBars | 0);
    const totalBeats = introBars * 4 + lines.length * bpl + outroBars * 4;
    const spb = 60 / bpm;
    const N = Math.max(1, Math.ceil((totalBeats * 60 / bpm) * sampleRate));
    const rootPc = ((((Number(track.rootPc) || 0) | 0) % 12) + 12) % 12;
    const scale = getScale(track.mode);
    buildNoise(sampleRate); // seeded deterministic noise banks for this sample rate

    const sections = resolveSections(lines);
    const key = GENRES[sound] ? sound : 'synthwave';
    const genre = GENRES[key];
    const bars = buildBars(track, sections, { chords: prepChordDefs(genre.chords, rootPc), intro: genre.intro, sec: genre.sec, outro: genre.outro });
    const P = {
      sr: sampleRate, sampleRate, N: N, spb: spb, sb: spb * sampleRate, bpm: bpm,
      rootPc: rootPc, rootMidi: 48 + rootPc, base: 60 + rootPc, scale: scale, sound: key,
      lines: lines, sections: sections, tracks: track, totalBeats: totalBeats,
      chords: bars.chords, types: bars.types, inLine: bars.inLine, local: bars.local,
      introBars: bars.introBars, outroBars: bars.outroBars, perBars: bars.perBars,
      lineBar: bars.lineBar, outroBar: bars.outroBar, totalBars: bars.totalBars, secEnd: bars.secEnd,
      secBuildFrom: bars.secEnd.bridge == null ? 0 : Math.max(0, bars.secEnd.bridge - 1),
    };
    const M = {
      L: new Float32Array(N), R: new Float32Array(N),
      RL: new Float32Array(N), RR: new Float32Array(N),
      DL: new Float32Array(N), DR: new Float32Array(N),
    };
    if (key === 'tamil-ballad') renderTamil(M, P);
    else if (key === 'hindi-pop') renderHindiPop(M, P);
    else if (key === 'ghazal') renderGhazal(M, P);
    else if (key === 'bhangra') renderBhangra(M, P);
    else renderSynthwave(M, P);

    // Shared stereo reverb + tempo-synced ping-pong delay, then master/limit.
    const FXR = {
      synthwave: [1.9, 0.235, 0.28, 0.75, 0.34, 0.38],
      'tamil-ballad': [2.25, 0.28, 0.3, 0.5, 0.3, 0.36],
      'hindi-pop': [1.75, 0.24, 0.28, 0.5, 0.3, 0.35],
      ghazal: [2.55, 0.32, 0.26, 0.75, 0.4, 0.42],
      bhangra: [1.55, 0.2, 0.3, 0.5, 0.27, 0.32],
    }[key];
    reverb(M, sampleRate, N, FXR[0], FXR[1], FXR[2]);
    pingDelay(M, sampleRate, N, FXR[3] * spb * sampleRate, FXR[4], FXR[5]);
    finish(M, sampleRate, N);
    // Free the FX send buffers promptly (helps GC between renders in browsers)
    M.RL = M.RR = M.DL = M.DR = null;
    return { left: M.L, right: M.R, sampleRate: sampleRate, duration: N / sampleRate };
  }

  /** Total musical duration in seconds: totalBeats * 60 / bpm (no extra tail). */
  function getDuration(track) {
    track = track || {};
    const bpm = clamp(Number(track.bpm) || 100, 40, 260);
    const lines = Array.isArray(track.lines) ? track.lines : [];
    const bpl = track.beatsPerLine == null ? 8 : Number(track.beatsPerLine) || 8;
    const introBars = Math.max(0, track.introBars == null ? 4 : track.introBars | 0);
    const outroBars = Math.max(0, track.outroBars == null ? 2 : track.outroBars | 0);
    return (introBars * 4 + lines.length * bpl + outroBars * 4) * 60 / bpm;
  }

  /**
   * Encode stereo float channels (or a renderPCM result) as a 16-bit PCM WAV.
   * Accepts wavBytes(left, right, sampleRate) OR wavBytes(pcmResult). Returns Uint8Array.
   */
  function wavBytes(leftOrPcm, rightOrOpts, sampleRate) {
    let left, right, sr;
    if (leftOrPcm && !ArrayBuffer.isView(leftOrPcm) && leftOrPcm.left && leftOrPcm.right) {
      left = leftOrPcm.left; right = leftOrPcm.right; sr = leftOrPcm.sampleRate || 44100;
    } else {
      left = leftOrPcm; right = rightOrOpts;
      sr = (typeof sampleRate === 'number' && sampleRate > 0) ? sampleRate : 44100;
    }
    if (!left || !right) throw new Error('wavBytes: left and right channel arrays are required');
    sr = Math.round(sr);
    const n = Math.min(left.length, right.length), dataBytes = n * 4, out = new Uint8Array(44 + dataBytes), dv = new DataView(out.buffer);
    const wr = (o, s) => { for (let i = 0; i < s.length; i++) out[o + i] = s.charCodeAt(i); };
    wr(0, 'RIFF'); dv.setUint32(4, 36 + dataBytes, true); wr(8, 'WAVE');
    wr(12, 'fmt '); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 2, true);
    dv.setUint32(24, sr, true); dv.setUint32(28, sr * 4, true); dv.setUint16(32, 4, true); dv.setUint16(34, 16, true);
    wr(36, 'data'); dv.setUint32(40, dataBytes, true);
    let p = 44;
    for (let i = 0; i < n; i++) {
      let l = left[i], r = right[i];
      l = l > 1 ? 1 : l < -1 ? -1 : (l === l ? l : 0);
      r = r > 1 ? 1 : r < -1 ? -1 : (r === r ? r : 0);
      dv.setInt16(p, Math.round(l < 0 ? l * 32768 : l * 32767), true);
      dv.setInt16(p + 2, Math.round(r < 0 ? r * 32768 : r * 32767), true);
      p += 4;
    }
    return out;
  }

  /**
   * Convenience browser encoder: returns a Blob (audio/wav), or Uint8Array if Blob
   * is unavailable. Accepts encodeWav(left, right, sampleRate) OR encodeWav(pcm).
   */
  function encodeWav(leftOrPcm, rightOrOpts, sampleRate) {
    const bytes = wavBytes(leftOrPcm, rightOrOpts, sampleRate);
    if (typeof Blob !== 'undefined') return new Blob([bytes], { type: 'audio/wav' });
    return bytes;
  }

  const API = { renderPCM, encodeWav, wavBytes, getDuration, midiToFreq: m2f, version: '1.0.0' };
  global.SargamSynth = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : globalThis);
