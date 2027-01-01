// Reads the struggle the simulation plays between contact and the whistle
// (`s.tackle`). Every field is read defensively; `stage` is live only and
// is never read. Nothing here writes to the simulation.
import { createRng } from "../../../../js/sim/rng.js";
import { CONTACT } from "../../../../js/sim/contact.js";
import { asPlayed } from "../../../../js/gameday/screen-picture.js";
import { clamp, wrap, hash } from "../math.js";
import { idOf, manOf, tackleOf, drawnEarly } from "../../layers/takedown/early.js";

export { tackleOf, drawnEarly };

export const KINDS = ["wrap", "drag", "dive", "hit", "gang", "sack"];
// Seconds from contact to the ground, and the share of them spent on his feet.
const USUAL = { wrap: [0.85, 0.55], drag: [1.1, 0.65], dive: [0.9, 0.6], hit: [0.7, 0.5], gang: [0.75, 0.55], sack: [0.55, 0.35] };
const FROM = { front: 0.35, side: 1.57, behind: 2.6 };
const LANDS = ["forward", "side", "back"];
const HZ = 60;
// Whether the simulation carries him straight from `at` to `spot`, easing out.
export const STRAIGHT = Array.isArray(CONTACT.dur) && !CONTACT.kinds;
export const MOST_HELPERS = 3;

const num = (v) => typeof v === "number" && Number.isFinite(v);
function point(v) {
  if (!v) return null;
  const x = Array.isArray(v) ? v[0] : v.x, y = Array.isArray(v) ? v[1] : v.y;
  return num(x) && num(y) ? [x, y] : null;
}

// Whether the struggle has begun at `t`.
export const begun = (T, t) => !!T && t >= T.t0 - 1e-4;

// The same number for one tackle however it is reached.
export const seedOf = (s, T) => hash(`${s.setup && s.setup.seed !== undefined ? s.setup.seed : ""}|${idOf(T.carrier)}|${idOf(T.by)}|${Math.round(T.t0 * 20)}`);

// A wrap that two more men join is renamed a gang part way through, but
// keeps the length it was given. That length tells which it began as, so
// a play first seen at its end is laid out as it was live.
const SHORTER = 0.1; // seconds a gang begun as one is cut by
function beganAs(s, T, kind, helpers) {
  if (kind !== "gang" || helpers < 2 || !s.setup || !num(T.fallT) || !STRAIGHT) return kind;
  const g = createRng(`${s.setup.seed ?? 1}:${s.setup.throwSeed ?? 0}:tackle`), u = (g.next() + g.next()) / 2;
  const dur = CONTACT.dur[0] + (CONTACT.dur[1] - CONTACT.dur[0]) * u, drive = (d) => Math.max(0.1, d - CONTACT.fall);
  const seen = T.fallT - T.t0;
  return Math.abs(seen - drive(dur)) < 1e-3 && Math.abs(seen - drive(dur - SHORTER)) > 0.02 ? "wrap" : kind;
}

// The simulation fits the struggle to its spot on the step after contact,
// which can lengthen it and, on a run, change how he lands. Seen before
// that step, the record is read as that step will leave it.
const HOLD = 0.78; // most of his speed he averages while only slowing
function refit(s, T, c) {
  const S = s.struggle, spot = point(T.spot);
  if (!S || S.ready !== false || !Array.isArray(S.joiners) || T !== s.tackle || !spot || !num(T.t1) || !num(T.fallT) || !num(c.x) || !num(c.y)) return null;
  const vx = num(c.vx) ? c.vx : 0, vy = num(c.vy) ? c.vy : 0, run = S.end === true;
  const s0 = num(s.t) ? s.t : T.t0, span = Math.max(0.2, T.t1 - s0);
  const mx = spot[0] - c.x, my = spot[1] - c.y, L = Math.hypot(mx, my);
  const ux = L > 0.05 ? mx / L : 0, uy = L > 0.05 ? my / L : 0, al = vx * ux + vy * uy, on = Math.max(0, al);
  const off = Math.hypot(vx - on * ux, vy - on * uy);
  const need = Math.min(Math.max(L / Math.max(4, al * HOLD), Math.min(0.95, off / 8)), run ? Math.max(span, 1.3) : 2.2);
  const t1 = need > span ? s0 + need : T.t1, fallT = need > span ? t1 - (T.t1 - T.fallT) : T.fallT;
  const fall = run && (T.fall === "back" || al < 0) ? (al < 0 ? "back" : T.from === "side" ? "side" : "forward") : T.fall;
  return { t1, fallT, fall };
}

// Everything the drawing needs, in world yards and play seconds.
export function readTackle(s, T = tackleOf(s)) {
  if (!T) return null;
  const c = manOf(s, T.carrier), d = manOf(s, T.by), t0 = T.t0;
  const r = asPlayed(s.result || s.keptResult);
  const list = Array.isArray(T.helpers) ? T.helpers : [];
  const helpers = [], ids = new Set([c.id, d.id]);
  for (const h of list) {
    const p = manOf(s, h);
    if (!p || ids.has(p.id) || p.side === c.side) continue;
    ids.add(p.id);
    const at = h && num(h.t) ? h.t : t0 + 0.15;
    helpers.push({ id: p.id, t: at });
    if (helpers.length >= MOST_HELPERS) break;
  }
  let kind = USUAL[T.kind] ? T.kind : null;
  if (!kind) kind = c === s.qb && ((r && r.kind === "sack") || (!r && s.phase === "live" && !s.qbRunner)) ? "sack" : helpers.length > 1 ? "gang" : "wrap";
  const named = kind;
  kind = beganAs(s, T, kind, helpers.length);
  const [usual, share] = USUAL[kind];
  let t1 = num(T.t1) && T.t1 > t0 ? T.t1 : t0 + usual;
  const fit = refit(s, T, c);
  if (fit) t1 = fit.t1;
  t1 = clamp(t1, t0 + 0.3, t0 + 4);
  // The whistle blows on the first step at or after the planned time.
  const steps = (t1 - t0) * HZ;
  t1 = t0 + Math.ceil(steps - 1e-4) / HZ;
  let fallT = fit ? fit.fallT : num(T.fallT) ? T.fallT : t0 + (t1 - t0) * share;
  // He begins to tip a little ahead of a very short fall, so the way down
  // can be followed. No fall drags on.
  const total = t1 - t0, least = Math.min(kind === "sack" ? 0.4 : 0.42, total * 0.8);
  fallT = clamp(fallT, Math.max(t0, t1 - 0.8), t1 - least);
  for (const h of helpers) h.t = clamp(h.t, t0, t1 + 0.4);
  const seed = seedOf(s, T);
  const angle = num(T.angle) ? wrap(T.angle) : null;
  const from = FROM[T.from] !== undefined ? T.from : angle === null ? null : Math.abs(angle) < 1 ? "front" : Math.abs(angle) > 2.2 ? "behind" : "side";
  const H = T.hit, hit = H && num(H.cvx) && num(H.cvy) ? {
    vx: H.cvx, vy: H.cvy, dvx: num(H.dvx) && num(H.dvy) ? H.dvx : null, dvy: num(H.dvx) && num(H.dvy) ? H.dvy : null,
    facing: num(H.facing) ? wrap(H.facing) : null,
  } : null;
  return {
    t0, t1, fallT, kind, named, from, angle, guess: angle === null ? (FROM[from] ?? 1.2) * (seed & 1 ? 1 : -1) : angle,
    close: num(T.close) ? clamp(T.close, 0, 20) : hit && hit.dvx !== null ? clamp(Math.hypot(hit.vx - hit.dvx, hit.vy - hit.dvy), 0, 20) : 4,
    carrier: c.id, by: d.id, helpers, at: point(T.at), spot: point(T.spot), seed,
    sack: kind === "sack",
    up: c.side === "D" ? -1 : 1, // the way along y he is running
    // Where the record has them: both men's speeds and his facing as they
    // met, and how he lands.
    hit,
    lands: LANDS.includes(T.fall) ? (fit ? fit.fall : T.fall) : null,
  };
}

// Whether `B` is the tackle `A` was read from, with at most more men in it.
// A wrap that turns into a gang keeps the layout it began with.
export function sameLayout(A, B) {
  if (!A || !B) return false;
  const kin = (k) => (k === "gang" ? "wrap" : k);
  if (kin(A.kind) !== kin(B.kind) || A.carrier !== B.carrier || A.by !== B.by || A.t0 !== B.t0) return false;
  if (Math.abs(A.t1 - B.t1) > 0.04 || Math.abs(A.fallT - B.fallT) > 0.04) return false;
  if (A.angle !== B.angle || A.from !== B.from || A.lands !== B.lands) return false;
  const off = (p, q) => (!p || !q ? p !== q : Math.abs(p[0] - q[0]) + Math.abs(p[1] - q[1]) > 0.05);
  if (off(A.at, B.at) || off(A.spot, B.spot)) return false;
  if (A.helpers.length > B.helpers.length) return false;
  return A.helpers.every((h, i) => h.id === B.helpers[i].id && Math.abs(h.t - B.helpers[i].t) < 0.02);
}

// A cheap mark of the raw record, to tell when it has to be read again.
export function markOf(T, M) {
  const n = Array.isArray(T.helpers) ? T.helpers.length : 0;
  const same = M.T === T && M.t0 === T.t0 && M.t1 === T.t1 && M.fallT === T.fallT && M.kind === T.kind && M.n === n && M.by === T.by && M.spot === T.spot && M.fall === T.fall;
  if (!same) { M.fall = T.fall; M.T = T; M.t0 = T.t0; M.t1 = T.t1; M.fallT = T.fallT; M.kind = T.kind; M.n = n; M.by = T.by; M.spot = T.spot; }
  return same;
}
