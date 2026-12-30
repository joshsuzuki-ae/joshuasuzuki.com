"use strict";

// Defenders in coverage (qb/gfx/anim/layers/cover.js).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const qb = path.join(__dirname, "..", "qb");
const load = (file) => import(pathToFileURL(path.join(qb, file)).href);
const bytes = (file) => { const b = fs.readFileSync(path.join(qb, file)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };

let core, plays, cover, env;
const days = {};
test.before(async () => {
  let cap, gltf, themes, lib;
  [core, cap, gltf, themes, lib, plays, cover] = await Promise.all(["gfx/anim/core.js", "js/gameday/captured.js", "gfx/anim/gltf.js", "js/render/teams.js", "gfx/anim/locomotion/library.js", "../scripts/gfx-preview/plays.js", "gfx/anim/layers/cover.js"].map(load));
  const builds = core.describeBuilds({ receiver: await gltf.parseGlb(bytes("gfx/anim/assets/receiver_lod1.glb"), false) }, lib.parseLibrary(bytes("gfx/anim/locomotion/assets/locomotion.bin")));
  const theme = themes.resolveTheme({ playbook: "reid", seedKey: "cover", kickoff: "day", weather: { kind: "clear" } });
  env = { clips: cap.parseClips(bytes("js/gameday/assets/mocap.bin")), theme, builds };
});
const make = (layers = ["loco", "cover"]) => core.createCore({ ...env, layers });
const snap = (id = "pass") => {
  const P = plays.PLAYS.find((p) => p.id === id);
  days[P.date] ||= JSON.parse(fs.readFileSync(path.join(qb, `data/first-snaps/${P.date}.json`), "utf8"));
  return plays.createPlay(days[P.date], { ...P, pre: 0.05 });
};
const sane = (c, d) => {
  assert.deepEqual(c.layerErrors.map((e) => String(e.err && e.err.stack)), []);
  for (const m of d.men) assert.ok(m.fk.gp.every(Number.isFinite) && m.pose.q.every(Number.isFinite), `${m.id} has a bad pose`);
};
const apart = (a, b, i) => Math.hypot(a[i * 3] - b[i * 3], a[i * 3 + 1] - b[i * 3 + 1], a[i * 3 + 2] - b[i * 3 + 2]);

test("coverage lasts from the snap until the catch or a scramble", () => {
  const { covering } = cover;
  assert.ok(covering({ phase: "live", t: 1 }) && covering({ phase: "air", t: 3 }));
  for (const phase of ["presnap", "yac", "dead"]) assert.ok(!covering({ phase, t: 1 }), phase);
  assert.ok(!covering({ phase: "live", t: 3, scramble: { t0: 2.5 }, qbRunner: true }));
  // A tape knows of a scramble still to come.
  assert.ok(covering({ phase: "live", t: 1, tape: true, scramble: { t0: 2.5 }, tucked: 2.8 }));
  assert.ok(!covering({ phase: "live", t: 2.6, tape: true, scramble: { t0: 2.5 }, tucked: 2.8 }));
});

test("slow defenders sit lower over the same feet, and nobody else is touched", () => {
  const a = make(["loco"]), b = make(), P = snap();
  let driven = 0, lower = 0, n = 0, hands = 0, d;
  for (let i = 0; i < 400 && P.state.phase !== "dead"; i++) {
    P.tick();
    const f = { state: P.state, theme: env.theme, now: 1 + i / 60, lead: 0, cut: i === 0 };
    const x = a.update(f); d = b.update(f);
    const was = new Map(x.men.map((m) => [m.id, m]));
    for (const m of d.men) {
      const o = was.get(m.id), p = m.it.p, C = m.coverage;
      if (p.side === "O" || p.pos === "DL" || p.pos === "EDGE") {
        assert.notEqual(m.layer, "cover");
        assert.equal(apart(m.fk.gp, o.fk.gp, 10), 0, m.id);
        continue;
      }
      if (m.layer === "cover") driven++;
      if (P.state.phase === "yac" && P.state.t - (P.state.yacStart ?? 0) > 0.4 && Number.isFinite(P.state.yacStart)) assert.notEqual(m.layer, "cover");
      if (!C || C.on < 1) continue;
      if (C.hand > 0.5) hands++;
      if (C.ready > 0.9) { lower += o.fk.gp[4] - m.fk.gp[4]; n++; }
      for (const t of [15, 25]) if (o.fk.gp[t * 3 + 1] < 0.1) assert.ok(apart(m.fk.gp, o.fk.gp, t) < 0.01, `${m.id} foot moved ${apart(m.fk.gp, o.fk.gp, t)}`);
    }
  }
  sane(b, d);
  assert.ok(driven > 100, `${driven}`);
  assert.ok(n > 20 && lower / n > 0.02, `${lower / n} over ${n}`);
  assert.ok(hands > 0, "no hand on a receiver");
});

test("a cut, other frame rates, tiny steps and larger figures all give sound poses", () => {
  for (const [every, dt, scale] of [[3, 1 / 20, 1.75], [1, 1 / 60, 1.14]]) {
    const c = make(), P = snap();
    let now = 1, d, i = 0;
    const show = (h, cut = false) => { now += h; d = c.update({ state: P.state, theme: env.theme, now, lead: 0, cut, scale }); return d; };
    while (P.state.phase === "presnap" || P.state.t < 1.2) P.tick();
    show(0, true);
    sane(c, d);
    assert.ok(d.men.some((m) => m.layer === "cover"), "a cut into coverage shows it at once");
    while (i < 60) {
      for (let k = 0; k < every; k++) P.tick();
      i += every;
      show(dt);
      if (i % 15 === 0) {
        const before = d.men.map((m) => Float32Array.from(m.fk.gp));
        show(1e-5);
        d.men.forEach((m, j) => { if (m.layer === "cover") assert.ok(apart(m.fk.gp, before[j], 10) < 0.05 && apart(m.fk.gp, before[j], 20) < 0.05, m.id); });
      }
    }
    sane(c, d);
  }
});

test("a defender coming back to coverage mid-play eases in", () => {
  const c = make(), P = snap();
  let now = 1, d;
  const show = (cut = false) => { now += 1 / 60; d = c.update({ state: P.state, theme: env.theme, now, lead: 0, cut }); return d; };
  while (P.state.phase === "presnap" || P.state.t < 1) P.tick();
  show(true);
  const m = d.men.find((x) => x.coverage && x.coverage.on === 1);
  assert.ok(m, "a cut into coverage shows it at once");
  // As if he had faded out while the quarterback scrambled.
  Object.assign(m.coverage, { fresh: true, on: 0, ready: 0, hand: 0, eyes: 0 });
  P.tick(); show();
  assert.ok(m.coverage.on > 0 && m.coverage.on < 0.2, `${m.coverage.on}`);
  for (let i = 0; i < 20; i++) { P.tick(); show(); }
  sane(c, d);
  assert.ok(m.coverage.on > 0.5, `${m.coverage.on}`);
});
