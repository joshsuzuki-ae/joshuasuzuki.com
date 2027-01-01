// Lays a route break over locomotion's pose: hips sink, the trunk leans and
// turns, the arms leave their swing, and on square and stop cuts the feet
// take their own shortening steps onto a plant outside the hips.
import { clamp, smooth, wrap, damp, lerp, qmul, qrot, qaxis, qexp, qnlerp, qfromto } from "../../locomotion/math.js";
import { forwardBones, forwardLegs, forwardBone, solveLeg, rotateGlobal } from "../../locomotion/rig.js";
import { SPEED, SQUARE, STOP, sideOf, leaveStand, hipsIn } from "./body.js";

const R = new Float64Array(4), Q = new Float64Array(4), Q2 = new Float64Array(4), FR = new Float64Array(4);
const V = new Float64Array(3), U = new Float64Array(3), W = new Float64Array(3), AIM = new Float64Array(4), D = new Float64Array(6), E6 = new Float64Array(6);
const CYC = new Float64Array(10); // the cycle's own feet: x, h, z in rig space, yaw, pitch
const BRAKE = 0, PLANT = 1, NEXT = 2, EXIT = 3, HOME = 4;
const LET = 0.2;

// World to rig and back.
const rx = (a, X, Y) => (-(X - a.x) * a.sin + (Y - a.y) * a.cos) / a.scale;
const rz = (a, X, Y) => ((X - a.x) * a.cos + (Y - a.y) * a.sin) / a.scale;
const wx = (a, x, z) => a.x + (z * a.cos - x * a.sin) * a.scale;
const wy = (a, x, z) => a.y + (z * a.sin + x * a.cos) * a.scale;
const unit = (o, i) => { const l = Math.hypot(o[i], o[i + 1], o[i + 2]) || 1; o[i] /= l; o[i + 1] /= l; o[i + 2] /= l; };

// Called by post.js before the feet are locked. tg: ankle targets; fqs:
// foot turns; src.c: contact.
export function shapeBreak(B, body, a, P, src, tg, fqs, dt) {
  if (!B.live) return;
  const rig = body.rig, fk = body.fk, L0 = rig.legs[0], k = L0.reach / 1.03;
  const w = B.w;
  if (B.hold) {
    readCycle(rig, tg, fqs);
    const st = a.sel.st;
    // How far the cycle underneath can lend its stride.
    const off = Math.abs(Math.atan2(a.lvx, a.lvz));
    const fit = st.mode === "loco" && st.sector === 0 ? smooth(2, 3.5, B.v) * (1 - smooth(0.6, 1.1, off)) * (B.kind === STOP && B.tau > -0.5 ? 0 : 1) : 0;
    B.under = !B.seen ? fit : B.under + (fit - B.under) * damp(0.06, dt);
    if (!B.seen) joinFeet(B, body, a, fqs, dt, k);
    B.fw = dt > 0 ? Math.min(1, B.fw + dt / 0.16) : 1;
    moveFeet(B, a, dt, k);
  }
  const fw = B.hold ? smooth(0, 1, B.fw) * (B.letting ? 1 - smooth(0, LET, B.letT) : 1) : 0;
  if (w > 1e-3 || fw > 0) trunk(B, rig, P, fk, w, fw, k, a, dt);
  if (B.hold) placeFeet(B, body, a, P, src, tg, fqs, dt, k);
  else {
    if (B.kind === SPEED && w > 1e-3 && !B.hidden) {
      // The outside foot reaches a little wider through a speed cut.
      const s = B.sign > 0 ? 1 : 0, reach = (B.round ? 0.05 : 0.12) * k * smooth(-0.35, -0.05, B.tau) * (1 - smooth(0.15, 0.45, B.tau)) * w;
      tg[s * 3] += (s ? -1 : 1) * reach;
    }
    if (B.gone > 0) {
      const g = smooth(0, 1, B.gone);
      forwardLegs(rig, P, fk);
      for (let s = 0; s < 2; s++) {
        const F = B.feet[s], L = rig.legs[s], h = L.th * 3;
        qnlerp(fqs[s], 0, fqs[s], 0, F.q, 0, g);
        const Fk = body.feet[s];
        const x = tg[s * 3] + Fk.o[0], y = tg[s * 3 + 1] + Fk.o[1], z = tg[s * 3 + 2] + Fk.o[2];
        AIM[0] = fk.gp[h] + F.kx; AIM[1] = fk.gp[h + 1] + F.ky; AIM[2] = fk.gp[h + 2] + F.kz; AIM[3] = g;
        solveLeg(rig, P, fk, L, x, Math.max(y, L.ankleH), z, 0, fqs[s], AIM);
      }
    }
  }
}

function readCycle(rig, tg, fqs) {
  const r = rig.rest;
  for (let s = 0; s < 2; s++) {
    const L = rig.legs[s], o = L.ba * 3, i = s * 5;
    qrot(V, 0, fqs[s], 0, r[o], r[o + 1], r[o + 2]);
    const fl = Math.max(L.ballH, L.ankleH + V[1] - 0.01);
    CYC[i] = tg[s * 3] + V[0]; CYC[i + 1] = Math.max(0, tg[s * 3 + 1] + V[1] - fl); CYC[i + 2] = tg[s * 3 + 2] + V[2];
    qrot(V, 0, fqs[s], 0, 0, 0, 1);
    CYC[i + 3] = Math.atan2(V[0], V[2]); CYC[i + 4] = Math.asin(clamp(-V[1], -1, 1));
  }
}

// ---- Trunk.
function chain(rig, P, fk) {
  const gq = fk.gq, gp = fk.gp;
  gq[0] = gq[1] = gq[2] = 0; gq[3] = 1; gp[0] = gp[1] = gp[2] = 0;
  for (let m = 0; m < 4; m++) gq[4 + m] = P.q[4 + m];
  gp[3] = P.p[0]; gp[4] = P.p[1]; gp[5] = P.p[2];
  forwardBones(rig, P.q, fk, 2, 9); forwardBones(rig, P.q, fk, 17, 19);
  forwardBone(rig, P.q, fk, 12); forwardBone(rig, P.q, fk, 22);
}
const yawOf = (g, l, r) => Math.atan2(-(g[l * 3 + 2] - g[r * 3 + 2]), g[l * 3] - g[r * 3]);
function torso(g, o) {
  for (let m = 0; m < 3; m++) o[m] = (g[24 + m] + g[54 + m] - g[36 + m] - g[66 + m]) / 2;
  unit(o, 0);
}
function bendAt(rig, P, fk, b, x, y, z) {
  qexp(R, 0, x, y, z); rotateGlobal(P, fk, b, R); forwardBone(rig, P.q, fk, b);
}
const SHARE = [0.4, 0.35, 0.25];

function trunk(B, rig, P, fk, w, fw, k, a, dt) {
  const g = fk.gp, L0 = rig.legs[0], tall = L0.reach + L0.ankleH;
  // Lean wanted, in rig space.
  const lx = -B.lx * a.sin + B.ly * a.cos, lz = B.lx * a.cos + B.ly * a.sin;

  // Hips.
  const beat = B.hold ? B.c : a.sel.st.phase * 2;
  const u = beat - Math.floor(beat);
  const bob = -0.025 * k * Math.sin(Math.PI * clamp(u / 0.9, 0, 1)) * smooth(0.5, 3, B.v) * (B.stand ? 0 : 1);
  const hip = tall * 0.945 - B.drop * k + bob;
  if (fw > 0) {
    // Running, the stride keeps its own rise and fall.
    const own = lerp(hip, P.p[1] - B.drop * k, B.under * 0.6);
    P.p[1] += (own - P.p[1]) * fw;
    // The hips ride toward the inside of the turn, away from the plant.
    const sh = 0.12 * k, inX = B.sign * B.shift * k;
    P.p[0] += (lx * sh + inX - P.p[0]) * fw; P.p[2] += (lz * sh - P.p[2]) * fw;
  }
  P.p[1] -= B.drop * k * w * (1 - fw) * (B.kind === SPEED ? 1 : 0.8);

  chain(rig, P, fk);
  // Steady the hips' swing with the stride.
  const hy = yawOf(g, 12, 22);
  qaxis(R, 0, 0, 1, 0, -hy * 0.6 * w); qmul(P.q, 4, R, 0, P.q, 4);
  chain(rig, P, fk);

  // Chest turn.
  const cy = yawOf(g, 8, 18);
  const goal = B.twist - B.chestIn + cy * 0.25;
  const turn = clamp(wrap(goal - cy), -1.2, 1.2) * w;
  if (Math.abs(turn) > 1e-4) for (let i = 0; i < 3; i++) bendAt(rig, P, fk, 2 + i, 0, turn * SHARE[i], 0);
  chain(rig, P, fk);

  // Lean. Part from the hips, the rest up the back.
  torso(g, U);
  const mag = Math.hypot(lx, lz), sn = mag > 1e-5 ? Math.sin(mag) / mag : 0;
  const lw = w * B.leanW;
  W[0] = lerp(U[0], lx * sn, lw); W[1] = lerp(U[1], Math.cos(mag), lw); W[2] = lerp(U[2], lz * sn, lw); unit(W, 0);
  let ax = U[1] * W[2] - U[2] * W[1], ay = U[2] * W[0] - U[0] * W[2], az = U[0] * W[1] - U[1] * W[0];
  const s0 = Math.hypot(ax, ay, az);
  if (s0 > 1e-5) {
    const ang = Math.atan2(s0, U[0] * W[0] + U[1] * W[1] + U[2] * W[2]) / s0;
    ax *= ang; ay *= ang; az *= ang;
    const hp = B.kind === SPEED ? 0.5 : 0.4;
    qexp(R, 0, ax * hp, ay * hp, az * hp); qmul(P.q, 4, R, 0, P.q, 4);
    chain(rig, P, fk);
    // What is left goes into the lower back, which carries most of the trunk.
    torso(g, U);
    let bx = U[1] * W[2] - U[2] * W[1], by = U[2] * W[0] - U[0] * W[2], bz = U[0] * W[1] - U[1] * W[0];
    const s1 = Math.hypot(bx, by, bz);
    if (s1 > 1e-5) {
      const a1 = (Math.atan2(s1, U[0] * W[0] + U[1] * W[1] + U[2] * W[2]) / s1) * 1.3;
      bx *= a1; by *= a1; bz *= a1;
      bendAt(rig, P, fk, 2, bx * 0.5, by * 0.5, bz * 0.5);
      bendAt(rig, P, fk, 3, bx * 0.3, by * 0.3, bz * 0.3);
      bendAt(rig, P, fk, 4, bx * 0.2, by * 0.2, bz * 0.2);
    }
    // The head stays nearer level.
    bendAt(rig, P, fk, 5, -ax * 0.25, 0, -az * 0.25);
    bendAt(rig, P, fk, 6, -ax * 0.3, 0, -az * 0.3);
  }
  chain(rig, P, fk);

  // Head.
  const ew = B.ew;
  if (ew > 1e-3) {
    qrot(V, 0, fk.gq, 24, 0, 0, 1);
    const now = Math.atan2(V[0], V[2]), chest = yawOf(g, 8, 18);
    const want = chest + clamp(B.look, -1.15, 1.15) - B.lookIn;
    const d = clamp(wrap(want - now), -1.3, 1.3) * ew;
    bendAt(rig, P, fk, 5, 0, d * 0.4, 0);
    bendAt(rig, P, fk, 6, 0, d * 0.6, 0);
  }
  arms(B, rig, P, fk, beat, lx, lz, dt);
}

// ---- Arms, as directions of upper arm and forearm for the left arm
// (x out, y up, z forward) in a frame that turns with the chest. The
// stride's own swing carries on underneath.
const LOW = [0.5, -0.85, 0.1, 0.3, -0.6, 0.75]; // loose, away from the body
const WIDE = [0.88, -0.45, 0.05, 0.7, -0.05, 0.7]; // flung out for balance
const HIGH = [0.9, -0.35, 0.2, 0.7, 0.15, 0.7];
const TUCK = [0.4, -0.9, 0.2, -0.1, -0.2, 0.97]; // inside arm across
const SHOW = [0.4, -0.85, 0.35, -0.15, 0.25, 0.95]; // hands up in front
// Lays pose p over what D holds at weight `w`, and returns the new weight.
function mix6(w, p, t) {
  if (t <= 0) return w;
  const n = w + t * (1 - w), e = t / n;
  for (let i = 0; i < 6; i++) D[i] += (p[i] - D[i]) * e;
  return n;
}
// Swings bone b, whose child sits at rest offset o, `w` of the way toward
// direction T. The turn is the shortest one, so the arm never flips.
function swingTo(rig, P, fk, b, o, T, w, keep, i, e) {
  const r = rig.rest, gq = fk.gq;
  qrot(V, 0, gq, b * 4, r[o], r[o + 1], r[o + 2]); unit(V, 0);
  // What is added to the stride's own direction, eased.
  let dx = (T[0] - V[0]) * w, dy = (T[1] - V[1]) * w, dz = (T[2] - V[2]) * w;
  dx = keep[i] += (dx - keep[i]) * e; dy = keep[i + 1] += (dy - keep[i + 1]) * e; dz = keep[i + 2] += (dz - keep[i + 2]) * e;
  if (dx * dx + dy * dy + dz * dz < 1e-8) return;
  N3[0] = V[0] + dx; N3[1] = V[1] + dy; N3[2] = V[2] + dz; unit(N3, 0);
  qfromto(R, 0, V[0], V[1], V[2], N3[0], N3[1], N3[2]);
  rotateGlobal(P, fk, b, R); forwardBone(rig, P.q, fk, b);
}
const N3 = new Float64Array(3);

function arms(B, rig, P, fk, beat, lx, lz, dt) {
  const g = fk.gp, keep = B.armOff;
  const chest = yawOf(g, 8, 18);
  // Frame: turned with the chest and half of the lean.
  qaxis(Q, 0, 0, 1, 0, chest); qexp(Q2, 0, lz * 0.5, 0, -lx * 0.5); qmul(FR, 0, Q2, 0, Q, 0);
  const amp = 0.8 * smooth(0.5, 3, B.v), e = dt > 0 ? damp(0.035, dt) : 1;
  for (let s = 0; s < 2; s++) {
    const A = rig.arms[s], sg = s ? -1 : 1, outside = (s === 1) === B.sign > 0;
    // The left arm comes forward as the right foot lands.
    const sw = -Math.cos(Math.PI * (beat - s)) * amp;
    for (let i = 0; i < 6; i++) E6[i] = LOW[i];
    E6[2] += 0.45 * sw; E6[4] += 0.4 * sw; E6[5] += 0.2 * sw;
    for (let i = 0; i < 6; i++) D[i] = E6[i];
    let w = B.low * (B.kind === STOP ? 0.85 : 0.65);
    if (outside) w = mix6(w, B.kind === STOP ? HIGH : WIDE, B.wide * (B.kind === STOP ? 0.5 + 0.5 * B.seed : 1));
    else w = mix6(w, TUCK, B.wide * (B.kind === STOP ? 0.7 : 0.55));
    // Even flung out, the arm keeps a little of the stride.
    D[2] += 0.15 * sw * B.wide; D[4] += 0.2 * sw * B.wide;
    w = mix6(w, SHOW, B.show * 0.85) * B.aw;
    unit(D, 0); unit(D, 3);
    qrot(U, 0, FR, 0, D[0] * sg, D[1], D[2]);
    qrot(W, 0, FR, 0, D[3] * sg, D[4], D[5]);
    forwardBone(rig, P.q, fk, A.up);
    swingTo(rig, P, fk, A.up, A.lo * 3, U, w, keep, s * 6, e);
    forwardBone(rig, P.q, fk, A.lo);
    swingTo(rig, P, fk, A.lo, A.ha * 3, W, w, keep, s * 6 + 3, e);
  }
}

// ---- Feet.
const FUT = { x: 0, y: 0, dir: 0, v: 0 };
// Where the body will be `h` seconds on.
function future(B, a, h) {
  const P = B.plan;
  let x = a.x, y = a.y, v = Math.hypot(a.vx, a.vy), dir = v > 0.3 ? Math.atan2(a.vy, a.vx) : B.dir, t = B.tau;
  const n = 4, d = h / n, acc = clamp(B.acc * a.scale, -14, 10);
  const curve = B.curved ? P.curve : 4, bendFrom = B.curved ? -B.arc : 0;
  for (let i = 0; i < n; i++) {
    if (t < 0 && !B.hidden) {
      // Hold speed until the braking has to begin.
      const dec = Math.max(1.5, P.decel), need = Math.max(0, v - P.vCut) / dec;
      if (-t <= need + 0.05 || acc < -1.5) v = Math.max(Math.min(v, P.vCut), v - Math.max(dec, Math.min(dec * 1.5, (v - P.vCut) / Math.max(0.05, -t))) * d);
    } else if (t < 0) v = Math.max(0, v + Math.min(0, acc) * d);
    else if (B.kind === STOP) v = Math.max(0, v + acc * d * (v > 3 ? 0.3 : 0.7));
    else v = Math.max(0, v + clamp(acc, -4, 4) * d * 0.6);
    if (!B.hidden && B.kind === SQUARE && t >= bendFrom && B.size - B.path > 0.05) dir += clamp(wrap(P.out - dir), -curve * d, curve * d);
    x += Math.cos(dir) * v * d; y += Math.sin(dir) * v * d; t += d;
  }
  FUT.x = x; FUT.y = y; FUT.dir = dir; FUT.v = v;
  return FUT;
}

// Steps a foot stays down at speed v.
function stayFor(B, v) {
  const own = lerp(1.2, 0.55, smooth(1.2, 7, v));
  const cyc = clamp(B.duty * 2, 0.45, 1.2);
  return Math.min(lerp(own, cyc, B.under), (1.0 * B.rate) / Math.max(1, v));
}

// Chooses where foot s lands at step n, `h` seconds from now.
function landAt(B, a, s, n, h, k) {
  const F = B.feet[s], P = B.plan, sc = a.scale * k, sg = s ? -1 : 1;
  const f = future(B, a, h), v = f.v / a.scale;
  const rel = n - B.cPlant, outside = (s === 1) === B.sign > 0;
  let head = hipsIn(B, a, h);
  const cd = Math.cos(f.dir), sd = Math.sin(f.dir);
  const stay = stayFor(B, v);
  // The ball of the foot lands half a stance ahead.
  const reach = clamp(0.5 * v * (stay / B.rate) / k + 0.03, 0.04, 0.5);
  let ox = 0, oy = 0, yaw, role;
  // Left of the hips.
  let hx = -Math.sin(head) * sg, hy = Math.cos(head) * sg;
  F.land = 0.1; F.free = 0;
  if (rel < 0) {
    role = BRAKE;
    const near = 1 - clamp(-rel / B.steps, 0, 1);
    // Braking feet land further ahead; the last one less so, which shortens
    // the step into the plant.
    const more = B.kind === STOP ? lerp(0.04, 0.14, near) : B.round ? 0.03 : rel === -1 ? 0.12 : 0.06 * near + 0.02;
    const fwd = Math.min(0.54, reach + more), lat = lerp(0.08, B.kind === STOP ? 0.24 : 0.13, near);
    ox = cd * fwd + hx * lat; oy = sd * fwd + hy * lat;
    yaw = head + sg * 0.06;
    F.stay = B.kind === STOP ? Math.min(rel === -1 ? 1.3 : 1.25, stay * (rel === -1 ? 1.5 : 1.15)) : stay * 1.05;
    F.land = 0.02;
  } else if (rel === 0 && !B.hidden) {
    role = PLANT;
    const out = outside ? 1 : -0.4;
    if (B.kind === STOP) {
      // Outside and ahead, so that the base opens across the way back.
      const ci = Math.cos(P.in), si = Math.sin(P.in), ix = -si * B.sign, iy = ci * B.sign;
      const ahead = outside ? 0.36 : 0.4, o = outside ? 0.32 : 0.12;
      ox = ci * ahead - ix * o; oy = si * ahead - iy * o;
      yaw = head + B.sign * 0.3;
      F.stay = 1.5;
    } else {
      // Square to the way he is going, outside the hips.
      const ix = -sd * B.sign, iy = cd * B.sign;
      const o = B.round ? 0.22 : 0.36, ahead = clamp(reach * 0.7, 0.18, 0.34);
      ox = cd * ahead - ix * o * out; oy = sd * ahead - iy * o * out;
      yaw = head + B.sign * 0.25;
      F.stay = Math.min(stay * 1.3, (0.95 * B.rate) / Math.max(1, v));
    }
    F.land = 0.05;
  } else if (rel === 0) {
    role = BRAKE;
    ox = cd * (reach + 0.1) + hx * 0.18; oy = sd * (reach + 0.1) + hy * 0.18; yaw = head; F.stay = stay;
  } else if (rel === 1 && B.kind === STOP && !B.hidden) {
    // The other foot comes down wide on its own side of the turned hips.
    role = NEXT;
    const co = Math.cos(P.out), so = Math.sin(P.out);
    head = hipsIn(B, a, h + 0.15);
    hx = -Math.sin(head) * sg; hy = Math.cos(head) * sg;
    const go = P.back > 1 ? 0.2 : 0.1, mv = 0.5 * smooth(1, 2.5, v);
    ox = hx * 0.34 + lerp(co, cd, mv) * go; oy = hy * 0.34 + lerp(so, sd, mv) * go;
    // Never close beside the planted foot.
    const O = B.feet[1 - s], px = ((O.down ? O.x : O.lx) - f.x) / sc, py = ((O.down ? O.y : O.ly) - f.y) / sc;
    let dx = ox - px, dy = oy - py, d = Math.hypot(dx, dy);
    if (d < 0.75) {
      // Away from it, toward the inside of the turn.
      const ix = -Math.sin(P.in) * B.sign, iy = Math.cos(P.in) * B.sign;
      dx = dx / (d || 1) + ix * 0.8; dy = dy / (d || 1) + iy * 0.8; d = Math.hypot(dx, dy) || 1;
      ox = px + (dx / d) * 0.75; oy = py + (dy / d) * 0.75;
      const far = Math.hypot(ox, oy);
      if (far > 0.5) { ox *= 0.5 / far; oy *= 0.5 / far; }
    }
    yaw = head + sg * 0.15; F.stay = 1.4;
  } else {
    role = rel === 1 ? NEXT : EXIT;
    const slow = 1 - smooth(1, 4, v);
    if (B.kind === STOP) {
      const lat = lerp(0.12, 0.3, slow), fwd = reach * 0.9 + 0.06 * slow;
      ox = cd * fwd + hx * lat; oy = sd * fwd + hy * lat;
      yaw = head + sg * 0.12 * slow;
      F.stay = Math.min(Math.max(stay, 1.1), Math.max(0.6, (0.85 * B.rate) / Math.max(1, v)));
    } else {
      // The step after the plant crosses onto the new line.
      const lat = rel === 1 ? 0.12 : 0.07, fwd = reach * (rel === 1 ? 0.95 : 1);
      ox = cd * fwd + hx * lat; oy = sd * fwd + hy * lat;
      yaw = head;
      F.stay = stay;
      F.free = B.under * (rel >= 2 ? 1 : 0.4);
    }
  }
  if (B.letting && B.kind === STOP) F.free = B.under;
  F.role = role;
  F.lx = f.x + ox * sc; F.ly = f.y + oy * sc; F.lyaw = yaw;
  // Where that is from the hips as they will be.
  const ch = Math.cos(head), sh = Math.sin(head);
  F.ox = (-ox * sh + oy * ch) * k; F.oz = (ox * ch + oy * sh) * k;
}

function homeAt(B, a, s, k) {
  const F = B.feet[s], sg = s ? -1 : 1, sc = a.scale * k;
  const head = a.heading + clamp(B.headV, -6, 6) * 0.15, c = Math.cos(head), n = Math.sin(head);
  const lat = 0.32, fwd = 0.12 + (s ? -0.03 : 0.03);
  F.lx = a.x + a.vx * 0.25 + (c * fwd - n * sg * lat) * sc; F.ly = a.y + a.vy * 0.25 + (n * fwd + c * sg * lat) * sc;
  F.lyaw = head + sg * 0.18; F.role = HOME; F.land = 0.12; F.free = 0;
}

// A running stride's swing, in tenths: share of the ground covered, height
// and pitch of the foot.
const GO = [0, 0.025, 0.08, 0.17, 0.28, 0.41, 0.56, 0.72, 0.86, 0.95, 1];
const UP = [0, 0.2, 0.58, 0.92, 1, 0.78, 0.46, 0.3, 0.23, 0.12, 0];
const TIP = [0.85, 1.05, 1.3, 1.3, 1.3, 1.35, 1.05, 0.55, 0.2, 0.08, 0.1];
function curve(T, u) {
  const x = clamp(u, 0, 1) * 10, i = Math.min(9, Math.floor(x)), f = x - i;
  const p0 = T[Math.max(0, i - 1)], p1 = T[i], p2 = T[i + 1], p3 = T[Math.min(10, i + 2)];
  return p1 + 0.5 * f * (p2 - p0 + f * (2 * p0 - 5 * p1 + 4 * p2 - p3 + f * (3 * (p1 - p2) + p3 - p0)));
}

function lift(B, a, s, n, k) {
  const F = B.feet[s];
  F.down = false; F.aimed = false; F.join = false;
  F.sx = F.x; F.sy = F.y; F.syaw = F.yaw; F.spitch = F.pitch;
  F.ex = F.ey = F.eh = F.ep = 0; F.u0 = 0;
  F.c0 = B.c; F.c1 = Math.max(n, B.c + 0.6); F.at = n;
  const v = B.v;
  F.lift = (v < 2.6 ? lerp(0.08, 0.14, smooth(0.5, 2.6, v)) : v < 5.8 ? lerp(0.14, 0.55, (v - 2.6) / 3.2) : lerp(0.55, 0.8, smooth(5.8, 8.5, v))) * k;
  F.kick = smooth(1.8, 4, v);
  let scale = 1;
  if (B.kind === STOP && n > B.cPlant) { F.lift = Math.min(F.lift, 0.14 * k); F.kick *= 0.3; }
  else if (B.kind === STOP && n === B.cPlant) { F.lift = Math.min(F.lift, 0.2 * k); F.kick *= 0.5; }
  else if (B.kind === STOP && n >= B.cPlant - 1) { F.lift *= 0.75; F.kick *= 0.8; }
  else if (B.kind === SQUARE && n === B.cPlant && !B.round) { scale = 0.85; F.lift *= scale; }
  // Borrow the stride underneath while the two keep time.
  const i = s * 5, late = (B.c - (n - 2)) - B.duty * 2;
  F.borrow = Math.abs(late) < 0.35 && F.c1 === n ? B.under : 0;
  F.scale = scale;
  F.bx = rx(a, F.x, F.y) - CYC[i]; F.bz = rz(a, F.x, F.y) - CYC[i + 2]; F.bh = F.h - CYC[i + 1] * scale;
}

function joinFeet(B, body, a, fqs, dt, k) {
  const rig = body.rig;
  B.seen = true;
  const known = dt > 0 && body.feet[0].seen;
  for (let s = 0; s < 2; s++) {
    const F = B.feet[s], L = rig.legs[s], K = body.feet[s];
    // The last landing of this foot and the next.
    let last = Math.floor(B.c); if (sideOf(last) !== s) last--;
    F.age = 0; F.aimed = false; F.join = false; F.borrow = 0; F.role = B.planted ? EXIT : BRAKE; F.land = 0.1; F.free = 0;
    F.stay = stayFor(B, B.v);
    const since = B.c - last;
    if (known) {
      qrot(V, 0, fqs[s], 0, 0, 0, 1);
      F.x = K.qx; F.y = K.qy; F.h = K.qh;
      F.yaw = a.heading + Math.atan2(V[0], V[2]);
      F.pitch = clamp(Math.asin(clamp(-V[1], -1, 1)), -0.3, 1.5);
      const down = (K.on || K.qh < 0.04) && since < 1.3;
      if (down) { F.down = true; F.at = last; F.h = 0; F.stay = Math.max(F.stay, since + 0.1); }
      else {
        const x = F.x, y = F.y, h = F.h, pitch = F.pitch;
        // The stride it was in, taken up where it is.
        const stay = Math.min(F.stay, Math.max(0.2, since - 0.1));
        landAt(B, a, s, last, 0, k);
        const back = since / B.rate;
        F.x = F.lx - a.vx * back; F.y = F.ly - a.vy * back; F.h = 0;
        const c = B.c; B.c = last + stay;
        lift(B, a, s, last + 2, k);
        B.c = c;
        F.x = x; F.y = y; F.h = h; F.pitch = pitch; F.spitch = pitch;
        F.join = true; F.u0 = clamp((B.c - F.c0) / (F.c1 - F.c0), 0, 0.95);
        const i = s * 5;
        F.borrow = B.under;
        F.bx = rx(a, x, y) - CYC[i]; F.bz = rz(a, x, y) - CYC[i + 2]; F.bh = h - CYC[i + 1] * F.scale;
      }
      // Where the knee points now.
      const g = body.fk.gp, h = L.th * 3, c = L.ca * 3;
      F.kx = g[c] - g[h]; F.ky = g[c + 1] - g[h + 1]; F.kz = g[c + 2] - g[h + 2];
    } else {
      if (since < F.stay || (B.planted && B.v < 1.2)) {
        if (B.planted && B.v < 1.2) homeAt(B, a, s, k); else landAt(B, a, s, last, 0, k);
        const back = B.planted && B.v < 1.2 ? 0 : since / B.rate;
        F.x = F.lx - a.vx * back; F.y = F.ly - a.vy * back; F.h = 0; F.yaw = F.lyaw; F.pitch = 0.1; F.down = true; F.at = last;
      } else {
        landAt(B, a, s, last, 0, k);
        const back = since / B.rate, stay = F.stay;
        F.x = F.lx - a.vx * back; F.y = F.ly - a.vy * back; F.h = 0; F.yaw = F.lyaw; F.pitch = 0.7;
        const c = B.c; B.c = last + stay;
        lift(B, a, s, last + 2, k);
        B.c = c; F.bx = F.bz = F.bh = 0;
      }
      F.kx = 0; F.ky = -0.4; F.kz = 0.3;
    }
  }
  if (!known && B.planted && B.v < 1.2) B.stand = true;
}

function moveFeet(B, a, dt, k) {
  const sc = a.scale;
  // Coming to rest after a stop, each foot steps only when it must.
  if (!B.stand && B.kind === STOP && B.planted && B.tau > 0.3 && B.c - B.cPlant > 1.2 && B.v < 1.3 && B.feet[0].down && B.feet[1].down) B.stand = true;
  if (B.stand && B.v > 2.2 && B.feet[0].down && B.feet[1].down) {
    // The foot further behind goes first.
    let s = 0, far = -1e9;
    for (let i = 0; i < 2; i++) { const F = B.feet[i], b = -((F.x - a.x) * a.vx + (F.y - a.y) * a.vy); if (b > far) { far = b; s = i; } }
    leaveStand(B, s);
    lift(B, a, s, B.c + 1, k);
  }
  for (let s = 0; s < 2; s++) {
    const F = B.feet[s], O = B.feet[1 - s];
    F.age += dt;
    if (B.stand) {
      if (F.down) {
        F.pitch += (0.12 - F.pitch) * damp(0.08, dt);
        if (O.down && O.age > 0.05 && !B.letting) {
          homeAt(B, a, s, k);
          const off = Math.hypot(F.lx - F.x, F.ly - F.y) / sc, tw = Math.abs(wrap(F.lyaw - F.yaw));
          homeAt(B, a, 1 - s, k);
          const off2 = Math.hypot(O.lx - O.x, O.ly - O.y) / sc;
          homeAt(B, a, s, k);
          if ((off > 0.2 * k || tw > 0.8) && off >= off2 * 0.8) {
            lift(B, a, s, F.at + 2, k); F.role = HOME; F.c0 = 0; F.c1 = 0.22; F.lift = 0.09 * k; F.kick = 0; F.age = 0; F.borrow = 0;
          }
        }
      } else {
        F.c0 += dt;
        homeAt(B, a, s, k);
        swing(B, a, F, s, clamp(F.c0 / F.c1, 0, 1), k);
        if (F.c0 >= F.c1) { F.down = true; F.age = 0; F.h = 0; }
      }
      continue;
    }
    if (F.down) {
      const u = (B.c - F.at) / F.stay;
      const far = Math.hypot(F.x - a.x, F.y - a.y) / sc;
      // The heel comes up as the body passes over.
      const want = lerp(F.land, lerp(0.35, 0.9, smooth(1.5, 6, B.v)), smooth(0.4, 1, u));
      F.pitch += (want - F.pitch) * (dt > 0 ? damp(0.03, dt) : 1);
      // A planted foot pivots a little under a turning body.
      const tw = wrap(a.heading - F.yaw);
      if (Math.abs(tw) > 0.7) F.yaw += (tw - Math.sign(tw) * 0.7) * damp(0.06, dt);
      const held = B.kind === STOP && B.planted && B.v < 1.3 && B.tau > 0.3 && far < 0.6 * k;
      // At a walk one foot stays down.
      const wait = B.v < 3 && !O.down && far < 0.75 * k && (u < 2.2 || (B.v < 2.8 && O.c1 - B.c < 0.5));
      if (((u >= 1 && !held) || (far > (B.v < 3 ? 0.55 : 0.6) * k && u > 0.4)) && !wait) {
        // Held down late, it lands a little late; only much later does it skip.
        let n = F.at + 2; while (n - B.c < (B.v < 3.5 ? 0.15 : 0.6)) n += 2;
        lift(B, a, s, n, k);
      }
    }
    if (!F.down) {
      const span = Math.max(0.2, F.c1 - F.c0), u = clamp((B.c - F.c0) / span, 0, 1);
      const left = Math.max(0, (F.c1 - B.c) / B.rate);
      const px = F.lx, py = F.ly, pyaw = F.lyaw, had = F.aimed;
      landAt(B, a, s, F.at, left, k);
      if (had && u > 0.4 && dt > 0) {
        // Late in the swing the spot settles.
        const e = damp(0.02 + 0.2 * smooth(0.5, 1, u), dt);
        F.lx = px + (F.lx - px) * e; F.ly = py + (F.ly - py) * e; F.lyaw = pyaw + wrap(F.lyaw - pyaw) * e;
      }
      F.aimed = true;
      swing(B, a, F, s, u, k);
      if (u >= 1) { F.down = true; F.h = 0; F.aimed = false; F.age = 0; F.borrow = 0; }
    }
  }
}

function swing(B, a, F, s, u, k) {
  const e = u * u * (3 - 2 * u), kk = F.kick;
  // Along the ground a running stride lags early and reaches past at the end.
  const m = lerp(lerp(u, e, 0.85), curve(GO, u), kk);
  let x = F.sx + (F.lx - F.sx) * m, y = F.sy + (F.ly - F.sy) * m;
  const off = smooth(0, 0.14, u);
  let h = F.lift * lerp(Math.sin(Math.PI * u) * (0.4 + 0.6 * smooth(0, 0.3, u)), Math.max(0, curve(UP, u)), kk) * off;
  let p = lerp(lerp(F.spitch, F.land, smooth(0.1, 0.9, u)), curve(TIP, u) + (F.spitch - TIP[0]) * (1 - smooth(0, 0.3, u)) + (F.land - TIP[10]) * smooth(0.7, 1, u), kk);
  const rest = F.u0 > 0 ? clamp((u - F.u0) / (1 - F.u0), 0, 1) : u;
  if (F.join) { F.join = false; F.ex = F.x - x; F.ey = F.y - y; F.eh = F.h - h; F.ep = F.pitch - p; }
  const keep = 1 - smooth(0, 1, rest);
  x += F.ex * keep; y += F.ey * keep; h = Math.max(0, h + F.eh * keep); p += F.ep * keep;
  if (F.borrow > 0) {
    // The cycle's own swing, carried from where this foot left to where it lands.
    const i = s * 5, sg = s ? -1 : 1;
    const landZ = (0.5 * B.v * (B.duty * 2 / B.rate) + 0.03 * k) * 1.0, landX = sg * 0.06 * k;
    const g = smooth(0, 1, rest), own = 1 - F.free;
    const bx = CYC[i] + F.bx * (1 - g) + (F.ox - landX) * g * own, bz = CYC[i + 2] + F.bz * (1 - g) + clamp(F.oz - landZ, -0.25, 0.15) * g * own;
    const bh = Math.max(0, CYC[i + 1] * F.scale + F.bh * (1 - g)) * (F.u0 > 0 ? 1 : off);
    let X = wx(a, bx, bz), Y = wy(a, bx, bz);
    // Settle exactly on the spot.
    const end = smooth(0.45, 1, rest);
    const fr = F.free * F.borrow;
    X = lerp(X, lerp(F.lx, X, fr), end); Y = lerp(Y, lerp(F.ly, Y, fr), end);
    const b = F.borrow * 0.85;
    x = lerp(x, X, b); y = lerp(y, Y, b);
    h = lerp(h, bh * (1 - smooth(0.8, 1, rest)), b);
    p = lerp(p, clamp(CYC[i + 4], -0.2, 1.5), b * smooth(0, 0.25, rest));
  }
  F.x = x; F.y = y; F.h = h; F.pitch = p;
  F.yaw = F.syaw + wrap(F.lyaw - F.syaw) * e;
}

function footQ(o, a, F) {
  qaxis(Q, 0, 0, 1, 0, wrap(F.yaw - a.heading));
  qaxis(Q2, 0, 1, 0, 0, F.pitch);
  qmul(o, 0, Q, 0, Q2, 0);
}

function placeFeet(B, body, a, P, src, tg, fqs, dt, k) {
  const rig = body.rig, fk = body.fk, r = rig.rest, g = fk.gp;
  const blend = dt > 0 ? smooth(0, 1, B.fw) : 1;
  const letting = B.letting && B.letT >= LET;
  forwardLegs(rig, P, fk);
  for (let s = 0; s < 2; s++) {
    const F = B.feet[s], L = rig.legs[s], K = body.feet[s], o = L.ba * 3, f = fqs[s];
    footQ(F.q, a, F);
    const bx = rx(a, F.x, F.y), bz = rz(a, F.x, F.y);
    if (letting) {
      // Handed back as an offset from where the cycle has it.
      for (let m = 0; m < 4; m++) f[m] = F.q[m];
      qrot(V, 0, f, 0, r[o], r[o + 1], r[o + 2]);
      const fl = Math.max(L.ballH, L.ankleH + V[1] - 0.01), y = Math.max(fl, tg[s * 3 + 1] + V[1]);
      K.o[0] = bx - (tg[s * 3] + V[0]); K.o[2] = bz - (tg[s * 3 + 2] + V[2]); K.o[1] = F.h - (y - fl); K.ov.fill(0);
      K.step = -1; K.lift = 0; K.extra = 0; K.since = 0; K.half = 0.1;
      const con = src.c[s] > 0.5 && y < 0.16;
      K.on = F.down; K.grip = F.down && !con; K.wx = F.x; K.wy = F.y;
      K.qx = F.x; K.qy = F.y; K.qh = F.h;
    } else {
      qnlerp(f, 0, f, 0, F.q, 0, blend);
      qrot(V, 0, f, 0, r[o], r[o + 1], r[o + 2]);
      const fl = Math.max(L.ballH, L.ankleH + V[1] - 0.01);
      tg[s * 3] = bx - V[0]; tg[s * 3 + 1] = fl + F.h - V[1]; tg[s * 3 + 2] = bz - V[2];
      K.o.fill(0); K.ov.fill(0); K.step = -1; K.lift = 0; K.extra = 0; K.since = 0; K.grip = false;
      K.on = F.down; K.wx = F.x; K.wy = F.y;
      src.c[s] = F.down ? 1 : 0;
      P.c[s] = src.c[s];
      // Toes stay flat while the heel is up.
      qaxis(Q, 0, 1, 0, 0, F.down ? -F.pitch * 0.8 : -0.1);
      qnlerp(P.q, L.ba * 4, P.q, L.ba * 4, Q, 0, blend);
    }
    // The knee points over the toes, a little outward in a wide base.
    const h = L.th * 3, sg = s ? -1 : 1;
    let ky = wrap(F.yaw - a.heading) * 0.6 + sg * (0.08 + 0.22 * smooth(0.15, 0.45, Math.abs(bx)));
    ky = clamp(ky, -1.1, 1.1);
    const tx = letting ? bx - V[0] : tg[s * 3], ty = letting ? Math.max(L.ankleH, L.ballH + F.h - V[1]) : tg[s * 3 + 1], tz = letting ? bz - V[2] : tg[s * 3 + 2];
    let ax = tx - g[h], ay = ty - g[h + 1], az = tz - g[h + 2];
    const px = ax * 0.5 + Math.sin(ky) * 0.5, py = ay * 0.5 + 0.05, pz = az * 0.5 + Math.cos(ky) * 0.5;
    const e = dt > 0 ? damp(0.03, dt) : 1;
    F.kx += (px - F.kx) * e; F.ky += (py - F.ky) * e; F.kz += (pz - F.kz) * e;
    AIM[0] = g[h] + F.kx; AIM[1] = g[h + 1] + F.ky; AIM[2] = g[h + 2] + F.kz;
    // Running, the stride's own knee leads.
    AIM[3] = blend * (1 - 0.8 * B.under);
    // Ease into full stretch, so that the knee never snaps.
    const far = Math.hypot(ax, ay, az), from = L.reach * 0.92, room = L.reach * 0.065;
    if (far > from && !letting && !F.down) {
      const q = lerp(1, (from + room * (1 - Math.exp(-(far - from) / room))) / far, smooth(0, 0.08, F.h));
      ax *= q; ay *= q; az *= q;
      tg[s * 3] = g[h] + ax; tg[s * 3 + 1] = g[h + 1] + ay; tg[s * 3 + 2] = g[h + 2] + az;
    }
    solveLeg(rig, P, fk, L, g[h] + ax, g[h + 1] + ay, g[h + 2] + az, 0, f, AIM);
    if (letting) { const c = L.ca * 3; F.kx = g[c] - g[h]; F.ky = g[c + 1] - g[h + 1]; F.kz = g[c + 2] - g[h + 2]; }
  }
  if (letting) { B.hold = false; B.letting = false; B.gone = 1; B.seen = false; B.stand = false; body.age = 0; }
  else body.age = Math.min(body.age, 0.3);
}
