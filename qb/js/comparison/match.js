import { NFL_QBS, NFL_SEASON } from "./nfl-qbs.js";
import { TRAITS, MATCH_TRAITS, EFFICIENCY, Z_LIMIT } from "./traits.js";

// Finds the NFL quarterback closest to a QB1 tendency profile, on two things:
// how he plays (his habits) and how well (his efficiency).
//
// Habits: both sides are put on the same scale, trait by trait: how far from
// the middle, in spreads (the player's against other players, the
// quarterback's against the other quarterbacks in the table). A trait counts
// for more the more chances the player has had at it, so a profile built on
// five snaps leans on what those snaps showed and a long one uses everything.
//
// Efficiency: the share of his dropbacks on which he threw the right read on
// time, set against where each quarterback ranks in the table by expected
// points added per dropback: none right is the bottom of the ranking, all
// right the top, three in five the quarterback three fifths of the way up.
//
// The match is the smallest weighted distance over both. A habit that is
// clearly more than luck counts in full. One that isn't is mostly noise, so
// once there are dropbacks to judge him by it only breaks ties. So with no
// clear habit, efficiency decides: it picks the quarterbacks who were about
// as efficient, and the little that separated him chooses among them. With a
// clear habit, that habit leads and efficiency shares: he lands on a
// quarterback who plays that way and was about as efficient, as far as the
// table has one.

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
// Quarterbacks within this share of the ranking of his own mark are "about as
// efficient": for a perfect day, the top eighth of the table. Among them only
// the habits tell.
const ABOUT_AS_EFFICIENT = 0.13;
// Outside that band the gap counts: the whole ranking, bottom to top, as
// this many of the habits' spreads, at this weight (the habits' own weights
// are about 1 each). Together: a third of the ranking outside the band costs
// about what one clear habit two spreads off does.
const EFFICIENCY_WEIGHT = 12;
const RANKING_SPAN = 2.5;
// Once efficiency is judged, the habits that aren't clear only break ties,
// worth this much at most: enough to choose among quarterbacks who were about
// as efficient (about two places outside the band), not to pull the match
// away from them.
const TIE_BREAK = 0.15;
// Efficiency is judged on at least this many dropbacks. "Nearly all" of them
// right is this share or more; below the low mark it was a tough outing.
const ENOUGH_DROPBACKS = 3;
const NEARLY_ALL = 0.8;
const TOUGH_GOING = 0.4;
// "One of the most efficient quarterbacks" is said of this many at the top.
const TOP_FEW = 5;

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

// Where a quarterback ranks in the table by efficiency: 0 for the least
// efficient, 1 for the most.
export function quarterbackEfficiency(qb, qbs = NFL_QBS) {
  if (qbs.length < 2) return 0.5;
  return qbs.filter((q) => q[EFFICIENCY.stat] < qb[EFFICIENCY.stat]).length / (qbs.length - 1);
}

// The player's efficiency: dropbacks judged, how many were the right read on
// time, and that share (null until there is a dropback to judge). The share
// is read on the same 0-to-1 scale as the quarterbacks' ranking.
export function efficiencyScore(profile) {
  const right = (profile.facts && profile.facts.right) || { n: 0, sum: 0 };
  const n = right.n || 0;
  return { n, sum: n ? right.sum : 0, score: n ? right.sum / n : null };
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

// A habit clear enough to name: beyond luck, in the direction it leans.
function isClear(s) {
  return s.clear === (s.score > 0 ? "more" : "less") && Math.abs(s.score) >= NOTABLE;
}

function distance(scores, qbScores, efficiency, qbEfficiency) {
  let total = 0;
  let weight = 0;
  // Before there are dropbacks to judge him by, every habit counts in full.
  // After, only the clear ones do; the rest break ties by which way they
  // point: the quarterback whose own leanings run the same way is closer.
  let along = 0;
  let mine = 0;
  let his = 0;
  for (const t of MATCH_TRAITS) {
    const s = scores[t.key];
    const w = t.weight * s.confidence;
    if (efficiency.judged && !isClear(s)) {
      along += w * s.score * qbScores[t.key];
      mine += w * s.score ** 2;
      his += w * qbScores[t.key] ** 2;
      continue;
    }
    total += w * (s.score - qbScores[t.key]) ** 2;
    weight += w;
  }
  if (efficiency.judged) {
    const gap = Math.max(0, Math.abs(efficiency.score - qbEfficiency) - ABOUT_AS_EFFICIENT);
    total += EFFICIENCY_WEIGHT * (gap * RANKING_SPAN) ** 2 + TIE_BREAK * (1 - (mine && his ? along / Math.sqrt(mine * his) : 0));
    weight += EFFICIENCY_WEIGHT;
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
  const efficiency = efficiencyScore(profile);
  // With enough dropbacks to judge, efficiency counts; with no clear habit besides, it decides.
  efficiency.judged = efficiency.n >= ENOUGH_DROPBACKS;
  const decides = efficiency.judged && !MATCH_TRAITS.some((t) => isClear(scores[t.key]));
  const ranked = qbs
    .map((qb) => {
      const z = quarterbackScores(qb, qbs);
      const e = quarterbackEfficiency(qb, qbs);
      return { qb, z, e, distance: distance(scores, z, efficiency, e) };
    })
    .sort((a, b) => a.distance - b.distance || a.qb.name.localeCompare(b.qb.name));
  const best = ranked[0];
  const moreEfficient = qbs.filter((q) => q[EFFICIENCY.stat] > best.qb[EFFICIENCY.stat]).length;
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
    const clear = isClear(s);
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
    efficiency: { key: EFFICIENCY.key, label: EFFICIENCY.label, n: efficiency.n, sum: efficiency.sum, you: efficiency.score, qb: best.e, stat: best.qb[EFFICIENCY.stat], judged: efficiency.judged, decides, top: moreEfficient < TOP_FEW },
    reasons: shared.map(reason),
    habits: own.map(reason),
    why: whyLine(best.qb.name, shared, own, profile.facts || {}, efficiency.judged ? { ...efficiency, top: moreEfficient < TOP_FEW } : null),
  };
}

// "Michael Penix Jr." is Penix.
export function lastName(name) {
  return name.split(" ").filter((w) => !/^(Jr\.?|Sr\.?|II|III|IV)$/.test(w)).pop();
}

// One or two sentences on why. It never claims a habit the snaps didn't
// show, and no result either: the right read on time isn't always caught,
// so it says he was on time to the right man, not that he was on target.
// A clean record leads, like the quarterback's, and any clear habit follows. Otherwise a clear habit is
// named; with none, it says how often he threw the right read on time,
// which is then what the match rests on.
function whyLine(name, shared, own, facts, efficiency) {
  const last = lastName(name);
  const said = (list) => list.map((x) => x.trait[x.side]).join(" and ");
  if (!efficiency || efficiency.score < NEARLY_ALL) {
    if (shared.length) return `Like ${last}, you ${said(shared)}.`;
    if (own.length) return `You ${said(own)}. On everything else, ${last} is the closest.`;
    if (!efficiency) return `No habit stood out in these snaps, so the match comes from the little that separated you: ${last} is the closest.`;
  }
  const { n, sum } = efficiency;
  // Tallies kept without the grade can't judge a play changed at the line.
  const dropbacks = facts.time && facts.time.n > n ? "dropbacks with an answer key" : "dropbacks";
  const count = sum === n ? `all ${n} ${dropbacks}` : sum ? `${sum} of ${n} ${dropbacks}` : `none of ${n} ${dropbacks}`;
  if (efficiency.score >= NEARLY_ALL) {
    const elite = efficiency.top ? `, one of the most efficient quarterbacks of ${NFL_SEASON}` : "";
    const clean = `You were on time to the right man on ${count}, like ${last}${elite}.`;
    if (shared.length) return `${clean} Like him, you also ${said(shared)}.`;
    return own.length ? `${clean} You also ${said(own)}.` : clean;
  }
  const season = `By efficiency, that's closest to ${last}'s ${NFL_SEASON}.`;
  if (efficiency.score >= TOUGH_GOING) return `You threw the right read on time on ${count}, and no habit stood out either way. ${season}`;
  return `Tough going more than a bad habit: the right read came out on time on ${count}, and nothing else leaned. ${season}`;
}

// The line added to the share text.
export function shareLine(result) {
  return result ? `QB comp: ${result.name}` : "";
}
