// Feet that plant on the ball of the foot and step to keep up, in bursts
// of a few steps between braced holds.
import { BONES, SIDES, upright } from "../rig.js";
import { clamp, lerp, sat, smooth, wrap, lerpA, dir, qa, qm, qrot, clampLen } from "../math.js";
import { hypot2 } from "../../../../js/gameday/hypot.js";

const DT = 1 / 60;

// Ankle over a foot whose ball rests at `g`.
export function footOn(P, g, yaw, pitch) {
  const q = qm(upright(yaw), qa([1, 0, 0], pitch)), o = BONES[SIDES[0].ball].at, k = P.k;
  const d = qrot(q, [0, o[1] * k, o[2] * k]);
  return [g[0] - d[0], g[1] - d[1], g[2] - d[2]];
}

// `crisp` makes short, quick steps that leave and meet the ground sharply,
// and `rest` scales the holds between bursts. `roam` lets him cover ground
// faster than a man locked in a block does.
export function createSteps(P, R, { width = 0.21, stagger = 0.1, lead = 1, dur = 0.2, lift = 0.1, crisp = false, rest = 1, splay = 0.18, roam = false } = {}) {
  const k = P.k, floor = 0.03 * k;
  const feet = SIDES.map((S) => ({ S, at: [0, 0, floor], from: null, to: null, yaw: 0, fy: 0, t: 1, dur, lift, pitch: 0.2, pv: 0, bias: [0, 0], rest: 0 }));
  const st = { feet, last: R() < 0.5 ? 0 : 1, burst: 0, wait: (0.15 + R() * 0.3) * rest, landed: -1, gapT: 0, rested: 0, load: 0 };
  const quick = crisp ? 0.21 : 0.26, slowest = crisp ? 0.32 : 0.36;

  // Where the ball of this foot would like to be under hips at `base`.
  function home(f, base, yaw, back, wide) {
    const F = dir(yaw), L = dir(yaw + Math.PI / 2);
    const u = (0.1 - back + f.S.sg * lead * stagger) * k + f.bias[0], v = (width * wide * k + f.bias[1]) * f.S.sg;
    return [base[0] + F[0] * u + L[0] * v, base[1] + F[1] * u + L[1] * v, floor];
  }

  st.init = (enter, base, yaw) => feet.forEach((f) => {
    const h = home(f, base, yaw, 0.12, 1);
    f.yaw = yaw + f.S.sg * splay;
    if (enter) {
      const b = enter.p[f.S.ball], d = clampLen([b[0] - h[0], b[1] - h[1], 0], 0.35);
      f.at = [h[0] + d[0], h[1] + d[1], floor]; f.z0 = Math.max(0, b[2] - floor);
    } else f.at = h;
  });
  // A move may cut a rest short once it has had some of it.
  st.kick = (n, sure = false) => { if (!sure && st.burst <= 0 && st.rested < 0.3 * rest) return; st.burst = Math.max(st.burst, sure ? n : Math.min(n, crisp ? 4 : 3)); st.wait = 0; };

  // o: { back, wide, heel, reach (hip positions), others: [[x,y,r]], drag, urgent, free }
  st.update = (base, vel, yaw, o) => {
    const sp = hypot2(vel[0], vel[1]);
    const hurry = sat((sp - 1) / 2.5), d0 = lerp(clamp(dur * (o.tempo || 1), quick, slowest), roam ? 0.17 : 0.19, hurry);
    const run = roam ? sat((sp - 1.2) / 2.5) : 0, reach = (0.72 + 0.5 * run) * k;
    const limit = 0.62 * k;
    st.landed = -1;
    if (st.burst <= 0) { st.rested += DT; if ((st.wait -= DT) <= 0) st.burst = 2 + Math.floor(R() * (crisp ? 3 : 2)); }
    const ahead = (tt) => [base[0] + vel[0] * tt, base[1] + vel[1] * tt, 0];
    const land = (f, tt) => {
      // Land half a stance ahead of the hips.
      let g = home(f, ahead(tt + lerp(roam ? 0.13 : 0.16, roam ? 0.15 : 0.11, hurry)), yaw, o.back, o.wide);
      const F = dir(yaw), L = dir(yaw + Math.PI / 2), c = ahead(tt), rel = [g[0] - c[0], g[1] - c[1]];
      let u = rel[0] * F[0] + rel[1] * F[1], v = (rel[0] * L[0] + rel[1] * L[1]) * f.S.sg;
      u = clamp(u, -(0.44 + 0.12 * run) * k, (0.4 + 0.12 * run) * k); v = clamp(v, (roam ? 0.08 : 0.1) * k, (roam ? width * o.wide + 0.07 + 0.2 * run : Math.max(o.wide < 0.9 ? 0.3 : 0.42, width * o.wide + 0.12)) * k);
      g = [c[0] + F[0] * u + L[0] * v * f.S.sg, c[1] + F[1] * u + L[1] * v * f.S.sg, floor];
      for (const n of o.others) {
        const dx = g[0] - n[0], dy = g[1] - n[1], d = hypot2(dx, dy);
        if (d < n[2] && d > 1e-4) {
          // Give way mostly toward one's own side of the spot.
          const push = roam ? Math.min(n[2] - d, 0.12) : n[2] - d; g[0] += (dx / d) * push; g[1] += (dy / d) * push;
        }
      }
      return g;
    };
    const errs = feet.map((f) => { if (f.t < 1) return -1; const g = home(f, ahead(0.06), yaw, o.back, o.wide); return hypot2(g[0] - f.at[0], g[1] - f.at[1]) + Math.abs(wrap(yaw - f.yaw)) * 0.12; });
    // One foot stays down unless the body outruns it or a foot is stranded.
    const far = Math.max(...errs), busy = feet.some((f) => f.t < (roam ? lerp(lerp(0.95, 0.35, sat((sp - 1) / 2.2)), 0.25, sat((far - 0.28 * k) / 0.25)) : lerp(lerp(0.95, 0.42, hurry), 0.45, sat((far - (crisp ? 0.3 : 0.38) * k) / 0.2))));
    if (!busy) {
      let i = st.last ^ 1;
      if (feet[i].t < 1 || errs[i ^ 1] > errs[i] + 0.16) i ^= 1;
      else if (crisp && sp > 1.2 && feet[i ^ 1].t >= 1) {
        // Moving across, the foot on that side opens first.
        const L = dir(yaw + Math.PI / 2), across = (vel[0] * L[0] + vel[1] * L[1]) / sp;
        if (Math.abs(across) > 0.6 && feet[i].S.sg * across < 0 && errs[i ^ 1] > errs[i] - 0.08) i ^= 1;
      }
      const f = feet[i], need = errs[i] > (st.burst > 0 || o.free ? 0.1 : roam ? 0.2 : 0.27) * k;
      const chop = st.burst > 0 && f.rest > st.gapT && !o.free && feet[i ^ 1].rest >= st.gapT;
      if (f.t >= 1 && (need || chop) && !(roam && f.rest < 0.04 && errs[i] < 0.4 * k)) {
        // A fresh spot each step, away from the last one.
        if (!o.free && chop && roam) f.bias = [(f.bias[0] > 0 ? -1 : 1) * (0.03 + R() * 0.05) * k, (f.bias[1] > 0 ? -1 : 1) * (0.01 + R() * 0.03) * k];
        else if (!o.free && chop && crisp) f.bias = [(f.bias[0] > 0 ? -1 : 1) * (0.06 + R() * 0.07) * k, (f.bias[1] > 0 ? -1 : 1) * (0.03 + R() * 0.05) * k];
        else if (!o.free && chop) f.bias = [(f.bias[0] > 0 ? -1 : 1) * (0.1 + R() * 0.08) * k, (f.bias[1] > 0 ? -1 : 1) * (0.04 + R() * 0.06) * k];
        else if (o.free) f.bias = [0, 0];
        const strain = Math.min(1, errs[i] / 0.4);
        f.from = f.at.slice(); f.fy = f.yaw; f.t = 0;
        { const w0 = land(f, d0), d = clampLen([w0[0] - f.at[0], w0[1] - f.at[1], 0], reach); f.to = [f.at[0] + d[0], f.at[1] + d[1], floor]; }
        const len = hypot2(f.to[0] - f.at[0], f.to[1] - f.at[1]);
        // Longer steps take longer, so no step jerks.
        f.dur = clamp(Math.max(d0 * (0.92 + R() * 0.2) * (1 - 0.15 * strain), 0.1 + len * 0.26), 0.19, 0.37);
        if (crisp) f.dur = clamp(Math.max(d0 * (0.92 + R() * 0.16) * (1 - 0.1 * strain), 0.12 + len * lerp(0.24, 0.18 - 0.06 * run, hurry)), 0.19 - 0.02 * run, 0.34);
        f.lift = lift * (0.85 + R() * 0.3) * (0.95 + 0.3 * strain + 0.6 * run) * k;
        st.last = i; st.gapT = (0.03 + R() * 0.08) * (crisp ? 0.6 : 1);
        if (--st.burst <= 0) { st.burst = 0; st.rested = 0; st.wait = (0.3 + R() * 0.5) * rest; }
      }
    }
    // Which foot carries him: +1 the left, -1 the right.
    st.load = 0;
    return feet.map((f) => {
      let g = f.at, arc = 0;
      if (f.t < 1) {
        f.t = Math.min(1, f.t + DT / f.dur);
        const want = land(f, f.dur * (1 - f.t));
        const far = clampLen([want[0] - f.from[0], want[1] - f.from[1], 0], reach), adj = 0.2 * (1 - f.t);
        const to = f.to = [lerp(f.to[0], f.from[0] + far[0], adj), lerp(f.to[1], f.from[1] + far[1], adj), floor];
        const s = Math.sin(Math.PI * f.t);
        arc = s * s;
        // Off the ground quickly and with no jump in speed at either end.
        const e = smooth((f.t - 0.06) / 0.88), up = crisp ? smooth(f.t / 0.3) * (1 - smooth((f.t - 0.6) / 0.4)) : s * s * (3 - 2 * s);
        st.load -= f.S.sg * s;
        g = [lerp(f.from[0], to[0], e), lerp(f.from[1], to[1], e), floor + f.lift * up + (f.z0 || 0) * (1 - e)];
        f.yaw = lerpA(f.fy, yaw + f.S.sg * splay, e);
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
