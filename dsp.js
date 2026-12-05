'use strict';
// Shuddha DSP. Runs in a Web Worker; pure JS, no network, no dependencies.
// Chain: low cut -> hum notches -> spectral noise reduction -> EQ -> de-esser -> leveler -> loudness + limiter.

const TAU = Math.PI * 2;

// RBJ cookbook biquad, returns normalised [b0, b1, b2, a1, a2]
function design(type, f, q, db, sr) {
  const w = TAU * Math.min(f, sr * 0.49) / sr, cw = Math.cos(w), sw = Math.sin(w);
  const A = Math.pow(10, db / 40), al = sw / (2 * q), sA = 2 * Math.sqrt(A) * al;
  let b0, b1, b2, a0, a1, a2;
  switch (type) {
    case 'hp': b0 = (1 + cw) / 2; b1 = -(1 + cw); b2 = b0; a0 = 1 + al; a1 = -2 * cw; a2 = 1 - al; break;
    case 'notch': b0 = 1; b1 = -2 * cw; b2 = 1; a0 = 1 + al; a1 = -2 * cw; a2 = 1 - al; break;
    case 'peak': b0 = 1 + al * A; b1 = -2 * cw; b2 = 1 - al * A; a0 = 1 + al / A; a1 = -2 * cw; a2 = 1 - al / A; break;
    case 'lowshelf':
      b0 = A * ((A + 1) - (A - 1) * cw + sA); b1 = 2 * A * ((A - 1) - (A + 1) * cw); b2 = A * ((A + 1) - (A - 1) * cw - sA);
      a0 = (A + 1) + (A - 1) * cw + sA; a1 = -2 * ((A - 1) + (A + 1) * cw); a2 = (A + 1) + (A - 1) * cw - sA; break;
    case 'highshelf':
      b0 = A * ((A + 1) + (A - 1) * cw + sA); b1 = -2 * A * ((A - 1) + (A + 1) * cw); b2 = A * ((A + 1) + (A - 1) * cw - sA);
      a0 = (A + 1) - (A - 1) * cw + sA; a1 = 2 * ((A - 1) - (A + 1) * cw); a2 = (A + 1) - (A - 1) * cw - sA; break;
    default: throw new Error('unknown filter ' + type);
  }
  return [b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0];
}

// Transposed direct form II. Pass out === x to filter in place.
function filt(x, c, out = new Float32Array(x.length)) {
  const [b0, b1, b2, a1, a2] = c;
  let z1 = 0, z2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = x[i], y = b0 * v + z1;
    z1 = b1 * v - a1 * y + z2;
    z2 = b2 * v - a2 * y;
    out[i] = y;
  }
  return out;
}

const loud = ms => -0.691 + 10 * Math.log10(ms);

// BS.1770 K-weighting for any sample rate (same derivation as libebur128)
function kweight(sr) {
  let K = Math.tan(Math.PI * 1681.974450955533 / sr), Q = 0.7071752369554196;
  const Vh = Math.pow(10, 3.999843853973347 / 20), Vb = Math.pow(Vh, 0.4996667741545416);
  let a0 = 1 + K / Q + K * K;
  const shelf = [(Vh + Vb * K / Q + K * K) / a0, 2 * (K * K - Vh) / a0, (Vh - Vb * K / Q + K * K) / a0, 2 * (K * K - 1) / a0, (1 - K / Q + K * K) / a0];
  K = Math.tan(Math.PI * 38.13547087602444 / sr); Q = 0.5003270373238773;
  a0 = 1 + K / Q + K * K;
  return [shelf, [1, -2, 1, 2 * (K * K - 1) / a0, (1 - K / Q + K * K) / a0]];
}

// Integrated loudness, ITU-R BS.1770-4 (mono: one channel, weight 1)
function lufs(x, sr) {
  const [ks, kh] = kweight(sr);
  const k = filt(x, ks);
  filt(k, kh, k);
  const step = Math.round(sr * 0.1), ns = Math.floor(k.length / step);
  if (ns < 4) {
    let s = 0;
    for (let i = 0; i < k.length; i++) s += k[i] * k[i];
    return loud(s / Math.max(1, k.length));
  }
  const seg = new Float64Array(ns);
  for (let j = 0; j < ns; j++) {
    let s = 0;
    for (let i = j * step, e = i + step; i < e; i++) s += k[i] * k[i];
    seg[j] = s;
  }
  let blocks = [];
  for (let j = 0; j + 4 <= ns; j++) blocks.push((seg[j] + seg[j + 1] + seg[j + 2] + seg[j + 3]) / (4 * step));
  const mean = a => a.reduce((s, v) => s + v, 0) / a.length;
  blocks = blocks.filter(m => loud(m) > -70);
  if (!blocks.length) return -Infinity;
  const rel = loud(mean(blocks)) - 10;
  blocks = blocks.filter(m => loud(m) > rel);
  return loud(mean(blocks));
}

function peakDb(x) {
  let p = 0;
  for (let i = 0; i < x.length; i++) { const a = Math.abs(x[i]); if (a > p) p = a; }
  return 20 * Math.log10(p);
}

// Hann-windowed Goertzel power at f over x[o .. o+n)
function gz(x, o, n, w, f, sr) {
  const c = 2 * Math.cos(TAU * f / sr);
  let s1 = 0, s2 = 0;
  for (let i = 0; i < n; i++) { const s = x[o + i] * w[i] + c * s1 - s2; s2 = s1; s1 = s; }
  return s1 * s1 + s2 * s2 - c * s1 * s2;
}

// Returns 50, 60 or 0 by comparing the first three mains harmonics with their neighbours.
function detectHum(x, sr) {
  const n = sr, blocks = Math.min(30, Math.floor(x.length / n));
  if (!blocks) return 0;
  const w = new Float32Array(n);
  for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos(TAU * i / n);
  const span = Math.floor(x.length / blocks);
  let best = 0, bestF = 0;
  for (const f0 of [50, 60]) {
    let score = 0;
    for (const h of [1, 2, 3]) {
      let on = 0, nb = 0;
      for (let b = 0; b < blocks; b++) {
        const o = b * span;
        on += gz(x, o, n, w, f0 * h, sr);
        nb += (gz(x, o, n, w, f0 * h - 6, sr) + gz(x, o, n, w, f0 * h + 6, sr)) / 2;
      }
      score += Math.max(0, Math.log10((on + 1e-20) / (nb + 1e-20))); // a harmonic that isn't there shouldn't veto the others
    }
    if (score > best) { best = score; bestF = f0; }
  }
  // shortcut: fixed threshold (15 dB of total prominence over 3 harmonics), tune it if real files misfire
  return best > 1.5 ? bestF : 0;
}

function fftPlan(N) {
  const bits = Math.log2(N), rev = new Uint32Array(N), cos = new Float64Array(N / 2), sin = new Float64Array(N / 2);
  for (let i = 0; i < N; i++) {
    let r = 0;
    for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
    rev[i] = r;
  }
  for (let i = 0; i < N / 2; i++) { cos[i] = Math.cos(TAU * i / N); sin[i] = -Math.sin(TAU * i / N); }
  return { N, rev, cos, sin };
}

// In-place radix-2 complex FFT. Inverse is unscaled.
function fft(p, re, im, inverse) {
  const { N, rev, cos, sin } = p;
  for (let i = 0; i < N; i++) {
    const j = rev[i];
    if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  for (let size = 2; size <= N; size <<= 1) {
    const half = size >> 1, step = N / size;
    for (let s = 0; s < N; s += size) {
      for (let k = 0; k < half; k++) {
        const wr = cos[k * step], wi = inverse ? -sin[k * step] : sin[k * step];
        const a = s + k, b = a + half;
        const tr = re[b] * wr - im[b] * wi, ti = re[b] * wi + im[b] * wr;
        re[b] = re[a] - tr; im[b] = im[a] - ti;
        re[a] += tr; im[a] += ti;
      }
    }
  }
}

// Spectral noise reduction: noise profile from the quietest 10% of frames,
// decision-directed Wiener gain (Ephraim-Malah style) with a gain floor so the room never goes dead.
function denoise(x, sr, amt, prog) {
  const N = sr > 32000 ? 2048 : 1024, H = N >> 2, B = (N >> 1) + 1, len = x.length;
  const xp = new Float32Array(len + 2 * N);
  xp.set(x, N);
  const frames = Math.floor((xp.length - N) / H) + 1;
  const win = new Float64Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos(TAU * i / N);
  const plan = fftPlan(N), re = new Float64Array(N), im = new Float64Array(N);
  const spec = f => {
    const o = f * H;
    for (let i = 0; i < N; i++) { re[i] = xp[o + i] * win[i]; im[i] = 0; }
    fft(plan, re, im, false);
  };

  const energy = new Float64Array(frames);
  for (let f = 0; f < frames; f++) {
    let e = 0;
    for (let i = f * H, end = i + N; i < end; i += 2) e += xp[i] * xp[i];
    energy[f] = e;
  }
  const inside = f => f * H >= N && f * H <= len; // frame fully inside the real signal
  let cand = [];
  for (let f = 0; f < frames; f++) if (inside(f) && energy[f] > 1e-10) cand.push(f);
  if (!cand.length) for (let f = 0; f < frames; f++) if (energy[f] > 1e-10) cand.push(f);
  if (!cand.length) return x.slice(); // digital silence
  cand.sort((a, b) => energy[a] - energy[b]);
  const pick = cand.slice(0, Math.max(3, Math.ceil(cand.length * 0.1)));

  const over = 1 + 1.5 * amt, floor = Math.pow(10, -(6 + 24 * amt) / 20);
  const noise = new Float64Array(B);
  for (const f of pick) { spec(f); for (let k = 0; k < B; k++) noise[k] += re[k] * re[k] + im[k] * im[k]; }
  for (let k = 0; k < B; k++) noise[k] = noise[k] / pick.length * over + 1e-12;

  const out = new Float32Array(xp.length), prev = new Float64Array(B), g = new Float64Array(B);
  const scale = 1 / (N * 1.5); // 1/N for the inverse FFT, 1.5 = sum of Hann^2 at 75% overlap
  for (let f = 0; f < frames; f++) {
    spec(f);
    for (let k = 0; k < B; k++) {
      const P = re[k] * re[k] + im[k] * im[k];
      const xi = 0.98 * prev[k] / noise[k] + 0.02 * Math.max(P / noise[k] - 1, 0);
      g[k] = xi / (1 + xi);
    }
    for (let k = 0; k < B; k++) {
      const s = k === 0 || k === B - 1 ? g[k] : 0.25 * g[k - 1] + 0.5 * g[k] + 0.25 * g[k + 1];
      const G = Math.max(floor, s);
      prev[k] = G * G * (re[k] * re[k] + im[k] * im[k]);
      re[k] *= G; im[k] *= G;
      if (k > 0 && k < B - 1) { re[N - k] *= G; im[N - k] *= G; }
    }
    fft(plan, re, im, true);
    const o = f * H;
    for (let i = 0; i < N; i++) out[o + i] += re[i] * win[i] * scale;
    if (prog && (f & 511) === 0) prog(f / frames);
  }
  return out.slice(N, N + len);
}

// Split-band de-esser: when the band above 5 kHz outweighs the rest, turn only that band down.
function deess(y, sr, a) {
  if (sr < 22050) return;
  const hi = filt(y, design('hp', 5000, Math.SQRT1_2, 0, sr));
  const atk = Math.exp(-1 / (sr * 0.001)), rel = Math.exp(-1 / (sr * 0.05));
  const minG = Math.pow(10, -(4 + 10 * a) / 20);
  let eh = 0, el = 0;
  for (let i = 0; i < y.length; i++) {
    const h = Math.abs(hi[i]), l = Math.abs(y[i] - hi[i]);
    eh = h > eh ? atk * eh + (1 - atk) * h : rel * eh + (1 - rel) * h;
    el = l > el ? atk * el + (1 - atk) * l : rel * el + (1 - rel) * l;
    const r = eh / (el + 1e-6);
    if (r > 1) y[i] -= hi[i] * (1 - Math.max(minG, Math.pow(r, -a)));
  }
}

// Leveler: soft-knee RMS compressor whose threshold sits just under the median speech level.
function level(y, sr, a) {
  const n = y.length, fr = Math.round(sr * 0.01), nf = Math.floor(n / fr);
  if (nf < 10) return;
  const db = new Float32Array(nf);
  let max = -120;
  for (let j = 0; j < nf; j++) {
    let s = 0;
    for (let i = j * fr, e = i + fr; i < e; i++) s += y[i] * y[i];
    db[j] = 10 * Math.log10(s / fr + 1e-12);
    if (db[j] > max) max = db[j];
  }
  const speech = Array.from(db).filter(v => v > Math.max(-60, max - 40)).sort((p, q) => p - q);
  if (!speech.length) return;
  const T = speech[Math.floor(speech.length / 2)] - 2, R = 1 + 3 * a, K = 6, slope = 1 - 1 / R;
  const ea = Math.exp(-1 / (sr * 0.015)), at = Math.exp(-1 / (sr * 0.005)), rl = Math.exp(-1 / (sr * 0.2));
  let ms = 0, gr = 0;
  for (let i = 0; i < n; i++) {
    ms = ea * ms + (1 - ea) * y[i] * y[i];
    const o = 10 * Math.log10(ms + 1e-12) - T;
    const want = o <= -K / 2 ? 0 : o >= K / 2 ? o * slope : slope * (o + K / 2) * (o + K / 2) / (2 * K);
    gr = want > gr ? at * gr + (1 - at) * want : rl * gr + (1 - rl) * want;
    y[i] *= Math.pow(10, -gr / 20);
  }
}

// Offline look-ahead limiter: |y| never exceeds ceil. 5 ms ramp down, 80 ms release.
function limit(y, sr, ceil) {
  const n = y.length;
  let over = false;
  for (let i = 0; i < n; i++) if (Math.abs(y[i]) > ceil) { over = true; break; }
  if (!over) return;
  const g = new Float32Array(n), down = 1 / Math.max(1, Math.round(sr * 0.005)), up = 1 / (sr * 0.08);
  for (let i = 0; i < n; i++) { const a = Math.abs(y[i]); g[i] = a > ceil ? ceil / a : 1; }
  for (let i = n - 2; i >= 0; i--) g[i] = Math.min(g[i], g[i + 1] + down);
  for (let i = 1; i < n; i++) g[i] = Math.min(g[i], g[i - 1] + up);
  for (let i = 0; i < n; i++) y[i] *= g[i];
}

// Find the gain (dB) where loudness after limiting hits the target. The limiter makes
// loudness grow slower than gain, so step by the slope seen between the last two tries (secant method).
// Gain stops where the limiter would take more than 6 dB off the loudest peak: past that, words sound
// squashed, so a very peaky file ends up quieter than the target instead.
function loudnorm(y, sr, target, ceil) {
  const L0 = lufs(y, sr);
  if (!Number.isFinite(L0)) return;
  const pre = y.slice();
  const tryGain = g => {
    const k = Math.pow(10, g / 20);
    for (let i = 0; i < y.length; i++) y[i] = pre[i] * k;
    limit(y, sr, ceil);
    return lufs(y, sr);
  };
  const gMax = Math.min(30, 20 * Math.log10(ceil) + 6 - peakDb(pre));
  let gPrev = Math.min(gMax, target - L0), LPrev = tryGain(gPrev);
  if (Math.abs(target - LPrev) <= 0.05) return;
  let g = Math.min(gMax, gPrev + target - LPrev);
  for (let pass = 0; pass < 6; pass++) {
    if (g === gPrev) return; // pinned at gMax, and y already holds that attempt
    const L = tryGain(g); // y now holds this attempt
    if (Math.abs(target - L) <= 0.05) return;
    const slope = Math.max(0.2, (L - LPrev) / (g - gPrev || 1e-9)); // floor keeps a flat spot from exploding the gain
    gPrev = g; LPrev = L;
    g = Math.min(gMax, g + (target - L) / slope);
  }
}

// Slow stage: depends only on lowcut, hum and noise, so the worker caches it.
function stage1(x, sr, s, hz, prog) {
  const y = x.slice();
  const hp = design('hp', s.lowcut || 20, Math.SQRT1_2, 0, sr);
  filt(y, hp, y); filt(y, hp, y);
  if (hz) for (let h = 1; h <= 8 && hz * h < sr / 2.2; h++) filt(y, design('notch', hz * h, hz * h / (3 + h), 0, sr), y);
  return s.noise > 0 ? denoise(y, sr, s.noise / 100, prog) : y;
}

function stage2(y1, sr, s) {
  const y = y1.slice();
  if (s.warmth) filt(y, design('lowshelf', 200, 0.7, s.warmth, sr), y);
  if (s.clarity) filt(y, design('peak', 3000, 0.9, s.clarity, sr), y);
  if (s.air) filt(y, design('highshelf', 9000, 0.7, s.air, sr), y);
  if (s.deess > 0) deess(y, sr, s.deess / 100);
  if (s.leveler > 0) level(y, sr, s.leveler / 100);
  if (s.target) loudnorm(y, sr, s.target, Math.pow(10, -1 / 20));
  else limit(y, sr, Math.pow(10, -0.1 / 20));
  return y;
}

if (typeof importScripts === 'function') {
  let src = null, sr = 48000, hum = 0, cache = { key: '', y: null };
  self.onmessage = ({ data: m }) => {
    try {
      if (!m || typeof m !== 'object') throw new Error('Invalid message');
      if (m.type === 'load') {
        if (!(m.samples instanceof Float32Array) || !Number.isFinite(m.sr) || m.sr <= 0) throw new Error('Invalid audio buffer');
        src = m.samples; sr = m.sr; cache = { key: '', y: null };
        hum = detectHum(src, sr);
        self.postMessage({ type: 'loaded', hum, lufs: lufs(src, sr), peak: peakDb(src) });
      } else if (m.type === 'process') {
        if (!src) throw new Error('No audio loaded');
        if (!m.settings || typeof m.settings !== 'object') throw new Error('Invalid settings');
        const s = m.settings, hz = s.hum === 'auto' ? hum : (Number(s.hum) || 0), key = [s.lowcut, hz, s.noise].join();
        const prog = p => self.postMessage({ type: 'progress', id: m.id, p: p * 0.85, stage: 'noise' });
        if (cache.key !== key) {
          self.postMessage({ type: 'progress', id: m.id, p: 0, stage: 'filter' });
          cache = { key, y: stage1(src, sr, s, hz, prog) };
        }
        self.postMessage({ type: 'progress', id: m.id, p: 0.9, stage: 'finish' });
        const out = stage2(cache.y, sr, s);
        self.postMessage({ type: 'done', id: m.id, out, hz, lufs: lufs(out, sr), peak: peakDb(out) }, [out.buffer]);
      }
    } catch (err) {
      self.postMessage({ type: 'error', id: m && m.id, message: String((err && err.message) || err) });
    }
  };
}
