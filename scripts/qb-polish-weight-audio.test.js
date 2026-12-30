// First Person's lighter sound: loops read a few seconds at a time, a bank
// and a voice cache that hold less decoded, and a context that sleeps when idle.
import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { CALL, KINDS, bankIndex, fakeBank, fakeContext, handPlay, manifest, seeded, serve, tick } from "./qb-audio/fp/test-kit.mjs";
import { createLoopStream, createTempo, PIECE, AHEAD } from "../qb/fp/js/audio/loop-stream.js";
import { createLightBank, KEEP, WARM } from "../qb/fp/js/audio/light-bank.js";
import { createRest, MENU_FADE, MENU_IDLE, PAUSE_FADE } from "../qb/fp/js/audio/idle-rest.js";
import { ALWAYS_LIGHT, VOICE_SECONDS, VOICE_SPARE, stageOf, stagedLines } from "../qb/fp/js/audio/voice-stages.js";
import { withLightSfx } from "../qb/fp/js/audio/light-sfx.js";
import { createBank, groupOf } from "../qb/fp/js/audio/bank.js";
import { createBed } from "../qb/fp/js/audio/crowd-bed.js";
import { createCrowd, likelyReactions } from "../qb/fp/js/audio/crowd.js";
import { createField } from "../qb/fp/js/audio/field.js";
import { createMixer } from "../qb/fp/js/audio/mixer.js";
import { createVoiceCache } from "../qb/fp/js/audio/voice-cache.js";
import { createVoiceAhead } from "../qb/fp/js/audio/voice-ahead.js";
import { createUiAudio } from "../qb/fp/js/audio/ui.js";
import { createFpSound, LEAN_LATENCY } from "../qb/fp/js/audio/index.js";
import { createGameEvents, EV } from "../qb/js/app/game-events.js";
import { createWeight } from "../qb/js/gameday/weight.js";

const flush = async () => {
  for (let i = 0; i < 12; i++) await null;
};
const near = (a, b, eps, what) => assert.ok(Math.abs(a - b) <= eps, `${what}: ${a} != ${b}`);

// Sprites whose sound says where in the sprite it is.
const SR = 1000;
const mark = (i) => 0.2 + ((i * 7919) % 1000) / 2000;
function sprites(ctx) {
  const cut = [];
  const open = async (ab) => ({
    bytes: 100,
    async clip(c) {
      cut.push(c);
      const from = Math.round(c.s * SR);
      const buf = ctx.createBuffer(1, Math.ceil(c.d * SR) + 40, SR);
      buf.tag = ab.tag;
      const d = buf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = mark(from - 20 + i);
      return { buf, s: 0.02 };
    },
  });
  return { open, cut };
}
async function lightBank(t, { only = ["field", "stadium"], ...opts } = {}) {
  serve(t, new Set(), { bank: true });
  const ctx = fakeContext();
  const { open, cut } = sprites(ctx);
  const light = createLightBank({ open, ...opts });
  const engine = { decode: async () => ctx.createBuffer(1, 100, SR), markerShift: () => 0, make: (ch, n, sr) => ctx.createBuffer(ch, n, sr) };
  const bank = createBank(engine, { dice: seeded(), open, lazy: (n) => n === "stadium", resident: () => false, keep: KEEP, light });
  for (const name of only) assert.ok(await bank.load(name));
  t.after(() => light.rest(true));
  return { ctx, light, bank, cut };
}
const heldIn = (bank, sprite) => [...new Set(Object.keys(bankIndex.clips).map(groupOf))].flatMap((g) => bank.takes(g)).filter((c) => c.sprite === sprite && c.buf);
const seconds = (list) => list.reduce((n, c) => n + c.d, 0);

// ------------------------------------------------------------ loops

test("a streamed loop sounds as the whole loop does, across its end", async () => {
  const ctx = fakeContext();
  const length = 7.3;
  const whole = Float32Array.from({ length: Math.round(length * SR) }, (_, i) => mark(i));
  const read = async (from, d) => {
    assert.ok(from >= 0 && from + d <= length + 1e-6, "reads stay inside the loop");
    const buf = ctx.createBuffer(1, Math.ceil(d * SR), SR);
    const a = Math.round(from * SR);
    buf.getChannelData(0).set(whole.subarray(a, a + buf.length));
    return { buf, s: 0 };
  };
  const offset = 2 - ctx.currentTime;
  const s = createLoopStream(ctx, ctx.destination, { read, length, offset });
  await s.start();
  const t0 = ctx.currentTime;
  let most = 0;
  while (ctx.currentTime < t0 + 20) {
    ctx.currentTime += 0.4;
    await s.pump();
    most = Math.max(most, s.memory());
  }
  assert.ok(most <= 2 * (PIECE + 0.1) * SR * 4, `two pieces at most, held ${most}`);
  assert.ok(ctx.sources.at(-1).when + PIECE >= ctx.currentTime + AHEAD - 1e-6, "scheduled ahead");
  const out = new Float32Array(20 * SR);
  for (const v of ctx.sources) {
    const d = v.buffer.getChannelData(0);
    const at = Math.round((v.when - t0) * SR);
    for (let i = 0; i < d.length && at + i < out.length; i++) out[at + i] += d[i];
  }
  for (let i = 50; i < out.length; i++) near(out[i], whole[(2 * SR + i) % whole.length], 1e-4, `sample ${i}`);
  s.stop();
  assert.equal(s.memory(), 0);
  assert.ok(ctx.sources.every((v) => !v.to.length), "stopped pieces are let go");
});

test("a loop that fell behind picks up again, and one that can't be read gives up", async () => {
  const ctx = fakeContext();
  let ok = true;
  let failed = 0;
  const read = async (from, d) => {
    if (!ok) throw new Error("no");
    return { buf: ctx.createBuffer(1, Math.ceil(d * SR), SR), s: 0 };
  };
  const s = createLoopStream(ctx, ctx.destination, { read, length: 20, onFail: () => failed++ });
  await s.start();
  ctx.currentTime += 10;
  await s.pump();
  assert.equal(ctx.sources.at(-1).when, ctx.currentTime);
  ok = false;
  ctx.currentTime += 2;
  for (let i = 0; i < 3; i++) await s.pump();
  assert.equal(failed, 1);
  assert.equal(s.on, false);
});

test("the shared tempo follows a glide both ways", () => {
  const tempo = createTempo(1, 0.1);
  tempo.set(0.8, 2);
  near(tempo.at(2), 2, 1e-9, "at the change");
  near(tempo.at(5), 2 + 3 * 0.8 + 0.2 * 0.1, 1e-6, "after it");
  for (const t of [1, 2, 2.05, 2.3, 6]) near(tempo.when(tempo.at(t)), t, 1e-5, `when(${t})`);
  assert.equal(tempo.set(0.8, 3), false);
});

// ------------------------------------------------------------ the bank

test("the light bank holds a fraction of the field and deals every take in turn", async (t) => {
  const { bank, light } = await lightBank(t);
  const all = Object.values(bankIndex.clips).filter((c) => c.sprite === "field");
  assert.ok(seconds(heldIn(bank, "field")) < seconds(all) / 2, `${seconds(heldIn(bank, "field"))} of ${seconds(all)}`);
  assert.ok(bank.takes("step").every((c) => c.buf));
  assert.ok(bank.takes("stepWet").every((c) => !c.buf));
  for (const g of ["hit", "catch", "bounce", "whistle", "sack"]) {
    const n = bank.takes(g).length;
    const seen = [];
    for (let i = 0; i < n * 2; i++) {
      const c = bank.pick(g);
      assert.ok(c.buf, `${c.id} was decoded ahead`);
      seen.push(c.id);
      light.down();
      await bank.idle();
    }
    assert.equal(new Set(seen.slice(0, n)).size, n, `${g} goes round`);
    assert.ok(seen.every((id, i) => !i || id !== seen[i - 1]), `${g} never repeats`);
  }
  light.steps("stepWet");
  await bank.idle();
  assert.ok(bank.takes("stepWet").every((c) => c.buf) && bank.takes("step").every((c) => !c.buf));
});

test("takes a play used stay for its replay and go on the next down", async (t) => {
  const { bank, light } = await lightBank(t);
  const before = seconds(heldIn(bank, "field"));
  const used = ["hit", "hit", "hit", "throw", "sack", "whistleLong"].map((g) => bank.pick(g));
  for (const c of used) await bank.cut(c);
  await bank.idle();
  assert.ok(used.every((c) => c.buf));
  for (let i = 0; i < 30; i++) await bank.cut(bank.pick(["whistleLong", "breath", "clash", "scuffle"][i % 4]));
  await bank.idle();
  assert.ok(seconds(heldIn(bank, "field")) < before + 8, "what a long play keeps is capped");
  light.down();
  await bank.idle();
  assert.ok(seconds(heldIn(bank, "field")) < before + 1.5);
});

test("a long play keeps its main takes, and a replay's missing take is fetched or stood in for", async (t) => {
  const { ctx, bank, light } = await lightBank(t, { only: ["field"] });
  const field = createField(createMixer(ctx), bank, { dice: seeded(), light });
  const main = ["snap", "clash", "throw"].map((g) => field.play(g).clip);
  const lesser = [];
  for (let i = 0; i < 30; i++) {
    const c = bank.pick(["scuffle", "slide", "bodyfall", "lob", "hitHeavy", "sack", "hit"][i % 7]);
    await bank.cut(c);
    lesser.push(c);
    await bank.idle();
  }
  assert.ok(main.every((c) => c.buf), "main takes outlast background ones");
  const gone = lesser.find((c) => !c.buf);
  assert.ok(gone);
  const n = ctx.sources.length;
  const got = field.play(gone.group, { clip: gone, again: true });
  assert.equal(ctx.sources.length, n + 1, "sounded at once");
  assert.equal(got.clip.group, gone.group);
  light.soon(gone);
  await bank.idle();
  assert.ok(gone.buf, "fetched ahead");
  assert.equal(field.play(gone.group, { clip: gone, again: true }).clip, gone);
});

test("at the menu only the clap and the preview wait decoded", async (t) => {
  const { bank, light } = await lightBank(t, { active: false });
  assert.deepEqual(heldIn(bank, "field").map((c) => c.group).sort(), ["catch", "clap"]);
  bank.warm(likelyReactions({ offenseHome: true }));
  await bank.idle();
  assert.equal(heldIn(bank, "stadium").length, 0);
  await light.setActive(true);
  assert.ok(heldIn(bank, "field").length > 20);
  bank.warm(likelyReactions({ offenseHome: true }));
  await bank.idle();
  assert.equal(heldIn(bank, "stadium").length, WARM);
  await light.setActive(false);
  assert.equal(heldIn(bank, "stadium").length, 0);
  assert.equal(heldIn(bank, "field").length, 2);
});

test("a sound whose take isn't decoded yet still plays, unless it was hushed", async (t) => {
  const { ctx, bank, light } = await lightBank(t);
  const field = createField(createMixer(ctx), bank, { dice: seeded(), light });
  field.play("throw");
  const n = ctx.sources.length;
  const late = field.play("throw", { delay: 0.5 });
  assert.ok(late && late.len > 0);
  assert.equal(ctx.sources.length, n);
  await bank.idle();
  await flush();
  assert.equal(ctx.sources.length, n + 1);
  near(ctx.sources[n].when, late.at, 0.15, "on time");
  field.stop(late.voice);
  assert.ok(ctx.sources[n].stopped > 0);

  field.play("sack");
  field.play("sack");
  field.hush();
  await bank.idle();
  await flush();
  assert.equal(ctx.sources.length, n + 2);
});

test("beds are streamed, and a bed that fades out stops", async (t) => {
  const { ctx, bank, light } = await lightBank(t);
  assert.equal(heldIn(bank, "stadium").length, 0, "no loop is decoded whole");
  const bed = createBed(ctx, ctx.destination, bank, { dice: seeded(), light });
  assert.ok(bed.start({ x: 26, y: 20, z: 1.9, yaw: 1.5, inside: true }));
  bed.apply({ energy: 1, murmur: 0.6, seconds: 0.3 });
  await bank.idle();
  const loud = light.memory();
  assert.ok(loud > 0);
  bed.apply({ energy: 0, murmur: 0.6, seconds: 0.3 });
  await bank.idle();
  assert.ok(light.memory() >= loud, "still sounding while it fades");
  ctx.currentTime += 2;
  light.feed();
  await bank.idle();
  assert.ok(light.memory() > 0 && light.memory() < loud);
  bed.setRate(0.8);
  light.rest(true);
});

test("reactions pair the same takes the full cache would", async (t) => {
  const { ctx, bank, light } = await lightBank(t, { only: ["stadium"] });
  const full = fakeBank({ keep: 45 }).bank;
  await full.load("stadium");
  const ctx2 = fakeContext();
  const sit = { offenseHome: true, down: 1, togo: 10, phase: "line" };
  const a = createCrowd(ctx2, ctx2.destination, full, { dice: seeded() });
  const b = createCrowd(ctx, ctx.destination, bank, { dice: seeded(), light });
  for (const c of [a, b]) {
    c.setSituation(sit);
    c.start();
    c.prepare();
  }
  await full.idle();
  await bank.idle();
  const shots = (x, from) => x.sources.slice(from).filter((v) => v.dur).map((v) => [v.dur, +(v.when - x.currentTime).toFixed(4)]).sort();
  for (const kind of [...KINDS, ...KINDS]) {
    ctx.currentTime += 10;
    ctx2.currentTime += 10;
    const [na, nb] = [ctx2.sources.length, ctx.sources.length];
    assert.equal(b.react(kind), a.react(kind));
    await full.idle();
    await bank.idle();
    await flush();
    assert.deepEqual(shots(ctx, nb), shots(ctx2, na), kind);
    assert.ok(seconds(heldIn(bank, "stadium")) <= KEEP + 0.01 || heldIn(bank, "stadium").length === 1);
  }
});

// ------------------------------------------------------------ voices

function voicesOf(opts) {
  const open = async () => ({ bytes: 100, lag: 0, clip: async (c) => ({ buf: { numberOfChannels: 1, length: Math.round(c.d * 1000), sampleRate: 1000 }, s: 0.02 }) });
  return createVoiceCache({ open, ...opts });
}
const lightVoices = () => voicesOf({ seconds: VOICE_SECONDS, always: ALWAYS_LIGHT, spare: VOICE_SPARE });

test("speech is prepared for the part of the down that is coming", async (t) => {
  serve(t);
  const voices = lightVoices();
  const sound = createFpSound({ context: fakeContext(), ui: createUiAudio({ store: null, target: null }), voices });
  const a = sound.audio;
  t.after(() => a.stopPlayCall());
  await a.load();
  await tick();
  const s = { phase: "presnap", snapCount: 2, book: { id: "mcvay" }, audibles: ["mesh"], down: 1, togo: 10, los: 30, defense: [{ role: "MIKE", num: 54, pos: "LB" }, { role: "WILL", num: 3, pos: "LB" }] };
  const app = { game: {}, state: s, flow: { stage: "call", plan: { huddle: true }, script: { lines: [{ kind: "formation", text: "Gun Trips Right" }] } } };
  const how = { takes: a.hosted.takes, cost: voices.cost, has: a.hasClip };
  const huddle = stagedLines(app, how);
  assert.ok(huddle.includes("c.down.1") && huddle.includes("q.break.two") && huddle.includes("q.mike.54"));
  assert.ok(!huddle.includes("q.code.reno"));

  const ahead = createVoiceAhead({ voices, audio: a, hosted: a.hosted, game: () => ({ app }), staged: true });
  ahead.prepare();
  await voices.idle();
  assert.ok(voices.get("c.down.1"));
  app.flow.stage = "break";
  assert.equal(stageOf(app), "line");
  const line = stagedLines(app, how);
  assert.ok(line.includes("q.code.reno") && line.some((id) => id.startsWith("q.slide")) && !line.includes("c.down.1"));
  assert.ok(voices.cost(line) <= 20);
  ahead.tick(1);
  await voices.idle();
  assert.ok(voices.get("q.code.reno"));
  assert.equal(typeof a.qb.code("reno"), "number");
  s.phase = "live";
  ahead.tick(1);
  assert.ok(voices.memory().decoded / 4000 <= 4 + VOICE_SPARE, "little is held after the snap");
  assert.ok(voices.get("q.hut") && voices.get("q.spike"));
});

test("only the shared effects First Person plays stay decoded", async (t) => {
  serve(t);
  const inner = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const r = await inner(url);
    return String(url).endsWith(manifest.sprites.sfx.url) ? { ok: true, arrayBuffer: async () => new ArrayBuffer(64) } : r;
  };
  const ctx = fakeContext();
  const end = Math.max(...Object.values(manifest.clips).filter((c) => c.sprite === "sfx").map((c) => c.s + c.d));
  let decodes = 0;
  ctx.decodeAudioData = async (ab) => (ab instanceof ArrayBuffer ? (decodes++, ctx.createBuffer(1, Math.ceil((end + 1) * SR), SR)) : { ...ctx.createBuffer(1, 800, SR), tag: ab.tag });
  const voices = withLightSfx(lightVoices());
  const sound = createFpSound({ context: ctx, ui: createUiAudio({ store: null, target: null }), voices, light: true });
  const a = sound.audio;
  t.after(() => a.stopPlayCall());
  await a.load();
  await sound.ready();
  await tick();
  assert.ok(a.hosted.has("sfx"));
  assert.ok(a.hosted.clip("radio.open") && a.hosted.clip("sfx.teamclap"));
  // (The field failed to load here, so its stand-ins were decoded.)
  assert.ok(a.hosted.clip("sfx.snap"));
  assert.equal(decodes, 2);
  a.playCall(CALL, { down: 1, togo: 10 });
  await sound.idle();
  await tick();
  assert.ok(ctx.sources.some((v) => v.loop && v.loopEnd - v.loopStart < 60 && v.buffer.length < 10 * SR), "the radio's hiss loops its own piece");
});

test("a shared effect not decoded is decoded when asked for", async (t) => {
  serve(t, new Set(), { bank: true });
  const inner = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const r = await inner(url);
    return String(url).endsWith(manifest.sprites.sfx.url) ? { ok: true, arrayBuffer: async () => new ArrayBuffer(64) } : r;
  };
  const ctx = fakeContext();
  const end = Math.max(...Object.values(manifest.clips).filter((c) => c.sprite === "sfx").map((c) => c.s + c.d));
  ctx.decodeAudioData = async (ab) => (ab instanceof ArrayBuffer ? ctx.createBuffer(1, Math.ceil((end + 1) * SR), SR) : { ...ctx.createBuffer(1, 800, SR), tag: ab.tag });
  const voices = withLightSfx(lightVoices());
  const sound = createFpSound({ context: ctx, ui: createUiAudio({ store: null, target: null }), voices, light: true, bank: { open: sprites(ctx).open, packs: [] } });
  const a = sound.audio;
  await a.load();
  await sound.ready();
  assert.ok(!a.hosted.clip("sfx.snap"));
  const got = await voices.want(["sfx.snap"]);
  assert.ok(got.get("sfx.snap").buf);
  assert.ok(a.hosted.clip("sfx.whistle"));
  sound.stage.light.rest(true);
});

// ------------------------------------------------------------ resting

function resting(t, { lean = true, silent = false } = {}) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const ctx = fakeContext();
  const st = { lean, silent, busy: false, ms: 0, calm: [], told: [] };
  const mixer = { cueEnds: 0, calm: (on, s) => st.calm.push([on, s]) };
  const rest = createRest({ ctx, mixer, lean: () => st.lean, silent: () => st.silent, busy: () => st.busy, onRest: (on) => st.told.push(on), now: () => st.ms });
  const pass = async (sec) => {
    for (let i = 0; i < Math.round(sec * 10); i++) {
      st.ms += 100;
      if (ctx.state === "running") ctx.currentTime += 0.1;
      t.mock.timers.tick(100);
      await flush();
    }
  };
  return { ctx, st, mixer, rest, pass };
}

test("in pause the crowd fades and the context sleeps; a cue wakes it briefly", async (t) => {
  const { ctx, st, mixer, rest, pass } = resting(t);
  await pass(30);
  assert.equal(ctx.state, "running", "never in play");
  rest.scene("pause");
  assert.deepEqual(st.calm, [[false, PAUSE_FADE]]);
  assert.ok(PAUSE_FADE >= 1.5 && PAUSE_FADE <= 2);
  await pass(1.5);
  assert.equal(ctx.state, "running");
  await pass(1);
  assert.equal(ctx.state, "suspended");
  assert.ok(rest.asleep && rest.resting && !rest.waking);

  const up = rest.cue();
  assert.ok(rest.waking, "what is scheduled now will sound");
  mixer.cueEnds = ctx.currentTime + 1;
  await up;
  assert.equal(ctx.state, "running");
  await pass(1.2);
  assert.equal(ctx.state, "running", "awake while the cue sounds");
  await pass(1.5);
  assert.equal(ctx.state, "suspended");
  assert.equal(st.calm.length, 1, "the crowd stays out");

  rest.scene("play");
  await flush();
  assert.equal(ctx.state, "running");
  assert.equal(st.calm.at(-1)[0], true);
  assert.deepEqual(st.told, [true, false, true, false]);
});

test("an idle menu fades and sleeps, and a press brings it back", async (t) => {
  const { ctx, st, rest, pass } = resting(t);
  rest.scene("menu");
  await pass(MENU_IDLE - 1);
  rest.input(true);
  await pass(MENU_IDLE - 1);
  assert.equal(st.calm.length, 0, "moving the pointer postpones it");
  await pass(1.5 + MENU_FADE + 1);
  assert.deepEqual(st.calm, [[false, MENU_FADE]]);
  assert.equal(ctx.state, "suspended");
  rest.input(true);
  await flush();
  assert.equal(ctx.state, "suspended");
  rest.input();
  await flush();
  assert.equal(ctx.state, "running");
  assert.equal(st.calm.at(-1)[0], true);
  st.busy = true;
  await pass(MENU_IDLE + MENU_FADE + 3);
  assert.equal(ctx.state, "running", "not while something sounds");
  st.busy = false;
  await pass(1);
  assert.equal(ctx.state, "suspended");
  st.lean = false;
  rest.reweigh();
  await flush();
  assert.equal(ctx.state, "running");
  assert.equal(st.calm.at(-1)[0], true);
});

test("at full weight only true silence sleeps", async (t) => {
  const { ctx, st, rest, pass } = resting(t, { lean: false });
  rest.scene("pause");
  await pass(20);
  rest.scene("menu");
  await pass(30);
  assert.equal(ctx.state, "running");
  assert.equal(st.calm.length, 0);
  st.silent = true;
  await pass(4);
  assert.equal(ctx.state, "suspended");
  st.silent = false;
  rest.reweigh();
  await flush();
  assert.equal(ctx.state, "running");
  st.silent = true;
  await pass(4);
  assert.equal(ctx.state, "suspended");
  rest.reset();
  assert.equal(rest.resting, false);
});

test("the game's sound sleeps in pause and answers a cue at once", async (t) => {
  serve(t, new Set(), { bank: true });
  const ctx = fakeContext();
  const ui = createUiAudio({ store: null, target: null });
  const weight = createWeight(true);
  const sound = createFpSound({ context: ctx, ui, light: true, voices: lightVoices(), bank: { open: sprites(ctx).open, packs: [] } });
  const a = sound.audio;
  const env = { menu: true };
  const app = { game: null, state: null, frames: [], pocket: { mode: "set", slow: false, scale: 1 }, paused: false, loopReplay: null, replay: null };
  const events = createGameEvents();
  sound.attach({ app, view: {}, flow: {}, events, weight, covered: () => env.menu, menuOpen: () => env.menu, loadingScreen: () => false, lobArmed: () => false });
  await a.load();
  await sound.ready();
  await sound.idle();
  assert.equal(sound.stage.light.active, false, "nothing for a game is decoded at the menu");
  Object.assign(app, { game: { mode: "daily" }, state: handPlay() });
  env.menu = false;
  events.emit(EV.DOWN_START, { down: 1, togo: 10, los: 30, offenseHome: true });
  sound.tick();
  await sound.idle();
  assert.equal(sound.stage.light.active, true);

  mock.timers.enable({ apis: ["setTimeout"] });
  t.after(() => sound.stage.light.rest(true));
  const pass = async (sec) => {
    for (let i = 0; i < sec * 10; i++) {
      if (ctx.state === "running") ctx.currentTime += 0.1;
      mock.timers.tick(100);
      await flush();
    }
  };
  try {
    env.menu = app.paused = true;
    a.setPaused(true);
    await pass(3);
    assert.equal(ctx.state, "suspended");
    assert.equal(sound.mixer.amb.gain.value, 0);
    assert.equal(ui.api.status, "ready");
    a.unlock();
    await flush();
    assert.equal(ctx.state, "suspended", "a bare key in pause leaves it asleep");
    const n = ctx.sources.length;
    assert.ok(ui.api.cue("select"));
    assert.equal(ctx.sources.length, n + 1, "the cue is scheduled at once");
    await flush();
    assert.equal(ctx.state, "running");
    await pass(2);
    assert.equal(ctx.state, "suspended");
    env.menu = app.paused = false;
    a.setPaused(false);
    assert.ok(a.sfx("snap") > 0, "a sound asked for while waking plays");
    await flush();
    assert.equal(ctx.state, "running");
    assert.ok(sound.mixer.amb.gain.value > 0);
    assert.deepEqual(sound.log.map((e) => e.cue).filter((c) => c === "rest" || c === "wake"), ["rest", "wake", "rest", "wake"]);
  } finally {
    mock.timers.reset();
  }
});

test("the lighter default asks for a longer audio buffer", async (t) => {
  serve(t);
  const asked = [];
  globalThis.window = {
    requestIdleCallback() {},
    AudioContext: function (o) {
      asked.push(o.latencyHint);
      return fakeContext();
    },
  };
  for (const weight of [createWeight(true), createWeight(false), null]) createFpSound({ ui: createUiAudio({ store: null, target: null }), weight }).audio.unlock();
  assert.deepEqual(asked, [LEAN_LATENCY, "interactive", "interactive"]);
});
