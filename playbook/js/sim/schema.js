// PlaySpec v1 data model: LOS- and ball-relative play representation for
// Playbook Designer. Every coordinate is relative to { ballX, los }:
//   dx: yards right of ballX (negative = left, positive = right)
//   dy: yards downfield from los (negative = backfield, positive = downfield)
// All simulation modules use qb/js/sim/math.js for cross-engine determinism.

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

// Default base OL + QB + skill alignments per personnel preset.
function olLine() {
  return [
    { id: "p0", label: "LT", pos: "OL", num: 71, reportedEligible: false, archetype: "olStarter", align: { dx: -2.6, dy: -0.3, onLos: true } },
    { id: "p1", label: "LG", pos: "OL", num: 65, reportedEligible: false, archetype: "olStarter", align: { dx: -1.3, dy: -0.25, onLos: true } },
    { id: "p2", label: "C", pos: "OL", num: 52, reportedEligible: false, archetype: "olStarter", align: { dx: 0.0, dy: -0.15, onLos: true } },
    { id: "p3", label: "RG", pos: "OL", num: 64, reportedEligible: false, archetype: "olStarter", align: { dx: 1.3, dy: -0.25, onLos: true } },
    { id: "p4", label: "RT", pos: "OL", num: 74, reportedEligible: false, archetype: "olStarter", align: { dx: 2.6, dy: -0.3, onLos: true } },
  ];
}

export function buildPersonnelPlayers(personnel = "11", snapKind = "gun") {
  const qbDy = snapKind === "under" ? -1.15 : snapKind === "pistol" ? -3.8 : -4.8;
  const qb = { id: "p5", label: "QB", pos: "QB", num: 15, reportedEligible: false, archetype: "starterQb", align: { dx: 0, dy: qbDy, onLos: false } };
  const base = [...olLine(), qb];

  if (personnel === "12") {
    return [
      ...base,
      { id: "p6", label: "RB", pos: "RB", num: 22, reportedEligible: false, archetype: "balancedBack", align: { dx: -1.6, dy: qbDy - 0.6, onLos: false } },
      { id: "p7", label: "Y", pos: "TE", num: 87, reportedEligible: false, archetype: "moveTe", align: { dx: 3.9, dy: -0.35, onLos: true } },
      { id: "p8", label: "U", pos: "TE", num: 81, reportedEligible: false, archetype: "blockingTe", align: { dx: -4.1, dy: -1.25, onLos: false } },
      { id: "p9", label: "X", pos: "WR", num: 11, reportedEligible: false, archetype: "speedWr", align: { dx: -15.5, dy: -0.35, onLos: true } },
      { id: "p10", label: "Z", pos: "WR", num: 17, reportedEligible: false, archetype: "possessionWr", align: { dx: 14.5, dy: -1.3, onLos: false } },
    ];
  }
  if (personnel === "13") {
    return [
      ...base,
      { id: "p6", label: "RB", pos: "RB", num: 22, reportedEligible: false, archetype: "powerBack", align: { dx: 0, dy: qbDy - 2.3, onLos: false } },
      { id: "p7", label: "Y", pos: "TE", num: 87, reportedEligible: false, archetype: "moveTe", align: { dx: 3.9, dy: -0.35, onLos: true } },
      { id: "p8", label: "U", pos: "TE", num: 81, reportedEligible: false, archetype: "blockingTe", align: { dx: 5.2, dy: -1.35, onLos: false } },
      { id: "p9", label: "F", pos: "TE", num: 84, reportedEligible: false, archetype: "blockingTe", align: { dx: -3.9, dy: -0.35, onLos: true } },
      { id: "p10", label: "X", pos: "WR", num: 11, reportedEligible: false, archetype: "speedWr", align: { dx: -14.5, dy: -1.3, onLos: false } },
    ];
  }
  if (personnel === "21") {
    return [
      ...base,
      { id: "p6", label: "RB", pos: "RB", num: 22, reportedEligible: false, archetype: "balancedBack", align: { dx: 0, dy: qbDy - 3.6, onLos: false } },
      { id: "p7", label: "FB", pos: "FB", num: 44, reportedEligible: false, archetype: "powerBack", align: { dx: 0, dy: qbDy - 1.9, onLos: false } },
      { id: "p8", label: "Y", pos: "TE", num: 87, reportedEligible: false, archetype: "moveTe", align: { dx: 3.9, dy: -0.35, onLos: true } },
      { id: "p9", label: "X", pos: "WR", num: 11, reportedEligible: false, archetype: "speedWr", align: { dx: -15.5, dy: -0.35, onLos: true } },
      { id: "p10", label: "Z", pos: "WR", num: 17, reportedEligible: false, archetype: "possessionWr", align: { dx: 14.5, dy: -1.3, onLos: false } },
    ];
  }
  if (personnel === "22") {
    return [
      ...base,
      { id: "p6", label: "RB", pos: "RB", num: 22, reportedEligible: false, archetype: "powerBack", align: { dx: 0, dy: qbDy - 3.6, onLos: false } },
      { id: "p7", label: "FB", pos: "FB", num: 44, reportedEligible: false, archetype: "powerBack", align: { dx: 1.4, dy: qbDy - 1.9, onLos: false } },
      { id: "p8", label: "Y", pos: "TE", num: 87, reportedEligible: false, archetype: "blockingTe", align: { dx: 3.9, dy: -0.35, onLos: true } },
      { id: "p9", label: "U", pos: "TE", num: 81, reportedEligible: false, archetype: "moveTe", align: { dx: -3.9, dy: -0.35, onLos: true } },
      { id: "p10", label: "X", pos: "WR", num: 11, reportedEligible: false, archetype: "speedWr", align: { dx: -14.5, dy: -1.3, onLos: false } },
    ];
  }
  if (personnel === "10") {
    return [
      ...base,
      { id: "p6", label: "RB", pos: "RB", num: 22, reportedEligible: false, archetype: "balancedBack", align: { dx: -1.8, dy: qbDy - 0.3, onLos: false } },
      { id: "p7", label: "H", pos: "WR", num: 8, reportedEligible: false, archetype: "speedWr", align: { dx: -8.5, dy: -1.25, onLos: false } },
      { id: "p8", label: "Y", pos: "WR", num: 14, reportedEligible: false, archetype: "possessionWr", align: { dx: 8.5, dy: -1.25, onLos: false } },
      { id: "p9", label: "X", pos: "WR", num: 11, reportedEligible: false, archetype: "speedWr", align: { dx: -16.2, dy: -0.35, onLos: true } },
      { id: "p10", label: "Z", pos: "WR", num: 17, reportedEligible: false, archetype: "possessionWr", align: { dx: 16.2, dy: -0.35, onLos: true } },
    ];
  }
  if (personnel === "00") {
    return [
      ...base,
      { id: "p6", label: "F", pos: "WR", num: 4, reportedEligible: false, archetype: "speedWr", align: { dx: 5.5, dy: -1.35, onLos: false } },
      { id: "p7", label: "H", pos: "WR", num: 8, reportedEligible: false, archetype: "speedWr", align: { dx: -8.2, dy: -1.3, onLos: false } },
      { id: "p8", label: "Y", pos: "WR", num: 14, reportedEligible: false, archetype: "possessionWr", align: { dx: 11.2, dy: -1.25, onLos: false } },
      { id: "p9", label: "X", pos: "WR", num: 11, reportedEligible: false, archetype: "speedWr", align: { dx: -16.5, dy: -0.35, onLos: true } },
      { id: "p10", label: "Z", pos: "WR", num: 17, reportedEligible: false, archetype: "possessionWr", align: { dx: 16.8, dy: -0.35, onLos: true } },
    ];
  }
  if (personnel === "heavy") {
    return [
      ...base,
      { id: "p6", label: "RB", pos: "RB", num: 22, reportedEligible: false, archetype: "powerBack", align: { dx: 0, dy: qbDy - 2.6, onLos: false } },
      { id: "p7", label: "T6", pos: "OL", num: 70, reportedEligible: true, archetype: "olStarter", align: { dx: 3.9, dy: -0.35, onLos: true } },
      { id: "p8", label: "Y", pos: "TE", num: 87, reportedEligible: false, archetype: "blockingTe", align: { dx: -3.9, dy: -0.35, onLos: true } },
      { id: "p9", label: "X", pos: "WR", num: 11, reportedEligible: false, archetype: "speedWr", align: { dx: -14.2, dy: -1.35, onLos: false } },
      { id: "p10", label: "Z", pos: "WR", num: 17, reportedEligible: false, archetype: "possessionWr", align: { dx: 13.5, dy: -1.35, onLos: false } },
    ];
  }
  // Default: 11 personnel (1 RB, 1 TE, 3 WR)
  return [
    ...base,
    { id: "p6", label: "RB", pos: "RB", num: 22, reportedEligible: false, archetype: "balancedBack", align: { dx: -1.8, dy: qbDy - 0.3, onLos: false } },
    { id: "p7", label: "Y", pos: "TE", num: 87, reportedEligible: false, archetype: "moveTe", align: { dx: 3.9, dy: -0.35, onLos: true } },
    { id: "p8", label: "H", pos: "WR", num: 8, reportedEligible: false, archetype: "speedWr", align: { dx: -8.2, dy: -1.25, onLos: false } },
    { id: "p9", label: "X", pos: "WR", num: 11, reportedEligible: false, archetype: "speedWr", align: { dx: -16.0, dy: -0.35, onLos: true } },
    { id: "p10", label: "Z", pos: "WR", num: 17, reportedEligible: false, archetype: "possessionWr", align: { dx: 15.2, dy: -1.3, onLos: false } },
  ];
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

export function createBlankPlay({ name = "New Custom Play", personnel = "11", snapKind = "gun" } = {}) {
  const players = buildPersonnelPlayers(personnel, snapKind);
  const assignments = defaultAssignmentsFor(players);
  const reads = players
    .filter((p) => p.pos !== "OL" && p.pos !== "QB" && assignments[p.id]?.role === "route")
    .slice(0, 3)
    .map((p) => p.id);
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
          checkdownId: "p6",
        },
      ],
      edges: [],
    },
  };
}

export function clonePlay(play) {
  return JSON.parse(JSON.stringify(play));
}

export function mirrorPlay(play) {
  const m = clonePlay(play);
  if (m.name) {
    if (/\bRight\b/.test(m.name)) m.name = m.name.replace(/\bRight\b/, "Left");
    else if (/\bLeft\b/.test(m.name)) m.name = m.name.replace(/\bLeft\b/, "Right");
    else if (!/\(Flipped\)$/.test(m.name)) m.name = `${m.name} (Flipped)`;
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
      dy: round2(Number(p.align?.dy) || -0.35),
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

export function parsePlay(json) {
  const parsed = typeof json === "string" ? JSON.parse(json) : json;
  return normalizePlay(parsed);
}

// Editable M1 Starter Plays: clean NFL concepts + motion + run + tackle-eligible.
// M2 expands this into the full 10-12 play Andy Reid trick-play Starter Kit.
export function starterPlays() {
  return [
    buildSmashPlay(),
    buildTripsMeshPlay(),
    buildMotionFloodPlay(),
    buildPaCrossPlay(),
    buildInsideZonePlay(),
    buildTackleEligiblePlay(),
  ];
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
            { dx: 15.2, dy: 6.0, pace: 1.0, action: "sit" },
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
  // Trips right: X solo left, Y inline right, H slot right, Z wide right
  players[7].align = { dx: 3.9, dy: -0.35, onLos: true }; // Y
  players[8].align = { dx: 9.2, dy: -1.25, onLos: false }; // H
  players[9].align = { dx: -16.0, dy: -0.35, onLos: true }; // X
  players[10].align = { dx: 16.0, dy: -1.25, onLos: false }; // Z (off LOS so Y stays uncovered? Wait: if Y is on LOS and Z is off LOS, Y is right end! Legal!)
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
            { dx: 14.5, dy: 13.0, pace: 1.0, action: "cut" },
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
            { dx: 13.5, dy: 11.0, pace: 1.0, action: "cut" },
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
