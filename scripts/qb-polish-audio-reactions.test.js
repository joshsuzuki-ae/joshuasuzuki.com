// The `reactions` pack: crowd answers from real stadiums, and how they scale
// with the yards a play gained.
import test from "node:test";
import assert from "node:assert/strict";
import { groupOf } from "../qb/fp/js/audio/bank.js";
import { createCrowd, likelyReactions, reactionTo } from "../qb/fp/js/audio/crowd.js";
import { sizeOf } from "../qb/fp/js/audio/reactions-scale.js";
import reactions from "../qb/fp/js/audio/packs/reactions.js";
import { KINDS, bankIndex, fakeBank, fakeContext, groups, packIndex, runPlay, seeded, serve, staged, tick } from "./qb-audio/fp/test-kit.mjs";

const byGroup = (ix) => {
  const out = {};
  for (const [id, c] of Object.entries(ix.clips)) (out[groupOf(id)] ||= []).push(c);
  return out;
};
const mean = (v) => v.reduce((a, b) => a + b, 0) / v.length;

test("the reactions pack keeps the shape of the takes it replaces", () => {
  const ix = packIndex("reactions");
  const sp = ix.sprites.reactions;
  assert.ok(sp.bytes <= 1_300_000 && sp.ch === 1 && sp.sr >= 32000);
  const mine = byGroup(ix);
  const old = byGroup(bankIndex);
  assert.ok(mine["react.ooh"]);
  assert.ok(!mine["react.groan"], "groans keep the old takes");
  const first = Object.values(ix.clips).sort((a, b) => a.s - b.s)[0];
  assert.ok(first.s + first.d > 4, "a long clip leads the sprite");
  for (const [g, takes] of Object.entries(mine)) {
    assert.ok(g.startsWith("react.") && groups.has(g), `${g} replaces a reaction`);
    assert.ok(takes.length >= 2 && takes.length <= 4, `${g} has 2-4 takes`);
    const was = mean(old[g].map((c) => c.d));
    for (const c of takes) {
      assert.ok(Math.abs(c.d - was) < was * 0.25, `${g} lasts ${c.d}s`);
      if (g === "react.rise") assert.ok(Math.abs(c.hit - 2.5) < 0.1);
      else assert.ok(c.hit >= 0.3 && c.hit <= 0.8, `${g} peaks at ${c.hit}`);
      assert.ok(Math.abs(c.gain || 0) <= 3);
    }
  }
  const likely = new Set([...likelyReactions({ offenseHome: true }), ...likelyReactions({ offenseHome: false, down: 3 })]);
  for (const g of Object.keys(mine)) assert.ok(likely.has(g), `${g} is warmed ahead`);
});

async function crowdWith(t, failing) {
  serve(t, failing, { bank: true });
  const { bank } = fakeBank({ packs: [reactions] });
  assert.equal(await bank.load("stadium"), true);
  const ctx = fakeContext();
  const heard = [];
  const crowd = createCrowd(ctx, ctx.destination, bank, { dice: seeded(), log: (cue, o) => heard.push({ cue, ...o }) });
  crowd.setSituation({ down: 1, togo: 10, offenseHome: true, phase: "live" });
  crowd.start();
  return { bank, ctx, crowd, heard };
}

test("reactions play from the pack", async (t) => {
  const { bank, ctx, crowd, heard } = await crowdWith(t, new Set());
  assert.ok(bank.takes("react.ooh").every((c) => c.sprite === "reactions"));
  assert.ok(crowd.react("incomplete"));
  await bank.idle();
  await tick();
  assert.deepEqual(heard.find((e) => e.cue === "crowd.incomplete"), { cue: "crowd.incomplete", shots: "ooh", pack: "reactions" });
  assert.equal(ctx.sources.filter((s) => !s.loop).length, 2);
});

test("a pack that fails to load leaves the old reactions", async (t) => {
  const { bank, ctx, crowd, heard } = await crowdWith(t, new Set(["reactions"]));
  assert.ok(bank.takes("react.ooh").every((c) => c.sprite === "stadium"));
  assert.ok(crowd.react("incomplete"));
  await bank.idle();
  await tick();
  assert.deepEqual(heard.find((e) => e.cue === "crowd.incomplete"), { cue: "crowd.incomplete", shots: "ooh" });
  assert.equal(ctx.sources.filter((s) => !s.loop).length, 2);
});

test("the crowd answers a longer gain more and a loss more than a short gain", () => {
  const gain = (k, yards, how = "complete") => reactionTo(k, { offenseHome: true, down: 3, yards, how }).shots[0].gain;
  assert.ok(gain("complete", 1) < gain("complete", 8) && gain("complete", 8) < gain("complete", 15));
  assert.ok(gain("complete", 6, "scramble") > gain("complete", 6));
  assert.ok(gain("firstDown", 2) < gain("firstDown", 16));
  assert.ok(gain("bigPlay", 20) < gain("bigPlay", 50));
  assert.ok(gain("stop", -5) > gain("stop", 6));
  for (const k of KINDS) {
    assert.equal(sizeOf(k, {}), 1, "unknown yards change nothing");
    for (const yards of [-20, -5, 0, 1, 7, 19, 25, 99]) for (const how of ["complete", "run", "scramble", "sack"]) {
      const db = 20 * Math.log10(sizeOf(k, { yards, how }));
      assert.ok(db > -3.5 && db < 2, `${k} ${yards} ${how}: ${db} dB`);
    }
  }
  assert.equal(sizeOf("td", { yards: 60 }), 1);
});

test("a finished play in the game draws a reaction from the pack", async (t) => {
  const { ctx, sound, app } = await staged(t);
  sound.tick();
  runPlay(sound.stage.director, app.state, { kind: "incomplete", yards: 0, why: "incomplete" });
  for (let i = 0; i < 30; i++) {
    ctx.currentTime += 0.05;
    sound.stage.tick(0.05);
  }
  await tick();
  const got = sound.log.find((e) => e.cue === "crowd.incomplete");
  assert.ok(got, sound.log.map((e) => e.cue).join());
  assert.equal(got.pack, "reactions");
});
