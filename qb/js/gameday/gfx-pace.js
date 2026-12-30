// Chooses among the new renderer's quality levels (0 the best), one
// verdict a snap. Levels change only between snaps. Any game that hosts
// the renderer can use it; nothing here runs until it is called.
//
// The target is 60 fps on every screen: a 120 Hz screen that shows 70 to
// 110 frames a second keeps its level.
//
// A rate that a change of level does not move and that may be a capped
// display is accepted. When the lowest level misses 60 fps over several
// snaps in a row, `onTooSlow` hears of it once. Below about 28 fps the
// first snap goes straight to the lowest level, and the third such snap in
// a row decides, or the fourth when they are very short. Two slow snaps
// never decide.

export const NEXT_LEVELS = 3;
const PACE = { target: 1000 / 60, slow: 1.15, crawl: 36, least: 1200, brief: 500, give: 4, giveMs: 10000, crawls: 3, crawlMs: 3000, gain: 0.92, patience: 6, most: 40, warm: 600, hitch: 2.5, few: 0.03, trust: 4, capped: 18, idle: 30 };

// Whether a game of either host has no play left.
export const gameOver = (g) => !!g && !!(g.over || (g.sitGame && g.sitGame.over));

const total = (gaps) => gaps.reduce((a, g) => a + g, 0);
const middle = (gaps) => gaps.slice().sort((a, b) => a - b)[gaps.length >> 1];

// The mean gap with a few lone hitches counted as ordinary frames, so
// that they do not tip a verdict. Frequent long frames all count.
function typical(gaps, sum) {
  const sorted = gaps.slice().sort((a, b) => a - b);
  const mid = sorted[gaps.length >> 1];
  const odd = sorted.filter((g) => g > mid * PACE.hitch).length;
  if (odd > Math.max(2, Math.floor(gaps.length * PACE.few))) return sum / gaps.length;
  return (sum - sorted.slice(gaps.length - odd).reduce((a, g) => a + g - mid, 0)) / gaps.length;
}

const crawly = (gaps, sum) => middle(gaps) > PACE.crawl && typical(gaps, sum) > PACE.crawl;

//   lowest   the cheapest level
//   climb    false never tries a dearer level again
//   past     what this device remembers (createGate().past): after an
//            earlier fall the pacer starts at the lowest level, and tells
//            it when the pace has held
// createNextPacer() returns { level, enabled, cap, mean, changes, spent,
// tick(ms, live), finish(), screen(ms), idle(ms), clear() }. tick() takes
// each frame's gap and whether a play is running, and returns true when
// the level changed.
export function createNextPacer({ enabled = true, start = 0, lowest = NEXT_LEVELS - 1, climb = true, onTooSlow = null, past = null } = {}) {
  let play = [], seen = [], sum = 0, skip = 0, skipped = 0, stalls = 0;
  let pool = [], pooled = 0, poolSpan = 0, ending = false;
  let trial = null, compared = false, known = false, quiet = [];
  let strikes = 0, struck = 0, crawls = 0, crawled = 0, low = 0, calm = 0, held = 0, patience = PACE.patience, raised = -1, snaps = 0;
  const drop = () => { play = []; seen = []; sum = skip = skipped = 0; };
  const drain = () => { pool = []; pooled = poolSpan = 0; };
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
        if (ms <= 2000) play.push(Math.min(ms, 1000));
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
      if (!skip) return ending && pooled ? judge() : false;
      const full = sum >= PACE.least && (seen.length >= 12 || sum >= 2 * PACE.least);
      let part = seen;
      if (!full) {
        // A short play that crawls has few frames after its warm-up, so
        // all but the first count, if most of them are slow.
        const most = play.slice(1);
        if (most.length && crawly(most, total(most)) && (seen.length < 6 || middle(seen) > PACE.crawl)) part = most;
      }
      for (const g of part) pool.push(g);
      if (part.length) { pooled++; poolSpan += total(play); }
      drop();
      return judge(full);
    },
    // The game is over, so no next play will close this one.
    finish() {
      ending = true;
      try { return p.tick(PACE.target, false); } finally { ending = false; }
    },
    // The screen's own frame interval, timed while little was drawn. Near
    // 30 frames a second it is a capped screen.
    screen(ms) {
      if (!(ms > 0)) return;
      known = true;
      if (!p.cap && ms > PACE.capped && ms <= PACE.crawl) p.cap = ms;
    },
    // The gap of a frame in which nothing was drawn. A steady run of them
    // tells the screen's interval.
    idle(ms) {
      if (known || !p.enabled || !(ms > 2) || ms > 250) return;
      quiet.push(ms);
      if (quiet.length < PACE.idle) return;
      const mid = middle(quiet), steady = quiet.filter((g) => Math.abs(g - mid) < mid * 0.2).length;
      quiet = [];
      if (steady >= PACE.idle * 0.8 && mid <= PACE.crawl) p.screen(mid);
    },
    // Drops what was measured, as when the renderer changes.
    clear() {
      drop();
      drain();
      crawls = crawled = low = 0;
      if (trial && trial.up) { p.level = lowest; ({ strikes, struck } = trial.up); }
      trial = null;
      // Back after giving up: the player asked for another try.
      if (p.spent) { p.spent = false; strikes = struck = held = 0; compared = false; }
    },
  };
  function judge(full = false) {
    const n = pool.length, span = total(pool);
    const mean = n ? typical(pool, span) : 0;
    const enough = full || span >= 2 * PACE.least || (mean > PACE.crawl
      ? (n >= 4 && span >= PACE.brief && middle(pool) > PACE.crawl) || (n >= 12 && span >= PACE.least)
      : (n >= 12 && span >= PACE.brief) || (ending && n >= 6));
    if (!enough) { if (ending) drain(); return false; }
    const whole = poolSpan, count = pooled;
    drain();
    return settle((p.mean = mean), span, whole, count);
  }
  const go = (level) => { p.level = level; p.changes++; calm = strikes = struck = 0; return true; };
  const weigh = (mean) => {
    const over = (strikes >= PACE.give && struck >= PACE.giveMs) || (crawls >= PACE.crawls && low >= 2 && (crawled >= PACE.crawlMs || crawls > PACE.crawls));
    if (over && !p.spent) { p.spent = true; if (onTooSlow) onTooSlow(mean); }
  };
  // `span`: time measured. `whole`: time played. `count`: plays in it.
  function settle(mean, span, whole, count) {
    snaps++;
    if (p.cap && mean < p.cap * 0.8) p.cap = 0;
    if (trial && trial.up) {
      const t = trial;
      trial = null;
      go(lowest);
      if (mean <= PACE.crawl && mean > t.mean * PACE.gain && t.mean > mean * PACE.gain) p.cap = Math.max(mean, t.mean);
      else if (mean > t.mean) {
        // Slower up there, so it is the device. This play counts too.
        strikes = t.up.strikes + 1;
        struck = t.up.struck + span;
        weigh(mean);
      }
      return true;
    }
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
    crawls = mean > PACE.crawl ? crawls + count : 0;
    crawled = crawls ? crawled + whole : 0;
    if (crawls && p.level < lowest) { held = 0; compared = true; return go(lowest); }
    low = crawls ? low + count : 0;
    if (mean > budget * PACE.slow) {
      calm = held = 0;
      strikes++;
      struck += span;
      if (p.level < lowest) {
        const soon = raised >= 0 && snaps - raised <= 3;
        if (strikes < 2 && !soon) return false;
        if (soon) patience = Math.min(PACE.most, patience * 2);
        trial = { from: p.level, mean };
        compared = true;
        return go(p.level + 1);
      }
      // Down here from the start and nothing known of the screen: one
      // play a level up tells a capped display from a slow device.
      if (!crawls && !compared && !known && !p.cap && !p.spent && !ending && climb && lowest > 0 && strikes >= 2) {
        compared = true;
        trial = { mean, up: { strikes, struck } };
        return go(lowest - 1);
      }
      weigh(mean);
      return false;
    }
    strikes = struck = 0;
    if (past && !p.spent && held < PACE.trust && (held += count) >= PACE.trust) past.held();
    calm = mean < budget * 1.06 ? calm + 1 : 0;
    if (climb && p.level > 0 && calm >= patience) { raised = snaps; return go(p.level - 1); }
    return false;
  }
  return p;
}
