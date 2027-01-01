// What first person's cameras read of a snap played on the measured
// movement (s.physics === 2). Everything here comes back empty on every
// other snap, so callers keep their old path.
import { curveS0, S0_OVER_TOP } from "../../../js/sim/players.js";

// ---- The struggle between a tackle's contact and the whistle (s.tackle,
// js/sim/contact.js). Contact settles the play, so the cameras that watch
// a carrier and answered the whistle answer contact now.

// The tackle once contact has come, kept through the whistle. Judged by
// its times, so a replay's moment answers as live play does.
export function hitOf(s) {
  const T = s && s.physics === 2 ? s.tackle : null;
  if (!T || typeof T !== "object" || !Number.isFinite(T.t0) || !T.spot) return null;
  if (s.phase === "dead") return T;
  return (s.phase === "live" || s.phase === "yac") && s.t >= T.t0 - 1e-6 ? T : null;
}

// The same, only while the struggle lasts.
export const struggleOf = (s) => (s && s.phase !== "dead" ? hitOf(s) : null);

// The quarterback himself being brought down.
function qbHit(s) {
  const T = struggleOf(s);
  return T && s.qb && T.carrier === s.qb.id ? T : null;
}

// The helmet view goes down with the drawn body. A body that stays on its
// feet until the whistle keeps the view it always had until then. Only the
// drawn eye's height says which: ctx.sacker may be given from contact on.
const FALLING = 1.5; // yards: an eye this low is on its way to the turf
const falls = new WeakSet();
export function seeFall(s, ctx) {
  const T = s && s.tackle && s.phase === "live" ? qbHit(s) : null;
  if (T && ctx.eye && ctx.eye[2] < FALLING) falls.add(T);
}

// Live play only: a replay keeps its result aside after the whistle, so a
// view begun at contact would be dropped there.
const liveHit = (s) => {
  const T = s && s.phase === "live" && !s.scrubbable ? qbHit(s) : null;
  return T && falls.has(T) ? T : null;
};
export const sacking = (s) => {
  const T = liveHit(s);
  return T && T.kind === "sack" ? T : null;
};
export const tackling = (s) => {
  const T = liveHit(s);
  return T && T.kind !== "sack" ? T : null;
};

// The one knock a sack gets. `asked` is the page's knock this frame, which
// may come at contact or at the whistle, or 0. Without one by the time he
// goes down, the fall brings its own. Returns the knock to play now.
const knocks = new WeakMap();
export function knockOf(f, s, asked, keep) {
  const T = hitOf(s);
  if (!T || T.kind !== "sack") return asked;
  if (f.knocked === T) return 0;
  const k = asked || (!keep && sacking(s) ? 1 : 0);
  if (k) {
    f.knocked = T;
    if (!keep) knocks.set(T, k);
  }
  return k;
}
// The sack whose knock has come, and how hard it was.
export const struck = (s) => {
  const T = s && s.phase === "live" && !s.scrubbable ? qbHit(s) : null;
  return T && knocks.has(T) ? T : null;
};
export const knockFor = (T) => knocks.get(T) || 1;

// ---- The drop.
// Where the planned drop has the quarterback at `t`, or null.
export function dropPathAt(s, t, out = { x: 0, y: 0 }) {
  const P = s && s.physics === 2 ? s.dropPath : null;
  if (!P || !P.length) return null;
  const last = P[P.length - 1];
  let a = P[0], b = a;
  if (t >= last.t) a = b = last;
  else if (t > a.t) {
    // Samples are not always evenly spaced.
    let i = Math.min(P.length - 2, Math.max(0, Math.floor(((t - a.t) / (last.t - a.t)) * (P.length - 1))));
    while (i > 0 && P[i].t > t) i--;
    while (i < P.length - 2 && P[i + 1].t < t) i++;
    a = P[i]; b = P[i + 1];
  }
  const k = b.t > a.t ? Math.min(1, Math.max(0, (t - a.t) / (b.t - a.t))) : 0;
  out.x = a.x + (b.x - a.x) * k; out.y = a.y + (b.y - a.y) * k;
  return out;
}

// ---- A receiver ahead.
// Yards he covers in `T` seconds from speed v0, running up to `cap`: the
// curve timeToCover() in js/sim/players.js solves.
export function coverIn(a, v0, T, cap) {
  if (!(T > 0)) return 0;
  const top = Math.max(0.5, Math.min(cap, a.speed)), v = Math.max(0, v0);
  if (v >= top) return top * T;
  const s0 = curveS0(a, top), tau = (a.speed * S0_OVER_TOP) / (a.accel * (a.usage ? a.usage.drive : 1));
  const gap = s0 - v, up = Math.min(T, tau * Math.log(gap / (s0 - top)));
  return s0 * up - gap * tau * (1 - Math.exp(-up / tau)) + (T - up) * top;
}

// Where his route takes him in `T` seconds, or null when the measured
// route runner hasn't got him. He is taken to run on through a
// sit against zone and past a break the coverage chose.
export function manAhead(s, p, T, out = { x: 0, y: 0 }) {
  const run = s.physics === 2 && p.route ? p.route.run : null;
  if (!run || run.left || p.screenBlock || !run.legs || !run.legs[run.k] || !p.attrs || p.attrs.body !== 2 || (p.status !== "route" && p.status !== "check")) return null;
  const legs = run.legs;
  let L = legs[run.k];
  let far = coverIn(p.attrs, Math.hypot(p.vx || 0, p.vy || 0), T - Math.max(0, (p.startAt || 0) - (s.t || 0)), run.cruise);
  let left = Math.max(0, L.l - ((p.x - L.ax) * L.ux + (p.y - L.ay) * L.uy));
  out.x = p.x; out.y = p.y;
  for (let k = run.k; far > 0; k++) {
    const last = k === legs.length - 1, sit = L.end === "sit";
    const hidden = run.covert && !p.jetSnap && !!L.kind && (k > run.k || left > L.lead + 1);
    if (hidden || far <= left || (last && (!L.end || sit))) { out.x += L.ux * far; out.y += L.uy * far; break; }
    far -= left;
    out.x = L.bx; out.y = L.by;
    if (last) break;
    if (L.kind && !sit) far *= L.kind === "stop" ? 0.4 : L.kind === "square" ? 0.75 : 0.9;
    L = legs[k + 1];
    left = L.l;
  }
  return out;
}
