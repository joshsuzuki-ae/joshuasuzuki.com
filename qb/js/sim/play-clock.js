import { fitFake, fakeLegs, fakeDropAt, fakeRoll } from "./play-action.js";
import { carried } from "./backfield-room.js";
import { stepRoom } from "./backfield-keep.js";
import { clamp, lerp } from "./geom.js";
import { hypot } from "./math.js";
import { createRng } from "./rng.js";
import { FIELD_WIDTH } from "./field.js";
import { ROUTES, SIDELINE_OUTLET, buildRoutePath } from "./routes.js";
import { runsRoute, planRoute } from "./route-run.js";
import { screensOnClock, screenDrop } from "./screen-play.js";

// The clock of a play, timed to measured football: the snap's flight, when
// the quarterback starts back, how deep and how fast he drops, and when he
// can first throw. offense.js keeps the older table (DROPS) for the
// Playbook's own runner; the engine plays this one.

// Seconds the snap is in the air, when the quarterback starts back, and the
// first moment he can throw.
export const SNAP = {
  gun: { flight: 0.45, start: 0.42, release: 0.65 },
  pistol: { flight: 0.35, start: 0.34, release: 0.6 },
  center: { flight: 0.1, start: 0.12, release: 0.75 },
};

// The least time from the press to the release.
export const WINDUP = 0.15;
// How much later routes run than they did, for fixed moments elsewhere.
export const SHIFT = 0.5;

// Overrides of DROPS. `gun` and `center` override further by alignment.
// Straight drops are sized to the foot plants counted on tape: about 1, 1.5
// and 3.2 yards from the gun, 3, 5.4 and 6.8 from under center, at 3.65
// plants a second. `go` shifts the start, `wide` and `long` are the spread
// in yards and seconds either way, and `most` the most hitches it takes.
export const TIMED = {
  gun1: { setDepth: 6.1, setTime: 1.55, hitches: 1, beat: 0.42, steps: 1, go: 0, wide: 0.2, long: 0.08, most: 1 },
  gun3: { setDepth: 6.55, setTime: 1.8, hitches: 2, beat: 0.45, steps: 3, go: 0.02, wide: 0.3, long: 0.1, most: 3 },
  gun5: { setDepth: 8.2, setTime: 2.22, hitches: 3, beat: 0.45, steps: 5, go: -0.04, wide: 0.6, long: 0.14, most: 3 },
  uc3: { setDepth: 3.9, setTime: 1.52, hitches: 1, beat: 0.45, steps: 3, go: 0.02, wide: 0.2, long: 0.05, most: 2 },
  uc5: { setDepth: 6.35, setTime: 2.08, hitches: 2, beat: 0.45, steps: 5, go: 0, wide: 0.35, long: 0.1, most: 3 },
  uc7: { setDepth: 7.7, setTime: 2.5, hitches: 3, beat: 0.45, steps: 7, go: 0, wide: 0.4, long: 0.1, most: 3 },
  zoneRead: { setDepth: 5.1, setTime: 0.7, mesh: 1.1, steps: 1, center: { setDepth: 4.0, setTime: 0.9, steps: 3 } },
  // `ride`: when a throw pressed before the mesh leaves.
  rpo: { setDepth: 5.2, setTime: 0.75, mesh: 0.95, ride: 1.2, steps: 1, center: { setDepth: 4.0, setTime: 0.85, steps: 3 } },
  shovel: { setDepth: 5.2, setTime: 0.75, mesh: 0.95, shovel: 1.1, steps: 1, center: { setDepth: 4.0, setTime: 0.85, steps: 3 } },
  screenDrift: { setDepth: 8.5, setTime: 1.8, steps: 3 },
  paBoot: { setDepth: 9.5, setTime: 2.6, fake: 1.2, hitches: 1, beat: 0.55, steps: 7, gun: { setDepth: 7.5, setTime: 2.5, fake: 1.1, steps: 5 } },
  paShot: { setDepth: 8.8, setTime: 2.45, fake: 1.3, steps: 7, gun: { setDepth: 7.3, setTime: 2.35, fake: 1.05, steps: 3 } },
  paQuick: { setDepth: 7.7, setTime: 2.2, fake: 1.1, hitches: 1, steps: 5, gun: { setDepth: 6.7, setTime: 2.1, fake: 0.95, steps: 3 } },
  paLong: { setDepth: 8.9, setTime: 2.6, fake: 1.3, steps: 7, gun: { setDepth: 7.6, setTime: 2.5, fake: 1.15, steps: 3 } },
  handoff: { setDepth: 5.1, setTime: 1.13, mesh: 1.13, steps: 1, center: { setDepth: 4.9, setTime: 1.4, mesh: 1.4 } },
};

const kindOf = (qb) => (SNAP[qb] ? qb : "gun");

// How a straight drop is run and counted.
export const DROP = {
  rise: 0.26, // share of the drop spent building speed
  fall: 0.3,  // and settling out of it
  loose: 0.05, // seconds of spread that don't follow the depth
  cadence: 3.65, // foot plants a second
  first: { gun: 0.42, center: 0.5 }, // seconds from the start to the first plant
  settle: 0.3, // seconds from the last plant to standing still
  keep: 0.9, // how far off the called count may be and still stand
  stride: { gun: 0.62, center: 1.05 }, // yards a step
  set: 0.25, // seconds before the top that his feet are set to throw
};

// Concepts whose routes now break later than their called drop allows.
export const REFIT = {
  smash: { gun3: "gun5" },
  texas: { gun3: "gun5" },
};

// Whether a play called with `key` takes the fitted straight drop. Screens
// called with one keep the path and spread their own timing was built on.
const fits = (key, play) => onNewClock(key, play) && !(play && play.family === "screen");

// The drop the engine plays for a concept called with `key`.
export function refitDrop(concept, key, play = null) {
  if (!fits(key, play)) return key;
  const m = REFIT[concept];
  return (m && m[key]) || key;
}

// The same for a custom play that names no drop: by the route read first.
export function fitDrop(key, play) {
  if (!play || play.drop || play.family === "quick" || !fits(key, play) || !play.routes) return key;
  const order = Array.isArray(play.reads) && play.reads.length ? play.reads : Object.keys(play.routes);
  const R = ROUTES[play.routes[order[0]]];
  if (!R || R.quick || R.check || (R.depth !== "mid" && R.depth !== "deep")) return key;
  return key === "gun3" ? "gun5" : key;
}

// Plays whose rules were built on the earlier legs and clock, and keep them.
const EARLIER = new Set();
export const onNewClock = (key, play) => !EARLIER.has(key) && (screensOnClock() || (key !== "screenDrift" && !(play && play.family === "screen")));

// The drop the engine plays for `key` (whose older entry is `base`).
export function timedDrop(key, base, qb, play = null) {
  const t = TIMED[key];
  if (!t || !base || !onNewClock(key, play)) return base;
  const { gun, center, ...all } = t;
  const own = (qb === "center" ? center : gun) || null;
  const d = fitFake(key, { ...base, ...all, ...own }, play, qb);
  d.was = base.setTime;
  if (t.wide !== undefined && fits(key, play)) d.straight = true;
  return screenDrop(key, d, play);
}

export const firstRelease = (qb) => SNAP[kindOf(qb)].release;

// ---------------------------------------------------------------- the path

// Share of a leg covered at share `u` of its time: a quick start, an even
// middle and a softer finish. `hold` is the share of speed kept at the end.
const RISE = 0.22;
const FALL = 0.3;
function along(u, hold = 0) {
  if (u <= 0) return 0;
  if (u >= 1) return 1;
  const area = 1 - RISE / 2 - (FALL / 2) * (1 - hold);
  let s;
  if (u < RISE) s = (u * u) / (2 * RISE);
  else if (u < 1 - FALL) s = u - RISE / 2;
  else {
    const w = u - (1 - FALL);
    s = u - RISE / 2 - ((1 - hold) * w * w) / (2 * FALL);
  }
  return s / area;
}

// The same for a straight drop: speed builds and bleeds off without a jolt.
const ramp = (w) => w * w * w * (1 - w / 2);
function eased(u, rise, fall) {
  if (u <= 0) return 0;
  if (u >= 1) return 1;
  const area = 1 - rise / 2 - fall / 2;
  let s;
  if (u < rise) s = rise * ramp(u / rise);
  else if (u < 1 - fall) s = u - rise / 2;
  else s = area - fall * ramp((1 - u) / fall);
  return s / area;
}

// Foot plants that fill a drop of `dist` yards over `time` seconds. The
// called count stands while it fits; otherwise the nearest odd count.
export function countSteps(called, kind, dist, time) {
  const k = kind === "center" ? "center" : "gun";
  const byTime = (time - DROP.first[k] - DROP.settle) * DROP.cadence + 1;
  const n = lerp(byTime, dist / DROP.stride[k], 0.25);
  if (called <= 2 && dist < 1.6) return called;
  if (called >= 3 && Math.abs(n - called) <= DROP.keep) return called;
  return clamp(2 * Math.round((n - 1) / 2) + 1, 3, 9);
}

// Sets state.clock, state.dropPlan and state.dropPath at the snap.
export function planDrop(state) {
  const d = state.drop;
  const kind = kindOf(state.formDef && state.formDef.qb);
  const S = SNAP[kind];
  const a = state.qbStart;
  const b = state.dropTarget;
  const rng = createRng(`${state.setup.seed ?? 1}:drop`);
  const mesh = !!(d.run || d.rpo || d.option);
  let start = S.start + (mesh ? 0 : rng.range(-0.05, 0.05));
  if (d.straight) start += d.go || 0;
  start = Math.min(start, d.setTime * 0.5);
  if (d.run) start = kind === "center" ? 0.1 : 0.3;
  const legs = [];
  const rb = state.byRole && state.byRole.rb;
  if (d.fake && fakeLegs(state, legs, kind, start)) {
    // Laid by play-action.js.
  } else if (d.fake) {
    const fx = rb ? lerp(a.x, rb.home.x, 0.6) : a.x;
    const back = kind === "center" ? Math.min(2.4, (a.y - b.y) * 0.32) : 0.3;
    const m = { x: fx, y: a.y - back };
    legs.push({ t0: start, t1: d.fake, x0: a.x, y0: a.y, x1: m.x, y1: m.y, hold: d.boot ? 0 : 0.5 });
    legs.push({ t0: d.fake, t1: d.setTime, x0: m.x, y0: m.y, x1: b.x, y1: b.y, hold: d.boot ? 0.6 : 0, lead: d.boot ? 1 : 0 });
  } else {
    legs.push({ t0: start, t1: d.setTime, x0: a.x, y0: a.y, x1: b.x, y1: b.y, hold: 0 });
    if (d.straight) Object.assign(legs[0], { rise: DROP.rise, fall: DROP.fall });
  }
  state.dropPlan = { legs, x: a.x, y: a.y };
  const steps = d.straight ? countSteps(d.steps, kind, hypot(b.x - a.x, b.y - a.y), d.setTime - start) : d.steps || 3;
  const style = dropStyle(d, kind, mesh, rng, steps);
  state.clock = {
    snap: S.flight,
    dropStart: start,
    dropEnd: d.setTime,
    release: S.release,
    kind,
    style,
    steps,
    shift: d.was !== undefined ? Math.max(0, d.setTime - d.was) : SHIFT,
  };
  if (d.straight) state.clock.setAt = d.setTime - DROP.set;
  state.hitches = [];
  state.hitch = null;
  state.feet = null;
  state.dropPath = samplePath(state);
  return state.clock;
}

// Share of drops taken with crossovers. Under center most longer drops and
// nearly every fake cross over; from the gun only drops of five steps or more.
export const STYLE = { center: 0.8, centerShort: 0.4, centerFake: 0.9, gun: 0.4, gunFrom: 5 };

function dropStyle(d, kind, mesh, rng, steps = d.steps || 3) {
  if (mesh) return "mesh";
  if (d.boot) return "roll";
  if (kind === "center") return rng.chance(d.fake ? STYLE.centerFake : steps >= 5 ? STYLE.center : STYLE.centerShort) ? "crossover" : "backpedal";
  return steps >= STYLE.gunFrom && rng.chance(STYLE.gun) ? "crossover" : "shuffle";
}

// The planned path every 0.1 s, with a sample exactly at the top of the drop.
function samplePath(state) {
  const d = state.drop;
  const top = d.setTime;
  const end = top + (d.boot ? 1.8 : 0);
  const at = (t) => {
    const p = dropAt(state, t);
    if (d.boot && t > top && !state.dropPlan.legs[0].curve) {
      p.x += state.bootSide * BOOT_ROLL * (t - top);
      p.y += 0.12 * BOOT_ROLL * (t - top);
    }
    return { t, x: p.x, y: p.y };
  };
  const path = [];
  let topped = false;
  for (let i = 0; i * 0.1 <= end + 1e-6; i++) {
    const t = i * 0.1;
    if (!topped && t > top - 1e-6) {
      path.push(at(top));
      topped = true;
      if (t < top + 1e-6) continue;
    }
    path.push(at(t));
  }
  if (!topped) path.push(at(top));
  return path;
}

// A little spread in how deep and how long this drop is.
export function varyDrop(state) {
  const d = state.drop;
  if (!d || d.was === undefined || d.varied || d.run || d.rpo || d.option || d.boot || state.dropKey === "screenDrift") return;
  const rng = createRng(`${state.setup.seed ?? 1}:vary`);
  if (d.straight) {
    // A deeper drop takes longer, so the pace of his feet holds.
    const u = rng.range(-1, 1) * 0.75 + rng.range(-1, 1) * 0.25;
    state.drop = { ...d, varied: true, setDepth: d.setDepth + u * d.wide, setTime: d.setTime + u * d.long + rng.range(-DROP.loose, DROP.loose) };
    return;
  }
  state.drop = { ...d, varied: true, setDepth: d.setDepth + rng.range(-0.3, 0.3), setTime: d.setTime + rng.range(-0.08, 0.08) };
}

// Where the planned drop has the quarterback at time t.
export function dropAt(state, t, out = { x: 0, y: 0 }) {
  const P = state.dropPlan;
  if (P.legs[0].curve) return fakeDropAt(state, t, out);
  let L = P.legs[0];
  for (let i = 1; i < P.legs.length; i++) if (t > P.legs[i].t0) L = P.legs[i];
  const u = clamp((t - L.t0) / Math.max(0.05, L.t1 - L.t0), 0, 1);
  const s = L.rise ? eased(u, L.rise, L.fall) : along(u, L.hold);
  // A boot gains its depth before its width.
  const sx = L.lead ? s * s : s;
  const sy = L.lead ? 1 - (1 - s) * (1 - s) : s;
  out.x = L.x0 + (L.x1 - L.x0) * sx;
  out.y = L.y0 + (L.y1 - L.y0) * sy;
  return out;
}

const AT = { x: 0, y: 0 };
const DROP_TOP = 8; // yd/s, the most a drop ever asks of him
// One step of the planned drop for body `p`, whose next position is at t:
// the clock has already advanced by dt.
export function dropStep(state, p, t, dt) {
  dropAt(state, t, AT);
  if (state.backfield && p === state.qb && carried(state, p, AT.x, AT.y, dt, dropAt, state, t, state.mesh && state.mesh.t > t ? state.mesh.t : Infinity)) return;
  let vx = (AT.x - p.x) / dt;
  let vy = (AT.y - p.y) / dt;
  const sp = hypot(vx, vy);
  if (sp > DROP_TOP) {
    vx *= DROP_TOP / sp;
    vy *= DROP_TOP / sp;
  }
  p.vx = vx;
  p.vy = vy;
  if (p.kin) {
    p.kin.want = Math.min(sp, DROP_TOP);
    p.kin.asked = true;
  }
}

// The roll after a boot's set point.
export const BOOT_ROLL = 3.2;
export function rollStep(state, p, dt) {
  if (state.dropPlan.legs[0].curve) return fakeRoll(state, p, dt);
  const l = hypot(1, 0.12);
  const wx = (state.bootSide / l) * BOOT_ROLL;
  const wy = (0.12 / l) * BOOT_ROLL;
  ease(p, wx, wy, 8, dt);
}

function ease(p, wx, wy, rate, dt) {
  let ex = wx - p.vx;
  let ey = wy - p.vy;
  const e = hypot(ex, ey);
  const lim = rate * dt;
  if (e > lim) {
    ex *= lim / e;
    ey *= lim / e;
  }
  p.vx += ex;
  p.vy += ey;
  if (p.kin) {
    p.kin.want = hypot(wx, wy);
    p.kin.asked = true;
  }
}

// ---------------------------------------------------------------- beats

// How the rhythm beats follow the routes of the called play.
export const RHYTHM = {
  // Seconds from a route's break to the release of an on-time throw.
  after: { speed: 0.25, square: 0.35, stop: -0.15 },
  afterOf: { slant: 0.5, shallow: 0.9, meshHigh: 0.9, meshLow: 0.9, deepCross: 0.8, curl: -0.2, comeback: -0.1, angle: 0.2, flat: 0.6, arrow: 0.4 },
  second: { angle: true, whip: true, outUp: true, sluggo: true, wheel: true }, // thrown off the second break
  // Routes that hold the last beat out and stretch the beats apart.
  late: { dig: true, daggerDig: true, basic: true, curl: true, comeback: true, angle: true, out: true },
  reads: 3, // reads that count toward holding it out
  hold: 0.15, // seconds the last beat is held past such a route's moment
  stretch: 0.52, // longest even gap between beats
  until: 3.9, // latest the stretch carries the last beat
  least: 0.36, // shortest gap once a beat leans to a route
  widest: 0.6, // and longest
  lean: 0.1, // most a beat leans toward a route's moment
  extra: 0.1, // how far past the last beat that asks for one more hitch
};

// The press that throws `key` on time, as the route is drawn: no coverage,
// no jam. Null for a route with no break to time.
function momentOf(state, r, key) {
  const def = ROUTES[key];
  if (!def || def.check || def.block || def.stalk || !def.pts.length) return null;
  const mod = r.routeMod || null;
  const side = mod && (mod.side === -1 || mod.side === 1) ? mod.side : Math.abs(r.x - state.ballX) < 0.6 && r.alignSide ? Math.sign(r.alignSide) : r.x < state.ballX ? -1 : 1;
  const route = mod ? buildRoutePath(key, side, r.x, state.los, mod) : buildRoutePath(key, side, r.x, state.los);
  route.idx = 0;
  route.side = side;
  if (!runsRoute(route) || route.pts.length < 2) return null;
  const g = { id: r.id, pos: r.pos, x: r.x, y: r.y, vx: 0, vy: 0, attrs: r.attrs, fatigue: r.fatigue, releaseDelay: 0, jetSnap: false, route };
  planRoute(state, g, { sits: false, edge: SIDELINE_OUTLET, covert: false, pressed: false });
  const list = (g.breaks || []).filter((q) => q.off == null);
  const b = (RHYTHM.second[key] && list[1]) || list.find((q) => !(Math.abs(q.turn) <= 0.4)) || list[0];
  if (!b) return null;
  const after = RHYTHM.afterOf[key] ?? RHYTHM.after[b.kind] ?? 0.2;
  return b.t + after - WINDUP;
}

// Sets state.beats and state.lastBeat for a straight drop. The first beat is
// the top of the drop. Later ones keep an even rhythm, stretched a little
// when a read breaks late, and each leans toward the route thrown nearest it.
export function planBeats(state) {
  const d = state.drop;
  if (!d.straight || !d.hitches) return;
  const R = RHYTHM;
  const moments = [];
  let late = -Infinity;
  (state.reads || []).forEach((rd, i) => {
    const r = state.byId[rd.id];
    if (!r || !r.attrs || r.jetSnap) return;
    // What he was told to run, whatever he runs.
    const key = r.busted ? (state.hotRoutes && state.hotRoutes[r.id]) || (state.routeMap && state.routeMap[r.role]) : r.routeKey;
    const m = momentOf(state, r, key);
    if (m === null) return;
    moments.push(m);
    if (i < R.reads && R.late[key]) late = Math.max(late, m);
  });
  const top = d.setTime;
  let n = d.hitches;
  let gap = d.beat;
  while (n < (d.most || n) && late + R.hold > top + n * gap + R.extra) n++;
  const want = Math.min(late + R.hold, R.until);
  if (want > top + n * gap) gap = Math.min(R.stretch, (want - top) / n);
  const beats = [top];
  for (let i = 1; i <= n; i++) {
    const even = top + i * gap;
    let near = null;
    for (const m of moments) if (Math.abs(m - even) < gap / 2 && (near === null || Math.abs(m - even) < Math.abs(near - even))) near = m;
    let lean = near === null ? 0 : clamp(near - even, -R.lean, R.lean);
    // The last beat never comes in on the top, or ahead of a late route.
    if (i === n && (n === 1 || want > even - 0.2)) lean = Math.max(lean, 0);
    beats.push(clamp(even + lean, beats[i - 1] + R.least, beats[i - 1] + R.widest));
  }
  state.beats = beats;
  state.lastBeat = beats[n];
  state.drop = { ...d, hitches: n, beat: (beats[n] - top) / n };
}

// ---------------------------------------------------------------- hitches

// Small steps in the pocket while he holds the ball: a hitch up on each beat,
// a climb when an edge rusher gets deep, and now and then a slide.
export const FEET = {
  hitch: 0.4, // yards a hitch gains
  hitchT: 0.45, // over this many seconds
  spread: 0.25, // share either way
  lead: 0.28, // seconds before a beat that its hitch starts
  first: 0.08, // least seconds from the top to the first move
  rest: 0.04, // least seconds between moves
  idle: 0.75, // seconds between moves past the last beat
  idleFor: 3, // seconds past the last beat that he keeps working
  slide: 0.2,  // share of moves that go sideways
  slideLen: 0.45,
  wide: 0.9, // most yards off his set point sideways
  most: 1.8, // most yards up from it
  climb: 1.1, // yards a climb gains
  climbT: 0.75,
  climbSide: 0.35, // and sideways, away from the edge that is deeper
  climbFrom: 1.5, // an edge this close to his depth calls for a climb
  climbLeast: 0.65, // a climb shorter than this is a hitch
  room: 2.0, // yards a climb keeps off a rusher ahead of him
  tight: 1.7, // and a hitch
  climbAfter: 0.3, // least seconds from the top to a climb
  lane: 1.8, // yards either side that count as ahead
  calm: 1.1, // most yd/s of a pocket step that the throw feels
  plant: 0.8, // most yd/s carried out of one into a steered move
};

// What the rush leaves him: room ahead, and how deep the deeper edge is.
function readRush(state, qb) {
  let ahead = Infinity;
  let edge = Infinity;
  let side = 0;
  for (const r of state.rushers || []) {
    const rs = r.rush;
    if (!rs || rs.phase === "dropped") continue;
    const dx = r.x - qb.x;
    const dy = r.y - qb.y;
    if (rs.edge && Math.abs(dx) > 1.5) {
      if (dy < edge) {
        edge = dy;
        side = dx < 0 ? -1 : 1;
      }
    } else if (dy > -0.5 && Math.abs(dx) < FEET.lane) ahead = Math.min(ahead, dy);
  }
  return { ahead, edge, side };
}

function nextMove(state, qb, t) {
  const F = FEET;
  const beats = state.beats || [state.drop.setTime];
  const f = state.feet || (state.feet = { n: 0, at: state.drop.setTime + F.first, climbed: false });
  if (t < f.at) return null;
  const k = f.n++;
  const idle = t >= beats[beats.length - 1] - F.lead - 0.2;
  // The next move leads into the next beat, then keeps an easy rhythm.
  let due = beats[beats.length - 1] + F.idle;
  for (let i = 1; i < beats.length; i++) {
    if (beats[i] - F.lead > t + 0.2) {
      due = beats[i] - F.lead;
      break;
    }
  }
  if (idle) due = t + F.idle;
  f.at = due;
  const rng = createRng(`${state.setup.seed ?? 1}:hitch:${k}`);
  const vary = 1 + rng.range(-F.spread, F.spread);
  const roll = rng.next();
  const sway = rng.range(-1, 1);
  const up = qb.y - state.setPoint.y;
  const off = qb.x - state.setPoint.x;
  const rush = readRush(state, qb);
  const room = Math.min(rush.ahead - F.room, F.most - up);
  // He keeps sliding one way until he runs out of room.
  const back = Math.abs(off) > F.wide * 0.5 ? -Math.sign(off) : Math.abs(off) > 0.15 ? Math.sign(off) : sway < 0 ? -1 : 1;
  if (!f.climbed && t >= state.drop.setTime + F.climbAfter && rush.edge < F.climbFrom && room >= F.climbLeast) {
    f.climbed = true;
    const len = Math.min(room, F.climb * (0.8 + 0.2 * vary));
    const T = F.climbT * clamp(0.4 + 0.6 * (len / F.climb), 0.8, 1.15) * (0.9 + 0.1 * vary);
    const dx = clamp(off - rush.side * F.climbSide * (0.6 + 0.4 * Math.abs(sway)), -F.wide, F.wide) - off;
    return { t0: t, t1: t + T, dx, dy: len, kind: "climb" };
  }
  const len = Math.min(F.hitch * vary, rush.ahead - F.tight, F.most - up);
  if (len < 0.2 || roll < F.slide) {
    const dx = clamp(off + back * F.slideLen * vary * (idle ? 0.7 : 1), -F.wide, F.wide) - off;
    return { t0: t, t1: t + F.hitchT * (idle ? 1.2 : 1), dx, dy: clamp(Math.min(rush.ahead - F.tight, F.most - up), 0, 0.12), kind: "slide" };
  }
  return { t0: t, t1: t + F.hitchT, dx: sway * 0.1, dy: len, kind: "hitch" };
}

export function pocketStep(state, qb, dt) {
  const d = state.drop;
  if (d.boot || d.run || d.option || d.rpo || !state.setPoint || state.dropKey === "screenDrift") return false;
  const t = state.t;
  let h = state.hitch;
  if (h && t >= h.t1 - 1e-6) h = state.hitch = null;
  if (!h) {
    // (`hitchN` far ahead holds his feet still, as it did.)
    if (state.hitchN > 1e6) return false;
    if (state.throwQueue || hypot(qb.vx, qb.vy) > 0.5 || t > (state.lastBeat ?? d.setTime) + FEET.idleFor) return false;
    h = nextMove(state, qb, t);
    if (!h) return false;
    state.feet.at = Math.max(state.feet.at, h.t1 + FEET.rest);
    if (state.backfield) {
      // Not into a body.
      const k = stepRoom(state, qb, h.dx, h.dy);
      if (k < 1) {
        if (hypot(h.dx, h.dy) * k < 0.15) return false;
        h.dx *= k;
        h.dy *= k;
      }
    }
    state.hitches.push({ ...h });
    state.hitch = h;
  }
  // A smooth bump whose area is the step's length.
  const u = clamp((t - h.t0 + dt / 2) / (h.t1 - h.t0), 0, 1);
  const v = (6 * u * (1 - u)) / (h.t1 - h.t0);
  qb.vx = h.dx * v;
  qb.vy = h.dy * v;
  if (qb.kin) {
    qb.kin.want = hypot(qb.vx, qb.vy);
    qb.kin.asked = true;
  }
  return true;
}

// The share of his speed that costs accuracy: a step in the pocket with his
// feet under him costs no more than an easy drift.
export function driftShare(state) {
  if (!state.hitch || state.platform !== "set") return 1;
  const sp = hypot(state.qb.vx, Math.max(0, state.qb.vy));
  return sp > FEET.calm ? FEET.calm / sp : 1;
}

// Steered out of a pocket step, he plants and pushes off as from his set
// stance: the step's pace must not cost him his first push.
export function leaveStep(state, qb) {
  if (!state.hitch) return;
  state.hitch = null;
  const sp = hypot(qb.vx, qb.vy);
  if (sp > FEET.plant) {
    qb.vx *= FEET.plant / sp;
    qb.vy *= FEET.plant / sp;
  }
}

// ---------------------------------------------------------------- splits

// A little spread in how wide receivers line up. Nobody crosses one of the
// widths at which the defense or the box count reads him differently.
export const SPLIT = { wide: 0.6, slot: 0.4, guard: 0.3, lines: [3, 4.5, 5, 5.8, 6, 8, 12, 14], edge: 4.5 };

// `align` is alignFormation's list for `form`; `key` and `play` the call.
export function spreadSplits(align, form, ballX, seed, key, play) {
  if (!key || !TIMED[key] || !fits(key, play) || (!TIMED[key].wide && !TIMED[key].fake) || !form || !form.skill) return align;
  const rng = createRng(`${seed ?? 1}:split`);
  for (const a of align) {
    const u = rng.range(-1, 1);
    const sk = form.skill.find((k) => k.role === a.role);
    const by = sk && (sk.align === "wide" || sk.align === "slot") ? SPLIT[sk.align] : 0;
    if (!by) continue;
    const off = Math.abs(a.x - ballX);
    let to = off + u * by;
    for (const L of SPLIT.lines) {
      if (off >= L) to = Math.max(to, Math.min(off, L + SPLIT.guard));
      else to = Math.min(to, Math.max(off, L - SPLIT.guard));
    }
    const x = ballX + Math.sign(a.x - ballX) * to;
    a.x = clamp(x, Math.min(a.x, SPLIT.edge), Math.max(a.x, FIELD_WIDTH - SPLIT.edge));
  }
  return align;
}
