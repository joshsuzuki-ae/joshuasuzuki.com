// A pass knocked loose on a snap with solid bodies. It leaves from where
// it was touched with the velocity the simulation gave it (s.ballTouch.out),
// tumbles end over end, bounces and kicks off its points, and skids to a
// stop inside the time an incompletion is shown for. A high pop-up comes
// down sooner than it would. The whole run follows from the touch alone,
// so deadBall, the incompletion tail, the sound of its bounces and the
// new renderer's ball all agree, live and on a replay.
import { GRAVITY, FIELD_WIDTH, END_LINE_OWN, END_LINE_OPP } from "../sim/field.js";
import { isSolid, touchAt } from "../sim/solid-read.js";
import { FLIGHT_BODY } from "../sim/ball-body.js";

const REST = 0.12;
const TAU = Math.PI * 2;
const WALL = [-12, FIELD_WIDTH + 12, END_LINE_OWN - 13, END_LINE_OPP + 13];

export const LOOSE = {
  on: true,
  bounce: [0.36, 0.46], // share of its fall a bounce gives back
  least: 1.6, // least upward speed off the first bounce
  most: 3, // most off any bounce
  keep: [0.45, 0.6], // share of ground speed kept through a bounce
  kick: 0.7, // radians a bounce may turn it
  fastest: 7, // most ground speed off a bounce
  spin: [1.8, 3.2], // turns a second end over end
  // It is down and still before the 1.15 s an incompletion is shown for
  // are up (INCOMPLETION_TAIL_SEC). Seconds after the whistle:
  hang: [0.52, 0.74], // a longer first fall is eased in under the second
  down: 1.03, // last bounce over
  rest: 1.13, // lying still
  heavy: 1.2, // most a shortened fall is hurried, as a share of pace
  lively: 1.25, // how much quicker than true a bounce comes back down
  regain: 0.6, // seconds the drawn ball takes to make up its late start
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

// The first fall, brought down within `most` seconds: some of its rise
// goes, and what is left of it comes down a little sooner.
function shorten(vz, h, most) {
  const fall = (vz + Math.sqrt(vz * vz + 2 * GRAVITY * h)) / GRAVITY;
  if (fall <= most) return { vz, g: GRAVITY, fall };
  const c = clamp(fall / most, 1, LOOSE.heavy), g = GRAVITY * c * c;
  const v = Math.min(vz * c, (0.5 * g * most * most - h) / most);
  return { vz: v, g, fall: Math.max(0, (v + Math.sqrt(v * v + 2 * g * h)) / g) };
}

function build(k, from, late) {
  const r = diceOf(k.t, k.x, k.y, k.z, k.out.vx, k.out.vy);
  const force = clamp(Number.isFinite(k.force) ? k.force : 0.5, 0, 1);
  let x = k.x, y = k.y, z = Math.max(REST, k.z);
  let vx = k.out.vx, vy = k.out.vy, vz = k.out.vz;
  let dir = Math.hypot(vx, vy) > 0.3 ? Math.atan2(vy, vx) : from ? Math.atan2(k.y - from.y, k.x - from.x) : r() * TAU;
  // Harder hits turn it over faster. A ball popped up may go over backwards.
  const pace = Math.hypot(vx, vy, vz);
  let spin = TAU * (LOOSE.spin[0] + (LOOSE.spin[1] - LOOSE.spin[0]) * clamp(0.5 * force + pace / 24, 0, 1)) * (0.9 + 0.15 * r());
  const way = vz > 1.5 && r() < 0.5 ? -1 : 1;
  const h0 = z - REST, free = (vz + Math.sqrt(vz * vz + 2 * GRAVITY * h0)) / GRAVITY;
  const [soft, hard] = LOOSE.hang, over = Math.max(0, free - late - soft);
  const first = shorten(vz, h0, over > 0 ? soft + (hard - soft) * (1 - Math.exp(-over / (hard - soft))) + late : Infinity);
  vz = first.vz;
  let g = first.g;
  const last = LOOSE.down + late;
  const segs = [], hits = [];
  let t = 0, turned = 0;
  for (let n = 0; n < 5; n++) {
    const fall = Math.max(0, (vz + Math.sqrt(vz * vz + 2 * g * (z - REST))) / g);
    const S = { t, dur: fall, x, y, z, vx, vy, vz, g, dir, spin, turned, lean: (r() - 0.5) * (n ? 1.4 : 0.8), way: n && r() < 0.2 ? -way : way };
    segs.push(S);
    x += vx * fall; y += vy * fall; z = REST; t += fall; turned += spin * fall;
    const down = g * fall - vz;
    hits.push({ t: t - late, x, y, hard: clamp(down / 7, 0.3, 1) });
    let up = Math.min(LOOSE.most, down * between(r, LOOSE.bounce));
    if (n === 0) up = Math.max(up, LOOSE.least + 0.5 * r());
    // No longer in the air than is left for it.
    const room = last - t;
    g = GRAVITY * LOOSE.lively;
    up = Math.min(up * Math.sqrt(LOOSE.lively), (0.5 * g) * Math.max(0, n === 0 && room > 0.42 ? room * 0.68 : room));
    let hs = Math.min(LOOSE.fastest, Math.hypot(vx, vy) * between(r, LOOSE.keep));
    // Off its point even a ball that dropped straight down kicks away.
    if (hs < 1 && n < 2) hs = 1 + 0.8 * r();
    dir += (r() - 0.5) * 2 * LOOSE.kick * (n < 2 ? 1 : 0.5);
    vx = Math.cos(dir) * hs; vy = Math.sin(dir) * hs; vz = up;
    spin = clamp(spin * 0.45 + down * 0.9 + hs * 0.6, 5, 14);
    if (up < (n === 0 ? 0.5 : 0.8) || n === 4) break;
  }
  const ground = t;
  // It comes off its last hop nearly flat, and skids to a stop.
  const goal = Math.max(Math.PI, Math.round(turned / Math.PI) * Math.PI);
  const S = segs[segs.length - 1], fit = S.dur > 0.05 ? (goal - S.turned) / S.dur : 0;
  if (fit > 3 && fit < 22) { S.spin = fit; turned = goal; }
  else if (turned > 0.5) {
    const f = goal / turned;
    for (const q of segs) { q.spin *= f; q.turned *= f; }
    turned = goal;
  }
  const flat = Math.round(turned / Math.PI) * Math.PI;
  const slide = clamp(LOOSE.rest + late - ground, 0.08, 0.4);
  const hs = Math.hypot(vx, vy), most = Math.min(4, 9 * slide);
  if (hs > most) { vx *= most / hs; vy *= most / hs; }
  const run = {
    x: k.x, y: k.y, z: k.z, vx: k.out.vx, vy: k.out.vy, vz: k.out.vz, late,
    segs, hits, lands: hits[0].t, ground: ground - late, end: ground - late + slide, turned,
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
        o.z = Math.max(REST, S.z + S.vz * e - 0.5 * S.g * e * e);
        o.vx = S.vx; o.vy = S.vy; o.vz = S.vz - S.g * e;
        o.dir = S.dir; o.tumble = S.turned + S.spin * e; o.seg = i; o.still = 0;
      } else {
        const e = u - ground, w = Math.min(1, e / slide), c = 1 - w, f = slide * (w - 0.5 * w * w);
        o.x = x + vx * f; o.y = y + vy * f; o.z = REST;
        o.vx = vx * c; o.vy = vy * c; o.vz = 0;
        o.dir = dir; o.tumble = turned + (flat - turned) * w; o.seg = segs.length; o.still = e;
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

// The drawn ball leaves the hand `lag` after the simulation's. Where a
// pass can be met anywhere along its way, it makes that up over the
// first stretch of flight and from there keeps the simulation's time.
// One clock for every throw, so a touch nobody foresaw is on time too.
export const keepsTime = (s) => LOOSE.on && FLIGHT_BODY.on && isSolid(s);
const regainOf = (T, lag) => Math.max(1e-3, Math.min(LOOSE.regain, T - lag));

// How far along its arc the ball is drawn `t` seconds after release.
export function flownAt(t, T, lag) {
  if (!(lag > 0)) return clamp(t, 0, T);
  const f = t - lag;
  if (f <= 0) return 0;
  const D = regainOf(T, lag);
  if (f >= D) return Math.min(T, t);
  const u = f / D;
  return f + 1.5 * lag * (u - (u * u * u) / 3);
}
// How fast that runs against the simulation's own clock.
export function paceAt(t, T, lag) {
  if (!(lag > 0)) return 1;
  const D = regainOf(T, lag), u = clamp((t - lag) / D, 0, 1);
  return 1 + ((1.5 * lag) / D) * (1 - u * u);
}
// When the drawn ball is `e` seconds along its arc.
export function shownAt(e, T, lag) {
  if (!(lag > 0)) return e;
  const D = regainOf(T, lag);
  if (e >= lag + D) return e;
  let a = 0, b = D;
  for (let i = 0; i < 24; i++) { const m = (a + b) / 2; if (flownAt(lag + m, T, lag) < e) a = m; else b = m; }
  return lag + (a + b) / 2;
}

// How long after its own time a touch in the lane is shown.
export function waitOf(s, k, b = s.ball) {
  if (Number.isFinite(k.wait)) return k.wait;
  if (!k.lane || !hasArc(b) || !keepsTime(s)) return 0;
  const e = k.t - b.releaseT;
  return e > 0 ? Math.max(0, shownAt(e, b.T, lagOf(s, b)) - e) : 0;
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

// A drawn path ({ T, lag, span, arcTime, at, vel }) on that clock. What
// it was off the arc by stays as it was.
export function timedPath(path, arc) {
  const T = arc.T, lag = path.lag || 0;
  if (!(lag > 0) || path.timed) return path;
  const arcTime = (t) => flownAt(t, T, lag);
  return {
    ...path, timed: true, arcTime,
    at(t) {
      const p = path.at(t), was = path.arcTime(t), now = arcTime(t);
      if (Math.abs(now - was) < 1e-9) return p;
      const a = arc.at(was), b = arc.at(now);
      return [p[0] + b[0] - a[0], p[1] + b[1] - a[1], p[2] + b[2] - a[2]];
    },
    vel(t) {
      const v = path.vel(t), was = path.arcTime(t), now = arcTime(t), k = paceAt(t, T, lag), k0 = T / Math.max(1e-6, T - lag);
      const a = arc.vel(was), b = arc.vel(now);
      return [v[0] + b[0] * k - a[0] * k0, v[1] + b[1] * k - a[1] * k0, v[2] + b[2] * k - a[2] * k0];
    },
  };
}
