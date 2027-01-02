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
  high: [0.75, 1.66],
  shoulder: [1.1, 1.72],
  edge: [1.6, 1.66],
  top: [1.7, 1.76],
  arm: [1.35, 1.6],
};
const LIFT = 0.035;

export const createHand = (S) => ({
  S, fit: { kind: "chest", a: 0.42, y: 1.5 }, was: null, u: 1, dur: 0.2, lift: 0, wait: 0,
  off: fol(), gOff: 0, arcW: fol(), gArc: 0, arcA: 0,
  sa: fol(), sy: fol(), tw: fol(), fl: fol(), gA: 0, gY: 0, gTw: 0, gFl: 0,
  ca: 0, cy: 0, clear: fol(), mate: fol(), gMate: 0, mateP: null, mateAt: [0, 0, 0], mateN: [0, 0, 1],
  sp: null, pole: null, q: null, roll: null, rel: null,
});

export function holdOf(kind, r1 = 0.5, r2 = 0.5) {
  const H = HOLDS[kind] || HOLDS.chest;
  return { kind, a: H[0] + (r1 - 0.5) * 0.24, y: H[1] + (r2 - 0.5) * 0.07 };
}

export function refit(h, fit, path = "slide", dur = 0.2, wait = 0) {
  if (h.u < 1 && h.was) { const e = smooth(h.u); h.was = { kind: fit.kind, a: lerp(h.was.a, h.fit.a, e), y: lerp(h.was.y, h.fit.y, e) }; }
  else h.was = h.fit;
  h.fit = fit; h.u = 0; h.dur = dur; h.lift = PATHS[path] || 0; h.wait = wait;
}

const P0 = [0, 0, 0], N0 = [0, 0, 0], AB = [0, 0, 0], G0 = [0, 0, 0], GN = [0, 0, 0];
const far = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

// The spot (a, y) on O for the hand at shoulder `so`, slid round and up or
// down the body until the arm reaches it without folding shut.
function reachTo(O, so, side, a, y, lift, most, least, h) {
  aboutBody(O, so, AB);
  // Never round the back of him from where this shoulder is.
  const from = AB[0] * side;
  let ga = clamp(a, from - 0.9, from + 1.5), gy = y;
  ga = clamp(ga, -0.3, 2.2); gy = clamp(gy, 1.34, 1.82);
  const near = clamp(from + 0.25, -0.2, 2.1), ny = clamp(AB[1] + 0.08, 1.52, 1.76);
  onBody(O, gy, ga * side, lift, P0, N0);
  const d = far(P0, so);
  let ta = 0, ty = 0;
  if (d > most) {
    let lo = 0, hi = 1;
    for (let i = 0; i < 6; i++) {
      const m = (lo + hi) / 2;
      onBody(O, lerp(gy, ny, m), lerp(ga, near, m) * side, lift, P0, N0);
      if (far(P0, so) > most) lo = m; else hi = m;
    }
    ta = (near - ga) * hi; ty = (ny - gy) * hi;
  } else if (d < least) {
    // Too close: work out round him.
    const k = sat((least - d) / 0.15);
    ta = 0.6 * k; ty = 0.08 * k;
  }
  if (!h.sp) { h.ca = ta; h.cy = ty; }
  else { h.ca += clamp((ta - h.ca) * 0.25, -0.06, 0.06); h.cy += clamp((ty - h.cy) * 0.25, -0.015, 0.015); }
  onBody(O, clamp(gy + h.cy, 1.32, 1.82), clamp(ga + h.ca, -0.6, 2.4) * side, lift, G0, GN);
}

const ARM = { at: null, q: null, pole: null, soft: 0.02, limit: 1.35 };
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

// The nearest hold on a second blocker for the hand at `so`.
function onMate(O, so, h) {
  aboutBody(O, so, AB);
  onBody(O, clamp(AB[1] - 0.02, 1.48, 1.7), clamp(AB[0], -2.2, 2.2), LIFT, h.mateAt, h.mateN);
}

// Places hand `h`. `rest` is where the hand goes when let go of: { at, n, f, p }.
// `yields`: this arm goes round the one opposite, already placed.
export function placeHand(m, o, h, fw, lat, rest, yields) {
  T.rewind();
  const P = m.P, S = h.S, so = P.p[S.arm.a], k = P.k;
  const reach = (S.arm.lu + S.arm.ll) * k;
  if (h.u < 1) { if (h.wait > 0) h.wait -= DT; else h.u = Math.min(1, h.u + DT / h.dur); }
  if (!h.sp) { h.sa.x = h.gA; h.sy.x = h.gY; h.fl.x = h.gFl; }
  const off = sat(to(h.off, h.gOff, 16)), sa = to(h.sa, h.gA, 18), sy = to(h.sy, h.gY, 18), tw = to(h.tw, h.gTw, 20), fl = to(h.fl, h.gFl, 14);
  let at, n, f, pole, curl = 0.6;
  if (off < 0.995) {
    let a = h.fit.a, y = h.fit.y, up = 0;
    if (h.u < 1 && h.was) {
      const e = smooth(h.u);
      a = lerp(h.was.a, a, e); y = lerp(h.was.y, y, e);
      if (h.lift) { const s = Math.sin(Math.PI * h.u); up = h.lift * s; curl -= 0.4 * s; }
    }
    reachTo(o.P, so, -S.sg, a + sa, y + sy, LIFT + up, reach * 0.93 + 0.04, 0.27 * k, h);
    at = T.own3(G0); n = T.mul(GN, -1);
    // A second blocker takes this hand.
    if (h.mateP && h.gMate > 0) onMate(h.mateP, so, h);
    const mw = sat(to(h.mate, h.mateP ? h.gMate : 0, 12));
    if (mw > 0.005) { at = T.mix(at, h.mateAt, smooth(mw)); n = T.norm(T.mix(n, T.mul(h.mateN, -1), smooth(mw)), n); }
    // Fingers run on along the forearm, laid flat on him and twisted in the grip.
    const along = T.norm(T.sub(at, so));
    const round = sat((a + sa - 0.6) / 0.8);
    f = T.norm(T.reject(T.madd(T.madd(along, UP, lerp(0.9, 0.25, round)), lat, -0.25), n), UP);
    if (Math.abs(tw) > 1e-3) f = T.qrot(T.qa(n, tw * S.sg), f);
    pole = T.norm(T.madd(T.madd(T.mul(UP, -1 + 0.55 * fl + 0.3 * round), lat, m.flare + 0.5 * round + 0.9 * fl), fw, -0.35));
    // The swim: up and over the top of the other man's arm.
    const aw = sat(to(h.arcW, h.gArc, 22));
    if (aw > 0.01) {
      const d = T.norm(T.madd(T.madd(T.mul(fw, Math.cos(h.arcA)), UP, Math.sin(h.arcA)), lat, 0.4));
      at = T.mix(at, T.madd(so, d, reach * 0.85), aw);
      f = T.norm(T.mix(f, d, aw)); n = T.norm(T.madd(T.mix(n, T.mul(lat, -1), aw), UP, -0.8 * aw));
      pole = T.norm(T.mix(pole, T.norm(T.madd(T.madd(lat, UP, 0.5), fw, -0.5)), aw));
      curl = lerp(curl, 0.3, aw);
    }
    const nr = T.sub(at, so), nl = len(nr), least = 0.24 * k;
    if (nl < least) at = T.madd(so, T.norm(T.madd(nr, UP, -0.5 * (least - nl))), least);
    at = T.add(so, T.clampLen(T.sub(at, so), reach + 0.06));
    if (off > 0.005) {
      at = T.madd(T.mix(at, rest.at, off), lat, 0.05 * Math.sin(Math.PI * off));
      n = T.norm(T.mix(n, rest.n, off), rest.n); f = T.norm(T.mix(f, rest.f, off), rest.f); pole = T.norm(T.mix(pole, rest.p, off), rest.p);
      curl = lerp(curl, 0.45, off);
    }
  } else { h.arcW.x = h.arcW.v = 0; h.mate.x = h.mate.v = 0; at = rest.at; n = rest.n; f = rest.f; pole = rest.p; curl = 0.45; }

  const q = handFrame(S, T.norm(T.reject(f, n), UP), n);
  const ax = T.norm(T.sub(at, so));
  let pl = T.reject(T.madd(T.madd(pole, lat, h.clear.x * 7), UP, yields ? 0.3 * sat(h.clear.x * 10) : 0), ax);
  if (h.pole) { const was = T.reject(h.pole, ax); pl = norm(T.add(was, T.clampLen(T.sub(T.norm(T.madd(pl, was, 0.3)), was), 0.08)), pole); }
  else pl = norm(pl, pole);
  h.pole = pl;
  h.q = h.q ? slerp(h.q, q, 0.3) : q;
  // Steadied against the other man's trunk, so a held grip does not trail him.
  const O = o.P, rel = T.qrot(T.qi(O.q[4]), T.sub(at, O.p[4]));
  if (!h.sp) h.sp = [fol(rel[0]), fol(rel[1]), fol(rel[2])];
  const w = off > 0.02 || h.arcW.x > 0.02 ? 40 : 55;
  at = [0, 0, 0];
  T.addTo(at, O.p[4], T.qrot(O.q[4], T.vec(to(h.sp[0], rel[0], w), to(h.sp[1], rel[1], w), to(h.sp[2], rel[2], w))));
  ARM.at = at; ARM.q = h.q; ARM.pole = h.pole;
  setArm(P, S, ARM);
  // The elbow gives way round the other arm; the palm stays put.
  const deep = yields && off < 0.9 && h.arcW.x < 0.3 ? clamp(tangled(m, o, h), 0, 0.14) : 0;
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
