// The pads pack (qb/fp/js/audio/packs/pads.js): tackles, sacks and line contact.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { groupOf } from "../qb/fp/js/audio/bank.js";
import pads from "../qb/fp/js/audio/packs/pads.js";
import { SOUNDS } from "../qb/fp/js/audio/field.js";
import { ROOT, fakeBank, groups, packIndex, runPlay, serve, staged } from "./qb-audio/fp/test-kit.mjs";

const MINE = ["hit", "hitHeavy", "hitLight", "clash", "scuffle", "sack"];
const ix = packIndex("pads");
const takes = (g) => Object.entries(ix.clips).filter(([id]) => groupOf(id) === g).map(([, c]) => c);
const mean = (g, f) => takes(g).reduce((a, c) => a + f(c), 0) / takes(g).length;

test("the pads pack holds several takes of each contact sound within budget", () => {
  const sp = ix.sprites.pads;
  assert.equal(sp.sr, 44100);
  assert.equal(sp.ch, 1);
  assert.ok(sp.bytes <= 400_000, `${sp.bytes} bytes`);
  assert.deepEqual([...new Set(Object.keys(ix.clips).map(groupOf))].sort(), [...MINE].sort());
  const end = Math.max(...Object.values(ix.clips).map((c) => c.s + c.d));
  assert.ok(end <= 21, `${end} s of audio`);
  for (const g of MINE) {
    assert.ok(groups.has(g), `${g} has old takes to fall back on`);
    assert.ok(takes(g).length >= 3 && takes(g).length <= 6, g);
  }
  for (const [id, c] of Object.entries(ix.clips)) {
    assert.ok(c.hit >= 0.002 && c.hit <= 0.005, `${id} hits at once`);
    assert.ok(Math.abs(c.gain || 0) <= 6, `${id} gain`);
  }
  assert.deepEqual(pads.sounds, {}, "the old takes keep their levels");
});

test("heavier contact is longer and louder", () => {
  const len = (g) => mean(g, (c) => c.d);
  assert.ok(len("hitLight") < len("hit") && len("hit") < len("hitHeavy") && len("hit") < len("sack"));
  assert.ok(SOUNDS.hitLight.level < SOUNDS.hit.level && SOUNDS.hit.level < SOUNDS.hitHeavy.level && SOUNDS.hit.level < SOUNDS.sack.level);
  assert.ok(len("hit") >= 0.3 && len("hitHeavy") <= 0.8 && len("sack") <= 0.8);
});

test("every recording the pack uses is credited", () => {
  const sources = JSON.parse(fs.readFileSync(path.join(ROOT, "scripts/qb-audio/fp/packs/pads/sources.json"), "utf8"));
  const credits = fs.readFileSync(path.join(ROOT, "qb/fp/audio/pads/CREDITS.md"), "utf8");
  for (const s of Object.values(sources)) assert.ok(credits.includes(s.url), s.url);
});

test("contact plays from the pack and the body fall from the old bank", async (t) => {
  serve(t, new Set(), { bank: true });
  const { bank } = fakeBank({ packs: [pads] });
  assert.equal(await bank.load("field"), true);
  for (const g of MINE) assert.ok(bank.takes(g).every((c) => c.sprite === "pads"), g);
  assert.ok(bank.takes("bodyfall").every((c) => c.sprite === "field"));
});

test("a clash and a tackle are logged from the pack", async (t) => {
  const { sound, app } = await staged(t);
  const d = sound.stage.director;
  const frames = runPlay(d, app.state, { kind: "complete", yards: 12, catcher: "wr", by: "cb" });
  for (let i = 0; i < 60; i++) d.tick({ s: app.state, frames, dt: 1 / 60, ready: true });
  const hit = sound.log.find((e) => /^sfx\.hit/.test(e.cue));
  assert.ok(hit && hit.pack === "pads", JSON.stringify(hit));
  assert.equal(sound.log.find((e) => e.cue === "sfx.clash")?.pack, "pads");
  const fall = sound.log.find((e) => e.cue === "sfx.bodyfall");
  assert.ok(fall && !fall.pack);
});

test("a sack is logged from the pack", async (t) => {
  const { sound, app } = await staged(t);
  runPlay(sound.stage.director, app.state, { kind: "sack", by: "cb", yards: -6 });
  const sack = sound.log.find((e) => e.cue === "sfx.sack");
  assert.ok(sack && sack.pack === "pads", JSON.stringify(sack));
});

test("without the pack the old contact sounds play", async (t) => {
  const { sound, app } = await staged(t, new Set(["pads"]));
  runPlay(sound.stage.director, app.state, { kind: "sack", by: "cb", yards: -6 });
  const sack = sound.log.find((e) => e.cue === "sfx.sack");
  assert.ok(sack && sack.take.startsWith("sack.") && !sack.pack, JSON.stringify(sack));
});
