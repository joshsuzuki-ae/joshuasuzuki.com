// Bodies stay where they were drawn as the All-22 replay runs off the end
// of its tape into the aftermath (qb/gfx/anim/aftermath.js).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { DT, PHASES, snap, record } from "./qb-camera-plays.js";
import { command, step } from "../qb/js/sim/engine.js";
import { SOLID } from "../qb/js/sim/solid.js";
import { createAftermath as createPage } from "../qb/fp/js/motion/aftermath.js";
import { createStateOverlay, replayViewState } from "../qb/fp/js/view.js";
import { parseClips } from "../qb/js/gameday/captured.js";
import { resolveTheme } from "../qb/js/render/teams.js";
import { createAftermath } from "../qb/gfx/anim/aftermath.js";
import { createCore, describeBuilds } from "../qb/gfx/anim/core.js";
import { parseGlb } from "../qb/gfx/anim/gltf.js";
import { parseLibrary } from "../qb/gfx/anim/locomotion/library.js";

const bytes = (f) => { const b = fs.readFileSync(new URL(`../qb/${f}`, import.meta.url)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
const theme = resolveTheme({ playbook: "reid", seedKey: "aftermath", kickoff: "day", weather: { kind: "clear" } });
const env = {
  clips: parseClips(bytes("js/gameday/assets/mocap.bin")), theme, layers: false,
  builds: describeBuilds({ receiver: await parseGlb(bytes("gfx/anim/assets/receiver_lod1.glb"), false) }, parseLibrary(bytes("gfx/anim/locomotion/assets/locomotion.bin"))),
};

// Runs `fn` on snaps without solid bodies, where a receiver is
// drawn detouring round the quarterback.
function unsolid(fn) {
  const was = SOLID.on;
  SOLID.on = false;
  try { return fn(); } finally { SOLID.on = was; }
}

// The engine refuses a run before 0.6 of the drop.
function scrambled(date, book) {
  const s = snap(date, book), frames = [];
  let ran = false;
  for (let i = 0; i < 1500 && s.phase !== "dead"; i++) {
    if (!ran && s.phase === "live" && s.t > Math.max(1.2, 0.7 * s.drop.setTime)) { ran = true; command(s, { type: "run", decidedAt: s.t }); }
    step(s);
    record(s, frames);
  }
  assert.equal(s.phase, "dead");
  return { s, frames };
}

// A scramble in which a receiver is about to run through the quarterback
// as the whistle blows, so that he is drawn detouring round him.
function crossing(back = 0.4) {
  const G = scrambled("2027-01-04", "johnson"), { s, frames } = G, all = [...s.offense, ...s.defense], last = frames.length - 1;
  assert.equal(s.result.kind, "scramble");
  const q = all.indexOf(s.qb) * 7, mate = s.offense.find((p) => p.pos === "WR"), k = all.indexOf(mate) * 7;
  const end = frames[last], x = end[q] - 0.1, y = end[q + 1] - back;
  for (let i = 0; i <= last; i++) frames[i].set([x, y - (last - i) * 5 * DT, Math.PI / 2, 0, 5, 0], k);
  return { ...G, all, last, mate };
}

function rig(G) {
  const { s, frames, all, last } = G, core = createCore(env), ov = createStateOverlay();
  const app = { frames, loopReplay: { i: last - 60, speed: 1, paused: false, hold: 0 }, replay: null };
  const page = createPage({ app, view: { mode: "sky" }, picture: () => ({ isNew: true, world: { world: { parts: { players: { core } } } } }), carryOn: { holds: () => false }, calm: () => false });
  const R = { core, lp: app.loopReplay, now: 1, cut: true, d: null };
  R.draw = () => {
    const lp = R.lp, i = lp.i, f = frames[i];
    all.forEach((p, k) => ([p.x, p.y, p.facing, p.vx, p.vy, p.down] = f.subarray(k * 7, k * 7 + 6)));
    const tape = { t: (i + 1) * DT, step: i, fraction: 0, phase: PHASES[f.at(-1)], holding: lp.paused || lp.hold > 0, paused: lp.paused };
    R.now += DT;
    page.frame(s, tape, DT);
    R.d = core.update({ state: replayViewState(s, tape, ov), theme, now: R.now, lead: 0, replay: true, tape, cut: R.cut, steadyEye: true });
    R.cut = false;
    return R.d;
  };
  R.step = () => {
    const lp = R.lp;
    if (!lp.paused && !(lp.hold > 0) && ++lp.i >= last) lp.hold = 0.55;
    return R.draw();
  };
  R.hips = (id = G.mate.id) => R.d.info.get(id).root.slice(0, 2);
  R.under = (id = G.mate.id) => R.d.list.find((it) => it.p.id === id);
  R.rewind = () => { Object.assign(R.lp, { i: last - 60, hold: 0, paused: false }); R.cut = true; };
  return R;
}
const far = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

// Plays into the aftermath and through its first moments.
function runOff(R, G) {
  R.rewind(); R.draw();
  while (R.lp.i < G.last - 1) R.step();
  const a = R.under().avoid, detour = a ? Math.hypot(a[0], a[1]) : 0;
  const m = R.d.men.find((o) => o.id === G.mate.id), off = Math.hypot(m.offX || 0, m.offZ || 0);
  let was = R.hips();
  R.step();
  assert.ok(R.d.loose && !R.d.cut, "runs on into the aftermath without a cut");
  assert.ok(!R.under().avoid, "the detour underneath is gone");
  const first = far(was, R.hips()), dt = R.d.dt;
  let worst = 0;
  for (let i = 0; i < 40; i++) { was = R.hips(); R.step(); worst = Math.max(worst, far(was, R.hips())); }
  return { detour, off, first, worst, dt };
}

const G = unsolid(() => crossing());

test("a receiver detouring round the quarterback does not jump as the aftermath begins", () => {
  const R = rig(G);
  for (const loop of [1, 2]) {
    const r = runOff(R, G);
    assert.ok(r.detour > 0.4, `he is detouring at the whistle (${r.detour})`);
    assert.ok(r.first < 0.2, `loop ${loop}: moves ${r.first} yd on the first frame`);
    assert.ok(r.worst < 0.25, `loop ${loop}: moves ${r.worst} yd in a later frame`);
  }
});

test("with solid bodies a receiver kept off the quarterback does not jump as the aftermath begins", () => {
  const P = crossing(0.2), R = rig(P);
  assert.equal(P.s.solid, 1);
  for (const loop of [1, 2]) {
    const r = runOff(R, P);
    assert.equal(r.detour, 0, "he takes no detour");
    assert.ok(r.off > 0.1, `he is kept off him at the whistle (${r.off})`);
    assert.ok(Math.abs(r.dt - DT) < 1e-6, `loop ${loop}: the first frame steps ${r.dt} s`);
    assert.ok(r.first < 0.2, `loop ${loop}: moves ${r.first} yd on the first frame`);
    assert.ok(r.worst < 0.25, `loop ${loop}: moves ${r.worst} yd in a later frame`);
  }
});

test("the eased body holds still in a pause and is let go on a scrub", () => {
  const R = rig(G);
  R.draw();
  while (R.lp.i < G.last) R.step();
  for (let i = 0; i < 5; i++) R.step();
  const was = R.hips();
  R.lp.paused = true;
  for (let i = 0; i < 10; i++) R.step();
  assert.equal(far(was, R.hips()), 0);
  R.lp.paused = false; R.step();
  assert.ok(far(was, R.hips()) < 0.25, "carries on after the pause");
  Object.assign(R.lp, { i: 20, hold: 0, paused: true });
  R.draw();
  const it = R.under();
  assert.ok(R.d.cut && far(R.hips(), [it.x, it.y]) < 0.3, "nothing of the ease is left on the tape");
});

test("only an aftermath come to from the tape asks for the ease", () => {
  const s = G.s, f = { state: { ...s, result: null }, now: 5.6, replay: true, tape: { step: 9, holding: true } };
  const A = createAftermath({ contact: null });
  A.tell({ state: s, id: 1, dt: DT, last: 9 });
  assert.equal(A.frame(f).handover, true);
  A.tell({ state: s, keep: true });
  A.frame({ state: s, now: 5 }); A.frame({ state: s, now: 5.5 });
  A.tell({ state: s, id: 2, dt: DT, last: 9, onward: true });
  const g = A.frame(f);
  assert.ok(!g.contactReplay && !g.handover, "carrying on from live play needs none");
});

test("the first aftermath a core shows steps on from the tape's last frame", () => {
  const s = G.s, at = (now, step, more) => ({ state: { ...s, result: null }, now, replay: true, tape: { step, holding: step === 9 }, ...more });
  for (const dt of [1 / 144, DT, 0.05]) {
    const A = createAftermath({ contact: null });
    A.frame(at(5, 8));
    A.tell({ state: s, id: 1, dt, last: 9 });
    const g = A.frame(at(5 + dt, 9));
    assert.ok(Math.abs(g.now - 5 - dt) < 1e-9 && Math.abs(g.deadFor - dt) < 1e-9, `steps ${g.now - 5} s for ${dt}`);
  }
  // Cut to, it opens at the time given.
  const A = createAftermath({ contact: null });
  A.frame(at(5, 8));
  A.tell({ state: s, id: 1, dt: DT, last: 9 });
  const g = A.frame(at(6, 9, { cut: true }));
  assert.ok(g.now === 6 && g.deadFor === 0);
});
