// Keeping the man with the ball in sight from the helmet replay camera once
// the ball is gone. The view takes one modest rise and one small step, the
// least that clears the look, and men still standing in the line of sight
// are eased a little aside, well ahead of time and slowly. Nothing here
// depends on the room the interface leaves, so opening a panel moves no one.
import { SLOTS, HZ, clamp, lerp, smooth, smoother, blur, grid } from "./replay-tape.js";

export const SIGHT = Object.freeze({
  top: 2.15, // height of a standing man as drawn
  big: 0.2, // linemen stand this much taller
  see: 1.2, // height on the subject the look should reach
  over: 1.7, // and the height a rise tries to clear
  body: 0.48, // half width of a man in the way
  wide: 0.12, // and how much wider a lineman is
  spread: 0.3, // and of the subject
  most: 1.3, // furthest a man is eased aside, yards
  pace: 1.4, // fastest he is eased, yards a second
  back: 0.7, // and fastest he comes back
  gap: 0.8, // men nearer the subject than this are part of the contest
  pair: 1.5, // men this close together go aside together
  hz: 15,
});

// How much a man `along` yards down a look `d` long, from an eye at `z`,
// stands in it by height alone: 0 when the look passes over his head.
function stands(z, along, d, big, see = SIGHT.see) {
  const zl = z + ((see - z) * along) / d;
  return smooth((SIGHT.top + big * SIGHT.big + 0.1 - zl) / 0.5);
}
const room = (along, d, big) => SIGHT.body + big * SIGHT.wide + (SIGHT.spread * along) / d;
const BIG = new Set(["OL", "DL", "EDGE"]);
const builds = (play) => play.all.map((p) => (p.role === "ol" || BIG.has(p.pos) ? 1 : 0));

// How far a man this far short of the subject may be moved, 0..1. Men
// contesting the catch and the man making the tackle stay true.
function leeway(play, j, t, short) {
  let k = smooth((short - SIGHT.gap) / 1.2);
  if (play.thrown && (j === play.other || j === play.target)) {
    const after = play.caught ? smooth((t - play.arrive - 0.3) / 0.5) : 0;
    k *= Math.max(after, smooth((short - (play.caught ? 2.5 : 4)) / 2.5));
  } else if (play.thrown && !play.caught) k *= smooth((short - 1.5) / 2);
  if (j === play.tackler && (play.caught || play.handed)) k *= Math.max(smooth(((play.met ?? play.end) - t - 0.4) / 0.6), smooth((short - 5) / 3));
  return k;
}

// The point watched at time t: where the ball comes down while it flies,
// then whoever has it.
function watched(play, t, out) {
  play.at(play.subject, t, out);
  if (play.thrown && t < play.arrive) {
    const w = smooth((t - play.release) / Math.max(0.2, play.arrive - play.release));
    out.x = lerp(play.land.x, out.x, w);
    out.y = lerp(play.land.y, out.y, w);
  }
  return out;
}

const frameAt = (play, t) => play.frames[clamp(Math.round(t * HZ), 0, play.last)];
const skipped = (play, j) => j === play.qb || j === play.subject || j === play.carrier;

// What the men in the way cost a look from (x, y, z): what easing them
// aside leaves covered, and a share for the easing itself.
function cost(play, big, f, t, x, y, z, sx, sy, most) {
  const dx = sx - x;
  const dy = sy - y;
  const d = Math.hypot(dx, dy);
  if (d < 4) return 0;
  let left = 0;
  let work = 0;
  for (let j = 0; j < play.n; j++) {
    if (skipped(play, j)) continue;
    const k = j * SLOTS;
    if (f[k + 5] > 0) continue;
    const ox = f[k] - x;
    const oy = f[k + 1] - y;
    const along = (ox * dx + oy * dy) / d;
    if (along < 0.3 || along > d - 1) continue;
    const off = Math.abs(ox * dy - oy * dx) / d;
    const r = room(along, d, big[j]);
    if (off > r + 0.4) continue;
    const h = stands(z, along, d, big[j], SIGHT.over);
    if (h <= 0) continue;
    const give = most * leeway(play, j, t, d - along);
    const need = clamp(r - off, 0, give);
    work += need * h;
    const v = (1 - smooth((off + need - r * 0.6) / (r * 0.4 + 0.3))) * h;
    if (v > left) left = v;
  }
  return left + 0.18 * Math.min(3, work);
}

// Chooses where the view stands once the ball is gone. `eye(t, out)` is
// where his own eyes are. Returns { up, x, y, w(t) }: the rise, the step
// and how far along that move the view is at t.
export function chooseStand(play, { gone, toss, eye, lift, aside, most = SIGHT.most }) {
  const P = {};
  const E = {};
  const big = builds(play);
  const from = toss ? play.arrive : gone + 0.6;
  // Unhurried: the move takes most of the flight and is done by the catch.
  const start = Math.max(0, gone - 0.1);
  const span = clamp(toss ? play.arrive - start : 1.4, 1.1, 2.0);
  const w = (t) => smoother((t - start) / span);
  const aimT = toss ? play.arrive : Math.min(play.len, gone + 1);
  eye(gone, E);
  watched(play, aimT, P);
  const ax = P.x - E.x;
  const ay = P.y - E.y;
  const ad = Math.hypot(ax, ay) || 1;
  const nx = ay / ad;
  const ny = -ax / ad;
  const samples = [];
  const t0 = Math.min(play.len, toss ? lerp(play.release, play.arrive, 0.75) : gone + 0.7);
  const t1 = Math.max(t0, play.len);
  const count = clamp(Math.ceil((t1 - t0) * 5), 1, 16);
  let tot = 0;
  for (let n = 0; n <= count; n++) {
    const t = lerp(t0, t1, n / count);
    eye(t, E);
    watched(play, t, P);
    const k = t - from < 0.6 ? 1.5 : 1;
    tot += k;
    samples.push({ f: frameAt(play, t), t, x: E.x, y: E.y, z: E.z, sx: P.x, sy: P.y, w: w(t), k });
  }
  const lifts = lift > 0 ? [0, 0.35, 0.6, 0.8, 1].map((v) => v * lift) : [0];
  const sides = aside > 0 ? [0, 0.5, -0.5, 1, -1].map((v) => v * aside) : [0];
  let best = { c: Infinity, up: 0, side: 0 };
  for (const up of lifts) {
    for (const sd of sides) {
      let c = up * 0.25 + Math.abs(sd) * 0.06;
      for (const m of samples) {
        if (c >= best.c) break;
        c += (m.k * cost(play, big, m.f, m.t, m.x + nx * sd * m.w, m.y + ny * sd * m.w, m.z + up * m.w, m.sx, m.sy, most)) / tot;
      }
      if (c < best.c) best = { c, up, side: sd };
    }
  }
  return { up: best.up, x: nx * best.side, y: ny * best.side, w };
}

// Eases men out of the line of sight. `cam(t, out)` is the camera. Adds to
// `shifts`, tracks of { id, x, y } per tape frame.
export function clearSight(play, shifts, { gone, toss, cam, most = SIGHT.most, pace = SIGHT.pace }) {
  if (most <= 0 || play.len - gone < 0.2) return shifts;
  const G = grid(play.len, SIGHT.hz);
  const N = G.n;
  const t0 = toss ? lerp(play.release, play.arrive, 0.5) : gone + 0.3;
  const k0 = clamp(Math.floor(t0 * G.hz), 0, N - 1);
  const kStart = clamp(Math.floor(Math.max(0, gone - 0.2) * G.hz), 0, N - 1);
  const look = [];
  const C = {};
  const P = {};
  for (let k = 0; k < N; k++) {
    const t = G.t(k);
    cam(t, C);
    watched(play, Math.max(t, gone), P);
    const dx = P.x - C.x;
    const dy = P.y - C.y;
    const d = Math.max(1e-3, Math.hypot(dx, dy));
    look.push({ t, f: frameAt(play, t), x: C.x, y: C.y, z: C.z, d, ux: dx / d, uy: dy / d });
  }

  // Each man's place across the look, and how far clear he should be.
  const men = [];
  const big = builds(play);
  for (let j = 0; j < play.n; j++) {
    if (skipped(play, j)) continue;
    const off = G.make();
    const want = G.make();
    const give = G.make();
    const c = j * SLOTS;
    let any = 0;
    for (let k = 0; k < N; k++) {
      const L = look[k];
      const ox = L.f[c] - L.x;
      const oy = L.f[c + 1] - L.y;
      const along = ox * L.ux + oy * L.uy;
      off[k] = ox * L.uy - oy * L.ux;
      if (k < k0 || L.d < 4 || along < 0.3 || along > L.d - SIGHT.gap || L.f[c + 5] > 0) continue;
      const h = stands(L.z, along, L.d, big[j]);
      if (h <= 0) continue;
      give[k] = most * leeway(play, j, L.t, L.d - along);
      want[k] = room(along, L.d, big[j]) * smooth(h / 0.5);
      any += clamp(want[k] - Math.abs(off[k]), 0, give[k]);
    }
    men.push({ j, off, want, give, any, move: G.make(), done: false });
  }
  men.sort((a, b) => b.any - a.any);

  const apart = (a, b, k) => {
    const f = look[k].f;
    return Math.hypot(f[a.j * SLOTS] - f[b.j * SLOTS], f[a.j * SLOTS + 1] - f[b.j * SLOTS + 1]);
  };
  for (const m of men) {
    if (m.any <= 0) break;
    if (m.done) continue;
    m.done = true;
    let a = -1;
    let b = -1;
    for (let k = k0; k < N; k++) {
      if (m.give[k] > 0 && Math.abs(m.off[k]) < m.want[k]) {
        if (a < 0) a = k;
        b = k;
      }
    }
    if (a < 0) continue;
    // A man locked up with him goes the same way.
    const mid = (a + b) >> 1;
    const group = [m];
    for (const o of men) {
      if (o.done || group.length > 2) continue;
      if (apart(m, o, mid) < SIGHT.pair && apart(m, o, a) < SIGHT.pair && apart(m, o, b) < SIGHT.pair && o.give[mid] > 0.5 * most) group.push(o);
    }
    // One side for the whole watch, whichever leaves the look clearest.
    let best = null;
    for (const sd of [1, -1]) {
      const need = G.make();
      const cap = G.make().fill(most);
      for (let k = k0; k < N; k++) {
        for (const o of group) {
          const r = o.want[k];
          if (r <= 0) continue;
          const u = sd * o.off[k];
          if (u < -r) cap[k] = Math.min(cap[k], -r - u);
          else if (u < r) {
            if (o.give[k] < 0.05 || r - u > o.give[k] + r) cap[k] = Math.min(cap[k], Math.max(0, o.give[k]));
            else need[k] = Math.max(need[k], Math.min(o.give[k], r - u));
          }
        }
      }
      const env = spread(need, cap, G.hz, pace, kStart);
      let c = 0;
      for (let k = k0; k < N; k++) {
        c += 0.25 * env[k];
        for (const o of group) if (o.want[k] > 0) c += Math.max(0, o.want[k] - Math.abs(sd * o.off[k] + env[k]));
      }
      if (!best || c < best.c) best = { c, sd, env };
    }
    for (const o of group) {
      o.done = true;
      for (let k = 0; k < N; k++) o.move[k] = best.sd * best.env[k];
    }
  }

  for (const m of men) {
    if (!m.move.some((v) => v !== 0)) continue;
    const sm = blur(m.move, 0.15 * G.hz);
    const mx = G.make();
    const my = G.make();
    for (let k = 0; k < N; k++) {
      mx[k] = look[k].uy * sm[k];
      my[k] = -look[k].ux * sm[k];
    }
    const id = play.all[m.j].id;
    let sh = shifts.find((q) => q.id === id);
    if (!sh) shifts.push((sh = { id, x: new Float64Array(play.last + 1), y: new Float64Array(play.last + 1) }));
    for (let i = 0; i <= play.last; i++) {
      const g = G.at(i / HZ);
      const k = Math.min(N - 2, Math.floor(g));
      sh.x[i] += lerp(mx[k], mx[k + 1], g - k);
      sh.y[i] += lerp(my[k], my[k + 1], g - k);
    }
  }
  return shifts;
}

// Ramps up to each need ahead of time and lets go of it slowly, never
// faster than `pace` and never past `cap`. Nothing moves before `k0`.
function spread(need, cap, hz, pace, k0) {
  const n = need.length;
  const up = pace / hz;
  const down = SIGHT.back / hz;
  const lim = Float64Array.from(cap);
  for (let k = 0; k <= k0; k++) lim[k] = 0;
  for (let k = 1; k < n; k++) lim[k] = Math.min(lim[k], lim[k - 1] + up);
  for (let k = n - 2; k >= 0; k--) lim[k] = Math.min(lim[k], lim[k + 1] + up);
  const out = new Float64Array(n);
  for (let k = 0; k < n; k++) out[k] = Math.min(need[k], lim[k]);
  for (let k = n - 2; k >= 0; k--) out[k] = Math.min(lim[k], Math.max(out[k], out[k + 1] - up));
  for (let k = 1; k < n; k++) out[k] = Math.min(lim[k], Math.max(out[k], out[k - 1] - down));
  return out;
}
