// The score bug in the less common states of a Situation: how a drive
// ended, the last minutes of a half, and a timeout just called.
import { clockRegime } from "../../../js/sim/series.js";
import { outcomeOf } from "./news.js";

// How long the bug names a timeout just called.
export const CALL_MS = 2400;

const seriesOf = (app) => {
  const g = app && app.game;
  return g && g.mode === "situation" && g.sitGame ? g.sitGame.series || null : null;
};
const cell = (parts, mark) => parts.find((p) => p.getAttribute("data-sb") === mark) || null;

// What each app's bug last showed of timeouts, and the call on show.
const watched = new WeakMap();

function drop(w) {
  if (w.call && w.call.timer) clearTimeout(w.call.timer);
  w.call = null;
}

const playing = (app) => !!app.sitSnap || (!!app.state && app.state.phase !== "presnap" && app.state.phase !== "dead");

// Notes a timeout either side has used since the last look at this drive.
// (Timeouts spent while the opponent had the ball come with a new drive.)
function follow(app, ser) {
  let w = watched.get(app);
  if (!w) watched.set(app, (w = { ser: null, left: [0, 0], call: null, bug: null }));
  const left = ser ? [ser.timeouts, ser.oppTimeouts] : [0, 0];
  if (w.ser !== ser || !ser || ser.over || ser.pendingTry || playing(app)) drop(w);
  else {
    const side = [0, 1].find((i) => left[i] < w.left[i]);
    if (side !== undefined) {
      drop(w);
      const sit = app.game.situation || {};
      const who = side ? sit.defense : sit.offense;
      const call = (w.call = { side, pip: Math.max(0, left[side]), text: who ? `${who} timeout` : "Timeout", timer: null });
      call.timer = setTimeout(() => {
        if (w.call !== call) return;
        w.call = null;
        if (w.bug) unmark(w.bug);
      }, CALL_MS);
      if (call.timer && call.timer.unref) call.timer.unref();
    }
  }
  w.ser = ser;
  w.left = left;
  return w.call;
}

function unmark(el) {
  for (const c of el.children) {
    if (c.hasAttribute("data-sb-call")) c.removeAttribute("data-sb-call");
    if (c.hasAttribute("data-sb-called")) c.removeAttribute("data-sb-called");
    unmark(c);
  }
}

// `parts` are the cells about to be shown, already dressed (hud.js).
// Returns the cells to show.
export function stateParts(parts, app) {
  if (!app || typeof app !== "object") return parts;
  const ser = seriesOf(app);
  const call = follow(app, ser);
  if (!ser || !parts.length) return parts;
  const down = cell(parts, "down"), spot = cell(parts, "spot");
  if (!down) return parts;

  const o = outcomeOf(app.game, ser);
  if (o && o.kind !== "try") {
    // The drive is over, so the spot it was played from says nothing now.
    // The outcome takes that room, as the board's headline does.
    down.setAttribute("data-sb-end", o.kind);
    if (o.kind === "patMissed") down.setAttribute("data-tone", "bad");
    return spot ? parts.filter((p) => p !== spot) : parts;
  }

  if (call && spot) {
    down.setAttribute("data-sb-call", call.text);
    spot.setAttribute("data-sb-called", "");
    const team = parts[call.side];
    if (team) {
      team.setAttribute("data-sb-called", "");
      const pips = team.querySelector(".to-pips");
      const pip = pips && pips.children[call.pip];
      if (pip) pip.setAttribute("data-sb-called", "");
    }
  }
  return parts;
}

// How pressed the offense is by the clock showing `secs`: "last" inside
// the final minute, "late" from the two-minute warning, or "". Only while
// it needs points; a lead being run out wants the clock to go.
export function lateOf(game, ser, secs) {
  if (!ser || ser.over || ser.pendingTry || (game && game.pendingTwoPt)) return "";
  if ((ser.quarter !== 2 && ser.quarter !== 4) || !(secs <= 120)) return "";
  const goal = game && game.situation ? game.situation.goal : null;
  if (clockRegime({ quarter: ser.quarter, clock: secs, us: ser.us, them: ser.them }, goal).mode !== "hurry") return "";
  return secs < 60 ? "last" : "late";
}

// Marks the clock by the time it shows, which runs ahead of the series'.
function markClock(bug, app) {
  const el = bug.querySelector("[data-sit-clock]");
  if (!el) return;
  const m = /(\d+):(\d\d)$/.exec(el.textContent);
  const late = m ? lateOf(app.game, seriesOf(app), +m[1] * 60 + +m[2]) : "";
  if ((el.getAttribute("data-sb-late") || "") === late) return;
  if (late) el.setAttribute("data-sb-late", late);
  else el.removeAttribute("data-sb-late");
}

// After the cells are in `bug`, on every refresh.
export function stateShown(bug, app) {
  if (!bug || !app) return;
  const w = watched.get(app);
  if (w) w.bug = bug;
  markClock(bug, app);
}

// After the clock in `bug` has ticked.
export function stateTick(bug, app) {
  if (bug && app) markClock(bug, app);
}

// More values that, changing, must reach the score bug in the same frame.
export const stateWatched = (app) => {
  const ser = seriesOf(app);
  return ser ? [ser.oppTimeouts, ser.pendingTry, ser.quarter, !!app.game.pendingTwoPt] : [];
};
