// What a flagged screen sounds like (js/sim/screen-rules.js). The catch and
// the tackle sound as they happened; the crowd answers with the offensive
// penalty reaction and the official with the long whistle.
import { calledBack } from "../../../js/gameday/screen-picture.js";

export const FLAG_VERDICT = "penaltyOffense";
export const FLAG_WHISTLE = "whistleLong";
// Seconds after the play ends: the whistle comes with the banner
// (FLAG_TIMING.whistle) and the crowd answers just after it.
export const FLAG_BLOW = 0.5;
export const FLAG_ANSWER = 0.7;

export const flagVerdict = (r) => (calledBack(r) ? FLAG_VERDICT : null);

// Whether the throw in the air could draw a flag, so the crowd's answer
// should be decoded ahead.
export function mayFlag(s) {
  const R = s && s.screen && s.screen.rules;
  const ti = s && s.throwInfo;
  return !!R && !!ti && !R.safe && !ti.throwaway && ti.targetId === R.id;
}
