// How one tackle goes: which way the carrier falls, how he turns on the
// way down and where everyone comes to rest. Worked out once from the
// record and from where the men stood at contact.
import { clamp, lerp, sat, wrap, rng, hash } from "../math.js";
import { BUILDS } from "../rig.js";
import { GIRTH } from "../body.js";

const D = Math.PI / 180;

// Per kind. lean: tackler's lean at contact and at the end of the drive.
// grip: where on the carrier's trunk he holds, above the hips. drive: share
// of the fall direction taken from the carrier's travel. turn: share of
// the carrier's turn made while still up. stride: yards a cycle. churn:
// cycles a second on the spot. cLean: carrier's lean into his run.
export const STYLE = {
  wrap: { lean: [40, 50], grip: 0.26, drive: 0.55, turn: 0.55, stride: 1.7, churn: 1.3, cLean: [14, 24], hip: 0.98, sway: 0.1, jolt: 0.16, back: -0.3, aside: 0.56, cover: 0.3 },
  drag: { lean: [42, 74], grip: 0.1, drive: 0.85, turn: 0.3, stride: 2.3, churn: 0.8, cLean: [12, 40], hip: 1.0, sway: 0.06, jolt: 0.08, back: -0.72, aside: 0.42, cover: 0 },
  dive: { lean: [60, 70], grip: 0.08, drive: 0.55, turn: 0.2, stride: 2.0, churn: 0.6, cLean: [14, 22], hip: 1.0, sway: 0.03, jolt: 0.14, back: -0.62, aside: 0.46, cover: 0 },
  hit: { lean: [46, 60], grip: 0.3, drive: 0.2, turn: 0.3, stride: 1.6, churn: 1.2, cLean: [8, 4], hip: 0.97, sway: 0.02, jolt: 0.34, back: -0.25, aside: 0.42, cover: 0.2 },
  gang: { lean: [36, 42], grip: 0.28, drive: 0.6, turn: 0.4, stride: 1.2, churn: 2.0, cLean: [10, 16], hip: 0.99, sway: 0.16, jolt: 0.12, back: -0.3, aside: 0.56, cover: 1 },
  sack: { lean: [36, 48], grip: 0.3, drive: 0.3, turn: 0.6, stride: 1.3, churn: 1.6, cLean: [4, 8], hip: 1.0, sway: 0.12, jolt: 0.2, back: -0.28, aside: 0.56, cover: 1 },
};

const mixDir = (a, b, w) => Math.atan2(lerp(Math.sin(a), Math.sin(b), w), lerp(Math.cos(a), Math.cos(b), w));

// Places around the fallen carrier for later tacklers: [along, across,
// turn of the body off the fall direction]. Across is mirrored.
const SPOTS = [
  [0.05, 0.66, -0.55],
  [-0.55, 0.62, -0.45],
  [0.75, 0.75, -2.2],
  [-0.2, 1.05, -0.9],
  [0.45, 0.95, -1.4],
];

// G: { bearing, gap, at, spot, near: { id: bearing } } in world yards.
export function makePlan(R, G, buildOf, scale = 1) {
  const r = rng(R.seed), u = Array.from({ length: 12 }, r);
  const S = STYLE[R.kind];
  const bearing = G.bearing, push = bearing + Math.PI;
  const angle = R.angle ?? G.angle ?? R.guess, A = Math.abs(angle);
  const head = bearing - angle;
  const side = Math.abs(Math.sin(angle)) > 0.12 ? Math.sign(angle) : u[0] < 0.5 ? 1 : -1; // tackler on the carrier's left: +1
  const at = R.at || G.at, spot = R.spot || G.spot || at;
  const dx = (spot[0] - at[0]) / scale, dy = (spot[1] - at[1]) / scale, far = Math.hypot(dx, dy);
  const total = R.t1 - R.t0, drive = R.fallT - R.t0, drop = R.t1 - R.fallT;
  const travel = far > 0.15 ? Math.atan2(dy, dx) : R.kind === "hit" || R.kind === "sack" ? push : head;

  // Which way he goes down.
  let w = S.drive * sat((far - 0.2) / 1.2);
  let F = mixDir(push, travel, w);
  if (Math.abs(wrap(travel - push)) > 2.2 && w > 0.05) {
    // Driven on through the man in front of him: off to one side of him.
    const off = wrap(travel - bearing), sg = Math.abs(off) > 0.2 ? Math.sign(off) : -side;
    F = bearing + sg * lerp(2.2, R.kind === "gang" ? 1.25 : 1.45, sat(w * 1.4));
  }
  const into = wrap(F - bearing), least = R.kind === "dive" ? 1.0 : 1.25;
  if (Math.abs(into) < least) F = bearing + (Math.abs(into) > 0.05 ? Math.sign(into) : -side) * least;
  F = wrap(F);

  // Which side of the fall the tackler lies on.
  const lat = Math.sin(wrap(bearing - F));
  const lie = Math.abs(lat) > 0.15 ? Math.sign(lat) : u[1] < 0.5 ? 1 : -1;

  // How the carrier lands: the fall's direction off his facing.
  // 0 face down, ±π on his back, +π/2 on his left side.
  const rel0 = wrap(F - head), R0 = Math.abs(rel0);
  let sg = R0 > 0.25 && R0 < 2.9 ? Math.sign(rel0) : R.kind === "wrap" || R.kind === "sack" ? side : -lie;
  let relF;
  const long = sat((drive - 0.1) / 0.4); // room to fight in
  switch (R.kind) {
    case "hit":
      relF = R0 < 1.2 ? 1.5 + 0.4 * u[2] : 2.55 + 0.35 * u[2];
      break;
    case "drag":
      relF = 0.45 + 0.75 * u[2];
      break;
    case "dive":
      relF = R0 < 1.1 ? 0.5 + 0.6 * u[2] : R0 < 2.2 ? 1.6 + 0.6 * u[2] : 2.5;
      break;
    case "gang":
      relF = R0 < 1.3 ? 0.7 + 0.8 * u[2] : 1.7 + 0.7 * u[2];
      break;
    case "sack":
      // A short sack puts him straight down; a long one he twists out of.
      relF = R0 < 1.2 ? lerp(0.6, 1.5, long) + 0.3 * u[2] : lerp(2.75, 1.75, long) + 0.25 * u[2];
      break;
    default:
      if (R0 < 0.9) relF = 0.55 + 0.8 * u[2];
      else if (R0 < 2.2) relF = 1.45 + 0.85 * u[2];
      else relF = u[2] < 0.55 ? 2.45 + 0.3 * u[3] : 1.7 + 0.4 * u[3];
  }
  // The ball is in his right arm: seldom flat on that side.
  if (sg < 0 && relF > 1.15 && relF < 2.0) relF = relF < 1.5 ? 1.05 : 2.15;
  relF *= sg;
  let turn = wrap((F - relF) - head);
  // Nobody spins more than about half way round in a short fall.
  const most = 0.9 + 2.2 * Math.min(1, drive + drop * 0.5);
  if (Math.abs(turn) > most) {
    const other = wrap((F + relF) - head);
    if (Math.abs(other) < Math.abs(turn) - 0.4) { relF = -relF; turn = other; }
    else { turn = clamp(turn, -most, most); relF = wrap(F - (head + turn)); }
  }

  const cb = buildOf(R.carrier), db = buildOf(R.by);
  const wide = (b) => (GIRTH[b] || GIRTH.receiver).half - 0.21;
  const bulk = wide(cb) + wide(db) * 1.5;

  // The tackler's head goes to the outside of the carrier.
  const hard = sat((R.close - 2) / 6);
  const speed = far / Math.max(0.3, total);
  const plan = {
    R, S, kind: R.kind, scale, t0: R.t0, fallT: R.fallT, t1: R.t1, total, drive, drop,
    bearing, push, angle, head, side, travel, far, speed, F, lie, relF, turn, long, hard, u,
    at, spot, gap: G.gap / scale,
    prone: sat(Math.cos(relF) * 0.5 + 0.5), // 1 face down, 0 on his back
    // Hips come to rest a little short of the spot, so the body lies across it.
    rest: -0.22,
    settle: (R.kind === "sack" ? 0.42 : 0.34) + 0.1 * u[4],
    roll: (u[5] < 0.5 ? -1 : 1) * (0.15 + 0.2 * u[6]),
    phase: u[7],
    men: [],
  };
  plan.men.push({ id: R.carrier, role: "carrier", build: cb, k: BUILDS[cb].scale, from: R.t0, i: 0 });

  const low = R.kind === "drag" || R.kind === "dive";
  const along = S.back + (u[8] - 0.5) * 0.15, across = S.aside + bulk;
  const inward = low ? 0.3 : 0.32 + 0.2 * u[9];
  plan.men.push({
    id: R.by, role: "tackler", build: db, k: BUILDS[db].scale, from: R.t0, i: 1, lead: true,
    bearing, lie, along, across: lie * across, axis: F - lie * inward,
    grip: S.grip + (u[10] - 0.5) * 0.06, lean: [S.lean[0] * D, S.lean[1] * D],
    // Which of his shoulders goes in: the one nearer the carrier's middle.
    over: R.kind === "hit" ? 1 : low ? 0.3 : 0.6,
    phase: u[11], bulk,
  });

  // Later tacklers take the free places nearest where they come from.
  const taken = [{ a: along, l: lie * across, axis: F - lie * inward }];
  const used = [bearing];
  R.helpers.forEach((h, j) => {
    const q = rng(hash(`${R.seed}|${h.id}`)), v = [q(), q(), q(), q()];
    let b = G.near && G.near[h.id] !== undefined ? G.near[h.id] : bearing + (j % 2 ? -1 : 1) * 1.9;
    // Room between the men holding him.
    for (let n = 0; n < 6; n++) for (const o of used) {
      const d = wrap(b - o);
      if (Math.abs(d) < 1.25) b = o + (d >= 0 ? 1 : -1) * 1.25;
    }
    used.push(b);
    const hb = buildOf(h.id), bk = wide(cb) + wide(hb) * 1.5;
    let best = null, cost = Infinity;
    for (const [a, l, tw] of SPOTS) for (const m of [1, -1]) {
      const L = l * m + m * bk, ax = F + tw * m;
      const want = Math.atan2(L, a), off = Math.abs(wrap(F + want - b));
      let c = off + (Math.abs(l) > 0.9 ? 0.5 : 0);
      for (const o of taken) c += crowd(a, L, tw * m, o.a, o.l, wrap(o.axis - F));
      if (c < cost) { cost = c; best = { a, l: L, axis: ax, m }; }
    }
    taken.push(best);
    // Now and then the last man in stays on his feet over the pile.
    const stays = j >= 1 && v[0] < 0.4;
    plan.men.push({
      id: h.id, role: "tackler", build: hb, k: BUILDS[hb].scale, from: h.t, i: j + 2, lead: false, stays,
      bearing: b, lie: best.m, along: best.a, across: best.l, axis: best.axis,
      grip: [0.36, 0.1, 0.24][j % 3], lean: [(30 + 8 * v[1]) * D, (40 + 8 * v[2]) * D],
      over: 0.5, phase: v[3], bulk: bk,
    });
  });
  plan.end = Math.max(R.t1, ...R.helpers.map((h) => h.t + 0.45)) + plan.settle + 0.25;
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
