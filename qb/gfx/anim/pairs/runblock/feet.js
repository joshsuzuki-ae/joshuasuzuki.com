// Footwork of a man in a run block: short alternating steps that keep
// churning while he drives, and lengthen into a stride when the pair
// travels. Feet plant on the ball of the foot.
import { BONES, SIDES } from "../rig.js";
import { clamp, lerp, sat, smooth, wrap, lerpA } from "../math.js";
import { hypot2 } from "../../../../js/gameday/hypot.js";

const DT = 1 / 60, BALL = BONES[SIDES[0].ball].at;

// Ankle over a foot whose ball rests at (x, y, z).
export function ankleOn(k, x, y, z, yaw, pitch) {
  const c = Math.cos(pitch), s = Math.sin(pitch);
  const up = (BALL[1] * c - BALL[2] * s) * k, fw = (BALL[1] * s + BALL[2] * c) * k;
  return [x - Math.cos(yaw) * fw, y - Math.sin(yaw) * fw, z - up];
}

// width, stagger: half the base and half the stagger, in rest units.
// lead: +1 left foot forward. dur: seconds a step is in the air.
// `clock`, when given, is a shared beat so that two men step together.
export function createFeet(P, R, { width = 0.2, stagger = 0.12, lead = 1, dur = 0.19, lift = 0.07, splay = 0.16, rest = 0.07, chop = 0.08, clock = null } = {}) {
  const k = P.k, floor = 0.03 * k;
  const feet = SIDES.map((S) => ({ S, x: 0, y: 0, fx: 0, fy: 0, tx: 0, ty: 0, gx: 0, gy: 0, yaw: 0, y0: 0, t: 1, dur, lift, pitch: 0.15, pv: 0, bias: 0, side: 0, z0: 0, rest: 0, bow: 0,
    out: { at: [0, 0, 0], yaw: 0, pitch: 0, flat: true, planted: true, soft: 0.03, limit: 1.5, pole: null } }));
  const st = { feet, last: lead > 0 ? 0 : 1, landed: -1, load: 0, swing: 0, wait: R() * 0.08, count: 0, beat: -1 };
  let cx = 0, cy = 0, fx = 1, fy = 0;

  // Where this foot belongs under hips at (bx, by).
  function home(f, bx, by, o) {
    const u = (0.1 - o.back + f.S.sg * lead * stagger * (o.stag ?? 1)) * k + f.bias, v = (width * o.wide * k + f.side) * f.S.sg;
    cx = bx + fx * u - fy * v; cy = by + fy * u + fx * v;
  }

  function aim(f, bx, by, vx, vy, tt, o, run) {
    const sp = hypot2(vx, vy), work = o.work || 0, hold = lerp(0.12, 0.1, run), ax = bx + vx * tt, ay = by + vy * tt;
    home(f, ax + vx * hold, ay + vy * hold, o);
    let u = (cx - ax) * fx + (cy - ay) * fy, v = (-(cx - ax) * fy + (cy - ay) * fx) * f.S.sg;
    const more = 0.22 * run;
    u = clamp(u, -(0.52 + more) * k, (0.42 + more) * k);
    // Crossing over, the trailing foot may land across his middle.
    const across = sp > 0.3 ? (-(vx) * fy + vy * fx) / sp : 0;
    const cross = o.cross || work > 0.3 ? sat((Math.abs(across) - 0.4) / 0.3) * sat((sp - 0.8) / 1.2) : 0;
    v = clamp(v, lerp(0.09, -0.16 - 0.1 * work, cross) * k, (0.46 + more) * k);
    cx = ax + fx * u - fy * v * f.S.sg; cy = ay + fy * u + fx * v * f.S.sg;
    if (o.others) for (const n of o.others) {
      const dx = cx - n[0], dy = cy - n[1], d = hypot2(dx, dy);
      if (d < n[2] && d > 1e-4) { const push = Math.min(n[2] - d, 0.2); cx += (dx / d) * push; cy += (dy / d) * push; }
    }
    // Feet stay on his own side of the ground between the two.
    const W = o.wall;
    if (W) { const over = (cx - W[0]) * W[2] + (cy - W[1]) * W[3]; if (over > 0) { cx -= W[2] * over; cy -= W[3] * over; } }
    const reach = (0.7 + 0.75 * run) * k, dx = cx - f.fx, dy = cy - f.fy, d = hypot2(dx, dy);
    if (d > reach) { cx = f.fx + (dx / d) * reach; cy = f.fy + (dy / d) * reach; }
  }

  st.init = (enter, bx, by, yaw, o) => {
    fx = Math.cos(yaw); fy = Math.sin(yaw);
    for (const f of feet) {
      home(f, bx, by, o);
      f.yaw = yaw + f.S.sg * splay; f.x = cx; f.y = cy;
      if (enter) {
        const b = enter.p[f.S.ball];
        let dx = b[0] - cx, dy = b[1] - cy;
        const d = hypot2(dx, dy);
        if (d > 0.35) { dx *= 0.35 / d; dy *= 0.35 / d; }
        f.x += dx; f.y += dy; f.z0 = clamp(b[2] - floor, 0, 0.3);
        const W = o.wall;
        if (W) { const over = (f.x - W[0]) * W[2] + (f.y - W[1]) * W[3] - 0.08 * k; if (over > 0) { f.x -= W[2] * over; f.y -= W[3] * over; } }
      }
      f.gx = f.x; f.gy = f.y;
    }
  };

  // o: { back, wide, stag, heel, churn 0..1, tempo, others, cross, free, drag, wall: [x, y, nx, ny], held, work 0..1 }
  st.update = (bx, by, vx, vy, yaw, o) => {
    fx = Math.cos(yaw); fy = Math.sin(yaw);
    const sp = hypot2(vx, vy), run = sat((sp - 1.2) / 2.6);
    st.landed = -1;
    const W = o.wall;
    const err = (f) => {
      if (f.t < 1) return -1;
      home(f, bx + vx * 0.06, by + vy * 0.06, o);
      // A foot the fight has carried over into the other man's ground steps back.
      const over = W ? Math.max(0, (f.x - W[0]) * W[2] + (f.y - W[1]) * W[3] - 0.06 * k) : 0;
      // One left far behind is picked up before the leg stretches.
      const gone = o.held ? Math.max(0, hypot2(f.x - bx, f.y - by) - 0.5 * k) : 0;
      return hypot2(cx - f.x, cy - f.y) + Math.abs(wrap(yaw + f.S.sg * splay - f.yaw)) * 0.12 + (over > 0 ? 0.2 * k + over * 2 : 0) + gone * 3;
    };
    const e0 = err(feet[0]), e1 = err(feet[1]), far = Math.max(e0, e1);
    // The other foot may leave before this one lands when he is moving.
    const gate = lerp(lerp(o.churn > 0.6 ? 0.85 : 1, 0.45, sat((sp - 0.8) / 2.4)), 0.5, sat((far - 0.3 * k) / 0.25) * 0.9);
    const busy = feet[0].t < gate || feet[1].t < gate;
    st.wait -= DT;
    if (!busy) {
      let i = st.last ^ 1;
      const ei = i ? e1 : e0, eo = i ? e0 : e1;
      if (feet[i].t < 1 || eo > ei + 0.18) i ^= 1;
      else if (clock && o.clocked && feet[Math.floor(clock.beat) & 1].t >= 1) i = Math.floor(clock.beat) & 1;
      const f = feet[i], e = i ? e1 : e0;
      let chopNow = o.churn > 0.15 && st.wait <= 0;
      if (clock && o.clocked) { const b = Math.floor(clock.beat); chopNow = o.churn > 0.15 && b !== st.beat; }
      if (f.t >= 1 && (e > (o.free ? 0.14 : 0.2) * k || chopNow)) {
        if (clock) st.beat = Math.floor(clock.beat);
        if (o.free) { f.bias = 0; f.side = 0; }
        else {
          const a = chop * k * (1 - run) * (0.5 + 0.5 * o.churn);
          f.bias = (f.bias > 0 ? -1 : 1) * a * (0.8 + R() * 0.6); f.side = (R() - 0.4) * a * 0.7;
        }
        f.fx = f.x; f.fy = f.y; f.y0 = f.yaw; f.t = 0;
        const d0 = lerp(dur * (o.tempo || 1), lerp(0.24, 0.19, o.work || 0), run);
        aim(f, bx, by, vx, vy, d0, o, run);
        f.tx = cx; f.ty = cy;
        const len = hypot2(cx - f.x, cy - f.y);
        f.dur = clamp(Math.max(d0 * (0.92 + R() * 0.16), 0.1 + len * lerp(0.2, lerp(0.13, 0.1, o.work || 0), run)), 0.14, 0.34);
        f.lift = lift * k * (0.85 + R() * 0.3) * (1 + 0.4 * sat(len / 0.6) + 0.9 * run + 0.7 * (o.work || 0));
        // A crossing foot swings round in front of the planted one.
        const g = feet[i ^ 1], mx = (f.x + cx) / 2 - g.gx, my = (f.y + cy) / 2 - g.gy;
        f.bow = (o.cross || o.work > 0.3) && hypot2(mx, my) < 0.3 * k ? 0.14 * k : 0;
        st.last = i; st.count++;
        st.wait = f.dur * (o.churn > 0.6 ? 0.85 : 1) + rest * (0.5 + R()) + (1 - o.churn) * 0.4 + (o.churn < 0.8 && R() < 0.12 ? 0.15 : 0);
      }
    }
    st.load = 0; st.swing = 0;
    for (const f of feet) {
      let x = f.x, y = f.y, z = floor, arc = 0;
      if (f.t < 1) {
        f.t = Math.min(1, f.t + DT / f.dur);
        aim(f, bx, by, vx, vy, f.dur * (1 - f.t), o, run);
        const adj = 0.2 * (1 - f.t);
        f.tx = lerp(f.tx, cx, adj); f.ty = lerp(f.ty, cy, adj);
        const e = smooth((f.t - 0.05) / 0.9), s = Math.sin(Math.PI * f.t);
        arc = s * s;
        x = lerp(f.fx, f.tx, e) + fx * f.bow * arc; y = lerp(f.fy, f.ty, e) + fy * f.bow * arc;
        z = floor + f.lift * arc * (1.25 - 0.5 * f.t) + f.z0 * (1 - e);
        f.yaw = lerpA(f.y0, yaw + f.S.sg * splay, e);
        st.load -= f.S.sg * s; st.swing += f.S.sg * s;
        if (f.t >= 1) { f.x = x = f.tx; f.y = y = f.ty; f.z0 = 0; f.rest = 0; z = floor; st.landed = f.S.i; }
      } else { f.rest += DT; if (f.z0 > 1e-3) { f.z0 *= 0.8; z += f.z0; } }
      // Never left further behind than a leg reaches.
      const lim = (o.drag || 0.7) * k + (o.held ? 0.08 : 0.3) * run * k, dx = x - bx, dy = y - by, d = hypot2(dx, dy);
      if (d > lim) { x = bx + (dx / d) * lim; y = by + (dy / d) * lim; if (f.t >= 1) { f.x = x; f.y = y; } }
      f.gx = x; f.gy = y;
      const behind = (bx - x) * Math.cos(f.yaw) + (by - y) * Math.sin(f.yaw);
      const goal = clamp(0.08 + (behind - 0.1) * 1.4, 0.02, 0.8) + (o.heel || 0) + 0.2 * arc;
      f.pv += ((goal - f.pitch) * 400 - f.pv * 40) * DT; f.pitch += f.pv * DT;
      const O = f.out;
      O.at = ankleOn(k, x, y, z, f.yaw, f.pitch); O.yaw = f.yaw; O.pitch = f.pitch; O.planted = f.t >= 1;
    }
    return feet;
  };
  st.spot = (i) => { const f = feet[i]; return f.t < 1 ? [f.tx, f.ty] : [f.x, f.y]; };
  return st;
}
