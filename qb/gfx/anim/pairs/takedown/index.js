// Tackles and sacks played through the simulation's own struggle
// (`s.tackle`): contact at t0, a drive, the fall from fallT, down at t1.
//
// The bodies are worked out from the record and the clock alone and laid
// over whatever else contact shows, so live play, replays, skipped plays
// and the aftermath all draw the same tackle.
import { Pose, blankPose, blendPose, blendWay, followWay } from "../rig.js";
import { bodyOf } from "../replay.js";
import { buildOf as usualBuild, snapSeed } from "../sim-adapter.js";
import { clamp, sat, smooth, smoother, wrap, lerp } from "../math.js";
import { tackleOf, readTackle, sameLayout, markOf, begun, STRAIGHT } from "./read.js";
import { recorded, fromFrames, fromTrail, headingOf, heldOffset, guessBearing, coastPath, evenPath } from "./past.js";
import { canEnter, createEntry, stepBack } from "./enter.js";
import { createInside } from "./inside.js";
import { fromLens, offLens } from "./lens.js";
import { makePlan } from "./plan.js";
import { createPoser, heldPlan } from "./pose.js";
import { warmUp, warmed } from "./warm.js";

const SLOTS = 7, HZ = 60;
const REVISE = 0.25; // seconds to ease onto a plan the simulation changed
// Seconds the director keeps what was on a man underneath his way in.
export const UNDER = 0.3;

// Seconds each man takes to come into the tackle.
const fadeOf = (P, m) => (!m.i ? 0.2 : m.lead ? (P.kind === "hit" || P.kind === "dive" ? 0.16 : 0.18) : 0.24);

function scaled(Q, k, out) {
  out.build = Q.build; out.mass = Q.mass; out.k = Q.k * k; out.yaw = Q.yaw;
  out.root = [Q.root[0] * k, Q.root[1] * k, 0];
  for (let i = 0; i < Q.p.length; i++) { const p = Q.p[i]; out.p[i] = [p[0] * k, p[1] * k, p[2] * k]; out.q[i] = Q.q[i]; }
  out.curl = [Q.curl[0], Q.curl[1]]; out.planted = [false, false]; out.grip = [null, null]; out.socket = Q.socket;
  return out;
}

// The last recorded step behind a tape, when it carries them.
function lastStep(s, tape) {
  const rec = tape && tape.recording, fr = rec && rec.frames;
  if (!fr || !fr.length || !s.offense || !s.defense || !rec.state || rec.state.offense !== s.offense) return null;
  const n = s.offense.length;
  if (fr[0].length !== (n + s.defense.length) * SLOTS + 5) return null;
  return (id, t = Infinity) => {
    let i = s.offense.findIndex((p) => p.id === id);
    if (i < 0) { i = s.defense.findIndex((p) => p.id === id); if (i < 0) return null; i += n; }
    const f = fr[clamp(Math.round(t * HZ) - 1, 0, fr.length - 1)], j = i * SLOTS;
    return { x: f[j], y: f[j + 1], vx: f[j + 3], vy: f[j + 4] };
  };
}

// The side each man holds the carrier from. Where the simulation carries
// him straight it keeps that side to the whistle, so it reads the same
// whenever it is looked at.
function sideOf(c, d) {
  if (!c || !d) return undefined;
  const dx = d.x - c.x, dy = d.y - c.y;
  return Math.hypot(dx, dy) > 0.02 ? Math.atan2(dy, dx) : undefined;
}
function observe(s, R, get) {
  const c = get(R.carrier), d = get(R.by);
  const at = R.at || [c.x, c.y];
  let spot = R.spot;
  if (!spot) spot = s.phase === "dead" ? [c.x, c.y] : [at[0] + (c.vx || 0) * 0.4, at[1] + (c.vy || 0) * 0.4];
  const sp = Math.hypot(c.vx || 0, c.vy || 0), moved = Math.hypot(spot[0] - at[0], spot[1] - at[1]) > 0.15;
  const head = sp > 1.5 ? Math.atan2(c.vy, c.vx) : moved && R.kind !== "sack" ? Math.atan2(spot[1] - at[1], spot[0] - at[0]) : (R.up * Math.PI) / 2;
  let bearing = sideOf(c, d);
  if (bearing === undefined) bearing = R.kind === "sack" && moved ? Math.atan2(at[1] - spot[1], at[0] - spot[0]) : head + R.guess;
  return { bearing, angle: wrap(bearing - head), at, spot, near: {} };
}

// The same where tacklers drift round him on the way down: read from the
// record, or from what was kept of the moment they met. `past(id, t)`.
const FRESH = 0.15; // seconds after meeting that places still tell of it
function recall(s, R, t, get, past) {
  const G = observe(s, R, get), c0 = past && past(R.carrier, R.t0);
  const v = R.hit || (c0 ? { vx: c0.vx || 0, vy: c0.vy || 0 } : null);
  let bearing;
  if (R.hit && R.angle !== null) bearing = headingOf(R, v.vx, v.vy) + R.angle;
  else {
    if (c0) bearing = sideOf(c0, past(R.by, R.t0));
    if (bearing === undefined) { const o = heldOffset(s, R.by); if (o) bearing = sideOf({ x: 0, y: 0 }, { x: o[0], y: o[1] }); }
    if (bearing === undefined && s.phase !== "dead" && t - R.t0 < FRESH) bearing = sideOf(get(R.carrier), get(R.by));
    if (bearing === undefined) {
      const g = guessBearing(R, G.at, G.spot), e = sideOf(get(R.carrier), get(R.by));
      bearing = e !== undefined && Math.abs(wrap(e - g)) < 0.6 ? e : g;
      G.guessed = true;
    }
  }
  G.bearing = wrap(bearing);
  if (v) {
    G.angle = wrap(bearing - headingOf(R, v.vx, v.vy));
    G.v = [v.vx, v.vy];
  }
  return G;
}
function recallNear(s, R, h, get, past) {
  let b = past ? sideOf(past(R.carrier, h.t), past(h.id, h.t)) : undefined;
  if (b === undefined) { const o = heldOffset(s, h.id); if (o) b = sideOf({ x: 0, y: 0 }, { x: o[0], y: o[1] }); }
  return b !== undefined ? b : sideOf(get(R.carrier), get(h.id));
}

// One play's tackle.
function createTake(scale, build, seed) {
  const take = { scale, seed, R: null, G: null, P: null, mark: {}, pose: null, old: null, oldAt: 0, ids: new Map(), cache: null, rest: null, out: [], deadAt: null };

  take.sync = (s, T, t, get, live, tape = null) => {
    if (s.phase === "dead") take.deadAt = s.t;
    // A guess gives way once the recorded steps turn up.
    if (take.G && take.G.guessed && !live && recorded(s, tape)) { take.G = null; take.R = null; take.mark.T = null; }
    if (take.P && markOf(T, take.mark)) return true;
    markOf(T, take.mark);
    const R = readTackle(s, T);
    if (!R) return false;
    if (take.R && (take.R.t0 !== R.t0 || take.R.carrier !== R.carrier)) { take.G = null; take.P = null; take.R = null; }
    const drifts = !STRAIGHT || !!R.hit;
    const past = !drifts ? null : fromFrames(s, recorded(s, tape), R) || fromTrail(s, R);
    if (!take.G) {
      take.G = drifts ? recall(s, R, t, get, past) : observe(s, R, get);
      if (past) take.G.guessed = false;
    }
    let kept = sameLayout(take.R, R);
    if (!R.spot && s.phase === "dead") {
      const c = get(R.carrier);
      if (Math.hypot(c.x - take.G.spot[0], c.y - take.G.spot[1]) > 0.05) { take.G.spot = [c.x, c.y]; kept = false; }
    }
    const kind = R.sack ? "sack" : "tackle", clip = `takedown-${R.named}`;
    if (kept && R.helpers.length === take.R.helpers.length) {
      for (const M of take.meta) M.clip = clip;
      return true;
    }
    const c = get(R.carrier);
    for (const h of R.helpers) if (take.G.near[h.id] === undefined) { const b = drifts ? recallNear(s, R, h, get, past) : sideOf(c, get(h.id)); if (b !== undefined) take.G.near[h.id] = b; }
    // One more man joining leaves the rest as laid out.
    const L = kept ? { ...take.R, helpers: R.helpers } : R;
    const G = take.G;
    if (drifts && !kept) {
      const at = R.at || G.at, spot = R.spot || G.spot;
      G.way = G.v ? coastPath(at, spot, G.v[0], G.v[1], R.t1 - R.t0) : evenPath(at, spot);
    }
    const P = makePlan(L, G, (id) => build(s.byId[id]), scale);
    // A plan already shown gives way gradually.
    if (live && take.P && !kept && t >= R.t0) { take.old = take.pose; take.oldMen = take.P.men; take.oldAt = t; }
    else if (!kept) take.old = null;
    warmed();
    take.pose = createPoser(P, { keep: true, now: t });
    take.busy = true;
    take.R = L; take.P = P; take.cache = null; take.rest = null; take.held = null;
    take.ids = new Map(P.men.map((m) => [m.id, m]));
    take.meta = P.men.map((m) => ({ kind, role: m.role, partner: m.i ? R.carrier : R.by, clip }));
    take.out = P.men.map((m, i) => take.out[i] || new Pose(m.build));
    // For the view out of the carrier's own helmet (layers/takedown/eye.js).
    take.told = { t0: P.t0, fallT: P.fallT, t1: P.t1, kind: P.kind, way: P.F, inside: false };
    return true;
  };

  take.path = (t) => {
    const P = take.P, u = sat((t - P.t0) / P.total), e = 1 - (1 - u) * (1 - u);
    if (P.way) return P.way(u);
    return [lerp(P.at[0], P.spot[0], e), lerp(P.at[1], P.spot[1], e)];
  };
  // Where the carrier is drawn from at `t`, in world yards.
  take.place = (s, t, lead) => {
    const P = take.P, c = s.byId[P.R.carrier];
    if (s.phase === "dead" || !c) return P.spot;
    let x = c.x + (c.vx || 0) * lead, y = c.y + (c.vy || 0) * lead;
    if (P.R.at && P.R.spot && (!P.way || take.G.v)) {
      // The line he is carried along, without the step back at its start
      // or the jump a replay makes where he was caught.
      const [ex, ey] = take.path(t), off = Math.hypot(x - ex, y - ey);
      const w = P.way ? lerp(smooth((off - 0.6) / 0.6), 1, smooth((t - P.t0 - 0.1) / 0.3)) : smooth((off - 0.35) / 0.5);
      x = lerp(ex, x, w); y = lerp(ey, y, w);
    }
    // Arrive on the spot the simulation named.
    const span = Math.min(0.25, P.drop), w = P.R.spot ? smooth((t - (P.t1 - span)) / span) : 0;
    return w > 0 ? [lerp(x, P.spot[0], w), lerp(y, P.spot[1], w)] : [x, y];
  };

  // World poses of everyone in it at `t`.
  take.at = (t, x, y, into = take.out) => {
    const P = take.P, k = 1 / scale;
    const B = take.pose(t, x * k, y * k);
    let O = null, w = 1;
    if (take.old) {
      w = smooth((t - take.oldAt) / REVISE);
      if (w >= 1 || t < take.oldAt) take.old = null; else O = take.old(t, x * k, y * k);
    }
    for (let i = 0; i < B.length; i++) {
      let Q = B[i];
      if (O) { const j = take.oldMen.findIndex((m) => m.id === P.men[i].id); if (j >= 0 && t >= take.oldMen[j].from) Q = blendPose(blankPose(Q.build), O[j], Q, w); }
      scaled(Q, scale, into[i] || (into[i] = new Pose(Q.build)));
    }
    return into;
  };
  // The same with nobody going down, for the helmet replay.
  take.up = (t, x, y, into = take.out) => {
    if (!take.held) { const P = heldPlan(take.P); take.held = { P, pose: createPoser(P, { keep: true, now: t }) }; }
    const B = take.held.pose(t, x / scale, y / scale);
    for (let i = 0; i < B.length; i++) scaled(B[i], scale, into[i] || (into[i] = new Pose(B[i].build)));
    return into;
  };
  take.lying = () => {
    if (!take.rest) {
      const P = take.P, k = 1 / scale, pose = take.pose;
      const all = () => pose(P.end, P.spot[0] * k, P.spot[1] * k).map((Q) => Q.clone());
      if (pose.fix.length >= P.men.length) take.rest = all();
      else {
        // Read only once the fall is near, by when the later men are laid out.
        const rest = (take.rest = new Array(P.men.length));
        let got = null;
        for (let i = 0; i < rest.length; i++) Object.defineProperty(rest, i, { enumerable: true, configurable: true, get: () => (got || (got = all()))[i] });
      }
    }
    return take.rest;
  };
  take.has = (id, t) => { const m = take.ids.get(id); return !!m && t >= m.from - 1e-4; };
  return take;
}

// Lays tackles over a contact session (createSession in director.js).
export function withTakedown(make, opts = {}) {
  const build = opts.build || usualBuild;
  let takes = new WeakMap(), cur = null, slots = null, bodies = null, ways = new Map(), entries = new Map(), lastT = null, lag = 0, taped0 = false, wasLensed = false, rec = null, clock = null, size = 1, prior = null, before = [], after = [];
  const hook = {
    // For the director: the tackle under way in `s` at `t`.
    of(s, t) {
      if (!s.tackle) return null;
      const take = takes.get(s.offense);
      return take && take.P && begun(take.R, t) ? take : null;
    },
  };
  const inner = make(hook), inside = createInside();

  const find = (s, replay) => {
    const take = takes.get(s.offense);
    if (take || !replay || !cur || !cur.R || !s.tackle) return take;
    // A tape may be played over a copy; fall back on the latest play.
    return cur.seed === snapSeed(s) && cur.R.t0 === s.tackle.t0 ? cur : undefined;
  };
  const takeFor = (s, scale, replay) => {
    let take = find(s, replay);
    if (!take || take.scale !== scale) { take = createTake(scale, build, snapSeed(s)); takes.set(s.offense, take); }
    return take;
  };

  // The recording, with the tackle in it for whoever reads falls back.
  function wrapRec(base, take) {
    if (rec && rec.base === base && rec.take === take) return rec;
    const spare = [];
    rec = {
      base, take, scale: take.scale,
      get tracks() { return base ? base.tracks : []; },
      get bytes() { return base ? base.bytes : 0; },
      get deadAt() { return take.deadAt ?? (base ? base.deadAt : null); },
      get end() { return Math.max(base ? base.end : 0, (take.deadAt ?? take.R.t1) + 10); },
      at(t, ...more) {
        const out = base ? base.at(t, ...more) : new Map(), P = take.P;
        if (!P || !begun(P, t)) return out;
        const [x, y] = take.path(t), B = take.at(t, x, y, spare);
        P.men.forEach((m, i) => { if (t >= m.from - 1e-4) out.set(m.id, { ...take.meta[i], pose: B[i], w: 1, age: t - m.from }); });
        return out;
      },
    };
    return rec;
  }

  const api = {
    get pairs() { return inner.pairs; },
    get slots() { return slots || inner.slots; },
    get bodies() { return bodies || inner.bodies; },
    get recording() { return cur && cur.P ? wrapRec(inner.recording, cur) : inner.recording; },
    recordingOf(s) { const r = inner.recordingOf(s), take = s && takes.get(s.offense); return take && take.P ? wrapRec(r, take) : r; },
    paceFall(s) {
      const T = s && s.tackle ? tackleOf(s) : null;
      if (T && s.phase === "dead") {
        const take = takeFor(s, (takes.get(s.offense) || { scale: size }).scale, false);
        take.sync(s, T, s.t, (id) => s.byId[id], false);
      }
      return inner.paceFall(s);
    },
    reset() { takes = new WeakMap(); cur = slots = bodies = rec = clock = lastT = null; ways = new Map(); entries = new Map(); prior = null; inside.end(); inner.reset(); },
    update(f, read, drawn) {
      const s = f.state;
      if (!s.tackle || s.phase === "presnap") {
        prior = s.phase === "presnap" ? null : s.offense;
        if (cur || slots) { slots = bodies = null; if (!s.tackle) cur = null; }
        size = f.scale || 1;
        if (s.physics !== 1 && !f.cut) warmUp();
        return inner.update(f, read, drawn);
      }
      const T = tackleOf(s), scale = (size = f.scale || 1), replay = f.replay || !!s.tape;
      const lead = s.phase === "dead" ? 0 : Math.min(f.lead || 0, 0.05);
      let t = f.t ?? s.t + (s.phase === "dead" ? f.deadFor || 0 : lead);
      if (!T || !begun(T, t)) {
        slots = bodies = null; lastT = null; lag = 0;
        cur = T ? find(s, replay) || null : null;
        prior = s.offense;
        if (T && !f.cut) warmUp();
        return inner.update(f, read, drawn);
      }
      const take = takeFor(s, scale, replay);
      // Back from a replay to the finished play: carry on from where it was.
      if (!replay && s.phase === "dead" && f.t === undefined) {
        if (take.away && take.seen !== undefined) take.plus = Math.max(0, take.seen - t);
        take.away = false; take.seen = t += take.plus || 0;
      } else if (replay) take.away = true;
      if (!(take.P && markOf(T, take.mark)) || (take.G.guessed && (replay || s.phase === "dead"))) {
        take.mark.T = null;
        const tape = f.tape || (f.frame && f.frame.tape) || null, taped = replay ? lastStep(s, tape) : null;
        take.sync(s, T, t, taped ? (id) => taped(id) || s.byId[id] : (id) => s.byId[id], !replay && !f.cut, tape);
      } else if (s.phase === "dead") take.deadAt = s.t;
      // A tape that runs on into its ending skips a step at the whistle.
      // That step is taken up over the moments after.
      if (lag || taped0) {
        const on = !f.cut && !f.rewound && lastT !== null && clock === take && s.phase === "dead" && f.dt >= 0;
        if (!on) lag = 0;
        else if (taped0 && !s.tape) { const skip = t - lastT - f.dt; lag = skip > 1e-3 && skip < 0.05 && f.dt > 0 ? skip : 0; }
        else lag = Math.max(0, lag - 0.1 * f.dt);
        t -= lag;
      }
      taped0 = !!s.tape;
      cur = take;
      const base = inner.update(f, read, drawn);
      const P = take.P, [x, y] = take.place(s, t, lead);
      const within = (take.told.inside = inside.begin(f, take, t, x, y));
      const lensed = !within && fromLens(f, take);
      const jump = f.cut || lastT === null || t < lastT - 1e-6 || t - lastT > 0.25 || clock !== take || (lensed !== wasLensed && lastT !== null);
      // Played into from before contact, or on through it.
      const flowing = !f.cut && !f.rewound && (jump ? lastT === null && prior === s.offense : true);
      const dt = jump ? (f.seen ? f.seen.h : 0) : t - lastT;
      if (jump) { ways = new Map(); entries = new Map(); }
      lastT = t; clock = take; prior = null; wasLensed = lensed;
      let was = null, next = null;
      const at = lensed ? take.up : take.at;
      // Men yet to join are laid out one a frame.
      if (!take.busy) { const pose = lensed ? take.held && take.held.pose : take.pose; if (pose) pose.ahead(); }
      take.busy = false;
      // core.js leaves out whoever holds the man we look out of, so what
      // he is coming out of is let finish.
      const unseen = !within && !!f.frame && f.frame.eyes === P.R.carrier;

      const still = t >= P.end && !take.old && !lensed;
      let B;
      if (still && take.cache && take.cache.x === x && take.cache.y === y) B = take.cache.B;
      else {
        B = at(t, x, y);
        take.cache = still ? { x, y, B, bodies: B.map((Q, i) => bodyOf(Q, null, take.meta[i])) } : null;
      }
      const out = new Map(base);
      for (let i = 0; i < P.men.length; i++) {
        const m = P.men[i];
        if (t < m.from - 1e-4) continue;
        if (unseen && !lensed && i > 0 && base.has(m.id) && base.get(m.id).partner !== P.R.carrier) continue;
        const kept = (within || lensed) && i > 0, Q = !kept ? B[i] : lensed ? offLens(f, take, m, B[i], lead) : inside.clear(m, B[i], dt, scale), M = take.meta[i], fade = fadeOf(P, m);
        let N = entries.get(m.id);
        if (N === undefined) {
          N = null;
          const seen = flowing && f.seen && dt > 1e-4 && dt < 0.1 && canEnter(m, t) ? f.seen.of(m.id) : null;
          if (seen && Math.hypot(seen.now.p[1][0] - Q.p[1][0], seen.now.p[1][1] - Q.p[1][1]) < 3 * scale) {
            if (!next) {
              const a = take.path(t - dt), b = take.path(t), c = take.path(t + dt);
              next = at(t + dt, x + c[0] - b[0], y + c[1] - b[1], after);
              if (t - dt >= P.t0 - 1e-4) was = at(t - dt, x + a[0] - b[0], y + a[1] - b[1], before);
            }
            // His speed is read ahead of this moment, where his part has begun.
            const Q1 = !kept ? next[i] : lensed ? offLens(f, take, m, next[i], lead, dt) : inside.again(m, next[i]);
            let T0 = was && t - dt >= m.from - 1e-4 ? was[i] : null;
            if (T0 && kept) T0 = lensed ? offLens(f, take, m, T0, lead, -dt) : inside.again(m, T0);
            if (!T0) T0 = stepBack(Q, Q1);
            N = createEntry(lensed ? take.held.P : P, lensed ? take.held.P.men[i] : m, seen, T0, Q, Q1, dt, scale, m.i && !kept ? [B[0].p[1][0] - (Q.p[1][0] - T0.p[1][0]), B[0].p[1][1] - (Q.p[1][1] - T0.p[1][1])] : null);
          }
          entries.set(m.id, N);
        }
        if (N) {
          const shown = N.on ? N.apply(Q, dt, B[0].p[1]) : Q, on = N.on;
          const body = !on && !kept && take.cache ? take.cache.bodies[i] : bodyOf(shown, null, M);
          out.set(m.id, { id: m.id, pose: shown, shown, w: 1, mix: 1, kind: M.kind, role: M.role, partner: M.partner, clip: M.clip, edit: null, keepBall: !m.i, body, inside: kept });
          continue;
        }
        const w = smoother((t - m.from + 0.015) / fade);
        let shown = Q;
        if (w < 0.999) {
          // From whatever contact had on him, or from his own pose.
          const under = base.get(m.id);
          const U = (under && under.shown) || (read ? read(m.id) : null);
          if (U) {
            let way = ways.get(m.id);
            if (!way) ways.set(m.id, (way = followWay(blendWay(U, Q))));
            shown = blendPose(blankPose(Q.build), U, Q, w, null, way);
          }
        }
        const body = take.cache && !kept ? take.cache.bodies[i] : bodyOf(shown, null, M);
        out.set(m.id, { id: m.id, pose: Q, shown, w: shown === Q ? 1 : w, mix: shown === Q ? 1 : w, kind: M.kind, role: M.role, partner: M.partner, clip: M.clip, edit: null, keepBall: !m.i, body, inside: kept });
      }
      slots = out; bodies = new Map();
      for (const [id, o] of out) bodies.set(id, o.body);
      const own = out.get(P.R.carrier);
      if (own && own.body) own.body.takedown = take.told;
      return out;
    },
  };
  return api;
}
