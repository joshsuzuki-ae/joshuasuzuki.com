// Where the drawn helmet camera looks before the ball is gone (see
// watch.js). All of it is an offset on the drawn camera: the view itself,
// and so where the simulation is told he looks, is never touched.
//
// - Once a throw is pressed the head sets off toward where it will be
//   caught, so the wait for the release is part of the turn.
// - A run-pass option with a bubble opens toward that side, and a shovel
//   option keeps the defender he reads in the picture. Both only when the
//   page asks (`ctx.opens`, the player's setting for turning at the snap).
//   `ctx.eased` is where the page's own opening turn has put the look, so
//   any other move of it is the player's.
//
// While the view is opened, the man Space throws to and the one lit are
// picked from where the drawn camera looks (openedBy).
//
// At the release watch() takes the offset over, so nothing jumps.
import { DOWNFIELD, DEG, clamp, ease, wrap, tanOf, fovOf } from "./track.js";
import { manAhead } from "./measured.js";
import { TURN, leaveFor, farFor, topFor, swing } from "./watch-turn.js";

// `seat` is how far off the middle the bubble man is held, as a share of
// the half width; `most` the furthest the head opens; `widen` the share
// added to the lens. On a shovel the defender read is held `read` off the
// middle at most, by leaning up to `lean` his way. `home` is the fastest
// an offset is given back. The player has taken the look once it is
// `taken` off where the page left it. Steering against a bubble's opening
// gives up `give` of it per radian, and `reach` bounds the drawn look.
export const OPEN = Object.freeze({ from: 0.1, seat: 0.76, most: 36 * DEG, widen: 0.14, pace: 95 * DEG, push: 5, read: 0.72, lean: 12 * DEG, home: 100 * DEG, reach: 1.45, taken: 0.03, give: 0.5, own: 0.2, speed: 24 });

const AT = { x: 0, y: 0 };
const opens = new WeakMap(); // view -> its offset

// Radians the drawn camera looks off the view before a throw is pressed.
export function openedBy(view) {
  const o = opens.get(view);
  return o && o.live && view.mode !== "sky" && !o.queued ? o.k.x : 0;
}

export function createOpen() {
  return { of: null, kind: "", man: null, side: 0, k: { x: 0, v: 0, a: 0 }, wide: 0, look: 0, own: false, queued: null, leave: 0, top: TURN.top, live: false, page: 0, back: 0, holds: false, held: 0, from: 1, was: 0 };
}

function clear(o) {
  o.of = null;
  o.kind = "";
  o.man = null;
  o.k.x = o.k.v = o.k.a = o.wide = 0;
  o.own = o.live = false;
  o.queued = null;
}

// Half the width of the picture through lens `fov`, as view.js widens it
// on an upright screen.
export function roomOf(fov, aspect) {
  const a = aspect > 0 ? aspect : 16 / 9;
  let t = tanOf(fov);
  if (a < 1) {
    const wider = tanOf(54) / (tanOf(66) * a);
    if (wider > 1) t = Math.max(t, Math.min(tanOf(98), t * wider));
  }
  return Math.atan(t * a);
}

const offOf = (x, y, fx, fy) => wrap(Math.atan2(y - fy, x - fx) - DOWNFIELD);

// Which way this snap opens, from the play's own reads.
function begin(o, s, ctx, look) {
  clear(o);
  o.of = s.offense || s;
  o.look = look;
  o.page = ctx.look ? ctx.look.yaw : look;
  o.back = o.held = 0;
  o.holds = false;
  const d = s.drop;
  if (!ctx.opens || !d || !d.rpo || d.run || s.noPass || !s.reads || !s.byId || s.t > 0.3) return;
  // (An upright screen has an opening turn of its own.)
  if (Math.abs(look) > OPEN.own || (ctx.aspect > 0 && ctx.aspect < 0.75)) return;
  if (d.shovel) {
    const key = s.conflictId && s.byId[s.conflictId];
    if (key) {
      o.kind = "shovel";
      o.man = key;
      o.side = Math.sign(offOf(key.x, key.y, s.qb.x, s.qb.y));
    }
    return;
  }
  for (let i = 0; i < s.reads.length; i++) {
    const p = s.byId[s.reads[i].id];
    if (!p || p.routeKey !== "bubble" || p.status === "blocking") continue;
    o.kind = "bubble";
    o.man = p;
    o.side = Math.sign(offOf(p.x, p.y, s.qb.x, s.qb.y));
    return;
  }
}

// Where a queued throw to `p` will come down, about.
function catchAt(s, p, wait) {
  const far = Math.hypot(p.x - s.qb.x, p.y - s.qb.y);
  const flight = clamp(0.15 + far / OPEN.speed, 0.25, 2.5);
  const T = wait + flight;
  if (!manAhead(s, p, T, AT)) {
    AT.x = p.x + (p.vx || 0) * T;
    AT.y = p.y + (p.vy || 0) * T;
  }
  return flight;
}

// Whether he has left the throw behind.
function gone(s, ctx) {
  if (s.qbRunner || s.scramble || s.tucked || s.escapeDir || s.tackle) return true;
  if (ctx.asked && ctx.asked !== "steer") return true;
  const f = s.free;
  if (f && (f.broke != null || Number.isFinite(f.firstBroke))) return true;
  const mv = s.moveInput;
  return ctx.asked === "steer" && !!mv && !!mv.manual && !!(mv.x || mv.y);
}

// Once a frame, after the view has moved. `f` is feel.js's state.
export function stepOpen(f, view, s, ctx, dt, kit) {
  const o = (f.open ||= createOpen());
  if (opens.get(view) !== o) opens.set(view, o);
  if (view.mode === "sky" || !s.qb || kit.keep || s.phase === "presnap") return clear(o);
  if (f.jumped) clear(o);
  if (!(dt > 0)) return;
  const look = wrap(view.yaw - DOWNFIELD);
  if (o.of !== (s.offense || s)) begin(o, s, ctx, look);
  const k = o.k;
  let want = 0;
  let wide = 0;
  let top = OPEN.home;
  let push = OPEN.push;
  let direct = false;
  const q = kit.aim && s.phase === "live" && s.throwQueue && s.byId ? s.byId[s.throwQueue.id] : null;
  // A throw pressed during a play fake is left to the fake's own turn,
  // whether or not that turn is switched on.
  const d = s.drop;
  const faking = !!(f.turn && f.turn.live) || (!!q && !!d && d.fake > 0 && !(d.mesh || d.run || d.rpo || d.option || d.shovel) && (s.throwQueue.t0 ?? s.t) < Math.max(d.setTime || 0, d.fake + 1.2));
  if (kit.aim && s.phase === "live" && !faking && s.ball && s.ball.state === "held") {
    const room = roomOf(view.fov, ctx.aspect);
    if (q) {
      const wait = Math.max(0, (Number.isFinite(s.throwQueue.releaseT) ? s.throwQueue.releaseT : s.t + 0.15) - s.t);
      const flight = catchAt(s, q, wait);
      // (As watch() does, a man right beside him is watched up the field.)
      const near = Math.hypot(AT.x - view.x, AT.y - view.y);
      const up = Math.max(0, 5 - near);
      const to = offOf(AT.x, AT.y + (up * up) / 5, view.x, view.y);
      if (o.queued !== q.id) {
        o.queued = q.id;
        // (A throw called off leaves the head where it has got to.)
        o.holds = false;
        const off = wrap(look + k.x - to);
        o.leave = leaveFor(off, wait + flight, flight, room, ctx.calm);
        o.top = topFor(Math.abs(off) - farFor(room), wait + flight * TURN.due, ctx.calm, room);
      }
      want = wrap(to + o.leave - look);
      // Never back away from him once he is inside the slack.
      if ((want - k.x) * o.leave > 0) want = k.x;
      top = o.top;
      push = TURN.push;
      wide = o.wide;
    } else {
      o.queued = null;
      const asked = ctx.look ? ctx.look.yaw : look;
      if (o.kind && !o.own) {
        if (Number.isFinite(ctx.eased)) o.page = ctx.eased;
        if (Math.abs(asked - o.page) > OPEN.taken || gone(s, ctx)) {
          o.own = true;
          o.holds = !gone(s, ctx);
          o.held = o.from = k.x;
          o.was = o.page;
        }
      }
      if (o.holds && gone(s, ctx)) o.holds = false;
      if (o.holds) {
        // Taken over by the player, the offset stays as it was, so the
        // picture answers his hand one for one and stops when he does.
        // On a bubble, turning back gives some of it up as he goes.
        const by = o.side * (asked - o.was);
        o.was = asked;
        if (o.kind === "bubble") {
          let h = Math.abs(o.held);
          if (by < 0) h = Math.max(0, h + by * OPEN.give);
          o.held = o.side * h;
        }
        // (Never further round than a head turns.)
        const lim = Math.max(OPEN.reach, Math.abs(asked));
        k.x = want = clamp(asked + o.held, -lim, lim) - asked;
        k.v = 0;
        if (o.kind === "bubble" && o.from) wide = (OPEN.widen * want) / o.from;
        direct = true;
      }
      if (o.kind === "shovel" && !o.own) {
        // What the page has turned is taken straight back off.
        const back = -clamp(look - o.look, -0.7, 0.7);
        k.x += back - o.back;
        o.back = back;
      }
      if (o.kind && !o.own && s.t >= OPEN.from) {
        const p = o.man;
        const at = offOf(p.x + (p.vx || 0) * 0.3, p.y + (p.vy || 0) * 0.3, view.x, view.y);
        if (o.kind === "bubble") {
          wide = OPEN.widen;
          const r = roomOf(fovOf(tanOf(view.fov) * (1 + wide)), ctx.aspect);
          const seat = Math.atan(OPEN.seat * Math.tan(r));
          want = o.side * clamp(o.side * at - seat, 0, OPEN.most) - look;
        } else {
          // Only as far toward him as keeps him well inside the picture.
          const seat = Math.atan(OPEN.read * Math.tan(room));
          want = o.side * clamp(o.side * at - seat, 0, OPEN.lean) - look;
        }
        top = OPEN.pace * (ctx.calm ? 0.7 : 1);
      }
    }
  } else o.queued = null;
  if (want === 0 && k.x === 0 && k.v === 0 && o.wide === 0 && wide === 0) {
    o.live = false;
    return;
  }
  if (!direct) {
    swing(k, want, 0, dt, Math.max(top, Math.min(Math.abs(k.v), TURN.narrow)), push);
    if (want === 0 && Math.abs(k.x) < 1e-3 && Math.abs(k.v) < 0.02) k.x = k.v = 0;
  }
  o.wide += (wide - o.wide) * ease(dt, 3.5);
  if (wide === 0 && o.wide < 1e-3) o.wide = 0;
  o.live = k.x !== 0 || o.wide !== 0;
}

export function openOn(o, view, out) {
  if (!o || !o.live || view.mode === "sky") return out;
  out.yaw += o.k.x;
  if (o.wide) out.fov = fovOf(tanOf(out.fov) * (1 + o.wide));
  return out;
}

// Hands the offset to the view as watch() takes over. Returns the speed it
// was turning at.
export function takeOpen(o, view, s) {
  if (!o || o.of !== (s.offense || s) || (!o.live && !o.k.v)) return 0;
  view.yaw += o.k.x;
  if (o.wide) view.fov = fovOf(tanOf(view.fov) * (1 + o.wide));
  const v = o.k.v;
  o.k.x = o.k.v = o.k.a = o.wide = 0;
  o.live = false;
  o.own = true;
  o.held = 0;
  o.holds = false;
  return v;
}
