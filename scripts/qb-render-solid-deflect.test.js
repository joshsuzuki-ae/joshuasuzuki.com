"use strict";

// A pass met in flight, as drawn (qb/gfx/anim/layers/deflect.js), and the
// loose ball off any touch (qb/js/gameday/solid-loose.js).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const qb = path.join(__dirname, "..", "qb");
const load = (file) => import(pathToFileURL(path.join(qb, file)).href);
const bytes = (file) => { const b = fs.readFileSync(path.join(qb, file)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
const DT = 1 / 60;
const VIEW = { at: [26, 20, 12], f: [0, 1, 0], r: [1, 0, 0], u: [0, 0, 1], half: 0.5, perYard: 720, pxH: 720 };
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

const M = {};
let make;
test.before(async () => {
  const files = {
    core: "gfx/anim/core.js", cap: "js/gameday/captured.js", gltf: "gfx/anim/gltf.js", themes: "js/render/teams.js",
    lib: "gfx/anim/locomotion/library.js", ctl: "gfx/anim/ball.js", engine: "js/sim/engine.js", knobs: "js/sim/knobs.js",
    field: "js/sim/field.js", body: "js/sim/ball-body.js", meet: "js/sim/catch-body.js", loose: "js/gameday/solid-loose.js", motion: "js/gameday/motion.js",
    tail: "fp/js/incompletion-tail.js", read: "gfx/anim/layers/deflect/read.js",
    shape: "gfx/anim/layers/deflect/shape.js", sk: "gfx/anim/skeleton.js", vec: "gfx/anim/vec.js", trunk: "gfx/anim/layers/catch/body.js",
  };
  await Promise.all(Object.entries(files).map(async ([k, f]) => (M[k] = await load(f))));
  const builds = M.core.describeBuilds({ receiver: await M.gltf.parseGlb(bytes("gfx/anim/assets/receiver_lod1.glb"), false) }, M.lib.parseLibrary(bytes("gfx/anim/locomotion/assets/locomotion.bin")));
  M.theme = M.themes.resolveTheme({ playbook: "reid", seedKey: "deflect", kickoff: "day", weather: { kind: "clear" } });
  const clips = M.cap.parseClips(bytes("js/gameday/assets/mocap.bin"));
  make = () => M.core.createCore({ clips, theme: M.theme, builds, layers: ["catch", "carry", "deflect"], passer: false });
});

// A flat throw down the field with one linebacker standing in its way.
// `rolls` fixes the dice drawn for him (ball-body.js launchBody). `alone`
// keeps his back turned and leaves the catch to the receiver, who would
// otherwise sometimes be contested by him.
function staged({ off = 0.3, at = 12, len = 22, z = 1.3, pick = 0, sure = 2, stay = false, turn = 0, run = 0, looks = 0, rolls = null, alone = false } = {}) {
  const { createSnap, command, step } = M.engine, F = M.body.FLIGHT_BODY, B = M.meet.CATCH_BODY;
  const s = createSnap({ seed: 42, knobs: M.knobs.KNOBS, los: 30, ballX: M.field.FIELD_WIDTH / 2, dir: 1, down: 1, togo: 10, formation: "gunDoubles", concept: "verts", kill: "smash", coverage: "cover3", auto: true });
  command(s, { type: "snap" });
  for (let i = 0; i < 80; i++) step(s, DT);
  const r = s.receivers[0];
  command(s, { type: "throw", id: r.id, throwType: "bullet" });
  for (let i = 0; i < 120 && s.ball.state !== "air"; i++) step(s, DT);
  assert.equal(s.ball.state, "air");
  const b = s.ball, x = b.from.x, y = b.from.y;
  const lb = s.defense.find((d) => d.pos === "LB" && !d.rush) || s.defense.find((d) => !d.rush);
  const others = [...s.offense, ...s.defense].filter((p) => p !== s.qb && p !== r && p !== lb);
  others.forEach((p, i) => Object.assign(p, { x: 4 + (i % 10) * 4.5, y: y + 45 + (i > 9 ? 5 : 0), vx: 0, vy: 0 }));
  Object.assign(r, { x, y: y + len, vx: 0, vy: 0 });
  Object.assign(lb, { x: x + off, y: y + at - run * (at / 28), vx: 0, vy: run, facing: -Math.PI / 2 + turn, faceTarget: turn ? { x: x + off + 10 * Math.sin(turn), y: y + at - 10 * Math.cos(turn) } : { x, y } });
  b.target = { x, y: y + len, z };
  b.T = len / 28; b.dist = len; b.t = 0;
  b.releaseZ = b.z = b.catchZ = z;
  b.vz0 = 0.5 * 10.73 * b.T;
  b.apex = z + (b.vz0 * b.vz0) / (2 * 10.73);
  b.x = x; b.y = y; b.releaseT = s.t;
  delete b.meet;
  s.reaches = []; s.ballTouch = null;
  const was = { pick: F.pick, sure: F.sure, lookShare: F.lookShare }, reach = B.reach;
  Object.assign(F, { pick, sure, lookShare: looks });
  if (alone) B.reach = -1;
  M.body.launchBody(s, b, { targetId: r.id });
  if (rolls) Object.assign(b.lane.men.find((q) => q.id === lb.id), rolls);
  const held = { x: lb.x, y: lb.y, vx: 0, vy: 0, ...(alone ? { facing: lb.facing } : {}) };
  return { s, lb, r, x: lb.x, y: lb.y, facing: lb.facing, stay: stay && held, run, hide: new Set(others.map((p) => p.id)), done: () => { Object.assign(F, was); B.reach = reach; } };
}

function watch(opts, { fps = 60, after = 1, extra = {}, each, view = VIEW, eyes = false, sized = null } = {}) {
  const S = staged(opts), { s, lb, hide } = S, core = make(), motion = M.ctl.createBallMotion(), dt = 1 / fps;
  const out = { S, core, rows: [], up: 0, hand: Infinity, met: null };
  let now = 1, acc = 0, since = -1, film = null;
  if (eyes) { extra = { ...extra, eyes: s.qb.id }; view = { ...VIEW, at: [s.ball.from.x, s.ball.from.y - 0.6, 1.9] }; }
  try {
    for (let i = 0; i < 400 && since < after; i++) {
      now += dt; acc += dt;
      while (acc > DT - 1e-9) { acc -= DT; if (film) film.step(); else { M.engine.step(s, DT); if (S.stay) Object.assign(lb, S.stay); if (S.run) Object.assign(lb, { x: S.x, y: (S.y += S.run * DT), vx: 0, vy: S.run, facing: S.facing }); } if (!film && s.phase === "dead") film = M.tail.createIncompleteTail(s, {}); }
      const frame = { state: s, theme: M.theme, now, lead: Math.max(0, acc), cut: i === 0, hide, ...extra, ...(sized ? { ballScale: sized(s) } : {}) };
      const d = core.update(frame), ball = motion.step(frame, d, view);
      assert.equal(core.layerErrors.length, 0, core.layerErrors[0] && String(core.layerErrors[0].err.stack));
      const m = core.men.get(lb.id), D = m.deflect && m.deflect.on ? m.deflect : null, h = d.info.get(lb.id).hands;
      assert.ok(m.fk.gp.every(Number.isFinite), "finite pose");
      const k = s.ballTouch;
      if (!k && D) out.up = Math.max(out.up, D.hands);
      if (k) {
        since = since < 0 ? 0 : since + dt;
        const u = s.t + d.lead - k.t - M.loose.waitOf(s, k);
        if (!out.met && u >= -1e-4 && ball) out.met = { at: ball.at.slice(), goal: D && D.at.slice(), style: D && D.style, mode: D && D.mode, u };
        if (ball && Math.abs(u) < 0.08) out.hand = Math.min(out.hand, dist(h[0], ball.at), dist(h[1], ball.at));
      }
      if (ball) out.rows.push({ since, at: ball.at.slice(), stage: ball.stage, nose: ball.pose.nose.slice() });
      if (each) each({ core, motion, frame, d, m, ball, since });
      out.film = film;
      if (!k && s.ball.state !== "air") break;
    }
  } finally { S.done(); }
  return out;
}

const TOUCH = { t: 3, by: "d_MIKE", kind: "tip", part: "hand", x: 26, y: 40, z: 1.8, force: 0.6, lane: true, with: null, out: { vx: 3, vy: 6, vz: 2 } };

test("a loose ball leaves as it was sent, bounces and comes to rest", () => {
  const run = M.loose.looseRun(TOUCH, { x: 26, y: 30 }), a = { ...run.at(0, {}) }, b = { ...run.at(0.2, {}) };
  assert.ok(dist([a.x, a.y, a.z], [26, 40, 1.8]) < 1e-6);
  assert.ok(Math.abs(b.x - 26.6) < 1e-6 && Math.abs(b.y - 41.2) < 1e-6);
  assert.ok(run.hits.length >= 2, "bounces");
  const hop = run.at(run.hits[0].t + 0.12, {});
  assert.ok(hop.z > 0.25, "comes back up off the turf");
  const end = { ...run.at(20, {}) }, later = run.at(21, {});
  assert.equal(end.x, later.x);
  assert.ok(end.z < 0.2);
  // The same touch gives the same run.
  const again = M.loose.looseRun({ ...TOUCH }, { x: 26, y: 30 }).at(1.3, {});
  assert.deepEqual({ ...again }, { ...run.at(1.3, {}) });
});

test("even a high pop-up lies still before the incompletion tail ends", () => {
  const end = M.tail.INCOMPLETION_TAIL_SEC;
  assert.ok(end > 1);
  for (const z of [0.3, 1.2, 2, 2.8]) for (const vz of [-5, 0, 2.5, 4.5, 6]) for (const late of [-0.1, 0, 0.016]) {
    const run = M.loose.looseRun({ ...TOUCH, z, out: { vx: 5, vy: 9, vz } }, null, late), what = JSON.stringify({ z, vz, late });
    assert.ok(run.hits.length >= 2 && run.lands < 0.8, `${what}: lands ${run.lands}`);
    const a = { ...run.at(end - DT, {}) }, b = run.at(end + 5, {});
    assert.ok(a.z < 0.13 && Math.hypot(a.x - b.x, a.y - b.y) < 1e-6, `${what}: still moving at ${end}`);
    assert.ok(Math.abs(Math.sin(a.tumble)) < 1e-6, `${what}: lies flat`);
  }
});

test("the flight clock is continuous and can be read both ways", () => {
  const { flownAt, shownAt } = M.loose;
  let was = 0;
  for (let t = 0; t <= 1.5; t += 0.01) {
    const e = flownAt(t, 1.5, 0.1);
    assert.ok(e >= was && e - was < 0.014 && e <= t + 1e-9);
    if (e > 0) assert.ok(Math.abs(shownAt(e, 1.5, 0.1) - t) < 1e-4);
    was = e;
  }
  assert.equal(flownAt(1, 1.5, 0.1), 1);
});

test("hands go up before the ball, meet it, and it flies on loose", () => {
  const o = watch({}), k = o.S.s.ballTouch;
  assert.ok(k && k.lane && k.out, JSON.stringify(k));
  assert.ok(o.up > 0.9, `hands up ${o.up}`);
  assert.ok(o.hand < 0.2, `hand ${o.hand} from the ball`);
  assert.ok(dist(o.met.at, o.met.goal) < 0.25);
  const L = o.rows.filter((r) => r.stage === "loose");
  assert.ok(L.length > 40);
  const a = L[0].at, z = L[L.length - 1].at;
  assert.ok(Math.hypot(z[0] - a[0], z[1] - a[1]) > 0.5, "travels on");
  let spin = 0;
  for (let i = 1; i < L.length; i++) spin += Math.acos(Math.min(1, L[i].nose.reduce((q, v, j) => q + v * L[i - 1].nose[j], 0)));
  assert.ok(spin > 6, `tumbles ${spin}`);
  // The tail, deadBall and the drawn ball agree.
  assert.ok(o.film.tail.touch);
  const g = M.motion.deadBall(o.S.s, 0.9), t = M.tail.sampleTailBall(o.film.tail, 0.9);
  assert.ok(g.loose && Math.hypot(g.x - t.x, g.y - t.y) < 0.05);
});

test("every tip is met by an arm stretched clear of the body, and held out after", () => {
  // Square on, high, off to a side, and side-on while running away.
  const cases = [{ off: 0.1, z: 1.4 }, { off: 0.4, z: 1.8 }, { off: 0.9 }, { off: -0.5, z: 1.8, turn: 1.6, run: 4 }, { off: 0.4, z: 1.4, turn: -1.6 }];
  for (const c of cases) {
    let met = null, held = 0;
    const o = watch(c, { after: 0.6, each({ d, m, since }) {
      if (since < 0 || !m.deflect || !m.deflect.on) return;
      const B = M.shape.shapeOf(m), h = d.info.get(m.id).hands, k = m.frame.k;
      const arms = [0, 1].map((i) => { const A = m.sk.sides[i]; return { ext: dist(M.sk.P(m.fk, A.arm.a), M.sk.P(m.fk, A.hand)) / (A.arm.lu + A.arm.ll), room: M.shape.gapTo(B, h[i]) / k }; });
      const a = m.deflect.one >= 0 ? arms[m.deflect.one] : arms[0].room > arms[1].room ? arms[0] : arms[1];
      if (!met && m.deflect.u >= 0) met = a;
      if (met && a.ext > 0.75 && a.room > 0.2) held += DT;
    } });
    const k = o.S.s.ballTouch, what = JSON.stringify(c);
    assert.ok(k && k.kind === "tip", `${what}: ${JSON.stringify(k)}`);
    assert.ok(met && met.ext > 0.85 && met.room > 0.25, `${what}: ${JSON.stringify(met)}`);
    assert.ok(held > 0.3, `${what}: held ${held}`);
    assert.ok(o.hand < 0.25, `${what}: hand ${o.hand}`);
  }
});

test("a miss still shows the attempt", () => {
  const o = watch({ sure: -1, off: 0.95, stay: true }, { after: 0.2 });
  const r = o.S.s.reaches.find((q) => q.id === o.S.lb.id);
  assert.ok(r && !r.hit);
  assert.ok(!o.S.s.ballTouch || !o.S.s.ballTouch.lane);
  assert.ok(o.up > 0.8, `hands up ${o.up}`);
});

test("a reach told at the last moment starts from where he is", () => {
  let told = null, was = null, first = null, hand = 0, body = 0;
  const o = watch({ sure: -1, off: 1.1, len: 30, z: 2, stay: true, turn: 2 }, { after: 0.2, each({ d, m, frame }) {
    const s = frame.state, b = s.ball, p = m.it.p, h = d.info.get(m.id).hands;
    const now = { h: h.map((v) => v.slice()), pel: Array.from(M.sk.P(m.fk, 1)) };
    if (!told) {
      s.reaches.length = 0;
      if (s.t - b.releaseT > 12 / 28 - 0.07) {
        told = { id: m.id, t0: s.t, t: s.t + 0.054, t1: s.t + 0.354, kind: "lane", x: b.from.x, y: p.y, z: 2.4, hand: "right", hit: false, held: false };
        s.reaches.push(told);
      }
    } else if (m.deflect && m.deflect.on) {
      if (first === null) first = m.deflect.hands;
      if (s.t < told.t1) {
        hand = Math.max(hand, dist(now.h[0], was.h[0]), dist(now.h[1], was.h[1]));
        body = Math.max(body, dist(now.pel, was.pel));
      }
    }
    was = now;
  } });
  const what = JSON.stringify({ first, hand, body, up: o.up });
  assert.ok(first !== null && first < 0.1, what);
  assert.ok(o.up > 0.8, what);
  assert.ok(hand < 0.35 && body < 0.08, what);
});

test("a ball picked in the lane is caught where it was met", () => {
  // (Even a sure catch is held 85% of the time, and less at the fingertips.)
  const o = watch({ pick: 5, off: 0.1, z: 1.1, rolls: { u: 0.2, keep: 0.1 } }, { after: 0.8 });
  const k = o.S.s.ballTouch;
  assert.ok(k && k.lane && !k.out, JSON.stringify(k));
  assert.equal(o.met.mode, "held");
  assert.ok(o.hand < 0.2, `hand ${o.hand}`);
  assert.ok(dist(o.met.at, [k.x, k.y, k.z]) < 0.5);
  assert.equal(o.rows[o.rows.length - 1].stage, `hold:${o.S.lb.id}`);
});

test("holds up at 20 fps, at 1.75 scale, on a held frame and across a cut", () => {
  let held = false, cut = false;
  const o = watch({}, { fps: 20, after: 0.5, extra: { scale: 1.75, ballScale: 3 }, each({ core, motion, frame, m, ball, since }) {
    if (!held && m.deflect && m.deflect.on && m.deflect.hands > 0.5) {
      held = true;
      const was = Array.from(m.fk.gp);
      const d = core.update({ ...frame, cut: false }), b = motion.step({ ...frame, cut: false }, d, VIEW);
      assert.ok(was.every((v, i) => Math.abs(v - m.fk.gp[i]) < 1e-3), "still on a held frame");
      assert.ok(dist(b.at, ball.at) < 1e-3);
    }
    if (!cut && since > 0.2) {
      cut = true;
      const d = core.update({ ...frame, cut: true }), b = motion.step({ ...frame, cut: true }, d, VIEW);
      assert.ok(b.at.every(Number.isFinite) && m.fk.gp.every(Number.isFinite));
    }
  } });
  assert.ok(held && cut && o.up > 0.8);
});

test("a foreseen hit on a helmet carried ahead agrees with the simulation's sweep", () => {
  const F = M.body.FLIGHT_BODY;
  let hits = 0, misses = 0;
  for (const off of [-0.45, 0.45]) for (const turn of [-1.3, 1.3]) {
    // Facing 0 looks along +x; the throw goes along +y.
    const S = staged({ off, z: 1.2, sure: -1, stay: true }), { s, lb } = S, b = s.ball;
    try {
      const m = b.lane.men.find((q) => q.id === lb.id);
      Object.assign(m, { guards: false, guard: false, done: true, side: 0 });
      s.reaches = [];
      const facing = Math.PI / 2 + turn, hold = () => Object.assign(lb, S.stay, { facing });
      hold();
      let seen = false, hit = null;
      for (let i = 0; i < 60 && !hit && s.t - b.releaseT < b.T; i++) {
        if (!seen && M.read.strikes(s, lb, lb.x, lb.y, 0, 0, s.t - b.releaseT, 0.2, {})) seen = true;
        s.t += DT;
        hit = M.body.flightBody(s, DT);
        hold();
      }
      const what = JSON.stringify({ off, turn, across: M.body.foreAcross(lb, b.lane.ux, b.lane.uy), hit: s.ballTouch && s.ballTouch.part });
      assert.equal(seen, !!hit, what);
      if (hit) hits++; else misses++;
    } finally { S.done(); }
  }
  assert.ok(F.fore > 0 && hits === 2 && misses === 2, `${hits} hits, ${misses} misses`);
});

test("a defender who guards his helmet with his hands is not foreseen taking a body hit", () => {
  const S = staged({ off: 0.05, z: 1.2, sure: -1, stay: true }), { s, lb } = S, b = s.ball;
  try {
    const m = b.lane.men.find((q) => q.id === lb.id);
    s.reaches = [];
    const now = 12 / 28 - 0.1, foresees = () => M.read.strikes(s, lb, lb.x, lb.y, 0, 0, now, 0.2, {});
    m.guards = true;
    assert.equal(foresees(), false);
    m.guards = false;
    assert.equal(foresees(), true);
  } finally { S.done(); }
  const o = watch({ off: 0.05, z: 1.2, sure: -1, stay: true }, { after: 0.3 }), k = o.S.s.ballTouch;
  assert.ok(k && k.kind === "tip", JSON.stringify(k));
  assert.ok(o.up > 0.8 && o.hand < 0.25, `up ${o.up}, hand ${o.hand}`);
});

test("a defender with his back turned looks round for the ball, and is not foreseen taking it on the body", () => {
  const back = { off: 0.1, at: 19.8, len: 22, z: 1.3, sure: -1, stay: true, turn: Math.PI, looks: 1, alone: true, rolls: { go: 0.5, v: 0.5, w: 0.5 } };
  const S = staged(back), { s, lb } = S, b = s.ball;
  try {
    const m = b.lane.men.find((q) => q.id === lb.id), now = back.at / 28 - 0.15;
    const foresees = () => M.read.strikes(s, lb, lb.x, lb.y, 0, 0, now, 0.2, {});
    assert.ok(m.looks);
    assert.equal(foresees(), false, "before his reach is written");
    m.guards = false;
    assert.equal(foresees(), true, "one who doesn't look round is struck");
    s.reaches = [{ id: lb.id, t0: s.t, t: b.releaseT + now + 0.17, t1: b.releaseT + now + 0.4, kind: "lane", x: lb.x + 1, y: lb.y, z: 1.5, hand: "left", hit: null, look: true }];
    assert.equal(foresees(), false, "once it is");
  } finally { S.done(); }
  // Further from the catch the same man takes it on the body.
  const far = staged({ ...back, at: 12, z: 1.0 });
  try {
    assert.equal(M.read.strikes(far.s, far.lb, far.lb.x, far.lb.y, 0, 0, 12 / 28 - 0.15, 0.2, {}), true);
  } finally { far.done(); }

  // Degrees off the way back to the passer.
  const off = (a) => (Math.abs(Math.atan2(Math.sin(a + Math.PI / 2), Math.cos(a + Math.PI / 2))) * 180) / Math.PI;
  for (const c of [back, { ...back, off: -0.15 }, { ...back, stay: false, run: 4, off: 0.15 }]) {
    let before = null, met = null, struck = 0;
    const o = watch(c, { after: 0.4, each({ m, frame }) {
      const h = M.vec.qv(M.sk.Q(m.fk, 6), [0, 0, 1]);
      const now = { head: off(m.frame.face + Math.atan2(h[0], h[2])), chest: off(m.frame.face + M.trunk.chestYaw(m.fk)) };
      const D = m.deflect && m.deflect.on ? m.deflect : null;
      if (!frame.state.reaches.some((r) => r.look)) before = now;
      if (D && D.style === "struck") struck++;
      if (D && !met && D.u >= 0) met = { ...now, one: D.one };
    } });
    const k = o.S.s.ballTouch, what = JSON.stringify({ c, before, met });
    assert.ok(k && k.kind === "tip" && o.S.s.reaches.some((r) => r.look), `${what}: ${JSON.stringify(k)}`);
    assert.equal(struck, 0, what);
    assert.ok(before && met && met.one >= 0, what);
    assert.ok(met.head < 45 && met.head < before.head - 60, what);
    assert.ok(met.chest < 100 && met.chest < before.chest - 45, what);
    assert.ok(o.up > 0.8 && o.hand < 0.25, `${what}: up ${o.up}, hand ${o.hand}`);
  }
});

test("a free rusher struck too soon to guard is foreseen taking it on the body", () => {
  const F = M.body.FLIGHT_BODY, kinds = [];
  for (const at of [3.1, 3.3, 3.5, 4.5]) {
    const S = staged({ off: 0.05, at, z: 1.1, sure: -1, stay: true }), { s, lb } = S, b = s.ball;
    try {
      lb.rush = { phase: "free" };
      M.body.launchBody(s, b, { targetId: s.receivers[0].id });
      const m = b.lane.men.find((q) => q.id === lb.id);
      Object.assign(m, { guards: true, held: false, done: true });
      s.reaches = [];
      const seen = M.read.strikes(s, lb, lb.x, lb.y, 0, 0, 0, 0.3, {});
      let hit = null;
      for (let i = 0; i < 30 && !hit; i++) { s.t += DT; hit = M.body.flightBody(s, DT); Object.assign(lb, S.stay, { rush: { phase: "free" } }); }
      const k = s.ballTouch, e = k ? k.t - b.releaseT : NaN, what = JSON.stringify({ at, e, k });
      assert.ok(k, what);
      const early = k.part === "body" || k.part === "helmet";
      if (early) assert.ok(e < F.guardRushFrom, what);
      assert.equal(seen, early, what);
      kinds.push(early);
    } finally { S.done(); }
  }
  assert.ok(kinds.includes(true) && kinds.includes(false));
});

test("a miss by a man with his back turned has him looking round from the start", () => {
  let first = null, turned = 0;
  const o = watch({ off: 0.55, at: 19.8, len: 22, z: 1.3, sure: -1, stay: true, turn: Math.PI, looks: 1, alone: true, rolls: { go: 0, v: 0.5, w: 0.5 } }, { after: 0.3, each({ m }) {
    const D = m.deflect && m.deflect.on ? m.deflect : null;
    if (!D) return;
    if (!first) first = { look: !!(D.r && D.r.look), round: D.round };
    turned = Math.max(turned, Math.abs(D.turned || 0));
  } });
  const r = o.S.s.reaches.find((q) => q.id === o.S.lb.id), what = JSON.stringify({ r, first, turned, up: o.up, k: o.S.s.ballTouch });
  assert.ok(r && r.look && r.hit === false, what);
  assert.deepEqual(first, { look: true, round: true }, what);
  assert.ok(turned > 0.5 && o.up > 0.8, what);
});

test("a ball met in the lane changes size gently and comes down toward true size", () => {
  const sm = (t) => { const u = Math.min(1, Math.max(0, t)); return u * u * (3 - 2 * u); };
  // First Person's ramp in flight.
  const ramp = (s) => {
    const b = s.ball, t = s.t - b.releaseT, over = Math.min(0.25, b.T / 3);
    return b.state === "air" ? 1 + 0.5 * sm(t / over) * sm((b.T - t) / over) : 1;
  };
  const pick = { pick: 5, off: 0.1, z: 1.1, rolls: { u: 0.2, keep: 0.1 } };
  const run = (opts, eyes) => {
    const rows = [];
    const o = watch(opts, { after: 1, view: eyes ? VIEW : { ...VIEW, at: [26, -10, 30], perYard: 300 }, each({ ball, since }) {
      if (ball) rows.push({ since, stage: ball.stage, k: ball.size / 0.31 });
    }, sized: ramp, eyes });
    let most = 0, after = 0;
    for (let i = 1; i < rows.length; i++) {
      const d = Math.abs(rows[i].k / rows[i - 1].k - 1);
      most = Math.max(most, d);
      if (rows[i].since > 0) after = Math.max(after, d);
    }
    return { kind: o.S.s.ballTouch.kind, most, after, met: rows.find((r) => r.since >= 0).k, end: rows[rows.length - 1].k };
  };
  for (const eyes of [true, false]) {
    const p = run(pick, eyes), t = run({ at: 4.5, len: 30, off: 0.2, z: 1.3 }, eyes), what = JSON.stringify({ eyes, p, t });
    assert.equal(p.kind, "pick", what);
    assert.ok(p.most < 0.07 && p.after < (eyes ? 0.018 : 0.026) && Math.abs(p.end - 1) < 0.01, what);
    assert.ok(t.most < 0.07 && t.after < 0.02, what);
    if (eyes) assert.ok(t.end < 1.2, what);
  }
});

test("without solid bodies nothing of it runs", () => {
  const s = { solid: false, t: 3, reaches: [{ id: "d_MIKE", t0: 2.6, t: 3, t1: 3.3, kind: "lane", x: 26, y: 40, z: 1.8, hand: "left", hit: true }], ballTouch: TOUCH, ball: { state: "dead", x: 26, y: 40, z: 1.8, T: 1, releaseT: 2.5, from: { x: 26, y: 30 }, target: { x: 26, y: 50, z: 1.5 } } };
  assert.equal(M.loose.looseTouch(s), null);
  assert.equal(M.read.laneTouch(s), null);
  assert.equal(M.read.ownsLane(s, "d_MIKE"), false);
  assert.equal(M.loose.keepsTime(s), false);
});
