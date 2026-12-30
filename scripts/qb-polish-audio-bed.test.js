// The `bed` pack: longer stadium loops from more than one stadium.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { groupOf } from "../qb/fp/js/audio/bank.js";
import { createCrowd } from "../qb/fp/js/audio/crowd.js";
import { bedLevels, createBed } from "../qb/fp/js/audio/crowd-bed.js";
import bed from "../qb/fp/js/audio/packs/bed.js";
import { bankIndex, fakeBank, fakeContext, packIndex, seeded, serve, staged, tick } from "./qb-audio/fp/test-kit.mjs";

const BEDS = ["bed.murmur", "bed.excite", "bed.roar"];
const of = (ix, g) => Object.entries(ix.clips).filter(([id]) => groupOf(id) === g).map(([, c]) => c);
const total = (ix) => BEDS.flatMap((g) => of(ix, g)).reduce((a, c) => a + c.d, 0);
const ear = { x: 26.67, y: 20, z: 1.9, yaw: Math.PI / 2, inside: true };

test("the bed pack holds longer loops inside its budget", () => {
  const ix = packIndex("bed");
  const sp = ix.sprites.bed;
  assert.ok(sp.bytes <= 1_300_000 && sp.ch === 1 && sp.sr >= 32000);
  assert.ok(Object.keys(ix.clips).every((id) => BEDS.includes(groupOf(id))));
  for (const g of BEDS) {
    const takes = of(ix, g);
    assert.equal(takes.length, 2, `${g} has a loop for each side`);
    assert.ok(takes.every((c) => c.loop && Math.abs(c.gain || 0) <= 2));
    assert.ok(Math.abs(takes[0].d - takes[1].d) >= 2, `${g}'s two loops drift apart`);
    assert.ok(Math.min(...takes.map((c) => c.d)) > Math.min(...of(bankIndex, g).map((c) => c.d)), `${g} is longer`);
  }
  // The game holds each sprite decoded at its own rate, gaps included.
  const end = Math.max(...Object.values(ix.clips).map((c) => c.s + c.d)) + 0.6;
  const held = end * sp.sr * 4 - total(bankIndex) * bankIndex.sprites.stadium.sr * 4;
  assert.ok(held <= 6e6, `at most 6 MB more decoded (${held})`);
  const sources = JSON.parse(fs.readFileSync(new URL("./qb-audio/fp/packs/bed/sources.json", import.meta.url), "utf8"));
  assert.ok(new Set(Object.values(sources).map((s) => s.author)).size >= 2, "more than one stadium");
});

async function crowdWith(t, failing) {
  serve(t, failing, { bank: true });
  const { bank } = fakeBank({ packs: [bed] });
  assert.equal(await bank.load("stadium"), true);
  const ctx = fakeContext();
  const heard = [];
  const crowd = createCrowd(ctx, ctx.destination, bank, { dice: seeded(), log: (cue, o) => heard.push({ cue, ...o }) });
  crowd.setSituation({ down: 1, togo: 10, offenseHome: true, phase: "live" });
  crowd.start();
  crowd.start();
  for (let i = 0; i < 5; i++) {
    ctx.currentTime += 1;
    crowd.tick({ ...ear, yaw: i });
  }
  return { bank, ctx, heard, loops: ctx.sources.filter((s) => s.loop) };
}

test("the beds play from the pack and say so once", async (t) => {
  const { bank, heard, loops } = await crowdWith(t, new Set());
  for (const g of BEDS) assert.ok(bank.takes(g).every((c) => c.sprite === "bed" && c.buf));
  assert.equal(loops.length, 6);
  const lens = loops.map((s) => Math.round((s.loopEnd - s.loopStart) * 10) / 10).sort();
  assert.deepEqual(lens, Object.values(packIndex("bed").clips).map((c) => c.d).sort());
  assert.deepEqual(heard, [{ cue: "bed", takes: 6, pack: "bed" }]);
});

test("the beds play when the pack arrives while the old ones decode", async (t) => {
  serve(t, new Set(), { bank: true });
  const get = globalThis.fetch;
  let arrive;
  const late = new Promise((r) => (arrive = r));
  globalThis.fetch = async (url) => {
    if (String(url).endsWith("/bed.mp3")) await late;
    return get(url);
  };
  const open = async () => ({
    async clip() {
      arrive();
      await tick();
      return { buf: { numberOfChannels: 1, length: 100, sampleRate: 100 }, s: 0.02 };
    },
  });
  const { bank } = fakeBank({ packs: [bed], open });
  assert.equal(await bank.load("stadium"), true);
  for (const g of BEDS) assert.ok(bank.takes(g).every((c) => c.sprite === "bed" && c.buf), g);
});

test("a pack that fails to load leaves the old beds", async (t) => {
  const { bank, heard, loops } = await crowdWith(t, new Set(["bed"]));
  for (const g of BEDS) assert.ok(bank.takes(g).every((c) => c.sprite === "stadium" && c.buf));
  assert.equal(loops.length, 6);
  assert.deepEqual(heard, [{ cue: "bed", takes: 6 }]);
});

test("an empty bank starts no bed and logs nothing", () => {
  const ctx = fakeContext();
  const heard = [];
  const b = createBed(ctx, ctx.destination, { takes: () => [] }, { log: (c) => heard.push(c) });
  assert.equal(b.start(ear), false);
  b.apply({ energy: 0.5, murmur: 0.6, seconds: 1 });
  b.setRate(0.8);
  b.tick(ear);
  assert.deepEqual(heard, []);
  assert.equal(bedLevels(0).roar, 0);
  assert.ok(bedLevels(1).roar > bedLevels(0.6).roar);
});

test("the game starts the stadium from the pack", async (t) => {
  const { sound } = await staged(t);
  sound.tick();
  const got = sound.log.filter((e) => e.cue === "bed");
  assert.equal(got.length, 1, sound.log.map((e) => e.cue).join());
  assert.equal(got[0].pack, "bed");
});
