// Baseline for comparison only: the gameplay camera of the renderer
// prototype (qb/gfx/render/cameras.js at a64774af), returning a pose.
import { fitShot, framePoints } from "../../../js/gameday/rigs.js";
import { MID_X as CENTER_X } from "./geom.js";
// Critically damped spring, exact for any frame length. `t` is roughly the
// seconds it takes to arrive.
export function spring(st, goal, t, dt) {
  const w = 2 / t, x = w * dt, e = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
  const d = st.x - goal, k = (st.v + w * d) * dt;
  st.v = (st.v - w * k) * e;
  st.x = goal + (d + k) * e;
  return st.x;
}
// The ball carried forward between simulation steps.
function ballAhead(s, lead, out) {
  const b = s.ball || {}, f = b.from, t = b.target;
  out[0] = b.x ?? s.qb.x; out[1] = b.y ?? s.qb.y; out[2] = b.z ?? 1.5;
  if (!(lead > 0)) return out;
  const c = s.phase === "yac" && s.carrier ? s.byId[s.carrier] : b.state === "held" ? s.qb : null;
  if (c) { out[0] += (c.vx || 0) * lead; out[1] += (c.vy || 0) * lead; }
  else if (b.state === "air" && f && t && b.T > 0) { out[0] += ((t.x - f.x) / b.T) * lead; out[1] += ((t.y - f.y) / b.T) * lead; }
  return out;
}
const ahead = [0, 0, 0];
const KEYS = ["x", "y", "z", "lx", "ly", "lz", "fov"];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export function gameGoal(s, aspect, lead = 0, cam = null) {
  const tall = aspect < 1;
  const fov = tall ? 54 : 50;
  const b = s.ball || {};
  const safe = tall ? { left: 0.04, right: 0.96, top: 0.2, bottom: 0.84 } : { left: 0.02, right: 0.98, top: 0.17, bottom: 0.93 };
  if (s.phase === "presnap" || s.phase === "live") {
    // The formation decides the shot; deep safeties may sit near the top.
    let pts = framePoints(s, { aspect, huddle: false, replay: false, routes: null, safe, figScale: 1 });
    if (s.phase === "live" && cam && cam.held) pts = cam.held;
    const near = pts.map(([x, y]) => [x + (CENTER_X - x) * 0.04, clamp(y, s.los - 12, s.los + 14)]);
    const g = fitShot(near, { aspect, fov, elev: tall ? 0.6 : 0.25, headZ: 2.0, minD: 16, safe });
    // Lean toward the quarterback, with just enough drift to feel attached.
    const drift = s.phase === "live" ? clamp((s.qb.x + s.qb.vx * lead - s.ballX) * 0.6, -12, 12) : 0;
    if (s.phase === "presnap" && cam) cam.held = pts;
    const push = s.phase === "live" ? clamp(s.qb.y - s.los - 6, 0, 120) : 0;
    return { ...g, x: g.x + drift, lx: g.lx + drift, y: g.y + push, ly: g.ly + push };
  }
  // After the throw it follows the ball or its carrier, with no hard
  // radius deciding who counts.
  const c = s.carrier && s.byId[s.carrier] && (s.phase === "yac" || s.phase === "dead") ? s.byId[s.carrier] : null;
  let tx, ty;
  if (c) { tx = c.x + c.vx * lead; ty = c.y + c.vy * lead; }
  else if (b.target && b.x !== undefined) {
    // Aim between the ball and where it will land, never so far ahead that the ball leaves the frame.
    ballAhead(s, lead, ahead);
    const span = Math.hypot(b.target.x - ahead[0], b.target.y - ahead[1]) || 1;
    const k = s.phase === "air" ? Math.min(0.8, 7 / span) : 1; tx = ahead[0] + (b.target.x - ahead[0]) * k; ty = ahead[1] + (b.target.y - ahead[1]) * k; }
  else { tx = b.x ?? s.qb.x; ty = b.y ?? s.qb.y; }
  if (s.phase === "dead" && cam && cam.rest) return cam.rest;
  tx = clamp(CENTER_X + (tx - CENTER_X) * 0.85, 10, 43);
  const D = (tall ? 30 : c ? 20 : 23), elev = tall ? 0.6 : 0.27;
  const ly = ty + 2.5, lz = 1.0;
  const g = { x: tx, y: ly - D * Math.cos(elev), z: lz + D * Math.sin(elev), lx: tx, ly, lz, fov: fov - (c ? 3 : 0) };
  if (s.phase === "dead" && cam) cam.rest = g;
  return g;
}

export function createProtoCamera() {
  const st = {}, mem = {}, pose = {};
  return (s, { aspect, dt, cut }) => {
    if (cut) { mem.held = mem.rest = null; }
    if (s.phase !== "dead") mem.rest = null;
    const g = gameGoal(s, aspect, 0, mem);
    for (const k of KEYS) {
      if (cut || !st[k]) st[k] = { x: g[k], v: 0 };
      else spring(st[k], g[k], k[0] === "l" ? 0.3 : 0.4, dt);
      pose[k] = st[k].x;
    }
    pose.focus = [pose.lx, pose.ly];
    return pose;
  };
}
