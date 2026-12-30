// Carries a replay timeline's fill and thumb along while the replay runs at
// a steady rate. The browser moves them itself, on the compositor, so the
// page is neither restyled nor repainted for them each frame. Each frame
// only checks that they are still where the replay is.

export const GLIDE = Object.freeze({
  slack: 45, // ms of real time the bar may be off before it is put right
  stall: 120, // ms the replay may stand still before the bar stops with it
  tries: 4, // corrections within `window` ms before giving up for `rest` ms
  window: 1500,
  rest: 3000,
  range: 250, // ms between updates of the unseen range input
});

const FILL = [{ transform: "scaleX(0)" }, { transform: "scaleX(1)" }];
const SLIDE = [{ transform: "translateX(0%)" }, { transform: "translateX(100%)" }];

export function createGlide(fill, slide) {
  const doc = fill.ownerDocument;
  const line = doc && doc.timeline;
  const able = !!line && typeof fill.animate === "function" && !!slide && typeof slide.animate === "function";
  let anims = null;
  let dur = 0, rate = 0;
  let lastT = -1, movedAt = 0;
  let fixes = 0, since = 0, restUntil = -1;
  const tally = { starts: 0, fixes: 0, rests: 0 };

  function stop() {
    if (!anims) return false;
    for (const a of anims) a.cancel();
    anims = null;
    return true;
  }

  function seat(now, t) {
    for (const a of anims) {
      a.playbackRate = rate;
      a.startTime = now - (t * 1000) / rate;
    }
  }

  return {
    tally,
    get on() {
      return !!anims;
    },
    stop,
    // Whether the bar is being carried. `v` is the replay's rate, 0 when it
    // isn't running in real time.
    follow(t, d, v) {
      if (!able || !(v > 0) || !(d > 0) || t >= d || !fill.isConnected) {
        stop();
        lastT = -1;
        return false;
      }
      const now = line.currentTime;
      if (typeof now !== "number") {
        stop();
        return false;
      }
      if (t !== lastT) {
        lastT = t;
        movedAt = now;
      } else if (now - movedAt > GLIDE.stall) {
        stop();
        return false;
      }
      if (now < restUntil) return false;
      if (anims && d !== dur) stop();
      if (!anims) {
        dur = d;
        rate = v;
        const o = { duration: d * 1000, fill: "forwards" };
        anims = [fill.animate(FILL, o), slide.animate(SLIDE, o)];
        seat(now, t);
        tally.starts++;
        return true;
      }
      if (v !== rate) {
        rate = v;
        seat(now, t);
        return true;
      }
      const a = anims[0];
      const at = a.playState === "idle" || a.currentTime === null ? NaN : a.currentTime / 1000;
      const off = Math.abs(at - t) * 1000 / rate;
      if (off <= GLIDE.slack) return true;
      if (Number.isNaN(off)) {
        stop();
        return false;
      }
      if (now - since > GLIDE.window) {
        since = now;
        fixes = 0;
      }
      if (++fixes > GLIDE.tries) {
        stop();
        restUntil = now + GLIDE.rest;
        fixes = 0;
        tally.rests++;
        return false;
      }
      tally.fixes++;
      seat(now, t);
      return true;
    },
    now: () => (able ? line.currentTime || 0 : 0),
  };
}
