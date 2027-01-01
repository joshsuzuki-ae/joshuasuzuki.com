// What a snap tells about the first steps out of the stance. Only reads.
// Older bodies and Playbook lack these fields; every reader then answers
// with a plain fallback.

import { measured, clockOf, shiftOf, meshOf, coverGait, breakNear } from "../../sim-read.js";
import { screenStart, screenBody } from "../../../../js/sim/screen-play.js";

// Whether this snap times its own start.
export const timed = (s) => measured(s) || !!clockOf(s);

// When p sets off, or -1 when the snap doesn't say. Given the snap `s`,
// a screen or stalk route without a start of its own has one too, and so
// have the bubble and the shovel of an option play.
export function startOf(p, s) {
  if (p && Number.isFinite(p.startAt) && p.startAt >= 0) return p.startAt;
  if (!s) return -1;
  const at = screenPart(s, p) ? screenStart(p) : optionPart(s, p) ? (p.route.delay || 0) + (p.releaseDelay || 0) : -1;
  return Number.isFinite(at) && at >= 0 ? at : -1;
}

// What p does on a screen run on the measured legs: "screen" (sells a
// block, then slips out), "bubble", "stalk", or "" for anyone else. Only
// what is settled at the snap is read, so replays answer alike.
export function screenPart(s, p) {
  const r = p && p.route;
  if (!r || !measured(s) || r.run || r.block || p.side === "D" || p.jetSnap) return "";
  const key = r.key;
  if (r.legal) return s.screen && s.screen.kind ? (key === "bubble" ? "bubble" : key === "screen" ? "screen" : "") : "";
  if (key !== "screen" && key !== "bubble" && key !== "stalk") return "";
  const pts = r.pts;
  return pts && pts.length && pts[pts.length - 1].stop && screenBody(s) ? key : "";
}
// An RPO, zone read or shovel on the measured legs: "rpo", "option",
// "shovel", or "" for any other play.
const readOf = (s) => { const r = s && s.rpoRun; return r && typeof r === "object" && measured(s) ? r : null; };
export const optionOf = (s) => { const r = readOf(s); return r ? r.fam || "" : ""; };
// What p does on such a play off the measured routes: "bubble", "shovel",
// "stalk", or "".
export function optionPart(s, p) {
  const r = p && p.route;
  if (!r || r.run || r.block || p.side === "D" || p.jetSnap || !readOf(s)) return "";
  const key = r.key;
  return key === "bubble" || key === "shovel" || key === "stalk" ? key : "";
}
// When the line of a called screen lets its rushers go, or -1.
export const screenLetGo = (s) => { const sc = s && s.screen; return sc && sc.kind && Number.isFinite(sc.releaseAt) && sc.releaseAt > 0 ? sc.releaseAt : -1; };

// The longest anyone waits in his stance for his first move.
export const patience = (s) => Math.min(0.8, 0.35 + shiftOf(s) * 0.75);

// How hard p can drive off from rest, yd/s².
export const pushOf = (p) => (p && p.attrs && p.attrs.accel > 1 ? p.attrs.accel : 9);

// Whether the line blocks for a run, as far as the exchange tells: true,
// false, or null when nothing is said.
export function runsOff(s) {
  // On an option play the family settles it, with or without a back.
  const fam = optionOf(s);
  if (fam) return fam === "option";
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
const OPENS = 0.4;
// When p, a back on a called handoff or laid fake, meets the
// quarterback, or -1 for
// anyone else. That is a back whose path is laid out, or one lined up
// deep behind the quarterback. (x, y): where he stood at the snap.
export function downhillAt(s, p, x, y) {
  const F = fakeOf(s);
  if (F) return F.rb === p.id ? F.t : -1;
  const X = meshOf(s), q = s && s.qbStart;
  if (!measured(s) || !X || X.rb !== p.id) return -1;
  // Through the mesh of an option play too. `at` is the planned moment;
  // `t` moves when the read is made early.
  if (X.kind !== "handoff") return readOf(s) && laid(X) && Number.isFinite(X.at) && X.at > 0 ? X.at : -1;
  if (laid(X)) return X.t;
  if (!q || !Number.isFinite(q.x)) return -1;
  const h = p.home && Number.isFinite(p.home.x) ? p.home : null;
  if (Math.hypot((h ? h.x : x) - q.x, (h ? h.y : y) - q.y) <= 3.2) return -1;
  const at = s.drop && s.drop.mesh;
  return Number.isFinite(at) && at > 0 ? at : X.t;
}
// The fake a back sells on play action or a boot, laid out at the snap,
// or null.
function fakeOf(s) {
  const F = s && s.playAction;
  return F && typeof F === "object" && F.rb != null && measured(s) && Number.isFinite(F.t) && F.t > 0 && Number.isFinite(F.go) && F.go >= 0 ? F : null;
}
// Whether p sells that fake, whatever he does after it.
export const fakes = (s, p) => { const F = fakeOf(s); return !!F && F.rb === p.id; };
// When he left that fake early, or -1 while he hadn't by `t`.
export const leftFake = (s, t) => { const F = fakeOf(s); return F && Number.isFinite(F.off) && t >= F.off ? F.off : -1; };
// Seconds before a fake's mesh that the back's arms are to be free for
// it. Beside the quarterback in the gun he has only just set off by then.
const FAKE_OPENS = 0.4;
const laid = (X) => Number.isFinite(X.go) && X.go >= 0 && Number.isFinite(X.reach) && X.reach > 0;
// When the back's planned path sets off, or -1.
export const meshGo = (s) => { const F = fakeOf(s); if (F) return F.go; const X = meshOf(s); return X && Number.isFinite(X.go) && X.go >= 0 ? X.go : -1; };
// When he opens his arms for a handoff at `at`. On a laid path they are
// open by the time the quarterback reaches out.
export const opensAt = (s, at) => { const F = fakeOf(s); if (F) return Math.max(F.go + 0.12, at - FAKE_OPENS); const X = meshOf(s); return X && laid(X) ? Math.min(at, X.reach - 0.12) : at - OPENS; };
// The jab the wrong way his path opens with, { t0, t1, dx, dy }, or null.
export function jabOf(s) {
  const X = meshOf(s), j = X && X.jab;
  return j && typeof j === "object" && Number.isFinite(j.t0) && Number.isFinite(j.t1) && j.t1 > j.t0 && Number.isFinite(j.dx) && Number.isFinite(j.dy) ? j : null;
}

// The kind of the first block `id` makes, once it is near enough to shape
// his steps, or "". Only the blocker's own record is read.
export function blockKind(s, id, t, ahead = 0.8) {
  const fit = fitOf(s, t);
  if (fit) {
    const j = jobOf(fit, id);
    if (j) switch (j.job) {
      case "pull": case "wrap": case "kick": return "pull";
      case "climb": return "climb";
      case "combo": return "double";
      case "stalk": return "stalk";
      case "base": case "down": case "reach": case "hinge": case "lead": return "run";
      default: break;
    }
    // With a plan, what comes later is no guide to the first steps.
    return "";
  }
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
  // A helper in pass protection is recorded as a double too.
  if (best.kind === "double" && (s.pocket || helpsPass(L, best))) return "pass";
  // A pull or a climb is a path he takes from the snap on.
  const far = best.kind === "pull" || best.kind === "climb" ? 2.6 : ahead;
  return best.t0 - t <= far ? best.kind || "" : "";
}

function helpsPass(L, r) {
  for (let i = 0; i < L.length; i++) if (L[i] && L[i].on === r.on && L[i].kind === "pass") return true;
  return false;
}

// The plan of a run blocked by scheme, once made, or null.
function fitOf(s, t) {
  const fit = s && s.runFit, J = fit && fit.jobs;
  return J && J.length && fit.t0 <= t ? fit : null;
}
function jobOf(fit, id) {
  const J = fit.jobs;
  for (let i = 0; i < J.length; i++) if (J[i] && J[i].id === id) return J[i];
  return null;
}
// Whether the line of a planned run shows pass first.
export const showsPass = (s) => { const fit = fitOf(s, 0); return !!fit && fit.runType === "draw"; };
// How `id` comes off the ball on a planned run: "zone", "down", "hinge",
// "drive", "pull", "climb", "lead", or "" without a plan. `deep`: he
// lined up in the backfield.
export function stepOf(s, id, deep) {
  const fit = fitOf(s, 0), j = fit && jobOf(fit, id);
  // The line of a zone read steps with the run together.
  if (!fit && !deep && optionOf(s) === "option") return "zone";
  if (!j) return "";
  const zone = fit.runType === "insideZone" || fit.runType === "wideZone" || fit.runType === "outsideZone";
  switch (j.job) {
    case "lead": return "lead";
    case "pull": case "wrap": case "kick": return deep ? "lead" : "pull";
    case "climb": return deep ? "lead" : "climb";
    case "reach": return "zone";
    case "combo": return zone ? "zone" : "drive";
    case "down": return "down";
    case "hinge": return "hinge";
    case "base": return "drive";
    default: return "";
  }
}
// Which way across the field a planned run goes, in world x, or 0.
export const runSide = (s) => { const fit = fitOf(s, 0) || (optionOf(s) === "option" ? s.rpoRun : null); return fit && Number.isFinite(fit.side) ? Math.sign(fit.side) : 0; };
// Whether a planned run stretches the whole line wide.
export const stretches = (s) => { const fit = fitOf(s, 0) || (optionOf(s) === "option" ? s.rpoRun : null); return !!fit && (fit.runType === "wideZone" || fit.runType === "outsideZone"); };
// The defender `id` is to block on a planned run, or "".
export const markOf = (s, id) => { const fit = fitOf(s, 0), j = fit && jobOf(fit, id); return (j && j.on) || ""; };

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
// further a pressed receiver goes (0.6-1.3 yd against 0-0.6) is taken
// back out.
export function releaseOf(p) {
  const r = p && p.route && p.route.run && p.route.run.rel;
  if (!r || !Number.isFinite(r.off)) return 0;
  const a = Math.abs(r.off), share = r.pressed ? (a - 0.6) / 0.7 : a / 0.6;
  return Math.sign(r.off) * Math.min(1, Math.max(0, share));
}
// Whether p runs a route off the line.
export function routes(s, p) {
  const r = p && p.route, d = (s && s.drop) || {};
  return !!r && !r.block && !r.stalk && !r.check && !d.run && !d.option && !d.shovel && !p.jetSnap && p.routeKey !== "mesh" && p.routeKey !== "screen" && !(r.key === "bubble" && (screenPart(s, p) || optionPart(s, p)));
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
