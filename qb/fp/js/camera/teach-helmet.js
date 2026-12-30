// The helmet view of the teach tape: the helmet replay's path, turned a
// little on each beat so that its marks are in view where one look can hold
// them. The replay eases near bodies off the lens; the teach tape cannot
// move men, so those who reach the lens are left out.
import { HZ, SLOTS, clamp, lerp, smoother, tanHalf, fovOf, wrap, sampleAt, grid } from "./replay-tape.js";
import { bakeHelmet } from "./replay-helmet.js";

const MOST = 0.45; // furthest the look turns off the replay's, radians
const WIDER = 1.25; // most the lens opens
const LENS = 100; // widest lens, degrees
const EASE = 0.9; // seconds of tape the turn takes
const SHARE = 0.25; // beats nearer in time than this share one turn
const BRISK = 1.7; // and so do beats under EASE apart that would turn faster, radians per second on average
const NEAR = 0.75; // bodies nearer the lens than this are left out
const HIT = 0.55; // and the man who brings him down

export function bakeTeachHelmet(play, beats, shape) {
  const base = bakeHelmet(play, shape);
  const aspect = shape.aspect > 0 ? shape.aspect : 16 / 9;
  const c = {};

  // Beats too close for a turn between them are solved together. The later
  // beat's marks come first, so the release leads a confirmation it meets.
  const groups = [];
  for (const b of beats) {
    const g = groups[groups.length - 1];
    if (g && b.t - g[g.length - 1].t < SHARE) g.push(b);
    else groups.push([b]);
  }

  // The turn and the opening each beat asks for.
  const solve = (g) => {
    const offs = [];
    for (let n = g.length - 1; n >= 0; n--) {
      const b = g[n];
      base.at(b.t, c);
      for (const m of b.marks) if (Math.hypot(m.x - c.x, m.y - c.y) >= 3) offs.push(wrap(Math.atan2(m.y - c.y, m.x - c.x) - c.yaw));
    }
    base.at(g[g.length - 1].t, c);
    const tv = tanHalf(c.fov);
    const th = tv * aspect;
    const key = { t: g[0].t, end: g[g.length - 1].t, turn: 0, open: 0 };
    if (!offs.length) return key;
    const most = Math.max(1, Math.min(WIDER, tanHalf(LENS) / tv));
    const shows = (o, turn, k, edge) => Math.abs(o - turn) < Math.atan(th * k * edge);
    const had = offs.map((o) => shows(o, 0, 1, 0.92));
    if (had.every(Boolean)) return key;
    // Try the looks that hold each run of marks side by side, and keep the
    // one that shows the most without losing any the replay shows.
    const sorted = [...offs].sort((x, y) => x - y);
    let best = had.filter(Boolean).length;
    for (let i = 0; i < sorted.length; i++) {
      for (let j = i; j < sorted.length; j++) {
        const lo = sorted[i], hi = sorted[j];
        const room = Math.atan(th * 0.82);
        const turn = clamp(hi - lo > 2 * room ? (lo + hi) / 2 : clamp(0, hi - room, lo - room), -MOST, MOST);
        const far = Math.max(Math.abs(hi - turn), Math.abs(lo - turn));
        if (far > 1.4) continue;
        const k = Math.max(1, Math.tan(far) / (th * 0.82));
        if (k > most + 1e-6) continue;
        if (offs.some((o, n) => had[n] && !shows(o, turn, k, 0.92))) continue;
        const n = offs.filter((o) => shows(o, turn, k, 0.9)).length + (shows(offs[0], turn, k, 0.9) ? 0.5 : 0);
        if (n > best) {
          best = n;
          key.turn = turn;
          key.open = Math.log(k);
        }
      }
    }
    return key;
  };
  const keys = [];
  groups.forEach((g) => {
    const key = solve(g);
    const prev = keys[keys.length - 1];
    const gap = prev ? key.t - prev.end : Infinity;
    if (gap < EASE && Math.abs(key.turn - prev.turn) / gap > BRISK) {
      prev.g = prev.g.concat(g);
      keys[keys.length - 1] = Object.assign(solve(prev.g), { g: prev.g });
    } else keys.push(Object.assign(key, { g }));
  });
  // After the last beat the look goes back to the replay's.
  if (keys.length) {
    const t = keys[keys.length - 1].end + EASE * 1.2;
    keys.push({ t, end: t, turn: 0, open: 0 });
  }

  const G = grid(play.len, 20);
  const turn = G.make(), open = G.make();
  for (let i = 0; i < G.n && keys.length; i++) {
    const t = G.t(i);
    let n = keys.findIndex((k) => k.t > t);
    if (n < 0) n = keys.length;
    const a = keys[Math.max(0, n - 1)], b = keys[Math.min(keys.length - 1, n)];
    const gap = b.t - a.end;
    const len = Math.min(gap, EASE);
    const w = a === b ? 1 : smoother((t - (b.t - len)) / len);
    turn[i] = lerp(a.turn, b.turn, w);
    open[i] = lerp(a.open, b.open, w);
  }

  const at = (t, out = {}) => {
    base.at(t, out);
    const g = G.at(t);
    out.yaw += sampleAt(turn, g);
    const o = sampleAt(open, g);
    if (o > 1e-4) out.fov = fovOf(tanHalf(out.fov) * Math.exp(o));
    return out;
  };

  // Spans of tape in which a man is on the lens.
  const cams = [];
  for (let i = 0; i <= play.last; i++) {
    at(i / HZ, c);
    cams.push(c.x, c.y, c.z, Math.cos(c.yaw), Math.sin(c.yaw));
  }
  const spans = [];
  for (let j = 0; j < play.n; j++) {
    if (j === play.qb) continue;
    const R = j === play.tackler && !play.thrown ? HIT : NEAR;
    let from = -1, to = -1;
    const close = () => {
      if (from >= 0) spans.push({ id: play.all[j].id, t0: from / HZ, t1: to / HZ });
      from = -1;
    };
    for (let i = 0; i <= play.last; i++) {
      const k = i * 5;
      if (cams[k + 2] > 2.6 || play.frames[i][j * SLOTS + 5] > 0) continue;
      const dx = play.px(j, i) - cams[k], dy = play.py(j, i) - cams[k + 1];
      const d = Math.hypot(dx, dy);
      // Beside or behind the lens he stays out of the way.
      const ahead = dx * cams[k + 3] + dy * cams[k + 4];
      if (d >= R || ahead < 0 || Math.abs(dx * cams[k + 4] - dy * cams[k + 3]) > 0.45) continue;
      if (from >= 0 && i - to > 30) close();
      if (from < 0) from = Math.max(0, i - 6);
      to = Math.min(play.last + 1, i + 10);
    }
    close();
  }
  return {
    at,
    hide(t, into) {
      if (base.hide) base.hide(t, into);
      into.add(play.all[play.qb].id);
      for (const s of spans) if (t >= s.t0 && t <= s.t1) into.add(s.id);
      return into;
    },
  };
}
