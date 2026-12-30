// A football player's skeleton.
//
// World: x across the field, y downfield, z up, in yards. Body space is
// [forward, right, up] from the player's feet. A pose is a small spec (where
// the pelvis is, how the torso leans, turns and banks, where the feet and
// hands are); knees and elbows come from two-bone IK, so limbs never stretch.
// What a player is doing, and how one pose flows into the next, is motion.js.

import { hypot3 } from "./legacy-math.js";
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
  let d = hypot3(dx, dy, dz) || 1e-6;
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
      const hl = hypot3(hx, hy, hz) || 1;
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
  let pl = hypot3(px, py, pz);
  if (pl < 1e-4) {
    // Fallback orthogonal to the limb so a collinear hint never flips 180°.
    px = Math.abs(uz) < 0.9 ? -uy : 0;
    py = Math.abs(uz) < 0.9 ? ux : -uz;
    pz = Math.abs(uz) < 0.9 ? 0 : uy;
    pl = hypot3(px, py, pz) || 1;
  }
  px /= pl;
  py /= pl;
  pz /= pl;
  out[0] = a[0] + ux * along + px * h;
  out[1] = a[1] + uy * along + py * h;
  out[2] = a[2] + uz * along + pz * h;
  if (out[2] < floor && (hx !== 0 || hy !== 0 || hz !== 1)) ik(out, a, b, l1, l2, 0, 0, 1, floor);
}

// The frame of the figure being solved, and scratch for its hints.
const F = { cf: 0.5, sf: 0.5, fall: 0.5, fallC: 0.5, fallS: 0.5, ox: 0.5, oy: 0.5, k: 0.5 };
const H1 = [0.5, 0.5, 0.5], H2 = [0.5, 0.5, 0.5], H3 = [0.5, 0.5, 0.5];
function mixHint(t) {
  H3[0] = H1[0] + (H2[0] - H1[0]) * t; H3[1] = H1[1] + (H2[1] - H1[1]) * t; H3[2] = H1[2] + (H2[2] - H1[2]) * t;
  return H3;
}
// Body [f, r, z] to world. A fall tips the whole body about its feet:
// forward for a positive angle, onto its back for a negative one.
function W(out, f, r, z) {
  if (F.fall) {
    const ff = f * F.fallC + z * F.fallS;
    z = Math.max(0.06, -f * F.fallS + z * F.fallC);
    f = ff;
  }
  const cf = F.cf, sf = F.sf, k = F.k;
  out[0] = F.ox + (f * cf + r * sf) * k;
  out[1] = F.oy + (f * sf - r * cf) * k;
  out[2] = z * k;
  return out;
}
function dir(out, f, r, z) {
  if (F.fall) {
    const ff = f * F.fallC + z * F.fallS;
    z = -f * F.fallS + z * F.fallC;
    f = ff;
  }
  out[0] = f * F.cf + r * F.sf;
  out[1] = f * F.sf - r * F.cf;
  out[2] = z;
  return out;
}

// Solves a pose into world-space joints. `scale` oversizes the figure about
// its feet (small screens draw players a little beyond true size). `ox, oy`
// place him somewhere other than where the simulation last put him (between
// two of its ticks, say).
export function solve(o, p, build, scale = 1, ox = p.x, oy = p.y) {
  return solveInto(null, o, p, build, scale, ox, oy);
}

// The same, written over joints made before (`into`, or new ones for null).
export function solveInto(into, o, p, build, scale, ox, oy) {
  const k = scale * build.h;
  // `face` is the way he is drawn facing when that isn't the way the
  // simulation has him moving (a lineman backing up with his man in front).
  const fa = o.face ?? p.facing;
  const cf = Math.cos(fa);
  const sf = Math.sin(fa);
  const fallC = Math.cos(o.fall);
  const fallS = Math.sin(o.fall);
  F.cf = cf; F.sf = sf; F.fall = o.fall; F.fallC = fallC; F.fallS = fallS; F.ox = ox; F.oy = oy; F.k = k;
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
  const rl = hypot3(rF, rR, rZ) || 1;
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
  const J = into || { pelvis: null, chest: null, spine: null, right: null, hipRight: null, neck: null, head: null, headUp: null, headFwd: null, legs: [null, null], arms: [null, null], k };
  const hipW = DIM.hipHalf * (0.9 + build.w * 0.1);
  const shW = DIM.shHalf * build.w;
  J.pelvis = W(into ? into.pelvis : [0.5, 0.5, 0.5], o.pelvisF, 0, o.pelvisZ);
  const cF = o.pelvisF + tF * DIM.torso;
  const cR = tR * DIM.torso;
  const cZ = o.pelvisZ + tZ * DIM.torso;
  J.chest = W(into ? into.chest : [0.5, 0.5, 0.5], cF, cR, cZ);
  J.spine = dir(into ? into.spine : [0.5, 0.5, 0.5], tF, tR, tZ);
  J.right = dir(into ? into.right : [0.5, 0.5, 0.5], sF, sR, sZ);
  J.hipRight = dir(into ? into.hipRight : [0.5, 0.5, 0.5], 0, 1, 0);
  J.neck = W(into ? into.neck : [0.5, 0.5, 0.5], cF + tF * DIM.neck, cR + tR * DIM.neck, cZ + tZ * DIM.neck);
  const ha = o.pitch + o.headPitch;
  const hF = cF + tF * DIM.neck + Math.sin(ha) * DIM.head;
  const hR = cR + tR * (DIM.neck + DIM.head * 0.6);
  const hZ = cZ + tZ * DIM.neck + Math.cos(ha) * DIM.head;
  J.head = W(into ? into.head : [0.5, 0.5, 0.5], hF, hR, hZ);
  J.headUp = dir(into ? into.headUp : [0.5, 0.5, 0.5], Math.sin(ha), tR * 0.6, Math.cos(ha));
  const cy = Math.cos(o.headYaw);
  const sy = Math.sin(o.headYaw);
  J.headFwd = dir(into ? into.headFwd : [0.5, 0.5, 0.5], Math.cos(ha) * cy, sy, -Math.sin(ha) * cy);
  for (let i = 0; i < 2; i++) {
    const side = i ? 1 : -1;
    const L = into ? into.legs[i] : null, A = into ? into.arms[i] : null;
    const hip = W(L ? L.hip : [0.5, 0.5, 0.5], o.pelvisF, side * hipW, o.pelvisZ - 0.02);
    const ft = o.feet[i];
    const ankle = W(L ? L.ankle : [0.5, 0.5, 0.5], ft[0], ft[1] * (0.9 + build.w * 0.1), ft[2]);
    const knee = L ? L.knee : [0.5, 0.5, 0.5];
    const hint = dir(H1, 1, side * 0.22, 0.25);
    ik(knee, hip, ankle, DIM.thigh * k, DIM.shin * k, hint[0], hint[1], hint[2], 0.05 * k);
    // Toes point forward and drop when the foot is off the ground.
    const lift = Math.max(0, ft[2] - DIM.ankleZ);
    const toe = W(L ? L.toe : [0.5, 0.5, 0.5], ft[0] + 0.15 - lift * 0.1, ft[1] * (0.9 + build.w * 0.1) + side * 0.02, Math.max(0.035, ft[2] - 0.05 - lift * 0.35));
    if (!L) J.legs[i] = { hip, knee, ankle, toe };

    const sh = W(A ? A.sh : [0.5, 0.5, 0.5], cF + sF * side * shW - tF * 0.03, cR + sR * side * shW - tR * 0.03, cZ + sZ * side * shW - tZ * 0.03);
    const hd = o.hands[i];
    const hand = W(A ? A.hand : [0.5, 0.5, 0.5], hd[0], hd[1] * (0.85 + build.w * 0.15), hd[2]);
    const elbow = A ? A.elbow : [0.5, 0.5, 0.5];
    // Steer the elbow hint smoothly outward when the hand approaches the
    // hint axis (e.g. tucked behind or crossing high over the shoulder) so
    // the bend plane never passes through a pole and flips the elbow.
    const h1 = dir(H1, -0.75, side * 0.55, -0.5);
    const adx = hand[0] - sh[0];
    const ady = hand[1] - sh[1];
    const adz = hand[2] - sh[2];
    const ad = hypot3(adx, ady, adz) || 1;
    const h1l = hypot3(h1[0], h1[1], h1[2]) || 1;
    const rawDot = (adx * h1[0] + ady * h1[1] + adz * h1[2]) / (ad * h1l);
    let eh = h1;
    // (A quarterback with the ball at his chest keeps his elbows under it.)
    if (o.carries > 0) {
      dir(H2, 0.1, side * 0.35, -1);
      eh = mixHint(o.carries);
    }
    const trench = o.kind === "block" || (o.kind === "rush" && (o.engaged || o.rise < 1 || (o.handTarget && o.handTarget.role === "sackReach")));
    if (trench && !(o.reach > 0.03) && rawDot > 0.85) {
      const t = Math.min(1, (rawDot - 0.85) / 0.12);
      const s = t * t * (3 - 2 * t);
      dir(H2, -0.5, side * 0.5, -1.25);
      eh = mixHint(s);
    }
    ik(elbow, sh, hand, DIM.upperArm * k, DIM.foreArm * k, eh[0], eh[1], eh[2], 0.05 * k);
    if (!A) J.arms[i] = { sh, elbow, hand };
  }
  J.k = k;
  return J;
}

// Where the ball sits in a carrier's hands, in world space.
export function ballInHands(J, o) {
  const a = J.arms[0].hand;
  const b = J.arms[1].hand;
  // (tuck: just caught, how much of it is still between both hands.)
  if (o.tuck != null) {
    const t = Math.min(1, o.tuck);
    return [b[0] + (a[0] - b[0]) * 0.5 * t, b[1] + (a[1] - b[1]) * 0.5 * t, b[2] + 0.03 + ((a[2] - b[2]) * 0.5 - 0.01) * t];
  }
  // (Fitted between the palms, and no farther off the throwing hand than
  // the ball is wide while they come apart or together.)
  if (o.carries > 0 && o.grip === "both") {
    const d = hypot3(a[0] - b[0], a[1] - b[1], a[2] - b[2]) || 1;
    const most = 0.11 * (J.k || 1);
    const t = d * 0.5 > most ? (most + (d * 0.5 - most) * 0.15) / d : 0.5;
    return [b[0] + (a[0] - b[0]) * t, b[1] + (a[1] - b[1]) * t, b[2] + (a[2] - b[2]) * t + 0.01 * (J.k || 1)];
  }
  if (o.grip === "both") return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2 + 0.02];
  return [b[0], b[1], b[2] + 0.03];
}

// The spot on the turf under a body as it is drawn, for the ring and the
// shadow beneath it: under his hips, or where he is put (`x`, `y`) when
// there are no joints for him.
export function underBody(J, x, y, out = [0, 0]) {
  out[0] = J && J.pelvis ? J.pelvis[0] : x;
  out[1] = J && J.pelvis ? J.pelvis[1] : y;
  return out;
}
