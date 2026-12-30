// A loose football: knocked off a hand or carrying on past one, then
// bouncing, kicking sideways off its points and rocking to rest. The whole
// run is worked out once from its start, so any moment of it can be read
// back and a replay shows the same bounces.
import { clamp, smooth, dot, cross, length, sub, mix, along, unit, turn, square, pose, blendPose } from "./flight.js";
import { RADIUS } from "./shape.js";
import { diceOf } from "./spiral.js";

const TAU = Math.PI * 2;
const UP = [0, 0, 1];
const HZ = 120;
const LONGEST = 4.5;

// Height of the middle above the turf when the ball touches it.
export function restHeight(nose, size) {
  const z = clamp(Math.abs(nose[2]));
  return size * Math.sqrt(0.25 * z * z * 0.92 + RADIUS * RADIUS * (1 - z * z));
}

// How each way of coming loose sends the ball on.
// keep: share of forward pace kept. pop: upward speed. side: sideways
// speed. spin: turns a second end over end. hold: seconds it rides in the
// hands before it squirts free. carry: share of its fall it keeps.
export const KNOCKS = {
  dropped: { keep: [0.06, 0.12], pop: [0.6, 2.2], side: [0.5, 1.4], spin: [1.3, 2.1], hold: 0.06, carry: 0 },
  "broken up": { keep: [0.12, 0.26], pop: [-1.8, 1.2], side: [1.8, 3.2], spin: [2.4, 3.2], hold: 0, carry: 0.1 },
  contested: { keep: [0.1, 0.2], pop: [2.0, 3.4], side: [1.0, 2.2], spin: [1.8, 2.8], hold: 0.03, carry: 0 },
  tipped: { keep: [0.22, 0.32], pop: [3.0, 4.2], side: [1.0, 2.2], spin: [2.0, 3.0], hold: 0, carry: 0.05 },
  "batted at the line": { keep: [-0.06, 0.12], pop: [2.8, 4.2], side: [1.2, 2.2], spin: [2.4, 3.2], hold: 0, carry: 0 },
  spike: { keep: [1, 1], pop: [-9, -9], side: [0, 0.3], spin: [2.5, 3], hold: 0, carry: 0, kick: 4.6 },
};
export const isKnock = (why) => Object.hasOwn(KNOCKS, why || "");

const between = (r, [a, b]) => a + (b - a) * r();

// at, vel: where and how fast it was going when it came loose.
// why: one of KNOCKS, or anything else for a ball nobody touched.
// from: its pose then. rate: its spin about from.nose.
// size: drawn length. seed: integer. g: gravity.
// toward: [x, y] where it should end up near, and slack: how far from it.
// away: [x, y] a preferred sideways direction (away from whoever hit it).
// bounds: [x0, x1, y0, y1, corner radius] it stays inside.
// hang: most seconds a knocked ball stays up (0 for no limit).
// Returns { at(t) -> { at, vel, pose, loose, landed, rate }, rest, lands, end }.
export function looseRun({ at, vel, why = "", from = null, rate = 0, size = 0.31, seed = 1, g = 10.73, toward = null, slack = 1.5, away = null, bounds = null, hang = 0 }) {
  const K = isKnock(why) ? KNOCKS[why] : null;
  const r = diceOf(seed);
  const flat = Math.hypot(vel[0], vel[1]);
  const dir = flat > 1e-3 ? [vel[0] / flat, vel[1] / flat] : [0, 1];
  let sideSign = r() < 0.5 ? -1 : 1;
  if (away) { const s = away[0] * dir[1] - away[1] * dir[0]; if (Math.abs(s) > 0.05) sideSign = Math.sign(s); }
  const plan = {
    keep: K ? between(r, K.keep) : 1,
    pop: K ? between(r, K.pop) : 0,
    side: K ? between(r, K.side) * sideSign : 0,
    spin: (K ? between(r, K.spin) : 1.8 + 0.7 * r()) * TAU,
    lean: (r() - 0.5) * 1.4,
    hold: K ? K.hold : 0,
  };
  const p0 = from ? pose(from.nose, from.lace) : pose([dir[0], dir[1], 0.3], UP);
  // A ball that starts outside them is not pulled in.
  const box = bounds && inside(bounds, at) ? bounds : null;
  const args = { at, vel, dir, plan, p0, rate, size, seed, g, K, bounds: box, hang };
  let run = simulate(args, 1, 1);
  if (toward) {
    // Pull the run in until it rests near where everyone is looking.
    const reach = (q) => Math.hypot(q.rest[0] - toward[0], q.rest[1] - toward[1]);
    const want = Math.max(0, (toward[0] - at[0]) * dir[0] + (toward[1] - at[1]) * dir[1]);
    if (box && !inside(box, toward)) return run;
    let ka = 1, ks = 1;
    for (let i = 0; i < 4 && reach(run) > slack; i++) {
      const went = (run.rest[0] - at[0]) * dir[0] + (run.rest[1] - at[1]) * dir[1];
      const goal = clamp(went, want - slack * 0.3, want + slack * 0.3);
      if (Math.abs(went) > 0.05) ka = clamp(ka * Math.pow(clamp(goal / went, 0.3, 2.5), K ? 1 : 1.6), 0.15, K ? 1.4 : 4);
      ks *= 0.7;
      run = simulate(args, ka, ks);
    }
  }
  return run;
}

// How far `p` lies outside a rounded box, and the way back in.
function outside(B, p) {
  const R = B[4] || 0;
  const cx = clamp(p[0], B[0] + R, B[1] - R), cy = clamp(p[1], B[2] + R, B[3] - R);
  const dx = p[0] - cx, dy = p[1] - cy, L = Math.hypot(dx, dy);
  return L > R + 1e-9 ? { cx, cy, nx: dx / L, ny: dy / L, R } : null;
}
const inside = (B, p) => !outside(B, p);

function simulate({ at, vel, dir, plan, p0, rate, size, seed, g, K, bounds, hang }, ka, ks) {
  const r = diceOf(seed ^ 0x9e3779b9);
  const dt = 1 / HZ, N = Math.ceil(LONGEST * HZ);
  const P = new Float32Array(N * 3), Q = new Float32Array(N * 6);
  let p = [at[0], at[1], Math.max(at[2], restHeight(p0.nose, size))];
  let v = vel.slice();
  let nose = p0.nose.slice(), lace = p0.lace.slice();
  let w = [nose[0] * rate, nose[1] * rate, nose[2] * rate];
  let loose = false, landed = false, lands = -1, freed = -1, hits = 0, ground = false, still = -1;
  const right = [dir[1], -dir[0], 0];
  // End over end about the level axis across its travel, tipped a little.
  const tumbleAxis = (d, lean) => unit(turn([d[1], -d[0], 0], UP, lean));
  const setTumble = (d, speed, lean, keepSpin) => {
    const ax = tumbleAxis(d, lean), s = dot(w, nose) * keepSpin;
    // Negative about `right` takes the nose down and over.
    w = [-ax[0] * speed + nose[0] * s, -ax[1] * speed + nose[1] * s, nose[2] * s];
  };
  const free = () => {
    loose = true;
    const f = plan.keep * ka, s = plan.side * ks;
    let up = plan.pop + clamp(vel[2], -8, 8) * K.carry;
    // Down again soon enough that a bounce is seen before play moves on.
    if (hang > 0) up = Math.min(up, Math.max(Math.min(2.2, plan.pop), (0.5 * g * hang * hang - p[2]) / hang));
    v = [vel[0] * f + right[0] * s, vel[1] * f + right[1] * s, up];
    setTumble(dir, plan.spin * (plan.pop > 1.5 && r() < 0.5 ? -1 : 1), plan.lean, 0.35);
  };
  if (K && plan.hold <= 0) { free(); freed = 0; }
  let restNose = null, restPose = null, settleT = 0, settleFrom = null;
  let n = 0;
  for (; n < N; n++) {
    const t = n * dt;
    P[n * 3] = p[0]; P[n * 3 + 1] = p[1]; P[n * 3 + 2] = p[2];
    Q.set([nose[0], nose[1], nose[2], lace[0], lace[1], lace[2]], n * 6);
    if (still >= 0) break;
    if (K && !loose) {
      // Riding in the hands for an instant, losing its pace.
      const k = Math.exp(-dt * 45);
      v = [v[0] * k, v[1] * k, Math.max(0, v[2]) * k];
      w = w.map((x) => x * Math.exp(-dt * 25));
      if (t + dt >= plan.hold) { p = along(p, v, dt); free(); freed = t + dt; continue; }
    }
    if (!ground) {
      p = [p[0] + v[0] * dt, p[1] + v[1] * dt, p[2] + v[2] * dt - 0.5 * g * dt * dt];
      v[2] -= g * dt;
      if (!loose) {
        // Untouched: nose follows the fall.
        const to = unit(v, nose), ax = cross(nose, to), s = length(ax);
        if (s > 1e-9) { const a = Math.asin(clamp(s)); const u = unit(ax); lace = turn(lace, u, a); w = turn(w, u, a); nose = to; }
      }
      const sp = length(w);
      if (sp > 1e-6) { const ax = unit(w); nose = unit(turn(nose, ax, sp * dt)); lace = square(nose, turn(lace, ax, sp * dt)); }
      const floor = restHeight(nose, size);
      if (p[2] <= floor && v[2] < 0) {
        p[2] = floor;
        if (!landed) { landed = true; lands = t + dt; }
        const first = !loose;
        loose = true;
        if (freed < 0) freed = t + dt;
        hits++;
        const down = -v[2], hs = Math.hypot(v[0], v[1]);
        let d = hs > 0.2 ? [v[0] / hs, v[1] / hs] : dir;
        // A ball landing on its point kicks; one landing flat dies.
        const point = Math.abs(nose[2]);
        const e = clamp(0.34 + 0.2 * point + (r() - 0.5) * 0.14, 0.3, 0.56);
        let up = Math.min(down * e, 3.6);
        if (first) up = clamp(up * 0.8 + hs * 0.05 + (r() - 0.4) * 1.4, 2.0, 3.9);
        else if (hits === 1) up = K && K.kick ? K.kick : Math.max(up, 2.0 + r() * 0.8);
        const keepH = first ? 0.45 * clamp(ka, 0.2, 1.6) : (0.55 + 0.2 * r()) * (K ? 1 : clamp(ka, 0.6, 1.2));
        const kick = (r() - 0.5) * (0.5 + 0.9 * point) * (hits < 3 ? 1 : 0.5) * ks;
        const c = Math.cos(kick), s = Math.sin(kick);
        d = [d[0] * c - d[1] * s, d[0] * s + d[1] * c];
        let nh = Math.min(hs * keepH, 10);
        if (nh < 0.8 && hits < 3) nh = 0.8 + r() * 0.8;
        if (up < 0.9 || hits > 4) {
          ground = true; up = 0;
          restNose = unit([nose[0], nose[1], 0], [d[0], d[1], 0]);
          settleFrom = { nose, lace }; settleT = 0;
          // Laces come to rest somewhere on the upper half.
          const l0 = square(restNose, lace), top = square(restNose, turn(UP, restNose, (r() - 0.5) * 2.2));
          restPose = { nose: restNose, lace: unit(mix(l0, top, 0.6), top) };
          restPose = pose(restNose, restPose.lace);
        } else {
          const spin = clamp(length(w) * 0.5 + down * 1.2 + nh * 0.7, 5, 15) * (r() < 0.2 ? -0.7 : 1);
          setTumble(d, first ? plan.spin : spin, (r() - 0.5) * 1.6, 0.3);
        }
        v = [d[0] * nh, d[1] * nh, up];
      }
    } else {
      // Skidding and rocking to rest.
      settleT += dt;
      const hs = Math.hypot(v[0], v[1]), nh = Math.max(0, hs - (5 + hs * 2.5) * dt);
      if (hs > 1e-6) { v[0] *= nh / hs; v[1] *= nh / hs; }
      p = [p[0] + v[0] * dt, p[1] + v[1] * dt, p[2]];
      const k = smooth(settleT / 0.3);
      const base = blendPose(settleFrom, restPose, k);
      const fade = Math.exp(-settleT * 6) * (1 - smooth((settleT - 0.5) / 0.3));
      const rock = 0.22 * fade * Math.sin(settleT * 17) * k;
      const across = unit(cross(base.nose, UP), [1, 0, 0]);
      const rollA = 0.5 * fade * Math.sin(settleT * 13) * k;
      nose = turn(base.nose, across, rock);
      lace = square(nose, turn(turn(base.lace, across, rock), nose, rollA));
      p[2] = restHeight(nose, size);
      if (nh <= 0 && settleT > 0.8) still = t;
    }
    const o = bounds && outside(bounds, p);
    if (o) {
      p[0] = o.cx + o.nx * o.R; p[1] = o.cy + o.ny * o.R;
      const into = v[0] * o.nx + v[1] * o.ny;
      if (into > 0) { v[0] -= 1.3 * into * o.nx; v[1] -= 1.3 * into * o.ny; }
    }
  }
  n = Math.min(n, N - 1);
  const get = (i) => [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]];
  const getQ = (i) => ({ nose: [Q[i * 6], Q[i * 6 + 1], Q[i * 6 + 2]], lace: [Q[i * 6 + 3], Q[i * 6 + 4], Q[i * 6 + 5]] });
  const end = n / HZ;
  return {
    rest: get(n), end, lands: lands < 0 ? end : lands, freed: freed < 0 ? end : freed, hits,
    at(t) {
      const x = clamp(t, 0, end) * HZ, i = Math.min(n, Math.floor(x)), j = Math.min(n, i + 1), f = x - i;
      const a = get(i), b = get(j), qa = getQ(i), qb = getQ(j);
      const nn = unit(mix(qa.nose, qb.nose, f), qa.nose);
      const i0 = Math.max(0, Math.min(i, n - 1)), i1 = Math.min(n, i0 + 1);
      const vv = t >= end ? [0, 0, 0] : sub(get(i1), get(i0)).map((c) => c * HZ);
      const isLoose = t >= freed && freed >= 0;
      return { at: mix(a, b, f), vel: vv, pose: { nose: nn, lace: square(nn, mix(qa.lace, qb.lace, f)) }, loose: isLoose, landed: lands >= 0 && t >= lands, rate: isLoose ? 0 : rate };
    },
  };
}

// How far a loose ball has to be moved to leave from where it was drawn.
export const melt = (gap, t, over = 0.3) => { const k = 1 - smooth(t / over); return [gap[0] * k, gap[1] * k, gap[2] * k]; };
