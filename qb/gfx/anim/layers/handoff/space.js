// Where the two are drawn through the exchange. The simulation's paths may
// run the back behind the quarterback or leave him standing; these offsets
// bring the two into reach of each other and let them go again after.
import { clamp, lerp, smooth } from "../../locomotion/math.js";
import { dropAt } from "./plan.js";
import { layApproach, approachAt } from "./approach.js";

export const createSpace = () => ({ qx: 0, qy: 0, bx: 0, by: 0, qvx: 0, qvy: 0, bvx: 0, bvy: 0 });

// How far apart a laid path passes the quarterback, across their relative way.
export function gapOf(X) {
  let rx = X.dx * X.v - X.qvx, ry = X.dy * X.v - X.qvy;
  const r = Math.hypot(rx, ry);
  if (r < 1.5) return Math.hypot(X.mx, X.my);
  rx /= r; ry /= r;
  return Math.abs(X.mx * -ry + X.my * rx);
}
// How far apart the two are wanted on a laid path, in body yards.
const wantGap = (X) => (X.style === "open" ? (X.kind === "fake" ? (X.boot ? 1.2 : 1.16) : X.one ? 1.08 : 0.98) : X.kind === "fake" ? 0.88 : 0.96);

// Where the back is wanted from the quarterback at the exchange, in body yards.
export function meetOf(X, o) {
  if (X.laid) {
    const g = gapOf(X) || 1, f = clamp(wantGap(X), g * 0.75, g * 1.4) / g;
    o.x = X.mx * f + X.dx * X.v * X.mid - X.qvx * X.mid; o.y = X.my * f + X.dy * X.v * X.mid - X.qvy * X.mid;
    return o;
  }
  if (X.style === "open") {
    if (X.kind === "fake") { o.x = X.side * 0.9; o.y = -0.45; }
    else if (X.reverse) { o.x = X.side * 0.84; o.y = -0.45; }
    else { o.x = X.side * 0.9; o.y = -0.3; }
  } else if (X.style === "cross") {
    // Just short of his middle and in front of him.
    if (X.fore) { o.x = -X.side * 0.25; o.y = 0.8; } else { o.x = X.side * 0.3; o.y = 0.88; }
  } else if (X.fore) { o.x = X.from * 0.82; o.y = 0.3; }
  else { o.x = X.from * (X.timed ? 0.82 : 0.9); o.y = 0.25; }
  return o;
}
const W = { x: 0, y: 0 };
const behind = (X, K) => X.reads && X.kind === "read" && K.known === "keep" && K.D < X.T;

// Offsets that depend on the clock alone.
function fixed(X, K, s, t, k, o) {
  o.qx = o.qy = o.bx = o.by = 0;
  const T = X.T, D = K.known ? K.D : T;
  if (X.laid) {
    // Kept early on a zone read, the back goes by behind him.
    if (behind(X, K)) return o;
    // The path is right; only fit its gap to the size the men are drawn.
    const g = gapOf(X);
    if (g < 0.2) return o;
    let rx = X.dx * X.v - X.qvx, ry = X.dy * X.v - X.qvy, nx = X.mx, ny = X.my;
    const r = Math.hypot(rx, ry);
    if (r >= 1.5) { rx /= r; ry /= r; const c = X.mx * -ry + X.my * rx; nx = -ry * c; ny = rx * c; }
    const move = clamp(wantGap(X) * k - g, -0.3, 0.75 * k) / g;
    const read = X.kind !== "run" && X.kind !== "fake";
    const w = (!read ? smooth(Math.max(0.05, T - 0.9), T - 0.3, t) : smooth(0.05, Math.max(0.4, T - 0.4), t)) * (K.known ? 1 - smooth(D + 0.1, D + 0.8, t) : 1);
    // On a fake the quarterback keeps to his drop.
    const share = X.kind === "fake" ? 0 : X.style === "open" ? 0.4 : 0.7;
    o.qx = -nx * move * share * w; o.qy = -ny * move * share * w;
    o.bx = nx * move * (1 - share) * w; o.by = ny * move * (1 - share) * w;
    if (read && X.style === "cross") {
      // Holds a beat, so that the ball is shown before he runs onto it.
      const lag = 0.35 * k * smooth(0.1, Math.max(0.35, T - 0.35), t) * (1 - smooth(T - 0.35, T + 0.05, t)) * (K.known ? 1 - smooth(D, D + 0.3, t) : 1);
      o.bx -= X.dx * lag; o.by -= X.dy * lag;
    }
    return o;
  }
  meetOf(X, W);
  // On a fake the quarterback keeps to his drop.
  if (X.kind === "fake") return o;
  const leave = K.known ? 1 - smooth(D + 0.05, D + (X.style === "cross" ? 0.9 : 0.7), t) : 1;
  if (X.fore) {
    if (!X.way2 || X.way2.k !== k) X.way2 = layApproach(X, W, k);
    approachAt(X, X.way2, t, K.known ? D : Infinity, o);
    if (X.style === "open") drift(X, s, t, k, o);
  } else if (X.timed || X.kind === "run") {
    const cross = X.style === "cross";
    const come = smooth(Math.max(0.1, T - (cross ? 1.0 : 0.7)), T - (cross ? 0.4 : 0.12), t);
    // Where the simulation has the back at the exchange, a touch short of its mark.
    const sx = X.mx * (X.style === "open" ? 0.8 : cross ? 1.1 : 1.3), sy = X.my - (X.style === "open" ? 0.32 : cross ? 0.12 : 0.12);
    let dx = W.x * k - sx, dy = W.y * k - sy;
    const n = Math.hypot(dx, dy), most = 1.5 * Math.max(1, k);
    if (n > most) { dx *= most / n; dy *= most / n; }
    const share = cross ? 0.5 : X.style === "open" ? 0.5 : 0.45;
    const w = come * leave;
    o.qx = -dx * share * w; o.qy = -dy * share * w;
    o.bx = dx * (1 - share) * w; o.by = dy * (1 - share) * w;
    if (cross) {
      // The path runs flat across behind him: send the back upfield
      // through the mesh, so that he comes at the line.
      const u = clamp((t - (T - 0.35)) / 0.5, -1, 1), rise = 0.15 * k * u * (1 - smooth(T + 0.2, T + 1.0, t)) * come;
      o.by += rise;
    }
    if (X.style === "open") drift(X, s, t, k, o);
  }
  if (K.known === "give" && t > D) {
    const u = (t - D) / X.carryFor;
    if (X.carried) {
      // Gets going sooner than the path does.
      const l = Math.hypot(X.cx, X.cy) || 1, lead = (X.style === "open" ? 1.0 : 0) * Math.min(1, l / 2) * smooth(-0.1, 0.8, u) * (1 - smooth(1.0, 2.2, u));
      o.qx += (X.cx / l) * lead; o.qy += (X.cy / l) * lead;
    } else {
      // No path of his own: a few steps away, kept until the whistle.
      const g = smooth(0.05, 1.1, u);
      o.qx += X.cx * g; o.qy += X.cy * g;
    }
  }
  return o;
}

// He keeps drifting through the exchange where the path stops dead.
function drift(X, s, t, k, o) {
  const a = dropAt(s, X, Math.max(0, X.top - 0.4)), ax = a.x, ay = a.y, b = dropAt(s, X, X.top);
  let ux = b.x - ax, uy = b.y - ay; const l = Math.hypot(ux, uy);
  if (l <= 0.3) return;
  ux /= l; uy /= l;
  const end = Math.max(X.T, X.top) + 0.3, from = X.top - 0.2;
  const u = clamp((t - from) / (end - from), 0, 1), lag = 0.85 * k * smooth(X.top - 0.85, from, t) * (1 - u * u * (3 - 2 * u) * 0.5 - u * 0.5);
  o.qx -= ux * lag; o.qy -= uy * lag;
}

const O1 = createSpace();
// q, b: where the game draws them. Fills `o` with offsets and their speeds.
export function spaceAt(X, K, s, t, k, q, b, o) {
  fixed(X, K, s, t, k, o);
  const h = 1 / 60;
  fixed(X, K, s, t + h, k, O1);
  o.qvx = (O1.qx - o.qx) / h; o.qvy = (O1.qy - o.qy) / h; o.bvx = (O1.bx - o.bx) / h; o.bvy = (O1.by - o.by) / h;
  meetOf(X, W);
  const rx = b.x - q.x, ry = b.y - q.y;
  if (X.laid) { keepClear(X, K, t, k, rx, ry, o); return o; }
  if (X.kind === "fake") {
    // Going by under center, avoid.js already keeps him at arm's length.
    if (X.style === "open") { keepClear(X, K, t, k, rx, ry, o); return o; }
    const w = smooth(X.T - 0.75, X.T - 0.3, t) * (1 - smooth(X.T + 0.1, X.T + 0.7, t));
    if (w <= 0) return o;
    o.bx = clamp(W.x * k - rx, -0.5 * k, 0.5 * k) * w; o.by = clamp(W.y * k - ry, -0.4 * k, 0.4 * k) * w;
    keepClear(X, K, t, k, rx, ry, o);
    return o;
  }
  if (!X.timed && X.kind !== "run") {
    // The back stands beside him until the mesh is over: walk him in and
    // through it.
    const D = K.known ? K.D : X.T;
    const by = Math.max(0.25, Math.min(K.c0, X.T));
    const come = smooth(0.02, by, t);
    const leave = K.known ? 1 - smooth(D + (K.known === "give" ? 0.12 : 0.02), D + (K.known === "give" ? 0.75 : 0.6), t) : 1;
    const w = come * leave;
    if (w <= 0) return o;
    // Through the ride he drives on and in across the quarterback's face.
    const u = smooth(K.r0 - 0.15, X.T + 0.15, t);
    const tx = (W.x - X.from * lerp(-0.06, 0.08, u)) * k, ty = (W.y + lerp(-0.3, 0.25, u)) * k;
    let dx = tx - rx, dy = ty - ry;
    const n = Math.hypot(dx, dy), most = 1.1 * Math.max(1, k);
    if (n > most) { dx *= most / n; dy *= most / n; }
    // The quarterback steps in a little too.
    const qs = 0.5;
    o.bx = dx * (1 - qs) * w; o.by = dy * (1 - qs) * w;
    o.qx += -dx * qs * w; o.qy += -dy * qs * w;
    const span = Math.max(0.2, X.T + 0.3 - K.r0), v = u > 0 && u < 1 ? 1.2 / span : 0;
    o.bvx = -X.from * 0.14 * k * v * w; o.bvy = 0.55 * k * v * w;
    if (come < 1) { const r = 1.3 / by; o.bvx += dx * (1 - qs) * r; o.bvy += dy * (1 - qs) * r; }
  }
  keepClear(X, K, t, k, rx, ry, o);
  return o;
}

// A little daylight between the two wherever the paths would close it.
// The push leans to the side the back is meant to pass on, so that it
// never flips over as he goes by.
function keepClear(X, K, t, k, rx, ry, o) {
  const D = K.known ? K.D : X.T;
  const w = smooth(0.05, 0.3, t) * (1 - smooth(D + 0.5, D + 1.1, t));
  if (w <= 0) return;
  const dx = (rx + o.bx - o.qx) / k, dy = (ry + o.by - o.qy) / k, d = Math.hypot(dx, dy);
  const least = X.style === "open" ? 0.84 : X.kind === "run" || X.kind === "fake" ? 0.82 : 0.84, knee = 0.16;
  if (d >= least + knee) return;
  // Eased in, so that neither is jerked aside.
  const short = least + knee - d, lack = short < 2 * knee ? (short * short) / (4 * knee) : short - knee;
  const n = Math.hypot(W.x, W.y) || 1;
  let ux = dx + (W.x / n) * 0.25, uy = dy + (W.y / n) * 0.25;
  if (behind(X, K)) { ux = dx; uy = dy - 0.25; }
  const l = Math.hypot(ux, uy) || 1; ux /= l; uy /= l;
  const push = Math.min(0.5, lack) * w * k;
  // Mostly the quarterback gives way.
  const share = X.kind === "fake" ? 0.6 : 0.7;
  o.qx -= ux * push * share; o.qy -= uy * push * share;
  o.bx += ux * push * (1 - share); o.by += uy * push * (1 - share);
}
