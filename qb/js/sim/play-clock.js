import { fitFake, fakeLegs, fakeDropAt, fakeRoll } from "./play-action.js";
import { clamp, lerp } from "./geom.js";
import { hypot } from "./math.js";
import { createRng } from "./rng.js";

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
const TIMED = {
  gun1: { setDepth: 6.6, setTime: 1.55, hitches: 1, beat: 0.42, steps: 1 },
  gun3: { setDepth: 7.7, setTime: 1.95, hitches: 2, beat: 0.45, steps: 3 },
  gun5: { setDepth: 8.4, setTime: 2.2, hitches: 2, beat: 0.45, steps: 5 },
  uc3: { setDepth: 5.0, setTime: 1.6, hitches: 1, beat: 0.42, steps: 3 },
  uc5: { setDepth: 6.8, setTime: 2.05, hitches: 2, beat: 0.45, steps: 5 },
  uc7: { setDepth: 8.2, setTime: 2.35, hitches: 2, beat: 0.45, steps: 7 },
  zoneRead: { setDepth: 5.0, setTime: 0.7, mesh: 1.1, steps: 1 },
  rpo: { setDepth: 5.4, setTime: 0.8, mesh: 1.0, steps: 1 },
  shovel: { setDepth: 5.4, setTime: 0.75, mesh: 1.1, shovel: 1.25, steps: 1 },
  screenDrift: { setDepth: 8.5, setTime: 1.8, steps: 3 },
  paBoot: { setDepth: 9.5, setTime: 2.6, fake: 1.2, hitches: 1, beat: 0.55, steps: 7, gun: { setDepth: 7.5, setTime: 2.5, fake: 1.1, steps: 5 } },
  paShot: { setDepth: 8.8, setTime: 2.45, fake: 1.2, steps: 7, gun: { setDepth: 7.3, setTime: 2.35, fake: 1.05, steps: 3 } },
  paQuick: { setDepth: 7.7, setTime: 2.2, fake: 1.1, hitches: 1, steps: 5, gun: { setDepth: 6.7, setTime: 2.1, fake: 0.95, steps: 3 } },
  paLong: { setDepth: 8.9, setTime: 2.6, fake: 1.25, steps: 7, gun: { setDepth: 7.6, setTime: 2.5, fake: 1.15, steps: 3 } },
  handoff: { setDepth: 4.4, setTime: 0.8, mesh: 1.1, steps: 1, center: { setDepth: 5.2, setTime: 1.15, mesh: 1.4 } },
};

const kindOf = (qb) => (SNAP[qb] ? qb : "gun");

// Plays whose rules were built on the earlier legs and clock, and keep them.
const EARLIER = new Set(["zoneRead", "rpo", "shovel", "screenDrift"]);
export const onNewClock = (key, play) => !EARLIER.has(key) && !(play && play.family === "screen");

// The drop the engine plays for `key` (whose older entry is `base`).
export function timedDrop(key, base, qb, play = null) {
  const t = TIMED[key];
  if (!t || !base || !onNewClock(key, play)) return base;
  const { gun, center, ...all } = t;
  const own = (qb === "center" ? center : gun) || null;
  const d = fitFake(key, { ...base, ...all, ...own }, play, qb);
  d.was = base.setTime;
  return d;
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
  }
  state.dropPlan = { legs, x: a.x, y: a.y };
  const style = dropStyle(d, kind, mesh, rng);
  state.clock = {
    snap: S.flight,
    dropStart: start,
    dropEnd: d.setTime,
    release: S.release,
    kind,
    style,
    steps: d.steps || 3,
    shift: d.was !== undefined ? Math.max(0, d.setTime - d.was) : SHIFT,
  };
  state.hitches = [];
  state.dropPath = samplePath(state);
  return state.clock;
}

// Share of drops taken with crossovers. Under center most longer drops and
// nearly every fake cross over; from the gun only drops of five steps or more.
export const STYLE = { center: 0.8, centerShort: 0.4, centerFake: 0.9, gun: 0.4, gunFrom: 5 };

function dropStyle(d, kind, mesh, rng) {
  if (mesh) return "mesh";
  if (d.boot) return "roll";
  const steps = d.steps || 3;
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
  state.drop = { ...d, varied: true, setDepth: d.setDepth + rng.range(-0.3, 0.3), setTime: d.setTime + rng.range(-0.08, 0.08) };
}

// Where the planned drop has the quarterback at time t.
export function dropAt(state, t, out = { x: 0, y: 0 }) {
  const P = state.dropPlan;
  if (P.legs[0].curve) return fakeDropAt(state, t, out);
  let L = P.legs[0];
  for (let i = 1; i < P.legs.length; i++) if (t > P.legs[i].t0) L = P.legs[i];
  const u = clamp((t - L.t0) / Math.max(0.05, L.t1 - L.t0), 0, 1);
  const s = along(u, L.hold);
  // A boot gains its depth before its width.
  const sx = L.lead ? s * s : s;
  const sy = L.lead ? 1 - (1 - s) * (1 - s) : s;
  out.x = L.x0 + (L.x1 - L.x0) * sx;
  out.y = L.y0 + (L.y1 - L.y0) * sy;
  return out;
}

const AT = { x: 0, y: 0 };
const DROP_TOP = 8; // yd/s, the most a drop ever asks of him
// One step of the planned drop for body `p`, whose next position is at t + dt.
export function dropStep(state, p, t, dt) {
  dropAt(state, t + dt, AT);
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

// ---------------------------------------------------------------- hitches

// Small steps in the pocket while he holds the ball: a hitch up on each beat,
// and now and then a slide. They keep his platform set.
const HITCH_T = 0.6;
const HITCH_LEN = 0.34;
const HITCH_MOST = 1.2; // yards up from his set point, in all

export function pocketStep(state, qb, dt) {
  const d = state.drop;
  if (d.boot || d.run || d.option || d.rpo || !state.setPoint || state.dropKey === "screenDrift") return false;
  const t = state.t;
  let h = state.hitch;
  if (h && t >= h.t1) h = state.hitch = null;
  if (!h) {
    if (state.throwQueue || hypot(qb.vx, qb.vy) > 0.5) return false;
    const beat = d.beat || 0.45;
    const k = Math.floor((t - d.setTime - 0.1) / (beat * 1.5));
    if (k < 0 || k <= (state.hitchN ?? -1)) return false;
    state.hitchN = k;
    const rng = createRng(`${state.setup.seed ?? 1}:hitch:${k}`);
    const up = qb.y - state.setPoint.y;
    const len = HITCH_LEN * rng.range(0.7, 1.3);
    const slide = up > HITCH_MOST - 0.2 || rng.chance(0.3);
    const off = qb.x - state.setPoint.x;
    const side = Math.abs(off) > 0.3 ? -Math.sign(off) : rng.chance(0.5) ? 1 : -1;
    h = slide ? { t0: t, t1: t + HITCH_T, dx: side * len, dy: 0.05, kind: "slide" } : { t0: t, t1: t + HITCH_T, dx: rng.range(-0.1, 0.1), dy: len, kind: "hitch" };
    state.hitch = h;
    state.hitches.push(h);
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
