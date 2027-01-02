// Keeping the runner in sight after a catch (see watch.js). The view
// looks along the way he is about to run and leans round whoever will
// stand in between. Where no lean clears him it rises a little, once.
// Both carry on through the tackle. Nobody on the field is moved for it.
import { clamp, lerp, smooth, ease, createTrack, trackSet, trackPlan, trackTo } from "./track.js";

// The lean goes `lean` yards either way, `span` at a time, at about `pace`
// yards a second, and keeps `room` from any body. The rise goes up to
// `lift` yards over his eyes, climbing at about `climb`. A look hidden
// more than `stir` is leaned for; one a lean leaves hidden more than
// `lost` is risen for. `way` weighs what is seen on the way to a lean and
// `fade` how much less men well down the look count. Choosing goes on for
// `late` seconds into a tackle.
export const CLEARING = Object.freeze({
  lean: 1.1, steps: 6, pace: 2.6, room: 1.1, lift: 1.1, climb: 1.8,
  every: 0.1, stir: 0.12, lost: 0.3, cost: 0.1, back: 0.25, gain: 0.08, hold: 0.45, late: 1.0, way: 0.7, sure: 2, fade: 0.5, span: 1.5,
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

export function createClearing() {
  return { on: false, x: 0, y: 0, ax: 0, ay: 0, rx: 1, ry: 0, k: createTrack(0), want: 0, way: 0, up: 0, base: 0, wait: 0, t: 0, moved: -9, still: 0, grip: 0, ox: 0, oy: 0, turns: 0, doubt: 0 };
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
  const dx = path[i * 3] - ex;
  const dy = path[i * 3 + 1] - ey;
  const low = path[i * 3 + 2];
  const d = Math.hypot(dx, dy);
  if (d < 3.5) return 0;
  const ux = dx / d;
  const uy = dy / d;
  const t = WHEN[i];
  let worst = 0;
  let sum = 0;
  for (let m = 0; m < count; m++) {
    const j = m * 6;
    const on = men[j + 5] * (1 - Math.exp(-t / men[j + 5]));
    const px = men[j] + men[j + 2] * on - ex;
    const py = men[j + 1] + men[j + 3] * on - ey;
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
    const big = men[j + 4];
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
    c = (c / 9) * (1 - fade * smooth((u - 0.35) / 0.4));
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
    const at = lerp(l, lerp(from, l, smooth(WHEN[i] / T)), CLEARING.way);
    const c = coverAt(i, o.ax + o.ox + o.rx * at, o.ay + o.oy + o.ry * at, ez);
    sum += c * WEIGHT[i];
    w += WEIGHT[i];
    if (c > worst) worst = c;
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
  const now = o.k.x;
  const free = Math.min(C.room, roomOn(o, now, now));
  PICK.l = o.want;
  PICK.c = PICK.cost = here;
  for (let i = -C.steps; i <= C.steps; i++) {
    const l = (i / C.steps) * most;
    const by = l - o.want;
    if (Math.abs(by) < 0.1 || Math.abs(l - now) > C.span) continue;
    // Once it has set off one way it turns back once at most (and once
    // more in the tackle), and only for a look that is badly hidden.
    const against = o.way * by < 0;
    if (against && (o.turns >= turns || here < C.lost || o.t - o.moved < C.hold)) continue;
    if (roomOn(o, now, l) < free - 0.02) continue;
    const c = cover(o, l, ez);
    const turn = against ? C.back : 0;
    const cost = c + C.cost * Math.abs(l - now) + turn;
    if (cost < PICK.cost - C.gain) {
      PICK.l = l;
      PICK.c = c;
      PICK.cost = cost;
    }
  }
  return PICK;
}

function go(o, l) {
  const by = l - o.k.x;
  if (o.way * (l - o.want) < 0) o.turns++;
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
  const most = C.lean * (calm ? 0.5 : 1);
  // Someone has stepped into the way: pull up.
  const now = o.k.x;
  if (Math.abs(o.want - now) > 0.1 && roomOn(o, now, o.want) < Math.min(C.room, roomOn(o, now, now)) - 0.15) {
    o.want = now + o.k.v * 0.1;
    o.k.a = 0;
    trackPlan(o.k, o.want, 0, 0.3, 4);
  }
  const here = cover(o, o.want, ez + o.up);
  if (here < C.stir) {
    o.doubt = 0;
    return;
  }
  const pick = bestLean(o, ez + o.up, most, here);
  let l = pick.l;
  const left = pick.c;
  const top = Math.max(o.base, C.lift * (calm ? 0.6 : 1));
  // (A blockage only foreseen has to hold for a moment.)
  o.doubt = left > C.lost ? o.doubt + 1 : 0;
  if (o.doubt > 0 && o.up < top - 0.05 && (o.doubt >= C.sure || still || coverAt(0, o.x, o.y, ez + o.up) > 0.5)) {
    // No lean clears him: the least rise that does, with the lean that suits it.
    let best = left;
    let up = o.up;
    for (let i = 1; i <= 3; i++) {
      const u = lerp(o.up, top, 0.4 + 0.3 * (i - 1));
      const p = bestLean(o, ez + u, most, cover(o, o.want, ez + u));
      if (p.c < best - (up === o.up ? 0.12 : 0.06)) {
        best = p.c;
        up = u;
        l = p.l;
        if (best < 0.15) break;
      }
    }
    o.up = up;
  }
  if (l !== o.want) go(o, l);
}

// One frame. (ex, ey) are his eyes and `ez` their height; `spot` is where
// a tackle will end. Leaves the camera at o.x, o.y and the rise at o.up.
export function stepClearing(o, s, c, spot, still, ex, ey, ez, dt, calm) {
  if (!(dt > 0)) return;
  o.t += dt;
  if (still) o.still += dt;
  // While nothing is asked of it the view rides with his eyes; once it
  // has moved off them it holds its ground.
  const busy = o.moved > -9 || o.up > o.base;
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
  if (o.wait <= 0 && o.still < CLEARING.late) {
    o.wait = CLEARING.every;
    choose(o, s, c, spot, still, ez, calm);
  }
  const l = trackTo(o.k, o.want, 0, 10, dt);
  o.x = o.ax + o.ox + o.rx * l;
  o.y = o.ay + o.oy + o.ry * l;
}

// How long a rise of `climb` yards takes.
export const clearingTime = (climb) => Math.max(0.7, (1.7 * Math.abs(climb)) / CLEARING.climb);
