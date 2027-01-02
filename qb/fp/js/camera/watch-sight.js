// Seeing the catch past the men in between from about his own eye height
// (see watch.js). The head leans a little to one side, the least that
// clears the look, and a man still standing in it is eased a little aside
// in the picture. Men contesting the catch stay where they are.
import { clamp, lerp, smooth, ease, createTrack, trackPlan, trackTo } from "./track.js";

// A man's half width and height as drawn, and what linemen add. `see` is
// the heights on the watched man the look tries to reach.
export const SIGHT = Object.freeze({ body: 0.36, wide: 0.08, top: 2.05, big: 0.15, from: 1.3, gap: 2.5 });
// The lean: `most` yards either way, tried in `steps`; `cost` per yard
// keeps it small. (His hands stay with a camera this close to his eyes.)
export const LEAN = Object.freeze({ most: 0.55, steps: 5, cost: 0.15, least: 0.05, quick: 0.45, slow: 1.1 });
// Easing aside: `most` yards, out at `pace` yards a second when the catch
// is near (`easy` with time to spare) and home at `back`.
export const ASIDE = Object.freeze({ most: 1.0, deep: 0.3, pace: 2.4, easy: 1.4, back: 0.7, room: 0.75, ahead: 1.0, keep: 2.8, many: 8, lately: 1.5, pair: 1.4, low: 0.9 });

const isBig = (p) => p.pos === "OL" || p.pos === "DL" || p.pos === "EDGE";
const HEIGHTS = [1.2, 1.55, 1.9];
// How much of `ahead` seconds a man is taken to hold his pace for: men at
// the line stop and start.
const carry = (p, ahead) => (isBig(p) || p.block ? Math.min(ahead, 0.5) * 0.5 : Math.min(ahead, 1) * 0.85);
const WIDTHS = [-0.2, 0, 0.2];

// How much of a man at (x, y) is hidden from (ex, ey, ez), 0..1, with
// everyone `ahead` seconds on.
export function hidden(s, ex, ey, ez, x, y, skip, ahead = 0) {
  const dx = x - ex;
  const dy = y - ey;
  const d = Math.hypot(dx, dy);
  if (d < 4) return 0;
  const ux = dx / d;
  const uy = dy / d;
  let worst = 0;
  let sum = 0;
  for (let side = 0; side < 2; side++) {
    const list = side ? s.defense : s.offense;
    if (!list) continue;
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      if (p === s.qb || p.id === skip || p.down > 0) continue;
      const on = ahead > 0 ? carry(p, ahead) : 0;
      const px = p.x + (p.vx || 0) * on - ex;
      const py = p.y + (p.vy || 0) * on - ey;
      const along = px * ux + py * uy;
      if (along < SIGHT.from || along > d - SIGHT.gap) continue;
      const off = px * uy - py * ux;
      if (off > 1 || off < -1) continue;
      const big = isBig(p);
      const hw = SIGHT.body + (big ? SIGHT.wide : 0);
      const top = SIGHT.top + (big ? SIGHT.big : 0);
      const t = along / d;
      let c = 0;
      for (let h = 0; h < 3; h++) {
        const zl = ez + (HEIGHTS[h] - ez) * t;
        const under = smooth((top + 0.1 - zl) / 0.3);
        if (under <= 0) continue;
        const w = lerp(hw, 0.2, smooth((zl - (top - 0.5)) / 0.25));
        for (let j = 0; j < 3; j++) c += under * (1 - smooth((Math.abs(off - WIDTHS[j] * t) - w + 0.08) / 0.2));
      }
      c /= 9;
      sum += c;
      if (c > worst) worst = c;
    }
  }
  return Math.min(1, worst + 0.3 * (sum - worst));
}

// The lean (yards, + to the right of the look) that best clears the look
// at (x, y) from (ex, ey, ez). `was` is the lean it has.
export function leanFor(s, ex, ey, ez, x, y, skip, ahead, was = 0, most = LEAN.most) {
  const dx = x - ex;
  const dy = y - ey;
  const d = Math.hypot(dx, dy);
  if (d < 4) return was;
  const rx = dy / d;
  const ry = -dx / d;
  const on = Math.min(ahead, 1.2);
  const cost = (l) => {
    const cx = ex + rx * l;
    const cy = ey + ry * l;
    let c = hidden(s, cx, cy, ez, x, y, skip, on);
    if (on > 0.2) c = 0.65 * c + 0.35 * hidden(s, cx, cy, ez, x, y, skip, on * 0.7);
    return c;
  };
  const here = cost(was);
  if (here < LEAN.least) return was;
  let best = was;
  let low = here;
  for (let i = 1; i <= LEAN.steps; i++) {
    for (let k = -1; k <= 1; k += 2) {
      const l = (k * most * i) / LEAN.steps;
      const c = cost(l) + LEAN.cost * Math.abs(l - was);
      if (c < low - 0.03) {
        low = c;
        best = l;
      }
    }
  }
  return best;
}

// ------------------------------------------------------------ the lean, moving

export function createSight() {
  return { lean: 0, want: 0, k: createTrack(0), rx: 1, ry: 0, men: [], n: 0, out: [], of: null };
}

// Sets the way a lean goes: across the look at (x, y).
export function aimLean(o, ex, ey, x, y) {
  const d = Math.hypot(x - ex, y - ey) || 1;
  o.rx = (y - ey) / d;
  o.ry = -(x - ex) / d;
}

// Sets off for a new lean, to be there in about `T` seconds.
export function leanTo(o, want, T) {
  if (want === o.want) return;
  o.want = want;
  trackPlan(o.k, want, 0, clamp(T, LEAN.quick, LEAN.slow), 3);
}
export const leaning = (o) => !!o.k.move;
export function stepLean(o, dt) {
  if (o.k.move) o.lean = trackTo(o.k, o.want, 0, 10, dt);
}

// ------------------------------------------------------------ easing aside

const kept = new WeakMap(); // view -> the sight of the camera watching through it

export function keepSight(view, o, of) {
  o.of = of;
  kept.set(view, o);
}

function slot(o, id) {
  for (let i = 0; i < o.n; i++) if (o.men[i].id === id) return o.men[i];
  return null;
}

function take(o, id, way) {
  let m = slot(o, id);
  if (m) return m;
  if (o.n >= ASIDE.many) return null;
  m = o.men[o.n] || (o.men[o.n] = { id: null, way: 0, by: 0, want: 0, v: 0, x: 0, y: 0, rx: 0, ry: 0, rec: [null, 0, 0] });
  o.n++;
  m.id = id;
  m.way = way;
  m.by = m.v = m.want = 0;
  return m;
}

// The man `p` is locked up with in a block, or was a moment ago, or the
// opponent at his shoulder near the line. Null when he stands alone.
function mateOf(s, p) {
  const B = s.blocks;
  const id = p.id;
  if (B) {
    for (let i = B.length - 1; i >= 0; i--) {
      const r = B[i];
      if (r.t1 != null && s.t - r.t1 > ASIDE.lately) continue;
      if (r.by === id) return r.on;
      if (r.on === id) return r.by;
    }
  } else {
    const m = (p.block && p.block.engaged && p.block.rusherId) || (p.rush && p.rush.phase === "engaged" && p.rush.blockerId);
    if (m) return m;
  }
  if (!isBig(p) && !p.block && !p.rush) return null;
  const list = p.side === "D" ? s.offense : s.defense;
  let best = null;
  let near = ASIDE.pair;
  for (let i = 0; list && i < list.length; i++) {
    const q = list[i];
    if (q === s.qb || !(isBig(q) || q.block || q.rush)) continue;
    const d = Math.hypot(q.x - p.x, q.y - p.y);
    if (d < near) {
      near = d;
      best = q.id;
    }
  }
  return best;
}

// Where a man will be across and along the look.
const G = { ux: 0, uy: 0, ex: 0, ey: 0, look: 0 };
const alongOf = (p) => {
  const on = carry(p, G.look);
  return (p.x + (p.vx || 0) * on - G.ex) * G.ux + (p.y + (p.vy || 0) * on - G.ey) * G.uy;
};
const offOf = (p) => {
  const on = carry(p, G.look);
  return (p.x + (p.vx || 0) * on - G.ex) * G.uy - (p.y + (p.vy || 0) * on - G.ey) * G.ux;
};

// Decides who steps aside from the look from (ex, ey, ez) at (x, y) and
// moves them on. `on` false lets everyone back. Two men locked in a block
// go together, the way the middle of the pair lies.
export function stepAside(o, s, ex, ey, ez, x, y, skip, ahead, dt, on, gain = 1) {
  for (let i = 0; i < o.n; i++) o.men[i].want = 0;
  const dx = x - ex;
  const dy = y - ey;
  const d = Math.hypot(dx, dy);
  if (on && d > 6 && gain > 0) {
    const ux = (G.ux = dx / d);
    const uy = (G.uy = dy / d);
    G.ex = ex;
    G.ey = ey;
    G.look = Math.min(ahead, ASIDE.ahead);
    // (Further off, a man may go a little further and nearer the catch.)
    const deep = smooth((d - 20) / 10);
    const keep = ASIDE.keep - 0.4 * deep;
    for (let side = 0; side < 2; side++) {
      const list = side ? s.defense : s.offense;
      if (!list) continue;
      for (let i = 0; i < list.length; i++) {
        const p = list[i];
        if (p === s.qb || p.id === skip || p.id === s.carrier || p.down > 0) continue;
        const along = alongOf(p);
        if (along < 1 || along > d - keep) continue;
        const off = offOf(p);
        const big = isBig(p);
        const t = along / d;
        const room = ASIDE.room + (big ? SIGHT.wide : 0) + 0.15 * t;
        if (off > room || off < -room) continue;
        const top = SIGHT.top + (big ? SIGHT.big : 0);
        // (Drawn bodies stand a little off where the simulation has them
        // and a little taller, so the margin is generous.)
        const under = smooth((top + 0.35 - (ez + (ASIDE.low - ez) * t)) / 0.35);
        const across = (p.vx || 0) * uy - (p.vy || 0) * ux;
        // (A man crossing the look briskly is through it in a moment.)
        const k = under * smooth((d - keep - along) / lerp(1.2, 0.6, deep)) * gain * (big ? 1 : 1 - smooth((Math.abs(across) - 3.5) / 2));
        if (k <= 0.01) continue;
        const mate = mateOf(s, p);
        let q = mate && mate !== skip && mate !== s.carrier && s.byId ? s.byId[mate] : null;
        if (q && (q === s.qb || Math.hypot(q.x - p.x, q.y - p.y) > 2.2)) q = null;
        const off2 = q ? offOf(q) : off;
        const mid = (off + off2) / 2;
        let m = slot(o, p.id);
        let mm = q ? slot(o, q.id) : null;
        let way = m ? m.way : mm ? mm.way : mid < 0 ? -1 : 1;
        // Barely moved and now on the other side, he goes that way instead.
        if (mid * way < -0.15 && (!m || m.by < 0.12) && (!mm || mm.by < 0.12)) {
          way = -way;
          if (m) { m.way = way; m.by = m.v = 0; }
          if (mm) { mm.way = way; mm.by = mm.v = 0; }
        }
        // The one further in sets how far both go. Left well across the
        // look, they are let back.
        const u = Math.max(Math.min(off * way, off2 * way), mid * way - 0.25);
        const need = room - u;
        const most = ASIDE.most + ASIDE.deep * deep * smooth((along - 8) / 6);
        const want = Math.min(most, Math.max(0, need)) * k * (1 - smooth((need - most - 0.5) / 0.4));
        if (want <= 0.01) continue;
        m = m || take(o, p.id, way);
        if (!m) continue;
        if (want > m.want) m.want = want;
        m.rx = uy;
        m.ry = -ux;
        if (q) {
          mm = mm || take(o, q.id, way);
          if (mm && mm.way === way) {
            if (want > mm.want) mm.want = want;
            mm.rx = uy;
            mm.ry = -ux;
          }
        }
      }
    }
  }
  const pace = lerp(ASIDE.pace, ASIDE.easy, smooth((ahead - 0.7) / 0.8));
  for (let i = 0; i < o.n; i++) {
    const m = o.men[i];
    const e = m.want - m.by;
    const sp = clamp(e * 6, -ASIDE.back, pace);
    m.v += (sp - m.v) * ease(dt, 12);
    m.by = Math.max(0, m.by + m.v * dt);
    m.x = m.rx * m.way * m.by;
    m.y = m.ry * m.way * m.by;
    if (m.want === 0 && m.by < 2e-3) {
      o.men[i] = o.men[o.n - 1];
      o.men[--o.n] = m;
      i--;
    }
  }
}

// Moves the men eased aside for one draw. Returns what restoreNearLens()
// in view.js puts back, or null.
export function easeAside(view, s) {
  const o = kept.get(view);
  if (!o || !o.n || view.mode === "sky" || !s || !s.byId || s.offense !== o.of || s.phase === "live" || s.phase === "presnap") return null;
  const out = o.out;
  out.length = 0;
  for (let i = 0; i < o.n; i++) {
    const m = o.men[i];
    const p = s.byId[m.id];
    if (!p || m.by < 2e-3) continue;
    m.rec[0] = p;
    m.rec[1] = p.x;
    m.rec[2] = p.y;
    out.push(m.rec);
    p.x += m.x;
    p.y += m.y;
  }
  return out.length ? out : null;
}
