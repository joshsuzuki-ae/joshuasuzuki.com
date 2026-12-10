import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FORMATIONS, CONCEPTS, buildCall } from "../qb/js/sim/offense.js";
import { callClipGroups, callWords, qbIds, BARK_CLIPS, DUMMY_IDS, HARD_COUNT_IDS, FIRST_HUT_IDS } from "../qb/js/audio/lexicon.js";
import { planCall, crowdTarget, crowdReaction, estimateCallDuration, RADIO } from "../qb/js/audio/plan.js";
import { PLAYBOOK_CALLS, PLAYBOOK_PLAYS } from "./qb-audio/playbooks.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const audioDir = path.join(root, "qb", "audio");
const manifest = JSON.parse(fs.readFileSync(path.join(audioDir, "manifest.json"), "utf8"));
const has = (id) => id in manifest.clips;
const dur = (id) => manifest.clips[id].d;

test("sprites exist, match the manifest and stay small", () => {
  let total = 0;
  for (const [name, meta] of Object.entries(manifest.sprites)) {
    const file = path.join(audioDir, meta.url);
    assert.ok(fs.existsSync(file), `${meta.url} missing`);
    assert.equal(fs.statSync(file).size, meta.bytes, `${meta.url} size differs from the manifest: rebuild`);
    total += meta.bytes;
    assert.ok(name in { sfx: 1, coach: 1, qb: 1, crowd: 1 });
  }
  assert.ok(total < 1.7 * 1024 * 1024, `audio grew to ${(total / 1048576).toFixed(2)} MB`);
  for (const [id, c] of Object.entries(manifest.clips)) {
    assert.ok(manifest.sprites[c.sprite], `${id}: unknown sprite`);
    assert.ok(c.d > 0 && c.s > 0, `${id}: bad offsets`);
  }
});

test("every licensed source is recorded next to the assets", () => {
  const sources = fs.readFileSync(path.join(audioDir, "SOURCES.md"), "utf8");
  for (const sprite of Object.keys(manifest.sprites)) assert.match(sources, new RegExp(`${sprite}\\.mp3`));
  for (const term of ["Kokoro", "Apache", "CC0", "eguobyte", "SpliceSound"]) assert.match(sources, new RegExp(term));
});

test("the coach can read every call the game builds", () => {
  const motions = ["jet", "across", "return", "orbit", "shift"];
  for (const fk of Object.keys(FORMATIONS)) {
    const labels = FORMATIONS[fk].skill.map((s) => s.label);
    for (const system of ["westCoast", "coryell", "airRaid"]) {
      for (const concept of Object.keys(CONCEPTS)) {
        for (const kill of Object.keys(CONCEPTS)) {
          const motion = { label: labels[(concept.length + kill.length) % labels.length], type: motions[kill.length % 5] };
          for (const call of [
            buildCall({ formation: fk, dir: 1, concept, kill, slide: 1, motion, count: 2, system }),
            buildCall({ formation: fk, dir: -1, concept, kill, slide: -1, count: "silent", killed: true, system }),
          ]) {
            const { missing } = callClipGroups(call, has, { down: 3, togo: 7 });
            assert.deepEqual(missing, [], `${system} ${fk} ${concept}/${kill}`);
          }
        }
      }
    }
  }
});

test("the coach can read every playbook's example calls and play names", () => {
  for (const c of PLAYBOOK_CALLS) assert.deepEqual(callClipGroups(c, has).missing, [], c);
  for (const [book, plays] of Object.entries(PLAYBOOK_PLAYS)) {
    for (const p of plays) assert.deepEqual(callClipGroups(p.replace(/[()]/g, ""), has).missing, [], `${book}: ${p}`);
  }
});

test("call words: Coryell digits, hyphens and abbreviations", () => {
  assert.deepEqual(callWords("896"), ["8", "96"]);
  assert.deepEqual(callWords("902"), ["9", "oh", "2"]);
  assert.deepEqual(callWords("Gun Trips Rt"), ["gun", "trips", "right"]);
  assert.deepEqual(callWords("Kill → Smash"), ["kill", "smash"]);
  assert.deepEqual(callWords("2-Jet"), ["2", "jet"]);
  const g = callClipGroups("Gun Trey Right, Z Jet, All-Go Special", has).groups;
  assert.deepEqual(g, [["c.gun-trey-right"], ["c.z", "c.jet"], ["c.all-go-special"]]);
});

test("QB lines exist for every bark, kill, count and Mike", () => {
  for (const id of [...Object.values(BARK_CLIPS), ...DUMMY_IDS, ...HARD_COUNT_IDS, ...FIRST_HUT_IDS]) assert.ok(has(id), id);
  for (const n of [91, 97, 93, 99, 24, 21, 32, 43, 54, 50, 56, 26, 38]) assert.ok(has(qbIds.mike(n)), `mike ${n}`);
  for (const c of Object.values(CONCEPTS)) for (const id of qbIds.kill(c.name)) assert.ok(has(id), id);
  for (const plays of Object.values(PLAYBOOK_PLAYS)) for (const p of plays) assert.ok(has(qbIds.kill(p.replace(/[()]/g, "").replace(/\s*\/\s*/g, " "))[1]), p);
  for (const count of [1, 2, 3, "silent"]) assert.ok(has(qbIds.breakHuddle(count)));
  for (const id of ["q.max", "q.base", "q.slide.ram", "q.slide.lion", "q.set", "q.spike"]) assert.ok(has(id), id);
});

test("call plan: duration covers every word, pauses and the squelch", () => {
  const call = buildCall({ formation: "gunTrips", dir: 1, concept: "stick", kill: "verts", slide: 1, count: 2, system: "westCoast" });
  const plan = planCall(call, { has, dur }, { down: 3, togo: 6 }, () => 0);
  assert.deepEqual(plan.missing, []);
  const words = plan.segments.reduce((s, x) => s + x.dur, 0);
  assert.ok(plan.duration > words + RADIO.openLead + RADIO.closeDur);
  for (let i = 1; i < plan.segments.length; i++) {
    const a = plan.segments[i - 1];
    assert.ok(plan.segments[i].at >= a.at + a.dur - 1e-6, "segments overlap");
  }
  assert.ok(plan.closeAt >= plan.segments.at(-1).at + plan.segments.at(-1).dur);
  assert.ok(plan.duration > 4 && plan.duration < 12, `call runs ${plan.duration}s`);
  const est = estimateCallDuration(call, { down: 3 });
  assert.ok(Math.abs(est - plan.duration) / plan.duration < 0.5, `estimate ${est} vs ${plan.duration}`);
  const same = planCall(call, { has, dur }, { down: 3, togo: 6 }, () => 0);
  assert.equal(same.duration, plan.duration);
});

test("crowd: road third down roars and chants, the home offense gets quiet at the line", () => {
  const road3 = crowdTarget({ down: 3, togo: 7, offenseHome: false, phase: "line" });
  const road1 = crowdTarget({ down: 1, togo: 10, offenseHome: false, phase: "line" });
  const homeLine = crowdTarget({ down: 3, togo: 7, offenseHome: true, phase: "line" });
  assert.ok(road3.roar > road1.roar);
  assert.ok(homeLine.roar < 0.1 && homeLine.chant === 0);
  assert.ok(crowdTarget({ down: 3, offenseHome: false, phase: "huddle" }).chant > 0);
  assert.ok(crowdTarget({ down: 3, offenseHome: false, phase: "line", noise: 0 }).roar < road3.roar);
});

test("crowd reactions depend on who is home", () => {
  assert.equal(crowdReaction("td", { offenseHome: true }).shots[0].clip, "react.td");
  assert.equal(crowdReaction("td", { offenseHome: false }).shots[0].clip, "react.groan");
  assert.equal(crowdReaction("sack", { offenseHome: false }).shots[0].clip, "react.big");
  assert.equal(crowdReaction("int", { offenseHome: true }).shots[0].clip, "react.groan");
  for (const kind of ["td", "bigPlay", "firstDown", "complete", "incomplete", "sack", "int", "fumble", "penaltyOffense", "penaltyDefense"]) {
    for (const offenseHome of [true, false]) for (const s of crowdReaction(kind, { offenseHome }).shots) assert.ok(has(s.clip), s.clip);
  }
});
