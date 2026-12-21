/* =====================================================================
   DATA + SERVER HELPERS
   ===================================================================== */
const VOCAB = window.VOCAB;
const VOCAB_MAP = Object.fromEntries(VOCAB.map(v => [v.ch, v]));
const CJK = /[㐀-鿿]/;

function getStudent() { return localStorage.getItem("hanzi-student") || "Student"; }
function setStudent(name) { localStorage.setItem("hanzi-student", name.trim().slice(0, 40) || "Student"); }

async function postJSON(url, body) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...body, student: getStudent() }),
  });
  if (!res.ok) throw new Error(`${url} → HTTP ${res.status}`);
  return res.json();
}

// Work still running on screen (drawing, audio, loading). Agent mode waits for
// it to finish before it looks at the screen again.
let uiBusy = 0;
function trackBusy(promise) {
  uiBusy++;
  return Promise.resolve(promise).finally(() => { uiBusy--; });
}

function logEvent(kind, word, correct, detail) {
  postJSON("/api/events", { kind, word, correct, detail }).catch(e => console.warn("progress not saved", e));
}

/* =====================================================================
   THEME TOGGLE
   ===================================================================== */
const root = document.documentElement;
const savedTheme = localStorage.getItem("hanzi-theme");
if (savedTheme) root.dataset.theme = savedTheme;
document.getElementById("theme-toggle").addEventListener("click", () => {
  const next = (root.dataset.theme === "dark") ? "light" :
               (root.dataset.theme === "light") ? "dark" :
               (matchMedia("(prefers-color-scheme: dark)").matches ? "light" : "dark");
  root.dataset.theme = next;
  localStorage.setItem("hanzi-theme", next);
});

/* =====================================================================
   HANZI CURSOR
   ===================================================================== */
const cursorEl = document.getElementById("hanzi-cursor");
let cursorX = window.innerWidth / 2, cursorY = window.innerHeight / 2;
setCursorPos(cursorX, cursorY);

function setCursorPos(x, y) {
  cursorX = x; cursorY = y;
  cursorEl.style.transform = `translate(${x}px, ${y}px)`;
  cursorEl.classList.toggle("flip", x > window.innerWidth - 94);
}
// Showing cancels any hide still pending from an earlier run; otherwise that
// late hide would make the brush vanish as soon as the new run starts.
let hideTimer = null;
function showCursor() { clearTimeout(hideTimer); cursorEl.classList.add("visible"); }
function hideCursor(delay = 500) {
  clearTimeout(hideTimer);
  hideTimer = setTimeout(() => cursorEl.classList.remove("visible"), delay);
}
function easeInOutCubic(t) { return t < 0.5 ? 4*t*t*t : 1 - Math.pow(-2*t+2, 3)/2; }

function moveCursorTo(x, y, duration, token) {
  return new Promise(resolve => {
    const startX = cursorX, startY = cursorY, dx = x - startX, dy = y - startY;
    if (duration <= 0 || (dx === 0 && dy === 0)) { setCursorPos(x, y); resolve(); return; }
    const start = performance.now();
    function frame(now) {
      if (token && token.cancelled) { resolve(); return; }
      const t = Math.min(1, (now - start) / duration), e = easeInOutCubic(t);
      setCursorPos(startX + dx * e, startY + dy * e);
      if (t < 1) requestAnimationFrame(frame); else resolve();
    }
    requestAnimationFrame(frame);
  });
}

async function moveCursorToEl(el, token, duration = 600) {
  const r = el.getBoundingClientRect();
  await moveCursorTo(r.left + r.width / 2, r.top + r.height / 2, duration, token);
}

function ripple() {
  const r = document.createElement("div");
  r.className = "ripple";
  r.style.left = cursorX + "px";
  r.style.top = cursorY + "px";
  document.body.appendChild(r);
  setTimeout(() => r.remove(), 550);
}

function wait(ms, token) {
  return new Promise(resolve => {
    const t = setTimeout(() => { clearInterval(check); resolve(); }, ms);
    const check = setInterval(() => {
      if (token && token.cancelled) { clearTimeout(t); clearInterval(check); resolve(); }
    }, 30);
  });
}

/* =====================================================================
   TABS / SPLIT LAYOUT
   ===================================================================== */
const layoutEl = document.getElementById("layout");
const tabButtons = [...document.querySelectorAll(".tab")];
let activeTool = null;
const tabShownHooks = {};

function switchTab(tab) {
  activeTool = tab === "chatbot" ? null : tab;
  layoutEl.classList.toggle("split", !!activeTool);
  tabButtons.forEach(b => b.classList.toggle("active", b.dataset.tab === tab));
  document.querySelectorAll(".tool-view").forEach(v => v.classList.remove("visible"));
  if (activeTool) {
    document.getElementById("view-" + activeTool).classList.add("visible");
    if (tabShownHooks[activeTool]) tabShownHooks[activeTool]();
  }
}

let activeRunToken = null;
function cancelActiveRun() {
  if (activeRunToken) activeRunToken.cancelled = true;
  hideCursor(200);
}
tabButtons.forEach(btn => btn.addEventListener("click", () => { cancelActiveRun(); switchTab(btn.dataset.tab); }));

/* =====================================================================
   ACTION RUNNER — the AI's reply drives these on screen.
   Only these types exist; there is deliberately no destructive action.
   ===================================================================== */
function runActions(actions) { return trackBusy(runActionsInner(actions)); }
async function runActionsInner(actions) {
  cancelActiveRun();
  const token = { cancelled: false };
  activeRunToken = token;
  showCursor();
  for (const action of actions) {
    if (token.cancelled) return;
    try { await performAction(action, token); }
    catch (e) { console.warn("action failed", action, e); }
  }
  if (!token.cancelled) hideCursor();
}

async function performAction(action, token) {
  switch (action.type) {
    case "open_tab": return doOpenTab(action.tab, token);
    case "draw": return doDraw(action.text, token);
    case "show_pinyin": return doShowPinyin(action.text);
    case "speak": return doSpeak(action.text, token);
    case "practice": return doPractice(action.text, token);
    case "start_quiz": await doOpenTab("quiz", token); if (!token.cancelled) loadQuiz(); return;
    case "start_game": await doOpenTab("game", token); if (!token.cancelled) startGame(); return;
    default: console.warn("Unknown action type:", action.type);
  }
}

async function doOpenTab(tab, token) {
  const btn = document.querySelector(`.tab[data-tab="${tab}"]`);
  if (!btn) return;
  if ((tab === "chatbot" && !activeTool) || tab === activeTool) return;
  await moveCursorToEl(btn, token, 650);
  if (token.cancelled) return;
  ripple();
  switchTab(tab);
  await wait(600, token);
}

async function doShowPinyin(text) {
  [...(text || "")].forEach(ch => {
    const cap = board.querySelector(`.char-cell[data-char="${ch}"] .char-caption`);
    if (cap) cap.classList.add("shown");
  });
}

async function doSpeak(text, token) {
  if (activeTool === "character") {
    await moveCursorToEl(document.getElementById("pw-listen"), token, 500);
    if (token.cancelled) return;
    ripple();
  }
  await speak(text);
}

async function doPractice(word, token) {
  await doOpenTab("character", token);
  if (token.cancelled) return;
  setPracticeWord(word);
  const panel = document.getElementById("practice");
  panel.classList.remove("flash"); void panel.offsetWidth; panel.classList.add("flash");
  await moveCursorToEl(document.getElementById("pw-listen"), token, 550);
  if (token.cancelled) return;
  ripple();
  await speak(word);
  await moveCursorToEl(document.getElementById("pw-record"), token, 500);
  setPracticeStatus("Your turn — press ● Record and say " + word + ".");
  await wait(700, token);
}

/* =====================================================================
   AUDIO — server TTS (gTTS), falling back to the browser's Chinese voice
   ===================================================================== */
let currentAudio = null;
let currentAudioDone = null;
// voice "male": the same recording played a little lower and slower (Luqman and Siva in the Talk game).
function speak(text, slow = false, { voice } = {}) {
  return trackBusy(new Promise(resolve => {
    if (currentAudio) { currentAudio.pause(); if (currentAudioDone) currentAudioDone(); }
    currentAudioDone = resolve;
    const audio = new Audio(`/api/tts?text=${encodeURIComponent(text)}${slow ? "&slow=1" : ""}`);
    if (voice === "male") { audio.preservesPitch = false; audio.playbackRate = 0.84; }
    currentAudio = audio;
    audio.onended = resolve;
    audio.onerror = () => speakWithBrowser(text, slow, voice).then(resolve);
    audio.play().catch(() => speakWithBrowser(text, slow, voice).then(resolve));
  }));
}

function speakWithBrowser(text, slow, voice) {
  return new Promise(resolve => {
    if (!("speechSynthesis" in window)) { resolve(); return; }
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "zh-CN";
    u.rate = slow ? 0.6 : 0.9;
    if (voice === "male") u.pitch = 0.55;
    const voice = speechSynthesis.getVoices().find(v => v.lang && v.lang.toLowerCase().startsWith("zh"));
    if (voice) u.voice = voice;
    u.onend = resolve;
    u.onerror = resolve;
    speechSynthesis.speak(u);
  });
}

/* =====================================================================
   CHARACTER WHITEBOARD
   ===================================================================== */
const GRID = 1024;
const charDataCache = new Map();
const board = document.getElementById("char-board");
let lastDrawnText = "";

function getSpeedMultiplier() { return parseFloat(document.getElementById("speed-select").value); }

async function fetchCharData(ch) {
  if (charDataCache.has(ch)) return charDataCache.get(ch);
  const res = await fetch(`/static/strokes/${ch.codePointAt(0).toString(16)}.json`);
  if (!res.ok) throw new Error("no stroke data for " + ch);
  const data = await res.json();
  charDataCache.set(ch, data);
  return data;
}

function charInfo(ch, word) {
  const w = VOCAB_MAP[word];
  if (w && w.ch.length > 1) {
    const i = [...w.ch].indexOf(ch);
    return { pinyin: w.syllables[i] || "", meaning: i === 0 ? w.meaning : "" };
  }
  return VOCAB_MAP[ch] || { pinyin: "", meaning: "" };
}

function buildCell(ch, word, index) {
  const info = charInfo(ch, word);
  const cell = document.createElement("div");
  cell.className = "char-cell";
  cell.dataset.char = ch;
  cell.dataset.index = index;
  cell.innerHTML = `
    <svg viewBox="0 0 ${GRID} ${GRID}">
      <rect class="grid-border" x="4" y="4" width="${GRID-8}" height="${GRID-8}" />
      <line class="grid-line" x1="${GRID/2}" y1="0" x2="${GRID/2}" y2="${GRID}" />
      <line class="grid-line" x1="0" y1="${GRID/2}" x2="${GRID}" y2="${GRID/2}" />
      <line class="grid-line" x1="0" y1="0" x2="${GRID}" y2="${GRID}" />
      <line class="grid-line" x1="${GRID}" y1="0" x2="0" y2="${GRID}" />
      <!-- stroke data uses a y-up coordinate system: flip it so characters stand upright -->
      <g class="strokes-group" transform="translate(0, 900) scale(1, -1)"></g>
    </svg>
    <div class="char-caption"><div class="pinyin cjk"></div><div class="meaning"></div></div>`;
  cell.querySelector(".pinyin").textContent = info.pinyin;
  cell.querySelector(".meaning").textContent = info.meaning;
  board.appendChild(cell);
  return cell;
}

function polylineLength(pts) {
  let len = 0;
  for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i][0]-pts[i-1][0], pts[i][1]-pts[i-1][1]);
  return len;
}
function pointAtDistance(pts, dist) {
  let remaining = dist;
  for (let i = 1; i < pts.length; i++) {
    const segLen = Math.hypot(pts[i][0]-pts[i-1][0], pts[i][1]-pts[i-1][1]);
    if (remaining <= segLen || i === pts.length - 1) {
      const t = segLen === 0 ? 0 : Math.min(1, remaining / segLen);
      return [pts[i-1][0] + (pts[i][0]-pts[i-1][0]) * t, pts[i-1][1] + (pts[i][1]-pts[i-1][1]) * t];
    }
    remaining -= segLen;
  }
  return pts[pts.length-1];
}

function animateStroke(cell, group, strokeIdx, strokeD, medianPts, speedMult, token) {
  const svg = cell.querySelector("svg");
  const NS = "http://www.w3.org/2000/svg";
  const maskId = `mask-${cell.dataset.index}-${strokeIdx}-${Math.random().toString(36).slice(2,7)}`;
  const totalLen = Math.max(1, polylineLength(medianPts));
  const defs = document.createElementNS(NS, "defs");
  const mask = document.createElementNS(NS, "mask");
  mask.id = maskId;
  const bg = document.createElementNS(NS, "rect");
  bg.setAttribute("width", GRID); bg.setAttribute("height", GRID); bg.setAttribute("fill", "black");
  const revealPath = document.createElementNS(NS, "path");
  revealPath.setAttribute("class", "reveal-path");
  revealPath.setAttribute("d", "M " + medianPts.map(p => p.join(",")).join(" L "));
  revealPath.setAttribute("stroke-width", "160");
  revealPath.style.strokeDasharray = totalLen;
  revealPath.style.strokeDashoffset = totalLen;
  mask.append(bg, revealPath);
  defs.appendChild(mask);
  const inkPath = document.createElementNS(NS, "path");
  inkPath.setAttribute("class", "ink-path");
  inkPath.setAttribute("d", strokeD);
  inkPath.setAttribute("mask", `url(#${maskId})`);
  group.append(defs, inkPath);

  const durationMs = Math.max(140, (totalLen / 1024) * 900 * speedMult);
  return new Promise(resolve => {
    const start = performance.now();
    function frame(now) {
      if (token.cancelled) { revealPath.style.strokeDashoffset = 0; resolve(); return; }
      const t = Math.min(1, (now - start) / durationMs);
      revealPath.style.strokeDashoffset = totalLen * (1 - t);
      const local = pointAtDistance(medianPts, t * totalLen);
      const pt = svg.createSVGPoint();
      pt.x = local[0]; pt.y = local[1];
      const screenPt = pt.matrixTransform(group.getScreenCTM());
      setCursorPos(screenPt.x, screenPt.y);
      if (t < 1) requestAnimationFrame(frame); else resolve();
    }
    requestAnimationFrame(frame);
  });
}

async function drawCharacter(cell, token) {
  const ch = cell.dataset.char;
  cell.scrollIntoView({ behavior: "smooth", block: "nearest" });
  const svg = cell.querySelector("svg");
  const group = cell.querySelector(".strokes-group");
  group.innerHTML = "";
  let data;
  try { data = await fetchCharData(ch); }
  catch (e) { console.warn(e); return; }
  const { medians, strokes } = data;
  const toScreen = p => { const q = svg.createSVGPoint(); q.x = p[0]; q.y = p[1]; return q.matrixTransform(group.getScreenCTM()); };
  const s0 = toScreen(medians[0][0]);
  await moveCursorTo(s0.x, s0.y, 450, token);
  if (token.cancelled) return;
  cell.querySelector(".char-caption").classList.add("shown");
  const speedMult = getSpeedMultiplier();
  for (let i = 0; i < strokes.length; i++) {
    if (token.cancelled) return;
    cursorEl.classList.remove("lifted");
    await animateStroke(cell, group, i, strokes[i], medians[i], speedMult, token);
    if (token.cancelled) return;
    if (i < strokes.length - 1) {
      cursorEl.classList.add("lifted");
      const sN = toScreen(medians[i + 1][0]);
      await moveCursorTo(sN.x, sN.y, 220, token);
    }
  }
  cursorEl.classList.remove("lifted");
}

function prepareBoard(text) {
  board.innerHTML = "";
  [...text].filter(c => CJK.test(c)).forEach((ch, i) => buildCell(ch, text, i));
}

async function doDraw(text, token) {
  if (activeTool !== "character") {
    await doOpenTab("character", token);
    if (token.cancelled) return;
  }
  lastDrawnText = text;
  if (VOCAB_MAP[text]) {
    setPracticeWord(text);
    logEvent("lesson", text, null, null);
  }
  prepareBoard(text);
  for (const cell of board.querySelectorAll(".char-cell")) {
    if (token.cancelled) return;
    await drawCharacter(cell, token);
  }
}

function drawStandalone(text) { return trackBusy(drawStandaloneInner(text)); }
async function drawStandaloneInner(text) {
  cancelActiveRun();
  const token = { cancelled: false };
  activeRunToken = token;
  showCursor();
  await doDraw(text, token);
  if (!token.cancelled) hideCursor();
}

document.getElementById("replay-btn").addEventListener("click", () => {
  if (lastDrawnText) drawStandalone(lastDrawnText);
});

/* =====================================================================
   CHATBOT — talks to /api/chat (DeepSeek on the server)
   ===================================================================== */
const chatLog = document.getElementById("chat-log");
const chatInput = document.getElementById("chat-input");
const chatSend = document.getElementById("chat-send");
const chatHistory = [];

function appendMessage(role, text) {
  const wrap = document.createElement("div");
  wrap.className = "msg " + role;
  wrap.innerHTML = `<div class="who"></div><div class="bubble cjk"></div>`;
  wrap.querySelector(".who").textContent = role === "user" ? "You" : "Hanzi";
  wrap.querySelector(".bubble").textContent = text;
  chatLog.appendChild(wrap);
  chatLog.scrollTop = chatLog.scrollHeight;
  return wrap;
}

// RAG citations: the Chapter 1 pieces the answer was based on. Click one to read it.
function appendSources(msgEl, sources) {
  const box = document.createElement("div");
  box.className = "sources";
  box.innerHTML = `<span class="sources-label">Sources</span>`;
  const detail = document.createElement("div");
  detail.className = "source-text cjk";
  detail.hidden = true;
  sources.forEach(s => {
    const chip = document.createElement("button");
    chip.className = "source-chip";
    chip.type = "button";
    chip.textContent = s.title;
    chip.title = s.text;
    chip.addEventListener("click", () => {
      const open = !detail.hidden && detail.dataset.title === s.title;
      box.querySelectorAll(".source-chip").forEach(c => c.classList.remove("on"));
      detail.hidden = open;
      if (!open) { detail.textContent = s.text; detail.dataset.title = s.title; chip.classList.add("on"); }
    });
    box.appendChild(chip);
  });
  msgEl.appendChild(box);
  msgEl.appendChild(detail);
  chatLog.scrollTop = chatLog.scrollHeight;
}

function appendTyping() {
  const wrap = document.createElement("div");
  wrap.className = "msg bot";
  wrap.innerHTML = `<div class="who">Hanzi</div><div class="bubble"><div class="typing-dots"><span></span><span></span><span></span></div></div>`;
  chatLog.appendChild(wrap);
  chatLog.scrollTop = chatLog.scrollHeight;
  return wrap;
}

async function handleUserMessage(text) {
  appendMessage("user", text);
  chatInput.value = "";
  chatInput.disabled = true; chatSend.disabled = true;
  const typingEl = appendTyping();
  let reply, actions = [], source = "offline", sources = [];
  try {
    const data = await postJSON("/api/chat", { message: text, history: chatHistory.slice(-10) });
    reply = data.reply; actions = data.actions || []; source = data.source; sources = data.sources || [];
  } catch (e) {
    reply = "I can't reach the Hanzi server right now — is app.py still running?";
  }
  typingEl.remove();
  const msgEl = appendMessage("bot", reply);
  if (sources.length) appendSources(msgEl, sources);
  chatHistory.push({ role: "user", text }, { role: "bot", text: reply });
  updateAiStatus(source === "deepseek");
  chatInput.disabled = false; chatSend.disabled = false;
  chatInput.focus();
  if (actions.length) runActions(actions);
}

// Fast mode: one DeepSeek call plans the actions. Agent mode (agent.js): an observe-act loop.
// The typeof checks keep the chat working even if agent.js didn't load.
const agentLoaded = () => typeof runAgent === "function";
function sendToHanzi(text) {
  if (agentLoaded() && agentMode) runAgent(text); else handleUserMessage(text);
}
chatSend.addEventListener("click", () => {
  if (agentLoaded() && agentRun) { stopAgent(); return; }
  const text = chatInput.value.trim();
  if (text && !chatInput.disabled) sendToHanzi(text);
});
chatInput.addEventListener("keydown", e => { if (e.key === "Enter") chatSend.click(); });
document.querySelectorAll("[data-say]").forEach(b => b.addEventListener("click", () => {
  if (!chatInput.disabled) sendToHanzi(b.dataset.say);
}));

let aiOnline = null;
function updateAiStatus(online) {
  if (online === aiOnline) return;
  aiOnline = online;
  document.getElementById("ai-dot").classList.toggle("on", online);
  document.getElementById("ai-status").textContent = online
    ? "AI tutor online (DeepSeek)"
    : "Offline mode — add DEEPSEEK_API_KEY to .env for the full AI tutor";
}
fetch("/api/status").then(r => r.json()).then(s => updateAiStatus(s.ai)).catch(() => updateAiStatus(false));

appendMessage("bot", `你好! I'm Hanzi, your Chapter 1 tutor. Ask me to teach any word, explain a dialogue, quiz you, or check your tones — in English, Malay or pinyin.`);

/* =====================================================================
   QUIZ — AI-written questions from /api/quiz, focused on weak words
   ===================================================================== */
const quizWrap = document.getElementById("quiz-wrap");
let quiz = { questions: [], index: 0, score: 0, loading: false };
const QUIZ_TYPE_LABEL = { meaning: "Meaning", pinyin: "Pinyin", character: "Character", tone: "Tone", fill_blank: "Fill in the blank" };

function loadQuiz() { return trackBusy(loadQuizInner()); }
async function loadQuizInner() {
  if (quiz.loading) return;
  quiz = { questions: [], index: 0, score: 0, loading: true, show: newQuizShow() };
  quizWrap.innerHTML = `${quizStageHTML()}<div class="quiz-card"><div class="typing-dots"><span></span><span></span><span></span></div><p class="quiz-score">Writing questions for you…</p></div>`;
  hostSay(`<div class="qb-big"><span class="cjk">你好！</span> Quiz time!</div><div class="qb-sub">Let me pick some words for you…</div>`, "");
  document.getElementById("quiz-source").textContent = "";
  try {
    const res = await fetch(`/api/quiz?n=5&student=${encodeURIComponent(getStudent())}`);
    const data = await res.json();
    quiz.questions = data.questions;
    document.getElementById("quiz-source").textContent =
      data.source === "deepseek" ? "Questions by DeepSeek, focused on your weak words" : "Offline questions";
  } catch (e) {
    quizWrap.innerHTML = `<div class="quiz-card"><p>Couldn't load a quiz — is the server running?</p></div>`;
  }
  quiz.loading = false;
  if (quiz.questions.length) renderQuestion();
}

/* Pinyin first: each question shows pinyin, pinyin + characters, or characters
   depending on how well the student knows that word (server sends q.level from
   knowledge tracing). The Quiz tab's "Show" switch can override it. */
const SCRIPT_LABEL = { pinyin: "Pinyin", both: "Pinyin + 汉字", hanzi: "汉字" };
// Falls back to a detached "auto" select if the page (an older index.html) has no switch.
const quizScriptSelect = document.getElementById("quiz-script") || Object.assign(document.createElement("select"), {
  innerHTML: '<option value="auto"></option><option value="pinyin"></option><option value="both"></option><option value="hanzi"></option>',
});
quizScriptSelect.value = localStorage.getItem("hanzi-quiz-script") || "auto";
quizScriptSelect.addEventListener("change", () => {
  localStorage.setItem("hanzi-quiz-script", quizScriptSelect.value);
  const q = quiz.questions[quiz.index];
  if (q && !q.answered) renderQuestion();
});

function quizLevel(q) {
  return quizScriptSelect.value === "auto" ? (q.level || "hanzi") : quizScriptSelect.value;
}

function stripTones(pinyin) {
  return pinyin.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/ü/g, "u");
}

// Chinese text shown at the chosen level: pinyin, characters with pinyin under them, or characters.
function scriptText(ch, py, level, cls) {
  const wrap = document.createElement("span");
  wrap.className = "script " + (cls || "");
  if (!py || level === "hanzi") { wrap.classList.add("cjk"); wrap.textContent = ch; return wrap; }
  if (level === "pinyin") { wrap.classList.add("py-only"); wrap.textContent = py; return wrap; }
  wrap.classList.add("stacked");
  const top = document.createElement("span"); top.className = "cjk"; top.textContent = ch;
  const bottom = document.createElement("span"); bottom.className = "py-sub"; bottom.textContent = py;
  wrap.append(top, bottom);
  return wrap;
}

function quizPrompt(q, level) {
  if (q.type === "pinyin" && level === "pinyin") return `Which is the correct pinyin for “${q.meaning}”?`;
  if (q.type === "pinyin") return `Which is the correct pinyin for ${q.word} (“${q.meaning}”)?`;  // pinyin would give it away
  if (q.type === "character" && level === "pinyin") return q.prompt.replace(/\bcharacters?\b/i, "word");
  if (q.type === "tone" && level !== "hanzi") return `Which tone is this word?`;
  if (level === "hanzi" || !q.word_pinyin) return q.prompt;
  const shown = level === "pinyin" ? q.word_pinyin : `${q.word} (${q.word_pinyin})`;
  return q.prompt.split(q.word).join(shown);
}

function quizDisplay(q, level) {
  if (q.type === "pinyin") return level === "pinyin" ? null : scriptText(q.display || q.word, null, "hanzi", "big");  // the pinyin is the answer
  if (q.type === "tone" && level !== "hanzi") {
    const plain = stripTones(q.word_pinyin);  // tone marks would give the answer away
    return scriptText(q.display || q.word, plain, level, "big");
  }
  if (!q.display) return null;
  return scriptText(q.display, q.display_pinyin, level, "big");
}

/* ---------- quiz show: a cartoon host from the Talk game, points, streaks, confetti ---------- */
const QUIZ_HOSTS = ["huixin", "luqman"], QUIZ_BACKGROUNDS = ["park", "campus", "cafe"];
const PRAISE = [["太好了！", "Great!"], ["对了！", "That's right!"], ["很好！", "Very good!"], ["真棒！", "Awesome!"]];
const pick = arr => arr[Math.floor(Math.random() * arr.length)];

function newQuizShow() {
  return { host: pick(QUIZ_HOSTS), bg: pick(QUIZ_BACKGROUNDS), points: 0, streak: 0, best: 0, results: [] };
}

function quizStageHTML() {
  if (typeof sceneSVG !== "function") return "";
  const svg = sceneSVG(quiz.show.bg, [{ id: quiz.show.host, x: 120, scale: .82 }])
    .replace(/viewBox="[^"]*"/, 'viewBox="0 150 800 270"').replace('preserveAspectRatio="xMidYMid slice"', 'preserveAspectRatio="xMinYMax slice"');
  const dots = quiz.questions.map((_, i) => {
    const r = quiz.show.results[i];
    return `<i class="${r === true ? "ok" : r === false ? "miss" : i === quiz.index ? "now" : ""}"></i>`;
  }).join("");
  return `
    <div class="quiz-hud">
      <span class="hud-points" title="Points">⭐ <b id="quiz-points">${quiz.show.points}</b></span>
      <span class="hud-streak ${quiz.show.streak >= 2 ? "hot" : ""}" id="quiz-streak" title="Right answers in a row">🔥 ${quiz.show.streak}</span>
      <span class="hud-dots" aria-label="Answers so far">${dots}</span>
    </div>
    <div class="quiz-stage">
      ${svg}
      <div class="quiz-bubble" id="quiz-bubble"></div>
    </div>`;
}

function hostEl() { return quizWrap.querySelector(".quiz-stage .person"); }

function hostSay(html, mood) {
  const bubble = document.getElementById("quiz-bubble");
  if (bubble) {
    bubble.innerHTML = html;
    bubble.className = "quiz-bubble " + (mood || "");
    bubble.style.animation = "none"; void bubble.offsetWidth; bubble.style.animation = "";
  }
  const host = hostEl();
  if (!host) return;
  host.classList.remove("cheer", "sad", "waving", "talking");
  void host.getBoundingClientRect();
  if (mood === "happy") host.classList.add("cheer", "waving");
  else if (mood === "sad") host.classList.add("sad");
  else { host.classList.add("talking"); setTimeout(() => host.classList.remove("talking"), 1100); }
}

function confetti(fromEl, count = 36) {
  const r = (fromEl || quizWrap).getBoundingClientRect();
  const colors = ["#f3d948", "#e35d56", "#7c5cff", "#1f8f6f", "#257de0", "#f47230", "#ff8fb1"];
  for (let i = 0; i < count; i++) {
    const c = document.createElement("i");
    c.className = "confetti";
    const angle = Math.random() * Math.PI * 2, dist = 80 + Math.random() * 170;
    c.style.left = `${r.left + r.width / 2}px`;
    c.style.top = `${r.top + r.height / 2}px`;
    c.style.background = pick(colors);
    c.style.setProperty("--dx", `${Math.cos(angle) * dist}px`);
    c.style.setProperty("--dy", `${Math.sin(angle) * dist * .7 - 60}px`);
    c.style.setProperty("--rot", `${Math.random() * 720 - 360}deg`);
    c.style.animationDelay = `${Math.random() * 80}ms`;
    if (i % 3 === 0) c.style.borderRadius = "50%";
    document.body.appendChild(c);
    setTimeout(() => c.remove(), 1500);
  }
}

function floatPoints(text, anchor) {
  if (!anchor) return;
  const r = anchor.getBoundingClientRect();
  const f = document.createElement("span");
  f.className = "points-float";
  f.textContent = text;
  f.style.left = `${r.left + r.width / 2}px`;
  f.style.top = `${r.top}px`;
  document.body.appendChild(f);
  setTimeout(() => f.remove(), 1200);
}

function renderQuestion() {
  const q = quiz.questions[quiz.index];
  const level = quizLevel(q);
  if (!quiz.show) quiz.show = newQuizShow();
  quizWrap.innerHTML = `
    ${quizStageHTML()}
    <div class="quiz-card">
      <div class="quiz-type"><span class="qt-num">Question ${quiz.index + 1} of ${quiz.questions.length}</span><span class="qt-kind"></span><span class="qt-level"></span></div>
      <div class="quiz-char" hidden></div>
      <div class="quiz-options"></div>
      <div class="quiz-hint-row">
        <button class="btn ghost small quiz-hint-btn" data-act="hint">💡 Hint <small>(half points)</small></button>
      </div>
      <div class="quiz-hint" hidden>
        <span class="hint-text"></span>
        <button class="btn ghost small" data-act="hint-listen">▶ Listen</button>
      </div>
      <div class="quiz-expl cjk"></div>
      <div class="quiz-actions" hidden>
        <button class="btn ghost small" data-act="listen">▶ Listen</button>
        <button class="btn small" data-act="next"></button>
      </div>
    </div>`;
  quizWrap.querySelector(".qt-kind").textContent = QUIZ_TYPE_LABEL[q.type] || "Question";
  const levelTag = quizWrap.querySelector(".qt-level");
  levelTag.textContent = SCRIPT_LABEL[level];
  levelTag.title = quizScriptSelect.value === "auto"
    ? `Chosen from how well you know this word (${Math.round((q.p_known || 0) * 100)}% known)`
    : "Set by the Show switch above";
  const shown = quizDisplay(q, level);
  if (shown) {
    const disp = quizWrap.querySelector(".quiz-char");
    disp.hidden = false;
    disp.appendChild(shown);
    if (q.type === "tone" && level !== "hanzi") {
      const m = document.createElement("div"); m.className = "quiz-meaning"; m.textContent = q.meaning;
      disp.appendChild(m);
    }
  }
  const prompt = document.createElement("div");
  prompt.className = "qb-prompt";
  prompt.textContent = quizPrompt(q, level);
  hostSay("", "");
  document.getElementById("quiz-bubble")?.appendChild(prompt);
  if (!document.getElementById("quiz-bubble")) quizWrap.querySelector(".quiz-card").prepend(prompt);
  // Hearing the word helps on "what does X mean?"; on other types it could give the answer away.
  if (q.type === "meaning") setTimeout(() => speak(q.word, false, { voice: quiz.show.host === "luqman" ? "male" : undefined }), 350);

  const optWrap = quizWrap.querySelector(".quiz-options");
  q.options.forEach((opt, i) => {
    const b = document.createElement("button");
    b.className = "quiz-opt";
    b.dataset.value = opt;
    b.style.setProperty("--i", i);
    const letter = document.createElement("span");
    letter.className = "opt-letter";
    letter.textContent = "ABCD"[i];
    const body = document.createElement("span");
    body.className = "opt-body";
    const py = (q.options_pinyin || [])[i];
    if (py) body.appendChild(scriptText(opt, py, level)); else body.textContent = opt;
    b.append(letter, body);
    b.addEventListener("click", () => answerQuiz(b, opt));
    optWrap.appendChild(b);
  });

  const hintBox = quizWrap.querySelector(".quiz-hint");
  hintBox.querySelector(".hint-text").textContent = q.hint || "Think about where this word appears in the dialogues.";
  hintBox.querySelector('[data-act="hint-listen"]').hidden = !(q.type === "tone" || q.type === "pinyin");
  hintBox.querySelector('[data-act="hint-listen"]').addEventListener("click", () => speak(q.word));
  if (q.hinted) { hintBox.hidden = false; quizWrap.querySelector(".quiz-hint-row").hidden = true; }
  quizWrap.querySelector('[data-act="hint"]').addEventListener("click", () => {
    q.hinted = true;
    hintBox.hidden = false;
    quizWrap.querySelector(".quiz-hint-row").hidden = true;
    if (q.type === "tone") speak(q.word);
  });

  const next = quizWrap.querySelector('[data-act="next"]');
  next.textContent = quiz.index === quiz.questions.length - 1 ? "See results 🏁" : "Next →";
  next.addEventListener("click", () => {
    quiz.index++;
    if (quiz.index < quiz.questions.length) renderQuestion(); else renderQuizDone();
  });
  quizWrap.querySelector('[data-act="listen"]').addEventListener("click", () => speak(q.word));
}

function answerQuiz(btn, opt) {
  const q = quiz.questions[quiz.index];
  if (q.answered) return;
  q.answered = true;
  const correct = opt === q.answer;
  const show = quiz.show;
  show.results[quiz.index] = correct;
  let gained = 0;
  if (correct) {
    quiz.score++;
    show.streak++;
    show.best = Math.max(show.best, show.streak);
    gained = (q.hinted ? 50 : 100) + Math.min(80, 20 * (show.streak - 1));
    show.points += gained;
  } else {
    show.streak = 0;
  }
  quizWrap.querySelectorAll(".quiz-opt").forEach(b => {
    b.disabled = true;
    if (b.dataset.value === q.answer) b.classList.add("correct");
    else if (b === btn) b.classList.add("wrong");
    else b.classList.add("faded");
  });
  quizWrap.querySelector(".quiz-hint-row").hidden = true;
  const expl = quizWrap.querySelector(".quiz-expl");
  expl.textContent = (correct ? (q.hinted ? "Correct, with a hint! " : "Correct! ") : "Not quite. ") + (q.explanation || "");
  expl.classList.add("shown");
  quizWrap.querySelector(".quiz-actions").hidden = false;

  const answerText = (btn.parentElement.querySelector(".quiz-opt.correct .opt-body") || {}).textContent || q.answer;
  if (correct) {
    const [zh, en] = pick(PRAISE);
    hostSay(`<div class="qb-big"><span class="cjk">${zh}</span> ${en}</div><div class="qb-sub">+${gained} ⭐${show.streak >= 2 ? ` · 🔥 ${show.streak} in a row!` : ""}</div>`, "happy");
    confetti(btn, show.streak >= 3 ? 56 : 36);
    floatPoints(`+${gained}`, document.getElementById("quiz-points"));
  } else {
    const safe = answerText.replace(/[&<>]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
    hostSay(`<div class="qb-big"><span class="cjk">没关系！</span> No worries</div><div class="qb-sub">The answer is <b>${safe}</b></div>`, "sad");
    btn.classList.add("shake");
  }
  document.getElementById("quiz-points").textContent = show.points;
  const streakEl = document.getElementById("quiz-streak");
  streakEl.textContent = `🔥 ${show.streak}`;
  streakEl.classList.toggle("hot", show.streak >= 2);
  const dot = quizWrap.querySelectorAll(".hud-dots i")[quiz.index];
  if (dot) dot.className = correct ? "ok" : "miss";
  logEvent("quiz", q.word, correct, { type: q.type, chosen: opt, hint: !!q.hinted, level: quizLevel(q) });
}

function renderQuizDone() {
  const n = quiz.questions.length, show = quiz.show || newQuizShow();
  const missed = n - quiz.score;
  const hints = quiz.questions.filter(q => q.hinted).length;
  const stars = quiz.score === n ? 3 : quiz.score >= Math.ceil(n * 0.6) ? 2 : 1;
  quiz.index = n;
  quizWrap.innerHTML = `
    ${quizStageHTML()}
    <div class="quiz-card quiz-done">
      <div class="quiz-type">Quiz complete</div>
      <div class="done-stars">${[0, 1, 2].map(i => `<span class="${i < stars ? "on" : ""}" style="--d:${i * 180}ms">★</span>`).join("")}</div>
      <div class="big">${quiz.score} / ${n}</div>
      <div class="done-stats">
        <span>⭐ <b>${show.points}</b> points</span>
        <span>🔥 best streak <b>${show.best}</b></span>
        ${hints ? `<span>💡 <b>${hints}</b> hint${hints > 1 ? "s" : ""}</span>` : ""}
      </div>
      <p class="quiz-score">${missed ? "The words you missed will come up again in your next quiz." : "Perfect score — well done!"}</p>
      <div class="quiz-actions">
        <button class="btn small" id="quiz-again">New quiz ▶</button>
        <button class="btn ghost small" id="quiz-progress-btn">See progress</button>
      </div>
    </div>`;
  if (stars >= 2) {
    hostSay(`<div class="qb-big"><span class="cjk">${stars === 3 ? "太棒了！" : "很好！"}</span> ${stars === 3 ? "Perfect!" : "Well done!"}</div><div class="qb-sub">${quiz.score} of ${n} right · ${show.points} ⭐</div>`, "happy");
    setTimeout(() => confetti(quizWrap.querySelector(".done-stars"), stars === 3 ? 90 : 50), 450);
  } else {
    hostSay(`<div class="qb-big"><span class="cjk">加油！</span> Keep going!</div><div class="qb-sub">Practice makes perfect — try another quiz.</div>`, "");
  }
  document.getElementById("quiz-again").addEventListener("click", loadQuiz);
  document.getElementById("quiz-progress-btn").addEventListener("click", () => switchTab("progress"));
}

document.getElementById("quiz-new").addEventListener("click", loadQuiz);
tabShownHooks.quiz = () => { if (!quiz.questions.length && !quiz.loading) loadQuiz(); };

/* =====================================================================
   GAME — drag each character onto its meaning
   ===================================================================== */
let gameScore = 0, gameStreak = 0;
const gameMistakes = [];

function startGameRound() {
  gameScore = 0; gameStreak = 0; gameMistakes.length = 0;
  document.getElementById("game-score").textContent = "0";
  document.getElementById("game-streak").textContent = "0";
  renderMistakes();

  const picks = [...VOCAB].sort(() => Math.random() - 0.5).slice(0, 5);
  const charsCol = document.getElementById("game-chars");
  const meaningsCol = document.getElementById("game-meanings");
  charsCol.innerHTML = "<h3>Characters</h3>";
  meaningsCol.innerHTML = "<h3>Meanings</h3>";

  picks.forEach(v => {
    const tile = document.createElement("div");
    tile.className = "tile char-tile cjk";
    tile.textContent = v.ch;
    tile.draggable = true;
    tile.dataset.ch = v.ch;
    tile.addEventListener("dragstart", e => { tile.classList.add("dragging"); e.dataTransfer.setData("text/plain", v.ch); });
    tile.addEventListener("dragend", () => tile.classList.remove("dragging"));
    charsCol.appendChild(tile);
  });

  [...picks].sort(() => Math.random() - 0.5).forEach(v => {
    const zone = document.createElement("div");
    zone.className = "tile drop-zone";
    zone.textContent = v.meaning;
    zone.dataset.correctCh = v.ch;
    zone.addEventListener("dragover", e => { e.preventDefault(); zone.classList.add("over"); });
    zone.addEventListener("dragleave", () => zone.classList.remove("over"));
    zone.addEventListener("drop", e => {
      e.preventDefault();
      zone.classList.remove("over");
      if (zone.classList.contains("matched")) return;
      const droppedCh = e.dataTransfer.getData("text/plain");
      const draggedTile = charsCol.querySelector(`.tile[data-ch="${CSS.escape(droppedCh)}"]`);
      if (!draggedTile || draggedTile.classList.contains("matched")) return;
      const isCorrect = droppedCh === zone.dataset.correctCh;
      if (isCorrect) {
        gameScore++; gameStreak++;
        zone.classList.add("matched", "flash-correct");
        draggedTile.classList.add("matched");
        draggedTile.draggable = false;
        zone.textContent = `${droppedCh} (${VOCAB_MAP[droppedCh].pinyin}) = ${VOCAB_MAP[droppedCh].meaning}`;
        speak(droppedCh);
      } else {
        gameStreak = 0;
        zone.classList.add("flash-wrong");
        setTimeout(() => zone.classList.remove("flash-wrong"), 500);
        gameMistakes.push({ ch: droppedCh, guessed: VOCAB_MAP[zone.dataset.correctCh].meaning, correct: VOCAB_MAP[droppedCh].meaning });
        renderMistakes();
      }
      logEvent("game", droppedCh, isCorrect, null);
      document.getElementById("game-score").textContent = gameScore;
      document.getElementById("game-streak").textContent = gameStreak;
    });
    meaningsCol.appendChild(zone);
  });
}

function renderMistakes() {
  const el = document.getElementById("game-mistakes");
  el.innerHTML = "<b>Mistakes:</b> ";
  if (!gameMistakes.length) { el.append("none yet"); return; }
  gameMistakes.slice(-4).forEach((m, i) => {
    if (i) el.append(" · ");
    const span = document.createElement("span");
    span.className = "cjk";
    span.textContent = m.ch;
    el.append(span, ` → tried “${m.guessed}”, correct is “${m.correct}”`);
  });
}

document.getElementById("game-reset").addEventListener("click", startGameRound);
startGameRound();

window.addEventListener("resize", () => setCursorPos(cursorX, cursorY));
