// PlaySpec v1 data model: LOS- and ball-relative play representation for
// Playbook Designer. Every coordinate is relative to { ballX, los }:
//   dx: yards right of ballX (negative = left, positive = right)
//   dy: yards downfield from los (negative = backfield, positive = downfield)
// All simulation modules use qb/js/sim/math.js for cross-engine determinism.

import { mirrorRead, READS, MAX_STEPS } from "./ball-steps.js";

export const SCHEMA_VERSION = 1;

export const POSITIONS = ["OL", "QB", "RB", "FB", "WR", "TE"];

export const PERSONNEL_PRESETS = {
  "11": { name: "11 (1 RB, 1 TE, 3 WR)", counts: { RB: 1, FB: 0, TE: 1, WR: 3 } },
  "12": { name: "12 (1 RB, 2 TE, 2 WR)", counts: { RB: 1, FB: 0, TE: 2, WR: 2 } },
  "13": { name: "13 (1 RB, 3 TE, 1 WR)", counts: { RB: 1, FB: 0, TE: 3, WR: 1 } },
  "21": { name: "21 (2 Back, 1 TE, 2 WR)", counts: { RB: 1, FB: 1, TE: 1, WR: 2 } },
  "22": { name: "22 (2 Back, 2 TE, 1 WR)", counts: { RB: 1, FB: 1, TE: 2, WR: 1 } },
  "10": { name: "10 (1 RB, 0 TE, 4 WR)", counts: { RB: 1, FB: 0, TE: 0, WR: 4 } },
  "00": { name: "00 Empty (5 WR)", counts: { RB: 0, FB: 0, TE: 0, WR: 5 } },
  heavy: { name: "Heavy (6 OL, 1 RB, 1 TE, 2 WR)", counts: { OL: 6, RB: 1, FB: 0, TE: 1, WR: 2 } },
};

export const DROP_STYLES = {
  quick: { label: "Quick (1-3 step)", depth: 4.5, dur: 0.48, boot: false, fake: false },
  "3step": { label: "Gun 3-Step", depth: 6.2, dur: 0.72, boot: false, fake: false },
  "5step": { label: "5-Step Pocket", depth: 7.4, dur: 0.96, boot: false, fake: false },
  pa: { label: "Play-Action", depth: 7.2, dur: 1.18, boot: false, fake: true },
  boot: { label: "PA Bootleg", depth: 7.0, dur: 1.15, boot: true, fake: true },
};

export const SNAP_KINDS = ["gun", "pistol", "under"];

export const BLOCK_KINDS = {
  passPro: "Pass Pro",
  slideLeft: "Slide Left",
  slideRight: "Slide Right",
  runDrive: "Run Drive",
  pullLead: "Pull & Lead",
  stalk: "Stalk Block",
  chipRelease: "Chip & Release",
};

export const WAYPOINT_ACTIONS = {
  run: "Run",
  cut: "Sharp Cut",
  sit: "Sit / Settle",
  stemFake: "Stem Fake",
};

export const ARCHETYPES = {
  starterQb: { label: "Starter QB", speed: 1.0, hands: 0, block: 0.6, arm: 1.0 },
  dualThreatQb: { label: "Dual-Threat QB", speed: 1.08, hands: 0.04, block: 0.65, arm: 0.98 },
  speedWr: { label: "Speed WR", speed: 1.04, hands: 0.02, block: 0.85, arm: 0.74 },
  possessionWr: { label: "Route Tech WR", speed: 0.99, hands: 0.06, block: 0.95, arm: 0.7 },
  moveTe: { label: "Move TE", speed: 1.03, hands: 0.04, block: 0.95, arm: 0.72 },
  blockingTe: { label: "Inline TE", speed: 0.96, hands: 0, block: 1.18, arm: 0.68 },
  balancedBack: { label: "Balanced RB", speed: 1.0, hands: 0.02, block: 1.0, arm: 0.72 },
  powerBack: { label: "Power Back", speed: 0.97, hands: -0.02, block: 1.16, arm: 0.68 },
  olStarter: { label: "O-Lineman", speed: 1.0, hands: 0, block: 1.0, arm: 0.5 },
};

// Every man lines up on a whole-yard spot: dx yards right of the ball, dy yards
// from the line of scrimmage, 0 being on the line. Linemen stand one yard apart,
// the closest whole yard to an NFL split.
export const QB_DEPTH = { under: -1, pistol: -4, gun: -5 };

const PEOPLE = {
  LT: ["OL", 71, "olStarter"],
  LG: ["OL", 65, "olStarter"],
  C: ["OL", 52, "olStarter"],
  RG: ["OL", 64, "olStarter"],
  RT: ["OL", 74, "olStarter"],
  T6: ["OL", 70, "olStarter"],
  QB: ["QB", 15, "starterQb"],
};

function man(id, label, dx, dy, [pos, num, archetype] = PEOPLE[label]) {
  return { id, label, pos, num, reportedEligible: label === "T6", archetype, align: { dx, dy, onLos: dy === 0 } };
}

// Backs stand beside a shotgun quarterback and behind one under center or in the pistol.
function backSpot(snapKind, back) {
  if (snapKind === "gun") return back === "FB" ? [2, -5] : [-2, -5];
  if (back === "FB") return snapKind === "pistol" ? [2, -4] : [0, -4];
  return [0, -7];
}

const TE_MOVE = ["TE", 87, "moveTe"];
const TE_BLOCK = ["TE", 87, "blockingTe"];
const WR_X = ["WR", 11, "speedWr"];
const WR_Z = ["WR", 17, "possessionWr"];
const WR_H = ["WR", 8, "speedWr"];

export function buildPersonnelPlayers(personnel = "11", snapKind = "gun") {
  const base = [
    man("p0", "LT", -2, 0),
    man("p1", "LG", -1, 0),
    man("p2", "C", 0, 0),
    man("p3", "RG", 1, 0),
    man("p4", "RT", 2, 0),
    man("p5", "QB", 0, QB_DEPTH[snapKind] ?? QB_DEPTH.gun),
  ];
  const rb = (archetype) => man("p6", "RB", ...backSpot(snapKind, "RB"), ["RB", 22, archetype]);
  const fb = () => man("p7", "FB", ...backSpot(snapKind, "FB"), ["FB", 44, "powerBack"]);

  if (personnel === "12") {
    return [...base, rb("balancedBack"),
      man("p7", "Y", 3, 0, TE_MOVE),
      man("p8", "U", -3, -1, ["TE", 81, "blockingTe"]),
      man("p9", "X", -15, 0, WR_X),
      man("p10", "Z", 15, -1, WR_Z)];
  }
  if (personnel === "13") {
    return [...base, rb("powerBack"),
      man("p7", "Y", 3, 0, TE_MOVE),
      man("p8", "U", 4, -1, ["TE", 81, "blockingTe"]),
      man("p9", "F", -3, 0, ["TE", 84, "blockingTe"]),
      man("p10", "X", -15, -1, WR_X)];
  }
  if (personnel === "21") {
    return [...base, rb("balancedBack"), fb(),
      man("p8", "Y", 3, 0, TE_MOVE),
      man("p9", "X", -15, 0, WR_X),
      man("p10", "Z", 15, -1, WR_Z)];
  }
  if (personnel === "22") {
    return [...base, rb("powerBack"), fb(),
      man("p8", "Y", 3, 0, TE_BLOCK),
      man("p9", "U", -3, 0, ["TE", 81, "moveTe"]),
      man("p10", "X", -15, -1, WR_X)];
  }
  if (personnel === "10") {
    return [...base, rb("balancedBack"),
      man("p7", "H", -8, -1, WR_H),
      man("p8", "Y", 8, -1, ["WR", 14, "possessionWr"]),
      man("p9", "X", -16, 0, WR_X),
      man("p10", "Z", 16, 0, WR_Z)];
  }
  if (personnel === "00") {
    return [...base,
      man("p6", "F", 6, -1, ["WR", 4, "speedWr"]),
      man("p7", "H", -8, -1, WR_H),
      man("p8", "Y", 11, -1, ["WR", 14, "possessionWr"]),
      man("p9", "X", -16, 0, WR_X),
      man("p10", "Z", 17, 0, WR_Z)];
  }
  if (personnel === "heavy") {
    return [...base, rb("powerBack"),
      man("p7", "T6", 3, 0),
      man("p8", "Y", -3, 0, TE_BLOCK),
      man("p9", "X", -14, -1, WR_X),
      man("p10", "Z", 14, -1, WR_Z)];
  }
  // Default: 11 personnel (1 RB, 1 TE, 3 WR)
  return [...base, rb("balancedBack"),
    man("p7", "Y", 3, 0, TE_MOVE),
    man("p8", "H", -8, -1, WR_H),
    man("p9", "X", -16, 0, WR_X),
    man("p10", "Z", 15, -1, WR_Z)];
}

export function defaultAssignmentsFor(players) {
  const out = {};
  for (const p of players) {
    if (p.pos === "OL" && !p.reportedEligible) {
      out[p.id] = { role: "block", block: { kind: "passPro", dir: 0 } };
    } else if (p.pos === "QB") {
      out[p.id] = { role: "passer" };
    } else if (p.pos === "RB" || p.pos === "FB") {
      out[p.id] = {
        role: "route",
        route: {
          auto: true,
          releaseDelay: 0.4,
          pts: [
            { dx: p.align.dx + (p.align.dx <= 0 ? -3.5 : 3.5), dy: 1.5, pace: 0.85, action: "run" },
            { dx: p.align.dx + (p.align.dx <= 0 ? -6.5 : 6.5), dy: 3.0, pace: 0.9, action: "sit" },
          ],
        },
      };
    } else {
      out[p.id] = {
        role: "route",
        route: {
          auto: true,
          releaseDelay: 0,
          pts: [
            { dx: p.align.dx, dy: 8.0, pace: 1.0, action: "run" },
            { dx: p.align.dx, dy: 16.0, pace: 1.0, action: "run" },
          ],
        },
      };
    }
  }
  return out;
}

const READ_ORDER = { WR: 0, TE: 1 };

// Receivers first, then tight ends, then backs.
export function defaultReads(players, assignments) {
  const rank = (p) => READ_ORDER[p.pos] ?? 2;
  return players
    .filter((p) => assignments[p.id]?.role === "route")
    .sort((a, b) => rank(a) - rank(b))
    .slice(0, 4)
    .map((p) => p.id);
}

export function createBlankPlay({ name = "New Custom Play", personnel = "11", snapKind = "gun" } = {}) {
  const players = buildPersonnelPlayers(personnel, snapKind);
  const assignments = defaultAssignmentsFor(players);
  const reads = defaultReads(players, assignments);
  return {
    schemaVersion: SCHEMA_VERSION,
    id: `play_custom_${Date.now().toString(36)}`,
    name,
    tags: ["custom"],
    personnel,
    playType: "pass",
    drop: { style: "3step", bootDir: 1 },
    protection: { slide: -1 },
    players,
    presnap: [],
    assignments,
    ballGraph: {
      snapTo: "p5",
      snapKind,
      entryNode: "n_pass",
      nodes: [
        {
          id: "n_pass",
          actorId: "p5",
          kind: "pass",
          reads,
          hotId: reads[0] || null,
          checkdownId: reads[reads.length - 1] || null,
        },
      ],
      edges: [],
    },
  };
}

export function clonePlay(play) {
  return JSON.parse(JSON.stringify(play));
}

// The longest name a play keeps. The page lets a coach type 48 letters, which
// leaves room for what copying and flipping a play add to it.
export const MAX_NAME = 64;

// Adds an ending to a name. When the two are too long, the name gives way.
export const nameWith = (name, ending) => name.slice(0, MAX_NAME - ending.length).trimEnd() + ending;

export function mirrorPlay(play) {
  const m = clonePlay(play);
  if (m.name) {
    const flipped = `${m.name} (Flipped)`;
    if (/\bRight\b/.test(m.name)) m.name = m.name.replace(/\bRight\b/, "Left");
    else if (/\bLeft\b/.test(m.name)) m.name = m.name.replace(/\bLeft\b/, "Right");
    else m.name = / \(Flipped\)$/.test(m.name) ? m.name.replace(/ \(Flipped\)$/, "") : flipped.length > MAX_NAME ? m.name : flipped;
  }
  if (m.drop && m.drop.bootDir) m.drop.bootDir = -m.drop.bootDir;
  if (m.protection && m.protection.slide) m.protection.slide = -m.protection.slide;
  for (const p of m.players) {
    p.align.dx = round2(-p.align.dx);
    if (p.label === "LT") p.label = "RT";
    else if (p.label === "RT") p.label = "LT";
    else if (p.label === "LG") p.label = "RG";
    else if (p.label === "RG") p.label = "LG";
  }
  for (const step of m.presnap || []) {
    if (step.kind === "motion" && Array.isArray(step.path)) {
      for (const pt of step.path) pt.dx = round2(-pt.dx);
    } else if (step.kind === "shift" && Array.isArray(step.moves)) {
      for (const mv of step.moves) {
        for (const pt of mv.path || []) pt.dx = round2(-pt.dx);
      }
    }
  }
  for (const a of Object.values(m.assignments || {})) {
    if (a.route && Array.isArray(a.route.pts)) {
      for (const pt of a.route.pts) pt.dx = round2(-pt.dx);
    }
    if (a.run && Array.isArray(a.run.pts)) {
      for (const pt of a.run.pts) pt.dx = round2(-pt.dx);
    }
    if (a.block) {
      if (a.block.kind === "slideLeft") a.block.kind = "slideRight";
      else if (a.block.kind === "slideRight") a.block.kind = "slideLeft";
      if (a.block.dir) a.block.dir = -a.block.dir;
      if (Array.isArray(a.block.pts)) {
        for (const pt of a.block.pts) pt.dx = round2(-pt.dx);
      }
    }
  }
  if (m.ballGraph && Array.isArray(m.ballGraph.nodes)) {
    for (const node of m.ballGraph.nodes) {
      if (node.read) node.read = mirrorRead(node.read);
      if (node.drop && node.drop.dir) node.drop.dir = -node.drop.dir;
      if (node.fakeTell && node.fakeTell.dir) node.fakeTell.dir = -node.fakeTell.dir;
      if (Array.isArray(node.runPath)) {
        for (const pt of node.runPath) pt.dx = round2(-pt.dx);
      }
    }
  }
  return m;
}

function round2(n) {
  const r = Math.round(n * 100) / 100;
  return r === 0 ? 0 : r;
}

export function normalizePlay(raw) {
  if (!raw || typeof raw !== "object") throw new Error("PlaySpec must be an object");
  const play = clonePlay(raw);
  play.schemaVersion = SCHEMA_VERSION;
  play.id = String(play.id || `play_${Date.now().toString(36)}`);
  play.name = String(play.name || "Untitled Play");
  play.tags = Array.isArray(play.tags) ? play.tags.map(String) : [];
  play.personnel = PERSONNEL_PRESETS[play.personnel] ? play.personnel : "11";
  play.playType = play.playType === "run" ? "run" : "pass";
  play.drop = {
    style: DROP_STYLES[play.drop?.style] ? play.drop.style : "3step",
    bootDir: play.drop?.bootDir === -1 ? -1 : 1,
  };
  play.protection = { slide: play.protection?.slide === 1 ? 1 : -1 };
  if (!Array.isArray(play.players) || play.players.length === 0) {
    throw new Error("PlaySpec must contain a players array");
  }
  play.players = play.players.map((p, i) => ({
    id: String(p.id || `p${i}`),
    label: String(p.label || `P${i}`),
    pos: POSITIONS.includes(p.pos) ? p.pos : "WR",
    num: Number.isFinite(Number(p.num)) ? Math.max(0, Math.min(99, Math.round(Number(p.num)))) : 80 + i,
    reportedEligible: !!p.reportedEligible,
    archetype: ARCHETYPES[p.archetype] ? p.archetype : p.pos === "OL" ? "olStarter" : p.pos === "QB" ? "starterQb" : "balancedBack",
    align: {
      dx: round2(Number(p.align?.dx) || 0),
      dy: Number.isFinite(Number(p.align?.dy ?? NaN)) ? round2(Number(p.align.dy)) : 0,
      onLos: Boolean(p.align?.onLos),
    },
  }));
  play.presnap = Array.isArray(play.presnap) ? play.presnap : [];
  play.assignments = play.assignments && typeof play.assignments === "object" ? play.assignments : defaultAssignmentsFor(play.players);
  if (!play.ballGraph || typeof play.ballGraph !== "object") {
    const qb = play.players.find((p) => p.pos === "QB") || play.players[0];
    play.ballGraph = {
      snapTo: qb.id,
      snapKind: "gun",
      entryNode: "n_pass",
      nodes: [{ id: "n_pass", actorId: qb.id, kind: play.playType === "run" ? "run" : "pass", reads: [] }],
      edges: [],
    };
  }
  return play;
}

export function serializePlay(play) {
  return JSON.stringify(normalizePlay(play), null, 2);
}

const PLAYER_ID = /^[A-Za-z][A-Za-z0-9_-]{0,31}$/;
export const MAX_POINTS = 24;
const MAX_JSON = 64 * 1024;
const ROLES = ["route", "block", "runner", "passer"];
const NODE_KINDS = ["pass", "transfer", "run"];
const MOTION_TRIGGERS = ["snapAtEnd", "snapOnCross"];

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isBetween = (v, lo, hi) => typeof v === "number" && v >= lo && v <= hi;
const isUnset = (v) => v === undefined || v === null;

function must(ok, message) {
  if (!ok) throw new Error(message);
}

function checkPoints(pts, what, min = 0) {
  must(Array.isArray(pts), `${what} is not a list of points.`);
  must(pts.length >= min, `${what} has no points.`);
  must(pts.length <= MAX_POINTS, `${what} has more than ${MAX_POINTS} points.`);
  pts.forEach((pt, i) => {
    const where = `${what}, point ${i + 1}`;
    must(isObject(pt), `${where} is not a point.`);
    must(isBetween(pt.dx, -54, 54) && isBetween(pt.dy, -40, 110), `${where} has no usable dx and dy.`);
    must(isUnset(pt.pace) || isBetween(pt.pace, 0.1, 2), `${where} has a bad pace.`);
    must(isUnset(pt.speedFrac) || isBetween(pt.speedFrac, 0.1, 2), `${where} has a bad speed.`);
    must(isUnset(pt.action) || Object.hasOwn(WAYPOINT_ACTIONS, pt.action), `${where} has an unknown action.`);
  });
}

function checkAssignment(a, who) {
  must(isObject(a), `${who} has no assignment.`);
  must(ROLES.includes(a.role), `${who} has an unknown assignment.`);
  if (a.role === "route") {
    must(isObject(a.route), `${who} has a route assignment and no route.`);
    checkPoints(a.route.pts, `${who}'s route`);
    must(isUnset(a.route.auto) || typeof a.route.auto === "boolean", `${who}'s route is broken.`);
    must(isUnset(a.route.releaseDelay) || isBetween(a.route.releaseDelay, 0, 10), `${who}'s route has a bad release delay.`);
  } else if (a.role === "runner") {
    must(isObject(a.run), `${who} carries the ball and has no run path.`);
    checkPoints(a.run.pts, `${who}'s run path`);
    must(isUnset(a.run.auto) || typeof a.run.auto === "boolean", `${who}'s run path is broken.`);
  } else if (a.role === "block") {
    must(isObject(a.block) && Object.hasOwn(BLOCK_KINDS, a.block.kind), `${who} has an unknown block.`);
    must(isUnset(a.block.dir) || [-1, 0, 1].includes(a.block.dir), `${who}'s block has a bad direction.`);
    if (!isUnset(a.block.pts)) checkPoints(a.block.pts, `${who}'s block path`);
  }
}

function checkPresnap(step, i, ids) {
  const where = `Pre-snap step ${i + 1}`;
  must(isObject(step), `${where} is not a step.`);
  if (step.kind === "motion") {
    must(ids.has(step.playerId), `${where} moves a player who is not in the play.`);
    must(isUnset(step.trigger) || MOTION_TRIGGERS.includes(step.trigger), `${where} has an unknown trigger.`);
    checkPoints(step.path, `${where}'s path`);
  } else if (step.kind === "shift") {
    must(Array.isArray(step.moves) && step.moves.length <= 11, `${where} is not a list of moves.`);
    must(isUnset(step.setPause) || isBetween(step.setPause, 0, 60), `${where} has a bad pause.`);
    for (const mv of step.moves) {
      must(isObject(mv) && ids.has(mv.playerId), `${where} moves a player who is not in the play.`);
      checkPoints(mv.path, `${where}'s path`);
    }
  } else {
    must(false, `${where} is an unknown kind.`);
  }
}

function checkBallGraph(graph, ids) {
  must(isObject(graph), "The play does not say who gets the ball.");
  must(ids.has(graph.snapTo), "The snap goes to a player who is not in the play.");
  must(isUnset(graph.snapKind) || SNAP_KINDS.includes(graph.snapKind), "The play has an unknown snap.");
  must(Array.isArray(graph.nodes) && graph.nodes.length <= 2 * MAX_STEPS + 3, "The play's ball steps are not a list.");
  must(isUnset(graph.edges) || (Array.isArray(graph.edges) && graph.edges.every(isObject)), "The play's ball steps are not joined up.");
  graph.nodes.forEach((n, i) => {
    const where = `Ball step ${i + 1}`;
    must(isObject(n), `${where} is not a step.`);
    must(NODE_KINDS.includes(n.kind), `${where} is an unknown kind.`);
    for (const key of ["actorId", "toId", "hotId", "checkdownId"]) {
      must((isUnset(n[key]) && key !== "actorId") || ids.has(n[key]), `${where} names a player who is not in the play.`);
    }
    if (!isUnset(n.reads) || n.kind === "pass") {
      must(Array.isArray(n.reads) && n.reads.length <= 11 && n.reads.every((id) => ids.has(id)), `${where} has a bad read order.`);
    }
    if (n.kind === "transfer" && !isUnset(n.at)) {
      must(isBetween(n.at, 0, MAX_POINTS), `${where} has no usable spot.`);
      if (!isUnset(n.toAt)) must(isBetween(n.toAt, 0, MAX_POINTS), `${where} has no usable place to get it.`);
      must(ids.has(n.toId) && n.toId !== n.actorId, `${where} does not say who gets the ball.`);
      must(n.mode === "handoff" || n.mode === "pitch", `${where} is neither a handoff nor a pitch.`);
      must(isUnset(n.read) || Object.hasOwn(READS, n.read), `${where} reads an unknown defender.`);
    }
    if (!isUnset(n.rpo)) must(isObject(n.rpo) && ids.has(n.rpo.toId) && (isUnset(n.rpo.orRun) || typeof n.rpo.orRun === "boolean"), `${where} has a bad throw off the run.`);
    if (!isUnset(n.runPath)) checkPoints(n.runPath, `${where}'s run path`);
    must(isUnset(n.timing) || (isObject(n.timing) && (isUnset(n.timing.afterSec) || isBetween(n.timing.afterSec, 0, 20))), `${where} has bad timing.`);
    for (const key of ["drop", "fakeTell"]) must(isUnset(n[key]) || isObject(n[key]), `${where} has a bad ${key}.`);
  });
}

// Reads a play that came from outside the running page: an import, or the
// browser's storage. All of it is checked before any of it is used, and the
// first thing wrong is thrown as a sentence a coach can read.
export function parsePlay(json) {
  let raw = json;
  if (typeof json === "string") {
    must(json.length <= MAX_JSON, "That is too long to be one play.");
    try {
      raw = JSON.parse(json);
    } catch {
      throw new Error("That is not valid JSON.");
    }
  }
  must(isObject(raw), "That is not a play.");
  must(isUnset(raw.schemaVersion) || typeof raw.schemaVersion === "number", "The play has a bad version number.");
  must(isUnset(raw.schemaVersion) || raw.schemaVersion <= SCHEMA_VERSION, "That play was made by a newer version of the Playbook Designer.");
  must(isUnset(raw.name) || typeof raw.name === "string", "The play's name is not text.");
  must(isUnset(raw.tags) || (Array.isArray(raw.tags) && raw.tags.length <= 24 && raw.tags.every((t) => typeof t === "string")), "The play's tags are not a list of words.");
  must(isUnset(raw.personnel) || Object.hasOwn(PERSONNEL_PRESETS, raw.personnel), "The play has an unknown personnel group.");
  must(isUnset(raw.playType) || raw.playType === "pass" || raw.playType === "run", "The play is neither a pass nor a run.");
  must(isUnset(raw.drop) || (isObject(raw.drop) && (isUnset(raw.drop.style) || Object.hasOwn(DROP_STYLES, raw.drop.style))), "The play has an unknown quarterback drop.");
  must(isUnset(raw.protection) || isObject(raw.protection), "The play has a bad line slide.");

  must(Array.isArray(raw.players), "The play has no players.");
  must(raw.players.length === 11, `A play needs 11 players. This one has ${raw.players.length}.`);
  const ids = new Set();
  raw.players.forEach((p, i) => {
    const who = `Player ${i + 1}`;
    must(isObject(p), `${who} is not a player.`);
    must(typeof p.id === "string" && PLAYER_ID.test(p.id) && !ids.has(p.id), `${who} has a missing or repeated id.`);
    must(typeof p.label === "string" && p.label.trim() !== "", `${who} has no label.`);
    must(POSITIONS.includes(p.pos), `${who} has an unknown position.`);
    must(isBetween(p.num, 0, 99), `${who} has a bad jersey number.`);
    must(isObject(p.align) && isBetween(p.align.dx, -27, 27) && isBetween(p.align.dy, -29, 5), `${who} has no usable spot on the field.`);
    ids.add(p.id);
  });

  must(isObject(raw.assignments), "The play has no assignments.");
  for (const p of raw.players) checkAssignment(Object.hasOwn(raw.assignments, p.id) ? raw.assignments[p.id] : null, p.label);
  must(Object.keys(raw.assignments).every((id) => ids.has(id)), "The play gives an assignment to a player who is not in it.");
  must(isUnset(raw.presnap) || (Array.isArray(raw.presnap) && raw.presnap.length <= 12), "The play's pre-snap steps are not a list.");
  (raw.presnap || []).forEach((step, i) => checkPresnap(step, i, ids));
  checkBallGraph(raw.ballGraph, ids);

  const play = normalizePlay(raw);
  play.name = play.name.trim().slice(0, MAX_NAME) || "Untitled Play";
  for (const p of play.players) p.label = p.label.trim().slice(0, 6);
  return play;
}

// Editable M1 Starter Plays: clean NFL concepts + motion + run + tackle-eligible.
// M2 expands this into the full 10-12 play Andy Reid trick-play Starter Kit.
export function starterPlays() {
  const plays = [
    buildSmashPlay(),
    buildTripsMeshPlay(),
    buildMotionFloodPlay(),
    buildPaCrossPlay(),
    buildInsideZonePlay(),
    buildTackleEligiblePlay(),
    buildFleaFlickerPlay(),
    buildHookAndLadderPlay(),
    buildZoneReadPlay(),
    buildSpeedOptionPlay(),
    buildRpoSlantPlay(),
  ];
  // Nobody drew these by hand, so the page may draw them again.
  for (const play of plays) for (const a of Object.values(play.assignments)) if (a.route || a.run) (a.route || a.run).auto = true;
  return plays;
}

function buildSmashPlay() {
  const players = buildPersonnelPlayers("11", "gun");
  return normalizePlay({
    id: "starter_gun_smash",
    name: "Gun Doubles Smash",
    tags: ["base", "pass", "cover2-beater"],
    personnel: "11",
    playType: "pass",
    drop: { style: "3step", bootDir: 1 },
    protection: { slide: -1 },
    players,
    presnap: [],
    assignments: {
      p0: { role: "block", block: { kind: "slideLeft", dir: -1 } },
      p1: { role: "block", block: { kind: "slideLeft", dir: -1 } },
      p2: { role: "block", block: { kind: "slideLeft", dir: -1 } },
      p3: { role: "block", block: { kind: "passPro", dir: 0 } },
      p4: { role: "block", block: { kind: "passPro", dir: 0 } },
      p5: { role: "passer" },
      p6: {
        role: "route",
        route: {
          releaseDelay: 0.65,
          pts: [
            { dx: -4.8, dy: 1.2, pace: 0.85, action: "run" },
            { dx: -8.5, dy: 3.5, pace: 0.9, action: "sit" },
          ],
        },
      },
      p7: {
        role: "route",
        route: {
          releaseDelay: 0,
          pts: [
            { dx: 4.5, dy: 10.0, pace: 1.0, action: "cut" },
            { dx: 15.5, dy: 18.0, pace: 1.0, action: "run" },
          ],
        },
      },
      p8: {
        role: "route",
        route: {
          releaseDelay: 0,
          pts: [
            { dx: -8.0, dy: 10.0, pace: 1.0, action: "cut" },
            { dx: -16.5, dy: 18.5, pace: 1.0, action: "run" },
          ],
        },
      },
      p9: {
        role: "route",
        route: {
          releaseDelay: 0,
          pts: [
            { dx: -16.0, dy: 6.0, pace: 1.0, action: "sit" },
          ],
        },
      },
      p10: {
        role: "route",
        route: {
          releaseDelay: 0,
          pts: [
            { dx: 15.0, dy: 6.0, pace: 1.0, action: "sit" },
          ],
        },
      },
    },
    ballGraph: {
      snapTo: "p5",
      snapKind: "gun",
      entryNode: "n_pass",
      nodes: [
        { id: "n_pass", actorId: "p5", kind: "pass", reads: ["p7", "p10", "p8", "p6"], hotId: "p10", checkdownId: "p6" },
      ],
      edges: [],
    },
  });
}

function buildTripsMeshPlay() {
  const players = buildPersonnelPlayers("11", "gun");
  // Trips right: X alone on the left, Y inline, H in the slot, and Z wide and off
  // the line so that Y stays the end man on the right and eligible.
  players[8].align = { dx: 9, dy: -1, onLos: false };
  players[10].align = { dx: 16, dy: -1, onLos: false };
  return normalizePlay({
    id: "starter_trips_mesh",
    name: "Trips Mesh Rail",
    tags: ["3rd-down", "pass", "man-beater"],
    personnel: "11",
    playType: "pass",
    drop: { style: "3step", bootDir: 1 },
    protection: { slide: -1 },
    players,
    presnap: [],
    assignments: {
      p0: { role: "block", block: { kind: "passPro", dir: 0 } },
      p1: { role: "block", block: { kind: "passPro", dir: 0 } },
      p2: { role: "block", block: { kind: "passPro", dir: 0 } },
      p3: { role: "block", block: { kind: "passPro", dir: 0 } },
      p4: { role: "block", block: { kind: "passPro", dir: 0 } },
      p5: { role: "passer" },
      p6: {
        role: "route",
        route: {
          releaseDelay: 0.1,
          pts: [
            { dx: -11.0, dy: -1.5, pace: 0.95, action: "cut" },
            { dx: -16.5, dy: 7.0, pace: 1.0, action: "run" },
            { dx: -17.5, dy: 21.0, pace: 1.0, action: "run" },
          ],
        },
      },
      p7: {
        role: "route",
        route: {
          releaseDelay: 0,
          pts: [
            { dx: 3.5, dy: 4.5, pace: 1.0, action: "cut" },
            { dx: -7.5, dy: 5.5, pace: 1.0, action: "run" },
            { dx: -15.5, dy: 7.0, pace: 1.0, action: "run" },
          ],
        },
      },
      p8: {
        role: "route",
        route: {
          releaseDelay: 0,
          pts: [
            { dx: 9.0, dy: 11.5, pace: 1.0, action: "cut" },
            { dx: 0.5, dy: 12.0, pace: 1.0, action: "sit" },
          ],
        },
      },
      p9: {
        role: "route",
        route: {
          releaseDelay: 0,
          pts: [
            { dx: -14.5, dy: 4.0, pace: 1.0, action: "cut" },
            { dx: 1.5, dy: 5.0, pace: 1.0, action: "run" },
            { dx: 13.0, dy: 6.5, pace: 1.0, action: "run" },
          ],
        },
      },
      p10: {
        role: "route",
        route: {
          releaseDelay: 0,
          pts: [
            { dx: 16.0, dy: 11.0, pace: 1.0, action: "stemFake" },
            { dx: 12.0, dy: 23.0, pace: 1.0, action: "run" },
          ],
        },
      },
    },
    ballGraph: {
      snapTo: "p5",
      snapKind: "gun",
      entryNode: "n_pass",
      nodes: [
        { id: "n_pass", actorId: "p5", kind: "pass", reads: ["p6", "p9", "p8", "p7"], hotId: "p9", checkdownId: "p7" },
      ],
      edges: [],
    },
  });
}

function buildMotionFloodPlay() {
  const players = buildPersonnelPlayers("11", "gun");
  return normalizePlay({
    id: "starter_motion_flood",
    name: "Jet Motion Flood Right",
    tags: ["motion", "pass", "zone-beater"],
    personnel: "11",
    playType: "pass",
    drop: { style: "boot", bootDir: 1 },
    protection: { slide: -1 },
    players,
    presnap: [
      {
        kind: "motion",
        playerId: "p8",
        trigger: "snapOnCross",
        path: [
          { dx: -1.5, dy: -1.8, speedFrac: 0.85 },
          { dx: 5.5, dy: -1.8, speedFrac: 0.92 },
        ],
      },
    ],
    assignments: {
      p0: { role: "block", block: { kind: "slideLeft", dir: -1 } },
      p1: { role: "block", block: { kind: "slideLeft", dir: -1 } },
      p2: { role: "block", block: { kind: "slideLeft", dir: -1 } },
      p3: { role: "block", block: { kind: "slideLeft", dir: -1 } },
      p4: { role: "block", block: { kind: "passPro", dir: 0 } },
      p5: { role: "passer" },
      p6: { role: "block", block: { kind: "passPro", dir: 0 } },
      p7: {
        role: "route",
        route: {
          releaseDelay: 0.25,
          pts: [
            { dx: 4.8, dy: 11.0, pace: 1.0, action: "cut" },
            { dx: 15.8, dy: 13.5, pace: 1.0, action: "run" },
          ],
        },
      },
      p8: {
        role: "route",
        route: {
          releaseDelay: 0,
          pts: [
            { dx: 12.5, dy: 1.5, pace: 1.0, action: "run" },
            { dx: 17.5, dy: 3.8, pace: 1.0, action: "run" },
          ],
        },
      },
      p9: {
        role: "route",
        route: {
          releaseDelay: 0,
          pts: [
            { dx: -15.5, dy: 10.0, pace: 1.0, action: "cut" },
            { dx: -4.0, dy: 16.5, pace: 1.0, action: "run" },
          ],
        },
      },
      p10: {
        role: "route",
        route: {
          releaseDelay: 0,
          pts: [
            { dx: 15.8, dy: 12.0, pace: 1.0, action: "run" },
            { dx: 16.5, dy: 26.0, pace: 1.0, action: "run" },
          ],
        },
      },
    },
    ballGraph: {
      snapTo: "p5",
      snapKind: "gun",
      entryNode: "n_pass",
      nodes: [
        { id: "n_pass", actorId: "p5", kind: "pass", reads: ["p7", "p8", "p10"], hotId: "p8", checkdownId: "p8" },
      ],
      edges: [],
    },
  });
}

function buildPaCrossPlay() {
  const players = buildPersonnelPlayers("12", "under");
  return normalizePlay({
    id: "starter_pa_cross",
    name: "12 Personnel PA Deep Cross",
    tags: ["play-action", "shot", "pass"],
    personnel: "12",
    playType: "pass",
    drop: { style: "pa", bootDir: 1 },
    protection: { slide: 1 },
    players,
    presnap: [],
    assignments: {
      p0: { role: "block", block: { kind: "passPro", dir: 0 } },
      p1: { role: "block", block: { kind: "passPro", dir: 0 } },
      p2: { role: "block", block: { kind: "slideRight", dir: 1 } },
      p3: { role: "block", block: { kind: "slideRight", dir: 1 } },
      p4: { role: "block", block: { kind: "slideRight", dir: 1 } },
      p5: { role: "passer" },
      p6: { role: "block", block: { kind: "passPro", dir: 0 } },
      p7: {
        role: "route",
        route: {
          releaseDelay: 0.65,
          pts: [
            { dx: 6.5, dy: 2.5, pace: 0.85, action: "run" },
            { dx: 13.0, dy: 5.5, pace: 0.9, action: "sit" },
          ],
        },
      },
      p8: { role: "block", block: { kind: "passPro", dir: 0 } },
      p9: {
        role: "route",
        route: {
          releaseDelay: 0,
          pts: [
            { dx: -14.5, dy: 11.5, pace: 1.0, action: "cut" },
            { dx: 1.0, dy: 17.0, pace: 1.0, action: "run" },
            { dx: 14.0, dy: 20.5, pace: 1.0, action: "run" },
          ],
        },
      },
      p10: {
        role: "route",
        route: {
          releaseDelay: 0,
          pts: [
            { dx: 15.0, dy: 13.0, pace: 1.0, action: "cut" },
            { dx: 4.0, dy: 27.0, pace: 1.0, action: "run" },
          ],
        },
      },
    },
    ballGraph: {
      snapTo: "p5",
      snapKind: "under",
      entryNode: "n_pass",
      nodes: [
        { id: "n_pass", actorId: "p5", kind: "pass", reads: ["p10", "p9", "p7"], hotId: "p7", checkdownId: "p7" },
      ],
      edges: [],
    },
  });
}

function buildInsideZonePlay() {
  const players = buildPersonnelPlayers("11", "gun");
  return normalizePlay({
    id: "starter_inside_zone",
    name: "Gun Inside Zone Right",
    tags: ["base", "run"],
    personnel: "11",
    playType: "run",
    drop: { style: "quick", bootDir: 1 },
    protection: { slide: 1 },
    players,
    presnap: [],
    assignments: {
      p0: { role: "block", block: { kind: "runDrive", dir: 1 } },
      p1: { role: "block", block: { kind: "runDrive", dir: 1 } },
      p2: { role: "block", block: { kind: "runDrive", dir: 1 } },
      p3: { role: "block", block: { kind: "runDrive", dir: 1 } },
      p4: { role: "block", block: { kind: "runDrive", dir: 1 } },
      p5: { role: "passer" },
      p6: {
        role: "runner",
        run: {
          pts: [
            { dx: 0.4, dy: -3.2 },
            { dx: 1.9, dy: 0.6 },
            { dx: 3.2, dy: 8.5 },
          ],
        },
      },
      p7: { role: "block", block: { kind: "runDrive", dir: 1 } },
      p8: { role: "block", block: { kind: "stalk", dir: 0 } },
      p9: { role: "block", block: { kind: "stalk", dir: 0 } },
      p10: { role: "block", block: { kind: "stalk", dir: 0 } },
    },
    ballGraph: {
      snapTo: "p5",
      snapKind: "gun",
      entryNode: "n_handoff",
      nodes: [
        { id: "n_handoff", actorId: "p5", kind: "transfer", mode: "handoff", toId: "p6", timing: { afterSec: 0.36 } },
        { id: "n_run", actorId: "p6", kind: "run", runPath: [{ dx: 1.9, dy: 0.6 }, { dx: 3.2, dy: 8.5 }] },
      ],
      edges: [{ from: "n_handoff", to: "n_run", on: "complete" }],
    },
  });
}

function buildTackleEligiblePlay() {
  const players = buildPersonnelPlayers("heavy", "under");
  return normalizePlay({
    id: "starter_tackle_eligible",
    name: "Heavy #70 Eligible Leak",
    tags: ["red-zone", "tackle-eligible", "pass"],
    personnel: "heavy",
    playType: "pass",
    drop: { style: "pa", bootDir: 1 },
    protection: { slide: -1 },
    players,
    presnap: [],
    assignments: {
      p0: { role: "block", block: { kind: "passPro", dir: 0 } },
      p1: { role: "block", block: { kind: "passPro", dir: 0 } },
      p2: { role: "block", block: { kind: "passPro", dir: 0 } },
      p3: { role: "block", block: { kind: "passPro", dir: 0 } },
      p4: { role: "block", block: { kind: "passPro", dir: 0 } },
      p5: { role: "passer" },
      p6: { role: "block", block: { kind: "passPro", dir: 0 } },
      p7: {
        role: "route",
        route: {
          releaseDelay: 0.75,
          pts: [
            { dx: 5.0, dy: 3.5, pace: 0.9, action: "cut" },
            { dx: 14.5, dy: 9.5, pace: 1.0, action: "run" },
          ],
        },
      },
      p8: { role: "block", block: { kind: "passPro", dir: 0 } },
      p9: {
        role: "route",
        route: {
          releaseDelay: 0,
          pts: [
            { dx: -13.5, dy: 9.0, pace: 1.0, action: "cut" },
            { dx: -2.0, dy: 14.5, pace: 1.0, action: "run" },
          ],
        },
      },
      p10: {
        role: "route",
        route: {
          releaseDelay: 0,
          pts: [
            { dx: 14.0, dy: 11.0, pace: 1.0, action: "cut" },
            { dx: 2.0, dy: 21.0, pace: 1.0, action: "run" },
          ],
        },
      },
    },
    ballGraph: {
      snapTo: "p5",
      snapKind: "under",
      entryNode: "n_pass",
      nodes: [
        { id: "n_pass", actorId: "p5", kind: "pass", reads: ["p7", "p10", "p9"], hotId: "p7", checkdownId: "p7" },
      ],
      edges: [],
    },
  });
}

const block = (kind, dir = 0) => ({ role: "block", block: { kind, dir } });
const route = (pts, releaseDelay = 0) => ({ role: "route", route: { releaseDelay, pts: pts.map(([dx, dy, action = "run", pace = 1]) => ({ dx, dy, pace, action })) } });
const carry = (pts) => ({ role: "runner", run: { pts: pts.map(([dx, dy]) => ({ dx, dy })) } });
const line = (kind, dir) => Object.fromEntries(["p0", "p1", "p2", "p3", "p4"].map((id) => [id, block(kind, dir)]));
const give = (id, mode, actorId, toId, at, read) => ({ id, kind: "transfer", mode, actorId, toId, at, ...(read ? { read } : {}) });

function buildBallPlay({ id, name, tags, playType, drop = "quick", back = null, assignments, nodes }) {
  const players = buildPersonnelPlayers("11", "gun");
  if (back) Object.assign(players[6].align, back);
  return normalizePlay({
    id,
    name,
    tags,
    personnel: "11",
    playType,
    drop: { style: drop, bootDir: 1 },
    protection: { slide: 1 },
    players,
    presnap: [],
    assignments,
    ballGraph: { snapTo: "p5", snapKind: "gun", entryNode: nodes[0].id, nodes, edges: [] },
  });
}

// The back takes the handoff to the line, turns and pitches it back.
function buildFleaFlickerPlay() {
  return buildBallPlay({
    id: "starter_flea_flicker",
    name: "Flea Flicker",
    tags: ["trick", "shot", "pass"],
    playType: "pass",
    drop: "3step",
    assignments: {
      ...line("passPro"),
      p5: { role: "passer" },
      p6: carry([[0.5, -4], [1.5, -2]]),
      p7: block("passPro"),
      p8: route([[-8, 5, "cut"], [-1, 7, "sit"]], 0.9),
      p9: route([[-15, 13, "cut"], [0, 27]]),
      p10: route([[15, 16, "cut"], [16, 13, "sit"]]),
    },
    nodes: [
      give("b1", "handoff", "p5", "p6", 0),
      give("b2", "pitch", "p6", "p5", 2),
      { id: "n_pass", actorId: "p5", kind: "pass", reads: ["p9", "p10", "p8"], hotId: "p8", checkdownId: "p8" },
    ],
  });
}

// X hooks up and laterals to H, who comes underneath him at full speed.
function buildHookAndLadderPlay() {
  return buildBallPlay({
    id: "starter_hook_and_ladder",
    name: "Hook and Ladder",
    tags: ["trick", "pass"],
    playType: "pass",
    drop: "3step",
    assignments: {
      ...line("passPro"),
      p5: { role: "passer" },
      p6: block("passPro"),
      p7: route([[4, 9, "cut"], [12, 10]]),
      p8: route([[-8, 4, "cut"], [-14, 7], [-21, 12], [-22, 26]]),
      p9: route([[-16, 12, "cut"], [-15, 10, "sit"]]),
      p10: route([[15, 12, "cut"], [5, 14]]),
    },
    nodes: [
      { id: "n_pass", actorId: "p5", kind: "pass", reads: ["p9", "p10", "p7"], hotId: "p9", checkdownId: "p7" },
      give("b1", "pitch", "p9", "p8", 2),
    ],
  });
}

const stalk = () => block("stalk");

function buildZoneReadPlay() {
  return buildBallPlay({
    id: "starter_zone_read",
    name: "Zone Read",
    tags: ["option", "run"],
    playType: "run",
    assignments: {
      ...line("runDrive", 1),
      p5: carry([[-4, -3], [-6, 1], [-7, 10]]),
      p6: carry([[0.4, -3.2], [1.9, 0.6], [3.2, 8.5]]),
      p7: block("runDrive", 1),
      p8: stalk(),
      p9: stalk(),
      p10: stalk(),
    },
    nodes: [give("b1", "handoff", "p5", "p6", 0, "endL")],
  });
}

function buildSpeedOptionPlay() {
  return buildBallPlay({
    id: "starter_speed_option",
    name: "Speed Option",
    tags: ["option", "run"],
    playType: "run",
    back: { dx: 2, dy: -5 },
    assignments: {
      ...line("runDrive", 1),
      p5: carry([[3, -4], [5, -2], [6, 3], [7, 12]]),
      p6: carry([[6, -5], [10, -4], [11, 2], [11, 12]]),
      p7: block("runDrive", 1),
      p8: stalk(),
      p9: stalk(),
      p10: stalk(),
    },
    nodes: [give("b1", "pitch", "p5", "p6", 2, "endR")],
  });
}

function buildRpoSlantPlay() {
  return buildBallPlay({
    id: "starter_rpo_slant",
    name: "Inside Zone RPO Slant",
    tags: ["option", "rpo", "run"],
    playType: "run",
    assignments: {
      ...line("runDrive", 1),
      p5: { role: "passer" },
      p6: carry([[0.4, -3.2], [1.9, 0.6], [3.2, 8.5]]),
      p7: block("runDrive", 1),
      p8: route([[-8, 2, "cut"], [-1, 6.5]]),
      p9: stalk(),
      p10: stalk(),
    },
    nodes: [
      give("b1", "handoff", "p5", "p6", 0, "lbL"),
      { id: "n_pass", actorId: "p5", kind: "pass", reads: ["p8"], hotId: "p8", checkdownId: "p8", rpo: { toId: "p8", orRun: false } },
    ],
  });
}
