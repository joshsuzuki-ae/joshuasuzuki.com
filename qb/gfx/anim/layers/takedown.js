// The struggle after contact and the men who join a tackle. The bodies
// themselves come from ../pairs/takedown/ through the contact slot; this
// hands the ball carrier's arms over to them as evenly as the rest of him.
// Seen from the quarterback's helmet, it takes his eye down with him.
// See index.js for the hooks a layer may have.
import { NB, newPose, copy, blend, fkOf } from "../skeleton.js";
import { createEyeFall } from "./takedown/eye.js";
import { createCaught } from "./takedown/caught.js";

const mine = (m) => m.owned > 0 && m.keeps && !m.over && !m.intent.eyes && !!m.took && typeof m.took.clip === "string" && m.took.clip.startsWith("takedown-");

export default function create() {
  let kept = null, who = null;
  const eye = createEyeFall(), caught = createCaught();
  return {
    frame(F, dt, cut) { if (cut) caught.reset(); eye.frame(F, dt, cut); },
    intent: eye.intent,
    all(list, F) { eye.all(F); },
    // Notes what contact laid on him and leaves the usual hold to run.
    hold(m, F, dt, size, below) {
      who = null;
      if (!mine(m)) { caught.idle(m); return false; }
      if (m.owned >= 1) return caught.hold(m, F, dt, size, below);
      if (!kept || kept.q.length !== NB * 4) kept = newPose(m.sk);
      copy(kept, m.pose);
      who = m;
      return false;
    },
    // The usual hold keeps the arms until contact has all of him.
    post(m) {
      if (m !== who) return;
      who = null;
      blend(m.pose, m.pose, kept, m.owned);
      fkOf(m.sk, m.pose, m.fk);
    },
  };
}
