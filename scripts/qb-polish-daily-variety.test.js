// The Daily changes from one day to the next (qb/js/sim/daily-plan.js): a
// year of plans for every book, the shipped first snaps against the plan,
// and a real draw with its replacement.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { dailyPlan, hasDailyPlan, nearIdentical, slotReserves, pointsRoom, SWING_ROOM, BOTH_ROOM, DAILY_PLAN_FROM, PLAN_EPOCH } from "../qb/js/sim/daily-plan.js";
import { dailyPlays, dailyPlay, playFits, dailyKills, dailyPackage, dailyCoverages } from "../qb/js/sim/daily-plays.js";
import { dailyTip, dailyTipChoices, RARE_TIPS } from "../qb/js/sim/daily-tips.js";
import { COVERAGES, FAMILY_NAMES, isMan, beatsSituation } from "../qb/js/sim/defense.js";
import { CONCEPT_VALUE } from "../qb/js/sim/concept-beats.js";
import { MOMENTS, MOMENT_IDS } from "../qb/js/sim/daily-moments.js";
import { DAILY_DRAW, createGame, addDailySnap, replaceSnap, replayScenario, snapSetup, tendencies, rollWeather, buildScenario, startSnap } from "../qb/js/sim/game.js";
import { createRng } from "../qb/js/sim/rng.js";
import { PLAYBOOKS, PLAYBOOK_ORDER } from "../qb/js/sim/playbooks.js";
import { CONCEPTS, FORMATIONS, fitPlayName } from "../qb/js/sim/offense.js";
import { isValidNflScore, elapsedMinutes } from "../qb/js/sim/scores.js";
import { keyHasAnswer } from "../qb/js/sim/key-answer.js";
import { KNOBS } from "../qb/js/sim/knobs.js";
import { unpack } from "../qb/js/app/first-snaps.js";
import { wristbandRows } from "../qb/js/app/snap-flow.js";
import { keyOptions } from "../qb/fp/js/options.js";
import { shippedDates } from "./qb-sim/build-first-snaps.mjs";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const DAYS = 365;
const dateAt = (i, from = DAILY_PLAN_FROM) => new Date(Date.parse(`${from}T00:00:00Z`) + i * 864e5).toISOString().slice(0, 10);
// Asked for out of order, before the year is planned in sequence.
const EARLY = [PLAN_EPOCH * 10, PLAN_EPOCH * 10 - 1, PLAN_EPOCH * 3, 200, 0].flatMap((i) => ["reid", "mccarthy"].map((book) => ({ i, book, plan: dailyPlan(dateAt(i), book) })));
const plans = Object.fromEntries(PLAYBOOK_ORDER.map((b) => [b, Array.from({ length: DAYS + 1 }, (_, i) => dailyPlan(dateAt(i), b))]));
const concepts = (plan) => plan.slots.map((s) => s.concept);
const moments = (plan) => plan.slots.map((s) => s.moment.id);
const SHARED = ["down", "togo", "los", "ballX", "quarter", "clock", "score", "us", "them"];

function assertApart(a, b, where) {
  for (const x of a.slots) {
    for (const y of b.slots) {
      assert.notEqual(x.concept, y.concept, `${where}: ${x.concept} on consecutive days`);
      assert.notEqual(x.moment.id, y.moment.id, `${where}: ${x.moment.id} on consecutive days`);
      assert.ok(!nearIdentical(x.situation, y.situation), `${where}: near-identical situations on consecutive days`);
    }
  }
  assert.notEqual(a.slots[0].formation, b.slots[0].formation, `${where}: the same opening formation on consecutive days`);
}

test("near-identical situations: same down, distance within 2, spot within 8", () => {
  const s = { down: 3, togo: 5, los: 40 };
  assert.ok(nearIdentical(s, { down: 3, togo: 7, los: 48 }));
  assert.ok(!nearIdentical(s, { down: 2, togo: 5, los: 40 }));
  assert.ok(!nearIdentical(s, { down: 3, togo: 8, los: 40 }));
  assert.ok(!nearIdentical(s, { down: 3, togo: 5, los: 49 }));
});

test("the pools and moments are well formed", () => {
  assert.equal(DAILY_DRAW, 2);
  assert.ok(MOMENT_IDS.length >= 14 && MOMENT_IDS.length <= 16);
  assert.ok(MOMENT_IDS.filter((id) => MOMENTS[id].slots.includes(0)).length >= 4, "four openers");
  assert.ok(MOMENT_IDS.filter((id) => MOMENTS[id].slots.includes(4)).length >= 4, "four finales");
  for (const id of MOMENT_IDS) {
    assert.match(id, /^[a-z][A-Za-z]*$/);
    assert.match(MOMENTS[id].label, /^[A-Z][a-z -]*$/);
    assert.ok(MOMENTS[id].label.length <= 24, MOMENTS[id].label);
    // The Daily doesn't grade the clock.
    for (const tip of MOMENTS[id].tips || []) assert.doesNotMatch(tip, /clock|sideline|out of bounds|ends it/i);
  }
  for (const book of PLAYBOOK_ORDER) {
    const pool = dailyPlays(book);
    assert.ok(pool.length >= 16, book);
    assert.equal(new Set(pool.map((p) => p.concept)).size, pool.length);
    for (const p of pool) {
      assert.ok(CONCEPTS[p.concept] && CONCEPTS[p.concept].family !== "run", p.concept);
      const own = PLAYBOOKS[book].plays.find((q) => q.concept === p.concept);
      assert.equal(p.own, !!own, `${book} ${p.concept}`);
      if (own) assert.equal(p.name, own.name);
      assert.ok(Number.isFinite(p.worth), `${book} ${p.concept} has a worth`);
      for (const f of p.formations) {
        assert.ok(FORMATIONS[f], f);
        const kills = dailyKills(book, p.concept, f);
        assert.ok(kills.length, `${book} ${p.concept} has a kill from ${f}`);
        for (const k of kills) assert.ok(k !== p.concept && PLAYBOOKS[book].plays.some((q) => q.concept === k), `${book}: kill ${k} is the book's own`);
      }
    }
  }
});

test("only dates from the start, with a known book, take the planned draw", () => {
  assert.ok(hasDailyPlan(DAILY_PLAN_FROM, "reid"));
  for (const [d, b] of [[dateAt(-1), "reid"], ["2027-02-30", "reid"], ["soon", "reid"], ["2027-1-5", "reid"], [DAILY_PLAN_FROM, undefined], [DAILY_PLAN_FROM, "nobody"], [DAILY_PLAN_FROM, "toString"]]) {
    assert.equal(dailyPlan(d, b), null, `${d} ${b}`);
  }
});

test("a year of plans: nothing repeats within a day or from one day to the next, and every play fits its spot", () => {
  for (const book of PLAYBOOK_ORDER) {
    for (let i = 0; i < DAYS; i++) {
      const plan = plans[book][i];
      const where = `${book} ${dateAt(i)}`;
      assert.ok(plan, `${where} has a plan`);
      assert.equal(plan.slots.length, 5);
      assert.equal(new Set(concepts(plan)).size, 5, where);
      assert.equal(new Set(moments(plan)).size, 5, where);
      assertApart(plan, plans[book][i + 1], where);
      const plays = plan.slots.map((s) => dailyPlay(book, s.concept));
      assert.ok(plays.filter((p) => p.type === "screen").length <= 1, `${where}: one screen a day`);
      assert.ok(plays[0].type !== "screen" && !plays[0].rare, `${where}: opener`);
      plan.slots.forEach((s, k) => {
        assert.ok(playFits(plays[k], { ...s.situation, moment: s.moment }), `${where}: ${s.concept} fits`);
        if (s.moment.id === "scriptedShot") assert.ok(plays[k].shot && ["pa", "dropback", "trick"].includes(plays[k].type), `${where}: ${s.concept} is no shot`);
        assert.ok(plays[k].formations.includes(s.formation));
        assert.ok(dailyKills(book, s.concept, s.formation, { ...s.situation, moment: s.moment }).includes(s.kill));
        assert.ok(s.dir === 1 || s.dir === -1);
        if (plays[k].rare) assert.ok(k >= 1 && k <= 3 && slotReserves(plan, k).length, `${where}: rare play in the middle with a reserve`);
        assert.deepEqual(s.moment, { id: s.moment.id, label: MOMENTS[s.moment.id].label });
        const shared = plans[PLAYBOOK_ORDER[0]][i].slots[k];
        assert.equal(s.moment.id, shared.moment.id);
        for (const f of SHARED) assert.equal(s.situation[f], shared.situation[f], `${where}: ${f} shared`);
      });
      const near = new Set([...(i ? concepts(plans[book][i - 1]) : []), ...concepts(plan), ...concepts(plans[book][i + 1])]);
      const reserves = plan.slots.flatMap((s) => s.reserves.map((r) => r.concept));
      assert.equal(new Set(reserves).size, reserves.length, `${where}: reserves dealt once`);
      for (const r of reserves) assert.ok(!near.has(r), `${where}: reserve ${r} is free`);
      plan.slots.forEach((s, k) => {
        assert.deepEqual(slotReserves(plan, k, true), s.reserves);
        const all = slotReserves(plan, k);
        assert.deepEqual(all.slice(0, s.reserves.length), s.reserves, "its own reserves first");
        for (const r of all) assert.ok(reserves.includes(r.concept) && playFits(dailyPlay(book, r.concept), { ...s.situation, moment: s.moment }), `${where}: reserve ${r.concept} fits`);
      });
    }
  }
});

test("a year of plans: each day is one game, clock forward and points never lost", () => {
  for (let i = 0; i < DAYS; i++) {
    const sits = plans.shanahan[i].slots.map((s) => s.situation);
    const thirds = sits.filter((s) => s.down === 3).length;
    assert.ok(thirds >= 1 && thirds <= 3, `${dateAt(i)}: ${thirds} third downs`);
    sits.forEach((s, k) => {
      const m = MOMENTS[plans.shanahan[i].slots[k].moment.id];
      assert.ok(m.slots.includes(k));
      assert.ok(s.down >= 1 && s.down <= 3 && s.los >= 6 && s.los <= 88 && s.togo >= 1 && s.togo <= 15 && s.los + s.togo < 100, JSON.stringify(s));
      assert.match(s.quarter, /^Q[1-4]$/);
      assert.ok(isValidNflScore(s.us, false) && isValidNflScore(s.them, false));
      assert.equal(s.score, s.us - s.them);
      assert.equal(!!s.stopClock, !!m.stopClock);
      if (k === 4) assert.ok(s.score >= m.margin[0] && s.score <= m.margin[1], `${dateAt(i)}: finale margin`);
      if (k) {
        const o = sits[k - 1];
        assert.ok(elapsedMinutes(s.quarter, s.clock) > elapsedMinutes(o.quarter, o.clock), `${dateAt(i)}: clock runs forward`);
        assert.ok(s.us >= o.us && s.them >= o.them, `${dateAt(i)}: points never drop`);
      }
    });
  }
});

test("a year of plans: a wide week, the book's own plays, varied openers and no fixed alternation", () => {
  for (const book of PLAYBOOK_ORDER) {
    const P = plans[book];
    let sig = 0, own = 0, again = 0, sameType = 0, reopen = 0;
    const kills = new Set();
    for (let i = 0; i < DAYS; i++) {
      const plays = P[i].slots.map((s) => dailyPlay(book, s.concept));
      if (plays.some((p) => p.signature)) sig++;
      if (plays.filter((p) => p.own).length >= 2) own++;
      for (const s of P[i].slots) kills.add(s.kill);
      if (plays[0].type === dailyPlay(book, P[i + 1].slots[0].concept).type) sameType++;
      if (i >= 2) again += concepts(P[i]).filter((c) => concepts(P[i - 2]).includes(c)).length;
      for (let k = 1; k <= 4 && k <= i; k++) if (P[i - k].slots[0].concept === P[i].slots[0].concept) reopen++;
      if (i >= 6) {
        const week = P.slice(i - 6, i + 1);
        const c = new Set(week.flatMap(concepts)).size;
        const m = new Set(week.flatMap(moments)).size;
        assert.ok(c >= 14, `${book} week to ${dateAt(i)}: ${c} concepts`);
        assert.ok(m >= 13, `week to ${dateAt(i)}: ${m} moments`);
      }
    }
    assert.ok(sig / DAYS >= 0.85, `${book}: a signature on ${sig} days`);
    assert.ok(own / DAYS >= 0.9, `${book}: two own plays on ${own} days`);
    assert.ok(again / (DAYS * 5) <= 0.6, `${book}: ${again} plays back after two days`);
    assert.ok(sameType / DAYS <= 0.3, `${book}: ${sameType} openers of yesterday's type`);
    assert.ok(reopen <= 5, `${book}: ${reopen} openers back within five days`);
    assert.ok(kills.size >= 3, `${book}: kills vary`);
    const rare = dailyPlays(book).find((p) => p.rare);
    if (rare) {
      const n = P.filter((p) => concepts(p).includes(rare.concept)).length;
      assert.ok(n >= DAYS / 11 && n <= DAYS / 6, `${book}: ${rare.concept} on ${n} days`);
    }
  }
});

test("a year of plans: no play keeps coming back every other day", () => {
  for (const book of PLAYBOOK_ORDER) {
    const C = plans[book].map(concepts);
    let many = 0, over = 0, longest = 0;
    const run = {};
    for (let i = 0; i < DAYS; i++) {
      for (const c of C[i]) {
        run[c] = i >= 2 && C[i - 2].includes(c) ? run[c] + 1 : 1;
        longest = Math.max(longest, run[c]);
      }
      if (i >= 2 && C[i].filter((c) => C[i - 2].includes(c)).length >= 3) many++;
      if (i < 6) continue;
      const week = C.slice(i - 6, i + 1).flat();
      for (const c of C[i]) {
        const n = week.filter((x) => x === c).length;
        assert.ok(n <= 4, `${book} ${dateAt(i)}: ${c} ${n} times in a week`);
        if (n > 3) over++;
      }
    }
    // The cap can give way on the day before an epoch's seam.
    assert.ok(over <= 3, `${book}: ${over} plays over three in a week`);
    assert.ok(longest <= 5, `${book}: ${longest} appearances every other day`);
    assert.ok(many / DAYS <= 0.15, `${book}: ${many} days with three plays from two days ago`);
  }
});

test("a year of plans: scores build believably and snaps sit minutes apart", () => {
  const secs = (s) => Math.round(elapsedMinutes(s.quarter, s.clock) * 60);
  let trailing = 0, comebacks = 0, behind = 0;
  for (let i = 0; i < DAYS; i++) {
    const { slots } = plans.shanahan[i];
    const sits = slots.map((s) => s.situation);
    for (let k = 1; k < 5; k++) {
      const [a, b] = [sits[k - 1], sits[k]];
      const where = `${dateAt(i)} snap ${k + 1}: ${a.us}-${a.them} to ${b.us}-${b.them}`;
      const gap = secs(b) - secs(a);
      assert.ok(gap >= 240, `${where} in ${gap} s`);
      assert.ok(b.us - a.us <= pointsRoom(gap) && b.them - a.them <= pointsRoom(gap), where);
      assert.ok(b.us - a.us + b.them - a.them <= BOTH_ROOM && Math.abs(b.score - a.score) <= SWING_ROOM, where);
    }
    assert.ok(pointsRoom(300) <= 7 && pointsRoom(900) <= 10);
    if (sits[4].score < 0) trailing++;
    if (slots[4].moment.id === "comeback") {
      comebacks++;
      assert.ok(sits[4].score >= -16, `${dateAt(i)}: down ${-sits[4].score}`);
      if (sits[3].score < 0) behind++;
    }
  }
  assert.ok(comebacks > 30 && behind === comebacks, `${behind} of ${comebacks} comebacks trail beforehand`);
  assert.ok(trailing / DAYS < 0.58, `${trailing} finales trail`);
});

test("an opening drive starts at 0-0", () => {
  // Opening drives further out, from about the dates where three once had
  // points on the board (which day opens so moves with the measured tables).
  const late = ["2027-06-08", "2033-02-05", "2033-03-03"].map((from) => Array.from({ length: 30 }, (_, i) => dailyPlan(dateAt(i, from), "shanahan")).find((p) => p.slots[0].moment.id === "openingDrive"));
  for (const plan of late) assert.ok(plan, "an opening drive within a month");
  for (const plan of [...late, ...plans.shanahan.filter((p) => p.slots[0].moment.id === "openingDrive")]) {
    const sits = plan.slots.map((s) => s.situation);
    assert.deepEqual([sits[0].us, sits[0].them, sits[0].score], [0, 0, 0], plan.date);
    const secs = (s) => Math.round(elapsedMinutes(s.quarter, s.clock) * 60);
    for (let k = 1; k < 5; k++) {
      const [a, b] = [sits[k - 1], sits[k]];
      const room = pointsRoom(secs(b) - secs(a));
      assert.ok(b.us >= a.us && b.them >= a.them && b.us - a.us <= room && b.them - a.them <= room && Math.abs(b.score - a.score) <= SWING_ROOM, `${plan.date} snap ${k + 1}`);
    }
    const [lo, hi] = MOMENTS[plan.slots[4].moment.id].margin;
    assert.ok(sits[4].score >= lo && sits[4].score <= hi, `${plan.date}: finale margin`);
  }
});

test("a year of plans: plays and kills suit the moment", () => {
  let finales = 0, borrowed = 0;
  for (const book of PLAYBOOK_ORDER) {
    for (let i = 0; i < DAYS; i++) {
      const { slots } = plans[book][i];
      if (dailyPlay(book, slots[4].concept).signature) finales++;
      for (const [k, s] of slots.entries()) {
        const where = `${book} ${dateAt(i)} ${s.moment.id}`;
        const sit = { ...s.situation, moment: s.moment };
        for (const c of [s, ...slotReserves(plans[book][i], k)]) {
          const p = dailyPlay(book, c.concept);
          if (["beforeHalf", "twoMinute", "comeback"].includes(s.moment.id)) {
            assert.ok(p.type !== "screen" && p.type !== "rpo", `${where}: ${c.concept}`);
            assert.ok(!(book === "mccarthy" && c.concept === "verts"), `${where}: All-Go`);
          }
          if (s.situation.stopClock) assert.ok(!["tight13", "iPro"].includes(c.formation), `${where}: ${c.formation}`);
          const kill = dailyPlay(book, c.kill);
          assert.ok(playFits(kill, sit), `${where}: kill ${c.kill} fits`);
          const own = dailyKills(book, c.concept, c.formation).filter((k) => playFits(dailyPlay(book, k), sit));
          assert.equal(kill.own, own.length > 0, `${where}: a kill from outside the book only when none of its own fits`);
          if (!kill.own) borrowed++;
          if (own.some((k) => CONCEPTS[k].family !== CONCEPTS[c.concept].family)) assert.notEqual(CONCEPTS[c.kill].family, CONCEPTS[c.concept].family, where);
        }
      }
    }
  }
  assert.ok(finales / (DAYS * 5) >= 0.22, `${finales} finales with a signature`);
  assert.ok(borrowed > 0);
});

test("a kill borrowed from the Daily's plays goes by its Daily name", () => {
  const game = { knobs: KNOBS, options: { terminology: "book" } };
  let checked = 0, tipped = 0;
  const borrowed = (kill) => !kill.own && kill.name !== CONCEPTS[kill.concept].name;
  const check = (book, sc, drawn) => {
    const name = fitPlayName(dailyPlay(book, sc.kill).name, { formation: sc.formation });
    const s = startSnap(game, sc);
    assert.ok(s.call.some((t) => t.kind === "kill" && t.text.endsWith(` ${name}`)), `${book}: ${name} in the call`);
    for (const tip of dailyTipChoices(sc, drawn).general) {
      if (!/kill to /.test(tip)) continue;
      tipped++;
      assert.ok(tip.endsWith(`kill to ${name}.`), tip);
    }
  };
  for (const book of PLAYBOOK_ORDER) {
    let here = 0;
    for (let d = 0; d < DAYS && here < 6; d++) {
      plans[book][d].slots.forEach((slot, i) => {
        if (!borrowed(dailyPlay(book, slot.kill))) return;
        here++;
        const { sc, drawn } = firstDraw(book, d, i);
        check(book, sc, drawn);
      });
    }
    checked += here;
  }
  // The coach advises a kill only where the concept table favors it, and a
  // year may plan no borrowed kill that it does. Then give planned snaps a
  // borrowed kill that suits them until one earns the tip.
  for (let d = 0; d < 30 && !tipped; d++) {
    for (const book of PLAYBOOK_ORDER) {
      plans[book][d].slots.forEach((slot, i) => {
        const sit = { ...slot.situation, moment: slot.moment };
        for (const kill of dailyPlays(book)) {
          if (tipped || !borrowed(kill) || kill.concept === slot.concept || !playFits(kill, sit)) continue;
          const { sc, drawn } = firstDraw(book, d, i, { ...slot, kill: kill.concept });
          if (dailyTipChoices(sc, drawn).general.some((tip) => /kill to /.test(tip))) check(book, sc, drawn);
        }
      });
    }
  }
  assert.ok(checked > 0 && tipped > 0, `${checked} borrowed kills, ${tipped} tips`);
});

test("the plan is the same however it is reached, across epoch seams and far ahead", () => {
  for (const { i, book, plan } of EARLY) assert.deepEqual(plan, plans[book][i]);
  const t0 = performance.now();
  for (const book of PLAYBOOK_ORDER) {
    const far = Array.from({ length: PLAN_EPOCH + 2 }, (_, i) => dailyPlan(dateAt(i, "2099-03-01"), book));
    for (let i = 1; i < far.length; i++) assertApart(far[i - 1], far[i], `${book} 2099`);
  }
  const each = (performance.now() - t0) / (PLAYBOOK_ORDER.length * (PLAN_EPOCH + 2));
  // About a fifth of a millisecond here; the bound only catches a plan that
  // walks the whole calendar.
  assert.ok(each < 20, `${each.toFixed(2)} ms a plan`);
});

function assertPlanned(sc, plan, i) {
  const slot = plan.slots[i];
  const where = `${plan.book} ${plan.date} snap ${i + 1}`;
  assert.deepEqual(sc.moment, slot.moment, where);
  for (const f of SHARED) assert.equal(sc[f], slot.situation[f], `${where}: ${f}`);
  assert.equal(!!sc.stopClock, !!slot.situation.stopClock);
  if (sc.fallback === "reserve") assert.ok(slotReserves(plan, i).some((r) => r.concept === sc.concept), where);
  else if (!sc.fallback) assert.deepEqual([sc.concept, sc.formation, sc.kill, sc.dir], [slot.concept, slot.formation, slot.kill, slot.dir], where);
}

test("the shipped first snaps follow the plan, and consecutive openers differ", () => {
  const dates = shippedDates().filter((d) => hasDailyPlan(d, "reid"));
  assert.ok(dates.length >= 30);
  let prev = null;
  let shots = 0, downfield = 0;
  for (const d of dates) {
    const file = JSON.parse(fs.readFileSync(path.join(ROOT, "qb", "data", "first-snaps", `${d}.json`), "utf8"));
    const today = {};
    for (const book of PLAYBOOK_ORDER) {
      const sc = (today[book] = unpack(file.books[book]).scenarios[0]);
      assertPlanned(sc, dailyPlan(d, book), 0);
      const air = MOMENTS[sc.moment.id].air;
      if (air) {
        shots++;
        if (sc.analysis.reads[0].air >= air) downfield++;
      }
      if (prev && dateAt(1, prev.d) === d) {
        assert.notEqual(sc.concept, prev.today[book].concept, `${book} ${d}`);
        assert.notEqual(sc.moment.id, prev.today[book].moment.id, `${book} ${d}`);
        assert.notEqual(sc.formation, prev.today[book].formation, `${book} ${d}`);
      }
    }
    prev = { d, today };
  }
  assert.ok(downfield >= shots * 0.8, `${downfield} of ${shots} shots go downfield`);
});

test("new behavior follows the moment: names, lean and half the distance", () => {
  const sit = { daily: true, down: 1, togo: 10, los: 40 };
  assert.deepEqual(tendencies({ ...sit, moment: { id: "openingDrive" } }, KNOBS), tendencies(sit, KNOBS));
  assert.ok(tendencies({ ...sit, moment: { id: "twoMinute" } }, KNOBS).blitz < tendencies(sit, KNOBS).blitz);
  const added = dailyPlays("shanahan").find((p) => !p.own && p.name !== CONCEPTS[p.concept].name);
  const sc = { daily: true, down: 1, togo: 10, los: 8, seed: 5, book: "shanahan", concept: added.concept, formation: added.formations[0], play: { name: added.name } };
  const planned = { ...sc, moment: { id: "backedUp", label: "Backed up" } };
  assert.deepEqual([replayScenario(sc).los, replayScenario(sc).togo], [3, 15]);
  const again = replayScenario(planned);
  assert.deepEqual([again.los, again.togo, again.moment], [4, 14, planned.moment]);
  assert.equal(replayScenario({ ...planned, los: 30 }).los, 25);
  const game = { knobs: KNOBS, options: {} };
  assert.equal(snapSetup(game, sc).book.conceptNames[added.concept], undefined);
  assert.equal(snapSetup(game, planned).book.conceptNames[added.concept], fitPlayName(added.name, { formation: sc.formation }));
});

test("a real draw follows the plan one snap at a time, and a replacement keeps the moment", () => {
  // The late-throw study changes no draw; skipping it keeps this short.
  const knobs = { ...KNOBS, laterStudy: "none" };
  const book = "shanahan";
  const dateKey = dateAt(3);
  const plan = dailyPlan(dateKey, book);
  const game = createGame("daily", knobs, { dateKey, playbook: book, firstOnly: true, terminology: "book", snapOptions: keyOptions() });
  assert.deepEqual(game.weather, rollWeather(createRng(`daily:${dateKey}`)));
  addDailySnap(game);
  game.scenarios.forEach((sc, i) => {
    assertPlanned(sc, plan, i);
    assert.ok(keyHasAnswer(sc.analysis));
    const seen = game.scenarios.slice(0, i).map((e) => e.coverage);
    assert.ok([false, true].some((narrow) => sc.tip === dailyTip(sc, dailyCoverages(sc.tendencies.calls, dailyPlay(book, sc.concept), sc, seen, narrow))), `snap ${i + 1}: ${sc.tip}`);
  });
  const plain = createGame("daily", knobs, { dateKey, playbook: book, firstOnly: true });
  assert.deepEqual(plain.scenarios[0], game.scenarios[0], "terminology and snap options don't move the draw");

  const prebuilt = { weather: game.weather, scenarios: game.scenarios.map((sc) => ({ ...sc, analysis: null })) };
  const own = createGame("daily", knobs, { dateKey, playbook: book, prebuilt });
  const rep = replaceSnap(own, 1, keyOptions());
  assert.ok(keyHasAnswer(rep.analysis));
  assert.notEqual(rep.seed, game.scenarios[1].seed);
  assert.notEqual(rep.concept, game.scenarios[0].concept);
  assertPlanned(rep, plan, 1);
});

// The first draw of a planned snap, as plannedSnap makes it, without the key.
function firstDraw(book, d, i, slot = plans[book][d].slots[i]) {
  const sit = { daily: true, ...slot.situation, moment: slot.moment };
  const dice = createRng(`daily:${dateAt(d)}:${book}:${i}:draw`);
  const drawn = dailyCoverages(tendencies(sit, KNOBS).calls, dailyPlay(book, slot.concept), sit);
  const sc = buildScenario(dice, sit, KNOBS, { package: dailyPackage(book, slot), coverage: dice.weighted(drawn), dir: slot.dir, drawn });
  return { sc, drawn };
}

const familyOf = (k) => FAMILY_NAMES[COVERAGES[k].family === "FZ" ? "C3" : COVERAGES[k].family];
const isLook = (t, k) => (t === "man" ? isMan(k) : t === "zone" ? !isMan(k) : t === "blitz" ? !!COVERAGES[k].pressure : t === "single-high" ? String(COVERAGES[k].shell) === "1" : FAMILY_NAMES[COVERAGES[k].family] === t);

test("coach tips on planned snaps hold up against the odds drawn from and the concept table", () => {
  const count = { love: 0, pressure: 0, kill: 0, own: 0, rare: 0, none: 0 };
  for (const book of PLAYBOOK_ORDER) {
    for (let d = 0; d < 60; d++) {
      for (let i = 0; i < 5; i++) {
        const { sc, drawn } = firstDraw(book, d, i);
        const where = `${book} ${dateAt(d)} snap ${i + 1} ${sc.concept}`;
        const total = drawn.reduce((a, [, w]) => a + w, 0);
        const odds = (f) => drawn.reduce((a, [k, w]) => a + (f(k) ? w / total : 0), 0);
        const { own, general, spare } = dailyTipChoices(sc, drawn);
        const all = [...own, ...general, ...(spare ? [spare] : [])];
        assert.equal(sc.tip, dailyTip(sc, drawn), where);
        assert.equal(dailyTip({ ...sc, coverage: "cover0" }, drawn), sc.tip, `${where}: the tip doesn't read the coverage drawn`);
        if (sc.tip === null) count.none++;
        else assert.ok(all.includes(sc.tip), where);
        if (dailyPlay(book, sc.concept).rare) {
          count.rare++;
          assert.deepEqual(all, [RARE_TIPS[sc.concept]], where);
          assert.doesNotMatch(sc.tip, /cover|man\b|zone|blitz|pressure|kill|high/i, where);
          continue;
        }
        for (const tip of all) {
          const at = `${where}: ${tip}`;
          assert.doesNotMatch(tip, /clock|sideline|out of bounds|ends it/i, at);
          let m;
          if ((m = /^They love (.+) here/.exec(tip))) {
            count.love++;
            assert.ok(odds((k) => familyOf(k) === m[1]) >= 0.8 * sc.tendencies.families[0][1] - 1e-9, at);
          } else if (/^Watch for pressure/.test(tip)) {
            count.pressure++;
            assert.ok(odds((k) => COVERAGES[k].pressure) > 0.22, at);
          } else if ((m = /^If it's (.+?), don't/.exec(tip))) {
            count.kill++;
            const table = CONCEPT_VALUE[beatsSituation(sc)];
            const gain = Object.keys(table[sc.concept]).filter((k) => isLook(m[1], k)).reduce((a, k) => a + table[sc.kill][k] - table[sc.concept][k], 0);
            assert.ok(gain > 0, at);
            if (sc.moment.id === "scriptedShot") assert.ok(dailyPlay(book, sc.kill).shot, at);
          }
          if (sc.moment.id === "backedUp") assert.doesNotMatch(tip, /early|quick|on time|hold it|get it out/i, at);
        }
        count.own += own.length ? 1 : 0;
      }
    }
  }
  for (const k of ["love", "pressure", "kill", "own", "rare"]) assert.ok(count[k] > 0, `${k} tips are given`);
  assert.ok(count.none < 150, `${count.none} of 1500 snaps without a tip`);
});

test("a planned snap's wristband decoys come from the Daily's plays, any other snap's from the book", () => {
  const game = { knobs: KNOBS, options: {} };
  for (const book of PLAYBOOK_ORDER) {
    const d = plans[book].findIndex((p) => !dailyPlay(book, p.slots[0].concept).own);
    const { sc } = firstDraw(book, d, 0);
    const names = (list) => new Set(list.map((p) => fitPlayName(p.name, { formation: sc.formation })));
    const decoys = (x) => wristbandRows(startSnap(game, x), x).rows.filter((r) => !r.real).map((r) => r.name);
    const planned = decoys(sc);
    assert.equal(planned.length, 5);
    for (const n of planned) assert.ok(names(dailyPlays(book)).has(n), `${book}: ${n}`);
    const { moment, ...plain } = sc;
    for (const n of decoys(plain)) assert.ok(names(PLAYBOOKS[book].plays).has(n), `${book}: ${n}`);
  }
});
