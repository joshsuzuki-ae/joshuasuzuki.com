// Where the picture carries everyone in the seconds after the whistle, so
// the last shot of the broadcast replay can be aimed there ahead of time.
import { createAfter, whoFalls, wonBy, downedWith, takerOf, tacklePlan, tackleEase, shoveEase, FALL, FALL_BACK } from "../../js/gameday/motion.js";
import { readFall } from "../render/fall.js";
import { BODY, clamp, lerp, smooth } from "./geom.js";

const SLOTS = 7, HZ = 30, SPAN = 2.2, N = Math.round(SPAN * HZ);
const KEYS = ["x", "y", "facing", "vx", "vy", "down"];
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

// A copy of the finished state with copies of its players standing on
// frame `f`, and a result of its own.
export function endState(s, f) {
  const byId = { ...s.byId };
  let i = 0;
  const copy = (p) => {
    const q = { ...p }, c = i++ * SLOTS;
    KEYS.forEach((k, j) => (q[k] = f[c + j]));
    return (byId[p.id] = q);
  };
  const offense = s.offense.map(copy), defense = s.defense.map(copy), o = i * SLOTS;
  return { ...s, offense, defense, byId, qb: byId[s.qb.id], result: { ...s.result }, ball: { ...s.ball, x: f[o], y: f[o + 1], z: f[o + 2] } };
}

// Runs `run` with the players themselves on frame `f`, for code that holds
// on to them, and puts them back.
function onFrame(s, f, run) {
  const all = [...s.offense, ...s.defense];
  const kept = all.map((p) => KEYS.map((k) => [has(p, k), p[k]]));
  try {
    all.forEach((p, i) => KEYS.forEach((k, j) => (p[k] = f[i * SLOTS + j])));
    return run();
  } finally {
    all.forEach((p, i) => KEYS.forEach((k, j) => { if (kept[i][j][0]) p[k] = kept[i][j][1]; else delete p[k]; }));
  }
}

// The fall contact animation recorded for this play, if there is one.
export function fallOf(world, s, f) {
  if (!world) return null;
  try {
    const pl = world.parts && world.parts.players;
    if (pl && pl.core) return readFall(pl.core, s, pl.frame, { place: (run) => onFrame(s, f, run) });
    // A stand-in world that only answers `fall`.
    return !world.parts && typeof world.fall === "function" ? world.fall(s, 1) || null : null;
  } catch (err) {
    console.warn("[gfx] could not read the recorded fall:", err);
    return null;
  }
}

// A body going down without recorded contact: head, hips and feet.
function toppling(x, y, wx, wy, k, reach) {
  const d = reach * k, z = lerp(1.85, 0.3, k);
  return { x: x + wx * d * 0.5, y: y + wy * d * 0.5, down: k > 0.6, pts: [[x + wx * d, y + wy * d, z], [x + wx * d * 0.5, y + wy * d * 0.5, lerp(1, 0.25, k)], [x - wx * 0.5 * k, y - wy * 0.5 * k, 0.1]] };
}
const standing = (x, y, tall = BODY) => ({ x, y, down: false, pts: [[x, y, tall - 0.2], [x, y, 1], [x, y, 0.05]] });

// Returns { fallers, hero, mate, won, known, still, at(id, t), all(t) }:
// who goes down, the man the ending is about and the man with him, and
// where each is `t` seconds past the whistle as { id, x, y, down, pts }.
export function driftOf(s, f, { fall = null, home = "O" } = {}) {
  const e = endState(s, f), all = [...e.offense, ...e.defense], n = all.length;
  const idx = new Map(all.map((p, i) => [p.id, i]));
  const fallers = whoFalls(e), won = wonBy(e);
  const man = won === "D" ? takerOf(e) || downedWith(e) : downedWith(e);
  const hero = man && idx.has(man.id) ? man.id : null;
  const plan = tacklePlan(e, fallers);
  let mate = plan ? plan.tackler : e.result.oob && idx.has(e.result.by) ? e.result.by : null;

  const after = createAfter(), down = (id) => fallers.has(id);
  const D = new Float32Array((N + 1) * n * 2);
  for (let i = 0; i <= N; i++) {
    const t = i / HZ, shoved = shoveEase(e, t) || [];
    after.update(e, { deadFor: t, dt: 1 / HZ, replay: false, fallers, down, scale: 1, shoved, home });
    const lunge = tackleEase(e, fallers, t);
    for (let j = 0; j < n; j++) {
      const id = all[j].id, a = after.get(id), c = (i * n + j) * 2;
      if (a) { D[c] = a.dx; D[c + 1] = a.dy; }
      if (lunge && lunge.id === id) { D[c] += lunge.dx; D[c + 1] += lunge.dy; }
    }
  }

  // Recorded contact, only where it belongs to this spot.
  const known = new Set();
  if (fall && fall.ids && typeof fall.at === "function") for (const id of fall.ids) {
    const r = idx.has(id) && fall.at(id, 0);
    if (r && r.pts && Math.hypot(r.x - all[idx.get(id)].x, r.y - all[idx.get(id)].y) < 4) known.add(id);
  }
  if (known.size) mate = [...known].find((id) => id !== hero) || mate;

  const at = (id, t) => {
    const j = idx.get(id), p = all[j];
    t = clamp(t, 0, SPAN);
    if (known.has(id)) {
      const step = 1 / (fall.hz || 15), i = Math.floor(t / step), k = t / step - i;
      const a = fall.at(id, i * step), b = fall.at(id, (i + 1) * step) || a;
      // Eased in from where the tape had him, as playback eases him in.
      const w = smooth(t / 0.25);
      const pts = a.pts.map((q, m) => [lerp(p.x, lerp(q[0], b.pts[m][0], k), w), lerp(p.y, lerp(q[1], b.pts[m][1], k), w), lerp(m ? (m > 1 ? 0.05 : 1) : 1.85, lerp(q[2], b.pts[m][2], k), w)]);
      return { id, x: lerp(p.x, lerp(a.x, b.x, k), w), y: lerp(p.y, lerp(a.y, b.y, k), w), down: a.down ? 1 : 0, pts };
    }
    const g = Math.min(N - 1e-6, t * HZ), i = Math.floor(g), k = g - i, c = (i * n + j) * 2, d = c + n * 2;
    const x = p.x + lerp(D[c], D[d], k), y = p.y + lerp(D[c + 1], D[d + 1], k);
    let r;
    if (fallers.has(id)) {
      const way = plan ? plan.way : p.facing;
      r = toppling(x, y, Math.cos(way), Math.sin(way), smooth(t / (plan && plan.back ? FALL_BACK : FALL)), plan && plan.back ? 1.2 : 1.8);
    } else r = standing(x, y, won && id === hero ? BODY + 0.4 * smooth((t - 0.3) / 0.5) : BODY);
    return { id, x: r.x, y: r.y, down: r.down ? 1 : 0, pts: r.pts };
  };
  return {
    fallers, hero, mate, won, known: known.size > 0, falls: fallers.size > 0 || known.size > 0,
    still: known.size ? fall.still || 0 : 0,
    fell: (id) => fallers.has(id) || known.has(id),
    at, all: (t) => all.map((p) => at(p.id, t)),
  };
}
