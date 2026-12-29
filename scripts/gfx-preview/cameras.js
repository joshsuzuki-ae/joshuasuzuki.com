// Cameras for the prototype. `createGameCamera` is a Madden-style shot
// behind and above the quarterback; `createEyeCamera` wraps First Person's
// own view. Both move on springs, so a move gathers speed from rest.
import { CENTER_X } from "../../qb/gfx/render/shared.js";
import { fitShot, framePoints } from "../../qb/js/gameday/rigs.js";
import { createView, updateView, cameraOf } from "../../qb/fp/js/view.js";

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

// Steadies frame lengths: jitter around the display's period is averaged
// away and paid back slowly, so the clock never drifts from real time.
export function createClock() {
  let period = 0, owed = 0, off = 0;
  return (ms) => {
    if (Math.abs(ms - period) > period * 0.3) {
      if (++off > 3 || !period) { period = ms; off = 0; }
      const out = ms + owed; owed = 0; return out;
    }
    off = 0;
    owed += ms - period;
    period += (ms - period) * 0.05;
    const pay = owed * 0.05;
    owed -= pay;
    return period + pay;
  };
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

export function createGameCamera() {
  const st = {}, mem = {};
  return {
    update(camera, s, { aspect, dt, cut, lead = 0 }) {
      if (cut) { mem.held = mem.rest = null; }
      if (s.phase !== "dead") mem.rest = null;
      const g = gameGoal(s, aspect, lead, mem);
      for (const k of KEYS) {
        if (cut || !st[k]) st[k] = { x: g[k], v: 0 };
        // The aim leads a little and the body follows.
        else spring(st[k], g[k], k[0] === "l" ? 0.3 : 0.4, dt);
      }
      camera.position.set(st.x.x, st.y.x, st.z.x);
      camera.up.set(0, 0, 1);
      camera.lookAt(st.lx.x, st.ly.x, st.lz.x);
      camera.fov = st.fov.x;
      camera.updateProjectionMatrix();
      return [st.lx.x, st.ly.x];
    },
  };
}

const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
// `calm`, for watching: unhurried turns from read to read.
export function createEyeCamera({ calm = false } = {}) {
  let ease = 0.2;
  const view = createView();
  const cam = {};
  const look = { yaw: 0, pitch: 0 };
  const ctx = { eye: null, head: null, sacker: null, qbX: 0, qbY: 0, look: { yaw: 0, pitch: 0 }, mouseLook: false, ball: [0, 0, 0], deadFor: 0, calm: false, aspect: 1 };
  const yaw = { x: 0, v: 0 }, pitch = { x: 0, v: 0 }, fov = { x: 0, v: 0 };
  return {
    look,
    update(camera, s, { aspect, dt, now, cut, lead = 0, deadFor = 0 }) {
      if (cut) { ctx.eye = ctx.head = null; view.snapped = true; }
      ctx.qbX = s.qb.x + s.qb.vx * lead; ctx.qbY = s.qb.y + s.qb.vy * lead;
      ballAhead(s, lead, ctx.ball);
      ctx.deadFor = deadFor; ctx.aspect = aspect;
      updateView(view, s, ctx, cut ? 0 : dt);
      cameraOf(view, now, cam, aspect);
      // Turns the view makes on its own are eased in; the visitor's own
      // dragging is added afterward, undelayed.
      const reading = calm && s.phase === "live" && !s.qbRunner, slow = reading ? 0.45 : 0.2;
      ease = cut ? slow : ease + (slow - ease) * (1 - Math.exp(-dt * 8));
      if (cut) { yaw.x = cam.yaw; pitch.x = cam.pitch; yaw.v = pitch.v = 0; }
      else if (calm) {
        const was = yaw.x, most = reading ? 1.75 : Infinity; // radians a second
        spring(yaw, was + wrap(cam.yaw - was), ease, dt);
        if (Math.abs(yaw.x - was) > most * dt) { yaw.v = Math.sign(yaw.x - was) * most; yaw.x = was + yaw.v * dt; }
        spring(pitch, cam.pitch, 0.2, dt);
      } else { spring(yaw, yaw.x + wrap(cam.yaw - yaw.x), 0.2, dt); spring(pitch, cam.pitch, 0.2, dt); }
      if (cut) { fov.x = cam.fov; fov.v = 0; } else spring(fov, cam.fov, 0.3, dt);
      const hy = yaw.x + look.yaw, hp = clamp(pitch.x + look.pitch, -1.3, 1.3);
      const cp = Math.cos(hp), sp = Math.sin(hp), cy = Math.cos(hy), sy = Math.sin(hy);
      camera.position.set(cam.x, cam.y, cam.z);
      camera.up.set(-cy * sp, -sy * sp, cp);
      camera.lookAt(cam.x + cy * cp, cam.y + sy * cp, cam.z + sp);
      if (cam.roll) camera.rotateZ(cam.roll);
      camera.fov = fov.x;
      camera.updateProjectionMatrix();
      return { eyes: view.mode === "helmet" ? s.qb.id : undefined, eyesUp: view.over || 0, focus: [s.qb.x, s.qb.y + 12] };
    },
    seen(info) {
      if (!info || view.mode !== "helmet") return;
      ctx.eye = info.eye;
      ctx.head = info.look;
    },
  };
}
