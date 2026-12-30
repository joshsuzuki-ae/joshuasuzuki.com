import { FIELD_WIDTH, GOAL_OPP } from "../sim/field.js";
import { carrierX, snapPlayName } from "./snap-flow.js";
import { AT_LINE } from "./call-flow.js";
import { createRng } from "../sim/rng.js";
import { buildScenario, createGame, recordSnap } from "../sim/game.js";
import { passerRating } from "../sim/grading.js";
import { SCREEN_WORDS } from "../sim/screen-rules.js";
import {
  PLAY_CLOCK,
  SPIKE_SET_TIME,
  TEMPO_CLOCK,
  KICK_SET_TIME,
  PLAY_TIME,
  playDuration,
  clockRegime,
  needsClockStop,
  runoff,
  tickClock,
  callTimeout,
  applyPlay,
  applyTry,
  spike,
  kneel,
  canKneelOut,
  delayOfGame,
  canFieldGoal,
  fieldGoal,
  kickFieldGoal,
  punt,
  clockText,
} from "../sim/series.js";
import {
  getSituation,
  startSituation,
  maybeDefenseTimeout,
  availableClockActions,
  advancePossession,
  clockContextOf,
} from "../sim/situations.js";
import { PLAYBOOKS, DEFAULT_PLAYBOOK, isClockStatic } from "../sim/playbooks.js";
import { KNOBS, ROAD_CROWD_NOISE } from "../sim/knobs.js";
import { situationRoad, situationNeutralSite } from "../render/teams.js";

// Pure, DOM-free controller for QB1 Situations mode (30 verified real NFL
// two-minute, run-out, and comeback games). Keeps Daily Five untouched while
// routing every clock rule, timeout, spike, kneel, FG, punt, Try, onside kick,
// and opponent possession through `series.js` and `situations.js`.

// Seconds consumed huddling between live running-clock snaps, charged once:
// the clocks hold while the call and relay play out.
const HUDDLE_RUNOFF = TEMPO_CLOCK.normal.runoff;
let sitSeq = 0;

// Classify a live Situation series into a situational play-calling profile:
//   "twoMin"  — hurry-up inside 2:00, score-before-half, or <=3:00 with 0 TOs
//   "chase"   — hurry-up above 2:00 with timeouts, or Q4 trailing by 9+
//   "fourMin" — protecting a lead in Q4 <= 5:00
//   null      — normal football (standard playbook tendencies)
export function callProfile(series, goal = null) {
  if (!series || series.over) return null;
  const regime = clockRegime(series, goal);
  const margin = (series.us ?? 0) - (series.them ?? 0);
  const clock = series.clock ?? 0;
  const timeouts = series.timeouts ?? 0;
  const oppTimeouts = series.oppTimeouts ?? 0;

  if (regime.mode === "run-out") {
    return { mode: "fourMin", need: "run-out", timeouts, oppTimeouts, urgent: false };
  }
  if (regime.mode === "hurry") {
    const isHalf = !!(goal && goal.kind === "score_half") || series.quarter === 2;
    const isTwoMin = isHalf || clock <= 120 || (timeouts === 0 && clock <= 180);
    if (isTwoMin) {
      const urgent = isClockStatic({ clock }, { mode: "twoMin", timeouts });
      return { mode: "twoMin", need: regime.need, timeouts, oppTimeouts, urgent };
    }
    const urgent = isClockStatic({ clock }, { mode: "chase", timeouts });
    return { mode: "chase", need: regime.need, timeouts, oppTimeouts, urgent };
  }
  if (series.quarter === 4 && margin <= -9) {
    const urgent = isClockStatic({ clock }, { mode: "chase", timeouts });
    return { mode: "chase", need: "td", timeouts, oppTimeouts, urgent };
  }
  return null;
}

function situationSnapCount(rng, profile, series) {
  if ((series.los ?? 50) <= 5) return 1;
  if (!profile) return null;
  if (profile.urgent) return 1;
  if (profile.mode === "twoMin") return 1;
  if (profile.mode === "chase") return (series.clock ?? 0) <= 300 ? 1 : rng.chance(0.8) ? 1 : 2;
  if (profile.mode === "fourMin") return rng.chance(0.6) ? 2 : 1;
  return null;
}

// After a live-ball foul (screen-rules.js) the clock starts on the ready
// signal with a 25-second play clock, so less of it runs off before the snap.
const PENALTY_RUNOFF = PLAY_CLOCK.admin - TEMPO_CLOCK.normal.snapAt;
function huddleRunoff(game, series) {
  const burn = game.tempo ? SPIKE_SET_TIME : HUDDLE_RUNOFF;
  const last = series.plays[series.plays.length - 1];
  return last && last.penalty ? Math.min(burn, PENALTY_RUNOFF) : burn;
}

// What a foul says where the usual words don't hold: on a two-point try and
// when the clock ran out on the play.
export const FOUL_WORDS = {
  tryNote: "Offensive pass interference: the two-point try fails.",
  tryAccepted: "Flag: offensive pass interference. The catch doesn't count and the try fails.",
  expiredNote: (quarter) => `Offensive pass interference: the ${quarter === 2 ? "half" : "game"} is over.`,
  expiredAccepted: (quarter) => `Flag: offensive pass interference. The catch doesn't count and the ${quarter === 2 ? "half" : "game"} is over.`,
};
const foulCost = (r) => Math.round(Math.abs(r.yards || 0));

function rewordFoul(entry, r, note, swap = {}) {
  r.note = note;
  if (!entry) return;
  if (entry.result) entry.result.note = note;
  if (entry.grade && Array.isArray(entry.grade.notes)) {
    entry.grade.notes = entry.grade.notes.map((n) => (n in swap ? swap[n] : n)).filter(Boolean);
  }
}

function runoffPreview(series, burn) {
  if (!series || !series.running || burn <= 0) return null;
  const q = series.quarter;
  const clk = series.clock;
  if ((q === 2 || q === 4) && !series.twoMinute && clk > 120 && clk - burn <= 120) {
    return { seconds: Math.max(1, Math.round(clk - 120)), hitsTwoMin: true, hitsQuarter: false, expires: false };
  }
  if (clk <= burn) {
    const endOfHalf = q === 2 || q === 4;
    return { seconds: Math.max(1, Math.ceil(clk)), hitsTwoMin: false, hitsQuarter: !endOfHalf, expires: endOfHalf };
  }
  return { seconds: Math.round(burn), hitsTwoMin: false, hitsQuarter: false, expires: false };
}

export function createSituationsController({ app, flow, prefs, ui, snapOptions: defaultSnapOptions }) {
  function currentBook() {
    return PLAYBOOKS[prefs.playbook] ? prefs.playbook : DEFAULT_PLAYBOOK;
  }

  function activeGame() {
    return app.game && app.game.mode === "situation" ? app.game : null;
  }

  function activeSeries() {
    const g = activeGame();
    return g && g.sitGame ? g.sitGame.series : null;
  }

  function refreshClockCtx() {
    const game = activeGame();
    const series = activeSeries();
    if (!game || !series || !app.state || game.pendingTwoPt) return;
    app.state.clockCtx = clockContextOf(series, game.situation);
    app.state.stopClock = needsClockStop(series, game.situation.goal);
  }

  function clearSpecialChrome() {
    if (ui.radio && ui.radio.hide) ui.radio.hide();
    if (ui.hideLowerThird) ui.hideLowerThird();
  }

  function start(situationOrId, opts = {}) {
    const raw = typeof situationOrId === "string" ? getSituation(situationOrId) : situationOrId;
    if (!raw) return null;
    app.knobs = KNOBS;
    app.aids = KNOBS.readAids;
    ui.closeMenu();
    if (flow && flow.warmKeys) flow.warmKeys();

    const sitGame = startSituation(raw);
    const situation = sitGame.situation;
    const book = opts.playbook || currentBook();
    // A practice drill (fp/js/screen-practice.js) calls its own snaps.
    const practice = situation.practice || null;
    const seed = opts.seed ?? (practice ? practice.seed : `${situation.id}:${Date.now()}:${++sitSeq}`);
    const regime = clockRegime(sitGame.series, situation.goal);
    const snapOptions = opts.snapOptions !== undefined ? opts.snapOptions : defaultSnapOptions;

    const road = situationRoad(situation);
    const roadCrowd = road && !situationNeutralSite(situation);
    const sitKnobs = { ...app.knobs, crowdNoise: roadCrowd ? ROAD_CROWD_NOISE : 0 };

    const game = createGame("situation", sitKnobs, {
      playbook: book,
      terminology: prefs.terminology || "book",
      asyncAnalyze: opts.asyncAnalyze !== false,
      seedKey: String(seed),
      prebuilt: { scenarios: [], weather: null },
      ...(snapOptions ? { snapOptions } : null),
    });
    game.mode = "situation";
    game.road = road;
    game.knobs = sitKnobs;
    game.total = Infinity;
    game.situation = situation;
    game.sitGame = sitGame;
    game.sitDice = createRng(`sit:${seed}`);
    game.tempo = regime.mode === "hurry";
    game.tempoRegime = regime.mode;
    game.recap = null;
    game.specialResult = null;
    game.pendingTwoPt = false;
    game.snapSeq = 0;
    game.needRunoff = false;
    game.over = false;
    if (practice) {
      game.practice = practice;
      game.practiceSnaps = 0;
    }

    app.game = game;
    app.lastEntry = null;
    ui.gameReady(game);
    nextSnap();
    return game;
  }

  // Tempo follows the clock regime whenever that changes. A tempo the player
  // chose stands until then.
  function followTempo(game) {
    const series = game && game.sitGame ? game.sitGame.series : null;
    if (!series || series.over || series.pendingTry) return;
    const { mode } = clockRegime(series, game.situation.goal);
    if (mode === game.tempoRegime) return;
    game.tempoRegime = mode;
    game.tempo = mode === "hurry";
  }

  function prepareSnapScenario(game, series, isTwoPt = false) {
    game.snapSeq += 1;
    const regime = clockRegime(series, game.situation.goal);
    const profile = isTwoPt ? null : callProfile(series, game.situation.goal);
    const sit = isTwoPt
      ? {
          down: 1,
          togo: 2,
          los: 98,
          ballX: series.ballX,
          quarter: series.quarter,
          clock: series.clock,
          score: series.us - series.them,
          passOnly: true,
          isTwoPt: true,
        }
      : {
          down: series.down,
          togo: series.togo,
          los: series.los,
          ballX: series.ballX,
          quarter: series.quarter,
          clock: series.clock,
          score: series.us - series.them,
          passOnly: regime.mode === "hurry" || (profile && profile.mode === "chase"),
          ...(profile ? { situationCall: profile } : null),
        };
    const sc = game.practice
      ? game.practice.scenario(game.practiceSnaps++, sit, game.knobs)
      : buildScenario(game.sitDice, sit, game.knobs, { book: game.options.playbook });
    sc.quarter = `Q${series.quarter}`;
    sc.clock = clockText(series.clock);
    sc.score = series.us - series.them;
    sc.isTwoPt = isTwoPt;
    sc.stopClock = !isTwoPt && needsClockStop(series, game.situation.goal);
    // (A drill sets its own count and motion.)
    if (game.practice) {
      sc.motion = null;
    } else if (profile) {
      sc.snapCount = situationSnapCount(game.sitDice, profile, series);
      if (profile.urgent) sc.motion = null;
    } else if ((series.los ?? 50) <= 5) {
      sc.snapCount = 1;
    }
    game.scenarios[game.index] = sc;
    return sc;
  }

  function launchSnap(game, series, { isTwoPt = false, noHuddle = false } = {}) {
    game.specialResult = null;
    followTempo(game);
    const sc = prepareSnapScenario(game, series, isTwoPt);
    const clockCtx = isTwoPt ? null : clockContextOf(series, game.situation);
    flow.startPreparedSnap(game, sc, {
      huddle: isTwoPt || noHuddle || game.practice ? false : !game.tempo,
      playClock: series.playClock,
      clockCtx,
      freezeEngineClock: true,
    });
  }

  function nextSnap() {
    const game = activeGame();
    if (!game) return;
    if (game.over || game.sitGame.over) {
      game.over = true;
      return ui.situationSummary();
    }
    // Dismiss between-possessions recap card and start our new possession.
    if (game.recap) {
      game.recap = null;
      if (game.sitGame.over || !game.sitGame.series) {
        game.over = true;
        return ui.situationSummary();
      }
      launchSnap(game, game.sitGame.series);
      return;
    }

    const series = game.sitGame.series;
    if (!series) {
      game.over = true;
      return ui.situationSummary();
    }
    if (series.pendingTry && !game.pendingTwoPt) {
      ui.refresh();
      return;
    }
    if (series.over) {
      advancePossessionStep({ onside: false });
      return;
    }

    // Apply realistic between-play runoff when transitioning directly from a
    // running-clock inbounds play into the next snap without a timeout/spike.
    let twoMinHit = false;
    followTempo(game);
    if (game.needRunoff) {
      game.needRunoff = false;
      if (series.running) {
        const burn = huddleRunoff(game, series);
        const ev = runoff(series, burn);
        // The huddle's share of the play clock is spent, and he still gets
        // his time at the line.
        if (!ev && !game.tempo) series.playClock = Math.max(series.playClock, Math.min(AT_LINE, series.playClock + burn));
        if (ev === "twoMinute") {
          twoMinHit = true;
          ui.bark("Two-minute warning — clock stopped.");
        } else if (ev === "quarter") {
          ui.bark(`End of Q${series.quarter - 1}.`);
        }
        if (series.over) {
          advancePossessionStep({ onside: false });
          return;
        }
      }
    }

    launchSnap(game, series);
    if (twoMinHit) ui.banner("2:00 Warning", "good");
  }

  function handleClockEvent(game, series, ev) {
    if (!ev) return false;
    if (ev === "twoMinute") {
      refreshClockCtx();
      ui.banner("2:00 Warning", "good");
      ui.bark("Two-minute warning — clock stopped.");
      ui.refresh();
      return false;
    }
    if (ev === "quarter") {
      refreshClockCtx();
      ui.bark(`End of Q${series.quarter - 1}.`);
      ui.refresh();
      return false;
    }
    if (ev === "expired") {
      if (app.state && app.state.phase === "presnap") {
        app.state.phase = "dead";
        app.recorded = true;
      }
      advancePossessionStep({ onside: false });
      return true;
    }
    if (ev === "delay") {
      refreshClockCtx();
      // A runoff that would end the half is bought off with a timeout.
      const save = series.clock <= 10 && series.us <= series.them && clockRegime(series, game.situation.goal).mode === "hurry";
      const res = delayOfGame(series, { useTimeout: save });
      if (app.state) {
        app.state.phase = "dead";
        app.state.playClock = series.playClock;
        const yds = res ? res.yards : 5;
        const halfDist = res && res.successive ? yds < 15 : yds < 5;
        const penWord = yds === 0
          ? "half the distance, no loss at own 1"
          : halfDist
            ? `-${yds} yds half distance`
            : `-${yds} yds`;
        let note;
        if (res && res.expired) {
          note = res.successive
            ? "2nd consecutive delay — unsportsmanlike conduct: 10-second runoff ends it."
            : "Delay of game: 10-second runoff ends it.";
        } else if (res && res.successive) {
          const extras = [penWord];
          if (res.runoff) extras.push("10s runoff");
          if (res.timeoutUsed) extras.push("timeout used to avoid the runoff");
          extras.push("clock starts on snap");
          note = `2nd consecutive delay — unsportsmanlike conduct (${extras.join(", ")}).`;
        } else if (res && res.timeoutUsed) {
          note = `Delay of game (${penWord}). Timeout used to avoid the 10-second runoff (${series.timeouts} left).`;
        } else if (res && res.runoff) {
          note = `Delay of game (${penWord}, 10-second runoff).`;
        } else {
          note = `Delay of game (${penWord}).`;
        }
        app.state.result = { kind: "delay", yards: -yds, td: false, t: 0, note };
        const entry = recordSnap(game, app.scenario, app.state);
        entry.concept = snapPlayName(app.state, app.scenario) || entry.concept;
        app.lastEntry = entry;
        app.recorded = true;
        ui.banner("Delay of game", "bad");
        ui.bark(note);
        ui.lowerThird(entry);
      }
      if (series.over) {
        advancePossessionStep({ onside: false });
        return true;
      }
      ui.refresh();
      return true;
    }
    return false;
  }

  function tickPresnap(dtReal) {
    const game = activeGame();
    const series = activeSeries();
    const s = app.state;
    if (!game || !series || !s || s.phase !== "presnap" || game.pendingTwoPt || game.recap) return;
    if (series.over || series.pendingTry) return;
    const ev = tickClock(series, dtReal);
    s.playClock = series.playClock;
    if (ev) handleClockEvent(game, series, ev);
    else refreshClockCtx();
  }

  function applyCommandCost(delta) {
    const game = activeGame();
    const series = activeSeries();
    if (!game || !series || delta <= 0 || game.pendingTwoPt) return;
    const ev = tickClock(series, delta);
    if (app.state) app.state.playClock = series.playClock;
    if (ev) handleClockEvent(game, series, ev);
    else refreshClockCtx();
  }

  function onSnapCompleted(entry) {
    const game = activeGame();
    const series = activeSeries();
    const s = app.state;
    if (!game || !series || !s) return;

    if (game.pendingTwoPt) {
      game.pendingTwoPt = false;
      const res = applyTry(series, "two", game.sitDice, s.result);
      const good = !!(res && res.good);
      if (entry) {
        entry.twoPt = { good };
        entry.firstDown = false;
        if (entry.grade) {
          if (entry.grade.label === "Touchdown") entry.grade.label = good ? "2-Pt Good" : "2-Pt No Good";
          if (entry.grade.why && /^Touchdown\b/i.test(entry.grade.why)) {
            entry.grade.why = entry.grade.why.replace(/^Touchdown\b/i, good ? "2-Pt conversion good" : "2-Pt conversion failed");
          }
          if (Array.isArray(entry.grade.notes)) {
            entry.grade.notes = entry.grade.notes.map((n) => (n === "Touchdown!" ? (good ? "2-Pt conversion good!" : "2-Pt conversion failed.") : n));
          }
        }
      }
      if (s.result && s.result.kind === "penalty") {
        if (entry) entry.twoPt.penalty = true;
        const was = s.result.calledBack || {};
        rewordFoul(entry, s.result, FOUL_WORDS.tryNote, {
          [SCREEN_WORDS.accepted(foulCost(s.result))]: FOUL_WORDS.tryAccepted,
          [SCREEN_WORDS.calledBackTd]: null,
          [SCREEN_WORDS.calledBack(Math.round(was.yards || 0))]: null,
        });
      }
      ui.banner(good ? "2-Pt GOOD!" : "2-Pt Failed", good ? "good" : "bad");
      ui.bark(res ? res.note : "Two-point try complete.");
      ui.refresh();
      return;
    }

    const r = s.result || {};
    const meta = entry && entry.snapMeta;
    const ballX = meta && meta.endX !== undefined ? meta.endX : s.ball && s.ball.x !== undefined ? s.ball.x : s.carrier ? s.carrier.x : series.ballX;
    const nearSide = Math.min(ballX, FIELD_WIDTH - ballX) <= 1.25;
    // The next snap is spotted from where the carrier went down.
    const endX = (meta ? meta.carrierX : carrierX(s)) ?? ballX;
    const oob = !!(r.oob || (r.kind === "complete" && nearSide) || (r.kind === "scramble" && nearSide));
    const snapT = meta && meta.t !== undefined ? meta.t : s.t;
    const playTime = playDuration(snapT ?? PLAY_TIME.pass);
    // After an interception the opponent takes over where the return ended.
    const spot = r.kind === "int" && Number.isFinite(r.returnTo) ? { spotY: r.returnTo, touchback: r.returnTo >= GOAL_OPP } : null;
    const playEntry = applyPlay(series, { ...r, ...spot, oob }, { oob, playTime, endX });
    if (playEntry && playEntry.penalty) {
      if (entry) entry.firstDown = false;
      if (series.over) rewordFoul(entry, r, FOUL_WORDS.expiredNote(series.quarter), { [SCREEN_WORDS.accepted(foulCost(r))]: FOUL_WORDS.expiredAccepted(series.quarter) });
    }
    if (playEntry && playEntry.td && !r.td) {
      r.td = true;
      if (entry) entry.firstDown = false;
      if (r.kind === "complete") {
        game.stats.td += 1;
        game.rating = passerRating(game.stats);
      }
      if (entry && entry.grade && Array.isArray(entry.grade.notes)) {
        entry.grade.notes = entry.grade.notes.filter((n) => !/^Moves the chains\b/.test(n));
        if (entry.grade.notes[0] !== "Touchdown!") entry.grade.notes.unshift("Touchdown!");
      }
    }
    // The series rounds the gain: a first down it gave is one on the card too.
    if (playEntry && playEntry.firstDown && !playEntry.td && entry && !entry.firstDown) {
      entry.firstDown = true;
      if (entry.grade && Array.isArray(entry.grade.notes)) {
        entry.grade.notes = entry.grade.notes
          .filter((n) => !/^Short of the sticks\b/.test(n))
          .map((n) => (/^(On schedule|Gain of)\b/.test(n) ? `Moves the chains: +${playEntry.gained}.` : /^Scramble for\b/.test(n) ? "Scrambled for the first down." : n));
      }
    }
    game.needRunoff = !series.over && !series.pendingTry && series.running;
    followTempo(game);

    if (playEntry && playEntry.clockEvent === "twoMinute") {
      ui.bark("Two-minute warning — clock stopped.");
    } else if (!series.over && !series.pendingTry && maybeDefenseTimeout(series)) {
      game.needRunoff = false;
      ui.bark(`Defense calls timeout (${series.oppTimeouts} left).`);
    }

    if (series.pendingTry) {
      ui.bark("Touchdown! Kick the PAT (1) or go for 2 (2).");
    }
    ui.refresh();
  }

  function callOffenseTimeout() {
    const game = activeGame();
    const series = activeSeries();
    if (!game || !series || game.recap || game.pendingTwoPt) return false;
    const wasRunning = !!(series.running || series.clockStart === "ready");
    const ok = callTimeout(series, "off");
    if (!ok) return false;
    game.needRunoff = false;
    if (app.state) app.state.playClock = series.playClock;
    refreshClockCtx();
    ui.bark(
      wasRunning
        ? `Timeout called — clock stopped (${series.timeouts} left).`
        : `Timeout called — play clock reset to 25 (clock was already stopped, ${series.timeouts} left).`
    );
    ui.refresh();
    return true;
  }

  function doSpike() {
    const game = activeGame();
    const series = activeSeries();
    if (!game || !series || game.recap || game.pendingTwoPt) return false;
    const atLine = app.state && app.state.phase === "presnap";
    const res = spike(series, { getSet: atLine ? 0 : SPIKE_SET_TIME });
    if (!res) return false;
    game.needRunoff = false;
    if (res.beforeSnap) {
      if (res.kind === "expired") {
        advancePossessionStep({ onside: false });
        return true;
      }
      if (res.kind === "twoMinute") {
        ui.bark("Two-minute warning — clock stopped (down preserved).");
      } else if (res.kind === "quarter") {
        ui.bark(`End of Q${series.quarter - 1} — clock stopped (down preserved).`);
      }
      refreshClockCtx();
      if (app.state && app.state.phase === "dead") launchSnap(game, series, { noHuddle: true });
      else ui.refresh();
      if (res.kind === "twoMinute") ui.banner("2:00 Warning", "good");
      return true;
    }
    // NFL Rule 8-2-1 Item 3: a spike is an incomplete pass attempt.
    game.stats.att += 1;
    game.rating = passerRating(game.stats);
    ui.bark(series.over ? series.over.note : `Spiked it — clock stopped at ${clockText(series.clock)}.`);
    if (series.over) {
      advancePossessionStep({ onside: false });
      return true;
    }
    launchSnap(game, series, { noHuddle: !!atLine || game.tempo });
    return true;
  }

  function doKneel() {
    const game = activeGame();
    const series = activeSeries();
    if (!game || !series || game.recap || game.pendingTwoPt) return false;
    if (!(series.us >= series.them || canKneelOut(series))) return false;
    // Milk the play clock down to ~2 s before snapping a running-clock kneel,
    // matching `canKneelOut` and real victory-formation cadence.
    if (series.running && series.playClock > 2) {
      const bleed = Math.max(0, series.playClock - 2);
      const pre = runoff(series, bleed);
      if (pre === "twoMinute") {
        ui.bark("Two-minute warning — clock stopped before the kneel.");
        refreshClockCtx();
        if (app.state && app.state.phase === "dead") launchSnap(game, series, { noHuddle: true });
        else ui.refresh();
        ui.banner("2:00 Warning", "good");
        return true;
      }
      if (series.over) {
        advancePossessionStep({ onside: false });
        return true;
      }
    }
    const ok = kneel(series);
    if (!ok) return false;
    game.needRunoff = false;
    if (!series.over && maybeDefenseTimeout(series)) {
      ui.bark(`Knelt it — defense calls timeout (${series.oppTimeouts} left).`);
    } else {
      ui.bark(series.over ? series.over.note : `Victory formation — knelt at ${clockText(series.clock)}.`);
    }
    if (series.over) {
      advancePossessionStep({ onside: false });
      return true;
    }
    launchSnap(game, series, { noHuddle: true });
    return true;
  }

  function handleKickPreStop(game, series, beforeQuarter, unitName) {
    if (series.over) {
      ui.bark(`Clock expired before the ${unitName} could get set!`);
      advancePossessionStep({ onside: false });
      return true;
    }
    const hitTwoMin = series.quarter === beforeQuarter && series.twoMinute && series.clock === 120;
    const msg = hitTwoMin
      ? "Two-minute warning — clock stopped before the kick."
      : `End of Q${series.quarter - 1} — clock stopped before the kick.`;
    refreshClockCtx();
    if (app.state && app.state.phase === "dead") {
      launchSnap(game, series, { noHuddle: true });
    } else {
      if (app.state) app.state.playClock = series.playClock;
      ui.refresh();
    }
    ui.bark(msg);
    if (hitTwoMin) ui.banner("2:00 Warning", "good");
    return true;
  }

  function doFieldGoal() {
    const game = activeGame();
    const series = activeSeries();
    if (!game || !series || !canFieldGoal(series) || game.recap || game.pendingTwoPt) return false;
    const fg = fieldGoal(series);
    const beforeQuarter = series.quarter;
    const good = kickFieldGoal(series, game.sitDice, { getSet: series.running ? KICK_SET_TIME : 0 });
    game.needRunoff = false;
    if (good === null) return handleKickPreStop(game, series, beforeQuarter, "field-goal unit");
    app.lastEntry = null;
    clearSpecialChrome();
    game.specialResult = { kind: "fg", good, dist: fg.dist, prob: fg.p, note: series.over.note };
    if (app.state) {
      app.state.phase = "dead";
      app.recorded = true;
    }
    ui.banner(good ? `${fg.dist}-yd FG GOOD!` : `${fg.dist}-yd FG Missed`, good ? "good" : "bad");
    ui.bark(series.over.note);
    ui.refresh();
    return good;
  }

  function doPunt() {
    const game = activeGame();
    const series = activeSeries();
    if (!game || !series || series.over || series.pendingTry || game.recap || game.pendingTwoPt) return false;
    const beforeQuarter = series.quarter;
    const net = punt(series, game.sitDice, { getSet: series.running ? KICK_SET_TIME : 0 });
    game.needRunoff = false;
    if (net === null) return handleKickPreStop(game, series, beforeQuarter, "punt team");
    app.lastEntry = null;
    clearSpecialChrome();
    game.specialResult = { kind: "punt", note: series.over.note };
    if (app.state) {
      app.state.phase = "dead";
      app.recorded = true;
    }
    ui.bark(series.over.note);
    advancePossessionStep({ onside: false });
    return true;
  }

  function chooseTry(kind) {
    const game = activeGame();
    const series = activeSeries();
    if (!game || !series || !series.pendingTry || game.pendingTwoPt) return false;
    game.specialResult = null;
    if (kind === "two") {
      game.pendingTwoPt = true;
      app.lastEntry = null;
      ui.bark("Going for two from the 2-yard line!");
      launchSnap(game, series, { isTwoPt: true });
      return true;
    }
    const res = applyTry(series, "pat", game.sitDice);
    ui.banner(res && res.good ? "PAT Good" : "PAT Missed", res && res.good ? "good" : "bad");
    ui.bark(res ? res.note : "Extra point complete.");
    ui.refresh();
    return true;
  }

  function toggleTempo() {
    const game = activeGame();
    if (!game) return false;
    followTempo(game);
    game.tempo = !game.tempo;
    ui.bark(game.tempo ? "Tempo: hurry-up (no huddle)." : "Tempo: normal huddle.");
    ui.refresh();
    return game.tempo;
  }

  function advancePossessionStep({ onside = false } = {}) {
    const game = activeGame();
    if (!game || !game.sitGame) return null;
    if (game.practice && game.sitGame.series && game.sitGame.series.over) return nextPracticeDrive(game);
    const step = advancePossession(game.sitGame, game.sitDice, { onside });
    game.needRunoff = false;
    app.lastEntry = null;
    game.specialResult = null;
    clearSpecialChrome();
    if (app.state) {
      app.state.phase = "dead";
      app.recorded = true;
    }
    if (!step) return null;

    if (step.kind === "final") {
      game.over = true;
      game.recap = null;
      ui.refresh();
      ui.situationSummary();
      return step;
    }
    if (step.kind === "onsideRecovered") {
      game.recap = step;
      ui.banner("ONSIDE RECOVERED!", "good");
      ui.bark(step.kickoff.note);
      ui.refresh();
      return step;
    }
    game.recap = step;
    if (step.opponentDrive) {
      ui.bark(step.opponentDrive.note);
    }
    ui.refresh();
    return step;
  }

  // A practice drive that ends goes straight into the next one.
  function nextPracticeDrive(game) {
    const sg = game.sitGame;
    const s = sg.series;
    sg.drives.push({ side: "us", possession: sg.possession, startQuarter: s.startQuarter, startClock: s.startClock, endQuarter: s.quarter, endClock: s.clock, startLos: s.startLos, endLos: s.los, plays: s.plays.length, points: s.points, over: s.over });
    sg.possession += 1;
    sg.series = startSituation(game.situation).series;
    game.needRunoff = false;
    app.lastEntry = null;
    clearSpecialChrome();
    launchSnap(game, sg.series);
    return { kind: "practice", kickoff: null, opponentDrive: null, series: sg.series, prevOver: s.over };
  }

  function availableActions() {
    const game = activeGame();
    const series = activeSeries();
    if (!game || !series) return null;
    followTempo(game);
    const actions = availableClockActions(series, game.situation);
    const liveTwoPt = !!game.pendingTwoPt;
    const atLine = !!(app.state && app.state.phase === "presnap");
    const nextRunoff = !liveTwoPt && game.needRunoff && series.running
      ? runoffPreview(series, huddleRunoff(game, series))
      : null;
    let spikeRunoff = !liveTwoPt && actions.spike
      ? runoffPreview(series, (atLine ? 0 : SPIKE_SET_TIME) + PLAY_TIME.spike)
      : null;
    // Only the time getting set can stop the spike short of the snap.
    if (spikeRunoff && (spikeRunoff.hitsTwoMin || spikeRunoff.hitsQuarter)) {
      const pre = runoffPreview(series, atLine ? 0 : SPIKE_SET_TIME);
      if (!pre || !(pre.hitsTwoMin || pre.hitsQuarter)) spikeRunoff = { ...spikeRunoff, seconds: Math.round((atLine ? 0 : SPIKE_SET_TIME) + PLAY_TIME.spike), hitsTwoMin: false, hitsQuarter: false };
    }
    const kickRunoff = !liveTwoPt && series.running
      ? runoffPreview(series, KICK_SET_TIME)
      : null;
    if (game.practice) Object.assign(actions, { timeout: false, spike: false, kneel: false, canKneelOut: false, fg: false, punt: false, canOnside: false });
    const kneelOffered = !liveTwoPt && actions.kneel && (actions.canKneelOut || series.us >= series.them);
    return {
      ...actions,
      pendingTry: !!series.pendingTry && !liveTwoPt,
      timeout: !liveTwoPt && actions.timeout,
      spike: !liveTwoPt && actions.spike,
      kneel: !liveTwoPt && actions.kneel,
      kneelOffered,
      canKneelOut: !liveTwoPt && actions.canKneelOut,
      fg: !liveTwoPt && actions.fg,
      punt: !liveTwoPt && actions.punt,
      fgInfo: !liveTwoPt && actions.fg ? fieldGoal(series) : null,
      tempo: game.tempo,
      recap: game.recap,
      specialResult: game.specialResult,
      pendingTwoPt: liveTwoPt,
      nextRunoff,
      spikeRunoff,
      kickRunoff,
      series,
      situation: game.situation,
      sitGame: game.sitGame,
    };
  }

  return {
    start,
    nextSnap,
    onBeforeSnap: refreshClockCtx,
    tickPresnap,
    applyCommandCost,
    onSnapCompleted,
    callOffenseTimeout,
    doSpike,
    doKneel,
    doFieldGoal,
    doPunt,
    chooseTry,
    toggleTempo,
    advancePossessionStep,
    availableActions,
  };
}
