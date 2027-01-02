// Tells the new renderer's players where the replay after the whistle
// stands, so that a sack or a tackle can play out there. `core.aftermath`
// on the renderer's side takes it (qb/gfx/anim/aftermath.js).
//
// It plays on the hold the All-22 replay opens with and each time the loop
// runs off the end of the tape. Scrubbing there shows the tape.

import { asPlayed } from "../../../js/gameday/screen-picture.js";
import { markHold } from "../camera/hold-mark.js";
import { DOWN_HOLD } from "../camera/down-hold.js";

// The longest the end of the tape is held for a fall, in real seconds.
export const LONGEST = 1.5;
// In slow motion, enough to see the man reach the ground.
export const LANDS = 1.0, LONGEST_SLOW = 2;

const KINDS = new Set(["sack", "complete", "scramble", "run"]);
const ends = (s) => {
  const r = s && s.phase === "dead" ? asPlayed(s.result) : null;
  // An interception ends in a fall only where the struggle was played out.
  return !!r && (KINDS.has(r.kind) || (r.kind === "int" && !!s.tackle && !r.pick6)) && !r.fumble && !r.oob && !r.td && !s.incompleteTail;
};
// A carrier run out of bounds runs on over the sideline.
const runsOut = (s) => {
  const r = s && s.phase === "dead" ? s.result : null;
  return !!r && !!r.oob && !r.td && !r.fumble && (r.kind === "complete" || r.kind === "run") && !!s.carrier && !s.incompleteTail;
};
const pace = (lp) => (lp.speed > 0 ? lp.speed : 1);

function sideOf(game) {
  const p = typeof game.picture === "function" ? game.picture() : null;
  const w = p && p.isNew && p.world ? p.world.world : null;
  const core = w && w.parts && w.parts.players ? w.parts.players.core : null;
  const a = core && core.aftermath;
  return a && typeof a.tell === "function" ? a : null;
}

function all22(view) {
  if (!view || view.mode !== "sky") return false;
  const angles = globalThis.fpReplayAngles;
  if (!angles) return true;
  const c = angles.current;
  return c === "all22" || c === null || c === undefined;
}

// Whether the picture now in use draws the men in `s.tackle` going down
// before the whistle, so that they lie on the turf at `s.tackle.t1`.
// False with the earlier renderer.
function earlyIn(game, s) {
  if (!s || !s.tackle || !game) return false;
  const a = sideOf(game);
  return !!a && typeof a.drawnEarly === "function" && !!a.drawnEarly(s);
}
let asking = null, looking = null;
// The same for the page's own aftermath, for game flow and sound to ask.
export const drawnEarly = (s) => (asking ? asking(s) : false);
// Whether the page is showing live play from the helmet.
export const fromHelmet = () => (looking ? looking() : false);

export function createAftermath(game) {
  let off = false, side = null, told = false;
  const early = (s) => {
    if (off) return false;
    try { return earlyIn(game, s); } catch (err) { return false; }
  };
  asking = early;
  looking = () => !!game.view && game.view.mode === "helmet";
  let out = null, outOf = null; // the run-out asked for, and whose
  let on = null; // { lp, s, id, len, real, own, set, onward }
  let seen = null; // the loop last looked at
  let rolling = false; // it was playing short of its end
  let liveOf = null; // the play whose live aftermath the film camera showed
  let count = 0;
  const news = { state: null, id: 0, dt: 0, last: 0, onward: false, keep: false, frames: null, out: null };
  const keep = { state: null, keep: true, frames: null, out: null };

  const tell = (n) => { told = !!n; return side.tell(n); };
  const show = () => { news.frames = game.app.frames || null; const len = tell(news); news.state = news.frames = null; return len; };
  const retain = (s) => { keep.state = s; keep.frames = game.app.frames || null; side.tell(keep); keep.state = keep.frames = null; told = false; };
  const quiet = () => { if (told && side) tell(null); };

  function end() {
    if (!on) return;
    const { lp, own, set } = on;
    on = null;
    // Left early: give back only the time added here.
    if (set > 0 && lp.hold > 0 && lp.hold <= set + 1e-9 && own < lp.hold) lp.hold = Math.max(1e-3, own);
  }

  // Holds the end of the tape while the fall plays.
  function hold() {
    const lp = on.lp, v = pace(lp);
    const want = v < 1 ? Math.max(on.len, Math.min(on.len, LANDS) / v) : on.len;
    const cap = v < 1 ? LONGEST_SLOW : LONGEST;
    const left = Math.min(want, cap) - on.real;
    if (lp.hold > on.set + 1e-9) { on.own = lp.hold; on.set = 0; } // someone else lengthened it
    if (left > lp.hold) lp.hold = on.set = left;
  }

  function frame(s, tape, dt) {
    const app = game.app, view = game.view;
    if (!app) return;
    const lp = app.loopReplay || null;
    if (!lp && !on && !told && !(s && s.phase === "dead")) { seen = null; rolling = false; liveOf = null; return; }
    const now = sideOf(game);
    if (now !== side) { end(); side = now; told = false; }
    const calm = typeof game.calm === "function" && !!game.calm();
    const runs = runsOut(s);
    if (runs && outOf !== s) { outOf = s; out = markHold(s) || true; }
    news.out = keep.out = runs ? out : null;
    if (!side || calm || !(runs || ends(s)) || app.runFilm || app.sitSnap || app.sideline) {
      end(); quiet();
      seen = lp; rolling = false; liveOf = null;
      return;
    }
    const step = dt > 0 ? Math.min(0.1, dt) : 0;
    const open = !app.replay && all22(view);
    const carried = !!(game.carryOn && typeof game.carryOn.holds === "function" && game.carryOn.holds(s));
    if (!lp || !tape || app.replay) {
      end();
      if (!app.replay && !lp) {
        retain(s);
        liveOf = open ? s : null;
      } else { quiet(); liveOf = null; }
      seen = lp; rolling = false;
      return;
    }
    const last = app.frames ? app.frames.length - 1 : -1;
    const rests = last >= 0 && lp.hold > 0 && lp.i >= last;
    const fresh = lp !== seen;
    if (on && (on.lp !== lp || on.s !== s || !rests || !open || carried)) end();
    else if (on) {
      if (!lp.paused) {
        on.real += step; on.own -= step;
        hold();
      }
    } else if (rests && open && !carried && !lp.paused && (fresh || rolling)) {
      Object.assign(news, { state: s, id: ++count, dt: step, last, onward: fresh && liveOf === s });
      let len = show();
      // Already down when the tape ends, there is less left to watch.
      if (len > 0) len = Math.min(len, runs ? DOWN_HOLD.out : early(s) ? DOWN_HOLD.down : len);
      if (len > 0) {
        on = { lp, s, id: count, len, real: 0, own: lp.hold, set: 0, onward: news.onward };
        hold();
      } else quiet();
      seen = lp; rolling = false; liveOf = null;
      return;
    }
    seen = lp; liveOf = null;
    rolling = !lp.paused && !(lp.hold > 0) && lp.i < last;
    if (on) {
      Object.assign(news, { state: s, id: on.id, dt: lp.paused ? 0 : step * pace(lp), last, onward: on.onward });
      show();
    } else if (rests) {
      retain(s);
    } else quiet();
  }

  return {
    // Whether `s.tackle` is drawn going down before the whistle.
    drawnEarly: early,
    // Whether a fall is playing out on the replay's last frame.
    get on() { return !!on && !off && on.real * pace(on.lp) < on.len; },
    // Once a frame, before the picture is drawn. `game` is { app, view,
    // picture(), carryOn, calm() }; `s` the snap's own state, `tape` what
    // the replay shows or null, `dt` seconds since the last frame.
    frame(s, tape, dt) {
      if (off) return;
      try { frame(s, tape, dt); } catch (err) {
        off = true;
        try { end(); quiet(); } catch (e) { /* nothing more to undo */ }
        console.warn("[fp] the replay's aftermath is off:", err);
      }
    },
  };
}
