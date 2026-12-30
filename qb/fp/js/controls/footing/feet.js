// How his own steering lives beside the rest of play where he may scramble
// freely (setup.freeScramble): quick taps, the turn of the head, a tuck on
// the move, and what the guide hears of it. No DOM.
import { freeOn } from "../../../../js/sim/free-scramble.js";
import { canManualMove, wasdVector } from "../../pocket.js";

export const FEET = Object.freeze({
  early: 0.2, // seconds before his feet are free that a finished tap still counts
  tap: 0.1, // seconds such a tap is held for him: one pocket step
  tuck: 0.5, // share of the way he is going that must be downfield to keep it through a tuck
});

// A tap too quick for a frame to see, or finished just before his feet come
// free, still makes one step. Keys held through that moment need nothing:
// they are simply down when it comes.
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
      fresh = { dir, of: s, up: null };
      sent = null;
    },
    lift(dir, s) {
      if (fresh && fresh.dir === dir && fresh.up === null) fresh.up = s ? s.t : 0;
    },
    // The keys' vector for this frame.
    keys(keys, s, choosing = false) {
      if (!fresh) return keys;
      if (fresh.of !== s || s.phase !== "live" || choosing) {
        clear();
        return keys;
      }
      const ready = canManualMove(s);
      if (keys.x || keys.y) {
        if (ready) clear();
        return keys;
      }
      if (fresh.up === null) return keys; // held against its opposite
      if (sent !== null) {
        if (s.t - sent >= FEET.tap || !ready || s.throwQueue) {
          clear();
          return keys;
        }
      } else if (s.t - fresh.up > FEET.early || s.throwQueue) {
        clear();
        return keys;
      } else if (!ready) return keys;
      else sent = s.t;
      return wasdVector({ [fresh.dir]: true });
    },
  };
}

// Whether the turn of the head under way (`ease`) goes on while he steers.
// The turn to a receiver he picked always does. The opening turn finishes
// too, since his feet are free before it is done, unless his way is tied to
// where he looks or he has left the pocket.
export function keepsTurn(ease, s, { picked = false, tied = false } = {}) {
  if (!ease || !freeOn(s)) return false;
  if (picked) return true;
  return !!ease.opening && !tied && !s.scramble && !s.tucked && !s.qbRunner;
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
