// What the throwing arm does once the ball has left the hand, seen from
// the quarterback's eyes. It takes over the solved body (rig.js) at the
// release, carries the arm down and across with the elbow bent and the
// wrist firm, and from then on keeps the whole body under the picture
// wherever the camera stands and looks.
import { B, NB, fkOf, setArm, handQTo, solveNow } from "../../skeleton.js";
import { dot, len, UP } from "../../vec.js";
import { rewind, v3, v4, vec, add, sub, mul, mad, mix, norm, perp, P, Q, qi, qm, qv, qa, qs, between, within, copy3, copy4 } from "../../scratch.js";
import { clamp, lerp, smooth, wrap } from "../../locomotion/math.js";
import { setSocket } from "../../grip.js";
import { gripOf, newLayout } from "./rig.js";
import { throwing, throwLength, pushLength } from "./motion.js";
import { throwDist, depthOf, thrownRun } from "./timing.js";
import { followOf, along, KEY } from "./follow-path.js";

const RAD = Math.PI / 180;
const LOB = { bullet: 0, touch: 0.5, lob: 1 };
const TAKE = 0.07; // seconds to take the arm over from the release
const GIVE = 0.25; // seconds to hand it back to rest, out of sight
const CLEAR = 0.3; // arm lengths the body keeps under the picture afterwards
const PADS = 0.27; // arm lengths the shoulders keep under it meanwhile

const R0 = newLayout(), G0 = {}, first = new Array(KEY).fill(0), now = new Array(KEY).fill(0);
const keys = Array.from({ length: 5 }, () => new Array(KEY).fill(0));
const edge = v3(), hq = v4(), aim = v3();
const ARM = { hand: hq, curl: 0, soft: 0.004, twist: 0.6 };

// The inward normal of the lower edge of what the camera really sees,
// in view space.
function lowerEdge(V) {
  const a = V.pitch - (V.fov * RAD) / 2, y = wrap(V.yaw - V.face), c = Math.cos(a), s = -Math.sin(a);
  edge[0] = s * Math.sin(y); edge[1] = c; edge[2] = s * Math.cos(y);
  return edge;
}

function shift(R, d) {
  const p = R.pose.p, g = R.fk.gp;
  p[0] += d[0]; p[1] += d[1]; p[2] += d[2];
  for (let i = 3; i < NB * 3; i += 3) { g[i] += d[0]; g[i + 1] += d[1]; g[i + 2] += d[2]; }
}

// Lowers the body until nothing of it is within CLEAR of the picture.
// `n` is the edge's normal in rig space; `k` eases it in.
const over = (g, b, n) => g[b * 3] * n[0] + g[b * 3 + 1] * n[1] + g[b * 3 + 2] * n[2];
function keepUnder(R, O, n, L, k) {
  if (k <= 0) return;
  const { sk, fk } = R, g = fk.gp;
  let top = -Infinity;
  for (let b = 1; b < NB - 1; b++) top = Math.max(top, over(g, b, n));
  for (let i = 0; i < 2; i++) {
    const S = sk.sides[i], w = over(g, S.hand, n);
    top = Math.max(top, w + 2.1 * Math.max(0, over(g, S.fingers, n) - w));
  }
  const need = top - dot(O, n) + CLEAR * L;
  if (need > 0) shift(R, mul(n, -need * k));
}

// `since` seconds after the simulation threw, the ball leaving at `lag`.
// O and yaw as given to solve(); `held` whether the socket rides on; `w`
// how far this layer has the body. T, from and cock as given to throwing().
export function followThrough(R, lay, K, V, s, mode, since, lag, O, yaw, held, w, T, from, cock) {
  const flip = mode === "flip", t = flip ? since : since - lag;
  if (!(t > 0)) return;
  rewind();
  const Y = qa(UP, yaw), n = qv(Y, lowerEdge(V));
  if (flip) {
    const end = pushLength("flip");
    shovel(R, lay, t, end, n);
    keepUnder(R, O, n, K.L, smooth(end * 0.7, end + 0.1, t));
    return;
  }
  const ti = s.throwInfo, path = followOf(LOB[ti.type] ?? 0, depthOf(throwDist(s, ti)), thrownRun(s, ti), !!ti.hit);
  const k = smooth(0, TAKE, t) * (1 - smooth(path.end, path.end + GIVE, t)) * smooth(0.5, 1, w);
  if (k > 0 && since < lag + throwLength(T) + 0.3) {
    swing(R, lay, K, V, path, t, k, lag, O, Y, T, from, cock);
    if (held) setSocket(R.sk, R.pose, R.fk, R.c, R.q, 1);
  }
  keepUnder(R, O, n, K.L, smooth(path.out, path.end, t));
}

function swing(R, lay, K, V, path, t, k, lag, O, Y, T, from, cock) {
  const { sk, pose, fk } = R, L = K.L, S = sk.sides[1], A = S.arm, iY = qi(Y);
  const see = (b) => qv(iY, sub(P(fk, b), O));

  // Where the hand let go, framed as the picture is now.
  copy3(aim, lay.nose);
  R0.low = R0.out = 0;
  throwing(K, T, from, cock, lag, lag, aim, R0);
  gripOf(K.f, R0.hands[1], R0.c, R0.nose, K.size, G0);

  // The frame the path is laid out in: the hands' own at the release,
  // coming round to the camera's as the arm goes down.
  const tilt = lerp(V.tilt, V.pitch, smooth(0.05, path.out, t)), ct = Math.cos(tilt), st = Math.sin(tilt);
  const tv = clamp(K.tv, 0.5, 1.2);
  const c0 = Math.cos(V.tilt), s0 = Math.sin(V.tilt), w0 = G0.wrist;
  const d0 = Math.max(0.5 * L, w0[2] * c0 + w0[1] * s0), u0 = w0[1] * c0 - w0[2] * s0;
  first[1] = -w0[0] / d0 / tv; first[2] = u0 / d0 / tv; first[3] = 1;

  // Fitted to this release and this screen. An upright screen keeps the
  // arm to its own side.
  const wide = Math.min(1, K.wide), tall = K.tall, low = Math.max(1, K.tv / tv);
  const dx = first[1] - (path.keys[0][1] + 0.2) * wide, dy = first[2] - (path.keys[0][2] - 0.02);
  for (let i = 0; i < 5; i++) {
    const a = path.keys[i], o = keys[i], keep = 1 - i / 3;
    for (let j = 0; j < KEY; j++) o[j] = a[j];
    const x = a[1] * wide + dx * Math.max(0, keep);
    o[1] = lerp(x, Math.max(x, (0.42 + 0.1 * (1 - i / 4)) * V.aspect), tall);
    o[2] = (a[2] + dy * Math.max(0, keep) - 0.15 * tall * (i < 3 ? 1 : 0)) * (a[2] < 0 ? low : 1);
    o[3] = a[3] + 0.25 * tall * (i < 4 ? 1 : 0);
    o[4] = lerp(a[4], 40 + a[4] * 0.5, tall);
  }
  for (let j = 4; j < KEY; j++) first[j] = keys[0][j];
  first[6] = 128; first[7] = 50;
  const q = along(keys, first, t, now);

  const d = d0 * q[3], u = q[2] * tv * d;
  const W1 = vec(-q[1] * tv * d, u * ct + d * st, d * ct - u * st);
  const up = vec(0, ct, -st), right = vec(-1, 0, 0), ray = norm(W1);

  const S0 = see(A.a), E0 = see(A.b), W0 = see(A.c);
  const fl = edge, other = sub(see(sk.sides[0].arm.a), S0), neck = sub(see(B.neck_01), S0);
  const top = Math.max(0, dot(other, fl), dot(neck, fl)) + PADS * L;

  // Forearm, from the wrist out to the elbow.
  const lie = q[4] * RAD;
  const flat = norm(perp(add(mul(right, Math.cos(lie)), mul(up, -Math.sin(lie))), ray), right);
  const fore = norm(add(mul(flat, Math.sqrt(1 - q[5] * q[5])), mul(ray, q[5])));
  let E2 = mad(W1, fore, A.ll), W2 = W1;

  // Upper arm, from the elbow down and back to the shoulder.
  const bend = (180 - q[6]) * RAD;
  const toward = norm(perp(add(add(mul(up, -1), mul(ray, -0.4)), mul(right, -0.3)), fore), mul(ray, -1));
  let upper = add(mul(fore, Math.cos(bend)), mul(toward, Math.sin(bend)));
  let S1 = mad(E2, upper, A.lu);
  const high = dot(S1, fl) + top;
  if (high > -0.1 * L) {
    // Shoulders and collar stay under the picture: swing the upper arm
    // down first, then lower the whole arm.
    const down = norm(perp(mul(fl, -1), fore), toward), more = smooth(-0.1 * L, 0.25 * L, high);
    // The bend that takes the shoulder lowest.
    const best = clamp(Math.atan2(-dot(down, fl), -dot(fore, fl)), Math.min(bend, 0.7), Math.max(bend, 1.3));
    const b2 = lerp(bend, best, more);
    upper = add(mul(fore, Math.cos(b2)), mul(norm(mix(toward, down, more), down), Math.sin(b2)));
    S1 = mad(E2, upper, A.lu);
    const left = dot(S1, fl) + top;
    if (left > 0) { W2 = mad(W1, fl, -left); E2 = mad(E2, fl, -left); S1 = mad(S1, fl, -left); }
  }

  const W = mix(W0, W2, k);
  const f = norm(mix(norm(sub(E0, W0)), fore, k), fore), E = mad(W, f, A.ll);
  const Sh = mad(E, norm(mix(norm(sub(S0, E0)), upper, k), upper), A.lu);
  const q0 = Q(fk, S.hand);
  shift(R, qv(Y, sub(Sh, S0)));

  // The hand carries on the line of the forearm and turns over about it.
  const fa = mul(f, -1), n = norm(sub(W, Sh)), pole = norm(perp(sub(E, Sh), n), f);
  // Palm down and away, the back of the hand to the eye, turned about
  // the forearm on until the thumb points down.
  const under = norm(perp(add(mul(up, -1), mul(ray, 0.25)), fa), ray);
  const palm = qv(qa(fa, (90 - q[7]) * RAD), under);
  const flex = q[8] * RAD, fwd = add(mul(fa, Math.cos(flex)), mul(palm, Math.sin(flex)));
  handQTo(hq, S, qv(Y, fwd), qv(Y, palm));
  copy4(hq, qs(q0, hq, k));
  ARM.curl = lerp(lay.hands[1].curl, lerp(0.15, 0.35, smooth(path.keys[1][0], path.end, t)), k);
  setArm(sk, pose, fk, 1, add(O, qv(Y, W)), qv(Y, pole), ARM);
  // The off hand, carried along with the shoulders, stays out of sight.
  const O2 = sk.sides[0], w = see(O2.hand), rise = dot(w, fl) + 0.3 * L;
  if (rise > 0) {
    const e = see(O2.arm.b), a = see(O2.arm.a);
    copy4(hq, Q(fk, O2.hand)); ARM.curl = lay.hands[0].curl;
    setArm(sk, pose, fk, 0, add(O, qv(Y, mad(w, fl, -rise * k))), qv(Y, norm(perp(sub(e, a), norm(sub(w, a))), mul(fl, -1))), ARM);
  }
  fkOf(sk, pose, fk);
}

// After a shovel both elbows give a little and the wrists stay firm.
function shovel(R, lay, t, end, n) {
  const k = smooth(0, 0.12, t) * (1 - smooth(end, end + GIVE, t));
  if (k <= 0) return;
  const { sk, pose, fk } = R;
  for (let i = 0; i < 2; i++) {
    const S = sk.sides[i], A = S.arm, s0 = P(fk, A.a), e0 = P(fk, A.b), w0 = P(fk, A.c), q0 = Q(fk, S.hand);
    const axis = sub(w0, s0), r = Math.max(len(axis), 1e-6), dir = mul(axis, 1 / r);
    // Draw the wrist in until the elbow is bent to about 135 degrees,
    // keeping its height in the picture.
    const most = Math.sqrt(A.lu * A.lu + A.ll * A.ll + 2 * A.lu * A.ll * Math.cos(45 * RAD));
    const pull = mul(dir, lerp(0, Math.min(0, most - r), k)), W = add(w0, mad(pull, n, -0.7 * dot(pull, n)));
    const pole = norm(perp(sub(e0, s0), dir), mul(n, -1));
    const sol = solveNow(s0, W, A.lu, A.ll, pole, ARM.soft, 0.16), fa = norm(sub(sol.end, sol.mid));
    const fwd = qv(q0, S.fwd), firm = within(fa, fwd, lerp(2.4, 0.3, k));
    copy4(hq, qm(between(fwd, firm), q0));
    ARM.curl = lerp(lay.hands[i].curl, 0.1, k);
    setArm(sk, pose, fk, i, W, pole, ARM);
  }
  fkOf(sk, pose, fk);
}
