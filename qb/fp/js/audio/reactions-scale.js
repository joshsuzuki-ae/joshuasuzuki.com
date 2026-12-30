// How much louder or quieter the crowd answers a play, by the yards it
// gained or lost and how it was made. Returns a factor on the reaction's
// level; 1 when the play's yards are unknown.

const span = (v, a, b) => (v <= a ? 0 : v >= b ? 1 : (v - a) / (b - a));
const between = (lo, hi, u) => lo + (hi - lo) * u;

export function sizeOf(kind, x = {}) {
  const y = x.yards;
  if (!Number.isFinite(y)) return 1;
  // A quarterback getting away on his own feet stirs the stands a little more.
  const feet = x.how === "scramble" ? 1.06 : 1;
  switch (kind) {
    case "complete": // polite for a yard or two, warmer for a longer gain
      return Math.min(1.2, between(0.72, 1.15, span(y, 1, 15)) * feet);
    case "firstDown":
      return Math.min(1.12, between(0.92, 1.1, span(y, 1, 18)) * feet);
    case "bigPlay":
      return between(0.95, 1.08, span(y, 20, 50));
    case "stop": // a loss stings more than a gain that fell short
      return between(1.15, 0.88, span(y, -5, 6));
    case "sack":
      return between(1.05, 0.95, span(y, -12, -3));
    default:
      return 1;
  }
}
