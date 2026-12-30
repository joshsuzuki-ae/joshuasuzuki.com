// Transport for the teach tape. The shared flow (app/snap-flow.js) only plays
// the tape through and stops it, so pausing, seeking and changing speed work
// on the tape's own record (app.replay) and let the flow apply each frame.

export const BEAT_HOLD_MS = 2600;
const FOREVER = Infinity;

export function createTapeControl({ app, flow, now, dt = 1 / 60 }) {
  let rp = null;
  let beats = [];
  let at = -1; // the beat last reached
  let onBeat = false; // standing on that beat, its marks up
  let paused = false;
  let left = 0; // what was left of a beat's hold when paused
  let speed = 0.5;
  let seeking = false;
  let holds = [];
  const holdOf = (k) => holds[k] || BEAT_HOLD_MS;

  const last = () => Math.max(0, app.frames.length - 1);
  let frames = [];
  const frameOf = (k) => frames[k];
  const live = () => !!rp && app.replay === rp;
  // The first frame the flow would stop on. Its own test settles rounding,
  // or a beat a hair past a frame's time would never be reached by a jump.
  function firstFrame(t) {
    let f = Math.max(0, Math.ceil(t / dt - 1e-6) - 1);
    while ((f + 1) * dt < t) f++;
    return f;
  }

  function apply() {
    rp.holdUntil = 0;
    flow.tick(0, now());
  }

  function freeze() {
    paused = true;
    left = onBeat && rp.holdUntil ? Math.max(400, rp.holdUntil - now()) : 0;
    rp.holdUntil = FOREVER;
  }

  function thaw() {
    paused = false;
    rp.speed = speed;
    if (onBeat) rp.holdUntil = now() + (left || holdOf(at));
    else rp.holdUntil = 0;
    left = 0;
  }

  // Stand on frame i, between beats.
  function place(i) {
    const f = Math.max(0, Math.min(last(), i));
    at = -1;
    for (let k = 0; k < beats.length; k++) if (frameOf(k) <= f) at = k;
    rp.i = f;
    rp.beats = [];
    rp.tele = null;
    onBeat = false;
    left = 0;
    seeking = true;
    apply();
    seeking = false;
    rp.beats = beats.slice(at + 1);
    if (paused) rp.holdUntil = FOREVER;
  }

  const ctl = {
    // Take hold of the tape the flow has just started. True when it is new.
    // `more(beats, duration)` may give one more beat to end on.
    attach(more) {
      if (!app.replay || app.replay === rp) return false;
      rp = app.replay;
      beats = rp.beats.slice();
      const extra = more && more(beats, app.frames.length * dt);
      if (extra) {
        beats.push(extra);
        rp.beats = beats.slice();
      }
      // The frame each beat falls on, in the order the flow takes them.
      let prev = 0;
      frames = beats.map((b) => (prev = Math.max(prev, firstFrame(b.t))));
      while (frames.length && frames[frames.length - 1] > last()) {
        frames.pop();
        beats.pop();
      }
      holds = [];
      at = -1;
      onBeat = paused = seeking = false;
      left = 0;
      speed = rp.speed || 0.5;
      return true;
    },
    detach() {
      rp = null;
      beats = [];
      at = -1;
      onBeat = paused = false;
    },
    // The flow showed a beat's caption (or took it down).
    reached(shown) {
      if (!live() || seeking) return at;
      if (shown) {
        at = Math.min(beats.length - 1, at + 1);
        onBeat = true;
        // The flow sets its own hold just after it announces the beat.
        const k = at;
        queueMicrotask(() => {
          if (live() && onBeat && !paused && at === k && rp.holdUntil) rp.holdUntil = Math.max(rp.holdUntil, now() + holdOf(k));
        });
      } else onBeat = false;
      return at;
    },
    // How long each beat's caption stays up, in ms.
    setHolds(list) {
      holds = list.slice();
    },
    get active() {
      return live();
    },
    get beats() {
      return beats;
    },
    get beat() {
      return at;
    },
    get holding() {
      return onBeat;
    },
    get paused() {
      return paused;
    },
    get speed() {
      return speed;
    },
    get duration() {
      return app.frames.length * dt;
    },
    get t() {
      return live() ? Math.min(app.frames.length, rp.i + 1) * dt : 0;
    },
    timeOf: (k) => (frameOf(k) + 1) * dt,
    toggle() {
      if (!live()) return;
      if (paused) thaw();
      else freeze();
    },
    pause() {
      if (live() && !paused) freeze();
    },
    seek(t) {
      if (live()) place(Math.round(t / dt) - 1);
    },
    // Go to beat k and stop on it as the tape would have.
    jump(k) {
      if (!live() || !beats[k]) return false;
      rp.i = frameOf(k);
      rp.beats = beats.slice(k);
      at = k - 1;
      rp.tele = null;
      apply();
      left = holdOf(k);
      if (paused) rp.holdUntil = FOREVER;
      return true;
    },
    next() {
      return ctl.jump(at + 1);
    },
    // Back to this beat's start, or the one before when already there.
    prev() {
      if (!live()) return false;
      if (at >= 0 && !onBeat && rp.i - frameOf(at) > 30) return ctl.jump(at);
      return ctl.jump(Math.max(0, at - 1));
    },
    restart() {
      if (!live()) return;
      paused = false;
      rp.speed = speed;
      if (!ctl.jump(0)) place(0);
    },
    setSpeed(v) {
      if (!live()) return;
      speed = v;
      rp.speed = v;
    },
  };
  return ctl;
}
