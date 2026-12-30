// Where the picture carries everyone in the seconds after the whistle, so
// the last shot of the broadcast replay can be aimed there ahead of time.
import { createAfter, whoFalls, wonBy, downedWith, takerOf, slides, tacklePlan, tackleEase, shoveEase, FALL, FALL_BACK } from "../../js/gameday/motion.js";
import { readFall } from "../render/fall.js";
import { BODY, clamp, lerp, smooth } from "./geom.js";

const SLOTS = 7, HZ = 15;
export const SPAN = 2; // seconds past the whistle that are known
const N = SPAN * HZ;
const NEAR = 9; // yards from the man the ending is about that are worked out in full
const SLOWS = 7; // how hard a man further off pulls up, as in motion.js
const KEYS = ["x", "y", "facing", "vx", "vy", "down"];
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

// A copy of the finished state with copies of its players standing on
// frame `f`, and a result of its own.
export function endState(s, f) {
  const byId = { ...s.byId };
  let i = 0;
  const copy = (p) => {
    const q = { ...p }, c = i++ * SLOTS;
    for (let j = 0; j < KEYS.length; j++) q[KEYS[j]] = f[c + j];
    return (byId[p.id] = q);
  };
  const offense = s.offense.map(copy), defense = s.defense.map(copy), o = i * SLOTS;
  return { ...s, offense, defense, byId, qb: byId[s.qb.id], result: { ...s.result }, ball: { ...s.ball, x: f[o], y: f[o + 1], z: f[o + 2] } };
}

// Runs `run` with the players themselves on frame `f`, for code that holds
// on to them, and puts them back.
export function onFrame(s, f, run) {
  const all = [...s.offense, ...s.defense], b = s.ball, o = all.length * SLOTS;
  const kept = all.map((p) => KEYS.map((k) => [has(p, k), p[k]]));
  const ball = ["x", "y", "z"].map((k) => [has(b, k), b[k]]);
  const back = (q, k, [had, v]) => { if (had) q[k] = v; else delete q[k]; };
  try {
    all.forEach((p, i) => KEYS.forEach((k, j) => (p[k] = f[i * SLOTS + j])));
    ["x", "y", "z"].forEach((k, j) => (b[k] = f[o + j]));
    return run();
  } finally {
    all.forEach((p, i) => KEYS.forEach((k, j) => back(p, k, kept[i][j])));
    ["x", "y", "z"].forEach((k, j) => back(b, k, ball[j]));
  }
}

// The frame showing this play's fall on the All-22 hold
// (anim/aftermath.js), or null.
export function shownFall(core, s) {
  const f = core && core.drawn;
  return f && f.pacedFall && f.state && f.state.offense === s.offense ? f : null;
}

// The view the animation core last gave its contact slot (anim/core.js),
// given again without a cut so that playback keeps its blends.
export function shownView(core, d, f) {
  const men = new Set(d.men || []);
  return {
    state: d.play, live: f.state, frame: f, ctx: d.ctx, holder: d.holder, dt: 0, cut: false, scale: f.scale || 1, list: d.men || [],
    deadFor: d.ctx.deadFor, replay: true, tape: d.tape || null, rewound: false,
    get: (id) => { const m = core.men && core.men.get(id); return m && men.has(m) && !(m.intent && m.intent.eyes) ? m : null; },
  };
}

// Finishes the recording while that fall is on screen.
function finishShown(core, d, s) {
  const f = shownFall(core, s);
  if (!f || !f.contactReplay || !d || !d.ctx) return false;
  const { frame, ...view } = shownView(core, d, f);
  core.contact.update(view);
  return true;
}

// The fall contact animation recorded for this play, if there is one.
export function fallOf(world, s, f) {
  if (!world) return null;
  try {
    const pl = world.parts && world.parts.players;
    if (pl && pl.core) return readFall(pl.core, s, pl.frame, { need: SPAN, place: (run) => onFrame(s, f, run), finish: () => finishShown(pl.core, pl.frame, s) });
    // A stand-in world that only answers `fall`.
    return !world.parts && typeof world.fall === "function" ? world.fall(s, 1) || null : null;
  } catch (err) {
    console.warn("[gfx] could not read the recorded fall:", err);
    return null;
  }
}

// How far along the way he goes down a man's head, hips and feet come to
// lie from where he stood, without recorded contact (captured.js).
const LIE = { front: [1.75, 1.0, 0.1], back: [0.78, 0, -0.92] };
const LIES_BY = 0.8; // seconds until he lies stretched out

function toppling(x, y, lie, wx, wy, t, over) {
  const k = smooth(t / LIES_BY), low = smooth(t / over);
  const h = lie[0] * k, m = lie[1] * k, ft = lie[2] * k;
  return { x: x + wx * m, y: y + wy * m, down: low > 0.6 ? 1 : 0, pts: [[x + wx * h, y + wy * h, lerp(1.9, 0.35, low)], [x + wx * m, y + wy * m, lerp(1, 0.25, low)], [x + wx * ft, y + wy * ft, 0.1]] };
}

// Where a tackler's hips end up from his man's, as captured.js wraps them.
function wrapOf(plan, c, d) {
  const wx = Math.cos(plan.way), wy = Math.sin(plan.way), rx = d.x - c.x, ry = d.y - c.y;
  const a0 = rx * wx + ry * wy, b0 = rx * wy - ry * wx;
  const side = Math.abs(b0) >= 0.12 ? Math.sign(b0) : a0 <= 0 && Math.abs(b0) < 0.08 ? -1 : plan.side;
  const b1 = side * clamp(Math.abs(b0), side > 0 ? 0.32 : 0.28, Math.max(0.42, Math.min(0.56, Math.abs(b0))));
  const need = Math.max(0.58 - Math.max(0, Math.abs(b1) - 0.36), Math.sqrt(Math.max(0, 0.74 * 0.74 - b1 * b1)));
  const a1 = a0 > 0 ? clamp(a0, need, 0.82) : clamp(a0, -0.78, -need);
  return { rx, ry, x: wx * a1 + wy * b1, y: wy * a1 - wx * b1 };
}
const standing = (x, y, tall) => ({ x, y, down: 0, pts: [[x, y, tall - 0.15], [x, y, 1], [x, y, 0.05]] });

// Who the ending is about: { e, fallers, won, hero, mate, plan }. `e` is
// endState()'s copy and `hero` null when there is nobody to watch.
export function castOf(s, f) {
  const e = endState(s, f), fallers = whoFalls(e), won = wonBy(e);
  const man = won === "D" ? takerOf(e) || downedWith(e) : downedWith(e) || (e.result.fumble ? e.byId[e.result.recoveredBy || e.result.recoverer || e.result.by] : null);
  const hero = man && e.byId[man.id] ? man.id : null;
  const plan = tacklePlan(e, fallers);
  const mate = plan ? plan.tackler : e.result.oob && e.byId[e.result.by] && e.result.by !== hero ? e.result.by : null;
  return { e, fallers, won, hero, mate, plan };
}

// Returns { fallers, hero, mate, won, known, falls, fell(id),
// at(id, t), all(t) }: where each man is `t` seconds past the whistle, as
// { id, x, y, f, vx, vy, down, pts } with head, hips and feet in `pts`.
export function driftOf(s, f, { fall = null, home = "O", cast = castOf(s, f) } = {}) {
  const { e, fallers, won, hero, plan } = cast;
  let mate = cast.mate;
  const all = [...e.offense, ...e.defense], n = all.length;
  const idx = new Map(all.map((p, i) => [p.id, i]));
  const mid = hero ? e.byId[hero] : e.qb;

  // Recorded contact, only where it belongs to this spot.
  const known = new Set();
  if (fall && fall.ids && typeof fall.at === "function") for (const id of fall.ids) {
    const r = idx.has(id) && fall.at(id, 0), p = e.byId[id];
    if (r && r.pts && r.pts.length >= 3 && Math.hypot(r.x - p.x, r.y - p.y) < 4) known.add(id);
  }
  if (known.size) mate = [...known].find((id) => id !== hero) || mate;

  const D = new Float32Array((N + 1) * n * 2);
  const after = createAfter(), down = (id) => fallers.has(id);
  const near = (p) => p.id === mate || Math.hypot(p.x - mid.x, p.y - mid.y) < NEAR;
  const close = all.map(near);
  // How each man without recorded contact goes down.
  const lies = all.map((p) => {
    if (!fallers.has(p.id) || known.has(p.id)) return null;
    const along = (way) => ({ wx: Math.cos(way), wy: Math.sin(way) });
    if (plan && p.id === plan.tackler && idx.has(plan.carrier)) return { ...along(plan.way), lie: LIE.front, over: plan.back ? FALL_BACK : FALL, wrap: wrapOf(plan, e.byId[plan.carrier], p), of: idx.get(plan.carrier) };
    if (plan) return { ...along(plan.way), lie: plan.back ? LIE.back : LIE.front, over: 0.6 };
    if (slides(e)) {
      // Feet first, on the way he was running.
      const v = Math.hypot(p.vx, p.vy), slows = Math.max(10, (v * v) / 6);
      return { ...along(v > 0.5 ? Math.atan2(p.vy, p.vx) : p.facing), lie: LIE.back, over: 0.6, slide: (t) => { const u = Math.min(t, v / slows); return v * u - (slows * u * u) / 2; } };
    }
    const back = e.result.kind === "sack" && p.id === e.qb.id;
    return { ...along(back ? p.facing + Math.PI : p.facing), lie: back ? LIE.back : LIE.front, over: FALL };
  });

  const body = (j, t) => {
    const p = all[j], id = p.id;
    let r;
    if (known.has(id)) {
      const step = 1 / (fall.hz || 15), i = Math.floor(t / step + 1e-6), k = clamp(t / step - i, 0, 1);
      const a = fall.at(id, i * step), b = fall.at(id, (i + 1) * step) || a;
      // Contact has hold of him by the whistle, so he starts where it has him.
      r = { x: lerp(a.x, b.x, k), y: lerp(a.y, b.y, k), down: a.down ? 1 : 0, pts: a.pts.map((q, m) => [lerp(q[0], b.pts[m][0], k), lerp(q[1], b.pts[m][1], k), lerp(q[2], b.pts[m][2], k)]) };
    } else {
      const g = Math.min(N - 1e-6, t * HZ), i = Math.floor(g), k = g - i, c = (i * n + j) * 2, d = c + n * 2;
      const x = p.x + lerp(D[c], D[d], k), y = p.y + lerp(D[c + 1], D[d + 1], k), L = lies[j];
      if (!L) r = standing(x, y, won && id === hero ? BODY + 0.15 * smooth((t - 0.3) / 0.5) : BODY);
      else if (L.wrap) {
        const W = L.wrap, hip = body(L.of, t).pts[1], k = smooth((t - 0.1) / 0.4), m = L.lie[1] * smooth(t / LIES_BY);
        r = toppling(hip[0] + lerp(W.rx, W.x, k) - L.wx * m, hip[1] + lerp(W.ry, W.y, k) - L.wy * m, L.lie, L.wx, L.wy, t, L.over);
      } else {
        const on = L.slide ? L.slide(t) : 0;
        r = toppling(x + L.wx * on, y + L.wy * on, L.lie, L.wx, L.wy, t, L.over);
      }
    }
    return Object.assign(r, { id, f: p.facing, vx: 0, vy: 0 });
  };
  // Those on their feet go round the men on the ground, as in driver.js.
  const fallen = all.map((_, j) => j).filter((j) => lies[j] || known.has(all[j].id)), lying = [];
  let run = e;
  for (let i = 0; i <= N; i++) {
    const t = i / HZ;
    after.update(run, { deadFor: t, dt: 1 / HZ, replay: false, fallers, down, bodies: lying, scale: 1, shoved: shoveEase(e, t) || [], home });
    // Everyone is given his part; only those near by are walked through it.
    if (!i) run = { ...e, offense: e.offense.filter(near), defense: e.defense.filter(near) };
    const lunge = tackleEase(e, fallers, t);
    for (let j = 0; j < n; j++) {
      const p = all[j], c = (i * n + j) * 2;
      if (close[j]) {
        const a = after.get(p.id);
        if (a) { D[c] = a.dx; D[c + 1] = a.dy; }
        if (lunge && lunge.id === p.id) { D[c] += lunge.dx; D[c + 1] += lunge.dy; }
      } else {
        const v = Math.hypot(p.vx, p.vy);
        if (v > 0.2) { const u = Math.min(t, v / SLOWS), k = u - (SLOWS * u * u) / (2 * v); D[c] = p.vx * k; D[c + 1] = p.vy * k; }
      }
    }
    lying.length = 0;
    for (const j of fallen) {
      const { pts } = body(j, t), [h, m, f1, f2 = f1] = pts;
      if (!lies[j] && m[2] > 0.8 && h[2] > 1.3) continue;
      lying.push(h[0], h[1], m[0], m[1], (f1[0] + f2[0]) / 2, (f1[1] + f2[1]) / 2);
    }
  }
  // Kept on the grid they were worked out on.
  const rows = new Array((N + 1) * n), everyone = [];
  const one = (i, j) => (rows[i * n + j] ||= body(j, i / HZ));
  const row = (i) => (everyone[i] ||= all.map((_, j) => one(i, j)));
  const cell = (t) => Math.round(clamp(t, 0, SPAN) * HZ);
  const at = (id, t) => {
    const g = clamp(t, 0, SPAN) * HZ, i = Math.min(N - 1, Math.floor(g)), k = g - i, j = idx.get(id);
    const a = one(i, j);
    if (k < 1e-6) return a;
    const b = one(i + 1, j);
    return { ...a, x: lerp(a.x, b.x, k), y: lerp(a.y, b.y, k), pts: a.pts.map((q, m) => [lerp(q[0], b.pts[m][0], k), lerp(q[1], b.pts[m][1], k), lerp(q[2], b.pts[m][2], k)]) };
  };
  return {
    fallers, hero, mate, won, known: known.size > 0, falls: fallers.size > 0 || known.size > 0,
    fell: (id) => fallers.has(id) || known.has(id),
    at, all: (t) => row(cell(t)),
  };
}
