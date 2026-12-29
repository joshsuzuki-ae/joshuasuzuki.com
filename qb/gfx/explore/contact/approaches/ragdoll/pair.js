// Shared plumbing for one simulated pair.
import { blendPose } from "../../rig.js";
import { rng, hash, smoother, ramp } from "../../math.js";
import { World, NP, N, HL, SL, EL, WL, KL, AL } from "./solver.js";
import { Man, entryPose, put } from "./man.js";

export const DT = 1 / 60;

// Keeps the mid joint `m` from folding through the line a-e against `dir`.
function hinge(W, a, m, e, dx, dy, dz, least, share = 0.3) {
  const X = W.x, i = a * 3, j = m * 3, k = e * 3;
  let nx = X[k] - X[i], ny = X[k + 1] - X[i + 1], nz = X[k + 2] - X[i + 2];
  const L = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1; nx /= L; ny /= L; nz /= L;
  let d = dx * nx + dy * ny + dz * nz; dx -= nx * d; dy -= ny * d; dz -= nz * d;
  const dl = Math.sqrt(dx * dx + dy * dy + dz * dz);
  if (dl < 0.15) return;
  const fade = Math.min(1, (dl - 0.15) / 0.35); dx /= dl; dy /= dl; dz /= dl;
  const off = (X[j] - X[i]) * dx + (X[j + 1] - X[i + 1]) * dy + (X[j + 2] - X[i + 2]) * dz;
  const c = Math.min(0.008, least - off) * fade * W.limit;
  if (c <= 0) return;
  X[j] += dx * c; X[j + 1] += dy * c; X[j + 2] += dz * c;
  if (W.w[e] > 0) { X[k] -= dx * c * share; X[k + 1] -= dy * c * share; X[k + 2] -= dz * c * share; }
}

// Stops a limb joint from passing behind a plane of its trunk half.
function plane(W, f, m, ax, sg, least, other) {
  const X = W.x, F = W.fr, j = m * 3, q = f + 3 * ax;
  const off = ((X[j] - F[f]) * F[q] + (X[j + 1] - F[f + 1]) * F[q + 1] + (X[j + 2] - F[f + 2]) * F[q + 2]) * sg;
  if (least - off <= 0) return;
  const c = Math.min(0.008, least - off) * sg * W.limit;
  X[j] += F[q] * c; X[j + 1] += F[q + 1] * c; X[j + 2] += F[q + 2] * c;
  const o = other * 3, r = c * W.m[m] / W.m[other];
  X[o] -= F[q] * r; X[o + 1] -= F[q + 1] * r; X[o + 2] -= F[q + 2] * r;
}

function limits(man) {
  const o = man.o, f0 = man.k * 24, f1 = f0 + 12, s = man.s;
  return (W) => {
    const F = W.fr;
    for (let i = 0; i < 2; i++) {
      const sg = i ? -1 : 1;
      const lx = F[f0 + 3] * sg, ly = F[f0 + 4] * sg, lz = F[f0 + 5] * sg;
      // Knees bend forward and a little out.
      hinge(W, o + HL + i, o + KL + i, o + AL + i, F[f0 + 9] + 0.35 * lx, F[f0 + 10] + 0.35 * ly, F[f0 + 11] + 0.35 * lz, 0.03 * s);
      // Hip extension and adduction.
      plane(W, f0, o + KL + i, 3, 1, -0.3 * s, o + HL + i);
      plane(W, f0, o + KL + i, 1, sg, -0.08 * s, o + HL + i);
      // Shoulders.
      plane(W, f1, o + EL + i, 3, 1, -0.2 * s, o + SL + i);
      plane(W, f1, o + WL + i, 3, 1, -0.22 * s, o + SL + i);
      plane(W, f1, o + EL + i, 2, 1, -0.1 * s, o + SL + i);
      plane(W, f1, o + EL + i, 1, sg, 0.12 * s, o + SL + i);
    }
  };
}

export function createPair(spec, substeps = 4) {
  const W = new World(substeps);
  const men = [0, 1].map((k) => new Man(W, k, spec.builds[k]));
  const inp = [spec.a, spec.b];
  const enter = [0, 1].map((k) => entryPose(spec, k));
  men.forEach((M, k) => {
    M.read(enter[k]);
    for (let i = 0; i < NP; i++) put(W.v, M.o + i, [inp[k].vx || 0, inp[k].vy || 0, 0]);
    W.hinges.push(limits(M));
    M.write(); M.refit();
  });
  const pairs = [];
  for (const a of men[0].caps) for (const b of men[1].caps) pairs.push(a.id, b.id);
  for (const M of men) {
    const c = (n) => M.caps.find((x) => x.src.name === n).id;
    pairs.push(c("shin_l"), c("shin_r"), c("shin_l"), c("thigh_r"), c("shin_r"), c("thigh_l"));
    for (const s of ["l", "r"]) for (const t of ["hips", "belly", "chest", "head"]) pairs.push(c("farm_" + s), c(t));
    for (const t of ["belly", "chest"]) pairs.push(c("uarm_l"), c(t), c("uarm_r"), c(t));
  }
  W.prepare(pairs);
  const seed = typeof spec.seed === "number" ? spec.seed : hash(String(spec.seed ?? 1));
  const S = { W, men, T: new Float64Array(N * 3), T0: new Float64Array(N * 3), R: rng(seed * 7919 + 17), t: 0, limit: 1, turf: false, n: 0, spec, enter: enter.map((p) => p.clone()) };
  S.poses = men.map((M) => M.pose);
  S.from = enter.map((p) => p.clone()); S.raw = enter.map((p) => p.clone()); S.mem = [[], []];
  return S;
}

// Hands the targets to the motors and advances the world.
export function advance(S, ease = 0.22) {
  const { W, T, T0, men } = S;
  W.goal.set(T);
  for (let j = 0; j < N * 3; j++) { const v = (T[j] - T0[j]) / DT; W.gvel[j] = v > 12 ? 12 : v < -12 ? -12 : v; }
  if (S.n === 0) W.gvel.fill(0);
  T0.set(T);
  W.setMuscles(T);
  W.limit = ramp(S.t, 0, 0.3) * S.limit;
  if (S.n > 0) W.step(DT); else W.force.fill(0);
  men.forEach((M, k) => {
    M.settled = smoother(S.t / 0.5);
    M.write(); M.refit(S.turf);
    // Hide the small difference between the clip and the particle body.
    const e = S.enter[k];
    if (S.t < ease) {
      if (S.t === 0) { M.pose.copy(e); return; }
      const cur = S.raw[k].copy(M.pose), from = S.from[k].copy(e).shift([cur.p[1][0] - e.p[1][0], cur.p[1][1] - e.p[1][1], 0]);
      blendPose(M.pose, from, cur, smoother(S.t / ease), S.mem[k]);
    }
  });
  S.n++; S.t = S.n * DT;
}
