// One animated player. Feed it the sim's position, velocity and facing each
// frame; read `pose`, `x`, `y` and `heading` back.
import { hypot2 } from "../../../js/gameday/hypot.js";
import { clamp, smooth, wrap, damp, springAngle } from "./math.js";
import { NB, UPPER, makePose } from "./rig.js";
import { sample, maskOf } from "./library.js";
import { createInertia, transition, applyInertia, createPost, postProcess, copyPose } from "./post.js";
import { createBlend } from "./blend.js";
import { createSteer, resetSteer, steer } from "./steer.js";
import { createEffort, resetEffort, stepEffort } from "./effort.js";
import { createGait, resetGait, stepGait, overOther, settleShape } from "./gait-drive.js";

export const FLAG = { ENGAGED: 1, BALL: 2, STANCE_LOW: 8, STANCE_WR: 16, POCKET: 32 };

export const DEFAULTS = { inertia: true, lock: true, stride: true, warp: true, lean: true, plant: true, shots: true, clear: false };

const ARMS = Float32Array.from(UPPER);
const RIGHT_ARM = new Float32Array(NB); for (const i of [17, 18, 19, 20, 21, 26]) RIGHT_ARM[i] = 1;
// Throw and catch also take the lower back.
const ACTION = Float32Array.from(UPPER); ACTION[3] = 0.8; ACTION[2] = 0.5;
maskOf(ARMS); maskOf(RIGHT_ARM);
const LAYERS = [["block", ARMS], ["run_carry", RIGHT_ARM], ["jog_hold", ARMS]];

export const idleFor = (flags) => (flags & FLAG.POCKET ? "qb_set" : flags & FLAG.ENGAGED ? "block" : flags & FLAG.STANCE_LOW ? "stance_lineman" : flags & FLAG.STANCE_WR ? "stance_receiver" : "ready");

// opts.seed desynchronizes players.
// update() takes { x, y, vx, vy, face, flags } and optionally
// ahead(t, out) to fill a known future [x, y, face], and
// route { out, turn, ahead }, a break coming up (route.js),
// steer (steer.js) to choose the body's heading from what he watches,
// gait (gait-drive.js) to show how hard he drives, and
// action { clip, t, w } for a throw or catch laid over the upper body.
export function createAnimator(lib, opts = {}) {
  const opt = { mode: "blend", scale: 1, seed: 1, ...DEFAULTS, ...opts };
  const a = {
    lib, opt, scale: opt.scale, x: 0, y: 0, heading: 0, cos: 1, sin: 0, pose: makePose(), raw: makePose(), before: makePose(),
    inertia: createInertia(), body: createPost(lib.rig),
    ctl: { stride: 1, dirX: 0, dirZ: 1, warp: 0, keepChest: 0.85, sink: 0, splay: 0, lean: 1 },
    vx: 0, vy: 0, speed: 0, lvx: 0, lvz: 0, ax: 0, ay: 0, accX: 0, accZ: 0, time: (opt.seed * 0.618) % 1 * 3,
    face: { x: 0, v: 0 }, faceGoal: 0, flags: 0, turnRate: 0, jump: 0, state: "idle", clip: "",
    plantT: 9, layerW: [0, 0, 0], started: false, ahead: null, diceSeq: opt.seed * 2654435761 >>> 0,
    steer: createSteer(), effort: createEffort(opt.seed), gait: createGait(), prior: makePose(), dx: 0, dy: 0,
    pvx: 0, pvy: 0, pdir: 0, goalRate: 0, along: 0, surge: 0, raw0: 0, burst: false, switches: 0,
  };
  const sel = createBlend(a);
  a.sel = sel;
  a.update = (inp, dt) => update(a, inp, dt);
  a.reset = () => { a.started = false; };
  // Restarts so the same seed and inputs give the same motion.
  a.reseed = (seed) => { a.started = false; a.diceSeq = seed * 2654435761 >>> 0; a.time = (seed * 0.618) % 1 * 3; };
  a.joints = (out, o = 0) => writeJoints(a, out, o);
  return a;
}

export function rand(a) { a.diceSeq = (a.diceSeq * 1664525 + 1013904223) >>> 0; return a.diceSeq / 4294967296; }
// Selector hook: the source changed this frame and a.before holds the new
// source one step back.
export function cutTo(a, half = 0.1) { a.jump = a.opt.inertia ? half : 0; }

const fut = new Float64Array(3);
// Trajectory sample `t` seconds ahead, world space: [x, y, face].
export function predict(a, t, out = fut) {
  if (a.ahead) { a.ahead(t, out); return out; }
  // Extrapolate with fading acceleration and turn rate.
  const K = a.burst ? 0.9 : a.along < 0 ? 0.3 : 0.35, n = 6, h = t / n;
  let sp = hypot2(a.vx, a.vy), dir = Math.atan2(a.vy, a.vx), x = a.x, y = a.y;
  const acc = a.burst ? Math.max(8, a.along) : clamp(a.along, -12, 10), w = clamp(a.turnRate, -4, 4) * smooth(1.5, 4, sp);
  for (let i = 0; i < n; i++) {
    const e = Math.exp(-(i + 0.5) * h / K);
    sp = clamp(sp + acc * e * h, 0, Math.max(10.5, sp)); dir += w * Math.exp(-(i + 0.5) * h / 0.25) * h;
    x += Math.cos(dir) * sp * h; y += Math.sin(dir) * sp * h;
  }
  out[0] = x; out[1] = y;
  out[2] = a.heading + wrap(a.faceGoal - a.heading) * (1 - Math.exp(-t / 0.12)) + clamp(a.goalRate, -4, 4) * 0.2 * (1 - Math.exp(-t / 0.2));
  return out;
}

function update(a, inp, dt) {
  dt = clamp(dt, 0, 0.05);
  if (a.started && hypot2(inp.x - a.x, inp.y - a.y) > 2.5) a.started = false;
  // A frame in which no time passes, as when a handoff is pressed and the
  // run's film starts on the same instant: he stays as he was. Nothing is
  // decided here, since a change of clip needs a step of time to ease in.
  if (a.started && !(dt > 0) && !a.inertia.fresh && (a.body.feet[0].seen || !a.opt.lock)) {
    a.dx = inp.x - a.x; a.dy = inp.y - a.y; a.x = inp.x; a.y = inp.y;
    a.heading = a.face.x; a.cos = Math.cos(a.heading); a.sin = Math.sin(a.heading);
    a.jump = 0; a.dt = 0;
    return a;
  }
  a.ahead = inp.ahead || null; a.route = a.opt.route === false ? null : inp.route || null; a.flags = inp.flags || 0;
  const vxIn = inp.vx || 0, vyIn = inp.vy || 0;
  const S = inp.steer && inp.steer.on && !(a.flags & 24) ? inp.steer : null;
  if (!a.started) {
    resetSteer(a.steer); resetEffort(a.effort); resetGait(a.gait);
    a.x = inp.x; a.y = inp.y; a.vx = a.pvx = vxIn; a.vy = a.pvy = vyIn; a.ax = a.ay = 0; a.turnRate = a.goalRate = 0;
    a.face.x = a.faceGoal = inp.face; a.face.v = 0; a.plantT = 9;
    a.inertia = createInertia(); a.body = createPost(a.lib.rig); a.sel.reset(); a.layerW.fill(0);
  }
  // Velocity: mostly the measured motion of the root, steadied by the input.
  let mvx = vxIn, mvy = vyIn;
  if (a.started && dt > 0) {
    const dx = (inp.x - a.x) / dt, dy = (inp.y - a.y) / dt;
    if (hypot2(dx - vxIn, dy - vyIn) < 6) { mvx = lerp3(vxIn, dx); mvy = lerp3(vyIn, dy); }
    const k = damp(0.02, dt);
    a.vx += (mvx - a.vx) * k; a.vy += (mvy - a.vy) * k;
    const ka = damp(0.05, dt);
    a.ax += ((a.vx - a.pvx) / dt - a.ax) * ka; a.ay += ((a.vy - a.pvy) / dt - a.ay) * ka;
    const dir = Math.atan2(a.vy, a.vx), sp0 = hypot2(a.vx, a.vy);
    a.turnRate += ((sp0 > 1.5 ? clamp(wrap(dir - a.pdir) / dt, -8, 8) : 0) - a.turnRate) * damp(0.06, dt);
    a.pdir = dir;
    if (!S) a.goalRate += (clamp(wrap(inp.face - a.faceGoal) / dt, -8, 8) - a.goalRate) * damp(0.06, dt);
  }
  // Acceleration straight from the input, quicker to read than `along`.
  const raw0 = hypot2(vxIn, vyIn);
  if (!a.started) a.surge = 0;
  else if (dt > 0) a.surge += (clamp((raw0 - a.raw0) / dt / a.scale, -20, 20) - a.surge) * damp(0.03, dt);
  a.raw0 = raw0;
  a.pvx = a.vx; a.pvy = a.vy;
  a.dx = inp.x - a.x; a.dy = inp.y - a.y;
  a.x = inp.x; a.y = inp.y; if (!S) a.faceGoal = inp.face; a.time += dt;
  a.speed = hypot2(a.vx, a.vy) / a.scale;

  // Facing: a rate-limited spring, quicker at speed.
  const prevH = a.face.x;
  if (S) {
    if (!a.steer.live) resetSteer(a.steer);
    a.faceGoal = steer(a, S, inp.face, dt, !a.started);
  } else if (a.steer.live) resetSteer(a.steer);
  if (!S && dt > 0) {
    const half = a.speed > 3 ? 0.05 : 0.08, max = 11;
    // Lead the goal by the spring's own lag so a steady turn is tracked.
    const err = wrap(a.faceGoal + a.goalRate * half * 0.9 - prevH);
    springAngle(a.face, prevH + clamp(err, -1.4, 1.4), half, dt);
    a.face.v = clamp(a.face.v, -max, max);
    a.face.x = prevH + clamp(a.face.x - prevH, -max * dt, max * dt);
  }
  a.heading = a.face.x; a.cos = Math.cos(a.heading); a.sin = Math.sin(a.heading);
  const inv = 1 / a.scale;
  a.lvx = (-a.vx * a.sin + a.vy * a.cos) * inv; a.lvz = (a.vx * a.cos + a.vy * a.sin) * inv;
  a.along = a.speed > 0.1 ? (a.ax * a.vx + a.ay * a.vy) / (a.speed * a.scale) : 0;
  const lg = smooth(0.5, 3, a.speed);
  a.accX = (-a.ax * a.sin + a.ay * a.cos) * lg;
  a.accZ = (a.ax * a.cos + a.ay * a.sin) * smooth(0.1, 1.5, a.speed);

  // Planted cut: hard lateral load drops the hips and widens the base.
  a.plantT += dt;
  const lat = Math.abs(a.accX) + Math.max(0, -a.along) * 0.5;
  if (a.plantT > 0.6 && a.speed > 3.5 && lat > 9) a.plantT = 0;
  const pl = a.plantT < 0.35 ? Math.sin((Math.PI * a.plantT) / 0.35) : 0;
  const c = a.ctl;
  c.sink = 0.07 * pl; c.splay = 0.1 * pl * clamp(a.accX / 6, -1, 1);
  c.sink += inp.sink || 0; c.stride = 1; c.warp = 0; c.lean = 1; c.keepChest = 0.8; c.dirX = 0; c.dirZ = 1;

  a.jump = 0; a.dt = dt; a.match = inp.match || null;
  const E = a.effort;
  stepEffort(a, S, dt);
  stepGait(a, inp.gait || null, raw0, dt, S ? S.far : null);
  a.sel.update(dt);
  if (a.gait.on && a.sel.st.mode !== "loco" && (a.sel.st.mode !== "start" || !a.sel.st.c.full)) overOther(a.gait);
  if (a.gait.on && a.gait.shaped) settleShape(a, a.gait, dt);
  if (E.live) {
    // Effort takes the place of the plain plant; a turn clip keeps its crouch.
    const mode = a.sel.st.mode, base = mode === "turn" ? 0 : inp.sink || 0, kept = mode === "turn" ? 1 : 1 - E.w.x;
    c.sink = base + Math.max(c.sink - base, 0) * kept + E.sink;
    c.splay = c.splay * (1 - E.w.x) + E.splay;
  }

  let src = a.raw;
  if (a.opt.inertia) { if (a.jump) { copyPose(a.prior, a.before); transition(a.inertia, a.raw, a.before, dt, a.jump); if (a.raw.over) a.raw.over = null; } src = applyInertia(a.inertia, a.raw, dt); }

  // Upper-body layers.
  const f = a.flags;
  const want0 = f & FLAG.ENGAGED ? 0.9 : 0, want2 = f & FLAG.POCKET ? 1 : 0, want1 = f & FLAG.BALL && !want2 ? 1 : 0;
  let layered = false;
  for (let i = 0; i < 3; i++) {
    const w = i === 0 ? want0 : i === 1 ? want1 : want2;
    if (!a.started) a.layerW[i] = w;
    else if (a.layerW[i] !== w) a.layerW[i] = a.layerW[i] + (w - a.layerW[i]) * damp(0.08, dt);
    if (a.layerW[i] > 0.01) {
      if (!layered) { src = copyPose(a.before, src); layered = true; }
      sample(a.lib, a.lib.byName[LAYERS[i][0]], a.time, src, Math.min(0.999, a.layerW[i]), LAYERS[i][1]);
    }
  }
  const act = inp.action;
  if (act && act.clip && act.w > 0.01) {
    if (!layered) src = copyPose(a.before, src);
    sample(a.lib, act.clip, act.t, src, Math.min(0.999, act.w), ACTION);
  }
  a.pose = postProcess(a.body, a, src, a.started ? dt : 0, a.opt);
  a.started = true;
  return a;
}
const lerp3 = (v, m) => v + (m - v) * 0.5;

// Writes the 19 benchmark joints in world space.
const J = [1, -1, 5, 6, 12, 13, 14, 15, 22, 23, 24, 25, 8, 9, 10, 18, 19, 20];
export function writeJoints(a, out, o = 0) {
  const g = a.body.fk.gp, c = a.cos * a.scale, s = a.sin * a.scale;
  out[o++] = a.x; out[o++] = a.y; out[o++] = a.heading;
  for (let i = 0; i < J.length; i++) {
    const b = J[i];
    const x = b < 0 ? (g[24] + g[54]) / 2 : g[b * 3], y = b < 0 ? (g[25] + g[55]) / 2 : g[b * 3 + 1], z = b < 0 ? (g[26] + g[56]) / 2 : g[b * 3 + 2];
    out[o++] = a.x + z * c - x * s; out[o++] = a.y + z * s + x * c; out[o++] = y * a.scale;
  }
  return out;
}
