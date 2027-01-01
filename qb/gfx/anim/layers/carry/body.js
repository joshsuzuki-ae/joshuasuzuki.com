// Shaping a ball carrier's body over his stride: the lean and hip height
// he is to have, the turn of his shoulders, and the feet of his moves.
import { clamp, lerp, wrap, smooth, damp, qexp, qaxis, qmul, qrot, qnlerp } from "../../locomotion/math.js";
import { forwardBone, forwardLegs, rotateGlobal, solveLeg } from "../../locomotion/rig.js";
import { fkOf } from "../../skeleton.js";

const Q = new Float64Array(4), Q2 = new Float64Array(4), V = new Float64Array(3);
const feet = new Float64Array(6), fq = [new Float64Array(4), new Float64Array(4)], bend = new Float64Array(4);

export const createShape = () => ({ seen: false, lx: 0, ly: 0, hip: 0.9, yaw: 0, chest: 0, dy: 0, held: false });
// What the body is asked for. Lean and yaw in world terms.
//   lx, ly  lean as a world vector (radians)
//   hold    0..1 how firmly that lean replaces the stride's own
//   hip     pelvis height over standing; hipW how firmly
//   dx, dy  world shift of the pelvis (world yd)
//   yaw     world heading for the hips, yawW its weight; spin added on top
//   chest2  a move's heading for the chest, mix2 of the way over `chest`
//   twist   chest turned left of the hips
//   round   yaw + spin is one heading, blended in from the stride's own
//           and followed past half a turn
export const createAsk = () => ({ w: 0, lx: 0, ly: 0, hold: 0.6, hip: 0.9, hipW: 0, lift: 0, dx: 0, dy: 0, yaw: 0, yawW: 0, chest: 0, chestW: 0, chest2: 0, chest2W: 0, mix2: 0, twist: 0, spin: 0, look: 0, steady: 0, round: false });

const yawOf = (g, a, b) => -Math.atan2(g[a * 3 + 2] - g[b * 3 + 2], g[a * 3] - g[b * 3]);

function turn(rig, pose, fk, b) {
  rotateGlobal(pose, fk, b, Q);
  if (b === 1) for (let k = 0; k < 4; k++) fk.gq[4 + k] = pose.q[4 + k];
  else forwardBone(rig, pose.q, fk, b);
}
const yawBy = (rig, pose, fk, b, a) => { if (Math.abs(a) > 1e-5) { qaxis(Q, 0, 0, 1, 0, a); turn(rig, pose, fk, b); } };
// Tips the top of bone b toward rig direction (x, z) by the vector's length.
const tip = (rig, pose, fk, b, x, z) => { qexp(Q, 0, z, 0, -x); turn(rig, pose, fk, b); };

const SHARE = [0, 0.4, 0.3, 0.2, 0.1]; // of a lean, pelvis up the spine
const GAIN = 1 / (0.4 + 0.3 * 0.85 + 0.2 * 0.73 + 0.1 * 0.62);

// Lays `A` over m.base. `S` is the footwork of a move or null.
export function shapeBody(M, A, m, S, dt, snap) {
  const sk = m.sk, rig = sk.rig, pose = m.base, fk = m.fk, g = fk.gp, gq = fk.gq, q = pose.q, f = m.frame;
  const c = Math.cos(f.face), s = Math.sin(f.face), tall = rig.world[4], leg = rig.legs[0].reach, w = A.w;
  const hip0 = yawOf(g, 12, 22), chest0 = yawOf(g, 8, 18);

  // The lean the stride has, in the world.
  let tx = g[15] - g[3], ty = g[16] - g[4], tz = g[17] - g[5];
  let hl = Math.hypot(tx, tz), ang = Math.atan2(hl, ty), sc = hl > 1e-6 ? ang / hl : 0;
  const wx = (tz * c - tx * s) * sc, wy = (tz * s + tx * c) * sc, hipNow = g[4] / tall;
  const wyaw = f.face + hip0, wch = f.face + chest0;
  if (snap || !M.seen) { M.lx = wx; M.ly = wy; M.hip = hipNow; M.yaw = wyaw; M.chest = wch; M.seen = true; M.held = false; }
  else {
    const e = damp(0.1, dt), eh = damp(0.12, dt), ey = damp(0.08, dt);
    M.lx += (wx - M.lx) * e; M.ly += (wy - M.ly) * e; M.hip += (hipNow - M.hip) * eh;
    M.yaw += wrap(wyaw - M.yaw) * ey; M.chest += wrap(wch - M.chest) * ey;
  }
  if (w <= 1e-3) { M.held = false; return; }

  for (let i = 0; i < 2; i++) {
    const L = rig.legs[i];
    for (let k = 0; k < 3; k++) feet[i * 3 + k] = g[L.ft * 3 + k];
    for (let k = 0; k < 4; k++) fq[i][k] = gq[L.ft * 4 + k];
  }

  // Hips turn.
  let whole = clamp(wrap(A.yaw - M.yaw), -1.2, 1.2) * A.yawW * w + A.spin, spin = A.spin;
  const rk = A.round ? A.yawW * w : 0;
  if (A.round) {
    // The body beneath may come round either way under a spin. Held in
    // full, the turn is counted the short way, so it lets go that way.
    const off = wrap(A.yaw + A.spin - M.yaw);
    M.dy = M.held && rk < 0.999 ? M.dy + wrap(off - M.dy) : off;
    whole = M.dy * rk;
    spin = rk > 0 ? wrap(M.yaw + whole - A.yaw) : 0;
  }
  M.held = A.round;
  // Pelvis moves.
  const px = (-A.dx * s + A.dy * c) / f.k * w, pz = (A.dx * c + A.dy * s) / f.k * w;
  const fw = S ? S.w * w : 0;

  // Feet.
  for (let i = 0; i < 2; i++) {
    const L = rig.legs[i], j = i * 3;
    // A foot in the air goes with the hips; one on the turf stays put.
    const free = spin ? 1 : smooth(0.03, 0.2, (feet[j + 1] - L.ankleH) / leg);
    let x = feet[j] + px * 0.6 * free, y = feet[j + 1], z = feet[j + 2] + pz * 0.6 * free;
    if (Math.abs(whole) > 1e-4 && free > 0) {
      const a = whole * free, ox = x - g[3], oz = z - g[5], cc = Math.cos(a), ss = Math.sin(a);
      x = g[3] + ox * cc + oz * ss; z = g[5] - ox * ss + oz * cc;
      qaxis(Q, 0, 0, 1, 0, a); qmul(fq[i], 0, Q, 0, fq[i], 0);
    }
    if (fw > 1e-3) {
      const o = S.out[i], ex = (o.x - f.x) / f.k, ez = (o.y - f.y) / f.k;
      let ax = -ex * s + ez * c, az = ex * c + ez * s;
      const fy = wrap(o.yaw - f.face);
      // Heel lift pivots on the ball of the foot.
      const toe = rig.rest[L.ba * 3 + 2], drop = -rig.rest[L.ba * 3 + 1], cp = Math.cos(o.pitch), sp = Math.sin(o.pitch);
      const up = toe * sp + drop * (cp - 1), ahead = toe - (toe * cp - drop * sp);
      ax += Math.sin(fy) * ahead; az += Math.cos(fy) * ahead;
      // A pivot keeps the ball of the foot where it landed.
      const turnBy = wrap(o.yaw0 - o.yaw);
      if (turnBy) { ax += (Math.sin(fy + turnBy) - Math.sin(fy)) * toe; az += (Math.cos(fy + turnBy) - Math.cos(fy)) * toe; }
      const ay = L.ankleH + Math.max(0, up) + o.z;
      // A little arc through the hand-over keeps the feet off the turf.
      const arc = 0.08 * leg * (S.now < S.tOut ? lerp(0.4, 1, smooth(0.12, 0.26, S.ease)) : 1) * Math.pow(4 * fw * (1 - fw), 0.7);
      // From a high heel to the turf the foot swings round the hip
      // and clear of it, staying off the turf while it travels.
      const hx = g[L.th * 3], hy = g[L.th * 3 + 1], hz = g[L.th * 3 + 2];
      const span = lerp(Math.hypot(x - hx, y - hy, z - hz), Math.hypot(ax - hx, ay - hy, az - hz), fw);
      const high = smooth(0.15, 0.35, (y - L.ankleH) / leg);
      x = lerp(x, ax, fw); y = lerp(y, ay, fw) + arc; z = lerp(z, az, fw);
      const cut = Math.hypot(x - hx, y - hy, z - hz);
      if (high > 0 && cut < span && cut > 1e-3 && fw < 1) {
        const k2 = lerp(1, span / cut, 0.8 * high * smooth(0, 0.3, fw) * (1 - smooth(0.7, 1, fw)));
        const low = Math.min(y, L.ankleH + 0.12 * leg * smooth(0, 0.25, 4 * fw * (1 - fw)));
        x = hx + (x - hx) * k2; y = Math.max(low, hy + (y - hy) * k2); z = hz + (z - hz) * k2;
      }
      qaxis(Q, 0, 0, 1, 0, fy); qaxis(Q2, 0, 1, 0, 0, o.pitch); qmul(Q, 0, Q, 0, Q2, 0);
      qnlerp(fq[i], 0, fq[i], 0, Q, 0, fw);
      pose.c[i] = lerp(pose.c[i], o.down, fw);
    }
    feet[j] = x; feet[j + 1] = y; feet[j + 2] = z;
  }

  // Height. The stride's own bob stays in, less so inside a move.
  const ref = lerp(M.hip, hipNow, 0.6 * fw);
  let dh = (A.hip - ref) * A.hipW * w;
  dh = clamp(dh, -0.25, lerp(0.06, 0.2, fw));
  pose.p[0] += px; pose.p[2] += pz; pose.p[1] += (dh + A.lift * w) * tall;
  yawBy(rig, pose, fk, 1, whole);

  // Lean. Inside a spin the lean turns with him.
  const mix = A.hold;
  let hx = lerp(M.lx, wx, mix), hy = lerp(M.ly, wy, mix);
  if (Math.abs(whole) > 1e-4) { const cc = Math.cos(whole), ss = Math.sin(whole), a = hx * cc - hy * ss; hy = hx * ss + hy * cc; hx = a; }
  let gx = A.lx, gy = A.ly;
  if (spin) { const cc = Math.cos(spin), ss = Math.sin(spin), a = gx * cc - gy * ss; gy = gx * ss + gy * cc; gx = a; }
  let ex = (gx - hx) * w, ey = (gy - hy) * w;
  const el = Math.hypot(ex, ey);
  const cap = lerp(0.7, 0.95, fw);
  if (el > cap) { ex *= cap / el; ey *= cap / el; }
  const lx = (-ex * s + ey * c) * GAIN, lz = (ex * c + ey * s) * GAIN;

  // Chest.
  const wantC = A.chest + spin, hadC = M.chest + whole;
  let tw = clamp(wrap(wantC - hadC), -0.9, 0.9) * A.chestW * w;
  if (A.mix2 > 0) tw = lerp(tw, clamp(A.round ? wrap(M.yaw - M.chest) : wrap(A.chest2 + spin - hadC), -0.9, 0.9) * A.chest2W * w, A.mix2);
  tw += A.twist * w;
  // The swing of the shoulders is calmed.
  tw -= clamp(wrap(wch - M.chest), -0.4, 0.4) * A.steady * w;
  tw = clamp(tw, -1, 1);

  tip(rig, pose, fk, 1, lx * SHARE[1], lz * SHARE[1]);
  for (let b = 2; b <= 4; b++) {
    forwardBone(rig, q, fk, b);
    tip(rig, pose, fk, b, lx * SHARE[b], lz * SHARE[b]);
    yawBy(rig, pose, fk, b, tw / 3);
  }
  // Eyes stay level and on the way ahead.
  const look = clamp(A.look * w - tw * 0.5, -0.9, 0.9), back = -0.6;
  forwardBone(rig, q, fk, 5); tip(rig, pose, fk, 5, lx * back * 0.4, lz * back * 0.4); yawBy(rig, pose, fk, 5, look * 0.4);
  forwardBone(rig, q, fk, 6); tip(rig, pose, fk, 6, lx * back * 0.6, lz * back * 0.6); yawBy(rig, pose, fk, 6, look * 0.6);
  forwardLegs(rig, pose, fk);

  // Keep the planted feet within reach.
  let lower = 0;
  for (let i = 0; i < 2; i++) {
    const L = rig.legs[i], j = i * 3, hx2 = g[L.th * 3], hy2 = g[L.th * 3 + 1], hz2 = g[L.th * 3 + 2];
    if (dh <= 0 && fw <= 0) continue;
    const ground = 1 - smooth(0.02, lerp(0.15, 0.35, fw), feet[j + 1] - L.ankleH);
    if (ground <= 0) continue;
    const d = Math.hypot(feet[j] - hx2, feet[j + 2] - hz2), r = leg * 0.985;
    const most = Math.sqrt(Math.max(0, r * r - d * d)), over = hy2 - feet[j + 1] - most;
    if (over > 0) lower = Math.max(lower, over * ground);
  }
  lower = Math.min(lower, Math.max(0, dh * tall) + 0.08 * leg * fw);
  if (lower > 0) { pose.p[1] -= lower; forwardLegs(rig, pose, fk); }

  const body = hip0 + whole, bx = Math.sin(body), bz = Math.cos(body);
  for (let i = 0; i < 2; i++) {
    const L = rig.legs[i], j = i * 3, sg = i ? -1 : 1;
    if (fw > 1e-3) {
      // A foot left too far behind is drawn in.
      const hx2 = g[L.th * 3], hy2 = g[L.th * 3 + 1], hz2 = g[L.th * 3 + 2];
      const ox = feet[j] - hx2, oy = feet[j + 1] - hy2, oz = feet[j + 2] - hz2;
      // Planted, it holds on to the end of the leg's reach.
      const d = Math.hypot(ox, oy, oz), hold = 1 - smooth(0, 0.16 * leg, S.out[i].z), r = leg * lerp(0.93, 0.975, hold), span = leg * lerp(0.06, 0.02, hold);
      if (d > r) { const k2 = lerp(1, (r + span * (1 - Math.exp((r - d) / span))) / d, fw); feet[j] = hx2 + ox * k2; feet[j + 1] = hy2 + oy * k2; feet[j + 2] = hz2 + oz * k2; }
      // Knees over the toes.
      qrot(V, 0, fq[i], 0, 0, 0, 1);
      let kx = V[0] * 0.6 + bx * 0.4 + bz * sg * 0.12, kz = V[2] * 0.6 + bz * 0.4 - bx * sg * 0.12;
      const kl = Math.hypot(kx, kz) || 1; kx /= kl; kz /= kl;
      bend[0] = hx2 + kx * leg; bend[1] = hy2 - 0.1 * leg; bend[2] = hz2 + kz * leg; bend[3] = fw;
      solveLeg(rig, pose, fk, L, feet[j], feet[j + 1], feet[j + 2], 0, fq[i], bend);
      // Toes stay down as the heel lifts.
      const o = S.out[i];
      qaxis(Q, 0, 1, 0, 0, -o.toe); qnlerp(q, L.ba * 4, q, L.ba * 4, Q, 0, fw);
    } else solveLeg(rig, pose, fk, L, feet[j], feet[j + 1], feet[j + 2], 0, fq[i]);
  }
  fkOf(sk, pose, fk);
}
