// How his own steering lives beside the rest of play where he may scramble
// freely (setup.freeScramble): quick taps, the turn of the head, a tuck on
// the move, and what the guide hears of it. No DOM.
import { freeOn } from "../../../../js/sim/free-scramble.js";
import { canManualMove, canPull, wasdVector, ownExit } from "../../pocket.js";
import { escapeYaw, uprightness } from "../../view.js";

export const FEET = Object.freeze({
  tap: 0.1, // seconds a tap no frame saw is held for him: one pocket step
  tuck: 0.5, // share of the way he is going that must be downfield to keep it through a tuck
  looked: 500, // ms after the player turned his head in which leaving the pocket leaves it be
  aside: 0.35, // share of his way out that must be sideways for the head to turn after it
  latch: 0.866, // cos 30°: a push turned further than this takes a new bearing from the view
});

// Whether steering sent now is taken: to move him, or to pull on an RPO.
export const takesSteer = (s) => canManualMove(s) || canPull(s);

// A tap too quick for a frame to see still makes one step. One let go
// before his feet are free is not kept; a key held through that moment is
// simply down when it comes.
export function createTaps() {
  let fresh = null; // { dir, of, up }: pressed and not yet acted on
  let sent = null; // play time at which a kept tap went out
  const clear = () => {
    fresh = null;
    sent = null;
  };
  return {
    clear,
    press(dir, s) {
      if (!freeOn(s) || s.phase !== "live") return clear();
      fresh = { dir, of: s, up: false };
      sent = null;
    },
    lift(dir, s) {
      if (!fresh || fresh.dir !== dir || fresh.up) return;
      if (s !== fresh.of || !takesSteer(s)) return clear();
      fresh.up = true;
    },
    // The keys' vector for this frame.
    keys(keys, s, choosing = false) {
      if (!fresh) return keys;
      if (fresh.of !== s || s.phase !== "live" || choosing) {
        clear();
        return keys;
      }
      const ready = takesSteer(s);
      if (keys.x || keys.y) {
        if (ready) clear();
        return keys;
      }
      if (!fresh.up) return keys; // held against its opposite
      if (!ready || s.throwQueue || (sent !== null && s.t - sent >= FEET.tap)) {
        clear();
        return keys;
      }
      if (sent === null) sent = s.t;
      return wasdVector({ [fresh.dir]: true });
    },
  };
}

// Whether the turn of the head under way (`ease`) goes on while he steers.
// The turn to a receiver he picked always does, and so does the turn after
// his own way out. The opening turn outlasts a step and ends when he runs,
// or at once when his way is tied to where he looks.
export function keepsTurn(ease, s, { picked = false, tied = false } = {}) {
  if (!ease || !freeOn(s)) return false;
  if (picked) return true;
  if (tied || s.tucked || s.qbRunner) return false;
  if (ease.exit) return true;
  return !!ease.opening && !s.scramble && !(s.free && s.free.gait === "run");
}

// The turn an upright phone gives when he runs out of the pocket himself:
// the one an assisted escape gets. Null when the head stays. `since` is ms
// since the player last turned it.
export function exitTurn(s, { touch = false, aspect = 16 / 9, yaw = 0, since = Infinity, tied = false, picked = false } = {}) {
  if (!touch || tied || picked || !(uprightness(aspect) > 0.5) || since < FEET.looked) return null;
  if (!ownExit(s) || s.tucked || s.qbRunner || s.throwQueue) return null;
  const mv = s.moveInput && (s.moveInput.x || s.moveInput.y) ? s.moveInput : { x: s.qb.vx || 0, y: s.qb.vy || 0 };
  const l = Math.hypot(mv.x, mv.y);
  if (l > 0 && Math.abs(mv.x) / l < FEET.aside) return null; // straight back
  const to = escapeYaw(s.scramble.dir || mv.x);
  return Math.sign(to) * (to - yaw) > 0 ? { to, from: 0, rate: 5, exit: true } : null;
}

// With movement tied to the view, the bearing is taken as a push begins and
// kept until the push turns or is let go, so looking about doesn't steer.
export function createBearing() {
  let held = null; // { x, y, yaw }
  return {
    clear() {
      held = null;
    },
    yaw(v, yaw) {
      const l = Math.hypot(v.x, v.y);
      if (!(l > 0)) {
        held = null;
        return yaw;
      }
      const x = v.x / l;
      const y = v.y / l;
      if (!held || x * held.x + y * held.y < FEET.latch) held = { x, y, yaw };
      return held.yaw;
    },
  };
}

// Tucking it while he is already headed downfield keeps his own line.
// Sideways or back, the tuck finds him a lane.
export function keepsThroughTuck(s, x, y) {
  if (!freeOn(s)) return false;
  const l = Math.hypot(x, y);
  return l > 0 && y / l >= FEET.tuck;
}

// What the guide and the other parts hear when he sets off under his own
// steering. `move` is the word the guide has always read for it.
export function steerNote(v, from, device, first = false) {
  return {
    move: device === "touch" || from === "stick" ? "stick" : "keys",
    direct: true,
    from,
    device,
    x: v.x,
    y: v.y,
    pace: v.pace === undefined ? 1 : v.pace,
    analog: v.pace !== undefined,
    first,
  };
}
