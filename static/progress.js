/* =====================================================================
   PROGRESS TAB — reads /api/progress (SQLite on the server)
   ===================================================================== */
const progressWrap = document.getElementById("progress-wrap");
const studentInput = document.getElementById("student-name");
let wordFilter = "all";

studentInput.value = getStudent();
studentInput.addEventListener("change", () => {
  setStudent(studentInput.value);
  studentInput.value = getStudent();
  loadProgress();
});

function h(tag, attrs = {}, ...children) {
  const e = document.createElement(tag);
  Object.entries(attrs).forEach(([k, v]) => {
    if (k === "class") e.className = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v);
  });
  children.flat().forEach(c => e.append(c instanceof Node ? c : String(c)));
  return e;
}

function pct(c, n) { return n ? Math.round((c / n) * 100) + "%" : "—"; }

function loadProgress() { return trackBusy(loadProgressInner()); }
async function loadProgressInner() {
  progressWrap.innerHTML = `<p class="empty">Loading…</p>`;
  let data;
  try {
    data = await (await fetch(`/api/progress?student=${encodeURIComponent(getStudent())}`)).json();
  } catch (e) {
    progressWrap.innerHTML = `<p class="empty">Couldn't load progress — is the server running?</p>`;
    return;
  }
  progressWrap.innerHTML = "";
  const outdated = !data.bkt;
  // An app.py started before the knowledge-tracing update sends no BKT fields:
  // fill safe defaults so the page still shows the data, and say how to update.
  data.bkt = data.bkt || { mastery: 0.95 };
  data.words.forEach(w => {
    w.history = w.history || [];
    w.p_known = w.p_known ?? (w.status === "mastered" ? 0.95 : 0.15);
    w.p_next = w.p_next ?? w.p_known;
  });
  try {
    if (outdated) {
      progressWrap.append(h("p", { class: "notice" },
        "The server is running an older version of app.py, so knowledge-tracing estimates aren't shown. Stop the app in PyCharm (red ■) and run app.py again."));
    }
    progressWrap.append(renderTiles(data));
    progressWrap.append(h("div", { class: "panels-2" }, renderActivity(data.activity), renderTones(data.tones)));
    progressWrap.append(renderWeak(data));
    progressWrap.append(renderTable(data.words));
  } catch (e) {
    console.error(e);
    progressWrap.append(h("p", { class: "empty" }, "Couldn't show progress: " + e.message));
  }
}

function tile(label, value, sub) {
  return h("div", { class: "stat-tile" }, h("div", { class: "label" }, label), h("div", { class: "value" }, value), h("div", { class: "sub" }, sub));
}

function renderTiles(data) {
  const t = k => data.totals[k] || { attempts: 0, correct: 0 };
  const practised = data.words.filter(w => w.history.length);
  const mastered = data.words.filter(w => w.status === "mastered").length;
  // BKT's expected number of known words, over the words with any practice
  const expectedKnown = practised.reduce((s, w) => s + w.p_known, 0);
  return h("div", { class: "tiles" },
    tile("Words known", practised.length ? `≈ ${Math.round(expectedKnown)}` : "—",
      `BKT estimate · ${practised.length} of ${data.words.length} practised`),
    tile("Mastered", `${mastered}`, `P(known) ≥ ${Math.round(data.bkt.mastery * 100)}%`),
    tile("Quiz accuracy", pct(t("quiz").correct, t("quiz").attempts), `${t("quiz").attempts} answers`),
    tile("Tone accuracy", pct(t("tone").correct, t("tone").attempts), `${t("tone").attempts} recordings`),
    tile("Game accuracy", pct(t("game").correct, t("game").attempts), `${t("game").attempts} matches`),
  );
}

function renderActivity(activity) {
  const panel = h("div", { class: "panel" },
    h("h3", {}, "Activity"),
    h("p", { class: "panel-sub" }, "Lessons, answers and recordings per day, last 14 days"));
  const wrap = h("div", { class: "bar-chart" });
  const tip = h("div", { class: "chart-tip" });
  panel.append(wrap);
  wrap.append(tip);
  const NS = "http://www.w3.org/2000/svg";
  const W = 420, H = 150, m = { l: 26, r: 6, t: 12, b: 22 };
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", "Activity per day for the last 14 days");
  wrap.prepend(svg);
  const add = (tag, attrs, text) => {
    const e = document.createElementNS(NS, tag);
    Object.entries(attrs).forEach(([k, v]) => e.setAttribute(k, v));
    if (text != null) e.textContent = text;
    svg.appendChild(e);
    return e;
  };
  const muted = getComputedStyle(document.documentElement).getPropertyValue("--muted");
  const max = Math.max(4, ...activity.map(a => a.count));
  const plotW = W - m.l - m.r, plotH = H - m.t - m.b, slot = plotW / activity.length, barW = slot - 2;
  const y = v => m.t + plotH - (v / max) * plotH;
  [0, max].forEach(v => {
    add("line", { x1: m.l, x2: W - m.r, y1: y(v), y2: y(v), stroke: v ? "var(--grid)" : "var(--axis)" });
    add("text", { x: m.l - 5, y: y(v) + 4, "text-anchor": "end", "font-size": 10, fill: muted }, v);
  });
  activity.forEach((a, i) => {
    const x = m.l + i * slot + 1;
    if (a.count > 0) {
      const top = y(a.count), r = Math.min(4, barW / 2, m.t + plotH - top);
      const base = m.t + plotH;
      add("path", {
        d: `M${x},${base} V${top + r} Q${x},${top} ${x + r},${top} H${x + barW - r} Q${x + barW},${top} ${x + barW},${top + r} V${base} Z`,
        fill: "var(--series-1)",
      });
    }
    const date = new Date(a.day + "T00:00:00");
    if ((activity.length - 1 - i) % 3 === 0) {
      add("text", { x: x + barW / 2, y: H - 6, "text-anchor": "middle", "font-size": 9.5, fill: muted },
        i === activity.length - 1 ? "today" : `${date.getDate()}/${date.getMonth() + 1}`);
    }
    const hit = add("rect", { x: x - 1, y: m.t, width: slot, height: plotH, fill: "transparent" });
    hit.addEventListener("mousemove", e => {
      tip.textContent = `${date.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" })} · ${a.count} ${a.count === 1 ? "activity" : "activities"}`;
      tip.classList.add("shown");
      const box = wrap.getBoundingClientRect();
      tip.style.left = `${Math.max(4, Math.min(e.clientX - box.left + 10, box.width - tip.offsetWidth - 4))}px`;
      tip.style.top = `${e.clientY - box.top - 34}px`;
    });
    hit.addEventListener("mouseleave", () => tip.classList.remove("shown"));
  });
  return panel;
}

const TONE_ROW_NAMES = { 1: "1st · high", 2: "2nd · rising", 3: "3rd · dipping", 4: "4th · falling" };

function renderTones(tones) {
  const panel = h("div", { class: "panel" },
    h("h3", {}, "Tones"),
    h("p", { class: "panel-sub" }, "How often each tone came out right in your recordings"));
  const total = Object.values(tones).reduce((s, t) => s + t.attempts, 0);
  if (!total) {
    panel.append(h("p", { class: "empty" }, "No recordings yet — open the Character tab and press ● Record."));
    return panel;
  }
  [1, 2, 3, 4].forEach(t => {
    const b = tones[t];
    const ratio = b.attempts ? b.correct / b.attempts : 0;
    const row = h("div", { class: "hbar" },
      h("span", {}, TONE_ROW_NAMES[t]),
      h("div", { class: "track" }, h("div", { class: "fill", style: `width:${(ratio * 100).toFixed(0)}%` })),
      h("span", { class: "val" }, b.attempts ? `${pct(b.correct, b.attempts)} (${b.correct}/${b.attempts})` : "—"));
    panel.append(row);
    const confusions = Object.entries(b.heard).sort((x, y) => y[1] - x[1]);
    if (confusions.length) {
      const [heard, count] = confusions[0];
      row.append(h("span", { class: "note" }, `Often sounds like a ${TONE_NAMES[heard]} tone (${count}×)`));
    }
  });
  return panel;
}

function renderWeak(data) {
  const panel = h("div", { class: "panel" },
    h("h3", {}, "Words to review"),
    h("p", { class: "panel-sub" }, "Practised words you're least likely to know yet — Hanzi puts these in your next quiz and revisits them in chat"));
  if (!data.weak.length) {
    panel.append(h("p", { class: "empty" }, "Nothing to review yet. Take a quiz or record some words."));
    return panel;
  }
  const list = h("div", { class: "weak-list" });
  data.weak.forEach(ch => {
    const w = data.words.find(x => x.ch === ch);
    list.append(h("div", { class: "weak-item" },
      h("span", { class: "ch cjk" }, ch),
      h("span", { class: "meta" }, `${w.pinyin} · ${w.meaning} · ${w.correct}/${w.attempts} right`),
      knownMeter(w, data.bkt.mastery),
      h("button", { class: "btn ghost small", onclick: () => runActions([{ type: "draw", text: ch }, { type: "show_pinyin", text: ch }, { type: "speak", text: ch }]) }, "Teach"),
      h("button", { class: "btn small", onclick: () => runActions([{ type: "practice", text: ch }]) }, "Practise")));
  });
  panel.append(list);
  return panel;
}

const STATUS_LABEL = { mastered: "✓ Mastered", learning: "◐ Learning", new: "○ New" };

// P(known) from Bayesian Knowledge Tracing, as a bar with a tick at the mastery line.
function knownMeter(w, mastery) {
  const pctKnown = Math.round(w.p_known * 100);
  const trail = w.history.length ? w.history.map(p => Math.round(p * 100) + "%").join(" → ") : "no practice yet";
  return h("span", {
    class: "known",
    title: `Estimated chance you know ${w.ch}: ${pctKnown}%\nChance your next answer is right: ${Math.round(w.p_next * 100)}%\nAfter each practice: ${trail}`,
  },
    h("span", { class: "known-track" },
      h("span", { class: "known-fill", style: `width:${pctKnown}%` }),
      h("span", { class: "known-tick", style: `left:${mastery * 100}%` })),
    h("span", { class: "known-val" }, `${pctKnown}%`));
}

function renderTable(words) {
  const panel = h("div", { class: "panel" }, h("h3", {}, "All Chapter 1 words"),
    h("p", { class: "panel-sub" }, "Known = Bayesian Knowledge Tracing's estimate that you know the word, updated after every quiz answer, game match and recording. Mastered at 95% (the tick). Hover a bar for its history."));
  const mastery = 0.95;
  const counts = { all: words.length, mastered: 0, learning: 0, new: 0 };
  words.forEach(w => counts[w.status]++);
  const filters = h("div", { class: "filter-row" });
  ["all", "mastered", "learning", "new"].forEach(f => {
    filters.append(h("button", {
      class: "chip-btn" + (wordFilter === f ? " active" : ""),
      onclick: () => { wordFilter = f; panel.replaceWith(renderTable(words)); },
    }, `${f === "all" ? "All" : STATUS_LABEL[f]} (${counts[f]})`));
  });
  const tbody = h("tbody");
  words.filter(w => wordFilter === "all" || w.status === wordFilter).forEach(w => {
    tbody.append(h("tr", {},
      h("td", { class: "cjk" }, w.ch),
      h("td", {}, w.pinyin),
      h("td", {}, w.meaning),
      h("td", {}, h("span", { class: `status ${w.status}` }, STATUS_LABEL[w.status])),
      h("td", {}, knownMeter(w, mastery)),
      h("td", { class: "num" }, w.attempts ? `${w.correct}/${w.attempts}` : "—")));
  });
  panel.append(filters, h("div", { class: "table-scroll" },
    h("table", { class: "word-table" },
      h("thead", {}, h("tr", {}, h("th", {}, "Word"), h("th", {}, "Pinyin"), h("th", {}, "Meaning"), h("th", {}, "Status"), h("th", {}, "Known"), h("th", { class: "num" }, "Right"))),
      tbody)));
  return panel;
}

tabShownHooks.progress = loadProgress;
