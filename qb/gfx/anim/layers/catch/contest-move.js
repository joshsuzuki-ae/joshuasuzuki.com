// The defender in a contested pass (contest.js): he turns to the ball,
// gets a hand up early and drives it onto the shared point as the ball
// arrives. What follows comes from the touch the simulation recorded:
// through the ball on a breakup, into the receiver's body on a contest,
// fighting for it on a catch, and cleanly into his own hands on a pick.
import { P, fkOf, toLocal, toWorld, handQ } from "../../skeleton.js";
import { add, sub, mul, mad, mix, len, dist, norm, perp, qi, qm, qv, qa, UP, LEFT, FWD } from "../../vec.js";
import { clamp, lerp, wrap, smooth, damp } from "../../locomotion/math.js";
import { STYLES } from "./styles.js";
import { midOf, hipYaw, chestYaw, sizeOf, lookAt, layHead, layClav, handOn, layArm, clearBody } from "./body.js";
import { missDt } from "./follow.js";
import { stepApart, apartOn } from "./apart.js";
import { keepStep, layClear, trims } from "./apart-solid.js";
import { createCatcher, start, apply, takeHeld, resetCatcher } from "./catcher.js";
import { CONTEST, duelOn, foeOf, contestReach, joinDuel, partOf, closePart, joltAt, struck } from "./contest.js";

const toward = (v, g, up, down = up) => clamp(g, v - down, v + up);
const toward3 = (v, g, most) => { const d = dist(v, g); return d > most ? mix(v, g, most / d) : g; };
const free = (I) => !I.eyes && !I.down && (!I.why || (I.why === "catch" && I.legs && !I.hands.press));
const bez = (a, b, c, t) => { const u = 1 - t; return [0, 1, 2].map((i) => u * u * a[i] + 2 * u * t * b[i] + t * t * c[i]); };
const dirLocal = (f, x, y, z = 0) => { const c = Math.cos(f.face), s = Math.sin(f.face); return [-x * s + y * c, z, x * c + y * s]; };
const mirror = (v, i) => (i ? [-v[0], v[1], v[2]] : v);
// A hand no nearer its shoulder than an arm can fold to. `or`: which way
// out when it sits right on it.
function unfolded(v, least, or) {
  const n = len(v);
  if (n >= least) return v;
  const d = norm(mad(v, or, (least - n) * 0.8), or);
  return mul(d, least);
}

// Whether this defender should go up for the pass now.
export function wantsDuel(m, F, f) {
  const D = duelOn(f);
  if (!D) return false;
  if (f.air) return !!foeOf(D, m.id) && D.left < 0.9;
  if (!D.touch || f.since > 0.4 || (f.seen && !f.was)) return false;
  return D.def === m.id || (!f.seen && !!contestReach(F.play, m.id, D.touch.t, 0.1));
}

// Steps a defender the simulation sent up for the pass. Returns his
// catcher, or undefined when he is none of this.
export function defendDuel(R, m, F, f, dt, cut) {
  let C = R.C;
  if (C && C.mode && (C.key !== f.key || C.of !== f.of || !f.on)) return undefined;
  if (dueling(C)) { stepDueler(C, m, F, f, dt, cut); return C; }
  if (C && C.mode && !(C.lane && C.mode === "go" && f.air && duelOn(f) && foeOf(duelOn(f), m.id))) return undefined;
  if (!f.on || R.dueled === f.key || !wantsDuel(m, F, f)) return undefined;
  C = R.C ||= createCatcher(m, true);
  R.dueled = R.tried = f.key;
  C.size = R.size;
  beginDuel(C, m, F, f);
  if (f.air) stepDueler(C, m, F, f, dt, cut);
  else { stepApart(C, m, F, f, dt, cut); apply(C, m); }
  return C;
}

// Whether this catcher is being moved here.
export const dueling = (C) => !!C && C.def && !!C.mode && !!partOf(C) && !C.duel.took;

export function beginDuel(C, m, F, f) {
  const D = duelOn(f), I = m.intent;
  start(C, m, f);
  const J = joinDuel(C, D);
  J.w = 1; J.face = I.face;
  const q = foeOf(D, m.id);
  J.r = q ? q.r : D.touch ? contestReach(F.play, m.id, D.touch.t, 0.1) : null;
  J.play = (J.r && J.r.play) || D.play;
  J.span = clamp(J.r ? J.r.t - J.r.t0 : 0.3, 0.12, 1);
  C.span = clamp(Math.max(J.span, 0.3), 0.18, 1);
  C.locked = true;
  if (!f.air) {
    // Joined after the touch: as he would have been at it.
    for (let i = 0; i < 3; i++) { J.at[i] = D.at[i]; C.meet[i] = D.at[i]; C.vel[i] = D.vel[i]; }
    const back = f.seen ? 0 : Math.min(f.since, 0.4);
    C.pred.x = I.x - I.vx * back; C.pred.y = I.y - I.vy * back; C.pred.vx = I.vx; C.pred.vy = I.vy;
    J.other = D.off; J.nx = -D.nx; J.ny = -D.ny; J.gap = D.gap;
    plan(C, J, m, f, true);
    C.face = wrap(I.face + J.turn); C.turned = J.turn; C.twist = J.twist;
    C.hands = C.body = C.eyes = C.reach = C.lock = 1; C.live = free(I) ? 1 : 0;
    C.fresh = J.fresh = false;
    finish(C, J, m, F, f, 0);
    if (!J.took) {
      C.t = f.since; C.hands0 = 1;
      if (!f.seen) { C.rebuilt = true; C.hands = 1 - smooth(0.1, span(J), C.t); C.body = 1 - smooth(0.2, span(J) + 0.25, C.t); }
      else { C.hands0 = C.hands = 0.7; C.body = 0.5; C.eyes = 0.5; C.face = C.face0 = I.face; C.turned = 0; }
    }
  }
  return J;
}

// Which hand, which way he faces, how far he steps.
function plan(C, J, m, f, snap) {
  const I = m.intent, z = sizeOf(m.sk), k = m.frame.k, A = z.arm * k, o = C.pred;
  const dx = J.at[0] - o.x, dy = J.at[1] - o.y, far = Math.hypot(dx, dy);
  C.far = far;
  const src = Math.atan2(f.fy - J.at[1], f.fx - J.at[0]);
  const to = far > 0.05 ? Math.atan2(dy, dx) : src;
  C.src = src; C.line = I.face;
  const up = (J.at[2] / k - z.usual) / z.arm;
  C.g.up = up; C.g.true = f.own; C.g.T = f.T; C.g.speed = I.speed;
  // Square up between the ball and the passer, nearer the ball the
  // further off it is.
  const pull = J.other ? lerp(0.7, 0.9, smooth(0.25, 0.8, far / k)) : lerp(0.45, 0.85, smooth(0.25, 0.8, far / k));
  const want = src + clamp(wrap(to - src), -2.6, 2.6) * pull * smooth(0.08, 0.3, far / k);
  let off = wrap(want - I.face);
  if (!snap && Math.abs(J.off) > 2.2 && Math.abs(off) > 1.8) off = J.off + wrap(off - J.off);
  else if (snap && Math.abs(off) > 2.6) {
    // Round the way the ball lies.
    const side = Math.sign(wrap(to - I.face)) || 1;
    if (off * side < 0) off += side * 2 * Math.PI;
  }
  off = clamp(off, -4.2, 4.2);
  J.off = off;
  const most = lerp(2.9, 1.25, smooth(3, 7.5, I.speed));
  const hand = J.r ? J.r.hand : "";
  let two = hand === "both" || (!hand && far < 0.6 * k);
  if (two && far > (J.play === "pick" ? 1.6 : 1.3) * A + 0.32 * k) two = false;
  // Round behind him at a run, only one hand gets there.
  if (two && J.play !== "pick" && far > 0.2 * k && Math.abs(off) - most > 1.1) two = false;
  if (!snap && C.hands > 0.1) two = J.one < 0;
  const slack = two ? 0.35 : 0.7;
  const need = off - clamp(off, -slack * 0.6, slack * 0.6);
  J.turn = clamp(need - clamp(need, -0.5, 0.5), -most, most);
  J.twist = clamp(need - J.turn, -0.95, 0.95);
  const chest = I.face + J.turn + J.twist;
  J.chest = chest;
  // The hips may lag the heading he was given.
  const seen = chest - clamp(J.lag, -1.2, 1.2) * 0.6;
  const lat = -dx * Math.sin(seen) + dy * Math.cos(seen);
  if (snap || C.hands <= 0.1) {
    if (two) J.one = -1;
    else {
      let one = lat > 0 ? 0 : 1;
      // The engine's choice stands unless it would cross his whole body.
      const told = hand === "left" ? 0 : hand === "right" ? 1 : -1;
      if (told >= 0 && (told ? -lat : lat) > -0.12 * k) one = told;
      J.one = one;
    }
    J.two = J.one < 0 ? 1 : 0;
  }
  C.one = J.one; C.two = J.two;
  C.side = J.one < 0 ? Math.sign(lat) || 1 : J.one ? -1 : 1;
  C.style = J.one >= 0 ? "swat" : up < -0.75 ? "scoop" : up > 0.45 ? "point" : up < -0.3 ? "low" : "high";
  C.S = STYLES[C.style]; C.kind = C.style;
  C.other = J.other;
  C.foeSide = J.other ? Math.sign(wrap(Math.atan2(J.ny, J.nx) - chest)) || 1 : 0;
  // Up for a high one.
  J.hop = f.T > 0.45 ? clamp((up - 0.55) * z.arm * 0.9, 0, 0.3) : 0;
  if (J.hop < 0.05) J.hop = 0;
  C.hop = J.hop; C.trunk.leg = C.side > 0 ? 1 : 0;
  // The step that brings it within an easy reach.
  const own = J.play === "pick", reach = A * (J.one < 0 ? (own ? 0.95 : 0.85) : own ? 1.15 : 1.0) - 0.3 * A * Math.min(1, Math.max(0, Math.abs(up) - 0.5));
  const lack = clamp(far - reach, 0, CONTEST.step * Math.max(1, k)) * (1 - smooth(1.6, 2.4, far / k));
  let gx = far > 1e-3 ? (dx / far) * lack : 0, gy = far > 1e-3 ? (dy / far) * lack : 0;
  // A second defender reaches from where he is.
  if (J.D && J.D.n > 1 && J.D.foes[0].id !== m.id) gx = gy = 0;
  // Close enough to lay a hand on the other man, he leans in to him.
  if (J.other && J.gap < 1.4 * k) {
    const into = gx * J.nx + gy * J.ny, room = own ? Math.max(0, J.gap - 0.6 * k) * 0.7 : Math.max(0, J.gap - 0.55 * k) * 0.85;
    if (into > room) { gx -= J.nx * (into - room); gy -= J.ny * (into - room); }
  }
  J.gx = gx; J.gy = gy;
}

export function stepDueler(C, m, F, f, dt, cut) {
  const J = C.duel;
  if (C.mode === "go") {
    if (f.air && foeOf(J.D, m.id)) going(C, J, m, F, f, dt, cut);
    else finish(C, J, m, F, f, dt);
  } else after(C, J, m, F, f, dt);
  if (J.took) { stepApart(C, m, F, f, dt, cut); apply(C, m); return; }
  if (C.mode) { stepApart(C, m, F, f, dt, cut); apply(C, m); }
}

const step = [0, 0];
function going(C, J, m, F, f, dt, cut) {
  const D = J.D, I = m.intent, q = foeOf(D, m.id), snap = cut || J.fresh;
  J.r = q.r; J.play = q.r.play || D.play;
  const left = (J.left = D.left);
  // Other layers let go of him as `left` falls from 0.9 to 0.5, so it
  // comes down over a moment however late he was called.
  C.left = cut ? left : Math.max(left, lerp(0.9, 0.45, smooth(0, Math.min(0.16, J.span * 0.45), J.age)));
  C.meetT = D.t; C.ix = I.x; C.iy = I.y;
  C.pred.x = q.x; C.pred.y = q.y; C.pred.vx = q.vx; C.pred.vy = q.vy;
  for (let i = 0; i < 3; i++) { J.at[i] = D.at[i]; C.meet[i] = D.at[i]; C.vel[i] = D.vel[i]; }
  if (D.rec.it) {
    const x = D.rec.x + D.sx - q.x, y = D.rec.y + D.sy - q.y, n = Math.hypot(x, y) || 1e-3;
    J.other = D.rec.id; J.nx = x / n; J.ny = y / n; J.gap = n;
  } else { J.other = ""; J.gap = 9; }
  J.age += dt;
  plan(C, J, m, f, snap);
  if (trims(f)) { step[0] = J.gx; step[1] = J.gy; keepStep(C, m, F, f, step, q.x, q.y, left); J.gx = step[0]; J.gy = step[1]; }
  const k = Math.max(1, m.frame.k);
  const L = Math.min(CONTEST.lead, Math.max(0.14, J.span + 0.02));
  const quick = 1 - smooth(0.2, 0.4, L);
  const ok = free(I) ? 1 : 0;
  // Facing.
  const open = 1 - smooth(0.08, Math.max(0.3, L + 0.1), left);
  const goal = I.face + J.turn * lerp(open, 1, quick);
  if (cut) C.face = wrap(goal);
  else { const rate = lerp(11, 15, quick) * dt; C.face = wrap(C.face + clamp(wrap(goal - C.face) * damp(0.04, dt), -rate, rate)); }
  C.turned = wrap(C.face - I.face);
  C.chest = J.chest;
  C.twist = snap ? J.twist : C.twist + (J.twist - C.twist) * damp(0.05, dt);
  // Step.
  const w = 1 - smooth(0.08, Math.max(0.25, L), left);
  C.apart.gx = J.gx; C.apart.gy = J.gy; C.apart.ramp = w;
  if (cut) { C.ox = J.gx * w; C.oy = J.gy * w; }
  else {
    const e = damp(0.05, dt);
    let mx = (J.gx * w - C.ox) * e, my = (J.gy * w - C.oy) * e;
    const lim = (2.8 + 0.2 * I.speed) * k * dt, l = Math.hypot(mx, my);
    if (l > lim) { mx *= lim / l; my *= lim / l; }
    C.ox += mx; C.oy += my;
  }
  // Hands up at once, so they are there before the ball is.
  const rise = Math.min(CONTEST.rise, L * 0.5);
  const near = (J.near = 1 - smooth(1.7, 2.4, C.far / k));
  const hands = clamp((L - left) / rise, 0, 1) * near;
  const body = (1 - smooth(L * 0.5, L + 0.12, left)) * near, eyes = 1 - smooth(L, L + 0.3, left);
  if (cut) { C.hands = hands; C.body = body; C.eyes = eyes; C.live = ok; }
  else {
    C.live = toward(C.live, ok, dt / 0.1, dt / 0.2);
    C.hands = toward(C.hands, hands, dt / Math.max(0.07, Math.min(rise, left * 0.7)), dt / 0.2);
    C.body = toward(C.body, body, dt / Math.max(0.08, Math.min(0.16, left * 0.7)), dt / 0.25);
    C.eyes = toward(C.eyes, eyes, dt / 0.1, dt / 0.3);
  }
  C.reach = clamp(1 - left / L, 0, 1);
  C.lock = 1 - smooth(0.05, 0.3, left);
  // The free hand goes to the other man when he is beside him.
  const brace = J.one >= 0 && J.other ? (1 - smooth(0.95, 1.3, J.gap / k)) * (1 - smooth(L * 0.4, L, left)) : 0;
  J.brace = cut ? brace : toward(J.brace, brace, dt / 0.15, dt / 0.2);
  C.duelAt = D.aim;
  C.aims = 1;
  C.fresh = J.fresh = false;
}

function finish(C, J, m, F, f, dt) {
  const I = m.intent, D = J.D;
  C.t = 0; J.left = 0; C.face0 = C.face; C.aim = null; C.aims = 0; C.duelAt = null;
  closePart(J, C, m, F, f);
  J.set = false;
  if (!f.air && f.taker === m.id && I.ball.held) {
    // His ball: the catcher's own hold takes it from here.
    J.took = true; J.kind = "pick";
    const z = sizeOf(m.sk);
    if (C.style === "swat") { C.style = C.g.up < -0.3 ? "low" : "high"; C.S = STYLES[C.style]; C.kind = C.style; }
    C.keepS = C.S;
    if (J.posed) { C.c = J.hand.slice(); C.relSet = true; }
    else { C.relSet = false; C.rebuilt = !f.seen; }
    C.aimT = C.trunk.twist; C.aimH = C.trunk.hips; C.aimP = C.trunk.pitch; C.aimR = C.trunk.roll;
    C.aimX = C.trunk.shift[0]; C.aimY = C.trunk.shift[1]; C.aimZ = C.trunk.shift[2];
    C.hop = Math.min(J.hop, 0.3 * z.leg);
    takeHeld(C, m, F, f, J.at);
    if (!f.seen) { C.t = f.since; C.hands0 = 1; C.two0 = 1; C.one = -1; C.two = 1; C.rebuilt = true; }
    return;
  }
  if (J.kind === "pick") J.kind = "miss";
  C.mode = "miss"; C.set = false;
  C.miss = f.taker ? "taken" : "off";
  C.hands0 = C.hands;
  if (C.hands * C.live < 0.05) C.mode = "out";
  C.follow.missed = true; missDt(C, F, dt);
  // While he fights for a caught ball the chase waits.
  C.round = J.kind === "catch" ? C.foeSide || 1 : 0;
  if (J.kind === "miss") J.w = 0;
  // Which way the hand carries on through the ball.
  const o = D.out, sp = Math.hypot(o[0], o[1], o[2]);
  let tx = J.at[0] - I.x, ty = J.at[1] - I.y;
  const tn = Math.hypot(tx, ty) || 1;
  tx /= tn; ty /= tn;
  // Mostly down, leaning the way the ball went off.
  let tz = -1;
  if (sp > 0.5) {
    tx = lerp(tx, o[0] / sp, 0.5); ty = lerp(ty, o[1] / sp, 0.5);
    tz = -1 + 0.4 * clamp(o[2] / sp, -1, 0.5);
    const h = Math.hypot(tx, ty);
    if (h > 0.6) { tx *= 0.6 / h; ty *= 0.6 / h; }
  } else { tx *= 0.6; ty *= 0.6; }
  J.thru[0] = tx; J.thru[1] = ty; J.thru[2] = tz;
  J.lunge = J.kind === "contest" && J.other ? clamp((J.gap - 0.95) * 0.5, 0, 0.2 * Math.max(1, m.frame.k)) : 0;
  J.px = C.ox; J.py = C.oy;
}

const span = (J) => (J.kind === "catch" ? CONTEST.fight + 0.2 : J.kind === "breakup" ? CONTEST.down + 0.04 : J.kind === "contest" ? CONTEST.down + 0.04 : CONTEST.down - 0.04);

function after(C, J, m, F, f, dt) {
  const I = m.intent;
  dt = missDt(C, F, dt);
  C.t += dt;
  const t = C.t, ok = free(I) ? 1 : 0, L = span(J);
  C.live = toward(C.live, ok, dt / 0.15, dt / 0.2);
  if (C.mode === "miss") {
    const from = J.kind === "catch" ? CONTEST.fight : L * 0.4;
    C.hands = Math.min(C.hands, C.hands0 * (1 - smooth(from, L, t)));
    C.body = Math.min(C.body, 1 - smooth(L * 0.5, L + 0.25, t));
    C.eyes = Math.min(C.eyes, 1 - smooth(L * 0.7, L + 0.3, t));
    if (t > CONTEST.fight + 0.1) C.round = 0;
    if (t > L + 0.3) { C.mode = "out"; C.round = 0; J.w = 0; }
  } else {
    C.hands = toward(C.hands, 0, 0, dt / 0.15); C.body = toward(C.body, 0, 0, dt / 0.25); C.eyes = toward(C.eyes, 0, 0, dt / 0.3);
  }
  J.brace = Math.min(J.brace, 1 - smooth(L * 0.4, L, t));
  const hold = 1 - smooth(0.1, L + 0.1, t);
  if (hold < 1) {
    const d = wrap(I.face - C.face), rate = 6 * dt * (1 - hold);
    C.face = wrap(C.face + clamp(d * damp(0.1, dt) * (1 - hold) + Math.sign(d) * Math.min(Math.abs(d), 0.6 * dt), -rate, rate));
  }
  C.turned = wrap(C.face - I.face);
  // Into him on a collision, then home.
  const push = J.lunge * smooth(0, 0.07, t) * (1 - smooth(0.15, 0.6, t));
  const home = 1 - smooth(0.12, 0.9, t);
  C.ox = J.px * home + J.nx * push; C.oy = J.py * home + J.ny * push;
  if (C.mode === "out" && Math.abs(C.turned) < 0.01 && Math.hypot(C.ox, C.oy) < 0.01 && !apartOn(C.apart) && !C.hands && !C.body && !C.eyes) resetCatcher(C);
}

// ---------------------------------------------------------------- pose
const hopAt = (hop, u) => { if (hop <= 0) return [0, 0.1]; const half = Math.sqrt((2 * hop) / 10.7) + 0.05, x = (u + 0.02) / half; return [Math.abs(x) < 1 ? hop * (1 - x * x) : 0, half]; };

// The other man's shoulders and ball, in this man's rig space.
function otherOf(J, m, F) {
  if (!J.other) return null;
  const o = F.last(J.other);
  if (!o || o.intent.eyes) return null;
  return o;
}

export function poseDueler(C, m, F, f, dt) {
  const J = C.duel;
  if (C.follow.missed) dt = C.follow.dt;
  const { sk, base, fk } = m, z = sizeOf(sk), A = z.arm, o = C.trunk, live = C.live, cut = m.cut;
  const go = C.mode === "go", u = go ? -J.left : C.t, w = C.body * live;
  // Where the ball will be from him when it arrives.
  const ahead = go ? [J.at[0] - (C.pred.x - C.ix) - (J.gx - C.ox), J.at[1] - (C.pred.y - C.iy) - (J.gy - C.oy), J.at[2]] : J.at;
  const ball = toLocal(m.frame, ahead);
  const other = otherOf(J, m, F);
  const om = other ? toLocal(m.frame, toWorld(other.frame, midOf(other.fk))) : null;
  const [lift, half] = hopAt(J.hop, u);
  if (w > 1e-3) {
    const mid = midOf(fk), hip = hipYaw(fk);
    let twist, hips, pitch, roll, sx, sy, sz;
    if (go || !J.posed) {
      let g = wrap(J.chest - m.frame.face - hip);
      J.lag = wrap(g - wrap(J.chest - m.frame.face));
      // Under way, the chest stays round the side it went.
      if (Math.abs(g) > 2.2 || (!cut && C.posed && C.body > 0.3 && g * J.way < -1.3)) {
        if (!J.way) J.way = Math.abs(J.off) > 0.8 ? Math.sign(J.off) : Math.sign(g) || 1;
        if (g * J.way < 0) g += J.way * 2 * Math.PI;
      } else J.way = Math.sign(g);
      hips = clamp(g - clamp(g, -0.95, 0.95), -0.6, 0.6);
      twist = clamp(g - hips, -1.05, 1.05);
      const ch = qa(UP, hip + hips + twist), r = qv(qi(ch), sub(ball, mid));
      const flat = Math.hypot(r[0], r[2]), up = (ball[1] - J.hop - mid[1]) / A;
      // Further after a ball that is the other man's.
      const more = J.play === "pick" ? 0 : 1, near = lerp(0.35 + 0.05 * more, 1, C.lock);
      const over = Math.max(0, flat - ((J.one < 0 ? 0.7 : 0.85) - 0.1 * more) * A);
      const dx = flat > 1e-3 ? r[0] / flat : 0, dz = flat > 1e-3 ? r[2] / flat : 1;
      const lean = clamp(over / A, 0, 0.8 + 0.1 * more) * near;
      pitch = 0.1 + (0.5 + 0.1 * more) * lean * dz + 0.45 * smooth(-0.4, -1.2, up) - 0.12 * smooth(0.3, 1, up);
      roll = (0.4 + 0.08 * more) * lean * dx;
      const sh = qv(ch, [dx * lean * (0.15 + 0.05 * more), 0, dz * lean * (0.15 + 0.05 * more)]);
      sx = sh[0]; sz = sh[2];
      const tall = clamp(z.pelvis - fk.gp[4], 0, 0.12 * z.leg);
      sy = clamp((up - 0.2) * A * 0.5, -0.2 * z.leg, tall);
      // Shoulder into the man beside him.
      if (om) {
        const ex = om[0] - mid[0], ez = om[2] - mid[2], en = Math.hypot(ex, ez) || 1;
        const into = (1 - smooth(0.7, 1.2, en)) * smooth(0.25, 0, J.left) * 0.05;
        sx += (ex / en) * into; sz += (ez / en) * into;
      }
      C.aimT = twist; C.aimH = hips; C.aimP = pitch; C.aimR = roll; C.aimX = sx; C.aimY = sy; C.aimZ = sz;
    } else {
      const back = 1 - smooth(0.05, 0.4, u);
      twist = C.aimT * (1 - smooth(0.1, 0.5, u)); hips = C.aimH * back;
      pitch = lerp(0.12, C.aimP, back); roll = C.aimR * back;
      sx = C.aimX * back; sy = C.aimY * back; sz = C.aimZ * back;
      if (J.kind === "breakup") {
        // Follow the hand through.
        const k = Math.sin(Math.PI * clamp(u / 0.4, 0, 1));
        pitch += 0.22 * k; twist += -C.side * 0.3 * k; sy -= 0.04 * k;
      }
      const hit = struck(J) * joltAt(u);
      if (hit > 0) {
        const d = dirLocal(m.frame, J.nx, J.ny), ch = qa(UP, hip + hips + twist), l = qv(qi(ch), d);
        // Drives through him, then gives back.
        const drive = J.kind === "contest" ? 1 - 1.6 * smooth(0.06, 0.25, u) : -0.6;
        pitch += 0.35 * hit * drive * l[2]; roll += 0.3 * hit * drive * l[0];
        sx += d[0] * 0.08 * hit * drive; sz += d[2] * 0.08 * hit * drive;
      }
    }
    let knee = 0;
    if (J.hop > 0) {
      knee = smooth(-half - 0.1, -half * 0.1, u) * (1 - smooth(half * 0.2, half + 0.12, u)) * smooth(0.03, 0.1, J.hop);
      sy -= 0.06 * Math.exp(-(((u - half - 0.08) / 0.09) ** 2));
    }
    const e = cut || !C.posed ? 1 : damp(0.04, dt), tr = e === 1 ? 9 : 10 * dt;
    o.twist += clamp((twist - o.twist) * e, -tr, tr); o.hips += (hips - o.hips) * e;
    o.pitch += (clamp(pitch, -0.3, 0.75) - o.pitch) * e; o.roll += (clamp(roll, -0.45, 0.45) - o.roll) * e;
    o.shift[0] += (sx - o.shift[0]) * e; o.shift[1] += (sy - o.shift[1]) * e; o.shift[2] += (sz - o.shift[2]) * e;
    o.lift = lift; o.knee = knee; o.w = w;
    C.posed = true;
    layClear(C, m, F, f, o, dt);
  } else C.posed = false;

  const ew = C.eyes * live;
  if (ew > 1e-3) {
    let tgt = ball;
    if (go) tgt = mix(toLocal(m.frame, f.at), ball, smooth(0.25, 0.05, J.left));
    else if (f.loose) tgt = toLocal(m.frame, f.fall);
    else if (other && other.grip.on > 0) tgt = toLocal(m.frame, toWorld(other.frame, P(other.fk, 27)));
    lookAt(sk, fk, tgt, C.look, cut || !C.looked ? 1 : damp(0.05, dt), C.side, 2.3, NaN, cut || !C.looked ? Infinity : 9 * dt);
    C.looked = true;
    layHead(sk, base, fk, C.look, ew);
    fkOf(sk, base, fk);
  } else C.looked = false;

  const h = C.hands * live;
  if (h > 1e-3) hands(C, J, m, F, f, dt, ball, other, om, lift);
  else { C.bend.b[0] = C.bend.b[1] = null; J.bw = 0; J.arm = null; }
}

// Within reach of the hands that go there.
function reachTo(sk, c, one, size) {
  const z = sizeOf(sk), A = z.arm;
  const out = smooth(z.half * 0.8, z.half + 0.3 * A, Math.abs(c[0]));
  if (one >= 0) {
    // One hand reaches further back beside him than two can.
    const s = one ? -1 : 1, wide = z.wide + 0.15 * A, behind = smooth(z.front, -0.25 * A, c[2]) * (1 - smooth(0.1, 0.3, c[1]));
    c = [s * lerp(s * c[0], Math.max(s * c[0], wide), behind), c[1], Math.max(c[2], -0.65 * A)];
    c = mix(clearBody(sk, c, size, 0.8), c, smooth(z.wide, wide, s * c[0]) * behind);
  } else c = clearBody(sk, [c[0], c[1], Math.max(c[2], lerp(z.front, -0.3 * A, out))], size, 0.8);
  for (let pass = 0; pass < 3; pass++) for (let i = 0; i < 2; i++) {
    if (one >= 0 && one !== i) continue;
    const S = [(i ? -1 : 1) * z.half * 0.8, 0.02, 0.04], d = sub(c, S), n = len(d), max = A + (one >= 0 ? 0.16 : 0.12);
    if (n > max) c = mad(S, d, max / n);
  }
  return c;
}

// On a catch the receiver's hands have the ball: the defender's meets
// its near side, a little short of them.
function yieldTo(sk, c, one) {
  const z = sizeOf(sk), S = [one < 0 ? 0 : (one ? -1 : 1) * z.half * 0.8, 0, 0.03], d = sub(c, S), n = len(d);
  const back = 0.18 * z.arm, near = smooth(0.85, 0.6, n / z.arm);
  return mad(c, norm(mix(norm(d, FWD), [0, 1, 0], 0.3 + 0.6 * near), FWD), -back);
}

function hands(C, J, m, F, f, dt, ball, other, om, lift) {
  const { sk, base: pose, fk } = m, z = sizeOf(sk), A = z.arm, mid = midOf(fk);
  const lv = qa(UP, chestYaw(fk)), inv = qi(lv);
  const h = C.hands * C.live, w = 0.6 * smooth(0, 1, h) + 0.4 * h;
  const sg = J.one < 0 ? C.side : J.one ? -1 : 1;
  let r, spread = 0, curl = -0.1, chop = J.one >= 0 ? 1 : 0;
  if (C.mode === "go") {
    const raw = qv(inv, sub(ball, mid));
    raw[1] -= hopAt(J.hop, 0)[0] - lift;
    const goal = reachTo(sk, J.play === "catch" ? yieldTo(sk, raw, J.one) : raw, J.one, C.size);
    if (m.cut || !C.relSet) C.rel = goal;
    else {
      const cy = m.frame.face + chestYaw(fk);
      C.rel = qv(qa(UP, wrap(C.relYaw - cy)), C.rel);
      C.rel = toward3(C.rel, mix(C.rel, goal, damp(lerp(0.04, 0.008, C.lock), dt)), lerp(5, 9, C.lock) * dt);
    }
    C.relSet = true; C.relYaw = m.frame.face + chestYaw(fk);
    const G = C.rel, left = J.left;
    if (J.one >= 0) {
      // Cocked above and behind the spot, then driven onto it.
      const S = Math.min(CONTEST.strike, J.span * 0.45);
      const cock = reachTo(sk, [G[0] * 0.8 + sg * 0.15 * A, G[1] + 0.38 * A, G[2] * 0.75], J.one, C.size);
      const ready = [sg * 0.4 * A, -0.1 * A, 0.5 * A];
      const up = smooth(0, 0.6, C.reach), x = clamp(1 - left / S, 0, 1);
      r = mix(mix(ready, cock, up), G, x * x * (1.6 - 0.6 * x));
      curl = 0.05;
    } else {
      const ready = [0.5 * G[0], lerp(-0.2 * A, G[1], 0.5), 0.5 * A];
      const x = clamp(C.reach / 0.97, 0, 1);
      r = mix(ready, G, 0.5 * smooth(0, 1, x) + 0.5 * x);
      spread = 0.1 * A * smooth(0.02, 0.2, left);
    }
    J.posed = true;
  } else {
    if (!J.set) {
      J.set = true;
      const met = qv(inv, sub(ball, mid)), now = reachTo(sk, J.kind === "catch" ? yieldTo(sk, met, J.one) : met, J.one, C.size);
      // The last frame in the air may have stopped just short of it.
      const was = qv(inv, sub(J.hand, mid));
      J.c0 = C.relSet && J.posed ? toward3(was, mix(was, now, 0.7), 0.08) : now;
      J.face = m.frame.face + chestYaw(fk);
      C.rel = J.c0;
      J.held = J.c0;
      // How near his shoulder the hand met it.
      J.room = J.one >= 0 ? dist(J.c0, qv(inv, sub(P(fk, sk.sides[J.one].arm.a), mid))) : 0;
    }
    const c0 = qv(qa(UP, clamp(wrap(J.face - (m.frame.face + chestYaw(fk))), -1, 1)), J.c0), t = C.t;
    const low = [sg * 0.3 * A, -0.75 * A, 0.45 * A];
    if (J.kind === "breakup") {
      // On through where the ball was, and down.
      const d = norm(qv(inv, dirLocal(m.frame, J.thru[0], J.thru[1], J.thru[2])), [0, -1, 0.3]);
      const thru = reachTo(sk, mad(c0, d, 0.6 * A), J.one, C.size);
      const end = [c0[0] * 0.5 + d[0] * 0.3 * A - sg * 0.15 * A, Math.min(c0[1] - 0.6 * A, -0.7 * A), Math.max(0.5 * A, c0[2] * 0.75)];
      const x = clamp(t / 0.28, 0, 1);
      r = bez(c0, mad(c0, sub(thru, c0), 1.1), end, 0.5 * x + 0.5 * (1 - (1 - x) * (1 - x)));
      curl = 0.15; chop = 1;
    } else if (J.kind === "contest") {
      // Knocked off the ball by the collision.
      const x = smooth(0, 0.3, t);
      r = mix(c0, [c0[0] * 0.6 + sg * 0.2 * A, c0[1] - 0.6 * A, Math.max(0.4 * A, c0[2] * 0.7)], x);
      spread = 0.15 * A * smooth(0, 0.12, t); curl = 0.2;
    } else if (J.kind === "catch") {
      // A hand on it as the receiver rips it away.
      let on = c0;
      if (other && other.grip.on > 0) {
        on = reachTo(sk, yieldTo(sk, qv(inv, sub(toLocal(m.frame, toWorld(other.frame, P(other.fk, 27))), mid)), J.one), J.one, C.size);
        on = toward3(c0, on, 0.45 * A + 0.05);
        // No further back beside him than he met it.
        on = [on[0], on[1], Math.max(on[2], Math.min(c0[2], 0.3 * A))];
      } else on = J.held;
      J.held = m.cut || t <= 0 ? on : toward3(J.held, mix(J.held, on, damp(0.035, dt)), 4 * dt);
      const held = mix(c0, J.held, smooth(0, 0.1, t));
      r = mix(held, low, smooth(CONTEST.fight - 0.04, CONTEST.fight + 0.2, t));
      curl = lerp(0.05, 0.35, smooth(0, 0.1, t)); chop *= 1 - 0.5 * smooth(0, 0.12, t);
    } else {
      r = mix(c0, low, smooth(0.02, 0.3, t));
      curl = 0.25;
    }
    if (J.one >= 0) {
      const sh = qv(inv, sub(P(fk, sk.sides[J.one].arm.a), mid));
      const least = lerp(Math.min(J.room, 0.55 * A), 0.55 * A, smooth(0, 0.15, t));
      r = add(sh, unfolded(sub(r, sh), least, norm([sg * 0.4, -0.2, 0.9])));
    }
    if (J.kind !== "breakup" && !m.cut && t > 0) r = toward3(C.rel, mix(C.rel, r, damp(0.02, dt)), 6 * dt);
    C.rel = r;
    J.posed = true;
  }
  const c = add(mid, qv(lv, r));
  J.hand[0] = c[0]; J.hand[1] = c[1]; J.hand[2] = c[2];
  C.c = c; C.at = r;
  const after = C.mode !== "go";
  // Past the touch an elbow swings round more slowly.
  C.bend.dt = after ? dt * 0.6 : dt; if (m.cut) { C.bend.b[0] = C.bend.b[1] = null; J.arm = null; }
  const S = J.one >= 0 ? STYLES.high : C.S;
  const yaw = clamp(Math.atan2(r[0], Math.max(0.2, r[2])), -1.2, 1.2) * 0.6;
  const L = qm(lv, qm(qa(UP, yaw), qa(LEFT, -0.35 * smooth(0, 0.8, r[1] / A))));
  for (let i = 0; i < 2; i++) {
    const s = i ? -1 : 1, sh = P(fk, sk.sides[i].arm.a);
    const via = add(mid, qv(lv, [s * 0.3 * A, -0.45 * A, 0.5 * A]));
    if (J.one < 0 || J.one === i) {
      let out = norm(qv(L, mirror(S.hand.out, i))), along = norm(qv(L, mirror(S.hand.along, i)));
      let el = norm(qv(lv, mirror(S.elbow, i)));
      const across = smooth(0.1, 0.5, (-s * r[0]) / A);
      if (across > 0) el = norm(mix(el, qv(lv, [s * 0.1, -0.9, 0.4]), across));
      if (chop > 0) {
        // Fingers on along the arm, palm down through the ball.
        const to = sub(c, sh), side = qv(lv, [s, 0, 0]);
        // Close to the shoulder that way is unsure, so lean forward and up.
        let arm = norm(mad(to, qv(lv, [s * 0.3, 0.4, 0.85]), Math.max(0, 0.6 * A - len(to))), FWD);
        if (after && J.arm) arm = norm(toward3(J.arm, arm, 9 * dt), arm);
        J.arm = arm;
        const palmUp = norm(perp(add(mul(UP, 0.8), mul(side, 0.6)), arm), side);
        out = norm(mix(out, palmUp, chop), out); along = norm(mix(along, arm, chop), along);
        el = norm(mix(el, qv(lv, [s * 0.8, -0.5, -0.3]), chop * (1 - across)), el);
      }
      const H = handOn(sk, i, c, out, along, C.size, spread - 0.03 * chop);
      const n = dist(sh, H.wrist) / A;
      layClav(sk, pose, fk, i, (0.3 + 0.15 * across) * smooth(0.7, 1.05, n) * w, 0.22 * smooth(0.1, 0.7, r[1] / A) * w);
      layArm(sk, pose, fk, i, H.wrist, H.q, el, curl, w, via, C.bend);
    } else if ((J.brace * C.live > 1e-3 || J.bw > 1e-3) && (om || J.bw > 1e-3)) {
      // The other hand on the receiver's body.
      let want = 0;
      if (om) {
        const d = sub(om, sh), flat = Math.hypot(d[0], d[2]) || 1;
        const back = Math.min(flat * 0.6, sizeOf(other.sk).wide + 0.04);
        const v = sub([om[0] - (d[0] / flat) * back, om[1] - 0.12, om[2] - (d[2] / flat) * back], sh), n = len(v);
        const able = 1 - smooth(1.0, 1.35, n / A);
        const rel = qv(inv, v), way = qv(inv, d), front = smooth(-0.3, 0.1, way[2] / A) * (1 - smooth(0.3, 0.7, (-s * way[0]) / A));
        want = J.brace * C.live * able * front;
        // Once the ball is there it only lets go.
        if (after && !m.cut && C.t > 0.05) want = Math.min(want, J.bw);
        const goal = unfolded(n > A ? mul(rel, A / n) : rel, 0.6 * A, norm([s * 0.5, -0.3, 0.8]));
        J.bt = m.cut || J.bw <= 1e-3 ? goal : toward3(J.bt, mix(J.bt, goal, damp(after ? 0.06 : 0.04, dt)), (after ? 2.5 : 4) * dt);
      }
      J.bw = m.cut ? want : toward(J.bw, want, dt / 0.16, dt / 0.2);
      const bw = Math.min(J.bw, C.live);
      if (bw > 1e-3) {
        const v = qv(lv, J.bt), dir = norm(v, FWD), T = add(sh, v);
        const palm = norm([v[0], 0, v[2]], FWD), fing = norm(perp(add(UP, mul(dir, 0.5)), palm), UP);
        // Out by way of a point below and outside the shoulder.
        const by = add(sh, qv(lv, [s * 0.25 * A + J.bt[0] * 0.5, -0.6 * A, J.bt[2] * 0.5 + 0.15 * A]));
        layArm(sk, pose, fk, i, mad(T, fing, -0.06), handQ(sk.sides[i], fing, palm), norm(qv(lv, [s * 0.7, -0.7, -0.2])), 0.1, smooth(0, 1, bw), by, C.bend);
      } else C.bend.b[i] = null;
    } else C.bend.b[i] = null;
  }
  fkOf(sk, pose, fk);
}
