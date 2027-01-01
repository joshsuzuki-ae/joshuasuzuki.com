// How one tackle goes: which way the carrier falls, how he turns on the
// way down and where everyone comes to rest. Worked out once from the
// record and from the side each man holds on from.
import { clamp, lerp, sat, wrap, rng, hash } from "../math.js";
import { BUILDS } from "../rig.js";
import { GIRTH } from "../body.js";

const D = Math.PI / 180;

// Per kind. lean: tackler's lean at contact and at the end of the drive.
// grip: where on the carrier's trunk he holds, above the hips. drive: share
// of the fall direction taken from the carrier's travel. turn: share of
// the carrier's turn made while still up. stride: yards a cycle. churn:
// cycles a second on the spot. cLean: carrier's lean into his run.
// back, aside: where the tackler comes to rest from the carrier's hips.
// cover: how far the free hand comes over the ball.
export const STYLE = {
  wrap: { lean: [40, 52], grip: 0.24, drive: 0.5, turn: 0.65, stride: 2.0, churn: 1.0, cLean: [14, 22], hip: 0.98, sway: 0.1, jolt: 0.16, back: -0.2, aside: 0.46, cover: 0.3 },
  drag: { lean: [40, 74], grip: 0.12, drive: 0.9, turn: 0.35, stride: 2.8, churn: 0.5, cLean: [14, 40], hip: 1.0, sway: 0.05, jolt: 0.06, back: -0.62, aside: 0.38, cover: 0 },
  dive: { lean: [60, 74], grip: 0.05, drive: 0.75, turn: 0.3, stride: 2.4, churn: 0.6, cLean: [16, 30], hip: 1.0, sway: 0.06, jolt: 0.12, back: -0.62, aside: 0.4, cover: 0 },
  hit: { lean: [46, 60], grip: 0.28, drive: 0.2, turn: 0.6, stride: 2.0, churn: 1.0, cLean: [10, 0], hip: 0.97, sway: 0.02, jolt: 0.32, back: -0.18, aside: 0.42, cover: 0.15 },
  gang: { lean: [36, 44], grip: 0.26, drive: 0.7, turn: 0.45, stride: 1.7, churn: 1.6, cLean: [12, 18], hip: 1.0, sway: 0.14, jolt: 0.12, back: -0.22, aside: 0.48, cover: 1 },
  sack: { lean: [38, 50], grip: 0.28, drive: 0.3, turn: 0.6, stride: 1.5, churn: 1.6, cLean: [4, 8], hip: 1.0, sway: 0.12, jolt: 0.2, back: -0.22, aside: 0.46, cover: 1 },
};

const mixDir = (a, b, w) => Math.atan2(lerp(Math.sin(a), Math.sin(b), w), lerp(Math.cos(a), Math.cos(b), w));

// Places around the fallen carrier for later tacklers: [along, across,
// turn of the body off the fall direction]. Across is mirrored.
const SPOTS = [
  [0.05, 0.58, -0.5],
  [-0.6, 0.58, -0.45],
  [0.8, 0.72, -2.1],
  [-0.15, 0.98, -0.9],
  [0.5, 0.95, -1.4],
  [-1.0, 0.4, -0.3],
];

// G: { bearing, angle, at, spot, near: { id: bearing } } in world yards.
export function makePlan(R, G, buildOf, scale = 1) {
  const r = rng(R.seed), u = Array.from({ length: 14 }, r);
  const kind = R.kind, S = STYLE[kind];
  const bearing = G.bearing, push = bearing + Math.PI;
  // A sacked quarterback, or a man met standing, keeps facing the way he was.
  const H = R.hit, faced = H && H.facing != null && (kind === "sack" || Math.hypot(H.vx, H.vy) <= 0.8) ? H.facing : null;
  const angle = faced !== null ? wrap(bearing - faced) : R.angle ?? G.angle ?? R.guess, A = Math.abs(angle);
  const head = bearing - angle;
  const side = A > 0.12 && A < 3.02 ? Math.sign(angle) : u[0] < 0.5 ? 1 : -1; // tackler on the carrier's left: +1
  const at = R.at || G.at, spot = R.spot || G.spot || at;
  // The ground covered is in world yards; choices go by it unscaled, so
  // that every figure size shows the same tackle.
  const wx = spot[0] - at[0], wy = spot[1] - at[1], gone = Math.hypot(wx, wy), far = gone / scale;
  const total = R.t1 - R.t0, drive = R.fallT - R.t0, drop = R.t1 - R.fallT;
  const travel = gone > 0.15 ? Math.atan2(wy, wx) : kind === "hit" || kind === "sack" ? push : head;
  const low = kind === "drag" || kind === "dive";

  // Which way he goes down.
  const w = S.drive * sat((gone - 0.2) / 1.2);
  let F = mixDir(push, travel, w);
  const off = wrap(travel - bearing);
  // Carried on into the man in front of him.
  const through = kind !== "sack" && gone > 0.3 && Math.abs(off) < 1.25;
  const way = Math.abs(off) > 0.2 ? Math.sign(off) : -side;
  if (through) {
    const by = kind === "hit" ? 1.85 + 0.35 * u[12] // knocked back and across
      : kind === "dive" ? 0.75 + 0.3 * u[12] // over the low man
      : kind === "gang" ? 1.0 + 0.5 * u[12] // through the pile
      : 1.3 + 0.45 * u[12]; // spun off him
    F = bearing + way * Math.max(by, Math.abs(off));
  } else if (kind === "hit" && gone > 0.3) F = mixDir(push, travel, 0.35);
  const into = wrap(F - bearing), least = kind === "dive" ? 0.75 : kind === "gang" ? 1.0 : 1.2;
  if (Math.abs(into) < least) F = bearing + (Math.abs(into) > 0.1 ? Math.sign(into) : way) * least;
  F = wrap(F);

  // Which side of the fall the tackler lies on.
  const lat = Math.sin(wrap(bearing - F));
  const lie = Math.abs(lat) > 0.15 ? Math.sign(lat) : u[1] < 0.5 ? 1 : -1;

  // How the carrier lands: the fall's direction off his facing.
  // 0 face down, ±π on his back, +π/2 on his left side.
  const rel0 = wrap(F - head), R0 = Math.abs(rel0);
  const sg = R0 > 0.25 && R0 < 2.9 ? Math.sign(rel0) : kind === "wrap" || kind === "sack" ? side : -lie;
  const long = kind === "sack" ? sat((total - 0.45) / 0.22) : sat((drive - 0.15) / 0.45); // room to fight in
  let relF;
  switch (kind) {
    case "hit":
      relF = 2.4 + 0.5 * u[2];
      break;
    case "drag":
      relF = u[2] < 0.5 ? 0.35 + 0.7 * u[2] : 1.0 + 1.0 * (u[2] - 0.5);
      break;
    case "dive":
      // Over a low man in front he rolls onto a shoulder or his back.
      relF = A < 1.2 ? 1.7 + 0.8 * u[2] : R0 < 1.2 ? 0.4 + 0.9 * u[2] : 1.5 + 0.8 * u[2];
      break;
    case "gang":
      relF = R0 < 0.8 ? 0.6 + 0.9 * u[2] : R0 < 1.4 && u[2] < 0.5 ? 1.1 + 0.8 * u[2] : 1.8 + 0.9 * u[2];
      break;
    case "sack":
      // A short sack puts him straight down; a long one he twists out of.
      relF = R0 < 1.2 ? lerp(0.6, 1.5, long) + 0.3 * u[2] : lerp(2.75, 1.8, long) + 0.25 * u[2];
      break;
    default:
      if (A > 2.2 || R0 < 0.7) relF = 0.5 + 0.9 * u[2];
      else relF = u[2] < 0.65 ? 2.3 + 0.5 * u[3] : 1.6 + 0.5 * u[3];
  }
  // The landing the simulation named, where it names one.
  if (R.lands && kind !== "sack") {
    const [lo, hi] = R.lands === "forward" ? [0.3, 0.9] : R.lands === "side" ? [1.2, 1.9] : [2.3, 2.9];
    if (relF < lo || relF > hi) relF = lerp(lo, hi, u[2]);
  }
  // The ball is in his right arm: seldom flat on that side.
  if (sg < 0 && relF > 1.2 && relF < 2.0) relF = relF < 1.5 ? 1.1 : 2.15;
  relF *= sg;
  let turn = wrap((F - relF) - head);
  // Nobody spins more than about half way round in a short fall.
  const most = 0.9 + 2.0 * Math.min(1, drive + drop * 0.5);
  if (Math.abs(turn) > most) {
    const other = wrap((F + relF) - head);
    if (Math.abs(other) < Math.abs(turn) - 0.4) { relF = -relF; turn = other; }
    else { turn = clamp(turn, -most, most); relF = wrap(F - (head + turn)); }
  }

  const cb = buildOf(R.carrier), db = buildOf(R.by);
  const wide = (b) => (GIRTH[b] || GIRTH.receiver).half - 0.21;
  const bulk = wide(cb) + wide(db) * 1.5;

  // How hard it lands goes by the tackler's own run at him, where known.
  const run = H && H.dvx != null ? -(H.dvx * Math.cos(bearing) + H.dvy * Math.sin(bearing)) : null;
  const hard = run === null ? sat((R.close - 2) / 6) : 0.5 * sat((R.close - 2) / 6) + 0.5 * sat((run - 0.5) / 5);
  const speed = far / Math.max(0.3, total);
  const plan = {
    R, S, kind, scale, t0: R.t0, fallT: R.fallT, t1: R.t1, total, drive, drop,
    bearing, push, angle, head, side, travel, far, speed, F, lie, relF, turn, long, hard, u,
    at, spot, way: G.way || null, low, over: kind === "dive" && A < 1.2,
    prone: sat(Math.cos(relF) * 0.5 + 0.5), // 1 face down, 0 on his back
    // Hips come to rest a little short of the spot, so the body lies across it.
    rest: -0.25,
    settle: (kind === "sack" ? 0.4 : 0.34) + 0.1 * u[4],
    roll: (u[5] < 0.5 ? -1 : 1) * (0.15 + 0.2 * u[6]),
    phase: u[7],
    men: [],
  };
  plan.men.push({ id: R.carrier, role: "carrier", build: cb, k: BUILDS[cb].scale, from: R.t0, i: 0 });

  const along = S.back + (u[8] - 0.5) * 0.15, across = S.aside + bulk;
  const inward = low ? 0.3 : 0.3 + 0.2 * u[9];
  plan.men.push({
    id: R.by, role: "tackler", build: db, k: BUILDS[db].scale, from: R.t0, i: 1, lead: true,
    bearing, lie, along, across: lie * across, axis: F - lie * inward,
    grip: S.grip + (u[10] - 0.5) * 0.06, lean: [S.lean[0] * D, S.lean[1] * D],
    over: kind === "hit" ? 0.9 : low ? 0.3 : 0.6,
    phase: u[11], bulk,
  });

  // Later tacklers take the free places nearest where they come from,
  // each minding only those before him, so one more joining moves nobody.
  const taken = [{ a: along, l: lie * across, axis: F - lie * inward }];
  const used = [bearing];
  R.helpers.forEach((h, j) => {
    const q = rng(hash(`${R.seed}|${h.id}`)), v = [q(), q(), q(), q()];
    let b = G.near && G.near[h.id] !== undefined ? G.near[h.id] : bearing + (j % 2 ? -1 : 1) * 1.9;
    // Room between the men holding him.
    for (let n = 0; n < 6; n++) for (const o of used) {
      const d = wrap(b - o);
      if (Math.abs(d) < 1.3) b = o + (d >= 0 ? 1 : -1) * 1.3;
    }
    used.push(b);
    const hb = buildOf(h.id), bk = wide(cb) + wide(hb) * 1.5;
    let best = null, cost = Infinity;
    for (const [a, l, tw] of SPOTS) for (const m of [1, -1]) {
      const L = l * m + m * bk, ax = F + tw * m;
      const want = Math.atan2(L, a), away = Math.abs(wrap(F + want - b));
      // Nobody is carried round the far side of the pile to lie down.
      let c = away + 3 * Math.max(0, away - 1.3) + 1.5 * Math.max(0, Math.abs(wrap(ax - b - Math.PI)) - 1.6) + (Math.abs(l) > 0.9 ? 0.6 : 0);
      for (const o of taken) c += crowd(a, L, tw * m, o.a, o.l, wrap(o.axis - F));
      if (c < cost) { cost = c; best = { a, l: L, axis: ax, m }; }
    }
    taken.push(best);
    // Now and then a later man stays on his feet over the pile.
    const late = sat((h.t - R.t0) / total);
    const stays = j >= 1 ? v[0] < 0.4 : late > 0.6 && v[0] < 0.35;
    plan.men.push({
      id: h.id, role: "tackler", build: hb, k: BUILDS[hb].scale, from: h.t, i: j + 2, lead: false, stays,
      bearing: b, lie: best.m, along: best.a, across: best.l, axis: best.axis,
      grip: [0.34, 0.12, 0.24][j % 3], lean: [(30 + 8 * v[1]) * D, (40 + 8 * v[2]) * D],
      over: 0.5, phase: v[3], bulk: bk,
    });
  });
  plan.end = Math.max(R.t1, ...R.helpers.map((h) => h.t + 0.65)) + plan.settle + 0.3;
  return plan;
}

// Overlap of two lying bodies given in the fall's frame.
function crowd(a1, l1, x1, a2, l2, x2) {
  let c = 0;
  for (const s1 of [-0.7, -0.2, 0.3, 0.7]) for (const s2 of [-0.7, -0.2, 0.3, 0.7]) {
    const d = Math.hypot(a1 + Math.cos(x1) * s1 - a2 - Math.cos(x2) * s2, l1 + Math.sin(x1) * s1 - l2 - Math.sin(x2) * s2);
    if (d < 0.6) c += (0.6 - d) * 6;
  }
  return c;
}
