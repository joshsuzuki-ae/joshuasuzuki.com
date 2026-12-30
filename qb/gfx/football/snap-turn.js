// The snap and the catch seen from the quarterback's eyes while his head
// turns through a play-action fake (`frame.headTurn`, see
// qb/fp/js/camera/head-turn.js). What settles in his hands settles in
// the frame the hands turn with, and a snap that has to come round him
// to reach them goes round, clear of the lens.
import { clamp, smooth, mix, sub } from "./flight.js";
import { createAim, createSettle, createTake } from "./handling.js";

const TAU = Math.PI * 2;
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const spin = (v, a) => { const c = Math.cos(a), n = Math.sin(a); return [v[0] * c - v[1] * n, v[0] * n + v[1] * c, v[2]]; };
const spinPose = (p, a) => ({ nose: spin(p.nose, a), lace: spin(p.lace, a) });
const toldOf = (c) => { const t = c && c.f && c.f.headTurn; return t && Number.isFinite(t.yaw) && !c.tape && !c.staged ? t : null; };

// The turn as one snap of the ball remembers it.
function createTurn() {
  const T = { on: false, yaw: 0, of: null };
  T.see = (c) => {
    const told = toldOf(c);
    if (!T.on && !told) return T;
    const of = c.s.offense || c.s;
    if (c.broken || (T.on && T.of !== of) || c.s.phase === "presnap") { T.on = false; T.yaw = 0; }
    if (told && c.qb && c.eyesId === c.qb.id) { T.on = true; T.of = of; T.yaw = told.yaw; }
    else T.yaw = 0;
    return T;
  };
  T.reset = () => { T.on = false; T.yaw = 0; T.of = null; };
  return T;
}

// A settle (handling.js) that, once the head has turned on this snap,
// closes a gap into the quarterback's hands in the frame they turn with.
export function turningSettle(inner = createSettle()) {
  const T = createTurn();
  let held = false, mine = false, was = 0, since = 0, E = null;
  const into = (o) => ({ ...o, at: spin(o.at, -T.yaw), pose: spinPose(o.pose, -T.yaw) });
  return {
    get active() { return inner.active; },
    cancel() { inner.cancel(); held = false; },
    // `c` as in stage.js; `stage` what is drawn now.
    see(c, stage) {
      T.see(c); mine = T.on && c.inEyes && !!c.qb && c.who === c.qb.id && stage.startsWith("hold");
      since = mine && c.last && c.last.stage === "snap" && c.view ? wrap(T.yaw - was) : 0;
      was = T.yaw; E = since ? c.view.at : null;
    },
    start(time, from, to, o = {}) {
      held = mine;
      if (!held) return inner.start(time, from, to, o);
      // A snap's last place is a frame old: bring it round with the head.
      if (since) { from = { ...from, at: aboutEye(E, from.at, since), pose: spinPose(from.pose, since) }; since = 0; }
      inner.start(time, into(from), into(to), o.vel ? { ...o, vel: spin(o.vel, -T.yaw) } : o);
    },
    apply(time, to) {
      if (!held || !inner.active) return inner.apply(time, to);
      const r = inner.apply(time, into(to));
      return inner.active ? { ...to, at: spin(r.at, T.yaw), size: r.size, pose: spinPose(r.pose, T.yaw) } : to;
    },
  };
}

// The same for the attitude of a ball just taken.
export function turningTake(inner = createTake()) {
  const T = createTurn();
  let held = false, mine = false;
  return {
    get active() { return inner.active; },
    cancel() { inner.cancel(); held = false; },
    see(c) { T.see(c); mine = T.on && c.inEyes && !!c.qb && c.who === c.qb.id; },
    start(time, from, rate, o) { held = mine; inner.start(time, held ? spinPose(from, -T.yaw) : from, rate, o); },
    apply(time, to) {
      if (!held) return inner.apply(time, to);
      const r = inner.apply(time, spinPose(to, -T.yaw));
      return { ...r, pose: spinPose(r.pose, T.yaw) };
    },
  };
}

// createAim() for a target that turns with the head about the eye.
// step() takes and gives the target from `anchor`.
export function createTurnAim() {
  const aim = createAim();
  let on = false, was = null, gap = null, k0 = 0;
  return {
    reset() { aim.reset(); on = false; was = gap = null; },
    get on() { return on; },
    step(c, aim0, rel, anchor, k, dt) {
      const told = c.inEyes ? toldOf(c) : null;
      if (!on && !told) return (was = aim0.step(rel, k, dt, false));
      const yaw = told ? told.yaw : 0, E = sub(c.view.at, anchor);
      const r = spin(aim.step(spin(sub(rel, E), -yaw), k, dt, true), yaw);
      const out = [r[0] + E[0], r[1] + E[1], r[2] + E[2]];
      // Taken over partway, it leaves from where the usual aim had it.
      if (!on) { on = true; k0 = k; gap = was ? spin(sub(was, out), -yaw) : null; }
      if (!gap) return out;
      const left = 1 - smooth((k - k0) / Math.max(0.05, Math.min(0.4, 0.95 - k0))), g = spin(gap, yaw);
      return [out[0] + g[0] * left, out[1] + g[1] * left, out[2] + g[2] * left];
    },
  };
}

// Keeps the way round the eye steady from frame to frame.
export const createRound = () => ({ a: null });

// The angle from the bearing of `a` to that of `b` about the eye E.
export function roundAngle(R, E, a, b, hint = 0) {
  let d = wrap(Math.atan2(b[1] - E[1], b[0] - E[0]) - Math.atan2(a[1] - E[1], a[0] - E[0]));
  if (R.a !== null) d += TAU * Math.round((R.a - d) / TAU);
  else if (hint && Math.abs(d) > 2.6 && Math.sign(d) !== Math.sign(hint)) d += Math.sign(hint) * TAU;
  R.a = d;
  return d;
}
export const roundShare = (d) => smooth((Math.abs(d) - 0.35) / 0.6);

// `p` turned `d` radians about the upright through E.
export function aboutEye(E, p, d) {
  const r = spin([p[0] - E[0], p[1] - E[1], 0], d);
  return [E[0] + r[0], E[1] + r[1], p[2]];
}

// A long snap into hands turned `d` off the line it comes on. `path(to, k)`
// is the usual flight. It flies at the chest and swings round to the
// hands over the last stretch. On a small turn, as much of `d` as the
// head's own turn (`yaw`) accounts for is bent in from the start, so the
// ball comes across the picture evenly.
export function roundSnap(E, d, to, k, path, yaw = d) {
  const w = roundShare(d), v = clamp(k), a = clamp(yaw, Math.min(0, d), Math.max(0, d));
  const soon = () => (a ? aboutEye(E, path(aboutEye(E, to, -a), k), a * v * (2 - v)) : path(to, k));
  if (w <= 0) return soon();
  const u = clamp((k - 0.5) / 0.5), e = u * u * (3 - 2 * u) * 0.6 + u * 0.4;
  const p = aboutEye(E, path(aboutEye(E, to, -d), k), d * e);
  return w >= 1 ? p : mix(soon(), p, w);
}

// From `a` to `b` round the eye, `u` of the way, never through it.
export function roundPath(E, d, a, b, u, plain) {
  const w = roundShare(d);
  if (w <= 0) return plain;
  const ra = Math.hypot(a[0] - E[0], a[1] - E[1]), rb = Math.hypot(b[0] - E[0], b[1] - E[1]);
  const r = 1 / ((1 - u) / Math.max(ra, 0.1) + u / Math.max(rb, 0.1));
  const g = Math.atan2(a[1] - E[1], a[0] - E[0]) + d * u;
  const p = [E[0] + Math.cos(g) * r, E[1] + Math.sin(g) * r, a[2] + (b[2] - a[2]) * u];
  return w >= 1 ? p : mix(plain, p, w);
}

// A pass let go while the head is still turned leaves from in front of
// the picture and may have to pass the lens on its way downfield. It is
// bowed out round it. `path` as drawnPath() gives.
export function clearOfEye(c, path, room = 0.5) {
  if (!toldOf(c) || !path) return path;
  const E = c.view.at, span = Math.min(0.3, path.span), n = 24, lag = path.lag || 0;
  let near = 9, at = 0;
  for (let i = 0; i <= n; i++) {
    const t = (span * i) / n, p = path.at(lag + t), r = Math.hypot(p[0] - E[0], p[1] - E[1], p[2] - E[2]);
    if (r < near) { near = r; at = t; }
  }
  const p0 = path.at(lag), r0 = Math.hypot(p0[0] - E[0], p0[1] - E[1], p0[2] - E[2]);
  const want = Math.min(room, r0);
  if (near >= want - 0.01 || at <= 0) return path;
  const v = path.vel(lag + at), l = Math.hypot(v[0], v[1]) || 1, p = path.at(lag + at);
  let sx = -v[1] / l, sy = v[0] / l;
  if ((p[0] - E[0]) * sx + (p[1] - E[1]) * sy < 0) { sx = -sx; sy = -sy; }
  const push = want - near + 0.08, end = Math.min(path.span, at * 2.5 + 0.06);
  const bow = (t) => (t <= 0 || t >= end ? 0 : push * smooth(t < at ? t / at : 1 - (t - at) / (end - at)));
  return { ...path, at(t) { const q = path.at(t), b = bow(t - lag); q[0] += sx * b; q[1] += sy * b; return q; } };
}
