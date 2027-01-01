// The quarterback's head through a play-action fake. He turns away from
// the defense to sell the handoff and comes back round to find his
// receivers. This file reads the play, hands it to one model
// (head-turn-model.js) and adds that model's turn to the drawn camera. The
// view itself, and so where the simulation has him look, is never touched.
// No DOM or WebGL here.
//
// A model is made by createModel() and has
//   begin(play)    once a snap, at the snap. Returns false to leave this
//                  play alone. `play` is described in playOf().
//   step(i, out)   each frame. Fills `out`, which is reset first:
//     yaw    radians the head points off downfield, + to the left, when
//            the player looks straight ahead. Not wrapped: a full turn
//            round ends at 2π or -2π.
//     on     0..1, how far the turn has the head
//     look   0..1, the share of the player's own look that still moves
//            the head while `on` is 1
//     pitch  radians added, + up
//     roll   radians added, + leans left
//     fov    share added to the lens
//     done   true once the turn is over
//     home   where yaw ends: 0, or 2π or -2π for a full turn round
//   hurry(why, left, speed)   optional. Seconds to come home in when the
//            turn is cut short ("throw", "move", "choose", "down", "off").
//            `left` is how far off home the head is, in radians.
// The drawn head points at yaw + look * (1 - on * (1 - share)).
import { DOWNFIELD, DEG, clamp, wrap, tanOf, fovOf } from "./track.js";
import { createModel } from "./head-turn-model.js";
import { DROPS } from "../../../js/sim/offense.js";
import { struggleOf, dropPathAt } from "./measured.js";
import { spareSide } from "../../../js/gameday/laid-lane.js";

export const TURN_LEVELS = Object.freeze({ full: 1, reduced: 0.5, off: 0 });
export const TURN_LIMITS = Object.freeze({ pitch: 0.3, roll: 0.06, fov: 0.12 });
// Coming home early: the least and most seconds, and the mean speed aimed
// for (radians a second).
export const HURRY = Object.freeze({
  throw: Object.freeze({ least: 0.2, most: 0.55, speed: 340 * DEG }),
  move: Object.freeze({ least: 0.25, most: 0.6, speed: 310 * DEG }),
  choose: Object.freeze({ least: 0.25, most: 0.6, speed: 310 * DEG }),
  down: Object.freeze({ least: 0.3, most: 0.65, speed: 280 * DEG }),
  off: Object.freeze({ least: 0.25, most: 0.6, speed: 310 * DEG }),
});
const LATE = 0.2; // seconds after the snap past which no turn begins
const TAU = Math.PI * 2;

const zero = () => ({ yaw: 0, home: 0, on: 0, look: 1, pitch: 0, roll: 0, fov: 0, done: false });
const reset = (o) => { o.yaw = o.home = o.on = o.pitch = o.roll = o.fov = 0; o.look = 1; o.done = false; return o; };
// +1 is to the left in yaw, which is -x on the field.
const leftOf = (x) => (x ? -Math.sign(x) : 0);

// Whether this snap has a fake he turns for.
export function fakes(s) {
  const d = s && s.drop;
  return !!d && d.fake > 0 && !(d.mesh || d.run || d.rpo || d.option || d.shovel) && !!s.qb && !s.noPass;
}

export function createTurn(make = createModel) {
  return {
    model: make(),
    broken: false,
    of: null, // the snap last seen
    live: false, // a turn is under way
    why: "", // what cut it short
    home: null,
    t: 0,
    end: 0,
    off: 0, // radians added to the yaw, unwrapped
    speed: 0,
    on: 0,
    pitch: 0,
    roll: 0,
    fov: 0,
    raw: zero(),
    play: null,
    // What the renderers are told (turnTold).
    way: 0,
    told: { on: 0, yaw: 0, side: 0, way: 0, speed: 0, t: 0, fake: 0, kind: "", cut: "" },
    i: {
      t: 0, // seconds since the snap, between simulation steps
      dt: 0, // seconds of play this frame
      look: 0, // the player's own look off downfield, radians
      lookRate: 0, // radians a second
      byHand: true, // the mouse or a thumb has the look
      back: null, // { yaw, far } of the back from the camera, yaw off downfield
      s: null, // the simulation, read only
    },
  };
}

function backOf(s) {
  const rb = s.byRole && s.byRole.rb;
  return rb || (s.offense || []).find((p) => p.pos === "RB") || null;
}

// The side the back is drawn going by on, in x. It is the side the new
// renderer gives him (sideFor in qb/gfx/anim/lanes.js).
export function passSide(s, rb) {
  // Where the simulation lays the fake out itself (s.playAction), he goes
  // by on the side it meets him on. One who crosses in front of him is
  // met on the side he comes from.
  const F = s.playAction;
  if (F && (F.side === 1 || F.side === -1) && (rb ? F.rb === rb.id : F.rb == null)) return rb && F.cross ? -F.side : F.side;
  // With nobody to block in a pocket it shapes, he goes where it sends him.
  const spare = rb && s.qbStart ? spareSide(s, rb) : 0;
  if (spare) return spare;
  const from = s.qbStart || s.qb, to = s.dropTarget || from;
  if (!rb) return s.bootSide ? -Math.sign(s.bootSide) : Math.sign(s.dir || 1);
  const home = rb.home || rb, route = rb.route || {};
  const mid = s.bootSide ? from.x : to.x;
  let aim = Math.abs(home.x - mid) > 0.5 ? home.x - mid : 0;
  if (!aim && rb.block) {
    let blitz = 0, chase = 0;
    for (const d of s.defense || []) {
      if (!d.rush || d.rush.freeAt === undefined) continue;
      if (d.id === rb.block.rusherId) { aim = d.rush.side || 0; break; }
      if (d.pos !== "DL" && d.pos !== "EDGE") blitz += d.rush.side || 0;
      if (d.rush.chaseFake) chase = d.rush.side || 0;
    }
    const meets = 0.45 + Math.max(0, from.y - 1 - home.y) / 8;
    if (!aim && s.bootSide) aim = chase && s.drop.fake > meets - 0.2 ? chase : -s.bootSide;
    aim = aim || blitz;
  }
  if (!aim) for (const w of route.pts || []) if (!w.window && Math.abs(w.x - home.x) > 0.2) { aim = w.x - home.x; break; }
  if (!aim && s.bootSide) aim = -s.bootSide;
  return Math.sign(aim || route.side || rb.alignSide || 1);
}

// Where the first read will be `far` yards into his route, seen from
// about where he is as the fake ends.
function readBearing(s, far = 8) {
  const a = s.qbStart || s.qb, b = s.dropTarget || a;
  const from = dropPathAt(s, (s.drop && s.drop.fake) || 0) || { x: a.x + (b.x - a.x) * 0.2, y: a.y + (b.y - a.y) * 0.4 };
  for (const r of s.reads || []) {
    const p = s.byId && s.byId[r.id];
    if (!p || !p.route || p.block || p.status === "blocking") continue;
    let x = p.x, y = p.y, left = far;
    const pts = p.route.pts || [];
    for (let k = p.route.idx || 0; k < pts.length && left > 0; k++) {
      const d = Math.hypot(pts[k].x - x, pts[k].y - y);
      if (d >= left) { x += ((pts[k].x - x) * left) / d; y += ((pts[k].y - y) * left) / d; break; }
      left -= d; x = pts[k].x; y = pts[k].y;
    }
    return wrap(Math.atan2(Math.max(from.y + 4, y) - from.y, x - from.x) - DOWNFIELD);
  }
  return 0;
}

// What a model knows of the play.
export function playOf(s, view, ctx, level) {
  const d = s.drop;
  const under = s.formDef && s.formDef.qb ? s.formDef.qb === "center" : (s.qbStart || s.qb).y > s.los - 2.2;
  const rb = backOf(s);
  const key = s.dropKey || "";
  const kind = d.boot ? "boot" : key === "paQuick" || (!key && d.setTime < 1.8) ? "quick" : key === "paLong" ? "long" : "deep";
  const play = {
    kind, // "boot", "deep", "long" or "quick"
    stance: under ? "center" : "gun",
    fake: d.fake, // seconds the fake lasts
    setTime: d.setTime || d.fake + 1, // seconds until he is set
    snap: under ? 0.14 : 0.3, // seconds until the ball is in his hands
    side: leftOf(passSide(s, rb)), // +1 the back goes by on his left, -1 on his right
    boot: leftOf(s.bootSide || 0), // +1 he boots to his left, -1 right, 0 no boot
    read: readBearing(s), // radians off downfield of the first read
    look: wrap(view.yaw - DOWNFIELD), // the player's look at the snap
    aspect: ctx.aspect > 0 ? ctx.aspect : 16 / 9,
    level, // "full" or "reduced"
    gain: TURN_LEVELS[level],
    trick: !!(s.playDef && (s.playDef.trick || s.playDef.runAction)),
    rb, // the back, or null
    s,
  };
  const was = s.physics === 2 && DROPS[key] ? DROPS[key].fake : 0;
  if (was > 0 && d.fake > was) play.later = d.fake - was; // seconds later than the fake TURNS was fitted to
  return play;
}

function clear(h) {
  h.live = false;
  h.why = "";
  h.home = null;
  h.way = h.end = h.off = h.speed = h.on = h.pitch = h.roll = h.fov = 0;
  h.play = null;
  h.i.s = h.i.back = null;
}

export function dropTurn(h) {
  if (h && h.live) clear(h);
}

function broke(h, e) {
  console.error(e);
  h.broken = true;
  clear(h);
}

// What cuts the turn short, or "". `ctx.asked` is a press kept for later
// ("away", "run", "scramble"), "choose" in the scramble choice, or "steer"
// when movement follows the view.
function cutShort(s, ctx) {
  if (s.phase === "dead" || (s.tackle && struggleOf(s))) return s.throwInfo ? "throw" : "down";
  if (s.phase !== "live" || !s.ball || s.ball.state !== "held" || s.throwQueue || ctx.holding || ctx.asked === "away") return "throw";
  if (ctx.asked === "choose" || (ctx.pace > 0 && ctx.pace < 0.95)) return "choose";
  if (s.qbRunner || s.scramble || s.tucked || s.escapeDir || s.climbs || (ctx.asked && ctx.asked !== "steer")) return "move";
  const mv = s.moveInput, steered = !!mv && !!mv.manual && !!(mv.x || mv.y);
  // Going with a boot's roll is the boot. Movement tied to the view can't
  // be read while the view is turned.
  const along = steered && ctx.asked !== "steer" && !!s.drop.boot && !!s.bootSide && mv.x * s.bootSide > 0 && mv.y >= -0.2;
  if (along) return "";
  const f = s.free;
  if (s.bootPlanted) return "move";
  if (f && (f.broke != null || Number.isFinite(f.firstBroke))) return "move";
  return steered && !s.blind && s.t >= s.drop.fake ? "move" : "";
}

// The way home: the speed he had dies away while a brisk, even turn takes
// over, quicker to start than to stop. Shares of the time spent starting
// and stopping.
const RISE = 0.3, FALL = 0.5;
const ramp = (u) => u * u * u * (1 - u / 2); // distance under a smoothstep
function homeFrom(e, v, T) {
  let C = Math.min(T * 0.6, 0.3);
  // Carrying on toward home covers most of the way at most.
  if (v * e < 0) C = clamp((2.4 * Math.abs(e)) / Math.abs(v), 0.02, C);
  const carry = (v * C) / 3;
  return { e, C, carry, rest: -e - carry, T };
}
function homeAt(m, t) {
  if (t >= m.T) return 0;
  const c = Math.min(1, t / m.C), u = t / m.T;
  let d;
  if (u < RISE) d = RISE * ramp(u / RISE);
  else if (u < 1 - FALL) d = u - RISE / 2;
  else d = 1 - RISE / 2 - FALL / 2 - FALL * ramp((1 - u) / FALL);
  return m.e + m.carry * (1 - (1 - c) ** 3) + (m.rest * d) / (1 - RISE / 2 - FALL / 2);
}

function hurryHome(h, why) {
  // A turn that unwinds goes back the way it came. A full turn round takes
  // the nearer way, leaning to the way he is already turning and to the
  // way the turn was going to end.
  const lean = h.off + h.speed * 0.15 + (h.end - h.off) * 0.2;
  const to = h.end ? Math.round(lean / TAU) * TAU : 0;
  const left = h.off - to;
  const H = HURRY[why];
  let T = clamp(Math.abs(left) / H.speed + 0.1, H.least, H.most);
  if (h.model.hurry) {
    const own = h.model.hurry(why, left, h.speed);
    if (Number.isFinite(own) && own > 0) T = clamp(own, 0.1, 1);
  }
  h.why = why;
  h.home = { to, t: 0, T, move: homeFrom(left, clamp(h.speed, -12, 12), T), on: h.on, pitch: h.pitch, roll: h.roll, fov: h.fov };
}

const num = (v, most) => (Number.isFinite(v) ? clamp(v, -most, most) : 0);

// Once a frame, after the view has moved. `cut` is a jump to a new shot.
export function stepTurn(h, view, s, ctx, dt, cut) {
  if (h.broken) return;
  const level = ctx.turn;
  const want = TURN_LEVELS[level] || 0;
  const of = s.offense || s;
  if (view.mode === "sky" || !s.qb || ctx.taped || ctx.film || ctx.under > 0) {
    if (s.phase !== "presnap") h.of = of;
    return dropTurn(h);
  }
  if (s.phase === "presnap") {
    h.of = null;
    return dropTurn(h);
  }
  if (h.of !== of) {
    clear(h);
    h.of = of;
    if (!want || s.phase !== "live" || !(s.t <= LATE) || !fakes(s)) return;
    try {
      h.play = playOf(s, view, ctx, level);
      if (h.model.begin(h.play) === false) return clear(h);
    } catch (e) {
      return broke(h, e);
    }
    h.live = true;
    h.t = 0;
    h.i.look = h.play.look;
    h.i.lookRate = 0;
  } else if (cut && h.live) return clear(h);
  if (!h.live || !(dt > 0)) return;

  try {
    const real = Math.min(dt, 0.1);
    const scale = s.phase === "live" && ctx.pace > 0 ? clamp(ctx.pace, 0.05, 1) : 1;
    const was = h.off;
    const why = want ? cutShort(s, ctx) : "off";
    // A throw outranks a step.
    if (why && (!h.home || (why === "throw" && h.why === "move"))) hurryHome(h, why);
    if (h.home) {
      const m = h.home;
      m.t += real;
      if (m.t >= m.T) return clear(h);
      h.off = m.to + homeAt(m.move, m.t);
      const k = 1 - m.t / m.T, e = k * k * (3 - 2 * k);
      h.on = m.on * e; h.pitch = m.pitch * e; h.roll = m.roll * e; h.fov = m.fov * e;
      h.t += real * scale;
    } else {
      const i = h.i, o = reset(h.raw);
      const t = Math.max(h.t, (s.t || 0) + clamp(ctx.lead || 0, 0, 0.05));
      i.dt = t - h.t;
      i.t = h.t = t;
      const look = wrap(view.yaw - DOWNFIELD);
      i.lookRate = (look - i.look) / real;
      i.look = look;
      i.byHand = !ctx.softLook;
      const rb = h.play.rb;
      i.back = rb ? { yaw: wrap(Math.atan2(rb.y - view.y, rb.x - view.x) - DOWNFIELD), far: Math.hypot(rb.x - view.x, rb.y - view.y) } : null;
      i.s = s;
      h.model.step(i, o);
      i.s = null;
      if (o.done) return clear(h);
      h.on = Number.isFinite(o.on) ? clamp(o.on, 0, 1) : 0;
      const share = Number.isFinite(o.look) ? clamp(o.look, 0, 1) : 1;
      h.end = Math.round(num(o.home, 2 * TAU) / TAU) * TAU;
      h.off = num(o.yaw, 2 * TAU) - h.on * (1 - share) * look;
      h.pitch = num(o.pitch, TURN_LIMITS.pitch);
      h.roll = num(o.roll, TURN_LIMITS.roll);
      h.fov = num(o.fov, TURN_LIMITS.fov);
    }
    h.speed = (h.off - was) / real;
    if (!h.way && Math.abs(h.off) > 0.05) h.way = Math.sign(h.off);
  } catch (e) {
    broke(h, e);
  }
}

export const turning = (h) => !!h && h.live && (h.off !== 0 || h.pitch !== 0 || h.roll !== 0 || h.fov !== 0);

export function turnOn(h, view, out) {
  if (!turning(h) || view.mode === "sky") return out;
  out.yaw += wrap(h.off);
  out.pitch += h.pitch;
  out.roll += h.roll;
  if (h.fov) out.fov = fovOf(tanOf(out.fov) * (1 + h.fov));
  return out;
}

// What a renderer may read while the head is turned, or undefined.
//   on     0..1
//   yaw    radians added to the drawn yaw, wrapped
//   speed  radians a second it is turning, + left
//   side   +1 the back goes by on his left, -1 right
//   way    +1 the head opened to the left, -1 right
//   t, fake, kind
//   cut    "" or what cut the turn short
export function turnTold(h) {
  if (!turning(h)) return undefined;
  const o = h.told;
  o.on = h.on; o.yaw = wrap(h.off); o.speed = h.speed; o.side = h.play.side; o.t = h.t; o.fake = h.play.fake; o.kind = h.play.kind; o.way = h.way; o.cut = h.why;
  return o;
}
