// Game event hooks. Sound, voice and anything else that reacts to the game
// subscribes here instead of being called from game code.
//
//   const events = createGameEvents();
//   const off = events.on(EV.SNAP, (detail) => …);   // or events.on("*", (name, detail) => …)
//
// Payloads (all include `phase`, the engine phase when it fired):
//   down:start     { down, togo, los, bigMoment, mode, huddle }
//   call:start     { tokens: [{ kind, text, speak }], speech, seconds, replay, atLine, plan, playClock }
//   call:end       { cut }            call:skip {}           call:radio-cut { playClock }
//   huddle:break   { count: 1 | 2 | "silent", text }
//   line:set       { playClock }      (the QB is at the line; tells start)
//   motion / shift / kill / audible / dummy / hard-count / mike / reveal   { text }
//   hut            { text, n, playClock }     snap { text }          hitch {}       beat { index }
//   throw          { text, throwType } throwaway {}          scramble { text }   tackle:miss { text }
//   result:catch / result:incomplete / result:interception / result:sack / result:touchdown
//                  { kind, yards, note, grade, label }
//   result         { kind, yards, note, grade, label, td, firstDown, turnover }
//   first-down     { los }            penalty { kind, yards, note }
//   phase          { from, to }       (engine phases and the pre-snap stages: call, recall, break, line)
//   whistle {}     spike {}           timeout {}             quiz:answer { right }
//
// The call voice decides how long the call phase lasts. A voice is
//   { speakCall({ tokens, speech, short }) → { duration: number | Promise<number>, stop() } }
// Without one, the call is paced by an estimate from the words.
export const EV = Object.freeze({
  DOWN_START: "down:start",
  CALL_START: "call:start",
  CALL_END: "call:end",
  CALL_SKIP: "call:skip",
  RADIO_CUT: "call:radio-cut",
  HUDDLE_BREAK: "huddle:break",
  AT_LINE: "line:set",
  MOTION: "motion",
  SHIFT: "shift",
  KILL: "kill",
  AUDIBLE: "audible",
  DUMMY: "dummy",
  HARD_COUNT: "hard-count",
  MIKE: "mike",
  REVEAL: "reveal",
  HUT: "hut",
  SNAP: "snap",
  HITCH: "hitch",
  BEAT: "beat",
  THROW: "throw",
  THROWAWAY: "throwaway",
  SCRAMBLE: "scramble",
  TACKLE_MISS: "tackle:miss",
  CATCH: "result:catch",
  INCOMPLETE: "result:incomplete",
  INTERCEPTION: "result:interception",
  SACK: "result:sack",
  TOUCHDOWN: "result:touchdown",
  RESULT: "result",
  FIRST_DOWN: "first-down",
  PENALTY: "penalty",
  PHASE: "phase",
  WHISTLE: "whistle",
  SPIKE: "spike",
  TIMEOUT: "timeout",
  QUIZ_ANSWER: "quiz:answer",
});

export function createGameEvents() {
  const subs = new Map();
  let voice = null;
  const log = [];
  return {
    on(name, fn) {
      if (!subs.has(name)) subs.set(name, new Set());
      subs.get(name).add(fn);
      return () => subs.get(name).delete(fn);
    },
    emit(name, detail = {}) {
      if (log.length > 400) log.splice(0, 200);
      log.push({ name, at: performance.now(), detail });
      for (const fn of subs.get(name) || []) fn(detail, name);
      for (const fn of subs.get("*") || []) fn(name, detail);
    },
    setCallVoice(v) {
      voice = v;
    },
    get callVoice() {
      return voice;
    },
    // Recent events, newest last (debugging and tests).
    get log() {
      return log;
    },
  };
}
