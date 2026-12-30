// Lays a pursuer's posture over locomotion's pose: a harder drive on the
// way, a low, wide gather in front of the carrier, or one arm laid out
// after him from the side or behind. Rig space: +Y up, +Z forward, +X left.
import { clamp, smooth, wrap, damp, qrot, qexpV, qnlerp, qfromtoV, qrotV, load3 } from "../../locomotion/math.js";
import { forward, forwardBones, forwardBone, rotateGlobal, solveLegAt } from "../../locomotion/rig.js";
import { q4, v3, qmul as qm, setG, limbIn, limbV, solved, vnorm, vset, vmix, vperp, getG, qframeV, load4 as loadQ, kinIn, qmixNow, qaxisNow } from "../react/kin.js";

const R = new Float64Array(4), V = new Float64Array(3), W = new Float64Array(3);
const feet = new Float64Array(6), fq = [new Float64Array(4), new Float64Array(4)], knees = new Float64Array(6);
const keep = new Float32Array(24), bend = new Float64Array(4);
const HQ = q4(), H0 = q4(), E0 = v3(), N0 = v3(), PQ = q4(), ID = q4(), D = v3(), N = v3(), POLE = v3(), T = v3();
const ARM = [[8, 9, 10, 11, 16], [18, 19, 20, 21, 26]];

const sizes = new WeakMap();
function sizeOf(sk) {
  let z = sizes.get(sk);
  if (z) return z;
  const S = sk.sides[0];
  z = { arm: S.arm.lu + S.arm.ll, leg: S.leg.reach, tall: sk.rig.world[4], girth: Math.max(0, sk.chest.half - 0.9 * sk.shoulder[0]), front: sk.chest.front };
  sizes.set(sk, z);
  return z;
}

// Per-player memory the shaping needs: how far each foot stands out, in
// world yards over scale.
export const createFeet = () => ({ x: new Float64Array(2), y: new Float64Array(2), any: false, sw: new Float64Array(2), had: NaN, fresh: true, off: 0, hipOff: 0, aim: 0 });

const tv = new Float64Array(3);
const turnBy = (x, y, z) => { tv[0] = x; tv[1] = y; tv[2] = z; };
function turn(rig, pose, fk, b) {
  qexpV(R, 0, tv, 0);
  rotateGlobal(pose, fk, b, R);
  if (b === 1) { for (let k = 0; k < 4; k++) fk.gq[4 + k] = pose.q[4 + k]; } else forwardBone(rig, pose.q, fk, b);
}
const follow = (was, goal, dt, jump) => (jump ? goal : was + clamp((goal - was) * damp(0.04, dt), -6 * dt, 6 * dt));
const yawOf = (g, a, b) => -Math.atan2(g[a * 3 + 2] - g[b * 3 + 2], g[a * 3] - g[b * 3]);

// o: { drive, gather, reach, close (0..1 how near the hit is), side (+1 left
// arm leads), to (rig yaw of the carrier), rush (weight of the contact
// edit laid over this), look, beat }.
export function shape(m, o, F, dt, snap) {
  const sk = m.sk, rig = sk.rig, pose = m.run, fk = m.runFk, g = fk.gp, gq = fk.gq, q = pose.q, z = sizeOf(sk);
  const { drive, gather, reach, close, rush } = o, near = Math.max(gather, reach);
  const hip = yawOf(g, 12, 22), chest = yawOf(g, 8, 18);

  // Where he leans and how far he has turned to the carrier. Eased and
  // rate-limited, so a carrier passing behind never whips him round.
  const jump = snap || F.fresh;
  F.fresh = false;
  const rawOff = wrap(o.to - chest), rawHip = wrap(o.to - hip);
  const behind = 1 - smooth(1.7, 2.8, Math.abs(rawOff));
  const off = (F.off = follow(F.off, clamp(rawOff, -1.6, 1.6) * behind, dt, jump));
  const hipOff = (F.hipOff = follow(F.hipOff, clamp(rawHip, -1.4, 1.4) * behind, dt, jump));
  // What the contact edit adds over this pose.
  const eTwist = 0.6 * clamp(off, -1.2, 1.2) * rush * (1 - smooth(1.8, 3, Math.abs(rawHip))), eLean = 0.3 * rush, eSink = 0.09 * rush;

  const twist = clamp(clamp(hipOff * 0.85, -0.75, 0.75) - wrap(chest - hip), -0.8, 0.8) * (gather + 0.45 * reach);
  const myTwist = twist - eTwist * near;

  // Lean already in the pose, along the hips' heading.
  const hx = Math.sin(hip), hz = Math.cos(hip);
  const tx = (g[24] + g[54]) / 2 - g[3], ty = (g[25] + g[55]) / 2 - g[4], tz = (g[26] + g[56]) / 2 - g[5];
  const raw = Math.atan2(tx * hx + tz * hz, ty);
  // Eased, so that a jolt in the gait is not answered with another.
  const had = (F.had = snap || F.had !== F.had ? raw : F.had + (raw - F.had) * damp(0.08, dt));
  const room = clamp(0.78 - had, 0, 0.6);
  let lean = Math.min(room, 0.17 * drive) + clamp(0.62 + 0.1 * close - had, 0, 0.45) * gather + Math.min(room, 0.3 * reach);
  lean -= eLean * near;
  // Lean toward the carrier once near him, along the run before that.
  const aim = hip + clamp(hipOff, -1.1, 1.1) * near * 0.8;
  const lx = Math.cos(aim) * lean, lz = -Math.sin(aim) * lean; // axis that tips the top toward `aim`

  // Hips.
  const low = smooth(0.78, 0.9, pose.p[1] / z.tall);
  const sink = Math.max(0, (0.03 * drive + 0.15 * gather + 0.09 * reach) * z.leg * (0.35 + 0.65 * low) - eSink * near);

  for (let i = 0; i < 2; i++) {
    const L = rig.legs[i];
    for (let k = 0; k < 3; k++) { feet[i * 3 + k] = g[L.ft * 3 + k]; knees[i * 3 + k] = g[L.ca * 3 + k]; }
    for (let k = 0; k < 4; k++) fq[i][k] = gq[L.ft * 4 + k];
  }

  // Feet widen only while in the air, and hold where they land.
  const f = m.frame, c = Math.cos(f.face), s = Math.sin(f.face);
  const wide = 0.13 * z.leg * gather;
  F.any = false;
  for (let i = 0; i < 2; i++) {
    const L = rig.legs[i], sg = i ? -1 : 1, up = g[L.ba * 3 + 1] - L.ballH;
    const ox = hz * sg * wide, oz = -hx * sg * wide;
    const wx = oz * c - ox * s, wy = oz * s + ox * c;
    const air = snap ? 1 : (1 - clamp(pose.c[i] * 2, 0, 1)) * smooth(0.03, 0.12, up);
    if (air > 0) {
      const k = snap ? 1 : damp(0.05, dt) * air;
      F.x[i] += (wx - F.x[i]) * k; F.y[i] += (wy - F.y[i]) * k;
    } else if (wide < 1e-3 && near < 0.01) {
      // Left out after the gather on a man standing still: creep back unseen.
      const k = damp(0.4, dt);
      F.x[i] -= F.x[i] * k; F.y[i] -= F.y[i] * k;
    }
    const ex = F.x[i], ey = F.y[i];
    if (ex * ex + ey * ey > 1e-6 || wide > 1e-3) {
      F.any = true;
      feet[i * 3] += -ex * s + ey * c; feet[i * 3 + 2] += ex * c + ey * s;
    } else F.x[i] = F.y[i] = 0;
    // A foot kicked high comes down with the hips.
    feet[i * 3 + 1] -= sink * 0.8 * smooth(0.25, 0.55, g[L.ft * 3 + 1] - L.ankleH);
  }

  // Trunk.
  pose.p[1] -= sink;
  g[4] = pose.p[1];
  const P0 = 0.3;
  turnBy(lx * P0, 0, lz * P0); turn(rig, pose, fk, 1);
  for (let b = 2; b <= 4; b++) {
    forwardBone(rig, q, fk, b);
    turnBy((lx * (1 - P0)) / 3, myTwist / 3, (lz * (1 - P0)) / 3); turn(rig, pose, fk, b);
  }
  // Eyes stay up and on the carrier.
  const look = clamp(off - twist, -0.9, 0.9) * o.look * (1 - 0.6 * rush);
  const back = -0.75;
  forwardBone(rig, q, fk, 5); turnBy(lx * back * 0.4, look * 0.4, lz * back * 0.4); turn(rig, pose, fk, 5);
  forwardBone(rig, q, fk, 6); turnBy(lx * back * 0.6, look * 0.6, lz * back * 0.6); turn(rig, pose, fk, 6);
  forwardBones(rig, q, fk, 7, 28);

  // Legs back onto their feet, knees pushed out in the gather.
  for (let i = 0; i < 2; i++) {
    const L = rig.legs[i], sg = i ? -1 : 1, j = i * 3;
    if (gather > 0.01) {
      bend[0] = knees[j] + hz * sg * 0.35 + hx * 0.4; bend[1] = knees[j + 1]; bend[2] = knees[j + 2] - hx * sg * 0.35 + hz * 0.4;
      bend[3] = 0.45 * gather;
      solveLegAt(rig, pose, fk, L, feet, j, fq[i], bend);
    } else solveLegAt(rig, pose, fk, L, feet, j, fq[i]);
  }

  // Arms.
  const now = yawOf(g, 8, 18);
  // Where the reaching arm points, off the chest and out to its own side.
  const aimAt = (F.aim = follow(F.aim, clamp(wrap(o.to - now - eTwist * near) * o.side, -0.25, 1.35), dt, jump || reach < 0.01));
  // The frame the edit will leave the chest in.
  const face = now + eTwist * near;
  const fx = Math.sin(face), fz = Math.cos(face), sx = fz, sz = -fx;
  const A = z.arm;
  for (let i = 0; i < 2; i++) {
    const S = sk.sides[i], sg = S.sg, a = S.arm.a, b = S.arm.b, h = S.hand;
    const leads = sg === o.side;
    const one = leads ? reach : 0;
    const w = clamp(gather + one, 0, 1);

    // A harder pump on the way, gone before the contact edit takes the arms.
    const pump = drive * (1 - gather) * (1 - smooth(0, 0.4, rush));
    if (pump > 0.01) {
      qrot(V, 0, gq, 16, 0, 1, 0); qrot(W, 0, gq, 16, 0, 0, 1);
      const ux = g[b * 3] - g[a * 3], uy = g[b * 3 + 1] - g[a * 3 + 1], uz = g[b * 3 + 2] - g[a * 3 + 2];
      const sw = Math.atan2(ux * W[0] + uy * W[1] + uz * W[2], -(ux * V[0] + uy * V[1] + uz * V[2]));
      const e = (F.sw[i] = snap ? sw : F.sw[i] + (sw - F.sw[i]) * damp(0.025, dt));
      // Mostly the elbow driving back; in front the hand stays under the chin.
      const more = clamp(e < 0 ? e * 0.3 : e * 0.15, -0.26, 0.1) * pump, out = 0.08 * pump * sg;
      qrot(V, 0, gq, 16, 1, 0, 0);
      turnBy(-V[0] * more + W[0] * out, -V[1] * more + W[1] * out, -V[2] * more + W[2] * out); turn(rig, pose, fk, a);
      forwardBones(rig, q, fk, b, h + 2);
    }
    if (w < 0.005) continue;

    const shx = g[a * 3], shy = g[a * 3 + 1], shz = g[a * 3 + 2];
    const share = gather / (gather + one);
    // Gather: elbows out, hands wide and in front, closing in for the wrap.
    const jit = 0.04 * Math.sin(o.beat + i * 2.1);
    const gOut = (0.7 - 0.32 * close) * A + z.girth, gDown = (0.36 + 0.1 * close + jit) * A, gFwd = (0.45 + 0.3 * close) * A;
    let gx = (sx * sg * gOut + fx * gFwd), gy = -gDown, gz = (sz * sg * gOut + fz * gFwd);
    if (share < 1) {
      // Reach: laid out at the carrier's waist, never across the chest.
      const rel = aimAt * sg;
      const ry = face + rel, len = 0.98 * A, drop = 0.3;
      const rx = Math.sin(ry) * len * 0.95, rz = Math.cos(ry) * len * 0.95;
      gx = rx + (gx - rx) * share; gy = -drop * len + (gy + drop * len) * share; gz = rz + (gz - rz) * share;
    }
    const B = ARM[i];
    for (let j = 0; j < 5; j++) for (let k = 0; k < 4; k++) keep[j * 4 + k] = q[B[j] * 4 + k];
    // Elbows out and down.
    const po = 0.35 + 0.65 * share;
    vnorm(vset(POLE, sx * sg * po - fx * 0.35, -0.8, sz * sg * po - fz * 0.35));
    // The hand travels there round the outside. Turning the joints over
    // would flip when the arm swings through half a turn.
    if (w < 0.999) {
      const ox = g[h * 3] - shx, oy = g[h * 3 + 1] - shy, oz = g[h * 3 + 2] - shz;
      vnorm(vset(N0, ox, oy, oz));
      vperp(vset(E0, g[b * 3] - shx, g[b * 3 + 1] - shy, g[b * 3 + 2] - shz), N0);
      E0[0] += (sx * sg * 0.5 - fx * 0.5) * 0.08; E0[1] -= 0.7 * 0.08; E0[2] += (sz * sg * 0.5 - fz * 0.5) * 0.08;
      vnorm(vmix(POLE, vnorm(E0), POLE, smooth(0, 0.7, w)));
      getG(H0, fk, h);
      const bow = 0.2 * A * 4 * w * (1 - w), bx = sx * sg * bow + fx * 0.5 * bow, bz = sz * sg * bow + fz * 0.5 * bow;
      gx = ox + (gx - ox) * w + bx; gy = oy + (gy - oy) * w - 0.5 * bow; gz = oz + (gz - oz) * w + bz;
    }
    limbIn[0] = shx + gx; limbIn[1] = shy + gy; limbIn[2] = shz + gz; limbIn[3] = 0.03 * w; limbIn[4] = 0.3 * A * (0.6 + 0.4 * w);
    limbV(sk, pose, fk, S.arm, POLE);
    // Fingers on along the forearm and a little up; palms to the carrier.
    const fa = solved.dir;
    vnorm(vset(D, fa[0], fa[1] + 0.45 * share, fa[2]));
    const inn = 0.75 - 0.2 * share;
    vnorm(vset(N, -sx * sg * inn + fx * (0.3 + 0.6 * share), -0.5 * (1 - share) - 0.1, -sz * sg * inn + fz * (0.3 + 0.6 * share)));
    qm(HQ, qframeV(HQ, D, N), loadQ(S.invHand));
    if (w < 0.999) { kinIn[0] = smooth(0, 0.8, w); qmixNow(HQ, H0, HQ); }
    setG(sk, pose, fk, h, HQ);
    kinIn[0] = 0.25 + 0.3 * close; qaxisNow(PQ, load3(S.curl));
    qnlerp(q, S.fingers * 4, keep, 12, PQ, 0, w);
    // The pad follows the upper arm part of the way.
    const U = S.arm.U;
    qrotV(T, 0, q, a * 4, load3(U));
    qfromtoV(R, 0, load3(U), T);
    qnlerp(q, S.pad * 4, ID, 0, R, 0, 0.45);
    // What the solve alone changes comes in gently.
    if (w < 0.3) {
      const k = smooth(0, 0.3, w);
      for (let j = 0; j < 5; j++) qnlerp(q, B[j] * 4, keep, j * 4, q, B[j] * 4, k);
    }
  }
  forward(rig, pose, fk);
}
