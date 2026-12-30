// Where the first-person camera is this frame, and how the hands hang
// from it. Everything the hands do is laid out in "view space": rig units
// from the camera, +X left, +Y up, +Z the way the hands face.
import { createSteadyEye, seatedWithin } from "../../../../js/gameday/interpolate.js";
import { clamp, lerp, smooth, wrap, damp } from "../../locomotion/math.js";

const SEATED = 0.2; // as carried() in js/gameday/world.js
const DEG = Math.PI / 180;
export const REST_PITCH = -0.07;
export const REST_FOV = 66;

export function createView() {
  return {
    steady: createSteadyEye(), steadyAt: 0, was: [0, 0, 0], has: false, of: null, away: false, outside: false, age: 0, stray: 0,
    at: [0, 0, 0], yaw: Math.PI / 2, pitch: REST_PITCH, fov: REST_FOV, aspect: 16 / 9, seen: false,
    // What the hands follow.
    face: Math.PI / 2, trunk: Math.PI / 2, tilt: REST_PITCH, turn: 0, tv: Math.tan((REST_FOV * DEG) / 2),
  };
}

// The eye the world reports for this frame, steadied as it steadies it.
function reported(V, F, id, out) {
  const e = F.eye, f = F.frame, s = f && f.state, p = s && s.byId && s.byId[id];
  out[0] = e[0]; out[1] = e[1]; out[2] = e[2];
  if (!f || !f.steadyEye || !p) return out;
  const lead = Math.min(0.05, Math.max(0, f.tape ? f.tape.fraction / 60 : f.lead || 0));
  const bx = p.x + (p.vx || 0) * lead, by = p.y + (p.vy || 0) * lead;
  const phase = f.tape ? f.tape.phase : s.phase, now = f.now || 0;
  const o = V.steady.place(e[0] - bx, e[1] - by, Math.min(0.1, Math.max(0, now - V.steadyAt)), phase === "air" || phase === "yac", !!f.cut || !V.has || V.of !== id);
  V.steadyAt = now;
  out[0] = bx + o[0]; out[1] = by + o[1];
  return out;
}

const eye = [0, 0, 0];
// Once a frame, whether or not the body is drawn.
export function trackView(V, F, cut = false, dt = 0) {
  const id = F.ctx.eyes, named = id !== undefined && id !== null;
  // `away`: he comes back into view without a cut, as when his drop from
  // under center reaches the camera.
  if (cut || !named) V.away = false;
  V.outside = false; V.stray = 0;
  if (!F.eye || !named) { V.has = false; V.seen = false; V.away = named && !cut; return; }
  reported(V, F, id, eye);
  V.age = cut || !V.has || V.of !== id ? 0 : V.age + dt;
  const up = clamp(F.ctx.eyesUp || 0, 0, 0.25), L = F.lens, k = Math.max(1, F.scale || 1);
  V.at[0] = eye[0]; V.at[1] = eye[1]; V.at[2] = eye[2] + up;
  if (L && L.fwd && Number.isFinite(L.x + L.y + L.z + L.fwd[0] + L.fwd[1] + L.fwd[2])) {
    // Where this frame will be drawn from: the world carries a seated
    // camera along with the eye and leaves any other where it is.
    let dx = L.x - eye[0], dy = L.y - eye[1];
    if (V.has && V.of === id && Math.hypot(L.x - V.was[0], L.y - V.was[1]) <= seatedWithin(F.frame, SEATED)) { dx = L.x - V.was[0]; dy = L.y - V.was[1]; }
    else if (cut && Math.hypot(dx, dy) <= SEATED) { V.stray = Math.hypot(dx, dy); dx = dy = 0; } // the next frame seats it
    const dz = L.z - eye[2];
    // Once seated it may stray further before the hands let go of it.
    const slack = V.seen ? 1.4 : 1;
    if (Math.hypot(dx, dy) <= 0.6 * k * slack && dz > -0.5 * k * slack && dz < 1.9 * k * slack) {
      V.at[0] += dx; V.at[1] += dy; V.at[2] = L.z;
      const flat = Math.hypot(L.fwd[0], L.fwd[1]);
      if (flat > 1e-3) V.yaw = Math.atan2(L.fwd[1], L.fwd[0]);
      V.pitch = Math.atan2(L.fwd[2], flat);
      V.aspect = L.aspect > 0.1 ? L.aspect : 16 / 9;
      V.fov = clamp(L.fov > 1 ? L.fov : REST_FOV, 30, 110);
      V.seen = true;
    } else {
      // Just after a cut a far camera may only be one left behind.
      V.seen = false; V.outside = V.age > 0.1;
    }
  } else V.seen = false;
  V.was[0] = eye[0]; V.was[1] = eye[1]; V.was[2] = eye[2];
  V.has = true; V.of = id;
}

// Without a camera, look where the game would: downfield while he holds
// the ball, then after it.
export function guessView(V, m, F, dt, cut) {
  const s = F.play, b = s.ball;
  let yaw = Math.PI / 2, fov = s.phase === "presnap" ? 64 : REST_FOV;
  if (s.phase === "live") {
    if (s.qbRunner) yaw = m.intent.speed > 1 ? Math.atan2(m.intent.vy, m.intent.vx) : V.yaw;
  } else if (s.phase !== "presnap" && b && b.target && b.from) {
    yaw = Math.atan2(b.target.y - b.from.y, b.target.x - b.from.x);
    fov = s.phase === "air" ? 52 : 56;
  }
  V.yaw = cut ? yaw : V.yaw + wrap(yaw - V.yaw) * damp(0.06, dt);
  V.fov = cut ? fov : lerp(V.fov, fov, damp(0.17, dt));
  V.pitch = REST_PITCH; V.aspect = 16 / 9;
}

// The hands come round after the eyes with a little weight, the trunk
// with more. Neither falls far enough behind to show the shoulders.
// `firm` (0..1) ties them closer for the throw.
export function followView(V, dt, cut, firm = 0) {
  const tv = Math.tan((V.fov * DEG) / 2);
  // Small nods keep the ball where it rides; a real look down shows it.
  const d = V.pitch - REST_PITCH, soft = 0.1 * Math.tanh(d / 0.12) * 0.9 + 0.22 * d;
  const tilt = REST_PITCH + clamp(lerp(soft, clamp(d, -0.5, 0.5) * 0.85, firm), -0.45, 0.45);
  if (cut) { V.face = V.trunk = V.yaw; V.tilt = tilt; V.tv = tv; V.turn = 0; return; }
  const was = V.face;
  const most = lerp(0.16, 0.06, firm), mostT = lerp(0.3, 0.14, firm);
  V.face += wrap(V.yaw - V.face) * damp(lerp(0.045, 0.015, firm), dt);
  V.face = V.yaw + clamp(wrap(V.face - V.yaw), -most, most);
  V.trunk += wrap(V.yaw - V.trunk) * damp(lerp(0.09, 0.03, firm), dt);
  V.trunk = V.yaw + clamp(wrap(V.trunk - V.yaw), -mostT, mostT);
  V.tilt = lerp(V.tilt, tilt, damp(lerp(0.05, 0.02, firm), dt));
  V.tv = lerp(V.tv, tv, damp(0.04, dt));
  if (dt > 1e-5) V.turn = lerp(V.turn, clamp(wrap(V.face - was) / dt, -8, 8), damp(0.06, dt));
}

// How far across the picture a sideways offset authored for a wide one
// goes on this one.
export const across = (V) => Math.min(1, (V.aspect / (16 / 9)) * lerp(1.3, 1, smooth(0.5, 1.7, V.aspect)));
