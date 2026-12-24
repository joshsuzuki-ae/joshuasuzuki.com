// Verified Real NFL Situations for Playbook Designer.
// Pure simulation & data module — zero DOM dependencies, deterministic math only.
import { CENTER_X } from "../../../qb/js/sim/field.js";
import { COVERAGES } from "../../../qb/js/sim/defense.js";
import { buildPersonnelPlayers, clonePlay, normalizePlay } from "./schema.js";
import { checkPlayLegality } from "./nfl-rules.js";
import { runSandboxPlay } from "./runner.js";

export const COMPARISON_SNAPS = 100;
export const COMPARISON_SEED_BASE = 701;
export const COMPARISON_SEED_STEP = 37;
export const MATCHUP_ALPHA = 0.05;

const block = (kind, dir = 0) => ({ role: "block", block: { kind, dir } });
const route = (pts, releaseDelay = 0) => ({
  role: "route",
  route: { releaseDelay, pts: pts.map(([dx, dy, action = "run", pace = 1]) => ({ dx, dy, pace, action })) },
});
const carry = (pts) => ({ role: "runner", run: { pts: pts.map(([dx, dy]) => ({ dx, dy })) } });
const line = (kind, dir = 0) => Object.fromEntries(["p0", "p1", "p2", "p3", "p4"].map((id) => [id, block(kind, dir)]));
const give = (id, mode, actorId, toId, at) => ({ id, kind: "transfer", mode, actorId, toId, at });

function place(players, spots) {
  for (const p of players) {
    const s = spots[p.id];
    if (!s) continue;
    p.align = { dx: s.dx, dy: s.dy, onLos: s.dy === 0 };
    if (s.label) p.label = s.label;
    if (s.pos) p.pos = s.pos;
    if (s.num !== undefined) p.num = s.num;
    if (s.archetype) p.archetype = s.archetype;
  }
  return players;
}

// 1. Super Bowl XLIX — SEA vs NE, 2nd & Goal at NE 1, 0:26 Q4
function buildSb49Play() {
  const players = place(buildPersonnelPlayers("11", "gun"), {
    p5: { dx: 0, dy: -5, num: 3, archetype: "dualThreatQb" },
    p6: { dx: -2, dy: -5, num: 24, archetype: "powerBack" },
    p7: { dx: -3, dy: 0, num: 82, archetype: "moveTe" },
    p8: { dx: 7, dy: -1, num: 89, archetype: "possessionWr" },
    p9: { dx: 12, dy: -1, num: 83, archetype: "speedWr" },
    p10: { dx: 11, dy: 0, num: 15, archetype: "possessionWr" },
  });
  return normalizePlay({
    id: "coach_sb49_at_the_one",
    name: "Quick Slant-Flat Pick (SEA)",
    tags: ["situation", "goal-line", "pass"],
    personnel: "11",
    playType: "pass",
    drop: { style: "quick", bootDir: 1 },
    protection: { slide: 1 },
    players,
    presnap: [
      { kind: "motion", playerId: "p8", trigger: "snapAtEnd", path: [{ dx: -11, dy: -1, speedFrac: 0.85 }] },
    ],
    assignments: {
      ...line("passPro"),
      p5: { role: "passer" },
      p6: route([[-6, -2, "run"], [-12, 2, "run"]]),
      p7: route([[-3, 3, "cut"], [-1, 7, "sit"]]),
      p8: route([[-11, 2, "cut"], [-16, 4, "run"]]),
      p9: route([[11, 1, "cut"], [4, 4, "run"]]),
      p10: route([[11, 3, "run"], [12, 7, "sit"]]),
    },
    ballGraph: {
      snapTo: "p5",
      snapKind: "gun",
      entryNode: "n_pass",
      nodes: [{ id: "n_pass", actorId: "p5", kind: "pass", reads: ["p9", "p8", "p7", "p6"], hotId: "p9", checkdownId: "p6" }],
      edges: [],
    },
  });
}

// 2. Super Bowl LII — PHI vs NE, 4th & Goal at NE 1, 0:38 Q2 ("Philly Special")
// Verified 12 personnel: Foles (#9), Clement (#30), Burton (#88), Ertz (#86), Torrey Smith (#82), Alshon Jeffery (#17).
function buildSb52PhillySpecial() {
  const players = place(buildPersonnelPlayers("12", "gun"), {
    p5: { dx: 2, dy: -1, num: 9, archetype: "starterQb" },
    p6: { dx: 0, dy: -5, num: 30, archetype: "balancedBack" },
    p7: { dx: -5, dy: -2, num: 88, archetype: "moveTe" },
    p8: { dx: -8, dy: -1, num: 86, archetype: "blockingTe" },
    p9: { dx: -12, dy: 0, num: 82, archetype: "speedWr" },
    p10: { dx: 14, dy: 0, num: 17, archetype: "possessionWr" },
  });
  return normalizePlay({
    id: "coach_sb52_philly_special",
    name: "Philly Special (PHI)",
    tags: ["situation", "goal-line", "trick", "pass"],
    personnel: "12",
    playType: "pass",
    drop: { style: "quick", bootDir: 1 },
    protection: { slide: 1 },
    players,
    presnap: [],
    assignments: {
      ...line("passPro"),
      p5: route([[5, 1, "run"], [11, 5, "sit"]], 0.35),
      p6: carry([[-2, -5], [-6, -4], [-9, -1]]),
      p7: carry([[-3, -6], [2, -6], [7, -5]]),
      p8: block("passPro"),
      p9: route([[-10, 4, "cut"], [-1, 7, "sit"]]),
      p10: route([[13, 3, "cut"], [6, 8, "run"]]),
    },
    ballGraph: {
      snapTo: "p6",
      snapKind: "gun",
      entryNode: "b1",
      nodes: [
        give("b1", "pitch", "p6", "p7", 1),
        { id: "n_pass", actorId: "p7", kind: "pass", reads: ["p5", "p9", "p10"], hotId: "p5", checkdownId: "p9" },
      ],
      edges: [],
    },
  });
}

// 3. Super Bowl LVIII — KC vs SF, 1st & Goal at SF 3, 0:06 OT ("Tom & Jerry")
// Verified Tiger 12 personnel: Mahomes (#15), McKinnon (#1), Kelce (#87), Gray (#83), Rice (#4), Hardman (#12).
function buildSb58TomAndJerry() {
  const players = place(buildPersonnelPlayers("12", "gun"), {
    p5: { dx: 0, dy: -5, num: 15, archetype: "dualThreatQb" },
    p6: { dx: 2, dy: -5, num: 1, archetype: "balancedBack" },
    p7: { dx: 4, dy: 0, num: 87, archetype: "moveTe" },
    p8: { dx: 6, dy: -1, num: 83, archetype: "moveTe" },
    p9: { dx: -13, dy: 0, num: 4, archetype: "speedWr" },
    p10: { dx: 11, dy: -1, num: 12, archetype: "speedWr" },
  });
  return normalizePlay({
    id: "coach_sb58_tom_and_jerry",
    name: "Tom & Jerry (KC)",
    tags: ["situation", "goal-line", "motion", "pass"],
    personnel: "12",
    playType: "pass",
    drop: { style: "quick", bootDir: 1 },
    protection: { slide: 1 },
    players,
    presnap: [
      {
        kind: "motion",
        playerId: "p10",
        trigger: "snapOnCross",
        path: [
          { dx: 6, dy: -1, speedFrac: 0.85 },
          { dx: 9, dy: -1, speedFrac: 0.9 },
        ],
      },
    ],
    assignments: {
      ...line("passPro"),
      p5: { role: "passer" },
      p6: block("passPro"),
      p7: route([[5, 4, "cut"], [10, 8, "sit"]]),
      p8: route([[5, 3, "cut"], [-1, 6, "sit"]]),
      p9: route([[-13, 5, "cut"], [-8, 8, "sit"]]),
      p10: route([[14, 1, "cut"], [17, 5, "run"]]),
    },
    ballGraph: {
      snapTo: "p5",
      snapKind: "gun",
      entryNode: "n_pass",
      nodes: [{ id: "n_pass", actorId: "p5", kind: "pass", reads: ["p10", "p7", "p8", "p9"], hotId: "p10", checkdownId: "p8" }],
      edges: [],
    },
  });
}

// 4. Super Bowl XXXIV — TEN vs STL, 1st & Goal at STL 10, 0:06 Q4 ("One Yard Short")
// Wycheck (#89) clears the middle seam to open the quick slant behind him for Kevin Dyson (#87).
function buildSb34OneYardShort() {
  const players = place(buildPersonnelPlayers("11", "gun"), {
    p5: { dx: 0, dy: -5, num: 9, archetype: "dualThreatQb" },
    p6: { dx: -2, dy: -5, num: 27, archetype: "powerBack" },
    p7: { dx: 4.5, dy: -1, num: 89, archetype: "moveTe" },
    p8: { dx: -9, dy: -1, num: 85, archetype: "speedWr" },
    p9: { dx: -16, dy: 0, num: 81, archetype: "possessionWr" },
    p10: { dx: 11.5, dy: 0, num: 87, archetype: "speedWr" },
  });
  return normalizePlay({
    id: "coach_sb34_one_yard_short",
    name: "Slant & Seam Hi-Lo (TEN)",
    tags: ["situation", "last-seconds", "pass"],
    personnel: "11",
    playType: "pass",
    drop: { style: "3step", bootDir: 1 },
    protection: { slide: 1 },
    players,
    presnap: [],
    assignments: {
      ...line("passPro"),
      p5: { role: "passer" },
      p6: block("passPro"),
      p7: route([[4.5, 5, "run"], [5.5, 11.5, "run"]]),
      p8: route([[-9, 6, "run"], [-4, 12, "run"]]),
      p9: route([[-16, 6, "run"], [-15, 12, "run"]]),
      p10: route([[10.5, 3.2, "cut"], [4.5, 7.2, "run"], [-1, 9.8, "run"]]),
    },
    ballGraph: {
      snapTo: "p5",
      snapKind: "gun",
      entryNode: "n_pass",
      nodes: [{ id: "n_pass", actorId: "p5", kind: "pass", reads: ["p10", "p7", "p8", "p9"], hotId: "p10", checkdownId: "p7" }],
      edges: [],
    },
  });
}

// 5. Super Bowl XVII — WAS vs MIA, 4th & 1 at MIA 43, 10:10 Q4 ("I-Left Tight Wing 70 Chip")
// Verified 3-TE heavy goal-line (23) personnel: Theismann (#7), Riggins (#44), Wonsley (#39),
// Don Warren (#85, backside right TE), Clint Didier (#86, motion wing TE), Rick "Doc" Walker (#88, play-side left TE).
function buildSb17SeventyChip() {
  const players = place(buildPersonnelPlayers("22", "under"), {
    p5: { dx: 0, dy: -1, num: 7, archetype: "starterQb" },
    p6: { dx: 0, dy: -7, num: 44, archetype: "powerBack" },
    p7: { dx: 0, dy: -4, num: 39, archetype: "powerBack" },
    p8: { dx: 3, dy: 0, num: 85, archetype: "blockingTe" },
    p9: { dx: -4, dy: -1, num: 86, archetype: "blockingTe" },
    p10: { dx: -3, dy: 0, pos: "TE", label: "W", num: 88, archetype: "blockingTe" },
  });
  return normalizePlay({
    id: "coach_sb17_70_chip",
    name: "I-Left Tight Wing 70 Chip (WAS)",
    tags: ["situation", "4th-short", "run"],
    personnel: "22",
    playType: "run",
    drop: { style: "quick", bootDir: -1 },
    protection: { slide: -1 },
    players,
    presnap: [
      {
        kind: "motion",
        playerId: "p9",
        trigger: "snapOnCross",
        path: [
          { dx: -1, dy: -1, speedFrac: 0.75 },
          { dx: -4, dy: -1, speedFrac: 0.85 },
        ],
      },
    ],
    assignments: {
      ...line("runDrive", -1),
      p5: { role: "passer" },
      p6: carry([[-3.5, -4], [-5.5, 0], [-7, 12]]),
      p7: block("pullLead", -1),
      p8: block("runDrive", -1),
      p9: block("runDrive", -1),
      p10: block("runDrive", -1),
    },
    ballGraph: {
      snapTo: "p5",
      snapKind: "under",
      entryNode: "n_handoff",
      nodes: [
        { id: "n_handoff", actorId: "p5", kind: "transfer", mode: "handoff", toId: "p6", timing: { afterSec: 0.36 } },
        { id: "n_run", actorId: "p6", kind: "run", runPath: [{ dx: -5.5, dy: 0 }, { dx: -7, dy: 12 }] },
      ],
      edges: [{ from: "n_handoff", to: "n_run", on: "complete" }],
    },
  });
}

// 6. 2009 Week 10 — NE at IND, 4th & 2 at NE 28, 2:08 Q4 ("4th and 2")
function build2009FourthAndTwo() {
  const players = place(buildPersonnelPlayers("11", "gun"), {
    p5: { dx: 0, dy: -5, num: 12, archetype: "starterQb" },
    p6: { dx: 2, dy: -5, num: 33, archetype: "balancedBack" },
    p7: { dx: 3, dy: -1, num: 84, archetype: "moveTe" },
    p8: { dx: -8, dy: -1, num: 83, archetype: "possessionWr" },
    p9: { dx: -16, dy: 0, num: 81, archetype: "speedWr" },
    p10: { dx: 16, dy: 0, num: 11, archetype: "possessionWr" },
  });
  return normalizePlay({
    id: "coach_2009_ne_ind_4th_and_2",
    name: "Spread Quick Out to Faulk (NE)",
    tags: ["situation", "4th-short", "pass"],
    personnel: "11",
    playType: "pass",
    drop: { style: "quick", bootDir: 1 },
    protection: { slide: 1 },
    players,
    presnap: [
      { kind: "motion", playerId: "p6", trigger: "snapAtEnd", path: [{ dx: 7, dy: -1, speedFrac: 0.85 }] },
    ],
    assignments: {
      ...line("passPro"),
      p5: { role: "passer" },
      p6: route([[7, 3, "cut"], [13, 3.5, "run"]]),
      p7: route([[3, 5, "cut"], [0, 8, "sit"]]),
      p8: route([[-8, 4, "cut"], [-3, 6, "sit"]]),
      p9: route([[-16, 10, "run"], [-15, 20, "run"]]),
      p10: route([[16, 8, "run"], [15, 16, "run"]]),
    },
    ballGraph: {
      snapTo: "p5",
      snapKind: "gun",
      entryNode: "n_pass",
      nodes: [{ id: "n_pass", actorId: "p5", kind: "pass", reads: ["p6", "p8", "p7", "p10"], hotId: "p6", checkdownId: "p8" }],
      edges: [],
    },
  });
}

// 7. 2020 AFC Divisional — CLE at KC, 4th & 1 at KC 48, 1:14 Q4 ("Henne Sprint-Out")
function build2020HenneFourthAndOne() {
  const players = place(buildPersonnelPlayers("11", "gun"), {
    p5: { dx: 0, dy: -5, num: 4, archetype: "starterQb" },
    p6: { dx: -11, dy: -1, num: 31, archetype: "balancedBack" },
    p7: { dx: 4, dy: -1, num: 87, archetype: "moveTe" },
    p8: { dx: 9, dy: -1, num: 10, archetype: "speedWr" },
    p9: { dx: -15, dy: 0, num: 11, archetype: "possessionWr" },
    p10: { dx: 15, dy: 0, num: 17, archetype: "speedWr" },
  });
  return normalizePlay({
    id: "coach_2020_henne_4th_and_1",
    name: "Sprint-Out Quick Out to Hill (KC)",
    tags: ["situation", "4th-short", "pass"],
    personnel: "11",
    playType: "pass",
    drop: { style: "boot", bootDir: 1 },
    protection: { slide: 1 },
    players,
    presnap: [
      { kind: "motion", playerId: "p6", trigger: "snapAtEnd", path: [{ dx: -2, dy: -5, speedFrac: 0.85 }] },
    ],
    assignments: {
      ...line("slideRight", 1),
      p5: { role: "passer" },
      p6: block("passPro"),
      p7: route([[4, 5, "cut"], [11, 10, "run"]]),
      p8: route([[9, 4, "stemFake"], [17, 5, "run"]]),
      p9: route([[-15, 8, "cut"], [-6, 12, "run"]]),
      p10: route([[15, 8, "cut"], [9, 15, "run"]]),
    },
    ballGraph: {
      snapTo: "p5",
      snapKind: "gun",
      entryNode: "n_pass",
      nodes: [{ id: "n_pass", actorId: "p5", kind: "pass", reads: ["p8", "p7", "p10", "p9"], hotId: "p8", checkdownId: "p7" }],
      edges: [],
    },
  });
}

// 8. Super Bowl LVI — CIN vs LAR, 4th & 1 at LAR 49, 0:43 Q4
function buildSb56FourthAndOne() {
  const players = place(buildPersonnelPlayers("11", "gun"), {
    p5: { dx: 0, dy: -5, num: 9, archetype: "starterQb" },
    p6: { dx: 2, dy: -5, num: 34, archetype: "balancedBack" },
    p7: { dx: -3, dy: 0, num: 87, archetype: "moveTe" },
    p8: { dx: 8, dy: -1, num: 83, archetype: "possessionWr" },
    p9: { dx: -15, dy: -1, num: 85, archetype: "possessionWr" },
    p10: { dx: 15, dy: 0, num: 1, archetype: "speedWr" },
  });
  return normalizePlay({
    id: "coach_sb56_4th_and_1",
    name: "Gun Spread Go & Flat (CIN)",
    tags: ["situation", "4th-short", "last-seconds", "pass"],
    personnel: "11",
    playType: "pass",
    drop: { style: "3step", bootDir: 1 },
    protection: { slide: 1 },
    players,
    presnap: [],
    assignments: {
      ...line("passPro"),
      p5: { role: "passer" },
      p6: route([[6, -2, "run"], [12, 3, "run"]]),
      p7: route([[-3, 5, "cut"], [1, 8, "sit"]]),
      p8: route([[8, 5, "cut"], [1, 8, "run"]]),
      p9: route([[-15, 8, "cut"], [-5, 10, "run"]]),
      p10: route([[15, 10, "run"], [15, 22, "run"]]),
    },
    ballGraph: {
      snapTo: "p5",
      snapKind: "gun",
      entryNode: "n_pass",
      nodes: [{ id: "n_pass", actorId: "p5", kind: "pass", reads: ["p8", "p6", "p10", "p9"], hotId: "p6", checkdownId: "p6" }],
      edges: [],
    },
  });
}

export const REAL_SITUATIONS = [
  {
    id: "sb49-at-the-one",
    title: "At the One",
    game: "Super Bowl XLIX",
    date: "Feb 1, 2015",
    categories: ["goal-line", "last-seconds"],
    offense: "SEA",
    defense: "NE",
    offenseScore: 24,
    defenseScore: 28,
    quarter: "Q4",
    clock: "0:26",
    down: 2,
    togo: 1,
    los: 99,
    spotLabel: "NE 1",
    ballX: CENTER_X,
    winKind: "td",
    winLabel: "Score a touchdown",
    stakes: "Down 4 with 0:26 left and one timeout — punch it in from the 1.",
    defSetup: {
      coverageKey: "cover0",
      defPersonnel: "base",
      runCred: 0.82,
      disguise: "none",
      lookNote: "Loaded goal-line box, defenders pressed tight to the line.",
    },
    coach: {
      name: "Pete Carroll (OC Darrell Bevell)",
      callName: "Quick Slant-Flat Pick",
      worked: false,
      realSummary: "Russell Wilson threw the quick slant to Ricardo Lockette; Malcolm Butler jumped the route at the goal line for a game-sealing interception (NE won 28–24).",
      drawingNote: "Backside routes and New England's heavy 4-4-3 goal-line man look (modeled here as Base 4-3 Cover 0).",
      play: buildSb49Play(),
    },
  },
  {
    id: "sb52-philly-special",
    title: "Philly Special",
    game: "Super Bowl LII",
    date: "Feb 4, 2018",
    categories: ["4th-short", "goal-line"],
    offense: "PHI",
    defense: "NE",
    offenseScore: 15,
    defenseScore: 12,
    quarter: "Q2",
    clock: "0:38",
    down: 4,
    togo: 1,
    los: 99,
    spotLabel: "NE 1",
    ballX: CENTER_X,
    winKind: "td",
    winLabel: "Score a touchdown",
    stakes: "4th & Goal from the 1 right before halftime — go for 7 instead of a chip-shot field goal.",
    defSetup: {
      coverageKey: "cover1",
      defPersonnel: "base",
      runCred: 0.78,
      disguise: "none",
      lookNote: "Heavy goal-line front expecting a power run off the 1.",
    },
    coach: {
      name: "Doug Pederson",
      callName: "Philly Special",
      worked: true,
      realSummary: "Direct snap to RB Corey Clement, reverse pitch to TE Trey Burton, and a 1-yard TD pass to a wide-open QB Nick Foles (PHI led 22–12 at half and won 41–33).",
      drawingNote: "12 personnel (Ertz #86, Burton #88, Smith #82, Jeffery #17, Clement #30, Foles #9); Foles starts set behind RT rather than walking up mid-shift.",
      play: buildSb52PhillySpecial(),
    },
  },
  {
    id: "sb58-tom-and-jerry",
    title: "Tom & Jerry",
    game: "Super Bowl LVIII",
    date: "Feb 11, 2024",
    categories: ["goal-line", "last-seconds"],
    offense: "KC",
    defense: "SF",
    offenseScore: 19,
    defenseScore: 22,
    quarter: "OT",
    clock: "0:06",
    down: 1,
    togo: 3,
    los: 97,
    spotLabel: "SF 3",
    ballX: CENTER_X,
    winKind: "td",
    winLabel: "Score a touchdown",
    stakes: "Down 3 in overtime with 6 seconds left on the clock — a touchdown wins the Super Bowl.",
    defSetup: {
      coverageKey: "cover1",
      defPersonnel: "nickel",
      runCred: 0.62,
      disguise: "none",
      lookNote: "Nickel front tightened near the goal line with single-high safety depth.",
    },
    coach: {
      name: "Andy Reid",
      callName: "Tom & Jerry (Corndog Motion)",
      worked: true,
      realSummary: "Mecole Hardman zipped inside then whipped back to the right flat at the snap, catching a 3-yard walk-off TD from Patrick Mahomes at 0:03 OT (KC won 25–22).",
      drawingNote: "Tiger 12 personnel (McKinnon #1, Kelce #87, Gray #83, Hardman #12), backside route, and San Francisco's red-zone man coverage.",
      play: buildSb58TomAndJerry(),
    },
  },
  {
    id: "sb34-one-yard-short",
    title: "One Yard Short",
    game: "Super Bowl XXXIV",
    date: "Jan 30, 2000",
    categories: ["last-seconds"],
    offense: "TEN",
    defense: "STL",
    offenseScore: 16,
    defenseScore: 23,
    quarter: "Q4",
    clock: "0:06",
    down: 1,
    togo: 10,
    los: 90,
    spotLabel: "STL 10",
    ballX: CENTER_X,
    winKind: "td",
    winLabel: "Score a touchdown",
    stakes: "Final play of the Super Bowl, down 7 with no timeouts — score from the 10 or the game ends.",
    defSetup: {
      coverageKey: "cover3",
      defPersonnel: "nickel",
      runCred: 0.25,
      disguise: "none",
      lookNote: "Pass-ready nickel alignment protecting the goal line.",
    },
    coach: {
      name: "Jeff Fisher (OC Les Steckel)",
      callName: "Slant Behind Seam Decoy",
      worked: false,
      realSummary: "Steve McNair hit Kevin Dyson on the slant after Frank Wycheck cleared the seam, but LB Mike Jones tackled Dyson 1 yard short as time expired (STL won 23–16).",
      drawingNote: "Weakside routes and St. Louis's '77 Blast' combo zone (modeled here as Nickel Cover 3 Sky).",
      play: buildSb34OneYardShort(),
    },
  },
  {
    id: "sb17-70-chip",
    title: "70 Chip",
    game: "Super Bowl XVII",
    date: "Jan 30, 1983",
    categories: ["4th-short"],
    offense: "WAS",
    defense: "MIA",
    offenseScore: 13,
    defenseScore: 17,
    quarter: "Q4",
    clock: "10:10",
    down: 4,
    togo: 1,
    los: 57,
    spotLabel: "MIA 43",
    ballX: CENTER_X,
    winKind: "firstDown",
    winLabel: "Gain 1+ yd for a 1st down",
    stakes: "Down 4 in the fourth quarter on 4th & 1 in Dolphins territory — move the chains against a stacked box.",
    defSetup: {
      coverageKey: "cover1",
      defPersonnel: "base",
      runCred: 0.85,
      disguise: "none",
      lookNote: "Stacked base front expecting power football.",
    },
    coach: {
      name: "Joe Gibbs",
      callName: "I-Left Tight Wing 70 Chip",
      worked: true,
      realSummary: "After TE Clint Didier's return motion sealed the edge, John Riggins broke CB Don McNeal's tackle off left tackle for a 43-yard go-ahead TD (WAS won 27–17).",
      drawingNote: "3-TE heavy goal-line package (23 personnel: Warren #85, Walker #88, Didier #86, Wonsley #39, Riggins #44) against Miami's stacked run front.",
      play: buildSb17SeventyChip(),
    },
  },
  {
    id: "2009-ne-ind-4th-and-2",
    title: "4th & 2 at Own 28",
    game: "2009 Week 10",
    date: "Nov 15, 2009",
    categories: ["4th-short"],
    offense: "NE",
    defense: "IND",
    offenseScore: 34,
    defenseScore: 28,
    quarter: "Q4",
    clock: "2:08",
    down: 4,
    togo: 2,
    los: 28,
    spotLabel: "NE 28",
    ballX: CENTER_X,
    winKind: "firstDown",
    winLabel: "Gain 2+ yds for a 1st down",
    stakes: "Up 6 with 2:08 left at your own 28 — pick up 2 yards to keep Peyton Manning off the field.",
    defSetup: {
      coverageKey: "cover1Blitz",
      defPersonnel: "nickel",
      runCred: 0.45,
      disguise: "none",
      lookNote: "Aggressive nickel front walking up near the sticks.",
    },
    coach: {
      name: "Bill Belichick (QB Coach Bill O'Brien)",
      callName: "Spread Quick Out to Faulk",
      worked: false,
      realSummary: "Tom Brady motioned Kevin Faulk out to the slot and hit him near the 30, but Faulk bobbled it and Melvin Bullitt drove him back for 1 yard; IND scored to win 35–34.",
      drawingNote: "Complementary weakside routes and Indianapolis's pressure coverage (modeled here as Nickel Cover 1 Blitz).",
      play: build2009FourthAndTwo(),
    },
  },
  {
    id: "2020-div-henne-4th-and-1",
    title: "Henne on 4th & 1",
    game: "2020 AFC Divisional",
    date: "Jan 17, 2021",
    categories: ["4th-short"],
    offense: "KC",
    defense: "CLE",
    offenseScore: 22,
    defenseScore: 17,
    quarter: "Q4",
    clock: "1:14",
    down: 4,
    togo: 1,
    los: 48,
    spotLabel: "KC 48",
    ballX: CENTER_X,
    winKind: "firstDown",
    winLabel: "Gain 1+ yd for a 1st down",
    stakes: "Up 5 with 1:14 left and Cleveland out of timeouts — one yard sends Kansas City to the AFC title game.",
    defSetup: {
      coverageKey: "cover1",
      defPersonnel: "nickel",
      runCred: 0.84,
      disguise: "none",
      lookNote: "Tight nickel box braced for short-yardage.",
    },
    coach: {
      name: "Andy Reid (OC Eric Bieniemy)",
      callName: "Sprint-Out Quick Out to Hill",
      worked: true,
      realSummary: "With backup QB Chad Henne in for Patrick Mahomes, KC motioned RB Darrel Williams into the backfield and Henne rolled right to hit Tyreek Hill for 5 yards to ice a 22–17 win.",
      drawingNote: "Backside routes and Cleveland's short-yardage man look (modeled here as Nickel Cover 1).",
      play: build2020HenneFourthAndOne(),
    },
  },
  {
    id: "sb56-4th-and-1",
    title: "4th & 1 at Midfield",
    game: "Super Bowl LVI",
    date: "Feb 13, 2022",
    categories: ["4th-short", "last-seconds"],
    offense: "CIN",
    defense: "LAR",
    offenseScore: 20,
    defenseScore: 23,
    quarter: "Q4",
    clock: "0:43",
    down: 4,
    togo: 1,
    los: 51,
    spotLabel: "LAR 49",
    ballX: CENTER_X,
    winKind: "firstDown",
    winLabel: "Gain 1+ yd for a 1st down",
    stakes: "Down 3 with 0:43 left and one timeout — convert 4th & 1 at midfield to keep the tying drive alive.",
    defSetup: {
      coverageKey: "cover1",
      defPersonnel: "nickel",
      runCred: 0.82,
      disguise: "none",
      lookNote: "Four-man rush nickel alignment with tight coverage near the sticks.",
    },
    coach: {
      name: "Zac Taylor",
      callName: "Gun Spread Go & Flat",
      worked: false,
      realSummary: "Aaron Donald blew past the interior line and spun Joe Burrow down; his desperation throw toward Samaje Perine fell incomplete, sealing a 23–20 Rams win.",
      drawingNote: "Intermediate route stems and Los Angeles's four-man rush man coverage (modeled here as Nickel Cover 1).",
      play: buildSb56FourthAndOne(),
    },
  },
];

export function situationById(id) {
  return REAL_SITUATIONS.find((s) => s.id === id) || null;
}

export function situationRunOptions(situation, seed) {
  const goalLine = situation.los >= 96;
  const shortYardage = situation.togo <= 2 || goalLine;
  return {
    seed,
    los: situation.los,
    ballX: situation.ballX ?? CENTER_X,
    down: situation.down,
    togo: situation.togo,
    coverage: situation.defSetup.coverageKey,
    defPersonnel: situation.defSetup.defPersonnel,
    disguise: situation.defSetup.disguise || "none",
    runCred: situation.defSetup.runCred,
    noFlags: false,
    situationDefense: true,
    shortYardage,
    goalLine,
  };
}

export function situationCoverageName(situation) {
  const cov = COVERAGES[situation?.defSetup?.coverageKey];
  const pers = situation?.defSetup?.defPersonnel === "base" ? "Base 4-3" : situation?.defSetup?.defPersonnel === "dime" ? "Dime" : "Nickel";
  return cov ? `${pers} ${cov.name}` : pers;
}

export function formatDownDistance(down, togo, los) {
  const ord = down === 1 ? "1st" : down === 2 ? "2nd" : down === 3 ? "3rd" : "4th";
  const goal = los + togo >= 100;
  return `${ord} & ${goal ? "Goal" : togo}`;
}

// Judge a single completed play result against a situation's win criterion.
export function judgeSituationPlay(situation, result, { actor = "player" } = {}) {
  const isCoach = actor === "coach";
  if (!result) return { won: false, badge: "NO PLAY", reason: "No play result recorded." };
  if (result.kind === "penalty") {
    const rule = result.penalty?.rule || "Offensive Flag";
    return { won: false, badge: "FLAG", reason: `${rule} — play negated.` };
  }
  if (result.turnover || result.kind === "int" || result.kind === "fumble") {
    return {
      won: false,
      badge: result.kind === "int" ? "INTERCEPTED" : "TURNOVER",
      reason: result.kind === "int" ? "Intercepted — defense wins the down." : "Fumble lost — defense wins the down.",
    };
  }
  if (result.kind === "incomplete") {
    return {
      won: false,
      badge: "INCOMPLETE",
      reason: situation.winKind === "td"
        ? "Pass fell incomplete — no score."
        : "Pass fell incomplete — failed to convert.",
    };
  }
  if (result.kind === "sack") {
    const loss = Math.abs(Number(result.yards) || 0).toFixed(1);
    return { won: false, badge: "SACKED", reason: `Sacked for a loss of ${loss} yds.` };
  }

  const yards = Number(result.yards) || 0;
  if (situation.winKind === "td") {
    if (result.td) {
      return {
        won: true,
        badge: "TOUCHDOWN",
        reason: isCoach
          ? `Touchdown (${yards.toFixed(1)} yds) — coach's call scored.`
          : `Touchdown (${yards.toFixed(1)} yds) — you won the down.`,
      };
    }
    const shortBy = Math.max(0.1, 100 - (situation.los + yards));
    return {
      won: false,
      badge: "SHORT",
      reason: `Stopped ${shortBy.toFixed(1)} yds short of the goal line.`,
    };
  }

  if (result.td) {
    return {
      won: true,
      badge: "TOUCHDOWN",
      reason: isCoach
        ? `Touchdown (${yards.toFixed(1)} yds) — coach's call scored.`
        : `Touchdown (${yards.toFixed(1)} yds) — converted and scored.`,
    };
  }
  if (yards >= situation.togo) {
    return {
      won: true,
      badge: "1ST DOWN",
      reason: `Gained ${yards.toFixed(1)} yds — converted on ${formatDownDistance(situation.down, situation.togo, situation.los)}.`,
    };
  }
  const shortBy = Math.max(0.1, situation.togo - yards);
  const lead = yards < -0.05
    ? `Lost ${Math.abs(yards).toFixed(1)} yds`
    : Math.abs(yards) < 0.05
      ? "No gain"
      : `Gained ${yards.toFixed(1)} yds`;
  return {
    won: false,
    badge: "SHORT",
    reason: `${lead} — stopped ${shortBy.toFixed(1)} yds short of the sticks.`,
  };
}

export function comparisonSeeds(snaps = COMPARISON_SNAPS, base = COMPARISON_SEED_BASE, step = COMPARISON_SEED_STEP) {
  const out = [];
  for (let i = 0; i < snaps; i++) out.push(base + i * step);
  return out;
}

export function createMatchupAcc() {
  return { wins: 0, tds: 0, turnovers: 0, penalties: 0, totalYards: 0, outcomes: [] };
}

export function recordMatchupSnap(acc, situation, out, seed) {
  const res = out?.result;
  const verdict = judgeSituationPlay(situation, res);
  if (verdict.won) acc.wins++;
  if (res?.td && !res.turnover && res.kind !== "penalty") acc.tds++;
  if (res?.turnover || res?.kind === "int" || res?.kind === "fumble") acc.turnovers++;
  if (res?.kind === "penalty") acc.penalties++;
  acc.totalYards += Number(res?.yards) || 0;
  acc.outcomes.push({
    seed: seed ?? out?.seed ?? 0,
    won: verdict.won,
    badge: verdict.badge,
    kind: res?.kind || "unknown",
    yards: Number(res?.yards) || 0,
    td: !!res?.td,
  });
}

export function snapshotMatchupAcc(acc, legal = true) {
  const snaps = acc.outcomes.length;
  const denom = snaps || 1;
  return {
    snaps,
    wins: acc.wins,
    winRate: acc.wins / denom,
    winPct: Math.round((acc.wins / denom) * 100),
    avgYards: Math.round((acc.totalYards / denom) * 10) / 10,
    tds: acc.tds,
    turnovers: acc.turnovers,
    penalties: acc.penalties,
    legal,
    outcomes: acc.outcomes,
  };
}

export function summarizeResults(situation, runs, legal = true) {
  const acc = createMatchupAcc();
  for (const out of runs) recordMatchupSnap(acc, situation, out, out?.seed ?? 0);
  return snapshotMatchupAcc(acc, legal);
}

export function summarizeBatch(situation, spec, seeds) {
  const cleanSpec = clonePlay(spec);
  const legality = checkPlayLegality(cleanSpec);
  const runs = [];
  for (const seed of seeds) {
    const out = runSandboxPlay(cleanSpec, { ...situationRunOptions(situation, seed), recordTape: false });
    runs.push({ ...out, seed });
  }
  return summarizeResults(situation, runs, legality.legal);
}

// Exact two-sided McNemar binomial tail P(X <= k or X >= m - k) for X ~ Binomial(m, 0.5).
function exactSignTestP(b, c) {
  const m = b + c;
  if (m === 0) return 1;
  const k = b < c ? b : c;
  if (2 * k === m) return 1;
  if (m > 500) {
    const diff = b > c ? b - c : c - b;
    const chi2 = ((diff - 1) * (diff - 1)) / m;
    return chi2 >= 3.8414588 ? 0.049 : 0.1;
  }
  let term = 1;
  for (let i = 0; i < m; i++) term *= 0.5;
  let tail = term;
  for (let i = 0; i < k; i++) {
    term = (term * (m - i)) / (i + 1);
    tail += term;
  }
  const twoSided = 2 * tail;
  return twoSided > 1 ? 1 : twoSided;
}

// Paired comparison on the same seeds: only names a winner when the gap clears
// random snap-to-snap luck (two-sided McNemar p < 0.05).
export function compareMatchup(playerSummary, coachSummary) {
  const pOut = playerSummary?.outcomes || [];
  const cOut = coachSummary?.outcomes || [];
  const n = pOut.length < cOut.length ? pOut.length : cOut.length;
  let bothWon = 0;
  let bothLost = 0;
  let playerOnly = 0;
  let coachOnly = 0;
  for (let i = 0; i < n; i++) {
    const pw = !!pOut[i]?.won;
    const cw = !!cOut[i]?.won;
    if (pw && cw) bothWon++;
    else if (!pw && !cw) bothLost++;
    else if (pw) playerOnly++;
    else coachOnly++;
  }
  const discordant = playerOnly + coachOnly;
  const pValue = exactSignTestP(playerOnly, coachOnly);
  const pWins = playerSummary?.wins || 0;
  const cWins = coachSummary?.wins || 0;
  const diff = pWins - cWins;
  const allFlagged = playerSummary?.legal === false && pWins === 0;
  const clear = discordant > 0 && pValue < MATCHUP_ALPHA;
  const winner = allFlagged
    ? (cWins > 0 ? "coach" : "tie")
    : (clear ? (playerOnly > coachOnly ? "player" : "coach") : "tie");
  const snaps = n || playerSummary?.snaps || 0;
  const snapWord = snaps === 1 ? "snap" : "snaps";

  let summary;
  if (allFlagged) {
    summary = cWins > 0
      ? `Your play drew a flag on every snap (0 to ${cWins}) — the coach's call won ${cWins} ${cWins === 1 ? "snap" : "snaps"}.`
      : `Your play drew a flag on every snap (0 to 0).`;
  } else if (winner === "player") {
    summary = `Your play had the edge over ${snaps} ${snapWord} (${pWins} to ${cWins}) — on snaps where the two differed, yours won ${playerOnly} to ${coachOnly}.`;
  } else if (winner === "coach") {
    summary = `The coach's call had the edge over ${snaps} ${snapWord} (${pWins} to ${cWins}) — on snaps where the two differed, theirs won ${coachOnly} to ${playerOnly}.`;
  } else if (diff === 0) {
    summary = discordant === 0
      ? `Tied over ${snaps} ${snapWord} (${pWins} each) — both plays matched snap for snap.`
      : `Tied over ${snaps} ${snapWord} (${pWins} each) — each play won ${playerOnly} ${playerOnly === 1 ? "snap" : "snaps"} the other lost.`;
  } else if (playerOnly === 0 || coachOnly === 0) {
    summary = `Too close to call over ${snaps} ${snapWord} (${pWins} to ${cWins}) — only ${discordant} ${discordant === 1 ? "snap" : "snaps"} differed (${playerOnly} vs ${coachOnly}), still within luck.`;
  } else if (playerOnly === 1 || coachOnly === 1) {
    summary = `Too close to call over ${snaps} ${snapWord} (${pWins} to ${cWins}) — ${discordant} snaps differed (${playerOnly} vs ${coachOnly}), still within luck.`;
  } else {
    summary = `Too close to call over ${snaps} ${snapWord} (${pWins} to ${cWins}) — each play won snaps the other lost (${playerOnly} vs ${coachOnly}), still within luck.`;
  }

  return {
    winner,
    tooClose: !allFlagged && winner === "tie",
    snaps,
    diff,
    bothWon,
    bothLost,
    playerOnly,
    coachOnly,
    discordant,
    pValue,
    summary,
  };
}

// Run both the player's play and the coach's real play over the exact same
// number of snaps, seeds, spot, and defense. Never tunes outcomes to history.
export function runSituationMatchup(situation, playerSpec, snaps = COMPARISON_SNAPS) {
  const seeds = comparisonSeeds(snaps);
  const player = summarizeBatch(situation, playerSpec, seeds);
  const coach = summarizeBatch(situation, situation.coach.play, seeds);
  return {
    situationId: situation.id,
    snaps: seeds.length,
    seeds,
    defenseName: situationCoverageName(situation),
    player,
    coach,
    verdict: compareMatchup(player, coach),
  };
}
