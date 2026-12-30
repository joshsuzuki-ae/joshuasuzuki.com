"use strict";

// First person's breakdown panel: its pages, its shorter wording and the
// answer key's depth where it runs past the gain.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const ROOT = path.join(__dirname, "..");
const load = (file) => import(pathToFileURL(path.join(ROOT, file)).href);
const read = (file) => fs.readFileSync(path.join(ROOT, file), "utf8");

let kit;
async function setup() {
  if (kit) return kit;
  const [M, W, P, snaps, def] = await Promise.all([
    load("qb/fp/js/hud/result-model.js"),
    load("qb/fp/js/hud/breakdown-words.js"),
    load("qb/fp/js/hud/breakdown-pages.js"),
    load("scripts/qb-sim/hud-snaps.mjs"),
    load("qb/js/sim/defense.js"),
  ]);
  kit = { M, W, P, snaps, def, played: snaps.playedSnaps(300) };
  return kit;
}

const strings = (o, out = []) => {
  if (typeof o === "string") out.push(o);
  else if (o && typeof o === "object") for (const v of Object.values(o)) strings(v, out);
  return out;
};
function sound(t, where) {
  assert.ok(!kit.snaps.BROKEN.test(t.replace(/[+-]0\.5\b/g, "half")), `${where}: "${t}"`);
  assert.ok(!/\$\d|\$&/.test(t), `${where}: "${t}"`);
  assert.equal(t, t.trim(), `${where}: stray space in "${t}"`);
}
const find = (b, id) => b.sections.find((x) => x.id === id);

test("decision and timing open the breakdown beside the reads; the defense has its own page", async () => {
  const { M, P, played } = await setup();
  let tabbed = 0;
  let alerts = 0;
  for (const { state: s, entry: e, date, book, way } of played) {
    const where = `${date} ${book} ${way}`;
    const b = M.breakdownOf(s, e);
    const pages = P.pagesOf(b.sections);
    for (const t of strings(pages)) sound(t, where);
    const all = pages.flatMap((p) => [...p.lead, ...p.side]);
    assert.deepEqual(all.filter((x) => x.id !== "alert").map((x) => x.id).sort(), b.sections.map((x) => x.id).sort(), `${where}: each section once`);
    const first = [...pages[0].lead, ...pages[0].side].map((x) => x.id);
    for (const id of ["decision", "timing", "notes", "reads"]) if (find(b, id)) assert.ok(first.includes(id), `${where}: ${id} up front`);
    if (pages.length < 2) continue;
    tabbed++;
    assert.equal(pages.length, 2);
    assert.deepEqual(pages.map((p) => p.label), ["Reads", "Defense"]);
    assert.equal(pages[0].side[0].id, "reads");
    assert.ok(!first.includes("defense") && !first.includes("protection"));
    if (find(b, "defense")) {
      assert.equal(pages[1].lead[0].id, "defense");
      assert.equal(pages[1].name, find(b, "defense").name, "the tab names the coverage");
    }
    const prot = find(b, "protection");
    const alert = all.find((x) => x.id === "alert");
    const fix = prot ? (prot.urgent ? prot.notes : prot.advice || []).filter((n) => !(find(b, "reads").calls && / before the snap to buy time\.$/.test(n))) : [];
    assert.equal(!!alert, fix.length > 0, `${where}: a protection miss shows up front`);
    if (alert) {
      alerts++;
      assert.ok(first.includes("alert"));
      assert.deepEqual(alert.notes, fix);
    }
  }
  assert.ok(tabbed > 200, `${tabbed} tabbed`);
  assert.ok(alerts > 0);
});

test("the protection fix takes the shorter column, and keys turn the pages", async () => {
  const { P } = await setup();
  const rows = (n) => Array.from({ length: n }, (_, i) => ({ id: i }));
  const prot = { id: "protection", title: "Protection", urgent: true, verdict: { text: "1 free", tone: "bad" }, stats: [], notes: ["No. 26 came free. Slide Ram fixes it."] };
  const reads = (n) => ({ id: "reads", rows: rows(n), hasOdds: true });
  const light = { id: "decision", stats: [{}, {}], notes: [] };
  const heavy = { id: "decision", stats: [{}, {}], notes: ["The right hot throw against pressure.", "The radio cut out at 15: no protection call, no kill."] };
  assert.equal(P.pagesOf([light, prot, reads(4)])[0].lead[1].id, "alert");
  assert.equal(P.pagesOf([heavy, prot, reads(3)])[0].side[1].id, "alert");
  assert.equal(P.pagesOf([prot, reads(4)])[0].lead[0].id, "alert");
  assert.equal(P.pagesOf([light, prot, reads(4)])[1].flag, "bad");
  assert.equal(P.pagesOf([light, { id: "defense", name: "Cover 2" }]).length, 1);

  assert.equal(P.pageFor("KeyE", 0, 2), 1);
  assert.equal(P.pageFor("KeyE", 1, 2), 0);
  assert.equal(P.pageFor("KeyQ", 0, 2), 1);
  assert.equal(P.pageFor("KeyE", 0, 1), -1);
  assert.equal(P.pageFor("ArrowRight", 0, 2), -1);
});

test("common notes and every coverage get shorter and stay sound", async () => {
  const { M, W, def, played } = await setup();
  let before = 0;
  let after = 0;
  for (const { state: s, entry: e } of played) {
    for (const raw of e.grade.notes || []) {
      const n = M.clean(raw);
      const t = W.tighten(n);
      // The engine writes a handoff for no gain as "+0"; the breakdown leaves that note out.
      if (n === "Handed off: +0.") assert.ok(!strings(M.breakdownOf(s, e)).some((x) => x.includes("Handed off")), "the handoff's note stays out of the breakdown");
      else sound(t, "note");
      assert.ok(t.length <= n.length + 4, `"${t}" is no shorter than "${n}"`);
      before += n.length;
      after += t.length;
    }
  }
  assert.ok(after < before, "notes got shorter overall");
  assert.equal(W.tighten("The rush came off the left edge. Step up inside it: an edge rusher's arc carries him past a quarterback who climbs."), "Rush off the left edge: step up inside it.");
  assert.equal(W.tighten("No. 26 came free. Flip the slide to Ram and everyone is blocked."), "No. 26 came free. Slide Ram fixes it.");
  assert.equal(W.tighten("No. 26 came free. Point No. 50 as the Mike and Ram and everyone is blocked."), "No. 26 came free. Mike on No. 50 with Ram fixes it.");
  assert.equal(W.tighten("The answer started before the snap: max protect, then X on the dig. Without it the rush can get home before he comes open."), "Call max protect before the snap to buy time.");
  assert.equal(W.tighten("Something new."), "Something new.");

  for (const cov of Object.values(def.COVERAGES)) {
    if (!cov.blurb) continue;
    for (const rush of [null, { rushers: 4, free: 0 }, { rushers: 5, free: 1 }, { rushers: 6, free: 1 }]) {
      const full = M.blurbFor(cov.blurb, rush);
      const t = W.tightenBlurb(full);
      sound(t, cov.name);
      assert.ok(t.length < full.length, `${cov.name}: "${t}"`);
    }
  }
  // The teach tape reads the full wording.
  const cov = Object.values(def.COVERAGES)[0];
  assert.equal(M.blurbFor(cov.blurb, null), M.clean(cov.blurb));
  assert.equal(typeof M.rushOf, "function");
});

test("a depth past the actual gain is labeled as the read's typical depth", async () => {
  const { M, W, played } = await setup();
  const c = { kind: "complete", two: false, throw: true, yards: 20, s: { los: 33, catchInfo: { P: { x: 0, y: 52 } } }, ti: { aim: { x: 0, y: 51.8 } }, g: { why: "A dime: 25 yards in the air." }, row: { air: 25 } };
  const d = W.gradedDepth(c, "Right read, with anticipation: 25 yd in the air.");
  assert.deepEqual(d, { graded: 25, caught: 19 });
  const at = (n) => ({ ...c, g: { why: `A dime: ${n} yards in the air.` }, row: { air: n } });
  assert.equal(W.gradedDepth(at(20), "Right read: 20 yd in the air."), null);
  assert.equal(W.gradedDepth(at(12), "Right read: 12 yd in the air."), null);
  assert.equal(W.gradedDepth({ ...c, kind: "incomplete" }, "25 yd in the air."), null);
  assert.equal(W.gradedDepth({ ...c, two: true }, "25 yd in the air."), null);
  assert.deepEqual(W.gradedDepth({ ...c, s: {} }, "25 yd in the air."), { graded: 25, caught: null });
  assert.equal(W.depthWords("Right read: 25 yd in the air.", d), "Right read: graded as a 25-yd throw.");
  assert.equal(W.depthWords("18 yd in the air.", { graded: 18 }), "Graded as an 18-yd throw.");
  assert.equal(W.depthWords("Late.", null), "Late.");

  let labeled = 0;
  for (const { state, entry } of played) {
    if (entry.result.kind !== "complete" || !state.throwInfo || state.throwInfo.throwaway) continue;
    const f = M.facts(state, entry);
    const man = M.manOf(state, state.throwInfo.targetId);
    if (!f.row || f.moving || (man && man.route && f.row.route !== man.route.name)) continue;
    const gain = Math.max(2, Math.round(entry.result.yards) - 6);
    const everyThrow = entry.grade.everyThrow.map((x) => (x === f.row ? { ...x, air: gain + 8 } : x));
    const e = { ...entry, twoPt: false, result: { ...entry.result, yards: gain, td: false }, grade: { ...entry.grade, everyThrow, why: `A dime: ${gain + 8} yards in the air.` } };
    const r = M.reasonOf(state, e);
    const b = M.breakdownOf(state, e);
    for (const t of strings(b)) sound(t, r.full);
    const dec = find(b, "decision");
    if (dec) assert.ok(!new RegExp(`\\b${gain + 8} yd in the air`).test(dec.why), dec.why);
    // Only while the bar still words it that way.
    if (!new RegExp(`\\b${gain + 8} yd in the air`).test(r.full)) continue;
    const stat = (l) => dec.stats.find((x) => x.label === l);
    assert.equal(stat("Typical depth").value, `${gain + 8} yd`);
    labeled++;
    if (stat("Caught at")) assert.ok(parseInt(stat("Caught at").value, 10) <= gain);
  }
  assert.ok(labeled > 10, `${labeled} labeled`);
});

test("the man thrown to is in the table and an answer under calls leads it", async () => {
  const { M, played } = await setup();
  for (const { state: s, entry: e } of played) {
    const c = M.facts(s, e);
    const reads = find(M.breakdownOf(s, e), "reads");
    if (reads && c.throw && c.who) assert.ok(reads.rows.some((r) => r.thrown), "the thrown man has a row");
  }
  const p = played.find((x) => x.entry.grade.best && x.entry.grade.best.simulated && !x.entry.grade.best.none && x.entry.grade.everyThrow);
  const best = { ...p.entry.grade.best, under: "after the audible", calls: "max protect" };
  const b = M.breakdownOf(p.state, { ...p.entry, grade: { ...p.entry.grade, best } });
  const reads = find(b, "reads");
  assert.ok(reads.rows[0].lead);
  assert.match(reads.under, /^The answers? after the audible$/);
  assert.equal(reads.calls, "Max protect");
  assert.ok(!find(b, "decision") || !find(b, "decision").answer);
});

test("an unkeyed throw the grade calls on time is not marked early", async () => {
  const { M, played } = await setup();
  const p = played.find((x) => x.entry.result.kind === "complete" && x.entry.grade.timeToThrow > 0 && !x.state.scramble);
  const said = (why) => M.breakdownOf(p.state, { ...p.entry, grade: { ...p.entry.grade, why, notes: [], checks: { decision: "sound", timing: "early" } } }).sections.flatMap((x) => [x.verdict, x.timing]).filter(Boolean).map((v) => v.text);
  assert.ok(!said("12 yards in the air, on time: the expected play.").includes("Early"));
  assert.ok(said("With the rush on him.").includes("Early"));
});

test("the panel keeps the Situation card's styles and the HUD's rules", () => {
  const css = read("qb/fp/hud-result-breakdown.css").replace(/\/\*[\s\S]*?\*\//g, "");
  for (const c of ["rs-sec", "rs-sec-body", "rs-text", "rs-def", "rs-stats", "rs-stat", "rs-notes"]) assert.match(css, new RegExp(`body\\.fp \\.fp-stage [^{]*\\.${c}\\b`), c);
  assert.ok(!/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i.test(css), "colors come from tokens");
  assert.ok(!/backdrop-filter/.test(css));
  assert.match(css, /prefers-reduced-motion: reduce/);
  for (const m of css.matchAll(/transition:([^;}]*)/g)) for (const part of m[1].split(",")) assert.match(part.trim(), /^(none|transform|opacity|translate)\b/);
  assert.match(css, /body\.fp\.touch \.fp-stage \.fp-side\.rs-panel \{ --bd-head: 44px; \}/);
  const js = read("qb/fp/js/hud/result-breakdown.js");
  assert.match(js, /class: "rs-body bd"/, "the Situation card follows .rs-body");
  assert.match(js, /"ArrowUp" \|\| code === "ArrowDown"/, "arrow keys scroll");
});
