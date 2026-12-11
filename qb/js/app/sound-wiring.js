import { EV } from "./game-events.js";

// Connects game events to the audio engine (qb/js/audio/engine.js, through
// the createAudio wrapper): the coordinator's radio call, the QB at the line,
// the crowd and the field.
const PHASE = { call: "huddle", recall: "huddle", relay: "huddle", break: "huddle", line: "line", live: "live", air: "live", yac: "live", dead: "dead" };
const REACT = { int: "int", sack: "sack", incomplete: "incomplete", delay: "penaltyOffense" };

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
      lateClose: !!d.lateClose,
      noise: d.noise,
      // The voices' intensity tier (qb/js/audio/plan.js intensityTier).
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
          },
        };
      },
    });
  }

  // The count and "Ready, break!" close out his relay.
  on(EV.HUDDLE_BREAK, (d) => audio.qb.breakHuddle(d.count));
  // The QB at the line: he still IDs the Mike and sets the slide himself.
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
  // At the line he says codes, never the play: the kill word, a check code,
  // or a dead code (one of the playbook's spares). Until those clips are
  // recorded, "Kill! Kill!" uses the existing kill clip and the rest are
  // caption-only; the old generic dummy-call clips are retired.
  const sayCode = (code) => audio.qb.code && audio.qb.code(code);
  on(EV.KILL, (d) => (audio.qb.killWord ? audio.qb.killWord(d.code) : d.code === "Kill" && audio.qb.kill("")));
  on(EV.AUDIBLE, (d) => sayCode(d.code));
  on(EV.DUMMY, (d) => sayCode(d.code));
  on(EV.HARD_COUNT, (d) => audio.qb.hardCount(d.text));
  on(EV.MIKE, (d) => {
    if (/^Max protect/.test(d.text)) audio.qb.maxProtect(true);
    else if (/^Back to the called/.test(d.text)) audio.qb.maxProtect(false);
  });
  on(EV.SHIFT, (d) => audio.qb.bark(d.text));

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

  // The crowd.
  on(EV.RESULT, (d) => {
    const gain = d.kind === "complete" || d.kind === "run" || d.kind === "scramble";
    const kind = d.td ? "td" : gain ? (d.yards >= 20 ? "bigPlay" : d.firstDown ? "firstDown" : d.yards > 0 ? "complete" : "incomplete") : REACT[d.kind];
    if (kind) audio.react(kind, { offenseHome: home });
  });
}
