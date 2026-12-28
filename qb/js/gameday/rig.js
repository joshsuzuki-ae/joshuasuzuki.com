// A football player's skeleton.
//
// World: x across the field, y downfield, z up, in yards. Body space is
// [forward, right, up] from the player's feet. A pose is a small spec (where
// the pelvis is, how the torso leans, turns and banks, where the feet and
// hands are); knees and elbows come from two-bone IK, so limbs never stretch.
// What a player is doing, and how one pose flows into the next, is motion.js.

import { hashId, buildOf } from "./looks.js";

export { hashId, buildOf };

export const DIM = {
  thigh: 0.47,
  shin: 0.47,
  upperArm: 0.33,
  foreArm: 0.3,
  torso: 0.56,
  hipHalf: 0.105,
  shHalf: 0.25,
  ankleZ: 0.085,
  neck: 0.06,
  head: 0.15,
};

// A neutral standing pose; motion.js fills in the rest.
export function basePose() {
  return {
    pelvisF: 0,
    pelvisZ: 1.0,
    pitch: 0.06,
    roll: 0,
    twist: 0,
    headPitch: 0,
    headYaw: 0,
    feet: [[0, -0.13, DIM.ankleZ], [0, 0.13, DIM.ankleZ]],
    hands: [[0.06, -0.3, 0.98], [0.06, 0.3, 0.98]],
    fall: 0,
    kind: "stand",
    // For a man going to the ground ("down"): floored, sacked, tackler or
    // tackled.
    role: "",
    // A blocker or a rusher with his hands on a man.
    engaged: false,
  };
}

// Two-bone IK: the middle joint (knee, elbow) between `a` and `b`, bent
// toward the hint. A joint that would end up under the turf (a man on the
// ground) bends upward instead.
function ik(out, a, b, l1, l2, hx, hy, hz, floor = 0) {
  let dx = b[0] - a[0];
  let dy = b[1] - a[1];
  let dz = b[2] - a[2];
  let d = Math.hypot(dx, dy, dz) || 1e-6;
  const max = (l1 + l2) * 0.999;
  if (d > max) {
    const k = max / d;
    b[0] = a[0] + dx * k;
    b[1] = a[1] + dy * k;
    b[2] = a[2] + dz * k;
    dx *= k;
    dy *= k;
    dz *= k;
    d = max;
  }
  const min = Math.abs(l1 - l2) * 1.001 + 1e-4;
  if (d < min) {
    if (d < 1e-5) {
      const hl = Math.hypot(hx, hy, hz) || 1;
      dx = (-hx / hl) * min;
      dy = (-hy / hl) * min;
      dz = (-hz / hl) * min;
    } else {
      const k = min / d;
      dx *= k;
      dy *= k;
      dz *= k;
    }
    b[0] = a[0] + dx;
    b[1] = a[1] + dy;
    b[2] = a[2] + dz;
    d = min;
  }
  const ux = dx / d;
  const uy = dy / d;
  const uz = dz / d;
  const along = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, l1 * l1 - along * along));
  // Bend direction: the hint, made perpendicular to the limb.
  const dot = hx * ux + hy * uy + hz * uz;
  let px = hx - dot * ux;
  let py = hy - dot * uy;
  let pz = hz - dot * uz;
  let pl = Math.hypot(px, py, pz);
  if (pl < 1e-4) {
    // Fallback orthogonal to the limb so a collinear hint never flips 180°.
    px = Math.abs(uz) < 0.9 ? -uy : 0;
    py = Math.abs(uz) < 0.9 ? ux : -uz;
    pz = Math.abs(uz) < 0.9 ? 0 : uy;
    pl = Math.hypot(px, py, pz) || 1;
  }
  px /= pl;
  py /= pl;
  pz /= pl;
  out[0] = a[0] + ux * along + px * h;
  out[1] = a[1] + uy * along + py * h;
  out[2] = a[2] + uz * along + pz * h;
  if (out[2] < floor && (hx !== 0 || hy !== 0 || hz !== 1)) ik(out, a, b, l1, l2, 0, 0, 1, floor);
}

const ease = (a, b, x) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// Solves a pose into world-space joints. `scale` oversizes the figure about
// its feet (small screens draw players a little beyond true size). `ox, oy`
// place him somewhere other than where the simulation last put him (between
// two of its ticks, say).
export function solve(o, p, build, scale = 1, ox = p.x, oy = p.y) {
  const k = scale * build.h;
  // `face` is the way he is drawn facing when that isn't the way the
  // simulation has him moving (a lineman backing up with his man in front).
  const fa = o.face ?? p.facing;
  const cf = Math.cos(fa);
  const sf = Math.sin(fa);
  const fallC = Math.cos(o.fall);
  const fallS = Math.sin(o.fall);
  // Body [f, r, z] to world. A fall tips the whole body about its feet:
  // forward for a positive angle, onto its back for a negative one.
  const W = (f, r, z) => {
    if (o.fall) {
      const ff = f * fallC + z * fallS;
      z = Math.max(0.06, -f * fallS + z * fallC);
      f = ff;
    }
    return [ox + (f * cf + r * sf) * k, oy + (f * sf - r * cf) * k, z * k];
  };
  const dir = (f, r, z) => {
    if (o.fall) {
      const ff = f * fallC + z * fallS;
      z = -f * fallS + z * fallC;
      f = ff;
    }
    return [f * cf + r * sf, f * sf - r * cf, z];
  };
  const sinP = Math.sin(o.pitch);
  const cosP = Math.cos(o.pitch);
  const sinR = Math.sin(o.roll || 0);
  const cosR = Math.cos(o.roll || 0);
  // Spine: leaning forward by `pitch`, banking to the right by `roll`.
  const tF = sinP * cosR;
  const tR = sinR;
  const tZ = cosP * cosR;
  // The torso's own right and forward, square to the spine.
  let rF = -tR * tF;
  let rR = 1 - tR * tR;
  let rZ = -tR * tZ;
  const rl = Math.hypot(rF, rR, rZ) || 1;
  rF /= rl;
  rR /= rl;
  rZ /= rl;
  // forward0 = right0 x spine, in a frame where forward x right = -up.
  const fF = rZ * tR - rR * tZ;
  const fR = rF * tZ - rZ * tF;
  const fZ = rR * tF - rF * tR;
  const ct = Math.cos(o.twist);
  const st = Math.sin(o.twist);
  // Shoulders turn about the spine by `twist` (positive brings the right
  // shoulder forward).
  const sF = rF * ct - fF * st;
  const sR = rR * ct - fR * st;
  const sZ = rZ * ct - fZ * st;
  const J = {};
  const hipW = DIM.hipHalf * (0.9 + build.w * 0.1);
  const shW = DIM.shHalf * build.w;
  J.pelvis = W(o.pelvisF, 0, o.pelvisZ);
  const cF = o.pelvisF + tF * DIM.torso;
  const cR = tR * DIM.torso;
  const cZ = o.pelvisZ + tZ * DIM.torso;
  J.chest = W(cF, cR, cZ);
  J.spine = dir(tF, tR, tZ);
  J.right = dir(sF, sR, sZ);
  J.hipRight = dir(0, 1, 0);
  J.neck = W(cF + tF * DIM.neck, cR + tR * DIM.neck, cZ + tZ * DIM.neck);
  const ha = o.pitch + o.headPitch;
  const hF = cF + tF * DIM.neck + Math.sin(ha) * DIM.head;
  const hR = cR + tR * (DIM.neck + DIM.head * 0.6);
  const hZ = cZ + tZ * DIM.neck + Math.cos(ha) * DIM.head;
  J.head = W(hF, hR, hZ);
  J.headUp = dir(Math.sin(ha), tR * 0.6, Math.cos(ha));
  const cy = Math.cos(o.headYaw);
  const sy = Math.sin(o.headYaw);
  J.headFwd = dir(Math.cos(ha) * cy, sy, -Math.sin(ha) * cy);
  J.legs = [];
  J.arms = [];
  for (let i = 0; i < 2; i++) {
    const side = i ? 1 : -1;
    const hip = W(o.pelvisF, side * hipW, o.pelvisZ - 0.02);
    const ft = o.feet[i];
    const ankle = W(ft[0], ft[1] * (0.9 + build.w * 0.1), ft[2]);
    const knee = [0, 0, 0];
    const hint = dir(1, side * 0.22, 0.25);
    ik(knee, hip, ankle, DIM.thigh * k, DIM.shin * k, hint[0], hint[1], hint[2], 0.05 * k);
    // Toes point forward and drop when the foot is off the ground.
    const lift = Math.max(0, ft[2] - DIM.ankleZ);
    const toe = W(ft[0] + 0.15 - lift * 0.1, ft[1] * (0.9 + build.w * 0.1) + side * 0.02, Math.max(0.035, ft[2] - 0.05 - lift * 0.35));
    J.legs.push({ hip, knee, ankle, toe });

    const sh = W(cF + sF * side * shW - tF * 0.03, cR + sR * side * shW - tR * 0.03, cZ + sZ * side * shW - tZ * 0.03);
    const hd = o.hands[i];
    const hand = W(hd[0], hd[1] * (0.85 + build.w * 0.15), hd[2]);
    const elbow = [0, 0, 0];
    // Steer the elbow hint smoothly outward when the hand approaches the
    // hint axis (e.g. tucked behind or crossing high over the shoulder) so
    // the bend plane never passes through a pole and flips the elbow.
    const h1 = dir(-0.75, side * 0.55, -0.5);
    const adx = hand[0] - sh[0];
    const ady = hand[1] - sh[1];
    const adz = hand[2] - sh[2];
    const ad = Math.hypot(adx, ady, adz) || 1;
    const h1l = Math.hypot(h1[0], h1[1], h1[2]) || 1;
    const rawDot = (adx * h1[0] + ady * h1[1] + adz * h1[2]) / (ad * h1l);
    let eh = h1;
    const trench = o.kind === "block" || (o.kind === "rush" && (o.engaged || o.rise < 1 || (o.handTarget && o.handTarget.role === "sackReach")));
    if (trench && !(o.reach > 0.03) && rawDot > 0.85) {
      const t = Math.min(1, (rawDot - 0.85) / 0.12);
      const s = t * t * (3 - 2 * t);
      const h2 = dir(-0.5, side * 0.5, -1.25);
      eh = [h1[0] + (h2[0] - h1[0]) * s, h1[1] + (h2[1] - h1[1]) * s, h1[2] + (h2[2] - h1[2]) * s];
    }
    // The quarterback's off hand across his chest on the ball: that elbow
    // goes down and forward, round the front of him. Bent back as any
    // other, the arm went through his chest and out of his back.
    if (o.roundChest > 0 && !o.fall) {
      const hf = hd[0] - cF;
      const hr = hd[1] - cR;
      const hz = hd[2] - cZ;
      const across = -(hf * sF + hr * sR + hz * sZ) * side;
      // (fF, fR, fZ point out of his back.)
      const aF = -(fF * ct + rF * st);
      const aR = -(fR * ct + rR * st);
      const aZ = -(fZ * ct + rZ * st);
      const ahead = hf * aF + hr * aR + hz * aZ;
      const up = hf * tF + hr * tR + hz * tZ;
      const t = ease(-0.2, 0.02, across) * ease(-0.2, 0.08, ahead) * ease(-0.55, -0.2, up) * (1 - ease(0.2, 0.5, up)) * ease(0, 1, o.roundChest);
      if (t > 0) {
        // (Round by way of straight down, so the elbow never passes
        // through the line of the arm.)
        const h3 = dir(aF + sF * side * 0.25 - tF * 1.1, aR + sR * side * 0.25 - tR * 1.1, aZ + sZ * side * 0.25 - tZ * 1.1);
        const d0 = dir(sF * side * 0.3 - tF, sR * side * 0.3 - tR, sZ * side * 0.3 - tZ);
        const [w0, w1, w2] = [(1 - t) * (1 - t), 2 * t * (1 - t), t * t];
        eh = [0, 1, 2].map((j) => eh[j] * w0 + d0[j] * w1 + h3[j] * w2);
      }
    }
    ik(elbow, sh, hand, DIM.upperArm * k, DIM.foreArm * k, eh[0], eh[1], eh[2], 0.05 * k);
    J.arms.push({ sh, elbow, hand });
  }
  J.k = k;
  return J;
}

// Where the ball sits in a carrier's hands, in world space.
export function ballInHands(J, o) {
  const a = J.arms[0].hand;
  const b = J.arms[1].hand;
  if (o.grip === "both") return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2 + 0.02];
  return [b[0], b[1], b[2] + 0.03];
}
