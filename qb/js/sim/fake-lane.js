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
  if (!roomy(state) || !ROOM.lane.on || !F || !F.rb || !shaped(state)) return null;
  clearFor(state, F);
  if (!F.held) return null;
  const K = ROOM.lane;
  const n = Math.round(K.span / H);
  const most = Math.round((F.t + 0.5) / H) + n;
  const bodies = forecast(state, most).map((B) => ({ id: B.id, at: B.at, room: B.qb ? K.qb : K.room, w: B.qb ? 1.5 : 1, qb: !!B.qb }));
  const W = { state, bodies, n, most, gap: null };
  return { aim: (rb, F, beside) => aimFor(W, rb, F, beside), lay: (rb, F) => layLane(W, rb, F), exit: (rb, F, L, lay, clear) => exitFor(W, rb, F, L, lay, clear) };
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
  const wheels = K.wheel.on && rb.route.key === "wheel" && !F.cross && F.kind === "drop" && rb.route.pts.length === 4 && run.legs.length >= 2 && !run.legs[0].end;
  if (wheels) for (const B of bodies) if (!B.qb) B.room = K.wheel.room;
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
  if (wheels) {
    const L = first.i >= 0 ? wheelLane(W, F, rb, T, i0, n, now) : null;
    if (L) {
      rb.route.pts = L.pts;
      run.around = null;
      run.legs = [{ ...run.legs[0], ax: rb.x, ay: rb.y, f: 0, i: 0, used: 0 }];
      relay(rb, F, null);
      tighten(rb, L);
      U = L.T;
      changed = true;
    }
    // (A bend off a sweep would carry him wide of it.)
    first.i = -1;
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

// The biggest change of speed in a tick on a laid fake.
function jolt(M) {
  let most = 0;
  let vx = 0;
  let vy = 0;
  for (let i = 1; i < M.xs.length; i++) {
    const wx = (M.xs[i] - M.xs[i - 1]) * 60;
    const wy = (M.ys[i] - M.ys[i - 1]) * 60;
    most = Math.max(most, hypot(wx - vx, wy - vy));
    vx = wx;
    vy = wy;
  }
  return most;
}

// Corners tried from there: yards out from the ball and past the line.
const CORNERS = [[7.2, 2.5], [6, 3.5], [5, 5], [8.5, 1.5]];

// The way a wheel from the gun comes out of the mesh: the drawn one while
// it is clear, else the one that leaves him clearest of the line.
function exitFor(W, rb, F, L, lay, clear) {
  const K = ROOM.lane.wheel;
  if (!K.on) return L;
  const { state, most } = W;
  const bodies = W.bodies.filter((B) => !B.qb).map((B) => ({ ...B, room: K.snug }));
  const i0 = Math.round(F.t / H);
  const n = Math.min(10, most - i0);
  const G = new Array((n + 1) * 3).fill(0);
  const s = F.side;
  // The best he can do from where `M` leaves him, over a few corners.
  const rate = (M) => {
    const g = M.g;
    const out = (g.x - state.ballX) * s;
    let best = { c: Infinity, y: 0, all: Infinity };
    for (const [o, up] of CORNERS) {
      const cx = state.ballX + s * Math.max(o, out + 2);
      const cy = state.los + up;
      let x = g.x;
      let y = g.y;
      let vx = g.vx;
      let vy = g.vy;
      let t = M.out;
      for (let i = 0; i <= n; i++) {
        const at = (i0 + i) * H;
        const k = Math.round(at * 60);
        if (k < M.xs.length) {
          G[i * 3] = M.xs[k];
          G[i * 3 + 1] = M.ys[k];
          continue;
        }
        while (t < at - 1e-6) {
          const h = 1 / 30;
          const l = hypot(cx - x, cy - y) || 1;
          const v = Math.min(7.5, hypot(vx, vy) + 4 * h);
          let ex = ((cx - x) / l) * v - vx;
          let ey = ((cy - y) / l) * v - vy;
          const e = hypot(ex, ey);
          const lim = 7 * h;
          if (e > lim) {
            ex *= lim / e;
            ey *= lim / e;
          }
          vx += ex;
          vy += ey;
          x += vx * h;
          y += vy * h;
          t += h;
        }
        G[i * 3] = x;
        G[i * 3 + 1] = y;
      }
      const c = cost(G, bodies, i0, n, null);
      const all = c - (y - state.los) * K.exit;
      if (all < best.all) best = { c, y, all };
    }
    return best;
  };
  const was = rate(L);
  if (was.c === 0) return L;
  let best = L;
  let low = was.all;
  // Steepest first: the first that is clear enough will do.
  for (const [at, deg, v, x, y, hold] of K.ways) {
    const M = lay({ at, deg, v, x, y, hold, feet: K.feet });
    if (M.near < clear || jolt(M) > K.jolt) continue;
    const r = rate(M);
    if (r.c <= K.ok) return M;
    if (r.all < low) {
      low = r.all;
      best = M;
    }
  }
  return best;
}

// Through a gap he holds his line to it and turns up hard past it.
function tighten(g, c) {
  const run = g.route.run;
  const L = run.legs[0];
  const N = run.legs[1];
  const K = ROOM.lane.wheel;
  if (K.pace && c.more) {
    for (const M of run.legs) M.v += g.attrs.speed * c.more;
    L.drive = Math.max(L.drive, 1.2);
  }
  if (!N || !L.hold || !c.hold) return;
  const most = Math.max(0.6, L.l - c.hold);
  if (L.lead > most) {
    L.lead = most;
    N.used = most;
  }
  L.lat = N.lat = Math.max(L.lat, g.attrs.lat * K.lat);
  L.build = true;
}

// A wheel whose sweep runs into the line moves its corner: up through an
// open gap and drifting out past it, or out under the end of the line.
function wheelLane(W, F, rb, T, i0, n, now) {
  const { state, bodies } = W;
  const K = ROOM.lane.wheel;
  const route = rb.route;
  const run = route.run;
  const pts = route.pts;
  const L0 = run.legs[0];
  const L1 = run.legs[1];
  const s = F.side;
  const top = Math.min(END_LINE_OPP - 4, pts[2].y - 2);
  const edge = (x) => clamp(x, 4, FIELD_WIDTH - 4);
  const v = Math.max(3, hypot(rb.vx, rb.vy));
  const drift0 = clamp((L1.ux * s) / Math.max(0.5, L1.uy), 0, K.drift);
  const gone = [0];
  for (let i = 1; i <= n; i++) gone.push(gone[i - 1] + hypot(T[i * 3] - T[i * 3 - 3], T[i * 3 + 1] - T[i * 3 - 2]));
  const G = new Array((n + 1) * 3).fill(0);
  const y0 = T[n * 3 + 1];
  const x0 = T[n * 3];
  const own = (U, ux, uy) => Math.max(0, y0 - U[n * 3 + 1]) * K.deep + Math.abs(U[n * 3] - x0) * K.wide + Math.max(0, 0.95 - (ux * rb.vx + uy * rb.vy) / v) * v * K.turn;
  const list = [];
  const offer = (cx, cy, drift, hold = 0) => {
    cx = edge(cx);
    cy = Math.min(top, cy);
    const l1 = hypot(cx - rb.x, cy - rb.y);
    if (l1 < 2.5) return;
    const ux = (cx - rb.x) / l1;
    const uy = (cy - rb.y) / l1;
    if (uy < 0.4) return;
    const wl = hypot(drift, 1);
    const wx = (s * drift) / wl;
    const wy = 1 / wl;
    const c = ux * wx + uy * wy;
    // A sweep he keeps his speed through.
    if (c < 0.45) return;
    const tan = Math.sqrt(Math.max(0, (1 - c) / (1 + c)));
    const arc = Math.max(0.4, Math.min(hold ? l1 - hold : l1 * 0.9, 8, 10 * tan));
    for (let i = 0; i <= n; i++) {
      const q = gone[i];
      if (q < l1 - arc) {
        G[i * 3] = rb.x + ux * q;
        G[i * 3 + 1] = rb.y + uy * q;
      } else if (q > l1 + arc) {
        G[i * 3] = cx + wx * (q - l1);
        G[i * 3 + 1] = cy + wy * (q - l1);
      } else {
        const u = (q - (l1 - arc)) / (2 * arc);
        G[i * 3] = lerp(cx - ux * arc * (1 - u), cx + wx * arc * u, u);
        G[i * 3 + 1] = lerp(cy - uy * arc * (1 - u), cy + wy * arc * u, u);
      }
    }
    list.push({ cx, cy, drift, ux, uy, hold, guess: cost(G, bodies, i0, n, null) + own(G, ux, uy) });
  };
  // Through a gap, on along that line before he turns up.
  for (const g of gapsIn(state, bodies, i0, W.most, rb.x, rb.y, v)) {
    for (const o of g.w > 1.8 ? [0, -0.3, 0.3] : [0]) {
      const gx = g.x + o - rb.x;
      const gy = g.y - rb.y;
      const gl = hypot(gx, gy) || 1;
      if ((gx / gl) * s < 0.15) continue;
      for (const past of [1.5, 3, 4.5]) {
        const cx = g.x + o + (gx / gl) * past;
        const cy = g.y + (gy / gl) * past;
        const back = clamp(((L0.bx - cx) * s) / 12, drift0, K.drift);
        offer(cx, cy, back, past < 4 ? gl : 0);
      }
    }
  }
  // Or the drawn corner moved.
  for (const [o, up] of [[-1, 1], [-2, 2], [-3, 2], [-1, 2.5], [1, 0], [2, 0], [1.5, -1], [3, -1], [2, 1.5], [0, -1.5], [0, 1.5]]) offer(L0.bx + s * o, L0.by + up, drift0);
  list.sort((a, b) => a.guess - b.guess);
  const gh = { x: rb.x, y: rb.y, vx: rb.vx, vy: rb.vy, attrs: rb.attrs, fatigue: rb.fatigue, held: 1, faceTarget: null, startAt: rb.startAt, route: { ...route, run: { ...run, around: null } } };
  const gr = gh.route.run;
  let best = null;
  let low = now;
  let tried = 0;
  for (const c of list) {
    if (tried >= K.tries) break;
    tried++;
    const len = Math.max(1, pts[3].y - c.cy);
    const room = (s > 0 ? FIELD_WIDTH - c.cx : c.cx) - 1.5;
    const k = Math.min(c.drift, Math.max(0, room) / len);
    gh.route.pts = pts.map((p, i) => (i === 0 ? { ...p, x: lerp(rb.x, c.cx, 0.5), y: lerp(rb.y, c.cy, 0.5) } : i === 1 ? { ...p, x: c.cx, y: c.cy } : { ...p, x: c.cx + s * (p.y - c.cy) * k }));
    gr.legs = [{ ...L0, ax: rb.x, ay: rb.y, f: 0, i: 0, used: 0 }];
    relayRoute(gh);
    if (gr.legs.length < 2 || gr.legs[0].end) continue;
    tighten(gh, c);
    const U = runTrack(gh, F.out, n);
    const h = cost(U, bodies, i0, n, null);
    const all = h + own(U, c.ux, c.uy);
    if (all < low) {
      low = all;
      best = { ...c, pts: gh.route.pts, T: U, more: 0 };
    }
    if (h === 0 && tried >= 3) break;
  }
  // The depth a way round costs he runs back.
  const lost = best ? y0 - best.T[n * 3 + 1] : 0;
  if (K.pace && lost > 0.3) {
    const more = Math.min(K.pace, lost * 0.05);
    gh.route.pts = best.pts;
    gr.legs = [{ ...L0, ax: rb.x, ay: rb.y, f: 0, i: 0, used: 0 }];
    relayRoute(gh);
    tighten(gh, { ...best, more });
    const U = runTrack(gh, F.out, n);
    if (cost(U, bodies, i0, n, null) <= cost(best.T, bodies, i0, n, null) + 2) best = { ...best, T: U, more };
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
