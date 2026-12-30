// What lies behind a play in one of the venues: a coarse ring of sectors
// round midfield, read once from the built stadium's seats, screens and
// light banks and from the broad character of its kind.

import { MID_X, DEG, clamp, smooth } from "./geom.js";

const MID_Y = 50, N = 48, TAU = Math.PI * 2;
const num = (v, d) => (Number.isFinite(v) ? v : d);
const sector = (a) => ((Math.round((a / TAU) * N) % N) + N) % N;
const off = (a, b) => { const d = Math.abs(a - b) % TAU; return d > Math.PI ? TAU - d : d; };

// Each kind's signature, as stretches of the bowl seen from midfield:
// [bearing°, half width°, weight, from z, to z]. 90° is the north end.
// `roof` is how far built structure rises over the top seats, `open` the
// stretches where the outside shows over low seats, `seat` the top of the
// seats where none are known, `board` how much a screen filling the view
// counts against it, `full` the share of the frame that shows it in
// full, `views` the bearings worth looking along, best first.
const KINDS = {
  open: {
    name: "open", full: 0.28, roof: 14, seat: 42, open: [[90, 28, 6, 70]],
    marks: [[90, 28, 1, 5, 55], [0, 40, 0.25, 15, 55], [180, 40, 0.15, 15, 55]],
    views: [90, 80, 100, 70, 110, 60, 120],
  },
  mast: {
    name: "mast", roof: 16, seat: 42, open: [],
    marks: [[10, 45, 1, 22, 78], [90, 22, 0.8, 20, 72], [180, 40, 0.5, 25, 70], [270, 20, 0.3, 20, 70]],
    views: [62, 72, 52, 82, 42, 94, 30],
  },
  span: {
    name: "span", board: 0.7, roof: 22, seat: 50, open: [],
    marks: [[90, 28, 1, 15, 78], [0, 50, 0.75, 30, 80], [180, 50, 0.6, 30, 80], [270, 25, 0.4, 15, 60]],
    views: [84, 96, 70, 110, 56, 124, 42],
  },
  halo: {
    name: "halo", board: 0.4, roof: 16, seat: 48, open: [],
    marks: [[90, 32, 1, 18, 80], [270, 30, 0.75, 18, 80], [0, 55, 0.55, 30, 68], [180, 55, 0.45, 30, 68]],
    views: [84, 96, 70, 110, 56, 124, 44],
  },
  heritage: {
    name: "heritage", board: 0.6, roof: 16, seat: 38, open: [],
    marks: [[90, 35, 1, 12, 72], [0, 50, 0.7, 15, 62], [180, 50, 0.6, 15, 62], [270, 30, 0.6, 12, 72]],
    views: [86, 74, 100, 62, 112, 48],
  },
  cauldron: {
    name: "cauldron", roof: 18, seat: 48, open: [],
    marks: [[90, 28, 0.85, 20, 66], [0, 55, 1, 25, 72], [180, 55, 0.8, 25, 72], [270, 25, 0.5, 20, 62]],
    views: [64, 50, 78, 36, 116, 92, 130],
  },
};
const ANY = { name: "", roof: 14, seat: 44, open: [], marks: [[90, 40, 0.8, 18, 65], [0, 50, 0.6, 20, 65], [180, 50, 0.5, 20, 65]], views: [80, 100, 64, 116] };

const SCREENS = [{ at: [MID_X, 160, 38], w: 40, h: 20 }, { at: [MID_X, -60, 38], w: 40, h: 20 }];
const BANKS = [212, -32, 146, 34].map((a) => ({ at: [MID_X + Math.cos(a * DEG) * 80, MID_Y + Math.sin(a * DEG) * 80, 62] }));
const placed = (o) => o && o.at && Number.isFinite(o.at[0]) && Number.isFinite(o.at[1]) && Number.isFinite(o.at[2]);

// Distance along (dx, dy) from (x, y) to an ellipse about midfield.
function reach(x, y, dx, dy, a, b) {
  const px = (x - MID_X) / a, py = (y - MID_Y) / b, vx = dx / a, vy = dy / b;
  const A = vx * vx + vy * vy, B = px * vx + py * vy, C = px * px + py * py - 1;
  const disc = B * B - A * C;
  if (A < 1e-12 || disc < 0) return 0;
  return Math.max(0, (-B + Math.sqrt(disc)) / A);
}

const known = new WeakMap();

export function backdropOf(st) {
  let V = known.get(st);
  if (!V) known.set(st, (V = read(st)));
  return V;
}

function read(st) {
  const K = Object.hasOwn(KINDS, st.venue) ? KINDS[st.venue] : ANY;
  const bowl = st.bowl || {};
  const hw = clamp(num(bowl.hw, 39.67), 30, 60), hl = clamp(num(bowl.hl, 74), 60, 100);
  const depth = clamp(num(bowl.depth, 66), 30, 90), rim = clamp(num(bowl.top, 55), 30, 80);

  // The seats, thinned to a few thousand.
  const top = new Float32Array(N), sky = new Float32Array(N), cnt = new Float32Array(N);
  const seats = Array.isArray(st.seats) ? st.seats : [];
  const step = Math.max(1, Math.floor(seats.length / 5000));
  let seen = 0;
  for (let i = 0; i < seats.length; i += step) {
    const s = seats[i];
    if (!s || !Number.isFinite(s.x) || !Number.isFinite(s.y) || !Number.isFinite(s.z)) continue;
    const k = sector(Math.atan2(s.y - MID_Y, s.x - MID_X));
    if (s.z > top[k]) top[k] = s.z;
    sky[k] += num(s.sky, 0.8); cnt[k]++; seen++;
  }
  const mark = new Float32Array(N), lo = new Float32Array(N), hi = new Float32Array(N), roof = new Float32Array(N), out = new Float32Array(N), dark = new Float32Array(N);
  let mean = 0, m = 0;
  for (let k = 0; k < N; k++) if (cnt[k]) { sky[k] /= cnt[k]; mean += sky[k]; m++; }
  mean = m ? mean / m : 0.8;
  const real = seen > 200;
  for (let k = 0; k < N; k++) {
    const a = (k / N) * TAU;
    let gap = null;
    for (const o of K.open) if (off(a, o[0] * DEG) < o[1] * DEG) gap = o;
    if (!real) top[k] = gap ? gap[2] : K.seat;
    else if (!cnt[k]) top[k] = gap ? 2 : K.seat * 0.6;
    // Where the seats fall away in a stretch known to open out.
    if (gap) out[k] = 1 - smooth((top[k] - 12) / 18);
    roof[k] = out[k] > 0.5 ? top[k] : Math.max(top[k] + K.roof, Math.min(rim, top[k] + K.roof * 2));
    dark[k] = real && cnt[k] ? clamp((mean - sky[k]) / 0.12, 0, 1) : 0;
    for (const [b, w, wt, z0, z1] of K.marks) {
      const v = wt * (1 - smooth((off(a, b * DEG) / DEG - w * 0.6) / (w * 0.7)));
      if (v > mark[k]) { mark[k] = v; lo[k] = z0; hi[k] = z1; }
    }
    if (gap && real) mark[k] *= 0.4 + 0.6 * out[k];
    // Arches, glass and towers rise well over low end seats.
    else if (!gap && mark[k] > 0.5) roof[k] = Math.max(roof[k], hi[k]);
  }

  const screens = (Array.isArray(st.screens) && st.screens.some(placed) ? st.screens.filter(placed) : SCREENS).slice(0, 4)
    .map((s) => ({ x: s.at[0], y: s.at[1], z: s.at[2], w: num(s.w, 40) / 2, h: num(s.h, 20) / 2 }));
  const banks = (Array.isArray(st.banks) && st.banks.some(placed) ? st.banks.filter(placed) : BANKS).slice(0, 8).map((s) => [s.at[0], s.at[1], s.at[2]]);

  // The stands as two rounded walls: the foot and the back of the seats.
  const wa = hw * 1.06, wb = hl * 1.04, ra = hw + depth * 0.72, rb = hl + depth * 0.62;

  // What a ray from e along (dx, dy, dz) ends on. Fills `o`.
  const hit = { k: 0, z: 0, what: 0 };
  function cast(ex, ey, ez, dx, dy, dz) {
    const t0 = reach(ex, ey, dx, dy, wa, wb);
    if (ez + dz * t0 < 0) { hit.what = 0; hit.k = 0; hit.z = 0; return hit; }
    const t1 = Math.max(t0 + 1, reach(ex, ey, dx, dy, ra, rb));
    const k = sector(Math.atan2(ey + dy * t1 - MID_Y, ex + dx * t1 - MID_X));
    const z = ez + dz * t1;
    hit.k = k; hit.z = z;
    hit.what = z < top[k] ? 1 : out[k] > 0.5 ? (z < hi[k] ? 3 : 4) : z < roof[k] ? 2 : 4;
    return hit;
  }

  // How squarely a screen stands behind the ray, 0 to 1.
  function onScreen(ex, ey, ez, dx, dy, dz, pad = 0) {
    for (const s of screens) {
      const t = (s.y - ey) / dy;
      if (!(t > 0) || !Number.isFinite(t)) continue;
      const u = Math.abs(ex + dx * t - s.x) - s.w - pad, v = Math.abs(ez + dz * t - s.z) - s.h - pad;
      if (u < 3 && v < 3) return 1 - smooth(Math.max(u, v) / 3);
    }
    return 0;
  }
  // How near a light bank lies to the direction (dx, dy, dz), 0 to 1.
  function onBank(ex, ey, ez, dx, dy, dz) {
    const l = Math.hypot(dx, dy, dz) || 1;
    let most = 0;
    for (const b of banks) {
      const x = b[0] - ex, y = b[1] - ey, z = b[2] - ez, c = (x * dx + y * dy + z * dz) / (l * (Math.hypot(x, y, z) || 1));
      if (c > 0.97) most = Math.max(most, smooth((c - 0.97) / 0.025));
    }
    return most;
  }

  return { kind: K.name, board: K.board ?? 1, full: K.full ?? 0.4, views: K.views.map((v) => v * DEG), top, roof, mark, lo, hi, out, dark, screens, banks, cast, onScreen, onBank, real };
}

const GX = [-0.8, -0.4, 0, 0.4, 0.8], GY = [-0.5, -0.1, 0.25, 0.55, 0.85];

// Reads the backdrop of a view from e toward yaw and `up` (radians above
// level), `tv` the tangent of its half height. `L` is the light:
// { sun, elev, night }. Returns shares of the frame:
//   sig    how much of the venue's signature shows, 0 to 1
//   built  share of stands, structure and scenery
//   sky    share of empty sky
//   board  share of bright screen
//   dark   how shaded the stands in view are
//   lit    how far the sun falls on them, -1 to 1
export function look(V, L, ex, ey, ez, yaw, up, tv, aspect, o = {}) {
  const cy = Math.cos(yaw), sy = Math.sin(yaw), cu = Math.cos(up), su = Math.sin(up);
  let sig = 0, built = 0, sky = 0, board = 0, dark = 0, lit = 0;
  const th = tv * aspect;
  for (let j = 0; j < 5; j++) {
    const v = GY[j] * tv, fz = su + cu * v, ff = cu - su * v;
    for (let i = 0; i < 5; i++) {
      const r = GX[i] * th, dx = cy * ff + sy * r, dy = sy * ff - cy * r;
      const h = V.cast(ex, ey, ez, dx, dy, fz);
      if (h.what === 0) continue;
      const k = h.k;
      if (fz > 0 && V.onScreen(ex, ey, ez, dx, dy, fz)) board += 1;
      if (h.what === 4) { sky += 1; continue; }
      built += 1;
      if (h.what === 1) dark += V.dark[k];
      const m = V.mark[k];
      if (m > 0) {
        // The lower stands under a signature carry a little of it.
        const z = h.z, band = z >= V.lo[k] ? (z <= V.hi[k] ? 1 : 0.5) : 0.5 * smooth((z - V.lo[k] * 0.2) / (V.lo[k] * 0.8 + 1e-6));
        sig += m * band;
      }
      if (L.sun !== null) lit += -Math.cos((k / N) * TAU - L.sun);
    }
  }
  const n = 25;
  o.sig = Math.min(1, sig / (n * V.full));
  o.built = built / n; o.sky = sky / n; o.board = board / n; o.tall = aspect < 1.3;
  o.dark = built ? dark / built : 0;
  o.lit = built ? lit / built : 0;
  return o;
}

// Whether something bright stands right behind the point (x, y, z) seen from e.
export function glare(V, L, ex, ey, ez, x, y, z) {
  const dx = x - ex, dy = y - ey, dz = z - ez;
  if (dz <= 0) return 0;
  let g = V.onScreen(ex, ey, ez, dx, dy, dz, 2) * (L.night ? 1 : 0.7);
  if (L.night) g = Math.max(g, V.onBank(ex, ey, ez, dx, dy, dz));
  else if (L.sun !== null) {
    const c = (dx * L.sx + dy * L.sy + dz * L.sz) / (Math.hypot(dx, dy, dz) || 1);
    g = Math.max(g, smooth((c - 0.85) / 0.12));
  }
  return g;
}

// The light a world is drawn in.
export function lightOf(world) {
  const parts = (world && world.parts) || {}, lk = parts.look || {}, th = parts.theme || {};
  const st = (world && world.staging) || {};
  const id = String(lk.id || th.time || "");
  const night = id.startsWith("night") || th.time === "night";
  const sun = !night && Number.isFinite(st.sun) ? st.sun : null;
  const elev = clamp(num(lk.elev, 0.9), 0.1, 1.5);
  const c = Math.cos(elev), s = sun ?? 0;
  return { sun, elev, night, sx: Math.cos(s) * c, sy: Math.sin(s) * c, sz: Math.sin(elev), low: sun === null ? 0 : 1 - smooth((elev - 0.6) / 0.5) };
}

// One number for how well a view shows the venue.
export function worth(V, L, o, yaw) {
  let w = o.sig + o.built * 0.25;
  w -= Math.max(0, o.sky - 0.25) * 1.2;
  // A tall picture leaves a screen little else beside it.
  if (o.tall) w -= Math.max(0, o.board - 0.08) * 3 * Math.max(0.6, V.board);
  else w -= Math.max(0, o.board - (L.night ? 0.15 : 0.25)) * (L.night ? 1.2 : 0.8) * V.board;
  w -= o.dark * 0.4 * o.built;
  if (L.sun !== null) {
    const into = smooth((Math.cos(yaw - L.sun) - 0.5) / 0.4);
    w -= into * (0.2 + 0.5 * L.low);
    w += o.lit * o.built * 0.15;
  }
  return w;
}
