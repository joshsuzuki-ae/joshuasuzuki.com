// How first person's cameras carry themselves once the page asks for it
// (ctx.polish in view.js). No DOM or WebGL here, and the simulation is only
// read. The cameras themselves are in watch.js, run.js, chase.js and
// handover.js.
//
// While he can still aim, everything here is an offset on the drawn camera
// and never turns it sideways: the weight of his steps, a lean into a slide
// across the pocket, the settle as he plants. Once the ball is gone the
// camera is free, and watches the play the way an operator would: one
// planned turn onto the catch, one lens chosen for how far away it is, a
// tilt that keeps a high throw in the picture, and a rise over the men
// standing in the way.

import { createFollow, followSet } from "../../../js/gameday/interpolate.js";
import { clamp, tanOf, fovOf, createTrack } from "./track.js";
import { watch } from "./watch.js";
import { weigh, fall } from "./run.js";
import { chase } from "./chase.js";
import { sacking, tackling, knockOf } from "./measured.js";
import { handStart, handOn } from "./handover.js";
import { createShake, stepShake, shakeOn, shakeLeft } from "./shake.js";
import { createTurn, stepTurn, turnOn } from "./head-turn.js";
import { stepTurnedShake, drawnShake } from "./head-turn-shake.js";
import { stepOpen, openOn } from "./watch-open.js";

export { settleFrom, createTrack, trackSet, trackPlan, trackTo, trackStop } from "./track.js";
export { WATCH, watchLens, OVER, clearHeight, CLEAR, overLimit, ARC_ROOM, turnTime } from "./watch.js";
export { WEIGHT, FALL } from "./run.js";
export { CHASE } from "./chase.js";
export { HAND, handOff } from "./handover.js";

// ------------------------------------------------------------ state

export function createFeel() {
  return {
    on: false,
    kept: false,
    of: null,
    mode: "",
    // weight, on the drawn camera
    gait: 0,
    stride: 0,
    vx: 0,
    vy: 0,
    svx: 0,
    svy: 0,
    px: 0,
    py: 0,
    dip: { x: 0, v: 0 },
    knock: 0,
    lean: createFollow(),
    nod: createFollow(),
    z: 0,
    pitch: 0,
    roll: 0,
    fov: 0,
    jolt: 0,
    joltT: 9,
    shaken: 0,
    arrive: 1,
    phase: "",
    // free camera
    free: false,
    what: "",
    yaw: createTrack(),
    tip: createTrack(),
    lens: createTrack(),
    high: createTrack(),
    fx: createTrack(),
    fy: createTrack(),
    ox: 0,
    oy: 0,
    gap: 0,
    close: null,
    hx: 0,
    hy: 0,
    cvx: 0,
    cvy: 0,
    since: 0,
    over: 0,
    least: 0,
    overT: 0,
    arc: null,
    ex: 0,
    ey: 0,
    ez: 1.8,
    held: null,
    stopped: false,
    blind: false,
    seen: 1.8,
    at: 0,
    rest: null,
    hand: null,
    fall: null,
    own: {}, // what one camera keeps for itself between cuts
    body: null, // shake.js, once asked for
    turn: null, // head-turn.js, once asked for
    jumped: false,
  };
}

function rest(f, view) {
  f.stride = f.vx = f.vy = f.svx = f.svy = 0;
  f.px = view.x;
  f.py = view.y;
  f.dip.x = f.dip.v = f.knock = 0;
  followSet(f.lean, 0);
  followSet(f.nod, 0);
  f.z = f.pitch = f.roll = f.fov = 0;
  f.free = false;
  f.what = "";
  f.over = 0;
  f.arc = null;
  f.held = null;
  f.since = 0;
  f.rest = null;
  f.fall = null;
  f.close = null;
  f.least = 0;
  f.own = {};
}

// ------------------------------------------------------------ each frame

// Before view.js moves the view. `kit` carries what view.js knows.
// Returns true when the free camera has been placed here.
export function feelBefore(f, view, s, ctx, g, dt, cut, kit) {
  const of = s.offense || s;
  const fresh = !f.on || f.of !== of || f.mode !== view.mode;
  f.jumped = fresh || !!view.snapped;
  handStart(f, view, s, ctx, fresh, kit.keep);
  if (fresh) {
    const switched = f.on && f.of === of && f.mode !== view.mode && !(kit.keep && !f.kept);
    rest(f, view);
    f.arrive = switched && !ctx.calm && !(view.mode === "sky" && kit.aim) ? 0 : 1;
    f.jolt = 0;
    f.joltT = 9;
    f.phase = s.phase;
  } else if (view.snapped) rest(f, view);
  f.on = true;
  f.of = of;
  f.mode = view.mode;
  f.kept = kit.keep;
  let knock = view.shake > f.shaken + 0.05 && !ctx.calm ? view.shake : 0;
  if (s.tackle && !ctx.calm) knock = knockOf(f, s, knock, kit.keep);
  if (knock) {
    f.jolt = knock;
    f.joltT = 0;
  }
  const sky = view.mode === "sky";
  if (!sky && ctx.eye && ctx.eye[2] > 1.4) f.seen = clamp(ctx.eye[2], 1.72, 2.05);
  let done = false;
  if (!kit.aim && !kit.keep) {
    if (cut && f.free) done = true; // a held frame stays as it is
    else done = sky ? chase(f, view, s, ctx, dt, cut, kit) : watch(f, view, s, ctx, g, dt, cut, kit) || fall(f, view, s, ctx, g, dt, cut, kit);
  }
  if (!done && f.free) {
    f.free = false;
    f.what = "";
    f.held = null;
    f.arc = null;
  }
  return done;
}

// After the view has moved.
export function feelAfter(f, view, s, ctx, dt, cut, kit) {
  f.shaken = view.shake;
  const sky = view.mode === "sky";
  if (f.hand) handOn(f, view, cut ? 0 : dt);
  if (cut) {
    f.px = view.x;
    f.py = view.y;
  } else {
    f.joltT += dt;
    if (f.arrive < 1) f.arrive = Math.min(1, f.arrive + dt / ARRIVE.time);
    if (!sky) {
      const live = !kit.keep && (s.phase === "presnap" || (s.phase === "live" && !sacking(s) && !tackling(s)));
      if (s.phase === "live" && f.phase === "presnap" && !ctx.calm) f.knock = 0.03;
      weigh(f, view, s, ctx, dt, live);
    }
  }
  f.phase = s.phase;
  if (ctx.turn || f.turn) stepTurn((f.turn ||= createTurn()), view, s, ctx, dt, f.jumped);
  stepOpen(f, view, s, ctx, dt, kit);
  if (ctx.shake || f.body) { f.body ||= createShake(); if (f.turn && f.turn.live) stepTurnedShake(f, view, s, ctx, dt, f.jumped); else stepShake(f.body, view, s, ctx, dt, f.jumped); }
  // Arriving from the other camera: the lens eases the last little way in.
  // Never while the film camera's picture is what he aims with.
  if (sky && kit.aim) f.arrive = 1;
  const left = f.arrive < 1 ? (1 - f.arrive) ** 3 : 0;
  f.fov = left * (sky ? ARRIVE.sky : ARRIVE.helmet);
}
export const ARRIVE = Object.freeze({ time: 0.32, helmet: 0.05, sky: -0.06 });

// Adds the feel to the drawn camera. `still` gives the camera as it is with
// the shake off, for whatever decides from it; "unturned" keeps the shake
// and leaves out only the turn of the head.
export function feelOn(f, view, out, still = false) {
  const body = f.twin && !still ? drawnShake(f) : f.body;
  if (f.turn && !still) turnOn(f.turn, view, out);
  if (f.open && still !== "unturned") openOn(f.open, view, out);
  if (still === "unturned") still = false;
  const sky = view.mode === "sky";
  const left = still ? 1 : shakeLeft(f.body);
  if (left < 1 && !sky) {
    if (left > 0) {
      const z = out.z, yaw = out.yaw, pitch = out.pitch, roll = out.roll;
      older(f, view, out, sky);
      out.z = z + (out.z - z) * left;
      out.yaw = yaw + (out.yaw - yaw) * left;
      out.pitch = pitch + (out.pitch - pitch) * left;
      out.roll = roll + (out.roll - roll) * left;
    } else if (f.fov) out.fov = fovOf(tanOf(out.fov) * (1 + f.fov));
    return shakeOn(body, view, out);
  }
  return older(f, view, out, sky);
}

function older(f, view, out, sky) {
  if (!sky) {
    out.z += f.z;
    out.pitch += f.pitch;
    out.roll += f.roll;
  }
  if (f.fov) out.fov = fovOf(tanOf(out.fov) * (1 + f.fov));
  if (f.jolt > 0 && f.joltT < 0.7) {
    // One knock that rings out, sized to the lens.
    const t = f.joltT;
    const env = f.jolt * (1 - Math.exp(-t * 60)) * Math.exp(-t * 7) * (tanOf(out.fov) / tanOf(60)) * (sky ? 0.5 : 1);
    out.pitch += Math.sin(t * 34) * 0.014 * env;
    out.yaw += Math.sin(t * 27 + 1) * 0.008 * env;
    if (!sky) out.roll += Math.sin(t * 23) * 0.012 * env;
  }
  return out;
}
