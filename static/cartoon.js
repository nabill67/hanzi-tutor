/* =====================================================================
   CARTOON ART for the Talk game — characters and scene backgrounds.
   Everything is drawn as SVG in a 800 × 420 stage.
   ===================================================================== */
const STAGE_W = 800, STAGE_H = 420, GROUND_Y = 392;

const PEOPLE_LOOK = {
  luqman: { skin: "#c68b59", skinShade: "#a8703f", hair: "luqman", hairColor: "#1d1612", shirt: "#3d7be0", shirtShade: "#2f63bb", collar: "#ffffff", legs: "trousers", pants: "#36384a", shoes: "#2a1d16" },
  huixin: { skin: "#f6d2b8", skinShade: "#e3b495", hair: "huixin", hairColor: "#231a1c", shirt: "#f2707a", shirtShade: "#d9545f", collar: "#fff4f4", legs: "skirt", pants: "#4b4f8f", shoes: "#7a2f3a", clip: "#ffd34e" },
  siva:   { skin: "#8d5524", skinShade: "#6f4119", hair: "siva", hairColor: "#140f0d", shirt: "#2fa87a", shirtShade: "#22825e", collar: "#e9fff6", legs: "trousers", pants: "#5a4632", shoes: "#2a1d16" },
};

function hairBack(k, c) {
  if (k === "huixin") return `<path d="M-56,-214 C-62,-160 -58,-128 -44,-112 L44,-112 C58,-128 62,-160 56,-214 Z" fill="${c}"/>`;
  return "";
}

function hairFront(k, c, look) {
  if (k === "luqman") return `
    <path d="M-53,-206 C-56,-262 -20,-276 6,-272 C40,-270 60,-248 54,-206 C46,-226 30,-236 12,-232 C-4,-242 -30,-238 -40,-222 C-46,-218 -50,-212 -53,-206 Z" fill="${c}"/>
    <path d="M-20,-252 C-6,-262 14,-262 26,-254" stroke="#ffffff" stroke-opacity=".18" stroke-width="4" fill="none" stroke-linecap="round"/>`;
  if (k === "huixin") return `
    <path d="M-57,-196 C-62,-262 -22,-280 4,-278 C38,-276 64,-254 57,-196 C52,-214 44,-224 34,-228 C26,-216 12,-214 4,-226 C-6,-214 -26,-212 -34,-226 C-44,-222 -52,-210 -57,-196 Z" fill="${c}"/>
    <circle cx="36" cy="-238" r="8" fill="${look.clip}"/><circle cx="36" cy="-238" r="3" fill="#ffffff" opacity=".6"/>`;
  if (k === "siva") {
    const curls = [[-46, -224], [-34, -248], [-14, -262], [8, -265], [30, -256], [46, -236], [52, -214], [-52, -206]];
    return curls.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="17" fill="${c}"/>`).join("") +
      `<path d="M-50,-214 C-36,-232 36,-236 52,-210 L52,-230 L-50,-232 Z" fill="${c}"/>`;
  }
  return "";
}

// One chibi-style person, standing with feet at (0, 0), facing the viewer.
function personSVG(id, { x, scale = 1, you = false, label = "" } = {}) {
  const L = PEOPLE_LOOK[id];
  const legs = L.legs === "skirt"
    ? `<rect x="-17" y="-66" width="12" height="60" rx="6" fill="${L.skin}"/>
       <rect x="5" y="-66" width="12" height="60" rx="6" fill="${L.skin}"/>
       <path d="M-34,-60 L-26,-108 L26,-108 L34,-60 Z" fill="${L.pants}"/>
       <path d="M-14,-62 L-10,-104 M10,-62 L8,-104 M0,-60 L0,-106" stroke="#000" stroke-opacity=".15" stroke-width="2"/>`
    : `<rect x="-24" y="-80" width="21" height="76" rx="8" fill="${L.pants}"/>
       <rect x="3" y="-80" width="21" height="76" rx="8" fill="${L.pants}"/>`;
  return `
  <g class="person" data-person="${id}" transform="translate(${x},${GROUND_Y}) scale(${scale})">
    <ellipse cx="0" cy="2" rx="56" ry="9" fill="#000" opacity=".14"/>
    <g class="bob">
      ${hairBack(L.hair, L.hairColor)}
      ${legs}
      <ellipse cx="-14" cy="-4" rx="15" ry="8" fill="${L.shoes}"/>
      <ellipse cx="14" cy="-4" rx="15" ry="8" fill="${L.shoes}"/>
      <g class="arm arm-left">
        <rect x="-52" y="-150" width="20" height="62" rx="10" fill="${L.shirtShade}"/>
        <circle cx="-42" cy="-86" r="10" fill="${L.skin}"/>
      </g>
      <g class="arm arm-right">
        <rect x="32" y="-150" width="20" height="62" rx="10" fill="${L.shirtShade}"/>
        <circle cx="42" cy="-86" r="10" fill="${L.skin}"/>
      </g>
      <path d="M-38,-142 C-38,-156 -26,-160 0,-160 C26,-160 38,-156 38,-142 L36,-78 C36,-72 30,-70 24,-70 L-24,-70 C-30,-70 -36,-72 -36,-78 Z" fill="${L.shirt}"/>
      <path d="M-14,-160 L0,-144 L14,-160 Z" fill="${L.collar}"/>
      <rect x="-9" y="-170" width="18" height="16" rx="5" fill="${L.skinShade}"/>
      <circle cx="-54" cy="-200" r="10" fill="${L.skin}"/><circle cx="54" cy="-200" r="10" fill="${L.skin}"/>
      <circle cx="0" cy="-206" r="56" fill="${L.skin}"/>
      ${hairFront(L.hair, L.hairColor, L)}
      <g class="brows" stroke="#2a1d16" stroke-width="3.5" stroke-linecap="round" fill="none">
        <path d="M-30,-216 Q-20,-223 -10,-217"/><path d="M10,-217 Q20,-223 30,-216"/>
      </g>
      <g class="eyes">
        <ellipse cx="-20" cy="-199" rx="6.5" ry="8.5" fill="#1d1612"/><ellipse cx="20" cy="-199" rx="6.5" ry="8.5" fill="#1d1612"/>
        <circle cx="-17.5" cy="-202" r="2.4" fill="#fff"/><circle cx="22.5" cy="-202" r="2.4" fill="#fff"/>
      </g>
      <ellipse cx="-33" cy="-182" rx="9" ry="5.5" fill="#ff7a8a" opacity=".35"/>
      <ellipse cx="33" cy="-182" rx="9" ry="5.5" fill="#ff7a8a" opacity=".35"/>
      <path class="mouth-closed" d="M-10,-178 Q0,-169 10,-178" stroke="#5a2a22" stroke-width="3.5" fill="none" stroke-linecap="round"/>
      <path class="mouth-sad" d="M-9,-172 Q0,-180 9,-172" stroke="#5a2a22" stroke-width="3.5" fill="none" stroke-linecap="round"/>
      <g class="mouth-open">
        <ellipse cx="0" cy="-174" rx="9" ry="8" fill="#7a2630"/>
        <ellipse cx="0" cy="-169.5" rx="5.5" ry="3" fill="#ff8f9b"/>
      </g>
    </g>
    ${you ? `<g transform="translate(0,-300)"><rect x="-26" y="-14" width="52" height="24" rx="12" fill="#1a1711"/><text x="0" y="3" text-anchor="middle" font-size="12" font-weight="800" fill="#fff" font-family="Work Sans, sans-serif">YOU</text><path d="M-6,10 L0,17 L6,10 Z" fill="#1a1711"/></g>` : ""}
    ${label ? `<g transform="translate(0,13)"><rect x="-54" y="-12" width="108" height="22" rx="11" fill="#ffffff" opacity=".9"/><text x="0" y="3" text-anchor="middle" font-size="12" font-weight="700" fill="#1a1711" font-family="Work Sans, sans-serif">${label}</text></g>` : ""}
  </g>`;
}

/* ---------- backgrounds ---------- */
function cloud(x, y, s = 1) {
  return `<g transform="translate(${x},${y}) scale(${s})" fill="#ffffff" opacity=".95">
    <ellipse cx="0" cy="0" rx="42" ry="18"/><ellipse cx="-26" cy="4" rx="26" ry="14"/><ellipse cx="28" cy="5" rx="28" ry="13"/><ellipse cx="2" cy="-12" rx="24" ry="16"/></g>`;
}
function tree(x, y, s = 1, green = "#5cb85c", dark = "#3f9a46") {
  return `<g transform="translate(${x},${y}) scale(${s})">
    <rect x="-9" y="-70" width="18" height="72" rx="6" fill="#8a5a3b"/>
    <circle cx="0" cy="-100" r="46" fill="${dark}"/><circle cx="-26" cy="-82" r="32" fill="${green}"/>
    <circle cx="24" cy="-86" r="34" fill="${green}"/><circle cx="2" cy="-118" r="34" fill="${green}"/>
    <circle cx="-12" cy="-124" r="10" fill="#fff" opacity=".18"/></g>`;
}

const BACKGROUNDS = {
  campus: () => `
    <defs><linearGradient id="sky-campus" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#9fd6ff"/><stop offset="1" stop-color="#e6f6ff"/></linearGradient></defs>
    <rect width="800" height="420" fill="url(#sky-campus)"/>
    ${cloud(140, 70, 1.1)}${cloud(610, 52, .9)}${cloud(420, 100, .6)}
    <g transform="translate(250,118)">
      <rect x="0" y="40" width="300" height="190" fill="#f4e4c8"/>
      <path d="M-18,42 L150,-24 L318,42 Z" fill="#d9644a"/>
      <circle cx="150" cy="16" r="14" fill="#fff6e0" stroke="#c9553c" stroke-width="3"/>
      <path d="M150,16 L150,8 M150,16 L156,19" stroke="#c9553c" stroke-width="2.5" stroke-linecap="round"/>
      ${[30, 80, 130, 170, 220, 270].map(cx => `<rect x="${cx - 8}" y="60" width="16" height="140" fill="#fffaf0"/><rect x="${cx - 12}" y="56" width="24" height="8" fill="#e8d3ad"/>`).join("")}
      <rect x="128" y="140" width="44" height="60" rx="20" fill="#8a5a3b"/>
      <rect x="-10" y="200" width="320" height="30" fill="#e8d3ad"/>
      <text x="150" y="52" text-anchor="middle" font-size="12" font-weight="800" fill="#9b3d2a" font-family="Noto Sans SC, sans-serif">大学</text>
    </g>
    ${tree(90, 340, 1.15)}${tree(720, 345, 1.05, "#6cc26a", "#46a04d")}
    <rect y="330" width="800" height="90" fill="#93cf6f"/>
    <path d="M330,330 L470,330 L560,420 L240,420 Z" fill="#ead9b2"/>
    <g fill="#ff8fb1">${[[40, 360], [70, 375], [740, 368], [770, 382], [200, 395], [610, 400]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="5"/>`).join("")}</g>`,

  cafe: () => `
    <rect width="800" height="420" fill="#ffe9cf"/>
    <rect y="0" width="800" height="16" fill="#f3d2a8"/>
    <g transform="translate(70,60)">
      <rect width="230" height="170" rx="12" fill="#bfe6ff"/>
      ${cloud(80, 60, .7)}${tree(190, 190, .55)}
      <rect width="230" height="170" rx="12" fill="none" stroke="#a86b42" stroke-width="10"/>
      <path d="M115,0 V170 M0,85 H230" stroke="#a86b42" stroke-width="6"/>
    </g>
    ${[420, 560, 700].map(x => `<line x1="${x}" y1="0" x2="${x}" y2="58" stroke="#5a3b2a" stroke-width="2"/><path d="M${x - 22},84 L${x - 12},58 L${x + 12},58 L${x + 22},84 Z" fill="#2f5d50"/><ellipse cx="${x}" cy="86" rx="12" ry="5" fill="#ffe28a"/>`).join("")}
    <g transform="translate(380,150)">
      <rect width="380" height="34" rx="6" fill="#ffffff" stroke="#e7c79c" stroke-width="3"/>
      <text x="190" y="23" text-anchor="middle" font-size="16" font-weight="800" fill="#a8552a" font-family="Noto Sans SC, sans-serif">咖啡 · 茶 · 点心</text>
    </g>
    <rect x="360" y="250" width="440" height="90" fill="#b9754a"/><rect x="350" y="240" width="450" height="16" rx="4" fill="#8f5634"/>
    <g transform="translate(560,196)"><rect width="60" height="46" rx="8" fill="#5b6470"/><rect x="8" y="8" width="44" height="14" rx="4" fill="#9aa4b0"/><circle cx="16" cy="34" r="5" fill="#ff6b5a"/></g>
    <g transform="translate(680,214)"><path d="M0,0 h22 l-3,26 h-16 Z" fill="#ffffff"/><path d="M22,6 q10,4 0,12" stroke="#ffffff" stroke-width="3" fill="none"/></g>
    <rect y="340" width="800" height="80" fill="#c98b5a"/>
    ${[0, 1, 2, 3, 4, 5, 6, 7].map(i => `<line x1="${i * 110}" y1="340" x2="${i * 110 - 30}" y2="420" stroke="#b07444" stroke-width="3"/>`).join("")}
    <g transform="translate(40,350)"><rect x="-22" y="-40" width="44" height="42" rx="6" fill="#d9644a"/>
      <path d="M0,-40 C-30,-80 -40,-110 -10,-120 C0,-90 0,-70 0,-40 Z M0,-40 C26,-70 40,-104 16,-118 C8,-90 4,-70 0,-40 Z M0,-40 C-6,-80 0,-120 6,-130 C16,-100 8,-70 0,-40 Z" fill="#4fae5a"/></g>`,

  park: () => `
    <defs>
      <linearGradient id="sky-park" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffc98a"/><stop offset=".6" stop-color="#ffe7bd"/><stop offset="1" stop-color="#fff6de"/></linearGradient>
      <radialGradient id="sun-glow"><stop offset="0" stop-color="#fff2b0"/><stop offset="1" stop-color="#fff2b0" stop-opacity="0"/></radialGradient>
    </defs>
    <rect width="800" height="420" fill="url(#sky-park)"/>
    <circle cx="610" cy="150" r="110" fill="url(#sun-glow)"/>
    <circle cx="610" cy="150" r="46" fill="#ffb84d"/>
    ${cloud(170, 80, .9)}${cloud(380, 55, .6)}
    <g stroke="#7a5a48" stroke-width="2.5" fill="none" stroke-linecap="round">
      <path d="M300,110 q8,-8 16,0 q8,-8 16,0"/><path d="M350,88 q6,-6 12,0 q6,-6 12,0"/></g>
    <path d="M0,280 C140,210 260,240 380,270 C500,220 660,200 800,260 L800,420 L0,420 Z" fill="#a9d98b"/>
    <path d="M0,320 C180,280 340,310 480,320 C600,300 700,290 800,310 L800,420 L0,420 Z" fill="#8cc56f"/>
    ${tree(80, 350, 1.1, "#7bc86b", "#58a84f")}${tree(735, 340, .95, "#7bc86b", "#58a84f")}${tree(500, 290, .55, "#9bd47f", "#7bbf65")}
    <path d="M330,322 C360,350 300,380 280,420 L520,420 C500,380 470,350 470,322 Z" fill="#f1dfb8"/>
    <g transform="translate(640,352)"><rect x="-56" y="-30" width="112" height="10" rx="4" fill="#a8693f"/><rect x="-56" y="-48" width="112" height="9" rx="4" fill="#a8693f"/>
      <rect x="-48" y="-22" width="8" height="24" fill="#6d6d6d"/><rect x="40" y="-22" width="8" height="24" fill="#6d6d6d"/></g>
    <g fill="#fff" opacity=".9">${[[160, 380], [200, 398], [600, 398], [740, 392]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="4"/><circle cx="${x}" cy="${y}" r="1.8" fill="#ffd34e"/>`).join("")}</g>`,

  street: () => `
    <defs><linearGradient id="sky-street" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#6c5ba7"/><stop offset=".55" stop-color="#e4829a"/><stop offset="1" stop-color="#ffbf86"/></linearGradient></defs>
    <rect width="800" height="420" fill="url(#sky-street)"/>
    <circle cx="400" cy="250" r="60" fill="#ffd27a" opacity=".85"/>
    ${[[0, 150, 110], [100, 110, 80], [185, 170, 120], [300, 130, 70], [470, 120, 90], [565, 160, 110], [680, 105, 120]].map(([x, top, w]) =>
      `<rect x="${x}" y="${top}" width="${w}" height="${300 - top}" fill="#3f3466"/>` +
      Array.from({ length: Math.floor((260 - top) / 34) }, (_, r) => Array.from({ length: Math.floor((w - 16) / 26) }, (_, c) =>
        `<rect x="${x + 14 + c * 26}" y="${top + 16 + r * 34}" width="12" height="16" rx="2" fill="${(r + c + x) % 3 ? "#ffd56b" : "#57497f"}"/>`).join("")).join("")).join("")}
    <rect y="296" width="800" height="40" fill="#b9b2c9"/>
    <rect y="336" width="800" height="84" fill="#575169"/>
    ${[0, 1, 2, 3, 4, 5, 6].map(i => `<rect x="${i * 130 + 20}" y="374" width="70" height="7" rx="3" fill="#f3e7c4"/>`).join("")}
    <g transform="translate(120,300)">
      <rect x="-5" y="-170" width="10" height="170" fill="#2d2840"/>
      <path d="M0,-170 q0,-16 22,-16" stroke="#2d2840" stroke-width="8" fill="none"/>
      <circle cx="26" cy="-176" r="30" fill="#ffe9a6" opacity=".35"/>
      <rect x="14" y="-186" width="24" height="16" rx="5" fill="#ffe08a"/>
    </g>
    <g transform="translate(700,300)">
      <rect x="-5" y="-150" width="10" height="150" fill="#2d2840"/>
      <circle cx="0" cy="-156" r="26" fill="#ffe9a6" opacity=".35"/><circle cx="0" cy="-156" r="12" fill="#ffe08a"/>
    </g>`,
};

function sceneSVG(background, people = []) {
  const bg = (BACKGROUNDS[background] || BACKGROUNDS.campus)();
  return `<svg class="talk-scene-svg" viewBox="0 0 ${STAGE_W} ${STAGE_H}" preserveAspectRatio="xMidYMid slice" role="img" aria-label="Cartoon scene">${bg}${people.map(p => personSVG(p.id, p)).join("")}</svg>`;
}

function avatarSVG(id) {
  return `<svg viewBox="-70 -285 140 140" class="talk-avatar" aria-hidden="true">${personSVG(id, { x: 0 }).replace(`translate(0,${GROUND_Y})`, "translate(0,0)")}</svg>`;
}
