// Keeping the runner in sight after a catch (see watch.js). The view
// looks along the way he is about to run and leans round whoever will
// stand in between. Where no lean clears him it rises a little, once.
// Where everyone will be when he is brought down is known ahead
// (watch-ahead.js), so both are chosen before contact and settle once the
// tackle begins. Nobody on the field is moved for it.
import { clamp, lerp, smooth, ease, createTrack, trackSet, trackPlan, trackTo } from "./track.js";
import { createAhead, stepAhead, endAhead, momentAt, knownTo, knows, working, metAt } from "./watch-ahead.js";

// The lean goes `lean` yards either way, `span` at a time, at about `pace`
// yards a second, and keeps `room` from any body. The rise goes up to
// `lift` yards over his eyes, climbing at about `climb`. A look hidden
// more than `stir` is leaned for; one a lean leaves hidden more than
// `lost` is risen for. `way` weighs what is seen on the way to a lean and
// `fade` how much less men well down the look count. Choosing goes on for
// `late` seconds into a tackle: none, so the view settles there (SETTLE).
export const CLEARING = Object.freeze({
  lean: 1.1, steps: 6, pace: 2.6, room: 1.1, lift: 1.1, climb: 1.8,
  every: 0.1, stir: 0.12, lost: 0.3, cost: 0.1, back: 0.25, gain: 0.08, hold: 0.45, late: 0, way: 0.7, sure: 2, fade: 0.5, span: 1.5,
});

// From contact on, a lean under way eases to a stop over about `lean`
// seconds and within `most` yards, one that was turning back within
// `backMost` over `back`, and a rise within `climb` over `rise`.
// Before that, from `soon` seconds out (wholly from `full`), the view is
// chosen for the tackle itself, each of its moments weighing `weight`,
// with these in place of CLEARING's. No turn back begins inside `last`.
// `fade` is CLEARING's for the way ahead when that is known.
export const SETTLE = Object.freeze({
  lean: 0.45, most: 0.4, back: 0.25, backMost: 0.15, rise: 0.5, climb: 0.28,
  soon: 2, full: 1, weight: 2, stir: 0.1, lost: 0.18, cost: 0.06, gain: 0.05, need: 0.07, more: 0.04, first: 0.6, last: 0.4,
  fade: 0.2, wait: 0.25, least: 0.6, seen: 0.6,
});

// A tackle foreseen within `within` seconds of the catch leaves no time
// for the move chosen at the catch, so that one move carries on through
// contact: up to `lean` yards further to the side and `rise` up, over
// about `time` seconds. Nothing else begins.
export const QUICK = Object.freeze({ within: 0.4, lean: 0.8, rise: 0.4, time: 0.8 });

// Without that knowledge: the same, more cautiously, for contact guessed
// from the nearest chaser.
export const GUESS = Object.freeze({
  soon: 1.6, full: 0.8, weight: 2.5, stir: 0.1, lost: 0.2, cost: 0.08, gain: 0.07, need: 0.08, more: 0.05, first: 0.6, last: 0.5,
});

// A man between, standing up after the catch, and the heights on the
// runner that are looked for, on his feet and going down.
const BODY = Object.freeze({ half: 0.34, wide: 0.1, shoulders: 1.8, big: 0.1, head: 0.2, tall: 0.4, near: 1.15, gap: 2.5 });
const UP = [1.2, 1.5, 1.85];
const DOWN = [0.6, 0.9, 1.2];
const ACROSS = [-0.22, 0, 0.22];
const WHEN = [0.1, 0.35, 0.6, 0.85, 1.1];
const WEIGHT = [0.6, 1, 1.1, 1, 0.8];
const N = WHEN.length;

const isBig = (p) => p.pos === "OL" || p.pos === "DL" || p.pos === "EDGE";

// Scratch for one decision.
const path = new Float64Array(N * 3); // x, y, how far down
const men = new Float64Array(32 * 6); // x, y, vx, vy, big, drag
let count = 0;
let fade = 0;
let turns = 1;
// When the way ahead is known: where the men are at each moment of it and
// at each of LATER, seconds after contact, with him at `scene`.
const LATER = [0.15, 0.35, 0.6, 0.9, 1.3];
const scene = new Float64Array(LATER.length * 3);
const there = new Float64Array(LATER.length * 32 * 3); // x, y, big
const then = new Float64Array(N * 32 * 3);
let known = 0;
let guessed = 0;
let meet = 9; // seconds to contact
let soon = 0;
let K = SETTLE; // SETTLE, or GUESS when the way ahead is only guessed

export function createClearing() {
  return { on: false, x: 0, y: 0, ax: 0, ay: 0, rx: 1, ry: 0, k: createTrack(0), want: 0, way: 0, up: 0, base: 0, wait: 0, t: 0, moved: -9, still: 0, grip: 0, ox: 0, oy: 0, turns: 0, doubt: 0, turned: false, rose: false, rest: false, brake: false, quick: false, ahead: createAhead() };
}

// Takes over from a camera at (x, y) beside eyes at (ex, ey), `up` over them.
// (vx, vy) is how fast it was leaning and (wx, wy) what was left of that.
export function startClearing(o, ex, ey, x, y, c, up, vx = 0, vy = 0, wx = 0, wy = 0) {
  o.on = true;
  o.ax = ex;
  o.ay = ey;
  o.x = x;
  o.y = y;
  const d = Math.hypot(c.x - ex, c.y - ey) || 1;
  o.rx = (c.y - ey) / d;
  o.ry = -(c.x - ex) / d;
  const l = (x - ex) * o.rx + (y - ey) * o.ry;
  // Whatever lay along the look stays as it was.
  o.ox = x - ex - o.rx * l;
  o.oy = y - ey - o.ry * l;
  trackSet(o.k, l, vx * o.rx + vy * o.ry);
  o.want = l;
  o.way = 0;
  o.up = o.base = up;
  o.wait = o.t = o.still = o.grip = o.turns = o.doubt = 0;
  o.moved = -9;
  o.turned = o.rose = o.rest = o.brake = o.quick = false;
  const owed = wx * o.rx + wy * o.ry;
  if (Math.abs(owed) > 0.02) {
    o.want = clamp(l + owed, Math.min(l, -CLEARING.lean), Math.max(l, CLEARING.lean));
    trackPlan(o.k, o.want, 0, 0.5, 4);
  }
}

// Where he will be over the next moments.
function foresee(s, c, spot, still) {
  let x = c.x;
  let y = c.y;
  let vx = c.vx || 0;
  let vy = c.vy || 0;
  const dir = c.side === "D" ? -1 : 1;
  const k = c.carry;
  const own = !!k && k.own && !k.screen && Number.isFinite(k.lane);
  const since = k && Number.isFinite(k.t0) ? s.t - k.t0 : 1;
  const meet = k && Number.isFinite(k.ttc) ? k.ttc : 9;
  const lane = own ? clamp(k.lane, -0.6, 0.6) : 0;
  const hx = Math.sin(lane);
  const hy = Math.cos(lane) * dir;
  const h = 0.05;
  let t = 0;
  for (let i = 0; i < N; i++) {
    const to = WHEN[i];
    while (t < to - 1e-6) {
      t += h;
      if (still) {
        if (spot) {
          x += (spot.x - x) * 0.15;
          y += (spot.y - y) * 0.15;
        }
        continue;
      }
      const v = Math.hypot(vx, vy);
      const want = t > meet ? Math.min(v, 1.5) : Math.max(v, 4);
      // He holds his line through the catch, then bends upfield.
      const bend = (since + t < 0.5 && v > 3 ? 2.5 : 5.5) * h;
      const ex = hx * want - vx;
      const ey = hy * want - vy;
      const e = Math.hypot(ex, ey);
      const m = e > bend ? bend / e : 1;
      vx += ex * m;
      vy += ey * m;
      x += vx * h;
      y += vy * h;
    }
    path[i * 3] = x;
    path[i * 3 + 1] = y;
    path[i * 3 + 2] = still ? 1 : smooth((to - meet - 0.1) / 0.6);
  }
}

// How far down he is `t` seconds after contact.
const lowered = (t) => smooth((t - 0.1) / 0.6);

function lay(a, f, out, from) {
  let n = 0;
  for (let i = 0; i < a.men.length && n < 32; i++) {
    if (i === a.ci || i === a.qi) continue;
    const j = (from + n++) * 3;
    const p = a.men[i];
    out[j] = f[i * 3 + 2] ? 1e4 : f[i * 3];
    out[j + 1] = f[i * 3 + 1];
    out[j + 2] = isBig(p) ? 1 : 0;
  }
  return n;
}

// The known way ahead, and the tackle when it is near.
function foreseeKnown(a, s) {
  meet = Math.max(0, a.hit - s.t);
  soon = knownTo(a) >= a.hit + SETTLE.seen ? 1 - smooth((meet - SETTLE.full) / (SETTLE.soon - SETTLE.full)) : 0;
  for (let i = 0; i < N; i++) {
    const t = s.t + WHEN[i];
    const f = momentAt(a, t);
    path[i * 3] = f[a.ci * 3];
    path[i * 3 + 1] = f[a.ci * 3 + 1];
    path[i * 3 + 2] = lowered(t - a.hit);
    known = lay(a, f, then, i * 32);
  }
  if (soon <= 0) return;
  for (let q = 0; q < LATER.length; q++) {
    const f = momentAt(a, a.hit + LATER[q]);
    scene[q * 3] = f[a.ci * 3];
    scene[q * 3 + 1] = f[a.ci * 3 + 1];
    scene[q * 3 + 2] = lowered(LATER[q]);
    lay(a, f, there, q * 32);
  }
}

const held = (p, t) => p.blockedUntil > t || (!!p.rush && p.rush.phase === "engaged");

// About how long until a chaser reaches him.
function meetIn(s, c) {
  const k = c.carry;
  if (k && k.own && !k.screen && Number.isFinite(k.ttc)) return k.ttc + 0.08;
  const list = c.side === "D" ? s.offense : s.defense;
  const vx = c.vx || 0;
  const vy = c.vy || 0;
  const v = Math.hypot(vx, vy);
  let best = 9;
  for (let i = 0; list && i < list.length; i++) {
    const d = list[i];
    if (d.down > 0 || held(d, s.t) || d === s.qb) continue;
    const dx = d.x - c.x;
    const dy = d.y - c.y;
    const g = Math.hypot(dx, dy) || 1e-6;
    if (g > 12) continue;
    const closing = -(dx * ((d.vx || 0) - vx) + dy * ((d.vy || 0) - vy)) / g;
    const front = v > 1 ? (dx * vx + dy * vy) / (g * v) : 0;
    const rate = Math.max(closing, front > 0.4 ? Math.max(v, 3) * front + 1 : 0);
    if (rate > 0.3) best = Math.min(best, Math.max(0, g - 1.2) / Math.max(rate, 1.5));
  }
  return best + 0.08;
}

const B = new Float64Array(4); // x, y, vx, vy
const STEP = 0.1;
const run = new Float64Array(32 * 4);
function shift(wx, wy, acc) {
  const ex = wx - B[2];
  const ey = wy - B[3];
  const e = Math.hypot(ex, ey);
  const m = e > acc * STEP ? (acc * STEP) / e : 1;
  B[2] += ex * m;
  B[3] += ey * m;
  B[0] += B[2] * STEP;
  B[1] += B[3] * STEP;
}
const put = (p) => {
  B[0] = p.x;
  B[1] = p.y;
  B[2] = p.vx || 0;
  B[3] = p.vy || 0;
};
const FALL = 9; // steps he takes to go down
const fallen = (t) => {
  const u = Math.min(1, t / (FALL * STEP));
  return 1 - (1 - u) * (1 - u);
};

// A guess at the tackle: he carries on half a second's worth, chasers
// close and pull up round him, and everyone else brakes.
function foreseeGuess(s, o, c) {
  K = GUESS;
  meet = meetIn(s, c);
  soon = 1 - smooth((meet - GUESS.full) / (GUESS.soon - GUESS.full));
  if (soon <= 0) {
    meet = 9;
    return;
  }
  const k = c.carry;
  const dir = c.side === "D" ? -1 : 1;
  const since = k && Number.isFinite(k.t0) ? s.t - k.t0 : 1;
  const lane = k && k.own && !k.screen && Number.isFinite(k.lane) ? clamp(k.lane, -0.85, 0.85) : 0;
  const hx = Math.sin(lane);
  const hy = Math.cos(lane) * dir;
  const n = clamp(Math.round(meet / STEP), 0, 30);
  put(c);
  for (let i = 0; i < n; i++) {
    const v = Math.hypot(B[2], B[3]);
    const want = Math.max(v, 4);
    shift(hx * want, hy * want, since + i * STEP < 0.5 && v > 3 ? 2.5 : 5);
    run.set(B, i * 4);
  }
  const cx = B[0];
  const cy = B[1];
  const gx = B[2] * 0.48;
  const gy = B[3] * 0.48;
  for (let q = 0; q < LATER.length; q++) {
    const f = fallen(LATER[q]);
    scene[q * 3] = cx + gx * f;
    scene[q * 3 + 1] = cy + gy * f;
    scene[q * 3 + 2] = lowered(LATER[q]);
  }
  const fx = cx + gx - o.ax;
  const fy = cy + gy - o.ay;
  const d = Math.hypot(fx, fy) || 1;
  let seen = 0;
  for (let side = 0; side < 2; side++) {
    const list = side ? s.defense : s.offense;
    const chases = (c.side === "D") !== !!side;
    for (let i = 0; list && i < list.length && seen < 32; i++) {
      const p = list[i];
      if (p === s.qb || p.id === c.id || p.down > 0) continue;
      const px = p.x - o.ax;
      const py = p.y - o.ay;
      const along = (px * fx + py * fy) / d;
      if (along < -6 || along > d + 6 || Math.abs(px * fy - py * fx) / d > 12) continue;
      const big = isBig(p);
      const free = chases && !held(p, s.t);
      const ch = p.chase;
      const cruise = ((p.attrs && p.attrs.speed) || 8.5) * (ch && ch.eased ? 0.47 : ch && ch.rank < 3 ? 0.82 : 0.64);
      const slow = Math.exp(-STEP / (big && !side && !s.runBlocking ? 0.3 : 1.5));
      put(p);
      for (let j = 0; j < n; j++) {
        if (free) {
          const rx = run[j * 4] - B[0];
          const ry = run[j * 4 + 1] - B[1];
          const ti = Math.min(3, Math.hypot(rx, ry) / Math.max(cruise, 4)) * 0.8;
          const tx = rx + run[j * 4 + 2] * ti;
          const ty = ry + run[j * 4 + 3] * ti;
          const l = Math.hypot(tx, ty) || 1;
          shift((tx / l) * cruise, (ty / l) * cruise, 6);
        } else {
          B[2] *= slow;
          B[3] *= slow;
          B[0] += B[2] * STEP;
          B[1] += B[3] * STEP;
        }
      }
      const dec = ((p.attrs && p.attrs.decel) || 5.5) * (big ? 1 : 0.6);
      let q = 0;
      for (let j = 1; j <= FALL; j++) {
        const f = fallen(j * STEP);
        const rx = cx + gx * f - B[0];
        const ry = cy + gy * f - B[1];
        const g = Math.hypot(rx, ry) || 1;
        if (free && g <= 14) {
          const sp = Math.min(4.5, Math.sqrt(6.6 * Math.max(0, g - 2.8)));
          shift((rx / g) * sp, (ry / g) * sp, 6.6);
        } else shift(0, 0, dec);
        for (; q < LATER.length && (j * STEP >= LATER[q] - 1e-6 || j === FALL); q++) {
          const at = (q * 32 + seen) * 3;
          there[at] = B[0];
          there[at + 1] = B[1];
          there[at + 2] = big ? 1 : 0;
        }
      }
      seen++;
    }
  }
  guessed = seen;
}

function gather(s, o, c, still) {
  count = 0;
  fade = still ? 0 : CLEARING.fade;
  turns = still ? 2 : 1;
  const fx = path[6] - o.ax;
  const fy = path[7] - o.ay;
  const d = Math.hypot(fx, fy) || 1;
  for (let side = 0; side < 2; side++) {
    const list = side ? s.defense : s.offense;
    if (!list) continue;
    for (let i = 0; i < list.length && count < 32; i++) {
      const p = list[i];
      if (p === s.qb || p.id === c.id || p.down > 0) continue;
      const px = p.x - o.ax;
      const py = p.y - o.ay;
      const along = (px * fx + py * fy) / d;
      if (along < -3 || along > d + 4) continue;
      if (Math.abs(px * fy - py * fx) / d > 9) continue;
      const j = count++ * 6;
      const big = isBig(p);
      men[j] = p.x;
      men[j + 1] = p.y;
      men[j + 2] = still ? (p.vx || 0) * 0.5 : p.vx || 0;
      men[j + 3] = still ? (p.vy || 0) * 0.5 : p.vy || 0;
      men[j + 4] = big ? 1 : 0;
      // Linemen pull up; others carry on a while.
      men[j + 5] = big && !side && !s.runBlocking ? 0.3 : 1.5;
    }
  }
}

// How much of him is hidden from (ex, ey, ez) at moment i.
function coverAt(i, ex, ey, ez) {
  if (known) return coverOf(path, i, then, SETTLE.fade, ex, ey, ez);
  return coverOf(path, i, null, fade, ex, ey, ez);
}
// The same at moment i of `way`, among the men `at` has there or, without
// it, those gathered carried on.
function coverOf(way, i, at, dim, ex, ey, ez) {
  const dx = way[i * 3] - ex;
  const dy = way[i * 3 + 1] - ey;
  const low = way[i * 3 + 2];
  const d = Math.hypot(dx, dy);
  if (d < 3.5) return 0;
  const ux = dx / d;
  const uy = dy / d;
  const t = WHEN[i];
  const many = at ? known || guessed : count;
  let worst = 0;
  let sum = 0;
  for (let m = 0; m < many; m++) {
    let px;
    let py;
    let big;
    if (at) {
      const j = (i * 32 + m) * 3;
      px = at[j] - ex;
      py = at[j + 1] - ey;
      big = at[j + 2];
    } else {
      const j = m * 6;
      const on = men[j + 5] * (1 - Math.exp(-t / men[j + 5]));
      px = men[j] + men[j + 2] * on - ex;
      py = men[j + 1] + men[j + 3] * on - ey;
      big = men[j + 4];
    }
    let along = px * ux + py * uy;
    if (along < 0.2 || along > d - BODY.gap) continue;
    let off = px * uy - py * ux;
    if (off > 1.1 || off < -1.1) continue;
    // (Whoever crowds the lens is drawn a step off it.)
    const r = Math.hypot(px, py);
    if (r < BODY.near) {
      along *= BODY.near / r;
      off *= BODY.near / r;
    }
    const hw = BODY.half + BODY.wide * big;
    const sh = BODY.shoulders + BODY.big * big;
    const top = sh + BODY.tall;
    const u = along / d;
    let c = 0;
    for (let h = 0; h < 3; h++) {
      const z = lerp(UP[h], DOWN[h], low);
      const zl = ez + (z - ez) * u;
      const under = smooth((top + 0.08 - zl) / 0.2);
      if (under <= 0) continue;
      const w = lerp(hw, BODY.head, smooth((zl - sh) / 0.15));
      for (let a = 0; a < 3; a++) c += under * (1 - smooth((Math.abs(off - ACROSS[a] * u) - w + 0.06) / 0.24));
    }
    // (Men well down the way to him are less surely in it.)
    c = (c / 9) * (1 - dim * smooth((u - 0.35) / 0.4));
    sum += c;
    if (c > worst) worst = c;
  }
  return Math.min(1, worst + 0.4 * (sum - worst));
}

// How hidden he is over the way ahead: the mean and the worst of it. The
// near moments are seen on the way there from where the camera is.
function cover(o, l, ez) {
  const from = o.k.x;
  const T = Math.max(0.4, (1.6 * Math.abs(l - from)) / CLEARING.pace);
  let sum = 0;
  let w = 0;
  let worst = 0;
  for (let i = 0; i < N; i++) {
    // (Past contact the tackle's own moments count.)
    const share = WHEN[i] > meet ? 1 - soon : 1;
    if (share <= 0) continue;
    const at = lerp(l, lerp(from, l, smooth(WHEN[i] / T)), CLEARING.way);
    const c = coverAt(i, o.ax + o.ox + o.rx * at, o.ay + o.oy + o.ry * at, ez);
    sum += c * WEIGHT[i] * share;
    w += WEIGHT[i] * share;
    if (c * share > worst) worst = c * share;
  }
  if (soon > 0) {
    const wt = K.weight * soon;
    const ex = o.ax + o.ox + o.rx * l;
    const ey = o.ay + o.oy + o.ry * l;
    for (let q = 0; q < LATER.length; q++) {
      const c = coverOf(scene, q, there, 0, ex, ey, ez);
      sum += c * wt;
      w += wt;
      if (c * soon > worst) worst = c * soon;
    }
  }
  return lerp(sum / w, worst, 0.4);
}

// How near a body the way from one lean to another passes.
function roomOn(o, from, to) {
  const x0 = o.ax + o.ox + o.rx * from;
  const y0 = o.ay + o.oy + o.ry * from;
  const sx = o.rx * (to - from);
  const sy = o.ry * (to - from);
  const len = sx * sx + sy * sy;
  let near = 9;
  for (let m = 0; m < count; m++) {
    const j = m * 6;
    for (let q = 0; q < 2; q++) {
      const px = men[j] + men[j + 2] * 0.3 * q - x0;
      const py = men[j + 1] + men[j + 3] * 0.3 * q - y0;
      const u = len > 1e-6 ? clamp((px * sx + py * sy) / len, 0, 1) : 0;
      const d = Math.hypot(px - sx * u, py - sy * u);
      if (d < near) near = d;
    }
  }
  return near;
}

const PICK = { l: 0, c: 0, cost: 0 };
// The best lean at eye height ez.
function bestLean(o, ez, most, here) {
  const C = CLEARING;
  const per = lerp(C.cost, K.cost, soon);
  const gain = lerp(C.gain, K.gain, soon);
  const now = o.k.x;
  const free = Math.min(C.room, roomOn(o, now, now));
  PICK.l = o.want;
  PICK.c = PICK.cost = here;
  for (let i = -C.steps; i <= C.steps; i++) {
    const l = (i / C.steps) * most;
    const by = l - o.want;
    if (Math.abs(by) < 0.1 || Math.abs(l - now) > C.span) continue;
    // Once it has set off one way it turns back once at most, only for a
    // look that is badly hidden and never just before contact.
    const against = o.way * by < 0;
    if (against && (o.turns >= turns || here < C.lost || o.t - o.moved < C.hold || meet < K.last)) continue;
    if (roomOn(o, now, l) < free - 0.02) continue;
    const c = cover(o, l, ez);
    const turn = against ? C.back : 0;
    const cost = c + per * Math.abs(l - now) + turn;
    if (cost < PICK.cost - gain) {
      PICK.l = l;
      PICK.c = c;
      PICK.cost = cost;
    }
  }
  return PICK;
}

function go(o, l) {
  const by = l - o.k.x;
  if (o.way * (l - o.want) < 0) {
    o.turns++;
    o.turned = true;
  } else if (Math.abs(o.k.v) < 0.2) o.turned = false;
  o.want = l;
  o.way = Math.sign(by);
  o.moved = o.t;
  const T = Math.max(0.45, (1.875 * Math.abs(by)) / CLEARING.pace);
  if (o.k.v * by >= 0) o.k.a = (8 * by) / (T * T);
  else {
    o.k.v *= 0.5;
    o.k.a = 0;
  }
  trackPlan(o.k, l, 0, T, 4);
}

function choose(o, s, c, spot, still, ez, calm) {
  const C = CLEARING;
  foresee(s, c, spot, still);
  gather(s, o, c, still);
  K = SETTLE;
  if (!still) {
    if (knows(o.ahead, c) && knownTo(o.ahead) >= s.t + SETTLE.least) foreseeKnown(o.ahead, s);
    else if (o.ahead.off && GUESS.soon > 0) foreseeGuess(s, o, c);
  }
  const S = K;
  const most = C.lean * (calm ? 0.5 : 1);
  // Someone has stepped into the way: pull up.
  const now = o.k.x;
  if (Math.abs(o.want - now) > 0.1 && roomOn(o, now, o.want) < Math.min(C.room, roomOn(o, now, now)) - 0.15) {
    o.want = now + o.k.v * 0.1;
    o.k.a = 0;
    trackPlan(o.k, o.want, 0, 0.3, 4);
  }
  const here = cover(o, o.want, ez + o.up);
  if (here < lerp(C.stir, S.stir, soon)) {
    o.doubt = 0;
    return;
  }
  const pick = bestLean(o, ez + o.up, most, here);
  let l = pick.l;
  const left = pick.c;
  const top = Math.max(o.base, C.lift * (calm ? 0.6 : 1));
  // (A blockage only foreseen has to hold for a moment.)
  o.doubt = left > lerp(C.lost, S.lost, soon) ? o.doubt + 1 : 0;
  if (o.doubt > 0 && o.up < top - 0.05 && (o.doubt >= C.sure || still || soon > 0.3 || coverAt(0, o.x, o.y, ez + o.up) > 0.5)) {
    // No lean clears him: the least rise that does, with the lean that suits it.
    let best = left;
    let up = o.up;
    const first = lerp(0.4, S.first, soon);
    const need = lerp(0.12, S.need, soon);
    const more = lerp(0.06, S.more, soon);
    for (let i = 1; i <= 3; i++) {
      const u = lerp(o.up, top, first + ((1 - first) / 2) * (i - 1));
      const p = bestLean(o, ez + u, most, cover(o, o.want, ez + u));
      if (p.c < best - (up === o.up ? need : more)) {
        best = p.c;
        up = u;
        l = p.l;
        if (best < 0.15) break;
      }
    }
    if (up > o.up) o.rose = true;
    o.up = up;
  }
  if (l !== o.want) go(o, l);
}

// Eases a moving channel to rest the way it is going, over about T
// seconds and no further than `most` yards or `goal`. Returns where it stops.
function coast(k, goal, T, most) {
  const speed = Math.abs(k.v);
  const dir = k.v < 0 ? -1 : 1;
  const left = Math.max(0, (goal - k.x) * dir);
  let d = Math.min(most, left, (speed * T) / 2);
  if (d < 0.005) return trackSet(k, k.x);
  // (Slowing evenly covers half of speed times time. Between a third and
  // the whole of that, a cubic to rest never turns back.)
  let span = clamp((2 * d) / speed, 0.2, 1.3 * T);
  d = Math.max(d, Math.min(left, (speed * span) / 2.6));
  span = Math.max(0.05, Math.min(span, (2.8 * d) / speed));
  const to = k.x + dir * d;
  const v = k.v;
  const e = -dir * d;
  trackSet(k, k.x, v);
  k.g = k.raw = to;
  k.move = { e, v, a: (2 * (-3 * e - 2 * v * span)) / (span * span), c3: (2 * e + v * span) / (span * span * span), c4: 0, c5: 0, T: span, t: 0 };
  return to;
}

// Carries a channel on toward `goal` the way it is going, no further than
// `most`, and brings it to rest there. Returns where it stops, or null
// when it is going the other way.
function carryOn(k, goal, T, most) {
  const by = goal - k.x;
  const dir = by < 0 ? -1 : 1;
  const speed = k.v * dir;
  if (Math.abs(by) < 0.01 || speed < -0.05) return null;
  const v = Math.max(0, speed) * dir;
  const d = Math.min(most, Math.abs(by));
  // (A cubic to rest never turns back while speed times time is under
  // three times the way.)
  const span = Math.min(clamp((1.5 * d) / 1.6, 0.6 * T, T), Math.abs(v) > 0.01 ? (2.8 * d) / Math.abs(v) : 9);
  const to = k.x + dir * d;
  const e = -dir * d;
  trackSet(k, k.x, v);
  k.g = k.raw = to;
  k.move = { e, v, a: (2 * (-3 * e - 2 * v * span)) / (span * span), c3: (2 * e + v * span) / (span * span * span), c4: 0, c5: 0, T: span, t: 0 };
  return to;
}

// The tackle has begun: a lean under way comes to rest.
function settle(o) {
  const S = SETTLE;
  o.rest = true;
  o.brake = o.rose;
  o.doubt = 0;
  if (Math.abs(o.want - o.k.x) < 1e-4 && Math.abs(o.k.v) < 1e-3) return;
  const on = o.quick && !o.turned ? carryOn(o.k, o.want, QUICK.time, QUICK.lean) : null;
  if (on !== null) {
    o.want = on;
    return;
  }
  o.want = o.turned ? coast(o.k, o.want, S.back, S.backMost) : coast(o.k, o.want, S.lean, S.most);
}

// And a rise under way, on `k`, the channel of the camera's height bound
// for `z`.
export function settleRise(o, k, z) {
  o.brake = false;
  const left = z - k.x;
  if (!(left > 0.01)) return;
  // (What is left of the flight's own rise is kept.)
  const owed = left - (o.up - o.base);
  if (owed > 0.02) {
    o.up = o.base;
    trackPlan(k, z - left + owed, 0, Math.max(SETTLE.rise, owed), 3);
    return;
  }
  const on = o.quick ? carryOn(k, z, QUICK.time, QUICK.rise) : null;
  o.up -= z - (on !== null ? on : coast(k, z, SETTLE.rise, SETTLE.climb));
}

// One frame. (ex, ey) are his eyes and `ez` their height; `spot` is where
// a tackle will end. Leaves the camera at o.x, o.y and the rise at o.up.
export function stepClearing(o, s, c, spot, still, ex, ey, ez, dt, calm) {
  if (!(dt > 0)) return;
  o.t += dt;
  if (still) o.still += dt;
  else if (o.still > 0) {
    // He has got loose after all: choose afresh.
    o.rest = o.brake = o.quick = false;
    o.still = o.wait = o.doubt = 0;
  }
  // While nothing is asked of it the view rides with his eyes; once it
  // has moved off them it holds its ground.
  const busy = o.moved > -9 || o.rose;
  if (busy) o.grip = Math.min(1, o.grip + dt / 0.15);
  const k = 1 - smooth(o.grip) * (1 - ease(dt, 0.5));
  o.ax += (ex - o.ax) * k;
  o.ay += (ey - o.ay) * k;
  // (Never left far behind him.)
  const off = Math.hypot(o.ax - ex, o.ay - ey);
  if (off > 0.4) {
    o.ax = ex + ((o.ax - ex) * 0.4) / off;
    o.ay = ey + ((o.ay - ey) * 0.4) / off;
  }
  o.wait -= dt;
  const a = o.ahead;
  if (!still) stepAhead(a, s, c, 0, dt);
  if (still && o.still > CLEARING.late) {
    if (!o.rest) {
      o.quick = o.t - o.still < QUICK.within && a.of === s && (knows(a, c) || metAt(a, s, c));
      // Brought down with the catch: the one move is chosen now.
      if (o.quick && o.t <= dt + 1e-9) {
        choose(o, s, c, spot, false, ez, calm);
        known = guessed = soon = 0;
        meet = 9;
      }
      settle(o);
    }
    endAhead(a);
  } else if (o.wait <= 0 && !(working(a) && o.t < SETTLE.wait && a.hit === Infinity && (!knows(a, c) || knownTo(a) < s.t + 1.2))) {
    // (A moment's wait at the catch for the way ahead to be known.)
    o.wait = CLEARING.every;
    choose(o, s, c, spot, still, ez, calm);
    known = guessed = soon = 0;
    meet = 9;
  }
  const l = trackTo(o.k, o.want, 0, 10, dt);
  o.x = o.ax + o.ox + o.rx * l;
  o.y = o.ay + o.oy + o.ry * l;
}

// How long a rise of `climb` yards takes.
export const clearingTime = (climb) => Math.max(0.7, (1.7 * Math.abs(climb)) / CLEARING.climb);
