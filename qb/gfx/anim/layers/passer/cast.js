// Runs the full stroke over the quarterback's own motion: on a tape from
// the plan, and live from a held or queued throw.
import { releaseLag, playLead } from "../../../../js/gameday/motion.js";
import { snapDuration } from "../../../../js/gameday/ball.js";
import { earliestRelease } from "../../../../js/sim/engine.js";
import { clamp, lerp, smooth, wrap, damp } from "../../locomotion/math.js";
import { pickThrow } from "../../qb-throw.js";
import { shapeOf, strokeBody, after, BEGIN } from "./stroke.js";
import { planOf, clockOf, layFeet, layDrift, footAt, hurry } from "./plan.js";
import { meshOf } from "../../sim-read.js";
import { styleOf, keyOf } from "../throw/style.js";
import { brakeOf, carryOn, carryShape } from "../throw/feet.js";
import { dueOf, lagFor, lagOf, beganOf, liveClock, liveAt, retime, ampFor, velAt, goBy, platformAt, hitchBy } from "../throw/live.js";
import { freeStyle, freeShapeNow, freePull, freeThrowLean } from "../../free-animation.js";

const hyp = Math.hypot, DOWNFIELD = Math.PI / 2, TAU = 2 * Math.PI;
const off = (a, l, f) => { const c = Math.cos(a), s = Math.sin(a); return [f * c - l * s, f * s + l * c]; };
const ease = (t) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
const WAIT = -0.16; // where a held throw waits
const KEPT = ["hip", "chest", "head", "lx", "ly", "h", "ox", "oy"], MOVED = KEPT.slice(3);

function make(C, S, aim, more) {
  const th = { full: true, S, aim, aimTo: aim, t: BEGIN, u: BEGIN, fu: BEGIN, e: 1, armE: 1, gone: false, done: false, rc: 0, rf: 0,
    strided: true, through: true, loaded: true, w: 1, fade: 1, G: null, freed: false, gw: 0, under: null, shown: {}, T: null, ...more };
  C.th = th; C.aim = aim; C.pass.on = true; C.pass.kind = S.name; C.pass.spent = 0;
  return th;
}

function aimAt(f, to) {
  const d = hyp(to.x - f.x, to.y - f.y), a = Math.atan2(to.y - f.y, to.x - f.x);
  return DOWNFIELD + wrap(a - DOWNFIELD) * (1 - 0.5 * (1 - smooth(2.5, 6, d)));
}

// Seconds a queued throw will likely wait.
function waitOf(s, q) {
  const r = s.byId[q.id], e = s.qbEyes, sp = (s.knobs && s.knobs.eyeSpeed) || 7;
  const turn = e && Number.isFinite(e.angle) ? Math.max(0, Math.abs(wrap(Math.atan2(r.y - s.qb.y, r.x - s.qb.x) - e.angle)) - 0.25) / sp : 0;
  return Math.max(earliestRelease(s) - s.t, Math.min(turn, 0.6 - (s.t - q.t0)));
}

const metOf = (s) => { const M = meshOf(s); return M && M.kind !== "fake" && !(s.drop && s.drop.run) ? M.t : s.drop && s.drop.mesh; };
// Where the ride at the mesh holds a throw back, he may wind up as soon as
// the mesh is over.
const meshed = (s) => {
  const d = s.drop;
  if (d && d.ride && d.mesh) return s.t < d.mesh - 1e-6;
  const t = metOf(s);
  return !!t && s.t < t + 0.3;
};

function cueOf(C, F, th) {
  const s = F.play;
  if (s.phase !== "live" || s.tape || F.ctx.replay || !C.want) return null;
  const q = s.throwQueue;
  if (q) {
    const r = s.byId[q.id];
    if (!r || r.routeKey === "shovel") return null;
    if (th && !th.quit) return q;
    // Told when it goes, he winds up to meet it.
    const due = dueOf(s);
    if (due !== null) return C.mode === "load" && due - s.t < 0.5 && !meshed(s) ? q : null;
    // A short wait stays with the quicker throw.
    return C.mode === "load" && waitOf(s, q) > 0.16 && !(s.drop && s.drop.mesh && s.t < s.drop.mesh) ? q : null;
  }
  const w = F.windup, r = w && s.byId[w.id];
  if (!r || C.mode !== "pocket" || r.routeKey === "shovel" || s.t < snapDuration(s) - 0.02) return null;
  return w;
}

// Whether a queued throw is still too far off to begin.
export function castWaits(C, F) {
  const s = F.play, due = C.mode === "load" && !C.th && !F.ctx.replay ? dueOf(s) : null;
  return due !== null && due - s.t >= 0.5 && C.want && !!s.byId[s.throwQueue.id] && s.byId[s.throwQueue.id].routeKey !== "shovel" && !meshed(s);
}

// Advances the cast. `since` is seconds since the throw in "after", else
// -1. Returns the cast, or null when the usual throw should run.
// lead(r, f, q) guesses where a pass to r goes.
export function stepCast(C, m, F, dt, init, ahead, v, since, lead) {
  const s = F.play, still = init && !C.seedFrom;
  let th = C.th;
  if (th && !th.full) return null;
  if (C.mode === "stance") return null;
  const P = th && th.P && th.P.used && s.tape && th.P.ti === s.throwInfo ? th.P : s.tape ? planOf(s, m.seed, m.frame.k) : null;
  if (P) {
    const t = s.t + playLead(F.ctx) - ahead;
    if (!th) {
      if (t < P.from) return null;
      th = make(C, P.S, P.aim, { P });
      if (P.guessed) P.used = true;
      if (P.S.free) th.line = 1;
      // Taken up late from another source, it eases in.
      if (!still && (t > P.from + 0.05 || P.u0 > BEGIN + 0.01)) { th.fade = 0; th.fadeT = clamp((P.rel - t) * 0.8, 0.1, 0.24); }
      if (t - P.rel > P.S.hold + P.S.out) { th.done = true; th.gone = true; stop(C); }
    }
    th.at = t; th.t = t - P.rel; th.u = th.fu = clockOf(P, t);
    th.gone = C.mode === "after";
    th.fade = Math.min(1, th.fade + dt / (th.fadeT || 0.2));
  } else if (th && th.P) {
    // Past the end of the tape.
    th.t = C.mode === "after" ? Math.max(th.t, since - th.P.lag) : th.t + dt;
    th.at = th.P.rel + th.t; th.u = th.fu = after(th.S, th.t); th.gone = true; th.fade = 1;
  } else {
    th = live(C, m, F, th, dt, still, v, since, lead, s.t + playLead(F.ctx) - ahead);
    if (!th) return null;
  }
  C.aim = th.aim;
  if (th.K) {
    th.T = strokeBody(th.S, th.u, th.t);
    const R = th.into;
    if (R) {
      R.at += dt;
      const x = ease(R.at / R.arm), y = ease(R.at / R.body);
      // With time for the whole load the hands follow the stroke's own pace.
      th.T.part = lerp(R.part, R.whole ? th.T.part : 1, x); th.T.take = lerp(R.take, 1, y); th.T.gather = lerp(R.gather, R.whole ? th.T.gather : 1, x);
      th.hw = lerp(R.head, 1, y);
      if (x >= 1 && y >= 1) { th.into = null; th.hw = 1; }
    } else { th.T.take = 1; th.hw = 1; }
  } else if (th.bu === undefined) th.T = strokeBody(th.S, th.u, th.t);
  else {
    const A = strokeBody(th.S, th.u, th.t);
    th.T = strokeBody(th.S, th.bu, th.t);
    th.T.part = A.part; th.T.gather = A.gather;
    th.lift = liftOf(th.u); th.hw = smooth(BEGIN, BEGIN + 0.16, th.u);
    if (th.ramp) {
      // Called early, the rest of the way in is eased rather than jumped.
      const R = th.ramp; R.at += dt;
      const x = ease(R.at / R.arm), y = ease(R.at / R.body);
      th.T.part = lerp(R.part, 1, x); th.T.take = lerp(R.take, 1, y); th.T.gather = R.gather;
      th.lift = lerp(R.lift, liftOf(th.u), y); th.hw = lerp(R.head, 1, y);
      if (x >= 1 && y >= 1) th.ramp = null;
    }
  }
  th.w = ease(th.fade);
  if (th.gone && th.t > th.S.hold + th.S.out && !th.done) { th.done = th.ending = true; stop(C); }
  const Q = C.pass;
  Q.t = 1 + th.t;
  if (Q.on) { Q.gone = th.gone; Q.w = th.T.take * th.w * (1 - 0.48 * th.T.settle) * (C.want ? 1 : C.w); }
  return th;
}
const UNDER_WAY = ["wide", "coil", "span", "drive", "dip", "slot", "reach", "arch", "side", "amp", "sidearm", "low", "back", "fwd", "sideMax", "tilt", "knee", "wind", "how"];
const LAID = ["through", "kick", "foot", "out", "deep"];
function liveShape(ti, dist, v, seed, amp, C, aim, s, vel = [C.vx || 0, C.vy || 0]) {
  const S = pickThrow(ti, dist, v, seed), k = C.k || 1, runs = !!(C.free || (s.drop && s.drop.boot) || s.scramble);
  return shapeOf(S, amp, styleOf(ti, dist, v, S.name, keyOf(ti, seed), { along: (vel[0] * Math.cos(aim) + vel[1] * Math.sin(aim)) / k, wide: wrap(aim - DOWNFIELD), runs }));
}
const liftOf = (u) => ease((u + 0.3) / 0.2) * (1 - ease((u - 0.08) / 0.25));
function stop(C) { const T = C.pass; T.on = T.gone = false; T.w = 0; T.spent = 0; T.t = 0; T.kind = ""; }

function live(C, m, F, th, dt, still, v, since, lead, now) {
  const s = F.play, f = m.frame, gone = C.mode === "after";
  const q = gone ? null : cueOf(C, F, th);
  if (q && (!th || th.quit)) {
    const r = s.byId[q.id], to = lead(r, f, q), queued = q === s.throwQueue, dist = hyp(to.x - f.x, to.y - f.y);
    const due = queued ? dueOf(s) : null, lag = lagFor(dist), W = due === null ? 0 : due + lag - now;
    // A short toss leaves too soon after the call for this stroke.
    if (due !== null && W >= 0.16 && dist >= 6) {
      const sim = { id: q.id, t0: q.t0 ?? s.t, type: q.type2 || q.throwType, platform: platformAt(s, due), pressure: s.pressure && s.pressure.level }, aim = aimAt(f, to);
      const vel = C.free ? null : velAt(s, due), step = vel || C.free ? null : hitchBy(s, now, due, brakeOf(s.qb)), go = vel ? goBy(s, now, due) : step && step.go;
      let S = vel ? liveShape(sim, dist, hyp(vel[0], vel[1]) / (C.k || 1), m.seed, ampFor(W), C, aim, s, vel) : liveShape(sim, dist, v, m.seed, ampFor(W), C, aim, s);
      S.preset = false;
      if (C.free) S = freeStyle(S, freeShapeNow(C, F, aim, null));
      if (th) { handBack(C, th); C.jump = true; }
      const K = liveClock(S, now - dt, due + lag, lag), u = liveAt(K, now);
      th = make(C, S, aim, { stopAt: go && [C.X + go[0], C.Y + go[1]], brake: brakeOf(s.qb), id: q.id, held: 0, gap: 0, quit: false, sim, queued, K, u, fu: u, t: now - K.rel, line: 0.6, into: still ? null : { at: 0, part: 0, take: 0, gather: 0, head: 0, arm: clamp(W * 0.5, 0.1, 0.18), body: clamp(W * 0.65, 0.12, 0.24), whole: !!(s.drop && s.drop.ride) && W >= 0.4 } });
      if (S.free) th.line = 1;
      if (step) {
        const k = C.k || 1, at = [C.X + step.before[0], C.Y + step.before[1]];
        if (hyp(go[0] - step.before[0], go[1] - step.before[1]) / k > 0.3) th.on = carryOn(at, th.stopAt, aim, k);
        if (th.on) carryShape(S);
      }
    } else if (dist < 8 || due !== null) { if (!th) return null; }
    else {
      const sim = { id: q.id, t0: q.t0 ?? s.t, type: queued ? q.type2 || q.throwType : q.lob ? "lob" : "bullet", platform: s.platform, pressure: s.pressure && s.pressure.level };
      let S = liveShape(sim, dist, v, m.seed, 0.85, C, aimAt(f, to), s);
      S.coil *= 0.9; S.drive *= 0.85;
      if (C.free) S = freeStyle(S, freeShapeNow(C, F, aimAt(f, to), null));
      if (th) { handBack(C, th); C.jump = true; }
      th = make(C, S, aimAt(f, to), { id: q.id, held: 0, rate: 0.5, gap: 0, quit: false, sim, queued, bu: BEGIN, br: 0.8, fr: 1 });
      if (S.free) th.line = 1;
      if (still) { th.u = th.t = WAIT; th.bu = th.fu = bodyOf(WAIT); th.rate = th.br = 0; }
    }
  }
  if (!th) return null;
  if (!th.K && !th.quit && q && q === s.throwQueue && q.id === th.id && th.T && dueOf(s) !== null) join(th, s, now - dt);
  if (th.K) return timed(C, m, F, th, q, dt, still, v, since, lead, now);
  if (gone) {
    if (!th.gone) {
      const ti = s.throwInfo, to = ti.aim || s.ball.target || s.byId[ti.targetId], lag = Math.max(releaseLag(s.ball), 0.03);
      const from = clamp(since - dt, 0, lag), span = Math.max(lag - from, 0.02);
      if (th.quit || !th.T || (ti.targetId && ti.targetId !== th.id)) return drop(C, th);
      let S = liveShape({ ...ti, targetId: th.sim.id, commandT: th.sim.t0 }, to ? hyp(to.x - f.x, to.y - f.y) : 15, v, m.seed, 0.85, C, to ? aimAt(f, to) : th.aim, s);
      const O = th.S;
      if (C.free) { S = freeStyle(S, freeShapeNow(C, F, to ? aimAt(f, to) : th.aim, ti)); if (S.free) th.line = 1; }
      // What is already under way keeps its shape.
      th.S = { ...S };
      for (const n of UNDER_WAY) th.S[n] = O[n];
      if (th.G) {
        for (const n of LAID) th.S[n] = O[n];
        // A stride only just begun is cut short; one under way hurries down.
        const st = th.G.steps[0][0];
        if (th.fu < st.t0 + 0.03) {
          const a = th.G.from[0];
          st.to = [lerp(a[0], st.to[0], 0.3), lerp(a[1], st.to[1], 0.3), a[2] + wrap(st.to[2] - a[2]) * 0.4];
          st.t0 = Math.min(st.t0, th.fu); st.t1 = st.t0 + 0.13; st.h *= 0.5; th.G.land = st.t1;
        } else if (th.fu < st.t1) {
          for (const L of th.G.steps) hurry(L[0], th.fu, (span + 0.02) * 1.3);
          th.G.land = Math.min(th.G.land, st.t1);
        }
      }
      C.pass.kind = S.name;
      if (to) th.aimTo = aimAt(f, to);
      // Whatever the moment before release cannot hold is skipped and carried off.
      const start = Math.max(th.u, -span * 1.6), T0 = th.T;
      Object.assign(th, { gone: true, lag, from, span, start, r0: th.rate, skip: start - th.u });
      let b0 = Math.max(th.bu, -span * 1.6 - 0.02);
      if (b0 > th.bu + 0.005) {
        // Called early, the trunk joins the turn where his chest already is.
        const now = wrap((th.shown.chest ?? C.chest.x) - th.aimTo);
        b0 = Math.max(b0, -0.22);
        while (b0 < -0.06 && strokeBody(th.S, b0).chest < now) b0 += 0.01;
        th.bu = b0; th.carry = th.eased = true; th.br = 0.3;
        th.line = 1; // the hand keeps closer to the line of the throw
      }
      th.bmax = th.eased ? clamp((-th.bu + 0.005) / span, 1, 1.7) : clamp((-th.bu - 0.015) / span, 1, 1.6);
      const took = th.took ?? T0.take;
      if (th.skip > 0.005 || T0.part < 1 || took < 1) {
        th.ramp = { at: 0, part: T0.part, take: th.carry ? 1 : took, gather: T0.gather, lift: th.lift ?? 0, head: th.hw ?? 0, arm: Math.max(span + (th.eased ? 0.03 : 0.04), 0.12), body: Math.max(span + 0.08, 0.16) };
        if (th.skip > 0.005) { C.jump = true; C.jumpT = th.ramp.arm; }
      }
    }
    if (since >= th.lag) { th.t = since - th.lag; th.u = after(th.S, th.t); }
    else {
      const x = clamp((since - th.from) / th.span, 0, 1), run = -th.start;
      const a = th.skip > 0.005 ? 0.6 : clamp((th.r0 * th.span) / run, 0.5, 1.4), b = clamp(th.span / run, 0.6, 1.5);
      th.u = th.t = th.start + run * (a * x + (3 - 2 * a - b) * x * x + (a + b - 2) * x * x * x);
    }
    // The trunk may finish its turn a little after the ball has gone.
    const goal = th.u < 0 ? bodyOf(th.u) : th.u;
    if (th.bu < goal - 1e-4 || th.behind) {
      th.behind = true;
      const want = th.u < 0 ? th.bmax : clamp(1 + (goal - th.bu) * 8, 1, 1.5);
      th.br += clamp(want - th.br, -60 * dt, (th.eased ? 30 : 60) * dt);
      th.bu = Math.min(goal, th.bu + th.br * dt);
      if (th.u > 0 && th.bu >= goal) th.behind = false;
    } else th.bu = Math.max(th.bu, goal);
    // Feet keep their own pace.
    if (th.G) {
      const want = th.u < 0 ? Math.max(th.u, Math.min(th.G.land, th.fu + dt)) : th.u;
      th.fr += clamp((want > th.fu + dt * 1.3 ? 1.4 : 1.1) - th.fr, -6 * dt, 6 * dt);
      th.fu = Math.max(th.fu, Math.min(want, th.fu + dt * th.fr));
      if (th.u > th.G.end + 0.5) th.fu = th.u;
    } else th.fu = th.u;
    th.aim += wrap(th.aimTo - th.aim) * damp(0.05, dt);
    return th;
  }
  if (!th.quit) {
    // The cue is let go a moment before the throw it asked for arrives.
    th.gap = q ? 0 : th.gap + dt;
    if (th.gap > 0.06 || (q && q.id !== th.id) || !C.want) { th.quit = true; freeFeet(C, th); }
  }
  if (th.quit) {
    th.fade -= dt / 0.3;
    return th.fade <= 0 ? drop(C, th, true) : th;
  }
  if (q) {
    th.aimTo = aimAt(f, lead(s.byId[q.id], f, q));
    th.aim += wrap(th.aimTo - th.aim) * damp(0.06, dt);
  }
  th.held += dt;
  // A press becomes a lob at about a quarter second.
  const left = q && q === s.throwQueue ? waitOf(s, q) + 0.04 : Math.max(0.04, 0.3 - th.held);
  const rem = WAIT - th.u;
  const want = rem <= 0 ? 0 : Math.min(clamp(rem / left, 1.1, 1.7), 0.15 + rem * 14);
  th.rate += clamp(want - th.rate, -20 * dt, 20 * dt);
  th.u = th.t = Math.min(WAIT, th.u + th.rate * dt);
  th.bu = bodyOf(th.u); th.br = th.rate;
  // The stride finishes even while the arm waits.
  th.fu = th.G ? Math.max(th.fu, Math.min(th.G.land, th.fu + dt * 1.2)) : th.u;
  th.fr = 1.2;
  return th;
}
// A held throw now has a time to go.
function join(th, s, now) {
  const lag = lagFor(th.S.dist), rel = dueOf(s) + lag, W = rel - now;
  if (W < 0.16) return;
  const T = th.T;
  th.K = liveClock(th.S, now, rel, lag, th.u); th.queued = true; th.brake = brakeOf(s.qb);
  th.into = { at: 0, part: T.part, take: th.took ?? T.take, gather: T.gather, head: th.hw ?? 0, arm: clamp(W * 0.5, 0.1, 0.18), body: clamp(W * 0.6, 0.12, 0.24) };
  th.bu = undefined; th.carry = true; th.span = Math.min(W, 0.2);
  if (th.G) th.G.late = true;
}

// A live throw on a known clock.
function timed(C, m, F, th, q, dt, still, v, since, lead, now) {
  const s = F.play, f = m.frame;
  if (C.mode === "after") {
    if (!th.gone) {
      const ti = s.throwInfo, to = ti.aim || s.ball.target || s.byId[ti.targetId], lag = lagOf(s.ball);
      if (th.quit || !th.T || (ti.targetId && ti.targetId !== th.id)) return drop(C, th);
      const aim = to ? aimAt(f, to) : th.aim, dist = Number.isFinite(ti.dist) && ti.dist > 0 ? ti.dist : to ? hyp(to.x - f.x, to.y - f.y) : 15;
      let S = liveShape({ ...ti, targetId: th.sim.id, commandT: th.sim.t0 ?? beganOf(ti) }, dist, v, m.seed, th.S.amp, C, aim, s);
      const O = th.S;
      if (C.free) { S = freeStyle(S, freeShapeNow(C, F, aim, ti)); if (S.free) th.line = 1; }
      th.S = { ...S, preset: false };
      for (const n of UNDER_WAY) th.S[n] = O[n];
      // So does the finish, which was chosen with it.
      for (const n of [...LAID, "past", "turn", "lean", "held", "loft", "hold", "tempo"]) th.S[n] = O[n];
      C.pass.kind = S.name;
      th.aimTo = aim;
      th.K = retime(th.K, now - dt, now - since + lag, th.u); th.K.S = th.S;
      th.gone = true; th.lag = lag;
    }
    th.t = since - th.lag;
    th.u = th.t >= 0 ? Math.max(th.u, after(th.S, th.t)) : Math.max(th.u, Math.min(liveAt(th.K, th.K.rel + th.t), 0));
  } else {
    if (!th.quit) {
      th.gap = q ? 0 : th.gap + dt;
      if (th.gap > 0.08 || (q && q.id !== th.id) || !C.want) { th.quit = true; freeFeet(C, th); }
    }
    if (th.quit) { th.fade -= dt / 0.3; return th.fade <= 0 ? drop(C, th, true) : th; }
    th.held += dt;
    if (q) {
      th.aimTo = aimAt(f, lead(s.byId[q.id], f, q));
      const due = dueOf(s);
      if (due !== null && now < th.K.rel - th.K.lag) th.K = retime(th.K, now - dt, due + th.K.lag, th.u);
    }
    // Held up past its time, he waits just short of letting go.
    const u = liveAt(th.K, now), most = -0.04;
    if (now > th.K.rel - th.K.lag + 0.03 && u > most - 0.03) th.u = Math.max(th.u, Math.min(u, th.u + dt * clamp((most - th.u) * 10, 0, 1.2)));
    else th.u = Math.max(th.u, Math.min(u, most));
    th.t = Math.min(now - th.K.rel, most);
  }
  th.aim = still ? th.aimTo : th.aim + wrap(th.aimTo - th.aim) * damp(0.04, dt);
  // A stride begun while the throw was held comes down at its own pace.
  th.fu = th.G && th.G.late ? Math.max(th.u, th.fu, Math.min(th.G.land, th.fu + dt)) : th.u;
  return th;
}

// While a throw is held the trunk waits further on than the arm, so that
// it has less turning left for the instant before release.
const bodyOf = (u) => (u < -0.36 ? u : u < WAIT ? lerp(-0.36, -0.105, (u + 0.36) / (WAIT + 0.36)) : lerp(-0.105, 0, 1 - u / WAIT));

function drop(C, th, quiet = false) {
  handBack(C, th); freeFeet(C, th);
  C.th = null; stop(C);
  if (!quiet) C.jump = true;
  C.loose = 0;
  return null;
}

// ---- Over his own motion. The springs beneath go on as if there were no
// throw; what is shown is the mix.
export function beneath(C) {
  const th = C.th;
  if (!th || !th.full || !th.under) return;
  for (const n of KEPT) { C[n].x = th.under[n].x; C[n].v = th.under[n].v; }
}
function handBack(C, th) {
  if (!th.under) return;
  for (const n of KEPT) { C[n].x = th.shown[n]; C[n].v = 0; }
  if (th.rest) C.rest2 = { x: th.rest[0], y: th.rest[1], t: 0 };
  th.under = null;
}
// Where the throw left his weight, easing back after it.
export function leftover(C, dt) {
  const R = C.rest2;
  if (!R) return null;
  R.t += dt;
  const w = 1 - ease(R.t / 1.4);
  if (w <= 0) { C.rest2 = null; return null; }
  return [R.x * w, R.y * w];
}

export function over(C, m, th, dt, init) {
  if (th.done && !th.ending) return;
  const T = th.T, k = C.k, H0 = m.sk.rig.world[4], still = init && !C.seedFrom;
  if (!th.under) { th.under = {}; for (const n of KEPT) th.under[n] = { x: 0, v: 0 }; }
  const U = th.under, O = th.shown;
  for (const n of KEPT) { U[n].x = C[n].x; U[n].v = C[n].v; }
  // A long way round is spread over more of the windup.
  let took = th.slow ? lerp(T.take, smooth(BEGIN, -0.14, th.u), th.slow) : T.take;
  if (th.gone && !th.P && !th.K) took = th.ramp ? T.take : 1;
  th.took = took;
  const take = took * th.w, w = take * (1 - T.settle);
  th.bw = w;

  let gH = th.aim + T.hip, gC = th.aim + T.chest;
  // Which way round he comes into the throw is settled once: the nearer
  // way, unless that goes round his back.
  if (th.eH === undefined) {
    let e = wrap(U.hip.x - gH);
    const mid = wrap(gH + e / 2 - DOWNFIELD);
    if (Math.abs(e) > 2.2 && Math.abs(mid) > 2.2) e -= Math.sign(e) * TAU;
    th.eH = e;
    // Turned away with little time, he coils only as far as he can.
    const time = th.P || th.K ? Math.max(0.1, -th.t) : 0.3, need = wrap(U.chest.x - (th.aim - 1.45 * th.S.coil));
    th.trim = still ? 0 : clamp(need - (th.K ? 4.5 : 6.5) * time, 0, th.K ? 1.8 : 1.5) * (need > 0 ? 1 : 0);
    if (th.K && th.into) {
      // A long way round takes all the time there is.
      const far = smooth(0.8, 2.2, Math.max(Math.abs(e), Math.abs(need)));
      th.into.body = lerp(th.into.body, Math.max(th.into.body, time + 0.04), far);
      th.into.arm = lerp(th.into.arm, Math.max(th.into.arm, time * 0.75), far);
    }
    th.slow = still || th.K ? 0 : smooth(1.3, 2.4, Math.max(Math.abs(e), Math.abs(need)));
  } else th.eH += wrap(U.hip.x - gH - th.eH);
  if (th.trim > 0) {
    const tr = th.trim * (1 - smooth(-0.3, 0.05, th.eased ? th.bu : th.u));
    gH += tr * 0.8; gC += tr; th.eH -= tr * 0.8 - (th.tr || 0); th.tr = tr * 0.8;
  }
  if (T.settle > 0 && !th.out) { th.out = true; th.eH = wrap(th.eH); }
  const eC = th.eH + wrap(U.chest.x - gC - th.eH);

  // On the move the hips stay nearer the way he runs.
  const mv = th.G ? 0 : smooth(1.5, 4, C.v);
  th.mv = still || th.mv === undefined ? mv : th.mv + (mv - th.mv) * damp(0.08, dt);
  let pull = 0;
  if (th.S.free) pull = th.G ? 0 : freePull(th.S.free, gH, th.aim, C.v, th.t);
  else if (C.v > 0.8) {
    const rel = wrap(Math.atan2(C.vy, C.vx) - gH);
    pull = clamp(rel, -1.6, 1.6) * 0.7 * th.mv * (1 - smooth(1.9, 2.8, Math.abs(rel)));
  }
  th.pull = still || th.pull === undefined ? pull : th.pull + (pull - th.pull) * damp(0.08, dt);
  const hipG = gC + clamp(gH + th.pull - gC, -1.05, 1.05);
  // Held on the move, his hips stay with his stride until he lets go.
  let own = 0;
  if (th.K) { th.own = (th.own || 0) * (1 - damp(0.06, dt)); own = th.own; }
  else if (!th.P) {
    if (!th.gone) { const o = th.G ? 0 : lerp(0.8, 1, smooth(0.3, 0.5, th.held)) * smooth(0.8, 2.2, C.v); th.own = still || th.own === undefined ? o : th.own + (o - th.own) * damp(0.08, dt); }
    own = (th.own || 0) * (th.gone ? 1 - 0.7 * smooth(-0.14, 0.12, th.t) : 1);
  }

  let hip = hipG + (th.eH + gH - hipG) * (1 - w * (1 - own)), chest = gC + eC * (1 - w);
  if (th.carry) {
    th.carry = false;
    if (O.hip !== undefined) { th.dH = wrap(O.hip - hip); th.dC = wrap(O.chest - chest); th.dT = 0; th.was = { ...O }; th.dV = { ...th.vel }; th.F = null; }
  }
  if (th.dT !== undefined) {
    th.dT += dt;
    const x = Math.min(1, th.dT / (th.span + 0.08)), left = 1 - ease(x), drift = th.dT * (1 - x) * (1 - x);
    hip += th.dH * left + (th.dV.hip || 0) * drift; chest += th.dC * left + (th.dV.chest || 0) * drift;
    if (th.dT > 0.8) th.dT = undefined;
  }
  // The chest leads; hips held back for the stride give way to it.
  if (own > 0) hip = chest - clamp(wrap(chest - hip), -1.1, 1.1);
  chest = hip + clamp(wrap(chest - hip), -1.2, 1.2);
  // Never whipped round, whatever the mix asks.
  if (!still && dt > 0 && O.hip !== undefined) {
    const lim = (a, b, r) => a + clamp(wrap(b - a), -r * dt, r * dt);
    const more = (th.S.free ? 3 : 0) + (th.K && th.u < 0 && th.mv < 0.3 ? 2 : 0);
    hip = lim(O.hip, hip, lerp(10, 15, smooth(-0.24, -0.16, th.u)) + more); chest = lim(O.chest, chest, lerp(12, 19, smooth(-0.2, -0.12, th.u)) + more);
  }
  O.hip = hip; O.chest = chest;
  th.rc = wrap(O.chest - (th.aim + T.chest0));

  // The head finds the target ahead of the body.
  const hw = (th.hw ?? smooth(BEGIN, BEGIN + 0.16, th.u)) * th.w * (1 - T.settle);
  const hd = clamp(wrap(th.aim - O.chest), -1.45, 1.45);
  O.head = O.chest + lerp(clamp(wrap(U.head.x - O.chest), -1.45, 1.45), hd, hw);

  const fa = off(th.aim, 0, 1), la = off(th.aim, 1, 0);
  let mx = (C.vx / k) * 0.012 * th.mv, my = (C.vy / k) * 0.012 * th.mv;
  if (th.S.free) [mx, my] = freeThrowLean(th.S.free, C, th.t);
  O.lx = lerp(U.lx.x, la[0] * T.side + fa[0] * T.lean + mx, w); O.ly = lerp(U.ly.x, la[1] * T.side + fa[1] * T.lean + my, w);

  if (still && !th.G && th.P) castFeet(C, m, th, dt, init);
  const g1 = th.G ? 1 : 0;
  th.gw = still ? g1 : clamp(th.gw + clamp(g1 - th.gw, -dt / 0.3, dt / 0.2), 0, 1);
  if (th.G) th.A = th.G.A;
  const gw = ease(th.gw), sc = H0 / 1.135;
  const h = H0 * 0.955 - T.dip * sc * lerp(0.6, 1.1, gw);
  O.h = lerp(U.h.x, th.S.free ? h - 0.02 * H0 * th.mv + 0.03 * C.bob * th.mv : h, w);

  // Weight goes from the back foot through onto the front one.
  // Live, he rocks back less: a tap may let go at any moment.
  const drive = th.bu !== undefined && T.drive < 0 && th.S.drive > 0 ? T.drive * 0.55 : T.drive;
  const g = off(th.aim, T.shift * k, drive * k), c = lerp(1 - (th.S.free ? 1 : 0.7) * C.run.x, 1, gw);
  let gx = g[0] * c, gy = g[1] * c;
  if (th.G && th.G.line) { th.line2 = th.G.line; th.on2 = th.G.on; }
  if (th.A && gw > 0) {
    if (th.line2) {
      // Between the laid-out feet.
      const [a, b] = th.line2, sh = off(th.aim, T.shift * k, 0);
      if (th.on2) { const q = smooth(-0.05, 0.45, th.fu); sh[0] += th.on2[0] * q; sh[1] += th.on2[1] * q; }
      let dx = lerp(a[0], b[0], T.weight) + sh[0] - C.X - gx, dy = lerp(a[1], b[1], T.weight) + sh[1] - C.Y - gy;
      const n = hyp(dx, dy), most = 0.3 * k, q = (n > most ? most / n : 1) * gw;
      gx += dx * q; gy += dy * q;
    } else {
      const dx = th.A[0] - C.X, dy = th.A[1] - C.Y, n = hyp(dx, dy), most = 0.25 * k, q = (n > most ? most / n : 1) * gw;
      gx += dx * q; gy += dy * q;
    }
  }
  O.ox = lerp(U.ox.x, gx, take); O.oy = lerp(U.oy.x, gy, take);
  if (th.dT !== undefined) {
    // Weight and lean follow on a spring, so the turnabout does not jerk.
    if (!th.F) { th.F = {}; for (const n of MOVED) th.F[n] = { x: th.was[n], v: th.dV[n] || 0 }; }
    const mixw = ease((th.dT - 0.4) / 0.4), om = lerp(11, 16, smooth(0, 0.15, th.dT)), N = Math.max(1, Math.ceil(dt / 0.008)), h2 = dt / N;
    for (const n of MOVED) {
      const S = th.F[n];
      for (let i = 0; i < N; i++) { S.v += (om * om * (O[n] - S.x) - 2 * om * S.v) * h2; S.x += S.v * h2; }
      O[n] = lerp(S.x, O[n], mixw);
    }
  }
  if (th.bu !== undefined && dt > 0) {
    const V = (th.vel ||= {}), W = (th.prev ||= { ...O });
    for (const n of KEPT) { V[n] = (O[n] - W[n]) / dt; W[n] = O[n]; }
  }
  th.rest = [O.ox - U.ox.x, O.oy - U.oy.x];

  for (const n of KEPT) C[n].x = O[n];
  C.hipOut = O.hip + (C.hipOut - U.hip.x) * (1 - w); C.chestOut = O.chest + (C.chestOut - U.chest.x) * (1 - w);
  if (th.ending) { th.ending = false; handBack(C, th); freeFeet(C, th); }
}

// ---- Feet.
export function freeFeet(C, th) {
  th.freed = true;
  if (!th.G) return;
  th.freedG = th.G; th.G = null;
  for (const ft of C.feet) {
    const S = ft.sw;
    // A leg caught high in its swing takes a little longer to come down.
    const dur = th.K && ft.i === 1 && th.gave ? lerp(0.18, 0.3, smooth(0.05, 0.4, Math.hypot(th.gave[0], th.gave[1], th.gave[2]))) : 0.18;
    if (S && S.cast) ft.sw = { x: ft.x, y: ft.y, yaw: ft.yaw, l: ft.lift, heel: ft.heel, u: 0, dur, h: 0.02, to: [S.tx, S.ty, ft.yaw], tx: S.tx, ty: S.ty, tyaw: ft.yaw, set: true };
    ft.down = 0;
  }
  C.rest = 0; C.gait = 0; C.fixing = false;
}

// Returns true while the cast has his feet.
export function castFeet(C, m, th, dt, init) {
  if (th.done || th.quit) return false;
  const k = C.k, still = init && !C.seedFrom, P = th.P;
  if (!th.G && !th.freed) {
    let A = null, u0 = th.u, was = null, drift = !!(P && P.drift), on = null;
    const here = [C.X + C.vx * 0.06, C.Y + C.vy * 0.06];
    if (P && P.path.known) {
      if (P.ground < 0) th.freed = true;
      else if (th.at >= P.ground) {
        A = P.spot || P.rest; u0 = clockOf(P, P.ground); on = P.on || null;
        const q = P.path.at(P.ground); was = [q[0], q[1]];
      }
    } else if (P) {
      // His path was not seen: judge from where he is.
      if (still) {
        if (P.ground >= 0 && th.at >= P.ground) {
          A = P.rest; u0 = clockOf(P, P.ground);
          if (hyp(C.X - A[0], C.Y - A[1]) / k > 0.6) A = null;
          else was = th.u < -0.2 ? [C.X, C.Y] : A;
        }
      } else if (th.t > -0.26) th.freed = true;
      else if (C.v < 2.2 && hyp(C.X - P.at[0], C.Y - P.at[1]) / k < 0.5) {
        A = P.rest;
        // A guessed run that would have carried him on: he stops at the spot.
        if (P.guessed && hyp(P.rest[0] - P.at[0], P.rest[1] - P.at[1]) / k > 0.15) A = P.at;
      }
    } else if (th.gone) th.freed = true;
    else if (th.K) {
      if (th.S.how === "drift" && !C.free && C.v >= 1.2) {
        if (th.t > -0.05) th.freed = true;
        else if (th.t > -0.26 && C.v < 4.5) {
          // On until he lets go, then braking to a stop.
          const go = Math.max(0, -th.t - th.K.lag) + hyp(C.vx, C.vy) / (2 * th.brake);
          const far = (hyp(C.vx, C.vy) * go) / k;
          if (far < 0.85) { A = [C.X + C.vx * go, C.Y + C.vy * go]; was = [C.X, C.Y]; drift = true; }
        }
      } else if (th.t > -0.2 || th.S.how === "run") th.freed = true;
      else if (th.on && C.v < 3.2 && hyp(th.on.A[0] - C.X, th.on.A[1] - C.Y) / k < 0.55) { A = th.on.A; on = th.on.on; was = [C.X, C.Y]; }
      else if (th.stopAt && th.S.how !== "drift" && C.v < 3 && hyp(th.stopAt[0] - C.X, th.stopAt[1] - C.Y) / k < 0.35) { A = th.stopAt; was = [C.X, C.Y]; }
      else if (C.v < 2.2) {
        const left = Math.min(-th.t, 0.3) * 0.6;
        A = [C.X + C.vx * left, C.Y + C.vy * left];
      }
    } else if (C.v < 1.4 && (th.queued || th.held > 0.06) && (th.u <= -0.36 || (th.held > 0.3 && !C.feet[0].sw && !C.feet[1].sw))) A = here;
    if (A) {
      const start = still ? null : C.feet.map((ft) => {
        const S = ft.sw;
        return [ft.x, ft.y, ft.yaw, S ? Math.max(ft.lift, 0.021) : ft.lift, ft.heel, S ? ft.vx || 0 : 0, S ? ft.vy || 0 : 0];
      });
      const sure = !!(P || th.K), pace = !sure ? 1.2 : th.t < 0 ? clamp(th.u / th.t, 0.5, 2.5) : 1;
      // Coming to rest while a throw is held, he still sets his feet.
      const f0 = sure ? th.u : Math.min(th.u, -0.4);
      if (start) u0 = f0 - dt * pace;
      if (drift) {
        if (start && u0 > 0) th.freed = true;
        else { th.G = layDrift(th.S, th.aim, A, k, m.sk.sides[0].toeOff[2], u0, start, was, pace); th.fu = f0; }
      } else if (start && u0 > (th.K ? -0.2 : -0.24)) th.freed = true;
      else {
        // Cut into later, the steps set out from where they did before.
        const known = P && P.path.known && P.ground >= 0;
        if (known && start && Math.abs(th.at - P.ground) < 0.06) P.began = { u0, start, pace };
        const B = known && !start && P.began;
        th.G = B ? layFeet(th.S, th.aim, A, k, m.sk.sides[0].toeOff[2], B.u0, B.start, was, B.pace, false, false, on) : layFeet(th.S, th.aim, A, k, m.sk.sides[0].toeOff[2], u0, start, was, pace, !sure, !!th.K, on);
        th.fu = f0;
      }
    }
  }
  if (!th.G) return false;
  // He has moved off the spot.
  if (!still && (hyp(C.X - th.G.A[0], C.Y - th.G.A[1]) / k > (th.G.drift || th.G.on ? 1.0 : P ? (C.free ? 0.6 : 0.8) : th.K ? 0.6 : 0.4) || (C.free && !P && C.v > 2.5))) { freeFeet(C, th); if (!P && !th.K && !th.gone) th.freed = false; return false; }
  for (const ft of C.feet) {
    const x = footAt(th.G, ft.i, th.fu, ft);
    if (x >= 0) {
      if (!ft.sw || !ft.sw.cast) ft.sw = { cast: true, u: 0, tx: 0, ty: 0 };
      ft.sw.u = x; ft.sw.tx = ft.tx; ft.sw.ty = ft.ty;
    } else ft.sw = null;
  }
  C.swing -= C.swing * damp(0.05, dt); C.bob -= C.bob * damp(0.05, dt);
  return true;
}
