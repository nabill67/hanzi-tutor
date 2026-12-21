/* =====================================================================
   TALK GAME — role-play the Chapter 1 dialogues with cartoon characters.
   The cartoon says its line (audio); the student builds the reply by
   dragging word tiles into order, then says it: speech recognition checks
   the words and the tone checker (tone.js) checks each syllable's tone.
   ===================================================================== */
const talkRoot = document.getElementById("game-talk");
const VOICE = { luqman: "male", siva: "male", huixin: "female" };
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const talk = {
  scenes: null, people: {}, scene: null, idx: 0, run: 0, turn: null, results: [],
  role: localStorage.getItem("hanzi-talk-role") || "luqman",
  showEn: localStorage.getItem("hanzi-talk-en") !== "0",
  showPy: localStorage.getItem("hanzi-talk-py") !== "0",
};
const talkSleep = ms => new Promise(r => setTimeout(r, ms));
const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const doneScenes = () => JSON.parse(localStorage.getItem("hanzi-talk-done") || "{}");

/* ---------- game mode switch (Talk / Match words) ---------- */
const gameModeBtns = document.querySelectorAll(".gmode-btn");
function setGameMode(mode) {
  localStorage.setItem("hanzi-game-mode", mode);
  gameModeBtns.forEach(b => b.classList.toggle("active", b.dataset.gmode === mode));
  document.getElementById("game-match").hidden = mode !== "match";
  talkRoot.hidden = mode !== "talk";
  if (mode === "talk" && !talk.scene) showTalkPicker();
}
gameModeBtns.forEach(b => b.addEventListener("click", () => setGameMode(b.dataset.gmode)));
function currentGameMode() { return localStorage.getItem("hanzi-game-mode") || "talk"; }
// "Let's play a game" from the chat opens whichever game mode is selected.
function startGame() {
  if (currentGameMode() === "match") startGameRound(); else if (!talk.scene) showTalkPicker();
}

async function loadScenes() {
  if (talk.scenes) return talk.scenes;
  const res = await fetch("/api/dialogues");
  if (!res.ok) throw new Error("dialogues unavailable");
  talk.scenes = (await res.json()).scenes;
  talk.scenes.forEach(s => [...s.people, ...(s.extras || [])].forEach(p => { talk.people[p.id] = p; }));
  return talk.scenes;
}

/* ---------- scene picker ---------- */
async function showTalkPicker() {
  talk.run++;
  talk.scene = null;
  talkRoot.innerHTML = `<div class="talk-loading">Loading the dialogues…</div>`;
  let scenes;
  try { scenes = await loadScenes(); } catch (e) {
    talkRoot.innerHTML = `<div class="notice">Couldn't load the dialogues — restart app.py and refresh the page.</div>`;
    return;
  }
  const done = doneScenes();
  const mains = ["luqman", "huixin"].map(id => talk.people[id]);
  talkRoot.innerHTML = `
    <div class="talk-picker">
      <div class="talk-intro">
        <h3>Talk with the Chapter 1 characters</h3>
        <p>Listen to the cartoon, then answer: drag the word tiles into order and say your line out loud.</p>
      </div>
      <div class="talk-roles" role="radiogroup" aria-label="Play as">
        <span class="talk-roles-label">Play as</span>
        ${mains.map(p => `
          <button class="talk-role ${p.id === talk.role ? "active" : ""}" data-role="${p.id}" role="radio" aria-checked="${p.id === talk.role}">
            ${avatarSVG(p.id)}<span><b class="cjk">${p.name}</b><small>${p.en}</small></span>
          </button>`).join("")}
      </div>
      <div class="talk-scenes">
        ${scenes.map(s => {
          const mine = s.lines.filter(l => l.speaker === talk.role).length;
          const stars = done[`${s.id}-${talk.role}`];
          return `
          <div class="talk-card">
            <div class="talk-thumb">${sceneSVG(s.background, [{ id: "luqman", x: 300, scale: .9 }, { id: "huixin", x: 500, scale: .9 }])}</div>
            <div class="talk-card-body">
              <div class="talk-card-top"><span class="talk-card-num">Dialogue ${s.id}</span>${stars ? `<span class="talk-stars" title="Best result">${"★".repeat(stars)}${"☆".repeat(3 - stars)}</span>` : ""}</div>
              <div class="talk-card-title cjk">${s.title}</div>
              <div class="talk-card-en">${s.title_en}</div>
              <div class="talk-card-place">${s.place} · you say ${mine} line${mine === 1 ? "" : "s"}${s.book_audio ? " · 🎧 book audio" : ""}</div>
              <button class="btn small talk-start" data-scene="${s.id}">Start ▶</button>
            </div>
          </div>`;
        }).join("")}
      </div>
    </div>`;
  talkRoot.querySelectorAll(".talk-role").forEach(b => b.addEventListener("click", () => {
    talk.role = b.dataset.role;
    localStorage.setItem("hanzi-talk-role", talk.role);
    showTalkPicker();
  }));
  talkRoot.querySelectorAll(".talk-start").forEach(b => b.addEventListener("click", () => startScene(+b.dataset.scene)));
}

/* ---------- playing a scene ---------- */
function otherRole() { return talk.role === "luqman" ? "huixin" : "luqman"; }

function startScene(id) {
  const scene = talk.scenes.find(s => s.id === id);
  if (!scene) return;
  const run = ++talk.run;
  talk.scene = scene;
  bookAudio(scene);   // start loading the recording now
  talk.idx = 0;
  talk.results = [];
  const youX = 580, partnerX = 220;
  const people = [
    { id: otherRole(), x: partnerX, label: `${talk.people[otherRole()].name} ${talk.people[otherRole()].en}` },
    { id: talk.role, x: youX, you: true, label: `${talk.people[talk.role].name} ${talk.people[talk.role].en}` },
  ];
  (scene.extras || []).forEach(p => {   // Siva stands next to Luqman
    const luqX = talk.role === "luqman" ? youX : partnerX;
    people.push({ id: p.id, x: luqX + (luqX > 400 ? 128 : -128), scale: .88, label: `${p.name} ${p.en}` });
  });
  // extras behind the main characters
  people.sort((a, b) => (a.scale || 1) - (b.scale || 1));
  talkRoot.innerHTML = `
    <div class="talk-play ${talk.showEn ? "" : "hide-en"} ${talk.showPy ? "" : "hide-py"}">
      <div class="talk-bar">
        <button class="btn ghost small" id="talk-back">← Dialogues</button>
        <div class="talk-bar-title"><b class="cjk">Dialogue ${scene.id} · ${scene.title}</b><span>${scene.title_en}</span></div>
        <label class="talk-check"><input type="checkbox" id="talk-py" ${talk.showPy ? "checked" : ""}> Pinyin</label>
        <label class="talk-check"><input type="checkbox" id="talk-en" ${talk.showEn ? "checked" : ""}> English</label>
        <span class="talk-step" id="talk-step"></span>
      </div>
      <div class="talk-stage" id="talk-stage">
        ${sceneSVG(scene.background, people)}
        <div class="talk-place">${scene.place}${scene.book_audio ? ` · <span title="The textbook's own recording">🎧 book audio</span>` : ""}</div>
        <div class="talk-bubble" id="talk-bubble" hidden></div>
      </div>
      <div class="talk-panel" id="talk-panel"></div>
      <ol class="talk-log" id="talk-log" aria-label="Conversation so far"></ol>
    </div>`;
  document.getElementById("talk-back").addEventListener("click", () => { stopTalkAudio(); showTalkPicker(); });
  document.getElementById("talk-en").addEventListener("change", e => {
    talk.showEn = e.target.checked; localStorage.setItem("hanzi-talk-en", talk.showEn ? "1" : "0");
    talkRoot.querySelector(".talk-play").classList.toggle("hide-en", !talk.showEn);
  });
  document.getElementById("talk-py").addEventListener("change", e => {
    talk.showPy = e.target.checked; localStorage.setItem("hanzi-talk-py", talk.showPy ? "1" : "0");
    talkRoot.querySelector(".talk-play").classList.toggle("hide-py", !talk.showPy);
  });
  nextLine(run);
}

function stopTalkAudio() {
  talk.run++;
  if (currentAudio) currentAudio.pause();
  if ("speechSynthesis" in window) speechSynthesis.cancel();
  if (talk.turn && talk.turn.stopRecording) talk.turn.stopRecording();
}

function personEl(id) { return talkRoot.querySelector(`.person[data-person="${id}"]`); }

function lineHTML(line) {
  return `<span class="talk-ruby">${line.tiles.map(t => `<span class="rb"><span class="rb-py">${esc(t.pinyin)}</span><span class="rb-zh cjk">${esc(t.zh)}</span></span>`).join("")}</span>`;
}

function showBubble(line) {
  const bubble = document.getElementById("talk-bubble");
  if (!bubble) return;
  const el = personEl(line.speaker);
  const x = el ? +el.getAttribute("transform").match(/translate\(([\d.]+)/)[1] : 400;
  bubble.hidden = false;
  bubble.className = "talk-bubble " + (line.speaker === talk.role ? "mine" : "theirs");
  bubble.style.left = `${Math.min(76, Math.max(24, (x / STAGE_W) * 100))}%`;
  bubble.innerHTML = `
    <div class="tb-zh">${lineHTML(line)}</div>
    <div class="tb-en">${esc(line.en)}</div>
    <button class="tb-replay" title="Play again" aria-label="Play again">🔊</button>`;
  bubble.querySelector(".tb-replay").addEventListener("click", () => sayLine(line));
}

/* ---------- the textbook's own recordings (data/book_audio) ---------- */
const bookCache = new Map();
// Loads a scene's book recording once: a blob URL for playback and the samples for the tone checker.
function bookAudio(scene) {
  if (!scene || !scene.book_audio) return Promise.resolve(null);
  if (!bookCache.has(scene.id)) {
    bookCache.set(scene.id, (async () => {
      const bytes = await (await fetch(scene.book_audio)).arrayBuffer();
      const url = URL.createObjectURL(new Blob([bytes], { type: "audio/mpeg" }));
      const { samples, sampleRate } = await decodeToMono(bytes.slice(0));
      return { url, samples, sampleRate };
    })().catch(e => { console.warn("book audio unavailable", e); bookCache.delete(scene.id); return null; }));
  }
  return bookCache.get(scene.id);
}

// Plays one line of the book recording (start/end from timings.json); slow = 70% speed, same pitch.
function playClip(url, [start, end], slow) {
  return trackBusy(new Promise(resolve => {
    if (currentAudio) { currentAudio.pause(); if (currentAudioDone) currentAudioDone(); }
    const audio = new Audio(url), rate = slow ? 0.7 : 1;
    let timer = null;
    const finish = () => { clearTimeout(timer); audio.pause(); if (currentAudioDone === finish) currentAudioDone = null; resolve(); };
    currentAudio = audio;
    currentAudioDone = finish;
    audio.preservesPitch = true;
    audio.addEventListener("loadedmetadata", () => {
      audio.currentTime = start;
      audio.playbackRate = rate;
      audio.play().then(() => { timer = setTimeout(finish, ((end - start) / rate) * 1000); }).catch(finish);
    }, { once: true });
    audio.addEventListener("error", finish, { once: true });
  }));
}

async function sayLine(line, slow = false) {
  const el = personEl(line.speaker);
  const wave = /你好|再见|早上好/.test(line.zh);
  const book = line.clip ? await bookAudio(talk.scene) : null;
  el?.classList.add("talking");
  if (wave) el?.classList.add("waving");
  try {
    if (book) await playClip(book.url, line.clip, slow);
    else await speak(line.zh, slow, { voice: VOICE[line.speaker] });
  } finally { el?.classList.remove("talking", "waving"); }
}


function addToLog(line) {
  const log = document.getElementById("talk-log");
  if (!log) return;
  const li = document.createElement("li");
  li.className = line.speaker === talk.role ? "mine" : "theirs";
  li.innerHTML = `<span class="tl-who cjk">${talk.people[line.speaker].name}</span>
    <span class="tl-line"><span class="cjk">${esc(line.zh)}</span> <span class="tl-py">${esc(line.pinyin)}</span> <span class="tl-en">— ${esc(line.en)}</span></span>
    <button class="tl-play" aria-label="Play">🔊</button>`;
  li.querySelector(".tl-play").addEventListener("click", () => sayLine(line));
  log.appendChild(li);
}

async function nextLine(run) {
  const scene = talk.scene;
  if (run !== talk.run || !scene) return;
  if (talk.idx >= scene.lines.length) { finishScene(run); return; }
  const line = scene.lines[talk.idx];
  const mine = scene.lines.filter(l => l.speaker === talk.role);
  document.getElementById("talk-step").textContent = `Line ${talk.idx + 1} of ${scene.lines.length}`;
  if (line.speaker !== talk.role) {
    const panel = document.getElementById("talk-panel");
    panel.innerHTML = `<div class="talk-listen"><span class="talk-dots"><i></i><i></i><i></i></span> ${esc(talk.people[line.speaker].en)} is talking — listen…</div>`;
    showBubble(line);
    await talkSleep(350);
    await sayLine(line);
    if (run !== talk.run) return;
    addToLog(line);
    talk.idx++;
    await talkSleep(700);
    nextLine(run);
  } else {
    yourTurn(line, run, mine.indexOf(line) + 1, mine.length);
  }
}

/* ---------- your turn: build the reply with tiles ---------- */
function distractors(line) {
  const used = new Set(line.tiles.map(t => t.zh));
  const pool = [];
  talk.scenes.forEach(s => s.lines.forEach(l => l.tiles.forEach(t => {
    if (!used.has(t.zh) && !t.name && !pool.some(p => p.zh === t.zh)) pool.push(t);
  })));
  const want = line.tiles.length <= 2 ? 3 : line.tiles.length <= 4 ? 2 : 1;
  // prefer words of a similar length, so the odd one out isn't obvious
  return pool.sort(() => Math.random() - .5)
    .sort((a, b) => Math.abs(a.zh.length - 2) - Math.abs(b.zh.length - 2))
    .slice(0, want * 3).sort(() => Math.random() - .5).slice(0, want);
}

function tileEl(t, i) {
  const b = document.createElement("button");
  b.className = "talk-tile";
  b.dataset.zh = t.zh;
  b.dataset.i = i;
  b.innerHTML = `<span class="tt-py">${esc(t.pinyin)}</span><span class="tt-zh cjk">${esc(t.zh)}</span>`;
  b.title = t.meaning ? `${t.zh} ${t.pinyin} — ${t.meaning}` : `${t.zh} ${t.pinyin}`;
  return b;
}

function yourTurn(line, run, n, total) {
  const turn = talk.turn = { line, run, tries: 0, hints: 0, done: false };
  document.getElementById("talk-bubble").hidden = true;
  personEl(talk.role)?.classList.add("thinking");
  const panel = document.getElementById("talk-panel");
  const prev = talk.scene.lines[talk.idx - 1];
  panel.innerHTML = `
    <div class="talk-turn">
      <div class="talk-cue">
        <span class="talk-cue-who">Your turn ${total > 1 ? `(${n}/${total})` : ""} · <span class="cjk">${talk.people[talk.role].name}</span></span>
        <span class="talk-cue-say">Say: <b>“${esc(line.en)}”</b></span>
        ${prev ? `<button class="btn ghost small" id="talk-again">🔊 Hear ${esc(talk.people[prev.speaker].en)} again</button>` : ""}
      </div>
      <div class="talk-answer" data-zone="answer" aria-label="Your answer"><span class="talk-placeholder">Drag the words here, in order</span></div>
      <div class="talk-pool" data-zone="pool" aria-label="Word tiles"></div>
      <div class="talk-actions">
        <button class="btn ghost small" id="talk-hint">💡 Hint</button>
        <button class="btn ghost small" id="talk-clear">↺ Clear</button>
        <button class="btn small" id="talk-check" disabled>Check ✓</button>
      </div>
      <div class="talk-feedback" id="talk-feedback" aria-live="polite"></div>
    </div>`;
  const pool = panel.querySelector(".talk-pool");
  [...line.tiles, ...distractors(line)].map((t, i) => tileEl(t, i))
    .sort(() => Math.random() - .5).forEach(el => { pool.appendChild(el); enableTileDrag(el); });
  if (prev) document.getElementById("talk-again").addEventListener("click", () => sayLine(prev));
  document.getElementById("talk-hint").addEventListener("click", () => giveHint(turn));
  document.getElementById("talk-clear").addEventListener("click", () => {
    panel.querySelectorAll(".talk-answer .talk-tile").forEach(t => pool.appendChild(t));
    answerChanged();
  });
  document.getElementById("talk-check").addEventListener("click", () => checkAnswer(turn));
}

function answerChanged() {
  const answer = talkRoot.querySelector(".talk-answer");
  if (!answer) return;
  const placed = answer.querySelectorAll(".talk-tile").length;
  answer.querySelector(".talk-placeholder").hidden = placed > 0;
  document.getElementById("talk-check").disabled = placed === 0;
  talkRoot.querySelectorAll(".talk-tile.right, .talk-tile.wrong").forEach(t => t.classList.remove("right", "wrong"));
  document.getElementById("talk-feedback").textContent = "";
}

// Drag with mouse, pen or finger (pointer events); a plain click/tap moves the tile across.
function enableTileDrag(tile) {
  const toggle = () => {
    if (!talk.turn || talk.turn.done) return;
    const answer = talkRoot.querySelector(".talk-answer"), pool = talkRoot.querySelector(".talk-pool");
    (tile.parentElement === answer ? pool : answer).appendChild(tile);
    answerChanged();
  };
  tile.addEventListener("click", e => { if (e.detail === 0) toggle(); });   // keyboard
  tile.addEventListener("pointerdown", e => {
    if (e.button !== 0 || !talk.turn || talk.turn.done) return;
    e.preventDefault();
    const rect = tile.getBoundingClientRect();
    const offX = e.clientX - rect.left, offY = e.clientY - rect.top;
    let ghost = null;
    const marker = document.createElement("span");
    marker.className = "talk-marker";
    const move = ev => {
      if (!ghost) {
        if (Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 6) return;
        ghost = tile.cloneNode(true);
        ghost.classList.add("talk-ghost");
        ghost.style.width = rect.width + "px";
        document.body.appendChild(ghost);
        tile.classList.add("lifted");
      }
      ghost.style.transform = `translate(${ev.clientX - offX}px, ${ev.clientY - offY}px) rotate(-3deg)`;
      const zone = zoneAt(ev.clientX, ev.clientY);
      talkRoot.querySelectorAll("[data-zone]").forEach(z => z.classList.toggle("over", z === zone));
      if (zone) zone.insertBefore(marker, insertionPoint(zone, ev.clientX, ev.clientY, tile));
      else marker.remove();
    };
    const up = ev => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      talkRoot.querySelectorAll("[data-zone]").forEach(z => z.classList.remove("over"));
      if (!ghost) { marker.remove(); toggle(); return; }
      ghost.remove();
      tile.classList.remove("lifted");
      const zone = ev.type === "pointerup" ? zoneAt(ev.clientX, ev.clientY) : null;
      if (zone && marker.parentElement === zone) zone.insertBefore(tile, marker);
      marker.remove();
      answerChanged();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  });
}

function zoneAt(x, y) {
  const el = document.elementFromPoint(x, y);
  const zone = el && el.closest("[data-zone]");
  return zone && talkRoot.contains(zone) ? zone : null;
}

function insertionPoint(zone, x, y, dragged) {
  const tiles = [...zone.querySelectorAll(".talk-tile")].filter(t => t !== dragged);
  return tiles.find(t => {
    const r = t.getBoundingClientRect();
    return y < r.top || (y <= r.bottom && x < r.left + r.width / 2);
  }) || null;
}

function placedWords() {
  return [...talkRoot.querySelectorAll(".talk-answer .talk-tile")].map(t => t.dataset.zh);
}

function giveHint(turn) {
  if (turn.done) return;
  const want = turn.line.tiles.map(t => t.zh);
  const answer = talkRoot.querySelector(".talk-answer"), pool = talkRoot.querySelector(".talk-pool");
  // keep the correct start, send the rest back, then place the next right word
  const placed = [...answer.querySelectorAll(".talk-tile")];
  let k = 0;
  while (k < placed.length && placed[k].dataset.zh === want[k]) k++;
  if (k >= want.length) { checkAnswer(turn); return; }
  placed.slice(k).forEach(t => pool.appendChild(t));
  const next = [...pool.querySelectorAll(".talk-tile")].find(t => t.dataset.zh === want[k]);
  if (next) { answer.appendChild(next); next.classList.add("hinted"); }
  turn.hints++;
  answerChanged();
  const t = turn.line.tiles[k];
  document.getElementById("talk-feedback").textContent =
    `Word ${k + 1} is ${t.zh} (${t.pinyin})${t.meaning ? ` — “${t.meaning}”` : ""}.`;
}

async function checkAnswer(turn) {
  if (turn.done) return;
  const want = turn.line.tiles.map(t => t.zh), got = placedWords();
  const fb = document.getElementById("talk-feedback");
  if (got.join("|") === want.join("|")) {
    turn.done = true;
    personEl(talk.role)?.classList.remove("thinking");
    talkRoot.querySelector(".talk-answer").classList.add("solved");
    fb.innerHTML = `<b class="ok">${turn.tries === 0 && turn.hints === 0 ? "Perfect!" : "Correct!"}</b> Now listen, then say it yourself.`;
    showBubble(turn.line);
    await talkSleep(300);
    await sayLine(turn.line);
    if (turn.run !== talk.run) return;
    speakTurn(turn);
    return;
  }
  turn.tries++;
  const tiles = [...talkRoot.querySelectorAll(".talk-answer .talk-tile")];
  tiles.forEach((t, i) => t.classList.add(t.dataset.zh === want[i] ? "right" : "wrong"));
  const extra = got.filter(w => !want.includes(w));
  fb.textContent = extra.length ? `${extra.join("、")} doesn't belong in this answer.`
    : got.length < want.length ? `Good so far — ${want.length - got.length} more word${want.length - got.length > 1 ? "s" : ""} to add.`
    : "The words are right, but the order isn't — green tiles are in the right place.";
  talkRoot.querySelector(".talk-answer").classList.add("shake");
  setTimeout(() => talkRoot.querySelector(".talk-answer")?.classList.remove("shake"), 450);
  if (turn.tries >= 3) fb.textContent += " Try 💡 Hint.";
}

/* ---------- your turn: say it ---------- */
function speakTurn(turn) {
  const line = turn.line;
  const panel = document.getElementById("talk-panel");
  panel.innerHTML = `
    <div class="talk-say">
      <div class="talk-say-line">${lineHTML(line)}</div>
      <div class="talk-say-en">“${esc(line.en)}”</div>
      <div class="talk-actions">
        <button class="btn ghost small" id="talk-listen">🔊 Listen</button>
        <button class="btn ghost small" id="talk-slow">🐢 Slow</button>
        <button class="btn small rec" id="talk-record">🎤 Say it</button>
        <button class="btn ghost small" id="talk-next">Skip →</button>
      </div>
      <div class="talk-status" id="talk-status">${SR ? "Press 🎤 and say the whole line. Recording stops by itself when you finish."
        : "Press 🎤 and say the whole line. (This browser can't recognise speech, so only your tones are checked — use Chrome or Edge to check the words too.)"}</div>
      <div class="talk-result" id="talk-result"></div>
    </div>`;
  document.getElementById("talk-listen").addEventListener("click", () => sayLine(line));
  document.getElementById("talk-slow").addEventListener("click", () => sayLine(line, true));
  document.getElementById("talk-next").addEventListener("click", () => finishTurn(turn));
  document.getElementById("talk-record").addEventListener("click", () => recordTurn(turn));
}

async function recordTurn(turn) {
  const btn = document.getElementById("talk-record"), status = document.getElementById("talk-status");
  if (turn.recording) { turn.stopRecording(); return; }
  if (!navigator.mediaDevices || !window.MediaRecorder) { status.textContent = "This browser can't record audio — try Chrome or Edge."; return; }
  if (currentAudio) currentAudio.pause();
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  } catch (e) { status.textContent = "Microphone blocked — allow microphone access for this page and try again."; return; }

  const line = turn.line, chunks = [], heard = [];
  const rec = new MediaRecorder(stream);
  let recognizer = null, recognized = Promise.resolve(), recogError = null;
  if (SR) {
    recognizer = new SR();
    recognizer.lang = "zh-CN";
    recognizer.continuous = true;
    recognizer.interimResults = false;
    recognizer.maxAlternatives = 5;
    recognized = new Promise(resolve => {
      recognizer.onresult = e => {
        const results = [...e.results].filter(r => r.isFinal);
        heard.length = 0;
        heard.push(results.map(r => r[0].transcript).join(""));
        results.forEach(r => [...r].forEach(a => heard.push(a.transcript)));
      };
      recognizer.onerror = e => { recogError = e.error; resolve(); };
      recognizer.onend = resolve;
    });
    try { recognizer.start(); } catch (e) { recogError = "start"; }
  }
  const stopWatching = watchLevel(stream, () => rec.state === "recording" && rec.stop(), btn);
  turn.recording = true;
  turn.stopRecording = () => rec.state === "recording" && rec.stop();
  rec.ondataavailable = e => chunks.push(e.data);
  rec.onstop = async () => {
    stopWatching();
    stream.getTracks().forEach(t => t.stop());
    turn.recording = false;
    btn.classList.remove("recording");
    btn.textContent = "🎤 Say it again";
    status.textContent = "Checking your words and tones…";
    if (recognizer) { try { recognizer.stop(); } catch (e) { /* already stopped */ } }
    await Promise.race([recognized, talkSleep(3500)]);
    if (turn.run !== talk.run) return;
    try {
      const { samples, sampleRate } = await decodeToMono(await new Blob(chunks, { type: rec.mimeType }).arrayBuffer());
      if (peakOf(samples) < 0.0005) {
        status.textContent = "The microphone recorded only silence — check the right microphone is selected and not muted, then try again.";
        return;
      }
      const contours = analyse(samples, sampleRate, line.syllables.length);
      gradeSpoken(turn, contours, SR && !recogError ? heard : null, recogError);
    } catch (e) {
      console.warn(e);
      status.textContent = "Couldn't read the recording — please try again.";
    }
  };
  rec.start();
  btn.classList.add("recording");
  btn.textContent = "■ Stop";
  status.textContent = `Recording… say: ${line.zh}`;
}

// Which tiles were heard in the recognised text (names are only loosely checked:
// speech recognition often writes a name with other characters).
function checkWords(line, heard) {
  const clean = s => s.replace(/[^\u3400-\u9fff]/g, "");
  let best = null;
  for (const text of new Set(heard.map(clean))) {
    const marks = line.tiles.map(t => t.name ? null : text.includes(t.zh));
    const score = marks.filter(m => m === true).length;
    if (!best || score > best.score) best = { text, marks, score };
  }
  const graded = line.tiles.filter(t => !t.name).length;
  return best ? { ...best, graded } : { text: "", marks: line.tiles.map(t => t.name ? null : false), score: 0, graded };
}

async function gradeSpoken(turn, contours, heard, recogError) {
  const line = turn.line;
  const status = document.getElementById("talk-status"), out = document.getElementById("talk-result");
  if (!contours || contours.every(c => !c)) {
    status.textContent = "I couldn't hear your voice — speak a little louder, closer to the microphone, and try again.";
    return;
  }
  // tones: right if the textbook (spoken) tone or the same shape the native audio used
  // The tone model is the clean computer voice: the pitch tracker reads it far more reliably
  // than the book recordings (78% vs 56% agreement with the textbook tones on these lines).
  const ref = await loadReference({ ch: line.zh, syllables: line.syllables, tones: line.tones, spoken_tones: line.spoken_tones });
  const you = classifyAll(contours, line.spoken_tones);
  const native = ref.source === "audio" ? classifyAll(ref.contours, line.spoken_tones) : [];
  const tones = line.syllables.map((syl, i) => {
    const expected = line.spoken_tones[i];
    const ok = you[i] != null && (you[i] === expected || you[i] === native[i]);
    return { syl, expected, heard: ok ? expected : you[i], ok, graded: expected !== 0 };
  });
  const tGraded = tones.filter(t => t.graded), tOk = tGraded.filter(t => t.ok).length;
  const words = heard && heard.length ? checkWords(line, heard) : null;

  const wordPart = words
    ? `<div class="tr-row"><span class="tr-label">Words</span>${line.tiles.map((t, i) =>
        `<span class="tr-word ${words.marks[i] === null ? "name" : words.marks[i] ? "ok" : "miss"}" title="${words.marks[i] === null ? "Names aren't strictly checked" : ""}"><span class="cjk">${esc(t.zh)}</span>${words.marks[i] === null ? "" : words.marks[i] ? " ✓" : " ✗"}</span>`).join("")}
        <span class="tr-heard">I heard: <span class="cjk">${esc(words.text || "—")}</span></span></div>`
    : `<div class="tr-row"><span class="tr-label">Words</span><span class="tr-heard">${recogError === "network" ? "Speech recognition needs an internet connection." : recogError === "not-allowed" ? "Speech recognition was blocked." : SR ? "No words recognised — try again a little louder." : "Not checked in this browser."}</span></div>`;
  const tonePart = `<div class="tr-row"><span class="tr-label" title="Tones in a whole sentence are harder to judge than in one word, so treat this as a guide">Tones ≈</span>${tones.map(t =>
    `<span class="tr-syl ${!t.graded ? "skip" : t.ok ? "ok" : "miss"}" title="${!t.graded ? "neutral tone — not graded" : t.ok ? "correct" : t.heard ? `sounded ${TONE_NAMES[t.heard]}, should be ${TONE_NAMES[t.expected]}` : "couldn't hear"}">${esc(t.syl)}<small>${!t.graded ? "·" : t.ok ? "✓" : t.heard ? TONE_NAMES[t.heard] : "?"}</small></span>`).join("")}</div>`;
  out.innerHTML = wordPart + tonePart;

  const wordRatio = words ? words.score / Math.max(1, words.graded) : null;
  const toneRatio = tGraded.length ? tOk / tGraded.length : 1;
  const stars = (wordRatio === null ? toneRatio >= .8 : wordRatio === 1 && toneRatio >= .7) ? 3
    : (wordRatio === null ? toneRatio >= .5 : wordRatio >= .6) ? 2 : 1;
  turn.spoken = { stars, words: words ? [words.score, words.graded] : null, tones: [tOk, tGraded.length] };
  const missed = tones.filter(t => t.graded && !t.ok).map(t => t.syl);
  status.innerHTML = `<span class="talk-stars">${"★".repeat(stars)}${"☆".repeat(3 - stars)}</span> ` + (stars === 3
    ? "Great — that sounded right!"
    : [words && words.score < words.graded ? "Some words were missing — listen again and say every word." : "",
       missed.length ? `Check the tone on ${missed.slice(0, 3).join(", ")}.` : ""].filter(Boolean).join(" ") || "Nice try — once more?");
  document.getElementById("talk-next").textContent = "Next →";
  logEvent("talk", null, stars === 3, {
    scene: talk.scene.id, line: talk.idx, role: talk.role, tries: turn.tries, hints: turn.hints,
    words: turn.spoken.words, tones: turn.spoken.tones, heard: words ? words.text : null,
  });
}

function finishTurn(turn) {
  if (turn.run !== talk.run) return;
  talk.results.push({ tries: turn.tries, hints: turn.hints, stars: turn.spoken ? turn.spoken.stars : 0 });
  if (!turn.spoken) logEvent("talk", null, null, { scene: talk.scene.id, line: talk.idx, role: talk.role, tries: turn.tries, hints: turn.hints, spoken: false });
  addToLog(turn.line);
  talk.turn = null;
  talk.idx++;
  nextLine(turn.run);
}

/* ---------- end of the scene ---------- */
function finishScene(run) {
  const scene = talk.scene, r = talk.results;
  const firstTry = r.filter(x => x.tries === 0 && x.hints === 0).length;
  const spoken = r.filter(x => x.stars);
  const avg = spoken.length ? spoken.reduce((a, x) => a + x.stars, 0) / spoken.length : 0;
  const stars = Math.max(1, Math.round(((firstTry / Math.max(1, r.length)) * 3 + avg) / 2));
  const key = `${scene.id}-${talk.role}`, done = doneScenes();
  done[key] = Math.max(done[key] || 0, stars);
  localStorage.setItem("hanzi-talk-done", JSON.stringify(done));
  document.getElementById("talk-bubble").hidden = true;
  talkRoot.querySelectorAll(".person").forEach(p => p.classList.add("waving", "happy"));
  const other = talk.people[otherRole()], next = talk.scenes.find(s => s.id === scene.id + 1);
  document.getElementById("talk-step").textContent = "Finished";
  document.getElementById("talk-panel").innerHTML = `
    <div class="talk-done">
      <div class="talk-done-stars">${"★".repeat(stars)}${"☆".repeat(3 - stars)}</div>
      <div class="talk-done-title">Dialogue ${scene.id} complete — 太好了！ <span>(tài hǎo le, great!)</span></div>
      <div class="talk-done-stats">
        <span>Built right first time: <b>${firstTry} / ${r.length}</b></span>
        <span>Spoken: <b>${spoken.length ? `${avg.toFixed(1)} ★ average` : "skipped"}</b></span>
      </div>
      <div class="talk-actions">
        <button class="btn ghost small" id="talk-swap">Play as <span class="cjk">${other.name}</span> ${other.en}</button>
        <button class="btn ghost small" id="talk-replay">↺ Again</button>
        ${next ? `<button class="btn small" id="talk-next-scene">Dialogue ${next.id} →</button>` : `<button class="btn small" id="talk-all">All dialogues</button>`}
      </div>
    </div>`;
  setTimeout(() => talkRoot.querySelectorAll(".person").forEach(p => p.classList.remove("waving")), 2400);
  document.getElementById("talk-swap").addEventListener("click", () => {
    talk.role = otherRole(); localStorage.setItem("hanzi-talk-role", talk.role); startScene(scene.id);
  });
  document.getElementById("talk-replay").addEventListener("click", () => startScene(scene.id));
  document.getElementById(next ? "talk-next-scene" : "talk-all").addEventListener("click", () => next ? startScene(next.id) : showTalkPicker());
}

setGameMode(currentGameMode());
