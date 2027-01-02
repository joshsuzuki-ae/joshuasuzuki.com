// The drawn ball around a touch on a snap with solid bodies. Wraps the
// catch and loose stages of ../../ball.js: in flight the ball keeps the
// simulation's time where someone in the lane meets it and comes onto
// the hand, helmet or pads drawn there; knocked loose, it leaves from
// that point as the touch sent it.
import { clamp, smooth, length, sub, mix, along, unit, turn, cross, square, pose as poseOf, endToward, blendPose } from "../../../football/flight.js";
import { flightPose } from "../../../football/spiral.js";
import { restHeight } from "../../../football/loose.js";
import { LENGTH, UP, hasArc, arcOf, seedFor, styleFor, game } from "../../../football/stage.js";
import { isSolid } from "../../solid-read.js";
import { looseTouch, looseRun, lateOf, waitOf, meetPath, lagOf } from "../../../../js/gameday/solid-loose.js";
import { DEFLECT, deflects, laneTouch, drawnZ, throwVel, hitReach, meeting, reachShown } from "./read.js";
import { createShape, shapeOf, strike } from "./shape.js";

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
    if (deflects(c.s) && !F.flip) {
      aimAt(c, shot, F);
      shot.kept = F.since;
      if (shot.path.meet !== undefined) F.end = F.base(c.b.T);
    }
    const over = inner.aim(c, shot, F);
    if (shot.lane) { shot.lane.over = over; fit(c, shot, F, inner); }
    return over;
  };
  W.path = (c, shot, F, over, tt) => {
    const p = inner.path(c, shot, F, over, tt), A = shot.lane;
    if (A) {
      const k = share(A, tt);
      if (k > 0) { p[0] += A.off[0] * k; p[1] += A.off[1] * k; p[2] = Math.max(0.12, p[2] + A.off[2] * k); }
    }
    return p;
  };
  W.size = (c, shot, F, over, at) => {
    const size = inner.size(c, shot, F, over, at), A = shot.lane;
    if (!A || !A.D) return size;
    // Down toward held size where a hand meets it.
    const h = c.info.get(A.id), held = h && h.ballSize ? h.ballSize : size;
    return held < size ? size + (held - size) * DEFLECT.shrink * share(A, F.since) : size;
  };
  W.fly = (c, shot, F, out) => {
    const o = (inner.fly && inner.fly(c, shot, F, out)) || out;
    if (deflects(c.s)) {
      const over = shot.lane ? shot.lane.over : Math.min(0.22, F.span * 0.5);
      shot.laneSeen = { since: F.since, path: (tt) => W.path(c, shot, F, over, tt), size: o.size };
    }
    return o;
  };
  W.arrival = (c, shot, out, hv) => {
    const k = laneTouch(c.s);
    if (!k || k.by !== c.who || k.out) return inner.arrival(c, shot, out, hv);
    const { last, dt, b } = c, meet = k.t - b.releaseT, L = shot && shot.id === b.releaseT ? shot.laneSeen : null;
    const ago = L ? clamp(L.since + dt - meet, 0, dt) : dt;
    const from = L && meet >= L.since - 0.02 ? L.path(meet) : last.at;
    const gap = length(sub(from, along(out.at, hv, -ago)));
    return { take: { over: 0.22, wait: 0.05, keep: 1 }, entry: { over: clamp(0.06 + gap * 0.15, 0.06, 0.18), sizeOver: 0.25, vel: sub(last.vel || [0, 0, 0], hv), give: 0.05 * c.scale, place: gap < 3.5, hv, from, ago } };
  };
  return W;
}

const share = (A, tt) => (tt <= A.show ? smooth((tt - A.from) / Math.max(1e-3, A.show - A.from)) : 1 - smooth((tt - A.show) / PAST));
const M0 = {};

// Finds who will meet the ball and keeps the drawn ball on time for it.
function aimAt(c, shot, F) {
  const { s, b } = c;
  let A = shot.lane;
  if (A && F.since > A.show + 0.03) return;
  const r = hitReach(s, Math.max(s.t, b.releaseT + F.since));
  if (!r) return;
  const e = meeting(b, r, M0).e, show = reachShown(r, e, lagOf(s, b));
  if (show <= F.since - 0.02) return;
  const was = shot.kept ?? shot.lag;
  if (!A || A.id !== r.id) {
    if (show - Math.max(was, shot.lag) < 0.03) return;
    shot.path = meetPath(shot.path, shot.arc, e, was, show);
    A = shot.lane = { id: r.id, e, show, from: Math.max(shot.lag, Math.min(show - 0.05, Math.max(F.since - c.dt, show - DEFLECT.lead))), off: [0, 0, 0], D: null, set: false, over: 0.22 };
  }
}

function fit(c, shot, F, inner) {
  const A = shot.lane;
  if (F.since > A.show + 0.03) return;
  const D = meetOf(c, A.id, c.b.releaseT + A.show);
  if (!D) return;
  A.D = D;
  const want = capped(sub(D.at, inner.path(c, shot, F, A.over, A.show)), DEFLECT.bend * c.scale);
  // Followed no faster than keeps the line clean, closing in at the end.
  const left = A.show - F.since;
  A.off = A.set ? mix(A.off, want, left <= c.dt ? 1 : Math.max(1 - Math.exp(-c.dt * 14), c.dt / left)) : want;
  A.set = true;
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
  const flat = unit([p.nose[0], p.nose[1], 0], [Math.cos(run.skid.dir), Math.sin(run.skid.dir), 0]);
  const rest = poseOf(flat, mix(square(flat, p.lace), UP, 0.5));
  return (q, u) => {
    if (q.seg < segs.length) return spin(segs[q.seg], Math.max(0, u - run.segs[q.seg].t));
    const e = q.still, k = smooth(e / 0.3), base = blendPose(p, rest, k);
    const fade = Math.exp(-e * 6) * (1 - smooth((e - 0.5) / 0.3)) * k;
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
      fall.ease = live && last.size < size ? 0.7 : 0.3;
      if (live && late < 0) {
        // Met right in front of the passer: the rest of the way there.
        const t0 = L ? L.since : show + sinceOf(c, k, late) + late - c.dt;
        const go = Math.min(show - 0.02, Math.max(t0, L ? t0 : Math.min(lag, show - 0.04)));
        fall.way = { t0, go, from: last.at.slice(), held: !L, path: L && mine.lane && Math.abs(mine.lane.show - show) < 0.04 ? L.path : null, end: null };
        if (fall.way.path) { fall.way.end = L.path(mine.lane.show); fall.way.skew = mine.lane.show - show; fall.way.fix = sub(last.at, L.path(L.since)); }
      }
    }
    const { run, late } = fall;
    const since = sinceOf(c, k, late), u = since + late;
    if (!fall.gap || u < 0) {
      let gap = sub(startOf(c, k, fall.L, fall.show), fall.p0);
      if (length(gap) > 3 * scale) gap = [0, 0, drawnZ(src, k.z, k.t, scale) - k.z];
      fall.gap = gap;
    }
    const gap = fall.gap;
    if (u < 0 && fall.way) return onWay(c, fall, fall.show + u);
    const q = run.at(since, fall.q);
    const h = 1 - smooth(u / EASE), v = Math.max(0, 1 - u / fall.lands);
    const at = [q.x + gap[0] * h, q.y + gap[1] * h, q.z + gap[2] * v];
    let size = c.readable(fall.size, at, eyesId !== null);
    if (fall.live) size = fall.s0 + (size - fall.s0) * smooth(u / fall.ease);
    const pose = fall.tumble(q, u);
    at[2] = Math.max(at[2], restHeight(pose.nose, size));
    o.vel = [q.vx, q.vy, q.vz - (v > 0 ? gap[2] / fall.lands : 0)];
    o.far = 1 - 0.6 * smooth((since - run.lands) / 1.0);
    if (since >= run.lands) c.dirt = Math.max(c.dirt, 0.5 * smooth((since - run.lands) / 0.6));
    return { stage: "loose", out: { at, pose, size }, entry: fall.live ? null : { over: 0.1, place: false } };
  };
  return W;
}
