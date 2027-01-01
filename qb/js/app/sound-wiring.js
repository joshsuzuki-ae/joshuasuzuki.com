import { EV } from "./game-events.js";
import { asPlayed } from "../gameday/screen-picture.js";

// Connects game events to the audio engine (qb/js/audio/engine.js, through
// the createAudio wrapper): the coordinator's radio call, the QB at the line,
// the crowd and the field.
const PHASE = { call: "huddle", recall: "huddle", relay: "huddle", break: "huddle", line: "line", live: "live", air: "live", yac: "live", dead: "dead" };
const REACT = { int: "int", sack: "sack", incomplete: "incomplete", delay: "penaltyOffense", penalty: "penaltyOffense" };

// Options, all off by default (First Person plays its own catch and tackle):
//   catchOnYac  the catch sounds on contact and a tackle has its hit
//   getState    () => the snap's state, to tell a hut that snaps from one held for a motion
//   getMood     () => ({ twoMinute, hurryUp }) for the voices' intensity
//   ownsPlay    () => true while the caller sounds the play's field and crowd itself
// Returns { situationCue(kind) } for Situations actions, which have no events.
// `quiet()` drops the line calls still queued, for a down left before the snap.
export function wireSound(events, audio, { catchOnYac = false, getState = null, getMood = null, ownsPlay = null } = {}) {
  const on = (name, fn) => events.on(name, fn);
  let home = true;
  let qbLine = null;
  let lineToken = 0;
  let heldLine = null; // line calls waiting for the coach to finish
  let count = null; // the snap count said in the huddle
  let hutHeld = false; // the hut that snaps, to sound with the snap
  let caught = false;
  let ran = false;
  let thrown = false;
  let hit = false; // the tackle was heard at contact

  const timed = typeof audio.after === "function" && typeof audio.cancelAfter === "function";
  const after = (fn, ms) => (timed ? audio.after(fn, ms) : setTimeout(fn, ms));
  const drop = (t) => (timed ? audio.cancelAfter(t) : clearTimeout(t));

  const quiet = () => {
    lineToken++;
    if (qbLine) drop(qbLine);
    qbLine = null;
    heldLine = null;
  };
  const stopRadioAndRelay = () => {
    if (typeof audio.stopCall === "function") audio.stopCall("stopped");
    else if (audio.calling && typeof audio.cutRadio === "function") audio.cutRadio();
    if (typeof audio.stopRelay === "function") audio.stopRelay("stopped");
    else if (audio.relaying && typeof audio.cutRelay === "function") audio.cutRelay();
  };
  const supersedePlayCall = () => {
    quiet();
    if (typeof audio.stopPlayCall === "function") audio.stopPlayCall();
    else {
      stopRadioAndRelay();
      if (typeof audio.stopVoice === "function") audio.stopVoice();
    }
  };

  on(EV.DOWN_START, (d) => {
    supersedePlayCall();
    home = d.offenseHome;
    count = null;
    hutHeld = caught = ran = thrown = hit = false;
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
      ...(getMood ? getMood() : null),
    });
  });
  on(EV.PHASE, (d) => {
    const phase = PHASE[d.to];
    if (phase) audio.setSituation({ phase });
    // A kick, a punt or an expired clock ends the down before the snap.
    if (d.from === "presnap" && d.to === "dead") {
      hutHeld = false;
      supersedePlayCall();
    }
    if (d.from === "air" && d.to === "yac") {
      ran = true;
      if (catchOnYac && !caught) {
        caught = true;
        audio.sfx("catch");
      }
    }
  });

  // The coordinator on the radio. Its length paces the call phase.
  events.setCallVoice({
    speakCall({ tokens, down, togo, goal }) {
      const c = audio.playCall(tokens, { down, togo, goal });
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
  on(EV.RELAY_START, (d) => (count = d.count ?? count));
  on(EV.HUDDLE_BREAK, (d) => {
    quiet();
    count = d.count ?? count;
    audio.qb.breakHuddle(d.count);
  });
  // The QB at the line: he still IDs the Mike and sets the slide himself.
  // In a hurry-up the coach is still talking when he gets there: he waits.
  const lineCalls = (d, token, wait) => {
    const then = (fn, ms) => {
      qbLine = after(() => {
        qbLine = null;
        if (token !== lineToken) return;
        if (audio.calling) heldLine = () => lineCalls(d, token, 300);
        else fn();
      }, ms);
    };
    then(() => {
      const dur = d.mikeNum ? audio.qb.mike(d.mikeNum) : 0;
      if (token !== lineToken) return;
      then(() => {
        const said = audio.qb.slide(d.slide);
        if (token !== lineToken || typeof audio.qb.leadIn !== "function" || count === "silent") return;
        const s = getState && getState();
        if (s && (s.silent || s.huts || s.queuedHuts)) return;
        if (!s && count === null) return;
        then(() => audio.qb.leadIn(), ((said || 0) + 0.6) * 1000);
      }, (dur + 0.25) * 1000);
    }, wait);
  };
  on(EV.AT_LINE, (d) => {
    quiet();
    // After a skipped huddle the clap is still to come.
    const left = Number(audio.voiceLeft) || 0;
    lineCalls(d, lineToken, Math.max(700, Math.min(2500, left * 1000 + 100)));
  });
  for (const name of [EV.CALL_END, EV.CALL_SKIP]) {
    on(name, () => {
      const go = heldLine;
      heldLine = null;
      if (go) go();
    });
  }
  on(EV.HUT, (d) => {
    supersedePlayCall();
    // A snap with the play clock nearly out gets the max tier.
    audio.setSituation({ playClock: d.playClock ?? null });
    const say = () => audio.qb.hut({ first: d.n === 1 });
    const s = getState && getState();
    if (s) {
      // The flow takes the hut right after saying it.
      queueMicrotask(() => {
        if (getState() !== s) return;
        if (s.phase === "presnap" && s.queuedHuts && s.queuedHuts >= s.snapCount - s.huts) hutHeld = true;
        else say();
      });
    } else if (typeof count === "number" && d.n >= count) hutHeld = true;
    else say();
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
  on(EV.MIKE, (d) => {
    quiet();
    if (/^Max protect/.test(d.text)) audio.qb.maxProtect(true);
    else if (/^Back to the called/.test(d.text)) audio.qb.maxProtect(false);
  });
  on(EV.SHIFT, (d) => audio.qb.bark(d.text));

  // The field.
  const fx = (...args) => (ownsPlay && ownsPlay() ? 0 : audio.sfx(...args));
  const cheerNow = (...args) => (ownsPlay && ownsPlay() ? undefined : audio.react(...args));
  on(EV.SNAP, () => {
    quiet();
    stopRadioAndRelay();
    if (hutHeld) audio.qb.hut({ first: false });
    hutHeld = false;
    fx("snap");
    fx("lineClash", { gainValue: 0.5, delay: 0.25 });
  });
  for (const name of [EV.THROW, EV.THROWAWAY]) {
    on(name, () => {
      thrown = true;
      fx("throw");
    });
  }
  const contact = () => {
    if (caught) return;
    caught = true;
    fx("catch");
  };
  on(EV.CATCH, contact);
  if (catchOnYac) {
    on(EV.INTERCEPTION, contact);
    on(EV.TOUCHDOWN, (d) => (d.kind === "complete" || (thrown && d.kind === undefined)) && contact());
  }
  on(EV.INCOMPLETE, () => fx("bounce"));
  on(EV.TACKLE_MISS, () => hit || fx("hit"));
  on(EV.CONTACT, (d) => {
    if (hit) return;
    hit = true;
    if (d.kind === "sack") fx("sack");
    else if (catchOnYac && (d.kind === "complete" || d.kind === "int" || d.kind === "run")) fx("hit");
  });
  on(EV.SACK, () => hit || fx("sack"));
  on(EV.HITCH, () => fx("tick"));
  on(EV.BEAT, (d) => audio.sfx("tick", { accent: d.index === 0 }));
  // The whistle comes just ahead of what happened: it waits a tick for that,
  // then sounds a beat after the contact, short on an ordinary play.
  let whistleDue = false;
  const blow = (big) => {
    if (!whistleDue) return;
    whistleDue = false;
    // (First Person's own whistle gate counts on no delay.)
    fx(big ? "whistle" : "whistleShort", catchOnYac ? { delay: hit ? 0 : 0.2 } : undefined);
  };
  on(EV.WHISTLE, () => {
    quiet();
    whistleDue = true;
    queueMicrotask(() => blow(false));
  });
  let penalized = false; // EV.PENALTY has answered for this whistle
  on(EV.PENALTY, (d) => {
    blow(true);
    penalized = !!d && d.kind === "penalty";
    cheerNow("penaltyOffense", { offenseHome: home });
  });

  // The crowd.
  on(EV.RESULT, (d) => {
    const gain = d.kind === "complete" || d.kind === "run" || d.kind === "scramble";
    const kind = d.td ? "td" : gain ? (d.yards >= 20 ? "bigPlay" : d.firstDown ? "firstDown" : d.yards > 0 ? "complete" : "incomplete") : REACT[d.kind];
    if (catchOnYac && !hit && !d.td && (ran || d.kind === "int" || d.kind === "run")) {
      const s = getState && getState();
      const ended = s && s.result && asPlayed(s.result);
      if (!(ended && (ended.oob || (ended.td && ended !== s.result)))) fx("hit");
    }
    blow(kind === "td" || kind === "bigPlay" || kind === "int" || kind === "sack" || kind === "penaltyOffense");
    if (kind && !(penalized && d.kind === "penalty")) cheerNow(kind, { offenseHome: home });
    penalized = false;
  });

  const cheer = (kind, ms) => after(() => audio.react(kind, { offenseHome: home }), ms);
  const kick = () => {
    audio.sfx("snap");
    audio.sfx("catch", { delay: 0.3 });
  };
  const CUES = {
    whistle: () => audio.sfx("whistleShort", { delay: 0.35 }),
    spike: () => {
      audio.sfx("snap");
      audio.sfx("bounce", { delay: 0.15 });
      audio.sfx("whistleShort", { delay: 0.45 });
    },
    kneel: () => {
      audio.sfx("snap");
      audio.sfx("whistleShort", { delay: 0.5 });
    },
    punt: kick,
    kickGood: () => (kick(), cheer("bigPlay", 900)),
    patGood: () => (kick(), cheer("complete", 700)),
    kickMissed: () => (kick(), cheer("incomplete", 900)),
    recovered: () => cheer("bigPlay", 300),
    won: () => (audio.sfx("whistle"), cheer("td", 300)),
    lost: () => (audio.sfx("whistle"), cheer("sack", 300)),
  };
  return { situationCue: (kind) => CUES[kind] && CUES[kind](), quiet };
}
