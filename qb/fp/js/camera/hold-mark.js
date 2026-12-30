// Brings the man with the ball to rest on the end of the yardage mark.
// After the whistle a tackle carries him a yard or two on, and whoever is
// left on his feet runs on and walks off. Watched from the live film
// camera, that aftermath is what the replay's first hold shows, beside the
// mark. So from the whistle on his fall is shortened, or bent a little
// across the field, until his body lies across the mark, and he stays
// there. motion.js (holdSpot) takes the request; recorded contact reads
// the same one (qb/gfx/camera/hold-fall.js).
import { FIELD_WIDTH, GOAL_OPP } from "../../../js/sim/field.js";
import { downedWith, whoFalls, holdSpot, FALL } from "../../../js/gameday/motion.js";

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (t) => {
  const c = clamp(t, 0, 1);
  return c * c * (3 - 2 * c);
};
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

const KINDS = new Set(["complete", "run", "scramble"]);

// How the recorded falls lay a man of build 1 (captured.js): yards his
// hips go the way he falls, and from his hips to his head.
const LIES = { front: { hip: 0.94, reach: 0.73 }, back: { hip: -0.015, reach: 0.74 } };

// `keep`: least share of a front fall's travel left in it. `more`: yards a
// fall may be lengthened. `bend`: radians it may be turned. `push`: yards
// both men may be moved along the field besides, while they fall. `slack`:
// share of the half body the middle may rest off the mark. `out`: yards a
// man run out of bounds still carries downfield.
export const HOLD_MARK = Object.freeze({ keep: 0.1, back: 0.1, more: 0.35, bend: 0.7, push: 0.4, slack: 0.5, out: 0.7 });

// Where a body that would come down `far` yards along `way` from (x, y)
// should come down instead, for the stretch from its hips to its head to
// lie across `toY`. `reach` is the head's offset from the hips along and
// across that way, `floor` the least his hips may go that way once pushed.
// Returns { way, turn, far, push }.
export function restOn({ x, y, toY, way, far, least, most, along, across = 0, bend = HOLD_MARK.bend, push = HOLD_MARK.push, floor = least, may = () => true }) {
  let best = null;
  const steps = Math.round(bend / 0.05);
  for (let i = -steps; i <= steps; i++) {
    const turn = i * 0.05;
    const w = way + turn;
    if (i && !may(w)) continue;
    const wx = Math.cos(w), wy = Math.sin(w);
    const head = along * wy + across * wx; // the head's offset downfield
    const half = Math.abs(head) / 2;
    const off = (d) => y + d * wy + head / 2 - toY;
    const free = HOLD_MARK.slack * half;
    let d = far;
    const o0 = off(d);
    if (Math.abs(o0) > free && Math.abs(wy) > 0.05) d = clamp(d - (o0 - Math.sign(o0) * free) / wy, least, most);
    const o1 = off(d);
    let p = clamp(-(o1 - clamp(o1, -free, free)), -push, push);
    // Never so far that his hips end well behind where the fall began.
    if (p * wy < 0 && d + p * wy < floor) p = (floor - d) / wy;
    const left = Math.abs(o1 + p);
    const endX = x + d * wx + (along * wx - across * wy);
    const outside = Math.max(0, -endX, endX - FIELD_WIDTH);
    const cost = 6 * Math.max(0, left - free) + 0.4 * left + 0.6 * Math.abs(turn) + 0.3 * Math.abs(d - far) + 1.2 * Math.abs(p) + 4 * outside;
    if (!best || cost < best.cost - 1e-9) best = { cost, way: w, turn, far: d, push: p };
  }
  return best;
}

// A move of (dx, dy) spread over `T` seconds by `curve`, as tackleCarry
// gives one.
function carryBy(dx, dy, T, curve) {
  const at = (t, scale = 1) => {
    const u = clamp(t / T, 0, 1);
    const [k, rate] = curve(u);
    return { dx: dx * k * scale, dy: dy * k * scale, vx: ((dx * rate) / T) * scale, vy: ((dy * rate) / T) * scale };
  };
  const far = Math.hypot(dx, dy);
  return { wx: far ? dx / far : 0, wy: far ? dy / far : 0, v0: (far * curve(0)[1]) / T, T, at };
}
// tackleCarry's own: fastest at once.
const driven = (u) => [2 * u * (1 - u * u + 0.5 * u * u * u), 2 * (1 - 3 * u * u + 2 * u * u * u)];
// In step with the hips of a man going down on his front.
const toppling = (u) => [u + u * u - u * u * u, u < 1 ? 1 + 2 * u - 3 * u * u : 0];
// While a man on his back is going over.
const easing = (u) => [smooth(u), 6 * u * (1 - u)];

function fallOn(plan, c, toY, k) {
  const H = HOLD_MARK, L = plan.back ? LIES.back : LIES.front;
  const hip = L.hip * k, reach = L.reach * k;
  const far = hip + (plan.carry.v0 * plan.carry.T) / 2;
  const turned = (w) => Math.abs(wrap(w - c.facing));
  const may = (w) => {
    // Still the same fall, and never back through the man who made it.
    if (plan.back ? turned(w) < Math.min(1.9, turned(plan.way)) : turned(w) > Math.max(1.9, turned(plan.way))) return false;
    return Math.abs(wrap(w - plan.from)) < Math.max(2.1, Math.abs(wrap(plan.way - plan.from)));
  };
  const to = restOn({ x: c.x, y: c.y, toY, way: plan.way, far, least: plan.back ? H.back : H.keep * hip, most: far + H.more, along: reach, floor: plan.back ? -0.3 : -0.1, may });
  const go = to.far - hip;
  const dx = Math.cos(to.way) * go, dy = Math.sin(to.way) * go + to.push;
  const curve = !plan.back ? (go < 0 || to.push ? toppling : driven) : go > 0.2 && Math.abs(to.push) < 0.15 ? driven : easing;
  const T = curve === driven ? plan.carry.T : plan.back ? 0.7 : FALL;
  return { ...plan, way: to.way, carry: carryBy(dx, dy, T, curve) };
}

// captured.js's slide: how far a quarterback has slid `u` seconds on.
function slideFar(v, u) {
  const a = Math.max(10, (v * v) / 6);
  const t = Math.min(Math.max(0, u), v / a);
  return v * t - 0.5 * a * t * t;
}

function aloneOn(c, toY, k, slid) {
  const H = HOLD_MARK;
  if (!slid) {
    const hip = LIES.front.hip * k;
    const to = restOn({ x: c.x, y: c.y, toY, way: c.facing, far: hip, least: H.keep * hip, most: hip + H.more, along: LIES.front.reach * k, bend: 0 });
    return carryBy(Math.cos(c.facing) * (to.far - hip), Math.sin(c.facing) * (to.far - hip) + to.push, FALL, toppling);
  }
  const v = Math.hypot(c.vx || 0, c.vy || 0);
  const way = v > 0.5 ? Math.atan2(c.vy, c.vx) : c.facing;
  const far = slideFar(v, 9) * k;
  // Feet first, his head behind his hips. He keeps half his slide.
  const to = restOn({ x: c.x, y: c.y, toY, way, far, least: far * 0.5, most: far, along: -LIES.back.reach * k, bend: 0, push: 0.3 });
  const share = far > 1e-3 ? to.far / far - 1 : 0;
  const push = carryBy(0, to.push, 0.6, easing);
  return {
    at(t, scale = 1) {
      const d = slideFar(v, t) * k * share * scale;
      return { dx: Math.cos(way) * d, dy: Math.sin(way) * d + push.at(t, scale).dy, vx: 0, vy: 0 };
    },
  };
}

// The request for the play `s` has just finished, or null where the
// aftermath is left as it is.
export function markHold(s) {
  const r = s && s.result;
  if (!r || s.phase !== "dead" || !KINDS.has(r.kind) || r.td || r.turnover || r.penalty || !s.byId) return null;
  if (!Number.isFinite(r.yards) || !Number.isFinite(s.los)) return null;
  const c = downedWith(s);
  if (!c || c.side !== "O" || c.y >= GOAL_OPP || c.y <= 0) return null;
  const toY = clamp(s.los + r.yards, 0, GOAL_OPP);
  const ask = { id: c.id, toY, x: c.x, y: c.y, oob: !!r.oob };
  if (r.oob) {
    const by = r.by && s.byId[r.by] && s.carrier ? [r.by] : [];
    const most = (far) => clamp(toY - c.y + Math.sign(far) * HOLD_MARK.out * 0.6, -HOLD_MARK.out, HOLD_MARK.out);
    return Object.assign(ask, {
      stays: new Set([c.id, ...by]),
      out: (_, far) => (Math.abs(far) < 1e-6 ? 1 : clamp(most(far) / far, Math.min(1, 0.25 / Math.abs(far)), 1)),
      coast: (_, vy, dt) => Math.sign(vy) * Math.max(0, Math.abs(vy) - 30 * dt),
    });
  }
  const ids = whoFalls(s);
  if (!ids.has(c.id)) return null;
  return Object.assign(ask, {
    ids,
    stays: ids,
    restOn,
    fall: (plan, man, _, k) => fallOn(plan, man, toY, k),
    alone: (man, k, slid) => aloneOn(man, toY, k, slid),
  });
}

// Keeps the request in force while the aftermath it was made for is on
// screen. `begins` is whether the live film camera is showing the whistle.
export function createMarkHold() {
  let of = null, ask = null, on = false;
  const set = (want) => {
    if (!ask || want === on) return;
    on = want;
    holdSpot(of.result, on ? ask : null);
  };
  return {
    frame(s, begins, live) {
      if (of && (s !== of || s.phase !== "dead")) {
        set(false);
        of = ask = null;
      }
      if (!of && begins) {
        of = s;
        try {
          ask = markHold(s);
        } catch {
          ask = null;
        }
      }
      set(!!live);
    },
  };
}
