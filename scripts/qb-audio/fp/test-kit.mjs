// Fakes and fixtures for tests of First Person's sound (scripts/qb-polish-audio*.test.js).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createUiAudio } from "../../../qb/fp/js/audio/ui.js";
import { createFpSound } from "../../../qb/fp/js/audio/index.js";
import { createGameEvents, EV } from "../../../qb/js/app/game-events.js";
import { createBank, groupOf } from "../../../qb/fp/js/audio/bank.js";
import { createDirector } from "../../../qb/fp/js/audio/director.js";
import { wireSound } from "../../../qb/js/app/sound-wiring.js";
import { filled } from "../../../qb/fp/js/audio/packs/index.js";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
export const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "qb/audio/manifest.json"), "utf8"));
export const bankIndex = JSON.parse(fs.readFileSync(path.join(ROOT, "qb/fp/audio/bank.json"), "utf8"));
export const tick = () => new Promise((r) => setTimeout(r, 5));
export const CALL = "12 Tight Right, Shift to Bunch, Y Orbit, 6-Jet Long Dig";

export const memory = (init = {}) => {
  const m = new Map(Object.entries(init));
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) };
};

// Just enough Web Audio to run the graph.
export function fakeContext() {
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

export function serve(t, failing = new Set(), { bank = false } = {}) {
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
      if (!bank || failing.has(inPack[1])) return { ok: false, status: 404 };
      if (file === "bank.json") return { ok: true, json: async () => packIndex(inPack[1]) };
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

export function hosted(t) {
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

export const seeded = (x = 11) => () => (x = (x * 16807) % 2147483647) / 2147483647;
export const groups = new Set(Object.keys(bankIndex.clips).map(groupOf));
export const packIndex = (name) => JSON.parse(fs.readFileSync(new URL(`../../../qb/fp/audio/${name}/bank.json`, import.meta.url), "utf8"));
// Every group the game can play, from the old bank or a pack.
export const allGroups = () => new Set([...groups, ...filled().flatMap((p) => Object.keys(packIndex(p.name).clips).map(groupOf))]);
// Whether a source's tag is one of the recorded field sounds.
export const isField = (tag) => tag === "field.mp3" || filled().some((p) => p.kind === "field" && tag === `${p.name}.mp3`);
export const KINDS = ["td", "bigPlay", "firstDown", "complete", "incomplete", "stop", "sack", "int", "fumble", "penaltyOffense", "penaltyDefense", "caught", "missed", "rising"];

export function fakeBank(opts = {}) {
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

// A play by hand: the quarterback in the gun, a receiver and a defender.
export function handPlay() {
  const man = (id, side, x, y) => ({ id, side, x, y, vx: 0, vy: 0, down: 0 });
  const qb = man("qb", "O", 26, 25);
  const wr = man("wr", "O", 40, 30);
  const cb = man("cb", "D", 40, 36);
  return { phase: "presnap", t: 0, los: 30, ballX: 26, down: 1, togo: 10, qb, offense: [qb, wr], defense: [cb], byId: { qb, wr, cb }, events: [], ball: { x: 26, y: 25 }, rushers: [], formDef: { qb: "gun" }, result: null };
}
export function directed() {
  const heard = [];
  const ear = { x: 26, y: 25, inside: true };
  const d = createDirector({ ear, home: () => true, step: () => "step", lift() {}, drop() {}, cut: () => heard.push("cut"), react: (k, o) => heard.push(`${o.again && o.scale ? "again " : ""}crowd.${k}`), play: (c, delay, scale, again) => (c.minor || heard.push(`${again ? "again " : ""}${c.name}`), { id: c.name }) }, { dice: seeded() });
  return { d, heard, ear };
}
export function runPlay(d, s, result) {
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

export async function staged(t, failing = new Set(), { bank = {}, more = {} } = {}) {
  const fetched = serve(t, failing, { bank: true });
  const ctx = fakeContext();
  const ui = createUiAudio({ store: null, target: null });
  const sound = createFpSound({ context: ctx, ui, bank });
  const app = { game: { mode: "daily", road: false, weather: { kind: "rain", mph: 6 } }, state: handPlay(), frames: [], pocket: { mode: "set", slow: false, scale: 1 }, paused: false, loopReplay: null, replay: null };
  const events = createGameEvents();
  wireSound(events, sound.audio, sound.wiring);
  const flow = { loopTape: null };
  sound.attach({ app, view: { x: 26, y: 25, z: 1.9, yaw: Math.PI / 2, mode: "helmet" }, flow, events, covered: () => false, menuOpen: () => false, loadingScreen: () => false, lobArmed: () => false, ...more });
  t.after(() => sound.audio.stopPlayCall());
  await sound.audio.load();
  await sound.ready();
  await tick();
  events.emit(EV.DOWN_START, { down: 1, togo: 10, los: 30, offenseHome: true, noise: 0.4 });
  await tick();
  const cues = () => sound.log.map((e) => e.cue).filter((c) => /^(sfx|crowd)\./.test(c));
  return { ctx, ui, sound, a: sound.audio, app, flow, events, fetched, cues };
}
