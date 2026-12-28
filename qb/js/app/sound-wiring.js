import { EV } from "./game-events.js";

// Connects game events to the audio engine (qb/js/audio/engine.js, through
// the createAudio wrapper): the coordinator's radio call, the QB at the line,
// the crowd and the field.
const PHASE = { call: "huddle", recall: "huddle", relay: "huddle", break: "huddle", line: "line", live: "live", air: "live", yac: "live", dead: "dead" };
const REACT = { int: "int", sack: "sack", incomplete: "incomplete", delay: "penaltyOffense" };
const LINE_CALLS = new Set(["slide", "mike", "maxProtect"]);
const GRAVITY = 10.73; // yd/s^2, as in sim/field.js

export function wireSound(events, audio) {
  const on = (name, fn) => events.on(name, fn);
  const call = (name, ...args) => (typeof audio[name] === "function" ? audio[name](...args) : undefined);
  const sfx = (name, opts) => call("sfx", name, opts);
  let home = true;
  let paused = false;
  let pausedAt = 0;
  let pausedFor = 0;
  // Milliseconds of game time: stands still while paused.
  const clock = () => (paused ? pausedAt : Date.now()) - pausedFor;

  // The QB's automatic line calls: Mike, then the slide.
  let qbLine = null; // { id, due, fn }
  let lineToken = 0;
  let line = null; // { mikeNum, slide, mikeSaid, slideSaid } still to say
  let lineTaken = false; // this snap's line calls were queued or cancelled
  let inSnap = false;
  let calling = false; // between CALL_START and CALL_END
  let lastMax = null; // { on, at } of the last max-protect call spoken

  const armLine = () => {
    const t = qbLine;
    t.id = setTimeout(() => {
      if (qbLine !== t) return;
      qbLine = null;
      t.fn();
    }, Math.max(0, t.due - clock()));
  };
  const laterLine = (fn, ms) => {
    const token = lineToken;
    qbLine = { due: clock() + ms, fn: () => token === lineToken && fn() };
    if (!paused) armLine();
  };
  const holdLine = () => {
    lineToken++;
    if (qbLine) clearTimeout(qbLine.id);
    qbLine = null;
  };
  const quiet = () => {
    holdLine();
    line = null;
    lineTaken = true;
  };
  const speakLine = (wait = 700) => {
    holdLine();
    if (!line || calling) return;
    const l = line;
    const slide = () => {
      l.slideSaid = true;
      line = null;
      audio.qb.slide(l.slide);
    };
    laterLine(() => {
      if (l.mikeSaid) return slide();
      l.mikeSaid = true;
      const dur = l.mikeNum ? audio.qb.mike(l.mikeNum) : 0;
      if (line !== l) return;
      laterLine(slide, (dur + 0.25) * 1000);
    }, wait);
  };
  const stopRadioAndRelay = () => {
    if (typeof audio.stopCall === "function") audio.stopCall("stopped");
    else if (audio.calling && typeof audio.cutRadio === "function") audio.cutRadio();
    if (typeof audio.stopRelay === "function") audio.stopRelay("stopped");
    else if (audio.relaying && typeof audio.cutRelay === "function") audio.cutRelay();
  };
  const stopAllVoices = () => {
    if (typeof audio.stopPlayCall === "function") audio.stopPlayCall();
    else {
      stopRadioAndRelay();
      if (typeof audio.stopVoice === "function") audio.stopVoice();
    }
  };
  const supersedePlayCall = () => {
    quiet();
    calling = false;
    stopAllVoices();
  };

  let lastWhistle = -Infinity;
  const whistle = (name = "whistle", delay = 0) => {
    const at = clock() + delay * 1000;
    if (Math.abs(at - lastWhistle) < 120) return;
    lastWhistle = at;
    sfx(name, delay ? { delay } : undefined);
  };
  const react = (kind) => audio.react(kind, { offenseHome: home });

  // What this play has sounded already.
  let caught = false;
  let ended = false;
  let lastHit = -Infinity;
  const catchSound = () => {
    if (caught) return;
    caught = true;
    sfx("catch");
  };
  // A spike or kneel: its sounds, and how long the next call waits for them.
  let snapBusyUntil = 0;
  let earlySnap = null; // kind of a spike or kneel already voiced by situationSnap()

  function pause() {
    if (paused) return;
    pausedAt = Date.now();
    paused = true;
    if (qbLine) clearTimeout(qbLine.id);
    call("pause");
  }
  function resume() {
    if (!paused) return;
    pausedFor += Date.now() - pausedAt;
    paused = false;
    call("resume");
    if (qbLine) armLine();
  }

  on(EV.DOWN_START, (d) => {
    resume();
    // The snap after a spike or kneel lets that call finish.
    if (snapBusyUntil > clock()) {
      quiet();
      calling = false;
      stopRadioAndRelay();
    } else supersedePlayCall();
    lineTaken = false;
    inSnap = true;
    caught = false;
    ended = false;
    lastMax = null;
    earlySnap = null;
    home = d.offenseHome;
    call("fadeReactions");
    audio.setSituation({
      down: d.down,
      togo: d.togo,
      offenseHome: d.offenseHome,
      phase: "huddle",
      redZone: d.los >= 80,
      lateClose: !!d.lateClose,
      twoMinute: !!d.twoMinute,
      hurryUp: !!d.hurryUp,
      noise: d.noise,
      // The voices' intensity tier (qb/js/audio/plan.js intensityTier).
      playClock: null,
    });
  });
  on(EV.PHASE, (d) => {
    const phase = PHASE[d.to];
    if (phase === "dead") quiet();
    if (phase) audio.setSituation({ phase });
  });

  // The coordinator on the radio. Its length paces the call phase.
  events.setCallVoice({
    speakCall({ tokens, down, togo, goal }) {
      holdLine();
      const delay = Math.max(0, (snapBusyUntil - clock()) / 1000);
      snapBusyUntil = 0;
      const c = audio.playCall(tokens, delay > 0 ? { down, togo, goal, delay } : { down, togo, goal });
      return {
        duration: c.duration,
        stop(opts) {
          if (opts && opts.cut) {
            if (audio.calling) audio.cutRadio();
          } else if (c && typeof c.stop === "function") {
            c.stop();
          } else if (typeof audio.stopCall === "function") {
            audio.stopCall("stopped");
          } else if (audio.calling) {
            audio.cutRadio();
          }
        },
      };
    },
  });
  on(EV.CALL_START, () => {
    calling = true;
    holdLine();
  });
  on(EV.CALL_END, () => {
    calling = false;
    speakLine(400);
  });
  on(EV.RADIO_CUT, () => audio.cutRadio());

  // The QB relays the call to the huddle in his own voice (no radio). Until
  // the engine has his call vocabulary, the relay is caption-only.
  if (typeof audio.qb.relayCall === "function") {
    events.setRelayVoice({
      speakRelay({ tokens, count, down, togo }) {
        const r = audio.qb.relayCall(tokens, { count, down, togo });
        return {
          duration: r && r.duration,
          stop() {
            if (r && r.stop) r.stop();
            else if (typeof audio.stopRelay === "function") audio.stopRelay("stopped");
          },
        };
      },
    });
  }

  // The count and "Ready, break!" close out his relay.
  on(EV.HUDDLE_BREAK, (d) => {
    holdLine();
    line = null;
    calling = false;
    audio.qb.breakHuddle(d.count);
  });
  // The QB at the line: he still IDs the Mike and sets the slide himself,
  // once a snap and only after the coach is done.
  on(EV.AT_LINE, (d) => {
    if (inSnap && lineTaken) {
      if (line) {
        line.mikeNum = d.mikeNum;
        line.slide = d.slide;
      }
      return;
    }
    lineTaken = true;
    line = { mikeNum: d.mikeNum, slide: d.slide, mikeSaid: false, slideSaid: false };
    speakLine();
  });
  on(EV.HUT, (d) => {
    supersedePlayCall();
    // A snap with the play clock nearly out gets the max tier.
    audio.setSituation({ playClock: d.playClock ?? null });
    audio.qb.hut({ first: d.n === 1, text: d.text });
  });
  // At the line he says codes, never the play: the kill word, a check code,
  // or a dead code (one of the playbook's spares).
  on(EV.KILL, (d) => {
    supersedePlayCall();
    audio.qb.killWord(d.code);
  });
  on(EV.AUDIBLE, (d) => {
    supersedePlayCall();
    audio.qb.code(d.code);
  });
  on(EV.DUMMY, (d) => {
    supersedePlayCall();
    audio.qb.code(d.code);
  });
  on(EV.HARD_COUNT, (d) => {
    supersedePlayCall();
    audio.qb.hardCount(d.text);
  });

  // The player's own protection call replaces the automatic ones.
  function lineCall(kind, value) {
    if (!LINE_CALLS.has(kind)) return 0;
    if (kind === "maxProtect") {
      const on = !!value;
      if (lastMax && lastMax.on === on && clock() - lastMax.at < 250) {
        quiet();
        return 0;
      }
      lastMax = { on, at: clock() };
      supersedePlayCall();
      return audio.qb.maxProtect(on) || 0;
    }
    supersedePlayCall();
    return (kind === "slide" ? audio.qb.slide(value) : audio.qb.mike(value)) || 0;
  }
  on(EV.MIKE, (d) => {
    if (/^Max protect/.test(d.text)) lineCall("maxProtect", true);
    else if (/^Back to the called/.test(d.text)) lineCall("maxProtect", false);
    else quiet();
  });
  on(EV.SHIFT, (d) => audio.qb.bark(d.text));

  // The field.
  on(EV.SNAP, () => {
    quiet();
    calling = false;
    stopRadioAndRelay();
    sfx("snap");
    sfx("lineClash", { delay: 0.25, gainValue: 0.6 });
  });
  on(EV.THROW, () => sfx("throw"));
  on(EV.THROWAWAY, () => sfx("throw"));
  on(EV.BALL_CAUGHT, catchSound);
  on(EV.PLAY_END, (d) => {
    ended = true;
    quiet();
    if (d.kind === "complete" || d.kind === "int") catchSound();
    if (d.kind === "incomplete") {
      const fall = Math.sqrt((2 * Math.max(0, (d.ballZ || 0) - 0.12)) / GRAVITY);
      sfx("bounce", { delay: Math.min(0.8, fall), gainValue: 0.8 });
    } else if (d.kind === "sack") {
      sfx("sack");
    } else if (!d.td && !d.oob && !d.pick6 && !d.slide && (d.kind === "complete" || d.kind === "int" || d.kind === "run" || d.kind === "scramble")) {
      if (clock() - lastHit > 300) sfx("hit");
    }
  });
  on(EV.CATCH, catchSound);
  on(EV.TACKLE_MISS, () => {
    lastHit = clock();
    sfx("hit");
  });
  on(EV.SACK, () => {
    if (!ended) sfx("sack");
  });
  for (const name of [EV.HITCH, EV.BEAT]) on(name, () => sfx("tick"));
  on(EV.WHISTLE, () => {
    quiet();
    whistle();
  });

  // The crowd.
  on(EV.RESULT, (d) => {
    const gain = d.kind === "complete" || d.kind === "run" || d.kind === "scramble";
    const kind = d.td ? "td" : gain ? (d.yards >= 20 ? "bigPlay" : d.firstDown ? "firstDown" : d.yards > 0 ? "complete" : "incomplete") : REACT[d.kind];
    if (kind) react(kind);
  });
  on(EV.PENALTY, (d) => {
    supersedePlayCall();
    react(REACT[d.kind] || "penaltyOffense");
  });

  // Situations: the clock and special teams.
  function playSitSnap(kind) {
    supersedePlayCall();
    const spike = kind === "spike";
    if (spike && typeof audio.qb.spike === "function") audio.qb.spike();
    else audio.qb.hut({ text: "Hut!" });
    sfx("snap", { delay: 0.18 });
    if (spike) {
      sfx("throw", { delay: 0.34 });
      sfx("bounce", { delay: 0.48 });
    }
    const end = spike ? 0.72 : 0.76;
    whistle("whistleShort", end);
    return end + 0.3;
  }
  function situationSnap(kind) {
    if (kind !== "spike" && kind !== "kneel") return 0;
    earlySnap = kind;
    return playSitSnap(kind);
  }
  on(EV.SITUATION, (d) => {
    switch (d.kind) {
      case "timeout":
      case "twoMinute":
      case "quarter":
        if (!d.afterPlay) whistle();
        break;
      case "expired":
        supersedePlayCall();
        whistle();
        break;
      case "spike":
      case "kneel":
        if (earlySnap === d.kind) earlySnap = null;
        else snapBusyUntil = clock() + playSitSnap(d.kind) * 1000;
        break;
      case "fieldGoal":
      case "pat":
        supersedePlayCall();
        sfx("hit");
        react(d.good ? "bigPlay" : "incomplete");
        break;
      case "punt":
        supersedePlayCall();
        sfx("hit");
        break;
      case "possession":
        supersedePlayCall();
        if (d.onside) {
          sfx("hit");
          sfx("bounce", { delay: 0.25 });
          react(d.step === "onsideRecovered" ? "td" : "int");
        } else {
          if (d.kickoff) sfx("hit");
          react(d.scored ? "sack" : "complete");
        }
        break;
      case "final":
        supersedePlayCall();
        whistle();
        react(d.achieved ? "td" : "incomplete");
        break;
      default:
        break;
    }
  });

  // Muting drops the line calls still waiting.
  if (typeof audio.setEnabled === "function") {
    const setEnabled = audio.setEnabled.bind(audio);
    audio.setEnabled = (value) => {
      if (!value) quiet();
      return setEnabled(value);
    };
  }

  return { pause, resume, lineCall, situationSnap };
}
