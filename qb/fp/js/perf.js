// Frame-time bookkeeping and the quality scaler. No DOM here.

// Render scale steps (a multiple of the device pixel ratio, capped at 2).
// Past step 3 the crowd and sky also drop their fine detail.
export const SCALES = [1, 0.85, 0.7, 0.58, 0.46, 0.36];
export const DETAIL_UNTIL = 3;

// The last few seconds of frames: the time between them and the CPU time
// each one took.
export function createMeter(size = 600) {
  const gaps = new Float32Array(size);
  const cpu = new Float32Array(size);
  let n = 0;
  let i = 0;
  const sorted = (src) => Array.from(src.subarray(0, n)).sort((a, b) => a - b);
  const pct = (list, p) => (list.length ? list[Math.min(list.length - 1, Math.floor(list.length * p))] : 0);
  return {
    add(gapMs, cpuMs) {
      gaps[i] = gapMs;
      cpu[i] = cpuMs;
      i = (i + 1) % size;
      n = Math.min(size, n + 1);
    },
    reset() {
      n = 0;
      i = 0;
    },
    summary() {
      const g = sorted(gaps);
      const c = sorted(cpu);
      const mean = g.reduce((a, b) => a + b, 0) / (g.length || 1);
      const median = pct(g, 0.5);
      return {
        frames: n,
        fps: mean ? 1000 / mean : 0,
        mean,
        median,
        p95: pct(g, 0.95),
        p99: pct(g, 0.99),
        max: g.length ? g[g.length - 1] : 0,
        // Frames that took at least half again as long as the typical one.
        hitches: g.filter((v) => v > median * 1.5 + 1).length,
        cpuMean: c.reduce((a, b) => a + b, 0) / (c.length || 1),
        cpuP95: pct(c, 0.95),
        cpuMax: c.length ? c[c.length - 1] : 0,
      };
    },
  };
}

// Steps the render scale down when frames run long and tries a step back up
// after a calm stretch, waiting longer each time a step up doesn't hold.
export function createGovernor({ start = 0, floor = 0, enabled = true } = {}) {
  const g = {
    level: start,
    enabled,
    refresh: 16.7,
    ema: 16.7,
    slowFor: 0,
    calmFor: 0,
    wait: 8000,
    sinceRaise: Infinity,
    seen: 0,
    prev: 16.7,
    // One frame: `gapMs` since the last one. Returns true when the level changed.
    tick(gapMs) {
      if (gapMs > 250 || gapMs <= 0) return false; // tab switches aren't frames
      // The display's refresh interval: the shortest pair of gaps seen lately
      // (a pair, so one early frame doesn't count).
      g.seen += 1;
      const pair = Math.max(gapMs, g.prev);
      g.prev = gapMs;
      if (pair > 4 && pair < g.refresh) g.refresh = pair;
      else if (g.seen % 240 === 0) g.refresh = Math.min(16.7, g.refresh * 1.06);
      // The first frames compile shaders and warm the JIT: not a verdict.
      if (!g.enabled || g.seen < 45) return false;
      // Hold the display's rate at the sharper settings; below them, 60 fps
      // is the target.
      const budget = g.level < 2 ? Math.min(g.refresh, 16.7) : 16.7;
      g.ema = g.ema * 0.9 + gapMs * 0.1;
      g.sinceRaise += gapMs;
      g.slowFor = g.ema > budget * 1.2 ? g.slowFor + gapMs : 0;
      g.calmFor = g.ema < budget * 1.08 ? g.calmFor + gapMs : 0;
      if (g.slowFor > 500 && g.level < SCALES.length - 1) {
        if (g.sinceRaise < 4000) g.wait = Math.min(g.wait * 2, 120000);
        g.level += 1;
        g.slowFor = 0;
        g.calmFor = 0;
        g.ema = budget;
        return true;
      }
      if (g.calmFor > g.wait && g.level > floor) {
        g.level -= 1;
        g.calmFor = 0;
        g.sinceRaise = 0;
        g.ema = budget;
        return true;
      }
      return false;
    },
  };
  return g;
}
