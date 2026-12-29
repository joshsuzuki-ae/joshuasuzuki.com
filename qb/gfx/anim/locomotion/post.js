// The layers every selector shares: inertialization, orientation and stride
// warping, lean and foot locking.
import { clamp, smooth, damp, qmul, qmulinv, qrot, qaxis, qexp, qlog, decay, spring } from "./math.js";
import { makePose, makeFK, forward, forwardLegs, forwardBone, solveLeg, rotateGlobal } from "./rig.js";

export const copyPose = (o, a) => { o.q.set(a.q); o.p.set(a.p); o.c[0] = a.c[0]; o.c[1] = a.c[1]; return o; };
const tq = new Float64Array(4), tr = new Float64Array(4), tv = new Float64Array(3);
const S = (x = 0) => ({ x, v: 0 });

// ---- Inertialization. Offsets are kept as rotation vectors in each bone's
// parent frame and decayed with a critically damped spring.
const NI = 84 + 3;
export function createInertia() {
  return { X: new Float32Array(NI), V: new Float32Array(NI), live: 0, half: 0.1, prev: makePose(), out: makePose(), fresh: true };
}
// Velocity that carries an offset home is kept; outward velocity mostly is not.
const inward = (x, v) => (x * v < 0 ? Math.sign(v) * Math.min(Math.abs(v) * 0.7, Math.abs(x) * 10) : v * 0.15);
const d1 = new Float64Array(3), d2 = new Float64Array(3);
// Call after the target jumped. `target` is the new pose now, `before` the
// new source one step ago.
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
  I.half = half; I.live = half * 7;
}
export function applyInertia(I, target, dt) {
  if (!I.fresh) copyPose(I.prev, I.out);
  copyPose(I.out, target);
  if (I.fresh) { copyPose(I.prev, target); I.fresh = false; return I.out; }
  if (I.live > 0) {
    const q = I.out.q, y = 1.3863 / I.half, e = Math.exp(-y * dt), X = I.X, V = I.V;
    for (let i = 3; i < NI; i++) { const x = X[i], v = V[i], j = v + x * y; X[i] = e * (x + j * dt); V[i] = e * (v - j * y * dt); }
    for (let i = 1; i < 27; i++) { qexp(tr, 0, X[i * 3], X[i * 3 + 1], X[i * 3 + 2]); qmul(q, i * 4, tr, 0, q, i * 4); }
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
    drop: S(), feet: [0, 1].map(() => ({ on: false, hold: false, wx: 0, wy: 0, px: 0, py: 0, seen: false, o: new Float64Array(3), ov: new Float64Array(3), since: 1, half: 0.08, extra: 0, cl: 0, step: -1, dur: 0.25, sx: 0, sy: 0 })),
  };
}

// Rig space (x left, y up, z fwd) <-> world (x, y, z up).
export const toWorldX = (a, x, z) => a.x + (z * a.cos - x * a.sin) * a.scale;
export const toWorldY = (a, x, z) => a.y + (z * a.sin + x * a.cos) * a.scale;

const tg = new Float64Array(6), fqs = [new Float64Array(4), new Float64Array(4)], R = new Float64Array(4);

// a: the animator. its `ctl` holds what the selector asks of these layers.
export function postProcess(body, a, src, dt, opt) {
  const rig = body.rig, P = copyPose(body.pose, src), fk = body.fk, gq = fk.gq, gp = fk.gp;

  // Original feet, before any warping.
  forwardLegs(rig, P, fk);
  for (let s = 0; s < 2; s++) {
    const o = rig.legs[s].ft;
    tg[s * 3] = gp[o * 3]; tg[s * 3 + 1] = gp[o * 3 + 1]; tg[s * 3 + 2] = gp[o * 3 + 2];
    for (let m = 0; m < 4; m++) fqs[s][m] = gq[o * 4 + m];
  }

  // Orientation warp: hips and legs turn toward travel, chest stays.
  const warp = spring(body.warp, opt.warp ? a.ctl.warp : 0, 0.09, dt);
  const sx = spring(body.sdx, opt.stride ? (a.ctl.stride - 1) * a.ctl.dirX * a.ctl.dirX : 0, 0.07, dt);
  const sz = spring(body.sdz, opt.stride ? (a.ctl.stride - 1) * a.ctl.dirZ * a.ctl.dirZ : 0, 0.07, dt);
  const stride = 1 + sx + sz, keep = spring(body.keep, a.ctl.keepChest, 0.1, dt);
  const sink = spring(body.sink, opt.plant ? a.ctl.sink : 0, 0.07, dt);
  const splay = spring(body.splay, opt.plant ? a.ctl.splay : 0, 0.07, dt);
  // Lean into acceleration, in rig space.
  const g = opt.lean ? a.ctl.lean : 0;
  const tx = spring(body.tiltX, clamp(a.accX * 0.028 * g, -0.27, 0.27), 0.08, dt);
  const tz = spring(body.tiltZ, clamp(a.accZ * 0.016 * g, -0.14, 0.14), 0.1, dt);

  const c = Math.cos(warp), s_ = Math.sin(warp);
  // Stride warp along travel in the clip's own frame, then turn.
  let need = 0;
  for (let s = 0; s < 2; s++) {
    let x = tg[s * 3], y = tg[s * 3 + 1], z = tg[s * 3 + 2];
    x += (x - P.p[0]) * sx; z += (z - P.p[2]) * sz;
    // The outside foot reaches out to plant in a cut.
    x -= s === 1 ? Math.max(0, splay) : Math.min(0, splay);
    const rx = x * c + z * s_; z = -x * s_ + z * c; x = rx;
    tg[s * 3] = x; tg[s * 3 + 1] = y; tg[s * 3 + 2] = z;
    qaxis(R, 0, 0, 1, 0, warp); qmul(fqs[s], 0, R, 0, fqs[s], 0);
  }
  if (warp) {
    qaxis(R, 0, 0, 1, 0, warp);
    qmul(P.q, 4, R, 0, P.q, 4);
    const px = P.p[0] * c + P.p[2] * s_; P.p[2] = -P.p[0] * s_ + P.p[2] * c; P.p[0] = px;
    chainSpine(rig, P, fk);
    for (let k = 0; k < 3; k++) { qaxis(R, 0, 0, 1, 0, -warp * SPINE_W[k] * keep); rotateGlobal(P, fk, SPINE[k], R); chainFrom(rig, P, fk, SPINE[k]); }
  }
  // Whole-body tilt about the ground under the hips.
  const tilt = Math.hypot(tx, tz);
  if (tilt > 1e-4) {
    qexp(R, 0, tz * 0.6, 0, -tx * 0.6);
    qrot(tv, 0, R, 0, P.p[0], P.p[1], P.p[2]);
    P.p[0] = tv[0]; P.p[1] = tv[1] + (P.p[1] - tv[1]) * 0.5; P.p[2] = tv[2];
    qmul(P.q, 4, R, 0, P.q, 4);
    chainSpine(rig, P, fk);
    qexp(R, 0, tz * 0.25, 0, -tx * 0.25);
    rotateGlobal(P, fk, 2, R); chainFrom(rig, P, fk, 2);
    rotateGlobal(P, fk, 3, R); chainFrom(rig, P, fk, 3);
    qexp(R, 0, -tz * 0.3, 0, tx * 0.35); rotateGlobal(P, fk, 6, R);
  }
  // A foot in the air swings about the same line as the tilted body; a
  // planted one stays on the turf.
  if (tilt > 1e-4) {
    qexp(R, 0, tz * 0.6, 0, -tx * 0.6);
    for (let s = 0; s < 2; s++) {
      const o = s * 3, k = (1 - clamp(src.c[s], 0, 1)) * smooth(0.12, 0.3, tg[o + 1]);
      qrot(tv, 0, R, 0, tg[o], Math.max(tg[o + 1], 0.6), tg[o + 2]);
      tg[o] += (tv[0] - tg[o]) * k; tg[o + 2] += (tv[2] - tg[o + 2]) * k;
    }
  }
  P.p[1] -= sink + Math.max(0, stride - 1) * 0.18;

  // Foot locking.
  const sc = a.scale;
  for (let s = 0; s < 2; s++) {
    const L = rig.legs[s], F = body.feet[s], O = body.feet[1 - s], f = fqs[s];
    qrot(tv, 0, f, 0, rig.rest[L.ba * 3], rig.rest[L.ba * 3 + 1], rig.rest[L.ba * 3 + 2]);
    let x = tg[s * 3] + tv[0], y = tg[s * 3 + 1] + tv[1], z = tg[s * 3 + 2] + tv[2];
    const floor = Math.max(L.ballH, L.ankleH + tv[1] - 0.01);
    y = Math.max(y, floor);
    if (opt.lock && dt > 0) {
      const con = src.c[s] > (F.on ? 0.4 : 0.6) && y < 0.16, still = a.speed < 0.6;
      const trans = a.inertia.live > a.inertia.half * 3.5;
      if (con && !F.on && F.step < 0 && (!F.hold || F.since > 0.5)) {
        F.on = true; F.hold = false; F.since = 0; F.extra = 0;
        F.wx = toWorldX(a, x + F.o[0], z + F.o[2]); F.wy = toWorldY(a, x + F.o[0], z + F.o[2]);
      }
      if (!con && F.step < 0) F.hold = false;
      const ex = (F.wx - a.x) / sc, ez = (F.wy - a.y) / sc;
      const mx = -ex * a.sin + ez * a.cos - x, mz = ex * a.cos + ez * a.sin - z;
      if (F.on) {
        const err = Math.hypot(mx, mz); let kx = mx, kz = mz;
        // Never let a sudden jump in the target carry the foot away.
        const cap = 0.42; if (err > cap) { kx *= cap / err; kz *= cap / err; }
        const h = L.th * 3, reachXZ = Math.hypot(x + kx - tv[0] - gp[h], z + kz - tv[2] - gp[h + 2]);
        const over = reachXZ > 0.55 + 0.025 * Math.min(8, a.speed) && err > 0.1, far = over || err > (still ? 0.28 : 0.24 + 0.015 * a.speed);
        // Through a transition a foot near the ground stays planted a moment longer.
        const keep = con || (trans && y < 0.12 && err < 0.22 && F.extra < 0.2);
        F.extra = con ? 0 : F.extra + dt;
        F.o[0] = kx; F.o[2] = kz;
        if (!keep || (far && (still ? O.step < 0 || err > cap : true))) {
          F.on = false; F.since = 0;
          if (keep && O.step < 0) { F.step = 0; F.sx = kx; F.sy = kz; F.dur = clamp(0.16 + err, 0.2, 0.36); } // replant
          else { F.hold = keep; F.ov[0] = inward(kx, clamp(-a.lvx, -3, 3)); F.ov[2] = inward(kz, clamp(-a.lvz, -3, 3)); F.ov[1] = 0; F.half = 0.07 + 0.15 * Math.min(err, 0.4); }
        }
      }
      F.since += dt;
      let lift = 0;
      if (F.on) F.o[1] += (floor - y - F.o[1]) * damp(0.015, dt);
      else if (F.step >= 0) {
        F.step = Math.min(1, F.step + dt / F.dur);
        const u = 1 - smooth(0, 1, F.step);
        F.o[0] = F.sx * u; F.o[2] = F.sy * u; F.o[1] *= Math.exp(-dt * 15);
        lift = 0.08 * Math.sin(Math.PI * F.step) ** 1.5;
        if (F.step >= 1) { F.step = -1; F.ov.fill(0); }
      } else { decay(F.o, F.ov, 0, F.half, dt); decay(F.o, F.ov, 1, 0.05, dt); decay(F.o, F.ov, 2, F.half, dt); }
      // A free foot carried across the turf is lifted clear of it.
      const wx = toWorldX(a, x + F.o[0], z + F.o[2]), wy = toWorldY(a, x + F.o[0], z + F.o[2]);
      const gs = F.seen ? Math.hypot(wx - F.px, wy - F.py) / dt : 0;
      F.seen = true; F.px = wx; F.py = wy;
      const cl = F.on || !opt.clear ? 0 : 0.06 * smooth(0.5, 3, gs);
      F.cl += (cl - F.cl) * damp(F.on ? 0.015 : 0.03, dt);
      const hgt = Math.max(0, y - floor + F.o[1]);
      x += F.o[0]; z += F.o[2]; y = floor + Math.max(hgt, F.cl) + lift;
    } else if (!opt.lock) F.on = false;
    tg[s * 3] = x - tv[0]; tg[s * 3 + 1] = y - tv[1]; tg[s * 3 + 2] = z - tv[2];
  }

  // Lower the hips where a leg cannot reach.
  forwardLegs(rig, P, fk);
  for (let s = 0; s < 2; s++) {
    const L = rig.legs[s], h = L.th * 3, r = L.reach * 0.975;
    const hz = Math.hypot(tg[s * 3] - gp[h], tg[s * 3 + 2] - gp[h + 2]);
    const w = body.feet[s].on ? 1 : src.c[s];
    need = Math.max(need, (gp[h + 1] - tg[s * 3 + 1] - Math.sqrt(Math.max(0.1, r * r - hz * hz))) * clamp(w, 0, 1));
  }
  P.p[1] -= spring(body.drop, clamp(need, 0, 0.14), need > body.drop.x ? 0.04 : 0.1, dt);
  forwardLegs(rig, P, fk);
  for (let s = 0; s < 2; s++) solveLeg(rig, P, fk, rig.legs[s], tg[s * 3], tg[s * 3 + 1], tg[s * 3 + 2], 0, fqs[s], true);
  forward(rig, P, fk);
  return P;
}
function chainSpine(rig, P, fk) {
  for (let m = 0; m < 4; m++) fk.gq[4 + m] = P.q[4 + m];
  fk.gp[3] = P.p[0]; fk.gp[4] = P.p[1]; fk.gp[5] = P.p[2];
  for (let i = 2; i <= 6; i++) forwardBone(rig, P.q, fk, i);
}
function chainFrom(rig, P, fk, i0) { for (let i = i0; i <= 6; i++) forwardBone(rig, P.q, fk, i); }
