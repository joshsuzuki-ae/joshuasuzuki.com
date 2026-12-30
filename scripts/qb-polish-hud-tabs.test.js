"use strict";

// First person's breakdown tabs: protection advice up front, plainer calls,
// a steady tab row on phones, and "Typical depth" only from the answer key.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const ROOT = path.join(__dirname, "..");
const load = (file) => import(pathToFileURL(path.join(ROOT, file)).href);

let kit;
async function setup() {
  if (kit) return kit;
  const [M, W, P, snaps, def, grading] = await Promise.all([
    load("qb/fp/js/hud/result-model.js"),
    load("qb/fp/js/hud/breakdown-words.js"),
    load("qb/fp/js/hud/breakdown-pages.js"),
    load("scripts/qb-sim/hud-snaps.mjs"),
    load("qb/js/sim/defense.js"),
    load("qb/js/sim/grading.js"),
  ]);
  kit = { M, W, P, snaps, def, grading, played: snaps.playedSnaps(300) };
  return kit;
}

const find = (b, id) => b.sections.find((x) => x.id === id);
const front = (pages) => [...pages[0].lead, ...pages[0].side];
const frontNotes = (pages) => front(pages).flatMap((x) => x.notes || []);
const withGrade = (e, g) => ({ ...e, grade: { ...e.grade, ...g } });

// A snap with two tabs, a held pocket and no missed call.
function calm() {
  const { M, P } = kit;
  return kit.played.find(({ state: s, entry: e }) => {
    const rv = s.protectionReview;
    if (!rv || rv.free.length || e.result.kind !== "complete" || (s.drop && s.drop.run)) return false;
    const b = M.breakdownOf(s, e);
    const prot = find(b, "protection");
    return prot && !prot.urgent && !prot.notes.length && P.pagesOf(b.sections).length === 2;
  });
}

test("protection advice shows on the first tab and marks the second", async () => {
  const { M, P, played } = await setup();
  let advised = 0;
  for (const { state: s, entry: e, date, book, way } of played) {
    const where = `${date} ${book} ${way}`;
    const b = M.breakdownOf(s, e);
    const prot = find(b, "protection");
    const pages = P.pagesOf(b.sections);
    if (!prot || prot.urgent || pages.length < 2) continue;
    const shown = frontNotes(pages);
    for (const n of prot.notes) {
      if (/twist|sim pressure|flame route/i.test(n)) {
        advised++;
        assert.ok(shown.includes(n), `${where}: "${n}" up front`);
        assert.ok(pages[1].flag, `${where}: the Defense tab is marked`);
      }
      if (/^All accounted for|^Max protect against a real blitz/.test(n)) assert.ok(!shown.includes(n), `${where}: "${n}" stays behind`);
    }
  }
  assert.ok(advised > 0, "the sample holds some advice");

  const { state, entry } = calm();
  const staged = (note) => {
    const b = M.breakdownOf(state, withGrade(entry, { disguised: false, notes: [note] }));
    return { prot: find(b, "protection"), pages: P.pagesOf(b.sections) };
  };
  for (const note of ["Max protect against a sim pressure: they dropped out and you had two fewer receivers.", "A rusher came free: that one is yours. Throw hot to the flame route.", "The end looped inside on a twist. Get out to the side away from it."]) {
    const { prot, pages } = staged(note);
    const alert = front(pages).find((x) => x.id === "alert");
    assert.ok(alert, note);
    assert.deepEqual(alert.notes, prot.notes);
    assert.equal(alert.verdict, null, "no praise over advice");
    assert.equal(pages[1].flag, "warn");
  }
  const praise = staged("Max protect against a real blitz: everyone picked up.");
  assert.ok(!front(praise.pages).some((x) => x.id === "alert"));
  assert.equal(praise.pages[1].flag, "");
});

test("the calls to make before the snap read as an instruction", async () => {
  const { M, W, P, grading, snaps, played } = await setup();
  const note = (calls) => `The answer started before the snap: ${calls}, then X on the dig. Without it the rush can get home before he comes open.`;
  const say = (calls) => W.tighten(note(calls));
  assert.equal(say("point the Will, No. 50, Ram, max protect"), "Point the Will, No. 50, Ram and max protect before the snap to buy time.");
  assert.equal(say("flip the slide to Lion"), "Flip the slide to Lion before the snap to buy time.");
  assert.equal(say("max protect"), "Call max protect before the snap to buy time.");
  for (const mikeLabel of ["", "Will"]) {
    for (const mikeNum of [0, 50]) {
      for (const protection of ["", "max"]) {
        for (const center of [null, { mikeId: "a", slide: -1 }, { mikeId: "a", slide: 1 }]) {
          const t = say(M.clean(grading.callsText({ mikeId: "a", mikeLabel, mikeNum, slide: 1, protection }, center)));
          assert.match(t, /^(Point|Flip|Call max protect)\b.* before the snap to buy time\.$/);
          assert.ok(!snaps.BROKEN.test(t), t);
        }
      }
    }
  }
  const p = played.find((x) => x.state.protectionReview && x.entry.grade.best && x.entry.grade.best.simulated && !x.entry.grade.best.none && x.entry.grade.everyThrow);
  const calls = "point the Will, No. 50, Ram, max protect";
  const g = { notes: [note(calls)], checks: { ...p.entry.grade.checks, presnap: -1 } };
  const told = M.breakdownOf(p.state, withGrade(p.entry, { ...g, best: { ...p.entry.grade.best, calls } }));
  assert.ok(find(told, "reads").calls);
  assert.ok(!frontNotes(P.pagesOf(told.sections)).some((n) => /to buy time/.test(n)), "the calls over the table already say it");
  const untold = M.breakdownOf(p.state, withGrade(p.entry, { ...g, best: { ...p.entry.grade.best, calls: "" } }));
  assert.ok(frontNotes(P.pagesOf(untold.sections)).some((n) => /^Point the Will/.test(n)));
});

test("both pages share one cell on upright phones too", () => {
  const css = fs.readFileSync(path.join(ROOT, "qb/fp/hud-result-breakdown.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  assert.match(css, /\.rs-body\.bd \{[^}]*display: grid/);
  assert.match(css, /\.bd-page \{ grid-area: 1 \/ 1;/);
  assert.match(css, /\.bd-page\.off \{ visibility: hidden;/);
  assert.ok(!/\.bd-page\.off[^{]*\{[^}]*display: none/.test(css), "a hidden page keeps its room");
  assert.ok(!/\.rs-body\.bd \{[^}]*display: (?!grid)/.test(css));
});

test("shortened lines keep the detail that teaches", async () => {
  const { M, W, def } = await setup();
  assert.match(W.tighten("You got to the last beat and held it: that's when the pocket closes."), /^Held it at the last beat/);
  assert.match(W.tighten("Against a twist, get out to the side away from it."), /away from it\.$/);
  let fire = 0;
  let two = 0;
  for (const cov of Object.values(def.COVERAGES)) {
    for (const rushers of [4, 5]) {
      const full = M.blurbFor(cov.blurb || "", { rushers, free: 0 });
      const t = W.tightenBlurb(full);
      if (/a lineman drops into the short zone/.test(full)) {
        fire++;
        assert.match(t, /a lineman drops into the short zone/);
      }
      if (/between the corner and the safety/.test(full)) {
        two++;
        assert.match(t, /between (the )?corner and (the )?safety/);
      }
    }
  }
  assert.ok(fire && two);
});

test("only a throw graded from the answer key gets a typical depth", async () => {
  const { M, W, played } = await setup();
  let keyed = 0;
  let unkeyed = 0;
  for (const { state: s, entry: e, date, book, way } of played) {
    const c = M.facts(s, e);
    if (c.kind !== "complete" || c.two) continue;
    const m = /(?:A dime: (\d+) yards? in the air|Through the sticks in the air: (\d+) yards?|(\d+) yards? in the air)(, on (?:time|the move))?/.exec(e.grade.why || "");
    if (!m) continue;
    const n = Number(m[1] || m[2] || m[3]);
    // The same throw, caught well short of the depth it was graded at.
    const d = W.gradedDepth({ ...c, yards: n - 5 }, `${n} yd in the air.`);
    if (m[4]) {
      unkeyed++;
      assert.equal(d, null, `${date} ${book} ${way}: ${e.grade.why}`);
    } else if (c.row && !c.moving) {
      keyed++;
      assert.equal(d && d.graded, n, `${date} ${book} ${way}: ${e.grade.why}`);
    }
  }
  assert.ok(keyed > 10 && unkeyed > 5, `${keyed} keyed, ${unkeyed} unkeyed`);

  const c = { kind: "complete", two: false, throw: true, yards: 20, s: { los: 33, byId: { x: { route: { name: "Post" } } } }, ti: { targetId: "x" }, g: { why: "A sound read. A dime: 25 yards in the air." }, row: { air: 25.2, route: "Post" } };
  const full = "Sound read: 25 yd in the air.";
  assert.deepEqual(W.gradedDepth(c, full), { graded: 25, caught: null });
  assert.equal(W.gradedDepth({ ...c, row: null }, full), null, "no answer key");
  assert.equal(W.gradedDepth({ ...c, moving: true }, full), null, "on the move");
  assert.equal(W.gradedDepth({ ...c, g: { why: "A dime: 25 yards in the air, on time and on the money." } }, full), null, "graded without the key");
  assert.equal(W.gradedDepth({ ...c, row: { air: 25.2, route: "Seam" } }, full), null, "the snap changed the route");
  assert.equal(W.gradedDepth({ ...c, row: { air: 14, route: "Post" } }, full), null, "not the key's depth");
  assert.equal(W.gradedDepth({ ...c, g: { why: "A dime: 40 yards in the air." }, row: { air: 40, route: "Post" } }, full), null, "the bar's own depth");
});

test("the bar's softer \"Early\" still hides the \"Too early\" chip", async () => {
  const { M, W, played } = await setup();
  for (const said of ["Too early (on time from 1.5 s).", "Early (on time from 1.5 s).", "Early to X (on time from 1.5 s).", "Held it. Early (on time from 1.5 s)."]) assert.ok(W.saidAlready("Too early", said), said);
  for (const said of ["Right man, a shade early.", "Sound read, a beat early: short throw.", "With the rush on him.", ""]) assert.ok(!W.saidAlready("Too early", said), said);
  assert.ok(!W.saidAlready("A beat early", "Early (on time from 1.5 s)."));

  const chips = (s, e) => M.breakdownOf(s, e).sections.flatMap((x) => [x.verdict, x.timing]).filter(Boolean).map((v) => v.text);
  let seen = 0;
  for (const { state: s, entry: e } of played) {
    const c = M.facts(s, e);
    if (!c.throw || c.moving || !(e.grade.timeToThrow > 0)) continue;
    const checks = { ...e.grade.checks, verdict: "early", timing: "early" };
    for (const to of ["", " to X"]) {
      const early = withGrade(e, { play: 0, checks, why: `Thrown${to} before he was on time (from 1.52 s): the expected play.` });
      if (!/\(on time from /.test(M.reasonOf(s, early).text)) continue;
      seen++;
      assert.ok(!chips(s, early).includes("Too early"), M.reasonOf(s, early).text);
    }
    assert.ok(chips(s, withGrade(e, { play: 0, checks, why: "With the rush on him." })).includes("Too early"), "the chip stays when the bar is silent");
  }
  assert.ok(seen > 50, `${seen} seen`);
});
