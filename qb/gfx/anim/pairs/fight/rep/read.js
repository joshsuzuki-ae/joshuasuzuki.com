// What the simulation says about one pass-protection rep. Read only.
// Fields a snap lacks come back as null, so that the rep can choose for
// itself.
import { blockAt, replayed, meshOf, tackleAt, measured } from "../../../sim-read.js";
import { hash } from "../../math.js";
import { drawnAt, drawnDx, drawnDy } from "../../drive/sway.js";
import { screenRep, firesOut } from "../../cover/read.js";
import { hypot2 } from "../../../../../js/gameday/hypot.js";
import { freedState, showShed } from "../../../../../js/gameday/motion.js";
import { runStep } from "../../../../../js/sim/route-run.js";
import { brake } from "../../../../../js/sim/players.js";

export const RUSHES = ["speed", "power", "inside", "swim"];
const ALIAS = { bull: "power", counter: "inside", spin: "inside", rip: "speed", edge: "speed", longarm: "power" };

const stateOf = (spec) => (spec.sim && spec.sim.state ? spec.sim.state() : null);
// Whether the ball is still in the quarterback's hands and he is still up.
// A sack leaves the phase "live" until he is down.
const open = (s) => s.phase === "live" && !tackleAt(s);

// The record of this pair's block at the moment shown, if there is one.
function recordOf(s, a, b) {
  const L = s.blocks;
  if (!Array.isArray(L) || !L.length) return null;
  const t = s.t;
  for (let i = L.length - 1; i >= 0; i--) {
    const r = L[i];
    if (r && r.by === a.id && r.on === b.id && t >= r.t0 - 0.1 && (r.t1 == null || t <= r.t1 + 0.05)) return r;
  }
  const r = blockAt(s, a.id, t);
  return r && (r.on == null || r.on === b.id) ? r : null;
}

// A called screen, or a man who has turned to block for one. Where the
// screen is only an option the line stays in and protects.
function screening(s, a, b) {
  const sb = a.screenBlock;
  if (screenRep(s, a, b)) return false;
  if (sb && (sb.engaged || !Number.isFinite(sb.from) || s.t >= sb.from)) return true;
  if (s.screen) return !s.screen.option;
  return s.dropKey === "screenDrift" || (!!s.playDef && s.playDef.family === "screen");
}

// Whether this pair is a rep of pass protection. Run blocks, blocks on a
// screen and blocks for a ball carrier are not, whichever clock the snap
// is played on.
export function isPassRep(spec) {
  if (spec.run) return false;
  if (!spec.sim) return true;
  const s = stateOf(spec), { a, b } = spec.sim;
  if (!s || !a || !b) return true;
  if (!b.rush || screening(s, a, b) || firesOut(s)) return false;
  const d = s.drop, mesh = meshOf(s);
  if (s.run || (d && (d.run || d.option || d.shovel)) || (mesh && (mesh.kind === "handoff" || mesh.kind === "option"))) return false;
  const rec = recordOf(s, a, b), kind = rec && rec.kind;
  if (kind === "pass") return true;
  if (kind && kind !== "double") return false;
  if (b.rush.blockerId !== a.id) return false;
  if (!replayed(s) && s.runBlocking) return false;
  return s.phase !== "yac";
}

const nameOf = (m) => {
  m = typeof m === "string" ? m.toLowerCase() : "";
  return RUSHES.includes(m) ? m : ALIAS[m] || null;
};
export const rushOf = (r) => nameOf(r && r.move);
// `d.rush.winSide` is +1 or -1 along world x.
const sideOf = (r) => (r && Number.isFinite(r.winSide) && r.winSide !== 0 ? Math.sign(r.winSide) : 0);
const sat = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
// Seconds each move takes to get onto the hip in the shaped pocket, a
// little ahead of the simulation's own 0.42-0.78.
const BUILD = { speed: 0.8, power: 0.55, inside: 0.7, swim: 0.6 };

// The shoulder a winner in the shaped pocket goes by, given [dx, dy] his
// way to the quarterback and `w` the side named in world x: 1 to the left
// of that way. The simulation turns him the same way round his blocker
// however far up the arc he has been ridden, so that an outside win goes
// by the deep side and one inside by the upfield side. Only off the
// outside with the quarterback on the run (`chasing`) does he go by the
// side named across that way.
export function shoulderOf(dx, dy, w, chasing) {
  const d = hypot2(dx, dy);
  if (d < 1e-3 || !w) return 0;
  return chasing ? ((-dy * w - 0.1 * dx) / d > 0 ? 1 : -1) : w;
}

// How long an ordinary rep holds on the measured clock, should the snap
// itself say too little.
const USUAL = 3.6;

// The usual hold, drawn toward what the other rushers of this snap were
// given, so that it follows however the simulation is tuned.
function usualOf(s, b) {
  let sum = USUAL * 2, n = 2;
  if (s && Array.isArray(s.defense) && !replayed(s)) for (const d of s.defense) {
    const w = d !== b && d.rush ? d.rush.winT : NaN;
    if (Number.isFinite(w) && w > 0.5 && w < 12) { sum += w; n++; }
  }
  return sum / n;
}

// ---- Where a man running a route will be.
export const AHEAD = { n: 12, h: 0.1 };
const tracks = new WeakMap(), spot = { x: 0, y: 0 };
// Half a man's width as the picture spaces men (motion.js).
const girthOf = (p) => (p && (p.pos === "OL" || p.pos === "DL" || p.pos === "EDGE") ? 0.45 : 0.31);

// The path a play fake lays out for its back, while he is on it.
function fakeOf(s, p) {
  const F = s.playAction;
  return F && F.path && F.path.xs && F.path.xs.length > 1 && F.rb === p.id && F.off == null && F.then === "route" && F.exit && s.t < F.out - 1e-6 ? F : null;
}
function fakeAt(P, t, o) {
  const n = P.xs.length - 1, f = Math.min(n, Math.max(0, t * 60)), i = Math.min(n - 1, Math.floor(f)), u = f - i;
  o.x = P.xs[i] + (P.xs[i + 1] - P.xs[i]) * u; o.y = P.ys[i] + (P.ys[i + 1] - P.ys[i]) * u;
}
// Whether his route can be run ahead. A route the coverage chooses is not
// foreseen, nor one he has been knocked off or has left.
function foreseen(s, p) {
  const r = p.route, run = r && r.run;
  if (!measured(s) || replayed(s) || !run || run.left || run.covert || !Array.isArray(run.legs) || !run.legs[run.k] || !Array.isArray(r.pts)) return false;
  if (p.busted || (p.routeKey && r.key && r.key !== p.routeKey && !p.jetSnap)) return false;
  if (!p.attrs || p.attrs.body !== 2 || p.contact || s.scramble || s.rpoRun || (s.phase !== "live" && s.phase !== "air")) return false;
  if (s.phase === "air" && s.ball && s.ball.targetId === p.id) return false;
  return p.status === "route" || p.status === "check";
}
// His spots every AHEAD.h seconds from now, in the simulation's yards, run
// on a copy of him. Kept for a few frames and shared by the pairs.
function trackOf(s, p) {
  let T = tracks.get(p);
  if (T && s.t >= T.t && s.t - T.t < 0.09 && Math.abs(p.x - T.x0) + Math.abs(p.y - T.y0) < 1.5) return T;
  if (!T) tracks.set(p, (T = { t: 0, x0: 0, y0: 0, at: new Float64Array(2 * (AHEAD.n + 2)) }));
  T.t = s.t; T.x0 = p.x; T.y0 = p.y;
  const r = p.route, F = fakeOf(s, p), o = F ? F.exit : p;
  const g = { x: o.x, y: o.y, vx: o.vx || 0, vy: o.vy || 0, attrs: p.attrs, fatigue: p.fatigue, held: 1, faceTarget: null, startAt: p.startAt || 0, route: { pts: r.pts, idx: r.idx || 0, run: { ...r.run } } };
  const run = g.route.run;
  let t = F ? F.out : s.t, over = false, blind = false, ox = 0, oy = 0;
  const q = spot;
  if (F) { fakeAt(F.path, s.t, q); ox = p.x - q.x; oy = p.y - q.y; }
  T.at[0] = p.x; T.at[1] = p.y;
  for (let i = 1; i < AHEAD.n + 2; i++) {
    const to = s.t + i * AHEAD.h;
    if (F && to <= F.out) fakeAt(F.path, to, q);
    else {
      const n = Math.max(1, Math.ceil((to - t) * 30 - 1e-6)), h = (to - t) / n;
      for (let j = 0; j < n && h > 0; j++) {
        t += h;
        // Coming to a spot where the coverage decides what he does, he is
        // taken to run straight on.
        const L = run.legs[run.k];
        if (!blind && run.dep >= 0 && L.j >= run.dep && L.l - ((g.x - L.ax) * L.ux + (g.y - L.ay) * L.uy) < 4) blind = true;
        if (!blind) {
          if (!over) { const res = runStep(g, t, h); over = res !== "run" && res !== "wait"; }
          if (over) brake(g, h);
        }
        g.x += g.vx * h; g.y += g.vy * h;
      }
      q.x = g.x; q.y = g.y;
    }
    T.at[i * 2] = q.x + ox; T.at[i * 2 + 1] = q.y + oy;
  }
  return T;
}

// A reader for one rep.
export function createReader(spec) {
  const sim = spec.sim, a = sim && sim.a, b = sim && sim.b, scale = (sim && sim.scale) || 1;
  const rush = () => (b && b.rush) || null;
  const s0 = a && b ? stateOf(spec) : null;
  const rec = s0 ? recordOf(s0, a, b) : null;
  const r0 = rush();
  const kept = !!r0 && "shedAt" in r0;
  const shaped = kept && (Number.isFinite(r0.hip) || "onT" in r0 || !!(s0 && s0.pocket));
  let shown = 0, shownAt = 0, seenE = -1, seenT = 0, stalled = false, was = Infinity, told = sideOf(rec) || sideOf(r0), odds = 0.5;
  const way = [0, 0, 0], aim = [0, 0, 0], mate = [0, 0], usual = kept ? usualOf(s0, b) : USUAL;
  const snap = s0 ? `${s0.setup ? s0.setup.seed : ""}|${s0.los}|${s0.togo}` : "";
  // His place among the rushers of the snap, the same however it is drawn.
  let nth = -1, all = -1;
  if (s0 && Array.isArray(s0.defense) && r0) {
    nth = all = 0;
    for (const d of s0.defense) {
      if (d === b) break;
      if (!d.rush) continue;
      all++;
      if (!!d.rush.edge === !!r0.edge) nth++;
    }
  }
  const passers = [], pool = [];
  // When he is due to come free. A replay keeps only the last time, which
  // belongs to this rep if the rep ended then.
  function shedAt(s, r) {
    if (rec && Number.isFinite(rec.shedAt)) return rec.shedAt;
    const at = r.shedAt;
    if (!Number.isFinite(at)) return null;
    if (replayed(s) && rec && (rec.t1 == null || Math.abs(rec.t1 - at) > 0.1)) return null;
    return at;
  }

  // Seconds left on the clock of a live rep. `shedAt` leaves out the
  // quarterback's drift and the collapse still to come.
  function left(s, r, at) {
    const said = Math.max(0, at - s.t);
    if (replayed(s) || !Number.isFinite(r.winT) || !Number.isFinite(r.engagedT) || r.phase !== "engaged") return said;
    if (r.engagedT !== seenE) { seenE = r.engagedT; seenT = s.t; stalled = false; } else if (s.t - seenT > 0.2) stalled = true;
    if (stalled) return Infinity;
    const c = s.pocketCollapse || 0, wear = shaped ? 1.3 : 0.8, rate = 1 + c * wear, need = Math.max(0, r.winT - r.engagedT);
    const r0 = rate + (s.qbDrift || 0) * 0.6 * (r.edge ? 1 : 0.2);
    // A clock kept some other way is taken at its word.
    if (Math.min(Math.abs(need / rate - said), Math.abs(need / r0 - said)) > 0.08) return said;
    // The collapse grows 0.9 a second up to 1.2, from 0.35 s after the
    // last beat, and the clock with it.
    const wait = shaped && !(c > 0) && Number.isFinite(s.lastBeat) ? Math.max(0, s.lastBeat + 0.35 - s.t) : 0;
    if (wait > 0) {
      if (need <= r0 * wait) return need / r0;
      return wait + worn(need - r0 * wait, r0, 0, wear);
    }
    return worn(need, r0, c, wear);
  }
  function worn(need, r0, c, wear) {
    const g = 0.9 * wear, span = (c > 0 || shaped) && c < 1.2 ? (1.2 - c) / 0.9 : 0, got = r0 * span + 0.5 * g * span * span;
    if (need <= got) return (Math.sqrt(r0 * r0 + 2 * g * need) - r0) / g;
    return span + (need - got) / (r0 + g * span);
  }

  return {
    // A seed and a turn in the deal that do not hang on the frame rate.
    seed: s0 ? hash(`${snap}|${a.id}|${b.id}`) : spec.seed,
    deal: nth >= 0 ? { n: all, r: nth, o: hash(snap) & 0xffff } : spec.deal,
    rush: () => nameOf(rec && rec.move) || rushOf(rush()),
    // Whether the blocker is a tackle, who meets rushers off to one side.
    wide: !!a && (a.label === "LT" || a.label === "RT"),
    // Seconds until he comes free, or Infinity.
    due() {
      const s = stateOf(spec), r = rush();
      let due = Infinity;
      if (s && r && kept) {
        const at = shedAt(s, r);
        if (open(s) && at !== null && at - s.t > -0.5) due = left(s, r, at);
      } else {
        const d = spec.shedIn ? spec.shedIn() : Infinity;
        due = Number.isFinite(d) ? Math.max(0, d) : Infinity;
      }
      if (Number.isFinite(due)) was = due; else if (s && open(s) && r && r.phase === "engaged") was = Infinity;
      return due;
    },
    // How far the rusher is winning, 0..1. A quick win shows from the
    // start and any win shows as it comes due.
    odds(due) {
      if (!kept) return spec.odds ? spec.odds() : 0.5;
      const s = stateOf(spec);
      if (!s || !open(s)) return odds;
      if (!Number.isFinite(due)) return (odds = 0.2);
      const age = rec && Number.isFinite(rec.t0) ? Math.max(0, s.t - rec.t0) : 0;
      const base = Math.min(0.8, Math.max(0.2, 0.5 + (usual - (age + due)) * 0.35));
      return (odds = base + (1 - base) * sat(1 - (due - 0.4) / 1.6));
    },
    // Whether a rep that has just ended was won, where the caller did not say so.
    won() {
      const s = stateOf(spec), r = rush();
      if (!s || !r || !kept || !open(s) || r.phase === "engaged" || b.down > 0) return false;
      // Brushed free by a quarterback on the move, he is given the moment.
      if (shaped && Number.isFinite(r.shedAt) && Math.abs(s.t - r.shedAt) < 0.2 && r.blockerId === a.id) return true;
      return was < 0.35;
    },
    // The world direction the rusher means to go round in, or null.
    way() {
      const s = stateOf(spec), w = sideOf(rec) || sideOf(rush()) || told;
      if (w) told = w;
      if (s && w) {
        // Across his way to the quarterback, as the drawing underneath has
        // it (shedOf in gameday/motion.js). Level with him, the deep side.
        const q = s.qb || a, dx = q.x - b.x, dy = q.y - b.y, l = hypot2(dx, dy);
        if (l > 1e-3) { const k = (-dy * w - 0.7 * dx) / l > 0 ? 1 : -1; way[0] = (-dy / l) * k; way[1] = (dx / l) * k; return way; }
      }
      return (spec.byWay && spec.byWay()) || null;
    },
    // Whether the simulation carries him round the blocker itself, as the
    // shaped pocket does.
    rounds: () => shaped,
    // The side named now, in world x. It may change early in a rep.
    named: () => sideOf(rec) || sideOf(rush()) || told,
    // Seconds before the win that this move starts for the hip.
    build(name) { return BUILD[name] || 0.6; },
    // How far onto the hip the simulation has him, 0..1, or null where
    // that is not kept.
    hip() {
      const s = stateOf(spec), r = rush();
      return s && r && !replayed(s) && r.phase === "engaged" && Number.isFinite(r.hip) ? sat(r.hip) : null;
    },
    // The shoulder he will come out by `ahead` seconds from now: 1 to the
    // left of his way to the quarterback, -1 to the right, 0 unknown.
    shoulder(ahead = 0) {
      const s = stateOf(spec), q = s && s.qb, r = rush(), w = sideOf(rec) || sideOf(r) || told;
      if (!q || !r || !w) return 0;
      const h = Math.min(0.7, Math.max(0, ahead));
      const dx = q.x - b.x + ((q.vx || 0) - (b.vx || 0)) * h, dy = q.y - b.y + ((q.vy || 0) - (b.vy || 0)) * h;
      const out = r.side || Math.sign(b.x - (s.ballX ?? 26.65)) || 1;
      // His drop early on says nothing of where he will run.
      const chasing = w === out && (!!r.edge || a.label === "LT" || a.label === "RT") && ahead <= 1 && hypot2(q.vx || 0, q.vy || 0) > 3;
      return shoulderOf(dx, dy, w, chasing);
    },
    // Tells the drawing underneath which shoulder he is shown taking, for
    // a win due `ahead` seconds from now, so that it sends him by that one
    // (showShed in gameday/motion.js). 0 takes it back.
    show(k, ahead = 0) {
      const s = stateOf(spec);
      if (!s || !b || !kept || replayed(s)) return;
      const at = s.t + (Number.isFinite(ahead) ? ahead : 0);
      if (k === shown && (!k || Math.abs(at - shownAt) < 0.1)) return;
      shown = k; shownAt = at;
      showShed(b, a.id, k, at);
    },
    // The shoulder the drawing underneath sends him by, once he has won,
    // counted the same way. 0 while that is not known.
    drawn() {
      const s = stateOf(spec);
      if (!s || !s.byId || !s.qb || !a.block || s.phase !== "live") return 0;
      const F = freedState(s, a, replayed(s)), g = F && F.rusherId === b.id && F.givesAll;
      if (!g) return 0;
      // He gives way to the other side.
      const c = g[0] * (s.qb.y - b.y) - g[1] * (s.qb.x - b.x);
      return Math.abs(c) < 1e-3 ? 0 : c > 0 ? 1 : -1;
    },
    // A second blocker the simulation has on this rusher, in the pair's
    // yards, or null.
    helper() {
      const s = stateOf(spec), L = s && s.blocks;
      if (!Array.isArray(L) || !s.byId) return null;
      for (let i = L.length - 1; i >= 0; i--) {
        const r = L[i];
        if (!r || r.kind !== "double" || r.on !== b.id || r.by === a.id || s.t < r.t0 || (r.t1 != null && s.t > r.t1)) continue;
        const h = s.byId[r.by];
        if (!h || !Number.isFinite(h.x)) return null;
        const q = drawnAt(s, h);
        mate[0] = q.x / scale; mate[1] = q.y / scale;
        return mate;
      }
      return null;
    },
    // Whether the simulation itself takes him round that way.
    told: () => !!(sideOf(rec) || sideOf(rush()) || told),
    // Whether the ball has gone, or the tackle is made, and the rep is
    // only winding down.
    over() { const s = stateOf(spec); return !!s && !open(s); },
    // Whether a tackle is under way, when rushers let go run to the pile.
    pile() { const s = stateOf(spec); return !!s && !!tackleAt(s); },
    pileAt() {
      const s = stateOf(spec), T = s && tackleAt(s), c = T && s.byId && s.byId[T.carrier];
      if (!c || !Number.isFinite(c.x)) return null;
      aim[0] = c.x / scale; aim[1] = c.y / scale;
      return aim;
    },
    // Teammates of the blocker within `reach` of (x, y) who keep to their
    // own path past a pair (canGive in director.js), in the pair's yards.
    // Defenders are left out, since some may be hidden from the viewer.
    // `track`: where his route takes him, every AHEAD.h seconds, when that
    // can be told.
    passers(x, y, reach) {
      passers.length = 0;
      const s = stateOf(spec);
      if (!s || !a || !b || s.phase === "dead" || !Array.isArray(s.offense)) return passers;
      const X = x * scale, Y = y * scale, far = reach * scale;
      for (const p of s.offense) {
        if (!p || Math.abs(p.x - X) > far || Math.abs(p.y - Y) > far || p === a || p === s.qb || p.down > 0 || p.block || p.screenBlock) continue;
        if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
        const o = pool[passers.length] || (pool[passers.length] = {});
        const q = drawnAt(s, p);
        o.id = p.id; o.x = q.x / scale; o.y = q.y / scale; o.vx = (q.vx || 0) / scale; o.vy = (q.vy || 0) / scale; o.girth = girthOf(p);
        o.track = null;
        if (foreseen(s, p)) {
          const T = trackOf(s, p), u = (s.t - T.t) / AHEAD.h, K = o.own || (o.own = new Float64Array(2 * (AHEAD.n + 1)));
          K[0] = o.x; K[1] = o.y;
          for (let j = 2; j < K.length; j++) K[j] = (T.at[j] + (T.at[j + 2] - T.at[j]) * u + (j & 1 ? q.y - p.y : q.x - p.x)) / scale;
          o.track = K;
        }
        passers.push(o);
      }
      return passers;
    },
    girth: (k) => girthOf(k ? b : a),
    // The quarterback, in the pair's yards.
    aim() {
      const s = stateOf(spec), q = s && s.qb;
      if (!q || !Number.isFinite(q.x)) return null;
      aim[0] = q.x / scale; aim[1] = q.y / scale;
      return aim;
    },
  };
}

// What the staging of a rep needs besides: whether the hold is one of the
// short, loose ones of a screen or an option, and which side of the
// blocker has room for the rusher to show on.
export function createStage(spec) {
  const sim = spec.sim, a = sim && sim.a, b = sim && sim.b, scale = (sim && sim.scale) || 1;
  const s0 = a && b ? stateOf(spec) : null;
  const r0 = b && b.rush;
  const shaped = !!r0 && (Number.isFinite(r0.hip) || "onT" in r0 || !!(s0 && s0.pocket));
  const d = s0 && s0.drop;
  const loose = !!s0 && !shaped && !!(s0.screen || a.screenBlock || s0.dropKey === "screenDrift" || (s0.playDef && s0.playDef.family === "screen") || (d && (d.rpo || d.shovel)) || s0.rpoRun);
  return {
    loose,
    // +1 when there is more room to the left of the way (ux, uy), -1 to
    // the right, 0 when neither. Only teammates are read, since a defender
    // may be hidden from the viewer. `lean` > 0 favours the left.
    room(ux, uy, lean = 0) {
      const s = stateOf(spec);
      if (!s || !a || !Array.isArray(s.offense)) return 0;
      let score = lean, n = 0;
      for (const p of s.offense) {
        if (!p || p === a || p === s.qb || !(p.block || p.screenBlock) || !Number.isFinite(p.x)) continue;
        const dx = drawnDx(s, a, p) / scale, dy = drawnDy(s, a, p) / scale, dist = hypot2(dx, dy);
        if (dist > 3.2 || dist < 1e-3) continue;
        const across = -dx * uy + dy * ux;
        if (Math.abs(across) < 0.2) continue;
        n++;
        const mate = p.block && b && (p.block.dbl === b.id || p.block.rusherId === b.id);
        // Tackles drop back out of the way; a man inside crowds more.
        const wide = p.block && p.block.role === "out" ? 0.4 : 1;
        score -= Math.sign(across) * (1 - dist / 3.2) * (mate ? 3 : wide);
      }
      if (!n) return 0;
      // Keep the middle of the field open: lean away from the quarterback.
      const mid = s.qb && Number.isFinite(s.qb.x) ? s.qb.x : Number.isFinite(s.ballX) ? s.ballX : a.x, off = (a.x - mid) / scale;
      if (Math.abs(off) > 0.6) score += Math.sign(-uy * off) * 0.8;
      return Math.abs(score) < 0.05 ? 0 : Math.sign(score);
    },
  };
}
