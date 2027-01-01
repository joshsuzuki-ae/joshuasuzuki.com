// What a snap tells about the first steps out of the stance. Only reads.
// Older bodies and Playbook lack these fields; every reader then answers
// with a plain fallback.

import { measured, clockOf, shiftOf, meshOf, coverGait, breakNear } from "../../sim-read.js";

// Whether this snap times its own start.
export const timed = (s) => measured(s) || !!clockOf(s);

// When p sets off, or -1 when the snap doesn't say.
export const startOf = (p) => (p && Number.isFinite(p.startAt) && p.startAt >= 0 ? p.startAt : -1);

// The longest anyone waits in his stance for his first move.
export const patience = (s) => Math.min(0.8, 0.35 + shiftOf(s) * 0.75);

// How hard p can drive off from rest, yd/s².
export const pushOf = (p) => (p && p.attrs && p.attrs.accel > 1 ? p.attrs.accel : 9);

// Whether the line blocks for a run, as far as the exchange tells: true,
// false, or null when nothing is said.
export function runsOff(s) {
  const X = meshOf(s);
  if (!X) return null;
  if (X.kind === "handoff" || X.kind === "option") return true;
  if (X.kind === "fake") return false;
  return null;
}

// When the back meets the quarterback, or -1.
export const meshAt = (s) => { const X = meshOf(s); return X ? X.t : -1; };

// Seconds before the handoff that a back coming downhill opens his arms
// for the ball.
export const OPENS = 0.4;
// When p, a back lined up deep behind the quarterback, takes a called
// handoff, or -1 for anyone else. (x, y): where he stood at the snap.
export function downhillAt(s, p, x, y) {
  const X = meshOf(s), q = s && s.qbStart;
  if (!measured(s) || !X || X.kind !== "handoff" || X.rb !== p.id || !q || !Number.isFinite(q.x)) return -1;
  const h = p.home && Number.isFinite(p.home.x) ? p.home : null;
  if (Math.hypot((h ? h.x : x) - q.x, (h ? h.y : y) - q.y) <= 3.2) return -1;
  const at = s.drop && s.drop.mesh;
  return Number.isFinite(at) && at > 0 ? at : X.t;
}
// When the back's planned path sets off, or -1.
export const meshGo = (s) => { const X = meshOf(s); return X && Number.isFinite(X.go) && X.go >= 0 ? X.go : -1; };
// Whether that path opens with a jab the wrong way.
export const jabs = (s) => { const X = meshOf(s); return !!(X && X.jab && typeof X.jab === "object"); };

// The kind of the first block `id` makes, once it is near enough to shape
// his steps, or "". Only the blocker's own record is read.
export function blockKind(s, id, t, ahead = 0.8) {
  const job = jobOf(s, id, t);
  if (job) return job;
  const L = s && s.blocks;
  if (!L || !L.length) return "";
  let best = null;
  for (let i = 0; i < L.length; i++) {
    const r = L[i];
    if (!r || r.by !== id || !Number.isFinite(r.t0)) continue;
    if (r.t1 != null && r.t1 < t) continue;
    if (!best || r.t0 < best.t0) best = r;
  }
  if (!best) return "";
  // A pull or a climb is a path he takes from the snap on.
  const far = best.kind === "pull" || best.kind === "climb" ? 2.6 : ahead;
  return best.t0 - t <= far ? best.kind || "" : "";
}

// The job a run scheme gave `id` at the snap, as the kind of block it
// leads to, or "".
function jobOf(s, id, t) {
  const fit = s && s.runFit, J = fit && fit.jobs;
  if (!J || !J.length || !(fit.t0 <= t)) return "";
  for (let i = 0; i < J.length; i++) {
    const j = J[i];
    if (!j || j.id !== id) continue;
    switch (j.job) {
      case "pull": case "wrap": case "kick": return "pull";
      case "climb": return "climb";
      case "combo": return "double";
      case "stalk": return "stalk";
      case "base": case "down": case "reach": case "hinge": case "lead": return "run";
      default: return "";
    }
  }
  return "";
}

// Whether a defender has opened his hips by `t`.
export const opened = (d, t) => { const c = d && d.cover; return !!c && Number.isFinite(c.openT) && t >= c.openT; };

// Whether a defender means to run off at once. Asked only after the snap.
export function bails(d, t) {
  const c = d && d.cover;
  if (!c || t <= 0) return false;
  return c.tech === "bail" || coverGait(d, t) === "run";
}

// Which way across the field p means to release, in world x: -1..1, or 0.
// The side and the share are the same whoever covers him; how much
// further a pressed receiver goes is taken back out.
export function releaseOf(p) {
  const r = p && p.route && p.route.run && p.route.run.rel;
  if (!r || !Number.isFinite(r.off)) return 0;
  const a = Math.abs(r.off), share = r.pressed ? (a - 0.5) / 0.8 : a / 0.7;
  return Math.sign(r.off) * Math.min(1, Math.max(0, share));
}
// Whether p runs a route off the line.
export function routes(s, p) {
  const r = p && p.route, d = (s && s.drop) || {};
  return !!r && !r.block && !r.stalk && !r.check && !d.run && !d.option && !d.shovel && !p.jetSnap && p.routeKey !== "mesh" && p.routeKey !== "screen";
}

// When p starts slowing for his first real break, or -1. Breaks that
// coverage decides are not foreseen.
export function brakeAt(p, t) {
  const b = breakNear(p, t);
  if (!b || b.covert || b.kind === "speed" || !Number.isFinite(b.t)) return -1;
  return Number.isFinite(b.brakeT) ? b.brakeT : b.t;
}

// ---- Where a player was earlier in a replay.
const SLOTS = 7, HZ = 60; // x, y, facing, vx, vy, ...

// The offset of player `id` in the frames of the recording behind `tape`,
// or -1.
export function slotIn(tape, s, id) {
  const rec = tape && tape.recording, R = rec && rec.state, f = rec && rec.frames;
  if (!R || !f || !f.length || !R.offense || !R.defense || R.offense !== s.offense) return -1;
  const n = R.offense.length;
  if (!f[0] || f[0].length !== (n + R.defense.length) * SLOTS + 5) return -1;
  for (let i = 0; i < n; i++) if (R.offense[i].id === id) return i * SLOTS;
  for (let i = 0; i < R.defense.length; i++) if (R.defense[i].id === id) return (n + i) * SLOTS;
  return -1;
}
// Fills out with [x, y, face, vx, vy] of that slot `t` seconds in.
export function taped(tape, o, t, out) {
  const f = tape.recording.frames, x = Math.max(0, Math.min(f.length - 1, t * HZ - 1)), i = Math.floor(x), k = x - i;
  const a = f[i], b = f[Math.min(f.length - 1, i + 1)];
  out[0] = a[o] + (b[o] - a[o]) * k; out[1] = a[o + 1] + (b[o + 1] - a[o + 1]) * k; out[2] = a[o + 2];
  out[3] = a[o + 3] + (b[o + 3] - a[o + 3]) * k; out[4] = a[o + 4] + (b[o + 4] - a[o + 4]) * k;
  return out;
}
