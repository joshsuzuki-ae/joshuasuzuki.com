// Tips for getting out of trouble: throwing the ball away, tucking it and
// running, and snapping before the play clock runs out. Each comes once, as
// advice for next time after the mistake it answers. Advice that had no room
// then waits a few snaps for a quieter moment. Where the key for it does
// something else at that moment, the card leaves the key out and the next
// pass shows it in play.
// (See ../guide-tips.js and ../guide-kit.js.)
import { clockRegime } from "../../../../js/sim/series.js";
import { CONCEPTS } from "../../../../js/sim/offense.js";
import { pocketMoves } from "../../pocket.js";
import { how, keys, button, snapAct } from "../guide-kit.js";
import { wayOf, escapeRow, escapeCue, cueWindow } from "../guide-free.js";

const PACK = "pocket";
export const TUNING = Object.freeze({
  settle: 0.8, // seconds the result has to itself
  hold: 8,
  read: 1, // seconds a promised key must be up in play to count as read
  quiet: 1.4, // seconds the lessons must have been quiet at the line
  carry: 4, // snaps advice waits for room
  late: 30, // game clock under which a Situation gets no such advice
  chase: 150, // ...and under which a trailing side isn't told to run
  cueFrom: 0.6, // share of the drop before the reminder to scramble comes up
});

const RANK = { delay: 5, away: 4, tuck: 3 };
const FREE = new Set(["delay", "away"]);
const KEYED = ["away", "tuck"];
const isPre = (o) => o.phase === "huddle" || o.phase === "line";

// A dropback or roll-out, where holding the ball is the player's to manage.
function passPlay(s) {
  const d = s && s.drop;
  if (!d || d.run || d.rpo || d.option || s.noPass) return false;
  const c = s.playDef || CONCEPTS[s.concept];
  return !(c && c.family === "screen");
}

// Sacked with the ball still in hand and no throw on its way.
export function sacked(s) {
  const r = s && s.result;
  if (!r || r.kind !== "sack" || r.oob || s.throwQueue || s.throwInfo || s.tucked || s.qbRunner) return false;
  return passPlay(s);
}

// Whether advice `id` is sound for the next snap of this game.
export function fits(id, s, game, situation) {
  if (!s) return false;
  if (id === "tuck" && !(s.setup && s.setup.scramble)) return false;
  if (!situation) return true;
  const series = game && game.sitGame && game.sitGame.series;
  if (!series || series.over || series.pendingTry || game.pendingTwoPt) return false;
  if (id === "delay") return true;
  if (series.down >= 4 || series.clock < TUNING.late) return false;
  const goal = (game.situation || game.sitGame.situation || {}).goal || null;
  const mode = clockRegime(series, goal).mode;
  if (id === "away") return mode !== "run-out";
  return !(mode === "hurry" && series.clock < TUNING.chase);
}

// Outside live play R starts the teach tape or replays the call, and in a
// Situation T switches the tempo. On a gamepad both are D-pad directions,
// which scrub the replay or move between buttons outside live play.
// Moving himself is the same control the lessons show before the snap.
export const clashes = (id, o) => (id === "tuck" && wayOf(o) ? false : o.pad ? o.phase !== "live" && (id === "tuck" || id === "away") : o.device !== "touch" && o.phase !== "live" && (id === "tuck" || (id === "away" && !!o.situation)));

// `boot`: the play about to be run is a bootleg, where the dock offers Run itself.
export function cardFor(id, o, { later = false, lost = 5, boot = false } = {}) {
  const c = how(o);
  if (id === "delay") {
    const cost = lost >= 5 ? "costs five yards" : "costs yards";
    const card = {
      mode: "card",
      eyebrow: "Delay of game",
      icon: "flag",
      title: "Beat the play clock",
      text: later ? `Letting the play clock hit zero ${cost}. Snap before it runs out.` : `The play clock hit zero. That ${cost}, so snap before it runs out.`,
    };
    if (o.phase === "line") {
      card.act = snapAct(o);
      card.point = { sel: "[data-playclock]" };
    }
    return card;
  }
  const eyebrow = later ? "After that sack" : "After a sack";
  const bare = clashes(id, o);
  const soon = "We'll show you how during a play.";
  if (id === "away") {
    return {
      mode: "card",
      eyebrow,
      icon: "away",
      title: "You can throw it away",
      text: bare ? "If pressure hits and nobody's open, throwing away usually costs less than a sack." : "Throwing away usually costs less than a sack.",
      ...(bare ? { aside: soon } : { rows: [{ input: c.either("T", "Throw away"), text: "In play, if nobody's open" }] }),
    };
  }
  if (c.way) {
    return {
      mode: "card",
      eyebrow,
      icon: "run",
      title: "You can scramble out of trouble",
      text: "If the rush closes in, escape and throw on the run.",
      rows: [escapeRow(c.way)],
    };
  }
  return {
    mode: "card",
    eyebrow,
    icon: "run",
    title: "You can run with it too",
    text: "If the rush closes in and nobody's open, try taking off upfield.",
    ...(bare ? { aside: soon } : { rows: [c.touch && !boot ? { input: button("Scramble"), text: "Then pick Run" } : { input: c.either("R", "Run"), text: "In play, tuck it and run" }] }),
  };
}

export function liveFor(id, o, s) {
  const c = how(o);
  const cue = { mode: "live", tone: "calm" };
  if (id === "away") return c.touch ? { ...cue, icon: "away", title: "You can tap Throw away", point: { sel: "[data-actions] [data-act='Throw away']" } } : { ...cue, input: keys("T"), title: "throws away if nobody's open" };
  if (c.way) return { ...cue, ...escapeCue(c.way) };
  if (!c.touch) return { ...cue, input: keys("R"), title: "lets you run if nobody's open" };
  if (o.choosing) return { ...cue, icon: "run", title: "Pick Run to take off", point: { sel: "[data-choice] [data-move='run']" } };
  if (s && pocketMoves(s).plant) return { ...cue, icon: "run", title: "You can tap Run", point: { sel: "[data-actions] [data-act='Run']" } };
  return { ...cue, icon: "run", title: "You can tap Scramble, then Run", point: "scramble" };
}

export function create(ctx) {
  const app = (ctx && ctx.app) || {};
  const asked = (ctx && ctx.params && ctx.params.get && ctx.params.get("tips")) || "";
  const forced = asked && asked !== "0" && asked !== "off" ? asked : "";
  const askedFor = (id) => forced === PACK || forced === id || forced === `${PACK}:${id}`;
  // Advice read without its key (half seen): the key is still to be shown.
  const due = (id, t) => t.seen(id) > 0 && t.seen(id) < 1;
  const open = (id, t) => (forced ? askedFor(id) : t.seen(id) <= 0);

  let key = 0;
  let game = null;
  let owed = null; // { id, at, left, lost }
  let noted = false;
  let post = 0;
  let quiet = 0;
  let up = null; // { live, worded, about, age, half }
  let named = 0; // the snap after which a touch card named Scramble

  const wording = (o) => [o.device, o.pad, wayOf(o), o.phase, o.choosing, o.reading, o.armed, o.huts > 0, o.count, o.clock < 8, o.labels && o.labels.primary, up && up.live && o.device === "touch" && pocketMoves(app.state).plant].join("|");
  const copy = (id, o) => (up.live ? liveFor(id, o, app.state) : cardFor(id, o, up.about));

  function owe(id, at, lost = 5) {
    owed = { id, at, left: TUNING.carry, lost };
  }

  function notice(o, t) {
    const s = app.state;
    if (o.result === "delay") {
      if (open("delay", t)) owe("delay", o.situation ? o.key : o.key + 1, Math.round(-(s.result.yards || 0)));
      return;
    }
    if (!sacked(s) || o.over) return;
    if (open("away", t)) {
      if (fits("away", s, app.game, o.situation)) owe("away", o.key);
    } else if (open("tuck", t) && fits("tuck", s, app.game, o.situation) && !(owed && owed.id === "away")) owe("tuck", o.key);
  }

  // On his own steering the reminder waits for the routes to get going, as
  // the assisted run always has.
  const canRun = (o, s) => (wayOf(o) ? !o.choosing && !o.broke && o.t >= Math.max(o.play.from || 0, cueWindow(o.play).from, o.play.setTime * TUNING.cueFrom) : pocketMoves(s).run);
  const canCue = (id, o, s) => id !== "delay" && passPlay(s) && o.canPass && !o.thrown && !s.tucked && (id !== "tuck" || canRun(o, s));

  function cue(id, o, free) {
    up = { live: true, worded: "", age: 0, about: {}, half: false };
    up.worded = wording(o);
    return { id, copy: copy(id, o), rank: RANK[id], hold: 6, free };
  }

  return {
    watch(o, t) {
      const s = app.state;
      if (!s) return;
      if (o.key !== key) {
        key = o.key;
        noted = false;
        post = quiet = 0;
        up = null;
        if (app.game !== game) {
          game = app.game;
          owed = null;
          named = 0;
        }
        if (named && key > named + 1) named = 0;
        if (owed && owed.at < key && --owed.left < 0) owed = null;
        // A Daily delay replays the down; this is that replay.
        const sc = app.scenario;
        if (!o.situation && sc && sc.replays > 0 && isPre(o) && open("delay", t)) owe("delay", key, sc.los > 1 ? 5 : 0);
      }
      if (s.throwInfo && s.throwInfo.throwaway && !t.known("away")) t.learn("away");
      if ((s.tucked || (s.qbRunner && !s.optionKeep) || (s.free && s.free.left && wayOf(o))) && !t.known("tuck")) t.learn("tuck");
      if (o.result && !noted && !isPre(o) && o.phase !== "live") {
        noted = true;
        notice(o, t);
      }
      if (owed && !open(owed.id, t)) owed = null;
      if (o.phase === "post") post = t.core || o.breakdown ? 0 : post + t.dt;
      quiet = o.phase === "line" && !t.core && !o.busy ? quiet + t.dt : 0;
    },
    note(kind, d, o, t) {
      if (kind === "move" && d && d.move === "run") t.learn("tuck");
    },
    offer(o, t) {
      if (t.core || o.busy || o.over) return null;
      const s = app.state;
      if (o.phase === "live") {
        // The key a card left out, however long ago that was.
        if (s.concept !== "fleaFlicker") for (const id of KEYED) if (due(id, t) && (!forced || askedFor(id)) && canCue(id, o, s) && fits(id, s, app.game, o.situation)) return { ...cue(id, o, true), seen: TUNING.read };
        // Told to use Scramble, and now on a bootleg that offers Run itself.
        if (named && key === named + 1 && o.device === "touch" && !wayOf(o) && s.drop && s.drop.boot && t.seen("tuck") === 1 && canCue("tuck", o, s) && pocketMoves(s).plant && fits("tuck", s, app.game, o.situation)) return { ...cue("tuck", o, true), times: 2 };
      }
      if (!owed) return null;
      const { id } = owed;
      if (!open(id, t) || !fits(id, s, app.game, o.situation)) return null;
      if (o.phase === "post") {
        if (owed.at !== o.key || o.sitHold || o.breakdown || post < TUNING.settle) return null;
      } else if (isPre(o)) {
        if (o.urgent || o.armed || o.stage === "recall") return null;
        if (id !== "delay" && !passPlay(s)) return null;
        // In a Situation the key for throwing away waits for the play.
        if (id === "away" && o.situation && (o.pad || o.device !== "touch")) return null;
        const inCall = o.phase === "huddle" && (o.stage === "call" || o.stage === "relay") && !o.cramped;
        if (t.learning ? quiet < TUNING.quiet : o.phase === "huddle" && !inCall) return null;
      } else if (o.phase === "live") {
        return canCue(id, o, s) ? cue(id, o, FREE.has(id)) : null;
      } else return null;
      const half = clashes(id, o);
      up = { live: false, worded: "", age: 0, half, about: { later: owed.at !== o.key, lost: owed.lost, boot: isPre(o) && !!(s.drop && s.drop.boot) } };
      named = id === "tuck" && o.phase === "post" && o.device === "touch" && !wayOf(o) ? o.key : 0;
      up.worded = wording(o);
      return { id, copy: copy(id, o), rank: RANK[id], hold: TUNING.hold, free: FREE.has(id), half, again: id !== "delay" };
    },
    keep(tip, o, t) {
      const s = app.state;
      if (!up || !s) return null;
      up.age += t.dt;
      if (forced && up.age >= (up.live ? 0.4 : 1.5)) owed = null;
      if (up.live) {
        if (!o.canPass || o.thrown || s.tucked) return null;
        if (tip.id === "tuck" && !canRun(o, s)) return null;
        if (tip.id === "away" && o.choosing) return null;
      } else if (o.breakdown || o.armed || clashes(tip.id, o) !== up.half) return null;
      const w = wording(o);
      if (w === up.worded) return undefined;
      up.worded = w;
      return copy(tip.id, o);
    },
  };
}
