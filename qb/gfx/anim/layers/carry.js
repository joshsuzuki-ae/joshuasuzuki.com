// Running with the ball: tucked high and tight in one arm, upright in the
// open, cutting and dodging on the way (carry/run.js), and answering the
// nearest tackler with a stiff arm or by covering up behind a lowered
// shoulder. See index.js for the hooks a layer may have.
import { fkOf, blend } from "../skeleton.js";
import { norm } from "../vec.js";
import { clamp, lerp, wrap, smooth, damp, spring, qnlerp } from "../locomotion/math.js";
import { ARM, chestYaw, hipYaw } from "./catch/body.js";
import { bendTrunk, strideOf, tuck, freeArm, balanceArm } from "./carry/pose.js";
import { createRun, resetRun, stepRun, inMesh, tackled, tiedUp, isRun, keepStep, hash, saltOf, idSalt, stays, coming, moveSoon, meetAt, STAY, SETTLE } from "./carry/run.js";
import { createShove, resetShove, aimShove, reaim, holds, shoveWay } from "./carry/shove.js";

const IN = 0.3, OUT = 0.45; // seconds to take him and to let him go
const FREE = new Set(["", "catch", "shoved", "shed"]);
const TIED = new Set(["block", "set", "help", "chip"]); // contact kinds of a man tied up in a block
const sp = () => ({ x: 0, v: 0 });
const ease = (x) => { x = clamp(x, 0, 1); return x * x * x * (x * (x * 6 - 15) + 10); };
const ramp = (v, g, up, down, dt) => clamp(g, v - dt / down, v + dt / up);
// Like ramp, gathering and shedding pace so a change of mind is no jolt.
function glide(R, g, up, down, dt) {
  if (!(dt > 0)) return;
  const n = Math.max(1, Math.ceil(dt * 120 - 1e-6)), h = dt / n, acc = 60;
  for (let i = 0; i < n; i++) {
    const d = g - R.cover, most = Math.min(Math.sqrt(2 * acc * Math.abs(d)), Math.abs(d) / h);
    R.pace += clamp(clamp(Math.sign(d) * most, -1 / down, 1 / up) - R.pace, -acc * h, acc * h);
    const x = R.cover + R.pace * h;
    if (x <= 0 || x >= 1) { R.cover = clamp(x, 0, 1); R.pace = 0; }
    else if (Math.abs(g - x) < 1e-3 && Math.abs(R.pace) < 1) { R.cover = g; R.pace = 0; }
    else R.cover = x;
  }
}

export const createRunner = () => ({
  w: 0, body: 0, on: false, move: "", foe: null, shoved: null, held: 0, rest: 0, broken: false,
  stiff: 0, cover: 0, aim: sp(), far: sp(), side: sp(), ride: 0, yaw: 0,
  bend: { b: [null, null], dt: 0 }, into: null, dt: 0, size: 0, share: 1,
  // `act` names the cut, jump cut, juke or spin under way; `run` holds his
  // running body.
  act: "", run: createRun(), stamp: false, byHead: false, brace: 1, braced: false, told: false, pace: 0, shovedOnce: false, shove: createShove(), asked: null, askedAt: -9, bal: { b: [null, null], dt: 0 },
});
function reset(R) {
  R.w = R.body = 0; R.on = false; R.move = ""; R.foe = R.shoved = null; R.held = R.rest = 0; R.ride = 0;
  R.stiff = R.cover = R.pace = 0; R.aim.x = R.aim.v = R.side.x = R.side.v = R.far.v = 0; R.far.x = 2;
  R.bend.b[0] = R.bend.b[1] = null; R.bal.b[0] = null; R.told = false; R.braced = false; R.shovedOnce = false;
  resetShove(R.shove); R.asked = null; R.askedAt = -9;
}

// Whether he runs with the ball secured.
function carries(m, F) {
  const I = m.intent, s = F.play, b = s.ball;
  if (!b || !I.ball.held || I.eyes || I.down || !m.anim || s.phase === "dead" || s.phase === "presnap") return false;
  if (b.state !== "carried" && !(b.state === "held" && I.kind === "carry" && m.it.p === s.qb)) return false;
  if ((m.qb && m.qb.on) || (m.pass && m.pass.on)) return false;
  return I.ball.style === "tuck" && I.ball.both < 0.5 && FREE.has(I.why) && !I.hands.press;
}

// How pressing tackler `it` is for carrier `c`, 0..1, from the gap between
// them and how soon it closes. `k` is the size the figures are drawn at.
export function pressing(c, it, k = 1) {
  const dx = it.x - c.x, dy = it.y - c.y, gap = Math.hypot(dx, dy), body = 0.8 * k;
  if (gap > 6 + body || gap < 1e-3) return 0;
  const vx = (c.vx || 0) - (it.p.vx || 0), vy = (c.vy || 0) - (it.p.vy || 0);
  const close = (vx * dx + vy * dy) / gap;
  let soon = 0;
  if (close > 0.5) {
    const v2 = vx * vx + vy * vy, tc = (vx * dx + vy * dy) / v2, miss = Math.hypot(dx - vx * tc, dy - vy * tc) / k;
    soon = smooth(0.65, 0.3, Math.max(0, gap - body) / close) * smooth(1.9, 1, miss) * smooth(0.8, 2.5, close);
  }
  return Math.max(soon, smooth(1.9, 1.2, gap - (body - 0.8)) * smooth(-3, 0.5, close));
}

// A tackler coming at the free arm gets it; any other is met covered up.
export const moveFor = (off, speed) => (off > 0.25 && off < 1.8 && speed > 3 ? "stiff" : "cover");

const me = { x: 0, y: 0, vx: 0, vy: 0 };
const sideOf = (off) => clamp(Math.sin(off) * 1.3, -1, 1);
// Whether tackler `it` is tied up with someone other than the carrier.
function tied(it, m, F) {
  if (F.play) return tiedUp(it, m, F);
  if (it.pose && it.pose.engaged) return true;
  const o = F.last(it.p.id);
  return !!o && o.owned > 0 && !!o.took && TIED.has(o.took.kind) && o.took.partner !== m.id;
}
// In play he covers up for a hit about to land in front of him. One
// chasing from behind, or tied up a step away, leaves his arm free.
// `reach` is how far off a tackle is tried; `calm` 0..1 how little he
// minds men running alongside.
function heed(it, held, way, k, reach, calm) {
  const dx = it.x - me.x, dy = it.y - me.y, d = Math.hypot(dx, dy), gap = d - 0.8 * (k - 1);
  if (gap > 5 || d < 1e-3) return 0;
  const off = Math.abs(wrap(Math.atan2(dy, dx) - way));
  if (held) return smooth(1.25, 0.85, gap) * smooth(1.6, 1, off);
  const vx = me.vx - (it.p.vx || 0), vy = me.vy - (it.p.vy || 0), close = (vx * dx + vy * dy) / d;
  let soon = 0;
  if (close > 0.5) {
    const v2 = vx * vx + vy * vy, tc = (vx * dx + vy * dy) / v2, miss = Math.hypot(dx - vx * tc, dy - vy * tc) / k;
    const lead = lerp(0.6, 0.45, calm);
    soon = smooth(lead, lead - 0.22, Math.max(0, gap - reach) / close) * smooth(lerp(2.1, 1.5, calm), lerp(1.2, 0.8, calm), miss) * smooth(0.6, 1.8, close);
  }
  const near = smooth(reach + lerp(0.6, 0.3, calm), reach + lerp(0.2, -0.1, calm), gap) * smooth(-2.5, 0, close);
  const behind = smooth(lerp(1.6, 1.1, calm), lerp(2.1, 1.7, calm), off);
  return Math.max(soon, near) * (1 - behind);
}

// Chooses and weighs his answer to the tacklers around him.
export function read(R, m, F, dt, cut) {
  const I = m.intent, k = F.scale || 1, G = F.play ? R.run : null;
  const byHead = !!G && G.seen && I.speed > 2, face = byHead ? G.head : m.frame.face + R.yaw;
  if (byHead !== R.byHead) {
    // The same aim, read off the other heading.
    if (R.stiff > 0 && G) R.aim.x = clamp(wrap(R.aim.x + (byHead ? m.frame.face + R.yaw - G.head : G.head - m.frame.face - R.yaw)), 0.2, 1.6);
    R.byHead = byHead;
  }
  me.x = m.frame.x; me.y = m.frame.y; me.vx = I.vx; me.vy = I.vy;
  const offOf = (it) => wrap(Math.atan2(it.y - me.y, it.x - me.x) - face);
  const farOf = (it) => Math.min(4, Math.hypot(it.x - me.x, it.y - me.y) / m.frame.k);
  if (G && told(R, m, F, G, dt, cut, offOf)) return;
  // While the catch still has his hands only a recorded stiff arm is read.
  if (G && m.catcher && m.catcher.mode === "held") {
    R.stiff = ramp(R.stiff, 0, OUT_IN, 0.24, dt);
    return;
  }
  let foe = null, best = 0, mine = null, kept = 0, busy = false, still = false;
  const reach = G && F.play.physics === 2 ? 1.15 : 0.95;
  // On a run he keeps going through men he is passing, until he is slowed.
  const calm = G && G.seen && isRun(F.play, m) ? 1 - smooth(-1, -3, G.kin.accel) * (1 - G.press) : 0;
  for (const it of F.items) {
    const p = it.p;
    if (p.side === m.it.p.side || p.down > 0 || (it.pose && it.pose.kind === "down") || (G && p.id === G.beat)) continue;
    let v = G ? heed(it, false, face, k, reach, calm) : pressing(me, it, k);
    const held = v > 0 && tied(it, m, F);
    if (held) v = G ? heed(it, true, face, k, reach, calm) : v * 0.5;
    if (p.id === R.foe) { mine = it; kept = v; }
    // The man he has shoved off gets no second answer while he stays near.
    if (p.id === R.shoved && v > 0.1) { still = true; continue; }
    if (v > best) { best = v; foe = it; busy = held; }
  }
  if (!still) R.shoved = null;
  let off = mine ? offOf(mine) : 0;
  R.rest = Math.max(0, R.rest - dt);
  if (R.move) {
    R.held += dt;
    const stiff = R.move === "stiff";
    const dodging = !!G && G.free > 0.3 && G.act !== "";
    let over;
    if (stiff && G) over = !mine || dodging || !shoving(R, m, F, G, mine, off, dt);
    // A stiff arm is one shove, over once he is past. It stays out while
    // he keeps running alongside.
    else over = !mine || dodging || (stiff && ((R.held > 0.35 && (off > 2.2 || off < -0.1)) || R.held > (mine && farOf(mine) < 2 ? 1.6 : 0.8))) ||
      (kept < 0.15 && R.held > (G ? 0.3 : 0.45)) || (foe && foe !== mine && best > kept + 0.5 && R.held > 0.5);
    if (over) {
      if (stiff && mine) { R.rest = 0.6; R.shoved = R.foe; if (foe === mine) foe = null; }
      R.move = ""; R.foe = null;
    }
  }
  // A man who will stay alongside on the free side gets the stiff arm.
  const by = G && !R.move && R.rest <= 0 && I.speed > 3 ? alongside(R, m, F, G, offOf) : null;
  if (by) {
    off = offOf(by); mine = by; kept = 1; R.shovedOnce = true;
    startShove(R, m, F, by, off);
  } else if (!R.move && foe && best > 0.45 && !(G && (G.act === "juke" || G.act === "spin" || (R.shove.jab && R.stiff > 0.3)))) {
    off = offOf(foe);
    let move = G ? "cover" : moveFor(off, I.speed);
    if (move === "stiff" && (R.rest > 0 || busy)) move = "cover";
    // The arm waits until he is nearly in reach.
    if (move === "cover" || farOf(foe) < 3.3 / Math.sqrt(k)) {
      R.move = move; R.foe = foe.p.id; R.held = 0; mine = foe; kept = best;
      if (R.stiff <= 0) { R.aim.x = clamp(off, 0.2, 1.6); R.aim.v = 0; R.far.x = farOf(mine); R.far.v = 0; }
      if (R.cover <= 0) { R.side.x = sideOf(off); R.side.v = 0; }
    }
  }
  const goal = R.move ? smooth(0.15, 0.55, kept) : 0;
  const gs = R.move === "stiff" ? (G || kept >= 0.15 ? 1 : 0) : 0, gc = R.move === "cover" ? goal : 0;
  if (G) R.stiff = cut ? gs : ramp(R.stiff, gs, R.cover > 0.1 ? 0.24 : OUT_IN, R.shove.jab ? 0.24 : BACK, dt);
  else R.stiff = cut ? gs : ramp(R.stiff, gs, 0.22, 0.4, dt);
  if (cut) { R.cover = gc; R.pace = 0; }
  else if (G) glide(R, gc, 0.26, G.free > 0.3 ? 0.24 : 0.4, dt);
  else R.cover = ramp(R.cover, gc, 0.28, 0.4, dt);
  if (R.move === "stiff") {
    if (!G) { spring(R.aim, clamp(off, 0.2, 1.6), 0.08, dt); spring(R.far, farOf(mine), 0.08, dt); }
  } else if (R.move === "cover") spring(R.side, sideOf(off), 0.12, dt);
}

const OUT_IN = 0.2, BACK = 0.22; // seconds for a stiff arm to go out and come back

// A guessed stiff arm is an occasional thing, once a carry, once he has
// got going, and only at a free man who will stay alongside.
function alongside(R, m, F, G, offOf) {
  if (R.shovedOnce || !G.seen || G.act || G.press > 0.4 || G.since < 0.8) return null;
  const k = m.frame.k;
  for (let i = 0; i < F.items.length; i++) {
    const it = F.items[i], p = it.p;
    if (p.side === m.it.p.side || p.down > 0 || p.id === R.shoved || (it.pose && it.pose.kind === "down")) continue;
    if (Math.hypot(it.x - me.x, it.y - me.y) > 3 * k) continue;
    const off = offOf(it);
    if (off < 0 || off > 1.8) continue;
    if (R.asked === p.id && G.now - R.askedAt < 0.1) continue;
    if (hash(saltOf(F.play, m), idSalt(p.id)) > lerp(0.5, 0.9, smooth(1, 2.5, G.since))) continue;
    R.asked = p.id; R.askedAt = G.now;
    if (stays(G, m, it, G.now, G.now, 1.1, 0.16) >= STAY && !tied(it, m, F)) return it;
  }
  return null;
}

function startShove(R, m, F, it, off, jab = false) {
  const H = R.shove;
  R.move = "stiff"; R.foe = it.p.id; R.held = 0;
  const fresh = R.stiff <= 0;
  if (fresh) resetShove(H);
  H.on = false; H.gone = 0; H.kept = 0; H.least = 9; H.jab = jab; if (fresh) H.way = NaN; R.run.stretch = H.stretch; R.run.jab = jab ? 1 : 0;
  aimShove(H, m, F, it, 0, fresh);
  R.run.pushAt = clamp(off, 0, jab ? 2.6 : 1.8);
}

// A short, sharp stiff arm: the hand lands as he passes and comes back
// as he drops away.
function jabbing(R, m, F, G, it, off, dt, cut) {
  // Once posed, the arm is steered from the shoulder as drawn.
  const H = aimShove(R.shove, m, F, it, R.shove.posed ? 0 : dt, cut);
  if (off < -2) off += 2 * Math.PI;
  const side = off > -0.6 && off < 2.75;
  const near = side && H.far < (H.on ? 1.9 : 1.5) && H.low < 0.95;
  if (near) { H.on = true; H.gone = 0; }
  else if (H.on) H.gone += dt;
  if (H.on) { H.kept += dt; H.least = Math.min(H.least, H.far); }
  H.push = cut ? (near ? 1 : 0) : ramp(H.push, near ? 1 : 0.4, 0.08, 0.2, dt);
  G.push = H.push;
  const stretch = side ? smooth(0.85, 1.4, H.far) : 0;
  H.stretch = G.stretch = cut ? stretch : ramp(H.stretch, stretch, 0.12, 0.3, dt);
  const to = clamp(off, 0, 2.6);
  G.pushAt = cut ? to : G.pushAt + (to - G.pushAt) * damp(0.06, dt);
  // Let go once he is dropping away past the hip.
  if (H.on && H.kept > 0.12 && R.held > 0.24 && (H.far > H.least + 0.5 || H.low > 0.75)) return false;
  if (R.held < 0.26) return true;
  return H.on ? H.gone < 0.03 && H.kept < 0.26 && R.held < 0.55 : R.held < 0.36;
}

// Keeps the hand on man `it`. False once he is out of reach.
function shoving(R, m, F, G, it, off, dt, cut = false) {
  const H = aimShove(R.shove, m, F, it, dt, cut);
  const side = off > -0.45 && off < 2.25;
  const near = side && holds(H, H.on ? 0.2 : 0.1);
  if (near) { H.on = true; H.gone = 0; }
  else if (H.on) H.gone += dt;
  else if (R.held > 0.4 || (R.held > 0.1 && !coming(G, m, it, G.now, 0.3))) return false;
  H.push = cut ? (near ? 1 : 0) : ramp(H.push, near ? 1 : 0.3, 0.12, 0.2, dt);
  G.push = H.push;
  const stretch = side ? smooth(0.85, 1.2, H.far) : 0;
  H.stretch = G.stretch = cut ? stretch : ramp(H.stretch, stretch, 0.15, 0.3, dt);
  G.pushAt = cut ? clamp(off, 0, 1.8) : G.pushAt + (clamp(off, 0, 1.8) - G.pushAt) * damp(0.08, dt);
  return H.gone < 0.05 && R.held < 1.3;
}

// A stiff arm the simulation recorded. The ball rides in the right arm, so
// the left goes out at the man on that side while he stays in reach; any
// other is met covered up. `r.side` is the way the carrier goes, away
// from him.
function told(R, m, F, G, dt, cut, offOf) {
  const r = G.stiffBy;
  const end = () => {
    if (R.told) { R.told = false; if (R.move === "stiff") { R.rest = 0.6; R.shoved = R.foe; } R.move = ""; R.foe = null; }
    return false;
  };
  if (!r) return end();
  let it = null;
  const who = R.told ? R.foe : G.stiffAt;
  if (who != null) { for (const o of F.items) if (o.p.id === who) { it = o; break; } }
  else if (!R.told) {
    let best = 3.5, other = null, ob = 3;
    for (const o of F.items) {
      if (o.p.side === m.it.p.side) continue;
      const d = Math.hypot(o.x - me.x, o.y - me.y), a = offOf(o);
      if (a > -0.2 && a < 2.4) { if (d < best) { best = d; it = o; } }
      else if (d < ob) { ob = d; other = o; }
    }
    if (other && (r.side > 0 || !it)) it = other;
  }
  // With no man in view there is nothing to shove.
  if (!it) { if (R.told) G.doneSrc = r; return end(); }
  const off = offOf(it);
  // Live, a man he was covering up for may yet come into reach.
  if (R.told && R.move === "cover" && G.stiffAs === "stiff" && G.sharp && G.now <= G.meet + 0.3) startShove(R, m, F, it, off, true);
  if (!R.told) {
    let jab = G.stiffAs === "stiff" && G.sharp;
    if (G.stiffAs === "any" && F.play.physics === 2 && !G.act && !(it.p.down > 0)) {
      const at = meetAt(G, m, it, G.now, G.now, G.now + 0.5);
      if (at > G.now + 0.18) return false;
      jab = at === at && stays(G, m, it, G.now, G.now, 1.1, 0.4) < STAY;
    }
    const stiff = jab || G.stiffAs === "stiff" || (G.stiffAs === "any" && off > -0.2 && off < 1.9 && stays(G, m, it, G.now, G.now, 1.1, 0.4) >= STAY);
    // The arm goes out a moment before he comes into reach.
    if (jab ? G.stiffAs === "stiff" && G.now > G.meet + 0.3 : stiff && !coming(G, m, it, G.now, 0.18)) { if (jab) G.doneSrc = r; return false; }
    R.told = true;
    if (stiff) startShove(R, m, F, it, off, jab);
    else {
      R.move = "cover"; R.foe = it.p.id; R.held = 0;
      if (R.cover <= 0) { R.side.x = sideOf(off); R.side.v = 0; }
    }
  }
  R.held += dt;
  const gs = R.move === "stiff" ? 1 : 0, gc = 1 - gs;
  const jab = gs && R.shove.jab;
  if (gs && !(jab ? jabbing : shoving)(R, m, F, G, it, off, dt, cut)) { G.doneSrc = r; return end(); }
  R.stiff = cut ? gs : ramp(R.stiff, gs, jab ? (R.cover > 0.1 ? 0.22 : 0.2) : R.cover > 0.1 ? 0.24 : OUT_IN, BACK, dt);
  if (cut) { R.cover = gc; R.pace = 0; } else glide(R, gc, 0.24, 0.3, dt);
  if (!gs) spring(R.side, sideOf(off), 0.12, dt);
  return true;
}

// Bracing for a hit is laid over the stride for tacklers well off. He
// keeps most of his own carriage until he covers up.
function unbrace(R, m, dt, cut) {
  const G = R.run;
  if (!((m.owned > 0 || m.leaving > 0) && m.over && m.took && m.took.kind === "anticipate")) return;
  const w = ease(G.w) * m.wL;
  const keep = lerp(1, 0.15 + 0.4 * ease(R.cover), w);
  if (!(G.let && G.gone <= SETTLE && R.braced)) R.brace = cut || !R.braced ? keep : R.brace + (keep - R.brace) * damp(0.06, dt);
  R.braced = true;
  if (R.brace > 0.995) return;
  const P = m.pose.p, B = m.base.p, dx = P[0] - B[0], dz = P[2] - B[2];
  blend(m.pose, m.base, m.pose, R.brace);
  P[0] = B[0] + dx; P[2] = B[2] + dz;
  fkOf(m.sk, m.pose, m.fk);
}

function pose(R, m, dt, size, share) {
  const { sk, pose: P0, fk } = m, w = ease(R.w) * share;
  if (w <= 1e-3) return 0;
  const G = R.run, st = ease(R.stiff), cv = Math.max(ease(R.cover), G.seen ? G.hug : 0);
  const ride = strideOf(sk, fk) * smooth(1.5, 5, m.intent.speed);
  R.ride = m.cut ? ride : G.let ? R.ride : R.ride + (ride - R.ride) * damp(0.03, dt);
  // Covered up he bows in behind the free shoulder and turns the ball
  // away. The running body carries most of this itself.
  const left = 1 - (G.seen ? ease(G.w) * m.wL : 0);
  const side = R.side.x, c = cv * w, s = st * w, run = smooth(2, 7, m.intent.speed) * w * ease(R.body) * left;
  const H = R.shove, spot = H.seen && s > 1e-3 ? H.at : null;
  if (spot && (R.move === "stiff" || H.jab) && !G.let) reaim(H, m, dt, R.move !== "stiff");
  let tw = left * (c * lerp(-0.34, -0.24, smooth(-0.5, 0.8, side)) + (spot ? 0 : s * 0.18)), pt = 0.04 * run + left * c * 0.16, rl = left * (c * (0.12 + 0.08 * side) - (spot ? 0 : s * 0.24));
  if (spot) {
    // The upper body reaches after the hand, and down a little with it.
    const rel = clamp(wrap(shoveWay(H, m) - chestYaw(fk)), -0.3, 1.9), k = s * (0.05 + 0.07 * H.push + 0.06 * smooth(0.8, 1.2, H.far) + 0.08 * smooth(0.3, 0.9, H.low));
    pt += k * Math.cos(rel); rl += k * Math.sin(rel); tw -= 0.08 * s * H.push;
    if (H.jab) { const more = 0.08 * s * H.push * smooth(0.9, 1.5, H.far); pt += more * Math.cos(rel); rl += more * Math.sin(rel); }
  }
  bendTrunk(sk, P0, fk, tw, pt, rl);
  const b = tuck(sk, P0, fk, size, w, cv, R.ride * (1 - 0.6 * cv));
  R.bend.dt = R.bal.dt = dt;
  const bal = G.seen ? Math.max(G.arm * 0.7, G.brush) * w * (1 - Math.min(1, c + s)) : 0;
  if (bal > 1e-3) balanceArm(sk, P0, fk, bal, G.brush, wrap(G.brushAt - m.frame.face), R.bal);
  else R.bal.b[0] = null;
  if (c + s > 1e-3) {
    const a = (R.byHead ? wrap(G.head - m.frame.face) : R.yaw) + R.aim.x;
    freeArm(sk, P0, fk, size, b, c, s, norm([Math.sin(a), -0.16, Math.cos(a)]), R.far.x, R.bend, spot, H.jab);
  } else R.bend.b[0] = null;
  if (R.stiff <= 0 && H.seen) resetShove(H);
  fkOf(sk, P0, fk);
  return Math.min(1, bal + c + s);
}

function runnerOf(m) {
  const R = (m.runner = createRunner());
  // Runs inside the catch's hold, so a fault here must stay here.
  R.into = () => {
    try {
      if (m.grip.on > 0) {
        const free = pose(R, m, R.dt, R.size, R.share), U = m.deflect && m.deflect.holds ? m.deflect.under : m.catcher && m.catcher.under;
        // The catch lets the free hand go onto the pose beneath, so that
        // pose takes the arm this carry has laid out.
        if (free > 1e-3 && U && U.q) {
          const k = smooth(0, 0.2, free), L = ARM[0];
          for (let j = 0; j < 6; j++) qnlerp(U.q, L[j] * 4, U.q, L[j] * 4, m.pose.q, L[j] * 4, k);
        }
      }
    }
    catch (err) { reset(R); resetRun(R.run); R.broken = true; console.warn("[anim] carry:", err); }
  };
  return R;
}

// Whether his running body is his own: past the exchange and the tuck,
// and not yet hit.
// A move made out of the catch takes his legs while the ball comes in,
// once he is down and facing about the way he goes.
function breaks(m, F, C) {
  const G = m.runner && m.runner.run, cut = m.cut || F.cut;
  if (G && G.seen && G.soon && !cut) return true;
  const I = m.intent;
  if (C.mode !== "held" || !(C.t > 0.05) || (C.dive && C.dive.on)) return false;
  const kind = moveSoon(m, F);
  if (!kind) return false;
  // An escape takes him however he came down with it.
  if (kind !== "cut") return !(C.hop > 0.1 && C.t < 0.12);
  if (!(C.t > 0.12) || (C.hop > 0 && C.t < 0.3) || I.speed < 2.5) return false;
  if (cut) return true;
  const h = Math.atan2(I.vy, I.vx) - m.frame.face;
  return Math.abs(wrap(hipYaw(m.fk) - h)) < 1 && Math.abs(wrap(chestYaw(m.fk) - h)) < 1.8;
}
function runs(m, F) {
  const I = m.intent, s = F.play, C = m.catcher;
  if (!I.ball.held || I.eyes || I.down || !m.anim) return false;
  if (C && C.mode) {
    if ((C.mode !== "out" && C.mode !== "held") || (C.dive && C.dive.on)) return false;
    // One who has just picked it off may still spin away.
    if (C.stays && !(s.phase === "yac" && breaks(m, F, C))) return false;
    if ((C.body || 0) * (C.live ?? 1) > 0.4 && !breaks(m, F, C)) return false;
  }
  if (!carries(m, F)) {
    // Out of the exchange his legs are his before the second hand lets go.
    const early = !!s.ball && s.ball.state === "carried" && isRun(s, m) && I.kind === "carry" && FREE.has(I.why) && I.legs && !I.hands.press && !(m.pass && m.pass.on);
    if (!early) return false;
  }
  return !inMesh(s, m.id) && !tackled(s, m.id);
}

export default function create() {
  return {
    loco(m, inp, F, dt) {
      const R = m.runner;
      if (!R || !R.run.seen || m.cut || F.cut) return;
      const G = R.run, T = inp.steer;
      if (T && T.carry) T.threat = lerp(T.threat, Math.max(G.crowd * 0.6, R.cover, G.press * 0.5), G.w);
      if (inp.gait && G.w > 0 && Number.isFinite(inp.gait.most)) inp.gait.most = Math.min(inp.gait.most, lerp(1, 0.5, G.w));
      // Cuts of his own replace the stride's.
      const st = m.anim.sel && m.anim.sel.st;
      if (st && st.mode === "loco") {
        if ((G.w > 0.5 || G.soon || (G.quick && G.act)) && !G.let && !G.wheel) {
          if (m.intent.speed > 3.2 && st.cool < 0.1) { st.cool = 0.1; G.held = true; }
          if (G.act && st.sector === 0) keepStep(G, st, dt);
        } else if (G.held) {
          // Hit, he may plant and stop as the stride sees fit.
          G.held = false;
          if (st.cool <= 0.1) st.cool = 0;
        }
      }
    },
    base(m, F, dt) {
      let R = m.runner;
      if (!R && !m.intent.ball.held) return;
      const on = runs(m, F);
      if (!R) { if (!on) return; R = runnerOf(m); }
      if (R.broken) return;
      const G = R.run, cut = m.cut || F.cut;
      if (!on && !G.seen) { R.act = ""; return; }
      if (m.intent.eyes) { resetRun(G); R.act = ""; return; }
      if (cut) reset(R);
      const hit = !cut && m.owned > 0 && !m.over, C = m.deflect && m.deflect.holds ? m.deflect : m.catcher;
      // A recorded stiff arm out of the catch goes out as the free hand lets go.
      const early = !!C && C.mode === "held" && G.seen && (R.told || R.stiff > 0 || (G.stiffAs === "stiff" && !!G.stiffBy));
      if (on && !hit && carries(m, F) && (!(C && C.mode === "held") || early)) {
        if (cut) G.seen = false;
        read(R, m, F, dt, cut);
        R.stamp = true;
      } else R.stamp = false;
      const soon = on && !hit && (!G.seen || cut) && !!C && C.mode === "held" && ((C.body || 0) * (C.live ?? 1) > 0.4 || !!C.stays);
      if (soon) G.soon = true;
      stepRun(G, m, F, dt, cut, on && !hit, ease(R.cover), ease(R.stiff), R.side.x);
      if (soon) G.soon = true;
      R.act = G.act;
    },
    hold(m, F, dt, size, below) {
      let R = m.runner;
      const want = carries(m, F);
      if (!R) {
        if (!want) return false;
        R = runnerOf(m);
      }
      if (R.broken) return false;
      const early = R.stamp; R.stamp = false;
      const cut = m.cut || F.cut;
      if (R.run.seen) unbrace(R, m, dt, cut);
      if ((cut && !early) || m.intent.eyes || (m.qb && m.qb.on)) reset(R);
      if (!want && !R.on) return false;
      const hit = m.owned > 0 && !m.over, kept = hit && m.keeps;
      // A tackle that keeps the ball starts from the pose he was drawn in,
      // or eases in from the one beneath, so this gives way exactly as far
      // as the tackle has him.
      const share = kept ? 1 - m.owned : 1;
      if (share <= 1e-3 || (!R.on && hit)) { reset(R); return false; }
      const on = want && !hit;
      const C = m.deflect && m.deflect.holds ? m.deflect : m.catcher;
      if (C && C.mode === "held" && m.intent.ball.on) {
        // The catch keeps the ball, and its tuck ends in this carry.
        if (!R.on) { R.on = true; R.w = 1; }
        else if (!on && !kept) R.w = Math.max(0, R.w - dt / OUT);
        if (R.w <= 0) { reset(R); return false; }
        R.dt = dt; R.size = size; R.share = share;
        C.into = R.into;
        return false;
      }
      R.on = true;
      if (cut) R.w = R.body = 1;
      else {
        if (!kept) R.w = clamp(R.w + (on ? dt / IN : -dt / OUT), 0, 1);
        R.body = Math.min(1, R.body + dt / 0.5);
      }
      if (R.w <= 0) { reset(R); return false; }
      below();
      if (m.grip.on <= 0) { reset(R); return true; }
      // Read off the way he runs more than off his swinging chest.
      const yaw = clamp(chestYaw(m.fk), -0.8, 0.8) * 0.5;
      R.yaw = cut || R.body <= 0.05 ? yaw : R.yaw + (yaw - R.yaw) * damp(0.15, dt);
      if (on && !early && !(R.run.let && R.run.gone <= SETTLE)) read(R, m, F, dt, cut);
      pose(R, m, dt, size, share);
      if (R.w * share > 0.3) m.layer = "carry";
      return true;
    },
  };
}
