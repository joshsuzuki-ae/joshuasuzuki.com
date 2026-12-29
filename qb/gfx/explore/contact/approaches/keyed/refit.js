// Refits a baked clip to other builds, once, when that pair first needs
// it. The same table is kept; spacing follows the bodies' girth and hands
// that held on in the baked clip are seated on the resized partner. The
// result is again a plain table for sampling.
import { Pose, B, BONES, NB, SIDES, solveLimb } from "../../rig.js";
import { SHAPES, capsules, overlap } from "../../body.js";
import { add, sub, mul, madd, mix, norm, cross, len, clamp, sat, smooth, lerp, qm, qi, qrot } from "../../math.js";
import { makeClip, makeFrame, sample, writePose, HEAD, STRIDE } from "./clip.js";

const hardGap = (A, Bc) => {
  let best = { depth: -9, n: [1, 0, 0] };
  for (let i = 0; i < 5; i++) for (let j = 0; j < 5; j++) { const o = overlap(A[j], Bc[i]); if (o.depth > best.depth) best = o; }
  return best;
};
const under = (caps, only) => {
  let d = -9;
  caps.forEach((c, i) => { if (i < 5) d = Math.max(d, c.r - Math.min(c.a[2], c.b[2])); else if (!only && (c.group === "arm" || c.name.startsWith("thigh") || c.name.startsWith("shin"))) d = Math.max(d, c.r - 0.02 - Math.min(c.a[2], c.b[2])); });
  return d;
};
const moved = (caps, v, n = caps.length) => caps.slice(0, n).map((c) => ({ a: add(c.a, v), b: add(c.b, v), r: c.r }));

function soften(vals, loop, r = 3) {
  const n = vals.length;
  for (let pass = 0; pass < 2; pass++) {
    const src = vals;
    vals = src.map((v, i) => v.map((_, d) => {
      let s = 0;
      for (let j = -r; j <= r; j++) s += src[loop ? (i + j + n) % n : clamp(i + j, 0, n - 1)][d];
      return s / (2 * r + 1);
    }));
  }
  return vals;
}

// Bends a two-bone chain so its end moves to `to`, keeping its bend plane,
// twist and the end's world rotation.
function reach(P, L, to) {
  const qa0 = P.q[L.a], qb0 = P.q[L.b], e0 = P.p[L.c], end = P.q[L.c];
  const keep = new Pose(P.build);
  keep.p[L.a] = P.p[L.a];
  const pole = qrot(qa0, cross(L.U, L.H));
  solveLimb(keep, L, e0, pole, 0);
  const sa = keep.q[L.a], sb = keep.q[L.b];
  solveLimb(keep, L, to, pole, 0.01);
  P.q[L.a] = qm(qm(keep.q[L.a], qi(sa)), qa0);
  P.q[L.b] = qm(qm(keep.q[L.b], qi(sb)), qb0);
  P.place(L.b); P.place(L.c); P.q[L.c] = end; P.place(L.c + 1);
}

export function refit(src, builds) {
  const { n, fps, loop } = src, c = makeClip(src.name, n, fps, loop, { ...src, builds: builds.slice(), travel: src.travel.slice(), man: src.man.map((D) => D.slice()) });
  const S = src.builds.map((b) => new Pose(b)), T = builds.map((b) => new Pose(b)), F = makeFrame();
  const rk = [T[0].k / S[0].k, T[1].k / S[1].k], rs = (T[0].k + T[1].k) / (S[0].k + S[1].k);
  for (let i = 0; i < c.travel.length; i++) c.travel[i] *= rs;
  const frames = [];
  for (let i = 0; i < n; i++) {
    const o = i * STRIDE, fr = { sc: [], tc: [] };
    for (let m = 0; m < 2; m++) {
      sample(F, src, m, i / fps);
      writePose(S[m], F, 0, 0, 0, m ? null : src.socket);
      fr.sc.push(capsules(S[m]));
      F[0] *= rs; F[1] *= rs; F[2] *= rk[m];
      c.man[m].set(F.subarray(0, 3), o);
      writePose(T[m], F, 0, 0, 0, m ? null : src.socket);
      fr.tc.push(capsules(T[m]));
    }
    // Height above the turf.
    const lift = [0, 1].map((m) => [0, 0, clamp((under(fr.tc[m]) - Math.max(0.005, under(fr.sc[m]))) * (1 - sat((T[m].p[1][2] - 0.5) / 0.2)), 0, 0.12)]);
    const g0 = hardGap(fr.sc[0], fr.sc[1]), A = moved(fr.tc[0], lift[0], 5), Bc = moved(fr.tc[1], lift[1], 5);
    const g1 = hardGap(A, Bc);
    const up = smooth((Math.min(T[0].p[1][2], T[1].p[1][2]) - 0.35) / 0.35);
    let dir = sub(T[1].at(4, [0, 0.15, 0.05]), T[0].at(4, [0, 0.15, 0.05]));
    dir = norm(mix(g1.n, [dir[0], dir[1], Math.max(0, dir[2]) * lerp(1, 0.2, up)], 0.7), [1, 0, 0]);
    dir = norm([dir[0], dir[1], Math.max(0, dir[2]) * (1 - up * 0.8)], [1, 0, 0]);
    const close = 1 - sat(-g0.depth / 0.15);
    // Move until the gap between trunks is what it was.
    let x = 0;
    const want = g0.depth > -0.15 ? g0.depth : Math.min(g1.depth, 0);
    for (let it = 0; it < 4; it++) {
      const g = hardGap(A, moved(Bc, mul(dir, x), 5));
      const facing = Math.max(0.5, g.n[0] * dir[0] + g.n[1] * dir[1] + g.n[2] * dir[2]);
      x = clamp(x + (g.depth - want) / facing, -0.3, 0.3);
    }
    if (x < 0) x *= close; else if (g0.depth <= -0.15) x = Math.max(0, x);
    const back = x > 0 ? 0.4 * (1 - dir[2]) : 0.4;
    fr.shift = [madd(lift[0], dir, -x * back), madd(lift[1], dir, x * (1 - back))];
    frames.push(fr);
  }
  for (let m = 0; m < 2; m++) {
    // Widen outward pushes before smoothing so they survive it.
    const raw = frames.map((f) => f.shift[m]);
    const low = raw.map((v, i) => { let w = v; for (let j = -2; j <= 2; j++) { const u = raw[loop ? (i + j + n) % n : clamp(i + j, 0, n - 1)]; if (len(u) > len(w)) w = u; } return w; });
    soften(low, loop).forEach((v, i) => { frames[i].shift[m] = v; for (let d = 0; d < 3; d++) c.man[m][i * STRIDE + d] += v[d]; });
  }

  // Seat holding hands on the partner's new surface.
  const place = (i) => { for (let m = 0; m < 2; m++) { writePose(S[m], sample(F, src, m, i / fps), 0, 0, 0, m ? null : src.socket); writePose(T[m], sample(F, c, m, i / fps), 0, 0, 0, m ? null : src.socket); } };
  const fix = frames.map(() => Array(12).fill(0));
  for (let i = 0; i < n; i++) {
    place(i);
    const tc = [capsules(T[0]), capsules(T[1])];
    for (let m = 0; m < 2; m++) for (const sd of SIDES) {
      if (m === 0 && sd.i === 1 && src.socket) continue;
      const p0 = S[m].at(sd.hand, sd.palmAt), p1 = T[m].at(sd.hand, sd.palmAt), SC = frames[i].sc[1 - m];
      let bi = -1, bo = { depth: -9 };
      SC.forEach((cap, j) => { if (cap.group === "hand" || cap.name.startsWith("foot")) return; const o = overlap({ a: p0, b: p0, r: 0 }, cap); if (o.depth > bo.depth) { bo = o; bi = j; } });
      const w = 1 - smooth((-bo.depth - 0.08) / 0.12);
      if (w <= 0) continue;
      const cap = tc[1 - m][bi], sh = SHAPES[T[1 - m].build][bi], bone = sh.bone;
      // Same spot in the frame of the held bone, pushed out by the change in girth.
      const O0 = S[1 - m], O1 = T[1 - m];
      let goal;
      if (sh.seg) goal = madd(mix(cap.a, cap.b, bo.t), bo.n, cap.r + Math.max(0, -bo.depth) + Math.max(0, cap.r - SC[bi].r) * 0.4);
      else {
        goal = add(O1.p[bone], qrot(O1.q[bone], mul(qrot(qi(O0.q[bone]), sub(p0, O0.p[bone])), rk[1 - m])));
        const o = overlap({ a: goal, b: goal, r: 0 }, cap);
        goal = madd(goal, o.n, o.depth - bo.depth + Math.max(0, cap.r - SC[bi].r) * 0.3);
      }
      const d = mul(sub(goal, p1), w);
      for (let k = 0; k < 3; k++) fix[i][(m * 2 + sd.i) * 3 + k] = clamp(d[k], -0.25, 0.25);
    }
  }
  const sm = soften(fix, loop, 2);
  for (let i = 0; i < n; i++) for (let m = 0; m < 2; m++) {
    const D = c.man[m], o = i * STRIDE, P = writePose(T[m], sample(F, c, m, i / fps), 0, 0, 0, m ? null : src.socket);
    let changed = false;
    for (const sd of SIDES) {
      const d = sm[i].slice((m * 2 + sd.i) * 3, (m * 2 + sd.i) * 3 + 3);
      if (Math.hypot(...d) > 0.002) { reach(P, sd.arm, add(P.p[sd.hand], d)); changed = true; }
      const dz = frames[i].shift[m][2];
      if (dz > 0.002 && P.p[1][2] > 0.7) { reach(P, sd.leg, [P.p[sd.foot][0], P.p[sd.foot][1], P.p[sd.foot][2] - dz * (1 - smooth((P.p[sd.foot][2] - 0.15) / 0.3))]); changed = true; }
    }
    if (changed) for (let b = 2; b < NB; b++) if (b !== B.socket_ball) D.set(qm(qi(P.q[BONES[b].parent]), P.q[b]), o + HEAD + b * 4);
  }
  return c;
}
