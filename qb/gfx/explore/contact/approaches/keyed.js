// Paired keyframes: a small library of hand-authored two-man animations,
// baked ahead of play and sampled at runtime. Nothing here solves
// collisions or reaches for targets while playing; the clip is chosen
// once, placed on the pair, and its roots are warped onto the authored
// alignment.
import { Pose, BUILDS, fwdOf } from "../rig.js";
import { clamp, sat, smoother, smooth, wrap, hash } from "../math.js";
import { STRIDE, makeFrame, sample, sampleTravel, mixFrames, writePose } from "./keyed/clip.js";
import { getClip } from "./keyed/store.js";
import { LIB } from "./keyed/library.js";

const DT = 1 / 60;
const seedOf = (s) => hash(String(s ?? 0));
const facing = (P) => { const f = fwdOf(P.q[1]); return Math.atan2(f[1], f[0]); };

// Chooses a takedown for the way the two men met.
export function choose(kind, a, b) {
  const va = Math.hypot(a.vx, a.vy), gap = Math.hypot(b.x - a.x, b.y - a.y) || 1e-3;
  const way = Math.atan2(b.y - a.y, b.x - a.x);
  const head = va > 1.5 ? Math.atan2(a.vy, a.vx) : a.yaw;
  const rel = wrap(way - head);
  const close = ((a.vx - b.vx) * (b.x - a.x) + (a.vy - b.vy) * (b.y - a.y)) / gap;
  let best = null;
  for (const d of Object.values(LIB)) {
    if (d.kind !== kind) continue;
    for (const mirror of [false, true]) {
      const from = (d.from * Math.PI) / 180 * (mirror ? -1 : 1), err = Math.abs(wrap(rel - from));
      const cost = err + (d.cost ? d.cost({ va, close, vb: Math.hypot(b.vx, b.vy) }) : 0) + (mirror ? 0.01 : 0);
      if (!best || cost < best.cost) best = { def: d, mirror, err, cost };
    }
  }
  return { ...best, way, head, rel, va, close };
}

function down({ kind, builds, a, b, enter }) {
  const pick = choose(kind, a, b), clip = getClip(pick.def.name, builds, pick.mirror), def = pick.def;
  const [s0, s1] = clip.start, line = Math.atan2(s1.y - s0.y, s1.x - s0.x);
  // Split the angular mismatch between turning the carrier and swinging
  // the line of contact.
  const byLine = wrap(pick.way - line), share = def.align ?? 0.5;
  const yaw = pick.head + wrap(byLine - pick.head) * share;
  const co = Math.cos(yaw), si = Math.sin(yaw);
  const W = (x, y) => [co * x - si * y, si * x + co * y];
  const mid = W((s0.x + s1.x) / 2, (s0.y + s1.y) / 2);
  const ox = (a.x + b.x) / 2 - mid[0], oy = (a.y + b.y) / 2 - mid[1];

  // Root travel and pace follow the momentum brought into the hit.
  const ma = BUILDS[builds[0]].mass, mb = BUILDS[builds[1]].mass;
  const mvx = (a.vx * ma + b.vx * mb) / (ma + mb), mvy = (a.vy * ma + b.vy * mb) / (ma + mb);
  const end = W(clip.travel[clip.n * 2 - 2], clip.travel[clip.n * 2 - 1]), el = Math.hypot(end[0], end[1]) || 1;
  const along = (mvx * end[0] + mvy * end[1]) / el, nominal = def.momentum ?? 3;
  const scale = clamp(1 + (def.stretch ?? 0.16) * (along - nominal), 0.55, 1.5);
  const pace = clamp(1 + 0.025 * (pick.close - (def.close ?? 7)), 0.88, 1.1);

  const poses = builds.map((x) => new Pose(x)), F = makeFrame(), tv = [0, 0], tv1 = [0, 0];
  const warpT = def.warp ?? 0.3;
  const warp1 = [a, b].map((m, k) => {
    const s = clip.start[k], p = W(s.x, s.y), P = poses[k];
    const at0 = enter ? [enter[k].p[1][0], enter[k].p[1][1]] : [m.x, m.y];
    const f2 = clip.man[k].subarray(STRIDE, STRIDE * 2);
    sampleTravel(clip, 1 / clip.fps, tv1);
    const tx = (f2[0] + tv1[0] * scale - s.x) * clip.fps * pace, ty = (f2[1] + tv1[1] * scale - s.y) * clip.fps * pace;
    const cv = W(tx, ty);
    let dx = m.vx - cv[0], dy = m.vy - cv[1];
    // Bound how far the carried speed may push past the clip.
    const dl = Math.hypot(dx, dy), cap = 4.5;
    if (dl > cap) { dx *= cap / dl; dy *= cap / dl; }
    const y0 = enter ? facing(enter[k]) : m.yaw;
    writePose(P, sample(F, clip, k, 0), ox, oy, yaw);
    return { ox: at0[0] - P.p[1][0], oy: at0[1] - P.p[1][1], vx: dx, vy: dy, dyaw: clamp(wrap(y0 - facing(P)), -1.1, 1.1) * 0.8, e0: enter ? enter[k].root.slice() : [m.x, m.y, 0] };
  });

  let t = 0;
  const core = {
    poses, clip: def.name, mirrored: pick.mirror, scale, pace,
    blendIn: def.blendIn ?? 0.2,
    enterAt: warp1.map((w) => w.e0.slice()),
    step() {
      const ct = t * pace, u = sat(t / warpT), keepW = 1 - smoother(u), carryV = t * (1 - u) * (1 - u);
      sampleTravel(clip, ct, tv);
      for (let k = 0; k < 2; k++) {
        sample(F, clip, k, ct);
        F[0] += tv[0] * scale; F[1] += tv[1] * scale;
        const w = warp1[k], p = W(F[0], F[1]);
        const x = ox + p[0] + w.ox * keepW + w.vx * carryV, y = oy + p[1] + w.oy * keepW + w.vy * carryV;
        const s = clip.start[k], p0 = W(s.x, s.y);
        core.enterAt[k][0] = w.e0[0] + (x - (ox + p0[0] + w.ox)); core.enterAt[k][1] = w.e0[1] + (y - (oy + p0[1] + w.oy));
        F[0] = F[1] = 0;
        writePose(poses[k], F, x, y, yaw + w.dyaw * keepW, k ? null : clip.socket);
      }
      t += DT;
    },
  };
  return core;
}

function block({ builds, seed, a, b }) {
  const h = seedOf(seed), flip = (h >>> 7) % 2 === 1;
  const poses = builds.map((x) => new Pose(x));
  const back = getClip("driven", builds, flip), still = getClip("anchor", builds, flip), fwd = getClip("driving", builds, flip);
  const slideL = getClip("slide", builds, false), slideR = getClip("slide", builds, true);
  const F = [makeFrame(), makeFrame()], G = makeFrame(), last = [makeFrame(), makeFrame()];
  let cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2, yaw = Math.atan2(b.y - a.y, b.x - a.x);
  // Gap left over from the approach, absorbed as the men engage.
  const gap0 = clamp(Math.hypot(b.x - a.x, b.y - a.y) - 0.95, -0.4, 0.8);
  let t = 0, clock = ((h % 997) / 997) * still.dur, fu = 0, fv = 0, px = cx, py = cy;
  let exit = null, et = 0, from = null;
  const leaving = [{ x: 0, y: 0, yaw: 0 }, { x: 0, y: 0, yaw: 0 }];
  const HOLD = 0.4, OUT = 0.4;

  const core = {
    poses, blendIn: 0.22, holdOut: HOLD, blendOut: OUT, enterAt: [[a.x, a.y, 0], [b.x, b.y, 0]],
    step(A, Bm, outcome) {
      core.enterAt[0][0] = A.x; core.enterAt[0][1] = A.y; core.enterAt[1][0] = Bm.x; core.enterAt[1][1] = Bm.y;
      if (outcome) { if (!exit) begin(A, Bm, outcome); leave(A, Bm); return; }
      const mx = (A.x + Bm.x) / 2, my = (A.y + Bm.y) / 2, line = Math.atan2(Bm.y - A.y, Bm.x - A.x);
      const co = Math.cos(yaw), si = Math.sin(yaw);
      // Travel in the pair's frame, smoothed.
      let vx = (A.vx + Bm.vx) / 2, vy = (A.vy + Bm.vy) / 2;
      if (t > 0) { vx = 0.5 * vx + (0.5 * (mx - px)) / DT; vy = 0.5 * vy + (0.5 * (my - py)) / DT; }
      vx = clamp(vx, -5, 5); vy = clamp(vy, -5, 5);
      px = mx; py = my;
      const k = t === 0 ? 1 : 1 - Math.exp(-DT * 7);
      fu += (co * vx + si * vy - fu) * k; fv += (-si * vx + co * vy - fv) * k;
      const kc = t === 0 ? 1 : 1 - Math.exp(-DT * 25), ky = 1 - Math.exp(-DT * 10);
      cx += (mx - cx) * kc; cy += (my - cy) * kc;
      yaw += clamp(wrap(line - yaw) * ky, -4 * DT, 4 * DT);

      // Blend space over travel velocity, with cadence matched to speed.
      const sp = Math.hypot(fu, fv * 1.2), rate = clamp(sp / 1.1, 0.85, 1.9);
      clock += DT * (t ? rate : 0);
      const ax = fu < 0 ? back : fwd, wa = sat(Math.abs(fu) / (1.1 * rate));
      const wl = sat((Math.abs(fv) * 1.15) / (0.9 * rate)) * smooth((Math.abs(fv) - Math.abs(fu) * 0.4) / 0.5), sl = fv > 0 ? slideL : slideR;
      const open = gap0 * 0.5 * (1 - smoother(t / 0.25));
      // Contact shock: both compress on impact and rebound.
      const shock = t < 0.6 ? Math.sin(Math.PI * Math.min(1, t / 0.5)) * Math.exp(-t * 4) * 0.07 : 0;
      for (let m = 0; m < 2; m++) {
        sample(F[m], still, m, clock);
        if (wa > 0.001) mixFrames(F[m], F[m], sample(G, ax, m, clock), wa);
        if (wl > 0.001) mixFrames(F[m], F[m], sample(G, sl, m, clock), wl);
        F[m][0] += (m ? 1 : -1) * (open - shock);
        F[m][2] -= shock * 0.5;
        writePose(poses[m], F[m], cx, cy, yaw);
        last[m].set(F[m]);
      }
      t += DT;
    },
  };

  function begin(A, Bm, outcome) {
    const co = Math.cos(yaw), si = Math.sin(yaw);
    const lat = -si * (Bm.vx - A.vx) + co * (Bm.vy - A.vy), turn = wrap(A.yaw - yaw);
    const s = Math.abs(lat) > 0.3 ? lat : Math.abs(turn) > 0.05 ? turn : flip ? -1 : 1;
    exit = getClip(outcome === "shed" ? "shed" : "release", builds, outcome === "shed" ? s < 0 : flip);
    from = { x: cx, y: cy, yaw, co, si, shed: outcome === "shed" };
    [A, Bm].forEach((m, i) => Object.assign(leaving[i], { x: poses[i].p[1][0], y: poses[i].p[1][1], yaw: m.yaw }));
  }
  function leave(A, Bm) {
    et += DT;
    const wIn = smoother(et / 0.18), follow = smoother(et / (from.shed ? 0.5 : 0.6));
    [A, Bm].forEach((m, i) => {
      sample(F[i], exit, i, et);
      const st = exit.man[i], L = leaving[i], dx = F[i][0] - st[0], dy = F[i][1] - st[1];
      // Authored path, eased over onto where the simulation takes him.
      const ax = L.x + from.co * dx - from.si * dy, ay = L.y + from.si * dx + from.co * dy;
      const wf = from.shed ? follow * 0.6 : follow;
      const x = ax + (m.x - ax) * wf, y = ay + (m.y - ay) * wf;
      F[i][0] = F[i][1] = 0;
      last[i][0] = last[i][1] = 0;
      if (wIn < 1) mixFrames(F[i], last[i], F[i], wIn);
      writePose(poses[i], F[i], x, y, from.yaw + wrap(m.yaw - L.yaw) * (from.shed && i === 0 ? 0.3 : 0.5) * follow);
    });
  }
  return core;
}

export function keyed(spec) {
  return spec.kind === "block" ? block(spec) : down(spec);
}
