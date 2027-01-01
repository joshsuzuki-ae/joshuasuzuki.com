// The helmet camera's body motion: the weight of the quarterback's steps
// and the knocks he takes. This file reads the play, hands what it finds to
// one model (shake-model.js) and adds that model's offsets to the drawn
// camera. The view itself, and so where the simulation has him look, is
// never touched. No DOM or WebGL here.
//
// A model is made by createModel() and has
//   reset(seed)      forget everything; `seed` is a whole number per snap
//   step(i, out)     fill `out` with this frame's offsets at full strength
// `out` is zeroed before each step:
//   right, ahead, up   yards, in the frame of the way he looks
//   yaw, pitch, roll   radians; +yaw turns left, +pitch looks up, +roll
//                      leans his head to the left
//   fov                share added to the lens (0.02 is 2% wider)
// The host bounds every channel, scales it by the player's setting and
// eases it in and out. While it is on it stands in for the older weight and
// jolt of feel.js. A model that throws is dropped and the older weight
// comes back.
import { clamp, ease, smooth, wrap, tanOf, fovOf } from "./track.js";
import { createModel } from "./shake-model.js";
import { sacking, tackling, struck, knockFor } from "./measured.js";

export const SHAKE_LEVELS = Object.freeze({ full: 1, reduced: 0.45, off: 0 });
export const CHANNELS = Object.freeze(["right", "ahead", "up", "yaw", "pitch", "roll", "fov"]);

// The most any channel may move: while he can still throw (halfway to
// `free` at a full run), and otherwise.
export const SHAKE_LIMITS = Object.freeze({
  aim: Object.freeze({ right: 0.04, ahead: 0.04, up: 0.06, yaw: 0.02, pitch: 0.03, roll: 0.035, fov: 0 }),
  free: Object.freeze({ right: 0.06, ahead: 0.06, up: 0.1, yaw: 0.08, pitch: 0.09, roll: 0.1, fov: 0 }),
});
const FADE = 0.25; // seconds to come in or go out
const SLOW_GAIN = 0.5; // what is left in full slow motion
// The walk from the huddle covers its yards in about a second and is given
// a sprinter's speed to animate the legs. The head takes it as a walk.
const WALK = { share: 0.2, most: 2.5 };

const zero = () => ({ right: 0, ahead: 0, up: 0, yaw: 0, pitch: 0, roll: 0, fov: 0 });

// What he is doing.
//   line      before the snap
//   drop      the scripted drop, fake or mesh
//   pocket    set, or moving inside the pocket
//   scramble  out of the pocket and still able to throw
//   run       carrying the ball, no throw left
//   watch     the ball is gone
//   down      brought down or slid after running
//   over      any other end of the play
export function shakePhase(s) {
  if (s.phase === "presnap") return "line";
  if (s.phase === "dead") {
    const r = s.result;
    if (r && ((r.kind === "scramble" && !r.td && !r.oob) || (r.kind === "sack" && r.by))) return "down";
    return s.throwInfo || (r && r.kind === "run") ? "watch" : "over";
  }
  if (s.phase !== "live" || !s.ball || s.ball.state !== "held") return "watch";
  if (s.tackle && (sacking(s) || tackling(s) || struck(s))) return "down";
  if (s.qbRunner) return "run";
  if (s.scramble || s.tucked || s.escapeDir || s.outsidePocket) return "scramble";
  if (!s.qbSet) return "drop";
  return "pocket";
}

export function createShake(make = createModel) {
  return {
    model: make(),
    broken: false,
    of: null,
    on: 0, // 0..1, how far in
    gain: 0,
    room: 0, // 0 aim limits .. 1 free limits
    pace: 1, // the pace its strength goes by
    was: "",
    wasSim: "",
    seen: 0,
    yaw: 0,
    pitch: 0,
    live: false,
    idle: null,
    want: 0,
    raw: zero(),
    out: zero(),
    i: {
      dt: 0, // seconds of play this frame, slowed in slow motion
      real: 0, // seconds on the clock
      scale: 1, // how fast play runs
      t: 0, // seconds since the snap
      phase: "line",
      since: 0, // seconds in this phase
      canThrow: false,
      speed: 0, // yards a second (an easy walk's at most before the snap)
      ahead: 0, // of that, along his look
      right: 0, // and to his right
      push: 0, // acceleration along his look, yards a second squared
      pushRight: 0, // and to his right
      effort: 0, // 0 standing .. 1 at a full run, eased; from speed alone
      turn: 0, // radians a second the view turns, + to the left
      tip: 0, // radians a second it tips up
      byHand: false, // the mouse or a thumb turns the view
      pressure: 0, // 0 clean .. 1 about to be hit
      pressureFrom: 0, // radians off his look, + to the left
      near: 99, // yards to the nearest defender
      nearFrom: 0,
      drop: 1, // 0..1 through the drop
      eye: 1.8, // height of his eyes
      fov: 66, // degrees top to bottom, before an upright phone widens it
      aspect: 16 / 9,
      holding: false, // a throw is being wound up
      events: [], // [{ kind, strength, from }] this frame
      s: null, // the simulation, read only
    },
  };
}

function seedOf(s) {
  let h = 2166136261;
  const key = `${s.formation}|${s.concept}|${s.los}|${s.ballX}|${s.down}|${s.togo}`;
  for (let k = 0; k < key.length; k++) h = Math.imul(h ^ key.charCodeAt(k), 16777619);
  return h >>> 0;
}

function clear(h) {
  for (const c of CHANNELS) h.out[c] = h.raw[c] = 0;
}

function rest(h) {
  if (h.live) { clear(h); h.live = false; h.on = 0; }
}

// Another camera has the picture.
export function dropShake(h) {
  if (!h) return;
  rest(h);
  h.idle = null;
}

function broke(h, e) {
  console.error(e);
  h.broken = true;
  h.i.s = null;
  rest(h);
}

function begin(h, s, view) {
  h.of = s.offense || s;
  h.model.reset(seedOf(s));
  h.was = shakePhase(s);
  h.wasSim = s.phase;
  h.seen = s.events ? s.events.length : 0;
  h.yaw = view.yaw;
  h.pitch = view.pitch;
  h.i.since = 0;
  h.i.turn = h.i.tip = h.i.push = h.i.pushRight = h.i.effort = 0;
  h.ax = h.ay = 0;
  h.pace = 1;
  h.simT = s.phase === "presnap" ? 0 : s.t || 0;
  h.vx = s.qb.vx || 0;
  h.vy = s.qb.vy || 0;
  h.room = h.was === "line" || h.was === "drop" || h.was === "pocket" || h.was === "scramble" ? 0 : 1;
  clear(h);
}

const fromOf = (s, view, p, turned = 0) => (p ? wrap(Math.atan2(p.y - s.qb.y, p.x - s.qb.x) - view.yaw - turned) : 0);

function nearest(s) {
  let best = null, d = Infinity;
  for (const p of s.defense || []) {
    const k = Math.hypot(p.x - s.qb.x, p.y - s.qb.y);
    if (k < d) { d = k; best = p; }
  }
  return [best, d];
}

// Events: snap, plant, hitch, climb, go (leaves the pocket), cross (can no
// longer throw), throw, hit (struck as he throws), evade, break (a broken
// tackle), tackle, slide, score, out.
function gather(h, s, view, phase, man) {
  const ev = h.i.events;
  ev.length = 0;
  const add = (kind, strength = 1, from = 0) => ev.push({ kind, strength, from });
  const list = s.events || [];
  if (list.length < h.seen) h.seen = 0;
  if (h.wasSim === "presnap" && s.phase !== "presnap") add("snap");
  for (; h.seen < list.length; h.seen++) {
    const k = list[h.seen].kind;
    if (k === "set") add("plant");
    else if (k === "hitch") add("hitch");
    else if (k === "climb") add("climb");
    else if (k === "scramble") add("go");
    else if (k === "escape") add("evade", 0.6, fromOf(s, view, man));
    else if (k === "miss" && s.qbRunner && s.phase === "live") add("break", 0.8, fromOf(s, view, man));
  }
  if (phase === "run" && h.was !== "run") add("cross");
  if (h.wasSim === "live" && s.phase !== "live" && s.throwInfo) {
    const T = s.throwInfo;
    add("throw", T.type === "bullet" ? 1 : T.type === "touch" ? 0.7 : 0.5);
    if (T.hit) add("hit", 0.9, fromOf(s, view, man));
  }
  const hit = phase === "down" && h.was !== "down" && s.phase === "live" ? sacking(s) || tackling(s) || struck(s) : null;
  if (hit) add("tackle", knockFor(hit), fromOf(s, view, (s.byId && s.byId[hit.by]) || man));
  else if (h.wasSim !== "dead" && s.phase === "dead" && s.result && h.was !== "down") {
    const r = s.result;
    if (r.kind === "scramble" || r.kind === "sack") {
      if (r.td) add("score");
      else if (r.oob) add("out");
      else if (r.by) add("tackle", 1, fromOf(s, view, (s.byId && s.byId[r.by]) || man));
      else if (r.kind === "scramble") add("slide");
    }
  }
}

// Once a frame, after the view has moved. `cut` is a jump to a new shot.
// `turned` is how far head-turn.js has the drawn head off the view.
export function stepShake(h, view, s, ctx, dt, cut, turned = 0) {
  if (h.broken) return;
  const want = SHAKE_LEVELS[ctx.shake] || 0;
  const usable = view.mode !== "sky" && !!s.qb && !ctx.taped && !ctx.film && !(ctx.under > 0);
  const of = s.offense || s;
  const idle = h.idle === of;
  h.idle = usable && !want ? of : null;
  if (!usable || (!want && (!h.live || cut || !(dt > 0)))) {
    rest(h);
    return;
  }
  if (!h.live || h.of !== of || cut) {
    try {
      begin(h, s, view);
    } catch (e) {
      return broke(h, e);
    }
    h.live = true;
    h.on = idle && !cut ? 0 : 1;
    h.gain = h.want = want;
    return;
  }
  if (!(dt > 0)) {
    // Held. Only a change of setting shows.
    if (want !== h.want) {
      const k = h.gain > 0 ? want / h.gain : 0;
      for (const c of CHANNELS) h.out[c] *= k;
      h.gain = h.want = want;
    }
    return;
  }
  h.want = want || h.want;
  const real = Math.min(dt, 0.1);
  h.on = clamp(h.on + (want ? real : -real) / FADE, 0, 1);
  if (want) h.gain += (want - h.gain) * ease(real, 8);
  if (!h.on && !want) { clear(h); h.live = false; return; }

  const i = h.i;
  const scale = s.phase === "live" && ctx.pace > 0 ? clamp(ctx.pace, 0.05, 1) : 1;
  i.real = real;
  i.scale = scale;
  i.dt = real * scale;
  i.t = s.phase === "presnap" ? 0 : s.t || 0;
  const phase = shakePhase(s);
  const [man, d] = nearest(s);
  gather(h, s, view, phase, man);
  i.since = phase === h.was ? i.since + i.dt : 0;
  i.phase = h.was = phase;
  h.wasSim = s.phase;
  i.canThrow = phase === "drop" || phase === "pocket" || phase === "scramble";

  const moving = (s.phase !== "dead" || (s.result && s.result.kind === "run")) && phase !== "down";
  let vx = moving ? s.qb.vx || 0 : 0, vy = moving ? s.qb.vy || 0 : 0;
  if (s.phase === "presnap" && (vx || vy)) {
    const w = Math.min(WALK.share, WALK.most / Math.hypot(vx, vy));
    vx *= w;
    vy *= w;
  }
  const cy = Math.cos(view.yaw + turned), sy = Math.sin(view.yaw + turned);
  i.speed = Math.hypot(vx, vy);
  i.ahead = vx * cy + vy * sy;
  i.right = vx * sy - vy * cy;
  // The simulation steps at 60 Hz whatever the frame rate, so its change
  // of speed is taken over its own time.
  // (The clock starts over at the snap.)
  const simT = s.t || 0;
  if (s.phase === "presnap" || s.phase === "dead" || phase === "down") {
    h.ax *= Math.exp(-i.dt * 12); h.ay *= Math.exp(-i.dt * 12);
    const pre = s.phase === "presnap";
    h.vx = pre ? 0 : vx; h.vy = pre ? 0 : vy; h.simT = pre ? 0 : simT;
  } else if (simT < h.simT) {
    h.vx = vx; h.vy = vy; h.simT = simT;
  } else if (simT > h.simT + 1e-6) {
    const span = simT - h.simT, a = ease(span, 12);
    h.ax += (clamp((vx - h.vx) / span, -30, 30) - h.ax) * a;
    h.ay += (clamp((vy - h.vy) / span, -30, 30) - h.ay) * a;
    h.vx = vx; h.vy = vy; h.simT = simT;
  }
  i.push = h.ax * cy + h.ay * sy;
  i.pushRight = h.ax * sy - h.ay * cy;
  i.effort += (clamp(i.speed / 8, 0, 1.25) - i.effort) * ease(i.dt, 6);
  const k = ease(real, 20);
  i.turn += (clamp(wrap(view.yaw - h.yaw) / real, -8, 8) - i.turn) * k;
  i.tip += (clamp((view.pitch - h.pitch) / real, -4, 4) - i.tip) * k;
  h.yaw = view.yaw;
  h.pitch = view.pitch;
  i.byHand = !ctx.softLook && (i.canThrow || phase === "line");
  const P = s.pressure;
  i.pressure = i.canThrow && P && Number.isFinite(P.ttc) ? 1 - smooth((P.ttc - 0.1) / 1.4) : 0;
  i.pressureFrom = P && P.rusherId ? wrap(P.angle - view.yaw - turned) : 0;
  i.near = Number.isFinite(d) ? d : 99;
  i.nearFrom = fromOf(s, view, man, turned);
  i.drop = s.phase === "presnap" ? 0 : s.qbSet || !s.drop ? 1 : clamp(s.t / Math.max(0.1, s.drop.setTime || 1), 0, 1);
  i.eye = view.z;
  i.fov = view.fov;
  i.aspect = ctx.aspect > 0 ? ctx.aspect : 16 / 9;
  i.holding = !!ctx.holding;
  i.s = s;

  for (const c of CHANNELS) h.raw[c] = 0;
  try {
    h.model.step(i, h.raw);
  } catch (e) {
    return broke(h, e);
  }
  i.s = null;

  // Running hard opens more room, also behind the line.
  const aim = i.canThrow || phase === "line";
  const room = !aim ? 1 : i.canThrow ? 0.5 * smooth((i.effort - 0.5) / 0.5) : 0;
  h.room = room > h.room ? (aim ? h.room + (room - h.room) * ease(real, 10) : room) : Math.max(room, h.room - real / FADE);
  // Slow motion ends at once with the live phase. Strength comes back from
  // it as fast as it does when slow motion ends within that phase.
  h.pace = s.phase === "live" || h.pace === 1 ? scale : h.pace + (1 - h.pace) * ease(real, 16);
  if (s.phase !== "live" && h.pace > 0.995) h.pace = 1;
  const slow = 1 - (1 - SLOW_GAIN) * clamp((1 - h.pace) / 0.8, 0, 1);
  const g = h.gain * smooth(h.on) * slow;
  for (const c of CHANNELS) {
    const most = SHAKE_LIMITS.aim[c] + (SHAKE_LIMITS.free[c] - SHAKE_LIMITS.aim[c]) * h.room;
    const v = h.raw[c];
    h.out[c] = Number.isFinite(v) ? clamp(v, -most, most) * g : 0;
  }
}

// How much of the older weight and jolt is left.
export const shakeLeft = (h) => (h && h.live ? 1 - smooth(h.on) : 1);

export function shakeOn(h, view, out) {
  if (!h || !h.live || view.mode === "sky") return out;
  const o = h.out;
  const cy = Math.cos(out.yaw), sy = Math.sin(out.yaw);
  out.x += o.ahead * cy + o.right * sy;
  out.y += o.ahead * sy - o.right * cy;
  out.z = Math.max(Math.min(out.z, 0.3), out.z + o.up);
  out.yaw += o.yaw;
  out.pitch += o.pitch;
  out.roll += o.roll;
  if (o.fov) out.fov = fovOf(tanOf(out.fov) * (1 + o.fov));
  return out;
}
