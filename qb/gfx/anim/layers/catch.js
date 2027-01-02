// Catching the ball: receivers, and defenders going for the same pass.
// See index.js for the hooks a layer may have.
import { heldLength } from "../../football/ball-size.js";
import { createReach, defend } from "../reach.js";
import { stepFlight } from "./catch/flight.js";
import { clearCrowd } from "./catch/apart.js";
import { stepDuel } from "./catch/contest.js";
import { dueling, poseDueler } from "./catch/contest-move.js";
import { stepNear, stepCrowd, crowded } from "./catch/apart-solid.js";
import { steerFeet } from "./catch/feet.js";
import { createCatcher, resetCatcher, start, stepCatcher, resume, resumeMiss, poseTrunk, holdCatch } from "./catch/catcher.js";

export default function create() {
  let f = null, busy = 0;
  function intend(m, F, dt, cut) {
    const I = m.intent, p = m.it.p;
    if (!m.anim || I.eyes) { if (m.catcher && m.catcher.mode) resetCatcher(m.catcher); if (m.reach) m.reach.on = false; return; }
    let C = m.catcher;
    if (p.side === "D") {
      if (!f.on && !(C && C.mode)) return;
      C = m.catcher = defend((m.reach ||= createReach()), m, F, f, dt, cut) || m.reach.C;
    } else {
      if (C && (cut || (C.mode && (!f.on || C.key !== f.key || C.of !== f.of)))) resetCatcher(C);
      if (C && C.mode) stepCatcher(C, m, F, f, dt, cut);
      else if (f.on) {
        if (f.air) {
          if (f.left > 1.45 || (m.id !== f.id && (m.id !== f.other || (C && C.key === f.key && C.of === f.of) || I.why))) return;
          C = m.catcher ||= createCatcher(m, false);
          start(C, m, f);
          stepCatcher(C, m, F, f, dt, cut);
        } else if (f.taker === m.id && f.since < (f.seen ? 0.6 : 0.7) && (cut || f.was || !C)) {
          C = m.catcher ||= createCatcher(m, false);
          C.size = heldLength(F.ballK, F.scale) / m.frame.k;
          resume(C, m, F, f);
        } else if (cut && f.loose && f.id === m.id && f.since < 1.2) {
          C = m.catcher ||= createCatcher(m, false);
          C.size = heldLength(F.ballK, F.scale) / m.frame.k;
          resumeMiss(C, m, F, f);
        } else return;
      } else return;
    }
    if (!C || !C.mode) return;
    // First Person shrinks the ball back as it arrives.
    if (C.mode === "go") C.size = heldLength(F.ballK, F.scale) / m.frame.k;
    if (C.w > 0.01 || C.mode === "held") m.layer = "catch";
    else if ((!m.layer || m.layer === "loco") && Math.abs(C.apart.x) + Math.abs(C.apart.y) > 0.03) m.layer = "contest";
  }
  return {
    frame(F, dt, cut) {
      f = stepFlight(F, dt, cut);
      if (cut) clearCrowd(f);
      stepDuel(F, f, dt, cut);
      stepCrowd(F, f, dt, cut);
      if (f.on) busy = 3; else if (busy > 0) busy -= dt;
    },
    intent(m, F, dt, cut) {
      if (busy > 0 || m.catcher) intend(m, F, dt, cut);
      if (f.crowd && (crowded(f) || (f.duel && f.duel.live)) && m.anim && !m.intent.eyes) stepNear(m, F, f);
    },
    loco(m, inp, F, dt) {
      const C = m.catcher;
      if (C && C.mode && C.feet && C.feet.kind) steerFeet(C, m, inp, dt);
    },
    base(m, F, dt) {
      const C = m.catcher;
      if (C && C.mode) (dueling(C) ? poseDueler : poseTrunk)(C, m, F, f, dt);
    },
    hold(m, F, dt, size, below) {
      const C = m.catcher;
      return !!C && C.mode === "held" && holdCatch(C, m, F, dt, size, below);
    },
  };
}
