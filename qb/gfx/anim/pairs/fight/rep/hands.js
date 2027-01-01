// Where hands take hold in a rep, and how they move from one hold to the next.
import { SIDES, handFrame } from "../../rig.js";
import { setArm } from "../../poser.js";
import { GIRTH, overlapNow } from "../../body.js";
import * as T from "../../scratch.js";
import { dot, len, norm, clamp, lerp, sat, smooth, wrap, qm, slerp } from "../../math.js";
import { onTrunkNow } from "../../approaches/ik/common.js";

const DT = 1 / 60, UP = [0, 0, 1];
const fol = (x = 0) => ({ x, v: 0 });
const to = (o, g, w) => { for (let i = 0; i < 2; i++) { o.v += ((g - o.x) * w * w - 2 * w * o.v) * (DT / 2); o.x += o.v * (DT / 2); } return o.x; };

// Paths a hand takes between holds: [back, up, out] at the middle.
export const PATHS = {
  refit: [0.28, -0.16, 0.14],
  drop: [0.2, -0.3, 0.14],
  lift: [0.26, -0.14, 0.1],
  chop: [0.2, 0.18, 0.2],
  swipe: [0.18, 0.08, 0.3],
  rip: [0.26, -0.32, 0.1],
  press: [0.1, 0.06, 0.06],
};

export const createHand = (S) => ({
  S, fit: { kind: "chest", h: 1.55, a: 0.45 }, was: null, u: 1, dur: 0.25, path: PATHS.refit, wait: 0, amp: 1,
  off: fol(), away: fol(), up: fol(), wide: fol(), gOff: 0, gAway: 0, gUp: 0, gWide: 0,
  arcW: fol(), gArc: 0, arcA: 0, outer: fol(), gOuter: 0, clear: [fol(), fol(), fol()],
  sp: null, pole: null, q: null, tw: null, rel: null,
});

export function refit(h, fit, path = "refit", dur = 0.25, wait = 0, amp = 1) {
  h.amp = amp;
  h.was = h.fit; h.fit = fit; h.u = 0; h.dur = dur; h.path = PATHS[path] || PATHS.refit; h.wait = wait;
}

const A1 = { at: [0, 0, 0], n: [0, 0, 0], f: [0, 0, 0], p: [0, 0, 0] }, A2 = { at: [0, 0, 0], n: [0, 0, 0], f: [0, 0, 0], p: [0, 0, 0] };
const put = (o, at, n, f, p) => { T.set3(o.at, at[0], at[1], at[2]); T.normTo(o.n, n); T.normTo(o.f, T.rejectTo(o.f, f, o.n), UP); T.normTo(o.p, p); return o; };

// One hold of hand `h` of man `m` on man `o`. `fw`, `lat`: toward him and
// outward on this hand's side.
function hold(out, fit, m, o, h, fw, lat, reach) {
  const S = h.S, os = SIDES[S.i ^ 1], so = m.P.p[S.arm.a], O = o.P, k = O.k;
  const sh = O.p[os.arm.a];
  // How far round him this shoulder sits.
  const cq = T.qi(O.q[4]), rel = T.qrot(cq, T.sub(so, O.p[4]));
  const face = clamp(Math.atan2(rel[0], Math.max(0.05, rel[2])) * -S.sg, -0.6, 1.6);
  const outer = sat(h.outer.x);
  if (fit.kind === "chest") {
    // The inside hand works low and narrow, the outside one high and wide.
    const ang = clamp(lerp(0.25, 1.0, outer) + fit.a * 0.25 + (face - 0.4) * 0.7, 0.05, 1.6);
    const e = onTrunkNow(O, clamp(lerp(1.52, 1.66, outer) + (fit.h - 1.56) * 0.8, 1.42, 1.72), -S.sg * ang, m.rf * 0.5);
    const p = T.own3(e.p), n = T.mul(e.n, -1);
    // Too far off, the hand takes what it can reach nearer the shoulder.
    const over = len(T.sub(p, so)) - reach * (0.9 - 0.06 * outer);
    const at = over > 0 ? T.add(p, T.clampLen(T.sub(T.madd(T.madd(sh, fw, -o.ru * 1.3), lat, o.ru * 0.6 * outer), p), over * 1.5)) : p;
    return put(out, at, T.madd(T.madd(T.madd(n, fw, 0.3), lat, -0.3 * outer), UP, -0.3 * outer), T.madd(T.madd(UP, fw, 0.45 + 0.5 * outer), lat, -0.15 - 0.3 * outer), T.madd(T.madd(T.mul(UP, lerp(-1, -0.5, outer)), lat, lerp(m.flare * 0.6, 1.3, outer)), fw, -0.35));
  }
  if (fit.kind === "shoulder") {
    // On the front of the pad, over the point of the shoulder.
    const G = GIRTH[O.build];
    const c = T.vec(os.sg * (G.padHalf * 0.6 + fit.a * 0.1), 0.33 + (fit.h - 1.56) * 0.5, G.chestFront * 0.62);
    let at = T.at(O, 4, c);
    const back = T.norm(T.vec(so[0] - at[0], so[1] - at[1], 0));
    at = T.madd(T.madd(T.madd(at, back, m.rf * 0.9), lat, 0.04 * k), UP, 0.02);
    return put(out, at, T.madd(T.madd(T.mul(back, -1), lat, -0.4), UP, -0.5), T.madd(T.madd(UP, fw, 1.0), lat, -0.2), T.madd(T.madd(T.mul(UP, -0.55), lat, 1.1 + m.flare * 0.4), fw, -0.25));
  }
  // Clamped on his arm, nearer the elbow the further off he is.
  const el = o.elbow[os.i] ? T.add(sh, o.elbow[os.i]) : T.madd(T.madd(sh, UP, -0.25 * k), fw, -0.12 * k);
  const far = dot(T.sub(sh, so), fw);
  const u = clamp(0.3 + (fit.h - 1.5) * 2 + (far - 0.55) * 2, 0.15, 0.85);
  const at = T.madd(T.madd(T.madd(T.mix(sh, el, u), lat, o.ru * 1.05 + m.rf * 0.3), UP, o.ru * 0.3), fw, -0.04);
  return put(out, at, T.madd(T.madd(T.mul(lat, -1), fw, 0.4), UP, -0.5), T.madd(fw, UP, 0.4), T.madd(T.madd(T.mul(lat, 1.3), UP, -0.6), fw, -0.2));
}

const ARM = { at: null, q: null, pole: null, soft: 0.05 };
const C1 = { a: [0, 0, 0], b: null, r: 0 }, C2 = { a: null, b: null, r: 0 }, C3 = { a: [0, 0, 0], b: null, r: 0 }, C4 = { a: null, b: null, r: 0 };
// How deep this arm lies in the arm opposite it.
function tangled(m, o, h) {
  const S = h.S, os = SIDES[S.i ^ 1], P = m.P, O = o.P;
  T.mixTo(C1.a, P.p[S.arm.a], P.p[S.arm.b], 0.35); C1.b = P.p[S.arm.b]; C1.r = m.ru * 0.9;
  C2.a = P.p[S.arm.b]; C2.b = P.p[S.hand]; C2.r = m.rf;
  T.mixTo(C3.a, O.p[os.arm.a], O.p[os.arm.b], 0.3); C3.b = O.p[os.arm.b]; C3.r = o.ru;
  C4.a = O.p[os.arm.b]; C4.b = O.p[os.hand]; C4.r = o.rf;
  return Math.max(overlapNow(C2, C3).depth, overlapNow(C2, C4).depth, overlapNow(C1, C4).depth, overlapNow(C1, C3).depth);
}

// Places hand `h`. `rest` is where the hand goes when let go of: { at, n, f, p }.
// `yields`: this arm goes round the one opposite, already placed.
export function placeHand(m, o, h, fw, lat, rest, yields) {
  T.rewind();
  const P = m.P, S = h.S, so = P.p[S.arm.a], k = P.k;
  const reach = (S.arm.lu + S.arm.ll) * k * 0.97 + 0.06;
  if (h.u < 1) { if (h.wait > 0) h.wait -= DT; else h.u = Math.min(1, h.u + DT / h.dur); }
  if (!h.sp) h.outer.x = h.gOuter; else to(h.outer, h.gOuter, 14);
  const off = sat(to(h.off, h.gOff, 14)), away = to(h.away, h.gAway, 26), up = to(h.up, h.gUp, 26), wide = to(h.wide, h.gWide, 26);
  let at, n, f, pole, curl = 0.55;
  if (off < 0.995) {
    const B = hold(A2, h.fit, m, o, h, fw, lat, reach);
    at = B.at; n = B.n; f = B.f; pole = B.p;
    if (h.u < 1 && h.was) {
      const A = hold(A1, h.was, m, o, h, fw, lat, reach), e = smooth(h.u), s = Math.sin(Math.PI * h.u), b = s * (0.4 + 0.6 * s) * k * h.amp;
      // Off quickly and home hard; a chop or swipe comes down through the end.
      const fall = h.path[1] > 0 ? -0.1 * k * h.amp * Math.sin(Math.PI * sat((h.u - 0.5) * 2)) : 0;
      at = T.madd(T.madd(T.madd(T.mix(A.at, B.at, e), fw, -h.path[0] * b), UP, h.path[1] * b + fall), lat, h.path[2] * b);
      n = T.norm(T.mix(A.n, B.n, e), B.n); f = T.norm(T.mix(A.f, B.f, e), B.f); pole = T.norm(T.mix(A.p, B.p, e), B.p);
      curl -= 0.35 * s;
    }
    at = T.madd(T.madd(T.madd(at, fw, -away), UP, up), lat, wide);
    pole = T.norm(T.madd(pole, lat, Math.max(0, -up) * 2.5 + Math.max(0, away) * 2 + Math.max(0, wide) * 2 + (h.u < 1 ? 0.5 * h.amp * Math.sin(Math.PI * h.u) : 0)));
    // Only the swim goes over the helmet.
    const top = Math.max(so[2], o.P.p[SIDES[S.i ^ 1].arm.a][2]) + 0.16 * k;
    if (at[2] > top) { const z = at[2] - top; at = T.vec(at[0], at[1], top + 0.08 * (1 - Math.exp(-z / 0.08))); }
    // The swim: up and over the top of the other man's arm.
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
  } else { h.arcW.x = h.arcW.v = 0; at = rest.at; n = rest.n; f = rest.f; pole = rest.p; curl = 0.45; }

  const near = T.sub(at, so), nl = len(near), least = (0.34 - 0.06 * sat(away * 5 + (h.u < 1 ? 1 : 0))) * k;
  if (nl < least) at = T.madd(so, T.norm(T.madd(near, fw, 0.25 * (least - nl) / k)), least);
  const q = handFrame(S, T.norm(T.reject(f, n), UP), n);
  const ax = T.norm(T.sub(at, so));
  let pl = T.reject(T.madd(pole, lat, h.clear[0].x * 6), ax);
  if (h.pole) { const was = T.reject(h.pole, ax); pl = norm(T.add(was, T.clampLen(T.sub(T.norm(T.madd(pl, was, 0.3)), was), 0.12)), pole); }
  else pl = norm(pl, pole);
  h.pole = pl;
  h.q = h.q ? slerp(h.q, q, 0.35) : q;
  const rel = T.qrot(T.qi(P.q[4]), T.sub(at, P.p[4]));
  if (!h.sp) h.sp = [fol(rel[0]), fol(rel[1]), fol(rel[2])];
  const w = h.u < 1 || away > 0.03 ? 44 : 34;
  at = [0, 0, 0];
  T.addTo(at, P.p[4], T.qrot(P.q[4], T.vec(to(h.sp[0], rel[0], w), to(h.sp[1], rel[1], w), to(h.sp[2], rel[2], w))));
  ARM.at = at; ARM.q = h.q; ARM.pole = h.pole;
  let deep = 0;
  if (yields && off < 0.9 && h.arcW.x < 0.3) { setArm(P, S, ARM); deep = clamp(tangled(m, o, h) - 0.01, 0, 0.16); }
  const c0 = Math.max(0, to(h.clear[0], deep * 1.2, deep * 1.2 > h.clear[0].x ? 25 : 10)), c1 = Math.max(0, to(h.clear[1], deep * 0.35, deep * 0.35 > h.clear[1].x ? 25 : 10));
  at[0] += (lat[0] - fw[0] * 0.3) * c0; at[1] += (lat[1] - fw[1] * 0.3) * c0; at[2] += c1;
  setArm(P, S, ARM);
  const ax2 = T.norm(T.sub(P.p[S.hand], P.p[S.arm.b])), r0 = T.reject(T.qrot(P.q[S.arm.b], S.arm.H), ax2), r1 = T.reject(T.qrot(P.q[S.arm.a], S.arm.H), ax2);
  const raw = Math.atan2(dot(T.cross(r1, r0), ax2), dot(r1, r0));
  if (!h.tw) h.tw = fol(raw);
  const aim = Math.abs(wrap(raw - h.tw.x)) > 1.6 ? h.tw.x : raw;
  P.q[S.arm.b] = qm(T.qa(ax2, to(h.tw, clamp(aim, -1.1, 1.1), 18) - raw), P.q[S.arm.b]);
  P.curl[S.i] = curl; P.grip[S.i] = at;
  T.subTo(h.rel || (h.rel = [0, 0, 0]), at, P.p[4]);
  const el = m.elbow[S.i] || (m.elbow[S.i] = [0, 0, 0]);
  T.subTo(el, P.p[S.arm.b], so);
}
