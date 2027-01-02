// The way a back who has faked a run takes out through the line. At the
// snap the pocket is played out on copies (route-avoid.js). He comes
// through the mesh aimed at an open gap, and his route from there runs
// through that gap or round the end of the line. The way is part of his
// route, so whoever predicts him sees it too.

import { clamp, lerp } from "./geom.js";
import { hypot } from "./math.js";
import { FIELD_WIDTH, END_LINE_OPP } from "./field.js";
import { forecast } from "./route-avoid.js";
import { shaped } from "./pocket.js";
import { runTrack, aroundOf, relayRoute } from "./route-run.js";
import { ROOM, roomy } from "./backfield-room.js";

const H = 0.1;
const r3 = (v) => Math.round(v * 1000) / 1000;

// A spare back in front of the faker sets up on the other side of the
// quarterback, out of the fake's way.
function clearFor(state, F) {
  for (const b of state.blockers) {
    const k = b.block;
    if (b.id === F.rb || !k || k.role !== "back" || k.rusherId || !k.help) continue;
    if (!k.side && b.y < state.qbStart.y - 1.5) k.side = -F.side;
  }
}

// What track T (from sample i0 of the forecast) costs in bodies.
function cost(T, bodies, i0, n, first) {
  let sum = 0;
  if (first) first.i = -1;
  for (let m = 0; m < bodies.length; m++) {
    const B = bodies[m];
    const A = B.at;
    const room = B.room;
    let worst = 0;
    let all = 0;
    for (let i = 1; i <= n; i++) {
      const j = (i0 + i) * 2;
      const dx = T[i * 3] - A[j];
      if (dx > room || dx < -room) continue;
      const dy = T[i * 3 + 1] - A[j + 1];
      const d2 = dx * dx + dy * dy;
      if (d2 >= room * room) continue;
      const pen = room - Math.sqrt(d2);
      if (pen > worst) worst = pen;
      all += pen;
      if (first && (first.i < 0 || i < first.i)) first.i = i;
    }
    if (worst) sum += (worst + worst * worst * 4 + all * 0.04) * B.w;
  }
  return sum * ROOM.lane.hit;
}

// What planPlayAction asks for the back's way out, or null.
export function fakeLanes(state) {
  const F = state.playAction;
  if (!roomy(state) || !F || !F.rb || !shaped(state)) return null;
  clearFor(state, F);
  if (!F.held) return null;
  const K = ROOM.lane;
  const n = Math.round(K.span / H);
  const most = Math.round((F.t + 0.5) / H) + n;
  const bodies = forecast(state, most).map((B) => ({ id: B.id, at: B.at, room: B.qb ? K.qb : K.room, w: B.qb ? 1.5 : 1, qb: !!B.qb }));
  const W = { state, bodies, n, most, gap: null };
  return { aim: (rb, F, beside) => aimFor(W, rb, F, beside), lay: (rb, F) => layLane(W, rb, F) };
}

// The gaps in the line as a man leaving (x0, y0) at sample i0 meets them.
function gapsIn(state, bodies, i0, most, x0, y0, v) {
  const line = bodies.filter((B) => !B.qb && !B.mate);
  let y = 0;
  let c = 0;
  const j0 = Math.min(most, i0 + 5) * 2;
  for (const B of line) {
    if (Math.abs(B.at[j0] - x0) > 4) continue;
    y += B.at[j0 + 1];
    c++;
  }
  if (!c) return [];
  y /= c;
  const j = Math.min(most, i0 + Math.max(1, Math.round((y - y0) / (v + 2.5) / H))) * 2;
  const row = line.map((B) => ({ x: B.at[j], y: B.at[j + 1] })).filter((q) => Math.abs(q.x - state.ballX) < 9).sort((p, q) => p.x - q.x);
  if (!row.length) return [];
  const L = row[0];
  const R = row[row.length - 1];
  const out = [{ x: L.x - 1.4, y: L.y, w: 3 }, { x: R.x + 1.4, y: R.y, w: 3 }];
  for (let i = 1; i < row.length; i++) {
    const w = row[i].x - row[i - 1].x;
    if (w < 1.3) continue;
    const gy = (row[i].y + row[i - 1].y) / 2;
    out.push({ x: (row[i].x + row[i - 1].x) / 2, y: gy, w });
    if (w > 2.8) out.push({ x: row[i - 1].x + 1.15, y: gy, w }, { x: row[i].x - 1.15, y: gy, w });
  }
  return out;
}

const leaks = (rb) => rb.route.key === "checkdown" && rb.route.pts.length >= 3;

// The gap he aims through as he comes by the quarterback.
function aimFor(W, rb, F, beside) {
  if (!leaks(rb)) return null;
  const { state, bodies, most } = W;
  const pts = rb.route.pts;
  const dir = pts[pts.length - 1].x >= rb.x ? 1 : -1;
  const x0 = F.qb.x + F.side * (F.cross ? 0.6 : beside ? 0.7 : 1.1);
  const y0 = F.qb.y + (beside ? 0.9 : 0.4);
  const i0 = Math.round(F.t / H);
  const want = pts[pts.length - 2].x;
  const n = Math.min(12, most - i0);
  const G = new Array((n + 1) * 3).fill(0);
  let best = null;
  let low = Infinity;
  for (const g of gapsIn(state, bodies, i0, most, x0, y0, 4.5)) {
    const l = hypot(g.x - x0, g.y - y0) || 1;
    const ux = (g.x - x0) / l;
    const uy = (g.y - y0) / l;
    if (uy < 0.5) continue;
    // Not back across the quarterback.
    if (!beside && ux * F.side < -0.1) continue;
    for (let i = 0; i <= n; i++) {
      G[i * 3] = x0 + ux * 5 * i * H;
      G[i * 3 + 1] = y0 + uy * 5 * i * H;
    }
    const back = Math.max(0, (x0 - g.x) * dir);
    if (back > 1.5) continue;
    const c = cost(G, bodies, i0, n, null) + Math.abs(g.x - want) * 1.5 + Math.max(0, (want - g.x) * dir) * 2 + back * 6;
    if (c < low) {
      low = c;
      best = g;
    }
  }
  W.gap = best;
  return best ? { x: best.x, y: best.y + 0.5 } : null;
}

function layLane(W, rb, F) {
  const { state, bodies } = W;
  const K = ROOM.lane;
  const run = rb.route.run;
  const i0 = Math.round(F.out / H);
  const n = Math.min(W.n, W.most - i0);
  const T = runTrack(rb, F.out, n);
  const first = { i: -1 };
  let now = cost(T, bodies, i0, n, first);
  if (first.i < 0 && !W.gap) return;
  const of = first.i >= 0 ? nearest(T, bodies, i0, first.i) : nearest(T, bodies, i0, Math.min(n, 5));
  for (const r of state.receivers) {
    if (r === rb || !r.route || !r.route.run || r.status === "blocking") continue;
    const U = runTrack(r, 0, i0 + n);
    const at = [];
    for (let i = 0; i <= i0 + n; i++) at.push(U[i * 3], U[i * 3 + 1]);
    bodies.push({ id: r.id, at, room: K.mate, w: 0.8, mate: true });
  }
  now = cost(T, bodies, i0, n, first);
  let U = T;
  let changed = false;
  let hold = null;
  if (leaks(rb) && rb.route.pts[rb.route.pts.length - 1].stop) {
    const L = leakLane(W, F, rb, T, i0, n, now);
    if (L) {
      rb.route.pts = L.pts;
      run.around = null;
      run.legs = [{ ...run.legs[0], ax: rb.x, ay: rb.y, f: 0, i: 0, used: 0 }];
      hold = L.hold;
      relay(rb, F, hold);
      U = L.T;
      now = cost(U, bodies, i0, n, first);
      changed = true;
    }
  }
  if (first.i >= 0) {
    const V = bendRound(rb, F, U, bodies, i0, n, now, first, hold);
    if (V) {
      U = V;
      changed = true;
    }
  }
  if (!changed) return;
  let off = 0;
  let side = 1;
  for (let i = 1; i <= n; i++) {
    const d = hypot(U[i * 3] - T[i * 3], U[i * 3 + 1] - T[i * 3 + 1]);
    if (d > off) {
      off = d;
      const hx = T[i * 3] - T[i * 3 - 3];
      const hy = T[i * 3 + 1] - T[i * 3 - 2];
      side = hx * (U[i * 3 + 1] - T[i * 3 + 1]) - hy * (U[i * 3] - T[i * 3]) >= 0 ? 1 : -1;
    }
  }
  F.lane = { x: r3(run.legs[0].bx), y: r3(run.legs[0].by), of };
  if (state.swerves && off > 0.3) state.swerves.push({ id: rb.id, of, t0: r3(F.out), t1: r3(F.out + 1.2), side, off: r3(Math.min(off, 4)) });
}

function nearest(T, bodies, i0, i) {
  let id = null;
  let m = Infinity;
  for (const B of bodies) {
    const d = hypot(T[i * 3] - B.at[(i0 + i) * 2], T[i * 3 + 1] - B.at[(i0 + i) * 2 + 1]);
    if (d < m) {
      m = d;
      id = B.id;
    }
  }
  return id;
}

function relay(rb, F, hold) {
  const run = rb.route.run;
  run.now = F.out;
  rb.breaks = [];
  relayRoute(rb);
  holdLine(run, hold);
  run.now = 0;
  if (Number.isFinite(run.readyT) && run.readyT < F.out) run.readyT = r3(F.out);
}

// He holds his line through the gap before he bends out of it.
function holdLine(run, hold) {
  const L = run.legs[0];
  const N = run.legs[1];
  if (!N || !L.hold || hold == null) return;
  const most = Math.max(0.4, L.l - hold);
  if (L.lead <= most) return;
  L.lead = most;
  N.used = most;
  L.lat = N.lat = Math.max(L.lat, ROOM.lane.lat);
}

// A checkdown through whichever gap is open: the corner he bends at moves
// across the line, and his spot a little with it when it must.
function leakLane(W, F, rb, T, i0, n, now) {
  const { state, bodies } = W;
  const K = ROOM.lane;
  const route = rb.route;
  const run = route.run;
  const pts = route.pts;
  const last = pts.length - 1;
  const E = pts[last];
  const L0 = run.legs[0];
  const cx0 = run.legs.length > 1 ? L0.bx : pts[last - 1].x;
  const cy0 = run.legs.length > 1 ? L0.by : pts[last - 1].y;
  const dir = E.x >= rb.x ? 1 : -1;
  const top = END_LINE_OPP - 1.5;
  const edge = (x) => clamp(x, run.edge, FIELD_WIDTH - run.edge);
  const way0 = hypot(cx0 - rb.x, cy0 - rb.y) + hypot(E.x - cx0, E.y - cy0);
  const v = Math.max(3.5, hypot(rb.vx, rb.vy));
  const gaps = gapsIn(state, bodies, i0, W.most, rb.x, rb.y, v);
  if (W.gap) gaps.push(W.gap);
  // Yards he has covered by each sample on the drawn way.
  const gone = [0];
  for (let i = 1; i <= n; i++) gone.push(gone[i - 1] + hypot(T[i * 3] - T[i * 3 - 3], T[i * 3 + 1] - T[i * 3 - 2]));
  const G = new Array((n + 1) * 3).fill(0);
  const guess = (cx, cy, ex, ey, hold) => {
    const l1 = hypot(cx - rb.x, cy - rb.y) || 1;
    const l2 = hypot(ex - cx, ey - cy) || 1;
    const ux = (cx - rb.x) / l1;
    const uy = (cy - rb.y) / l1;
    const wx = (ex - cx) / l2;
    const wy = (ey - cy) / l2;
    const arc = Math.max(0.4, Math.min(l1 - hold, l2 * 0.7, 3.5));
    for (let i = 0; i <= n; i++) {
      const s = gone[i];
      let x;
      let y;
      if (s < l1 - arc) {
        x = rb.x + ux * s;
        y = rb.y + uy * s;
      } else if (s > l1 + arc) {
        const q = Math.min(l2, s - l1);
        x = cx + wx * q;
        y = cy + wy * q;
      } else {
        const u = (s - (l1 - arc)) / (2 * arc);
        x = lerp(cx - ux * arc * (1 - u), cx + wx * arc * u, u);
        y = lerp(cy - uy * arc * (1 - u), cy + wy * arc * u, u);
      }
      G[i * 3] = x;
      G[i * 3 + 1] = y;
    }
    return cost(G, bodies, i0, n, null);
  };
  const list = [];
  for (const g of gaps) {
    const gl = hypot(g.x - rb.x, g.y - rb.y) || 1;
    const ux = (g.x - rb.x) / gl;
    const uy = (g.y - rb.y) / gl;
    if (uy < 0.4 || (g.x - rb.x) * dir < -1.5) continue;
    for (const past of [1.2, 2.4]) {
      const cx = g.x + ux * past;
      const cy = Math.min(top - 1, g.y + uy * past);
      const hold = gl + 0.6;
      for (const [eo, ed] of [[0, 0], [2, 0.5]]) {
        const ex = edge(dir * Math.max(dir * (E.x + dir * eo), dir * (cx + dir * 3)));
        const ey = Math.min(top, Math.max(E.y + ed, cy + 1.2));
        const way = hypot(cx - rb.x, cy - rb.y) + hypot(ex - cx, ey - cy);
        const own = hypot(cx - cx0, cy - cy0) * K.move + hypot(ex - E.x, ey - E.y) * K.end + Math.max(0, way - way0) * K.late;
        list.push({ g, cx, cy, ex, ey, hold, own, guess: own + guess(cx, cy, ex, ey, hold) });
      }
    }
  }
  // Or out underneath the end of the line.
  for (const [o, up] of [[4.5, 1.2], [5.5, 2.2]]) {
    const cx = rb.x + dir * o;
    const cy = rb.y + up;
    const ex = edge(dir * Math.max(dir * (E.x + dir * 1.5), dir * (cx + dir * 2.5)));
    const ey = E.y;
    const hold = o * 0.6;
    const way = hypot(cx - rb.x, cy - rb.y) + hypot(ex - cx, ey - cy);
    const own = hypot(cx - cx0, cy - cy0) * K.move + hypot(ex - E.x, ey - E.y) * K.end + Math.max(0, way - way0) * K.late + 2;
    list.push({ g: { x: cx }, cx, cy, ex, ey, hold, own, guess: own + guess(cx, cy, ex, ey, hold) });
  }
  list.sort((a, b) => a.guess - b.guess);
  const gh = { x: rb.x, y: rb.y, vx: rb.vx, vy: rb.vy, attrs: rb.attrs, fatigue: rb.fatigue, held: 1, faceTarget: null, startAt: rb.startAt, route: { ...route, run: { ...run, around: null } } };
  const gr = gh.route.run;
  const lay = (c) => {
    gh.route.pts = pts.map((p, i) => (i === last ? { ...p, x: c.ex, y: c.ey } : { ...p, x: c.cx, y: c.cy }));
    gr.legs = [{ ...L0, ax: rb.x, ay: rb.y, f: 0, i: 0, used: 0 }];
    relayRoute(gh);
    holdLine(gr, c.hold);
    c.T = runTrack(gh, F.out, n);
    return cost(c.T, bodies, i0, n, null);
  };
  let best = null;
  let low = now;
  const seen = new Map();
  let tried = 0;
  for (const c of list) {
    if (tried >= K.tries || c.own >= low) break;
    const m = seen.get(c.g) || 0;
    if (m >= 2) continue;
    seen.set(c.g, m + 1);
    tried++;
    const h = lay(c);
    if (h + c.own < low) {
      low = h + c.own;
      best = { ...c, h, pts: gh.route.pts };
    }
    if (h === 0 && tried >= 2) break;
  }
  // A touch either way, should the gap be tight.
  if (best && best.h > 0) {
    const c0 = best;
    for (const dx of [-0.35, 0.35, -0.7, 0.7]) {
      const c = { ...c0, cx: c0.cx + dx };
      const h = lay(c);
      if (h + c.own < low) {
        low = h + c.own;
        best = { ...c, h, pts: gh.route.pts };
      }
    }
  }
  return best;
}

// Any other route bends off its line past the bodies in it.
function bendRound(rb, F, T, bodies, i0, n, now, first, hold) {
  const K = ROOM.lane;
  const run = rb.route.run;
  const bumps = run.around ? run.around.bumps.slice() : [];
  let U = T;
  let changed = false;
  for (let round = 0; round < 2 && first.i >= 0; round++) {
    const i = first.i;
    const a = Math.max(0, i - 1);
    const b = Math.min(n, i + 2);
    let hx = U[b * 3] - U[a * 3];
    let hy = U[b * 3 + 1] - U[a * 3 + 1];
    const hl = hypot(hx, hy) || 1;
    hx /= hl;
    hy /= hl;
    const s0 = U[i * 3 + 2];
    let best = null;
    let low = now;
    for (const sg of [1, -1]) {
      for (const sh of K.shifts) {
        const own = sh * 1.2;
        if (own >= low) break;
        const bb = Math.max(0.4, s0 - 0.5);
        const B = { a: Math.max(-1, bb - Math.max(1.2, sh * 1.6)), b: bb, c: s0 + 1.5, d: s0 + 3 + sh * 2, x: -hy * sh * sg, y: hx * sh * sg };
        const V = runTrack(rb, F.out, n, aroundOf([...bumps, B]));
        const h = cost(V, bodies, i0, n, null);
        if (h + own < low) {
          low = h + own;
          best = { B, V };
        }
        if (h === 0) break;
      }
    }
    if (!best) break;
    bumps.push(best.B);
    U = best.V;
    now = cost(U, bodies, i0, n, first);
    changed = true;
  }
  if (!changed) return null;
  run.around = aroundOf(bumps);
  relay(rb, F, hold);
  return U;
}

// A checkdown's way out found again as he runs, from where he is. `bodies`
// as above, sampled from now. True when he took another.
export function relayLeak(state, rb, T, bodies, n, tries, stuck) {
  const route = rb.route;
  const run = route.run;
  const pts = route.pts;
  const last = pts.length - 1;
  if (!leaks(rb) || !pts[last].stop || run.idle || !rb.breaks) return false;
  const K = ROOM.lane;
  const E = pts[last];
  const dir = E.x >= rb.x ? 1 : -1;
  const top = END_LINE_OPP - 1.5;
  const edge = (x) => clamp(x, run.edge, FIELD_WIDTH - run.edge);
  const v = Math.max(3, hypot(rb.vx, rb.vy));
  const gone = [0];
  for (let i = 1; i <= n; i++) gone.push(gone[i - 1] + Math.max(Math.min(0.5, 0.15 + i * 0.05), hypot(T[i * 3] - T[i * 3 - 3], T[i * 3 + 1] - T[i * 3 - 2])));
  const G = new Array((n + 1) * 3).fill(0);
  const list = [];
  const add = (cx, cy, ex, ey, hold, extra) => {
    const l1 = hypot(cx - rb.x, cy - rb.y) || 1;
    const l2 = hypot(ex - cx, ey - cy) || 1;
    for (let i = 0; i <= n; i++) {
      const s = gone[i];
      const u = Math.min(1, s / l1);
      const w = clamp((s - l1) / l2, 0, 1);
      G[i * 3] = s < l1 ? lerp(rb.x, cx, u) : lerp(cx, ex, w);
      G[i * 3 + 1] = s < l1 ? lerp(rb.y, cy, u) : lerp(cy, ey, w);
    }
    const own = hypot(ex - E.x, ey - E.y) * K.end * 0.6 + (l1 + l2) * 0.3 + extra;
    list.push({ cx, cy, ex, ey, hold, own, guess: own + cost(G, bodies, 0, n, null) });
  };
  for (const g of gapsIn(state, bodies, 0, n, rb.x, rb.y, v)) {
    const gl = hypot(g.x - rb.x, g.y - rb.y) || 1;
    const ux = (g.x - rb.x) / gl;
    const uy = (g.y - rb.y) / gl;
    if (uy < 0.3 || gl < 1.2) continue;
    const d = (g.x - rb.x) * dir < -1.5 ? -dir : dir;
    const cx = g.x + ux * 1.8;
    const cy = Math.min(top - 1, g.y + uy * 1.8);
    const ex = edge(d === dir ? dir * Math.max(dir * E.x, dir * (cx + dir * 3)) : cx + d * 4);
    add(cx, cy, ex, Math.min(top, Math.max(E.y, cy + 1.2)), gl + 0.5, d === dir ? 0 : 6);
  }
  // Out underneath the end of the line, either way.
  for (const d of [dir, -dir]) {
    for (const [o, up] of [[4, 0.4], [5, 1.6]]) {
      const cx = edge(rb.x + d * o);
      const cy = rb.y + up;
      add(cx, cy, edge(cx + d * 3), Math.min(top, Math.max(E.y - 1.5, cy + 3)), o * 0.7, d === dir ? 2 : 7);
    }
  }
  list.sort((a, b) => a.guess - b.guess);
  const seed = () => [{ ...run.legs[run.k], ax: rb.x, ay: rb.y, f: 0, i: 0, used: 0, b: -1 }];
  const gh = { x: rb.x, y: rb.y, vx: rb.vx, vy: rb.vy, attrs: rb.attrs, fatigue: rb.fatigue, held: 1, faceTarget: null, startAt: rb.startAt, route: { ...route, idx: 0, run: { ...run, k: 0, cutT: -9, around: null, give: null, cut: null } } };
  const gr = gh.route.run;
  let best = null;
  let low = cost(T, bodies, 0, n, null) * ROOM.way.gain + (stuck ? 12 : 0);
  for (let i = 0; i < Math.min(tries, list.length); i++) {
    const c = list[i];
    if (c.own >= low) continue;
    gh.route.pts = pts.map((p, j) => (j === last ? { ...p, x: c.ex, y: c.ey } : { ...p, x: c.cx, y: c.cy }));
    gr.legs = seed();
    relayRoute(gh);
    holdLine(gr, c.hold);
    const h = cost(runTrack(gh, state.t, n), bodies, 0, n, null);
    if (h + c.own < low) {
      low = h + c.own;
      best = { c, pts: gh.route.pts };
    }
    if (h === 0) break;
  }
  if (!best) return false;
  if (run.cut != null) {
    const b = rb.breaks[run.legs[run.cut].b];
    if (b && b.off == null) b.made = true;
  }
  route.pts = best.pts;
  route.idx = 0;
  run.legs = seed();
  run.k = 0;
  run.cutT = -9;
  run.cut = null;
  run.around = null;
  run.give = null;
  run.now = state.t;
  relayRoute(rb);
  holdLine(run, best.c.hold);
  if (stuck) plant(run, best.c.hold);
  return true;
}

export const wayCost = cost;

// Any other route held up in the backfield: laid again from where he is,
// with the cut ahead moved over so that he goes through an open gap, or,
// on a route out to the flat, under the end of the line.
export function relayCut(state, rb, T, bodies, n, tries, stuck = true) {
  const route = rb.route;
  const run = route.run;
  const L = run.legs[run.k];
  const N = run.legs[run.k + 1];
  if (!rb.breaks || !L || L.back || L.up || run.idle || run.jet || run.cut != null || route.key === "wheel" || route.key === "swing") return false;
  const pts = route.pts;
  const last = pts.length - 1;
  const from = L.f ?? L.i;
  const carry = !N ? !!L.wall && !pts[last].stop : N.i === last && !!N.wall && !pts[last].stop;
  if (!N && !L.wall) return false;
  const to = carry ? last : L.j;
  const edge = run.outlet ? run.edge : 1.5;
  const arc = !!N && (route.key === "flat" || route.key === "arrow");
  const reach = Math.max(1.5, L.l - (rb.x - L.ax) * L.ux - (rb.y - L.ay) * L.uy);
  const seed = () => run.legs.slice(0, run.k).concat([{ ...L, ax: rb.x, ay: rb.y, used: 0 }]);
  // (Held up, he plants first: what carried him back is gone.)
  const keep = stuck ? 0.3 : 1;
  const gh = { x: rb.x, y: rb.y, vx: rb.vx * keep, vy: rb.vy * keep, attrs: rb.attrs, fatigue: rb.fatigue, held: 1, faceTarget: null, startAt: rb.startAt, route: { ...route, run: { ...run, around: null, give: null, now: state.t } } };
  const gr = gh.route.run;
  const gone = [0];
  for (let i = 1; i <= n; i++) gone.push(gone[i - 1] + Math.max(Math.min(0.5, 0.15 + i * 0.05), hypot(T[i * 3] - T[i * 3 - 3], T[i * 3 + 1] - T[i * 3 - 2])));
  const G = new Array((n + 1) * 3).fill(0);
  const list = [];
  const ex = N ? L.bx : rb.x + L.ux * 8;
  const ey = N ? L.by : rb.y + L.uy * 8;
  const span = N ? reach : 8;
  const add = (dx, dy, hold, own, under) => {
    const l = hypot(ex + dx - rb.x, ey + dy - rb.y) || 1;
    for (let i = 0; i <= n; i++) {
      const s = Math.min(gone[i], l);
      const q = N ? Math.max(0, gone[i] - l) : 0;
      G[i * 3] = rb.x + ((ex + dx - rb.x) / l) * s + (N ? N.ux * q : 0);
      G[i * 3 + 1] = rb.y + ((ey + dy - rb.y) / l) * s + (N ? N.uy * q : 0);
    }
    list.push({ dx, dy, hold, own, under, guess: own + cost(G, bodies, 0, n, null) });
  };
  if (stuck) add(0, 0, 0, 0, false);
  for (const g of gapsIn(state, bodies, 0, n, rb.x, rb.y, 3)) {
    const gl = hypot(g.x - rb.x, g.y - rb.y) || 1;
    const ux = (g.x - rb.x) / gl;
    const uy = (g.y - rb.y) / gl;
    if (uy < 0.35 || gl < 1 || (arc && ux * N.ux < -0.1)) continue;
    const far = Math.max(span, gl + 1.5);
    const dx = clamp(rb.x + ux * far - ex, -5, 5);
    add(dx, N ? clamp(rb.y + uy * far - ey, -1.5, 1.5) : 0, gl + 0.3, Math.abs(dx) * 1.2, false);
  }
  if (arc) {
    const d = N.ux < 0 ? -1 : 1;
    for (const [o, up] of [[4, 0.3], [4.5, 1.5], [5, 3]]) add(rb.x + d * o - ex, Math.min(ey, rb.y + up) - ey, 1, 3, true);
  }
  list.sort((a, b) => a.guess - b.guess);
  let best = null;
  let low = stuck ? cost(T, bodies, 0, n, null) + 12 : cost(T, bodies, 0, n, null) * 0.6;
  let tried = 0;
  for (const c of list) {
    if (tried >= tries + 1) break;
    if (c.own >= low) continue;
    gh.route.pts = pts.map((p, j) => (j >= from && j <= to ? { ...p, x: clamp(p.x + c.dx, edge, FIELD_WIDTH - edge), y: Math.min(END_LINE_OPP - 1.5, p.y + c.dy) } : p));
    gr.legs = seed();
    relayRoute(gh);
    const M = gr.legs[run.k];
    if (!M || (!c.under && M.uy < 0.2) || (!c.under && N && (c.dx || c.dy) && Math.abs(M.turn - L.turn) > 0.8)) continue;
    tried++;
    plant(gr, c.hold, stuck);
    const h = cost(runTrack(gh, state.t, n), bodies, 0, n, null);
    if (h + c.own < low) {
      low = h + c.own;
      best = { c, pts: gh.route.pts };
    }
    if (h === 0) break;
  }
  if (!best) return false;
  route.pts = best.pts;
  run.legs = seed();
  run.around = null;
  run.give = null;
  run.now = state.t;
  relayRoute(rb);
  plant(run, best.c.hold, stuck);
  return true;
}

// He plants and goes the new way, holding his line through the gap.
function plant(run, hold, feet = true) {
  const L = run.legs[run.k];
  const N = run.legs[run.k + 1];
  L.lat = Math.max(L.lat, ROOM.lane.lat);
  if (feet) L.pivot = true;
  run.cutT = run.now;
  if (!N || !L.hold || !hold) return;
  const most = Math.max(0.4, L.l - hold);
  if (L.lead > most) L.lead = N.used = most;
}
