"use strict";

// Keeping other bodies out of the first-person camera (qb/gfx/anim/lanes.js
// and guard.js).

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
let make;
test.before(async () => {
  const files = {
    core: "gfx/anim/core.js", lanes: "gfx/anim/lanes.js", guard: "gfx/anim/guard.js", sk: "gfx/anim/skeleton.js", gltf: "gfx/anim/gltf.js",
    lib: "gfx/anim/locomotion/library.js", cap: "js/gameday/captured.js", teams: "js/render/teams.js",
    engine: "js/sim/engine.js", knobs: "js/sim/knobs.js", field: "js/sim/field.js", books: "js/sim/playbooks.js", offense: "js/sim/offense.js",
  };
  await Promise.all(Object.entries(files).map(async ([k, f]) => (M[k] = await load(f))));
  const builds = M.core.describeBuilds({ receiver: await M.gltf.parseGlb(bytes("gfx/anim/assets/receiver_lod1.glb"), false) }, M.lib.parseLibrary(bytes("gfx/anim/locomotion/assets/locomotion.bin")));
  const theme = M.teams.resolveTheme({ playbook: "reid", seedKey: "clearance", kickoff: "day", weather: { kind: "clear" } });
  const clips = M.cap.parseClips(bytes("js/gameday/assets/mocap.bin"));
  make = (o = {}) => M.core.createCore({ clips, theme, builds, ...o });
});

function snap(o = {}) {
  const s = M.engine.createSnap({ seed: 42, knobs: M.knobs.KNOBS, auto: true, ballX: M.field.CENTER_X, formation: "iPro", dir: 1, concept: "paBoot", kill: "insideZone", coverage: "cover3", los: 35, down: 1, togo: 10, fullCall: true, protectionCalls: true, scramble: true, ...o });
  M.engine.command(s, { type: "set" });
  M.engine.command(s, { type: "snap" });
  for (let i = 0; i < 600 && s.phase === "presnap"; i++) { M.engine.command(s, { type: "snap" }); M.engine.step(s, DT); }
  assert.equal(s.phase, "live");
  return s;
}

// Closest bone of anyone else to the point `at`.
function gap(d, id, at) {
  let best = 9;
  for (const m of d.men) {
    if (m.id === id) continue;
    for (let b = 1; b < 27; b++) { const p = M.sk.toWorld(m.frame, M.sk.P(m.fk, b)); best = Math.min(best, Math.hypot(p[0] - at[0], p[1] - at[1], p[2] - at[2])); }
  }
  return best;
}
const items = (s) => [...s.offense, ...s.defense].map((p) => ({ p, x: p.x, y: p.y, pose: { kind: "run", face: p.facing } }));

// Whether the simulation keeps backs off the quarterback: in a shaped
// pocket (s.pocket) or on a fake it lays out beside him (s.playAction).
const keptOff = (s) => !!(s.pocket || s.playAction);
// Whether it bends a back's route round the dropping quarterback.
const detours = (s) => s.offense.some((p) => (p.pos === "RB" || p.pos === "FB") && p.route && p.route.run && p.route.run.around);
// The lanes are handed each back on the quarterback's own line instead.
function throughHim(s, list) {
  for (const it of list) if (it.p.pos === "RB" || it.p.pos === "FB") { it.p = { ...it.p, x: s.qb.x, vx: s.qb.vx }; it.x = it.p.x; }
  return list;
}

test("a back coming through the quarterback goes round him smoothly", () => {
  const s = snap(), lanes = M.lanes.createLanes(), was = new Map(), staged = !!s.playAction || detours(s);
  let raw = 9, drawn = 9, most = 0, jump = 0;
  for (let i = 0; i < 150 && s.phase === "live"; i++) {
    M.engine.step(s, DT);
    const list = staged ? throughHim(s, items(s)) : items(s), before = s.offense.map((p) => p.x);
    lanes.update(list, s, { eyes: s.qb.id, dt: DT });
    assert.deepEqual(s.offense.map((p) => p.x), before, "the simulation is untouched");
    for (const it of list) {
      const o = [it.x - it.p.x, it.y - it.p.y], q = was.get(it.p.id) || [0, 0], n = Math.hypot(...o);
      was.set(it.p.id, o);
      jump = Math.max(jump, Math.hypot(o[0] - q[0], o[1] - q[1]));
      most = Math.max(most, n);
      if (it.p.side !== "O" || it.p.pos === "OL" || it.p === s.qb) { assert.equal(n, 0, it.p.id); continue; }
      if (s.t > 0.3) { raw = Math.min(raw, Math.hypot(it.p.x - s.qb.x, it.p.y - s.qb.y)); drawn = Math.min(drawn, Math.hypot(it.x - s.qb.x, it.y - s.qb.y)); }
    }
  }
  assert.ok(raw < 0.6, `${staged ? "a back on his line runs" : "the simulation runs a back"} through him (${raw})`);
  assert.ok(drawn > 0.75, `drawn, he passes clear (${drawn})`);
  assert.ok(most <= 0.855 && jump < 0.12, `bounded and smooth (${most}, ${jump})`);
});

test("going round moves the drawn body and leaves his stride alone", () => {
  const s = snap(), c = make({ layers: false, contact: false });
  const was = new Map();
  let now = 1, most = 0, astray = 0, felt = 0;
  for (let i = 0; i < 120 && s.phase === "live"; i++) {
    M.engine.step(s, DT); now += DT;
    const d = c.update({ state: s, now, cut: i === 0, eyes: s.qb.id });
    for (const m of d.men) {
      const o = m.it.lane, n = o ? Math.hypot(o[0], o[1]) : 0;
      const q = was.get(m.id), here = o && m.anim && m.anim.started && m.wL === 1 ? [m.it.x - o[0], m.it.y - o[1], m.anim.x, m.anim.y] : null;
      was.set(m.id, here);
      if (q && here) felt = Math.max(felt, Math.hypot(here[2] - q[2] - (here[0] - q[0]), here[3] - q[3] - (here[1] - q[1])));
      if (n < 0.2 || !here || m.offX || m.offZ) continue;
      most = Math.max(most, n);
      const hip = M.sk.toWorld(m.frame, M.sk.P(m.fk, 1));
      astray = Math.max(astray, Math.hypot(hip[0] - m.it.x, hip[1] - m.it.y));
    }
  }
  assert.ok(most > 0.4, `someone went round (${most})`);
  assert.ok(astray < 0.35, `his hips are where he was moved (${astray})`);
  assert.ok(felt < 0.01, `his legs keep to his own path (${felt})`);
});

test("only backs on play fakes go round, and blockers stay on their rushers", () => {
  let n = 0, moved = 0, widest = 0, blocker = 0, free = 0;
  for (const b of M.books.PLAYBOOK_ORDER) for (const play of M.books.PLAYBOOKS[b].plays) {
    const formation = (play.formations || []).find((f) => M.offense.FORMATIONS[f]?.qb === "center");
    if (!formation) continue;
    for (const coverage of ["cover3", "cover0"]) {
      n++;
      const s = snap({ seed: 2000 + n, formation, dir: n % 2 ? 1 : -1, concept: play.concept, runType: play.runType, kill: "stick", coverage, book: M.books.bookSetup(b, play, formation) });
      const lanes = M.lanes.createLanes(), staged = keptOff(s) ? M.lanes.createLanes() : null;
      let any = false;
      const watch = (list) => {
        for (const it of list) {
          const p = it.p, o = Math.abs(it.x - p.x);
          if (!o) continue;
          any = true;
          assert.ok(s.drop.fake > 0 && (p.pos === "RB" || p.pos === "FB"), `${play.concept} ${p.id}`);
          if (!p.block) { free = Math.max(free, o); continue; }
          blocker = Math.max(blocker, o);
          for (const d of s.rushers) {
            const was = Math.hypot(p.x - d.x, p.y - d.y);
            if (was < 1.8 || d.id === p.block.rusherId) widest = Math.max(widest, Math.hypot(it.x - d.x, it.y - d.y) - was);
          }
        }
      };
      for (let i = 0; i < 180 && s.phase === "live"; i++) {
        M.engine.step(s, DT);
        const list = items(s);
        lanes.update(list, s, { eyes: s.qb.id, dt: DT });
        watch(list);
        // Few backs come through him there, so they are also run through.
        if (staged) { const other = throughHim(s, items(s)); staged.update(other, s, { eyes: s.qb.id, dt: DT }); watch(other); }
      }
      if (any) moved++;
    }
  }
  assert.ok(n >= 30 && moved >= 10, `${moved} of ${n} snaps`);
  assert.ok(blocker <= 0.785 && free <= 0.855, `capped (${blocker}, ${free})`);
  assert.ok(widest <= 0.35, `a blocker's gap grew ${widest}`);
});

test("handoffs, plain dropbacks and other cameras keep their paths", () => {
  const run = snap({ concept: "zoneRun", runType: "insideZone" }), drop = snap({ formation: "ucDoubles", concept: "daggerStick" }), pass = snap();
  assert.ok(!drop.drop.fake);
  for (const [s, eyes] of [[run, run.qb.id], [drop, drop.qb.id], [pass, "o_X"]]) {
    const lanes = M.lanes.createLanes();
    for (let i = 0; i < 90 && s.phase !== "dead"; i++) {
      M.engine.step(s, DT);
      const list = items(s);
      lanes.update(list, s, { eyes, dt: DT });
      for (const it of list) assert.ok(it.x === it.p.x && it.y === it.p.y);
    }
  }
});

test("the guarded spot follows the camera that is drawn", () => {
  const seat = M.guard.createSeat(), p = { x: 10, y: 20 };
  assert.deepEqual([...seat("q", p, [10, 20, 1.8], null)], [10, 20, 1.8]);
  assert.deepEqual([...seat("q", p, [10.1, 20, 1.8], { x: 10, y: 20, z: 1.7 })], [10.1, 20, 1.8], "carried with the eye");
  assert.deepEqual([...seat("q", p, [10.1, 20, 1.8], { x: 10, y: 19.5, z: 1.7 })], [10, 19.5, 1.7], "trailing the eye");
  assert.deepEqual([...seat("q", p, null, { x: 10, y: 19.4, z: 1.7 })], [10, 19.4, 1.7], "while he is hidden");
  assert.equal(seat("q", p, null, null), null);
  assert.deepEqual([...seat("q", p, [10, 20, 1.8], { x: 40, y: 20, z: 15 })], [10, 20, 1.8], "a far camera is ignored");
  assert.equal(seat(null, null, null, null), null);
});

test("no body enters the camera while the quarterback is hidden", () => {
  const s = snap(), c = make({ layers: false }), hide = new Set([s.qb.id]);
  let least = 9, now = 1;
  for (let i = 0; i < 100; i++) {
    M.engine.step(s, DT); now += DT;
    // Aim the camera into the path of the man nearest it.
    const lens = { x: s.qb.x, y: s.qb.y - 0.3, z: 1.72, fwd: [0, 1, 0], fov: 60, aspect: 1.6 };
    c.look(lens);
    const d = c.update({ state: s, now, cut: i === 0, eyes: s.qb.id, hide });
    least = Math.min(least, gap(d, s.qb.id, [lens.x, lens.y, lens.z]));
  }
  assert.ok(least > 0.3, `nearest bone ${least}`);
});

test("a body on top of the camera is moved off and stays put while held", () => {
  const s = snap(), c = make({ layers: false }), hide = new Set([s.qb.id]);
  const man = s.byId.o_C, lens = { x: man.x + 0.05, y: man.y, z: 1.7, fwd: [0, 1, 0], fov: 60, aspect: 1.6 };
  c.look(lens);
  const frame = { state: s, now: 1, cut: true, eyes: s.qb.id, hide };
  const d = c.update(frame);
  assert.ok(gap(d, s.qb.id, [lens.x, lens.y, lens.z]) > 0.25);
  const m = d.men.find((q) => q.id === man.id), kept = Array.from(m.fk.gp);
  assert.ok(m.offX || m.offZ, "he was moved");
  c.update({ ...frame, now: 1.02, cut: false });
  assert.deepEqual(Array.from(m.fk.gp), kept, "held frame");
  M.engine.step(s, DT);
  c.update({ ...frame, now: 1.04, cut: false });
  const prev = M.sk.toWorld(m.before, m.prev.p), was = M.sk.toWorld(m.before, [kept[3], kept[4], kept[5]]);
  assert.ok(Math.hypot(prev[0] - was[0], prev[1] - was[1]) > 0.15, "the move is not carried into the next pose");
});
