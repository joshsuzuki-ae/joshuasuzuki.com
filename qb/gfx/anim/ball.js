// The football in the new renderer. Reads the play and the posed bodies
// and decides where the ball is, how large, and how it turns in every
// stage: on the spot, the snap, in the hands, the release, the flight,
// the catch and loose on the turf. The motion itself lives in
// ../football/; this file only tells it what is happening.
import { GRAVITY, FIELD_WIDTH, END_LINE_OWN, END_LINE_OPP } from "../../js/sim/field.js";
import { ballHeightAt } from "../../js/sim/ball.js";
import { isFlip, deadBall, releaseLag, catchBent } from "../../js/gameday/motion.js";
import { centerSpot, snapBall } from "../../js/gameday/ball.js";
import { clamp, smooth, dot, length, sub, mix, along, unit, turn, square, swing, carry, angleAbout, angleBetween, pose as poseOf, flipped, endToward, blendPose, ballistic, drawnPath, spinSign } from "../football/flight.js";
import { seedOf, roughness, throwStyle, steadyPose, flightPose, rollAt, rateAt, blurFor } from "../football/spiral.js";
import { createSettle, createTake, createWindup, snapPoint, snapVel, eyesSnapPoint, eyesSnapVel, createStrip, STRIP, createAim, growShare, eyesSize, floorSize, reachBend, contestShare, bendShare, viewFrame } from "../football/handling.js";
import { looseRun, restHeight, isKnock, melt } from "../football/loose.js";
import { createBallLook, loadBallLook } from "../football/look.js";
import { progressed } from "../render/progress.js";
import { weatherInputs } from "../weather/inputs.js";

const LENGTH = 0.31;
const UP = [0, 0, 1];
const SET = poseOf([0, 0.94, -0.34], UP);
const FLAT = poseOf([0, 1, 0], UP);
// Just inside the stadium wall, which stands 13–14 yd off the field.
const BOUNDS = [-12, FIELD_WIDTH + 12, END_LINE_OWN - 13, END_LINE_OPP + 13, 23];
const TINTS = { bullet: 0xffffff, touch: 0xfff6e4, lob: 0xffeed2 };
// Seconds a snap takes to leave the picture when the quarterback is hidden.
const HIDDEN_SNAP = 0.24;
const gapOf = (a, b) => length(sub(a, b));
const midOf = (h) => mix(h.hands[0], h.hands[1], 0.5);
const hasArc = (b) => !!(b && b.T > 0 && b.from && b.target);
const arcOf = (b) => ballistic({ from: [b.from.x, b.from.y, ballHeightAt(b, 0)], to: [b.target.x, b.target.y, ballHeightAt(b, b.T)], T: b.T, vz0: b.vz0, g: GRAVITY });
const seedFor = (b) => seedOf(b.releaseT || 0, b.from ? b.from.x : 0, b.from ? b.from.y : 0, b.target ? b.target.x : 0, b.target ? b.target.y : 0, b.T || 0);

function styleFor(s, b, lag) {
  const miss = b.aim && b.target ? Math.hypot(b.aim.x - b.target.x, b.aim.y - b.target.y) : 0;
  const w = s.weather && s.weather.wind;
  return throwStyle(b.type, { rough: roughness(b.error && b.error.parts, miss), seed: seedFor(b), wind: w ? [w.x || 0, w.y || 0] : null, flip: !!(s.byId && isFlip(s)), pre: Math.min(0.05, lag * 0.6) });
}

// A plain hold for a body with no socket.
function plainPose(f, eyes, carried) {
  const c = Math.cos(f), s = Math.sin(f);
  if (eyes) return poseOf([c * 0.68 - s * 0.56, s * 0.68 + c * 0.56, 0.42], [-c * 0.3 + s * 0.5, -s * 0.3 - c * 0.5, 1]);
  return poseOf([c, s, carried ? 0.62 : 0.95], [s * 0.8 - c * 0.6, -c * 0.8 - s * 0.6, 0.6]);
}

// The view as plain numbers.
export function viewOf(camera, pxH = 720) {
  const e = camera.matrixWorld.elements, p = camera.position;
  const half = Math.tan(((camera.fov || 60) * Math.PI) / 360);
  return { at: [p.x, p.y, p.z], ...viewFrame([-e[8], -e[9], -e[10]]), half, perYard: pxH / (2 * half), pxH };
}

// The motion without any drawing.
// step(f, d, view) -> { at, pose, size, stage, flying, snapping, rate,
//   smear, vel, far, eyes, grip, dirt, trail } or null when hidden.
// f: the frame. d: what core.update(f) returned. view: viewOf().
export function createBallMotion({ eyesBall = 0.78 } = {}) {
  const settle = createSettle(), take = createTake(), aim = createAim();
  let now = 0, last = null, play = null, clockWas = 0, preWas = false, tapeWas = false, stepWas = 1 / 60;
  let spot = null, snap = null, shot = null, fall = null, loose = null, spike = null;
  let hold = { flip: false, roll: 0, ref: null, face: Math.PI / 2 };
  let fromEyes = false, dirt = 0;

  const reset = () => { settle.cancel(); take.cancel(); aim.reset(); snap = shot = fall = loose = spike = null; };

  function step(f, d, view) {
    const { play: s, ctx, info, holder, lead } = d, b = s.ball;
    if (!b) return hide();
    const id = s.offense || s, tape = !!d.tape;
    // (A staged spike copies the state before it, tail and all.)
    const staged = !tape && !!ctx.replay && !s.result && !s.throwInfo && !!s.qb;
    const tail = staged && !hasArc(b) ? null : s.incompleteTail || null;
    const deadFor = ctx.replay ? 0 : ctx.deadFor || 0;
    const clock = (s.t || 0) + (d.loose ? deadFor : lead);
    const same = play === id;
    const jump = clock - clockWas;
    const pre = s.phase === "presnap";
    const moved = pre ? 0 : preWas ? clock : jump;
    const other = !same || !!d.rewound || (tape !== tapeWas && !(tapeWas && d.loose)) || moved < -0.05;
    const broken = other || moved > 0.3;
    const fresh = broken || d.cut || !last;
    let dt = broken ? 0 : d.dt || 0;
    if (!broken && !dt && tape && d.shift > 0) dt = Math.min(0.25, d.shift);
    if (broken) {
      // A stalled frame partway through a throw keeps that throw's path.
      const keep = !other && shot && shot.path && b.state === "air" ? shot : null;
      reset();
      if (keep) shot = keep;
      else { dirt = 0; fromEyes = false; }
    }
    else if (fresh) { settle.cancel(); take.cancel(); }
    if (dt > 1e-5) stepWas = dt;
    now += dt;
    play = id; clockWas = clock; preWas = pre; tapeWas = tape;

    const scale = f.scale || 1, ballK = f.ballScale || scale;
    const full = LENGTH * ballK;
    const eyesId = f.eyes === undefined || f.eyes === null ? null : f.eyes;
    const who = holder ? holder.id : null;
    const hi = holder ? info.get(who) || null : null;
    const inEyes = eyesId !== null && who === eyesId;
    const qb = s.qb;
    const item = (k) => d.list.find((it) => it.p.id === k) || null;
    const man = (k) => (d.men ? d.men.find((m) => m.id === k) : null) || null;
    const gripOf = (k, h) => { if (!h || !h.ballPose) return 0; const m = man(k); return m && m.grip ? clamp(m.grip.on) : 1; };
    const velOf = (k) => { const it = item(k); if (!it) return [0, 0, 0]; if (it.v) return [it.v[0], it.v[1], 0]; return d.loose ? [0, 0, 0] : [it.p.vx || 0, it.p.vy || 0, 0]; };
    const away = (p) => gapOf(p, view.at);
    // Far balls keep a few more pixels than true perspective leaves them.
    const readable = (size, p, eyes) => floorSize(size, away(p), view.perYard, view.pxH * (eyes ? 0.022 : 0.012), eyes ? 1.9 : 1.3);

    if (s.phase === "presnap") {
      spot = centerSpot(s, info.get("o_C"), ctx.huddle);
      if (last && last.stage !== "spot" && last.stage !== "set") { reset(); dirt = 0; }
      snap = shot = fall = loose = spike = null;
    } else if (!spot || broken) spot = { x: s.ballX, y: s.los - 0.055, z: 0.15, spotted: false };

    const r = s.result;
    const hiddenQb = !hi && eyesId !== null && !!qb && who === qb.id && eyesId === qb.id && (staged || !f.coach);
    const sn = snapBall(s, spot, hi ? hi.ball : hiddenQb ? view.at : null, lead, { huddle: !!ctx.huddle, qbHeld: holder === qb });
    const el = Math.max(0, (s.t || 0) + lead);

    let out = null, entry = null, stage = "", taking = null;
    const o = { flying: false, snapping: false, rate: 0, vel: null, far: 0, eyes: 0, grip: 0, trail: null };

    if (b.state === "held") fromEyes = inEyes;

    // ------------------------------------------------------------ before
    if (sn && sn.kind !== "snap") {
      stage = sn.kind;
      const pose = sn.kind === "spot" ? FLAT : SET;
      out = { at: [sn.x, sn.y, Math.max(sn.z, restHeight(pose.nose, full))], pose, size: full };
      o.grip = sn.kind === "set" ? 0.5 : 0;
      entry = { over: 0.25 };
    }
    // -------------------------------------------------------------- snap
    else if (hiddenQb && s.phase === "live" && b.state === "held" && !s.carrier && el < (staged ? 0.16 : HIDDEN_SNAP)) {
      stage = "snap";
      if (!snap) snap = { hidden: true, from: last && !broken ? last.at : [spot.x, spot.y, spot.z], pose: last && !broken ? last.pose : SET, size: full };
      const T = staged ? 0.16 : HIDDEN_SNAP, k = el / T;
      // Up out of the center's hands, into the lower middle of the
      // picture, then down and out under it.
      const D = 0.75, low = view.half * D;
      const end = along(along(along(view.at, view.f, D), view.u, -low * 1.45), view.r, 0.04);
      const top = along(along(view.at, view.f, Math.max(D + 0.35, Math.min(1.4, gapOf(snap.from, view.at) * 0.75))), view.u, -view.half * 0.75);
      const e = k * (0.8 + 0.2 * k), w = 1 - e;
      const at = [0, 1, 2].map((i) => w * w * snap.from[i] + 2 * w * e * top[i] + e * e * end[i]);
      const tan = unit([0, 1, 2].map((i) => w * (top[i] - snap.from[i]) + e * (end[i] - top[i])));
      // Tips up over its far end, laces riding on top.
      const nose = swing(snap.pose.nose, unit([view.f[0] * 0.5, view.f[1] * 0.5, 0.85]), smooth(k / 0.9));
      const p = { nose, lace: turn(carry(snap.pose.lace, snap.pose.nose, nose), nose, spinSign() * 1.2 * k) };
      out = { at, pose: p, size: snap.size + (LENGTH * ballK * 0.6 * eyesBall * 1.3 - snap.size) * smooth(k) };
      o.snapping = true; o.vel = tan.map((x) => (x * gapOf(snap.from, end)) / T); o.rate = spinSign() * 1.2 / T;
      o.eyes = smooth(k);
    } else if (sn && hi) {
      stage = "snap";
      const { k, T, under } = sn;
      const anchor = [qb.x + (qb.vx || 0) * lead, qb.y + (qb.vy || 0) * lead, 0];
      const g = gripOf(who, hi);
      const hands = hi.hands ? midOf(hi) : hi.ball;
      const target = mix(hands, hi.ball, smooth(g));
      if (!snap || snap.hidden) {
        const seen = last && !broken && (last.stage === "set" || last.stage === "spot");
        snap = { from: seen ? last.at : [spot.x, spot.y, spot.z], pose: seen ? last.pose : SET, size: seen ? last.size : full, flip: null };
        aim.reset();
        // Aim near the middle of him until the hands have come together.
        const rel = sub(target, anchor);
        aim.step(under ? rel : [rel[0] * 0.5, rel[1], rel[2]], 0, 0);
      }
      const to = along(anchor, aim.step(sub(target, anchor), k, dt, under), 1);
      const own = inEyes && !under;
      const chest = own ? along([anchor[0], anchor[1], Math.max(1.2, view.at[2] - 0.36)], unit([snap.from[0] - anchor[0], snap.from[1] - anchor[1], 0], [0, 1, 0]), 0.5) : null;
      const at = own ? eyesSnapPoint(snap.from, chest, to, k, T, GRAVITY) : snapPoint(snap.from, to, k, T, under, GRAVITY);
      const vel = snapVel(snap.from, chest || to, k, T, under);
      // The end that was behind leads it back.
      const back = unit([-vel[0], -vel[1], -vel[2]], [0, 1, 0]);
      let pose;
      if (under) pose = blendPose(snap.pose, poseOf([back[0], back[1], 0.5], UP), smooth(k));
      else {
        const wob = 0.07 * Math.sin(Math.PI * k), ph = el * 22;
        const side = square(back, [1, 0, 0]), up = square(back, UP);
        const n = unit(along(along(back, side, wob * Math.cos(ph)), up, wob * Math.sin(ph)));
        const lifted = blendPose(snap.pose, { nose: n, lace: carry(snap.pose.lace, snap.pose.nose, n) }, smooth(el / 0.1));
        const W = 5 * Math.PI * 2;
        pose = { nose: lifted.nose, lace: turn(lifted.lace, lifted.nose, spinSign() * W * (el - 0.03 * (1 - Math.exp(-el / 0.03)))) };
        o.rate = spinSign() * W * (1 - Math.exp(-el / 0.03));
      }
      // Coming into the hands the nose starts round to how it is held.
      if (hi.ballPose && g > 0 && !under && !own) {
        if (snap.flip === null && g > 0.9) snap.flip = dot(pose.nose, hi.ballPose.nose) < 0;
        if (snap.flip !== null) {
          const want = snap.flip ? flipped(hi.ballPose) : hi.ballPose;
          const nose = blendPose(pose, want, smooth((k - 0.7) / 0.3) * 0.4).nose;
          pose = { nose, lace: carry(pose.lace, pose.nose, nose) };
        }
      }
      const held = hi.ballSize || full * 0.72;
      // Coming at the eye it keeps its size until it is close.
      const size = own ? held + (eyesSize(held, snap.size, away(at), clamp(away(to), 0.35, 0.9), 0.95) - held) * (1 - smooth((k - 0.9) / 0.1)) : snap.size * Math.pow(held / snap.size, 0.5 * k + 0.5 * smooth(k));
      out = { at, pose, size };
      o.snapping = true; o.vel = own ? eyesSnapVel(snap.from, chest, to, k, T, GRAVITY) : vel; o.grip = smooth((k - 0.85) / 0.15); o.eyes = inEyes ? smooth((k - 0.5) / 0.5) : 0;
    }
    // -------------------------------------------------------------- loose
    else if (b.state === "dead") {
      if ((r && r.kind !== "incomplete") || !(Math.abs(b.x) < 500 && Math.abs(b.y) < 500)) return hide();
      const src = tail || b;
      if (hasArc(src)) {
        // Without a tail the whistle is when the live state stopped.
        const missT = tail ? tail.missT : tape && f.state && Number.isFinite(f.state.t) ? f.state.t : s.t;
        const since = tail
          ? tail.active ? Math.max(0, tail.elapsed + lead) : ctx.replay ? Math.max(0, (s.t ?? tail.missTapeT) + lead - tail.missTapeT) : tail.duration + deadFor
          : tape ? Math.max(0, s.t + lead - missT) : deadFor;
        const key = seedFor(src);
        if (!fall || fall.key !== key) {
          const ball = hasArc(b) ? b : src;
          const arc = arcOf(ball), why = tail ? tail.why || "" : (r && r.why) || "";
          const hit = clamp(missT - src.releaseT, 0, src.T);
          const flip = !!(s.byId && isFlip(s)), lag = flip ? 0 : releaseLag(src);
          const mine = shot && shot.id === src.releaseT ? shot : null;
          const st = mine ? mine.st : styleFor(s, ball, lag);
          const phase = mine ? mine.phase : 0;
          const v = arc.vel(hit), start = [src.x, src.y, Math.max(0.12, src.z || 0)];
          const ref = deadBall({ ball: src, result: { why }, t: missT }, 6);
          const size = LENGTH * (eyesId !== null ? scale * 1.25 : ballK);
          const p0 = flightPose(st, v, Math.max(0, hit - lag), src.T - lag, phase);
          const knock = isKnock(why);
          const run = looseRun({ at: start, vel: v, why, from: p0, rate: rateAt(st, 1), size, seed: key ^ 0x51ed, g: GRAVITY, toward: [ref.x, ref.y], slack: knock ? 2 : 2.5, bounds: BOUNDS, hang: 0.9 });
          fall = { key, run, st, arc, hit, lag, span: src.T - lag, phase, size, gap: null, knock, why, s0: size };
          if (last && !fresh && last.stage === "fly") {
            // Carry on from where it was drawn. Untouched, it keeps its
            // pace and its spin through the whistle.
            const t0 = knock ? since - dt : since;
            const came = knock ? last.at : along(last.at, last.vel || v, dt);
            const gap = sub(came, run.at(Math.max(0, t0)).at);
            if (length(gap) < 3) {
              fall.gap = gap; fall.s0 = last.size; fall.t0 = t0;
              // Growing back after a drop is spread out so it does not pulse.
              fall.ease = knock && last.size < size ? 0.7 : 0.3;
              if (!knock) {
                const q = flightPose(st, arc.vel(hit + since), Math.max(0, hit - lag) + since, src.T - lag, phase);
                const p = endToward(last.pose, q.nose), spin = (p === last.pose ? 1 : -1) * last.rate * dt;
                fall.phase = phase + angleAbout(q.lace, carry(p.lace, p.nose, q.nose), q.nose) + spin;
                fall.smooth = angleBetween(p.nose, q.nose) < 0.25;
              }
            }
          }
        }
        const q = fall.run.at(since), age = since - (fall.t0 || 0);
        let at = q.at, pose = q.pose;
        const falling = !q.loose && !fall.knock;
        if (falling) {
          pose = flightPose(fall.st, fall.arc.vel(fall.hit + since), Math.max(0, fall.hit - fall.lag) + since, fall.span, fall.phase);
          o.rate = rateAt(fall.st, 1);
        }
        let size = readable(fall.size, at, eyesId !== null);
        if (fall.gap) {
          at = along(at, melt(fall.gap, age, fall.knock ? 0.5 : 0.6), 1);
          size = fall.s0 + (size - fall.s0) * smooth(age / fall.ease);
        }
        at = [at[0], at[1], Math.max(at[2], restHeight(pose.nose, size))];
        stage = falling ? "fall" : "loose";
        out = { at, pose, size };
        o.vel = q.vel;
        o.far = 1 - 0.6 * smooth((since - fall.run.lands) / 1.0);
        if (q.landed) dirt = Math.max(dirt, 0.5 * smooth((since - fall.run.lands) / 0.6));
        if (!(falling && fall.smooth)) entry = { over: 0.1, place: false };
        if (stage === "fall") {
          const st = fall.st, speed = length(q.vel), back = Math.min(st.trail, 2.6 / Math.max(speed, 1));
          const strength = st.strength * (1 - smooth(since / Math.max(0.05, fall.run.lands)));
          if (back > 0.005 && strength > 0.02) {
            const inside = (0.2 * out.size) / Math.max(speed, 1), off = sub(at, q.at);
            const arc = fall.arc, hit = fall.hit, run = fall.run, lead0 = sub(run.at(0).at, arc.at(hit));
            const behind = (tt) => (tt >= 0 ? run.at(tt).at : along(arc.at(Math.max(0, hit + tt)), lead0, 1));
            o.trail = { at: (k) => along(behind(since - inside - back * (1 - k)), off, 1), strength, tint: TINTS[st.kind] || 0xffffff };
          }
        }
      } else if (spike || (staged && (s.t || 0) < 1.5 && b.z < 0.6)) {
        // A spike comes back up off the turf.
        if (!spike) spike = { t0: s.t - 0.16, from: [b.x, b.y - 0.4, 1.4], to: [b.x, b.y, 0.12], run: null, size: LENGTH * scale };
        if (!spike.run) {
          const dir = unit([spike.to[0] - spike.from[0], spike.to[1] - spike.from[1], 0]);
          spike.run = looseRun({ at: [spike.to[0], spike.to[1], 0.2], vel: [dir[0] * 2.2, dir[1] * 2.2, -9], why: "spike", from: poseOf([dir[0] * 0.5, dir[1] * 0.5, -0.85], UP), size: spike.size, seed: seedOf(b.x, b.y), g: GRAVITY });
          spike.t1 = s.t;
        }
        const since = Math.max(0, s.t - spike.t1) + (d.loose ? deadFor : 0);
        const q = spike.run.at(since);
        stage = "loose";
        out = { at: q.at, pose: q.pose, size: spike.size };
        o.vel = q.vel; o.far = 0.5;
        entry = { over: 0.06 };
      } else {
        const q = deadBall(s, deadFor);
        stage = "rest";
        out = { at: [q.x, q.y, Math.max(q.z, restHeight(FLAT.nose, full))], pose: FLAT, size: full };
        entry = { over: 0.2 };
      }
    }
    // ------------------------------------------------------------- flight
    else if (b.state === "air") {
      if (!hasArc(b) && (!Number.isFinite(b.x) || !Number.isFinite(b.y))) return hide();
      if (!hasArc(b) && !staged) {
        stage = "air";
        out = { at: [b.x, b.y, Math.max(0.12, b.z || 0)], pose: plainPose(holder && Number.isFinite(holder.facing) ? holder.facing : Math.PI / 2, inEyes, false), size: full };
      } else if (!hasArc(b)) {
        // A spike: driven straight down out of the hand.
        stage = "spike";
        if (!spike || spike.run) {
          const seen = last && !fresh;
          const from = seen ? last.at : eyesId !== null ? along(along(along(view.at, view.f, 0.55), view.u, -0.3), view.r, 0.25) : [b.x, b.y, Math.max(1.2, b.z || 0)];
          const k0 = clamp((1.25 - (b.z ?? 1.25)) / 1.11);
          spike = { t0: (s.t || 0) - k0 * 0.16, from, pose: seen ? last.pose : poseOf([0, 0.3, -1], UP), s0: seen ? last.size : LENGTH * 0.6 * eyesBall, size: LENGTH * scale, to: [s.ballX + 0.3, qb.y + 0.92, 0.14], run: null };
        }
        const k = clamp(((s.t || 0) + lead - spike.t0) / 0.16);
        const at = mix(spike.from, spike.to, k);
        const v = sub(spike.to, spike.from).map((x) => x / 0.16);
        const down = poseOf(unit([v[0] * 0.6, v[1] * 0.6, v[2]]), UP);
        const p = blendPose(endToward(spike.pose, down.nose), down, smooth(k / 0.5), spinSign() * 5 * k);
        out = { at, pose: p, size: spike.s0 + (spike.size - spike.s0) * smooth(k) };
        o.vel = v; o.rate = spinSign() * 30; o.far = 0.5;
      } else {
        o.flying = true;
        const since = clamp(s.t - b.releaseT + lead, 0, b.T);
        const passer = s.throwInfo && qb ? info.get(qb.id) || null : null;
        const flip = !!(s.byId && isFlip(s));
        if (!shot || shot.id !== b.releaseT) {
          const lag = passer && !flip ? releaseLag(b) : 0;
          const seen = !fresh && last.stage.startsWith("hold") && since < lag + 0.1;
          const st = styleFor(s, b, seen ? lag : 0);
          // Joined partway through a throw from his own eyes.
          if (!seen && passer && eyesId === qb.id) fromEyes = true;
          const s0 = seen ? last.size : fromEyes ? LENGTH * 0.6 * eyesBall : full * 0.72;
          shot = { id: b.releaseT, arc: arcOf(b), lag, st, seen, phase: 0, path: null, s0, grip: since - dt, gripAt: seen ? last.at : null, wind: seen ? createWindup(last.pose) : null, bend: [0, 0, 0], eyes: fromEyes, from: seen ? last.pose : null, bent: null, wound: false };
          if (!seen) shot.path = drawnPath(shot.arc, { lag });
          settle.cancel();
        }
        const { arc, lag, st } = shot, span = b.T - lag;
        const eyesThrow = shot.eyes && eyesId !== null && Math.hypot(view.at[0] - b.from.x, view.at[1] - b.from.y) < 4;
        const hand = passer ? passer.ball : shot.gripAt;
        const v0 = arc.vel(0), steady0 = steadyPose(st, v0, 0, span);
        const t = since - lag;
        if (!shot.path && since < lag && hand) {
          stage = "wind";
          shot.wound = true; shot.grip = since; shot.gripAt = hand;
          const u = clamp(since / Math.max(1e-3, lag));
          // Follows the hand first, then comes round onto the line.
          // Too short a wind-up finishes turning just out of the hand.
          const share = clamp(lag / 0.09, 0.5, 1);
          const w = shot.wind.step(passer && passer.ballPose ? passer.ballPose : shot.from, steady0, share * (0.4 * u + 0.6 * smooth(u)), dt);
          shot.unfinished = share < 1;
          shot.phase = w.phase;
          out = { at: hand, pose: { nose: w.pose.nose, lace: turn(w.pose.lace, w.pose.nose, rollAt(st, t)) }, size: shot.s0 };
          o.rate = rateAt(st, t); o.grip = 1; o.eyes = eyesThrow ? 1 : 0;
        } else {
          stage = "fly";
          if (!shot.path) {
            if (!shot.wound) {
              const p = endToward(shot.from, steady0.nose);
              shot.phase = angleAbout(steady0.lace, carry(p.lace, p.nose, steady0.nose), steady0.nose);
            }
            let from = shot.gripAt;
            if (hand && lag > 0 && since > shot.grip) from = mix(shot.gripAt, hand, clamp((lag - shot.grip) / (since - shot.grip)));
            const off = sub(from, arc.at(0));
            const keep = length(off) > (eyesThrow ? 5 : 2.5 * scale) ? [0, 0, 0] : off;
            shot.path = drawnPath(arc, { lag, offset: keep, over: span * (eyesThrow ? 0.6 : 0.8) });
            if (!shot.wound || shot.unfinished) entry = { over: Math.min(shot.wound ? 0.08 : 0.14, 0.6 * span), place: false };
          }
          const bent = !eyesThrow && !flip ? catchBent(s) : null;
          shot.bent = bent ? [bent.dx, bent.dy] : null;
          const left = b.T - since, over = Math.min(0.22, span * 0.5);
          const base = (tt) => {
            const p = shot.path.at(tt);
            if (shot.bent) { const k = clamp((tt - lag) / span); p[0] += shot.bent[0] * k; p[1] += shot.bent[1] * k; }
            return p;
          };
          // Into the hands reaching for it, whatever comes of it.
          const tid = b.targetId || (s.throwInfo && s.throwInfo.targetId);
          const thrownAway = !!(b.throwaway || (s.throwInfo && s.throwInfo.throwaway));
          const rh = tid && !thrownAway ? info.get(tid) : null;
          const end = base(b.T);
          const velIt = (it) => (it.v ? [it.v[0], it.v[1], 0] : d.loose ? [0, 0, 0] : [it.p.vx || 0, it.p.vy || 0, 0]);
          const offEnd = (it, w, k) => Math.hypot(it.x + w[0] * left * k - end[0], it.y + w[1] * left * k - end[1]);
          if (left < over + 0.05 && tid && !thrownAway) {
            const toward = (h, w, k) => { const c = midOf(h); return reachBend(sub([c[0] + w[0] * left * k, c[1] + w[1] * left * k, c[2]], end), 0.6 * scale); };
            const it = rh && rh.hands ? item(tid) : null, m = it && man(tid);
            let want = [0, 0, 0], mine = 3;
            if (it && (rh.kind === "catch" || (m && m.intent && String(m.intent.key || "").endsWith(":catch")) || gapOf(rh.hands[0], rh.hands[1]) < 0.4 * scale)) {
              const w = velIt(it);
              want = toward(rh, w, 1); mine = offEnd(it, w, 1) / scale;
            }
            // A defender in the way, whom the viewer can see, takes a share.
            let his = 1.4, rival = null, rw = null;
            for (const c of d.list) {
              if (c.p.side !== "D" || !Number.isFinite(c.x) || (c.p.rush && c.p.rush.phase !== "dropped")) continue;
              const w = velIt(c), far = offEnd(c, w, 0.6) / scale;
              if (far < his && !(ctx.unseen && ctx.unseen(c.p))) { his = far; rival = c; rw = w; }
            }
            if (rival) {
              const dh = info.get(rival.p.id), dm = man(rival.p.id);
              const up = dh && dh.hands && ((dm && dm.reach && dm.reach.on) || gapOf(dh.hands[0], dh.hands[1]) < 0.4 * scale);
              want = mix(want, up ? toward(dh, rw, 0.8) : [0, 0, 0], contestShare(mine, his));
            }
            shot.bend = shot.aiming ? mix(shot.bend, want, 1 - Math.exp(-dt * 28)) : want;
            shot.aiming = true;
          }
          const path = (tt) => { const p = along(base(tt), shot.bend, bendShare(b.T - tt, over)); p[2] = Math.max(0.12, p[2]); return p; };
          shot.end = path(b.T); shot.left = left;
          const at = path(since);
          const v = shot.path.vel(since);
          // The nose keeps mostly to the arc, so leaving from off to one
          // side of it does not swing the ball about.
          const heading = mix(arc.vel(shot.path.arcTime(since)), v, 0.3);
          const tt = Math.max(0, t);
          // Size. It comes down to held size only where someone can take it.
          const s1 = rh && rh.ballSize ? rh.ballSize : (eyesThrow ? LENGTH * scale : full) * 0.72;
          if (left < over + 0.1) {
            let near = 9;
            for (const it of d.list) if (it.p !== qb && Number.isFinite(it.x)) near = Math.min(near, offEnd(it, velIt(it), 1));
            const want = tid && !thrownAway ? 1 - smooth((near / scale - 1.6) / 0.8) : 0;
            shot.taken = shot.taken === undefined ? want : shot.taken + (want - shot.taken) * (1 - Math.exp(-dt * 20));
          }
          const taken = shot.taken === undefined ? 1 : shot.taken;
          let size;
          if (eyesThrow) {
            const top = Math.max(shot.s0, LENGTH * Math.max(ballK, 1.5 * scale));
            const d0 = away(at);
            size = shot.s0 + (readable(eyesSize(shot.s0, top, d0), at, true) - shot.s0);
            // Far off it stays readable; the catch takes up the rest.
            const keep = 1 - taken * (1 - clamp((d0 - 5) / 15) * 0.75);
            const down = 1 - smooth(1 - left / Math.min(0.2, span * 0.6));
            const low = shot.s0 + (s1 - shot.s0) * smooth(tt / Math.min(span, 0.35)) * smooth(span / 0.5);
            size = low + (size - low) * (keep + (1 - keep) * down);
          } else {
            // A true-size ball is a speck from far off.
            const fly = Math.max(full, LENGTH * scale * (1 + 0.3 * smooth((away(at) - 10) / 20)));
            const top = readable(fly, at, false);
            const g = growShare(tt, span);
            // Seen small, it keeps more of its size into the hands.
            const seenPx = (top * view.perYard) / Math.max(1, away(at));
            const keep = 0.7 * (1 - smooth((seenPx / view.pxH - 0.012) / 0.02));
            const low = tt < span / 2 ? shot.s0 : s1 + (Math.max(top, s1) - s1) * Math.max(keep, 1 - taken) * smooth((tt - span / 2) / (span / 2));
            size = low + (Math.max(top, low) - low) * g;
          }
          out = { at, pose: flightPose(st, heading, tt, span, shot.phase), size };
          o.rate = rateAt(st, tt); o.vel = v;
          o.far = smooth(tt / 0.15);
          o.eyes = eyesThrow ? 1 - smooth(tt / 0.1) : 0;
          o.grip = 1 - smooth(tt / 0.05);
          const speed = length(v), inside = (0.2 * size) / Math.max(speed, 1);
          const back = Math.min(st.trail, 2.6 / Math.max(speed, 1), tt - inside);
          const strength = st.strength * smooth(tt / 0.16) * smooth(left / 0.1);
          if (back > 0.005 && strength > 0.02) o.trail = { at: (k) => path(since - inside - back * (1 - k)), strength, tint: TINTS[st.kind] || 0xffffff };
        }
      }
    }
    // --------------------------------------------------------------- held
    else if (hi) {
      if (inEyes && s.phase === "dead" && r && (r.kind === "sack" || r.kind === "scramble")) return hide();
      stage = `hold:${who}`;
      const carried = b.state === "carried";
      const changed = !fresh && last.stage !== stage;
      const face = Number.isFinite(holder.facing) ? holder.facing : Math.PI / 2;
      if (fresh || changed || inEyes) hold.face = face;
      else hold.face += Math.atan2(Math.sin(face - hold.face), Math.cos(face - hold.face)) * (1 - Math.exp(-16 * dt));
      const sock = hi.ballPose ? poseOf(hi.ballPose.nose, hi.ballPose.lace) : plainPose(hold.face, inEyes, carried);
      const hv = velOf(who);
      const caught = changed && (last.stage === "fly" || last.stage === "snap");
      if (fresh || changed) {
        take.cancel();
        hold.flip = changed && dot(last.pose.nose, sock.nose) < 0;
        hold.roll = 0;
        if (caught) {
          const quick = last.stage === "snap";
          take.start(now - dt, last.pose, last.rate, quick ? { over: 0.18, wait: 0, keep: inEyes ? 0.6 : 1 } : { over: 0.22, wait: 0.05, keep: inEyes ? 0.6 : 1 });
        }
      } else if (hold.ref && !take.active) {
        const cur = hold.flip ? -dot(sock.nose, hold.ref) : dot(sock.nose, hold.ref);
        if (cur < -0.4) { hold.flip = !hold.flip; hold.roll = -hold.roll; }
      }
      let pose;
      if (take.active) {
        taking = take.apply(now, sock);
        hold.flip = taking.flip; hold.roll = taking.roll; pose = taking.pose;
        hold.ref = pose.nose;
      } else {
        if (hold.roll) {
          // Worked back round in the hands over the next second or so.
          hold.roll *= Math.exp(-dt * (inEyes ? 7 : carried ? 1.5 : 3.5));
          if (Math.abs(hold.roll) < 1e-3) hold.roll = 0;
        }
        const to = hold.flip ? flipped(sock) : sock;
        hold.ref = to.nose;
        pose = hold.roll ? { nose: to.nose, lace: turn(to.lace, to.nose, hold.roll) } : to;
      }
      // A body with no socket holds it a touch lower in first person.
      out = { at: inEyes && !hi.ballPose ? [hi.ball[0], hi.ball[1], hi.ball[2] - 0.025] : hi.ball, pose, size: hi.ballSize || full * 0.72 };
      o.grip = 1; o.eyes = inEyes ? 1 : 0; o.vel = hv;
      if (changed) {
        const g = gapOf(last.at, out.at);
        if (last.stage === "fly") {
          // It met him partway through the frame, at the end of its flight.
          const met = shot && shot.end && shot.left <= dt + 0.02 && gapOf(last.at, shot.end) < 1.5;
          const from = met ? shot.end : last.at, gap = gapOf(from, out.at);
          entry = { over: clamp(0.1 + gap * 0.12, 0.11, 0.2), sizeOver: 0.3, vel: sub(last.vel || [0, 0, 0], hv), give: 0.08 * scale, place: gap < 3.5, hv };
          if (met) { entry.from = from; entry.ago = clamp(dt - shot.left, 0, dt); }
        }
        else if (last.stage === "snap") entry = { over: 0.12, vel: sub(last.vel || [0, 0, 0], hv), give: (inEyes ? 0.025 : 0.06) * scale, place: g < 3, hv };
        else entry = { over: clamp(0.14 + g / 6, 0.16, 0.3), place: g < 3, hv };
      } else if (!fresh && inEyes !== last.inEyes && angleBetween(out.pose.nose, endToward(last.pose, out.pose.nose).nose) > 0.2) entry = { over: 0.14, place: false };

      // Stripped: knocked out, it drops and is gathered in off the turf.
      const stripped = s.phase === "dead" && r && r.fumble && !ctx.replay && !inEyes;
      if (stripped && !loose && !fresh && deadFor < 0.2) {
        const c = hi.chest || [holder.x, holder.y, 1];
        const dir = turn(unit([out.at[0] - c[0], out.at[1] - c[1], 0], [0, 1, 0]), UP, seedOf(s.t, last.at[0]) % 2 ? 0.5 : -0.5);
        loose = { run: createStrip(last.at, dir, last.pose, out.at, GRAVITY), t0: deadFor - dt };
      }
      if (loose && stripped && deadFor - loose.t0 < STRIP) {
        const q = loose.run.at(deadFor - loose.t0, out.at, out.size, scale);
        stage = "fumble";
        let qp = q.pose;
        if (q.share > 0) {
          // Whichever end is nearer goes into the grip.
          if (loose.flip === undefined) loose.flip = dot(qp.nose, pose.nose) < 0;
          qp = blendPose(loose.flip ? flipped(qp) : qp, pose, q.share);
        }
        out = { at: q.at, pose: qp, size: out.size };
        o.grip = q.share; o.far = 0.6 * (1 - q.share);
        if (q.landed) dirt = 0.4;
        entry = taking = null; settle.cancel(); take.cancel();
      }
    }
    if (!out) return hide();

    // ------------------------------------------------------------ settle
    if (!fresh && stage !== last.stage) {
      settle.cancel();
      if (entry) {
        const hv = entry.hv || [0, 0, 0], ago = entry.ago ?? dt;
        const was = { ...out, at: along(out.at, hv, -ago) };
        settle.start(now - ago, entry.from ? { ...last, at: entry.from } : last, was, entry);
      }
    } else if (!fresh && entry && entry.place === false && stage.startsWith("hold")) settle.start(now - dt, last, out, entry);
    let shown = settle.apply(now, out);
    if (taking) shown = { ...shown, pose: taking.pose };
    if (shown.at[2] < 0.5 && !inEyes) shown = { ...shown, at: [shown.at[0], shown.at[1], Math.max(shown.at[2], Math.min(out.at[2], restHeight(shown.pose.nose, shown.size)))] };

    let smear = o.rate ? blurFor(o.rate, dt > 1e-5 ? dt : stepWas) : 0;
    if (o.rate && last && last.smear && last.stage === stage) smear = dt > 1e-5 ? last.smear + (smear - last.smear) * 0.5 : last.smear;
    if (settle.active && stage === "fly") o.trail = null;
    last = { stage, at: shown.at, pose: shown.pose, size: shown.size, rate: o.rate, vel: o.vel, smear, inEyes };
    return { ...o, at: shown.at, pose: poseOf(shown.pose.nose, shown.pose.lace), size: shown.size, stage, smear, dirt, dt };
  }

  function hide() {
    last = null; settle.cancel(); snap = null; loose = null;
    return null;
  }
  return { step };
}

// Makes the ball's maps and shape ahead of createAnimBall(), in slices.
export const loadAnimBall = () => loadBallLook({ progressed }).catch((err) => { console.warn("[anim] ball maps will be made later:", err); return null; });

// The drawn ball. core: the animation core, for its first-person size.
// data: what loadAnimBall() resolved to, or null.
export function createAnimBall(THREE, { light, aniso = 8, core = null, data = null }) {
  const look = createBallLook(THREE, { light, wx: weatherInputs(light), aniso, data });
  const motion = createBallMotion({ eyesBall: core && core.eyesBall ? core.eyesBall : 0.78 });
  const { group, mesh } = look;
  return {
    group, mesh, look,
    update(f, d, camera, pxH) {
      camera.updateMatrixWorld();
      const o = motion.step(f, d, viewOf(camera, pxH || 720));
      group.visible = !!o;
      if (!o) return null;
      if (mesh.parent) mesh.parent.userData.stage = o.stage;
      const by = o.grip > 0 && d.holder ? d.info.get(d.holder.id) : null;
      look.show({ at: o.at, pose: o.pose, size: o.size, smear: o.smear, vel: o.vel, dt: o.dt, camera, pxH: pxH || 720, far: o.far, eyes: o.eyes, grip: o.grip, dirt: o.dirt, hands: by && by.hands });
      if (o.trail) look.trail({ at: o.trail.at, size: o.size, camera, strength: o.trail.strength, tint: o.trail.tint });
      return { x: o.at[0], y: o.at[1], z: o.at[2], flying: o.flying, snapping: o.snapping };
    },
    setQuality(level) { if (look.setQuality) look.setQuality(level); },
    // For callers that know only how many players are drawn in full.
    setNear(n) { if (look.setQuality) look.setQuality(n >= 8 ? 0 : n >= 5 ? 1 : 2); },
    dispose() { look.dispose(); },
  };
}
