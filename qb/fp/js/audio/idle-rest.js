// Lets the audio context sleep on screens where nothing needs it. It runs on
// timers of its own, so it works whether or not frames are drawn.
//
// Under `lean` the crowd behind the pause menu fades out and the context
// sleeps; a cue wakes it for a few seconds, so that moving through the menu
// doesn't wake it at every step. In a menu, or on a replay held still, the
// same happens after a while without input, and the next press brings the
// crowd back. Always, a context with nothing audible sleeps.

export const PAUSE_FADE = 1.8; // seconds
export const MENU_IDLE = 30; // seconds without input
export const MENU_FADE = 2;
const BACK = 0.15; // seconds to bring the crowd back for play
const BACK_MENU = 1;
const SILENT = 3; // seconds of true silence before sleeping
const LINGER = 0.6; // seconds awake after the last cue
export const PAUSE_LINGER = 3; // the same in pause
const LOOK = 500; // ms between looks while waiting to sleep

const IDLE = new Set(["pause", "menu", "end", "replayHeld"]);
// Time alone in a running replay counts toward the rest once it is held.
const REPLAYING = new Set(["replay", "replaySlow"]);

// ctx, mixer: the context and its mixer (mixer.calm, mixer.cueEnds).
// lean(): whether the crowd may be faded. able(): sound is on and the tab seen.
// silent(): nothing in the background can be heard. busy(): a sound is playing.
export function createRest({ ctx, mixer, lean = () => false, able = () => true, silent = () => false, busy = () => false, log = () => {}, now = () => performance.now() }) {
  let scene = "play";
  let calm = false; // the crowd is faded or fading
  let calmAt = 0; // context time the fade ends
  let asleep = false;
  let waking = null;
  let falling = null;
  let timer = 0;
  let inputAt = 0; // ms of the last input
  let quietAt = 0; // ms since when it has been silent
  let holdUntil = 0; // context time before which it stays awake

  const menu = () => scene !== "pause" && IDLE.has(scene);
  const linger = () => (scene === "pause" ? PAUSE_LINGER : LINGER);
  const clear = () => {
    clearTimeout(timer);
    timer = 0;
  };
  const later = (ms) => {
    clear();
    timer = setTimeout(look, Math.max(20, ms));
    if (timer && timer.unref) timer.unref();
  };

  function fade(seconds) {
    calm = true;
    calmAt = ctx.currentTime + seconds;
    mixer.calm(false, seconds);
  }
  function restore(seconds) {
    if (!calm) return;
    calm = false;
    mixer.calm(true, seconds);
  }

  function sleep() {
    if (asleep) return;
    asleep = true;
    clear();
    log("rest", { scene });
    falling = Promise.resolve(ctx.suspend()).catch(() => {}).then(() => (falling = null));
  }

  // Resolves once the context runs again.
  function wake() {
    if (!asleep) return waking || Promise.resolve();
    asleep = false;
    holdUntil = ctx.currentTime + LINGER;
    quietAt = now();
    const go = () => Promise.resolve(ctx.resume()).catch(() => {});
    const p = (waking = (falling ? falling.then(go) : go()).then(() => {
      if (waking === p) waking = null;
      if (IDLE.has(scene)) later(LOOK);
    }));
    log("wake", { scene });
    return p;
  }

  function look() {
    timer = 0;
    if (!IDLE.has(scene) || asleep) return;
    if (!able()) return;
    if (waking || ctx.state !== "running") return later(LOOK);
    const t = ctx.currentTime;
    const ms = now();
    if (!calm) {
      if (lean()) {
        if (scene === "pause") fade(PAUSE_FADE);
        else if (ms - inputAt >= MENU_IDLE * 1000) fade(MENU_FADE);
      }
    }
    const hushed = calm && t >= calmAt;
    const mute = !calm && silent();
    if (!mute) quietAt = ms;
    if (hushed || (mute && ms - quietAt >= SILENT * 1000)) {
      if (t >= Math.max(holdUntil, mixer.cueEnds + linger()) && !busy()) return sleep();
    }
    later(LOOK);
  }

  return {
    get asleep() {
      return asleep;
    },
    // Asleep or on the way back: what is scheduled now will be heard.
    get resting() {
      return asleep || !!waking;
    },
    get waking() {
      return !!waking;
    },
    scene(next) {
      if (next === scene) return;
      const was = scene;
      scene = next;
      quietAt = now();
      if (!(REPLAYING.has(was) && (next === "replayHeld" || REPLAYING.has(next)))) inputAt = quietAt;
      if (!IDLE.has(next)) {
        clear();
        restore(BACK);
        wake();
        return;
      }
      if (next === "pause") {
        if (lean()) fade(PAUSE_FADE);
      } else if (was === "pause" || !IDLE.has(was)) {
        restore(BACK_MENU);
        wake();
      }
      if (!asleep) later(LOOK);
    },
    // A cue is about to sound. Resolves when the context runs.
    cue() {
      // (A running replay may cue by itself.)
      if (!REPLAYING.has(scene)) inputAt = now();
      if (menu()) restore(BACK_MENU);
      holdUntil = Math.max(holdUntil, ctx.currentTime + LINGER);
      return wake();
    },
    // The game itself asks for a sound.
    need() {
      if (!asleep && !calm) return;
      inputAt = now();
      if (scene !== "pause") restore(BACK);
      wake();
    },
    // The player pressed something, or (`soft`) only moved the pointer.
    input(soft = false) {
      if (!menu() && !REPLAYING.has(scene)) return;
      if (soft && calm) return;
      inputAt = now();
      if (calm) {
        restore(BACK_MENU);
        wake();
      }
    },
    // `lean` or a volume changed.
    reweigh() {
      if (asleep && !calm && !silent()) wake();
      inputAt = now();
      if (!lean() && calm) {
        restore(BACK_MENU);
        wake();
      }
      if (IDLE.has(scene) && !asleep) later(LOOK);
    },
    // Something else took the context over (sound off, hidden tab), or gave it back.
    reset() {
      clear();
      asleep = false;
      waking = null;
      restore(BACK);
      inputAt = quietAt = now();
    },
    resume() {
      inputAt = quietAt = now();
      // A suspend asked for before reset() may land after the context was
      // handed back.
      if (falling) falling.then(() => !asleep && able() && ctx.state !== "running" && Promise.resolve(ctx.resume()).catch(() => {}));
      if (IDLE.has(scene) && !asleep) later(LOOK);
    },
  };
}
