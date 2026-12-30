"use strict";

// The playbook picker of First Person's menus (qb/fp/js/menus/pickers.js):
// what it says about each book and each play.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const ROOT = path.join(__dirname, "..");
const load = (file) => import(pathToFileURL(path.join(ROOT, "qb", file)).href);
// Each book has two lists of plays: the Daily's and its own, for Situations.
const POOLS = ["daily", "book"];
const ready = async (pool = "daily") => {
  const M = await load("fp/js/menus/model.js");
  return { M, pool, P: await load("fp/js/menus/pickers.js"), cards: M.bookCards(pool), books: (await load("js/sim/playbooks.js")).PLAYBOOKS };
};
const bothPools = (name, run) => POOLS.forEach((pool) => test(`${name} (${pool})`, async () => run(await ready(pool))));

test("the menus list the plays the Daily calls, and Situations keep the book's own", async () => {
  const { M, P, cards, books } = await ready();
  const { dailyPlays, dailyPackage } = await load("js/sim/daily-plays.js");
  const { DAILY_PLAN_FROM } = await load("js/sim/daily-plan.js");
  const { books: kept } = await load("fp/js/menus/parts.js");
  const before = new Date(Date.parse(`${DAILY_PLAN_FROM}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);
  const game = (dateKey, mode = "daily") => ({ mode, index: 0, total: 5, snaps: [], stats: {}, options: { dateKey, playbook: "mccarthy" } });

  assert.equal(M.poolFor(DAILY_PLAN_FROM), "daily");
  assert.equal(M.poolFor(before), "book");
  assert.equal(M.poolFor(DAILY_PLAN_FROM, game(DAILY_PLAN_FROM)), "daily");
  assert.equal(M.poolFor(DAILY_PLAN_FROM, game(before)), "book", "the game's own day counts");
  assert.equal(M.poolFor(DAILY_PLAN_FROM, game(DAILY_PLAN_FROM, "situation")), "book");
  assert.equal(M.gameState(game(DAILY_PLAN_FROM), null, DAILY_PLAN_FROM).pool, "daily");
  assert.equal(M.gameState(game(before), null, DAILY_PLAN_FROM).pool, "book");

  for (const c of cards) {
    const plays = dailyPlays(c.id);
    assert.equal(c.pool, "daily");
    assert.equal(M.bookPlays(c.id), plays);
    assert.deepEqual(c.plays.map((p) => p.name), plays.map((p) => dailyPackage(c.id, { concept: p.concept, formation: p.formations[0] }).play.name), c.id);
    assert.deepEqual(c.plays.map((p) => p.type), plays.map((p) => p.type), c.id);
    const own = M.bookCard(c.id, "book");
    assert.deepEqual(own.plays.map((p) => p.type), books[c.id].plays.map((p) => p.type), c.id);
    assert.equal(M.bookPlays(c.id, "book"), books[c.id].plays);
    assert.equal(P.tendenciesOf(c)[1].label, P.tendenciesOf(own)[1].label, `${c.id} keeps the kind of play it leans toward`);
    assert.notEqual(P.playFacts(c.id, 0), P.playFacts(c.id, 0, "book"), "each list keeps its own diagrams");
    assert.equal(kept("book").find((b) => b.id === c.id).plays.length, own.plays.length);
    assert.equal(kept().find((b) => b.id === c.id).plays.length, plays.length);
  }
  assert.deepEqual(M.bookPlays("nobody"), []);
});

test("a play added to the Daily's list reaches the menus", async () => {
  const { M, P } = await ready();
  const { dailyPlays } = await load("js/sim/daily-plays.js");
  const plays = dailyPlays("mccarthy");
  const n = plays.length;
  plays.push({ ...plays[0], name: "One More", concept: "curlFlat", type: "dropback", formations: ["gunDoubles"] });
  try {
    const c = M.bookCard("mccarthy");
    assert.equal(c.plays.length, n + 1);
    assert.equal(c.plays[n].name, "One More");
    assert.equal(M.bookDiagram("mccarthy", n).length, 11);
    assert.equal(P.personnelOf("mccarthy").reduce((a, g) => a + g.plays, 0), n + 1);
    assert.match(P.tendenciesOf(c)[0].text, new RegExp(` of ${n + 1}$`));
  } finally {
    plays.pop();
  }
});

bothPools("the call sheet holds every play once, grouped by type, the book's first play first", async ({ P, cards }) => {
  for (const c of cards) {
    const groups = P.callSheet(c.plays);
    const flat = groups.flatMap((g) => g.plays);
    assert.equal(flat[0].i, 0, c.id);
    assert.deepEqual(flat.map((p) => p.i).sort((a, b) => a - b), c.plays.map((p) => p.i), c.id);
    assert.equal(new Set(groups.map((g) => g.type)).size, groups.length, c.id);
    for (const g of groups) assert.ok(g.name && g.plays.every((p) => p.type === g.type), `${c.id} ${g.type}`);
  }
});

bothPools("every play's diagram numbers its reads in order and keeps its men inside the frame", async ({ P, cards, pool }) => {
  for (const c of cards) {
    for (const p of c.plays) {
      const f = P.playFacts(c.id, p.i, pool);
      const name = `${c.id} ${p.name}`;
      assert.equal(P.playFacts(c.id, p.i, pool), f, "kept once worked out");
      assert.equal(f.men.length, 11, name);
      assert.ok(f.note && f.formation, name);
      if (p.type === "run") {
        assert.equal(f.reads.length, 0, name);
        assert.ok(f.carrier, name);
      } else {
        assert.ok(f.reads.length > 0, name);
        assert.deepEqual(f.reads.map((r) => r.n), f.reads.map((_, i) => i + 1), name);
      }
      assert.equal(f.men.filter((m) => m.lead).length, 1, name);
      const [x, y, w, h] = f.view;
      const inside = (q) => q.x >= x && q.x <= x + w && q.y >= y && q.y <= y + h;
      const skill = f.men.filter((m) => m.role === "skill");
      for (const m of skill) {
        assert.ok(inside(m) && m.pts.every(inside), `${name}: ${m.label}`);
        if (m.read) assert.ok(m.mark && inside(m.mark), `${name}: read ${m.read}`);
        for (const o of skill) if (o !== m) assert.ok(Math.hypot(o.x - m.x, o.y - m.y) > P.FIELD.r * 1.6, `${name}: ${m.label} on ${o.label}`);
      }
      assert.ok(P.spokenPlay(f, p.name).startsWith(p.name));
    }
  }
});

bothPools("each book leads with a figure of its own and explains its traits and personnel", async ({ P, cards, books, pool }) => {
  const sig = P.signatures(cards);
  assert.equal(new Set(cards.map((c) => sig[c.id].label)).size, cards.length);
  for (const c of cards) {
    assert.ok(sig[c.id].value && sig[c.id].label !== "Plays", c.id);
    c.traits.forEach((t, i) => {
      const tr = P.traitOf(books[c.id].mechanics[i], t);
      assert.ok(tr.title && tr.text && !tr.text.startsWith(tr.title), `${c.id}: ${t}`);
    });
    const crew = P.personnelOf(c.id, pool);
    for (const g of crew) assert.equal(g.backs + g.ends + g.wide, 5);
    assert.equal(crew.reduce((a, g) => a + g.plays, 0), c.plays.length, c.id);
    for (const t of P.tendenciesOf(c)) assert.ok(t.value > 0 && t.value <= 1 && (t.n === undefined || t.n / c.plays.length === t.value), `${c.id} ${t.label}`);
  }
});

bothPools("a highlighted book is compared with the installed one", async ({ P, cards }) => {
  const [a, b] = cards;
  assert.ok(P.compare(a, a).every((t) => t.delta === null && t.say));
  assert.ok(P.compare(a, null).every((t) => t.delta === null));
  for (const x of cards) {
    for (const y of cards) {
      if (x === y) continue;
      const was = P.tendenciesOf(y, x);
      P.compare(x, y).forEach((t, i) => {
        // (Books of unequal length are still compared in whole plays.)
        const by = t.unit === "plays" ? t.n - was[i].n : t.value - was[i].value;
        assert.equal(Math.sign(t.delta), Math.sign(by), t.label);
        assert.equal(t.wasText, was[i].text);
        assert.ok(t.deltaSay.includes(y.short));
      });
    }
  }
});

test("the picker's styles stay on its own screen", () => {
  const css = fs.readFileSync(path.join(ROOT, "qb/fp/menus-playbooks.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  for (const [, sel] of css.matchAll(/([^{}]+)\{/g)) {
    const s = sel.trim();
    if (/^@(media|keyframes)/.test(s) || /^(from|to|\d+%)$/.test(s)) continue;
    for (const part of s.split(/,(?![^(]*\))/)) assert.ok(part.trim().startsWith(".qm .qm-playbook"), part);
  }
});

bothPools("every play's reads match the ones the game gives", async ({ M, P, cards, pool }) => {
  const G = await load("js/sim/game.js");
  const { KNOBS } = await load("js/sim/knobs.js");
  const { createRng } = await load("js/sim/rng.js");
  const { CENTER_X } = await load("js/sim/field.js");
  const { SNAP_OPTIONS } = await load("fp/js/options.js");
  const { dailyPackage, dailyKills } = await load("js/sim/daily-plays.js");
  const { dailyPlan, DAILY_PLAN_FROM } = await load("js/sim/daily-plan.js");
  for (const c of cards) {
    const game = { knobs: KNOBS, options: { playbook: c.id, snapOptions: { ...SNAP_OPTIONS, playerEyes: true } } };
    const moment = pool === "daily" ? dailyPlan(DAILY_PLAN_FROM, c.id).slots[0].moment : undefined;
    M.bookPlays(c.id, pool).forEach((p, i) => {
      const formation = p.formations[0];
      const pkg = moment
        ? dailyPackage(c.id, { concept: p.concept, formation, kill: dailyKills(c.id, p.concept, formation)[0] })
        : { formation, p1: p.concept, p2: "slantFlat", book: c.id, play: { name: p.name, type: p.type, condensed: !!p.condensed, motion: p.motion || null, runType: p.runType || null } };
      const s = G.startSnap(game, G.buildScenario(createRng(`x${i}`), { daily: true, down: 1, togo: 10, los: 40, ballX: CENTER_X, ...(moment ? { moment } : null) }, KNOBS, { package: pkg, dir: 1 }));
      const f = P.playFacts(c.id, i, pool);
      assert.deepEqual(f.reads.map((r) => r.label), s.reads.map((r) => s.byId[r.id].label), `${c.id} ${p.name}`);
      if (p.concept === "paCrossers" && /shallow/.test(f.note)) assert.ok(s.offense.some((m) => /shallow/i.test(m.routeKey || "")), `${c.id} ${p.name}: ${f.note}`);
    });
  }
});

test("a list of added play types reads as a sentence", async () => {
  const { P } = await ready();
  assert.equal(P.listed(["runs"]), "runs");
  assert.equal(P.listed(["runs", "screens"]), "runs and screens");
  assert.equal(P.listed(["play action", "screens", "trick plays"]), "play action, screens and trick plays");
});
