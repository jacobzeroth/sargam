/*!
 * Sargam Audio Analysis — dependency-free DSP for browser + Node 24.
 * UMD-style IIFE: window.SargamAudio / module.exports.
 *
 * Pipeline (all synchronous, deterministic):
 *   1. Downmix channels, compute peak/RMS/zero-crossings + waveform peaks.
 *   2. Anti-aliased integer decimation to ~11 kHz.
 *   3. Tempo: spectral-flux onset envelope -> autocorrelation + harmonic comb -> prior -> phase.
 *   4. Key: sampled Hann-windowed FFT spectral peaks -> chroma -> Krumhansl-Schmuckler.
 *   5. Energy curve: 120 buckets, exact bucket RMS + FFT 3-band energy.
 *   6. Sections: piecewise-constant DP segmentation + energy-aware labels.
 */
(function (global) {
  'use strict';

  var TWO_PI = Math.PI * 2;
  var PEAK_COUNT = 180;
  var CURVE_POINTS = 120;
  var KEY_FRAMES = 96;
  var SILENCE_PEAK = 1e-5;

  var NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  // Camelot wheel indexed by pitch class; major = B side, minor = A side.
  var CAMELOT_MAJOR = ['8B', '3B', '10B', '5B', '12B', '7B', '2B', '9B', '4B', '11B', '6B', '1B'];
  var CAMELOT_MINOR = ['5A', '12A', '7A', '2A', '9A', '4A', '11A', '6A', '1A', '8A', '3A', '10A'];

  var KS_MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
  var KS_MINOR = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

  var MOODS = ['Euphoric', 'Dreamy', 'Romantic', 'Melancholic', 'Intense', 'Serene', 'Nostalgic', 'Playful'];

  // ---------------------------------------------------------------------------
  // Small utilities
  // ---------------------------------------------------------------------------
  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
  function finite(v, fallback) { return typeof v === 'number' && isFinite(v) ? v : fallback; }
  function db(v) { return v > 1e-9 ? 20 * Math.log10(v) : -60; }
  function round1(v) { return Math.round(v * 10) / 10; }

  function percentile(sorted, p) {
    if (!sorted.length) return 0;
    var idx = (sorted.length - 1) * p;
    var lo = Math.floor(idx), hi = Math.min(sorted.length - 1, lo + 1);
    var f = idx - lo;
    return sorted[lo] * (1 - f) + sorted[hi] * f;
  }

  // ---------------------------------------------------------------------------
  // Radix-2 iterative FFT (cached plans, caller-owned buffers)
  // ---------------------------------------------------------------------------
  var fftPlans = typeof Map !== 'undefined' ? new Map() : null;
  var fftPlanCache = {};
  function getFFT(n) {
    var plan = fftPlans ? fftPlans.get(n) : fftPlanCache[n];
    if (plan) return plan;
    var bits = Math.round(Math.log(n) / Math.LN2);
    var rev = new Uint32Array(n);
    for (var i = 0; i < n; i++) {
      var r = 0, x = i;
      for (var b = 0; b < bits; b++) { r = (r << 1) | (x & 1); x >>= 1; }
      rev[i] = r;
    }
    var half = n >> 1;
    var cosT = new Float64Array(half);
    var sinT = new Float64Array(half);
    for (i = 0; i < half; i++) {
      cosT[i] = Math.cos(TWO_PI * i / n);
      sinT[i] = -Math.sin(TWO_PI * i / n);
    }
    plan = { n: n, rev: rev, cos: cosT, sin: sinT };
    if (fftPlans) fftPlans.set(n, plan); else fftPlanCache[n] = plan;
    return plan;
  }

  function fft(re, im, plan) {
    var n = plan.n, rev = plan.rev, cosT = plan.cos, sinT = plan.sin;
    var i, j, tmp;
    for (i = 0; i < n; i++) {
      j = rev[i];
      if (j > i) {
        tmp = re[i]; re[i] = re[j]; re[j] = tmp;
        tmp = im[i]; im[i] = im[j]; im[j] = tmp;
      }
    }
    for (var len = 2; len <= n; len <<= 1) {
      var halfLen = len >> 1;
      var step = n / len;
      for (i = 0; i < n; i += len) {
        var k = 0;
        for (j = 0; j < halfLen; j++, k += step) {
          var a = i + j, b = a + halfLen;
          var wr = cosT[k], wi = sinT[k];
          var tr = wr * re[b] - wi * im[b];
          var ti = wr * im[b] + wi * re[b];
          re[b] = re[a] - tr; im[b] = im[a] - ti;
          re[a] += tr; im[a] += ti;
        }
      }
    }
  }

  function hannWindow(n) {
    var w = new Float64Array(n);
    for (var i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos(TWO_PI * i / (n - 1));
    return w;
  }

  // ---------------------------------------------------------------------------
  // Input normalisation
  // ---------------------------------------------------------------------------
  function extractChannels(buf) {
    var list = [];
    if (!buf) return list;
    var nCh = 0;
    if (typeof buf.getChannelData === 'function') {
      nCh = finite(Number(buf.numberOfChannels), 0);
      if (!nCh && typeof buf.channels === 'number') nCh = finite(buf.channels, 0);
      if (!nCh) nCh = 1;
      nCh = Math.min(32, Math.max(1, Math.round(nCh)));
      for (var c = 0; c < nCh; c++) {
        try {
          var d = buf.getChannelData(c);
          if (d && typeof d.length === 'number' && d.length > 0) list.push(d);
        } catch (e) { /* ignore broken channel */ }
      }
      return list;
    }
    var arr = Array.isArray(buf.channels) ? buf.channels : (Array.isArray(buf) ? buf : null);
    if (arr) {
      for (var i = 0; i < arr.length && i < 32; i++) {
        if (arr[i] && typeof arr[i].length === 'number' && arr[i].length > 0) list.push(arr[i]);
      }
    }
    return list;
  }

  // Integer-factor box-filter decimation (~11 kHz target). Box averaging is a
  // cheap anti-alias filter and keeps sample-time arithmetic exact.
  function downsample(mono, sr) {
    var factor = Math.max(1, Math.round(sr / 11025));
    if (factor === 1) return { data: mono, sampleRate: sr, factor: 1 };
    var outLen = Math.floor(mono.length / factor);
    var out = new Float32Array(outLen);
    for (var i = 0; i < outLen; i++) {
      var base = i * factor, s = 0;
      for (var j = 0; j < factor; j++) s += mono[base + j];
      out[i] = s / factor;
    }
    return { data: out, sampleRate: sr / factor, factor: factor };
  }

  // ---------------------------------------------------------------------------
  // Onset strength (spectral flux, log-compressed) + tempo
  // ---------------------------------------------------------------------------
  var ONSET_N = 512, ONSET_HOP = 128;
  var onsetWin = null, fluxWin = null;

  // Remove a moving local mean (window ~1.5 s) from an ODF; suppresses slow drift.
  function detrendODF(src, frames, radius) {
    var prefix = new Float64Array(frames + 1), out = new Float64Array(frames);
    for (var f = 0; f < frames; f++) prefix[f + 1] = prefix[f] + src[f];
    for (f = 0; f < frames; f++) {
      var a = Math.max(0, f - radius), b = Math.min(frames, f + radius + 1);
      out[f] = src[f] - (prefix[b] - prefix[a]) / (b - a);
    }
    return out;
  }

  function computeOnsetEnvelope(ds, dsSr, maxSamples) {
    var usable = Math.min(ds.length, maxSamples);
    var frames = usable >= ONSET_N ? 1 + Math.floor((usable - ONSET_N) / ONSET_HOP) : 0;
    var env = new Float64Array(Math.max(0, frames));
    if (frames < 8) return { env: env, raw: env, fps: dsSr / ONSET_HOP, frames: frames };

    if (!onsetWin) onsetWin = hannWindow(ONSET_N);
    var plan = getFFT(ONSET_N);
    var re = new Float64Array(ONSET_N), im = new Float64Array(ONSET_N);
    var bins = ONSET_N >> 1;
    var mag = new Float64Array(bins), prev = new Float64Array(bins);
    var kMin = Math.max(1, Math.floor(35 * ONSET_N / dsSr));
    var kMax = Math.min(bins - 1, Math.ceil(5000 * ONSET_N / dsSr));
    var flux = new Float64Array(frames), eFlux = new Float64Array(frames);
    var norm = 4 / ONSET_N;
    var prevEnergy = 0;

    for (var f = 0; f < frames; f++) {
      var off = f * ONSET_HOP, en = 0;
      for (var i = 0; i < ONSET_N; i++) {
        var smp = ds[off + i];
        en += smp * smp;
        re[i] = smp * onsetWin[i]; im[i] = 0;
      }
      fft(re, im, plan);
      var fl = 0;
      for (var k = 0; k < bins; k++) {
        var m = Math.sqrt(re[k] * re[k] + im[k] * im[k]) * norm;
        // Log compression makes soft onsets count and tames huge transients.
        m = Math.log(1 + 30 * m);
        mag[k] = m;
        if (k >= kMin && k <= kMax) {
          var d = m - prev[k];
          if (d > 0) fl += d;
        }
      }
      flux[f] = f > 0 ? fl : 0;
      // Time-domain energy rise anchors onsets to real attacks; this largely
      // rejects steady-tone spectral-leakage ripple (important for ambient pads).
      if (f > 0) {
        var ed = Math.log(en + 1e-9) - Math.log(prevEnergy + 1e-9);
        eFlux[f] = ed > 0 ? Math.min(ed, 5) : 0;
      }
      prevEnergy = en;
      var tmp = mag; mag = prev; prev = tmp; // prev <- current magnitude frame
    }

    var radius = Math.max(4, Math.round(0.75 * dsSr / ONSET_HOP));
    var sDet = detrendODF(flux, frames, radius);
    var eDet = detrendODF(eFlux, frames, radius);
    var maxV = 0;
    for (f = 0; f < frames; f++) {
      // Spectral flux + energy-onset flux (log-domain energy weighted x10).
      var v = sDet[f] + 10 * eDet[f];
      if (v < 0) v = 0;
      env[f] = v;
      if (v > maxV) maxV = v;
    }
    if (maxV > 1e-7) {
      for (f = 0; f < frames; f++) env[f] /= maxV;
    } else {
      for (f = 0; f < frames; f++) env[f] = 0;
    }
    // Tiny 3-tap smoothing improves tolerance to frame quantisation/jitter.
    var smooth = new Float64Array(frames);
    maxV = 0;
    for (f = 0; f < frames; f++) {
      var l = f > 0 ? env[f - 1] : 0, r = f + 1 < frames ? env[f + 1] : 0;
      smooth[f] = 0.25 * l + 0.5 * env[f] + 0.25 * r;
      if (smooth[f] > maxV) maxV = smooth[f];
    }
    if (maxV > 1e-7) for (f = 0; f < frames; f++) smooth[f] /= maxV;
    return { env: smooth, raw: env, fps: dsSr / ONSET_HOP, frames: frames };
  }

  function acfAt(acf, lag) {
    if (lag <= 0 || lag >= acf.length - 1) return 0;
    var i = Math.floor(lag), f = lag - i;
    return acf[i] * (1 - f) + acf[i + 1] * f;
  }

  function tempoPrior(bpm) {
    // Plateau over the musically common 75-150 BPM octave; gentle roll-off outside.
    if (bpm < 75) return 0.68 + 0.32 * clamp((bpm - 50) / 25, 0, 1);
    if (bpm <= 150) return 1;
    return Math.max(0.6, 1 - 0.4 * clamp((bpm - 150) / 50, 0, 1));
  }

  function estimateTempo(ds, dsSr, maxSamples, silent) {
    var fallback = { bpm: 90, confidence: 0, beatOffset: 0, beats: [], onsetDensity: 0, hasBeat: false };
    if (silent) return fallback;
    var oe = computeOnsetEnvelope(ds, dsSr, maxSamples);
    var env = oe.env, raw = oe.raw, fps = oe.fps, M = oe.frames;
    var analyzedSec = Math.min(ds.length, maxSamples) / dsSr;

    // Onset density from prominent, separated peaks of the smoothed envelope.
    var onsets = 0, maxRaw = 0, i;
    for (i = 0; i < M; i++) if (raw[i] > maxRaw) maxRaw = raw[i];
    if (maxRaw > 1e-6) {
      var lastPeak = -1000;
      for (i = 1; i < M - 1; i++) {
        if (env[i] >= 0.30 && env[i] >= env[i - 1] && env[i] > env[i + 1]) {
          if (i - lastPeak >= 5) { onsets++; lastPeak = i; }
          else if (env[i] > env[lastPeak]) lastPeak = i;
        }
      }
    }
    fallback.onsetDensity = analyzedSec > 0 ? onsets / analyzedSec : 0;
    if (M < 20 || analyzedSec < 2.0) {
      fallback.bpm = 100;
      return fallback;
    }

    // Autocorrelation up to 4 beats at 50 BPM.
    var maxLag = Math.min(M - 2, Math.ceil(4 * 60 * fps / 50) + 2);
    var acf = new Float64Array(maxLag + 1);
    var prefixSq = new Float64Array(M + 1);
    for (i = 0; i < M; i++) prefixSq[i + 1] = prefixSq[i] + env[i] * env[i];
    var totalSq = prefixSq[M];
    if (totalSq < 1e-9) { fallback.bpm = 100; return fallback; }
    for (var lag = 1; lag <= maxLag; lag++) {
      var s = 0, n = M - lag;
      for (i = 0; i < n; i++) s += env[i] * env[i + lag];
      var e1 = prefixSq[M - lag], e2 = totalSq - prefixSq[lag];
      acf[lag] = (e1 > 1e-12 && e2 > 1e-12) ? s / Math.sqrt(e1 * e2) : 0;
    }

    // Weighted harmonic (comb) sum of autocorrelation at 1..4 beat periods.
    var hw = [1.0, 0.6, 0.4, 0.25];
    function rawScore(bpm) {
      var base = 60 * fps / bpm, sum = 0, wsum = 0;
      for (var k = 1; k <= 4; k++) {
        var l = base * k;
        if (l > maxLag) break;
        sum += hw[k - 1] * acfAt(acf, l);
        wsum += hw[k - 1];
      }
      return wsum > 0 ? sum / wsum : 0;
    }

    var grid = [];
    for (var bpm = 50; bpm <= 200.0001; bpm += 0.25) {
      var rs = rawScore(bpm);
      grid.push({ bpm: bpm, raw: rs, score: rs * tempoPrior(bpm) });
    }
    var bestIdx = 0;
    for (i = 1; i < grid.length; i++) if (grid[i].score > grid[bestIdx].score) bestIdx = i;
    var best = grid[bestIdx];
    // Runner-up outside a ±4% tempo neighbourhood (avoids adjacent grid cells).
    var second = 0, secondBpm = 0;
    for (i = 0; i < grid.length; i++) {
      if (Math.abs(grid[i].bpm - best.bpm) > best.bpm * 0.04 + 0.5) {
        if (grid[i].score > second) { second = grid[i].score; secondBpm = grid[i].bpm; }
      }
    }
    // Refine locally.
    var fineBest = { bpm: best.bpm, raw: best.raw, score: best.score };
    var center = best.bpm;
    for (var fb = center - 0.75; fb <= center + 0.7501; fb += 0.025) {
      if (fb < 45 || fb > 205) continue;
      var fr = rawScore(fb);
      var fs = fr * tempoPrior(fb);
      if (fs > fineBest.score) fineBest = { bpm: fb, raw: fr, score: fs };
    }
    var chosenBpm = fineBest.bpm;

    var s1 = fineBest.score;
    var prominence = clamp((s1 - second) / Math.max(0.12, 0.35 * s1), 0, 1);
    var strength = clamp((s1 - 0.22) / 0.38, 0, 1);
    var conf = clamp(prominence * (0.35 + 0.65 * strength), 0, 0.99);
    var preBpm = fineBest.bpm, preConf = conf;
    // General weak-periodicity guard.
    if (s1 < 0.20) conf = Math.min(conf, 0.15);
    // Low-confidence results are pulled toward a neutral ~100 BPM estimate.
    if (conf < 0.35) {
      var w = clamp(conf / 0.35, 0, 1) * 0.35;
      chosenBpm = clamp(100 + (chosenBpm - 100) * w, 90, 110);
    }
    chosenBpm = clamp(chosenBpm, 50, 200);

    // Beat phase: grid-search phase offsets for maximum onset alignment.
    var periodFrames = 60 * fps / chosenBpm;
    var beatLen = 60 / chosenBpm;
    var steps = Math.max(16, Math.ceil(periodFrames * 4));
    var bestPhase = 0, bestPhaseScore = -1;
    function envAt(pos) {
      if (pos < 0 || pos > M - 1) return 0;
      var a = Math.floor(pos), f = pos - a;
      return a + 1 < M ? env[a] * (1 - f) + env[a + 1] * f : env[a];
    }
    for (var st = 0; st < steps; st++) {
      var ph = st / steps * periodFrames;
      var sc = 0, cnt = 0;
      for (var pos = ph; pos <= M - 1; pos += periodFrames) { sc += envAt(pos); cnt++; }
      if (cnt > 0) sc /= cnt;
      if (sc > bestPhaseScore) { bestPhaseScore = sc; bestPhase = ph; }
    }
    // Sub-step refinement.
    var coarsePh = bestPhase, bestFine = bestPhaseScore;
    for (var dp = -0.2; dp <= 0.2001; dp += 0.05) {
      var p2 = coarsePh + dp;
      if (p2 < 0) p2 += periodFrames; if (p2 >= periodFrames) p2 -= periodFrames;
      var sc2 = 0, cnt2 = 0;
      for (var q = p2; q <= M - 1; q += periodFrames) { sc2 += envAt(q); cnt2++; }
      if (cnt2 > 0 && sc2 / cnt2 > bestFine) { bestFine = sc2 / cnt2; bestPhase = p2; }
    }
    // Frame f is centred at (f*hop + N/2)/sr; map phase to absolute time mod beat.
    var phaseSec = (bestPhase * ONSET_HOP + ONSET_N / 2) / dsSr;
    var offset = phaseSec % beatLen;
    if (offset < 0) offset += beatLen;

    // If there is essentially no onset evidence, keep neutral tempo/no beats.
    if (maxRaw < 1e-5 || s1 < 0.05) {
      fallback.bpm = 100;
      fallback.confidence = 0;
      fallback.hasBeat = false;
      return fallback;
    }

    var bpmRounded = round1(chosenBpm);
    if (bpmRounded >= 199.95) bpmRounded = 200;
    return {
      bpm: bpmRounded,
      confidence: finite(conf, 0),
      beatOffset: finite(offset, 0),
      beatLength: beatLen,
      phaseScore: bestFine,
      rawStrength: fineBest.raw,
      _preBpm: preBpm, _preConf: preConf, _second: second, _secondBpm: secondBpm, _bestRaw: fineBest.raw,
      onsetDensity: fallback.onsetDensity,
      onsetCounts: onsets,
      hasBeat: true
    };
  }

  function generateBeats(offset, bpm, duration, maxBeats) {
    var out = [];
    if (!(bpm > 0) || !(duration > 0)) return out;
    var period = 60 / bpm;
    if (!(offset >= 0)) offset = 0;
    offset = offset % period;
    // Very light rounding avoids floating point drift blowing up the 0..duration test.
    for (var k = 0; k < (maxBeats || 900); k++) {
      var t = offset + k * period;
      if (t > duration + 1e-7) break;
      out.push(Math.round(Math.min(t, duration) * 1000) / 1000);
    }
    return out;
  }

  // ---------------------------------------------------------------------------
  // Key detection: FFT peaks -> chroma -> Krumhansl-Schmuckler correlation
  // ---------------------------------------------------------------------------
  var KEY_N = 4096;
  var keyWin = null;

  function detectKey(ds, dsSr, analysisSamples, silent) {
    var fallback = {
      key: 'C Major', keyRoot: 0, keyMode: 'Major', keyConfidence: 0, keyCamelot: '8B',
      spectralCentroid: 0
    };
    if (silent) return fallback;
    var L = Math.min(ds.length, analysisSamples);
    if (L < 1024) return fallback;
    if (!keyWin) keyWin = hannWindow(KEY_N);
    var plan = getFFT(KEY_N);
    var re = new Float64Array(KEY_N), im = new Float64Array(KEY_N);
    var mag = new Float64Array(KEY_N >> 1);
    var chroma = new Float64Array(12);
    var centroidSum = 0, centroidWeight = 0;
    var frames = KEY_FRAMES;
    var lastStart = Math.max(0, L - KEY_N);
    var binHz = dsSr / KEY_N;
    var kMin = Math.max(1, Math.ceil(65 / binHz));
    var kMax = Math.min((KEY_N >> 1) - 2, Math.floor(2100 / binHz));
    var kCentMax = Math.min((KEY_N >> 1) - 1, Math.floor(5000 / binHz));

    for (var fi = 0; fi < frames; fi++) {
      var start = frames > 1 ? Math.round(fi * lastStart / (frames - 1)) : 0;
      for (var i = 0; i < KEY_N; i++) {
        var idx = start + i;
        re[i] = idx < L ? ds[idx] * keyWin[i] : 0;
        im[i] = 0;
      }
      fft(re, im, plan);
      var half = KEY_N >> 1;
      for (var k = 0; k <= kCentMax; k++) {
        mag[k] = Math.sqrt(re[k] * re[k] + im[k] * im[k]);
      }
      // Spectral centroid (lightweight, magnitude-weighted, 50 Hz .. 5 kHz).
      var cNum = 0, cDen = 0;
      for (k = Math.max(1, Math.floor(50 / binHz)); k <= kCentMax; k++) {
        cNum += k * binHz * mag[k]; cDen += mag[k];
      }
      if (cDen > 1e-9) { centroidSum += cNum / cDen; centroidWeight += 1; }

      // Map local spectral peaks (parabolic log-magnitude interpolation) to pitch classes.
      for (k = kMin; k <= kMax; k++) {
        var m0 = mag[k];
        if (m0 <= 1e-7) continue;
        if (!(m0 > mag[k - 1] && m0 >= mag[k + 1])) continue;
        var l0 = Math.log(mag[k - 1] + 1e-12), l1 = Math.log(m0 + 1e-12), l2 = Math.log(mag[k + 1] + 1e-12);
        var denom = l0 - 2 * l1 + l2;
        var delta = Math.abs(denom) > 1e-12 ? 0.5 * (l0 - l2) / denom : 0;
        delta = clamp(delta, -0.5, 0.5);
        var freq = (k + delta) * binHz;
        if (freq < 62 || freq > 2200) continue;
        var midi = 69 + 12 * Math.log(freq / 440) / Math.LN2;
        var nearest = Math.round(midi);
        var cents = Math.abs(midi - nearest);
        if (cents > 0.38) continue;
        var pc = ((nearest % 12) + 12) % 12;
        // Magnitude^1.2 tempers broadband/noisy peaks while retaining dynamics.
        chroma[pc] += Math.pow(m0, 1.2) * (1 - 0.5 * cents / 0.38);
      }
    }

    var spectralCentroid = centroidWeight > 0 ? centroidSum / centroidWeight : 0;

    // Correlate against rotated Krumhansl-Kessler profiles.
    var cMean = 0, cNorm = 0;
    for (i = 0; i < 12; i++) cMean += chroma[i];
    cMean /= 12;
    for (i = 0; i < 12; i++) { var d0 = chroma[i] - cMean; cNorm += d0 * d0; }
    cNorm = Math.sqrt(cNorm);
    if (cNorm < 1e-9) { fallback.spectralCentroid = spectralCentroid; return fallback; }

    var results = [];
    for (var mode = 0; mode < 2; mode++) {
      var prof = mode === 0 ? KS_MAJOR : KS_MINOR;
      var pMean = 0, pNorm = 0, pi;
      for (pi = 0; pi < 12; pi++) pMean += prof[pi];
      pMean /= 12;
      for (pi = 0; pi < 12; pi++) { var dp = prof[pi] - pMean; pNorm += dp * dp; }
      pNorm = Math.sqrt(pNorm);
      for (var root = 0; root < 12; root++) {
        var dot = 0;
        for (pi = 0; pi < 12; pi++) {
          // profile index pi corresponds to scale degree pi of this root
          dot += (chroma[(root + pi) % 12] - cMean) * (prof[pi] - pMean);
        }
        var corr = dot / (cNorm * pNorm);
        results.push({ root: root, mode: mode, score: corr });
      }
    }
    results.sort(function (a, b) { return b.score - a.score; });
    var top = results[0];
    // Runner-up: best candidate with a different tonic OR mode (same root parallel key).
    var secondScore = results[1].score;
    // Correlations are tightly packed; map margin to a calibrated 0..1 confidence.
    var margin = top.score - secondScore;
    var conf = clamp(margin / 0.16, 0, 1);
    // Very flat/noisy chroma gives low absolute correlation; temper confidence.
    if (top.score < 0.45) conf *= clamp((top.score - 0.15) / 0.3, 0, 1);
    conf = round1(conf * 100) / 100;
    conf = clamp(conf, 0, 1);

    var modeName = top.mode === 0 ? 'Major' : 'Minor';
    return {
      key: NOTE_NAMES[top.root] + ' ' + modeName,
      keyRoot: top.root,
      keyMode: modeName,
      keyConfidence: finite(conf, 0),
      keyCamelot: top.mode === 0 ? CAMELOT_MAJOR[top.root] : CAMELOT_MINOR[top.root],
      spectralCentroid: finite(spectralCentroid, 0),
      keyCorrelation: top.score
    };
  }

  // ---------------------------------------------------------------------------
  // Energy curve (RMS + FFT 3-band split), 120 evenly-spaced buckets
  // ---------------------------------------------------------------------------
  function computeEnergyCurve(ds, dsSr, duration, silent, curveN) {
    var N = curveN || CURVE_POINTS;
    var points = new Array(N);
    var tStep = duration / N;
    for (var i = 0; i < N; i++) {
      points[i] = { t: (i + 0.5) * tStep, v: 0, bass: 0, mid: 0, high: 0 };
    }
    if (silent || ds.length === 0) {
      return { points: points, rmsVals: new Float64Array(N) };
    }
    var D = ds.length;
    var rmsVals = new Float64Array(N);
    var bassVals = new Float64Array(N), midVals = new Float64Array(N), highVals = new Float64Array(N);

    // Time-domain bucket RMS.
    for (i = 0; i < N; i++) {
      var a = Math.floor(i * D / N), b = Math.floor((i + 1) * D / N);
      if (b <= a) { rmsVals[i] = 0; continue; }
      var sum = 0;
      for (var s = a; s < b; s++) { var x = ds[s]; sum += x * x; }
      rmsVals[i] = Math.sqrt(sum / (b - a));
    }

    // Spectral 3-band energy on a 4096 Hann window centred on each bucket.
    var plan = getFFT(KEY_N);
    var win = keyWin || (keyWin = hannWindow(KEY_N));
    var re = new Float64Array(KEY_N), im = new Float64Array(KEY_N);
    var half = KEY_N >> 1;
    var binHz = dsSr / KEY_N;
    var kLowLo = Math.max(1, Math.floor(25 / binHz));
    var kLowHi = Math.floor(200 / binHz);
    var kMidHi = Math.min(half - 1, Math.floor(2000 / binHz));
    var kHighHi = half - 1;
    for (i = 0; i < N; i++) {
      var center = Math.floor((i + 0.5) * D / N);
      var start = center - (KEY_N >> 1);
      var base = Math.max(0, -start);
      var end = Math.min(KEY_N, D - start);
      for (var j = 0; j < base; j++) { re[j] = 0; im[j] = 0; }
      for (j = base; j < end; j++) { re[j] = ds[start + j] * win[j]; im[j] = 0; }
      for (j = Math.max(base, end); j < KEY_N; j++) { re[j] = 0; im[j] = 0; }
      fft(re, im, plan);
      var eb = 0, em = 0, eh = 0;
      for (var k = kLowLo; k <= kLowHi; k++) eb += re[k] * re[k] + im[k] * im[k];
      for (k = kLowHi + 1; k <= kMidHi; k++) em += re[k] * re[k] + im[k] * im[k];
      for (k = kMidHi + 1; k <= kHighHi; k++) eh += re[k] * re[k] + im[k] * im[k];
      bassVals[i] = Math.sqrt(eb);
      midVals[i] = Math.sqrt(em);
      highVals[i] = Math.sqrt(eh);
    }

    function normalize(vals) {
      var sorted = Array.prototype.slice.call(vals).sort(function (x, y) { return x - y; });
      var p95 = percentile(sorted, 0.95);
      var denom = Math.max(p95, 1e-9);
      var out = new Float64Array(N);
      for (var q = 0; q < N; q++) out[q] = clamp(vals[q] / denom, 0, 1);
      return out;
    }
    var nv = normalize(rmsVals), nb = normalize(bassVals), nm = normalize(midVals), nh = normalize(highVals);
    for (i = 0; i < N; i++) {
      points[i].v = finite(nv[i], 0);
      points[i].bass = finite(nb[i], 0);
      points[i].mid = finite(nm[i], 0);
      points[i].high = finite(nh[i], 0);
    }
    return { points: points, rmsVals: rmsVals };
  }

  // ---------------------------------------------------------------------------
  // Sections: piecewise-constant DP segmentation + energy labels
  // ---------------------------------------------------------------------------
  function movingAverage(arr, radius) {
    var n = arr.length, out = new Float64Array(n), prefix = new Float64Array(n + 1);
    for (var i = 0; i < n; i++) prefix[i + 1] = prefix[i] + arr[i];
    for (i = 0; i < n; i++) {
      var a = Math.max(0, i - radius), b = Math.min(n, i + radius + 1);
      out[i] = (prefix[b] - prefix[a]) / (b - a);
    }
    return out;
  }

  // Optimal K-segment partition of y[0..N) minimising within-segment SSE, with
  // each segment at least minLen samples. O(K*N^2), N=120 => trivial.
  function segmentDP(y, K, minLen) {
    var N = y.length;
    var ps = new Float64Array(N + 1), ps2 = new Float64Array(N + 1);
    for (var i = 0; i < N; i++) { ps[i + 1] = ps[i] + y[i]; ps2[i + 1] = ps2[i] + y[i] * y[i]; }
    function cost(a, b) {
      var len = b - a, s = ps[b] - ps[a];
      return (ps2[b] - ps2[a]) - s * s / len;
    }
    var INF = 1e100;
    var prev = [], cur = [], bp = [];
    for (var k = 0; k <= K; k++) {
      prev.push(new Float64Array(N + 1).fill(INF));
      cur.push(null); bp.push(new Int16Array(N + 1).fill(-1));
    }
    prev[0][0] = 0;
    for (k = 1; k <= K; k++) {
      var dpk = prev.slice(0, k + 1);
      var prevDp = prev[k - 1], curDp = new Float64Array(N + 1).fill(INF), bpk = bp[k];
      for (var j = k * minLen; j <= N - (K - k) * minLen; j++) {
        var pMin = (k - 1) * minLen;
        var pMax = Math.min(j - minLen, N - (K - k + 1) * minLen);
        if (k === 1) pMax = 0;
        var best = INF, bestP = -1;
        for (var p = pMin; p <= pMax; p++) {
          var v = prevDp[p] + cost(p, j);
          if (v < best) { best = v; bestP = p; }
        }
        curDp[j] = best; bpk[j] = bestP;
      }
      prev[k] = curDp;
      if (!prev[k]) prev[k] = curDp;
    }
    var bounds = new Array(K + 1);
    bounds[K] = N;
    var j2 = N;
    for (k = K; k >= 1; k--) {
      var p2 = bp[k][j2];
      bounds[k - 1] = p2;
      j2 = p2;
    }
    // Guard against degenerate backtracking.
    for (k = 0; k <= K; k++) if (!(bounds[k] >= 0 && bounds[k] <= N)) return null;
    bounds[0] = 0; bounds[K] = N;
    for (k = 1; k < K; k++) if (bounds[k] <= bounds[k - 1]) return null;
    return bounds;
  }

  function pctEnergy(points, a, b, N) {
    var s = 0;
    for (var i = a; i < b; i++) s += points[i].v;
    return clamp((s / Math.max(1, b - a)) * 100, 0, 100);
  }

  function buildSections(points, duration, silent) {
    var N = points.length;
    if (!(duration > 0) || N === 0) {
      return duration > 0 ? [{ label: 'Verse', start: 0, end: Math.max(0, duration), energy: 0 }] : [];
    }
    if (silent) {
      return [{ label: 'Verse', start: 0, end: duration, energy: 0 }];
    }
    var v = new Float64Array(N);
    for (var i = 0; i < N; i++) v[i] = points[i].v;

    function makeFlat4() {
      var labels = ['Intro', 'Verse', 'Chorus', 'Outro'];
      var out = [], cuts = [0, 0.25, 0.5, 0.75, 1];
      for (var q = 0; q < 4; q++) {
        var a = Math.round(cuts[q] * N), b = Math.round(cuts[q + 1] * N);
        out.push({
          label: labels[q],
          start: q === 0 ? 0 : duration * cuts[q],
          end: q === 3 ? duration : duration * cuts[q + 1],
          energy: Math.round(pctEnergy(points, a, b, N) * 10) / 10
        });
      }
      return out;
    }

    // Very short tracks: 1-3 coarse sections.
    if (duration <= 3.0) {
      return [{ label: 'Verse', start: 0, end: duration, energy: Math.round(pctEnergy(points, 0, N, N) * 10) / 10 }];
    }
    if (duration <= 8.0) {
      var thirds = [[0, 'Intro'], [1, 'Chorus'], [2, 'Outro']];
      var res = [];
      for (i = 0; i < 3; i++) {
        var a0 = Math.round(i * N / 3), b0 = Math.round((i + 1) * N / 3);
        res.push({
          label: thirds[i][1],
          start: i === 0 ? 0 : duration * i / 3,
          end: i === 2 ? duration : duration * (i + 1) / 3,
          energy: Math.round(pctEnergy(points, a0, b0, N) * 10) / 10
        });
      }
      return res;
    }

    // Smooth to suppress beat-level ripple while preserving section-scale changes.
    var radius = Math.max(2, Math.min(7, Math.round(N * 0.05)));
    var s = movingAverage(v, radius);
    var sorted = Array.prototype.slice.call(s).sort(function (a, b) { return a - b; });
    var p10 = percentile(sorted, 0.10), p90 = percentile(sorted, 0.90);
    var spread = p90 - p10;

    // Flat-energy tracks: sensible position-based sections.
    // (Threshold scales with normalisation; click ripples are well below 0.16.)
    if (spread < 0.16) return makeFlat4();

    var targetK = Math.round(duration / 18) + 3;
    if (duration < 24) targetK = 4;
    targetK = clamp(targetK, 4, 9);
    var minSec = duration >= 24 ? 6 : Math.max(1.2, duration / 5);
    var minLen = Math.ceil(minSec * N / duration);
    var maxK = Math.min(9, Math.floor(N / minLen));
    if (maxK < 4) { minLen = Math.floor(N / 4); maxK = 4; }
    var K = Math.min(targetK, maxK);
    if (K < 4) return makeFlat4();

    var bounds = segmentDP(s, K, minLen);
    if (!bounds) return makeFlat4();

    var energies = [], eMin = 100, eMax = 0;
    for (var k = 0; k < K; k++) {
      var e = pctEnergy(points, bounds[k], bounds[k + 1], N);
      energies.push(e);
      if (e < eMin) eMin = e;
      if (e > eMax) eMax = e;
    }
    var range = eMax - eMin;
    if (range < 2) return makeFlat4();
    var r = energies.map(function (e) { return (e - eMin) / range; });

    var labels = new Array(K);
    for (k = 0; k < K; k++) {
      if (k === 0 && r[k] <= 0.42) { labels[k] = 'Intro'; continue; }
      if (k === K - 1 && r[k] <= 0.42) { labels[k] = 'Outro'; continue; }
      if (r[k] >= 0.72) { labels[k] = 'Chorus'; continue; }
      var prevR = k > 0 ? r[k - 1] : -1;
      var nextR = k < K - 1 ? r[k + 1] : -1;
      var isDip = k > 0 && k < K - 1 && r[k] < 0.45 && r[k] < prevR - 0.06 && r[k] < nextR - 0.06;
      var isRising = k < K - 1 && nextR - r[k] > 0.18 && nextR > 0.6;
      if (isDip) labels[k] = 'Bridge';
      else if (isRising) labels[k] = 'Lift';
      else if (k === 0 && nextR > 0.6) labels[k] = 'Lift';
      else labels[k] = 'Verse';
    }
    // Guarantee at least one Chorus label.
    var hasChorus = labels.indexOf('Chorus') !== -1;
    if (!hasChorus) {
      var maxIdx = 0;
      for (k = 1; k < K; k++) if (energies[k] > energies[maxIdx]) maxIdx = k;
      labels[maxIdx] = 'Chorus';
    }

    var sections = [];
    for (k = 0; k < K; k++) {
      var start = k === 0 ? 0 : duration * bounds[k] / N;
      var end = k === K - 1 ? duration : duration * bounds[k + 1] / N;
      sections.push({
        label: labels[k],
        start: start,
        end: end,
        energy: Math.round(energies[k] * 10) / 10
      });
    }
    return sections;
  }

  // ---------------------------------------------------------------------------
  // Mood + energy score
  // ---------------------------------------------------------------------------
  function classifyMood(energy, bpm, bpmConfidence, keyMode, onsetDensity, spectralCentroid) {
    var bright = spectralCentroid >= 1050;
    var dark = spectralCentroid > 0 && spectralCentroid < 480;
    var mood;
    if (energy < 1) return { mood: 'Serene', moodNote: 'Soft • still • spacious' };
    if (energy >= 80 && bright && onsetDensity >= 2.2) {
      mood = 'Intense';
    } else if (energy >= 68 && bpm >= 118) {
      mood = 'Euphoric';
    } else if (energy >= 55 && bpm >= 70) {
      if (bright && energy >= 62 && bpm >= 100) mood = 'Playful';
      else if (keyMode === 'Major') mood = (energy >= 62 && bpm >= 105) ? 'Playful' : 'Romantic';
      else mood = energy >= 64 ? 'Playful' : 'Dreamy';
    } else if (energy < 40) {
      // Low-energy: only bright, confident rhythmic material escapes Serene/Playful.
      if (keyMode === 'Major') mood = (bpmConfidence >= 0.4 && onsetDensity >= 1.0 && bpm >= 105) ? 'Playful' : 'Serene';
      else mood = onsetDensity < 0.8 ? 'Dreamy' : 'Melancholic';
    } else if (bpm < 100) {
      if (keyMode === 'Minor') mood = energy >= 48 ? 'Melancholic' : (onsetDensity < 0.9 ? 'Dreamy' : 'Nostalgic');
      else mood = energy >= 47 ? 'Romantic' : (energy >= 42 ? 'Nostalgic' : 'Serene');
    } else {
      if (keyMode === 'Major') mood = bright ? 'Playful' : 'Nostalgic';
      else mood = bright ? 'Intense' : 'Nostalgic';
    }
    if (MOODS.indexOf(mood) === -1) mood = 'Nostalgic';

    var tempoWord = bpm >= 135 ? 'driving' : bpm >= 105 ? 'pulsing' : bpm >= 85 ? 'steady' : 'gentle';
    var toneWord = bright ? 'bright' : dark ? 'warm' : 'clear';
    var modeWord = keyMode === 'Major' ? (energy >= 55 ? 'uplifting' : 'hopeful') : (energy >= 55 ? 'dramatic' : 'introspective');
    return { mood: mood, moodNote: toneWord.charAt(0).toUpperCase() + toneWord.slice(1) + ' • ' + tempoWord + ' • ' + modeWord };
  }

  // ---------------------------------------------------------------------------
  // Defaults / public API
  // ---------------------------------------------------------------------------
  function silentResult(duration, sampleRate, channels, curveN) {
    var N = curveN || CURVE_POINTS;
    var curve = [];
    if (duration > 0) {
      var tStep = duration / N;
      for (var i = 0; i < N; i++) curve.push({ t: (i + 0.5) * tStep, v: 0, bass: 0, mid: 0, high: 0 });
    }
    var peaks = new Array(PEAK_COUNT).fill(0);
    var sections = duration > 0 ? [{ label: 'Verse', start: 0, end: duration, energy: 0 }] : [];
    return {
      duration: duration, sampleRate: sampleRate, channels: channels,
      bpm: 90, bpmConfidence: 0, beatOffset: 0, beats: [],
      key: 'C Major', keyRoot: 0, keyMode: 'Major', keyConfidence: 0, keyCamelot: '8B',
      energy: 0, loudnessDb: -60, peakDb: -60, dynamicRangeDb: 0,
      mood: 'Serene', moodNote: 'Soft • still • spacious',
      peaks: peaks, energyCurve: curve, sections: sections,
      stats: { zeroCrossingRate: 0, spectralCentroid: 0, onsetDensity: 0, avgRms: 0 }
    };
  }

  function analyzeChannels(channels, sampleRate, opts) {
    opts = opts || {};
    var sr = finite(Number(sampleRate), 0);
    if (!(sr > 0)) sr = 44100;
    var firstLen = channels.length && channels[0] && channels[0].length ? channels[0].length : 0;
    if (!channels.length) return silentResult(0, sr, 1);
    var nCh = channels.length;
    var len = 0;
    for (var c = 0; c < nCh; c++) if (channels[c].length > len) len = channels[c].length;
    if (!(len > 0)) return silentResult(0, sr, nCh);
    var duration = len / sr;

    // Downmix + true peak + power + zero-crossing statistics + waveform peaks.
    // Non-finite samples (corrupt decoders) are treated as zero everywhere.
    var mono = new Float32Array(len);
    var invCh = 1 / nCh;
    var peakAbs = 0, sumSqAll = 0, sampleCount = 0;
    var peakBuckets = new Float32Array(PEAK_COUNT);
    if (nCh > 1) {
      for (var i = 0; i < len; i++) {
        var msum = 0;
        for (var cc = 0; cc < nCh; cc++) {
          var chd = channels[cc];
          if (i < chd.length) { var rv = chd[i]; if (rv === rv && rv !== Infinity && rv !== -Infinity) msum += rv; }
        }
        mono[i] = msum * invCh;
      }
    }
    for (c = 0; c < nCh; c++) {
      var data = channels[c], clen = data.length;
      for (i = 0; i < clen; i++) {
        var x = data[i];
        if (!(x > -1e30 && x < 1e30)) x = 0; // NaN guard (+ Infinity guard)
        if (nCh === 1) mono[i] = x;
        var ax = x < 0 ? -x : x;
        if (ax > peakAbs) peakAbs = ax;
        sumSqAll += x * x;
        sampleCount++;
        var bi = Math.floor(i * PEAK_COUNT / clen);
        if (bi >= PEAK_COUNT) bi = PEAK_COUNT - 1;
        if (ax > peakBuckets[bi]) peakBuckets[bi] = ax;
      }
    }
    var peaks = new Array(PEAK_COUNT);
    if (peakAbs > 0) {
      for (i = 0; i < PEAK_COUNT; i++) peaks[i] = round1(clamp(peakBuckets[i] / peakAbs, 0, 1) * 1000) / 1000;
    } else {
      for (i = 0; i < PEAK_COUNT; i++) peaks[i] = 0;
    }
    var rmsLinear = sampleCount > 0 ? Math.sqrt(sumSqAll / sampleCount) : 0;
    var silent = !(peakAbs >= SILENCE_PEAK) || !(rmsLinear > 1e-7);
    var loudnessDb = silent ? -60 : Math.max(-60, Math.min(6, db(rmsLinear)));
    var peakDb = silent ? -60 : Math.max(-60, Math.min(6, db(peakAbs)));

    // Zero-crossing rate on downmixed mono signal.
    var zc = 0, prevSign = mono[0] >= 0;
    for (i = 1; i < len; i++) {
      var sign = mono[i] >= 0;
      if (sign !== prevSign) { zc++; prevSign = sign; }
    }
    var zeroCrossingRate = len > 0 ? zc / len : 0;

    // Downsample for spectral work.
    var dsObj = downsample(mono, sr);
    var ds = dsObj.data, dsSr = dsObj.sampleRate;
    var maxAnalyze = finite(Number(opts.maxAnalyzeSeconds), 0);
    var analysisSamples = (maxAnalyze > 0 && maxAnalyze < duration) ? Math.max(1, Math.floor(maxAnalyze * dsSr)) : ds.length;

    if (silent) {
      var sr0 = silentResult(duration, sr, nCh);
      sr0.peaks = peaks;
      return sr0;
    }

    // Core analyses (each independently guarded by the outer try/catch + local fallbacks).
    // Material shorter than 0.5 s has too little context for tempo/key: keep safe defaults.
    var veryShort = duration < 0.5;
    var tempo = veryShort
      ? { bpm: 90, confidence: 0, beatOffset: 0, onsetDensity: 0, onsetCounts: 0, hasBeat: false }
      : estimateTempo(ds, dsSr, analysisSamples, silent);
    var keyInfo = veryShort
      ? { key: 'C Major', keyRoot: 0, keyMode: 'Major', keyConfidence: 0, keyCamelot: '8B', spectralCentroid: 0 }
      : detectKey(ds, dsSr, analysisSamples, silent);
    var curveObj = computeEnergyCurve(ds, dsSr, duration, silent, CURVE_POINTS);
    var points = curveObj.points;
    var rmsVals = curveObj.rmsVals;

    // Dynamic range: p95 - p10 of bucket RMS in dB, clamped 0..40.
    var rmsSorted = Array.prototype.slice.call(rmsVals).sort(function (a, b) { return a - b; });
    var rmsP10 = percentile(rmsSorted, 0.10), rmsP95 = percentile(rmsSorted, 0.95);
    var dynRange = Math.max(0, db(rmsP95) - db(rmsP10));
    if (!(dynRange === dynRange)) dynRange = 0;
    dynRange = clamp(dynRange, 0, 40);

    // Perceived energy score 0..100. Rhythm/onset evidence and tempo confidence
    // matter most; sustained loudness alone should not make an ambient pad "energetic".
    var tempoConf = clamp(finite(tempo.confidence, 0), 0, 1);
    var loudTerm = clamp((loudnessDb + 36) / 28, 0, 1);                            // -36 dB -> 0, -8 dB -> 1
    var tempoTerm = clamp((tempo.bpm - 60) / 100, 0, 1) * (0.35 + 0.65 * tempoConf);
    var onsetTerm = clamp(((tempo.onsetDensity || 0) - 0.15) / 2.2, 0, 1);
    var centroid = keyInfo.spectralCentroid || 0;
    var brightTerm = clamp((centroid - 150) / 2000, 0, 1);
    var densityTerm = clamp(1 - dynRange / 30, 0, 1);
    var energy = 100 * (0.27 * loudTerm + 0.22 * tempoTerm + 0.27 * onsetTerm + 0.14 * brightTerm + 0.10 * densityTerm);
    energy = clamp(energy, 0, 100);
    if (!(energy === energy)) energy = 0;

    var moodInfo = classifyMood(energy, tempo.bpm, tempoConf, keyInfo.keyMode, tempo.onsetDensity || 0, centroid);
    var sections = buildSections(points, duration, silent);

    var beats = [];
    var beatOffset = 0;
    if (tempo.hasBeat) {
      beats = generateBeats(tempo.beatOffset, tempo.bpm, duration, 900);
      beatOffset = tempo.beatOffset;
    } else if (veryShort) {
      beats = [];
      beatOffset = 0;
    } else {
      // Neutral pulse for non-silent ambient material with no clear periodicity.
      beatOffset = 0;
      beats = generateBeats(0, tempo.bpm, duration, 900);
    }

    return {
      duration: duration,
      sampleRate: sr,
      channels: nCh,
      bpm: finite(tempo.bpm, 90),
      bpmConfidence: clamp(finite(tempo.confidence, 0), 0, 1),
      beatOffset: finite(beatOffset, 0),
      beats: beats,
      key: keyInfo.key,
      keyRoot: keyInfo.keyRoot,
      keyMode: keyInfo.keyMode,
      keyConfidence: clamp(finite(keyInfo.keyConfidence, 0), 0, 1),
      keyCamelot: keyInfo.keyCamelot,
      energy: round1(energy),
      loudnessDb: Math.round(loudnessDb * 10) / 10,
      peakDb: Math.round(peakDb * 10) / 10,
      dynamicRangeDb: Math.round(dynRange * 10) / 10,
      mood: moodInfo.mood,
      moodNote: moodInfo.moodNote,
      peaks: peaks,
      energyCurve: points,
      sections: sections,
      stats: {
        zeroCrossingRate: finite(zeroCrossingRate, 0),
        spectralCentroid: Math.round(centroid),
        onsetDensity: Math.round((tempo.onsetDensity || 0) * 100) / 100,
        avgRms: rmsLinear,
        onsetCount: tempo.onsetCounts || 0,
        keyCorrelation: finite(keyInfo.keyCorrelation, 0)
      }
    };
  }

  function analyzeBuffer(audioBuffer, opts) {
    opts = opts || {};
    var sr = 44100, nCh = 1;
    try {
      if (audioBuffer) {
        var s = Number(audioBuffer.sampleRate);
        if (s > 0 && isFinite(s)) sr = s;
        var n = Number(audioBuffer.numberOfChannels);
        if (!(n > 0)) n = Number(audioBuffer.channels);
        if (n > 0 && isFinite(n)) nCh = Math.max(1, Math.round(n));
      }
      var channels = extractChannels(audioBuffer);
      if (!channels.length) {
        var dur = 0;
        if (audioBuffer) {
          var l = Number(audioBuffer.length);
          if (l > 0 && isFinite(l)) dur = l / sr;
          else if (Number(audioBuffer.duration) > 0) dur = Number(audioBuffer.duration);
        }
        return silentResult(finite(dur, 0), sr, nCh);
      }
      return analyzeChannels(channels, sr, opts);
    } catch (err) {
      // Absolute safety net: never throw into the UI.
      try {
        var d = 0;
        if (audioBuffer) {
          var l2 = Number(audioBuffer.length);
          if (l2 > 0 && isFinite(l2)) d = l2 / sr;
          else if (Number(audioBuffer.duration) > 0) d = Number(audioBuffer.duration);
        }
        return silentResult(finite(d, 0), sr, nCh);
      } catch (e2) {
        return silentResult(0, 44100, 1);
      }
    }
  }

  // Analyze raw PCM: array of Float32Array/Float64Array channels (or a single channel array).
  function analyzePCM(channelArrays, sampleRate, opts) {
    try {
      if (!channelArrays) return analyzeBuffer(null, opts);
      var chans;
      if (Array.isArray(channelArrays)) {
        if (!channelArrays.length) chans = [];
        else if (channelArrays[0] && typeof channelArrays[0].length === 'number' && (Array.isArray(channelArrays[0]) || ArrayBuffer.isView(channelArrays[0]))) chans = channelArrays;
        else chans = [channelArrays];
      } else if (typeof channelArrays.length === 'number') {
        chans = [channelArrays];
      } else {
        chans = [];
      }
      var buf = {
        sampleRate: sampleRate,
        numberOfChannels: chans.length,
        getChannelData: function (i) { return chans[i]; }
      };
      return analyzeBuffer(buf, opts);
    } catch (e) {
      return silentResult(0, finite(Number(sampleRate), 44100), 1);
    }
  }

  var API = {
    analyzeBuffer: analyzeBuffer,
    analyzePCM: analyzePCM,
    version: '1.0.0',
    MOODS: MOODS.slice(),
    _debug: { downsample: downsample, computeOnsetEnvelope: computeOnsetEnvelope, detectKey: detectKey, estimateTempo: estimateTempo }
  };

  global.SargamAudio = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : globalThis);
