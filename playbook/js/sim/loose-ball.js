// A ball pitched from one man to another, and one that got away: how far he has to
// lead him, whether he holds on to it, how it bounces, and who gets there first.
import { FIELD_WIDTH, GOAL_OPP } from "../../../qb/js/sim/field.js";
import { clamp } from "../../../qb/js/sim/geom.js";
import { hypot } from "../../../qb/js/sim/math.js";
import { steer, brake, integrate, speedOf } from "../../../qb/js/sim/players.js";
import { isHeld } from "./ball-carrier.js";
import { release } from "./run-blocking.js";

const HOLDS_ON = 0.985; // how often a clean pitch to a man with good hands is caught
const HANDS_REACH = 1.9; // yards from him past which he can't get to it
const TIP_REACH = 0.7; // yards from a defender at which a pitch hits him
const GRAB = 0.85; // yards from a loose ball at which he can fall on it
const GRAB_AGAIN = 0.28; // seconds before he can try again
const SCOOP_ROOM = 3.5; // yards from the nearest defender that let him pick it up and go
const ROLL_DRAG = 1.9;
const FALL = 10.7;

const pitchSpeed = (dist) => clamp(9 + dist * 0.6, 9.5, 15);

// Where to put it so that he runs under it.
export function leadFor(from, to) {
  let x = to.x;
  let y = to.y;
  let T = 0.15;
  for (let i = 0; i < 3; i++) {
    const dist = hypot(x - from.x, y - from.y);
    T = Math.max(0.13, dist / pitchSpeed(dist));
    x = clamp(to.x + to.vx * T, 0.5, FIELD_WIDTH - 0.5);
    y = to.y + to.vy * T;
  }
  return { x, y, T, dist: hypot(x - from.x, y - from.y) };
}

// A free defender who gets to the catch as soon as the ball does.
export function coveredAt(state, at, T, room = 1.5) {
  for (const d of state.defense) {
    if (d.down > 0 || d.pair || isHeld(state, d)) continue;
    const dx = at.x - d.x - d.vx * T * 0.6;
    const dy = at.y - d.y - d.vy * T * 0.6;
    if (dx * dx + dy * dy < room * room) return d;
  }
  return null;
}

export function startPitch(state, step, lead, { hurried = false } = {}) {
  const { actor } = step;
  const { dice } = state;
  const sd = 0.14 + 0.04 * lead.dist + (hurried ? 0.35 : 0) + 0.02 * speedOf(actor);
  const target = { x: lead.x + dice.gauss(0, sd), y: lead.y + dice.gauss(0, sd * 0.7) };
  // A bad pitch goes wide of him or behind him. Only one drawn forward goes forward.
  target.y = step.forward ? Math.max(target.y, actor.y + 0.15) : Math.min(target.y, actor.y - 0.05);
  const forward = target.y > actor.y + 0.1;
  Object.assign(state.ball, { state: "pitch", from: { x: actor.x, y: actor.y }, target, T: lead.T, releaseT: state.t, type: "pitch" });
  return { step, from: state.ball.from, target, T: lead.T, t0: state.t, forward, dist: lead.dist, hurried, tried: new Set() };
}

// Returns null while it is in the air, then "caught", "dropped" or "tipped".
export function stepPitch(state, f) {
  const k = clamp((state.t - f.t0) / f.T, 0, 1);
  const { ball, dice } = state;
  ball.x = f.from.x + (f.target.x - f.from.x) * k;
  ball.y = f.from.y + (f.target.y - f.from.y) * k;
  ball.z = 1.1 + 4 * (0.1 + 0.05 * f.dist) * k * (1 - k);
  if (k > 0.2 && k < 0.95) {
    for (const d of state.defense) {
      if (f.tried.has(d.id) || d.down > 0 || hypot(d.x - ball.x, d.y - ball.y) > TIP_REACH) continue;
      f.tried.add(d.id);
      if (dice.chance(d.pair ? 0.12 : 0.4)) return "tipped";
    }
  }
  if (k < 1) return null;
  const { to } = f.step;
  const off = hypot(to.x - ball.x, to.y - ball.y);
  if (off > HANDS_REACH) return "dropped";
  // The quarterback handles the ball every snap.
  const hands = to.pos === "QB" ? Math.max(0.78, to.attrs.hands) : to.attrs.hands;
  let p = HOLDS_ON - 0.4 * Math.max(0, 0.82 - hands);
  p -= 0.012 * Math.max(0, f.dist - 5) + 0.2 * Math.max(0, off - 0.6);
  for (const d of state.defense) if (!(d.down > 0) && hypot(d.x - to.x, d.y - to.y) < 1.6) p -= 0.16;
  return dice.chance(clamp(p, 0.15, 0.985)) ? "caught" : "dropped";
}

export function startLoose(state, dir, by) {
  const { dice, ball } = state;
  const l = hypot(dir.x, dir.y) || 1;
  const v = dice.range(3, 9);
  Object.assign(ball, { state: "loose", from: null, target: null });
  for (const p of [...state.offense, ...state.defense]) {
    // The man it was meant for has to turn for it; one in a block finds out late.
    p.heard = state.t + (p === by ? 0.35 : p.pair ? 0.5 : 0.2) + dice.range(0, 0.3);
    p.grabAt = 0;
    p.faceTarget = null;
  }
  return { vx: (dir.x / l) * v + dice.gauss(0, 1.6), vy: (dir.y / l) * v + dice.gauss(0, 1.6), vz: dice.range(0, 2.5) };
}

function roll(state, w, dt) {
  const { ball, dice } = state;
  const drag = Math.max(0, 1 - ROLL_DRAG * dt);
  w.vx *= drag;
  w.vy *= drag;
  ball.x += w.vx * dt;
  ball.y += w.vy * dt;
  w.vz -= FALL * dt;
  ball.z += w.vz * dt;
  if (ball.z > 0.15) return;
  ball.z = 0.15;
  if (w.vz > -1.2) {
    w.vz = 0;
    return;
  }
  // It isn't round: every hop sends it somewhere else.
  w.vz *= -0.45;
  w.vx += dice.gauss(0, 1.1);
  w.vy += dice.gauss(0, 1.1);
}

// Everybody goes after it. Returns { by, scoop } when somebody has it, { out: true }
// when it rolled out of bounds, null while it is still loose.
export function stepLoose(state, w, dt) {
  const { ball, dice, t } = state;
  roll(state, w, dt);
  if (ball.x < 0.2 || ball.x > FIELD_WIDTH - 0.2 || ball.y >= GOAL_OPP + 9.5) return { out: true };
  const near = [];
  for (const p of [...state.offense, ...state.defense]) {
    if (p.pair && t > p.heard) release(state, p.side === "D" ? p : state.byId[p.pair.d]);
    if (p.pair) continue;
    const dist = hypot(ball.x - p.x, ball.y - p.y);
    if (t < p.heard || dist > 25) brake(p, dt);
    else steer(p, ball.x + w.vx * 0.2, ball.y + w.vy * 0.2, dt, { arrive: dist < 2.5 });
    integrate(p, dt);
    if (dist < GRAB && t > p.heard && !(p.down > 0) && ball.z < 1 && t > p.grabAt) near.push({ p, dist });
  }
  near.sort((a, b) => a.dist - b.dist);
  for (const { p } of near) {
    p.grabAt = t + GRAB_AGAIN;
    if (dice.chance(0.3 + 0.35 * p.attrs.hands - 0.04 * speedOf(p))) {
      let room = 99;
      for (const o of p.side === "O" ? state.defense : state.offense) if (!(o.down > 0)) room = Math.min(room, hypot(o.x - p.x, o.y - p.y));
      return { by: p, scoop: p.side === "O" && p.pos !== "OL" && room > SCOOP_ROOM && dice.chance(0.75) };
    }
    // It squirts out from under him.
    w.vx = dice.gauss(0, 3);
    w.vy = dice.gauss(0, 3);
    w.vz = dice.range(0.5, 2.5);
  }
  return null;
}
