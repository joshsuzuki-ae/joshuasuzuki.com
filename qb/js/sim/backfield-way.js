// A back's way out of the backfield once bodies are solid. His route bends
// round the quarterback and through a gap in the line, so judging it along
// a straight line misleads. Until he is clear of the pocket he judges along
// the way he will really run, and bends it or lays it again when a body is
// in it. The change is part of his route, so whoever predicts him sees it.

import { clamp } from "./geom.js";
import { hypot, exp } from "./math.js";
import { aroundOf, runTrack } from "./route-run.js";
import { dropAt } from "./play-clock.js";
import { gapOf } from "./solid-read.js";
import { ROOM } from "./backfield-room.js";
import { relayLeak, relayCut, wayCost } from "./fake-lane.js";

const H = 0.1;
const r3 = (v) => Math.round(v * 1000) / 1000;
const AT = { x: 0, y: 0 };

// Whether `p` is one of the bodies a back picks his own way past.
export function inPocket(p) {
  if (p.side === "O") return p.pos === "OL" || p.status === "blocking";
  return (!!p.rush && p.rush.phase !== "dropped") || (p.solid && p.solid.tie !== null);
}

// The backs whose way out is their own.
export function startWays(state) {
  const K = ROOM.way;
  const out = [];
  const d = state.drop;
  if (!K.on || !d || d.run || d.rpo || d.option || d.shovel || state.rpoRun || state.screen || !state.dropPlan) return out;
  for (const r of state.receivers) {
    const run = r.route && r.route.run;
    if (!run || run.left || run.jet || r.jetSnap || r.status === "blocking" || r.screenBlock) continue;
    if (r.y > state.los - K.from || Math.abs(r.x - state.ballX) > K.wide) continue;
    out.push({ id: r.id, on: true, t0: -1, next: 0, at: 0, n: 0, held: 0, due: false });
  }
  return out;
}

function bodiesNear(state, r, n) {
  const K = ROOM.way;
  const list = [];
  const t = state.t;
  const add = (p, kind) => {
    const dx = p.x - r.x;
    const dy = p.y - r.y;
    if (dx * dx + dy * dy > 81 || p.down > 0) return;
    const touch = gapOf(r, p);
    const at = [];
    const plan = kind === 0 && state.phase === "live" && !state.qbSet && state.dropPlan && !(state.free && !state.free.ride);
    let ox = 0;
    let oy = 0;
    if (plan) {
      dropAt(state, t - 1 / 60, AT);
      ox = p.x - AT.x;
      oy = p.y - AT.y;
    }
    const carry = kind === 1 ? K.drift : kind === 0 ? (state.drop.boot ? 1.2 : 0.3) : 0.8;
    for (let i = 0; i <= n; i++) {
      const h = i * H;
      if (plan) {
        dropAt(state, Math.min(t + h, state.drop.setTime), AT);
        at.push(AT.x + ox, AT.y + oy);
      } else {
        const e = carry * (1 - exp(-h / carry));
        at.push(p.x + p.vx * e, p.y + p.vy * e);
      }
    }
    list.push({ id: p.id, at, touch, room: touch + (kind === 0 ? K.qb : K.room), w: kind === 0 ? 2 : kind === 2 ? 0.8 : 1, qb: kind === 0, mate: kind === 2 });
  };
  add(state.qb, 0);
  for (const p of state.offense) if (p !== r && p !== state.qb) add(p, inPocket(p) ? 1 : 2);
  for (const p of state.defense) if (inPocket(p)) add(p, 1);
  return list;
}

// The first sample at which track T meets a body.
function meets(T, bodies, n) {
  const see = ROOM.way.see;
  for (let i = 1; i <= n; i++) {
    const x = T[i * 3];
    const y = T[i * 3 + 1];
    for (let j = 0; j < bodies.length; j++) {
      const B = bodies[j];
      const g = B.touch + (B.qb ? see + 0.08 : see);
      const dx = x - B.at[i * 2];
      if (dx > g || dx < -g) continue;
      const dy = y - B.at[i * 2 + 1];
      if (dx * dx + dy * dy < g * g) return { i, B };
    }
  }
  return null;
}

function weight(B, s) {
  if (s <= B.a || s >= B.d) return 0;
  if (s < B.b) return (s - B.a) / (B.b - B.a);
  if (s <= B.c) return 1;
  return (B.d - s) / (B.d - B.c);
}

// The cheapest bend round what is in his way.
function bend(r, t, T, bodies, n, hit) {
  const K = ROOM.way;
  const run = r.route.run;
  const i = hit.i;
  const a = Math.max(0, i - 2);
  const b = Math.min(n, i + 2);
  let hx = T[b * 3] - T[a * 3];
  let hy = T[b * 3 + 1] - T[a * 3 + 1];
  const hl = hypot(hx, hy);
  const L = run.legs[run.k];
  if (hl < 0.3) {
    hx = L.ux;
    hy = L.uy;
  } else {
    hx /= hl;
    hy /= hl;
  }
  const s0 = T[2];
  const s = Math.max(s0 + 0.8, T[i * 3 + 2]);
  const old = run.around ? run.around.bumps.filter((q) => q.d > s0) : [];
  const step = run.around ? run.around.step : null;
  let low = wayCost(T, bodies, 0, n, null) * K.gain;
  const G = T.slice();
  const list = [];
  for (const sg of [1, -1]) {
    let pick = null;
    for (const m of K.shifts) {
      const bb = Math.max(s0 + 0.5, s - 0.5);
      const B = { a: Math.max(s0 - 1, bb - Math.max(1.2, m * 1.5)), b: bb, c: s + 1, d: s + 2.5 + m * 1.8, x: -hy * sg * m, y: hx * sg * m };
      const w0 = weight(B, s0 + 0.8);
      let o = 0;
      for (let k = 1; k <= n; k++) {
        const went = hypot(T[k * 3] - T[k * 3 - 3], T[k * 3 + 1] - T[k * 3 - 2]);
        const lim = went * 0.7 + 0.03;
        o += clamp((weight(B, T[k * 3 + 2] + 0.8) - w0 * 0.5) * m - o, -lim, lim);
        G[k * 3] = T[k * 3] - hy * sg * o;
        G[k * 3 + 1] = T[k * 3 + 1] + hx * sg * o;
      }
      const own = m * K.cost + Math.max(0, -B.y) * 1.5;
      const h = wayCost(G, bodies, 0, n, null);
      const c = { B, own, m, sg, guess: own + h };
      if (!pick || c.guess < pick.guess) pick = c;
      if (h === 0) break;
    }
    list.push(pick);
    const k = K.shifts.indexOf(pick.m);
    if (k + 1 < K.shifts.length) {
      const m = K.shifts[k + 1];
      const B = { ...pick.B, d: s + 2.5 + m * 1.8, x: -hy * sg * m, y: hx * sg * m };
      list.push({ B, own: m * K.cost + Math.max(0, -B.y) * 1.5, m, sg, guess: pick.guess + 1 });
    }
  }
  list.sort((p, q) => p.guess - q.guess);
  let best = null;
  for (let k = 0; k < Math.min(K.tries, list.length); k++) {
    const c = list[k];
    if (c.own >= low) continue;
    const A = aroundOf([...old, c.B], step);
    const h = wayCost(runTrack(r, t, n, A), bodies, 0, n, null);
    if (h + c.own < low) {
      low = h + c.own;
      best = { A, off: c.m, side: c.sg };
    }
    if (h === 0) break;
  }
  return best;
}

function leave(state, W, r) {
  W.on = false;
  const run = r.route && r.route.run;
  if (W.due && run && !run.left && r.status === "route" && run.cut == null && !run.chase && r.breaks) {
    // His breaks are timed again from where he is.
    run.give = { x: 0, y: 0, own: 0, hit: state.t - 0.6, jolt: 0, stuck: 0, slip: 0, slipT: -9, way: 0, due: true, planned: state.t - 1, sum: 0 };
  }
  W.due = false;
}

// One tick for every back on his way out.
export function wayStep(state, ways, dt) {
  const K = ROOM.way;
  const t = state.t;
  const pre = (state.phase === "live" || state.phase === "air") && !state.scramble && !state.qbRunner;
  for (let k = 0; k < ways.length; k++) {
    const W = ways[k];
    if (!W.on) continue;
    const r = state.byId[W.id];
    const run = r.route && r.route.run;
    const target = state.phase === "air" && state.ball.targetId === r.id;
    if (!pre || !run || run.left || run.chase || r.status === "settled" || r.status === "blocking" || r.screenBlock || target || r.y > state.los + K.out || Math.abs(r.x - state.ballX) > K.side) {
      leave(state, W, r);
      continue;
    }
    // What moves him in here is his own to answer for: the way stays laid.
    const m = run.seen;
    if (m) {
      if (Math.abs(r.vx - m.vx) + Math.abs(r.vy - m.vy) > 0.3) W.due = true;
      // Stopped in his tracks.
      const L0 = run.legs[run.k];
      if (L0 && W.t0 >= 0) W.held += Math.min(K.held * 1.5, Math.max(0, (m.vx - r.vx) * L0.ux + (m.vy - r.vy) * L0.uy - 0.3) * 0.1);
      m.t = -1;
    }
    if (run.give) run.give = null;
    const F = state.playAction;
    if (F && F.rb === r.id && F.path !== undefined && F.off === null && t < F.out) continue;
    if (t < r.startAt) continue;
    if (W.t0 < 0) {
      W.t0 = t;
      W.next = t + K.first;
    }
    const sp = hypot(r.vx, r.vy);
    const L = run.legs[run.k];
    // Held up, or knocked back the way he came.
    const on = r.vx * L.ux + r.vy * L.uy;
    const back = on < -0.5 && t - W.t0 > 0.3 && !L.back;
    if (back) {
      // He catches himself on his feet instead of running a loop.
      const shed = Math.min(-on, K.catch * dt);
      r.vx += L.ux * shed;
      r.vy += L.uy * shed;
    }
    W.held = (r.solid.touch > 0 && sp < 3.5) || back ? W.held + dt : Math.max(0, W.held - dt * 0.5);
    const over = W.n >= K.most;
    if (W.held > K.held && (back || r.solid.shake > 0) && t > W.at - K.rest * 0.6) W.at = W.next = t;
    if (!K.live || t < W.next || t < W.at || (over && (W.held <= K.held || W.n >= K.most + 2))) continue;
    W.next = t + K.every - 1e-6;
    const n = Math.round(K.look / H);
    const bodies = bodiesNear(state, r, n);
    if (!bodies.length) continue;
    const T = runTrack(r, t, n);
    const hit = meets(T, bodies, n);
    const stuck = W.held > K.held;
    if (!hit && !stuck) continue;
    W.at = t + K.rest;
    W.n++;
    const leak = r.route.key === "checkdown";
    let done = false;
    if (leak && (stuck || W.n > 2 || t - W.t0 > K.late)) done = relayLeak(state, r, T, bodies, n, K.tries, stuck);
    else if (!leak && stuck) done = relayCut(state, r, T, bodies, n, K.tries);
    if (!done && hit) {
      const b = bend(r, t, T, bodies, n, hit);
      if (b) {
        run.around = b.A;
        W.due = true;
        if (b.off >= 0.5) state.swerves.push({ id: r.id, of: hit.B.id, t0: r3(t), t1: r3(t + hit.i * H + 0.4), side: b.side, off: r3(b.off) });
        done = true;
      } else if (leak) done = relayLeak(state, r, T, bodies, n, K.tries, false);
      else if (!stuck && K.early && hit.i <= K.early && !hit.B.qb && !hit.B.mate) done = relayCut(state, r, T, bodies, n, K.tries, false);
    }
    if (done) W.held = 0;
    else if (stuck && run.cut == null) {
      // No way found: the route runner's own slip takes over.
      W.on = false;
      W.due = false;
    }
  }
}
