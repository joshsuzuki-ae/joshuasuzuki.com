// First Person's sound: interface cues, volume, the held first call, the
// shared engine under a host, and the recorded field and crowd.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CUES, cueGap, isCue, renderCue, SYNTH_RATE } from "../qb/fp/js/audio/synth.js";
import { CHANNELS, STORE_KEY, createUiAudio, gainOf, guardMenuSliders, touchGuard } from "../qb/fp/js/audio/ui.js";
import { guessCue } from "../qb/fp/js/audio/menu-cues.js";
import { createCallGate, joinAt } from "../qb/fp/js/audio/call-gate.js";
import { CEILING, SCENES, ceilingCurve, createMixer } from "../qb/fp/js/audio/mixer.js";
import { createFpSound, createSoundLog } from "../qb/fp/js/audio/index.js";
import { createGameAudio } from "../qb/js/audio/engine.js";
import { createGameEvents, EV } from "../qb/js/app/game-events.js";
import { createVoiceCache, indexMp3, openSprite } from "../qb/fp/js/audio/voice-cache.js";
import { linesAhead } from "../qb/fp/js/audio/ahead.js";
import { createBank, groupOf } from "../qb/fp/js/audio/bank.js";
import { CARRY, place, standPan } from "../qb/fp/js/audio/space.js";
import { SOUNDS, createField } from "../qb/fp/js/audio/field.js";
import { bedLevels, createCrowd, energyOf, likelyReactions, reactionTo } from "../qb/fp/js/audio/crowd.js";
import { weatherOf } from "../qb/fp/js/audio/ambience.js";
import { bounces, createDirector, hitFor, snapTime, verdict } from "../qb/fp/js/audio/director.js";
import { MOVES } from "../qb/fp/js/audio/stage.js";
import { wireSound } from "../qb/js/app/sound-wiring.js";
import { SNAP_TIME, snapDuration } from "../qb/fp/js/view.js";
import { deadBall } from "../qb/js/gameday/motion.js";
import { createGame, startSnap } from "../qb/js/sim/game.js";
import { KNOBS } from "../qb/js/sim/knobs.js";
import { command, readyToSnap, step } from "../qb/js/sim/engine.js";
import { unpack } from "../qb/js/app/first-snaps.js";
import { createRunFilm } from "../qb/js/sim/run-film.js";
import { createIncompleteTail } from "../qb/fp/js/incompletion-tail.js";
import { allGroups, isField, packIndex } from "./qb-audio/fp/test-kit.mjs";
import { filled } from "../qb/fp/js/audio/packs/index.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "qb/audio/manifest.json"), "utf8"));
const bankIndex = JSON.parse(fs.readFileSync(path.join(ROOT, "qb/fp/audio/bank.json"), "utf8"));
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

function serve(t, failing = new Set(), { bank = false } = {}) {
  const prev = { fetch: globalThis.fetch, window: globalThis.window, warn: console.warn };
  const fetched = [];
  globalThis.window = {};
  console.warn = () => {};
  globalThis.fetch = async (url) => {
    const file = String(url).split("/").pop();
    fetched.push(file);
    if (failing.has(file)) return { ok: false, status: 503, json: async () => { throw new Error("503"); } };
    const inPack = String(url).match(/\/fp\/audio\/([^/]+)\/([^/]+)$/);
    if (inPack) {
      const p = filled().find((q) => q.name === inPack[1]);
      if (!bank || !p || failing.has(`${p.kind}.mp3`)) return { ok: false, status: 404 };
      if (file === "bank.json") return { ok: true, json: async () => packIndex(p.name) };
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
  return fetched;
}

test("every interface cue renders quietly and ends in silence", () => {
  for (const name of [...CUES, "end.good", "end.even", "end.bad", "slow.in", "slow.out", "replay.in"]) {
    const d = renderCue(name, isCue(name) ? SYNTH_RATE : 8000);
    assert.ok(d && d.length > 400, name);
    let peak = 0;
    for (const v of d) {
      assert.ok(Number.isFinite(v), name);
      peak = Math.max(peak, Math.abs(v));
    }
    assert.ok(peak > 0.01 && peak < (isCue(name) ? 0.2 : 0.42), `${name} peaks at ${peak}`);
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
  assert.equal(api.CHANNELS, CHANNELS, "menus without an import can list them");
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
  const froms = [];
  const slacks = [];
  return {
    calls,
    froms,
    slacks,
    callDuration: () => 5,
    calling: () => false,
    stopCall: () => false,
    cutRadio: () => false,
    playCall(c, o = {}) {
      calls.push(c);
      froms.push(o.from || 0);
      slacks.push(o.slack);
      return { duration: 4, played: true, missing: [], ended: new Promise(() => {}), cut: () => true, stop: () => true };
    },
  };
}

test("the first call waits for the game and counts only game time", async () => {
  const raw = fakeRadio();
  let ready = false;
  const gate = createCallGate(raw, { ready: () => ready, possible: () => true, grace: 1 });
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

test("a late call is joined in step with its captions", async () => {
  assert.equal(joinAt(0.8, 9), 0, "a moment late starts from the top");
  assert.equal(joinAt(4, 9), 4);
  assert.equal(joinAt(7.5, 9), null, "too little left");
  assert.equal(joinAt(0.75, 9.5, { room: 10 }), 0.25, "never past the radio cutoff");
  assert.equal(joinAt(0.5, 11, { room: 10 }), 0.5);

  const raw = fakeRadio();
  let ready = false;
  let now = { t: 2, room: Infinity };
  const gate = createCallGate(raw, { ready: () => ready, possible: () => true, phase: () => now });
  const h = gate.playCall("one");
  ready = true;
  gate.tick(0);
  assert.deepEqual(raw.froms, [2]);
  assert.equal(await h.duration, 4, "the phase keeps its length");
  ready = false;
  const over = gate.playCall("two");
  now = null;
  ready = true;
  gate.tick(0);
  assert.equal(await over.ended, "skipped", "nothing once the phase is over");
  assert.deepEqual(raw.calls, ["one"]);
  now = { t: 0, room: 5.5 };
  gate.playCall("three");
  assert.deepEqual(raw.slacks, [undefined, 0.5], "decoding may not run past the cutoff");
});

test("a swipe across a slider scrolls and a tap or drag sets it", () => {
  const on = {};
  const input = { step: "5", addEventListener: (k, f) => (on[k] = f), getBoundingClientRect: () => ({ left: 0, width: 216 }) };
  const got = [];
  const guard = touchGuard(input, (v) => got.push(v), () => {});
  const fire = (k, x, y, pointerType = "touch") => on[k]({ clientX: x, clientY: y, pointerId: 1, pointerType });
  assert.equal(guard.holds(), false);
  fire("pointerdown", 108, 100);
  assert.equal(guard.holds(), true);
  fire("pointermove", 110, 80);
  fire("pointermove", 150, 20);
  fire("pointercancel", 150, 20);
  assert.equal(guard.holds(), true);
  assert.deepEqual(got, []);
  fire("pointerdown", 108, 100);
  fire("pointerup", 108, 100);
  assert.deepEqual(got, [50]);
  fire("pointerdown", 108, 100);
  fire("pointermove", 128, 102);
  fire("pointermove", 158, 102);
  fire("pointerup", 158, 102);
  assert.deepEqual(got, [50, 60, 75]);
  fire("pointerdown", 108, 100, "mouse");
  assert.equal(guard.holds(), false, "a mouse is left to the browser");
});

test("volume sliders that menus build get the same guard", () => {
  const top = {};
  guardMenuSliders({ addEventListener: (k, f) => (top[k] = f) });
  const on = {};
  const heard = [];
  const input = {
    type: "range", min: "0", max: "1", step: "0.05", value: "1",
    closest: () => ({}),
    addEventListener: (k, f) => (on[k] = f),
    getBoundingClientRect: () => ({ left: 0, width: 216 }),
    dispatchEvent() {
      let held = false;
      top.input({ target: input, stopImmediatePropagation: () => (held = true) });
      if (!held) heard.push(input.value);
    },
  };
  const fire = (k, x, y) => {
    const ev = { target: input, clientX: x, clientY: y, pointerId: 1, pointerType: "touch" };
    if (top[k]) top[k](ev);
    on[k](ev);
  };
  fire("pointerdown", 108, 100);
  input.value = "0.5";
  input.dispatchEvent();
  assert.equal(input.value, "1");
  fire("pointermove", 108, 60);
  fire("pointercancel", 108, 60);
  assert.deepEqual(heard, []);
  fire("pointerdown", 108, 100);
  fire("pointerup", 108, 100);
  assert.deepEqual(heard, ["0.5"]);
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

  // Joined partway, the rest keeps its place in the call.
  const n = coach().length;
  const late = a.playCall(CALL, { down: 1, togo: 10, from: 1.5 });
  const rest = coach().slice(n);
  assert.ok(rest.length > 0 && rest.length < first.length);
  const end = (list) => list.at(-1).when;
  assert.ok(Math.abs(end(rest) - ctx.currentTime - (end(first) - 1 - 1.5)) < 1e-6);
  assert.ok(rest[0].when >= ctx.currentTime);
  late.stop();
});

test("scenes and transitions follow the game", async (t) => {
  serve(t);
  const { sound, a, env, app, flow, ui } = hosted(t);
  await a.load();
  assert.equal(ui.api.status, "ready");
  app.state.phase = "live";
  a.setFocus(1);
  assert.equal(sound.mixer.scene, "slow");
  a.setPaused(true);
  a.setFocus(0);
  sound.tick();
  a.setPaused(false);
  a.setFocus(1);
  sound.tick();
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
  env.end = false;
  sound.tick();
  assert.equal(sound.mixer.scene, "menu");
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

// ------------------------------------------------------------ voices decoded by the clip

// A made-up MP3 shaped like the coach's, each frame numbered.
function fakeMp3(frames = 600) {
  const b = new Uint8Array((frames + 1) * 72);
  for (let i = 0; i <= frames; i++) {
    b.set([0xff, 0xf3, 0x28, 0xc0], i * 72);
    if (i) new DataView(b.buffer).setUint16(i * 72 + 20, i - 1);
    else b.set(Buffer.from("Info"), i * 72 + 13);
  }
  return b.buffer;
}

// A stand-in decoder: each frame becomes its own noise, and a file with its
// info frame loses `trim` samples at the start as real decoders do.
function fakeDecoder(trim) {
  const make = (ch, len, sr) => {
    const d = new Float32Array(len);
    return { numberOfChannels: 1, length: len, sampleRate: sr, duration: len / sr, getChannelData: () => d };
  };
  const decode = async (piece) => {
    const p = indexMp3(piece);
    const first = new DataView(piece).getUint16(p.starts[0] + 20);
    const cut = p.starts[0] > 0 ? trim : 0;
    const out = make(1, p.count * 576 - cut, 16000);
    const d = out.getChannelData();
    for (let f = 0; f < p.count; f++) {
      let x = (first + f) * 7919 + 1;
      for (let i = 0; i < 576; i++) {
        x = (Math.imul(x, 1103515245) + 12345) | 0;
        const at = f * 576 + i - cut;
        if (at >= 0) d[at] = ((x >>> 16) / 65536 - 0.5) * 0.8;
      }
    }
    return out;
  };
  return { decode, make, markerShift: () => 0.01 };
}

test("a clip decoded alone matches the same clip in the whole sprite", async () => {
  const real = fs.readFileSync(path.join(ROOT, "qb/audio/coach.mp3"));
  const ix = indexMp3(real.buffer.slice(real.byteOffset, real.byteOffset + real.byteLength));
  assert.equal(ix.rate, 16000);
  assert.ok(ix.count * ix.per > 280, "the shipped sprite indexes to its end");
  const ab = fakeMp3();
  for (const trim of [0, 1105]) {
    const dec = fakeDecoder(trim);
    const sp = await openSprite(ab, { marker: 0.05, ...dec });
    assert.ok(sp, `opens with ${trim} trimmed`);
    assert.ok(Math.abs(sp.lag + trim / 16000) < 1e-9);
    const whole = (await dec.decode(ab)).getChannelData();
    for (const c of [{ s: 0.13, d: 0.5 }, { s: 12.2, d: 0.7 }, { s: 20.9, d: 0.5 }]) {
      const got = await sp.clip(c);
      assert.ok(got.buf.duration < c.d + 0.1, "only the clip is kept");
      const a = Math.round((c.s + 0.01) * 16000);
      const b = Math.round(got.s * 16000);
      for (let i = 0; i < c.d * 16000; i += 97) assert.equal(got.buf.getChannelData()[b + i], whole[a + i]);
    }
  }
});

test("sprites that can't be cut are left to be decoded whole", async () => {
  assert.equal(indexMp3({ tag: "coach" }), null);
  assert.equal(indexMp3(new ArrayBuffer(5000)), null);
  const ab = fakeMp3();
  const dec = fakeDecoder(0);
  assert.equal(await openSprite(ab, { marker: 0.05, ...dec, decode: async () => Promise.reject(new Error("no")) }), null);
  // A decoder whose pieces don't line up with the whole.
  let n = 0;
  const odd = async (piece) => {
    const b = await dec.decode(piece);
    if (n++) b.getChannelData().reverse();
    return b;
  };
  assert.equal(await openSprite(ab, { marker: 0.05, ...dec, decode: odd }), null);
});

function fakeVoices(opts = {}) {
  const asked = [];
  const state = { fail: false, hold: null };
  const open = async () => ({
    bytes: 100,
    lag: 0,
    async clip(c) {
      asked.push(c);
      if (state.hold) await state.hold;
      if (state.fail) throw new Error("bad slice");
      const length = Math.round(c.d * 1000);
      return { buf: { numberOfChannels: 1, length, sampleRate: 1000, tag: c.sprite, clip: c }, s: 0.02 };
    },
  });
  return { voices: createVoiceCache({ open, ...opts }), asked, state };
}

test("the voice cache keeps to its budget and spares what the down needs", async () => {
  const { voices, state } = fakeVoices({ seconds: 10 });
  const whole = { numberOfChannels: 1, length: 300000, sampleRate: 1000 };
  const api = { manifest, decode: async () => whole, markerShift: () => 0, make() {} };
  assert.equal(await voices.open("sfx", new ArrayBuffer(8), {}, api), false);
  assert.equal(await voices.open("qb", new ArrayBuffer(8), {}, api), true);
  assert.ok(voices.get("q.hut"), "huts are ready at once");
  const codes = Object.keys(manifest.clips).filter((id) => id.startsWith("q.code.") && !id.includes("@"));
  voices.prepare([codes[0]]);
  await voices.idle();
  const got = await voices.want(codes.slice(1, 30));
  assert.equal(got.size, 29, "everything asked for comes back");
  assert.ok(voices.memory().decoded <= 10 * 4000);
  assert.ok(voices.get(codes[0]) && voices.get("q.hut") && voices.get(codes[29]));
  assert.equal(voices.get(codes[1]), null);
  // A piece that fails sends the sprite back to a whole decode.
  state.fail = true;
  const late = (await voices.want([codes[50]])).get(codes[50]);
  assert.equal(late.buf, whole);
  assert.equal(late.s, manifest.clips[codes[50]].s);
});

test("calls, relays and lines wait for their clips", async (t) => {
  serve(t);
  const ctx = fakeContext();
  const { voices, state } = fakeVoices();
  const sound = createFpSound({ context: ctx, ui: createUiAudio({ store: null, target: null }), voices });
  const a = sound.audio;
  t.after(() => a.stopPlayCall());
  await a.load();
  await tick();
  const heard = (tag) => ctx.sources.filter((s) => s.buffer.tag === tag);
  const hold = () => {
    let go;
    state.hold = new Promise((r) => (go = r));
    return async () => {
      state.hold = null;
      go();
      await tick();
    };
  };

  let go = hold();
  const h = a.playCall(CALL, { down: 1, togo: 10 });
  assert.ok(h.played && a.calling);
  assert.equal(heard("coach").length, 0);
  ctx.currentTime += 0.05;
  await go();
  const n = heard("coach").length;
  assert.ok(n > 1);
  assert.equal(heard("coach")[0].offset, 0.02);
  assert.ok(Math.abs((await h.duration) - a.callDuration(CALL, { down: 1, togo: 10 })) < 1e-6, "words decoded under the squelch add no delay");
  // Cached now: the same call starts at once.
  assert.equal(typeof a.playCall(CALL, { down: 1, togo: 10 }).duration, "number");
  assert.equal(heard("coach").length, 2 * n);
  a.stopCall();

  go = hold();
  const tight = a.playCall(CALL, { down: 2, togo: 3, slack: 0.1 });
  ctx.currentTime += 0.5;
  await go();
  assert.ok(Math.abs((await tight.duration) - a.callDuration(CALL, { down: 2, togo: 3 }) - 0.1) < 1e-6);
  assert.ok(heard("coach").length - 2 * n < n, "joined past what was missed");
  a.stopCall();
  const had = heard("coach").length;

  go = hold();
  const dropped = a.playCall(CALL, { down: 2, togo: 7 });
  assert.equal(a.cutRadio(), true);
  assert.equal(await dropped.ended, "cut");
  await go();
  assert.equal(heard("coach").length, had, "a call cut while decoding stays silent");

  go = hold();
  const r = a.playRelay(CALL);
  assert.ok(r.played && a.relaying);
  r.stop();
  assert.equal(await r.ended, "stopped");
  await go();
  assert.equal(heard("relay").length, 0);
  a.playRelay(CALL);
  assert.ok(heard("relay").length > 1);
  a.stopRelay();

  const before = heard("qb").length;
  assert.ok(a.qb.hut() > 0);
  assert.equal(heard("qb").length, before + 1, "a hut never waits");
  go = hold();
  assert.ok(a.qb.code("Denver") > 0);
  assert.ok(a.voiceLeft > 0);
  a.qb.hut();
  await go();
  assert.equal(heard("qb").length, before + 2, "a line cut off while decoding stays silent");
  go = hold();
  a.qb.breakHuddle(1);
  a.setPaused(true);
  await go();
  a.setPaused(false);
  assert.equal(heard("qb").length, before + 3, "a line decoded during a pause plays after it");
  assert.ok(heard("sfx").some((s) => Math.abs(s.dur - manifest.clips["sfx.teamclap"].d) < 1e-9));
});

test("the lines likely on a down are decoded ahead", async (t) => {
  const s = { phase: "presnap", snapCount: 2, book: { id: "mcvay" }, audibles: ["mesh"], down: 1, togo: 10, los: 30, defense: [{ role: "MIKE", num: 54, pos: "LB" }, { role: "WILL", num: 3, pos: "LB" }] };
  const flow = { plan: { huddle: true }, script: { lines: [{ kind: "formation", text: "Gun Trips Right" }] } };
  const now = linesAhead(s, flow, (id) => !!manifest.clips[id]);
  for (const id of ["q.break.two", "q.mike.54", "q.killword.can", "q.code.reno"]) assert.ok(now.lines.includes(id), id);
  assert.equal(now.relays.length, 1);

  serve(t);
  const { voices } = fakeVoices();
  const sound = createFpSound({ context: fakeContext(), ui: createUiAudio({ store: null, target: null }), voices });
  const events = createGameEvents();
  sound.attach({ app: { game: {}, state: s, flow, pocket: {} }, view: {}, flow: {}, events, covered: () => false, menuOpen: () => false, loadingScreen: () => false, lobArmed: () => false });
  t.after(() => sound.audio.stopPlayCall());
  await sound.audio.load();
  await tick();
  events.emit(EV.DOWN_START, {});
  await tick();
  await voices.idle();
  assert.ok(voices.get("q.code.reno") && voices.get("c.down.1"));
  assert.equal(typeof sound.audio.playRelay(now.relays[0]).duration, "number");
});

// ------------------------------------------------------------ the recorded bank

const seeded = (x = 11) => () => (x = (x * 16807) % 2147483647) / 2147483647;
const groups = new Set(Object.keys(bankIndex.clips).map(groupOf));
const KINDS = ["td", "bigPlay", "firstDown", "complete", "incomplete", "stop", "sack", "int", "fumble", "penaltyOffense", "penaltyDefense", "caught", "missed", "rising"];

function fakeBank(opts = {}) {
  const engine = { decode: async (ab) => ({ numberOfChannels: 1, length: 1000, sampleRate: 100, tag: ab.tag }), markerShift: () => 0, make() {} };
  const cut = [];
  const open = async () => ({
    async clip(c) {
      cut.push(c);
      return { buf: { numberOfChannels: 1, length: Math.round(c.d * 100), sampleRate: 100, tag: "piece" }, s: 0.02 };
    },
  });
  return { bank: createBank(engine, { dice: seeded(), open, lazy: (n) => n === "stadium", resident: (c) => c.group.startsWith("bed."), ...opts }), cut };
}

test("the bank holds every sound the game asks for, from public-domain sources", () => {
  const known = allGroups();
  for (const name of Object.keys(SOUNDS)) assert.ok(known.has(name) || (SOUNDS[name].or && groups.has(SOUNDS[name].or)), name);
  for (const name of Object.values(MOVES)) assert.ok(SOUNDS[name], name);
  for (const bed of ["murmur", "excite", "roar"]) assert.ok(groups.has(`bed.${bed}`));
  for (const k of KINDS) for (const offenseHome of [true, false]) for (const down of [1, 3]) {
    const r = reactionTo(k, { offenseHome, down });
    assert.ok(r.weight > 0, k);
    for (const sh of r.shots) assert.ok(groups.has(sh.clip) || (known.has(sh.clip) && groups.has(sh.or)), sh.clip);
  }
  const src = fs.readFileSync(path.join(ROOT, "qb/fp/js/audio/director.js"), "utf8");
  for (const [, name] of src.matchAll(/cue\("(\w+)"/g)) assert.ok(SOUNDS[name], name);
  for (const [, kind] of src.matchAll(/cheer\("(\w+)"/g)) assert.ok(KINDS.includes(kind), kind);
  for (const [name, sp] of Object.entries(bankIndex.sprites)) {
    const raw = fs.readFileSync(path.join(ROOT, "qb/fp/audio", sp.url));
    const ix = indexMp3(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
    assert.equal(ix.rate, sp.sr, name);
    const end = Math.max(...Object.values(bankIndex.clips).filter((c) => c.sprite === name).map((c) => c.s + c.d));
    assert.ok(end <= ix.count * ix.per, `${name} holds its clips`);
  }
  const sources = JSON.parse(fs.readFileSync(path.join(ROOT, "scripts/qb-audio/fp/bank/sources.json"), "utf8"));
  const list = Array.isArray(sources) ? sources : Object.values(sources.sources || sources);
  assert.ok(list.length > 20);
  for (const s of list) assert.match(JSON.stringify(s), /CC0|publicdomain|public domain/i);
  assert.ok(!/creativecommons\.org\/licenses/.test(fs.readFileSync(path.join(ROOT, "qb/fp/audio/CREDITS.md"), "utf8")));
});

test("takes never repeat back to back and reactions keep to a budget", async (t) => {
  serve(t, new Set(), { bank: true });
  const { bank, cut } = fakeBank({ keep: 12 });
  assert.deepEqual(await Promise.all([bank.load("field"), bank.load("field"), bank.load("stadium")]), [true, true, true]);
  assert.equal(bank.takes("catch").length, 4, "loaded once");
  let prev = null;
  for (let i = 0; i < 40; i++) {
    const next = bank.peek("catch");
    const c = bank.pick("catch");
    assert.equal(c, next);
    assert.notEqual(c, prev);
    prev = c;
  }
  assert.equal(cut.length, 6, "only the beds are decoded up front");
  bank.warm(["react.td", "react.big", "react.cheer", "react.groan"]);
  assert.ok(bank.busy);
  await bank.idle();
  assert.ok(!bank.busy);
  const held = [...groups].filter((g) => g.startsWith("react.")).flatMap((g) => bank.takes(g)).filter((c) => c.buf);
  assert.ok(held.reduce((n, c) => n + c.d, 0) <= 12);
  assert.ok(bank.takes("bed.murmur").every((c) => c.buf));
  assert.equal(bank.pick("nothing"), null);
});

test("sounds sit where they happen and the play itself is always heard", () => {
  const ear = { x: 26, y: 20, z: 1.9, yaw: Math.PI / 2, inside: true };
  assert.ok(place(ear, 36, 22).pan > 0.5, "right");
  assert.ok(place(ear, 16, 22).pan < -0.5, "left");
  assert.ok(Math.abs(place(ear, 26, 40).pan) < 1e-9);
  assert.ok(place({ ...ear, yaw: -Math.PI / 2 }, 36, 20).pan < -0.5, "turning round swaps sides");
  const near = place(ear, 26, 24);
  const far = place(ear, 26, 90);
  assert.equal(near.gain, 1);
  assert.ok(far.gain < near.gain && far.gain >= CARRY.play.floor && far.cutoff < near.cutoff);
  assert.ok(place(ear, 26, 10).cutoff < place(ear, 26, 30).cutoff, "duller from behind");
  assert.equal(place(ear, 26, 40, "feet"), null);
  const sky = { ...ear, z: 25, inside: false };
  assert.equal(place(sky, 26, 22, "feet"), null);
  assert.ok(place(sky, 40, 40).pan > 0.2 && place(sky, 40, 90).gain > 0.7);
  assert.ok(standPan(ear, 0) > 0.5, "the right-hand stand");
});

test("too many sounds at once give way by importance", async (t) => {
  serve(t, new Set(), { bank: true });
  const { bank } = fakeBank();
  await bank.load("field");
  const ctx = fakeContext();
  const mixer = createMixer(ctx);
  const hits = [];
  const f = createField(mixer, bank, { dice: seeded(), limit: 3, onImpact: (d) => hits.push(d) });
  for (let i = 0; i < 3; i++) assert.ok(f.play("step"));
  assert.equal(f.play("step"), null);
  const sack = f.play("sack");
  assert.ok(sack && f.count === 3 && hits.length === 1);
  f.setRate(0.7);
  assert.ok(Math.abs(sack.voice.src.playbackRate.value - 0.7) < 0.05);
  const later = f.play("whistle", { delay: 0.5 });
  assert.ok(later.voice.src.playbackRate.value > 0.95, "whistles keep their pitch");
  f.hush(0.05, true);
  assert.ok(later.voice.src.stopped && !sack.voice.src.stopped);
  const sweep = f.play("slowIn");
  f.hush();
  assert.ok(sack.voice.src.stopped && !sweep.voice.src.stopped);
  assert.equal(f.play("nothing"), null);
});

test("the crowd follows the situation and takes the home side", async (t) => {
  const road = { down: 3, togo: 8, offenseHome: false, phase: "line", noise: 0.8 };
  const home = { ...road, offenseHome: true, noise: 0.4 };
  assert.ok(energyOf(road) > energyOf({ ...road, down: 1 }));
  assert.ok(energyOf(road) > energyOf(home));
  assert.equal(bedLevels(0).roar, 0);
  assert.ok(bedLevels(1).roar > bedLevels(0.5).roar);
  const first = (k, offenseHome) => ((sh) => sh.or || sh.clip)(reactionTo(k, { offenseHome }).shots[0]);
  assert.equal(first("td", true), "react.td");
  assert.equal(first("td", false), "react.groan");
  assert.equal(first("sack", false), "react.big");
  assert.ok(likelyReactions(home).length >= 4);

  serve(t, new Set(), { bank: true });
  const { bank } = fakeBank();
  await bank.load("stadium");
  const ctx = fakeContext();
  const heard = [];
  const crowd = createCrowd(ctx, ctx.destination, bank, { dice: seeded(), log: (c) => heard.push(c) });
  assert.equal(crowd.react("td"), false);
  crowd.setSituation({ ...home, phase: "live" });
  crowd.start();
  assert.ok(ctx.sources.filter((s) => s.loop).length >= 1);
  const base = crowd.energy;
  crowd.setLift(0.3);
  assert.ok(crowd.energy > base);
  assert.ok(crowd.react("td"));
  assert.ok(crowd.busy);
  await bank.idle();
  await tick();
  assert.ok(ctx.sources.filter((s) => !s.loop).length >= 2);
  crowd.setSituation({ phase: "dead" });
  assert.equal(crowd.energy, 1, "the swell holds through the whistle");
  assert.equal(crowd.react("td"), false, "once is enough");
  assert.equal(crowd.react("complete"), false);
  ctx.currentTime += 10;
  crowd.tick({ x: 26, y: 20, yaw: 1, inside: true });
  assert.ok(crowd.energy < 0.5);
  assert.deepEqual(heard.filter((c) => c.startsWith("crowd.")), ["crowd.td"]);
  assert.ok(crowd.react("td", { scale: 0.4, again: true }));
  assert.ok(crowd.react("bigPlay"), "a replay's echo holds nothing back");
});

test("weather is heard and felt underfoot", () => {
  assert.deepEqual([weatherOf({}, null).rain, weatherOf({}, null).wind, weatherOf(null).step], [0, 0, "step"]);
  const rain = weatherOf({ weather: { kind: "rain", mph: 8, wind: { x: 3, y: 0 } } }, { weather: "rain" });
  assert.ok(rain.rain === 1 && rain.step === "stepWet");
  assert.ok(Math.abs(Math.abs(rain.from) - Math.PI) < 1e-9, "blowing toward +x, it comes from -x");
  assert.equal(weatherOf({ weather: { kind: "snow", mph: 5 } }).step, "stepSnow");
  assert.ok(weatherOf({ weather: { kind: "wind", mph: 24 } }).wind > weatherOf({ weather: { kind: "wind", mph: 12 } }).wind);
});

// A play by hand: the quarterback in the gun, a receiver and a defender.
function handPlay() {
  const man = (id, side, x, y) => ({ id, side, x, y, vx: 0, vy: 0, down: 0 });
  const qb = man("qb", "O", 26, 25);
  const wr = man("wr", "O", 40, 30);
  const cb = man("cb", "D", 40, 36);
  return { phase: "presnap", t: 0, los: 30, ballX: 26, down: 1, togo: 10, qb, offense: [qb, wr], defense: [cb], byId: { qb, wr, cb }, events: [], ball: { x: 26, y: 25 }, rushers: [], formDef: { qb: "gun" }, result: null };
}
function directed() {
  const heard = [];
  const ear = { x: 26, y: 25, inside: true };
  const d = createDirector({ ear, home: () => true, step: () => "step", lift() {}, drop() {}, cut: () => heard.push("cut"), react: (k, o) => heard.push(`${o.again && o.scale ? "again " : ""}crowd.${k}`), play: (c, delay, scale, again) => (c.minor || heard.push(`${again ? "again " : ""}${c.name}`), { id: c.name }) }, { dice: seeded() });
  return { d, heard, ear };
}
function runPlay(d, s, result) {
  let frames = 0;
  const go = (sec) => {
    for (let i = 0; i < Math.round(sec * 60); i++) {
      s.t += 1 / 60;
      d.tick({ s, frames: ++frames, dt: 1 / 60, ready: true });
    }
  };
  s.phase = "live";
  s.events.push({ kind: "snap", t: 0 });
  go(1);
  s.phase = "air";
  s.throwInfo = { targetId: "wr", type: "bullet" };
  s.ball = { x: 26, y: 25, z: 1.5, T: 0.8, releaseT: s.t, from: { x: 26, y: 25 }, target: { x: 40, y: 42 }, vz0: 4 };
  s.events.push({ kind: "throw", t: s.t });
  go(0.8);
  if (result.kind === "complete") {
    Object.assign(s, { phase: "yac", carrier: "wr", yacStart: s.t, catchPoint: { x: 40, y: 42 } });
    Object.assign(s.byId.wr, { y: 42, vy: 6 });
    Object.assign(s.byId.cb, { y: 43, vy: -2 });
    s.events.push({ kind: "catch", t: s.t });
    go(0.5);
  } else Object.assign(s.ball, { x: 40, y: 42 });
  Object.assign(s, { phase: "dead", result });
  frames++;
  d.tick({ s, frames, dt: 1 / 60, ready: true });
  return frames;
}

test("a play sounds in order and its replay repeats it", () => {
  const { d, heard, ear } = directed();
  const s = handPlay();
  assert.equal(d.owns(s, true, 0), false);
  const frames = runPlay(d, s, { kind: "complete", yards: 25, by: "cb" });
  for (let i = 0; i < 70; i++) d.tick({ s, frames, dt: 1 / 60, ready: true });
  assert.deepEqual(heard, ["snap", "clash", "throw", "catch", "hit", "crowd.bigPlay", "bodyfall", "whistleLong"]);
  assert.equal(d.cues.find((c) => c.name === "catch").x, 40);
  heard.length = 0;
  ear.inside = false;
  const duration = frames / 60;
  const tape = { t: duration, duration, key: {}, paused: false };
  const show = (sec) => { for (let i = 0; i < sec * 60; i++) d.tick({ s, frames, tape, dt: 1 / 60, ready: true }); };
  show(1);
  assert.deepEqual(heard, [], "held on the last frame, nothing replays");
  const loop = () => {
    for (tape.t = 1 / 60; tape.t < duration; tape.t += 1 / 60) show(1 / 60);
    tape.t = duration;
    show(0.55);
  };
  loop();
  assert.deepEqual(heard, ["cut", "again snap", "again clash", "again throw", "again catch", "again hit", "again crowd.bigPlay", "again bodyfall"]);
  heard.length = 0;
  loop();
  assert.ok(heard.includes("again catch") && !heard.some((h) => h.includes("crowd")), "the crowd answers the first replay only");
  heard.length = 0;
  Object.assign(tape, { t: 0.5, paused: true });
  show(1);
  assert.deepEqual(heard, ["cut"]);
});

test("misses, sacks and plays joined late", () => {
  let { d, heard } = directed();
  let s = handPlay();
  let frames = runPlay(d, s, { kind: "incomplete", why: "broken up", yards: 0 });
  for (let i = 0; i < 120; i++) d.tick({ s, frames, dt: 1 / 60, ready: true });
  assert.deepEqual(heard.slice(3), ["tip", "crowd.incomplete", "bounce", "whistle"]);

  ({ d, heard } = directed());
  s = handPlay();
  s.phase = "live";
  s.events.push({ kind: "snap", t: 0 });
  assert.equal(d.owns(s, false, 1), false, "not before the sounds are in");
  assert.equal(d.owns(s, true, 90), false, "not from the middle");
  assert.equal(d.owns(s, true, 1), true);
  assert.equal(d.owns(s, false, 90), true, "kept once taken");
  Object.assign(s, { phase: "dead", result: { kind: "sack", by: "cb", yards: -6 } });
  d.tick({ s, frames: 20, dt: 1 / 60, ready: true });
  for (let i = 0; i < 60; i++) d.tick({ s, frames: 20, dt: 1 / 60, ready: true });
  assert.ok(["sack", "crowd.sack", "bodyfall", "whistleLong"].every((n) => heard.includes(n)), heard.join());
  assert.ok(d.cues.find((c) => c.name === "sack").held);

  ({ d, heard } = directed());
  s = handPlay();
  frames = runPlay(d, s, { kind: "sack", by: "cb", yards: -6 });
  assert.ok(d.sounding, "a cut on the sack itself waits for it");
  const tape = { t: frames / 60, duration: frames / 60, key: {}, paused: false };
  d.tick({ s, frames, tape, dt: 0.1, ready: true });
  assert.ok(d.sounding);
  tape.t = 1 / 60;
  d.tick({ s, frames, tape, dt: 0.1, ready: true });
  assert.ok(!d.sounding);
  assert.ok(heard.includes("crowd.sack") && heard.includes("whistleLong"), "an early replay keeps the crowd and the whistle");

  const late = handPlay();
  late.phase = "dead";
  late.result = { kind: "delay" };
  assert.equal(d.owns(late, true, 0), false);
});

test("the director reads results and timing as the game draws them", () => {
  const s = { down: 3, togo: 7 };
  assert.equal(verdict(s, { kind: "complete", yards: 7 }), "firstDown");
  assert.equal(verdict(s, { kind: "run", yards: 4 }), "stop");
  assert.equal(verdict({ down: 1, togo: 10 }, { kind: "run", yards: 4 }), "complete");
  assert.equal(verdict(s, { kind: "scramble", yards: 5, td: true }), "td");
  assert.equal(verdict(s, { kind: "sack", turnover: true }), "fumble");
  assert.deepEqual([hitFor(1), hitFor(7), hitFor(16)], ["hitLight", "hit", "hitHeavy"]);
  for (const qb of Object.keys(SNAP_TIME)) assert.equal(snapTime({ formDef: { qb } }), SNAP_TIME[qb]);
  for (const y of [29, 25]) assert.equal(snapTime({ los: 30, qb: { y } }), snapDuration({ los: 30, qb: { y } }));
  for (const why of ["dropped", "off target"]) {
    const ball = { x: 30, y: 50, z: 1.6, T: 1.2, releaseT: 2, from: { x: 26, y: 25 }, target: { x: 30, y: 50 }, vz0: 6 };
    const [first] = bounces(ball, why, 3.2);
    const at = deadBall({ ball, t: 3.2, result: { why } }, first.t + 1e-6);
    assert.ok(Math.hypot(at.x - first.x, at.y - first.y) < 0.01 && at.z < 0.13, why);
  }
});

test("shipped snaps direct cleanly and are left untouched", () => {
  const dir = path.join(ROOT, "qb/data/first-snaps");
  const file = fs.readdirSync(dir).filter((f) => f.endsWith(".json")).sort()[0];
  const day = JSON.parse(fs.readFileSync(path.join(dir, file), "utf8"));
  Object.entries(day.books).slice(0, 3).forEach(([book, raw], i) => {
    const game = createGame("daily", KNOBS, { dateKey: day.date, playbook: book, prebuilt: unpack(raw), snapOptions: { protectionCalls: true, scramble: true, fullCall: true, playerEyes: true } });
    const sc = game.scenarios[0];
    const s = startSnap(game, sc);
    const names = [];
    const d = createDirector({ ear: { x: s.qb.x, y: s.qb.y, inside: true }, home: () => !game.road, step: () => "step", lift: (v) => assert.ok(Number.isFinite(v)), drop() {}, cut() {}, react: (k) => (assert.ok(KINDS.includes(k), k), names.push(k)), play(c, delay) {
      assert.ok(SOUNDS[c.name] && delay >= 0, c.name);
      if (c.name !== "breath") assert.ok(Number.isFinite(c.x) && Number.isFinite(c.y), c.name);
      names.push(c.name);
      return {};
    } }, { dice: seeded() });
    command(s, { type: "set" });
    for (let n = 0; n < 900 && s.phase === "presnap"; n++) {
      if (readyToSnap(s)) command(s, { type: "hut" });
      step(s);
    }
    const a = sc.analysis;
    const read = a && a.reads.find((r) => r.id === a.bestId);
    let frames = 1;
    let thrown = false;
    while (s.phase !== "dead" && s.t < 30) {
      d.tick({ s, frames, dt: 1 / 60, ready: true });
      if (!thrown && s.phase === "live" && i === 0 && read && s.t >= read.idealT) thrown = command(s, { type: "throw", id: read.id, throwType: read.type || "bullet" }) || true;
      if (!thrown && s.phase === "live" && i === 1 && s.t >= 1.5) thrown = command(s, { type: "run" }) || true;
      step(s);
      frames++;
    }
    const film = s.result.kind === "run" && s.run ? createRunFilm(s) : createIncompleteTail(s, { missTapeT: frames / 60 });
    if (film) {
      while (!film.step(1 / 60)) d.tick({ s, frames: ++frames, film, dt: 1 / 60, ready: true });
      if (film.finish) film.finish();
      s.phase = "dead";
    }
    const was = JSON.stringify([s.result, s.qb.x, s.qb.y, s.events.length, s.ball]);
    for (let n = 0; n < 100; n++) d.tick({ s, frames, dt: 1 / 60, ready: true });
    assert.equal(JSON.stringify([s.result, s.qb.x, s.qb.y, s.events.length, s.ball]), was);
    assert.ok(d.over && names.includes(d.verdict), names.join());
    assert.equal(names.filter((n) => n.startsWith("whistle")).length, 1);
  });
});

async function staged(t, failing = new Set()) {
  const fetched = serve(t, failing, { bank: true });
  const ctx = fakeContext();
  const sound = createFpSound({ context: ctx, ui: createUiAudio({ store: null, target: null }) });
  const app = { game: { mode: "daily", road: false, weather: { kind: "rain", mph: 6 } }, state: handPlay(), frames: [], pocket: { mode: "set", slow: false, scale: 1 }, paused: false, loopReplay: null, replay: null };
  const events = createGameEvents();
  wireSound(events, sound.audio, sound.wiring);
  const flow = { loopTape: null };
  sound.attach({ app, view: { x: 26, y: 25, z: 1.9, yaw: Math.PI / 2, mode: "helmet" }, flow, events, covered: () => false, menuOpen: () => false, loadingScreen: () => false, lobArmed: () => false });
  t.after(() => sound.audio.stopPlayCall());
  await sound.audio.load();
  await sound.ready();
  await tick();
  events.emit(EV.DOWN_START, { down: 1, togo: 10, los: 30, offenseHome: true, noise: 0.4 });
  await tick();
  const cues = () => sound.log.map((e) => e.cue).filter((c) => /^(sfx|crowd)\./.test(c));
  return { ctx, sound, a: sound.audio, app, flow, events, fetched, cues };
}

test("with the bank in, the director sounds the play and nothing doubles", async (t) => {
  const { ctx, sound, a, app, flow, events, fetched, cues } = await staged(t);
  assert.ok(!fetched.includes(manifest.sprites.crowd.url), "the shared crowd stays unloaded");
  sound.tick();
  assert.ok(sound.log.some((e) => e.cue === "ambience" && e.weather === "rain"));
  const s = app.state;
  s.phase = "live";
  s.events.push({ kind: "snap", t: 0 });
  app.frames.push(0);
  events.emit(EV.SNAP, {});
  events.emit(EV.PHASE, { from: "presnap", to: "live" });
  sound.tick();
  const had = ctx.sources.length;
  events.emit(EV.BEAT, { index: 0 });
  assert.equal(ctx.sources.length, had + 1, "the beat of the drop is still heard");
  Object.assign(s, { phase: "dead", result: { kind: "complete", yards: 30, catcher: "wr", by: "cb" } });
  a.sfx("catch");
  events.emit(EV.WHISTLE, {});
  events.emit(EV.CATCH, {});
  events.emit(EV.RESULT, { kind: "complete", yards: 30 });
  await tick();
  sound.tick();
  a.sfx("hit");
  a.sfx("whistle");
  a.react("bigPlay", { offenseHome: true });
  for (let i = 0; i < 30; i++) {
    ctx.currentTime += 0.05;
    sound.stage.tick(0.05);
  }
  const got = cues();
  assert.equal(got.filter((c) => c === "sfx.catch").length, 1, got.join());
  assert.equal(got.filter((c) => c.startsWith("sfx.whistle")).length, 1, got.join());
  assert.deepEqual(got.filter((c) => c.startsWith("crowd.")), ["crowd.bigPlay"]);
  assert.ok(!ctx.sources.some((x) => x.buffer.tag === "sfx"), "none of the shared field sounds");
  const replays = () => sound.log.filter((e) => e.cue.startsWith("replay.") && e.take).length;
  app.loopReplay = { speed: 1, paused: false };
  flow.loopTape = { t: 0, duration: 2 };
  const show = (from) => {
    for (let i = 0; i < 30; i++) {
      flow.loopTape.t = from + i / 60;
      sound.tick();
    }
  };
  show(0);
  const shown = replays();
  assert.ok(shown > 0);
  a.kick();
  assert.equal(cues().at(-1), "sfx.kick", "a kickoff after the play");
  app.sideline = { kind: "opp" };
  show(0.5);
  show(0);
  assert.equal(replays(), shown, "the replay is quiet from the sideline");
  assert.equal(sound.log.findLast((e) => e.cue === "mix").scene, "play");
});

test("kicks, kneels and whistles asked for by name use the bank", async (t) => {
  const { ctx, sound, a, app, cues } = await staged(t);
  a.kick();
  a.sfx("bounce");
  a.sfx("whistle");
  a.sfx("whistleShort");
  assert.deepEqual(cues(), ["sfx.kick", "sfx.bounce", "sfx.whistleLong"]);
  ctx.currentTime += 3;
  app.sitSnap = { kind: "kneel", los: 30, ballX: 26 };
  a.sfx("snap");
  a.sfx("whistleShort");
  assert.deepEqual(cues().slice(3), ["sfx.snapUnder", "sfx.bodyfall", "sfx.whistle"]);
  app.sitSnap = null;
  app.state.phase = "live";
  const n = ctx.sources.length;
  a.setFocus(1);
  ctx.currentTime += 1;
  sound.tick();
  assert.ok(ctx.sources.slice(n).filter((x) => isField(x.buffer.tag)).length >= 2, "the sweep and a heartbeat");
  a.setFocus(0);
  a.setEnabled(false);
  assert.equal(a.sfx("catch"), 0);
});

test("without the stadium sprite the shared crowd stands in", async (t) => {
  const { ctx, sound, a, app, events, fetched, cues } = await staged(t, new Set(["stadium.mp3"]));
  assert.equal(fetched.filter((f) => f === manifest.sprites.crowd.url).length, 1);
  assert.ok(ctx.sources.some((x) => x.buffer.tag === "crowd" && x.loop));
  const s = app.state;
  s.phase = "live";
  s.events.push({ kind: "snap", t: 0 });
  app.frames.push(0);
  sound.tick();
  Object.assign(s, { phase: "dead", result: { kind: "sack", yards: -5 } });
  events.emit(EV.SACK, {});
  events.emit(EV.RESULT, { kind: "sack" });
  sound.tick();
  sound.stage.tick(0.2);
  assert.equal(cues().filter((c) => c === "crowd.sack").length, 1);
  a.react("td");
  assert.equal(cues().at(-1), "crowd.td");
  a.setSituation({ phase: "huddle" });
});

test("without the field sprite the shared wiring sounds the play", async (t) => {
  const failing = new Set(["field.mp3"]);
  const { ctx, a, app, events, cues } = await staged(t, failing);
  app.state.phase = "live";
  app.state.events.push({ kind: "snap", t: 0 });
  events.emit(EV.SNAP, {});
  events.emit(EV.RESULT, { kind: "sack" });
  assert.deepEqual(cues(), ["sfx.snap", "sfx.lineClash", "crowd.sack"]);
  assert.ok(ctx.sources.some((x) => x.buffer.tag === "sfx"));
  a.kick();
  assert.deepEqual(cues().slice(3), ["sfx.bounce", "sfx.catch"]);
  failing.clear();
  events.emit(EV.DOWN_START, { down: 2, togo: 10, los: 30, offenseHome: true });
  await tick();
  events.emit(EV.SNAP, {});
  assert.equal(cues().length, 5, "fetched again on the next down");
});
