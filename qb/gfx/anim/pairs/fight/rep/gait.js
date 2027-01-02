// Feet of a man in a travelling block. While the pair moves he steps
// without pause, one foot after the other, each landing half a stance
// ahead of where his hips will be. Standing, he resets a foot that has
// strayed and now and then chops in place.
import { SIDES } from "../../rig.js";
import { clamp, lerp, sat, smooth, wrap, lerpA } from "../../math.js";
import { footOn } from "../steps.js";
import { hypot2 } from "../../../../../js/gameday/hypot.js";

const DT = 1 / 60;

// width, stagger   half the base and half the split, in rest units
// lead             +1 left foot forward
// stride           scales how long a foot stays down
// lift             height of a step
export function createGait(P, R, { width = 0.22, stagger = 0.14, lead = 1, stride = 1, lift = 0.07, splay = 0.14, chop = 1 } = {}) {
  const k = P.k, floor = 0.03 * k;
  const feet = SIDES.map((S) => ({ S, x: 0, y: 0, z: 0, fx: 0, fy: 0, fz: 0, tx: 0, ty: 0, yaw: 0, y0: 0, t: 1, dur: 0.24, lift, pitch: 0.15, pv: 0, down: 0, bx: 0, by: 0, err: 0, along: 0,
    out: { at: [0, 0, 0], yaw: 0, pitch: 0, flat: true, planted: true, soft: 0.03, limit: 1.5, pole: null } }));
  const outs = feet.map((f) => f.out), spots = [[0, 0], [0, 0]];
  const st = { feet, last: lead > 0 ? 0 : 1, landed: -1, load: 0, bob: 0, swing: [0, 0], since: 1, chops: 0, idle: 0.3 + R() * 0.4, lead };
  const H = [0, 0];
  let fx = 1, fy = 0, ux = 0, uy = 0, sp = 0, stance = 0.3, swingT = 0.24, go = 0, cross = 0, split = stagger;

  // Where the ball of foot f belongs under hips at (x, y).
  function home(f, x, y, o) {
    const u = (0.08 - o.back + f.S.sg * st.lead * split) * k + f.bx;
    const v = (width * o.wide * lerp(1, 0.95, go * (1 - cross)) * k + f.by) * f.S.sg;
    H[0] = x + fx * u - fy * v; H[1] = y + fy * u + fx * v;
    return H;
  }

  function land(f, x, y, vx, vy, tt, o) {
    const cx = x + vx * tt, cy = y + vy * tt, h = stance * 0.5;
    home(f, cx + vx * h, cy + vy * h, o);
    let rx = H[0] - cx, ry = H[1] - cy;
    let u = rx * fx + ry * fy, v = (-rx * fy + ry * fx) * f.S.sg;
    // Held close while they fight in place; a full stride when running.
    const run = sat((sp - (o.free ? 1.5 : 2.6)) / 1.5);
    u = clamp(u, -lerp(0.42, 0.6, run) * k, lerp(0.45, 0.55, run) * k);
    v = clamp(v, lerp(lerp(0.8, 0.6, go) * width, 0.08, run) * k, (width + lerp(0.03 + 0.04 * cross, 0.1 + 0.1 * cross, run)) * k);
    let gx = cx + fx * u - fy * v * f.S.sg, gy = cy + fy * u + fx * v * f.S.sg;
    const O = o.others;
    if (O) for (let i = 0; i < O.length; i++) {
      const n = O[i], dx = gx - n[0], dy = gy - n[1], d = hypot2(dx, dy);
      if (d < n[2] && d > 1e-4) { const p = Math.min(n[2] - d, 0.15); gx += (dx / d) * p; gy += (dy / d) * p; }
    }
    // Never pushed across under the other hip.
    const across = (-(gx - cx) * fy + (gy - cy) * fx) * f.S.sg, least = lerp(0.65, 0.3, run) * width * k;
    if (across < least) { gx -= fy * (least - across) * f.S.sg; gy += fx * (least - across) * f.S.sg; }
    // No single step longer than the legs allow.
    const sx = gx - f.fx, sy = gy - f.fy, l = hypot2(sx, sy), most = (0.8 + 0.9 * go + 0.6 * sat((sp - 3) / 3)) * k;
    if (l > most) { gx = f.fx + (sx / l) * most; gy = f.fy + (sy / l) * most; }
    H[0] = gx; H[1] = gy;
    return H;
  }

  st.init = (enter, base, yaw, back = 0.12) => {
    fx = Math.cos(yaw); fy = Math.sin(yaw);
    const o = { back, wide: 1 };
    for (const f of feet) {
      home(f, base[0], base[1], o);
      f.x = H[0]; f.y = H[1]; f.yaw = yaw + f.S.sg * splay;
      if (enter) {
        const b = enter.p[f.S.ball];
        let dx = b[0] - f.x, dy = b[1] - f.y;
        const l = hypot2(dx, dy), m = 0.4;
        if (l > m) { dx *= m / l; dy *= m / l; }
        f.x += dx; f.y += dy; f.z = clamp(b[2] - floor, 0, 0.3);
      }
    }
  };
  // Which foot is in front, read off an entry pose.
  st.leadOf = (enter, yaw) => {
    if (!enter) return 0;
    const a = enter.p[SIDES[0].ball], b = enter.p[SIDES[1].ball], d = (a[0] - b[0]) * Math.cos(yaw) + (a[1] - b[1]) * Math.sin(yaw);
    return Math.abs(d) > 0.12 ? Math.sign(d) : 0;
  };
  st.kick = (n) => { st.chops = Math.max(st.chops, n); };

  function lift1(i, x, y, vx, vy, o, chopping) {
    const f = feet[i];
    if (chopping) { f.bx = (f.bx > 0 ? -1 : 1) * (0.04 + R() * 0.06) * k; f.by = (f.by > 0 ? -1 : 1) * (0.02 + R() * 0.03) * k; }
    else if (go > 0.3 || o.free) { f.bx *= 0.5; f.by *= 0.5; }
    f.fx = f.x; f.fy = f.y; f.fz = f.z; f.y0 = f.yaw; f.t = 0;
    f.dur = swingT * (0.95 + R() * 0.1);
    land(f, x, y, vx, vy, f.dur, o);
    f.tx = H[0]; f.ty = H[1];
    const l = hypot2(f.tx - f.x, f.ty - f.y);
    // Long steps need time, or they jerk.
    f.dur = Math.max(f.dur, Math.min(0.3, 0.1 + l * lerp(0.16, 0.08, go)));
    f.lift = lift * (0.85 + R() * 0.3) * k * (0.8 + 0.5 * sat(l / 0.8) + 0.5 * go + 0.8 * sat((sp - 3.5) / 3));
    st.last = i; st.since = 0;
    if (chopping) st.chops--;
  }

  // o: { back, wide, heel, others, free, tempo, split }
  st.update = (base, vel, yaw, o) => {
    const x = base[0], y = base[1], vx = vel[0], vy = vel[1];
    fx = Math.cos(yaw); fy = Math.sin(yaw);
    sp = hypot2(vx, vy); ux = sp > 1e-3 ? vx / sp : 0; uy = sp > 1e-3 ? vy / sp : 0;
    const tempo = (o.tempo || 1) * stride;
    go += (sat((sp - 0.5) / 2.2) - go) * 0.12;
    const side = sp > 0.3 ? Math.abs(-ux * fy + uy * fx) : 0;
    cross += (sat((side - 0.5) / 0.35) * sat(sp / 1) - cross) * 0.1;
    // Travelling, the split gives way to an even stride.
    split += ((o.split ?? stagger) * lerp(1, 0.55, go) - split) * 0.08;
    // A full cycle of one foot: shorter as he goes faster, and never so
    // long that the planted foot is left out of reach.
    const cycle = clamp(lerp(0.56, 0.44, sat((sp - 0.6) / 2.4)) * tempo, 0.38, 0.75);
    const duty = lerp(0.56, 0.42, sat((sp - 0.8) / 2.4));
    stance = Math.min(cycle * duty, ((lerp(lerp(0.6, 0.38, cross), lerp(0.72, 0.42, cross), sat((sp - 2.6) / 1.5)) + 0.1 * sat((sp - 3) / 2)) * k) / Math.max(sp, 0.3));
    swingT = clamp(cycle * (1 - duty), 0.18, 0.28);
    const gapT = Math.max(0.1, (stance + swingT) / 2);
    st.landed = -1; st.since += DT;

    for (const f of feet) {
      if (f.t < 1) { f.err = -1; f.along = 0; continue; }
      home(f, x, y, o);
      const dx = H[0] - f.x, dy = H[1] - f.y;
      f.along = dx * ux + dy * uy;
      f.err = hypot2(dx, dy) + Math.abs(wrap(yaw + f.S.sg * splay - f.yaw)) * 0.15;
    }
    const travelling = sp > 0.45;
    let i = st.last ^ 1;
    const A = feet[i], B = feet[i ^ 1];
    if (travelling) {
      const half = (sp * stance) / 2;
      if (A.t < 1) i ^= 1;
      else if (B.t >= 1 && (B.along > A.along + 0.15 || (cross > 0.5 && st.since > 0.4 && B.S.sg * (-ux * fy + uy * fx) > 0 && B.along > A.along - 0.1))) i ^= 1;
      const f = feet[i], g = feet[i ^ 1];
      if (f.t >= 1) {
        const due = f.along > half * 0.7 || f.err > half + 0.14 * k || (st.since > gapT * 1.3 && f.along > -half * 0.2);
        const clear = st.since >= gapT * 0.8 && (g.t >= 1 || g.t > lerp(0.95, 0.6, go) || sp > 3.2 && g.t > 0.35);
        const urgent = f.err > 0.36 * k && (g.t > 0.7 || (f.err > 0.6 * k && g.t > 0.3));
        if ((due && clear && f.down > 0.05) || urgent) lift1(i, x, y, vx, vy, o, false);
      }
      st.chops = 0; st.idle = 0.25;
    } else {
      if (A.t >= 1 && B.t >= 1) {
        if (B.err > A.err + 0.12) i ^= 1;
        const f = feet[i];
        if ((st.idle -= DT) <= 0) { st.chops = Math.max(st.chops, 1 + Math.floor(R() * 2.5 * chop)); st.idle = (0.25 + R() * 0.45) / chop; }
        if (f.err > (o.free ? 0.1 : 0.14) * k) lift1(i, x, y, vx, vy, o, false);
        else if (st.chops > 0 && !o.free && f.down > 0.06 && feet[i ^ 1].down > 0.05) lift1(i, x, y, vx, vy, o, true);
      }
    }

    st.load = 0; st.bob = 0;
    for (const f of feet) {
      let gx = f.x, gy = f.y, gz = f.z, arc = 0;
      if (f.t < 1) {
        f.t = Math.min(1, f.t + DT / f.dur);
        land(f, x, y, vx, vy, f.dur * (1 - f.t), o);
        const adj = 0.25 * (1 - f.t);
        f.tx += (H[0] - f.tx) * adj; f.ty += (H[1] - f.ty) * adj;
        const s = Math.sin(Math.PI * f.t);
        arc = s * s;
        const e = smooth((f.t - 0.08) / 0.82);
        const up = smooth(f.t / 0.25) * (1 - smooth((f.t - 0.68) / 0.32));
        gx = lerp(f.fx, f.tx, e); gy = lerp(f.fy, f.ty, e); gz = f.lift * up + f.fz * (1 - e);
        f.yaw = lerpA(f.y0, yaw + f.S.sg * splay * (1 - 0.6 * go), e);
        st.load -= f.S.sg * s; st.bob = Math.max(st.bob, arc);
        st.swing[f.S.i] = e * 2 - 1;
        if (f.t >= 1) { f.x = gx = f.tx; f.y = gy = f.ty; f.z = gz = 0; f.down = 0; st.landed = f.S.i; }
      } else {
        f.down += DT;
        if (f.z > 0) gz = f.z = f.z > 0.002 ? f.z * 0.8 : 0;
        // How far through its stance: +1 just landed, -1 about to leave.
        home(f, x, y, o);
        const ahead = ((f.x - H[0]) * ux + (f.y - H[1]) * uy) / Math.max(0.12, (sp * stance) / 2);
        st.swing[f.S.i] += (clamp(ahead, -1, 1) * go - st.swing[f.S.i]) * 0.3;
      }
      // Only a foot far out of reach is dragged.
      const ox = gx - x, oy = gy - y, ol = hypot2(ox, oy), lim = 0.95 * k;
      if (ol > lim) { gx = x + (ox / ol) * lim; gy = y + (oy / ol) * lim; if (f.t >= 1) { f.x = gx; f.y = gy; } }
      const behind = -(ox * Math.cos(f.yaw) + oy * Math.sin(f.yaw));
      const target = clamp(0.1 + (behind - 0.1) * 1.4, 0.03, 0.75) + (o.heel || 0) + 0.3 * arc;
      f.pv += ((target - f.pitch) * 450 - f.pv * 42) * DT; f.pitch += f.pv * DT;
      const q = f.out;
      G[0] = gx; G[1] = gy; G[2] = floor + gz;
      q.at = footOn(P, G, f.yaw, f.pitch); q.yaw = f.yaw; q.pitch = f.pitch; q.planted = f.t >= 1;
      spots[f.S.i][0] = f.t < 1 ? f.tx : f.x; spots[f.S.i][1] = f.t < 1 ? f.ty : f.y;
    }
    return outs;
  };
  st.spots = () => spots;
  return st;
}
const G = [0, 0, 0];
