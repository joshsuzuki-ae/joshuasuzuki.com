// The second blocker of a double team, taking turns with the first
// (pairs/runblock/fight/tandem.js).
import { TANDEM, createTandem, tandemAt, tandemSeed, tandemTurn } from "../../pairs/runblock/fight/tandem.js";
import { driveTandem } from "../../pairs/drive/tandem.js";
import { pileShape } from "../../pairs/drive/pile.js";
import { driven } from "../../pairs/drive/read.js";
import { holdMate, createHold, holdOn, movedBy } from "../../pairs/drive/steady.js";
import { clamp, lerp } from "../../locomotion/math.js";

export const createMate = () => ({ T: createTandem(), id: null, seed: 0, on: false, want: 0, aim: { x: 0, v: 0 }, w: { x: 0, v: 0 }, hold: createHold(), held: false });

// Reads this moment's turn for the double on defender `id`.
export function mateTurn(M, id, t, s) {
  if (M.id !== id) { M.id = id; M.seed = tandemSeed(id); M.hold.on = false; }
  M.held = driven(s);
  return driveTandem(tandemAt, M.T, s, id, t, M.seed);
}

// How far the group is turned for the quarterback at `q`.
export const mateOpen = (q, x, y, side) => (q && Number.isFinite(q.x) ? tandemTurn(q.x, q.y, x, y, side) : 0);

// Where his hips go, as [along, across] from the defender's chest.
// `by`: how far across his partner stands. `along`: how far back.
// `sd`: his side. Writes into `out`.
export function mateSpot(T, by, along, sd, k, out) {
  const wide = TANDEM.apart * k, round = TANDEM.round * k;
  // His turn drives him in; the first man's leaves him a step off.
  const push = T.mate, give = Math.max(0, T.lead - T.both);
  const side = Math.max(round, sd * by + wide) + 0.03 * k * give;
  // Never so near the defender's chest that the two sink together.
  const room = (TANDEM.room - 0.1 * push + 0.05 * give + 0.05 * T.back) * k, back = Math.sqrt(Math.max(0.2 * k * k, room * room - side * side));
  out[0] = Math.max(-1.3 * k, Math.min(-back, along + (0.2 + 0.14 * push - 0.05 * give) * k));
  out[1] = sd * side;
  return out;
}

// The same for the second blocker `M`, who holds on to his man.
export const mateHold = (M, spot, sd, k) => (M.held ? holdMate(spot, sd, k) : spot);
// How far the pair he joins was moved after contact posed `q`.
export const mateMoved = (M, q, s, dt, on) => movedBy(M.hold, q, dt, on && driven(s));
// Keeps his offset (ox, oy) up with a goal that runs off. 0..1.
export const mateKeep = (M, ox, oy, gx, gy, dt, k, on) => holdOn(M.hold, ox, oy, gx, gy, dt, k, on && M.held);

// Adds his turn to the carriage of his body. `inner`: +1 when his
// partner is on his left. Fills `out` { lean, low, aim, bank, fwd, side }.
export function mateShape(T, inner, rel, out) {
  const push = T.mate, give = Math.max(0, T.lead - T.both), alt = push - give;
  out.lean = 0.22 * push - 0.14 * give - 0.1 * T.back;
  out.low = 0.07 * push - 0.03 * T.back;
  out.aim = clamp(rel * 0.6, -0.55, 0.55) + inner * 0.25 * alt;
  out.bank = inner * (0.06 + 0.2 * push - 0.1 * give);
  out.fwd = 0.08 * push - 0.04 * give - 0.04 * T.back;
  out.side = -inner * 0.05 * give + inner * 0.03 * push;
  return T.pile ? pileShape(T, out) : out;
}
export const mateHand = (T, i, inner) => (inner ? lerp(0, 0.06, T.mate) : 0.08 * Math.sin(T.u * Math.PI) * ((T.n + i) % 2 ? 1 : -0.6));
