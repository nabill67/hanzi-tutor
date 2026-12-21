/* =====================================================================
   PRONUNCIATION PRACTICE — record the student, track pitch (YIN),
   split into syllables, classify each tone and compare with native audio.
   ===================================================================== */
const TONE_NAMES = { 0: "neutral", 1: "1st", 2: "2nd", 3: "3rd", 4: "4th" };
const TONE_ADVICE = {
  1: "Keep it high and level, like singing one long note.",
  2: "Start in the middle and rise, like asking “Huh?”.",
  3: "Go low: dip down, and at the end of a word come back up a little.",
  4: "Start high and drop sharply, like a firm “No!”.",
};
const POINTS = 20;           // samples per syllable in the comparison
const Y_LIMIT = 8;           // chart range in semitones

const pwSelect = document.getElementById("practice-word");
const pwRecordBtn = document.getElementById("pw-record");
const pitchSvg = document.getElementById("pitch-chart");
const pitchTip = document.getElementById("pitch-tip");
const pwResult = document.getElementById("pw-result");
let practiceWord = null;
let studentContours = null;
const referenceCache = new Map();

/* ---------- word picker ---------- */
(function buildPicker() {
  const groups = {};
  VOCAB.forEach(v => (groups[v.list] = groups[v.list] || []).push(v));
  Object.entries(groups).forEach(([list, words]) => {
    const og = document.createElement("optgroup");
    og.label = list;
    words.forEach(v => {
      const o = document.createElement("option");
      o.value = v.ch;
      o.textContent = `${v.ch}  ${v.pinyin}`;
      og.appendChild(o);
    });
    pwSelect.appendChild(og);
  });
})();

function setPracticeStatus(text) { document.getElementById("pw-status").textContent = text; }

function setPracticeWord(word) {
  const v = VOCAB_MAP[word];
  if (!v) return;
  practiceWord = v;
  pwSelect.value = word;
  document.getElementById("pw-ch").textContent = v.ch;
  document.getElementById("pw-py").textContent = v.pinyin;
  studentContours = null;
  pwResult.innerHTML = "";
  const sandhi = v.tones.some((t, i) => t !== v.spoken_tones[i]);
  setPracticeStatus(sandhi
    ? `Tone change: written ${v.tones.join("-")}, spoken ${v.spoken_tones.join("-")} — a 3rd tone before another 3rd tone is said as a 2nd.`
    : "Press Listen, then Record and say the word. Hanzi compares your pitch with the native audio.");
  renderPitchChart();
  loadReference(v).then(() => { if (practiceWord === v) renderPitchChart(); });
}

pwSelect.addEventListener("change", () => setPracticeWord(pwSelect.value));
document.getElementById("pw-listen").addEventListener("click", () => practiceWord && speak(practiceWord.ch));
document.getElementById("pw-slow").addEventListener("click", () => practiceWord && speak(practiceWord.ch, true));
document.getElementById("pw-draw").addEventListener("click", () => practiceWord && drawStandalone(practiceWord.ch));

/* ---------- audio decoding ---------- */
async function decodeToMono(arrayBuffer) {
  const ctx = new OfflineAudioContext(1, 1, 48000);
  const buf = await ctx.decodeAudioData(arrayBuffer);
  return { samples: buf.getChannelData(0), sampleRate: buf.sampleRate };
}

/* ---------- pitch tracking (YIN) ---------- */
function peakOf(samples) {
  let peak = 0;
  for (let i = 0; i < samples.length; i++) { const a = Math.abs(samples[i]); if (a > peak) peak = a; }
  return peak;
}

function trackPitch(samples, sampleRate) {
  const factor = Math.max(1, Math.floor(sampleRate / 16000));
  const fs = sampleRate / factor;
  const n = Math.floor(samples.length / factor);
  // Even out the volume first, so a quiet laptop mic is analysed like a loud one.
  const gain = 0.9 / Math.max(peakOf(samples), 1e-6);
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let k = 0; k < factor; k++) s += samples[i * factor + k];
    x[i] = (s / factor) * gain;
  }
  const hop = Math.round(fs * 0.01), W = Math.round(fs * 0.032);
  const tauMin = Math.floor(fs / 450), tauMax = Math.ceil(fs / 70);
  const f0 = [], rms = [];
  const d = new Float32Array(tauMax + 1);
  for (let start = 0; start + W + tauMax < n; start += hop) {
    let energy = 0;
    for (let j = 0; j < W; j++) energy += x[start + j] * x[start + j];
    rms.push(Math.sqrt(energy / W));
    let running = 0, best = -1;
    d[0] = 1;
    for (let tau = 1; tau <= tauMax; tau++) {
      let sum = 0;
      for (let j = 0; j < W; j++) { const diff = x[start + j] - x[start + j + tau]; sum += diff * diff; }
      running += sum;
      d[tau] = running > 0 ? sum * tau / running : 1;
    }
    let globalMin = tauMin;
    for (let tau = tauMin; tau <= tauMax; tau++) {
      if (d[tau] < d[globalMin]) globalMin = tau;
      if (d[tau] < 0.2) {
        while (tau + 1 <= tauMax && d[tau + 1] < d[tau]) tau++;
        best = tau;
        break;
      }
    }
    if (best < 0 && d[globalMin] < 0.35) best = globalMin;  // creaky voice, common in low 3rd tones
    if (best > 0 && best < tauMax) {
      const a = d[best - 1], b = d[best], c = d[best + 1];
      const shift = (a - c) / (2 * (a - 2 * b + c)) || 0;
      f0.push(fs / (best + Math.max(-1, Math.min(1, shift))));
    } else {
      f0.push(NaN);
    }
  }
  // Keep frames clearly louder than both the room's background noise and the quietest speech.
  const maxRms = Math.max(...rms, 1e-9);
  const noiseFloor = [...rms].sort((a, b) => a - b)[Math.floor(rms.length * 0.2)] || 0;
  const gate = Math.max(maxRms * 0.08, noiseFloor * 2.5);
  for (let i = 0; i < f0.length; i++) if (rms[i] < gate) f0[i] = NaN;
  return cleanPitch(f0, rms);
}

function median(arr) {
  const s = arr.filter(v => !Number.isNaN(v)).sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : NaN;
}

function cleanPitch(f0, rms) {
  // Octave errors show up as sudden 2x jumps between neighbouring frames;
  // real tone movement is gradual, so only correct relative to the previous frame.
  const fixed = [...f0];
  let prev = NaN, prevIdx = -10;
  for (let i = 0; i < fixed.length; i++) {
    let v = fixed[i];
    if (Number.isNaN(v)) continue;
    if (!Number.isNaN(prev) && i - prevIdx <= 5) {
      if (v / prev > 1.8) v /= 2;
      else if (v / prev < 0.56) v *= 2;
    }
    fixed[i] = v; prev = v; prevIdx = i;
  }
  const smooth = fixed.map((v, i) => Number.isNaN(v) ? NaN : median(fixed.slice(Math.max(0, i - 2), i + 3)));
  smooth.forEach((v, i) => { fixed[i] = v; });
  const ref = median(fixed);
  const semis = fixed.map(v => Number.isNaN(v) ? NaN : 12 * Math.log2(v / ref));
  // drop isolated voiced frames (clicks/noise)
  const has = j => j >= 0 && j < semis.length && !Number.isNaN(semis[j]);
  const voiced = semis.map((v, i) => has(i) && (has(i - 1) || has(i + 1)));
  return { semis: semis.map((v, i) => voiced[i] ? v : NaN), rms, voiced };
}

/* ---------- syllable segmentation ---------- */
function segmentSyllables(track, count) {
  const { voiced, rms } = track;
  let runs = [];
  for (let i = 0; i < voiced.length; i++) {
    if (!voiced[i]) continue;
    const last = runs[runs.length - 1];
    if (last && i - last.end <= 4) last.end = i; else runs.push({ start: i, end: i });
  }
  const long = runs.filter(r => r.end - r.start >= 6);
  if (long.length) runs = long;
  if (!runs.length) return null;
  while (runs.length > count) {
    let gi = 0;
    for (let i = 1; i < runs.length - 1; i++) {
      if (runs[i + 1].start - runs[i].end < runs[gi + 1].start - runs[gi].end) gi = i;
    }
    runs.splice(gi, 2, { start: runs[gi].start, end: runs[gi + 1].end });
  }
  while (runs.length < count) {
    let li = 0;
    runs.forEach((r, i) => { if (r.end - r.start > runs[li].end - runs[li].start) li = i; });
    const r = runs[li];
    if (r.end - r.start < 12) break;
    const lo = r.start + Math.floor((r.end - r.start) * 0.3), hi = r.start + Math.ceil((r.end - r.start) * 0.7);
    let cut = lo;
    for (let i = lo; i <= hi; i++) if (rms[i] < rms[cut]) cut = i;
    runs.splice(li, 1, { start: r.start, end: cut - 1 }, { start: cut + 1, end: r.end });
  }
  if (runs.length !== count) {
    const first = runs[0].start, last = runs[runs.length - 1].end, step = (last - first + 1) / count;
    runs = Array.from({ length: count }, (_, i) => ({ start: Math.round(first + i * step), end: Math.round(first + (i + 1) * step) - 1 }));
  }
  return runs;
}

function contourFor(track, run) {
  const pts = [];
  for (let i = run.start; i <= run.end; i++) if (!Number.isNaN(track.semis[i])) pts.push(track.semis[i]);
  const trim = Math.floor(pts.length * 0.1);
  const core = pts.slice(trim, pts.length - trim);
  if (core.length < 3) return null;
  return Array.from({ length: POINTS }, (_, k) => {
    const pos = (k / (POINTS - 1)) * (core.length - 1), i = Math.floor(pos), f = pos - i;
    return i + 1 < core.length ? core[i] * (1 - f) + core[i + 1] * f : core[i];
  });
}

function analyse(samples, sampleRate, count) {
  const track = trackPitch(samples, sampleRate);
  const runs = segmentSyllables(track, count);
  if (!runs) return null;
  return runs.map(r => contourFor(track, r));
}

/* ---------- tone classification ---------- */
function mean(arr) { return arr.reduce((a, b) => a + b, 0) / arr.length; }

// Height of each syllable is judged against the whole word, so in
// multi-syllable words a low half-3rd tone can be told from a high 4th tone.
function utteranceRange(contours) {
  const all = contours.filter(Boolean).flat().sort((a, b) => a - b);
  if (!all.length) return null;
  const at = p => all[Math.min(all.length - 1, Math.floor(p * all.length))];
  return { lo: at(0.1), hi: at(0.9) };
}

function classifyTone(c, ctx) {
  if (!c) return null;
  const q = Math.max(2, Math.floor(c.length / 4));
  const start = mean(c.slice(0, q)), end = mean(c.slice(-q)), avg = mean(c);
  let min = Infinity, minIdx = 0, max = -Infinity;
  c.forEach((v, i) => { if (v < min) { min = v; minIdx = i; } if (v > max) max = v; });
  const minPos = minIdx / (c.length - 1), range = max - min, delta = end - start;
  const span = ctx && ctx.hi - ctx.lo > 3 ? ctx.hi - ctx.lo : null;
  const height = v => span ? (v - ctx.lo) / span : 0.5;

  const last = c[c.length - 1];
  if ((delta >= 1.5 && end >= max - 1) || (last - start >= 2 && last >= max - 0.5)) return 2;
  if (minPos > 0.15 && minPos < 0.9 && start - min > 1 && end - min > 1.2) return 3;
  if (delta <= -1.5) return span && height(start) < 0.55 ? 3 : 4;
  if (range < 2 || Math.abs(delta) < 1.5) return span && height(avg) < 0.35 ? 3 : 1;
  return delta > 0 ? 2 : 4;
}

// Neutral-tone syllables float (often high after a 3rd tone), so they don't set the range.
function classifyAll(contours, spokenTones) {
  const toned = contours.filter((c, i) => spokenTones[i] !== 0);
  const ctx = toned.length > 1 ? utteranceRange(toned) : null;
  const heard = contours.map(c => classifyTone(c, ctx));
  // A neutral syllable lands high after a 3rd tone but low after a 4th:
  // use it to tell a falling half-3rd (我们, 早上) from a real 4th (谢谢, 爸爸).
  heard.forEach((t, i) => {
    const c = contours[i], next = contours[i + 1];
    if (t === 4 && spokenTones[i + 1] === 0 && c && next) {
      const end = mean(c.slice(-Math.max(2, Math.floor(c.length / 4))));
      if (mean(next) > end + 1.5) heard[i] = 3;
    }
  });
  return heard;
}

/* ---------- reference (native audio from /api/tts, else the ideal shape) ---------- */
const IDEAL = { 0: [-2, -3], 1: [5, 5], 2: [0, 5.5], 3: [-2.5, -6, -1], 4: [5.5, -5] };
function idealContour(tone) {
  const pts = IDEAL[tone] || IDEAL[0];
  return Array.from({ length: POINTS }, (_, k) => {
    const pos = (k / (POINTS - 1)) * (pts.length - 1), i = Math.floor(pos), f = pos - i;
    return i + 1 < pts.length ? pts[i] * (1 - f) + pts[i + 1] * f : pts[i];
  });
}

async function loadReference(v) {
  if (referenceCache.has(v.ch)) return referenceCache.get(v.ch);
  let ref = { source: "ideal", contours: v.spoken_tones.map(idealContour) };
  try {
    const res = await fetch(`/api/tts?text=${encodeURIComponent(v.ch)}`);
    if (res.ok) {
      const { samples, sampleRate } = await decodeToMono(await res.arrayBuffer());
      const contours = analyse(samples, sampleRate, v.syllables.length);
      if (contours && contours.every(Boolean)) ref = { source: "audio", contours };
    }
  } catch (e) { console.warn("reference audio unavailable", e); }
  referenceCache.set(v.ch, ref);
  return ref;
}

/* ---------- recording ---------- */
let recorder = null;
const MAX_RECORD_MS = 8000;      // give up waiting after this long
const SILENCE_AFTER_MS = 900;    // stop this long after the voice ends

// Watches the microphone level while recording: draws the level on the Stop
// button, waits for the student to start speaking, and stops once they finish.
function watchLevel(stream, onDone, btn = pwRecordBtn) {
  const ctx = new AudioContext();
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 1024;
  ctx.createMediaStreamSource(stream).connect(analyser);
  const buf = new Float32Array(analyser.fftSize);
  let floor = Infinity, loudest = 0, heardVoice = false, quietSince = 0;
  const started = performance.now();
  const timer = setInterval(() => {
    analyser.getFloatTimeDomainData(buf);
    let sum = 0;
    for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
    const level = Math.sqrt(sum / buf.length), now = performance.now();
    floor = Math.min(floor * 1.01, Math.max(level, 1e-5));   // slowly-tracked background noise
    loudest = Math.max(loudest, level);
    btn.style.setProperty("--level", Math.min(100, Math.sqrt(level / Math.max(loudest, 0.02)) * 100) + "%");
    const speaking = level > floor * 2.5 && level > loudest * 0.15;
    if (speaking) { heardVoice = true; quietSince = 0; }
    else if (heardVoice && !quietSince) quietSince = now;
    if ((heardVoice && quietSince && now - quietSince > SILENCE_AFTER_MS) || now - started > MAX_RECORD_MS) onDone();
  }, 50);
  return () => { clearInterval(timer); ctx.close(); btn.style.removeProperty("--level"); };
}

pwRecordBtn.addEventListener("click", async () => {
  if (recorder && recorder.state === "recording") { recorder.stop(); return; }
  if (!practiceWord) return;
  if (!navigator.mediaDevices || !window.MediaRecorder) {
    setPracticeStatus("This browser can't record audio — try Chrome or Edge.");
    return;
  }
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
  } catch (e) {
    setPracticeStatus("Microphone blocked — allow microphone access for this page and try again.");
    return;
  }
  const word = practiceWord;
  const chunks = [];
  const rec = recorder = new MediaRecorder(stream);
  const stopWatching = watchLevel(stream, () => rec.state === "recording" && rec.stop());
  rec.ondataavailable = e => chunks.push(e.data);
  rec.onstop = async () => {
    stopWatching();
    stream.getTracks().forEach(t => t.stop());
    pwRecordBtn.classList.remove("recording");
    pwRecordBtn.textContent = "● Record";
    setPracticeStatus("Analysing your tones…");
    try {
      const blob = new Blob(chunks, { type: rec.mimeType });
      const { samples, sampleRate } = await decodeToMono(await blob.arrayBuffer());
      if (peakOf(samples) < 0.0005) {
        setPracticeStatus("The microphone recorded only silence — check that the right microphone is selected (and not muted) in Windows sound settings, then try again.");
        return;
      }
      gradeAttempt(word, analyse(samples, sampleRate, word.syllables.length));
    } catch (e) {
      console.warn(e);
      setPracticeStatus("Couldn't read the recording — please try again.");
    }
  };
  rec.start();
  pwRecordBtn.classList.add("recording");
  pwRecordBtn.textContent = "■ Stop";
  setPracticeStatus(`Recording… say ${word.ch} (${word.pinyin}). It stops by itself when you finish.`);
});

/* ---------- grading ---------- */
async function gradeAttempt(word, contours) {
  if (word !== practiceWord) return;
  if (!contours || contours.every(c => !c)) {
    studentContours = null;
    renderPitchChart();
    setPracticeStatus("I couldn't hear your voice — speak a little louder, closer to the microphone, and try again.");
    return;
  }
  studentContours = contours;
  const ref = await loadReference(word);
  renderPitchChart();

  // A syllable counts as right if its shape is the textbook tone, or the same
  // shape the native speaker actually used (e.g. a half-3rd before a neutral tone).
  const heardAll = classifyAll(contours, word.spoken_tones);
  const refHeard = ref.source === "audio" ? classifyAll(ref.contours, word.spoken_tones) : [];
  const rows = word.syllables.map((syl, i) => {
    const expected = word.spoken_tones[i];
    const heard = heardAll[i];
    const ok = heard != null && (heard === expected || heard === refHeard[i]);
    return { syl, expected, written: word.tones[i], heard: ok ? expected : heard, ok, graded: expected !== 0 };
  });
  const graded = rows.filter(r => r.graded);
  const missed = graded.filter(r => !r.ok);

  pwResult.innerHTML = "";
  rows.forEach(r => {
    const row = document.createElement("div");
    row.className = "syl-row " + (!r.graded ? "skip" : r.ok ? "ok" : "miss");
    const syl = document.createElement("span");
    syl.className = "syl";
    syl.textContent = r.syl;
    const chip = document.createElement("span");
    chip.className = "tone-chip";
    chip.textContent = r.graded ? `${TONE_NAMES[r.expected]} tone` : "neutral";
    const verdict = document.createElement("span");
    verdict.className = "verdict";
    if (!r.graded) verdict.textContent = "not graded";
    else if (r.heard == null) verdict.textContent = "couldn't hear";
    else if (r.ok) verdict.textContent = "✓ correct";
    else verdict.textContent = `✗ sounded ${TONE_NAMES[r.heard]}`;
    row.append(syl, chip, verdict);
    pwResult.appendChild(row);
  });
  missed.slice(0, 2).forEach(r => {
    const p = document.createElement("div");
    p.className = "advice";
    const sandhi = r.written !== r.expected ? " (written 3rd, but said as 2nd before another 3rd tone)" : "";
    p.textContent = `${r.syl}${sandhi}: ${TONE_ADVICE[r.expected]}`;
    pwResult.appendChild(p);
  });

  setPracticeStatus(missed.length
    ? `You missed the tone on ${missed.map(r => r.syl).join(", ")} — compare your orange line with the blue one and try again.`
    : `All tones correct on ${word.ch} — great job!`);
  if (graded.length) {
    logEvent("tone", word.ch, missed.length === 0, {
      syllables: rows.filter(r => r.graded).map(r => ({ syl: r.syl, expected: r.expected, heard: r.heard })),
    });
  }
}

/* ---------- pitch chart ---------- */
function renderPitchChart() {
  const NS = "http://www.w3.org/2000/svg";
  const W = pitchSvg.clientWidth || 520, H = 170;
  const m = { l: 30, r: 58, t: 22, b: 16 };
  pitchSvg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  pitchSvg.innerHTML = "";
  if (!practiceWord) return;
  const n = practiceWord.syllables.length;
  const plotW = W - m.l - m.r, plotH = H - m.t - m.b;
  const xFor = (s, k) => m.l + ((s + k / (POINTS - 1)) / n) * plotW;
  const yFor = v => m.t + ((Y_LIMIT - Math.max(-Y_LIMIT, Math.min(Y_LIMIT, v))) / (2 * Y_LIMIT)) * plotH;
  const el = (tag, attrs, text) => {
    const e = document.createElementNS(NS, tag);
    Object.entries(attrs).forEach(([k, v]) => e.setAttribute(k, v));
    if (text != null) e.textContent = text;
    pitchSvg.appendChild(e);
    return e;
  };
  const muted = getComputedStyle(document.documentElement).getPropertyValue("--muted");

  [-6, 0, 6].forEach(v => {
    el("line", { x1: m.l, x2: m.l + plotW, y1: yFor(v), y2: yFor(v), stroke: v === 0 ? "var(--axis)" : "var(--grid)", "stroke-width": 1 });
    el("text", { x: m.l - 6, y: yFor(v) + 4, "text-anchor": "end", "font-size": 10, fill: muted }, v > 0 ? `+${v}` : `${v}`);
  });
  el("text", { x: m.l, y: H - 2, "font-size": 9.5, fill: muted }, "pitch in semitones, relative to each voice's average");
  for (let s = 0; s < n; s++) {
    if (s > 0) el("line", { x1: xFor(s, 0), x2: xFor(s, 0), y1: m.t - 4, y2: m.t + plotH, stroke: "var(--grid)", "stroke-dasharray": "3 4" });
    el("text", { x: m.l + ((s + 0.5) / n) * plotW, y: 13, "text-anchor": "middle", "font-size": 11.5, "font-weight": 600, fill: muted }, practiceWord.syllables[s]);
  }

  const ref = referenceCache.get(practiceWord.ch);
  const series = [];
  if (ref) series.push({ name: ref.source === "audio" ? "Native" : "Target", contours: ref.contours, color: "var(--series-1)", dash: ref.source === "audio" ? null : "5 4" });
  if (studentContours) series.push({ name: "You", contours: studentContours, color: "var(--series-2)" });
  document.querySelector("#pitch-wrap .chart-legend span").lastChild.textContent =
    ref && ref.source !== "audio" ? "Target tone shape" : "Native speaker";

  const endLabels = [];
  series.forEach(sr => {
    let d = "";
    sr.contours.forEach((c, s) => {
      if (!c) return;
      c.forEach((v, k) => { d += `${k === 0 ? "M" : "L"}${xFor(s, k).toFixed(1)},${yFor(v).toFixed(1)} `; });
    });
    if (!d) return;
    const path = el("path", { d, fill: "none", stroke: sr.color, "stroke-width": 2, "stroke-linecap": "round", "stroke-linejoin": "round" });
    if (sr.dash) path.setAttribute("stroke-dasharray", sr.dash);
    const lastS = sr.contours.map((c, i) => c ? i : -1).filter(i => i >= 0).pop();
    if (lastS != null) endLabels.push({ name: sr.name, color: sr.color, x: xFor(lastS, POINTS - 1), y: yFor(sr.contours[lastS][POINTS - 1]) });
  });
  if (endLabels.length === 2 && Math.abs(endLabels[0].y - endLabels[1].y) < 13) {
    const [a, b] = endLabels[0].y <= endLabels[1].y ? endLabels : [endLabels[1], endLabels[0]];
    const mid = (a.y + b.y) / 2;
    a.y = mid - 7; b.y = mid + 7;
  }
  endLabels.forEach(l => {
    el("circle", { cx: l.x + 8, cy: l.y, r: 3, fill: l.color });
    el("text", { x: l.x + 14, y: l.y + 4, "font-size": 11, fill: "var(--ink)" }, l.name);
  });

  const cross = el("line", { y1: m.t - 4, y2: m.t + plotH, stroke: "var(--axis)", "stroke-width": 1, visibility: "hidden" });
  const hit = el("rect", { x: m.l, y: 0, width: plotW, height: H, fill: "transparent" });
  hit.addEventListener("mousemove", e => {
    const box = pitchSvg.getBoundingClientRect();
    const px = (e.clientX - box.left) * (W / box.width);
    const frac = Math.max(0, Math.min(0.9999, (px - m.l) / plotW)) * n;
    const s = Math.floor(frac), k = Math.round((frac - s) * (POINTS - 1));
    cross.setAttribute("x1", xFor(s, k)); cross.setAttribute("x2", xFor(s, k));
    cross.setAttribute("visibility", "visible");
    const fmt = v => v == null ? "—" : `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(1)} st`;
    const parts = series.map(sr => `${sr.name} ${fmt(sr.contours[s] ? sr.contours[s][k] : null)}`);
    pitchTip.textContent = `${practiceWord.syllables[s]} · ${parts.join(" · ") || "no data yet"}`;
    pitchTip.classList.add("shown");
    const wrapBox = document.getElementById("pitch-wrap").getBoundingClientRect();
    const left = Math.min(e.clientX - wrapBox.left + 12, wrapBox.width - pitchTip.offsetWidth - 6);
    pitchTip.style.left = `${Math.max(6, left)}px`;
    pitchTip.style.top = `${e.clientY - wrapBox.top - 34}px`;
  });
  hit.addEventListener("mouseleave", () => { cross.setAttribute("visibility", "hidden"); pitchTip.classList.remove("shown"); });
}

let lastChartWidth = 0;
new ResizeObserver(() => {
  const w = pitchSvg.clientWidth;
  if (w && Math.abs(w - lastChartWidth) > 2) { lastChartWidth = w; renderPitchChart(); }
}).observe(pitchSvg);
setPracticeWord("你好");
