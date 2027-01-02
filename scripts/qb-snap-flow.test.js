import test from "node:test";
import { readFileSync, readdirSync } from "node:fs";
import assert from "node:assert/strict";
import { createSnapFlow, snapPlayName, mark, checkdownBack, snapArmed } from "../qb/js/app/snap-flow.js";
import { createGameEvents, EV } from "../qb/js/app/game-events.js";
import { createGame, addDailySnap, snapSetup, replaceSnap, dailyNumber, gameGrade } from "../qb/js/sim/game.js";
import { gradeSnap, readWorth, passerRating, bandOf, playText, dayCeiling } from "../qb/js/sim/grading.js";
import { analyzeSnap, callsChangePlay } from "../qb/js/sim/oracle.js";
import { createOracle } from "../qb/js/app/oracle-client.js";
import { dailyRequest } from "../qb/js/app/daily-request.js";
import { DT, createSnap, keyFits } from "../qb/js/sim/engine.js";
import { KNOBS } from "../qb/js/sim/knobs.js";
import { command, step } from "../qb/js/sim/engine.js";
import { CONCEPTS } from "../qb/js/sim/offense.js";
import { keyLine, watchKeyDefender, keyCommit, HOLDS as VERB_HOLDS, CAME_OFF as VERB_CAME_OFF } from "../qb/js/app/key-line.js";
import { pack, unpack } from "../qb/js/app/first-snaps.js";
import { windupOf } from "../qb/js/sim/key-clock.js";
import { KEY_MARGIN } from "../qb/js/sim/concept-keys.js";
import { MOMENT, sackShake } from "../qb/js/app/play-moment.js";
import { flowFor, playSnap as playThrough } from "./qb-sim/flow-player.mjs";
import { rhythmBar } from "../qb/js/ui/rhythm-bar.js";
import { beatVerdict, keyView } from "../qb/js/sim/read-ladder.js";
import { scoreBugScores } from "../qb/js/ui/broadcast.js";
import { routeName } from "../qb/js/ui/panels.js";

async function wholeDaily(knobs, options) {
  const g = createGame("daily", knobs, options);
  return { scenarios: g.scenarios, weather: g.weather };
}

// The snap flow runs a whole Daily with no DOM: the page's part is the ui
// hooks, stubbed here to record what they were asked to show.
function harness(prefs = {}, daily = null, dateKey = "2026-12-10") {
  const seen = { radio: [], said: 0, cut: 0, barks: [], banners: [], tape: [], captions: {}, summary: 0, dots: 0, lowerThirds: 0, gameReady: 0, loading: 0, loaded: 0, refreshed: [] };
  const app = { paused: true, frames: [], replay: null, eventsSeen: 0, lastPhase: null, lastEntry: null };
  const events = createGameEvents();
  const oracle = {
    daily: daily || wholeDaily,
    analyze: async () => null,
  };
  const tendencies = { observe() {}, finishDaily() {} };
  let saves = 0;
  const flow = createSnapFlow({
    app,
    events,
    oracle,
    prefs,
    savePrefs: () => saves++,
    tendencies,
    dateKey,
    ui: {
      refresh: () => seen.refreshed.push(app.state && app.state.phase),
      closeMenu() {},
      loading: () => seen.loading++,
      loaded: () => seen.loaded++,
      gameReady: () => seen.gameReady++,
      summary: () => seen.summary++,
      shareText: (g) => `${g.snaps.length} snaps, ${g.stats.att} thrown`,
      snapStarting() {},
      snapStarted() {},
      bark: (t) => seen.barks.push(t),
      banner: (t) => seen.banners.push(t),
      shake() {},
      cheer() {},
      lowerThird: () => seen.lowerThirds++,
      dots: () => seen.dots++,
      replayStarted() {},
      tape: (beat) => {
        seen.tape.push(beat && beat.title);
        if (beat) seen.captions[beat.title] = beat.text;
      },
      radio: {
        call: (f) => seen.radio.push(["call", f.script.lines.length]),
        relay: (f) => seen.radio.push(["relay", f.relay.lines.length]),
        said: (n) => (seen.said = Math.max(seen.said, n)),
        cut: () => seen.cut++,
        hide: () => seen.radio.push(["hide"]),
      },
    },
  });
  return { app, events, flow, seen, saves: () => saves };
}

// Plays the current snap to the whistle: snap at the line, throw to the
// first read once the ball can come out.
// `filmDt`: the display's frame time once a give's run is being played out.
function playSnap({ app, flow }, now, { ride = false, watch = null, filmDt = 1 / 60 } = {}) {
  for (let i = 0; i < 60 * 120; i++) {
    const s = app.state;
    if (watch) watch(s);
    const dt = app.runFilm ? filmDt : 1 / 60;
    now.t += 1000 * dt;
    flow.tick(dt, now.t);
    flow.pumpEvents();
    if (s.phase === "presnap" && app.flow && app.flow.stage === "line") flow.doSnap();
    else if (app.huddle) flow.skipAhead();
    if (!ride && s.phase === "live" && s.ball.state === "held" && s.t > 1) flow.throwTo(s.reads[0].id);
    if (app.recorded && s.phase === "dead") return s;
  }
  throw new Error("the snap never ended");
}

test("snap flow: a whole Daily with no DOM, from the call to the summary", async () => {
  const h = harness({ playbook: "shanahan" });
  const { app, flow, events, seen } = h;
  await flow.newGame();
  assert.equal(seen.gameReady, 1);
  assert.equal(seen.loading, 1, "the first Daily of a day is built, then cached");
  const now = { t: 0 };
  let snaps = 0;
  for (let guard = 0; guard < 12 && !app.game.over; guard++) {
    const s = playSnap(h, now);
    if (s.result.kind === "delay") {
      await new Promise((r) => setTimeout(r, 1300));
      continue;
    }
    snaps++;
    assert.ok(app.lastEntry, "each snap is recorded");
    if (!app.game.over) flow.nextSnap();
  }
  assert.equal(snaps, 5);
  flow.nextSnap();
  assert.equal(seen.summary, 1, "after the fifth snap, the next one is the summary");
  assert.equal(h.saves(), 5, "the Daily is saved after every snap");
  assert.equal(h.app.game.snaps.length, 5);
  assert.ok(seen.radio.some(([k]) => k === "call"), "the call was shown");
  assert.ok(seen.said > 0, "words of the call were marked as said");
  assert.equal(seen.lowerThirds, 5);
  const names = new Set(events.log.map((e) => e.name));
  for (const ev of [EV.DOWN_START, EV.CALL_START, EV.AT_LINE, EV.SNAP, EV.THROW, EV.WHISTLE, EV.RESULT]) assert.ok(names.has(ev), `emitted ${ev}`);
});

test("snap flow: the day keeps its first finished result: playing it again changes nothing, left after one snap or finished", async () => {
  const day = "2026-12-10";
  const prefs = { playbook: "shanahan" };
  const h = harness(prefs);
  const now = { t: 0 };
  const play = async (snaps) => {
    await h.flow.newGame();
    while (h.app.game.snaps.length < snaps) {
      if (playSnap(h, now).result.kind === "delay") await new Promise((r) => setTimeout(r, 1300));
      else if (h.app.game.snaps.length < snaps) h.flow.nextSnap();
    }
  };
  await play(1);
  assert.deepEqual([prefs.daily[day].marks.length, prefs.daily[day].done, prefs.daily[day].share], [1, false, undefined], "a day under way is saved snap by snap");
  await play(5);
  const finished = structuredClone(prefs.daily[day]);
  assert.deepEqual([finished.marks.length, finished.done], [5, true], "and a day he left unfinished can still be finished");
  assert.equal(finished.share, `5 snaps, ${h.app.game.stats.att} thrown`, "with the text to share kept");
  assert.equal(h.app.game.kept, undefined, "the game that finished it is no replay");
  for (const snaps of [1, 5]) {
    await play(snaps);
    assert.deepEqual(prefs.daily[day], finished, `played again for ${snaps}`);
    assert.deepEqual(h.app.game.kept, finished, "a replay's end screen has the day's result to show");
  }
  assert.equal(h.saves(), 6);
});

test("snap flow: a day saved with no grade in it (the Dec 10-11 builds) stays the day's result, and a replay's end screen opens on it", async () => {
  const day = "2026-12-10";
  const old = { score: 3, rating: 79.2, marks: ["ok", "meh", "ok", "bad", "dime"], done: true };
  const prefs = { playbook: "shanahan", daily: { [day]: { ...old } } };
  const h = harness(prefs);
  const now = { t: 0 };
  await h.flow.newGame();
  while (h.app.game.snaps.length < 5) {
    if (playSnap(h, now).result.kind === "delay") await new Promise((r) => setTimeout(r, 1300));
    else if (h.app.game.snaps.length < 5) h.flow.nextSnap();
  }
  assert.deepEqual([prefs.daily[day], h.app.game.kept], [old, old]);

  // The page's own end screen, lifted out of main.js and run with no DOM.
  const main = readFileSync(new URL("../qb/js/main.js", import.meta.url), "utf8");
  const lift = (re) => (main.match(re) || assert.fail(`main.js has no ${re}`))[0];
  const page = {
    app: h.app,
    dateKey: day,
    BRAND: { name: "QB1" },
    PLAYBOOKS: {},
    tendencies: { report: () => ({ share: "" }) },
    comparisonSection: () => null,
    h: (tag, props, ...kids) => ({ tag, ...props, kids: kids.flat() }),
    mark,
    dailyNumber,
    gameGrade,
    passerRating,
    bandOf,
    playText,
    dayCeiling,
  };
  let sheet = null;
  let copied = null;
  page.openOverlay = (node) => (sheet = node);
  page.navigator = { clipboard: { writeText: async (text) => (copied = text) } };
  const code = `${lift(/const SHARE_MARKS = .*;/)}\n${lift(/function shareText\(g\) \{[^]*?\nfunction showSummary\(\) \{[^]*?\n\}\n/)}\nshowSummary();`;
  new Function(...Object.keys(page), code)(...Object.values(page));
  const all = (n) => (n && n.kids ? [n, ...n.kids.flatMap(all)] : []);
  const text = (tag) => all(sheet).find((n) => n.tag === tag).text;
  assert.match(text("h1"), /^Replay: \d/, "the replay has its own grade");
  assert.equal(text("p"), "The day's result is still Not graded. Copy result copies that one.");
  all(sheet).find((n) => n.text === "Copy result").onclick({ target: {} });
  assert.match(copied, /^QB1 No\. \d+\n.*\n79\.2 rating$/, "the day's rating is copied, with no grade made up for it");
});

test("snap flow: a wait for a slow build that he has left doesn't start its game or its snap when the build lands; asked for again, they start", async () => {
  const settle = () => new Promise((r) => setTimeout(r));
  const g = createGame("daily", KNOBS, { dateKey: "2026-12-10", playbook: "johnson", firstOnly: true });
  const first = { scenarios: g.scenarios.slice(), weather: g.weather };
  while (g.scenarios.length < g.total) addDailySnap(g);
  let landFirst, landAll;
  const h = harness({ playbook: "johnson" }, (knobs, options, { onFirst }) => ((landFirst = onFirst), new Promise((r) => (landAll = r))));
  const { app, flow, seen } = h;
  flow.newGame();
  assert.equal(seen.loading, 1);
  flow.stopWaiting();
  landFirst(first);
  await settle();
  assert.deepEqual([app.game, seen.gameReady], [undefined, 0], "left, the game doesn't start");
  await flow.newGame();
  assert.equal(seen.gameReady, 1, "asked for again, it does");
  while (playSnap(h, { t: 0 }).result.kind === "delay") await new Promise((r) => setTimeout(r, 1300));
  const s = app.state;
  flow.nextSnap();
  assert.equal(seen.loading, 3, "the next snap isn't built yet");
  flow.stopWaiting();
  landAll({ scenarios: g.scenarios, weather: g.weather });
  await settle();
  assert.deepEqual([app.state === s, seen.loaded], [true, 0], "left, the snap doesn't start");
  flow.nextSnap();
  assert.ok(app.state !== s && app.state.phase === "presnap", "asked for again, it does");
});

test("snap flow: a cached Daily starts without building, and the teach tape replays the frames", async () => {
  const h = harness({ playbook: "mcvay" });
  const { app, flow, seen } = h;
  await flow.buildDaily("2026-12-10", "mcvay");
  await flow.newGame();
  assert.equal(seen.loading, 0);
  const s = playSnap(h, { t: 0 });
  assert.ok(app.frames.length > 30, "frames were recorded after the snap");
  const final = { x: s.qb.x, y: s.qb.y };
  // The Release caption's verdict is the card's own (grading.js
  // releaseVerdict), whatever it says: here a card graded for its beat.
  const grade = app.lastEntry.grade;
  assert.ok(grade.release, "the card carries a verdict on the release");
  grade.release = "Right man, a beat early.";
  flow.startReplay();
  assert.ok(app.replay, "the tape started");
  assert.equal(seen.barks.at(-1), "Teach tape: half speed");
  const shown = [];
  for (let i = 0; i < 60 * 120 && app.replay; i++) {
    flow.tick(1 / 60, 0);
    if (flow.tape) shown.push(flow.tape);
    if (app.replay && app.replay.holdUntil) app.replay.holdUntil = 1;
  }
  assert.equal(app.replay, null, "the tape ran to the end");
  assert.equal(flow.tape, null, "nothing on tape once it ends");
  assert.equal(seen.tape[0], "Pre-snap");
  const ti = s.throwInfo;
  assert.equal(seen.captions.Release, `Ball out at ${ti.t.toFixed(2)} s to ${s.byId[ti.targetId].label}. Right man, a beat early.`);
  assert.ok(!/Right read/.test(seen.captions.Release));
  assert.equal(seen.tape.at(-1), null, "its caption is hidden at the end");
  assert.equal(shown[0].phase, "live");
  assert.ok(shown.some((m) => m.phase === "air"), "the tape shows the ball in the air");
  assert.ok(shown.some((m) => m.fraction > 0.2 && m.fraction < 0.8), "between recorded steps at half speed");
  for (let i = 1; i < shown.length; i++) assert.ok(shown[i].t >= shown[i - 1].t - 1e-9, "tape time runs forward");
  assert.ok(Math.abs(shown.at(-1).t - app.frames.length * DT) < 0.1, "and ends at the last recorded step");
  assert.ok(Math.abs(s.qb.x - final.x) < 1e-3 && Math.abs(s.qb.y - final.y) < 1e-3, "the field is left on the final frame");
});

// A snap played headlessly with the key defender watched as the flow watches
// him. `eyes(s)`, when given, is the receiver the player's eyes are on each
// tick (the snap is then set up with the player's eyes, as first person's
// mouse is); `to` is the role thrown to at `at` (default read 1), a time or
// a test of the snap.
function keyedSnap({ seed = 7, concept, formation, coverage, at, to = null, eyes = null }) {
  const s = createSnap({ seed, knobs: KNOBS, los: 30, ballX: 160 / 6, dir: 1, down: 1, togo: 10, formation, concept, kill: concept, coverage, auto: true, ...(eyes ? { playerEyes: true } : {}) });
  const before = [keyLine(s)];
  watchKeyDefender(s);
  before.push(keyLine(s));
  command(s, { type: "snap" });
  let thrown = false;
  for (let i = 0; i < 900 && s.phase !== "dead"; i++) {
    if (eyes && s.phase === "live" && s.ball.state === "held") command(s, { type: "look", id: eyes(s) });
    if (!thrown && s.phase === "live" && (typeof at === "function" ? at(s) : s.t >= at)) thrown = command(s, { type: "throw", id: to ? s.byRole[to].id : s.reads[0].id, throwType: "bullet" });
    step(s);
    watchKeyDefender(s);
  }
  return { s, line: keyLine(s), before };
}
const JUMP_VERBS = /He (jumped|came down on|bit on) the /;
// (VERB_HOLDS: the flat defender's and the corner's verbs the line says on its own word. VERB_CAME_OFF: the
// ones it may report as an earlier move he came off. Any other is said only when the catch bears it out.)
const NAMED_ONLY = /^The key was the (flat defender|corner|post safety) \([^)]*\)\.$/;
const CAME_OUT = / He was (on|\d+ yards from) the [a-z ]+ when the ball came out\.$/;
const BETWEEN = /\. He stayed between the routes, with no move to read\.$/;
// Whether the catch could check the line: the ball got to one of the read's two men.
const caughtOnRead = (s) => {
  const got = s.keySeen && s.keySeen.arrived;
  const role = got && Object.keys(s.byRole).find((r) => s.byRole[r].id === got.toId);
  return !!role && CONCEPTS[s.concept].keyRead.moves.some((m) => m.on === role || m.to === role);
};

test("the card's key line: on a concept with a key it names the key defender and what he did, after the play and never before the snap", async () => {
  // What each job is called and each move's word; which move he makes on a
  // snap is the engine's business (a football round may change it), so the
  // line is checked against the snap's own record, not a move pinned here.
  const JOB = { flat: /^The key was the flat defender \(the [A-Za-z ]+, No\. \d+\)\. /, corner: /^The key was the corner \(No\. \d+\)\. /, post: /^The key was the post safety \(No\. \d+\)\. / };
  const DID = { sits: "sat on", widens: "widened with", sinks: "sank under", squats: "squatted on", bails: "bailed with", bites: "bit on", stays: "stayed on", jumps: "jumped", "comes down": "came down on" };
  const seen = { move: 0, early: 0, none: 0, post: 0, unproven: 0 };
  for (const [concept, formation] of [["stick", "gunTrips"], ["smash", "gunDoubles"], ["yankee", "iPro"], ["mesh", "gunDoubles"]]) {
    for (const coverage of ["cover3", "cover2", "cover1"]) {
      for (const at of [0.3, 2.2, 2.6]) {
        const { s, line, before } = keyedSnap({ concept, formation, coverage, at });
        assert.deepEqual(before, [null, null], "nothing at the line, nor while he is under center");
        const where = `${concept} vs ${coverage}, thrown at ${at} s: ${line}`;
        const km = s.keyMoves;
        if (!CONCEPTS[concept].keyRead || !km) {
          // No key on the concept, or no man with the job in this coverage.
          assert.equal(line, null, where);
          seen.none++;
          continue;
        }
        assert.match(line, JOB[km.job], where);
        assert.ok(line.includes(`No. ${s.byId[km.id].num}`), where);
        // The catch has the last word (its own test, below).
        if (/ when the ball got there\.$/.test(line)) continue;
        const last = km.moves[km.moves.length - 1];
        const name = km.now || (last && last.move);
        if (km.job === "post") {
          // The post safety's line is the engine's commit, not the route he happens to be nearer.
          assert.equal(JUMP_VERBS.test(line), !!keyCommit(s), where);
          if (!keyCommit(s)) assert.match(line, /\. (He stayed on the post\.|He left the post for the [a-z ]+\.|The ball was gone before the [a-z ]+ broke, so there was nothing of his to read yet\.)$/, where);
          seen.post++;
        } else if (km.startedAt === null || km.startedAt === undefined) {
          // Out before the route that starts the read has broken: no move of his to name.
          assert.match(line, /\. The ball was gone before the [a-z ]+ broke, so there was nothing of his to read yet\.$/, where);
          seen.early++;
        } else if (!name) assert.match(line, BETWEEN, where);
        else if (!km.now) {
          // An earlier move he came off: said for the verbs that hold up throughout, else he is between the routes.
          if ((VERB_CAME_OFF[concept] || []).includes(name)) assert.match(line, new RegExp(`\\. He ${DID[name]} the [a-z ]+ at ${last.at.toFixed(2)} s, then came off it\\.$`), where);
          else assert.match(line, BETWEEN, where);
        } else {
          assert.ok(DID[name], `a word for "${name}"`);
          const verb = new RegExp(`\\. He ${DID[name]} the [a-z ]+\\.$`);
          if ((VERB_HOLDS[concept] || []).includes(name) || caughtOnRead(s)) {
            assert.match(line, verb, where);
            seen.move++;
          } else {
            // A verb that doesn't hold up on its own, and no catch to check it: where he was when the ball came out, or only his name.
            assert.ok(CAME_OUT.test(line) || NAMED_ONLY.test(line), where);
            seen.unproven++;
          }
        }
      }
    }
  }
  assert.ok(seen.move >= 3 && seen.early >= 3 && seen.none >= 3 && seen.post >= 3, `the kinds of card were all seen: ${JSON.stringify(seen)}`);
  assert.ok(!CONCEPTS.mesh.keyRead);
  // Every move a concept's read names has its word for the card.
  const src = readFileSync(new URL("../qb/js/app/key-line.js", import.meta.url), "utf8");
  for (const [k, c] of Object.entries(CONCEPTS)) for (const mv of (c.keyRead ? c.keyRead.moves : [])) assert.ok(src.includes(`${/ /.test(mv.name) ? `"${mv.name}"` : mv.name}: "`), `${k}: no word for "${mv.name}"`);
});

test("the card's key line: the post safety is said to have jumped a route only when the engine committed him to it, and to have stayed only when it didn't (a cross running by under him is not a jump)", async () => {
  // Yankee and Burner Post against a single-high safety, with the player's eyes: stared at the post from the snap,
  // or held on the route under the safety through the fake and then brought to the post. Snaps found by what they
  // show, not by seed: one where the old reading (the route he would be less late to) says he jumped and he never did.
  const under = { yankee: "f1", burnerPost: "f2" };
  const post = { yankee: "b1", burnerPost: "f1" };
  const STAYED = /^The key was the post safety \(No\. \d+\)\. He stayed on the post\.$/;
  const seen = { committed: 0, never: 0, nearerUnderButNever: 0, atCatch: 0, stayed: 0 };
  const leans = (km) => !!km && !!km.now && km.now !== "stays";
  for (const [concept, formation] of [["yankee", "iPro"], ["burnerPost", "gunTrips"]]) {
    if (!keyedSnap({ concept, formation, coverage: "cover3", at: 9 }).s.keyMoves) continue;
    const lean = CONCEPTS[concept].keyRead.moves.find((m) => m.name !== "stays");
    const route = concept === "yankee" ? "deep cross" : "dig";
    for (let seed = 1; seed <= 24; seed++) {
      for (const how of ["stare", "hold"]) {
        // The post on one of its beats. Every third snap waits for the lean to the route under him, up to a
        // second past the last beat. Held, the eyes leave the route under him 0.2 s after the fake ends.
        const at = seed % 3 === 0 ? (st) => leans(st.keyMoves) || st.t >= st.lastBeat + 1 : (st) => st.t >= st.beats[(seed >> 1) % st.beats.length] - windupOf(st);
        const { s, line } = keyedSnap({ seed, concept, formation, coverage: "cover3", at, to: post[concept], eyes: (st) => st.byRole[how === "hold" && st.t <= Math.max(st.drop.fake || 0, 0.75) + 0.2 ? under[concept] : post[concept]].id });
        const km = s.keyMoves;
        if (!km || km.job !== "post") continue;
        const where = `${concept} seed ${seed}, ${how}: ${line}`;
        const safety = s.byId[km.id];
        const commit = keyCommit(s);
        // The line reads the engine's own record.
        assert.equal(!!commit, !!safety.ai.jumped, where);
        if (commit) assert.equal(commit.toId, safety.ai.jumped.id, where);
        const saidWhere = / when the ball got there\.$/.test(line);
        if (saidWhere) seen.atCatch++;
        // Never a jump he didn't make, never a stay when he had gone.
        assert.ok(!(JUMP_VERBS.test(line) && !commit), where);
        assert.ok(!(/He stayed on the post\./.test(line) && commit), where);
        if (!saidWhere) assert.equal(JUMP_VERBS.test(line), !!commit, where);
        if (commit) {
          seen.committed++;
          if (!saidWhere) assert.ok(line.endsWith(`He ${concept === "yankee" ? "jumped the deep cross" : "came down on the dig"}.`), where);
        } else {
          seen.never++;
          // The old reading: the nearer of the two throws at the release was the route under him.
          const late = s.keySeen.late;
          if (leans(km)) {
            seen.nearerUnderButNever++;
            // Late to the post by 0.6 s or more he has left it, and that is said without a jump.
            if (!saidWhere) assert.match(line, late[post[concept]] >= 0.6 ? new RegExp(`\\. He left the post for the ${route}\\.$`) : STAYED, where);
          }
          // He stood over the post, and the catch bore it out. The lean seldom reads the route under him as the
          // nearer one then, so it is put on the record of each such snap: the cross running by under him.
          if (how === "stare" && STAYED.test(line) && s.keySeen.arrived) {
            seen.stayed++;
            const over = Math.min(late[post[concept]], 0.3);
            s.keyMoves = { ...km, now: lean.name, moves: [...km.moves, { move: lean.name, to: lean.to, toId: s.byRole[lean.to].id, at: km.startedAt }] };
            s.keySeen = { ...s.keySeen, late: { [post[concept]]: over, [under[concept]]: over - 2 * KEY_MARGIN } };
            assert.match(keyLine(s), STAYED, `${where}, leaning to the ${route}`);
            // The same lean with the post out of his reach.
            s.keySeen = { ...s.keySeen, arrived: null, late: { [post[concept]]: 1, [under[concept]]: 0 } };
            assert.ok(keyLine(s).endsWith(`He left the post for the ${route}.`), `${where}, gone from the post: ${keyLine(s)}`);
          }
        }
      }
    }
  }
  assert.ok(seen.committed >= 3 && seen.never >= 3, JSON.stringify(seen));
  assert.ok(seen.nearerUnderButNever >= 1, `a snap where the route under him was the nearer throw and he never jumped it: ${JSON.stringify(seen)}`);
  assert.ok(seen.stayed >= 3, `snaps where he stood over the post: ${JSON.stringify(seen)}`);
});

test("the card's key line: no card says a verb that doesn't hold up. Such a verb, and any verb with no count, is said only when the catch bears it out; otherwise the line says where he was when the ball came out, or only names him", async (t) => {
  const seen = { verbByCatch: 0, cameOut: 0, namedOnly: 0, gotThere: 0, held: 0, cards: 0 };
  // Which verbs hold up is a count that a football round may change: these three concepts are taken as uncounted here.
  const kept = { holds: { ...VERB_HOLDS }, came: { ...VERB_CAME_OFF } };
  t.after(() => { Object.assign(VERB_HOLDS, kept.holds); Object.assign(VERB_CAME_OFF, kept.came); });
  for (const [concept, formation] of [["slantFlat", "gunDoubles"], ["smash", "gunDoubles"], ["curlFlat", "gunDoubles"]]) {
    const read = CONCEPTS[concept].keyRead;
    delete VERB_HOLDS[concept];
    delete VERB_CAME_OFF[concept];
    const unproven = read.moves;
    for (const coverage of ["cover3", "cover2", "cover4", "cover1"]) {
      for (let seed = 1; seed <= 6; seed++) {
        // Thrown to each man of the read, to the back (outside it), and not at all.
        for (const [to, at] of [...new Set(read.moves.flatMap((m) => [m.on, m.to]))].map((r) => [r, 1.6]).concat([["rb", 1.6], ["rb", 99]])) {
          const { s, line } = keyedSnap({ seed, concept, formation, coverage, at, to });
          if (!line) continue;
          seen.cards++;
          const where = `${concept} vs ${coverage}, seed ${seed}, ${at > 9 ? "no throw" : `thrown to ${to}`}: ${line}`;
          assert.ok(!/then came off it/.test(line), where);
          for (const m of unproven) {
            const says = line.endsWith(` He ${{ widens: "widened with", bails: "bailed with", sinks: "sank under", squats: "squatted on" }[m.name]} the ${s.byRole[m.on].route.name.toLowerCase() === "corner" ? "corner route" : s.byRole[m.on].route.name.toLowerCase()}.`);
            if (!says) continue;
            // Said: so the ball went to one of the read's men, and he was where the verb puts him.
            assert.ok(caughtOnRead(s), where);
            const got = s.keySeen.arrived;
            assert.ok(got.toId === s.byRole[m.on].id ? got.yards < 4 : got.yards >= 4, where);
            seen.verbByCatch++;
          }
          if (/when the ball came out\.$/.test(line)) {
            assert.ok(!caughtOnRead(s) && s.throwInfo && !s.throwInfo.throwaway, where);
            seen.cameOut++;
          } else if (NAMED_ONLY.test(line)) {
            assert.ok(!s.throwInfo || s.throwInfo.throwaway, where);
            seen.namedOnly++;
          } else if (/when the ball got there\.$/.test(line)) seen.gotThere++;
          else if (s.keyMoves.now && (VERB_HOLDS[concept] || []).includes(s.keyMoves.now)) seen.held++;
        }
      }
    }
  }
  assert.ok(seen.cameOut >= 1 && seen.namedOnly >= 1 && seen.gotThere >= 1 && seen.cards >= 100, JSON.stringify(seen));
});

test("the card's key line: the catch has the last word. Thrown to one of the read's routes, a verb that doesn't fit where he was when the ball got there gives way to where he was", async () => {
  // A flat defender said to be on a route when the ball left.
  let found = null;
  for (const [concept, formation] of [["stick", "gunTrips"], ["slantFlat", "gunDoubles"], ["daggerStick", "gunTrips"], ["curlFlat", "gunDoubles"]]) {
    for (const coverage of ["cover3", "cover2", "cover4"]) {
      for (const at of [1.2, 1.6, 2.0]) {
        const k = keyedSnap({ concept, formation, coverage, at, to: "rb" });
        if (!found && k.s.keyMoves && k.s.keyMoves.now && / He (sat on|widened with|sank under) the [a-z ]+\.$/.test(k.line)) found = k;
      }
    }
  }
  assert.ok(found, "a snap whose line names his move at the release");
  const { s } = found;
  const read = CONCEPTS[s.concept].keyRead;
  const move = read.moves.find((m) => m.name === s.keyMoves.now);
  const other = read.moves.find((m) => m.on !== move.on) || { on: move.to };
  const name = (role) => (s.byRole[role].route.name.toLowerCase() === "corner" ? "corner route" : s.byRole[role].route.name.toLowerCase());
  const withCatch = (role, yards) => {
    s.keySeen = { ...s.keySeen, air: true, arrived: role ? { toId: s.byRole[role].id, yards } : null };
    return keyLine(s);
  };
  const held = withCatch(null);
  // Borne out: on the man the words put him on, away from the other one.
  assert.equal(withCatch(move.on, 1.5), held);
  assert.equal(withCatch(other.on, 9), held);
  // Not borne out: the line says where he was instead.
  assert.ok(withCatch(move.on, 7.4).endsWith(`. He was 7 yards from the ${name(move.on)} when the ball got there.`), withCatch(move.on, 7.4));
  assert.ok(withCatch(other.on, 0.8).endsWith(`. He was on the ${name(other.on)} when the ball got there.`), withCatch(other.on, 0.8));
  assert.ok(withCatch(other.on, 3.2).endsWith(`. He was 3 yards from the ${name(other.on)} when the ball got there.`));
  // A throw to a man outside the read says nothing about his move.
  assert.equal(withCatch("rb", 1), held);
  // And the flow keeps where he was: on a real throw to one of the read's routes the record is there.
  const real = keyedSnap({ concept: s.concept, formation: s.formation, coverage: s.coverageKey, at: 1.6, to: move.on });
  if (real.s.result.kind !== "sack") {
    assert.ok(real.s.keySeen.arrived && real.s.keySeen.arrived.toId === real.s.byRole[move.on].id && real.s.keySeen.arrived.yards >= 0, JSON.stringify(real.s.keySeen));
  }
});

test("snap flow: the flow watches the key as the snap plays and the recorded snap carries the card's line", async () => {
  const h = harness({ playbook: "mcvay" });
  const { app, flow } = h;
  await flow.newGame();
  const now = { t: 0 };
  let snaps = 0;
  for (let guard = 0; guard < 12 && !app.game.over; guard++) {
    const s = playSnap(h, now);
    if (s.result.kind === "delay") {
      await new Promise((r) => setTimeout(r, 1300));
      continue;
    }
    snaps++;
    // Watched every step: the record is there (null on a snap with no key) once the ball has been live.
    assert.notEqual(s.keyMoves, undefined, `${s.concept}: the flow watched the key`);
    assert.ok("keyLine" in app.lastEntry, "every recorded snap has the field");
    assert.equal(app.lastEntry.keyLine, keyLine(s));
    if (CONCEPTS[s.concept].keyRead && s.keyMoves) assert.match(app.lastEntry.keyLine, /^The key was /);
    else assert.equal(app.lastEntry.keyLine, null);
    if (!app.game.over) flow.nextSnap();
  }
  assert.equal(snaps, 5);
});

test("snap flow: the snap press skips the call in the huddle and huts at the line", async () => {
  const h = harness({ playbook: "reid" });
  const { app, flow, events } = h;
  await flow.newGame();
  const s = app.state;
  const now = { t: 0 };
  while (app.flow.stage !== "line") {
    if (app.huddle) flow.doSnap();
    now.t += 1000 / 60;
    flow.tick(1 / 60, now.t);
  }
  assert.equal(app.huddle, false);
  assert.equal(s.phase, "presnap");
  for (let i = 0; i < 3 && s.phase === "presnap"; i++) flow.doSnap();
  assert.equal(s.phase, "live", "the ball comes on the count");
  assert.ok(events.log.some((e) => e.name === EV.HUT), "a hut was called");
  flow.tick(DT, now.t);
  flow.pumpEvents();
  assert.ok(events.log.some((e) => e.name === EV.SNAP), "the engine's snap became a game event");
});

test("snap flow: a snap pressed during a called motion is armed until the huts it needs are queued", () => {
  assert.equal(snapArmed({ queuedHuts: 0, snapCount: 1, huts: 0 }), false);
  assert.equal(snapArmed({ queuedHuts: 1, snapCount: 1, huts: 0 }), true, "one count: the first press arms it");
  assert.equal(snapArmed({ queuedHuts: 1, snapCount: 2, huts: 0 }), false, "on two: one hut is still to come");
  assert.equal(snapArmed({ queuedHuts: 2, snapCount: 2, huts: 0 }), true);
  assert.equal(snapArmed({ queuedHuts: 1, snapCount: 2, huts: 1 }), true);
});

test("snap flow: marks and the checkdown back", () => {
  assert.deepEqual([2, 1, 0.5, 0, -0.5, -1, -2, null].map(mark), ["dime", "dime", "plus", "even", "minus", "danger", "danger", "none"]);
  const rb = { pos: "RB", route: { block: false }, status: "route" };
  assert.equal(checkdownBack({ offense: [{ pos: "WR", route: {} }, rb] }), rb);
  assert.equal(checkdownBack({ offense: [{ ...rb, status: "blocking" }] }), null);
});

test("snap flow: play starts on the Daily's first snap while the other four are built", async () => {
  let finish;
  const rest = new Promise((r) => (finish = r));
  const daily = (knobs, options, { onFirst } = {}) => {
    const g = createGame("daily", knobs, { ...options, firstOnly: true });
    onFirst({ scenarios: g.scenarios.slice(), weather: g.weather });
    return rest.then(() => {
      while (g.scenarios.length < g.total) addDailySnap(g);
      return { scenarios: g.scenarios, weather: g.weather };
    });
  };
  const h = harness({ playbook: "johnson" }, daily);
  const { app, flow, seen } = h;
  await flow.newGame();
  assert.equal(app.game.scenarios.length, 1, "the game started on the first snap alone");
  assert.ok(app.state, "the first snap is under way");
  playSnap(h, { t: 0 });
  flow.nextSnap();
  assert.equal(seen.loading, 2, "the second snap waits behind the loading screen");
  finish();
  await rest;
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(seen.loaded, 1);
  assert.equal(app.game.index, 1);
  assert.equal(app.scenario, app.game.scenarios[1], "then it carries on with the second snap");
  assert.equal(app.game.scenarios.length, 5);
});

test("a Daily built one snap at a time is the same five as one built at once", () => {
  const whole = createGame("daily", KNOBS, { dateKey: "2026-11-24", playbook: "reid" });
  const parts = createGame("daily", KNOBS, { dateKey: "2026-11-24", playbook: "reid", firstOnly: true });
  assert.equal(parts.scenarios.length, 1);
  while (parts.scenarios.length < parts.total) addDailySnap(parts);
  const sig = (g) => g.scenarios.map((s) => [s.seed, s.concept, s.formation, s.coverage, s.analysis.bestId, s.analysis.reads[0].idealT].join(" "));
  assert.deepEqual(sig(parts), sig(whole));
  assert.deepEqual(parts.weather, whole.weather);
});

test("snap flow: a game's own options key every snap under them; its own clock runs the timers; tick returns the time since the last step", async () => {
  const asked = [];
  const replaced = [];
  const timers = [];
  const clock = { t: 0, now: () => clock.t, later: (fn, ms) => (timers.push({ at: clock.t + ms, fn }), timers.length), cancel: (i) => i && timers[i - 1] && (timers[i - 1].fn = null) };
  const h = harness({ playbook: "shanahan" });
  const { app, flow } = h;
  const cached = await flow.buildDaily("2026-12-10", "shanahan");
  // Rebuild the flow around a recording oracle and the game's clock.
  const events = h.events;
  const seen = { barks: [] };
  const ui = new Proxy({}, { get: (_, k) => (k === "radio" ? { call() {}, relay() {}, said() {}, cut() {}, hide() {} } : k === "bark" ? (t) => seen.barks.push(t) : () => {}) });
  const own = createSnapFlow({
    app,
    events,
    oracle: {
      daily: async () => cached,
      // The first snap has no answer under the options; the rest do.
      analyze: async (setup) => (asked.push(setup), asked.length === 1 ? { reads: [], bestId: null, clear: false, sackT: Infinity } : { reads: [{ id: "o_X", idealT: 1, value: 0.8, comp: 0.9, air: 6 }], bestId: "o_X", clear: true, sackT: Infinity }),
      replace: async (game, index, snapOptions) => (replaced.push({ index, snapOptions }), { ...game.scenarios[(index + 1) % game.scenarios.length], marker: "replacement", analysis: { reads: [{ id: "o_Z", idealT: 1, value: 0.8, comp: 0.9, air: 6 }], bestId: "o_Z", clear: true, sackT: Infinity } }),
    },
    prefs: { playbook: "shanahan" },
    savePrefs() {},
    tendencies: { observe() {}, finishDaily() {} },
    dateKey: "2026-12-10",
    ui,
    clock,
  });
  await own.newGame({ gameOptions: { snapOptions: { protectionCalls: true, scramble: true } } });
  // It is keyed (and here replaced) before it's played.
  for (let i = 0; i < 20 && !app.state; i++) await new Promise((r) => setTimeout(r, 0));
  assert.equal(replaced.length, 1, "a snap with no answer under the options is replaced");
  assert.equal(replaced[0].index, 0);
  assert.equal(replaced[0].snapOptions.playerEyes, false, "drawn with the engine working the eyes");
  assert.equal(app.scenario.marker, "replacement", "and the replacement is what's played");
  assert.ok(app.scenario.replaced);
  assert.equal(app.state.analysis.bestId, "o_Z");
  assert.ok(asked.length >= 1, "the first snap was keyed again");
  assert.equal(asked[0].protectionCalls, true, "under the game's options");
  assert.equal(asked[0].scramble, true);
  assert.equal(asked[0].playerEyes, false, "with the engine working the eyes");
  assert.ok(cached.scenarios[0].analysis && cached.scenarios[0].analysis.bestId, "the cached Daily keeps the plain keys");
  // The pre-snap caption's timers run on the game's clock, not setTimeout.
  const s = app.state;
  let lead = 0;
  for (let i = 0; i < 60 * 30 && s.phase === "presnap"; i++) {
    clock.t += 1000 / 60;
    for (const t of timers) if (t.fn && t.at <= clock.t) (t.fn(), (t.fn = null));
    lead = own.tick(1 / 60 + 0.004, clock.t);
    if (app.flow && app.flow.stage === "line") own.doSnap();
    else if (app.huddle) own.skipAhead();
  }
  assert.ok(timers.length > 0, "timers went through the game's clock");
  assert.ok(lead >= 0 && lead < 1 / 60, `tick returns the time since the last step (${lead})`);
  assert.equal(own.lead, lead);
});

test("snap flow: a game's own options hold each snap's key to the Daily's tests: a beaten key or one not caught enough is replaced like one with no best read, and a slot is replaced once and no more", async () => {
  const h = harness({ playbook: "shanahan" });
  const { app } = h;
  const cached = await h.flow.buildDaily("2026-12-10", "shanahan");
  const key = (over = {}) => ({ reads: [{ id: "o_X", idealT: 1, value: 0.8, comp: 0.9, air: 6, ...over.read }], bestId: "o_X", clear: true, sackT: Infinity, ...over.key });
  // Snap 1's key is beaten, snap 2's is caught a quarter of the time, snap 3's passes. Every replacement's key fails too.
  const KEYS = [key({ key: { beaten: true } }), key({ read: { comp: 0.25 } }), key()];
  const asked = [];
  const replaced = [];
  const ui = new Proxy({}, { get: (_, k) => (k === "radio" ? { call() {}, relay() {}, said() {}, cut() {}, hide() {} } : () => {}) });
  const own = createSnapFlow({
    app,
    events: h.events,
    oracle: {
      daily: async () => cached,
      analyze: async (setup) => (asked.push(setup), KEYS[Math.min(asked.length - 1, KEYS.length - 1)]),
      replace: async (game, index) => (replaced.push(index), { ...game.scenarios[index], marker: `replacement ${index}`, analysis: key({ key: { beaten: true } }) }),
    },
    prefs: { playbook: "shanahan" },
    savePrefs() {},
    tendencies: { observe() {}, finishDaily() {} },
    dateKey: "2026-12-10",
    ui,
    clock: { now: () => 0, later: () => 0, cancel() {} },
  });
  await own.newGame({ gameOptions: { snapOptions: { protectionCalls: true, scramble: true } } });
  for (let i = 0; i < 50 && !(app.state && replaced.length >= 2); i++) await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(replaced, [0, 1], "the beaten key's snap and the one not caught enough are both replaced, the second while the first is played");
  assert.equal(app.scenario.marker, "replacement 0", "the replacement is what's played");
  assert.ok(app.scenario.replaced && app.game.keyed[0] && app.game.keyed[1]);
  // The replacement's own key failing changes nothing: the slot was keyed once, and is not keyed or replaced again.
  for (let i = 0; i < 50; i++) await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(replaced, [0, 1], "a slot is replaced once: no loop");
  assert.equal(asked.length, 2, "and keyed once");
});

test("snap flow: a first snap replaced under a game's own options waits for the whole Daily, so the replacement is the same whenever Play is pressed", async () => {
  // A Daily that hands over its first snap at once and the other four when the test says.
  let finish;
  const rest = new Promise((r) => (finish = r));
  const daily = (knobs, options, { onFirst } = {}) => {
    const g = createGame("daily", knobs, { ...options, firstOnly: true });
    onFirst({ scenarios: g.scenarios.slice(), weather: g.weather });
    return rest.then(() => {
      while (g.scenarios.length < g.total) addDailySnap(g);
      return { scenarios: g.scenarios, weather: g.weather };
    });
  };
  const app = { paused: true, frames: [], replay: null, eventsSeen: 0, lastPhase: null, lastEntry: null };
  const seen = { loading: [], replacedWith: null };
  const ui = new Proxy({}, { get: (_, k) => (k === "radio" ? { call() {}, relay() {}, said() {}, cut() {}, hide() {} } : k === "loading" ? (t) => seen.loading.push(t) : () => {}) });
  const flow = createSnapFlow({
    app,
    events: createGameEvents(),
    oracle: {
      daily,
      // The first snap's key under the options is beaten by another read.
      analyze: async () => ({ reads: [{ id: "o_X", idealT: 1, value: 0.6, comp: 0.9, air: 6 }], bestId: "o_X", beaten: true, clear: false, sackT: Infinity }),
      replace: async (game, index) => ((seen.replacedWith = game.scenarios.filter(Boolean).length), { ...game.scenarios[index], marker: "replacement", analysis: { reads: [{ id: "o_Z", idealT: 1, value: 0.8, comp: 0.9, air: 6 }], bestId: "o_Z", clear: true, sackT: Infinity } }),
    },
    prefs: { playbook: "johnson" },
    savePrefs() {},
    tendencies: { observe() {}, finishDaily() {} },
    dateKey: "2026-12-10",
    ui,
    clock: { now: () => 0, later: () => 0, cancel() {} },
  });
  await flow.newGame({ gameOptions: { snapOptions: { protectionCalls: true, scramble: true } } });
  for (let i = 0; i < 30; i++) await new Promise((r) => setTimeout(r, 0));
  assert.equal(app.game.scenarios.length, 1, "the game has its first snap alone");
  assert.ok(!app.state && seen.replacedWith === null, "its key failed the tests, and nothing is drawn in its place until the Daily is whole");
  assert.equal(seen.loading[seen.loading.length - 1], "Reading the defense…", "he waits behind the loading screen");
  finish();
  for (let i = 0; i < 30 && !app.state; i++) await new Promise((r) => setTimeout(r, 0));
  assert.equal(seen.replacedWith, 5, "the replacement is drawn against all five (it repeats none of their concepts)");
  assert.ok(app.state && app.scenario.marker === "replacement" && app.scenario.replaced, "and it is what he plays");
});

test("snap flow: a first snap handed in keyed under a game's own options is played at once and neither keyed nor replaced again; the rest of the Daily fills in around it, and a later snap's replacement is drawn against it", async () => {
  // A Daily that hands over its first snap at once and the other four when the test says.
  let finish;
  const rest = new Promise((r) => (finish = r));
  const daily = (knobs, options, { onFirst } = {}) => {
    const g = createGame("daily", knobs, { ...options, firstOnly: true });
    onFirst({ scenarios: g.scenarios.slice(), weather: g.weather });
    return rest.then(() => {
      while (g.scenarios.length < g.total) addDailySnap(g);
      return { scenarios: g.scenarios, weather: g.weather };
    });
  };
  const key = (id, more = null) => ({ reads: [{ id, idealT: 1, value: 0.8, comp: 0.9, air: 6 }], bestId: id, clear: true, sackT: Infinity, ...more });
  const app = { paused: true, frames: [], replay: null, eventsSeen: 0, lastPhase: null, lastEntry: null };
  const seen = { loading: [], keyed: [], replaced: [] };
  const ui = new Proxy({}, { get: (_, k) => (k === "radio" ? { call() {}, relay() {}, said() {}, cut() {}, hide() {} } : k === "loading" ? (t) => seen.loading.push(t) : () => {}) });
  const flow = createSnapFlow({
    app,
    events: createGameEvents(),
    oracle: {
      daily,
      // Every key asked for here is beaten, so every slot keyed here is replaced.
      analyze: async (setup) => (seen.keyed.push(setup.seed), key("o_X", { beaten: true })),
      replace: async (game, index) => (seen.replaced.push([index, game.scenarios.map((sc) => sc.marker || null)]), { ...game.scenarios[index], marker: `replacement ${index}`, analysis: key("o_Z") }),
    },
    prefs: { playbook: "johnson" },
    savePrefs() {},
    tendencies: { observe() {}, finishDaily() {} },
    dateKey: "2026-12-10",
    ui,
    clock: { now: () => 0, later: () => 0, cancel() {} },
  });
  const drawn = createGame("daily", KNOBS, { dateKey: "2026-12-10", playbook: "johnson", firstOnly: true }).scenarios[0];
  const firstSnap = { ...drawn, marker: "handed", replaced: true, analysis: key("o_Y") };
  await flow.newGame({ gameOptions: { snapOptions: { protectionCalls: true, scramble: true } }, firstSnap });
  assert.ok(app.state && app.scenario.marker === "handed" && app.scenario.replaced, "it is played at once");
  assert.ok(app.scenario !== firstSnap && app.scenario.analysis === firstSnap.analysis && app.state.analysis, "on a copy, with its key in force");
  for (let i = 0; i < 30; i++) await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(seen.keyed, [], "not keyed again");
  assert.deepEqual(seen.replaced, [], "nor replaced");
  assert.deepEqual(seen.loading.filter((t) => /^Reading/.test(t)), [], "and he never waits for a key");
  assert.equal(app.game.scenarios.length, 1, "the rest of the Daily still to come");
  finish();
  app.game.index = 1;
  flow.nextSnap();
  for (let i = 0; i < 60 && !(app.state && app.scenario.marker === "replacement 1"); i++) await new Promise((r) => setTimeout(r, 0));
  assert.equal(app.game.scenarios.length, 5);
  assert.equal(app.game.scenarios[0].marker, "handed", "the whole Daily arriving leaves it in its slot");
  assert.deepEqual(seen.replaced[0], [1, ["handed", null, null, null, null]], "the next snap's replacement is drawn against it, as against one replaced here");
  assert.ok(app.scenario.marker === "replacement 1" && app.scenario.replaced);
});

test("snap flow: the first snap a game with its own options draws in the page is the one it can be handed (replaceSnap's, keyed with the engine working the eyes, packed as the first snaps are shipped), and handed in it plays the same snap, key, result and card", { timeout: 300000 }, async () => {
  const { flowFor, playSnap } = await import("./qb-sim/flow-player.mjs");
  const fpOptions = { protectionCalls: true, scramble: true, fullCall: true, playerEyes: false };
  // Any Daily: the first snap's key under these options comes back beaten, so it fails the Daily's tests
  // (key-answer.js) whichever snaps a redraw gives. That a real key can fail them is qb-calls.test.js's.
  const [dateKey, book] = ["2026-12-12", "johnson"];
  const { knobs, options } = dailyRequest(dateKey, book);
  const daily = createGame("daily", knobs, options);
  const first = daily.scenarios[0];
  const beaten = { ...first.analysis, beaten: true };
  const keysFor = (asked) => {
    const real = createOracle();
    return {
      analyze: (setup) => (asked.push(["analyze", setup.seed, setup.playerEyes]), setup.seed === first.seed ? Promise.resolve(beaten) : real.analyze(setup)),
      replace: (game, index, snapOptions) => (asked.push(["replace", index, snapOptions.playerEyes]), real.replace(game, index, snapOptions)),
    };
  };
  const recorder = (loading) => new Proxy({}, { get: (_, k) => (k === "radio" ? recorder(loading) : k === "loading" ? (t) => loading.push(t) : () => {}) });
  const start = async (firstSnap) => {
    const asked = [];
    const loading = [];
    const h = await flowFor({ daily: { scenarios: daily.scenarios, weather: daily.weather }, dateKey, book, gameOptions: { snapOptions: fpOptions }, keys: keysFor(asked), ui: recorder(loading), firstSnap });
    return { h, asked, loading };
  };

  // Drawn in the page: keyed, failed, replaced.
  const page = await start(null);
  for (let i = 0; i < 20000 && !page.h.app.state; i++) await new Promise((r) => setTimeout(r, 0));
  const drawn = page.h.app.game.scenarios[0];
  assert.ok(drawn.replaced, `${dateKey} ${book}: a first snap whose key fails is replaced under the options`);
  assert.deepEqual(page.asked.slice(0, 2), [["analyze", daily.scenarios[0].seed, false], ["replace", 0, false]], "keyed and redrawn with the engine working the eyes");
  assert.deepEqual(page.loading.filter((t) => /^Reading/.test(t)), ["Reading the defense…"], "and he waits for it");

  // Drawn ahead of time, as a game ships it: the whole Daily with its keys set aside, replaceSnap with the eyes the engine's, packed.
  const ahead = createGame("daily", knobs, { ...options, terminology: "book", snapOptions: fpOptions, prebuilt: { weather: daily.weather, scenarios: daily.scenarios.map((sc) => ({ ...sc, analysis: null, analysisPromise: null })) } });
  const shipped = unpack(JSON.parse(JSON.stringify(pack({ ...replaceSnap(ahead, 0, fpOptions), replaced: true }))));
  assert.deepStrictEqual(shipped, drawn, "the snap shipped is the snap drawn in the page, its key included");
  assert.deepStrictEqual(shipped.analysis, analyzeSnap({ ...snapSetup(ahead, shipped), playerEyes: false }, { variants: 8 }), "the key is the one the flow makes, with the engine working the eyes");

  // Handed in: at once, never keyed or replaced again.
  const handed = await start(shipped);
  assert.ok(handed.h.app.state && handed.h.app.state.phase === "presnap", "in the huddle at once");
  assert.deepStrictEqual(handed.h.app.scenario, drawn, "on the same snap");
  assert.deepEqual(handed.loading.filter((t) => /^Reading/.test(t)), [], "with no wait for a key");
  assert.ok(!handed.asked.some(([kind, x]) => (kind === "analyze" && x === shipped.seed) || (kind === "replace" && x === 0)), "and it is never keyed or redrawn");

  // Played the same way, the same game: the call heard and the count at 12, and the call skipped.
  for (const at of [12, "first"]) {
    const a = await playSnap(page.h, 0, at);
    const b = await playSnap(handed.h, 0, at);
    assert.ok(a.rd, `snapped at ${at}: thrown`);
    assert.deepStrictEqual(b.an, a.an, `snapped at ${at}: the same key`);
    assert.deepStrictEqual(b.s.result, a.s.result, `snapped at ${at}: the same play`);
    assert.deepStrictEqual(structuredClone(handed.h.app.lastEntry), structuredClone(page.h.app.lastEntry), `snapped at ${at}: the same card`);
  }
});

test("snap flow: the slide and tuck calls are barked", async () => {
  const src = (await import("node:fs")).readFileSync(new URL("../qb/js/app/snap-flow.js", import.meta.url), "utf8");
  const shown = src.match(/const SHOWN = new Set\(\[([^\]]*)\]\)/)[1];
  for (const kind of ["slide", "tuck"]) assert.ok(shown.includes(`"${kind}"`), kind);
});

// A Reid Daily with an RPO in it, its RPO left to ride, the display at `dt`
// a frame from the snap of the RPO on.
async function giveRun(dt) {
  let dateKey = null;
  let rpoAt = -1;
  for (let d = 10; d <= 30 && rpoAt < 0; d++) {
    dateKey = `2026-12-${d}`;
    const g = createGame("daily", KNOBS, { dateKey, playbook: "reid" });
    rpoAt = g.scenarios.findIndex((sc) => {
      const probe = createSnap(snapSetup(g, sc));
      return probe.drop.rpo && !probe.drop.run && !probe.drop.shovel;
    });
  }
  assert.ok(rpoAt >= 0, "a Reid Daily in December has an RPO");
  const h = harness({ playbook: "reid" }, null, dateKey);
  const { app, flow } = h;
  await flow.buildDaily(dateKey, "reid");
  await flow.newGame();
  const now = { t: 0 };
  while (app.game.snaps.length < rpoAt) {
    const s = playSnap(h, now);
    if (s.result.kind !== "delay") flow.nextSnap();
    else await new Promise((r) => setTimeout(r, 1300));
  }
  const at = { lowerThirds: null, rb: null, result: null, lastEntry: undefined };
  const s = playSnap(h, now, {
    ride: true,
    filmDt: dt,
    watch: (st) => {
      if (app.recorded && !at.result) {
        at.result = { ...st.result };
        at.lastEntry = app.lastEntry;
        at.rb = { x: st.byRole.rb.x, y: st.byRole.rb.y };
        at.lowerThirds = h.seen.lowerThirds;
      }
    },
  });
  return { h, s, at };
}

test("snap flow: a give's run plays out from its settled result, ends in a tackle, and the tape shows it", async () => {
  const { h, s, at } = await giveRun(1 / 60);
  const { app, flow } = h;
  assert.ok(s.drop.rpo, "this snap is the RPO");
  assert.equal(s.result.kind, "run", "left to ride, it's handed off");
  assert.equal(app.runFilm, null, "the run finished");
  assert.equal(h.seen.refreshed.at(-1), "dead", "and the page was redrawn for the dead ball (its Next)");
  assert.equal(at.lastEntry, null, "the entry waits until the run has been seen");
  assert.equal(h.seen.lowerThirds, at.lowerThirds + 1, "the result is shown once the run has been seen, not at the whistle");
  assert.ok(Math.hypot(s.byRole.rb.x - at.rb.x, s.byRole.rb.y - at.rb.y) > 1, "the back carried it after the result was in");
  assert.ok(Math.abs(s.byRole.rb.y - (s.los + s.result.yards)) < 1.5, "to about where the run's yards put him");
  if (!s.result.td) assert.ok(s.defense.some((d) => Math.hypot(d.x - s.byRole.rb.x, d.y - s.byRole.rb.y) < 1.1), "with a defender on him at the whistle");
  assert.deepEqual(app.lastEntry.result, at.result, "the film changed nothing recorded");
  assert.equal(app.frames[0].length, [...s.offense, ...s.defense].length * 7 + 5, "a tape frame keeps who is down and whom a screen blocker is on");
  flow.startReplay();
  const phases = new Set();
  for (let i = 0; i < 60 * 200 && app.replay; i++) {
    flow.tick(1 / 60, 0);
    if (app.replay && app.replay.holdUntil) app.replay.holdUntil = 1;
    if (flow.tape) phases.add(flow.tape.phase);
  }
  assert.ok(phases.has("yac"), "the tape includes the run");
});

test("snap flow: a give's run records the same tape whatever the display's frame rate", async () => {
  const runs = [];
  for (const dt of [1 / 60, 1 / 120, 1 / 30]) runs.push((await giveRun(dt)).h.app.frames);
  const [base, fast, slow] = runs;
  for (const other of [fast, slow]) {
    assert.equal(other.length, base.length, "as many tape frames at 120 Hz and 30 fps as at 60");
    const last = other.length - 1;
    for (const k of [0, Math.floor(last / 2), last]) assert.ok(base[k].every((v, i) => Math.abs(v - other[k][i]) < 1e-4), `frame ${k} the same`);
  }
});

test("snap flow: skipping a give's run plays it to its end at once and shows the result", async () => {
  const { h } = await (async () => {
    const r = await giveRun(1 / 60);
    return r;
  })();
  assert.ok(typeof h.flow.skipFilm === "function");
  assert.equal(h.flow.skipFilm(), false, "nothing to skip once it's over");
});


test("the big word after a play is what happened on the field: \"Dime\" shows only when the ball is caught; a dime that isn't keeps its grade and gets no banner (QB1's options and first person's)", async () => {
  const { flowFor, playSnap } = await import("./qb-sim/flow-player.mjs");
  const quiet = new Proxy({}, { get: (_, k) => (k === "radio" ? quiet : () => {}) });
  const fpOptions = { protectionCalls: true, scramble: true, fullCall: true, playerEyes: false };
  const seen = { caught: 0, uncaught: 0 };
  // Johnson's Dailies carry the most dimes: the first days that between them have one caught and one not.
  for (let day = 13; day <= 18 && !(seen.caught >= 2 && seen.uncaught >= 2); day++) {
    const dateKey = `2026-12-${day}`;
    const game = createGame("daily", KNOBS, { dateKey, playbook: "johnson", terminology: "book" });
    for (const [name, gameOptions] of [["QB1", null], ["first person", { snapOptions: fpOptions }]]) {
      const banners = [];
      const ui = new Proxy({}, { get: (_, k) => (k === "radio" ? quiet : k === "banner" ? (t) => banners.push(t) : () => {}) });
      const h = await flowFor({ daily: { scenarios: game.scenarios, weather: game.weather }, dateKey, book: "johnson", gameOptions, ui });
      for (let i = 0; i < game.scenarios.length; i++) {
        banners.length = 0;
        const f = await playSnap(h, i, 12);
        const entry = h.app.lastEntry;
        if (!f.rd || !entry || entry.grade.label !== "Dime") continue;
        const r = f.s.result;
        const where = `${name} ${dateKey} snap ${i + 1}: ${r.kind}${r.why ? ` (${r.why})` : ""}, ${entry.grade.play}`;
        if (r.td) assert.deepEqual(banners, ["Touchdown"], where);
        else if (r.kind === "complete") {
          assert.deepEqual(banners, ["Dime"], where);
          seen.caught++;
        } else {
          assert.deepEqual(banners, [], `${where}: no banner over a ball that wasn't caught`);
          assert.ok(entry.grade.play >= 1, `${where}: the grade stands`);
          seen.uncaught++;
        }
      }
    }
  }
  assert.ok(seen.caught >= 2 && seen.uncaught >= 2, `a dime caught and one not, in each game: ${JSON.stringify(seen)}`);
});

test("parity: a Daily snap played through the flow (huddle, call, count, the answer pressed at its moment) gives what the answer key's own run gives, on one, on two and silent, in every huddle style", async () => {
  const { flowFor, playSnap, simAnswer } = await import("./qb-sim/flow-player.mjs");
  // McCarthy days that between them have a snap on one, one on two and a silent count (a road game),
  // pinned in scripts/qb-sim/test-pins.json.
  const pins = JSON.parse(readFileSync(new URL("./qb-sim/test-pins.json", import.meta.url), "utf8"));
  const kinds = new Set();
  let compared = 0;
  const diffs = [];
  for (const dateKey of pins.parityDays) {
    const game = createGame("daily", KNOBS, { dateKey, playbook: "mccarthy", terminology: "book" });
    for (const huddleStyle of ["standard", "recall", "wristband"]) {
      const h = await flowFor({ daily: { scenarios: game.scenarios, weather: game.weather }, dateKey, book: "mccarthy", prefs: { huddleStyle } });
      for (let i = 0; i < game.scenarios.length; i++) {
        const sc = game.scenarios[i];
        const rd = sc.analysis && sc.analysis.reads[0];
        if (!rd) continue;
        game.index = i;
        for (const at of huddleStyle === "standard" ? ["first", 12, 5] : [12]) {
          const f = await playSnap(h, i, at);
          // (Snapped in jet motion the flow throws the in-motion key's answer: the same read is run.)
          const a = simAnswer(game, sc, f.rd || rd, at);
          kinds.add(f.s.silent ? "silent" : f.s.snapCount === 2 ? "two" : "one");
          compared++;
          const fr = f.s.result || {};
          const ar = a.result || {};
          // The same outcome, the ball out on the same frame. (Yards after a catch can differ by a
          // frame of snap timing; the outcome can't.)
          const rel = (s) => (s.throwInfo ? Math.round(s.throwInfo.t * 60) : null);
          if (fr.kind !== ar.kind || rel(f.s) !== rel(a)) diffs.push(`${dateKey} snap ${i + 1} ${sc.concept} ${huddleStyle} at ${at}: flow ${fr.kind} ${fr.yards} out at ${rel(f.s)}, key's run ${ar.kind} ${ar.yards} out at ${rel(a)}`);
        }
      }
    }
  }
  // First person's options: keyed (with any protection calls) by the flow, the call skipped or not.
  const fpOptions = { protectionCalls: true, scramble: true, fullCall: true, playerEyes: false };
  for (const [book, dateKey] of [["shanahan", "2026-12-14"], ["mccarthy", "2026-12-09"]]) {
    const game = createGame("daily", KNOBS, { dateKey, playbook: book, terminology: "book" });
    const h = await flowFor({ daily: { scenarios: game.scenarios, weather: game.weather }, dateKey, book, gameOptions: { snapOptions: fpOptions } });
    for (let i = 0; i < game.scenarios.length; i++) {
      for (const at of ["first", 12]) {
        const f = await playSnap(h, i, at);
        if (!f.rd) continue;
        const g = h.app.game;
        g.index = i;
        const a = simAnswer(g, g.scenarios[i], f.rd, at);
        compared++;
        const rel = (s) => (s.throwInfo ? Math.round(s.throwInfo.t * 60) : null);
        if ((f.s.result || {}).kind !== (a.result || {}).kind || rel(f.s) !== rel(a)) diffs.push(`first person ${book} ${dateKey} snap ${i + 1} at ${at}: flow ${f.s.result.kind}, key's run ${a.result.kind}`);
      }
    }
  }
  assert.deepEqual([...kinds].sort(), ["one", "silent", "two"], `on one, on two and silent. If a redraw lost one: re-pin with node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/qb-sim/find-test-pins.mjs parityDays`);
  assert.ok(compared >= 30, `${compared} snaps compared`);
  assert.deepEqual(diffs, [], "the page plays the snap the key studied");
});

test("snap flow: after a delay of game the replayed down comes up by itself, and nothing he starts in the meantime (the next snap, a new game) is swapped out under him when it does", async () => {
  // A shipped first snap (the window's first date): no draw needed.
  const dir = new URL("../qb/data/first-snaps/", import.meta.url);
  const dateKey = readdirSync(dir).filter((f) => f.endsWith(".json")).sort()[0].slice(0, 10);
  const book = "reid";
  const day = unpack(JSON.parse(readFileSync(new URL(`${dateKey}.json`, dir), "utf8")).books[book]);
  const run = (h, until, frames) => {
    for (let i = 0; i < frames && !until(); i++) {
      h.clock.advance(1000 * DT);
      h.flow.tick(DT, h.clock.now());
      h.flow.pumpEvents();
    }
  };
  // To the line, and the clock left to run out: a delay of game.
  const delayed = async () => {
    const h = await flowFor({ daily: day, dateKey, book });
    run(h, () => {
      if (h.app.huddle) h.flow.skipAhead();
      return h.app.flow && h.app.flow.stage === "line";
    }, 60 * 40);
    const s = h.app.state;
    run(h, () => s.phase !== "presnap", 60 * 40);
    assert.equal(s.result && s.result.kind, "delay");
    return { h, s };
  };
  // Left alone, the replay comes up.
  {
    const { h, s } = await delayed();
    run(h, () => false, 90);
    assert.ok(h.app.state !== s && h.app.state.phase === "presnap" && h.app.scenario.replays === 1, "the down is replayed");
  }
  // A sheet he has opened in the meantime (Menu) holds it back until it is closed.
  {
    const { h, s } = await delayed();
    h.app.paused = true;
    for (let i = 0; i < 50; i++) h.clock.advance(100);
    assert.ok(h.app.state === s && h.app.paused, "nothing starts under the open sheet");
    h.app.paused = false;
    run(h, () => false, 90);
    assert.ok(h.app.state !== s && h.app.state.phase === "presnap" && h.app.scenario.replays === 1, "the down is replayed once it is closed");
  }
  // He presses for the next snap first: that is the replay, and it stays his.
  {
    const { h } = await delayed();
    h.flow.nextSnap();
    const mine = h.app.state;
    run(h, () => false, 90);
    assert.equal(h.app.state, mine, "his snap, not another started over it");
  }
  // The replay is that game's alone: a new game of the day starts on the Daily's own snap.
  {
    const { h } = await delayed();
    run(h, () => false, 90);
    assert.equal(h.app.scenario.replays, 1);
    await h.flow.newGame({ dateKey });
    assert.deepStrictEqual([h.app.scenario.seed, h.app.scenario.replays], [day.scenarios[0].seed, undefined], "the Daily's own first snap, not the replay");
    assert.equal(day.scenarios[0].replays, undefined, "the Daily as it was built");
  }
  // He starts a new game first: its first snap stays his.
  {
    const { h } = await delayed();
    await h.flow.newGame({ dateKey });
    const mine = h.app.state;
    run(h, () => false, 90);
    assert.equal(h.app.state, mine, "the new game's snap, not another started over it");
  }
});

test("snap flow: huts given while his call is being keyed don't snap the ball under an open sheet: the key waits for it to close", async () => {
  const dir = new URL("../qb/data/first-snaps/", import.meta.url);
  const book = "shanahan";
  const call = { type: "maxProtect", at: 0 };
  let dateKey, day;
  for (const f of readdirSync(dir).filter((n) => n.endsWith(".json")).sort()) {
    dateKey = f.slice(0, 10);
    day = unpack(JSON.parse(readFileSync(new URL(f, dir), "utf8")).books[book]);
    if (callsChangePlay(snapSetup(createGame("daily", KNOBS, { dateKey, playbook: book, prebuilt: day }), day.scenarios[0]), [call])) break;
  }
  let land;
  const h = await flowFor({ daily: day, dateKey, book, keys: { analyze: () => new Promise((r) => (land = r)) } });
  const { app, flow, clock } = h;
  const tick = (n) => {
    for (let i = 0; i < n; i++) {
      clock.advance(1000 * DT);
      if (!app.paused) flow.tick(DT, clock.now());
    }
  };
  for (let i = 0; i < 60 * 40 && !(app.flow && app.flow.stage === "line"); i++) {
    if (app.huddle) flow.skipAhead();
    tick(1);
  }
  const s = app.state;
  flow.act({ type: "maxProtect" });
  for (let i = 0; i < s.snapCount; i++) flow.doSnap();
  tick(10);
  assert.ok(land && app.keying && s.phase === "presnap", "the ball waits on the key");
  app.paused = true;
  land(day.scenarios[0].analysis);
  await new Promise((r) => setTimeout(r));
  tick(60);
  assert.ok(app.paused && s.phase === "presnap" && !s.huts, "nothing moves under the open sheet");
  app.paused = false;
  for (let i = 0; i < 360 && s.phase === "presnap"; i++) tick(1);
  assert.equal(app.state, s);
  assert.notEqual(s.phase, "presnap", "closed, the ball is snapped on his huts");
});

test("the rhythm bar paints each beat's band from the snap's own window, the one the card reads: 0.15 s either side in McCarthy's book, not the base 0.25 s", () => {
  const dir = new URL("../qb/data/first-snaps/", import.meta.url);
  const dateKey = readdirSync(dir).filter((f) => f.endsWith(".json")).sort()[0].slice(0, 10);
  for (const [book, width] of [["mccarthy", 0.15], ["reid", 0.25]]) {
    const day = unpack(JSON.parse(readFileSync(new URL(`${dateKey}.json`, dir), "utf8")).books[book]);
    const game = createGame("daily", KNOBS, { dateKey, playbook: book, prebuilt: day });
    const s = createSnap(snapSetup(game, day.scenarios[0]));
    command(s, { type: "set" });
    command(s, { type: "snap" });
    assert.equal(s.knobs.rhythmWidth, width, `${book}'s window`);
    const bar = rhythmBar(s);
    s.beats.forEach((b, i) => {
      const band = bar.bands[i];
      assert.ok(Math.abs(band.left * bar.span - (b - width)) < 1e-9 && Math.abs((band.left + band.width) * bar.span - (b + width)) < 1e-9, `${book} beat ${i}: ${b - width} to ${b + width}`);
    });
    // Where the band ends the card's "on time" ends: a press on the read's moment just inside it is on time, just past it isn't.
    const rd = { id: "x", idealT: s.beats[0], value: 0.5, int: 0 };
    const at = (d) => beatVerdict(s, rd, rd.idealT + d, 0.3).timing;
    assert.deepEqual([at(width - 0.01), at(width + 0.01)], ["on", "late"], `${book}: the card at the band's edge`);
  }
  assert.ok(!/app\.knobs\.rhythmWidth/.test(readFileSync(new URL("../qb/js/main.js", import.meta.url), "utf8")), "the page draws the bar from the snap's window");
});

test("playtest flow/UI fixes: stopReplay exits tape cleanly, Confirm beat has no double period, latestOnly/cancelLine wired on keyUnderCalls, and scoreBugScores scales by quarter", async () => {
  assert.equal(routeName("checkdown"), "Checkdown");
  // Quarter-aware base score keeps Q1 scores low and uses real NFL scoring totals (never 1 or 4).
  const theme = { road: false, home: { abbr: "SF", primary: "#a00", secondary: "#fff" }, away: { abbr: "ARI", primary: "#900", secondary: "#fff" } };
  for (let s = 0; s < 30; s++) {
    const { home, away } = scoreBugScores(theme, { quarter: "Q1", score: 1 }, { seedKey: `seed-${s}` });
    assert.ok(Math.max(home, away) <= 8, `Q1 score realistic: ${home}-${away}`);
    assert.ok(home !== 1 && away !== 1 && home !== 4 && away !== 4, `real NFL scores: ${home}-${away}`);
    assert.equal(home - away, 1);
  }
  // Teach tape Confirm caption has no double period, stopReplay exits early, and keyUnderCalls uses latestOnly/cancelLine.
  const dir = new URL("../qb/data/first-snaps/", import.meta.url);
  let dateKey = null;
  let day = null;
  for (const f of readdirSync(dir).filter((name) => name.endsWith(".json")).sort()) {
    const dk = f.slice(0, 10);
    const d = unpack(JSON.parse(readFileSync(new URL(f, dir), "utf8")).books.shanahan);
    const g = createGame("daily", KNOBS, { dateKey: dk, playbook: "shanahan", prebuilt: d });
    if (callsChangePlay(snapSetup(g, d.scenarios[0]), [{ type: "maxProtect", at: 0 }])) {
      dateKey = dk;
      day = d;
      break;
    }
  }
  assert.ok(dateKey && day, "found a shipped Shanahan snap where maxProtect changes the play");
  let latestOpt = null;
  let canceled = 0;
  const app = { paused: true, frames: [], replay: null, eventsSeen: 0, lastPhase: null, lastEntry: null };
  const flow = createSnapFlow({
    app,
    events: createGameEvents(),
    oracle: {
      daily: async () => day,
      analyze: async (setup, opts) => {
        latestOpt = opts;
        return day.scenarios[0].analysis;
      },
      cancelLine: () => canceled++,
    },
    prefs: { playbook: "shanahan" },
    savePrefs() {},
    tendencies: { observe() {}, finishDaily() {} },
    dateKey,
    ui: {
      refresh() {},
      closeMenu() {},
      loading() {},
      loaded() {},
      gameReady() {},
      summary() {},
      snapStarting() {},
      snapStarted() {},
      bark() {},
      banner() {},
      shake() {},
      cheer() {},
      lowerThird() {},
      dots() {},
      replayStarted() {},
      tape() {},
      radio: { call() {}, relay() {}, said() {}, cut() {}, hide() {} },
    },
  });
  await flow.newGame();
  const now = { t: 0 };
  for (let i = 0; i < 600 && app.huddle; i++) {
    flow.skipAhead();
    now.t += 100;
    flow.tick(0.1, now.t);
  }
  // Trigger line call then toggle it back to verify latestOnly and cancelLine.
  flow.act({ type: "maxProtect" });
  assert.equal(latestOpt && latestOpt.latestOnly, true, "keyUnderCalls requests latestOnly analysis");
  flow.act({ type: "maxProtect" });
  assert.ok(canceled >= 1, "cancelLine called when toggle returns to called play");
  // Finish snap, start Teach Tape, verify Confirm has no '..', and stopReplay restores final frame.
  playSnap({ app, flow }, now);
  flow.startReplay();
  assert.ok(app.replay, "replay started");
  const confirm = app.replay.beats.find((b) => b.title === "Confirm");
  assert.ok(confirm && !/\.\./.test(confirm.text), `no double period: ${confirm && confirm.text}`);
  assert.equal(flow.stopReplay(), true);
  assert.equal(app.replay, null);
  assert.equal(flow.stopReplay(), false);
});

test("snap flow: a strip sack shows its banner in bad (red), shakes, and emits EV.SACK, like any sack", async () => {
  const dir = new URL("./fixtures/first-snaps/", import.meta.url);
  const kept = readdirSync(dir).filter((f) => f.endsWith(".json")).sort().flatMap((f) => Object.entries(JSON.parse(readFileSync(new URL(f, dir), "utf8")).books).map(([book, packed]) => ({ dateKey: f.slice(0, 10), book, day: unpack(packed) })));

  const runSack = async ({ dateKey, book, day }, useMaxProtect) => {
    const banners = [];
    const shakes = [];
    const events = createGameEvents();
    const app = { paused: true, frames: [], replay: null, eventsSeen: 0, lastPhase: null, lastEntry: null };
    const quiet = new Proxy({}, { get: (_, k) => (k === "radio" ? quiet : () => {}) });
    const ui = new Proxy(
      {},
      {
        get: (_, k) =>
          k === "radio"
            ? quiet
            : k === "banner"
              ? (text, tone) => banners.push([text, tone])
              : k === "shake"
                ? (amount) => shakes.push(amount)
                : () => {},
      }
    );
    const flow = createSnapFlow({
      app,
      events,
      oracle: { daily: async () => day, analyze: async () => day.scenarios[0].analysis, cancelLine() {} },
      prefs: { playbook: book },
      savePrefs() {},
      tendencies: { observe() {}, finishDaily() {} },
      dateKey,
      ui,
      clock: { now: () => 0, later: () => 0, cancel() {} },
    });
    await flow.newGame({ dateKey });
    let calledMax = false;
    let t = 0;
    for (let i = 0; i < 60 * 40 && !(app.recorded && app.state.phase === "dead"); i++) {
      if (flow.keyPending()) {
        await new Promise((r) => setTimeout(r, 0));
        continue;
      }
      t += 1000 * DT;
      flow.tick(DT, t);
      flow.pumpEvents();
      const s = app.state;
      if (s.phase === "presnap") {
        if (app.huddle) flow.skipAhead();
        else if (app.flow && app.flow.stage === "line") {
          if (useMaxProtect && !calledMax) {
            calledMax = true;
            flow.act({ type: "maxProtect" });
          } else {
            flow.doSnap();
          }
        }
      }
    }
    return { app, events, banners, shakes };
  };

  // One shake, as hard as the hit was (play-moment.js sackShake), or the full one where no struggle came first.
  const shaken = (run, what) => {
    const T = run.app.state.tackle;
    assert.deepEqual(run.shakes, [T ? sackShake(T) : 1], what);
    assert.ok(run.shakes[0] >= MOMENT.sackShake[0] && run.shakes[0] <= 1, `${what}: ${run.shakes[0]}`);
  };

  // A snap found by how it ends: a blind-side strip sack as called, and a plain sack with max protect.
  // The kept first snaps as drawn, then the same snaps on other dice.
  let strip = null;
  let plain = null;
  for (let k = 0; k < kept.length * 4 && !plain; k++) {
    const { dateKey, book, day } = kept[k % kept.length];
    const sc = day.scenarios[0];
    const snap = { dateKey, book, day: { ...day, scenarios: [{ ...sc, seed: sc.seed + Math.floor(k / kept.length) }] } };
    const run = await runSack(snap, false);
    if (!run.app.state.result || !run.app.state.result.fumble) continue;
    const other = await runSack(snap, true);
    const res = other.app.state.result;
    if (res && res.kind === "sack" && !res.fumble) [strip, plain] = [run, other];
  }
  assert.ok(strip && plain, "a snap that ends in a strip sack, and in a plain sack with max protect");
  assert.equal(strip.app.state.result.kind, "sack");
  assert.equal(strip.app.state.result.fumble, true, "snap ends in a strip sack");
  assert.equal(strip.app.lastEntry.grade.label, "Strip sack");
  assert.deepEqual(strip.banners, [["Strip sack", "bad"]], "Strip sack banner must use the bad (red) tone");
  shaken(strip, "Strip sack still triggers sack camera shake");
  assert.ok(strip.events.log.some((e) => e.name === EV.SACK), "Strip sack emits EV.SACK for sack audio");

  // With max protect on the same snap: plain sack.
  assert.equal(plain.app.state.result.kind, "sack");
  assert.equal(plain.app.state.result.fumble, false);
  assert.equal(plain.app.lastEntry.grade.label, "Sack");
  assert.deepEqual(plain.banners, [["Sack", "bad"]], "plain Sack banner uses the bad (red) tone");
  shaken(plain, "plain Sack triggers sack camera shake");
  assert.ok(plain.events.log.some((e) => e.name === EV.SACK));
});

test("ui.deferSettle optionally holds post-dead settle until live tackle/OOB/TD follow-through completes", async () => {
  const dir = new URL("../qb/data/first-snaps/", import.meta.url);
  const dateKey = readdirSync(dir).filter((f) => f.endsWith(".json")).sort()[0].slice(0, 10);
  const raw = JSON.parse(readFileSync(new URL(`${dateKey}.json`, dir), "utf8"));
  const daily = unpack(raw.books.shanahan);
  const sc = daily.scenarios[0];

  const run = (withDefer) => {
    const g = createGame("daily", KNOBS, { dateKey, playbook: "shanahan", prebuilt: daily });
    const app = { paused: false, frames: [], replay: null, loopReplay: null, eventsSeen: 0, lastPhase: null, lastEntry: null, game: g };
    const events = createGameEvents();
    const noop = () => {};
    let held = null;
    const ui = {
      refresh: noop, closeMenu: noop, loading: noop, loaded: noop, gameReady: noop, summary: noop,
      snapStarting: noop, snapStarted: noop, bark: noop, banner: noop, shake: noop, cheer: noop,
      lowerThird: noop, dots: noop, replayStarted: noop, tape: noop,
      radio: { call: noop, relay: noop, said: noop, cut: noop, hide: noop },
    };
    if (withDefer) {
      ui.deferSettle = (_s, settle) => {
        held = settle;
        return true;
      };
    }
    const flow = createSnapFlow({
      app,
      events,
      oracle: { analyze: async () => sc.analysis, daily: async () => daily },
      prefs: { playbook: "shanahan" },
      savePrefs: noop,
      tendencies: { observe: noop, finishDaily: noop },
      dateKey,
      clock: { now: () => 0, later: () => 0, cancel: noop },
      ui,
    });
    flow.startPreparedSnap(g, sc, { huddle: false });
    for (let i = 0; i < 300 && app.state.phase === "presnap"; i++) {
      flow.doSnap();
      flow.tick(1 / 60, i * 16.7);
    }
    let threw = false;
    for (let i = 0; i < 500 && app.state.phase !== "dead"; i++) {
      if (!threw && app.state.phase === "live" && app.state.t >= (app.state.beats[0] || 0.9)) {
        const target = app.state.reads[1] || app.state.reads[0];
        if (target) flow.throwTo(target.id, "bullet");
        threw = true;
      }
      flow.tick(1 / 60, (300 + i) * 16.7);
    }
    return { app, events, held };
  };

  // Without deferSettle (QB1 default): settles synchronously on dead.
  const sync = run(false);
  assert.equal(sync.held, null);
  assert.ok(sync.app.lastEntry, "default flow settles synchronously when play reaches dead");
  assert.ok(sync.events.log.some((e) => e.name === EV.WHISTLE), "default flow emits EV.WHISTLE immediately");

  // With deferSettle: holds whistle & result until caller releases settle().
  const def = run(true);
  assert.equal(typeof def.held, "function", "deferSettle receives settle callback");
  assert.equal(def.app.lastEntry, null, "result is held while live follow-through plays");
  assert.equal(def.events.log.some((e) => e.name === EV.WHISTLE), false, "whistle is held while live follow-through plays");
  def.held();
  assert.ok(def.app.lastEntry, "releasing settle records the snap");
  assert.ok(def.events.log.some((e) => e.name === EV.WHISTLE), "releasing settle emits EV.WHISTLE");
});

test("snap flow: drawHere finishes a stalled line-call key inline and fires the armed snap", async () => {
  const { createOracle } = await import("../qb/js/app/oracle-client.js");
  const { createGame } = await import("../qb/js/sim/game.js");
  const { KNOBS } = await import("../qb/js/sim/knobs.js");
  const { createSnapFlow } = await import("../qb/js/app/snap-flow.js");
  const { createGameEvents } = await import("../qb/js/app/game-events.js");

  const hadWorker = globalThis.Worker;
  globalThis.Worker = class SilentWorker {
    postMessage() {}
    terminate() {}
  };
  try {
    const day = "2026-12-26";
    const daily = createGame("daily", KNOBS, { dateKey: day, playbook: "johnson" });
    const app = {
      knobs: { ...KNOBS },
      game: null,
      scenario: null,
      state: null,
      flow: null,
      plan: null,
      huddle: false,
      paused: false,
      lastEntry: null,
      recorded: false,
      frames: [],
      replay: null,
      loopReplay: null,
      runFilm: null,
    };
    const oracle = createOracle();
    const ui = {
      refresh() {}, closeMenu() {}, loading() {}, loaded() {}, gameReady() {}, summary() {}, shareText: () => "",
      snapStarting() {}, snapStarted() {}, bark() {}, banner() {}, shake() {}, cheer() {}, lowerThird() {}, dots() {},
      replayStarted() {}, tape() {}, radio: { call() {}, relay() {}, said() {}, cut() {}, hide() {} },
    };
    const flow = createSnapFlow({
      app,
      events: createGameEvents(),
      oracle,
      prefs: { playbook: "johnson", voice: false, huddle: false, daily: {} },
      savePrefs() {},
      tendencies: { observe() {}, finishDaily() {} },
      dateKey: day,
      shippedFirst: () => ({ scenarios: daily.scenarios.slice(0, 1), weather: daily.weather }),
      ui,
    });
    await flow.newGame();
    let t = 0;
    while (app.huddle && t < 5000) {
      flow.skipAhead();
      t += 50;
      flow.tick(0.05, t);
    }
    assert.equal(app.state.phase, "presnap");
    assert.equal(flow.keyPending(), false);
    flow.act({ type: "kill" });
    assert.equal(flow.keyPending(), true, "kill waits on the silent line-key worker");
    flow.doSnap();
    assert.equal(app.state.phase, "presnap", "armed snap waits for the key");
    assert.ok(app.keying && app.keying.ready, "pending line key exposes its ready promise");
    flow.drawHere();
    await app.keying.ready;
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(flow.keyPending(), false, "drawHere resolves the stalled key inline");
    assert.equal(app.state.phase, "live", "armed snap fires once the inline key lands");
  } finally {
    globalThis.Worker = hadWorker;
  }
});

// Shipped first snaps, a spread over the window: keyed Dailies with no draw.
function shippedSpread(n) {
  const dir = new URL("../qb/data/first-snaps/", import.meta.url);
  const files = readdirSync(dir).filter((f) => f.endsWith(".json")).sort();
  const out = [];
  for (let i = 0; i < n; i++) {
    const file = JSON.parse(readFileSync(new URL(files[Math.floor((i * files.length) / n)], dir), "utf8"));
    const books = Object.keys(file.books);
    const book = books[i % books.length];
    const dateKey = file.date;
    const day = unpack(file.books[book]);
    const { knobs, options } = dailyRequest(dateKey, book);
    const game = createGame("daily", knobs, { ...options, terminology: "book", prebuilt: day });
    const sc = game.scenarios[0];
    out.push({ dateKey, book, day, sc, setup: snapSetup(game, sc) });
  }
  return out;
}

// One snap played in the simulation with its key; `press(s)` before each live step.
function playKeyed({ setup, sc }, press, extra = {}) {
  const s = createSnap({ ...setup, ...extra, playClock: 20 });
  s.analysis = sc.analysis;
  command(s, { type: "set" });
  for (let i = 0; i < 1500 && s.phase === "presnap"; i++) {
    if (s.playClock < 14 && i % 9 === 0) command(s, { type: "hut" });
    step(s);
  }
  for (let i = 0; i < 2400 && s.phase !== "dead"; i++) {
    if (s.phase === "live") press(s);
    step(s);
  }
  return s;
}
const throwAt = (id, t) => {
  let done = false;
  return (s) => {
    if (!done && s.t >= t) done = command(s, { type: "throw", id, throwType: "bullet" });
  };
};
const said = (g) => `${g.play} ${g.why} / ${g.notes.join(" / ")}`;

test("card text over many snaps: notes agree with the verdict, on sacks, throwaways, late throws and throws on the move", () => {
  const seen = { held: 0, sack: 0, soon: 0, none: 0, runDown: 0, left: 0, moving: 0, worse: 0, open: 0, table: 0, hot: 0 };
  const check = (s, where) => {
    const g = gradeSnap(s);
    const text = g.notes.join(" | ");
    const at = `${where}: ${said(g)}`;
    const held = /^Held it:/.test(g.why);
    assert.doesNotMatch(at, /undefined|NaN/);
    if (g.play !== null && g.ceiling !== null) assert.ok(g.play <= g.ceiling, at);
    if (held) {
      seen.held++;
      assert.doesNotMatch(text, /Smart throwaway|Right time to leave|Was there really nothing/, at);
      if (/when you left at/.test(text)) seen.left++;
    }
    if (g.checks.verdict && !g.checks.keeps) {
      seen.hot++;
      assert.doesNotMatch(text, /Hot throw against pressure/, at);
    }
    if (/field-goal range/.test(text)) assert.ok(s.los >= 65, at);
    if (s.result.kind === "sack") {
      seen.sack++;
      assert.doesNotMatch(text, /Protection held/, at);
      const last = s.analysis ? keyView(s, s.analysis).last : null;
      if (/before the read came open/.test(g.why)) {
        assert.ok(!s.scramble && !(g.best && g.best.none) && (!last || s.result.t < last.idealT), at);
        assert.doesNotMatch(text, /got to the last beat and held it/, at);
      }
      if (/soon after the answer/.test(g.why)) (seen.soon++, assert.equal(g.play, 0, at));
      if (/the sack costs nothing/.test(g.why)) (seen.none++, assert.ok(g.play === 0 && g.best.none, at));
      if (/Run down outside the pocket/.test(g.why)) (seen.runDown++, assert.ok(g.play === 0 && s.scramble, at));
    }
    if (keyFits(s) && s.analysis.reads.length && !(s.drop && s.drop.run)) {
      assert.ok(g.everyThrow && g.everyThrow.length === s.analysis.reads.length, `${at}: the table is there`);
      if (s.motion) seen.table++;
    }
    const ti = s.throwInfo;
    if (s.setup.scramble && s.scramble && ti && !ti.throwaway && ti.readSnapshot && s.result.kind !== "sack") {
      seen.moving++;
      assert.equal(g.gradedAsRead, null, at);
      assert.doesNotMatch(text, /Graded as the read|Graded on the decision|Graded the same|Rhythm: on the beat|That was the trap/, at);
      assert.ok(g.checks.decision === g.checks.picture || (ti.targetId === s.hotId && g.checks.decision === "sound") || s.drop.rpo || s.drop.option, at);
      if (g.checks.decision === "worse") {
        seen.worse++;
        assert.ok(g.play < 0, at);
        assert.doesNotMatch(g.release, /^Right man/, at);
      }
      if (g.checks.decision === "right") {
        seen.open++;
        assert.doesNotMatch(g.why, /open man then|better read was there/i, at);
      }
    }
    return g;
  };
  const FP = { scramble: true, protectionCalls: true };
  for (const [i, snap] of shippedSpread(15).entries()) {
    const a = snap.sc.analysis.reads[0];
    const where = `${snap.book} ${snap.dateKey}`;
    const past = a.idealT + snap.setup.knobs.rhythmWidth + 0.6;
    // Held to the sack, and the same sack at other moments.
    const sacked = playKeyed(snap, () => {}, FP);
    if (sacked.result.kind === "sack") {
      check(sacked, where);
      const base = { ...sacked, hotFree: false, throwQueue: null, down: 3 };
      const blitz = { ...sacked.protectionReview, free: [], changed: false, blitzers: [sacked.defense[5].id] };
      check({ ...base, protectionReview: blitz, result: { ...sacked.result, t: a.idealT + 0.3 } }, where);
      check({ ...base, result: { ...sacked.result, t: Math.max(0.2, a.idealT - 0.5) } }, where);
      check({ ...base, scramble: { t0: a.idealT, dir: 1, pressure: "heavy", ttc: 0.5 }, result: { ...sacked.result, t: a.idealT + 0.3 } }, where);
      const weak = { ...snap.sc.analysis, reads: snap.sc.analysis.reads.map((r) => ({ ...r, value: 0.1 })) };
      check({ ...base, keyUnderCalls: true, calledKey: snap.sc.analysis, analysis: weak, result: { ...sacked.result, t: a.idealT + 3 } }, where);
      check({ ...base, scramble: { t0: past, dir: 1, pressure: "heavy", ttc: 0.4 }, result: { kind: "scramble", yards: 2, t: past + 2 } }, where);
    }
    // Thrown away after the hold.
    const away = playKeyed(snap, (s) => s.t >= past && command(s, { type: "throwAway" }));
    check(away, where);
    if (away.throwInfo && away.throwInfo.throwaway) check({ ...away, pressure: { ...away.pressure, level: "clean" } }, where);
    // The hot man, late.
    const hot = snap.sc.analysis.reads.find((r) => r.id === away.hotId) || a;
    const late = playKeyed(snap, throwAt(hot.id, hot.idealT + 1.3));
    if (late.throwInfo) check({ ...late, hotId: hot.id, protection: { ...late.protection, free: [late.defense[0].id] } }, where);
    // On the move: to the answer, and to the last read of the key.
    for (const rd of [a, snap.sc.analysis.reads.at(-1)]) {
      let left = 0;
      const go = throwAt(rd.id, 0);
      const s = playKeyed(snap, (s) => {
        if (!left && s.t >= Math.max(0.6, a.idealT - 0.6) && command(s, { type: "escape", dir: i % 2 ? 1 : -1 })) left = s.t;
        if (left && s.t >= Math.max(left + 0.4, a.idealT)) go(s);
      }, FP);
      check(s, where);
      if (s.throwInfo && s.scramble) {
        const ti = s.throwInfo;
        const other = ti.readSnapshot.find((x) => x.id !== ti.targetId);
        if (!other) continue;
        const field = (mine, theirs) => ({ ...ti, readSnapshot: ti.readSnapshot.map((x) => ({ ...x, open: x.id === ti.targetId ? mine : x.id === other.id ? theirs : 0 })) });
        check({ ...s, hotId: null, throwInfo: field(1.2, 0.2) }, where);
        check({ ...s, hotId: null, throwInfo: field(0.1, 1.2), result: { kind: "incomplete", why: "broken up", yards: 0, t: s.result.t } }, where);
      }
    }
  }
  for (const [k, n] of Object.entries(seen)) assert.ok(n >= 3, `${k} seen ${n} times: ${JSON.stringify(seen)}`);
});

test("on the move the field decides: the most open man isn't docked for the pocket's key, and a covered answer isn't spared", () => {
  for (const snap of shippedSpread(10)) {
    const [a, b] = [snap.sc.analysis.reads[0], snap.sc.analysis.reads.at(-1)];
    if (a === b) continue;
    const s = playKeyed(snap, throwAt(b.id, b.idealT));
    if (!s.throwInfo || s.drop.rpo || s.drop.option || s.result.kind === "sack") continue;
    const an = { ...s.analysis, reads: s.analysis.reads.map((r) => (r.id === b.id ? { ...r, grade: "C" } : r)) };
    const moving = (id, openId, result) => gradeSnap({ ...s, analysis: an, hotId: null, setup: { ...s.setup, scramble: true }, scramble: { t0: 0.5, dir: 1, pressure: "heavy", ttc: 0.5 }, result,
      throwInfo: { ...s.throwInfo, targetId: id, commandT: a.idealT, readSnapshot: s.throwInfo.readSnapshot.map((x) => ({ ...x, open: x.id === openId ? 1.2 : 0.1 })) } });
    const caught = { kind: "complete", yards: 3, t: 3 };
    const good = moving(b.id, b.id, caught);
    assert.equal(good.checks.decision, "right");
    assert.ok(good.play >= 0, said(good));
    const bad = moving(a.id, b.id, caught);
    assert.equal(bad.play, -0.5, said(bad));
    assert.equal(bad.why, `${s.byId[b.id].label} was the open man then.`);
    const dropped = moving(a.id, a.id, { kind: "incomplete", why: "dropped", yards: 0, t: 3 });
    assert.equal(dropped.gradedAsRead, null);
    assert.match(dropped.notes[0], /^Dropped\./);
    return;
  }
  assert.fail("no snap to play");
});

test("once late the grade only falls, past a later beat that is a danger play too", () => {
  const snap = shippedSpread(1)[0];
  const a = snap.sc.analysis.reads[0];
  const s = playKeyed(snap, throwAt(a.id, a.idealT));
  const rd = { ...s.analysis.reads[0], route: s.byId[a.id].route.key, other: { t: a.idealT + 0.4, value: -1, int: 0.5, comp: 0.25 }, later: null };
  const an = { ...s.analysis, reads: [rd, ...s.analysis.reads.slice(1)] };
  let prev = Infinity;
  for (let d = 0.3; d <= 1.6; d += 0.05) {
    const g = gradeSnap({ ...s, analysis: an, throwInfo: { ...s.throwInfo, commandT: rd.idealT + d } });
    assert.ok(g.play <= prev && g.play <= -1, `${d.toFixed(2)}: ${said(g)}`);
    prev = g.play;
  }
});

test("a free rusher the key's max protect answers isn't called one no call picks up", () => {
  const s = createSnap({ seed: 3, knobs: KNOBS, los: 40, ballX: 26.67, dir: 1, down: 1, togo: 10, formation: "gunEmpty", concept: "verts", kill: "smash", coverage: "cover0", protectionCalls: true, auto: true });
  command(s, { type: "snap" });
  for (let i = 0; i < 1500 && s.phase !== "dead"; i++) step(s);
  const id = s.reads[0].id;
  const an = { bestId: id, reads: [{ id, idealT: 1.5, value: 0.6, comp: 0.75, int: 0, air: 8, grade: "B" }], calls: { mikeId: s.mikeId, slide: s.slide, protection: "max" } };
  const g = gradeSnap({ ...s, analysis: an });
  assert.ok(g.notes.some((n) => /came free/.test(n)) && g.notes.some((n) => /started before the snap: max protect/.test(n)), said(g));
  assert.ok(!g.notes.some((n) => /no call picks/.test(n)), said(g));
});

test("a busted huddle call is keyed as run and never pays more than the answer as called", async () => {
  const snap = shippedSpread(6).find((x) => !x.sc.analysis.inMotion && readWorth(x.sc, x.sc.analysis.reads[0]).value <= 1) || shippedSpread(1)[0];
  const asked = [];
  // A key under the bust whose answer would be worth +1.5 on its own.
  const keys = { analyze: async (setup) => {
    asked.push(setup);
    const s = createSnap(setup);
    const c = setup.callsMade[0];
    const rd = { id: c.id, route: c.route, idealT: Math.max(1.2, s.drop.setTime + 0.3), value: 0.8, comp: 1, succ: 1, conv: 1, int: 0, ypa: 30, air: 35, window: 5, grade: "B", type: "bullet" };
    return { bestId: c.id, reads: [rd], clear: true, sackT: 6 };
  } };
  const h = await flowFor({ daily: snap.day, dateKey: snap.dateKey, book: snap.book, prefs: { huddleStyle: "recall" }, keys });
  const pick = h.flow.recallPick;
  h.flow.recallPick = () => pick(h.app.recall.shuffled.find((e) => !e.used && e.w !== h.app.recall.words[h.app.recall.picked]));
  const { s } = await playThrough(h, 0, 12);
  assert.ok(s.busted, "a man busted");
  assert.equal(asked.length, 1);
  assert.deepEqual(asked[0].callsMade.map((c) => [c.type, c.id, c.at]), [["bust", s.busted, 0]]);
  assert.ok(s.keyUnderCalls && keyFits(s));
  assert.equal(s.byId[s.busted].routeKey, asked[0].callsMade[0].route, "he ran the busted route");
  const g = h.app.lastEntry.grade;
  const called = readWorth(s, snap.sc.analysis.reads[0]).value;
  assert.equal(g.best.under, "after the busted call");
  assert.equal(g.ceiling, called);
  assert.equal(g.answerWorth, called);
  assert.ok(g.play <= called, said(g));
  assert.equal(g.best.snapMoved, undefined);
});

test("a kill or an audible after a busted huddle call grades as the same check from a clean huddle", async () => {
  const snap = shippedSpread(20).find((x) => {
    const s = createSnap(x.setup);
    return !x.sc.analysis.inMotion && readWorth(x.sc, x.sc.analysis.reads[0]).value <= 1 && command(s, { type: "kill" }) && !(s.drop && s.drop.run);
  });
  assert.ok(snap, "a snap with a pass to kill to");
  const keys = { analyze: async (setup) => {
    const s = createSnap(setup);
    for (const { at, ...cmd } of setup.callsMade) command(s, cmd);
    const p = s.byId[s.reads[0].id];
    const rd = { id: p.id, route: p.routeKey, idealT: Math.max(1.2, s.drop.setTime + 0.3), value: 0.8, comp: 1, succ: 1, conv: 1, int: 0, ypa: 30, air: 35, window: 5, grade: "B", type: "bullet" };
    return { bestId: p.id, reads: [rd], clear: true, sackT: 6 };
  } };
  const play = async (cmd, bust) => {
    const h = await flowFor({ daily: snap.day, dateKey: snap.dateKey, book: snap.book, prefs: { huddleStyle: "recall" }, keys });
    const pick = h.flow.recallPick;
    if (bust) h.flow.recallPick = () => pick(h.app.recall.shuffled.find((e) => !e.used && e.w !== h.app.recall.words[h.app.recall.picked]));
    const { s } = await playThrough(h, 0, 12, { calls: [{ clock: 16, make: () => cmd }] });
    assert.deepEqual(s.callsMade.map((c) => c.type), bust ? ["bust", cmd.type] : [cmd.type]);
    const g = h.app.lastEntry.grade;
    return { play: g.play, why: g.why, ceiling: g.ceiling, worth: g.answerWorth, under: g.best.under, called: g.best.called };
  };
  const other = ["mesh", "smash"].find((c) => c !== snap.sc.concept);
  for (const cmd of [{ type: "kill" }, { type: "audible", concept: other }]) {
    const clean = await play(cmd, false);
    assert.ok(clean.ceiling > readWorth(snap.sc, snap.sc.analysis.reads[0]).value, `${cmd.type}: the check bought a better answer`);
    assert.deepEqual(await play(cmd, true), clean, cmd.type);
  }
});

test("the card and the day's summary use the book's play names; the tape's pre-snap beat marks the safeties shown", async () => {
  let named = 0;
  const shells = new Set();
  for (const snap of shippedSpread(10)) {
    const h = await flowFor({ daily: snap.day, dateKey: snap.dateKey, book: snap.book });
    const { s } = await playThrough(h, 0, "first");
    const e = h.app.lastEntry;
    assert.equal(e.concept, snapPlayName(s, e.scenario));
    if (e.concept !== CONCEPTS[s.concept].name) named++;
    h.flow.startReplay();
    const marks = h.app.replay.beats[0].tele().filter((m) => m.color === "#4f9bff");
    assert.equal(marks.length, Number(s.shownShell), `${s.coverageKey} shown ${s.shownShell}`);
    shells.add(s.shownShell);
    h.flow.stopReplay();
    const g = gradeSnap({ ...s, audibled: s.concept, audibleCode: "Duke" });
    assert.ok(g.notes.includes(`"Duke" was the check to ${snapPlayName({ ...s, audibled: s.concept }, e.scenario)}.`), said(g));
  }
  assert.ok(named > 0 && shells.size >= 2);
});
