"use strict";

// Linemen, rushers and blockers moving free (qb/gfx/anim/layers/trench.js).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const qb = path.join(__dirname, "..", "qb");
const load = (file) => import(pathToFileURL(path.join(qb, file)).href);
const bytes = (file) => { const b = fs.readFileSync(path.join(qb, file)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
const DT = 1 / 60;

const M = {};
let env;
test.before(async () => {
  const files = {
    core: "gfx/anim/core.js", cap: "js/gameday/captured.js", gltf: "gfx/anim/gltf.js", themes: "js/render/teams.js",
    lib: "gfx/anim/locomotion/library.js", plays: "../scripts/gfx-preview/plays.js", sk: "gfx/anim/skeleton.js",
    trench: "gfx/anim/layers/trench.js", loco: "gfx/anim/layers/loco.js", shape: "gfx/anim/layers/trench/shape.js",
  };
  await Promise.all(Object.entries(files).map(async ([k, f]) => (M[k] = await load(f))));
  const models = { receiver: await M.gltf.parseGlb(bytes("gfx/anim/assets/receiver_lod1.glb"), false) };
  env = {
    clips: M.cap.parseClips(bytes("js/gameday/assets/mocap.bin")),
    theme: M.themes.resolveTheme({ playbook: "reid", seedKey: "trench", kickoff: "day", weather: { kind: "clear" } }),
    builds: M.core.describeBuilds(models, M.lib.parseLibrary(bytes("gfx/anim/locomotion/assets/locomotion.bin"))),
  };
});

const core = (layers = ["loco", "trench"]) => M.core.createCore({ ...env, layers });
const snap = (id = "deep") => {
  const spec = M.plays.PLAYS.find((p) => p.id === id);
  return M.plays.createPlay(JSON.parse(fs.readFileSync(path.join(__dirname, `fixtures/first-snaps/${spec.date}.json`), "utf8")), { ...spec, pre: 0.1 });
};
const pads = (m) => (m.fk.gp[25] + m.fk.gp[55]) / 2;
const lean = (m) => M.shape.leanOf(m.sk, m.fk, M.shape.chestYaw(m.fk));
const sane = (c, d) => {
  assert.deepEqual(c.layerErrors.map((e) => String(e.err && e.err.stack)), []);
  for (const m of d.men) assert.ok(m.fk.gp.every(Number.isFinite) && m.pose.q.every(Number.isFinite), `${m.id} has a bad pose`);
};
const man = (p, intent = {}) => ({ anim: {}, it: { p }, intent: { eyes: false, kind: "run", ...intent } });

test("only free linemen, rushers and blockers are taken", () => {
  const s = { phase: "live", t: 1, qb: { id: "q", pos: "QB", side: "O" }, drop: {} };
  const role = (p, more, intent) => M.trench.roleOf(man(p, intent), { ...s, ...more });
  const ol = { id: "o", pos: "OL", side: "O" }, de = { id: "d", pos: "EDGE", side: "D", rush: { phase: "free" } };
  const rb = { id: "r", pos: "RB", side: "O", routeKey: "mesh", status: "blocking" };
  assert.ok(role(ol));
  assert.ok(role(de));
  assert.ok(role({ id: "l", pos: "LB", side: "D", rush: { phase: "free" } }), "a blitzer");
  assert.ok(role({ id: "w", pos: "WR", side: "O", route: { stalk: true } }));
  assert.ok(role(ol, { phase: "yac", carrier: "w" }), "blockers stay after the catch");
  assert.ok(!role(de, { phase: "yac", carrier: "w" }), "chasers are left alone");
  assert.ok(!role(de, { qbRunner: true }));
  assert.ok(role(de, { tape: true, qbRunner: true, crossedAt: 3 }), "a replay before he took off");
  assert.ok(!role(de, { tape: true, qbRunner: true, crossedAt: 0.5 }));
  assert.ok(!role({ id: "c", pos: "CB", side: "D" }), "coverage is left alone");
  assert.ok(!role({ id: "w", pos: "WR", side: "O", route: {} }));
  assert.ok(!role(rb, { drop: { run: true, mesh: 0.6 } }), "the back taking a handoff");
  assert.ok(!role(rb, { drop: { rpo: true, mesh: 0.9 } }));
  assert.ok(role(rb, { t: 2, drop: { rpo: true, mesh: 0.9 } }));
  assert.ok(!role(s.qb));
  assert.ok(!role(ol, {}, { eyes: true }));
});

test("shaping lowers the pads, keeps the feet and fades to nothing", () => {
  const sk = env.builds.receiver.sk, { createShape, shape, leanOf } = M.shape;
  const make = (C) => {
    const pose = M.sk.newPose(sk);
    pose.p[0] = 0.05; pose.p[1] = sk.rig.world[4] - 0.08; pose.p[2] = 0.1;
    const fk = M.sk.fkOf(sk, pose, M.sk.makeFK());
    if (C) shape(sk, pose, fk, Object.assign(createShape(), C));
    return { pose, fk };
  };
  const base = make(null), C = { w: 1, add: 0.4, sink: 0.08, back: 0.08, gx: 0.05, gz: -0.05, bank: 0.1, rock: 0.05, twist: 0.1, beat: 0.5, pump: 0.2, wide: 0.1, guard: 1, punch: 0.5, high: -0.35 };
  const out = make(C), g = out.fk.gp, b = base.fk.gp;
  assert.ok(leanOf(sk, out.fk, 0) > leanOf(sk, base.fk, 0) + 0.25);
  assert.ok(g[25] < b[25] - 0.08);
  for (const f of [42, 72]) assert.ok(Math.hypot(g[f] - b[f], g[f + 1] - b[f + 1], g[f + 2] - b[f + 2]) < 0.01, "feet stay planted");
  for (const [h, sh] of [[30, 24], [60, 54]]) assert.ok(g[h + 2] > g[sh + 2] + 0.15 && g[h + 1] > g[sh + 1] - 0.45, "hands up in front");
  const again = M.sk.fkOf(sk, out.pose, M.sk.makeFK());
  for (let i = 0; i < g.length; i++) assert.ok(Math.abs(g[i] - again.gp[i]) < 1e-3, "FK left fresh");
  const faint = make({ ...C, w: 0.01 }).fk.gp;
  for (let i = 0; i < g.length; i++) assert.ok(Math.abs(faint[i] - b[i]) < 0.02, "no step at the edge of the fade");
});

test("free linemen carry lower pads on their own spots, and let go after the whistle", () => {
  const on = core(), off = core(["loco"]), play = snap(), s = play.state;
  let now = 0, n = 0, drop = 0, more = 0, upright = 0, carried = 0, worst = 0, last = new Map();
  const frame = (cut = false) => ({ state: s, theme: env.theme, now, lead: 0, cut });
  for (let i = 0; i < 900 && s.phase !== "dead"; i++) {
    play.tick(); if (s.phase !== "dead") play.tick();
    now += 2 * DT;
    const a = off.update(frame(!i)), d = on.update(frame(!i));
    const was = new Map(a.men.map((m) => [m.id, m]));
    for (const m of d.men) {
      const p = m.it.p, h = pads(m);
      if (m.trench && last.has(m.id) && m.wL === 1) worst = Math.max(worst, Math.abs(h - last.get(m.id)));
      last.set(m.id, h);
      if (m.layer !== "trench") continue;
      assert.ok(p !== s.qb);
      if (p.side === "D") assert.ok(s.phase !== "yac" && !s.carrier, `${m.id} chasing`);
      assert.equal(m.frame.x, m.it.x); assert.equal(m.frame.y, m.it.y);
      const o = was.get(m.id);
      if (p.pos === "OL" && m.wL === 1 && o.wL === 1) {
        n++; drop += pads(o) - h; carried += lean(m);
        // The layer leans him to a set angle, so it adds only what his
        // stride lacks: a man standing in a crouch may have it already.
        if (lean(o) < 0.45) { upright++; more += lean(m) - lean(o); }
      }
    }
    if (i % 30 === 0) sane(on, d);
  }
  assert.ok(n > 20, `${n} lineman frames`);
  assert.ok(drop / n > 0.05, `pads ${drop / n} lower`);
  assert.ok(upright > 20, `${upright} upright lineman frames`);
  assert.ok(more / upright > 0.08, `lean ${more / upright} more`);
  assert.ok(carried / n > 0.4, `lean ${carried / n}`);
  assert.ok(worst < 0.2, `pads jump ${worst}`);
  let d;
  for (let i = 0; i < 24; i++) { now += 2 * DT; d = on.update(frame()); }
  sane(on, d);
  assert.ok(d.men.every((m) => m.layer !== "trench" && !(m.trench && m.trench.w > 0 && m.wL > 0)));
});

test("a scrub lands in the same carriage, a held frame holds, and big scales work", () => {
  const play = snap().finish(), s = play.state, N = play.frames.length;
  const at = (c, k, now, more = {}) => {
    const i = Math.min(N - 1, Math.floor(k)), f = play.frames[i];
    play.show(i);
    const tape = { t: (k + 1) / 60, step: i, fraction: k - i, phase: ["live", "air", "yac", "dead"][f[f.length - 1]] || "live", holding: !!more.held, paused: !!more.held, duration: N / 60 };
    return c.update({ state: s, theme: env.theme, now, lead: 0, replay: true, cut: !!more.cut, scale: more.scale || 1, tape });
  };
  // Find a moment with someone driven.
  const c = core();
  let k = 0, d, now = 1;
  for (; k < N - 30; k += 2) { d = at(c, k, (now += DT), { cut: !k }); if (k > 60 && d.men.some((m) => m.layer === "trench")) break; }
  for (let j = 0; j < 20; j++) d = at(c, ++k, (now += DT));
  const run = new Map(d.men.filter((m) => m.layer === "trench").map((m) => [m.id, pads(m)]));
  assert.ok(run.size > 0);
  at(c, k, (now += DT), { held: true });
  const sig = (d) => d.men.map((m) => Array.from(m.fk.gp).join()).join();
  const held = sig(at(c, k, (now += DT), { held: true }));
  assert.equal(sig(at(c, k, (now += DT), { held: true })), held);

  const c2 = core();
  d = at(c2, k, 1, { cut: true });
  sane(c2, d);
  let e = 0, n = 0;
  for (const m of d.men) if (run.has(m.id) && m.layer === "trench") { e += Math.abs(pads(m) - run.get(m.id)); n++; }
  assert.ok(n > 0 && e / n < 0.15, `scrub is ${e / n} yd off`);

  const c3 = core();
  let seen = 0;
  for (let j = 0; j < 40; j++) {
    d = at(c3, k - 20 + j * 0.35, 1 + j * DT, { cut: !j, scale: 1.75 });
    seen += d.men.filter((m) => m.layer === "trench").length;
  }
  sane(c3, d);
  assert.ok(seen > 0);
});

test("lean added near a man ahead keeps the chest in its own half of the gap", () => {
  const sk = env.builds.receiver.sk, { createShape, shape } = M.shape;
  // Already leaning into his stride, as a lineman closing on someone is.
  const make = (add) => {
    const pose = M.sk.newPose(sk);
    pose.p[1] = sk.rig.world[4] - 0.08;
    const fk = M.sk.fkOf(sk, pose, M.sk.makeFK());
    shape(sk, pose, fk, Object.assign(createShape(), { w: 1, add: 0.4 }));
    shape(sk, pose, fk, Object.assign(createShape(), { w: 1, add, back: 0.28 * add }));
    const reach = (fk.gp[26] + fk.gp[56]) / 2;
    return { reach, have: Math.atan2(reach - fk.gp[5], pads({ fk }) - fk.gp[4]) };
  };
  const base = make(0), u = (sk.sides[0].leg.reach + sk.sides[0].ankle) / 1.14;
  const fit = (room) => M.trench.leanRoom(0.5, base.have, base.reach, room, sk.torso, u);
  assert.equal(fit(3), 0.5, "open grass keeps the full lean");
  assert.equal(fit(0.6), 0, "a man on top of him gets none");
  for (const spare of [0.02, 0.04]) {
    const room = 0.64 * u + 2 * (base.reach + spare), add = fit(room);
    assert.ok(add > 0 && add < 0.5, `${add} rad`);
    assert.ok(make(add).reach <= base.reach + spare + 0.015, `chest ${make(add).reach - base.reach} further, ${spare} spare`);
  }
});

test("a receiver who turns to block in mid-stride eases into it, and a cut still lands at once", () => {
  const play = snap(), s = play.state;
  let now = 0;
  const frame = (cut = false) => ({ state: s, theme: env.theme, now, lead: 0, cut });
  const run = (c, n, cut = false) => { let d; for (let i = 0; i < n; i++) { play.tick(); now += DT; d = c.update(frame(cut && !i)); } return d; };
  const c = core();
  let d = run(c, 1, true);
  while (!play.over && !(s.phase === "live" && s.t > 0.6)) d = run(c, 1);
  assert.equal(s.phase, "live");
  const free = d.men.filter((m) => m.it.p.side === "O" && m.it.p.pos === "WR" && !m.trench && m.anim && m.anim.started && m.wL === 1);
  assert.ok(free.length >= 2, `${free.length} receivers running`);
  const [a, b] = free.map((m) => m.it.p);
  const of = (p) => d.men.find((m) => m.it.p === p);
  a.screenBlock = { engaged: null, released: true, from: s.t };
  d = run(c, 1);
  const first = of(a).trench.w;
  assert.ok(first > 0 && first < 0.2, `eases in from ${first}`);
  let was = first;
  for (let i = 0; i < 24; i++) {
    d = run(c, 1);
    const w = of(a).trench.w;
    assert.ok(w - was < 0.1, `steps ${w - was}`);
    was = w;
  }
  assert.ok(was > 0.9, `reaches ${was}`);
  const own = {};
  M.loco.keepStyle(own, a);
  assert.deepEqual([of(a).trench.T.heavy, of(a).trench.T.slot], [own.heavy, own.slot], "he keeps his way of running");
  b.screenBlock = { engaged: null, released: true, from: s.t };
  d = run(c, 1, true);
  assert.ok(of(b).trench.w > 0.9, `a cut lands at ${of(b).trench.w}`);
  sane(c, d);
});
