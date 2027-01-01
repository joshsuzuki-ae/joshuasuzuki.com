// The struggle after contact and the men who join a tackle. The bodies
// themselves come from ../pairs/takedown/ through the contact slot; this
// hands the ball carrier's arms over to them as evenly as the rest of him.
// Seen from the quarterback's helmet, it takes his eye down with him.
// See index.js for the hooks a layer may have.
import { NB, newPose, copy, blend, fkOf } from "../skeleton.js";
import { createEyeFall } from "./takedown/eye.js";

const mine = (m) => m.owned > 0 && m.keeps && !m.over && !m.intent.eyes && !!m.took && typeof m.took.clip === "string" && m.took.clip.startsWith("takedown-");

export default function create() {
  let kept = null, who = null;
  const eye = createEyeFall();
  return {
    frame: eye.frame,
    intent: eye.intent,
    all(list, F) { eye.all(F); },
    // Notes what contact laid on him and leaves the usual hold to run.
    // Once the tackle has all of him only a catch still at work on his
    // arms is overruled.
    hold(m) {
      who = null;
      if (!mine(m) || (m.owned >= 1 && !(m.catcher && m.catcher.mode === "held"))) return false;
      if (!kept || kept.q.length !== NB * 4) kept = newPose(m.sk);
      copy(kept, m.pose);
      who = m;
      return false;
    },
    // The usual hold keeps the arms until contact has all of him.
    post(m) {
      if (m !== who) return;
      who = null;
      if (m.owned >= 1) copy(m.pose, kept); else blend(m.pose, m.pose, kept, m.owned);
      fkOf(m.sk, m.pose, m.fk);
    },
  };
}
