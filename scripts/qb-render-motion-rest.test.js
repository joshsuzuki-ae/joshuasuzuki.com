"use strict";

// Once the ball is gone the quarterback's own hands stay under the picture,
// however far the camera zooms in, rises or looks down
// (qb/gfx/anim/layers/eyes/rest.js).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const qb = path.join(__dirname, "..", "qb");
const load = (file) => import(pathToFileURL(path.join(qb, file)).href);
const bytes = (file) => { const b = fs.readFileSync(path.join(qb, file)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };

const DT = 1 / 60, DEG = Math.PI / 180;
const WIDE = 16 / 9, TALL = 390 / 844, SIDE = 844 / 390;
const O = [0, 1.8, 0];
const S0 = { t: 2, snap: 0.3, under: false, set: 0, seed: 0, stride: 0, gait: 0, sway: [0, 0, 0], tuck: 0, guard: 0, cock: 1, lob: 0, rise: 1, ride: 0, side: 1, lean: 0, feed: 0, gather: 0, push: 0, aim: 0 };
const KINDS = ["bullet", "lob", "flip", "give"];
let M, sk, f, L, size, R, src, srcFk, builds, clips, theme;

test.before(async () => {
  const files = { core: "gfx/anim/core.js", cap: "js/gameday/captured.js", gltf: "gfx/anim/gltf.js", themes: "js/render/teams.js", lib: "gfx/anim/locomotion/library.js",
    plays: "../scripts/gfx-preview/plays.js", sk: "gfx/anim/skeleton.js", vec: "gfx/anim/vec.js",
    rig: "gfx/anim/layers/eyes/rig.js", mo: "gfx/anim/layers/eyes/motion.js", view: "gfx/anim/layers/eyes/view.js" };
  M = Object.fromEntries(await Promise.all(Object.entries(files).map(async ([k, file]) => [k, await load(file)])));
  const model = await M.gltf.parseGlb(bytes("gfx/anim/assets/receiver_lod1.glb"), false);
  sk = M.sk.createSkeleton(M.sk.restFrom(model.bones), M.sk.measure(model));
  f = M.rig.fitOf(sk); L = f.L; size = 0.25 * L;
  R = M.rig.createRig(sk); src = M.sk.newPose(sk); srcFk = M.sk.makeFK(); M.sk.fkOf(sk, src, srcFk);
  builds = M.core.describeBuilds({ receiver: model }, M.lib.parseLibrary(bytes("gfx/anim/locomotion/assets/locomotion.bin")));
  theme = M.themes.resolveTheme({ playbook: "reid", seedKey: "eyes", kickoff: "day", weather: { kind: "clear" } });
  clips = M.cap.parseClips(bytes("js/gameday/assets/mocap.bin"));
});

// Points along both arms with the flesh around them, in arm lengths.
function arms(skel, fk) {
  const { mad, qv, dist } = M.vec, P = (b) => M.sk.P(fk, b), out = [];
  for (const s of skel.sides) {
    const w = P(s.hand), k = P(s.fingers);
    out.push([w, 0.08], [k, 0.08], [mad(k, qv(M.sk.Q(fk, s.fingers), s.fwd), dist(k, w)), 0.06], [P(s.arm.b), 0.1]);
  }
  return out;
}

function frame(fov, aspect, pitch, firm = 0) {
  const V = Object.assign(M.view.createView(), { fov, aspect, pitch, seen: true });
  M.view.followView(V, 0, true, firm);
  return M.mo.frameFor(M.mo.createFrame(), V, f, size);
}
function solve(K, lay, pad = 0.2) {
  lay.floor = K.floor; lay.pad = pad;
  M.rig.solve(R, lay, size, O, 0, 0, src, srcFk, false);
  return sk.sides.map((s) => M.vec.sub(M.sk.P(R.fk, s.hand), O));
}
// How far the highest part of either arm sits under the picture's lower
// edge, in arm lengths. Negative is inside the picture.
function under(K) {
  return Math.min(...arms(sk, R.fk).map(([p, r]) => -M.vec.dot(M.vec.sub(p, O), K.floor) / L - r));
}

// Plays one release through to rest, as eyes.js does. `cam(since)` gives
// [fov, pitch].
function release(kind, aspect, cam, until = 1.4) {
  const { mo, rig, view, vec } = M, push = kind === "flip" || kind === "give", lob = kind === "lob" ? 1 : 0;
  const T = mo.throwOf(lob), lag = push ? 0 : 0.1, end = push ? mo.pushLength(kind) : mo.throwLength(T), stop = lag + end + 0.3;
  const S = { ...S0, lob, cock: push ? 0 : 1, gather: kind === "flip" ? 1 : 0, push: kind === "flip" ? 1 : 0, ride: kind === "give" ? 1 : 0, feed: kind === "give" ? 1 : 0 };
  const V = Object.assign(view.createView(), { aspect, seen: true }), K = mo.createFrame(), lay = rig.newLayout(), from = rig.newLayout();
  const out = { stop, end: lag + end, seen: 0, tail: 9, rest: 9, jolt: 0, handover: 0 };
  let was = null, vel = null;
  for (let i = 0; i * DT < until; i++) {
    const since = i * DT;
    [V.fov, V.pitch] = cam(since);
    view.followView(V, DT, i === 0, 1 - Math.min(1, Math.max(0, (since - lag - end) / 0.4)));
    mo.frameFor(K, V, f, size);
    lay.low = 0; lay.out = 0;
    if (since >= stop) mo.resting(K, S, lay);
    else {
      mo.carry(K, S, from);
      if (push) mo.pushing(K, kind, from, since, 0.3, lay); else mo.throwing(K, T, from, 1, since, lag, null, lay);
    }
    const now = solve(K, lay, push ? 0.2 + 0.3 * Math.min(1, since / 0.15) : 0.2), u = under(K);
    if (u < 0) out.seen = since;
    if (since >= out.end + 0.15) out.tail = Math.min(out.tail, u);
    if (since >= stop) out.rest = Math.min(out.rest, u);
    if (was) {
      const v = now.map((p, j) => vec.sub(p, was[j]));
      if (vel && since > out.end - 0.1) for (const j of [0, 1]) out.jolt = Math.max(out.jolt, vec.dist(v[j], vel[j]) / L);
      if (since >= stop && since - DT < stop) out.handover = Math.max(vec.len(v[0]), vec.len(v[1])) / L;
      vel = v;
    }
    was = now;
  }
  return out;
}

test("resting hands keep under the picture at every lens and look", () => {
  for (const aspect of [WIDE, SIDE, 4 / 3, 0.75, TALL]) for (const fov of [30, 33, 37, 45, 55, 66, 80, 98]) for (const pitch of [-0.45, -0.3, -0.15, -0.07, 0.1, 0.3]) {
    const K = frame(fov, aspect, pitch);
    for (const [gait, stride] of [[0, 0], [1, 1.57], [1, -1.57]]) {
      solve(K, M.mo.resting(K, { ...S0, gait, stride }, M.rig.newLayout()));
      const u = under(K);
      assert.ok(u > 0.12, `aspect ${aspect.toFixed(2)}, ${fov}°, pitch ${pitch}, stride ${stride}: ${u.toFixed(3)} under the edge`);
    }
  }
});

test("a narrowing lens leaves the resting hands where they hang", () => {
  const at = (fov) => { const K = frame(fov, WIDE, -0.07); return solve(K, M.mo.resting(K, S0, M.rig.newLayout())); };
  const a = at(50);
  for (const fov of [45, 37, 30]) at(fov).forEach((p, i) => assert.ok(M.vec.dist(p, a[i]) < 1e-6, `moved at ${fov}°`));
});

test("throws, shovels and handoffs end out of sight and ease into rest", () => {
  for (const [aspect, fov, pitch] of [[WIDE, 66, -0.07], [WIDE, 30, -0.07], [WIDE, 66, -0.4], [WIDE, 30, -0.4], [SIDE, 37, 0.2], [TALL, 96, -0.07], [TALL, 96, -0.4], [TALL, 60, -0.07], [TALL, 30, -0.2]]) {
    for (const kind of KINDS) {
      const r = release(kind, aspect, () => [fov, pitch]), what = `${kind}, aspect ${aspect.toFixed(2)}, ${fov}°, pitch ${pitch}`;
      assert.ok(r.tail > 0.05, `${what}: ${r.tail.toFixed(3)} under the edge as it ends`);
      assert.ok(r.rest > 0.12, `${what}: ${r.rest.toFixed(3)} under the edge at rest`);
      assert.ok(r.handover < 0.01, `${what}: jumped ${r.handover.toFixed(3)} into rest`);
      assert.ok(r.jolt < 0.07, `${what}: jolt ${r.jolt.toFixed(3)}`);
    }
  }
});

test("the follow-through still shows through the usual lens", () => {
  const usual = (kind, aspect, fov) => release(kind, aspect, () => [fov, -0.07], 1.2).seen;
  const b = usual("bullet", WIDE, 66), l = usual("lob", WIDE, 66);
  assert.ok(b > 0.3 && b < 0.45, `bullet seen until ${b}`);
  assert.ok(l > 0.5 && l < 0.65, `lob seen until ${l}`);
  for (const kind of ["flip", "give"]) for (const [aspect, fov] of [[WIDE, 66], [TALL, 96]]) {
    const t = usual(kind, aspect, fov);
    assert.ok(t > 0.22 && t < 0.4, `${kind} seen until ${t}`);
  }
});

test("hands stay down while the camera zooms and dips after the throw", () => {
  const ease = (t, over) => { const u = Math.min(1, t / over); return u * u * (3 - 2 * u); };
  for (const kind of KINDS) {
    for (const [aspect, cam] of [[WIDE, (t) => [66 - 36 * ease(t, 1), -0.07]], [WIDE, (t) => [66 - 30 * ease(t, 1), -0.07 - 0.33 * ease(t, 0.6)]], [TALL, (t) => [96 - 40 * ease(t, 1), -0.07 - 0.3 * ease(t, 0.6)]]]) {
      const r = release(kind, aspect, cam);
      assert.ok(r.rest > 0.12, `${kind}: ${r.rest.toFixed(3)} under the edge`);
      assert.ok(r.jolt < 0.07, `${kind}: jolt ${r.jolt.toFixed(3)}`);
    }
  }
});

// The same through the whole animation core, on a recorded play.
function watched(date, o, { aspect, fov, pitch, up, turn = 0 }) {
  const day = JSON.parse(fs.readFileSync(path.join(__dirname, `fixtures/first-snaps/${date}.json`), "utf8"));
  const play = M.plays.createPlay(day, { ...o, pre: 0.05 }).finish(), s = play.state, n = play.frames.length;
  const core = M.core.createCore({ clips, theme, builds, layers: ["eyes"] });
  const hide = new Set([...s.offense, ...s.defense].filter((p) => p !== s.qb).map((p) => p.id));
  const t0 = s.throwInfo.t, { sub, dot } = M.vec;
  let eye = [s.qb.x, s.qb.y, 1.8], now = 1, least = 9, count = 0, first = true;
  for (let t = t0 - 0.3; t < Math.min(n / 60 - 0.05, t0 + 2.6); t += DT) {
    const x = Math.max(0, Math.min(n - 1, t * 60 - 1)), i = Math.floor(x), fr = play.frames[i];
    play.show(i);
    const tape = { t: (x + 1) / 60, step: i, fraction: x - i, phase: ["live", "air", "yac", "dead"][fr[fr.length - 1]] || "live", holding: false, paused: false, duration: n / 60 };
    const k = Math.min(1, Math.max(0, (t - t0) / 1.2)), a = Math.PI / 2 + turn * k, p = -0.07 + (pitch + 0.07) * k, lens = 66 + (fov - 66) * k;
    const fwd = [Math.cos(a) * Math.cos(p), Math.sin(a) * Math.cos(p), Math.sin(p)], cam = [eye[0], eye[1], eye[2] + up * k];
    core.look({ x: cam[0], y: cam[1], z: cam[2], fwd, fov: lens, aspect });
    const d = core.update({ state: s, theme, now: (now += DT), cut: first, eyes: s.qb.id, hide, replay: true, tape });
    first = false;
    assert.deepEqual(core.layerErrors.map((e) => String(e.err && e.err.stack)), []);
    const info = d.info.get(s.qb.id), man = d.men.find((m) => m.id === s.qb.id);
    eye = info.eye.slice();
    if (t < t0 + 1.3) continue;
    assert.equal(man.layer, "eyes");
    // The inward normal of the picture's lower edge, in the world.
    const e = p - (lens * DEG) / 2, fl = [-Math.cos(a) * Math.sin(e), -Math.sin(a) * Math.sin(e), Math.cos(e)];
    const at = [eye[0], eye[1], cam[2]];
    for (const [q, r] of arms(man.sk, man.fk)) least = Math.min(least, -dot(sub(M.sk.toWorld(man.frame, q), at), fl) / L - r);
    count++;
  }
  return { least, count };
}

test("in play, a raised and zoomed camera sees no resting hands", () => {
  const deep = M.plays.PLAYS.find((p) => p.id === "deep");
  for (const cam of [{ aspect: WIDE, fov: 30, pitch: -0.07, up: 1.2 }, { aspect: WIDE, fov: 33, pitch: -0.4, up: 1.5, turn: 0.8 }, { aspect: TALL, fov: 59, pitch: -0.3, up: 1 }, { aspect: SIDE, fov: 37, pitch: 0.1, up: 1.4 }]) {
    const r = watched(deep.date, deep, cam);
    assert.ok(r.count > 20, `watched ${r.count} frames`);
    assert.ok(r.least > 0.1, `${JSON.stringify(cam)}: ${r.least.toFixed(3)} under the edge`);
  }
});
