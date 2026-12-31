// The path a screen man runs under the pass interference rule, for the play
// card and the menus' diagrams: wholly behind the line of scrimmage. Pure.
import { CONCEPTS } from "../../../js/sim/offense.js";
import { screenRulesOn, isScreenRoute, screenOption, optionMen } from "../../../js/sim/screen-rules.js";

export const LEGAL = Object.freeze({ legal: true });

// Whether `key` on a play of family `family` is drawn on the legal path.
export const legalScreen = (on, family, key) => !!on && family === "screen" && isScreenRoute(key);
export const ruledPlay = (s) => screenRulesOn(s) && ((s.playDef || CONCEPTS[s.concept]) || {}).family === "screen";

// A screen inside another play (an RPO's bubble, the shovel option):
// { id, men, spare, blocks } or null, as the engine will play it.
export const ruledOption = (s) => screenOption(s, s.playDef || CONCEPTS[s.concept]);
// The men drawn on the legal path for a playbook's play: `routes` by role,
// `order` its reads.
export function bookOption(on, play, routes, order) {
  if (!on || !play || play.family === "screen" || play.family === "run") return [];
  const { men, spare } = optionMen(Object.entries(routes).map(([id, key]) => ({ id, key })), order);
  return men.length ? [...men, ...spare] : [];
}

const clamp = (v, lo, hi) => (hi < lo ? (lo + hi) / 2 : Math.max(lo, Math.min(hi, v)));

// `pts`: the legal path in drawing pixels, y growing toward the backfield,
// from the man's marker. `boxes`: [{ x, y, hw, hh }] the other markers.
// `air`: how far behind `los` the path ends; `run`: the least it travels
// outward; `dip`: how far a bubble drops back; `room`: the space its number
// takes past the end; `keep`: how far that number stays from a marker;
// `own`: the half-width of his own marker.
// The path keeps its direction and its depth, and moves only to stay behind
// the line and clear of the markers.
export function behindLine(pts, { los, air, run, dip = 0, left, right, bottom, boxes = [], room = 0, keep = air, own = 0 }) {
  if (pts.length < 2) return pts;
  const o = pts[0];
  const end = pts[pts.length - 1];
  const dir = Math.sign(end.x - o.x) || 1;
  const top = Math.min(los + air, bottom);
  const far = Math.max(Math.abs(end.x - o.x), run);
  const pad = air * 0.5;
  const near = (b, x, y, k) => Math.abs(x - b.x) < b.hw + k && Math.abs(y - b.y) < b.hh + k;
  const blocked = (x, y) => boxes.some((b) => near(b, x, y, pad) || (room && near(b, x + dir * room, y, keep)));
  const edge = (d) => clamp(o.x + dir * d, left + (dir < 0 ? room : 0), right - (dir > 0 ? room : 0));
  // The end: as near its own spot as leaves it and its number clear.
  const want = clamp(end.y, top, bottom);
  let best = { x: edge(far), y: want, cost: Infinity };
  const seek = (from, to) => {
    for (let d = from; d <= to; d += Math.max(2, run / 8)) {
      for (let y = top; y <= bottom + 0.01; y += Math.max(1, air / 3)) {
        const x = edge(d);
        const cost = Math.abs(d - far) * (d < far ? 1.5 : 0.7) + Math.abs(y - want) * 1.6 + (blocked(x, y) ? 1000 : 0);
        if (cost < best.cost) best = { x, y, cost };
      }
    }
  };
  seek(run, far + run);
  // Hemmed in, it takes a shorter run over a covered number.
  if (best.cost >= 1000 && own) seek(own + (run - own) * 0.5, run);
  const x1 = best.x;
  let y1 = best.y;
  const span = x1 - o.x;
  const along = (k) => o.x + span * k;
  // The deepest the path has to go to pass under a marker in its way.
  let under = -Infinity;
  let past = 0;
  for (const b of boxes) {
    const k = (b.x - o.x) / (span || 1);
    if (k <= 0 || k >= 1) continue;
    const y = o.y + (y1 - o.y) * k;
    if (near(b, b.x, y, pad) && b.y + b.hh + pad <= bottom + pad) {
      under = Math.max(under, Math.min(bottom, b.y + b.hh + pad));
      past = Math.max(past, k + (b.hw + pad) / Math.abs(span));
    }
  }
  // Clear of that marker, the path finishes level beneath it.
  if (under > y1) for (let y = under; y <= bottom + 0.01; y += 1) if (!blocked(x1, y)) { y1 = y; break; }
  const start = { x: o.x, y: o.y };
  const stop = { x: x1, y: y1 };
  if (dip) {
    const low = clamp(Math.max(Math.max(o.y, y1) + dip, under), top, bottom);
    // A curve through `low`, coming out of the drop toward the line.
    const out = [start];
    const c = { x: along(0.45), y: 2 * low - (o.y + y1) / 2 };
    for (const k of [0.2, 0.35, 0.5, 0.65, 0.8]) {
      const q = 1 - k;
      out.push({ x: q * q * o.x + 2 * q * k * c.x + k * k * x1, y: clamp(q * q * o.y + 2 * q * k * c.y + k * k * y1, Math.min(top, o.y), bottom) });
    }
    out.push(stop);
    return out;
  }
  if (under >= y1) {
    const lead = Math.min(0.3, own / (Math.abs(span) || 1));
    return under === y1 ? [start, { x: along(lead), y: y1 }, stop] : [start, { x: along(lead), y: under }, { x: along(Math.min(0.75, past)), y: under }, stop];
  }
  return [start, { x: along(0.55), y: y1 }, stop];
}
