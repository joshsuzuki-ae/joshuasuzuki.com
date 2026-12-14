import { CENTER_X, FIELD_WIDTH, HASH_LEFT, HASH_RIGHT, NUMBERS_LEFT, NUMBERS_RIGHT } from "./field.js";
import { clamp } from "./geom.js";
import { FORMATIONS, CONCEPTS } from "./offense.js";
import { CONCEPT_VALUE } from "./concept-beats.js";

// Coverage calls. `family` is the post-snap truth the grader and the reads key
// on. `shell` is the honest pre-snap look; the defense may show another one
// (disguise). Assignments are by defender role; `S`/`W` mean strong/weak side.
export const COVERAGES = {
  cover0: {
    name: "Cover 0",
    family: "C0",
    shell: "0",
    pressure: true,
    roles: { LCB: { t: "man", target: "L1" }, RCB: { t: "man", target: "R1" }, NB: { t: "man", target: "S2" }, SS: { t: "man", target: "W2" }, FS: { t: "man", target: "S3" }, MIKE: { t: "rush", gap: "A" }, WILL: { t: "man", target: "RB", hug: true }, SAM: { t: "rush", gap: "C" } },
    blurb: "Zero help deep. Everyone is manned up and six or more come. The ball has to come out now.",
  },
  cover1: {
    name: "Cover 1",
    family: "C1",
    shell: "1",
    roles: { LCB: { t: "man", target: "L1" }, RCB: { t: "man", target: "R1" }, NB: { t: "man", target: "S2" }, SS: { t: "man", target: "W2" }, FS: { t: "zone", zone: "deepMiddle" }, MIKE: { t: "zone", zone: "robber" }, WILL: { t: "man", target: "RB", hug: true }, SAM: { t: "man", target: "S3" } },
    blurb: "Man-free: man across the board, one safety in the post and a robber sitting in the middle at 10 to 12 yards.",
  },
  cover1Blitz: {
    name: "Cover 1 Blitz",
    family: "C1",
    shell: "1",
    pressure: true,
    roles: { LCB: { t: "man", target: "L1" }, RCB: { t: "man", target: "R1" }, NB: { t: "man", target: "S2" }, SS: { t: "man", target: "W2" }, FS: { t: "zone", zone: "deepMiddle" }, MIKE: { t: "rush", gap: "A" }, WILL: { t: "man", target: "RB", hug: true }, SAM: { t: "man", target: "S3" } },
    blurb: "Man-free with the Mike blitzing the A-gap: five come, one safety deep.",
  },
  cover2: {
    name: "Cover 2",
    family: "C2",
    shell: "2",
    roles: { LCB: { t: "zone", zone: "flatL" }, RCB: { t: "zone", zone: "flatR" }, FS: { t: "zone", zone: "halfW" }, SS: { t: "zone", zone: "halfS" }, NB: { t: "zone", zone: "curlS" }, MIKE: { t: "zone", zone: "hookMid" }, WILL: { t: "zone", zone: "curlW" }, SAM: { t: "zone", zone: "curlS" } },
    blurb: "Two deep halves, the corners squat in the flats. The hole is the sideline between the corner and the safety.",
  },
  tampa2: {
    name: "Tampa 2",
    family: "C2",
    shell: "2",
    roles: { LCB: { t: "zone", zone: "flatL" }, RCB: { t: "zone", zone: "flatR" }, FS: { t: "zone", zone: "halfW" }, SS: { t: "zone", zone: "halfS" }, NB: { t: "zone", zone: "curlS" }, MIKE: { t: "zone", zone: "pole" }, WILL: { t: "zone", zone: "curlW" }, SAM: { t: "zone", zone: "curlS" } },
    blurb: "Cover 2 with the Mike running the deep middle. The seams are closed; the dig in front of him is not.",
  },
  twoMan: {
    name: "2-Man",
    family: "C2",
    shell: "2",
    roles: { LCB: { t: "man", target: "L1", trail: true }, RCB: { t: "man", target: "R1", trail: true }, NB: { t: "man", target: "S2", trail: true }, FS: { t: "zone", zone: "halfW" }, SS: { t: "zone", zone: "halfS" }, MIKE: { t: "man", target: "W2" }, WILL: { t: "man", target: "RB", hug: true }, SAM: { t: "man", target: "S3" } },
    blurb: "Man underneath with trail technique and two safeties over the top. Underneath breaks are covered; get the ball out wide or run them off.",
  },
  cover3: {
    name: "Cover 3 Sky",
    family: "C3",
    shell: "1",
    roles: { LCB: { t: "zone", zone: "thirdL" }, RCB: { t: "zone", zone: "thirdR" }, FS: { t: "zone", zone: "thirdM" }, NB: { t: "zone", zone: "curlFlatS" }, SS: { t: "zone", zone: "hookS" }, MIKE: { t: "zone", zone: "hookW" }, WILL: { t: "zone", zone: "curlFlatW" }, SAM: { t: "zone", zone: "curlFlatS" } },
    blurb: "Three deep, four under. The seams and the curl-flat window are where it breaks.",
  },
  cover4: {
    name: "Quarters",
    family: "C4",
    shell: "2",
    roles: { LCB: { t: "zone", zone: "quarterL" }, RCB: { t: "zone", zone: "quarterR" }, FS: { t: "zone", zone: "quarterWI" }, SS: { t: "zone", zone: "quarterSI" }, NB: { t: "zone", zone: "curlFlatS" }, MIKE: { t: "zone", zone: "hookMid" }, WILL: { t: "zone", zone: "curlFlatW" }, SAM: { t: "zone", zone: "curlFlatS" } },
    blurb: "Four deep, pattern-matching. Verticals get carried; the flats and the checkdown are open.",
  },
  cover6: {
    name: "Cover 6",
    family: "C6",
    shell: "2",
    roles: { LCB: { t: "zone", zone: "flatW_C" }, RCB: { t: "zone", zone: "quarterS_C" }, FS: { t: "zone", zone: "halfW" }, SS: { t: "zone", zone: "quarterSI" }, NB: { t: "zone", zone: "curlFlatS" }, MIKE: { t: "zone", zone: "hookMid" }, WILL: { t: "zone", zone: "curlW" }, SAM: { t: "zone", zone: "curlFlatS" } },
    blurb: "Quarters to the strength, Cover 2 to the weak side. Read it side by side.",
  },
  cover3Match: {
    name: "Cover 3 Match",
    family: "C3",
    shell: "1",
    roles: { LCB: { t: "zone", zone: "thirdL" }, RCB: { t: "zone", zone: "thirdR" }, FS: { t: "zone", zone: "thirdM" }, NB: { t: "zone", zone: "seamFlatS" }, SS: { t: "zone", zone: "hookS" }, MIKE: { t: "zone", zone: "hookW" }, WILL: { t: "zone", zone: "seamFlatW" }, SAM: { t: "zone", zone: "seamFlatS" } },
    blurb: "Cover 3 that plays like man: the curl-flat defenders carry #2 vertical, so the seams close. The flat and the dig under the hooks open up.",
  },
  palms: {
    name: "Palms (Cover 9)",
    family: "C4",
    shell: "2",
    roles: { LCB: { t: "zone", zone: "palmsL" }, RCB: { t: "zone", zone: "palmsR" }, FS: { t: "zone", zone: "quarterWI" }, SS: { t: "zone", zone: "quarterSI" }, NB: { t: "zone", zone: "curlS" }, MIKE: { t: "zone", zone: "hookMid" }, WILL: { t: "zone", zone: "curlW" }, SAM: { t: "zone", zone: "curlS" } },
    blurb: "Two-read: if #2 goes out to the flat fast, the corner drives on him and the safety takes #1 deep. A quick out by the slot is a trap; #1 on a curl or dig is open behind.",
  },
  cover1Dog: {
    name: "Cover 1 Dog",
    family: "C1",
    shell: "1",
    pressure: true,
    roles: { LCB: { t: "man", target: "L1" }, RCB: { t: "man", target: "R1" }, NB: { t: "man", target: "S2" }, SS: { t: "man", target: "W2" }, FS: { t: "zone", zone: "deepMiddle" }, MIKE: { t: "rush", gap: "A" }, WILL: { t: "rush", gap: "A" }, SAM: { t: "man", target: "S3" } },
    blurb: "Double A-gap pressure: both linebackers come, man everywhere with one safety deep. Six rushers; the back can't block both. Hot throw now.",
  },
  fireZone: {
    name: "Fire Zone",
    family: "FZ",
    shell: "1",
    pressure: true,
    roles: { LCB: { t: "zone", zone: "thirdL" }, RCB: { t: "zone", zone: "thirdR" }, FS: { t: "zone", zone: "thirdM" }, SS: { t: "zone", zone: "seamFlatS" }, NB: { t: "rush", gap: "edgeS" }, MIKE: { t: "zone", zone: "hookMid" }, WILL: { t: "rush", gap: "B" }, SAM: { t: "rush", gap: "edgeS" }, EDGE_W: { t: "zone", zone: "seamFlatW" } },
    blurb: "Five-man zone pressure: a lineman drops into the short zone, three deep, three under. The hot throw is behind the blitzer.",
  },
  simPressure: {
    name: "Sim Pressure",
    family: "C3",
    shell: "0",
    pressure: false,
    fake: true,
    roles: { LCB: { t: "zone", zone: "thirdL" }, RCB: { t: "zone", zone: "thirdR" }, FS: { t: "zone", zone: "thirdM" }, SS: { t: "zone", zone: "curlFlatW" }, NB: { t: "zone", zone: "curlFlatS" }, MIKE: { t: "rush", gap: "A" }, WILL: { t: "zone", zone: "hookS" }, SAM: { t: "zone", zone: "curlFlatS" }, EDGE_W: { t: "zone", zone: "hookW" } },
    blurb: "Creeper: they showed six at the line but only four rushed, one of them a linebacker, and a lineman dropped. Cover 3 behind it.",
  },
};

export const FAMILY_NAMES = { C0: "Cover 0", C1: "Cover 1", C2: "Cover 2", C3: "Cover 3", C4: "Cover 4", C6: "Cover 6", FZ: "Fire zone" };

const ELIGIBLE = new Set(["WR", "TE", "RB", "FB"]);

// Number receivers from the outside in on each side; backs in the backfield are "RB".
export function numberReceivers(offense, ballX) {
  const L = [];
  const R = [];
  const backs = [];
  for (const p of offense) {
    if (!ELIGIBLE.has(p.pos)) continue;
    const inBackfield = (p.pos === "RB" || p.pos === "FB") && Math.abs(p.x - ballX) < 3;
    if (inBackfield) backs.push(p);
    else if (p.x < ballX) L.push(p);
    else R.push(p);
  }
  L.sort((a, b) => a.x - b.x);
  R.sort((a, b) => b.x - a.x);
  const lenL = L.length;
  const lenR = R.length;
  let strong;
  if (lenL !== lenR) strong = lenR > lenL ? 1 : -1;
  else {
    const teR = R.some((p) => p.pos === "TE" && Math.abs(p.x - ballX) < 4.5);
    const teL = L.some((p) => p.pos === "TE" && Math.abs(p.x - ballX) < 4.5);
    if (teR !== teL) strong = teR ? 1 : -1;
    else strong = ballX <= CENTER_X ? 1 : -1; // to the field
  }
  const map = {};
  L.forEach((p, i) => (map[`L${i + 1}`] = p));
  R.forEach((p, i) => (map[`R${i + 1}`] = p));
  const S = strong > 0 ? R : L;
  const W = strong > 0 ? L : R;
  S.forEach((p, i) => (map[`S${i + 1}`] = p));
  W.forEach((p, i) => (map[`W${i + 1}`] = p));
  if (backs.length) map.RB = backs[backs.length - 1];
  if (backs.length > 1) map.FB = backs[0];
  return { map, strong, L, R, backs };
}

// Zone landmarks for this snap. Depths are from the LOS. Each zone has a box the
// defender guards and a drop landmark.
export function buildZones(ballX, strong) {
  const s = strong;
  const W = FIELD_WIDTH;
  const third = W / 3;
  const z = {
    thirdL: { kind: "deep", x0: 0, x1: third + 1, d0: 7, d1: 60, lx: 9.5, ld: 13 },
    thirdM: { kind: "deep", x0: third - 2, x1: 2 * third + 2, d0: 9, d1: 60, lx: CENTER_X, ld: 14 },
    thirdR: { kind: "deep", x0: 2 * third - 1, x1: W, d0: 7, d1: 60, lx: W - 9.5, ld: 13 },
    deepMiddle: { kind: "deep", x0: HASH_LEFT - 7, x1: HASH_RIGHT + 7, d0: 10, d1: 60, lx: CENTER_X, ld: 14 },
    pole: { kind: "deep", x0: HASH_LEFT - 2, x1: HASH_RIGHT + 2, d0: 10, d1: 30, lx: ballX, ld: 17 },
    robber: { kind: "under", x0: HASH_LEFT - 5, x1: HASH_RIGHT + 5, d0: 6, d1: 15, lx: ballX, ld: 10.5, robber: true },
    hookMid: { kind: "under", x0: ballX - 6, x1: ballX + 6, d0: 3, d1: 13, lx: ballX, ld: 8.5 },
    halfL: { kind: "deep", x0: 0, x1: CENTER_X + 2, d0: 9, d1: 60, lx: HASH_LEFT - 2, ld: 14 },
    halfR: { kind: "deep", x0: CENTER_X - 2, x1: W, d0: 9, d1: 60, lx: HASH_RIGHT + 2, ld: 14 },
    flatL: { kind: "under", x0: 0, x1: NUMBERS_LEFT + 4, d0: 0, d1: 11, lx: 8, ld: 5, flat: true },
    flatR: { kind: "under", x0: NUMBERS_RIGHT - 4, x1: W, d0: 0, d1: 11, lx: W - 8, ld: 5, flat: true },
    curlL: { kind: "under", x0: 6, x1: ballX - 1, d0: 3, d1: 14, lx: Math.min(NUMBERS_LEFT + 4, ballX - 5), ld: 9 },
    curlR: { kind: "under", x0: ballX + 1, x1: W - 6, d0: 3, d1: 14, lx: Math.max(NUMBERS_RIGHT - 4, ballX + 5), ld: 9 },
    curlFlatL: { kind: "under", x0: 0, x1: ballX - 3, d0: 0, d1: 13, lx: NUMBERS_LEFT + 1, ld: 8, flatCurl: true },
    curlFlatR: { kind: "under", x0: ballX + 3, x1: W, d0: 0, d1: 13, lx: NUMBERS_RIGHT - 1, ld: 8, flatCurl: true },
    hookL: { kind: "under", x0: ballX - 11, x1: ballX + 1, d0: 3, d1: 13, lx: ballX - 4.5, ld: 8 },
    hookR: { kind: "under", x0: ballX - 1, x1: ballX + 11, d0: 3, d1: 13, lx: ballX + 4.5, ld: 8 },
    seamFlatL: { kind: "under", x0: 0, x1: ballX - 2, d0: 0, d1: 14, lx: ballX - 8, ld: 7, seamFlat: true },
    seamFlatR: { kind: "under", x0: ballX + 2, x1: W, d0: 0, d1: 14, lx: ballX + 8, ld: 7, seamFlat: true },
    quarterL: { kind: "deep", x0: 0, x1: 15, d0: 6, d1: 60, lx: 9, ld: 11, quarter: "outside" },
    quarterR: { kind: "deep", x0: W - 15, x1: W, d0: 6, d1: 60, lx: W - 9, ld: 11, quarter: "outside" },
    palmsL: { kind: "deep", x0: 0, x1: 15, d0: 4, d1: 60, lx: 9, ld: 8, quarter: "outside", palms: true },
    palmsR: { kind: "deep", x0: W - 15, x1: W, d0: 4, d1: 60, lx: W - 9, ld: 8, quarter: "outside", palms: true },
    quarterLI: { kind: "deep", x0: 10, x1: CENTER_X + 2, d0: 7, d1: 60, lx: HASH_LEFT - 1, ld: 11, quarter: "inside" },
    quarterRI: { kind: "deep", x0: CENTER_X - 2, x1: W - 10, d0: 7, d1: 60, lx: HASH_RIGHT + 1, ld: 11, quarter: "inside" },
  };
  const pick = (base, side) => z[`${base}${side < 0 ? "L" : "R"}`];
  const aliases = {
    halfS: pick("half", s),
    halfW: pick("half", -s),
    curlS: pick("curl", s),
    curlW: pick("curl", -s),
    curlFlatS: pick("curlFlat", s),
    curlFlatW: pick("curlFlat", -s),
    hookS: pick("hook", s),
    hookW: pick("hook", -s),
    seamFlatS: pick("seamFlat", s),
    seamFlatW: pick("seamFlat", -s),
    quarterSI: s < 0 ? z.quarterLI : z.quarterRI,
    quarterWI: s < 0 ? z.quarterRI : z.quarterLI,
    quarterS_C: s < 0 ? z.quarterL : z.quarterR,
    flatW_C: s < 0 ? z.flatR : z.flatL,
  };
  return { ...z, ...aliases };
}

const ROLE_POS = { LE: "EDGE", RE: "EDGE", LDT: "DL", RDT: "DL", WILL: "LB", MIKE: "LB", SAM: "LB", NB: "CB", DIME: "S", LCB: "CB", RCB: "CB", FS: "S", SS: "S" };

export function defenseRoster(personnel) {
  const roles = ["LE", "LDT", "RDT", "RE", "LCB", "RCB", "FS", "SS", "MIKE"];
  if (personnel === "base") roles.push("WILL", "SAM");
  else if (personnel === "nickel") roles.push("WILL", "NB");
  else roles.push("NB", "DIME");
  return roles.map((r) => ({ role: r, pos: ROLE_POS[r] }));
}

// Resolve the call into concrete per-defender assignments for this formation.
export function assignCoverage(callKey, roster, numbering) {
  const call = COVERAGES[callKey];
  const strong = numbering.strong;
  const out = {};
  const edgeW = strong > 0 ? "LE" : "RE";
  for (const d of roster) {
    let a = call.roles[d.role];
    if (d.role === edgeW && call.roles.EDGE_W) a = call.roles.EDGE_W;
    if (d.role === "DIME") a = call.roles.SAM || call.roles.NB;
    if (!a) a = d.pos === "DL" || d.pos === "EDGE" ? { t: "rush", gap: "line" } : { t: "zone", zone: "hookMid" };
    out[d.role] = { ...a };
  }
  // Man targets that do not exist in this formation (no #3, no back) become
  // either a rush ("hug") or a robber.
  const used = new Set();
  const freed = [];
  let manned = 0;
  for (const role of Object.keys(out)) {
    const a = out[role];
    if (a.t !== "man") continue;
    manned++;
    let tgt = numbering.map[a.target];
    if (!tgt && a.target === "W2") tgt = numbering.map.S3;
    if (!tgt && a.target === "S3") tgt = numbering.map.W2 && !used.has(numbering.map.W2.id) ? numbering.map.W2 : null;
    if (tgt && used.has(tgt.id)) tgt = null;
    if (tgt) {
      a.targetId = tgt.id;
      used.add(tgt.id);
    } else {
      out[role] = call.pressure ? { t: "rush", gap: "B" } : { t: "zone", zone: "robber" };
      freed.push(role);
    }
  }
  // A man defense counts every eligible. A man the call has no name for (a
  // third receiver to a side with no Sam on the field, a back split out of an
  // empty set) is taken by a defender whose own man isn't there, or else by
  // the robber.
  if (manned >= 4) {
    const open = [...numbering.L, ...numbering.R, ...numbering.backs].filter((p) => !used.has(p.id));
    const robbers = Object.keys(out).filter((r) => out[r].t === "zone" && out[r].zone === "robber" && !freed.includes(r));
    for (const p of open) {
      const role = freed.shift() || robbers.shift();
      if (!role) break;
      out[role] = { t: "man", targetId: p.id, hug: true, pickup: true };
    }
  }
  return out;
}

// Pre-snap alignment for a defender given a shell look. `assign` is the true
// assignment; `shell` is what they show ("0", "1", "2").
const WALK_OUT = 4.5; // yards from the ball: a man split wider than this is out of the box

export function alignDefender(role, pos, shell, assign, numbering, ballX, los, press) {
  const s = numbering.strong;
  const m = numbering.map;
  const ol = (i) => ballX + (i - 2) * 1.3;
  const teS = (s > 0 ? numbering.R : numbering.L).find((p) => p.pos === "TE" && Math.abs(p.x - ballX) < 4.5);
  const teW = (s > 0 ? numbering.L : numbering.R).find((p) => p.pos === "TE" && Math.abs(p.x - ballX) < 4.5);
  const edgeOut = (side) => {
    const te = side === s ? teS : teW;
    return te ? te.x + side * 1.4 : ol(side < 0 ? 0 : 4) + side * 1.9;
  };
  switch (role) {
    case "LE":
      return { x: edgeOut(-1), y: los + 1.1 };
    case "RE":
      return { x: edgeOut(1), y: los + 1.1 };
    case "LDT":
      return { x: ol(1) - 0.6, y: los + 0.95 };
    case "RDT":
      return { x: ol(3) + 0.1, y: los + 0.95 };
    default:
      break;
  }
  const rec = (key) => m[key];
  const showPressure = shell === "0";
  // A safety or linebacker in man on a receiver split out of the box walks
  // out over him with inside leverage (corners and nickels already align on
  // their men): a man defense against a spread set shows where its men are.
  // A man picked up off the call does too.
  const walksOut = assign.t === "man" && (assign.pickup || role === "FS" || role === "SS" || role === "MIKE" || role === "WILL" || role === "SAM");
  if (walksOut) {
    const p = [...numbering.L, ...numbering.R, ...numbering.backs].find((q) => q.id === assign.targetId);
    if (p && Math.abs(p.x - ballX) > (assign.pickup ? 3 : WALK_OUT)) {
      const side = p.x < ballX ? -1 : 1;
      return { x: p.x - side * 1, y: los + (showPressure ? 2 : pos === "LB" ? 4.5 : 5) };
    }
  }
  if (role === "LCB" || role === "RCB") {
    const side = role === "LCB" ? -1 : 1;
    const r1 = rec(side < 0 ? "L1" : "R1");
    const rx = r1 ? r1.x : side < 0 ? NUMBERS_LEFT : NUMBERS_RIGHT;
    if (shell === "2" && assign.t === "zone" && assign.zone.startsWith("flat")) return { x: rx - side * -1.0, y: los + 4.5 };
    if (press || showPressure) return { x: rx - side * 0.7, y: los + 1.3 };
    // Trail technique starts tight on the inside hip.
    if (assign.t === "man" && assign.trail) return { x: rx - side * 1.0, y: los + 1.8 };
    if (assign.t === "man") return { x: rx - side * 0.9, y: los + 5.5 };
    return { x: rx + side * 0.6, y: los + 7 };
  }
  if (role === "NB" || role === "DIME") {
    const key = role === "NB" ? (s > 0 ? "R2" : "L2") : s > 0 ? "L2" : "R2";
    const r2 = rec(key) || rec(s > 0 ? "R1" : "L1");
    const side = role === "NB" ? s : -s;
    if (assign.t === "man") {
      const tgt = [...numbering.L, ...numbering.R, ...numbering.backs].find((q) => q.id === assign.targetId);
      if (tgt && Math.abs(tgt.x - ballX) <= 3) {
        return { x: ballX + side * 3.2, y: los + (showPressure ? 2.2 : 4.2) };
      }
      const manSide = tgt ? (tgt.x < ballX ? -1 : 1) : side;
      const manBase = tgt ? tgt.x : r2 ? r2.x : ballX + side * 7;
      return { x: manBase - manSide * (assign.trail ? 1.0 : 0.8), y: los + (showPressure || assign.trail ? 1.6 : 3.5) };
    }
    const base = r2 ? r2.x : ballX + side * 7;
    if (assign.t === "rush" && showPressure) return { x: base - side * 2.5, y: los + 2.2 };
    return { x: base - side * 1.8, y: los + 5 };
  }
  if (role === "FS" || role === "SS") {
    const strongSafety = role === "SS";
    const side = strongSafety ? s : -s;
    if (shell === "2") {
      const hx = side < 0 ? HASH_LEFT - 1.5 : HASH_RIGHT + 1.5;
      return { x: hx, y: los + 13 };
    }
    if (shell === "1") {
      if (!strongSafety) return { x: clamp(ballX + s * 1.5, HASH_LEFT, HASH_RIGHT), y: los + 14.5 };
      const r = rec(s > 0 ? "R2" : "L2") || teS;
      const bx = r ? (r.x + ballX) / 2 : ballX + s * 5;
      return { x: bx, y: los + 8 };
    }
    // Zero shell: both safeties walked down over the inside receivers.
    const r = rec(side > 0 ? "R2" : "L2") || rec(side > 0 ? "R1" : "L1");
    const bx = r ? r.x - side * 1 : ballX + side * 5;
    return { x: bx, y: los + 6 };
  }
  // Linebackers.
  const lbX = { MIKE: ballX + s * 0.6, WILL: ballX - s * 3.2, SAM: teS ? teS.x - s * 0.5 : ballX + s * 4 };
  let x = lbX[role] ?? ballX;
  let y = los + 4.6;
  if (assign.t === "rush" && showPressure) {
    x = role === "MIKE" ? ballX + s * 0.65 : role === "SAM" ? lbX.SAM : ballX - s * 1.95;
    y = los + 1.5;
  } else if (showPressure) {
    x = role === "MIKE" ? ballX + s * 0.65 : role === "SAM" ? lbX.SAM : ballX - s * 1.95;
    y = los + 1.7;
  }
  return { x, y };
}

// Play-action is only as good as the fake. What a run fake does to a defense
// that expects run this much (`runRead`, 0 to 1). At the engine's own run
// read (0.6) the rush and the boot end play as they always have.
export const FAKE_NEUTRAL = 0.6;
export function fakeRead(runRead) {
  const read = clamp(runRead ?? FAKE_NEUTRAL, 0, 1);
  return {
    // Rushers playing run read their blocks before they rush, so the fake
    // buys time. Rushers playing pass come off the ball past linemen who are
    // firing out to sell the run, and get home sooner than on a dropback.
    rushTime: clamp(1 + 0.5 * (read - FAKE_NEUTRAL), 0.75, 1.2),
    // The end the boot leaves unblocked: how often he stays home to contain.
    // The rest of the time he chases the fake down the line.
    contain: clamp(0.4 - 0.75 * (read - FAKE_NEUTRAL), 0.15, 0.8),
    // How far a linebacker steps up on the fake.
    linebacker: read,
    // A linebacker who stepped up has to find the ball before he adds on to
    // the rush when his back stays in: seconds after the fake.
    addOnDelay: 1.5 * read,
  };
}

// A screen needs the rush coming upfield and the second level dropping. What
// a screen runs into against a defense that expects run this much (`runRead`,
// 0 to 1). At the engine's own run read (0.6) it is as it always was.
export function screenRead(runRead) {
  const read = clamp(runRead ?? FAKE_NEUTRAL, 0, 1);
  return {
    // A front playing run is still at the line reading its keys when the
    // linemen release, so more of its rushers see the screen and retrace to
    // the back. A front playing pass is upfield and past it.
    rushersRead: clamp(0.5 + (read - FAKE_NEUTRAL), 0.15, 0.85),
    // Linebackers and safeties playing pass are in their drops and get there
    // later; playing run they are coming downhill and break on it a little
    // sooner, but not so much sooner that the right screen is stuffed. A
    // multiplier on how long a defender takes to react.
    react: clamp(1 - 1.4 * (read - FAKE_NEUTRAL), 0.85, 1.5),
  };
}

// What the defense shows pre-snap. A disguise shows a different shell than the
// call's honest one. Returns the shown shell key.
export function chooseShownShell(callKey, rng, disguiseRate) {
  const call = COVERAGES[callKey];
  if (call.fake) return "0";
  if (!rng.chance(disguiseRate)) return call.shell;
  const options = { 0: ["1", "2"], 1: ["2", "0"], 2: ["1"] }[call.shell] || ["2"];
  return rng.pick(options);
}

export function shellLabel(shell) {
  return shell === "2" ? "Two-high" : shell === "1" ? "One-high" : "Zero-high";
}

// ------------------------------------------------------------------------
// The defense's call. What a coordinator does with what he expects: how much
// run a situation says, who he sends on against a grouping, how he leans his
// coverage and pressure, and how a defense plays a call it has seen before.
// These take what a game knows (the situation, what the offense has shown,
// what just happened); the engine itself calls none of them, so a game that
// doesn't either plays exactly as before.

// Down and distance, the way a coordinator files it, with how often an
// offense runs there.
export const DOWN_BUCKETS = {
  "1st": { label: "1st down", run: 0.5 },
  "2S": { label: "2nd & short", run: 0.62 },
  "2M": { label: "2nd & medium", run: 0.46 },
  "2L": { label: "2nd & long", run: 0.27 },
  "3S": { label: "3rd & short", run: 0.55 },
  "3M": { label: "3rd & medium", run: 0.16 },
  "3L": { label: "3rd & long", run: 0.07 },
  "4S": { label: "4th & short", run: 0.5 },
  "4L": { label: "4th & long", run: 0.06 },
};

export function downBucket(down, togo) {
  if (down <= 1) return "1st";
  if (down === 2) return togo <= 3 ? "2S" : togo <= 7 ? "2M" : "2L";
  if (down === 3) return togo <= 2 ? "3S" : togo <= 6 ? "3M" : "3L";
  return togo <= 2 ? "4S" : "4L";
}

// How much heavier or lighter a grouping says run than three receivers.
const PERSONNEL_RUN = { 10: -0.2, 11: -0.07, 12: 0.1, 13: 0.17, 21: 0.15 };

// The run read a situation gives before the offense has shown anything of
// its own, 0 to 1. `sit`: { down, togo, los, quarter, clock (seconds left in
// the quarter), margin (the offense's lead) }; only down and togo are needed.
// `look`: what the defense can see, { personnel, formation, qb, empty }.
export function runRead(sit, look = {}) {
  if (look.empty || look.formation === "gunEmpty") return 0.03;
  let p = DOWN_BUCKETS[downBucket(sit.down, sit.togo)].run + (PERSONNEL_RUN[look.personnel] || 0);
  // Late and behind you throw; late and ahead you run.
  if (sit.quarter === 2 && sit.clock <= 120) p -= 0.22;
  else if (sit.quarter === 4 && sit.clock <= 300) p += sit.margin < 0 ? -0.25 : sit.margin > 0 ? 0.2 : -0.05;
  const qb = look.qb || (look.formation ? FORMATIONS[look.formation].qb : null);
  if (qb) p += qb === "gun" ? -0.08 : qb === "pistol" ? 0.02 : 0.1;
  // Backed up, and at the goal line.
  if (sit.los <= 8) p += 0.08;
  if (sit.los >= 96) p += 0.1;
  return clamp(p, 0.04, 0.92);
}

// Who the defense sends on against an offensive grouping: base against two
// backs or two tight ends, nickel against three receivers, dime against four
// and on passing downs. Nobody substitutes against the hurry-up.
// opts: { runRead (his read for this snap; the situation's by default),
//         hurry, last (who he had on the field) }.
export function matchPersonnel(offPersonnel, sit, opts = {}) {
  if (opts.hurry && opts.last) return opts.last;
  const p = opts.runRead ?? runRead(sit, { personnel: offPersonnel });
  const group = String(offPersonnel);
  if (group === "10") return p >= 0.5 ? "nickel" : "dime";
  if (group === "11") return (sit.down >= 3 && sit.togo >= 7) || (sit.quarter !== undefined && sit.quarter !== 1 && sit.clock <= 120 && sit.togo >= 8) ? "dime" : "nickel";
  if (group === "12") return (sit.down >= 3 && sit.togo >= 5) || p < 0.45 ? "nickel" : "base";
  return sit.down >= 3 && sit.togo >= 8 ? "nickel" : "base";
}

export function personnelName(personnel) {
  return personnel === "base" ? "Base 4-3" : personnel === "nickel" ? "Nickel 4-2-5" : "Dime 4-1-6";
}

// Man coverage across the board: Cover 0, Cover 1 and two-man.
export function isMan(coverageKey) {
  const cov = COVERAGES[coverageKey];
  return cov.family === "C0" || cov.family === "C1" || coverageKey === "twoMan";
}

// The measured situation a down and distance is nearest (concept-beats.js
// has three: first and 10, third and 3, third and 8). First and second down
// read as first and 10; third and fourth as third and 3 with up to 5 to go
// and as third and 8 beyond. No situation: first and 10.
export function beatsSituation(sit) {
  if (!sit || !(sit.down >= 3)) return "first10";
  return sit.togo <= 5 ? "third3" : "third8";
}

// Is this coverage one the concept beats in this situation (`sit`: { down,
// togo })? Measured, not read off the concept's notes: concept-beats.js holds
// the value of the answer read on the engine's own answer keys for every pass
// concept against every coverage, and a concept beats the coverages it is
// worth more against than its own average there. Value is the measure, not
// how often the key is clear. A run, or a concept the table doesn't have,
// beats none.
export function conceptBeats(conceptKey, coverageKey, sit) {
  const row = CONCEPT_VALUE[beatsSituation(sit)][conceptKey];
  if (!row || row[coverageKey] === undefined) return false;
  const values = Object.values(row);
  return row[coverageKey] >= values.reduce((a, b) => a + b, 0) / values.length;
}

// The concept's `beats` line, ready to finish a sentence ("It is drawn up for ...").
export function beatsText(conceptKey) {
  const beats = CONCEPTS[conceptKey].beats;
  return /^Cover /.test(beats) ? beats : beats[0].toLowerCase() + beats.slice(1);
}

// Calls a base defense leaves on the shelf.
const SUB_PACKAGE_CALLS = new Set(["palms", "cover6", "twoMan", "simPressure", "tampa2"]);

// Lean a menu of calls (`calls`: [key, weight] pairs, such as game.js
// `tendencies(sit, knobs).calls`) on what the coordinator expects and what
// just happened. Returns [key, weight] pairs to draw from. opts:
//   runRead     0 to 1 (0.5: no lean). Expecting run, he plays single-high
//               and brings more; expecting pass, two-high.
//   personnel   his grouping: base keeps the menu short and mostly
//               single-high; dime adds pressure looks and two-man.
//   hitDeep     he just gave up a deep ball: the safeties back off.
//   pressureWon his pressure just got home: he sends it again.
//   pressureBeaten  his pressure just got burned: he calls it off.
//   thrown      what has been thrown at him from this formation, as
//               [concept, times] pairs: he leans to the coverages that stop
//               it and away from the ones it is drawn up to beat.
//   sit         { down, togo }: the situation `thrown` is read in (first
//               and 10 without one; see beatsSituation).
export function leanCoverage(calls, opts = {}) {
  const lean = (opts.runRead ?? 0.5) - 0.5;
  const thrown = opts.thrown ? [...opts.thrown] : [];
  return calls.map(([key, weight]) => {
    const cov = COVERAGES[key];
    const twoHigh = String(cov.shell) === "2";
    const singleHigh = !twoHigh && !cov.fake;
    let v = weight;
    if (singleHigh) v *= lean > 0 ? 1 + 1.7 * lean : 1 + 0.7 * lean;
    if (twoHigh) v *= lean > 0 ? 1 - 1.4 * lean : 1 - 1.3 * lean;
    if (cov.pressure && lean > 0.1) v *= 1 + lean;
    if (opts.personnel === "base") {
      if (twoHigh) v *= 0.45;
      if (SUB_PACKAGE_CALLS.has(key)) v *= 0.3;
    }
    if (opts.personnel === "dime" && (cov.pressure || cov.fake || key === "twoMan")) v *= 1.25;
    if (opts.hitDeep) v *= twoHigh ? 1.7 : cov.pressure ? 0.6 : 1;
    if (opts.pressureWon && cov.pressure) v *= 1.5;
    if (opts.pressureBeaten && (cov.pressure || cov.fake)) v *= 0.5;
    v = Math.max(0.0001, v);
    for (const [concept, n] of thrown) v *= conceptBeats(concept, key, opts.sit) ? 1 / (1 + 0.7 * n) : 1 + 0.3 * n;
    return [key, v];
  });
}

// A defense that has seen this call from this formation `seen` times: its
// defenders react sooner and finish more plays on the ball, and it fits a
// run it has seen faster (`runKey`: the share of a run's yards it takes back).
export function recognition(seen) {
  const n = Math.max(0, Math.floor(seen || 0));
  return {
    defReact: n >= 3 ? 0.7 : n === 2 ? 0.8 : n === 1 ? 0.9 : 1,
    ballHawk: n >= 3 ? 1.4 : n === 2 ? 1.25 : n === 1 ? 1.1 : 1,
    runKey: Math.min(0.18, 0.07 * n),
  };
}

// The knobs for one snap, as this defense plays it. opts:
//   seen     times it has seen this call from this formation (see
//            `recognition`; a run is fit faster, not covered faster)
//   runRead  0 to 1. A front sure of pass comes off the ball (rush x 0.93);
//            one sure of run is slower to the passer (x 1.07). (How a screen
//            fares against the run read is the engine's own: `screenRead`.)
//   kind     "pass" (default) or "run"
// With no opts the knobs come back unchanged.
export function defenseKnobs(knobs, opts = {}) {
  const kind = opts.kind || "pass";
  const seen = recognition(opts.seen);
  let defReact = 1;
  let ballHawk = 1;
  let rushTime = 1;
  if (kind !== "run") {
    defReact = seen.defReact;
    ballHawk = seen.ballHawk;
  }
  if (opts.runRead != null) {
    if (opts.runRead <= 0.2) rushTime = 0.93;
    else if (opts.runRead >= 0.62) rushTime = 1.07;
  }
  if (defReact === 1 && ballHawk === 1 && rushTime === 1) return knobs;
  return { ...knobs, defReact: knobs.defReact * defReact, ballHawk: knobs.ballHawk * ballHawk, rushTime: knobs.rushTime * rushTime };
}
