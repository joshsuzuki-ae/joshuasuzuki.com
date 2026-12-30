// Steering the head with the player's own settings laid over the mapping in
// ../view.js. At the default settings, on an undisturbed pointer, the yaw is
// exactly what that mapping gives.
import { LOOK_LIMIT, MOUSE_LOOK, THUMB, clamp, anchorMouseLook, mousePitch, mouseYaw, moveMouseLook, turnHead } from "../view.js";

export const LOOK = Object.freeze({
  edge: 0.9, // across the picture, where a pointer with no room left keeps turning him
  edgeRate: 1.6, // radians a second at the very edge
  edgeTop: -0.6, // down the picture, above which the top corners' buttons are
  pitchBleed: 1 / 160, // share of a held nod given back per pixel moved
  takeOver: 6, // pixels of movement that take the head from an automatic turn
  dockReach: 150, // pixels around the live buttons where heading for them holds the head
  dockPad: 28,
  adrift: 0.03, // radians the head may be off its mapping before it is picked up afresh
  astray: 0.01, // across the picture the pointer may be from where it last steered
});

// The yaw for a pointer `nx` across, turned `gain` times as fast about the anchor.
export function gainedYaw(m, nx, gain = 1) {
  if (gain === 1) return mouseYaw(m, nx);
  const x = clamp(nx, -1, 1);
  const right = x >= m.ax;
  const span = right ? 1 - m.ax : 1 + m.ax;
  if (span <= 1e-6) return m.ayaw;
  const room = right ? m.ayaw + LOOK_LIMIT : LOOK_LIMIT - m.ayaw;
  const rate = (Math.min(room, MOUSE_LOOK.steepest * span) / span) * gain;
  const turn = Math.min(room, Math.abs(x - m.ax) * rate);
  return right ? m.ayaw - turn : m.ayaw + turn;
}

export function gainedPitch(ny, gain = 1, invert = false) {
  const p = mousePitch(ny) * Math.min(gain, 1.6);
  return (invert ? -p : p) || 0;
}

// Whether the pointer, on its way somewhere in live play, is heading for the
// buttons in the corner. `dock` is their box in the picture's pixels.
export function towardDock(dock, x, y, dx, dy) {
  if (!dock || !(dock.width > 0)) return false;
  const ox = Math.max(dock.left - x, 0, x - dock.right);
  const oy = Math.max(dock.top - y, 0, y - dock.bottom);
  const far = Math.hypot(ox, oy);
  if (far <= LOOK.dockPad) return true;
  if (far > LOOK.dockReach || !(dy > 0)) return false;
  const tx = clamp(x, dock.left, dock.right) - x;
  const ty = dock.top + dock.height / 2 - y;
  const len = Math.hypot(dx, dy) * Math.hypot(tx, ty);
  return len > 0 && (dx * tx + dy * ty) / len > 0.75;
}

// The head is held where it is: the next move picks it up from there.
export function restLook(m) {
  m.held = true;
  m.steering = false;
}

// The head was turned by hand some other way than moving the pointer (a
// two-finger swipe): the pointer at `nx` picks it up from there.
export function carryLook(m, look, nx, ny = m.ny) {
  anchorMouseLook(m, nx, look.yaw);
  m.nx = nx;
  m.ny = ny;
  m.relevel = true;
  m.steering = false;
}

// Where the pointer was across the picture before a move of `dx` pixels that
// left it at `x` pixels, or null when that can't be told.
function cameFrom(nx, dx, x) {
  if (!(x > 0) || !(nx > -1 && nx < 1)) return null;
  return clamp(nx - (dx * (nx + 1)) / x, -1, 1);
}

// Where the pointer itself last left the head and its mapping.
function leave(m, look) {
  m.left = { nx: m.nx, yaw: look.yaw, ax: m.ax, ayaw: m.ayaw };
}

// An automatic turn pins the mapping where the pointer last steered, which
// may be far from where it rests (on the Snap button, say). The next touch
// of the pointer would throw the head across that distance, so a head found
// off its mapping is pinned again where the pointer comes from. What the
// pointer itself left at an edge is not such a turn. A pointer that went
// elsewhere without steering (in the film view, say) picks the head up too.
function catchUp(m, look, nx, dx, x, gain) {
  if (m.held) return;
  const from = cameFrom(nx, dx, x);
  if (from === null) return;
  const l = m.left;
  if (l && l.yaw === look.yaw && l.ax === m.ax && l.ayaw === m.ayaw && Math.abs(from - l.nx) < LOOK.astray) return;
  if (Math.abs(clamp(gainedYaw(m, from, gain), -LOOK_LIMIT, LOOK_LIMIT) - look.yaw) > LOOK.adrift) anchorMouseLook(m, from, look.yaw);
}

// One pointer move. `opts`: gain, invert, nearTarget, and `live` with `dock`
// and the pointer's `x`, `y` once the ball is snapped, when the only buttons
// left are in a corner. Returns true when the move steers.
export function steerMouse(m, look, nx, ny, dx, dy, opts = {}) {
  const { gain = 1, invert = false, nearTarget = false, live = false, dock = null, x = 0, y = 0 } = opts;
  if (live && !nearTarget && towardDock(dock, x, y, dx, dy)) {
    m.nx = nx;
    m.ny = ny;
    restLook(m);
    return false;
  }
  catchUp(m, look, nx, dx, x, gain);
  const wasHeld = m.held;
  const pitch = look.pitch;
  const yaw = look.yaw;
  const ax = m.ax;
  const ayaw = m.ayaw;
  if (!moveMouseLook(m, look, nx, ny, dx, dy, { nearTarget: nearTarget || live })) {
    m.steering = false;
    return false;
  }
  if (gain !== 1) {
    // (moveMouseLook may have put the plain mapping back at an edge.)
    if (!wasHeld) {
      m.ax = ax;
      m.ayaw = ayaw;
    } else anchorMouseLook(m, nx, yaw);
    look.yaw = clamp(gainedYaw(m, nx, gain), -LOOK_LIMIT, LOOK_LIMIT);
  }
  const want = gainedPitch(ny, gain, invert);
  if (wasHeld || m.relevel) {
    m.nodOff = pitch - want;
    m.relevel = false;
  } else if (m.nodOff) {
    m.nodOff *= Math.max(0, 1 - (Math.abs(dx) + Math.abs(dy) * 2) * LOOK.pitchBleed);
    if (Math.abs(m.nodOff) < 0.002) m.nodOff = 0;
  }
  look.pitch = m.nodOff ? clamp(want + m.nodOff, -THUMB.nod, THUMB.nod) : want;
  m.steering = true;
  leave(m, look);
  return true;
}

// Each frame: a pointer resting at an edge that can't reach as far as the
// head turns keeps turning it. Returns true while it does.
export function edgeTurn(m, look, dt, gain = 1) {
  if (!m.steering || m.held) return false;
  const over = (Math.abs(m.nx) - LOOK.edge) / (1 - LOOK.edge);
  if (!(over > 0)) return false;
  const side = Math.sign(m.nx); // 1 right, where yaw falls
  const limit = -side * LOOK_LIMIT;
  if (Math.abs(gainedYaw(m, side, gain) - limit) < 0.01) return false;
  const next = clamp(look.yaw - side * LOOK.edgeRate * Math.min(1, 0.35 + over) * Math.max(0.7, gain) * dt, -LOOK_LIMIT, LOOK_LIMIT);
  if (next === look.yaw) return false;
  look.yaw = next;
  m.ax = clamp(m.nx, -0.98, 0.98);
  m.ayaw = next;
  leave(m, look);
  return true;
}

// A thumb's drag, with the player's settings.
export function steerThumb(look, dx, dy, { gain = 1, invert = false, grab = false } = {}) {
  const way = grab ? -1 : 1;
  return turnHead(look, dx * gain * way, dy * gain * way * (invert ? -1 : 1));
}

// The arrow keys. A tap nudges and a hold comes up to full speed, so a
// receiver can be picked out without overshooting.
export const KEY_LOOK = Object.freeze({ yaw: 1.9, pitch: 0.9, from: 0.45, ramp: 0.22 });
export function steerKeys(look, held, ramp, dt, { gain = 1, invert = false } = {}) {
  const across = (held.left ? 1 : 0) - (held.right ? 1 : 0);
  const up = ((held.up ? 1 : 0) - (held.down ? 1 : 0)) * (invert ? -1 : 1);
  ramp.t = across ? (ramp.way === across ? ramp.t + dt : dt) : 0;
  ramp.way = across;
  const k = KEY_LOOK.from + (1 - KEY_LOOK.from) * Math.min(1, ramp.t / KEY_LOOK.ramp);
  look.yaw = clamp(look.yaw + across * KEY_LOOK.yaw * k * gain * dt, -LOOK_LIMIT, LOOK_LIMIT);
  look.pitch = clamp(look.pitch + up * KEY_LOOK.pitch * gain * dt, -0.28, 0.28);
  return look;
}
