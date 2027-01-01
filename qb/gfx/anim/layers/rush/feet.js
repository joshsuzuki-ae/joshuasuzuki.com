// The feet of a blocker in pass protection. Moving, he keeps a steady
// beat: the foot on the side he travels toward kicks out and the other
// replaces it, so the base stays wide and the feet never cross. Standing,
// he resets a foot that has strayed and keeps his weight alive with small
// steps. A foot on the ground stays where it landed.
//
// Same ground frame as pairs/rig.js: yards, z up, one step of 1/60 s.
import { BONES, SIDES, upright } from "../../pairs/rig.js";
import { clamp, lerp, sat, smooth, wrap, lerpA, qa, qm, qrot, clampLen } from "../../pairs/math.js";
import { hypot2 } from "../../../../js/gameday/hypot.js";

const DT = 1 / 60;

function footOn(k, g, yaw, pitch) {
  const q = qm(upright(yaw), qa([1, 0, 0], pitch)), o = BONES[SIDES[0].ball].at;
  const d = qrot(q, [0, o[1] * k, o[2] * k]);
  return [g[0] - d[0], g[1] - d[1], g[2] - d[2]];
}

// width   half the base; stagger: how far each foot sits off square
// lead    the side (+1 left) whose foot is in front
// beat    seconds from one step of a foot to its next, at a walk
// stride  the furthest a planted foot travels under him
// pair    0..0.5: how soon after the kicking foot the other follows
// open    how far the back foot turns out
export function createFeet(P, R, { width = 0.26, stagger = 0.1, lead = 1, beat = 0.46, stride = 0.62, lift = 0.07, pair = 0.42, splay = 0.22, open = 0.15, rest = 1 } = {}) {
  const k = P.k, floor = 0.03 * k;
  const feet = SIDES.map((S) => ({ S, at: [0, 0, floor], from: [0, 0, floor], to: [0, 0, floor], yaw: 0, fy: 0, t: 1, dur: 0.22, lift, pitch: 0.2, pv: 0, rest: 0.2, z0: 0, bias: [0, 0], out: { at: [0, 0, 0], yaw: 0, pitch: 0, flat: true, planted: true, g: null, soft: 0.03, limit: 1.5, pole: null } }));
  const st = { feet, last: lead > 0 ? 1 : 0, since: 1, burst: 0, wait: 0.2 + R() * 0.4, landed: -1, load: 0, swing: 0, going: false, spread: 0, split: 0, cycle: beat, stance: beat / 2, dur: beat / 2, gap: beat / 2 };
  const shown = feet.map((f) => f.out);

  const turnOf = (f, yaw) => yaw + f.S.sg * (splay + (f.S.sg === lead ? 0 : open));
  function home(f, bx, by, yaw, o) {
    const c = Math.cos(yaw), s = Math.sin(yaw), run = o.run || 0;
    const u = (0.1 - (o.back || 0) + f.S.sg * lead * stagger * (o.stag ?? 1) * (1 - run)) * k + f.bias[0];
    const v = (lerp(width * (o.wide ?? 1), 0.14, run) * k + f.bias[1] + st.spread) * f.S.sg;
    return [bx + c * u - s * v, by + s * u + c * v, floor];
  }

  st.init = (enter, base, yaw) => {
    for (const f of feet) {
      const h = home(f, base[0], base[1], yaw, { back: 0.08 });
      f.yaw = turnOf(f, yaw);
      if (enter) {
        const b = enter.p[f.S.ball], d = clampLen([b[0] - h[0], b[1] - h[1], 0], 0.35);
        f.at = [h[0] + d[0], h[1] + d[1], floor]; f.z0 = Math.max(0, Math.min(0.3, b[2] - floor));
      } else f.at = h;
    }
  };
  st.kick = (n) => { st.burst = Math.max(st.burst, n); st.wait = 0; };

  // Where a foot leaving now, or `tt` from landing, comes down.
  function land(f, base, vel, yaw, tt, o) {
    const ahead = tt + st.stance / 2;
    const cx = base[0] + vel[0] * tt, cy = base[1] + vel[1] * tt;
    const g = home(f, base[0] + vel[0] * ahead, base[1] + vel[1] * ahead, yaw, o);
    const c = Math.cos(yaw), s = Math.sin(yaw), rx = g[0] - cx, ry = g[1] - cy, run = o.run || 0;
    const far = (0.44 + 0.16 * run) * k;
    let u = clamp(rx * c + ry * s, -far, far + 0.1 * k);
    let v = clamp((-rx * s + ry * c) * f.S.sg, 0.11 * k, (width + 0.28) * k);
    // The trailing foot comes down short of the one ahead of it.
    const o2 = feet[f.S.i ^ 1], q = o2.t < 1 ? o2.to : o2.at;
    const ov = (-(q[0] - cx) * s + (q[1] - cy) * c) * f.S.sg;
    v = Math.max(v, Math.min(ov + lerp(0.2, 0.12, run) * k, (width + 0.28) * k));
    let x = cx + c * u - s * v * f.S.sg, y = cy + s * u + c * v * f.S.sg;
    if (o.others) for (const n of o.others) {
      const dx = x - n[0], dy = y - n[1], d = hypot2(dx, dy);
      if (d < n[2] && d > 1e-4) { const push = Math.min(n[2] - d, 0.1); x += (dx / d) * push; y += (dy / d) * push; }
    }
    return [x, y, floor];
  }

  function lift0(f, base, vel, yaw, dur, up, o) {
    f.from = [f.at[0], f.at[1], floor]; f.fy = f.yaw; f.t = 0;
    const g = land(f, base, vel, yaw, dur, o), d = clampLen([g[0] - f.at[0], g[1] - f.at[1], 0], 1.9 * k);
    f.to = [f.at[0] + d[0], f.at[1] + d[1], floor];
    const len = hypot2(d[0], d[1]);
    // Long enough that no step jerks.
    f.dur = Math.max(dur, Math.min(0.34, 0.12 + len * 0.13));
    f.lift = Math.max(0.06 * k, up * k * (0.9 + 0.45 * sat(len / 0.8)));
    st.last = f.S.i; st.since = 0;
  }

  // o: { back, wide, stag, heel, others, run (0..1), plant (side held down), tempo }
  st.update = (base, vel, yaw, o) => {
    const sp = hypot2(vel[0], vel[1]), run = o.run || 0, tempo = o.tempo || 1;
    st.landed = -1; st.since += DT;
    st.going = st.going ? sp > 0.35 : sp > 0.6;

    // The beat: quicker and with less time on the ground as he speeds up.
    // Going sideways the steps are shorter, so the feet stay apart.
    const side = sp > 0.1 ? Math.abs(-vel[0] * Math.sin(yaw) + vel[1] * Math.cos(yaw)) / sp : 0;
    const reach = lerp(stride * lerp(1, 0.65, side), 0.8, run) * k;
    const cyc = clamp(lerp(beat, beat * 0.84, sat((sp - 1) / 3)) * tempo, 0.34, 0.62);
    const stance = clamp(Math.min(cyc * lerp(0.55, 0.38, sat((sp - 1) / 3.5)), reach / Math.max(sp, 0.3)), 0.12, 0.4);
    st.stance = stance;
    st.dur = clamp(Math.max(cyc - stance, 0.12 + sp * cyc * 0.13), 0.19, 0.32);
    st.cycle = st.dur + stance;
    const spread = st.going ? Math.min(0.06 * k, sp * side * stance * 0.25) * (1 - run) : 0;
    st.spread += (spread - st.spread) * 0.1;

    const err = (f) => {
      if (f.t < 1) return -1;
      const g = home(f, base[0], base[1], yaw, o);
      return hypot2(g[0] - f.at[0], g[1] - f.at[1]) + Math.abs(wrap(turnOf(f, yaw) - f.yaw)) * 0.15;
    };
    const e0 = err(feet[0]), e1 = err(feet[1]);

    if (st.going) {
      // Which foot leads the way he goes.
      const ux = vel[0] / sp, uy = vel[1] / sp;
      const a = home(feet[0], 0, 0, yaw, o), b = home(feet[1], 0, 0, yaw, o);
      const fore = (a[0] - b[0]) * ux + (a[1] - b[1]) * uy;
      const kicker = Math.abs(fore) > 0.08 ? (fore > 0 ? 0 : 1) : -1;
      let i = st.last ^ 1;
      if (st.since > st.cycle * 1.2) i = kicker >= 0 && run < 0.5 ? kicker : e0 > e1 ? 0 : 1;
      if (feet[i].t < 1) i ^= 1;
      const f = feet[i], other = feet[i ^ 1];
      // The replacing foot follows close on the kick.
      const share = kicker < 0 ? 0.5 : lerp(i === kicker ? 1 - pair : pair, 0.5, run);
      const gap = Math.max(0.1, st.cycle * share);
      // One foot stays down unless the body outruns it.
      const clear = other.t > lerp(0.9, 0.5, sat((sp - 1.2) / 2.5));
      if (f.t >= 1) {
        const g = home(f, base[0], base[1], yaw, o);
        // How far behind its home this foot has been left.
        const behind = (g[0] - f.at[0]) * ux + (g[1] - f.at[1]) * uy;
        const half = (sp * stance) / 2, e = i ? e1 : e0;
        const held = o.plant === f.S.sg && sp < 1.2 && e < 0.3 * k;
        const due = clear && st.since >= gap && (behind > half * 0.6 || e > 0.16 * k || f.rest > stance * 1.6);
        const late = (e > Math.max(0.34 * k, half + 0.1 * k) && other.t > 0.3) || e > 0.55 * k;
        if (!held && ((due && f.rest > 0.05) || (late && f.rest > 0.03))) {
          f.bias[0] = f.bias[1] = 0;
          lift0(f, base, vel, yaw, st.dur, lift * lerp(1, 2.2, run) * (0.9 + R() * 0.2), o);
        } else if (other.t >= 1 && f.rest > 0.05) {
          const e2 = i ? e0 : e1;
          if (e2 > 0.36 * k && e2 > e + 0.1 && o.plant !== other.S.sg) lift0(other, base, vel, yaw, st.dur, lift, o);
        }
      }
    } else {
      st.stance = 0.3;
      if (st.burst <= 0 && (st.wait -= DT) <= 0) st.burst = 2 + Math.floor(R() * 2);
      const busy = feet[0].t < 0.85 || feet[1].t < 0.85;
      if (!busy) {
        let i = st.last ^ 1;
        if (feet[i].t < 1 || (i ? e0 - e1 : e1 - e0) > 0.12) i ^= 1;
        if (o.plant === feet[i].S.sg && (i ? e1 : e0) < 0.3 * k) i ^= 1;
        const f = feet[i], e = i ? e1 : e0;
        const need = e > (st.burst > 0 ? 0.08 : 0.17) * k;
        const chop = st.burst > 0 && f.rest > 0.06 && !o.plant;
        if (f.t >= 1 && f.rest > 0.05 && (need || chop)) {
          if (chop && !need) { f.bias[0] = (f.bias[0] > 0 ? -1 : 1) * (0.02 + R() * 0.04) * k; f.bias[1] = (f.bias[1] > 0 ? -1 : 1) * (0.01 + R() * 0.025) * k; }
          else f.bias[0] = f.bias[1] = 0;
          lift0(f, base, vel, yaw, clamp(0.21 * tempo * (0.92 + R() * 0.16), 0.19, 0.28), lift * (chop && !need ? 0.7 : 0.9), o);
          if (--st.burst <= 0) { st.burst = 0; st.wait = (0.35 + R() * 0.6) * rest; }
        }
      }
    }

    st.load = 0; st.swing = 0;
    for (const f of feet) {
      let g = f.at, arc = 0;
      if (f.t < 1) {
        f.t = Math.min(1, f.t + DT / f.dur);
        const want = land(f, base, vel, yaw, f.dur * (1 - f.t), o);
        const far = clampLen([want[0] - f.from[0], want[1] - f.from[1], 0], 1.9 * k), adj = 0.2 * (1 - f.t);
        f.to = [lerp(f.to[0], f.from[0] + far[0], adj), lerp(f.to[1], f.from[1] + far[1], adj), floor];
        const s = Math.sin(Math.PI * f.t);
        arc = s * s;
        // Off the ground before it travels, and over its spot before it lands.
        const e = smooth((f.t - 0.08) / 0.84), up = smooth(f.t / 0.28) * (1 - smooth((f.t - 0.66) / 0.34));
        st.load -= f.S.sg * s; st.swing = Math.max(st.swing, arc);
        g = [lerp(f.from[0], f.to[0], e), lerp(f.from[1], f.to[1], e), floor + f.lift * up + f.z0 * (1 - e)];
        f.yaw = lerpA(f.fy, turnOf(f, yaw), e);
        if (f.t >= 1) { f.at = f.to; f.z0 = 0; g = f.at; f.rest = 0; st.landed = f.S.i; }
      } else {
        f.rest += DT;
        if (f.z0 > 1e-3) { f.z0 *= 0.8; g = [g[0], g[1], floor + f.z0]; }
      }
      // Only a body thrown far off its feet drags one.
      const lim = 0.95 * k, off = hypot2(g[0] - base[0], g[1] - base[1]);
      if (off > lim) {
        g = [base[0] + ((g[0] - base[0]) * lim) / off, base[1] + ((g[1] - base[1]) * lim) / off, g[2]];
        if (f.t >= 1) f.at = [g[0], g[1], floor];
      }
      const behind = (base[0] - g[0]) * Math.cos(f.yaw) + (base[1] - g[1]) * Math.sin(f.yaw);
      const target = clamp(0.14 + (behind - 0.08) * 1.4, 0.04, 0.7) + (o.heel || 0) + (0.22 + 0.2 * run) * arc;
      f.pv += ((target - f.pitch) * 400 - f.pv * 40) * DT; f.pitch += f.pv * DT;
      const out = f.out;
      out.at = footOn(k, g, f.yaw, f.pitch); out.yaw = f.yaw; out.pitch = f.pitch; out.planted = f.t >= 1; out.g = g;
    }
    const a = shown[0].g, b = shown[1].g;
    st.split = (a[0] - b[0]) * Math.cos(yaw) + (a[1] - b[1]) * Math.sin(yaw);
    return shown;
  };
  st.spots = () => feet.map((f) => (f.t < 1 ? f.to : f.at));
  return st;
}
