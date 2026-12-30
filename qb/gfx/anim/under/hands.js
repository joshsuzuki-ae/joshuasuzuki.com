// The quarterback's hands taking an under-center snap, seen from his eyes.
//
// The camera waits behind him and his body is left out of the animation
// until his drop reaches it. Meanwhile a stand-in body, drawn only, meets
// the ball and carries it. Once the real body is back the stand-in eases
// into whatever hold that body has. The animation core is never touched,
// so the eye the camera follows stays exactly where it was.
import { snapDuration, SNAP_TIME } from "../../../js/gameday/ball.js";
import { releaseLag, aheadX, aheadY } from "../../../js/gameday/motion.js";
import { createSteadyEye, seatedWithin } from "../../../js/gameday/interpolate.js";
import { scrambling } from "../../../js/gameday/free-animation.js";
import * as air from "../../football/flight.js";
import { SET } from "../../football/stage.js";
import { EYES, buildFor } from "../core.js";
import { BALL, createGrip, stepGrip } from "../grip.js";
import { createIntent } from "../intent.js";
import { sideFor, mayBend } from "../lanes.js";
import { clamp, lerp, smooth, wrap, damp } from "../locomotion/math.js";
import { add, sub, mul, mad, dot, qv, qa, qm, UP, LEFT } from "../vec.js";
import { MEET, PULL, GATHER, BELLY, OFFER } from "./keys.js";
import { fitOf, keyHold, mixHold, rollOf, flip, seat, spaceOf, readHold, createBody, pose, reportOf } from "./rig.js";

// Seconds after the snap at which the ball reaches the hands, is pulled
// in, and is up toward the chest.
export const TAKE = { hit: 0.17, pull: 0.36, up: 0.68, over: 0.42, hurry: 0.16 };
const CLEAR = 0.3 * TAKE.hit;
const SEATED = 0.2; // as carried() in js/gameday/world.js
const REST = -0.07;
const TAU = Math.PI * 2;

const ease = (t) => { const x = clamp(t, 0, 1); return x * x * (3 - 2 * x); };
const out3 = (t) => 1 - (1 - clamp(t, 0, 1)) ** 3;

// Whether this frame is live play through the quarterback's own eyes.
export function liveEyes(f, d) {
  const s = d && d.play;
  if (!f || !s || !f.steadyEye || !s.qb || !s.ball || f.eyes !== s.qb.id || (d.play !== f.state && (!f.state || d.play.offense !== f.state.offense))) return false;
  if (f.replay || f.tape || d.tape || f.contactReplay || f.pacedFall || f.coach || f.seek || f.handover || f.kick || f.huddle || d.ctx.replay || d.ctx.huddle) return false;
  return snapDuration(s) <= SNAP_TIME.center;
}

const meshed = (d) => !!(d.mesh || d.run || d.rpo || d.option || d.shovel);

// When a play fake reaches out, holds and comes back, or null.
export function fakeOf(s) {
  const d = s.drop || {};
  if (!(d.fake > 0) || meshed(d)) return null;
  const mate = (s.byRole && s.byRole.rb) || (s.offense || []).find((p) => p.role === "rb") || null;
  const go = TAKE.hit + 0.12, reach = clamp(d.fake * 0.3, 0.14, 0.24);
  const back = Math.max(go + reach + 0.06, Math.min(d.fake, 1.6) - 0.08);
  const home = back + 0.2;
  const usual = s.bootSide ? -Math.sign(s.bootSide) : 1;
  const side = mate && mayBend(s, mate) ? sideFor(s, mate, []) || usual : usual;
  return { mate, go, reach, back, home, up: home + 0.32, side, sure: false };
}

// Cubic through timed points, leaving the first at `v0` and resting at the last.
function spline(K, t, v0) {
  const n = K.length;
  if (t <= K[0][0]) return K[0][1].slice();
  if (t >= K[n - 1][0]) return K[n - 1][1].slice();
  let i = 0;
  while (t > K[i + 1][0]) i++;
  const vel = (j) => (j === 0 ? v0 : j === n - 1 ? [0, 0, 0] : K[j][1].map((_, a) => (K[j + 1][1][a] - K[j - 1][1][a]) / (K[j + 1][0] - K[j - 1][0])));
  const [t0, a] = K[i], [t1, b] = K[i + 1], h = t1 - t0, u = (t - t0) / h, va = vel(i), vb = vel(i + 1);
  return curve(a, mul(va, h), b, mul(vb, h), u);
}
function curve(a, va, b, vb, u) {
  const u2 = u * u, u3 = u2 * u, A = 2 * u3 - 3 * u2 + 1, B = u3 - 2 * u2 + u, C = 3 * u2 - 2 * u3, D = u3 - u2;
  return [0, 1, 2].map((i) => A * a[i] + B * va[i] + C * b[i] + D * vb[i]);
}

// builds, theme and opts as given to createCore(); core for its ball size.
export function createUnderHands({ builds, theme, core = null, opts = {} }) {
  if (opts.layers === false || opts.locomotion === false || (Array.isArray(opts.layers) && !opts.layers.includes("eyes"))) return null;
  const inside = (opts.eyes && opts.eyes.size) ?? EYES.size;
  const eyesBall = (core && core.eyesBall) || (opts.eyes && opts.eyes.ball) || EYES.ball;
  const buildOf = opts.buildOf || ((p) => buildFor(p.pos));
  const steady = createSteadyEye();
  let T = null, spent = null, broken = null, tick = 0, handed = null, shaded = null;

  function begin(f, d) {
    const s = d.play, qb = s.qb, b = builds[buildOf(qb)] || builds.receiver;
    if (!b) return null;
    const scale = f.scale || 1, k = b.scale * scale * inside;
    const intent = createIntent();
    Object.assign(intent, { eyes: true, kind: "pocket", why: "eyes" });
    intent.ball.held = true; intent.ball.on = 1; intent.ball.style = "eyes"; intent.ball.both = 1;
    const R = createBody(b.sk);
    const it = { p: qb, uni: theme.offense, cold: false, pose: { kind: "pocket" }, x: qb.x, y: qb.y, v: null, headless: true, fixed: true, hideBody: false, tall: 1e6, near: true };
    const man = { id: qb.id, build: b.name, sk: b.sk, splay: b.splay, it, intent, frame: { x: 0, y: 0, face: Math.PI / 2, k }, pose: R.pose, fk: R.fk, grip: createGrip(), tick: 0, cut: true, dt: 0, size: 0, layer: "eyes", eyes: true };
    stepGrip(man.grip, "eyes", 0, 1, 0, true);
    return {
      of: s.offense, id: qb.id, k, f: fitOf(b.sk), R, man, it, intent, grip: man.grip, own: man.frame,
      fake: fakeOf(s), mesh: meshed(s.drop || {}), el: -1, size: BALL * (f.ballScale || scale) * 0.6 * eyesBall,
      face: 0, tilt: 0, tv: 0, seen: false, seat: null, steadyAt: 0,
      back: -1, u: 0, g: 0, guard: 1, flip: null, roll: null, hurried: false, flight: null, out: null, hook: null,
    };
  }

  // Where this frame will be drawn from.
  function eyeOf(f, d, lens) {
    const at = [lens.x, lens.y, lens.z], me = d.info.get(T.id);
    if (!me || !me.eye) { T.seat = null; return at; }
    const s = f.state, p = s.byId && s.byId[T.id];
    let e = me.eye;
    if (p) {
      const lead = Math.min(0.05, Math.max(0, f.lead || 0)), now = f.now || 0;
      const bx = p.x + (p.vx || 0) * lead, by = p.y + (p.vy || 0) * lead;
      const o = steady.place(e[0] - bx, e[1] - by, Math.min(0.1, Math.max(0, now - T.steadyAt)), s.phase === "air" || s.phase === "yac", !!f.cut || !T.seat);
      T.steadyAt = now;
      e = [bx + o[0], by + o[1], e[2]];
    }
    if (T.seat && Math.hypot(at[0] - T.seat[0], at[1] - T.seat[1]) <= seatedWithin(f, SEATED)) { at[0] += e[0] - T.seat[0]; at[1] += e[1] - T.seat[1]; }
    T.seat = e;
    return at;
  }

  // The authored hold at `el`, in view space.
  function authored(V, el, s) {
    const f = T.f, size = T.size / T.k, F = T.fake;
    const spot = (a) => {
      const z = a[2] * f.L * (1 + 0.35 * Math.max(0, size / (0.29 * f.L) - 1)) * lerp(1, 0.85, V.tall);
      return qv(V.turn, [-a[0] * V.wide * T.tv * z, (a[1] + V.lift) * T.tv * z, z]);
    };
    const H = TAKE.hit;
    const meet = MEET.at.slice();
    // Looking aside, the hands lean toward where the ball comes from.
    meet[0] -= clamp(V.lean, -0.8, 0.8) * 0.35;
    const lean = qm(qa(UP, clamp(V.lean, -0.8, 0.8) * 0.4), V.turn);
    const hold = (k, c = spot(k.at), turn = V.turn, open = 0) => keyHold(f, k, c, size, turn, open);
    let h;
    if (el < H) {
      const come = out3(el / (H * 0.95)), open = 1 - smooth(H * 0.6, H, el);
      const c = spot([meet[0], meet[1] - 1.0 * (1 - come), meet[2] - 0.12 * (1 - come)]);
      h = hold(MEET, c, lean, open);
    } else {
      const v0 = [0.1, -0.5, -1.3];
      if (!F) {
        const c = spot(spline([[H, meet], [TAKE.pull, PULL.at], [TAKE.up, GATHER.at]], el, v0));
        const a = hold(MEET, c, lean), b = hold(PULL, c), g = hold(GATHER, c);
        h = mixHold(f, mixHold(f, a, b, 1, ease((el - H) / (TAKE.pull + 0.06 - H)), null, size), g, 1, ease((el - TAKE.pull + 0.06) / (TAKE.up - TAKE.pull + 0.06)), null, size);
      } else {
        const side = F.side * Math.sin(T.face) >= 0 ? 1 : -1, O = OFFER[side];
        const reach = Math.abs(Math.sin(T.face)), wide = lerp(0.35, 1, reach) * lerp(1, 0.75, V.tall);
        const o1 = [O.at[0] * wide, O.at[1], O.at[2]], o2 = [O.at[0] * wide * 0.92, O.at[1] + 0.06, O.at[2] + 0.06];
        const top = F.go + F.reach;
        const c = spot(spline([[H, meet], [F.go, BELLY.at], [top, o1], [F.back, o2], [F.home, BELLY.at], [F.up, GATHER.at]], el, v0));
        const offer = ease((el - F.go) / F.reach) * (1 - ease((el - F.back) / (F.home - F.back)));
        h = mixHold(f, hold(MEET, c, lean), hold(BELLY, c), 1, ease((el - H) / (F.go + 0.08 - H)), null, size);
        if (offer > 0) h = mixHold(f, h, hold(O, c), 1, offer, null, size);
        const up = ease((el - F.home + 0.06) / (F.up - F.home + 0.06));
        if (up > 0) h = mixHold(f, h, hold(GATHER, c), 1, up, null, size);
      }
      // A little life with the steps.
      const sp = Math.hypot(s.qb.vx || 0, s.qb.vy || 0), w = smooth(0.5, 4, sp) * smooth(H, H + 0.3, el);
      const ph = el * TAU * (2.5 + 0.24 * Math.min(sp, 6));
      h.c = mad(h.c, V.up, 0.012 * f.L * w * Math.sin(ph));
    }
    h.home = add(f.home, [0, -0.25 * f.L * V.tall, 0]);
    return seat(f, h, V.floor);
  }

  // The side the back is drawn going by on, settled before the reach.
  function aim(F, d, s) {
    if (F.sure || !F.mate) return;
    const it = d.list.find((o) => o.p.id === F.mate.id);
    if (!it) return;
    if (it.lane && Math.abs(it.lane[0]) > 0.02) { F.side = Math.sign(it.lane[0]); F.sure = true; return; }
    const dx = it.x - s.qb.x, dy = it.y - s.qb.y, vy = (it.p.vy || 0) - (s.qb.vy || 0);
    const meet = dx + ((it.p.vx || 0) - (s.qb.vx || 0)) * (vy > 1 && dy < 0 ? Math.min(0.8, -dy / vy) : 0);
    if (Math.abs(meet) > 0.4) F.side = Math.sign(meet);
  }

  function step(f, d, lens) {
    if (broken) return null;
    const s = d.play;
    if (!liveEyes(f, d) || !lens || !lens.fwd) { T = null; return null; }
    if (s.phase === "presnap") { T = null; spent = null; return null; }
    const qb = s.qb, el = Math.max(0, (s.t || 0) + (d.lead || 0));
    const hidden = !!f.hide && f.hide.has(qb.id);
    const holding = s.phase === "live" && s.ball.state === "held" && !s.carrier && d.holder === qb;
    if (T && (T.of !== s.offense || d.cut || el < T.el - 0.05)) { spent = s.offense; T = null; }
    if (!T) {
      if (spent === s.offense || !hidden || !holding || el > 0.12) return null;
      // Only from a camera waiting just behind him.
      if (Math.hypot(lens.x - qb.x, lens.y - qb.y) > 3 * (f.scale || 1) || lens.z < 1.2 * (f.scale || 1)) return null;
      T = begin(f, d);
      if (!T) return null;
    }
    const real = d.men.find((m) => m.id === qb.id) || null;
    const info = real ? d.info.get(qb.id) : null;
    const end = () => { spent = s.offense; if (real) handed = { man: T.man, real }; T = null; return null; };
    if (!real && (!hidden || !holding)) return end();
    if (real && (real.sk !== T.R.sk || Math.abs(real.frame.k - T.k) > 1e-3 || !real.intent.eyes)) return end();
    if (real && !(real.grip.on > 0.5) && (holding || T.back < 0)) return end();
    if (real && !holding && T.back < 0 && s.ball.state !== "air") return end();
    if (T.out && d.dt <= 0 && el === T.el && !!real === (T.back >= 0)) return T.out(d);
    const dt = T.el < 0 ? 0 : Math.max(0, d.dt || 0);
    T.el = el;

    // The view.
    const at = eyeOf(f, d, lens);
    const flat = Math.hypot(lens.fwd[0], lens.fwd[1]), yaw = flat > 1e-3 ? Math.atan2(lens.fwd[1], lens.fwd[0]) : Math.PI / 2;
    const pitch = Math.atan2(lens.fwd[2], flat), tv = Math.tan((clamp(lens.fov || 66, 30, 110) * Math.PI) / 360);
    const aspect = lens.aspect > 0.1 ? lens.aspect : 16 / 9;
    const tilt = clamp(REST + (pitch - REST) * 0.85, -0.6, 0.4);
    if (!T.seen) { T.face = yaw; T.tilt = tilt; T.tv = tv; T.seen = true; }
    else {
      T.face += wrap(yaw - T.face) * damp(0.02, dt);
      T.face = yaw + clamp(wrap(T.face - yaw), -0.08, 0.08);
      T.tilt = lerp(T.tilt, tilt, damp(0.05, dt));
      T.tv = lerp(T.tv, tv, damp(0.04, dt));
    }
    const edge = pitch - Math.atan(tv), tall = smooth(0.95, 0.55, aspect);
    const turn = qm(qa(UP, wrap(T.face - yaw)), qa(LEFT, -T.tilt));
    const V = {
      turn, up: qv(turn, UP), floor: [0, Math.cos(edge), -Math.sin(edge)], tall, lift: 0.2 * tall,
      wide: Math.min(1, (aspect / (16 / 9)) * lerp(1.3, 1, smooth(0.5, 1.7, aspect))),
      lean: wrap(Math.atan2(s.los - at[1], s.ballX - at[0]) - T.face),
    };
    if (T.lean === undefined) T.lean = V.lean;
    V.lean = T.lean;

    if (holding) T.size = (info && info.ballSize) || BALL * (f.ballScale || f.scale || 1) * 0.6 * eyesBall;
    const size = T.size / T.k, F = T.fake;
    if (F && el < F.go) aim(F, d, s);
    const mine = authored(V, el, s);

    const man = T.man;
    let frame, w = 0;
    if (!real) {
      frame = T.own; frame.x = at[0]; frame.y = at[1]; frame.face = yaw;
      pose(T.f, T.R, mine, spaceOf(frame, at, yaw), V.floor, { size });
      const I = T.intent;
      I.x = T.it.x = aheadX(qb, d.lead || 0); I.y = T.it.y = aheadY(qb, d.lead || 0);
      I.vx = qb.vx || 0; I.vy = qb.vy || 0; I.speed = Math.hypot(I.vx, I.vy); I.face = yaw;
      I.hands.reach = el < TAKE.hit ? 1 : 0;
      T.grip.on = smooth(TAKE.hit - 0.04, TAKE.hit + 0.03, el);
      man.it = T.it; man.intent = I; man.grip = T.grip;
    } else {
      frame = { ...real.frame };
      const X = spaceOf(frame, at, yaw);
      if (T.back < 0) T.back = 0; else T.back += dt;
      let goal = readHold(T.f, real, X);
      const hurry = !holding || !!f.windup || !!s.throwQueue || !!s.qbRunner || !!s.scramble || !!s.tucked || !!s.escapeDir || scrambling(s) || T.mesh || real.layer !== "eyes";
      if (hurry) T.hurried = true;
      // A hold still on its way up from under the picture is met up in it.
      const cam = qa(LEFT, -pitch), cu = qv(cam, UP), cf = qv(cam, [0, 0, 1]);
      const z = Math.max(0.2 * T.f.L, dot(goal.c, cf)), y = dot(goal.c, cu) / (z * tv);
      const low = -1.12 + V.lift;
      const ready = !F || el >= F.home - 0.04;
      if (T.hurried) {
        const left = !holding && s.ball.T > 0 ? Math.max(0.03, releaseLag(s.ball) - (el - s.ball.releaseT)) : TAKE.hurry;
        const r = !holding ? ((1 - T.u) * dt) / Math.max(dt, left + dt) : dt / TAKE.hurry;
        T.u = Math.min(1, T.u + r); T.g = Math.min(1, T.g + Math.max(r, dt / TAKE.hurry));
        T.guard = Math.max(0, T.guard - dt / 0.1);
      } else {
        const sunk = y < low - 0.08 && T.back < 0.7;
        if (!sunk) T.guard = Math.max(0, T.guard - dt / 0.25);
        if (el > TAKE.hit + 0.04) T.g = Math.min(1, T.g + (ready || !F ? dt / (TAKE.over * 0.85) : 0));
        if (ready && el > TAKE.hit + 0.04) T.u = Math.min(sunk ? Math.max(T.u, 0.7) : 1, T.u + dt / TAKE.over);
      }
      if (T.u >= 1 && (T.guard <= 0 || y >= low || T.hurried)) return end();
      const lift = Math.max(0, low - y) * z * tv * ease(T.guard);
      if (lift > 0) goal = { ...goal, c: mad(goal.c, cu, lift) };
      // The nearer end of the ball, chosen once.
      if (T.flip === null) T.flip = dot(mine.nose, goal.nose) < 0;
      const from = T.flip ? flip(mine) : mine;
      let roll = rollOf(from, goal);
      if (T.roll !== null) roll += TAU * Math.round((T.roll - roll) / TAU);
      T.roll = roll;
      w = ease(T.u);
      const g = ease(T.g);
      const h = mixHold(T.f, from, goal, w, g, roll, size);
      const free = Math.max(1 - smooth(0.6, 1, w), smooth(0, 0.05, lift));
      pose(T.f, T.R, h, X, V.floor, { src: real, keep: smooth(0.3, 1, g), exact: smooth(0.65, 1, w) * (1 - smooth(0, 0.05, lift)), free, size });
      const grip = T.grip;
      grip.on = el < TAKE.hit ? smooth(TAKE.hit - 0.04, TAKE.hit + 0.03, el) : holding ? 1 : real.grip.on;
      Object.assign(man, real, { pose: T.R.pose, fk: T.R.fk, grip, intent: real.intent });
      if (w < 0.5) man.intent = T.intent;
    }
    man.frame = frame; man.size = T.size;
    man.cut = tick === 0 || !T.out; man.tick = ++tick; man.dt = dt;
    const rep = reportOf(T.R, frame, T.size, info || { chest: [qb.x, qb.y, 1.3], eye: at });
    const flying = el < TAKE.hit;
    const take = T;
    const hook = { ball: (c, hands) => drawBall(take, c, hands, rep, flying) };
    T.out = (d) => {
      const men = real ? d.men.map((m) => (m === real ? man : m)) : [...d.men, man];
      const all = new Map(d.info);
      all.set(take.id, rep);
      return { men, d: { ...d, info: all, men, underHands: hook }, hidden: !real, w };
    };
    return T.out(d);
  }

  function drawBall(take, c, hands, rep, flying) {
    const { s, b, o, last, el } = c;
    if (!(s.phase === "live" && b.state === "held" && !s.carrier && c.who === take.id)) return null;
    if (flying) {
      if (!take.flight) {
        const seen = last && !c.broken;
        const from = seen ? last.at.slice() : [c.spot.x, c.spot.y, c.spot.z];
        const p0 = seen ? last.pose : SET;
        take.flight = { from, size: seen ? last.size : c.full, pose: dot(p0.nose, rep.ballPose.nose) < 0 ? air.flipped(p0) : p0 };
      }
      const L = take.flight, to = rep.ball, E = c.view.at;
      const flat = air.unit([L.from[0] - E[0], L.from[1] - E[1], 0], [0, 1, 0]), reach = Math.hypot(L.from[0] - E[0], L.from[1] - E[1]);
      const clear = air.along(L.from, flat, -Math.min(0.62, reach * 0.38));
      clear[2] = L.from[2] + 0.57;
      const a = sub(clear, L.from), bb = sub(to, clear), lb = air.length(bb);
      const vm = mul(air.unit(air.mix(air.unit(a), air.unit(bb), 0.6)), (lb / (TAKE.hit - CLEAR)) * 1.5);
      const push = air.unit(air.along(air.unit(bb), c.view.u, -0.6));
      const path = (t) => (t < CLEAR ? curve(L.from, mul([a[0], a[1], a[2] * 0.2], 1.2), clear, mul(vm, CLEAR), clamp(t / CLEAR, 0, 1))
        : curve(clear, mul(vm, TAKE.hit - CLEAR), to, mul(push, lb * 0.5), clamp((t - CLEAR) / (TAKE.hit - CLEAR), 0, 1)));
      const k = clamp(el / TAKE.hit, 0, 1), t0 = Math.max(0, el - 0.004), t1 = Math.min(TAKE.hit, el + 0.004);
      const w = 0.5 * ease(k) + 0.5 * (1 - (1 - k) ** 2);
      o.snapping = true; o.vel = mul(sub(path(t1), path(t0)), 1 / Math.max(1e-6, t1 - t0));
      o.eyes = ease(k * 1.4); o.grip = smooth(0.8, 1, k); o.hands = rep.hands;
      return { stage: "snap", out: { at: path(el), pose: air.blendPose(L.pose, air.pose(rep.ballPose.nose, rep.ballPose.lace), w), size: L.size * Math.pow(rep.ballSize / L.size, ease(k / 0.7)) } };
    }
    o.hands = rep.hands;
    return hands.hold(c, `hold:${c.who}`, () => ({ take: null, entry: null }));
  }

  function safe(f, d, lens) {
    try { return step(f, d, lens); } catch (err) {
      broken = err; T = null;
      console.warn("[anim] under-center hands failed and are off:", err);
      return null;
    }
  }

  return {
    step: safe,
    get error() { return broken; },
    get active() { return !!T; },
    // Draws the squad with the stand-in and returns what the ball reads.
    draw(squad, f, d, lens) {
      const u = safe(f, d, lens);
      const men = squad.men;
      if (handed) {
        // The fingers carry on from the stand-in to the real body.
        const me = men && men.get(handed.real.id);
        if (me && me.of === handed.man) { me.of = handed.real; me.seen = handed.real.tick - 1; }
        handed = null;
      }
      squad.update(u ? u.men : d.men);
      if (shaded) { shaded.visible = true; shaded = null; }
      if (u && u.hidden && men) {
        const me = men.get(T.id);
        if (me && me.cast) { shaded = me.cast; shaded.visible = false; }
      }
      return u ? u.d : d;
    },
  };
}
