// The shape of a drive on the measured body (gait-drive.js): a flat back
// tipped from the hips, the hips carried ahead of the stride so that one
// line runs from the rear foot to the helmet, and the front hand kept
// under the chin. Braking sits the hips down and tips the chest back.
import { clamp, smooth, qexp, qmul, qinvmul } from "./math.js";
import { makeFK, forwardBones, forwardBone } from "./rig.js";

// Tuning, in rig units of a leg about one yard long and in radians.
export const SHAPE = {
  arch: 0.05, // bend left in the back between hips and chest
  flat: 0.85, // share of the bend beyond that taken out
  neck: 0.12, head: 0.42, // neck behind the trunk's line, head's share of it
  carry: 0.8, // how far neck and head are brought to that
  hang: 0.7, // share of the chest's turn the arms do not follow
  chin: -0.19, soft: 0.12, // highest the hand swings against the head joint
  give: 0.08, // share of the leg over which it eases into full stretch
  sitBack: -0.2, sitMost: 0.4, // braking: lean aimed for, and most taken off
  sitDown: 0.15, sitHips: 0.1, // hips down and back
  sitArms: 0.4, sitWide: 0.18, sitElbow: 0.5, // arms forward, out and bent for balance
};

const fk = makeFK(), gq = fk.gq, g = fk.gp, R = new Float64Array(4), L = new Float64Array(4);
// How far bone i's up leans forward.
function pitch(i) {
  const o = i * 4, x = gq[o], y = gq[o + 1], z = gq[o + 2], w = gq[o + 3];
  return Math.atan2(2 * (y * z + w * x), 1 - 2 * (x * x + z * z));
}
// How far the line from between the hips to between the shoulders leans.
function leanNow(r) {
  const x = (r[36] + r[66]) / 2, y = (r[37] + r[67]) / 2, z = (r[38] + r[68]) / 2;
  const qx = gq[4], qy = gq[5], qz = gq[6], qw = gq[7];
  const tx = 2 * (qy * z - qz * y), ty = 2 * (qz * x - qx * z), tz = 2 * (qx * y - qy * x);
  return Math.atan2((g[26] + g[56]) / 2 - g[5] - (z + qw * tz + qx * ty - qy * tx), (g[25] + g[55]) / 2 - g[4] - (y + qw * ty + qz * tx - qx * tz));
}
function trunk(rig, P) {
  const q = P.q;
  gq[4] = q[4]; gq[5] = q[5]; gq[6] = q[6]; gq[7] = q[7];
  g[3] = P.p[0]; g[4] = P.p[1]; g[5] = P.p[2];
  forwardBones(rig, q, fk, 2, 5);
}
function shoulders(rig, q) { forwardBones(rig, q, fk, 7, 9); forwardBones(rig, q, fk, 17, 19); }
// Turns bone i by the rig-space rotation R, its parent being bone `par`.
function turnBy(q, i, par) {
  qinvmul(L, 0, gq, par * 4, R, 0); qmul(L, 0, L, 0, gq, par * 4);
  qmul(q, i * 4, L, 0, q, i * 4);
}
function aboutX(ang) { R[0] = Math.sin(ang / 2); R[1] = 0; R[2] = 0; R[3] = Math.cos(ang / 2); }
// Turns bone i forward in rig space.
function turn(q, i, par, ang) { aboutX(ang); turnBy(q, i, par); }
// The same for a bone whose own rig-space rotation is known, or differs
// from the known one only by a turn about that same axis.
function tipOwn(q, i, ang) {
  if (ang < 1e-5 && ang > -1e-5) return;
  aboutX(ang);
  qinvmul(L, 0, gq, i * 4, R, 0); qmul(L, 0, L, 0, gq, i * 4);
  qmul(q, i * 4, q, i * 4, L, 0);
}
// Tips bone i forward in rig space and places it again.
function tip(rig, q, i, ang) {
  if (ang > 1e-5 || ang < -1e-5) turn(q, i, i - 1, ang);
  forwardBone(rig, q, fk, i);
}

// Lays the posture over P, whose feet targets `tg` (x, y, z each) stay
// where they are on the turf.
export function shapeDrive(G, rig, P, tg) {
  const w = G.shape, add = G.tip, sit = G.sit;
  if (w < 2e-3 && sit < 2e-3 && G.over < 1e-4 && add < 1e-4 && add > -1e-4) return;
  const k = rig.legs[0].reach, q = P.q, r = rig.rest, moved = (G.over - SHAPE.sitHips * G.plant) * k, down = Math.max(0, SHAPE.sitDown * sit * k - G.sunk);
  P.p[2] += moved;
  P.p[1] -= G.low * k + down;
  // A foot in the air goes part of the way with the hips.
  for (let s = 0; s < 2; s++) {
    const o = s * 3, air = 1 - clamp(P.c[s], 0, 1);
    tg[o + 2] += moved * 0.5 * air * smooth(0.25 * k, 0.5 * k, tg[o + 1]);
    // Braking steps stay low.
    if (down > 0) tg[o + 1] -= down * 0.6 * air * smooth(0.2 * k, 0.6 * k, tg[o + 1]);
  }

  trunk(rig, P); shoulders(rig, q);
  qmul(gq, 20, gq, 16, q, 20); qmul(gq, 24, gq, 20, q, 24);
  const l0 = leanNow(r), c0 = pitch(4), n0 = pitch(5), h0 = pitch(6);
  let bent = false;
  if (w > 2e-3) {
    // Take the hunch out of the back, joint by joint.
    const p1 = pitch(1), p2 = pitch(2), p3 = pitch(3);
    const b2 = Math.max(0, p2 - p1), b3 = Math.max(0, p3 - p2), b4 = Math.max(0, c0 - p3);
    const sum = b2 + b3 + b4, cut = Math.max(0, sum - SHAPE.arch) * SHAPE.flat * w;
    if (cut > 1e-4) {
      const m = -cut / sum;
      tip(rig, q, 2, m * b2); tip(rig, q, 3, m * b3); tip(rig, q, 4, m * b4);
      bent = true;
    }
  }
  const off = sit > 2e-3 ? clamp(l0 + add - SHAPE.sitBack, 0, SHAPE.sitMost) * sit : 0;
  const goal = l0 + add - off;
  // Braking opens the chest a little as well.
  if (off > 1e-3) { tip(rig, q, 2, -0.3 * off); forwardBones(rig, q, fk, 3, 5); bent = true; }
  // Every turn here is about one axis, so what the chest has turned since
  // carries the neck, the head and the shoulders along.
  let whole = goal - l0, dc = whole;
  if (bent) { shoulders(rig, q); whole = goal - leanNow(r); dc = pitch(4) - c0 + whole; }
  if (whole > 1e-5 || whole < -1e-5) { aboutX(whole); qmul(q, 4, R, 0, q, 4); }

  // The neck carries on the trunk's line and the head goes with it.
  const pull = SHAPE.carry * w;
  let n1 = n0 + 0.6 * add - 0.5 * off, h1 = h0 + 0.4 * add - 0.15 * off;
  if (pull > 0) {
    n1 += (clamp(goal - SHAPE.neck, n1 - 0.15, n1 + 0.25) - n1) * pull;
    h1 += (clamp(goal * SHAPE.head, h1 - 0.1, h1 + 0.2) - h1) * pull;
  }
  const dn = n1 - n0 - dc;
  tipOwn(q, 5, dn);
  tipOwn(q, 6, h1 - h0 - dc - dn);

  // The arms swing about the same line as before; braking brings them
  // forward and out.
  const bal = sit * G.free, back = -dc * SHAPE.hang - SHAPE.sitArms * bal;
  if (back > 1e-4 || back < -1e-4 || bal > 2e-3) for (let s = 0; s < 2; s++) {
    const A = rig.arms[s], f = 1 - (s ? G.heldR : G.heldL);
    if (f < 0.01) continue;
    if (bal > 2e-3) {
      // Straight arms bend at the elbow. The bend is read in the frame
      // the chest had before the whole body tipped.
      qexp(R, 0, back * f, 0, (s ? -1 : 1) * SHAPE.sitWide * bal * f); turnBy(q, A.up, A.cl);
      forwardBones(rig, q, fk, A.up, A.ha + 1);
      const u = A.up * 3, e = A.lo * 3, h = A.ha * 3;
      const bend = Math.atan2(g[h + 2] - g[e + 2], g[e + 1] - g[h + 1]) - Math.atan2(g[e + 2] - g[u + 2], g[u + 1] - g[e + 1]);
      turn(q, A.lo, A.up, -SHAPE.sitElbow * bal * f * (1 - smooth(0.5, 1.4, bend)));
    } else turn(q, A.up, A.cl, back * f);
  }
}

// Keeps the hand that swings forward at chin height or under.
export function capHands(G, rig, P) {
  if (G.cap < 0.01) return;
  const k = rig.legs[0].reach, q = P.q;
  trunk(rig, P); forwardBones(rig, q, fk, 5, 7);
  const s0 = SHAPE.soft * k, knee = g[19] + SHAPE.chin * k - s0;
  for (let s = 0; s < 2; s++) {
    const w = G.cap * (1 - (s ? G.heldR : G.heldL));
    if (w < 0.01) continue;
    const A = rig.arms[s], sh = A.up * 3, el = A.lo * 3, ha = A.ha * 3, fi = A.fi * 3;
    forwardBones(rig, q, fk, A.cl, A.fi + 1);
    // The knuckles, or the wrist when that is higher.
    const y = Math.max(g[ha + 1], g[ha + 1] + (g[fi + 1] - g[ha + 1]) * 0.7);
    if (y <= knee) continue;
    const want = knee + s0 * (1 - Math.exp(-(y - knee) / s0));
    const z = (g[ha + 2] + g[fi + 2]) / 2, fw = z - g[sh + 2];
    if (fw <= 0) continue;
    const f = w * smooth(0, 0.15 * k, fw);
    // Part at the elbow, so that the forearm stays out in front, and the
    // rest from the shoulder.
    const e = lower(g[el + 1], g[el + 2], y, z, y + (want - y) * 0.45, k) * f;
    if (e > 1e-4) { turn(q, A.lo, A.up, e); forwardBones(rig, q, fk, A.lo, A.fi + 1); }
    const a = lower(g[sh + 1], g[sh + 2], Math.max(g[ha + 1], g[ha + 1] + (g[fi + 1] - g[ha + 1]) * 0.7), (g[ha + 2] + g[fi + 2]) / 2, want, k) * f;
    if (a > 1e-4) turn(q, A.up, A.cl, a);
  }
}
// How far back to turn about (py, pz) to bring the point (y, z) down to `want`.
function lower(py, pz, y, z, want, k) {
  const up = y - py, fw = z - pz, r = Math.sqrt(up * up + fw * fw);
  if (r < 0.05 * k) return 0;
  return clamp(Math.atan2(up, fw) - Math.asin(clamp((want - py) / r, -1, 1)), 0, 0.6) * smooth(0.05 * k, 0.15 * k, r);
}

// A driving leg pushed out behind the hips comes to full stretch softly,
// so that the knee does not snap as the foot leaves the turf.
export function easeReach(G, rig, gp, tg) {
  const w = Math.max(G.shape, smooth(0, 0.05, G.over));
  if (w < 0.01) return;
  for (let s = 0; s < 2; s++) {
    const L = rig.legs[s], h = L.th * 3, o = s * 3, x = tg[o] - gp[h], y = tg[o + 1] - gp[h + 1], z = tg[o + 2] - gp[h + 2];
    const d = Math.sqrt(x * x + y * y + z * z), span = SHAPE.give * L.reach, from = L.reach * 0.99 - span;
    if (d <= from) continue;
    const f = 1 + ((from + span * (1 - Math.exp((from - d) / span))) / d - 1) * w;
    tg[o] = gp[h] + x * f; tg[o + 1] = gp[h + 1] + y * f; tg[o + 2] = gp[h + 2] + z * f;
  }
}
