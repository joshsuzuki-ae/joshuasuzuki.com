// The game's audio, with the calls main.js already makes (situation, roar,
// snap, say, ...) mapped onto the clip engine in ../audio/engine.js. New code
// should use the engine API directly (playCall, qb.*, setSituation, react,
// sfx); see qb/audio/README.md.
import { createGameAudio } from "../audio/engine.js";

export function createAudio(opts) {
  const a = createGameAudio(opts);
  const unlockContext = a.unlock;
  return Object.assign(a, {
    // The first tap or key after the menu is up unlocks audio and starts the
    // download, so the sprites never compete with the first page load.
    unlock() {
      unlockContext();
      a.load();
    },
    // extra: { redZone, twoMinute, hurryUp } for the voices' intensity tier.
    situation(down, bigMoment, extra = {}) {
      a.setSituation({ down, phase: "huddle", lateClose: !!bigMoment, redZone: false, twoMinute: false, hurryUp: false, playClock: null, ...extra });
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
