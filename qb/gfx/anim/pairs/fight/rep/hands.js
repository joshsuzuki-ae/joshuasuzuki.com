// Where hands take hold in a rep, and how they work from one hold to the
// next. A hold is a spot on the other man's trunk and pads. Hands fight by
// sliding, pressing and twisting along it; only a short strike lifts off.
import { SIDES, handFrame } from "../../rig.js";
import { setArm } from "../../poser.js";
import { overlapNow } from "../../body.js";
import * as T from "../../scratch.js";
import { dot, len, norm, clamp, lerp, sat, smooth, wrap, qm, slerp } from "../../math.js";
import { onBody, aboutBody } from "./pass-surface.js";

const DT = 1 / 60, UP = [0, 0, 1];
const fol = (x = 0) => ({ x, v: 0 });
const to = (o, g, w) => { for (let i = 0; i < 2; i++) { o.v += ((g - o.x) * w * w - 2 * w * o.v) * (DT / 2); o.x += o.v * (DT / 2); } return o.x; };

// How far a hand lifts off the body on its way between holds.
export const PATHS = { slide: 0, press: 0, refit: 0.1, chop: 0.13, swipe: 0.1, lift: 0.11 };

// Holds: [radians round from his front toward this hand's side, rest height].
// Above 1.74 a hold rolls over the top of the pad.
export const HOLDS = {
  chest: [0.45, 1.56],
  high: [0.65, 1.64],
  shoulder: [0.95, 1.7],
  edge: [1.25, 1.68],
  top: [1.05, 1.77],
  arm: [1.15, 1.62],
  // Holds in the quarterback's sight, placed by `seenAt`.
  cap: [1.6, 1.8],
  crown: [1.6, 1.8],
  rim: [1.6, 1.7],
};
// [radians past the outline toward the eye, rest height] for those holds.
const SEEN = { cap: [0.4, 1.77], crown: [0.3, 1.72], rim: [0.2, 1.67] };
const LIFT = 0.035;
const SEEN_F = [1.0, 0.6, 0.7], SEEN_P = 0.5;

export const createHand = (S) => ({
  S, fit: { kind: "chest", a: 0.42, y: 1.5 }, was: null, u: 1, dur: 0.2, lift: 0, wait: 0,
  off: fol(), gOff: 0, arcW: fol(), gArc: 0, arcA: 0,
  sa: fol(), sy: fol(), tw: fol(), fl: fol(), gA: 0, gY: 0, gTw: 0, gFl: 0,
  ca: 0, cy: 0, clear: fol(), mate: fol(), gMate: 0, mateP: null, mateAt: [0, 0, 0], mateN: [0, 0, 1], mateA: 0, mateY: 1.6, mateSet: false,
  // How far this hand holds in sight, and the way to the eye.
  seen: fol(), gSeen: 0, eye: null, so2: fol(0.8), sf2: fol(0.2), seenSet: false, pull: 0,
  sp: null, pole: null, q: null, roll: null, rel: null,
});

export function holdOf(kind, r1 = 0.5, r2 = 0.5) {
  const H = HOLDS[kind] || HOLDS.chest;
  return { kind, a: H[0] + (r1 - 0.5) * 0.2, y: H[1] + (r2 - 0.5) * 0.06 };
}

export function refit(h, fit, path = "slide", dur = 0.2, wait = 0) {
  if (h.u < 1 && h.was) { const e = smooth(h.u); h.was = { kind: fit.kind, a: lerp(h.was.a, h.fit.a, e), y: lerp(h.was.y, h.fit.y, e) }; }
  else h.was = h.fit;
  h.fit = fit; h.u = 0; h.dur = dur; h.lift = PATHS[path] || 0; h.wait = wait;
}

const P0 = [0, 0, 0], N0 = [0, 0, 0], AB = [0, 0, 0], G0 = [0, 0, 0], GN = [0, 0, 0], V0 = [0, 0, 0], VN = [0, 0, 0];
const far = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

// The spot (a, y) on O for the hand at shoulder `so`, slid round and up or
// down the body until the arm reaches it without folding shut.
function reachTo(O, so, side, a, y, lift, most, least, h) {
  aboutBody(O, so, AB);
  // Never round the back of him from where this shoulder is.
  const from = AB[0] * side;
  let ga = clamp(a, from - 0.9, from + 1.1), gy = y;
  ga = clamp(ga, -0.3, 1.4); gy = clamp(gy, 1.46, 1.82);
  const near = clamp(from + 0.2, -0.2, 1.4), ny = clamp(AB[1] + 0.05, 1.54, 1.74);
  onBody(O, gy, ga * side, lift, P0, N0);
  const d = far(P0, so);
  let ta = 0, ty = 0;
  if (d > most) {
    let lo = 0, hi = 1;
    for (let i = 0; i < 5; i++) {
      const m = (lo + hi) / 2;
      onBody(O, lerp(gy, ny, m), lerp(ga, near, m) * side, lift, P0, N0);
      if (far(P0, so) > most) lo = m; else hi = m;
    }
    ta = (near - ga) * hi; ty = (ny - gy) * hi;
  } else if (d < least) {
    // Too close: work out round him.
    const k = sat((least - d) / 0.15);
    ta = 0.3 * k; ty = 0.05 * k;
  }
  if (!h.sp) { h.ca = ta; h.cy = ty; }
  else { h.ca += clamp((ta - h.ca) * 0.15, -0.035, 0.035); h.cy += clamp((ty - h.cy) * 0.15, -0.008, 0.008); }
  onBody(O, clamp(gy + h.cy, 1.44, 1.82), clamp(ga + h.ca, -0.6, 1.55) * side, lift, G0, GN);
}

// A hold on O's pad that the eye at h.eye sees: on the outline of his
// shoulder as that eye has it, or just over onto the side facing the eye.
// Out of reach it slides back toward the outline and down the pad.
function seenAt(O, so, side, sa, sy, lift, most, h) {
  const V = SEEN[h.fit.kind] || SEEN.cap;
  aboutBody(O, h.eye, AB);
  let e = AB[0] * side;
  if (e < 0) e += 2 * Math.PI;
  const rim = clamp(e - Math.PI / 2, 0.7, 1.9);
  let a = Math.min(rim + V[0] + sa * 0.4, 1.9), y = clamp(V[1] + sy * 0.7, 1.6, 1.82);
  onBody(O, y, a * side, lift, P0, N0);
  let pull = 0;
  if (far(P0, so) > most) {
    aboutBody(O, so, AB);
    const na = Math.min(a, Math.max(rim, AB[0] * side + 0.3)), ny = clamp(AB[1], 1.6, y);
    let lo = 0, hi = 1;
    for (let i = 0; i < 5; i++) {
      const m = (lo + hi) / 2;
      onBody(O, lerp(y, ny, m), lerp(a, na, m) * side, lift, P0, N0);
      if (far(P0, so) > most) lo = m; else hi = m;
    }
    pull = hi; a = lerp(a, na, hi); y = lerp(y, ny, hi);
  }
  h.pull += (pull - h.pull) * 0.1;
  if (!h.seenSet) { h.so2.x = a; h.sf2.x = y; h.seenSet = true; }
  onBody(O, to(h.sf2, y, 14), to(h.so2, a, 14) * side, lift, V0, VN);
}

const ARM = { at: null, q: null, pole: null, soft: 0.05, limit: 1.35 };
const C1 = { a: [0, 0, 0], b: null, r: 0 }, C2 = { a: null, b: null, r: 0 }, C3 = { a: [0, 0, 0], b: null, r: 0 }, C4 = { a: null, b: null, r: 0 };
// How deep this arm lies in the arm opposite it.
function tangled(m, o, h) {
  const S = h.S, os = SIDES[S.i ^ 1], P = m.P, O = o.P;
  T.mixTo(C1.a, P.p[S.arm.a], P.p[S.arm.b], 0.35); C1.b = P.p[S.arm.b]; C1.r = m.ru * 0.85;
  C2.a = P.p[S.arm.b]; C2.b = P.p[S.hand]; C2.r = m.rf * 0.9;
  T.mixTo(C3.a, O.p[os.arm.a], O.p[os.arm.b], 0.3); C3.b = O.p[os.arm.b]; C3.r = o.ru * 0.9;
  C4.a = O.p[os.arm.b]; C4.b = O.p[os.hand]; C4.r = o.rf * 0.9;
  return Math.max(overlapNow(C2, C3).depth, overlapNow(C2, C4).depth, overlapNow(C1, C4).depth, overlapNow(C1, C3).depth);
}

// A hold on a second blocker for the hand at `so`: high on the side of
// him that faces this shoulder, a little toward the eye.
function onMate(O, so, h, most, sa, sy) {
  aboutBody(O, so, AB);
  let a = AB[0];
  const y = clamp(AB[1] - 0.04, 1.56, 1.72) + sy * 0.5;
  if (h.eye) { aboutBody(O, h.eye, AB); a += clamp(wrap(AB[0] - a), -1.6, 1.6) * 0.3; }
  a = clamp(wrap(a + sa * 0.6), -2.4, 2.4);
  if (!h.mateSet) { h.mateA = a; h.mateY = y; h.mateSet = true; }
  else { h.mateA += clamp(wrap(a - h.mateA) * 0.2, -0.06, 0.06); h.mateY += clamp((y - h.mateY) * 0.2, -0.01, 0.01); }
  onBody(O, h.mateY, h.mateA, LIFT, h.mateAt, h.mateN);
  if (far(h.mateAt, so) > most) {
    aboutBody(O, so, AB);
    const na = clamp(AB[0], -2.5, 2.5), ny = clamp(AB[1], 1.5, 1.78);
    let lo = 0, hi = 1;
    for (let i = 0; i < 4; i++) {
      const m = (lo + hi) / 2;
      onBody(O, lerp(h.mateY, ny, m), h.mateA + wrap(na - h.mateA) * m, LIFT, h.mateAt, h.mateN);
      if (far(h.mateAt, so) > most) lo = m; else hi = m;
    }
    onBody(O, lerp(h.mateY, ny, hi), h.mateA + wrap(na - h.mateA) * hi, LIFT, h.mateAt, h.mateN);
  }
}

// Places hand `h`. `rest` is where the hand goes when let go of: { at, n, f, p }.
// `yields`: this arm goes round the one opposite, already placed.
export function placeHand(m, o, h, fw, lat, rest, yields) {
  T.rewind();
  const P = m.P, S = h.S, so = P.p[S.arm.a], k = P.k;
  const reach = (S.arm.lu + S.arm.ll) * k;
  if (h.u < 1) { if (h.wait > 0) h.wait -= DT; else h.u = Math.min(1, h.u + DT / h.dur); }
  if (!h.sp) { h.sa.x = h.gA; h.sy.x = h.gY; h.fl.x = h.gFl; }
  const off = sat(to(h.off, h.gOff, 16)), sa = to(h.sa, h.gA * 1.6, 17), sy = to(h.sy, h.gY * 1.4, 17), tw = to(h.tw, h.gTw, 16), fl = to(h.fl, h.gFl, 13);
  let at, n, f, pole, curl = 0.6;
  if (off < 0.995) {
    let a = h.fit.a, y = h.fit.y, up = 0;
    if (h.u < 1 && h.was) {
      const e = smooth(h.u);
      a = lerp(h.was.a, a, e); y = lerp(h.was.y, y, e);
      if (h.lift) { const s = Math.sin(Math.PI * h.u); up = h.lift * s; curl -= 0.4 * s; }
    }
    const most = reach * 0.93 + 0.05;
    const want = h.eye ? h.gSeen : 0;
    if (!h.sp) h.seen.x = want;
    const vw = smooth(sat(to(h.seen, want, 14)));
    if (vw < 0.995) reachTo(o.P, so, -S.sg, a + sa, y + sy, LIFT + up, most, 0.36 * k, h);
    if (vw > 0.005) {
      seenAt(o.P, so, -S.sg, sa, sy, LIFT + up, most + 0.04, h);
      at = vw > 0.995 ? T.own3(V0) : T.mix(G0, V0, vw); n = T.mul(vw > 0.995 ? VN : T.norm(T.mix(GN, VN, vw), VN), -1);
    } else { h.seenSet = false; h.pull = 0; at = T.own3(G0); n = T.mul(GN, -1); }
    // A second blocker takes this hand.
    if (h.mateP && h.gMate > 0) onMate(h.mateP, so, h, most, sa, sy);
    const mw = sat(to(h.mate, h.mateP ? h.gMate : 0, 14));
    if (mw > 0.005) { at = T.mix(at, h.mateAt, smooth(mw)); n = T.norm(T.mix(n, T.mul(h.mateN, -1), smooth(mw)), n); }
    else if (!h.gMate) h.mateSet = false;
    // Fingers run on along the forearm, laid flat on him and twisted in the grip.
    const along = T.norm(T.sub(at, so));
    const round = sat((a + sa - 0.6) / 0.8) * (1 - vw);
    f = T.norm(T.reject(T.madd(T.madd(along, UP, lerp(0.9, 0.4, round)), lat, -0.25), n), along);
    if (vw > 0.005) {
      // Fingers up over the shoulder and in toward his neck, so the back
      // of the hand faces the eye.
      const fv = T.norm(T.reject(T.madd(T.madd(T.mul(UP, SEEN_F[0]), lat, -SEEN_F[1]), along, SEEN_F[2]), n), f);
      f = T.norm(T.mix(f, fv, vw), f);
    }
    if (Math.abs(tw) > 1e-3) f = T.qrot(T.qa(n, tw * S.sg * (1 - 0.4 * vw)), f);
    // Elbows work out and down. Under a hold on top of the pad the elbow
    // stays below the hand, so the forearm rises to it.
    const flare = m.flare * 0.8 + 0.1 * round + 0.45 * fl;
    pole = T.norm(T.madd(T.madd(T.mul(UP, -1 + 0.25 * fl), lat, lerp(flare, SEEN_P + 0.25 * fl, vw)), fw, -0.3));
    // The swim: up and over the top of the other man's arm.
    const aw = sat(to(h.arcW, h.gArc, 22));
    if (aw > 0.01) {
      const d = T.norm(T.madd(T.madd(T.mul(fw, Math.cos(h.arcA)), UP, Math.sin(h.arcA)), lat, 0.4));
      at = T.mix(at, T.madd(so, d, reach * 0.85), aw);
      f = T.norm(T.mix(f, d, aw)); n = T.norm(T.madd(T.mix(n, T.mul(lat, -1), aw), UP, -0.8 * aw));
      pole = T.norm(T.mix(pole, T.norm(T.madd(T.madd(lat, UP, 0.5), fw, -0.5)), aw));
      curl = lerp(curl, 0.3, aw);
    }
    const nr = T.sub(at, so), nl = len(nr), least = 0.3 * k;
    if (nl < least) at = T.madd(so, T.norm(T.madd(T.madd(nr, UP, -1.2 * (least - nl)), fw, 0.8 * (least - nl))), least);
    at = T.add(so, T.clampLen(T.sub(at, so), reach + 0.06));
    if (off > 0.005) {
      at = T.madd(T.mix(at, rest.at, off), lat, 0.05 * Math.sin(Math.PI * off));
      n = T.norm(T.mix(n, rest.n, off), rest.n); f = T.norm(T.mix(f, rest.f, off), rest.f); pole = T.norm(T.mix(pole, rest.p, off), rest.p);
      curl = lerp(curl, 0.45, off);
    }
  } else { h.arcW.x = h.arcW.v = 0; h.mate.x = h.mate.v = 0; at = rest.at; n = rest.n; f = rest.f; pole = rest.p; curl = 0.45; }

  const q = handFrame(S, T.norm(T.reject(f, n), UP), n);
  const ax = T.norm(T.sub(at, so));
  let pl = T.reject(T.madd(T.madd(pole, lat, h.clear.x * 5), UP, -0.3 * sat(h.clear.x * 10)), ax);
  if (h.pole) { const was = T.reject(h.pole, ax); pl = norm(T.add(was, T.clampLen(T.sub(T.norm(T.madd(pl, was, 0.3)), was), 0.08)), pole); }
  else pl = norm(pl, pole);
  h.pole = pl;
  h.q = h.q ? slerp(h.q, q, 0.3) : q;
  // Steadied against the other man's trunk, so a held grip does not trail him.
  const O = o.P, rel = T.qrot(T.qi(O.q[4]), T.sub(at, O.p[4]));
  if (!h.sp) h.sp = [fol(rel[0]), fol(rel[1]), fol(rel[2])];
  const w = off > 0.02 || h.arcW.x > 0.02 ? 40 : 40;
  const aim0 = at;
  at = [0, 0, 0];
  const sp = h.sp, x0 = sp[0].x, y0 = sp[1].x, z0 = sp[2].x;
  to(sp[0], rel[0], w); to(sp[1], rel[1], w); to(sp[2], rel[2], w);
  // No faster along him than a hand travels.
  const mx = sp[0].x - x0, my = sp[1].x - y0, mz = sp[2].x - z0, ml = Math.hypot(mx, my, mz), top = (off > 0.02 || h.arcW.x > 0.02 ? 6 : 4) * DT;
  if (ml > top) { const c = top / ml; sp[0].x = x0 + mx * c; sp[1].x = y0 + my * c; sp[2].x = z0 + mz * c; sp[0].v *= c; sp[1].v *= c; sp[2].v *= c; }
  T.addTo(at, O.p[4], T.qrot(O.q[4], T.vec(sp[0].x, sp[1].x, sp[2].x)));
  // Let go, the hand goes with its own man.
  if (off > 0.5) T.mixTo(at, at, aim0, smooth((off - 0.5) / 0.45));
  ARM.at = at; ARM.q = h.q; ARM.pole = h.pole;
  setArm(P, S, ARM);
  // The elbow gives way round the other arm; the palm stays put.
  const deep = yields && off < 0.9 && h.arcW.x < 0.3 && h.mate.x < 0.5 ? clamp(tangled(m, o, h), 0, 0.14) : 0;
  to(h.clear, deep, deep > h.clear.x ? 14 : 8);
  const ax2 = T.norm(T.sub(P.p[S.hand], P.p[S.arm.b])), r0 = T.reject(T.qrot(P.q[S.arm.b], S.arm.H), ax2), r1 = T.reject(T.qrot(P.q[S.arm.a], S.arm.H), ax2);
  const raw = Math.atan2(dot(T.cross(r1, r0), ax2), dot(r1, r0));
  if (!h.roll) h.roll = fol(raw);
  const aim = Math.abs(wrap(raw - h.roll.x)) > 1.6 ? h.roll.x : raw;
  P.q[S.arm.b] = qm(T.qa(ax2, to(h.roll, clamp(aim, -1.1, 1.1), 18) - raw), P.q[S.arm.b]);
  P.curl[S.i] = curl; P.grip[S.i] = at;
  T.subTo(h.rel || (h.rel = [0, 0, 0]), at, P.p[4]);
  const el = m.elbow[S.i] || (m.elbow[S.i] = [0, 0, 0]);
  T.subTo(el, P.p[S.arm.b], so);
}

// Brings the shoulder of hand `h` forward toward its hold when the arm
// alone falls short. Call once the trunk is placed.
const CL = [0, 0, 0], CQ = [0, 0, 0, 1];
export function leanIn(m, h, want) {
  const P = m.P, S = h.S;
  const g = to(h.lean || (h.lean = fol()), want, 10);
  if (g < 0.01 || !h.sp) return;
  const c = P.p[S.clav], so = P.p[S.arm.a], at = P.grip[S.i];
  if (!at) return;
  const u = T.norm(T.sub(so, c)), v = T.norm(T.sub(at, so));
  const ax = T.cross(u, v), l = len(ax);
  if (l < 0.05) return;
  T.mulTo(CL, ax, 1 / l);
  P.q[S.clav] = qm(T.qaTo(CQ, CL, 0.3 * g), P.q[S.clav]);
  P.place(S.arm.a);
}
