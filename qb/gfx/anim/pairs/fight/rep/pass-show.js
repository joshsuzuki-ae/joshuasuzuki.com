// What the staging of a rep reads off the snap besides its own course:
// whether the hold is one of the short, loose ones of a screen or an
// option, and which side of the blocker the rusher shows on. Read only.
import { hash, clamp, ramp, wrap } from "../../math.js";
import { hypot2 } from "../../../../../js/gameday/hypot.js";
import { replayed } from "../../../sim-read.js";
import { isPassRep, shoulderOf } from "./read.js";
import { mateNow } from "./mate.js";

const stateOf = (spec) => (spec.sim && spec.sim.state ? spec.sim.state() : null);
const snapOf = (s) => `${s.setup ? s.setup.seed : ""}|${s.los}|${s.togo}`;

// Radians off the line from the quarterback at which a held rusher shows.
export const SHOW = 0.9;

// The side a rusher was led to on his way in, by his simulated self.
const led = new WeakMap();

// +1 to show rusher `b` left of the line from the quarterback through
// blocker `a`, -1 to the right. Mostly the side the simulation already
// has him on; where he is square, the side with room. Only teammates are
// read, since a defender may be hidden from the viewer.
export function sideOf(s, a, b, scale = 1) {
  const q = s.qb;
  if (!q || !Number.isFinite(q.x)) return 0;
  const dx = a.x - q.x, dy = a.y - q.y, d = hypot2(dx, dy) || 1, ux = dx / d, uy = dy / d;
  const r = b.rush || {};
  // A win near at hand decides it.
  const w = Number.isFinite(r.winSide) ? Math.sign(r.winSide) : 0;
  if (w && Number.isFinite(r.shedAt) && r.shedAt - (s.t || 0) < 1.9) {
    const k = shoulderOf(q.x - b.x, q.y - b.y, w, false);
    if (k) return -k;
  }
  const skew = wrap(Math.atan2(b.y - a.y, b.x - a.x) - Math.atan2(uy, ux));
  let score = clamp(skew, -0.8, 0.8) * 2.2;
  let left = 3.4, right = 3.4;
  if (Array.isArray(s.offense)) for (const p of s.offense) {
    if (!p || p === a || p === q || !(p.block || p.screenBlock) || !Number.isFinite(p.x)) continue;
    const ox = (p.x - a.x) / scale, oy = (p.y - a.y) / scale, dist = hypot2(ox, oy);
    if (dist > 3.4 || dist < 1e-3) continue;
    const across = -ox * uy + oy * ux;
    if (Math.abs(across) < 0.2) continue;
    const K = p.block;
    if (K && (K.dbl === b.id || K.rusherId === b.id)) { score -= Math.sign(across) * 0.8; continue; }
    // Tackles drop back out of the way.
    const room = Math.abs(across) + (K && K.role === "out" ? 0.8 : 0);
    if (across > 0) left = Math.min(left, room); else right = Math.min(right, room);
  }
  score += (left - right) * 0.3;
  // A wide lane up the middle draws the nearest rusher into it; a narrow
  // one is left open.
  const off = (a.x - q.x) / scale;
  if (Math.abs(off) > 0.6) {
    const away = Math.sign(-uy * off), inside = away > 0 ? right : left;
    score += away * (inside > 2.4 ? -0.3 : 0.15);
  }
  if (Math.abs(score) > 0.05) return Math.sign(score);
  // One way for the whole line of a snap, so neighbours work in step.
  return (hash(`flow|${snapOf(s)}`) & 1 ? 1 : -1) * (uy < 0 ? -1 : 1);
}

// On his way to the blocker a rusher drifts onto the side he will show
// on, so that he need not jump there as they meet. Calls
// `move(id, partner, at, dx, dy)` for each such rusher. `skip(id)` leaves
// a man out.
export function leadIn(s, scale, skip, move) {
  if (!s || s.phase !== "live" || !s.pocket || !s.qb || !s.byId || !Array.isArray(s.defense) || s.tackle || replayed(s)) return;
  for (const b of s.defense) {
    const r = b.rush;
    if (!r || r.phase !== "approach" || !r.blockerId || r.edge || b.down > 0) continue;
    const a = s.byId[r.blockerId];
    if (!a || a.pos !== "OL" || a.label === "LT" || a.label === "RT" || a.down > 0) continue;
    const gap = hypot2(b.x - a.x, b.y - a.y) / scale;
    if (gap > 3.2 || skip(b.id) || skip(a.id)) continue;
    let L = led.get(b);
    if (!L || L.a !== a.id) {
      if (!isPassRep({ sim: { state: () => s, a, b, scale } })) continue;
      led.set(b, (L = { a: a.id, side: sideOf(s, a, b, scale), at: [0, 0, 1.2] }));
    }
    if (!L.side) continue;
    const u = Math.atan2(a.y - s.qb.y, a.x - s.qb.x);
    const has = wrap(Math.atan2(b.y - a.y, b.x - a.x) - u) * L.side;
    // What is still wanting, in yards across the view.
    const by = clamp((Math.sin(SHOW) - Math.sin(clamp(has, -1, 1.2))) * 0.75, 0, 0.5) * (1 - ramp(gap, 1.1, 3.0)) * L.side;
    if (!by) continue;
    L.at[0] = a.x / scale; L.at[1] = a.y / scale;
    move(b.id, a.id, L.at, -Math.sin(u) * by, Math.cos(u) * by);
  }
}

export function createStage(spec) {
  const sim = spec.sim, a = sim && sim.a, b = sim && sim.b, scale = (sim && sim.scale) || 1;
  const s0 = a && b ? stateOf(spec) : null;
  const r0 = b && b.rush;
  const shaped = !!r0 && (Number.isFinite(r0.hip) || "onT" in r0 || !!(s0 && s0.pocket));
  const d = s0 && s0.drop;
  const loose = !!s0 && !shaped && !!(s0.screen || a.screenBlock || s0.dropKey === "screenDrift" || (s0.playDef && s0.playDef.family === "screen") || (d && (d.rpo || d.shovel)) || s0.rpoRun);
  const S0 = s0 && s0.screen;
  // When this blocker leaves his man to lead a screen.
  const leaves = S0 && S0.kind && !S0.option && Array.isArray(S0.ol) && S0.ol.includes(a.id) && Number.isFinite(S0.releaseAt) ? S0.releaseAt : Infinity;

  return {
    loose,
    // Seconds this hold can be expected to last, or Infinity.
    span: s0 ? Math.max(0, leaves - (s0.t || 0)) : Infinity,
    // Whether the simulation has let go of a hold still being drawn.
    lingers() {
      const s = stateOf(spec), r = b && b.rush;
      return !!s && !!r && (s.phase === "air" || s.phase === "yac") && !replayed(s) && r.phase === "free";
    },
    // Whether the simulation has a second blocker coming to this rusher.
    doubled() {
      const s = stateOf(spec);
      if (!s || !b || !Array.isArray(s.offense) || replayed(s)) return false;
      for (const p of s.offense) if (p && p !== a && p.block && p.block.dbl === b.id) return true;
      return false;
    },
    // The side chosen on the way in, or 0.
    led() {
      const L = b && led.get(b);
      return L && a && L.a === a.id ? L.side : 0;
    },
    // +1 left of the line from the quarterback, -1 right, 0 unknown.
    side() {
      const s = stateOf(spec);
      if (!s || !a || !b || !Array.isArray(s.offense) || !s.offense.length) return 0;
      const m = mateNow(b);
      return m && m.side && m.w > 0 ? Math.sign(m.side) : sideOf(s, a, b, scale);
    },
  };
}
