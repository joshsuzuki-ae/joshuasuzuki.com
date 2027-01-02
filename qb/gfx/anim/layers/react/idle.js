// Men left out of the play while it goes on elsewhere: a lineman watching
// the run, a receiver settled in a window, a defender with nobody near.
// Blockers and rushers keep their own poses until the ball is caught.
import { clamp, ramp, wrap, damp } from "./kin.js";
import { flagCall } from "../../../../js/gameday/screen-picture.js";
import { MOVES } from "./moves.js";
import { inForeground, armsRoom } from "./foreground.js";
import { SETS, choose, isBig, idSeed } from "./cast.js";
import { actorOf, clearActor, begin, roll, steerTo, toward, hipsOf, draw } from "./actor.js";

const AFTER = 1.2; // the get-off is over by now
const TRAIL = 3.2; // yards a second he may drift after the play
const OPT = { not: null, moving: false, still: false };
const LOOSE = new Set(["stand", "run", "wait", "shuffle", "backpedal"]);

export function createIdle() { return { of: null, seed: 0, x: 0, y: 0, z: 1.5, seen: false, side: "O", all: [], gain: 0, togo: 10 }; }

export function stepIdle(W, F) {
  const s = F.play, b = s.ball || {};
  if (W.of !== s.offense) {
    W.of = s.offense; W.all.length = 0;
    W.seed = (Math.imul(((s.setup && s.setup.seed) || 0) | 0, 31) ^ Math.imul(Math.round((s.los || 0) * 10), 104729)) | 0;
    W.togo = s.togo ?? (s.setup && s.setup.togo) ?? 10;
  }
  W.seen = false; W.z = 1.5; W.side = "O"; W.gain = 0;
  if (b.state === "air" && Number.isFinite(b.x)) { W.x = b.x; W.y = b.y; W.z = b.z || 2; W.seen = true; return; }
  const id = F.holder ? F.holder.id : s.carrier, items = F.items;
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (it.p.id !== id) continue;
    W.x = it.x; W.y = it.y; W.seen = true; W.side = it.p.side; W.gain = flagCall(s) ? 0 : it.y - (s.los || 0);
    return;
  }
}

const blocks = (p) => p.pos === "OL" || !!p.block || !!p.screenBlock || !!(p.route && (p.route.block || p.route.stalk)) || p.status === "blocking" || p.routeKey === "block" || p.routeKey === "stalk";

// Whether an opponent is close enough to matter.
function crowded(F, p, x, y, r) {
  const items = F.items;
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (it.p.side !== p.side && Math.abs(it.x - x) < r && Math.abs(it.y - y) < r && Math.hypot(it.x - x, it.y - y) < r) return true;
  }
  return false;
}

// Whether he has nothing to do but watch.
function idle(W, m, F, sp, on) {
  const I = m.intent, s = F.play, p = m.it.p, b = s.ball || {}, k = F.scale || 1;
  if (!W.seen || s.t < AFTER || I.why || I.over || I.down || I.rising > 0 || I.ball.on || I.partner || m.it.v || !LOOSE.has(I.kind)) return false;
  if (m.qb || (m.pass && m.pass.on) || (s.qb && p.id === s.qb.id) || (F.holder && F.holder.id === p.id)) return false;
  if (m.layer && m.layer !== "loco") return false;
  if ((m.reach && (m.reach.w > 0.02 || m.reach.on)) || (m.catcher && m.catcher.mode)) return false;
  const held = m.owned > 0 && !(m.took && (m.took.kind === "clear" || m.took.kind === "space")) ? m.mix : 0;
  const slow = sp < (on ? 0.9 : 0.6);
  if (s.phase === "yac") {
    // Taken up as contact lets him go.
    if (s.carrier === p.id || held > (on ? 0.7 : 0.4)) return false;
    const far = Math.hypot(W.x - I.x, W.y - I.y);
    if (p.side === "D" || W.side !== "O") return slow && far > 10;
    if (far < (on ? 3 : 4)) return false;
    if (slow) return true;
    // Trotting after a play that has gone by, or drifting well off it.
    if (sp >= (on ? TRAIL + 0.8 : TRAIL) || p.status === "blocking") return false;
    const behind = W.y - I.y > (on ? 1.5 : 3);
    if (!behind && far < (on ? 10 : 12)) return false;
    return !crowded(F, p, I.x, I.y, (on ? 1.2 : behind ? 1.6 : 4) * k);
  }
  if (!slow || held > 0.05 || m.leaving > 0 || blocks(p) || p.rush) return false;
  if (s.phase === "air") {
    if (b.targetId === p.id || (s.throwInfo && s.throwInfo.targetId === p.id)) return false;
    const t = b.target || b.aim;
    if (t && Math.hypot(t.x - I.x, t.y - I.y) < (p.side === "D" ? 8 : 5)) return false;
  } else if (s.throwQueue && s.throwQueue.id === p.id) return false;
  return true;
}

// How much there is to cheer about.
function heat(W, c) {
  if (c.side !== "O" || W.side !== "O" || W.gain < 5) return 0;
  return W.gain > Math.max(15, W.togo + 5) ? 2 : 1;
}
const cheers = (A, h, F) => roll(A, 50 + h) < (h > 1 ? 0.75 : 0.5) && !inForeground(F, A.part.x, A.part.y);

function take(W, A, F, to, blend) {
  const s = F.play, c = A.part, r = roll(A, 200 + A.n);
  OPT.not = A.move; OPT.moving = !A.still;
  let mv = null;
  if (s.phase === "yac") {
    const h = heat(W, c);
    if (h > A.turns) { A.turns = h; if (cheers(A, h, F)) mv = choose(h > 1 ? SETS.urgeOn : SETS.urge, r, c, W.all, OPT); }
    if (!mv) mv = c.side === "D" && r < 0.6 ? MOVES.scan : choose(A.still ? SETS.idle : SETS.trail, r, c, W.all, OPT);
  } else if (c.side === "D") mv = MOVES.scan;
  else mv = s.phase === "live" || r < 0.5 ? MOVES.alert : choose(SETS.idle, r * 2 - 1, c, W.all, OPT);
  c.move = mv;
  begin(A, mv, mv.look === "point" ? (wrap(to - A.face) >= 0 ? 1 : -1) : 0, blend);
}

export function intentIdle(W, m, F, dt, cut) {
  const I = m.intent, sp = I.speed / (F.scale || 1);
  let A = m.react;
  const mine = !!A && A.mode === "live", on = mine && A.on;
  if (!mine && sp > TRAIL) { if (A && A.mode) clearActor(A); return; }
  const free = idle(W, m, F, sp, on && A.free > 0);
  if (!mine) {
    if (!free) { if (A && A.mode) clearActor(A); return; }
    A = actorOf(m); clearActor(A);
    A.mode = "live"; A.seed = (W.seed ^ Math.imul(idSeed(m.id), 2654435761)) | 0;
    const p = m.it.p;
    A.part = A.me || (A.me = { id: p.id, side: p.side, x: 0, y: 0, move: null, big: isBig(p.pos) });
    A.part.move = null;
    A.wait = 0.08 + 0.27 * roll(A, 41);
    A.pace = sp;
  }
  A.free = free ? 1 : 0; A.sp = sp; A.pace += (sp - A.pace) * damp(0.15, dt);
  if (!A.on) {
    if (!free) { clearActor(A); return; }
    A.stillFor = cut ? 0 : A.stillFor + dt;
    return;
  }
  if (free) I.look = I.chest = I.bow = 0;
  if (free && A.still && A.steer) { steerTo(A, A.goal, dt, 3.5, 18); I.face = A.face; A.back = 0; }
  else if (A.steer) {
    // Back round to where the game has him.
    A.back += dt;
    steerTo(A, I.face, dt, 7, 50);
    if (Math.abs(wrap(I.face - A.face)) < 0.05 || I.why || A.back > 0.8) { A.steer = false; A.turnV = 0; } else I.face = A.face;
  }
  if (A.w > 0.3) m.layer = "react";
}

export function poseIdle(W, m, F, dt, pose) {
  const A = m.react;
  if (!A || A.mode !== "live") return;
  const f = m.frame, c = A.part, dx = W.x - f.x, dy = W.y - f.y, far = Math.hypot(dx, dy), to = Math.atan2(dy, dx);
  c.x = f.x; c.y = f.y;
  if (!A.on) {
    if (A.stillFor < A.wait) return;
    A.on = true; A.still = A.steer = A.sp < 0.7;
    A.face = A.goal = hipsOf(m);
    if (!W.all.includes(c)) W.all.push(c);
    take(W, A, F, to, 0.35);
  } else {
    A.t += dt;
    if (A.free) {
      if (A.still && A.sp > 1) { A.still = false; A.goFor = 0; }
      else if (!A.still && A.sp < 0.6) { A.still = true; A.steer = true; A.face = A.goal = hipsOf(m); A.turnV = 0; }
      if (!A.still) A.goFor += dt;
      const h = F.play.phase === "yac" ? heat(W, c) : 0;
      if ((!A.still && A.move.run < 0.5 && A.goFor > 0.12) || (A.still && A.move === MOVES.follow) || A.t > A.dur) take(W, A, F, to, 0.4);
      else if (h > A.turns && A.t > 0.3 + 0.4 * roll(A, 45)) {
        // The run has broken open.
        if (cheers(A, h, F)) take(W, A, F, to, 0.35); else A.turns = h;
      }
    }
  }
  if (!A.steer) A.face = hipsOf(m);
  if (A.free && W.seen && far > 1) {
    // The body follows once the head has turned far enough.
    if (A.still) {
      const off = wrap(to - A.goal);
      if (A.move.look === "point") A.goal = to - A.flip * 0.35;
      else if (Math.abs(off) > 0.6 || !A.turned) { A.goal = to + (roll(A, 42) - 0.5) * 0.5; A.turned = true; }
    } else A.turned = false;
    A.look = to; A.lookW = 1; A.down = clamp(-Math.atan2(W.z - 1.8, Math.max(2, far)) * 0.8, -0.5, 0.2);
    A.aim = to; A.aimUp = 0.15;
  }
  A.w = toward(A.w, A.free ? 1 : 0, 0.35, 0.22, dt);
  A.stand = toward(A.stand, A.free && A.still ? 1 : 0, 0.35, 0.22, dt);
  let arms = A.move.easy && !A.still ? 1 - ramp(2.4, 3.8, A.pace) : 1;
  if (F.eye) arms *= ramp(1.3, 2.4, Math.hypot(F.eye[0] - f.x, F.eye[1] - f.y) / (F.scale || 1));
  if (c.side === "O") arms *= armsRoom(F, A.move, f.x, f.y);
  A.arms = A.w <= 0.1 ? arms : toward(A.arms, arms, 0.4, 0.25, dt);
  draw(A, m, pose, dt);
  if (A.w > 0.3) m.layer = "react";
  if (!A.free && A.w <= 0.001 && !A.steer) { c.move = null; clearActor(A); }
}
