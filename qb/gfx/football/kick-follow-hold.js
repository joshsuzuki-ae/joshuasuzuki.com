// Keeps a kick's result out of sight while the ball is up: the banner,
// the card, the buttons and the scores. Each hidden element wears a
// finite animation, so nothing stays hidden or styled whatever happens.
// A watch on the game's clock lets go when the view is left or a replay
// starts, waits out a pause, and gives up after `ms` of unpaused time.

const TICK = 100;
const FADE = 240;
const HIDE = { opacity: 0 };

// The unseen buttons stay in place and swallow taps, which would
// otherwise reach the field behind them and skip ahead. Keys go on
// working. A hold whose animation has run out swallows nothing.
function deafen(el, a) {
  if (!el || !a || typeof el.addEventListener !== "function") return null;
  const stop = (ev) => {
    if (a.playState === "finished" || a.playState === "idle") return;
    ev.stopImmediatePropagation();
    ev.preventDefault();
  };
  el.addEventListener("click", stop, true);
  return () => el.removeEventListener("click", stop, true);
}

// Whether an animation brings its element in from nothing.
const fadesIn = (a) => {
  const keys = a.effect.getKeyframes ? a.effect.getKeyframes() : null;
  return !keys || (keys.length > 1 && +keys[0].opacity === 0);
};

// Brings an element in with its own entrance, or a short fade.
function enter(el) {
  try {
    let own = false;
    for (const a of el.getAnimations ? el.getAnimations({ subtree: true }) : []) {
      const t = a.effect && a.effect.getComputedTiming ? a.effect.getComputedTiming() : null;
      if (!t || !Number.isFinite(t.endTime) || t.endTime > 2000 || a.transitionProperty) continue;
      a.currentTime = 0;
      if (a.playState !== "running") a.play();
      if (fadesIn(a)) own = true;
    }
    if (!own) el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: FADE, easing: "ease-out" });
  } catch { /* it is shown either way */ }
}

// Returns release(show). `gone` is called when the watch
// finds the view left or a replay over it.
export function holdBack(e, ms, gone = null) {
  const held = [];
  let timer = null, view = null, done = false, left = ms, still = false, free = null, hear = null;
  const release = (show = false) => {
    if (done) return;
    done = true;
    if (timer && e.cancel) e.cancel(timer);
    timer = null;
    if (hear) hear();
    if (free) free();
    for (const [el, a] of held) {
      a.cancel();
      if (show && !e.calm) enter(el);
    }
  };
  try {
    if (e.keep) free = e.keep();
    for (const el of [e.banner, e.card, e.buttons]) {
      if (!el || typeof el.animate !== "function") continue;
      const a = el.animate([HIDE, HIDE], { duration: ms });
      held.push([el, a]);
      if (el === e.buttons) hear = deafen(el, a);
    }
  } catch { release(); }
  const hold = (on) => {
    still = on;
    for (const [, a] of held) {
      if (on) { if (a.pause) a.pause(); }
      else if (a.play) a.play();
    }
  };
  const watch = () => {
    timer = null;
    if (done) return;
    const now = e.shown ? e.shown() : null;
    if (!view) view = now;
    if (!now || now !== view || (e.replaying && e.replaying())) {
      release();
      if (gone) gone();
      return;
    }
    const paused = !!(e.paused && e.paused());
    if (paused !== still) hold(paused);
    if (!paused && (left -= TICK) <= 0) { release(); return; }
    timer = e.later(watch, TICK);
  };
  if (!done && (held.length || free) && e.later) timer = e.later(watch, TICK);
  return release;
}
