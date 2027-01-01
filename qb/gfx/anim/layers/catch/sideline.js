// A catch made on the sideline ends the play on the spot. The simulation
// records who caught it (catchFrom) but names no carrier and leaves the
// ball dead, so the picture would drop it or hand it back to the passer.
// Here that finished play is shown with the ball in the receiver's hands.
// The simulation's own state is only read.
import { CONTACT } from "../../../../js/sim/contact.js";
import { FIELD_WIDTH } from "../../../../js/sim/field.js";

const kept = new WeakMap(); // by the play's offense

// Whether a ball coming down at `x` is one taken on the sideline.
export const onSideline = (x) => x < 0.2 || x > FIELD_WIDTH - 0.2;

// The receiver of a catch that ended the play where it was made, or "".
export function sidelineTaker(s) {
  const cf = s.catchFrom;
  if (!cf || s.carrier || s.catchPoint || s.phase !== "dead" || !s.ball || !s.ball.target || s.incompleteTail) return "";
  const ci = s.catchInfo, r = s.result || s.keptResult;
  if (!ci || ci.kind !== "complete" || (r && (r.kind !== "complete" || r.fumble))) return "";
  if (!ci.toeTap && !onSideline(s.ball.target.x)) return "";
  return s.byId && s.byId[cf.id] ? cf.id : "";
}

// `play` as the picture should take it: the same object unless it is such
// a catch. A tape's moment is the driver's own and is changed in place.
export function sidelineCatch(play) {
  const id = sidelineTaker(play);
  if (!id) return play;
  const cf = play.catchFrom, of = play.offense || cf;
  let K = kept.get(of);
  if (!K || K.cf !== cf) {
    // Where takeCatch() in sim/contact.js set him down.
    const t = play.ball.target, dx = t.x - cf.x, dy = t.y - cf.y, d = Math.hypot(dx, dy);
    const k = play.physics === 2 && d > CONTACT.jump ? CONTACT.jump / d : 1;
    K = { cf, at: { x: cf.x + dx * k, y: cf.y + dy * k }, of: null, view: null };
    kept.set(of, K);
  }
  let v = play;
  if (!play.tape) {
    if (K.of !== play) { K.of = play; K.view = Object.create(play); K.view.ball = Object.create(play.ball); }
    v = K.view;
  }
  v.carrier = id; v.catchPoint = K.at; v.catchKind = "complete"; v.yacStart = cf.t;
  v.ball.state = "carried";
  return v;
}
