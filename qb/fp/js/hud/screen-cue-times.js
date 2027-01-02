// When a held bubble on an RPO starts to risk a flag, read off the engine
// before the snap so the practice hint follows any change to its timing.
import { startScreenRules } from "../../../js/sim/screen-rules.js";
import { rpoScreenTimes } from "../../../js/sim/rpo-run.js";
import { onNewClock } from "../../../js/sim/play-clock.js";
import { CONCEPTS } from "../../../js/sim/offense.js";

// Seconds past the turn by which most held bubbles plainly draw a flag.
export const LIKELY_AFTER = 0.5;
// The stock RPO's turn, for a hint asked for without a snap.
export const STOCK_TURN = 1.5;

const known = new WeakMap();

// The engine sets these times at the snap, so they are worked out here on
// scratch copies that leave the snap untouched.
export function bubbleTurn(s) {
  const live = s && s.screen && s.screen.rules;
  if (live && Number.isFinite(live.turnAt)) return live.turnAt;
  if (!s || !s.drop || !s.knobs || !Number.isFinite(s.drop.setTime)) return STOCK_TURN;
  if (!known.has(s.drop)) known.set(s.drop, turnOf(s));
  return known.get(s.drop);
}

function turnOf(s) {
  const physics = s.physics ?? (onNewClock(s.dropKey, s.playDef || CONCEPTS[s.concept]) ? 2 : 1);
  const scratch = { physics, drop: s.drop, knobs: s.knobs, formDef: s.formDef, screen: { side: 1 } };
  const man = { id: "", pos: "WR", route: { key: "bubble", pts: [{ x: 0, y: 0 }] } };
  const R = startScreenRules(scratch, man, 1);
  rpoScreenTimes(scratch, R);
  return Number.isFinite(R.turnAt) ? R.turnAt : STOCK_TURN;
}

const secs = (t) => String(Math.round(t * 10) / 10);

// When flags start and when they are likely.
export const flagTimes = (turn = STOCK_TURN) => `Hold it past ${secs(turn)} seconds and you risk a flag; by ${secs(turn + LIKELY_AFTER)} it's likely.`;
