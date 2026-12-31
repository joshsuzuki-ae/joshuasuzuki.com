// What First Person says and draws about screens under setup.screenRules:
// the result slab, lower third, breakdown, tape, summaries, live cue,
// yardage, guide, help and diagrams.
import test from "node:test";
import assert from "node:assert/strict";
import { createSnap, command, screenCue, CONCEPTS } from "../qb/js/sim/engine.js";
import { buildScenario, recordSnap, createGame, startSnap } from "../qb/js/sim/game.js";
import { createRng } from "../qb/js/sim/rng.js";
import { KNOBS } from "../qb/js/sim/knobs.js";
import { PLAYBOOK_ORDER } from "../qb/js/sim/playbooks.js";
import { dailyPlays, dailyPackage, dailyKills } from "../qb/js/sim/daily-plays.js";
import { SCREEN, FOUL, SCREEN_WORDS as W, foulRisk, foulZone, foulYards, enforceScreen, screenCap, screenFeedback, passWords, contactWords } from "../qb/js/sim/screen-rules.js";
import { SNAP_OPTIONS } from "../qb/fp/js/options.js";
import * as M from "../qb/fp/js/hud/result-model.js";
import { timelineMarks } from "../qb/fp/js/hud/result-transport-model.js";
import { pagesOf } from "../qb/fp/js/hud/breakdown-pages.js";
import { TAPE_ROOM } from "../qb/fp/js/hud/tape-words.js";
import { CUES, CUE_HOLD, FLAG_BANNER, screenCueOf, createCueHold, flagDown, PRACTICE_HINTS, practiceHint } from "../qb/fp/js/hud/screen-cue-model.js";
import { bannerOf, earlyBanner, bannerDetail, toastOf } from "../qb/fp/js/hud/live-words.js";
import { yardProgress } from "../qb/fp/js/hud/live-banner.js";
import { behindLine } from "../qb/fp/js/hud/screen-path.js";
import { yardageState } from "../qb/fp/js/yardage.js";
import { playDiagram, layoutCardMarkers } from "../qb/fp/js/play-card.js";
import { audiblePreview } from "../qb/fp/js/hud/presnap-audibles-model.js";
import * as runs from "../qb/fp/js/controls/guide-runs/index.js";
import { RULE_TIP, RULE_LINES, RULE_CARDS, ruledScreen } from "../qb/fp/js/controls/guide-screen.js";
import { explainGrade } from "../qb/fp/js/controls/guide-grade.js";
import { wordsOf, ICONS } from "../qb/fp/js/controls/guide-kit.js";
import { createTips, TIPS_STORE } from "../qb/fp/js/controls/guide-tips.js";
import { createReader } from "../qb/fp/js/controls/guide-read.js";
import { bindingsFor } from "../qb/fp/js/controls/bindings.js";
import { controlsFor } from "../qb/fp/js/menus/settings.js";
import { snapWords, tellSnap, snapRow, bookPlays, bookDiagram, screenRulesFor } from "../qb/fp/js/menus/model.js";
import { playFacts, FIELD } from "../qb/fp/js/menus/pickers.js";
import { snapDetail } from "../qb/fp/js/menus/finals.js";
import { tipsFor } from "../qb/fp/js/menus/loading.js";
import { BROKEN, shippedSnaps, atLine } from "./qb-sim/hud-snaps.mjs";
import { SCREENS, screenGame, screenSetup, screenSnap, playScreen, playedScreens } from "./qb-sim/screen-snaps.mjs";

const strings = (o, out = []) => {
  if (typeof o === "string") out.push(o);
  else if (o && typeof o === "object") for (const v of Object.values(o)) strings(v, out);
  return out;
};
const sound = (t, where = "") => {
  assert.ok(!BROKEN.test(t.replace(/[+-]0\.5\b/g, "half")), `${where}: "${t}"`);
  assert.equal(t, t.trim(), `${where}: stray space in "${t}"`);
};
const own = (t, where = "") => {
  sound(t, where);
  assert.ok(!/\b(window|hitch)\b|\u2212/i.test(t), `${where}: "${t}"`);
};

const PLAYED = playedScreens(60).map((p, i) => ({ ...p, i, entry: recordSnap(screenGame(), p.sc, p.s) }));
const RISKY = PLAYED.filter((p) => M.screenFacts(p.s, p.entry));
const first = (outcome) => RISKY.find((p) => M.screenFacts(p.s, p.entry).outcome === outcome);
const off = (setup) => {
  const { screenRules, ...rest } = setup;
  return rest;
};

// Hundreds of judged throws, ruled on and worded by the engine itself.
function made(n) {
  const dice = createRng("screen-card");
  const pick = (xs) => xs[Math.floor(dice.next() * xs.length)];
  const base = first("accepted").entry.grade;
  const out = [];
  for (let i = 0; i < n; i++) {
    const pass = Math.round((0.1 + dice.next() * 5.5) * 10) / 10;
    const contact = Math.round((1.1 + dice.next() * 4) * 10) / 10;
    const risk = foulRisk(pass, contact);
    const zone = foulZone(risk);
    const los = pick([1, 6, 15, 40, 70, 95]);
    const down = 1 + (i % 4);
    const togo = pick([2, 6, 10]);
    const caught = dice.next() < 0.75;
    const flag = caught && dice.next() < risk;
    const [who, by] = pick([["H", "Z"], ["RB", "X"], ["Y", "F"], ["FB", "RB"]]);
    const R = { id: "a", flag, call: null };
    const s = { los, down, togo, setup: { screenRules: true, scramble: i % 3 !== 0 }, screen: { rules: R }, byId: { a: { label: who }, b: { label: by } }, throwInfo: { targetId: "a", t: 2.6 } };
    const call = { safe: false, pass, contact, by: "b", on: "d", risk: zone === "grey" ? Math.min(0.99, Math.round(risk * 100) / 100) : risk, zone, caught, catcher: caught ? "a" : null, flag, outcome: flag ? "flag" : "none", yards: foulYards(los) };
    R.call = s.throwInfo.screen = call;
    const yards = pick([-12, -3, 0, 0.3, 4, 9, 23]);
    const td = caught && los + yards >= 100;
    const ran = caught ? { kind: "complete", yards, td, catcher: "a" } : { kind: "incomplete", yards: 0, why: pick(["dropped", "contested", "off target"]) };
    const result = (s.result = enforceScreen(s, ran));
    const { cap, why } = screenCap(call);
    const was = pick([1, 0, -0.5, -1.5]);
    const notes = screenFeedback(s, call, result);
    const grade = { ...base, play: Math.min(was, cap), why, release: W.release, film: [], everyThrow: [], best: null, checks: { screen: { ...call, cap, was } }, notes: result.kind === "penalty" ? notes : ["Gain of 4.", ...notes] };
    const mode = i % 2 ? "situation" : "daily";
    const scenario = { down, togo, los, ...(mode === "situation" ? { isTwoPt: false } : {}) };
    const entry = { scenario, result, grade, firstDown: result.kind === "complete" && !td && yards >= togo };
    if (mode === "situation" && i % 11 === 0) entry.twoPt = { good: false };
    const over = mode === "situation" && i % 7 === 0 ? { kind: i % 3 ? "clock" : "downs" } : null;
    out.push({ s, entry, call, mode, over });
  }
  return out;
}
const MADE = made(600);

test("every sentence of the engine's is recognized, whatever fills it", () => {
  for (const [key, word] of Object.entries(W)) {
    const fills = typeof word === "string" ? [word] : key === "caught" || key === "thrown" ? [0.2, 1.2, 4.6].map((d) => word("RB", passWords(d), "Z", contactWords(d + 1))) : [0, 1, 7, 10].map((n) => word(n, 23));
    for (const t of fills) assert.equal((M.screenWord(t) || {}).key, key, t);
  }
  assert.deepEqual(M.screenWord(W.caught("H", passWords(0.4), "Z", contactWords(1.2))), { key: "caught", who: "H", by: "Z" });
  assert.deepEqual(M.screenWord(W.thrown("RB", passWords(3), "Y", contactWords(4))), { key: "thrown", who: "RB", by: "Y" });
  for (const t of ["", "Gain of 4.", "Moves the chains: +16.", "Late: his moment was 1.30 s and you pressed throw at 2.28 s."]) assert.equal(M.screenWord(t), null, t);
  assert.equal(M.screenWhy(W.whyClear), "clear");
  assert.equal(M.screenWhy(W.whyGrey), "grey");
  assert.equal(M.screenWhy("Late to H."), "");
});

test("one template at most holds in each group, and each is used", () => {
  const used = new Set();
  const always = ["why", "coach", "zone", "tape"];
  for (const { s, entry, mode, over } of MADE) {
    const f = M.screenFacts(s, entry, { mode, over });
    assert.ok(f);
    for (const [group, list] of Object.entries(M.SCREEN_LINES)) {
      const hits = list.filter((t) => t.when(f));
      assert.ok(hits.length <= 1, `${group}: ${hits.map((t) => t.id)}`);
      const must = always.includes(group) || (["back", "after"].includes(group) ? f.accepted : ["call", "gist"].includes(group) ? !f.accepted : group === "late" ? f.down < 4 && !f.two : false);
      if (must) assert.equal(hits.length, 1, `${group} for ${f.outcome}`);
      for (const t of hits) {
        used.add(t.id);
        own(t.say(f), t.id);
      }
    }
  }
  const bare = M.screenFacts(null, { result: { kind: "penalty", why: FOUL, yards: -10 }, grade: { play: -1, notes: [] } });
  used.add(M.lineOf("why", bare).id);
  own(M.lineOf("why", bare).text);
  used.add(M.lineOf("coach", { ...bare, shovel: true }).id);
  // (The same on a screen inside another play.)
  for (const { s, entry, mode, over } of MADE) {
    const f = { ...M.screenFacts(s, entry, { mode, over }), option: true };
    for (const group of ["gist", "late", "tape"]) {
      const hits = M.SCREEN_LINES[group].filter((t) => t.when(f));
      assert.ok(hits.length <= 1, group);
      for (const t of hits) {
        used.add(t.id);
        own(t.say(f), t.id);
      }
    }
  }
  for (const list of Object.values(M.SCREEN_LINES)) for (const t of list) assert.ok(used.has(t.id), `${t.id} never used`);
});

function checkCard(s, entry, opts = {}) {
  const r = entry.result;
  const call = entry.grade.checks.screen;
  const f = M.screenFacts(s, entry, opts);
  const o = M.outcomeOf(s, entry, opts);
  const why = M.reasonOf(s, entry, opts);
  const low = M.screenLower(s, entry, opts);
  const sum = M.screenSummary(s, entry, opts);
  const more = M.screenMore(s, entry, opts);
  const where = `${f.outcome} ${f.zone} ${f.mode}`;
  for (const t of strings([o, why, low, sum, more])) own(t, where);
  assert.equal(why.id, "screen");
  assert.ok(why.full.startsWith(why.text) && why.text.length <= 130, why.text);
  assert.ok(why.link && why.link.length <= 80, why.link);
  assert.ok(why.text.includes(f.who) && why.text.includes(`while ${f.by} blocked`), why.text);
  assert.ok(!/\b0 yd\b/.test(why.text), why.text);
  assert.ok(sum.length <= 400);
  if (r.kind === "penalty") {
    assert.equal(o.title, entry.twoPt ? o.title : "Flag");
    assert.ok(o.flag);
    if (!entry.twoPt) assert.equal(o.yards, call.yards ? `-${call.yards}` : M.yardsText(0));
    assert.equal(why.screen.foul, "Offensive pass interference");
    assert.match(why.screen.back, /called back\.$/);
    if (r.calledBack.td && !entry.twoPt) assert.equal(why.screen.back, "Touchdown called back.");
    assert.match(why.screen.coach, /behind the line/);
    assert.equal(low.lines.length, 3);
    assert.match(sum, /^Offensive pass interference\. /);
    const replays = /replay/i.test(strings([why, low, more]).join(" "));
    assert.equal(replays, f.mode === "situation" && !f.two && (!f.over || f.over === "clock"), `${where}: ${why.screen.after}`);
  } else {
    assert.ok(!o.flag && why.tag, where);
    assert.equal(low.lines.length, 1);
    assert.ok(low.lines[0].length <= 70, low.lines[0]);
    assert.match(why.link, r.declined ? /declined/ : /^No flag/, where);
    assert.ok(!/called back|replay/i.test(strings([why, low, sum]).join(" ")), where);
    if (r.declined) assert.ok(o.tags.some((t) => t.text === "Flag declined"));
  }
  const tape = M.tapeCaption({ title: "Catch point", text: entry.grade.notes[0] }, s, entry);
  const rel = M.tapeCaption({ title: "Release", text: `Ball out at 2.60 s to ${f.who}. ${entry.grade.release}` }, s, entry);
  for (const c of [tape, rel]) {
    for (const t of Object.values(c)) own(t, where);
    assert.ok(c.head && c.text && c.text.length <= TAPE_ROOM + 12, c.text);
    assert.ok(c.aside.length <= 14 && !c.aside.includes("·"), c.aside);
  }
  assert.equal(rel.text, W.release);
  const marks = timelineMarks({ release: 60, arrive: 90, caught: f.caught }, 5, 1 / 60, s, entry);
  assert.equal(marks[1].label === "Flag", f.accepted || f.outcome === "declined");
}

test("hundreds of judged throws read soundly on every surface", () => {
  const seen = new Set();
  for (const { s, entry, mode, over } of MADE) {
    checkCard(s, entry, { mode, over });
    const f = M.screenFacts(s, entry);
    seen.add(f.outcome);
    assert.equal(f.mode, mode, "the scenario tells the mode");
    const sec = M.screenSection(s, entry, M.reasonOf(s, entry));
    assert.equal(sec.stats.length, 3);
    for (const t of strings(sec)) own(t);
    const told = M.screenNotes(s, entry);
    for (const n of entry.grade.notes) assert.equal(told(n), n !== "Gain of 4.", n);
    // With the play gone, the names come back from the engine's notes.
    const later = M.screenFacts(null, entry);
    assert.equal(later.who, f.who);
    assert.equal(later.by, f.by);
    assert.equal(later.run, f.run);
  }
  assert.deepEqual([...seen].sort(), ["accepted", "declined", "missed", "spared"]);
});

test("played screens: the slab, the breakdown, the summaries and the guide", () => {
  const seen = new Set();
  for (const { s, entry, i } of RISKY) {
    checkCard(s, entry);
    checkCard(s, entry, { mode: "situation" });
    const f = M.screenFacts(s, entry);
    seen.add(f.outcome);
    assert.equal(f.why, f.zone);
    assert.equal(f.who, s.byId[s.throwInfo.targetId].label);
    const b = M.breakdownOf(s, entry);
    for (const t of strings(b)) sound(t, `snap ${i}`);
    assert.equal(b.sections[0].id, "screen");
    assert.equal(pagesOf(b.sections)[0].lead[0].id, "screen");
    const rest = strings(b.sections.slice(1));
    for (const t of rest) assert.ok(!M.screenWord(t) && !/doesn't count|replay the down|already blocking|blocking more than a yard/.test(t), `repeated: ${t}`);
    for (const sec of b.sections) if (sec.id === "decision" || sec.id === "timing") assert.ok(!sec.verdict || sec.verdict.tone !== "good", "no praise");
    const kept = { ...entry };
    tellSnap(kept, s);
    assert.equal(snapRow(kept).why, M.screenSummary(s, entry));
    if (f.accepted) assert.match(kept.told.outcome, /^Flag /);
    const d = snapDetail(entry);
    assert.ok(d && d.notes[0] === M.lineOf("coach", f).text, JSON.stringify(d));
    assert.ok(d.facts.some((x) => x.label === `${f.by} blocked at`), "the blocker's name is kept");
    const e = explainGrade(entry.grade, entry.result);
    assert.ok(e.id.startsWith("screen-") && e.line.length <= 72, e.line);
    assert.equal(e.id, f.accepted ? "screen-flag" : f.outcome === "declined" ? "screen-declined" : `screen-${f.zone}`);
  }
  for (const k of ["accepted", "spared", "missed"]) assert.ok(seen.has(k), k);
});

test("legal throws, interceptions and other plays are left alone", () => {
  let n = 0;
  for (const { s, entry } of PLAYED) {
    const call = entry.grade.checks && entry.grade.checks.screen;
    if (call && entry.result.kind !== "int") continue;
    n++;
    assert.equal(M.screenFacts(s, entry), null);
    assert.equal(M.screenLower(s, entry), null);
    assert.equal(M.screenSummary(s, entry), "");
    assert.notEqual(M.reasonOf(s, entry).id, "screen");
    assert.ok(!("flag" in M.outcomeOf(s, entry)));
    assert.ok(!M.breakdownOf(s, entry).sections.some((x) => x.id === "screen"));
    assert.equal(snapWords(entry, s).reason, M.reasonOf(s, entry).text);
    const e = explainGrade(entry.grade, entry.result);
    assert.ok(!e || !e.id.startsWith("screen-"));
  }
  assert.ok(n >= 10);
  const { s, entry } = first("missed");
  const picked = { ...entry, result: { kind: "int", yards: 0, by: s.defense[5].id } };
  assert.equal(M.screenFacts(s, picked), null);
  const delay = { result: { kind: "delay", yards: -5 }, grade: { play: -1, why: "Delay of game.", notes: [] } };
  assert.equal(M.screenFacts(null, delay), null);
});

test("the drive's own wording of a flag is not repeated", () => {
  const { s, entry } = first("accepted");
  const told = M.screenNotes(s, entry);
  assert.ok(told("Flag: offensive pass interference. The catch doesn't count and the game is over."));
  const t = toastOf("Offensive pass interference: the game is over.");
  assert.equal(t.text, "The game is over");
});

test("the live cue warns only once a throw would risk a flag", () => {
  for (const down of [true, false]) for (const zone of ["", "legal", "grey", "clear"]) for (const past of [true, false]) {
    const hits = CUES.filter((c) => c.when({ down, zone, past, who: "H" }));
    assert.equal(hits.length, down || zone === "grey" || zone === "clear" ? 1 : 0);
    for (const c of hits) for (const who of ["RB", ""]) {
      const w = c.say({ down, zone, past, who });
      own(`${w.label} ${w.text}`);
      assert.ok(`${w.label} ${w.text}`.length <= 36, w.text);
    }
  }
  let warned = 0;
  let flagged = 0;
  for (const i of [0, 1, 3, 4]) {
    const s = screenSnap(screenSetup(i).setup, { calm: true, extra: { throwSeed: 7 } });
    const R = s.screen.rules;
    const hold = createCueHold();
    let saw = false;
    let down = false;
    playScreen(s, () => R.turnAt + 1.1, {
      type: "bullet",
      each(q) {
        if (q.phase === "live" && Math.round(q.t * 60) % 4) return;
        const c = hold(q, screenCue);
        if (q.phase === "live" && q.t <= R.turnAt) assert.equal(c, null);
        if (c && c.id !== "flag") {
          saw = true;
          assert.ok(c.text.startsWith(q.byId[R.id].label));
        }
        if (q.phase === "air") assert.equal(c, null);
        if (q.phase === "yac") {
          assert.equal(!!c && c.id === "flag", flagDown(q));
          const yd = yardageState(q);
          if (flagDown(q)) {
            down = true;
            assert.equal(yd.tag, "FLAG");
            assert.ok(!yd.td && !yd.firstDown);
            assert.equal(yardProgress(yd, q), null);
          } else assert.ok(!yd.flag);
        }
        if (q.phase === "dead") assert.equal(c, null);
      },
    });
    warned += saw;
    flagged += down;
  }
  assert.ok(warned >= 3 && flagged >= 1, `${warned} warned, ${flagged} flagged`);

  // A brief gap doesn't flicker it, and it doesn't step back down.
  const s = { phase: "live", t: 3, los: 40, ball: { state: "held" }, screen: { rules: {} }, byId: { a: { label: "H", y: 41 } } };
  let now = { id: "a", risk: 1, zone: "clear" };
  const hold = createCueHold();
  const read = () => now;
  assert.deepEqual(hold(s, read), { id: "clear", label: "Flag likely", text: "H past the line" });
  now = { id: "a", risk: 0.5, zone: "grey" };
  assert.equal(hold(s, read).id, "clear");
  now = { id: "a", risk: 0, zone: "legal" };
  s.t += CUE_HOLD / 2;
  assert.equal(hold(s, read).id, "clear");
  s.t += CUE_HOLD;
  assert.equal(hold(s, read), null);
  s.byId.a.y = 39.5;
  assert.equal(screenCueOf(s, () => ({ id: "a", risk: 0.4, zone: "grey" })).text, "H headed past the line");
  assert.equal(screenCueOf({ ...s, screen: {} }, () => ({ id: "a", risk: 1, zone: "clear" })), null);
});

test("the banner, toasts and yardage show the penalty", () => {
  const { s, entry } = first("accepted");
  const cost = entry.result.penalty.yards;
  assert.equal(earlyBanner(s), FLAG_BANNER);
  const b = bannerOf(FLAG_BANNER, "bad");
  assert.equal(b.title, "Flag");
  assert.equal(bannerDetail(b, s), `Pass interference · -${cost} yds`);
  assert.equal(bannerOf("Delay of game").kind, "delay");
  assert.match(bannerDetail(bannerOf("2-Pt Failed"), s), /pass interference/);
  assert.deepEqual([toastOf(W.note(10)).text, toastOf(W.note(10)).note], ["10 yards", "Catch called back"]);
  assert.equal(toastOf(W.note(1)).text, "1 yard");
  assert.equal(toastOf(W.note(0)).text, "Catch called back");
  const ev = s.events.find((e) => e.kind === "flag");
  assert.equal(toastOf(ev.text, ev.kind).label, "Flag");
  const yd = yardageState(s, { entry });
  assert.equal(yd.yards, -cost);
  assert.equal(yd.tag, "PENALTY");
  assert.ok(yd.final && !yd.td && !yd.firstDown);
  assert.equal(yardageState(s, { entry, isTwoPt: true }), null, "a try enforces no yards");
  assert.equal(yardageState(s, { entry, replay: true, tape: { step: 10, t: 1 }, frameCount: 300, view: { phase: "live" } }), null);
  assert.equal(yardageState(s, { entry, replay: true, tape: { step: 200, t: 4 }, frameCount: 300, view: { phase: "yac" } }).tag, "FLAG");
  assert.equal(yardageState(s, { entry, replay: true, tape: { step: 299, t: 6 }, frameCount: 300, view: { phase: "dead" } }).tag, "PENALTY");
  const other = first("spared");
  assert.ok(!yardageState(other.s, { entry: other.entry }).flag);
});

const pre = (setup) => {
  const s = createSnap({ ...setup, playClock: 20 });
  command(s, { type: "set" });
  return s;
};

function guide(seen = {}) {
  const data = { [TIPS_STORE]: JSON.stringify({ seen, on: true, snaps: 3 }) };
  const storage = { getItem: (k) => (k in data ? data[k] : null), setItem: (k, v) => (data[k] = String(v)) };
  const app = { state: null, game: null, scenario: null, look: { yaw: 0 }, pocket: { mode: "play" }, touch: false, lookSource: "mouse" };
  const ctx = { app, view: { mode: "helmet" }, params: new URLSearchParams("") };
  const reader = createReader(ctx);
  const tips = createTips({ ctx, storage, only: "", packs: { runs } });
  let shown = null;
  const wait = (sec) => {
    for (let t = 0; t < sec - 1e-9; t += 0.1) shown = tips.tick(reader.read({ w: 1440, h: 900 }), 0.1, null, false);
    return shown;
  };
  const begin = (sc, setup) => {
    Object.assign(app, { game: screenGame(), scenario: sc, state: pre(setup), lastEntry: null, huddle: false, flow: { stage: "line" }, breakdownOpen: false, keying: { huts: 0 } });
    return wait(0.2);
  };
  return { begin, wait };
}

test("the guide teaches the rule and its grey area only where the rule is on", () => {
  const kinds = new Set();
  SCREENS.forEach((_, i) => {
    const { setup } = screenSetup(i);
    const p = runs.specialOf(pre(setup));
    assert.ok(p && p.ruled, SCREENS[i].join(" "));
    kinds.add(p.kind);
    const live = screenSnap(setup);
    assert.ok(ruledScreen(live) && runs.specialOf(live).ruled);
    assert.ok(!runs.specialOf(pre(off(setup))).ruled);
  });
  assert.equal(kinds.size, RULE_CARDS.length);
  const base = { phase: "line", clock: 20, count: 2, reads: 1, labels: { primary: "Hut" } };
  const devices = [{ device: "desktop", source: "mouse" }, { device: "desktop", source: "keys" }, { device: "desktop", source: "mouse", pad: true }, { device: "touch" }, { device: "touch", stickMode: true }];
  for (const d of devices) for (const kind of kinds) for (const id of ["screen", RULE_TIP]) for (const lesson of [null, "throw"]) {
    const c = runs.copyFor({ id, kind, ruled: true }, { ...base, ...d }, lesson);
    const w = wordsOf(c);
    own(w);
    assert.ok(w.split(/\s+/).length <= 26, w);
    assert.match(w, /flag/);
    assert.match(w, /grey area/);
    assert.ok(ICONS[c.icon]);
    if (d.device === "touch") assert.ok(!JSON.stringify(c).includes('"keys"'), w);
  }
  assert.ok(!/flag/.test(wordsOf(runs.copyFor({ id: "screen", kind: "bubble" }, { ...base, ...devices[0] }))));

  const { sc, setup } = screenSetup(0);
  const g = guide();
  assert.equal(g.begin(sc, setup).id, "runs:screen");
  g.wait(2);
  const next = screenSetup(6);
  assert.equal(g.begin(next.sc, next.setup), null, "learned with the first screen");
  const vet = guide({ "runs:screen": 1 });
  assert.equal(vet.begin(sc, setup).id, `runs:${RULE_TIP}`, "a player who knew screens hears the rule");
  assert.equal(vet.wait(1).id, `runs:${RULE_TIP}`);
  assert.equal(guide({ "runs:screen": 1 }).begin(sc, off(setup)), null);

  for (const why of [W.whyClear, W.whyGrey, "Late."]) for (const kind of ["penalty", "complete", "incomplete"]) for (const declined of [false, true]) {
    const f = { v: -1, why, kind, foul: kind === "penalty" ? FOUL : "", declined };
    assert.equal(RULE_LINES.filter(([, holds]) => holds(f)).length, why === "Late." ? 0 : 1);
  }
  for (const [, , line] of RULE_LINES) assert.ok(line.length <= 72, line);
});

test("help and loading tips cover the rule only where it is on", () => {
  for (const [kind, device] of [["keys", "desktop"], ["touch", "touch"]]) {
    const groups = controlsFor(kind, bindingsFor(device));
    assert.equal(M.withScreenHelp(groups, false), groups);
    const ids = M.withScreenHelp(groups, true).map((g) => g.id);
    assert.equal(ids[ids.indexOf("pocket") + 1], "screens");
  }
  const text = (mode) => M.screenHelp(mode).rows.map((r) => `${r.action}. ${r.hint}`).join(" ");
  for (const mode of ["", "daily", "situation"]) own(text(mode));
  assert.match(text("situation"), /down is replayed/);
  assert.ok(!/replay/.test(text("daily")) && /snap is used/.test(text("daily")));
  assert.ok(text("").includes(`${SCREEN.clearContact} yards`));
  assert.equal(screenRulesFor(), !!SNAP_OPTIONS.screenRules);
  assert.equal(screenRulesFor({ inGame: true, app: { state: { setup: {} } } }), false);
  assert.equal(screenRulesFor({ inGame: true, app: {}, game: { options: { snapOptions: { screenRules: true } } } }), true);
  for (const kind of ["", "daily", "situation"]) {
    assert.ok(tipsFor({ kind, screens: true }).includes(M.SCREEN_TIP), kind);
    assert.ok(!tipsFor({ kind, screens: false }).includes(M.SCREEN_TIP), kind);
  }
});

const apart = (a, b) => Math.abs(a.x - b.x) >= a.hw + b.hw - 0.5 || Math.abs(a.y - b.y) >= a.hh + b.hh - 0.5;

test("the play card draws every screen behind the line", () => {
  const sit = { daily: true, weather: null, down: 1, togo: 10, los: 40, ballX: 26.65, quarter: "Q2", clock: "8:00", score: 0, us: 7, them: 7, runCredibility: 0.6 };
  let n = 0;
  for (const book of PLAYBOOK_ORDER) {
    const game = (o) => createGame("daily", KNOBS, { dateKey: "2026-12-29", playbook: book, terminology: "book", prebuilt: { scenarios: [], weather: null }, snapOptions: o });
    const on = game({ ...SNAP_OPTIONS });
    const without = game(off(SNAP_OPTIONS));
    for (const p of dailyPlays(book)) {
      if (CONCEPTS[p.concept].family !== "screen") continue;
      for (const formation of p.formations) for (const dir of [1, -1]) {
        const sc = buildScenario(createRng(`card:${n}`), sit, KNOBS, { package: dailyPackage(book, { concept: p.concept, formation, kill: dailyKills(book, p.concept, formation)[0] }), coverage: "cover3", dir });
        const d = playDiagram(startSnap(on, sc), sc);
        const where = `${book} ${p.concept} ${formation}`;
        const sk = d.skills.find((x) => x.legal);
        assert.ok(sk, where);
        assert.ok(sk.route.every((q) => q.y < d.los), where);
        if (dir > 0) assert.ok(!playDiagram(startSnap(without, sc), sc).skills.some((x) => x.legal || "legal" in x));
        for (const size of [{ w: 298, h: 167 }, { w: 238, h: 133 }, { w: 234, h: 116 }, { w: 520, h: 300 }]) {
          const L = layoutCardMarkers(d, size);
          const node = L.nodes.find((x) => x.sk.legal);
          assert.ok(node.route.length > 1 && node.route.every((q) => q.y > L.losY && q.y <= size.h && q.x >= 0 && q.x <= size.w), `${where} at ${size.w}`);
          const all = [...L.nodes, ...L.badges, L.qb];
          all.forEach((a, i) => {
            assert.ok(a.x - a.hw >= 0 && a.y - a.hh >= 0 && a.x + a.hw <= size.w && a.y + a.hh <= size.h, `${where}: inside at ${size.w}x${size.h}`);
            if (size.h > 120) assert.ok(apart(a, L.line) && all.slice(i + 1).every((b) => apart(a, b)), `${where}: apart at ${size.w}x${size.h}`);
          });
          const badge = L.badges.find((b) => b.sk.legal);
          if (size.h > 120) assert.ok(badge.y > L.losY, `${where}: number behind the line`);
          if (size.w >= 298) assert.ok(Math.abs(badge.y - badge.end.y) < 1 && Math.sign(badge.x - badge.end.x) === Math.sign(badge.end.x - node.route[0].x), `${where}: number past the arrow at ${size.w}x${size.h}`);
        }
        const mini = layoutCardMarkers(d, { w: 80, h: 40, mini: true });
        assert.ok(mini.nodes.find((x) => x.sk.legal).route.every((q) => q.y > mini.losY));
        n++;
      }
    }
  }
  assert.ok(n >= 10, `${n} cards`);
  assert.ok(!audiblePreview(pre(screenSetup(0).setup), "stick").skills.some((x) => x.legal));
  const plain = atLine(shippedSnaps(12).find((x) => !["screen", "rpo"].includes(CONCEPTS[x.scenario.concept].family)));
  assert.ok(!playDiagram(plain).skills.some((x) => x.legal));
  assert.ok(audiblePreview(plain, "rbScreen").skills.some((x) => x.legal), "an audible to a screen too");
  const path = behindLine([{ x: 50, y: 110 }, { x: 80, y: 90 }], { los: 100, air: 10, run: 30, left: 0, right: 300, bottom: 160 });
  assert.ok(path.every((q) => q.y >= 100));
});

test("the menus' diagrams draw screens behind the line", () => {
  const los = FIELD.top * 10;
  let n = 0;
  for (const pool of ["daily", "book"]) for (const book of PLAYBOOK_ORDER) {
    bookPlays(book, pool).forEach((p, i) => {
      const screen = CONCEPTS[p.concept].family === "screen" || p.concept === "shovel";
      if (!screen) {
        if (i < 3) assert.deepEqual(bookDiagram(book, i, pool, true), bookDiagram(book, i, pool, false));
        return;
      }
      const man = bookDiagram(book, i, pool, true).find((m) => m.legal);
      assert.ok(man && man.route.every((q) => q.y < 0), `${book} ${p.concept}`);
      assert.ok(!bookDiagram(book, i, pool, false).some((m) => "legal" in m));
      const f = playFacts(book, i, pool, true);
      const drawn = f.men.find((m) => m.legal);
      assert.ok(drawn.pts.every((q) => q.y > los), `${book} ${p.concept}`);
      assert.ok(drawn.mark.y > los && drawn.mark.y <= f.view[1] + f.view[3]);
      assert.ok(!playFacts(book, i, pool, false).men.some((m) => m.legal));
      n++;
    });
  }
  assert.ok(n >= 5, `${n} diagrams`);
});

test("practice says how to try the rule before its first snaps", () => {
  const seen = new Set();
  for (let i = 0; i < 60; i++) {
    const s = pre(screenSetup(i).setup);
    const which = i % 2 ? "all" : "bubble";
    const n = 1 + (i % 5);
    const game = { practice: { which }, practiceSnaps: n };
    const hint = practiceHint(s, game);
    assert.equal(!!hint, n <= (which === "all" ? 3 : 2));
    if (hint) {
      assert.equal(hint.text, PRACTICE_HINTS[s.concept]);
      assert.equal(/back up/.test(hint.text), s.concept === "rbScreen");
      own(hint.text);
      seen.add(s.concept);
    }
    assert.equal(practiceHint(s, screenGame()), null);
    assert.equal(practiceHint({ ...s, concept: "stick" }, { ...game, practiceSnaps: 1 }), null);
    assert.equal(practiceHint({ ...s, phase: "live" }, { ...game, practiceSnaps: 1 }), null);
  }
  assert.deepEqual([...seen].sort(), Object.keys(PRACTICE_HINTS).filter((k) => CONCEPTS[k].family === "screen").sort());
});
