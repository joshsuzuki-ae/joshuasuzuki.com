// The whole-yard grid players line up on. A spot is dx yards right of the ball
// and dy yards from the line of scrimmage, both whole numbers; dy 0 is on the line.
export const MIN_DX = -25;
export const MAX_DX = 25;
export const MIN_DY = -11;
export const MAX_DY = 2;

// A pointer resting between two spots keeps the one it has until the next is
// closer by this much, so the player does not chatter back and forth.
const STICK = 0.08;
const SEARCH = 5;
const COLS = MAX_DX - MIN_DX + 1;

const clampDx = (v) => Math.max(MIN_DX, Math.min(MAX_DX, v));
const clampDy = (v) => Math.max(MIN_DY, Math.min(MAX_DY, v));
const spotKey = (dx, dy) => (dy - MIN_DY) * COLS + (dx - MIN_DX);

export function takenSpots(play, exceptId = null) {
  const taken = new Set();
  for (const p of play.players) {
    if (p.id !== exceptId) taken.add(spotKey(clampDx(Math.round(p.align.dx)), clampDy(Math.round(p.align.dy))));
  }
  return taken;
}

export const isOpen = (taken, dx, dy) =>
  dx >= MIN_DX && dx <= MAX_DX && dy >= MIN_DY && dy <= MAX_DY && !taken.has(spotKey(dx, dy));

// The open spot nearest to a point. `held` is the spot the player already has,
// `row` keeps the search to one depth. Returns null only when a row is full.
export function nearestSpot(x, y, taken, { held = null, row = null } = {}) {
  const px = clampDx(x);
  const py = row === null ? clampDy(y) : row;
  const cx = Math.round(px);
  const cy = Math.round(py);
  const reachX = row === null ? SEARCH : COLS;
  const reachY = row === null ? SEARCH : 0;
  let best = null;
  let bestD = Infinity;
  for (let dy = cy - reachY; dy <= cy + reachY; dy++) {
    for (let dx = cx - reachX; dx <= cx + reachX; dx++) {
      if (!isOpen(taken, dx, dy)) continue;
      const d = Math.hypot(dx - px, dy - py);
      if (d < bestD - 1e-9) {
        bestD = d;
        best = { dx, dy };
      }
    }
  }
  if (held && best && isOpen(taken, held.dx, held.dy) && Math.hypot(held.dx - px, held.dy - py) < bestD + STICK) return held;
  return best;
}

// One press of an arrow key: the next open spot in that direction, or null at the edge.
export function stepSpot(from, stepX, stepY, taken) {
  let dx = from.dx + stepX;
  let dy = from.dy + stepY;
  while (dx >= MIN_DX && dx <= MAX_DX && dy >= MIN_DY && dy <= MAX_DY) {
    if (isOpen(taken, dx, dy)) return { dx, dy };
    dx += stepX;
    dy += stepY;
  }
  return null;
}

const round1 = (v) => Math.round(v * 10) / 10;

const motionEnd = (play, id) => (play.presnap || []).find((s) => s.kind === "motion" && s.playerId === id && s.path?.length)?.path.at(-1);
const routeOf = (play, id) => (play.assignments[id]?.role === "route" ? play.assignments[id].route.pts : null);

// Routes a sideline has bent since the page opened: how each looks now, and how
// wide its points were before, so it opens up again when its man comes back.
const MAX_BENT = 500;
const bent = new Map();
const lookOf = (id, dx, pts) => `${id} ${dx}:${pts.map((pt) => `${pt.dx},${pt.dy}`).join(" ")}`;

function bend(look, wide) {
  bent.delete(look);
  bent.set(look, wide);
  if (bent.size > MAX_BENT) bent.delete(bent.keys().next().value);
}

// Where every route begins and where its points are. A route begins where its
// man ends his motion, or on his spot when he has none.
export function routeStarts(play) {
  return play.players.map((p) => {
    const { dx } = motionEnd(play, p.id) || p.align;
    const pts = routeOf(play, p.id);
    if (!pts) return { id: p.id, dx, pts: null, wide: null };
    const now = pts.map((pt) => pt.dx);
    return { id: p.id, dx, pts: now, wide: bent.get(lookOf(p.id, dx, pts)) || now };
  });
}

// Slides each route sideways by as much as its beginning has moved, measured
// from `starts` so that a long drag never bends it against a sideline on the way.
export function carryRoutes(play, starts) {
  for (const start of starts) {
    const pts = routeOf(play, start.id);
    const p = play.players.find((q) => q.id === start.id);
    if (!p || !pts || !start.pts || pts.length !== start.pts.length) continue;
    const { dx } = motionEnd(play, p.id) || p.align;
    const shift = dx - start.dx;
    const wide = shift ? start.wide.map((x) => round1(x + shift)) : start.wide;
    pts.forEach((pt, i) => (pt.dx = shift ? clampDx(wide[i]) : start.pts[i]));
    if (pts.some((pt, i) => pt.dx !== wide[i])) bend(lookOf(p.id, dx, pts), wide);
  }
}

export function placePlayer(play, player, spot, starts = routeStarts(play)) {
  player.align.dx = spot.dx;
  player.align.dy = spot.dy;
  player.align.onLos = spot.dy === 0;
  carryRoutes(play, starts);
}

// Puts a whole play on the grid, for plays drawn before it existed. Their line
// stood 1.3 yards apart, so men beside it are counted in line splits.
export function snapPlay(play) {
  const onGrid = play.players.every((p) => Number.isInteger(p.align.dx) && Number.isInteger(p.align.dy));
  if (onGrid && takenSpots(play).size === play.players.length) {
    for (const p of play.players) p.align.onLos = p.align.dy === 0;
    return play;
  }
  const oldSplits = play.players.some((p) => p.pos === "OL" && Math.abs(Math.abs(p.align.dx) - 1.3) < 0.05);
  const order = [...play.players].sort((a, b) => Math.abs(a.align.dx) - Math.abs(b.align.dx) || b.align.dy - a.align.dy);
  const taken = new Set();
  for (const p of order) {
    const { dx, dy, onLos } = p.align;
    const x = oldSplits && Math.abs(dx) <= 5.3 && dy > -1.5 ? dx / 1.3 : dx;
    const y = onLos && dy > -0.95 && dy <= 0.25 ? 0 : dy < 0 && dy > -1 ? -1 : dy;
    const spot = nearestSpot(x, y, taken) || nearestSpot(x, -2, taken);
    placePlayer(play, p, spot);
    taken.add(spotKey(spot.dx, spot.dy));
  }
  return play;
}

// "16 left, 2 back", the way a coach would say it.
export function describeSpot(dx, dy) {
  const across = dx === 0 ? "over the ball" : `${Math.abs(dx)} ${dx < 0 ? "left" : "right"}`;
  const depth = dy === 0 ? "on the line" : dy > 0 ? `${dy} past the line` : `${-dy} back`;
  return `${across}, ${depth}`;
}
