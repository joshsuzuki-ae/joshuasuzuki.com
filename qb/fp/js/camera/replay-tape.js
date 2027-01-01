// What a finished play's tape holds, read once for the replay cameras, and
// the arithmetic they share. No DOM or WebGL here.
//
// A frame of the tape (app.frames in snap-flow.js) holds seven numbers a man
// (x, y, facing, vx, vy, down, ...) for the offense and then the defense, and
// ends with the ball's x, y, z, whether it flies, and the phase (0 live,
// 1 air, 2 after the catch, 3 dead). Frame i is at (i + 1) / 60 seconds.
// The taped ball is (0, 0, 0) while held and stays where it was caught.
import { CENTER_X, FIELD_WIDTH } from "../../../js/sim/field.js";
import { asPlayed, calledBack, penaltyMark } from "../../../js/gameday/screen-picture.js";
import { NO_YARDAGE_KINDS } from "../yardage.js";
import { freeTakeoff } from "./free-scramble-tape.js";

export { CENTER_X, FIELD_WIDTH };
export const HZ = 60;
export const SLOTS = 7;
export const DOWNFIELD = Math.PI / 2;
export const DEG = Math.PI / 180;
export const BODY = 2.05;

export const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a, b, k) => a + (b - a) * k;
export const smooth = (k) => {
  const c = clamp(k, 0, 1);
  return c * c * (3 - 2 * c);
};
export const smoother = (k) => {
  const c = clamp(k, 0, 1);
  return c * c * c * (c * (c * 6 - 15) + 10);
};
export const tanHalf = (fov) => Math.tan(fov * DEG * 0.5);
export const fovOf = (t) => (2 * Math.atan(t)) / DEG;
export const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

// The part of the picture the interface leaves open, as fractions from the
// left and the top. `under`, `over` and `side` are the shares the replay bar,
// the top strip and the side panel cover.
export function openArea({ under = 0, over = 0, side = 0 } = {}) {
  const bottom = 1 - clamp(under || 0, 0, 0.5);
  return { left: 0, right: 1 - clamp(side || 0, 0, 0.55), top: Math.min(clamp(over || 0, 0, 0.2), bottom - 0.3), bottom };
}

// Where a world point lands in the picture of camera `c` (yaw, pitch up
// positive, fov vertical degrees): u from the left, v from the top, d ahead.
export function project(c, aspect, x, y, z, out = {}) {
  const cy = Math.cos(c.yaw);
  const sy = Math.sin(c.yaw);
  const cp = Math.cos(c.pitch);
  const sp = Math.sin(c.pitch);
  const dx = x - c.x;
  const dy = y - c.y;
  const dz = z - c.z;
  const along = dx * cy + dy * sy;
  const d = along * cp + dz * sp;
  const r = dx * sy - dy * cy;
  const u = dz * cp - along * sp;
  const tv = tanHalf(c.fov);
  const k = 0.5 / (d > 1e-3 ? d : 1e-3);
  out.d = d;
  out.u = 0.5 + (r * k) / (tv * aspect);
  out.v = 0.5 - (u * k) / tv;
  return out;
}

// Zero-phase Gaussian smoothing, sigma in samples. The ends are held, so a
// path that starts or stops there eases in and out.
export function blur(a, sigma) {
  const n = a.length;
  const out = new Float64Array(n);
  if (sigma < 0.3 || n < 2) {
    out.set(a);
    return out;
  }
  const R = Math.ceil(sigma * 2.6);
  const w = new Float64Array(2 * R + 1);
  let sum = 0;
  for (let i = -R; i <= R; i++) sum += w[i + R] = Math.exp((-i * i) / (2 * sigma * sigma));
  const pad = new Float64Array(n + 2 * R);
  pad.fill(a[0], 0, R);
  pad.set(a, R);
  pad.fill(a[n - 1], n + R);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let j = 0; j <= 2 * R; j++) s += w[j] * pad[i + j];
    out[i] = s / sum;
  }
  return out;
}

// Brings a baked path to rest on its last sample, where the tape stops and
// the picture is held. `hz` is samples a second. Over the last `time`
// seconds the path's own pace falls smoothly to nothing.
export function rest(a, hz, time = 0.8) {
  const n = a.length - 1;
  const m = Math.min(Math.round(time * hz), Math.floor(n * 0.5));
  if (m < 3) return a;
  const out = Float64Array.from(a);
  let x = n - m;
  for (let j = 1; j <= m; j++) {
    x += 1 - smooth((j - 0.5) / m);
    out[n - m + j] = sampleAt(a, x);
  }
  return out;
}

// The largest value within R samples either side.
export function widen(a, R) {
  const n = a.length;
  const out = new Float64Array(n);
  const r = Math.max(0, Math.round(R));
  for (let i = 0; i < n; i++) {
    let m = a[i];
    for (let j = Math.max(0, i - r), e = Math.min(n - 1, i + r); j <= e; j++) if (a[j] > m) m = a[j];
    out[i] = m;
  }
  return out;
}

// A smooth series that stays at or above `a` nearly everywhere.
export function envelope(a, sigma) {
  return blur(widen(a, sigma * 1.6), sigma);
}

// Catmull-Rom through baked samples, x in samples.
export function sampleAt(a, x) {
  const n = a.length - 1;
  if (n < 1) return a[0];
  const c = clamp(x, 0, n);
  const i = Math.min(n - 1, Math.floor(c));
  const k = c - i;
  const p1 = a[i];
  const p2 = a[i + 1];
  const p0 = i > 0 ? a[i - 1] : 2 * p1 - p2;
  const p3 = i + 2 <= n ? a[i + 2] : 2 * p2 - p1;
  return 0.5 * (2 * p1 + (p2 - p0) * k + (2 * p0 - 5 * p1 + 4 * p2 - p3) * k * k + (3 * p1 - p0 - 3 * p2 + p3) * k * k * k);
}

// A grid of `hz` samples a second over a tape of `len` seconds.
export function grid(len, hz) {
  const n = Math.max(2, Math.ceil(len * hz - 1e-6));
  const dt = len / n;
  return { n: n + 1, dt, hz: 1 / dt, t: (i) => i * dt, at: (t) => clamp(t / dt, 0, n), make: () => new Float64Array(n + 1) };
}

export function fits(s, frames) {
  return !!(s && s.qb && s.offense && s.defense && frames && frames.length > 0 && frames[0] && frames[0].length === (s.offense.length + s.defense.length) * SLOTS + 5);
}

// Reads the play. Times are seconds from the first frame.
export function readPlay(s, frames) {
  if (!fits(s, frames)) return null;
  const all = [...s.offense, ...s.defense];
  const n = all.length;
  const o = n * SLOTS;
  const last = frames.length - 1;
  const idx = new Map(all.map((p, i) => [p.id, i]));
  const of = (id) => (id && idx.has(id) ? idx.get(id) : -1);
  const qb = of(s.qb.id);
  if (qb < 0) return null;
  const r = asPlayed(s.result) || {};
  const ti = s.throwInfo || null;
  const sec = (i) => i / HZ;
  const frameOf = (t) => clamp(Math.round(t * HZ) - 1, 0, last);

  let air = -1;
  let run = -1;
  let arrive = -1;
  for (let i = 0; i <= last; i++) {
    const ph = frames[i][o + 4];
    if (ph === 1 && air < 0) air = i;
    if (ph === 2 && run < 0) run = i;
    if (air >= 0 && arrive < 0 && i > air && ph !== 1) arrive = i;
  }
  // A handoff can leave one dead frame in the middle: the play is over where
  // the last run of dead frames begins.
  let dead = last;
  if (frames[last][o + 4] === 3) while (dead > 0 && frames[dead - 1][o + 4] === 3) dead--;
  if (air >= 0 && arrive < 0) arrive = last;

  const px = (j, i) => frames[i][j * SLOTS];
  const py = (j, i) => frames[i][j * SLOTS + 1];
  const at = (j, t, out = {}) => {
    const f = clamp(t * HZ, 0, last);
    const i = Math.min(last, Math.floor(f));
    const A = frames[i];
    const B = frames[Math.min(last, i + 1)];
    const c = j * SLOTS;
    const k = Math.abs(B[c] - A[c]) + Math.abs(B[c + 1] - A[c + 1]) > 2 ? 0 : f - i;
    out.x = A[c] + (B[c] - A[c]) * k;
    out.y = A[c + 1] + (B[c + 1] - A[c + 1]) * k;
    out.vx = A[c + 3];
    out.vy = A[c + 4];
    out.facing = A[c + 2];
    out.down = A[c + 5] > 0;
    return out;
  };
  const nearest = (from, to, x, y, i, not = -1) => {
    let b = -1;
    let bd = Infinity;
    for (let j = from; j < to; j++) {
      if (j === not) continue;
      const d = Math.hypot(px(j, i) - x, py(j, i) - y);
      if (d < bd) {
        bd = d;
        b = j;
      }
    }
    return { j: b, d: bd };
  };
  const nO = s.offense.length;

  const thrown = air >= 0;
  const away = thrown && !!(ti && ti.throwaway);
  let carrier = of(s.carrier);
  if (carrier < 0 && r.kind === "complete") carrier = of(r.catcher);
  if (carrier < 0 && r.kind === "int") carrier = of(r.by);
  if (carrier < 0 && r.kind === "run") carrier = of(s.byRole && s.byRole.rb && s.byRole.rb.id);
  if (carrier === qb) carrier = -1;
  const caught = thrown && (r.kind === "complete" || r.kind === "int") && carrier >= 0;
  const handed = !thrown && carrier >= 0 && (run >= 0 || r.kind === "run");
  const handoff = handed ? (run >= 0 ? run : frameOf(s.handoffT || 0)) : -1;
  const target = thrown && ti ? of(ti.targetId) : -1;
  const by = of(r.by);

  // Where the ball came down.
  let land = null;
  if (thrown) {
    const f = frames[Math.max(air, arrive - 1)];
    const g = frames[arrive];
    const use = g[o] === 0 && g[o + 1] === 0 ? f : g;
    land = { x: use[o], y: use[o + 1], z: clamp(use[o + 2], 0.3, 2.5) };
  }
  const from = thrown ? { x: px(qb, air), y: py(qb, air) } : { x: px(qb, 0), y: py(qb, 0) };

  let subject = qb;
  if (caught || handed) subject = carrier;
  else if (thrown && !away) {
    if (target >= 0) subject = target;
    else if (by >= 0) subject = by;
    else subject = nearest(0, nO, land.x, land.y, arrive, qb).j;
  }
  // The man contesting it.
  let other = -1;
  if (thrown && !away) {
    if (r.kind === "int") other = target;
    else if (!caught && by >= nO) other = by;
    else {
      const m = nearest(nO, n, px(subject, arrive), py(subject, arrive), arrive);
      if (m.d < 6) other = m.j;
    }
  } else if (!thrown) {
    other = by >= nO ? by : nearest(nO, n, px(subject, dead), py(subject, dead), dead).j;
  }
  const tackler = by >= nO ? by : -1;

  // When the quarterback took off with it.
  let takeoff = -1;
  if (!thrown && !handed) {
    const t = freeTakeoff(s, [s.tucked, s.crossedAt, s.optionKeep && s.scramble ? s.scramble.t0 : 0, r.kind === "scramble" && s.scramble ? s.scramble.t0 : 0]).filter((v) => Number.isFinite(v) && v > 0);
    if (t.length && (r.kind === "scramble" || s.qbRunner || s.tucked)) takeoff = frameOf(Math.min(...t));
    else if (r.kind === "scramble") {
      takeoff = dead;
      for (let i = 0; i <= dead; i++) {
        if (py(qb, i) > s.los) {
          takeoff = i;
          break;
        }
      }
    }
  }
  const left = s.scramble && Number.isFinite(s.scramble.t0) ? frameOf(s.scramble.t0) : -1;

  // Whoever has the ball at frame i, or -1 while it is loose.
  const holder = (i) => {
    if (thrown) return i < air ? qb : i >= arrive && caught ? carrier : -1;
    if (handed) return i < handoff ? qb : carrier;
    return qb;
  };
  const ball = (t, out = {}) => {
    const f = clamp(t * HZ, 0, last);
    const i = Math.min(last, Math.floor(f));
    const h = holder(i);
    out.air = thrown && i >= air && i < arrive;
    if (h >= 0) {
      at(h, t, out);
      out.z = 1.4;
      return out;
    }
    const A = frames[i];
    const B = frames[Math.min(last, i + 1)];
    const k = A[o + 4] === B[o + 4] ? f - i : 0;
    if (A[o] === 0 && A[o + 1] === 0) {
      out.x = land.x;
      out.y = land.y;
      out.z = land.z;
      return out;
    }
    out.x = A[o] + (B[o] - A[o]) * k;
    out.y = A[o + 1] + (B[o + 1] - A[o + 1]) * k;
    out.z = A[o + 2] + (B[o + 2] - A[o + 2]) * k;
    return out;
  };

  // The yardage mark on the turf (yardage.js): from the line to the spot.
  let mark = null;
  if (r.kind && !NO_YARDAGE_KINDS.has(r.kind) && !r.penalty && !r.spike && Number.isFinite(r.yards)) {
    const who = r.kind === "sack" || r.kind === "scramble" ? qb : carrier >= 0 ? carrier : qb;
    const start = r.kind === "sack" ? 0 : caught ? arrive : handed ? handoff : takeoff >= 0 ? takeoff : dead;
    mark = { from: clamp(s.los, 0, 100), to: clamp(s.los + r.yards, 0, 100), x: clamp(px(who, last), 2, FIELD_WIDTH - 2), t: sec(start), who };
  } else if (caught && calledBack(s.result)) mark = penaltyMark(s, { x: clamp(px(carrier, last), 2, FIELD_WIDTH - 2), y: py(carrier, last), t: sec(arrive), who: carrier });

  // Receivers in the order he reads them.
  const reads = [];
  for (const rd of [...(s.reads || [])].sort((a, b) => (a.n || 9) - (b.n || 9))) {
    const j = of(rd.id);
    if (j >= 0 && j !== qb && !reads.includes(j)) reads.push(j);
  }
  const routes = [];
  for (let j = 0; j < nO; j++) {
    const p = all[j];
    if (j === qb || p.pos === "OL" || p.pos === "QB") continue;
    if (reads.includes(j) || ((p.route || p.routeKey) && !(p.route && p.route.block) && p.routeKey !== "block")) routes.push(j);
  }

  const kind = away ? "away" : r.kind || "other";
  // Contact, where the whistle used to blow. A struggle may follow it.
  const tk = s.physics === 2 ? s.tackle : null;
  const met = tk && Number.isFinite(tk.t0) && Math.abs(sec(dead) - tk.t1) < 0.2 ? { met: sec(Math.max(frameOf(tk.t0), caught ? arrive : 0)) } : null;
  return {
    s, frames, all, n, nO, qb, kind, last, len: Math.max(1, last) / HZ,
    at, ball, holder, px, py, of,
    thrown, away, caught, handed, subject, other, tackler, target, carrier,
    release: thrown ? sec(air) : -1,
    arrive: thrown ? sec(arrive) : -1,
    handoff: handed ? sec(handoff) : -1,
    takeoff: takeoff >= 0 ? sec(takeoff) : -1,
    left: left >= 0 ? sec(left) : -1,
    end: sec(dead),
    ...met,
    from, land, mark, reads, routes,
    los: s.los, ballX: Number.isFinite(s.ballX) ? s.ballX : CENTER_X, togo: s.togo || 10,
    flight: thrown ? Math.hypot(land.x - from.x, land.y - from.y) : 0,
  };
}
