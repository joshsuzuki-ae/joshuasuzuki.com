// Hands closed on a football, and the ball socket that follows them.
import { B, P, Q, handQ, socketQ, setArm, setQ } from "./skeleton.js";
import { add, sub, mul, mad, mix, dot, len, norm, perp, put3, qi, qm, qv, qs, between, within } from "./vec.js";
import { smooth } from "./locomotion/math.js";

// In ball lengths: where the wrist sits from the ball's middle. The hold
// was posed on a ball 0.31 long; a smaller ball keeps some of that reach so
// the hands stay on its surface.
const DEEP = 0.082 / 0.31, BACK = 0.098 / 0.31;
export const BALL = 0.31;

// Ways of holding it, in the chest's frame (x left, y up, z forward).
// out: from the ball to the palm; along: where the fingers point; lace:
// where the laces look; follow: share of the layout taken from the arm
// itself; elbow: where the left elbow points when the pose beneath is no
// guide. swing marks the throw (see core.js).
const STYLES = {
  tuck: { nose: [0.45, 0.5, 0.74], lace: [-0.5, 0.8, -0.2], r: { out: [-0.48, -0.49, 0.73], along: [0.44, 0.58, 0.68] }, l: null },
  both: { nose: [0.05, 0.95, 0.3], lace: [-0.8, 0.3, 0.5], r: { out: [-0.87, 0.15, -0.47], along: [-0.16, 0.81, 0.56] }, l: { out: [0.73, -0.17, 0.66], along: [-0.56, 0.4, 0.73] } },
  pocket: { nose: [0.15, 0.85, 0.5], lace: [-0.8, 0.4, -0.4], r: { out: [-0.8, -0.3, -0.5], along: [0.2, 0.75, 0.65] }, l: { out: [0.9, -0.1, 0.4], along: [-0.3, 0.6, 0.75] }, elbow: [0.4, -0.9, -0.1] },
  // Both hands up for a pass, thumbs in and behind it.
  hands: { nose: [0, 0.75, 0.66], lace: [0, 0.66, -0.75], r: { out: [-0.8, -0.2, -0.55], along: [0.3, 0.85, 0.42] }, l: { out: [0.8, -0.2, -0.55], along: [-0.3, 0.85, 0.42] }, elbow: [0.75, -0.65, 0.1] },
  load: { swing: 1, nose: [0.1, 0.6, 0.8], lace: [-0.8, 0.2, 0], follow: 0.5, r: { out: [-0.5, -0.6, -0.6], along: [0.1, 0.9, 0.4] }, l: null, elbow: [0.8, -0.6, 0] },
  release: { swing: 1, nose: [0, 0.3, 1], lace: [-0.8, 0.2, 0], follow: 0.7, r: { out: [-0.5, 0.3, -0.8], along: [0.1, 0.5, 0.9] }, l: null, elbow: [0.8, -0.6, 0.2] },
  // Low in front for a handoff or a shovel.
  belly: { nose: [1, 0.15, 0.25], lace: [0, 0.3, 1], r: { out: [-0.2, -0.8, 0.55], along: [0.7, 0.5, 0.3] }, l: { out: [0.25, 0.75, 0.6], along: [-0.7, -0.4, 0.5] } },
  // Seen from his own eyes, turned as the game turns it there.
  eyes: { nose: [0.35, 0.45, 0.8], lace: [-0.1, 0.8, -0.5], curl: 0.18, r: { out: [-0.8, -0.6, -0.1], along: [-0.1, 0.2, 1] }, l: { out: [0.8, -0.6, 0.1], along: [0.1, 0.2, 1] }, elbow: [0.55, -0.85, -0.1] },
};
export const STYLE_NAMES = Object.keys(STYLES);

// Per-player weights over the styles, so a change of hold turns smoothly.
export const createGrip = () => ({ w: new Float32Array(STYLE_NAMES.length), fresh: true, tuck: 0, mid: 0, swing: 0, on: 0, style: "" });
export function stepGrip(g, style, on, both, dt, snap) {
  const k = snap || g.fresh ? 1 : 1 - Math.exp(-dt * (style === "release" ? 24 : 16));
  if (style) { g.style = style; STYLE_NAMES.forEach((n, i) => (g.w[i] += ((n === style ? 1 : 0) - g.w[i]) * (g.on < 0.02 ? 1 : k))); }
  const arm = style === "load" || style === "release";
  const kt = arm && !(snap || g.fresh) ? 1 - Math.exp(-dt * 28) : k;
  g.tuck += ((style ? both : g.tuck) - g.tuck) * (g.on < 0.02 ? 1 : kt);
  // How readily the throw takes over from another hold.
  g.swing += ((arm ? 1 : 0) - g.swing) * (snap || g.fresh || g.on < 0.02 ? 1 : 1 - Math.exp(-dt * (arm ? 11 : 12)));
  // How far the ball sits between the two hands of the source.
  g.mid = snap || g.fresh || g.on < 0.02 ? g.tuck : g.mid + ((style ? both : g.mid) - g.mid) * (arm ? 1 - Math.exp(-dt * 40) : k);
  // Hands close within a few frames and open more slowly.
  g.on = snap || g.fresh ? on : on > g.on ? Math.min(on, g.on + dt * 16) : Math.max(on, g.on - dt * 7);
  g.fresh = false;
}
export function weight(g, f) {
  let o = 0;
  for (let i = 0; i < STYLE_NAMES.length; i++) if (g.w[i] > 1e-4) o += (f(STYLES[STYLE_NAMES[i]], STYLE_NAMES[i]) || 0) * g.w[i];
  return o;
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
// `fk` is stale afterwards.
export function hold(sk, pose, fk, g, c, size, frameQ, poles, { w = g.on, room = 0.45, snug = false } = {}) {
  w = smooth(0, 1, w);
  const V = (f) => norm(qv(frameQ, styled(g, f)));
  const ax = V((s) => s.nose), follow = weight(g, (s) => s.follow), own = weight(g, (s) => (s.elbow ? 1 : 0)), curl = weight(g, (s) => s.curl ?? -0.06);
  const fit = Math.max(size, snug ? 0.8 * size + 0.05 : 0.6 * size + 0.12), depth = DEEP * fit, back = BACK * fit;
  const sh = [P(fk, sk.sides[0].arm.a), P(fk, sk.sides[1].arm.a)];
  const spot = (i) => {
    const key = i ? "r" : "l", pick = (n) => V((s) => (s[key] ? s[key][n] : STYLES.both[key][n]));
    let out = pick("out"), along = pick("along");
    if (i && follow > 0) {
      // Cupped from the outside and below, the fingers leading away.
      const arm = norm(sub(c, sh[1])), side = norm(mad(norm(perp(qv(frameQ, [-1, -0.4, -0.4]), arm)), arm, -0.4));
      out = norm(mix(out, side, follow)); along = norm(mix(along, arm, follow));
    }
    out = norm(mad(out, ax, -dot(out, ax) * 0.85));
    const d = norm(perp(along, out), ax);
    return { out, d, wrist: mad(mad(c, out, depth), d, -back), q: handQ(sk.sides[i], d, mul(out, -1)) };
  };
  // Eased out of a cramped reach in front of the shoulder, then drawn in
  // where a hand cannot reach.
  for (let pass = 0; pass < 2; pass++) for (const i of [0, 1]) {
    const wt = i ? 1 : g.tuck;
    if (wt < 0.01) continue;
    const A = sk.sides[i].arm, L = A.lu + A.ll, d = sub(spot(i).wrist, sh[i]), n = len(d), over = n - L * 0.985, under = L * room - n;
    if (under > 0 && !pass) c = mad(c, norm(mad(norm(d), qv(frameQ, [i ? -0.4 : 0.4, -0.3, 1]), 0.6)), under * wt);
    else if (over > 0) c = mad(c, norm(d), -over * wt);
  }
  const R = spot(1), L = g.tuck > 0.01 ? spot(0) : null;
  const elbow = own > 0.01 ? styled(g, (s) => s.elbow) : null;
  const lay = (i, h, wt) => {
    const s = sk.sides[i], ids = [s.arm.a, s.arm.b, s.hand, s.fingers, s.pad], keep = wt < 1 ? ids.map((b) => pose.q.slice(b * 4, b * 4 + 4)) : null;
    const pole = elbow ? mix(norm(poles[i]), norm(qv(frameQ, [elbow[0] * s.sg, elbow[1], elbow[2]])), i ? own : Math.max(0, own - weight(g, (s) => s.swing || 0))) : poles[i];
    const sol = setArm(sk, pose, fk, i, h.wrist, pole, { hand: h.q, curl, soft: 0.01 });
    // A wrist bends only so far.
    const bent = within(norm(sub(sol.end, sol.mid)), h.d, 1.35);
    if (bent !== h.d) setQ(sk, pose, fk, s.hand, qm(between(h.d, bent), h.q));
    if (keep) ids.forEach((b, j) => pose.q.set(qs(keep[j], pose.q.subarray(b * 4, b * 4 + 4), wt), b * 4));
  };
  lay(1, R, w);
  if (L) lay(0, L, w * g.tuck);
  // The laces lie on the socket's -Y.
  return { c, q: socketQ(ax, mul(V((s) => s.lace), -1)) };
}
// Records where the ball is in the right hand's frame. Needs fresh FK.
export function setSocket(sk, pose, fk, c, q, w = 1) {
  const hq = Q(fk, B.hand_r), inv = qi(hq);
  put3(pose.s, 0, mix(sk.socket, qv(inv, sub(c, P(fk, B.hand_r))), w));
  setQ(sk, pose, fk, B.socket_ball, qs(hq, q, w));
  put3(fk.gp, 81, add(P(fk, B.hand_r), qv(hq, pose.s)));
}
