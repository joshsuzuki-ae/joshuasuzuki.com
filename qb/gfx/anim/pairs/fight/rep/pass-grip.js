// Hands that stay on the other man. Each grip is a place on the surface of
// his upper body (pass-shell.js). It fights in short shifts along that
// surface, holding between them. Only a short strike lifts a hand off.
import { SIDES, handFrame } from "../../rig.js";
import { setArm } from "../../poser.js";
import * as T from "../../scratch.js";
import { dot, len, norm, clamp, lerp, sat, smooth, wrap, qm, slerp } from "../../math.js";
import { hypot2, hypot3 } from "../../../../../js/gameday/hypot.js";
import { onShell, AZ_LO, AZ_HI, EL_LO, EL_HI } from "./pass-shell.js";

const DT = 1 / 60, UP = [0, 0, 1];
const fol = (x = 0) => ({ x, v: 0 });
const to = (o, g, w, z = 1) => { for (let i = 0; i < 2; i++) { o.v += ((g - o.x) * w * w - 2 * z * w * o.v) * (DT / 2); o.x += o.v * (DT / 2); } return o.x; };

// Strikes: [off the surface, up, out] at their height.
const STRIKES = { chop: [0.16, 0.26, 0.08], swipe: [0.16, 0.08, 0.24], rip: [0.16, -0.26, 0.06], jab: [0.26, -0.12, 0.04], swim: [0.1, 0.3, 0.12], press: [0.24, -0.16, -0.06] };

export const createGrip = (S) => ({
  S, az: fol(0.3), el: fol(-0.2), arm: fol(), flare: fol(0.6), twist: fol(), off: fol(), pull: fol(), give: fol(), ta: 0.3, te: 0.2, mate: fol(),
  gAz: 0.3, gEl: -0.2, gArm: 0, gFlare: 0.6, gTwist: 0, gOff: 0, gMate: 0, stiff: 18,
  // The shift this grip holds until `until`, and the one asked for at `due`.
  su: 0, sv: 0, sw: 0, nu: 0, nv: 0, nw: 0, due: -1, until: 0,
  u: 1, dur: 0.2, hit: STRIKES.jab, amp: 1,
  arcW: fol(), gArc: 0, arcA: 0, away: fol(), up: fol(), gAway: 0, gUp: 0,
  sp: null, ride: [0, 0, 0], pole: null, q: null, tw: null, rel: null, mAz: 0.4, mEl: 0.1, mSg: 1, mAt: [0, 0, 0], mN: [0, 0, 1], hasM: false,
});

export function strike(h, kind, dur = 0.2, amp = 1) { h.u = 0; h.dur = dur; h.hit = STRIKES[kind] || STRIKES.jab; h.amp = amp; }

const P0 = T.v3(), N0 = T.v3(), P1 = T.v3(), N1 = T.v3(), C0 = T.v3(), CQ = T.v4(), D0 = T.v3();
const CEN = [[0.14, 0.237, 0.056], [-0.14, 0.237, 0.056]];
const LIFT = 0.02, WAS = [0, 0, 0];
const set3 = (o, x, y, z) => { o[0] = x; o[1] = y; o[2] = z; };

// Places a grip falls back to when its own is out of reach.
const NEAR = [[-0.8, -0.2], [-0.5, 0.2], [-0.4, -0.5], [0, -0.3], [0.3, 0.2], [0.7, 0.5], [1.1, 0.6], [0.6, -0.4], [1.5, 0.4], [0.4, 0.7], [1.3, 0.75], [1.9, 0.5], [1.0, -0.1], [1.4, -0.1], [1.0, -0.6], [-0.3, -0.8], [0.3, -0.8], [0.0, 0.9]];
// And for a grip kept inside, on the near half of his chest.
const INSIDE = [[-0.9, -0.2], [-0.9, 0.2], [-0.6, -0.5], [-0.5, 0.1], [-0.4, 0.5], [-0.1, -0.3], [0.1, 0.2], [0.3, -0.1], [0.2, 0.55], [0.55, 0.0], [0.55, 0.4], [0.8, 0.1], [0.8, 0.45], [-0.8, -0.6], [-0.7, 0.6], [-0.2, -0.8], [0.4, -0.8], [0.0, 0.9], [-0.5, 0.9]];
const far = (a, b) => len(T.subTo(D0, a, b));

// The grip on O's side `sg` nearest (az, el) that a shoulder at `so` reaches.
function reachFor(O, sg, az, el, so, most, least, h) {
  onShell(P0, N0, O, sg, az, el, LIFT);
  let d = far(P0, so), want = 0;
  if (d > most) {
    // The nearest place in reach that is least far from the one asked for.
    let best = 1e9, ba = h.ta, be = h.te;
    const L = h.inside ? INSIDE : NEAR;
    for (let i = -1; i < L.length; i++) {
      const ca = i < 0 ? (h.inside ? Math.min(h.ta, 0.85) : h.ta) : L[i][0], ce = i < 0 ? h.te : L[i][1];
      const dc = far(onShell(P1, null, O, sg, ca, ce, LIFT), so);
      const cost = Math.max(0, dc - most * 0.95) * 12 + hypot2(ca - az, (ce - el) * 2) * 0.3 + (i < 0 ? -0.08 : 0);
      if (cost < best) { best = cost; ba = ca; be = ce; }
    }
    if (h.pull.x < 0.05 || !h.sp) { h.ta = ba; h.te = be; } else { h.ta += (ba - h.ta) * 0.2; h.te += (be - h.te) * 0.25; }
    const dc = far(onShell(P1, null, O, sg, h.ta, h.te, LIFT), so);
    want = d - dc > 1e-3 ? sat(((d - most) / (d - dc)) * 1.15) : 0;
  }
  const k = h.sp ? sat(to(h.pull, want, want > h.pull.x ? 40 : 8)) : (h.pull.x = want);
  if (k > 0.001) { az = lerp(az, h.ta, k); el = lerp(el, h.te, k); onShell(P0, N0, O, sg, az, el, LIFT); d = far(P0, so); }
  // Crowded: the hand gives way outward and down along the body.
  const c = h.sp ? sat(to(h.give, sat((least - d) / (0.2 * O.k)) * 0.6, 14)) : 0;
  if (c > 0.001) { onShell(P0, N0, O, sg, clamp(az + (h.inside ? 0.15 : 0.5) * c, AZ_LO, AZ_HI), clamp(el - 0.5 * c, EL_LO, EL_HI), LIFT); d = far(P0, so); }
  return d - most;
}

// Where on a helper's body the hand from `so` takes hold.
function onMate(h, M, so, most, slide) {
  T.qrotTo(D0, T.qiTo(CQ, M.q[4]), T.subTo(D0, so, M.p[4]));
  const sg = h.hasM && Math.abs(D0[0]) < 0.12 * M.k ? h.mSg : D0[0] >= 0 ? 1 : -1;
  T.atTo(C0, M.p[4], M.q[4], CEN[sg > 0 ? 0 : 1], M.k);
  T.qrotTo(D0, CQ, T.subTo(D0, so, C0));
  const l = len(D0) || 1;
  // Crowded against him, the hand takes hold further round and lower.
  const cr = sat((0.62 * M.k - l) / (0.25 * M.k));
  const ta = clamp(Math.atan2(D0[0] * sg, D0[2]) + 0.25 + slide * 0.3 + 0.7 * cr, -0.3, 1.9), te = clamp(Math.asin(clamp(D0[1] / l, -1, 1)) * 0.5 + 0.25 + slide * 0.3 - 0.5 * cr, -0.6, 0.9);
  if (!h.hasM || sg !== h.mSg) { h.mAz = ta; h.mEl = te; } else { h.mAz += (ta - h.mAz) * 0.25; h.mEl += (te - h.mEl) * 0.25; }
  h.mSg = sg; h.hasM = true;
  onShell(h.mAt, h.mN, M, sg, h.mAz, h.mEl, LIFT);
  return len(T.subTo(D0, h.mAt, so)) - most;
}
// How far short of the helper a hand from `so` would fall.
export function mateShort(h, M, so, most) { return onMate(h, M, so, most, 0); }

// Keeps a hand at least `least` off its shoulder, easing it out and down
// the closer it comes, so that the arm never folds through itself.
function clear(at, so, fw, lat, least, k) {
  const near = T.sub(at, so), nl = len(near);
  if (nl >= least) return at;
  const c = (least - nl) / k;
  return T.madd(so, T.norm(T.madd(T.madd(T.madd(near, fw, 1.5 * c), lat, 1.2 * c), UP, -0.6 * c), fw), least);
}

const ARM = { at: null, q: null, pole: null, soft: 0.06, limit: 1.3 };

// Places grip `h` of man `m` on man `o`. `fw` points at him and `lat` out
// on this hand's side. `rest` is where a hand let go goes. `M` is a
// helper's pose this hand may take instead.
export function placeGrip(m, o, h, fw, lat, rest, M) {
  T.rewind();
  const P = m.P, S = h.S, so = P.p[S.arm.a], k = P.k, O = o.P, os = SIDES[S.i ^ 1];
  const full = (S.arm.lu + S.arm.ll) * k, reach = full * 0.92 + 0.07 * k, most = full * 0.85 + 0.07 * k;
  if (!h.sp) { h.az.x = h.gAz; h.el.x = h.gEl; h.arm.x = h.gArm; h.flare.x = h.gFlare; h.twist.x = h.gTwist; h.off.x = h.gOff; }
  const az = to(h.az, h.gAz, h.stiff), el = to(h.el, h.gEl, h.stiff), arm = sat(to(h.arm, h.gArm, 16));
  const flare = to(h.flare, h.gFlare, 18, 0.8), twist = to(h.twist, h.gTwist, 20), off = sat(to(h.off, h.gOff, 14));
  const away = to(h.away, h.gAway, 26), up = to(h.up, h.gUp, 26);
  if (h.u < 1) h.u = Math.min(1, h.u + DT / h.dur);
  let at, n, f, pole, curl = 0.6;
  if (off < 0.995) {
    reachFor(O, os.sg, az, el, so, most, 0.3 * k, h);
    at = T.vec(P0[0], P0[1], P0[2]); n = T.mul(N0, -1);
    if (arm > 0.01) {
      // Clamped round the outside of his upper arm.
      const sh = O.p[os.arm.a], elb = o.elbow[os.i] ? T.add(sh, o.elbow[os.i]) : T.madd(T.madd(sh, UP, -0.25 * O.k), fw, -0.1 * O.k);
      const ax = T.norm(T.sub(elb, sh)), u = clamp(0.75 - el * 0.4, 0.4, 1.0);
      const out = T.norm(T.reject(h.inside ? T.madd(T.madd(T.mul(lat, 0.2), UP, -0.5), fw, -0.8) : T.madd(T.madd(lat, UP, 0.35), fw, -0.5), ax), lat);
      const q = T.madd(T.mix(sh, elb, u), out, o.ru * 0.95 + 0.02 * k);
      at = T.mix(at, q, arm); n = T.norm(T.mix(n, T.mul(out, -1), arm), n);
    }
    const mw = sat(to(h.mate, M ? h.gMate : 0, 12));
    if (M) onMate(h, M, so, most, twist * 1.6);
    if (mw > 0.01 && h.hasM) { at = T.madd(T.mix(at, h.mAt, mw), UP, 0.06 * Math.sin(Math.PI * mw)); n = T.norm(T.mix(n, T.mul(h.mN, -1), mw), n); }
    // Fingers run on from the forearm, up the chest or over the pad.
    const line = T.norm(T.sub(at, so), fw);
    f = T.norm(T.reject(T.madd(T.madd(line, UP, 0.7 - 0.5 * sat(el)), lat, -0.25 + twist * 0.9), n), T.norm(T.reject(UP, n), fw));
    // Reaching far, the fingers run on so that the elbow keeps a bend.
    f = T.norm(T.mix(f, line, 0.6 * sat((len(T.sub(at, so)) - most * 0.85) / (0.15 * full))), f);
    if (twist) f = T.qrot(T.qa(n, twist * 0.5 * S.sg), f);
    // Elbows work out and down; a high grip carries the elbow higher.
    const high = sat((el + 0.1) / 1.0);
    pole = T.norm(T.madd(T.madd(T.mul(lat, 0.3 + flare), UP, lerp(-1.0, -0.5, sat(high * 0.4 + (flare - 0.8))) - 0.4 * (h.low || 0)), fw, -0.3));
    if (h.u < 1) {
      // Off quickly and home hard.
      const s0 = Math.sin(Math.PI * h.u), s = s0 * s0 * k * h.amp, H = h.hit;
      at = T.madd(T.madd(T.madd(T.madd(at, n, -H[0] * s), fw, -0.04 * s), UP, H[1] * s), lat, H[2] * s);
      pole = T.norm(T.madd(T.madd(pole, lat, 0.5 * s), UP, H[1] * 3 * s));
      curl -= 0.35 * s;
    }
    if (away || up) at = T.madd(T.madd(at, fw, -away), UP, up);
    const aw = sat(to(h.arcW, h.gArc, 22));
    if (aw > 0.01) {
      const d = T.norm(T.madd(T.madd(T.mul(fw, Math.cos(h.arcA)), UP, Math.sin(h.arcA)), lat, 0.4));
      at = T.mix(at, T.madd(so, d, reach * 0.82), aw);
      f = T.norm(T.mix(f, d, aw)); n = T.norm(T.madd(T.mix(n, T.mul(lat, -1), aw), UP, -0.8 * aw));
      pole = T.norm(T.mix(pole, T.norm(T.madd(T.madd(lat, UP, 0.5), fw, -0.5)), aw));
      curl = lerp(curl, 0.3, aw);
    }
    at = T.add(so, T.clampLen(T.sub(at, so), reach));
    if (off > 0.005) {
      at = T.madd(T.mix(at, rest.at, off), lat, 0.05 * Math.sin(Math.PI * off));
      n = T.norm(T.mix(n, rest.n, off), rest.n); f = T.norm(T.mix(f, rest.f, off), rest.f); pole = T.norm(T.mix(pole, rest.p, off), rest.p);
      curl = lerp(curl, 0.45, off);
    }
  } else { h.arcW.x = h.arcW.v = 0; to(h.mate, 0, 12); at = rest.at; n = rest.n; f = rest.f; pole = rest.p; curl = 0.45; }

  const least = 0.28 * k;
  at = clear(at, so, fw, lat, least, k);
  const q = handFrame(S, T.norm(T.reject(f, n), UP), n);
  h.q = h.q ? slerp(h.q, q, 0.35) : q;
  // Only the sharpest corners are taken off, so the palm keeps to the body.
  const inv = T.qi(P.q[4]), rel = T.qrot(inv, T.sub(at, P.p[4]));
  // A held hand rides with the chest it holds, so that only its own moves
  // are smoothed.
  const oi = T.qi(O.q[4]);
  if (!h.sp) h.sp = [fol(rel[0]), fol(rel[1]), fol(rel[2])];
  else {
    const on = (1 - off) * (1 - sat(h.mate.x)) * (1 - sat(h.arcW.x));
    const ride = T.qrot(inv, T.sub(T.add(O.p[4], T.qrot(O.q[4], h.ride)), P.p[4]));
    const cx = (ride[0] - h.sp[0].x) * on, cy = (ride[1] - h.sp[1].x) * on, cz = (ride[2] - h.sp[2].x) * on, cl = hypot3(cx, cy, cz), cf = cl > 0.06 * k ? (0.06 * k) / cl : 1;
    h.sp[0].x += cx * cf; h.sp[1].x += cy * cf; h.sp[2].x += cz * cf;
  }
  const w = off > 0.01 && off < 0.99 ? 40 : 55;
  const goal = [0, 0, 0];
  const sx = h.sp[0].x, sy = h.sp[1].x, sz = h.sp[2].x;
  to(h.sp[0], rel[0], w); to(h.sp[1], rel[1], w); to(h.sp[2], rel[2], w);
  // Never whipped across.
  const sv = hypot3(h.sp[0].x - sx, h.sp[1].x - sy, h.sp[2].x - sz), top = 4.0 * k * DT;
  if (sv > top) { const f2 = top / sv; set3(WAS, sx, sy, sz); for (let i = 0; i < 3; i++) { h.sp[i].x = WAS[i] + (h.sp[i].x - WAS[i]) * f2; h.sp[i].v *= f2; } }
  T.addTo(goal, P.p[4], T.qrot(P.q[4], T.vec(h.sp[0].x, h.sp[1].x, h.sp[2].x)));
  T.qrotTo(h.ride, oi, T.sub(goal, O.p[4]));
  const held = clear(goal, so, fw, lat, least * 0.95, k);
  set3(goal, held[0], held[1], held[2]);
  // The elbow swings round the line the arm is solved along, no faster
  // than a shoulder turns.
  const ax = T.norm(T.sub(T.madd(goal, T.qrot(h.q, S.palmAt), -k), so), fw);
  let pl = T.reject(pole, ax);
  if (h.pole) {
    const was = T.norm(T.reject(h.pole, ax), T.norm(pl, pole)), aim = T.norm(T.madd(pl, was, 0.3), was);
    pl = norm(T.reject(T.add(was, T.clampLen(T.sub(aim, was), 0.1)), ax), was);
  } else pl = norm(pl, pole);
  h.pole = pl;
  ARM.at = goal; ARM.q = h.q; ARM.pole = h.pole;
  setArm(P, S, ARM);
  const ax2 = T.norm(T.sub(P.p[S.hand], P.p[S.arm.b])), r0 = T.reject(T.qrot(P.q[S.arm.b], S.arm.H), ax2), r1 = T.reject(T.qrot(P.q[S.arm.a], S.arm.H), ax2);
  const raw = Math.atan2(dot(T.cross(r1, r0), ax2), dot(r1, r0));
  if (!h.tw) h.tw = fol(raw);
  const aim = Math.abs(wrap(raw - h.tw.x)) > 1.6 ? h.tw.x : raw;
  P.q[S.arm.b] = qm(T.qa(ax2, to(h.tw, clamp(aim, -1.1, 1.1), 18) - raw), P.q[S.arm.b]);
  P.curl[S.i] = curl; P.grip[S.i] = goal;
  T.subTo(h.rel || (h.rel = [0, 0, 0]), goal, P.p[4]);
  const e = m.elbow[S.i] || (m.elbow[S.i] = [0, 0, 0]);
  T.subTo(e, P.p[S.arm.b], so);
}
