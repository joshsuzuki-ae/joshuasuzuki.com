// How one tackle goes: which way the carrier falls, how he turns on the
// way down and where everyone comes to rest. Worked out once from the
// record and from the side each man holds on from.
import { clamp, lerp, sat, wrap, rng, hash } from "../math.js";
import { BUILDS } from "../rig.js";
import { GIRTH } from "../body.js";

const D = Math.PI / 180;

// Per kind. lean: tackler's lean at contact and at the end of the drive.
// grip: where on the carrier's trunk he holds, above the hips. drive: share
// of the fall direction taken from the carrier's travel. tip: [seconds,
// share of the whole] the way down is spread over. ride: how closely the
// tackler stays on him going over. stride: yards a cycle. churn: cycles a
// second on the spot. cLean: carrier's lean into his run. back, aside:
// where the tackler comes to rest from the carrier's hips. cover: how far
// the free hand comes over the ball.
export const STYLE = {
  wrap: { lean: [42, 50], grip: 0.34, drive: 0.3, tip: [0.72, 0.78], ride: 0.9, stride: 2.0, churn: 1.2, cLean: [12, 12], hip: 0.98, sway: 0.08, jolt: 0.18, back: -0.26, aside: 0.44, cover: 0.25 },
  drag: { lean: [34, 46], grip: 0.24, drive: 0.9, tip: [0.44, 0.48], ride: 0, stride: 2.8, churn: 0.6, cLean: [14, 28], hip: 1.0, sway: 0.05, jolt: 0.06, back: -0.8, aside: 0.46, cover: 0 },
  dive: { lean: [60, 74], grip: 0.05, drive: 0.75, tip: [0.46, 0.8], ride: 0, stride: 2.4, churn: 0.6, cLean: [16, 30], hip: 1.0, sway: 0.06, jolt: 0.12, back: -0.62, aside: 0.4, cover: 0 },
  hit: { lean: [50, 60], grip: 0.4, drive: 0, tip: [1.0, 1.0], ride: 1, stride: 2.0, churn: 1.0, cLean: [0, 0], hip: 0.97, sway: 0, jolt: 0.3, back: -0.3, aside: 0.46, cover: 0.1 },
  gang: { lean: [38, 46], grip: 0.32, drive: 0.7, tip: [0.52, 0.65], ride: 0.6, stride: 1.7, churn: 1.6, cLean: [12, 20], hip: 1.0, sway: 0.14, jolt: 0.12, back: -0.26, aside: 0.44, cover: 1 },
  sack: { lean: [40, 50], grip: 0.32, drive: 0.3, tip: [0.44, 0.8], ride: 0.85, stride: 1.5, churn: 1.6, cLean: [4, 8], hip: 1.0, sway: 0.12, jolt: 0.2, back: -0.24, aside: 0.42, cover: 1 },
};

const mixDir = (a, b, w) => Math.atan2(lerp(Math.sin(a), Math.sin(b), w), lerp(Math.cos(a), Math.cos(b), w));

// G: { bearing, angle, at, spot, near: { id: bearing } } in world yards.
export function makePlan(R, G, buildOf, scale = 1) {
  const r = rng(R.seed), u = Array.from({ length: 16 }, r);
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
  const total = R.t1 - R.t0;
  // He starts over ahead of the recorded fall, so that the way down is
  // seen. He still lands at t1.
  const drop = Math.max(R.t1 - R.fallT, Math.min(S.tip[0], total * S.tip[1]));
  const drive = total - drop, fallT = R.t1 - drop;
  const travel = gone > 0.15 ? Math.atan2(wy, wx) : kind === "hit" || kind === "sack" ? push : head;
  const low = kind === "drag" || kind === "dive";

  // Which way he goes down.
  const w = S.drive * sat((gone - 0.2) / 1.2);
  let F = mixDir(push, travel, w);
  const off = wrap(travel - bearing);
  // Carried on into the man in front of him.
  const through = kind !== "sack" && kind !== "hit" && gone > 0.3 && Math.abs(off) < 1.25;
  const way = Math.abs(off) > 0.2 ? Math.sign(off) : -side;
  if (kind === "hit") {
    // Along the tackler's path, and back the way the carrier came.
    F = push + clamp(wrap(head + Math.PI - push), -0.6, 0.6) * 0.5;
    if (gone > 0.3 && Math.abs(off) > 1.8) F = mixDir(F, travel, 0.4);
    else F += way * (0.1 + 0.25 * u[12]);
  } else if (through) {
    const by = kind === "dive" ? 0.75 + 0.3 * u[12] // over the low man
      : kind === "gang" ? 1.0 + 0.5 * u[12] // through the pile
      : R.lands === "forward" ? 1.1 + 0.3 * u[12]
      : R.lands === "back" ? 2.0 + 0.4 * u[12]
      : 1.45 + 0.5 * u[12]; // spun off him
    F = bearing + way * Math.max(by, Math.abs(off));
  }
  const into = wrap(F - bearing), least = kind === "dive" ? 0.75 : kind === "gang" ? 1.0 : 1.1;
  if (Math.abs(into) < least) F = bearing + (Math.abs(into) > 0.1 ? Math.sign(into) : way) * least;
  F = wrap(F);

  // Which side of the fall the tackler lies on.
  const lat = Math.sin(wrap(bearing - F));
  const lie = Math.abs(lat) > 0.15 ? Math.sign(lat) : u[1] < 0.5 ? 1 : -1;

  // How the carrier lands: the fall's direction off his facing.
  // 0 face down, ±π on his back, +π/2 on his left side.
  const rel0 = wrap(F - head), R0 = Math.abs(rel0);
  const sg = R0 > 0.25 && R0 < 2.9 ? Math.sign(rel0) : kind === "wrap" || kind === "sack" ? side : -lie;
  const long = kind === "sack" ? sat((total - 0.45) / 0.22) : sat((total - 0.55) / 0.45); // room to fight in
  let relF;
  switch (kind) {
    case "hit":
      relF = 2.65 + 0.35 * u[2];
      break;
    case "drag":
      relF = u[2] < 0.55 ? 0.5 + 0.6 * u[2] : 0.95 + 0.8 * (u[2] - 0.55);
      break;
    case "dive":
      // Over a low man in front he rolls onto a shoulder or his back.
      relF = A < 1.2 ? 1.7 + 0.8 * u[2] : R0 < 1.2 ? 0.4 + 0.9 * u[2] : 1.5 + 0.8 * u[2];
      break;
    case "gang":
      relF = R0 < 0.8 ? 0.5 + 0.8 * u[2] : R0 < 1.4 && u[2] < 0.5 ? 1.0 + 0.8 * u[2] : 1.8 + 0.9 * u[2];
      break;
    case "sack":
      // A short sack puts him straight down; a long one he twists out of.
      relF = R0 < 1.2 ? lerp(0.6, 1.5, long) + 0.3 * u[2] : lerp(2.75, 1.8, long) + 0.25 * u[2];
      break;
    default:
      if (A > 2.2 || R0 < 0.7) relF = 0.5 + 0.8 * u[2];
      else relF = u[2] < 0.65 ? 2.35 + 0.45 * u[3] : 1.5 + 0.5 * u[3];
  }
  // The landing the simulation named, where it names one. A hit puts him
  // on his back whatever it says.
  if (R.lands && kind !== "sack" && kind !== "hit") {
    // Dragged down going forward, he gets no further round than his side.
    const lands = low && R.lands === "back" && R0 < 1.2 ? "side" : R.lands;
    const [lo, hi] = lands === "forward" ? [0.3, 0.85] : lands === "side" ? [1.2, 1.9] : [2.35, 2.9];
    if (relF < lo || relF > hi) relF = lerp(lo, hi, u[2]);
  }
  // The ball is in his right arm: seldom flat on that side.
  if (sg < 0 && relF > 1.2 && relF < 2.0) relF = relF < 1.5 ? 1.1 : 2.15;
  relF *= sg;
  let turn = wrap((F - relF) - head);
  // Nobody spins more than about half way round in a short fall.
  const most = kind === "hit" ? 0.5 + 0.6 * total : 0.9 + 2.0 * Math.min(1, drive + drop * 0.6);
  if (Math.abs(turn) > most) {
    const other = wrap((F + relF) - head);
    if (Math.abs(other) < Math.abs(turn) - 0.4) { relF = -relF; turn = other; }
    else { turn = clamp(turn, -most, most); relF = wrap(F - (head + turn)); }
  }
  // Wrapped from the side, he is spun down.
  if (kind === "wrap" && A > 0.6 && A < 2.4) {
    const spin = (1.4 + 0.5 * u[13]) * (0.7 + 0.3 * long);
    if (Math.abs(turn) < spin) {
      // Of the two ways round, the one that lands him nearer the side meant.
      const aim = Math.abs(relF), land = (t) => Math.abs(wrap(F - (head + t)));
      const a = Math.abs(land(spin) - aim), b = Math.abs(land(-spin) - aim);
      const dir = Math.abs(a - b) < 0.3 ? (Math.abs(turn) > 0.15 ? Math.sign(turn) : -side) : a < b ? 1 : -1;
      turn = dir * spin;
      relF = wrap(F - (head + turn));
    }
  }

  // Down, he rolls part way onto a side.
  const L = Math.abs(relF), ls = Math.abs(relF) > 0.15 && L < 3.05 ? Math.sign(relF) : u[5] < 0.5 ? 1 : -1;
  const amt = 0.6 + 0.3 * u[6];
  let rest0 = L < 1.25 ? Math.min(1.45, L + Math.max(amt, 1.15 - L)) : L > 1.95 ? Math.max(1.8, L - amt * (kind === "hit" ? 0.85 : 1)) : L + (u[5] < 0.5 ? -0.4 : 0.4);
  if (ls < 0 && rest0 > 1.3 && rest0 < 1.95) rest0 = L < 1.6 ? Math.max(L, 1.3) : Math.min(L, 2.0);
  const roll = clamp(-wrap(ls * rest0 - relF), -1.0, 1.0), relR = wrap(relF - roll);

  const cb = buildOf(R.carrier), db = buildOf(R.by);
  const wide = (b) => (GIRTH[b] || GIRTH.receiver).half - 0.21;
  const bulk = wide(cb) + wide(db) * 1.5;

  // How hard it lands goes by the tackler's own run at him, where known.
  const run = H && H.dvx != null ? -(H.dvx * Math.cos(bearing) + H.dvy * Math.sin(bearing)) : null;
  const hard = run === null ? sat((R.close - 2) / 6) : 0.5 * sat((R.close - 2) / 6) + 0.5 * sat((run - 0.5) / 5);
  const speed = far / Math.max(0.3, total);
  // Stopped far shorter than his run would carry him, as a scrambling
  // quarterback is.
  const pace = H ? Math.hypot(H.vx, H.vy) : 0;
  const checked = kind === "sack" || kind === "hit" || !(pace > 3) ? 0 : sat((pace - 3) / 2) * sat((0.45 - gone / (pace * total)) / 0.12);
  // Carried on over the turf after landing.
  const onward = gone > 0.3 ? mixDir(F, travel, 0.6) : F;
  const plan = {
    R, S, kind, scale, t0: R.t0, fallT, t1: R.t1, total, drive, drop,
    bearing, push, angle, head, side, travel, far, speed, checked, F, lie, relF, relR, turn, long, hard, u,
    at, spot, way: G.way || null, low, over: kind === "dive" && A < 1.2,
    prone: sat(Math.cos(relF) * 0.5 + 0.5), // 1 face down, 0 on his back
    // Hips come to rest a little short of the spot, so the body lies across it.
    // Stopped short, they rest on it.
    rest: kind === "hit" ? lerp(-0.15, 0.3, sat(Math.cos(off) * far / 1.5)) : -0.22 * (1 - checked),
    slide: clamp(0.16 + 0.06 * speed + (kind === "hit" ? 0.08 : 0), 0.18, 0.34) * (kind === "sack" ? 0.7 : 1),
    onward,
    settle: 0.4 + 0.12 * u[4],
    roll,
    phase: u[7],
    men: [],
  };
  plan.men.push({ id: R.carrier, role: "carrier", build: cb, k: BUILDS[cb].scale, from: R.t0, i: 0 });

  const along = S.back + (u[8] - 0.5) * 0.12, across = S.aside + bulk;
  const inward = low ? 0.3 : kind === "hit" ? 0.2 + 0.12 * u[9] : kind === "wrap" ? 0.4 + 0.2 * u[9] : 0.3 + 0.15 * u[9];
  // How closely he rides the carrier down: fully from the far side of the fall.
  const ride = S.ride * sat((-Math.cos(wrap(bearing - F)) + (kind === "wrap" ? 0.6 : kind === "sack" ? 0.4 : 0.1)) / 0.7);
  // A rusher arriving at speed comes in lower and carries on further.
  const rush = kind === "sack" ? sat((hard - 0.3) / 0.6) : 0;
  plan.rush = rush;
  plan.slide *= 1 + 0.4 * rush;
  plan.men.push({
    id: R.by, role: "tackler", build: db, k: BUILDS[db].scale, from: R.t0, i: 1, lead: true,
    bearing, lie, along, across: lie * across, axis: F - lie * inward, ride,
    grip: S.grip + (u[10] - 0.5) * 0.06, lean: [(S.lean[0] + 6 * rush) * D, (S.lean[1] + 4 * rush) * D],
    over: kind === "hit" ? 1 : low ? 0.3 : 0.7,
    phase: u[11], bulk,
  });

  // Later tacklers go down on the side they come from, each minding only
  // those before him, so one more joining moves nobody.
  // Where the first man is carried round to.
  const swung = bearing + turn * (kind === "wrap" ? 0.3 : kind === "hit" ? 0 : 0.2);
  const taken = [{ a: along, l: lie * across, axis: -lie * inward, from: wrap(swung - F) }];
  const used = [bearing];
  R.helpers.forEach((h, j) => {
    const q = rng(hash(`${R.seed}|${h.id}`)), v = [q(), q(), q(), q()];
    const came = G.near && G.near[h.id] !== undefined ? G.near[h.id] : bearing + (j % 2 ? -1 : 1) * 1.9;
    // Joining late, he meets the others where they are going down.
    const gone = sat((h.t + 0.2 - fallT) / drop);
    const b = roomFor(came, gone > 0 ? used.map((o, i) => o + wrap(F + Math.atan2(taken[i].l, taken[i].a) - o) * gone) : used, swung);
    used.push(b);
    const hb = buildOf(h.id), bk = wide(cb) + wide(hb) * 1.5;
    const late = sat((h.t - R.t0) / total);
    // Now and then a later man stays on his feet over the pile.
    const stays = j >= 1 ? v[0] < 0.4 : late > 0.6 && v[0] < 0.35;
    const best = placeFor(wrap(b - F), taken, bk, stays, gone);
    taken.push(best);
    const m = best.l >= 0 ? 1 : -1;
    plan.men.push({
      id: h.id, role: "tackler", build: hb, k: BUILDS[hb].scale, from: h.t, i: j + 2, lead: false, stays,
      bearing: b, lie: m, along: best.a, across: best.l, axis: F + best.axis,
      ride: stays ? 0 : 0.55 * sat((-Math.cos(wrap(b - F)) + 0.1) / 0.6),
      grip: [0.36, 0.14, 0.26][j % 3], lean: [(34 + 8 * v[1]) * D, (42 + 8 * v[2]) * D],
      over: 0.6, phase: v[3], bulk: bk,
    });
  });
  plan.end = Math.max(R.t1, ...R.helpers.map((h) => h.t + 0.65)) + plan.settle + 0.35;
  return plan;
}

// The nearest free place round the carrier for a man coming from `came`,
// sooner beside those already on him than past them.
function roomFor(came, used, swung) {
  let best = came, cost = Infinity;
  for (let i = -24; i <= 24; i++) {
    const by = i * 0.1, b = came + by;
    let k = Math.abs(by) + 1.5 * Math.max(0, Math.abs(by) - 1.2);
    for (const o of used) {
      const d = wrap(o - came);
      k += 6 * Math.max(0, 1.15 - Math.abs(wrap(b - o)));
      // Past him on the way round.
      if (Math.abs(d) > 0.3 && d * by > 0 && Math.abs(d) < Math.abs(by)) k += 1.2;
    }
    k += 3 * Math.max(0, 1.0 - Math.abs(wrap(b - swung)));
    if (k < cost) { cost = k; best = b; }
  }
  return best;
}

// Where a later tackler holding on from `from` (off the fall's direction)
// lies down: near that side, chest over the carrier, turned along him
// where that costs little.
const RINGS = [0.62, 0.85, 1.05], TWISTS = [0, 0.5, 0.85], ALONG = [-0.6, 0, 0.4, 0.75];
function placeFor(from, taken, bk, stays, gone) {
  let best = null, cost = Infinity;
  for (let i = -4; i <= 4; i++) {
    const th = from + i * 0.3, c = Math.cos(th), s = Math.sin(th);
    for (const r of RINGS) {
      const a = 0.05 + c * r, l = s * (r + bk);
      // His chest comes down over the carrier's body.
      const aimA = clamp(a * 0.7 + 0.15, -0.5, 0.55);
      const inward = Math.atan2(-l, aimA - a), to = Math.atan2(l, a);
      let cross = 0;
      for (const o of taken) cross += crossing(from, to, o);
      for (const tw of TWISTS) {
        const axis = inward + clamp(wrap(-inward), -1.6, 1.6) * tw;
        const turnBy = Math.abs(wrap(axis - from - Math.PI));
        let k = Math.abs(i * 0.3) * 1.4 + 0.5 * turnBy + 2 * Math.max(0, turnBy - 1.4) + (r > 1 ? 1.6 : r > 0.7 ? (stays ? 0 : 0.5) : stays ? 0.4 : 0) + gone * 1.5 * Math.abs(i * 0.3);
        k += 0.35 * Math.abs(wrap(axis)); // along the pile, as bodies in one lie
        // Every cost below only adds, so a place already dearer is dropped.
        if (k + cross >= cost + 1e-9) continue;
        // Clear of the carrier's own trunk and legs.
        const ca = Math.cos(axis), sa = Math.sin(axis);
        for (const q of ALONG) {
          const pa = a + ca * q, pl = l + sa * q;
          const d = Math.hypot(pa - clamp(pa, -0.8, 0.8), pl);
          const need = q > 0.2 ? 0.22 : 0.42;
          if (d < need) k += (need - d) * 8;
        }
        for (const o of taken) { if (k + cross >= cost + 1e-9) break; k += crowd(a, l, ca, sa, o); }
        k += cross;
        if (k < cost) { cost = k; best = { a, l, axis, from }; }
      }
    }
  }
  return best;
}

// Two men who pass each other on the way down round the carrier.
function crossing(from, to, o) {
  const mid = from + wrap(to - from) / 2, end = Math.atan2(o.l, o.a), omid = o.from + wrap(end - o.from) / 2;
  return 4 * Math.max(0, 0.9 - Math.abs(wrap(mid - omid)));
}

// Overlap of two lying bodies given in the fall's frame.
function crowd(a1, l1, c1, s1, o) {
  const a2 = o.a, l2 = o.l;
  if (Math.abs(a1 - a2) > 2 || Math.abs(l1 - l2) > 2) return 0;
  let c = 0;
  const c2 = Math.cos(o.axis), s2 = Math.sin(o.axis);
  for (let i = -0.7; i < 0.8; i += 0.45) for (let j = -0.7; j < 0.8; j += 0.45) {
    const x = a1 + c1 * i - a2 - c2 * j, y = l1 + s1 * i - l2 - s2 * j, d2 = x * x + y * y;
    if (d2 < 0.3025) c += (0.55 - Math.sqrt(d2)) * 8;
  }
  return c;
}
