import { createRng } from "./rng.js";
import { HASH_LEFT, HASH_RIGHT, CENTER_X } from "./field.js";
import { FORMATIONS } from "./offense.js";
import { isValidNflScore } from "./scores.js";
import { MOMENTS, MOMENT_IDS, SLOT_WINDOWS, momentLabelFor } from "./daily-moments.js";
import { dailyPlays, dailyPlay, playFits, groupCap, dailyKills, RARE_RUN_CREDIBILITY } from "./daily-plays.js";

// The plan of a Daily: five moments of one game, the same for every book,
// and for each book the play called in each. It needs only the date and the
// book, no answer keys; game.js then draws each snap from it.
//
// Days are planned in fixed epochs, so any date costs the same. An epoch's
// first day is planned on its own and each later day after the one before.
// The last days of an epoch look ahead to the opening days of the next,
// which depend on nothing earlier, so the rules hold across the seam.

export const DAILY_PLAN_FROM = "2026-12-27";
export const PLAN_EPOCH = 16;

// ------------------------------------------------------------ dates

const DAY_MS = 86400000;
function dayIndex(key) {
  const m = typeof key === "string" && /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (y < 1000) return null;
  const t = Date.UTC(y, mo - 1, d);
  const back = new Date(t);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d) return null;
  return Math.round(t / DAY_MS);
}
const START = dayIndex(DAILY_PLAN_FROM);

// Whether this date and book take the planned draw.
export function hasDailyPlan(dateKey, bookId) {
  const day = dayIndex(dateKey);
  return day !== null && day >= START && !!dailyPlays(bookId);
}

// Two situations a player would take for the same one.
export function nearIdentical(a, b) {
  return a.down === b.down && Math.abs(a.togo - b.togo) <= 2 && Math.abs(a.los - b.los) <= 8;
}

// ------------------------------------------------------------ helpers

function weighted(rng, entries) {
  let total = 0;
  for (const e of entries) total += e[1];
  if (!(total > 0)) return null;
  let r = rng.next() * total;
  for (const e of entries) {
    r -= e[1];
    if (r <= 0 && e[1] > 0) return e[0];
  }
  for (let i = entries.length - 1; i >= 0; i--) if (entries[i][1] > 0) return entries[i][0];
  return null;
}
const count = (list, f) => {
  let n = 0;
  for (const x of list) if (f(x)) n++;
  return n;
};
// Days since `key` was last in one of `past` (newest last), or 99.
function since(past, key, has) {
  for (let i = past.length - 1, d = 1; i >= 0; i--, d++) if (has(past[i], key)) return d;
  return 99;
}
const isLong = (s) => (s.down === 3 && s.togo >= 8) || (s.down === 2 && s.togo >= 11);
const zoneOf = (los) => (los < 35 ? 0 : los < 50 ? 1 : los < 65 ? 2 : 3);

// ------------------------------------------------------------ scoreline

// Each total as the scoring plays that make it: touchdowns and field goals,
// now and then a missed extra point.
const SCORES = [];
for (let td = 0; td <= 4; td++) {
  for (let fg = 0; fg <= 3; fg++) {
    for (const six of [0, 1]) {
      const plays = [...Array(td).fill(7), ...Array(fg).fill(3), ...(six ? [6] : [])];
      const total = plays.reduce((a, b) => a + b, 0);
      if (plays.length > 5 || total > 34 || !isValidNflScore(total, false)) continue;
      SCORES.push({ total, plays, w: (six ? 0.06 : 1) * (fg === 3 ? 0.4 : 1) });
    }
  }
}
const FINALES = {};
function finaleScores(id) {
  if (FINALES[id]) return FINALES[id];
  const [lo, hi] = MOMENTS[id].margin;
  const out = [];
  for (const us of SCORES) {
    for (const them of SCORES) {
      const m = us.total - them.total;
      const sum = us.total + them.total;
      if (m < lo || m > hi || sum < 20 || sum > 55 || Math.min(us.total, them.total) < 6) continue;
      const off = (sum - 38) / 10;
      out.push([[us, them], (us.w * them.w) / (1 + off * off)]);
    }
  }
  return (FINALES[id] = out);
}

// One game's score at each of the five times, ending in the finale's margin.
function scoreline(rng, ids, times) {
  const finale = ids[4];
  let best = null;
  let bestMiss = Infinity;
  for (let attempt = 0; attempt < 24; attempt++) {
    const [us, them] = weighted(rng, finaleScores(finale));
    const line = times.map(() => [0, 0]);
    // Scoring plays spread over the game, one to each stretch of it.
    const events = [...us.plays.map((p) => [0, p]), ...them.plays.map((p) => [1, p])].map((e) => [e, rng.next()]).sort((a, b) => a[1] - b[1]);
    const span = (times[4] - 240) / events.length;
    events.forEach(([[k, pts]], j) => {
      const t = 150 + (j + rng.next()) * span;
      for (let i = 0; i < 5; i++) if (times[i] > t) line[i][k] += pts;
    });
    let miss = 0;
    for (let i = 0; i < 4; i++) {
      const [lo, hi] = MOMENTS[ids[i]].margin;
      const m = line[i][0] - line[i][1];
      miss += m < lo ? lo - m : m > hi ? m - hi : 0;
    }
    if (miss < bestMiss) [best, bestMiss] = [line, miss];
    if (!miss) break;
  }
  return best;
}

// ------------------------------------------------------------ situations

const MOMENT_AGE = [0, 0, 0.7, 1.2, 2, 3.2, 5, 8];
const hasMoment = (day, id) => day.some((s) => s.id === id);
const BY_SLOT = [0, 1, 2, 3, 4].map((i) => MOMENT_IDS.filter((id) => MOMENTS[id].slots.includes(i)));
const WORTH_AIM = 0.49;

function clockText(t) {
  const q = Math.min(3, Math.floor(t / 900));
  const left = (q + 1) * 900 - t;
  return { quarter: `Q${q + 1}`, clock: `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}` };
}

function tryDay(rng, weights, barred, avoid, loose) {
  const ids = [null, null, null, null, null];
  for (const i of [4, 0, 3, 2, 1]) {
    ids[i] = weighted(rng, BY_SLOT[i].filter((id) => !barred.has(id) && !ids.includes(id)).map((id) => [id, weights[id]]));
    if (!ids[i]) return null;
  }
  const day = [];
  let thirds = 0;
  let longs = 0;
  const fixedThirds = (from) => count(ids.slice(from), (id) => MOMENTS[id].downs.every((d) => d[0] === 3));
  for (let i = 0; i < 5; i++) {
    const M = MOMENTS[ids[i]];
    const later = fixedThirds(i + 1);
    const options = [];
    for (const [down, lo, hi, w] of M.downs) {
      if (down === 3 && thirds + later >= 3) continue;
      if (i === 0 && down === 3 && !loose) continue;
      const need = thirds + later === 0 && i >= 2 && down === 3 ? 6 : 1;
      // A few random spots; the whole range only when those are all taken.
      const free = (s) => (loose || !(longs >= 1 && isLong(s))) && !avoid.some((o) => nearIdentical(s, o)) && (loose || !day.some((o) => nearIdentical(s, o)));
      let spot = null;
      for (let k = 0; k < 8 && !spot; k++) {
        const s = { down, togo: rng.int(lo, hi), los: rng.int(M.los[0], M.los[1]) };
        if (free(s)) spot = s;
      }
      if (!spot) {
        const all = [];
        for (let togo = lo; togo <= hi; togo++) for (let los = M.los[0]; los <= M.los[1]; los++) if (free({ down, togo, los })) all.push({ down, togo, los });
        if (all.length) options.push([rng.pick(all), w * need * 0.3]);
      } else options.push([spot, w * need]);
    }
    const s = weighted(rng, options);
    if (!s) return null;
    if (s.down === 3) thirds++;
    if (isLong(s)) longs++;
    day.push({ id: ids[i], ...s });
  }
  if (thirds < 1 || thirds > 3) return null;
  return day;
}

function dayScore(day, weights) {
  let score = 0;
  let worth = 0;
  for (const s of day) {
    score += Math.min(weights[s.id], 8) * 0.5;
    worth += MOMENTS[s.id].worth / 5;
  }
  const downs = [1, 2, 3].map((d) => count(day, (s) => s.down === d));
  for (const n of downs) score += n === 0 ? -6 : n >= 4 ? -6 : n === 3 ? -1.5 : 0;
  if (downs[2] === 2) score += 1;
  // A short-yardage snap and an early down in the open field most days, so
  // every kind of play (the rare ones too) has somewhere to go.
  const later = day.slice(1, 4).filter((s) => s.los >= 20 && s.los <= 70 && !MOMENTS[s.id].stopClock);
  if (later.some((s) => (s.down === 3 && s.togo <= 3) || (s.down === 2 && s.togo <= 5))) score += 1.5;
  if (later.some((s) => s.down < 3 && s.togo <= 10)) score += 1.5;
  const zones = new Set(day.map((s) => zoneOf(s.los))).size;
  score += zones * 1.2;
  const off = (worth - WORTH_AIM) * 40;
  return score - off * off;
}

function anyDay(rng, barred, avoid) {
  const ids = MOMENT_IDS.filter((id) => !barred.has(id));
  if (ids.length < 5) return null;
  const day = [];
  for (let i = 0; i < 5; i++) {
    const id = ids.splice(rng.int(0, ids.length - 1), 1)[0];
    let spot = null;
    for (let los = 20; los <= 78 && !spot; los++) {
      for (const [down, togo] of [[1, 10], [2, 6], [3, 5], [2, 10], [3, 9], [2, 3], [3, 2]]) {
        if (!spot && !avoid.some((o) => nearIdentical({ down, togo, los }, o))) spot = { down, togo, los };
      }
    }
    day.push({ id, ...(spot || { down: 1, togo: 10, los: 30 }) });
  }
  return day;
}

// `ahead`: the next epoch's first days; `gap`: how many days off they are.
function planSituations(dayNo, past, ahead, gap) {
  const rng = createRng(`daily-plan:${dayNo}:moments`);
  const near = [past[past.length - 1], gap === 1 ? ahead[0] : null].filter(Boolean);
  const barred = new Set(near.flat().map((s) => s.id));
  const avoid = near.flat();
  const weights = {};
  for (const id of MOMENT_IDS) {
    const age = past.length ? Math.min(since(past, id, hasMoment), past.length + 2) : 3;
    weights[id] = MOMENT_AGE[Math.min(age, MOMENT_AGE.length - 1)] || 1;
    // Moments with one slot of their own need a push to come up as often.
    if (MOMENTS[id].slots.length === 1 && MOMENTS[id].slots[0] !== 4) weights[id] *= 2.2;
    weights[id] *= MOMENTS[id].often ?? 1;
    // Two days before the next epoch, share its first day's moments, so the
    // day between has room.
    if (gap === 2 && hasMoment(ahead[0], id)) weights[id] *= 12;
  }
  let best = null;
  let bestScore = -Infinity;
  for (const loose of [false, true]) {
    for (let k = 0, found = 0; k < (loose ? 2000 : 80) && found < 4; k++) {
      const day = tryDay(rng, weights, barred, avoid, loose);
      if (!day) continue;
      found++;
      const score = dayScore(day, weights) + rng.next() * 2 + (gap === 2 ? 4 * count(day, (s) => hasMoment(ahead[0], s.id)) : 0);
      if (score > bestScore) [best, bestScore] = [day, score];
    }
    if (best) break;
  }
  // Never expected. Last, any moments in any slots; failing even that, the
  // day keeps the original draw (dailyPlan).
  const stray = !best;
  if (stray) best = anyDay(rng, barred, avoid);
  if (!best) throw new Error("no situations");
  const times = best.map((s, i) => {
    const [lo, hi] = (!stray && MOMENTS[s.id].at) || SLOT_WINDOWS[i];
    return rng.int(lo, hi);
  });
  const line = scoreline(rng, best.map((s) => s.id), times);
  return best.map((s, i) => {
    const M = MOMENTS[s.id];
    const [us, them] = line[i];
    return {
      ...s,
      ballX: rng.pick([HASH_LEFT, CENTER_X, HASH_RIGHT, HASH_LEFT, HASH_RIGHT]),
      ...clockText(times[i]),
      score: us - them, us, them,
      runCredibility: Math.round(rng.range(M.run[0], M.run[1]) * 100) / 100,
      ...(M.stopClock ? { stopClock: true } : null),
    };
  });
}

// ------------------------------------------------------------ plays

const PLAY_AGE = [0, 0, 0.8, 1.1, 2, 4, 8, 14];
const hasPlay = (day, concept) => day.some((c) => c.concept === concept);
const RESERVES_KEPT = 2;
// About what each book's answers were worth before the wider pools, a
// little over where the pool can't reach it without leaning on screens.
const ANSWER_AIM = { shanahan: 0.46, mcvay: 0.43, mccarthy: 0.4, reid: 0.36, johnson: 0.45 };

function preference(p, sit) {
  const M = MOMENTS[sit.id];
  const pref = M.prefer || {};
  let w = pref[p.type] ?? 1;
  if (p.deep) w *= pref.deep ?? 1;
  if (p.sideline) w *= pref.sideline ?? 1;
  if (pref.gun && p.formations.some((f) => FORMATIONS[f].qb === "gun")) w *= pref.gun;
  const short = p.type === "quick" || p.type === "screen" || p.type === "rpo";
  if (sit.down === 3 && sit.togo <= 4) w *= short ? 1.8 : 0.8;
  if (sit.down === 2 && sit.togo <= 5) w *= short ? 1.6 : 1;
  if (sit.down === 3 && sit.togo >= 6 && sit.togo <= 7 && p.type === "quick") w *= 0.6;
  // The pools lean downfield; short calls get a push to keep the mix near
  // what the books called before.
  if (p.type === "screen") w *= 2;
  if (p.type === "rpo") w *= 2.5;
  if (p.type === "quick") w *= 1.5;
  if (!M.only && p.worth >= 0.7) w *= 0.7;
  return w;
}

function tryPlays(rng, ctx, strict) {
  const { sits, fits, rare, rareSlot, reuseNeed, maxSigs } = ctx;
  const calls = [null, null, null, null, null];
  const taken = [];
  const groups = {};
  const forms = {};
  const types = {};
  let sigs = 0, own = 0, reused = 0;
  const take = (i, p, formation) => {
    calls[i] = { play: p, concept: p.concept, formation };
    taken.push(p);
    for (const g of p.groups) groups[g] = (groups[g] || 0) + 1;
    forms[formation] = (forms[formation] || 0) + 1;
    types[p.type] = (types[p.type] || 0) + 1;
    if (p.signature) sigs++;
    if (p.own) own++;
    if (ctx.reuse.has(p.concept)) reused++;
  };
  if (rare) take(rareSlot, rare, rare.formations[0]);
  const order = [1, 2, 3, 4].filter((i) => !calls[i]).map((i) => [i, fits[i].length + rng.next() * 3]).sort((a, b) => a[1] - b[1]).map((e) => e[0]);
  order.unshift(0);
  const entries = [];
  for (const i of order) {
    const left = 5 - taken.length;
    const sigW = !sigs ? (left <= 3 ? 12 : 3) : 0.5;
    const ownW = own + left <= 3 ? 8 : own < 2 ? 1.5 : own >= 3 ? 0.4 : 1;
    const reuseW = reused < reuseNeed ? (reused + left <= reuseNeed + 1 ? 12 : 2) : 1;
    entries.length = 0;
    for (const e of fits[i]) {
      const p = e.play;
      if (taken.includes(p)) continue;
      let fresh = false, room = false;
      for (const f of e.forms) {
        const n = forms[f] || 0;
        if (!n) fresh = true;
        if (n < 2) room = true;
      }
      if (strict) {
        if (!room || (p.signature && sigs >= maxSigs)) continue;
        let capped = false;
        for (let g = 0; g < p.groups.length; g++) if ((groups[p.groups[g]] || 0) >= e.caps[g]) capped = true;
        if (capped) continue;
      } else if (p.type === "screen" && types.screen) continue;
      let w = e.w;
      if (p.signature) w *= sigW;
      if (p.own) w *= ownW;
      if (e.reuse) w *= reuseW;
      if (!fresh) w *= 0.6;
      const same = types[p.type] || 0;
      if (same >= 2) w *= p.type === "quick" ? 0.3 : 0.6;
      if (same >= 3) w *= 0.3;
      entries.push([e, w]);
    }
    const pick = weighted(rng, entries);
    if (!pick) return null;
    let formation = pick.forms[0];
    if (pick.forms.length > 1) {
      const gun = (MOMENTS[sits[i].id].prefer || {}).gun || 1;
      formation = weighted(rng, pick.forms.map((f) => [f, (forms[f] >= 2 && strict ? 0 : forms[f] ? 0.15 : 1) * (FORMATIONS[f].qb === "gun" ? gun : 1)]));
    }
    take(i, pick.play, formation);
  }
  return calls;
}

function playsScore(calls, ctx) {
  let score = 0, sigs = 0, own = 0, reused = 0, worth = 0, clear = 0;
  const forms = new Set(), types = new Set();
  for (let i = 0; i < 5; i++) {
    const p = calls[i].play;
    if (p.signature) sigs++;
    if (p.own) own++;
    if (ctx.reuse.has(p.concept)) reused++;
    forms.add(calls[i].formation);
    types.add(p.type);
    worth += p.worth / 5;
    clear += p.clear / 5;
    score += Math.min(ctx.base[p.concept] || 1, 10) * 0.5 + Math.min(preference(p, ctx.sits[i]), 3) * 0.5;
  }
  if (!sigs) score -= 6;
  if (sigs > 1) score -= 2;
  if (own < 2) score -= 5 * (2 - own);
  if (reused < ctx.reuseNeed) score -= 6 * (ctx.reuseNeed - reused);
  score += forms.size * 0.5 + types.size * 0.8;
  const off = (worth - ctx.worthAim) * 22;
  score -= off * off;
  if (clear < ctx.clearAim) score -= (ctx.clearAim - clear) * 30;
  return score;
}

// Never expected: any five plays the neighbors don't call.
function anyPlays(ctx, pool, barred) {
  const free = pool.filter((p) => !p.rare && !barred.has(p.concept));
  if (free.length < 5) return null;
  return ctx.sits.map((sit) => {
    const k = Math.max(0, free.findIndex((p) => playFits(p, sit)));
    const [p] = free.splice(k, 1);
    return { play: p, concept: p.concept, formation: p.formations[0] };
  });
}

function pickKill(rng, bookId, concept, formation, sit, used) {
  const all = dailyKills(bookId, concept, formation);
  const fitting = all.filter((k) => {
    const p = dailyPlay(bookId, k);
    return !p || playFits(p, sit);
  });
  return weighted(rng, (fitting.length ? fitting : all).map((k) => [k, used.includes(k) ? 0.25 : 1]));
}

// The days of an epoch a rare play is due: two, about eight days apart.
function rareDue(bookId, epoch) {
  const rng = createRng(`daily-plan:${epoch}:${bookId}:rare`);
  const first = rng.int(1, 2);
  return [first, first + 8];
}

// `ahead`: the next epoch's first days, `gap` days from this one.
function planPlays(bookId, dayNo, sits, past, ahead, gap, wantRare) {
  const rng = createRng(`daily-plan:${dayNo}:${bookId}:plays`);
  const pool = dailyPlays(bookId);
  const regular = pool.filter((p) => !p.rare);
  const prev = past[past.length - 1] || null;
  const next = gap === 1 ? ahead[0] : null;
  const barred = new Set([...(prev || []), ...(next || [])].map((c) => c.concept));
  const open = regular.filter((p) => !barred.has(p.concept));
  const base = {};
  const prevGroups = new Set((prev || []).flatMap((c) => c.play.groups));
  for (const p of open) {
    const age = past.length ? Math.min(since(past, p.concept, hasPlay), past.length + 2) : 3;
    let w = p.weight * (PLAY_AGE[Math.min(age, PLAY_AGE.length - 1)] || 1);
    if (p.groups.some((g) => prevGroups.has(g))) w *= 0.7;
    base[p.concept] = w;
  }

  // Leave a few plays unplanned over three days running, for reserves: the
  // day between two others has them only as far as those two overlap.
  const other = next ? ahead[1] : gap === 2 ? ahead[0] : past[past.length - 2];
  const reuse = new Set((other || []).filter((c) => !c.play.rare).map((c) => c.concept));
  const reuseNeed = other ? Math.max(0, Math.min(reuse.size, 15 + RESERVES_KEPT - regular.length)) : 0;

  let rare = null;
  let rareSlot = -1;
  const rarePlay = wantRare && pool.find((p) => p.rare);
  if (rarePlay && !barred.has(rarePlay.concept)) {
    const slots = [1, 2, 3].filter((i) => playFits(rarePlay, sits[i]) && !sits[i].stopClock);
    if (slots.length) {
      rare = rarePlay;
      rareSlot = weighted(rng, slots.map((i) => [i, 0.2 + sits[i].runCredibility]));
    }
  }

  const recentOpeners = new Set([...past.slice(-4), ...ahead.slice(0, Math.max(0, 5 - gap))].map((d) => d[0].concept));
  const nearOpeners = [prev, next].filter(Boolean).map((d) => d[0]);
  const openerSoft = (p) => (recentOpeners.has(p.concept) ? 0.02 : 1) * (nearOpeners.some((o) => o.play.type === p.type) ? 0.25 : 1) * (p.clear < 0.45 ? 0.4 : 1);
  const fits = sits.map((sit, i) => {
    const list = [];
    for (const p of open) {
      if (!playFits(p, sit) || (i === 0 && p.type === "screen")) continue;
      const forms = i === 0 ? p.formations.filter((f) => !nearOpeners.some((o) => o.formation === f)) : p.formations;
      if (!forms.length) continue;
      list.push({ play: p, forms, caps: p.groups.map((g) => groupCap(bookId, g)), reuse: reuse.has(p.concept), w: base[p.concept] * preference(p, sit) * (i === 0 ? openerSoft(p) : 1) });
    }
    return list;
  });
  const ctx = {
    sits, fits, base, rare, rareSlot, reuse, reuseNeed,
    // One signature a day where the book has only two to alternate.
    maxSigs: count(regular, (p) => p.signature) > 2 ? 2 : 1,
    worthAim: Math.min(ANSWER_AIM[bookId], regular.reduce((a, p) => a + p.worth * p.weight, 0) / regular.reduce((a, p) => a + p.weight, 0)),
    clearAim: regular.reduce((a, p) => a + p.clear, 0) / regular.length - 0.03,
  };
  let best = null;
  let bestScore = -Infinity;
  for (const strict of [true, false]) {
    for (let k = 0, found = 0; k < 60 && found < 4; k++) {
      const calls = tryPlays(rng, ctx, strict);
      if (!calls) continue;
      found++;
      const score = playsScore(calls, ctx) + (recentOpeners.has(calls[0].concept) ? -8 : 0) + (nearOpeners.some((o) => o.play.type === calls[0].play.type) ? -1.5 : 0);
      if (score > bestScore) [best, bestScore] = [calls, score];
    }
    if (best) break;
  }
  if (!best) best = anyPlays(ctx, pool, barred);
  if (!best) throw new Error("no plays");
  const kills = [];
  const flip = rng.chance(0.5) ? 1 : -1;
  const odd = rng.int(0, 4);
  return best.map((c, i) => {
    const kill = pickKill(rng, bookId, c.concept, c.formation, sits[i], kills);
    kills.push(kill);
    // Three one way and two the other.
    const dir = (i - odd + 5) % 5 % 2 === 0 ? flip : -flip;
    return { ...c, kill, dir };
  });
}

// ------------------------------------------------------------ epochs

const cache = new Map();
function remember(key, make) {
  if (cache.has(key)) return cache.get(key);
  const v = make();
  if (cache.size > 400) cache.delete(cache.keys().next().value);
  cache.set(key, v);
  return v;
}

// Each epoch is planned only as far as asked for.
function situationsTo(epoch, n) {
  const days = remember(`s:${epoch}`, () => []);
  for (let i = days.length; i < n; i++) {
    const gap = PLAN_EPOCH - i;
    days.push(planSituations(epoch * PLAN_EPOCH + i, days.slice(-8), gap <= 2 ? situationsTo(epoch + 1, 1) : [], gap));
  }
  return days;
}

function playsTo(bookId, epoch, n) {
  const run = remember(`${bookId}:${epoch}`, () => ({ days: [], owed: false, due: rareDue(bookId, epoch) }));
  for (let i = run.days.length; i < n; i++) {
    if (run.due.includes(i)) run.owed = true;
    const gap = PLAN_EPOCH - i;
    const ahead = gap <= 4 ? playsTo(bookId, epoch + 1, Math.max(2, 5 - gap)) : [];
    const day = planPlays(bookId, epoch * PLAN_EPOCH + i, situationsTo(epoch, i + 1)[i], run.days.slice(-8), ahead, gap, run.owed && gap > 1);
    if (day.some((c) => c.play.rare)) run.owed = false;
    run.days.push(day);
  }
  return run.days;
}

// ------------------------------------------------------------ the plan

function dealReserves(bookId, dayNo, sits, today, prev, next) {
  const rng = createRng(`daily-plan:${dayNo}:${bookId}:reserves`);
  const used = new Set([...today, ...prev, ...next].map((c) => c.concept));
  let free = dailyPlays(bookId).filter((p) => !p.rare && !used.has(p.concept));
  const out = sits.map(() => []);
  const screenToday = today.some((c) => c.play.type === "screen");
  const order = [0, 1, 2, 3, 4].sort((a, b) => (today[b].play.rare - today[a].play.rare) || today[a].play.clear - today[b].play.clear);
  for (let round = 0; round < 2 && free.length; round++) {
    for (const i of order) {
      const entries = free.filter((p) => playFits(p, sits[i]) && !(p.type === "screen" && (i === 0 || screenToday)))
        .map((p) => [p, p.clear * p.clear * preference(p, sits[i])]);
      const p = weighted(rng, entries);
      if (!p) continue;
      free = free.filter((q) => q !== p);
      const formation = rng.pick(p.formations);
      out[i].push({ concept: p.concept, formation, kill: pickKill(rng, bookId, p.concept, formation, sits[i], []) });
    }
  }
  return out;
}

// The reserves slot `i` may fall back on, in order: its own, then (unless
// `ownOnly`) those dealt to other slots that fit here too. Reserves are
// never planned for any slot, so the caller need only skip the ones an
// earlier snap took. A replacement keeps to its own: two can be drawn at
// once, and this way they can't take the same one.
export function slotReserves(plan, i, ownOnly = false) {
  const slot = plan.slots[i];
  if (ownOnly) return slot.reserves;
  const sit = { ...slot.situation, id: slot.moment.id };
  const screen = plan.slots.some((s) => dailyPlay(plan.book, s.concept).type === "screen");
  const out = slot.reserves.slice();
  for (let k = 1; k < plan.slots.length; k++) {
    for (const r of plan.slots[(i + k) % plan.slots.length].reserves) {
      const p = dailyPlay(plan.book, r.concept);
      if (playFits(p, sit) && !(p.type === "screen" && (i === 0 || screen))) out.push(r);
    }
  }
  return out;
}

// The five slots of a day's Daily for one book, or null where the original
// draw applies. Each slot: { moment, situation, concept, formation, dir,
// kill, reserves: [{ concept, formation, kill }] }.
export function dailyPlan(dateKey, bookId) {
  if (!hasDailyPlan(dateKey, bookId)) return null;
  // A Daily can't fail to build: without a plan, game.js draws as it used to.
  try {
    return planFor(dateKey, bookId);
  } catch {
    return null;
  }
}

function planFor(dateKey, bookId) {
  const dayNo = dayIndex(dateKey) - START;
  const epoch = Math.floor(dayNo / PLAN_EPOCH);
  const i = dayNo - epoch * PLAN_EPOCH;
  const days = playsTo(bookId, epoch, Math.min(PLAN_EPOCH, i + 2));
  const sits = situationsTo(epoch, i + 1)[i];
  const prev = i > 0 ? days[i - 1] : epoch > 0 ? playsTo(bookId, epoch - 1, PLAN_EPOCH)[PLAN_EPOCH - 1] : [];
  const next = i < PLAN_EPOCH - 1 ? days[i + 1] : playsTo(bookId, epoch + 1, 1)[0];
  const reserves = dealReserves(bookId, dayNo, sits, days[i], prev, next);
  return {
    date: dateKey,
    book: bookId,
    slots: sits.map(({ id, ...situation }, k) => {
      const c = days[i][k];
      if (c.play.rare) situation.runCredibility = RARE_RUN_CREDIBILITY;
      return { moment: { id, label: momentLabelFor(id, situation.score) }, situation, concept: c.concept, formation: c.formation, dir: c.dir, kill: c.kill, reserves: reserves[k] };
    }),
  };
}
