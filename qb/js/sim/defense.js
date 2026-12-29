import { CENTER_X, FIELD_WIDTH, HASH_LEFT, HASH_RIGHT, NUMBERS_LEFT, NUMBERS_RIGHT, END_LINE_OPP } from "./field.js";
import { clamp } from "./geom.js";
import { hypot } from "./math.js";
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
  if (strong < 0 && callKey === "cover6") [out.LCB, out.RCB] = [out.RCB, out.LCB];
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
    const wide = p && Math.abs(p.x - ballX) > (assign.pickup ? 3 : WALK_OUT);
    const condensedWr = p && p.pos === "WR";
    // A safety manned on an inline TE walks over him when showing zero-high,
    // showing two-high, or aligned on the opposite side of the ball (e.g. FS
    // on strong TE in Cover 0, or SS on weak TE in Ace Twins Cover 1). Strong
    // safety already over the strong-side TE in honest one-high stays at his
    // normal safety depth so heavy run boxes stay true.
    const inlineTeMismatch =
      p &&
      p.pos === "TE" &&
      ((role === "FS" && shell !== "1") || (role === "SS" && (showPressure || shell === "2" || (p.x - ballX) * s < 0)));
    const zeroBackMan = showPressure && !wide && (role === "FS" || role === "SS") && p && (p.pos === "RB" || p.pos === "FB");
    if (p && (wide || condensedWr || inlineTeMismatch || zeroBackMan)) {
      const side = Math.abs(p.x - ballX) > 0.25 ? (p.x < ballX ? -1 : 1) : s;
      const depth = zeroBackMan ? 5.2 : !wide && inlineTeMismatch ? (showPressure ? 5 : 6.8) : showPressure ? 2 : pos === "LB" ? 4.5 : 5;
      return { x: zeroBackMan ? p.x + side * 0.6 : p.x - side * 1, y: los + depth };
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
    const r3Strong = rec(s > 0 ? "R3" : "L3");
    const strongJob = role === "NB" || (!!r3Strong && ((assign.t === "zone" && assign.zone.endsWith("S")) || (assign.t === "rush" && assign.gap === "edgeS")));
    const side = strongJob ? s : -s;
    const key = side > 0 ? "R2" : "L2";
    const r2 = rec(key) || (strongJob ? r3Strong || rec(s > 0 ? "R1" : "L1") : null);
    if (assign.t === "man") {
      const tgt = [...numbering.L, ...numbering.R, ...numbering.backs].find((q) => q.id === assign.targetId);
      if (tgt && Math.abs(tgt.x - ballX) <= 3) {
        return { x: ballX + side * 3.2, y: los + (showPressure ? 2.2 : 4.2) };
      }
      const manSide = tgt ? (tgt.x < ballX ? -1 : 1) : side;
      const manBase = tgt ? tgt.x : r2 ? r2.x : ballX + side * 7;
      return { x: manBase - manSide * (assign.trail ? 1.0 : 0.8), y: los + (showPressure || assign.trail ? 1.6 : 3.5) };
    }
    const base = role === "DIME" && strongJob && r3Strong ? r3Strong.x : r2 ? r2.x : ballX + side * 7;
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
    // Zero shell: walk down over the #2 receiver on this side, or to the box
    // edge when only #1 is out wide (where the corner already sits).
    const r = rec(side > 0 ? "R2" : "L2");
    const bx = r ? r.x - side * 1 : ballX + side * 3.5;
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

// Minimum pre-snap clearance between any two defenders (yards).
export const MIN_DEFENDER_GAP = 1.24;
const DEF_X_MIN = 1.3;
const DEF_X_MAX = FIELD_WIDTH - 1.3;

// (Near the goal nobody lines up behind the end line. Daily snaps, from los
// 78 or less, never reach it.)
function defBounds(role, pos, los) {
  const b = openFieldBounds(role, pos, los);
  if (b.maxY > END_LINE_OPP - 1) b.maxY = END_LINE_OPP - 1;
  return b;
}
function openFieldBounds(role, pos, los) {
  if (pos === "DL" || pos === "EDGE") return { minY: los + 0.35, maxY: los + 3.0 };
  if (role === "FS" || role === "SS") return { minY: los + 1.55, maxY: los + 19.4 };
  if (role === "MIKE" || role === "WILL" || role === "SAM") return { minY: los + 0.65, maxY: los + 11.4 };
  return { minY: los + 0.4, maxY: los + 19.4 };
}

function anchorTier(item, los, fixedIds) {
  if (item.pos === "DL" || item.pos === "EDGE") return 0;
  if (fixedIds && fixedIds.has(item.id)) return 0;
  const dy = item.y - los;
  if ((item.role === "LCB" || item.role === "RCB") && dy <= 2.0) return 1;
  if (item.assign && item.assign.t === "rush" && dy <= 2.2) return 1;
  return 2;
}

function clampDefenderSpot(item, x, y, los, ballX, x0) {
  const b = defBounds(item.role, item.pos, los);
  let nx = clamp(x, DEF_X_MIN, DEF_X_MAX);
  // Keep a defender on his own side of the ball when he started clearly on one side.
  if (Math.abs(x0 - ballX) >= 0.5) {
    if (x0 < ballX) nx = Math.min(nx, ballX - 0.15);
    else nx = Math.max(nx, ballX + 0.15);
  }
  const ny = clamp(y, b.minY, b.maxY);
  return { x: nx, y: ny };
}

// Resolve pre-snap pairs closer than `gap` with the smallest move that respects
// anchor tiers: down linemen never move, pressed corners and on-line rushers
// hold against off-ball defenders, off-ball men take pure depth against an
// anchor, and equal-tier pairs share the separation.
export function separateDefenders(items, { ballX, los, gap = MIN_DEFENDER_GAP, fixedIds = null } = {}) {
  const n = items.length;
  const x0 = items.map((it) => it.x);
  const tiers = items.map((it) => anchorTier(it, los, fixedIds));
  for (let i = 0; i < n; i++) {
    const c = clampDefenderSpot(items[i], items[i].x, items[i].y, los, ballX, x0[i]);
    items[i].x = c.x;
    items[i].y = c.y;
  }
  for (let iter = 0; iter < 24; iter++) {
    let moved = false;
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const a = items[i];
        const b = items[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dist = hypot(dx, dy);
        if (dist >= gap - 1e-6) continue;
        const ta = tiers[i];
        const tb = tiers[j];
        if (ta === 0 && tb === 0) continue;
        let wA = 0.5;
        let wB = 0.5;
        if (ta < tb) {
          wA = 0;
          wB = 1;
        } else if (tb < ta) {
          wA = 1;
          wB = 0;
        } else {
          const rushA = a.assign && a.assign.t === "rush";
          const rushB = b.assign && b.assign.t === "rush";
          if (rushA !== rushB) {
            wA = rushA ? 0.25 : 0.75;
            wB = rushB ? 0.25 : 0.75;
          }
        }
        const adx = Math.abs(dx);
        const ady = Math.abs(dy);
        if (wA === 0 || wB === 0) {
          // One anchor, one mover: take pure depth behind the anchor first.
          const anchor = wA === 0 ? a : b;
          const mover = wA === 0 ? b : a;
          const mIdx = wA === 0 ? j : i;
          const bnd = defBounds(mover.role, mover.pos, los);
          const needDy = Math.sqrt(Math.max(0, gap * gap - adx * adx));
          const deepY = anchor.y + needDy;
          const shallowY = anchor.y - needDy;
          let nx = mover.x;
          let ny = mover.y;
          if (mover.y >= anchor.y - 0.35 && deepY <= bnd.maxY) {
            ny = deepY;
          } else if (mover.y < anchor.y - 0.35 && shallowY >= bnd.minY) {
            ny = shallowY;
          } else if (deepY <= bnd.maxY) {
            ny = deepY;
          } else {
            // Fallback radial push if depth bounds cannot absorb the full gap.
            const ux = dist > 1e-4 ? (mover.x - anchor.x) / dist : mover.x >= ballX ? 1 : -1;
            const uy = dist > 1e-4 ? (mover.y - anchor.y) / dist : 0;
            const push = gap - dist;
            nx = mover.x + ux * push;
            ny = mover.y + uy * push;
          }
          const c = clampDefenderSpot(mover, nx, ny, los, ballX, x0[mIdx]);
          mover.x = c.x;
          mover.y = c.y;
          moved = true;
          continue;
        }
        // Equal-tier pair: share the smallest move. Side-by-side at nearly the
        // same depth takes a tiny shared lateral+depth step; otherwise pure
        // depth stagger so neither defender drifts off his horizontal landmark.
        if (ady < 0.25 && adx >= 0.65) {
          const push = gap - dist;
          const sx = dx >= 0 ? 1 : -1;
          const ux = dx / dist;
          const uy = dy / dist;
          const ca = clampDefenderSpot(a, a.x - ux * push * wA, a.y - uy * push * wA, los, ballX, x0[i]);
          const cb = clampDefenderSpot(b, b.x + ux * push * wB, b.y + uy * push * wB, los, ballX, x0[j]);
          // If clamping ate part of the horizontal push, absorb the rest in depth.
          a.x = ca.x;
          a.y = ca.y;
          b.x = cb.x;
          b.y = cb.y;
          if (hypot(b.x - a.x, b.y - a.y) < gap - 1e-4) {
            const needDy = Math.sqrt(Math.max(0, gap * gap - (b.x - a.x) * (b.x - a.x)));
            const midY = (a.y + b.y) / 2;
            const signY = a.y <= b.y ? 1 : -1;
            const c2a = clampDefenderSpot(a, a.x, midY - signY * needDy * wA, los, ballX, x0[i]);
            const c2b = clampDefenderSpot(b, b.x, midY + signY * needDy * wB, los, ballX, x0[j]);
            a.x = c2a.x;
            a.y = c2a.y;
            b.x = c2b.x;
            b.y = c2b.y;
          }
          void sx;
        } else {
          const needDy = Math.sqrt(Math.max(0, gap * gap - adx * adx));
          const extra = Math.max(0, needDy - ady);
          const aFirst = a.y < b.y || (a.y === b.y && i < j);
          const top = aFirst ? a : b;
          const bot = aFirst ? b : a;
          const tIdx = aFirst ? i : j;
          const bIdx = aFirst ? j : i;
          const wTop = aFirst ? wA : wB;
          const wBot = aFirst ? wB : wA;
          const bTop = defBounds(top.role, top.pos, los);
          const bBot = defBounds(bot.role, bot.pos, los);
          let dTop = Math.min(extra * wTop, Math.max(0, top.y - bTop.minY));
          let dBot = Math.min(extra - dTop, Math.max(0, bBot.maxY - bot.y));
          if (dTop + dBot < extra - 1e-4) {
            dTop = Math.min(extra - dBot, Math.max(0, top.y - bTop.minY));
          }
          top.y = clamp(top.y - dTop, bTop.minY, bTop.maxY);
          bot.y = clamp(bot.y + dBot, bBot.minY, bBot.maxY);
          // Fallback if vertical bounds still leave them < gap.
          if (hypot(bot.x - top.x, bot.y - top.y) < gap - 1e-4) {
            const needDx = Math.sqrt(Math.max(0, gap * gap - (bot.y - top.y) * (bot.y - top.y)));
            const remX = Math.max(0, needDx - Math.abs(bot.x - top.x));
            const sgn = bot.x >= top.x ? 1 : -1;
            const cTop = clampDefenderSpot(top, top.x - sgn * remX * wTop, top.y, los, ballX, x0[tIdx]);
            const cBot = clampDefenderSpot(bot, bot.x + sgn * remX * wBot, bot.y, los, ballX, x0[bIdx]);
            top.x = cTop.x;
            bot.x = cBot.x;
          }
        }
        moved = true;
      }
    }
    if (!moved) break;
  }
  return items;
}

// Keep disguised defenders clear of each other along their pre-snap tell paths
// (show -> truePre at tell = 0.25, 0.5, 0.75, 1.0) without disturbing anchors.
export function separateTellPaths(defense, { ballX, los, fake = false, gap = MIN_DEFENDER_GAP } = {}) {
  const n = defense.length;
  const origShowX = defense.map((d) => d.show.x);
  const origTrueX = defense.map((d) => d.truePre.x);
  const kFor = (d, tell) => {
    const blitzer = d.ai.assign.t === "rush" && d.pos !== "DL" && d.pos !== "EDGE";
    let k = blitzer ? Math.min(1, tell * 1.25) : tell;
    if (fake && !blitzer && d.show.y - los < 3) k = 0;
    return k;
  };
  const syncSep = () => {
    const showItems = defense.map((d) => ({ id: d.id, role: d.role, pos: d.pos, assign: d.ai.assign, x: d.show.x, y: d.show.y }));
    const trueItems = defense.map((d) => ({ id: d.id, role: d.role, pos: d.pos, assign: d.ai.assign, x: d.truePre.x, y: d.truePre.y }));
    separateDefenders(showItems, { ballX, los, gap });
    separateDefenders(trueItems, { ballX, los, gap });
    for (let i = 0; i < n; i++) {
      defense[i].show = { x: showItems[i].x, y: showItems[i].y };
      defense[i].truePre = { x: trueItems[i].x, y: trueItems[i].y };
    }
  };
  for (let iter = 0; iter < 16; iter++) {
    let worst = null;
    const checkPairAt = (i, j, tell) => {
      const a = defense[i];
      const b = defense[j];
      const ka = kFor(a, tell);
      const kb = kFor(b, tell);
      const pi = { k: ka, x: a.show.x + (a.truePre.x - a.show.x) * ka, y: a.show.y + (a.truePre.y - a.show.y) * ka };
      const pj = { k: kb, x: b.show.x + (b.truePre.x - b.show.x) * kb, y: b.show.y + (b.truePre.y - b.show.y) * kb };
      const dist = hypot(pj.x - pi.x, pj.y - pi.y);
      if (dist < gap - 1e-4 && (!worst || dist < worst.dist)) {
        worst = { i, j, tell, dist, pi, pj };
      }
    };
    for (const tell of [0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875, 1.0]) {
      for (let i = 0; i < n; i++) {
        for (let j = i + 1; j < n; j++) checkPairAt(i, j, tell);
      }
    }
    // Also check exact closest-approach tell in (0, 1) for any crossing pair.
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const a = defense[i];
        const b = defense[j];
        const sA = kFor(a, 0.5) * 2;
        const sB = kFor(b, 0.5) * 2;
        const r0x = b.show.x - a.show.x;
        const r0y = b.show.y - a.show.y;
        const rvx = (b.truePre.x - b.show.x) * sB - (a.truePre.x - a.show.x) * sA;
        const rvy = (b.truePre.y - b.show.y) * sB - (a.truePre.y - a.show.y) * sA;
        const vv = rvx * rvx + rvy * rvy;
        if (vv > 1e-4) {
          const tStar = clamp(-(r0x * rvx + r0y * rvy) / vv, 0.05, 0.99);
          checkPairAt(i, j, tStar);
        }
      }
    }
    if (!worst) break;
    const { i, j, dist, pi, pj } = worst;
    const a = defense[i];
    const b = defense[j];
    const ta = anchorTier({ ...a, assign: a.ai.assign, y: pi.y }, los);
    const tb = anchorTier({ ...b, assign: b.ai.assign, y: pj.y }, los);
    let wA = ta < tb ? 0 : tb < ta ? 1 : 0.5;
    let wB = ta < tb ? 1 : tb < ta ? 0 : 0.5;
    if (ta === 0 && tb === 0) break;
    const dx = pj.x - pi.x;
    const dy = pj.y - pi.y;
    const crossingX = (a.show.x - b.show.x) * (a.truePre.x - b.truePre.x) < 0;
    const sameDepth = Math.abs(a.show.y - b.show.y) < 0.8 && Math.abs(a.truePre.y - b.truePre.y) < 0.8;
    const crossingY = (a.show.y - b.show.y) * (a.truePre.y - b.truePre.y) <= 0;
    const need = gap - dist + 0.04;
    if (crossingX && sameDepth) {
      // Paths cross horizontally at the same depth (e.g. rotating safeties):
      // stagger their depth slightly across both endpoints so they pass cleanly.
      const sgnY = Math.abs(dy) > 0.05 ? Math.sign(dy) : i < j ? 1 : -1;
      const pushY = Math.max(need, gap - Math.abs(dy) + 0.06);
      if (wA > 0) {
        a.show = clampDefenderSpot(a, a.show.x, a.show.y - sgnY * pushY * wA, los, ballX, origShowX[i]);
        a.truePre = clampDefenderSpot(a, a.truePre.x, a.truePre.y - sgnY * pushY * wA, los, ballX, origTrueX[i]);
      }
      if (wB > 0) {
        b.show = clampDefenderSpot(b, b.show.x, b.show.y + sgnY * pushY * wB, los, ballX, origShowX[j]);
        b.truePre = clampDefenderSpot(b, b.truePre.x, b.truePre.y + sgnY * pushY * wB, los, ballX, origTrueX[j]);
      }
    } else if (crossingY) {
      // Paths swap depth along the same vertical lane: separate horizontally
      // (outside man outward, inside man inward) across both endpoints.
      const outA = Math.abs(pi.x - ballX);
      const outB = Math.abs(pj.x - ballX);
      const sgn = Math.abs(dx) > 0.05 ? Math.sign(dx) : outB >= outA ? (pj.x >= ballX ? 1 : -1) : (pi.x >= ballX ? -1 : 1);
      const pushX = Math.max(need, gap - Math.abs(dx) + 0.04);
      if (wA > 0) {
        const cs = clampDefenderSpot(a, a.show.x - sgn * pushX * wA, a.show.y, los, ballX, origShowX[i]);
        const ct = clampDefenderSpot(a, a.truePre.x - sgn * pushX * wA, a.truePre.y, los, ballX, origTrueX[i]);
        a.show = cs;
        a.truePre = ct;
      }
      if (wB > 0) {
        const cs = clampDefenderSpot(b, b.show.x + sgn * pushX * wB, b.show.y, los, ballX, origShowX[j]);
        const ct = clampDefenderSpot(b, b.truePre.x + sgn * pushX * wB, b.truePre.y, los, ballX, origTrueX[j]);
        b.show = cs;
        b.truePre = ct;
      }
    } else {
      const ux = dist > 1e-4 ? dx / dist : 0;
      const uy = dist > 1e-4 ? dy / dist : 1;
      const applyPush = (d, idx, k, sign, w) => {
        if (w <= 0) return;
        const sW = 1 - k;
        const tW = k;
        const denom = sW * sW + tW * tW || 1;
        const ds = (need * w * sW) / denom;
        const dt = (need * w * tW) / denom;
        d.show = clampDefenderSpot(d, d.show.x + sign * ux * ds, d.show.y + sign * uy * ds, los, ballX, origShowX[idx]);
        d.truePre = clampDefenderSpot(d, d.truePre.x + sign * ux * dt, d.truePre.y + sign * uy * dt, los, ballX, origTrueX[idx]);
      };
      applyPush(a, i, pi.k, -1, wA);
      applyPush(b, j, pj.k, 1, wB);
    }
    syncSep();
  }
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
