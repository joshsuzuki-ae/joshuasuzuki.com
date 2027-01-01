// Reads the struggle the simulation plays between contact and the whistle
// (`s.tackle`). Every field is read defensively; `stage` is live only and
// is never read. Nothing here writes to the simulation.
import { asPlayed } from "../../../../js/gameday/screen-picture.js";
import { clamp, wrap, hash } from "../math.js";

export const KINDS = ["wrap", "drag", "dive", "hit", "gang", "sack"];
// Seconds from contact to the ground, and the share of them spent on his feet.
const USUAL = { wrap: [0.85, 0.5], drag: [1.4, 0.65], dive: [0.6, 0.2], hit: [0.58, 0.32], gang: [0.95, 0.6], sack: [0.7, 0.4] };
const FROM = { front: 0.35, side: 1.57, behind: 2.6 };
export const MOST_HELPERS = 3;

const num = (v) => typeof v === "number" && Number.isFinite(v);
const idOf = (v) => (v && typeof v === "object" ? v.id : v);
const manOf = (s, v) => { const id = idOf(v); return id !== undefined && id !== null && s.byId ? s.byId[id] || null : null; };
function point(v) {
  if (!v) return null;
  const x = Array.isArray(v) ? v[0] : v.x, y = Array.isArray(v) ? v[1] : v.y;
  return num(x) && num(y) ? [x, y] : null;
}

// The raw record when this snap has one that can be drawn, else null.
// Snaps without it keep the fall that starts at the whistle.
export function tackleOf(s) {
  const T = s && s.tackle;
  if (!T || typeof T !== "object" || !num(T.t0) || !s.byId) return null;
  const c = manOf(s, T.carrier), d = manOf(s, T.by);
  if (!c || !d || c === d) return null;
  // A struggle that ended some other way is left to the usual ending.
  const r = s.phase === "dead" || s.tape || s.keptResult ? asPlayed(s.result || s.keptResult) : null;
  if (r && (r.oob || r.td || r.fumble || r.kind === "fumble" || r.kind === "int" || r.kind === "incomplete")) return null;
  return T;
}

// Whether the struggle has begun at `t`.
export const begun = (T, t) => !!T && t >= T.t0 - 1e-4;

// The same number for one tackle however it is reached.
export const seedOf = (s, T) => hash(`${s.setup && s.setup.seed !== undefined ? s.setup.seed : ""}|${idOf(T.carrier)}|${idOf(T.by)}|${Math.round(T.t0 * 20)}`);

// Everything the drawing needs, in world yards and play seconds.
export function readTackle(s, T = tackleOf(s)) {
  if (!T) return null;
  const c = manOf(s, T.carrier), d = manOf(s, T.by), t0 = T.t0;
  const r = asPlayed(s.result || s.keptResult);
  const list = Array.isArray(T.helpers) ? T.helpers : [];
  let kind = USUAL[T.kind] ? T.kind : null;
  if (!kind) kind = c === s.qb && ((r && r.kind === "sack") || (!r && s.phase === "live" && !s.qbRunner)) ? "sack" : list.length > 1 ? "gang" : "wrap";
  const [usual, share] = USUAL[kind];
  let t1 = num(T.t1) && T.t1 > t0 ? T.t1 : t0 + usual;
  t1 = clamp(t1, t0 + 0.3, t0 + 4);
  let fallT = num(T.fallT) ? T.fallT : t0 + (t1 - t0) * share;
  // Leave the fall long enough to be seen and short enough to be a fall.
  fallT = clamp(fallT, Math.max(t0, t1 - 0.85), t1 - Math.min(0.3, (t1 - t0) * 0.8));
  const helpers = [], ids = new Set([c.id, d.id]);
  for (const h of list) {
    const p = manOf(s, h);
    if (!p || ids.has(p.id) || p.side === c.side) continue;
    ids.add(p.id);
    const at = h && num(h.t) ? h.t : t0 + 0.15;
    helpers.push({ id: p.id, t: clamp(at, t0, t1 + 0.4) });
    if (helpers.length >= MOST_HELPERS) break;
  }
  const seed = seedOf(s, T);
  let angle = num(T.angle) ? wrap(T.angle) : null;
  const from = FROM[T.from] !== undefined ? T.from : angle === null ? null : Math.abs(angle) < 0.8 ? "front" : Math.abs(angle) > 2.2 ? "behind" : "side";
  return {
    t0, t1, fallT, kind, from, angle, guess: angle === null ? (FROM[from] ?? 1.2) * (seed & 1 ? 1 : -1) : angle,
    close: num(T.close) ? clamp(T.close, 0, 20) : 4,
    carrier: c.id, by: d.id, helpers, at: point(T.at), spot: point(T.spot), seed,
    sack: kind === "sack" || !!(r && r.kind === "sack"),
  };
}

// What a plan was made from, to tell when the simulation has changed it.
export function stampOf(R) {
  let k = `${R.kind}|${R.carrier}|${R.by}|${R.t0}|${R.t1.toFixed(3)}|${R.fallT.toFixed(3)}|${R.angle === null ? R.from : R.angle.toFixed(3)}`;
  if (R.spot) k += `|${R.spot[0].toFixed(2)},${R.spot[1].toFixed(2)}`;
  if (R.at) k += `|${R.at[0].toFixed(2)},${R.at[1].toFixed(2)}`;
  for (const h of R.helpers) k += `|${h.id}@${h.t.toFixed(2)}`;
  return k;
}
