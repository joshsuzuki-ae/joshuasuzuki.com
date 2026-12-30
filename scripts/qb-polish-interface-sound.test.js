// First Person's sound around the interface: calls left behind on quitting,
// the paused teach tape, drawer cues after a slow frame, and sound turned off
// and on again within a play.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createFpSound } from "../qb/fp/js/audio/index.js";
import { createUiAudio } from "../qb/fp/js/audio/ui.js";
import { createTapeControl } from "../qb/fp/js/hud/result-tape.js";
import { createGameEvents, EV } from "../qb/js/app/game-events.js";
import { wireSound } from "../qb/js/app/sound-wiring.js";

const read = (f) => JSON.parse(fs.readFileSync(new URL(`../qb/${f}`, import.meta.url), "utf8"));
const manifest = read("audio/manifest.json");
const bankIndex = read("fp/audio/bank.json");
const tick = () => new Promise((r) => setTimeout(r, 5));

function fakeContext() {
  const param = (value = 0) => ({
    value,
    cancelScheduledValues() {},
    setValueAtTime(v) { this.value = v; },
    setTargetAtTime(v) { this.value = v; },
    linearRampToValueAtTime(v) { this.value = v; },
    exponentialRampToValueAtTime(v) { this.value = v; },
  });
  const node = (extra = {}) => ({ to: [], connect(d) { this.to.push(d); return d; }, disconnect() { this.to = []; }, ...extra });
  const buffer = (ch, len, sampleRate, tag) => {
    const data = Array.from({ length: ch }, () => new Float32Array(len));
    return { numberOfChannels: ch, length: len, sampleRate, duration: len / sampleRate, tag, getChannelData: (i) => data[i] };
  };
  const sources = [];
  const ctx = {
    currentTime: 1,
    sampleRate: 8000,
    state: "running",
    destination: node(),
    sources,
    createGain: () => node({ gain: param(1) }),
    createBiquadFilter: () => node({ frequency: param(350), Q: param(1), gain: param(0) }),
    createStereoPanner: () => node({ pan: param(0) }),
    createWaveShaper: () => node(),
    createConvolver: () => node(),
    createDynamicsCompressor: () => node({ threshold: param(), knee: param(), ratio: param(), attack: param(), release: param() }),
    createOscillator: () => node({ frequency: param(), start() {}, stop() {} }),
    createBuffer: (ch, len, sr) => buffer(ch, len, sr),
    createBufferSource: () =>
      node({
        playbackRate: param(1),
        start(when = 0, offset = 0, dur) { Object.assign(this, { when, offset, dur }); sources.push(this); },
        stop(when = 0) { this.stopped = when; },
      }),
    decodeAudioData: async (ab) => buffer(1, 800, 1000, ab.tag),
    suspend: async () => { ctx.state = "suspended"; },
    resume: async () => { ctx.state = "running"; },
  };
  return ctx;
}

function serve(t, { bank = false } = {}) {
  const prev = { fetch: globalThis.fetch, window: globalThis.window, warn: console.warn };
  globalThis.window = {};
  console.warn = () => {};
  globalThis.fetch = async (url) => {
    const file = String(url).split("/").pop();
    if (file === "manifest.json") return { ok: true, json: async () => manifest };
    if (bank && file === "bank.json") return { ok: true, json: async () => bankIndex };
    if (bank && (file === "field.mp3" || file === "stadium.mp3")) return { ok: true, arrayBuffer: async () => ({ tag: file, byteLength: 10 }) };
    const tag = Object.keys(manifest.sprites).find((n) => manifest.sprites[n].url === file);
    if (!tag) return { ok: false, status: 404 };
    return { ok: true, arrayBuffer: async () => ({ tag }) };
  };
  t.after(async () => {
    await tick();
    globalThis.fetch = prev.fetch;
    globalThis.window = prev.window;
    console.warn = prev.warn;
  });
}

// A play by hand: the quarterback in the gun, a receiver and a defender.
function handPlay() {
  const man = (id, side, x, y) => ({ id, side, x, y, vx: 0, vy: 0, down: 0 });
  const qb = man("qb", "O", 26, 25);
  const wr = man("wr", "O", 40, 30);
  const cb = man("cb", "D", 40, 36);
  return { phase: "presnap", t: 0, los: 30, ballX: 26, down: 1, togo: 10, qb, offense: [qb, wr], defense: [cb], byId: { qb, wr, cb }, events: [], ball: { x: 26, y: 25 }, rushers: [], formDef: { qb: "gun" }, result: null };
}

async function hosted(t, { bank = false, now } = {}) {
  serve(t, { bank });
  const ctx = fakeContext();
  const ui = createUiAudio({ store: null, target: null, now });
  const sound = createFpSound({ context: ctx, ui });
  const app = { game: { mode: "daily", road: false }, state: handPlay(), frames: [], pocket: { mode: "set", slow: false, scale: 1 }, paused: false, loopReplay: null, replay: null, menu: null, drawer: null };
  // The teach tape as the shared flow reports it, with no `paused`.
  const flow = {
    loopTape: null,
    tick() {},
    get tape() {
      const rp = app.replay;
      return rp && { t: (rp.i + 1) / 60, step: rp.i, fraction: 0, phase: "live", holding: !!rp.holdUntil };
    },
  };
  const events = createGameEvents();
  wireSound(events, sound.audio, sound.wiring);
  sound.attach({ app, view: { x: 26, y: 25, z: 1.9, yaw: Math.PI / 2, mode: "helmet" }, flow, events, covered: () => false, menuOpen: () => false, loadingScreen: () => false, lobArmed: () => false });
  t.after(() => sound.audio.stopPlayCall());
  await sound.audio.load();
  await sound.ready();
  await tick();
  const heard = (re) => sound.log.filter((e) => re.test(e.cue)).map((e) => e.cue);
  const replayed = () => sound.log.filter((e) => e.cue.startsWith("replay.") && e.take).map((e) => e.cue);
  const down = () => events.emit(EV.DOWN_START, { down: 1, togo: 10, los: 30, offenseHome: true, noise: 0.4 });
  down();
  await tick();
  sound.tick();

  const go = (sec) => {
    for (let i = 0; i < Math.round(sec * 60); i++) {
      app.state.t += 1 / 60;
      app.frames.push(0);
      ctx.currentTime += 1 / 60;
      sound.tick();
    }
  };
  const snap = () => {
    app.state.phase = "live";
    app.state.events.push({ kind: "snap", t: 0 });
    app.frames.push(0);
    events.emit(EV.SNAP, {});
    sound.tick();
  };
  const pass = () => {
    const s = app.state;
    s.phase = "air";
    s.throwInfo = { targetId: "wr", type: "bullet" };
    s.ball = { x: 26, y: 25, z: 1.5, T: 0.8, releaseT: s.t, from: { x: 26, y: 25 }, target: { x: 40, y: 42 }, vz0: 4 };
    s.events.push({ kind: "throw", t: s.t });
    events.emit(EV.THROW, {});
  };
  const caught = () => {
    const s = app.state;
    Object.assign(s, { phase: "yac", carrier: "wr", yacStart: s.t, catchPoint: { x: 40, y: 42 } });
    Object.assign(s.byId.wr, { y: 42, vy: 6 });
    Object.assign(s.byId.cb, { y: 43, vy: -2 });
    s.events.push({ kind: "catch", t: s.t });
    events.emit(EV.CATCH, {});
  };
  const finish = () => {
    Object.assign(app.state, { phase: "dead", result: { kind: "complete", yards: 12, by: "cb" } });
    app.frames.push(0);
    events.emit(EV.RESULT, { kind: "complete", yards: 12 });
    sound.tick();
  };
  const loop = () => {
    app.loopReplay = { speed: 1, paused: false };
    flow.loopTape = { t: 0, duration: app.frames.length / 60 };
    sound.tick();
  };
  const run = (from, to) => {
    for (let i = Math.round(from * 60); i <= Math.round(to * 60); i++) {
      flow.loopTape.t = i / 60;
      sound.tick();
    }
  };
  return { ctx, ui, sound, a: sound.audio, app, flow, events, heard, replayed, down, go, snap, pass, caught, finish, loop, run };
}

test("line calls still queued stay behind when the down is left", async (t) => {
  const { a, app, events, down } = await hosted(t);
  const said = [];
  for (const k of ["mike", "slide", "leadIn"]) a.qb[k] = () => (said.push(k), 0.5);
  a.qb.breakHuddle = () => 0;
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const wait = (ms) => {
    for (let i = 0; i < ms; i += 50) t.mock.timers.tick(50);
  };
  const atLine = () => {
    said.length = 0;
    app.game = app.game || { mode: "daily" };
    app.state = handPlay();
    down();
    events.emit(EV.HUDDLE_BREAK, { count: 1 });
    events.emit(EV.AT_LINE, { mikeNum: 54, slide: "left" });
  };
  const quit = () => {
    a.setPaused(true);
    wait(2000);
    Object.assign(app, { game: null, state: null });
    a.setPaused(false);
    wait(5000);
  };

  atLine();
  wait(5000);
  assert.deepEqual(said, ["mike", "slide", "leadIn"], "a down that goes on hears them all");

  atLine();
  quit();
  assert.deepEqual(said, [], "quit at once");

  atLine();
  wait(800);
  quit();
  assert.deepEqual(said, ["mike"], "quit between two calls");

  atLine();
  wait(1600);
  quit();
  assert.deepEqual(said, ["mike", "slide"], "quit before the cadence");

  // A restart drops the down and may wait for the next one to be built.
  atLine();
  a.setPaused(true);
  app.state = null;
  a.setPaused(false);
  wait(5000);
  assert.deepEqual(said, [], "restart waiting on its first down");
  app.state = handPlay();
  down();
  events.emit(EV.AT_LINE, { mikeNum: 54, slide: "left" });
  wait(5000);
  assert.deepEqual(said, ["mike", "slide", "leadIn"], "the restarted down has its own calls");
  t.mock.timers.reset();
});

test("dragging the paused teach tape plays none of the play's sounds", async (t) => {
  const { sound, app, flow, replayed, go, snap, pass, caught, finish } = await hosted(t, { bank: true });
  snap();
  go(1);
  pass();
  go(0.8);
  caught();
  go(0.5);
  finish();
  const end = app.frames.length / 60;
  app.replay = { i: 0, speed: 0.5, beats: [], holdUntil: 0, tele: null };
  const tape = createTapeControl({ app, flow, now: () => 1000 });
  tape.attach();
  sound.tick();
  tape.pause();
  for (let at = 0.1; at <= end; at += 0.05) {
    tape.seek(at);
    sound.tick();
  }
  tape.seek(end);
  for (let i = 0; i < 60; i++) sound.stage.tick(0.02);
  assert.deepEqual(replayed(), []);

  tape.seek(0);
  sound.tick();
  tape.toggle();
  for (let i = 0; i < app.frames.length; i++) {
    app.replay.i = i;
    sound.tick();
  }
  assert.ok(replayed().includes("replay.snap") && replayed().includes("replay.catch"), replayed().join());
});

test("a drawer that cues itself is heard once, however late the next frame", async (t) => {
  let clock = 1000;
  const { ui, sound, app, heard } = await hosted(t, { now: () => clock });
  const cues = () => heard(/^ui\./);
  const frame = async (ms = 200) => {
    clock += ms;
    sound.tick();
    await tick();
  };

  for (const ms of [16, 150, 600]) {
    sound.log.length = 0;
    clock += 1000;
    ui.api.cue("open");
    app.menu = {};
    await frame(ms);
    ui.api.cue("close");
    app.menu = null;
    await frame(ms);
    assert.deepEqual(cues(), ["ui.open", "ui.close"], `frame ${ms} ms later`);
  }

  // Cued after the frame that saw it, in the same event.
  sound.log.length = 0;
  clock += 1000;
  app.drawer = "adjust";
  sound.tick();
  ui.api.cue("open");
  await frame();
  app.drawer = null;
  ui.api.cue("close");
  await frame();
  assert.deepEqual(cues(), ["ui.open", "ui.close"]);

  // Drawers and menus with no cue of their own keep the guessed one.
  sound.log.length = 0;
  clock += 1000;
  app.drawer = "adjust";
  await frame();
  app.drawer = null;
  await frame();
  app.menu = {};
  await frame(16);
  clock += 500;
  app.menu = null;
  await frame(16);
  assert.deepEqual(cues(), ["ui.open", "ui.close", "ui.open", "ui.close"]);

  // Some other cue in the same slow frame doesn't stand in for it.
  sound.log.length = 0;
  clock += 1000;
  ui.api.cue("move");
  app.drawer = "adjust";
  await frame();
  assert.deepEqual(cues(), ["ui.move", "ui.open"]);
});

test("sound turned off and on within a play leaves its replay sounding", async (t) => {
  const { a, app, sound, heard, replayed, go, snap, pass, caught, finish, loop, run } = await hosted(t, { bank: true });
  snap();
  go(0.8);
  const before = heard(/^(sfx|crowd)\./);
  assert.ok(before.includes("sfx.snap"), before.join());

  a.setEnabled(false);
  pass();
  go(0.8);
  caught();
  go(0.1);
  assert.deepEqual(heard(/^(sfx|crowd)\./), before, "nothing while off");
  a.setEnabled(true);
  go(0.2);
  assert.ok(!heard(/^sfx\./).slice(before.length).some((c) => /throw|catch/.test(c)), "what passed while off stays unheard");
  assert.equal(sound.stage.director.owned, app.state);
  finish();
  for (let i = 0; i < 40; i++) sound.stage.tick(0.05);
  assert.equal(heard(/^sfx\.whistle/).length, 1, heard(/^sfx\./).join());

  loop();
  run(0, 2.2);
  const all = replayed();
  for (const c of ["replay.snap", "replay.throw", "replay.catch"]) assert.ok(all.includes(c), all.join());

  // And within the replay itself.
  run(0, 0.5);
  const n = replayed().length;
  a.setEnabled(false);
  run(0.5, 1.4);
  assert.equal(replayed().length, n);
  a.setEnabled(true);
  run(1.4, 2.2);
  assert.deepEqual(replayed().slice(n).filter((c) => /throw|catch/.test(c)), ["replay.catch"]);
});

test("a play snapped with sound off has its replay once sound is on", async (t) => {
  const { a, heard, replayed, go, snap, pass, caught, finish, loop, run } = await hosted(t, { bank: true });
  a.setEnabled(false);
  snap();
  go(1);
  pass();
  go(0.8);
  caught();
  go(0.3);
  finish();
  loop();
  run(0, 0.5);
  assert.deepEqual([...heard(/^(sfx|crowd)\./), ...replayed()], []);
  a.setEnabled(true);
  run(0, 2.2);
  assert.ok(replayed().includes("replay.snap") && replayed().includes("replay.catch"), replayed().join());
});
