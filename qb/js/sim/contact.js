// The catch, the run after it, pursuit and the tackle, on the measured body
// (players.js). engine.js decides whether a tackle is made; this module
// moves the men and plays out the struggle from contact to the whistle.
//
// Figures from NFL tracking and tape: a receiver keeps about 0.95 of his
// speed through the catch and bends about 9 degrees in the next half second;
// carriers peak near 5.8 yd/s and pursuers run near 6.5; tackler and carrier
// close at about 4 yd/s; the carrier goes down 0.9 s (0.56 to 1.47) after
// contact and gains about 2.2 yards in that time.
//
// State a picture may read: s.catchInfo.style and .z, s.moves, s.misses,
// s.breakdowns and s.tackle.

import { clamp, lerp, angleDiff } from "./geom.js";
import { hypot, atan2, sin, cos } from "./math.js";
import { FIELD_WIDTH, GOAL_OPP } from "./field.js";
import { moveDir, steer, brake, speedOf } from "./players.js";
import { createRng } from "./rng.js";

export const CONTACT = {
  // Meeting the ball.
  read: 0.08, // seconds before he adjusts to it
  stride: 2.5, // yd/s from which he catches in stride
  strideCos: 0.6, // and how nearly ahead of him the ball has to be
  meetGain: 1.5,
  jump: 0.35, // most yards his body moves onto the ball at the catch
  // Through the catch.
  keep: { stride: 0.95, gather: 0.88, adjust: 0.8, contested: 0.85 },
  secure: 0.45, // seconds he holds his line after the catch
  secureTurn: 0.35, // share of his turning he uses meanwhile
  // Carrying.
  carry: 0.68, // share of top speed
  carryOpen: 0.82, // with nobody near
  open: 9, // yards to the nearest chaser that count as open
  carryTurn: 0.75,
  gather: 0.55, // share of his pace left as he meets a tackler
  gatherAt: 5, // yards from a tackler in front that he gathers
  // Pursuit.
  chase: 0.68,
  chaseFar: 0.78,
  far: 12,
  breakAt: 6.5, // yards from the carrier that a tackler breaks down
  breakPace: 1.8, // yd/s he comes in with
  breakFor: 0.3,
  reach: 1.15, // yards from which a tackle is tried
  missDown: 0.9,
  // The struggle.
  dur: [0.5, 1.15],
  gain: [0.8, 2.8],
  fall: 0.35, // seconds of the struggle spent going down
  help: 1.4, // yards from which a second man joins
  sack: [0.4, 0.7],
};

const dice = (state, what) => createRng(`${state.setup.seed ?? 1}:${state.setup.throwSeed ?? 0}:${what}`);

export function startContact(state) {
  state.moves = [];
  state.misses = [];
  state.breakdowns = [];
  state.tackle = null;
}

const OPTS = { speed: 0, cruise: 0, drive: 1, brake: 1, turn: 1, free: true, planned: true };
function go(p, ux, uy, v, cruise, dt, turn = 1, dec = 0.8, planned = true) {
  OPTS.speed = v;
  OPTS.cruise = Math.max(v, cruise);
  OPTS.turn = turn;
  OPTS.brake = dec;
  OPTS.planned = planned;
  OPTS.drive = p.attrs.usage ? p.attrs.usage.drive : 1;
  moveDir(p, ux, uy, 1, dt, OPTS);
}

// ------------------------------------------------------------ the catch

// One step of the receiver the ball is thrown to. False while he hasn't
// read it yet.
export function meetBall(state, r, bx, by, dt) {
  const b = state.ball;
  const since = state.t - b.releaseT;
  if (since < CONTACT.read) return false;
  const remain = Math.max(dt, b.T - since);
  const dx = bx - r.x;
  const dy = by - r.y;
  const d = hypot(dx, dy);
  const v = speedOf(r);
  const need = d / remain;
  const top = r.attrs.speed;
  if (d < 0.08) {
    if (v < CONTACT.stride) brake(r, dt);
    return true;
  }
  const ux = dx / d;
  const uy = dy / d;
  const c = v > 0.5 ? (r.vx * ux + r.vy * uy) / v : 1;
  if (v >= CONTACT.stride && c > CONTACT.strideCos) {
    r.faceTarget = null;
    // Close in, the line to the ball swings wide for a small miss: hold his own.
    const w = clamp(d / 1.5, 0, 1);
    const hx = lerp(r.vx / v, ux, w);
    const hy = lerp(r.vy / v, uy, w);
    const want = clamp(v + (need - v) * CONTACT.meetGain, v * 0.85, top);
    go(r, hx, hy, d < 0.6 ? v : want, Math.max(v, need), dt, 0.8, 0.6);
    return true;
  }
  if (v >= CONTACT.stride && d < 1.2 && c < CONTACT.strideCos) {
    // The ball is on him or just behind: he gathers a little and takes it.
    go(r, r.vx / v, r.vy / v, v * 0.8, v, dt, 1, 0.6);
    return true;
  }
  r.faceTarget = v < 3 ? { x: state.qb.x, y: state.qb.y } : null;
  steer(r, bx, by, dt, { speed: Math.min(top, Math.max(1.5, need * 1.25)), vEnd: Math.min(2, need), free: true });
  return true;
}

// He has caught it: name the catch, bring him onto the ball and keep what
// speed that catch keeps.
export function takeCatch(state, r, res) {
  const b = state.ball;
  const v = speedOf(r);
  const dx = b.target.x - r.x;
  const dy = b.target.y - r.y;
  const d = hypot(dx, dy);
  const lead = v > 0.5 ? (dx * r.vx + dy * r.vy) / v : 0;
  let style = v >= CONTACT.stride ? "stride" : "gather";
  if (d > 0.9 || lead < -0.5) style = "adjust";
  if (res.dd < 1.3) style = "contested";
  res.style = style;
  res.z = b.catchZ;
  const k = d > CONTACT.jump ? CONTACT.jump / d : 1;
  r.x += dx * k;
  r.y += dy * k;
  r.vx *= CONTACT.keep[style];
  r.vy *= CONTACT.keep[style];
  r.faceTarget = null;
  r.carry = { t0: state.t, v: speedOf(r), hx: v > 0.5 ? r.vx / speedOf(r) : 0, hy: v > 0.5 ? r.vy / speedOf(r) : 1 };
}

// ------------------------------------------------------------ the carry

// One step of the carrier, wanting to go along (ux, uy).
export function carryStep(state, c, ux, uy, chasers, boost, dt) {
  const a = c.attrs;
  const v = speedOf(c);
  let near = Infinity;
  let front = Infinity;
  for (const d of chasers) {
    if (d.down > 0 || d.blockedUntil > state.t) continue;
    const dx = d.x - c.x;
    const dy = d.y - c.y;
    const g = hypot(dx, dy);
    if (g < near) near = g;
    if (g < front && v > 1 && (dx * c.vx + dy * c.vy) / (g * v || 1) > 0.3) front = g;
  }
  const open = clamp((near - 4) / (CONTACT.open - 4), 0, 1);
  let cruise = a.speed * Math.min(0.97, lerp(CONTACT.carry, CONTACT.carryOpen, open) * boost);
  let want = cruise;
  let turn = CONTACT.carryTurn;
  let planned = false;
  const k = c.carry;
  const since = k ? state.t - k.t0 : 9;
  if (k && since < CONTACT.secure && k.v > CONTACT.stride) {
    // Securing it, he holds his line and his speed.
    const w = (since / CONTACT.secure) * 0.5;
    const l = hypot(ux, uy) || 1;
    ux = lerp(k.hx, ux / l, w);
    uy = lerp(k.hy, uy / l, w);
    want = cruise = Math.max(k.v * 0.97, Math.min(cruise, k.v + 0.3));
    turn = CONTACT.secureTurn;
    planned = true;
  } else if (front < CONTACT.gatherAt) want = cruise * lerp(CONTACT.gather, 1, clamp((front - 1) / (CONTACT.gatherAt - 1), 0, 1));
  go(c, ux, uy, want, cruise, dt, turn, 0.7, planned);
}

// ------------------------------------------------------------ pursuit

// One step of a pursuer toward the intercept point (tx, ty).
export function chaseStep(state, d, c, tx, ty, dt) {
  const a = d.attrs;
  const dx = c.x - d.x;
  const dy = c.y - d.y;
  const g = hypot(dx, dy) || 1e-6;
  const far = clamp((g - 5) / (CONTACT.far - 5), 0, 1);
  const cruise = a.speed * lerp(CONTACT.chase, CONTACT.chaseFar, far);
  let want = cruise;
  // How fast the carrier comes at him.
  const into = -(c.vx * dx + c.vy * dy) / g;
  let ax = tx - d.x;
  let ay = ty - d.y;
  if (g < CONTACT.breakAt && into > -1) {
    if (d.gathering == null && state.breakdowns.length < 30) {
      d.gathering = state.breakdowns.length;
      state.breakdowns.push({ id: d.id, t0: state.t, t1: state.t + CONTACT.breakFor });
    }
    if (d.gathering != null) state.breakdowns[d.gathering].t1 = Math.max(state.breakdowns[d.gathering].t1, state.t);
    const come = Math.max(0.8, CONTACT.breakPace - Math.max(0, into) * 0.3) + Math.max(0, -into);
    want = lerp(come, cruise, clamp((g - 2.5) / (CONTACT.breakAt - 2.5), 0, 1) * 0.5);
    ax = dx + c.vx * 0.15;
    ay = dy + c.vy * 0.15;
  } else {
    if (d.gathering != null && g > CONTACT.breakAt + 1.5) d.gathering = null;
    // From behind he has to outrun him.
    if (into < -2) want = Math.max(want, Math.min(a.speed * 0.95, -into + 1.5));
  }
  go(d, ax, ay, want, Math.max(cruise, want), dt, 0.75, 1, false);
}

export function missed(state, c, d) {
  d.down = CONTACT.missDown;
  d.gathering = null;
  const g = dice(state, `miss:${state.misses.length}`);
  const kind = g.pick(["juke", "juke", "spin", "stiff", "cut"]);
  const side = c.vx * (d.y - c.y) - c.vy * (d.x - c.x) > 0 ? -1 : 1;
  state.misses.push({ id: d.id, carrier: c.id, t0: state.t, t1: state.t + CONTACT.missDown, kind });
  state.moves.push({ id: c.id, kind, side, t0: Math.max(0, state.t - 0.15), t1: state.t + 0.4 });
}

// ------------------------------------------------------------ the tackle

// Contact is made. `end` is what engine.js needs to finish the play.
export function startTackle(state, c, by, end, sack = false) {
  const g = dice(state, "tackle");
  const v = speedOf(c);
  const dir = c.side === "O" ? 1 : -1;
  const head = v > 0.8 ? atan2(c.vy, c.vx) : dir * Math.PI / 2;
  const angle = angleDiff(head, atan2(by.y - c.y, by.x - c.x));
  const abs = Math.abs(angle);
  const from = abs < 1 ? "front" : abs > 2.2 ? "behind" : "side";
  const close = hypot(c.vx - by.vx, c.vy - by.vy);
  const gap = hypot(by.x - c.x, by.y - c.y);
  const chasers = c.side === "O" ? state.defense : state.offense;
  let crowd = 0;
  for (const d of chasers) if (d !== by && d !== c && !(d.down > 0) && hypot(d.x - c.x, d.y - c.y) < 3) crowd++;
  let kind = "wrap";
  if (sack) kind = "sack";
  else if (gap > CONTACT.reach + 0.05) kind = "dive";
  else if (crowd >= 2) kind = "gang";
  else if (from === "behind") kind = "drag";
  else if (close > 7 && from === "front") kind = "hit";
  const u = (g.next() + g.next()) / 2;
  let dur = sack ? lerp(CONTACT.sack[0], CONTACT.sack[1], u) : lerp(CONTACT.dur[0], CONTACT.dur[1], u);
  let gain = sack ? lerp(0.3, 0.9, u) : lerp(CONTACT.gain[0], CONTACT.gain[1], u) * clamp(0.55 + v / 8, 0.6, 1.3);
  if (kind === "drag" || kind === "dive") {
    dur += 0.15;
    gain *= 1.3;
  } else if (kind === "hit" || kind === "gang") {
    dur -= 0.1;
    gain *= 0.7;
  }
  // The way he is carried: on along his run, bent downfield.
  let hx = cos(head);
  let hy = sin(head);
  if (sack) {
    hx = (c.x - by.x) / (gap || 1);
    hy = (c.y - by.y) / (gap || 1);
  } else {
    hx *= 0.6;
    hy = hy * 0.6 + dir * 0.6;
    const l = hypot(hx, hy) || 1;
    hx /= l;
    hy /= l;
  }
  const sx = clamp(c.x + hx * gain, Math.min(c.x, 0.2), Math.max(c.x, FIELD_WIDTH - 0.2));
  let sy = c.y + hy * gain;
  if (sack) sy = Math.min(sy, Math.max(c.y, state.los - 0.2));
  else if (dir > 0 && sy >= GOAL_OPP) sy = Math.max(c.y, GOAL_OPP - 0.1);
  else if (dir < 0 && sy <= 0) sy = Math.min(c.y, 0.1);
  const t = state.t;
  state.tackle = {
    t0: t, t1: t + dur, fallT: t + Math.max(0.1, dur - CONTACT.fall),
    carrier: c.id, by: by.id, helpers: [], kind, from, angle, close,
    at: { x: c.x, y: c.y }, spot: { x: sx, y: sy }, stage: "drive",
  };
  state.struggle = { end, holds: [{ id: by.id, ox: by.x - c.x, oy: by.y - c.y }] };
  c.faceTarget = null;
  by.faceTarget = { x: c.x, y: c.y };
  return state.tackle;
}

// One step of the struggle. Returns `end` once he is down.
export function struggleStep(state, dt) {
  const T = state.tackle;
  const S = state.struggle;
  const c = state.byId[T.carrier];
  const t = state.t;
  const span = T.t1 - T.t0;
  const u = clamp((t - T.t0) / span, 0, 1);
  // Most of the ground comes early.
  const s = 1 - (1 - u) * (1 - u);
  const nx = lerp(T.at.x, T.spot.x, s);
  const ny = lerp(T.at.y, T.spot.y, s);
  c.vx = (nx - c.x) / dt;
  c.vy = (ny - c.y) / dt;
  T.stage = t >= T.fallT ? "fall" : "drive";
  const chasers = c.side === "O" ? state.defense : state.offense;
  for (const d of chasers) {
    if (d === c) continue;
    let h = null;
    for (const q of S.holds) if (q.id === d.id) h = q;
    const g = hypot(d.x - c.x, d.y - c.y);
    if (!h && g < CONTACT.help && !(d.down > 0) && !(d.blockedUntil > t) && T.helpers.length < 3 && u < 0.8) {
      h = { id: d.id, ox: d.x - c.x, oy: d.y - c.y };
      S.holds.push(h);
      T.helpers.push({ id: d.id, t });
      if (T.kind === "wrap" && T.helpers.length >= 2) T.kind = "gang";
    }
    if (h) {
      const l = hypot(h.ox, h.oy) || 1;
      const keep = Math.min(l, 0.7) / l;
      let vx = (nx + h.ox * keep - d.x) / dt;
      let vy = (ny + h.oy * keep - d.y) / dt;
      const sp = hypot(vx, vy);
      const most = speedOf(c) + 3;
      if (sp > most) {
        vx *= most / sp;
        vy *= most / sp;
      }
      d.vx = vx;
      d.vy = vy;
      d.faceTarget = { x: c.x, y: c.y };
    } else if (d.down > 0) {
      d.down = Math.max(0, d.down - dt);
      brake(d, dt, 1);
    } else if (g > 12 || (d.rush && T.kind !== "sack" && g > 8)) brake(d, dt, 0.6);
    else {
      d.faceTarget = null;
      steer(d, c.x, c.y, dt, { speed: d.attrs.speed * 0.6, vEnd: g > 2.5 ? 2 : 0 });
    }
  }
  const mates = c.side === "O" ? state.offense : state.defense;
  for (const p of mates) if (p !== c) brake(p, dt, 0.6);
  if (t < T.t1 - 1e-9) return null;
  c.x = T.spot.x;
  c.y = T.spot.y;
  c.vx = 0;
  c.vy = 0;
  T.t1 = t;
  T.stage = "down";
  state.struggle = null;
  return S.end;
}
