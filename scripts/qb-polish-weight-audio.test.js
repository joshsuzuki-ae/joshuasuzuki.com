// First Person's lighter sound: a bank and a voice cache that hold less
// decoded, and a context that sleeps when idle.
import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { CALL, KINDS, bankIndex, fakeBank, fakeContext, handPlay, manifest, packIndex, seeded, serve, tick } from "./qb-audio/fp/test-kit.mjs";
import { createLightBank, DULL, KEEP, RETRY_MS, WARM } from "../qb/fp/js/audio/light-bank.js";
import { createRest, MENU_FADE, MENU_IDLE, PAUSE_FADE, PAUSE_LINGER } from "../qb/fp/js/audio/idle-rest.js";
import { ALWAYS_LIGHT, VOICE_LEAST, VOICE_SECONDS, VOICE_SPARE, stageOf, stagedLines } from "../qb/fp/js/audio/voice-stages.js";
import { withLightSfx } from "../qb/fp/js/audio/light-sfx.js";
import { createBank, groupOf } from "../qb/fp/js/audio/bank.js";
import { createCrowd, likelyReactions } from "../qb/fp/js/audio/crowd.js";
import { createField } from "../qb/fp/js/audio/field.js";
import { createMixer } from "../qb/fp/js/audio/mixer.js";
import { createVoiceCache, indexMp3, openSprite } from "../qb/fp/js/audio/voice-cache.js";
import { createVoiceAhead } from "../qb/fp/js/audio/voice-ahead.js";
import { createUiAudio } from "../qb/fp/js/audio/ui.js";
import { createFpSound } from "../qb/fp/js/audio/index.js";
import { filled } from "../qb/fp/js/audio/packs/index.js";
import { createGameEvents, EV } from "../qb/js/app/game-events.js";
import { createWeight } from "../qb/js/gameday/weight.js";

const flush = async () => {
  for (let i = 0; i < 12; i++) await null;
};

// Sprites whose sound says where in the sprite it is.
const SR = 1000;
const mark = (i) => 0.2 + ((i * 7919) % 1000) / 2000;
const FIELD_END = Math.max(...Object.values(bankIndex.clips).filter((c) => c.sprite === "field").map((c) => c.s + c.d));
function whole(ctx) {
  const buf = ctx.createBuffer(1, Math.ceil((FIELD_END + 1) * SR), SR);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = mark(i);
  return buf;
}
// Serves the field sprites as real bytes, so that the light bank takes them.
function realField() {
  const inner = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const r = await inner(url);
    return /\/(field|pads|ball)\.mp3$/.test(String(url)) ? { ok: true, arrayBuffer: async () => new ArrayBuffer(500000) } : r;
  };
}
function sprites(ctx) {
  const cut = [];
  const open = async (ab) => ({
    bytes: 100,
    async clip(c) {
      cut.push(c);
      const buf = ctx.createBuffer(1, Math.ceil(c.d * SR) + 40, SR);
      buf.tag = ab.tag;
      return { buf, s: 0.02 };
    },
  });
  return { open, cut };
}
async function lightBank(t, { only = ["field", "stadium"], packs = [], decode = whole, ...opts } = {}) {
  serve(t, new Set(), { bank: true });
  realField();
  const ctx = fakeContext();
  const { open, cut } = sprites(ctx);
  const light = createLightBank(opts);
  const decoded = { n: 0 };
  const engine = { decode: async () => (decoded.n++, decode(ctx)), markerShift: () => 0, make: (ch, n, sr) => ctx.createBuffer(ch, n, sr) };
  const bank = createBank(engine, { dice: seeded(), open, packs, lazy: (n) => n === "stadium", resident: (c) => c.group.startsWith("bed."), keep: KEEP, light });
  for (const name of only) assert.ok(await bank.load(name));
  return { ctx, light, bank, cut, decoded };
}
const heldIn = (bank, sprite) => [...new Set(Object.keys(bankIndex.clips).map(groupOf))].flatMap((g) => bank.takes(g)).filter((c) => c.sprite === sprite && c.buf);
const reactions = (bank) => heldIn(bank, "stadium").filter((c) => !c.loop);
const seconds = (list) => list.reduce((n, c) => n + c.d, 0);

// ------------------------------------------------------------ the bank

test("a game's field sounds are decoded once, without gaps or other surfaces", async (t) => {
  const { ctx, bank, light, decoded } = await lightBank(t, { only: ["field"] });
  assert.equal(decoded.n, 1);
  const held = heldIn(bank, "field");
  const all = Object.entries(bankIndex.clips).filter(([id, c]) => c.sprite === "field" && !/^step(Wet|Snow)/.test(id));
  assert.equal(held.length, all.length, "every take is held");
  assert.ok(bank.takes("stepWet").every((c) => !c.buf));
  assert.ok(held[0].buf.length / SR < seconds(held) * 1.15, "gaps between clips are left out");
  for (const c of held) {
    const i = Math.round(c.s * SR) + 5;
    assert.ok(Math.abs(c.buf.getChannelData(0)[i] - mark(Math.round(c.at * SR) + 5)) < 1e-6, `${c.id} is where it says`);
  }
  const field = createField(createMixer(ctx), bank, { dice: seeded() });
  for (let i = 0; i < 20; i++) {
    ctx.currentTime += 1;
    assert.ok(field.play(["hit", "throw", "sack", "whistle"][i % 4]));
  }
  await bank.idle();
  assert.equal(decoded.n, 1, "playing decodes nothing");
  light.steps("stepWet");
  await bank.idle();
  assert.ok(bank.takes("stepWet").every((c) => c.buf) && bank.takes("step").every((c) => !c.buf));
});

test("dull sounds are kept at half rate, in step and in level", async (t) => {
  const rate = 40000;
  const wave = (i) => 0.5 * Math.sin((2 * Math.PI * 1000 * i) / rate);
  const decode = (ctx) => {
    const buf = ctx.createBuffer(1, Math.ceil((FIELD_END + 1) * rate), rate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = wave(i);
    return buf;
  };
  const { bank, light } = await lightBank(t, { only: ["field"], decode });
  assert.equal(bank.takes("throw")[0].buf.sampleRate, rate);
  const c = bank.takes("breath")[0];
  assert.ok(DULL.has(c.group));
  assert.equal(c.buf.sampleRate, rate / 2);
  const i = Math.round(c.s * rate) + 400;
  const from = Math.round(c.at * rate) + 400;
  for (let k = 0; k < 40; k += 2) assert.ok(Math.abs(c.buf.getChannelData(0)[(i + k) / 2] - wave(from + k)) < 0.01);
  await light.setActive(false);
  assert.equal(c.buf, null);
});

test("clips a pack replaced are not held", async (t) => {
  const packs = filled().filter((p) => p.name === "pads");
  const { bank } = await lightBank(t, { only: ["field"], packs });
  const replaced = new Set(Object.keys(packIndex("pads").clips).map(groupOf));
  const own = Object.entries(bankIndex.clips).filter(([id, c]) => c.sprite === "field" && !replaced.has(groupOf(id))).map(([, c]) => c);
  assert.equal(bank.takes("hit")[0].sprite, "pads");
  assert.ok(bank.takes("catch")[0].buf.length / SR < seconds(own) * 1.15);
});

test("at the menu only the clap and the preview wait decoded beside the crowd", async (t) => {
  const { bank, light, decoded } = await lightBank(t, { active: false });
  const groups = () => [...new Set(heldIn(bank, "field").map((c) => c.group))].sort();
  assert.deepEqual(groups(), ["catch", "clap"]);
  assert.ok(bank.takes("bed.roar").every((c) => c.buf), "crowd loops are whole");
  bank.warm(likelyReactions({ offenseHome: true }));
  await bank.idle();
  assert.equal(reactions(bank).length, 0);
  await light.setActive(true);
  assert.ok(heldIn(bank, "field").length > 50);
  bank.warm(likelyReactions({ offenseHome: true }));
  await bank.idle();
  assert.equal(reactions(bank).length, WARM);
  await bank.cut(bank.takes("amb.rain")[0]);
  assert.equal(reactions(bank).length, WARM, "weather doesn't crowd reactions out");
  await light.setActive(false);
  assert.equal(heldIn(bank, "stadium").filter((c) => !c.group.startsWith("bed.")).length, 0);
  assert.deepEqual(groups(), ["catch", "clap"]);
  assert.equal(decoded.n, 2, "going back to the menu decodes nothing");
  const c = bank.takes("catch")[0];
  assert.ok(Math.abs(c.buf.getChannelData(0)[Math.round(c.s * SR) + 5] - mark(Math.round(c.at * SR) + 5)) < 1e-6);
});

test("field sounds that fail to decode at game start are tried again, a few times", async (t) => {
  let fails = 0;
  const decode = (ctx) => {
    if (fails-- > 0) throw new Error("no decoder");
    return whole(ctx);
  };
  const { bank, light, decoded } = await lightBank(t, { only: ["field"], active: false, decode });
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const wait = async (ms) => {
      mock.timers.tick(ms);
      await bank.idle();
    };
    fails = 2;
    await light.setActive(true);
    assert.ok(!bank.takes("throw")[0].buf);
    assert.equal(bank.busy, false, "waiting to retry holds nothing up");
    await wait(RETRY_MS[0]);
    assert.equal(decoded.n, 3);
    await wait(RETRY_MS[1]);
    assert.ok(bank.takes("throw")[0].buf);

    await light.setActive(false);
    fails = Infinity;
    const n = decoded.n;
    await light.setActive(true);
    for (const ms of [...RETRY_MS, 600000]) await wait(ms);
    assert.equal(decoded.n - n, 1 + RETRY_MS.length, "then it gives up");

    await light.setActive(false);
    await light.setActive(true);
    await light.setActive(false);
    const m = decoded.n;
    await wait(600000);
    assert.equal(decoded.n, m, "back at the menu nothing is retried");
  } finally {
    mock.timers.reset();
  }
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
    assert.ok(seconds(reactions(bank)) <= KEEP + 0.01 || reactions(bank).length === 1);
  }
});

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

test("compressed frames no clip needs any more are let go", async () => {
  const sp = await openSprite(fakeMp3(), { marker: 0.05, ...fakeDecoder(1105) });
  const keep = [{ s: 12.2, d: 0.7 }, { s: 13, d: 0.5 }, { s: 19, d: 0.5 }];
  const before = await Promise.all(keep.map((c) => sp.clip(c)));
  const all = sp.bytes;
  assert.ok(sp.only(keep) < all / 3);
  for (const [i, c] of keep.entries()) {
    const got = await sp.clip(c);
    assert.equal(got.s, before[i].s);
    assert.deepEqual(got.buf.getChannelData(), before[i].buf.getChannelData());
  }
  await assert.rejects(sp.clip({ s: 3, d: 0.5 }));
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

  const kept = voicesOf({ seconds: VOICE_SECONDS, always: ALWAYS_LIGHT, spare: VOICE_SPARE, least: VOICE_LEAST });
  const other = createFpSound({ context: fakeContext(), ui: createUiAudio({ store: null, target: null }), voices: kept }).audio;
  await other.load();
  await tick();
  kept.prepare(line);
  await kept.idle();
  kept.prepare([]);
  assert.ok(kept.get("q.code.reno"), "lines just prepared stay for the next down");
  assert.ok(kept.memory().decoded / 4000 <= VOICE_LEAST);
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
});

// ------------------------------------------------------------ resting

function resting(t, { lean = true, silent = false } = {}) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const ctx = fakeContext();
  const st = { lean, silent, busy: false, able: true, ms: 0, calm: [] };
  const mixer = { cueEnds: 0, calm: (on, s) => st.calm.push([on, s]) };
  const rest = createRest({ ctx, mixer, lean: () => st.lean, able: () => st.able, silent: () => st.silent, busy: () => st.busy, now: () => st.ms });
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

test("in pause the crowd fades and the context sleeps; a cue keeps it awake a few seconds", async (t) => {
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
  await pass(PAUSE_LINGER);
  assert.equal(ctx.state, "running", "awake for the next step through the menu");
  await rest.cue();
  mixer.cueEnds = ctx.currentTime + 0.2;
  await pass(PAUSE_LINGER - 0.5);
  assert.equal(ctx.state, "running");
  await pass(1.5);
  assert.equal(ctx.state, "suspended");
  assert.equal(st.calm.length, 1, "the crowd stays out");

  rest.scene("play");
  await flush();
  assert.equal(ctx.state, "running");
  assert.equal(st.calm.at(-1)[0], true);
});

test("an idle menu fades and sleeps, and a press brings it back", async (t) => {
  const { ctx, st, rest, pass } = resting(t);
  assert.equal(MENU_IDLE, 30);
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

test("a replay held still after a while alone fades, and playing it again wakes", async (t) => {
  const { ctx, st, rest, pass } = resting(t);
  rest.scene("replay");
  await pass(MENU_IDLE);
  rest.cue();
  rest.scene("replaySlow");
  await pass(5);
  assert.equal(st.calm.length, 0, "never while the replay runs");
  rest.scene("replayHeld");
  await pass(1 + MENU_FADE + 1);
  assert.deepEqual(st.calm, [[false, MENU_FADE]], "time alone in the running replay counts");
  assert.equal(ctx.state, "suspended");
  rest.scene("replay");
  await flush();
  assert.equal(ctx.state, "running");
  assert.equal(st.calm.at(-1)[0], true);

  // Paused by the player.
  rest.input();
  rest.scene("replayHeld");
  await pass(MENU_IDLE - 2);
  assert.equal(st.calm.length, 2);
  await pass(3 + MENU_FADE + 1);
  assert.equal(ctx.state, "suspended");
  rest.need();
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

test("a suspend still landing when the context is handed over and back is undone", async (t) => {
  const { ctx, st, rest, pass } = resting(t);
  let land = null;
  ctx.suspend = () => new Promise((r) => (land = () => ((ctx.state = "suspended"), r())));
  rest.scene("pause");
  await pass(PAUSE_FADE + 1);
  assert.ok(rest.asleep && ctx.state === "running");
  st.able = false;
  rest.reset();
  st.able = true;
  rest.resume();
  land();
  await flush();
  assert.equal(ctx.state, "running");

  rest.scene("play");
  rest.scene("pause");
  land = null;
  await pass(PAUSE_FADE + 1);
  assert.ok(land);
  st.able = false;
  rest.reset();
  st.able = true;
  rest.resume();
  st.able = false;
  rest.reset();
  land();
  await flush();
  assert.equal(ctx.state, "suspended", "hidden again, it stays suspended");
});

function gameSound({ context = fakeContext(), ...opts } = {}) {
  const ui = createUiAudio({ store: null, target: null });
  const weight = createWeight(true);
  const ctx = context || opts.ctx;
  const sound = createFpSound({ context, ui, light: true, voices: lightVoices(), bank: { open: sprites(ctx).open, packs: [] } });
  const app = { game: null, state: null, frames: [], pocket: { mode: "set", slow: false, scale: 1 }, paused: false, loopReplay: null, replay: null };
  sound.attach({ app, view: {}, flow: {}, events: createGameEvents(), weight, covered: () => true, menuOpen: () => true, loadingScreen: () => false, lobArmed: () => false });
  return { ctx, ui, sound, a: sound.audio, app };
}
async function passMocked(ctx, sec) {
  for (let i = 0; i < sec * 10; i++) {
    if (ctx.state === "running") ctx.currentTime += 0.1;
    mock.timers.tick(100);
    await flush();
  }
}

test("a press while a resume is pending still unlocks the usual way", async (t) => {
  serve(t);
  const ctx = fakeContext();
  const on = {};
  const listen = (type, fn) => (on[type] ||= []).push(fn);
  const fire = (type) => (on[type] || []).forEach((fn) => fn({ type }));
  globalThis.window = { AudioContext: function () { return ctx; }, requestIdleCallback() {}, addEventListener: listen };
  const prev = globalThis.document;
  globalThis.document = { hidden: false, addEventListener: listen, createElement: () => ({}), head: { append() {} }, querySelector: () => null };
  try {
    const { a, ui, app } = gameSound({ context: null, ctx });
    a.unlock();
    Object.assign(app, { game: { mode: "daily" }, state: handPlay() });
    mock.timers.enable({ apis: ["setTimeout"] });
    app.paused = true;
    a.setPaused(true);
    await passMocked(ctx, PAUSE_LINGER + 1.5);
    assert.equal(ctx.state, "suspended");
    let asked = 0;
    ctx.resume = () => (asked++, new Promise(() => {}));
    fire("keydown");
    a.unlock();
    assert.equal(asked, 0, "asleep in pause, a bare key asks for nothing");
    ui.api.cue("select");
    assert.equal(asked, 1);
    a.unlock();
    assert.equal(asked, 2);
    fire("keydown");
    assert.equal(asked, 3);
    ctx.resume = async () => (ctx.state = "running");
    fire("pointerdown");
    assert.equal(ctx.state, "running");
  } finally {
    mock.timers.reset();
    if (prev === undefined) delete globalThis.document;
    else globalThis.document = prev;
  }
});

test("a game sound asked for while the crowd fades brings it back", async (t) => {
  serve(t, new Set(), { bank: true });
  let ms = 1000;
  t.mock.method(performance, "now", () => ms);
  const { ctx, sound, a } = gameSound();
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    a.unlock();
    sound.tick();
    const level = sound.mixer.amb.gain.value;
    ms += MENU_IDLE * 1000;
    await passMocked(ctx, 1);
    assert.equal(sound.mixer.amb.gain.value, 0, "fading");
    assert.equal(ctx.state, "running");
    a.sfx("snap");
    assert.equal(sound.mixer.amb.gain.value, level);
    await passMocked(ctx, MENU_FADE + 2);
    assert.equal(ctx.state, "running");
  } finally {
    mock.timers.reset();
  }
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
    await pass(PAUSE_LINGER + 1.5);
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
    await pass(PAUSE_LINGER + 1.5);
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

test("the audio buffer stays short at every weight", async (t) => {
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
  assert.deepEqual(asked, ["interactive", "interactive", "interactive"]);
});
