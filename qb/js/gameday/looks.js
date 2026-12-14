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
      skin: h % 6,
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
    skin: h % 6,
    seed: h,
    group,
    outlier,
  };
}
