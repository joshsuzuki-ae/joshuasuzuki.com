// Where to watch a kick from. The sideline view opens on a cut, so the
// kick may open from its own spot on the same side of the field; after
// it lands the camera glides back to where the view rests.
import { clamp, smooth } from "./flight.js";
import { FIELD_WIDTH } from "./stage.js";
import { MID, POSTS } from "./kick-path.js";

const DEG = Math.PI / 180;
const lerp = (a, b, k) => a + (b - a) * k;
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
export const tanOf = (fov) => Math.tan((fov * DEG) / 2);
const fovOf = (t) => (2 * Math.atan(t)) / DEG;

// Where a point falls in the picture, as shares from the left and top.
// `d` is its depth; behind the eye it is negative.
export function seen(cam, aspect, p) {
  const dx = p[0] - cam.x, dy = p[1] - cam.y, dz = p[2] - cam.z;
  const cy = Math.cos(cam.yaw), sy = Math.sin(cam.yaw), cp = Math.cos(cam.pitch), sp = Math.sin(cam.pitch);
  const ahead = dx * cy + dy * sy, d = ahead * cp + dz * sp, f = Math.max(1e-3, d), t = tanOf(cam.fov);
  return { x: 0.5 + (dx * sy - dy * cy) / f / (t * aspect) / 2, y: 0.5 - (-ahead * sp + dz * cp) / f / t / 2, d };
}

// The part of the picture left clear by the score bug and the buttons.
export function clearBox(w, h) {
  const narrow = w < h;
  const side = narrow ? 0.1 : 0.09;
  return { l: side, r: 1 - side, t: clamp(narrow ? 0.2 : 80 / h, 0.13, 0.24), b: clamp(1 - (narrow ? 150 : 100) / h, 0.76, 0.86) };
}

// Aim and lens that fit `pts` into `box` from eye `e`.
export function fit(e, pts, aspect, box, { least = 30, most = 70 } = {}) {
  let sx = 0, sy = 0;
  for (const p of pts) { const a = Math.atan2(p[1] - e[1], p[0] - e[0]); sx += Math.cos(a); sy += Math.sin(a); }
  const cam = { x: e[0], y: e[1], z: e[2], yaw: Math.atan2(sy, sx), pitch: 0, roll: 0, fov: 50 };
  let t = 0.5, need = 0.5;
  for (let i = 0; i < 5; i++) {
    const cy = Math.cos(cam.yaw), syw = Math.sin(cam.yaw), cp = Math.cos(cam.pitch), sp = Math.sin(cam.pitch);
    let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
    for (const p of pts) {
      const dx = p[0] - e[0], dy = p[1] - e[1], dz = p[2] - e[2];
      const ah = dx * cy + dy * syw, f = Math.max(1, ah * cp + dz * sp);
      const u = (dx * syw - dy * cy) / f, v = (-ah * sp + dz * cp) / f;
      x0 = Math.min(x0, u); x1 = Math.max(x1, u); y0 = Math.min(y0, v); y1 = Math.max(y1, v);
    }
    need = Math.max((x1 - x0) / (2 * (box.r - box.l) * aspect), (y1 - y0) / (2 * (box.b - box.t)));
    t = clamp(need, tanOf(least), tanOf(most));
    // Turn so the middle of the points sits in the middle of the box.
    const wu = ((box.l + box.r) - 1) * t * aspect, wv = (1 - (box.t + box.b)) * t;
    cam.yaw -= Math.atan((x0 + x1) / 2) - Math.atan(wu);
    cam.pitch += Math.atan((y0 + y1) / 2) - Math.atan(wv);
  }
  cam.fov = fovOf(t);
  cam.need = fovOf(need);
  return cam;
}

export function samples(K, t0, t1, n = 10) {
  const out = [];
  for (let i = 0; i <= n; i++) out.push(K.at(lerp(t0, t1, i / n)));
  return out;
}
const postPts = (wide = 1.5) => [[MID - POSTS.half - wide, POSTS.y, 0], [MID + POSTS.half + wide, POSTS.y, 0], [MID - POSTS.half, POSTS.y, 12.5], [MID + POSTS.half, POSTS.y, 12.5]];

// Lowest point of the far screen in the picture, or null.
export function footOf(cam, aspect, board) {
  if (!board || !board.at) return null;
  const [x, y, z] = board.at;
  let foot = null;
  for (const k of [-0.5, 0, 0.5]) {
    const s = seen(cam, aspect, [x + k * board.w, y, z - board.h / 2]);
    if (s.d >= 0.3 && (foot === null || s.y > foot)) foot = s.y;
  }
  return foot;
}

// Plans the camera for kick K. base: the resting camera. `plan` is the
// kick the opening shot is chosen for, the same however it turns out.
// Returns { at(t, base) -> cam, leave, gone }.
export function planCamera(K, base, { w = 1280, h = 720, clear = null, board = null, plan = K, hold = 0.7 } = {}) {
  const aspect = w / Math.max(1, h), box = clearBox(w, h), narrow = aspect < 1;
  const inward = base.x < MID ? 1 : -1;
  const X = (off) => (inward > 0 ? off : FIELD_WIDTH - off);
  const most = narrow ? 80 : 60, least = narrow ? 48 : K.low ? 32 : 36;
  const lim = { least, most };
  const P = plan, y0 = P.from[1], y1 = P.to[1];
  const all = samples(P, 0, Math.min(P.end, P.land + 0.4), 12);
  const ends = P.posts ? postPts(4) : [[P.to[0], P.to[1] + 4, 0], [P.to[0] - 4, P.to[1], 0], [P.to[0] + 4, P.to[1], 0]];

  // The resting spot, then spots behind the kick on the same side.
  const cands = [[base.x, base.y, base.z], [base.x, base.y, 4]];
  if (P.low) for (const off of [8, 13]) for (const back of [0, 6]) cands.push([X(off), y0 - back, 3.5]);
  else for (const back of [0, 8, 16, 26]) for (const off of [3, 9, 15]) cands.push([X(off), Math.max(-8, y0 - back), 3.5 + back * 0.1]);
  let best = null, score = 1e9;
  for (const e of cands) {
    const c = fit(e, [...all, ...ends], aspect, box, lim);
    const away = Math.hypot(e[0] - base.x, e[1] - base.y);
    const toEnd = Math.hypot(P.to[0] - e[0], P.to[1] - e[1]);
    const turnBy = Math.abs(wrap(c.yaw - base.yaw));
    let s = Math.max(0, c.need - most) * 6 + c.need * 0.5 + away * 0.6 + turnBy * 15 + Math.max(0, turnBy - 0.9) * 200;
    if (P.posts) {
      // The posts want to be seen nearly face on.
      const square = (POSTS.y - e[1]) / Math.max(1, Math.hypot(MID - e[0], POSTS.y - e[1]));
      s += Math.max(0, 0.93 - square) * 150 + toEnd * 0.3;
    } else {
      // A punt reads best from partway round to its side.
      const sideOn = Math.abs(Math.sin(Math.atan2(P.to[1] - e[1], P.to[0] - e[0]) - Math.atan2(P.dir[1], P.dir[0])));
      s += Math.max(0, 0.5 - sideOn) * 40 + toEnd * 0.25;
    }
    if (Math.hypot(P.from[0] - e[0], y0 - e[1]) < 10) s += 40;
    if (y1 < e[1]) s += 100;
    if (clear && clear.blocks) s += 30 * (clear.blocks(e[0], e[1], e[2], P.from[0], P.from[1], 1) + clear.blocks(e[0], e[1], e[2], P.to[0], P.to[1], P.to[2]));
    if (s < score) { score = s; best = c; }
  }
  const e = [best.x, best.y, best.z];
  const follow = best.need > most;
  // Too wide for one frame: open on the start and follow it in.
  const open = follow ? fit(e, samples(P, 0, P.land * 0.5, 6), aspect, box, lim) : best;
  keepHigh(open, base, aspect, h, board);
  // A long way home, the camera rides part of it alongside the ball.
  const far = Math.hypot(e[0] - base.x, e[1] - base.y);
  // It stays well behind where the ball comes down.
  const room = Math.max(0, K.to[1] - (narrow ? 40 : 30) - e[1]);
  const ride = far > 14 && base.y > e[1] + 1 ? Math.min(0.45, (far - 8) / far, room / (base.y - e[1])) : 0;
  const e2 = ride ? [lerp(e[0], base.x, ride * 0.5), lerp(e[1], base.y, ride), e[2]] : e;
  // Close in on where it comes down.
  const tail = Math.min(K.end, K.land + 0.45);
  const near = K.posts ? [...samples(K, K.land * 0.7, tail, 6), ...postPts(2.5)] : [...samples(K, K.land * 0.7, tail, 6), [K.to[0] - 5, K.to[1], 0], [K.to[0] + 5, K.to[1], 0], [K.to[0], K.to[1], 6]];
  const close = fit(e2, near, aspect, box, { least: Math.max(least * 0.8, open.fov * (follow ? 0.6 : 0.7)), most });
  const shut = follow || ride ? close : mixCam(best, close, K.low ? 0.3 : 0.65);
  if (ride && !follow) {
    shut.fov = Math.max(shut.fov, lerp(open.fov, close.fov, 0.75));
    shut.yaw = open.yaw + wrap(shut.yaw - open.yaw) * 0.9;
  }

  const away = Math.hypot(e2[0] - base.x, e2[1] - base.y), turnBy = Math.abs(wrap(shut.yaw - base.yaw));
  const back = clamp(1 + away / 30 + turnBy * 0.5, 1.1, 2.6);
  const leave = K.land + hold;
  // The way home arcs up and in over the turf, clear of the sideline.
  const lift = clamp(away / 8, 0, 3);
  const t0 = K.land * (follow || ride ? 0.1 : 0.3), span = K.land * (follow ? 0.95 : ride ? 1.1 : 0.9);
  // Where the light's shadows centre: ahead of the camera, without the
  // jump the usual rule makes as the pitch crosses level.
  const usual = (c) => { const d = c.pitch < -0.05 ? Math.min(60, c.z / Math.tan(-c.pitch)) : 20; return [c.x + Math.cos(c.yaw) * d, c.y + Math.sin(c.yaw) * d]; };
  return {
    open, shut, leave, gone: leave + back,
    focus(t, c, now = base) {
      const u = t <= leave ? 0 : ease((t - leave) / back), home = usual(now);
      return [lerp(c.x + Math.cos(c.yaw) * 30, home[0], u), lerp(c.y + Math.sin(c.yaw) * 30, home[1], u)];
    },
    at(t, now = base) {
      const c = mixCam(open, shut, smooth((t - t0) / span));
      if (follow) keepIn(c, K.at(clamp(t, 0, K.land)), aspect, box);
      if (t <= leave) return c;
      const u = ease((t - leave) / back);
      const o = mixCam(c, now, u), bow = Math.sin(Math.PI * u);
      o.z += lift * bow;
      o.x += inward * lift * 0.8 * bow;
      return o;
    },
  };
}

// Turns just enough to keep a followed ball inside the box.
function keepIn(cam, p, aspect, box) {
  const s = seen(cam, aspect, p), t = tanOf(cam.fov);
  const x = clamp(s.x, box.l, box.r), y = clamp(s.y, box.t, box.b);
  cam.yaw -= Math.atan((2 * s.x - 1) * t * aspect) - Math.atan((2 * x - 1) * t * aspect);
  cam.pitch -= Math.atan((2 * s.y - 1) * t) - Math.atan((2 * y - 1) * t);
}

// The page seats its banner under the far screen as the first frame shows
// it. Tilting down a little keeps the screen no lower than at rest.
function keepHigh(cam, base, aspect, h, board) {
  const was = footOf(base, aspect, board);
  if (was === null) return;
  const top = Math.max(was, 0.43 - clamp(h * 0.03, 10, 28) / h);
  for (let i = 0; i < 3; i++) {
    const f = footOf(cam, aspect, board);
    if (f === null || f <= top) return;
    const t = tanOf(cam.fov);
    cam.pitch -= Math.atan((2 * f - 1) * t) - Math.atan((2 * top - 1) * t);
  }
}

// Eases in and out, with a lower top speed than a smoother curve.
const ease = (u) => 0.5 - 0.5 * Math.cos(Math.PI * clamp(u));
export function mixCam(a, b, k) {
  return { x: lerp(a.x, b.x, k), y: lerp(a.y, b.y, k), z: lerp(a.z, b.z, k), yaw: a.yaw + wrap(b.yaw - a.yaw) * k, pitch: lerp(a.pitch, b.pitch, k), roll: 0, fov: fovOf(lerp(tanOf(a.fov), tanOf(b.fov), k)) };
}

// For a camera that stays put: moves a kick's ends onto turf in view and
// lowers its arc under the top of the picture.
export function inView(cam, w, h) {
  const aspect = w / Math.max(1, h), box = clearBox(w, h);
  const ok = (p, m = 0) => { const s = seen(cam, aspect, p); return s.d > 6 && s.x > box.l - m && s.x < box.r + m && s.y < box.b + m && s.y > box.t; };
  const spots = [];
  for (let m = 0; m < 0.2 && spots.length < 12; m += 0.06) {
    spots.length = 0;
    for (let y = -6; y <= 106; y += 3) for (let x = 6; x <= FIELD_WIDTH - 6; x += 3) if (ok([x, y, 0.3], m)) spots.push([x, y]);
  }
  const near = (p, lo = -99, hi = 999) => {
    if (p[1] >= lo && p[1] <= hi && ok(p, 0.03)) return p;
    let best = null, bd = 1e9;
    for (const [x, y] of spots) {
      if (y < lo || y > hi) continue;
      const d = Math.hypot((x - p[0]) * 1.5, y - p[1]);
      if (d < bd) { bd = d; best = [x, y, p[2]]; }
    }
    return best || p;
  };
  return {
    from: (p) => near(p, -99, POSTS.y - 16),
    // A miss goes to the side still in view.
    side(k, p, off) {
      const out = (d) => Math.abs(seen(cam, aspect, [p[0] + d * off, p[1], p[2]]).x - 0.5);
      return out(k) > 0.45 && out(-k) < out(k) ? -k : k;
    },
    both(a, b) {
      const len = b[1] - a[1], gap = Math.min(len, 24);
      const to = near(b, spots.length ? Math.min(...spots.map((s) => s[1])) + gap : -99);
      const from = near(a, -99, to[1] - gap);
      return [from, to];
    },
    lift(a, b, l) {
      let k = l;
      for (let i = 0; i < 8 && k > 5; i++) {
        const m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2 + k];
        if (seen(cam, aspect, m).y > box.t) break;
        k *= 0.85;
      }
      return k;
    },
  };
}
