// Screens under setup.screenRules (qb/js/sim/screen-rules.js): caught behind
// the line on time, offensive pass interference beyond it, and what the
// grade and its notes say.
import test from "node:test";
import assert from "node:assert/strict";
import { command, step, screenCue, CONCEPTS } from "../qb/js/sim/engine.js";
import { buildRoutePath } from "../qb/js/sim/routes.js";
import { analyzeSnap } from "../qb/js/sim/oracle.js";
import { recordSnap } from "../qb/js/sim/game.js";
import { gradeSnap, TIER_LABEL } from "../qb/js/sim/grading.js";
import { keepsWorth, LATE } from "../qb/js/sim/read-ladder.js";
import { SCREEN, FOUL, SCREEN_WORDS as W, foulRisk, foulZone, foulYards, declines, enforceScreen, judgeScreen, screenContact, screenCap, screenFeedback, passWords, contactWords } from "../qb/js/sim/screen-rules.js";
import { newSeries } from "../qb/js/sim/series.js";
import { clockContextOf } from "../qb/js/sim/situations.js";
import { SNAP_OPTIONS } from "../qb/fp/js/options.js";
import { BROKEN } from "./qb-sim/hud-snaps.mjs";
import { SCREENS, screenGame, screenSetup, screenKey, screenSnap, playScreen, playedScreens } from "./qb-sim/screen-snaps.mjs";

const rules = (s) => s.screen.rules;
const callOf = (s) => (s.throwInfo && s.throwInfo.screen) || null;
const onTime = (s) => Math.max(rules(s).readyAt, s.drop.setTime, 0.6);
const after = (d) => (s) => rules(s).turnAt + d;
const PLAYED = playedScreens(180).map((p) => ({ ...p, call: callOf(p.s), g: gradeSnap(p.s) }));
const RISKY = PLAYED.filter((p) => p.call && p.call.zone !== "legal");

test("the rule is off by default, and a bubble on another play takes it too", () => {
  assert.equal(SNAP_OPTIONS.screenRules, true);
  const { setup } = screenSetup(0);
  const off = { ...setup };
  delete off.screenRules;
  const s = screenSnap(off);
  assert.equal(s.screen.rules, undefined);
  assert.equal(screenCue(s), null);
  const man = s.byId[s.screen.targetId];
  assert.ok(!man.route.legal);
  assert.ok(man.route.pts.some((p) => p.y > s.los), "QB1's bubble still finishes past the line");
  playScreen(s, () => 1.6);
  assert.ok(!s.throwInfo || !s.throwInfo.screen);
  assert.notEqual(s.result.kind, "penalty");
  assert.equal(gradeSnap(s).checks.screen, undefined);
  for (const [key, c] of Object.entries(CONCEPTS)) {
    if (c.family === "screen" || !Object.values(c.routes || {}).some((r) => r === "bubble" || r === "screen")) continue;
    const o = screenSnap({ ...setup, concept: key, kill: "stick" });
    assert.ok(o.screen && o.screen.option && o.screen.rules, key);
  }
});

test("the legal routes stay behind the line", () => {
  for (const key of ["bubble", "screen", "shovel", "swing"]) {
    for (const side of [-1, 1]) {
      const r = buildRoutePath(key, side, 26, 40, { legal: true });
      assert.ok(r.pts.length && r.pts.every((p) => p.y < 40 - 0.5), key);
      assert.ok(r.pts[r.pts.length - 1].stop);
    }
  }
  assert.deepEqual(buildRoutePath("slant", 1, 26, 40, { legal: true }), buildRoutePath("slant", 1, 26, 40));
});

test("the foul follows the NFL rule, with a grey area near each edge", () => {
  assert.equal(foulRisk(-1, 5), 0, "a pass behind the line");
  assert.equal(foulRisk(0, 5), 0, "a pass at the line");
  assert.equal(foulRisk(5, 0.5), 0, "contact inside a yard");
  assert.equal(foulRisk(5, 1), 0, "contact must be more than a yard beyond");
  assert.equal(foulRisk(5, null), 0, "nobody blocking");
  assert.equal(foulZone(foulRisk(0.5, 5)), "grey");
  assert.equal(foulZone(foulRisk(5, 1.5)), "grey");
  assert.equal(foulZone(foulRisk(SCREEN.clearPass, SCREEN.clearContact)), "clear");
  assert.equal(foulRisk(8, 8), 1);
  let was = 0;
  for (let v = 0.05; v < 4; v += 0.05) {
    const k = foulRisk(v, 6);
    assert.ok(k >= SCREEN.floor && k >= was);
    was = k;
  }
  was = 0;
  for (let v = 1.05; v < 4; v += 0.05) {
    const k = foulRisk(6, v);
    assert.ok(k >= SCREEN.floor && k >= was);
    was = k;
  }
  assert.equal(foulYards(50), 10);
  assert.equal(foulYards(20), 10);
  assert.equal(foulYards(12), 6);
  assert.equal(foulYards(1), 0);
});

test("only a blocking receiver's contact before the pass arrives counts", () => {
  const s = screenSnap(screenSetup(2).setup, { calm: true });
  const R = rules(s);
  const man = s.byId[R.id];
  while (s.t < R.turnAt + 0.5) step(s);
  R.contacts = {};
  R.trail = {};
  const at = { x: man.x, y: s.los + 4 };
  const judge = (caught = true) => {
    s.throwInfo = { targetId: R.id, t: s.t };
    s.ball.target = at;
    return judgeScreen(s, caught, R.id);
  };
  assert.equal(judge().zone, "legal", "no contact, no foul");
  const b = s.screen.stalk[0];
  const d = s.defense[s.defense.length - 1];
  const put = (more) => (R.trail = { [b]: [{ by: b, on: d.id, x: at.x, y: s.los + 4, depth: 4, t: s.t, last: s.t, ...more }] });
  put({ depth: 0.8, y: s.los + 0.8 });
  assert.equal(judge().zone, "legal");
  put({ t: s.t - 3, last: s.t - 3 });
  assert.equal(judge().zone, "legal", "long before the throw");
  put({ x: at.x + 30 });
  assert.equal(judge().zone, "legal", "across the field");
  put();
  const c = judge();
  assert.equal(c.zone, "clear");
  assert.ok(c.flag && c.outcome === "flag" && c.by === b && c.on === d.id);
  const miss = judge(false);
  assert.ok(miss.zone === "clear" && !miss.flag && miss.outcome === "none", "an incompletion draws no flag");
  put({ depth: 1.02 });
  const edge = judge();
  assert.ok(edge.zone === "grey" && edge.contact > 1 && edge.risk < 1);
  put({ depth: 2.48 });
  const near = judge();
  assert.ok(near.zone === "grey" && near.contact < SCREEN.clearContact, "a close call never reads as a clear one");
  // A deep block long ago neither counts nor hides a later one.
  put({ t: s.t - 1.6, last: s.t - 1.55 });
  R.trail[b].push({ ...R.trail[b][0], y: s.los + 2, depth: 2, t: s.t, last: s.t });
  const later = judge();
  assert.ok(later.zone === "grey" && later.contact === 2);
  assert.equal(R.contacts[b], R.trail[b][1], "the judged block is kept");
  // A lineman's block is never recorded.
  R.contacts = {};
  R.trail = {};
  const ol = s.byId[s.screen.ol[0]];
  Object.assign(ol, { x: d.x, y: d.y });
  ol.screenBlock.engaged = d.id;
  d.blockedUntil = s.t + 1;
  screenContact(s);
  assert.ok(Object.keys(R.contacts).every((id) => s.screen.stalk.includes(id) && s.byId[id].pos !== "OL"));
});

test("a throw pressed while he holds comes down behind the line", () => {
  const wind = { kind: "wind", mph: 25, wind: { x: 2, y: 11 } };
  let n = 0;
  for (let i = 0; i < 24; i++) {
    const { setup } = screenSetup(i, i % 4 === 3 ? { weather: wind } : {});
    const s = screenSnap(setup, { calm: true });
    const man = s.byId[rules(s).id];
    let deepest = -Infinity;
    let air = null;
    const when = [onTime, (x) => rules(x).turnAt - 0.05, (x) => Math.max(0.6, onTime(x) - 0.3)][i % 3];
    playScreen(s, when, {
      type: ["bullet", "lob", "touch", "lob"][i % 4],
      move: i % 6 === 5 ? 0.5 : null,
      each: (x) => {
        if (x.phase === "live" && x.t > 1 && x.t <= rules(x).turnAt) deepest = Math.max(deepest, man.y - x.los);
        if (air === null && x.phase === "air") air = x.ball.target.y - x.los;
      },
    });
    const c = callOf(s);
    assert.ok(c, `thrown on ${i}`);
    assert.ok(deepest < 0, `he holds behind the line (${deepest})`);
    assert.ok(air <= SCREEN.ceiling + 1e-9, `comes down at ${air}`);
    assert.ok(c.safe && c.zone === "legal" && !c.flag);
    n++;
  }
  assert.equal(n, 24);
});

test("the answer key times every screen so that its whole window is safe", () => {
  for (let i = 0; i < SCREENS.length; i++) {
    const { setup } = screenSetup(i);
    const key = analyzeSnap(setup, { variants: 2, sackT: 5 });
    const s = screenSnap(setup, { keyed: false });
    const R = rules(s);
    const rd = key.reads.find((r) => r.id === R.id);
    assert.ok(rd, `a read on ${setup.concept}`);
    for (const t of [rd.idealT, rd.other && rd.other.t].filter((t) => t != null)) assert.ok(t <= R.lastKey + 1e-9, `${t} past ${R.lastKey}`);
    for (let t = R.turnAt + 0.01; t < R.turnAt + 2; t += 0.05) assert.ok(!keepsWorth(s, key, rd, t), `keeps worth at ${t}`);
    assert.ok(R.turnAt >= R.lastKey + s.knobs.rhythmWidth + LATE);
  }
});

test("a key that still gives the read its worth protects the throw", () => {
  const { setup } = screenSetup(0);
  const s = screenSnap(setup, { calm: true });
  const t = rules(s).turnAt + 0.6;
  s.analysis = screenKey(s, t);
  while (s.t < t) step(s);
  assert.equal(screenCue(s).zone, "legal");
  playScreen(s, () => t);
  assert.ok(callOf(s).safe && callOf(s).zone === "legal");
  assert.equal(gradeSnap(s).checks.screen, undefined);
});

test("held too long he works upfield, through the grey area to a clear foul", () => {
  const of = (way) => PLAYED.filter((p) => p.way === way && p.call);
  const share = (a, f) => a.filter(f).length / a.length;
  assert.equal(share(of(0), (p) => p.call.zone === "legal"), 1);
  assert.ok(share(of(1), (p) => p.call.zone === "grey") > 0.6);
  assert.ok(share(of(3), (p) => p.call.zone === "clear") > 0.6);
  const grey = RISKY.filter((p) => p.call.zone === "grey" && p.call.caught);
  assert.ok(grey.some((p) => p.call.flag) && grey.some((p) => !p.call.flag), "some close calls go each way");
  for (const p of RISKY) {
    assert.ok(p.call.pass > 0 && p.call.contact > 1 && !p.call.safe);
    assert.equal(!!p.call.noAway, p.s.down >= 4);
    assert.equal(foulZone(foulRisk(p.call.pass, p.call.contact)), p.call.zone, "the figures shown agree with the call");
    assert.ok(p.s.screen.stalk.includes(p.call.by));
    if (!p.call.caught) assert.ok(!p.call.flag && p.s.result.kind !== "penalty");
    else if (p.call.zone === "clear") assert.ok(p.call.flag);
    assert.equal(p.s.events.some((e) => e.kind === "flag"), p.call.flag);
  }
  // The live cue says so before he throws.
  const s = screenSnap(screenSetup(1).setup, { calm: true });
  while (s.t < 1) step(s);
  assert.deepEqual(screenCue(s), { id: rules(s).id, risk: 0, zone: "legal" });
  while (s.t < rules(s).turnAt + 1.2) step(s);
  assert.notEqual(screenCue(s).zone, "legal");
  command(s, { type: "throw", id: rules(s).id, throwType: "bullet" });
  while (s.phase === "live") step(s);
  assert.equal(screenCue(s), null);
});

test("an accepted flag wipes out the catch and costs ten yards; the defense may decline", () => {
  const flagged = PLAYED.filter((p) => p.s.result.kind === "penalty");
  assert.ok(flagged.length > 10);
  for (const { s, sc, call } of flagged) {
    const r = s.result;
    assert.equal(r.why, FOUL);
    assert.equal(r.yards, -foulYards(s.los));
    assert.equal(r.calledBack.kind, "complete");
    assert.ok(!r.td);
    assert.equal(call.outcome, "accepted");
    assert.deepEqual(r.penalty, { foul: FOUL, yards: call.yards, by: call.by, on: call.on, pass: call.pass, contact: call.contact, zone: call.zone });
    const game = screenGame();
    const e = recordSnap(game, sc, s);
    assert.deepEqual([game.stats.att, game.stats.comp, game.stats.yds, game.stats.td], [0, 0, 0, 0]);
    assert.ok(!e.firstDown);
  }
  const declined = PLAYED.filter((p) => p.s.result.declined);
  assert.ok(declined.length > 0);
  for (const { s, call } of declined) assert.ok(s.result.kind === "complete" && call.outcome === "declined" && declines(s, s.result, call.yards));
  const st = { down: 4, togo: 8 };
  assert.ok(declines(st, { yards: 5 }, 10));
  assert.ok(!declines(st, { yards: 9 }, 10));
  assert.ok(!declines({ down: 2, togo: 8 }, { yards: 5 }, 10));
  assert.ok(declines({ down: 2, togo: 8 }, { yards: -11 }, 10));
  assert.ok(!declines(st, { yards: 5, td: true }, 10));
});

test("the grade follows the decision, flag or no flag", () => {
  for (const { s, call, g } of RISKY) {
    const { cap, why } = screenCap(call);
    assert.ok(g.play <= cap);
    assert.equal(g.play, Math.min(g.checks.screen.was, cap));
    assert.equal(g.gradedAsRead, null);
    if (s.result.kind === "int") continue;
    assert.equal(g.why, why);
    assert.equal(g.label, s.result.kind === "penalty" ? "Flag" : TIER_LABEL[g.tier]);
    assert.equal(g.release, W.release);
  }
  assert.equal(screenCap({ zone: "grey" }).cap, -0.5);
  assert.equal(screenCap({ zone: "clear" }).cap, -1);
  assert.equal(screenCap({ zone: "legal" }), null);
});

// ------------------------------------------------------------ the words

// Each template's one predicate.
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
const words = (k, ...a) => (typeof W[k] === "function" ? W[k](...a) : W[k]);
const USED = new Set();
const use = (k, ...a) => (USED.add(k), words(k, ...a));

function checkWords(s, c, r, g) {
  const notes = screenFeedback(s, c, r);
  if (!c || c.zone === "legal" || r.kind === "int") {
    assert.deepEqual(notes, []);
    return;
  }
  const said = Object.keys(SAID).filter((k) => SAID[k](c, r));
  assert.equal(said.length, 1, JSON.stringify(c));
  const who = s.byId[c.caught ? c.catcher : s.throwInfo.targetId].label;
  const blocker = s.byId[c.by].label;
  const want = [use(said[0], ...(ARGS[said[0]] ? ARGS[said[0]](c, r) : [])), use(c.caught ? "caught" : "thrown", who, passWords(c.pass), blocker, contactWords(c.contact)), use(c.noAway || s.down >= 4 ? "coachOnly" : s.setup.scramble ? "coachRun" : "coachAway"), use("rule")];
  assert.deepEqual(notes, want);
  // The advice fits the throw: it came after he turned upfield, and the same
  // throw on time would have been safe.
  assert.ok(rules(s).turned && s.throwInfo.commandT > rules(s).turnAt && !c.safe);
  assert.ok(!/while he's|once he's past/i.test(notes[2]));
  const at = r.kind === "penalty" ? 0 : 1;
  assert.deepEqual(g.notes.slice(at, at + 4), want);
  assert.equal(g.why, use(c.zone === "clear" ? "whyClear" : "whyGrey"));
  assert.equal(g.release, use("release"));
  if (r.kind === "penalty") {
    assert.equal(r.note, use("note", c.yards));
    assert.ok(!g.notes.some((n) => /^(Touchdown!|Moves the chains|On schedule|No gain\.|Loss of |Gain of |Short of the sticks)/.test(n)), g.notes.join(" | "));
  }
  for (const n of [...g.notes, g.why, g.release, r.note || "x"]) {
    assert.ok(!BROKEN.test(n), n);
    assert.ok(!/\b0 yards|costs 0|\b0-yard|blocking 1 yard/.test(n), n);
  }
  for (const n of g.notes) assert.ok(!/^(Right read|Right time|Rhythm|Hot throw|Anticipation)|Throw it past the line|nothing more you could do|Move him with your eyes|Find a throwing lane|finish the progression/.test(n), n);
}

test("every sentence about a risky screen is true over hundreds of snaps", () => {
  assert.ok(PLAYED.length >= 180 && RISKY.length >= 80, `${RISKY.length} risky`);
  for (const { s, call, g } of PLAYED) checkWords(s, call, s.result, g);
  // The same snaps under every ending, cost and option.
  let n = PLAYED.length;
  const caught = RISKY.filter((p) => p.call.caught);
  caught.slice(0, 40).forEach(({ s, call }, i) => {
    const keep = { result: s.result, setup: s.setup, down: s.down, togo: s.togo, flag: rules(s).flag, call: rules(s).call };
    const R = rules(s);
    const ran = { kind: "complete", catcher: call.catcher, yards: [-2, 0.2, 6, 14][i % 4], ...(i % 8 === 7 ? { td: true } : {}) };
    for (const [flag, down, scramble] of [[true, 1, true], [true, 4, false], [true, 3, false], [false, 2, true]]) {
      const c = { ...call, noAway: false, flag, outcome: flag ? "flag" : "none", yards: [10, 6, 1, 0][(i >> 1) % 4], pass: [0.1, 1.2, 3.4][i % 3], contact: [1.1, 1.4, 2.6, 7][i % 4] };
      Object.assign(R, { flag, call: c });
      Object.assign(s, { down, togo: 10, setup: { ...keep.setup, scramble } });
      s.throwInfo.screen = c;
      s.result = { ...enforceScreen(s, ran), t: keep.result.t, timeToThrow: keep.result.timeToThrow };
      checkWords(s, c, s.result, gradeSnap(s));
      n++;
    }
    Object.assign(R, { flag: keep.flag, call: keep.call });
    Object.assign(s, { result: keep.result, setup: keep.setup, down: keep.down, togo: keep.togo });
    s.throwInfo.screen = call;
  });
  assert.ok(n >= 250, `${n} cases`);
  assert.deepEqual([...USED].sort(), Object.keys(W).sort(), "every template is listed and seen");
  assert.equal(passWords(0.4), "less than a yard");
  assert.equal(passWords(1.2), "1 yard");
  assert.equal(contactWords(1.2), "just over a yard");
  assert.equal(contactWords(3.2), "3 yards");
});

test("holding the screen never beats throwing it on time", () => {
  const value = (r) => (r.kind === "int" ? -20 : r.kind === "incomplete" ? 0 : r.yards);
  const sum = { on: 0, late: 0 };
  for (let i = 0; i < 18; i++) {
    const { setup } = screenSetup(i);
    sum.on += value(playScreen(screenSnap(setup, { calm: true }), onTime).result);
    sum.late += value(playScreen(screenSnap(setup, { calm: true }), after(i % 2 ? 0.3 : 0.9)).result);
  }
  assert.ok(sum.late < sum.on, JSON.stringify(sum));
});

test("no advice to throw it away where that gives the game away", () => {
  const s = screenSnap(screenSetup(2).setup, { calm: true });
  const R = rules(s);
  while (s.t < R.turnAt + 0.5) step(s);
  const b = s.screen.stalk[0];
  const at = { x: s.byId[R.id].x, y: s.los + 4 };
  const judge = (down, more) => {
    s.down = down;
    s.clockCtx = more ? clockContextOf(newSeries({ los: 50, down, togo: 8, timeouts: 0, ...more })) : null;
    R.trail = { [b]: [{ by: b, on: s.defense[0].id, x: at.x, y: at.y, depth: 4, t: s.t, last: s.t }] };
    s.throwInfo = { targetId: R.id, t: s.t };
    s.ball.target = at;
    const c = judgeScreen(s, false, null);
    assert.equal(c.zone, "clear");
    return screenFeedback(s, c, { kind: "incomplete", yards: 0 })[2];
  };
  const usual = s.setup.scramble ? W.coachRun : W.coachAway;
  assert.equal(judge(2), usual);
  assert.equal(judge(2, { quarter: 1, clock: 600, us: 7, them: 7 }), usual);
  assert.equal(judge(4), W.coachOnly);
  assert.equal(judge(2, { quarter: 4, clock: 3, us: 14, them: 20 }), W.coachOnly, "the last play");
  assert.equal(judge(2, { quarter: 4, clock: 90, us: 20, them: 14 }), W.coachOnly, "protecting a lead");
});

test("a late throw on the move leads him no farther than one from the pocket", () => {
  let n = 0;
  for (let i = 0; i < 12; i++) {
    const s = screenSnap(screenSetup(i).setup, { calm: true });
    const t = rules(s).turnAt + [0.15, 0.4, 1.2][i % 3];
    let y = null;
    let drilled = false;
    playScreen(s, () => t, {
      move: 0.8,
      each: (x) => {
        if (x.phase !== "live") return;
        y = x.byId[rules(x).id].y;
        drilled = !!x.scramble && x.t - x.scramble.t0 > 0.3;
      },
    });
    if (!s.throwInfo || !drilled) continue;
    n++;
    assert.ok(s.throwInfo.aim.y - y <= SCREEN.upLead + 0.3, `led ${s.throwInfo.aim.y - y}`);
  }
  assert.ok(n >= 6, `${n} scrambles`);
});

test("a risky screen that is picked keeps no excuse and names no blocker as open", () => {
  const picks = RISKY.filter((p) => p.s.result.kind === "int");
  // Late throws on the move, to defenders who hold on to what they get
  // their hands on. A caught ball's run after it isn't needed here.
  const found = [];
  for (let i = 0; i < 400 && found.length < 6; i++) {
    const { setup } = screenSetup(i);
    const s = screenSnap(setup, { calm: true, extra: { throwSeed: 900 + i, knobs: { ...setup.knobs, ballHawk: 6 } } });
    playScreen(s, after(0.5 + (i % 4) * 0.2), {
      move: 0.8,
      each: (x) => {
        if (x.phase === "yac" && x.catchKind !== "int") x.phase = "dead";
      },
    });
    const call = callOf(s);
    if (s.result && s.result.kind === "int" && call && call.zone !== "legal") found.push({ s, call, g: gradeSnap(s) });
  }
  picks.push(...found);
  assert.ok(found.length >= 3, `${found.length} picks`);
  const EXCUSE = /^(Graded on the decision|Right time to leave|Right read|Rhythm)/;
  const OPEN = /was the open man then/;
  const holds = (g, call) => {
    assert.ok(g.play <= screenCap(call).cap, `${g.play}: ${g.why}`);
    assert.ok(!OPEN.test(g.why), g.why);
    for (const n of g.notes) assert.ok(!EXCUSE.test(n), n);
  };
  for (const { g, call } of picks) holds(g, call);

  // The same picks graded where each guard is needed: with the blocker
  // wide open at the release, and as the key's answer thrown on time.
  // Without the call, both would say what the guard takes away.
  const unjudged = (q) => gradeSnap({ ...q, throwInfo: { ...q.throwInfo, screen: undefined } });
  let named = 0;
  let excused = 0;
  for (const { s, call } of found) {
    const ti = s.throwInfo;
    const open = { ...s, hotId: null, throwInfo: { ...ti, readSnapshot: ti.readSnapshot.map((r) => ({ ...r, open: r.id === call.by ? 1.2 : 0.1 })) } };
    if (OPEN.test(unjudged(open).why)) named++;
    holds(gradeSnap(open), call);
    const onBeat = { ...s, analysis: screenKey(s, ti.commandT ?? ti.t), scramble: null, throwInfo: { ...ti, run: ti.run && { ...ti.run, off: false } } };
    if (unjudged(onBeat).notes.some((n) => EXCUSE.test(n))) excused++;
    holds(gradeSnap(onBeat), call);
  }
  assert.ok(named >= 2, `${named} picks would name the blocker`);
  assert.ok(excused >= 2, `${excused} picks would be excused`);
});
