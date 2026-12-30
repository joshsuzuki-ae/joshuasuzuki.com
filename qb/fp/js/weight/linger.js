// A looping replay nobody touches comes to rest on the play's last frame.
// Whatever the player then does with the replay's controls plays it again.
// A pause the player made is left as it is. No DOM.

export const LINGER = Object.freeze({
  alone: 30, // s without input before the replay rests
  loops: 2, // whole loops shown before it may
  edge: 0.1, // s left of the hold at a loop's end when it is stopped
  step: 0.8, // s after the last step by key before play goes on
});

// `flow` has toggleLoopPause(on).
export function createLinger(flow) {
  let of = null, loops = 0, whole = false, rested = false, wait = -1, grabbed = false, stepped = false;
  const was = { i: 0, speed: 1, angle: "", held: false, end: false };

  const keep = (lp, angle, held, end) => {
    was.i = lp.i; was.speed = lp.speed; was.angle = angle; was.held = held;
    was.end = lp.hold > 0 && lp.i >= end;
  };

  return {
    get rested() { return rested; },
    get loops() { return loops; },
    // The timeline was taken hold of, perhaps let go before the next frame.
    grab() { if (rested) grabbed = true; },
    // A step by key, which may have nowhere to go.
    jog() { if (rested) stepped = true; },

    // Once a frame. `end` is the last frame's index, `alone` seconds
    // without input, `angle` the camera chosen, `held` whether the
    // timeline is being dragged. True when it paused or resumed the replay.
    tick(lp, end, dt, alone, angle, held) {
      if (lp !== of) {
        of = lp; loops = 0; rested = false; wait = -1; grabbed = stepped = false;
        whole = lp.i < end && !(lp.hold > 0) && lp.i <= 12;
        keep(lp, angle, held, end);
        return false;
      }
      const atEnd = lp.hold > 0 && lp.i >= end;
      const moved = Math.abs(lp.i - was.i) > 1e-6;
      let did = false;

      if (rested) {
        if (!lp.paused) rested = false; // play or restart
        else {
          if (moved || stepped) wait = LINGER.step;
          else if (wait >= 0) wait = Math.max(0, wait - dt);
          if (held || grabbed) wait = 0;
          if (!held && (wait === 0 || lp.speed !== was.speed || angle !== was.angle)) {
            flow.toggleLoopPause(false);
            rested = false;
            did = true;
          }
        }
        if (!rested) { loops = 0; wait = -1; whole = lp.i <= 12; }
      } else if (!lp.paused) {
        if (!atEnd && (was.end || lp.i < was.i)) whole = lp.i <= 12;
        if (atEnd && !was.end && whole) { loops++; whole = false; }
        if (atEnd && loops >= LINGER.loops && alone >= LINGER.alone && lp.hold <= Math.max(LINGER.edge, dt * 1.5)) {
          flow.toggleLoopPause(true);
          rested = true; wait = -1;
          did = true;
        }
      } else if (moved || held) whole = false;
      grabbed = stepped = false;

      keep(lp, angle, held, end);
      return did;
    },

    // Whether the replay stands as it was left.
    same(lp, angle, held) {
      return !grabbed && !stepped && !!lp && lp === of && !!lp.paused && lp.i === was.i && lp.speed === was.speed && angle === was.angle && held === was.held;
    },
    // Gives a rested replay back, as when the lighter weight is turned off.
    release(lp) {
      if (rested && lp && lp === of && lp.paused) flow.toggleLoopPause(false);
      of = null; rested = false; loops = 0; wait = -1; grabbed = stepped = false;
    },
  };
}
