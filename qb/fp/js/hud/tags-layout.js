// Where the tags over players go, frame after frame. No DOM here, so it runs
// under Node.
//
// Every tag has a home just over its man's helmet. Tags take their places in
// the order they came into view (at first the order given, the read order),
// whoever the quarterback is looking at, so one arriving never shoves those
// already there. When two are about to meet and the one with precedence is
// the higher, it gives way, so the stack keeps the order the men had. A tag
// whose home is taken steps out of the way in one direction and remembers
// it: it keeps stepping that way for as long as that works, and comes home
// only once home has been clearly free for a moment, or at once when nothing
// is left anywhere near. What is drawn eases
// toward that place at a capped speed, as an offset from home, so a tag
// still moves with the picture exactly.
//
// Under a thumb the chips also glide to and from the edges. There a chip
// avoids any place it would have to cross another to reach, and bends around
// one that is in its way.

export const LAYOUT = Object.freeze({
  gap: 6, // between two tags
  pad: 8, // between a tag and a piece of the HUD
  slack: 10, // how much clearer home must be before a tag returns to it
  dwell: 0.22, // seconds a better place must stay better
  settle: 0.35, // seconds after a move before a tag moves again by choice
  ease: 0.075, // seconds to cover about two thirds of the way
  speed: 420, // most pixels a second a tag's offset changes
  creep: 40, // least pixels a second, so it arrives
  hurry: 600, // most pixels a second while it still covers another
  slide: 780, // most pixels a second on the way to or from an edge
  cut: 0.25, // a frame this late starts over in place
  ahead: 0.2,  // seconds of approach a tag makes room for
  lower: 3, // how much lower a tag must be to take precedence
  cross: 100, // what climbing past another tag costs
  through: 200, // what gliding through another chip costs
  detour: 0.4, // seconds a chip spends bending around others in one move
});

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

// Ways out: [dx, dy] the push, [lx, ly] a shift across it in tag widths and
// heights, what a pixel that way costs and what taking it costs.
const WAYS = [
  { dx: 0, dy: 0, lx: 0, ly: 0, k: 1, c: 0 },
  { dx: 0, dy: -1, lx: 0, ly: 0, k: 1, c: 0 },
  { dx: -1, dy: 0, lx: 0, ly: 0, k: 1.2, c: 6 },
  { dx: 1, dy: 0, lx: 0, ly: 0, k: 1.2, c: 6 },
  { dx: 0, dy: 1, lx: 0, ly: 0, k: 2.2, c: 24 },
  { dx: 0, dy: -1, lx: -0.6, ly: 0, k: 1.1, c: 10 },
  { dx: 0, dy: -1, lx: 0.6, ly: 0, k: 1.1, c: 10 },
  { dx: -1, dy: 0, lx: 0, ly: -1.1, k: 1.2, c: 14 },
  { dx: 1, dy: 0, lx: 0, ly: -1.1, k: 1.2, c: 14 },
  { dx: 0, dy: 1, lx: -0.6, ly: 0, k: 2.2, c: 30 },
  { dx: 0, dy: 1, lx: 0.6, ly: 0, k: 2.2, c: 30 },
  { dx: -1, dy: 0, lx: 0, ly: 1.1, k: 2.2, c: 34 },
  { dx: 1, dy: 0, lx: 0, ly: 1.1, k: 2.2, c: 34 },
];
const FREE = -1; // found by a search of the whole picture
const HUD = 0;
const COL = 1;
const TAG = 2;

export function createTagLayout(options = {}) {
  const o = { ...LAYOUT, ...options };
  return { o, tags: new Map(), taken: [], n: 0, hud: 0, frame: 0, time: 0, cols: { l: [], r: [] }, at: { x: 0, y: 0, by: 0 }, cost: 0, order: [], seq: 0, k: 1, sticky: false, inner: { left: 0, top: 0, right: 0, bottom: 0 } };
}

export function resetTagLayout(L) {
  L.tags.clear();
  L.n = 0;
}

function take(L, l, t, r, b, kind, T = null) {
  let q = L.taken[L.n];
  if (!q) q = L.taken[L.n] = { l: 0, t: 0, r: 0, b: 0, kind: 0, T: null };
  q.l = l;
  q.t = t;
  q.r = r;
  q.b = b;
  q.kind = kind;
  q.T = T;
  L.n++;
}

// The first taken rect a box centered at x, y touches, grown by mx, my.
function hit(L, x, y, hw, hh, mx, my, from = 0) {
  const l = x - hw - mx + 0.01;
  const r = x + hw + mx - 0.01;
  const t = y - hh - my + 0.01;
  const b = y + hh + my - 0.01;
  for (let i = from; i < L.n; i++) {
    const q = L.taken[i];
    if (l < q.r && r > q.l && t < q.b && b > q.t) return q;
  }
  return null;
}

const REACH = 2.5; // half widths ahead a tag looks at most

// How far across a push a tag makes room early: more for what closes in fast.
function lead(L, T, q, vertical) {
  const o = L.o;
  const rv = q.T ? (vertical ? T.vx - q.T.vx : T.vy - q.T.vy) : vertical ? T.vx : T.vy;
  const toward = vertical ? ((q.l + q.r) / 2 - T.hx) * rv : ((q.t + q.b) / 2 - T.hy) * rv;
  return toward > 0 ? Math.min((vertical ? T.hw : T.hh) * REACH, Math.abs(rv) * o.ahead) : 0;
}

// Follow one way out from home. Leaves the place in L.at.
function follow(L, T, way, box, stick, early) {
  const W = WAYS[way];
  const { hw, hh } = T;
  let x = clamp(T.hx + W.lx * hw * 2, box.left + hw, box.right - hw);
  let y = clamp(T.hy + W.ly * hh * 2, box.top + hh, box.bottom - hh);
  L.at.by = -1;
  for (let pass = 0; pass <= L.n; pass++) {
    let moved = false;
    for (let i = 0; i < L.n; i++) {
      const q = L.taken[i];
      let m = stick;
      if (early && W.dy) m = Math.max(m, lead(L, T, q, true));
      const mx = W.dx ? 0 : m;
      const my = W.dy ? 0 : m;
      if (x - hw - mx + 0.01 < q.r && x + hw + mx - 0.01 > q.l && y - hh - my + 0.01 < q.b && y + hh + my - 0.01 > q.t) {
        if (L.at.by < 0 || q.kind === TAG) L.at.by = q.kind;
        if (!way) return false;
        if (W.dx < 0) x = q.l - hw;
        else if (W.dx > 0) x = q.r + hw;
        else if (W.dy < 0) y = q.t - hh;
        else y = q.b + hh;
        if (x < box.left + hw - 0.01 || x > box.right - hw + 0.01 || y < box.top + hh - 0.01 || y > box.bottom - hh + 0.01) return false;
        moved = true;
      }
    }
    if (!moved) {
      L.at.x = x;
      L.at.y = y;
      return true;
    }
  }
  return false;
}

// How many tags nearby L.at would climb past, top for bottom.
function crossing(L, T) {
  let n = 0;
  for (let i = L.hud; i < L.n; i++) {
    const q = L.taken[i];
    if (q.kind !== TAG && !(L.sticky && q.kind === COL)) continue;
    const qx = (q.l + q.r) / 2;
    const qy = (q.t + q.b) / 2;
    if (Math.abs(qx - L.at.x) > 80 * L.k || Math.abs(qy - L.at.y) > 130 * L.k) continue;
    const was = T.cy - (q.T ? q.T.cy : qy);
    if (Math.abs(was) > 10 * L.k && was * (L.at.y - qy) < 0) n++;
  }
  return n;
}

// Whether the straight way from x0, y0 to x1, y1 passes through a box.
function passes(x0, y0, x1, y1, cx, cy, hw, hh) {
  let t0 = 0;
  let t1 = 1;
  const dx = x1 - x0;
  const dy = y1 - y0;
  if (Math.abs(dx) < 1e-6) {
    if (Math.abs(x0 - cx) >= hw) return false;
  } else {
    const a = (cx - hw - x0) / dx;
    const b = (cx + hw - x0) / dx;
    t0 = Math.max(t0, Math.min(a, b));
    t1 = Math.min(t1, Math.max(a, b));
    if (t0 >= t1) return false;
  }
  if (Math.abs(dy) < 1e-6) return Math.abs(y0 - cy) < hh;
  const a = (cy - hh - y0) / dy;
  const b = (cy + hh - y0) / dy;
  return Math.max(t0, Math.min(a, b)) < Math.min(t1, Math.max(a, b));
}

// How many other chips T would glide through on its way to x, y. Brushing
// past one doesn't count, nor does leaving one it already covers.
function through(L, T, x, y) {
  const x0 = T.cx;
  const y0 = T.cy;
  if (Math.hypot(x - x0, y - y0) < T.hh) return 0;
  const brush = 20 * L.k;
  let n = 0;
  for (let i = L.hud; i < L.n; i++) {
    const q = L.taken[i];
    if (q.kind !== COL) continue;
    const qx = (q.l + q.r) / 2;
    const qy = (q.t + q.b) / 2;
    const hw = (q.r - q.l) / 2 + T.hw - brush;
    const hh = (q.b - q.t) / 2 + T.hh - brush;
    if (Math.abs(x0 - qx) < hw && Math.abs(y0 - qy) < hh) continue;
    if (passes(x0, y0, x, y, qx, qy, hw, hh)) n++;
  }
  // Those in view, whether or not they have taken their places yet.
  for (let i = 0; i < L.order.length; i++) {
    const U = L.order[i];
    if (U === T || U.side || U.fresh) continue;
    const hw = U.hw + T.hw - brush;
    const hh = U.hh + T.hh - brush;
    if (Math.abs(x0 - U.cx) < hw && Math.abs(y0 - U.cy) < hh) continue;
    if (passes(x0, y0, x, y, U.cx, U.cy, hw, hh)) n++;
  }
  return n;
}

function costOf(L, T, way, early = false) {
  const W = WAYS[way];
  const dx = L.at.x - T.hx;
  const dy = L.at.y - T.hy;
  let d = Math.hypot(dx, dy);
  // A step taken early is judged by where it will end up.
  if (early && W.dy && L.at.by === TAG) d = Math.max(d, T.hh * 1.6);
  // Men run across the picture: stepping aside from one only puts off
  // stepping over him.
  if (W.dx && L.at.by === TAG) d = Math.max(d, T.hw * 2) + T.hw * 2;
  let c = d * W.k + W.c * L.k;
  if (T.placed || (T.wasSide && !T.fresh && T.slides)) c += crossing(L, T) * L.o.cross * L.k;
  if (L.sticky && !T.fresh) c += through(L, T, L.at.x, L.at.y) * L.o.through * L.k;
  const px = T.kx;
  const py = T.ky;
  if (T.placed && T.way) {
    if (px * dx < 0 && Math.abs(px) > 4) c += 24 * L.k;
    if (py * dy < 0 && Math.abs(py) > 4) c += 30 * L.k;
  }
  return c;
}

// The nearest free place anywhere, on a coarse grid.
function search(L, T, box, from) {
  const { hw, hh } = T;
  const sx = Math.max(8, hw * 0.5);
  const sy = Math.max(6, hh * 0.5);
  let best = Infinity;
  L.at.x = T.hx;
  L.at.y = T.hy;
  for (let y = box.top + hh; y <= box.bottom - hh + 0.01; y += sy) {
    if (Math.abs(y - T.hy) >= best) continue;
    for (let x = box.left + hw; x <= box.right - hw + 0.01; x += sx) {
      const d = Math.hypot(x - T.hx, y - T.hy);
      if (d < best && !hit(L, x, y, hw, hh, 0, 0, from)) {
        best = d;
        L.at.x = x;
        L.at.y = y;
      }
    }
  }
  return best < Infinity;
}

function choose(L, T, box, skip, early) {
  let best = Infinity;
  let pick = -2;
  let bx = 0;
  let by = 0;
  for (let w = 1; w < WAYS.length; w++) {
    // The slanted ways are for when the straight ones fail or go far.
    if (w === 5 && best < T.hh * 5) break;
    if (w === skip || !follow(L, T, w, box, 0, early)) continue;
    if (early && L.at.by < 0) continue;
    const c = costOf(L, T, w, early);
    if (c < best) {
      best = c;
      pick = w;
      bx = L.at.x;
      by = L.at.y;
    }
  }
  L.at.x = bx;
  L.at.y = by;
  L.cost = best;
  return pick;
}

function settleOn(L, T, way, x, y) {
  if (way !== T.way) {
    T.way = way;
    T.since = L.time;
  }
  T.gx = x;
  T.gy = y;
  T.want = 0;
}

// Whether anything is at home or about to be.
function crowded(L, T) {
  for (let i = 0; i < L.n; i++) {
    const q = L.taken[i];
    const gx = Math.max(q.l - (T.hx + T.hw), T.hx - T.hw - q.r);
    const gy = Math.max(q.t - (T.hy + T.hh), T.hy - T.hh - q.b);
    if (gx < -0.01 && gy < -0.01) return true;
    if (gy < -0.01 && gx < T.hw * REACH && gx < lead(L, T, q, true)) return true;
  }
  return false;
}

function placeOne(L, T, box, dt, fresh) {
  const o = L.o;
  const slack = o.slack * L.k;
  if (!fresh && T.way !== 0) {
    let ok;
    let now = 0;
    if (T.way === FREE) {
      L.at.x = clamp(T.fx, box.left + T.hw, box.right - T.hw);
      L.at.y = clamp(T.fy, box.top + T.hh, box.bottom - T.hh);
      ok = !hit(L, L.at.x, L.at.y, T.hw, T.hh, 0, 0, T.loose ? L.hud : 0);
      now = Math.hypot(L.at.x - T.hx, L.at.y - T.hy) * 1.3 + 20;
    } else {
      ok = follow(L, T, T.way, box, slack, true);
      // The extra room may not fit where the plain way does.
      if (!ok) ok = follow(L, T, T.way, box, 0, false);
      // With nothing left in the way it forgets which way it went, or the
      // next thing to come would push it the same way.
      if (ok && L.at.by < 0 && !T.hold && !crowded(L, T)) {
        settleOn(L, T, 0, T.hx, T.hy);
        return;
      }
      if (ok) now = costOf(L, T, T.way);
      // When that way suddenly leads much further off, look again at once.
      if (ok && L.sticky && !T.hold && Math.hypot(L.at.x - T.hx - T.kx, L.at.y - T.hy - T.ky) > T.hh * 2.5 && Math.hypot(L.at.x - T.hx, L.at.y - T.hy) > Math.hypot(T.kx, T.ky)) {
        const x = L.at.x;
        const y = L.at.y;
        const w = choose(L, T, box, T.way, true);
        if (w > 0 && L.cost < now * 0.6 && now - L.cost > 24 * L.k) {
          settleOn(L, T, w, L.at.x, L.at.y);
          return;
        }
        L.at.x = x;
        L.at.y = y;
      }
    }
    if (ok) {
      const x = L.at.x;
      const y = L.at.y;
      let better = -2;
      let bx = 0;
      let by = 0;
      if (!T.hold) {
        if (!hit(L, T.hx, T.hy, T.hw, T.hh, slack, slack) && !crowded(L, T)) {
          better = 0;
          bx = T.hx;
          by = T.hy;
        } else if (now > T.hh * 4 && L.time - T.since > o.settle) {
          const w = choose(L, T, box, T.way, true);
          if (w > 0 && L.cost < now * 0.6 && now - L.cost > 24 * L.k) {
            better = w;
            bx = L.at.x;
            by = L.at.y;
          }
        }
      }
      if (better >= 0) {
        T.want += dt;
        if (T.want >= o.dwell) {
          T.loose = false;
          settleOn(L, T, better, bx, by);
          return;
        }
      } else T.want = 0;
      T.gx = x;
      T.gy = y;
      return;
    }
  }
  if (!crowded(L, T) || (fresh && !hit(L, T.hx, T.hy, T.hw, T.hh, 0, 0))) {
    T.loose = false;
    settleOn(L, T, 0, T.hx, T.hy);
    return;
  }
  T.loose = false;
  let w = choose(L, T, box, -1, !fresh);
  if (w < 0 && !fresh) {
    if (!hit(L, T.hx, T.hy, T.hw, T.hh, 0, 0)) {
      settleOn(L, T, 0, T.hx, T.hy);
      return;
    }
    w = choose(L, T, box, -1, false);
  }
  if (w < 0) {
    w = FREE;
    if (!search(L, T, box, 0)) {
      // Nowhere clear of the HUD: keep clear of the other tags at least.
      T.loose = true;
      search(L, T, box, L.hud);
    }
    T.fx = L.at.x;
    T.fy = L.at.y;
  }
  settleOn(L, T, w, L.at.x, L.at.y);
}

const nearer = (a, b) => a.near - b.near;
const earlier = (a, b) => a.seq - b.seq;
// Chips leaving a column together take their places from the lowest up, as
// they were drawn, so they don't cross on the way in.
const lowestFirst = (a, b) => (a.enters && b.enters ? b.cy - a.cy || a.seq - b.seq : a.seq - b.seq);

// The men past one edge, in a column down it in the order given. The column
// starts at `level` and slides as one to the nearest stretch the HUD leaves.
// A sticky column above `level` fills upward, the nearest man lowest.
function placeColumn(L, list, side, box, level, extra, sticky, above, rows) {
  const n = list.length;
  if (!n) return;
  let hw = 0;
  let hh = 0;
  for (const T of list) {
    if (T.hw > hw) hw = T.hw;
    if (T.hh > hh) hh = T.hh;
  }
  const x = side < 0 ? box.left + hw : box.right - hw;
  const top = box.top + hh;
  const bottom = Math.max(top, box.bottom - hh);
  const ch = hh + extra;
  const pitch = ch * 2;
  const put = (T, y) => {
    T.gx = side < 0 ? box.left + T.hw : box.right - T.hw;
    T.gy = T.ey = y;
    take(L, x - hw, y - ch, x + hw, y + ch, COL);
  };
  const want = clamp(above ? level - (n - 1) * pitch : level, top, Math.max(top, bottom - (n - 1) * pitch));
  if (rows > 0) {
    // Every man has a row of his own, counted up from the bottom, so nobody
    // moves when another comes or goes.
    const all = (rows - 1) * pitch;
    const y0 = clamp(above ? level - all : level, top, Math.max(top, bottom - all));
    const fits = (y) => y >= top - 0.01 && y + all <= bottom + 0.01 && !hit(L, x, y + all / 2, hw, ch + all / 2, 0, 0);
    let at = fits(y0) ? y0 : null;
    if (at === null) {
      let bd = Infinity;
      for (let i = 0; i < L.n; i++) {
        const q = L.taken[i];
        for (let s = 0; s < 2; s++) {
          const y = s ? q.t - ch - all : q.b + ch;
          if (Math.abs(y - y0) < bd && fits(y)) {
            bd = Math.abs(y - y0);
            at = y;
          }
        }
      }
    }
    if (at !== null) {
      for (const T of list) put(T, at + (rows - 1 - Math.min(rows - 1, T.row)) * pitch);
      return;
    }
  }
  const upward = sticky && above;
  if (sticky) {
    // Under a thumb a chip that is there stays there; one arriving takes the
    // free place nearest where it left the picture.
    if (upward) list.sort(nearer);
    const base = L.n;
    let ok = true;
    for (const T of list) {
      T.kept = !T.fresh && T.wasSide === side && T.ey >= top - 0.01 && T.ey <= bottom + 0.01 && !hit(L, x, T.ey, hw, ch, 0, 0);
      if (T.kept) put(T, T.ey);
    }
    let next = upward ? clamp(level, top, bottom) : want;
    for (const T of list) {
      if (T.kept) continue;
      // Arriving later it takes the nearest free place to where it left,
      // no more than a row below the column's foot, and on the side of the
      // others it was already on.
      const from = T.fresh ? next : above ? Math.min(T.cy, level + pitch) : T.cy;
      const y = freeInColumn(L, x, clamp(from, top, bottom), hw, ch, top, bottom, above, T.fresh ? NaN : T.cy);
      if (y === null) {
        ok = false;
        break;
      }
      put(T, y);
      next = upward ? y - pitch : y + pitch;
    }
    if (ok) return;
    L.n = base;
  }
  const span = (n - 1) * pitch;
  const fits = (y0) => y0 >= top - 0.01 && y0 + span <= bottom + 0.01 && !hit(L, x, y0 + span / 2, hw, ch + span / 2, 0, 0);
  let start = null;
  if (fits(want)) start = want;
  else {
    let bd = Infinity;
    for (let i = 0; i < L.n; i++) {
      const q = L.taken[i];
      for (let s = 0; s < 2; s++) {
        const y0 = s ? q.t - ch - span : q.b + ch;
        const d = Math.abs(y0 - want);
        if (d < bd && fits(y0)) {
          bd = d;
          start = y0;
        }
      }
    }
  }
  if (start !== null) {
    for (let i = 0; i < n; i++) put(list[i], start + (upward ? n - 1 - i : i) * pitch);
    return;
  }
  // No one stretch holds them all: one after another around what is there.
  let y = top;
  for (const T of list) {
    let f = freeInColumn(L, x, clamp(y, top, bottom), hw, ch, top, bottom);
    if (f === null) f = clamp(y, top, bottom);
    put(T, f);
    y = f + pitch;
  }
}

// What it costs a chip coming from height `was` to climb past the chips in
// the column on its way to y.
function pastColumn(L, x, was, y, hw) {
  let c = 0;
  for (let i = L.hud; i < L.n; i++) {
    const q = L.taken[i];
    if (q.kind !== COL || x + hw <= q.l || x - hw >= q.r) continue;
    const qy = (q.t + q.b) / 2;
    if ((qy - was) * (qy - y) < 0) c += L.o.through * L.k;
  }
  return c;
}

function freeInColumn(L, x, want, hw, hh, top, bottom, up = false, was = NaN) {
  const comes = !Number.isNaN(was);
  let best = null;
  let bd = Infinity;
  if (!hit(L, x, want, hw, hh, 0, 0)) {
    bd = comes ? pastColumn(L, x, was, want, hw) : 0;
    if (!bd) return want;
    best = want;
  }
  for (let i = 0; i < L.n; i++) {
    const q = L.taken[i];
    if (x + hw <= q.l || x - hw >= q.r) continue;
    for (let s = 0; s < 2; s++) {
      const y = s ? q.t - hh : q.b + hh;
      if (y < top - 0.01 || y > bottom + 0.01) continue;
      const d = Math.abs(y - want) * (up && y > want ? 2 : 1) + (s ? 0.5 : 0) + (comes ? pastColumn(L, x, was, y, hw) : 0);
      if (d < bd && !hit(L, x, y, hw, hh, 0, 0)) {
        bd = d;
        best = y;
      }
    }
  }
  return best;
}

function tagFor(L, id) {
  let T = L.tags.get(id);
  if (!T) {
    T = { id, hw: 0, hh: 0, hx: 0, hy: 0, gx: 0, gy: 0, kx: 0, ky: 0, ox: 0, oy: 0, cx: 0, cy: 0, fx: 0, fy: 0, ey: 0, way: 0, since: 0, want: 0, side: 0, wasSide: 0, placed: false, seen: -9, hold: false, loose: false, kept: false, fresh: true, vx: 0, vy: 0, row: 0, near: 0, seq: 0, it: null, slides: true, sliding: false, from: 0, slid: 0, enters: false, bent: 0, turn: 0, bx: 0, by: 0 };
    L.tags.set(id, T);
  }
  return T;
}

const resting = (T) => !T.side && !T.fresh && !T.wasSide && T.way === 0 && !T.hold;

// Put the tags in view in the order they take their places.
function rank(L, items) {
  const order = L.order;
  order.length = 0;
  const first = L.seq;
  let enter = 0;
  for (let i = 0; i < items.length; i++) {
    const T = L.tags.get(items[i].id);
    T.enters = L.sticky && !T.side && !T.fresh && !!T.wasSide;
    if (T.enters) enter++;
    if (!T.side && (T.fresh || T.wasSide)) T.seq = ++L.seq;
    order.push(T);
  }
  if (enter > 1 && enter === L.seq - first) {
    order.sort(lowestFirst);
    let seq = first;
    for (let i = 0; i < order.length; i++) if (order[i].enters) order[i].seq = ++seq;
  } else order.sort(earlier);
  const lower = L.o.lower * L.k;
  for (let j = 1; j < order.length; j++) {
    const U = order[j];
    if (!resting(U)) continue;
    for (let i = 0; i < j; i++) {
      const A = order[i];
      if (!resting(A) || U.hy - A.hy <= lower) continue;
      if (Math.abs(A.hx - U.hx) >= A.hw + U.hw + Math.max(A.hw * 1.6, 60 * L.k) || U.hy - A.hy >= A.hh + U.hh) continue;
      // U steps in ahead of A; those in between shift down one.
      let seq = U.seq;
      for (let n = j; n > i; n--) {
        const M = order[n - 1];
        order[n] = M;
        const was = M.seq;
        M.seq = seq;
        seq = was;
      }
      U.seq = seq;
      order[i] = U;
      break;
    }
  }
  return order;
}

// Whether a tag drawn at x, y covers another or lies under the HUD.
function covers(L, T, x, y) {
  for (let i = T.loose ? L.hud : 0; i < L.n; i++) {
    const q = L.taken[i];
    if (q.T === T) continue;
    const qx = q.T ? q.T.cx : (q.l + q.r) / 2;
    const qy = q.T ? q.T.cy : (q.t + q.b) / 2;
    if (Math.abs(qx - x) < T.hw + (q.r - q.l) / 2 - 2 && Math.abs(qy - y) < T.hh + (q.b - q.t) / 2 - 2) return true;
  }
  return false;
}

// Where across a chip leaving a column must get to pass the chips left in it.
function around(L, T, x, y) {
  const lo = Math.min(y, T.gy) - T.hh;
  const hi = Math.max(y, T.gy) + T.hh;
  let wall = x;
  for (let i = L.hud; i < L.n; i++) {
    const q = L.taken[i];
    if (q.kind !== COL || q.b <= lo + 1 || q.t >= hi - 1 || q.r <= x - T.hw + 1 || q.l >= x + T.hw - 1) continue;
    wall = T.from < 0 ? Math.max(wall, q.r + T.hw) : Math.min(wall, q.l - T.hw);
  }
  return wall;
}

// How deep a chip drawn at x, y sinks into the others or the HUD.
function sunk(L, T, x, y) {
  const give = 8 * L.k;
  let s = 0;
  for (let i = 0; i < L.order.length; i++) {
    const U = L.order[i];
    if (U === T) continue;
    const w = T.hw + U.hw - give - Math.abs(U.cx - x);
    const h = T.hh + U.hh - give - Math.abs(U.cy - y);
    if (w > 0 && h > 0) s += Math.min(w, h);
  }
  if (T.loose) return s;
  for (let i = 0; i < L.hud; i++) {
    const q = L.taken[i];
    const w = Math.min(x + T.hw, q.r) - Math.max(x - T.hw, q.l);
    const h = Math.min(y + T.hh, q.b) - Math.max(y - T.hh, q.t);
    if (w > 0 && h > 0) s += Math.min(w, h);
  }
  return s;
}

// Turns off the straight way, gentlest first: [cos, sin, which side].
const TURNS = [0.6, -0.6, 1.1, -1.1, 1.57, -1.57].map((a) => [Math.cos(a), Math.sin(a), Math.sign(a)]);

function unbend(T) {
  T.bent = T.turn = T.bx = T.by = 0;
}

// When the way ahead runs into another chip, step off to the side of it.
// Once it has set off one way it doesn't double back, so it never shivers.
function bend(L, T, ex, ey, d, by) {
  const x = T.hx + T.ox;
  const y = T.hy + T.oy;
  const ux = ex / d;
  const uy = ey / d;
  const look = 20 * L.k;
  const ahead = Math.min(d, Math.max(by, look));
  const now = sunk(L, T, x, y) + 0.01;
  if (sunk(L, T, x + ux * ahead, y + uy * ahead) <= now) return false;
  const I = L.inner;
  let best = -Infinity;
  let bx = 0;
  let bv = 0;
  let turn = 0;
  for (let i = 0; i < TURNS.length; i++) {
    const c = TURNS[i][0];
    const s = TURNS[i][1];
    const side = TURNS[i][2];
    const vx = ux * c - uy * s;
    const vy = ux * s + uy * c;
    if (T.turn && vx * T.bx + vy * T.by < -0.2) continue;
    const nx = x + vx * by;
    const ny = y + vy * by;
    if (nx < I.left + T.hw - 0.01 || nx > I.right - T.hw + 0.01 || ny < I.top + T.hh - 0.01 || ny > I.bottom - T.hh + 0.01) continue;
    const p = sunk(L, T, x + vx * look, y + vy * look);
    if (p > now) continue;
    const score = c - p - (T.turn && side !== T.turn ? 0.8 : 0);
    if (score > best) {
      best = score;
      bx = vx;
      bv = vy;
      turn = side;
    }
  }
  if (!turn) return false;
  T.turn = turn;
  T.bx = bx;
  T.by = bv;
  T.ox += bx * by;
  T.oy += bv * by;
  return true;
}

// Lay out one frame.
//   items  [{ id, x, y, w, h, lift, side, hold, glide, row, near }] in the
//          order they first take precedence. x, y is the top of the helmet;
//          the tag's bottom rests `lift` above it. side -1 or 1 puts it in
//          that edge's column, in `row` or by how near he is to the view.
//          glide: false lets a tag that changes sides appear in place.
//   box    { left, top, right, bottom } every tag stays inside.
//   avoid  rects { left, top, right, bottom } of the HUD.
//   dt     seconds since the last frame.
//   opts   { level, above, rows, edgeGap, sticky, scale, gap }
// Each item gets cx, cy (its center as drawn) and gx, gy (where it is going).
export function layoutTags(L, items, box, avoid, dt, opts = {}) {
  const o = L.o;
  const k = opts.scale || 1;
  const gap = (opts.gap ?? o.gap) * k;
  const cut = !(dt >= 0) || dt > o.cut;
  const step = cut ? 0 : dt;
  L.time += cut ? 1 : dt;
  L.frame++;
  L.n = 0;
  const area = (box.right - box.left) * (box.bottom - box.top);
  const pad = o.pad * k - gap / 2;
  if (avoid) {
    for (const r of avoid) {
      const a = (r.right - r.left) * (r.bottom - r.top);
      // Something over most of the picture is a backdrop, not a piece to dodge.
      if (!(a > 0) || a > area * 0.6) continue;
      take(L, r.left - pad, r.top - pad, r.right + pad, r.bottom + pad, HUD);
    }
  }
  L.hud = L.n;
  const left = L.cols.l;
  const right = L.cols.r;
  left.length = right.length = 0;
  // Boxes are grown by half the gap, and the bounds with them.
  const g = gap / 2;
  const inner = L.inner;
  L.k = k;
  L.sticky = !!opts.sticky;
  inner.left = box.left - g;
  inner.top = box.top - g;
  inner.right = box.right + g;
  inner.bottom = box.bottom + g;
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const T = tagFor(L, it.id);
    T.fresh = cut || !T.placed || T.seen !== L.frame - 1;
    T.seen = L.frame;
    T.wasSide = T.side;
    T.side = it.side || 0;
    T.hw = it.w / 2 + g;
    T.hh = it.h / 2 + g;
    T.hold = !!it.hold;
    T.row = it.row || 0;
    T.near = it.near || 0;
    T.slides = it.glide !== false;
    T.it = it;
    if (T.side) {
      (T.side < 0 ? left : right).push(T);
      continue;
    }
    const px = T.hx;
    const py = T.hy;
    T.hx = clamp(it.x, inner.left + T.hw, Math.max(inner.left + T.hw, inner.right - T.hw));
    T.hy = clamp(it.y - (it.lift || 0) - it.h / 2, inner.top + T.hh, Math.max(inner.top + T.hh, inner.bottom - T.hh));
    if (T.fresh || T.wasSide) T.vx = T.vy = 0;
    else if (step > 0) {
      const a = 1 - Math.exp(-step / 0.08);
      T.vx += ((T.hx - px) / step - T.vx) * a;
      T.vy += ((T.hy - py) / step - T.vy) * a;
    }
  }
  const level = opts.level ?? (box.top + box.bottom) / 2;
  const extra = Math.max(0, (opts.edgeGap ?? o.gap) * k - gap) / 2;
  placeColumn(L, left, -1, inner, level, extra, !!opts.sticky, !!opts.above, opts.rows || 0);
  placeColumn(L, right, 1, inner, level, extra, !!opts.sticky, !!opts.above, opts.rows || 0);
  const order = rank(L, items);
  for (let i = 0; i < order.length; i++) {
    const T = order[i];
    const it = T.it;
    const moved = !T.fresh && T.wasSide !== T.side;
    if (T.side) {
      T.hx = T.gx;
      T.hy = T.gy;
      T.way = 0;
      T.kx = T.ky = 0;
    } else {
      if (T.fresh || moved) {
        T.way = 0;
        T.placed = false;
        T.kx = T.ky = 0;
      }
      if ((T.fresh || moved) && !cut) {
        // A tag coming into view appears clear of where the others are drawn.
        const base = L.n;
        for (let j = i + 1; j < order.length; j++) {
          const U = order[j];
          if (!U.side && !U.fresh && !U.wasSide) take(L, U.cx - U.hw, U.cy - U.hh, U.cx + U.hw, U.cy + U.hh, TAG, U);
        }
        placeOne(L, T, inner, step, true);
        L.n = base;
      } else placeOne(L, T, inner, step, T.fresh || moved);
      T.kx = T.gx - T.hx;
      T.ky = T.gy - T.hy;
      take(L, T.gx - T.hw, T.gy - T.hh, T.gx + T.hw, T.gy + T.hh, TAG, T);
      // A chip still on its way also holds the place it is drawn in.
      if (L.sticky && !T.fresh && !moved && Math.hypot(T.ox - T.kx, T.oy - T.ky) > T.hh / 2) {
        const x = T.hx + T.ox;
        const y = T.hy + T.oy;
        take(L, x - T.hw, y - T.hh, x + T.hw, y + T.hh, TAG, T);
      }
    }
    const tx = T.gx - T.hx;
    const ty = T.gy - T.hy;
    if (T.fresh || (moved && !T.slides)) {
      T.ox = tx;
      T.oy = ty;
      T.sliding = false;
      unbend(T);
    } else {
      // A column's place is fixed on screen, so its offset carries the move.
      if (T.side || moved) {
        T.ox = T.cx - T.hx;
        T.oy = T.cy - T.hy;
      }
      // To or from an edge it travels the whole way, a little quicker.
      if (moved) {
        T.sliding = true;
        T.from = T.wasSide;
        T.slid = 0;
        unbend(T);
      }
      const ex = tx - T.ox;
      const ey = ty - T.oy;
      const d = Math.hypot(ex, ey);
      if (d > 0) {
        const hurry = !T.sliding && !T.side && d > 2 && covers(L, T, T.hx + T.ox, T.hy + T.oy);
        const speed = T.sliding ? o.slide : hurry ? o.hurry : o.speed;
        const ease = T.sliding ? 0.09 : hurry ? 0.04 : o.ease;
        const creep = T.sliding ? 200 : o.creep;
        const by = Math.min(d, speed * k * step, Math.max(d * (1 - Math.exp(-step / ease)), creep * k * step));
        let wall = 0;
        if (T.sliding && !T.side && T.from && Math.abs(ey) > T.hh / 2 && (T.slid += step) < 0.12) wall = around(L, T, T.hx + T.ox, T.hy + T.oy) - (T.hx + T.ox);
        if (wall) {
          // Out of the column first, then along past it.
          T.ox += Math.sign(wall) * Math.min(Math.abs(wall), by);
        } else if (L.sticky && d > 4 && T.bent < o.detour && bend(L, T, ex, ey, d, by)) {
          T.bent += step;
        } else {
          T.ox += (ex / d) * by;
          T.oy += (ey / d) * by;
          if (by >= d) T.sliding = false;
        }
      } else T.sliding = false;
      if (d <= 4 && T.turn) unbend(T);
    }
    T.placed = true;
    T.cx = clamp(T.hx + T.ox, inner.left + T.hw, Math.max(inner.left + T.hw, inner.right - T.hw));
    T.cy = clamp(T.hy + T.oy, inner.top + T.hh, Math.max(inner.top + T.hh, inner.bottom - T.hh));
    T.ox = T.cx - T.hx;
    T.oy = T.cy - T.hy;
    it.cx = T.cx;
    it.cy = T.cy;
    it.gx = T.gx;
    it.gy = T.gy;
  }
  if (L.tags.size > items.length + 12) for (const [id, T] of L.tags) if (T.seen < L.frame - 120) L.tags.delete(id);
  return items;
}

// A place for a small prompt beside a tag, clear of the other tags and the
// HUD: over it, under it, or to either side. `was` is kept while it fits.
export function besideTag(L, host, w, h, box, gap, was = -1) {
  const hw = w / 2;
  const hh = h / 2;
  const spot = (i) => {
    let x = host.cx;
    let y = host.cy;
    if (i === 0) y -= host.h / 2 + gap + hh;
    else if (i === 1) x += host.w / 2 + gap + hw;
    else if (i === 2) x -= host.w / 2 + gap + hw;
    else y += host.h / 2 + gap + hh;
    if (i === 0 || i === 3) x = clamp(x, box.left + hw, Math.max(box.left + hw, box.right - hw));
    return { x, y, i };
  };
  const free = (p) => {
    if (p.x - hw < box.left - 0.01 || p.x + hw > box.right + 0.01 || p.y - hh < box.top - 0.01 || p.y + hh > box.bottom + 0.01) return false;
    for (let i = 0; i < L.n; i++) {
      const q = L.taken[i];
      if (Math.abs((q.l + q.r) / 2 - host.gx) < 0.01 && Math.abs((q.t + q.b) / 2 - host.gy) < 0.01) continue;
      if (p.x - hw < q.r && p.x + hw > q.l && p.y - hh < q.b && p.y + hh > q.t) return false;
    }
    return true;
  };
  if (was >= 0) {
    const p = spot(was);
    if (free(p)) return p;
  }
  for (let i = 0; i < 4; i++) {
    const p = spot(i);
    if (free(p)) return p;
  }
  const p = spot(0);
  if (p.y - hh < box.top) return spot(3);
  return p;
}

// ---------------------------------------------------------------- steadiness

export const EDGE = Object.freeze({
  out: 6, // pixels from the side at which a man in view counts as gone
  back: 34, // pixels inside before he counts as back
  over: 0.25, // share of the height past the top or bottom a tag still holds on
  sure: 120, // this far inside he is back at once
  cone: 1.12, // radians off the middle of the view
  coneOut: 1.16,
  coneBack: 1.08,
  rest: 0.3, // seconds at an edge before coming back near it
  behind: 2.2, // radians: right behind him a man keeps his side
  cross: 0.3, // seconds on the other side before his cue crosses over
  close: 1.5, // yards: brushing past the camera he stays at the edge
  near: 6, // yards: this close a small sway sweeps him across the edge,
  enter: 0.2, // so he must stay in view this long
  deep: 200, // unless he is this far inside
});

// Which edge a man is past (-1 left, 1 right, 0 in view), given the edge he
// was past and for how long. `pt` is his helmet on screen or null behind the
// camera, `off` his bearing off the middle of the view (left positive).
// `seen` is whether he is in the clear view this instant; left out, it is
// worked out here. `cone` false keeps every man whose helmet is in the picture.
export function edgeOf(prev, held, pt, off, w, h, seen, inset = 0, cone = true) {
  const a = Math.abs(off);
  const side = off > 0 ? -1 : 1;
  const depth = pt ? Math.min(pt.x - inset, w - inset - pt.x) : -1e9;
  const tall = pt ? Math.min(pt.y, h - pt.y) : -1e9;
  const lim = cone ? EDGE.cone : Math.PI / 2;
  const over = -EDGE.over * h;
  if (seen === undefined) seen = depth >= EDGE.out && tall >= 0 && a <= lim;
  if (!prev) {
    if (seen) return 0;
    return depth >= EDGE.out && tall >= over && a <= (cone ? EDGE.coneOut : lim) ? 0 : side;
  }
  const inView = seen || (depth >= EDGE.out && tall >= 0 && a <= lim);
  if (inView && depth >= EDGE.back && a <= (cone ? EDGE.coneBack : lim)) return held < EDGE.rest && depth < EDGE.sure ? prev : 0;
  seen = inView;
  if (seen || side === prev || a > EDGE.behind) return prev;
  // Straight over or under the picture he keeps the side he had.
  return a < 0.5 ? prev : side;
}

export const DIM = Object.freeze({ on: 0.25, off: 0.4, hold: 0.7 });

// A yes/no that changes only after the new answer has lasted, and not again
// soon after it changed.
export function steady(S, raw, dt, on = DIM.on, off = DIM.off, hold = DIM.hold) {
  if (S.v === undefined) {
    S.v = !!raw;
    S.t = 0;
    S.age = hold;
    return S.v;
  }
  S.age += dt;
  if (!!raw === S.v) {
    S.t = Math.max(0, S.t - dt);
    return S.v;
  }
  S.t += dt;
  if (S.t >= (raw ? on : off) && S.age >= hold) {
    S.v = !!raw;
    S.t = 0;
    S.age = 0;
  }
  return S.v;
}
