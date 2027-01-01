// Lays a route break over locomotion's pose: hips sink, the trunk leans and
// turns, the arms leave their swing, and on square and stop cuts the feet
// take their own shortening steps onto a plant outside the hips.
import { hypot2, hypot3 } from "../../../../js/gameday/hypot.js";
import { clamp, smooth, wrap, damp, lerp, qmul, qrot, qaxis, qexp, qnlerp, qfromto } from "../../locomotion/math.js";
import { forwardBones, forwardLegs, forwardBone, solveLeg, rotateGlobal } from "../../locomotion/rig.js";
import { SPEED, SQUARE, STOP, sideOf, leaveStand, hipsIn, surgeAt, driveWay, driveLeft } from "./body.js";

const R = new Float64Array(4), Q = new Float64Array(4), Q2 = new Float64Array(4), FR = new Float64Array(4), FR2 = new Float64Array(4);
const V = new Float64Array(3), U = new Float64Array(3), W = new Float64Array(3), AIM = new Float64Array(4), D = new Float64Array(6), E6 = new Float64Array(6);
const CYC = new Float64Array(10); // the cycle's own feet: x, h, z in rig space, yaw, pitch
const BRAKE = 0, PLANT = 1, NEXT = 2, EXIT = 3, HOME = 4;
const LET = 0.24;

// World to rig and back.
const rx = (a, X, Y) => (-(X - a.x) * a.sin + (Y - a.y) * a.cos) / a.scale;
const rz = (a, X, Y) => ((X - a.x) * a.cos + (Y - a.y) * a.sin) / a.scale;
const wx = (a, x, z) => a.x + (z * a.cos - x * a.sin) * a.scale;
const wy = (a, x, z) => a.y + (z * a.sin + x * a.cos) * a.scale;
const unit = (o, i) => { const l = hypot3(o[i], o[i + 1], o[i + 2]) || 1; o[i] /= l; o[i + 1] /= l; o[i + 2] /= l; };

// Called by post.js before the feet are locked. tg: ankle targets; fqs:
// foot turns; src.c: contact.
export function shapeBreak(B, body, a, P, src, tg, fqs, dt) {
  if (!B.live) return;
  const rig = body.rig, fk = body.fk, L0 = rig.legs[0], k = L0.reach / 1.03;
  const w = B.w;
  if (B.hold) {
    const st = a.sel.st;
    // How far the cycle underneath can lend its stride.
    const off = Math.abs(Math.atan2(a.lvx, a.lvz));
    let fit = st.mode === "loco" && st.sector === 0 ? smooth(2, 3.5, B.v) * (1 - smooth(0.6, 1.1, off)) : 0;
    // The last braking steps and the cut itself are the break's own.
    if (B.kind === STOP) fit *= 1 - smooth(-B.span - 0.3, -B.span + 0.1, B.tau);
    else if (!B.round) fit *= Math.max(1 - smooth(-B.span - 0.2, -B.span + 0.15, B.tau), smooth(0.45, 0.75, B.tau));
    // Coming in, less of the swing is borrowed from a driven stride, which
    // changes shape as he lets go of it, and from one the step clock plays
    // faster than its own cadence. How long a foot stays down still follows it.
    B.timed = !B.seen ? fit : B.timed + (fit - B.timed) * damp(0.06, dt);
    if (B.tau < 0) {
      fit *= 1 - 0.7 * st.drive;
      if (st.freq > 0) fit *= 1 - 0.7 * smooth(1.08, 1.25, B.rate / (st.freq * 2));
    }
    B.under = !B.seen ? fit : B.under + (fit - B.under) * damp(0.06, dt);
    // The stride underneath is read only while something borrows from it.
    if (fit === 0 && B.under < 1e-3) B.under = 0;
    if (B.under > 0 || !B.seen || B.letting || B.feet[0].borrow > 0 || B.feet[1].borrow > 0 || B.feet[0].meet > 0 || B.feet[1].meet > 0) readCycle(rig, tg, fqs);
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
        // The way the knee bent, carried round with the leg.
        AIM[0] = fk.gp[h] + (x - fk.gp[h]) * 0.5 + F.kx; AIM[1] = fk.gp[h + 1] + (y - fk.gp[h + 1]) * 0.5 + F.ky; AIM[2] = fk.gp[h + 2] + (z - fk.gp[h + 2]) * 0.5 + F.kz;
        AIM[3] = smooth(0.3, 1, B.gone) * F.kw;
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
// Only the hips and the shoulders are read here; post.js places the rest.
function hips(rig, P, fk) {
  const gq = fk.gq, gp = fk.gp, q = P.q;
  gq[4] = q[4]; gq[5] = q[5]; gq[6] = q[6]; gq[7] = q[7];
  gp[3] = P.p[0]; gp[4] = P.p[1]; gp[5] = P.p[2];
  forwardBone(rig, q, fk, 12); forwardBone(rig, q, fk, 22);
}
function shoulders(rig, P, fk) {
  forwardBone(rig, P.q, fk, 7); forwardBone(rig, P.q, fk, 8);
  forwardBones(rig, P.q, fk, 17, 19);
}
function chain(rig, P, fk) {
  forwardBones(rig, P.q, fk, 2, 5);
  shoulders(rig, P, fk);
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
    // The hips sit back from braking feet and ride away from the plant.
    const sh = 0.1 * k, hx = (-B.ox * a.sin + B.oy * a.cos) * k, hz = (B.ox * a.cos + B.oy * a.sin) * k;
    P.p[0] += (lx * sh + hx - P.p[0]) * fw; P.p[2] += (lz * sh + hz - P.p[2]) * fw;
  }
  P.p[1] -= B.drop * k * w * (1 - fw) * (B.kind === SPEED ? 1 : 0.8);

  hips(rig, P, fk);
  // Steady the hips' swing with the stride.
  const hy = yawOf(g, 12, 22);
  qaxis(R, 0, 0, 1, 0, -hy * 0.6 * w); qmul(P.q, 4, R, 0, P.q, 4);
  hips(rig, P, fk); chain(rig, P, fk);

  // Chest turn.
  const cy = yawOf(g, 8, 18);
  const goal = B.twist - B.chestIn + cy * 0.25;
  const turn = clamp(wrap(goal - cy), -1.2, 1.2) * w;
  if (Math.abs(turn) > 1e-4) { for (let i = 0; i < 3; i++) bendAt(rig, P, fk, 2 + i, 0, turn * SHARE[i], 0); shoulders(rig, P, fk); }

  // Lean. Part from the hips, the rest up the back.
  torso(g, U);
  const mag = hypot2(lx, lz), sn = mag > 1e-5 ? Math.sin(mag) / mag : 0;
  const lw = w * B.leanW;
  W[0] = lerp(U[0], lx * sn, lw); W[1] = lerp(U[1], Math.cos(mag), lw); W[2] = lerp(U[2], lz * sn, lw); unit(W, 0);
  let ax = U[1] * W[2] - U[2] * W[1], ay = U[2] * W[0] - U[0] * W[2], az = U[0] * W[1] - U[1] * W[0];
  const s0 = hypot3(ax, ay, az);
  if (s0 > 1e-5) {
    const ang = Math.atan2(s0, U[0] * W[0] + U[1] * W[1] + U[2] * W[2]) / s0;
    ax *= ang; ay *= ang; az *= ang;
    // Banking, the hips tip with the trunk so the body is one line.
    const hp = lerp(B.kind === SPEED ? 0.5 : 0.4, 0.85, B.bank);
    qexp(R, 0, ax * hp, ay * hp, az * hp); qmul(P.q, 4, R, 0, P.q, 4);
    hips(rig, P, fk);
    // What is left goes into the lower back, which carries most of the trunk.
    qrot(U, 0, R, 0, U[0], U[1], U[2]);
    let bx = U[1] * W[2] - U[2] * W[1], by = U[2] * W[0] - U[0] * W[2], bz = U[0] * W[1] - U[1] * W[0];
    const s1 = hypot3(bx, by, bz);
    if (s1 > 1e-5) {
      const a1 = (Math.atan2(s1, U[0] * W[0] + U[1] * W[1] + U[2] * W[2]) / s1) * 1.3;
      bx *= a1; by *= a1; bz *= a1;
      bendAt(rig, P, fk, 2, bx * 0.5, by * 0.5, bz * 0.5);
      bendAt(rig, P, fk, 3, bx * 0.3, by * 0.3, bz * 0.3);
      bendAt(rig, P, fk, 4, bx * 0.2, by * 0.2, bz * 0.2);
    } else forwardBones(rig, P.q, fk, 2, 5);
    shoulders(rig, P, fk);
    // The head stays nearer level.
    const lv = lerp(1, 0.5, B.bank);
    bendAt(rig, P, fk, 5, -ax * 0.25 * lv, 0, -az * 0.25 * lv);
    bendAt(rig, P, fk, 6, -ax * 0.3 * lv, 0, -az * 0.3 * lv);
  }

  // Head.
  const ew = B.ew, chest = yawOf(g, 8, 18);
  if (ew > 1e-3) {
    if (!(s0 > 1e-5)) forwardBones(rig, P.q, fk, 5, 7);
    qrot(V, 0, fk.gq, 24, 0, 0, 1);
    const now = Math.atan2(V[0], V[2]);
    const want = chest + clamp(B.look, -1.15, 1.15) - B.lookIn;
    const d = clamp(wrap(want - now), -1.3, 1.3) * ew;
    bendAt(rig, P, fk, 5, 0, d * 0.4, 0);
    bendAt(rig, P, fk, 6, 0, d * 0.6, 0);
  }
  arms(B, rig, P, fk, chest, beat, lx, lz, dt, a.heading);
}

// ---- Arms, as directions of upper arm and forearm for the left arm
// (x out, y up, z forward) in a frame that turns with the chest. The
// stride's own swing carries on underneath.
const LOW = [0.5, -0.85, 0.05, 0.15, -0.2, 0.97]; // elbows out and bent
const WIDE = [0.86, -0.32, -0.4, 0.8, 0.15, 0.58]; // flung out and back for balance
const OPEN = [0.75, -0.62, -0.2, 0.55, 0.1, 0.83]; // opened out through a slant
const HIGH = [0.95, -0.26, -0.12, 0.6, 0.35, 0.72]; // out near shoulder height on a stop, elbow bent
const TUCK = [0.22, -0.95, 0.2, -0.2, 0.35, 0.92]; // inside arm bent across the front
const SHOW = [0.4, -0.88, 0.25, 0.0, -0.15, 0.98]; // hands ready in front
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

function arms(B, rig, P, fk, chest, beat, lx, lz, dt, heading) {
  const keep = B.armOff;
  // Arms left to their own swing.
  if (B.low + B.wide + B.show < 1e-4 && B.go <= 0.01) {
    let most = 0;
    for (let i = 0; i < 12; i++) most += Math.abs(keep[i]);
    if (most < 1e-4) { if (most > 0) keep.fill(0); return; }
  }
  // Frame: turned with the chest and half of the lean.
  const stop = B.kind === STOP, tilt = stop ? 0.25 : 0.3;
  qaxis(Q, 0, 0, 1, 0, chest); qexp(Q2, 0, lz * tilt, 0, -lx * tilt); qmul(FR, 0, Q2, 0, Q, 0);
  const amp = 0.8 * Math.max(smooth(0.5, 3, B.v), B.go), e = dt > 0 ? damp(0.035, dt) : 1;
  for (let s = 0; s < 2; s++) {
    const A = rig.arms[s], sg = s ? -1 : 1, outside = (s === 1) === B.sign > 0;
    // The left arm comes forward as the right foot lands.
    const sw = -Math.cos(Math.PI * (beat - s)) * amp;
    for (let i = 0; i < 6; i++) E6[i] = LOW[i];
    E6[2] += 0.6 * sw; E6[4] += 0.45 * sw; E6[5] += 0.2 * sw;
    for (let i = 0; i < 6; i++) D[i] = E6[i];
    let w = B.low * (stop ? 0.95 : 0.8);
    if (B.go > 0.01) {
      // Driving back out of a stop, both arms pump hard.
      const q = -Math.cos(Math.PI * (beat - s));
      E6[0] = 0.2; E6[1] = -0.8; E6[2] = 0.15 + 1.15 * q; E6[3] = -0.15; E6[4] = 0.25 + 0.9 * q; E6[5] = 0.85 - 0.25 * q;
      w = mix6(w, E6, B.go * 0.95);
    }
    if (outside) {
      w = mix6(w, stop ? HIGH : B.kind === SPEED ? OPEN : WIDE, B.wide * (stop ? 0.92 + 0.08 * B.seed : 1));
      // Even flung out, the arm keeps a little of the stride.
      D[2] += 0.2 * sw * B.wide; D[4] += 0.3 * sw * B.wide;
    } else {
      // The inside arm keeps working in front of the body.
      const q = -Math.cos(Math.PI * (beat - s));
      for (let i = 0; i < 6; i++) E6[i] = TUCK[i];
      E6[2] += 0.6 * q; E6[4] += 0.4 * q;
      w = mix6(w, E6, B.wide * (stop ? 1 : 0.8));
    }
    w = mix6(w, SHOW, B.show * 0.7) * B.aw;
    unit(D, 0); unit(D, 3);
    let fr = FR;
    if (outside && B.kind === SQUARE && B.wide > 0.01) {
      // The flung arm trails away from the new line, behind the turning chest.
      const lag = clamp(wrap(heading + chest - B.plan.in) * B.sign * 0.5, 0, 0.7) * B.wide;
      qaxis(Q, 0, 0, 1, 0, chest - B.sign * lag); qmul(FR2, 0, Q2, 0, Q, 0); fr = FR2;
    }
    qrot(U, 0, fr, 0, D[0] * sg, D[1], D[2]);
    qrot(W, 0, fr, 0, D[3] * sg, D[4], D[5]);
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
  let x = a.x, y = a.y, v = hypot2(a.vx, a.vy), dir = v > 0.3 ? Math.atan2(a.vy, a.vx) : B.dir, t = B.tau;
  const n = 4, d = h / n, acc = clamp(B.acc * a.scale, -14, 10);
  const curve = B.curved ? P.curve : 4, bendFrom = B.curved ? -B.arc : 0;
  for (let i = 0; i < n; i++) {
    if (t < 0 && !B.hidden) {
      // Hold speed until the braking has to begin.
      const dec = Math.max(1.5, P.decel), need = Math.max(0, v - P.vCut) / dec;
      if (-t <= need + 0.05 || acc < -1.5) v = Math.max(Math.min(v, P.vCut), v - Math.max(dec, Math.min(dec * 1.5, (v - P.vCut) / Math.max(0.05, -t))) * d);
    } else if (t < 0) v = Math.max(0, v + Math.min(0, acc) * d);
    else if (B.kind === STOP) v = Math.max(0, v + (t < 0.3 && P.back > 1 && !P.edge && P.soft ? Math.max(acc, 1.5) : acc) * d * (v > 3 ? 0.3 : 0.7));
    else v = Math.max(0, v + (P.soft ? clamp(acc, -4, 4) : clamp(acc, -6, 10)) * d * 0.6);
    if (!B.hidden && B.kind === SQUARE && t >= bendFrom && B.size - B.path > 0.05) dir += clamp(wrap(P.out - dir), -curve * d, curve * d);
    else if (!B.hidden && B.kind === STOP && t > 0 && v > 0.8 && B.path > 0.05 && B.size - B.path > 0.05) dir += B.sign * Math.min(B.size - B.path, 2.5 * d);
    x += Math.cos(dir) * v * d; y += Math.sin(dir) * v * d; t += d;
  }
  FUT.x = x; FUT.y = y; FUT.dir = dir; FUT.v = v;
  return FUT;
}

// Steps a foot stays down at speed v.
function stayFor(B, v) {
  const own = lerp(1.2, 0.55, smooth(1.2, 7, v));
  const cyc = clamp(B.duty * 2, 0.45, 1.2);
  return Math.min(lerp(own, cyc, B.timed), (1.0 * B.rate) / Math.max(1, v));
}

// Which way from the hips foot s goes in the split after a stop. The foot
// on the outside of the turn ends behind him and the other ahead, toward
// the passer; both stay out on their own side of the turned hips.
const AX = new Float64Array(2);
function splitAxis(B, s, back) {
  const fin = B.plan.in + B.sign * B.total, sg = s ? -1 : 1, c = Math.cos(fin), n = Math.sin(fin);
  const outside = (s === 1) === B.sign > 0;
  const along = (outside ? -1 : 1) * lerp(0.25, 1, back), side = lerp(1, 0.3, back);
  // Either side of the line he came in on as well, so the legs never cross.
  const ci = Math.cos(B.plan.in), si = Math.sin(B.plan.in), w = 0.45 * back * sg;
  const x = c * along - n * sg * side - si * w, y = n * along + c * sg * side + ci * w, l = hypot2(x, y) || 1;
  AX[0] = x / l; AX[1] = y / l;
}

// Chooses where foot s lands at step n, `h` seconds from now.
function landAt(B, a, s, n, h, k) {
  const F = B.feet[s], P = B.plan, sc = a.scale * k, sg = s ? -1 : 1;
  const f = future(B, a, h), v = f.v / a.scale;
  const rel = n - B.cPlant, outside = (s === 1) === B.sign > 0;
  let head = hipsIn(B, a, h);
  const cd = Math.cos(f.dir), sd = Math.sin(f.dir);
  const stay = stayFor(B, v), stop = B.kind === STOP, firm = B.kind === SQUARE && !B.round;
  // The ball of the foot lands half a stance ahead.
  const reach = clamp(0.5 * v * (stay / B.rate) / k + 0.03, 0.04, 0.5);
  let ox = 0, oy = 0, yaw, role;
  // Left of the hips.
  let hx = -Math.sin(head) * sg, hy = Math.cos(head) * sg;
  F.land = 0.1; F.free = 0;
  if (rel < 0) {
    role = BRAKE;
    const near = 1 - clamp(-rel / B.steps, 0, 1), on = smooth(-0.3, 0.4, 1 - (-rel - 1) / B.steps);
    // Braking feet reach out ahead of the hips and land wide.
    const more = stop ? lerp(0.12, 0.34, on) : B.round ? 0.04 : 0.06 * on;
    const fwd = Math.min(stop ? 0.52 : 0.45, reach + more), lat = lerp(0.09, stop ? lerp(0.2, 0.32, near) : B.round ? 0.15 : lerp(0.24, 0.28, near), on);
    if (stop) {
      // Either side of the line he came in on, however the hips turn.
      const mix = 0.6 * near;
      let sx = lerp(-sd * sg, hx, mix), sy = lerp(cd * sg, hy, mix);
      const l = hypot2(sx, sy) || 1; sx /= l; sy /= l;
      ox = cd * fwd + sx * lat; oy = sd * fwd + sy * lat;
    } else { ox = cd * fwd + hx * lat; oy = sd * fwd + hy * lat; }
    yaw = head + sg * (0.06 + 0.1 * on);
    F.stay = stop ? (rel === -1 ? 0.8 : Math.min(1.15, Math.max(stay * 1.15, (0.8 * B.rate) / Math.max(1, v))))
      : firm ? Math.min(1.1, Math.max(stay * 1.05, (0.9 * B.rate) / Math.max(1, v))) : stay * 1.05;
    F.land = lerp(0.02, -0.2, on);
  } else if (rel === 0 && !B.hidden) {
    role = PLANT;
    const out = outside ? 1 : -0.4;
    if (B.kind === STOP) {
      // Out past the hips along the line he came in on, and on its own side
      // of the hips once they have come round.
      const back = smooth(0.4, 1.2, P.back) * (P.edge ? 0.4 : 1);
      splitAxis(B, s, back);
      // Centred where he will be while the split holds.
      const carry = clamp(v * 0.12, 0, 0.25), r = 0.6, way = driveWay(B, f.dir, v), on = -0.2 * B.surge * back;
      ox = AX[0] * r + cd * carry + Math.cos(way) * on; oy = AX[1] * r + sd * carry + Math.sin(way) * on;
      const far = hypot2(ox, oy);
      if (far > 0.72) { ox *= 0.72 / far; oy *= 0.72 / far; }
      yaw = head + B.sign * 0.3;
      F.stay = lerp(1.9, lerp(1.6, 1.5, smooth(1, 2.5, v)), back);
    } else {
      // Wide outside the hips, against the way he will go.
      const way = firm ? f.dir + B.sign * 0.2 : f.dir;
      const ix = -Math.sin(way) * B.sign, iy = Math.cos(way) * B.sign;
      const o = B.round ? 0.24 : 0.38, ahead = clamp(reach * 0.8, 0.16, 0.32);
      ox = cd * ahead - ix * o * out; oy = sd * ahead - iy * o * out;
      yaw = head + B.sign * 0.25;
      F.stay = Math.min(stay * (firm ? 1.8 : 1.3), ((firm ? 1.0 : 0.95) * B.rate) / Math.max(1, v));
    }
    F.land = 0.05;
  } else if (rel === 0) {
    role = BRAKE;
    ox = cd * (reach + 0.1) + hx * 0.18; oy = sd * (reach + 0.1) + hy * 0.18; yaw = head; F.stay = stay;
  } else if (rel === 1 && B.kind === STOP && !B.hidden) {
    // The other foot opens toward the passer, on its own side of the turned
    // hips and well apart from the plant.
    role = NEXT;
    head = hipsIn(B, a, h + 0.2);
    hx = -Math.sin(head) * sg; hy = Math.cos(head) * sg;
    const back = smooth(0.4, 1.2, P.back) * (P.edge ? 0.4 : 1);
    // Across the hips from the plant.
    splitAxis(B, s, back);
    const drift = clamp(v * 0.14, 0, 0.3) * (1 - back);
    const O = B.feet[1 - s], px = ((O.down ? O.x : O.lx) - f.x) / sc - cd * drift, py = ((O.down ? O.y : O.ly) - f.y) / sc - sd * drift;
    const pl = hypot2(px, py) || 1;
    const dx = AX[0] - (px / pl) * 0.5, dy = AX[1] - (py / pl) * 0.5, dl = hypot2(dx, dy) || 1;
    const r = clamp(1.1 - pl, lerp(0.5, 0.36, back), lerp(0.6, 0.46, back));
    ox = (dx / dl) * r; oy = (dy / dl) * r;
    // Never on the wrong side of the hips.
    const across = ox * hx + oy * hy;
    if (across < 0.15) { ox += hx * (0.15 - across); oy += hy * (0.15 - across); }
    const far = hypot2(ox, oy);
    if (far > 0.64) { ox *= 0.64 / far; oy *= 0.64 / far; }
    ox += cd * drift; oy += sd * drift;
    yaw = head + sg * lerp(0.15, 0.05, back); F.stay = lerp(2.1, lerp(1.3, 1.2, smooth(1, 2.5, v)), back);
  } else {
    role = rel === 1 ? NEXT : EXIT;
    const slow = 1 - smooth(1, 4, v);
    if (stop) {
      const g = Math.max(B.go, B.surge * smooth(0.1, 0.3, B.tau + h) * driveLeft(B, B.tau + h * 0.5) * (B.hidden ? 0 : 1)), lat = lerp(lerp(0.13, 0.34, 1 - smooth(1.5, 4.5, v)), 0.12, g), fwd = reach * 0.9 + 0.06 * slow;
      ox = cd * fwd + hx * lat; oy = sd * fwd + hy * lat;
      if (g > 0.01) {
        // Driving back, long strides along the line to the passer even
        // while his path is still coming round.
        const way = driveWay(B, f.dir, v), wc = Math.cos(way), ws = Math.sin(way);
        const on = surgeAt(B, B.tau + h), wl = lat + 0.05 * (1 - smooth(2, 5, rel));
        let at = on + Math.max(fwd, lerp(0.26, 0.34, smooth(0.6, 2.5, v)));
        // A full stride past the foot he pushes off.
        const O = B.feet[1 - s], from = ((O.down ? O.x : O.lx) - f.x) / sc * wc + ((O.down ? O.y : O.ly) - f.y) / sc * ws;
        at = Math.min(0.62, Math.max(at, from + lerp(0.75, 0.6, smooth(2, 4, rel))));
        const gx = wc * at + hx * wl, gy = ws * at + hy * wl;
        ox = lerp(ox, gx, g); oy = lerp(oy, gy, g);
      }
      yaw = head + sg * 0.12 * slow * (1 - g);
      F.stay = lerp(Math.min(Math.max(stay, 1.1), Math.max(0.6, (0.85 * B.rate) / Math.max(1, v))), clamp((1.0 * B.rate) / Math.max(1, v), 1.0, 1.15), g);
    } else {
      // The step after the plant crosses onto the new line.
      const lat = rel === 1 ? (firm ? 0.2 : 0.12) : 0.07, fwd = reach * (rel === 1 ? (firm ? 1.1 : 0.95) : 1);
      ox = cd * fwd + hx * lat; oy = sd * fwd + hy * lat;
      if (firm && rel <= 3) {
        // Feet stay outside the banked body for a stride or two.
        const o = rel === 1 ? 0.1 : rel === 2 ? 0.14 : 0.06;
        ox += sd * B.sign * o; oy -= cd * B.sign * o;
      }
      yaw = head;
      F.stay = firm && rel <= 2 ? Math.min(1.0, (0.9 * B.rate) / Math.max(1, v)) : stay;
      F.free = B.under * (rel >= 2 ? 1 : 0.4);
    }
  }
  if (B.letting && B.kind === STOP) F.free = B.under;
  F.role = role;
  F.lx = f.x + ox * sc; F.ly = f.y + oy * sc; F.lyaw = yaw; F.gx = f.x - a.x; F.gy = f.y - a.y;
  // Where that is from the hips as they will be.
  const ch = Math.cos(head), sh = Math.sin(head);
  F.ox = (-ox * sh + oy * ch) * k; F.oz = (ox * ch + oy * sh) * k;
}

function homeAt(B, a, s, k) {
  const F = B.feet[s], sg = s ? -1 : 1, sc = a.scale * k;
  const head = a.heading + clamp(B.headV, -6, 6) * 0.15, c = Math.cos(head), n = Math.sin(head);
  const lat = 0.38, fwd = 0.12 + (s ? -0.08 : 0.08);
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
  F.c0 = B.c; F.at = n; F.meet = 0;
  // No swing is shorter than a leg can make.
  const least = B.kind === STOP && n - B.cPlant >= 1 ? (n - B.cPlant === 1 ? 0.17 : 0.25) * Math.max(B.rate, n - B.cPlant === 1 ? 5.5 : 0) : (B.blend > 0 ? 0.27 : 0.2) * B.rate;
  F.c1 = Math.max(n, B.c + Math.max(B.kind === STOP && B.go > 0.3 ? 0.8 : 0.6, Math.min(least, 1.6)));
  const v = B.v;
  F.lift = (v < 2.6 ? lerp(0.08, 0.14, smooth(0.5, 2.6, v)) : v < 5.8 ? lerp(0.14, 0.55, (v - 2.6) / 3.2) : lerp(0.55, 0.8, smooth(5.8, 8.5, v))) * k;
  F.kick = smooth(1.8, 4, v);
  let scale = 1;
  const rel = n - B.cPlant;
  F.reach = 0;
  if (B.kind === STOP && rel > 0) {
    const g = Math.max(B.go, B.hidden ? 0 : B.surge * driveLeft(B, B.tau));
    F.lift = lerp(Math.min(F.lift, 0.14 * k), 0.3 * k, g);
    if (rel === 1) { F.lift = 0.12 * k; F.reach = 0.3; }
    F.kick = lerp(F.kick * 0.3, 0.55, g) * (rel === 1 ? 0 : 1);
  } else if (B.kind === STOP && rel > -B.steps - 0.5) {
    // Braking, the foot comes through low and reaches out in front.
    const u = smooth(-B.steps - 0.5, -B.steps + 1.5, rel);
    F.reach = u; F.lift = lerp(F.lift, Math.min(F.lift, 0.1 * k), u); F.kick *= 1 - u;
  } else if (B.kind === SQUARE && !B.round && rel > -B.steps - 0.5 && rel <= 0) {
    const u = smooth(-B.steps - 0.5, -B.steps + 1.5, rel);
    F.reach = 0.7 * u; F.lift = lerp(F.lift, Math.min(F.lift, 0.2 * k), u); F.kick *= 1 - 0.7 * u; scale = lerp(1, 0.7, u);
  } else if (B.kind === SQUARE && !B.round && rel > 0 && rel <= 2) { F.lift = Math.min(F.lift, 0.3 * k); F.kick *= 0.7; }
  // Borrow the stride underneath while the two keep time.
  const i = s * 5, late = (B.c - (n - 2)) - B.duty * 2;
  F.scale = scale;
  F.bx = rx(a, F.x, F.y) - CYC[i]; F.bz = rz(a, F.x, F.y) - CYC[i + 2]; F.bh = F.h - Math.min(CYC[i + 1], 0.75 * k) * scale;
  F.borrow = Math.abs(late) < 0.35 && F.c1 === n ? B.under * (1 - F.reach) * (1 - smooth(0.25, 0.55, hypot3(F.bx, F.bz, F.bh) / k)) : 0;
}

function joinFeet(B, body, a, fqs, dt, k) {
  const rig = body.rig;
  B.seen = true;
  const known = dt > 0 && body.feet[0].seen;
  for (let s = 0; s < 2; s++) {
    const F = B.feet[s], L = rig.legs[s], K = body.feet[s];
    // The last landing of this foot and the next.
    let last = Math.floor(B.c); if (sideOf(last) !== s) last--;
    F.age = 0; F.aimed = false; F.join = false; F.borrow = 0; F.meet = 0; F.mvx = F.mvy = F.mvz = F.cvx = F.cvy = F.cvz = 0; F.heel = F.hx = F.hz = 0; F.role = B.planted ? EXIT : BRAKE; F.land = 0.1; F.free = 0;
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
        // Where it was a frame ago, carried on as it was going.
        const A = K.ankle, go = A && A.n > 1 ? dt * a.scale : 0;
        const x = F.x + (go ? clamp(A.v[0], -16, 16) * go : 0), y = F.y + (go ? clamp(A.v[1], -16, 16) * go : 0);
        const h = Math.max(0, F.h + (go ? clamp(A.v[2], -6, 6) * dt : 0)), pitch = F.pitch;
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
        F.bx = rx(a, x, y) - CYC[i]; F.bz = rz(a, x, y) - CYC[i + 2]; F.bh = h - Math.min(CYC[i + 1], 0.75 * k) * F.scale;
        // Only a stride that agrees with where the foot is lends its swing.
        F.borrow = B.under * (1 - smooth(0.2, 0.5, hypot3(F.bx, F.bz, F.bh) / k)) * (1 - smooth(0.5, 0.8, F.u0));
      }
      // Where the knee points now.
      const g = body.fk.gp, h = L.th * 3, c = L.ca * 3, t = L.ft * 3;
      let nx = g[t] - g[h], ny = g[t + 1] - g[h + 1], nz = g[t + 2] - g[h + 2];
      const nl = hypot3(nx, ny, nz) || 1; nx /= nl; ny /= nl; nz /= nl;
      const d = (g[c] - g[h]) * nx + (g[c + 1] - g[h + 1]) * ny + (g[c + 2] - g[h + 2]) * nz;
      W[0] = g[c] - g[h] - nx * d; W[1] = g[c + 1] - g[h + 1] - ny * d; W[2] = g[c + 2] - g[h + 2] - nz * d;
      if (hypot3(W[0], W[1], W[2]) < 0.03) pole(W, nx, ny, nz, 0); else unit(W, 0);
      F.kx = W[0]; F.ky = W[1]; F.kz = W[2];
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
      F.kx = 0; F.ky = 0; F.kz = 1;
    }
  }
  if (!known && B.planted && B.v < 1.2) B.stand = true;
}

function moveFeet(B, a, dt, k) {
  const sc = a.scale;
  // Coming to rest after a stop, each foot steps only when it must.
  const drives = B.go > 0.4, coming = drives || (!B.hidden && B.surge * driveLeft(B, B.tau) > 0.4);
  if (!B.stand && B.kind === STOP && B.planted && B.tau > 0.3 && B.c - B.cPlant > 1.2 && B.v < 1.3 && !coming && B.feet[0].down && B.feet[1].down) B.stand = true;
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
          const off = hypot2(F.lx - F.x, F.ly - F.y) / sc, tw = Math.abs(wrap(F.lyaw - F.yaw));
          homeAt(B, a, 1 - s, k);
          const off2 = hypot2(O.lx - O.x, O.ly - O.y) / sc;
          homeAt(B, a, s, k);
          if ((off > 0.2 * k || tw > 0.8) && off >= off2 * 0.8) {
            lift(B, a, s, F.at + 2, k); F.role = HOME; F.c0 = 0; F.c1 = 0.22; F.lift = 0.09 * k; F.kick = 0; F.reach = 0; F.age = 0; F.borrow = 0;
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
      // From under the hips, which may ride off his spot.
      const far = hypot2(F.x - a.x - B.ox * sc * k, F.y - a.y - B.oy * sc * k) / sc;
      const wide = B.kind === STOP ? (F.role === NEXT ? 0.22 : F.role === PLANT ? 0.22 : drives ? 0.3 : B.tau > -0.6 ? 0.08 : 0) : B.round ? 0 : F.role === PLANT ? 0.1 : F.role >= NEXT ? 0.06 : B.tau > -0.7 ? 0.12 : 0;
      // The heel comes up as the body passes over.
      const want = lerp(F.land, lerp(0.35, 0.9, smooth(1.5, 6, B.v)), smooth(0.3, 1.05, u));
      F.pitch += (want - F.pitch) * (dt > 0 ? damp(0.04, dt) : 1);
      // A planted foot pivots a little under a turning body.
      const tw = wrap(a.heading - F.yaw);
      if (Math.abs(tw) > 0.7) F.yaw += (tw - Math.sign(tw) * 0.7) * damp(0.06, dt);
      const held = B.kind === STOP && B.planted && B.v < 1.3 && !coming && B.tau > 0.3 && far < 0.7 * k;
      // At a walk one foot stays down, unless the leg has run out of length.
      const spent = F.heel > 0.08 * k && u > 0.6;
      const wait = B.v < 3 && !O.down && !spent && (drives && B.kind === STOP ? far < 0.85 * k && (u < 1.1 || O.c1 - B.c < 0.25)
        : (B.kind === STOP && F.role === NEXT && far < 0.85 * k) || (B.kind === STOP && F.role === PLANT && O.role === NEXT && far < 0.85 * k) || (far < (drives ? 0.85 : 0.75) * k && (u < 2.2 || (B.v < 2.8 && O.c1 - B.c < 0.5))));
      // Lifted before the leg is pulled straight.
      const stretched = F.heel > 0.035 * k && u > 0.5 && !(B.kind === STOP && (F.role === PLANT || F.role === NEXT) && u < 1) && !(F.role === PLANT && u < 0.8);
      if (((u >= 1 && !held) || stretched || (far > ((B.v < 3 ? 0.55 : 0.6) + wide) * k && u > 0.4)) && !wait) {
        // Held down late, it lands a little late; only much later does it skip.
        let n = F.at + 2; while (n - B.c < (B.v < 3.5 ? 0.15 : n === B.cPlant && !B.planted ? 0.4 : 0.6)) n += 2;
        lift(B, a, s, n, k);
        // From where the lock held it, at most as far past the leg's reach
        // as the lock allows.
        const hx = F.hx, hz = F.hz, hl = hypot2(hx, hz), most = hl > 0.08 * k ? (0.08 * k) / hl : 1;
        F.ex = (hz * a.cos - hx * a.sin) * sc * most; F.ey = (hz * a.sin + hx * a.cos) * sc * most;
      }
    }
    if (!F.down) {
      const span = Math.max(0.2, F.c1 - F.c0), u = clamp((B.c - F.c0) / span, 0, 1);
      const left = Math.max(0, (F.c1 - B.c) / B.rate);
      const px = F.lx, py = F.ly, pyaw = F.lyaw, had = F.aimed;
      landAt(B, a, s, F.at, left, k);
      const settle = B.kind === STOP && F.role >= NEXT ? 0.6 : 0.4;
      if (had && u > settle && dt > 0) {
        // Late in the swing the spot settles.
        const e = damp(0.02 + 0.2 * smooth(settle + 0.1, 1, u), dt);
        F.lx = px + (F.lx - px) * e; F.ly = py + (F.ly - py) * e; F.lyaw = pyaw + wrap(F.lyaw - pyaw) * e;
      }
      F.aimed = true;
      if (dt > 0) F.meet = B.letting ? Math.min(1, F.meet + (dt / LET) * 1.15 * smooth(0.3, 0.8, B.under)) : Math.max(0, F.meet - dt / LET);
      swing(B, a, F, s, u, k);
      if (u >= 1) { F.hx = F.hz = 0; F.down = true; F.h = 0; F.aimed = false; F.age = 0; F.borrow = 0; F.meet = 0; }
    }
  }
}

function swing(B, a, F, s, u, k) {
  const e = u * u * (3 - 2 * u), kk = F.kick;
  // Along the ground a running stride lags early and reaches past at the end.
  const rch = F.reach;
  let m = lerp(lerp(u, e, 0.93), curve(GO, u), kk);
  // Reaching, the foot comes through early and settles onto its spot.
  if (rch > 0) m = lerp(m, smooth(0, 1, u + 0.55 * u * (1 - u)), rch * 0.85);
  let x = F.sx + (F.lx - F.sx) * m, y = F.sy + (F.ly - F.sy) * m;
  if (rch > 0 && F.role < NEXT) {
    // The foot reaches past its spot and pulls back onto it.
    const o = 0.1 * rch * Math.sin(Math.PI * smooth(0.1, 1, u)) * a.scale * k;
    x += Math.cos(B.plan.in) * o; y += Math.sin(B.plan.in) * o;
  }
  const off = smooth(0, 0.22, u);
  let h = F.lift * lerp(Math.sin(Math.PI * u) * (0.4 + 0.6 * smooth(0, 0.3, u)), Math.max(0, curve(UP, u)), kk) * off;
  let p = lerp(lerp(F.spitch, F.land, smooth(0.1, lerp(0.9, 0.6, rch), u)), curve(TIP, u) + (F.spitch - TIP[0]) * (1 - smooth(0, 0.3, u)) + (F.land - TIP[10]) * smooth(0.7, 1, u), kk);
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
    const bh = Math.max(0, Math.min(CYC[i + 1], 0.75 * k) * F.scale + F.bh * (1 - g)) * (F.u0 > 0 ? 1 : off);
    let X = wx(a, bx, bz), Y = wy(a, bx, bz);
    // Settle exactly on the spot, seen from where the body will be when the
    // foot lands. Blending toward the spot itself would rush the foot out.
    const end = smooth(0.4, 1, rest);
    const fr = F.free * F.borrow;
    X = lerp(X, lerp(F.lx - F.gx, X, fr), end); Y = lerp(Y, lerp(F.ly - F.gy, Y, fr), end);
    const b = F.borrow * 0.85;
    x = lerp(x, X, b); y = lerp(y, Y, b);
    h = lerp(h, bh * (1 - smooth(0.8, 1, rest)), b);
    p = lerp(p, clamp(CYC[i + 4], -0.2, 1.5), b * smooth(0, 0.25, rest));
  }
  F.yaw = F.syaw + wrap(F.lyaw - F.syaw) * e;
  if (F.meet > 0) {
    // Handing back, the swing comes onto the stride underneath.
    const i = s * 5, q = F.meet * smooth(0, 0.3, u);
    x = lerp(x, wx(a, CYC[i], CYC[i + 2]), q); y = lerp(y, wy(a, CYC[i], CYC[i + 2]), q);
    h = lerp(h, CYC[i + 1] * (1 - smooth(0.85, 1, u)), q); p = lerp(p, clamp(CYC[i + 4], -0.3, 1.5), q);
    F.yaw += wrap(a.heading + CYC[i + 3] - F.yaw) * q;
  }
  F.x = x; F.y = y; F.h = h; F.pitch = p;
}

function footQ(o, a, F) {
  qaxis(Q, 0, 0, 1, 0, wrap(F.yaw - a.heading));
  qaxis(Q2, 0, 1, 0, 0, F.pitch);
  qmul(o, 0, Q, 0, Q2, 0);
}

// The way a knee bends off the line from hip to ankle (unit n), for a leg
// facing `ky`. It turns with the leg about the hips' own axis, so it never
// flips however the foot swings.
function pole(o, nx, ny, nz, ky) {
  const lx = Math.cos(ky), lz = -Math.sin(ky);
  let px = lz * ny, py = lx * nz - lz * nx, pz = -lx * ny;
  // A leg straight out to the side bends forward.
  const l = hypot3(px, py, pz);
  if (l < 0.5) { const f = (0.5 - l) * 2; px += -lz * f; pz += lx * f; }
  const d = px * nx + py * ny + pz * nz;
  px -= nx * d; py -= ny * d; pz -= nz * d;
  o[0] = px; o[1] = py; o[2] = pz; unit(o, 0);
}

// Length a leg takes when asked for `far`: it eases into full stretch, so
// that the knee never snaps straight, and never folds tight under the hip.
function stretch(L, far) {
  const from = L.reach * 0.9, room = L.reach * 0.08;
  const low = L.reach * 0.55, give = L.reach * 0.15;
  if (far < low) return low - give * (1 - Math.exp(-(low - far) / give));
  return far > from ? from + room * (1 - Math.exp(-(far - from) / room)) : far;
}

function placeFeet(B, body, a, P, src, tg, fqs, dt, k) {
  const rig = body.rig, fk = body.fk, r = rig.rest, g = fk.gp;
  const blend = dt > 0 ? smooth(0, 1, B.fw) : 1;
  let letting = B.letting && B.letT >= LET;
  if (letting && B.letT < LET + 0.3 && !B.quit && B.share > 0.3 && B.under > 0.5 && dt > 0) {
    // Wait a moment for a stride that agrees with these feet.
    for (let s = 0; s < 2; s++) {
      const F = B.feet[s], i = s * 5;
      const gap = hypot3(rx(a, F.x, F.y) - CYC[i], rz(a, F.x, F.y) - CYC[i + 2], F.h - CYC[i + 1]) / k;
      if (gap > 0.14 || (F.down !== (src.c[s] > 0.5))) letting = false;
    }
  }
  forwardLegs(rig, P, fk);
  // The hips give a little before a leg runs out of length.
  let need = 0;
  for (let s = 0; s < 2; s++) {
    const F = B.feet[s], L = rig.legs[s], h = L.th * 3;
    const w = F.down ? 1 : smooth(0.55, 1, (B.c - F.c0) / Math.max(0.2, F.c1 - F.c0)) * (B.stand ? 0 : 1);
    if (w <= 0) continue;
    const X = F.down ? F.x : F.lx, Y = F.down ? F.y : F.ly;
    const hz = hypot2(rx(a, X, Y) - g[h], rz(a, X, Y) - g[h + 2]) - 0.1 * k, most = L.reach * 0.95;
    need = Math.max(need, w * (g[h + 1] - L.ankleH - Math.sqrt(Math.max(0.15, most * most - hz * hz))));
  }
  need = clamp(need, 0, 0.08 * k) * (B.letting ? 1 - smooth(0, LET, B.letT) : 1);
  B.sag += (need - B.sag) * (dt > 0 ? damp(need > B.sag ? 0.06 : 0.1, dt) : 0);
  if (B.sag > 1e-4) { P.p[1] -= B.sag * blend; forwardLegs(rig, P, fk); }
  for (let s = 0; s < 2; s++) {
    const F = B.feet[s], L = rig.legs[s], K = body.feet[s], o = L.ba * 3, f = fqs[s];
    footQ(F.q, a, F);
    const bx = rx(a, F.x, F.y), bz = rz(a, F.x, F.y);
    qrot(V, 0, F.q, 0, r[o], r[o + 1], r[o + 2]);
    const h = L.th * 3, sg = s ? -1 : 1;
    let ax, ay, az;
    if (letting) {
      ax = bx - V[0] - g[h]; ay = Math.max(L.ballH, L.ankleH + V[1] - 0.01) + F.h - V[1] - g[h + 1]; az = bz - V[2] - g[h + 2];
    } else {
      qnlerp(f, 0, f, 0, F.q, 0, blend);
      qrot(V, 0, f, 0, r[o], r[o + 1], r[o + 2]);
      const fl = Math.max(L.ballH, L.ankleH + V[1] - 0.01);
      ax = bx - V[0] - g[h]; ay = fl + F.h - V[1] - g[h + 1]; az = bz - V[2] - g[h + 2];
    }
    // Ease into full stretch, on the turf and in the air alike.
    const far = hypot3(ax, ay, az) || 1, len = lerp(far, stretch(L, far), blend * (1 - F.meet));
    F.heel = far - len;
    // How far the lock holds a planted foot past where the leg reaches.
    F.hx = F.down && len < far ? ax * (1 - len / far) : 0; F.hz = F.down && len < far ? az * (1 - len / far) : 0;
    const q = len / far;
    ax *= q; ay *= q; az *= q;
    if (letting) {
      // Handed back as an offset from where the cycle has it, moving on as it was.
      for (let m = 0; m < 4; m++) f[m] = F.q[m];
      const fl = Math.max(L.ballH, L.ankleH + V[1] - 0.01), y = Math.max(fl, tg[s * 3 + 1] + V[1]);
      const hx = g[h] + ax + V[0], hy = g[h + 1] + ay + V[1] - fl, hz = g[h + 2] + az + V[2];
      K.o[0] = hx - (tg[s * 3] + V[0]); K.o[2] = hz - (tg[s * 3 + 2] + V[2]); K.o[1] = Math.max(0, hy) - (y - fl); K.ov.fill(0);
      const err = hypot2(K.o[0], K.o[2]);
      K.step = -1; K.lift = 0; K.extra = 0; K.since = 0; K.half = 0.1 + 0.12 * Math.min(err, 0.5);
      const con = src.c[s] > 0.5 && y < 0.16;
      K.on = F.down; K.grip = F.down && !con; K.wx = wx(a, hx, hz); K.wy = wy(a, hx, hz);
      K.qx = K.wx; K.qy = K.wy; K.qh = Math.max(0, hy);
      if (!F.down) {
        const ex = F.mvx / a.scale, ey = F.mvy / a.scale;
        const vx = -ex * a.sin + ey * a.cos - a.lvx - F.cvx, vz = ex * a.cos + ey * a.sin - a.lvz - F.cvz;
        K.ov[0] = clamp(vx, -4, 4); K.ov[2] = clamp(vz, -4, 4); K.ov[1] = clamp(F.mvz - F.cvy, -3, 3);
      }
    } else {
      tg[s * 3] = g[h] + ax; tg[s * 3 + 1] = g[h + 1] + ay; tg[s * 3 + 2] = g[h + 2] + az;
      K.o.fill(0); K.ov.fill(0); K.step = -1; K.lift = 0; K.extra = 0; K.since = 0; K.grip = false;
      K.on = F.down; K.wx = F.x; K.wy = F.y;
      src.c[s] = F.down ? 1 : 0;
      P.c[s] = src.c[s];
      // Toes stay flat while the heel is up.
      qaxis(Q, 0, 1, 0, 0, F.down ? -F.pitch * 0.8 : -0.1);
      qnlerp(P.q, L.ba * 4, P.q, L.ba * 4, Q, 0, blend);
      if (B.letting && dt > 0) {
        const i = s * 5;
        if (B.letT > dt * 1.5) {
          F.mvx = (F.x - F.mx) / dt; F.mvy = (F.y - F.my) / dt; F.mvz = (F.h - F.mz) / dt;
          F.cvx = (CYC[i] - F.cx) / dt; F.cvy = (CYC[i + 1] - F.cy) / dt; F.cvz = (CYC[i + 2] - F.cz) / dt;
        }
        F.mx = F.x; F.my = F.y; F.mz = F.h; F.cx = CYC[i]; F.cy = CYC[i + 1]; F.cz = CYC[i + 2];
      }
    }
    // The knee points over the toes, a little outward in a wide base.
    let ky = wrap(F.yaw - a.heading) * 0.6 + sg * (0.08 + 0.22 * smooth(0.15, 0.45, Math.abs(bx)) * (1 - B.go));
    ky = clamp(ky, -1.1, 1.1);
    const nx = ax / len, ny = ay / len, nz = az / len;
    pole(W, nx, ny, nz, ky);
    const e = dt > 0 ? damp(0.04, dt) : 1;
    W[0] = F.kx + (W[0] - F.kx) * e; W[1] = F.ky + (W[1] - F.ky) * e; W[2] = F.kz + (W[2] - F.kz) * e;
    const d = W[0] * nx + W[1] * ny + W[2] * nz;
    W[0] -= nx * d; W[1] -= ny * d; W[2] -= nz * d;
    if (hypot3(W[0], W[1], W[2]) < 0.1) pole(W, nx, ny, nz, ky); else unit(W, 0);
    F.kx = W[0]; F.ky = W[1]; F.kz = W[2];
    AIM[0] = g[h] + ax * 0.5 + F.kx * 0.5; AIM[1] = g[h + 1] + ay * 0.5 + F.ky * 0.5; AIM[2] = g[h + 2] + az * 0.5 + F.kz * 0.5;
    // Running, the stride's own knee leads.
    AIM[3] = blend * (1 - 0.8 * Math.max(B.under, F.meet));
    solveLeg(rig, P, fk, L, g[h] + ax, g[h + 1] + ay, g[h + 2] + az, 0, f, AIM);
    if (letting) {
      const c = L.ca * 3, f3 = L.ft * 3;
      let lx = g[f3] - g[h], ly = g[f3 + 1] - g[h + 1], lz = g[f3 + 2] - g[h + 2];
      const ll = hypot3(lx, ly, lz) || 1; lx /= ll; ly /= ll; lz /= ll;
      let qx = g[c] - g[h], qy = g[c + 1] - g[h + 1], qz = g[c + 2] - g[h + 2];
      const d2 = qx * lx + qy * ly + qz * lz; qx -= lx * d2; qy -= ly * d2; qz -= lz * d2;
      const ql = hypot3(qx, qy, qz);
      F.kw = AIM[3] * smooth(0.03, 0.12, ql);
      const n = 0.4 / (ql || 1); F.kx = qx * n; F.ky = qy * n; F.kz = qz * n;
    }
  }
  if (letting) { B.hold = false; B.letting = false; B.gone = 1; B.seen = false; B.stand = false; B.sag = 0; body.age = 0; }
  else body.age = Math.min(body.age, 0.3);
}
