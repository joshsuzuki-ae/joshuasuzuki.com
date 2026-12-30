// First Person's sound around the menus: line calls left behind on quitting
// or restarting, and sound turned off and on again within a play.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createFpSound } from "../qb/fp/js/audio/index.js";
import { createUiAudio } from "../qb/fp/js/audio/ui.js";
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
    // Packs of recorded sounds, where the build has them.
    if (bank && /\/fp\/audio\/[^/]+\/[^/]+$/.test(String(url))) {
      const body = fs.readFileSync(new URL(url));
      if (file.endsWith(".json")) return { ok: true, json: async () => JSON.parse(body) };
      return { ok: true, arrayBuffer: async () => ({ tag: file, byteLength: 10 }) };
    }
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

async function hosted(t, { bank = false } = {}) {
  serve(t, { bank });
  const ctx = fakeContext();
  const ui = createUiAudio({ store: null, target: null });
  const sound = createFpSound({ context: ctx, ui });
  const app = { game: { mode: "daily", road: false }, state: handPlay(), frames: [], pocket: { mode: "set", slow: false, scale: 1 }, paused: false, loopReplay: null, replay: null };
  const flow = { loopTape: null };
  const events = createGameEvents();
  const wired = wireSound(events, sound.audio, sound.wiring);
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

  let mocked = false;
  const frame = () => {
    if (mocked) t.mock.timers.tick(1000 / 60);
    sound.tick();
  };
  const mute = (off) => {
    if (!mocked) t.mock.timers.enable({ apis: ["setInterval"] });
    mocked = true;
    sound.audio.setEnabled(!off);
  };
  t.after(() => sound.stage.director.reset());
  const go = (sec) => {
    for (let i = 0; i < Math.round(sec * 60); i++) {
      app.state.t += 1 / 60;
      app.frames.push(0);
      ctx.currentTime += 1 / 60;
      frame();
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
      frame();
    }
  };
  return { sound, a: sound.audio, app, events, wired, mute, heard, replayed, down, go, snap, pass, caught, finish, loop, run };
}

test("line calls still queued stay behind when the down is left", async (t) => {
  const { a, app, events, wired, down } = await hosted(t);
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
    wired.quiet();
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
  wired.quiet();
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

test("quitting and starting another game drop the queued line calls", () => {
  const src = fs.readFileSync(new URL("../qb/fp/js/main.js", import.meta.url), "utf8");
  const wired = /const (\w+) = wireSound\(events, audio/.exec(src);
  assert.ok(wired, "main.js keeps what wireSound returns");
  for (const name of ["quitGame", "newGame", "startSituationGame"]) {
    const body = new RegExp(`function ${name}\\([^]*?\\n}\\n`).exec(src);
    assert.ok(body && body[0].includes(`${wired[1]}.quiet()`), name);
  }
});

test("sound turned off and on within a play leaves its replay sounding", async (t) => {
  const { app, sound, heard, replayed, mute, go, snap, pass, caught, finish, loop, run } = await hosted(t, { bank: true });
  snap();
  go(0.8);
  const before = heard(/^(sfx|crowd)\./);
  assert.ok(before.includes("sfx.snap"), before.join());

  mute(true);
  pass();
  go(0.8);
  caught();
  go(0.1);
  assert.deepEqual(heard(/^(sfx|crowd)\./), before, "nothing while off");
  mute(false);
  go(0.2);
  assert.ok(!heard(/^sfx\./).slice(before.length).some((c) => /throw|catch/.test(c)), "what passed while off stays unheard");
  assert.equal(sound.stage.director.owned, app.state);
  const at = (n) => sound.stage.director.cues.find((c) => c.name === n).t;
  assert.ok(Math.abs(at("throw") - 0.9) < 0.1 && Math.abs(at("catch") - 1.62) < 0.1, "kept at their moments");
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
  mute(true);
  run(0.5, 1.4);
  assert.equal(replayed().length, n);
  mute(false);
  run(1.4, 2.2);
  assert.deepEqual(replayed().slice(n).filter((c) => /throw|catch/.test(c)), ["replay.catch"]);
});

test("a play that ends with sound off is not heard late, and its replay sounds", async (t) => {
  const { heard, replayed, mute, go, snap, pass, caught, finish, loop, run } = await hosted(t, { bank: true });
  snap();
  go(0.8);
  mute(true);
  const before = heard(/^(sfx|crowd)\./);
  pass();
  go(0.8);
  caught();
  go(0.3);
  finish();
  loop();
  run(0, 0.6);
  mute(false);
  run(0.6, 0.7);
  assert.deepEqual(heard(/^(sfx|crowd)\./), before);
  run(0, 2.2);
  assert.ok(replayed().includes("replay.snap") && replayed().includes("replay.catch"), replayed().join());
});
