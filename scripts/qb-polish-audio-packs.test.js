// Packs of recordings (qb/fp/js/audio/packs/): how they join the bank, and
// that every shipped pack is whole, licensed and credited.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { groupOf } from "../qb/fp/js/audio/bank.js";
import { indexMp3 } from "../qb/fp/js/audio/voice-cache.js";
import { PACKS, filled } from "../qb/fp/js/audio/packs/index.js";
import { SOUNDS } from "../qb/fp/js/audio/field.js";
import { TRANSITIONS, isCue } from "../qb/fp/js/audio/synth.js";
import { createUiAudio } from "../qb/fp/js/audio/ui.js";
import { createFpSound } from "../qb/fp/js/audio/index.js";
import { createGameEvents } from "../qb/js/app/game-events.js";
import { ROOT, bankIndex, fakeBank, fakeContext, handPlay, packIndex, runPlay, serve } from "./qb-audio/fp/test-kit.mjs";

const FREE = /^https?:\/\/creativecommons\.org\/publicdomain\/(zero|mark)\/1\.0\/?$/;
const BY = /^https?:\/\/creativecommons\.org\/licenses\/by\/(2\.0|2\.5|3\.0|4\.0)\/?$/;
const bare = (u) => u.replace(/^https?:\/\/(www\.)?/, "").replace(/\/+$/, "");

function pack(name, kind, ids, more = {}) {
  const clips = Object.fromEntries(ids.map((id, i) => [id, { sprite: name, s: 0.2 + i, d: 0.5, hit: 0.01, gain: 6 }]));
  return { name, kind, index: () => `x/${name}/bank.json`, sprite: () => `x/${name}/${name}.mp3`, clips, ...more };
}
function servePacks(t, packs, failing = new Set()) {
  const fetched = serve(t, failing, { bank: true });
  const inner = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const m = String(url).match(/^x\/([^/]+)\/(.+)$/);
    if (!m) return inner(url);
    fetched.push(m[2]);
    if (failing.has(m[1])) return { ok: false, status: 503 };
    const p = packs.find((q) => q.name === m[1]);
    if (m[2] === "bank.json") return { ok: true, json: async () => ({ sprites: { [p.name]: { marker: 0.05 } }, clips: p.clips }) };
    return { ok: true, arrayBuffer: async () => ({ tag: m[2], byteLength: 10 }) };
  };
  return fetched;
}

test("a pack replaces whole groups and leaves the rest", async (t) => {
  const packs = [pack("one", "field", ["catch.1", "catch.2", "extra.1"])];
  servePacks(t, packs);
  const { bank } = fakeBank({ packs });
  assert.equal(await bank.load("field"), true);
  assert.deepEqual(bank.takes("catch").map((c) => c.sprite), ["one", "one"]);
  assert.ok(Math.abs(bank.pick("catch").gain - 2) < 0.01);
  assert.ok(bank.knows("extra") && bank.takes("snap")[0].sprite === "field");
  assert.ok(bank.has("field"));
});

test("without its pack a group keeps its old takes", async (t) => {
  const packs = [pack("one", "field", ["catch.1"])];
  servePacks(t, packs, new Set(["one"]));
  const { bank } = fakeBank({ packs });
  assert.equal(await bank.load("field"), true);
  assert.equal(bank.takes("catch")[0].sprite, "field");
});

test("packs that cover the old sprite spare its download", async (t) => {
  const ids = Object.keys(bankIndex.clips).filter((id) => bankIndex.clips[id].sprite === "stadium");
  const packs = [pack("all", "stadium", ids)];
  const failing = new Set();
  const fetched = servePacks(t, packs, failing);
  const { bank } = fakeBank({ packs });
  assert.equal(await bank.load("stadium"), true);
  assert.ok(!fetched.includes("stadium.mp3"));
  assert.equal(bank.takes("bed.murmur")[0].sprite, "all");
  failing.add("all");
  const other = fakeBank({ packs }).bank;
  assert.equal(await other.load("stadium"), true);
  assert.equal(other.takes("bed.murmur")[0].sprite, "stadium");
});

test("a download that stalls or comes up short fails", async (t) => {
  const packs = [pack("one", "field", ["catch.1"])];
  servePacks(t, packs);
  const inner = globalThis.fetch;
  globalThis.fetch = (url) => (String(url).endsWith("one.mp3") ? new Promise(() => {}) : inner(url));
  const { bank } = fakeBank({ packs, patience: 30 });
  assert.equal(await bank.load("field"), true);
  assert.equal(bank.takes("catch")[0].sprite, "field");
  globalThis.fetch = async (url) => (String(url).endsWith("field.mp3") ? { ok: true, arrayBuffer: async () => new ArrayBuffer(1000) } : inner(url));
  assert.equal(await fakeBank().bank.load("field"), false);
});

test("a pack may choose another sound and keeps the log's name", async (t) => {
  const packs = [pack("one", "field", ["extra.1"], { choose: (name) => (name === "catch" ? "extra" : null) })];
  SOUNDS.extra = { level: 0, carry: "play", rank: 3, vary: 0, or: "catch" };
  t.after(() => delete SOUNDS.extra);
  servePacks(t, packs);
  const ctx = fakeContext();
  const sound = createFpSound({ context: ctx, ui: createUiAudio({ store: null, target: null }), bank: { packs } });
  const app = { game: { mode: "daily" }, state: handPlay(), frames: [], pocket: { mode: "set", slow: false, scale: 1 }, paused: false, loopReplay: null, replay: null };
  const flow = { loopTape: null, tape: null };
  sound.attach({ app, view: { x: 26, y: 25, z: 1.9, yaw: Math.PI / 2, mode: "helmet" }, flow, events: createGameEvents(), covered: () => false, menuOpen: () => false, loadingScreen: () => false, lobArmed: () => false });
  await sound.audio.load();
  await sound.ready();
  runPlay(sound.stage.director, app.state, { kind: "complete", yards: 12, catcher: "wr", by: "cb" });
  const got = sound.log.find((e) => e.cue === "sfx.catch");
  assert.ok(got && got.as === "extra" && got.pack === "one" && got.take === "extra.1");
  // Dragging a held teach tape is silent.
  const replays = () => sound.log.filter((e) => e.cue.startsWith("replay.") && e.take).length;
  app.replay = { holdUntil: Infinity };
  flow.tape = { t: 0, holding: true };
  for (let i = 0; i < 120; i++) {
    flow.tape.t = i / 60;
    sound.stage.tick(1 / 60);
  }
  assert.equal(replays(), 0);
});

test("recorded interface cues play in place of drawn ones", async (t) => {
  const packs = [pack("menu", "ui", ["ui.select.1"], { levels: { select: -6 } })];
  servePacks(t, packs);
  const ctx = fakeContext();
  const ui = createUiAudio({ store: null, target: null });
  const sound = createFpSound({ context: ctx, ui, bank: { packs } });
  await sound.audio.load();
  await sound.ready();
  const n = ctx.sources.length;
  assert.ok(ui.api.cue("select"));
  assert.equal(ctx.sources[n].buffer.tag, "menu.mp3");
  assert.ok(ui.api.cue("back"));
  assert.equal(ctx.sources[n + 1].buffer.tag, undefined);
});

test("every shipped pack is whole, licensed and credited", () => {
  const owner = new Map();
  assert.equal(new Set(PACKS.map((p) => p.name)).size, PACKS.length);
  for (const p of filled()) {
    const dir = path.join(ROOT, "qb/fp/audio", p.name);
    assert.ok(["field", "stadium", "ui"].includes(p.kind), p.name);
    assert.ok(p.index().endsWith(`/fp/audio/${p.name}/bank.json`) && p.sprite().endsWith(`/fp/audio/${p.name}/${p.name}.mp3`), p.name);
    const ix = packIndex(p.name);
    const sp = ix.sprites[p.name];
    const raw = fs.readFileSync(path.join(dir, sp.url));
    const mp3 = indexMp3(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
    assert.ok(mp3 && mp3.rate === sp.sr, `${p.name} is one plain MP3 stream`);
    assert.equal(raw.byteLength, sp.bytes, `${p.name} is whole`);
    const mine = new Set();
    for (const [id, c] of Object.entries(ix.clips)) {
      assert.equal(c.sprite, p.name, id);
      assert.ok(c.d > 0 && c.s + c.d <= mp3.count * mp3.per, `${id} lies inside its sprite`);
      assert.ok(c.loop || (c.hit >= 0 && c.hit <= c.d), `${id} hit`);
      mine.add(groupOf(id));
    }
    for (const g of mine) {
      assert.ok(!owner.has(g), `${g} is in ${owner.get(g)} and ${p.name}`);
      owner.set(g, p.name);
      if (g.startsWith("ui.")) assert.ok(isCue(g.slice(3)) || TRANSITIONS.includes(g.slice(3)), `${g} names no cue`);
      else if (p.kind === "field") assert.ok(SOUNDS[g], `${g} is not in SOUNDS`);
    }
    const credits = fs.readFileSync(path.join(dir, "CREDITS.md"), "utf8");
    const list = path.join(ROOT, "scripts/qb-audio/fp/packs", p.name, "sources.json");
    const sources = fs.existsSync(list) ? Object.values(JSON.parse(fs.readFileSync(list, "utf8"))) : [];
    for (const [, url] of credits.matchAll(/\]\((https?:[^)]+)\)/g)) assert.ok(FREE.test(url) || BY.test(url) || sources.some((s) => s.url === url), `${url} is not in ${p.name}'s sources`);
    for (const s of sources) {
      assert.ok(FREE.test(s.license_url) || BY.test(s.license_url), `${s.url}: ${s.license_url}`);
      if (!BY.test(s.license_url) || !credits.includes(s.url)) continue;
      assert.ok((p.credits || []).some((l) => l.includes(s.author) && l.includes(bare(s.url)) && l.includes(bare(s.license_url))), `${s.url} needs a line in ${p.name}'s credits`);
    }
    for (const l of p.credits || []) assert.ok(!/https?:\/\//.test(l) && /^[^:]{2,48}:\s+\S/.test(l), l);
  }
});

test("the sound code keeps to what First Person's source may hold", () => {
  const dir = path.join(ROOT, "qb/fp/js/audio");
  for (const f of fs.readdirSync(dir, { recursive: true }).filter((n) => n.endsWith(".js"))) {
    const src = fs.readFileSync(path.join(dir, f), "utf8");
    assert.doesNotMatch(src, /https?:\/\/|getContext\(|eyesUp|gfx\/weather|\.[r]ng\b|Madden/, f);
    assert.doesNotMatch(src, /^\s*\/\/.*(new URL\(|import\.meta)/m, `${f}: the bundler reads these in comments`);
    assert.doesNotMatch(src, /from "[^"]*\/gfx\//, `${f} would load the new renderer`);
  }
});
