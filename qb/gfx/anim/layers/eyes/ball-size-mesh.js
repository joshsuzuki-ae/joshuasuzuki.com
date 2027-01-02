// Where a true-size ball is held while a back comes by for it out of the
// gun. Held as far off as in the carry, it can go into a back who crowds
// it. It then moves aside from his body at the same distance from the
// eye, and comes in along the line of sight only as far as that leaves
// needed, going back out once he is by.
//
// Where the back is drawn with room to spare and offers his hands for
// the ball (`man.meet`, from anim/mesh/), the hands reach part of the way
// to him. That adds less to a ball already held further off, so the
// difference is made up beforehand.
import { clamp } from "../../locomotion/math.js";
import { B, P, toWorld } from "../../skeleton.js";

// With room made for the back and without: yards kept between the ball's
// middle and the line of his trunk, the furthest the ball moves aside in
// yards, the most of the carry's extra depth given up, and the least
// share of the usual distance it may end at.
const ROOMY = { clear: 0.36, aside: 0.2, most: 0.24, floor: 0.94 }, TIGHT = { clear: 0.3, aside: 0.18, most: 0.65, floor: 0 };
// Seconds ahead he is looked for, and how fast things change per second.
const AHEAD = 0.14, IN = 4, OUT = 3, SLIDE = 2.2, BACK = 0.8;
// The reach toward a back who offers his hands, as anim/mesh/meet.js
// lays it out, in arm lengths.
const REACH = { out: 0.3, low: 0.06, share: 0.5, rate: 3 };
const FURTHEST = 0.3;

const v3 = () => [0, 0, 0];
export const createRoom = () => ({ on: false, held: false, fresh: true, tight: 0, aside: 0, way: 0, yd: 1, lo: v3(), hi: v3(), top: v3(), v: v3(), meet: null, to: v3(), was: v3(), d: v3(), dt: 0 });

export function resetRoom(R) {
  R.on = R.held = false; R.fresh = true; R.tight = R.aside = R.way = 0; R.meet = null;
  for (let i = 0; i < 3; i++) R.was[i] = R.d[i] = 0;
  return R;
}

function segGap(R, a, b, p, u) {
  const ex = b[0] - a[0], ey = b[1] - a[1], ez = b[2] - a[2];
  const px = p[0] - a[0] - R.v[0] * u, py = p[1] - a[1], pz = p[2] - a[2] - R.v[2] * u;
  const t = clamp((px * ex + py * ey + pz * ez) / (ex * ex + ey * ey + ez * ez || 1), 0, 1);
  return Math.hypot(px - ex * t, py - ey * t, pz - ez * t);
}
// Distance from `p` to the trunk and head of the back in `R`, `u` seconds on.
export const gapTo = (R, p, u = 0) => Math.min(segGap(R, R.lo, R.hi, p, u), segGap(R, R.hi, R.top, p, u));
const gapSoon = (R, p) => Math.min(gapTo(R, p, 0.03), gapTo(R, p, AHEAD));

// What the reach toward `to` adds to a ball at `c`.
function reachOf(c, to, w, L, o) {
  o[0] = o[1] = o[2] = 0;
  if (w > 0 && to[2] > 0.1) {
    let x = (to[0] - c[0]) * REACH.share, z = Math.max(0, (to[2] - c[2]) * REACH.share);
    const n = Math.hypot(x, z), cap = REACH.out * L;
    if (n > cap) { x *= cap / n; z *= cap / n; }
    o[0] = x * w; o[1] = clamp(to[1] - c[1], -REACH.low * L, 0.03 * L) * w; o[2] = z * w;
  }
  return o;
}

// Reads where the back is this frame. `X`: the mesh (timing.js). `it`,
// `man`: the back as drawn and as last posed. `k`: world yards per unit
// of view space. `scale`: the world's scale.
export function readRoom(R, X, it, man, V, qb, t, k, scale, dt, now) {
  R.dt = dt;
  if (now) resetRoom(R);
  R.on = !!it && X.on && !X.one && X.kind !== "fake" && Number.isFinite(it.x + it.y) && t < X.t + 0.8;
  if (!R.on) return R;
  const c = Math.cos(V.face), n = Math.sin(V.face), p = it.p;
  const view = (o, x, y, z) => { x -= V.at[0]; y -= V.at[1]; o[0] = (-x * n + y * c) / k; o[1] = (z - V.at[2]) / k; o[2] = (x * c + y * n) / k; };
  view(R.lo, it.x, it.y, 0.95 * scale); view(R.hi, it.x, it.y, 1.5 * scale); view(R.top, it.x, it.y, 1.75 * scale);
  if (man && man.fk && man.frame) {
    const at = (i) => toWorld(man.frame, P(man.fk, i)), a = at(B.pelvis);
    if (Math.hypot(a[0] - it.x, a[1] - it.y) < 0.6 * scale) {
      const l = at(B.upperarm_l), r = at(B.upperarm_r), h = at(B.head);
      view(R.lo, a[0], a[1], a[2]); view(R.hi, (l[0] + r[0]) / 2, (l[1] + r[1]) / 2, (l[2] + r[2]) / 2); view(R.top, h[0], h[1], h[2]);
    }
  }
  const vx = (it.v ? it.v[0] : p.vx || 0) - (qb.vx || 0), vy = (it.v ? it.v[1] : p.vy || 0) - (qb.vy || 0);
  R.v[0] = (-vx * n + vy * c) / k; R.v[2] = (vx * c + vy * n) / k;
  R.yd = scale / k;
  R.meet = man && man.meet && man.meet.at ? man.meet : null;
  if (R.meet) view(R.to, R.meet.at[0], R.meet.at[1], R.meet.at[2]);
  return R;
}

const c0 = v3(), d0 = v3(), d1 = v3(), e = v3(), f = v3(), g = v3(), goal = v3();
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const shift = (K, o, x, y, z) => {
  o.c[0] += x; o.c[1] += y; o.c[2] += z;
  o.body[0] += (x / K.L) * 0.8; o.body[1] += Math.min(0, y) / K.L; o.body[2] += z / K.L;
};
// `p` moved `s` aside at the same distance from the eye, then scaled by `m`.
function asideOf(p, s, o, m = 1) {
  const x = p[0] + s, q = (m * len(p)) / Math.hypot(x, p[1], p[2]);
  o[0] = x * q; o[1] = p[1] * q; o[2] = p[2] * q;
  return o;
}

// Where the ball ends up once moved and reached out with.
function endOf(K, R, c, s, m) {
  for (let i = 0; i < 3; i++) f[i] = c[i] + goal[i];
  asideOf(f, s, g, m);
  if (R.meet && R.meet.on) { reachOf(g, R.to, R.meet.w, K.L, f); for (let i = 0; i < 3; i++) g[i] += f[i]; }
  return g;
}

// Fits the held layout `o` to the back read into `R`. `live`: step on;
// otherwise keep what was last fitted, for the layout the ball left.
export function fitRoom(K, R, o, live = true) {
  if (!R || !(K.full > 0)) return o;
  const c = o.c, k = K.far / K.laid, less = 1 / k - 1;
  if (live) {
    let want = 0, aside = 0;
    for (let i = 0; i < 3; i++) goal[i] = d1[i] = 0;
    if (R.on && R.meet) {
      const M = R.meet, w = M.on ? M.w : 0, most = REACH.rate * K.L * R.dt;
      for (let i = 0; i < 3; i++) c0[i] = c[i] / k;
      reachOf(c0, R.to, w, K.L, d0);
      for (let i = 0; i < 3; i++) R.was[i] = M.fresh ? d0[i] : R.was[i] + clamp(d0[i] - R.was[i], -most, most);
      // Only ever further out, along the line of sight.
      reachOf(c, R.to, w, K.L, d1);
      const was = Math.hypot(c0[0] + R.was[0], c0[1] + R.was[1], c0[2] + R.was[2]) * k;
      const will = Math.hypot(c[0] + d1[0], c[1] + d1[1], c[2] + d1[2]);
      const more = clamp(was - will, 0, FURTHEST * K.L) / len(c);
      for (let i = 0; i < 3; i++) goal[i] = c[i] * more;
      // Kept at the height on screen the smaller ball had.
      goal[1] += R.was[1] * k - d1[1];
    } else R.was[0] = R.was[1] = R.was[2] = 0;
    if (R.on) {
      const how = R.meet ? ROOMY : TIGHT, clear = how.clear * R.yd, far = how.aside * R.yd;
      for (let i = 0; i < 3; i++) e[i] = c[i] + goal[i] + d1[i];
      const gap = gapSoon(R, e);
      if (gap < clear) {
        // Aside, away from him, keeping to the side first chosen.
        if (!R.way) R.way = gapTo(R, endOf(K, R, c, far, 1)) >= gapTo(R, endOf(K, R, c, -far, 1)) ? 1 : -1;
        aside = R.way * far;
        for (let i = 1; i < 10; i++) {
          const s = (R.way * far * i) / 10;
          if (gapSoon(R, endOf(K, R, c, s, 1)) >= clear) { aside = s; break; }
        }
        // Then in, only as far as still needed and only where it helps.
        const left = gapSoon(R, endOf(K, R, c, aside, 1));
        if (left < clear && gapSoon(R, endOf(K, R, c, aside, 1 + less * how.most)) > left + 0.01 * R.yd) {
          want = how.most;
          for (let i = 1; i < 10; i++) {
            const u = (how.most * i) / 10;
            if (gapSoon(R, endOf(K, R, c, aside, 1 + less * u)) >= clear) { want = u; break; }
          }
        }
        // Never so near that it looks much larger than the smaller ball did.
        if (how.floor > 0 && want > 0) {
          const was = Math.hypot(c[0] / k + R.was[0], c[1] / k + R.was[1], c[2] / k + R.was[2]) * k;
          const end = len(endOf(K, R, c, aside, 1));
          want = Math.min(want, Math.max(0, ((was * how.floor) / end - 1) / less));
        }
      }
    }
    const most = REACH.rate * K.L * R.dt, slide = (Math.abs(aside) > Math.abs(R.aside) ? SLIDE : BACK) * R.yd * R.dt;
    for (let i = 0; i < 3; i++) R.d[i] = R.fresh ? goal[i] : R.d[i] + clamp(goal[i] - R.d[i], -most, most);
    R.aside = R.fresh ? aside : R.aside + clamp(aside - R.aside, -slide, slide);
    if (!R.aside && !aside) R.way = 0;
    R.tight = R.fresh ? want : clamp(want, R.tight - OUT * R.dt, R.tight + IN * R.dt);
    R.fresh = false;
  }
  if (R.d[0] || R.d[1] || R.d[2]) shift(K, o, R.d[0], R.d[1], R.d[2]);
  if (R.aside || R.tight > 0) {
    asideOf(c, R.aside, f, 1 + less * R.tight);
    shift(K, o, f[0] - c[0], f[1] - c[1], f[2] - c[2]);
  }
  return o;
}
