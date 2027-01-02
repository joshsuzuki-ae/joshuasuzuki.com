// The quarterback's hands taking an under-center snap, seen from his eyes.
//
// The camera waits behind him and his body is left out of the animation
// until his drop reaches it. Meanwhile a stand-in body, drawn only, meets
// the ball and carries it. Once the real body is back the stand-in eases
// into whatever hold that body has. The animation core is never touched,
// so the eye the camera follows stays exactly where it was.
import { snapDuration, SNAP_TIME } from "../../../js/gameday/ball.js";
import { releaseLag, aheadX, aheadY } from "../../../js/gameday/motion.js";
import { createSteadyEye, seatedWithin } from "../../../js/gameday/interpolate.js";
import { scrambling } from "../../../js/gameday/free-animation.js";
import * as air from "../../football/flight.js";
import { inView, fromView } from "../../football/snap-eyes.js";
import { SET } from "../../football/stage.js";
import { EYES, buildFor } from "../core.js";
import { sideFor, mayBend } from "../lanes.js";
import { laidSide } from "../../camera/turn-room.js";
import { createGrip, stepGrip } from "../grip.js";
import { eyesLength } from "../../football/ball-size.js";
import { createIntent } from "../intent.js";
import { clamp, lerp, smooth, wrap, damp } from "../locomotion/math.js";
import { add, sub, mul, mad, dot, qv, qa, qm, UP, LEFT } from "../vec.js";
import { toWorld } from "../skeleton.js";
import { farther, UNDER_OFF } from "../layers/eyes/ball-size.js";
import { MEET, PULL, GATHER, BELLY, OFFER } from "./keys.js";
import { createTurnedFake } from "./turned.js";
import { COCKED, foreseen, growOf, lockedOf, showOf, fingers, pass } from "./carry.js";
import { clockOf, meshOf } from "../sim-read.js";
import { timed, createDrop, readDrop, createMesh, readMesh, PULL as BACK, fakeSide } from "../layers/eyes/timing.js";
import { fitOf, keyHold, mixHold, rollOf, flip, sideOf, seat, spaceOf, readHold, createBody, pose, reportOf } from "./rig.js";

// Seconds after the snap at which the ball reaches the hands, is pulled
// in, and is up toward the chest.
export const TAKE = { hit: 0.18, pull: 0.38, up: 0.7, over: 0.4, hurry: 0.16 };
const PLAIN = TAKE;

// The same on a snap with measured timing: the ball is in the hands as
// the snap ends and up at the chest about a third of a second later.
export function takeOf(s) {
  if (!timed(s)) return TAKE;
  const c = clockOf(s) || {}, hit = clamp(snapDuration(s) + 0.04, 0.14, 0.2);
  const start = Number.isFinite(c.dropStart) ? c.dropStart : hit + 0.08;
  const pull = clamp(start + 0.04, hit + 0.12, hit + 0.2);
  return { ...TAKE, hit, pull, up: pull + 0.22 };
}
const SEATED = 0.2; // as carried() in js/gameday/world.js
const REST = -0.07;
const TAU = Math.PI * 2;
// A throw out of a turned fake takes the ball over in one even sweep of
// `over` seconds. A quick press may run `past` seconds beyond the release
// asked for, to have `least` in all.
const SWEEP = { over: 0.26, least: 0.22, past: 0.05 };

const ease = (t) => { const x = clamp(t, 0, 1); return x * x * (3 - 2 * x); };
// Sets off and arrives gently, at an even pace between.
const even = (t) => { const x = clamp(t, 0, 1); return lerp(ease(x), x, 0.4); };
const unwind = (a, was) => (was === null ? a : a + TAU * Math.round((was - a) / TAU));

// Whether this frame is live play through the quarterback's own eyes.
export function liveEyes(f, d) {
  const s = d && d.play;
  if (!f || !s || !f.steadyEye || !s.qb || !s.ball || f.eyes !== s.qb.id || (d.play !== f.state && (!f.state || d.play.offense !== f.state.offense))) return false;
  if (f.replay || f.tape || d.tape || f.contactReplay || f.pacedFall || f.coach || f.seek || f.handover || f.kick || f.huddle || d.ctx.replay || d.ctx.huddle) return false;
  return snapDuration(s) <= SNAP_TIME.center;
}

const meshed = (d) => !!(d.mesh || d.run || d.rpo || d.option || d.shovel);

// When a play fake reaches out, holds and comes back, or null. It is
// timed to the back coming by, read off nothing but his own place.
export function fakeOf(s) {
  const X = readMesh(createMesh(), s);
  return X.on ? planned(s, X) : guessed(s);
}
function guessed(s) {
  const d = s.drop || {};
  if (!(d.fake > 0) || meshed(d)) return null;
  const mate = (s.byRole && s.byRole.rb) || (s.offense || []).find((p) => p.role === "rb") || null;
  const from = s.qbStart || s.qb, home = mate && (mate.home || mate), route = (mate && mate.route) || {};
  const gap = home ? from.y - home.y : 0;
  // When the back draws level, if he comes at once.
  const meets = gap > 1 && !((route.delay || 0) + (mate.releaseDelay || 0) > 0.3) ? 0.4 + Math.max(0, gap - 1) / 8 : 0;
  const latest = Math.max(0.6, Math.min(1.5, (d.setTime || 1.5) - 0.5));
  // A fake the simulation lays out itself says when the two meet.
  const laid = s.physics === 2 && mate && laidSide(s, mate) && Number.isFinite(s.playAction.t) ? s.playAction.t : 0;
  const back = laid > 0 ? clamp(laid, 0.58, Math.max(0.6, Math.min(2, (d.setTime || 1.5) - 0.5)))
    : clamp(meets > 0 && meets < d.fake + 0.6 ? clamp(d.fake, meets - 0.04, meets + 0.2) : d.fake, 0.58, latest);
  const reach = 0.25, ride = clamp(d.fake * 0.35, 0.15, 0.4);
  const go = Math.max(TAKE.hit + 0.14, back - ride - reach), out = Math.max(back, go + reach + 0.08);
  const inn = out + 0.22;
  const usual = s.bootSide ? -Math.sign(s.bootSide) : 1;
  const side = mate && mayBend(s, mate) ? sideFor(s, mate, []) || usual : usual;
  return { mate, go, reach, back: out, home: inn, up: inn + 0.3, side, way: 0 };
}

// An exchange planned by the simulation (s.mesh), fitted to its window.
// A handoff holds the ball out until the back takes it.
function planned(s, X) {
  const K = takeOf(s), d = s.drop || {};
  const mate = (X.rb !== null && (s.offense || []).find((p) => p.id === X.rb)) || (s.byRole && s.byRole.rb) || (s.offense || []).find((p) => p.role === "rb") || null;
  const go = Math.max(K.hit + 0.14, X.go), reach = clamp(X.meet - X.go, 0.16, 0.3);
  const back = Math.max(Math.min(X.out, X.cut), go + reach + 0.08), home = back + (X.gives ? 0.6 : BACK);
  const from = s.qbStart || s.qb, dx = X.way && X.planned ? X.way : Number.isFinite(X.x) && from ? X.x - from.x : 0;
  const usual = s.bootSide ? -Math.sign(s.bootSide) : 1;
  const told = Math.abs(dx) > 0.25;
  const fake = X.kind === "fake" && d.fake > 0 && !meshed(d);
  const side = told ? Math.sign(dx) : fake ? fakeSide(s, mate) : mate && mayBend(s, mate) ? sideFor(s, mate, []) || usual : usual;
  return { mate, go, reach, back, home, up: home + 0.3, side, way: 0, told: told || fake, gives: X.gives, fake };
}

// Cubic through timed points, leaving the first at `v0` and resting at the last.
function spline(K, t, v0) {
  const n = K.length;
  if (t <= K[0][0]) return K[0][1].slice();
  if (t >= K[n - 1][0]) return K[n - 1][1].slice();
  let i = 0;
  while (t > K[i + 1][0]) i++;
  const vel = (j) => (j === 0 ? v0 : j === n - 1 ? [0, 0, 0] : K[j][1].map((_, a) => (K[j + 1][1][a] - K[j - 1][1][a]) / (K[j + 1][0] - K[j - 1][0])));
  const [t0, a] = K[i], [t1, b] = K[i + 1], h = t1 - t0, u = (t - t0) / h, va = vel(i), vb = vel(i + 1);
  return curve(a, mul(va, h), b, mul(vb, h), u);
}
function curve(a, va, b, vb, u) {
  const u2 = u * u, u3 = u2 * u, A = 2 * u3 - 3 * u2 + 1, B = u3 - 2 * u2 + u, C = 3 * u2 - 2 * u3, D = u3 - u2;
  return [0, 1, 2].map((i) => A * a[i] + B * va[i] + C * b[i] + D * vb[i]);
}

// builds, theme and opts as given to createCore(); core for its ball size.
export function createUnderHands({ builds, theme, core = null, opts = {} }) {
  if (opts.layers === false || opts.locomotion === false || (Array.isArray(opts.layers) && !opts.layers.includes("eyes"))) return null;
  const inside = (opts.eyes && opts.eyes.size) ?? EYES.size;
  const eyesBall = (core && core.eyesBall) || (opts.eyes && opts.eyes.ball) || EYES.ball;
  const buildOf = opts.buildOf || ((p) => buildFor(p.pos));
  const steady = createSteadyEye();
  let T = null, spent = null, broken = null, tick = 0, handed = null, shaded = null;

  function begin(f, d) {
    const s = d.play, qb = s.qb, b = builds[buildOf(qb)] || builds.receiver;
    if (!b) return null;
    const scale = f.scale || 1, k = b.scale * scale * inside;
    const intent = createIntent();
    Object.assign(intent, { eyes: true, kind: "pocket", why: "eyes" });
    intent.ball.held = true; intent.ball.on = 1; intent.ball.style = "eyes"; intent.ball.both = 1;
    const R = createBody(b.sk);
    const mate = d.list.find((o) => o.p.side === qb.side);
    const it = { p: qb, uni: (mate && mate.uni) || theme.offense, cold: !!(mate && mate.cold), pose: { kind: "pocket" }, x: qb.x, y: qb.y, v: null, headless: true, fixed: true, hideBody: false, tall: 1e6, near: true };
    const man = { id: qb.id, build: b.name, sk: b.sk, splay: b.splay, it, intent, frame: { x: 0, y: 0, face: Math.PI / 2, k }, pose: R.pose, fk: R.fk, grip: createGrip(), tick: 0, cut: true, dt: 0, size: 0, layer: "eyes", eyes: true };
    stepGrip(man.grip, "eyes", 0, 1, 0, true);
    man.grip.eyes = fingers();
    const plain = eyesLength(f.ballScale || scale, eyesBall), grown = foreseen({ builds, theme, opts, man, f, d, size: plain });
    const fake = fakeOf(s), K = takeOf(s), D = readDrop(createDrop(), s);
    // A fake he turns his head for keeps the timing the turn was made with.
    const kept = K !== TAKE ? guessed(s) : fake;
    return {
      K, kept, rate: D.timed ? D.rate : 3.4, slow: D.timed,
      turned: createTurnedFake(kept, TAKE.hit, TAKE.pull),
      of: s.offense, id: qb.id, k, f: fitOf(b.sk), R, man, it, intent, grip: man.grip, own: man.frame,
      fake, mesh: meshed(s.drop || {}) || (!!meshOf(s) && !!fake && !fake.fake), el: -1, plain, grown, size: plain * grown,
      face: 0, tilt: 0, tv: 0, seen: false, seat: null, steadyAt: 0,
      back: -1, u: 0, g: 0, guard: 1, coming: true, pace: 1, y: null, climb: 9, flip: null, roll: null, spin: null, hurried: false, sweep: null, drawn: null, flight: null, out: null,
    };
  }

  // Where this frame will be drawn from.
  function eyeOf(f, d, lens) {
    const at = [lens.x, lens.y, lens.z], me = d.info.get(T.id);
    if (!me || !me.eye) { T.seat = null; return at; }
    const s = f.state, p = s.byId && s.byId[T.id];
    let e = me.eye;
    if (p) {
      const lead = Math.min(0.05, Math.max(0, f.lead || 0)), now = f.now || 0;
      const bx = p.x + (p.vx || 0) * lead, by = p.y + (p.vy || 0) * lead;
      const o = steady.place(e[0] - bx, e[1] - by, Math.min(0.1, Math.max(0, now - T.steadyAt)), s.phase === "air" || s.phase === "yac", !!f.cut || !T.seat);
      T.steadyAt = now;
      e = [bx + o[0], by + o[1], e[2]];
    }
    if (T.seat && Math.hypot(at[0] - T.seat[0], at[1] - T.seat[1]) <= seatedWithin(f, SEATED)) { at[0] += e[0] - T.seat[0]; at[1] += e[1] - T.seat[1]; }
    T.seat = e;
    return at;
  }

  // A framed place in view space. On an upright phone the hands are held
  // further off, smaller, and to the right of the thumb stick.
  function spot(V, a) {
    const f = T.f, size = T.plain / T.k;
    const z = a[2] * f.L * farther(size, f.L) * UNDER_OFF * lerp(1, 1.12, V.tall);
    const x = a[0] * V.wide + V.aside * (1 - smooth(0.3, 0.8, Math.abs(a[0])));
    return qv(V.turn, [-x * T.tv * z, (a[1] + V.lift * lerp(0.6, 1, smooth(-0.8, -0.92, a[1]))) * T.tv * z, z]);
  }
  const hold = (V, k, c = spot(V, k.at), turn = V.turn, open = 0) => keyHold(T.f, k, c, T.size / T.k, turn, open);
  function seated(V, h) {
    h.home = add(T.f.home, [0, -0.25 * T.f.L * V.tall, 0]);
    return seat(T.f, h, V.floor);
  }

  // The authored hold at `el`, in view space.
  function authored(V, el, s) {
    const f = T.f, size = T.size / T.k, F = T.fake, TAKE = T.K, H = TAKE.hit;
    const meet = MEET.at.slice();
    // Looking aside, the hands lean toward where the ball comes from.
    meet[0] -= clamp(V.lean, -0.8, 0.8) * 0.35;
    const lean = qm(qa(UP, clamp(V.lean, -0.8, 0.8) * 0.4), V.turn);
    const blend = (a, b, k) => (k <= 0 ? a : k >= 1 ? b : mixHold(f, a, b, 1, k, null, size));
    let h;
    if (el < H) {
      // Up from under the picture to meet it.
      const come = ease((el - H * 0.2) / (H * 0.6)), open = 1 - smooth(H * 0.8, H + 0.03, el);
      h = hold(V, MEET, spot(V, [meet[0], meet[1] - 0.9 * (1 - come), meet[2] - 0.1 * (1 - come)]), lean, open);
    } else {
      const v0 = [0.1, -0.15, -0.9], first = hold(V, MEET, [0, 0, 0], lean, 1 - smooth(H * 0.8, H + 0.03, el));
      let c;
      if (!F) {
        c = spot(V, spline([[H, meet], [TAKE.pull, PULL.at], [TAKE.up, GATHER.at]], el, v0));
        h = blend(first, hold(V, PULL, c), ease((el - H) / (TAKE.pull + 0.04 - H)));
        h = blend(h, hold(V, GATHER, c), ease((el - TAKE.pull + 0.06) / (TAKE.up - TAKE.pull + 0.06)));
      } else if (T.turned.on && T.turned.whole) {
        ({ h, c } = T.turned.hold(V, el, meet, first, { f, size, spot, hold, blend, spline, v0 }));
      } else {
        const O = OFFER[F.way || 1], stick = O.at[0] < 0 ? V.tall : 0;
        const wide = lerp(0.35, 1, Math.abs(Math.sin(T.face))) * lerp(1, 0.8, V.tall) * lerp(1, 0.75, stick), y = O.at[1] + 0.12 * stick;
        const o1 = [O.at[0] * wide, y, O.at[2]], o2 = [O.at[0] * wide * 0.94, y + 0.05, O.at[2] + 0.06];
        const top = F.go + F.reach, seatAt = Math.min(F.go, TAKE.pull);
        const K = [[H, meet], [seatAt, BELLY.at]];
        if (F.go - seatAt > 0.08) K.push([F.go, [BELLY.at[0] + (O.at[0] - BELLY.at[0]) * 0.1, BELLY.at[1], BELLY.at[2]]]);
        else K[1][0] = F.go;
        K.push([top, o1], [F.back, o2], [F.home, BELLY.at], [F.up, GATHER.at]);
        c = spot(V, spline(K, el, v0));
        const offer = ease((el - F.go) / F.reach) * (1 - ease((el - F.back) / (F.home - F.back)));
        h = blend(first, hold(V, BELLY, c), ease((el - H) / (seatAt + 0.06 - H)));
        h = blend(h, hold(V, O, c), offer);
        h = blend(h, hold(V, GATHER, c), ease((el - F.home + 0.08) / (F.up - F.home + 0.08)));
        if (T.turned.on) { const j = T.turned.hold(V, el, meet, first, { f, size, spot, hold, blend, spline, v0 }); h = T.turned.joined(f, { ...h, c }, { ...j.h, c: j.c }, size); c = h.c; }
      }
      // A little life with the steps.
      const sp = Math.hypot(s.qb.vx || 0, s.qb.vy || 0), w = (T.slow ? smooth(0.3, 2.6, sp) : smooth(0.5, 4, sp)) * smooth(H, H + 0.3, el);
      h.c = mad(c, V.up, (T.slow ? 0.014 : 0.01) * f.L * w * Math.sin(el * TAU * T.rate));
    }
    return seated(V, h);
  }

  // The side the back is drawn going by on, settled before the reach.
  function aim(F, d, s) {
    if (F.way) return;
    const it = F.mate && d.list.find((o) => o.p.id === F.mate.id);
    if (it) {
      const dx = it.x - s.qb.x, dy = it.y - s.qb.y, vy = (it.p.vy || 0) - (s.qb.vy || 0);
      const meet = dx + ((it.p.vx || 0) - (s.qb.vx || 0)) * (vy > 1 && dy < 0 ? Math.min(0.6, -dy / vy) : 0);
      if (it.lane && Math.abs(it.lane[0]) > 0.005) F.side = Math.sign(it.lane[0]);
      else if (!F.told && Math.abs(meet) > 0.25) F.side = Math.sign(meet);
    }
    if (T.el >= F.go - 0.05) F.way = F.side * Math.sin(T.face) >= 0 ? 1 : -1;
  }

  function step(f, d, lens) {
    if (broken) return null;
    const s = d.play;
    if (!liveEyes(f, d) || !lens || !lens.fwd) { T = null; return null; }
    if (s.phase === "presnap") { T = null; spent = null; return null; }
    const qb = s.qb, el = Math.max(0, (s.t || 0) + (d.lead || 0));
    const hidden = !!f.hide && f.hide.has(qb.id);
    const holding = s.phase === "live" && s.ball.state === "held" && !s.carrier && d.holder === qb;
    if (T && (T.of !== s.offense || d.cut || el < T.el - 0.05)) { spent = s.offense; T = null; }
    if (!T) {
      if (spent === s.offense || !hidden || !holding || el > 0.12) return null;
      // Only from a camera waiting just behind him.
      if (Math.hypot(lens.x - qb.x, lens.y - qb.y) > 3 * (f.scale || 1) || lens.z < 1.2 * (f.scale || 1) || lens.z > 3 * (f.scale || 1)) return null;
      T = begin(f, d);
      if (!T) return null;
    }
    const real = d.men.find((m) => m.id === qb.id) || null;
    const info = real ? d.info.get(qb.id) : null;
    const end = () => { spent = s.offense; if (real) handed = { man: T.man, real }; T = null; return null; };
    if (!real && (!hidden || !holding)) return end();
    if (real && (real.sk !== T.R.sk || Math.abs(real.frame.k - T.k) > 1e-3 || !real.intent.eyes)) return end();
    if (real && !(real.grip.on > 0.3) && (holding || T.back < 0)) return end();
    if (real && !holding && T.back < 0 && s.ball.state !== "air") return end();
    if (T.out && d.dt <= 0 && el === T.el && !!real === (T.back >= 0)) return T.out(d);
    const dt = T.el < 0 ? 0 : Math.max(0, d.dt || 0);
    T.el = el;

    // The view.
    const at = eyeOf(f, d, lens);
    const flat = Math.hypot(lens.fwd[0], lens.fwd[1]), yaw = flat > 1e-3 ? Math.atan2(lens.fwd[1], lens.fwd[0]) : Math.PI / 2;
    const pitch = Math.atan2(lens.fwd[2], flat), tv = Math.tan((clamp(lens.fov || 66, 30, 110) * Math.PI) / 360);
    const aspect = lens.aspect > 0.1 ? lens.aspect : 16 / 9;
    const tilt = clamp(REST + (pitch - REST) * 0.85, -0.6, 0.4);
    T.turned.step(T, f, d, s, at, yaw, dt, scrambling(s));
    if (T.turned.on && T.slow && T.kept && el < T.K.hit) {
      T.K = PLAIN; T.slow = false; T.rate = 3.4; T.fake = T.kept;
      if (T.seen) aim(T.fake, d, s);
    }
    if (!T.seen) { T.face = yaw; T.tilt = tilt; T.tv = tv; T.seen = true; }
    else {
      T.face += wrap(yaw - T.face) * damp(0.02, dt);
      T.face = yaw + clamp(wrap(T.face - yaw), -0.08, 0.08);
      T.tilt = lerp(T.tilt, tilt, damp(0.05, dt));
      T.tv = lerp(T.tv, tv, damp(0.04, dt));
    }
    const edge = pitch - Math.atan(tv), tall = smooth(0.95, 0.55, aspect);
    const turn = qm(qa(UP, wrap(T.face - yaw)), qa(LEFT, -T.tilt));
    const V = {
      turn, up: qv(turn, UP), floor: [0, Math.cos(edge), -Math.sin(edge)], tall, lift: 0.19 * tall, aside: 0.12 * tall,
      wide: Math.min(1, (aspect / (16 / 9)) * lerp(1.3, 1, smooth(0.5, 1.7, aspect))),
      lean: wrap(Math.atan2(s.los - at[1], s.ballX - at[0]) - T.face),
    };
    if (T.lean === undefined) T.lean = T.turned.on ? T.turned.lean(s, at, T.face) : V.lean;
    V.lean = T.lean;

    // A carry that draws the ball larger or smaller than foreseen is met
    // on the way over.
    if (real && holding && info && info.ballSize) {
      const want = (info.ballSize * growOf(real)) / T.plain;
      T.size = T.plain * (Math.abs(want - T.grown) < 1e-6 ? want : lerp(T.grown, want, ease(T.g)));
    }
    const size = T.size / T.k, F = T.fake;
    if (F) aim(F, d, s);
    const mine = authored(V, el, s);

    const man = T.man, TAKE = T.K;
    let frame, w = 0, shown = 0;
    if (!real) {
      frame = T.own; frame.x = at[0]; frame.y = at[1]; frame.face = yaw;
      pose(T.f, T.R, mine, spaceOf(frame, at, yaw), V.floor, { size });
      const I = T.intent;
      I.x = T.it.x = aheadX(qb, d.lead || 0); I.y = T.it.y = aheadY(qb, d.lead || 0);
      I.vx = qb.vx || 0; I.vy = qb.vy || 0; I.speed = Math.hypot(I.vx, I.vy); I.face = yaw;
      I.hands.reach = el < TAKE.hit ? 0.8 : 0;
      T.grip.on = smooth(TAKE.hit - 0.04, TAKE.hit + 0.03, el);
      man.it = T.it; man.intent = I; man.grip = T.grip;
    } else {
      frame = { ...real.frame };
      const X = spaceOf(frame, at, yaw);
      if (T.back < 0) T.back = 0; else T.back += dt;
      const goal = readHold(T.f, real, X);
      const hurry = !holding || !!f.windup || !!s.throwQueue || !!s.qbRunner || !!s.scramble || !!s.tucked || !!s.escapeDir || scrambling(s) || T.mesh || real.layer !== "eyes";
      if (hurry) T.hurried = true;
      const cam = qa(LEFT, -pitch), cu = qv(cam, UP), cf = qv(cam, [0, 0, 1]), cr = [-1, 0, 0];
      // [across, up, deep] in the picture.
      const seen = (c) => { const z = Math.max(0.25 * T.f.L, dot(c, cf)); return [dot(c, cr) / (z * tv), dot(c, cu) / (z * tv), z]; };
      const A = seen(mine.c), G = seen(goal.c);
      const climb = T.y === null ? 9 : dt > 0 ? (G[1] - T.y) / dt : T.climb;
      T.y = G[1]; T.climb = T.back > 0 ? lerp(T.climb, climb, damp(0.04, dt)) : climb;
      const ready = el > TAKE.hit + 0.04 && (!F || (T.turned.on ? T.turned.ready(el) : el >= F.home - 0.06));
      // A hold still on its way up from under the picture is met up in it.
      if (T.coming && (G[1] > A[1] - 0.02 || T.back > 0.55 || (G[1] > -1.3 && T.climb < 1.2))) T.coming = false;
      if (T.hurried && !holding) {
        // Done before the ball leaves his hand.
        const b = s.ball, from = Number.isFinite(b.releaseT) ? b.releaseT : s.throwInfo ? s.throwInfo.t : el;
        const left = b.state === "air" && b.T > 0 ? releaseLag(b) - (el - from) - 0.02 : 0;
        let k = left <= dt ? 1 : dt / left;
        if (T.sweep && k < 1) {
          k = Math.min(1, Math.max(k, dt / SWEEP.over / Math.max(1e-3, 1 - T.sweep.k)));
          T.sweep.aim *= 1 - k;
        }
        T.u += (1 - T.u) * k; T.g += (1 - T.g) * k; T.guard *= 1 - k;
        if (T.sweep) T.sweep.k += (1 - T.sweep.k) * k;
        if (k >= 1) T.u = T.g = 1;
      } else if (T.hurried) {
        // An early throw or scramble waits up here for the real hands to rise.
        const wait = T.coming && !T.mesh;
        // Only where a press is queued: a throw let go at once leaves no time for it.
        if (!T.sweep && s.physics === 2 && s.auto && T.turned.on && (f.windup || s.throwQueue)) T.sweep = { from: (T.drawn || A).slice(), u: T.u, g: T.g, k: 0, since: 0, aim: 1 };
        if (T.sweep) {
          const W = T.sweep, due = s.throwQueue && s.throwQueue.releaseT;
          let span = SWEEP.over;
          if (Number.isFinite(due)) {
            const left = due - el, time = clamp(SWEEP.least - W.since, left, left + SWEEP.past);
            span = Math.min(span, Math.max(dt, time) / Math.max(1e-3, 1 - W.k));
          }
          W.since += dt;
          W.aim = clamp(W.aim + (f.windup || s.throwQueue ? dt : -dt) / 0.15, 0, 1);
          W.k = W.k + dt / span > 0.999 ? 1 : W.k + dt / span;
          T.u = lerp(W.u, 1, W.k); T.g = lerp(W.g, 1, W.k);
        } else {
          const span = TAKE.hurry + 0.1 * smooth(0.6, 1.8, Math.abs(A[0] - G[0]));
            T.g = Math.min(1, T.g + dt / span);
            // Once they are up the hand-over gathers pace again gently.
            const slow = wait ? 1 - 0.8 * smooth(0.3, 0.7, T.u) : 1;
            T.pace = wait || T.mesh ? slow : Math.min(slow, T.pace + dt / 0.1);
            T.u = Math.min(1, T.u + (dt / span) * T.pace);
        }
        if (!wait) T.guard = Math.max(0, T.guard - dt / 0.12);
      } else if (ready) {
        // Hands settle into the new grip once it is near enough to read.
        if (G[1] > -1.8 || T.back > 0.15) T.g = Math.min(1, T.g + dt / TAKE.over);
        if (T.back > 0.04) T.u = Math.min(1, T.u + (dt / TAKE.over) * (T.coming ? 1 - 0.9 * smooth(0.3, 0.8, T.u) : 1));
        if (!T.coming) T.guard = Math.max(0, Math.min(T.guard - dt / 0.35, (1 - T.u) / 0.5));
      }
      const lift = Math.max(0, A[1] - G[1]) * ease(T.guard);
      if (T.u >= 1 && T.g >= 1 && lift <= 0) return end();
      // The nearer end of the ball, chosen once the turn begins.
      if (T.flip === null && T.g > 0) T.flip = !lockedOf(real) && dot(mine.nose, goal.nose) < 0;
      const from = T.flip ? flip(mine) : mine;
      let roll = rollOf(from, goal), spin = rollOf(from, goal, sideOf(from), sideOf(goal));
      if (T.flip !== null) { T.roll = roll = unwind(roll, T.roll); T.spin = spin = unwind(spin, T.spin); }
      w = ease(T.u);
      const W = T.sweep, along = W ? even(W.k) : 0;
      if (W) w = lerp(ease(W.u), 1, along);
      const g = W ? lerp(ease(W.g), 1, ease(W.k)) : ease(T.g);
      const h = mixHold(T.f, from, goal, w, g, roll, size, g, spin);
      if (W) {
        // Headed for where the ball will be cocked, so that the real
        // hands drawing it back do not add to the pace.
        const cock = seen(spot(V, [COCKED[0] - 0.35 * V.tall, COCKED[1], COCKED[2]]))[0];
        const to = lerp(G[0], cock, W.aim * (1 - smooth(0.4, 0.95, along)));
        const z = lerp(W.from[2], G[2], along), x = lerp(W.from[0], to, along), y = lerp(W.from[1], G[1] + lift, along);
        h.c = add(add(mul(cf, z), mul(cr, x * z * tv)), mul(cu, y * z * tv));
      } else if (holding || lift > 0) {
        const z = lerp(A[2], G[2], w), x = lerp(A[0], G[0], w), y = lerp(A[1], G[1] + lift, w);
        h.c = add(add(mul(cf, z), mul(cr, x * z * tv)), mul(cu, y * z * tv));
        const e = smooth(0.7, 1, Math.min(w, ease(T.g))) * (1 - smooth(0, 0.08, lift * w));
        T.drawn = [lerp(x, G[0], e), lerp(y, G[1], e), lerp(z, G[2], e)];
      }
      const off = smooth(0, 0.08, lift * w), done = Math.min(w, g);
      const free = Math.max(1 - smooth(0.6, 1, done), off);
      pose(T.f, T.R, h, X, V.floor, { src: real, keep: smooth(0.3, 1, g), exact: smooth(0.7, 1, done) * (1 - off), free, size, stay: !!W });
      const grip = Object.assign(T.grip, real.grip);
      grip.on = el < TAKE.hit ? smooth(TAKE.hit - 0.04, TAKE.hit + 0.03, el) : holding ? Math.max(real.grip.on, 1 - g) : real.grip.on;
      Object.assign(man, real, { pose: T.R.pose, fk: T.R.fk, grip, intent: g < 0.5 ? T.intent : real.intent });
      pass(grip, real, g, holding);
      shown = showOf(real) * g;
    }
    // anim/ball.js may grow the ball by what the grip tells it.
    man.frame = frame; man.size = T.size / growOf(man);
    man.cut = tick === 0 || !T.out; man.tick = ++tick; man.dt = dt;
    const rep = reportOf(T.R, frame, man.size, info || { chest: [qb.x, qb.y, 1.3], eye: at });
    if (shown) rep.ballPose.lace = air.turn(rep.ballPose.lace, rep.ballPose.nose, shown);
    const take = T;
    // Where the hands will be when the ball gets there.
    let meet = null;
    if (el < TAKE.hit) {
      const X = spaceOf(frame, at, yaw);
      meet = toWorld(frame, X.from(authored(V, TAKE.hit, s).c));
    }
    const hook = { ball: (c, hands) => {
      if (broken) return null;
      try { return drawBall(take, c, hands, rep, meet); } catch (err) { return fail(err); }
    } };
    T.out = (d) => {
      const men = real ? d.men.map((m) => (m === real ? man : m)) : [...d.men, man];
      const all = new Map(d.info);
      all.set(take.id, rep);
      return { men, d: { ...d, info: all, men, underHands: hook }, hidden: !real, w };
    };
    return T.out(d);
  }

  function drawBall(take, c, hands, rep, to) {
    const { s, b, o, last, el } = c, TAKE = take.K, CLEAR = 0.3 * TAKE.hit;
    if (!(s.phase === "live" && b.state === "held" && !s.carrier && c.who === take.id)) return null;
    if (to) {
      if (!take.flight) {
        const seen = last && !c.broken;
        const from = seen ? last.at.slice() : [c.spot.x, c.spot.y, c.spot.z];
        const p0 = seen ? last.pose : SET;
        take.flight = { from, size: seen ? last.size : c.full, pose: dot(p0.nose, rep.ballPose.nose) < 0 ? air.flipped(p0) : p0 };
      }
      const L = take.flight, E = c.view.at;
      const flat = air.unit([L.from[0] - E[0], L.from[1] - E[1], 0], [0, 1, 0]), reach = Math.hypot(L.from[0] - E[0], L.from[1] - E[1]);
      const clear = air.along(L.from, flat, -Math.min(0.62, reach * 0.38));
      clear[2] = L.from[2] + 0.64;
      const a = sub(clear, L.from), span = TAKE.hit - CLEAR, V = c.view, A = inView(V, clear), B = inView(V, to);
      const v1 = mul(add([a[0], a[1], a[2] * 0.4], mul(sub(to, clear), 0.3)), 1.1 / CLEAR);
      const round = take.turned.on ? take.turned.path(V, clear, to) : null;
      // Out from under the center, then straight into the hands as seen.
      const path = (t) => {
        if (t < CLEAR) return curve(L.from, mul([a[0], a[1], a[2] * 0.2], 1.2), clear, mul(v1, CLEAR), clamp(t / CLEAR, 0, 1));
        const u = clamp((t - CLEAR) / span, 0, 1), e = u * (1.25 - 0.25 * u);
        if (round) return round(u, e);
        if (A[2] < 0.1 || B[2] < 0.1) return air.mix(clear, to, e);
        const z = 1 / lerp(1 / A[2], 1 / B[2], e);
        return fromView(V, E, V.half, lerp(A[0], B[0], e), lerp(A[1], B[1], e) + 0.04 * Math.sin(Math.PI * u), z);
      };
      const k = clamp(el / TAKE.hit, 0, 1), t0 = Math.max(0, el - 0.004), t1 = Math.min(TAKE.hit, el + 0.004);
      const w = 0.5 * ease(k) + 0.5 * (1 - (1 - k) ** 2);
      o.snapping = true; o.vel = mul(sub(path(t1), path(t0)), 1 / Math.max(1e-6, t1 - t0));
      o.eyes = ease(k * 1.4); o.grip = smooth(0.8, 1, k); o.hands = rep.hands;
      return { stage: "snap", out: { at: path(el), pose: air.blendPose(L.pose, air.pose(rep.ballPose.nose, rep.ballPose.lace), w), size: L.size * Math.pow(take.size / L.size, ease(k / 0.7)) } };
    }
    // Taken straight into the hands; from then on it is held as ever.
    return last && last.stage === "snap" ? hands.hold(c, `hold:${c.who}`, () => ({ take: null, entry: null })) : null;
  }

  function fail(err) {
    broken = err; T = null;
    console.warn("[anim] under-center hands failed and are off:", err);
    return null;
  }
  function safe(f, d, lens) {
    try { return step(f, d, lens); } catch (err) { return fail(err); }
  }

  return {
    step: safe,
    get error() { return broken; },
    get active() { return !!T; },
    // Draws the squad with the stand-in and returns what the ball reads.
    draw(squad, f, d, lens) {
      const u = safe(f, d, lens);
      const men = squad.men;
      if (handed) {
        // The fingers carry on from the stand-in to the real body.
        const me = men && men.get(handed.real.id);
        if (me && me.of === handed.man) { me.of = handed.real; me.seen = handed.real.tick - 1; }
        handed = null;
      }
      squad.update(u ? u.men : d.men);
      if (shaded) { shaded.visible = true; shaded = null; }
      if (u && u.hidden && men) {
        const me = men.get(T.id);
        if (me && me.cast) { shaded = me.cast; shaded.visible = false; }
      }
      return u ? u.d : d;
    },
  };
}
