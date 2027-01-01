// Paired takedowns: a library of hand-authored two-man animations, baked
// ahead of play and sampled at runtime. The clip is chosen and fitted once,
// placed on the pair, and its roots are warped onto the authored alignment.
// Blocks are played by fight/, where authored exchanges drive stepping
// bodies.
import { Pose, BUILDS, B, fwdOf } from "../rig.js";
import { clamp, smoother, smooth, wrap, hash, rng } from "../math.js";
import { STRIDE, makeFrame, sample, sampleTravel, writePose } from "./keyed/clip.js";
import { getClip, LIB, warmUp as unpack } from "./keyed/store.js";
import { fight } from "../fight/index.js";
import { runBlock, isRunBlock } from "../runblock/index.js";

export { preload } from "./keyed/store.js";

// Other pairings that come up in play.
const MORE = { tackle: [["receiver", "lineman"], ["quarterback", "receiver"], ["quarterback", "lineman"]], sack: [["quarterback", "receiver"]] };

// Unpacks the takedowns and traces their ball paths.
export function warmUp() {
  unpack();
  for (const d of Object.values(LIB)) for (const b of [d.builds, ...(d.also || []), ...(MORE[d.kind] || [])]) for (const m of [false, true]) ballPath(getClip(d.name, b, m), b[0]);
}

const DT = 1 / 60;
const NOSE = 0.16; // half a football
const facing = (P) => { const f = fwdOf(P.q[1]); return Math.atan2(f[1], f[0]); };
const limit = (x, y, cap) => { const l = Math.hypot(x, y); return l > cap ? [(x * cap) / l, (y * cap) / l] : [x, y]; };
const famOf = (d) => d.family || d.name;

function meeting(a, b) {
  const va = Math.hypot(a.vx, a.vy), vb = Math.hypot(b.vx, b.vy), gap = Math.hypot(b.x - a.x, b.y - a.y) || 1e-3;
  const way = Math.atan2(b.y - a.y, b.x - a.x);
  const head = va > 1.5 ? Math.atan2(a.vy, a.vx) : a.yaw;
  const close = ((a.vx - b.vx) * (b.x - a.x) + (a.vy - b.vy) * (b.y - a.y)) / gap;
  // Speed of the pair's middle along the carrier's heading.
  const along = ((a.vx + b.vx) / 2) * Math.cos(head) + ((a.vy + b.vy) / 2) * Math.sin(head);
  return { way, head, rel: wrap(way - head), va, vb, close, gap, along };
}

// Leaning among relatives, in [constant, per yd/s of speed beyond a
// mark, mark]. Short takedowns suit slower meetings.
const LEAN = { "chase-drag": [0, 0.05, 7], "chase-roll": [0.08, 0, 0], "sack-spin": [0.05, 0.06, 3.5] };

// A standing tackler spins a runner aside more often than he drives him back.
const lean = (name, g) => (name === "front" ? 0.1 : name === "front-spin" ? -0.15 : 0.1) * smooth((g.va - g.vb - 1) / 2.5);

// Every takedown for this kind of meeting, best first. The closest fit
// picks the `family` and its side; a seed then shuffles near fits within
// the family, away from `avoid`.
function candidates(kind, g, { seed, avoid, clip, builds } = {}) {
  const R = rng(hash(`pick|${seed ?? 0}`)), all = [], fam = new Map();
  for (const d of Object.values(LIB)) {
    if (d.kind !== kind || (LIB[clip] && d.name !== clip)) continue;
    // Refits onto a lineman carrying the ball are rough: stay with the original.
    if (d.family && d.family !== d.name && builds && builds[0] === "lineman" && !LIB[clip]) continue;
    const extra = d.bias ? d.bias[0] + d.bias[1] * clamp(g.along, d.bias[2], d.bias[3]) : 0;
    const L = LEAN[d.name], whim = seed === undefined ? 0 : R() * 0.5 + (L ? L[0] + L[1] * clamp(Math.abs(g.along) - L[2], -3, 4) : 0) + (d.family === "front" ? lean(d.name, g) : 0) + (d.name === avoid ? 0.6 : 0);
    for (const mirror of [false, true]) {
      const err = Math.abs(wrap(g.rel - ((d.from * Math.PI) / 180) * (mirror ? -1 : 1)));
      const c = { def: d, family: famOf(d), mirror, err, cost: err + extra + (mirror ? 0.01 : 0), whim };
      all.push(c);
      const top = fam.get(c.family);
      if (!top || c.cost < top.cost) fam.set(c.family, c);
    }
  }
  const best = [...fam.values()].reduce((p, q) => (q.cost < p.cost ? q : p));
  const rank = (c) => {
    const top = fam.get(c.family);
    return (top === best ? -100 : top.cost * 10) + (c.mirror === top.mirror ? 0 : 5) + c.cost - top.cost + c.whim;
  };
  return all.sort((x, y) => rank(x) - rank(y));
}

// The takedown for the way the two men met.
export function choose(kind, a, b, o) {
  const g = meeting(a, b);
  return { ...candidates(kind, g, o)[0], ...g };
}

// Where the ball goes in a clip, in clip space without its travel.
function ballPath(clip, build) {
  if (clip.ballPath) return clip.ballPath;
  const P = new Pose(build), F = makeFrame(), out = [];
  for (let i = 0; i <= 24; i++) {
    const t = (clip.dur * i) / 24, tv = sampleTravel(clip, t, [0, 0]);
    writePose(P, sample(F, clip, 0, t), 0, 0, 0, clip.socket);
    out.push({ t, x: P.p[B.socket_ball][0], y: P.p[B.socket_ball][1], tx: tv[0], ty: tv[1] });
  }
  return (clip.ballPath = out);
}

// Seconds over which speed the two men share bleeds off: long when it
// runs with the fall, short when the fall goes against it.
const CARRY = 0.25, ABSORB = 0.1;
// Speed between them dies sooner and comes to nothing.
const OWN = 0.06;
// Clip seconds over which surplus travel is taken out, leaving the
// opening untouched.
const TRIM = [0.1, 0.9];

// Fits one candidate onto the meeting.
function plan(pick, g, spec, swing = 0, tightFit = false) {
  const { builds, a, b, enter, bounds } = spec;
  const def = pick.def, clip = getClip(def.name, builds, pick.mirror);
  const [s0, s1] = clip.start, line = Math.atan2(s1.y - s0.y, s1.x - s0.x);
  // Split the angular mismatch between turning the carrier and swinging
  // the line of contact.
  const byLine = wrap(g.way - line), share = def.align ?? 0.5;
  const yaw = g.head + wrap(byLine - g.head) * share + swing;
  const co = Math.cos(yaw), si = Math.sin(yaw);
  const W = (x, y) => [co * x - si * y, si * x + co * y];
  const mid = W((s0.x + s1.x) / 2, (s0.y + s1.y) / 2);
  const ox = (a.x + b.x) / 2 - mid[0], oy = (a.y + b.y) / 2 - mid[1];

  // Root travel and pace follow the momentum brought into the hit.
  const mass = builds.map((x) => BUILDS[x].mass), M = mass[0] + mass[1];
  const mvx = (a.vx * mass[0] + b.vx * mass[1]) / M, mvy = (a.vy * mass[0] + b.vy * mass[1]) / M;
  const end = W(clip.travel[clip.n * 2 - 2], clip.travel[clip.n * 2 - 1]), el = Math.hypot(end[0], end[1]) || 1;
  const along = (mvx * end[0] + mvy * end[1]) / el, nominal = def.momentum ?? 2;
  const scale = (def.reach ?? 1) * clamp(1 + (def.stretch ?? 0.16) * (along - nominal), 0.55, 1.3);
  const pace = clamp(1 + 0.02 * (g.close - (def.close ?? 8)), 0.94, 1.06);

  const tv1 = sampleTravel(clip, 1 / clip.fps, [0, 0]), tm = sampleTravel(clip, TRIM[0], [0, 0]);
  let vx = 0, vy = 0;
  const F = makeFrame();
  const both = enter && enter[0] && enter[1];
  const men = [a, b].map((m, k) => {
    const s = clip.start[k], P = new Pose(builds[k]);
    const at0 = both ? [enter[k].p[1][0], enter[k].p[1][1]] : [m.x, m.y];
    const f2 = clip.man[k].subarray(STRIDE, STRIDE * 2);
    const cv = W((f2[0] + tv1[0] * scale - s.x) * clip.fps * pace, (f2[1] + tv1[1] * scale - s.y) * clip.fps * pace);
    vx += ((m.vx - cv[0]) * mass[k]) / M; vy += ((m.vy - cv[1]) * mass[k]) / M;
    const y0 = both ? facing(enter[k]) : m.yaw;
    writePose(P, sample(F, clip, k, 0), ox, oy, yaw);
    return { ox: at0[0] - P.p[1][0], oy: at0[1] - P.p[1][1], vx: m.vx - cv[0], vy: m.vy - cv[1], dyaw: clamp(wrap(y0 - facing(P)), -1.1, 1.1) * 0.6 };
  });
  // The speed both men share carries on and bleeds off, so it moves the
  // pair together. What runs against the fall is absorbed quickly, or the
  // two would cancel and stand. Speed between them is kept only briefly.
  [vx, vy] = tightFit ? [0, 0] : limit(vx, vy, 5);
  for (const w of men) [w.vx, w.vy] = limit((w.vx - vx) * 0.7, (w.vy - vy) * 0.7, 3.5);
  const ahead = vx * end[0] + vy * end[1];
  const carry = ahead < 0 ? ABSORB : CARRY;
  const carried = (t) => (1 - Math.exp(-t / carry)) * carry;
  // Share of the travel past the opening that is given up.
  let trim = 0;
  const gone = (ct, c) => c * smooth((ct - TRIM[0]) / (TRIM[1] - TRIM[0]));
  const kept = (x, y, k, c, ct) => { const d = gone(ct, c); return [x * k - (x - tm[0]) * k * d, y * k - (y - tm[1]) * k * d]; };
  if (spec.spot !== undefined && !tightFit) {
    // Scale back travel that would leave the ball well past the spot.
    const path = ballPath(clip, builds[0]), q = path[path.length - 1];
    const off = (c) => { const [x, y] = kept(q.tx, q.ty, scale, 0.75 * c, q.t), cc = (1 - 0.6 * c) * carry; return Math.abs(oy + si * (q.x + x) + co * (q.y + y) + vy * cc - spec.spot); };
    const far = off(0);
    if (far > 1.4) {
      const want = 1.4 + Math.min(0.5, (far - 1.4) * 0.4);
      let u = 0;
      while (u < 0.95 && off(u) > want) u += 0.1;
      // Only worth it where going less far helps.
      if (off(u) < far - 0.1) { trim = 0.75 * u; vx *= 1 - 0.6 * u; vy *= 1 - 0.6 * u; }
    }
  }
  // Men met closer than the clip starts open onto its spacing at once.
  const tight = g.gap < Math.hypot(s1.x - s0.x, s1.y - s0.y);
  const warpT = tight ? 0.16 : def.warp ?? 0.26;
  const P = { pick, def, clip, yaw, co, si, ox, oy, scale, pace, men, vx, vy, warpT, carried, keep: (x, y, k, ct) => (trim && ct > TRIM[0] ? kept(x, y, k, trim, ct) : [x * k, y * k]), push: 0, pushT: [0, 1], cost: 0 };
  if (!bounds) return P;

  // Keep the ball between the lines the result left it between.
  const lo = (bounds.lo ?? -Infinity) + NOSE + 0.04, hi = (bounds.hi ?? Infinity) - NOSE - 0.04;
  const path = ballPath(clip, builds[0]), w0 = men[0];
  const ys = (k) => path.map((q) => {
    const t = q.t / pace, [x, y] = P.keep(q.tx, q.ty, k, q.t);
    return oy + si * (q.x + x) + co * (q.y + y) + w0.oy * (1 - smoother(t / warpT)) + vy * carried(t) + (t < 0.6 ? w0.vy * t * Math.exp(-t / OWN) : 0);
  });
  const over = (Y, from = 0) => Y.reduce((m, y, i) => (path[i].t < from ? m : Math.max(m, y - hi, lo - y)), 0);
  let Y = ys(scale);
  P.cost = Math.abs(swing) * 0.6 + (tightFit ? 0.1 : 0);
  if (over(Y, 0.35) <= 0) return P;
  if (!tightFit) return plan(pick, g, spec, swing, true);
  // First travel less.
  let k = scale;
  while (k > scale * 0.35 && over(Y, 0.35) > 0) { k = Math.max(scale * 0.3, k - scale * 0.1); Y = ys(k); }
  P.scale = k;
  P.cost += 0.25 + 0.8 * (1 - k / scale);
  // Then move the pair as a whole, while it is still falling anyway.
  const later = Y.filter((_, i) => path[i].t >= 0.4), top = Math.max(...later), bottom = Math.min(...later);
  const c = top > hi ? hi - top : bottom < lo ? lo - bottom : 0;
  if (c) {
    let found = null;
    for (let j = 16; j >= 4 && !found; j -= 2) {
      const t1 = path[j].t, t0 = t1 * 0.15;
      if (over(Y.map((y, i) => y + c * smooth((path[i].t - t0) / (t1 - t0))), 0.4) <= 0.02) found = [t0, t1];
    }
    P.push = c; P.pushT = found || [0, path[5].t];
    P.cost += 0.4 + Math.abs(c) * 1.5 + (found ? 0 : 0.5);
  }

  return P;
}

function choosePlan(spec) {
  const g = meeting(spec.a, spec.b), list = candidates(spec.kind, g, spec);
  const base = list[0], first = plan(base, g, spec);
  if (first.cost <= 0.1) return first;
  // Near a line, look for a relative or a nearby bearing that stays clear.
  let best = first, score = first.cost;
  for (const c of list.filter((c) => c.family === base.family || c.cost - base.cost < 0.6)) {
    const near = c.family === base.family;
    const extra = c === base ? 0 : (near ? 0.05 + 0.3 * clamp(c.whim - base.whim, 0, 1) : 0.5 + c.cost - base.cost) + (near && c.mirror !== base.mirror ? 0.15 : 0);
    for (const sw of [0, 0.35, -0.35, 0.7, -0.7]) {
      const p = plan(c, g, spec, sw);
      const s = p.cost + extra;
      if (s < score) { best = p; score = s; }
    }
  }
  return best;
}

// A tackler hit at a standstill needs longer to get going.
const settleIn = (v) => 0.32 + 0.14 * (1 - smooth(v / 3.5));

function down(spec) {
  const { builds } = spec;
  const pl = choosePlan(spec);
  const { def, clip, yaw, co, si, ox, oy, scale, pace, men, vx, vy, warpT } = pl;
  const poses = builds.map((x) => new Pose(x)), F = makeFrame(), tv = [0, 0];

  const at = (t, out) => {
    const ct = t * pace, keepW = 1 - smoother(t / warpT), keepY = 1 - smoother(t / 0.2);
    const shared = pl.carried(t), own = t * Math.exp(-t / OWN);
    const push = pl.push ? pl.push * smooth((ct - pl.pushT[0]) / (pl.pushT[1] - pl.pushT[0])) : 0;
    sampleTravel(clip, ct, tv);
    for (let k = 0; k < 2; k++) {
      sample(F, clip, k, ct);
      const [tx, ty] = pl.keep(tv[0], tv[1], scale, ct), fx = F[0] + tx, fy = F[1] + ty, w = men[k];
      const x = ox + co * fx - si * fy + w.ox * keepW + w.vx * own + vx * shared;
      const y = oy + si * fx + co * fy + w.oy * keepW + w.vy * own + vy * shared + push;
      F[0] = F[1] = 0;
      writePose(out[k], F, x, y, yaw + w.dyaw * keepY, k ? null : clip.socket);
    }
    return out;
  };
  let t = 0, rest = null;
  return {
    poses, clip: def.name, family: pl.pick.family, mirrored: pl.pick.mirror, scale, pace, push: pl.push,
    blendIn: 0.32, blendEach: [0.3, settleIn(Math.hypot(spec.b.vx, spec.b.vy))], inertia: { in: { brake: true, maxV: 20, maxLin: 3, wide: 1.9 } },
    // Where the two come to rest.
    get rest() { return rest || (rest = at(clip.dur / pace + 0.5, builds.map((x) => new Pose(x)))); },
    step() { at(t, poses); t += DT; },
  };
}

export function keyed(spec) {
  return spec.kind === "block" ? (isRunBlock(spec) ? runBlock(spec) : fight(spec)) : down(spec);
}
