import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FORMATIONS, CONCEPTS, TERMINOLOGIES, MOTION_WORD, buildCall, sheetCall, fitPlayName, motionMen, motionAllowed } from "../qb/js/sim/offense.js";
import { callClipGroups, callWords, qbIds, BARK_CLIPS, HARD_COUNT_IDS, FIRST_HUT_IDS } from "../qb/js/audio/lexicon.js";
import { planCall, crowdTarget, crowdReaction, estimateCallDuration, estimateRelayDuration, intensityTier, relayId, tierClip, HUDDLE, RADIO, TIER } from "../qb/js/audio/plan.js";
import { PLAYBOOK_CALLS, PLAYBOOK_PLAYS } from "./qb-audio/playbooks.mjs";
import { callTokens, relayTokens } from "../qb/js/app/call-flow.js";
import { PLAYBOOKS, PLAYBOOK_ORDER, bookSetup, bookPackages, bookConceptName, pickBookPlay, formationWord } from "../qb/js/sim/playbooks.js";
import { AUDIBLE_PLAYS, CODE_BOOKS, codeFor, killWord } from "../qb/js/sim/audible-codes.js";
import { createSnap, command, step, readyToSnap, DT } from "../qb/js/sim/engine.js";
import { buildScenario, snapSetup, recordSnap } from "../qb/js/sim/game.js";
import { KNOBS } from "../qb/js/sim/knobs.js";
import { createRng } from "../qb/js/sim/rng.js";
import { situationCard, callCard, progressionCard, wristBlock, snapPlayName as panelSnapPlayName } from "../qb/js/ui/panels.js";
import { createSnapFlow, snapPlayName, wristbandRows } from "../qb/js/app/snap-flow.js";
import { unpack } from "../qb/js/app/first-snaps.js";
import { drawFirst } from "./qb-sim/build-first-snaps.mjs";
import { dailyRequest } from "../qb/js/app/daily-request.js";
import { RAW_SITUATIONS } from "../qb/js/sim/situations-data.js";
import { getSituation, startSituation } from "../qb/js/sim/situations.js";
import { callProfile } from "../qb/js/app/situations-flow.js";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const audioDir = path.join(root, "qb", "audio");
const manifest = JSON.parse(fs.readFileSync(path.join(audioDir, "manifest.json"), "utf8"));
const has = (id) => id in manifest.clips;
const dur = (id) => manifest.clips[id].d;

// The first load (what load() waits for), then fetched after it: the QB's
// huddle relay and the hot-tier takes.
const FIRST_LOAD = { sfx: 1, coach: 1, qb: 1, crowd: 1 };
const RELAY = { relay: 1 };
const LATE = { "coach-hot": 1, "qb-hot": 1 };
const MB = 1024 * 1024;

test("sprites exist, match the manifest and stay small", () => {
  let first = 0;
  let late = 0;
  let relay = 0;
  for (const [name, meta] of Object.entries(manifest.sprites)) {
    const file = path.join(audioDir, meta.url);
    assert.ok(fs.existsSync(file), `${meta.url} missing`);
    assert.equal(fs.statSync(file).size, meta.bytes, `${meta.url} size differs from the manifest: rebuild`);
    assert.ok(name in FIRST_LOAD || name in RELAY || name in LATE, `unknown sprite ${name}`);
    if (name in FIRST_LOAD) first += meta.bytes;
    else if (name in RELAY) relay += meta.bytes;
    else late += meta.bytes;
  }
  assert.ok(first < 1.7 * MB, `first-load audio grew to ${(first / MB).toFixed(2)} MB`);
  assert.ok(late < 1.2 * MB, `hot-tier audio grew to ${(late / MB).toFixed(2)} MB`);
  assert.ok(relay < 0.8 * MB, `huddle relay audio grew to ${(relay / MB).toFixed(2)} MB`);
  for (const [id, c] of Object.entries(manifest.clips)) {
    assert.ok(manifest.sprites[c.sprite], `${id}: unknown sprite`);
    assert.ok(c.d > 0 && c.s > 0, `${id}: bad offsets`);
    assert.equal(id.includes("@"), c.sprite in LATE, `${id}: tier takes belong in the hot sprites, and only they do`);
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

test("the full call (the fullCall option) uses only words both voices have", () => {
  const relayHas = (id) => has(relayId(id));
  let calls = 0;
  for (const fk of Object.keys(FORMATIONS)) {
    for (const concept of Object.keys(CONCEPTS)) {
      for (const slide of [1, -1]) {
        const books = [null, ...Object.keys(PLAYBOOKS).flatMap((id) => [bookSetup(id, null), bookSetup(id, { name: null, condensed: true })])];
        for (const book of books) {
          for (const system of book ? ["westCoast"] : ["westCoast", "coryell", "airRaid"]) {
            const call = buildCall({ formation: fk, dir: slide, concept, kill: "stick", slide, count: 1, system, book, full: true });
            calls++;
            assert.deepEqual(callClipGroups(call, has, { down: 1, togo: 10 }).missing, [], `coach: ${fk} ${concept} ${book ? book.id : system}`);
            assert.deepEqual(callClipGroups(call, relayHas).missing, [], `QB relay: ${fk} ${concept} ${book ? book.id : system}`);
          }
        }
      }
    }
  }
  assert.ok(calls > 5000);
});

test("the coach can read every playbook's example calls and play names", () => {
  for (const c of PLAYBOOK_CALLS) assert.deepEqual(callClipGroups(c, has).missing, [], c);
  for (const [book, plays] of Object.entries(PLAYBOOK_PLAYS)) {
    for (const p of plays) assert.deepEqual(callClipGroups(p.replace(/[()]/g, ""), has).missing, [], `${book}: ${p}`);
  }
});

test("the coach can say every playbook's word for every formation, to either side", () => {
  for (const book of PLAYBOOK_ORDER) {
    for (const formation of Object.keys(FORMATIONS)) {
      const word = formationWord(book, formation);
      for (const side of ["Right", "Left"]) {
        const text = /\b(Right|Left)\b/.test(word) ? word.replace(/\b(Right|Left)\b/, side) : `${word} ${side}`;
        assert.deepEqual(callClipGroups(text, has).missing, [], `${book}: ${text}`);
      }
    }
  }
});

test("the sheet call (a coach's call from his play sheet) uses only words both voices have", () => {
  const relayHas = (id) => has(relayId(id));
  // Runs by every name a book uses, tags by every route word a sheet offers.
  const RUN_NAMES = ["Inside Zone", "Wide Zone", "Outside Zone", "Stretch", "Duo", "Power", "Counter", "Draw"];
  const TAG_WORDS = ["Go", "Post", "Slant", "Seam", "Out", "Wheel", "Swing"];
  const missing = new Set();
  let calls = 0;
  const check = (tokens, label) => {
    calls++;
    for (const [voice, ok] of [["coach", has], ["relay", relayHas]]) {
      for (const w of callClipGroups(tokens, ok, { down: 1, togo: 10 }).missing) missing.add(`${voice}: "${w}" (${label})`);
    }
  };
  for (const id of PLAYBOOK_ORDER) {
    const book = bookSetup(id, null);
    for (const formation of Object.keys(FORMATIONS)) {
      const men = motionMen(formation);
      const motions = [null];
      for (const type of Object.keys(MOTION_WORD)) {
        if (!motionAllowed(formation, type)) continue;
        motions.push({ label: (type === "shift" ? men.shift : men.motion).label, type });
      }
      const labels = FORMATIONS[formation].skill.map((sk) => sk.label);
      for (const dir of [1, -1]) {
        for (const motion of motions) {
          const base = { book, formation, dir, motion };
          for (const name of RUN_NAMES) for (const side of [1, -1]) check(sheetCall({ ...base, play: name, run: { side } }), `${id} ${formation} ${name}`);
          for (const p of PLAYBOOKS[id].plays) {
            if (p.type === "run") continue;
            check(sheetCall({ ...base, play: p.name }), `${id} ${formation} ${p.name}`);
            for (const slide of [1, -1]) {
              for (const count of [5, 6, 7, 8]) check(sheetCall({ ...base, play: p.name, protection: { slide, count } }), `${id} ${formation} ${p.name} ${count}-man`);
              check(sheetCall({ ...base, play: p.name, protection: { slide, count: 5, scat: true } }), `${id} ${formation} ${p.name} scat`);
            }
          }
        }
        // Tags: any man on the field, any route word.
        const pass = PLAYBOOKS[id].plays.find((p) => p.type === "dropback" || p.type === "quick");
        for (const label of labels) for (const word of TAG_WORDS) check(sheetCall({ book, formation, dir, play: pass.name, protection: { slide: dir, count: 6 }, tag: `${label} ${word}` }), `${id} ${formation} tag ${label} ${word}`);
      }
    }
  }
  assert.ok(calls > 20000, `${calls} calls`);
  assert.deepEqual([...missing].slice(0, 12), [], `${missing.size} words without a clip`);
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

test("QB lines exist for every bark, count and Mike", () => {
  for (const id of [...Object.values(BARK_CLIPS), ...HARD_COUNT_IDS, ...FIRST_HUT_IDS]) assert.ok(has(id), id);
  for (const n of [91, 97, 93, 99, 24, 21, 32, 43, 54, 50, 56, 26, 38]) assert.ok(has(qbIds.mike(n)), `mike ${n}`);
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
    assert.ok(plan.segments[i].at >= a.at + a.dur - 1e-3, "segments overlap");
  }
  assert.ok(plan.closeAt >= plan.segments.at(-1).at + plan.segments.at(-1).dur);
  assert.ok(plan.duration > 4 && plan.duration < 12, `call runs ${plan.duration}s`);
  const est = estimateCallDuration(call, { down: 3 });
  assert.ok(Math.abs(est - plan.duration) / plan.duration < 0.5, `estimate ${est} vs ${plan.duration}`);
  const same = planCall(call, { has, dur }, { down: 3, togo: 6 }, () => 0);
  assert.equal(same.duration, plan.duration);
});

test("the QB's huddle relay covers the coach's vocabulary, down and distance aside", () => {
  if (!manifest.sprites.relay) return;
  for (const [id, c] of Object.entries(manifest.clips)) {
    if (!id.startsWith("c.") || id.includes("@") || /^c\.(down|togo)\./.test(id)) continue;
    assert.ok(has(relayId(id)), relayId(id));
    assert.equal(manifest.clips[relayId(id)].sprite, "relay");
  }
});

test("relay plan: the coach's words in the QB's clips, read quickly with no squelch", () => {
  const call = buildCall({ formation: "gunTrips", dir: 1, concept: "stick", kill: "verts", slide: 1, count: 2, system: "westCoast" });
  const coachWords = (id) => has(id) && id.startsWith("c.") && !id.includes("@");
  // Made-up relay clips: the coach's, 10% shorter.
  const rHas = (id) => id.startsWith("r.") && coachWords(`c.${id.slice(2)}`);
  const rDur = (id) => dur(`c.${id.slice(2)}`) * 0.9;
  const radio = planCall(call, { has: coachWords, dur }, {}, () => 0);
  const huddle = planCall(call, { has: rHas, dur: rDur, clipId: relayId }, {}, () => 0, HUDDLE);
  assert.deepEqual(huddle.missing, []);
  assert.deepEqual(huddle.segments.map((s) => s.id), radio.segments.map((s) => relayId(s.id)));
  assert.equal(huddle.segments[0].at, 0);
  const words = huddle.segments.reduce((s, x) => s + x.dur, 0);
  assert.ok(huddle.duration >= words && huddle.duration < radio.duration);
  assert.ok(Math.abs(huddle.duration - words - (huddle.segments.length - 1) * HUDDLE.wordGap) < 1.5, "gaps stay short");
  const est = estimateRelayDuration(call);
  assert.ok(est > 0 && Math.abs(est - huddle.duration) / huddle.duration < 0.6, `estimate ${est} vs ${huddle.duration}`);
});

test("the huddle relay reads relayTokens' call words, at about the caption relay's pace", () => {
  if (!manifest.sprites.relay) return;
  const callWordsOnly = (toks) => toks.filter((t) => t.kind !== "count" && t.kind !== "break");
  const secs = [];
  for (const formation of Object.keys(FORMATIONS)) {
    for (const concept of Object.keys(CONCEPTS)) {
      const call = buildCall({ formation, dir: 1, concept, kill: "verts", slide: 1, count: 2, system: "westCoast" });
      for (const tokens of [relayTokens(callTokens(call), 2), relayTokens(callTokens(call, { headsetCut: true }), 1)]) {
        const plan = planCall(callWordsOnly(tokens), { has, dur, clipId: relayId }, {}, () => 0.5, HUDDLE);
        assert.deepEqual(plan.missing, [], `${formation} ${concept}`);
        assert.ok(plan.segments.every((s) => s.id.startsWith("r.")));
        secs.push(plan.duration);
      }
    }
  }
  secs.sort((a, b) => a - b);
  const median = secs[secs.length >> 1];
  assert.ok(median > 2 && median < 4.5, `median relay ${median.toFixed(2)}s`);
});

test("audible clip ids: a slug of the code word", () => {
  assert.equal(qbIds.code("Blue 80"), "q.code.blue-80");
  assert.equal(qbIds.code("X-ray"), "q.code.x-ray");
  assert.equal(qbIds.killWord("Can"), "q.killword.can");
});

test("once the codes are recorded, every playbook's kill word and live codes have clips, both tiers", () => {
  if (!Object.keys(manifest.clips).some((id) => id.startsWith("q.code."))) return;
  for (const book of Object.keys(CODE_BOOKS)) {
    const ids = [qbIds.killWord(killWord(book)), ...AUDIBLE_PLAYS.map((p) => qbIds.code(codeFor(book, p)))];
    for (const id of ids) for (const t of ["", "@1"]) assert.ok(has(id + t), `${book}: ${id + t}`);
  }
});

test("every voice clip has a hot-tier take, and the snap lines a max one", () => {
  const base = Object.keys(manifest.clips).filter((id) => /^[cq]\./.test(id) && !id.includes("@"));
  assert.ok(base.length > 600);
  for (const id of base) assert.ok(has(`${id}@1`), `${id}@1`);
  for (const id of [...HARD_COUNT_IDS, ...FIRST_HUT_IDS, "q.hut", "q.hut.2", "q.hut.3", "q.set"]) assert.ok(has(`${id}@2`), `${id}@2`);
});

test("intensity tier by situation: early downs normal, big downs hot, the snap max", () => {
  assert.equal(intensityTier({ down: 1 }), TIER.normal);
  assert.equal(intensityTier({ down: 2, togo: 8 }), TIER.normal);
  for (const s of [{ down: 3 }, { down: 4 }, { down: 1, redZone: true }, { down: 1, goal: true }, { down: 2, twoMinute: true }, { down: 1, hurryUp: true }, { down: 1, lateClose: true }]) {
    assert.equal(intensityTier(s), TIER.hot, JSON.stringify(s));
  }
  for (const s of [{ down: 1, hardCount: true }, { down: 2, lastSecond: true }, { down: 3, playClock: 2 }]) assert.equal(intensityTier(s), TIER.max, JSON.stringify(s));
  assert.equal(intensityTier({ down: 1, playClock: 12 }), TIER.normal);
  assert.equal(intensityTier({ down: 1, playClock: null }), TIER.normal);
});

test("tier takes fall back to the next lower tier that was rendered", () => {
  const ids = new Set(["c.stick", "c.stick@1", "q.hut", "q.hut@2"]);
  const h = (id) => ids.has(id);
  assert.equal(tierClip("c.stick", 0, h), "c.stick");
  assert.equal(tierClip("c.stick", 1, h), "c.stick@1");
  assert.equal(tierClip("c.stick", 2, h), "c.stick@1");
  assert.equal(tierClip("q.hut", 1, h), "q.hut");
  assert.equal(tierClip("q.hut", 2, h), "q.hut@2");
  assert.equal(tierClip("c.gun", 2, h), "c.gun");
});

test("call plan: a hotter tier plays the tier's takes and times the call by them", () => {
  const call = buildCall({ formation: "gunTrips", dir: 1, concept: "stick", kill: "verts", slide: 1, count: 2, system: "westCoast" });
  // The manifest's normal takes only, plus a made-up hot take of every clip, 20% shorter.
  const normal = (id) => has(id) && !id.includes("@");
  const base = planCall(call, { has: normal, dur }, { down: 3, togo: 6 }, () => 0);
  const hotHas = (id) => normal(id) || (id.endsWith("@1") && normal(id.slice(0, -2)));
  const hotDur = (id) => (id.endsWith("@1") ? dur(id.slice(0, -2)) * 0.8 : dur(id));
  const hot = planCall(call, { has: hotHas, dur: hotDur }, { down: 3, togo: 6, tier: TIER.hot }, () => 0);
  assert.deepEqual(hot.missing, []);
  assert.ok(hot.segments.every((s) => s.id.endsWith("@1")));
  assert.deepEqual(hot.segments.map((s) => s.id.slice(0, -2)), base.segments.map((s) => s.id));
  assert.ok(hot.duration < base.duration);
  assert.deepEqual(planCall(call, { has: hotHas, dur: hotDur }, { down: 3, togo: 6 }, () => 0).segments, base.segments);
  // Before the hot sprite decodes, the normal takes play and set the timing.
  const notYet = planCall(call, { has: hotHas, hasTake: normal, dur: hotDur }, { down: 3, togo: 6, tier: TIER.hot }, () => 0);
  assert.deepEqual(notYet.segments, base.segments);
  assert.equal(notYet.duration, base.duration);
});

test("checked calls (Kill → / Audible →) strip the check prefix in callParts and have full coach + relay clips across all books", () => {
  for (const [bookId, concept, expected, formation] of [
    ["mccarthy", "slantFlat", "Dragon", null],
    ["mccarthy", "verts", "All-Go", null],
    ["shanahan", "drive", "Shallow", null],
    ["shanahan", "paBoot", "Boot Keeper", null],
    ["shanahan", "rbScreen", "RB Screen", "gunTrey"],
    ["mcvay", "leakShot", "Leak Shot", "gunTrips"],
    ["mcvay", "leakShot", "13 Leak Shot", "tight13"],
    ["reid", "mesh", "Mesh", "gunTrips"],
    ["reid", "mesh", "Bunch Mesh", "gunBunch"],
    ["johnson", "paBoot", "Boot Flood", null],
  ]) {
    const play = PLAYBOOKS[bookId].plays[0];
    const fk = formation || play.formations[0];
    const book = bookSetup(bookId, play, fk);
    for (const flags of [{ killed: true }, { audibled: true }]) {
      const call = buildCall({ formation: fk, dir: 1, concept, kill: "smash", slide: 1, count: 1, book, ...flags });
      const prefix = flags.killed ? "Kill → " : "Audible → ";
      assert.ok(call.some((t) => t.text === `${prefix}${expected}`), `${bookId} ${concept} (${fk}): ${call.map((t) => t.text).join(" | ")}`);
      assert.deepEqual(callClipGroups(call, has).missing, [], `${bookId} ${concept} (${fk}) coach clips`);
      const relay = relayTokens(callTokens(call), 1).filter((t) => t.kind !== "count" && t.kind !== "break");
      const speakWant = expected.replace(/^13\b/, "one three").replace(/-/g, " ");
      assert.ok(relay.some((t) => t.text === `${prefix}${expected}` && t.speak === speakWant));
      assert.deepEqual(callClipGroups(relay, (id) => has(relayId(id))).missing, [], `${bookId} ${concept} (${fk}) relay clips`);
    }
  }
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

test("Shift wording appears if and only if a man shifts across every book, formation, motion, concept, line check, and call surface, with coach and relay clips for every call", () => {
  const relayHas = (id) => has(relayId(id));
  const hasShift = (text) => /\bShift\b/i.test(text);
  const callText = (tokens) => tokens.map((t) => t.text).join(" | ");
  const allForms = Object.keys(FORMATIONS);
  const allConcepts = Object.keys(CONCEPTS);
  const allMotions = [null, "jet", "across", "return", "orbit", "shift"];

  // Minimal DOM stub so situationCard and callCard run directly in Node.
  const prevDoc = globalThis.document;
  const prevNode = globalThis.Node;
  class FakeNode {
    constructor(tag, text = "") {
      this.tag = tag;
      this.textContent = text;
      this.className = "";
      this.children = [];
      this.dataset = {};
      this.style = { setProperty() {} };
    }
    setAttribute() {}
    addEventListener() {}
    append(...nodes) { this.children.push(...nodes); }
    textAll() { return this.textContent + this.children.map((c) => c.textAll()).join(" "); }
  }
  globalThis.Node = FakeNode;
  globalThis.document = {
    createElement: (tag) => new FakeNode(tag),
    createTextNode: (text) => new FakeNode("#text", text),
  };

  let callsChecked = 0;
  let surfacesChecked = 0;
  const assertAudio = (tokens, label) => {
    const coachMiss = callClipGroups(tokens, has, { down: 3, togo: 7 }).missing;
    assert.deepEqual(coachMiss, [], `missing coach clip (${label}): ${callText(tokens)}`);
    const relayDirect = callClipGroups(tokens, relayHas).missing;
    assert.deepEqual(relayDirect, [], `missing relay clip (${label}): ${callText(tokens)}`);
  };

  try {
    // 1. Playbook builders: bookPackages, pickBookPlay (normal, fourMin, non-urgent/urgent twoMin, chase), bookSetup, bookConceptName, sheetCall.
    for (const bookId of PLAYBOOK_ORDER) {
      const book = PLAYBOOKS[bookId];
      const isShiftBook = book.mechanics.includes("shiftSystem");
      for (const pkg of bookPackages(bookId)) {
        surfacesChecked++;
        const raw = book.plays.find((p) => p.concept === pkg.p1 && p.type === pkg.play.type && p.formations.includes(pkg.formation));
        const undecidedShift = !pkg.play.motion && isShiftBook && motionAllowed(pkg.formation, "shift");
        const want = (pkg.play.motion === "shift" || undecidedShift) && !!(raw && hasShift(raw.name));
        assert.equal(hasShift(pkg.play.name), want, `bookPackages ${bookId}/${pkg.formation}/${pkg.play.name}`);
      }
      const rng = createRng(`shift-word-audit:${bookId}`);
      for (let i = 0; i < 40; i++) {
        for (const sit of [
          { daily: true, down: (i % 3) + 1, togo: 7, los: 40, ballX: 160 / 6, runCredibility: 0.6 },
          { daily: true, down: 2, togo: 6, los: 45, ballX: 160 / 6, clock: "3:00", runCredibility: 0.6, situationCall: { mode: "fourMin", timeouts: 3 } },
          { daily: true, down: 1, togo: 10, los: 35, ballX: 160 / 6, clock: "1:35", runCredibility: 0.5, situationCall: { mode: "twoMin", timeouts: 2, need: "td" } },
          { daily: true, down: 2, togo: 8, los: 45, ballX: 160 / 6, clock: "0:35", runCredibility: 0.5, situationCall: { mode: "twoMin", timeouts: 0, urgent: true } },
          { daily: true, down: 3, togo: 8, los: 40, ballX: 160 / 6, clock: "1:10", runCredibility: 0.5, situationCall: { mode: "chase", timeouts: 1, need: "td" } },
        ]) {
          const picked = pickBookPlay(rng, bookId, sit, {});
          surfacesChecked++;
          const sc = sit.situationCall;
          const clockStatic = !!(sc && ((sc.mode === "twoMin" && sit.clock === "0:35") || sc.urgent));
          const mayShift = !clockStatic && (picked.play.motion === "shift" || (!picked.play.motion && isShiftBook && motionAllowed(picked.formation, "shift")));
          if (!mayShift) {
            assert.ok(!hasShift(picked.play.name), `pickBookPlay non-shift said Shift: ${bookId}/${picked.formation}/${picked.play.name}`);
          }
          // End-to-end game path: buildScenario -> snapSetup -> createSnap with setup.motion undefined -> presnap step.
          if (bookId === "johnson" && i < 12) {
            const scen = buildScenario(createRng(`e2e:${bookId}:${i}:${sit.clock || "norm"}`), sit, KNOBS, { book: bookId });
            const fakeGame = { mode: "practice", knobs: KNOBS, options: { playbook: bookId }, stats: { att: 0, comp: 0, yds: 0, td: 0, ints: 0, sacks: 0 }, snaps: [], index: 0, total: 10, runCred: 0.5, formationsUsed: {}, used: {} };
            const su = snapSetup(fakeGame, scen);
            const s = createSnap({ ...su, auto: true });
            const actualShift = !!(s.motionMan && s.motionType === "shift");
            const txt = callText(s.call);
            assert.equal(hasShift(txt), actualShift, `e2e call ${sit.clock || "norm"} i=${i} motion=${s.motionType}: ${txt}`);
            assertAudio(s.call, `e2e ${sit.clock || "norm"} i=${i}`);
            const radio = callTokens(s.call);
            const relay = relayTokens(radio, s.snapCount).filter((t) => t.kind !== "count" && t.kind !== "break");
            assert.equal(hasShift(callText(radio)), actualShift, `e2e radio ${i}`);
            assert.equal(hasShift(callText(relay)), actualShift, `e2e relay ${i}`);
            const fakeApp = { state: s, scenario: scen, game: fakeGame, callTyped: true };
            const sitTxt = situationCard(fakeApp).textAll();
            const stripTxt = callCard(fakeApp).textAll();
            const progTxt = progressionCard(fakeApp).textAll();
            assert.equal(hasShift(stripTxt), actualShift, `e2e callCard ${i}: ${stripTxt}`);
            const rawBookPlay = book.plays.find((p) => p.concept === s.concept);
            const rawHasShift = !!(rawBookPlay && scen.play && fitPlayName(rawBookPlay.name, {}) === fitPlayName(scen.play.name, {}) && hasShift(rawBookPlay.name));
            if (!actualShift) assert.ok(!hasShift(sitTxt), `e2e situationCard non-shift said Shift: ${sitTxt}`);
            else if (rawHasShift) assert.ok(hasShift(sitTxt), `e2e situationCard shift dropped Shift: ${sitTxt}`);
            assert.ok(!hasShift(progTxt), `e2e progressionCard leaked Shift: ${progTxt}`);
            // Step presnap after "set": SHIFT! bark, 1.0 s lockout, and revealUntil fire iff a man actually shifts.
            command(s, { type: "set" });
            for (let t = 0; t < 480 && !readyToSnap(s); t++) step(s, DT);
            assert.ok(readyToSnap(s), `e2e presnap never ready (${i})`);
            const shiftLogs = (s.events || []).filter((e) => e.kind === "shift" || /\bshift!/i.test(e.text || ""));
            assert.equal(!!s.shifts, actualShift, `e2e shifts count (${i}, motion=${s.motionType})`);
            assert.equal(shiftLogs.length > 0, actualShift, `e2e SHIFT! bark (${i}, motion=${s.motionType})`);
            assert.equal(s.shiftT !== undefined, actualShift, `e2e shiftT lockout (${i}, motion=${s.motionType})`);
            assert.equal((s.revealUntil || 0) > 0, actualShift, `e2e revealUntil (${i}, motion=${s.motionType})`);
            s.result = { kind: "incomplete", yards: 0 };
            const rec = recordSnap(fakeGame, scen, s);
            assert.ok(!hasShift(rec.concept), `e2e recordSnap leaked Shift: ${rec.concept}`);
            surfacesChecked += 6;
          }
        }
      }
      // Explicitly verify FOUR_MIN_PASSES Johnson ucDoubles preserves Shift when shifting and strips when not.
      if (bookId === "johnson") {
        let pickedFourMin = null;
        for (let k = 0; k < 200 && !pickedFourMin; k++) {
          const picked = pickBookPlay(createRng(`fourmin-shift:${k}`), "johnson", { down: 2, togo: 6, los: 45, clock: "3:00", situationCall: { mode: "fourMin", timeouts: 3 } }, {});
          if (picked.formation === "ucDoubles" && picked.p1 === "slantFlat") pickedFourMin = picked;
        }
        assert.ok(pickedFourMin && hasShift(pickedFourMin.play.name), `fourMin ucDoubles undecided should keep Shift: ${pickedFourMin && pickedFourMin.play.name}`);
        let sawShiftYes = false;
        let sawShiftNo = false;
        const bs = bookSetup("johnson", pickedFourMin.play, pickedFourMin.formation);
        for (let seed = 1; seed <= 80 && !(sawShiftYes && sawShiftNo); seed++) {
          const s = createSnap({ seed, los: 45, ballX: 160 / 6, dir: 1, down: 2, togo: 6, formation: pickedFourMin.formation, concept: pickedFourMin.p1, kill: pickedFourMin.p2, coverage: "cover3", knobs: KNOBS, book: bs, auto: true });
          const actual = !!(s.motionMan && s.motionType === "shift");
          const fakeApp = { state: s, scenario: { down: 2, togo: 6, los: 45, play: pickedFourMin.play, tip: null }, game: { mode: "practice" }, callTyped: true };
          const sitTxt = situationCard(fakeApp).textAll();
          assert.equal(hasShift(sitTxt), actual, `fourMin ucDoubles situationCard (${actual}): ${sitTxt}`);
          assert.equal(hasShift(callText(s.call)), actual, `fourMin ucDoubles call (${actual}): ${callText(s.call)}`);
          if (actual) sawShiftYes = true;
          else sawShiftNo = true;
        }
        assert.ok(sawShiftYes && sawShiftNo, `fourMin ucDoubles exercised both directions (yes=${sawShiftYes}, no=${sawShiftNo})`);
      }
      for (const ck of allConcepts) {
        for (const fk of allForms) {
          surfacesChecked++;
          assert.ok(!hasShift(bookConceptName(bookId, ck, { formation: fk })), `bookConceptName without shift said Shift: ${bookId}/${ck}/${fk}`);
        }
      }
      for (const play of book.plays) {
        for (const fk of allForms) {
          for (const mt of allMotions) {
            if (mt && !motionAllowed(fk, mt)) continue;
            const mm = mt ? motionMen(fk)[mt === "shift" ? "shift" : "motion"] : null;
            if (mt && !mm) continue;
            const p = { ...play, motion: mt };
            const bs = bookSetup(bookId, p, fk);
            surfacesChecked++;
            const wantSetupShift = (mt === "shift" || (!mt && isShiftBook && motionAllowed(fk, "shift"))) && hasShift(play.name);
            assert.equal(hasShift(bs.playName), wantSetupShift, `bookSetup ${bookId}/${fk}/${play.name}/${mt}: ${bs.playName}`);
            for (const [ck, cn] of Object.entries(bs.conceptNames)) {
              assert.ok(!hasShift(cn), `bookSetup.conceptNames ${bookId}/${fk}/${ck}: ${cn}`);
            }
            const mot = mm ? { label: mm.label, type: mt } : null;
            const sc = sheetCall({
              book: bs, formation: fk, dir: 1, motion: mot, shift: mt === "shift", play: play.name,
              ...(play.type === "run" ? { run: { side: 1 } } : { protection: { slide: 1, count: 6 } }),
            });
            callsChecked++;
            assert.equal(hasShift(callText(sc)), mt === "shift", `sheetCall ${bookId}/${fk}/${play.name}/${mt}: ${callText(sc)}`);
            assertAudio(sc, `sheetCall ${bookId}/${fk}/${play.name}/${mt}`);
          }
        }
      }
    }

    // 2. Engine createSnap + rebuildCall + every check at the line + radio/relay tokens + situationCard/callCard.
    for (const bookId of PLAYBOOK_ORDER) {
      const bookObj = PLAYBOOKS[bookId];
      for (const fk of allForms) {
        for (const concept of allConcepts) {
          const bookPlay = bookObj.plays.find((p) => p.concept === concept) || null;
          const kill = concept === "slantFlat" ? "stick" : "slantFlat";
          const aud = concept === "slantFlat" ? "verts" : "slantFlat";
          for (const mt of allMotions) {
            if (mt && !motionAllowed(fk, mt)) continue;
            const playObj = bookPlay
              ? { name: fitPlayName(bookPlay.name, { formation: fk, motion: mt, shift: mt === "shift" }), type: bookPlay.type, condensed: !!bookPlay.condensed, motion: mt }
              : null;
            const book = bookSetup(bookId, bookPlay ? { ...bookPlay, motion: mt } : null, fk);
            const s = createSnap({
              seed: 42, los: 35, ballX: 160 / 6, dir: 1, down: 1, togo: 10,
              formation: fk, concept, kill, coverage: "cover3", knobs: KNOBS,
              book, motion: mt ? { type: mt } : null,
              fullCall: true, protectionCalls: true, auto: true,
            });
            const actualShift = !!(s.motionMan && s.motionType === "shift");
            const checkAllSurfaces = (stage) => {
              const label = `${bookId}/${fk}/${concept}/${mt || "static"}/${stage}`;
              const txt = callText(s.call);
              callsChecked++;
              assert.equal(hasShift(txt), actualShift, `engine call ${label}: ${txt}`);
              assertAudio(s.call, `engine ${label}`);
              // Radio + huddle relay token lists
              const radio = callTokens(s.call);
              const relay = relayTokens(radio, s.snapCount).filter((t) => t.kind !== "count" && t.kind !== "break");
              surfacesChecked += 2;
              assert.equal(hasShift(callText(radio)), actualShift, `radio tokens ${label}`);
              assert.equal(hasShift(callText(relay)), actualShift, `relay tokens ${label}`);
              assert.deepEqual(callClipGroups(relay, relayHas).missing, [], `relay token clips ${label}`);
              // Play card + call strip DOM output
              const fakeApp = {
                state: s,
                scenario: { down: s.down, togo: s.togo, los: s.los, play: playObj, tip: null },
                game: { mode: "practice" },
                callTyped: true,
              };
              const sitCard = situationCard(fakeApp).textAll();
              const stripCard = callCard(fakeApp).textAll();
              surfacesChecked += 2;
              if (!actualShift) assert.ok(!hasShift(sitCard), `situationCard non-shift said Shift (${label}): ${sitCard}`);
              assert.equal(hasShift(stripCard), actualShift, `callCard ${label}: ${stripCard}`);
            };
            checkAllSurfaces("init");
            if (command(s, { type: "slide", value: -1 })) checkAllSurfaces("slide");
            const offLine = s.defense.find((d) => d.role === "MIKE" || d.role === "WILL");
            if (offLine && command(s, { type: "mike", id: offLine.id })) checkAllSurfaces("mike");
            const blocker = s.offense.find((p) => p.pos === "RB" || p.pos === "TE");
            if (blocker && command(s, { type: "protect", id: blocker.id })) checkAllSurfaces("protect");
            if (command(s, { type: "maxProtect", on: true })) checkAllSurfaces("maxProtect");
            if (command(s, { type: "maxProtect", on: false })) checkAllSurfaces("maxProtectOff");
            if (command(s, { type: "shift" })) checkAllSurfaces("lineShift");
            if (command(s, { type: "kill" })) checkAllSurfaces("kill");
            if (command(s, { type: "audible", concept: aud })) checkAllSurfaces("audible");
          }
        }
      }
    }

    // 3. Non-book terminologies (westCoast, coryell, airRaid) across every formation, motion/shift, concept, and check state.
    for (const system of ["westCoast", "coryell", "airRaid"]) {
      for (const fk of allForms) {
        for (const concept of allConcepts) {
          for (const mt of allMotions) {
            if (mt && !motionAllowed(fk, mt)) continue;
            const mm = mt ? motionMen(fk)[mt === "shift" ? "shift" : "motion"] : null;
            if (mt && !mm) continue;
            const mot = mm ? { label: mm.label, type: mt } : null;
            for (const flags of [{ full: false }, { full: true }, { killed: true, full: true }, { audibled: true, full: true }]) {
              const call = buildCall({
                formation: fk, dir: 1, concept, kill: concept === "stick" ? "smash" : "stick",
                slide: 1, motion: mot, shift: mt === "shift", count: 1, system, ...flags,
              });
              callsChecked++;
              assert.equal(hasShift(callText(call)), mt === "shift", `buildCall ${system}/${fk}/${concept}/${mt}: ${callText(call)}`);
              assertAudio(call, `buildCall ${system}/${fk}/${concept}/${mt}`);
            }
          }
        }
      }
    }
  } finally {
    globalThis.document = prevDoc;
    globalThis.Node = prevNode;
  }

  assert.ok(callsChecked >= 100000, `expected >= 100,000 calls checked, got ${callsChecked}`);
  assert.ok(surfacesChecked >= 300000, `expected >= 300,000 call surfaces checked, got ${surfacesChecked}`);
});

test("every surface including the wristband takes the play name from what the snap actually does across all shipped first snaps and every NFL situation opening in each terminology", async () => {
  assert.equal(panelSnapPlayName, snapPlayName, "situationCard and wristband must share one snapPlayName function");

  const relayHas = (id) => has(relayId(id));
  const hasShift = (text) => /\bShift\b/i.test(text);
  const callText = (tokens) => tokens.map((t) => t.text).join(" | ");
  const terminologyKeys = ["book", ...Object.keys(TERMINOLOGIES)];
  assert.deepEqual(terminologyKeys, ["book", "westCoast", "coryell", "airRaid"]);

  const prevDoc = globalThis.document;
  const prevNode = globalThis.Node;
  class FakeNode {
    constructor(tag, text = "") {
      this.tag = tag;
      this.textContent = text;
      this.className = "";
      this.children = [];
      this.dataset = {};
      this.style = { setProperty() {} };
    }
    setAttribute() {}
    addEventListener() {}
    append(...nodes) { this.children.push(...nodes); }
    textAll() { return this.textContent + this.children.map((c) => c.textAll()).join(" "); }
    findTag(tag) {
      if (this.tag === tag) return this;
      for (const c of this.children) {
        const hit = c.findTag(tag);
        if (hit) return hit;
      }
      return null;
    }
    findAllTags(tag, out = []) {
      if (this.tag === tag) out.push(this);
      for (const c of this.children) c.findAllTags(tag, out);
      return out;
    }
  }
  globalThis.Node = FakeNode;
  globalThis.document = {
    createElement: (tag) => new FakeNode(tag),
    createTextNode: (text) => new FakeNode("#text", text),
  };

  const expectedPlayLabel = (bookId, sc, s) => {
    const actualMotion = s.motionMan ? s.motionType : null;
    const ctx = { formation: s.formation, motion: actualMotion, shift: actualMotion === "shift" };
    if (sc && sc.play && !s.killed && !s.audibled) {
      const bp = PLAYBOOKS[bookId].plays.find((p) => p.concept === s.concept);
      const raw = bp && fitPlayName(bp.name, {}) === fitPlayName(sc.play.name, {}) ? bp.name : sc.play.name;
      return fitPlayName(raw, ctx);
    }
    return fitPlayName((s.book && s.book.conceptNames && s.book.conceptNames[s.concept]) || CONCEPTS[s.concept].name, { formation: s.formation });
  };

  const assertWristband = (label, bookId, s, sc, cardLabel) => {
    const wb = wristbandRows(s, sc);
    assert.equal(wb.rows.length, 6, `${label}: wristband must have 6 tiles`);
    const nums = wb.rows.map((r) => r.num);
    assert.equal(new Set(nums).size, 6, `${label}: wristband tile numbers must be distinct`);
    for (let i = 1; i < nums.length; i++) assert.ok(nums[i - 1] < nums[i], `${label}: wristband rows sorted by tile number`);

    const reals = wb.rows.filter((r) => r.real);
    assert.equal(reals.length, 1, `${label}: wristband must have exactly one real tile`);
    const realRow = reals[0];
    assert.equal(realRow.num, wb.num, `${label}: wristband num must match real tile`);
    assert.equal(realRow.name, cardLabel, `${label}: real wristband tile must equal situationCard`);

    const rendered = wristBlock({ wristband: wb, wristPick() {} });
    const buttons = rendered.findAllTags("button");
    assert.equal(buttons.length, 6, `${label}: wristBlock must render 6 tile buttons`);
    const realIdx = wb.rows.indexOf(realRow);
    assert.equal(buttons[realIdx].textAll().trim().replace(/\s+/g, " "), `${wb.num} ${cardLabel}`, `${label}: rendered real wristband button must match situationCard`);

    const decoys = wb.rows.filter((r) => !r.real);
    assert.equal(decoys.length, 5, `${label}: wristband must have 5 decoys`);
    const allowedDecoys = new Set(
      PLAYBOOKS[bookId].plays
        .filter((p) => p.concept !== s.concept)
        .map((p) => fitPlayName(p.name, { formation: s.formation }))
        .filter((n) => n && n !== cardLabel)
    );
    const seenDecoys = new Set();
    for (const d of decoys) {
      assert.notEqual(d.name, cardLabel, `${label}: decoy must not duplicate real play "${cardLabel}"`);
      assert.ok(allowedDecoys.has(d.name), `${label}: decoy "${d.name}" must come from ${bookId} book names fitted to ${s.formation}`);
      assert.ok(!seenDecoys.has(d.name), `${label}: duplicate decoy "${d.name}"`);
      seenDecoys.add(d.name);
    }

    const f = FORMATIONS[s.formation];
    const isBunch = /\bbunch\b/i.test(f.name);
    const is13 = f.personnel === "13";
    const isJet = !!(s.motionMan && s.motionType === "jet");
    const isShift = !!(s.motionMan && s.motionType === "shift");
    for (const row of wb.rows) {
      if (/^Bunch\s+/i.test(row.name)) assert.ok(isBunch, `${label}: tile "${row.name}" carries Bunch on non-bunch ${s.formation}`);
      if (/^13\s+/.test(row.name)) assert.ok(is13, `${label}: tile "${row.name}" carries 13 on non-13 ${s.formation}`);
      if (/^(Jet Sweep|Snap-Motion)\s+/i.test(row.name)) {
        assert.ok(row.real && isJet, `${label}: tile "${row.name}" carries jet motion wording without jet on field for it`);
      }
      if (/^Shift\s+/i.test(row.name)) {
        assert.ok(row.real && isShift, `${label}: tile "${row.name}" carries Shift wording without shift on field for it`);
      }
    }
    return wb;
  };

  const assertAllSurfaces = (label, bookId, fakeGame, sc, s) => {
    const actualShift = !!(s.motionMan && s.motionType === "shift");
    const wantLabel = expectedPlayLabel(bookId, sc, s);
    assert.equal(snapPlayName(s, sc), wantLabel, `${label}: snapPlayName`);

    const fakeApp = { state: s, scenario: sc, game: fakeGame, callTyped: true };
    const sitCardNode = situationCard(fakeApp);
    const boldNode = sitCardNode.findTag("b");
    assert.ok(boldNode, `${label}: situationCard missing bold play name`);
    assert.equal(boldNode.textContent, wantLabel, `${label}: situationCard bold label`);
    assert.equal(hasShift(sitCardNode.textAll()), hasShift(wantLabel), `${label}: situationCard Shift wording`);

    const wb = assertWristband(label, bookId, s, sc, boldNode.textContent);

    const stripTxt = callCard(fakeApp).textAll();
    const progTxt = progressionCard(fakeApp).textAll();
    const radio = callTokens(s.call);
    const relay = relayTokens(radio, s.snapCount).filter((t) => t.kind !== "count" && t.kind !== "break");

    assert.equal(hasShift(callText(s.call)), actualShift, `${label}: state.call`);
    assert.equal(hasShift(stripTxt), actualShift, `${label}: callCard`);
    assert.equal(hasShift(callText(radio)), actualShift, `${label}: radio`);
    assert.equal(hasShift(callText(relay)), actualShift, `${label}: relay`);
    assert.deepEqual(callClipGroups(s.call, has, { down: s.down, togo: s.togo }).missing, [], `${label}: coach clips`);
    assert.deepEqual(callClipGroups(relay, relayHas).missing, [], `${label}: relay clips`);
    assert.ok(!hasShift(progTxt), `${label}: progressionCard leaked Shift`);
    return wb;
  };

  let firstSnapsChecked = 0;
  let shiftingFirstSnaps = 0;
  let sawDec19Johnson = 0;
  let sawReidJetBubble = 0;
  let sitOpeningsChecked = 0;
  let shiftingSitOpenings = 0;
  let sawGunTripsShiftSit = false;
  let sawUcDoublesShiftSitYes = false;
  let sawUcDoublesShiftSitNo = false;

  try {
    // 1. Every shipped Daily first snap across all dates, all 5 playbooks, and all 4 terminology settings.
    const firstSnapDir = path.join(root, "qb", "data", "first-snaps");
    const files = fs.readdirSync(firstSnapDir).filter((f) => f.endsWith(".json")).sort();
    assert.ok(files.length >= 45, `expected >= 45 shipped first-snap dates, got ${files.length}`);

    const dec19First = files.includes("2026-12-19.json")
      ? unpack(JSON.parse(fs.readFileSync(path.join(firstSnapDir, "2026-12-19.json"), "utf8")).books.johnson)
      : drawFirst("2026-12-19", "johnson");

    const checkDailyFirst = (dateKey, bookId, sc) => {
      const req = dailyRequest(dateKey, bookId);
      for (const terminology of terminologyKeys) {
        const fakeGame = {
          mode: "daily",
          knobs: req.knobs,
          options: { ...req.options, terminology },
          stats: { att: 0, comp: 0, yds: 0, td: 0, ints: 0, sacks: 0 },
          snaps: [],
          index: 0,
          total: 5,
          runCred: sc.runCredibility ?? 0.5,
          formationsUsed: {},
          used: {},
        };
        const s = createSnap({ ...snapSetup(fakeGame, sc), auto: true });
        const actualShift = !!(s.motionMan && s.motionType === "shift");
        firstSnapsChecked++;
        if (actualShift) shiftingFirstSnaps++;

        const wb = assertAllSurfaces(`daily ${dateKey} ${bookId} ${terminology}`, bookId, fakeGame, sc, s);

        if (dateKey === "2026-12-19" && bookId === "johnson") {
          sawDec19Johnson++;
          assert.equal(s.formation, "gunTrips");
          assert.equal(s.concept, "slantFlat");
          assert.equal(actualShift, true, "Dec 19 Johnson should shift Y");
          assert.equal(snapPlayName(s, sc), "Shift Slant-Flat");
          assert.equal(wb.rows.find((r) => r.real).name, "Shift Slant-Flat");
          assert.match(callText(s.call), /\bY-Shift\b/);
        }

        if (bookId === "reid" && s.concept === "bubbleScreen" && s.motionMan && s.motionType === "jet") {
          sawReidJetBubble++;
          assert.equal(snapPlayName(s, sc), "Bubble Screen");
          assert.equal(wb.rows.find((r) => r.real).name, "Bubble Screen");
        }

        // Checks at the line drop pre-snap Shift on the situation card while keeping call surfaces accurate.
        if (actualShift && terminology === "book") {
          const sKill = createSnap({ ...snapSetup(fakeGame, sc), auto: true });
          if (command(sKill, { type: "kill" })) {
            const killLabel = expectedPlayLabel(bookId, sc, sKill);
            assert.ok(!hasShift(killLabel), `daily ${dateKey} ${bookId} kill kept Shift: ${killLabel}`);
            assert.equal(snapPlayName(sKill, sc), killLabel);
            assert.equal(situationCard({ state: sKill, scenario: sc, game: fakeGame, callTyped: true }).findTag("b").textContent, killLabel);
          }
          s.result = { kind: "incomplete", yards: 0 };
          const rec = recordSnap(fakeGame, sc, s);
          assert.ok(!hasShift(rec.concept), `daily ${dateKey} ${bookId} recordSnap leaked Shift: ${rec.concept}`);
        }
      }
    };

    for (const fn of files) {
      const data = JSON.parse(fs.readFileSync(path.join(firstSnapDir, fn), "utf8"));
      for (const bookId of PLAYBOOK_ORDER) {
        const { scenarios } = unpack(data.books[bookId]);
        checkDailyFirst(data.date, bookId, scenarios[0]);
      }
    }
    if (!files.includes("2026-12-19.json")) checkDailyFirst("2026-12-19", "johnson", dec19First.scenarios[0]);

    // 2. Every real NFL Situation opening across all 30 situations x all 5 playbooks x 3 reps x all 4 terminologies.
    for (const rawSit of RAW_SITUATIONS) {
      const sit = getSituation(rawSit.id);
      for (const bookId of PLAYBOOK_ORDER) {
        for (let rep = 1; rep <= 3; rep++) {
          const sitGame = startSituation(sit);
          const series = sitGame.series;
          const sitDice = createRng(`sit:${sit.id}:${rep}`);
          const profile = callProfile(series, sit.goal);
          const sitObj = {
            down: series.down,
            togo: series.togo,
            los: series.los,
            ballX: series.ballX,
            quarter: series.quarter,
            clock: series.clock,
            score: series.us - series.them,
            passOnly: !!(profile && (profile.mode === "twoMin" || profile.mode === "chase")),
            ...(profile ? { situationCall: profile } : null),
          };
          const sc = buildScenario(sitDice, sitObj, KNOBS, { book: bookId });
          if (profile && profile.urgent) sc.motion = null;
          for (const terminology of terminologyKeys) {
            const fakeGame = {
              mode: "situation",
              knobs: KNOBS,
              options: { playbook: bookId, terminology },
              stats: { att: 0, comp: 0, yds: 0, td: 0, ints: 0, sacks: 0 },
              snaps: [],
              index: 0,
              total: Infinity,
              runCred: sc.runCredibility ?? 0.5,
              formationsUsed: {},
              used: {},
            };
            const s = createSnap({ ...snapSetup(fakeGame, sc), auto: true });
            const actualShift = !!(s.motionMan && s.motionType === "shift");
            sitOpeningsChecked++;
            if (actualShift) shiftingSitOpenings++;

            const wb = assertAllSurfaces(`sit ${sit.id} r${rep} ${bookId} ${terminology}`, bookId, fakeGame, sc, s);

            if (bookId === "reid" && s.concept === "bubbleScreen" && s.motionMan && s.motionType === "jet") {
              sawReidJetBubble++;
              assert.equal(snapPlayName(s, sc), "Bubble Screen");
              assert.equal(wb.rows.find((r) => r.real).name, "Bubble Screen");
            }

            if (bookId === "johnson" && s.concept === "slantFlat") {
              if (s.formation === "gunTrips" && actualShift) {
                sawGunTripsShiftSit = true;
                assert.equal(snapPlayName(s, sc), "Shift Slant-Flat");
                assert.equal(wb.rows.find((r) => r.real).name, "Shift Slant-Flat");
              }
              if (s.formation === "ucDoubles") {
                if (actualShift) {
                  sawUcDoublesShiftSitYes = true;
                  assert.equal(snapPlayName(s, sc), "Shift Slant-Flat");
                  assert.equal(wb.rows.find((r) => r.real).name, "Shift Slant-Flat");
                } else {
                  sawUcDoublesShiftSitNo = true;
                  assert.equal(snapPlayName(s, sc), "Slant-Flat");
                  assert.equal(wb.rows.find((r) => r.real).name, "Slant-Flat");
                }
              }
            }
          }
        }
      }
    }

    // 3. End-to-end through createSnapFlow's real setupHuddle in wristband mode on Dec 19 Johnson
    //    and Reid Bubble Screen with jet motion across all 4 terminology settings.
    const noopUi = {
      refresh() {}, closeMenu() {}, loading() {}, loaded() {}, gameReady() {}, summary() {},
      snapStarting() {}, snapStarted() {}, bark() {}, banner() {}, shake() {}, cheer() {},
      lowerThird() {}, dots() {}, replayStarted() {}, tape() {},
      radio: { call() {}, relay() {}, said() {}, cut() {}, hide() {} },
    };
    const noopTendencies = { observe() {}, finishDaily() {} };
    const noopClock = { now: () => 0, later: () => 1, cancel() {} };
    for (const terminology of terminologyKeys) {
      const app = {};
      const flow = createSnapFlow({
        app,
        events: { emit() {}, on() { return () => {}; } },
        oracle: { analyze: () => new Promise(() => {}), daily: () => new Promise(() => {}) },
        prefs: { playbook: "johnson", terminology, huddleStyle: "wristband", fullCall: false, showCall: true, showRead: false, autoThrow: false, showKeys: false },
        savePrefs() {},
        tendencies: noopTendencies,
        dateKey: "2026-12-19",
        ui: noopUi,
        clock: noopClock,
        shippedFirst: () => structuredClone(dec19First),
      });
      await flow.newGame("daily");
      const cardName = situationCard({ ...app, callTyped: true }).findTag("b").textContent;
      assert.equal(cardName, "Shift Slant-Flat", `flow Dec 19 Johnson ${terminology} card`);
      assert.ok(app.wristband, `flow Dec 19 Johnson ${terminology} wristband built`);
      const realTile = app.wristband.rows.find((r) => r.real);
      assert.equal(realTile.name, cardName, `flow Dec 19 Johnson ${terminology} real tile`);
      assert.equal(realTile.num, 64, `flow Dec 19 Johnson ${terminology} tile number`);
      assert.ok(app.wristband.rows.filter((r) => !r.real).every((r) => !/^Shift\s+/i.test(r.name)), `flow Dec 19 Johnson ${terminology} decoys never leak Shift`);
    }

    // Explicit Reid Bubble Screen with jet motion must stay "Bubble Screen" on both card and wristband.
    const reidBubblePlay = PLAYBOOKS.reid.plays.find((p) => p.concept === "bubbleScreen");
    const reidBubbleSc = {
      down: 1, togo: 10, los: 35, quarter: "Q1", clock: "10:00", score: 0,
      book: "reid", formation: "gunTrips", dir: 1,
      concept: "bubbleScreen", kill: "zoneRun", audible: "stick",
      motion: { man: "H", type: "jet" },
      play: { ...reidBubblePlay },
      coverage: "cover3", shell: "singleHigh", blitz: "none",
      seed: "reid-bubble-jet-test",
    };
    for (const terminology of terminologyKeys) {
      const app = {};
      const flow = createSnapFlow({
        app,
        events: { emit() {}, on() { return () => {}; } },
        oracle: { analyze: () => new Promise(() => {}), daily: () => new Promise(() => {}) },
        prefs: { playbook: "reid", terminology, huddleStyle: "wristband", fullCall: false, showCall: true, showRead: false, autoThrow: false, showKeys: false },
        savePrefs() {},
        tendencies: noopTendencies,
        dateKey: "2026-12-19",
        ui: noopUi,
        clock: noopClock,
      });
      const fakeGame = {
        mode: "situation",
        knobs: KNOBS,
        options: { playbook: "reid", terminology, analyze: true },
        stats: { att: 0, comp: 0, yds: 0, td: 0, ints: 0, sacks: 0 },
        snaps: [], index: 0, total: Infinity, runCred: 0.5, formationsUsed: {}, used: {},
      };
      app.game = fakeGame;
      flow.startPreparedSnap(fakeGame, reidBubbleSc, { huddle: true });
      assert.equal(app.state.motionType, "jet", `Reid Bubble Screen ${terminology} should roll jet`);
      const cardName = situationCard({ ...app, callTyped: true }).findTag("b").textContent;
      assert.equal(cardName, "Bubble Screen", `Reid Bubble Screen ${terminology} card`);
      const realTile = app.wristband.rows.find((r) => r.real);
      assert.equal(realTile.name, "Bubble Screen", `Reid Bubble Screen ${terminology} real tile must not say Jet Sweep Bubble`);
      sawReidJetBubble++;
    }

    // Bare (no-playbook) snap still matches situationCard and keeps 6 distinct, formation-fitted tiles.
    const bareSc = buildScenario(createRng("bare-wb-test"), { down: 2, togo: 7, los: 40, quarter: "Q2", clock: "06:00", score: 0 }, KNOBS);
    const bareGame = { mode: "practice", knobs: KNOBS, options: { terminology: "westCoast" }, stats: { att: 0, comp: 0, yds: 0, td: 0, ints: 0, sacks: 0 }, snaps: [], index: 0, total: Infinity, runCred: 0.5, formationsUsed: {}, used: {} };
    const bareState = createSnap({ ...snapSetup(bareGame, bareSc), auto: true });
    const bareCard = situationCard({ state: bareState, scenario: bareSc, game: bareGame, callTyped: true }).findTag("b").textContent;
    const bareWb = wristbandRows(bareState, bareSc);
    assert.equal(bareWb.rows.length, 6);
    assert.equal(new Set(bareWb.rows.map((r) => r.num)).size, 6);
    assert.equal(bareWb.rows.find((r) => r.real).name, bareCard);
  } finally {
    globalThis.document = prevDoc;
    globalThis.Node = prevNode;
  }

  assert.ok(firstSnapsChecked >= 900, `expected >= 900 shipped first-snap terminology checks, got ${firstSnapsChecked}`);
  assert.ok(shiftingFirstSnaps >= 160, `expected >= 160 shifting first-snap terminology checks, got ${shiftingFirstSnaps}`);
  assert.equal(sawDec19Johnson, 4, "2026-12-19 Johnson first snap must be checked in all 4 terminologies");
  assert.ok(sawReidJetBubble >= 4, `expected Reid Bubble Screen with jet motion exercised in sweep, got ${sawReidJetBubble}`);
  assert.ok(sitOpeningsChecked >= 1800, `expected >= 1800 situation-opening terminology checks, got ${sitOpeningsChecked}`);
  assert.ok(shiftingSitOpenings >= 80, `expected >= 80 shifting situation-opening checks, got ${shiftingSitOpenings}`);
  assert.ok(sawGunTripsShiftSit, "shifting gunTrips Shift Slant-Flat situation opening must be exercised");
  assert.ok(sawUcDoublesShiftSitYes || sawUcDoublesShiftSitNo, "ucDoubles Shift Slant-Flat situation opening must be exercised");
});
