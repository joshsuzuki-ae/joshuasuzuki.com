// Play action on the measured clock: how the quarterback carries the fake
// and drops or boots out of it, how the back sells the run through the mesh
// and goes on to his route or his block, and how linebackers bite.
//
// From tape: under center the quarterback keeps moving back through the fake
// at about 4 yd/s; from the gun he waits for the back and then adds about
// two yards. A boot gains its depth before its width. About half the
// linebackers bite, coming some 2.4 yards by 2.1 s and getting back slowly.
//
// State a picture may read:
//   s.playAction  { kind, side, rb, t, go, out, then, off, cross, qb, at }
//   d.ai.bite     { on, t0, peak, t1, x, y, depth }

import { clamp, lerp } from "./geom.js";
import { hypot, atan2, sin, cos } from "./math.js";
import { createRng } from "./rng.js";
import { FIELD_WIDTH, END_LINE_OWN } from "./field.js";
import { moveDir, brake, steer } from "./players.js";
import { runsRoute, planRoute, relayRoute, routeAhead, spaceRoutes } from "./route-run.js";
import { coverSteer } from "./cover-move.js";
import { shaped } from "./pocket.js";
import { planFakeCover, PACOVER } from "./play-action-cover.js";

export const PA = {
  // Shot plays hold the drop and the beats out, so verticals get deep and
  // digs have broken. `set` is seconds added to the drop (from the gun
  // `fitGun` scales it), `hitches` and `beat` the rhythm after it. `dig` is
  // for concepts that carry a dig, `shot` for the rest. A long fake with
  // only verticals to read keeps its own time.
  digs: { dig: true, daggerDig: true, basic: true },
  fitGun: 0.6,
  fit: {
    paShot: { shot: { set: 0.2, hitches: 2, beat: 0.45 } },
    paLong: { dig: { set: 0.05, hitches: 2, beat: 0.45 } },
    paQuick: { dig: { set: 0.15, hitches: 2, beat: 0.45 } },
  },
  // The drop.
  peak: { center: 4.6, gun: 2.3 }, // yd/s aimed for
  rise: 0.47, // share of the easing spent building speed
  slack: [0.3, 1], // least and most share of the drop spent easing
  lean: 0.45, // yards under center he opens toward the fake
  creep: 0.35, // yards from the gun he gives before the fake
  creepV: 1.0, // and his speed through it
  shade: 0.2, // yards from the gun he gives toward the back
  // Boots: [seconds, yd/s] and [seconds, degrees off straight back toward
  // the boot side], drawn for a fake at `fake` and a set point at `set`.
  boot: {
    center: {
      fake: 1.2, set: 2.6,
      v: [[0.1, 0], [0.5, 3.2], [0.9, 4.5], [1.5, 4.75], [2.2, 5.1], [3.0, 5.3], [3.6, 5.1], [4.4, 4.7]],
      h: [[0, -10], [0.4, -22], [1.0, -20], [1.35, -6], [1.7, 18], [2.1, 52], [2.5, 76], [2.9, 92], [3.4, 99]],
    },
    gun: {
      fake: 1.1, set: 2.5,
      v: [[0.45, 0], [1.0, 1.2], [1.5, 2.5], [2.0, 3.8], [2.5, 4.6], [3.2, 4.6], [4.3, 4.3]],
      h: [[0, -15], [0.9, -5], [1.3, 34], [1.7, 62], [2.2, 74], [2.7, 86], [3.2, 94]],
    },
  },
  roll: 1.8, // seconds the roll lasts past the set point
  rollEase: 10, // yd/s per second
  // The back.
  gap: 0.95, // yards between him and the quarterback at the mesh
  clear: 0.8, // and the least anywhere on the way
  window: 0.12, // seconds either side of the mesh the ball is out
  leave: [0.12, 0.55], // earliest and latest he would like to leave
  // By the way he comes through: yd/s at the mesh, degrees off straight up
  // toward the fake, seconds he carries on, share of his braking, and the
  // degrees he pulls up on.
  back: {
    center: { v: 3.8, deg: 36, carry: 0.05, stop: 1, bend: 25 },
    centerBoot: { v: 4.7, deg: 55, carry: 0.1, stop: 0.9, bend: 60 },
    cross: { v: 3.5, deg: 68, carry: 0.1, stop: 1, bend: 35 },
    same: { v: 2.8, deg: -15, carry: 0.2, stop: 1, bend: 10 },
    crossBoot: { v: 4.2, deg: 78, carry: 0.1, stop: 0.9, bend: 55 },
    sameBoot: { v: 3.0, deg: 5, carry: 0.12, stop: 0.9, bend: 45 },
  },
  sameAt: 40, // degrees off straight ahead of him a back on the fake's side passes
  cross: 0.8, // share of gun fakes that cross in front of him
  maxV: 5.6,
  into: 0.1, // seconds past the mesh before a route takes over
  intoMost: 0.5,
  intoV: 5, // yd/s he drives out of the fake into his route
  drive: 1.1, // share of his push a back uses who carries on upfield
  driveInto: 0.05, // and seconds past the mesh before his route takes over
  sweepDeg: 42, // degrees off straight up he carries a wheel through the mesh
  // The wheel he carries out of the fake. Tracked wheels top out near 8 yd/s.
  wheel: {
    pace: 0.77, // share of his top speed out of the turn
    grow: 0.03, // and what he adds up the field
    vary: 0.02, // either way
    burst: 14, // yards into the route before he adds it
    push: 0.25, // share over his pace whose sprint curve he leaves on
    wide: 7.2, // yards from the ball he turns up at
    up: 2.5, // yards past the line that turn is laid at
    drift: 0.1, // yards wider for each yard up the field
    edge: 4, // yards inside the sideline he stays
    // From beside the quarterback he steps in and comes out upfield.
    gunAt: 40, // degrees off straight ahead of the quarterback they meet at
    gunDeg: 20, // degrees off straight up he bends toward through the mesh
    gunV: 3.4, // and his speed
    gunFor: 0.35, // seconds he bends out before the route has him
  },
  pickUp: 3.2, // yards from his rusher at which a blocker leaves the fake
  helpAt: 2.6, // and from a free rusher
  // A spare back after the fake holds in the hole behind the line.
  hole: {
    behind: 1.15, // yards behind the linemen in front of him
    lane: 1.5, // yards either side of him that count
    off: 1.3, // yards to the side of the quarterback he keeps
    front: 1.4, // and in front of him
    drift: 0.5, // yards more he carries on toward the fake on a boot
    v: 4.2, // yd/s
    ease: 12,
    chip: 3.5, // yards from which he goes to chip a free rusher
    bump: 1.2, // yards from a lineman half a second on at which he stops pulling up
  },
  // The end left alone on a boot.
  chaseFor: 0.35, // seconds past the fake a biting end chases it
  chaseWide: 3.0,
  chaseDeep: 1.2,
  chaseV: 0.8,
  containWide: 8, // yards out the boot side a contain end works to
  containShort: 4.5, // yards short of the roll's depth he gets to
  containGo: 0.35, // seconds before the set point he comes
  containGun: 0.15, // and from the gun
  containVary: 0.1, // seconds either way
  containNear: 3.5,
  containLead: 0.6, // seconds of the roll he leads
  containV: 0.92,
  // Linebackers: the chance one bites, yards forward and sideways, and
  // seconds after the fake he is deepest (`readFor` as below).
  bite: {
    center: { p: 0.52, depth: 2.3, flow: 1.9, peak: 0.78 },
    gun: { p: 0.51, depth: 2.3, flow: 2.0, peak: 1.1, readFor: 0.6 },
    centerBoot: { p: 0.73, depth: 2.05, flow: 3.1, peak: 0.7 },
    gunBoot: { p: 0.5, depth: 2.2, flow: 2.4, peak: 0.95, readFor: 0.4 },
    cred: 0.7, // change in the chance per unit of run credibility off 0.6
    man: 0.6, // share of the chance for a man on a releasing receiver
    manHold: 0.45, // and seconds sooner he lets go
    wide: 9, // yards off the ball past which he doesn't bite
    on: 0.35, // seconds after the snap he starts forward
    vary: 0.5, // seconds either way
    hold: 0.1,
    back: 0.35, // seconds he pedals out of it before coverage has him
    backV: 2.4,
    floor: 1.2, // yards past the line he never comes inside
    read: [0.1, 0.6], // yards of the read step of one who doesn't bite
    readFor: 0.1, // seconds past the fake he reads
    spread: 1.4,
    trick: 3.2, // yards on run action
    trickHold: 0.2,
    square: 0.6, // seconds after a bite his hips stay square
    early: 0.5, // share of the fake's hold on the reads of one who didn't bite
    late: 1.25, // and of one who did
  },
  // His eyes on a back still coming out of the backfield wait out in front.
  eyes: {
    ahead: 6, // yards in front of him they wait
    share: 0.5, // share of the way across to where the back is going
    ease: 0.6, // seconds before the set point over which they come onto him
    lead: 0.8, // seconds down the back's route they look
  },
  cover: PACOVER, // how coverage plays the two-man shot and the long-fake dig
};

const H = 1 / 60;
const DEG = Math.PI / 180;
const sm = (u) => (u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u));
const r3 = (v) => Math.round(v * 1000) / 1000;
const seedOf = (state) => (state.setup && state.setup.seed) ?? 1;

// ---------------------------------------------------------------- the call

// Holds a play-action drop and its beats out for the routes in the called play.
export function fitFake(key, d, play, qb) {
  const row = PA.fit[key];
  if (!row || !d.fake || !play || !play.routes || typeof play.routes !== "object") return d;
  let what = "shot";
  for (const role in play.routes) if (PA.digs[play.routes[role]] === true) what = "dig";
  if (!row[what]) what = "shot";
  const f = row[what];
  if (!f) return d;
  d.setTime = r3(d.setTime + f.set * (qb === "center" ? 1 : PA.fitGun));
  d.hitches = Math.max(d.hitches || 0, f.hitches);
  d.beat = f.beat;
  d.fit = what;
  return d;
}

// ---------------------------------------------------------------- curves

// A path sampled every tick from the snap.
function curveAt(c, t, out) {
  const n = c.xs.length - 1;
  const f = clamp(t / H, 0, n);
  const i = Math.min(n - 1, Math.floor(f));
  if (n < 1) {
    out.x = c.xs[0];
    out.y = c.ys[0];
    return out;
  }
  const u = f - i;
  out.x = c.xs[i] + (c.xs[i + 1] - c.xs[i]) * u;
  out.y = c.ys[i] + (c.ys[i + 1] - c.ys[i]) * u;
  return out;
}

const A = { x: 0, y: 0 };
const B = { x: 0, y: 0 };
function curveVel(c, t, out) {
  curveAt(c, t - H, A);
  curveAt(c, t + H, B);
  out.x = (B.x - A.x) / (2 * H);
  out.y = (B.y - A.y) / (2 * H);
  return out;
}

export const fakeDropAt = (state, t, out) => curveAt(state.dropPlan.legs[0].curve, t, out);

// Speeds over n ticks that cover D yards from v0 to v1, easing in over
// `rise` and out over `fall` (shares of the time).
function stretch(n, D, v0, v1, rise, fall) {
  const base = new Array(n);
  const w = new Array(n);
  let sb = 0;
  let sw = 0;
  for (let i = 0; i < n; i++) {
    const u = (i + 0.5) / n;
    const a = rise > 0 ? sm(u / rise) : 1;
    const b = fall > 0 ? sm((u - (1 - fall)) / fall) : 0;
    base[i] = v0 * (1 - a) + v1 * b;
    w[i] = a - b;
    sb += base[i];
    sw += w[i];
  }
  const P = sw > 1e-6 ? (D / H - sb) / sw : 0;
  return base.map((v, i) => v + P * w[i]);
}

// The easing that brings the top speed of a stretch near `peak`.
function easing(T, D, peak, v0 = 0) {
  const fill = D / Math.max(0.1, T) / peak;
  const slack = clamp(2 * (1 - fill), PA.slack[0], PA.slack[1]);
  const rise = slack * (v0 > 0 ? PA.rise * 0.9 : PA.rise);
  return [rise, slack - rise];
}

function knot(K, t) {
  if (t <= K[0][0]) return K[0][1];
  for (let i = 1; i < K.length; i++) {
    if (t <= K[i][0]) return lerp(K[i - 1][1], K[i][1], (t - K[i - 1][0]) / (K[i][0] - K[i - 1][0]));
  }
  return K[K.length - 1][1];
}

// ---------------------------------------------------------------- the drop

function backOf(state) {
  const rb = state.byRole && state.byRole.rb;
  if (!rb || !rb.route || rb.jetSnap || rb.screenBlock || rb.route.legal) return null;
  if (state.los - rb.y < 3 || Math.abs(rb.x - state.qbStart.x) > 3.5) return null;
  if (rb.status === "blocking") return rb.block ? rb : null;
  return runsRoute(rb.route) && (rb.status === "route" || rb.status === "check") ? rb : null;
}

// The side a back's route leaves to.
function routeSide(rb) {
  for (const w of rb.route.pts) if (!w.window && Math.abs(w.x - rb.x) > 0.2) return Math.sign(w.x - rb.x);
  return Math.sign(rb.route.side || rb.alignSide || 1);
}

// Which way the run is faked. Under center it is the side the picture has
// always shown the back passing on; a boot fakes away from where it goes.
function fakeSide(state, rb, beside, boot, rng) {
  const pick = rng.next();
  if (boot) return -boot;
  if (!rb) return Math.sign(state.dir || 1);
  const home = rb.home || rb;
  const off = home.x - state.dropTarget.x;
  const man = rb.block && rb.block.rusherId ? state.byId[rb.block.rusherId] : null;
  if (beside) {
    const hs = Math.sign(off) || 1;
    if (!rb.block) return routeSide(rb);
    if (man && Math.abs(man.x - state.qbStart.x) > 1) return Math.sign(man.x - state.qbStart.x);
    return pick < PA.cross ? -hs : hs;
  }
  let aim = Math.abs(off) > 0.5 ? off : 0;
  if (!aim && rb.block) {
    let blitz = 0;
    for (const d of state.defense) {
      if (!d.rush) continue;
      if (d.id === rb.block.rusherId) {
        aim = d.rush.side || 0;
        break;
      }
      if (d.pos !== "DL" && d.pos !== "EDGE") blitz += d.rush.side || 0;
    }
    aim = aim || blitz;
  }
  if (!aim) for (const w of rb.route.pts) if (!w.window && Math.abs(w.x - home.x) > 0.2) { aim = w.x - home.x; break; }
  return Math.sign(aim || rb.route.side || rb.alignSide || 1);
}

function bootCurve(state, K, boot, a) {
  const d = state.drop;
  const end = d.setTime + PA.roll + 0.2;
  const n = Math.ceil(end / H);
  const k0 = K.fake / d.fake;
  const k1 = (K.set - K.fake) / Math.max(0.3, d.setTime - d.fake);
  // Room to the sideline and the end line.
  const room = boot > 0 ? FIELD_WIDTH - a.x : a.x;
  const wide = clamp((room - 2) / 12, 0.5, 1);
  const deep = clamp((a.y - END_LINE_OWN - 1) / 9.5, 0.4, 1);
  const xs = [a.x];
  const ys = [a.y];
  let x = a.x;
  let y = a.y;
  let h = K.h[0][1];
  let v = 0;
  for (let i = 0; i < n; i++) {
    const t = (i + 0.5) * H;
    let r;
    let k;
    if (t < d.fake) {
      r = t * k0;
      k = k0;
    } else if (t < d.setTime) {
      r = K.fake + (t - d.fake) * k1;
      k = k1;
    } else {
      r = K.set + (t - d.setTime);
      k = 1;
    }
    h += (knot(K.h, r) - h) * 0.12;
    v += (knot(K.v, r) * clamp(k, 0.85, 1.1) - v) * 0.25;
    x += boot * sin(h * DEG) * v * H * wide;
    y -= cos(h * DEG) * v * H * deep;
    xs.push(x);
    ys.push(y);
  }
  return { xs, ys };
}

function dropCurve(state, kind, start, side, a, b, shade) {
  const d = state.drop;
  const i0 = Math.max(1, Math.round(start / H));
  const i1 = Math.max(i0 + 6, Math.round(d.fake / H));
  const i2 = Math.max(i1 + 12, Math.round(d.setTime / H));
  const D = a.y - b.y;
  let from = i0;
  let vs;
  if (kind === "center") {
    const n = i2 - i0;
    const [rise, fall] = easing(n * H, D, PA.peak.center);
    vs = stretch(n, D, 0, 0, rise, fall);
  } else {
    // He waits on the back, giving a little ground into the mesh.
    const c = Math.min(PA.creep, D * 0.25);
    const n1 = clamp(Math.round((2 * c) / PA.creepV / H), 6, i1 - i0);
    from = i1 - n1;
    const vf = (2 * c) / (n1 * H);
    const pre = [];
    for (let i = 0; i < n1; i++) pre.push(vf * sm((i + 0.5) / n1));
    const n2 = i2 - i1;
    const [rise, fall] = easing(n2 * H, D - c, Math.max(PA.peak.gun, vf + 0.3), vf);
    vs = pre.concat(stretch(n2, D - c, vf, 0, rise, fall));
  }
  const xs = [];
  const ys = [];
  let y = a.y;
  const lat = kind === "center" ? side * PA.lean : shade;
  for (let i = 0; i <= i2; i++) {
    if (i > from) y -= vs[i - from - 1] * H;
    const t = i * H;
    const open = sm((t - start) / Math.max(0.2, d.fake + 0.15 - start));
    const home = sm((t - d.fake - 0.15) / Math.max(0.3, d.setTime - d.fake - 0.15));
    xs.push(lerp(a.x, b.x, sm((t - start) / (d.setTime - start))) + lat * open * (1 - home));
    ys.push(i === i2 ? b.y : y);
  }
  return { xs, ys };
}

// Fills `legs` for a play-action drop. False leaves the earlier legs.
export function fakeLegs(state, legs, kind, start) {
  const d = state.drop;
  state.playAction = null;
  if (d.was === undefined || !d.fake || d.setTime - d.fake < 0.4) return false;
  const a = state.qbStart;
  const b = state.dropTarget;
  const boot = d.boot ? Math.sign(state.bootSide || 0) : 0;
  if (d.boot && !boot) return false;
  if (!boot && a.y - b.y < 0.6) return false;
  const rng = createRng(`${seedOf(state)}:fake`);
  const rb = backOf(state);
  const beside = !!rb && a.y - rb.y < 1.5 && Math.abs(rb.x - a.x) > 0.6;
  const side = fakeSide(state, rb, beside, boot, rng);
  const k = kind === "center" ? "center" : "gun";
  const shade = beside ? Math.sign(rb.x - a.x) * PA.shade : side * PA.shade;
  const curve = boot ? bootCurve(state, PA.boot[k], boot, a) : dropCurve(state, k, start, side, a, b, shade);
  const m = curveAt(curve, d.fake, { x: 0, y: 0 });
  const e = curveAt(curve, d.setTime, { x: 0, y: 0 });
  legs.push({ t0: start, t1: d.fake, x0: a.x, y0: a.y, x1: m.x, y1: m.y, hold: 0.5, curve });
  legs.push({ t0: d.fake, t1: d.setTime, x0: m.x, y0: m.y, x1: e.x, y1: e.y, hold: boot ? 1 : 0 });
  state.playAction = {
    kind: boot ? "boot" : "drop", side, rb: rb ? rb.id : null, t: d.fake, go: null, out: null, then: null, off: null,
    cross: beside && Math.sign(rb.x - a.x) !== side, qb: { x: r3(m.x), y: r3(m.y) }, at: null,
  };
  if (boot) state.playAction.come = r3(d.setTime - (k === "center" ? PA.containGo : PA.containGun) + rng.range(-1, 1) * PA.containVary);
  return true;
}

const W = { x: 0, y: 0 };
// One tick of the roll after a boot's set point. He keeps its pace and
// heading wherever he is, so a step laid over it stays.
export function fakeRoll(state, p, dt) {
  const c = state.dropPlan.legs[0].curve;
  const t = state.t;
  curveAt(c, t - dt, A);
  curveAt(c, t, B);
  const wx = (B.x - A.x) / dt;
  const wy = (B.y - A.y) / dt;
  let ex = wx - p.vx;
  let ey = wy - p.vy;
  const e = hypot(ex, ey);
  const lim = PA.rollEase * dt;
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

// ---------------------------------------------------------------- the back

// Holds the faking back's route until his fake is laid, within one call of
// planBodies. True when held.
export function holdFakeRoute(state, r, o) {
  const F = state.playAction;
  if (!F || F.rb !== r.id) return false;
  F.held = o;
  return true;
}

// Share of his mesh speed at share u of the way in. `q` runs from -1 (a
// late build) through 0 (an even one) to 1 (up to speed early).
function build(u, q) {
  if (q >= 0) return sm(u / (1 - 0.6 * q));
  const s = sm(u);
  return lerp(s, s * s * u, -q);
}
const meanOf = (q) => {
  let m = 0;
  for (let i = 0; i < 40; i++) m += build((i + 0.5) / 40, q);
  return m / 40;
};
const MEANS = [];
for (let i = -10; i <= 10; i++) MEANS.push(meanOf(i / 10));

// A cubic from (x0, y0) leaving along (ax, ay) to (x1, y1) arriving along (bx, by).
function bend(x0, y0, ax, ay, x1, y1, bx, by) {
  const l = hypot(x1 - x0, y1 - y0);
  const c1x = x0 + ax * l * 0.4;
  const c1y = y0 + ay * l * 0.4;
  const c2x = x1 - bx * l * 0.4;
  const c2y = y1 - by * l * 0.4;
  const N = 32;
  const px = [x0];
  const py = [y0];
  const s = [0];
  for (let i = 1; i <= N; i++) {
    const u = i / N;
    const w = 1 - u;
    const k0 = w * w * w;
    const k1 = 3 * w * w * u;
    const k2 = 3 * w * u * u;
    const k3 = u * u * u;
    px.push(k0 * x0 + k1 * c1x + k2 * c2x + k3 * x1);
    py.push(k0 * y0 + k1 * c1y + k2 * c2y + k3 * y1);
    s.push(s[i - 1] + hypot(px[i] - px[i - 1], py[i] - py[i - 1]));
  }
  return { px, py, s, l: s[N] };
}

function along(P, dist, out) {
  const s = P.s;
  let i = 1;
  while (i < s.length - 1 && s[i] < dist) i++;
  const u = clamp((dist - s[i - 1]) / Math.max(1e-9, s[i] - s[i - 1]), 0, 1);
  out.x = lerp(P.px[i - 1], P.px[i], u);
  out.y = lerp(P.py[i - 1], P.py[i], u);
  return out;
}

const OPTS = { speed: 0, cruise: 7, drive: 1, brake: 1, turn: 1, free: true, planned: true, feet: 0 };

// The waypoint a route is picked up at from (x, y).
function pickUp(pts, x, y) {
  for (let i = 0; i < pts.length - 1; i++) if (hypot(pts[i].x - x, pts[i].y - y) > 1.5) return pts[i];
  return pts[pts.length - 1];
}

// Yards a back covers in each tick of a hard start.
function hardStart(rb, most) {
  const g = { x: 0, y: 0, vx: 0, vy: 0, attrs: rb.attrs, fatigue: rb.fatigue, held: 1, faceTarget: null };
  const o = { speed: rb.attrs.speed * 0.9, cruise: rb.attrs.speed, drive: PA.drive, brake: 1, turn: 1, free: true, planned: true };
  const steps = [];
  const sums = [0];
  for (let i = 0; i < most; i++) {
    moveDir(g, 0, 1, 1, H, o);
    steps.push(g.vy);
    sums.push(sums[i] + g.vy * H);
  }
  return { steps, sums };
}

// Lays the back's path through the mesh.
// `way` (fake-lane.js) is another way out of a wheel from the gun: where
// he meets the quarterback, his heading and speed there, and where he
// plants and drives to.
function layBack(state, rb, F, R, gap, deg, routes, same, aim = null, way = null) {
  const c = state.dropPlan.legs[0].curve;
  const im = Math.round(F.t / H);
  const tm = im * H;
  const q = curveAt(c, tm, { x: 0, y: 0 });
  const qv = curveVel(c, tm, { x: 0, y: 0 });
  const s = F.side;
  const sweeps = routes && rb.route.key === "wheel" && !F.cross && F.kind === "drop";
  const dips = sweeps && same;
  let ux = s * sin(deg * DEG);
  let uy = cos(deg * DEG);
  let nx;
  let ny;
  if (dips) {
    // He steps in front of his shoulder and comes out upfield.
    const a = ((way ? way.at : PA.wheel.gunAt) + (deg - R.deg) * 0.5) * DEG;
    nx = s * sin(a);
    ny = cos(a);
    const cx = q.x + nx * gap - rb.x;
    const cy = q.y + ny * gap - rb.y;
    const cl = hypot(cx, cy) || 1;
    const to = (way ? way.deg : PA.wheel.gunDeg) * DEG;
    ux = lerp(cx / cl, s * sin(to), 0.45);
    uy = lerp(cy / cl, cos(to), 0.45);
    const l = hypot(ux, uy) || 1;
    ux /= l;
    uy /= l;
  } else if (same) {
    // From beside him he steps in and goes by in front of his shoulder.
    const a = (PA.sameAt + deg * 0.5) * DEG;
    nx = s * sin(a);
    ny = cos(a);
    const cx = q.x + nx * gap - rb.x;
    const cy = q.y + ny * gap - rb.y;
    const cl = hypot(cx, cy) || 1;
    ux = lerp(ux, cx / cl, 0.6);
    uy = lerp(uy, cy / cl, 0.6);
    const l = hypot(ux, uy) || 1;
    ux /= l;
    uy /= l;
  } else {
    // Beside the quarterback, square to how the two pass each other, so the
    // mesh is where they are closest.
    let rx = ux * R.v - qv.x;
    let ry = uy * R.v - qv.y;
    const rl = hypot(rx, ry) || 1;
    rx /= rl;
    ry /= rl;
    nx = ry;
    ny = -rx;
    // Of the two sides, the one toward the fake, or in front on a crossing.
    const want = F.cross ? nx * -s * 0.3 + ny : nx * s + ny * 0.3;
    if (want < 0) {
      nx = -nx;
      ny = -ny;
    }
  }
  const mx = q.x + nx * gap;
  const my = q.y + ny * gap;
  // Leave toward the mesh, leaning to the heading he arrives on.
  let ax = mx - rb.x;
  let ay = my - rb.y;
  const al = hypot(ax, ay) || 1;
  ax /= al;
  ay /= al;
  if (F.cross) {
    // Across and a touch back first, so he comes through in front.
    ay -= 0.35;
  } else if (same) {
    ax = lerp(ax, ux, 0.5);
    ay = lerp(ay, uy, 0.5);
  } else if (al > 1.5) {
    ax = lerp(ax, ux, 0.3);
    ay = lerp(ay, uy, 0.3) + 0.4;
  }
  const l2 = hypot(ax, ay) || 1;
  const P = bend(rb.x, rb.y, ax / l2, ay / l2, mx, my, ux, uy);

  // When he leaves and how he builds up.
  const drives = routes && !!rb.route.vertical && !same;
  const most = Math.max(12, im - Math.round(PA.leave[0] / H));
  const least = clamp(im - Math.round(PA.leave[1] / H), 12, most);
  let v = dips ? (way ? way.v : PA.wheel.gunV) : R.v;
  let n = clamp(Math.round(P.l / (MEANS[12] * v) / H), least, most);
  let need = P.l / (n * H) / v;
  if (need > MEANS[19]) {
    v = Math.min(PA.maxV, P.l / (n * H) / MEANS[18]);
    need = P.l / (n * H) / v;
  } else if (need < MEANS[4]) {
    v = Math.max(2.2, P.l / (n * H) / MEANS[6]);
    need = P.l / (n * H) / v;
    if (need < MEANS[2]) n = clamp(Math.round(P.l / (MEANS[4] * v) / H), 12, most);
    need = P.l / (n * H) / v;
  }
  let j = 0;
  while (j < 20 && MEANS[j] < need) j++;
  const qq = j / 10 - 1;
  let shape = [];
  let sum = 0;
  if (drives) {
    // Still gathering speed as he passes, leaving in time to meet him.
    const S = hardStart(rb, most);
    n = 12;
    while (n < most && S.sums[n] < P.l) n++;
    shape = S.steps.slice(0, n);
    sum = S.sums[n] / H;
  } else {
    for (let i = 0; i < n; i++) {
      shape.push(build((i + 0.5) / n, qq));
      sum += shape[i];
    }
  }
  const k = P.l / (sum * H);
  const xs = [];
  const ys = [];
  for (let i = 0; i <= im - n; i++) {
    xs.push(rb.x);
    ys.push(rb.y);
  }
  let dist = 0;
  const o = { x: 0, y: 0 };
  for (let i = 0; i < n; i++) {
    dist += shape[i] * k * H;
    along(P, dist, o);
    xs.push(o.x);
    ys.push(o.y);
  }
  const vend = shape[n - 1] * k;

  // Out of the mesh on his own legs.
  const g = { x: mx, y: my, vx: ux * vend, vy: uy * vend, attrs: rb.attrs, fatigue: rb.fatigue, held: 1, faceTarget: null };
  OPTS.cruise = drives ? rb.attrs.speed : Math.max(6.5, vend);
  if (routes) {
    const w = dips ? (way ? { x: mx + s * way.x, y: my + way.y } : { x: mx + s * 6, y: my + 4.5 }) : sweeps ? { x: mx + ux * 5, y: my + uy * 5 } : aim || pickUp(rb.route.pts, mx, my);
    for (let i = 1; i * H <= PA.intoMost + 1e-6; i++) {
      const dx = w.x - g.x;
      const dy = w.y - g.y;
      const dl = hypot(dx, dy) || 1;
      const sp = hypot(g.vx, g.vy);
      const cs = sp > 0.1 ? (g.vx * dx + g.vy * dy) / (sp * dl) : 1;
      if (way ? i * H > way.hold + 1e-6 : i * H > (dips ? PA.wheel.gunFor : drives ? PA.driveInto : PA.into) && (cs > 0.85 || sp < 1.5)) break;
      OPTS.speed = drives || dips ? rb.attrs.speed * 0.9 : cs > 0.5 ? Math.max(vend, PA.intoV) : 2.5;
      OPTS.turn = 1.1;
      OPTS.feet = way && cs < 0.9 ? way.feet : 0;
      moveDir(g, dx, dy, 1, H, OPTS);
      g.x += g.vx * H;
      g.y += g.vy * H;
      xs.push(g.x);
      ys.push(g.y);
    }
    OPTS.feet = 0;
  } else {
    const bx = s * sin(R.bend * DEG);
    const by = cos(R.bend * DEG);
    OPTS.turn = 1;
    for (let i = 1; i < 90; i++) {
      const sp = hypot(g.vx, g.vy);
      if (i * H <= R.carry) {
        OPTS.speed = vend;
        moveDir(g, ux, uy, 1, H, OPTS);
      } else {
        // Pulling up in the hole.
        if (sp < 0.4) break;
        OPTS.speed = Math.max(0, sp - rb.attrs.decel * R.stop * H);
        OPTS.brake = R.stop;
        if (sp < 1.7) brake(g, H, R.stop);
        else moveDir(g, bx, by, 1, H, OPTS);
        OPTS.brake = 1;
      }
      g.x += g.vx * H;
      g.y += g.vy * H;
      xs.push(g.x);
      ys.push(g.y);
    }
  }
  let near = 99;
  for (let i = 0; i < xs.length; i++) {
    curveAt(c, i * H, o);
    near = Math.min(near, hypot(xs[i] - o.x, ys[i] - o.y));
  }
  return { xs, ys, go: (im - n) * H, out: (xs.length - 1) * H, mx, my, g, near };
}

function planBack(state, F, o, lanes) {
  const rb = state.byId[F.rb];
  const a = state.qbStart;
  const beside = a.y - rb.y < 1.5 && Math.abs(rb.x - a.x) > 0.6;
  const boot = F.kind === "boot";
  const key = beside ? (F.cross ? "cross" : "same") + (boot ? "Boot" : "") : boot ? "centerBoot" : "center";
  const R = PA.back[key];
  const routes = !!o;
  let deg = R.deg;
  if (routes && !beside) {
    // Bend the fake toward where his route goes.
    const q = F.qb;
    const w = pickUp(rb.route.pts, q.x + F.side, q.y);
    const to = atan2((w.x - q.x) * F.side - PA.gap, w.y - q.y) / DEG;
    deg = rb.route.key === "wheel" ? PA.sweepDeg : clamp(lerp(deg, to, rb.route.vertical ? 0.8 : 0.5), 15, 60);
  }
  const same = beside && !F.cross;
  // Through the mesh toward the gap he will leave by.
  const aim = lanes && routes ? lanes.aim(rb, F, beside) : null;
  if (aim && !beside) deg = clamp(atan2((aim.x - F.qb.x) * F.side - PA.gap, aim.y - F.qb.y) / DEG, 5, 65);
  const lay = (way) => {
    let M0 = layBack(state, rb, F, R, PA.gap, deg, routes, same, aim, way);
    for (let i = 1; i <= 4 && M0.near < PA.clear; i++) {
      const M = layBack(state, rb, F, R, PA.gap + 0.03 * i, deg + (F.cross ? -6 : 6) * i, routes, same, aim, way);
      if (M.near > M0.near) M0 = M;
    }
    return M0;
  };
  let L = lay(null);
  // Out of a wheel from the gun by whichever way the line leaves open.
  if (lanes && routes && same && !boot && rb.route.key === "wheel") L = lanes.exit(rb, F, L, lay, PA.clear);
  F.go = r3(L.go);
  F.out = L.out;
  F.then = routes ? "route" : "block";
  F.at = { x: r3(L.mx), y: r3(L.my) };
  F.path = { xs: L.xs, ys: L.ys };
  F.exit = { x: L.g.x, y: L.g.y, vx: L.g.vx, vy: L.g.vy };
  const m = state.mesh;
  if (m && m.kind === "fake") {
    m.t0 = F.t - PA.window;
    m.t = F.t;
    m.t1 = F.t + PA.window;
    m.x = L.mx;
    m.y = L.my;
  }
  if (routes) planFrom(state, rb, F, o, lanes);
}

// Runs `fn` with the back standing where the fake leaves him.
function atExit(rb, F, fn) {
  const was = { x: rb.x, y: rb.y, vx: rb.vx, vy: rb.vy };
  Object.assign(rb, F.exit);
  fn();
  Object.assign(rb, was);
  if (rb.brk) rb.brkIn = rb.brk.t;
}

const notBefore = (run, F) => {
  if (Number.isFinite(run.readyT) && run.readyT < F.out) run.readyT = r3(F.out);
};

// Out around the end of the line and up the field at a back's usual pace.
function layWheel(state, rb, F, run) {
  const K = PA.wheel;
  const pts = rb.route.pts;
  const s = F.side;
  const top = rb.attrs.speed;
  const g = createRng(`${seedOf(state)}:wheel`);
  const by = g.range(-1, 1) * K.vary;
  run.cruise = run.pace = top * (K.pace + by);
  run.grow = top * K.grow;
  run.burst = K.burst;
  run.push = top * Math.min(1, K.pace + by + K.push);
  if (pts.length !== 4) return;
  const room = (s > 0 ? FIELD_WIDTH - state.ballX : state.ballX) - K.edge;
  const x0 = (rb.x - state.ballX) * s;
  const wide = Math.max(x0 + 3, Math.min(K.wide, room));
  const cx = state.ballX + s * wide;
  const cy = Math.min(Math.max(state.los + K.up, rb.y + 3), pts[2].y - 2);
  if (cy <= rb.y + 1) return;
  pts[0].x = lerp(rb.x, cx, 0.5);
  pts[0].y = lerp(rb.y, cy, 0.5);
  pts[1].x = cx;
  pts[1].y = cy;
  // One straight line up the field, kept inside the sideline.
  const len = Math.max(1, pts[3].y - cy);
  const k = Math.min(K.drift, Math.max(0, room + K.edge - 1.5 - wide) / len);
  for (let i = 2; i < 4; i++) pts[i].x = state.ballX + s * (wide + (pts[i].y - cy) * k);
}

// The route from where the fake leaves him, its breaks on the snap's clock.
function planFrom(state, rb, F, o, lanes) {
  atExit(rb, F, () => {
    planRoute(state, rb, o);
    const run = rb.route.run;
    if (rb.route.key === "wheel" && !F.cross && F.kind === "drop") layWheel(state, rb, F, run);
    rb.startAt = F.go;
    run.now = F.out;
    relayRoute(rb);
    if (lanes) lanes.lay(rb, F);
    run.now = 0;
    notBefore(run, F);
  });
}

// Spaces the routes with the back's real way through the fake.
function spaceFrom(state, F) {
  if (F.then !== "route") return spaceRoutes(state);
  const rb = state.byId[F.rb];
  const run = rb.route.run;
  atExit(rb, F, () => {
    run.pre = { t: F.out, xs: F.path.xs, ys: F.path.ys };
    run.now = F.out;
    spaceRoutes(state);
    delete run.pre;
    run.now = 0;
    notBefore(run, F);
  });
}

// Sets up the back's fake, spaces the routes and plans the linebackers'
// bites, after the bodies are planned. `lanes` (fake-lane.js) finds the
// back a way out through the line.
export function planPlayAction(state, lanes = null) {
  const F = state.playAction;
  if (!F) return;
  const o = F.held || null;
  delete F.held;
  if (F.rb) planBack(state, F, o, lanes);
  spaceFrom(state, F);
  planBites(state, F);
  planFakeCover(state);
}

const faking = (F, r, t) => !!F && F.path !== undefined && F.rb === r.id && F.off === null && t < F.out - 1e-6;

// Whether a blocker has to leave the fake for a rusher.
function needed(state, r, F) {
  const blk = r.block;
  if (!blk) return true;
  if (blk.engaged) return true;
  if (state.t < F.t) return false;
  if (blk.rusherId) {
    const d = state.byId[blk.rusherId];
    return !!d && hypot(d.x - r.x, d.y - r.y) < PA.pickUp;
  }
  // (The end who chases the fake is left alone by design.)
  for (const d of state.rushers) {
    if (d.rush.phase !== "free" || d.rush.chaseFake || (blk.only && !blk.only.has(d.id))) continue;
    if (hypot(d.x - r.x, d.y - r.y) < PA.helpAt) return true;
  }
  if (state.t > F.t + PA.window && shaped(state)) {
    for (const o of state.blockers) {
      if (o === r || o.y < r.y - 0.3) continue;
      if (hypot(o.x + o.vx * 0.5 - r.x - r.vx * 0.3, o.y + Math.min(0, o.vy) * 0.5 - r.y - r.vy * 0.3) < PA.hole.bump) return true;
    }
  }
  return false;
}

// One tick of a spare back after his fake: he sets up in the hole behind
// the line and gives ground with it. False leaves him to the pocket, to
// pick up a man or chip a free rusher.
export function holdHole(state, b, dt) {
  const F = state.playAction;
  const k = b.block;
  if (F.rb !== b.id || F.then !== "block" || !k || k.rusherId || !k.help || k.stepT === undefined) return false;
  if (state.phase !== "live" || state.scramble || state.qbRunner || state.tucked || b.down > 0 || !shaped(state)) return false;
  const D = state.free && state.free.def;
  if (D && D.awake !== null && D.awake !== undefined) return false;
  const K = PA.hole;
  for (const d of state.rushers) {
    const rs = d.rush;
    if (rs.phase !== "free" || d.down > 0 || rs.chaseFake || (k.only && !k.only.has(d.id))) continue;
    if (d.y > b.y - 1 && hypot(d.x - b.x, d.y - b.y) < K.chip) return false;
  }
  const qb = state.qb;
  const boot = F.kind === "boot";
  let x = boot ? F.exit.x + F.side * K.drift : F.exit.x + (state.pocket.shift || 0);
  if (!boot && Math.abs(x - qb.x) < K.off) x = qb.x + (Math.abs(F.exit.x - qb.x) > 0.2 ? Math.sign(F.exit.x - qb.x) : F.side) * K.off;
  // Behind the deepest of those in front of him.
  let y = Math.max(F.exit.y, b.y);
  let fvy = 0;
  for (const o of state.blockers) {
    if (o === b || Math.abs(o.x - x) > K.lane) continue;
    const behind = o.y + Math.min(0, o.vy) * 0.15 - K.behind;
    if (behind < y) {
      y = behind;
      fvy = Math.min(0, o.vy);
    }
  }
  for (const d of state.rushers) {
    if (d.rush.phase !== "engaged" || Math.abs(d.x - x) > K.lane * 0.8) continue;
    y = Math.min(y, d.y - K.behind);
  }
  if (!boot) y = Math.max(y, Math.min(qb.y, state.dropTarget.y + 1) + K.front);
  let wx = (x - b.x) * 3;
  let wy = fvy + (y - b.y) * 4;
  const w = hypot(wx, wy);
  if (w > K.v) {
    wx *= K.v / w;
    wy *= K.v / w;
  }
  let ex = wx - b.vx;
  let ey = wy - b.vy;
  const e = hypot(ex, ey);
  const lim = K.ease * dt;
  if (e > lim) {
    ex *= lim / e;
    ey *= lim / e;
  }
  b.vx += ex;
  b.vy += ey;
  if (b.kin) {
    b.kin.want = hypot(wx, wy);
    b.kin.asked = true;
  }
  if (b.faceTarget) {
    b.faceTarget.x = b.x;
    b.faceTarget.y = b.y + 5;
  } else b.faceTarget = { x: b.x, y: b.y + 5 };
  k.stepT = state.t;
  return true;
}

// One tick of the back's fake, whose next position is at state.t. False
// once it is over.
export function fakeStep(state, r, dt) {
  const F = state.playAction;
  const t = state.t;
  if (!faking(F, r, t - dt)) return false;
  if (F.then === "block") {
    if (r.status !== "blocking" || needed(state, r, F)) {
      F.off = t;
      return false;
    }
  } else {
    const run = r.route && r.route.run;
    const b = state.ball;
    const soon = state.phase === "air" && b.targetId === r.id && !b.throwaway && b.releaseT + b.T < F.out + 0.3;
    if (!run || run.left || soon || r.screenBlock || (state.scramble && t - state.scramble.t0 > 0.3)) {
      F.off = t;
      return false;
    }
    if (r.status === "check" && t >= F.go) r.status = "route";
  }
  curveAt(F.path, t, W);
  let vx = (W.x - r.x) / dt;
  let vy = (W.y - r.y) / dt;
  const sp = hypot(vx, vy);
  const top = Math.max(7, r.attrs.speed);
  if (sp > top) {
    vx *= top / sp;
    vy *= top / sp;
  }
  r.vx = vx;
  r.vy = vy;
  r.faceTarget = null;
  if (r.kin) {
    r.kin.want = Math.min(sp, top);
    r.kin.asked = true;
  }
  return true;
}

export const sellsFake = (state, b) => faking(state.playAction, b, state.t);

// Where a receiver will be T seconds on, through his fake if he is in it.
export function fakeAhead(state, r, T, heldFor = 0, thrown = false) {
  const F = state.playAction;
  if (!faking(F, r, state.t) || F.then !== "route") return routeAhead(state, r, T, heldFor, thrown);
  const wait = F.out - state.t;
  if (T <= wait) return curveAt(F.path, state.t + T, { x: 0, y: 0 });
  const e = F.exit;
  const g = { x: e.x, y: e.y, vx: e.vx, vy: e.vy, attrs: r.attrs, fatigue: r.fatigue, held: 1, faceTarget: null, startAt: r.startAt, route: r.route };
  return routeAhead({ t: F.out }, g, T - wait, 0, thrown);
}

// While the back he reads first is still in the backfield, his eyes wait
// out in front, toward where that back is going.
export function fakeEyes(state, eyes, p) {
  const K = PA.eyes;
  const qb = state.qb;
  const left = state.drop.setTime - state.t;
  if (left <= 0 || state.throwQueue || state.scramble || state.phase !== "live" || !state.auto || state.setup.playerEyes) return;
  if (!p.route || !p.route.run || (p.home || p).y > state.los - 2.5) return;
  const near = qb.y + K.ahead;
  if (p.y >= near) return;
  const k = sm(left / K.ease) * sm((near - p.y) / 2);
  const to = fakeAhead(state, p, K.lead);
  eyes.x = lerp(p.x, qb.x + (to.x - qb.x) * K.share, k);
  eyes.y = lerp(p.y, near, k);
}

// ---------------------------------------------------------------- the boot end

const COME = { arrive: false, speedFrac: 0.92, turn: 1, drive: 1 };
const WORK = { arrive: true, speed: 4, free: true, vEnd: 2.5 };
const MEET = { x: 0, y: 0 };
// The end a boot leaves alone. True while this moves him.
export function bootEnd(state, r, dt) {
  const F = state.playAction;
  const rs = r.rush;
  const qb = state.qb;
  const t = state.t;
  const side = state.bootSide;
  if (rs.contain) {
    const d = hypot(qb.x - r.x, qb.y - r.y);
    const c = state.dropPlan.legs[0].curve;
    const go = F.come;
    const riding = !state.scramble && !state.bootPlanted && !(state.free && state.free.broke !== null && state.free.broke !== undefined && t < state.drop.setTime);
    if (d > PA.containNear && riding && t < go) {
      // He stays outside and works up toward where the roll will be.
      curveAt(c, state.drop.setTime, MEET);
      const x = state.ballX + side * PA.containWide;
      const y = MEET.y + PA.containShort;
      WORK.speed = clamp(hypot(x - r.x, y - r.y) / Math.max(0.4, go - t) + 1, 2.5, 6);
      r.faceTarget = { x: qb.x, y: qb.y };
      steer(r, x, y, dt, WORK);
      return true;
    }
    r.faceTarget = null;
    if (rs.phase !== "free" || rs.blockerId) return false;
    const lead = clamp((d / 7) * PA.containLead, 0.1, 0.9);
    COME.speedFrac = PA.containV;
    steer(r, qb.x + qb.vx * lead, qb.y + qb.vy * lead, dt, COME);
    return true;
  }
  if (rs.chaseFake && t < F.t + PA.chaseFor) {
    steer(r, state.ballX - side * PA.chaseWide, state.los - PA.chaseDeep, dt, { arrive: false, speedFrac: PA.chaseV });
    return true;
  }
  return false;
}

// ---------------------------------------------------------------- the bite

function planBites(state, F) {
  const Bt = PA.bite;
  const kind = state.clock && state.clock.kind === "center" ? "center" : "gun";
  const K = Bt[kind + (F.kind === "boot" ? "Boot" : "")];
  const trick = !!(state.playDef && state.playDef.runAction);
  for (const d of state.defense) {
    const k = d.ai.paBite;
    if (!k || !d.legs) continue;
    const g = createRng(`${seedOf(state)}:bite:${d.id}`);
    const u = g.next();
    const j1 = g.range(-1, 1);
    const j2 = g.range(-1, 1);
    const j3 = g.next();
    const j4 = g.range(-1, 1);
    const a = d.ai.assign;
    const man = a.t === "man" ? state.byId[a.targetId] : null;
    const loose = !!man && man.status !== "blocking" && man.id !== F.rb;
    let p = clamp(K.p + (k - 0.6) * Bt.cred, 0.1, 0.95);
    if (loose) p *= Bt.man;
    if (Math.abs(d.x - state.ballX) > Bt.wide || d.y - state.los > 9) p = 0;
    const on = trick || u < p;
    const t0 = Math.max(0.15, Bt.on + j1 * 0.12);
    let depth;
    let peak;
    let t1;
    let flow;
    if (on) {
      depth = (trick ? Bt.trick : K.depth) * (0.75 + 0.4 * k) + j2 * Bt.spread;
      depth = Math.max(1.3, depth);
      peak = F.t + K.peak + j4 * Bt.vary - (loose && !trick ? Bt.manHold : 0);
      t1 = peak + Bt.hold + (trick ? Bt.trickHold + d.ai.biteHold * 0.5 : 0);
      flow = K.flow * (0.6 + j3);
    } else {
      depth = lerp(Bt.read[0], Bt.read[1], j3);
      peak = F.t + j2 * 0.15;
      t1 = peak + (K.readFor ?? Bt.readFor) * (loose ? 0 : 1);
      flow = K.flow * (0.4 + 0.5 * (j2 + 1) * 0.5);
    }
    // Those on the far side flow further.
    const far = clamp(1 - ((d.x - state.ballX) * F.side) / 6, 0.5, 1.4);
    const y = Math.min(d.y, Math.max(state.los + Bt.floor, d.y - depth));
    d.ai.bite = { on, t0: r3(t0), peak: r3(peak), t1: r3(t1), x0: d.x, y0: d.y, x: r3(d.x + F.side * flow * far), y: r3(y), depth: r3(d.y - y) };
    if (on) d.legs.at = Math.max(d.legs.at, t1 + Bt.square);
    else d.legs.at = Math.min(d.legs.at, t1 + 0.4);
  }
}

const BITE = { speedFrac: 0.8, arrive: true };

// One tick of a linebacker reading the fake. False once coverage has him.
export function biteStep(state, d, dt) {
  const b = d.ai.bite;
  const t = state.t;
  if (state.ball.state !== "held" || state.scramble || state.qbRunner || state.tucked) return false;
  const a = d.ai.assign;
  let until = b.t1;
  let back = b.on ? PA.bite.back : 0;
  if (a.t === "man" && a.hug) {
    const r = state.byId[a.targetId];
    if (r && r.status === "blocking") {
      // Coverage decides whether he adds on.
      if (a.addOn === undefined) return false;
      if (a.addOn) {
        until = d.ai.addOnAt;
        back = 0;
      }
    }
  }
  if (t >= until + back) return false;
  d.faceTarget = { x: state.qb.x, y: state.qb.y };
  if (t >= until) {
    // Out of his fit, pedalling.
    const u = t - until;
    coverSteer(state, d, b.x, b.y + PA.bite.backV * u * 1.6 + 0.3, dt, BITE);
    return true;
  }
  // A spot that runs a little ahead of him.
  const span = Math.max(0.3, b.peak - b.t0);
  const u = clamp((t - b.t0 + 0.3) / span, 0, 1);
  const s = t < b.t0 ? 0 : 1 - (1 - u) * (1 - u * 0.5);
  coverSteer(state, d, lerp(b.x0, b.x, s), lerp(b.y0, b.y, s), dt, BITE);
  return true;
}

// How long the fake holds this defender's reads, against the team's bite.
export function biteRead(d, bite) {
  const b = d && d.ai.bite;
  if (!b) return bite;
  return bite * (b.on ? PA.bite.late : PA.bite.early);
}
