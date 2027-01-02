// Where a handoff goes, seen from the quarterback's eyes. Before the
// exchange the hands carry the ball toward where the back will take it.
// After it the drawn ball (football/exchange.js) is steered across the
// picture into his belly while the hands go part of the way with it.
// A back often takes the ball beside or behind the eye. The ball is then
// pushed on out toward him and goes into him as he comes by.
import { clamp, lerp, smooth } from "../../locomotion/math.js";
import { B, P, toWorld } from "../../skeleton.js";
import { MEET, takes } from "../../mesh/meet.js";

const QUICK = 0.11, SLOW = 0.24; // seconds the ball takes to reach him
const LEAST = 0.1; // and the least when he goes by fast

export const createGive = () => ({
  w: 0, x: 0, y: 0, front: 0, // the aim before the exchange, in half picture heights
  id: null, going: false, shown: false, k: 1, t: 0, u: 0, over: 0.15, side: 0, beside: 0, on: 0.5, meet: 1, rush: 0, ball: false,
  from: [0, 0, 0], start: [0, 0, 0], aim: [0, 0, 0], at: [0, 0, 0],
  E: { at: [0, 0, 0], f: [0, 1, 0], r: [1, 0, 0], u: [0, 0, 1], half: 0.65, aspect: 16 / 9 },
});

// The camera as the drawn ball knows it.
function eyeOf(E, V) {
  const c = Math.cos(V.yaw), n = Math.sin(V.yaw), cp = Math.cos(V.pitch), sp = Math.sin(V.pitch);
  E.at[0] = V.at[0]; E.at[1] = V.at[1]; E.at[2] = V.at[2];
  E.f[0] = c * cp; E.f[1] = n * cp; E.f[2] = sp;
  E.r[0] = n; E.r[1] = -c; E.r[2] = 0;
  E.u[0] = -c * sp; E.u[1] = -n * sp; E.u[2] = cp;
  E.half = Math.tan((V.fov * Math.PI) / 360); E.aspect = V.aspect;
  return E;
}
const dot = (a, x, y, z) => a[0] * x + a[1] * y + a[2] * z;
// [right, up, ahead] from the eye, and back.
function cam(E, p, o = [0, 0, 0]) {
  const x = p[0] - E.at[0], y = p[1] - E.at[1], z = p[2] - E.at[2];
  o[0] = dot(E.r, x, y, z); o[1] = dot(E.u, x, y, z); o[2] = dot(E.f, x, y, z);
  return o;
}
function world(E, q, o = [0, 0, 0]) {
  for (let i = 0; i < 3; i++) o[i] = E.at[i] + E.r[i] * q[0] + E.u[i] * q[1] + E.f[i] * q[2];
  return o;
}
// [across, up] in half picture heights, and depth.
function screen(E, q, o = [0, 0, 0], least = 0.05) {
  const d = Math.max(q[2], least);
  o[0] = q[0] / d / E.half; o[1] = q[1] / d / E.half; o[2] = q[2];
  return o;
}
// How far outside the picture a point lies; under 1 it is inside.
const outside = (E, q) => (q[2] < 0.2 ? 9 : Math.max(Math.abs(q[0]) / E.aspect, Math.abs(q[1])) / q[2] / E.half);

const velOf = (it) => (it.v ? it.v : [it.p.vx || 0, it.p.vy || 0]);

// Where the back holds a ball, in the world, `ahead` seconds on.
function pocket(G, it, man, ahead, o) {
  const v = velOf(it);
  o[0] = it.x; o[1] = it.y; o[2] = 1.12 * G.k;
  if (man && man.fk && man.frame && man.grip && man.grip.on > 0.5) {
    const p = toWorld(man.frame, P(man.fk, B.socket_ball));
    if (Math.hypot(p[0] - it.x, p[1] - it.y) < 1.2 * G.k && p[2] > 0.3) { o[0] = p[0]; o[1] = p[1]; o[2] = p[2]; }
  }
  o[0] += v[0] * ahead; o[1] += v[1] * ahead;
  return o;
}

// The aim before the exchange. `left`: seconds to it. `side`: the side
// it is planned on. `cross`: 0..1 how much the back crosses in front.
// `plan`: where a planned mesh puts the exchange ({ x, y }), or null.
// `close`: an RPO's or option's back, met nearer to where he is.
export function aimGive(G, V, it, left, side, cross, k, reach, plan = null, close = false) {
  G.w = 0; G.front = 0;
  if (!it || !Number.isFinite(it.x + it.y)) return G;
  G.k = k;
  const E = eyeOf(G.E, V), wait = clamp(left, 0, 0.45);
  // Coming past, the ball goes out to where he will be. Crossing in
  // front, it meets him where he is and rides along with him.
  const p = pocket(G, it, null, wait, [0, 0, 0]);
  if (plan) {
    // The plan knows the bend in his path; near the exchange he does.
    const w = smooth(0.03, 0.2, left) * (1 - smooth(1.5, 3, Math.hypot(plan.x - p[0], plan.y - p[1]) / k));
    p[0] = lerp(p[0], plan.x, w); p[1] = lerp(p[1], plan.y, w);
  }
  const q = cam(E, p);
  const near = 1 - smooth(1.8, 2.8, Math.hypot(q[0], q[2]) / k);
  if (near <= 0) return G;
  // How far in front of the eye he takes it.
  const front = smooth(0.1, 0.45, q[2] / k);
  if (cross > 0) {
    const r = cam(E, pocket(G, it, null, lerp(0.05, close ? wait * 0.45 + 0.04 : wait * 0.6 + 0.1, front), [0, 0, 0]));
    for (let i = 0; i < 3; i++) q[i] = lerp(q[i], r[i], cross);
  }
  const s = screen(E, q, [0, 0, 0], 0.7 * k);
  // A plan on the other side of where he is keeps its own side.
  const sure = (1 - cross) * smooth(0.2, 0.5, Math.abs(side)), way = Math.sign(side) || 1;
  const agree = lerp(1, smooth(-0.15, 0.15, (q[0] / k) * way), sure);
  if (close) reach *= lerp(1, 0.85, cross);
  let x = clamp(s[0], -reach, reach);
  if (sure > 0) x = lerp(x, way * Math.max(x * way, reach * 0.85), sure);
  G.x = x; G.y = clamp(s[1], -0.76 + 0.06 * front * cross, -0.62); G.w = near * agree; G.front = front * cross * G.w;
  return G;
}

// Begins the way into his hands. `from`: where the ball was let go.
// `vx`, `vy`: how fast the quarterback himself is going.
export function startGive(G, V, it, man, from, k, vx = 0, vy = 0) {
  G.going = false; G.ball = false; G.met = false; G.u = 0; G.t = 0; G.rush = 0;
  if (!it) return G;
  G.k = k; G.id = it.p.id; G.let = from;
  const E = eyeOf(G.E, V), p = pocket(G, it, man, 0, G.aim);
  if (!(Math.hypot(p[0] - from[0], p[1] - from[1], p[2] - from[2]) < 2.5 * k)) return G;
  cam(E, from, G.from);
  screen(E, G.from, G.start);
  const q = cam(E, p), v = velOf(it), soon = cam(E, pocket(G, it, man, 0.12, [0, 0, 0]));
  G.shown = G.from[2] > 0.2;
  // In front of the eye, or about to be, it goes straight to him.
  G.beside = smooth(1, 2, outside(E, q)) * (1 - smooth(0.05, 0.35, q[2] / k) * (1 - smooth(1.1, 1.8, outside(E, soon))));
  G.over = lerp(QUICK, SLOW, G.beside);
  // A back coming by fast has it before he is past, or it would trail
  // behind him across his back.
  const by = dot(E.f, v[0] - vx, v[1] - vy, 0);
  if (G.beside > 0 && by > 1) {
    const pass = clamp((G.from[2] + 0.25 * k - q[2]) / by, LEAST, SLOW);
    if (pass < G.over) { G.rush = G.beside * smooth(SLOW, 0.13, pass); G.over = lerp(G.over, pass, G.beside); }
  }
  // Beside him, on the way it was already going.
  G.side = Math.abs(q[0]) > 0.15 * k ? Math.sign(q[0]) : Math.sign(G.start[0]) || 1;
  // Less far when he is cutting in across the eye.
  const out = dot(E.r, v[0], v[1], 0) * G.side;
  G.on = lerp(0.42, 0.6, smooth(-2.5, 1, out)) + 0.4 * smooth(1.8, 3.5, out);
  const m = pocket(G, it, man, G.over, [0, 0, 0]);
  m[0] -= vx * G.over * G.rush; m[1] -= vy * G.over * G.rush;
  G.meet = cam(E, m)[2];
  G.going = true;
  G.met = takes(man) ? man.meet : false;
  if (G.met) { G.over = MEET.carry; G.beside = G.rush = 0; }
  return G;
}

const Z = [0, 0, 0], M = [0, 0, 0], Q = [0, 0, 0], N = [0, 0, 0];
const ease = (u) => u * (1.2 - 0.2 * u);
// Where the ball is on its way to `to` (world) at G.u.
function along(G, to, o) {
  const E = G.E, k = G.k, u = G.u, e = ease(u), A = G.start;
  if (u >= 1) { o[0] = to[0]; o[1] = to[1]; o[2] = to[2]; return o; }
  cam(E, to, Q);
  if (!G.shown) {
    for (let i = 0; i < 3; i++) M[i] = lerp(G.from[i], Q[i], e);
    return world(E, M, o);
  }
  screen(E, Q, Z, 0.3 * k);
  const x = clamp(Z[0], -3, 3), y = clamp(Z[1], -3, 3), d = Math.max(Q[2], 0.3 * k);
  // Straight to him it keeps above the lower edge on the way.
  let px = lerp(A[0], x, e), py = lerp(A[1], lerp(Math.max(y, Math.min(A[1], -0.9)), y, smooth(0.5, 1, u)), e), z = lerp(A[2], d, e);
  M[0] = px * E.half * z; M[1] = py * E.half * z; M[2] = z;
  // The last of the way closes on his hands exactly.
  const end = smooth(0.6, 1, u);
  if (end > 0) for (let i = 0; i < 3; i++) M[i] = lerp(M[i], Q[i], end);
  if (G.beside > 0) {
    // Out toward him and on ahead, so he comes over it as he passes.
    const a = A[0] * G.side, ox = G.side * Math.max(a, Math.min(E.aspect * 1.02, a + G.on));
    const g = Math.min(1, u / 0.8), f = g * (1.3 - 0.3 * g);
    const w = smooth(0.4 - 0.2 * G.rush, 1, u), bx = lerp(A[0], ox, f), by = lerp(A[1], Math.min(A[1], -0.7) - 0.05, f * f), bz = lerp(A[2], Math.max(A[2] + 0.25 * k, Math.min(G.meet, 1.3 * k)), f);
    N[0] = bx * E.half * bz; N[1] = by * E.half * bz; N[2] = bz;
    // Down to his belly a little after it has gone across.
    const v = smooth(0.55 - 0.25 * G.rush, 1, u), dz = lerp(N[2], Q[2], w);
    N[0] = lerp(N[0], Q[0], w); N[1] = lerp((N[1] / N[2]) * dz, Q[1], v); N[2] = dz;
    for (let i = 0; i < 3; i++) M[i] = lerp(M[i], N[i], G.beside);
  }
  return world(E, M, o);
}

// One frame on. Returns G.at, where the ball is taken to be.
export function stepGive(G, V, it, man, dt) {
  eyeOf(G.E, V);
  if (it) pocket(G, it, man, 0, G.aim);
  if (G.met && !(man && man.meet && man.meet.held)) { G.at[0] = G.let[0]; G.at[1] = G.let[1]; G.at[2] = G.let[2]; G.u = Math.min(1, G.t / G.over); G.t += dt; return G.at; }
  G.u = Math.min(1, G.t / G.over);
  G.t += dt;
  return along(G, G.aim, G.at);
}

// The same way for the drawn ball, which knows just where he holds it.
// `c` and `h` as football/exchange.js has them.
export function passBall(G, c, h) {
  if (!G.going || c.who !== G.id || c.inEyes) { G.ball = false; return; }
  if (h.changed) {
    G.ball = !!c.last && !!c.last.inEyes && G.u < 1;
    if (!G.ball) return;
    h.entry = { over: Math.max(0.16, G.over), place: false, hv: h.hv };
  } else if (!G.ball || c.fresh) { G.ball = false; return; }
  if (G.u >= 1) { G.ball = false; return; }
  // Taken hand to hand, it is wherever the back has it.
  if (G.met) { c.o.eyes = 1 - smooth(0, 0.8, G.u); return; }
  // While the hands are still on it, it keeps to the way they follow.
  const to = h.out.at, w = smooth(0.4, 0.8, G.u);
  h.out = { ...h.out, at: along(G, [lerp(G.aim[0], to[0], w), lerp(G.aim[1], to[1], w), lerp(G.aim[2], to[2], w)], [0, 0, 0]) };
  c.o.eyes = 1 - smooth(0, 0.8, G.u);
}
