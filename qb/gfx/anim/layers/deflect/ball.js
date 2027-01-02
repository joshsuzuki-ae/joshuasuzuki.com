// The drawn ball around a touch on a snap with solid bodies. Wraps the
// catch and loose stages of ../../ball.js: in flight the ball soon makes
// up its late start, so it is where the simulation has it, and comes onto
// the hand, helmet or pads drawn there; knocked loose, it leaves from
// that point as the touch sent it.
import { clamp, smooth, length, sub, mix, along, unit, turn, cross, square, pose as poseOf, endToward, blendPose } from "../../../football/flight.js";
import { flightPose } from "../../../football/spiral.js";
import { restHeight } from "../../../football/loose.js";
import { LENGTH, UP, hasArc, arcOf, seedFor, styleFor, game } from "../../../football/stage.js";
import { heldLength, broadcastBall } from "../../../football/ball-size.js";
import { outsideFlight, eyesFlight, catchOver, eyesLoose } from "../../../football/ball-size-ease.js";
import { isSolid } from "../../solid-read.js";
import { looseTouch, looseRun, lateOf, waitOf, keepsTime, timedPath, shownAt, lagOf } from "../../../../js/gameday/solid-loose.js";
import { DEFLECT, deflects, laneTouch, touchAhead, drawnZ, throwVel, hitReach, meeting, strikes } from "./read.js";
import { createShape, shapeOf, strike } from "./shape.js";
import { swerveFor, swerve, swerveVel, createRound, roundAt, lookRound } from "./clear.js";

const EASE = 0.4; // seconds an offset at the touch takes to go
const PAST = 0.3; // seconds the ball takes back to its line if not met

const capped = (v, most) => { const n = length(v); return n > most ? [v[0] * most / n, v[1] * most / n, v[2] * most / n] : v; };
const finite = (p) => !!p && Number.isFinite(p[0] + p[1] + p[2]);
const drawnAt = (b, k, scale) => [k.x, k.y, drawnZ(b, k.z, k.t, scale)];

// Where the man who meets the ball will have it.
function meetOf(c, id, t) {
  const m = c.man(id), D = m && m.deflect;
  return D && D.on && D.meets && Math.abs(D.t - t) < 0.1 && finite(D.at) ? D : null;
}

// The catch stage, with lane meetings.
export function deflectCatch(inner) {
  const W = Object.create(inner);
  W.aim = (c, shot, F) => {
    const on = deflects(c.s) && !F.flip;
    if (on) {
      if (keepsTime(c.s) && !shot.path.timed) { shot.path = timedPath(shot.path, shot.arc); F.end = F.base(c.b.T); }
      aimAt(c, shot, F);
    }
    const over = inner.aim(c, shot, F);
    if (on) {
      if (shot.lane) { shot.lane.over = over; fit(c, shot, F, inner); }
      if (DEFLECT.clear && c.dt > 0) lookAhead(c, shot, F, over, inner);
    }
    return over;
  };
  W.path = (c, shot, F, over, tt) => {
    const p = bent(inner.path(c, shot, F, over, tt), shot.lane, tt);
    return shot.round && shot.round.list.length ? roundAt(shot.round, tt, p) : p;
  };
  W.size = (c, shot, F, over, at) => {
    const size = inner.size(c, shot, F, over, at), A = shot.lane;
    if (!shot.old) return laneSize(c, shot, F, at, size);
    if (!A || !A.D) return size;
    // Down toward held size where a hand meets it.
    const h = c.info.get(A.id), held = h && h.ballSize ? h.ballSize : size;
    return held < size ? size + (held - size) * DEFLECT.shrink * share(A, F.since) : size;
  };
  W.fly = (c, shot, F, out) => {
    const o = (inner.fly && inner.fly(c, shot, F, out)) || out;
    if (deflects(c.s)) {
      const over = shot.lane ? shot.lane.over : Math.min(0.22, F.span * 0.5);
      shot.laneSeen = { since: F.since, path: (tt) => W.path(c, shot, F, over, tt), size: o.size, pose: o.pose, vel: c.o.vel };
    }
    return o;
  };
  let coming = null;
  W.arrival = (c, shot, out, hv) => {
    coming = null;
    const k = laneTouch(c.s);
    if (!k || k.by !== c.who || k.out) return inner.arrival(c, shot, out, hv);
    const { last, dt, b } = c, meet = k.t - b.releaseT + waitOf(c.s, k), L = shot && shot.id === b.releaseT ? shot.laneSeen : null;
    const late = L ? L.since + dt - meet : dt;
    const take = { over: 0.22, wait: 0.05 + clamp(-late, 0, 0.15), keep: 1 };
    if (L && late < -0.002 && late > -0.15) {
      // Taken a moment before it is drawn there: on along its line.
      coming = { L, meet, t: L.since, who: c.who, fix: sub(last.at, L.path(L.since)), end: L.path(meet), old: shot.old };
      return { take, entry: null };
    }
    const ago = clamp(late, 0, dt);
    const from = L && late >= -0.002 && meet >= L.since - 0.02 ? L.path(meet) : last.at;
    const gap = length(sub(from, along(out.at, hv, -ago)));
    return { take, entry: { over: clamp(0.06 + gap * 0.15, 0.06, 0.2), sizeOver: sizeOver(shot && shot.old, last.size, out.size), vel: sub(last.vel || [0, 0, 0], hv), give: 0.05 * c.scale, place: gap < 3.5, hv, from, ago } };
  };
  W.after = (c, h) => {
    inner.after(c, h);
    const A = coming;
    if (!A) return;
    if (c.fresh || c.who !== A.who || !c.last) { coming = null; return; }
    A.t += c.dt;
    const L = A.L, left = A.meet - A.t;
    if (left > 0) {
      const x = clamp((A.t - L.since) / Math.max(1e-3, A.meet - L.since));
      const at = along(along(L.path(A.t), A.fix, 1 - x), sub(h.out.at, A.end), x);
      h.out = { at, pose: h.out.pose, size: L.size };
      c.o.vel = L.vel; c.o.flying = true; c.o.grip = 0; c.o.far = 1;
      return;
    }
    coming = null;
    const gap = length(sub(c.last.at, h.out.at));
    h.entry = { again: true, over: clamp(0.05 + gap * 0.1, 0.05, 0.15), sizeOver: sizeOver(A.old, c.last.size, h.out.size), vel: sub(L.vel || [0, 0, 0], h.hv), give: 0.05 * c.scale, place: gap < 3.5 };
  };
  return W;
}

// A true-size ball met in the lane is sized as if its flight ended there.
// The meeting is often known late, so the change comes in at a gentle pace
// (log size a second) and the hands or the fall take up what is left.
const PACE = 1.2;
function laneSize(c, shot, F, at, size) {
  const A = shot.lane, was = shot.laneSize || 0;
  let want = 0;
  if (A && A.D && !A.gone && F.since < A.show + 0.1) {
    const span = Math.max(0.05, A.show - shot.lag), tt = Math.min(F.tt, span);
    const G = { ...F, tt, span, left: span - tt, end: A.D.at }, s1 = heldLength(c.scale, c.scale);
    // (What that finds for this shorter flight stays out of the whole one.)
    const there = (shot.inside && c.eyesId !== null ? eyesFlight : outsideFlight)(c, Object.create(shot), G, at, s1, 1);
    want = Math.min(0, Math.log(there / size));
  }
  // Never faster, all told, than the flight's own curve or that pace.
  const own = shot.laneWas ? Math.log(size / shot.laneWas) : 0, most = PACE * c.dt;
  shot.laneWas = size;
  shot.laneSize = c.fresh ? want : was + clamp(want - was, Math.min(0, -most - own), Math.max(0, most - own));
  return size * Math.exp(shot.laneSize);
}

// Seconds a ball taken in the lane takes to come to held size.
const sizeOver = (old, from, to) => (old ? 0.25 : catchOver(from, to, 0.3));

const share = (A, tt) => (tt <= A.show ? smooth((tt - A.from) / Math.max(1e-3, A.show - A.from)) : 1 - smooth((tt - A.show) / PAST));
const M0 = {}, B0 = {};

function bent(p, A, tt) {
  if (A) {
    const k = share(A, tt);
    if (k > 0) { p[0] += A.off[0] * k; p[1] += A.off[1] * k; p[2] = Math.max(0.12, p[2] + A.off[2] * k); }
  }
  return p;
}

// Who the ball is about to strike in the body, of those drawn.
function bodyAhead(c, F) {
  const { s, b } = c, men = c.d.men || [];
  let best = null;
  for (let i = 0; i < men.length; i++) {
    const p = men[i].it && men[i].it.p;
    if (!p || p.down > 0) continue;
    if (strikes(s, p, p.x, p.y, p.vx || 0, p.vy || 0, s.t - b.releaseT, 0.2, B0) && (!best || B0.e < best.e)) best = { id: p.id, e: B0.e };
  }
  return best;
}

// Finds who will meet the ball and follows that meeting as it moves.
function aimAt(c, shot, F) {
  const { s, b } = c;
  let A = shot.lane, id = null, e = 0;
  const k = touchAhead(s, s.t);
  if (k) { if (k.t - s.t < DEFLECT.lead + 0.1) { id = k.by; e = k.t - b.releaseT; } }
  else {
    const r = hitReach(s, s.t);
    if (r) { id = r.id; e = meeting(b, r, M0, s.t).e; }
    if (!r || (r.kind !== "lane" && e - F.since > 0.05)) {
      const q = bodyAhead(c, F);
      if (q && (!r || q.e < e)) { id = q.id; e = q.e; }
    }
  }
  if (A && A.id !== id) {
    // Not to be met after all: back onto its line.
    A.gone = true;
    if (!id || length(A.off) * share(A, F.since) > 0.03) return;
    A = shot.lane = null;
  }
  if (!id) return;
  const show = shownAt(e, b.T, lagOf(s, b));
  if (!A) {
    if (show - F.since < 0.02) return;
    shot.lane = { id, e, show, from: Math.max(shot.lag, Math.min(show - 0.05, Math.max(F.since - c.dt, show - DEFLECT.lead))), off: [0, 0, 0], D: null, set: false, gone: false, over: 0.22 };
  } else { A.gone = false; A.e = e; A.show = Math.max(show, A.from + 0.03); }
}

function fit(c, shot, F, inner) {
  const A = shot.lane;
  if (A.gone) { A.off = mix(A.off, [0, 0, 0], 1 - Math.exp(-c.dt * 8)); return; }
  if (F.since > A.show + 0.03) return;
  const D = meetOf(c, A.id, c.b.releaseT + A.show);
  if (!D) return;
  A.D = D;
  // The way onto him begins once it is known where he will meet it.
  if (!A.set) A.from = Math.max(A.from, Math.min(A.show - 0.05, F.since - c.dt));
  // No further off its line than it has time to go cleanly.
  const over = Math.max(0, A.show - A.from), body = (D.part === "helmet" || D.part === "body") && (D.style === "struck" || D.ahead || D.struck);
  const most = Math.min(DEFLECT.bend, body ? Math.max(0.2, 28 * over * over) : Math.max(0.45, 40 * over * over)) * c.scale;
  const want = capped(sub(D.at, inner.path(c, shot, F, A.over, A.show)), most);
  // Followed no faster than keeps the line clean, closing in at the end.
  const left = A.show - F.since;
  A.off = A.set ? mix(A.off, want, left <= c.dt ? 1 : Math.max(1 - Math.exp(-c.dt * 10), c.dt / left)) : want;
  A.set = true;
}

// Bodies the drawn ball would pass through on its way.
function lookAhead(c, shot, F, over, inner) {
  const A = shot.lane && !shot.lane.gone ? shot.lane : null;
  const stop = A ? A.show : c.b.T;
  const R = (shot.round ||= createRound());
  lookRound(R, c, (tt) => bent(inner.path(c, shot, F, over, tt), shot.lane, tt), F.since, stop, 0.22 * LENGTH * c.scale, (m) => {
    if (m.id === F.tid || (A && m.id === A.id) || (c.qb && m.id === c.qb.id)) return true;
    // Whoever plays the ball at the catch has it in his hands.
    const C = m.catcher;
    return !!(C && C.mode && !C.lane) || !!m.deflectAt;
  });
}

// Where a touch is drawn when nobody published it.
function startOf(c, k, L, show) {
  const { b, scale } = c, src = hasArc(b) ? b : c.tail;
  const men = c.d.men || [];
  const by = c.man(k.by);
  const meet = k.t - src.releaseT;
  if (k.lane) {
    const D = meetOf(c, k.by, src.releaseT + show);
    if (D) return D.at.slice();
    const p = drawnAt(src, k, scale);
    if (by && by.fk && (k.part === "helmet" || k.part === "body")) {
      const q = strike(shapeOf(by, createShape()), p, unit(throwVel(src, k.t)), 0.3 * LENGTH * scale, k.part);
      return along(p, capped(sub(q, p), DEFLECT.bend * scale), 1);
    }
    return p;
  }
  // At the catch: where the contest had it, or where it was drawn.
  if (by && finite(by.deflectAt)) return by.deflectAt.slice();
  const w = k.with && c.man(k.with);
  if (w && finite(w.deflectAt)) return w.deflectAt.slice();
  for (const m of men) if (finite(m.deflectAt)) return m.deflectAt.slice();
  if (L) return L.path(Math.min(src.T, Math.max(L.since, meet)));
  if (c.last && !c.fresh && c.last.stage === "fly") return c.last.at.slice();
  return drawnAt(src, k, scale);
}

// The tumble: each stretch of the run turns the ball end over end about
// an axis across its way, from the pose the stretch before left it in.
function tumbleOf(run, p0) {
  const segs = [];
  let p = poseOf(p0.nose, p0.lace);
  const spin = (S, e) => {
    const a = S.rate * e;
    const nose = turn(S.p.nose, S.axis, a);
    return { nose, lace: square(nose, turn(turn(S.p.lace, S.axis, a), nose, S.roll * e)) };
  };
  run.segs.forEach((g, i) => {
    const d = [Math.cos(g.dir), Math.sin(g.dir), 0];
    // Nose down and over in the way it goes.
    let axis = unit(turn(cross(d, UP), d, g.lean * 0.6));
    // A nose lying along the axis would only spin.
    const on = Math.abs(axis[0] * p.nose[0] + axis[1] * p.nose[1] + axis[2] * p.nose[2]);
    if (on > 0.6) axis = unit(cross(p.nose, UP), square(p.nose, d));
    const S = { p, axis, rate: -g.spin * g.way, roll: (i ? 4 : 9) * (g.lean < 0 ? -1 : 1) };
    segs.push(S);
    p = spin(S, g.dur);
  });
  // Over the last hop it turns so as to come down nearly flat.
  const S = segs[segs.length - 1], g = run.segs[run.segs.length - 1];
  if (g.dur > 0.05) {
    let best = S.rate, low = Infinity;
    for (let i = -8; i <= 8; i++) {
      const rate = S.rate * (1 + i * 0.07), up = Math.abs(spin({ ...S, rate }, g.dur).nose[2]) + 0.03 * Math.abs(i);
      if (up < low) { low = up; best = rate; }
    }
    S.rate = best;
    p = spin(S, g.dur);
  }
  const flat = unit([p.nose[0], p.nose[1], 0], [Math.cos(run.skid.dir), Math.sin(run.skid.dir), 0]);
  const rest = poseOf(flat, mix(square(flat, p.lace), UP, 0.5));
  // Still by the time it has skidded to a stop.
  const lie = clamp(run.end - run.ground, 0.1, 0.4);
  return (q, u) => {
    if (q.seg < segs.length) return spin(segs[q.seg], Math.max(0, u - run.segs[q.seg].t));
    const e = q.still, k = smooth(e / Math.min(0.2, lie)), base = blendPose(p, rest, k);
    const fade = Math.exp(-e * 7) * (1 - smooth(e / lie)) * k;
    if (fade < 1e-3) return base;
    const across = unit(cross(base.nose, UP), [1, 0, 0]), rock = 0.2 * fade * Math.sin(e * 17);
    const nose = turn(base.nose, across, rock);
    return { nose, lace: square(nose, turn(turn(base.lace, across, rock), nose, 0.5 * fade * Math.sin(e * 13))) };
  };
}

function sinceOf(c, k, late) {
  const { s, ctx, tail, tape, lead, deadFor } = c;
  if (tail) return tail.active ? Math.max(0, tail.elapsed + lead) : ctx.replay ? Math.max(0, (s.t ?? tail.missTapeT) + lead - tail.missTapeT) : tail.duration + deadFor;
  return tape ? Math.max(0, s.t + lead - (k.t + late + waitOf(s, k))) : deadFor;
}

// The last stretch of a flight shown a moment after the whistle.
function onWay(c, fall, t) {
  const W = fall.way, to = along(fall.p0, fall.gap, 1), o = c.o;
  if (W.held && t < W.go) {
    const h = c.qb && c.info.get(c.qb.id);
    if (h && h.ball) W.from = h.ball.slice();
    o.vel = [0, 0, 0];
    return { stage: "loose", out: { at: W.from, pose: c.last ? c.last.pose : flightPose(fall.st, fall.arc.vel(0), 0, 1, fall.phase), size: fall.s0 } };
  }
  const over = Math.max(1e-3, fall.show - W.go), x = clamp((t - W.go) / over), d = sub(to, W.from);
  let v = along([0, 0, 0], d, 1 / over), at = along(W.from, d, x);
  if (W.path) {
    // On along the line it was flying.
    const tt = t + W.skew * x, p = W.path(tt);
    at = along(along(p, W.fix, 1 - x), sub(to, W.end), x);
    v = along([0, 0, 0], sub(W.path(tt + 0.005), p), 200);
  }
  o.vel = v; o.flying = true; o.far = 1;
  return { stage: "loose", out: { at, pose: flightPose(fall.st, fall.arc.vel(fall.hit), Math.max(0, t - fall.lag), fall.arc.T - fall.lag, fall.phase), size: fall.s0 } };
}

// Where the run has the ball `u` seconds after it was met, coming off
// the point it was drawn met at.
function runAt(fall, u, o) {
  const q = fall.run.at(u - fall.late, fall.q), g = fall.gap;
  const h = 1 - smooth(u / EASE), v = Math.max(0, 1 - u / fall.lands);
  o[0] = q.x + g[0] * h; o[1] = q.y + g[1] * h; o[2] = q.z + g[2] * v;
  return o;
}

// The loose stage, for every touch that knocks the ball loose.
export function deflectLoose(inner) {
  const W = Object.create(inner);
  let fall = null;
  W.reset = () => { fall = null; inner.reset(); };
  W.dead = (c, shot) => {
    const { s, b, tail } = c, src = tail || b;
    const k = (isSolid(s) || (tail && tail.touch)) && hasArc(src) && !c.staged ? looseTouch(s, src) : null;
    if (!k) return inner.dead(c, shot);
    const { fresh, last, scale, ballK, eyesId, o } = c;
    const key = seedFor(src) + k.t;
    if (!fall || fall.key !== key) {
      const late = lateOf(s, k, src), run = looseRun(k, src.from, late);
      const mine = shot && shot.id === src.releaseT ? shot : null;
      const live = !!last && !fresh && (last.stage === "fly" || last.stage === "wind" || (late < 0 && last.stage.startsWith("hold")));
      const L = live && mine && last.stage === "fly" ? mine.laneSeen : null;
      const wait = waitOf(s, k, src), hit = clamp(k.t - src.releaseT, 0, src.T), show = hit + wait, lag = mine ? mine.lag : game.releaseLag(src);
      const arc = arcOf(hasArc(b) ? b : src, scale);
      const q0 = run.at(-late, {}), p0 = [q0.x, q0.y, q0.z];
      const size = LENGTH * (eyesId !== null ? scale * 1.25 : ballK);
      const st = mine ? mine.st : styleFor(s, hasArc(b) ? b : src, lag), phase = mine ? mine.phase : 0;
      const from = live && late >= 0 ? last.pose : flightPose(st, arc.vel(hit), Math.max(0, hit - lag), src.T - lag, phase);
      const lands = Math.max(0.05, run.segs[0].dur);
      fall = { key, run, late, p0, gap: null, size, s0: live ? last.size : size, lands, tumble: tumbleOf(run, endToward(from, arc.vel(hit))), q: {}, live, L, show, arc, st, lag, phase, hit, way: null };
      fall.eased = mine && mine.old !== undefined ? !mine.old : !broadcastBall(ballK, scale);
      fall.ease = fall.eased || (live && last.size < size) ? 0.7 : 0.3;
      if (live && late < 0) {
        // Met right in front of the passer: the rest of the way there.
        const t0 = L ? L.since : show + sinceOf(c, k, late) + late - c.dt;
        const go = Math.min(show - 0.02, Math.max(t0, L ? t0 : Math.min(lag, show - 0.04)));
        fall.way = { t0, go, from: last.at.slice(), held: !L, path: L && mine.path.timed ? L.path : null, end: null };
        if (fall.way.path) { fall.way.end = L.path(show); fall.way.skew = 0; fall.way.fix = sub(last.at, L.path(L.since)); }
      }
      // The part of a step the game lets fall at the whistle is kept.
      fall.carry = L && tail && tail.active ? clamp(L.since + c.dt - (show + sinceOf(c, k, late) + late), 0, 1 / 60) : 0;
    }
    const { run, late } = fall;
    const since = sinceOf(c, k, late) + fall.carry, u = since + late;
    if (!fall.gap || u < 0) {
      let gap = sub(startOf(c, k, fall.L, fall.show), fall.p0);
      if (k.lane && fall.L && (u >= 0 || fall.way)) {
        // Met without warning: from where it was drawn flying.
        const was = fall.L.path(Math.max(fall.L.since, fall.show)), off = sub(along(fall.p0, gap, 1), was), n = length(off);
        const body = (k.part === "helmet" || k.part === "body") && k.kind !== "tip";
        const most = (body ? (fall.way ? 0.15 + 5 * (fall.show - fall.L.since) : 0.3) : 0.5) * scale;
        if (n > most) gap = sub(along(was, off, most / n), fall.p0);
      }
      if (length(gap) > 3 * scale) gap = [0, 0, drawnZ(src, k.z, k.t, scale) - k.z];
      fall.gap = gap;
    }
    const gap = fall.gap;
    if (u < 0 && fall.way) return onWay(c, fall, fall.show + u);
    if (fall.swerve === undefined) {
      // Out round whoever stands in its way.
      fall.from = along(fall.p0, gap, 1);
      fall.swerve = DEFLECT.clear && u < 0.1 ? swerveFor(c, (w, o) => runAt(fall, w, o), fall.from, fall.lands, 0.25 * LENGTH * scale, Math.max(0, u)) : null;
    }
    const at = runAt(fall, u, [0, 0, 0]), q = fall.q, v = Math.max(0, 1 - u / fall.lands);
    if (fall.swerve) swerve(fall.swerve, fall.from, at, u);
    let size = c.readable(fall.eased && eyesId !== null ? eyesLoose(scale, c.away(at)) : fall.size, at, eyesId !== null);
    if (fall.live) size = fall.s0 + (size - fall.s0) * smooth(u / fall.ease);
    const pose = fall.tumble(q, u);
    at[2] = Math.max(at[2], restHeight(pose.nose, size));
    o.vel = [q.vx, q.vy, q.vz - (v > 0 ? gap[2] / fall.lands : 0)];
    if (fall.swerve) swerveVel(fall.swerve, o.vel, u);
    o.far = 1 - 0.6 * smooth((since - run.lands) / 1.0);
    if (since >= run.lands) c.dirt = Math.max(c.dirt, 0.5 * smooth((since - run.lands) / 0.6));
    return { stage: "loose", out: { at, pose, size }, entry: fall.live ? null : { over: 0.1, place: false } };
  };
  return W;
}
