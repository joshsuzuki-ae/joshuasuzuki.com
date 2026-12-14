// Deterministic player appearance seeded from team + player slot id.
// Pure logic (no three.js, no DOM) so every team fields a distinct roster
// while each player looks identical on every snap and across QB1, first
// person, and HC1.

export function hashId(id) {
  let h = 0;
  const s = String(id);
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

// Stable seed string combining team code (from team string or uniform.team)
// and player slot id; falls back to player id alone when no team is given.
export function playerSeed(p, teamOrUni) {
  const id = String(p && p.id !== undefined ? p.id : "");
  const team = typeof teamOrUni === "string" ? teamOrUni : teamOrUni && typeof teamOrUni.team === "string" ? teamOrUni.team : "";
  return team ? `${team}:${id}` : id;
}

// Independent 32-bit unsigned hash per trait channel, so height, bulk,
// outlier, and later dress/gear rolls never correlate with each other.
export function traitHash(id, salt) {
  let h = 2166136261 ^ (salt | 0);
  const s = String(id);
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

// Uniform float in [0, 1) for a trait channel.
export function traitUnit(id, salt) {
  return traitHash(id, salt) / 4294967296;
}

// Symmetric triangular float in [-1, 1] (clustered around typical, with tails).
function traitSpread(id, saltA, saltB) {
  return traitUnit(id, saltA) - traitUnit(id, saltB);
}

// Sub-position group from the player's simulation record (pos, label, role, id).
// Falls back deterministically from team+id when a sideline player only carries pos.
export function subPositionOf(p, teamOrUni) {
  const pos = p.pos || "WR";
  const tag = String(p.label || p.role || "").toUpperCase();
  const id = String(p.id || "");
  const seedKey = playerSeed(p, teamOrUni);
  if (pos === "OL") {
    if (tag === "LT" || tag === "RT" || id === "o_LT" || id === "o_RT") return "OT";
    if (tag === "LG" || tag === "RG" || id === "o_LG" || id === "o_RG") return "OG";
    if (tag === "C" || id === "o_C") return "C";
    return ["OT", "OG", "C", "OG", "OT"][traitHash(seedKey, 11) % 5];
  }
  if (pos === "DL") {
    // In defense.js, RDT aligns shaded inside near the center/guard (nose
    // tackle) while LDT aligns wider outside the guard (three-technique).
    if (tag === "RDT" || tag === "NT" || id === "d_RDT") return "NT";
    if (tag === "LDT" || tag === "DT3" || id === "d_LDT") return "DT3";
    return traitHash(seedKey, 13) % 2 === 0 ? "NT" : "DT3";
  }
  if (pos === "FB") {
    // Two real-NFL archetypes: ~300 lb converted-DL jumbo FB vs ~240 lb classic FB.
    return traitUnit(seedKey, 17) >= 0.45 ? "FB_JUMBO" : "FB";
  }
  if (pos === "WR") {
    if (tag === "H" || tag === "W" || id === "o_H" || id === "o_W") return "WR_SLOT";
    if (tag === "X" || id === "o_X") return "WR_X";
    return "WR";
  }
  if (pos === "CB") {
    if (tag === "NB" || id === "d_NB") return "NB";
    return "CB";
  }
  if (pos === "S") {
    if (tag === "SS" || tag === "DIME" || id === "d_SS" || id === "d_DIME") return "SS";
    if (tag === "FS" || id === "d_FS") return "FS";
    return traitHash(seedKey, 19) % 2 === 0 ? "FS" : "SS";
  }
  if (pos === "LB") {
    if (tag === "WILL" || id === "d_WILL") return "LB_WILL";
    return "LB";
  }
  if (pos === "TE") {
    if (tag === "F" || id === "o_F") return "TE_MOVE";
    return "TE";
  }
  if (BUILD_GROUPS[pos]) return pos;
  return "WR";
}

// Anthropometric build baselines by sub-position group:
//   w      shoulder / trunk width scale
//   d      front-to-back trunk depth scale
//   limb   arm & lower-leg thickness scale
//   h      overall height scale (1.00 ≈ 6'1")
//   belly  barrel waist & hip fullness (0 = trim athletic V-taper, 1+ = barrel trunk)
//   thigh  quad / glute thickness scale
//   pad    shoulder-pad bulk (0.2 = slim flat skill pads, 0.95 = wide flat trench pads)
export const BUILD_GROUPS = {
  OT:       { w: 1.24, d: 1.32, limb: 1.23, h: 1.062, belly: 0.88, thigh: 1.34, pad: 0.94 },
  OG:       { w: 1.26, d: 1.37, limb: 1.25, h: 1.036, belly: 1.06, thigh: 1.38, pad: 0.96 },
  C:        { w: 1.19, d: 1.30, limb: 1.18, h: 1.016, belly: 0.86, thigh: 1.27, pad: 0.88 },
  NT:       { w: 1.28, d: 1.40, limb: 1.28, h: 1.024, belly: 1.14, thigh: 1.40, pad: 0.98 },
  DT3:      { w: 1.17, d: 1.26, limb: 1.18, h: 1.038, belly: 0.68, thigh: 1.24, pad: 0.84 },
  EDGE:     { w: 1.12, d: 1.13, limb: 1.14, h: 1.042, belly: 0.24, thigh: 1.14, pad: 0.72 },
  LB:       { w: 1.09, d: 1.10, limb: 1.10, h: 1.022, belly: 0.26, thigh: 1.15, pad: 0.68 },
  LB_WILL:  { w: 1.04, d: 1.05, limb: 1.05, h: 1.002, belly: 0.16, thigh: 1.08, pad: 0.58 },
  TE:       { w: 1.08, d: 1.08, limb: 1.08, h: 1.054, belly: 0.20, thigh: 1.08, pad: 0.64 },
  TE_MOVE:  { w: 1.04, d: 1.03, limb: 1.04, h: 1.038, belly: 0.12, thigh: 1.03, pad: 0.54 },
  FB_JUMBO: { w: 1.23, d: 1.36, limb: 1.24, h: 1.024, belly: 1.00, thigh: 1.36, pad: 0.92 },
  FB:       { w: 1.12, d: 1.19, limb: 1.14, h: 1.002, belly: 0.44, thigh: 1.24, pad: 0.74 },
  RB:       { w: 1.01, d: 1.04, limb: 1.06, h: 0.966, belly: 0.16, thigh: 1.22, pad: 0.48 },
  QB:       { w: 0.95, d: 0.94, limb: 0.95, h: 1.020, belly: 0.04, thigh: 0.96, pad: 0.20 },
  WR_X:     { w: 0.93, d: 0.91, limb: 0.91, h: 1.022, belly: 0.00, thigh: 0.91, pad: 0.25 },
  WR:       { w: 0.91, d: 0.89, limb: 0.90, h: 0.996, belly: 0.00, thigh: 0.90, pad: 0.24 },
  WR_SLOT:  { w: 0.88, d: 0.87, limb: 0.87, h: 0.958, belly: 0.00, thigh: 0.88, pad: 0.22 },
  CB:       { w: 0.91, d: 0.89, limb: 0.91, h: 0.986, belly: 0.00, thigh: 0.92, pad: 0.25 },
  NB:       { w: 0.89, d: 0.88, limb: 0.89, h: 0.958, belly: 0.00, thigh: 0.91, pad: 0.24 },
  FS:       { w: 0.95, d: 0.94, limb: 0.95, h: 0.992, belly: 0.04, thigh: 0.97, pad: 0.32 },
  SS:       { w: 1.00, d: 1.00, limb: 1.02, h: 1.016, belly: 0.14, thigh: 1.06, pad: 0.42 },
};

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const round3 = (v) => Math.round(v * 1000) / 1000;

// Which groups can roll tall, heavy, or compact outliers inside their group.
const HEAVY_GROUPS = new Set(["OT", "OG", "C", "NT", "DT3", "FB_JUMBO", "FB", "RB", "TE", "LB", "EDGE"]);
const COMPACT_GROUPS = new Set(["WR", "WR_SLOT", "CB", "NB", "RB", "LB_WILL", "FS"]);

// Eight natural skin tones, deep brown through warm tan/olive to fair.
export const SKIN = [
  "#4b2d1e",
  "#5e3a26",
  "#734930",
  "#8d5b3c",
  "#a97550",
  "#c5926e",
  "#d7ab86",
  "#e5be9c",
];

// Position-group skin-tone weights (every tone remains possible at every
// position; shares reflect the NFL game-tape study, Section 2.14).
const SKIN_WEIGHTS = {
  skill: [0.18, 0.22, 0.20, 0.13, 0.08, 0.07, 0.07, 0.05], // CB, NB, RB, WR, EDGE (~81% deep-to-med brown)
  front: [0.14, 0.17, 0.16, 0.11, 0.09, 0.12, 0.12, 0.09], // DT, NT, LB, FS, SS (~67% deep-to-med brown)
  line:  [0.06, 0.09, 0.09, 0.09, 0.09, 0.16, 0.22, 0.20], // OT, OG, C, TE, QB, FB (~58% tan/olive/light)
};
const SKILL_SKIN = new Set(["CB", "NB", "RB", "WR", "WR_X", "WR_SLOT", "EDGE"]);
const LINE_SKIN = new Set(["OT", "OG", "C", "TE", "TE_MOVE", "QB", "FB", "FB_JUMBO"]);

export function pickSkin(seedKey, group) {
  const weights = SKILL_SKIN.has(group) ? SKIN_WEIGHTS.skill : LINE_SKIN.has(group) ? SKIN_WEIGHTS.line : SKIN_WEIGHTS.front;
  const u = traitUnit(seedKey, 211);
  let acc = 0;
  for (let i = 0; i < weights.length; i++) {
    acc += weights[i];
    if (u < acc) return i;
  }
  return weights.length - 1;
}

const WHITE_GEAR = "#f0efe9";
const BLACK_GEAR = "#1a1c21";
const TAPE_WHITE = "#ece9df";
const TAPE_BLACK = "#1c1e24";

function hexLum(hex) {
  const n = parseInt(String(hex || "#808080").replace("#", ""), 16);
  if (!Number.isFinite(n)) return 0.5;
  return (((n >> 16) & 255) * 0.299 + ((n >> 8) & 255) * 0.587 + (n & 255) * 0.114) / 255;
}

function isSkinLikeTan(hex) {
  const n = parseInt(String(hex || "").replace("#", ""), 16);
  if (!Number.isFinite(n)) return false;
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const sat = max > 0 ? (max - min) / max : 0;
  // Warm khaki / champagne gold (e.g. #B3995D, #D3BC8D) reads like bare skin on cleats.
  return r > g && g > b && r - b >= 28 && r - g <= 55 && sat >= 0.2 && sat <= 0.56 && max >= 150 && max <= 228;
}

function pickCleatAccent(uni, fallback) {
  for (const c of [uni.socks, uni.jersey, uni.stripe, uni.trim]) {
    if (!c || isSkinLikeTan(c)) continue;
    const l = hexLum(c);
    if (l > 0.12 && l < 0.86) return c;
  }
  return isSkinLikeTan(fallback) ? "#16181c" : fallback;
}

function pickTeamAccent(uni) {
  // Prefer a bright/distinct team accent color over plain white or near-black.
  for (const c of [uni.trim, uni.stripe, uni.socks, uni.jersey]) {
    if (!c) continue;
    const l = hexLum(c);
    if (l > 0.14 && l < 0.86) return c;
  }
  return uni.trim || uni.socks || WHITE_GEAR;
}

// Per-team NFL sock style (Rule 5-4-3-Item 6): ~62% classic two-tone
// (crisp white lower calf + team color upper calf) vs ~38% solid full tights.
export function teamTwoToneSocks(uni) {
  if (!uni || !uni.socks || uni.socks === uni.pants) return false;
  // White socks have no contrast with a white lower half.
  if (hexLum(uni.socks) > 0.82) return false;
  const key = uni.team || `${uni.socks}|${uni.pants || ""}|${uni.trim || ""}`;
  return traitUnit(key, 223) < 0.66;
}

const TRENCH_GROUPS = new Set(["OT", "OG", "C", "NT", "DT3", "FB_JUMBO", "FB"]);
const SKILL_GLOVE_GROUPS = new Set(["WR", "WR_X", "WR_SLOT", "CB", "NB", "FS", "SS", "RB", "TE", "TE_MOVE", "LB", "LB_WILL", "EDGE"]);

// Per-player dress seeded from team + player slot id (+ game cold flag and
// team uniform palette): sleeves, gloves, wrist tape, two-tone socks, ankle
// spatting, cleat colour, and position-weighted skin tone.
export function dressOf(p, uni = {}, opts = {}) {
  const teamRef = opts.team ?? uni;
  const seedKey = playerSeed(p, teamRef);
  const group = subPositionOf(p, teamRef);
  const cold = !!opts.cold;
  const skinIdx = pickSkin(seedKey, group);
  const skin = uni.skin || SKIN[skinIdx];

  // Coaches, chain crew, and ghosts supply explicit shoe/skin overrides and
  // keep their non-player dress untouched.
  if (uni.skin || uni.shoe) {
    const glove = uni.glove || skin;
    return {
      group,
      skinIdx,
      skin,
      sleeveStyle: "none",
      sleeveL: "none",
      sleeveR: "none",
      sleeveColor: WHITE_GEAR,
      gloveL: glove,
      gloveR: glove,
      tapeL: uni.skin ? uni.skin : TAPE_WHITE,
      tapeR: uni.skin ? uni.skin : TAPE_WHITE,
      twoToneSock: false,
      sockSplit: 0.52,
      spat: false,
      spatColor: WHITE_GEAR,
      cleat: uni.shoe || "#16181c",
    };
  }

  const accent = pickTeamAccent(uni);
  const teamDark = uni.socks && hexLum(uni.socks) < 0.78 ? uni.socks : BLACK_GEAR;

  // Sleeves (climate-weighted, monotonically warmer in cold/night games, still
  // mixed inside every unit).
  const sRoll = traitUnit(seedKey, 227);
  const sSide = traitUnit(seedKey, 229) < 0.5 ? "left" : "right";
  let sleeveStyle = "none";
  if (group === "QB") {
    // QBs never sleeve only the throwing (right) arm; 3/4 sleeves are QB-only.
    if (cold) sleeveStyle = sRoll < 0.44 ? "both_full" : sRoll < 0.72 ? "qb_3quarter" : sRoll < 0.88 ? "left_full" : "none";
    else sleeveStyle = sRoll < 0.14 ? "both_full" : sRoll < 0.48 ? "qb_3quarter" : sRoll < 0.72 ? "left_full" : "none";
  } else if (TRENCH_GROUPS.has(group)) {
    // OL/DL/FB skew toward bare arms & elbow sleeves/pads even in cold weather.
    if (cold) sleeveStyle = sRoll < 0.34 ? "both_full" : sRoll < 0.44 ? `${sSide}_full` : sRoll < 0.56 ? "both_elbow" : sRoll < 0.66 ? `${sSide}_elbow` : "none";
    else sleeveStyle = sRoll < 0.14 ? "both_full" : sRoll < 0.24 ? `${sSide}_full` : sRoll < 0.34 ? "both_elbow" : sRoll < 0.46 ? `${sSide}_elbow` : "none";
  } else {
    // Skill, LB, EDGE, DB: high variety including single-arm asymmetry.
    if (cold) sleeveStyle = sRoll < 0.46 ? "both_full" : sRoll < 0.62 ? `${sSide}_full` : sRoll < 0.70 ? `${sSide}_elbow` : sRoll < 0.76 ? "bicep_band" : "none";
    else sleeveStyle = sRoll < 0.18 ? "both_full" : sRoll < 0.38 ? `${sSide}_full` : sRoll < 0.46 ? `${sSide}_elbow` : sRoll < 0.54 ? "bicep_band" : "none";
  }
  const armPart = (side) => {
    if (sleeveStyle === "both_full") return "full";
    if (sleeveStyle === "left_full") return side === 0 ? "full" : "none";
    if (sleeveStyle === "right_full") return side === 1 ? "full" : "none";
    if (sleeveStyle === "both_elbow") return "elbow";
    if (sleeveStyle === "left_elbow") return side === 0 ? "elbow" : "none";
    if (sleeveStyle === "right_elbow") return side === 1 ? "elbow" : "none";
    if (sleeveStyle === "qb_3quarter") return "three_quarter";
    if (sleeveStyle === "bicep_band") return "bicep";
    return "none";
  };
  const sleeveL = armPart(0);
  const sleeveR = armPart(1);
  const scRoll = traitUnit(seedKey, 233);
  const sleeveColor = scRoll < 0.46 ? WHITE_GEAR : scRoll < 0.76 ? BLACK_GEAR : teamDark;

  // Gloves (~96% skill/LB/DB/EDGE, ~88% OL/DL/FB, ~58% C bare snapping hand,
  // bare throwing hand on QB).
  const gRoll = traitUnit(seedKey, 239);
  const gcRoll = traitUnit(seedKey, 241);
  const gloveColor = uni.glove || (gcRoll < 0.46 ? WHITE_GEAR : gcRoll < 0.80 ? BLACK_GEAR : accent);
  let gloveL = null;
  let gloveR = null;
  if (group === "QB") {
    gloveL = cold && gRoll < 0.22 ? gloveColor : null;
    gloveR = null;
  } else if (group === "C") {
    gloveL = gRoll < 0.92 ? gloveColor : null;
    gloveR = gRoll < 0.42 ? gloveColor : null;
  } else if (TRENCH_GROUPS.has(group)) {
    if (gRoll < 0.88) gloveL = gloveR = gloveColor;
  } else if (SKILL_GLOVE_GROUPS.has(group)) {
    if (gRoll < 0.96) gloveL = gloveR = gloveColor;
  } else if (gRoll < 0.90) {
    gloveL = gloveR = gloveColor;
  }

  // Wrist tape: white tape, black tape, sleeve continuation, or untaped bare wrist.
  const tRoll = traitUnit(seedKey, 251);
  const wristFor = (arm) => {
    if (arm === "full") return tRoll < 0.48 ? sleeveColor : tRoll < 0.84 ? TAPE_WHITE : TAPE_BLACK;
    if (group === "QB" || TRENCH_GROUPS.has(group)) return tRoll < 0.78 ? TAPE_WHITE : tRoll < 0.92 ? TAPE_BLACK : null;
    return tRoll < 0.60 ? TAPE_WHITE : tRoll < 0.76 ? TAPE_BLACK : null;
  };
  const tapeL = wristFor(sleeveL);
  const tapeR = wristFor(sleeveR);

  // Two-tone socks vs solid tights (team-wide) + per-player calf split height.
  const twoToneSock = teamTwoToneSocks(uni);
  const sockSplit = round3(0.46 + traitUnit(seedKey, 257) * 0.12);

  // Ankle spatting (~34% on linemen & FB, ~14% on TE/EDGE/LB/RB).
  const spRoll = traitUnit(seedKey, 263);
  const spat = TRENCH_GROUPS.has(group) ? spRoll < 0.34 : (group === "TE" || group === "TE_MOVE" || group === "EDGE" || group === "LB" || group === "LB_WILL" || group === "RB") ? spRoll < 0.14 : false;
  const spatColor = traitUnit(seedKey, 269) < 0.76 ? WHITE_GEAR : BLACK_GEAR;

  // Cleats (~48% white, ~32% black, ~20% vivid non-tan team accent, mixed inside every unit).
  const clRoll = traitUnit(seedKey, 271);
  const cleatAccent = pickCleatAccent(uni, accent);
  const cleat = clRoll < 0.48 ? WHITE_GEAR : clRoll < 0.80 ? "#16181c" : cleatAccent;

  return {
    group,
    skinIdx,
    skin,
    sleeveStyle,
    sleeveL,
    sleeveR,
    sleeveColor,
    gloveL,
    gloveR,
    tapeL,
    tapeR,
    twoToneSock,
    sockSplit,
    spat,
    spatColor,
    cleat,
  };
}

const HAIR_COLORS = ["#14100d", "#1f1610", "#2b1e15", "#3b2a1c", "#111113"];
const OPEN_MASK_GROUPS = new Set(["QB", "WR", "WR_X", "WR_SLOT", "CB", "NB", "FS", "SS"]);
const HEAVY_MASK_GROUPS = new Set(["OT", "OG", "C", "NT", "DT3", "FB_JUMBO"]);
const OL_GROUPS = new Set(["OT", "OG", "C"]);
const BACKPLATE_HIGH = new Set(["WR", "WR_X", "WR_SLOT", "RB"]);
const BACKPLATE_MID = new Set(["CB", "NB", "FS", "SS"]);
const BACKPLATE_LOW = new Set(["LB", "LB_WILL", "TE", "TE_MOVE"]);

// Per-player body & helmet gear seeded from team + player slot id (+ uniform
// & cold flag): 3 facemask cages, chinstraps, clear visors, hair below helmet,
// towels, linemen's knee braces, exposed back plates, and QB wristband (+ cold
// hand warmer).
export function gearOf(p, uni = {}, opts = {}) {
  const teamRef = opts.team ?? uni;
  const seedKey = playerSeed(p, teamRef);
  const group = subPositionOf(p, teamRef);
  const cold = !!opts.cold;

  // Coaches, chain crew, and ghosts wear no player gear.
  if (uni.skin || uni.shoe) {
    return {
      group,
      mask: "medium",
      chinstrap: false,
      visor: false,
      hair: null,
      towel: null,
      braces: [false, false],
      backPlate: null,
      wristband: null,
      handWarmer: null,
    };
  }

  const accent = pickTeamAccent(uni);
  const mask = OPEN_MASK_GROUPS.has(group) ? "open" : HEAVY_MASK_GROUPS.has(group) ? "heavy" : "medium";
  const chinstrap = true;

  // Clear visors: ~28% skill/DB/LB, ~16% TE/EDGE/DT3, ~8% NT/FB, none on QB/OL.
  const vRoll = traitUnit(seedKey, 307);
  let visor = false;
  if (group === "RB" || group === "WR" || group === "WR_X" || group === "WR_SLOT" || group === "CB" || group === "NB" || group === "FS" || group === "SS" || group === "LB" || group === "LB_WILL") {
    visor = vRoll < 0.28;
  } else if (group === "TE" || group === "TE_MOVE" || group === "EDGE" || group === "DT3") {
    visor = vRoll < 0.16;
  } else if (group === "NT" || group === "FB" || group === "FB_JUMBO") {
    visor = vRoll < 0.08;
  }

  // Hair spilling below rear helmet rim (~34% non-OL/non-QB, ~6% OL/QB).
  const hRoll = traitUnit(seedKey, 311);
  const hRate = OL_GROUPS.has(group) || group === "QB" ? 0.06 : 0.34;
  const hair = hRoll < hRate ? { style: traitUnit(seedKey, 313) < 0.65 ? "dreads" : "tuft", color: HAIR_COLORS[traitHash(seedKey, 317) % HAIR_COLORS.length] } : null;

  // White NFL towels (Rule 5-4-6-Item 4).
  const twRoll = traitUnit(seedKey, 331);
  const twRate = group === "QB" ? 0.85 : group === "RB" ? 0.52 : (group === "WR" || group === "WR_X" || group === "WR_SLOT" || group === "CB" || group === "NB" || group === "FS" || group === "SS" || group === "LB" || group === "LB_WILL" || group === "C") ? 0.36 : 0.12;
  let towel = null;
  if (twRoll < twRate) {
    const sp = traitUnit(seedKey, 337);
    const spot = group === "QB" ? (sp < 0.65 ? "front" : sp < 0.83 ? "left" : "right") : sp < 0.48 ? "rear" : sp < 0.74 ? "left" : "right";
    towel = { spot, color: "#f3f3ee" };
  }

  // Hinged knee braces: ~88% of starting OL (bilateral or single knee),
  // ~28% of DT/NT, ~12% of FB/TE/QB.
  const brRoll = traitUnit(seedKey, 347);
  const brSide = traitUnit(seedKey, 349) < 0.5 ? 0 : 1;
  let braces = [false, false];
  if (OL_GROUPS.has(group)) {
    if (brRoll < 0.58) braces = [true, true];
    else if (brRoll < 0.88) braces = brSide === 0 ? [true, false] : [false, true];
  } else if (group === "DT3" || group === "NT") {
    if (brRoll < 0.12) braces = [true, true];
    else if (brRoll < 0.30) braces = brSide === 0 ? [true, false] : [false, true];
  } else if (group === "FB" || group === "FB_JUMBO" || group === "TE" || group === "TE_MOVE" || group === "QB") {
    if (brRoll < 0.12) braces = brSide === 0 ? [true, false] : [false, true];
  }

  // Exposed hard back plates peeking below the rear jersey hem.
  const bpRoll = traitUnit(seedKey, 353);
  const bpRate = BACKPLATE_HIGH.has(group) ? 0.34 : BACKPLATE_MID.has(group) ? 0.20 : BACKPLATE_LOW.has(group) ? 0.10 : 0;
  let backPlate = null;
  if (bpRoll < bpRate) {
    const bc = traitUnit(seedKey, 359);
    backPlate = { color: bc < 0.45 ? WHITE_GEAR : bc < 0.78 ? BLACK_GEAR : accent };
  }

  // Quarterback's play-call wristband on the non-throwing (left) forearm,
  // plus a waist hand-warmer pouch in cold/night games.
  const wristband = group === "QB" ? { color: traitUnit(seedKey, 367) < 0.65 ? WHITE_GEAR : accent } : null;
  const handWarmer = group === "QB" && cold ? { color: BLACK_GEAR } : null;

  return {
    group,
    mask,
    chinstrap,
    visor,
    hair,
    towel,
    braces,
    backPlate,
    wristband,
    handWarmer,
  };
}

function parseHexRGB(hex) {
  const s = String(hex || "").replace("#", "");
  if (s.length !== 6) return [128, 128, 128];
  const n = parseInt(s, 16);
  if (!Number.isFinite(n)) return [128, 128, 128];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function toHexRGB(r, g, b) {
  const c = (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0");
  return `#${c(r)}${c(g)}${c(b)}`;
}

// WCAG 2.1 relative luminance (0..1) and contrast ratio (1..21).
export function relativeLuminance(hex) {
  const [r, g, b] = parseHexRGB(hex);
  const lin = (v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

export function contrastRatio(hexA, hexB) {
  const a = relativeLuminance(hexA);
  const b = relativeLuminance(hexB);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

function darkenToContrast(jersey, color, target) {
  const [r, g, b] = parseHexRGB(color);
  let lo = 0;
  let hi = 1;
  let best = "#101820";
  for (let i = 0; i < 12; i++) {
    const mid = (lo + hi) * 0.5;
    const cand = toHexRGB(r * mid, g * mid, b * mid);
    if (contrastRatio(jersey, cand) >= target) {
      best = cand;
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return best;
}

// Resolve readable jersey number fill, outline, and outline weight for any
// team uniform so digits stay crisp on dark, mid-tone, and white jerseys in
// sun, dusk, night, rain, and snow.
export function numberColorsFor(uni) {
  const jersey = (uni && uni.jersey) || "#111111";
  const rawNum = (uni && uni.number) || "#ffffff";
  const rawOut = uni && uni.outline ? uni.outline : null;
  const jLum = relativeLuminance(jersey);

  let fill = rawNum;
  let outline = rawOut;
  let cr = contrastRatio(jersey, fill);

  if (jLum < 0.12) {
    if (cr < 7.5) {
      if (rawOut && contrastRatio(jersey, rawOut) >= 7.5) {
        fill = rawOut;
        outline = rawNum;
        cr = contrastRatio(jersey, fill);
      } else if (contrastRatio(jersey, "#ffffff") > cr + 0.05) {
        fill = "#ffffff";
        outline = rawNum;
        cr = contrastRatio(jersey, fill);
      }
    }
  } else if (jLum > 0.65) {
    if (cr < 7.0) {
      if (rawOut && relativeLuminance(rawNum) > 0.18 && contrastRatio(jersey, rawOut) >= 12.0) {
        fill = rawOut;
        outline = rawNum;
      } else {
        fill = darkenToContrast(jersey, rawNum, 7.2);
      }
      cr = contrastRatio(jersey, fill);
    }
  } else {
    const whiteCr = contrastRatio(jersey, "#ffffff");
    if (relativeLuminance(rawNum) < 0.08) {
      const darkCand = darkenToContrast(jersey, rawNum, Math.min(5.2, contrastRatio(jersey, "#08121e")));
      const darkCr = contrastRatio(jersey, darkCand);
      if (darkCr > cr + 0.15 && darkCr >= whiteCr) {
        fill = darkCand;
        outline = "#ffffff";
        cr = darkCr;
      }
    } else if (cr < whiteCr) {
      fill = "#ffffff";
      cr = whiteCr;
    }
  }

  const same = (a, b) => a && b && String(a).toLowerCase() === String(b).toLowerCase();
  if (!outline || same(outline, jersey) || same(outline, fill)) outline = null;

  let outlineWeight = 0.075;
  if (cr < 7.0) {
    const wantDark = relativeLuminance(fill) > 0.4;
    if (!outline || contrastRatio(fill, outline) < 9.0) {
      outline = wantDark ? "#101820" : "#ffffff";
    }
    outlineWeight = 0.115;
  } else if (jLum < 0.12) {
    outlineWeight = 0.055;
  } else if (outline && contrastRatio(jersey, outline) < 1.35 && contrastRatio(fill, outline) < 2.5) {
    outline = null;
  }

  return { fill, outline, outlineWeight };
}

export function buildOf(p, teamOrUni) {
  const seedKey = playerSeed(p, teamOrUni);
  const group = subPositionOf(p, teamOrUni);
  const base = BUILD_GROUPS[group] || BUILD_GROUPS.WR;
  const h = hashId(seedKey);

  // Keep the quarterback's build fixed at the baseline eye height (h = 1.02)
  // so the first-person camera's eye height stays constant across all teams.
  if (group === "QB") {
    return {
      w: base.w,
      d: base.d,
      limb: base.limb,
      h: base.h,
      belly: base.belly,
      thigh: base.thigh,
      pad: base.pad,
      skin: pickSkin(seedKey, group),
      seed: h,
      group,
      outlier: "",
    };
  }

  // Continuous intra-group spread: height ±3.5% (~±2.5 in), bulk ±6.5%.
  const hSpread = traitSpread(seedKey, 101, 103) * 0.035;
  const bulkSpread = traitSpread(seedKey, 107, 109) * 0.065;
  const limbSpread = traitSpread(seedKey, 113, 127) * 0.045;

  // Occasional tall, heavy, or compact outlier (~22% of players overall).
  const roll = traitUnit(seedKey, 131);
  let outlier = "";
  let dh = 0;
  let db = 0;
  let dBelly = 0;
  let dThigh = 0;
  if (roll < 0.10) {
    outlier = "tall";
    dh = 0.028 + traitUnit(seedKey, 137) * 0.012;
    db = -0.015;
  } else if (roll < 0.19 && HEAVY_GROUPS.has(group)) {
    outlier = "heavy";
    db = 0.055 + traitUnit(seedKey, 139) * 0.025;
    dBelly = 0.14;
    dThigh = 0.07;
  } else if (roll >= 0.93 && COMPACT_GROUPS.has(group)) {
    outlier = "compact";
    dh = -0.024 - traitUnit(seedKey, 149) * 0.01;
    db = -0.025;
  }

  const bulk = 1 + bulkSpread + db;
  const w = round3(clamp(base.w * bulk, 0.84, 1.33));
  const d = round3(clamp(base.d * bulk, 0.83, 1.43));
  const limb = round3(clamp(base.limb * (1 + bulkSpread * 0.65 + limbSpread + db * 0.6), 0.83, 1.32));
  const thigh = round3(clamp(base.thigh * (1 + bulkSpread * 0.75 + dThigh), 0.84, 1.46));
  const belly = round3(clamp(base.belly + bulkSpread * (base.belly > 0.4 ? 1.4 : 0.45) + dBelly, 0, 1.24));
  const pad = round3(clamp(base.pad * (1 + bulkSpread * 0.3), 0.16, 1.05));
  const height = round3(clamp(base.h * (1 + hSpread + dh), 0.925, 1.115));

  return {
    w,
    d,
    limb,
    h: height,
    belly,
    thigh,
    pad,
    skin: pickSkin(seedKey, group),
    seed: h,
    group,
    outlier,
  };
}
