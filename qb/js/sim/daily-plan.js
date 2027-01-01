import { createRng } from "./rng.js";
import { HASH_LEFT, HASH_RIGHT, CENTER_X } from "./field.js";
import { FORMATIONS } from "./offense.js";
import { isValidNflScore } from "./scores.js";
import { MOMENTS, MOMENT_IDS, SLOT_WINDOWS } from "./daily-moments.js";
import { dailyPlays, dailyPlay, playFits, groupCap, dailyKills, dailyFormations, RARE_RUN_CREDIBILITY } from "./daily-plays.js";

// The plan of a Daily: five moments of one game, the same for every book,
// and for each book the play called in each. It needs only the date and the
// book, no answer keys; game.js then draws each snap from it.
//
// Days are planned in fixed epochs, so any date costs the same. An epoch's
// first day is planned on its own and each later day after the one before.
// The last days of an epoch look ahead to the opening days of the next,
// which depend on nothing earlier, so the rules hold across the seam.

export const DAILY_PLAN_FROM = "2026-12-27";
export const PLAN_EPOCH = 32;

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
      if (m < lo || m > hi || sum < 20 || sum > 50 || Math.min(us.total, them.total) < 6) continue;
      const off = (sum - 36) / 9;
      // A go-ahead drive often starts level.
      const even = id === "goAhead" && m === 0 ? 8 : 1;
      out.push([[us, them], (even * us.w * them.w) / (1 + off * off)]);
    }
  }
  return (FINALES[id] = out);
}

// The most points one team adds in `secs` seconds of game clock: a
// touchdown, a touchdown and a field goal after ten minutes, two touchdowns
// after twenty.
export const pointsRoom = (secs) => (secs < 600 ? 7 : secs < 1200 ? 10 : 14);
// The most the margin moves between two snaps, and both teams add together.
export const SWING_ROOM = 10;
export const BOTH_ROOM = 17;

// On a comeback day the deficit builds from the first quarter on.
const COMEBACK_FLOOR = [-7, -10, -13, -14];
function marginFor(ids, i) {
  const [lo, hi] = MOMENTS[ids[i]].margin;
  if (ids[4] !== "comeback" || i === 4 || (lo === 0 && hi === 0)) return [lo, hi];
  return [Math.min(lo, COMEBACK_FLOOR[i]), i === 3 ? -3 : hi];
}

// One game's score at each of the five times, ending in the finale's margin.
// `level` allows no scoring before the first.
function scoreline(rng, ids, times, level = false) {
  const finale = ids[4];
  const spans = times.map((t, i) => t - (i ? times[i - 1] : 0));
  const room = spans.map(pointsRoom);
  const bounds = [0, 1, 2, 3].map((i) => marginFor(ids, i));
  const comeback = finale === "comeback";
  let best = null;
  let bestMiss = Infinity;
  let found = 0;
  for (let attempt = 0; attempt < 400 && found < 3; attempt++) {
    const teams = weighted(rng, finaleScores(finale));
    const added = spans.map(() => [0, 0]);
    let miss = 0;
    // Each scoring play goes to a stretch of the game that has room for it,
    // longer stretches likelier. A comeback has them score early.
    const order = rng.chance(0.5) ? [0, 1] : [1, 0];
    for (const k of order) {
      for (const pts of teams[k].plays) {
        const entries = [];
        for (let i = 0; i < 5; i++) {
          const a = added[i];
          if (a[k] + pts > room[i] || (i && a[0] + a[1] + pts > BOTH_ROOM)) continue;
          let w = i ? spans[i] : level ? 0 : Math.max(0, spans[i] - 120);
          if (comeback) w *= k ? [1, 1.2, 1.5, 1.5, 2.5][i] : [1, 1, 1, 0.7, 0.3][i];
          if (a[k]) w *= 0.5;
          entries.push([i, w]);
        }
        const i = weighted(rng, entries);
        if (i === null) {
          miss += 20;
          added[3][k] += pts;
        } else added[i][k] += pts;
      }
    }
    const line = [];
    let us = 0, them = 0;
    for (let i = 0; i < 5; i++) {
      us += added[i][0];
      them += added[i][1];
      line.push([us, them]);
      const swing = Math.abs(added[i][0] - added[i][1]);
      if (i && swing > SWING_ROOM) miss += 20;
      if (i < 4) {
        const [lo, hi] = bounds[i];
        const m = us - them;
        miss += m < lo ? lo - m : m > hi ? m - hi : 0;
      }
    }
    let cost = miss ? miss + 1 : 0;
    if (!miss) {
      found++;
      // Among the sound ones, prefer gentler swings.
      cost = 0.1 * count(added.slice(1), ([x, y]) => Math.abs(x - y) > 7);
    }
    if (cost < bestMiss) [best, bestMiss] = [line, cost];
    if (!cost) break;
  }
  return best;
}

// ------------------------------------------------------------ situations

const MOMENT_AGE = [0, 0, 0.7, 1.2, 2, 3.2, 5, 8];
const hasMoment = (day, id) => day.some((s) => s.id === id);
const BY_SLOT = [0, 1, 2, 3, 4].map((i) => MOMENT_IDS.filter((id) => MOMENTS[id].slots.includes(i)));
const FINALE_AGE = [0, 0, 1, 1.3, 1.7, 2.2, 3, 4];
// What a day's answers aim to be worth (read-ladder.js readWorth), measured
// with the tables in daily-plays.js and daily-moments.js.
export const PLAN_FIT = {
  // <fit>
  worthAim: 0.46, // over the day's five moments
  // Each book's answers, a little over what they were worth before the wider
  // pools where the pool can't reach that without leaning on screens.
  answerAim: { shanahan: 0.42, mcvay: 0.4, mccarthy: 0.37, reid: 0.34, johnson: 0.43 },
  dear: [0.85, 0.7], // plays worth this much come less often
  cheap: 0.45, // and dropbacks and play action under this more often
  weak: 0.45, // a play clear less often than this seldom opens a day
  // </fit>
};
// The least game clock between two snaps, in seconds.
const APART = 240;

function clockText(t) {
  const q = Math.min(3, Math.floor(t / 900));
  const left = (q + 1) * 900 - t;
  return { quarter: `Q${q + 1}`, clock: `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}` };
}

function tryDay(rng, weights, barred, avoid, loose, mostLong) {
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
      const need = (thirds + later === 0 && i >= 2 && down === 3 ? 6 : 1) * (i === 0 && down === 3 ? 0.12 : i === 0 && down === 2 ? 1.15 : 1);
      // A few random spots; the whole range only when those are all taken.
      const free = (s) => (loose || !(longs >= mostLong && isLong(s))) && !avoid.some((o) => nearIdentical(s, o)) && (loose || !day.some((o) => nearIdentical(s, o)));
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
  for (const n of downs) score += n === 0 ? -10 : n >= 4 ? -6 : n === 3 ? -1.5 : 0;
  if (downs[2] === 2) score += 1;
  // A short-yardage snap and an early down in the open field most days, so
  // every kind of play (the rare ones too) has somewhere to go.
  const later = day.slice(1, 4).filter((s) => s.los >= 20 && s.los <= 70 && !MOMENTS[s.id].stopClock);
  if (later.some((s) => (s.down === 3 && s.togo <= 3) || (s.down === 2 && s.togo <= 5))) score += 1.5;
  if (later.some((s) => s.down < 3 && s.togo <= 10)) score += 1.5;
  const zones = new Set(day.map((s) => zoneOf(s.los))).size;
  score += zones * 1.2;
  if (day.some((s) => s.down === 3 && s.togo >= 8)) score += 0.5;
  if (count(day, isLong) > 1) score -= 2;
  if (day[0].down === 1) score -= 0.3;
  const off = (worth - PLAN_FIT.worthAim) * 30;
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
    // The four finales take turns anyway; a flatter curve lets `often` count.
    const ages = MOMENTS[id].slots[0] === 4 ? FINALE_AGE : MOMENT_AGE;
    weights[id] = ages[Math.min(age, ages.length - 1)] || 1;
    // Moments with one slot of their own need a push to come up as often.
    if (MOMENTS[id].slots.length === 1 && MOMENTS[id].slots[0] !== 4) weights[id] *= 2.2;
    weights[id] *= MOMENTS[id].often ?? 1;
    // Two days before the next epoch, lean a little toward its first day's
    // moments, so the day between has room.
    if (gap === 2 && hasMoment(ahead[0], id)) weights[id] *= id === ahead[0][0].id ? 8 : 2.5;
    // The day before the seam has fewer plays to choose from.
    if (gap === 1 && (MOMENTS[id].only === "shot" || id === "backedUp")) weights[id] *= 0.005;
    if (gap === 1 && id === "aheadOfChains") weights[id] *= 0.1;
  }
  let best = null;
  let bestScore = -Infinity;
  for (const loose of [false, true]) {
    for (let k = 0, found = 0; k < (loose ? 2000 : 80) && found < (gap <= 2 ? 8 : 4); k++) {
      // The day before a seam has fewer plays to choose from.
      const day = tryDay(rng, weights, barred, avoid, loose, gap === 1 ? 1 : 2);
      if (!day) continue;
      found++;
      const score = dayScore(day, weights) + rng.next() * 2 + (gap === 2 ? count(day, (s) => hasMoment(ahead[0], s.id)) + (day[0].id === ahead[0][0].id ? 4 : 0) : 0)
        - (gap === 1 ? 8 * count(day, (s) => MOMENTS[s.id].only === "shot" || s.id === "backedUp") + (day[0].down === 1 ? 0 : 2) : 0);
      if (score > bestScore) [best, bestScore] = [day, score];
    }
    if (best) break;
  }
  // Never expected. Last, any moments in any slots; failing even that, the
  // day keeps the original draw (dailyPlan).
  const stray = !best;
  if (stray) best = anyDay(rng, barred, avoid);
  if (!best) throw new Error("no situations");
  const windows = best.map((s, i) => (!stray && MOMENTS[s.id].at) || SLOT_WINDOWS[i]);
  const times = [];
  for (let i = 0; i < 5; i++) {
    const [lo, hi] = windows[i];
    const from = i ? Math.max(lo, times[i - 1] + APART) : lo;
    const to = i < 4 ? Math.min(hi, windows[i + 1][1] - APART) : hi;
    times.push(rng.int(Math.min(from, hi), Math.max(Math.min(from, hi), to)));
  }
  const ids = best.map((s) => s.id);
  let line = scoreline(rng, ids, times);
  // Rarely both teams score before an opening drive. That line alone is
  // drawn again, from a stream of its own so nothing else in the plan moves.
  if (ids[0] === "openingDrive" && line[0][0] + line[0][1] > 0) line = scoreline(createRng(`daily-plan:${dayNo}:level`), ids, times, true);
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

const PLAY_AGE = [0, 0, 0.6, 1.1, 1.8, 3, 5, 8];
const hasPlay = (day, concept) => day.some((c) => c.concept === concept);
const RESERVES_KEPT = 1.5;
// A play comes at most three times in any seven days, which also ends an
// every-other-day run after three.
const WEEK_CAP = 3;
// Different plays a week should show, with one to spare over the least.
const WEEK_FLOOR = 15;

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
  if (p.type === "screen") w *= 2.5;
  if (p.type === "rpo") w *= 3;
  if (p.type === "quick") w *= 1.5;
  // Dearer answers come less often.
  if (M.only !== "shot" && !p.signature) w *= p.worth >= PLAN_FIT.dear[0] ? 0.65 : p.worth >= PLAN_FIT.dear[1] ? 0.8 : p.worth < PLAN_FIT.cheap && !short ? 1.3 : 1;
  return w;
}

function tryPlays(rng, ctx, strict) {
  const { sits, fits, rare, rareSlot, reuseNeed, reuseMost, maxSigs } = ctx;
  const calls = [null, null, null, null, null];
  const taken = [];
  const groups = {};
  const forms = {};
  const types = {};
  let sigs = 0, own = 0, reused = 0, worth = 0;
  const take = (i, p, formation) => {
    calls[i] = { play: p, concept: p.concept, formation };
    taken.push(p);
    for (const g of p.groups) groups[g] = (groups[g] || 0) + 1;
    forms[formation] = (forms[formation] || 0) + 1;
    types[p.type] = (types[p.type] || 0) + 1;
    worth += p.worth;
    if (p.signature) sigs++;
    if (p.own) own++;
    if (ctx.reuse.has(p.concept)) reused++;
  };
  if (rare) take(rareSlot, rare, rare.formations[0]);
  const order = [1, 2, 3, 4].filter((i) => !calls[i]).map((i) => [i, fits[i].length + rng.next() * 3]).sort((a, b) => a[1] - b[1]).map((e) => e[0]);
  // The opener and the finale are filled first, either way round, so both
  // get their share of the signatures.
  order.splice(order.indexOf(4), 1);
  order.unshift(...(rng.chance(0.7) ? [0, 4] : [4, 0]));
  const entries = [];
  for (const i of order) {
    const left = 5 - taken.length;
    const sigW = !sigs ? (left <= 3 ? 16 : i === 4 ? ctx.finaleSig : 3) : 0.5;
    const ownW = own + left <= 3 ? 20 : own < 2 ? (left <= 4 ? 5 : 3) : own >= 3 ? 0.6 : 1;
    // What the calls still to come may be worth on average.
    const budget = (ctx.worthAim * 5 - worth) / left;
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
        if (!room || (p.signature && sigs >= maxSigs) || e.rested || (e.reuse && reused >= reuseMost)) continue;
        let capped = false;
        for (let g = 0; g < p.groups.length; g++) if ((groups[p.groups[g]] || 0) >= e.caps[g]) capped = true;
        if (capped) continue;
      } else if ((p.type === "screen" && types.screen) || (e.rested && ctx.resting)) continue;
      let w = e.w;
      if (p.signature) w *= sigW;
      if (p.own) w *= ownW;
      if (e.reuse) w *= reuseW;
      if (!fresh) w *= 0.6;
      const over = p.worth - budget;
      if (!p.signature || sigs) w *= over > 0.3 ? 0.5 : over > 0.1 ? 0.65 : over < -0.3 ? 0.8 : 1.2;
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
    score += Math.min(ctx.base[p.concept] || 1, 8) * 0.5 + Math.min(preference(p, ctx.sits[i]), 3) * 0.5;
  }
  if (!sigs) score -= 10;
  if (sigs > 1) score -= 2;
  if (own < 2) score -= 12 * (2 - own);
  if (reused < ctx.reuseNeed) score -= 6 * (ctx.reuseNeed - reused);
  if (reused > 2 && !ctx.seam) score -= 3 * (reused - 2);
  score += forms.size * 0.5 + types.size * 0.8;
  const off = (worth - ctx.worthAim) * 28;
  score -= off * off;
  if (clear < ctx.clearAim) score -= (ctx.clearAim - clear) * 30;
  return score;
}

// Never expected: any five plays the neighbors don't call, the pickiest
// slots filled first.
function anyPlays(ctx, pool, barred, nearOpeners) {
  const free = pool.filter((p) => !p.rare && !barred.has(p.concept));
  if (free.length < 5) return null;
  const formOf = (p, i) => dailyFormations(p, ctx.sits[i]).find((f) => i || !nearOpeners.some((o) => o.formation === f));
  const fits = (p, i) => playFits(p, ctx.sits[i]) && !(i === 0 && p.type === "screen") && !!formOf(p, i);
  const order = [0, 1, 2, 3, 4].map((i) => [i, count(free, (p) => fits(p, i))]).sort((a, b) => a[1] - b[1]);
  const calls = [];
  for (const [i] of order) {
    const k = Math.max(0, free.findIndex((p) => fits(p, i)));
    const [p] = free.splice(k, 1);
    calls[i] = { play: p, concept: p.concept, formation: formOf(p, i) || p.formations[0] };
  }
  return calls;
}

function pickKill(rng, bookId, concept, formation, sit, used) {
  return weighted(rng, dailyKills(bookId, concept, formation, sit).map((k) => [k, used.includes(k) ? 0.25 : 1]));
}

// The days of an epoch a rare play is due: four, about eight days apart.
function rareDue(bookId, epoch) {
  const rng = createRng(`daily-plan:${epoch}:${bookId}:rare`);
  const first = rng.int(1, 2);
  return [first, first + 8, first + 16, first + 24];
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
  const spare = other ? Math.max(0, Math.min(2, 15 + RESERVES_KEPT - regular.length)) : 0;
  // Before a seam the day between needs more left over.
  const reuseNeed = Math.min(reuse.size, gap <= 2 ? Math.min(3, Math.ceil(spare) + 1) : Math.floor(spare) + (spare % 1 && rng.chance(spare % 1) ? 1 : 0));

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

  // Plays that a call today would put over the week's cap, counting the
  // next epoch's days ahead as well. An epoch's first six days seldom take
  // a play a third time, which leaves room for the days before the seam.
  const rested = new Set();
  const around = (d) => (d < 0 ? past[past.length + d] : ahead[d - gap]);
  for (const p of open) {
    const on = [];
    for (let d = -6; d <= 6; d++) on.push(d !== 0 && around(d) && hasPlay(around(d), p.concept) ? 1 : 0);
    for (let from = 0; from <= 6; from++) {
      let n = 0;
      for (let k = from; k < from + 7; k++) n += on[k];
      if (n >= WEEK_CAP) rested.add(p.concept);
    }
    if (past.length < 6 && on.reduce((a, b) => a + b, 0) >= WEEK_CAP - 1) base[p.concept] *= 0.05;
  }
  // Late in a week that is still narrow, plays it hasn't shown go first.
  const weeks = [];
  for (let from = -6; from <= 0; from++) {
    const days = [];
    for (let d = from; d < from + 7; d++) if (d && around(d)) days.push(around(d));
    if (days.length < 4 || (from && days.length < 6)) continue;
    const seen = new Set(days.flat().map((c) => c.concept));
    weeks.push({ seen, short: WEEK_FLOOR - seen.size - (6 - days.length) * 2 });
  }
  for (const p of open) {
    const short = Math.max(0, ...weeks.map((w) => (w.seen.has(p.concept) ? 0 : w.short)));
    if (short > 0) base[p.concept] *= short >= 2 ? 15 : 5;
  }

  const recentOpeners = new Set([...past.slice(-4), ...ahead.slice(0, Math.max(0, 5 - gap))].map((d) => d[0].concept));
  const nearOpeners = [prev, next].filter(Boolean).map((d) => d[0]);
  const openerSoft = (p) => (recentOpeners.has(p.concept) ? 0.01 : 1) * (nearOpeners.some((o) => o.play.type === p.type) ? 0.25 : 1) * (p.clear < PLAN_FIT.weak ? 0.4 : 1);
  const fits = sits.map((sit, i) => {
    const list = [];
    for (const p of open) {
      if (!playFits(p, sit) || (i === 0 && p.type === "screen")) continue;
      const forms = i === 0 ? dailyFormations(p, sit).filter((f) => !nearOpeners.some((o) => o.formation === f)) : dailyFormations(p, sit);
      if (!forms.length) continue;
      list.push({ play: p, forms, caps: p.groups.map((g) => groupCap(bookId, g)), reuse: reuse.has(p.concept), rested: rested.has(p.concept), w: base[p.concept] * preference(p, sit) * (i === 0 ? openerSoft(p) : 1) });
    }
    return list;
  });
  const ctx = {
    sits, fits, base, rare, rareSlot, reuse, reuseNeed, seam: gap <= 2,
    reuseMost: gap <= 2 || rng.chance(0.2) ? 3 : 2,
    // One signature a day where the book has only two to alternate.
    maxSigs: count(regular, (p) => p.signature) > 2 ? 2 : 1,
    finaleSig: bookId === "mccarthy" ? 1 : bookId === "johnson" ? 8 : 2,
    worthAim: PLAN_FIT.answerAim[bookId],
    clearAim: regular.reduce((a, p) => a + p.clear, 0) / regular.length - 0.03,
  };
  let best = null;
  let bestScore = -Infinity;
  // Strict; then without the cap on plays back from two days ago; then
  // loose, keeping the week's cap as long as it can.
  for (const [strict, most, resting] of [[true, ctx.reuseMost, true], [true, 5, true], [false, 5, true], [false, 5, false]]) {
    ctx.reuseMost = most;
    ctx.resting = resting;
    for (let k = 0, found = 0; k < 60 && found < 6; k++) {
      const calls = tryPlays(rng, ctx, strict);
      if (!calls) continue;
      found++;
      const score = playsScore(calls, ctx) + (recentOpeners.has(calls[0].concept) ? -20 : 0) + (nearOpeners.some((o) => o.play.type === calls[0].play.type) ? -1.5 : 0);
      if (score > bestScore) [best, bestScore] = [calls, score];
    }
    if (best) break;
  }
  if (!best) best = anyPlays(ctx, pool, barred, nearOpeners);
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
    const ahead = gap <= 6 ? playsTo(bookId, epoch + 1, Math.max(2, 7 - gap)) : [];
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
      const formation = rng.pick(dailyFormations(p, sits[i]));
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
      if (!playFits(p, sit) || (p.type === "screen" && (i === 0 || screen))) continue;
      // Refit it to this slot where its set or its kill doesn't suit here.
      const forms = dailyFormations(p, sit);
      const formation = forms.includes(r.formation) ? r.formation : forms[0];
      const kills = dailyKills(plan.book, r.concept, formation, sit);
      const kill = kills.includes(r.kill) ? r.kill : kills[0];
      out.push(formation === r.formation && kill === r.kill ? r : { concept: r.concept, formation, kill });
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
      return { moment: { id, label: MOMENTS[id].label }, situation, concept: c.concept, formation: c.formation, dir: c.dir, kill: c.kill, reserves: reserves[k] };
    }),
  };
}
