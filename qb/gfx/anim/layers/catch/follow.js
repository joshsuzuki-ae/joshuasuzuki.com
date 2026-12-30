// Turning after a missed pass: the clock it runs on, which way round he
// goes, the way home, and keeping his head on the same side as his body.
import { at } from "../../skeleton.js";
import { clamp, lerp, wrap, smooth, damp } from "../../locomotion/math.js";
import { chestYaw, lookAt } from "./body.js";
import { looseAt } from "./drawn.js";
import { hypot2 } from "../../locomotion/hypot.js";

const TURN = 2 * Math.PI;
const AHEAD = 0.5; // seconds after the miss his turn is laid out for
const NECK = 1.25; // as far as lookAt() turns the head

export function resetFollow(C) {
  const W = (C.follow ||= {});
  W.missed = W.moved = W.tail = W.going = W.gset = false;
  W.dt = W.still = W.vx = W.vy = W.sp = W.d = W.rot = W.home = W.g = W.over = 0;
}

// Seconds a miss moves on this frame. After the whistle the picture's
// clock is handed out; the miss keeps to the play's own, so a slowed
// replay slows it too and a long frame after a pause does not run it
// ahead of the live tail. A clock that has stopped at its end leaves it
// the picture's clock again.
export function missDt(C, F, dt) {
  const W = C.follow, tail = F.play.incompleteTail;
  const live = !F.tape && !F.ctx.replay && !!tail && !!tail.active && F.ctx.playDt !== undefined;
  if (!W.missed || !(F.tape || live) || F.play.phase !== "dead") return (W.dt = dt);
  const s = (live ? F.ctx.playDt : F.shift) || 0;
  if (s > 0) {
    W.moved = true; W.still = 0;
    return (W.dt = Math.min(s, 0.1));
  }
  if (dt <= 0) return (W.dt = 0);
  // A tape stepped in whole frames stands still between them.
  if (W.moved && W.still < 0.05) { W.still += dt; return (W.dt = 0); }
  return (W.dt = dt);
}

// His velocity as drawn. Intent drops it after the whistle on a tape,
// though the incompletion tail carries him on.
function pace(W, m, F) {
  const I = m.intent, it = m.it, s = F.play, tail = s.incompleteTail;
  W.tail = !!tail && s.phase === "dead" && (tail.active || !!F.ctx.replay);
  if (W.tail && F.ctx.replay && !it.v) { W.vx = it.p.vx || 0; W.vy = it.p.vy || 0; }
  else { W.vx = I.vx; W.vy = I.vy; }
  W.sp = hypot2(W.vx, W.vy);
}

// Seconds' worth of his present speed he covers between `t` and AHEAD.
function carry(W, t) {
  const left = AHEAD - t;
  if (left <= 0 || W.sp < 0.05) return 0;
  if (!W.tail) return Math.min(left, 0.25);
  // The tail eases him out of his stride, gently at first
  // (fp/js/incompletion-tail.js).
  let v = W.sp, dist = 0;
  const a = Math.min(left, Math.max(0, 0.22 - t));
  for (let i = 0; i < 2; i++) {
    const span = i ? left - a : a, dec = i ? 7.2 : 3;
    if (span <= 0 || v <= 0) continue;
    const run = Math.min(span, v / dec);
    dist += v * run - 0.5 * dec * run * run;
    v = Math.max(0, v - dec * span);
  }
  return dist / W.sp;
}

const spot = [0, 0, 0];
// Heading from where he will be to where the loose ball comes down.
function bearing(C, m, F, f) {
  const W = C.follow, I = m.intent;
  pace(W, m, F);
  const go = carry(W, C.t);
  let bx = f.rest[0], by = f.rest[1];
  if (f.run) {
    // What he sees while he turns lies between where it is then and
    // where it ends up.
    looseAt(f.run, Math.max(AHEAD, Math.min(C.t, 1.2)), spot);
    bx = lerp(spot[0], bx, 0.5); by = lerp(spot[1], by, 0.5);
  }
  let dx = bx - I.x - C.ox - W.vx * go, dy = by - I.y - C.oy - W.vy * go;
  // Down at his feet, it is still the way the ball was going.
  const push = Math.max(0, 1 - hypot2(dx, dy));
  dx += f.ux * push; dy += f.uy * push;
  return Math.atan2(dy, dx);
}

// Mostly the shorter way for the head, which leads; the body has a say.
function cost(c, head, chest, game) {
  return Math.abs(c - head) + 0.5 * Math.abs(c - chest) + 0.35 * Math.abs(c) + 0.15 * Math.abs(c - game) + 3 * Math.max(0, Math.abs(c) - 3.5);
}

// Settles which way round he goes after it.
export function beginFollow(C, m, F, f) {
  const W = C.follow, I = m.intent;
  const d = wrap(bearing(C, m, F, f) - C.face0);
  // Where his chest and head already point.
  const chest = clamp(wrap(m.frame.face + chestYaw(m.fk) - C.face0), -1.4, 1.4);
  const head = chest + (C.looked ? C.look.yaw : 0);
  const game = wrap(I.face - C.face0);
  const up = d >= 0 ? d : d + TURN, down = up - TURN;
  W.d = cost(up, head, chest, game) <= cost(down, head, chest, game) ? up : down;
  C.round = Math.sign(W.d) || C.side;
}

// The way home from `from` (radians turned since the miss) to the game's
// heading: back the way he came rather than on round in a full turn.
export function wayHome(from, to) {
  let h = wrap(to - from);
  const alt = h - (Math.sign(h) || 1) * TURN;
  if (Math.abs(from + h) > 3.5 && Math.abs(from + alt) < Math.abs(from + h) && Math.abs(alt) < 4.4) h = alt;
  return h;
}

// He comes round after the ball that got away, as far as his stride
// allows, and only then back to the game's heading.
export function turnAfter(C, m, F, f, dt, len) {
  const W = C.follow, I = m.intent, t = C.t;
  W.rot += wrap(C.face - C.face0 - W.rot);
  W.d += wrap(bearing(C, m, F, f) - C.face0 - W.d);
  // Should it end up far round the other way, take the shorter one.
  if (Math.abs(W.d - W.rot) > 4.6 && !W.going) { W.d -= Math.sign(W.d - W.rot) * TURN; C.round = Math.sign(W.d) || C.round; W.gset = false; }
  const most = lerp(C.def ? 1.4 : 2.6, 0.9, smooth(3.5, 8.5, I.speed));
  const want = clamp(W.d - clamp(W.d, -0.35, 0.35), -most, most);
  C.watch += clamp((want - C.watch) * damp(0.1, dt), -5.5 * dt, 5.5 * dt) * smooth(0.04, 0.22, t);
  const back = smooth(len * 0.95, len + 0.75, t);
  const game = wrap(I.face - C.face0);
  if (back > 0) {
    if (W.going) W.home += wrap(game - C.watch - W.home);
    // The game turning on ahead of him, or jumping round, must not wind
    // him up either.
    const end = C.watch + W.home, left = end - W.rot;
    if (!W.going || Math.abs(left) > 4.6 || (Math.abs(end) > 4.4 && Math.abs(left) > 1.2 && left * end > 0)) {
      W.going = true;
      W.home = W.rot + wayHome(W.rot, game) - C.watch;
      C.home = Math.sign(C.watch + W.home - W.rot) || 1;
    }
  }
  const rate = lerp(5.5, 4.5, back) * dt;
  W.rot += clamp(C.watch + W.home * back - W.rot, -rate, rate);
  C.face = wrap(C.face0 + W.rot);
  C.turned = wrap(C.face - I.face);
}

// The rest of the way home once the miss is over, kept on its side.
export function homeLeft(C, I) {
  const W = C.follow, h = wrap(I.face - C.face);
  if (!W.going) return h;
  W.rot += wrap(C.face - C.face0 - W.rot);
  if (h * C.home < -2.4 && Math.abs(W.rot + h + C.home * TURN) < 4.4) return h + C.home * TURN;
  return h;
}

// Head after a miss: round the same way as the body.
export function lookAfter(C, m, tgt, k, dt) {
  const W = C.follow, { sk, fk } = m, c = chestYaw(fk), eye = at(fk, 6, sk.head.eye);
  const dx = tgt[0] - eye[0], dz = tgt[2] - eye[2];
  const raw = wrap(Math.atan2(dx, dz) - c);
  // What is left of the body's turn, seen from the chest.
  const left = W.d - W.rot - c;
  let g;
  if (!W.going) {
    // Early on, and with the ball under his chin, the eyes go where the
    // body is headed.
    const lead = Math.max(smooth(0.9, 0.3, hypot2(dx, dz)), 0.6 * (1 - smooth(0.05, 0.3, C.t)));
    g = left + wrap(raw - left) * (1 - lead);
    if (W.gset && Math.abs(g - W.g) > 3) g = W.g + wrap(g - W.g);
  } else {
    g = W.gset ? W.g + wrap(raw - W.g) : left + wrap(raw - left);
    if (Math.abs(g) > 4.2) g -= Math.sign(g) * TURN;
  }
  W.g = g; W.gset = true;
  lookAt(sk, fk, tgt, C.look, k, 0, 2.3, g, k >= 1 ? Infinity : 16 * dt);
}

// Head while the ball is on its way: over the shoulder his body opens to.
export function lookAhead(C, m, tgt, k, dt) {
  const W = C.follow, { sk, fk } = m, c = chestYaw(fk), eye = at(fk, 6, sk.head.eye);
  const dx = tgt[0] - eye[0], dz = tgt[2] - eye[2], far = hypot2(dx, dz);
  // The way his chest is going to come round.
  const open = C.off + C.pull;
  let way = Math.abs(open) > 1.2 ? Math.sign(open) : 0;
  if (!way) {
    const come = wrap(C.chest - m.frame.face - c);
    way = Math.abs(come) > 1.2 ? Math.sign(come) : 0;
  }
  let g = wrap(Math.atan2(dx, dz) - c);
  if (k >= 1 || !W.over) {
    if (way && g * way < -2.3) g += way * TURN;
  } else if (Math.abs(g) > 1.6) {
    // Held over the shoulder it is on, unless the body plainly goes the
    // other way or the ball has come well round.
    const held = W.over, lim = way === held ? 1.9 : way === -held ? 2.9 : 2.5;
    if (g * held < -lim) g += held * TURN;
    else if (way === -held && g * way < -2.6) g += way * TURN;
  }
  // A ball right at his face says little about which way to look.
  if (k < 1 && far < 0.45 && C.left < 0.2) g = lerp(C.look.yaw, clamp(g, -NECK, NECK), smooth(0.1, 0.45, far));
  if (Math.abs(g) > 0.3) W.over = Math.sign(g);
  lookAt(sk, fk, tgt, C.look, k, 0, 2.3, g, k >= 1 ? Infinity : 14 * dt);
}
