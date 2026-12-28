import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FORMATIONS, CONCEPTS, TERMINOLOGIES, MOTION_WORD, buildCall, sheetCall, fitPlayName, motionMen, motionAllowed } from "../qb/js/sim/offense.js";
import { callClipGroups, callWords, qbIds, BARK_CLIPS, HARD_COUNT_IDS, FIRST_HUT_IDS } from "../qb/js/audio/lexicon.js";
import { planCall, crowdTarget, crowdReaction, estimateCallDuration, estimateRelayDuration, intensityTier, relayId, tierClip, HUDDLE, RADIO, TIER } from "../qb/js/audio/plan.js";
import { createGameAudio } from "../qb/js/audio/engine.js";
import { createGameEvents, EV } from "../qb/js/app/game-events.js";
import { wireSound } from "../qb/js/app/sound-wiring.js";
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
import { callProfile, createSituationsController } from "../qb/js/app/situations-flow.js";
import { createAudio } from "../qb/js/ui/audio.js";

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

// Faithful Web Audio harness so createGameAudio, wireSound, and createSnapFlow
// run against the real manifest in Node and every BufferSource node can be
// inspected for exact start/stop/disconnect ordering.
function createAudioHarness({ skipSprites = new Set(), initialState = "running" } = {}) {
  const spriteByUrl = new Map(Object.entries(manifest.sprites).map(([name, meta]) => [meta.url, name]));
  const clipsBySprite = new Map();
  for (const [id, c] of Object.entries(manifest.clips)) {
    if (!clipsBySprite.has(c.sprite)) clipsBySprite.set(c.sprite, []);
    clipsBySprite.get(c.sprite).push({ id, s: c.s, d: c.d });
  }
  const identifyClip = (sprite, offset, loop) => {
    const list = clipsBySprite.get(sprite) || [];
    let best = null;
    let bestDiff = Infinity;
    for (const item of list) {
      if (loop && offset >= item.s - 1e-4 && offset <= item.s + item.d + 1e-4) return item.id;
      const diff = Math.abs(offset - item.s);
      if (diff < bestDiff) {
        bestDiff = diff;
        best = item.id;
      }
    }
    return bestDiff < 0.02 ? best : `${sprite}@${offset.toFixed(3)}`;
  };
  const makeParam = (initial = 0) => {
    const events = [];
    return {
      value: initial,
      events,
      cancelScheduledValues(t) { events.push({ kind: "cancel", t }); },
      setValueAtTime(v, t) { this.value = v; events.push({ kind: "set", v, t }); },
      setTargetAtTime(v, t, tc) { this.value = v; events.push({ kind: "target", v, t, tc }); },
      exponentialRampToValueAtTime(v, t) { this.value = v; events.push({ kind: "exp", v, t }); },
    };
  };
  const sources = [];
  let ctx = null;
  class FakeAudioContext {
    constructor() {
      ctx = this;
      this.currentTime = 1.0;
      this.state = initialState;
      this.destination = { kind: "destination" };
    }
    createDynamicsCompressor() {
      return { threshold: makeParam(), knee: makeParam(), ratio: makeParam(), attack: makeParam(), release: makeParam(), connect(d) { return d; } };
    }
    createGain() {
      return { gain: makeParam(1), disconnected: false, connect(d) { this.dest = d; return d; }, disconnect() { this.disconnected = true; } };
    }
    createBiquadFilter() {
      return { type: "lowpass", frequency: makeParam(18000), connect(d) { return d; }, disconnect() {} };
    }
    createStereoPanner() {
      return { pan: makeParam(0), connect(d) { this.dest = d; return d; }, disconnect() {} };
    }
    createBuffer(ch, len, sr) {
      const data = new Float32Array(len);
      return { sampleRate: sr, getChannelData: () => data };
    }
    createBufferSource() {
      const node = {
        buffer: null,
        loop: false,
        loopStart: 0,
        loopEnd: 0,
        playbackRate: makeParam(1),
        onended: null,
        started: false,
        startWhen: null,
        offset: null,
        dur: null,
        stoppedAt: null,
        stopCalls: [],
        disconnected: false,
        clipId: null,
        dest: null,
        connect(d) {
          this.dest = d;
          return d;
        },
        disconnect() {
          this.disconnected = true;
        },
        start(when = 0, offset = 0, dur) {
          this.started = true;
          this.startWhen = when;
          this.offset = offset;
          this.dur = dur;
          this.clipId = this.buffer && this.buffer._sprite ? identifyClip(this.buffer._sprite, offset, this.loop) : null;
          sources.push(this);
        },
        stop(when = 0) {
          this.stopCalls.push(when);
          if (this.stoppedAt === null || when < this.stoppedAt) this.stoppedAt = when;
        },
        endNaturally() {
          if (this.stoppedAt === null) this.stoppedAt = ctx.currentTime;
          if (typeof this.onended === "function") this.onended();
        },
      };
      return node;
    }
    decodeAudioData(ab) {
      const sprite = ab._sprite;
      const sr = 1000;
      const data = new Float32Array(sr);
      data[Math.floor((manifest.sprites[sprite].marker || 0.05) * sr)] = 0.5;
      return Promise.resolve({ _sprite: sprite, sampleRate: sr, getChannelData: () => data });
    }
    suspend() { this.state = "suspended"; return Promise.resolve(); }
    resume() { this.state = "running"; return Promise.resolve(); }
  }

  const prevWindow = globalThis.window;
  const prevFetch = globalThis.fetch;
  const prevDoc = globalThis.document;
  let resolveLate;
  const lateDone = new Promise((r) => (resolveLate = r));
  const lateNames = ["relay", "coach-hot", "qb-hot"].filter((n) => manifest.sprites[n]);
  let lateSeen = 0;
  globalThis.window = { AudioContext: FakeAudioContext };
  globalThis.document = { hidden: false, addEventListener() {} };
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.endsWith("manifest.json")) return { ok: true, json: async () => manifest };
    const name = spriteByUrl.get(u.split("/").pop());
    if (lateNames.includes(name) && ++lateSeen >= lateNames.length) setTimeout(resolveLate, 0);
    if (!name || skipSprites.has(name)) return { ok: false, status: 503 };
    return { ok: true, arrayBuffer: async () => ({ _sprite: name }) };
  };

  const audio = createGameAudio({ base: "https://example.test/qb/audio/" });
  const loadAll = async () => {
    await audio.load();
    for (let i = 0; i < 16 && lateSeen < lateNames.length; i++) await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  };
  const isActive = (s) => s.started && !s.disconnected && (s.stoppedAt === null || s.stoppedAt > ctx.currentTime);
  const nonBedSources = () => sources.filter((s) => s.clipId && !s.clipId.startsWith("bed."));
  const activeNonBed = () => nonBedSources().filter(isActive);
  const hasClipOffset = (src, id) => {
    const c = manifest.clips[id];
    return !!(c && src.buffer && src.buffer._sprite === c.sprite && Math.abs(src.offset - c.s) < 1e-4);
  };
  const restore = () => {
    globalThis.window = prevWindow;
    globalThis.fetch = prevFetch;
    globalThis.document = prevDoc;
  };
  return { audio, loadAll, lateDone, hasClipOffset, get ctx() { return ctx; }, sources, nonBedSources, activeNonBed, isActive, restore };
}

test("audible and kill immediately supersede active coach radio playcall without squelch", async () => {
  const h = createAudioHarness();
  try {
    await h.loadAll();
    const call = buildCall({ formation: "gunTrips", dir: 1, concept: "stick", kill: "verts", slide: 1, count: 2, system: "westCoast" });

    // 1. Audible code supersedes active playCall mid-sentence.
    const handle = h.audio.playCall(call, { down: 3, togo: 7, cutoffAfter: 0.6 });
    assert.equal(handle.played, true);
    assert.equal(h.audio.calling, true);
    const playcallSources = h.nonBedSources().slice();
    assert.ok(playcallSources.some((s) => s.clipId === "radio.open"), "radio.open started");
    assert.ok(playcallSources.some((s) => s.clipId === "radio.static"), "radio.static started");
    assert.ok(playcallSources.some((s) => s.clipId.startsWith("c.")), "coach call words scheduled");
    assert.ok(playcallSources.some((s) => s.clipId === "radio.close"), "radio.close scheduled");

    h.ctx.currentTime = 1.4;
    const audDur = h.audio.qb.code("Denver");
    assert.ok(audDur > 0, "audible code clip played");
    assert.equal(h.audio.calling, false, "coach radio call cleared immediately");
    assert.equal(await handle.ended, "stopped", "playCall promise resolves stopped, not cut or done");
    for (const src of playcallSources) {
      assert.equal(src.stoppedAt, 1.4, `${src.clipId} stopped immediately at currentTime`);
      assert.equal(src.disconnected, true, `${src.clipId} disconnected immediately`);
    }
    assert.equal(h.nonBedSources().some((s) => s.clipId === "radio.cut"), false, "no radio.cut squelch played over audible");
    assert.equal(h.audio.bus.helmet.frequency.events.at(-1).v, 18000, "helmet lowpass restored immediately");
    assert.equal(h.audio.bus.helmet.frequency.events.at(-1).t, 1.4, "helmet lowpass restored at currentTime");
    assert.deepEqual(h.activeNonBed().map((s) => s.clipId), ["q.code.denver"], "only audible clip remains active");

    // 2. Kill word supersedes active playCall mid-sentence.
    h.ctx.currentTime = 3.0;
    const handle2 = h.audio.playCall(call, { down: 1, togo: 10 });
    const playcall2 = h.nonBedSources().slice(playcallSources.length + 1);
    h.ctx.currentTime = 3.3;
    const killDur = h.audio.qb.killWord("Can");
    assert.ok(killDur > 0, "kill word clip played");
    assert.equal(h.audio.calling, false);
    assert.equal(await handle2.ended, "stopped");
    for (const src of playcall2) {
      assert.equal(src.stoppedAt, 3.3, `${src.clipId} stopped immediately on kill`);
      assert.equal(src.disconnected, true, `${src.clipId} disconnected immediately on kill`);
    }
    assert.equal(h.nonBedSources().some((s) => s.clipId === "radio.cut"), false, "no radio.cut squelch on kill");
    assert.deepEqual(h.activeNonBed().map((s) => s.clipId), ["q.killword.can"], "only kill clip remains active");
  } finally {
    h.audio.stopPlayCall();
    h.restore();
  }
});

test("audible supersedes active relay, breakHuddle + scheduled teamclap, Mike/Slide, prior audible, recent radio cut, suspended queued call, and unready clip", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const h = createAudioHarness();
  try {
    await h.loadAll();
    const call = buildCall({ formation: "gunTrips", dir: 1, concept: "stick", kill: "verts", slide: 1, count: 2, system: "westCoast" });

    // 1. Active QB huddle relay.
    const relayHandle = h.audio.playRelay(call);
    assert.equal(relayHandle.played, true);
    assert.equal(h.audio.relaying, true);
    const relaySources = h.activeNonBed().slice();
    assert.ok(relaySources.some((s) => s.clipId.startsWith("r.")), "relay clips scheduled");
    h.ctx.currentTime = 1.3;
    h.audio.qb.code("Denver");
    assert.equal(h.audio.relaying, false);
    assert.equal(await relayHandle.ended, "stopped");
    for (const src of relaySources) {
      assert.equal(src.stoppedAt, 1.3);
      assert.equal(src.disconnected, true);
    }
    assert.deepEqual(h.activeNonBed().map((s) => s.clipId), ["q.code.denver"]);

    // 2. Active breakHuddle + future-scheduled sfx.teamclap.
    h.ctx.currentTime = 2.0;
    const bhDur = h.audio.qb.breakHuddle(2);
    assert.ok(bhDur > 1.5);
    const bhSources = h.activeNonBed().slice();
    assert.deepEqual(bhSources.map((s) => s.clipId), ["q.break.two", "sfx.teamclap"]);
    assert.ok(bhSources[1].startWhen > 2.0, "teamclap is queued in the future");
    h.ctx.currentTime = 2.4;
    h.audio.qb.code("Omaha");
    for (const src of bhSources) {
      assert.equal(src.stoppedAt, 2.4, `${src.clipId} cancelled immediately`);
      assert.equal(src.disconnected, true, `${src.clipId} disconnected immediately`);
    }
    assert.deepEqual(h.activeNonBed().map((s) => s.clipId), ["q.code.omaha"]);

    // 3. Active Mike call -> superseded by audible; prior audible -> superseded by kill.
    h.ctx.currentTime = 4.0;
    h.audio.qb.mike(54);
    const mikeSrc = h.activeNonBed()[0];
    assert.equal(mikeSrc.clipId, "q.mike.54");
    h.ctx.currentTime = 4.2;
    h.audio.qb.code("Denver");
    assert.equal(mikeSrc.stoppedAt, 4.2);
    assert.equal(mikeSrc.disconnected, true);
    const audSrc = h.activeNonBed()[0];
    assert.equal(audSrc.clipId, "q.code.denver");
    h.ctx.currentTime = 4.3;
    h.audio.qb.killWord("Can");
    assert.equal(audSrc.stoppedAt, 4.3);
    assert.equal(audSrc.disconnected, true);
    assert.deepEqual(h.activeNonBed().map((s) => s.clipId), ["q.killword.can"]);

    // 4. Recent 15s radio cut (0.3s squelch + trailing static) superseded immediately.
    h.ctx.currentTime = 5.0;
    h.audio.playCall(call, { down: 2, togo: 8 });
    h.ctx.currentTime = 5.5;
    h.audio.cutRadio();
    const cutAndStatic = h.activeNonBed().slice();
    const radioCutSrc = cutAndStatic.find((s) => s.clipId === "radio.cut");
    const trailingStaticSrc = cutAndStatic.find((s) => s.clipId === "radio.static");
    assert.ok(radioCutSrc, "radio.cut active after cutRadio");
    assert.ok(trailingStaticSrc, "trailing static active after cutRadio");
    h.ctx.currentTime = 5.55;
    h.audio.qb.code("Denver");
    assert.equal(radioCutSrc.stoppedAt, 5.55, "radio.cut stopped immediately at audible time");
    assert.equal(trailingStaticSrc.stoppedAt, 5.55, "trailing static stopped immediately at audible time");
    for (const src of cutAndStatic) {
      assert.ok(src.stoppedAt <= 5.55, `${src.clipId} stopped at or before audible time`);
      assert.equal(src.disconnected, true, `${src.clipId} disconnected immediately`);
    }
    assert.deepEqual(h.activeNonBed().map((s) => s.clipId), ["q.code.denver"]);

    // 5. Suspended AudioContext where wall-clock playCall timer already expired while sources stayed queued.
    h.ctx.currentTime = 8.0;
    h.ctx.state = "suspended";
    const suspHandle = h.audio.playCall(call, { down: 1, togo: 10 });
    const queuedCallSources = h.activeNonBed().slice();
    assert.ok(queuedCallSources.length >= 4);
    t.mock.timers.tick(Math.ceil(suspHandle.duration * 1000) + 100);
    assert.equal(h.audio.calling, false, "wall-clock timer already cleared call handle");
    assert.equal(await suspHandle.ended, "done");
    h.ctx.state = "running";
    h.ctx.currentTime = 8.05;
    h.audio.qb.code("Denver");
    for (const src of queuedCallSources) {
      assert.equal(src.stoppedAt, 8.05, `queued suspended ${src.clipId} still stopped`);
      assert.equal(src.disconnected, true, `queued suspended ${src.clipId} disconnected`);
    }
    assert.deepEqual(h.activeNonBed().map((s) => s.clipId), ["q.code.denver"]);
  } finally {
    h.audio.stopPlayCall();
    h.restore();
  }

  // 6. Even if qb sprite has not decoded yet, calling an audible still cancels active playCall.
  const hNoQb = createAudioHarness({ skipSprites: new Set(["qb", "qb-hot", "relay"]) });
  try {
    await hNoQb.loadAll();
    const call = buildCall({ formation: "gunTrips", dir: 1, concept: "stick", kill: "verts", slide: 1, count: 1, system: "westCoast" });
    const c = hNoQb.audio.playCall(call, { down: 1, togo: 10 });
    assert.equal(c.played, true);
    hNoQb.ctx.currentTime = 1.25;
    assert.equal(hNoQb.audio.qb.code("Denver"), 0, "audible returns 0 while qb sprite is unavailable");
    assert.equal(hNoQb.audio.calling, false, "active playCall still stopped immediately");
    assert.equal(await c.ended, "stopped");
    assert.deepEqual(hNoQb.activeNonBed(), [], "no playCall audio left playing");
  } finally {
    hNoQb.audio.stopPlayCall();
    hNoQb.restore();
  }
});

test("wireSound: audible and kill cancel queued and chained AT_LINE Mike -> Slide timers and supersede active playcall", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const h = createAudioHarness();
  try {
    await h.loadAll();
    const events = createGameEvents();
    wireSound(events, h.audio);

    // Case A: audible before 700ms AT_LINE timer fires prevents both Mike and Slide.
    events.emit(EV.AT_LINE, { playClock: 20, mikeNum: 54, slide: 1, phase: "presnap" });
    t.mock.timers.tick(200);
    h.ctx.currentTime = 1.2;
    events.emit(EV.AUDIBLE, { code: "Denver", text: "Denver! Denver!", phase: "presnap" });
    assert.deepEqual(h.activeNonBed().map((s) => s.clipId), ["q.code.denver"]);
    t.mock.timers.tick(5000);
    assert.equal(h.nonBedSources().some((s) => s.clipId.startsWith("q.mike.")), false, "queued Mike never started");
    assert.equal(h.nonBedSources().some((s) => s.clipId.startsWith("q.slide.")), false, "chained Slide never started");

    // Case B: kill mid-Mike stops Mike immediately and cancels the chained Slide timer.
    h.ctx.currentTime = 3.0;
    events.emit(EV.AT_LINE, { playClock: 20, mikeNum: 54, slide: -1, phase: "presnap" });
    t.mock.timers.tick(700);
    const mike = h.activeNonBed().find((s) => s.clipId === "q.mike.54");
    assert.ok(mike, "Mike started at +700ms");
    h.ctx.currentTime = 3.2;
    events.emit(EV.KILL, { code: "Can", text: "Can, can!", phase: "presnap" });
    assert.equal(mike.stoppedAt, 3.2, "active Mike stopped immediately on kill");
    assert.equal(mike.disconnected, true, "active Mike disconnected immediately on kill");
    assert.deepEqual(h.activeNonBed().map((s) => s.clipId), ["q.killword.can"]);
    t.mock.timers.tick(5000);
    assert.equal(h.nonBedSources().some((s) => s.clipId.startsWith("q.slide.")), false, "chained Slide never started after kill");
  } finally {
    h.audio.stopPlayCall();
    h.restore();
  }
});

test("createSnapFlow + wireSound + createGameAudio: audible and kill supersede active, queued, and async-loading playcalls in no-huddle, line replay, and huddle break", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const h = createAudioHarness();
  try {
    await h.loadAll();

    const makeFlowHarness = () => {
      const radioEvents = [];
      const app = {};
      const events = createGameEvents();
      wireSound(events, h.audio);
      const clock = {
        t: 0,
        timers: [],
        now() { return this.t; },
        later(fn, ms) {
          const item = { at: this.t + ms, fn };
          this.timers.push(item);
          return item;
        },
        cancel(item) { if (item) item.fn = null; },
      };
      const ui = {
        refresh() {}, closeMenu() {}, loading() {}, loaded() {}, gameReady() {}, summary() {},
        snapStarting() {}, snapStarted() {}, bark() {}, banner() {}, shake() {}, cheer() {},
        lowerThird() {}, dots() {}, replayStarted() {}, tape() {},
        radio: {
          call: () => radioEvents.push("call"),
          relay: () => radioEvents.push("relay"),
          said() {},
          cut: () => radioEvents.push("cut"),
          hide: () => radioEvents.push("hide"),
        },
      };
      const flow = createSnapFlow({
        app,
        events,
        oracle: { analyze: async () => null, daily: async () => null },
        prefs: { playbook: "shanahan", terminology: "book", huddleStyle: "standard", fullCall: false, showCall: true, showRead: false, autoThrow: false, showKeys: false },
        savePrefs() {},
        tendencies: { observe() {}, finishDaily() {} },
        dateKey: "2026-12-19",
        ui,
        clock,
      });
      const game = {
        mode: "situation",
        knobs: KNOBS,
        options: { playbook: "shanahan", terminology: "book", analyze: true },
        stats: { att: 0, comp: 0, yds: 0, td: 0, ints: 0, sacks: 0 },
        snaps: [], index: 0, total: Infinity, runCred: 0.5, formationsUsed: {}, used: {},
      };
      app.game = game;
      const sc = buildScenario(createRng("audible-supersedes-flow"), { down: 2, togo: 7, los: 42, ballX: 160 / 6, quarter: "Q4", clock: "1:15", score: -3 }, KNOBS, { book: "shanahan" });
      return { app, events, flow, game, sc, radioEvents, clock };
    };

    // 1. No-huddle / hurry-up Situations: coach radio playing + AT_LINE Mike/Slide queued.
    const nh = makeFlowHarness();
    nh.flow.startPreparedSnap(nh.game, nh.sc, { huddle: false, playClock: 30 });
    assert.equal(nh.app.huddle, false);
    assert.equal(nh.app.flow.stage, "call");
    assert.equal(h.audio.calling, true, "coach radio playing at the line in no-huddle");
    const nhRadioSources = h.activeNonBed().slice();
    assert.ok(nhRadioSources.some((s) => s.clipId.startsWith("c.")));
    const atLineBefore = nh.events.log.filter((e) => e.name === EV.AT_LINE).length;
    assert.equal(atLineBefore, 1);

    h.ctx.currentTime = 1.35;
    const audConcept = nh.app.state.audibles[0];
    assert.equal(nh.flow.act({ type: "audible", concept: audConcept }), true, "audible succeeds mid-playcall");
    // Immediately inside act() — without waiting for next tickHud/pumpEvents:
    assert.equal(h.audio.calling, false, "coach radio stopped immediately inside act()");
    assert.equal(nh.app.flow.stage, "line", "flow transitioned immediately to line");
    assert.equal(nh.app.radioShown, null, "radio caption state cleared");
    assert.equal(nh.radioEvents.at(-1), "hide", "radio caption hidden immediately");
    for (const src of nhRadioSources) {
      assert.equal(src.stoppedAt, 1.35, `no-huddle ${src.clipId} stopped immediately`);
      assert.equal(src.disconnected, true, `no-huddle ${src.clipId} disconnected immediately`);
    }
    const wantCodeClip = qbIds.code(nh.app.state.audibleCode);
    assert.deepEqual(h.activeNonBed().map((s) => s.clipId), [wantCodeClip], "only audible code clip is active");
    assert.equal(h.nonBedSources().some((s) => s.clipId === "radio.cut"), false, "no radio.cut squelch");

    // Advance both flow clock (past original call duration) and timers (past Mike/Slide delay).
    const sourcesAfterAudible = h.nonBedSources().length;
    for (let i = 0; i < 600; i++) {
      nh.clock.t += 1000 / 60;
      nh.flow.tick(1 / 60, nh.clock.t);
      nh.flow.pumpEvents();
    }
    t.mock.timers.tick(8000);
    assert.equal(h.nonBedSources().length, sourcesAfterAudible, "no delayed playcall, Mike, or Slide audio started later");
    assert.equal(nh.events.log.filter((e) => e.name === EV.AT_LINE).length, atLineBefore, "no duplicate AT_LINE after audible");
    assert.equal(nh.events.log.filter((e) => e.name === EV.CALL_END).length, 0, "no late CALL_END after audible");

    // 2. Line replay (R) interrupted by Kill (K / button).
    h.ctx.currentTime = 5.0;
    nh.flow.replayTheCall();
    assert.equal(nh.app.flow.stage, "call");
    assert.equal(nh.app.flow.lineReplay, true);
    assert.equal(h.audio.calling, true);
    const replaySources = h.activeNonBed().slice();
    h.ctx.currentTime = 5.25;
    assert.equal(nh.flow.act({ type: "kill" }), true);
    assert.equal(h.audio.calling, false);
    assert.equal(nh.app.flow.stage, "line");
    assert.equal(nh.app.flow.lineReplay, false);
    assert.equal(nh.radioEvents.at(-1), "hide");
    for (const src of replaySources) {
      assert.equal(src.stoppedAt, 5.25);
      assert.equal(src.disconnected, true);
    }
    const activeAfterKill = h.activeNonBed();
    assert.equal(activeAfterKill.length, 1, "only kill clip active after line replay interrupted");
    assert.ok(h.hasClipOffset(activeAfterKill[0], qbIds.killWord(killWord("shanahan"))), "active clip matches Shanahan kill word");

    // 3. Standard huddle break -> atLine while breakHuddle + teamclap are still playing & Mike/Slide queued.
    h.ctx.currentTime = 9.0;
    const hud = makeFlowHarness();
    hud.flow.startPreparedSnap(hud.game, hud.sc, { huddle: true, playClock: 40 });
    hud.flow.skipAhead(); // emits huddleBreak -> starts breakHuddle (~2.2s) + teamclap
    for (let i = 0; i < 120 && hud.app.huddle; i++) {
      hud.clock.t += 1000 / 60;
      hud.flow.tick(1 / 60, hud.clock.t);
      hud.flow.pumpEvents();
    }
    assert.equal(hud.app.huddle, false, "arrived at the line after 1.6s jog");
    const breakSources = h.activeNonBed().slice();
    assert.ok(breakSources.some((s) => s.clipId.startsWith("q.break.")), "breakHuddle still playing at the line");
    assert.ok(breakSources.some((s) => s.clipId === "sfx.teamclap"), "teamclap still queued at the line");
    h.ctx.currentTime = 10.65;
    assert.equal(hud.flow.act({ type: "audible", concept: hud.app.state.audibles[0] }), true);
    for (const src of breakSources) {
      assert.equal(src.stoppedAt, 10.65, `huddle ${src.clipId} cancelled by audible`);
      assert.equal(src.disconnected, true, `huddle ${src.clipId} disconnected by audible`);
    }
    const wantHudCode = qbIds.code(hud.app.state.audibleCode);
    assert.deepEqual(h.activeNonBed().map((s) => s.clipId), [wantHudCode]);
    const countAfterHudAud = h.nonBedSources().length;
    t.mock.timers.tick(5000);
    assert.equal(h.nonBedSources().length, countAfterHudAud, "no queued Mike or Slide fired after huddle-break audible");

    // 4. Async-loading callVoice handle (pending duration Promise) cancelled before resolving.
    h.ctx.currentTime = 15.0;
    const asyncH = makeFlowHarness();
    let resolveDur;
    const stopCalls = [];
    asyncH.events.setCallVoice({
      speakCall() {
        return {
          duration: new Promise((r) => (resolveDur = r)),
          stop(opts) { stopCalls.push(opts); },
        };
      },
    });
    asyncH.flow.startPreparedSnap(asyncH.game, asyncH.sc, { huddle: false, playClock: 30 });
    assert.equal(asyncH.app.flow.stage, "call");
    assert.ok(asyncH.app.voice, "async voice handle active while loading");
    const origSeconds = asyncH.app.flow.script.seconds;
    assert.equal(asyncH.flow.act({ type: "audible", concept: asyncH.app.state.audibles[0] }), true);
    assert.deepEqual(stopCalls, [{ cut: false }], "async voice handle stopped immediately with cut: false");
    assert.equal(asyncH.app.voice, null, "voice reference cleared");
    assert.equal(asyncH.app.flow.stage, "line", "stage moved to line immediately");
    resolveDur(18.5);
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(asyncH.app.flow.script.seconds, origSeconds, "late async duration resolution ignored");
    assert.equal(asyncH.app.flow.stage, "line", "late async resolution does not restart call stage");
  } finally {
    h.audio.stopPlayCall();
    h.restore();
  }
});

// A recording stand-in for the audio engine, for the wiring's own choices.
function recordingAudio() {
  const log = [];
  const say = (name) => (...args) => {
    log.push([name, ...args]);
    return 1;
  };
  const audio = {
    log,
    calling: false,
    situation: {},
    setSituation(s) { Object.assign(this.situation, s); },
    playCall(_c, opts) { log.push(["playCall", opts]); return { duration: 2, stop() {} }; },
    stopCall() {},
    stopRelay() {},
    stopVoice() {},
    stopPlayCall() { log.push(["stopPlayCall"]); },
    cutRadio() {},
    react(kind) { log.push(["react", kind]); },
    fadeReactions() { log.push(["fadeReactions"]); },
    sfx(name, opts) { log.push(["sfx", name, opts]); },
    pause() { log.push(["pause"]); },
    resume() { log.push(["resume"]); },
    setEnabled(on) { this.enabled = on; },
    qb: Object.fromEntries(["breakHuddle", "mike", "slide", "hut", "killWord", "code", "hardCount", "maxProtect", "bark", "spike"].map((k) => [k, say(k)])),
    named(name) { return log.filter((e) => e[0] === name); },
    sounds() { return log.filter((e) => e[0] === "sfx").map((e) => e[1]); },
  };
  return audio;
}

function wired() {
  const events = createGameEvents();
  const audio = recordingAudio();
  const sound = wireSound(events, audio);
  return { events, audio, sound };
}

const DOWN = { down: 1, togo: 10, los: 30, offenseHome: true, noise: 0, phase: "presnap" };
const LINE = { playClock: 20, mikeNum: 54, slide: -1, phase: "presnap" };

function soundFlow(audio, extraUi = {}) {
  const app = { paused: false, frames: [], replay: null, loopReplay: null, eventsSeen: 0, lastPhase: null, lastEntry: null };
  const events = createGameEvents();
  const sound = wireSound(events, audio);
  const noop = () => {};
  const ui = {
    refresh: noop, closeMenu: noop, loading: noop, loaded: noop, gameReady: noop, summary: noop, situationSummary: noop,
    snapStarting: noop, snapStarted: noop, bark: noop, banner: noop, shake: noop, cheer: noop,
    lowerThird: noop, dots: noop, replayStarted: noop, tape: noop,
    radio: { call: noop, relay: noop, said: noop, cut: noop, hide: noop },
    ...extraUi,
  };
  const prefs = { playbook: "shanahan", terminology: "book", huddleStyle: "standard" };
  let sitCtrl = null;
  const flow = createSnapFlow({
    app,
    events,
    oracle: { analyze: async () => null, daily: async () => null },
    sitHooks: {
      tickPresnap: (dt) => sitCtrl && sitCtrl.tickPresnap(dt),
      applyCommandCost: (d) => sitCtrl && sitCtrl.applyCommandCost(d),
      onBeforeSnap: () => sitCtrl && sitCtrl.onBeforeSnap(),
      onSnapCompleted: (e) => sitCtrl && sitCtrl.onSnapCompleted(e),
    },
    prefs,
    savePrefs: noop,
    tendencies: { observe: noop, finishDaily: noop },
    dateKey: "2026-12-19",
    ui,
    clock: { now: () => 0, later: () => 1, cancel: noop },
  });
  sitCtrl = createSituationsController({ app, flow, prefs, ui });
  return { app, events, flow, sitCtrl, sound };
}

test("wireSound: no-huddle line calls wait for the coach and play once a snap", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const audio = recordingAudio();
  const { app, events, sitCtrl, flow } = soundFlow(audio);
  sitCtrl.start("sb36-patriots-no-timeouts-fg", { seed: "audio-nh", asyncAnalyze: false });
  assert.equal(app.huddle, false);
  assert.equal(audio.situation.hurryUp, true);
  assert.equal(audio.situation.twoMinute, true);
  t.mock.timers.tick(1500);
  assert.equal(audio.named("mike").length, 0, "no Mike call over the coach");
  for (let i = 0; i < 900 && app.flow.stage !== "line"; i++) flow.tick(1 / 60, i * 16.7);
  assert.equal(events.log.filter((e) => e.name === EV.AT_LINE).length, 2);
  t.mock.timers.tick(1000);
  t.mock.timers.tick(3000);
  assert.equal(audio.named("mike").length, 1);
  assert.equal(audio.named("slide").length, 1);
});

test("wireSound: a replayed call holds the unspoken line calls until it ends", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const { events, audio } = wired();
  events.emit(EV.DOWN_START, DOWN);
  events.emit(EV.AT_LINE, LINE);
  t.mock.timers.tick(700);
  assert.equal(audio.named("mike").length, 1);
  events.callVoice.speakCall({ tokens: [] });
  events.emit(EV.CALL_START, { replay: true, atLine: true });
  t.mock.timers.tick(5000);
  assert.equal(audio.named("slide").length, 0, "slide waits out the replay");
  events.emit(EV.CALL_END, {});
  t.mock.timers.tick(1000);
  assert.equal(audio.named("mike").length, 1, "Mike is not said again");
  assert.deepEqual(audio.named("slide"), [["slide", -1]]);
});

test("wireSound: lineCall speaks the player's call and cancels the automatic ones", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const { events, audio, sound } = wired();
  events.emit(EV.DOWN_START, DOWN);
  events.emit(EV.AT_LINE, LINE);
  assert.equal(sound.lineCall("slide", 1), 1);
  events.emit(EV.AT_LINE, LINE);
  t.mock.timers.tick(5000);
  assert.deepEqual(audio.named("slide"), [["slide", 1]]);
  assert.equal(audio.named("mike").length, 0);
  assert.equal(sound.lineCall("mike", 52), 1);
  assert.deepEqual(audio.named("mike"), [["mike", 52]]);
  events.emit(EV.MIKE, { text: "Max protect: backs and tight ends stay in." });
  assert.equal(sound.lineCall("maxProtect", true), 0, "the same max-protect call is said once");
  assert.deepEqual(audio.named("maxProtect"), [["maxProtect", true]]);
  assert.equal(sound.lineCall("maxProtect", false), 1);
  assert.equal(sound.lineCall("shift", 1), 0);
});

test("max protect, Mike and slide interrupt a replayed call", async () => {
  const h = createAudioHarness();
  try {
    await h.loadAll();
    const call = buildCall({ formation: "gunTrips", dir: 1, concept: "stick", kill: "verts", slide: 1, count: 1, system: "westCoast" });
    for (const speak of [() => h.audio.qb.maxProtect(true), () => h.audio.qb.mike(54), () => h.audio.qb.slide(1)]) {
      h.audio.playCall(call, { down: 1, togo: 10 });
      assert.equal(h.audio.calling, true);
      assert.ok(speak() > 0);
      assert.equal(h.audio.calling, false);
    }
    const { app, flow, sitCtrl } = soundFlow(h.audio);
    sitCtrl.start("sb36-patriots-no-timeouts-fg", { seed: "audio-max", asyncAnalyze: false });
    assert.equal(app.flow.stage, "call");
    assert.equal(flow.act({ type: "maxProtect" }), true);
    assert.equal(app.flow.stage, "line");
    assert.equal(h.audio.calling, false);
    assert.ok(h.activeNonBed().some((s) => s.clipId.startsWith("q.max")));
  } finally {
    h.audio.stopPlayCall();
    h.restore();
  }
});

test("wireSound: pause freezes line calls and resume continues them", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const { events, audio, sound } = wired();
  events.emit(EV.DOWN_START, DOWN);
  events.emit(EV.AT_LINE, LINE);
  t.mock.timers.tick(500);
  sound.pause();
  sound.pause();
  t.mock.timers.tick(10000);
  assert.equal(audio.named("mike").length, 0);
  sound.resume();
  sound.resume();
  t.mock.timers.tick(199);
  assert.equal(audio.named("mike").length, 0);
  t.mock.timers.tick(1);
  assert.equal(audio.named("mike").length, 1);
  assert.equal(audio.named("pause").length, 1);
  assert.equal(audio.named("resume").length, 1);
  sound.pause();
  events.emit(EV.DOWN_START, DOWN);
  assert.equal(audio.named("resume").length, 2, "a new snap resumes");
});

test("audio engine: pause suspends the context and holds the call's timer", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const h = createAudioHarness();
  try {
    await h.loadAll();
    const call = buildCall({ formation: "gunTrips", dir: 1, concept: "stick", kill: "verts", slide: 1, count: 1, system: "westCoast" });
    const c = h.audio.playCall(call, { down: 1, togo: 10 });
    t.mock.timers.tick(500);
    h.audio.pause();
    assert.equal(h.ctx.state, "suspended");
    h.audio.unlock();
    assert.equal(h.ctx.state, "suspended", "an unlock gesture leaves a paused game paused");
    t.mock.timers.tick(20000);
    assert.equal(h.audio.calling, true);
    h.audio.resume();
    assert.equal(h.ctx.state, "running");
    t.mock.timers.tick(c.duration * 1000);
    assert.equal(await c.ended, "done");
  } finally {
    h.audio.stopPlayCall();
    h.restore();
  }
});

test("audio engine: turning sound on unlocks it, and muting stops effects, reactions and line calls", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const h = createAudioHarness({ initialState: "suspended" });
  try {
    const audio = createAudio({ base: "https://example.test/qb/audio/" });
    audio.setEnabled(false);
    t.mock.timers.tick(3000);
    assert.equal(audio.context, null);
    audio.setEnabled(true);
    assert.equal(audio.context.state, "running");
    await audio.load();
    for (let i = 0; i < 40; i++) await Promise.resolve();
    const events = createGameEvents();
    wireSound(events, audio);
    events.emit(EV.DOWN_START, DOWN);
    events.emit(EV.AT_LINE, LINE);
    audio.sfx("whistle");
    audio.react("td", { offenseHome: true });
    const playing = h.activeNonBed();
    assert.ok(playing.some((s) => s.clipId === "sfx.whistle"));
    assert.ok(playing.some((s) => s.clipId === "react.td"));
    audio.setEnabled(false);
    for (const s of playing) assert.equal(s.disconnected, true, `${s.clipId} stopped on mute`);
    audio.setEnabled(true);
    t.mock.timers.tick(5000);
    assert.equal(h.nonBedSources().some((s) => s.clipId.startsWith("q.mike.")), false);
  } finally {
    h.restore();
  }
});

test("audio engine: the first call waits up to a second for prefetched clips", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const h = createAudioHarness();
  try {
    const fetched = [];
    const inner = globalThis.fetch;
    let release;
    const gate = new Promise((r) => (release = r));
    globalThis.fetch = async (url) => {
      fetched.push(String(url).split("/").pop());
      if (String(url).endsWith("coach.mp3")) await gate;
      return inner(url);
    };
    const pre = h.audio.prefetch();
    for (let i = 0; i < 20; i++) await Promise.resolve();
    assert.deepEqual(fetched, ["manifest.json", "sfx.mp3", "coach.mp3"]);
    assert.equal(h.audio.context, null, "prefetch needs no AudioContext");
    const loaded = h.audio.load();
    const call = buildCall({ formation: "gunTrips", dir: 1, concept: "stick", kill: "verts", slide: 1, count: 1, system: "westCoast" });
    const c = h.audio.playCall(call, { down: 1, togo: 10 });
    assert.ok(c.duration instanceof Promise);
    assert.equal(h.audio.calling, true);
    t.mock.timers.tick(300);
    release();
    await pre;
    await loaded;
    for (let i = 0; i < 40; i++) await Promise.resolve();
    const seconds = await c.duration;
    assert.equal(c.played, true);
    assert.ok(seconds > h.audio.callDuration(call, { down: 1, togo: 10 }));
    assert.equal(fetched.filter((f) => f === "coach.mp3").length, 1, "coach fetched once");
  } finally {
    h.audio.stopPlayCall();
    h.restore();
  }

  const slow = createAudioHarness();
  try {
    const inner = globalThis.fetch;
    let release;
    const gate = new Promise((r) => (release = r));
    globalThis.fetch = async (url) => {
      if (String(url).endsWith("coach.mp3")) await gate;
      return inner(url);
    };
    const loaded = slow.audio.load();
    const call = buildCall({ formation: "gunTrips", dir: 1, concept: "stick", kill: "verts", slide: 1, count: 1, system: "westCoast" });
    const c = slow.audio.playCall(call, { down: 1, togo: 10 });
    t.mock.timers.tick(1000);
    assert.equal(await c.ended, "skipped");
    assert.ok((await c.duration) > 0);
    const again = slow.audio.playCall(call, { down: 1, togo: 10 });
    assert.equal(typeof again.duration, "number", "only the first call waits");
    release();
    await loaded;
    for (let i = 0; i < 40; i++) await Promise.resolve();
  } finally {
    slow.restore();
  }
});

test("audio engine: a failed late sprite decode is logged", async () => {
  const h = createAudioHarness();
  const warn = console.warn;
  const warned = [];
  try {
    h.audio.unlock();
    const decode = h.ctx.decodeAudioData.bind(h.ctx);
    h.ctx.decodeAudioData = (ab) => (ab._sprite === "relay" ? Promise.reject(new Error("bad relay")) : decode(ab));
    console.warn = (...args) => warned.push(args.join(" "));
    await h.loadAll();
    await new Promise((r) => setTimeout(r, 5));
    assert.ok(warned.some((w) => w.includes("bad relay")));
  } finally {
    console.warn = warn;
    h.restore();
  }
});

test("audio engine: crowd swell survives the dead ball and reactions fade", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const h = createAudioHarness();
  try {
    await h.loadAll();
    const roar = h.sources.find((s) => s.clipId === "bed.roar");
    assert.ok(roar);
    const events = createGameEvents();
    wireSound(events, h.audio);
    events.emit(EV.DOWN_START, DOWN);
    events.emit(EV.RESULT, { kind: "complete", yards: 25, td: false });
    const big = h.activeNonBed().find((s) => s.clipId === "react.big");
    assert.ok(big);
    const bed = roar.dest.dest.gain;
    assert.equal(bed.value, 0.8, "the roar bed swells");
    events.emit(EV.PHASE, { from: "yac", to: "dead" });
    assert.equal(bed.value, 0.8, "the dead ball leaves the swell alone");
    t.mock.timers.tick(4000);
    assert.ok(bed.value < 0.8, "the swell settles afterwards");
    events.emit(EV.DOWN_START, DOWN);
    assert.ok(big.stoppedAt > h.ctx.currentTime, "the reaction fades out on the next snap");
  } finally {
    h.audio.stopPlayCall();
    h.restore();
  }
});

test("audio engine: cadence follows the caption, line calls duck the crowd, and the beat is a footstep", async () => {
  const h = createAudioHarness();
  try {
    await h.loadAll();
    const events = createGameEvents();
    wireSound(events, h.audio);
    events.emit(EV.HUT, { text: "Hut!", n: 1, playClock: 20 });
    assert.match(h.activeNonBed()[0].clipId, /^q\.hut/);
    events.emit(EV.HUT, { text: "Blue eighty, hut!", n: 1, playClock: 20 });
    assert.equal(h.activeNonBed()[0].clipId, "q.cadence.blue80");
    const duck = h.audio.bus.duck.gain.events.find((e) => e.kind === "target" && e.v < 1);
    assert.ok(duck.v < 0.5, "crowd ducks about 7 dB");
    h.audio.stopPlayCall();
    const n = h.sources.length;
    assert.ok(h.audio.sfx("tick") > 0);
    const step = h.sources[n];
    assert.ok(step.buffer.getChannelData(0).some((v) => v !== 0));
    await h.lateDone;
    h.audio.setSituation({ down: 3 });
    h.audio.qb.slide(1);
    const hot = h.activeNonBed().find((s) => s.clipId.startsWith("q.slide"));
    assert.equal(hot.clipId, "q.slide.ram@1");
    assert.ok(hot.dest.gain.value > 1.1, "hot takes are a little louder");
  } finally {
    h.audio.stopPlayCall();
    h.restore();
  }
});

test("audio engine: relay words are leveled", async () => {
  const h = createAudioHarness();
  try {
    h.audio.unlock();
    const decode = h.ctx.decodeAudioData.bind(h.ctx);
    h.ctx.decodeAudioData = async (ab) => {
      if (ab._sprite !== "relay") return decode(ab);
      const sr = 2000;
      const clips = Object.values(manifest.clips).filter((c) => c.sprite === "relay");
      const end = Math.max(...clips.map((c) => c.s + c.d));
      const data = new Float32Array(Math.ceil(end * sr) + 1);
      data[Math.floor(manifest.sprites.relay.marker * sr)] = 0.5;
      clips.forEach((c, i) => {
        const amp = i % 2 ? 0.05 : 0.4;
        for (let k = Math.floor(c.s * sr); k < Math.floor((c.s + c.d) * sr); k++) data[k] = k % 2 ? amp : -amp;
      });
      return { _sprite: "relay", sampleRate: sr, getChannelData: () => data };
    };
    await h.loadAll();
    const call = buildCall({ formation: "gunTrips", dir: 1, concept: "stick", kill: "verts", slide: 1, count: 1, system: "westCoast" });
    h.audio.playRelay(call);
    const gains = h.activeNonBed().filter((s) => s.clipId.startsWith("r.")).map((s) => s.dest.gain.value);
    assert.ok(gains.length > 1);
    assert.ok(gains.every((g) => g >= 0.5 && g <= 2.5));
    assert.ok(gains.some((g) => g !== 1));
  } finally {
    h.audio.stopPlayCall();
    h.restore();
  }
});

test("wireSound: field sounds play when the play happens", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const { events, audio } = wired();
  events.emit(EV.DOWN_START, DOWN);
  events.emit(EV.SNAP, {});
  events.emit(EV.BALL_CAUGHT, { int: true });
  events.emit(EV.BALL_CAUGHT, { int: true });
  events.emit(EV.PLAY_END, { kind: "int" });
  events.emit(EV.WHISTLE, {});
  events.emit(EV.WHISTLE, {});
  assert.deepEqual(audio.sounds(), ["snap", "lineClash", "catch", "hit", "whistle"]);

  const after = (end) => {
    events.emit(EV.DOWN_START, DOWN);
    audio.log.length = 0;
    events.emit(EV.PLAY_END, end);
    return audio.sounds();
  };
  assert.deepEqual(after({ kind: "complete", td: true }), ["catch"]);
  assert.deepEqual(after({ kind: "complete", oob: true }), ["catch"]);
  assert.deepEqual(after({ kind: "incomplete", ballZ: 1.5 }), ["bounce"]);
  assert.ok(audio.named("sfx")[0][2].delay > 0.3);
  assert.deepEqual(after({ kind: "run" }), ["hit"]);
  assert.deepEqual(after({ kind: "scramble", slide: true }), []);
  assert.deepEqual(after({ kind: "sack" }), ["sack"]);
  events.emit(EV.SACK, {});
  assert.deepEqual(audio.sounds(), ["sack"]);
});

test("snap flow forwards the catch and the end of the play before the whistle", () => {
  const audio = recordingAudio();
  let held = null;
  const { app, events, flow, sitCtrl } = soundFlow(audio, { deferSettle: (_s, settle) => ((held = settle), true) });
  sitCtrl.start("sb36-patriots-no-timeouts-fg", { seed: "audio-play", asyncAnalyze: false });
  for (let i = 0; i < 300 && app.state.phase === "presnap"; i++) {
    flow.doSnap();
    flow.tick(1 / 60, i * 16.7);
  }
  const s = app.state;
  s.events.push({ t: s.t, kind: "catch", text: "Caught by X.", phase: "yac" });
  flow.pumpEvents();
  assert.ok(audio.sounds().includes("catch"));
  s.phase = "dead";
  s.result = { kind: "complete", yards: 5, catcher: s.offense[1].id, by: s.defense[0].id, t: s.t };
  flow.tick(1 / 60, 6000);
  assert.ok(events.log.some((e) => e.name === EV.PLAY_END));
  assert.ok(audio.sounds().includes("hit"));
  assert.ok(!audio.sounds().includes("whistle"));
  if (held) held();
  assert.equal(audio.sounds().filter((n) => n === "catch").length, 1);
});

test("Situations clock and special-teams events are voiced by the wiring", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const audio = recordingAudio();
  const { app, events, sitCtrl, sound } = soundFlow(audio);
  const game = sitCtrl.start("sb36-patriots-no-timeouts-fg", { seed: "test-delay", asyncAnalyze: false });
  const s = game.sitGame.series;
  s.clock = 50;
  s.running = true;
  s.twoMinute = true;
  s.playClock = 2;
  sitCtrl.tickPresnap(3);
  assert.equal(app.state.result.kind, "delay");
  assert.deepEqual(audio.sounds(), ["whistle"]);
  assert.deepEqual(audio.named("react"), [["react", "penaltyOffense"]]);
  t.mock.timers.tick(5000);
  assert.equal(audio.named("mike").length, 0, "no line call after a delay");

  s.running = true;
  s.clock = 40;
  audio.log.length = 0;
  sitCtrl.doSpike();
  assert.deepEqual(audio.sounds(), ["snap", "throw", "bounce", "whistleShort"]);
  assert.equal(audio.named("spike").length, 1);
  assert.ok(audio.named("playCall")[0][1].delay > 0.5, "the next call waits for the spike");

  t.mock.timers.tick(3000);
  s.running = true;
  audio.log.length = 0;
  assert.ok(sound.situationSnap("spike") > 0);
  sitCtrl.doSpike();
  assert.equal(audio.named("spike").length, 1, "an early spike is not voiced twice");

  t.mock.timers.tick(3000);
  s.los = 70;
  s.clock = 4;
  s.running = false;
  audio.log.length = 0;
  sitCtrl.doFieldGoal();
  assert.deepEqual(audio.sounds(), ["hit"]);
  sitCtrl.advancePossessionStep();
  sitCtrl.nextSnap();
  assert.equal(events.log.filter((e) => e.name === EV.SITUATION && e.detail.kind === "final").length, 1);
  assert.ok(audio.sounds().includes("whistle"));
});
