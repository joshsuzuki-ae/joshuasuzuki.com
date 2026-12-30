"use strict";

// First person's result slab, breakdown, replay transport and teach tape.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const ROOT = path.join(__dirname, "..");
const load = (file) => import(pathToFileURL(path.join(ROOT, file)).href);
const read = (file) => fs.readFileSync(path.join(ROOT, file), "utf8");
const DT = 1 / 60;

let kit;
async function setup() {
  if (kit) return kit;
  const [M, snaps, tape, view, def, flowMod, evMod] = await Promise.all([
    load("qb/fp/js/hud/result-model.js"),
    load("scripts/qb-sim/hud-snaps.mjs"),
    load("qb/fp/js/hud/result-tape.js"),
    load("qb/fp/js/hud/result-breakdown.js"),
    load("qb/js/sim/defense.js"),
    load("qb/js/app/snap-flow.js"),
    load("qb/js/app/game-events.js"),
  ]);
  kit = { M, snaps, tape, view, def, flowMod, evMod, played: snaps.playedSnaps(300) };
  return kit;
}

const strings = (o, out = []) => {
  if (typeof o === "string") out.push(o);
  else if (o && typeof o === "object") for (const v of Object.values(o)) strings(v, out);
  return out;
};
const EMOJI = /\p{Extended_Pictographic}/u;
function sound(t, where) {
  const { snaps } = kit;
  assert.ok(!snaps.BROKEN.test(t.replace(/[+-]0\.5\b/g, "half")), `${where}: "${t}"`);
  assert.ok(!EMOJI.test(t), `${where}: emoji in "${t}"`);
  assert.equal(t, t.trim(), `${where}: stray space in "${t}"`);
}

// The shared flow over a finished snap, with a tape of made-up frames.
function flowOver({ state, entry, game, scenario }) {
  const { flowMod, evMod } = kit;
  const clock = { t: 1000 };
  const shown = [];
  const noop = () => {};
  const n = (state.offense.length + state.defense.length) * 7 + 5;
  const frames = Array.from({ length: Math.ceil(((state.result.t || state.t || 4) + 1) / DT) }, (_, i) => {
    const f = new Float32Array(n);
    f[0] = i;
    return f;
  });
  const app = { game, scenario, state, paused: false, frames, replay: null, loopReplay: null, eventsSeen: 0, lastPhase: "dead", lastEntry: entry, recorded: true };
  const ui = { refresh: noop, closeMenu: noop, loading: noop, loaded: noop, gameReady: noop, summary: noop, snapStarting: noop, snapStarted: noop, bark: noop, banner: noop, shake: noop, cheer: noop, lowerThird: noop, dots: noop, replayStarted: noop, tape: (b) => shown.push(b), radio: { call: noop, relay: noop, said: noop, cut: noop, hide: noop } };
  const flow = flowMod.createSnapFlow({ app, events: evMod.createGameEvents(), oracle: { analyze: async () => null, daily: async () => null }, prefs: { playbook: "mccarthy" }, savePrefs: noop, tendencies: { observe: noop }, dateKey: "2026-12-16", ui, clock: { now: () => clock.t, later: () => 1, cancel: noop } });
  const ctl = kit.tape.createTapeControl({ app, flow, now: () => clock.t, dt: DT });
  const hear = () => {
    while (shown.length) ctl.reached(!!shown.shift());
  };
  const run = (ms) => {
    for (let i = 0; i < ms; i += 20) {
      clock.t += 20;
      flow.tick(0.02, clock.t);
      hear();
    }
  };
  const act = (fn) => {
    const r = fn(ctl);
    hear();
    return r;
  };
  const start = () => {
    flow.startReplay();
    ctl.attach();
  };
  return { app, flow, ctl, run, act, start, clock };
}

test("every line about a finished play reads cleanly over hundreds of snaps", async () => {
  const { M, played } = await setup();
  const kinds = new Set();
  for (const p of played) {
    const { state: s, entry: e } = p;
    const o = M.outcomeOf(s, e);
    const g = M.gradeOf(e.grade);
    const r = M.reasonOf(s, e);
    const b = M.breakdownOf(s, e);
    kinds.add(o.kind);
    const where = `${p.date} ${p.book} ${p.way}`;
    for (const t of strings([o, g, r, b, M.outcomeOf(s, null)])) sound(t, where);
    assert.ok(o.title && r.text, `${where}: an outcome and a reason`);
    assert.ok(r.full.startsWith(r.text), `${where}: the line opens the whole reason`);
    assert.ok(r.text.length <= 130, `${where}: one short line, not "${r.text}"`);
    assert.ok(!/^(Late|Early|Sack|Sacked)\.$/.test(r.text), `${where}: "${r.text}" says too little`);
    assert.notEqual(g.label.toLowerCase(), o.title.toLowerCase());
    assert.ok(b.sections.length > 0, `${where}: something in the breakdown`);
  }
  for (const k of ["complete", "incomplete", "sack", "scramble", "delay"]) assert.ok(kinds.has(k), `covered ${k}`);
});

test("the reason qualifies a grade that points away from the outcome", async () => {
  const { M, played } = await setup();
  const seen = new Set();
  for (const { state: s, entry: e } of played) {
    const r = M.reasonOf(s, e);
    const { kind, yards, why } = e.result;
    const play = e.grade.play;
    if (r.id) seen.add(r.id);
    if (play === null || play === undefined) {
      assert.equal(r.tag, "");
      continue;
    }
    const thrown = kind === "incomplete" && why !== "thrown away" && !(s.throwInfo && s.throwInfo.throwaway);
    if (thrown && play >= 0) assert.ok(r.tag && r.link, `a ${play} incompletion is explained`);
    if (kind === "complete" && play < 0 && yards >= 1) assert.ok(r.tag && (r.link || r.id === "clock"), `a ${play} completion is explained`);
    if (!r.id) assert.equal(r.link, "");
    assert.ok(r.link.length <= 80, r.link);
    if (kind === "sack" && play >= 0) assert.ok(r.tag, "an uncharged sack is qualified");
    if (kind === "complete" && play > 0 && yards >= 1) assert.equal(r.tag, "");
    if (kind !== "complete") assert.ok(!/yd in the air, past the sticks/.test(r.full), r.full);
    if (e.firstDown || e.result.td) assert.ok(!/short of the sticks/.test(r.full), r.full);
  }
  assert.ok(seen.has("gain-minus"), "the sample holds a completion graded down");

  const base = played.find((p) => p.entry.result.kind === "complete" && p.state.throwInfo);
  const as = (result, grade, more = {}) => ({ ...base.entry, firstDown: false, ...more, result: { ...base.entry.result, td: false, ...result }, grade: { ...base.entry.grade, ...grade } });
  const s = { ...base.state, togo: 9, los: 34 };
  let r = M.reasonOf(s, as({ kind: "incomplete", yards: 0, why: "off target" }, { play: 0.5, why: "Through the sticks in the air: 13 yards." }));
  assert.equal(r.tag, "Credit for the read");
  assert.match(r.text, /13-yd throw past the sticks/);
  assert.equal(r.link, "Off target, but graded the same caught or not.");
  const stopped = as({ kind: "incomplete", yards: 0, why: "broken up" }, { play: 0.5, why: "Through the sticks in the air: 13 yards.", notes: ["Right read, on time. Broken up: the corner closed on it in the air. Graded as the read."] });
  assert.equal(M.reasonOf(s, stopped).link, "The corner closed on it, but graded the same caught or not.");
  assert.ok(!strings(M.breakdownOf(s, stopped)).some((t) => /closed on it|Graded on/.test(t)), "the breakdown leaves that line to the slab");
  r = M.reasonOf(s, as({ kind: "int", yards: 0 }, { play: -0.5, why: "Late.", notes: ["Graded on the decision (13% pick risk on that read), not the bounce: not a danger play."] }));
  assert.equal(r.link, "Graded on read and timing, not the interception.");
  r = M.reasonOf(s, as({ kind: "int", yards: 0 }, { play: -0.5, why: "Late.", notes: ["Graded on the decision (0% pick risk on that read), not the bounce: not a danger play."] }));
  assert.equal(r.link, "Graded on read and timing, not the interception.");
  r = M.reasonOf({ ...s, togo: 7 }, as({ kind: "complete", yards: 8 }, { play: 0, why: "6 yards in the air, short of the sticks." }, { firstDown: true }));
  assert.ok(!/short of the sticks/.test(r.text), r.text);
  r = M.reasonOf(s, as({ kind: "complete", yards: 10 }, { play: 0.5, why: "Through the sticks in the air: 11 yards." }, { firstDown: true }));
  assert.match(r.text, /10 yd in the air, past the sticks/);
  r = M.reasonOf(s, as({ kind: "complete", yards: 5 }, { play: -0.5, why: "Late." }));
  assert.match(r.text, /late/i);
  assert.equal(r.tag, "Graded on the read");
  assert.match(r.link, /not the catch/);
  r = M.reasonOf(s, as({ kind: "complete", yards: 5 }, { play: -1, why: "In bounds short of the goal with 0:06 left: no time for another snap." }));
  assert.equal(r.tag, "Graded on the clock");
  assert.match(r.link, /clock management/);
  r = M.reasonOf(s, as({ kind: "incomplete", yards: 0, why: "dropped" }, { play: 0.5, why: "Through the sticks in the air: 13 yards.", notes: ["Dropped. Catchable ball; nothing more you could do."] }));
  assert.equal(r.link, "Catchable ball, graded the same caught or not.");
  r = M.reasonOf(s, as({ kind: "complete", yards: 9 }, { play: -0.5, why: "Early: he hadn't cleared the Mike yet. He got away with it; wait a beat." }));
  assert.equal(r.text, "Early: he hadn't cleared the Mike.");
  assert.equal(r.link, "You got away with it. Wait a beat.");
  r = M.reasonOf(s, as({ kind: "complete", yards: 5 }, { play: 0.5, why: "Through the sticks in the air: 13 yards. Tackled in bounds with 0:04 left: the clock runs out." }));
  assert.match(r.text, /^Tackled in bounds with 0:04 left/);
  const id = base.state.throwInfo.targetId;
  const near = { ...base.state, los: 88, togo: 12, throwInfo: { ...base.state.throwInfo, aim: { x: 0, y: 104 } } };
  const lead = as({ kind: "complete", yards: 12, td: true }, { play: 0.5, why: "A dime: 20 yards in the air.", best: { id, label: "X", simulated: true }, everyThrow: [{ id, label: "X", grade: "C" }], checks: { decision: "worse", timing: "on" } });
  r = M.reasonOf(near, lead);
  assert.equal(r.text, "Right read, on time: caught in the end zone.");
  assert.ok(!M.breakdownOf(near, lead).sections.some((x) => x.verdict && /read/.test(x.verdict.text)), "the breakdown neither repeats nor contradicts the slab's read");
  lead.grade.why = "With the rush on him.";
  assert.equal(M.breakdownOf(near, lead).sections.find((x) => x.verdict && /read/.test(x.verdict.text)).verdict.text, "Worse read");
  r = M.reasonOf(near, as({ kind: "complete", yards: 12, td: true }, { play: -0.5, why: "Sideline throw protecting a lead stops the clock (100%)." }));
  assert.equal(r.tag, "Graded on the clock");
  assert.match(r.text, /risked stopping the clock/);
  assert.equal(M.gradeOf({ play: -1, label: "Sack" }).label, "Danger play");
});

test("outcomes cover every kind, tries and the end of a drive", async () => {
  const { M } = await setup();
  const s = { byId: { a: { label: "X" } }, throwInfo: { targetId: "a" } };
  const of = (result, more = {}, opts) => M.outcomeOf(s, { result, ...more }, opts);
  assert.deepEqual(of({ kind: "complete", yards: 12.4 }), { kind: "complete", title: "Complete", yards: "+12", target: "X", tags: [], tone: "" });
  assert.equal(of({ kind: "complete", yards: 30, td: true }).title, "Touchdown");
  assert.equal(of({ kind: "complete", yards: 9 }, { firstDown: true }).title, "First down");
  assert.equal(of({ kind: "complete", yards: -0.2 }).yards, "0");
  assert.equal(of({ kind: "incomplete", why: "dropped" }).title, "Dropped");
  assert.equal(of({ kind: "incomplete", why: "thrown away" }).target, "");
  assert.equal(of({ kind: "int", pick6: true }).title, "Pick six");
  assert.equal(of({ kind: "sack", yards: -7 }).yards, "-7");
  assert.equal(of({ kind: "sack", yards: -7, fumble: true, turnover: true }).tags[0].text, "Fumble lost");
  assert.equal(of({ kind: "complete", yards: 2 }, { twoPt: { good: true } }).title, "2-Pt Good");
  assert.equal(of({ kind: "incomplete" }, { twoPt: { good: false } }).title, "2-Pt No Good");
  assert.equal(of({ kind: "delay", yards: -5 }).title, "Delay of game");
  assert.equal(of({ kind: "run", yards: 2 }, {}, { over: { kind: "downs" } }).tags[0].text, "Turnover on downs");
  assert.equal(M.outcomeOf({}, null).title, "Play over");
});

test("the breakdown says each thing once and keeps what the old card held", async () => {
  const { M, played, view } = await setup();
  for (const { state: s, entry: e } of played) {
    const b = M.breakdownOf(s, e, { eyes: { kind: "held", good: true, card: "You held the safety." } });
    const ids = b.sections.map((x) => x.id);
    assert.equal(new Set(ids).size, ids.length, "one section of each kind");
    assert.ok(ids.includes("decision") && ids.indexOf("decision") < ids.indexOf("defense"), "the eyes line comes before the coverage");
    const notes = b.sections.flatMap((x) => x.notes || []);
    assert.equal(new Set(notes).size, notes.length, `repeated note in ${notes.join(" | ")}`);
    for (const n of notes) assert.ok(!/^(Protection held|\d+ rushed and all)/.test(n), n);
    const sec = (id) => b.sections.find((x) => x.id === id);
    const g = e.grade;
    if (g.coverage) assert.ok(sec("defense"));
    if (g.best) {
      const lead = sec("reads") && sec("reads").rows[0];
      assert.ok(sec("decision").answer || (lead && lead.lead && lead.who === String(g.best.label)), "the answer leads");
      if (!sec("decision").answer && g.answerWorth !== null && g.answerWorth !== undefined && g.best.simulated && !g.best.none) assert.equal(lead.worth, M.gradeText(g.answerWorth));
    }
    if (Array.isArray(g.everyThrow) && g.everyThrow.length) assert.ok(sec("reads").rows.length >= g.everyThrow.length);
    if (g.timeToThrow > 0) assert.ok(sec("timing") || sec("decision").stats.some((x) => x.label === "Release" || x.label === "You pressed"));
    const r = M.reasonOf(s, e);
    if (r.full !== r.text) assert.equal(`${r.text} ${sec("decision").why.replace(/[Gg]raded as an? (\d+)-yd throw/, "$1 yd in the air")}`, r.full, "only what the slab cut");
    else if (sec("decision")) assert.equal(sec("decision").why, "");
    if (r.link) assert.ok(!sec("decision") || !sec("decision").basis);
    for (const x of [sec("timing"), sec("decision")].filter(Boolean)) {
      const labels = x.stats.map((x) => x.label);
      assert.equal(new Set(labels).size, labels.length);
    }
    const rv = s.protectionReview;
    if (rv && !(s.drop && s.drop.run)) {
      assert.equal(sec("protection").stats[0].value, String(rv.rushers));
      const text = sec("defense") ? sec("defense").text : "";
      if (rv.rushers !== 6) assert.ok(!/Six rushers/.test(text), text);
      if (rv.rushers < 6) assert.ok(!/six or more (come|rush)/.test(text), text);
      if (rv.rushers !== 5) assert.ok(!/five (come|rush)|Five-man/.test(text), text);
    }
    const pages = view.pagesOf(b.sections);
    assert.ok(["decision", "timing"].includes(pages[0].lead[0].id), "the decision and timing come first");
    assert.deepEqual(pages.flatMap((x) => [...x.lead, ...x.side]).filter((x) => x.id !== "alert").map((x) => x.id).sort(), [...ids].sort(), "every section is on one page");
  }
  assert.equal(M.tidy("🏈 Thrown"), "Thrown");
  const p = played.find((x) => x.entry.result.kind === "complete");
  const e = { ...p.entry, keyLine: "The key was the corner (No. 21). He squatted on the hitch.", grade: { ...p.entry.grade, play: 1, why: "A dime: 20 yards in the air.", notes: ['"Austin" was the check to Curl-Flat.', "Audible paid off: Curl-Flat beats Cover 3."] } };
  const all = strings(M.breakdownOf(p.state, e));
  assert.ok(all.includes('Audible paid off: Curl-Flat ("Austin") beats Cover 3.'), all.join(" | "));
  assert.ok(!all.some((t) => /was the check to/.test(t)));
  assert.ok(all.includes("The corner (No. 21). He squatted on the hitch."));
});

test("teach tape captions carry no doubled colons", async () => {
  const { M, played, def } = await setup();
  for (const p of played.filter((_, i) => i % 3 === 0)) {
    if (!def.COVERAGES[p.state.coverageKey]) continue;
    const t = flowOver(p);
    t.start();
    assert.ok(t.ctl.beats.length >= 2);
    for (const beat of t.ctl.beats) {
      const c = M.tapeCaption(beat, p.state, p.entry, beat.title === "Release" ? { tape: "You held the safety." } : null);
      for (const x of strings(c)) sound(x, beat.title);
      assert.ok((c.text.match(/: /g) || []).length <= 1, `${beat.title}: ${c.text}`);
      if (beat.title === "Confirm") assert.ok(c.head && !/rules:/.test(c.text), c.text);
      if (beat.title === "Release") assert.match(c.text, /You held the safety\.$/);
    }
  }
});

test("the teach tape pauses, seeks, skips and changes speed on the shared flow", async () => {
  const { played } = await setup();
  const p = played.find((x) => x.entry.result.kind === "complete" && x.state.throwInfo.t > 1.5);
  const { app, flow, ctl, run, act, start } = flowOver(p);
  start();
  run(200);
  assert.equal(ctl.beat, 0);
  assert.ok(ctl.holding && app.replay.tele);

  act((c) => c.toggle());
  run(6000);
  assert.ok(ctl.paused && ctl.holding && ctl.beat === 0, "a paused moment stays up");
  act((c) => c.toggle());
  run(2800);
  assert.ok(!ctl.paused && ctl.t > 0.1, "and plays on");
  act((c) => c.jump(0));

  act((c) => c.next());
  assert.equal(ctl.beat, 1);
  assert.ok(ctl.holding && app.replay.tele);
  act((c) => c.jump(2));
  assert.equal(ctl.beat, 2);
  act((c) => c.prev());
  assert.equal(ctl.beat, 1);

  act((c) => c.pause());
  const mid = (ctl.timeOf(1) + ctl.timeOf(2)) / 2;
  act((c) => c.seek(mid));
  assert.equal(ctl.beat, 1);
  assert.ok(!ctl.holding && !app.replay.tele);
  assert.equal(app.state.offense[0].x, app.replay.i, "the frame is applied");
  const held = ctl.t;
  run(500);
  assert.equal(ctl.t, held);
  act((c) => c.setSpeed(1));
  act((c) => c.toggle());
  run(100);
  assert.ok(Math.abs(ctl.t - held - 0.1) < 0.03, "full speed");
  run(3000);
  assert.ok(ctl.beat >= 2, "later moments still come");

  act((c) => c.restart());
  assert.equal(ctl.beat, 0);
  assert.equal(app.replay.speed, 1);
  run(60000);
  assert.equal(app.replay, null);
  assert.ok(!ctl.active);
  assert.equal(ctl.jump(0), false);
  assert.equal(flow.tape, null);
});

test("a longer caption holds longer", async () => {
  const { M, played, tape } = await setup();
  const p = played.find((x) => x.entry.result.kind === "complete" && x.state.throwInfo.t > 1.5);
  const long = M.holdFor({ head: "Sim Pressure", text: "Creeper: they showed six at the line but only four rushed, one of them a linebacker, and a lineman dropped." });
  assert.equal(M.holdFor({ head: "", text: "Right read." }), tape.BEAT_HOLD_MS);
  assert.ok(long > 4000 && long <= 5200);
  const { ctl, run, act, start } = flowOver(p);
  start();
  ctl.setHolds([long]);
  run(100);
  await Promise.resolve();
  run(3000);
  assert.ok(ctl.holding && ctl.beat === 0, "still up past the usual hold");
  run(long);
  assert.ok(ctl.t > 0.1);
  act((c) => c.jump(0));
  await Promise.resolve();
  run(3000);
  assert.ok(ctl.holding && ctl.beat === 0);
});

test("a Situation's buttons read as a name over its detail", async () => {
  const { M } = await setup();
  assert.deepEqual(M.toolOf("47-yd FG (83%) · -13s"), { group: "kick", name: "47-yd FG", detail: "83% · −13s", tone: "" });
  assert.deepEqual(M.toolOf("Spike · -2s"), { group: "clock", name: "Spike", detail: "−2s", tone: "" });
  assert.deepEqual(M.toolOf("Timeout (2)"), { group: "clock", name: "Timeout", detail: "2 left", tone: "" });
  assert.deepEqual(M.toolOf("Tempo: Hurry"), { group: "clock", name: "Tempo", detail: "Hurry-up", tone: "" });
  assert.deepEqual(M.toolOf("Punt · expires"), { group: "kick", name: "Punt", detail: "Clock runs out", tone: "bad" });
  assert.equal(M.toolOf("40-yd FG · 2MW").detail, "To 2:00 warning");
  assert.equal(M.toolOf("Kneel · ices it").tone, "good");
  assert.deepEqual(M.toolOf("Kick PAT · up 3"), { group: "", name: "Kick extra point", detail: "Up 3", tone: "" });
  assert.equal(M.toolOf("Onside kick (7.5%)").detail, "7.5% chance");
  assert.deepEqual(M.toolOf("Continue"), { group: "", name: "Continue", detail: "", tone: "" });
});

test("the play button offers play while the replay stands still", async () => {
  const { M, played } = await setup();
  const { app, flow, run } = flowOver(played[0]);
  flow.startLoopReplay({ speed: 1 });
  assert.equal(M.transportState(flow.loopTape), "pause");
  flow.setLoopTime(app.loopReplay.duration);
  app.loopReplay.hold = 1.1;
  assert.equal(M.transportState(flow.loopTape), "play");
  flow.toggleLoopPause(false);
  assert.equal(M.transportState(flow.loopTape), "pause");
  assert.ok(flow.loopTape.t < 0.1);
  run(100);
  flow.toggleLoopPause(true);
  assert.equal(M.transportState(flow.loopTape), "play");

  const marks = M.timelineMarks({ release: 60, arrive: 120, caught: true }, 4, DT, null, { result: { kind: "complete" } });
  assert.deepEqual(marks.map((m) => [m.label, m.at]), [["Throw", 0.25], ["Catch", 0.5]]);
  assert.equal(M.timelineMarks({ release: 60, arrive: 120 }, 4, DT, null, { result: { kind: "int" } })[1].label, "Pick");
  assert.deepEqual(M.timelineMarks(null, 4, DT, null, null), []);
  assert.equal(M.clockOf(1.25, 4), "1.3 / 4.0 s");
});

test("the bar keeps its hooks and its styles keep to the HUD's rules", () => {
  const js = ["result.js", "result-transport.js"].map((f) => read(`qb/fp/js/hud/${f}`)).join("\n");
  const css = fs.readdirSync(path.join(ROOT, "qb/fp")).filter((n) => /^hud-(result|tools).*\.css$/.test(n)).map((n) => read(`qb/fp/${n}`)).join("\n");
  const main = read("qb/fp/js/main.js");
  for (const hook of ["fp-all22-grade", "breakdownBtn", "all22Range", "all22Toggle", "ownControl = true"]) assert.ok(js.includes(hook), hook);
  assert.match(main, /hudResult\.createResultHud\(/);
  assert.match(main, /pp\.holdForBanner = true/);
  assert.match(js, /"Decision grade"/);
  assert.match(js, /h\("div", \{ class: "rs-top" \}, h\("div", \{ class: "rs-say" \}[^\n]*, grade, actions\)/, "the outcome comes before the grade");
  for (const t of ["dime", "plus", "even", "minus", "danger", "none"]) assert.ok(css.includes(`var(--hud-tier-${t})`), t);
  assert.equal((css.match(/italic/g) || []).length, 1, "italic is for the hero figure alone");
  assert.ok(!/backdrop-filter/.test(css));
  assert.match(css, /prefers-reduced-motion: reduce/);
  assert.ok(!/transition:[^;]*\b(width|height|left|top|all)\b/.test(css));
});
