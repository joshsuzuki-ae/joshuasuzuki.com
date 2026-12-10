import { EV } from "./game-events.js";

// Connects game events to the current synthesized audio. A new audio module
// replaces this file: everything it needs arrives as events.
export function wireSound(events, audio) {
  const on = (name, fn) => events.on(name, fn);
  on(EV.DOWN_START, (d) => audio.situation(d.down, d.bigMoment));
  on(EV.HUT, (d) => audio.say(d.text, { rate: 1.5 }));
  on(EV.SNAP, (d) => {
    audio.snap();
    audio.hush();
  });
  for (const name of [EV.KILL, EV.AUDIBLE]) on(name, () => audio.say(name === EV.KILL ? "Kill! Kill!" : "Check! Check!", { rate: 1.4 }));
  for (const name of [EV.DUMMY, EV.HARD_COUNT]) on(name, (d) => audio.say(d.text.replace(/!/g, ","), { rate: 1.35 }));
  on(EV.MIKE, (d) => audio.say(d.text.split("!")[0], { rate: 1.4 }));
  on(EV.SHIFT, () => audio.say("Shift! Shift!", { rate: 1.4 }));
  on(EV.HUDDLE_BREAK, (d) => audio.say(d.text, { rate: 1.3 }));
  on(EV.THROW, () => audio.pop());
  on(EV.CATCH, () => audio.catchThud());
  on(EV.TACKLE_MISS, () => audio.hit());
  for (const name of [EV.HITCH, EV.BEAT]) on(name, () => audio.tick());
  on(EV.WHISTLE, () => audio.whistle());
  on(EV.SPIKE, () => audio.snap());
  on(EV.RESULT, (d) => {
    if (d.td) audio.roar(1);
    else if (d.kind === "int" || (d.kind === "sack" && d.turnover)) audio.groan();
    else if (d.kind === "sack") audio.hit();
    else if (d.kind === "complete" && d.yards >= 15) audio.roar(0.5);
  });
  on(EV.QUIZ_ANSWER, (d) => audio[d.right ? "roar" : "groan"](0.3));
  // Placeholder coordinator voice: speech synthesis, paced by the estimate.
  events.setCallVoice({
    speakCall({ speech, short }) {
      if (audio.enabled) audio.say(speech, { rate: short ? 1.25 : 1.1, pitch: 0.7 });
      return {
        duration: null,
        stop() {
          if ("speechSynthesis" in window) window.speechSynthesis.cancel();
        },
      };
    },
  });
}
