// What the cameras read of a snap played on the measured movement
// (s.physics === 2). Everything here only reads, and comes back empty on
// snaps played on the earlier movement, so callers keep their old path.
import { brake, timeToCover } from "../../js/sim/players.js";
import { runStep, relayRoute } from "../../js/sim/route-run.js";
import { flightTime } from "../../js/sim/ball.js";
import { CONTACT } from "../../js/sim/contact.js";

export const measured = (s) => !!s && s.physics === 2;

// How much later than the earlier timing this snap's drop tops out.
export function shiftOf(s) {
  const c = measured(s) ? s.clock : null;
  return c && c.shift > 0 ? c.shift : 0;
}

// The tackle of this snap, whether or not contact has come yet.
export function tackleOf(s) {
  const T = measured(s) ? s.tackle : null;
  return T && typeof T === "object" && Number.isFinite(T.t0) && Number.isFinite(T.t1) ? T : null;
}

// The struggle between contact and the whistle, while it lasts at `t`.
// Judged by its times, so a replay's moment answers as live play does.
export function struggleAt(s, t = s ? s.t : 0) {
  const T = tackleOf(s);
  return T && s.phase !== "dead" && s.phase !== "presnap" && t >= T.t0 - 1e-6 && t <= T.t1 + 0.05 ? T : null;
}

// Where the planned drop has the quarterback at `t`, or null.
export function dropPathAt(s, t, out = { x: 0, y: 0 }) {
  const P = measured(s) ? s.dropPath : null;
  if (!P || !P.length) return null;
  const last = P[P.length - 1];
  let a = P[0], b = a;
  if (t >= last.t) a = b = last;
  else if (t > a.t) {
    const i = Math.min(P.length - 2, Math.max(0, Math.floor(((t - a.t) / (last.t - a.t)) * (P.length - 1))));
    a = P[i]; b = P[i + 1];
  }
  const k = b.t > a.t ? Math.min(1, Math.max(0, (t - a.t) / (b.t - a.t))) : 0;
  out.x = a.x + (b.x - a.x) * k; out.y = a.y + (b.y - a.y) * k;
  return out;
}

// Seconds a throw of `type` hangs over `dist` yards.
export const hangOf = (type, dist, s) => flightTime(type, dist, (s && s.knobs && s.knobs.arm) || 1);
// The flight time past which a throw counts as long enough for a shot of
// its release: `was` on the earlier flight, and on the measured one the
// time a middling throw takes over the same `dist` yards.
export const longHang = (s, was, dist) => (measured(s) ? Math.min(was, hangOf("touch", dist, s)) : was);

// Yards a man covers in a straight line in `T` seconds from speed `v0`.
export function coverIn(attrs, v0, T, cap = attrs.speed) {
  if (!(T > 0)) return 0;
  const most = Math.max(v0, cap) * T;
  if (timeToCover(attrs, v0, most, cap) <= T) return most;
  let lo = 0, hi = most;
  for (let i = 0; i < 14; i++) {
    const mid = (lo + hi) / 2;
    if (timeToCover(attrs, v0, mid, cap) < T) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}

// ---- A receiver's path ahead.
// The legs he had before the snap, which screens and the scramble drill keep.
export const earlierLegs = (r) => (r.attrs && r.attrs.was) || r.attrs || {};

// Whether the measured route runner has him now.
export function onRoute(r, s) {
  const R = r.route, run = R && R.run;
  return measured(s) && !!run && !run.left && !!run.legs && !!run.legs[run.k] && !!r.attrs && r.attrs.body === 2 && (r.status === "route" || r.status === "check");
}

// His legs as drawn, whatever the coverage: a sit he plans against zone is
// run through, so the camera gives nothing away before he shows it.
const drawn = new WeakMap();
function drawnLegs(r) {
  const run = r.route.run;
  if (!run.sits) return run.legs;
  let c = drawn.get(run.legs);
  if (!c) {
    const g = { x: run.x0, y: run.y0, vx: 0, vy: 0, attrs: r.attrs, route: { pts: r.route.pts, idx: 0, run: { ...run, sits: false, k: 0 } } };
    relayRoute(g);
    c = g.route.run.legs;
    drawn.set(run.legs, c);
  }
  return c[run.k] && c[run.k].i === run.legs[run.k].i ? c : null;
}

// Where he will be over the next T seconds, every `h`: [x, y, x he settles
// at or null], as qb1-push.js's track. Null when it can't be told.
export function routeTrack(r, s, T, h) {
  const legs = drawnLegs(r);
  if (!legs) return null;
  const n = Math.ceil(T / h - 1e-9), sub = Math.max(1, Math.round(h / 0.05)), dt = h / sub;
  const g = { x: r.x, y: r.y, vx: r.vx || 0, vy: r.vy || 0, attrs: r.attrs, fatigue: r.fatigue, held: 1, faceTarget: null, startAt: r.startAt || 0, route: { pts: r.route.pts, idx: r.route.idx || 0, run: { ...r.route.run, legs, sits: false } } };
  const out = [[g.x, g.y, null]];
  let t = s.t, over = false;
  for (let k = 1; k <= n; k++) {
    for (let j = 0; j < sub; j++) {
      t += dt;
      if (!over) { const res = runStep(g, t, dt); over = res !== "run" && res !== "wait"; }
      if (over) brake(g, dt);
      g.x += g.vx * dt; g.y += g.vy * dt;
    }
    out.push([g.x, g.y, over ? g.x : null]);
  }
  return out;
}

// ---- Through the catch.
// The speed a receiver running at (vx, vy) toward a ball keeps through the
// catch, as [vx, vy], or null when he gathers it.
export function strideOn(vx, vy) {
  return Math.hypot(vx, vy) >= CONTACT.stride ? [vx * CONTACT.keep.stride, vy * CONTACT.keep.stride] : null;
}
