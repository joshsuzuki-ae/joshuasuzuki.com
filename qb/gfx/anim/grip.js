// Hands closed on a football, and the ball socket that follows them.
import { B, P, Q, handQ, socketQ, setArm, setQ } from "./skeleton.js";
import { add, sub, mul, mad, mix, dot, len, norm, perp, put3, qi, qv, qs } from "./vec.js";
import { smooth } from "./locomotion/math.js";

// In ball lengths: where the wrist sits from the ball's middle.
// The hold was posed on a ball 0.31 long, drawn smaller in play, so the
// wrist keeps part of that reach when the drawn ball shrinks.
const DEEP = 0.082 / 0.31, BACK = 0.098 / 0.31;
export const BALL = 0.31;

// Ways of holding it, in the chest's frame (x left, y up, z forward).
// out: from the ball to the palm; along: where the fingers point.
const STYLES = {
  tuck: { nose: [0.45, 0.5, 0.74], r: { out: [-0.48, -0.49, 0.73], along: [0.44, 0.58, 0.68] }, l: null },
  both: { nose: [0.05, 0.95, 0.3], r: { out: [-0.87, 0.15, -0.47], along: [-0.16, 0.81, 0.56] }, l: { out: [0.73, -0.17, 0.66], along: [-0.56, 0.4, 0.73] } },
  load: { nose: [0.1, 0.45, 0.9], r: { out: [-0.7, -0.55, -0.45], along: [0.1, 0.9, 0.4] }, l: null },
  release: { nose: [0, 0.1, 1], r: { out: [-0.5, 0.6, -0.6], along: [0.1, 0.2, 1] }, l: null },
  // Low in front for a handoff or a shovel.
  belly: { nose: [1, 0.15, 0.25], r: { out: [-0.2, -0.8, 0.55], along: [0.7, 0.5, 0.3] }, l: { out: [0.25, 0.75, 0.6], along: [-0.7, -0.4, 0.5] } },
  // Seen from his own eyes.
  eyes: { nose: [0.62, 0.4, 0.68], r: { out: [-0.55, -0.6, -0.55], along: [0.35, 0.75, 0.55] }, l: { out: [0.75, 0.05, 0.6], along: [-0.5, 0.7, -0.4] } },
};
export const STYLE_NAMES = Object.keys(STYLES);

// Per-player weights over the styles, so a change of hold turns smoothly.
export const createGrip = () => ({ w: new Float32Array(STYLE_NAMES.length), fresh: true, tuck: 0, on: 0, style: "" });
export function stepGrip(g, style, on, both, dt, snap) {
  const k = snap || g.fresh ? 1 : 1 - Math.exp(-dt * 16), ko = snap || g.fresh ? 1 : 1 - Math.exp(-dt * (on > g.on ? 30 : 14));
  if (style) { g.style = style; STYLE_NAMES.forEach((n, i) => (g.w[i] += ((n === style ? 1 : 0) - g.w[i]) * (g.on < 0.02 ? 1 : k))); }
  g.tuck += ((style ? both : g.tuck) - g.tuck) * (g.on < 0.02 ? 1 : k);
  g.on += (on - g.on) * ko;
  if (g.on < 0.002) g.on = 0; else if (g.on > 0.998) g.on = 1;
  g.fresh = false;
}
function styled(g, f) {
  const o = [0, 0, 0];
  STYLE_NAMES.forEach((n, i) => { const v = g.w[i] > 1e-4 && f(STYLES[n]); if (v) for (let k = 0; k < 3; k++) o[k] += v[k] * g.w[i]; });
  return norm(o);
}

// Pushes a ball's middle out in front of the chest.
export function clearChest(sk, fk, c, size) {
  const cq = Q(fk, B.spine_03), o = P(fk, B.spine_03), l = qv(qi(cq), sub(c, o)), C = sk.chest, r = size * 0.26;
  const mid = (C.front - C.back) / 2, a = C.half + r, b = (C.front + C.back) / 2 + r;
  const e = (l[0] / a) ** 2 + ((l[2] - mid) / b) ** 2;
  const w = smooth(-0.5, -0.3, l[1]) * (1 - smooth(sk.torso * 0.5, sk.torso * 0.72, l[1]));
  if (e >= 1 || w <= 0) return c;
  // Always out the front.
  const out = [l[0], l[1], mid + b * Math.sqrt(Math.max(0, 1 - (l[0] / a) ** 2))];
  return add(o, qv(cq, mix(l, out, w)));
}

// Lays the hands on a ball at `c` (rig space). `frameQ` orients the style.
// poles: elbow directions. size: drawn ball length in rig units.
// With partial weights `fk` is stale afterwards.
export function hold(sk, pose, fk, g, c, size, frameQ, poles, { w = g.on, nose = null } = {}) {
  const V = (f) => norm(qv(frameQ, styled(g, f)));
  const ax = nose || V((s) => s.nose);
  const depth = DEEP * size, back = BACK * size;
  const spot = (i) => {
    const key = i ? "r" : "l", pick = (n) => V((s) => (s[key] ? s[key][n] : STYLES.both[key][n]));
    let out = pick("out");
    out = norm(mad(out, ax, -dot(out, ax) * 0.85));
    const d = norm(perp(pick("along"), out), ax);
    const s = sk.sides[i];
    return { out, d, wrist: mad(mad(c, out, depth), d, -back), q: handQ(s, d, mul(out, -1)) };
  };
  // Bring the ball in if a hand cannot reach it.
  let R = spot(1), L = g.tuck > 0.01 ? spot(0) : null;
  for (const [i, h, wt] of [[1, R, 1], [0, L, g.tuck]]) {
    if (!h) continue;
    const A = sk.sides[i].arm, d = sub(h.wrist, P(fk, A.a)), over = len(d) - (A.lu + A.ll) * 0.985;
    if (over > 0) c = mad(c, norm(d), -over * wt);
  }
  R = spot(1); if (L) L = spot(0);
  const lay = (i, h, wt) => {
    const s = sk.sides[i], ids = [s.arm.a, s.arm.b, s.hand, s.fingers, s.pad], keep = wt < 1 ? ids.map((b) => pose.q.slice(b * 4, b * 4 + 4)) : null;
    setArm(sk, pose, fk, i, h.wrist, poles[i], { hand: h.q, curl: -0.06, soft: 0.01 });
    if (keep) ids.forEach((b, j) => pose.q.set(qs(keep[j], pose.q.subarray(b * 4, b * 4 + 4), wt), b * 4));
  };
  lay(1, R, w);
  if (L) lay(0, L, w * g.tuck);
  return { c, q: socketQ(ax, mul(R.out, -1)) };
}
// Records where the ball is in the right hand's frame. Needs fresh FK.
export function setSocket(sk, pose, fk, c, q, w = 1) {
  const hq = Q(fk, B.hand_r), inv = qi(hq);
  put3(pose.s, 0, mix(sk.socket, qv(inv, sub(c, P(fk, B.hand_r))), w));
  setQ(sk, pose, fk, B.socket_ball, qs(hq, q, w));
  put3(fk.gp, 81, add(P(fk, B.hand_r), qv(hq, pose.s)));
}
