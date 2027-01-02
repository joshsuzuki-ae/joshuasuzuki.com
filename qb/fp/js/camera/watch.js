// The helmet camera once the ball is gone (see feel.js). It watches the
// play the way an operator would: one planned turn onto the catch, one lens
// chosen for how far away it is, a tilt that keeps a high throw in the
// picture, a gentle rise on deeper throws and a small lean round the men
// standing in the way.
import { arcAt } from "../../../js/gameday/interpolate.js";
import { clamp, lerp, smooth, ease, wrap, tanOf, fovOf, who, settleFrom, trackSet, trackPlan, trackTo } from "./track.js";
import { wasSeated } from "./free-scramble.js";
import { struggleOf } from "./measured.js";
import { createFollow, followOn, holdOf, restYaw, restOn, holdLens, holdPitch } from "./watch-follow.js";
import { TURN, leaveFor, farFor, topFor, setOff, swing, openFor } from "./watch-turn.js";
import { takeOpen } from "./watch-open.js";
import { LEAN, createSight, leanFor, aimLean, leanTo, leaning, stepLean, leanNow } from "./watch-sight.js";
import { RUN, OUTSIDE, createRun, handedOff, startRun, stepRun, breakOut, leadOut } from "./watch-run.js";
import { createClearing, startClearing, stepClearing, clearingTime, settleRise } from "./watch-clear.js";
import { stepAhead } from "./watch-ahead.js";

// ------------------------------------------------------------ the lens

// The lens for watching a man `far` yards off: he fills about `fill` of the
// picture's height, between `tight` and `wide` degrees.
export const WATCH = Object.freeze({ fill: 0.118, tight: 37, wide: 60, close: 66, body: 2.05, seat: 0.1, chest: 1.15 });
export function watchLens(far) {
  const half = WATCH.body / (2 * WATCH.fill);
  // (Eased toward the limits, so a runner going away doesn't stop the zoom dead.)
  const want = Math.log(half / Math.max(2, far));
  const lo = Math.log(tanOf(WATCH.tight));
  const hi = Math.log(tanOf(WATCH.wide));
  const mid = (lo + hi) / 2;
  const span = (hi - lo) / 2;
  const fov = fovOf(Math.exp(mid + span * Math.tanh((want - mid) / span)));
  // Right beside him the whole man needs the pocket's lens.
  return lerp(fov, WATCH.close, 1 - smooth((far - 3) / 6));
}

// ------------------------------------------------------------ seeing over men

// How far the view may rise over his eyes to see the catch past the men in
// between, by how far the ball was thrown. Nothing for a throw inside
// `none` yards, `short` at `near`, `most` in all (the deep ball's rise
// included) from `full` on. A short throw is watched from his own eyes
// until it is caught (watch-clear.js).
export const OVER = Object.freeze({ most: 1.2, short: 0.8, none: 13, near: 17, full: 24, top: 2.1, see: 1.3, core: 0.35, edge: 0.9, gap: 2.6, from: 0.3, room: 1.15 });

// The eye height that sees a point `see` high at (x, y) over everyone
// between, looking `ahead` seconds on.
export function clearHeight(s, ex, ey, ez, x, y, skip, ahead = 0) {
  const dx = x - ex;
  const dy = y - ey;
  const far = Math.hypot(dx, dy);
  if (far < 5) return ez;
  let need = ez;
  for (let side = 0; side < 2; side++) {
    const list = side ? s.defense : s.offense;
    if (!list) continue;
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      if (p === s.qb || p.id === skip || p.down > 0) continue;
      const px = p.x + (p.vx || 0) * ahead - ex;
      const py = p.y + (p.vy || 0) * ahead - ey;
      let along = (px * dx + py * dy) / far;
      if (along < OVER.from || along > far - OVER.gap) continue;
      let off = Math.abs(px * dy - py * dx) / far;
      if (along < OVER.room) {
        const out = OVER.room / Math.max(0.3, Math.min(OVER.room, Math.hypot(px, py)));
        along *= out;
        off *= out;
      }
      if (off > OVER.edge) continue;
      const t = along / far;
      const z = (OVER.top - OVER.see * t) / (1 - t);
      if (z <= ez) continue;
      const k = (1 - smooth((off - OVER.core) / (OVER.edge - OVER.core))) * smooth((far - OVER.gap - along) / 0.6);
      need = Math.max(need, ez + (Math.min(z, ez + 3) - ez) * k);
    }
  }
  return need;
}
// How a rise is taken: over `share` of the flight, between `least` and
// `most` seconds, and never climbing much faster than `pace` yards a
// second (`brisk` for a blocked look on a short flight). It sets off with
// a little `push`. `after` is the furthest the page's own lift after the
// whistle carries it.
export const CLEAR = Object.freeze({ share: 0.85, least: 0.8, most: 1.8, pace: 1.4, brisk: 1.8, push: 5, after: 1.5 });
const riseTime = (climb, flight) => Math.max(clamp(flight * CLEAR.share, CLEAR.least, CLEAR.most), (1.875 * Math.abs(climb)) / lerp(CLEAR.brisk, CLEAR.pace, smooth((flight - 0.8) / 0.8)));

export const overLimit = (far) => lerp(OVER.short, OVER.most, smooth((far - OVER.near) / (OVER.full - OVER.near))) * smooth((far - OVER.none) / (OVER.near - OVER.none));

// ------------------------------------------------------------ after the release

const ARC = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 };

// Where a throw sits in the picture, as shares of the half height: the ball
// no higher than `top`, the receiver's feet no lower than `feet` (the
// facemask's upper bar crosses at about 0.6 under the middle).
export const ARC_ROOM = Object.freeze({ top: 0.72, feet: 0.55, widen: 18, most: 0.26 });

// How a throw's arc sits in the picture from (ex, ey, ez). Returns the lens
// to watch it through and, along the flight, how far to tilt up for it.
function planArc(b, ex, ey, ez, wider, lens) {
  const far = Math.hypot(b.target.x - ex, b.target.y - ey);
  const low = Math.atan2(0.2 - ez, Math.max(2, far));
  const N = 24;
  const el = new Float64Array(N + 1);
  let top = -1;
  const known = b.T > 0 && b.from && Number.isFinite(b.vz0) && Number.isFinite(b.releaseT);
  for (let i = 0; i <= N; i++) {
    const t = (i / N) * (b.T || 1);
    if (known && arcAt(b, b.releaseT + t, ARC)) {
      const d = Math.hypot(ARC.x - ex, ARC.y - ey);
      // (Right out of his hand the ball is nobody's to follow.)
      el[i] = lerp(low, Math.atan2(ARC.z - ez, Math.max(1, d)), smooth((d - 3) / 6) * smooth((t - 0.1) / 0.3));
    } else el[i] = low;
    top = Math.max(top, el[i]);
  }
  // Widen part of the way toward holding the whole arc.
  const span = Math.min(1.6, Math.max(0, top - low));
  const fit = fovOf(Math.tan(span / 2) / ((ARC_ROOM.top + ARC_ROOM.feet) / 2) / wider);
  const fov = clamp(Math.max(lens, Math.min(fit, lens + ARC_ROOM.widen + 8 * smooth((span - 0.5) / 0.25))), WATCH.tight, 66);
  // A long, high throw is watched wide and closed in on as it comes down.
  const land = (b.T || 0) > 2.2 ? Math.max(lens, fov - 12) : fov;
  const tilt = new Float64Array(N + 1);
  for (let i = 0; i <= N; i++) {
    const t = tanOf(lerp(fov, land, smooth((i / N - 0.5) / 0.3))) * wider;
    const rest = restPitch(ez, far, Math.atan(t));
    const most = Math.max(0, low + Math.atan(ARC_ROOM.feet * t) - rest);
    tilt[i] = clamp(el[i] - Math.atan(ARC_ROOM.top * t) - rest, 0, Math.min(most, ARC_ROOM.most));
  }
  // One unhurried lift and fall: reach ahead of the ball and round it off.
  const wide = new Float64Array(N + 1);
  for (let i = 0; i <= N; i++) {
    let m = 0;
    for (let j = Math.max(0, i - 2); j <= Math.min(N, i + 6); j++) m = Math.max(m, tilt[j]);
    wide[i] = m;
  }
  const out = new Float64Array(N + 1);
  for (let i = 0; i <= N; i++) {
    let sum = 0;
    let wsum = 0;
    for (let j = -4; j <= 4; j++) {
      const w = Math.exp(-(j * j) / 8);
      sum += w * wide[clamp(i + j, 0, N)];
      wsum += w;
    }
    out[i] = (sum / wsum) * (1 - smooth((i / N - 0.75) / 0.25));
  }
  return { fov, land, tilt: out, N, T: b.T || 1, at: Number.isFinite(b.releaseT) ? b.releaseT : 0 };
}
function tiltAt(arc, t) {
  if (!arc) return 0;
  const u = clamp((t - arc.at) / arc.T, 0, 1) * arc.N;
  const i = Math.min(arc.N - 1, Math.floor(u));
  return lerp(arc.tilt[i], arc.tilt[i + 1], u - i);
}
// The pitch that seats a man `far` off a little under the middle.
const restPitch = (ez, far, half) => clamp(Math.atan2(WATCH.chest - ez, Math.max(2.5, far)) + Math.atan(WATCH.seat * smooth((far - 4) / 10) * Math.tan(half)), -0.4, 0.3);

// The same, tilted down far enough to keep the feet of a man `near` off
// inside the picture.
const FEET = 0.86;
function framedPitch(ez, far, near, half) {
  const rest = restPitch(ez, far, half);
  const low = Math.atan2(0.1 - ez, Math.max(1.5, near)) + Math.atan(FEET * Math.tan(half));
  return low < rest ? Math.max(low, Math.min(rest, -0.3)) : rest;
}

// How long a planned turn onto a man takes, never peaking much past
// TURN.top unless he is well outside the picture.
export function turnTime(off, flight, half) {
  const a = Math.abs(off);
  let T = 0.45 + 0.5 * Math.sqrt(a);
  const out = smooth((a - half * 0.55) / (half * 0.8));
  const due = Math.max(0.4, flight * lerp(1.05, 0.8, out));
  T = Math.min(T, Math.max(due, lerp(0.7, 0.5, out)));
  return Math.max(T, (1.875 * a) / lerp(TURN.top, TURN.most, out));
}

// What the free helmet camera is for. Null leaves it to view.js.
function subject(s, ctx) {
  if (s.phase === "presnap" || s.phase === "live") return null;
  if (s.result && s.phase === "dead" && (s.result.kind === "sack" || s.result.kind === "scramble" || s.result.kind === "delay")) return null;
  if (s.qbRunner) return null;
  // Put on the ground himself, he goes down with his head.
  if (s.phase === "dead" && ctx.eye && ctx.head && ctx.eye[2] < 1.2) return null;
  const b = s.ball;
  if (s.phase === "air" && b && b.target && ctx.ball) return "air";
  if (s.incompleteTail && (s.incompleteTail.active || s.phase === "dead") && ctx.ball) return "tail";
  if (who(s)) return "carry";
  if (b && b.target && s.throwInfo) return "spot";
  return null;
}

// The height over his own to rise to, when a lean alone leaves the man at
// (x, y) hidden from `base` up. `man` is the receiver on his way there.
function wantOver(s, f, x, y, skip, ahead, far, base, man) {
  const ez = f.ez;
  const most = overLimit(far);
  if (!(most > Math.max(f.over, base))) return f.over;
  const on = Math.min(ahead, 1.2);
  let need = clearHeight(s, f.ex, f.ey, ez, x, y, skip, on);
  if (on > 0.2) need = Math.max(need, clearHeight(s, f.ex, f.ey, ez, x, y, skip, on * 0.6));
  if (man) {
    // Where he will be just before the ball gets there.
    const t = Math.max(0, on - 0.15);
    need = Math.max(need, clearHeight(s, f.ex, f.ey, ez, lerp(x, man.x + (man.vx || 0) * t, 0.5), lerp(y, man.y + (man.vy || 0) * t, 0.5), skip, t));
  }
  return clamp(need - ez, 0, most);
}

// Sets off at once on a rise after the catch.
function climbNow(k, z) {
  const climb = z - k.x;
  const T = clearingTime(climb);
  if (k.v >= 0 && climb > 0) k.a = Math.max(k.a, (8 * climb) / (T * T));
  trackPlan(k, z, 0, T, 3);
}

// How far the ball was thrown.
function thrownFar(s, far) {
  const ti = s.throwInfo;
  return ti && ti.aim && ti.qb ? Math.hypot(ti.aim.x - ti.qb.x, ti.aim.y - ti.qb.y) : far;
}

// Drives the helmet camera once the ball is gone. `g` is view.js's goal.
// Of `kit`, `riseFull` is the deep ball's whole rise, `may` whether the view
// may rise at all and `wider` how much an upright screen widens the lens.
// Returns false to leave the frame to view.js.
export function watch(f, view, s, ctx, g, dt, cut, kit) {
  const what = subject(s, ctx);
  if (!what) return false;
  const aspect = ctx.aspect > 0 ? ctx.aspect : 16 / 9;
  const wider = kit.wider;
  const lead = ctx.lead || 0;
  const now = s.t + lead;
  const b = s.ball || {};
  const eye = ctx.eye;
  // (Bent over in his follow-through, the view doesn't sink with him.)
  const rawZ = eye ? clamp(eye[2], 1.72, 2.05) : f.free && !cut ? f.ez : f.seen;
  const thrown = !!s.throwInfo && !s.throwInfo.throwaway && !b.throwaway;
  const begin = !f.free || cut;
  const opened = begin && !cut && f.on ? takeOpen(f.open, view, s) : 0;

  // Where the camera stands: over his eyes, which the world steadies once
  // the ball is gone. The world carries a camera aimed near them along with
  // them, so it is aimed from where they were last seen and any gap is kept
  // against them. A gap (under center the view can stand a step behind his
  // eyes) closes slowly.
  if (begin) {
    f.ox = cut ? 0 : view.x - g.x;
    f.oy = cut ? 0 : view.y - g.y;
    f.gap = Math.hypot(f.ox, f.oy);
    // (Within 0.2 yd the world has carried the camera on already.)
    if (f.gap > 3 || f.gap <= 0.2 || (s.free && wasSeated(view, s, ctx))) f.ox = f.oy = f.gap = 0;
    f.close = f.gap > 0 ? settleFrom(1, 0, 0, 0.6 + 0.5 * f.gap) : null;
    f.ez = rawZ;
    f.over = 0;
    f.overT = 0;
    f.arc = null;
    f.since = 0;
    f.held = null;
    f.stopped = false;
    f.blind = cut && !eye;
  } else if (f.blind && eye) {
    // Cut in before the world had said where his eyes are: take them at once.
    f.blind = false;
    trackSet(f.high, f.high.x + rawZ - f.ez);
    f.ez = rawZ;
    f.since += dt;
  } else {
    // (Up with his eyes, and hardly down again while he watches.)
    f.ez += (rawZ - f.ez) * ease(dt, rawZ > f.ez ? 3 : 0.4);
    f.since += dt;
  }
  let left = 0;
  if (f.close) {
    f.close.t += dt;
    const m = f.close;
    const t = m.t;
    left = t >= m.T ? 0 : m.e + t * (m.v + t * (m.a / 2 + t * (m.c3 + t * (m.c4 + t * m.c5))));
    if (f.close.t >= f.close.T) f.close = null;
  }
  if (begin || !f.own.sight) {
    f.own.sight = createSight();
    f.own.run = createRun();
    f.own.clear = createClearing();
    f.own.turn = { on: false, top: TURN.top, far: 0 };
  }
  const sight = f.own.sight;
  const run = f.own.run;
  const clear = f.own.clear;
  const turn = f.own.turn;
  const bx = g.x + f.ox * left;
  const by0 = g.y + f.oy * left;
  f.ex = bx + sight.rx * sight.by;
  f.ey = by0 + sight.ry * sight.by;

  // What to watch.
  let tx;
  let ty;
  let tvx = 0;
  let tvy = 0;
  let skip = null;
  let ahead = 0;
  const c = what === "carry" ? who(s) : null;
  // From contact on he is going down: come to rest where he will lie.
  const fight = c ? struggleOf(s) : null;
  const hit = fight && fight.carrier === c.id ? fight : null;
  const dead = (s.phase === "dead" || !!hit) && what !== "tail";
  if (what === "air") {
    tx = b.target.x;
    ty = b.target.y;
    skip = b.targetId || (s.throwInfo && s.throwInfo.targetId);
    ahead = Math.max(0, (b.T || 1) - (now - (b.releaseT || 0)));
  } else if (what === "carry") {
    const at = hit ? hit.spot : c;
    tx = at.x + (dead ? 0 : (c.vx || 0) * lead);
    ty = at.y + (dead ? 0 : (c.vy || 0) * lead);
    if (!dead) {
      tvx = c.vx || 0;
      tvy = c.vy || 0;
    }
    skip = c.id;
    ahead = 0.5;
  } else if (what === "tail") {
    const t = b.target || { x: ctx.ball[0], y: ctx.ball[1] };
    // Mostly where it came down: a bouncing ball doesn't drag the head about.
    tx = lerp(t.x, ctx.ball[0], 0.45);
    ty = lerp(t.y, ctx.ball[1], 0.45);
  } else {
    tx = b.target.x;
    ty = b.target.y;
  }
  if (begin && handedOff(s, c)) {
    startRun(run, s, f.ex, f.ey, cut);
    if (!cut) breakOut(run, s, view.yaw, Math.atan(tanOf(view.fov) * wider * aspect));
  }
  if (run.on) {
    if (!cut) stepRun(run, s, c, f.ez, dt, dead, ctx.calm);
    f.ex = run.x;
    f.ey = run.y;
  } else if (clear.on) {
    f.ex = clear.x;
    f.ey = clear.y;
  } else if (thrown && !cut) {
    stepLean(sight, dt);
    const by = leanNow(sight, bx, by0);
    f.ex = bx + sight.rx * by;
    f.ey = by0 + sight.ry * by;
  }
  if (begin || !f.own.watch) f.own.watch = createFollow();
  const o = f.own.watch;
  const loose = thrown && what === "carry";
  const caught = loose && !begin && f.what === "air";
  if (begin || f.what !== what) {
    f.cvx = tvx;
    f.cvy = tvy;
  } else {
    const k = ease(dt, dead ? 5 : 7);
    f.cvx += (tvx - f.cvx) * k;
    f.cvy += (tvy - f.cvy) * k;
  }
  const near = Math.hypot(tx - f.ex, ty - f.ey);
  // A man right beside him is watched a few yards up the way he is going,
  // so the head doesn't whip round as he passes.
  const back = c && c.side === "D" ? -1 : 1;
  const push = Math.max(0, 5 - near);
  const ahead5 = (push * push) / 5;
  const out = run.on && !dead ? leadOut(run) : 0;
  tx += f.cvx * (0.12 * (push / 5) + out);
  ty += back * ahead5 * (1 - out / OUTSIDE.lead * 0.6) + f.cvy * (0.12 * (push / 5) + out);
  const dx = tx - f.ex;
  const dy = ty - f.ey;
  const far = Math.max(1.5, Math.hypot(dx, dy));

  // Height and lean. (As with the deep ball's rise, only after a throw.)
  const rise = kit.riseFull;
  if (begin) turn.far = thrown ? thrownFar(s, near) : 0;
  let climbs = false;
  let swung = 0;
  if (kit.may && thrown && what === "air" && !cut && !run.on) stepAhead(clear.ahead, s, null, ahead, dt);
  if (kit.may && loose && !cut && !run.on) {
    if (!clear.on) {
      const v = leaning(sight) ? sight.k.v : 0;
      const owed = sight.want - sight.lean;
      startClearing(clear, bx, by0, f.ex, f.ey, c, Math.max(rise, (ctx.calm ? 0.6 : 1) * f.over), sight.rx * v, sight.ry * v, sight.rx * owed, sight.ry * owed);
    }
    const was = clear.up;
    const spot = hit ? hit.spot : c;
    stepClearing(clear, s, c, hit ? hit.spot : null, dead, bx, by0, f.ez, dt, ctx.calm);
    climbs = clear.up > was;
    // (A head at rest turns with the lean, so he stays where he was.)
    if (dead && f.stopped && near > 1.5) swung = wrap(Math.atan2(spot.y - clear.y, spot.x - clear.x) - Math.atan2(spot.y - f.ey, spot.x - f.ex));
  } else if (kit.may && thrown && what !== "tail" && what !== "spot" && (!dead || begin)) {
    f.overT -= dt;
    if (begin || f.overT <= 0) {
      f.overT = 0.2;
      const reach = what === "carry" ? 0.5 : 0;
      const lx = tx + f.cvx * reach;
      const ly = ty + f.cvy * reach;
      if (begin) aimLean(sight, bx, by0, lx, ly);
      const most = LEAN.most * (ctx.calm ? 0.5 : 1);
      const base = Math.max(rise, f.over);
      // One lean for the flight; after the catch another once it has settled.
      if (!cut && (begin || (!leaning(sight) && what === "carry"))) leanTo(sight, leanFor(s, bx, by0, f.ez + base, lx, ly, skip, ahead, sight.want, most), what === "air" ? ahead * 0.75 : LEAN.slow);
      const ex = f.ex;
      const ey = f.ey;
      f.ex = bx + sight.rx * sight.want;
      f.ey = by0 + sight.ry * sight.want;
      f.over = Math.max(f.over, wantOver(s, f, lx, ly, skip, ahead, turn.far, base, what === "air" && skip && s.byId ? s.byId[skip] : null));
      if (reach && !dead) f.over = Math.max(f.over, wantOver(s, f, tx, ty, skip, 0, turn.far, base, null));
      f.ex = ex;
      f.ey = ey;
    }
  }
  if (!kit.may) f.over = 0;
  const down = 1 - smooth(((ctx.deadFor || 0) - kit.hold) / kit.down);
  if (clear.brake && down >= 1) settleRise(clear, f.high, f.ez + clear.up);
  // (After the whistle the page asks for more when he is still hidden.)
  const over = (run.on ? (kit.may ? RUN.lift * (ctx.calm ? 0.6 : 1) : 0) : clear.on ? clear.up : Math.max(rise, (ctx.calm ? 0.6 : 1) * f.over)) * down;
  const z = f.ez + Math.max(over, Math.min(Math.max(over + 0.3, CLEAR.after), over + (ctx.lift || 0)));

  // Lens.
  let fov = watchLens(near);
  let braked = false;
  if (what === "air") {
    if (!f.arc || begin) {
      const flight = b.T || 1;
      // A flick of a throw barely moves the lens before the catch.
      const part = lerp(0.55, 1, smooth((flight - 0.3) / 0.7));
      f.arc = planArc(b, f.ex, f.ey, z, wider, lerp(Math.min(view.fov, 66), fov, thrown ? part : part * 0.5));
      if (!Number.isFinite(b.releaseT)) f.arc.at = now;
      // A wide, quick turn is watched through the lens he had.
      if (thrown && !cut && flight < 1.4) {
        const room0 = Math.atan(tanOf(f.arc.fov) * wider * aspect);
        const off0 = wrap(Math.atan2(dy, dx) - view.yaw);
        if (Math.abs(off0) > room0 * 0.5) f.arc.fov = f.arc.land = openFor(f.arc.fov, view.fov, off0, room0);
      }
    }
    fov = lerp(f.arc.fov, f.arc.land, smooth(((now - f.arc.at) / f.arc.T - 0.5) / 0.3));
    f.held = fov;
  } else if (what === "carry" && !dead) {
    // Out of a flick's wider lens it comes in; it opens only halfway at the catch.
    if (f.arc && fov > f.arc.land) fov = (fov + f.arc.land) / 2;
    f.held = fov;
  } else if (f.held === null) fov = f.held = fov;
  else if (!f.stopped && !begin) {
    // The play is over: the lens coasts to a stop.
    const going = fovOf(Math.exp(f.lens.x + f.lens.v * 0.25));
    fov = f.held = ctx.calm ? 60 + (going - 60) * 2 : going;
    if (loose) {
      // Under a banner it eases in on him instead.
      const held = ctx.calm ? null : holdOf(s);
      const at = fovOf(Math.exp(f.lens.x));
      const to = held ? Math.log(tanOf(holdLens(held, Math.min(going, Math.max(watchLens(near), at - 6)), near, false))) : Math.log(tanOf(going));
      const end = fovOf(Math.exp(restOn(f.lens, to, held ? held.time + 0.3 : 0.8, 0.03)));
      fov = f.held = ctx.calm ? 60 + (end - 60) * 2 : end;
      braked = true;
    }
  } else fov = f.held;
  const stop = (dead || what === "tail" || what === "spot") && !f.stopped;
  f.stopped = dead || what === "tail" || what === "spot";
  if (ctx.calm) fov = lerp(fov, 60, 0.5);
  const lens = Math.log(tanOf(fov));
  const half = Math.atan(tanOf(fov) * wider);
  const across = Math.atan(tanOf(cut ? fov : view.fov) * wider * aspect);

  // Aim.
  const toward = Math.atan2(dy, dx);
  let yaw = toward;
  let rate = clamp((dx * f.cvy - dy * f.cvx) / (far * far), -2.5, 2.5) * smooth((near - 1.5) / 4);
  const room = Math.atan(tanOf(fov) * wider * aspect);
  if (begin && !cut && thrown && what === "air") {
    const off = wrap(view.yaw - yaw);
    o.slack = leaveFor(off, ahead, b.T || ahead, room, ctx.calm);
    turn.top = topFor(Math.abs(off) - farFor(room), ahead * TURN.due, ctx.calm, room);
    turn.on = true;
  }
  if (loose) {
    if (begin) o.aim = yaw;
    else if (caught) {
      o.aim = f.yaw.raw;
      // A turn still under way carries on through the catch.
      if (turn.on) {
        o.aim = f.yaw.x;
        o.rate = f.yaw.v;
        o.owed = Math.abs(wrap(yaw - o.aim));
      }
    }
    else if (f.what !== what) o.aim = yaw;
    o.aim += swung;
    yaw = dead ? o.aim : followOn(o, yaw, rate, room, begin ? 0 : dt, ctx.calm);
    rate = dead ? 0 : o.rate;
  } else yaw += o.slack;
  if (what !== "air") turn.on = false;
  const hold = loose && dead ? holdOf(s) : null;
  let tip = thrown && what !== "tail" ? framedPitch(z, far, near, half) : restPitch(z, far, half);
  if (hold) {
    // (The page may ask for more height a frame on: the pitch waits for it.)
    o.over += dt;
    if (o.tip === null && (cut || o.over > 0.05)) {
      tip = holdPitch(tip, z, near, Math.tan(half), WATCH.chest, ctx.calm);
      o.tip = cut ? tip : restOn(f.tip, tip, hold.time * 0.8, 0.01, 0.15 * half);
    }
    tip = o.tip === null ? f.tip.g : o.tip;
  }
  if (what === "air") tip += tiltAt(f.arc, now + 0.12) * (ctx.calm ? 0.6 : 1);
  // (After a longer incompletion the head stays up, off the backs in front.)
  if (what === "tail") tip += half * lerp(-0.06, 0.12, smooth((turn.far - 12) / 8));
  const tipRate = hold ? 0 : clamp(((z - WATCH.chest) / (far * far + (z - WATCH.chest) ** 2)) * ((dx * f.cvx + dy * f.cvy) / far), -0.5, 0.5);

  if (cut) {
    trackSet(f.yaw, yaw);
    trackSet(f.tip, tip);
    trackSet(f.lens, lens);
    trackSet(f.high, z);
    f.yaw.gv = rate;
  } else if (begin) {
    trackSet(f.yaw, view.yaw, clamp(kit.yawRate + opened, -6, 6));
    trackSet(f.tip, view.pitch);
    trackSet(f.lens, Math.log(tanOf(view.fov)));
    trackSet(f.high, view.z);
    const goal = view.yaw + wrap(yaw - view.yaw);
    const flight = what === "air" ? Math.max(0.2, ahead) : 0.8;
    let T = Math.max(turnTime(goal - view.yaw, flight, across), lerp(0.9, 0, smooth((near - 3) / 5)));
    if (turn.on) {
      f.yaw.g = f.yaw.raw = goal;
      f.yaw.v = setOff(f.yaw.v, goal - view.yaw);
    }
    else if (run.wide > 0) {
      const by = goal - view.yaw;
      const quick = lerp(T, Math.max(OUTSIDE.turn, (2.2 * Math.abs(by)) / TURN.top), run.wide);
      f.yaw.a = (OUTSIDE.push * run.wide * by) / (quick * quick);
      trackPlan(f.yaw, goal, rate, quick, 6);
      T = quick;
    } else trackPlan(f.yaw, goal, rate, T, 6);
    // A man caught right beside him needs the head down sooner.
    const nod = Math.max(T, 0.5);
    const close = thrown && what === "air" ? 1 - smooth((near - 4) / 5) : 0;
    const dip = lerp(nod, Math.min(nod, 0.55), close);
    if (close > 0) f.tip.a = (close * 10 * (tip - view.pitch)) / (dip * dip);
    trackPlan(f.tip, tip, tipRate, dip, 1);
    // A long zoom takes its time: never much past 30 degrees a second.
    const span = (1.875 * Math.abs(fov - view.fov)) / (30 / Math.sqrt(wider));
    const zoom = Math.max(span, what === "air" ? clamp(flight * 1.1, 0.8, 1.8) : 1);
    trackPlan(f.lens, lens, 0, Math.min(2.4, zoom) + 0.25 * smooth(Math.abs(goal - view.yaw) / 1.2), 1);
    const climb = z - view.z;
    if (run.on) trackPlan(f.high, z, 0, RUN.rise + RUN.wait, 3);
    else if (what === "air" && climb > 0.05) {
      const up = riseTime(climb, flight);
      f.high.a = (CLEAR.push * climb) / (up * up);
      trackPlan(f.high, z, 0, up, 3);
    }
    else trackPlan(f.high, z, 0, Math.max(0.55 + 0.4 * Math.abs(climb), what === "air" ? clamp(flight * 0.8, 0.55, 1) : 0.8), 3);
  } else if (f.what !== what) {
    const goal = f.yaw.g + wrap(yaw - f.yaw.g);
    const left = f.yaw.move ? f.yaw.move.T - f.yaw.move.t : 0;
    const T = Math.max(left, Math.abs(goal - f.yaw.x) > 0.25 ? turnTime(goal - f.yaw.x, 0.8, across) : 0.8, lerp(0.8, 0, smooth((near - 3) / 5)));
    // (The planned move carries on from the speed and push the camera has.
    // At a catch the turn under way carries on, and the follow takes over.)
    if (caught && !dead && !f.yaw.move) {
      f.yaw.g = f.yaw.raw = goal;
      f.yaw.gv = rate;
    } else if (!(caught && !dead) && !(loose && stop)) trackPlan(f.yaw, goal, rate, T, 12);
    if (hold) {
      if (o.tip === null) trackPlan(f.tip, tip, 0, 0.6, 3);
    } else if (!(caught && f.tip.move && Math.abs(tip - f.tip.g) < 0.08)) trackPlan(f.tip, tip, tipRate, 0.6, 3);
    if (!braked) trackPlan(f.lens, lens, 0, stop ? 0.8 : 1.2, 1);
    // A move still under way to the same place carries on.
    if (climbs) climbNow(f.high, z);
    else if (!(f.high.move && Math.abs(z - f.high.g) < 0.02)) trackPlan(f.high, z, 0, Math.max(0.9, riseTime(z - f.high.x, 0)), 3);
  } else if (stop && !braked) trackPlan(f.lens, lens, 0, 0.8, 1);
  // (He has stopped, so the head comes to rest on the man himself.)
  if (loose && stop && !cut) yaw = o.aim = restYaw(f.yaw, near > 1.5 ? Math.atan2((hit ? hit.spot : c).y - f.ey, (hit ? hit.spot : c).x - f.ex) : toward, room, hold);
  f.free = true;
  f.what = what;
  if (!cut) {
    const goal = f.yaw.raw + wrap(yaw - f.yaw.raw);
    if (turn.on) {
      swing(f.yaw, goal, 0, dt, turn.top);
      f.yaw.g = f.yaw.raw = goal;
    } else trackTo(f.yaw, goal, rate, loose ? 6 : what === "carry" ? 7.5 : 10, dt, run.on ? TURN.top : 4);
    trackTo(f.tip, tip, tipRate, 8, dt, 1.5);
    trackTo(f.lens, lens, 0, 3.2, dt, 0.5);
    // A rise asked for later in the flight is taken as gently as the first.
    if (climbs) climbNow(f.high, z);
    else if (thrown && !dead && !clear.on && z - f.high.g > 0.05) trackPlan(f.high, z, 0, riseTime(z - f.high.x, ahead), 3);
    trackTo(f.high, z, 0, thrown || run.on ? 3 : 5.5, dt, thrown || run.on ? CLEAR.brisk : 2.4);
  }
  const was = view.yaw;
  view.x = f.ex;
  view.y = f.ey;
  view.z = f.high.x;
  view.yaw = f.yaw.x;
  view.pitch = f.tip.x;
  view.fov = fovOf(Math.exp(f.lens.x));
  view.roll = cut ? 0 : view.roll * Math.exp(-dt * 8);
  view.yawRate = cut || !(dt > 0) ? 0 : (view.yaw - was) / dt;
  return true;
}
