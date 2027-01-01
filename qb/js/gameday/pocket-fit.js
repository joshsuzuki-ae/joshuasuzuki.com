// Fits the shared picture's line play to the measured pocket
// (sim/pocket.js): which shoulder a winning rusher takes, and which way a
// rusher faces while he works a block and just after he wins it. Every
// answer falls back to what the picture did before on the earlier movement,
// on screens, runs and read plays, and wherever the records are missing.

// Whether this is ordinary pass protection on the measured movement.
export function inPocket(state) {
  if (!state || state.physics !== 2 || state.runBlocking) return false;
  if ((state.screen && !state.screen.option) || (state.playDef && state.playDef.family === "screen") || state.dropKey === "screenDrift") return false;
  const m = state.mesh;
  if (m && (m.kind === "rpo" || m.kind === "option")) return false;
  const d = state.drop;
  return !(d && (d.run || d.rpo || d.option || d.shovel));
}

// Winners in the measured pocket, for createApart, which is handed no state.
const winners = new WeakSet();
// Whether easing such a winner back onto his spot once the ball is out must
// not hold him up: he often wins a yard or two from the quarterback, where
// he is slowed and turned and that easing outweighs his own step.
export const keepsOn = (r) => winners.has(r);

// How long ago such a winner won, by the step to one side he is drawn with
// (`by`), for the first 60 Hz tick after it.
const TICK = 1 / 60;
const fresh = new WeakMap();
export function markWin(r, by, since) {
  if (since < TICK && winners.has(r)) fresh.set(by, since);
  return by;
}
const SCRATCH = [0, 0];
// At 60 Hz the blocker he beat gathers a whole tick's speed on the first
// frame after the win. On a shorter step (slow motion, the teach tape) that
// straddles the win, he is given the rest of that tick's speed, without
// being moved, so that he sets off as he does at full speed. `step` is
// createApart's stepAside.
export function gatherAsFull(step, g, dx, dy, top, dt, back, by) {
  if (dt >= TICK - 1e-9 || !by) return;
  const since = fresh.get(by);
  if (since !== undefined && since < dt - 1e-6) step(SCRATCH, g, dx, dy, top, TICK - dt, back);
}

// The shoulder a winner goes by, as motion.js counts it (1 to the left of
// his way to the quarterback), or `or` when the simulation names none.
// `b` is the man he beat, [qx, qy] the way to the quarterback and `d` its
// length. (winSide is named before the snap; it counts once the simulation
// has him winning.) A rusher already on one hip goes by that one. winSide
// is across the field, so it says nothing for a man coming in level with
// the quarterback: he goes by on the upfield side, where he turns once the
// ball is out, and his blocker gives way into the open backfield.
export function winShoulder(state, r, b, qx, qy, d, or) {
  const side = r.rush.winSide;
  if (!side || !Number.isFinite(r.rush.shedAt) || !inPocket(state)) return or;
  winners.add(r);
  const hip = b ? ((r.y - b.y) * qx - (r.x - b.x) * qy) / d : 0;
  if (Math.abs(hip) > 0.15) return hip > 0 ? 1 : -1;
  if (Math.abs(qy) < 0.4 * d) return qx > 0 ? 1 : -1;
  return -qy * side > 0 ? 1 : -1;
}

// Radians outside the right arc that still count as right, and the furthest
// outside it he is drawn: on the block, where a chest half turned to his man
// crosses their arms, and once he is free.
const HELD = [0.1, 0.2];
const FREE = [0.3, 0.6];
const ARC = 1.4; // widest arc from the quarterback to his blocker or his path
const AFTER = 0.8; // seconds after the win that he is kept on the quarterback
const EASE = 0.3; // the last of which hand him back
const BEND = 1.2; // how far round toward the backfield an edge rusher may face up the arc
const TURNS = 0.3; // seconds to come onto the block, and off it onto his path

const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

// The pass block `p` is in or last left, read off s.blocks so that a replay
// finds it as the live play does.
function blockOf(p, state) {
  const blocks = state.blocks;
  if (!p.rush || !blocks || (state.phase !== "live" && state.phase !== "air") || p.down > 0 || !inPocket(state)) return null;
  for (let i = blocks.length - 1; i >= 0; i--) {
    const k = blocks[i];
    if (k.on === p.id && k.kind === "pass" && state.t >= k.t0 - 1e-6) return k;
  }
  return null;
}
const holds = (k, t) => k.t1 === null || t < k.t1 - 1e-6;
// Whether that block ended with him winning it.
const won = (p, k) => Number.isFinite(p.rush.shedAt) && Math.abs(p.rush.shedAt - k.t1) < 0.05;
// Or with the tackle.
const cut = (state, k) => !!state.tackle && Math.abs(state.tackle.t0 - k.t1) < 0.05;

// Whether a rusher's chest stays on his man or the quarterback however the
// pair travels: on the block, and for a moment after he leaves it.
export function squaresUp(p, state) {
  const k = blockOf(p, state);
  return !!k && (holds(k, state.t) || (state.t - k.t1 < TURNS && (won(p, k) || cut(state, k))));
}

// Whether `r`, the rusher `b` had, was let go in the struggle without
// winning his block: to make or join the tackle, or because the pair was
// still travelling. His blocker keeps no hands on him. (Every s.blocks
// record closes at contact, so his rush phase says whether he was let go.
// He is let go as the struggle starts, and a replay, which has that phase
// as the play ended, agrees with the live play.)
export function letGoInStruggle(b, r, state) {
  const T = state.tackle;
  if (!T || !r.rush || r.rush.phase !== "free" || state.t < T.t0 - 1e-6) return false;
  const k = blockOf(r, state);
  return !!k && k.by === b.id && !holds(k, state.t) && k.t1 >= T.t0 - 1e-6 && !won(r, k);
}

// The way a rusher faces. The simulation turns him along the way the pair
// travels, which can be away from the quarterback. Anywhere from the
// quarterback round to his blocker (or, once free, to the way he runs) is
// right and left as it is; further round than that he is brought back. An
// edge rusher working up the arc may face on into the backfield, as edge
// rushers always have, until he nears his win.
export function rushFace(p, state) {
  const face = p.facing;
  const k = blockOf(p, state);
  if (!k) return face;
  const on = holds(k, state.t);
  const since = on ? 0 : state.t - k.t1;
  const free = !on && won(p, k);
  if (!on && !(free ? since < AFTER : since < TURNS && cut(state, k))) return face;
  const q = state.qb;
  const dx = q.x - p.x;
  const dy = q.y - p.y;
  if (dx * dx + dy * dy < 0.25) return face;
  const to = Math.atan2(dy, dx);
  const b = state.byId[k.by];
  const arc = b ? clamp(wrap(Math.atan2(b.y - p.y, b.x - p.x) - to), -ARC, ARC) : 0;
  let lo = Math.min(0, arc);
  let hi = Math.max(0, arc);
  const u = free ? Math.min(1, since / TURNS) : 0;
  if (p.rush.edge && !free) {
    const bend = clamp(wrap(-Math.PI / 2 - to), -BEND, BEND) * (Number.isFinite(p.rush.shedAt) ? clamp((p.rush.shedAt - state.t - 0.3) / 0.6, 0, 1) : 1);
    lo = Math.min(lo, bend);
    hi = Math.max(hi, bend);
  }
  if (free) {
    const sp = Math.sqrt((p.vx || 0) * (p.vx || 0) + (p.vy || 0) * (p.vy || 0));
    const path = sp > 0.5 ? clamp(wrap(Math.atan2(p.vy, p.vx) - to), -1.2, 1.2) * Math.min(1, sp - 0.5) : 0;
    lo += (Math.min(0, path) - lo) * u;
    hi += (Math.max(0, path) - hi) * u;
  }
  let off = wrap(face - to);
  if (off >= lo && off <= hi) return face;
  const under = wrap(off - lo);
  const over = wrap(off - hi);
  off = Math.abs(over) < Math.abs(under) ? over : under;
  const a = Math.abs(off);
  const right = HELD[0] + (FREE[0] - HELD[0]) * u;
  const most = HELD[1] + (FREE[1] - HELD[1]) * u;
  if (!(a > right)) return face;
  const kept = right + (most - right) * (1 - Math.exp((right - a) / (most - right)));
  const w = on ? clamp((state.t - k.t0) / TURNS, 0, 1) : free ? Math.min(1, (AFTER - since) / EASE) : 1 - since / TURNS;
  return face - Math.sign(off) * (a - kept) * w;
}
