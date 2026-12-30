// The coach's call in First Person starts without waiting for its clips.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { CALL, ROOT, fakeContext, manifest, serve, tick } from "./qb-audio/fp/test-kit.mjs";
import { createUiAudio } from "../qb/fp/js/audio/ui.js";
import { createFpSound } from "../qb/fp/js/audio/index.js";
import { createVoiceCache } from "../qb/fp/js/audio/voice-cache.js";
import { feedCall } from "../qb/fp/js/audio/voice-stream.js";
import { createVoiceAhead } from "../qb/fp/js/audio/voice-ahead.js";
import { dummiesAhead, extrasAhead, linesAhead, nextAhead, nextSlot } from "../qb/fp/js/audio/ahead.js";
import { callScript, callTokens } from "../qb/js/app/call-flow.js";
import { createGame, startSnap } from "../qb/js/sim/game.js";
import { command, mikeCandidates } from "../qb/js/sim/engine.js";
import { KNOBS } from "../qb/js/sim/knobs.js";
import { unpack } from "../qb/js/app/first-snaps.js";

const idOf = new Map(Object.entries(manifest.clips).map(([id, c]) => [c, id]));
const OPTS = { down: 1, togo: 10 };
const near = (a, b, what) => assert.ok(Math.abs(a - b) < 1e-6, `${what}: ${a} != ${b}`);

// A voice cache whose decodes wait until the test lets them through.
async function rig(t) {
  const ctx = fakeContext();
  serve(t);
  const waiting = new Map();
  const asked = [];
  const st = { auto: true };
  const open = async () => ({
    bytes: 100,
    lag: 0,
    async clip(c) {
      const id = idOf.get(c);
      asked.push(id);
      if (!st.auto) {
        await new Promise((r) => waiting.set(id, r));
      }
      return { buf: { numberOfChannels: 1, length: Math.round(c.d * 1000), sampleRate: 1000, tag: c.sprite, id }, s: 0.02 };
    },
  });
  const voices = createVoiceCache({ open });
  const sound = createFpSound({ context: ctx, ui: createUiAudio({ store: null, target: null }), voices });
  const a = sound.audio;
  t.after(() => a.stopPlayCall());
  await a.load();
  await tick();
  st.auto = false;
  asked.length = 0;
  const heard = () => ctx.sources.filter((s) => s.buffer.id && s.buffer.id.startsWith("c.")).sort((x, y) => x.when - y.when);
  const sfx = (id) => ctx.sources.filter((s) => s.buffer.tag === "sfx" && Math.abs(s.dur - manifest.clips[id].d) < 1e-9);
  const let1 = async (id) => {
    const r = waiting.get(id);
    assert.ok(r, `${id} is decoding`);
    waiting.delete(id);
    r();
    await tick();
  };
  const all = async () => {
    st.auto = true;
    for (const r of waiting.values()) r();
    waiting.clear();
    await tick();
  };
  const ids = (o = OPTS) => a.hosted.takes({ calls: [CALL], callOpts: o });
  const logged = (cue) => sound.log.filter((e) => e.cue === cue);
  return { ctx, voices, sound, a, waiting, asked, st, heard, sfx, let1, all, ids, logged };
}

// When each word sounds in a call that was decoded beforehand.
async function reference(t, o = OPTS) {
  const r = await rig(t);
  r.st.auto = true;
  await r.voices.want(r.ids(o));
  const h = r.a.playCall(CALL, o);
  assert.equal(typeof h.duration, "number");
  const out = r.heard().map((s) => [s.buffer.id, +(s.when - 1).toFixed(6)]);
  r.a.stopCall();
  return out;
}
const times = (r, t0 = 1) => r.heard().map((s) => [s.buffer.id, +(s.when - t0).toFixed(6)]);

test("the radio opens at once and words are placed as they decode", async (t) => {
  const want = await reference(t);
  const r = await rig(t);
  const ids = r.ids();
  const h = r.a.playCall(CALL, OPTS);
  assert.ok(h.played && r.a.calling);
  assert.equal(r.sfx("radio.open").length, 1, "the squelch doesn't wait");
  assert.deepEqual(r.asked, ids.slice(0, 3), "the opening words first, a few at a time");

  // Preparation for the down waits behind the call.
  r.voices.prepare(["q.code.reno"]);
  assert.ok(!r.asked.includes("q.code.reno"));

  r.ctx.currentTime += 0.1;
  await r.let1(ids[1]);
  assert.equal(r.heard().length, 0);
  await r.let1(ids[0]);
  near(await h.duration, r.a.callDuration(CALL, OPTS), "no delay added");
  assert.equal(r.heard().length, 2);
  assert.ok(r.waiting.size <= 3);
  await r.all();
  await r.voices.idle();
  assert.deepEqual(times(r), want);
  assert.ok(r.voices.get("q.code.reno"), "preparation goes on afterwards");

  const [w] = r.logged("call.words");
  assert.deepEqual([w.ready, w.of], [0, ids.length]);
  const [f] = r.logged("call.filled");
  assert.deepEqual([f.waited, f.delay, f.lead], [100, 0, 130]);
  assert.equal(f.missed, 0);
  assert.equal(f.filled, want.length);

  r.a.stopCall();
  r.a.playCall(CALL, OPTS);
  const again = r.logged("call.words")[1];
  assert.deepEqual([again.ready, again.of], [ids.length, ids.length]);
});

test("late opening words push the call back and a late later word is left out", async (t) => {
  const want = await reference(t);
  const r = await rig(t);
  const ids = r.ids();
  const h = r.a.playCall(CALL, OPTS);
  r.ctx.currentTime = 1 + 0.23 + 0.3;
  await r.let1(ids[0]);
  await r.let1(ids[1]);
  const by = (await h.duration) - r.a.callDuration(CALL, OPTS);
  near(by, 0.31, "pushed back");
  near(r.heard()[0].when, r.ctx.currentTime + 0.01, "first word");
  near(r.sfx("radio.close")[0].when - 1, 0.03 + r.a.callDuration(CALL, OPTS) - 0.22 + by, "the squelch closes later");

  // The third word misses its moment; the rest still play.
  r.ctx.currentTime = 1 + want[2][1] + by + 0.1;
  await r.all();
  assert.deepEqual(times(r, 1 + by), want.filter((_, i) => i !== 2));
  assert.equal(r.logged("call.filled")[0].missed, 1);
});

test("a call joined partway keeps its place", async (t) => {
  const o = { ...OPTS, from: 1.2 };
  const want = await reference(t, o);
  const r = await rig(t);
  const h = r.a.playCall(CALL, o);
  assert.equal(r.asked[0], want[0][0], "words already past aren't decoded");
  await r.all();
  near(await h.duration, r.a.callDuration(CALL, OPTS), "duration");
  assert.deepEqual(times(r), want);
});

test("stopping, cutting and muting while words decode leave silence", async (t) => {
  for (const [how, end] of [["stopped", (a) => a.stopCall()], ["cut", (a) => a.cutRadio()], ["stopped", (a) => a.setEnabled(false)]]) {
    for (const begun of [false, true]) {
      const r = await rig(t);
      const ids = r.ids();
      const h = r.a.playCall(CALL, OPTS);
      if (begun) {
        await r.let1(ids[0]);
        await r.let1(ids[1]);
      }
      const n = r.heard().length;
      const asked = r.asked.length;
      end(r.a);
      assert.equal(await h.ended, how);
      near(await h.duration, r.a.callDuration(CALL, OPTS), "duration");
      await r.all();
      await r.voices.idle();
      assert.equal(r.heard().length, n);
      assert.equal(r.asked.length, asked, "no more decoding for it");
      assert.ok(r.heard().every((s) => s.stopped !== undefined));
      assert.equal(r.a.calling, false);
    }
  }
});

test("words decoded during a pause play after it, in place", async (t) => {
  const want = await reference(t);
  const r = await rig(t);
  const h = r.a.playCall(CALL, OPTS);
  r.ctx.currentTime += 0.1;
  r.a.setPaused(true);
  r.ctx.currentTime += 10;
  await r.all();
  near(await h.duration, r.a.callDuration(CALL, OPTS), "duration");
  assert.equal(r.heard().length, 0);
  r.a.setPaused(false);
  assert.deepEqual(times(r, 11.02), want);
});

test("opening words that never come don't hold the call", async () => {
  let now = -0.03;
  let timeout = null;
  const loads = new Map();
  const said = [];
  let by = null;
  const segs = [0.2, 0.55, 1.2, 2.4, 3].map((at, i) => ({ id: `w${i}`, at, dur: 0.3 }));
  let told = null;
  feedCall(
    {
      segs, room: 0.2, limit: 1500,
      rest: (at) => segs.filter((x) => x.at >= at),
      alive: () => true,
      now: () => now - (by || 0),
      whole: () => false,
      after: (fn, ms) => ((timeout = { fn, ms }), () => {}),
      settle: (x) => (by = x),
      say: (x) => said.push(x.id),
    },
    { get: () => null, load: (id) => new Promise((r) => loads.set(id, r)), done() {} },
    (d) => (told = d)
  );
  assert.equal(by, null);
  assert.equal(timeout.ms, 1500);
  now = 1.47;
  timeout.fn();
  assert.equal(by, 0.2, "bounded by slack");
  for (let i = 0; i < 6; i++) {
    for (const r of loads.values()) r({});
    await null;
    await null;
  }
  assert.deepEqual(said, ["w3", "w4"], "later words fill in");
  assert.deepEqual(told, { filled: 2, missed: 3, waited: 1500, delay: 200, lead: 1130 });
});

function daily(pick = () => true) {
  const dir = path.join(ROOT, "qb/data/first-snaps");
  for (const f of fs.readdirSync(dir).filter((n) => n.endsWith(".json")).sort()) {
    const day = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));
    for (const [book, raw] of Object.entries(day.books)) {
      const game = build(day, book, raw);
      if (pick(game)) return game;
    }
  }
  throw new Error("no such snap");
}
function build(day, book, raw) {
  const pre = unpack(raw);
  const one = pre.scenarios[0];
  const two = { ...one, down: 3, togo: 7, seed: (one.seed ^ 0x5bd1) >>> 0 };
  const game = createGame("daily", KNOBS, { dateKey: day.date, playbook: book, terminology: "book", prebuilt: { ...pre, scenarios: [one, two] }, snapOptions: { protectionCalls: true, scramble: true, fullCall: true, playerEyes: true } });
  game.keyed = [true, true];
  return game;
}

test("the next Daily call is decoded during the replay and the game is untouched", async (t) => {
  const r = await rig(t);
  r.st.auto = true;
  const game = daily();
  const s = startSnap(game, game.scenarios[0]);
  const app = { game, scenario: game.scenarios[0], state: s, lastEntry: null };
  // Begun on its first snap alone, with the rest still being built.
  const two = game.scenarios.pop();
  let build;
  game.options.prebuilt = { ...game.options.prebuilt, rest: new Promise((r) => (build = r)) };
  const log = [];
  const ahead = createVoiceAhead({ voices: r.voices, audio: r.a, hosted: r.a.hosted, game: () => ({ app }), log: (cue, d) => log.push([cue, d]) });
  ahead.tick(1);
  assert.equal(r.asked.length, 0, "nothing before the snap is over");

  s.phase = "dead";
  s.result = { kind: "delay" };
  assert.equal(nextSlot(app), -1, "a delay of game replays the down");
  s.result = { kind: "incomplete" };
  ahead.tick(1);
  assert.equal(r.asked.length, 0);
  build({ scenarios: [game.scenarios[0], two] });
  await tick();

  const snap = () => JSON.stringify([game.scenarios, two, game.knobs, game.options, game.index, game.snaps, game.keyed]);
  const before = snap();
  ahead.tick(1);
  ahead.tick(1);
  await r.voices.idle();
  assert.equal(snap(), before);
  game.scenarios[1] = { ...two };
  game.index = 1;
  app.lastEntry = {};
  assert.equal(nextSlot(app), 1);
  ahead.tick(1);
  assert.equal(log.filter(([c]) => c === "call.ahead").length, 1);

  // The down starts as the game starts it.
  const next = startSnap(game, game.scenarios[1]);
  r.a.setSituation({ down: 3, togo: 7, redZone: false, lateClose: false, playClock: null });
  r.st.auto = false;
  const h = r.a.playCall(callScript(callTokens(next.call)).lines, { down: next.down, togo: next.togo, goal: next.los + next.togo >= 100 });
  assert.equal(typeof h.duration, "number", "every word was ready");
  assert.ok(r.heard().some((x) => x.buffer.id.endsWith("@1")), "in the next down's tier");
});

test("dummy calls and other Mike numbers are prepared within the budget", async (t) => {
  const r = await rig(t);
  r.st.auto = true;
  const has = (id) => !!manifest.clips[id];
  const flowOf = (s) => ({ plan: { huddle: true }, script: callScript(callTokens(s.call)) });
  const game = daily((g) => {
    const s = startSnap(g, g.scenarios[0]);
    const base = r.a.hosted.takes(linesAhead(s, flowOf(s), has));
    const extras = r.a.hosted.takes({ lines: extrasAhead(s, has) });
    return mikeCandidates(s).some((d) => d.pos !== "LB") && extras.some((id) => id.startsWith("q.mike.") && !base.includes(id));
  });
  const s = startSnap(game, game.scenarios[0]);
  const guess = dummiesAhead(s);
  assert.ok(guess.length >= 1);
  for (const code of guess) {
    assert.ok(command(s, { type: "dummy" }));
    assert.equal(s.events.filter((e) => e.kind === "dummy").at(-1).text.split("!")[0], code);
  }

  const fresh = startSnap(game, game.scenarios[0]);
  const flow = flowOf(fresh);
  const base = r.a.hosted.takes(linesAhead(fresh, flow, has));
  const extras = r.a.hosted.takes({ lines: extrasAhead(fresh, has) });
  assert.ok(extras[0].startsWith("q.code."));

  const prepared = (room) => {
    let given = null;
    const voices = { ...r.voices, room: () => room, prepare: (ids) => (given = ids) };
    createVoiceAhead({ voices, audio: r.a, hosted: r.a.hosted, game: () => ({ app: { state: fresh, flow } }) }).prepare();
    for (const id of base) assert.ok(given.includes(id), id);
    return given;
  };
  const given = prepared(200);
  for (const id of extras) assert.ok(given.includes(id), id);
  assert.deepEqual([...prepared(r.voices.cost(base))].sort(), [...base].sort(), "no extras in a full cache");
  const some = prepared(r.voices.cost(base) + 6 + r.voices.cost([extras[0]]) + 0.01);
  assert.deepEqual(some.filter((id) => !base.includes(id)), [extras[0]], "the likeliest first");
  assert.ok(given.findIndex((id) => id.startsWith("r.")) < given.findIndex((id) => id.startsWith("q.hard")), "the relay comes before lines at the line");
});

test("a bare or missing game is left alone", async (t) => {
  const r = await rig(t);
  for (const g of [null, {}, { app: {} }, { app: { game: { mode: "daily" }, state: { phase: "dead" }, lastEntry: {} } }, { app: { game: { mode: "daily", options: {}, knobs: {}, scenarios: [] }, scenario: {}, state: { phase: "dead" }, lastEntry: {} } }, { app: { game: {}, state: { phase: "presnap" } } }]) {
    const ahead = createVoiceAhead({ voices: r.voices, audio: r.a, hosted: r.a.hosted, game: () => g });
    ahead.prepare();
    ahead.tick(1);
    ahead.tick();
    assert.ok(!(nextSlot(g && g.app) >= 0));
  }
  assert.equal(nextAhead(daily(), daily().scenarios[1]).callOpts.tier, 1);
});
