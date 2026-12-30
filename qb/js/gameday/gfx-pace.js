// Chooses among the new renderer's quality levels (0 the best), one
// verdict a snap. Levels change only between snaps. Any game that hosts
// the renderer can use it; nothing here runs until it is called.
//
// The target is 60 fps on every screen: a 120 Hz screen that shows 70 to
// 110 frames a second keeps its level.
//
// A rate that a step down does not improve and that may be a capped
// display is accepted. When the lowest level misses 60 fps over several
// snaps in a row, `onTooSlow` hears of it once. Below about 28 fps the
// first snap goes straight to the lowest level, and the third such snap in
// a row decides, once enough play has been seen at the lowest level. Two
// slow snaps never decide.

export const NEXT_LEVELS = 3;
const PACE = { target: 1000 / 60, slow: 1.15, crawl: 36, least: 1200, give: 4, giveMs: 10000, crawls: 3, crawlMs: 5000, gain: 0.92, patience: 6, most: 40, warm: 600, hitch: 2.5, few: 0.03, trust: 5 };

// The mean gap with a few lone hitches counted as ordinary frames, so
// that they do not tip a verdict. Frequent long frames all count.
function typical(gaps, sum) {
  const sorted = gaps.slice().sort((a, b) => a - b);
  const mid = sorted[gaps.length >> 1];
  const odd = sorted.filter((g) => g > mid * PACE.hitch).length;
  if (odd > Math.max(2, Math.floor(gaps.length * PACE.few))) return sum / gaps.length;
  return (sum - sorted.slice(gaps.length - odd).reduce((a, g) => a + g - mid, 0)) / gaps.length;
}

//   lowest   the cheapest level
//   climb    false never tries a dearer level again
//   past     what this device remembers (createGate().past): after an
//            earlier fall the pacer starts at the lowest level, and tells
//            it when the pace has held
// createNextPacer() returns { level, enabled, cap, mean, changes, spent,
// tick(ms, live), clear() }. tick() takes each frame's gap and whether a
// play is running, and returns true when the level changed.
export function createNextPacer({ enabled = true, start = 0, lowest = NEXT_LEVELS - 1, climb = true, onTooSlow = null, past = null } = {}) {
  let seen = [], sum = 0, skip = 0, skipped = 0, stalls = 0, trial = null, strikes = 0, struck = 0, crawls = 0, crawled = 0, calm = 0, held = 0, patience = PACE.patience, raised = -1, snaps = 0;
  const p = {
    level: past && enabled && past.retry ? lowest : start,
    enabled,
    cap: 0,
    mean: PACE.target,
    changes: 0,
    spent: false,
    tick(ms, live) {
      if (!p.enabled || !(ms > 0)) return false;
      if (live) {
        // The first frames of a play and one long stall say little.
        if (skip < 3 || (skip < 8 && skipped < PACE.warm)) { skip++; skipped += ms; return false; }
        if (ms > 2000) return false;
        stalls = ms > 250 ? stalls + 1 : 0;
        if (stalls && stalls < 4 && seen.length > 20) return false;
        const m = Math.min(ms, 1000);
        seen.push(m);
        sum += m;
        return false;
      }
      skip = skipped = 0;
      if (sum < PACE.least || (seen.length < 12 && sum < 2 * PACE.least)) return false;
      const mean = (p.mean = typical(seen, sum)), span = sum;
      seen = [];
      sum = 0;
      return settle(mean, span);
    },
    // Drops what was measured, as when the renderer changes.
    clear() {
      seen = []; sum = skip = skipped = crawls = crawled = 0; trial = null;
      // Back after giving up: the player asked for another try.
      if (p.spent) { p.spent = false; strikes = struck = held = 0; }
    },
  };
  const go = (level) => { p.level = level; p.changes++; calm = strikes = struck = crawled = 0; return true; };
  function settle(mean, span) {
    snaps++;
    if (p.cap && mean < p.cap * 0.8) p.cap = 0;
    if (trial) {
      const t = trial;
      trial = null;
      // A trial that slows to a crawl was no capped display.
      if (mean > t.mean * PACE.gain && mean <= PACE.crawl) {
        if (p.level < lowest) { trial = t; return go(p.level + 1); }
        p.cap = Math.max(mean, t.mean);
        if (climb) return go(t.from);
      }
    }
    const budget = Math.max(PACE.target, p.cap);
    crawls = mean > PACE.crawl ? crawls + 1 : 0;
    if (crawls && p.level < lowest) { held = 0; return go(lowest); }
    crawled = crawls ? crawled + span : 0;
    if (mean > budget * PACE.slow) {
      calm = held = 0;
      strikes++;
      struck += span;
      if (p.level < lowest) {
        const soon = raised >= 0 && snaps - raised <= 3;
        if (strikes < 2 && !soon) return false;
        if (soon) patience = Math.min(PACE.most, patience * 2);
        trial = { from: p.level, mean };
        return go(p.level + 1);
      }
      const over = (strikes >= PACE.give && struck >= PACE.giveMs) || (crawls >= PACE.crawls && crawled >= PACE.crawlMs);
      if (over && !p.spent) { p.spent = true; if (onTooSlow) onTooSlow(mean); }
      return false;
    }
    strikes = struck = 0;
    if (past && !p.spent && ++held === PACE.trust) past.held();
    calm = mean < budget * 1.06 ? calm + 1 : 0;
    if (climb && p.level > 0 && calm >= patience) { raised = snaps; return go(p.level - 1); }
    return false;
  }
  return p;
}
