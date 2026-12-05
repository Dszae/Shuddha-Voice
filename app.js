'use strict';
(() => {
  if (window.self !== window.top) return;
  const $ = id => document.getElementById(id);
  const SR = 48000, MAX_SEC = 30 * 60, MAX_BYTES = 1024 ** 3, KEY = 'shuddha.settings.v1';
  const EXT = /\.(wav|mp3|m4a|aac|ogg|oga|opus|flac|webm|mp4|m4v|mov)$/i;

  const PRESETS = {
    natural: { lowcut: 80, warmth: 0, clarity: 0, air: 0 },
    warm: { lowcut: 70, warmth: 3, clarity: -1, air: -1 },
    clear: { lowcut: 100, warmth: -1, clarity: 3, air: 2 },
    broadcast: { lowcut: 75, warmth: 2.5, clarity: 2, air: 1.5 },
    airy: { lowcut: 110, warmth: -1.5, clarity: 1.5, air: 4 },
  };
  const DEFAULTS = { noise: 70, hum: 'auto', deess: 40, leveler: 50, target: '-14', preset: 'natural', ...PRESETS.natural };
  const RANGES = { noise: [0, 100], lowcut: [0, 200], deess: [0, 100], leveler: [0, 100], warmth: [-6, 6], clarity: [-6, 6], air: [-6, 6] };
  const CHOICES = { hum: ['auto', '50', '60', 'off'], target: ['-14', '-16', '-23', '0'], preset: [...Object.keys(PRESETS), 'custom'] };

  // Anything read back from storage is untrusted: keep only known keys, clamp numbers, whitelist choices.
  function sanitize(raw) {
    const s = { ...DEFAULTS };
    if (!raw || typeof raw !== 'object') return s;
    for (const [k, [lo, hi]] of Object.entries(RANGES)) {
      if (raw[k] === null || raw[k] === '') continue;
      const v = Number(raw[k]);
      if (Number.isFinite(v)) s[k] = Math.min(hi, Math.max(lo, v));
    }
    for (const [k, list] of Object.entries(CHOICES)) if (list.includes(String(raw[k]))) s[k] = String(raw[k]);
    return s;
  }
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* private mode or full */ } },
  };
  let S;
  try { S = sanitize(JSON.parse(store.get(KEY))); } catch (e) { S = sanitize(null); }

  // The worker URL is the only script URL this page ever builds; Trusted Types enforces that.
  const policy = window.trustedTypes && trustedTypes.createPolicy('shuddha', {
    createScriptURL: u => { if (u !== 'dsp.js') throw new TypeError('Blocked script URL'); return u; },
  });
  let worker = null;
  function startWorker() {
    worker = new Worker(policy ? policy.createScriptURL('dsp.js') : 'dsp.js');
    worker.onmessage = onWorker;
    worker.onerror = () => { busy = false; setBusy(null); toast('The audio engine stopped. Reload the page and try again.', true); };
  }

  let ctx = null, orig = null, proc = null, procData = null, baseName = 'voice';
  let inStats = null, outStats = null, hum = 0;
  let busy = false, dirty = false, jobId = 0, firstJob = 1, loadSeq = 0, debounce = 0, skipLoaded = 0, lastDlUrl = '';
  let runningS = '', doneS = ''; // settings (as JSON) of the job in flight and of the result on screen
  let srcO = null, srcP = null, gO = null, gP = null, playing = false, t0 = 0, off = 0, before = false;

  const audio = () => ctx || (ctx = new AudioContext({ sampleRate: SR }));
  const dur = () => (orig ? orig.duration : 0);
  const pos = () => Math.min(dur(), playing ? off + audio().currentTime - t0 : off);
  const clock = t => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`;
  const dbText = (v, unit) => (Number.isFinite(v) ? `${v.toFixed(1)} ${unit}` : '–');

  let toastTimer = 0;
  function toast(msg, error = false) {
    const t = $('toast');
    t.textContent = msg;
    t.classList.toggle('error', error);
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), error ? 10000 : 5000); // errors stay up long enough to read
  }

  /* ---------- settings UI ---------- */
  const form = $('controls');
  function fmt(k, v) {
    if (k === 'lowcut') return v ? `${v} Hz` : 'Off';
    if (RANGES[k][0] < 0) return `${v > 0 ? '+' : ''}${v} dB`;
    return v ? `${v}%` : 'Off';
  }
  function paint(el) {
    const min = +el.min, max = +el.max, pct = v => ((v - min) / (max - min)) * 100;
    const zero = min < 0 ? pct(0) : 0, p = pct(+el.value);
    el.style.setProperty('--from', `${Math.min(zero, p)}%`);
    el.style.setProperty('--to', `${Math.max(zero, p)}%`);
    form.querySelector(`output[for="${el.id}"]`).textContent = fmt(el.name, +el.value);
  }
  function render() {
    for (const el of form.querySelectorAll('input[type="range"]')) { el.value = S[el.name]; paint(el); }
    for (const el of form.querySelectorAll('input[type="radio"]')) el.checked = String(S[el.name]) === el.value;
    humNote();
  }
  function humNote() {
    const n = $('humNote');
    if (!inStats) n.textContent = 'Nepal, India, Europe: 50 Hz. US, Canada: 60 Hz.';
    else if (S.hum === 'off') n.textContent = 'Hum removal is off.';
    else if (S.hum !== 'auto') n.textContent = `Notching ${S.hum} Hz and its harmonics.`;
    else n.textContent = hum ? `Found ${hum} Hz hum. Removing it and its harmonics.` : 'No mains hum found in this file.';
  }
  form.addEventListener('submit', e => e.preventDefault());
  form.addEventListener('input', e => {
    const el = e.target;
    if (!Object.hasOwn(S, el.name)) return;
    S[el.name] = el.type === 'range' ? +el.value : el.value;
    if (el.name === 'preset' && Object.hasOwn(PRESETS, el.value)) Object.assign(S, PRESETS[el.value]);
    else if (el.name in PRESETS.natural) S.preset = 'custom';
    S = sanitize(S);
    render();
    store.set(KEY, JSON.stringify(S));
    schedule();
  });
  $('reset').addEventListener('click', () => {
    S = sanitize(null);
    render();
    store.set(KEY, JSON.stringify(S));
    schedule();
    commit();
    toast('Settings reset to defaults.');
  });

  /* ---------- undo / redo of settings ---------- */
  // A slider drag fires many input events but one change event, so each drag is one undo step.
  const undoStack = [], redoStack = [];
  let committed = JSON.stringify(S);
  function histButtons() { $('undo').disabled = !undoStack.length; $('redo').disabled = !redoStack.length; }
  function commit() {
    const now = JSON.stringify(S);
    if (now === committed) return;
    undoStack.push(committed);
    if (undoStack.length > 100) undoStack.shift();
    redoStack.length = 0;
    committed = now;
    histButtons();
  }
  function step(from, to) {
    if (!from.length) return;
    to.push(JSON.stringify(S));
    S = sanitize(JSON.parse(from.pop()));
    committed = JSON.stringify(S);
    render(); store.set(KEY, committed); schedule(); histButtons();
  }
  const undo = () => step(undoStack, redoStack), redo = () => step(redoStack, undoStack);
  form.addEventListener('change', commit);
  $('undo').addEventListener('click', undo);
  $('redo').addEventListener('click', redo);

  /* ---------- processing ---------- */
  const STAGES = { analyse: 'Analysing', filter: 'Low cut and hum', noise: 'Reducing noise', finish: 'EQ and loudness' };
  function setBusy(p, stage) {
    $('busy').hidden = p === null;
    if (p !== null) {
      $('bar').style.transform = `scaleX(${p})`;
      $('busyText').textContent = `${STAGES[stage] || 'Cleaning'} ${Math.round(p * 100)}%`;
    }
    $('dl').disabled = p !== null || !procData;
  }
  function schedule() {
    if (!orig) return;
    clearTimeout(debounce);
    debounce = setTimeout(run, 200);
  }
  function run() {
    if (busy) { dirty = true; return; }
    busy = true; dirty = false;
    runningS = JSON.stringify(S);
    setBusy(0);
    worker.postMessage({ type: 'process', id: ++jobId, settings: { ...S, target: Number(S.target) } });
  }
  function onWorker({ data: m }) {
    if (m.type === 'loaded') {
      if (skipLoaded) { skipLoaded--; return; } // the same file, reloaded after a cancel
      inStats = m; hum = m.hum;
      humNote(); meters(); run();
    } else if (m.type === 'progress') {
      if (m.id >= firstJob) setBusy(m.p, m.stage);
    } else if (m.type === 'done' || m.type === 'error') {
      busy = false;
      if (m.id < firstJob) { if (dirty) run(); return; } // result for a previous file; 'loaded' starts the new job
      if (m.type === 'error') { setBusy(null); toast(`Processing failed: ${m.message}`, true); return; }
      procData = m.out; outStats = m; doneS = runningS;
      proc = audio().createBuffer(1, procData.length, SR);
      proc.copyToChannel(procData, 0);
      setBusy(null); meters(); peaksFor(); draw();
      if (playing) play(pos());
      if (dirty) run();
    }
  }
  startWorker();

  // A worker busy with a long file can't read messages, so cancelling means replacing it.
  $('cancel').addEventListener('pointerdown', e => e.stopPropagation()); // don't seek the waveform underneath
  $('cancel').addEventListener('click', () => {
    clearTimeout(debounce);
    worker.terminate();
    startWorker();
    busy = dirty = false;
    if (!proc) { closeFile(); toast('Cancelled.'); return; }
    // Go back to the settings of the result on screen; the cancelled ones can be brought back with Redo.
    const cur = JSON.stringify(S);
    if (cur !== doneS) {
      if (undoStack[undoStack.length - 1] === doneS) undoStack.pop();
      redoStack.push(cur);
    }
    S = sanitize(JSON.parse(doneS));
    committed = doneS;
    render(); store.set(KEY, doneS); histButtons();
    skipLoaded++;
    worker.postMessage({ type: 'load', samples: orig.getChannelData(0).slice(), sr: SR });
    setBusy(null);
    toast('Cancelled. Back to the last finished result.');
  });
  function closeFile() {
    loadSeq++;
    stop();
    if (lastDlUrl) { URL.revokeObjectURL(lastDlUrl); lastDlUrl = ''; }
    orig = proc = procData = inStats = outStats = null;
    doneS = '';
    setBusy(null);
    $('editor').hidden = true;
    $('drop').hidden = false;
  }

  function meters() {
    $('mIn').textContent = inStats ? dbText(inStats.lufs, 'LUFS') : '–';
    $('mOut').textContent = outStats ? dbText(outStats.lufs, 'LUFS') : '–';
    $('mPeak').textContent = outStats ? dbText(outStats.peak, 'dB') : '–';
    mix();
  }

  /* ---------- loading ---------- */
  async function sniff(blob) {
    const buf = await blob.slice(0, 4096).arrayBuffer();
    const u = new Uint8Array(buf);
    if (u.length < 4) return 'That file is empty.';
    const head = String.fromCharCode(...u.subarray(0, 16)).trimStart().toLowerCase();
    if (head.startsWith('<!') || head.startsWith('<html') || head.startsWith('<svg') || head.startsWith('<?xml') || head.startsWith('<?php') ||
        (u[0] === 0x4d && u[1] === 0x5a) || (u[0] === 0x7f && u[1] === 0x45 && u[2] === 0x4c && u[3] === 0x46) ||
        (u[0] === 0x25 && u[1] === 0x50 && u[2] === 0x44 && u[3] === 0x46) || (u[0] === 0x50 && u[1] === 0x4b && u[2] === 0x03 && u[3] === 0x04)) {
      return 'That doesn\'t look like an audio or video file.';
    }
    if (u[0] === 0x52 && u[1] === 0x49 && u[2] === 0x46 && u[3] === 0x46 && u.length >= 12 &&
        u[8] === 0x57 && u[9] === 0x41 && u[10] === 0x56 && u[11] === 0x45) {
      const dv = new DataView(buf);
      let p = 12, rate = 0, bps = 0, seenFmt = false;
      while (p + 8 <= u.length) {
        const id = String.fromCharCode(u[p], u[p + 1], u[p + 2], u[p + 3]);
        const sz = dv.getUint32(p + 4, true);
        if (id === 'fmt ' && sz >= 16 && p + 8 + sz <= u.length) {
          seenFmt = true;
          rate = dv.getUint32(p + 12, true);
          bps = dv.getUint32(p + 16, true);
        } else if (id === 'data') {
          if (bps > 0 && sz / bps > MAX_SEC) return 'That\'s longer than 30 minutes. Split it into parts first.';
          break;
        }
        p += 8 + sz + (sz & 1);
      }
      if (seenFmt && (rate === 0 || bps === 0)) return 'Couldn\'t read any audio from that file. Try a WAV or MP3 export.';
    }
    return '';
  }

  async function load(blob, name) {
    if (!blob.size) return toast('That file is empty.', true);
    if (blob.size > MAX_BYTES) return toast('That file is over 1 GB. Export just the audio from your editor and try again.', true);
    if (name && !EXT.test(name) && !/^(audio|video)\//.test(blob.type)) return toast('That doesn\'t look like an audio or video file.', true);
    const seq = ++loadSeq;
    const bad = await sniff(blob);
    if (seq !== loadSeq) return;
    if (bad) return toast(bad, true);
    stop();
    toast('Reading the file…');
    let decoded;
    try {
      decoded = await audio().decodeAudioData(await blob.arrayBuffer());
    } catch (e) {
      if (seq !== loadSeq) return;
      return toast('Couldn\'t read any audio from that file. Try a WAV or MP3 export.', true);
    }
    if (seq !== loadSeq) return; // a newer file was chosen while decoding
    if (!decoded.length) return toast('That file has no audio in it.', true);
    if (decoded.duration > MAX_SEC) return toast('That\'s longer than 30 minutes. Split it into parts first.', true);

    // Voice tool: work in mono. Average the channels.
    const n = decoded.length, mono = new Float32Array(n), ch = decoded.numberOfChannels;
    for (let c = 0; c < ch; c++) {
      const d = decoded.getChannelData(c);
      for (let i = 0; i < n; i++) mono[i] += d[i] / ch;
    }
    orig = audio().createBuffer(1, n, SR);
    orig.copyToChannel(mono, 0);
    proc = procData = inStats = outStats = null;
    hum = 0; off = 0; firstJob = jobId + 1; dirty = false; doneS = '';
    worker.postMessage({ type: 'load', samples: mono, sr: SR }, [mono.buffer]);

    baseName = (name || 'recording').replace(/\.[^.]+$/, '').replace(/[^\w\-. ()]+/g, '_').replace(/\.{2,}/g, '_').replace(/^\.+/, '').slice(0, 80) || 'voice';
    const size = blob.size < 1e6 ? `${Math.max(1, Math.round(blob.size / 1e3))} KB` : `${(blob.size / 1e6).toFixed(1)} MB`;
    $('fname').textContent = name || 'Recording';
    $('fname').title = name || '';
    $('finfo').textContent = `${clock(decoded.duration).replace(/\.\d$/, '')} · ${size} · ${ch > 1 ? `${ch} ch → mono` : 'mono'} · 48 kHz`;
    $('drop').hidden = true;
    $('editor').hidden = false;
    $('toast').classList.remove('show');
    $('wavebox').setAttribute('aria-valuemax', Math.floor(dur()));
    meters(); humNote(); setBusy(0, 'analyse'); peaksFor(); draw(); ruler(); tick();
  }

  $('pick').addEventListener('click', () => $('file').click());
  $('another').addEventListener('click', () => $('file').click());
  $('file').addEventListener('change', e => {
    const f = e.target.files[0];
    e.target.value = '';
    if (f) load(f, f.name);
  });

  let dragDepth = 0;
  addEventListener('dragenter', e => { if (e.dataTransfer.types.includes('Files')) { dragDepth++; $('veil').hidden = false; } });
  addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; $('veil').hidden = true; } });
  addEventListener('dragover', e => e.preventDefault());
  addEventListener('drop', e => {
    e.preventDefault();
    dragDepth = 0; $('veil').hidden = true;
    const f = e.dataTransfer.files[0];
    if (f) load(f, f.name);
  });

  /* ---------- recording ---------- */
  let rec = null, recTimer = 0;
  $('rec').addEventListener('click', async () => {
    if (rec) { rec.stop(); return; }
    if (!navigator.mediaDevices || !window.MediaRecorder) return toast('This browser can\'t record audio.', true);
    let stream;
    try {
      // Raw input: the browser's own noise suppression would fight ours.
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    } catch (e) {
      return toast('Microphone access was blocked. Allow it in the address bar and try again.', true);
    }
    const chunks = [], started = Date.now();
    try {
      rec = new MediaRecorder(stream);
    } catch (e) {
      stream.getTracks().forEach(t => t.stop());
      return toast('Could not start the microphone recorder.', true);
    }
    rec.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
    rec.onstop = () => {
      stream.getTracks().forEach(t => t.stop());
      clearInterval(recTimer);
      $('rec').classList.remove('recording');
      $('recLabel').textContent = 'Record from mic';
      const type = rec.mimeType || 'audio/webm';
      rec = null;
      load(new Blob(chunks, { type }), `recording-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}`);
    };
    rec.start(1000);
    $('rec').classList.add('recording');
    const update = () => {
      const t = (Date.now() - started) / 1000;
      $('recLabel').textContent = `Stop · ${clock(t).replace(/\.\d$/, '')}`;
      if (t >= MAX_SEC && rec) rec.stop();
    };
    update();
    recTimer = setInterval(update, 250);
  });

  /* ---------- playback ---------- */
  function stopSources() {
    for (const s of [srcO, srcP]) if (s) { s.onended = null; try { s.stop(); } catch (e) { /* not started */ } s.disconnect(); }
    srcO = srcP = null;
  }
  function matchGain() {
    if (!$('match').checked || !inStats || !outStats) return 1;
    if (!Number.isFinite(inStats.lufs) || !Number.isFinite(outStats.lufs)) return 1;
    const g = Math.pow(10, (outStats.lufs - inStats.lufs) / 20);
    return Math.min(g, Math.pow(10, -inStats.peak / 20)); // never push the original past full scale
  }
  function mix() {
    if (!gO) return;
    const t = audio().currentTime, showBefore = before || !proc;
    const ramp = (g, v) => { g.gain.cancelScheduledValues(t); g.gain.setValueAtTime(g.gain.value, t); g.gain.linearRampToValueAtTime(v, t + 0.03); };
    ramp(gO, showBefore ? matchGain() : 0);
    ramp(gP, showBefore ? 0 : 1);
  }
  function play(at) {
    if (!orig) return;
    stopSources();
    const c = audio();
    if (c.state === 'suspended') c.resume();
    if (!gO) {
      gO = c.createGain(); gP = c.createGain();
      gO.gain.value = gP.gain.value = 0;
      gO.connect(c.destination); gP.connect(c.destination);
    }
    if (at >= dur() - 0.05) at = 0;
    const when = c.currentTime + 0.03;
    srcO = c.createBufferSource(); srcO.buffer = orig; srcO.connect(gO); srcO.start(when, at);
    if (proc) { srcP = c.createBufferSource(); srcP.buffer = proc; srcP.connect(gP); srcP.start(when, at); }
    t0 = when; off = at; playing = true;
    mix();
    $('play').classList.add('on');
    $('play').setAttribute('aria-label', 'Pause');
    tick();
  }
  function stop() {
    if (playing) off = pos();
    playing = false;
    stopSources();
    $('play').classList.remove('on');
    $('play').setAttribute('aria-label', 'Play');
    tick();
  }
  function seek(t) {
    t = Math.max(0, Math.min(dur(), t));
    if (playing) play(t); else { off = t; tick(); }
  }
  function setBefore(b) {
    before = b;
    $('before').setAttribute('aria-pressed', String(b));
    $('after').setAttribute('aria-pressed', String(!b));
    $('wavebox').classList.toggle('hear-before', b);
    mix(); draw();
  }
  $('play').addEventListener('click', () => (playing ? stop() : play(pos())));
  $('before').addEventListener('click', () => setBefore(true));
  $('after').addEventListener('click', () => setBefore(false));
  $('match').addEventListener('change', () => { mix(); draw(); });

  let raf = 0; // one pending frame at most, however often play() restarts
  function tick() {
    const t = pos(), d = dur();
    if (playing && t >= d - 0.01) { stop(); off = 0; }
    $('cursor').style.transform = `translateX(${d ? (pos() / d) * $('wavebox').clientWidth : 0}px)`;
    $('time').textContent = `${clock(pos())} / ${clock(d)}`;
    if (playing) { if (!raf) raf = requestAnimationFrame(() => { raf = 0; tick(); }); }
    else {
      const w = $('wavebox');
      w.setAttribute('aria-valuenow', Math.floor(pos()));
      w.setAttribute('aria-valuetext', clock(pos()));
    }
  }

  /* ---------- waveform ---------- */
  const cv = $('wave'), cx = cv.getContext('2d');
  let pkO = null, pkP = null;
  function peaks(data, cols) {
    const out = new Float32Array(cols * 2), per = data.length / cols;
    for (let c = 0; c < cols; c++) {
      let lo = 0, hi = 0;
      for (let i = Math.floor(c * per), e = Math.min(data.length, Math.floor((c + 1) * per)); i < e; i++) {
        const v = data[i];
        if (v < lo) lo = v; else if (v > hi) hi = v;
      }
      out[2 * c] = lo; out[2 * c + 1] = hi;
    }
    return out;
  }
  function peaksFor() {
    const dpr = devicePixelRatio || 1, w = Math.round(cv.clientWidth * dpr), h = Math.round(cv.clientHeight * dpr);
    if (!w || !orig) return;
    cv.width = w; cv.height = h;
    pkO = peaks(orig.getChannelData(0), w);
    pkP = procData ? peaks(procData, w) : null;
  }
  function draw() {
    if (!pkO) return;
    const w = cv.width, h = cv.height, mid = h / 2, k = mid * 0.92, css = getComputedStyle(document.documentElement);
    cx.clearRect(0, 0, w, h);
    const bars = (pk, color, g) => {
      cx.fillStyle = color;
      for (let x = 0; x < w; x++) {
        const top = mid - pk[2 * x + 1] * k * g, bot = mid - pk[2 * x] * k * g;
        cx.fillRect(x, top, 1, Math.max(1, bot - top));
      }
    };
    // The version you're hearing goes on top in orange, the other sits behind in grey.
    // The original is drawn at the level you'd hear it, so its noise shows between the words.
    const dim = css.getPropertyValue('--wave-dim').trim(), on = css.getPropertyValue('--wave-on').trim();
    if (before || !pkP) {
      if (pkP) bars(pkP, dim, 1);
      bars(pkO, before ? on : dim, matchGain());
    } else {
      bars(pkO, dim, matchGain());
      bars(pkP, on, 1);
    }
  }
  new ResizeObserver(() => { peaksFor(); draw(); ruler(); tick(); }).observe(cv);

  // Time labels under the waveform, spaced so they never crowd: the step grows with the file length.
  function ruler() {
    const r = $('ruler'), d = dur(), w = r.clientWidth;
    if (!d || !w) { r.replaceChildren(); return; }
    const step = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600].find(s => (s / d) * w >= 80) || 600;
    const label = t => (step < 1 ? clock(t) : clock(t).replace(/\.\d$/, ''));
    const marks = [];
    for (let t = 0; t <= d - step * 0.75; t += step) marks.push(t);
    marks.push(d);
    r.replaceChildren(...marks.map(t => {
      const s = document.createElement('span');
      s.style.left = `${(t / d) * 100}%`;
      s.textContent = label(t);
      return s;
    }));
  }

  const box = $('wavebox');
  let dragging = false, wasPlaying = false;
  const timeAt = e => { const r = box.getBoundingClientRect(); return ((e.clientX - r.left) / r.width) * dur(); };
  box.addEventListener('pointerdown', e => {
    if (!orig) return;
    dragging = true; wasPlaying = playing;
    box.setPointerCapture(e.pointerId);
    if (playing) stop();
    off = Math.max(0, Math.min(dur(), timeAt(e)));
    tick();
  });
  box.addEventListener('pointermove', e => {
    if (!dragging) return;
    off = Math.max(0, Math.min(dur(), timeAt(e)));
    tick();
  });
  const endDrag = () => { if (dragging) { dragging = false; if (wasPlaying) play(off); } };
  box.addEventListener('pointerup', endDrag);
  box.addEventListener('pointercancel', endDrag);
  box.addEventListener('keydown', e => {
    const step = e.shiftKey ? 1 : 5, map = { ArrowLeft: -step, ArrowRight: step, ArrowDown: -step, ArrowUp: step };
    if (e.key in map) { e.preventDefault(); seek(pos() + map[e.key]); }
    else if (e.key === 'Home') { e.preventDefault(); seek(0); }
    else if (e.key === 'End') { e.preventDefault(); seek(dur()); }
  });

  addEventListener('keydown', e => {
    const k = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && !e.altKey && (k === 'z' || k === 'y')) {
      e.preventDefault();
      if (k === 'y' || e.shiftKey) redo(); else undo();
      return;
    }
    if (!orig || e.ctrlKey || e.metaKey || e.altKey) return;
    const tag = e.target.tagName;
    if (tag === 'INPUT' || tag === 'BUTTON' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'A') return;
    if (e.code === 'Space') { e.preventDefault(); playing ? stop() : play(pos()); }
    else if (e.key === 'b' || e.key === 'B') setBefore(!before);
  });

  /* ---------- export ---------- */
  function wav(x) {
    const n = x.length, buf = new ArrayBuffer(44 + n * 3), v = new DataView(buf), u = new Uint8Array(buf);
    const str = (o, s) => { for (let i = 0; i < s.length; i++) u[o + i] = s.charCodeAt(i); };
    str(0, 'RIFF'); v.setUint32(4, 36 + n * 3, true); str(8, 'WAVE');
    str(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, SR, true); v.setUint32(28, SR * 3, true); v.setUint16(32, 3, true); v.setUint16(34, 24, true);
    str(36, 'data'); v.setUint32(40, n * 3, true);
    for (let i = 0, o = 44; i < n; i++, o += 3) {
      const val = Number.isFinite(x[i]) ? x[i] : 0;
      const s = Math.round(Math.max(-1, Math.min(1, val)) * 8388607);
      u[o] = s & 255; u[o + 1] = (s >> 8) & 255; u[o + 2] = (s >> 16) & 255;
    }
    return new Blob([buf], { type: 'audio/wav' });
  }
  $('dl').addEventListener('click', () => {
    if (!procData) return;
    if (lastDlUrl) URL.revokeObjectURL(lastDlUrl);
    const a = document.createElement('a');
    const url = URL.createObjectURL(wav(procData));
    lastDlUrl = url;
    a.href = url;
    a.download = `${baseName}-clean.wav`;
    a.click();
    setTimeout(() => { if (lastDlUrl === url) { URL.revokeObjectURL(url); lastDlUrl = ''; } }, 5000);
  });

  document.addEventListener('themechange', draw); // theme.js owns the toggle; the canvas just repaints

  render();
})();
