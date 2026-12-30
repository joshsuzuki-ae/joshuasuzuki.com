// The Adjust drawer of First Person: what it says over hundreds of snaps,
// what it keeps to itself, and the room it takes.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { shippedSnaps, atLine, BROKEN } from "./qb-sim/hud-snaps.mjs";
import { command } from "../qb/js/sim/engine.js";
import { CONCEPTS } from "../qb/js/sim/offense.js";
import { killWord } from "../qb/js/sim/audible-codes.js";
import { drawerModel, mikeGrid, MIKE_ROW, DRAWER_W, keepsIn } from "../qb/fp/js/hud/presnap-model.js";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), "utf8");
const snaps = shippedSnaps(300);

function fits(text, what, most) {
  assert.equal(typeof text, "string", `${what} is text`);
  assert.ok(text && text === text.trim(), `${what} is filled in: "${text}"`);
  assert.doesNotMatch(text, BROKEN, `${what}: "${text}"`);
  assert.ok(text.length <= most, `${what} fits (${text.length} > ${most}): "${text}"`);
}

// The lengths each line has room for in the drawer's tightest layout.
function check(s, where) {
  const m = drawerModel(s);
  for (const g of [m.mike, m.slide, m.protect]) {
    fits(g.brief, `${where} line`, 17);
    fits(g.note, `${where} note`, 36);
  }
  for (const c of [...m.calls, ...m.cadence]) {
    fits(c.note, `${where} ${c.id}`, 20);
    fits(c.tip, `${where} ${c.id} tip`, 120);
  }
  return m;
}

test("every line of the drawer fits, in every state a snap can put it in", () => {
  snaps.forEach((sn, i) => {
    const s = atLine(sn);
    const where = `${sn.date} ${sn.book}`;
    const m = check(s, where);
    const [audible, kill] = m.calls;
    assert.match(audible.note, new RegExp(`\\b${s.audibles.length}\\b`), `${where}: how many audibles`);
    const kept = s.offense.filter(keepsIn).length;
    assert.equal(m.protect.kept, kept);
    if (kept) assert.match(m.protect.brief, new RegExp(`\\b${kept}\\b`));
    assert.match(kill.tip, new RegExp(killWord(sn.book)));
    assert.ok(m.mike.men.length <= 2 * MIKE_ROW.short, `${where}: two rows of Mike numbers at most`);

    check({ ...s, playClock: 2 }, where);
    check({ ...s, headsetCut: true, silent: true }, where);
    check({ ...s, killConcept: null, audibles: [] }, where);
    check({ ...s, defense: [], mikeId: null }, where);
    check({ ...s, offense: s.offense.filter((p) => !keepsIn(p)) }, where);
    if (i % 5 === 0) {
      command(s, { type: "slide", value: s.slide < 0 ? 1 : -1 });
      command(s, { type: "maxProtect" });
      command(s, { type: "audible", concept: s.audibles[0] });
      check(s, where);
      for (const type of ["kill", "hardCount", "dummy"]) command(s, { type });
      check(s, where);
    }
  });
});

test("the kill says where its play comes from and nothing about which play it is", () => {
  const others = Object.keys(CONCEPTS);
  snaps.forEach((sn, i) => {
    const s = atLine(sn);
    const swap = others.filter((k) => k !== s.killConcept && k !== s.concept)[i % (others.length - 2)];
    assert.deepEqual(drawerModel({ ...s, killConcept: swap }), drawerModel(s), `${sn.date} ${sn.book}`);
  });
});

test("the cadence promises only what the engine does", () => {
  const s = atLine(snaps.find((sn) => !atLine(sn).silent));
  const [hard, dummy] = drawerModel(s).cadence;
  assert.doesNotMatch(`${hard.note} ${hard.tip}`, /offside|flag|penalt/i);
  assert.match(hard.note, /flinch/);
  assert.match(dummy.note, /reset/);
  command(s, { type: "hardCount" });
  command(s, { type: "dummy" });
  const again = drawerModel(s).cadence;
  assert.ok(again.every((c) => c.spent && !c.off));
  assert.notEqual(again[0].note, hard.note);
  assert.notEqual(again[1].note, dummy.note);
});

test("Mike numbers sit in even rows", () => {
  assert.deepEqual(mikeGrid(0, 4), { cols: 1, rows: 0 });
  assert.deepEqual(mikeGrid(4, 4), { cols: 4, rows: 1 });
  assert.deepEqual(mikeGrid(5, 4), { cols: 3, rows: 2 });
  assert.deepEqual(mikeGrid(7, 4), { cols: 4, rows: 2 });
  // Seven 44 px numbers and their gaps fit an upright phone 390 px wide.
  assert.ok(MIKE_ROW.narrow * 44 + (MIKE_ROW.narrow - 1) * 3 <= 390 - 24 - 18);
  assert.deepEqual(Object.keys(MIKE_ROW).sort(), Object.keys(DRAWER_W).sort());
});

test("the drawer's own styles leave the audible menu's frame alone", () => {
  const css = read("qb", "fp", "hud-presnap-drawer.css").replace(/\/\*[\s\S]*?\*\//g, "");
  for (const [, sel] of css.matchAll(/([^{}]+)\{/g)) {
    if (sel.trim().startsWith("@")) continue;
    for (const one of sel.split(/,(?![^(]*\))/)) {
      if (one.includes(".fp-drawer")) continue;
      assert.match(one, /\.ps-(panel|head|by|hear|x|note|cost)\b/, one);
      assert.doesNotMatch(one, /\.ps-(group|ghead|mikes?|seg|opt|calls?|pair|word)\b/, one);
    }
  }
  assert.match(css, /body\.fp\.touch \.fp-stage \.fp-drawer\.ps-panel \{\s*--dr-h: 44px;/);
  const view = read("qb", "fp", "js", "hud", "presnap-drawer.js");
  for (const hook of ["ps-mike", "ps-opt o-", "ps-call c-", "ps-hear", "closeBtn", '"slide"']) assert.ok(view.includes(hook), hook);
  assert.doesNotMatch(view, /getBoundingClientRect|offset(Width|Height)|requestAnimationFrame/);
});
