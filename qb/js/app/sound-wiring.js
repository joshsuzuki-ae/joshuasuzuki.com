import { EV } from "./game-events.js";

// Connects game events to the audio engine (qb/js/audio/engine.js, through
// the createAudio wrapper): the coordinator's radio call, the QB at the line,
// the crowd and the field.
const PHASE = { call: "huddle", recall: "huddle", break: "huddle", line: "line", live: "live", air: "live", yac: "live", dead: "dead" };
const REACT = { int: "int", sack: "sack", incomplete: "incomplete", offside: "penaltyDefense", falseStart: "penaltyOffense", delay: "penaltyOffense", grounding: "penaltyOffense", ineligible: "penaltyOffense" };

export function wireSound(events, audio) {
  const on = (name, fn) => events.on(name, fn);
  let home = true;
  let qbLine = null;

  on(EV.DOWN_START, (d) => {
    home = d.offenseHome;
    audio.setSituation({
      down: d.down,
      togo: d.togo,
      offenseHome: d.offenseHome,
      phase: "huddle",
      redZone: d.los >= 80,
      lateClose: !!d.bigMoment,
      noise: d.noise,
      // The voices' intensity tier (qb/js/audio/plan.js intensityTier).
      twoMinute: d.mode === "twoMinute",
      hurryUp: d.huddle === false,
      playClock: null,
    });
  });
  on(EV.PHASE, (d) => {
    const phase = PHASE[d.to];
    if (phase) audio.setSituation({ phase });
  });

  // The coordinator on the radio. Its length paces the call phase.
  events.setCallVoice({
    speakCall({ tokens, down, togo, goal }) {
      const c = audio.playCall(tokens, { down, togo, goal });
      return {
        duration: c.duration,
        stop() {
          if (audio.calling) audio.cutRadio();
        },
      };
    },
  });
  on(EV.RADIO_CUT, () => audio.cutRadio());

  // The QB at the line: he still IDs the Mike and sets the slide himself.
  on(EV.HUDDLE_BREAK, (d) => audio.qb.breakHuddle(d.count));
  on(EV.AT_LINE, (d) => {
    clearTimeout(qbLine);
    qbLine = setTimeout(() => {
      const dur = d.mikeNum ? audio.qb.mike(d.mikeNum) : 0;
      qbLine = setTimeout(() => audio.qb.slide(d.slide), (dur + 0.25) * 1000);
    }, 700);
  });
  const quiet = () => clearTimeout(qbLine);
  on(EV.HUT, (d) => {
    quiet();
    // A snap with the play clock nearly out gets the max tier.
    audio.setSituation({ playClock: d.playClock ?? null });
    audio.qb.hut({ first: d.n === 1 });
  });
  on(EV.KILL, (d) => audio.qb.kill(d.concept));
  on(EV.AUDIBLE, (d) => audio.qb.check(d.concept));
  on(EV.DUMMY, (d) => audio.qb.dummy(d.text));
  on(EV.HARD_COUNT, (d) => audio.qb.hardCount(d.text));
  on(EV.MIKE, (d) => {
    if (/^Max protect/.test(d.text)) audio.qb.maxProtect(true);
    else if (/^Back to the called/.test(d.text)) audio.qb.maxProtect(false);
  });
  on(EV.SHIFT, (d) => audio.qb.bark(d.text));
  on(EV.SPIKE, () => audio.qb.spike());

  // The field.
  on(EV.SNAP, () => {
    quiet();
    audio.sfx("snap");
  });
  on(EV.THROW, () => audio.sfx("throw"));
  on(EV.THROWAWAY, () => audio.sfx("throw"));
  on(EV.CATCH, () => audio.sfx("catch"));
  on(EV.TACKLE_MISS, () => audio.sfx("hit"));
  on(EV.SACK, () => audio.sfx("sack"));
  for (const name of [EV.HITCH, EV.BEAT]) on(name, () => audio.sfx("tick"));
  on(EV.WHISTLE, () => audio.sfx("whistle"));
  on(EV.TIMEOUT, () => audio.sfx("whistleShort"));

  // The crowd.
  on(EV.RESULT, (d) => {
    const gain = d.kind === "complete" || d.kind === "run" || d.kind === "scramble";
    const kind = d.td ? "td" : gain ? (d.yards >= 20 ? "bigPlay" : d.firstDown ? "firstDown" : d.yards > 0 ? "complete" : "incomplete") : REACT[d.kind];
    if (kind) audio.react(kind, { offenseHome: home });
  });
  on(EV.QUIZ_ANSWER, (d) => audio.react(d.right ? "complete" : "incomplete", { offenseHome: true }));
}
