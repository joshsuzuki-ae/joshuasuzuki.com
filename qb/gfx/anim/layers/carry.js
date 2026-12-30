// Running with the ball: tucked high and tight, and answering the nearest
// tackler with a stiff arm or by covering up behind a lowered shoulder.
// See index.js for the hooks a layer may have.
import { fkOf } from "../skeleton.js";
import { len } from "../vec.js";
import { clamp, lerp, wrap, smooth, damp, spring } from "../locomotion/math.js";
import { chestYaw } from "./catch/body.js";
import { bendTrunk, strideOf, tuck, freeArm } from "./carry/pose.js";
import { hypot2 } from "../locomotion/hypot.js";

const IN = 0.3, OUT = 0.45; // seconds to take him and to let him go
const FREE = new Set(["", "catch", "shoved", "shed"]);
const TIED = new Set(["block", "set", "help", "chip"]); // contact kinds of a man tied up in a block
const sp = () => ({ x: 0, v: 0 });
const ease = (x) => { x = clamp(x, 0, 1); return x * x * x * (x * (x * 6 - 15) + 10); };
const ramp = (v, g, up, down, dt) => clamp(g, v - dt / down, v + dt / up);

export const createRunner = () => ({
  w: 0, body: 0, on: false, move: "", foe: null, shoved: null, held: 0, rest: 0, broken: false,
  stiff: 0, cover: 0, aim: sp(), far: sp(), side: sp(), ride: 0, yaw: 0,
  bend: { b: [null, null], dt: 0 }, into: null, dt: 0, size: 0, share: 1,
});
function reset(R) {
  R.w = R.body = 0; R.on = false; R.move = ""; R.foe = R.shoved = null; R.held = R.rest = 0; R.ride = 0;
  R.stiff = R.cover = 0; R.aim.x = R.aim.v = R.side.x = R.side.v = R.far.v = 0; R.far.x = 2;
  R.bend.b[0] = R.bend.b[1] = null;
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
  const dx = it.x - c.x, dy = it.y - c.y, gap = hypot2(dx, dy), body = 0.8 * k;
  if (gap > 6 + body || gap < 1e-3) return 0;
  const vx = (c.vx || 0) - (it.p.vx || 0), vy = (c.vy || 0) - (it.p.vy || 0);
  const close = (vx * dx + vy * dy) / gap;
  let soon = 0;
  if (close > 0.5) {
    const v2 = vx * vx + vy * vy, tc = (vx * dx + vy * dy) / v2, miss = hypot2(dx - vx * tc, dy - vy * tc) / k;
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
  if (it.pose && it.pose.engaged) return true;
  const o = F.last(it.p.id);
  return !!o && o.owned > 0 && !!o.took && TIED.has(o.took.kind) && o.took.partner !== m.id;
}
// Chooses and weighs his answer to the tacklers around him.
export function read(R, m, F, dt, cut) {
  const I = m.intent, k = F.scale || 1, face = m.frame.face + R.yaw;
  me.x = m.frame.x; me.y = m.frame.y; me.vx = I.vx; me.vy = I.vy;
  const offOf = (it) => wrap(Math.atan2(it.y - me.y, it.x - me.x) - face);
  const farOf = (it) => Math.min(4, hypot2(it.x - me.x, it.y - me.y) / m.frame.k);
  let foe = null, best = 0, mine = null, kept = 0, busy = false, still = false;
  for (const it of F.items) {
    const p = it.p;
    if (p.side === m.it.p.side || p.down > 0 || (it.pose && it.pose.kind === "down")) continue;
    let v = pressing(me, it, k);
    const held = v > 0 && tied(it, m, F);
    if (held) v *= 0.5;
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
    // A stiff arm is one shove, over once he is past. It stays out while
    // he keeps running alongside.
    const spent = stiff && ((R.held > 0.35 && (off > 2.2 || off < -0.1)) || R.held > (mine && farOf(mine) < 2 ? 1.6 : 0.8));
    if (!mine || spent || (kept < 0.15 && R.held > 0.45) || (foe && foe !== mine && best > kept + 0.5 && R.held > 0.5)) {
      if (stiff && mine) { R.rest = 0.6; R.shoved = R.foe; if (foe === mine) foe = null; }
      R.move = ""; R.foe = null;
    }
  }
  if (!R.move && foe && best > 0.45) {
    off = offOf(foe);
    let move = moveFor(off, I.speed);
    if (move === "stiff" && (R.rest > 0 || busy)) move = "cover";
    // The arm waits until he is nearly in reach.
    if (move === "cover" || farOf(foe) < 3.3 / Math.sqrt(k)) {
      R.move = move; R.foe = foe.p.id; R.held = 0; mine = foe; kept = best;
      if (R.stiff <= 0) { R.aim.x = clamp(off, 0.2, 1.6); R.aim.v = 0; R.far.x = farOf(mine); R.far.v = 0; }
      if (R.cover <= 0) { R.side.x = sideOf(off); R.side.v = 0; }
    }
  }
  const goal = R.move ? smooth(0.15, 0.55, kept) : 0;
  const gs = R.move === "stiff" ? (kept >= 0.15 ? 1 : 0) : 0, gc = R.move === "cover" ? goal : 0;
  R.stiff = cut ? gs : ramp(R.stiff, gs, 0.22, 0.4, dt);
  R.cover = cut ? gc : ramp(R.cover, gc, 0.28, 0.4, dt);
  if (R.move === "stiff") {
    spring(R.aim, clamp(off, 0.2, 1.6), 0.08, dt);
    spring(R.far, farOf(mine), 0.08, dt);
  } else if (R.move === "cover") spring(R.side, sideOf(off), 0.12, dt);
}

const way = [0.5, 0.5, 0.5];
function pose(R, m, dt, size, share) {
  const { sk, pose: P0, fk } = m, w = ease(R.w) * share;
  if (w <= 1e-3) return;
  const st = ease(R.stiff), cv = ease(R.cover);
  const ride = strideOf(sk, fk) * smooth(1.5, 5, m.intent.speed);
  R.ride = m.cut ? ride : R.ride + (ride - R.ride) * damp(0.03, dt);
  // Covered up he bows in behind the free shoulder and turns the ball
  // away. Behind a stiff arm he leans off the tackler.
  const side = R.side.x, c = cv * w, s = st * w, run = smooth(2, 7, m.intent.speed) * w * ease(R.body);
  bendTrunk(sk, P0, fk,
    c * lerp(-0.34, -0.24, smooth(-0.5, 0.8, side)) + s * 0.18,
    0.04 * run + c * 0.16,
    c * (0.12 + 0.08 * side) - s * 0.24);
  const b = tuck(sk, P0, fk, size, w, cv, R.ride * (1 - 0.6 * cv));
  R.bend.dt = dt;
  if (c + s > 1e-3) {
    const a = R.yaw + R.aim.x;
    way[0] = Math.sin(a); way[1] = -0.16; way[2] = Math.cos(a);
    const l = len(way); // never under 0.16
    way[0] /= l; way[1] /= l; way[2] /= l;
    freeArm(sk, P0, fk, size, b, c, s, way, R.far.x, R.bend);
  } else R.bend.b[0] = null;
  fkOf(sk, P0, fk);
}

export default function create() {
  return {
    hold(m, F, dt, size, below) {
      let R = m.runner;
      const want = carries(m, F);
      if (!R) {
        if (!want) return false;
        R = m.runner = createRunner();
        // Runs inside the catch's hold, so a fault here must stay here.
        R.into = () => {
          try { if (m.grip.on > 0) { pose(R, m, R.dt, R.size, R.share); } }
          catch (err) { reset(R); R.broken = true; console.warn("[anim] carry:", err); }
        };
      }
      if (R.broken) return false;
      const cut = m.cut || F.cut;
      if (cut || m.intent.eyes || (m.qb && m.qb.on)) reset(R);
      if (!want && !R.on) return false;
      const hit = m.owned > 0 && !m.over, kept = hit && m.keeps;
      // A tackle that keeps the ball starts from the pose he was drawn in,
      // or eases in from the one beneath, so this gives way exactly as far
      // as the tackle has him.
      const share = kept ? 1 - m.owned : 1;
      if (share <= 1e-3 || (!R.on && hit)) { reset(R); return false; }
      const on = want && !hit;
      const C = m.catcher;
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
      if (on) read(R, m, F, dt, cut);
      pose(R, m, dt, size, share);
      if (R.w * share > 0.3) m.layer = "carry";
      return true;
    },
  };
}
