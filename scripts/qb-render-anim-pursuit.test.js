"use strict";

// Defenders closing on the ball carrier (qb/gfx/anim/layers/pursuit.js).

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
    lib: "gfx/anim/locomotion/library.js", plays: "../scripts/gfx-preview/plays.js", pursuit: "gfx/anim/layers/pursuit.js",
  };
  await Promise.all(Object.entries(files).map(async ([k, f]) => (mods[k] = await load(f))));
  const builds = mods.core.describeBuilds({ receiver: await mods.gltf.parseGlb(bytes("gfx/anim/assets/receiver_lod1.glb"), false) }, mods.lib.parseLibrary(bytes("gfx/anim/locomotion/assets/locomotion.bin")));
  const theme = mods.themes.resolveTheme({ playbook: "reid", seedKey: "pursuit", kickoff: "day", weather: { kind: "clear" } });
  env = { clips: mods.cap.parseClips(bytes("js/gameday/assets/mocap.bin")), theme, builds };
});

const core = (o = {}) => mods.core.createCore({ ...env, layers: ["pursuit"], ...o });
const snap = (id) => {
  const P = mods.plays.PLAYS.find((p) => p.id === id);
  return mods.plays.createPlay(JSON.parse(fs.readFileSync(path.join(__dirname, `fixtures/first-snaps/${P.date}.json`), "utf8")), { ...P, pre: 0.05 });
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
const driven = (d) => d.men.filter((m) => m.layer === "pursuit");
const man = (d, id) => d.men.find((m) => m.id === id);
const sane = (c, d) => {
  assert.deepEqual(c.layerErrors.map((e) => String(e.err && e.err.stack)), []);
  for (const m of d.men) assert.ok(m.fk.gp.every(Number.isFinite) && m.pose.q.every(Number.isFinite), `${m.id} has a bad pose`);
};
const hip = (m) => m.fk.gp[4];
// When the tackler gets to the carrier; the whistle may come later.
const hitOf = (s) => (s.tackle ? s.tackle.t0 : s.t);
const span = (m) => Math.hypot(m.fk.gp[30] - m.fk.gp[60], m.fk.gp[32] - m.fk.gp[62]);
// Degrees the trunk leans off upright, hips to shoulders.
function lean(m) {
  const g = m.fk.gp, mid = (a, b, k) => (g[a * 3 + k] + g[b * 3 + k]) / 2;
  const [x, y, z] = [0, 1, 2].map((k) => mid(8, 18, k) - mid(12, 22, k));
  return (Math.atan2(Math.hypot(x, z), y) * 180) / Math.PI;
}

test("a chaser drives from afar, gathers in front and reaches from behind", () => {
  const read = (...a) => mods.pursuit.readChase({}, ...a);
  // The carrier runs along +y.
  const far = read(0, -18, 0, -8, 0, 7);
  assert.ok(far.drive > 0.9 && far.gather === 0 && far.reach === 0);
  const front = read(0, -4, 0, -6, 0, 7);
  assert.ok(front.gather > 0.9 && front.reach === 0 && front.drive < 0.1);
  const behind = read(0.5, 2.5, 0, 9, 0, 7);
  assert.ok(behind.reach > 0.9 && behind.gather === 0 && behind.close > 0);
  const side = read(2.5, 0, 6, 6, 0, 7);
  assert.ok(side.reach > 0.9 && side.gather === 0);
  // Trailing out of reach and gaining nothing, he keeps both arms pumping.
  const trail = read(0.5, 3.4, 0, 8, 0, 8.2);
  assert.ok(trail.reach === 0 && trail.drive > 0.9);
  const idle = read(0, -18, 0, 0, 0, 7);
  assert.equal(idle.drive + idle.gather + idle.reach, 0);
});

test("only a carried ball is chased", () => {
  const { carriedFor } = mods.pursuit;
  const q = { id: "q", side: "O", y: 20 }, r = { id: "r", side: "O" };
  const s = { phase: "live", t: 3, los: 25, qb: q, ball: { state: "held" } };
  assert.equal(carriedFor(s, q), -1);
  assert.equal(carriedFor({ ...s, phase: "air", ball: { state: "air" } }, q), -1);
  assert.equal(carriedFor({ ...s, phase: "yac", carrier: "r", yacStart: 2.5 }, r), 0.5);
  assert.equal(carriedFor({ ...s, phase: "yac", carrier: "d", yacStart: 2.5 }, { id: "d", side: "D" }), -1);
  assert.equal(carriedFor({ ...s, phase: "dead", carrier: "r", yacStart: 2.5 }, r), -1);
  assert.equal(carriedFor({ ...s, tucked: 2 }, q), 0.5);
  assert.equal(carriedFor({ ...s, qbRunner: true, crossedAt: 2 }, q), 1);
  // A tape carries the end of the play.
  assert.equal(carriedFor({ ...s, tape: true, qbRunner: true, crossedAt: 4 }, q), -1);
  assert.equal(carriedFor({ ...s, tape: true, qbRunner: true, tucked: 4 }, q), -1);
  assert.equal(carriedFor({ ...s, tape: true, qbRunner: true, crossedAt: 2 }, q), 1);
});

test("the tackler sinks before the hit, spreads and leans into it, and lets go after the whistle", () => {
  const end = snap("tackle").finish().state, by = end.result.by, hit = hitOf(end);
  const p = snap("tackle"), s = p.state;
  p.until(() => s.phase === "air", "air");
  const c = core(), plain = core({ layers: [] }), v = show(c, s), w = show(plain, s);
  let drop = 0, wide = 0, tilt = 0, n = 0, k = 0, early = 0;
  while (!p.over && s.phase !== "dead") {
    p.tick(); p.tick();
    const d = v.frame(1 / 30), e = w.frame(1 / 30);
    if (s.phase === "air") early += driven(d).length;
    for (const m of driven(d)) assert.equal(m.it.p.side, "D");
    if (s.phase === "yac" && s.t > hit - 0.5 && s.t < hit - 0.15) {
      drop += hip(man(e, by)) - hip(man(d, by)); n++;
      if (n === 3) {
        const was = man(d, by).fk.gp.slice();
        assert.deepEqual(man(v.frame(0), by).fk.gp, was, "a held frame holds");
      }
    }
    // The hands stay in while he gathers and go out for the wrap at the end.
    if (s.phase === "yac" && s.t > hit - 0.15 && s.t <= hit + 0.05) {
      wide += span(man(d, by)) - span(man(e, by)); tilt += lean(man(d, by)); k++;
    }
  }
  assert.equal(early, 0, "nobody chases before the catch");
  assert.ok(n > 5 && drop / n > 0.04, `hips drop ${(drop / n).toFixed(3)}`);
  assert.ok(k > 3 && wide / k > 0.1, `hands spread ${(wide / k).toFixed(3)}`);
  assert.ok(tilt / k > 32 && tilt / k < 68, `leans ${(tilt / k).toFixed(1)} into the hit`);
  sane(c, v.d);
  for (let i = 0; i < 45; i++) v.frame(1 / 30);
  sane(c, v.d);
  assert.equal(driven(v.d).length, 0);
});

test("a cut into a tape shows the chase at once, also enlarged and in slow motion", () => {
  const p = snap("tackle").finish(), s = p.state, by = s.result.by, hit = hitOf(s), at = hit - 0.35;
  // Up to the hit; past it he settles into the wrap.
  const play = (c, more, dt) => {
    let now = 5, d, first, low = 0, n = 0;
    for (let i = 0; i < 12 && at + i * dt <= hit + 0.05; i++) {
      d = c.update({ state: s, theme: env.theme, now: (now += 1 / 30), lead: 0, replay: true, cut: !i, tape: tapeAt(p, at + i * dt), ...more });
      if (!i) first = man(d, by).layer;
      low += hip(man(d, by)); n++;
    }
    sane(c, d);
    return { d, now, low: low / n, first };
  };
  for (const [more, dt] of [[{}, 1 / 30], [{ scale: 1.75, ballScale: 1.5 }, 1 / 20], [{ scale: 1.14 }, 0.004]]) {
    const c = core(), { d, now, low, first: landed } = play(c, more, dt), e = play(core({ layers: [] }), more, dt);
    assert.equal(landed, "pursuit", "chasing from the first frame");
    assert.equal(man(d, by).layer, "pursuit");
    assert.ok(e.low - low > 0.04, `hips are low (${(e.low - low).toFixed(3)})`);
    // Scrubbed back before the catch, then forward again.
    const back = c.update({ state: s, theme: env.theme, now: now + 0.03, lead: 0, replay: true, tape: tapeAt(p, s.yacStart - 0.3, true), ...more });
    sane(c, back);
    assert.equal(driven(back).length, 0);
    const on = c.update({ state: s, theme: env.theme, now: now + 0.06, lead: 0, replay: true, cut: true, tape: tapeAt(p, at), ...more });
    sane(c, on);
    assert.equal(man(on, by).layer, "pursuit");
  }
});

test("a carrier out of view is not chased", () => {
  const p = snap("tackle"), s = p.state;
  p.until(() => s.phase === "yac", "yac");
  for (let i = 0; i < 30; i++) p.tick();
  const c = core(), v = show(c, s, { hide: new Set([s.carrier]) });
  for (let i = 0; i < 10; i++) { p.tick(); p.tick(); v.frame(1 / 30); }
  sane(c, v.d);
  assert.equal(driven(v.d).length, 0);
});
