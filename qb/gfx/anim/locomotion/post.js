// The layers every selector shares: inertialization, orientation and stride
// warping, lean and foot locking.
import { clamp, smooth, damp, qmul, qmulinv, qaxis, qlog, decay, springIn, aimSpring, springNow, qexpV, qrotV, load3, decayIn, decayNow } from "./math.js";
import { createFollow, followIn, followNow, settleNow } from "./steady.js";
import { shapeUpper } from "./effort.js";
import { makePose, makeFK, forwardBones, forwardLegs, forwardBone, solveLegAt, rotateGlobal } from "./rig.js";
import { hypot2, hypot3, h2, put2, hypotNow } from "./hypot.js";

export const copyPose = (o, a) => { o.q.set(a.q); const p = o.p, r = a.p; p[0] = r[0]; p[1] = r[1]; p[2] = r[2]; o.c[0] = a.c[0]; o.c[1] = a.c[1]; return o; };
const tq = new Float64Array(4), tr = new Float64Array(4), tv = new Float64Array(3);
const S = (x = 0) => ({ x, v: 0 });

// ---- Inertialization. Offsets are kept as rotation vectors in each bone's
// parent frame and decayed with a critically damped spring.
const NI = 84 + 3;
export function createInertia() {
  return { X: new Float32Array(NI), V: new Float32Array(NI), live: 0, half: 0.1, fall: 1, prev: makePose(), out: makePose(), fresh: true };
}
// Velocity that carries an offset home is kept; outward velocity mostly is not.
const inward = (x, v) => (x * v < 0 ? Math.sign(v) * Math.min(Math.abs(v) * 0.7, Math.abs(x) * 10) : v * 0.15);
const d1 = new Float64Array(3), d2 = new Float64Array(3);
// Call after the target jumped. `target` is the new pose now, `before` the
// new source one step ago. An optional `target.fall` above 1 quickens the
// hips' descent alone.
export function transition(I, target, before, dt, half = 0.1) {
  if (I.fresh) return;
  const cur = I.out, prev = I.prev;
  const inv = 1 / Math.max(dt, 1 / 240);
  for (let i = 1; i < 27; i++) {
    const o = i * 4, k = i * 3;
    qmulinv(tr, 0, cur.q, o, target.q, o); qlog(I.X, k, tr, 0);
    qmulinv(tr, 0, cur.q, o, prev.q, o); qlog(d1, 0, tr, 0);
    qmulinv(tr, 0, target.q, o, before.q, o); qlog(d2, 0, tr, 0);
    for (let m = 0; m < 3; m++) {
      // Carry part of the outgoing momentum through the switch.
      I.V[k + m] = inward(I.X[k + m], clamp((d1[m] - d2[m]) * inv, -6, 6));
    }
  }
  for (let m = 0; m < 3; m++) {
    I.X[84 + m] = cur.p[m] - target.p[m];
    I.V[84 + m] = inward(I.X[84 + m], clamp(((cur.p[m] - prev.p[m]) - (target.p[m] - before.p[m])) * inv, -3, 3));
  }
  I.half = half; I.live = half * 7; I.fall = I.X[85] > 0 && target.fall > 1 ? target.fall : 1;
}
export function applyInertia(I, target, dt) {
  if (!I.fresh) {
    // The pose before last is free to take the new one.
    if (target !== I.prev && target !== I.out) { const t = I.prev; I.prev = I.out; I.out = t; } else copyPose(I.prev, I.out);
  }
  copyPose(I.out, target);
  if (I.fresh) { copyPose(I.prev, target); I.fresh = false; return I.out; }
  if (I.live > 0) {
    const q = I.out.q, y0 = 1.3863 / I.half, e0 = Math.exp(-y0 * dt), X = I.X, V = I.V;
    const y1 = y0 * I.fall, e1 = I.fall === 1 ? e0 : Math.exp(-y1 * dt);
    for (let i = 3; i < NI; i++) {
      const x = X[i], v = V[i], y = i === 85 ? y1 : y0, e = i === 85 ? e1 : e0, j = v + x * y;
      X[i] = e * (x + j * dt); V[i] = e * (v - j * y * dt);
    }
    for (let i = 1; i < 27; i++) { qexpV(tr, 0, load3(X, i * 3), 0); qmul(q, i * 4, tr, 0, q, i * 4); }
    limitKnee(q, 13 * 4); limitKnee(q, 23 * 4);
    I.out.p[0] += X[84]; I.out.p[1] += X[85]; I.out.p[2] += X[86];
    I.live -= dt;
  }
  return I.out;
}

// Offsets on thigh and shin decay independently, which can bend a knee
// backwards or fold it through itself between mismatched strides.
function limitKnee(q, o) {
  let a = 2 * Math.atan2(q[o], q[o + 3]);
  a -= 2 * Math.PI * Math.floor((a + 1.6) / (2 * Math.PI)); // unwrap over about -90..270 degrees
  const b = clamp(a, 0.05, 2.4);
  if (a !== b) { qaxis(tq, 0, 1, 0, 0, b - a); qmul(q, o, tq, 0, q, o); }
}

// ---- Body layers
const SPINE = [2, 3, 4], SPINE_W = [0.3, 0.35, 0.35];

export function createPost(rig) {
  return {
    rig, fk: makeFK(), pose: makePose(),
    sdx: S(), sdz: S(), keep: S(0.8), warp: S(), tiltX: S(), tiltZ: S(), sink: S(), splay: S(),
    drop: S(), fk2: makeFK(), age: 9, ease: 0,
    back: false, rx: 0, ry: 0,
    feet: createLockedFeet(),
  };
}
export const createLockedFeet = () => [0, 1].map(() => ({ on: false, grip: false, wx: 0, wy: 0, seen: false, o: new Float64Array(3), ov: new Float64Array(3), since: 1, half: 0.08, extra: 0, cl: 0,
      step: -1, dur: 0.25, sx: 0, sy: 0, sh: 0, lift: 0, qx: 0, qy: 0, qh: 0, vx: 0, vz: 0,
      ankle: createFollow(), knee: createFollow() }));

// Rig space (x left, y up, z fwd) <-> world (x, y, z up).
export const toWorldX = (a, x, z) => a.x + (z * a.cos - x * a.sin) * a.scale;
export const toWorldY = (a, x, z) => a.y + (z * a.sin + x * a.cos) * a.scale;

const tg = new Float64Array(6), fqs = [new Float64Array(4), new Float64Array(4)], R = new Float64Array(4), was = new Float64Array(12), aim = new Float64Array(4), keepQ = new Float64Array(12);

// Rig units the root moves on leaving a replay (`body.back`, set by
// core.js) for the legs to start over where he now stands.
const SET_DOWN = 0.1;

// a: the animator. its `ctl` holds what the selector asks of these layers.
export function postProcess(body, a, src, dt, opt) {
  const rig = body.rig, P = copyPose(body.pose, src), fk = body.fk, gq = fk.gq, gp = fk.gp;

  // Original feet, before any warping. With locking on they come from the
  // clip itself: a switch is crossed as one offset per foot, which can wait
  // for the foot to be in the air.
  forwardLegs(rig, P, fk);
  const SF = opt.lock && !sameLegs(P, a.raw) ? forwardLegs(rig, a.raw, body.fk2).gp : gp;
  const jumped = opt.lock && a.jump > 0 && body.feet[0].seen;
  body.age = (jumped ? 0 : body.age) + dt;
  // Feet whose history was dropped (a hidden stride set anew) start over.
  for (let s = 0; s < 2; s++) if (!body.feet[s].seen) body.feet[s].ankle.n = body.feet[s].knee.n = 0;
  // Out of a replay the root is set down elsewhere on the field. Knees and
  // ankles go with it at once, so that jump is never taken for speed.
  if (body.back && dt > 0) {
    body.back = false;
    if (hypot2(a.x - body.rx, a.y - body.ry) / a.scale > SET_DOWN) for (let s = 0; s < 2; s++) body.feet[s].ankle.n = body.feet[s].knee.n = 0;
  }
  body.rx = a.x; body.ry = a.y;
  for (let s = 0; s < 2; s++) {
    const o = rig.legs[s].ft;
    tg[s * 3] = SF[o * 3]; tg[s * 3 + 1] = SF[o * 3 + 1]; tg[s * 3 + 2] = SF[o * 3 + 2];
    for (let m = 0; m < 4; m++) fqs[s][m] = gq[o * 4 + m];
  }
  if (jumped && dt > 0 && a.prior) {
    // How the new clip moved each knee and ankle over the last step.
    for (let s = 0; s < 2; s++) for (let j = 0; j < 2; j++) for (let m = 0; m < 3; m++) was[s * 6 + j * 3 + m] = SF[(rig.legs[s].ca + j) * 3 + m];
    const B = forwardLegs(rig, a.prior, body.fk2).gp;
    for (let s = 0; s < 2; s++) for (let j = 0; j < 2; j++) for (let m = 0; m < 3; m++) was[s * 6 + j * 3 + m] = (was[s * 6 + j * 3 + m] - B[(rig.legs[s].ca + j) * 3 + m]) / dt;
  }

  springIn[2] = dt;
  // Orientation warp: hips and legs turn toward travel, chest stays.
  let warp = opt.warp ? a.ctl.warp : 0;
  if (a.steer && a.steer.live && !a.steer.given) {
    // Hips turn no faster in all than a body can: the warp gives way to the turn.
    const w0 = body.warp.x, most = (a.steer.flipT < 0.7 ? 12 : 14) * dt, turn = a.face.v * dt;
    aimSpring(warp, 0.09); springNow(body.warp); warp = body.warp.x;
    const dw = clamp(warp - w0, Math.min(0, -most - turn), Math.max(0, most - turn));
    if (dt > 0 && dw !== warp - w0) { warp = body.warp.x = w0 + dw; body.warp.v = dw / dt; }
  } else { aimSpring(warp, 0.09); springNow(body.warp); warp = body.warp.x; }
  aimSpring(opt.stride ? (a.ctl.stride - 1) * a.ctl.dirX * a.ctl.dirX : 0, 0.07); springNow(body.sdx); const sx = body.sdx.x;
  aimSpring(opt.stride ? (a.ctl.stride - 1) * a.ctl.dirZ * a.ctl.dirZ : 0, 0.07); springNow(body.sdz); const sz = body.sdz.x;
  aimSpring(a.ctl.keepChest, 0.1); springNow(body.keep); const stride = 1 + sx + sz, keep = body.keep.x;
  const E = a.effort && a.effort.live ? a.effort : null;
  if (E && !(dt > 0) && !body.feet[0].seen && opt.plant) { body.sink.x = a.ctl.sink; body.tiltX.x = E.tx; body.tiltZ.x = E.tz; }
  aimSpring(opt.plant ? a.ctl.sink : 0, 0.07); springNow(body.sink); const sink = body.sink.x;
  aimSpring(opt.plant ? a.ctl.splay : 0, 0.07); springNow(body.splay); const splay = body.splay.x;
  // Lean into acceleration, in rig space.
  const g = opt.lean ? a.ctl.lean : 0;
  let gx = clamp(a.accX * 0.028 * g, -0.27, 0.27), gz = clamp(a.accZ * 0.016 * g, -0.14, 0.14);
  if (E && opt.lean) {
    // Pedaling away, he keeps his chest over his toes.
    if (gz < 0) gz *= 1 - E.upright;
    gx = clamp(gx + E.tx, -0.36, 0.36); gz = clamp(gz + E.tz, -0.16, 0.22);
  }
  aimSpring(gx, 0.08); springNow(body.tiltX); const tx = body.tiltX.x;
  aimSpring(gz, 0.1); springNow(body.tiltZ); const tz = body.tiltZ.x;

  const c = Math.cos(warp), s_ = Math.sin(warp);
  // Stride warp along travel in the clip's own frame, then turn.
  let need = 0;
  qaxis(R, 0, 0, 1, 0, warp);
  for (let s = 0; s < 2; s++) {
    let x = tg[s * 3], y = tg[s * 3 + 1], z = tg[s * 3 + 2];
    x += (x - P.p[0]) * sx; z += (z - P.p[2]) * sz;
    // The outside foot reaches out to plant in a cut.
    x -= s === 1 ? Math.max(0, splay) : Math.min(0, splay);
    const rx = x * c + z * s_; z = -x * s_ + z * c; x = rx;
    tg[s * 3] = x; tg[s * 3 + 1] = y; tg[s * 3 + 2] = z;
    qmul(fqs[s], 0, R, 0, fqs[s], 0);
  }
  if (warp) {
    qmul(P.q, 4, R, 0, P.q, 4);
    const px = P.p[0] * c + P.p[2] * s_; P.p[2] = -P.p[0] * s_ + P.p[2] * c; P.p[0] = px;
    chainSpine(P, fk);
    for (let k = 0; k < 3; k++) { qaxis(R, 0, 0, 1, 0, -warp * SPINE_W[k] * keep); rotateGlobal(P, fk, SPINE[k], R); if (k < 2) forwardBone(rig, P.q, fk, SPINE[k]); }
  }
  // Whole-body tilt about the ground under the hips.
  put2(tx, tz); hypotNow(); const tilt = h2[2];
  if (tilt > 1e-4) {
    tv[0] = tz * 0.6; tv[1] = 0; tv[2] = -tx * 0.6; qexpV(R, 0, tv, 0);
    qrotV(tv, 0, R, 0, load3(P.p));
    P.p[0] = tv[0]; P.p[1] = tv[1] + (P.p[1] - tv[1]) * 0.5; P.p[2] = tv[2];
    qmul(P.q, 4, R, 0, P.q, 4);
    chainSpine(P, fk);
    tv[0] = tz * 0.25; tv[1] = 0; tv[2] = -tx * 0.25; qexpV(R, 0, tv, 0);
    rotateGlobal(P, fk, 2, R); forwardBone(rig, P.q, fk, 2);
    rotateGlobal(P, fk, 3, R); forwardBones(rig, P.q, fk, 3, 6);
    tv[0] = -tz * 0.3; tv[1] = 0; tv[2] = tx * 0.35; qexpV(R, 0, tv, 0); rotateGlobal(P, fk, 6, R);
  }
  if (E) shapeUpper(E, rig, P);
  // A foot in the air swings about the same line as the tilted body; a
  // planted one stays on the turf.
  if (tilt > 1e-4) {
    tv[0] = tz * 0.6; tv[1] = 0; tv[2] = -tx * 0.6; qexpV(R, 0, tv, 0);
    for (let s = 0; s < 2; s++) {
      const o = s * 3, k = (1 - clamp(src.c[s], 0, 1)) * smooth(0.12, 0.3, tg[o + 1]);
      tv[0] = tg[o]; tv[1] = Math.max(tg[o + 1], 0.6); tv[2] = tg[o + 2]; qrotV(tv, 0, R, 0, tv);
      tg[o] += (tv[0] - tg[o]) * k; tg[o + 2] += (tv[2] - tg[o + 2]) * k;
    }
  }
  P.p[1] -= sink + Math.max(0, stride - 1) * 0.18;

  // Foot locking.
  legsIn[0] = dt; lockFeet(body, a, src, opt, fk, jumped);

  // Lower the hips where a leg cannot reach.
  for (let m = 0; m < 4; m++) gq[4 + m] = P.q[4 + m];
  gp[3] = P.p[0]; gp[4] = P.p[1]; gp[5] = P.p[2];
  forwardBone(rig, P.q, fk, rig.legs[0].th); forwardBone(rig, P.q, fk, rig.legs[1].th);
  for (let s = 0; s < 2; s++) {
    const L = rig.legs[s], h = L.th * 3, r = L.reach * 0.975;
    put2(tg[s * 3] - gp[h], tg[s * 3 + 2] - gp[h + 2]); hypotNow(); const hz = h2[2];
    const w = clamp(body.feet[s].on ? 1 : src.c[s], 0, 1);
    need = Math.max(need, (gp[h + 1] - tg[s * 3 + 1] - Math.sqrt(Math.max(0.1, r * r - hz * hz))) * w);
  }
  aimSpring(clamp(need, 0, 0.14), need > body.drop.x ? 0.04 : 0.1); springNow(body.drop); P.p[1] -= body.drop.x;
  forwardLegs(rig, P, fk);
  if (opt.lock && opt.steady !== false) {
    legsIn[0] = dt; legsIn[1] = c; legsIn[2] = s_;
    steadyLegs(body, a, P, fk, jumped && dt > 0 && !!a.prior);
  }
  else for (let s = 0; s < 2; s++) solveLegAt(rig, P, fk, rig.legs[s], tg, s * 3, fqs[s]);
  // The legs are placed already.
  gq[0] = gq[1] = gq[2] = 0; gq[3] = 1; gp[0] = gp[1] = gp[2] = 0;
  forwardBones(rig, P.q, fk, 2, 12); forwardBones(rig, P.q, fk, 16, 22); forwardBones(rig, P.q, fk, 26, 28);
  return P;
}
function lockFeet(body, a, src, opt, fk, jumped) {
  const rig = body.rig, gp = fk.gp, dt = legsIn[0];
  const sc = a.scale;
  for (let s = 0; s < 2; s++) {
    const L = rig.legs[s], F = body.feet[s], O = body.feet[1 - s], f = fqs[s], o = F.o, ov = F.ov;
    qrotV(tv, 0, f, 0, load3(rig.rest, L.ba * 3));
    let x = tg[s * 3] + tv[0], y = tg[s * 3 + 1] + tv[1], z = tg[s * 3 + 2] + tv[2];
    const floor = Math.max(L.ballH, L.ankleH + tv[1] - 0.01);
    y = Math.max(y, floor);
    if (opt.lock) {
      // The foot is tracked at its ball, as an offset from where the clip puts it.
      const up = y - floor, last = F.seen && dt > 0;
      if (last) {
        const con = src.c[s] > 0.5 && y < 0.16;
        let ex = (F.qx - a.x) / sc, ez = (F.qy - a.y) / sc;
        if (jumped) {
          // Continue from where the foot was heading.
          o[0] = -ex * a.sin + ez * a.cos + F.vx * dt - x; o[2] = ex * a.cos + ez * a.sin + F.vz * dt - z; o[1] = F.qh - up;
          ov[0] = ov[1] = ov[2] = 0; F.step = -1;
          F.half = 0.06 + 0.15 * Math.min(hypot2(o[0], o[2]), 0.5);
        }
        if (con) {
          if (F.on) F.grip = false;
          else if (F.step < 0) plant(F, a, x + o[0], z + o[2], false);
        } else if (!F.on && F.step < 0 && F.since + dt > 0.06 && up + o[1] < 0.03 && (hypot2(o[0], o[2]) > 0.02 || body.age < 0.5)) {
          // A displaced foot resting on the turf holds until it is lifted.
          plant(F, a, x + o[0], z + o[2], true);
        }
        F.since += dt;
        if (F.on) {
          ex = (F.wx - a.x) / sc; ez = (F.wy - a.y) / sc;
          const mx = -ex * a.sin + ez * a.cos - x, mz = ex * a.cos + ez * a.sin - z, err = hypot2(mx, mz);
          // A clip switch can leave an offset past the cap; it is worked off, never cut short in one frame.
          const cap = Math.max(0.6, hypot2(o[0], o[2])), kk = err > cap ? cap / err : 1, h = L.th * 3, reach = hypot2(x + mx - tv[0] - gp[h], z + mz - tv[2] - gp[h + 2]);
          // A moving body carries a larger offset through to the next swing.
          const mv = smooth(0.3, 1.5, a.speed);
          const far = (reach > 0.6 + 0.1 * mv + 0.02 * Math.min(8, a.speed) && err > 0.12) || err > 0.26 + 0.12 * mv + 0.012 * a.speed;
          F.extra = con ? 0 : F.extra + dt;
          const keep = con || (F.grip ? up + o[1] < 0.045 && F.extra < 0.4 : up < 0.05 && err < 0.2 && body.age < 0.4 && F.extra < 0.12);
          if (keep) {
            o[0] = mx * kk; o[2] = mz * kk;
            if (far && (O.step < 0 || err > 0.6)) startStep(F, clamp(0.16 + err * 0.5, 0.22, 0.4));
          } else if (err > 0.25 && up + o[1] < 0.04 && !F.grip && O.step < 0) { o[0] = mx * kk; o[2] = mz * kk; startStep(F, 0.3); }
          else {
            F.on = false; F.since = 0;
            // Letting go on cue keeps last frame's offset, so the part of this
            // frame already spent in the air is not pressed into it.
            if (jumped || !(F.grip || F.extra <= dt)) { o[0] = mx * kk; o[2] = mz * kk; }
            ov[0] = ov[1] = ov[2] = 0; F.half = 0.045 + 0.12 * Math.min(err, 0.4);
          }
        }
        F.lift = 0;
        if (F.on) o[1] += (-up - o[1]) * damp(Math.max(F.grip ? 0.06 : 0.015, Math.abs(o[1] + up) * 0.3), dt);
        else if (F.step >= 0) {
          // A corrective step: travel between lifting and setting down.
          F.step = Math.min(1, F.step + dt / F.dur);
          const u = 1 - smooth(0.1, 0.9, F.step);
          o[0] = F.sx * u; o[2] = F.sy * u; o[1] = F.sh * (1 - smooth(0, 1, F.step));
          F.lift = 0.09 * Math.sin(Math.PI * F.step);
          if (F.step >= 1) { F.step = -1; F.since = 0; F.lift = 0; ov[0] = ov[1] = ov[2] = 0; }
        } else {
          decayIn[0] = 0.06; decayIn[1] = dt; decayNow(o, ov, 1);
          // Sideways corrections mostly wait until the foot is off the turf.
          const g = 0.1 + 0.9 * smooth(0, 0.08, up + o[1]);
          decayIn[0] = F.half; decayIn[1] = dt * g; decayNow(o, ov, 0); decayNow(o, ov, 2);
        }
      }
      x += o[0]; z += o[2];
      const wx = a.x + (z * a.cos - x * a.sin) * a.scale, wy = a.y + (z * a.sin + x * a.cos) * a.scale, hgt = Math.max(0, up + o[1]);
      if (last) {
        const ex = (wx - F.qx) / sc, ez = (wy - F.qy) / sc;
        F.vx = clamp((-ex * a.sin + ez * a.cos) / dt, -12, 12); F.vz = clamp((ex * a.cos + ez * a.sin) / dt, -12, 12);
      }
      F.seen = true; F.qx = wx; F.qy = wy; F.qh = hgt + F.lift;
      if (opt.clear) {
        // Off by default: lift any free foot that moves over the turf.
        const cl = F.on ? 0 : 0.06 * smooth(0.5, 3, hypot2(F.vx, F.vz) * sc);
        F.cl += (cl - F.cl) * damp(F.on ? 0.015 : 0.03, dt);
      }
      y = floor + Math.max(hgt, F.cl) + F.lift;
    }
    tg[s * 3] = x - tv[0]; tg[s * 3 + 1] = y - tv[1]; tg[s * 3 + 2] = z - tv[2];
  }
}
// Acceleration knees and ankles may take while a change is under way, and
// otherwise, in rig units a second squared. 400 is about 10 cm a 1/60 s step.
const EASE = 300, CALM = 450, EASE_FOR = 0.45;
const legsIn = new Float64Array(3), legTo = new Float64Array(3);
function steadyLegs(body, a, P, fk, jumped) {
  const dt = legsIn[0], c = legsIn[1], s_ = legsIn[2];
  const rig = body.rig, gp = fk.gp, sc = a.scale, co = a.cos, si = a.sin, ox = a.x / sc, oy = a.y / sc;
  const bx = dt > 0 ? a.dx / sc / dt : 0, by = dt > 0 ? a.dy / sc / dt : 0;
  let busy = body.age < EASE_FOR;
  for (let s = 0; s < 2; s++) {
    const F = body.feet[s];
    const off = hypot2(F.o[0], F.o[2]);
    if (F.step >= 0 || off > (F.since < 0.15 ? 0.1 : 0.18)) busy = true;
  }
  if (Math.abs(a.face.v) > 5) busy = true;
  body.ease = busy ? 1 : Math.max(0, body.ease - dt * 4);
  // Steady running keeps its own snap, all but the harshest.
  const calm = CALM + 150 * smooth(5, 7, a.speed);
  const acc = (calm + (EASE - calm) * body.ease) / Math.max(1, sc);
  for (let s = 0; s < 2; s++) {
    const L = rig.legs[s], F = body.feet[s], A = F.ankle, K = F.knee, o = s * 3, w = s * 6;
    let x = tg[o], y = tg[o + 1], z = tg[o + 2];
    // Bring the target within reach first, so the follower sees where the ankle can go.
    const h = L.th * 3, far = hypot3(x - gp[h], y - gp[h + 1], z - gp[h + 2]), most = L.reach * (0.995 - 0.005 * body.ease);
    if (far > most) { const k = most / far; x = gp[h] + (x - gp[h]) * k; y = gp[h + 1] + (y - gp[h + 1]) * k; z = gp[h + 2] + (z - gp[h + 2]) * k; }
    let gx = 0, gy = 0, gz = 0;
    if (jumped) {
      const vx = was[w + 3] * c + was[w + 5] * s_, vz = -was[w + 3] * s_ + was[w + 5] * c;
      if (!F.on) { gx = bx + vz * co - vx * si; gy = by + vz * si + vx * co; gz = was[w + 4]; }
    }
    // A foot set down in a steady stride stops dead, as it should. One set
    // down at a run through a change is held firmer than a swinging one.
    const lim = !F.on || F.grip ? acc : body.ease <= 0 && !A.off ? 0 : acc * (1 + 0.4 * smooth(4, 7, a.speed));
    followIn[0] = ox + z * co - x * si; followIn[1] = oy + z * si + x * co; followIn[2] = y; followIn[3] = lim; followIn[4] = dt;
    followIn[5] = gx; followIn[6] = gy; followIn[7] = gz; followIn[8] = 0.3;
    if (followNow(A, !jumped)) {
      const ex = A.p[0] - ox, ey = A.p[1] - oy;
      x = -ex * si + ey * co; z = ex * co + ey * si;
      // Held back from where it belongs, it skims clear of the turf.
      const lag = hypot2(x - tg[o], z - tg[o + 2]);
      const low = Math.min(y, L.ankleH) + (F.on ? 0 : 0.05 * smooth(0.03, 0.12, lag) * smooth(2, 5, a.speed));
      y = Math.max(A.p[2], Math.min(low, A.p[2] + 1.5 * dt), Math.min(y, L.ankleH));
      if (dt > 0 && y !== A.p[2]) { followIn[0] = A.p[0]; followIn[1] = A.p[1]; followIn[2] = y; settleNow(A); }
    }
    const q0 = L.th * 4, k3 = L.ca * 3;
    for (let m = 0; m < 12; m++) keepQ[m] = P.q[q0 + m];
    legTo[0] = x; legTo[1] = y; legTo[2] = z;
    solveLegAt(rig, P, fk, L, legTo, 0, fqs[s]);
    if (A.off && dt > 0) { followIn[0] = ox + gp[k3 + 5] * co - gp[k3 + 3] * si; followIn[1] = oy + gp[k3 + 5] * si + gp[k3 + 3] * co; followIn[2] = gp[k3 + 4]; settleNow(A); }
    if (jumped) {
      const vx = was[w] * c + was[w + 2] * s_, vz = -was[w] * s_ + was[w + 2] * c;
      gx = bx + vz * co - vx * si; gy = by + vz * si + vx * co; gz = was[w + 1];
    }
    followIn[0] = ox + gp[k3 + 2] * co - gp[k3] * si; followIn[1] = oy + gp[k3 + 2] * si + gp[k3] * co; followIn[2] = gp[k3 + 1]; followIn[3] = acc;
    followIn[5] = gx; followIn[6] = gy; followIn[7] = gz;
    if (followNow(K, !jumped)) {
      const ex = K.p[0] - ox, ey = K.p[1] - oy;
      aim[0] = -ex * si + ey * co; aim[1] = K.p[2]; aim[2] = ex * co + ey * si; aim[3] = 1;
      for (let m = 0; m < 12; m++) P.q[q0 + m] = keepQ[m];
      forwardBones(rig, P.q, fk, L.th, L.ba + 1);
      solveLegAt(rig, P, fk, L, legTo, 0, fqs[s], aim);
      if (dt > 0) { followIn[0] = ox + gp[k3 + 2] * co - gp[k3] * si; followIn[1] = oy + gp[k3 + 2] * si + gp[k3] * co; followIn[2] = gp[k3 + 1]; settleNow(K); }
    }
  }
}
// Only turns matter while the spine is bent; the whole body is placed at the end.
function chainSpine(P, fk) {
  for (let m = 0; m < 4; m++) fk.gq[4 + m] = P.q[4 + m];
  fk.gp[3] = P.p[0]; fk.gp[4] = P.p[1]; fk.gp[5] = P.p[2];
}
function sameLegs(A, B) {
  if (A === B) return true;
  const p = A.p, r = B.p, q = A.q, s = B.q;
  if (p[0] !== r[0] || p[1] !== r[1] || p[2] !== r[2]) return false;
  for (let i = 4; i < 8; i++) if (q[i] !== s[i]) return false;
  for (let i = 48; i < 64; i++) if (q[i] !== s[i] || q[i + 40] !== s[i + 40]) return false;
  return true;
}
function plant(F, a, x, z, grip) {
  F.on = true; F.grip = grip; F.since = 0; F.extra = 0; F.wx = toWorldX(a, x, z); F.wy = toWorldY(a, x, z);
}
function startStep(F, dur) {
  F.on = false; F.since = 0; F.step = 0; F.dur = dur; F.sx = F.o[0]; F.sh = F.o[1]; F.sy = F.o[2];
}
