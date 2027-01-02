// A pass knocked loose on a snap with solid bodies. It leaves from where
// it was touched with the velocity the simulation gave it (s.ballTouch.out),
// tumbles end over end, bounces and kicks off its points, and skids to a
// stop. The whole run follows from the touch alone, so deadBall, the
// incompletion tail, the sound of its bounces and the new renderer's ball
// all agree, live and on a replay.
import { GRAVITY, FIELD_WIDTH, END_LINE_OWN, END_LINE_OPP } from "../sim/field.js";
import { isSolid, touchAt } from "../sim/solid-read.js";

const REST = 0.12;
const TAU = Math.PI * 2;
const WALL = [-12, FIELD_WIDTH + 12, END_LINE_OWN - 13, END_LINE_OPP + 13];
const SKID = 4.5; // rate the last skid dies at

export const LOOSE = {
  on: true,
  bounce: [0.4, 0.52], // share of its fall a bounce gives back
  least: 1.9, // least upward speed off the first bounce
  most: 3.8, // most off any bounce
  keep: [0.55, 0.72], // share of ground speed kept through a bounce
  kick: 0.7, // radians a bounce may turn it
  fastest: 10, // most ground speed off a bounce
  spin: [1.6, 3.2], // turns a second end over end
  hurry: 0.7, // least share of its flight time a ball met early is shown for
  lag: 0.1, // as RELEASE in motion.js
};

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const between = (r, [a, b]) => a + (b - a) * r();

function diceOf(...xs) {
  let a = 2166136261;
  for (const x of xs) a = Math.imul(a ^ Math.round(x * 997), 16777619) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const flies = (k) => !!k && !!k.out && Number.isFinite(k.t + k.x + k.y + k.z + k.out.vx + k.out.vy + k.out.vz);

// The touch that knocked this ball loose, or null. `state` is a play, or
// a stand-in { ball, result, t } whose ball is an incompletion tail or
// which carries the touch itself.
export function looseTouch(state, b = state && state.ball) {
  if (!LOOSE.on || !state) return null;
  const tail = b && b.touch ? b : state.incompleteTail;
  if (tail && tail.touch) return flies(tail.touch) ? tail.touch : null;
  if (!isSolid(state)) return null;
  const k = touchAt(state, Math.max(state.t || 0, b && b.state === "dead" ? Infinity : 0));
  if (!flies(k)) return null;
  // Only the touch of this throw.
  return b && Number.isFinite(b.releaseT) && k.t < b.releaseT - 1e-6 ? null : k;
}

// A copy of the touch an incompletion tail keeps, so that whoever draws
// from the tail alone has it.
export function tailTouch(state) {
  const k = looseTouch(state);
  if (!k) return null;
  const o = k.out;
  return { t: k.t, by: k.by, kind: k.kind, part: k.part, x: k.x, y: k.y, z: k.z, force: k.force, lane: !!k.lane, with: k.with ?? null, wait: waitOf(state, k), out: { vx: o.vx, vy: o.vy, vz: o.vz } };
}

const runs = new WeakMap();

// The run of a loose ball. `late`: seconds after the touch that the run's
// own clock starts (a touch partway through a step); null takes the one
// already built.
// { segs, hits: [{ t, x, y, hard }], lands, end, rest, at(t, o) }
export function looseRun(k, from = null, late = 0) {
  const was = runs.get(k);
  if (late === null) late = was ? was.late : 0;
  if (was && was.late === late && was.vx === k.out.vx && was.vy === k.out.vy && was.vz === k.out.vz && was.x === k.x && was.y === k.y && was.z === k.z) return was;
  const run = build(k, from, late);
  runs.set(k, run);
  return run;
}

function build(k, from, late) {
  const r = diceOf(k.t, k.x, k.y, k.z, k.out.vx, k.out.vy);
  const force = clamp(Number.isFinite(k.force) ? k.force : 0.5, 0, 1);
  let x = k.x, y = k.y, z = Math.max(REST, k.z);
  let vx = k.out.vx, vy = k.out.vy, vz = k.out.vz;
  let dir = Math.hypot(vx, vy) > 0.3 ? Math.atan2(vy, vx) : from ? Math.atan2(k.y - from.y, k.x - from.x) : r() * TAU;
  // Harder hits turn it over faster. A ball popped up may go over backwards.
  const pace = Math.hypot(vx, vy, vz);
  let spin = TAU * (LOOSE.spin[0] + (LOOSE.spin[1] - LOOSE.spin[0]) * clamp(0.5 * force + pace / 24, 0, 1)) * (0.9 + 0.2 * r());
  const way = vz > 1.5 && r() < 0.5 ? -1 : 1;
  const segs = [], hits = [];
  let t = 0, turned = 0;
  for (let n = 0; n < 6; n++) {
    const fall = Math.max(0, (vz + Math.sqrt(vz * vz + 2 * GRAVITY * (z - REST))) / GRAVITY);
    segs.push({ t, dur: fall, x, y, z, vx, vy, vz, dir, spin, turned, lean: (r() - 0.5) * (n ? 1.4 : 0.8), way: n && r() < 0.2 ? -way : way });
    x += vx * fall; y += vy * fall; z = REST; t += fall; turned += spin * fall;
    const down = GRAVITY * fall - vz;
    hits.push({ t: t - late, x, y, hard: clamp(down / 7, 0.3, 1) });
    let up = Math.min(LOOSE.most, down * between(r, LOOSE.bounce));
    if (n === 0) up = Math.max(up, LOOSE.least + 0.7 * r());
    let hs = Math.min(LOOSE.fastest, Math.hypot(vx, vy) * between(r, LOOSE.keep));
    // Off its point even a ball that dropped straight down kicks away.
    if (hs < 1 && n < 2) hs = 1 + 0.8 * r();
    dir += (r() - 0.5) * 2 * LOOSE.kick * (n < 2 ? 1 : 0.5);
    vx = Math.cos(dir) * hs; vy = Math.sin(dir) * hs; vz = up;
    spin = clamp(spin * 0.45 + down * 0.9 + hs * 0.6, 5, 14);
    if (up < 0.9 || n === 4) break;
  }
  const ground = t;
  const flat = Math.ceil(turned / Math.PI) * Math.PI;
  const run = {
    x: k.x, y: k.y, z: k.z, vx: k.out.vx, vy: k.out.vy, vz: k.out.vz, late,
    segs, hits, lands: hits[0].t, ground: ground - late, end: ground - late + 1.2, turned,
    skid: { x, y, vx, vy, dir },
    rest: [0, 0, REST],
    // Where it is `since` seconds in. Fills and returns o.
    at(since, o = {}) {
      const u = Math.max(0, since + late);
      let i = segs.length - 1;
      while (i > 0 && u < segs[i].t) i--;
      const S = segs[i];
      if (u < ground) {
        const e = u - S.t;
        o.x = S.x + S.vx * e; o.y = S.y + S.vy * e;
        o.z = Math.max(REST, S.z + S.vz * e - 0.5 * GRAVITY * e * e);
        o.vx = S.vx; o.vy = S.vy; o.vz = S.vz - GRAVITY * e;
        o.dir = S.dir; o.tumble = S.turned + S.spin * e; o.seg = i; o.still = 0;
      } else {
        const e = u - ground, c = Math.exp(-e * SKID), g = (1 - c) / SKID;
        o.x = x + vx * g; o.y = y + vy * g; o.z = REST;
        o.vx = vx * c; o.vy = vy * c; o.vz = 0;
        o.dir = dir; o.tumble = turned + (flat - turned) * (1 - c); o.seg = segs.length; o.still = e;
      }
      o.x = clamp(o.x, WALL[0], WALL[1]); o.y = clamp(o.y, WALL[2], WALL[3]);
      o.loose = true;
      return o;
    },
  };
  const q = run.at(run.end);
  run.rest = [q.x, q.y, REST];
  return run;
}

// ------------------------------------------------------------ in flight

const hasArc = (b) => !!b && b.T > 0 && !!b.from && !!b.target && Number.isFinite(b.releaseT);

// Seconds the drawn ball stays in the passer's hand (releaseLag).
export function lagOf(s, b = s.ball) {
  const ti = s.throwInfo, r = ti && s.byId ? s.byId[ti.targetId] : null;
  if ((r && r.routeKey === "shovel") || (b.lane && b.lane.flip)) return 0;
  return Math.min(LOOSE.lag, 0.25 * (b.T || 0));
}

// When a touch `e` seconds into the flight is shown. The drawn ball
// leaves the hand `lag` late, so one met right in front of the passer is
// shown a moment later, once it has had time to get there.
export function shownAt(e, lag) {
  return lag > 0 ? Math.max(e, lag + LOOSE.hurry * e) : e;
}
// When the drawn ball, left to itself, passes arc time `e`.
export const passedAt = (e, T, lag) => lag + (e * (T - lag)) / T;

// How long after its own time a touch is shown.
// Whether a touch in the lane may be held back. One in both hands down
// the field may be caught, and a catch is never held back.
export const mayWait = (kind, part) => kind === "bat" || part !== "hands";

export function waitOf(s, k, b = s.ball) {
  if (Number.isFinite(k.wait)) return k.wait;
  if (!k.lane || !k.out || !hasArc(b) || !mayWait(k.kind, k.part)) return 0;
  const e = k.t - b.releaseT;
  return e > 0 ? shownAt(e, lagOf(s, b)) - e : 0;
}

// Seconds the touch was shown before the step that ended the flight;
// negative when it is shown after.
export function lateOf(state, k, b = state.ball) {
  const tail = b && b.touch ? b : state.incompleteTail;
  const end = tail && Number.isFinite(tail.missT) ? tail.missT : state.tape ? k.t : state.t;
  return clamp(end - k.t, 0, 0.05) - waitOf(state, k, hasArc(b) ? b : state.ball);
}

// deadBall's answer for a touched ball, written into o.
export function looseBall(state, k, since, o) {
  const b = state.ball, q = looseRun(k, b && b.from, lateOf(state, k, b)).at(Math.max(0, since || 0), scratch);
  o.x = q.x; o.y = q.y; o.z = q.z; o.dir = q.dir; o.tumble = q.tumble; o.loose = true;
  return o;
}
const scratch = {};

// The bounces as the sound wants them.
export function looseBounces(state, b, k) {
  const hits = looseRun(k, b && b.from, lateOf(state, k, b)).hits.map((h) => ({ ...h, t: Math.max(0, h.t) }));
  return b && b.duration > 0 ? hits.filter((h, i) => !i || h.t <= b.duration) : hits;
}

// A drawn path ({ T, lag, span, arcTime, at, vel }) retimed from `from`
// on so that at `show` it is exactly on `arc` at `meet`. It gathers pace
// gradually, and whatever it was off the arc by melts away on the way.
// Past the meeting it eases back to arriving on time.
export function meetPath(path, arc, meet, from, show = meet) {
  const T = arc.T, lag = path.lag || 0;
  from = Math.max(lag, Math.min(from, show - 0.03));
  show = Math.max(show, from + 0.02);
  const was = Math.min(meet, path.arcTime(from));
  const p0 = path.at(from), a0 = arc.at(was), off = [p0[0] - a0[0], p0[1] - a0[1], p0[2] - a0[2]];
  const over = show - from, pace = (meet - was) / over, after = show < T ? (T - meet) / (T - show) : 1;
  const fresh = from <= lag + 1e-6;
  const pace0 = fresh ? pace : clamp((path.arcTime(from + 0.01) - path.arcTime(from)) / 0.01, 0.5 * pace, 1.6 * pace);
  const arcTime = (t) => {
    if (t < from) return path.arcTime(t);
    if (t >= show) return show < T ? Math.min(T, meet + (t - show) * after) : T;
    const u = (t - from) / over;
    return was + (meet - was) * u + (pace0 - pace) * over * u * (1 - u) * (1 - u);
  };
  // From the hand the offset leaves at once; in flight it carries on as
  // it was going and comes off without a kink.
  const left = (u) => (fresh ? (1 - u) * (1 - u) : 1 - u * u * (3 - 2 * u));
  const rate = (u) => (fresh ? (-2 * (1 - u)) / over : (-6 * u * (1 - u)) / over);
  const v0 = path.vel(from), w0 = arc.vel(was);
  const drift = fresh ? [0, 0, 0] : [0, 1, 2].map((i) => (v0[i] - w0[i] * pace0) * over);
  return {
    ...path, T, lag, span: path.span, meet, show, arcTime,
    at(t) {
      if (t < from) return path.at(t);
      const p = arc.at(arcTime(t));
      if (t < show) {
        const u = (t - from) / over, k = left(u), g = u * (1 - u) * (1 - u);
        for (let i = 0; i < 3; i++) p[i] += off[i] * k + drift[i] * g;
      }
      return p;
    },
    vel(t) {
      if (t < from) return path.vel(t);
      const v = arc.vel(arcTime(t));
      if (t >= show) return [v[0] * after, v[1] * after, v[2] * after];
      const u = (t - from) / over, k = pace + (pace0 - pace) * (1 - u) * (1 - 3 * u), r = rate(u);
      const g = ((1 - u) * (1 - 3 * u)) / over;
      return [0, 1, 2].map((i) => v[i] * k + off[i] * r + drift[i] * g);
    },
  };
}
