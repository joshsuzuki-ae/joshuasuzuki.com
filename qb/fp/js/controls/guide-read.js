// What the guide sees of the game, as plain values. It only reads.
import { CONCEPTS } from "../../../js/sim/offense.js";
import { freeOn, freeFrom } from "../../../js/sim/free-scramble.js";
import { pocketMoves } from "../pocket.js";
import { FREE_GUIDE } from "./guide-free.js";
import { explainGrade } from "./guide-grade.js";
import { isShort } from "./guide-place.js";
import { dropClass, inStruggle } from "../../../js/app/play-moment.js";

const GOAL = 100;

// The kind of play called, from the drop alone.
export function playOf(s) {
  const d = (s && s.drop) || {};
  const kind = d.run ? "run" : d.option ? "option" : s.noPass ? "run" : d.rpo ? "rpo" : "pass";
  const play = {
    kind,
    setTime: Number.isFinite(d.setTime) ? d.setTime : 1,
    boot: !!d.boot,
    drift: s.dropKey === "screenDrift",
    canMove: !!(s.setup && s.setup.scramble),
  };
  // (What tells a quick drop from a deep one on the measured clock.)
  if (d.was !== undefined) play.depth = dropClass(d);
  if (!freeOn(s)) return play;
  const c = s.playDef || CONCEPTS[s.concept] || {};
  const from = freeFrom(s);
  return {
    ...play,
    free: true,
    from: Number.isFinite(from) ? from : 0.3,
    screen: c.family === "screen",
    trick: !!c.trick,
  };
}

// Whether he has broken into a scramble on his own steering.
function brokeOf(s) {
  const f = s.free;
  if (!f) return false;
  if (s.escapeDir) return false; // an assisted escape
  if (f.tuck && !(s.moveInput && s.moveInput.manual)) return false; // an assisted run
  if (f.left || s.scramble) return true;
  return f.gait === "run" && (f.held || 0) >= FREE_GUIDE.burst;
}

function thrownOf(s) {
  if (s.throwQueue) return s.throwQueue.throwType === "lob" ? "lob" : "bullet";
  const t = s.throwInfo;
  return t && t.targetId && !t.throwaway ? (t.type === "lob" ? "lob" : "bullet") : null;
}

function movedOf(s, app) {
  // An assisted run starts the same feet, but nobody steered it.
  const helped = !!s.free && !!s.free.tuck && !(s.moveInput && s.moveInput.manual);
  if ((s.steered && !helped) || app.wasdSent) return app.touch ? "stick" : "keys";
  if (s.climbs) return "climb";
  if (s.escapeDir) return s.escapeDir < 0 ? "left" : "right";
  return null;
}

export function createReader(ctx) {
  const { app, view } = ctx;
  let seen = null;
  let key = 0;
  let play = null;
  let sig = "";
  let graded = null;
  let grade = null;
  let skippedAt = -1e9;
  let runoffAt = "";
  let broke = false;
  let onRun = null; // whether this snap's throw was made on the run
  const o = { key: 0, phase: "", held: false };
  const clockNow = () => (ctx.clock && ctx.clock.now ? ctx.clock.now() : 0);

  return {
    // A press that moves the huddle on was seen.
    pressed() {
      skippedAt = clockNow();
    },
    read({ w = 16, h = 9, wide = false, labels = null } = {}) {
      const s = app.state;
      const g = app.game;
      o.held = !!(ctx.held && ctx.held());
      if (!s || !g) {
        o.key = 0;
        o.phase = "";
        o.over = false;
        return o;
      }
      if (s !== seen) {
        seen = s;
        key += 1;
        sig = "";
        graded = grade = null;
        skippedAt = -1e9;
        broke = false;
        onRun = null;
      }
      o.key = key;
      const sit = !!(ctx.isSituation ? ctx.isSituation() : g.mode === "situation");
      const series = sit && g.sitGame ? g.sitGame.series : null;
      const aside = !!(app.sitSnap || app.sideline || (sit && (g.recap || g.specialResult)));
      const pre = s.phase === "presnap";

      if (pre || !play || !sig) {
        const next = `${key}|${s.dropKey}|${s.concept}|${s.noPass ? 1 : 0}`;
        if (next !== sig) {
          sig = next;
          play = playOf(s);
          // The RPO drills keep the ball for him at the mesh.
          if (play.kind === "rpo" && g.practice && g.practice.keeps) play.keeps = true;
        }
      }
      o.play = play;
      o.playSig = sig;
      o.canMoveEver = play.canMove;

      const entry = app.lastEntry;
      if (aside) o.phase = "aside";
      else if (pre) o.phase = app.huddle || (ctx.atLine && !ctx.atLine()) ? "huddle" : "line";
      else if (s.phase === "live" && !app.runFilm && !inStruggle(s)) o.phase = "live";
      else if (s.phase === "dead" && !app.postPlay && !app.runFilm && !app.replay && entry) o.phase = "post";
      else o.phase = "after";
      o.stage = app.flow ? (app.flow.lineReplay ? "line" : app.flow.stage) : "line";
      o.skipped = clockNow() - skippedAt < 400;

      o.device = app.touch ? "touch" : "desktop";
      o.source = app.lookSource;
      o.pad = app.inputDevice === "gamepad";
      o.cam = view && view.mode === "sky" ? "sky" : "helmet";
      o.upright = !!app.touch && h > 0 && (0.95 - w / h) / 0.4 > 0.5;
      o.cramped = h <= 520 || (w < h && h < 800);
      o.yaw = app.look ? app.look.yaw : 0;
      o.easing = !!app.ease;
      o.busy = !!(app.drawer || app.menu || wide);

      o.situation = sit;
      o.daily = !sit && g.mode === "daily";
      o.over = !!(g.over || (sit && g.sitGame && g.sitGame.over));
      o.last = !sit && Number.isFinite(g.total) && g.index >= g.total - 1;
      o.clock = Number.isFinite(s.playClock) ? s.playClock : 20;
      // A situation's clock is the game: nothing extra while it runs or runs short.
      if (pre) o.urgent = sit && !!series && !g.pendingTwoPt && (!!series.running || series.clock < 60 || !!g.tempo);
      o.sitHold = !!(sit && series && !g.pendingTwoPt && (series.over || series.pendingTry));
      o.sitNext = !!(sit && series && series.running && g.needRunoff);
      // Whether the clock runs out before that next snap.
      const at = o.sitNext && !pre && ctx.sitActions ? `${key}|${series.quarter}|${series.clock}|${g.tempo ? 1 : 0}|${g.pendingTwoPt ? 1 : 0}` : "";
      if (at !== runoffAt) {
        runoffAt = at;
        const info = at ? ctx.sitActions() : null;
        o.sitEnds = !!(info && info.nextRunoff && info.nextRunoff.expires);
      }

      const huts = (s.huts || 0) + (s.queuedHuts || 0) + ((app.keying && app.keying.huts) || 0);
      o.huts = huts;
      o.count = s.snapCount || 1;
      o.armed = pre && huts > 0 && huts >= o.count;
      // The play is still being worked out: the snap's first key, or the one
      // made again after a call at the line. The dock waits on the same.
      o.rereading = pre && !!app.keying;
      o.reading = pre && ((!sit && !(app.scenario && app.scenario.analysis)) || o.rereading);
      // A snap pressed during that wait is kept and fired after it.
      o.queued = o.rereading && o.armed;

      o.t = s.t || 0;
      o.holding = !!(s.ball && s.ball.state === "held");
      o.pulled = !!s.qbPulled || !!(s.rpoRun && s.rpoRun.asked != null); // (the choice is made)
      o.choosing = !!(app.pocket && app.pocket.mode === "choose");
      o.canPass = s.phase === "live" && (ctx.canPass ? !!ctx.canPass(s) : o.holding && !s.noPass && !s.qbRunner && !inStruggle(s));
      o.thrown = pre ? null : thrownOf(s);
      o.moved = pre || play.kind !== "pass" ? null : movedOf(s, app);
      if (play.free && !pre && play.kind === "pass") {
        if (o.thrown && onRun === null) onRun = !!s.free && !!s.free.carry && s.free.carry.speed >= FREE_GUIDE.ran;
        if (!o.thrown && !broke) broke = brokeOf(s);
      }
      o.broke = broke;
      o.onRun = !!onRun;
      o.lobReady = false;
      o.canClimb = false;
      if (s.phase === "live") {
        const hold = ctx.holding ? ctx.holding() : null;
        o.lobReady = !!(hold && hold.lob);
        o.canClimb = pocketMoves(s).climb;
      }
      o.result = s.result ? s.result.kind : null;
      o.breakdown = !!app.breakdownOpen;
      if (entry !== graded) {
        graded = entry;
        grade = entry ? explainGrade(entry.grade, { ...(entry.result || s.result || {}), goal: s.los + s.togo >= GOAL }) : null;
      }
      o.grade = grade;
      o.labels = labels;
      // Whether the result bar is on screen; null where nothing says.
      o.barUp = labels && typeof labels.bar === "boolean" ? labels.bar : null;
      // The radio caption holds the top strip of a short screen.
      o.captionUp = !!(labels && labels.radio) && isShort(w, h);
      o.replayed = !!(app.flow && app.flow.lineReplay); // that call is being heard again at the line
      o.reads = s.reads ? s.reads.length : 0;
      return o;
    },
  };
}
