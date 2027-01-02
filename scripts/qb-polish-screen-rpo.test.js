// The screen rule (qb/js/sim/screen-rules.js) on screens inside other plays:
// the RPO's bubble, the shovel option and tagged or custom screens.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createSnap, command, step, screenCue, CONCEPTS } from "../qb/js/sim/engine.js";
import { FORMATIONS, conceptRoutes } from "../qb/js/sim/offense.js";
import { COVERAGES } from "../qb/js/sim/defense.js";
import { dailyPlays, dailyPackage, dailyKills } from "../qb/js/sim/daily-plays.js";
import { PLAYBOOK_ORDER } from "../qb/js/sim/playbooks.js";
import { createRng } from "../qb/js/sim/rng.js";
import { analyzeSnap } from "../qb/js/sim/oracle.js";
import { buildScenario, recordSnap, startSnap } from "../qb/js/sim/game.js";
import { gradeSnap, TIER_LABEL } from "../qb/js/sim/grading.js";
import { keepsWorth } from "../qb/js/sim/read-ladder.js";
import { KNOBS } from "../qb/js/sim/knobs.js";
import { SCREEN, FOUL, SCREEN_WORDS, OPTION_WORDS, SHOVEL_WORDS, spareScreenMan, screenWordsFor, screenOption, optionMen, screenRulesFor, foulRisk, foulZone, foulYards, enforceScreen, screenCap, screenFeedback, passWords, contactWords } from "../qb/js/sim/screen-rules.js";
import { createGameEvents, EV } from "../qb/js/app/game-events.js";
import { createSnapFlow } from "../qb/js/app/snap-flow.js";
import { createSituationsController } from "../qb/js/app/situations-flow.js";
import { createTendencies } from "../qb/js/app/tendencies.js";
import { SNAP_OPTIONS } from "../qb/fp/js/options.js";
import { OPTIONS, PRACTICE_START, defaultSeed, practiceScenario, screenPackage, screenPractice, practiceKeeps } from "../qb/fp/js/screen-practice.js";
import * as M from "../qb/fp/js/hud/result-model.js";
import { createCueHold, flagDown, PRACTICE_HINTS, bubbleHint, practiceHint } from "../qb/fp/js/hud/screen-cue-model.js";
import { ruledOption, bookOption } from "../qb/fp/js/hud/screen-path.js";
import { playDiagram, layoutCardMarkers } from "../qb/fp/js/play-card.js";
import { audiblePreview } from "../qb/fp/js/hud/presnap-audibles-model.js";
import * as runs from "../qb/fp/js/controls/guide-runs/index.js";
import { RULE_TIP, OPTION_TIP, RULE_LINES, SHOVEL_LINES, OPTION_LINES, OPTION_CARDS, FIRST_RPO_CARDS, ruledScreen, ruleLine, optionMan } from "../qb/fp/js/controls/guide-screen.js";
import { explainGrade } from "../qb/fp/js/controls/guide-grade.js";
import { copyFor as lessonCopy } from "../qb/fp/js/controls/guide-copy.js";
import { wordsOf, ICONS } from "../qb/fp/js/controls/guide-kit.js";
import { createTips, TIPS_STORE } from "../qb/fp/js/controls/guide-tips.js";
import { createReader } from "../qb/fp/js/controls/guide-read.js";
import { eligible } from "../qb/fp/js/view.js";
import { BROKEN } from "./qb-sim/hud-snaps.mjs";
import { OPTION_PLAYS, screenGame, optionSetup, optionOnTime, optionKey, optionSnap, playScreen, playedOptions } from "./qb-sim/screen-snaps.mjs";

const rules = (s) => s.screen.rules;
const callOf = (s) => (s.throwInfo && s.throwInfo.screen) || null;
const off = (setup) => {
  const { screenRules, ...rest } = setup;
  return rest;
};
const pre = (setup) => {
  const s = createSnap({ ...setup, playClock: 20 });
  command(s, { type: "set" });
  return s;
};
const finish = (s, each) => {
  for (let i = 0; i < 2400 && s.phase !== "dead"; i++) {
    if (each && s.phase === "live") each(s);
    step(s);
  }
  assert.equal(s.phase, "dead");
  return s;
};
const RPO = ["rpo", "gunTrips"];
const SHOVEL = ["shovel", "gunTrey"];
const OPEN = { down: 1, togo: 10, los: 35 };
const PLAYED = playedOptions(120).map((p) => ({ ...p, call: callOf(p.s), g: gradeSnap(p.s) }));
const RISKY = PLAYED.filter((p) => p.call && p.call.zone !== "legal");
const share = (a, f) => a.filter(f).length / a.length;

// ---------------------------------------------------------------- coverage

test("only plays with a screen in them take the rule, and only with it on", () => {
  const covered = [];
  for (const [key, c] of Object.entries(CONCEPTS)) {
    if (c.family === "screen" || c.family === "run") continue;
    const all = Object.entries(c.routes).map(([id, k]) => ({ id, key: k }));
    if (optionMen(all, c.reads || []).men.length) covered.push(key);
  }
  assert.deepEqual(covered.sort(), ["rpo", "shovel"]);
  for (const play of [RPO, SHOVEL]) {
    const { setup } = optionSetup(0, OPEN, play);
    assert.ok(ruledScreen(pre(setup)));
    const s = optionSnap(setup);
    assert.ok(s.screen.option && rules(s) && ruledScreen(s));
    assert.equal(s.byId[rules(s).id].route.key, play === RPO ? "bubble" : "shovel");
    const plain = optionSnap(off(setup));
    assert.ok(!plain.screen && !ruledScreen(pre(off(setup))));
    assert.ok(!plain.offense.some((p) => p.route && p.route.legal));
    assert.equal(screenCue(plain), null);
  }
  // Ordinary routes on other RPOs, and Mesh's swing with nobody blocking for it.
  for (const key of ["rpoSlants", "rpoStick", "mesh"]) {
    const s = optionSnap(optionSetup(1, OPEN, [key, "gunTrey"]).setup);
    assert.ok(!s.screen && !ruledScreen(s), key);
  }
});

test("every formation with a back can audible to the RPO and gets the rule", () => {
  let offered = 0;
  for (const [f, def] of Object.entries(FORMATIONS)) {
    if (!def.skill.some((sk) => sk.role === "rb")) continue;
    const { setup } = optionSetup(0, OPEN, ["curlFlat", f]);
    const s = pre(setup);
    if (s.audibles.includes("rpo")) offered++;
    const shown = audiblePreview(s, "rpo");
    assert.ok(shown.skills.some((k) => k.legal === "bubble"), `${f}: preview`);
    assert.ok(command(s, { type: "audible", concept: "rpo" }), f);
    const before = ruledOption(s);
    // The call names the bubble man alone, and a spare one is a blocker.
    const man = s.byId[before.id].label;
    assert.equal(optionMan(s), man, f);
    assert.deepEqual(s.call.filter((t) => /bubble/i.test(t.text)).map((t) => t.text), [`${man} Bubble`], f);
    const spares = () => s.offense.filter((p) => spareScreenMan(s, p, CONCEPTS.rpo)).map((p) => p.id);
    const spare = spares();
    for (const id of spare) assert.ok(!eligible(s, s.byId[id]), f);
    command(s, { type: "snap" });
    for (let i = 0; i < 300 && s.phase === "presnap"; i++) step(s);
    assert.equal(s.phase, "live", f);
    assert.equal(rules(s).id, before.id, f);
    assert.equal(optionMan(s), man, f);
    assert.deepEqual(spares(), spare, f);
    for (const id of spare) assert.ok(!eligible(s, s.byId[id]), f);
    assert.ok(eligible(s, s.byId[before.id]), f);
    assert.ok(s.screen.joins.length > 0, `${f}: somebody blocks for him`);
  }
  for (let i = 0; i < 20 && !offered; i++) if (pre(optionSetup(i, { down: 1, togo: 6, los: 35 }, ["curlFlat", "gunTrips"]).setup).audibles.includes("rpo")) offered++;
  assert.ok(offered > 0, "the audible wheel offers it");
  const { setup } = optionSetup(0, OPEN, RPO);
  const tags = (su) => pre(su).call.filter((t) => /bubble/i.test(t.text)).map((t) => t.text);
  assert.deepEqual(tags({ ...setup, terminology: "coryell" }), ["H Bubble"]);
  // Without the rule the call and the spare man are as they were.
  assert.deepEqual(tags(off(setup)), ["Y Bubble"]);
  const plain = optionSnap(off(setup));
  assert.ok(eligible(plain, plain.byRole.f3));
});

test("tagged and custom screens take the rule", () => {
  const base = optionSetup(0, { ...OPEN, coverage: "cover3" }, ["curlFlat", "gunTrips"]).setup;
  const tagged = optionSnap({ ...base, tag: { role: "f2", route: "bubble" } });
  assert.equal(rules(tagged).id, tagged.byRole.f2.id);
  const custom = (cp) => optionSnap({ ...base, customPlay: { name: "Custom", ...cp } }, { calm: true });
  const cases = [
    { family: "rpo", routes: { f1: "stalk", f2: "bubble", f3: "seam", b1: "bubble", rb: "mesh" }, reads: ["f2", "b1", "f3"] },
    { family: "quick", routes: { f1: "stalk", f2: "stalk", f3: "go", b1: "go", rb: "swing" }, reads: ["rb", "f3"], routeMods: { rb: { side: -1 } } },
    { family: "quick", routes: { f1: "stalk", f2: "go", f3: "screen", b1: "hitch", rb: "block" }, reads: ["f3", "b1"] },
    { family: "rpo", drop: "shovel", routes: { f1: "stalk", f2: "stalk", f3: "shovel", b1: "stalk", rb: "mesh" }, reads: ["f3"] },
    { family: "screen", drop: "gun1", routes: { f1: "stalk", f2: "stalk", f3: "stalk", b1: "stalk", rb: "swing" }, reads: ["rb"], routeMods: { rb: { side: 1 } } },
  ];
  for (const cp of cases) {
    const s = custom(cp);
    const R = rules(s);
    assert.equal(R.id, s.byRole[cp.reads[0]].id, cp.family);
    if (cp.routeMods) assert.equal(R.side, cp.routeMods.rb.side);
    playScreen(s, (x) => Math.max(R.readyAt + 0.1, x.drop.setTime, 0.6));
    assert.ok(callOf(s) && callOf(s).safe && callOf(s).zone === "legal", `${cp.family} ${R.kind}`);
    assert.ok(callOf(s).pass <= 0);
  }
  // Two screen men: the screen belongs to the one thrown to.
  const two = custom(cases[0]);
  const other = two.byRole.b1.id;
  const R2 = screenRulesFor(two, other);
  assert.ok(R2 && R2 !== rules(two));
  let pressed = false;
  finish(two, (s) => {
    if (!pressed && s.t >= 0.6) pressed = command(s, { type: "throw", id: other, throwType: "bullet" });
  });
  assert.equal(rules(two), R2);
  assert.ok(callOf(two).safe && !two.screen.stalk.includes(other));
  // A swing with nobody blocking for it stays an ordinary route.
  assert.ok(!custom({ family: "quick", routes: { f1: "go", f2: "slant", f3: "go", b1: "go", rb: "swing" }, reads: ["rb"] }).screen);
});

// ---------------------------------------------------------------- the give and the keep

test("the give is untouched, and the keep and the other throws never risk a flag", () => {
  const ways = {
    give: () => {},
    giveNow: (s) => s.t > 0.3 && command(s, { type: "give" }),
    keep: (s) => s.t > 0.3 && command(s, { type: "move", x: s.dir * 0.6, y: 1, manual: true }),
    other: (s) => s.t > 0.5 && command(s, { type: "throw", id: s.byRole.f1.id, throwType: "bullet" }),
    otherLate: (s) => (s.t < 0.1 ? command(s, { type: "pull" }) : s.t > 2 && command(s, { type: "throw", id: s.byRole.b1.id, throwType: "bullet" })),
  };
  for (let i = 0; i < 6; i++) {
    const { setup } = optionSetup(i, OPEN);
    for (const [way, act] of Object.entries(ways)) {
      if (way.startsWith("other") && setup.concept === "shovel") continue;
      const run = (su) => {
        const s = optionSnap(su, { keyed: false, keep: false });
        let kept = false;
        finish(s, (x) => {
          act(x);
          kept = kept || !!x.qbPulled;
          assert.ok(!x.offense.some((p) => p.screenBlock));
        });
        return { s, kept };
      };
      const { s, kept } = run(setup);
      assert.deepEqual(s.screen.stalk, []);
      assert.equal(callOf(s), null);
      assert.notEqual(s.result.kind, "penalty");
      assert.equal(gradeSnap(s).checks.screen, undefined);
      if (way.startsWith("give")) {
        assert.equal(s.result.kind, "run");
        const was = run(off(setup)).s;
        assert.deepEqual(s.result, was.result);
        assert.deepEqual(gradeSnap(s), gradeSnap(was));
      } else if (way === "keep") assert.ok(kept, "moving through the mesh keeps the ball");
      else assert.ok(s.throwInfo || s.result.kind === "sack");
    }
  }
});

// ---------------------------------------------------------------- the throw

test("an on-time throw comes down behind the line with receivers blocking", () => {
  let blocked = 0;
  let caught = 0;
  const wind = { kind: "wind", mph: 25, wind: { x: 2, y: 11 } };
  for (let i = 0; i < 18; i++) {
    const { setup } = optionSetup(i, { ...OPEN, ...(i % 6 === 5 ? { weather: wind } : null) });
    const s = optionSnap(setup, { calm: true, keep: i >= 6 || i % 2 === 1 });
    const R = rules(s);
    const man = s.byId[R.id];
    const t = [optionOnTime(s), 1.0, R.turnAt - 0.05][Math.floor(i / 6)];
    let air = null;
    let hit = false;
    playScreen(s, () => t, {
      type: ["bullet", "lob", "touch"][i % 3],
      each: (x) => {
        if (x.phase === "live") {
          assert.ok(man.y < x.los && !x.screen.stalk.length);
          return;
        }
        if (air === null && x.phase === "air") air = x.ball.target.y - x.los;
        if (x.screen.stalk.some((b) => x.byId[b].screenBlock.engaged)) hit = true;
      },
    });
    const c = callOf(s);
    assert.ok(c && c.safe && c.zone === "legal" && !c.flag, `thrown on ${i}`);
    assert.ok(air <= SCREEN.ceiling + 1e-9, `comes down at ${air}`);
    assert.ok(s.screen.stalk.length && s.screen.stalk.every((b) => s.byId[b].pos !== "OL" && b !== R.id && s.byId[b].screenBlock.from === s.throwInfo.t));
    assert.equal(gradeSnap(s).checks.screen, undefined);
    if (s.result.kind === "complete") caught++;
    if (hit) blocked++;
  }
  assert.ok(caught >= 12 && blocked >= 6, `${caught} caught, ${blocked} blocked`);
});

test("the answer key's whole window for the throw is safe", () => {
  for (const [i, play, cov] of [[0, RPO, "cover2"], [1, SHOVEL, "cover3"], [2, ["rpo", "gunDoubles"], "cover1"]]) {
    const { setup } = optionSetup(i, { down: 2, togo: 4, los: 40, coverage: cov }, play);
    const key = analyzeSnap(setup, { variants: 2, sackT: 5 });
    const s = optionSnap(setup, { keyed: false });
    const R = rules(s);
    const rd = key.reads.find((r) => r.id === R.id);
    assert.ok(rd, `a read on ${setup.concept}`);
    assert.ok(rd.idealT <= R.lastKey + 1e-9, `${rd.idealT} past ${R.lastKey}`);
    for (let t = R.turnAt + 0.01; t < R.turnAt + 2; t += 0.05) assert.ok(!keepsWorth(s, key, rd, t), `keeps worth at ${t}`);
    // Thrown at the key's moment it is graded as any right read.
    s.analysis = key;
    playScreen(s, () => rd.idealT);
    assert.ok(callOf(s).safe);
    assert.equal(gradeSnap(s).checks.screen, undefined);
  }
  const s = optionSnap(optionSetup(0, OPEN, RPO).setup, { calm: true });
  const t = rules(s).turnAt + 0.6;
  s.analysis = optionKey(s, t);
  playScreen(s, () => t);
  assert.ok(callOf(s).safe && callOf(s).zone === "legal", "a key that still gives the read its worth protects it");
});

test("held too long he works upfield, through the same grey area to a clear foul", () => {
  const of = (way) => PLAYED.filter((p) => p.way === way && p.call);
  assert.equal(share(of(0), (p) => p.call.zone === "legal"), 1);
  assert.ok(share(of(1), (p) => p.call.zone === "grey") > 0.4, `grey ${share(of(1), (p) => p.call.zone === "grey")}`);
  assert.ok(share(of(3), (p) => p.call.zone === "clear") > 0.5, `clear ${share(of(3), (p) => p.call.zone === "clear")}`);
  for (const { s, call } of RISKY) {
    assert.ok(call.pass > 0 && call.contact > 1 && !call.safe);
    assert.equal(foulZone(foulRisk(call.pass, call.contact)), call.zone);
    assert.ok(s.screen.stalk.includes(call.by));
    assert.equal(!!call.shovel, s.concept === "shovel");
    assert.ok(call.option);
    if (!call.caught) assert.ok(!call.flag && s.result.kind !== "penalty");
    else if (call.zone === "clear") assert.ok(call.flag);
    if (s.result.kind === "penalty") {
      assert.equal(s.result.why, FOUL);
      assert.equal(s.result.yards, -foulYards(s.los));
      assert.equal(s.result.calledBack.kind, "complete");
    }
  }
  for (const c of ["rpo", "shovel"]) for (const z of ["grey", "clear"]) assert.ok(RISKY.some((p) => p.s.concept === c && p.call.zone === z), `${c} ${z}`);
  // A throw to the spare bubble man, which only the engine allows, is judged the same way.
  const s = optionSnap(optionSetup(0, OPEN, RPO).setup, { calm: true });
  const spare = s.byRole.f3.id;
  const R = screenRulesFor(s, spare);
  assert.ok(R.spare && R.turnAt < rules(s).turnAt);
  let pressed = false;
  finish(s, (x) => {
    if (!pressed && x.t >= 2.2) pressed = command(x, { type: "throw", id: spare, throwType: "bullet" });
  });
  assert.equal(rules(s), R);
  assert.ok(callOf(s) && !callOf(s).safe && callOf(s).pass > 0);
});

test("holding it never beats throwing it on time", () => {
  const value = (r) => (r.kind === "int" ? -20 : r.kind === "incomplete" ? 0 : r.yards);
  for (const play of [RPO, SHOVEL]) {
    const sum = { on: 0, late: 0 };
    for (let i = 0; i < 8; i++) {
      const { setup } = optionSetup(i, OPEN, play);
      sum.on += value(playScreen(optionSnap(setup, { calm: true }), optionOnTime).result);
      sum.late += value(playScreen(optionSnap(setup, { calm: true }), (s) => rules(s).turnAt + (i % 2 ? 0.4 : 1)).result);
    }
    assert.ok(sum.late < sum.on, `${play[0]} ${JSON.stringify(sum)}`);
  }
});

// ---------------------------------------------------------------- the words

const gainOf = (r) => Math.round((r.calledBack || {}).yards || 0);
const tdOf = (r) => !!(r.calledBack || {}).td;
const SAID = {
  accepted: (c, r) => c.outcome === "accepted" && !tdOf(r) && gainOf(r) < 1,
  calledBack: (c, r) => c.outcome === "accepted" && !tdOf(r) && gainOf(r) >= 1,
  calledBackTd: (c, r) => c.outcome === "accepted" && tdOf(r),
  declined: (c) => c.outcome === "declined",
  noFlag: (c) => c.outcome === "none" && c.caught,
  notCaught: (c) => c.outcome === "none" && !c.caught,
};
const ARGS = { accepted: (c) => [c.yards], calledBack: (c, r) => [c.yards, gainOf(r)], calledBackTd: (c) => [c.yards] };
const USED = new Set();
const USED_OPTION = new Set();
const STALE = /blockers out|already blocking/;
const strings = (o, out = []) => {
  if (typeof o === "string") out.push(o);
  else if (o && typeof o === "object") for (const v of Object.values(o)) strings(v, out);
  return out;
};
const sound = (t) => assert.ok(!BROKEN.test(t.replace(/[+-]0\.5\b/g, "half")), t);

function checkWords(s, c, r, g) {
  const notes = screenFeedback(s, c, r);
  if (!c || c.zone === "legal" || r.kind === "int") {
    assert.deepEqual(notes, []);
    return;
  }
  const shovel = s.byId[s.throwInfo.targetId].route.key === "shovel";
  const W = screenWordsFor(c);
  const use = (k, ...a) => {
    if (shovel && SHOVEL_WORDS[k]) USED.add(k);
    else if (OPTION_WORDS[k]) USED_OPTION.add(k);
    return typeof W[k] === "function" ? W[k](...a) : W[k];
  };
  const said = Object.keys(SAID).filter((k) => SAID[k](c, r));
  assert.equal(said.length, 1);
  const who = s.byId[c.caught ? c.catcher : s.throwInfo.targetId].label;
  const want = [use(said[0], ...(ARGS[said[0]] ? ARGS[said[0]](c, r) : [])), use(c.caught ? "caught" : "thrown", who, passWords(c.pass), s.byId[c.by].label, contactWords(c.contact)), use(c.noAway || s.down >= 4 ? "coachOnly" : s.setup.scramble ? "coachRun" : "coachAway"), use("rule")];
  assert.deepEqual(notes, want);
  assert.ok(rules(s).turned && s.throwInfo.commandT > rules(s).turnAt && !c.safe);
  const at = r.kind === "penalty" ? 0 : 1;
  assert.deepEqual(g.notes.slice(at, at + 4), want);
  assert.equal(g.why, use(c.zone === "clear" ? "whyClear" : "whyGrey"));
  assert.equal(g.release, use("release"));
  assert.equal(g.label, r.kind === "penalty" ? "Flag" : TIER_LABEL[g.tier]);
  for (const n of [...g.notes, g.why, g.release]) {
    sound(n);
    assert.ok(!STALE.test(n), n);
    assert.ok(!/^(Right read|Right time|Rhythm|Hot throw|Anticipation)|chased the back|Throw it past the line|nothing more you could do|finish the progression/.test(n), n);
    if (shovel) assert.ok(!/\bscreen\b/i.test(n), n);
  }
}

function checkCard(s, sc) {
  const entry = recordSnap(screenGame(), sc, s);
  const f = M.screenFacts(s, entry);
  assert.ok(f);
  const shovel = s.concept === "shovel";
  assert.equal(f.shovel, shovel);
  assert.equal(M.screenFacts(null, entry).shovel, shovel, "known from the entry alone");
  assert.ok(f.option && M.screenFacts(null, entry).option);
  assert.equal(f.why, f.zone);
  assert.equal(M.lineOf("coach", f).id, shovel ? "coach-shovel" : "coach-screen");
  for (const list of Object.values(M.SCREEN_LINES)) assert.ok(list.filter((t) => t.when(f)).length <= 1);
  const why = M.reasonOf(s, entry);
  assert.equal(why.id, "screen");
  const rel = M.tapeCaption({ title: "Release", text: `Ball out at 2.60 s to ${f.who}. ${entry.grade.release}` }, s, entry);
  assert.equal(rel.text, screenWordsFor(callOf(s)).release);
  const told = M.screenNotes(s, entry);
  for (const n of screenFeedback(s, callOf(s), s.result)) assert.ok(told(n), n);
  const e = explainGrade(entry.grade, entry.result);
  assert.equal(e.id, f.accepted ? "screen-flag" : f.outcome === "declined" ? "screen-declined" : `screen-${f.zone}`);
  if (shovel && SHOVEL_LINES[e.id]) assert.equal(e.line, SHOVEL_LINES[e.id]);
  else if (!shovel && OPTION_LINES[e.id]) assert.equal(e.line, OPTION_LINES[e.id]);
  const lines = Object.keys(M.SCREEN_LINES).map((k) => M.lineOf(k, f)).filter(Boolean).map((l) => l.text);
  const words = strings([why.text, why.full, why.link, why.screen.coach, M.screenLower(s, entry), M.screenSummary(s, entry), M.screenMore(s, entry), e.line, ...lines]);
  for (const t of words) {
    sound(t);
    assert.ok(!STALE.test(t), t);
    if (shovel) assert.ok(!/\bscreen\b/i.test(t), t);
  }
  return entry;
}

test("the grade and every sentence about a risky throw hold over hundreds of cases", () => {
  assert.ok(RISKY.length >= 40, `${RISKY.length} risky`);
  for (const { s, sc, call, g } of PLAYED) {
    checkWords(s, call, s.result, g);
    if (!call || call.zone === "legal") continue;
    const { cap } = screenCap(call);
    assert.equal(g.play, Math.min(g.checks.screen.was, cap));
    assert.equal(g.gradedAsRead, null);
    if (s.result.kind === "int") continue;
    checkCard(s, sc);
    const b = M.breakdownOf(s, recordSnap(screenGame(), sc, s));
    assert.equal(b.sections[0].id, "screen");
    for (const t of strings(b)) sound(t);
  }
  let n = PLAYED.length;
  RISKY.filter((p) => p.call.caught).slice(0, 30).forEach(({ s, sc, call }, i) => {
    const R = rules(s);
    const keep = { result: s.result, setup: s.setup, down: s.down, togo: s.togo, flag: R.flag, call: R.call };
    const ran = { kind: "complete", catcher: call.catcher, yards: [-2, 0.2, 6, 14][i % 4], ...(i % 8 === 7 ? { td: true } : {}) };
    for (const [flag, down, scramble] of [[true, 1, true], [true, 4, false], [true, 3, false], [false, 2, true]]) {
      const c = { ...call, noAway: false, flag, outcome: flag ? "flag" : "none", yards: [10, 6, 1, 0][(i >> 1) % 4], pass: [0.1, 1.2, 3.4][i % 3], contact: [1.1, 1.4, 2.6, 7][i % 4] };
      Object.assign(R, { flag, call: c });
      Object.assign(s, { down, togo: 10, setup: { ...keep.setup, scramble } });
      s.throwInfo.screen = c;
      s.result = { ...enforceScreen(s, ran), t: keep.result.t, timeToThrow: keep.result.timeToThrow };
      checkWords(s, c, s.result, gradeSnap(s));
      checkCard(s, sc);
      n++;
    }
    Object.assign(R, { flag: keep.flag, call: keep.call });
    Object.assign(s, { result: keep.result, setup: keep.setup, down: keep.down, togo: keep.togo });
    s.throwInfo.screen = call;
  });
  assert.ok(n >= 220, `${n} cases`);
  assert.deepEqual([...USED].sort(), Object.keys(SHOVEL_WORDS).sort());
  for (const [k, t] of Object.entries(SHOVEL_WORDS)) {
    assert.ok(SCREEN_WORDS[k] && SCREEN_WORDS[k] !== t);
    assert.equal(M.screenWord(t).key, k);
  }
  assert.deepEqual([...USED_OPTION].sort(), Object.keys(OPTION_WORDS).sort());
  for (const [k, w] of Object.entries(OPTION_WORDS)) {
    const t = typeof w === "function" ? w("H", passWords(4), "Y", contactWords(5)) : w;
    assert.ok(SCREEN_WORDS[k] && String(SCREEN_WORDS[k]) !== String(w));
    assert.deepEqual(M.screenWord(t), typeof w === "function" ? { key: k, who: "H", by: "Y" } : { key: k, who: "", by: "" });
  }
  for (const [id, line] of Object.entries(OPTION_LINES)) {
    assert.ok(RULE_LINES.some(([k]) => k === id) && line.length <= 72 && !STALE.test(line), id);
  }
  assert.equal(ruleLine({ v: -1, why: SCREEN_WORDS.whyClear, kind: "complete", foul: "", declined: false, c: { screen: { option: true } } })[2], OPTION_LINES["screen-clear"]);
  for (const why of [SHOVEL_WORDS.whyClear, SHOVEL_WORDS.whyGrey]) for (const kind of ["penalty", "complete"]) for (const declined of [false, true]) {
    const f = { v: -1, why, kind, foul: kind === "penalty" ? FOUL : "", declined };
    assert.equal(RULE_LINES.filter(([, holds]) => holds(f)).length, 1);
    const [id, , line] = ruleLine(f);
    assert.ok(line.length <= 72 && !/screen/.test(line), id);
  }
});

// ---------------------------------------------------------------- cue, guide, help, card

test("the live cue warns before a late throw and not on a run", () => {
  let warned = 0;
  for (let i = 0; i < 6; i++) {
    const s = optionSnap(optionSetup(i, OPEN).setup, { calm: true });
    const R = rules(s);
    const hold = createCueHold();
    let saw = false;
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
        if (q.phase === "yac") assert.equal(!!c && c.id === "flag", flagDown(q));
      },
    });
    warned += saw;
  }
  assert.ok(warned >= 4, `${warned} warned`);
  const s = optionSnap(optionSetup(0, OPEN, RPO).setup, { keep: false });
  finish(s);
  assert.equal(createCueHold()(s, screenCue), null);
});

test("the live cue and the call agree on who blocks whom", () => {
  let n = 0;
  let agree = 0;
  let risky = 0;
  let later = 0;
  for (let i = 0; i < 36; i++) {
    const s = optionSnap(optionSetup(i, OPEN).setup, { calm: true });
    const R = rules(s);
    const at = R.turnAt + [0.1, 0.3, 0.6, 1][i % 4];
    while (s.t < at) {
      if (i % 5 === 4 && s.t > 0.8) command(s, { type: "move", x: s.screen.side, y: 0, manual: true });
      step(s);
    }
    const cue = screenCue(s);
    const plan = s.screen.plan;
    assert.ok(command(s, { type: "throw", id: R.id, throwType: "bullet" }));
    assert.equal(s.throwQueue.late, plan, "the press fixes the plan the cue read");
    while (s.phase === "live") step(s);
    const planned = plan.blocks.map((b) => b.by);
    assert.deepEqual(s.screen.stalk, planned, "only planned blockers turn in the air");
    finish(s);
    const c = callOf(s);
    n++;
    if (cue.risk > 0 === c.risk > 0) agree++;
    if (c.risk > 0) {
      risky++;
      assert.ok(planned.includes(c.by));
      assert.ok(c.contact <= SCREEN.lateOwn.deep + SCREEN.lateSlack + 0.5, `block ${c.contact} deep`);
    }
    for (const id of s.screen.stalk) {
      const sb = s.byId[id].screenBlock;
      assert.equal(!!sb.after, !planned.includes(id));
      assert.equal(sb.from, sb.after ? s.yacStart : s.throwInfo.t);
      if (sb.after) later++;
    }
  }
  assert.ok(risky >= 12 && later > 0, `${risky} risky, ${later} later`);
  assert.ok(agree >= n - 1, `${agree} of ${n} agree`);
});

function guide(seen = {}, game = {}) {
  const data = { [TIPS_STORE]: JSON.stringify({ seen, on: true, snaps: 3 }) };
  const storage = { getItem: (k) => (k in data ? data[k] : null), setItem: (k, v) => (data[k] = String(v)) };
  const app = { state: null, game: null, scenario: null, look: { yaw: 0 }, pocket: { mode: "play" }, touch: false, lookSource: "mouse" };
  const ctx = { app, view: { mode: "helmet" }, params: new URLSearchParams("") };
  const reader = createReader(ctx);
  const tips = createTips({ ctx, storage, only: "", packs: { runs } });
  const { urgent = false, ...more } = game;
  const wait = (sec) => {
    let shown = null;
    for (let t = 0; t < sec - 1e-9; t += 0.1) shown = tips.tick({ ...reader.read({ w: 1440, h: 900 }), urgent }, 0.1, null, false);
    return shown;
  };
  const begin = (sc, setup) => {
    Object.assign(app, { game: { ...screenGame(), ...more }, scenario: sc, state: pre(setup), lastEntry: null, huddle: false, flow: { stage: "line" }, breakdownOpen: false, keying: { huts: 0 } });
    return wait(0.2);
  };
  return { begin, wait, read: () => reader.read({ w: 1440, h: 900 }) };
}

test("the guide and the help teach the rule on these plays", () => {
  const base = { phase: "line", clock: 20, count: 2, reads: 3, labels: { primary: "Hut" } };
  const devices = [{ device: "desktop", source: "mouse" }, { device: "desktop", source: "keys" }, { device: "desktop", source: "mouse", pad: true }, { device: "touch" }, { device: "touch", stickMode: true }];
  const tip = `runs:${OPTION_TIP}`;
  for (const play of [RPO, SHOVEL]) {
    const kind = play[0];
    for (const who of ["", "H"]) {
      assert.equal(OPTION_CARDS.filter(([, holds]) => holds(kind, who)).length, 1);
      assert.equal(FIRST_RPO_CARDS.filter(([, holds]) => holds(kind, who)).length, 1);
      for (const p of [{ id: OPTION_TIP, kind, who, ruled: true }, { id: "rpo", shovel: kind === "shovel", kind, who }]) {
        for (const d of devices) for (const lesson of [null, "throw", "snap"]) {
          const c = runs.copyFor(p, { ...base, ...d }, lesson);
          const w = wordsOf(c);
          sound(w);
          assert.ok(w.split(/\s+/).length <= 26, w);
          assert.match(w, /flag/);
          assert.match(w, /grey area/);
          assert.match(w, kind === "rpo" ? /bubble/i : /shovel/i);
          if (kind === "rpo" && who) {
            assert.match(w, /\bH\b/);
            if (p.id === OPTION_TIP && lesson) assert.match(c.rows[0].text, /\bH\b/);
          }
          if (p.id === OPTION_TIP) assert.ok(ICONS[c.icon]);
        }
      }
    }
    const { sc, setup } = optionSetup(0, OPEN, play);
    // The first RPO's card carries the rule, once.
    const fresh = guide();
    const first = fresh.begin(sc, setup);
    assert.equal(first.id, "runs:rpo");
    assert.match(wordsOf(first.copy), /flag/);
    assert.equal(fresh.wait(2).id, "runs:rpo");
    assert.equal(fresh.begin(sc, setup), null);
    assert.ok(!/flag/.test(wordsOf(guide().begin(sc, off(setup)).copy)));
    // Knowing the rule from called screens doesn't stand in for this one.
    const vet = guide({ "runs:rpo": 1, [`runs:${RULE_TIP}`]: 1 });
    const shown = vet.begin(sc, setup);
    assert.equal(shown.id, tip);
    if (kind === "rpo") assert.match(shown.copy.title, /\bH's bubble/);
    assert.equal(vet.wait(1).id, tip);
    assert.equal(guide({ "runs:rpo": 1 }).begin(sc, off(setup)), null);
    // Briefly at the line on a running clock, and never in the last minute.
    const hurried = guide({ "runs:rpo": 1 }, { urgent: true });
    assert.equal(hurried.begin(sc, setup).id, tip);
    assert.equal(hurried.wait(runs.TUNING.brief + 0.5), null);
    assert.equal(guide({}, { urgent: true }).begin(sc, setup).id, "runs:rpo");
    assert.equal(guide({ "runs:rpo": 1 }, { urgent: true, sitGame: { series: { clock: 30 } } }).begin(sc, setup), null);
    // The drill keeps the ball for him, so it teaches the rule alone.
    const driller = guide({}, { practice: link(`screen=${kind}`).practice });
    const drill = driller.begin(sc, setup);
    assert.equal(drill.id, tip);
    assert.ok(!/hand off/i.test(wordsOf(drill.copy)));
    const lessons = [{ id: "snap", mode: "card", pre: "line", special: "rpo" }, { id: "throw", mode: "card", pre: "line" }, { id: "throw", mode: "live", cue: "quick" }];
    for (const v of lessons) {
      assert.ok(!/hand off|teammate runs/i.test(wordsOf(lessonCopy(v, driller.read()))), v.id);
      assert.match(wordsOf(lessonCopy(v, vet.read())), /hand off/i, v.id);
    }
  }
  for (const kind of ["bubble", "back", "end"]) assert.ok(![...OPTION_CARDS, ...FIRST_RPO_CARDS].some(([, holds]) => holds(kind, "H")));
  const plain = optionSetup(0, OPEN, ["rpoSlants", "gunTrips"]);
  assert.equal(guide({ "runs:rpo": 1 }).begin(plain.sc, plain.setup), null);
  assert.equal(guide({}, { urgent: true }).begin(plain.sc, plain.setup), null);
  assert.ok(M.screenHelp("daily").rows.some((r) => /bubble on an RPO/.test(r.hint) && /shovel/.test(r.hint)));
});

test("the play card draws the option's throw behind the line", () => {
  const apart = (a, b) => Math.abs(a.x - b.x) >= a.hw + b.hw - 0.5 || Math.abs(a.y - b.y) >= a.hh + b.hh - 0.5;
  const cards = Array.from({ length: 12 }, (_, i) => {
    const { sc, setup } = optionSetup(i, OPEN);
    return { sc, s: pre(setup), plain: pre(off(setup)) };
  });
  // The Daily's own call of the shovel, motion and all.
  const sit = { daily: true, weather: null, down: 2, togo: 4, los: 40, ballX: 26.65, quarter: "Q2", clock: "8:00", score: 0, us: 7, them: 7, runCredibility: 0.9 };
  for (const book of PLAYBOOK_ORDER) for (const p of dailyPlays(book)) {
    if (p.concept !== "shovel") continue;
    for (const formation of p.formations) for (let i = 0; i < 6; i++) {
      const sc = buildScenario(createRng(`card:${i}`), sit, KNOBS, { package: dailyPackage(book, { concept: p.concept, formation, kill: dailyKills(book, p.concept, formation)[0] }), coverage: "cover3", dir: i % 2 ? -1 : 1 });
      cards.push({ sc, s: startSnap(screenGame(), sc), plain: null });
    }
  }
  assert.ok(cards.length > 12);
  for (const { sc, s, plain } of cards) {
    const o = screenOption(s, CONCEPTS[s.concept]);
    const d = playDiagram(s, sc);
    const where = `${s.concept} ${s.formation} ${s.dir}`;
    const sk = d.skills.filter((x) => x.legal);
    assert.deepEqual(sk.map((x) => x.id), o.men, where);
    assert.ok(sk[0].route.every((q) => q.y < d.los), where);
    assert.deepEqual(d.skills.filter((x) => x.spare).map((x) => x.id), o.spare, where);
    if (plain) assert.ok(!playDiagram(plain, sc).skills.some((x) => x.legal || x.spare));
    for (const size of [{ w: 298, h: 167 }, { w: 238, h: 133 }, { w: 520, h: 300 }]) {
      const L = layoutCardMarkers(d, size);
      const node = L.nodes.find((x) => x.sk.legal);
      assert.ok(node.route.every((q) => q.y > L.losY && q.y <= size.h && q.x >= 0 && q.x <= size.w), `${where} at ${size.w}`);
      const all = [...L.nodes, ...L.badges, L.qb];
      all.forEach((a, j) => {
        assert.ok(a.x - a.hw >= 0 && a.y - a.hh >= 0 && a.x + a.hw <= size.w && a.y + a.hh <= size.h, `${where}: inside at ${size.w}`);
        assert.ok(apart(a, L.line) && all.slice(j + 1).every((b) => apart(a, b)), `${where}: apart at ${size.w}`);
      });
      assert.ok(L.badges.find((b) => b.sk.legal).y > L.losY, where);
    }
    const mini = layoutCardMarkers(d, { w: 80, h: 40, mini: true });
    assert.ok(mini.nodes.find((x) => x.sk.legal).route.every((q) => q.y > mini.losY));
  }
  for (const [c, f] of OPTION_PLAYS) {
    assert.ok(bookOption(true, CONCEPTS[c], conceptRoutes(c, f), CONCEPTS[c].reads).length);
    assert.deepEqual(bookOption(false, CONCEPTS[c], conceptRoutes(c, f), CONCEPTS[c].reads), []);
  }
});

// ---------------------------------------------------------------- practice

const link = (q) => screenPractice(new URLSearchParams(q));
const simGame = { knobs: { ...KNOBS, crowdNoise: 0 }, options: { terminology: "book", snapOptions: { ...SNAP_OPTIONS, playerEyes: true } } };
const spot = (o = {}) => ({ down: 1, togo: 10, los: PRACTICE_START.los, ballX: PRACTICE_START.ballX, quarter: 1, clock: 900, score: 0, ...o });

function simThrow(k, sc, at, ahead) {
  const game = { practice: link(`screen=${k}`).practice };
  const s = startSnap(simGame, { ...sc, analysis: null });
  command(s, { type: "look", x: s.ballX, y: s.los + 14 });
  command(s, { type: "set" });
  command(s, { type: "hut" });
  const id = rules(s).id;
  command(s, { type: "look", id });
  let threw = false;
  return finish(s, (x) => {
    if (practiceKeeps(game, x)) command(x, { type: "pull" });
    if (ahead && !threw) command(x, { type: "look", x: x.qb.x, y: x.qb.y + 16 });
    if (!threw && x.t >= at) threw = command(x, { type: "throw", id, throwType: "bullet" });
  });
}

test("the practice links deal throws that work on time and draw a flag held", () => {
  for (const [k, d] of Object.entries(OPTIONS)) {
    const sit = link(`screen=${k}`);
    assert.equal(sit.practice.which, k);
    assert.equal(screenPackage(k).p1, d.concept);
    assert.ok(d.draws.length >= 6);
    for (const c of [...d.coverages, ...d.draws.map((x) => x[1])]) assert.ok(COVERAGES[c], c);
    let good = 0;
    let flags = 0;
    let n = 0;
    for (let i = 0; i < 8; i++) {
      const sc = practiceScenario(k, defaultSeed(k), i, spot(i % 2 ? { los: 47, down: 2, togo: 6 } : {}), simGame.knobs);
      assert.equal(sc.concept, d.concept);
      const ahead = i % 4 < 2;
      n++;
      if (simThrow(k, sc, 0.5, ahead).result.kind === "complete") good++;
      if (simThrow(k, sc, 2.5 + ((i % 3) - 1) * 0.1, ahead).result.kind === "penalty") flags++;
    }
    assert.ok(good >= n * 0.75, `${k}: ${good} of ${n} on time`);
    assert.ok(flags >= n * 0.6, `${k}: ${flags} of ${n} flagged`);
    const s = startSnap(simGame, practiceScenario(k, "x", 0, spot(), simGame.knobs));
    const hint = practiceHint(s, { practice: sit.practice, practiceSnaps: 1 });
    if (k === "rpo") {
      const man = s.byId[ruledOption(s).id];
      assert.equal(hint.text, bubbleHint(man.label));
      assert.equal(practiceHint({ ...s, reads: [] }, { practice: sit.practice, practiceSnaps: 1 }).text, PRACTICE_HINTS.rpo);
    } else assert.equal(hint.text, PRACTICE_HINTS[d.concept]);
    assert.match(hint.text, k === "rpo" ? /past 1\.5 seconds/ : /2\.5 seconds/);
  }
  assert.ok(!link("screen=all").practice.keeps);
  const s = optionSnap(optionSetup(0, OPEN, RPO).setup, { keep: false });
  assert.ok(!practiceKeeps(screenGame(), s) && !practiceKeeps(null, s));
  assert.ok(practiceKeeps({ practice: link("screen=rpo").practice }, s));
  assert.match(fs.readFileSync(new URL("../qb/fp/js/main.js", import.meta.url), "utf8"), /if \(practiceKeeps\(app\.game, s\)\) command\(s, \{ type: "pull" \}\)/);
});

function harness() {
  const app = { game: null, state: null, scenario: null, knobs: null, huddle: false, paused: false, frames: [], replay: null, eventsSeen: 0, lastPhase: null, lastEntry: null, menu: null };
  const events = createGameEvents();
  const prefs = { playbook: "mccarthy", terminology: "book", huddleStyle: "standard" };
  const noop = () => {};
  const banners = [];
  let ctrl = null;
  const ui = {
    refresh: noop, closeMenu: noop, loading: noop, loaded: noop, gameReady: noop, summary: noop, snapStarting: noop, snapStarted: noop,
    shake: noop, cheer: noop, lowerThird: noop, dots: noop, replayStarted: noop, tape: noop, situationSummary: noop, bark: noop,
    radio: { call: noop, relay: noop, said: noop, cut: noop, hide: noop },
    banner: (t) => banners.push(t),
  };
  const flow = createSnapFlow({
    app, events, prefs, ui,
    oracle: { daily: async () => null, analyze: async () => null, replace: async () => null },
    sitHooks: { tickPresnap: (dt) => ctrl.tickPresnap(dt), applyCommandCost: (d) => ctrl.applyCommandCost(d), onBeforeSnap: () => ctrl.onBeforeSnap(), onSnapCompleted: (e) => ctrl.onSnapCompleted(e) },
    savePrefs: noop,
    tendencies: createTendencies(null),
    dateKey: "2026-12-30",
    clock: { now: () => 0, later: () => 1, cancel: noop },
  });
  ctrl = createSituationsController({ app, flow, prefs, ui, snapOptions: simGame.options.snapOptions });
  return { app, flow, ctrl, events, banners };
}

test("through the game flow the flag is enforced and the tape shows when blockers joined", async () => {
  const { app, flow, ctrl, events, banners } = harness();
  const game = ctrl.start(link("screen=rpo"));
  const tick = () => flow.tick(1 / 60, 0);
  const snapIt = () => {
    const s = app.state;
    for (let i = 0; i < 600 && s.phase === "presnap"; i++) {
      flow.doSnap();
      tick();
    }
    assert.equal(s.phase, "live");
    assert.ok(practiceKeeps(game, s));
    command(s, { type: "pull" });
    return s;
  };
  const playOut = async (s, act) => {
    for (let i = 0; i < 2400 && s.phase !== "dead"; i++) {
      if (s.phase === "live") act(s);
      tick();
    }
    tick();
    await new Promise((r) => setTimeout(r, 0));
    if (app.runFilm) flow.skipFilm();
    assert.ok(app.lastEntry);
    return app.lastEntry;
  };
  const s = snapIt();
  const id = rules(s).id;
  const entry = await playOut(s, (x) => x.t >= 2.5 && !x.throwQueue && flow.throwTo(id, "bullet"));
  assert.equal(entry.result.kind, "penalty");
  assert.equal(game.sitGame.series.los, PRACTICE_START.los - 10);
  assert.equal(game.sitGame.series.down, 1);
  assert.equal(banners.at(-1), "Flag: Pass interference");
  assert.equal(events.log.filter((e) => e.name === EV.PENALTY).length, 1);

  const joiners = s.screen.stalk.map((j) => [s.byId[j], s.byId[j].screenBlock]);
  assert.ok(joiners.some(([, sb]) => !sb.after) && joiners.some(([, sb]) => sb.after));
  for (const [b] of joiners) assert.equal(eligible(s, b), b !== s.byRole.f3, "a receiver who turned to block keeps his tag, and the spare man has none");
  assert.ok(flow.startLoopReplay());
  for (const [b] of joiners) assert.ok(!b.screenBlock);
  flow.setLoopTime(s.throwInfo.t + 0.2);
  for (const [b, sb] of joiners) assert.equal(b.screenBlock, sb.after ? undefined : sb);
  flow.setLoopTime(s.yacStart + 0.2);
  for (const [b, sb] of joiners) assert.equal(b.screenBlock, sb);
  flow.setLoopTime(0.5);
  for (const [b] of joiners) assert.ok(!b.screenBlock);
  flow.stopLoopReplay();
  for (const [b, sb] of joiners) assert.equal(b.screenBlock, sb);

  ctrl.nextSnap();
  const next = snapIt();
  const ran = await playOut(next, (x) => x.t >= 0.3 && command(x, { type: "give" }));
  assert.equal(ran.result.kind, "run", "handing off still works in the drill");
});
