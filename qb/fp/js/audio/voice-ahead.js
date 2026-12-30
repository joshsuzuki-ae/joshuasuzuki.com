// Decides what speech to decode before it is asked for.
import { extrasAhead, linesAhead, nextAhead, nextSlot } from "./ahead.js";
import { stagedLines, stageOf } from "./voice-stages.js";

const SPARE = 6; // seconds of the cache extras leave free
const LOOK = 0.25; // seconds between looks for the next down

// voices: the voice cache. audio: the wrapped engine. hosted: its `hosted`.
// game(): what main.js lends, or null. log(cue, detail).
// May also return wrap(playCall): what plays a coach's call in its place.
// `staged`: prepare for one part of the down at a time (voice-stages.js).
export function createVoiceAhead({ voices, audio, hosted, game, log = () => {}, staged = false }) {
  let where = null;
  let wait = LOOK;
  let seen = null; // the next scenario already prepared
  let asked = null; // the game whose later snaps were asked for
  let built = null;

  if (voices.watch) voices.watch((detail) => log("call.filled", detail));

  // Adds extras while they fit in the cache.
  function within(ids, extras) {
    if (!voices.cost) return ids;
    const out = new Set(ids);
    let left = voices.room() - SPARE - voices.cost(ids);
    for (const id of extras) {
      if (out.has(id)) continue;
      const c = voices.cost([id]);
      if (c > left) break;
      left -= c;
      out.add(id);
    }
    return [...out];
  }

  function lookAhead() {
    const g = game();
    const app = g && g.app;
    const slot = nextSlot(app);
    if (slot < 0 || !audio.enabled || !hosted.manifest || !hosted.has("coach")) return;
    const day = app.game;
    let sc = day.scenarios[slot];
    if (!sc) {
      // A game begun on its first snap alone gets the rest later.
      const rest = day.options.prebuilt && day.options.prebuilt.rest;
      if (rest && typeof rest.then === "function" && asked !== day) {
        asked = day;
        built = null;
        rest.then((d) => {
          if (asked === day && d && Array.isArray(d.scenarios)) built = d.scenarios;
        }, () => {});
      }
      sc = asked === day && built ? built[slot] : null;
    }
    // (The game takes a copy of a snap that arrives late.)
    if (!sc || (seen && (sc === seen || (sc.seed !== undefined && sc.seed === seen.seed && sc.concept === seen.concept)))) return;
    seen = sc;
    try {
      const ids = hosted.takes(nextAhead(day, sc));
      if (!ids.length) return;
      voices.prepare(ids);
      log("call.ahead", { words: ids.length });
    } catch (err) {
      console.warn("QB1 audio:", err);
    }
  }

  function stage(app) {
    where = stageOf(app);
    if (where === "over") {
      if (!seen) voices.prepare([]);
      return;
    }
    seen = null;
    voices.prepare(stagedLines(app, { takes: hosted.takes, cost: voices.cost, has: audio.hasClip }));
  }

  return {
    // Decodes ahead what this down is likely to need, soonest first.
    prepare() {
      const g = game();
      const s = g && g.app && g.app.state;
      if (staged) {
        if (s && s.phase === "presnap" && audio.enabled && hosted.manifest) stage(g.app);
        return;
      }
      if (!s || s.phase !== "presnap" || !audio.enabled || !hosted.manifest) return;
      seen = null;
      const { lines, relays, calls, callOpts } = linesAhead(s, g.app.flow, audio.hasClip);
      // The relay follows the call, so it goes ahead of the lines at the line.
      const all = [...new Set([...hosted.takes({ relays, calls, callOpts }), ...hosted.takes({ lines })])];
      voices.prepare(within(all, hosted.takes({ lines: extrasAhead(s, audio.hasClip) })));
    },
    // Each frame while sound is on.
    tick(dt) {
      wait -= dt || 0;
      if (wait > 0) return;
      wait = LOOK;
      if (staged) {
        const g = game();
        const app = g && g.app;
        if (app && audio.enabled && hosted.manifest && stageOf(app) !== where) stage(app);
      }
      lookAhead();
    },
    // Logs how many of a call's clips were decoded when it was asked for.
    wrap: (playCall) => (c, opts = {}) => {
      const ids = hosted.manifest ? hosted.takes({ calls: [c], callOpts: opts }) : [];
      const ready = ids.filter((id) => hosted.clip(id)).length;
      const h = playCall(c, opts);
      if (h.played) log("call.words", { ready, of: ids.length });
      return h;
    },
  };
}
