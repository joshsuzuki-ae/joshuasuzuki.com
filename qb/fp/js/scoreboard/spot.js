// How a Daily snap's spot is worded. The score bug and the stadium's board
// both say it as Situations do: "OWN 24", "50", "OPP 49".
import { spotWords } from "../../../js/gameday/scoreboard.js";

export const dailySpot = (los) => spotWords(los);

// The same for the shared wording ("Your 24", "Midfield", "Their 49").
export function dailySpotFrom(text) {
  const t = String(text).trim();
  if (/^midfield$/i.test(t)) return dailySpot(50);
  const m = /^(your|their) (\d+)$/i.exec(t);
  if (!m) return t;
  return dailySpot(/^y/i.test(m[1]) ? +m[2] : 100 - m[2]);
}
