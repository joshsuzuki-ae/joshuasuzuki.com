// The game's audio, with the calls main.js already makes (situation, roar,
// snap, say, ...) mapped onto the clip engine in ../audio/engine.js. New code
// should use the engine API directly (playCall, qb.*, setSituation, react,
// sfx); see qb/audio/README.md.
import { createGameAudio } from "../audio/engine.js";

export function createAudio(opts) {
  const a = createGameAudio(opts);
  const unlockContext = a.unlock;
  const enable = a.setEnabled;
  // Once the menu has settled, fetch the coach's clips so the first call is
  // heard. Nothing is fetched while sound is off.
  if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
    const idle = () => {
      const go = () => a.enabled && a.prefetch();
      if (typeof window.requestIdleCallback === "function") window.requestIdleCallback(go, { timeout: 2000 });
      else setTimeout(go, 500);
    };
    if (typeof document !== "undefined" && document.readyState !== "complete") window.addEventListener("load", idle, { once: true });
    else idle();
  }
  return Object.assign(a, {
    // The first tap or key after the menu is up unlocks audio and starts the
    // download, so the sprites never compete with the first page load.
    unlock() {
      unlockContext();
      a.load();
    },
    // Turning sound on is itself the gesture that unlocks it.
    setEnabled(on) {
      enable(on);
      if (a.enabled) a.load();
    },
    situation(down, bigMoment) {
      a.setSituation({ down, phase: "huddle", lateClose: !!bigMoment });
    },
    hush() {
      a.setSituation({ phase: "live" });
    },
    roar(amount = 1) {
      a.react(amount >= 1 ? "td" : "bigPlay", { offenseHome: true });
    },
    groan() {
      a.react("int", { offenseHome: true });
    },
    snap() {
      a.sfx("snap");
    },
    pop() {
      a.sfx("throw");
    },
    catchThud() {
      a.sfx("catch");
    },
    hit() {
      a.sfx("hit");
    },
    whistle() {
      a.sfx("whistle");
    },
    tick() {
      a.sfx("tick");
    },
    say(text) {
      return a.qb.bark(text);
    },
  });
}
