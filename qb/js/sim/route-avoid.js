// Route runners go round the bodies in the pocket: the quarterback in his
// drop, their own linemen and the rushers. At the snap the drop and the
// pocket are played out on copies, and a runner whose route would pass
// through one of them is given a way round (route-run.js `run.around`), or
// leaves a step sooner or later. The way round is part of his route, so
// whoever predicts him sees it too.

import { clamp } from "./geom.js";
import { hypot } from "./math.js";
import { integrate, brake } from "./players.js";
import { dropStep, rollStep } from "./play-clock.js";
import { shaped, trackBlocks } from "./pocket.js";
import { rushStep, blockStep } from "./rush.js";
import { runTrack, aroundOf, takeAround, moveStop, moveCut } from "./route-run.js";

export const AVOID = {
  on: true,
  qb: 1.15, // yards he keeps from the quarterback
  line: 0.9, // and from a lineman or rusher
  mate: 0.9, // and from another route runner
  mateW: 0.8, // how much that counts beside a lineman
  span: 3.6, // seconds of the play looked at
  near: 9, // yards either side of the ball that the pocket reaches
  deep: 3, // and yards past the line of scrimmage
  shifts: [0.7, 1.1, 1.5, 2, 2.6, 3.3], // yards off his line he tries
  waits: [0.2, 0.4], // seconds he may hold up
  hold: 0.8, // yards past the meeting he stays out
  ramp: 1.6, // yards along per yard across, going out
  ret: 2, // and coming back
  cost: 1, // what a yard off his line costs
  under: 1.5, // and more for each yard that takes him back toward his own goal
  sooner: 1.2, // how much dearer leaving early is than holding up
  shuffle: 3, // what stepping aside in the backfield while he waits costs
  waitCost: 3, // what a second held up costs
  hit: 30, // and a yard inside the room he wants
  cutTries: 3, // places for a moved cut checked by running them
  longer: 1.5, // what each yard a moved cut adds to his way costs
  tries: 5, // ways checked by running them
  guess: 0.7, // yards across per yard run that a first guess allows
};

const H = 0.1;
const Q = 0.707;
const RING = [[1, 0], [-1, 0], [0, 1], [0, -1], [Q, Q], [-Q, Q], [Q, -Q], [-Q, -Q]];

// ------------------------------------------------------------ forecast

// A copy of plain data, so that playing the pocket out touches nothing real.
// Sets and maps are shared: the pocket only reads them.
function plain(v) {
  if (!v || typeof v !== "object") return v;
  if (Array.isArray(v)) return v.map(plain);
  if (Object.getPrototypeOf(v) !== Object.prototype) return v;
  const o = {};
  for (const k in v) o[k] = plain(v[k]);
  return o;
}

function copyOf(p) {
  const c = { ...p, kin: null, trail: [], faceTarget: p.faceTarget ? { x: p.faceTarget.x, y: p.faceTarget.y } : null };
  if (p.rush) c.rush = plain(p.rush);
  if (p.block) c.block = plain(p.block);
  return c;
}

// Where the quarterback and the pocket's bodies will be, every 0.1 s.
export function forecast(state, n) {
  const byId = {};
  const qb = copyOf(state.qb);
  byId[qb.id] = qb;
  const blockers = state.blockers.filter((b) => b.block && (b.pos === "OL" || b.status === "blocking")).map(copyOf);
  const rushers = state.rushers.filter((d) => d.rush).map(copyOf);
  for (const p of blockers) byId[p.id] = p;
  for (const p of rushers) byId[p.id] = p;
  // Everyone else stands in as a copy too, should the pocket look at them.
  const twin = (p) => byId[p.id] || (byId[p.id] = copyOf(p));
  const offense = state.offense.map(twin);
  const defense = state.defense.map(twin);
  const byRole = {};
  for (const k in state.byRole) byRole[k] = state.byRole[k] ? twin(state.byRole[k]) : state.byRole[k];
  const s = {
    ...state, byId, byRole, qb, blockers, rushers, offense, defense, receivers: state.receivers.map(twin),
    pocket: plain(state.pocket), blocks: [], events: [], t: 0, phase: "live", qbSet: false,
  };
  const bodies = [qb, ...blockers, ...rushers];
  const out = bodies.map((p, i) => ({ id: p.id, room: i ? AVOID.line : AVOID.qb, qb: !i, at: [p.x, p.y] }));
  const dt = 1 / 30;
  const drop = state.drop;
  for (let k = 1; k <= n * 3; k++) {
    s.t = k * dt;
    if (!s.qbSet) {
      dropStep(s, qb, s.t, dt);
      if (s.t >= drop.setTime) s.qbSet = true;
    } else if (drop.boot) rollStep(s, qb, dt);
    else brake(qb, dt);
    for (const b of blockers) if (b.block) blockStep(s, b, dt);
    for (const d of rushers) rushStep(s, d, dt);
    trackBlocks(s);
    for (const p of bodies) integrate(p, dt);
    if (k % 3 === 0) for (let i = 0; i < bodies.length; i++) out[i].at.push(bodies[i].x, bodies[i].y);
  }
  return out;
}

// ------------------------------------------------------------ planning

// Whether his route starts in or runs into the pocket's ground.
function inReach(state, r) {
  const run = r.route.run;
  const bx = state.ballX;
  const top = state.los + AVOID.deep;
  if (Math.abs(r.x - bx) < AVOID.near && r.y < top) return true;
  for (const L of run.legs) {
    if (L.d0 > 20) break;
    const len = Math.min(L.l, 20 - L.d0);
    for (let u = 0; u <= len; u += 2) {
      if (Math.abs(L.ax + L.ux * u - bx) < AVOID.near - 2 && L.ay + L.uy * u < top) return true;
    }
  }
  return false;
}

// What a track costs in bodies it passes too close to. `first.i` takes the
// first sample inside the room wanted.
function hits(T, bodies, n, first, skip) {
  let cost = 0;
  if (first) first.i = -1;
  for (let m = 0; m < bodies.length; m++) {
    const B = bodies[m];
    if (B === skip) continue;
    const A = B.at;
    const room = B.room;
    const r2 = room * room;
    let worst = 0;
    let sum = 0;
    for (let i = 2; i <= n; i++) {
      const dx = T[i * 3] - A[i * 2];
      if (dx > room || dx < -room) continue;
      const dy = T[i * 3 + 1] - A[i * 2 + 1];
      const d2 = dx * dx + dy * dy;
      if (d2 >= r2) continue;
      const pen = room - Math.sqrt(d2);
      if (pen > worst) worst = pen;
      sum += pen;
      if (first && !B.mate && (first.i < 0 || i < first.i)) first.i = i;
    }
    if (worst) cost += (worst + worst * worst * 2 + sum * 0.05) * (B.qb ? 1.5 : B.mate ? AVOID.mateW : 1);
  }
  return cost * AVOID.hit;
}

// The last sample near the first meeting that is still crowded.
function crowdedTo(T, bodies, n, i0) {
  let j = i0;
  for (let i = i0; i <= n && i <= j + 6; i++) {
    for (const B of bodies) {
      if (B.mate) continue;
      if (hypot(T[i * 3] - B.at[i * 2], T[i * 3 + 1] - B.at[i * 2 + 1]) < B.room + 0.3) {
        j = i;
        break;
      }
    }
  }
  return j;
}

function heading(T, i, n, r) {
  const a = Math.max(0, i - 2);
  const b = Math.min(n, i + 2);
  const dx = T[b * 3] - T[a * 3];
  const dy = T[b * 3 + 1] - T[a * 3 + 1];
  const l = hypot(dx, dy);
  if (l > 0.3) return [dx / l, dy / l];
  const L = r.route.run.legs[r.route.run.k];
  return [L.ux, L.uy];
}

function bump(s0, s1, nx, ny, mag, cut) {
  const m = Math.abs(mag);
  const b = Math.max(0.2, s0 - 0.6);
  const a = Math.max(-1.5, b - Math.max(1.2, m * AVOID.ramp));
  let c = Math.max(b, s1 + AVOID.hold);
  const back = 1.5 + m * AVOID.ret;
  // A square cut keeps its shape: back on his line well before it, or
  // through it on the line he has taken.
  if (cut && c + back > cut.d0 + cut.l - cut.lead) {
    const by = cut.d0 + cut.l - cut.lead;
    if (by - s1 >= back * 0.7) return { a, b, c: Math.max(b, Math.min(c, by - back)), d: by, x: nx * mag, y: ny * mag };
    c = Math.max(c, cut.d0 + cut.l + cut.lead);
  }
  return { a, b, c, d: c + back, x: nx * mag, y: ny * mag };
}

// The leg that ends in the first square cut past `s`.
function cutAfter(run, s) {
  for (const L of run.legs) if (L.d0 + L.l > s && L.kind === "square") return L;
  return null;
}

function weight(B, s) {
  if (s <= B.a || s >= B.d) return 0;
  if (s < B.b) return (s - B.a) / (B.b - B.a);
  if (s <= B.c) return 1;
  return (B.d - s) / (B.d - B.c);
}

// The track T moved over by bump B no faster than his legs allow, as a
// first guess.
function moved(T, B, n, out) {
  const m = hypot(B.x, B.y) || 1;
  const ux = B.x / m;
  const uy = B.y / m;
  let o = 0;
  for (let i = 0; i <= n; i++) {
    const s = T[i * 3 + 2];
    if (i > 0) {
      const went = hypot(T[i * 3] - T[i * 3 - 3], T[i * 3 + 1] - T[i * 3 - 2]);
      const lim = went * AVOID.guess + (went > 0.01 ? 0.03 : 0);
      o += clamp(weight(B, s + 0.8) * m - o, -lim, lim);
    }
    out[i * 3] = T[i * 3] + ux * o;
    out[i * 3 + 1] = T[i * 3 + 1] + uy * o;
    out[i * 3 + 2] = s;
  }
  return out;
}

// The track T with the end of leg L moved by (x, y), as a first guess.
function swung(T, L, x, y, n, out) {
  for (let i = 0; i <= n; i++) {
    const s = T[i * 3 + 2];
    const w = clamp((s - L.d0) / Math.max(1, L.l - L.lead * 0.5), 0, 1);
    out[i * 3] = T[i * 3] + x * w;
    out[i * 3 + 1] = T[i * 3 + 1] + y * w;
    out[i * 3 + 2] = s;
  }
  return out;
}

// The track T run `k` samples later.
function later(T, k, n, out) {
  for (let i = 0; i <= n; i++) {
    const j = clamp(i - k, 0, n);
    out[i * 3] = T[j * 3];
    out[i * 3 + 1] = T[j * 3 + 1];
    out[i * 3 + 2] = T[j * 3 + 2];
  }
  return out;
}

// Samples until he is clear of the pocket's ground for good.
function reachIn(state, T, n) {
  let last = 0;
  for (let i = 0; i <= n; i++) if (T[i * 3 + 1] < state.los + AVOID.deep && Math.abs(T[i * 3] - state.ballX) < AVOID.near + 1) last = i;
  return Math.min(n, last + 3);
}

// Plans a way round the pocket for every route runner who needs one.
export function avoidPocket(state) {
  if (!AVOID.on || !state.dropPlan || !shaped(state)) return;
  const d = state.drop;
  if (d.run || d.rpo || d.option || d.shovel) return;
  // A back selling a run fake has his own way through the pocket.
  const faker = d.fake && state.byRole ? state.byRole.rb : null;
  const all = state.receivers.filter((r) => r !== faker && r.route && r.route.run && !r.route.run.left && r.status !== "blocking");
  const rs = all.filter((r) => !r.jetSnap && inReach(state, r));
  if (!rs.length) return;
  const n = Math.round(AVOID.span / H);
  const tracks = new Map();
  let most = 0;
  for (const r of rs) {
    const T = runTrack(r, 0, n);
    tracks.set(r.id, T);
    most = Math.max(most, reachIn(state, T, n));
  }
  if (most < 4) return;
  const bodies = forecast(state, most);
  const first = { i: -1 };
  const need = rs.filter((r) => {
    hits(tracks.get(r.id), bodies, most, first, null);
    return first.i >= 0;
  });
  if (!need.length) return;
  const mates = new Map();
  for (const r of all) {
    const T = tracks.get(r.id) || runTrack(r, 0, most);
    const at = [];
    for (let i = 0; i <= most; i++) at.push(T[i * 3], T[i * 3 + 1]);
    const M = { id: r.id, room: AVOID.mate, mate: true, at, T };
    mates.set(r.id, M);
    bodies.push(M);
  }
  // The back in the pocket first.
  need.sort((p, q) => p.y - q.y);
  const scratch = new Array((most + 1) * 3).fill(0);
  for (const r of need) plan(r, mates.get(r.id), bodies, most, scratch);
}

function plan(r, M, bodies, n, scratch) {
  const first = { i: -1 };
  // (A way round a teammate planned already stays.)
  const had = r.route.run.around;
  let bumps = had ? had.bumps : [];
  let step = had ? had.step : null;
  const start0 = r.startAt;
  let start = start0;
  const run = r.route.run;
  const rel0 = run.rel;
  let T = M.T;
  // His own release gives way to the way round.
  if (rel0) {
    run.rel = null;
    T = runTrack(r, 0, n, had, start);
  }
  let now = hits(T, bodies, n, first, M);
  // Only his release took him there.
  if (first.i < 0) return;
  // The way his route bends, to lean that way when both are as good.
  const end = run.legs[run.legs.length - 1];
  const lean = end.bx - r.x >= 0 ? 1 : -1;
  const price = (B, sh) => sh * AVOID.cost + (B.x * lean < -0.1 ? 0.25 : 0) + Math.max(0, -B.y) * AVOID.under;
  const shifts = (U, f, extra, wait, list) => {
    const i = f.i;
    const j = crowdedTo(U, bodies, n, i);
    const [hx, hy] = heading(U, Math.min(n, i + 1), n, r);
    const s0 = U[i * 3 + 2];
    const s1 = Math.max(s0, U[j * 3 + 2]);
    const cut = cutAfter(run, s0);
    const dirs = [[-hy, hx]];
    // Across the field too, for a man coming up at an angle.
    if (Math.abs(hx) > 0.25 && Math.abs(hy) > 0.4) dirs.push([1, 0]);
    for (const [nx, ny] of dirs) {
      for (const sg of [1, -1]) {
        let pick = null;
        for (const sh of AVOID.shifts) {
          const B = bump(s0, s1, nx, ny, sh * sg, cut);
          const own = extra + price(B, sh);
          const h = hits(moved(U, B, n, scratch), bodies, n, null, M);
          const c = { B, sh, wait, own, guess: own + h };
          if (!pick || c.guess < pick.guess) pick = c;
          if (h === 0) break;
        }
        list.push(pick);
        // And the next size up, in case the guess was kind.
        const k = AVOID.shifts.indexOf(pick.sh);
        if (k + 1 < AVOID.shifts.length) {
          const sh = AVOID.shifts[k + 1];
          const B = bump(s0, s1, nx, ny, sh * sg, cut);
          const own = extra + price(B, sh);
          list.push({ B, wait, own, guess: own + hits(moved(U, B, n, scratch), bodies, n, null, M) });
        }
      }
    }
  };
  let changed = false;
  // A stop among the linemen moves to open grass.
  if (end.end === "stop" && !end.wall && !run.idle && end.by < run.los + AVOID.deep) {
    const crowd = (x, y) => {
      let c = 0;
      for (const B of bodies) {
        if (B.mate) continue;
        let w = 0;
        for (let i = first.i; i <= n; i++) w = Math.max(w, B.room + 0.3 - hypot(x - B.at[i * 2], y - B.at[i * 2 + 1]));
        c += w;
      }
      return c;
    };
    const here = crowd(end.bx, end.by);
    if (here > 0) {
      let best = here * AVOID.hit;
      let to = null;
      for (const m of [1, 1.6, 2.3, 3]) {
        for (const [ux, uy] of RING) {
          const c = crowd(end.bx + ux * m, end.by + uy * m) * AVOID.hit + m * AVOID.cost;
          if (c < best) {
            best = c;
            to = [ux * m, uy * m];
          }
        }
      }
      if (to && moveStop(r, to[0], to[1])) {
        T = runTrack(r, 0, n, had, start);
        now = hits(T, bodies, n, first, M);
        changed = true;
      }
    }
  }
  // Met on the way to a square cut: he makes the cut somewhere else.
  if (first.i >= 0 && !changed) {
    const i = first.i;
    const s0 = T[i * 3 + 2];
    const k = run.legs.findIndex((L) => L.d0 + L.l > s0);
    const L = run.legs[k];
    if (L && L.kind === "square" && L.l < 16 && run.legs[k + 1]) {
      const reach = clamp(L.l / Math.max(2, s0 - L.d0), 1, 1.8);
      const N = run.legs[k + 1];
      const way = (x, y) => hypot(L.bx + x - L.ax, L.by + y - L.ay) + (N.wall ? 0 : hypot(N.bx - L.bx - x, N.by - L.by - y));
      const way0 = way(0, 0);
      const cost = (x, y, m) => price({ x, y }, m) + Math.max(0, way(x, y) - way0) * AVOID.longer;
      const list = [];
      for (const [nx, ny] of [[-L.uy, L.ux], [1, 0]]) for (const sg of [1, -1]) {
        if (ny === 0 && nx === 1 && Math.abs(L.ux) < 0.25) continue;
        let pick = null;
        for (const sh of AVOID.shifts) {
          const m = Math.min(4, sh * reach);
          const x = nx * m * sg;
          const y = ny * m * sg;
          const own = cost(x, y, m);
          const h = hits(swung(T, L, x, y, n, scratch), bodies, n, null, M);
          const c = { x, y, own, guess: own + h };
          if (!pick || c.guess < pick.guess) pick = c;
          if (h === 0) {
            // And half a yard further, in case the guess was kind.
            const x2 = nx * (m + 0.5) * sg;
            const y2 = ny * (m + 0.5) * sg;
            const own2 = cost(x2, y2, m + 0.5);
            list.push({ x: x2, y: y2, own: own2, guess: own2 });
            break;
          }
        }
        list.push(pick);
      }
      list.sort((p, q) => p.guess - q.guess);
      const pts0 = r.route.pts;
      const legs0 = run.legs;
      let best = null;
      let bestCost = now;
      for (const c of list.slice(0, AVOID.cutTries)) {
        if (c.own >= bestCost) continue;
        const G = moveCut(r, k, c.x, c.y);
        if (!G) continue;
        r.route.pts = G.pts;
        run.legs = G.legs;
        const U = runTrack(r, 0, n, had, start);
        r.route.pts = pts0;
        run.legs = legs0;
        const h = hits(U, bodies, n, null, M);
        if (h + c.own < bestCost) {
          best = { G, U, h };
          bestCost = h + c.own;
        }
        if (best && best.h === 0) break;
      }
      if (best) {
        r.route.pts = best.G.pts;
        run.legs = best.G.legs;
        T = best.U;
        now = hits(T, bodies, n, first, M);
        changed = true;
      }
    }
  }
  for (let round = 0; round < 3 && first.i >= 0; round++) {
    const i = first.i;
    const cands = [];
    shifts(T, first, 0, 0, cands);
    if (round === 0) {
      for (const w of AVOID.waits) {
        const own = w * AVOID.waitCost;
        cands.push({ B: null, wait: w, own, guess: own + hits(later(T, Math.round(w / H), n, scratch), bodies, n, null, M) });
      }
      // Met while he still waits to go, or just after.
      if (start0 > 0.5 && i * H < start0 + 0.6) {
        // He steps aside while he waits.
        const L = run.legs[0];
        const t = Math.max(0.15, i * H - 0.8);
        for (const sg of [1, -1]) {
          for (const sh of [0.9, 1.3, 1.8]) {
            const B = { a: -3, b: -2, c: 2, d: 4 + sh * AVOID.ret, x: -L.uy * sh * sg, y: L.ux * sh * sg };
            const W = { t, x: r.x + B.x, y: r.y + B.y };
            const U = runTrack(r, 0, n, aroundOf([...bumps, B], W), start0);
            // A back in the pocket would sooner just go.
            const own = sh * AVOID.cost + (r.y < run.los - 3 ? AVOID.shuffle : 0);
            const h = hits(U, bodies, n, null, M);
            cands.push({ B, W, wait: 0, own, guess: own + h, T: U });
            if (h === 0) break;
          }
        }
        // Or he goes sooner.
        const w = Math.max(0.25, Math.min(start0 - 0.2, i * H - 0.6)) - start0;
        const E = runTrack(r, 0, n, had, start0 + w);
        const f2 = { i: -1 };
        const own = -w * AVOID.waitCost * AVOID.sooner;
        cands.push({ B: null, wait: w, own, guess: own + hits(E, bodies, n, f2, M), T: E });
        if (f2.i >= 0) shifts(E, f2, own, w, cands);
      }
    }
    cands.sort((p, q) => p.guess - q.guess);
    let best = null;
    let bestCost = now;
    let bestT = T;
    let bestHit = now;
    for (let k = 0; k < Math.min(AVOID.tries, cands.length); k++) {
      const c = cands[k];
      if (c.own >= bestCost) continue;
      const U = c.T || runTrack(r, 0, n, aroundOf(c.B ? [...bumps, c.B] : bumps, c.W || step), start + c.wait);
      const h = hits(U, bodies, n, null, M);
      if (h + c.own < bestCost) {
        best = c;
        bestCost = h + c.own;
        bestHit = h;
        bestT = U;
      }
      if (best && bestHit === 0) break;
    }
    if (!best) break;
    if (best.B) bumps = [...bumps, best.B];
    if (best.W) step = best.W;
    start += best.wait;
    T = bestT;
    now = hits(T, bodies, n, first, M);
    changed = true;
  }
  if (!changed) {
    run.rel = rel0;
    return;
  }
  for (let i = 0; i <= n; i++) {
    M.at[i * 2] = T[i * 3];
    M.at[i * 2 + 1] = T[i * 3 + 1];
  }
  takeAround(r, aroundOf(bumps, step), start);
}
