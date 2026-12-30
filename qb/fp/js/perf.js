// Frame-time bookkeeping and the quality scaler. No DOM here.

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

// Steps the quality down a level when frames run long and tries a level back
// up after a calm stretch, waiting longer each time a step up doesn't hold.
// `levels` is how many there are (0 is the best).
//
// A slower frame rate is not always the picture's cost: a battery saver or a
// 30 Hz screen holds every frame at the same length. So a descent is a trial.
// When its steps have not made frames shorter, they are taken back and the
// rate seen becomes the target (`cap`), down to about 30 fps. Below that the
// descent goes on.
const SLOWEST_CAP = 36; // ms: the longest frame gap accepted as a cap
const TRIAL = { steps: 3, gain: 0.92, settle: 150, span: 600 };
const RAISE_WAIT = 5000;
const RAISE_NEXT = 2000;
const PLAY_WAIT = 10000;

export function createGovernor({ start = 0, floor = 0, enabled = true, levels = 6 } = {}) {
  let trial = null; // { from, gap, steps, t, sum, n }
  let freeFor = 0;
  let longRun = 0;
  let warm = 0;
  let quick = false; // climbing back after a slowdown that has passed
  const g = {
    level: start,
    enabled,
    refresh: 16.7,
    cap: 0,
    ema: 16.7,
    slowFor: 0,
    calmFor: 0,
    wait: RAISE_WAIT,
    sinceRaise: Infinity,
    seen: 0,
    prev: 16.7,
    // Whether a descent is being tried out.
    get trying() { return !!trial; },
    // One frame: `gapMs` since the last one. Returns true when the level changed.
    // `live` (optional) says whether a play is running. Frames between plays
    // are cheaper, so then only time in play counts as calm, or as a step up
    // holding (the rest counts for little), and the step up waits for the play
    // to end.
    tick(gapMs, live = null) {
      if (gapMs <= 0) return false;
      // One long gap is a tab switch or a hitch; several in a row are a crawl.
      if (gapMs > 250) {
        longRun = gapMs < 2000 ? longRun + 1 : 0;
        if (longRun < 4) return false;
      } else longRun = 0;
      // The display's refresh interval: the shortest pair of gaps seen lately
      // (a pair, so one early frame doesn't count).
      g.seen += 1;
      const pair = Math.max(gapMs, g.prev);
      g.prev = gapMs;
      if (pair > 4 && pair < g.refresh) g.refresh = pair;
      else if (g.seen % 240 === 0) g.refresh = Math.min(16.7, g.refresh * 1.06);
      // The first frames compile shaders and warm the JIT: not a verdict.
      if (!g.enabled) {
        trial = null;
        return false;
      }
      if (g.seen < 45 && (warm += gapMs) < 1000) {
        g.ema = g.seen === 1 ? gapMs : g.ema * 0.9 + gapMs * 0.1;
        return false;
      }
      // The hold on the frame rate is off once frames come clearly faster.
      if (g.cap) {
        freeFor = gapMs < g.cap * 0.8 ? freeFor + gapMs : 0;
        if (freeFor > 1000) {
          g.cap = 0;
          freeFor = 0;
        }
      }
      // With `live` given, 60 fps is the target at every level: a picture
      // that keeps up with it on a faster screen keeps its shadows and gear.
      // Without, the sharper settings hold the display's rate.
      const budget = Math.max(g.cap, live === null && g.level < 2 ? Math.min(g.refresh, 16.7) : 16.7);
      g.ema = g.ema * 0.9 + gapMs * 0.1;
      const credit = live === false ? 0 : gapMs;
      g.sinceRaise += credit;
      if (trial) {
        trial.t += gapMs;
        if (trial.t > TRIAL.settle) {
          trial.sum += gapMs;
          trial.n += 1;
        }
        if (trial.t < TRIAL.settle + TRIAL.span) return false;
        const now = trial.sum / trial.n;
        if (now < trial.gap * TRIAL.gain) {
          trial = null; // it helped: carry on from here
          g.ema = now;
        } else if (trial.steps < TRIAL.steps && g.level < levels - 1) {
          Object.assign(trial, { steps: trial.steps + 1, t: 0, sum: 0, n: 0 });
          g.level += 1;
          g.ema = budget;
          return true;
        } else if (now <= SLOWEST_CAP) {
          g.level = trial.from;
          g.cap = Math.max(now, trial.gap);
          trial = null;
          g.ema = g.cap;
          g.slowFor = g.calmFor = 0;
          return true;
        } else {
          trial = null;
          g.ema = now;
        }
      }
      g.slowFor = g.ema > budget * 1.2 ? g.slowFor + gapMs : 0;
      if (live === null) g.calmFor = g.ema < budget * 1.08 ? g.calmFor + gapMs : 0;
      else if (g.slowFor > 200) g.calmFor = 0;
      else if (g.ema < budget * 1.08) g.calmFor += live ? gapMs : gapMs * 0.15;
      else g.calmFor = Math.max(0, g.calmFor - 4 * gapMs);
      if (g.slowFor > (g.ema > 70 ? 300 : 500) && g.level < levels - 1) {
        if (live === null) {
          if (g.sinceRaise < 4000) g.wait = Math.min(g.wait * 2, 120000);
        } else if (g.sinceRaise < 15000) {
          g.wait = Math.min(Math.max(g.wait, PLAY_WAIT) * 3, 120000);
          g.sinceRaise = Infinity;
        }
        quick = false;
        const far = g.ema > 70;
        if (!far && g.ema <= SLOWEST_CAP * 1.05) trial = { from: g.level, gap: g.ema, steps: 1, t: 0, sum: 0, n: 0 };
        g.level = Math.min(levels - 1, g.level + (far ? 2 : 1));
        g.slowFor = 0;
        g.calmFor = 0;
        g.ema = budget;
        return true;
      }
      const patience = live === null ? (quick ? RAISE_NEXT : g.wait) : (quick ? RAISE_NEXT * 1.5 : Math.max(g.wait, PLAY_WAIT)) * (live ? 2 : 1);
      if (g.calmFor > patience && g.level > floor) {
        quick = g.wait === RAISE_WAIT;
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
