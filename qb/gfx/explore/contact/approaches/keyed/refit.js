// Refits a baked clip to other builds, once, when that pair first needs
// it. The same table is kept; spacing follows the bodies' girth and hands
// that held on in the baked clip are seated on the resized partner. The
// result is again a plain table for sampling.
import { Pose, BONES, SIDES, solveLimb } from "../../rig.js";
import { SHAPES, capsules, overlap } from "../../body.js";
import { add, sub, mul, madd, mix, norm, cross, len, clamp, sat, smooth, lerp, qm, qi, qrot, QI, slerp, qn } from "../../math.js";
import { makeClip, writePose, HEAD, STRIDE } from "./clip.js";

const hardGap = (A, Bc) => {
  let best = { depth: -9, n: [1, 0, 0] };
  for (let i = 0; i < 5; i++) for (let j = 0; j < 5; j++) { const o = overlap(A[j], Bc[i]); if (o.depth > best.depth) best = o; }
  return best;
};
const under = (caps) => {
  let d = -9;
  caps.forEach((c, i) => { if (i < 5) d = Math.max(d, c.r - Math.min(c.a[2], c.b[2])); else if (c.group === "arm" || c.name.startsWith("thigh") || c.name.startsWith("shin")) d = Math.max(d, c.r - 0.02 - Math.min(c.a[2], c.b[2])); });
  return d;
};
const moved = (caps, v) => caps.slice(0, 5).map((c) => ({ a: add(c.a, v), b: add(c.b, v), r: c.r }));

const STEP = 3; // corrections are measured every third frame
const idx = (i, n, loop) => (loop ? ((i % n) + n) % n : clamp(i, 0, n - 1));

function soften(vals, loop) {
  const n = vals.length;
  for (let pass = 0; pass < 2; pass++) {
    const src = vals;
    vals = src.map((v, i) => v.map((_, d) => (src[idx(i - 1, n, loop)][d] + 2 * src[i][d] + src[idx(i + 1, n, loop)][d]) / 4));
  }
  return vals;
}

const scratch = new Pose();
// Bends a two-bone chain so its end moves to `to`, keeping its bend plane,
// twist and the end's world rotation.
function reach(P, L, to) {
  const qa0 = P.q[L.a], qb0 = P.q[L.b];
  scratch.k = P.k; scratch.p[L.a] = P.p[L.a];
  const pole = qrot(qa0, cross(L.U, L.H));
  solveLimb(scratch, L, P.p[L.c], pole, 0);
  const sa = scratch.q[L.a], sb = scratch.q[L.b];
  solveLimb(scratch, L, to, pole, 0.01);
  P.q[L.a] = qm(qm(scratch.q[L.a], qi(sa)), qa0);
  P.q[L.b] = qm(qm(scratch.q[L.b], qi(sb)), qb0);
}
const CHAINS = SIDES.flatMap((S) => [S.arm.a, S.arm.b, S.arm.c, S.leg.a, S.leg.b, S.leg.c]);
const local = (P, b) => qm(qi(P.q[BONES[b].parent]), P.q[b]);

export function refit(src, builds) {
  const { n, fps, loop } = src, c = makeClip(src.name, n, fps, loop, { ...src, builds: builds.slice(), travel: src.travel.slice(), man: src.man.map((D) => D.slice()) });
  const S = src.builds.map((b) => new Pose(b)), T = builds.map((b) => new Pose(b));
  const rk = [T[0].k / S[0].k, T[1].k / S[1].k], rs = (T[0].k + T[1].k) / (S[0].k + S[1].k);
  for (let i = 0; i < c.travel.length; i++) c.travel[i] *= rs;
  for (let m = 0; m < 2; m++) for (let o = 0; o < n * STRIDE; o += STRIDE) { const D = c.man[m]; D[o] *= rs; D[o + 1] *= rs; D[o + 2] *= rk[m]; }
  const put = (P, clip, m, i) => writePose(P, clip.man[m].subarray(i * STRIDE, i * STRIDE + STRIDE), 0, 0, 0, m ? null : src.socket);

  const at = [];
  for (let i = 0; i < n; i += STEP) at.push(i);
  if (!loop && at[at.length - 1] !== n - 1) at.push(n - 1);
  const N = at.length;
  // For each frame, the measured samples around it.
  const each = (f) => {
    for (let k = 0; k < N; k++) {
      const i0 = at[k], k1 = idx(k + 1, N, loop), i1 = k + 1 < N ? at[k + 1] : n;
      for (let i = i0; i < i1; i++) f(i, k, k1, k1 === k ? 0 : (i - i0) / (i1 - i0));
    }
  };
  const sc = [];
  const shift = at.map((i, k) => {
    const was = (sc[k] = [0, 1].map((m) => capsules(put(S[m], src, m, i))));
    const now = [0, 1].map((m) => capsules(put(T[m], c, m, i)));
    // Height above the turf.
    const lift = [0, 1].map((m) => [0, 0, clamp((under(now[m]) - Math.max(0.005, under(was[m]))) * (1 - sat((T[m].p[1][2] - 0.5) / 0.2)), 0, 0.12)]);
    const g0 = hardGap(was[0], was[1]), A = moved(now[0], lift[0]), Bc = moved(now[1], lift[1]);
    let g = hardGap(A, Bc);
    const up = smooth((Math.min(T[0].p[1][2], T[1].p[1][2]) - 0.35) / 0.35);
    let dir = sub(T[1].at(4, [0, 0.15, 0.05]), T[0].at(4, [0, 0.15, 0.05]));
    dir = norm(mix(g.n, [dir[0], dir[1], Math.max(0, dir[2]) * lerp(1, 0.2, up)], 0.7), [1, 0, 0]);
    dir = norm([dir[0], dir[1], Math.max(0, dir[2]) * (1 - up * 0.8)], [1, 0, 0]);
    // Move until the gap between trunks is what it was.
    const close = 1 - sat(-g0.depth / 0.15), want = g0.depth > -0.15 ? g0.depth : Math.min(g.depth, 0);
    let x = 0;
    for (let it = 0; it < 3 && Math.abs(g.depth - want) > 0.002; it++) {
      const facing = Math.max(0.5, g.n[0] * dir[0] + g.n[1] * dir[1] + g.n[2] * dir[2]);
      x = clamp(x + (g.depth - want) / facing, -0.3, 0.3);
      g = hardGap(A, moved(Bc, mul(dir, x)));
    }
    if (x < 0) x *= close;
    const back = x > 0 ? 0.4 * (1 - dir[2]) : 0.4;
    return [madd(lift[0], dir, -x * back), madd(lift[1], dir, x * (1 - back))];
  });
  // Widen pushes a little before smoothing so they survive it.
  const size = (s) => len(s[0]) + len(s[1]);
  const eased = soften(shift.map((s, k) => [shift[idx(k - 1, N, loop)], shift[idx(k + 1, N, loop)]].reduce((p, q) => (size(q) > size(p) ? q : p), s).flat()), loop);
  each((i, k, k1, f) => { for (let m = 0; m < 2; m++) for (let d = 0; d < 3; d++) c.man[m][i * STRIDE + d] += lerp(eased[k][m * 3 + d], eased[k1][m * 3 + d], f); });

  // Seat holding hands on the partner's new surface.
  const place = (i) => { for (let m = 0; m < 2; m++) { put(S[m], src, m, i); put(T[m], c, m, i); } };
  const fix = soften(at.map((i, k) => {
    place(i);
    const out = Array(12).fill(0), now = [capsules(T[0]), capsules(T[1])];
    for (let m = 0; m < 2; m++) for (const sd of SIDES) {
      if (m === 0 && sd.i === 1 && src.socket) continue;
      const was = sc[k][1 - m], p0 = S[m].at(sd.hand, sd.palmAt), pt = { a: p0, b: p0, r: 0 };
      let bi = -1, bo = { depth: -9 };
      for (let j = 0; j < was.length; j++) {
        const cap = was[j];
        if (cap.group === "hand" || cap.name.startsWith("foot") || Math.abs(cap.a[0] - p0[0]) > 1 || Math.abs(cap.a[1] - p0[1]) > 1) continue;
        const o = overlap(pt, cap);
        if (o.depth > bo.depth) { bo = o; bi = j; }
      }
      const w = 1 - smooth((-bo.depth - 0.08) / 0.12);
      if (w <= 0) continue;
      const cap = now[1 - m][bi], sh = SHAPES[T[1 - m].build][bi], bone = sh.bone, grown = Math.max(0, cap.r - was[bi].r);
      // Same spot in the frame of the held bone, pushed out by the change in girth.
      const O0 = S[1 - m], O1 = T[1 - m];
      let goal;
      if (sh.seg) goal = madd(mix(cap.a, cap.b, bo.t), bo.n, cap.r + Math.max(0, -bo.depth) + grown * 0.4);
      else {
        goal = add(O1.p[bone], qrot(O1.q[bone], mul(qrot(qi(O0.q[bone]), sub(p0, O0.p[bone])), rk[1 - m])));
        const o = overlap({ a: goal, b: goal, r: 0 }, cap);
        goal = madd(goal, o.n, o.depth - bo.depth + grown * 0.3);
      }
      const d = mul(sub(goal, T[m].at(sd.hand, sd.palmAt)), w);
      for (let j = 0; j < 3; j++) out[(m * 2 + sd.i) * 3 + j] = clamp(d[j], -0.25, 0.25);
    }
    return out;
  }), loop);

  // Turn those moves into corrections of the stored limb rotations.
  for (let m = 0; m < 2; m++) {
    const D = c.man[m], o0 = (i, b) => i * STRIDE + HEAD + b * 4;
    const delta = at.map((i, k) => {
      const P = put(T[m], c, m, i), dz = eased[k][m * 3 + 2], res = {};
      for (const sd of SIDES) {
        const j = (m * 2 + sd.i) * 3, d = [fix[k][j], fix[k][j + 1], fix[k][j + 2]], bent = [];
        if (len(d) > 0.002) { reach(P, sd.arm, add(P.p[sd.hand], d)); bent.push(...CHAINS.slice(sd.i * 6, sd.i * 6 + 3)); }
        const stand = smooth((P.p[1][2] - 0.62) / 0.15);
        if (dz > 0.002 && stand > 0) {
          const e = P.p[sd.foot];
          reach(P, sd.leg, [e[0], e[1], e[2] - dz * stand * (1 - smooth((e[2] - 0.15) / 0.3))]);
          bent.push(...CHAINS.slice(sd.i * 6 + 3, sd.i * 6 + 6));
        }
        for (const b of bent) res[b] = qm(local(P, b), qi(Array.from(D.subarray(o0(i, b), o0(i, b) + 4))));
      }
      return res;
    });
    each((i, k, k1, f) => {
      for (const b of CHAINS) {
        const u = delta[k][b], v = delta[k1][b];
        if (!u && !v) continue;
        const o = o0(i, b);
        D.set(qn(qm(slerp(u || QI, v || QI, f), [D[o], D[o + 1], D[o + 2], D[o + 3]])), o);
      }
    });
  }
  return c;
}
