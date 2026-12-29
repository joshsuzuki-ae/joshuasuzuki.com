// Feet that plant on the ball of the foot and step to keep up, in bursts
// of a few steps between braced holds.
import { BONES, SIDES, upright } from "../rig.js";
import { clamp, lerp, sat, smooth, wrap, lerpA, dir, qa, qm, qrot, clampLen } from "../math.js";

const DT = 1 / 60;

// Ankle over a foot whose ball rests at `g`.
export function footOn(P, g, yaw, pitch) {
  const q = qm(upright(yaw), qa([1, 0, 0], pitch)), o = BONES[SIDES[0].ball].at, k = P.k;
  const d = qrot(q, [0, o[1] * k, o[2] * k]);
  return [g[0] - d[0], g[1] - d[1], g[2] - d[2]];
}

export function createSteps(P, R, { width = 0.21, stagger = 0.1, lead = 1, dur = 0.2, lift = 0.1 } = {}) {
  const k = P.k, floor = 0.03 * k;
  const feet = SIDES.map((S) => ({ S, at: [0, 0, floor], from: null, to: null, yaw: 0, fy: 0, t: 1, dur, lift, pitch: 0.2, pv: 0, bias: [0, 0], rest: 0 }));
  const st = { feet, last: R() < 0.5 ? 0 : 1, burst: 0, wait: R() * 0.1, landed: -1, gapT: 0 };

  // Where the ball of this foot would like to be under hips at `base`.
  function home(f, base, yaw, back, wide) {
    const F = dir(yaw), L = dir(yaw + Math.PI / 2);
    const u = (0.1 - back + f.S.sg * lead * stagger) * k + f.bias[0], v = (width * wide * k + f.bias[1]) * f.S.sg;
    return [base[0] + F[0] * u + L[0] * v, base[1] + F[1] * u + L[1] * v, floor];
  }

  st.init = (enter, base, yaw) => feet.forEach((f) => {
    const h = home(f, base, yaw, 0.12, 1);
    f.yaw = yaw + f.S.sg * 0.18;
    if (enter) {
      const b = enter.p[f.S.ball], d = clampLen([b[0] - h[0], b[1] - h[1], 0], 0.35);
      f.at = [h[0] + d[0], h[1] + d[1], floor]; f.z0 = Math.max(0, b[2] - floor);
    } else f.at = h;
  });
  st.kick = (n) => { st.burst = Math.max(st.burst, n); st.wait = 0; };

  // o: { back, wide, heel, reach (hip positions), others: [[x,y,r]], drag, urgent, free }
  st.update = (base, vel, yaw, o) => {
    const sp = Math.hypot(vel[0], vel[1]);
    const d0 = clamp(dur / (1 + sp * 0.12), 0.17, 0.32) * (o.tempo || 1);
    const limit = 0.62 * k;
    st.landed = -1;
    if (st.burst <= 0 && (st.wait -= DT) <= 0) st.burst = 2 + Math.floor(R() * 3);
    const busy = feet.some((f) => f.t < lerp(0.55, 0.42, sat((sp - 0.4) / 1.6)));
    const ahead = (tt) => [base[0] + vel[0] * tt, base[1] + vel[1] * tt, 0];
    const land = (f, tt) => {
      // Land half a stance ahead of the hips.
      let g = home(f, ahead(tt + 0.11), yaw, o.back, o.wide);
      const F = dir(yaw), L = dir(yaw + Math.PI / 2), c = ahead(tt), rel = [g[0] - c[0], g[1] - c[1]];
      let u = rel[0] * F[0] + rel[1] * F[1], v = (rel[0] * L[0] + rel[1] * L[1]) * f.S.sg;
      u = clamp(u, -0.44 * k, 0.4 * k); v = clamp(v, 0.1 * k, (o.wide < 0.9 ? 0.3 : 0.42) * k);
      g = [c[0] + F[0] * u + L[0] * v * f.S.sg, c[1] + F[1] * u + L[1] * v * f.S.sg, floor];
      for (const n of o.others) {
        const dx = g[0] - n[0], dy = g[1] - n[1], d = Math.hypot(dx, dy);
        if (d < n[2] && d > 1e-4) {
          // Give way mostly toward one's own side of the spot.
          const push = n[2] - d; g[0] += (dx / d) * push; g[1] += (dy / d) * push;
        }
      }
      return g;
    };
    if (!busy) {
      const errs = feet.map((f) => { if (f.t < 1) return -1; const g = home(f, ahead(0.06), yaw, o.back, o.wide); return Math.hypot(g[0] - f.at[0], g[1] - f.at[1]) + Math.abs(wrap(yaw - f.yaw)) * 0.12; });
      let i = st.last ^ 1;
      if (feet[i].t < 1 || errs[i ^ 1] > errs[i] + 0.16) i ^= 1;
      const f = feet[i], need = errs[i] > (st.burst > 0 ? 0.06 : 0.22 * k);
      const chop = st.burst > 0 && f.rest > st.gapT && !o.free;
      if (f.t >= 1 && (need || chop)) {
        // A fresh spot each step, away from the last one.
        if (!o.free) { f.bias = [(f.bias[0] > 0 ? -1 : 1) * (0.15 + R() * 0.12) * k, (f.bias[1] > 0 ? -1 : 1) * (0.06 + R() * 0.1) * k]; } else f.bias = [0, 0];
        const strain = Math.min(1, errs[i] / 0.4);
        f.from = f.at.slice(); f.fy = f.yaw; f.t = 0;
        { const w0 = land(f, d0), d = clampLen([w0[0] - f.at[0], w0[1] - f.at[1], 0], 0.72 * k); f.to = [f.at[0] + d[0], f.at[1] + d[1], floor]; }
        const len = Math.hypot(f.to[0] - f.at[0], f.to[1] - f.at[1]);
        // Longer steps take longer, so no step jerks.
        f.dur = clamp(Math.max(d0 * (0.9 + R() * 0.25) * (1 - 0.1 * strain), 0.08 + len * 0.26), 0.17, 0.28);
        f.lift = lift * (0.75 + R() * 0.5) * (0.9 + 0.3 * strain) * k;
        st.last = i; st.gapT = R() * 0.05;
        if (--st.burst <= 0) { st.burst = 0; st.wait = 0.05 + R() * (sp > 0.6 ? 0.1 : 0.2); }
      }
    }
    return feet.map((f) => {
      let g = f.at, arc = 0;
      if (f.t < 1) {
        f.t = Math.min(1, f.t + DT / f.dur);
        const want = land(f, f.dur * (1 - f.t));
        const far = clampLen([want[0] - f.from[0], want[1] - f.from[1], 0], 0.72 * k), adj = 0.2 * (1 - f.t);
        const to = f.to = [lerp(f.to[0], f.from[0] + far[0], adj), lerp(f.to[1], f.from[1] + far[1], adj), floor];
        const s = Math.sin(Math.PI * f.t);
        arc = s * s;
        // Off the ground quickly and with no jump in speed at either end.
        const e = smooth((f.t - 0.06) / 0.88), up = s * s * (3 - 2 * s);
        g = [lerp(f.from[0], to[0], e), lerp(f.from[1], to[1], e), floor + f.lift * up + (f.z0 || 0) * (1 - e)];
        f.yaw = lerpA(f.fy, yaw + f.S.sg * 0.18, e);
        if (f.t >= 1) { f.at = to; f.z0 = 0; g = to; f.rest = 0; st.landed = f.S.i; }
      } else { f.rest += DT; if (f.z0) { f.z0 *= 0.8; g = [g[0], g[1], floor + f.z0]; } }
      if (o.drag) {
        const off = [g[0] - base[0], g[1] - base[1], 0], c = clampLen(off, Math.max(limit, o.drag));
        if (c !== off) { g = [base[0] + c[0], base[1] + c[1], g[2]]; if (f.t >= 1) f.at = [g[0], g[1], floor]; }
      }
      const F = dir(f.yaw), behind = (base[0] - g[0]) * F[0] + (base[1] - g[1]) * F[1];
      const goal = clamp(0.12 + (behind - 0.08) * 1.5, 0.04, 0.7) + (o.heel || 0);
      const target = goal + 0.25 * arc;
      f.pv += ((target - f.pitch) * 500 - f.pv * 44) * DT; f.pitch += f.pv * DT;
      return { at: footOn(P, g, f.yaw, f.pitch), yaw: f.yaw, pitch: f.pitch, flat: true, planted: f.t >= 1, g, soft: 0.03, limit: 1.5 };
    });
  };
  st.spots = () => feet.map((f) => (f.t < 1 ? f.to : f.at));
  return st;
}
