// Where the two are drawn through the exchange. The simulation's paths may
// run the back behind the quarterback or leave him standing; these offsets
// bring the two into reach of each other and let them go again after.
import { clamp, lerp, smooth } from "../../locomotion/math.js";
import { dropAt } from "./plan.js";

export const createSpace = () => ({ qx: 0, qy: 0, bx: 0, by: 0, qvx: 0, qvy: 0, bvx: 0, bvy: 0 });

// Where the back is wanted from the quarterback at the exchange, in body yards.
export function meetOf(X, o) {
  if (X.style === "open") {
    if (X.reverse) { o.x = X.side * 0.72; o.y = -0.62; }
    else { o.x = X.side * 0.86; o.y = -0.32; }
  } else if (X.style === "cross") { o.x = X.side * 0.28; o.y = 0.74; }
  else { o.x = X.from * 0.8; o.y = 0.22; }
  return o;
}
const W = { x: 0, y: 0 };

// Offsets that depend on the clock alone.
function fixed(X, K, s, t, k, o) {
  o.qx = o.qy = o.bx = o.by = 0;
  if (X.kind === "fake") return o;
  meetOf(X, W);
  const T = X.T, D = K.known ? K.D : T;
  const leave = K.known ? 1 - smooth(D + 0.05, D + (X.style === "cross" ? 0.9 : 0.7), t) : 1;
  if (X.timed || X.kind === "run") {
    const come = smooth(Math.max(0.1, T - (X.style === "cross" ? 0.95 : 0.7)), T - (X.style === "cross" ? 0.3 : 0.12), t);
    // Where the simulation has the back at the exchange, a touch short of its mark.
    const sx = X.mx * (X.style === "open" ? 0.8 : X.style === "cross" ? 0.95 : 1.3), sy = X.my - (X.style === "open" ? 0.3 : X.style === "cross" ? 0 : 0.15);
    let dx = W.x * k - sx, dy = W.y * k - sy;
    const n = Math.hypot(dx, dy), most = 1.3 * Math.max(1, k);
    if (n > most) { dx *= most / n; dy *= most / n; }
    const share = X.style === "cross" ? 0.6 : X.style === "open" ? 0.5 : 0.45;
    const w = come * leave;
    o.qx = -dx * share * w; o.qy = -dy * share * w;
    o.bx = dx * (1 - share) * w; o.by = dy * (1 - share) * w;
    if (X.style === "open") {
      // He keeps drifting through the exchange where the path stops dead.
      const a = dropAt(s, X, Math.max(0, X.top - 0.4)), ax = a.x, ay = a.y, b = dropAt(s, X, X.top);
      let ux = b.x - ax, uy = b.y - ay; const l = Math.hypot(ux, uy);
      if (l > 0.3) {
        ux /= l; uy /= l;
        const lag = 0.32 * k * smooth(X.top - 0.6, X.top, t) * (1 - smooth(X.top - 0.05, Math.max(T, X.top) + 0.35, t));
        o.qx -= ux * lag; o.qy -= uy * lag;
      }
    }
  }
  if (K.known === "give" && t > D) {
    const u = (t - D) / X.carryFor;
    if (X.carried) {
      // Gets going sooner than the path does.
      const l = Math.hypot(X.cx, X.cy) || 1, lead = (X.style === "open" ? 0.45 : 0.3) * Math.min(1, l / 2) * smooth(0, 0.55, u) * (1 - smooth(0.8, 1.5, u));
      o.qx += (X.cx / l) * lead; o.qy += (X.cy / l) * lead;
    } else {
      // No path of his own: a few steps away, kept until the whistle.
      const g = smooth(0.05, 1.1, u);
      o.qx += X.cx * g; o.qy += X.cy * g;
    }
  }
  return o;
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
  if (X.kind === "fake") {
    const w = smooth(X.T - 0.75, X.T - 0.3, t) * (1 - smooth(X.T + 0.25, X.T + 0.8, t));
    if (w <= 0) return o;
    const gap = Math.abs(W.x) * k;
    if (X.style === "open") {
      // Beside him at arm's length, and a moment longer in reach.
      const close = 1 - smooth(1.2 * k, 3.2 * k, Math.abs(ry - W.y * k));
      const want = X.side * gap, dx = clamp(want - rx, -0.7 * k, 0.7 * k);
      const a = (ry - W.y * k) / k, slow = -0.42 * Math.tanh(a / 0.75) * (1 - smooth(1.5, 3.5, Math.abs(a)));
      o.bx = dx * close * w; o.by = slow * k * w;
      const slope = (0.42 / 0.75) * (1 - Math.tanh(a / 0.75) ** 2) * (1 - smooth(1.5, 3.5, Math.abs(a)));
      o.bvy = -slope * w * ((b.p.vy || 0) - (q.p.vy || 0));
    } else {
      const dx = clamp(W.x * k - rx, -0.5 * k, 0.5 * k), dy = clamp(W.y * k - ry, -0.4 * k, 0.4 * k);
      o.bx = dx * w; o.by = dy * w;
    }
    return o;
  }
  if (!X.timed && X.kind !== "run") {
    // The back stands beside him until the mesh is over: walk him in and
    // through it.
    const D = K.known ? K.D : X.T;
    const come = smooth(0.02, Math.max(0.25, Math.min(K.c0, X.T) ), t);
    const leave = K.known ? 1 - smooth(D + (K.known === "give" ? 0.12 : 0.02), D + (K.known === "give" ? 0.75 : 0.6), t) : 1;
    const w = come * leave;
    if (w <= 0) return o;
    // Through the ride he drives on and in across the quarterback's face.
    const u = smooth(K.r0 - 0.15, X.T + 0.15, t);
    const tx = (W.x - X.from * lerp(-0.08, 0.1, u)) * k, ty = (W.y + lerp(-0.22, 0.22, u)) * k;
    let dx = tx - rx, dy = ty - ry;
    const n = Math.hypot(dx, dy), most = 1.1 * Math.max(1, k);
    if (n > most) { dx *= most / n; dy *= most / n; }
    // The quarterback steps in a little too.
    const qs = 0.25;
    o.bx = dx * (1 - qs) * w; o.by = dy * (1 - qs) * w;
    o.qx += -dx * qs * w; o.qy += -dy * qs * w;
    const span = Math.max(0.2, X.T + 0.3 - K.r0), v = u > 0 && u < 1 ? 1.2 / span : 0;
    o.bvx = -X.from * 0.18 * k * v * w; o.bvy = 0.44 * k * v * w;
    if (come < 1) { const r = 1.3 / Math.max(0.25, Math.min(K.c0, X.T)); o.bvx += dx * 0.75 * r; o.bvy += dy * 0.75 * r; }
  }
  return o;
}
