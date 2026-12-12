// HC1 before the snap: the shared call flow (qb/js/app/call-flow.js) with the
// 40-second clock switched off. You read the call over the radio, your
// quarterback gives it to the huddle, breaks it and walks them to the line,
// where he points out the Mike and sets the slide. In the hurry-up there is
// no huddle: the call goes in at the line. Everything heard comes from the
// game events (qb/js/app/game-events.js, wired to sound by sound-wiring.js).
import { clockPlanFor, callTokens, callScript, scaleScript, scaleRelay, createFlow, advanceFlow, skipCall, wordsSaid, relaySaid } from "../../qb/js/app/call-flow.js";
import { EV } from "../../qb/js/app/game-events.js";

// No play clock: nothing holds, nothing cuts the radio off.
const HUDDLE = { ...clockPlanFor(), kind: "noClock", start: null, holdAt: null, lineAt: null };
const NO_HUDDLE = { ...HUDDLE, kind: "noHuddle", huddle: false };
// Seconds at the line for the Mike and the slide before he starts the count.
export const AT_LINE_TIME = 2.2;

// opts: { tokens (call.js callTokens), sit: { down, togo, los }, noHuddle,
//   mikeNum, slide (what he says at the line), lineTime (seconds at the line
//   before the count; AT_LINE_TIME by default),
//   ui: { call(lines), relay(lines), said(n), hide() } (the caption) }
// step(dt) returns true once he is ready to start the count.
export function createPreSnap(events, { tokens, sit, noHuddle = false, mikeNum = null, slide = 1, lineTime = AT_LINE_TIME, ui }) {
  const clock = { playClock: Infinity, huddleFrozen: false };
  const flow = createFlow(noHuddle ? NO_HUDDLE : HUDDLE, callScript(callTokens(tokens)), { count: 1 });
  const pre = { flow, atLine: false, lineT: 0, ready: false };
  let voice = null;
  let shown = null;
  let said = -1;
  let stage = null;

  const stopVoice = () => {
    if (voice) voice.stop();
    voice = null;
  };
  const show = (kind) => {
    shown = kind;
    said = -1;
    if (kind === "relay") ui.relay(flow.relay.lines);
    else ui.call(flow.script.lines);
  };
  const noteStage = () => {
    if (flow.stage === stage) return;
    events.emit(EV.PHASE, { from: stage, to: flow.stage, phase: "presnap" });
    stage = flow.stage;
  };
  // The voice track's length paces the caption (an estimate from the words without one).
  const paced = (handle, apply) => {
    voice = handle;
    if (handle && handle.duration) Promise.resolve(handle.duration).then((sec) => voice === handle && sec > 0 && apply(sec));
  };

  function onFlow(outs) {
    for (const o of outs) {
      if (o === "callSkip") {
        stopVoice();
        events.emit(EV.CALL_SKIP, { phase: "presnap" });
      } else if (o === "callEnd") {
        voice = null;
        events.emit(EV.CALL_END, { cut: false, phase: "presnap" });
      } else if (o === "relayStart") {
        stopVoice();
        const v = events.relayVoice;
        paced(v && flow.relay.words ? v.speakRelay({ tokens: flow.relay.lines.slice(0, flow.relay.words), speech: flow.relay.speech, count: flow.count, down: sit.down, togo: sit.togo }) : null, (sec) => {
          if (flow.stage === "relay") flow.relay = scaleRelay(flow.relay, sec);
        });
        events.emit(EV.RELAY_START, { tokens: flow.relay.lines, speech: flow.relay.speech, seconds: flow.relay.seconds, count: flow.count, voiced: !!(voice && voice.duration), phase: "presnap" });
        show("relay");
      } else if (o === "relayEnd" || o === "relaySkip") {
        if (o === "relaySkip") stopVoice();
        else voice = null;
        events.emit(EV.RELAY_END, { skipped: o === "relaySkip", phase: "presnap" });
      } else if (o === "huddleBreak") {
        events.emit(EV.HUDDLE_BREAK, { count: flow.count, text: "On one. Ready, break!", phase: "presnap" });
      } else if (o === "atLine") {
        pre.atLine = true;
        events.emit(EV.AT_LINE, { playClock: null, mikeNum, slide, phase: "presnap" });
      }
    }
    noteStage();
    if (flow.stage !== "call" && flow.stage !== "relay" && shown) {
      shown = null;
      ui.hide();
    }
  }

  pre.step = (dt) => {
    if (pre.ready) return true;
    if (pre.atLine) {
      pre.lineT += dt;
      pre.ready = pre.lineT >= lineTime;
      return pre.ready;
    }
    onFlow(advanceFlow(flow, clock, dt));
    if (shown) {
      const n = shown === "relay" ? relaySaid(flow) : wordsSaid(flow);
      if (n !== said) ui.said((said = n));
    }
    return false;
  };

  // Skip ahead: the rest of the call, the huddle and the walk to the line.
  pre.skip = () => {
    if (pre.ready) return;
    if (!pre.atLine) {
      onFlow(skipCall(flow, clock));
      if (flow.stage === "break") onFlow(advanceFlow(flow, clock, flow.plan.jog));
    }
    pre.ready = true;
  };

  events.emit(EV.DOWN_START, { down: sit.down, togo: sit.togo, los: sit.los, lateClose: !!sit.lateClose, offenseHome: true, noise: sit.noise, phase: "presnap" });
  const v = events.callVoice;
  paced(v ? v.speakCall({ tokens: flow.script.lines, speech: flow.script.speech, down: sit.down, togo: sit.togo, goal: sit.los + sit.togo >= 100 }) : null, (sec) => {
    flow.script = scaleScript(flow.script, sec);
  });
  events.emit(EV.CALL_START, { tokens: flow.script.lines, speech: flow.script.speech, seconds: flow.script.seconds, replay: false, atLine: noHuddle, plan: flow.plan.kind, playClock: null, phase: "presnap" });
  show("call");
  noteStage();
  return pre;
}
