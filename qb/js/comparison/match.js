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
// A shared tendency has to be at least this far from the middle on both sides
// to be named as a reason.
const NOTABLE = 0.45;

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
    // What a typical player would have done with the same chances.
    const expected = Number.isFinite(slot.exp) ? slot.exp : n * t.mean;
    const lean = (slot.sum - expected) / (n + t.prior);
    return {
      key: t.key,
      n,
      sum: slot.sum,
      rate: n ? slot.sum / n : null,
      score: clamp(lean / t.spread, -Z_LIMIT, Z_LIMIT),
      confidence: BASE_CONFIDENCE + (1 - BASE_CONFIDENCE) * (n / (n + t.prior)),
    };
  });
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
  const shared = MATCH_TRAITS.map((t) => {
    const you = scores[t.key].score;
    const his = best.z[t.key];
    const same = Math.sign(you) === Math.sign(his) && Math.abs(you) >= NOTABLE && Math.abs(his) >= NOTABLE;
    return { trait: t, side: you > 0 ? "more" : "less", strength: same ? t.weight * scores[t.key].confidence * Math.min(Math.abs(you), Math.abs(his)) : 0 };
  })
    .filter((x) => x.strength > 0)
    .sort((a, b) => b.strength - a.strength)
    .slice(0, 2);
  return {
    name: best.qb.name,
    qb: best.qb,
    distance: best.distance,
    next: ranked.slice(1, 3).map((r) => r.qb.name),
    traits,
    reasons: shared.map((x) => ({ key: x.trait.key, side: x.side, text: x.trait[x.side] })),
    why: whyLine(best.qb.name, shared),
  };
}

// "Michael Penix Jr." is Penix.
export function lastName(name) {
  return name.split(" ").filter((w) => !/^(Jr\.?|Sr\.?|II|III|IV)$/.test(w)).pop();
}

function whyLine(name, shared) {
  const last = lastName(name);
  if (!shared.length) return `Nothing extreme: a balanced set of decisions, closest to ${last}'s all-around profile.`;
  const parts = shared.map((x) => x.trait[x.side]);
  return `Like ${last}, you ${parts.join(" and ")}.`;
}

// The line added to the share text.
export function shareLine(result) {
  return result ? `QB comp: ${result.name}` : "";
}
