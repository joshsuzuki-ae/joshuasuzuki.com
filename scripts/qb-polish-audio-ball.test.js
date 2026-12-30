// The ball pack (qb/fp/js/audio/packs/ball.js) and the kicks that use it.
import test from "node:test";
import assert from "node:assert/strict";
import { groupOf } from "../qb/fp/js/audio/bank.js";
import { SOUNDS } from "../qb/fp/js/audio/field.js";
import { kickSound, playKick } from "../qb/fp/js/audio/kicks.js";
import ball from "../qb/fp/js/audio/packs/ball.js";
import { groups, packIndex, runPlay, staged } from "./qb-audio/fp/test-kit.mjs";

const last = (sound, cue) => sound.log.findLast((e) => e.cue === cue);

function miss({ sound, app }) {
  const d = sound.stage.director;
  const frames = runPlay(d, app.state, { kind: "incomplete", why: "overthrown", yards: 0 });
  for (let i = 0; i < 150; i++) d.tick({ s: app.state, frames, dt: 1 / 60, ready: true });
  return d.cues.filter((c) => c.name === "bounce");
}

test("the ball pack has three to five takes a sound and fits its budget", () => {
  const ix = packIndex("ball");
  const count = {};
  let secs = 0;
  for (const [id, c] of Object.entries(ix.clips)) {
    count[groupOf(id)] = (count[groupOf(id)] || 0) + 1;
    secs += c.d;
    assert.ok(c.hit >= 0.002 && c.hit <= 0.005, `${id} lands at once`);
  }
  for (const g of ["kick", "punt", "bounce", "bounceSoft"]) assert.ok(count[g] >= 3 && count[g] <= 5, g);
  assert.ok(ix.sprites.ball.bytes <= 300_000 && secs <= 12);
  assert.equal(ix.sprites.ball.sr, 44100);
  assert.equal(ix.sprites.ball.ch, 1);
  for (const g of Object.keys(ball.sounds)) assert.ok(groups.has(SOUNDS[g].or), `${g} falls back to an old sound`);
});

test("a punt has its own sound and every kick is logged as a kick", async (t) => {
  const { ctx, sound, a, cues } = await staged(t);
  for (const kind of ["fg", "pat", "kickoff", "onside", "punt"]) {
    ctx.currentTime += 1;
    a.kick(kind);
    const e = last(sound, "sfx.kick");
    assert.equal(e.pack, "ball");
    assert.equal(e.kind, kind);
    assert.equal(groupOf(e.take), kind === "punt" ? "punt" : "kick");
  }
  a.kick();
  a.sfx("bounce");
  assert.deepEqual(cues().slice(-2), ["sfx.kick", "sfx.bounce"]);
  assert.equal(groupOf(last(sound, "sfx.kick").take), "kick");
  assert.equal(last(sound, "sfx.bounce").pack, "ball");
});

test("later bounces of a loose ball are the lighter ones", async (t) => {
  const k = await staged(t);
  const hits = miss(k);
  assert.ok(hits.length >= 2);
  assert.equal(groupOf(hits[0].clip.id), "bounce");
  for (const h of hits.slice(1)) assert.equal(groupOf(h.clip.id), "bounceSoft");
  assert.equal(last(k.sound, "sfx.bounce").pack, "ball");
  assert.equal(ball.choose("catch", { nth: 1 }, {}), null);
  assert.equal(ball.choose("bounce", {}, {}), null);
});

test("without the pack the old kicks and bounces play", async (t) => {
  const k = await staged(t, new Set(["ball"]));
  k.a.kick("punt");
  const e = last(k.sound, "sfx.kick");
  assert.equal(groupOf(e.take), "kick");
  assert.equal(e.pack, undefined);
  const hits = miss(k);
  assert.ok(hits.length >= 2);
  for (const h of hits) assert.equal(h.clip.sprite, "field");
});

test("kicks work with no game and leave later sounds alone", () => {
  const heard = [];
  const sound = (name, o) => (heard.push(name), { len: 0.2, ...o });
  const bank = { knows: (g) => g === "kick" || g === "punt" };
  assert.equal(playKick("punt", { sound, bank, game: null }), true);
  assert.equal(playKick("onside", { sound, bank, game: null }), true);
  assert.deepEqual(heard, ["punt", "kick"], "one sound a kick, none scheduled after");
  assert.equal(kickSound("bounce", "onside", 0, { delay: 0.25, pan: 0, gain: 1 }, { sound, bank, game: null }), undefined);
  assert.equal(playKick("fg", { sound, bank: { knows: () => false }, game: null }), false);
});
