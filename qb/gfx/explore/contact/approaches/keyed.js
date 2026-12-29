// Paired keyframes: a small library of hand-authored two-man animations,
// baked ahead of play and sampled at runtime. Nothing here solves
// collisions or reaches for targets while playing; the clip is chosen
// once, placed on the pair, and its roots are warped onto the authored
// alignment.
import { Pose, BUILDS, fwdOf } from "../rig.js";
import { clamp, sat, smoother, smooth, wrap, hash } from "../math.js";
import { STRIDE, makeFrame, sample, sampleTravel, mixFrames, writePose, entryOf, fadeIn } from "./keyed/clip.js";
import { getClip, LIB } from "./keyed/store.js";

export { preload } from "./keyed/store.js";

const DT = 1 / 60;
const seedOf = (s) => hash(String(s ?? 0));
const facing = (P) => { const f = fwdOf(P.q[1]); return Math.atan2(f[1], f[0]); };
const limit = (x, y, cap) => { const l = Math.hypot(x, y); return l > cap ? [x * cap / l, y * cap / l] : [x, y]; };

// Chooses a takedown for the way the two men met.
export function choose(kind, a, b) {
  const va = Math.hypot(a.vx, a.vy), vb = Math.hypot(b.vx, b.vy), gap = Math.hypot(b.x - a.x, b.y - a.y) || 1e-3;
  const way = Math.atan2(b.y - a.y, b.x - a.x);
  const head = va > 1.5 ? Math.atan2(a.vy, a.vx) : a.yaw;
  const rel = wrap(way - head);
  const close = ((a.vx - b.vx) * (b.x - a.x) + (a.vy - b.vy) * (b.y - a.y)) / gap;
  // Speed of the pair's middle along the carrier's heading.
  const along = ((a.vx + b.vx) / 2) * Math.cos(head) + ((a.vy + b.vy) / 2) * Math.sin(head);
  let best = null;
  for (const d of Object.values(LIB)) {
    if (d.kind !== kind) continue;
    const extra = d.bias ? d.bias[0] + d.bias[1] * clamp(along, d.bias[2], d.bias[3]) : 0;
    for (const mirror of [false, true]) {
      const from = (d.from * Math.PI) / 180 * (mirror ? -1 : 1), err = Math.abs(wrap(rel - from));
      const cost = err + extra + (mirror ? 0.01 : 0);
      if (!best || cost < best.cost) best = { def: d, mirror, err, cost };
    }
  }
  return { ...best, way, head, rel, va, vb, close, gap };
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
  const along = (mvx * end[0] + mvy * end[1]) / el, nominal = def.momentum ?? 2;
  const scale = (def.reach ?? 1) * clamp(1 + (def.stretch ?? 0.16) * (along - nominal), 0.55, 1.3);
  const pace = clamp(1 + 0.025 * (pick.close - (def.close ?? 8)), 0.88, 1.08);

  const poses = builds.map((x) => new Pose(x)), F = makeFrame(), tv = [0, 0], tv1 = [0, 0];
  sampleTravel(clip, 1 / clip.fps, tv1);
  let vx = 0, vy = 0;
  const men = [a, b].map((m, k) => {
    const s = clip.start[k], p0 = W(s.x, s.y), P = poses[k];
    const at0 = enter ? [enter[k].p[1][0], enter[k].p[1][1]] : [m.x, m.y];
    const f2 = clip.man[k].subarray(STRIDE, STRIDE * 2);
    const cv = W((f2[0] + tv1[0] * scale - s.x) * clip.fps * pace, (f2[1] + tv1[1] * scale - s.y) * clip.fps * pace);
    const mk = (k ? mb : ma) / (ma + mb);
    vx += (m.vx - cv[0]) * mk; vy += (m.vy - cv[1]) * mk;
    const y0 = enter ? facing(enter[k]) : m.yaw;
    writePose(P, sample(F, clip, k, 0), ox, oy, yaw);
    return {
      ox: at0[0] - P.p[1][0], oy: at0[1] - P.p[1][1], x0: ox + p0[0], y0: oy + p0[1],
      vx: m.vx - cv[0], vy: m.vy - cv[1], dyaw: clamp(wrap(y0 - facing(P)), -1.1, 1.1) * 0.6,
    };
  });
  // The speed both men share carries on and bleeds off, so it moves the
  // pair together. Speed between them is kept only very briefly.
  [vx, vy] = limit(vx, vy, 6);
  for (const w of men) [w.vx, w.vy] = limit((w.vx - vx) * 0.6, (w.vy - vy) * 0.6, 3);
  // Men met closer than the clip starts open onto its spacing at once.
  const tight = pick.gap < Math.hypot(s1.x - s0.x, s1.y - s0.y);
  const warpT = tight ? 0.16 : def.warp ?? 0.26;
  const fade = 0.26, from = enter ? enter.map(entryOf) : null, G = makeFrame();

  let t = 0;
  const core = {
    poses, clip: def.name, mirrored: pick.mirror, scale, pace, blendIn: 0,
    step() {
      const ct = t * pace, keepW = 1 - smoother(t / warpT), keepY = 1 - smoother(t / 0.2);
      const shared = (1 - Math.exp(-t / 0.08)) * 0.08, own = t * Math.exp(-t / 0.03);
      sampleTravel(clip, ct, tv);
      for (let k = 0; k < 2; k++) {
        sample(F, clip, k, ct);
        const fx = F[0] + tv[0] * scale, fy = F[1] + tv[1] * scale, w = men[k];
        const x = ox + co * fx - si * fy + w.ox * keepW + w.vx * own + vx * shared;
        const y = oy + si * fx + co * fy + w.oy * keepW + w.vy * own + vy * shared;
        F[0] = F[1] = 0;
        const turn = yaw + w.dyaw * keepY, sock = k ? null : clip.socket;
        if (from && t < fade) fadeIn(poses[k], G, from[k], x - w.x0 - w.ox, y - w.y0 - w.oy, F, x, y, turn, smoother(t / fade), sock);
        else writePose(poses[k], F, x, y, turn, sock);
      }
      t += DT;
    },
  };
  return core;
}

// Critically damped follower for a point on the ground.
const follower = (x, y, vx, vy) => ({ x, y, vx, vy });
function follow(f, x, y, vx, vy, rate) {
  const w = rate, ax = w * w * (x - f.x) + 2 * w * (vx - f.vx), ay = w * w * (y - f.y) + 2 * w * (vy - f.vy);
  f.vx += ax * DT; f.vy += ay * DT; f.x += f.vx * DT; f.y += f.vy * DT;
}

function block({ builds, seed, a, b, enter }) {
  const h = seedOf(seed), flip = (h >>> 7) % 2 === 1;
  const poses = builds.map((x) => new Pose(x));
  const back = getClip("driven", builds, flip), still = getClip("anchor", builds, flip), fwd = getClip("driving", builds, flip);
  const slideL = getClip("slide", builds, false), slideR = getClip("slide", builds, true);
  const F = [makeFrame(), makeFrame()], G = makeFrame(), last = [makeFrame(), makeFrame()], E = makeFrame();
  const size = builds.reduce((s, x) => s + (x === "lineman" ? 0.5 : 0.4), 0);
  const mean = limit((a.vx + b.vx) / 2, (a.vy + b.vy) / 2, 3);
  const C = follower((a.x + b.x) / 2, (a.y + b.y) / 2, mean[0], mean[1]);
  let yaw = Math.atan2(b.y - a.y, b.x - a.x), spin = 0, svx = mean[0], svy = mean[1];
  let t = 0, clock = ((h % 997) / 997) * still.dur, fu = 0, fv = 0;
  const E0 = [a, b].map((m, k) => follower(m.x, m.y, ...limit(m.vx, m.vy, 6)));
  const a0 = [[a.x, a.y], [b.x, b.y]];
  let exit = null;

  // Stride of a loop in the pair's frame, as played.
  const S1 = still.size, from = enter ? enter.map(entryOf) : null;
  const pace1 = LIB.driven.v, pace2 = LIB.slide.v;

  const core = {
    poses, blendIn: 0, holdOut: 0.55, blendOut: 0.4,
    step(A, Bm, outcome) {
      if (outcome && !t) core.step(A, Bm, null);
      if (outcome && !exit) exit = begin(A, Bm, outcome);
      if (exit) { leave(A, Bm); return; }
      // The frozen entry poses go on a moment under their own speed.
      if (t > 0 && t < 0.3) { follow(E0[0], A.x, A.y, svx, svy, 10); follow(E0[1], Bm.x, Bm.y, svx, svy, 10); }
      const mx = (A.x + Bm.x) / 2, my = (A.y + Bm.y) / 2, line = Math.atan2(Bm.y - A.y, Bm.x - A.x);
      const co = Math.cos(yaw), si = Math.sin(yaw);
      if (t > 0) {
        const [vx, vy] = limit((A.vx + Bm.vx) / 2, (A.vy + Bm.vy) / 2, 4);
        const ks = 1 - Math.exp(-DT * 10);
        svx += (vx - svx) * ks; svy += (vy - svy) * ks;
        follow(C, mx, my, svx, svy, 9 + 6 * smooth(t / 0.5));
        spin += clamp((64 * wrap(line - yaw) - 16 * spin) * DT, -0.3, 0.3);
        spin = clamp(spin, -3.5, 3.5);
        yaw += spin * DT;
        const k = 1 - Math.exp(-DT * 6);
        fu += (co * C.vx + si * C.vy - fu) * k; fv += (-si * C.vx + co * C.vy - fv) * k;
      } else { fu = co * C.vx + si * C.vy; fv = -si * C.vx + co * C.vy; }

      // Blend space over travel velocity, with cadence matched to speed.
      const v1 = Math.abs(pace1[0]) * S1, v2 = pace2[1] * S1;
      const sp = Math.hypot(fu / v1, fv / v2), rate = clamp(sp, 0.8, 1.6);
      clock += DT * (t ? rate : 0);
      const wl = sat(Math.abs(fv) / (v2 * rate)) * smooth((Math.abs(fv) - Math.abs(fu) * 0.3) / 0.4), sl = fv > 0 ? slideL : slideR;
      const rest = fu - wl * pace2[0] * S1 * rate;
      const ax = rest < 0 ? back : fwd, wa = sat(Math.abs(rest) / (v1 * rate * Math.max(0.2, 1 - wl)));
      // Contact shock: both men sink into the hit and come back up.
      const shock = t < 0.8 ? Math.sin(Math.PI * Math.min(1, t / 0.8)) ** 2 * Math.exp(-t * 2) * 0.06 : 0;
      for (let m = 0; m < 2; m++) {
        sample(F[m], still, m, clock);
        if (wa > 0.001) mixFrames(F[m], F[m], sample(G, ax, m, clock), wa);
        if (wl > 0.001) mixFrames(F[m], F[m], sample(G, sl, m, clock), wl);
        F[m][0] -= (m ? 1 : -1) * shock * 0.5;
        F[m][2] -= shock * 0.6;
        last[m].set(F[m]);
        show(m, C.x, C.y, yaw, t);
      }
      t += DT;
    },
  };

  function show(m, x, y, turn, at) {
    if (from && at < 0.3) fadeIn(poses[m], G, from[m], E0[m].x - a0[m][0], E0[m].y - a0[m][1], F[m], x, y, turn, smoother(at / 0.3), null);
    else writePose(poses[m], F[m], x, y, turn);
  }

  function begin(A, Bm, outcome) {
    const co = Math.cos(yaw), si = Math.sin(yaw);
    const men = last.map((L) => follower(C.x + co * L[0] - si * L[1], C.y + si * L[0] + co * L[1], C.vx, C.vy));
    return {
      x: C.x, y: C.y, yaw, co, si, shed: outcome === "shed", clip: null, side: 1, t0: 0, t: 0, apart: 0, turn: [0, 0], men,
      // Offset from each simulated spot to where the clip had him.
      off: [A, Bm].map((m, i) => [men[i].x - m.x, men[i].y - m.y]),
    };
  }
  function leave(A, Bm) {
    const X = exit, { co, si } = X;
    X.t += DT;
    // Simulation positions in the frame the pair had when it broke.
    const L = [A, Bm].map((m) => [co * (m.x - X.x) + si * (m.y - X.y), -si * (m.x - X.x) + co * (m.y - X.y), co * m.vx + si * m.vy, -si * m.vx + co * m.vy]);
    if (!X.clip) {
      // Give the simulation a moment to show which way the rusher goes.
      const d = L[1][1] - L[0][1] + 0.15 * (L[1][3] - L[0][3]);
      if (!X.shed || Math.abs(d) > 0.08 || X.t >= 0.1) {
        if (X.shed) X.side = Math.abs(d) > 0.03 ? Math.sign(d) : flip ? -1 : 1;
        X.clip = getClip(X.shed ? "shed" : "release", builds, X.shed ? X.side < 0 : flip);
        X.t0 = X.t;
        }
    }
    const et = X.clip ? X.t - X.t0 : 0, wIn = smoother(et / (X.shed ? 0.22 : 0.3));
    if (X.shed) {
      // While the two overlap along the line, keep the sideways room the
      // clip gives them.
      const ahead = L[1][0] - L[0][0], near = 1 - smooth((-ahead - 0.7 * size) / 0.9);
      const open = Math.max(smoother(X.t / 0.32), 1 - smooth((ahead - 0.25) / 0.8));
      const room = 1.25 * size * open * near;
      const want = Math.max(0, room - X.side * (L[1][1] - L[0][1]));
      X.apart += (want - X.apart) * (1 - Math.exp(-DT * (want > X.apart ? 20 : 5)));
    }
    [A, Bm].forEach((m, i) => {
      let ax = L[i][0], ay = L[i][1];
      if (X.shed) ay += (i ? 0.5 : -0.5) * X.side * X.apart;
      else ax += (i ? 1 : -1) * 0.1 * Math.sin(Math.PI * sat(et / 0.6));
      // Hold the spacing they were engaged at and ease out of it.
      const off = 1 - smoother(X.t / 0.6), M = X.men[i];
      follow(M, X.x + co * ax - si * ay + X.off[i][0] * off, X.y + si * ax + co * ay + X.off[i][1] * off, m.vx * 0.8, m.vy * 0.8, 14);
      F[i].set(last[i]); F[i][0] = F[i][1] = 0;
      if (X.clip) {
        sample(E, X.clip, i, et); E[0] = E[1] = 0;
        mixFrames(F[i], F[i], E, wIn);
      }
      // Turn with the simulation once he is clear, at a bounded rate.
      if (!X.shed || i === 1) {
        const base = X.yaw + (i ? Math.PI : 0), goal = clamp(wrap(m.yaw - base), -1.2, 1.2) * smooth((X.t - 0.25) / 0.5);
        X.turn[i] += clamp((goal - X.turn[i]) * DT * 5, -2.5 * DT, 2.5 * DT);
      }
      show(i, M.x, M.y, X.yaw + X.turn[i], t + X.t);
    });
  }
  return core;
}

export function keyed(spec) {
  return spec.kind === "block" ? block(spec) : down(spec);
}
