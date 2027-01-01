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
  days[P.date] ||= JSON.parse(fs.readFileSync(path.join(__dirname, `fixtures/first-snaps/${P.date}.json`), "utf8"));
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

// World place of a bone.
const world = (m, b) => {
  const g = m.fk.gp, f = m.frame, c = Math.cos(f.face) * f.k, s = Math.sin(f.face) * f.k;
  return [f.x + g[b * 3 + 2] * c - g[b * 3] * s, f.y + g[b * 3 + 2] * s + g[b * 3] * c];
};

test("slow defenders sit in their stance over planted feet, and nobody else is touched", () => {
  const a = make(["loco"]), b = make(), P = snap();
  let driven = 0, lower = 0, n = 0, hands = 0, slid = 0, planted = 0, d;
  const last = new Map();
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
      if (!C || C.on < 1) { last.delete(m.id); continue; }
      if (C.hand > 0.5) hands++;
      // Slow, he moves on feet of his own, hips below standing height.
      const leg = m.sk.rig.legs[0];
      if (C.ready > 0.9 && C.own >= 1) { lower += leg.reach + leg.ankleH - m.fk.gp[4]; n++; }
      if (C.own < 1) { last.delete(m.id); continue; }
      const now = m.sk.sides.map((S, k) => (C.steps.feet[k].down ? world(m, S.toe) : null)), prev = last.get(m.id);
      if (prev) now.forEach((w, k) => { if (w && prev[k]) { slid += Math.hypot(w[0] - prev[k][0], w[1] - prev[k][1]) * 60; planted++; } });
      last.set(m.id, now);
    }
  }
  sane(b, d);
  assert.ok(driven > 100, `${driven}`);
  assert.ok(n > 20 && lower / n > 0.05, `${lower / n} over ${n}`);
  assert.ok(planted > 50 && slid / planted < 0.5, `planted feet slide ${slid / planted} yd/s over ${planted}`);
  // Where the play brings nobody alongside, run a receiver beside a corner.
  if (!hands) {
    const c = make(), Q = snap(), S = Q.state;
    for (let i = 0; i < 300 && (S.phase === "presnap" || S.t < 0.8); i++) Q.tick();
    const cb = S.byId.d_LCB, wr = S.offense.find((q) => q.pos === "WR");
    let y = cb.y;
    const x = cb.x;
    for (let i = 0; i < 70; i++) {
      S.t += 1 / 60; y += 5 / 60;
      Object.assign(cb, { x, y, vx: 0, vy: 5, facing: Math.PI / 2, cover: { tech: "off", openT: 0.7, gaits: [{ t: 0.7, gait: "run" }] } });
      Object.assign(wr, { x: x + 1, y, vx: 0, vy: 5, facing: Math.PI / 2 });
      d = c.update({ state: S, theme: env.theme, now: 1 + i / 60, lead: 0, cut: i === 0 });
      const m = d.men.find((q) => q.id === "d_LCB");
      if (m && m.coverage && m.coverage.hand > 0.5) hands++;
    }
    sane(c, d);
  }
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

test("a hand carried part way never flips over in one frame", async () => {
  const { carryArm, createArm } = await load("gfx/anim/layers/cover/pose.js");
  const { forward } = await load("gfx/anim/locomotion/rig.js");
  const c = make(), P = snap();
  while (P.state.phase === "presnap" || P.state.t < 0.5) P.tick();
  const m = c.update({ state: P.state, theme: env.theme, now: 1, lead: 0, cut: true }).men.find((x) => x.coverage);
  const S = m.sk.sides[0], h = S.hand * 4, sh = S.arm.a * 3, reach = S.arm.lu + S.arm.ll;
  const rest = Float32Array.from(m.pose.q);
  const back = () => { m.pose.q.set(rest); forward(m.sk.rig, m.pose, m.fk); };
  back();
  const g = m.fk.gp, at = [g[sh] + 0.2 * reach, g[sh + 1] - 0.3 * reach, g[sh + 2] + 0.55 * reach];
  let worst = 0;
  for (const [dir, tilt] of [[1, 0], [-1, 0], [1, 1.2]]) {
    const mem = createArm();
    let was = null;
    for (let i = 0; i < 240; i++) {
      // The asked-for hand rolls steadily past half a turn.
      const a = dir * (i / 240) * 2 * Math.PI;
      back();
      carryArm(m.sk, m.pose, m.fk, 0, ...at, [0.6, -0.8, -0.4], [Math.sin(tilt) * Math.cos(a), Math.sin(tilt) * Math.sin(a), Math.cos(tilt)], [Math.cos(a), Math.sin(a), 0], 0.3, 0.5, mem, [0.7, -0.6, 0.2], 1 / 60);
      const q = Array.from(m.fk.gq.slice(h, h + 4));
      if (was) worst = Math.max(worst, 2 * Math.acos(Math.min(1, Math.abs(q[0] * was[0] + q[1] * was[1] + q[2] * was[2] + q[3] * was[3]))));
      was = q;
    }
  }
  assert.ok(worst < 1, `${(worst * 180) / Math.PI} degrees in one frame`);
});

test("a defender trailing just out of reach keeps his arms in", () => {
  const day = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures/first-snaps/2027-02-05.json"), "utf8"));
  const c = make(), P = plays.createPlay(day, { book: "johnson", pick: "hold", pre: 0.05 });
  let held = 0, d;
  for (let i = 0; i < 500 && P.state.phase !== "dead"; i++) {
    P.tick();
    d = c.update({ state: P.state, theme: env.theme, now: 1 + i / 60, lead: 0, cut: i === 0 });
    const m = d.men.find((x) => x.id === "d_FS");
    if (m && m.coverage && m.coverage.hand > 0.8) held++;
  }
  sane(c, d);
  assert.equal(held, 0);
});
