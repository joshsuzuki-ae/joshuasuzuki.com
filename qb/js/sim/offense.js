import { FIELD_WIDTH, NUMBERS_LEFT, NUMBERS_RIGHT, OL_SPACING } from "./field.js";
import { clamp } from "./geom.js";

// Formations are written in their "Right" orientation: the call side (front) is
// to the QB's right. Roles: f1/f2/f3 = frontside receivers numbered outside-in,
// b1/b2 = backside, rb = back. `align` describes the split.
export const FORMATIONS = {
  gunDoubles: {
    name: "Gun Doubles",
    personnel: "11",
    qb: "gun",
    skill: [
      { label: "X", pos: "WR", role: "b1", align: "wide", onBall: true },
      { label: "H", pos: "WR", role: "b2", align: "slot" },
      { label: "Y", pos: "TE", role: "f2", align: "inline", onBall: true },
      { label: "Z", pos: "WR", role: "f1", align: "wide" },
      { label: "RB", pos: "RB", role: "rb", align: "gunBack", side: 1 },
    ],
  },
  gunTrips: {
    name: "Gun Trips",
    personnel: "11",
    qb: "gun",
    skill: [
      { label: "X", pos: "WR", role: "b1", align: "wide", onBall: true },
      { label: "Z", pos: "WR", role: "f1", align: "wide" },
      { label: "H", pos: "WR", role: "f2", align: "slot", onBall: true },
      { label: "Y", pos: "TE", role: "f3", align: "detached" },
      { label: "RB", pos: "RB", role: "rb", align: "gunBack", side: -1 },
    ],
  },
  gunTrey: {
    name: "Gun Trey",
    personnel: "11",
    qb: "gun",
    skill: [
      { label: "X", pos: "WR", role: "b1", align: "wide", onBall: true },
      { label: "Z", pos: "WR", role: "f1", align: "wide" },
      { label: "H", pos: "WR", role: "f2", align: "slot" },
      { label: "Y", pos: "TE", role: "f3", align: "inline", onBall: true },
      { label: "RB", pos: "RB", role: "rb", align: "gunBack", side: -1 },
    ],
  },
  gunBunch: {
    name: "Gun Bunch",
    personnel: "11",
    qb: "gun",
    skill: [
      { label: "X", pos: "WR", role: "b1", align: "wide", onBall: true },
      { label: "Z", pos: "WR", role: "f1", align: "bunchOut" },
      { label: "H", pos: "WR", role: "f2", align: "bunchPoint", onBall: true },
      { label: "Y", pos: "TE", role: "f3", align: "bunchIn" },
      { label: "RB", pos: "RB", role: "rb", align: "gunBack", side: -1 },
    ],
  },
  gunEmpty: {
    name: "Gun Empty",
    personnel: "11",
    qb: "gun",
    skill: [
      { label: "X", pos: "WR", role: "b1", align: "wide", onBall: true },
      { label: "RB", pos: "RB", role: "b2", align: "slot" },
      { label: "Z", pos: "WR", role: "f1", align: "wide" },
      { label: "H", pos: "WR", role: "f2", align: "slot", onBall: true },
      { label: "Y", pos: "TE", role: "f3", align: "detached" },
    ],
  },
  aceTwins: {
    name: "Ace",
    personnel: "12",
    qb: "center",
    skill: [
      { label: "X", pos: "WR", role: "b1", align: "wide", onBall: true },
      { label: "F", pos: "TE", role: "b2", align: "inline", onBall: true },
      { label: "Y", pos: "TE", role: "f2", align: "inline", onBall: true },
      { label: "Z", pos: "WR", role: "f1", align: "wide" },
      { label: "RB", pos: "RB", role: "rb", align: "singleBack" },
    ],
  },
  iPro: {
    name: "I-Right",
    personnel: "21",
    qb: "center",
    skill: [
      { label: "X", pos: "WR", role: "b1", align: "wide", onBall: true },
      { label: "Y", pos: "TE", role: "f2", align: "inline", onBall: true },
      { label: "Z", pos: "WR", role: "f1", align: "wide" },
      { label: "F", pos: "FB", role: "b2", align: "fullback" },
      { label: "RB", pos: "RB", role: "rb", align: "tailback" },
    ],
  },
};

// Drops: depth of the launch point behind the LOS, the time the QB hits it after
// the snap, and the hitch beats after the plant. Coaching conventions, tuned in play.
export const DROPS = {
  gun1: { name: "Gun 1-step", setDepth: 6.0, setTime: 0.55, hitches: 0, beat: 0.42 },
  gun3: { name: "Gun 3-step", setDepth: 7.2, setTime: 0.95, hitches: 2, beat: 0.42 },
  gun5: { name: "Gun 5-step", setDepth: 8.0, setTime: 1.3, hitches: 3, beat: 0.45 },
  uc3: { name: "3-step", setDepth: 5.0, setTime: 1.0, hitches: 0, beat: 0.42 },
  uc5: { name: "5-step", setDepth: 7.0, setTime: 1.45, hitches: 2, beat: 0.45 },
  uc7: { name: "7-step", setDepth: 8.6, setTime: 1.9, hitches: 2, beat: 0.45 },
  zoneRead: { name: "Zone read mesh", setDepth: 5.2, setTime: 0.45, hitches: 0, beat: 0.4, option: true, mesh: 0.8 },
  rpo: { name: "RPO mesh", setDepth: 5.4, setTime: 0.5, hitches: 0, beat: 0.4, rpo: true, mesh: 0.65 },
  paBoot: { name: "PA boot", setDepth: 6.0, setTime: 2.0, hitches: 0, beat: 0.45, boot: true, fake: 0.75 },
  paShot: { name: "PA 7-step", setDepth: 8.5, setTime: 2.15, hitches: 1, beat: 0.45, fake: 0.75 },
};

// Concepts. `reads` is the progression; `key` names the defender the read
// hinges on; `best` maps the post-snap coverage family to the right answer
// (the first role in the list is the preferred throw). `alert` is a man-beater
// route that becomes read 1 if motion shows man.
export const CONCEPTS = {
  stick: {
    name: "Stick",
    family: "quick",
    routes: { f1: "go", f2: "stick", f3: "arrow", b1: "slant", b2: "stick", rb: "checkdown" },
    twoByTwo: { f1: "go", f2: "stick", b1: "slant", b2: "flat", rb: "checkdown" },
    reads: ["f3", "f2", "b1", "rb"],
    key: "flat defender",
    keyNote: "Read the flat defender: if he sits, throw the arrow; if he widens, throw the stick.",
    best: { C0: ["f2", "b1"], C1: ["b1", "f2"], C2: ["f2", "f3"], C3: ["f2", "f3"], C4: ["f3", "f2"], C6: ["f2", "f3"], FZ: ["f2", "b1"] },
    drop: { gun: "gun3", center: "uc3" },
    hot: "f2",
    alert: "b1",
    beats: "Cover 3, Cover 4 and man (slant alert)",
  },
  slantFlat: {
    name: "Slant-Flat",
    family: "quick",
    routes: { f1: "slant", f2: "flat", f3: "seam", b1: "slant", b2: "flat", rb: "checkdown" },
    reads: ["f1", "f2", "b1", "rb"],
    key: "flat defender",
    keyNote: "Read the flat defender: if he sinks under the slant, throw the flat; if he widens, throw the slant.",
    best: { C0: ["f1", "b1"], C1: ["f1", "b1"], C2: ["f1", "b1"], C3: ["f2", "f1"], C4: ["f2", "f1"], C6: ["f1", "f2"], FZ: ["f2", "f1"] },
    drop: { gun: "gun1", center: "uc3" },
    hot: "f1",
    beats: "Man, Cover 3 and the blitz",
  },
  smash: {
    name: "Smash",
    family: "dropback",
    routes: { f1: "hitch", f2: "corner", f3: "flat", b1: "hitch", b2: "corner", rb: "checkdown" },
    reads: ["f2", "f1", "b2", "rb"],
    key: "cornerback",
    keyNote: "High to low on the corner: if he squats on the hitch, throw the corner; if he bails, throw the hitch.",
    best: { C0: ["f1", "b1"], C1: ["f1", "b1"], C2: ["f2", "b2"], C3: ["f1", "b1"], C4: ["f2", "f1"], C6: ["f2", "f1"], FZ: ["f1", "b1"] },
    drop: { gun: "gun3", center: "uc5" },
    hot: "f1",
    beats: "Cover 2 and Cover 4",
  },
  mesh: {
    name: "Mesh",
    family: "dropback",
    routes: { f1: "corner", f2: "meshHigh", f3: "snag", b1: "go", b2: "meshLow", rb: "swing" },
    reads: ["f1", "b2", "f2", "rb"],
    key: "hook defenders",
    keyNote: "Corner first, then the crossers: vs man they keep running off the rub, vs zone they sit in the window.",
    best: { C0: ["b2", "f2"], C1: ["b2", "f2"], C2: ["f2", "b2"], C3: ["f1", "f2"], C4: ["f2", "b2"], C6: ["f2", "b2"], FZ: ["f2", "rb"] },
    drop: { gun: "gun3", center: "uc5" },
    hot: "b2",
    beats: "Man (the rub) and zone (settle)",
  },
  curlFlat: {
    name: "Curl-Flat",
    family: "dropback",
    routes: { f1: "curl", f2: "flat", f3: "seam", b1: "curl", b2: "flat", rb: "checkdown" },
    reads: ["f1", "f2", "b1", "rb"],
    key: "curl-flat defender",
    keyNote: "High-low the curl-flat defender: if he widens with the flat, throw the curl behind him.",
    best: { C0: ["f2", "b2"], C1: ["f2", "f1"], C2: ["f1", "b1"], C3: ["f1", "f2"], C4: ["f2", "b2"], C6: ["f1", "f2"], FZ: ["f1", "f2"] },
    drop: { gun: "gun5", center: "uc5" },
    hot: "f2",
    beats: "Cover 3",
  },
  verts: {
    name: "Four Verts",
    family: "shot",
    routes: { f1: "go", f2: "bendSeam", f3: "bendSeam", b1: "go", b2: "seam", rb: "checkdown" },
    reads: ["f2", "b2", "f1", "rb"],
    key: "post safety",
    keyNote: "Hold the post safety with your eyes, then throw the seam away from him.",
    best: { C0: ["f1", "b1"], C1: ["f2", "b2"], C2: ["f2", "b2"], C3: ["f2", "b2"], C4: ["rb", "f1"], C6: ["b2", "f2"], FZ: ["f2", "b2"] },
    drop: { gun: "gun5", center: "uc7" },
    hot: "rb",
    beats: "Cover 3 (the seams) and Cover 1",
  },
  drive: {
    name: "Drive",
    family: "dropback",
    routes: { f1: "go", f2: "dig", f3: "flat", b1: "post", b2: "shallow", rb: "checkdown" },
    reads: ["b2", "f2", "b1", "rb"],
    key: "hook defender",
    keyNote: "High-low the hook defender: if he jumps the shallow, throw the dig over him.",
    best: { C0: ["b2", "f2"], C1: ["b2", "b1"], C2: ["f2", "b2"], C3: ["f2", "b2"], C4: ["b2", "rb"], C6: ["f2", "b2"], FZ: ["f2", "b2"] },
    drop: { gun: "gun5", center: "uc5" },
    hot: "b2",
    beats: "Zone and man",
  },
  flood: {
    name: "Flood",
    family: "dropback",
    routes: { f1: "go", f2: "sail", f3: "flat", b1: "dig", b2: "dig", rb: "flat" },
    reads: ["f1", "f2", "f3", "b1"],
    key: "curl-flat defender",
    keyNote: "Three levels to one side: if the corner sinks, throw the sail; if the flat defender widens, the sail is open over him.",
    best: { C0: ["f3", "f2"], C1: ["f2", "b1"], C2: ["f2", "f3"], C3: ["f2", "f3"], C4: ["f3", "b1"], C6: ["f3", "f2"], FZ: ["f2", "f3"] },
    drop: { gun: "gun5", center: "uc7" },
    hot: "f3",
    beats: "Cover 3",
  },
  dagger: {
    name: "Dagger",
    family: "dropback",
    routes: { f1: "daggerDig", f2: "seam", f3: "checkdown", b1: "post", b2: "shallow", rb: "checkdown" },
    reads: ["f2", "f1", "b2", "rb"],
    key: "post safety and hook defender",
    keyNote: "The seam clears the safety; hit the deep dig behind the hook defender.",
    best: { C0: ["b2", "f2"], C1: ["f1", "f2"], C2: ["f2", "f1"], C3: ["f1", "f2"], C4: ["b2", "f1"], C6: ["f1", "b2"], FZ: ["f1", "b2"] },
    drop: { gun: "gun5", center: "uc7" },
    hot: "b2",
    beats: "Cover 3 and Cover 1",
  },
  yCross: {
    name: "Y-Cross",
    family: "dropback",
    routes: { f1: "post", f2: "flat", f3: "flat", b1: "curl", b2: "deepCross", rb: "checkdown" },
    reads: ["f1", "b2", "f2", "rb"],
    key: "hook-curl defender",
    keyNote: "Post first if the safety sits; then the cross behind the hook defender; then the flat.",
    best: { C0: ["f2", "b2"], C1: ["b2", "f1"], C2: ["b2", "f2"], C3: ["b2", "f2"], C4: ["b2", "f2"], C6: ["b2", "f2"], FZ: ["b2", "f2"] },
    drop: { gun: "gun5", center: "uc7" },
    hot: "f2",
    beats: "Single-high",
  },
  rpo: {
    name: "Zone Glance RPO",
    family: "rpo",
    routes: { f1: "glance", f2: "bubble", f3: "bubble", b1: "hitch", b2: "hitch", rb: "mesh" },
    reads: ["f1", "f2", "b1"],
    key: "conflict defender",
    keyNote: "Read the conflict defender during the mesh: if he steps downhill for the run, throw the glance behind him; if he drops, give the ball. Decide before the line gets downfield.",
    best: { C0: ["f2", "f1"], C1: ["f1", "f2"], C2: ["f1", "f2"], C3: ["f1", "f2"], C4: ["f1", "f2"], C6: ["f1", "f2"], FZ: ["f1", "f2"] },
    drop: { gun: "rpo", center: "rpo" },
    hot: "f2",
    beats: "Linebackers who fit the run and light boxes",
  },
  zoneRead: {
    name: "Zone Read",
    family: "run",
    routes: { f1: "stalk", f2: "stalk", f3: "stalk", b1: "stalk", b2: "stalk", rb: "mesh" },
    reads: [],
    key: "unblocked end",
    keyNote: "The backside end is left unblocked on purpose. If he crashes down on the back, pull it and run where he left (hold a direction). If he sits, give it (G, or let the mesh ride).",
    best: {},
    drop: { gun: "zoneRead", center: "zoneRead" },
    hot: null,
    beats: "Light boxes and crashing ends",
  },
  paBoot: {
    name: "Boot",
    family: "playaction",
    routes: { f1: "go", f2: "deepCross", f3: "flat", b1: "corner", b2: "flat", rb: "block" },
    bootSide: -1,
    reads: ["b2", "b1", "f2", "f1"],
    key: "flat defender on the boot side",
    keyNote: "Boot away from the fake, high and slow. Flat first, then the corner over him, then the cross coming back across. If it all closes, run or throw it away.",
    best: { C0: ["b2", "f2"], C1: ["f2", "b2"], C2: ["b1", "b2"], C3: ["b2", "f2"], C4: ["b2", "f2"], C6: ["b2", "f2"], FZ: ["f2", "b2"] },
    drop: { gun: "paBoot", center: "paBoot" },
    hot: "b2",
    beats: "Aggressive linebackers and Cover 3",
  },
  paShot: {
    name: "PA Mills",
    family: "playaction",
    routes: { f1: "dig", f2: "post", f3: "block", b1: "go", b2: "block", rb: "block" },
    reads: ["f2", "f1", "b1"],
    key: "post safety",
    keyNote: "Max protect: if the safety bites on the dig, the post is behind him.",
    best: { C0: ["f2", "b1"], C1: ["f2", "f1"], C2: ["f2", "f1"], C3: ["f2", "f1"], C4: ["f1", "f2"], C6: ["f1", "f2"], FZ: ["f2", "f1"] },
    drop: { gun: "paShot", center: "paShot" },
    hot: "f1",
    beats: "Single-high and safeties that trigger on play-action",
  },
};

// Play packages: what gets called together with its kill call (Play 2).
export const PACKAGES = [
  { formation: "gunTrips", p1: "stick", p2: "verts" },
  { formation: "gunDoubles", p1: "smash", p2: "slantFlat" },
  { formation: "gunDoubles", p1: "mesh", p2: "curlFlat" },
  { formation: "gunTrey", p1: "flood", p2: "slantFlat" },
  { formation: "gunTrips", p1: "dagger", p2: "stick" },
  { formation: "gunDoubles", p1: "drive", p2: "smash" },
  { formation: "gunBunch", p1: "mesh", p2: "flood" },
  { formation: "gunEmpty", p1: "slantFlat", p2: "verts" },
  { formation: "gunDoubles", p1: "yCross", p2: "curlFlat" },
  { formation: "aceTwins", p1: "paShot", p2: "curlFlat" },
  { formation: "iPro", p1: "paBoot", p2: "smash" },
  { formation: "gunDoubles", p1: "verts", p2: "drive" },
  { formation: "gunDoubles", p1: "rpo", p2: "slantFlat" },
  { formation: "gunTrey", p1: "rpo", p2: "stick" },
  { formation: "gunDoubles", p1: "zoneRead", p2: "slantFlat" },
  { formation: "gunTrips", p1: "zoneRead", p2: "stick" },
];

export const ROLE_ORDER = ["f1", "f2", "f3", "b1", "b2", "rb"];

function wideX(sideSign, ballX) {
  if (sideSign < 0) return clamp(Math.min(NUMBERS_LEFT, ballX - 11), 5, ballX - 9);
  return clamp(Math.max(NUMBERS_RIGHT, ballX + 11), ballX + 9, FIELD_WIDTH - 5);
}

// Absolute alignment for every offensive player. `dir` = +1 for a Right call,
// -1 for Left (mirror).
export function alignFormation(formKey, dir, ballX, los) {
  const f = FORMATIONS[formKey];
  const out = [];
  const olNames = ["LT", "LG", "C", "RG", "RT"];
  for (let i = 0; i < 5; i++) {
    out.push({ label: olNames[i], pos: "OL", role: "ol", x: ballX + (i - 2) * OL_SPACING, y: los - (i === 2 ? 0.4 : 0.75) });
  }
  const qbDepth = f.qb === "gun" ? 5 : f.qb === "pistol" ? 4 : 0.9;
  out.push({ label: "QB", pos: "QB", role: "qb", x: ballX, y: los - qbDepth });
  for (const s of f.skill) {
    let side = s.side ?? (s.role.startsWith("f") ? 1 : s.role.startsWith("b") ? -1 : 1);
    side *= dir;
    const wx = wideX(side, ballX);
    let x = ballX;
    let y = los - (s.onBall ? 0.7 : 1.4);
    switch (s.align) {
      case "wide":
        x = wx;
        break;
      case "slot":
        x = ballX + side * Math.max(6.5, (Math.abs(wx - ballX) + 3.9) / 2);
        break;
      case "detached":
        x = ballX + side * 5.2;
        break;
      case "inline":
        x = ballX + side * (2 * OL_SPACING + 1.25);
        break;
      case "bunchPoint":
        x = ballX + side * 8.5;
        break;
      case "bunchOut":
        x = ballX + side * 9.8;
        y = los - 1.6;
        break;
      case "bunchIn":
        x = ballX + side * 7.2;
        y = los - 1.6;
        break;
      case "gunBack":
        x = ballX + side * 1.4;
        y = los - 5;
        break;
      case "singleBack":
        y = los - 7;
        break;
      case "tailback":
        y = los - 7.2;
        break;
      case "fullback":
        y = los - 4.2;
        break;
      default:
        break;
    }
    out.push({ label: s.label, pos: s.pos, role: s.role, side, x, y });
  }
  return out;
}

export function conceptRoutes(conceptKey, formKey) {
  const c = CONCEPTS[conceptKey];
  const f = FORMATIONS[formKey];
  const roles = new Set(f.skill.map((s) => s.role));
  const base = !roles.has("f3") && c.twoByTwo ? c.twoByTwo : c.routes;
  const map = {};
  for (const r of ROLE_ORDER) if (roles.has(r)) map[r] = base[r] || "checkdown";
  return map;
}

export function dropFor(conceptKey, formKey) {
  const c = CONCEPTS[conceptKey];
  const f = FORMATIONS[formKey];
  return c.drop[f.qb === "gun" ? "gun" : "center"];
}

// Protection words: "Ram"/"Lion" slide right/left; 50/60/70 = 5/6/7-man.
export function protectionFor(routeMap) {
  const blockers = 5 + Object.values(routeMap).filter((r) => r === "block" || r === "mesh").length;
  const checkRelease = Object.values(routeMap).includes("checkdown");
  return { count: blockers + (checkRelease ? 1 : 0), checkRelease };
}

// Route-tree digits in the Air Coryell numbering: odd numbers break outside,
// even break inside, and 9 is the go.
const DIGITS = {
  hitch: 0, flat: 1, arrow: 1, quickOut: 1, speedOut: 1, swing: 1, bubble: 1,
  slant: 2, glance: 2, comeback: 3, curl: 4, stick: 4, stickOut: 4, snag: 4, checkdown: 4,
  out: 5, sail: 5, whip: 5, dig: 6, daggerDig: 6, basic: 6, shallow: 6, meshHigh: 6, meshLow: 6, deepCross: 6, angle: 6,
  corner: 7, post: 8, go: 9, fade: 9, seam: 9, bendSeam: 9, wheel: 9, outUp: 9, sluggo: 9,
};
export const TERMINOLOGIES = {
  westCoast: { name: "West Coast", blurb: "Long calls: personnel, formation, strength, motion, protection, concept, kill, snap count." },
  coryell: { name: "Coryell digits", blurb: "Numbers: the three digits are the routes for X, Y and Z from the route tree; tags handle everyone else." },
  airRaid: { name: "Air Raid", blurb: "Short calls: formation, direction, and one word for the concept." },
};

const MOTION_GLOSS = {
  jet: "full-speed motion across the formation; the ball can be snapped while he's moving.",
  across: "motions across the formation and resets on the other side.",
  return: "yo-yo: motions in and comes back to where he started.",
  orbit: "loops behind the backfield to the other side.",
  shift: "the tight end shifts to the other side, changing the strength.",
};
const MOTION_WORD = { jet: "Jet", across: "Zip", return: "Yo-yo", orbit: "Orbit", shift: "Shift" };

// Play-call grammar, in one of three terminology systems. Each token carries
// its glossary entry and a kind for color coding.
export function buildCall({ formation, dir, concept, kill, slide, motion, tag, count, killed, system = "westCoast" }) {
  const f = FORMATIONS[formation];
  const c = CONCEPTS[concept];
  const k = CONCEPTS[kill];
  const routes = conceptRoutes(concept, formation);
  const prot = protectionFor(routes);
  const protNum = prot.count >= 7 ? "70" : prot.count >= 6 ? "60" : "50";
  const side = dir > 0 ? "Right" : "Left";
  const labelOf = (role) => (f.skill.find((sk) => sk.role === role) || {}).label;
  const tokens = [];
  const motionTok = motion ? { kind: "motion", text: `${motion.label}-${MOTION_WORD[motion.type] || "Jet"}`, gloss: `${motion.label} ${MOTION_GLOSS[motion.type] || MOTION_GLOSS.jet} A defender who travels with him means man.` } : null;
  const countTok = count === "silent" ? { kind: "count", text: "Silent", gloss: "Silent count: too loud to hear. The center snaps on your leg lift: one Space, and no hard counts." } : count ? { kind: "count", text: count === 2 ? "On two" : "On one", gloss: `Snap count: the ball comes on ${count === 2 ? "the second" : "the first"} "hut". Each Space is a hut.` } : null;
  const killTok = killed ? null : { kind: "kill", text: system === "airRaid" ? `Check ${k.name}` : `Kill ${k.name}`, gloss: `Kill call: press K at the line to flip to ${k.name}. Beats ${k.beats}.` };
  if (system === "airRaid") {
    tokens.push({ kind: "formation", text: f.name.replace("Gun ", ""), gloss: `${f.name}: the Air Raid lives in the gun; personnel is implied by the formation.` });
    tokens.push({ kind: "strength", text: dir > 0 ? "Rt" : "Lt", gloss: "Direction: frontside receivers line up this way." });
    if (motionTok) tokens.push(motionTok);
    tokens.push({ kind: "concept", text: killed ? `Kill → ${c.name}` : c.name, gloss: `In the Air Raid the concept name is the play. ${c.name}: ${c.keyNote} Protection is the base ${protNum[0]}-man unless you change it.` });
  } else if (system === "coryell") {
    tokens.push({ kind: "formation", text: `${f.name} ${side}`, gloss: `${f.name} ${side}: ${f.qb === "gun" ? "QB in the gun" : "QB under center"}, strength ${side.toLowerCase()}.` });
    if (motionTok) tokens.push(motionTok);
    tokens.push({ kind: "protection", text: `${protNum[0]}${slide > 0 ? 2 : 3}`, gloss: `${protNum[0]}-man protection; a ${slide > 0 ? "2 (even: slide right)" : "3 (odd: slide left)"} sets the slide. Any rusher past the count is yours: throw hot.` });
    const digits = ["b1", "f2", "f1"].map((role) => (routes[role] !== undefined ? DIGITS[routes[role]] ?? 9 : null));
    const order = ["X", "Y", "Z"];
    const roleFor = { X: "b1", Y: "f2", Z: "f1" };
    const dg = digits.map((d) => (d === null ? "" : String(d))).join("");
    tokens.push({ kind: "concept", text: killed ? `Kill → ${dg}` : dg, gloss: `${order.map((l) => `${labelOf(roleFor[l]) || l}: ${DIGITS[routes[roleFor[l]]] ?? "–"} (${routes[roleFor[l]] || "none"})`).join(", ")}. Route tree: 0 hitch, 1 flat, 2 slant, 3 comeback, 4 curl, 5 out, 6 dig, 7 corner, 8 post, 9 go. This is ${c.name}.` });
    for (const role of ["f3", "b2", "rb"]) {
      const rk = routes[role];
      if (!rk || rk === "block" || rk === "checkdown" || rk === "mesh") continue;
      tokens.push({ kind: "tag", text: `${labelOf(role)}-${ROUTE_TAG[rk] || rk}`, gloss: `A tag: ${labelOf(role)} runs ${ROUTE_TAG[rk] || rk}.` });
    }
  } else {
    tokens.push({ kind: "personnel", text: f.personnel, gloss: `${f.personnel} personnel: ${f.personnel[0]} back, ${f.personnel[1]} tight end${f.personnel[1] === "1" ? "" : "s"}.` });
    tokens.push({ kind: "formation", text: f.name, gloss: `${f.name}: ${f.qb === "gun" ? "QB in the gun at 5 yards" : "QB under center"}.` });
    tokens.push({ kind: "strength", text: side, gloss: "The call side: frontside receivers line up this way." });
    if (motionTok) tokens.push(motionTok);
    const slideWord = slide > 0 ? "Ram" : "Lion";
    tokens.push({ kind: "protection", text: `${protNum} ${slideWord}`, gloss: `${protNum}: ${protNum[0]}-man protection. ${slideWord}: the line slides ${slide > 0 ? "right" : "left"}. Any rusher past the count is yours: throw hot.` });
    tokens.push({ kind: "concept", text: killed ? `Kill → ${c.name}` : c.name, gloss: `${c.name}: ${c.keyNote}` });
  }
  if (tag) tokens.push({ kind: "tag", text: tag, gloss: "A tag changes one route in the concept." });
  if (killTok) tokens.push(killTok);
  if (countTok) tokens.push(countTok);
  return tokens;
}

const ROUTE_TAG = { shallow: "Drag", meshHigh: "Mesh", meshLow: "Mesh", flat: "Flat", arrow: "Arrow", swing: "Swing", wheel: "Wheel", seam: "Seam", bendSeam: "Seam", snag: "Snag", stick: "Stick", deepCross: "Over", dig: "Dig", post: "Post", corner: "Corner", go: "Go", hitch: "Hitch", slant: "Slant", out: "Out", sail: "Sail", curl: "Curl", bubble: "Bubble", glance: "Glance", daggerDig: "Dig", angle: "Angle" };
