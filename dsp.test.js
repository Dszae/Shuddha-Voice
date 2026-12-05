// Self-check for dsp.js. Run: node dsp.test.js
'use strict';
const fs = require('fs'), vm = require('vm'), assert = require('assert');
const d = {};
vm.runInNewContext(fs.readFileSync(__dirname + '/dsp.js', 'utf8') + ';Object.assign(out,{design,filt,lufs,peakDb,detectHum,stage1,stage2,limit});', { out: d, Math, Float32Array, Float64Array, Uint32Array, Number, Array, Error });

const sr = 48000;
const sine = (f, amp, sec, rate = sr) => Float32Array.from({ length: Math.round(sec * rate) }, (_, i) => amp * Math.sin(2 * Math.PI * f * i / rate));
const rms = (x, a = 0, b = x.length) => { let s = 0; for (let i = a; i < b; i++) s += x[i] * x[i]; return Math.sqrt(s / (b - a)); };
const db = v => 20 * Math.log10(v);

// 1. BS.1770 reference: 1 kHz sine at -23 dBFS peak on one channel reads -26.0 LUFS (mono, weight 1)
for (const rate of [44100, 48000]) {
  const L = d.lufs(sine(1000, Math.pow(10, -23 / 20), 5, rate), rate);
  assert(Math.abs(L + 26.01) < 0.1, `lufs ${rate}: ${L}`);
}

// 2. Synthetic "voice": 2 s gaps + 2 s of gliding harmonic tone, with white noise and 50 Hz hum underneath
let seed = 1;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648) * 2 - 1;
const n = sr * 12, x = new Float32Array(n);
for (let i = 0; i < n; i++) {
  const t = i / sr, talking = Math.floor(t / 2) % 2 === 1;
  const f0 = 140 + 30 * Math.sin(2 * Math.PI * 0.7 * t);
  let v = 0;
  if (talking) for (let h = 1; h <= 12; h++) v += Math.sin(2 * Math.PI * f0 * h * t) / h;
  x[i] = 0.12 * v + 0.01 * rnd() + 0.02 * Math.sin(2 * Math.PI * 50 * t);
}

assert.strictEqual(d.detectHum(x, sr), 50, 'should detect 50 Hz hum');
assert.strictEqual(d.detectHum(sine(440, 0.3, 10).map((v, i) => v + 0.01 * rnd()), sr), 0, 'no hum in clean tone');

const s = { lowcut: 80, noise: 70, warmth: 0, clarity: 0, air: 0, deess: 40, leveler: 50, target: -16 };
const y1 = d.stage1(x, sr, s, 50);
const y = d.stage2(y1, sr, s);
assert.strictEqual(y.length, x.length, 'length preserved');

// noise in a gap (0.5..1.5 s) should drop by at least 15 dB relative to the talking part
const gapBefore = db(rms(x, sr * 0.5, sr * 1.5)) - db(rms(x, sr * 2.5, sr * 3.5));
const gapAfter = db(rms(y1, sr * 0.5, sr * 1.5)) - db(rms(y1, sr * 2.5, sr * 3.5));
assert(gapBefore - gapAfter > 15, `noise/voice ratio improved only ${(gapBefore - gapAfter).toFixed(1)} dB`);

const L = d.lufs(y, sr), P = d.peakDb(y);
assert(Math.abs(L + 16) < 0.5, `loudness ${L}`);
assert(P <= -0.99, `peak ${P}`);

// peaky, syllable-shaped speech: the limiter pulls loudness down on every pass
const peaky = new Float32Array(sr * 14);
let t = 1.3;
while (t < 13) {
  for (let w = 0; w < 4 + Math.floor((rnd() + 1) * 3) && t < 13.4; w++) {
    const len = 0.12 + (rnd() + 1) * 0.08, amp = 0.35 + (rnd() + 1) * 0.33, f0 = 115 + (rnd() + 1) * 22;
    const a = Math.floor(t * sr), b = Math.floor((t + len) * sr);
    for (let i = a; i < b; i++) {
      const p = (i - a) / (b - a), env = Math.pow(Math.sin(Math.PI * p), 1.5) * amp;
      for (let h = 1; h <= 14; h++) peaky[i] += 0.11 * env * Math.sin(2 * Math.PI * f0 * h * i / sr) / Math.pow(h, 1.1);
    }
    t += len + 0.03 + (rnd() + 1) * 0.045;
  }
  t += 0.35 + (rnd() + 1) * 0.3;
}
for (let i = 0; i < peaky.length; i++) peaky[i] += 0.012 * rnd();
const p1 = d.stage1(peaky, sr, s, 0), pre = d.stage2(p1, sr, { ...s, target: 0 }); // target 0: no gain, and peaks sit far below the limiter here
// -16 needs about 5 dB of limiting on this clip, so it lands on target
const pk16 = d.stage2(p1, sr, { ...s, target: -16 });
assert(Math.abs(d.lufs(pk16, sr) + 16) < 0.15, `speech-like loudness ${d.lufs(pk16, sr).toFixed(2)}, want -16`);
// -14 would need about 16 dB of limiting, so loudnorm stops at 6 dB and lands short of the target
const pk = d.stage2(p1, sr, { ...s, target: -14 });
let lo = Infinity, hi = 0;
for (let i = 0; i < pk.length; i++) if (Math.abs(pre[i]) > 1e-3) { const r = pk[i] / pre[i]; if (r < lo) lo = r; if (r > hi) hi = r; }
const squash = 20 * Math.log10(hi / lo);
assert(squash <= 6.05, `limiter took ${squash.toFixed(2)} dB off the peaks, max is 6`);
assert(d.lufs(pk, sr) > -16.3 && d.lufs(pk, sr) < -14, `speech-like loudness ${d.lufs(pk, sr).toFixed(2)}, want between -16.3 and -14`);
console.log(`speech-like -16: ${d.lufs(pk16, sr).toFixed(2)} LUFS; -14: ${d.lufs(pk, sr).toFixed(2)} LUFS with ${squash.toFixed(2)} dB of limiting, peak ${d.peakDb(pk).toFixed(2)} dBFS`);
assert(d.peakDb(pk) <= -0.99 && d.peakDb(pk16) <= -0.99, 'speech-like peak');

// limiter never lets a sample through above the ceiling
const loudSine = sine(200, 3, 1);
d.limit(loudSine, sr, 0.5);
assert(Math.max(...loudSine.map(Math.abs)) <= 0.5 + 1e-6, 'limiter ceiling');

console.log(`ok  noise gap improved ${(gapBefore - gapAfter).toFixed(1)} dB, out ${L.toFixed(2)} LUFS, peak ${P.toFixed(2)} dBFS`);
