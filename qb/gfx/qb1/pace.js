// Steps the new renderer's quality down between snaps when live play
// cannot hold 60 frames a second, and says when even its lowest step is
// too slow. It only goes down, so the picture never swings in one visit.

export const LOWEST = 2;
const median = (a) => a[Math.floor(a.length / 2)];

export function createPace({ lowest = LOWEST, pinned = -1 } = {}) {
  let level = pinned >= 0 ? Math.min(lowest, pinned) : 0;
  let gaps = [], skip = 0, span = 0, strikes = 0, spent = false;
  return {
    get level() { return level; },
    get pinned() { return pinned >= 0; },
    // A live frame's gap in ms.
    frame(ms) {
      // The first frames of a snap and gaps from a hidden tab say little.
      if (pinned >= 0 || ++skip <= 10 || !(ms > 0) || ms > 1000) return;
      gaps.push(ms);
      span += ms;
    },
    // Between snaps. Returns "lower", "spent" (the lowest step is too
    // slow too) or "".
    settle(screen = 0) {
      skip = 0;
      if (pinned >= 0 || spent || gaps.length < 60 || span < 1500) return "";
      gaps.sort((a, b) => a - b);
      const mid = median(gaps), mean = span / gaps.length;
      gaps = []; span = 0;
      // Slower than the screen itself allows, or than 56 a second.
      const most = Math.max(1000 / 56, Math.min(screen, 50) * 1.07), each = Math.max(1000 / 60, Math.min(screen, 50));
      const slow = mean > most || mid > each * 1.2;
      const far = mean > each * 2;
      strikes = slow ? strikes + (far ? 2 : 1) : 0;
      if (strikes < 2) return "";
      strikes = 0;
      if (level >= lowest) { spent = true; return "spent"; }
      level = Math.min(lowest, level + (far && mid > 80 ? 2 : 1));
      return "lower";
    },
  };
}

// ?quality=4..0 holds one level, on the scale look.js uses for today's.
export function pinnedLevel(q, lowest) {
  if (q === null || q === "" || !Number.isFinite(Number(q))) return -1;
  return Math.max(0, Math.min(lowest, 4 - Math.round(Number(q))));
}
