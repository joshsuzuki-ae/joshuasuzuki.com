// The arithmetic and the planned moves first person's cameras share.
export const DOWNFIELD = Math.PI / 2;
export const DEG = Math.PI / 180;
export const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a, b, k) => a + (b - a) * k;
export const smooth = (k) => {
  const c = clamp(k, 0, 1);
  return c * c * (3 - 2 * c);
};
export const ease = (dt, k) => 1 - Math.exp(-dt * k);
export function wrap(a) {
  let d = a % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}
export const tanOf = (fov) => Math.tan((fov * DEG) / 2);
export const fovOf = (t) => (2 * Math.atan(t)) / DEG;

export const smoother = (k) => {
  const c = clamp(k, 0, 1);
  return c * c * c * (c * (c * 6 - 15) + 10);
};

// The man with the ball, when it is not the quarterback.
export const who = (s) => (s.carrier && s.byId && s.byId[s.carrier] && s.carrier !== s.qb.id ? s.byId[s.carrier] : null);
// ------------------------------------------------------------ motion

// A minimum-jerk move of an offset back to nothing over T seconds, from
// offset e, speed v and acceleration a.
export function settleFrom(e, v, a, T) {
  const T2 = T * T;
  const T3 = T2 * T;
  const c3 = (-20 * e - 12 * v * T - 3 * a * T2) / (2 * T3);
  const c4 = (30 * e + 16 * v * T + 3 * a * T2) / (2 * T3 * T);
  const c5 = (-12 * e - 6 * v * T - a * T2) / (2 * T3 * T2);
  return { e, v, a, c3, c4, c5, T, t: 0 };
}
const S3 = { e: 0, v: 0, a: 0 };
function settleAt(m) {
  if (!m || m.t >= m.T) {
    S3.e = S3.v = S3.a = 0;
    return S3;
  }
  const t = m.t;
  S3.e = m.e + t * (m.v + t * (m.a / 2 + t * (m.c3 + t * (m.c4 + t * m.c5))));
  S3.v = m.v + t * (m.a + t * (3 * m.c3 + t * (4 * m.c4 + t * 5 * m.c5)));
  S3.a = m.a + t * (6 * m.c3 + t * (12 * m.c4 + t * 20 * m.c5));
  return S3;
}

// One channel of a free camera. `g` is the goal, filtered and carried on at
// the goal's own speed so a steady runner is not left behind; a planned
// move takes up whatever gap there was when the goal changed hands.
export function createTrack(x = 0) {
  return { x, v: 0, a: 0, g: x, gv: 0, raw: x, move: null, fresh: false };
}
export function trackSet(k, x, v = 0) {
  k.x = k.g = k.raw = x;
  k.v = v;
  k.a = k.gv = 0;
  k.move = null;
  k.fresh = false;
  return x;
}
// Start a planned move from where the channel is onto `goal`, which is
// where the goal will be at the end of the frame about to be advanced.
export function trackPlan(k, goal, gv, T, most = Infinity) {
  k.g = k.raw = goal;
  k.gv = gv;
  k.fresh = true;
  k.move = settleFrom(k.x - goal, clamp(k.v - gv, -most, most), clamp(k.a, -most * 8, most * 8), Math.max(0.05, T));
}
// Advance. `gv` is the goal's speed, `w` how quickly the filtered goal
// closes on it. `top` caps the filtered goal's speed.
export function trackTo(k, goal, gv, w, dt, top = Infinity) {
  if (!(dt > 0)) return k.x;
  const n = Math.max(1, Math.ceil(dt * 120 - 1e-6));
  const h = dt / n;
  if (k.fresh) {
    // Back up one frame along the goal's path.
    k.fresh = false;
    k.g = k.raw = goal - k.gv * dt;
    k.move = settleFrom(k.x - k.g, k.move.v, k.move.a, k.move.T);
  }
  const g0 = k.raw;
  for (let i = 1; i <= n; i++) {
    const to = g0 + ((goal - g0) * i) / n;
    // Critically damped about the moving goal.
    const d = k.g + gv * h - to;
    const c = k.gv - gv + w * d;
    const ex = Math.exp(-w * h);
    let ng = to + (d + c * h) * ex;
    k.gv = gv + (k.gv - gv - w * c * h) * ex;
    if (top < Infinity && Math.abs(k.gv) > top) {
      k.gv = clamp(k.gv, -top, top);
      ng = k.g + k.gv * h;
    }
    k.g = ng;
  }
  k.raw = goal;
  if (k.move) {
    k.move.t += dt;
    if (k.move.t >= k.move.T) k.move = null;
  }
  const m = settleAt(k.move);
  const x = k.g + m.e;
  const v = k.gv + m.v;
  k.a = (v - k.v) / dt;
  k.v = v;
  k.x = x;
  return x;
}

// Brings a channel to rest over T seconds. Moving, it carries on the way it
// was going, about as far as pulling up takes and a little toward `goal`
// when that lies further on, and never turns back. `still` is how far is
// too little to count as moving. Returns where it stops.
export function trackStop(k, goal, T, still = 0.01) {
  const speed = Math.abs(k.v);
  const dir = k.v < 0 ? -1 : 1;
  const run = speed * T;
  const ahead = (goal - k.x) * dir;
  const on = k.x + dir * clamp(ahead, 0.45 * run, 0.7 * run + still);
  const to = lerp(goal, on, smooth(run / (4 * still)));
  k.a = dir * clamp(k.a * dir, (-3 * speed) / T, 0);
  trackPlan(k, to, 0, T);
  return to;
}
