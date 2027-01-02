// Handoffs and fakes on the measured clock: where the back and the
// quarterback meet, how the back gets there, and where the quarterback goes
// after.
//
// Figures from NFL tracking and tape. Under center the back starts 7.5 yd
// deep and takes the ball 5.3 deep at 4.7 yd/s, 1.4 s after the snap; the
// quarterback runs back to meet him and carries on to about 9 yd. From the
// gun the back starts 5.4 deep and 2.3 wide and takes it in front of the
// quarterback at 1.1-1.2 s: across his face at 4.1 yd/s on most zone and
// gap runs, angling in from the same side at 3.1 on duo and draws.
//
// State a picture may read: s.mesh and s.carryOut.

import { clamp, lerp } from "./geom.js";
import { hypot, sin, cos, atan2 } from "./math.js";
import { moveDir, brake } from "./players.js";
import { createRng } from "./rng.js";
import { runCall } from "./run-game.js";
import { END_LINE_OWN, FIELD_WIDTH } from "./field.js";
import { carried } from "./backfield-room.js";

export const MESH = {
  start: 0.15, // seconds after the snap the back leaves
  speed: { gun: 4.2, pistol: 4.5, center: 5.6 }, // at the exchange
  window: 0.15,
  carry: { gun: 2.6, pistol: 3, center: 4.7 }, // yards the quarterback carries out
  carryFor: 1.2,

  // Called runs.
  align: { center: 7.65, pistol: 7.5, gun: 5.4, gunWide: 2.3 }, // where the back sets
  gap: { center: 0.92, pistol: 0.88, gun: 0.86 }, // between their centers at the exchange
  lead: 0.22, // yards short of the closest point he takes it
  ride: { center: 0.16, pistol: 0.2, gun: 0.26 }, // seconds both have hands on it
  spread: { t: 0.07, depth: 0.18, lat: 0.15, v: 0.25 },
  jab: 0.2, // yards the wrong way on a counter
  jabFor: 0.55,
  latest: 0.65, // latest the back leaves his stance
  outEase: 8, // yd/s per second the quarterback changes pace in the carry-out
  // The carry-out of a called run, one swell of speed along an arc.
  out: {
    // [least, most] of his top pace, and of the seconds he takes to reach it.
    peak: { center: [4.3, 5.3], pistol: [3.2, 4.6], gun: [2.1, 4.4] },
    rise: { center: [0.25, 0.5], pistol: [0.25, 0.5], gun: [0.5, 0.85] },
    fall: { center: [1.3, 2.1], pistol: [1.1, 1.7], gun: [0.9, 1.6] }, // seconds he takes to come to rest
    // Under center, by run: yards across (away from the run), yards back,
    // and how much longer than usual he carries on.
    away: { insideZone: [2.3, 4.7, 1.05], wideZone: [3.8, 4.6, 1.2], duo: [0.5, 4.5, 0.9], power: [1.8, 4.3, 1], counter: [2.0, 4.3, 1], draw: [0.2, 4.2, 0.9] },
    vary: 1.4, // yards either way on how far across
    deep: 0.9, // and how far back
    far: [0.75, 1.6], // in the gun and pistol, how far he goes beside the track's own
    bend: 0.5, // how much the arc bows
  },
};

// The exchange by run. t: added to the drop's mesh time; depth, lat: where
// the back takes it (lat toward the run); head: his heading in degrees off
// downfield; v: his speed; aim, cross: his lat 2 yd behind the line and at
// it; line: when he reaches the line; out: [lat, depth] the quarterback
// carries out to; rev: reverse pivot; share: how often he crosses the face.
export const TRACKS = {
  center: {
    insideZone: { t: 0, depth: 5.3, lat: 1.6, head: 24, v: 5.2, aim: 2.0, cross: 1.8, out: [-0.9, 10.6], line: 2.6 },
    wideZone: { t: 0.03, depth: 5.4, lat: 2.7, head: 48, v: 5.6, aim: 6.6, cross: 8.2, out: [-0.6, 10.5], line: 2.8 },
    duo: { t: -0.03, depth: 5.2, lat: 1.1, head: 15, v: 5.05, aim: 1.5, cross: 1.8, out: [0.0, 10.4], line: 2.55 },
    power: { t: 0.02, depth: 5.3, lat: 1.1, head: 24, v: 5.05, aim: 2.9, cross: 4.3, out: [-1.3, 10.3], rev: true, line: 2.7 },
    counter: { t: 0.06, depth: 5.35, lat: 1.0, head: 24, v: 4.9, aim: 2.8, cross: 4.2, out: [-1.4, 10.3], rev: true, line: 2.75 },
    draw: { t: 0.1, depth: 5.5, lat: 1.0, head: 15, v: 3.8, aim: 1.2, cross: 1.6, out: [0.3, 9.6], line: 2.9 },
  },
  pistol: {
    insideZone: { t: 0.12, depth: 5.5, lat: 1.1, head: 22, v: 4.4, aim: 2.0, cross: 2.0, out: [-1.6, 7.6], line: 2.75 },
    wideZone: { t: 0.15, depth: 5.8, lat: 2.0, head: 52, v: 4.9, aim: 6.4, cross: 7.6, out: [-2.4, 6.8], line: 2.95 },
    duo: { t: 0.1, depth: 5.5, lat: 0.9, head: 14, v: 4.3, aim: 1.1, cross: 1.4, out: [-1.4, 7.0], line: 2.6 },
    power: { t: 0.15, depth: 5.6, lat: 0.85, head: 18, v: 4.1, aim: 2.7, cross: 4.2, out: [-2.8, 6.2], rev: true, line: 2.8 },
    counter: { t: 0.2, depth: 5.6, lat: 0.8, head: 20, v: 4.1, aim: 2.7, cross: 4.2, out: [-2.8, 6.2], rev: true, line: 2.85 },
    draw: { t: 0.3, depth: 5.6, lat: 0.9, head: 14, v: 3.2, aim: 1.1, cross: 1.4, out: [0.2, 8.0], line: 3.0 },
  },
  // From the gun, across the quarterback's face. ql, qd: where he stands.
  cross: {
    insideZone: { t: 0.02, ql: 0, qd: 5.1, head: 48, v: 3.8, aim: 1.2, cross: 1.8, out: [-3.4, 5.0], line: 2.35, share: 0.8 },
    wideZone: { t: -0.02, ql: 0.1, qd: 5.2, head: 70, v: 4.4, aim: 4.6, cross: 6.4, out: [-2.6, 5.6], line: 2.65, share: 1 },
    duo: { t: 0.02, ql: 0, qd: 5.1, head: 42, v: 3.5, aim: 0.9, cross: 1.3, out: [-2.6, 5.4], line: 2.40, share: 0.2 },
    power: { t: 0.04, ql: 0, qd: 5.2, head: 60, v: 3.9, aim: 3.2, cross: 5.0, out: [-2.8, 5.7], line: 2.65, share: 0.8 },
    counter: { t: 0.1, ql: 0, qd: 5.2, head: 60, v: 3.9, aim: 3.2, cross: 5.0, out: [-2.8, 5.7], line: 2.70, share: 0.9 },
    draw: { t: 0.22, ql: 0, qd: 5.5, head: 40, v: 3.2, aim: 0.8, cross: 1.2, out: [-0.8, 8.0], line: 2.75, share: 0.2 },
  },
  // And from the side the run goes to.
  same: {
    insideZone: { t: -0.02, ql: 0.25, qd: 5.05, head: -38, v: 3.4, aim: 0.3, cross: 0.6, out: [2.6, 5.6], line: 2.40 },
    wideZone: { t: 0, ql: 1.0, qd: 4.9, head: 15, v: 3.4, aim: 4.4, cross: 5.8, out: [-2.0, 5.8], line: 2.70 },
    duo: { t: 0.02, ql: 0.3, qd: 5.05, head: -28, v: 3.3, aim: 0.9, cross: 1.3, out: [2.0, 6.8], line: 2.40 },
    power: { t: 0.04, ql: 0.3, qd: 5.15, head: -36, v: 3.5, aim: 1.2, cross: 2.0, out: [1.8, 7.4], line: 2.60 },
    counter: { t: 0.1, ql: 0.3, qd: 5.15, head: -36, v: 3.5, aim: 1.2, cross: 2.0, out: [1.8, 7.4], line: 2.65 },
    draw: { t: 0.22, ql: 0.3, qd: 5.5, head: -28, v: 3.1, aim: 0.7, cross: 1.2, out: [0.3, 8.0], line: 2.75 },
  },
};

const dice = (state, what) => createRng(`${state.setup.seed ?? 1}:${what}`);
const RAD = Math.PI / 180;

// On a called run the back sets where backs set to take a handoff: deeper
// under center, wider and a step deeper in the gun, and on the side the
// scheme usually starts him from. A custom alignment keeps its side.
export function setBack(state) {
  const rb = state.byRole && state.byRole.rb;
  const d = state.drop;
  if (!rb || !d || !d.run || d.was === undefined) return;
  const kind = state.formDef && state.formDef.qb;
  const A = MESH.align;
  const off = rb.x - state.ballX;
  if (Math.abs(off) > 2.8 || state.los - rb.y < 3.5) return;
  const floor = END_LINE_OWN + 1.5;
  if (kind === "center" || kind === "pistol") {
    rb.y = Math.max(floor, Math.min(rb.y, state.los - A[kind]));
  } else if (Math.abs(off) > 0.5) {
    const { runType, side } = runCall(state);
    let to = Math.sign(off);
    const taken = state.offense.some((p) => p !== rb && p !== state.qb && Math.abs(p.x - state.ballX) < 3.2 && state.los - p.y > 3);
    if (!taken && !state.setup.alignment) to = dice(state, "backside").chance(TRACKS.cross[runType].share) ? -side : side;
    rb.x = state.ballX + to * Math.max(Math.abs(off), A.gunWide);
    rb.y = Math.max(floor, Math.min(rb.y, state.los - A.gun));
    rb.alignSide = to;
    rb.setFor = true;
  }
  rb.home = { x: rb.x, y: rb.y };
}

// The full call names the side the back really set on.
export function nameBack(state) {
  const rb = state.byRole && state.byRole.rb;
  if (!rb || !rb.setFor || !state.call) return;
  const strong = (rb.home.x - state.ballX) * state.dir > 0;
  state.call = state.call.map((c) => (/^Back (Strong|Weak)$/.test(c.text) ? { ...c, text: strong ? "Back Strong" : "Back Weak", gloss: `The back sets ${strong ? "to the call side" : "away from the call side"}, next to you.` } : c));
}

// Set to take a handoff: not motioned out wide or up on the line.
const inBackfield = (state, rb) => Math.abs(rb.x - state.ballX) < 3.6 && state.los - rb.y > 3.8 && !rb.jetSnap;

// `side`: the side the run goes to.
export function planMesh(state, side) {
  const d = state.drop;
  const rb = state.byRole.rb;
  state.mesh = null;
  state.carryOut = null;
  if (!rb || !(d.mesh || d.fake)) return;
  if (d.fake) {
    const L = state.dropPlan.legs[0];
    state.mesh = { kind: "fake", rb: rb.id, t0: d.fake - MESH.window, t: d.fake, t1: d.fake + MESH.window, x: L.x1, y: L.y1, given: false };
    return;
  }
  const kind = d.run ? "handoff" : d.option ? "option" : "rpo";
  if (d.run && rb.attrs.body === 2 && inBackfield(state, rb)) return planPath(state, rb, kind, side || 1);
  const x = state.dropTarget.x + side * 0.7;
  const y = state.dropTarget.y - 0.2;
  state.mesh = { kind, rb: rb.id, t0: d.mesh - MESH.window, t: d.mesh, t1: d.mesh + MESH.window, x, y, given: null };
  const k = state.clock.kind;
  state.carryOut = { t0: d.mesh, t1: d.mesh + MESH.carryFor, x: state.dropTarget.x - side * MESH.carry[k], y: state.dropTarget.y - 1 };
}

// ------------------------------------------------------------ paths

// A smooth path through points, as a polyline with its running length.
// `h0`, `h1`: headings [x, y] out of the first point and into the last.
export function curve(pts, h0, h1, per = 8) {
  const n = pts.length;
  const tan = pts.map((p, i) => {
    const a = pts[Math.max(0, i - 1)];
    const b = pts[Math.min(n - 1, i + 1)];
    let tx = b.x - a.x;
    let ty = b.y - a.y;
    const l = hypot(tx, ty) || 1;
    tx /= l;
    ty /= l;
    if (i === 0 && h0) [tx, ty] = h0;
    if (i === n - 1 && h1) [tx, ty] = h1;
    return [tx, ty];
  });
  const xs = [pts[0].x];
  const ys = [pts[0].y];
  const ss = [0];
  for (let i = 0; i < n - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const k = hypot(b.x - a.x, b.y - a.y) / 3;
    const c1x = a.x + tan[i][0] * k;
    const c1y = a.y + tan[i][1] * k;
    const c2x = b.x - tan[i + 1][0] * k;
    const c2y = b.y - tan[i + 1][1] * k;
    for (let j = 1; j <= per; j++) {
      const u = j / per;
      const w = 1 - u;
      const x = w * w * w * a.x + 3 * w * w * u * c1x + 3 * w * u * u * c2x + u * u * u * b.x;
      const y = w * w * w * a.y + 3 * w * w * u * c1y + 3 * w * u * u * c2y + u * u * u * b.y;
      const m = xs.length - 1;
      ss.push(ss[m] + hypot(x - xs[m], y - ys[m]));
      xs.push(x);
      ys.push(y);
    }
  }
  return { xs, ys, ss, len: ss[ss.length - 1] };
}

// The point `s` yards along a path (carried straight on past its end).
export function along(P, s, out = { x: 0, y: 0, hx: 0, hy: 1 }) {
  const n = P.ss.length;
  let i = 1;
  let hi = n - 1;
  while (i < hi) {
    const mid = (i + hi) >> 1;
    if (P.ss[mid] < s) i = mid + 1;
    else hi = mid;
  }
  const seg = P.ss[i] - P.ss[i - 1] || 1e-6;
  const u = (s - P.ss[i - 1]) / seg;
  out.x = P.xs[i - 1] + (P.xs[i] - P.xs[i - 1]) * u;
  out.y = P.ys[i - 1] + (P.ys[i] - P.ys[i - 1]) * u;
  out.hx = (P.xs[i] - P.xs[i - 1]) / seg;
  out.hy = (P.ys[i] - P.ys[i - 1]) / seg;
  return out;
}

// Building speed: v = V (u + c u (1 - u)). Mean share 0.5 + c / 6.
const built = (u, c) => (u * u) / 2 + c * ((u * u) / 2 - (u * u * u) / 3);

// The quarterback's way to the mesh: v rises over `r`, holds, and ends at
// `e` of its peak. With `e` of 1 he builds the whole way and is still
// gaining a little at the mesh: v = V (1 - (1 - u)^4), with `r` of an even
// rise mixed in.
function qbShare(u, r, e) {
  if (e === 1) {
    if (u <= 0) return 0;
    u = Math.min(u, 1);
    const w = 1 - u;
    const round = u - (1 - w * w * w * w * w) / 5;
    return (round + (r * u * u) / 2) / (0.8 + r / 2);
  }
  const f = 0.35;
  const area = 1 - r / 2 - (f / 2) * (1 - e);
  let s;
  if (u <= 0) return 0;
  if (u < r) s = (u * u) / (2 * r);
  else if (u < 1 - f) s = u - r / 2;
  else {
    const w = Math.min(u, 1) - (1 - f);
    s = u - r / 2 - ((1 - e) * w * w) / (2 * f);
  }
  return s / area;
}

function planPath(state, rb, kind, side) {
  const d = state.drop;
  const k = state.clock.kind;
  const { runType } = runCall(state);
  const g = dice(state, "mesh");
  const S = MESH.spread;
  const jit = (a) => g.range(-a, a);
  const bx = state.ballX;
  const los = state.los;
  const L = (x) => (x - bx) * side;
  const W = (l, depth) => ({ x: bx + side * l, y: Math.max(END_LINE_OWN + 1, los - depth) });
  const l0 = L(rb.x);
  const d0 = los - rb.y;
  const beside = Math.abs(l0) > 0.7 && d0 - (los - state.qbStart.y) < 2;
  const table = beside ? (l0 < 0 ? "cross" : "same") : k === "center" ? "center" : "pistol";
  const T = TRACKS[table][runType] || TRACKS[table].insideZone;
  const shape = beside ? "gun" : table;
  const t = Math.round((d.mesh + T.t + jit(S.t)) * 60) / 60; // on a step
  let v = T.v + jit(S.v);
  const gap = MESH.gap[shape];
  const head = T.head * RAD;
  // Heading and the way from the quarterback to the back, in (lat, forward).
  const hl = sin(head);
  const hf = cos(head);
  const inward = table === "cross" ? -1 : 1; // the side of his path the back is on
  const nl = inward * hf;
  const nf = -inward * hl;
  const lead = MESH.lead;
  const clear = Math.sqrt(Math.max(0.3, gap * gap - lead * lead));
  const ol = nl * clear - hl * lead;
  const of = nf * clear - hf * lead;
  let ql;
  let qd;
  let bl;
  let bd;
  if (beside) {
    ql = T.ql;
    qd = T.qd + (los - state.qbStart.y - 5) + jit(S.depth);
    bl = ql + ol;
    bd = qd - of;
    // Set tight to the quarterback (a pass killed to a run), he takes it
    // further on, so that he still has a run at it.
    const short = Math.abs(l0) < 2 ? 1.75 - hypot(bl - l0, bd - d0) : 0;
    if (short > 0) {
      ql += hl * short;
      qd -= hf * short;
      bl += hl * short;
      bd -= hf * short;
    }
  } else {
    bl = T.lat + l0 * 0.5 + jit(S.lat);
    // Set shallower than usual, he still gets a run at it.
    bd = Math.min(T.depth + jit(S.depth), d0 - 1.9);
    bd = Math.max(bd, los - state.qbStart.y + 1.2);
    ql = bl - ol;
    qd = bd + of;
  }
  const M = W(bl, bd);
  const Q = W(ql, qd);
  const hx = hl * side;
  const hy = hf;

  // The back's path in.
  const from = { x: rb.x, y: rb.y };
  let t0 = MESH.start + (beside ? 0.05 : 0);
  let jab = null;
  if (runType === "counter") {
    jab = { t0: 0.08, t1: 0.08 + MESH.jabFor, dx: -side * MESH.jab, dy: beside ? 0.05 : 0.12 };
    t0 = jab.t1;
  }
  if (runType === "draw") t0 = 0.5;
  const chord = [M.x - from.x, M.y - from.y];
  const cl = hypot(chord[0], chord[1]) || 1;
  // He leaves a little flatter than the straight line and bends onto his heading.
  let sx = (chord[0] / cl) * 2 - hx;
  let sy = (chord[1] / cl) * 2 - hy;
  const sl = hypot(sx, sy) || 1;
  sx /= sl;
  sy /= sl;
  const P = curve([from, M], [sx, sy], [hx, hy], 32);

  // Fit the build-up to the ground he has.
  const room = Math.max(0.3, t - t0);
  let span = clamp(P.len / (v * 0.5), Math.min(room, 0.55), room);
  if (t - span > Math.max(t0, MESH.latest) && runType !== "draw") span = t - Math.max(t0, MESH.latest);
  let c = 6 * (P.len / (v * span) - 0.5);
  if (c > 0.9) {
    c = 0.9;
    v = P.len / (span * 0.65);
  } else if (c < -0.9) {
    c = -0.9;
    v = P.len / (span * (0.5 - 0.9 / 6));
  }
  const go = t - span;

  const ride = MESH.ride[shape];
  const aim = W(T.aim, 2);
  const cross = W(T.cross, 0);
  const m = {
    kind, rb: rb.id, t0: t - ride * 0.5, t, t1: t + ride * 0.5, x: M.x, y: M.y, given: null,
    side, runType, track: table, cross: table === "cross",
    pivot: beside ? "open" : T.rev ? "reverse" : "open",
    hands: beside ? 2 : 1,
    near: hx * (Q.y - M.y) - hy * (Q.x - M.x) > 0 ? 1 : -1, // the quarterback is on his left (+1)
    head: atan2(hy, hx), v, qx: Q.x, qy: Q.y,
    go, reach: t - ride * 0.5 - 0.25,
    path: P, c, span, jab, at: t,
    aim: { x: aim.x, y: aim.y }, hole: { x: cross.x, y: cross.y }, line: T.line + (t - d.mesh - T.t),
  };
  state.mesh = m;

  // The quarterback's way there.
  const q0 = state.qbStart;
  const start = k === "center" ? 0.1 : 0.42;
  const dist = hypot(Q.x - q0.x, Q.y - q0.y);
  const e = beside ? 0.3 : 1;
  const r = beside ? 0.4 : 0.2;
  // Under center he opens out toward his spot before he runs back.
  const ox = (Q.x - q0.x) / (dist || 1);
  const oy = (Q.y - q0.y) / (dist || 1);
  const ol2 = hypot(ox * 1.8, oy) || 1;
  const il = hypot(ox * 0.5, oy) || 1;
  const QP = dist > 0.05 ? curve([{ x: q0.x, y: q0.y }, Q], beside ? null : [(ox * 1.8) / ol2, oy / ol2], beside ? null : [(ox * 0.5) / il, oy / il], 32) : null;
  m.qbPath = QP ? { ...QP, t0: start, r, e } : null;
  state.drop = { ...d, mesh: t, setTime: t + 0.5, setDepth: los - Q.y };
  state.dropTarget = { x: Q.x, y: Q.y };
  state.beats = [state.drop.setTime];
  state.lastBeat = state.drop.setTime;
  state.dropPlan = { legs: [{ t0: start, t1: t, x0: q0.x, y0: q0.y, x1: Q.x, y1: Q.y, hold: e }], x: q0.x, y: q0.y };
  state.clock.dropStart = start;
  state.clock.dropEnd = state.drop.setTime;
  const path = [];
  for (let i = 0; i * 0.1 < t - 1e-6; i++) {
    const p = qbAt(m, state, i * 0.1);
    path.push({ t: i * 0.1, x: p.x, y: p.y });
  }
  path.push({ t, x: Q.x, y: Q.y });
  path.push({ t: state.drop.setTime, x: Q.x, y: Q.y });
  state.dropPath = path;

  state.carryOut = planOut(state, shape, runType, side, Q, T, W);
}

// Where the quarterback carries out to and how hard.
function planOut(state, shape, runType, side, Q, T, W) {
  const B = MESH.out;
  const g = dice(state, "carryout");
  const span = (r) => g.range(r[0], r[1]);
  const ql = (Q.x - state.ballX) * side;
  const qd = state.los - Q.y;
  // One draw for how much he sells it, so a long one is a quick one.
  const sell = g.next();
  const pick = (r) => lerp(r[0], r[1], clamp(sell * 0.75 + g.next() * 0.25, 0, 1));
  let peak = pick(B.peak[shape]);
  let fall = pick(B.fall[shape]);
  let O;
  if (shape === "center") {
    const A = B.away[runType] || B.away.insideZone;
    const away = Math.max(-0.6, A[0] + g.range(-B.vary, B.vary) * (A[0] < 1 ? 0.7 : 1));
    const back = A[1] + g.range(-B.deep, B.deep);
    O = W(ql - away, qd + back);
    fall *= A[2];
    if (runType === "draw" || runType === "duo") peak -= runType === "draw" ? 0.6 : 0.2;
  } else {
    const far = lerp(B.far[0], B.far[1], sell);
    let dl = (T.out[0] - ql) * far;
    let dd = (T.out[1] - qd) * far - 0.4 + g.range(-B.deep, B.deep);
    const len = hypot(dl, dd);
    if (len < 2.2) {
      const k = 2.2 / Math.max(len, 0.3);
      dl *= k;
      dd = (dd + (len < 0.3 ? 0.3 : 0)) * k;
    }
    O = W(ql + dl, Math.max(3, qd + dd));
    if (runType === "draw") peak *= 0.85;
  }
  O.x = clamp(O.x, 1.5, FIELD_WIDTH - 1.5);
  O.y = Math.max(END_LINE_OWN + 1, O.y);
  const rise = span(B.rise[shape]);
  const t = state.mesh.t;
  return { t0: t, t1: t + rise + fall, x: O.x, y: O.y, peak, shape, rise, fall, bend: B.bend * g.range(0.6, 1.4), arc: null };
}

const AT = { x: 0, y: 0, hx: 0, hy: 1 };
function qbAt(m, state, t) {
  const Q = m.qbPath;
  if (!Q) {
    AT.x = state.qbStart.x;
    AT.y = state.qbStart.y;
    return AT;
  }
  const u = Math.max(0, (t - Q.t0) / (m.at - Q.t0));
  return along(Q, Q.len * (u <= 1 ? qbShare(u, Q.r, Q.e) : 1 + (u - 1) * Q.e), AT);
}

const qbWas = (state, t, out) => Object.assign(out, qbAt(state.mesh, state, t));

function follow(p, x, y, dt, most = 11) {
  let vx = (x - p.x) / dt;
  let vy = (y - p.y) / dt;
  const sp = hypot(vx, vy);
  if (sp > most) {
    vx *= most / sp;
    vy *= most / sp;
  }
  p.vx = vx;
  p.vy = vy;
  if (p.kin) {
    p.kin.want = Math.min(sp, most);
    p.kin.asked = true;
  }
}

// Where the planned path has the back at time t.
export function backAt(m, t, out = AT) {
  if (t <= m.go) {
    along(m.path, 0, out);
    const j = m.jab;
    if (j && t > j.t0 && t < j.t1) {
      const u = (t - j.t0) / (j.t1 - j.t0);
      const w = 16 * u * u * (1 - u) * (1 - u);
      out.x += j.dx * w;
      out.y += j.dy * w;
    }
    return out;
  }
  if (t >= m.at) return along(m.path, m.path.len + (t - m.at) * m.v, out);
  const u = (t - m.go) / m.span;
  return along(m.path, (m.path.len * built(u, m.c)) / built(1, m.c), out);
}

const OPTS = { speed: 0, cruise: 7, drive: 1, brake: 1, turn: 1, free: true, planned: false };
// The back comes to the exchange so as to arrive on time and moving.
export function meshStep(state, rb, dt) {
  const m = state.mesh;
  rb.faceTarget = null;
  if (m.path) {
    const t = state.t;
    if (m.kind === "handoff") {
      const qb = state.qb;
      const q = qbAt(m, state, t);
      if (!(state.backfield && carried(state, qb, q.x, q.y, dt, qbWas, state, t, m.at))) follow(qb, q.x, q.y, dt);
      qb.faceTarget = qbLook(state, m, rb, t);
    }
    const b = backAt(m, t);
    if (!(state.backfield && carried(state, rb, b.x, b.y, dt, backAt, m, t, m.at))) follow(rb, b.x, b.y, dt);
    // In the jab and before he leaves he keeps his eyes on the front.
    if (t <= m.go) rb.faceTarget = { x: rb.x + m.side * 0.6, y: rb.y + 3 };
    return;
  }
  const v = MESH.speed[state.clock.kind];
  const d = hypot(m.x - rb.x, m.y - rb.y);
  const left = m.t - state.t;
  // He builds up to his exchange speed over the whole way.
  const need = (2 * d) / v;
  if (state.t < MESH.start || (left > need && hypot(rb.vx, rb.vy) < 0.1)) return brake(rb, dt);
  if (left <= 0.03 || d < 0.25) {
    OPTS.speed = v;
    return moveDir(rb, rb.vx, rb.vy + 0.5, 1, dt, OPTS);
  }
  const now = hypot(rb.vx, rb.vy);
  // The pace that, built up evenly from here, brings him there on time.
  const a = (2 * (d - now * left)) / (left * left);
  OPTS.speed = clamp(now + a * dt, 0.8, Math.max(v * 1.3, 6));
  moveDir(rb, m.x - rb.x, m.y - rb.y, 1, dt, OPTS);
}

// Which way the quarterback's chest turns on his way to the mesh.
function qbLook(state, m, rb, t) {
  const qb = state.qb;
  if (m.track === "cross" || m.track === "same") return t < 0.3 ? { x: qb.x, y: qb.y + 5 } : { x: rb.x, y: rb.y };
  // Under center he turns about 165 degrees in 0.7 s, opening to the run
  // or reversing away from it, then finds the back.
  const turn = (m.pivot === "reverse" ? -1 : 1) * m.side;
  const u = clamp((t - 0.1) / 0.7, 0, 1);
  if (u >= 1) return { x: rb.x, y: rb.y };
  const a = Math.PI / 2 - turn * (u * u * (3 - 2 * u)) * (m.pivot === "reverse" ? 3.4 : 2.8);
  return { x: qb.x + cos(a) * 3, y: qb.y + sin(a) * 3 };
}

export function meshDone(state, given) {
  const m = state.mesh;
  if (!m || m.given !== null) return;
  m.given = given;
  m.t = state.t;
  if (m.path) {
    const ride = MESH.ride[state.carryOut ? state.carryOut.shape : "gun"] || 0.2;
    m.t0 = m.t - ride * 0.5;
    m.t1 = m.t + ride * 0.5;
  } else {
    m.t0 = Math.min(m.t0, m.t - MESH.window);
    m.t1 = m.t + MESH.window;
  }
  if (!given) state.carryOut = null;
  else if (state.carryOut) {
    const C = state.carryOut;
    const span = C.shape ? C.t1 - C.t0 : MESH.carryFor;
    C.t0 = m.t;
    C.t1 = m.t + span;
  }
}

const OUT_STEP = 1 / 30;
// His pace `t` into the carry-out: up from `v0` to `peak` over `rise`, then
// easing away over `fall`, with no stretch held level.
function outPace(t, v0, peak, rise, fall, hold) {
  if (t < rise) return v0 + (peak - v0) * sin((Math.PI / 2) * (t / rise));
  const w = Math.min(1, (t - rise) / fall);
  // `hold` keeps more of the pace early in the fall.
  return peak * cos((Math.PI / 2) * lerp(w, w * w, hold));
}

// The arc and the timetable of a carry-out, from where he is and how he is
// moving as the ball leaves him.
function outArc(state, C) {
  const qb = state.qb;
  const v0 = hypot(qb.vx, qb.vy);
  let dx = C.x - qb.x;
  let dy = C.y - qb.y;
  const d = hypot(dx, dy) || 1e-3;
  dx /= d;
  dy /= d;
  let h0x = dx;
  let h0y = dy;
  let h1x = dx;
  let h1y = dy;
  if (C.shape !== "gun" && v0 > 1) {
    // On along the line he came in on, bending away from the run.
    h0x = qb.vx / v0;
    h0y = qb.vy / v0;
    const dot = h0x * dx + h0y * dy;
    if (dot < 0.3) {
      h0x = lerp(dx, h0x, 0.5);
      h0y = lerp(dy, h0y, 0.5);
    }
    h1x = dx + (dx - h0x) * C.bend * 2;
    h1y = dy + (dy - h0y) * C.bend * 2;
  } else {
    // Out of the gun he drops a step as he goes and comes back up at the end.
    const px = -dy;
    const py = dx;
    const s = py < 0 ? 1 : -1;
    const b = C.bend * 0.6 * Math.abs(dx);
    h0x = dx + px * s * b;
    h0y = dy + py * s * b;
    h1x = dx - px * s * b;
    h1y = dy - py * s * b;
  }
  const l0 = hypot(h0x, h0y) || 1;
  const l1 = hypot(h1x, h1y) || 1;
  const P = curve([{ x: qb.x, y: qb.y }, { x: C.x, y: C.y }], [h0x / l0, h0y / l0], [h1x / l1, h1y / l1], 32);
  const hold = C.shape === "gun" ? 0 : 0.15;
  let peak = Math.max(C.peak, v0 + 0.3);
  let rise = C.rise;
  let fall = C.fall;
  if (peak - v0 > 7 * rise) rise = (peak - v0) / 7;
  const area = (r, f) => {
    let a = 0;
    for (let t = OUT_STEP / 2; t < r + f; t += OUT_STEP) a += outPace(t, v0, peak, r, f, hold) * OUT_STEP;
    return a;
  };
  // Fit the swell to the ground: mostly by how long he takes to settle,
  // partly by his top pace.
  for (let i = 0; i < 4; i++) {
    const k = P.len / Math.max(0.1, area(rise, fall));
    const kp = clamp(1 + (k - 1) * 0.4, 0.92, 1.08);
    peak = clamp(peak * kp, Math.max(v0 + 0.25, 1.8), Math.max(v0 + 0.3, C.peak * 1.1));
    fall = clamp(fall * (1 + (k - 1) * 0.9), Math.max(0.7, peak / 5), 2.8);
  }
  // What is left over stretches the swell a little, after its start.
  const k = clamp(P.len / Math.max(0.1, area(rise, fall)), 0.92, 1.08);
  const vs = [];
  for (let t = 0; t < rise + fall; t += OUT_STEP) vs.push(outPace(t, v0, peak, rise, fall, hold) * lerp(1, k, Math.min(1, t / 0.4)));
  vs.push(0);
  return { P, vs, t0: state.t - 1 / 60, s: 0 };
}

function arcStep(state, C, dt) {
  const qb = state.qb;
  if (C.done) return false;
  if (!C.arc) {
    C.arc = outArc(state, C);
    C.t1 = C.arc.t0 + (C.arc.vs.length - 1) * OUT_STEP;
  }
  const A = C.arc;
  const n = A.vs.length - 1;
  const since = state.t - A.t0;
  const f = since / OUT_STEP;
  if (f >= n) {
    C.done = true;
    C.t1 = state.t;
    return false;
  }
  const i = Math.floor(f);
  const v = lerp(A.vs[i], A.vs[i + 1], f - i);
  // Along the arc, steering for a point just ahead on it.
  A.s += v * dt;
  const p = along(A.P, A.s + 0.6, AT);
  let hx = p.x - qb.x;
  let hy = p.y - qb.y;
  const l = hypot(hx, hy);
  if (l < 0.2) {
    hx = p.hx;
    hy = p.hy;
  } else {
    hx /= l;
    hy /= l;
  }
  let ex = hx * v - qb.vx;
  let ey = hy * v - qb.vy;
  const e = hypot(ex, ey);
  const lim = 10 * dt;
  if (e > lim) {
    ex *= lim / e;
    ey *= lim / e;
  }
  qb.vx += ex;
  qb.vy += ey;
  qb.faceTarget = null;
  if (qb.kin) {
    qb.kin.want = v;
    qb.kin.asked = true;
  }
  return true;
}

// One step of the quarterback carrying out his fake. False once it is over.
export function carryOutStep(state, dt) {
  const C = state.carryOut;
  const qb = state.qb;
  if (!C) return false;
  if (!C.shape) return false;
  if (C.rise !== undefined) return arcStep(state, C, dt);
  const since = state.t - C.t0;
  const dx = C.x - qb.x;
  const dy = C.y - qb.y;
  const d = hypot(dx, dy);
  const sp = hypot(qb.vx, qb.vy);
  if (since > C.t1 - C.t0 + 0.6 || (d < 0.35 && sp < 1.2) || C.done) {
    if (!C.done) {
      C.done = true;
      C.t1 = state.t;
    }
    return false;
  }
  qb.faceTarget = null;
  // Out of the mesh he keeps the line he was on for a moment, then bends away.
  let ux = dx / (d || 1);
  let uy = dy / (d || 1);
  if (C.shape === "center" && since < 0.7) {
    const w = clamp(since / 0.7, 0, 1);
    ux = lerp(ux * 0.15, ux, w);
    uy = lerp(-1, uy, w);
    const l = hypot(ux, uy) || 1;
    ux /= l;
    uy /= l;
  }
  const wait = C.shape === "gun" ? clamp((since - 0.05) / 0.3, 0.25, 1) : 1;
  const want = Math.min(C.peak * wait, Math.sqrt(2 * 4.2 * Math.max(0, d - 0.1)));
  let ex = ux * want - qb.vx;
  let ey = uy * want - qb.vy;
  const e = hypot(ex, ey);
  const lim = MESH.outEase * dt;
  if (e > lim) {
    ex *= lim / e;
    ey *= lim / e;
  }
  qb.vx += ex;
  qb.vy += ey;
  if (qb.kin) {
    qb.kin.want = want;
    qb.kin.asked = true;
  }
  return true;
}
