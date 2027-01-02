"use strict";

// After the throw, seen from the quarterback's helmet: his arm follows
// through across the body and stays out of sight
// (qb/gfx/anim/layers/eyes/follow.js), and teammates close to the lens
// keep their arms down (qb/gfx/anim/layers/react/foreground.js).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const qb = path.join(__dirname, "..", "qb");
const load = (file) => import(pathToFileURL(path.join(qb, file)).href);
const bytes = (file) => { const b = fs.readFileSync(path.join(qb, file)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
const DT = 1 / 60, RAD = Math.PI / 180;
let M, env, V;

test.before(async () => {
  const files = { core: "gfx/anim/core.js", cap: "js/gameday/captured.js", gltf: "gfx/anim/gltf.js", themes: "js/render/teams.js", lib: "gfx/anim/locomotion/library.js",
    E: "js/sim/engine.js", knobs: "js/sim/knobs.js", motion: "js/gameday/motion.js", sk: "gfx/anim/skeleton.js", vec: "gfx/anim/vec.js",
    pack: "gfx/players/pack.js", grip: "gfx/players/grip.js", hands: "gfx/players/hands.js", plays: "../scripts/gfx-preview/plays.js", cast: "gfx/anim/layers/react/cast.js", near: "gfx/anim/layers/react/foreground.js" };
  M = Object.fromEntries(await Promise.all(Object.entries(files).map(async ([k, f]) => [k, await load(f)])));
  V = M.vec;
  const builds = M.core.describeBuilds({ receiver: await M.gltf.parseGlb(bytes("gfx/anim/assets/receiver_lod1.glb"), false) }, M.lib.parseLibrary(bytes("gfx/anim/locomotion/assets/locomotion.bin")));
  env = { builds, clips: M.cap.parseClips(bytes("js/gameday/assets/mocap.bin")), theme: M.themes.resolveTheme({ playbook: "reid", seedKey: "arm", kickoff: "day", weather: { kind: "clear" } }) };
});

function snap(concept = "curlFlat", formation = "gunDoubles") {
  const s = M.E.createSnap({ knobs: M.knobs.KNOBS, los: 35, ballX: 160 / 6, dir: 1, down: 1, togo: 10, formation, concept, kill: "verts", coverage: "cover3", seed: 3302, auto: true, playClock: 20 });
  M.E.command(s, { type: "set" });
  return s;
}
function tick(s) {
  if (s.phase === "presnap") M.E.command(s, { type: "snap" });
  M.E.step(s, M.E.DT);
}
const angle = (a, b) => Math.acos(Math.max(-1, Math.min(1, V.dot(V.norm(a), V.norm(b))))) / RAD;
const errors = (core) => core.layerErrors.map((e) => String(e.err && e.err.stack));

// Throws and watches through his eyes. `cam(t)` gives the camera `t`
// seconds after the release: { up, pitch, fov, turn }.
function thrown({ type = "bullet", run = 0, concept, formation, at = 1.8, aspect = 16 / 9, cam = () => ({}), until = 1.1, each = () => {} } = {}) {
  const s = snap(concept, formation);
  for (const d of s.defense) d.down = 99;
  const flip = concept === "shovel", id = (flip ? s.offense.find((p) => p.routeKey === "shovel") : s.offense.find((p) => p.routeKey && p !== s.byRole.rb)).id;
  const core = M.core.createCore({ ...env, layers: ["eyes"] });
  const hide = new Set([...s.offense, ...s.defense].filter((p) => p !== s.qb).map((p) => p.id));
  let eye = [s.qb.x, s.qb.y, 1.8], now = 1, first = true, sent = false, was = null;
  const out = { middle: -9, shown: 0, late: 0, left: 9, wrist: 0, elbow: 0, n: 0, jump: 0, frames: 0, s };
  while (s.phase !== "dead" && s.t < 8) {
    if (!sent && s.phase === "live" && s.t >= at) { sent = true; assert.ok(M.E.command(s, { type: "throw", id, throwType: type })); }
    tick(s);
    if (s.phase === "presnap" || s.t < at - 0.4) continue;
    const ti = s.throwInfo;
    if (ti && run) ti.run = { speed: run };
    const t = ti ? s.t - ti.t - (flip ? 0 : M.motion.releaseLag(s.ball)) : -1;
    if (t > until || s.phase === "dead") break;
    const { up = 0, pitch = -0.07, fov = 66, turn = 0 } = cam(Math.max(0, t)), a = Math.PI / 2 + turn;
    const fwd = [Math.cos(a) * Math.cos(pitch), Math.sin(a) * Math.cos(pitch), Math.sin(pitch)], right = [Math.sin(a), -Math.cos(a), 0], top = V.cross(right, fwd);
    core.look({ x: eye[0], y: eye[1], z: eye[2] + up, fwd, fov, aspect });
    const d = core.update({ state: s, theme: env.theme, now: (now += DT), cut: first, eyes: s.qb.id, hide });
    first = false;
    assert.deepEqual(errors(core), []);
    const info = d.info.get(s.qb.id), m = d.men.find((q) => q.id === s.qb.id);
    eye = info.eye.slice();
    if (t <= 0) continue;
    const o = [eye[0], eye[1], eye[2] + up], h = Math.tan((fov * RAD) / 2);
    const J = (b) => V.sub(M.sk.toWorld(m.frame, M.sk.P(m.fk, b)), o);
    const see = (p) => { const z = V.dot(p, fwd); return [V.dot(p, right) / z / h, V.dot(p, top) / z / h, z]; };
    const inside = (p) => { const q = see(p); return q[2] > 0.02 && Math.abs(q[0]) < aspect && Math.abs(q[1]) < 1; };
    const arms = m.sk.sides.map((S) => {
      const sh = J(S.arm.a), e = J(S.arm.b), w = J(S.hand), k = J(S.fingers);
      return { sh, e, w, k, seen: [w, k, V.mad(k, V.sub(k, w), 0.9), e, V.mix(e, w, 0.5)].some(inside) };
    });
    const R = arms[1], seen = arms[0].seen || R.seen;
    out.frames++;
    if (seen) out.shown += DT;
    if (seen && t > 0.7) out.late++;
    if (t > 0.08 && inside(R.w)) {
      out.left = Math.min(out.left, see(R.w)[0]);
      if (Math.abs(see(R.w)[0]) < 0.35) out.middle = Math.max(out.middle, see(R.w)[1]);
      out.wrist = Math.max(out.wrist, angle(V.sub(R.w, R.e), V.sub(R.k, R.w)));
      out.elbow += angle(V.sub(R.sh, R.e), V.sub(R.w, R.e)); out.n++;
    }
    if (was && (seen || was.seen)) out.jump = Math.max(out.jump, V.dist(was.w, R.w));
    was = { w: R.w, seen };
    each({ t, core, s, m, hide, now, d });
  }
  out.elbow /= Math.max(1, out.n);
  return out;
}

test("bullets, lobs and throws on the run follow through across the body with a bent elbow and a firm wrist", () => {
  const bullet = thrown(), lob = thrown({ type: "lob" }), run = thrown({ run: 6 });
  for (const [name, r] of Object.entries({ bullet, lob, run })) {
    assert.ok(r.shown > 0.2 && r.shown < 0.6, `${name} shown ${r.shown}`);
    assert.ok(r.left < 0, `${name} came across only to ${r.left}`);
    assert.ok(r.middle < -0.55, `${name} crossed the middle at ${r.middle}`);
    assert.ok(r.wrist < 45, `${name} wrist bent ${r.wrist}`);
    assert.ok(r.elbow > 85 && r.elbow < 140, `${name} elbow ${r.elbow}`);
    assert.ok(r.jump < 0.15, `${name} jumped ${r.jump}`);
    assert.equal(r.late, 0, `${name} lingers`);
  }
  assert.ok(lob.shown > bullet.shown);
});

test("the fingers let go of their grip and loosen right after release", async () => {
  const head = (await M.pack.readPack(bytes("gfx/players/assets/players.bin"))).head, kind = Object.keys(head.grips)[0];
  const g = M.grip.gripsOf(head, [`${kind}/hand_l`, `${kind}/hand_r`]), out = new Float32Array(M.hands.FINGER_TEXELS * 4), seat = new Float32Array(6);
  let held = 0, after = 1;
  thrown({ until: 0.15, each: ({ t, m }) => {
    if (!held) {
      // The same hand closed on the ball just before.
      const own = m.grip.eyes, man = { ...m, grip: { ...m.grip, on: 1, eyes: { ...own, on: [0, 1], loose: false } } };
      M.grip.noteGrip(g, man, DT, true, true); M.grip.stepGrip(g, null, out, 0, seat);
      held = g.pair.hands[1].on;
    }
    M.grip.noteGrip(g, m, DT, false, true); M.grip.stepGrip(g, null, out, 0, seat);
    if (t > 0.1) after = g.pair.hands[1].on;
  } });
  assert.ok(held > 0.9, `held ${held}`);
  assert.ok(after < 0.05, `still gripping ${after}`);
  assert.ok(g.pair.hands[1].p[6] < 10, "fingers together");
});

test("after a shovel the elbows give and the hands drop", () => {
  const r = thrown({ concept: "shovel", formation: "gunTrey", at: 0.7 });
  assert.ok(M.motion.isFlip(r.s));
  assert.ok(r.shown > 0.1, `shown ${r.shown}`);
  assert.ok(r.elbow < 155 && r.wrist < 45, `elbow ${r.elbow}, wrist ${r.wrist}`);
  assert.equal(r.late, 0);
});

test("once down, the arms stay out of sight at any camera height, pitch and lens", () => {
  const cams = [{ up: 0 }, { up: 1.4, pitch: -0.3, fov: 40 }, { pitch: -1.1 }, { pitch: -1.4, fov: 100 }, { pitch: 0.6 }, { fov: 105, turn: 1 }, { fov: 30, pitch: -0.8 }, { up: -0.4, pitch: -0.5 }];
  for (const c of cams) {
    const cam = (t) => { const k = Math.min(1, t / 0.5); return { up: (c.up || 0) * k, pitch: -0.07 + ((c.pitch ?? -0.07) + 0.07) * k, fov: 66 + ((c.fov || 66) - 66) * k, turn: (c.turn || 0) * k }; };
    const r = thrown({ type: "lob", cam });
    assert.ok(r.frames > 50);
    assert.equal(r.late, 0, `${JSON.stringify(c)}: seen in ${r.late} frames`);
  }
  assert.equal(thrown({ aspect: 0.46, cam: () => ({ fov: 96 }) }).late, 0);
});

test("a held frame in the follow-through holds still", () => {
  let checked = false;
  thrown({ until: 0.2, each: ({ t, core, s, m, hide, now }) => {
    if (checked || t < 0.15) return;
    checked = true;
    const was = Array.from(m.fk.gp);
    const d = core.update({ state: s, theme: env.theme, now, cut: false, eyes: s.qb.id, hide });
    assert.deepEqual(Array.from(d.men.find((q) => q.id === s.qb.id).fk.gp), was);
  } });
  assert.ok(checked);
});

// A finished play: a gain of `yards`, the line just ahead of the passer.
function ended(result, seed) {
  const s = snap();
  const man = (p, x, y) => ({ p, x, y, pose: { kind: "stand" }, headless: p === s.qb });
  const line = s.offense.filter((p) => p.pos === "OL"), rest = s.offense.filter((p) => p.pos !== "OL" && p !== s.qb);
  const items = [man(s.qb, 26, 30), ...line.map((p, i) => man(p, 23 + 1.5 * i, 33)), ...rest.map((p, i) => man(p, i === 1 ? 60 : 20 + 3 * i, 55 + i))];
  items[items.length - rest.length].pose.kind = "down";
  const carrier = rest[0].id;
  Object.assign(s, { phase: "dead", carrier, result: { kind: "complete", t: 5, ...result }, setup: { ...s.setup, seed } });
  s.ball = { ...s.ball, x: 20, y: 55, state: "carried" };
  const a = Math.atan2(25, -6);
  return { play: s, items, ctx: {}, down: () => false, holder: null, scale: 1, eye: [26, 30, 1.8], lens: { x: 26, y: 30, z: 2.6, fwd: [Math.cos(a), Math.sin(a), -0.05], fov: 45, aspect: 16 / 9 } };
}
const raised = (sc) => sc.all.filter((c) => !c.eyes && M.near.raises(c.move));

test("from the helmet, nearby teammates keep their arms down and a man in frame signals the first down", () => {
  let outside = 0, far = 0, scored = 0;
  for (let seed = 1; seed <= 12; seed++) {
    const F = ended({ yards: 22 }, seed), sc = M.cast.castScene(F);
    const signers = sc.all.filter((c) => c.role === "signal");
    assert.ok(signers.length > 0);
    for (const c of signers) assert.ok(M.near.signalCost(F, c.x, c.y, sc.x, sc.y) < Infinity, `${c.id} signals from ${c.x}, ${c.y}`);
    for (const c of raised(sc)) { assert.ok(M.near.fromLens(F, c.x, c.y) >= M.near.FREE, `${c.id} raises an arm nearby`); far++; }
    outside += raised(M.cast.castScene({ ...F, eye: null })).filter((c) => c.y < 40).length;
    scored += raised(M.cast.castScene(ended({ yards: 22, td: true }, seed))).filter((c) => c.y < 40).length;
  }
  assert.ok(far > 0 && outside > 0 && scored > 0, `${far} ${outside} ${scored}`);
});

test("during the run after the catch, arms go up only further off", () => {
  const watch = (eyes) => {
    const P = M.plays.PLAYS.find((p) => p.id === "pass"), p = M.plays.createPlay(JSON.parse(fs.readFileSync(path.join(__dirname, `fixtures/first-snaps/${P.date}.json`), "utf8")), { ...P, pre: 0.05 });
    const s = p.until((q) => q.phase === "yac").state, core = M.core.createCore({ ...env, layers: ["react"] });
    let now = 1, near = 0, first = true;
    for (let i = 0; i < 60; i++) {
      p.tick(); p.tick();
      if (s.phase !== "yac") break;
      const d = core.update({ state: s, theme: env.theme, now: (now += 2 * DT), cut: first, ...(eyes ? { eyes: s.qb.id } : {}) });
      first = false;
      for (const m of d.men) {
        const A = m.react;
        if (A && A.on && A.mode === "live" && A.arms > 0.5 && m.it.p.side === "O" && M.near.raises(A.move) && Math.hypot(m.frame.x - s.qb.x, m.frame.y - s.qb.y) < M.near.NEAR) near++;
      }
    }
    assert.deepEqual(errors(core), []);
    return near;
  };
  assert.ok(watch(false) > 0, "seen from outside they cheer");
  assert.equal(watch(true), 0);
});
