"use strict";

// The result bar's reasons and its layout on phones.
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
  const [M, snaps, field] = await Promise.all([load("qb/fp/js/hud/result-model.js"), load("scripts/qb-sim/hud-snaps.mjs"), load("qb/js/sim/field.js")]);
  const played = snaps.playedSnaps(200);
  const base = played.find((p) => p.entry.result.kind === "complete" && p.state.throwInfo && !p.state.scramble && !p.entry.twoPt);
  const as = (result, grade, more = {}) => ({ ...base.entry, firstDown: false, twoPt: null, ...more, result: { ...base.entry.result, td: false, ...result }, grade: { ...base.entry.grade, notes: [], ...grade } });
  kit = { M, snaps, goal: field.GOAL_OPP, played, base, as };
  return kit;
}

const risk = (n) => `Graded on the decision (${n}% pick risk on that read), not the bounce: not a danger play.`;
const BASIS = /^Graded on (read and timing|the read), not the interception\.$/;
const RAW = /A rusher came free and the hot throw was there|A better read was there, (?!and )|His first beat was too early as well|\. \S+ was the answer/;

function sound(t, where) {
  assert.ok(!kit.snaps.BROKEN.test(t.replace(/[+-]0\.5\b/g, "half")), `${where}: "${t}"`);
  assert.equal(t, t.trim(), `${where}: stray space in "${t}"`);
}

test("reasons over hundreds of snaps excuse no pick, invent no score and keep no raw line", async () => {
  const { M, played, goal } = await setup();
  let picks = 0;
  let shorts = 0;
  for (const { state: s, entry: e, way } of played) {
    const r = M.reasonOf(s, e);
    for (const t of [r.text, r.full, r.link]) sound(t, way);
    assert.ok(r.full.startsWith(r.text) && r.text.length <= 130, `${way}: "${r.text}"`);
    assert.ok(!RAW.test(r.full), `${way}: "${r.full}"`);
    if (!e.result.td) assert.ok(!/caught in the end zone/i.test(r.full), r.full);
    if (r.id === "pick") assert.match(r.link, BASIS);

    const ti = s.throwInfo;
    if (!ti || ti.throwaway || !M.isThrow(s, e.result)) continue;
    // The same throw, picked, and caught short of a goal line close by.
    const picked = M.reasonOf(s, { ...e, result: { ...e.result, kind: "int", yards: 0, td: false }, grade: { ...e.grade, play: -0.5, notes: [...(e.grade.notes || []), risk(picks % 2 ? 0 : 38)] } });
    if (picked.id === "pick") {
      picks++;
      assert.match(picked.link, BASIS);
    }
    const near = { ...s, los: goal - 20, togo: 10 };
    const short = M.reasonOf(near, { ...e, firstDown: true, twoPt: null, result: { ...e.result, kind: "complete", yards: 18, td: false }, grade: { ...e.grade, play: 1, why: "A dime: 24 yards in the air." } });
    sound(short.full, way);
    assert.ok(!/caught in the end zone/i.test(short.full), short.full);
    shorts++;
  }
  assert.ok(picks > 50 && shorts > 50, `covered ${picks} picks and ${shorts} catches`);
});

test("an interception's footnote says only what was graded", async () => {
  const { M, base, as } = await setup();
  for (const [why, n] of [["F was the better read: the go is picked 38% of the time.", 38], ["Late.", 0], ["Through the sticks in the air: 13 yards.", 13]]) {
    const e = as({ kind: "int", yards: 0 }, { play: -0.5, why, notes: [risk(n)] });
    assert.equal(M.reasonOf(base.state, e).link, "Graded on read and timing, not the interception.");
    assert.equal(M.reasoned(base.state, e).covers, M.PICK_RISK);
  }
});

test("only a score is caught in the end zone", async () => {
  const { M, base, as, goal } = await setup();
  const why = "A dime: 49 yards in the air.";
  const from = (los, aim) => ({ ...base.state, los, togo: 10, throwInfo: { ...base.state.throwInfo, aim: aim === null ? null : { x: 0, y: los + aim } } });
  const say = (s, result, more) => M.reasonOf(s, as({ kind: "complete", ...result }, { play: 1, why }, more)).text;
  const los = goal - 48;
  assert.match(say(from(los, 50), { yards: 47.6 }, { firstDown: true }), /thrown toward the end zone\.$/);
  assert.match(say(from(los, null), { yards: 47.6 }, { firstDown: true }), /thrown toward the end zone\.$/);
  assert.match(say(from(los, 44), { yards: 47.6 }, { firstDown: true }), /\b44 yd in the air\.$/);
  assert.match(say(from(los, 44), { yards: 40 }, { firstDown: true }), /\b40 yd in the air\.$/);
  assert.match(say(from(los, 50), { yards: 48, td: true }), /caught in the end zone\.$/);
  assert.match(say(from(los, 40), { yards: 48, td: true }), /\b40 yd in the air\.$/);
  assert.match(say(from(goal - 2, 4), { yards: 2 }, { twoPt: { good: true } }), /caught in the end zone\.$/);
  assert.match(say(from(goal - 2, 4), { yards: 1 }, { twoPt: { good: false } }), /thrown toward the end zone\.$/);
  // The breakdown reads this phrase.
  assert.match(say(from(20, 49), { yards: 55 }, { firstDown: true }), /\b49 yd in the air\.$/);
});

test("common raw reasons read in the bar's words", async () => {
  const { M, base, as } = await setup();
  const s = base.state;
  const say = (kind, play, why, more = {}, state = s) => M.reasonOf(state, as({ kind, yards: 0, why: kind === "incomplete" ? "thrown away" : "" }, { play, why, ...more })).full;
  const best = { id: "x", label: "Y", t: 2.46, simulated: true };
  assert.equal(say("incomplete", -0.5, "Threw it away from a clean pocket. Y was the answer.", { best }), "Threw it away with time: Y was the answer at 2.5 s.");
  assert.equal(say("incomplete", -0.5, "Left a clean pocket and threw it away. Y was the answer.", { best }), "Left a clean pocket too soon: Y was the answer at 2.5 s.");
  assert.equal(say("incomplete", -0.5, "Threw it away from a clean pocket. Y was the answer.", { best: { ...best, label: "Z" } }), "Threw it away with time: Y was the answer.");

  const hot = "A rusher came free and the hot throw was there.";
  const rush = (free) => ({ ...s, byId: { ...s.byId, d1: { num: 43 }, d2: { num: 56 } }, protectionReview: { rushers: 6, free } });
  assert.equal(say("sack", -0.5, hot, {}, rush(["d1"])), "No. 43 came free: missed the hot throw.");
  assert.equal(say("sack", -0.5, hot, {}, rush(["d1", "d2"])), "2 rushers came free: missed the hot throw.");
  assert.equal(say("sack", -0.5, hot, {}, rush([])), "A rusher came free: missed the hot throw.");

  const thrown = (play, why) => M.reasonOf(s, as({ kind: "incomplete", yards: 0, why: "broken up" }, { play, why })).full;
  assert.equal(thrown(-0.5, "A better read was there."), "A better read was there.");
  assert.equal(thrown(-1, "A better read was there, off the mark."), "Off the mark, and a better read was there.");
  assert.equal(thrown(-1, "A better read was there, off the mark: a defender got to it. A danger play."), "Off the mark, and a better read was there. A defender got to it.");
  assert.equal(thrown(0, "Thrown before he was on time (from 1.52 s): the expected play."), "Early (on time from 1.5 s).");
  assert.equal(thrown(-0.5, "Thrown before he was on time (from 1.27 s). His first beat was too early as well: the throw is a beat later, at 1.62 s."), "Too early (on time from 1.3 s). His moment was 1.6 s.");
  assert.equal(thrown(-1, "Thrown before he was on time (from 1.27 s). His first beat was too early as well: 25% of throws there are picked. A danger play."), "Too early (on time from 1.3 s). 25% of throws on his first beat are picked.");
  assert.equal(thrown(-1, "Thrown before he was on time (from 1.27 s). His first beat was too early as well, and a defender got to it. A danger play."), "Too early (on time from 1.3 s). His first beat was too early too, and a defender got to it.");
});

test("the phone layout keeps to the bar and leaves the teach tape's deck alone", () => {
  const css = read("qb/fp/hud-result-transport.css");
  const own = css.slice(css.indexOf("/* The result bar's own deck on phones."), css.indexOf("@media (prefers-reduced-motion")).replace(/\/\*[\s\S]*?\*\//g, "");
  const selectors = [...own.matchAll(/([^{}]+)\{[^{}]*\}/g)].map((m) => m[1].trim());
  assert.ok(selectors.length > 10);
  for (const sel of selectors) assert.match(sel, /^body\.fp(\.touch)? \.fp-stage \.rs-root\b/, sel);
  assert.ok(!/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i.test(own), "colors come from tokens");
  assert.match(own, /body\.fp\.touch [^{]*\.hud-btn::after/, "drawn controls take touches past their edges");
  assert.match(read("qb/fp/hud-result.css"), /body\.fp\.touch [^{]*\.rs-actions[^{]*::after/);
  assert.match(read("qb/fp/js/hud/result.js"), /toggle\("joined", !reel\.deck\.hidden && !root\.classList\.contains\("choosing"\)/);
});
