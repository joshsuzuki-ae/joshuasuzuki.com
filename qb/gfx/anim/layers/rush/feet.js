// The feet of a blocker in pass protection. Moving, he keeps a steady
// beat: the foot on the side he travels toward kicks out and the other
// posts after it, so the base opens and closes without ever narrowing or
// crossing. Standing, he resets a foot that has strayed and keeps his
// weight alive with small steps. A foot on the ground stays where it landed.
//
// Same ground frame as pairs/rig.js: yards, z up, one step of 1/60 s.
import { BONES, SIDES, upright, solveLimb } from "../../pairs/rig.js";
import { clamp, lerp, sat, smooth, wrap, lerpA, qa, qm, qrot, clampLen, norm, mix, slerp, sub, add, mul, madd, len, cross, reject, qbetween } from "../../pairs/math.js";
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
// keep    0..1: how much the front foot stays in front on the move
// apart   the least the feet come apart across him on the move
export function createFeet(P, R, { width = 0.36, stagger = 0.1, lead = 1, beat = 0.46, stride = 0.5, lift = 0.08, pair = 0.42, splay = 0.22, open = 0.15, rest = 1, keep = 0.5, apart = 0.4 } = {}) {
  const k = P.k, floor = 0.03 * k;
  const feet = SIDES.map((S) => ({ S, at: [0, 0, floor], from: [0, 0, floor], to: [0, 0, floor], yaw: 0, fy: 0, t: 1, dur: 0.22, lift, pitch: 0.2, pv: 0, rest: 0.2, z0: 0, bias: [0, 0], hold: 0.2, out: { at: [0, 0, 0], yaw: 0, pitch: 0, flat: true, planted: true, g: null, soft: 0.03, limit: 1.5, pole: null } }));
  const st = { feet, last: lead > 0 ? 1 : 0, since: 1, burst: 0, wait: 0.2 + R() * 0.4, landed: -1, load: 0, swing: 0, going: false, spread: 0, split: 0, cycle: beat, stance: beat / 2, dur: beat / 2,
    kicker: lead > 0 ? 1 : 0, stag: stagger, rhythm: 0, pulse: 0, fresh: true, air: -1, share: pair, age: 9, w0: width, spun: 0, yaw: 0 };
  const shown = feet.map((f) => f.out);

  let running = 0;
  // Taken over from another pose, he widens into his base over his first steps.
  const grown = () => smooth(st.age / 0.6);
  const turnOf = (f, yaw) => yaw + f.S.sg * lerp(splay + (f.S.sg === lead ? 0 : open), 0.08, running) * lerp(0.5, 1, grown());
  function home(f, bx, by, yaw, o) {
    const c = Math.cos(yaw), s = Math.sin(yaw), run = o.run || 0;
    const u = (0.1 - (o.back || 0) + f.S.sg * lead * st.stag * (1 - run)) * k + f.bias[0];
    const v = (lerp(lerp(st.w0, width, grown()) * (o.wide ?? 1), 0.15, run) * k + f.bias[1] + st.spread) * f.S.sg;
    return [bx + c * u - s * v, by + s * u + c * v, floor];
  }

  // `was`: the pose a step before `enter`, to tell which foot is stepping.
  st.init = (enter, base, yaw, was = null) => {
    const rise = [0, 0];
    st.yaw = yaw;
    if (enter) {
      const a = enter.p[feet[0].S.ball], b = enter.p[feet[1].S.ball];
      const across = (-(a[0] - b[0]) * Math.sin(yaw) + (a[1] - b[1]) * Math.cos(yaw)) * feet[0].S.sg;
      st.w0 = clamp(across / 2 / k + 0.06, Math.min(width, 0.27), width); st.age = 0;
    }
    for (const f of feet) {
      const h = home(f, base[0], base[1], yaw, { back: 0.08 });
      f.yaw = turnOf(f, yaw);
      if (enter) {
        const b = enter.p[f.S.ball], a = enter.p[f.S.foot], d = clampLen([b[0] - h[0], b[1] - h[1], 0], 0.45);
        f.at = [h[0] + d[0], h[1] + d[1], floor]; f.z0 = Math.max(0, Math.min(0.3, b[2] - floor));
        rise[f.S.i] = f.z0 * 4 + Math.max(0, a[2] - b[2] - 0.12 * k) * 2;
        if (was) { const q = was.p[f.S.ball]; rise[f.S.i] += hypot2(b[0] - q[0], b[1] - q[1]) / DT * 0.3; }
      } else f.at = h;
    }
    if (Math.abs(rise[0] - rise[1]) > 0.15) st.air = rise[0] > rise[1] ? 0 : 1;
  };
  st.kick = (n) => { st.burst = Math.max(st.burst, n); st.wait = 0; };

  // Where a foot leaving now, or `tt` from landing, comes down.
  function land(f, base, vel, yaw, tt, o) {
    const ahead = tt + f.hold / 2;
    const cx = base[0] + vel[0] * tt, cy = base[1] + vel[1] * tt;
    const g = home(f, base[0] + vel[0] * ahead, base[1] + vel[1] * ahead, yaw, o);
    const c = Math.cos(yaw), s = Math.sin(yaw), rx = g[0] - cx, ry = g[1] - cy, run = o.run || 0;
    const far = (0.44 + 0.16 * run * (1 - 0.5 * (o.hurry || 0)) + 0.1 * run * sat((hypot2(vel[0], vel[1]) - 4) / 3)) * k, most = (lerp(st.w0, width, grown()) + 0.13) * k;
    let u = clamp(rx * c + ry * s, -far, far + 0.08 * k);
    let v = clamp((-rx * s + ry * c) * f.S.sg, lerp(0.18, 0.08, run) * k, most);
    // The trailing foot comes down short of the one ahead of it.
    const o2 = feet[f.S.i ^ 1], q = o2.t < 1 ? o2.to : o2.at;
    const ov = (-(q[0] - cx) * s + (q[1] - cy) * c) * f.S.sg;
    v = Math.max(v, Math.min(ov + lerp(apart * lerp(0.7, 1, grown()), 0.12, run) * k, most));
    // And the post foot comes down ahead of the kicking one.
    if (keep > 0 && run < 0.5 && f.S.sg === lead && st.going) {
      const ou = (q[0] - cx) * c + (q[1] - cy) * s;
      u = Math.min(far + 0.1 * k, Math.max(u, lerp(u, ou + 0.04 * k, keep)));
    }
    // Nor further out on a slant than his leg reaches.
    const rim = (0.6 + 0.2 * run) * k, rr = hypot2(u, v);
    if (rr > rim) { u *= rim / rr; v *= rim / rr; }
    let x = cx + c * u - s * v * f.S.sg, y = cy + s * u + c * v * f.S.sg;
    if (o.others) for (const n of o.others) {
      const dx = x - n[0], dy = y - n[1], d = hypot2(dx, dy);
      if (d < n[2] && d > 1e-4) { const push = Math.min(n[2] - d, 0.1); x += (dx / d) * push; y += (dy / d) * push; }
    }
    return [x, y, floor];
  }

  let longest = 1.9;
  function lift0(f, base, vel, yaw, dur, up, o, hold) {
    f.from = [f.at[0], f.at[1], floor]; f.fy = f.yaw; f.t = 0; f.hold = hold;
    const g = land(f, base, vel, yaw, dur, o), d = clampLen([g[0] - f.at[0], g[1] - f.at[1], 0], longest * k);
    f.to = [f.at[0] + d[0], f.at[1] + d[1], floor];
    const len = hypot2(d[0], d[1]);
    // Long enough that no step jerks.
    const quick = Math.max(running, o.hurry || 0);
    f.dur = Math.max(dur, Math.min(0.34 - 0.08 * (o.hurry || 0), 0.12 + len * lerp(0.12, 0.07, quick) + 0.05 * (1 - grown()) * (1 - (o.hurry || 0))));
    f.lift = Math.max(0.06 * k, up * k * (0.9 + 0.4 * sat(len / 0.8)));
    st.last = f.S.i; st.since = 0;
  }

  // o: { back, wide, stag, heel, others, run (0..1), plant (side held down), tempo,
  //      hurry (0..1: quicker steps that keep the feet under a body closing on a man) }
  st.update = (base, vel, yaw, o) => {
    const sp = hypot2(vel[0], vel[1]), run = o.run || 0, tempo = o.tempo || 1, hurry = o.hurry || 0;
    const c = Math.cos(yaw), s = Math.sin(yaw);
    st.landed = -1; st.since += DT; running = run; st.age += DT;
    st.spun += (wrap(yaw - st.yaw) / DT - st.spun) * 0.2; st.yaw = yaw;
    longest = lerp(Math.max(0.8, sp * 0.5 + 0.3), 3.4, run);
    // A foot lands facing where he will be facing.
    const face = yaw + clamp(st.spun * 0.15, -0.5, 0.5);
    const went = st.going;
    st.going = st.going ? sp > 0.35 : sp > 0.6;

    // The beat: quicker and with less time on the ground as he speeds up.
    // Going sideways the steps are shorter, so the feet stay apart.
    const vf = vel[0] * c + vel[1] * s, vl = -vel[0] * s + vel[1] * c;
    const side = sp > 0.1 ? Math.abs(vl) / sp : 0;
    const reach = lerp(stride * lerp(1, 0.6, side) * (1 - 0.3 * sat(Math.abs(st.spun) / 3)), 0.8, run) * k;
    const cyc = clamp(lerp(beat, beat * 0.8, sat((sp - 1) / 3)) * tempo, 0.32 - 0.06 * hurry, 0.6);
    const stance = clamp(Math.min(cyc * lerp(0.55, 0.32, sat((sp - 1) / 3)), reach / Math.max(sp, 0.3)), 0.1, 0.4);
    st.stance = stance;
    st.dur = clamp(Math.max(cyc - stance, 0.12 + sp * cyc * lerp(0.11, 0.07, run)), 0.19 - 0.03 * hurry, 0.32 - 0.08 * hurry);
    st.cycle = st.dur + stance;
    const share = lerp(pair, 0.5, run);
    st.share = share;
    // How far the base closes as the second foot comes down.
    const close = st.going ? Math.min(sp * stance, sp * st.cycle * share) : 0;
    const spread = Math.min(0.04 * k, close * side * 0.2) * (1 - run);
    st.spread += (spread - st.spread) * (st.fresh ? 1 : 0.1);
    const back = sp > 0.1 ? sat(-vf / sp) : 0;
    const stag = stagger * (o.stag ?? 1) + (keep * Math.min(0.1, (close * back * 0.3) / k));
    st.stag += (stag - st.stag) * (st.fresh ? 1 : 0.08);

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
      if (Math.abs(fore) > 0.06 || !went) st.kicker = fore > 0 ? 0 : 1;
      const kicker = st.kicker;
      const behind = (f) => { const g = home(f, base[0], base[1], yaw, o); return (g[0] - f.at[0]) * ux + (g[1] - f.at[1]) * uy; };
      let i = st.last ^ 1;
      const start = st.since > st.cycle * 1.2;
      if (start) {
        i = kicker;
        if (st.air >= 0) i = st.air;
        else if (run > 0.5 || behind(feet[i ^ 1]) > behind(feet[i]) + 0.2 * k) i = behind(feet[0]) > behind(feet[1]) ? 0 : 1;
      }
      st.air = -1;
      if (feet[i].t < 1) i ^= 1;
      // A foot left stranded out of turn goes first.
      else if (feet[i ^ 1].t >= 1 && !start && (i ? e0 - e1 : e1 - e0) > 0.22 * k && feet[i ^ 1].rest > 0.08) i ^= 1;
      const f = feet[i], other = feet[i ^ 1];
      // The posting foot follows close on the kick.
      const gap = Math.max(0.1, st.cycle * (i === kicker ? 1 - share : share));
      if (f.t >= 1) {
        const half = (sp * stance) / 2, e = i ? e1 : e0, bh = behind(f);
        const held = o.plant === f.S.sg && sp < 1.2 && e < 0.3 * k;
        // Slow, one foot stays down; quicker, the beat carries him.
        const clear = other.t > lerp(0.85, 0.3, sat((sp - 0.8) / 1.4));
        const due = clear && st.since >= gap && (sp > 1.2 || bh > half * 0.6 || e > 0.16 * k || f.rest > stance * 1.6);
        const out = hypot2(f.at[0] - base[0], f.at[1] - base[1]);
        const late = (bh > half + (0.14 - 0.06 * hurry) * k && other.t > 0.2) || e > (0.4 - 0.12 * hurry) * k || (out > (0.74 - 0.14 * hurry) * k && run < 0.5 + hurry && bh > -0.05);
        if (!held && ((due && f.rest > 0.05) || (late && f.rest > 0.03))) {
          f.bias[0] = f.bias[1] = 0;
          // The kick is the bigger step; the post skims after it.
          const big = lerp(i === kicker ? 1.25 : 0.85, 1, run);
          lift0(f, base, vel, face, st.dur, lift * lerp(1, 2.1, run) * big * (0.95 + R() * 0.1), o, stance);
        } else if (other.t >= 1 && f.rest > 0.05) {
          const e2 = i ? e0 : e1;
          if (e2 > 0.36 * k && e2 > e + 0.1 && o.plant !== other.S.sg) lift0(other, base, vel, yaw, st.dur, lift, o, stance);
        }
      }
    } else {
      st.stance = 0.3; st.air = -1;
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
          lift0(f, base, vel, yaw, clamp(0.21 * tempo * (0.92 + R() * 0.16), 0.19, 0.28), lift * (chop && !need ? 0.7 : 0.9), o, 0.3);
          if (--st.burst <= 0) { st.burst = 0; st.wait = (0.35 + R() * 0.6) * rest; }
        }
      }
    }
    st.fresh = false;

    st.load = 0; st.swing = 0;
    for (const f of feet) {
      let g = f.at, arc = 0;
      if (f.t < 1) {
        f.t = Math.min(1, f.t + DT / f.dur);
        const want = land(f, base, vel, face, f.dur * (1 - f.t), o);
        const far = clampLen([want[0] - f.from[0], want[1] - f.from[1], 0], longest * k), adj = 0.2 * (1 - f.t);
        f.to = [lerp(f.to[0], f.from[0] + far[0], adj), lerp(f.to[1], f.from[1] + far[1], adj), floor];
        const sn = Math.sin(Math.PI * f.t);
        arc = sn * sn;
        // Off the ground before it travels, and over its spot before it lands.
        const e = smooth((f.t - 0.08) / 0.84), up = smooth(f.t / 0.28) * (1 - smooth((f.t - 0.66) / 0.34));
        st.load -= f.S.sg * sn; st.swing = Math.max(st.swing, arc);
        g = [lerp(f.from[0], f.to[0], e), lerp(f.from[1], f.to[1], e), floor + f.lift * up + f.z0 * (1 - e)];
        f.yaw = lerpA(f.fy, turnOf(f, yaw), e);
        if (f.t >= 1) { f.at = f.to; f.z0 = 0; g = f.at; f.rest = 0; st.landed = f.S.i; }
      } else {
        f.rest += DT;
        if (f.z0 > 1e-3) { f.z0 *= 0.8; g = [g[0], g[1], floor + f.z0]; }
      }
      // Only a body thrown far off its feet drags one.
      const lim = lerp(0.9, 1.0, run) * k, off = hypot2(g[0] - base[0], g[1] - base[1]);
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
    st.split = (a[0] - b[0]) * c + (a[1] - b[1]) * s;
    // Where he is in the beat: +1 as the left foot reaches the end of its
    // step, -1 as the right does. `pulse` peaks as either comes down.
    const f = feet[st.last], o2 = feet[st.last ^ 1];
    const next = st.cycle * (st.last === st.kicker ? share : 1 - share);
    st.rhythm = st.going ? -f.S.sg * Math.cos(Math.PI * sat(st.since / Math.max(0.1, next))) : 0;
    const near = (q) => (q.t < 1 ? smooth((q.t - 0.6) / 0.4) : 1 - smooth(q.rest / 0.16));
    st.pulse = Math.max(near(f), near(o2));
    return shown;
  };
  st.spots = () => feet.map((f) => (f.t < 1 ? f.to : f.at));
  return st;
}

// Keeps the feet of a pose eased into a set above the turf. `T` is the
// pose it eases toward; neither goes lower than that one or the turf.
export function keepUp(P, T) {
  const k = P.k;
  for (const S of SIDES) {
    const a = P.p[S.foot], b = P.p[S.ball];
    const up = Math.max(Math.min(0.075 * k, T.p[S.foot][2]) - a[2], Math.min(0.02 * k, T.p[S.ball][2]) - b[2]);
    if (!(up > 1e-4)) continue;
    const o = P.p[S.leg.a], m = P.p[S.leg.b];
    const pole = norm([m[0] - (o[0] + a[0]) / 2, m[1] - (o[1] + a[1]) / 2, m[2] - (o[2] + a[2]) / 2], [Math.cos(P.yaw), Math.sin(P.yaw), 0]);
    solveLimb(P, S.leg, [a[0], a[1], a[2] + up], pole, 0);
    P.place(S.ball);
  }
  return P;
}

// Moves a leg's ankle to `to` by swinging its bones from where they are,
// so that a leg left in place stays as it was.
function swingLeg(P, L, to) {
  const o = P.p[L.a], m0 = P.p[L.b], e0 = P.p[L.c], u = sub(m0, o), l = sub(e0, m0), A = len(u), C = len(l);
  const d = sub(to, o), raw = len(d), was = len(sub(e0, o));
  if (raw < 1e-4 || A < 1e-4 || C < 1e-4 || len(sub(to, e0)) < 1e-5) return;
  const n = mul(d, 1 / raw), n0 = norm(sub(e0, o), n), max = A + C - 1e-4, high = Math.max(was, max - 0.02 * P.k);
  let r = Math.max(raw, Math.min(was, (A + C) * 0.45));
  if (r > high) r = high + (Math.max(high, max) - high) * (1 - Math.exp(-(r - high) / Math.max(1e-5, max - high)));
  r = Math.min(r, Math.max(max, was));
  const bend = norm(madd(reject(u, n0), cross(n0, qrot(P.q[L.a], L.H)), 0.03));
  const x = (A * A - C * C + r * r) / (2 * r), h = Math.sqrt(Math.max(0, A * A - x * x));
  const m = madd(madd(o, n, x), norm(reject(qrot(qbetween(n0, n), bend), n), bend), h), e = madd(o, n, r);
  const u0 = mul(u, 1 / A), l0 = mul(l, 1 / C);
  P.q[L.a] = qm(qbetween(u0, norm(sub(m, o), u0)), P.q[L.a]);
  P.q[L.b] = qm(qbetween(l0, norm(sub(e, m), l0)), P.q[L.b]);
  P.p[L.b] = m; P.p[L.c] = e;
}

// Leaving his set, a blocker whose feet stand off where his own pose has
// them steps over one foot at a time, the one further off or already up
// first. Each is held where it stood until its turn. Null when neither
// has far to go.
export function stepOut(from, to, dur) {
  const k = from.k, gap = SIDES.map((S) => hypot2(from.p[S.ball][0] - to.p[S.ball][0], from.p[S.ball][1] - to.p[S.ball][1]));
  if (Math.max(gap[0], gap[1]) < 0.15 * k) return null;
  const high = from.p[SIDES[0].ball][2] - from.p[SIDES[1].ball][2];
  const lead = Math.abs(high) > 0.04 * k ? (high > 0 ? 0 : 1) : gap[0] >= gap[1] ? 0 : 1;
  const feet = SIDES.map((S) => ({ S, b: from.p[S.ball].slice(), q: from.q[S.foot].slice(), qb: from.q[S.ball].slice(),
    t0: S.i === lead ? 0 : dur * 0.3, len: dur * 0.42, lift: (0.06 + 0.06 * sat(gap[S.i] / (0.6 * k))) * k }));
  let t = 0, held = 1;
  // `P`: the eased pose, changed in place. `U`: the pose underneath.
  // `off` lets go of the steps, as when he sets off running.
  return (P, U, off = false) => {
    t += DT;
    if (off || held < 1) held = Math.max(0, held - DT / 0.15);
    if (held <= 0) return P;
    const w = smooth(t / 0.05) * smooth(held);
    for (const f of feet) {
      const S = f.S, u = sat((t - f.t0) / f.len), e = smooth((u - 0.12) / 0.76);
      const up = smooth(u / 0.3) * (1 - smooth((u - 0.68) / 0.32));
      const Z = U.p[S.ball];
      // Carried by the ball of the foot, so that turning it drags nothing.
      const q = slerp(f.q, U.q[S.foot], e), o = BONES[S.ball].at, d = qrot(q, [o[0] * k, o[1] * k, o[2] * k]);
      const g = u >= 1 ? U.p[S.foot] : [lerp(f.b[0], Z[0], e) - d[0], lerp(f.b[1], Z[1], e) - d[1], lerp(f.b[2], Z[2], e) + f.lift * up - d[2]];
      swingLeg(P, S.leg, mix(P.p[S.foot], g, w));
      P.q[S.foot] = slerp(P.q[S.foot], q, w); P.q[S.ball] = slerp(P.q[S.ball], slerp(f.qb, U.q[S.ball], e), w);
      P.place(S.ball);
    }
    return P;
  };
}
