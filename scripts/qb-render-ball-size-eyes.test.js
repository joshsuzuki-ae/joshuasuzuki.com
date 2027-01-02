"use strict";

// The size of the ball seen from the quarterback's eyes, and the grips and
// framing fitted to it (qb/gfx/football/ball-size.js,
// qb/gfx/anim/layers/eyes/, qb/gfx/anim/under/).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const qb = path.join(__dirname, "..", "qb");
const load = (file) => import(pathToFileURL(path.join(qb, file)).href);
const bytes = (file) => { const b = fs.readFileSync(path.join(qb, file)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };

const DT = 1 / 60, DEG = 180 / Math.PI, WIDE = 16 / 9, PITCH = -0.07, FOV = 66, CM = 91.44;
const S0 = { t: 2, snap: 0.3, under: false, set: 1.3, seed: 0, stride: 0, gait: 0, sway: [0, 0, 0], tuck: 0, guard: 0, cock: 0, lob: 0, rise: 1, ride: 0, side: 1, lean: 0, feed: 0, gather: 0, push: 0, aim: 0, broke: -1, bob: 0, rock: 0, roam: 0, drift: 0, stroke: true, deep: 0.5 };
const GIVE = { ride: 1, feed: 1, drive: 1, gives: true };
let M, V, sk, f, size, rig, R, src, srcFk;

test.before(async () => {
  const dir = "gfx/anim/layers/eyes/";
  const files = { pack: "gfx/players/pack.js", H: "gfx/players/hands.js", sk: "gfx/anim/skeleton.js", vec: "gfx/anim/vec.js", size: "gfx/football/ball-size.js",
    rig: dir + "rig.js", mo: dir + "motion.js", view: dir + "view.js", C: dir + "clutch.js", P: dir + "poses.js", st: dir + "stroke.js", fit: dir + "ball-size.js",
    keys: "gfx/anim/under/keys.js", under: "gfx/anim/under/rig.js",
    core: "gfx/anim/core.js", cap: "js/gameday/captured.js", gltf: "gfx/anim/gltf.js", themes: "js/render/teams.js", lib: "gfx/anim/locomotion/library.js",
    E: "js/sim/engine.js", knobs: "js/sim/knobs.js", drawn: "gfx/anim/ball.js", handling: "gfx/football/handling.js" };
  M = Object.fromEntries(await Promise.all(Object.entries(files).map(async ([k, file]) => [k, await load(file)])));
  V = M.vec;
  const head = (await M.pack.readPack(bytes("gfx/players/assets/players.bin"))).head;
  sk = M.sk.createSkeleton(M.sk.restFrom(head.bones));
  rig = M.H.handRig(Object.values(head.grips)[0]);
  f = M.rig.fitOf(sk);
  size = M.size.eyesLength() / (M.size.EYES_BODY * 1.01) * M.P.GROW;
  R = M.rig.createRig(sk); src = M.sk.newPose(sk); srcFk = M.sk.makeFK(); M.sk.fkOf(sk, src, srcFk);
});

function frame(aspect = WIDE, fov = FOV) {
  const v = Object.assign(M.view.createView(), { fov, aspect, pitch: PITCH, seen: true });
  M.view.followView(v, 0, true);
  return Object.assign(M.mo.frameFor(M.mo.createFrame(), v, f, size), { aspect });
}
const lay = (o = {}, K = frame()) => M.mo.carry(K, { ...S0, ...o }, M.rig.newLayout());
const cam = (p) => { const c = Math.cos(PITCH), s = Math.sin(PITCH); return [-p[0], p[1] * c - p[2] * s, p[2] * c + p[1] * s]; };
// Where a point lands, in half picture heights.
const see = (K, p) => { const [x, y, z] = cam(p); return [x / z / K.tv, y / z / K.tv]; };
// The ball's diameter as a share of the picture's height.
const across = (K, l) => (2 * M.C.GIRTH * size) / cam(l.c)[2] / (2 * K.tv);
// Degrees between the ball's axis and the line of sight: 90 is side-on.
const sideOn = (l) => Math.acos(Math.min(1, Math.abs(V.dot(l.nose, V.norm(l.c))))) * DEG;
function outline(K, l) {
  const q = M.C.ballFrame(l.nose, l.lace);
  let n = 0, all = 0, top = -9;
  for (let i = 0; i < 20; i++) for (let j = 0; j < 16; j++) {
    const x = (i + 0.5) / 20 - 0.5, r = M.C.girthAt(x), d = M.C.round(j * 22.5);
    const p = see(K, V.mad(l.c, V.qv(q, [d[0] * r, x, d[2] * r]), size));
    all++; if (Math.abs(p[0]) < K.aspect && Math.abs(p[1]) < 1) n++;
    top = Math.max(top, p[1]);
  }
  return { shown: n / all, top };
}
function solve(K, l) {
  l.floor = K.floor;
  M.rig.solve(R, l, size, [0, 0, 0], 0, 0, src, srcFk, true);
  return R.short;
}

// Hand `i` closed on a ball at `c` with its nose along `nose`, its wrist
// at `w` turned by `q`. Joints come back in the same space.
function close(i, w, q, c, nose, fit) {
  const { H } = M, inv = V.qi(q), h = H.createHand(rig, i, "hand");
  const b = { c: H.toHand(rig, i, V.qv(inv, V.sub(c, w))), n: H.toHand(rig, i, V.qv(inv, nose), 1), L: size * CM, hold: 1, eyes: true, fit };
  H.stepHand(h, [0.5, 0], b, 0.1, true);
  H.writeHand(h, new Float32Array(H.FINGER_TEXELS * 4), 0);
  H.placeBall(b.c.map((v, k) => v + h.off[k]), b.n, b.L);
  const seat = H.seatOf(h);
  let deep = 0;
  const air = [];
  const J = [0, 1, 2, 3, 4].map((fi) => [0, 1, 2, 3].map((k) => {
    const p = V.get3(h.J, fi * 12 + k * 3);
    if (k) deep = Math.max(deep, h.S.rad[fi * 3 + k - 1] - H.ballGap(...p));
    if (k === 3) air.push(H.ballGap(...p) - h.S.rad[fi * 3 + 2]);
    return V.add(w, V.qv(q, H.fromHand(rig, i, V.add(p, seat))));
  }));
  return { on: h.on, J, deep, air };
}
function grip(g, i) {
  const o = M.C.placeOn(f.knuckle, g, i, [0, 0, 0], [0, 1, 0], size, 0, {});
  const r = close(i, o.wrist, M.sk.handQ(sk.sides[i], o.fwd, o.palm), [0, 0, 0], [0, 1, 0], g.fit);
  return { ...r, J: r.J.map((j) => j.map((p) => V.mul(p, 1 / size))) };
}
const roundOf = (p) => Math.atan2(-p[2], p[0]) * DEG;
const seated = (r, what) => {
  assert.ok(r.on > 0.99, `${what}: the hand is off the ball`);
  assert.ok(r.deep < 0.9 * rig.size, `${what}: a finger lies ${r.deep.toFixed(2)} cm in the ball`);
  assert.ok(r.air.filter((a) => a < 1.2 * rig.size).length >= 4, `${what}: fingertips float off the ball (${r.air.map((a) => a.toFixed(1))})`);
};

test("the held ball is about as long beside the hand as a real one", () => {
  assert.ok(M.size.HELD_IN_EYES >= 1 && M.size.HELD_IN_EYES <= 1.1, `HELD_IN_EYES ${M.size.HELD_IN_EYES}`);
  const hand = rig.J[2][0][1] + rig.L[2].reduce((a, b) => a + b, 0);
  const ratio = (size * CM) / hand;
  assert.ok(ratio > 1.28 && ratio < 1.45, `the ball is ${ratio.toFixed(2)} hands long`);
  assert.ok(Math.abs(size / f.L - M.fit.FITTED) < 0.03, "the holds are fitted to this size");
});

test("the throwing grip sits on the back half and leaves the front bare", () => {
  const { J } = grip(M.P.GRIP, 1);
  const spread = J[4][3][1] - J[1][3][1];
  assert.ok(spread > 0.3 && spread < 0.46, `fingers spread over ${spread.toFixed(2)} of the ball`);
  assert.ok(J[4][3][1] < 0.08, `the little finger reaches ${J[4][3][1].toFixed(2)}`);
  for (const i of [2, 3]) assert.ok(Math.abs(roundOf(J[i][3])) < 20, `finger ${i} ends ${roundOf(J[i][3]).toFixed(0)}° from the laces`);
  // The mirrored grip for a mesh to the left is the same hold.
  const L = grip(M.P.MESH_LEFT.l, 0).J;
  for (let i = 0; i < 5; i++) assert.ok(Math.abs(L[i][3][1] - J[i][3][1]) < 0.03 && Math.abs(roundOf(L[i][3]) + roundOf(J[i][3])) < 8, `mirrored finger ${i}`);
});

test("every grip closes on the ball", () => {
  const P = M.P;
  for (const [name, k] of Object.entries({ carry: P.CARRY, catch: P.CATCH, under: P.UNDER, mesh: P.MESH, shovel: P.SHOVEL })) {
    seated(grip(k.r, 1), `${name} right`); seated(grip(k.l, 0), `${name} left`);
  }
  seated(grip(P.MESH_LEFT.l, 0), "left mesh");
  seated(grip(P.TUCK.r, 1), "tuck");
  seated(grip(P.THROWS.bullet.let.r, 1), "release");
  seated(grip(P.THROWS.lob.let.r, 1), "lob release");
});

test("the stand-in hands under center close on it too", () => {
  const K = M.keys, u = M.under.fitOf(sk);
  for (const [name, k] of Object.entries({ meet: K.MEET, pull: K.PULL, gather: K.GATHER, belly: K.BELLY, right: K.OFFER[1], left: K.OFFER[-1], ahead: K.AHEAD })) {
    const h = M.under.keyHold(u, k, [0, 0, 0], size, [0, 0, 0, 1]);
    for (const i of [0, 1]) {
      const S = sk.sides[i], w = V.mad(h.hands[i].at, V.qv(h.hands[i].q, S.fwd), -u.palm);
      const r = close(i, w, h.hands[i].q, [0, 0, 0], h.nose, (i ? M.P.CARRY.r : M.P.CARRY.l).fit);
      seated(r, `${name} ${i}`);
      if (i) {
        const tip = V.qv(V.qi(M.C.ballFrame(h.nose, h.lace)), r.J[3][3]);
        assert.ok(Math.abs(roundOf(tip)) < 30, `${name}: the ring finger is ${roundOf(tip).toFixed(0)}° off the laces`);
      }
    }
  }
});

test("the carry fills a natural share of the picture and stays clear of the field", () => {
  const K = frame(), l = lay({}, K), d = across(K, l), o = outline(K, l);
  assert.ok(d > 0.18 && d < 0.23, `diameter ${(d * 100).toFixed(1)}% of the height`);
  assert.ok(o.shown > 0.62 && o.shown < 0.85, `${o.shown.toFixed(2)} shown`);
  assert.ok(o.top < -0.4, `the top tip reaches ${o.top.toFixed(2)}`);
  assert.ok(sideOn(l) > 55, `only ${sideOn(l).toFixed(0)}° side-on`);
  // The throwing palm sits beside the ball more than in front of it.
  const h = M.rig.handOf(f, l, 1, size, {}), palm = V.mad(h.wrist, h.fwd, f.palm);
  assert.ok(V.len(l.c) - V.len(palm) < 0.2 * size, "the palm is well in front of the ball");
  // A ball of another size moves the hold only part of the way.
  const a = M.fit.farther(size, f.L), b = M.fit.farther(size * 1.2, f.L);
  assert.ok(b > a && b < a * 1.2);
});

test("growth through the windup and release stays moderate", () => {
  const K = frame(), rest = across(K, lay({}, K));
  for (const lob of [0, 0.5, 1]) for (const deep of [0, 0.5, 1]) {
    const T = M.st.strokeOf(lob, deep, 0, false), from = lay({ cock: 1, lob, deep }, K), o = M.rig.newLayout();
    assert.ok(across(K, from) < rest * 1.05, `cocked ${across(K, from)} against ${rest}`);
    assert.ok(solve(K, from) < 0.03, `cock ${lob}/${deep} out of reach`);
    for (const s of [0.05, 0.099]) {
      o.low = o.out = 0;
      M.mo.throwing(K, T, from, 1, s, 0.1, null, o);
      assert.ok(across(K, o) < rest * 1.1, `swing ${lob}/${deep}: ${across(K, o)} against ${rest}`);
      assert.ok(solve(K, o) < 0.04, `swing ${lob}/${deep} out of reach by ${R.short}`);
    }
  }
});

test("every hold stays in view and in reach, on a wide screen and an upright phone", () => {
  const holds = {
    carry: {}, catch: { t: 0.36 }, scramble: { roam: 1, guard: 0.7, drift: 1 }, tuck: { tuck: 1 },
    mesh: { ...GIVE, mesh: 2 }, meshLeft: { ...GIVE, mesh: 2, side: -1 }, one: { ...GIVE, mesh: 1, one: 1 }, oneLeft: { ...GIVE, mesh: 1, one: 0, side: -1 },
    fake: { offer: 1, offerAim: 0.8, offerFeed: 1 }, fakeLeft: { offer: 1, offerAim: -0.8, offerFeed: 1 },
    shovel: { gather: 1 }, push: { gather: 1, push: 1 }, cock: { cock: 1 }, cancel: { cock: 0.5, down: 1, lob: 1 },
  };
  for (const K of [frame(), frame(390 / 844, 96)]) for (const [name, s] of Object.entries(holds)) {
    const l = lay(s, K), what = `${name} at ${K.aspect.toFixed(2)}`, o = outline(K, l);
    assert.ok(o.shown > (name === "tuck" ? 0.5 : 0.6), `${what}: ${o.shown.toFixed(2)} shown`);
    assert.ok(solve(K, l) < 0.04, `${what}: ${R.short.toFixed(3)} out of reach`);
    if (!/cock|cancel/.test(name)) assert.ok(o.top < -0.1, `${what}: reaches up to ${o.top.toFixed(2)}`);
  }
});

test("one size through a whole snap, at QB1's scales too", async () => {
  const builds = M.core.describeBuilds({ receiver: await M.gltf.parseGlb(bytes("gfx/anim/assets/receiver_lod1.glb"), false) }, M.lib.parseLibrary(bytes("gfx/anim/locomotion/assets/locomotion.bin")));
  const theme = M.themes.resolveTheme({ playbook: "reid", seedKey: "eyes", kickoff: "day", weather: { kind: "clear" } });
  const clips = M.cap.parseClips(bytes("js/gameday/assets/mocap.bin"));
  const E = M.E, fwd = [0, Math.cos(PITCH), Math.sin(PITCH)], half = Math.tan(FOV / DEG / 2);
  for (const scale of [1, 1.14, 1.75]) {
    const s = E.createSnap({ seed: 11, knobs: M.knobs.KNOBS, los: 40, ballX: 160 / 6, dir: 1, down: 1, togo: 10, formation: "gunDoubles", concept: "curlFlat", kill: "smash", coverage: "cover3", auto: true, protectionCalls: true, scramble: true, fullCall: true, freeScramble: true, playerEyes: true });
    E.command(s, { type: "set" });
    for (const d of s.defense) d.down = 99;
    const core = M.core.createCore({ clips, theme, builds, layers: ["eyes"] }), motion = M.drawn.createBallMotion();
    const hide = new Set([...s.offense, ...s.defense].filter((p) => p !== s.qb).map((p) => p.id));
    let eye = [s.qb.x, s.qb.y, 1.8 * scale], now = 1, held = null, frames = 0, thrown = false;
    for (let n = 0; n < 400 && s.phase !== "dead"; n++) {
      if (s.phase === "presnap" && n % 27 === 3) E.command(s, { type: "hut" });
      if (!thrown && s.phase === "live" && s.t > 1.6) { thrown = true; assert.ok(E.command(s, { type: "throw", id: s.reads[0].id, throwType: "bullet" })); }
      E.step(s, E.DT);
      now += DT;
      core.look({ x: eye[0], y: eye[1], z: eye[2], fwd, fov: FOV, aspect: WIDE });
      const fr = { state: s, theme, now, cut: n === 0, hide, eyes: s.qb.id, eyesUp: 0, scale, ballScale: scale };
      if (s.phase === "live" && s.t > 1.4) fr.windup = { id: s.reads[0].id, lob: false };
      const d = core.update(fr);
      assert.deepEqual(core.layerErrors.map((e) => String(e.err && e.err.stack)), []);
      const out = motion.step(fr, d, { at: eye, ...M.handling.viewFrame(fwd), half, perYard: 720 / (2 * half), pxH: 720 });
      const info = d.info.get(s.qb.id);
      if (info) eye = info.eye.slice();
      if (out && (out.stage === `hold:${s.qb.id}` || out.stage === "wind")) {
        held ??= out.size; frames++;
        assert.ok(Math.abs(out.size - held) < 1e-6, `resized at ${s.t}`);
      }
      if (s.throwInfo && s.t > s.throwInfo.t + 0.3) break;
    }
    assert.ok(thrown && frames > 40, `held for ${frames} frames`);
    assert.ok(Math.abs(held - M.size.eyesLength(scale)) < 1e-6, `drawn ${held} at scale ${scale}`);
  }
});
