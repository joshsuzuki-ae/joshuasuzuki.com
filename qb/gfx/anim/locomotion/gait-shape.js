// The shape of a drive on the measured body (gait-drive.js): a flat back
// tipped from the hips, the hips carried ahead of the stride so that one
// line runs from the rear foot to the helmet, and the front hand kept
// under the chin. Braking sits the hips down and tips the chest back. The
// arms swing further in a drive and easier in a cruise.
//
// What each clip shows of its back and its arm swing is measured once and
// kept in tables, so that a frame only mixes and applies it.
import { clamp, smooth, damp, qmul, qinvmul, qrot } from "./math.js";
import { sample, syncTime, dutyOf } from "./library.js";
import { makePose, makeFK, forward, forwardBones } from "./rig.js";
import { TUNE, clipGait, chest, swingOf } from "./gait-drive.js";
import { handoffLeft } from "./gait-handoff.js";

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

const fk = makeFK(), gq = fk.gq, g = fk.gp, R = new Float64Array(4), Lq = new Float64Array(4), V = new Float64Array(3);

// ---- Turns about one axis, laid in front of a bone's own.
// sin and cos of half of an angle well under a right angle.
const hs = (h) => h * (1 - (h * h) / 6 * (1 - (h * h) / 20));
const hc = (h) => 1 - (h * h) / 2 * (1 - (h * h) / 12);
// The spine, neck and collarbones keep their left close to the body's.
function tipX(q, o, ang) {
  if (ang < 1e-5 && ang > -1e-5) return;
  const h = ang / 2, s = hs(h), c = hc(h), x = q[o], y = q[o + 1], z = q[o + 2], w = q[o + 3];
  q[o] = c * x + s * w; q[o + 1] = c * y - s * z; q[o + 2] = c * z + s * y; q[o + 3] = c * w - s * x;
}
function tipBy(q, o, x, y, z) {
  const a = Math.sqrt(x * x + y * y + z * z);
  if (a < 1e-5) return;
  const h = a / 2, s = hs(h) / a, ax = x * s, ay = y * s, az = z * s, aw = hc(h), bx = q[o], by = q[o + 1], bz = q[o + 2], bw = q[o + 3];
  q[o] = aw * bx + ax * bw + ay * bz - az * by;
  q[o + 1] = aw * by - ax * bz + ay * bw + az * bx;
  q[o + 2] = aw * bz + ax * by - ay * bx + az * bw;
  q[o + 3] = aw * bw - ax * bx - ay * by - az * bz;
}

// ---- Tables.
// Of the trunk: lean, bend at each joint of the back, lean given up per
// radian of bend taken out, pitch of neck, head and chest, swing range.
const NT = 10, LEAN = 0, B2 = 1, LIFT = 4, NECK = 5, HEAD = 6, CHEST = 7, LO = 8, HI = 9;
// Of the arms at each moment: swing left and right, and how straight each is.
const NA = 4, CYCLE = 24, HZ = 30;

function pitch(i) {
  const o = i * 4, x = gq[o], y = gq[o + 1], z = gq[o + 2], w = gq[o + 3];
  return Math.atan2(2 * (y * z + w * x), 1 - 2 * (x * x + z * z));
}
const leanNow = () => Math.atan2((g[26] + g[56] - g[38] - g[68]) / 2, (g[25] + g[55] - g[37] - g[67]) / 2);
const P0 = makePose();

// Adds what pose P0 shows to row `o` of T, scaled by k.
function measureTrunk(rig, T, o, k) {
  const q = P0.q;
  forward(rig, P0, fk);
  const l0 = leanNow(), p1 = pitch(1), p2 = pitch(2), p3 = pitch(3), c0 = pitch(4);
  const b2 = Math.max(0, p2 - p1), b3 = Math.max(0, p3 - p2), b4 = Math.max(0, c0 - p3), sum = b2 + b3 + b4;
  T[o + LEAN] += l0 * k; T[o + B2] += b2 * k; T[o + B2 + 1] += b3 * k; T[o + B2 + 2] += b4 * k;
  T[o + NECK] += pitch(5) * k; T[o + HEAD] += pitch(6) * k; T[o + CHEST] += c0 * k;
  // A straight back is probed with an even share at each joint.
  const cut = 0.2, m = sum > 0.02 ? -cut / sum : 0;
  tipX(q, 8, m ? m * b2 : -cut / 3); tipX(q, 12, m ? m * b3 : -cut / 3); tipX(q, 16, m ? m * b4 : -cut / 3);
  forward(rig, P0, fk);
  T[o + LIFT] += ((l0 - leanNow()) / cut) * k;
}
function measureArms(rig, A, o) {
  forward(rig, P0, fk); chest(P0.q);
  for (let s = 0; s < 2; s++) {
    const B = rig.arms[s], u = B.up * 3, e = B.lo * 3, h = B.ha * 3;
    A[o + s] = swingOf(rig, P0.q, B);
    const bend = Math.atan2(g[h + 2] - g[e + 2], g[e + 1] - g[h + 1]) - Math.atan2(g[e + 2] - g[u + 2], g[u + 1] - g[e + 1]);
    A[o + 2 + s] = 1 - smooth(0.5, 1.4, bend);
  }
}

// The hinge of each elbow in its upper arm's frame, bending positive.
function hinges(lib) {
  const rig = lib.rig, r = rig.rest, H = new Float64Array(6), lad = lib.sets.ladders[0], c = lad[lad.length >> 1];
  for (let i = 0; i < 8; i++) {
    sample(lib, c, (i / 8) * c.dur, P0);
    for (let s = 0; s < 2; s++) {
      const B = rig.arms[s], u = B.lo * 3, f = B.ha * 3;
      qrot(V, 0, P0.q, B.lo * 4, r[f], r[f + 1], r[f + 2]);
      H[s * 3] += r[u + 1] * V[2] - r[u + 2] * V[1]; H[s * 3 + 1] += r[u + 2] * V[0] - r[u] * V[2]; H[s * 3 + 2] += r[u] * V[1] - r[u + 1] * V[0];
    }
  }
  for (let s = 0; s < 6; s += 3) {
    const n = Math.hypot(H[s], H[s + 1], H[s + 2]);
    if (n < 1e-6) H[s] = -1; else for (let m = 0; m < 3; m++) H[s + m] /= n;
  }
  return H;
}

// Libraries fitted to other skeletons may share their clips.
const shelves = new WeakMap();
export function shelfOf(lib) {
  let S = shelves.get(lib);
  if (!S) shelves.set(lib, (S = { lib, of: new Array(lib.clips.length).fill(null), hinge: hinges(lib) }));
  return S;
}
export function lookOf(S, c) {
  return S.of[c.index] || (S.of[c.index] = measure(S.lib, c));
}
function measure(lib, c) {
  const rig = lib.rig, K = clipGait(lib, c);
  let T, A, n;
  if (c.loop) {
    n = CYCLE; T = new Float64Array(NT); A = new Float64Array((n + 1) * NA);
    const duty = dutyOf(c);
    for (let i = 0; i < n; i++) {
      sample(lib, c, syncTime(c, i / n, duty, 0), P0);
      measureArms(rig, A, i * NA);
      if (i % 3 === 0) measureTrunk(rig, T, 0, 3 / n);
    }
    A.copyWithin(n * NA, 0, NA);
    T[LO] = K.lo; T[HI] = K.hi;
  } else {
    n = Math.ceil(c.dur * HZ); T = new Float64Array((n + 1) * NT); A = new Float64Array((n + 1) * NA);
    for (let i = 0; i <= n; i++) {
      sample(lib, c, Math.min(c.dur, i / HZ), P0);
      measureArms(rig, A, i * NA);
      measureTrunk(rig, T, i * NT, 1);
      T[i * NT + LO] = K.lo; T[i * NT + HI] = K.hi;
    }
  }
  return { T, A, n, loop: !!c.loop };
}

// ---- Mixing what is under him now.
const T = new Float64Array(NT), M = new Float64Array(NA);
function mixIn(K, x, k, arms) {
  const at = K.loop ? x * CYCLE : clamp(x * HZ, 0, K.n - 1e-3), i = Math.floor(at), f = at - i;
  const S = K.T, A = K.A, o = i * NA;
  if (K.loop) {
    if (k === 1) for (let m = 0; m < NT; m++) T[m] = S[m];
    else for (let m = 0; m < NT; m++) T[m] += (S[m] - T[m]) * k;
  } else for (let m = 0, b = i * NT; m < NT; m++) T[m] += (S[b + m] + (S[b + NT + m] - S[b + m]) * f - T[m]) * k;
  if (arms) for (let m = 0; m < NA; m++) M[m] += (A[o + m] + (A[o + NA + m] - A[o + m]) * f - M[m]) * k;
}
// Whether there is anything to read. Other clips keep what was last read.
function read(L, st, arms) {
  if (!L.live) return false;
  if (L.shot) { mixIn(L.shot, st.t, 1, arms); return true; }
  const ph = st.phase - Math.floor(st.phase);
  mixIn(L.c0, ph, 1, arms);
  if (L.w > 0.002) mixIn(L.c1, ph, L.w, arms);
  if (L.d0) {
    const k1 = L.k * L.dw, k0 = k1 < 1 ? (L.k - k1) / (1 - k1) : 0;
    if (k0 > 0.002) mixIn(L.d0, ph, k0, arms);
    if (k1 > 0.002) mixIn(L.d1, ph, k1, arms);
  }
  if (L.hand && L.hand.c) mixIn(L.over, L.hand.t, handoffLeft(L.hand), arms);
  return true;
}

// Before the posture is laid on: reads the clips under him and eases
// across changes between them.
function gather(L, a, dt, trunk, arms) {
  const D = L.D, fresh = !L.known || !(dt > 0);
  if (!read(L, a.sel.st, arms)) { M[2] = L.A[4]; M[3] = L.A[5]; return L.known; }
  if (arms) { L.A[4] = M[2]; L.A[5] = M[3]; }
  if (fresh) { for (let m = 0; m < NT; m++) D[m] = T[m]; L.known = true; return true; }
  if (!trunk) for (let m = 0; m < LO; m++) D[m] = T[m];
  else { const k = damp(0.06, dt); for (let m = 0; m < LO; m++) D[m] += (T[m] - D[m]) * k; }
  const j = damp(0.1, dt);
  D[LO] += (T[LO] - D[LO]) * j; D[HI] += (T[HI] - D[HI]) * j;
  return true;
}

// Lays the posture over P, whose feet targets `tg` (x, y, z each) stay
// where they are on the turf. `tz` is the tilt already laid on.
export function shapeDrive(G, a, rig, P, tg, dt, tz, lean) {
  const L = G.look, A = L.A;
  L.hang = L.bal = 0; L.capL = L.capR = false;
  const shaped = lean && G.shaped;
  const w = shaped ? G.shape : 0, add = shaped ? G.tip : 0, sit = shaped ? G.sit : 0;
  const body = shaped && (w > 2e-3 || sit > 2e-3 || G.over > 1e-4 || add > 1e-4 || add < -1e-4);
  const p = G.pump, e = G.calm * TUNE.easy, cap = G.shaped && G.cap >= 0.01;
  const swings = G.armL >= 0.01 && (p >= 0.01 || e >= 0.003) && L.live;
  const arms = swings || cap || sit > 2e-3;
  if (!body && !arms && A[0] === 0 && A[1] === 0 && A[2] === 0 && A[3] === 0) { L.known = false; return; }
  if (!gather(L, a, dt, body, arms)) return;
  const D = L.D;

  if (body) {
    const k = rig.legs[0].reach, q = P.q, moved = (G.over - SHAPE.sitHips * G.plant) * k, down = Math.max(0, SHAPE.sitDown * sit * k - G.sunk);
    P.p[2] += moved;
    P.p[1] -= G.low * k + down;
    // A foot in the air goes part of the way with the hips.
    for (let s = 0; s < 2; s++) {
      const o = s * 3, air = 1 - clamp(P.c[s], 0, 1);
      tg[o + 2] += moved * 0.5 * air * smooth(0.25 * k, 0.5 * k, tg[o + 1]);
      // Braking steps stay low.
      if (down > 0) tg[o + 1] -= down * 0.6 * air * smooth(0.2 * k, 0.6 * k, tg[o + 1]);
    }

    const l0 = D[LEAN] + tz, n0 = D[NECK] + 1.1 * tz, h0 = D[HEAD] + 0.8 * tz;
    let bent = 0, lift = 0;
    if (w > 2e-3) {
      // Take the hunch out of the back, joint by joint.
      const b2 = D[B2], b3 = D[B2 + 1], b4 = D[B2 + 2], sum = b2 + b3 + b4, cut = (sum - SHAPE.arch) * SHAPE.flat * w;
      if (cut > 1e-4) {
        const m = -cut / sum;
        tipX(q, 8, m * b2); tipX(q, 12, m * b3); tipX(q, 16, m * b4);
        bent = -cut; lift = cut * D[LIFT];
      }
    }
    const off = sit > 2e-3 ? clamp(l0 + add - SHAPE.sitBack, 0, SHAPE.sitMost) * sit : 0;
    const goal = l0 + add - off;
    // Braking opens the chest a little as well.
    if (off > 1e-3) { tipX(q, 8, -0.3 * off); bent -= 0.3 * off; lift += 0.3 * off * 0.9; }
    // Every turn here is about one axis, so what the chest has turned since
    // carries the neck, the head and the shoulders along.
    const whole = goal - l0 + lift, dc = bent + whole;
    tipX(q, 4, whole);

    // The neck carries on the trunk's line and the head goes with it.
    const pull = SHAPE.carry * w;
    let n1 = n0 + 0.6 * add - 0.5 * off, h1 = h0 + 0.4 * add - 0.15 * off;
    if (pull > 0) {
      n1 += (clamp(goal - SHAPE.neck, n1 - 0.15, n1 + 0.25) - n1) * pull;
      h1 += (clamp(goal * SHAPE.head, h1 - 0.1, h1 + 0.2) - h1) * pull;
    }
    const dn = n1 - n0 - dc;
    tipX(q, 20, dn);
    tipX(q, 24, h1 - h0 - dc - dn);

    // The arms swing about the same line as before; braking brings them
    // forward and out.
    const bal = (L.bal = sit * G.free), back = -dc * SHAPE.hang - SHAPE.sitArms * bal;
    L.hang = (1 - SHAPE.hang) * dc;
    if (back > 1e-4 || back < -1e-4 || bal > 2e-3) {
      // The body's forward in the collarbone's frame.
      const c = D[CHEST] + tz + dc, fy = bal > 2e-3 ? Math.sin(c) : 0, fz = bal > 2e-3 ? Math.cos(c) : 0, H = L.lib.hinge;
      for (let s = 0; s < 2; s++) {
        const f = 1 - (s ? G.heldR : G.heldL), o = 32 + s * 40;
        if (f < 0.01) continue;
        if (bal > 2e-3) {
          const out = (s ? -1 : 1) * SHAPE.sitWide * bal * f, bend = SHAPE.sitElbow * bal * f * M[2 + s];
          tipBy(q, o, back * f, out * fy, out * fz);
          tipBy(q, o + 4, H[s * 3] * bend, H[s * 3 + 1] * bend, H[s * 3 + 2] * bend);
        } else tipX(q, o, back * f);
      }
    }
  }

  // Fuller arm swing in a drive, an easier one in a cruise. Only what the
  // clips fall short of is added, and it follows the arm softly so that a
  // change of clip is never sharpened.
  const lo = D[LO], hi = D[HI], mid = (lo + hi) / 2, half = Math.max(0.3, (hi - lo) / 2);
  const nL = clamp((M[0] - L.hang - mid) / half, -1, 1), nR = clamp((M[1] - L.hang - mid) / half, -1, 1);
  // Only a hand on its way forward comes near the chin.
  if (cap) { L.capL = !L.live || nL > -0.3; L.capR = !L.live || nR > -0.3; }
  const back = swings ? clamp(TUNE.back + lo, 0, TUNE.pumpB) * p - e * half : 0, fore = swings ? clamp(TUNE.fore - hi, 0, TUNE.pumpF) * p - e * half : 0;
  const kt = dt > 0 ? damp(0.035, dt) : 1;
  for (let s = 0; s < 2; s++) {
    const n = s ? nR : nL, f = swings ? (s ? G.armR : G.armL) : 0;
    const goal = f > 0 ? n * (n > 0 ? fore : back) * f : 0;
    // The elbow opens as the arm drives back, throwing the hand behind the hip.
    const open = f > 0 && n < 0 && p > 0 ? -TUNE.open * p * smooth(0, 1, -n) * f : 0;
    let t = A[s] + (goal - A[s]) * kt, o = A[s + 2] + (open - A[s + 2]) * kt;
    if (!f) { if (t < 1e-3 && t > -1e-3) t = 0; if (o > -1e-3) o = 0; }
    A[s] = t; A[s + 2] = o;
  }
}

// Lays the swing shapeDrive worked out over the arms, after effort.js.
export function swingArms(G, rig, P) {
  const L = G.look, A = L.A, q = P.q;
  if (A[0] !== 0 || A[1] !== 0 || A[2] !== 0 || A[3] !== 0) {
    const H = L.lib.hinge;
    for (let s = 0; s < 2; s++) {
      const o = 32 + s * 40, b = A[s + 2];
      // About the chest's left the arm goes back.
      tipX(q, o, -A[s]);
      if (b < -1e-3) tipBy(q, o + 4, H[s * 3] * b, H[s * 3 + 1] * b, H[s * 3 + 2] * b);
    }
  }
  if (L.capL || L.capR) capHands(G, rig, P);
}

// Turns bone i forward in rig space, its parent being bone `par`.
function turn(q, i, par, ang) {
  R[0] = hs(ang / 2); R[1] = 0; R[2] = 0; R[3] = hc(ang / 2);
  qinvmul(Lq, 0, gq, par * 4, R, 0); qmul(Lq, 0, Lq, 0, gq, par * 4);
  qmul(q, i * 4, Lq, 0, q, i * 4);
}
// Keeps the hand that swings forward at chin height or under.
function capHands(G, rig, P) {
  const k = rig.legs[0].reach, q = P.q, L = G.look;
  gq[4] = q[4]; gq[5] = q[5]; gq[6] = q[6]; gq[7] = q[7];
  g[3] = P.p[0]; g[4] = P.p[1]; g[5] = P.p[2];
  forwardBones(rig, q, fk, 2, 7);
  const s0 = SHAPE.soft * k, knee = g[19] + SHAPE.chin * k - s0;
  for (let s = 0; s < 2; s++) {
    if (!(s ? L.capR : L.capL)) continue;
    const w = G.cap * (1 - (s ? G.heldR : G.heldL));
    if (w < 0.01) continue;
    const A = rig.arms[s], sh = A.up * 3, el = A.lo * 3, ha = A.ha * 3, fi = A.fi * 3;
    forwardBones(rig, q, fk, A.cl, A.fi + 1);
    // The knuckles, or the wrist when that is higher.
    const y = Math.max(g[ha + 1], g[ha + 1] + (g[fi + 1] - g[ha + 1]) * 0.7);
    if (y <= knee) continue;
    const z = (g[ha + 2] + g[fi + 2]) / 2, fw = z - g[sh + 2];
    if (fw <= 0) continue;
    const want = knee + s0 * (1 - Math.exp(-(y - knee) / s0)), f = w * smooth(0, 0.15 * k, fw);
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
  if (G.shape < 0.01 && G.over < 1e-3) return;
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
