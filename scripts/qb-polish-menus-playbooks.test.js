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
const ready = async () => ({ P: await load("fp/js/menus/pickers.js"), cards: (await load("fp/js/menus/model.js")).bookCards(), books: (await load("js/sim/playbooks.js")).PLAYBOOKS });

test("the call sheet holds every play once, grouped by type, the book's first play first", async () => {
  const { P, cards } = await ready();
  for (const c of cards) {
    const groups = P.callSheet(c.plays);
    const flat = groups.flatMap((g) => g.plays);
    assert.equal(flat[0].i, 0, c.id);
    assert.deepEqual(flat.map((p) => p.i).sort((a, b) => a - b), c.plays.map((p) => p.i), c.id);
    assert.equal(new Set(groups.map((g) => g.type)).size, groups.length, c.id);
    for (const g of groups) assert.ok(g.name && g.plays.every((p) => p.type === g.type), `${c.id} ${g.type}`);
  }
});

test("every play's diagram numbers its reads in order and keeps its men inside the frame", async () => {
  const { P, cards } = await ready();
  for (const c of cards) {
    for (const p of c.plays) {
      const f = P.playFacts(c.id, p.i);
      const name = `${c.id} ${p.name}`;
      assert.equal(P.playFacts(c.id, p.i), f, "kept once worked out");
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

test("each book leads with a figure of its own and explains its traits and personnel", async () => {
  const { P, cards, books } = await ready();
  const sig = P.signatures(cards);
  assert.equal(new Set(cards.map((c) => sig[c.id].label)).size, cards.length);
  for (const c of cards) {
    assert.ok(sig[c.id].value && sig[c.id].label !== "Plays", c.id);
    c.traits.forEach((t, i) => {
      const tr = P.traitOf(books[c.id].mechanics[i], t);
      assert.ok(tr.title && tr.text && !tr.text.startsWith(tr.title), `${c.id}: ${t}`);
    });
    const crew = P.personnelOf(c.id);
    for (const g of crew) assert.equal(g.backs + g.ends + g.wide, 5);
    assert.equal(crew.reduce((a, g) => a + g.plays, 0), c.plays.length, c.id);
    for (const t of P.tendenciesOf(c)) assert.ok(t.value > 0 && t.value <= 1 && (t.n === undefined || t.n / c.plays.length === t.value), `${c.id} ${t.label}`);
  }
});

test("a highlighted book is compared with the installed one", async () => {
  const { P, cards } = await ready();
  const [a, b] = cards;
  assert.ok(P.compare(a, a).every((t) => t.delta === null && t.say));
  assert.ok(P.compare(a, null).every((t) => t.delta === null));
  const was = P.tendenciesOf(b, a);
  P.compare(a, b).forEach((t, i) => {
    assert.equal(Math.sign(t.delta), Math.sign(t.value - was[i].value), t.label);
    assert.equal(t.wasText, was[i].text);
    assert.ok(t.deltaSay.includes(b.short));
  });
});

test("the picker's styles stay on its own screen", () => {
  const css = fs.readFileSync(path.join(ROOT, "qb/fp/menus-playbooks.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  for (const [, sel] of css.matchAll(/([^{}]+)\{/g)) {
    const s = sel.trim();
    if (/^@(media|keyframes)/.test(s) || /^(from|to|\d+%)$/.test(s)) continue;
    for (const part of s.split(/,(?![^(]*\))/)) assert.ok(part.trim().startsWith(".qm .qm-playbook"), part);
  }
});

test("every play's reads match the ones the game gives", async () => {
  const { P, cards, books } = await ready();
  const G = await load("js/sim/game.js");
  const { KNOBS } = await load("js/sim/knobs.js");
  const { createRng } = await load("js/sim/rng.js");
  const { CENTER_X } = await load("js/sim/field.js");
  const { SNAP_OPTIONS } = await load("fp/js/options.js");
  for (const c of cards) {
    const game = { knobs: KNOBS, options: { playbook: c.id, snapOptions: { ...SNAP_OPTIONS, playerEyes: true } } };
    books[c.id].plays.forEach((p, i) => {
      const pkg = { formation: p.formations[0], p1: p.concept, p2: "slantFlat", book: c.id, play: { name: p.name, type: p.type, condensed: !!p.condensed, motion: p.motion || null, runType: p.runType || null } };
      const s = G.startSnap(game, G.buildScenario(createRng(`x${i}`), { daily: true, down: 1, togo: 10, los: 40, ballX: CENTER_X }, KNOBS, { package: pkg, dir: 1 }));
      const f = P.playFacts(c.id, i);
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
