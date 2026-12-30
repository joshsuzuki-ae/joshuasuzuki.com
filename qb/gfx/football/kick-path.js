// Where a kicked ball goes and how it turns. Each kick is worked out once
// as a chain of arcs, so any moment of it can be read back. Pure maths,
// z up, yards. The offense kicks toward +y.
import { clamp, smooth, cross, unit, turn, square, pose, blendPose } from "./flight.js";
import { diceOf } from "./spiral.js";
import { FIELD_WIDTH, END_LINE_OPP } from "./stage.js";

const TAU = Math.PI * 2;
export const MID = FIELD_WIDTH / 2;
// The far goal posts as qb/gfx/sideline/layout.js stands them.
export const POSTS = Object.freeze({ x: MID, y: END_LINE_OPP, bar: 3.33, half: 3.08, top: 14.6, r: 0.1 });
// Height the path keeps on the turf; the drawn ball is lifted to suit its size.
export const LOW = 0.3;
const lerp = (a, b, k) => a + (b - a) * k;
const num = (v, d) => (Number.isFinite(v) ? v : d);

// An arc from a to b over T seconds that rises `lift` yards over the
// straight line at its middle. `bend` bows it sideways (yards in x at
// the middle), `curl` has it still bending that way as it arrives, and
// `drag` lets it lose pace along the ground.
function arc(a, b, T, lift, { bend = 0, curl = 0, drag = 0, spin = 1, axis = null } = {}) {
  const g = (8 * lift) / (T * T), vz = (b[2] - a[2]) / T + 0.5 * g * T;
  const run = (u) => u * (1 + drag) - drag * u * u, pace = (u) => 1 + drag - 2 * drag * u;
  return {
    a, b, T, g, spin, axis,
    at(t) {
      const u = clamp(t / T), k = run(u), s = u * T;
      return [a[0] + (b[0] - a[0]) * k + bend * 4 * u * (1 - u) + curl * (u * u * u - u), a[1] + (b[1] - a[1]) * k, a[2] + vz * s - 0.5 * g * s * s];
    },
    vel(t) {
      const u = clamp(t / T), k = pace(u) / T;
      return [(b[0] - a[0]) * k + (bend * 4 * (1 - 2 * u) + curl * (3 * u * u - 1)) / T, (b[1] - a[1]) * k, vz - g * u * T];
    },
  };
}

// Carries an arc on past its end under the same pull, down to the turf,
// slowing so that it comes down before `limit` in y.
function carryOn(A, limit, keep = 1) {
  const v = A.vel(A.T), g = Math.max(A.g, 24), vz = Math.min(v[2] * keep, 4);
  const T = Math.max(0.2, (vz + Math.sqrt(vz * vz + 2 * g * Math.max(0.01, A.b[2] - LOW))) / g);
  const dy = Math.min(v[1] * T * keep, Math.max(1, limit - A.b[1]));
  const k = dy / Math.max(1e-6, v[1] * T);
  return arc(A.b, [A.b[0] + v[0] * T * Math.max(k, 0.5), A.b[1] + dy, LOW], T, (g * T * T) / 8, { drag: 0.25 });
}

// A few hops off the turf from `p`, each shorter and lower.
function hops(p, dir, r, { reach = 5, high = 1.6, n = 3, g = 36, limit = 121 } = {}) {
  const out = [];
  let at = p, d = dir;
  for (let i = 0; i < n; i++) {
    d = unit([d[0] + (r() - 0.5) * 0.9, d[1], 0]);
    const to = [clamp(at[0] + d[0] * reach, 1.5, FIELD_WIDTH - 1.5), Math.min(limit, at[1] + d[1] * reach), LOW];
    out.push(arc(at, to, Math.sqrt((8 * high) / g), high, { spin: 0.8 - i * 0.2, axis: (r() - 0.5) * 1.2 }));
    at = to; reach *= 0.6; high *= 0.45;
  }
  return out;
}

const flat = (a, b) => unit([b[0] - a[0], b[1] - a[1], 0]);

// How a missed kick misses. Short kicks are pushed wide or hit the iron;
// long ones may also die short.
export function missOf(dist, roll) {
  const short = clamp((dist - 50) / 14) * 0.5;
  if (roll < short) return "short";
  return roll < short + (1 - short) * 0.36 ? "post" : "wide";
}

function placeKick(e, r, how, put) {
  const pat = e.kind === "pat";
  const dist = pat ? 33 : clamp(num(e.dist, 117 - num(e.los, 75)), 18, 75);
  const x0 = pat ? MID : clamp(num(e.ballX, MID), MID - 4, MID + 4);
  const from = put.from([x0, POSTS.y - dist, LOW]);
  const far = clamp((dist - 20) / 48);
  const T = lerp(1.05, 1.95, far);
  let side = r() < 0.5 ? -1 : 1;
  const way = e.good ? "good" : how || missOf(dist, r());
  if (way !== "good" && put.side) side = put.side(side, [MID, POSTS.y, 8], POSTS.half + 4);
  // How high over the bar it crosses, and how much it hangs.
  let zc = lerp(10, 6, far) + (r() - 0.5) * 2.2;
  const hang = lerp(3.2, 9.5, far) * (0.9 + 0.2 * r());
  let dx = (r() - 0.5) * lerp(1.6, 3.0, far), curl = (r() - 0.5) * 0.8;
  const segs = [];

  if (way === "short") {
    const to = [MID + (r() - 0.5) * 3, Math.max(from[1] + 8, POSTS.y - 3.5 - r() * 4), LOW];
    const A = arc(from, to, T, hang + 2.5, { drag: 0.18 });
    segs.push(A, ...hops(to, flat(from, to), r, { reach: 2.6, high: 1.3, limit: POSTS.y - 0.8 }));
  } else {
    // A miss leaves toward the middle and curls out late.
    if (way === "wide") {
      dx = side * (POSTS.half + 2.3 + r() * 1.8);
      curl = side * (3 + r() * 2.5);
      zc = clamp(zc - 0.8, 5.5, 11.5);
    } else if (way === "post") {
      dx = side * (POSTS.half - 0.12);
      curl = side * (1.5 + r() * 1.5);
      zc = clamp(zc, 6, 10.5);
    }
    const hit = [MID + dx, POSTS.y - (way === "post" ? 0.25 : 0), zc];
    const A = arc(from, hit, T, hang, { curl });
    segs.push(A);
    if (way === "post") {
      const to = [MID + side * (POSTS.half + 3.5 + r() * 2.5), POSTS.y - 3 - r() * 3, LOW];
      // Knocked off sideways and falling, with a little hop.
      const F = 0.5 + zc * 0.03;
      segs.push(arc(hit, to, F, (zc - LOW) / 4 + 0.25, { spin: 1.5, axis: side * 1.1, drag: 0.2 }));
      segs.push(...hops(to, [side, -0.6, 0], r, { reach: 2.2, high: 1, n: 2 }));
    } else {
      const C = carryOn(A, 121.5, 0.8);
      segs.push(C, ...hops(C.b, flat(from, hit), r, { reach: 1.5, high: 0.9, n: 1, limit: 122.5 }));
    }
  }
  return { way, segs, land: T, dist, turns: lerp(3.4, 2.7, far) * (0.92 + 0.16 * r()), tilt: way === "good" ? (r() - 0.5) * 0.2 : side * (0.25 + r() * 0.3), posts: true };
}

function punt(e, r, how, put) {
  const los = clamp(num(e.los, 30), 1, 99), o = e.over || {};
  const tb = !!o.touchback;
  const x0 = clamp(num(e.ballX, MID), MID - 4, MID + 4);
  const start = [x0, Math.max(-7, los - 13), 0.8];
  const y1 = tb ? 103 + r() * 3.5 : clamp(100 - num(o.oppSpot, 100 - los - 42), los + 8, 99);
  const len = y1 - start[1];
  const pinned = !tb && y1 >= 88;
  // Downed near the goal line, it is aimed toward a corner.
  const side = r() < 0.5 ? -1 : 1;
  const x1 = tb ? MID + side * (7 + r() * 8) : pinned ? MID + side * (10 + r() * 8) : MID + (r() - 0.5) * 16;
  const [from, to] = put.both(start, [x1, y1, LOW]);
  const T = clamp(1.55 + len * 0.012, 1.85, 2.3);
  const A = arc(from, to, T, put.lift(from, to, clamp(9 + len * 0.17, 14, 19)), { drag: 0.16, bend: (r() - 0.5) * 3 });
  const segs = [A, ...hops(to, flat(from, to), r, pinned ? { reach: 1.6, high: 1.1, n: 2, limit: 99.6 } : { reach: 5, high: 1.8, limit: tb ? 111 : 108 })];
  return { way: tb ? "touchback" : "down", segs, land: T, dist: len, turns: 2.3 + r() * 0.5, tilt: (r() - 0.5) * 0.35 };
}

function kickoff(e, r, how, put) {
  const k = e.kickoff || {}, tb = !!k.touchback;
  const side = r() < 0.5 ? -1 : 1;
  // Into the landing zone, or on into the end zone.
  const y1 = tb ? 103 + r() * 3 : clamp(100 - num(k.spot, 29) * 0.45 + (r() - 0.5) * 4, 84, 96);
  const [from, to] = put.both([MID, 35, LOW + 0.1], [MID + side * (tb ? 7 + r() * 7 : 2 + r() * 10), y1, LOW]);
  const T = tb ? 2.2 : 2.05;
  const A = arc(from, to, T, put.lift(from, to, 17 + r() * 2), { drag: 0.14, bend: (r() - 0.5) * 3 });
  return { way: tb ? "touchback" : "down", segs: [A, ...hops(to, flat(from, to), r, { reach: 5, high: 1.8, limit: 111 })], land: T, dist: y1 - 35, turns: 2.8 + r() * 0.5, tilt: (r() - 0.5) * 0.25 };
}

function onside(e, r, how, put) {
  const k = e.kickoff || {}, got = !!k.recovered;
  const y1 = got ? clamp(num(k.spot, 45), 40, 60) : clamp(100 - num(k.spot, 55), 40, 60);
  const side = r() < 0.5 ? -1 : 1;
  const [from, end] = put.both([MID, 35, LOW + 0.1], [MID + side * (7 + r() * 4), y1, LOW]);
  const on = (u, off = 0) => [lerp(from[0], end[0], u) + off, lerp(from[1], end[1], u), LOW];
  // Driven into the turf a quarter second after the kick, where the game sounds it.
  const p1 = on(0.3), p2 = on(0.78, side * 0.8), p3 = on(0.93, -side * 0.3);
  const segs = [
    arc(from, p1, 0.15, 0.12, { spin: -1.4 }),
    arc(p1, p2, 0.65, 2.4, { spin: 1.3, axis: side * 0.7 }),
    arc(p2, p3, 0.28, 0.7, { spin: 1, axis: -side * 0.8 }),
    arc(p3, end, 0.2, 0.2, { spin: 0.6 }),
  ];
  return { way: got ? "recovered" : "lost", segs, land: 1.08, dist: y1 - 35, turns: 3.2, tilt: side * 0.4, low: true };
}

const KINDS = { fg: placeKick, pat: placeKick, punt, kickoff, onside };
export const KICK_KINDS = Object.keys(KINDS);

// The whole kick. e: what start() in kick.js is given. `how` forces the
// kind of miss; `put` may move its ends into a still view. Returns { kind, way, land, end, from, to, at(t), vel(t),
// pose(t), rate(t), hits, ... } with times from the moment it is struck.
const AS_IS = { from: (p) => p, both: (a, b) => [a, b], lift: (a, b, l) => l };
export function kickPath(e, seed = 1, how = null, put = AS_IS) {
  const make = Object.hasOwn(KINDS, e.kind) ? KINDS[e.kind] : null;
  if (!make) return null;
  const r = diceOf(seed);
  const K = make(e, r, how, put);
  const dir = flat(K.segs[0].a, K.segs[0].b);
  const W = K.turns * TAU;
  let t0 = 0, turned = 0;
  const hits = [];
  for (const [i, s] of K.segs.entries()) {
    s.t0 = t0; s.p0 = turned; s.w = W * s.spin;
    const d = flat(s.a, s.b), lean = s.axis === null ? K.tilt : s.axis;
    // End over end, the top coming back toward the kicker.
    s.ax = unit([d[1] + d[0] * lean, -d[0] + d[1] * lean, 0.12 * lean]);
    s.n0 = square(s.ax, i === 0 ? (e.kind === "punt" ? [dir[0], dir[1], 0.5] : [dir[0] * 0.35, dir[1] * 0.35, 1]) : [d[0], d[1], 0.6]);
    if (i > 0 && s.a[2] <= LOW + 1e-6) hits.push(t0);
    t0 += s.T; turned += s.w * s.T;
  }
  const end = t0, last = K.segs[K.segs.length - 1];
  const segAt = (t) => { for (const s of K.segs) if (t < s.t0 + s.T) return s; return last; };
  const spinOf = (s, t) => {
    const n = turn(s.n0, s.ax, s.w * t);
    return { nose: n, lace: turn(cross(s.ax, n), n, 0.5 + 1.3 * (s.t0 + t)) };
  };
  const restDir = flat(last.a, last.b);
  const rest = pose([restDir[0] + 0.5, restDir[1], 0], [0, 0, 1]);
  const raw = (t) => {
    const s = segAt(t), u = clamp(t - s.t0, 0, s.T);
    let p = spinOf(s, u);
    const i = K.segs.indexOf(s);
    if (i > 0 && u < 0.08) { const q = K.segs[i - 1]; p = blendPose(spinOf(q, q.T), p, smooth(u / 0.08)); }
    return p;
  };
  const final = raw(end);
  return {
    ...K, kind: e.kind, end, hits, dir,
    from: K.segs[0].a, to: segAt(K.land - 1e-6).b, rest: last.b,
    at(t) { if (t >= end) return last.b.slice(); const s = segAt(Math.max(0, t)); return s.at(Math.max(0, t - s.t0)); },
    vel(t) { if (t < 0 || t >= end) return [0, 0, 0]; const s = segAt(t); return s.vel(t - s.t0); },
    pose(t) { return t >= end ? blendPose(final, rest, smooth((t - end) / 0.25)) : raw(Math.max(0, t)); },
    rate(t) { return t < 0 || t >= end ? 0 : segAt(t).w; },
  };
}
