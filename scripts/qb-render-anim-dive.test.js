"use strict";

// Defenders getting up after a missed tackle (qb/gfx/anim/layers/pursuit/rise.js).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const qb = path.join(__dirname, "..", "qb");
const load = (file) => import(pathToFileURL(path.join(qb, file)).href);
const bytes = (file) => { const b = fs.readFileSync(path.join(qb, file)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };

const mods = {};
let env;
test.before(async () => {
  const files = {
    core: "gfx/anim/core.js", cap: "js/gameday/captured.js", gltf: "gfx/anim/gltf.js", themes: "js/render/teams.js",
    lib: "gfx/anim/locomotion/library.js", plays: "../scripts/gfx-preview/plays.js", rise: "gfx/anim/layers/pursuit/rise.js",
  };
  await Promise.all(Object.entries(files).map(async ([k, f]) => (mods[k] = await load(f))));
  const builds = mods.core.describeBuilds({ receiver: await mods.gltf.parseGlb(bytes("gfx/anim/assets/receiver_lod1.glb"), false) }, mods.lib.parseLibrary(bytes("gfx/anim/locomotion/assets/locomotion.bin")));
  const theme = mods.themes.resolveTheme({ playbook: "reid", seedKey: "dive", kickoff: "day", weather: { kind: "clear" } });
  env = { clips: mods.cap.parseClips(bytes("js/gameday/assets/mocap.bin")), theme, builds };
});

const core = (o = {}) => mods.core.createCore({ ...env, layers: ["pursuit"], ...o });
const snap = (id) => {
  const P = mods.plays.PLAYS.find((p) => p.id === id);
  return mods.plays.createPlay(JSON.parse(fs.readFileSync(path.join(qb, `data/first-snaps/${P.date}.json`), "utf8")), { ...P, pre: 0.05 });
};
function show(c, state, more = {}) {
  let now = 1, cut = true, d = null;
  const v = {
    get d() { return d; },
    frame(dt, extra) { now += dt; d = c.update({ state, theme: env.theme, now, lead: 0, cut, ...more, ...extra }); cut = false; return d; },
  };
  v.frame(0);
  return v;
}
function tapeAt(play, sec, held = false) {
  const n = play.frames.length, x = Math.max(0, Math.min(n - 1, sec * 60 - 1)), i = Math.floor(x), f = play.frames[i];
  play.show(i);
  return { t: (x + 1) / 60, step: i, fraction: x - i, phase: ["live", "air", "yac", "dead"][f[f.length - 1]] || "live", holding: held, paused: held, duration: n / 60 };
}
const man = (d, id) => d.men.find((m) => m.id === id);
const sane = (c, d) => {
  assert.deepEqual(c.layerErrors.map((e) => String(e.err && e.err.stack)), []);
  for (const m of d.men) assert.ok(m.fk.gp.every(Number.isFinite) && m.pose.q.every(Number.isFinite), `${m.id} has a bad pose`);
};
const head = (m) => m.fk.gp[19];

// The "tackle" snap has a defender miss early enough to get up again.
function diver() {
  const p = snap("tackle"), s = p.state, all = [...s.offense, ...s.defense];
  p.finish();
  for (let j = 0; j < all.length; j++) {
    if (all[j].side !== "D") continue;
    const a = p.frames.findIndex((f) => f[j * 7 + 5] > 0), b = a < 0 ? -1 : p.frames.findIndex((f, i) => i > a && !(f[j * 7 + 5] > 0));
    if (b > 0 && p.frames.length - b > 60) return { p, s, id: all[j].id, down: (a + 1) / 60, up: (b + 1) / 60 };
  }
  throw new Error("no missed tackle in the snap");
}
// Shows the tape of that snap.
function tape(c, D, more = {}) {
  let now = 5, cut = true, d;
  return (t, held = false, extra = {}) => {
    d = c.update({ state: D.s, theme: env.theme, now: (now += 1 / 60), lead: 0, replay: true, cut, tape: tapeAt(D.p, t, held), ...more, ...extra });
    cut = false;
    return d;
  };
}
function rise(c, D, dt, more) {
  const at = tape(c, D, more), out = [];
  for (let t = D.down - 0.2; t < D.up + 1.1; t += dt) {
    const d = at(t), m = man(d, D.id);
    out.push({ t: t - D.up, h: head(m), done: !m.getUp && m.legs === 1, low: Math.min(m.fk.gp[43], m.fk.gp[73]) });
    if (out.length % 10 === 0) sane(c, d);
  }
  return out;
}
const near = (r, t) => r.reduce((a, b) => (Math.abs(b.t - t) < Math.abs(a.t - t) ? b : a));

test("a defender who missed a tackle gets up over most of a second", () => {
  const D = diver();
  for (const [more, dt] of [[{}, 1 / 30], [{ scale: 1.75, ballScale: 1.5 }, 1 / 20], [{ scale: 1.14 }, 1 / 60]]) {
    const was = rise(core({ layers: [] }), D, dt, more), now = rise(core(), D, dt, more);
    const low = near(now, -0.05).h, high = near(was, 0.5).h, gain = high - low;
    assert.ok(gain > 0.5, `he was down (${gain.toFixed(2)})`);
    assert.ok(Math.abs(near(was, -0.05).h - low) < 0.02, "the fall is as it was");
    const share = (near(now, 0.35).h - low) / gain;
    assert.ok(share > 0.1 && share < 0.7, `part way up after 0.35 s (${share.toFixed(2)})`);
    const end = near(now, 1.05);
    assert.ok(end.done && (end.h - low) / gain > 0.6, "up after a second");
    for (const r of now) if (r.t > 0) assert.ok(r.low > 0, "feet stay above the turf");
  }
});

test("a scrub or a cut drops the get-up", () => {
  const D = diver(), c = core(), at = tape(c, D);
  let d;
  for (let t = D.down - 0.1; t < D.up + 0.2; t += 1 / 30) d = at(t);
  assert.ok(man(d, D.id).getUp > 0.5);
  d = at(D.up + 0.3, true);
  sane(c, d);
  d = at(D.down - 0.5, true);
  sane(c, d);
  assert.ok(!man(d, D.id).getUp);
  d = at(D.up + 0.2, false, { cut: true });
  sane(c, d);
  assert.ok(!man(d, D.id).getUp);
  assert.equal(man(d, D.id).legs, 1);
});

test("an ordinary tackle and its get-up are left as they were", () => {
  const p = snap("pass"), s = p.state, c = core({ layers: [] }), v = show(c, s), R = mods.rise.createRise();
  while (!p.over) p.tick();
  const F = { play: s };
  let down = 0;
  for (let i = 0; i < 100; i++) {
    const d = v.frame(1 / 20);
    R.frame(F, 1 / 20);
    for (const m of d.men) {
      if (m.it.p.side !== "D") continue;
      if (m.intent.down) down++;
      const was = JSON.stringify(m.intent);
      R.intent(m, F, !i); R.src(m);
      assert.equal(JSON.stringify(m.intent), was);
      assert.ok(!m.getUp);
    }
  }
  assert.ok(down > 0, "the tackler went down");
});
