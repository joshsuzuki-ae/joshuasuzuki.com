// The hold on the replay's last frame. It opens the replay on the spot
// where the play ended, long enough to read the yardage mark, and comes
// round again each time the loop runs out. So that it doesn't sit as a
// still, the All-22 camera eases a little way in toward that spot for as
// long as the hold lasts. The cut back to the start of the tape takes it
// off again.
import { clamp } from "./track.js";

// Seconds the opening hold lasts: after a sack, after any other play, and
// `still` where nothing moves on it (the standard renderer).
export const END_HOLD = Object.freeze({ sack: 1.2, play: 1.0, still: 0.9 });
// Seconds an aftermath is held for once the man is already down, and for
// a run out of bounds.
export const DOWN_HOLD = Object.freeze({ down: 1.0, out: 1.0 });

export function endHold(r, moving = true) {
  if (r && r.kind === "sack") return END_HOLD.sack;
  return moving ? END_HOLD.play : END_HOLD.still;
}

// Share of the way to the spot the camera closes over `time` seconds.
export const DRIFT = Object.freeze({ close: 0.06, time: 1.6, back: 0.25 });

export function createHoldDrift() {
  let of = null, t = 0, k = 0, opens = false, rolling = false, on = false, tx = 0, ty = 0;

  return {
    // Whether the camera is moving on the hold now.
    get on() { return on && t < DRIFT.time; },
    // Once a frame, on the camera about to be drawn. `s` is the finished
    // play, `may` whether the All-22 replay camera is the one in use.
    frame(cam, s, app, dt, may) {
      const lp = app.loopReplay, frames = app.frames;
      if (!may || !lp || !frames || !frames.length || !s) { of = null; on = rolling = false; k = t = 0; return cam; }
      const rests = lp.hold > 0 && lp.i >= frames.length - 1;
      if (lp !== of) { of = lp; opens = rests; rolling = false; on = false; k = t = 0; }
      if (rests && !on && (opens || rolling) && !lp.paused) {
        on = true; t = 0; k = 0;
        const c = (s.carrier && s.byId && s.byId[s.carrier]) || s.qb;
        tx = c ? c.x : cam.x; ty = c ? c.y : cam.y + 30;
      }
      opens = false;
      if (!rests) {
        rolling = !lp.paused && lp.i < frames.length - 1;
        if (on) { on = false; if (!lp.paused || lp.i < frames.length - 30) k = 0; }
        // Scrubbed off the end, the drift eases away.
        k = Math.max(0, k - (dt > 0 ? dt / DRIFT.back : 1));
      } else if (on && !lp.paused && dt > 0) {
        t = Math.min(DRIFT.time, t + dt);
        const u = t / DRIFT.time;
        k = 1 - (1 - u) * (1 - u);
      }
      if (k > 0) {
        const m = DRIFT.close * clamp(k, 0, 1);
        // Toward a point between the middle of the picture and the spot,
        // so the mark stays well inside it.
        const far = cam.pitch < -0.05 ? cam.z / Math.tan(-cam.pitch) : 30;
        const mx = cam.x + Math.cos(cam.yaw) * far, my = cam.y + Math.sin(cam.yaw) * far;
        const ax = mx + clamp((tx - mx) * 0.5, -8, 8), ay = my + clamp((ty - my) * 0.5, -8, 8);
        cam.x += (ax - cam.x) * m;
        cam.y += (ay - cam.y) * m;
        cam.z -= cam.z * m;
      }
      return cam;
    },
  };
}
