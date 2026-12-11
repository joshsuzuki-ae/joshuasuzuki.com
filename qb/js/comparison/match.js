import { NFL_QBS } from "./nfl-qbs.js";
import { TRAITS, MATCH_TRAITS, Z_LIMIT } from "./traits.js";

// Finds the NFL quarterback whose public passing tendencies sit closest to a
// QB1 tendency profile.
//
// Both sides are put on the same scale, trait by trait: how far from the
// middle, in spreads (the player's against other players, the quarterback's
// against the other quarterbacks in the table). The match is the smallest
// weighted distance between the two sets of scores. A trait counts for more
// the more chances the player has had at it, so a profile built on five snaps
// leans on what those snaps showed and a long one uses everything.

// A trait with no chances yet still counts this much: with nothing to go on,
// the middle of the league is the best guess.
const BASE_CONFIDENCE = 0.15;
// A tendency has to be at least this far from the middle to be named as a
// reason (on both sides, to say the two share it).
const NOTABLE = 0.45;
// And the player's has to be clearly beyond what luck does with that many
// chances. For a counted trait (sacks, checkdowns, risky throws...): the
// chance of a count at least that far out, if he had no leaning. For a
// measured one (depth, time to throw): how many standard deviations out.
const CLEAR_TAIL = 0.02;
const CLEAR_Z = 2.3;
// No expected rate is taken as surer than this, either way.
const RARE = 0.02;
// "Threw the right read on time" is said of this share of his dropbacks or
// more, on at least this many.
const NEARLY_ALL = 0.8;
const ENOUGH_DROPBACKS = 3;

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

function leagueScale(qbs) {
  const scale = {};
  for (const t of MATCH_TRAITS) {
    const vals = qbs.map((q) => q[t.stat]);
    const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
    const sd = Math.sqrt(vals.reduce((a, b) => a + (b - mean) ** 2, 0) / vals.length) || 1;
    scale[t.key] = { mean, sd };
  }
  return scale;
}

const scaleCache = new WeakMap();
function scaleFor(qbs) {
  if (!scaleCache.has(qbs)) scaleCache.set(qbs, leagueScale(qbs));
  return scaleCache.get(qbs);
}

// A quarterback's traits in standard deviations from the table's average.
export function quarterbackScores(qb, qbs = NFL_QBS) {
  const scale = scaleFor(qbs);
  const out = {};
  for (const t of MATCH_TRAITS) out[t.key] = clamp((qb[t.stat] - scale[t.key].mean) / scale[t.key].sd, -Z_LIMIT, Z_LIMIT);
  return out;
}

// The player's traits: chances, what he did with them, the estimate pulled
// toward the middle by the prior, and how much weight it has earned.
export function traitScores(profile) {
  return TRAITS.map((t) => {
    const slot = (profile.traits && profile.traits[t.key]) || { n: 0, sum: 0 };
    const n = slot.n;
    // What a quarterback with no leanings would have done with the same chances.
    const expected = Number.isFinite(slot.exp) ? slot.exp : n * t.mean;
    const lean = (slot.sum - expected) / (n + t.prior);
    return {
      key: t.key,
      n,
      sum: slot.sum,
      rate: n ? slot.sum / n : null,
      score: clamp(lean / t.spread, -Z_LIMIT, Z_LIMIT),
      clear: beyondLuck(t, slot, expected),
      confidence: BASE_CONFIDENCE + (1 - BASE_CONFIDENCE) * (n / (n + t.prior)),
    };
  });
}

// Which way a trait clearly leans ("more" or "less"), or null when what he
// did is within what luck does with that many chances.
function beyondLuck(t, slot, expected) {
  const n = slot.n;
  if (!n) return null;
  if (t.noise) {
    const spread = Math.sqrt(Number.isFinite(slot.var) ? slot.var : n * t.noise);
    if (!(spread > 0)) return null;
    const z = (slot.sum - expected) / spread;
    return z >= CLEAR_Z ? "more" : z <= -CLEAR_Z ? "less" : null;
  }
  const p = clamp(expected / n, RARE, 1 - RARE);
  const k = Math.round(slot.sum);
  if (k > expected && countTail(n, p, k, true) <= CLEAR_TAIL) return "more";
  if (k < expected && countTail(n, p, k, false) <= CLEAR_TAIL) return "less";
  return null;
}

// The chance of k or more (or k or fewer) yeses in n chances at rate p.
function countTail(n, p, k, orMore) {
  const variance = n * p * (1 - p);
  if (variance > 25) {
    const z = (k + (orMore ? -0.5 : 0.5) - n * p) / Math.sqrt(variance);
    return 1 / (1 + Math.exp(1.7 * (orMore ? z : -z)));
  }
  let term = (1 - p) ** n;
  let below = 0; // P(X < k)
  let upTo = 0; // P(X <= k)
  for (let i = 0; i <= k; i++) {
    if (i === k) below = upTo;
    upTo += term;
    term *= ((n - i) / (i + 1)) * (p / (1 - p));
  }
  return orMore ? Math.max(0, 1 - below) : Math.min(1, upTo);
}

function distance(scores, qbScores) {
  let total = 0;
  let weight = 0;
  for (const t of MATCH_TRAITS) {
    const s = scores[t.key];
    const w = t.weight * s.confidence;
    total += w * (s.score - qbScores[t.key]) ** 2;
    weight += w;
  }
  return Math.sqrt(total / weight);
}

// The closest quarterback, the next two, the traits side by side and the
// shared tendencies that explain the match. Null when the profile holds no
// dropbacks to judge (a day of handoffs).
export function compareProfile(profile, qbs = NFL_QBS) {
  const list = traitScores(profile);
  const scores = Object.fromEntries(list.map((s) => [s.key, s]));
  if (!MATCH_TRAITS.some((t) => t.key !== "cadence" && scores[t.key].n > 0)) return null;
  const ranked = qbs
    .map((qb) => {
      const z = quarterbackScores(qb, qbs);
      return { qb, z, distance: distance(scores, z) };
    })
    .sort((a, b) => a.distance - b.distance || a.qb.name.localeCompare(b.qb.name));
  const best = ranked[0];
  const traits = TRAITS.map((t) => {
    const s = scores[t.key];
    return { key: t.key, label: t.label, n: s.n, sum: s.sum, rate: s.rate, you: s.score, confidence: s.confidence, qb: t.stat ? best.z[t.key] : null, stat: t.stat ? best.qb[t.stat] : null };
  });
  // What to say about it. A tendency is named only when the player's lean is
  // clear, in the direction it leans; "like him" only when the quarterback
  // leans the same way.
  const named = MATCH_TRAITS.map((t) => {
    const s = scores[t.key];
    const his = best.z[t.key];
    const side = s.score > 0 ? "more" : "less";
    const clear = s.clear === side && Math.abs(s.score) >= NOTABLE;
    const shared = clear && Math.sign(his) === Math.sign(s.score) && Math.abs(his) >= NOTABLE;
    return { trait: t, side, clear, shared, strength: t.weight * s.confidence * (shared ? Math.min(Math.abs(s.score), Math.abs(his)) : Math.abs(s.score)) };
  })
    .filter((x) => x.clear)
    .sort((a, b) => b.strength - a.strength);
  const shared = named.filter((x) => x.shared).slice(0, 2);
  const own = shared.length ? [] : named.slice(0, 2);
  const reason = (x) => ({ key: x.trait.key, side: x.side, text: x.trait[x.side] });
  return {
    name: best.qb.name,
    qb: best.qb,
    distance: best.distance,
    next: ranked.slice(1, 3).map((r) => r.qb.name),
    traits,
    reasons: shared.map(reason),
    habits: own.map(reason),
    why: whyLine(best.qb.name, shared, own, profile.facts || {}),
  };
}

// "Michael Penix Jr." is Penix.
export function lastName(name) {
  return name.split(" ").filter((w) => !/^(Jr\.?|Sr\.?|II|III|IV)$/.test(w)).pop();
}

// One or two sentences on why. It never claims a habit the snaps didn't
// show: with nothing clear to name it says how often he was simply right,
// or that nothing stood out.
function whyLine(name, shared, own, facts) {
  const last = lastName(name);
  const said = (list) => list.map((x) => x.trait[x.side]).join(" and ");
  if (shared.length) return `Like ${last}, you ${said(shared)}.`;
  if (own.length) return `You ${said(own)}. On everything else, ${last} is the closest.`;
  const little = `the match comes from the little that separated you: ${last} is the closest`;
  const right = facts.right;
  if (right && right.n >= ENOUGH_DROPBACKS && right.sum >= NEARLY_ALL * right.n) {
    // Tallies kept without the grade can't judge a play changed at the line.
    const dropbacks = facts.time && facts.time.n > right.n ? "dropbacks with an answer key" : "dropbacks";
    if (right.sum === right.n) return `You threw the right read on time on all ${right.n} ${dropbacks}. Nothing leaned, so ${little}.`;
    return `You threw the right read on time on ${right.sum} of ${right.n} ${dropbacks}. Nothing else leaned far enough to call a habit, so ${little}.`;
  }
  return `No habit stood out in these snaps, so ${little}.`;
}

// The line added to the share text.
export function shareLine(result) {
  return result ? `QB comp: ${result.name}` : "";
}
