// First Person's sound: interface cues, volume, the held first call, and the
// shared engine under a host.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CUES, cueGap, isCue, renderCue, SYNTH_RATE } from "../qb/fp/js/audio/synth.js";
import { CHANNELS, STORE_KEY, createUiAudio, gainOf } from "../qb/fp/js/audio/ui.js";
import { guessCue } from "../qb/fp/js/audio/menu-cues.js";
import { createCallGate } from "../qb/fp/js/audio/call-gate.js";
import { CEILING, SCENES, ceilingCurve, createMixer } from "../qb/fp/js/audio/mixer.js";
import { createFpSound, createSoundLog } from "../qb/fp/js/audio/index.js";
import { createGameAudio } from "../qb/js/audio/engine.js";
import { createGameEvents } from "../qb/js/app/game-events.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "qb/audio/manifest.json"), "utf8"));
const tick = () => new Promise((r) => setTimeout(r, 5));
const CALL = "12 Tight Right, Shift to Bunch, Y Orbit, 6-Jet Long Dig";

const memory = (init = {}) => {
  const m = new Map(Object.entries(init));
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) };
};

// Just enough Web Audio to run the graph.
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

function serve(t, failing = new Set()) {
  const prev = { fetch: globalThis.fetch, window: globalThis.window, warn: console.warn };
  const fetched = [];
  globalThis.window = {};
  console.warn = () => {};
  globalThis.fetch = async (url) => {
    const file = String(url).split("/").pop();
    fetched.push(file);
    if (failing.has(file)) return { ok: false, status: 503, json: async () => { throw new Error("503"); } };
    if (file === "manifest.json") return { ok: true, json: async () => manifest };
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
  return fetched;
}

test("every interface cue renders quietly and ends in silence", () => {
  for (const name of [...CUES, "end.good", "end.even", "end.bad", "slow.in", "slow.out", "replay.in"]) {
    const d = renderCue(name, isCue(name) ? SYNTH_RATE : 8000);
    assert.ok(d && d.length > 800, name);
    let peak = 0;
    for (const v of d) {
      assert.ok(Number.isFinite(v), name);
      peak = Math.max(peak, Math.abs(v));
    }
    assert.ok(peak > 0.02 && peak < (isCue(name) ? 0.16 : 0.42), `${name} peaks at ${peak}`);
    assert.equal(Math.abs(d[d.length - 1]), 0, name);
    assert.ok(Math.abs(d[0]) < 0.02, `${name} starts softly`);
  }
  assert.equal(renderCue("nope"), null);
  assert.equal(isCue("toString"), false);
  assert.equal(isCue("end.good"), false);
  for (const c of CUES) assert.ok(cueGap(c) > 0);
});

test("volumes clamp, persist and tell their listeners", () => {
  const store = memory();
  const { api, inner } = createUiAudio({ store, target: null });
  assert.deepEqual(CHANNELS.map((c) => c.id), ["master", "voice", "crowd", "effects", "ui"]);
  assert.equal(api.getVolume(), 1);
  assert.equal(api.cue("select"), false, "silent before the game attaches");
  const seen = [];
  const off = api.onChange((s) => seen.push(s));
  assert.equal(api.setVolume("crowd", 0.4), 0.4);
  assert.equal(api.setVolume("crowd", 7), 1);
  assert.equal(api.setVolume("voice", -1), 0);
  assert.equal(api.setVolume("voice", "x"), 0);
  assert.equal(api.setVolume("nope", 0.5), 0);
  assert.equal(seen.length, 3);
  off();
  let applied;
  inner.attach({ apply: (v) => (applied = { ...v }), enabled: () => true, status: () => "ready", play: () => true });
  assert.equal(applied.voice, 0);
  assert.equal(createUiAudio({ store, target: null }).api.getVolume("voice"), 0);
  api.resetVolumes();
  assert.equal(applied.voice, 1);
  assert.equal(seen.length, 3);
  assert.equal(createUiAudio({ store: memory({ [STORE_KEY]: "{" }), target: null }).api.getVolume(), 1);
  assert.equal(gainOf(0.5), 0.25);
});

test("cues are rate-limited and an explicit one replaces a guessed one", async () => {
  let now = 1000;
  const played = [];
  let on = true;
  const { api, inner } = createUiAudio({ store: null, target: null, now: () => now });
  inner.attach({ apply() {}, enabled: () => on, status: () => "ready", play: (n) => (played.push(n), true) });
  assert.equal(api.cue("move"), true);
  assert.equal(api.cue("move"), false);
  now += 100;
  inner.auto("select");
  api.cue("start");
  await tick();
  now += 100;
  inner.auto("open", 0.5);
  inner.auto("back", 2);
  inner.auto("move", 0);
  await tick();
  now += 500;
  on = false;
  assert.equal(api.cue("select"), false);
  on = true;
  api.setVolume("ui", 0);
  assert.equal(api.cue("select"), false);
  assert.deepEqual(played, ["move", "start", "back"]);
});

test("menu controls get a fitting cue", () => {
  assert.equal(guessCue({ tag: "BUTTON", cls: "tv-lead", text: "Play" }), "start");
  assert.equal(guessCue({ tag: "BUTTON", cls: "tv-done", text: "Done" }), "back");
  assert.equal(guessCue({ tag: "BUTTON", text: "Settings" }), "open");
  assert.equal(guessCue({ tag: "BUTTON", text: "Sound off" }), "toggleOn");
  assert.equal(guessCue({ tag: "INPUT", type: "radio", value: "off" }), "toggleOff");
  assert.equal(guessCue({ tag: "INPUT", type: "radio", value: "sky" }), "select");
  assert.equal(guessCue({ tag: "BUTTON", inTabs: true }), "tab");
  assert.equal(guessCue({ tag: "BUTTON", cls: "tv-row" }), "move");
  assert.equal(guessCue({ tag: "SUMMARY", open: true }), "close");
});

function fakeRadio() {
  const calls = [];
  return {
    calls,
    callDuration: () => 5,
    calling: () => false,
    stopCall: () => false,
    cutRadio: () => false,
    playCall(c) {
      calls.push(c);
      return { duration: 4, played: true, missing: [], ended: new Promise(() => {}), cut: () => true, stop: () => true };
    },
  };
}

test("the first call waits for the game and counts only game time", async () => {
  const raw = fakeRadio();
  let ready = false;
  const gate = createCallGate(raw, { ready: () => ready, possible: () => true, patience: 3 });
  const h = gate.playCall("one");
  assert.ok(h.pending && gate.calling);
  for (let i = 0; i < 100; i++) gate.tick(0); // behind the loading screen
  gate.tick(0.5);
  ready = true;
  gate.tick(0.25);
  assert.deepEqual(raw.calls, ["one"]);
  assert.equal(await h.duration, 4.75);
  assert.ok(h.played && !h.pending);

  ready = false;
  const late = gate.playCall("two");
  gate.tick(3.5);
  assert.equal(await late.ended, "skipped");
  assert.equal(await late.duration, 5);
  const cut = gate.playCall("three");
  assert.equal(gate.cutRadio(), true);
  assert.equal(await cut.ended, "cut");
  assert.deepEqual(raw.calls, ["one"]);
});

test("the ceiling never clips and is transparent below its knee", () => {
  const c = ceilingCurve();
  assert.ok(Math.max(...c) <= CEILING + 1e-6);
  for (let i = 1; i < c.length; i++) assert.ok(c[i] >= c[i - 1]);
  const i = Math.round(c.length * 0.6);
  assert.ok(Math.abs(c[i] - ((i / (c.length - 1)) * 2 - 1) * 2) < 1e-5);
});

test("the mixer applies volumes and scenes", () => {
  const m = createMixer(fakeContext());
  m.setVolumes({ master: 0.5, crowd: 0 });
  assert.equal(m.vol.master.gain.value, 0.25);
  assert.equal(m.vol.crowd.gain.value, 0);
  assert.equal(m.vol.voice.gain.value, 1);
  assert.equal(m.setScene("pause"), true);
  assert.equal(m.setScene("pause"), false);
  assert.equal(m.setScene("nowhere"), false);
  for (const s of Object.values(SCENES)) assert.ok(s.crowd[1] >= 500 && s.time > 0);
});

test("without a host the shared engine is as it was", async (t) => {
  serve(t);
  const ctx = fakeContext();
  globalThis.window.AudioContext = function () { return ctx; };
  const a = createGameAudio({ base: "x/" });
  assert.equal("hosted" in a, false);
  await a.load();
  a.setPaused(true);
  assert.equal(ctx.state, "suspended");
});

function hosted(t) {
  const ctx = fakeContext();
  const ui = createUiAudio({ store: null, target: null });
  const sound = createFpSound({ context: ctx, ui });
  const env = { covered: false, menu: false, end: false };
  const app = { game: { mode: "daily" }, state: { phase: "presnap" }, pocket: { mode: "set", slow: false }, paused: false, loopReplay: null };
  const flow = { loopTape: null };
  sound.attach({ app, view: {}, flow, events: createGameEvents(), covered: () => env.covered, menuOpen: () => env.menu, loadingScreen: () => false, lobArmed: () => false, atEnd: () => env.end, grade: () => 82 });
  t.after(() => sound.audio.stopPlayCall());
  return { ctx, ui, sound, a: sound.audio, env, app, flow };
}

test("a pause keeps the context running and picks the call up where it stopped", async (t) => {
  serve(t);
  const { ctx, ui, sound, a, env } = hosted(t);
  assert.equal(ui.api.status, "locked");
  env.covered = true;
  const h = a.playCall(CALL, { down: 1, togo: 10 });
  await a.load();
  assert.ok(h.pending, "held while the game is covered");
  env.covered = false;
  sound.tick();
  assert.ok(h.played && a.calling);
  const coach = () => ctx.sources.filter((s) => s.buffer.tag === "coach");
  const first = coach();
  assert.ok(first.length > 1);

  ctx.currentTime = first[0].when + 0.1;
  a.setPaused(true);
  assert.equal(ctx.state, "running");
  assert.equal(sound.mixer.scene, "pause");
  assert.ok(first.every((s) => s.stopped > ctx.currentTime), "voices fade before they stop");
  assert.equal(ui.api.cue("select"), true, "interface sounds work while paused");

  ctx.currentTime += 20;
  a.setPaused(false);
  const again = coach().slice(first.length);
  assert.equal(again.length, first.length);
  assert.ok(Math.abs(again[0].offset - (first[0].offset + 0.1)) < 1e-6, "resumes mid-word");
  assert.ok(Math.abs(again[1].when - again[0].when - (first[1].when - first[0].when - 0.1)) < 1e-6);
  assert.equal(a.stopCall(), true);
  assert.equal(await h.ended, "stopped");
});

test("scenes and transitions follow the game", async (t) => {
  serve(t);
  const { sound, a, env, app, flow, ui } = hosted(t);
  await a.load();
  assert.equal(ui.api.status, "ready");
  app.state.phase = "live";
  a.setFocus(1);
  assert.equal(sound.mixer.scene, "slow");
  a.setFocus(0);
  app.state.phase = "dead";
  app.loopReplay = { speed: 1, paused: false };
  flow.loopTape = { t: 1 };
  sound.tick();
  assert.equal(sound.mixer.scene, "replay");
  app.loopReplay.paused = true;
  sound.tick();
  assert.equal(sound.mixer.scene, "replayHeld");
  env.end = env.menu = true;
  sound.tick();
  sound.tick();
  assert.equal(sound.mixer.scene, "end");
  const heard = sound.log.map((e) => e.cue).filter((c) => /^(slow|replay|end)/.test(c));
  assert.deepEqual(heard, ["slow.in", "slow.out", "replay.in", "end.good"]);
  ui.api.setEnabled(false);
  assert.equal(ui.api.status, "off");
  assert.equal(ui.api.cue("select"), false);
});

test("a failed download is reported and fetched again", async (t) => {
  const failing = new Set([manifest.sprites.coach.url]);
  const fetched = serve(t, failing);
  const { a, ui } = hosted(t);
  await a.load();
  assert.equal(ui.api.status, "failed");
  failing.clear();
  a.setEnabled(false);
  a.setEnabled(true);
  await tick();
  assert.equal(fetched.filter((f) => f === manifest.sprites.coach.url).length, 2);
  assert.equal(ui.api.status, "ready");
});

test("the log stays bounded", () => {
  const log = createSoundLog(30);
  for (let i = 0; i < 100; i++) log.add("x");
  assert.ok(log.entries.length <= 30);
});
