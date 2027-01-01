// Lays a route break over locomotion's pose: hips sink, the trunk leans and
// turns, the arms leave their swing, and on square and stop cuts the feet
// take their own shortening steps onto a plant outside the hips.
import { clamp, smooth, wrap, damp, lerp, qmul, qinvmul, qrot, qaxis, qexp, qnlerp, qbasis } from "../../locomotion/math.js";
import { forwardBones, forwardLegs, forwardBone, solveLeg, rotateGlobal } from "../../locomotion/rig.js";
import { SPEED, SQUARE, STOP, sideOf } from "./body.js";

const R = new Float64Array(4), Q = new Float64Array(4), Q2 = new Float64Array(4), G1 = new Float64Array(4), G2 = new Float64Array(4), FR = new Float64Array(4);
const V = new Float64Array(3), U = new Float64Array(3), W = new Float64Array(3), AIM = new Float64Array(4), D = new Float64Array(6), E6 = new Float64Array(6);
const BRAKE = 0, PLANT = 1, NEXT = 2, EXIT = 3, HOME = 4;

// World to rig.
const rx = (a, X, Y) => (-(X - a.x) * a.sin + (Y - a.y) * a.cos) / a.scale;
const rz = (a, X, Y) => ((X - a.x) * a.cos + (Y - a.y) * a.sin) / a.scale;
const unit = (o, i) => { const l = Math.hypot(o[i], o[i + 1], o[i + 2]) || 1; o[i] /= l; o[i + 1] /= l; o[i + 2] /= l; };

// Called by post.js before the feet are locked. tg: ankle targets; fqs:
// foot turns; src.c: contact.
export function shapeBreak(B, body, a, P, src, tg, fqs, dt) {
  if (!B.live) return;
  const rig = body.rig, fk = body.fk, L0 = rig.legs[0], k = L0.reach / 1.03;
  const w = B.w;
  if (B.hold) {
    if (!B.seen) joinFeet(B, body, a, P, tg, fqs, dt, k);
    B.fw = dt > 0 ? Math.min(1, B.fw + dt / 0.14) : 1;
    moveFeet(B, a, dt, k);
  }
  const fw = B.hold ? smooth(0, 1, B.fw) * (B.letting ? 1 - smooth(0, 0.2, B.letT) : 1) : 0;
  if (w > 1e-3 || fw > 0) trunk(B, rig, P, fk, w, fw, k, a, dt);
  if (B.hold) placeFeet(B, body, a, P, src, tg, fqs, dt, k, fw);
  else {
    if (B.kind === SPEED && w > 1e-3 && !B.hidden) {
      // The outside foot reaches a little wider through a speed cut.
      const s = B.sign > 0 ? 1 : 0, reach = (B.round ? 0.05 : 0.13) * k * smooth(-0.3, -0.05, B.tau) * (1 - smooth(0.1, 0.3, B.tau)) * w;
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
  const bob = -0.022 * k * Math.sin(Math.PI * clamp(u / 0.8, 0, 1)) * smooth(0.5, 3, B.v) * (B.stand ? 0 : 1);
  const hip = tall * 0.93 - B.drop * k + bob;
  if (fw > 0) {
    P.p[1] += (hip - P.p[1]) * fw;
    // The hips ride a little toward the lean, away from the plant.
    const sh = 0.16 * k * fw;
    P.p[0] += (lx * sh - P.p[0]) * fw; P.p[2] += (lz * sh - P.p[2]) * fw;
  }
  P.p[1] -= B.drop * k * w * (1 - fw) * (B.kind === SPEED ? 1 : 0.8);

  chain(rig, P, fk);
  // Steady the hips' swing with the stride.
  const hy = yawOf(g, 12, 22);
  qaxis(R, 0, 0, 1, 0, -hy * 0.6 * w); qmul(P.q, 4, R, 0, P.q, 4);
  chain(rig, P, fk);

  // Chest turn.
  const cy = yawOf(g, 8, 18);
  const goal = B.twist - B.chestIn + cy * 0.3;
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
      const a1 = (Math.atan2(s1, U[0] * W[0] + U[1] * W[1] + U[2] * W[2]) / s1) * 1.35;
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
  if (B.aw > 1e-3) arms(B, rig, P, fk, beat, lx, lz);
}

// ---- Arms, as directions of upper arm and forearm for the left arm
// (x out, y up, z forward) in a frame that turns with the chest.
const LOW = [0.5, -0.84, 0.2, 0.05, -0.45, 0.89]; // low and away from the body
const WIDE = [0.86, -0.42, 0.12, 0.62, 0.12, 0.77]; // flung out for balance
const HIGH = [0.93, -0.12, 0.3, 0.7, 0.3, 0.65];
const TUCK = [0.3, -0.85, 0.42, -0.35, 0.35, 0.87]; // inside arm across
const SHOW = [0.32, -0.8, 0.5, -0.3, 0.62, 0.72]; // hands up in front
function mix6(o, p, t) { if (t > 0) for (let i = 0; i < 6; i++) o[i] += (p[i] - o[i]) * t; }

function arms(B, rig, P, fk, beat, lx, lz) {
  const g = fk.gp, gq = fk.gq, r = rig.rest;
  const chest = yawOf(g, 8, 18);
  // Frame: turned with the chest and half of the lean.
  qaxis(Q, 0, 0, 1, 0, chest); qexp(Q2, 0, lz * 0.5, 0, -lx * 0.5); qmul(FR, 0, Q2, 0, Q, 0);
  const own = B.hold ? smooth(0, 1, B.fw) * (B.letting ? 1 - smooth(0, 0.2, B.letT) : 1) : 0;
  const amp = (0.75 + 0.35 * B.pump) * smooth(0.3, 2.5, B.v);
  for (let s = 0; s < 2; s++) {
    const A = rig.arms[s], sg = s ? -1 : 1, outside = (s === 1) === B.sign > 0;
    // Running swing: the left arm comes forward as the right foot lands.
    const sw = -Math.cos(Math.PI * (beat - s)) * amp;
    const th = 0.05 + 0.62 * sw, fl = th + 1.55 - 0.25 * Math.max(0, -sw);
    D[0] = 0.2; D[1] = -Math.cos(th); D[2] = Math.sin(th);
    D[3] = -0.18; D[4] = -Math.cos(fl); D[5] = Math.sin(fl);
    let w = own;
    const low = B.low * (B.kind === STOP ? 1 : 0.8);
    for (let i = 0; i < 6; i++) E6[i] = LOW[i];
    E6[2] += 0.3 * sw; E6[4] += 0.3 * sw;
    mix6(D, E6, low); w = Math.max(w, low);
    if (outside) { const wd = B.wide * (B.kind === STOP ? 0.5 + 0.5 * B.seed : 1); mix6(D, B.kind === STOP ? HIGH : WIDE, wd); w = Math.max(w, wd); }
    else { const tk = B.wide * (B.kind === STOP ? 0.5 : 0.7); mix6(D, TUCK, tk); w = Math.max(w, tk); }
    mix6(D, SHOW, B.show); w = Math.max(w, B.show);
    w *= B.aw;
    if (w < 1e-3) continue;
    unit(D, 0); unit(D, 3);
    qrot(U, 0, FR, 0, D[0] * sg, D[1], D[2]);
    qrot(W, 0, FR, 0, D[3] * sg, D[4], D[5]);
    forwardBone(rig, P.q, fk, A.up); forwardBone(rig, P.q, fk, A.lo);
    // Upper arm: its bone along U and its elbow hinge square to both.
    frameOf(G1, r, A.lo * 3, r, A.ha * 3, U, W);
    qnlerp(G1, 0, gq, A.up * 4, G1, 0, w);
    qinvmul(P.q, A.up * 4, gq, A.cl * 4, G1, 0);
    forwardBone(rig, P.q, fk, A.up);
    forwardBone(rig, P.q, fk, A.lo);
    frameOf(G2, r, A.ha * 3, r, A.lo * 3, W, U, true);
    qnlerp(G2, 0, gq, A.lo * 4, G2, 0, w);
    qinvmul(P.q, A.lo * 4, gq, A.up * 4, G2, 0);
  }
}

const B0 = new Float64Array(4), B1 = new Float64Array(4);
// Basis with X along (x, y, z) and Z square to it and (p, q, s).
function basis(o, x, y, z, p, q, s, flip) {
  let l = Math.hypot(x, y, z) || 1; x /= l; y /= l; z /= l;
  let nx = y * s - z * q, ny = z * p - x * q, nz = x * q - y * p;
  if (flip) { nx = -nx; ny = -ny; nz = -nz; }
  l = Math.hypot(nx, ny, nz);
  if (l < 1e-4) { nx = 1; ny = 0; nz = 0; l = 1; }
  nx /= l; ny /= l; nz /= l;
  qbasis(o, 0, x, y, z, ny * z - nz * y, nz * x - nx * z, nx * y - ny * x, nx, ny, nz);
}
// The turn that lays rest bone i along d with the hinge toward e.
function frameOf(o, r, i, r2, j, d, e, flip = false) {
  basis(B0, r[i], r[i + 1], r[i + 2], r2[j], r2[j + 1], r2[j + 2], flip);
  basis(B1, d[0], d[1], d[2], e[0], e[1], e[2], flip);
  // o = B1 * conj(B0)
  Q[0] = -B0[0]; Q[1] = -B0[1]; Q[2] = -B0[2]; Q[3] = B0[3];
  qmul(o, 0, B1, 0, Q, 0);
}

// ---- Feet.
const FUT = { x: 0, y: 0, dir: 0, v: 0 };
// Where the body will be `h` seconds on.
function future(B, a, h) {
  const P = B.plan;
  let x = a.x, y = a.y, v = Math.hypot(a.vx, a.vy), dir = v > 0.3 ? Math.atan2(a.vy, a.vx) : B.dir, t = B.tau;
  const n = 4, d = h / n, acc = clamp(B.acc * a.scale, -14, 10);
  for (let i = 0; i < n; i++) {
    if (t < 0 && !B.hidden) {
      // Hold speed until the braking has to begin.
      const dec = Math.max(3, P.decel), need = Math.max(0, v - P.vCut) / dec;
      if (-t <= need + 0.05 || acc < -3) v = Math.max(Math.min(v, P.vCut), v - Math.max(dec, (v - P.vCut) / Math.max(0.05, -t)) * d);
    } else if (t < 0) v = Math.max(0, v + Math.min(0, acc) * d);
    else {
      v = Math.max(0, v + acc * d * (B.kind === STOP && v > 4 ? 0.3 : 1));
      if (!B.hidden && B.kind === SQUARE) {
        if (B.size - B.path > 0.05) dir += clamp(wrap(P.out - dir), -4 * d, 4 * d);
      }
    }
    x += Math.cos(dir) * v * d; y += Math.sin(dir) * v * d; t += d;
  }
  FUT.x = x; FUT.y = y; FUT.dir = dir; FUT.v = v;
  return FUT;
}
// Heading the hips will have `h` seconds on.
const headIn = (B, a, h) => a.heading + clamp(B.headV, -9, 9) * Math.min(h, 0.25) * 0.8;

const stayFor = (v) => lerp(1.15, 0.52, smooth(1.5, 8, v));

// Chooses where foot s lands at step n, `h` seconds from now.
function landAt(B, a, s, n, h, k) {
  const F = B.feet[s], P = B.plan, sc = a.scale * k, sg = s ? -1 : 1;
  const f = future(B, a, h), v = f.v / a.scale, t = B.tau + h;
  const rel = n - B.cPlant, outside = (s === 1) === B.sign > 0;
  let head = headIn(B, a, h);
  const ci = Math.cos(P.in), si = Math.sin(P.in);
  // Inside of the turn.
  const ix = -si * B.sign, iy = ci * B.sign;
  let ox = 0, oy = 0, yaw, role;
  const stay = Math.min(stayFor(v), (0.85 * B.rate) / Math.max(1, v)), reach = clamp(0.5 * v * (stay / B.rate) + 0.08, 0.05, 0.42);
  const cd = Math.cos(f.dir), sd = Math.sin(f.dir);
  // Left of the hips.
  const hx = -Math.sin(head) * sg, hy = Math.cos(head) * sg;
  if (rel < 0) {
    role = BRAKE;
    const near = smooth(-B.span - 0.2, 0, t);
    const fwd = reach + 0.04 + 0.08 * near, lat = lerp(0.08, B.kind === STOP ? 0.24 : 0.17, near);
    ox = cd * fwd + hx * lat; oy = sd * fwd + hy * lat;
    yaw = head + sg * 0.08;
    F.stay = stay;
  } else if (rel === 0 && !B.hidden) {
    role = PLANT;
    const out = outside ? 1 : -0.3;
    if (B.kind === STOP) {
      ox = ci * 0.42 - ix * 0.26 * out; oy = si * 0.42 - iy * 0.26 * out;
      yaw = head + B.sign * 0.25;
      F.stay = 1.4;
    } else {
      const o = B.round ? 0.2 : 0.3, ahead = clamp(0.12 + 0.06 * v, 0.2, 0.42);
      ox = ci * ahead - ix * o * out; oy = si * ahead - iy * o * out;
      yaw = head + B.sign * 0.3;
      F.stay = Math.min(1.05, (0.95 * B.rate) / Math.max(1, v));
    }
  } else if (rel === 0) {
    role = BRAKE;
    ox = cd * (reach + 0.12) + hx * 0.2; oy = sd * (reach + 0.12) + hy * 0.2; yaw = head; F.stay = stay;
  } else if (rel === 1 && B.kind === STOP && !B.hidden) {
    // The other foot comes down wide, toward the way back.
    role = NEXT;
    const co = Math.cos(P.out), so = Math.sin(P.out);
    head = a.heading + wrap(P.in + B.sign * B.total - a.heading) * 0.7;
    const gx = -Math.sin(head) * sg, gy = Math.cos(head) * sg;
    ox = gx * 0.36 + co * 0.12; oy = gy * 0.36 + so * 0.12;
    yaw = head + sg * 0.15; F.stay = 1.3;
  } else {
    role = rel === 1 ? NEXT : EXIT;
    const slow = 1 - smooth(1, 4, v);
    const lat = B.kind === STOP ? lerp(0.14, 0.3, slow) : rel === 1 ? 0.06 : 0.1;
    const fwd = reach * (B.kind === STOP ? 0.9 : 0.95) + 0.05 * slow;
    ox = cd * fwd + hx * lat; oy = sd * fwd + hy * lat;
    yaw = head + sg * 0.12 * slow;
    F.stay = B.kind === STOP ? Math.min(Math.max(stay, 0.85), (0.8 * B.rate) / Math.max(1, v)) : stay;
  }
  F.role = role;
  F.lx = f.x + ox * sc; F.ly = f.y + oy * sc; F.lyaw = yaw;
}

function homeAt(B, a, s, k) {
  const F = B.feet[s], sg = s ? -1 : 1, sc = a.scale * k;
  const head = a.heading + clamp(B.headV, -6, 6) * 0.15, c = Math.cos(head), n = Math.sin(head);
  const lat = 0.31, fwd = 0.1 + (s ? -0.03 : 0.03);
  F.lx = a.x + a.vx * 0.25 + (c * fwd - n * sg * lat) * sc; F.ly = a.y + a.vy * 0.25 + (n * fwd + c * sg * lat) * sc;
  F.lyaw = head + sg * 0.18; F.role = HOME;
}

function lift(B, a, s, n, k) {
  const F = B.feet[s];
  F.down = false; F.joined = false; F.aimed = false;
  F.sx = F.x; F.sy = F.y; F.sh = F.h; F.syaw = F.yaw; F.spitch = F.pitch;
  F.vx = F.vy = F.vh = 0;
  F.c0 = B.c; F.c1 = Math.max(n, B.c + 0.6); F.at = n;
  const v = B.v;
  F.lift = lerp(0.1, 0.5, smooth(1.5, 9, v)) * k;
  F.kick = smooth(3, 8, v);
  if (B.kind === STOP && n >= B.cPlant) { F.lift = Math.min(F.lift, 0.16 * k); F.kick *= 0.3; }
  else if (n >= B.cPlant - 1) { F.lift *= 0.8; F.kick *= 0.7; }
}

function joinFeet(B, body, a, P, tg, fqs, dt, k) {
  const rig = body.rig;
  B.seen = true;
  const known = dt > 0 && body.feet[0].seen;
  for (let s = 0; s < 2; s++) {
    const F = B.feet[s], L = rig.legs[s], K = body.feet[s];
    // The last landing of this foot and the next.
    let last = Math.floor(B.c); if (sideOf(last) !== s) last--;
    F.age = 0; F.joined = false; F.aimed = false; F.role = B.planted ? EXIT : BRAKE;
    if (known) {
      qrot(V, 0, fqs[s], 0, 0, 0, 1);
      F.x = K.qx; F.y = K.qy; F.h = K.qh;
      F.yaw = a.heading + Math.atan2(V[0], V[2]);
      F.pitch = clamp(Math.asin(clamp(-V[1], -1, 1)), -0.3, 1.3);
      const down = (K.on || K.qh < 0.04) && B.c - last < 1.2;
      F.stay = stayFor(B.v);
      if (down) { F.down = true; F.at = last; F.h = 0; F.stay = Math.max(F.stay, B.c - last + 0.15); }
      else {
        lift(B, a, s, last + 2, k);
        F.joined = true;
        // Carry on the way it was going.
        F.vx = (K.vz * a.cos - K.vx * a.sin) * a.scale; F.vy = (K.vz * a.sin + K.vx * a.cos) * a.scale;
        F.lift = Math.max(0.08 * k, Math.min(F.lift, 0.3 * k) * (1 - smooth(0.1, 0.4, F.h)));
        F.kick = 0;
      }
      // Where the knee points now.
      const g = body.fk.gp, h = L.th * 3, c = L.ca * 3;
      F.kx = g[c] - g[h]; F.ky = g[c + 1] - g[h + 1]; F.kz = g[c + 2] - g[h + 2];
    } else {
      F.stay = stayFor(B.v);
      const since = B.c - last;
      if (since < F.stay || (B.planted && B.v < 1)) {
        if (B.planted && B.v < 1.2) homeAt(B, a, s, k); else landAt(B, a, s, last, 0, k);
        const back = B.planted && B.v < 1.2 ? 0 : since / B.rate;
        F.x = F.lx - a.vx * back; F.y = F.ly - a.vy * back; F.h = 0; F.yaw = F.lyaw; F.pitch = 0.1; F.down = true; F.at = last;
      } else {
        landAt(B, a, s, last, 0, k);
        const back = since / B.rate, stay = F.stay;
        F.x = F.lx - a.vx * back; F.y = F.ly - a.vy * back; F.h = 0; F.yaw = F.lyaw; F.pitch = 0.6;
        lift(B, a, s, last + 2, k); F.c0 = last + stay;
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
    B.stand = false;
    // The foot further behind goes first.
    let s = 0, far = -1e9;
    for (let i = 0; i < 2; i++) { const F = B.feet[i], b = -((F.x - a.x) * a.vx + (F.y - a.y) * a.vy); if (b > far) { far = b; s = i; } }
    let n = Math.ceil(B.c); if (sideOf(n) === s) n++;
    B.c = n; // the other foot counts as just landed
    B.feet[1 - s].at = n; B.feet[1 - s].stay = 1.1; B.feet[1 - s].role = EXIT;
    lift(B, a, s, n + 1, k);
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
            lift(B, a, s, F.at + 2, k); F.role = HOME; F.c0 = 0; F.c1 = 0.2; F.lift = 0.09 * k; F.kick = 0; F.age = 0;
          }
        }
      } else {
        F.c0 += dt;
        homeAt(B, a, s, k);
        swing(B, a, F, clamp(F.c0 / F.c1, 0, 1), F.c1);
        if (F.c0 >= F.c1) { F.down = true; F.age = 0; F.h = 0; }
      }
      continue;
    }
    if (F.down) {
      const u = (B.c - F.at) / F.stay;
      const far = Math.hypot(F.x - a.x, F.y - a.y) / sc;
      // The heel comes up as the body passes over.
      const want = lerp(F.role === PLANT ? 0.05 : 0.12, B.v > 2 ? 0.75 : 0.3, smooth(0.45, 1, u));
      F.pitch += (want - F.pitch) * (dt > 0 ? damp(0.03, dt) : 1);
      // A planted foot pivots a little under a turning body.
      const tw = wrap(a.heading - F.yaw);
      if (Math.abs(tw) > 0.7) F.yaw += (tw - Math.sign(tw) * 0.7) * damp(0.06, dt);
      const held = B.kind === STOP && B.planted && B.v < 1.3 && B.tau > 0.3 && far < 0.6 * k;
      if ((u >= 1 && !held) || (far > 0.62 * k && u > 0.3)) {
        let n = F.at + 2; while (n - B.c < 0.6) n += 2;
        lift(B, a, s, n, k);
      }
    }
    if (!F.down) {
      const span = Math.max(0.2, F.c1 - F.c0), u = clamp((B.c - F.c0) / span, 0, 1);
      const left = Math.max(0, (F.c1 - B.c) / B.rate);
      const px = F.lx, py = F.ly, pyaw = F.lyaw, had = F.age > 0 && u > 0.05 && F.aimed;
      landAt(B, a, s, F.at, left, k);
      if (had && u > 0.5) {
        // Late in the swing the spot settles.
        const e = damp(0.02 + 0.2 * smooth(0.6, 1, u), dt);
        F.lx = px + (F.lx - px) * e; F.ly = py + (F.ly - py) * e; F.lyaw = pyaw + wrap(F.lyaw - pyaw) * e;
      }
      F.aimed = true;
      swing(B, a, F, u, span / B.rate);
      if (u >= 1) { F.down = true; F.h = 0; F.x = F.lx; F.y = F.ly; F.aimed = false; F.age = 0; }
    }
  }
}

function swing(B, a, F, u, dur) {
  // Along the ground: eased at both ends, a running stride lagging early.
  const e = u * u * (3 - 2 * u), lagU = u * u * (2.4 - 1.4 * u);
  const m = lerp(lerp(u, e, 0.7), lagU, F.kick * 0.35);
  let x = F.sx + (F.lx - F.sx) * m, y = F.sy + (F.ly - F.sy) * m;
  if (F.joined) {
    // Hermite from the motion it had.
    const u2 = u * u, u3 = u2 * u, h00 = 2 * u3 - 3 * u2 + 1, h10 = u3 - 2 * u2 + u, h01 = 3 * u2 - 2 * u3, h11 = u3 - u2;
    x = h00 * F.sx + h10 * F.vx * dur + h01 * F.lx + h11 * a.vx * 0.3 * dur;
    y = h00 * F.sy + h10 * F.vy * dur + h01 * F.ly + h11 * a.vy * 0.3 * dur;
  }
  F.x = x; F.y = y;
  // Height: quick off the ground, peaking early in a run.
  const pk = lerp(0.5, 0.36, F.kick), q = u < pk ? (0.5 * u) / pk : 0.5 + (0.5 * (u - pk)) / (1 - pk);
  F.h = F.sh * (1 - smooth(0, 1, u)) + F.lift * Math.sin(Math.PI * q);
  F.yaw = F.syaw + wrap(F.lyaw - F.syaw) * e;
  F.pitch = lerp(F.spitch, 0.1, smooth(0.2, 0.95, u)) + 0.5 * F.kick * Math.sin(Math.PI * Math.min(1, u * 1.4));
}

function footQ(o, a, F) {
  qaxis(Q, 0, 0, 1, 0, wrap(F.yaw - a.heading));
  qaxis(Q2, 0, 1, 0, 0, F.pitch);
  qmul(o, 0, Q, 0, Q2, 0);
}

function placeFeet(B, body, a, P, src, tg, fqs, dt, k, fw) {
  const rig = body.rig, fk = body.fk, r = rig.rest, g = fk.gp;
  const blend = dt > 0 ? smooth(0, 1, B.fw) : 1;
  const letting = B.letting && B.letT >= 0.2;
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
    let ky = wrap(F.yaw - a.heading) * 0.6 + sg * (0.1 + 0.25 * smooth(0.15, 0.4, Math.abs(bx)));
    ky = clamp(ky, -1.1, 1.1);
    const ax = tg[s * 3] - g[h], ay = tg[s * 3 + 1] - g[h + 1], az = tg[s * 3 + 2] - g[h + 2];
    const px = ax * 0.5 + Math.sin(ky) * 0.5, py = ay * 0.5 + 0.05, pz = az * 0.5 + Math.cos(ky) * 0.5;
    const e = dt > 0 ? (blend < 1 ? blend * 0.5 + 0.05 : damp(0.02, dt)) : 1;
    F.kx += (px - F.kx) * e; F.ky += (py - F.ky) * e; F.kz += (pz - F.kz) * e;
    AIM[0] = g[h] + F.kx; AIM[1] = g[h + 1] + F.ky; AIM[2] = g[h + 2] + F.kz; AIM[3] = 1;
    const tx = letting ? bx - V[0] : tg[s * 3], ty = letting ? Math.max(L.ankleH, L.ballH + F.h - V[1]) : tg[s * 3 + 1], tz = letting ? bz - V[2] : tg[s * 3 + 2];
    solveLeg(rig, P, fk, L, tx, ty, tz, 0, f, AIM);
  }
  if (letting) { B.hold = false; B.letting = false; B.gone = 1; B.seen = false; B.stand = false; body.age = 0; }
  else if (blend < 1) body.age = Math.min(body.age, 0.3);
}
