// Reading a two-finger swipe out of wheel events. No DOM.
//
// A browser hands over the fingers' travel and the glide the system adds
// after they lift as one stream, with nothing to tell them apart. Left whole,
// that glide carries the head well past where it was aimed. Here a smooth,
// steady slowing after a quick push is taken for the glide and shortened,
// and anything else the player does stops it.

export const SWIPE = Object.freeze({
  gap: 160, // ms of quiet that end a swipe
  start: 8, // pixels before its direction is judged
  across: 1.3, // how much more across than down it must run
  sweep: 3.2, // radians for a swipe as long as the picture is wide
  narrow: 1000, // the picture widths that scale is held between
  wide: 1800,
  line: 32, // pixels to a line, for wheels that count in lines
  most: 320, // pixels one event may carry
  notch: 60, // a first event this large, and level, is a wheel's notch
  notchTurn: 0.16, // radians one notch turns at most
  quick: 7, // pixels a frame a push must reach before it can glide
  fast: 24, // pixels a frame beyond which extra speed counts for less
  settle: 4, // slowing frames in a row that mark the glide
  glide: 0.5, // share of the glide kept at its start
  fade: 90, // ms over which that share dies away
  carry: 0.18, // radians one glide may add at most
  again: 1.6, // how much faster than the glide a fresh push must be
  holds: 100, // ms a supposed glide may hold its pace before it is the fingers' again
  crawl: 120, // ms of each of the two stretches compared at a slower pace
  crawlHolds: 0.92, // share of the earlier stretch's pace the later must keep
  crawlLeast: 1.2, // pixels a frame below which that can't be told
  crawlPixels: 12, // pixels the later stretch must hold
  crawlFades: 0.75, // a held crawl that falls below this share is a glide after all
});

const FRAME = 1000 / 60;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// Radians a pixel, for a picture `width` pixels across.
export const swipeRate = (width, gain = 1) => (SWIPE.sweep / clamp(width || 1440, SWIPE.narrow, SWIPE.wide)) * gain;

// An event's travel in pixels, and whether it came in lines or pages.
export function wheelPixels(dx, dy, mode = 0, width = 1440) {
  const k = mode === 1 ? SWIPE.line : mode === 2 ? width * 0.5 : 1;
  return { dx: (Number(dx) || 0) * k, dy: (Number(dy) || 0) * k, stepped: mode === 1 || mode === 2 };
}

export function createSwipe() {
  return { at: -Infinity, axis: "", sx: 0, sy: 0, way: 0, peak: 0, low: 0, trail: [], speed: 0, coast: false, coastAt: 0, carried: 0, spent: false, stepped: false, lines: false, first: 0, every: FRAME, rise: 0, count: 0, bin: 0, binned: 0, mark: 0, markAt: 0, told: false, apart: false, seen: [], held: 0 };
}

function freshPush(g, way) {
  Object.assign(g, { way, peak: 0, low: 0, trail: [], speed: 0, coast: false, coastAt: 0, carried: 0, spent: false, rise: 0, bin: 0, binned: 0, mark: 0, markAt: 0, told: false, seen: [], held: 0 });
}

export function endSwipe(g) {
  Object.assign(g, { at: -Infinity, axis: "", sx: 0, sy: 0, spent: false, coast: false, stepped: false, lines: false, trail: [], every: FRAME, count: 0, apart: false });
}

export const swiping = (g, at) => at - g.at <= SWIPE.gap && at >= g.at;

// Whatever is left of this swipe does nothing. A fresh push counts again.
export function brakeSwipe(g) {
  if (g.axis === "x" && !g.stepped) {
    g.spent = true;
    g.low = g.speed || Infinity;
    g.rise = 0;
  }
}

const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;

// Whether the last few events slowed the way a glide does: each a little
// slower than the one before, none by a sudden stop, and still slowing.
function slowing(trail, n) {
  if (trail.length <= n + 1) return false;
  // (Averaged in pairs, since small steps come in whole pixels.)
  const raw = trail.slice(-n - 2);
  const t = raw.slice(1).map((v, i) => (v + raw[i]) / 2);
  let fell = 0;
  for (let i = 1; i <= n; i++) {
    const r = t[i] / t[i - 1];
    if (r > 1.1 || r < 0.55) return false;
    if (t[i] < t[i - 1]) fell++;
  }
  const mid = t[n >> 1];
  return fell >= Math.ceil(n * 0.6) && t[n] <= t[0] * 0.85 && mid < t[0] && t[n] < mid;
}

// The same over a longer stretch, in thirds, for a gentle or uneven glide.
function easing(trail, n) {
  const k = Math.max(3, n - 1);
  if (trail.length < k * 3) return false;
  const a = mean(trail.slice(-3 * k, -2 * k));
  const b = mean(trail.slice(-2 * k, -k));
  const c = mean(trail.slice(-k));
  return b < a * 0.95 && c < b * 0.95 && b > a * 0.5 && c > b * 0.5 && c < a * 0.84;
}

// The pace in pixels a frame over the stretch of events that ends at `n`,
// and where that stretch began. Stretches run from event to event, since
// slow fingers send only a pixel now and then.
function stretch(seen, n) {
  let sum = 0;
  let i = n;
  while (i > 0 && seen[n][0] - seen[i][0] < SWIPE.crawl) sum += seen[i--][1];
  const span = seen[n][0] - seen[i][0];
  return span < SWIPE.crawl ? null : { pace: (sum * FRAME) / span, sum, from: i };
}

// The pace a slow supposed glide has been holding, or 0 while it still slows.
function heldSlowly(seen) {
  const late = stretch(seen, seen.length - 1);
  if (!late || late.sum < SWIPE.crawlPixels || late.pace < SWIPE.crawlLeast || late.pace >= SWIPE.quick * 1.3) return 0;
  const early = stretch(seen, late.from);
  return early && late.pace > early.pace * SWIPE.crawlHolds ? late.pace : 0;
}

// One wheel event at `at` ms. `opts`: width of the picture, gain, `stepped`
// for a wheel counting lines, `momentum` where the browser says so itself.
// Returns { turn, fresh, stepped }: radians to the right (negative left),
// whether this event began a new swipe, and whether it should be eased in.
export function feedSwipe(g, dx, dy, at, { width = 1440, gain = 1, stepped = false, momentum = false } = {}) {
  const out = { turn: 0, fresh: false, stepped: false };
  if (!dx && !dy) return out;
  const gap = at - g.at;
  if (!(gap >= 0 && gap <= SWIPE.gap)) {
    endSwipe(g);
    freshPush(g, 0);
    g.lines = stepped;
    g.stepped = stepped || (!dy && Math.abs(dx) >= SWIPE.notch && Number.isInteger(dx));
    g.first = dx;
    out.fresh = true;
  } else if (g.stepped && !g.lines && !stepped && gap < 40 && (dx !== g.first || dy)) {
    // Close behind and uneven: a hard flick on a trackpad after all.
    g.stepped = false;
    g.way = Math.sign(dx) || Math.sign(g.first);
  }
  g.at = at;
  // How often this swipe's events come, taken slowly so one late or
  // bunched event doesn't read as a change of speed.
  // An event that comes two frames late usually carries both.
  const spans = !out.fresh && g.count >= 3 && gap > g.every * 1.6 && gap < g.every * 3.5 ? Math.round(gap / g.every) : 1;
  if (!out.fresh && spans === 1 && (gap > 0 || g.apart)) g.every = Math.max(5, g.every + (clamp(gap, 0, 50) - g.every) * (g.count++ < 3 ? 0.5 : 0.15));
  g.apart = gap > 0;
  const rate = swipeRate(width, gain);

  if (g.stepped || stepped) {
    g.stepped = true;
    if (!g.axis) g.axis = Math.abs(dx) > Math.abs(dy) * SWIPE.across ? "x" : "y";
    if (g.axis !== "x" || !dx) return out;
    out.stepped = true;
    out.turn = clamp(dx * rate, -SWIPE.notchTurn * gain, SWIPE.notchTurn * gain);
    return out;
  }

  dx = clamp(dx, -SWIPE.most, SWIPE.most);
  let owed = 0;
  if (!g.axis) {
    g.sx += dx;
    g.sy += dy;
    const ax = Math.abs(g.sx);
    const ay = Math.abs(g.sy);
    if (ax + ay < SWIPE.start) return out;
    g.axis = ax > ay * SWIPE.across ? "x" : "y";
    g.way = Math.sign(g.sx);
    g.sx = g.sy = 0;
    if (g.axis !== "x") return out;
    // The pixels it took to judge are owed, less a few so it starts gently.
    if (Math.sign(dx) !== g.way) dx = g.way;
    owed = Math.max(0, ax - SWIPE.start / 2 - Math.abs(dx));
  } else if (g.axis === "y") {
    // A swipe that set off downward and then ran clearly across.
    g.sx = Math.abs(dx) > Math.abs(dy) * 2 ? g.sx + dx : 0;
    if (Math.abs(g.sx) < SWIPE.start * 5) return out;
    g.axis = "x";
    g.sx = 0;
    freshPush(g, Math.sign(dx));
  }
  if (!dx) return out;

  const way = Math.sign(dx);
  const mag = Math.abs(dx);
  if (way !== g.way) {
    if (mag < 2 && (g.coast || g.spent)) return out;
    freshPush(g, way);
  }
  // Events coming faster than 60 a second are read in pairs.
  const group = g.every < 11 ? 2 : 1;
  g.bin += mag;
  g.binned++;
  let speed = 0;
  if (g.binned >= group) {
    speed = (g.bin * FRAME) / (g.every * (g.binned + spans - 1));
    g.bin = g.binned = 0;
  }

  if (speed && (g.coast || g.spent) && !momentum) {
    // Two quicker events running are a fresh push; one may be two run together.
    if (speed > g.low * SWIPE.again + 3) {
      g.rise += 1;
      if (g.rise >= 2) {
        freshPush(g, way);
        owed = mag;
      }
    } else {
      g.rise = 0;
      g.low = Math.min(g.low, speed);
    }
  }
  if (speed && g.coast && !g.spent && !g.told && !momentum && at - g.markAt >= SWIPE.holds) {
    // A glide only ever slows. One that holds its pace was the fingers.
    const pace = mean([speed, ...g.trail.slice(-3)]);
    if (pace > g.mark * 0.93 && pace >= SWIPE.quick) freshPush(g, way);
    else {
      g.mark = pace;
      g.markAt = at;
    }
  }
  // Fingers that swept across and now fine-tune get the head back.
  let back = false;
  if ((g.coast || g.held) && !g.spent && !g.told && !momentum) {
    g.seen.push([at, mag]);
    if (g.seen.length > 80) g.seen.shift();
    if (g.coast) {
      const held = heldSlowly(g.seen);
      if (held) {
        freshPush(g, way);
        g.held = held;
      }
    } else {
      const now = stretch(g.seen, g.seen.length - 1);
      if (now && now.pace < g.held * SWIPE.crawlFades) back = true;
      else if (now && now.pace > g.held) g.held += (now.pace - g.held) * 0.2;
    }
  }
  if (speed) {
    g.speed = g.speed ? g.speed * 0.3 + speed * 0.7 : speed;
    g.peak = Math.max(g.peak, g.speed);
    g.trail.push(speed);
    if (g.trail.length > 16) g.trail.shift();
  }

  const n = clamp(Math.round((SWIPE.settle * FRAME) / (g.every * group)), 3, 6);
  if (!g.coast && (momentum || back || (speed && g.peak >= SWIPE.quick && (slowing(g.trail, n) || easing(g.trail, n))))) {
    g.coast = true;
    g.held = 0;
    g.seen = [];
    g.coastAt = at;
    g.told = momentum;
    g.mark = g.trail.length ? mean(g.trail.slice(-4)) : g.speed;
    g.markAt = at;
    g.low = Math.min(speed || g.speed || Infinity, g.spent ? g.low : Infinity);
    g.carried = 0;
    g.rise = 0;
  }
  if (g.spent) return out;

  // A hard flick is reined in, so one swipe can't fling the head across.
  const over = g.speed > SWIPE.fast ? (SWIPE.fast + (g.speed - SWIPE.fast) * 0.5) / g.speed : 1;
  let turn = (mag + owed) * over * rate;
  if (g.coast) {
    const share = SWIPE.glide * Math.exp(-(at - g.coastAt) / SWIPE.fade);
    turn = Math.min(turn * share, Math.max(0, SWIPE.carry * gain - g.carried));
    g.carried += turn;
  }
  out.turn = way * turn;
  return out;
}
