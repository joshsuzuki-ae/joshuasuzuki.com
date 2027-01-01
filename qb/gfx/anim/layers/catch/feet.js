// A receiver's feet through the catch. Coming back for the ball or
// settling under it he shortens his steps over a wide base, plants as the
// ball arrives, pivots on that foot while he secures it and drives out.
// At the sideline one knee comes up and two quick toes tap down in bounds.
// In stride the steps only quicken a little. Feet are kept in the world
// by the ball of the foot, so a planted foot pivots where it stands.
import { P, Q, setQ, fkOf, setLeg, toWorld, toLocal } from "../../skeleton.js";
import { add, sub, mul, mad, mix, len, norm, perp, cross, qv, qm, qa, qs, UP, LEFT, FWD } from "../../vec.js";
import { clamp, lerp, wrap, smooth, damp } from "../../locomotion/math.js";
import { yawOf } from "../../twist.js";
import { FIELD_WIDTH, END_LINE_OPP } from "../../../../js/sim/field.js";
import { tackleAt, moveAt } from "../../sim-read.js";
import { hipYaw, chestYaw, sizeOf } from "./body.js";

const TAKE = 0.46; // seconds before the catch the feet are taken over
const UPFIELD = Math.PI / 2;

// Steps as [seconds from the catch the foot lands, seconds it stays down,
// which foot (0 the one he pivots or taps on first), lift of the swing in,
// kind].
const PLANT = [
  [-0.24, 0.34, 1, 0.12, "set"],
  [-0.07, 0.4, 0, 0.13, "pivot"],
  [0.27, 0.24, 1, 0.16, "drive"],
  [0.48, 0.21, 0, 0.22, "drive"],
  [0.69, 0.2, 1, 0.26, "drive"],
  [0.9, 0.19, 0, 0.28, "drive"],
  [1.11, 0.19, 1, 0.28, "drive"],
];
// Out of a screen he never stops: one short plant and on round.
const ROLL = [
  [-0.22, 0.26, 1, 0.12, "set"],
  [-0.05, 0.26, 0, 0.13, "pivot"],
  [0.17, 0.2, 1, 0.16, "drive"],
  [0.37, 0.19, 0, 0.2, "drive"],
  [0.57, 0.18, 1, 0.24, "drive"],
  [0.77, 0.18, 0, 0.26, "drive"],
  [0.97, 0.18, 1, 0.26, "drive"],
];
// Both taps are down as the ball arrives: a catch on the line ends the
// play there, and a tape may stop on that frame.
const TOE = [
  [-0.3, 0.2, 1, 0.1, ""],
  [-0.13, 0.24, 0, 0.34, "tap"],
  [-0.02, 0.26, 1, 0.13, "tap"],
  [0.25, 0.22, 0, 0.16, "out"],
  [0.45, 0.22, 1, 0.16, "out"],
  [0.66, 0.22, 0, 0.16, "out"],
  [0.88, 0.22, 1, 0.16, "out"],
];

const foot = () => ({ aimed: false, x: 0, y: 0, z: 0, yaw: 0, pitch: 0, down: true, fx: 0, fy: 0, fz: 0, fyaw: 0, fpitch: 0, t0: 0, t1: 0, lift: 0, tx: 0, ty: 0, tyaw: 0, until: 0, kind: "", n: -1, swing: false, lag: 0, pole: [0, 0, 1] });

export function createFeet() {
  return {
    kind: "", w: 0, on: 0, chosen: false, seeded: false, quit: false, lead: 0, way: 1, edge: 0, u: 0, next: 0, plan: PLANT, end: 0.5,
    f: [foot(), foot()], yaw: 0, spin: 0, h: 1, vx: 0, vy: 0, px: 0, py: 0, seen: false, drive: 0, lean: 0, roll: 0, twist: 0, sink: 0,
    rate: 1, chop: 0, hooked: null, face: 0, turned: 0, goal: 0, going: false, held: false, drop: 0, last: 0, lastT: 0, early: 0, over: false,
  };
}
export function resetFeet(W) {
  W.kind = ""; W.w = W.on = 0; W.chosen = W.seeded = W.quit = W.seen = W.going = W.held = false;
  W.drive = W.lean = W.roll = W.twist = W.sink = W.chop = W.spin = W.turned = W.drop = W.edge = W.early = 0; W.over = false; W.rate = 1;
}
export const feetOn = (W) => W.on > 0 && W.kind !== "" && W.kind !== "chop";
const steps = (W) => W.kind === "plant" || W.kind === "toe";

// Yards inside the nearer sideline.
const inside = (x) => Math.min(x, FIELD_WIDTH - x);

// ---------------------------------------------------------------- choosing
// Settled once, as the catch itself is. `at` is where he will be.
function choose(C, m, F, f) {
  const W = C.feet, o = C.pred;
  W.chosen = true; W.kind = "";
  if (C.def || C.lane || f.id !== m.id || f.flip || C.span < 0.42 || m.it.v) return;
  const sp = Math.hypot(o.vx, o.vy);
  if (onEdge(C, f)) {
    W.kind = "toe"; W.edge = f.tx < FIELD_WIDTH / 2 ? 1 : -1; W.plan = TOE; W.end = 0.55;
    // The foot nearer the line taps first.
    const out = W.edge > 0 ? Math.PI : 0;
    W.lead = wrap(out - C.line) > 0 ? 0 : 1;
    C.hop = 0;
    return;
  }
  if (C.far > 1.9) return;
  if (C.screen) {
    if (sp < 2.6 && !(C.hop > 0)) {
      W.kind = "plant"; W.plan = ROLL; W.end = 0.42;
      const d = wrap(UPFIELD - C.line);
      W.way = Math.abs(d) > 2.8 || Math.abs(d) < 0.3 ? (f.dice < 0.5 ? 1 : -1) : Math.sign(d);
      W.lead = W.way > 0 ? 1 : 0;
    } else if (sp >= 2.6) { W.kind = "chop"; W.chop = 0.12; }
    return;
  }
  const pace = Math.max(sp, m.intent.speed * 0.75);
  if (pace < 3.8 && C.style !== "basket" && C.style !== "back" && !(C.hop > 0)) {
    W.kind = "plant"; W.plan = PLANT; W.end = 0.56;
    // He will most likely turn upfield, or on along his way.
    let to = UPFIELD;
    if (sp > 1.5 && Math.sin(Math.atan2(o.vy, o.vx)) > -0.2) to = Math.atan2(o.vy, o.vx);
    const d = wrap(to - C.line);
    W.way = Math.abs(d) > 2.6 || Math.abs(d) < 0.3 ? (f.dice < 0.5 ? 1 : -1) : Math.sign(d);
    // The outside foot takes the plant; the inside one opens.
    W.lead = W.way > 0 ? 1 : 0;
    return;
  }
  if (pace >= 3.8) {
    W.kind = "chop";
    // Gathering for a ball off his line takes quicker steps than one in stride.
    W.chop = C.style === "basket" ? 0.05 : C.style === "back" ? 0.16 : 0.08 + 0.08 * smooth(0.5, 1.2, C.far) + 0.05 * smooth(0.5, 2.5, m.intent.speed - sp);
  }
}

function onEdge(C, f) {
  const edge = inside(f.tx), at = inside(C.pred.x);
  return edge < 0.7 && edge > -0.7 && C.far < 1.5 && f.ty < END_LINE_OPP && at > -0.6 && at < 2.2;
}

// Keeps where he means to stand inside the sideline. Returns the offset
// across the field to use. Known from the throw, so he eases there.
export function keepIn(C, m, f, gx) {
  const W = C.feet;
  if (W.chosen ? W.kind !== "toe" : C.def || C.lane || f.id !== m.id || f.flip || C.span < 0.42 || m.it.v || !onEdge(C, f)) return gx;
  const k = m.frame.k, x = C.pred.x + gx, room = 0.4 * k;
  const lim = f.tx < FIELD_WIDTH / 2 ? Math.max(x, room) : Math.min(x, FIELD_WIDTH - room);
  // No further off his spot than a long step.
  return clamp(lim - C.pred.x, gx - 0.8 * k, gx + 0.8 * k);
}

// ---------------------------------------------------------------- intent
export function stepFeet(C, m, F, f, dt, cut, ok) {
  const W = C.feet, I = m.intent;
  if (C.def) return;
  if (!W.chosen) {
    if (C.mode !== "go" || !C.locked) return;
    choose(C, m, F, f);
  }
  if (!W.kind) return;
  // A pass tipped on its way ends early; the steps keep their own time.
  if (C.mode !== "go" && !W.over) {
    W.over = true;
    if (!cut && W.seeded && W.u < -0.08) W.early = C.t - (W.u + dt);
  }
  const u = (W.u = C.mode === "go" ? -C.left : C.t - W.early);
  if (W.kind === "chop") {
    const on = ok && (C.mode === "go" || C.mode === "held" || W.held) ? smooth(-0.5, -0.25, u) * (1 - smooth(0.15, 0.5, u)) : 0;
    if (C.mode === "held") W.held = true;
    W.rate = cut ? 1 + W.chop * on : lerp(W.rate, 1 + W.chop * on, damp(0.06, dt));
    W.w = on;
    return;
  }
  if (C.mode === "held") W.held = true;
  // What takes him off his feet.
  const taken = (m.owned > 0.3 && !m.over) || m.leaving > 0 || (C.mode !== "go" && !!tackleAt(F.play) && u > 0.05);
  // A move out of the catch is the carry's.
  if (C.mode !== "go" && u > 0.1 && ((u > 0.2 && m.runner && m.runner.act) || moveAt(F.play, m.id))) W.end = Math.min(W.end, u);
  if (!ok || taken || (C.mode !== "go" && !W.held) || !I.legs) W.quit = true;
  if (W.kind === "plant" && W.held && u > 0.25 && I.speed > 6.5) W.end = Math.min(W.end, u);
  const want = !W.quit && u > -TAKE - 0.02 && u < W.end && C.yieldTo < 0.3 ? 1 : 0;
  if (cut) W.on = want;
  else W.on = want ? Math.min(1, W.on + dt / 0.17) : Math.max(0, W.on - dt / (W.quit ? 0.16 : 0.24));
  W.w = smooth(0, 1, W.on);
  if (W.on <= 0) { W.seeded = false; W.drive = W.lean = W.roll = W.twist = 0; }
  // Body over the feet.
  if (W.kind === "plant") {
    const go = W.held ? smooth(0.6, 2.6, I.speed) : 0;
    const d = smooth(0.1, 0.38, u) * (0.5 + 0.5 * go);
    W.drive = cut ? d : lerp(W.drive, d, damp(0.05, dt));
    W.lean = (C.screen ? 0.1 : 0.3) * W.drive + 0.06 * smooth(-0.4, -0.1, u) * (1 - W.drive);
    W.twist = 0;
  } else {
    // Shoulders lean out over the line after the ball while the feet stay in.
    const out = W.edge > 0 ? Math.PI : 0, side = Math.sin(wrap(out - C.face));
    const k = smooth(-0.3, -0.05, u) * (1 - smooth(0.25, 0.6, u));
    W.roll = 0.16 * side * k;
    W.lean = 0.16 * k;
    W.twist = 0;
  }
}

// The pivot after the catch: held a beat, then round over the planted
// foot while the ball comes in. Returns false once the game has him again.
export function pivot(C, I, dt) {
  const W = C.feet;
  if (W.kind !== "plant" || !W.held || W.quit || C.t > 0.75) return false;
  const t = C.t;
  // Where the game is taking him.
  let to = I.face;
  if (I.speed > 1.2) to = I.face + wrap(Math.atan2(I.vy, I.vx) - I.face) * 0.7 * (1 - smooth(0.35, 0.6, t));
  let d = wrap(to - C.face);
  if (!W.going) {
    W.going = true; W.turned = 0;
    if (Math.abs(d) > 2.5 && d * W.way < 0) d += W.way * 2 * Math.PI;
    W.goal = d;
  } else W.goal += wrap(d - (W.goal - W.turned));
  const left = W.goal - W.turned;
  // The game's own heading may lag; he starts round the way he means to.
  const rate = lerp(2, 11, smooth(0.02, 0.14, t)) * dt;
  const mv = clamp(left * damp(0.05, dt), -rate, rate);
  W.turned += mv;
  C.face = wrap(C.face + mv);
  C.turned = wrap(C.face - I.face);
  return true;
}

// Out of a screen: round at once toward where his path is bending.
export function rollOut(C, I, dt) {
  const W = C.feet, t = C.t;
  if (t > 0.7) return false;
  let to = I.face;
  if (I.speed > 1) {
    const mv = Math.atan2(I.vy, I.vx), ahead = clamp(wrap(UPFIELD - mv), -0.6, 0.6) * (1 - smooth(0.3, 0.5, t));
    to = I.face + wrap(mv + ahead - I.face) * (1 - smooth(0.4, 0.65, t));
  }
  let d = wrap(to - C.face);
  if (!W.going) {
    W.going = true; W.turned = 0;
    // Settled which way round by where his path will end up.
    if (Math.abs(d) > 2.5 && I.speed > 1) {
      const on = wrap(to + clamp(wrap(UPFIELD - to), -1, 1) - C.face);
      if (d * on < 0) d += Math.sign(on) * 2 * Math.PI;
    }
    W.goal = d;
  } else W.goal += wrap(d - (W.goal - W.turned));
  const left = W.goal - W.turned;
  const rate = lerp(3, 9.5, smooth(0, 0.12, t)) * dt;
  const mv = clamp(left * damp(0.06, dt), -rate, rate);
  W.turned += mv;
  C.face = wrap(C.face + mv);
  C.turned = wrap(C.face - I.face);
  return true;
}

// ---------------------------------------------------------------- stride
// Quicker steps in stride, and the stride beneath kept in step with ours.
export function steerFeet(C, m, inp, dt) {
  const W = C.feet, a = m.anim;
  if (!W.kind || !a || !a.sel || !a.sel.st) return;
  const st = a.sel.st;
  if (W.kind === "chop") {
    if (inp.gait && typeof inp.gait.cadence === "number") { inp.gait.cadence *= W.rate; return; }
    if (W.hooked !== a && typeof a.sel.update === "function" && a.ctl) {
      W.hooked = a;
      const sel = a.sel, inner = sel.update;
      sel.update = function (h) {
        const r = W.kind === "chop" && C.mode ? W.rate : 1, s = sel.st;
        if (!(r > 1.003) || s.mode !== "loco" || !(h > 0) || !(s.freq > 0)) return inner.call(sel, h);
        const ph = s.phase + s.freq * (r - 1) * h;
        s.phase = ph - Math.floor(ph);
        const out = inner.call(sel, h);
        if (s.mode === "loco") a.ctl.stride = clamp(a.ctl.stride / r, 0.5, 1.3);
        return out;
      };
    }
    return;
  }
  if (W.on <= 0) return;
  if (inp.gait && typeof inp.gait.most === "number") inp.gait.most *= 1 - W.w * (1 - smooth(0.3, 0.6, W.u));
  if (W.on < 0.98) return;
  // Hidden, the stride beneath gets ready to take over.
  if (st.cool < 0.15) st.cool = 0.15;
  if ((st.mode === "turn" || st.mode === "stop" || st.mode === "cut" || st.mode === "start") && W.u > 0.1 && st.end > st.t) st.end = st.t;
  if (st.mode === "loco" && st.freq > 0.2 && dt > 0 && W.u > 0) {
    // Phase 0 is the left foot landing.
    let err = W.last * 0.5 + (W.u - W.lastT) * st.freq - st.phase;
    err -= Math.round(err);
    const most = 1.6 * dt, ph = st.phase + clamp(err, -most, most);
    st.phase = ph - Math.floor(ph);
  }
}

// ---------------------------------------------------------------- laying
const wx = (h, x, z) => z * Math.cos(h) - x * Math.sin(h);
const wy = (h, x, z) => z * Math.sin(h) + x * Math.cos(h);

// Where foot i comes down for step `S`, landing in `ahead` seconds.
function spot(C, m, i, S, ahead, o) {
  const W = C.feet, fr = m.frame, k = fr.k, L = sizeOf(m.sk).leg * k, sg = i ? -1 : 1, kind = S[4];
  const sp = Math.hypot(W.vx, W.vy) / k;
  let stay = Math.min(S[1], (0.75 / Math.max(sp, 0.5)));
  let mid = ahead + stay * 0.5;
  let cx = fr.x + W.vx * mid, cy = fr.y + W.vy * mid;
  // Before the catch he knows where he will be.
  if (C.mode === "go" && mid > C.left) {
    const ex = C.pred.x + C.apart.gx + C.apart.x, ey = C.pred.y + C.apart.gy + C.apart.y;
    const on = (mid - C.left) * 0.8;
    cx = ex + W.vx * on; cy = ey + W.vy * on;
  } else if (C.mode === "go" && C.left > 0.02) {
    const ex = C.pred.x + C.apart.gx + C.apart.x, ey = C.pred.y + C.apart.gy + C.apart.y, s = mid / C.left;
    cx = lerp(fr.x, ex, s); cy = lerp(fr.y, ey, s);
  }
  let h = W.yaw, wide = 0.3, fwd = 0.12, splay = 0.22;
  if (W.kind === "plant") {
    if ((kind === "set" || kind === "pivot") && C.mode === "go") {
      // Both feet bracket where he will be as the ball arrives.
      const ex = C.pred.x + C.apart.gx + C.apart.x, ey = C.pred.y + C.apart.gy + C.apart.y, on = kind === "set" ? -0.08 : 0.1;
      cx = ex + W.vx * on; cy = ey + W.vy * on;
    }
    if (kind === "pivot") { wide = 0.4; fwd = 0.2 * (1 - 0.8 * smooth(1, 3, sp)); h = W.yaw + W.way * 0.1; }
    else if (kind === "drive") {
      // Into the way he is going.
      let to = W.going ? C.face + (W.goal - W.turned) : W.yaw + W.way * 1.2;
      h = W.yaw + clamp(wrap(to - W.yaw), -1.7, 1.7) * 0.85;
      wide = lerp(0.28, 0.16, smooth(0.25, 0.6, S[0])); fwd = 0.16; splay = 0.1;
      // He is speeding up out of the catch.
      const on = ahead + stay * 0.5 + 0.04;
      cx = fr.x + W.vx * on; cy = fr.y + W.vy * on;
    } else { wide = 0.4; fwd = 0.04; }
    // At a walk the base narrows.
    wide *= C.screen ? 0.75 : lerp(1, 0.85, smooth(2.5, 4.5, sp));
  } else {
    wide = kind === "tap" ? 0.13 : 0.18; fwd = 0.14; splay = 0.08;
    if (kind === "tap") {
      // One toe just behind the other along the line, both near where he
      // will be as the ball arrives.
      const along = (S[2] ? 1 : -1) * 0.16 * L * (1 - 0.7 * smooth(2, 5, sp)), dir = W.vy >= -0.3 ? 1 : -1, on = ahead + 0.06;
      cx = fr.x + W.vx * on; cy = fr.y + W.vy * on + along * dir;
      if (C.mode === "go" && C.left > 0.02) {
        const ex = C.pred.x + C.apart.gx + C.apart.x, ey = C.pred.y + C.apart.gy + C.apart.y, s = Math.min(1, on / C.left);
        cx = lerp(fr.x, ex, s); cy = lerp(fr.y, ey, s) + along * dir;
      }
      fwd = 0.12;
    } else if (kind === "out") { wide = 0.2; fwd = 0.14; }
  }
  let x = cx + wx(h, sg * wide * L, fwd * L), y = cy + wy(h, sg * wide * L, fwd * L);
  // Never across the other foot.
  const O = W.f[1 - i];
  const pre = kind === "pivot" || kind === "set";
  if ((O.down || (pre && O.aimed)) && kind !== "tap") {
    const ox = O.down ? O.x : O.tx, oy = O.down ? O.y : O.ty;
    const lx = -Math.sin(h), ly = Math.cos(h), sep = ((x - ox) * lx + (y - oy) * ly) * sg, least = (kind === "pivot" || kind === "set" ? (C.screen ? 0.32 : 0.45) : 0.2) * L;
    if (sep < least) { const push = Math.min(least - sep, 0.4 * L) * sg; x += lx * push; y += ly * push; }
  }
  // Nor further than a leg reaches as it lands.
  const bx = fr.x + W.vx * ahead, by = fr.y + W.vy * ahead;
  let dx = x - bx, dy = y - by, d = Math.hypot(dx, dy), most = (kind === "set" ? 0.72 : 0.66) * L;
  if (d > most) { x = bx + (dx * most) / d; y = by + (dy * most) / d; }
  if (W.kind === "toe") {
    const room = (kind === "tap" ? 0.14 : 0.12) * k;
    if (kind === "tap" || S[0] < 0.2) {
      // Taps go down close inside the line.
      const line = W.edge > 0 ? room : FIELD_WIDTH - room;
      if (kind === "tap") x = lerp(x, line + W.edge * (S[2] ? 0.08 : 0) * k, 0.5);
      x = W.edge > 0 ? Math.max(x, line) : Math.min(x, line);
      dx = x - bx;
      if (Math.abs(dx) > 0.6 * L) x = bx + Math.sign(dx) * 0.6 * L;
    }
  }
  o.tx = x; o.ty = y; o.tyaw = h + sg * splay;
}

function lift(W, i, n, u, fr) {
  const o = W.f[i], S = W.plan[n];
  o.lag = o.down && o.z < 0.05 ? 1 : 0;
  o.swing = true; o.down = false; o.n = n; o.t0 = u; o.t1 = Math.max(S[0], u + 0.14); o.lift = S[3]; o.kind = S[4];
  o.fx = o.x - fr.x; o.fy = o.y - fr.y; o.fz = o.z; o.fyaw = o.yaw; o.fpitch = o.pitch;
  o.until = o.t1 + S[1];
  W.last = i; W.lastT = o.t1;
}

function seed(C, m, cut) {
  const W = C.feet, { sk, fk, frame: fr } = m, u = W.u, plan = W.plan;
  W.seeded = true;
  W.yaw = cut ? fr.face : fr.face + clamp(wrap(hipYaw(fk)), -0.8, 0.8);
  W.spin = 0; W.h = fk.gp[4]; W.drop = 0;
  W.px = fr.x; W.py = fr.y;
  const p = m.it.p, I = m.intent;
  W.vx = I.speed > 0.05 ? I.vx : p.vx || 0; W.vy = I.speed > 0.05 ? I.vy : p.vy || 0;
  // The first step still to come.
  let n = 0;
  while (n < plan.length - 1 && plan[n][0] < u + (cut ? 0 : 0.1)) n++;
  // At a run there is no time for the settling step before the taps.
  if (!cut && n === 0 && W.kind === "toe" && Math.hypot(W.vx, W.vy) > 4.5 * fr.k) n = 1;
  W.next = n;
  for (let i = 0; i < 2; i++) {
    const o = W.f[i], S = sk.sides[i], b = P(fk, S.toe), w = toWorld(fr, b);
    o.x = w[0]; o.y = w[1]; o.z = Math.max(0, b[1] - S.ball); o.yaw = fr.face + yawOf(Q(fk, S.foot));
    const fw = qv(Q(fk, S.foot), FWD);
    o.pitch = clamp(-Math.asin(clamp(fw[1], -1, 1)), 0, 1);
    const H = P(fk, S.leg.a), n0 = norm(sub(P(fk, S.foot), H), [0, -1, 0]), bent = perp(sub(P(fk, S.leg.b), H), n0);
    const ahead = norm(perp(cross(n0, qv(qa(UP, hipYaw(fk)), LEFT)), n0), FWD);
    o.pole = norm(mad(bent, ahead, 0.04 + 0.3 * (1 - smooth(0.03, 0.15, len(bent)))), ahead);
    o.swing = false; o.aimed = false; o.down = true; o.until = u; o.t0 = u; o.kind = ""; o.n = -1;
    if (cut) {
      // Straight into the stance of this moment.
      let j = n - 1;
      while (j >= 0 && (plan[j][2] ^ W.lead) !== i) j--;
      const St = j >= 0 ? plan[j] : [u - 0.1, 0.2, i ^ W.lead, 0.1, ""];
      o.down = false; W.f[1 - i].down = i === 1;
      spot(C, m, i, St, Math.max(-0.1, St[0] - u), o);
      o.x = o.tx; o.y = o.ty; o.z = 0; o.yaw = o.tyaw; o.pitch = St[4] === "tap" ? 0.55 : 0.15; o.down = true; o.kind = St[4]; o.until = St[0] + St[1]; o.n = j; o.t0 = St[0];
    }
  }
  const i = plan[n][2] ^ W.lead, o = W.f[i], O = W.f[1 - i];
  if (!cut) {
    // The foot left down settles where it is.
    if (O.z > 0.04) { O.fz = O.z; O.fx = O.x - fr.x; O.fy = O.y - fr.y; O.fyaw = O.yaw; O.fpitch = O.pitch; O.swing = true; O.down = false; O.n = -1; O.t0 = u; O.t1 = u + 0.09; O.lift = 0; O.lag = 0; O.kind = ""; O.until = u + 0.2; }
    else { O.z = 0; O.until = u + 0.2; }
  }
  W.last = 1 - i; W.lastT = u - 0.1;
  const wait = plan[n][0] - u;
  if (wait < 0.3 || o.z > 0.05) { lift(W, i, n, cut ? Math.min(u, plan[n][0] - 0.18) : u, fr); W.next = n + 1; if (cut) { o.lag = 1; o.fz = 0; o.fx = o.x - fr.x - W.vx * 0.1; o.fy = o.y - fr.y - W.vy * 0.1; } }
}

const SETTLE = [0, 0.15, 0, 0, ""];

function run(C, m, dt) {
  const W = C.feet, fr = m.frame, k = fr.k, L = sizeOf(m.sk).leg, u = W.u, plan = W.plan;
  // Next swing.
  if (W.next < plan.length) {
    const S = plan[W.next], i = S[2] ^ W.lead, o = W.f[i], O = W.f[1 - i];
    const sp = Math.hypot(W.vx, W.vy) / k;
    const far = Math.hypot(o.x - fr.x, o.y - fr.y) / (L * k);
    const swingT = S[3] > 0.3 ? 0.3 : lerp(0.17, 0.26, smooth(1.5, 5, sp));
    const due = S[0] - u <= swingT || (u > o.until && S[0] - u < 0.3) || (far > 0.72 && S[0] - u < 0.3) || (far > 0.6 && S[4] === "out" && u > 0.06);
    const both = S[4] === "pivot" ? 0.06 : sp > 2.5 ? 0.12 : 0.04;
    if (!o.swing && due && (O.down || O.t1 - u < both || (far > 0.85 && S[4] !== "pivot"))) { lift(W, i, W.next, u, fr); W.next++; }
  }
  for (let i = 0; i < 2; i++) {
    const o = W.f[i], sg = i ? -1 : 1;
    if (o.swing) {
      const S = o.n >= 0 ? plan[o.n] : SETTLE, left = Math.max(0, o.t1 - u);
      if (o.n >= 0) {
        // The spot is fixed for the last of the swing.
        const was = [o.tx, o.ty, o.tyaw], first = o.t0 === u || !o.aimed;
        spot(C, m, i, S, left, o);
        if (!first) {
          const e = left < 0.04 ? 0 : damp(0.03, dt);
          o.tx = lerp(was[0], o.tx, e); o.ty = lerp(was[1], o.ty, e); o.tyaw = was[2] + wrap(o.tyaw - was[2]) * e;
        }
        o.aimed = true;
      } else {
        // Setting down a foot caught in the air.
        const h = W.yaw, LL = L * k;
        let x = fr.x + W.vx * (left + 0.08) + wx(h, sg * 0.25 * LL, 0.1 * LL), y = fr.y + W.vy * (left + 0.08) + wy(h, sg * 0.25 * LL, 0.1 * LL);
        if (W.kind === "toe") x = W.edge > 0 ? Math.max(x, 0.12 * k) : Math.min(x, FIELD_WIDTH - 0.12 * k);
        o.tx = x; o.ty = y; o.tyaw = h + sg * 0.15;
      }
      const T = Math.max(1e-3, o.t1 - o.t0), s = clamp((u - o.t0) / T, 0, 1), e = s * s * (3 - 2 * s);
      // Carried along with the body, leaving and meeting the turf at rest on it.
      const ax = fr.x + o.fx, ay = fr.y + o.fy;
      const q = 1 - s, lag = (s * q * q * o.lag - s * s * q * 0.8) * T;
      o.x = lerp(ax, o.tx, e) - W.vx * lag; o.y = lerp(ay, o.ty, e) - W.vy * lag;
      const high = o.lift > 0.3;
      const arc0 = Math.sin(Math.PI * Math.pow(s, 0.85)), arc = arc0 * (0.4 + 0.6 * arc0);
      o.z = o.fz * (1 - e) + o.lift * L * Math.min(1, T / 0.2) * arc;
      if (high) {
        // The knee drives up ahead of him before the toe comes down.
        const push = 0.22 * L * k * arc * arc;
        o.x += Math.cos(W.yaw) * push; o.y += Math.sin(W.yaw) * push;
      }
      o.yaw = o.fyaw + wrap(o.tyaw - o.fyaw) * e;
      const land = o.kind === "tap" ? 0.7 : o.kind === "drive" ? 0.2 : 0.12;
      o.pitch = lerp(o.fpitch, land, e) + (high ? 0.35 : 0.25) * arc * (o.n >= 0 ? 1 : 0);
      if (s >= 1) { o.swing = false; o.down = true; o.aimed = false; o.x = o.tx; o.y = o.ty; o.z = 0; o.yaw = o.tyaw; o.pitch = land; o.t0 = u; }
    } else {
      o.aimed = false;
      // A planted foot turns on its ball with the hips.
      const off = wrap(W.yaw + sg * 0.15 - o.yaw), give = o.kind === "pivot" ? 0.25 : 0.5;
      const over = Math.abs(off) - give;
      if (over > 0) o.yaw += Math.sign(off) * Math.min(over, 10 * dt);
      // The heel comes up as he pushes off.
      const age = u - o.t0, span = Math.max(0.1, o.until - o.t0);
      let want;
      if (o.kind === "tap") want = 0.7 - 0.15 * smooth(0, 0.1, age) + 0.2 * smooth(span * 0.6, span, age);
      else if (o.kind === "pivot") want = 0.12 + 0.3 * smooth(0.05, 0.2, u) + 0.35 * smooth(span * 0.7, span, age);
      else want = 0.12 + 0.55 * smooth(span * 0.55, span + 0.03, age);
      o.pitch += clamp(want - o.pitch, -6 * dt, 6 * dt);
    }
  }
}

// Lays hips and legs over m.base, before the trunk is laid.
export function layFeet(C, m, dt) {
  const W = C.feet;
  if (!steps(W) || W.w <= 1e-3) return;
  const { sk, base: pose, fk, frame: fr } = m, z = sizeOf(sk), L = z.leg, k = fr.k, w = W.w, u = W.u;
  const fresh = !W.seeded;
  if (fresh) seed(C, m, m.cut);
  else if (dt > 1e-5) {
    let vx = (fr.x - W.px) / dt, vy = (fr.y - W.py) / dt;
    const v = Math.hypot(vx, vy);
    if (v > 12) { vx *= 12 / v; vy *= 12 / v; }
    const e = damp(0.06, dt);
    W.vx += (vx - W.vx) * e; W.vy += (vy - W.vy) * e;
  }
  W.px = fr.x; W.py = fr.y;
  // Hips follow his heading, a little ahead of it through the pivot.
  let goal = fr.face;
  if (W.kind === "plant" && W.going) goal += clamp((W.goal - W.turned) * 0.25, -0.3, 0.3) * smooth(0.03, 0.15, u);
  if (fresh && m.cut) W.yaw = goal;
  else {
    const d = wrap(goal - W.yaw), most = 11 * dt, mv = clamp(d * damp(0.04, dt), -most, most);
    W.yaw = wrap(W.yaw + mv);
    if (dt > 1e-5) W.spin += (mv / dt - W.spin) * damp(0.05, dt);
  }
  run(C, m, dt);

  const was = sk.sides.map((S) => ({ p: P(fk, S.foot), q: Q(fk, S.foot), t: Q(fk, S.toe), k: P(fk, S.leg.b), h: P(fk, S.leg.a) }));
  const h0 = hipYaw(fk), q0 = Q(fk, 1);
  const fix = wrap(h0 - yawOf(q0));
  const yaw = wrap(W.yaw - fr.face);
  // Height: knees bent through the catch, lower still to drive out.
  const sp = Math.hypot(W.vx, W.vy) / k;
  let low;
  if (W.kind === "plant") {
    const tall = smooth(0.0, 0.45, C.g.up);
    low = C.screen ? lerp(0.13, 0.08, tall) + 0.03 * W.drive : lerp(0.17, 0.1, tall) + 0.08 * W.drive + 0.02 * smooth(0.0, 0.15, u) * (1 - smooth(0.2, 0.4, u));
  } else low = 0.08 + 0.04 * smooth(-0.15, 0.05, u);
  let bob = 0;
  for (const o of W.f) if (o.swing) bob = Math.max(bob, Math.sin(Math.PI * clamp((u - o.t0) / Math.max(1e-3, o.t1 - o.t0), 0, 1)));
  const want = z.pelvis - low * L + 0.018 * L * bob * smooth(0.5, 3, sp);
  W.h = fresh && m.cut ? want : W.h + (want - W.h) * damp(0.05, dt);

  const tip = C.screen ? 0.12 + 0.1 * W.drive : 0.14 + 0.22 * W.drive, bank = clamp(-W.spin * 0.02, -0.12, 0.12) * smooth(1, 3, sp);
  const mine = qm(qa(UP, yaw - fix), qm(qa(LEFT, tip), qa(FWD, -bank)));
  const dyaw = wrap(yaw - h0) * w;
  // Feet in rig space.
  const T = [], FQ = [], TQ = [];
  for (let i = 0; i < 2; i++) {
    const o = W.f[i], S = sk.sides[i], b = toLocal(fr, [o.x, o.y, 0]);
    const fy = wrap(o.yaw - fr.face), Y = qa(UP, fy), fq = qm(Y, qa(LEFT, o.pitch));
    const off = qv(fq, S.toeOff);
    T.push([b[0] - off[0], S.ball + o.z - off[1], b[2] - off[2]]);
    FQ.push(fq);
    TQ.push(qm(Y, qa(LEFT, o.pitch * smooth(0.0, 0.12, o.z) * 0.8)));
  }
  const px = pose.p[0], py = pose.p[1], pz = pose.p[2];
  pose.p[0] = lerp(px, 0, w * 0.8); pose.p[2] = lerp(pz, 0, w * 0.8); pose.p[1] = lerp(py, W.h, w);
  setQ(sk, pose, fk, 1, w >= 1 ? mine : qs(qm(qa(UP, dyaw), q0), mine, w * w));
  fkOf(sk, pose, fk);
  // Keep planted feet in reach.
  let drop = 0;
  for (let i = 0; i < 2; i++) {
    const S = sk.sides[i], H = P(fk, S.leg.a), o = W.f[i];
    const g = 1 - smooth(0.0, 0.3, o.z);
    if (g <= 0) continue;
    const d = Math.hypot(H[0] - T[i][0], H[2] - T[i][2]), r = L * 0.97, room = Math.sqrt(Math.max(0.05, r * r - d * d));
    drop = Math.max(drop, (H[1] - T[i][1] - room) * g);
  }
  drop = clamp(drop, 0, 0.14 * L);
  W.drop = fresh ? drop : W.drop + clamp((drop - W.drop) * damp(drop > W.drop ? 0.04 : 0.07, dt), -0.8 * dt, 1.2 * dt);
  pose.p[1] -= W.drop * w;
  // The chest keeps nearer square over the hips than the stride had it.
  const untwist = -clamp(wrap(chestYaw(fk) - hipYaw(fk)), -0.8, 0.8) * 0.7 * w;
  if (Math.abs(untwist) > 1e-3) for (let b = 2; b <= 4; b++) { fkOf(sk, pose, fk); setQ(sk, pose, fk, b, qm(qa(UP, untwist / 3), Q(fk, b))); }
  fkOf(sk, pose, fk);

  const hip = hipYaw(fk), fwd = qv(qa(UP, hip), FWD), left = qv(qa(UP, hip), LEFT);
  for (let i = 0; i < 2; i++) {
    const S = sk.sides[i], H = P(fk, S.leg.a), B = was[i], o = W.f[i];
    let t = T[i], fq = FQ[i], tq = TQ[i];
    // Out of reach, the foot is drawn in.
    const dv = sub(t, H), d = len(dv), r = L * 0.985;
    if (d > r) t = mad(H, dv, r / d);
    const toe = qv(qa(UP, wrap(o.yaw - fr.face)), FWD);
    let pole = norm(add(add(mul(toe, 0.6), mul(fwd, 0.5)), add(mul(left, S.sg * 0.22), [0, 0.1, 0])));
    if (w < 1) {
      const arc = 0.07 * L * 4 * w * (1 - w);
      t = mix(B.p, t, w); t[1] += arc;
      fq = qs(B.q, fq, w); tq = qs(B.t, tq, w);
      let from = o.pole;
      if (u > 0) {
        const n = norm(sub(B.p, B.h), [0, -1, 0]), bent = perp(sub(B.k, B.h), n);
        const sure = smooth(0.03, 0.15, len(bent));
        const ahead = norm(perp(cross(n, left), n), fwd);
        from = norm(mad(bent, ahead, 0.04 + 0.3 * (1 - sure)));
      }
      pole = norm(mix(from, pole, w), pole);
    }
    setLeg(sk, pose, fk, i, t, pole, fq, tq, 0.03);
    pose.c[i] = lerp(pose.c[i], o.down ? 1 : 0, w);
  }
  fkOf(sk, pose, fk);
}
