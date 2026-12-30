// Where touch chips go. No DOM here, so it runs under Node.
//
// Chips in view are placed together: when one has to move, a short search
// weighs a few arrangements of the whole group and takes the cheapest. Up is
// cheap, a small step aside is cheap, a long one and any step down over the
// players cost more, and so does moving a chip that was settled. Each chip
// then keeps to the way it went until that stops working or a clearly better
// arrangement has lasted a moment.
//
// A short, clear move eases. A long one, one through another chip, or one
// from one edge to the other is a handoff: the chip appears in its new place
// at once and `hop` counts up so the drawing can fade it over. A chip held
// beside a HUD piece stays flush with it, and a small correction there is no
// handoff. No two chips are ever drawn over each other.

export const TOUCH = Object.freeze({
  up: 1, // cost of a pixel up
  up2: 1.3, // and of one past the first row
  side: 0.7, // cost of a pixel aside while the pointer still reaches
  side2: 2.8, // and past that
  reach: 22,
  down: 2.2, // cost of a pixel down
  downC: 60, // and of going down at all
  down2: 6, // more for each pixel past the first row down
  move: 40, // cost of moving a settled chip
  moveK: 0.7,
  swap: 150, // cost of trading top for bottom with a neighbour
  arrive: 1.5, // moving costs this much more when another chip arrives
  reorder: 15,
  ahead: 0.22, // seconds of approach a chip makes room for
  slack: 8,
  dwell: 0.2,
  gain: 35,
  every: 0.06,
  beam: 5,
  per: 4,
  glide: 110, // furthest a chip eases
  edgeGlide: 48, // and to or from an edge
  speed: 520,
  hurry: 640,
  ease: 0.06,
  creep: 60,
  push: 10, // most a chip is shoved aside in one frame
  raise: 2.2, // rows above the chips in view that an upright phone's columns start
  alts: 3, // other orders tried when the one in use does badly
  lower: 6, // how much lower a chip must be to take precedence
  brush: 10, // how deep a chip may aim into another before it hands off
  nudge: 24, // furthest a chip steps out from under the HUD without a handoff
});

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const HUD = 0;
const COL = 1;
const TAG = 2;
const HOME = 0;
const UP = 1;
const LEFT = 2;
const RIGHT = 3;
const DOWN = 4;
const FREE = 5;

// Whether the straight way from x0, y0 to x1, y1 passes through a box.
export function passes(x0, y0, x1, y1, cx, cy, hw, hh) {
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

// What is taken while one frame is worked out.
const Q = [];
let nq = 0;
let hudN = 0;
const O = TOUCH;
let I = null;
let G = 6;
let arriving = false;

function put(l, t, r, b, kind, T) {
  let q = Q[nq];
  if (!q) q = Q[nq] = { l: 0, t: 0, r: 0, b: 0, kind: 0, T: null };
  q.l = l;
  q.t = t;
  q.r = r;
  q.b = b;
  q.kind = kind;
  q.T = T;
  nq++;
}
const putChip = (T, x, y) => put(x - T.hw, y - T.hh, x + T.hw, y + T.hh, TAG, T);

function hit(x, y, hw, hh, from = 0) {
  const l = x - hw + 0.01;
  const r = x + hw - 0.01;
  const t = y - hh + 0.01;
  const b = y + hh - 0.01;
  for (let i = from; i < nq; i++) {
    const q = Q[i];
    if (l < q.r && r > q.l && t < q.b && b > q.t) return q;
  }
  return null;
}

// How far ahead across the picture T makes room for q.
function lead(T, q) {
  const rv = q.kind === TAG ? T.vx - q.T.vx : T.vx;
  return ((q.l + q.r) / 2 - T.hx) * rv > 0 ? Math.min(T.hw * 2.2, Math.abs(rv) * O.ahead) : 0;
}

const at = { x: 0, y: 0, by: null };

// Follow one way out from home, shifted `s` across it. Leaves the place in `at`.
function follow(T, mode, s, stick, early) {
  const hw = T.hw;
  const hh = T.hh;
  const vert = mode === UP || mode === DOWN;
  let x = clamp(vert ? T.hx + s : T.hx, I.left + hw, Math.max(I.left + hw, I.right - hw));
  let y = clamp(vert ? T.hy : T.hy + s, I.top + hh, Math.max(I.top + hh, I.bottom - hh));
  at.by = null;
  for (let pass = 0; pass <= nq; pass++) {
    let moved = false;
  let free = true;
    for (let i = 0; i < nq; i++) {
      const q = Q[i];
      const mx = vert ? (early ? Math.max(stick, lead(T, q)) : stick) : 0;
      const my = vert ? 0 : stick;
      if (x - hw - mx + 0.01 < q.r && x + hw + mx - 0.01 > q.l && y - hh - my + 0.01 < q.b && y + hh + my - 0.01 > q.t) {
        if (!at.by || q.kind === TAG) at.by = q;
        if (mode === LEFT) x = q.l - hw;
        else if (mode === RIGHT) x = q.r + hw;
        else if (mode === UP) y = q.t - hh;
        else y = q.b + hh;
        if (x < I.left + hw - 0.01 || x > I.right - hw + 0.01 || y < I.top + hh - 0.01 || y > I.bottom - hh + 0.01) return false;
        moved = true;
      }
    }
    if (!moved) {
      at.x = x;
      at.y = y;
      return true;
    }
  }
  return false;
}

function crowded(T, m = 0) {
  for (let i = 0; i < nq; i++) {
    const q = Q[i];
    const gx = Math.max(q.l - (T.hx + T.hw), T.hx - T.hw - q.r);
    const gy = Math.max(q.t - (T.hy + T.hh), T.hy - T.hh - q.b);
    if (gx < m - 0.01 && gy < m - 0.01) return true;
    if (gy < -0.01 && gx < lead(T, q)) return true;
  }
  return false;
}

function placeCost(dx, dy) {
  const ax = Math.abs(dx);
  let c = Math.min(ax, O.reach) * O.side + Math.max(0, ax - O.reach) * O.side2;
  if (dy < 0) c += Math.min(-dy, 50) * O.up + Math.max(0, -dy - 50) * O.up2;
  else if (dy > 0.5) c += O.downC * Math.min(1, dy / 10) + dy * O.down + Math.max(0, dy - 50) * O.down2;
  return c;
}

// What it costs T to sit at x, y, having gone `mode` to clear `by`.
function judge(T, mode, x, y, by) {
  const ox = x - T.hx;
  const oy = y - T.hy;
  let dx = ox;
  let dy = oy;
  if (by && by.kind === TAG) {
    // Judged by where the step will end up once the men have closed in.
    if (mode === LEFT || mode === RIGHT) {
      const U = by.T;
      if ((U.hx - T.hx) * (T.vx - U.vx) > 300 || !T.settled || !U.settled) dx = (dx < 0 ? -1 : 1) * Math.max(Math.abs(dx), T.hw * 3);
    } else if (mode === UP) dy = Math.min(dy, -T.hh * 1.5);
    else if (mode === DOWN) dy = Math.max(dy, T.hh * 1.6);
  }
  let c = placeCost(dx, dy);
  if (!T.settled) return c;
  const d = Math.hypot(ox - T.kx, oy - T.ky);
  if (d > 3) c += (Math.min(1, d / 16) * O.move + d * O.moveK) * (arriving ? O.arrive : 1);
  for (let i = hudN; i < nq; i++) {
    const q = Q[i];
    const U = q.T;
    if (!U.settled && !U.side) continue;
    const qx = (q.l + q.r) / 2;
    const qy = (q.t + q.b) / 2;
    if (Math.abs(qx - x) > 80 || Math.abs(qy - y) > 120) continue;
    const was = T.hy + T.ky - (U.side ? qy : U.hy + U.ky);
    if (Math.abs(was) > 12 && Math.abs(y - qy) > 12 && was * (y - qy) < 0) c += T.ky > 14 ? O.swap / 2 : O.swap;
  }
  return c;
}

// ---------------------------------------------------------------- search

const C = [];
let nc = 0;

function offer(T, mode, s, early, bonus) {
  if (bonus) {
    // The way it is on, judged as keep() judges it.
    if (!follow(T, mode, s, O.slack, true) && !follow(T, mode, s, 0, false)) return;
  } else {
    if (!follow(T, mode, s, 0, early)) return;
    if (early && !at.by) return;
  }
  for (let i = 0; i < nc; i++) if (Math.abs(C[i].x - at.x) < 2 && Math.abs(C[i].y - at.y) < 2) return;
  let c = C[nc];
  if (!c) c = C[nc] = { x: 0, y: 0, mode: 0, s: 0, c: 0 };
  nc++;
  c.x = at.x;
  c.y = at.y;
  c.mode = mode;
  c.s = s;
  c.c = judge(T, mode, at.x, at.y, at.by) - bonus;
}

function offers(T, early) {
  nc = 0;
  const pitch = T.hh * 2;
  if (T.settled && T.mode !== HOME && T.mode !== FREE) offer(T, T.mode, T.s, early, 5);
  if (T.hold && nc) return;
  offer(T, UP, 0, early, 0);
  offer(T, LEFT, 0, false, 0);
  offer(T, RIGHT, 0, false, 0);
  offer(T, DOWN, 0, early, 0);
  offer(T, UP, -O.reach, early, 0);
  offer(T, UP, O.reach, early, 0);
  offer(T, LEFT, -pitch, false, 0);
  offer(T, RIGHT, -pitch, false, 0);
  for (let i = 1; i < nc; i++) {
    const c = C[i];
    let j = i - 1;
    while (j >= 0 && C[j].c > c.c) {
      C[j + 1] = C[j];
      j--;
    }
    C[j + 1] = c;
  }
}

// The nearest free place anywhere, on a coarse grid.
function anywhere(T) {
  for (let pass = 0; pass < 2; pass++) {
    let best = Infinity;
    const p = { x: T.hx, y: T.hy, mode: FREE, s: 0, loose: pass > 0 };
    for (let y = I.top + T.hh; y <= I.bottom - T.hh + 0.01; y += 10) {
      if (Math.abs(y - T.hy) >= best) continue;
      for (let x = I.left + T.hw; x <= I.right - T.hw + 0.01; x += 12) {
        const d = Math.hypot(x - T.hx, y - T.hy);
        if (d < best && !hit(x, y, T.hw, T.hh, pass ? hudN : 0)) {
          best = d;
          p.x = x;
          p.y = y;
        }
      }
    }
    if (best < Infinity) return p;
  }
  return { x: T.hx, y: T.hy, mode: FREE, s: 0, loose: true };
}

const cheaper = (a, b) => a.c - b.c;
const grown = (st, c, p) => ({ c: st.c + c, p: st.p.concat(p), list: st.list });

// The cheapest arrangement found with the chips taking places in this order.
function search(list, base, limit) {
  let beam = [{ c: 0, p: [], list }];
  for (let i = 0; i < list.length; i++) {
    const T = list[i];
    const next = [];
    for (const st of beam) {
      nq = base;
      for (let j = 0; j < i; j++) putChip(list[j], st.p[j].x, st.p[j].y);
      const early = T.settled;
      const taken = !!hit(T.hx, T.hy, T.hw, T.hh);
      let home = !(early && !T.hold ? crowded(T, T.mode !== HOME ? O.slack : 0) : taken);
      if (!home) {
        offers(T, early);
        if (!nc && early) {
          if (taken) offers(T, false);
          else home = true;
        }
      }
      if (home) {
        const c = judge(T, HOME, T.hx, T.hy, null);
        if (st.c + c < limit) next.push(grown(st, c, { x: T.hx, y: T.hy, mode: HOME, s: 0 }));
      } else if (!nc) {
        if (st.c + 2000 < limit) next.push(grown(st, 2000, anywhere(T)));
      } else {
        for (let k = 0; k < nc && k < O.per && st.c + C[k].c < limit; k++) next.push(grown(st, C[k].c, { x: C[k].x, y: C[k].y, mode: C[k].mode, s: C[k].s }));
      }
    }
    if (!next.length) {
      nq = base;
      return null;
    }
    next.sort(cheaper);
    if (next.length > O.beam) next.length = O.beam;
    beam = next;
  }
  nq = base;
  return beam[0];
}

const near = (A, B) => Math.abs(A.hx - B.hx) < A.hw + B.hw + 40 && Math.abs(A.hy - B.hy) < A.hh + B.hh + 10;
const lowestFirst = (a, b) => b.hold - a.hold || b.hy - a.hy;

// The best arrangement cheaper than `limit`, trying other orders when the
// one in use leaves chips badly placed.
function best(list, base, limit) {
  let some = false;
  let fresh = false;
  for (const T of list) if (T.settled) some = true;
  else fresh = true;
  arriving = some && fresh;
  let r = search(list.slice(), base, limit);
  let cap = r ? r.c : limit;
  const other = (alt) => {
    const r2 = search(alt, base, cap - O.reorder);
    if (!r2) return;
    r2.c += O.reorder;
    r = r2;
    cap = r2.c;
  };
  if (cap > 60) {
    let tried = 0;
    for (let j = 1; j < list.length && tried < O.alts; j++) {
      for (let i = 0; i < j; i++) {
        if (list[i].hold || !near(list[i], list[j])) continue;
        const alt = list.slice();
        alt.splice(i, 0, alt.splice(j, 1)[0]);
        tried++;
        other(alt);
        break;
      }
    }
    if (tried) other(list.slice().sort(lowestFirst));
  }
  arriving = false;
  return r;
}

function adopt(list, r) {
  const seqs = list.map((T) => T.seq).sort((a, b) => a - b);
  for (let i = 0; i < list.length; i++) {
    const T = r.list[i];
    const p = r.p[i];
    list[i] = T;
    T.seq = seqs[i];
    T.mode = p.mode;
    T.s = p.s;
    T.gx = T.fx = p.x;
    T.gy = T.fy = p.y;
    T.loose = !!p.loose;
  }
}

// Every chip keeps to its way. What that costs, or -1 when one can't.
function keep(list, base) {
  nq = base;
  let c = 0;
  for (const T of list) {
    if (!T.settled) return -1;
    let by = null;
    if (T.mode === HOME) {
      if (T.hold ? hit(T.hx, T.hy, T.hw, T.hh) : crowded(T)) return -1;
      at.x = T.hx;
      at.y = T.hy;
    } else if (T.mode === FREE) {
      if (hit(T.fx, T.fy, T.hw, T.hh, T.loose ? hudN : 0)) return -1;
      at.x = T.fx;
      at.y = T.fy;
      c += 300;
    } else {
      if (!follow(T, T.mode, T.s, O.slack, true) && !follow(T, T.mode, T.s, 0, false)) return -1;
      by = at.by;
      if (!by && !T.hold && !crowded(T, O.slack)) {
        T.mode = HOME;
        T.s = 0;
        at.x = T.hx;
        at.y = T.hy;
      } else if (!T.hold && Math.hypot(at.x - T.hx - T.kx, at.y - T.hy - T.ky) > T.hh * 2 && Math.hypot(at.x - T.hx, at.y - T.hy) > Math.hypot(T.kx, T.ky)) return -1;
    }
    T.px = at.x;
    T.py = at.y;
    c += judge(T, T.mode, at.x, at.y, by);
    putChip(T, at.x, at.y);
  }
  return c;
}

const resting = (T) => T.settled && T.mode === HOME && !T.hold;

// Before two resting chips meet, the lower one is given precedence.
function rank(list) {
  for (let j = 1; j < list.length; j++) {
    const U = list[j];
    if (!resting(U)) continue;
    for (let i = 0; i < j; i++) {
      const A = list[i];
      if (!resting(A) || U.hy - A.hy <= O.lower) continue;
      if (Math.abs(A.hx - U.hx) >= A.hw + U.hw + 60 || U.hy - A.hy >= A.hh + U.hh) continue;
      let clear = true;
      for (let n = i + 1; n < j; n++) if (list[n].mode !== HOME && near(list[n], U)) clear = false;
      if (!clear) continue;
      let seq = U.seq;
      for (let n = j; n > i; n--) {
        const M = list[n - 1];
        list[n] = M;
        const was = M.seq;
        M.seq = seq;
        seq = was;
      }
      U.seq = seq;
      list[i] = U;
      break;
    }
  }
}

// ---------------------------------------------------------------- edges

const nearer = (a, b) => a.near - b.near;

// The free height in a column nearest `want`, upward sooner than down.
function slot(x, want, hw, hh, top, bottom, from = 0, below = 3) {
  if (!hit(x, want, hw, hh, from)) return want;
  let best = want;
  let bd = Infinity;
  for (let i = from; i < nq; i++) {
    const q = Q[i];
    if (x + hw <= q.l || x - hw >= q.r) continue;
    for (let s = 0; s < 2; s++) {
      const y = s ? q.t - hh : q.b + hh;
      if (y < top - 0.01 || y > bottom + 0.01) continue;
      const d = Math.abs(y - want) * (y > want ? below : 1);
      if (d < bd && !hit(x, y, hw, hh, from)) {
        bd = d;
        best = y;
      }
    }
  }
  // Nowhere clear of the HUD: keep clear of the other chips at least.
  return bd === Infinity && !from && hudN ? slot(x, want, hw, hh, top, bottom, hudN, below) : best;
}

// A chip in a column stays where it is; one arriving takes the free place
// nearest the column's foot, the nearest man first. `lift` is how far the
// foot was raised: where the HUD fills that stretch the column waits just
// under it, and goes back up once the stretch is free.
function column(list, side, level, extra, lift) {
  if (!list.length) return;
  let hw = 0;
  let hh = 0;
  for (const T of list) {
    hw = Math.max(hw, T.hw);
    hh = Math.max(hh, T.hh);
  }
  const x = side < 0 ? I.left + hw : I.right - hw;
  const top = I.top + hh;
  const bottom = Math.max(top, I.bottom - hh);
  const ch = hh + extra;
  const place = (T, y) => {
    T.gx = side < 0 ? I.left + T.hw : I.right - T.hw;
    T.gy = T.ey = y;
    put(x - hw, y - ch, x + hw, y + ch, COL, T);
  };
  let foot = clamp(level, top, bottom);
  let moved = false;
  let free = true;
  if (lift > 0) {
    const up = Math.min(list.length - 1, 2) * ch;
    const mid = clamp(foot - up, top + up, Math.max(top + up, bottom - up));
    if (hit(x, mid, hw, ch + up)) {
      foot = slot(x, mid, hw, ch + up, top + up, bottom - up, 0, 0.8) + up;
      moved = true;
    } else free = !hit(x, mid, hw, ch + up + O.slack);
  }
  list.sort(nearer);
  for (const T of list) {
    T.kept = !T.fresh && T.wasSide === side && T.ey >= top - 0.01 && T.ey <= bottom + 0.01 && !hit(x, T.ey, hw, ch);
    if (T.kept && T.aside && !moved && free && !T.hold) T.kept = false;
    if (T.kept) place(T, T.ey);
  }
  for (const T of list) {
    if (T.kept) continue;
    T.aside = moved;
    place(T, slot(x, foot, hw, ch, top, bottom));
  }
}

// ---------------------------------------------------------------- motion

function underHud(T, x, y) {
  if (T.loose) return false;
  const hw = T.hw - G - 2;
  const hh = T.hh - G - 2;
  for (let i = 0; i < hudN; i++) {
    const q = Q[i];
    if (x - hw < q.r && x + hw > q.l && y - hh < q.b && y + hh > q.t) return true;
  }
  return false;
}

// How far out of q's way T must step along one axis to stand clear on the
// side its place is on, no further than its man carried it in.
function out(c, g, h, lo, hi, carried) {
  if (g - h >= hi - 0.5) return carried < 0 ? Math.min(-carried, Math.max(0, hi + h - c)) : 0;
  if (g + h <= lo + 0.5) return carried > 0 ? -Math.min(carried, Math.max(0, c - (lo - h))) : 0;
  return 0;
}

// A chip held beside a HUD piece while its man runs on behind it stays flush
// with the piece, so it neither creeps in nor has to be handed off.
function brace(T, mx, my) {
  if (T.loose || (!mx && !my)) return;
  for (let i = 0; i < hudN; i++) {
    const q = Q[i];
    const x = T.hx + T.ox;
    const y = T.hy + T.oy;
    if (x - T.hw >= q.r || x + T.hw <= q.l || y - T.hh >= q.b || y + T.hh <= q.t) continue;
    const dx = out(x, T.gx, T.hw, q.l, q.r, mx);
    const dy = out(y, T.gy, T.hh, q.t, q.b, my);
    if (dx && dy) {
      // Off a corner the shorter way out is enough.
      if (Math.abs(dx) < Math.abs(dy)) T.ox += dx;
      else T.oy += dy;
    } else {
      T.ox += dx;
      T.oy += dy;
    }
  }
}

// Whether easing from x0, y0 to its place would carry T through another chip.
function blocked(order, T, x0, y0) {
  for (const U of order) {
    if (U === T || U.fresh) continue;
    const hw = T.hw + U.hw - 2 * G - O.brush;
    const hh = T.hh + U.hh - 2 * G - O.brush;
    if (Math.abs(x0 - U.cx) < hw && Math.abs(y0 - U.cy) < hh) continue;
    if (passes(x0, y0, T.gx, T.gy, U.cx, U.cy, hw, hh) && passes(x0, y0, T.gx, T.gy, U.gx, U.gy, hw, hh)) return true;
  }
  return false;
}

const hits = (T, x, y, U, m) => Math.abs(x - U.cx) < T.hw + U.hw - 2 * G + m && Math.abs(y - U.cy) < T.hh + U.hh - 2 * G + m;
const inBox = (T, x, y) => x >= I.left + T.hw - 0.01 && x <= I.right - T.hw + 0.01 && y >= I.top + T.hh - 0.01 && y <= I.bottom - T.hh + 0.01;
const lag = (T) => Math.hypot(T.cx - T.gx, T.cy - T.gy);

function snap(T) {
  if (lag(T) > O.push) T.hopped = true;
  T.cx = T.gx;
  T.cy = T.gy;
}

// No two chips drawn over each other: the one further from its place is
// shoved toward the side it is going to, or put there at once.
function separate(order) {
  for (let pass = 0; pass < 3; pass++) {
    let any = false;
    for (let i = 1; i < order.length; i++) {
      for (let j = 0; j < i; j++) {
        let T = order[i];
        let U = order[j];
        const W = T.hw + U.hw - 2 * G + 2;
        const H = T.hh + U.hh - 2 * G + 2;
        const w = W - Math.abs(T.cx - U.cx);
        const h = H - Math.abs(T.cy - U.cy);
        if (w <= 0 || h <= 0) continue;
        any = true;
        if (!U.side && lag(U) > lag(T)) {
          T = order[j];
          U = order[i];
        }
        if (T.side) continue;
        const gx = T.gx - U.gx;
        const gy = T.gy - U.gy;
        let nx = T.cx;
        let ny = T.cy;
        let by;
        if (Math.abs(gy) >= T.hh + U.hh - 0.5 && (Math.abs(gx) < T.hw + U.hw - 0.5 || h < w)) {
          const s = Math.sign(gy);
          by = H - s * (T.cy - U.cy);
          ny += s * by;
        } else {
          const s = Math.sign(gx) || 1;
          by = W - s * (T.cx - U.cx);
          nx += s * by;
        }
        if (by <= O.push && inBox(T, nx, ny) && !underHud(T, nx, ny)) {
          T.cx = nx;
          T.cy = ny;
        } else {
          snap(T);
          if (!U.side && hits(T, T.cx, T.cy, U, 0)) snap(U);
        }
      }
    }
    if (!any) return;
  }
  for (let i = 1; i < order.length; i++) {
    for (let j = 0; j < i; j++) {
      if (!hits(order[i], order[i].cx, order[i].cy, order[j], 0)) continue;
      for (const T of order) snap(T);
      return;
    }
  }
}

const inTurn = (a, b) => b.hold - a.hold || a.seq - b.seq;

// Lay out one frame of touch chips, as layoutTags does. `tagFor` and `take`
// are tags-layout.js's, so besideTag sees what was placed.
export function layoutTouch(L, items, box, avoid, dt, opts, tagFor, take) {
  const S = L.touch || (L.touch = { want: 0, last: -1, list: [] });
  const k = opts.scale || 1;
  const gap = (opts.gap ?? 12) * k;
  const cut = !(dt >= 0) || dt > L.o.cut;
  const step = cut ? 0 : dt;
  L.time += cut ? 1 : dt;
  L.frame++;
  L.n = 0;
  L.k = k;
  L.sticky = true;
  nq = 0;
  G = gap / 2;
  const area = (box.right - box.left) * (box.bottom - box.top);
  const pad = L.o.pad * k - G;
  if (avoid) {
    for (const r of avoid) {
      const a = (r.right - r.left) * (r.bottom - r.top);
      if (!(a > 0) || a > area * 0.6) continue;
      put(r.left - pad, r.top - pad, r.right + pad, r.bottom + pad, HUD, null);
    }
  }
  hudN = L.hud = nq;
  I = L.inner;
  I.left = box.left - G;
  I.top = box.top - G;
  I.right = box.right + G;
  I.bottom = box.bottom + G;
  const list = S.list;
  const left = L.cols.l;
  const right = L.cols.r;
  list.length = left.length = right.length = 0;
  let pitch = 0;
  for (const it of items) {
    const T = tagFor(L, it.id);
    if (T.mode === undefined) {
      T.mode = HOME;
      T.s = T.px = T.py = T.hop = 0;
      T.settled = T.hopped = false;
    }
    T.fresh = cut || !T.placed || T.seen !== L.frame - 1;
    T.seen = L.frame;
    T.wasSide = T.side;
    T.side = it.side || 0;
    T.hw = it.w / 2 + G;
    T.hh = it.h / 2 + G;
    pitch = Math.max(pitch, T.hh * 2);
    T.hold = !!it.hold;
    T.near = it.near || 0;
    T.it = it;
    T.settled = !T.fresh && !T.wasSide && !T.side;
    if (T.side) {
      (T.side < 0 ? left : right).push(T);
      continue;
    }
    const px = T.hx;
    const py = T.hy;
    T.hx = clamp(it.x, I.left + T.hw, Math.max(I.left + T.hw, I.right - T.hw));
    T.hy = clamp(it.y - (it.lift || 0) - it.h / 2, I.top + T.hh, Math.max(I.top + T.hh, I.bottom - T.hh));
    if (!T.settled) {
      T.vx = T.kx = T.ky = T.s = 0;
      T.mode = HOME;
      T.loose = false;
      T.seq = ++L.seq;
    } else if (step > 0) {
      const a = 1 - Math.exp(-step / 0.08);
      T.vx += ((T.hx - px) / step - T.vx) * a;
    }
    T.mx = T.settled ? T.hx - px : 0;
    T.my = T.settled ? T.hy - py : 0;
    list.push(T);
  }
  // On an upright phone the columns would fill much of the row the chips in
  // view use, so they wait in the open above it.
  const tall = box.bottom - box.top > box.right - box.left;
  const lift = tall ? pitch * O.raise : 0;
  const level = (opts.level ?? (box.top + box.bottom) / 2) - lift;
  const extra = Math.max(0, (opts.edgeGap ?? 12) * k - gap) / 2;
  column(left, -1, level, extra, lift);
  column(right, 1, level, extra, lift);
  const base = nq;

  if (list.length) {
    list.sort(inTurn);
    // Chips leaving a column together take their places from the lowest up.
    for (let i = list.length - 1; i > 0; i--) {
      const A = list[i - 1];
      const U = list[i];
      if (!A.fresh && !U.fresh && A.wasSide && A.wasSide === U.wasSide && A.cy < U.cy) {
        const seq = A.seq;
        A.seq = U.seq;
        U.seq = seq;
        list[i - 1] = U;
        list[i] = A;
      }
    }
    rank(list);
    const c = keep(list, base);
    let kept = c >= 0;
    if (!kept) {
      adopt(list, best(list, base, Infinity));
      S.want = 0;
      S.last = L.time;
    } else if (c <= O.gain) S.want = 0;
    else if (L.time - S.last >= O.every) {
      const since = Math.min(0.1, L.time - S.last);
      S.last = L.time;
      const r = best(list, base, c - O.gain);
      S.want = r ? S.want + since : 0;
      if (r && S.want >= O.dwell - 1e-6) {
        adopt(list, r);
        S.want = 0;
        kept = false;
      }
    }
    nq = base;
    for (const T of list) {
      if (kept) {
        T.gx = T.px;
        T.gy = T.py;
      }
      T.kx = T.gx - T.hx;
      T.ky = T.gy - T.hy;
      T.way = T.mode;
      putChip(T, T.gx, T.gy);
    }
  }

  const order = L.order;
  order.length = 0;
  for (const T of left) order.push(T);
  for (const T of right) order.push(T);
  for (const T of list) order.push(T);
  for (const T of order) {
    const moved = !T.fresh && T.wasSide !== T.side;
    if (T.side) {
      T.hx = T.gx;
      T.hy = T.gy;
      T.kx = T.ky = 0;
      T.way = 0;
      T.loose = false;
    }
    const tx = T.gx - T.hx;
    const ty = T.gy - T.hy;
    T.hopped = false;
    if (T.fresh) {
      T.ox = tx;
      T.oy = ty;
    } else {
      if (T.side || moved) {
        T.ox = T.cx - T.hx;
        T.oy = T.cy - T.hy;
      } else brace(T, T.mx, T.my);
      const ex = tx - T.ox;
      const ey = ty - T.oy;
      const d = Math.hypot(ex, ey);
      const x0 = T.hx + T.ox;
      const y0 = T.hy + T.oy;
      const far = (moved && T.side && T.wasSide) || (d > (moved ? O.edgeGlide : O.glide) && !T.hold);
      const under = !far && d > 6 && underHud(T, x0, y0);
      if (far || under || (d > 6 && blocked(order, T, x0, y0))) {
        T.ox = tx;
        T.oy = ty;
        T.hopped = !under || d > O.nudge * k || blocked(order, T, x0, y0);
      } else if (d > 0) {
        let hurry = false;
        if (d > 2) for (const U of order) if (U !== T && !U.fresh && hits(T, x0, y0, U, 10)) hurry = true;
        const by = Math.min(d, (hurry ? O.hurry : O.speed) * step, Math.max(d * (1 - Math.exp(-step / (hurry ? 0.035 : O.ease))), O.creep * step));
        T.ox += (ex / d) * by;
        T.oy += (ey / d) * by;
      }
    }
    T.cx = clamp(T.hx + T.ox, I.left + T.hw, Math.max(I.left + T.hw, I.right - T.hw));
    T.cy = clamp(T.hy + T.oy, I.top + T.hh, Math.max(I.top + T.hh, I.bottom - T.hh));
  }
  separate(order);
  for (const T of order) {
    T.placed = true;
    T.ox = T.cx - T.hx;
    T.oy = T.cy - T.hy;
    if (T.hopped) T.hop++;
    const it = T.it;
    it.cx = T.cx;
    it.cy = T.cy;
    it.gx = T.gx;
    it.gy = T.gy;
    it.hop = T.hop;
  }
  for (let i = 0; i < nq; i++) take(L, Q[i].l, Q[i].t, Q[i].r, Q[i].b, Q[i].kind, Q[i].T);
  if (L.tags.size > items.length + 12) for (const [id, T] of L.tags) if (T.seen < L.frame - 120) L.tags.delete(id);
  return items;
}
