/* =====================================================================
   AGENT MODE — DeepSeek drives the brush cursor through an observe-act loop.

   1. Observe: list the tabs/buttons/dropdowns on screen and the visible text.
   2. Decide:  POST it to /api/agent/step; DeepSeek returns ONE next step.
   3. Act:     the brush flies to that element and clicks it (or picks an option).
   4. Repeat:  wait for the screen to settle, observe again, until "done".

   The agent can only use elements on the approved list below: never the
   chat box, quiz answers, the Record button (the microphone is the student's
   choice), the student name, or anything that deletes, clears or resets.
   ===================================================================== */
const AGENT_MAX_STEPS = 8;
const AGENT_BLOCKED = "#pw-record, .quiz-opt, .quiz-hint-btn, [data-act='hint-listen'], #student-name, #theme-toggle, .source-chip, .tile, .talk-play button, .talk-play input, .talk-role";
const DESTRUCTIVE = /delete|remove|clear|reset|erase|padam|hapus|buang/i;
const SELECT_LABELS = { "practice-word": "Word to practise", "speed-select": "Drawing speed", "quiz-script": "Quiz shows (pinyin / characters)" };

let agentMode = localStorage.getItem("hanzi-mode") === "agent";
let agentRun = null;          // { cancelled } while a run is going
let agentElements = new Map(); // id -> element, for the current screen only

/* ---------- observe ---------- */
function isShown(el) {
  if (!el.isConnected || el.disabled || el.closest("[hidden]")) return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden";
}

function cleanText(text, max) {
  const t = (text || "").replace(/\s+/g, " ").trim();
  return t.length > max ? t.slice(0, max) + "…" : t;
}

function elementContext(el) {
  const row = el.closest(".weak-item, tr, .practice-head, .view-head, .game-stats, .char-toolbar, .pw-btns");
  const panel = el.closest(".panel, .practice, .quiz-card");
  const heading = panel && panel.querySelector("h3");
  const parts = [];
  if (heading && heading.textContent.trim()) parts.push(cleanText(heading.textContent, 40));
  if (row && row.classList.contains("weak-item")) parts.push("word " + cleanText(row.querySelector(".ch")?.textContent, 10));
  return parts.join(" · ");
}

function observeScreen() {
  agentElements = new Map();
  const elements = [];
  const add = (el, info) => {
    const id = elements.length + 1;
    agentElements.set(id, el);
    elements.push({ id, ...info });
  };
  document.querySelectorAll(".tab").forEach(t =>
    add(t, { kind: "tab", label: t.textContent.trim(), active: t.classList.contains("active") }));

  const view = document.querySelector(".tool-view.visible");
  if (view) {
    view.querySelectorAll("button, select").forEach(el => {
      if (!isShown(el) || el.matches(AGENT_BLOCKED)) return;
      const label = el.tagName === "SELECT"
        ? (SELECT_LABELS[el.id] || el.getAttribute("aria-label") || "dropdown")
        : cleanText(el.textContent || el.getAttribute("aria-label"), 50);
      if (!label || DESTRUCTIVE.test(label) || DESTRUCTIVE.test(el.id)) return;
      const info = { kind: el.tagName === "SELECT" ? "select" : "button", label, context: elementContext(el) };
      if (el.tagName === "SELECT") {
        info.value = el.value;
        info.options = [...el.options].map(o => o.value);
      }
      add(el, info);
    });
  }
  const activeTab = document.querySelector(".tab.active");
  return {
    tab: activeTab ? activeTab.dataset.tab : "chatbot",
    elements,
    text: view ? cleanText(view.innerText, 3500) : "",
  };
}

/* ---------- act ---------- */
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

async function settle(run) {
  await sleep(450);
  const start = performance.now();
  while (uiBusy > 0 && !run.cancelled && performance.now() - start < 30000) await sleep(150);
  await sleep(250);
}

function setCursorTag(text) {
  document.querySelector("#hanzi-cursor .tag").textContent = text;
}

async function performAgentAction(action, run) {
  if (action.type === "skill") {
    setCursorTag("Hanzi");
    await runActions([action.skill]);
    showCursor();
    return `used skill ${action.skill.type} ${action.skill.text}`;
  }
  const el = agentElements.get(action.id);
  if (!el || !el.isConnected) return `element ${action.id} is gone`;
  const label = el.tagName === "SELECT" ? (SELECT_LABELS[el.id] || "dropdown") : cleanText(el.textContent, 40);
  el.scrollIntoView({ block: "nearest", behavior: "smooth" });
  await sleep(300);
  showCursor();
  setCursorTag("Hanzi");
  await moveCursorToEl(el, run, 650);
  if (run.cancelled) return "stopped";
  ripple();
  if (action.type === "select") {
    el.value = action.value;
    el.dispatchEvent(new Event("change", { bubbles: true }));
    showCursor();
    return `chose "${action.value}" in ${label}`;
  }
  el.click();
  showCursor();  // the click may have scheduled the cursor to hide
  return `clicked ${el.classList.contains("tab") ? "tab" : "button"} "${label}"`;
}

/* ---------- step log under the reply ---------- */
function agentStepIcon(action) {
  if (!action) return "⚠";
  return { click: "👆", select: "☰", skill: "🖌", done: "✓" }[action.type] || "•";
}

function addStepToLog(log, n, thought, action, result) {
  const li = document.createElement("li");
  li.innerHTML = `<span class="step-n"></span><span class="step-body"><span class="step-thought"></span><span class="step-result"></span></span>`;
  li.querySelector(".step-n").textContent = `${agentStepIcon(action)} ${n}`;
  li.querySelector(".step-thought").textContent = thought || "";
  li.querySelector(".step-result").textContent = result || "";
  if (!action) li.classList.add("bad");
  log.appendChild(li);
  chatLog.scrollTop = chatLog.scrollHeight;
  return li;
}

/* ---------- the loop ---------- */
async function runAgent(goal) {
  appendMessage("user", goal);
  chatInput.value = "";
  chatInput.disabled = true;
  chatSend.textContent = "Stop";
  chatSend.classList.add("stop");
  const run = agentRun = { cancelled: false };

  const msg = appendMessage("bot", "Working on it…");
  msg.classList.add("agent-msg");
  const bubble = msg.querySelector(".bubble");
  const box = document.createElement("div");
  box.className = "agent-log";
  box.innerHTML = `<div class="agent-head"><span class="agent-badge">Agent</span><span class="agent-count">thinking…</span></div><ol></ol>`;
  msg.appendChild(box);
  const log = box.querySelector("ol");
  const count = box.querySelector(".agent-count");

  const steps = [];
  let reply = null, sources = [];
  showCursor();
  try {
    for (let n = 1; n <= AGENT_MAX_STEPS + 1 && !run.cancelled; n++) {
      const screen = observeScreen();
      count.textContent = `step ${n} · thinking…`;
      setCursorTag("Hanzi · thinking…");
      const data = await postJSON("/api/agent/step", { goal, steps, screen, history: chatHistory.slice(-4) });
      if (run.cancelled) break;
      if (!data.action) {
        // An invalid step: show it and tell the agent what went wrong, so it can correct itself.
        const result = `not allowed: ${data.error}`;
        addStepToLog(log, n, data.thought, null, result);
        steps.push({ thought: data.thought, action: data.proposed, result });
        continue;
      }
      if (data.action.type === "done") {
        reply = data.action.reply;
        sources = data.sources || [];
        break;
      }
      const li = addStepToLog(log, n, data.thought, data.action, "…");
      count.textContent = `step ${n} · acting`;
      const result = await performAgentAction(data.action, run);
      await settle(run);
      const after = document.querySelector(".tab.active");
      const fullResult = `${result}; now on ${after ? after.dataset.tab : "chatbot"} tab`;
      li.querySelector(".step-result").textContent = result;
      steps.push({ thought: data.thought, action: data.action, result: fullResult });
    }
  } catch (e) {
    console.warn("agent stopped", e);
    reply = /503/.test(e.message)
      ? "Agent mode needs the DeepSeek AI — add DEEPSEEK_API_KEY to .env and restart app.py, or switch to ⚡ Fast mode."
      : "Sorry — I lost my way there. Try asking again, or switch to ⚡ Fast mode.";
  }

  if (run.cancelled) reply = reply || "Stopped. Tell me what you'd like to do next.";
  if (!reply) reply = "I ran out of steps before finishing — here's how far I got.";
  bubble.textContent = reply;
  count.textContent = `${steps.length} step${steps.length === 1 ? "" : "s"}${run.cancelled ? " · stopped" : ""}`;
  if (!steps.length) box.classList.add("empty");
  // Retrieved sources are only meaningful when the agent answered a question
  // without operating the app; after app steps its reply is about the screen.
  if (sources.length && !steps.length) appendSources(msg, sources);
  chatHistory.push({ role: "user", text: goal }, { role: "bot", text: reply });

  setCursorTag("Hanzi");
  if (uiBusy === 0) hideCursor(900);
  agentRun = null;
  chatInput.disabled = false;
  chatSend.textContent = "Send";
  chatSend.classList.remove("stop");
  chatInput.focus();
}

function stopAgent() {
  if (!agentRun) return;
  agentRun.cancelled = true;
  setCursorTag("Hanzi");
}
document.addEventListener("keydown", e => { if (e.key === "Escape") stopAgent(); });

/* ---------- Fast / Agent switch ---------- */
const modeButtons = document.querySelectorAll(".mode-btn");
function setMode(agent) {
  agentMode = agent;
  localStorage.setItem("hanzi-mode", agent ? "agent" : "fast");
  modeButtons.forEach(b => b.classList.toggle("active", (b.dataset.mode === "agent") === agent));
  chatInput.placeholder = agent
    ? "Give Hanzi a task — e.g. “find my weakest tone and give me a word to practise it”"
    : "Ask anything about Chapter 1 — English, Malay or pinyin";
}
modeButtons.forEach(b => b.addEventListener("click", () => { if (!agentRun) setMode(b.dataset.mode === "agent"); }));
setMode(agentMode);
