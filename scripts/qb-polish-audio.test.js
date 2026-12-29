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
import { createGameEvents, EV } from "../qb/js/app/game-events.js";
import { createVoiceCache, indexMp3, openSprite } from "../qb/fp/js/audio/voice-cache.js";
import { linesAhead } from "../qb/fp/js/audio/ahead.js";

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
  assert.ok(Math.abs((await h.duration) - a.callDuration(CALL, { down: 1, togo: 10 }) - 0.05) < 1e-6);
  // Cached now: the same call starts at once.
  assert.equal(typeof a.playCall(CALL, { down: 1, togo: 10 }).duration, "number");
  assert.equal(heard("coach").length, 2 * n);
  a.stopCall();

  go = hold();
  const dropped = a.playCall(CALL, { down: 2, togo: 7 });
  assert.equal(a.cutRadio(), true);
  assert.equal(await dropped.ended, "cut");
  await go();
  assert.equal(heard("coach").length, 2 * n, "a call cut while decoding stays silent");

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
