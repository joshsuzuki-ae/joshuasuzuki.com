// A back releasing out of the backfield once bodies are solid. As he goes
// he looks at where the linemen and rushers really are, and when his way
// through them has closed he takes another: a checkdown through whichever
// gap is open, any other route a step to one side. The way he takes is
// part of his route, so whoever predicts him sees it too. Caught under a
// pair coming back at him, the pair gives way and he is not carried
// backward.
//
// `r.route.run.out`: { at, n, ex, ey, dir } for a back watched on his way
// out. `at` is when he looks next, `n` how often he has changed his way,
// (ex, ey) where his route was drawn to end, `dir` the way across it goes.

import { clamp, lerp } from "./geom.js";
import { hypot } from "./math.js";
import { FIELD_WIDTH, END_LINE_OPP } from "./field.js";
import { runStep, aroundOf, relayRoute } from "./route-run.js";
import { brake } from "./players.js";
import { gapOf } from "./solid-read.js";
import { ROOM } from "./backfield-room.js";

const H = 0.1;
const N = 11; // samples looked ahead
const ROW = (N + 1) * 2;
const r3 = (v) => Math.round(v * 1000) / 1000;

// Scratch for one call.
const MEN = [];
const AT = []; // x, y of each man at each sample
const RAD = [];
const WT = [];
const GONE = new Array(N + 1).fill(0);
const G = new Array((N + 1) * 3).fill(0);
const FIRST = { i: -1, m: -1 };
let count = 0;
let skip = 0; // the quarterback counts, but alone sends nobody another way

const inLine = (p) => p.pos === "OL" || (p.status === "blocking" && !!p.block) || (!!p.rush && p.rush.phase !== "dropped") || p.solid.tie !== null;
const loose = (state, p) => state.phase === "live" && !!p.rush && p.rush.phase === "free" && p.solid.tie === null;
const WIDE = new Set(["flat", "arrow", "swing"]);
const leaks = (r) => r.route.key === "checkdown" && r.route.pts.length >= 3 && !!r.route.pts[r.route.pts.length - 1].stop;
const passing = (state) => (state.phase === "live" || state.phase === "air") && !state.qbRunner && !state.runFit && !(state.scramble && state.t - state.scramble.t0 > 0.3);

// The backs this snap watches out of the backfield.
export function releasers(state) {
  const d = state.drop;
  if (!ROOM.out.on || !d || d.run || d.rpo || d.option || d.shovel || state.screen || state.rpoRun || !state.receivers) return null;
  let ids = null;
  for (const r of state.receivers) {
    const run = r.route && r.route.run;
    if (r.pos !== "RB" && r.pos !== "FB") continue;
    if (!run || run.left || r.jetSnap || r.screenBlock || r.status === "blocking" || !run.legs.length) continue;
    if (run.y0 > state.los - 2 || Math.abs(run.x0 - state.ballX) > 7) continue;
    const L = run.legs[0];
    const Z = run.legs[run.legs.length - 1];
    const pts = r.route.pts;
    const E = pts[pts.length - 1];
    if (Z.by < state.los + 1 && E.y < state.los + 1) continue;
    // Flats and swings go out round the end on their own.
    if (!leaks(r) && (L.uy < ROOM.out.up || WIDE.has(r.route.key))) continue;
    run.out = { at: 0, n: 0, ex: E.x, ey: E.y, dir: (leaks(r) ? E.x : L.bx + (L.bx - L.ax) * 0.1) >= run.x0 ? 1 : -1 };
    (ids || (ids = [])).push(r.id);
  }
  return ids;
}

// Whether `r` is a back on his way out now.
function releasing(state, r) {
  const run = r.route.run;
  if (run.left || run.chase || r.screenBlock || (r.status !== "route" && r.status !== "check")) return false;
  return r.solid.role === 0 && r.y < state.los + ROOM.out.deep;
}

// ------------------------------------------------------------ looking ahead

function add(state, r, o, w, room, damp) {
  const dx = o.x - r.x;
  const dy = o.y - r.y;
  if (dx > 8 || dx < -8 || dy > 8 || dy < -2.5) return;
  const base = count * ROW;
  MEN[count] = o;
  RAD[count] = gapOf(r, o) + room;
  WT[count] = w;
  let vx = o.vx;
  let vy = o.vy;
  if (loose(state, o)) {
    // A rusher through comes at the quarterback.
    const qx = state.qb.x - o.x;
    const qy = state.qb.y - o.y;
    const q = hypot(qx, qy) || 1;
    const v = Math.max(4.5, hypot(vx, vy));
    vx = lerp(vx, (qx / q) * v, 0.6);
    vy = lerp(vy, (qy / q) * v, 0.6);
  }
  for (let i = 0; i <= N; i++) {
    const t = i * H;
    const f = t / (1 + t / damp);
    AT[base + i * 2] = o.x + vx * f;
    AT[base + i * 2 + 1] = o.y + vy * f;
  }
  count++;
}

function gather(state, r) {
  const K = ROOM.out;
  count = 0;
  add(state, r, state.qb, 1.5, K.qb, 0.8);
  skip = count;
  const O = state.offense;
  for (let i = 0; i < O.length; i++) {
    const o = O[i];
    if (o === r || o === state.qb || !o.solid) continue;
    if (inLine(o)) add(state, r, o, 1, K.room, K.damp);
    else add(state, r, o, 0.6, 0, 1.5);
  }
  const D = state.rushers || [];
  for (let i = 0; i < D.length; i++) {
    const o = D[i];
    if (!o.solid || !inLine(o)) continue;
    const free = loose(state, o);
    add(state, r, o, free ? 1.5 : 1, free ? K.room + 0.15 : K.room, free ? 2 : o.solid.tie !== null ? K.damp : 1.2);
  }
}

// What track T costs in bodies. `first` takes the first sample inside the
// room wanted of a man in the line.
function cost(T, first) {
  let sum = 0;
  if (first) first.i = first.m = -1;
  for (let m = 0; m < count; m++) {
    const base = m * ROW;
    const room = RAD[m];
    let worst = 0;
    let all = 0;
    for (let i = 1; i <= N; i++) {
      const dx = T[i * 3] - AT[base + i * 2];
      if (dx > room || dx < -room) continue;
      const dy = T[i * 3 + 1] - AT[base + i * 2 + 1];
      const d2 = dx * dx + dy * dy;
      if (d2 >= room * room) continue;
      // Nearer trouble counts for more.
      const pen = (room - Math.sqrt(d2)) * (1.2 - i * 0.05);
      if (pen > worst) worst = pen;
      all += pen;
      if (first && WT[m] >= 1 && m >= skip && (first.i < 0 || i < first.i)) {
        first.i = i;
        first.m = m;
      }
    }
    if (worst) sum += (worst + worst * worst * 4 + all * 0.05) * WT[m];
  }
  return sum * ROOM.out.hit;
}

// Whether a man in the line could be in his way soon: a rough look along
// the way he is headed.
function anyNear(state, r, run) {
  const L = run.legs[run.k];
  const v = hypot(r.vx, r.vy);
  const ux = v > 2 ? r.vx / v : L.ux;
  const uy = v > 2 ? r.vy / v : L.uy;
  const sp = Math.max(v, 3.5);
  for (let k = 0; k < 2; k++) {
    const list = k ? state.rushers : state.blockers;
    if (!list) continue;
    for (let i = 0; i < list.length; i++) {
      const o = list[i];
      const dx = o.x - r.x;
      const dy = o.y - r.y;
      if (dx > 6 || dx < -6 || dy > 7 || dy < -1.5 || o === r) continue;
      const wx = o.vx * 0.7 - ux * sp;
      const wy = o.vy * 0.7 - uy * sp;
      const w2 = wx * wx + wy * wy;
      const tc = w2 > 0.1 ? clamp(-(dx * wx + dy * wy) / w2, 0, 0.9) : 0;
      const mx = dx + wx * tc;
      const my = dy + wy * tc;
      if (mx * mx + my * my < 1.2) return true;
    }
  }
  return false;
}

// ------------------------------------------------------------ each step

export function releaseStep(state, ids) {
  const K = ROOM.out;
  const t = state.t;
  if (!K.on || t > K.until || !passing(state)) return;
  for (let k = 0; k < ids.length; k++) {
    const r = state.byId[ids[k]];
    const run = r && r.solid && r.route && r.route.run;
    const W = run && run.out;
    if (!W || t < W.at || W.n >= K.most || r.y > state.los + 0.5 || !releasing(state, r)) continue;
    if (t < r.startAt - K.early || r.down > 0 || r.held < 1) continue;
    if (state.throwQueue && state.throwQueue.id === r.id) continue;
    W.at = t + K.every;
    const leak = leaks(r);
    const lost = astray(state, r, run, leak);
    if (!lost && !anyNear(state, r, run)) continue;
    gather(state, r);
    look(state, r, run, W, leak, lost);
    for (let m = 0; m < count; m++) MEN[m] = null;
  }
}

// Where `r` will be at each sample, run out in coarser steps than
// runTrack's: x, y and yards along his route.
function ahead(r, t0, around = r.route.run.around) {
  const run = r.route.run;
  const gr = { ...run, around, give: run.give ? { ...run.give, due: false } : null };
  const g = { x: r.x, y: r.y, vx: r.vx, vy: r.vy, attrs: r.attrs, fatigue: r.fatigue, held: 1, faceTarget: null, startAt: r.startAt, route: { pts: r.route.pts, idx: r.route.idx, run: gr } };
  const h = H / 2;
  const T = [g.x, g.y, gr.legs[gr.k].d0 + alongOf(g, gr.legs[gr.k])];
  let t = t0;
  let over = false;
  for (let i = 1; i <= N; i++) {
    for (let k = 0; k < 2; k++) {
      t += h;
      if (!over) {
        const res = runStep(g, t, h);
        over = res !== "run" && res !== "wait";
      }
      if (over) brake(g, h);
      g.x += g.vx * h;
      g.y += g.vy * h;
    }
    const L = gr.legs[gr.k];
    T.push(g.x, g.y, L.d0 + alongOf(g, L));
  }
  return T;
}

function look(state, r, run, W, leak, lost) {
  const K = ROOM.out;
  const t = state.t;
  const T = ahead(r, t);
  const now = cost(T, FIRST);
  const hit = FIRST.i >= 0 && FIRST.i * H <= K.see + 1e-6 && now > K.mind;
  if (!hit && !lost) {
    if (now === 0) W.at = t + K.calm;
    return;
  }
  const of = hit ? MEN[FIRST.m].id : null;
  let U;
  if (leak) {
    for (let i = 1; i <= N; i++) GONE[i] = GONE[i - 1] + hypot(T[i * 3] - T[i * 3 - 3], T[i * 3 + 1] - T[i * 3 - 2]);
    // Held up, the yards he would cover once free.
    if (GONE[N] < 2.5) {
      let v = Math.max(1, hypot(r.vx, r.vy));
      const wait = Math.max(0, r.startAt - t);
      for (let i = 1; i <= N; i++) {
        if (i * H > wait) v = Math.min(run.pace, v + 6 * H);
        GONE[i] = GONE[i - 1] + (i * H > wait ? v * H : 0);
      }
    }
    U = through(state, r, run, W, T, lost ? now + K.lost : now - K.gain, lost);
  } else U = hit ? aside(state, r, run, T, now - K.gain) : null;
  if (!U && lost && !leak) U = regain(state, r, run, now);
  if (!U) {
    W.at = t + K.every * 2;
    return;
  }
  W.n++;
  W.at = t + K.again;
  if (of && state.swerves) {
    let off = 0;
    let side = 1;
    for (let i = 1; i <= N; i++) {
      const ox = U[i * 3] - T[i * 3];
      const oy = U[i * 3 + 1] - T[i * 3 + 1];
      const d = hypot(ox, oy);
      if (d > off) {
        off = d;
        side = (T[i * 3] - T[i * 3 - 3]) * oy - (T[i * 3 + 1] - T[i * 3 - 2]) * ox >= 0 ? 1 : -1;
      }
    }
    if (off > 0.4) state.swerves.push({ id: r.id, of, t0: r3(t), t1: r3(t + 0.8), side, off: r3(Math.min(off, 3)) });
  }
}

// Yards left of leg L that his planned way round lies.
function planned(run, L, along) {
  if (!run.around) return 0;
  const s = L.d0 + Math.max(0, along);
  let x = 0;
  let y = 0;
  for (const B of run.around.bumps) {
    if (s <= B.a || s >= B.d) continue;
    const w = s < B.b ? (s - B.a) / (B.b - B.a) : s <= B.c ? 1 : (B.d - s) / (B.d - B.c);
    x += B.x * w;
    y += B.y * w;
  }
  return y * L.ux - x * L.uy;
}
const alongOf = (r, L) => (r.x - L.ax) * L.ux + (r.y - L.ay) * L.uy;
const offOf = (r, L) => (r.x - L.ax) * -L.uy + (r.y - L.ay) * L.ux;

// Knocked well off his way, or turned across while still deep behind the
// line.
function astray(state, r, run, leak) {
  const K = ROOM.out;
  if (state.t < r.startAt + 0.4 || r.y > state.los - 0.5) return false;
  const L = run.legs[run.k];
  const Gv = run.give;
  const along = alongOf(r, L);
  const off = Math.abs(offOf(r, L) - planned(run, L, along));
  const carried = Gv ? hypot(Gv.x, Gv.y) : 0;
  if (!Gv || state.t - run.cutT < 0.3) return false;
  if (leak) {
    if (L.end) return L.by - r.y > 3 && carried > 0.5 && (off > K.astray || r.vy < 0.5);
    return carried > K.astray && off > K.astray;
  }
  // Past the corner he was making for, on the wrong side of it.
  return !L.end && !!run.legs[run.k + 1] && carried > 0.8 && L.l - along < 3.5 && off > K.astray;
}

// ------------------------------------------------------------ a checkdown

// The track from where he is through (cx, cy) toward (ex, ey).
function guess(r, cx, cy, ex, ey, hold) {
  const l1 = hypot(cx - r.x, cy - r.y) || 1;
  const l2 = hypot(ex - cx, ey - cy) || 1;
  const ux = (cx - r.x) / l1;
  const uy = (cy - r.y) / l1;
  const wx = (ex - cx) / l2;
  const wy = (ey - cy) / l2;
  const arc = Math.max(0.4, Math.min(l1 - hold, l2 * 0.7, 3));
  for (let i = 0; i <= N; i++) {
    const s = GONE[i];
    let x;
    let y;
    if (s < l1 - arc) {
      x = r.x + ux * s;
      y = r.y + uy * s;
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
  return G;
}

const ghost = (r) => ({ x: r.x, y: r.y, vx: r.vx, vy: r.vy, attrs: r.attrs, fatigue: r.fatigue, held: 1, faceTarget: null, startAt: r.startAt, route: { ...r.route, run: { ...r.route.run, seen: null } } });

// Lays `g`'s checkdown afresh from where he stands.
function relay(g, pts, c, t) {
  const route = g.route;
  const run = route.run;
  const last = pts.length - 1;
  route.pts = pts.map((p, i) => (i === last ? { ...p, x: c.ex, y: c.ey } : { ...p, x: c.cx, y: c.cy }));
  route.idx = 0;
  const cut = run.cut != null ? run.legs[run.cut].b : -1;
  // (A leg he has come some way down, so that the new one starts here.)
  const back = g.breaks ? 1 : 0;
  run.legs = [{ ...run.legs[0], ax: g.x, ay: g.y - back, ux: 0, uy: 1, f: 0, i: 0, used: 0, b: cut, d0: 0 }];
  run.k = 0;
  run.cut = cut >= 0 ? 0 : null;
  run.cutT = t;
  run.around = null;
  run.give = null;
  run.rel = null;
  run.now = t;
  if (run.ease) run.ease = null;
  relayRoute(g);
  run.cut = null;
  const L = run.legs[0];
  const M = run.legs[1];
  L.lat = Math.max(L.lat, g.attrs.lat * 0.9);
  // Still deep, he keeps his pace up to the line.
  const Z = M || L;
  if (Z.ay < run.los - 1.5) Z.v = Math.max(Z.v, run.pace * lerp(0.7, 1, clamp((run.los - 1.5 - Z.ay) / 2, 0, 1)));
  if (!M || !L.hold) return;
  // He holds his line through the gap before he bends out of it.
  const most = Math.max(0.5, L.l - c.hold);
  if (L.lead > most) {
    L.lead = most;
    M.used = most;
  }
  L.lat = M.lat = Math.max(L.lat, ROOM.lane.lat);
}

function through(state, r, run, W, T, low, lost) {
  const K = ROOM.out;
  const top = END_LINE_OPP - 1.8;
  const edge = (x) => clamp(x, run.edge, FIELD_WIDTH - run.edge);
  const dir = W.dir;
  const v = hypot(r.vx, r.vy);
  // The line as he will meet it.
  let y = 0;
  let c = 0;
  for (let m = 0; m < count; m++) {
    if (WT[m] < 1 || MEN[m] === state.qb || Math.abs(AT[m * ROW] - r.x) > 4) continue;
    y += AT[m * ROW + 1];
    c++;
  }
  const j = c ? clamp(Math.round((y / c - r.y) / (v + 3) / H), 1, 8) : 4;
  const row = [];
  for (let m = 0; m < count; m++) {
    if (WT[m] < 1 || MEN[m] === state.qb) continue;
    const b = m * ROW + j * 2;
    if (AT[b + 1] > r.y - 0.3) row.push({ x: AT[b], y: AT[b + 1] });
  }
  row.sort((p, q) => p.x - q.x);
  const gaps = [];
  if (row.length) {
    gaps.push({ x: row[0].x - 1.3, y: row[0].y }, { x: row[row.length - 1].x + 1.3, y: row[row.length - 1].y });
    for (let i = 1; i < row.length; i++) {
      const w = row[i].x - row[i - 1].x;
      if (w < 1.1) continue;
      gaps.push({ x: (row[i].x + row[i - 1].x) / 2, y: (row[i].y + row[i - 1].y) / 2 });
      if (w > 2.6) gaps.push({ x: row[i - 1].x + 1.1, y: row[i - 1].y }, { x: row[i].x - 1.1, y: row[i].y });
    }
  }
  const ax = T[15] - r.x;
  const ay = T[16] - r.y;
  const al = hypot(ax, ay) || 1;
  const way0 = hypot(W.ex - r.x, W.ey - r.y);
  const list = [];
  const offer = (cx, cy, hold, extra, ends) => {
    let gl = hypot(cx - r.x, cy - r.y) || 1;
    const ux = (cx - r.x) / gl;
    const uy = (cy - r.y) / gl;
    if (gl < 2.3) {
      gl = 2.3;
      cx = r.x + ux * gl;
      cy = r.y + uy * gl;
    }
    // Not back against the way he is running.
    const turn = v > 2 ? Math.max(0, 0.85 - (ux * r.vx + uy * r.vy) / v) * v * K.turn : 0;
    const off = lost ? 0 : Math.max(0, 1 - (ux * ax + uy * ay) / al) * K.keep;
    for (let e = 0; e < ends; e++) {
      const ex = edge(dir * Math.max(dir * (W.ex + dir * e * 1.5), dir * (cx + dir * 2.8)));
      const ey = Math.min(top, Math.max(W.ey + e * 0.6, cy + 2 + e * 0.5));
      const l2 = hypot(ex - cx, ey - cy) || 1;
      // A bend he can run through.
      const bend = Math.max(0, 0.45 - (ux * (ex - cx) + uy * (ey - cy)) / l2) * 12;
      const own = extra + turn + off + bend + hypot(ex - W.ex, ey - W.ey) * K.end + Math.max(0, gl + l2 - way0) * K.late + Math.max(0, (r.x - cx) * dir - 1) * 2;
      if (own >= low) continue;
      list.push({ cx, cy, ex, ey, hold, own, guess: own + cost(guess(r, cx, cy, ex, ey, hold), null) });
    }
  };
  for (const g of gaps) {
    const gx = g.x - r.x;
    const gy = Math.max(0.4, g.y - r.y);
    const gl = hypot(gx, gy) || 1;
    const ux = gx / gl;
    const uy = gy / gl;
    if (uy < 0.45) continue;
    // On through the gap, straightening up past it.
    const cy = Math.min(top - 2, Math.max(g.y + 1.8, state.los - 0.3));
    // Sooner round the outside of what is in his way than back inside it.
    const back = lost ? 0 : Math.max(0, (T[FIRST.i * 3] - g.x) * dir) * K.inside;
    offer(g.x + ux * 1.2, cy, gl + 0.4, back, 2);
  }
  // Or out under the end of the line.
  if (row.length) {
    const E = dir > 0 ? row[row.length - 1] : row[0];
    if ((E.x - r.x) * dir > -0.5) {
      const cx = E.x + dir * 1.5;
      const cy = Math.max(r.y + Math.max(1, Math.abs(cx - r.x) * 0.8), E.y);
      offer(cx, cy, hypot(cx - r.x, cy - r.y) * 0.8, K.under, 1);
    }
  }
  // Or straight on to his spot.
  if (lost || !row.length) {
    const ex = edge(dir * Math.max(dir * W.ex, dir * (r.x + dir * 1.5)));
    const ey = W.ey;
    const cx = lerp(r.x, ex, 0.5);
    const cy = lerp(r.y, ey, 0.5);
    const gl = hypot(cx - r.x, cy - r.y) || 1;
    const own = hypot(ex - W.ex, ey - W.ey) * K.end + (v > 2 ? Math.max(0, 0.85 - ((cx - r.x) * r.vx + (cy - r.y) * r.vy) / gl / v) * v * K.turn : 0);
    if (own < low) list.push({ cx, cy, ex, ey, hold: 0, own, guess: own + cost(guess(r, cx, cy, ex, ey, 0), null) });
  }
  list.sort((a, b) => a.guess - b.guess);
  const pts = r.route.pts;
  const gh = ghost(r);
  let best = null;
  let tried = 0;
  for (const q of list) {
    if (tried >= K.tries || q.own >= low) break;
    if (best && Math.abs(best.cx - q.cx) < 0.3 && Math.abs(best.cy - q.cy) < 0.3) continue;
    tried++;
    relay(gh, pts, q, state.t);
    const U = ahead(gh, state.t);
    const h = cost(U, null);
    if (h + q.own < low) {
      low = h + q.own;
      best = { ...q, U };
    }
    if (h === 0) break;
  }
  if (!best) return null;
  relay(r, pts, best, state.t);
  return best.U;
}

// ------------------------------------------------------------ other routes

function aside(state, r, run, T, low) {
  const K = ROOM.out;
  const i = FIRST.i;
  const L = run.legs[run.k];
  const s = T[2];
  const s1 = Math.max(s + 0.8, T[i * 3 + 2]);
  const was = run.around ? run.around.bumps : [];
  const step = run.around ? run.around.step : null;
  const give = run.give;
  // What he carries off his line now goes into the new way.
  const raw = offOf(r, L) - planned(run, L, s - L.d0);
  const base = give && Math.abs(raw) > 0.15 ? [...was, { a: s - 2, b: s - 1, c: s1 + 1.2, d: s1 + 4 + Math.abs(raw) * 2.5, x: -L.uy * raw, y: L.ux * raw }] : was;
  const cut = L.kind === "square" ? L.d0 + L.l - L.lead : Infinity;
  let best = null;
  run.give = null;
  // Across the field, so that no step aside takes him back.
  const nx = 1 / Math.max(0.6, Math.abs(L.uy));
  for (const sg of [1, -1]) {
    for (const sh of K.shifts) {
      const own = sh * 1.5;
      if (own >= low) break;
      const b = Math.max(s + 0.5, s1 - 0.3);
      let c = s1 + 1.2;
      let d = c + 1.8 + sh * 2.2;
      if (d > cut) {
        if (cut - c > 1.5 + sh) d = cut;
        else {
          c = Math.max(c, L.d0 + L.l + 1);
          d = c + 2 + sh * 2.2;
        }
      }
      const A = aroundOf([...base, { a: Math.min(s, b - 1.2 - sh * 1.2), b, c, d, x: nx * sh * sg, y: 0 }], step);
      const U = ahead(r, state.t, A);
      const h = cost(U, null);
      if (h + own < low) {
        low = h + own;
        best = { A, U };
      }
      if (h === 0) break;
    }
  }
  if (!best) {
    run.give = give;
    return null;
  }
  run.around = best.A;
  run.rel = null;
  run.heldUp = true; // (his breaks are timed again on the next step)
  return best.U;
}

// Carried wide of his corner, he goes on from where he is.
function regain(state, r, run, now) {
  const L = run.legs[run.k];
  const M = run.legs[run.k + 1];
  const along = alongOf(r, L);
  // The corner moves out with him, or he makes for the next one.
  const gh = ghost(r);
  const gr = gh.route.run;
  const pts = r.route.pts;
  const from = L.f ?? L.i;
  let best = null;
  let low = now + ROOM.out.lost;
  const lay = (g, q) => {
    const u = g.route.run;
    g.route.pts = q.pts;
    u.around = null;
    u.give = null;
    u.rel = null;
    u.now = state.t;
    u.cutT = state.t;
    if (q.skip) {
      u.k++;
      g.route.idx = M.f ?? M.i;
    }
    const back = g.breaks ? 1 : 0;
    u.legs = u.legs.map((Z, k) => (k === u.k ? { ...Z, ax: g.x, ay: g.y - back, ux: 0, uy: 1, used: 0 } : { ...Z }));
    relayRoute(g);
    u.legs[u.k].lat = Math.max(u.legs[u.k].lat, g.attrs.lat * 0.9);
  };
  const tries = [];
  if (L.l - along > 1.5) {
    const o = clamp(offOf(r, L), -3, 3);
    tries.push({ pts: pts.map((p, i) => (i >= from && i <= L.j ? { ...p, x: clamp(p.x - L.uy * o, run.edge, FIELD_WIDTH - run.edge), y: Math.max(p.y, p.y + L.ux * o) } : p)), skip: false, own: Math.abs(o) });
  }
  if (M.by > r.y + 2 && !M.back) tries.push({ pts, skip: true, own: 3 });
  for (const q of tries) {
    Object.assign(gr, run, { seen: null });
    gh.route.idx = r.route.idx;
    lay(gh, q);
    const U = ahead(gh, state.t);
    const h = cost(U, null) + q.own;
    if (h < low) {
      low = h;
      best = { ...q, U };
    }
  }
  if (!best) return null;
  if (best.skip && run.cut == null) run.cut = run.k;
  lay(r, best);
  return best.U;
}

// ------------------------------------------------------------ pair rule

// Settles how a releasing back meets a man in the line. A rusher through
// on the quarterback is left to the usual rules, and so is the way he
// steers round.
export function releaseRule(state, a, b, out) {
  const ra = a.side === "O" && !!a.route && !!a.route.run && !!a.route.run.out;
  const rb = b.side === "O" && !!b.route && !!b.route.run && !!b.route.run.out;
  if (ra === rb) return false;
  const K = ROOM.out;
  const r = ra ? a : b;
  const o = ra ? b : a;
  const R = r.solid;
  const O = o.solid;
  if (!K.on || !R || !O || !releasing(state, r) || !inLine(o) || loose(state, o) || !passing(state)) return false;
  if (o.down > 0 || r.down > 0 || O.role !== 0 || R.tie !== null) return false;
  if (O.seek === r.id || R.seek === o.id || (R.was !== null && R.was === O.was)) return false;
  if (o.side === "D" && ((o.heldBy === r.id && o.blockedUntil > state.t) || (r.contact && r.contact.by === o.id))) return false;
  let give = O.tie !== null ? K.give : O.seek !== null ? 0.8 : 0.5;
  // Coming back down on him, the pair gives way round him.
  if (o.y > r.y + 0.2 && o.vy < -0.4) give = Math.min(give, K.hold);
  out.gap *= K.gap;
  out.give = a === r ? give : 1 - give;
  out.avoid = true;
  return true;
}
