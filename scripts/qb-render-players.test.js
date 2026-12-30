"use strict";

// The new renderer's players (qb/gfx/players/).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const qb = path.join(__dirname, "..", "qb");
const load = (file) => import(pathToFileURL(path.join(qb, file)).href);
const bytes = (file) => { const b = fs.readFileSync(path.join(qb, file)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
const PACK = "gfx/players/assets/players.bin";

const M = {};
let src, pack, data, theme, core, play;

test.before(async () => {
  const files = {
    pack: "gfx/players/pack.js", dress: "gfx/players/dress.js", mat: "gfx/players/material.js", squad: "gfx/players/squad.js", hands: "gfx/players/hands.js", grip: "gfx/players/grip.js",
    body: "gfx/anim/body.js", core: "gfx/anim/core.js", skel: "gfx/anim/skeleton.js", shared: "gfx/render/shared.js",
    weather: "gfx/weather/inputs.js", teams: "js/render/teams.js", looks: "js/gameday/looks.js", cap: "js/gameday/captured.js",
    plays: "../scripts/gfx-preview/plays.js",
  };
  await Promise.all(Object.entries(files).map(async ([k, f]) => (M[k] = await load(f))));
  src = await M.pack.readPack(bytes(PACK));
  pack = await M.pack.unpack(bytes(PACK), { images: false });
  data = M.squad.modelsOf(pack);
  theme = M.teams.resolveTheme({ playbook: "reid", seedKey: "players", kickoff: "day", weather: { kind: "clear" } });
  core = M.core.createCore({ clips: M.cap.parseClips(bytes("js/gameday/assets/mocap.bin")), theme, builds: M.core.describeBuilds(data.models), locomotion: false });
  const P = M.plays.PLAYS[0];
  play = M.plays.createPlay(JSON.parse(fs.readFileSync(path.join(__dirname, `fixtures/first-snaps/${P.date}.json`), "utf8")), { ...P, pre: 0.05 });
});

// Stands in for the renderer's lighting and keeps what it was asked for.
function fakeLight(more = {}) {
  const { THREE } = M.shared, asked = [];
  const shade = (m, o) => { asked.push(o); m.userData.asked = o; return m; };
  return { asked, look: {}, U: {}, shade, std: (p, o) => shade(new THREE.MeshStandardMaterial(p), o), ...more };
}
const tris = (key, l) => src.head.pieces[key].r[l * 2 + 1] / 3;
const roster = () => [...play.state.offense, ...play.state.defense];
const uniOf = (p, t = theme) => (p.side === "O" ? t.offense : t.defense);

test("the pack is whole and inside its budgets", () => {
  const { head, A, blob } = src, n = head.verts;
  assert.ok(fs.statSync(path.join(qb, PACK)).size <= 5 * 2 ** 20, "download within 5 MB");
  const gpu = ((head.size[0] * head.size[1] + head.bsize[0] * head.bsize[1]) * 4 * 4) / 3 + pack.maps.morph.image.data.byteLength;
  assert.ok(gpu < 120 * 2 ** 20, `${(gpu / 2 ** 20).toFixed(0)} MB of textures`);
  for (const k of ["a", "b", "c"]) assert.equal(Buffer.from(blob(k).subarray(8, 12)).toString(), "WEBP");
  for (const [k, w] of [["pos", 3], ["nor", 4], ["uv", 2], ["joints", 4], ["weights", 4], ["info", 4], ["aux", 4], ["morphAt", 1]]) assert.equal(A[k].length, n * w, k);
  assert.deepEqual(head.bones.map((b) => b.name), M.skel.BONES);
  assert.deepEqual(head.bones.map((b) => b.parent), [...M.skel.PARENT]);
  assert.ok(head.drivers.length <= 64 && head.mats.length < 256);
  const most = head.maxMorphs || 5;
  const entries = A.morph.length / 7;
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    if (A.weights[o] + A.weights[o + 1] + A.weights[o + 2] + A.weights[o + 3] !== 255) assert.fail(`weights of ${i}`);
    if (A.joints[o] >= M.skel.NB || A.info[o] >= head.mats.length) assert.fail(`vertex ${i}`);
    const c = A.info[o + 3];
    if (c && (A.morphAt[i] < 0 || A.morphAt[i] + (c >= 254 ? 1 : c) > entries || (c > most && c < 254))) assert.fail(`shapes of ${i}`);
    if (c === 254 && (A.morphAt[i] < head.fingersAt || A.morph[A.morphAt[i] * 7] >= 30)) assert.fail(`fingers of ${i}`);
  }
  for (let i = 0; i < A.index.length; i++) if (A.index[i] >= n) assert.fail(`index ${i}`);
  for (const [k, p] of Object.entries(head.pieces)) {
    for (let l = 0; l < 5; l++) assert.ok(p.r[l * 2] + p.r[l * 2 + 1] <= A.index.length && p.r[l * 2 + 1] % 3 === 0, k);
    assert.ok(tris(k, 2) <= tris(k, 0), `${k} gets lighter with distance`);
  }
});

test("every body has a head, a helmet, hands and feet at every distance", () => {
  const { head } = src;
  for (const role of ["quarterback", "receiver", "backer", "lineman"]) assert.ok(head.bodies[head.pick[role]], role);
  for (const [name, B] of Object.entries(head.bodies)) {
    const have = M.dress.partsOf(head, name);
    for (const part of ["body", "head", "cleats"]) assert.ok(have[part], `${name} ${part}`);
    for (const s of "lr") assert.ok(have[`hand_${s}`] || have[`glove_${s}`], `${name} hand ${s}`);
    assert.ok(Object.keys(have).some((k) => k.startsWith("mask_")), `${name} mask`);
    assert.ok(B.faces.length >= 6, `${name} faces`);
    const keys = [...have.body, ...have.head, ...have.cleats, ...(have.mask_medium || [])];
    const [full, mid, far, inside] = [0, 1, 2, 3].map((l) => keys.reduce((a, k) => a + tris(k, l), 0));
    assert.ok(full < 32000 && mid < full * 0.6 && far < mid * 0.75 && far > 800, `${name}: ${full} ${mid} ${far}`);
    assert.ok(inside > 0 && inside < 32000, `${name} seen from inside`);
    for (const k of [...have.head, ...have.mask_medium]) assert.equal(tris(k, 3), 0, `${k} hidden from inside`);
  }
});

test("the animation layer gets the same rigs as before", () => {
  assert.equal(typeof M.body.loadPlayerModels, "function");
  const builds = M.core.describeBuilds(data.models);
  for (const [n, k] of Object.entries(M.core.BUILDS)) {
    assert.equal(builds[n].scale, k);
    assert.ok(data.models[n].calibration.chest.front > 0.1 && data.models[n].calibration.head.radius > 0.1, n);
  }
});

test("a lineup wears varied faces, builds and gear, the same each time", () => {
  const { head } = src;
  const dress = () => {
    const out = [];
    for (const p of roster()) out.push({ p, L: M.dress.lookOf(head, p, uniOf(p), { build: M.core.buildFor(p.pos), others: out.map((o) => ({ body: o.L.body, face: o.L.face, mate: o.p.side === p.side })) }) });
    return out;
  };
  const a = dress(), b = dress();
  assert.deepEqual(a.map((o) => o.L.pieces), b.map((o) => o.L.pieces));
  assert.deepEqual(a.map((o) => o.L.face), b.map((o) => o.L.face));
  const faces = new Set(a.map((o) => head.bodies[o.L.body].faces[o.L.face].name));
  assert.ok(faces.size >= 6, `${faces.size} faces`);
  assert.ok(new Set(a.map((o) => o.L.worn.find((w) => w.startsWith("mask_")))).size >= 2);
  assert.ok(new Set(a.map((o) => o.L.shape.bulk.toFixed(2))).size >= 6, "varied builds");
  for (const { p, L } of a) {
    assert.equal(L.worn.filter((w) => /^(hand|glove)_[lr]$/.test(w)).length, 2, p.id);
    assert.equal(L.worn.filter((w) => w.startsWith("mask_")).length, 1, p.id);
    assert.equal(L.number.n, p.num);
    for (const v of Object.values(L.shape)) assert.ok(v >= -1 && v <= 1);
    if (p.pos === "OL") assert.equal(L.body, head.pick.lineman);
    if (p.pos === "QB") { assert.equal(L.body, head.pick.quarterback); assert.ok(L.worn.includes("hand_r"), "bare throwing hand"); }
  }
  assert.equal(M.dress.bodyFor(head, "WR", "lineman"), head.pick.lineman, "a caller's own choice of build holds");
});

test("every team's colors reach the kit and numbers stand out", () => {
  const { head } = src, used = head.mats.map((_, i) => i), out = new Float32Array(used.length * M.dress.TEXELS * 4);
  const p = roster().find((q) => q.pos === "WR");
  const jersey = head.mats.findIndex((m) => m.kind === M.dress.KIND.jersey), helmet = head.mats.findIndex((m) => m.slot === "helmet" && !m.col);
  for (const k of M.teams.TEAM_KEYS) for (const home of [true, false]) {
    const uni = M.teams.uniform(M.teams.TEAMS[k], home);
    const L = M.dress.lookOf(head, p, uni, { colors: M.dress.kitColors(uni, M.teams.TEAMS[k]) });
    out.fill(NaN);
    M.dress.paint(head, L, used, out);
    assert.ok(out.every(Number.isFinite), k);
    for (const [i, hex] of [[jersey, uni.jersey], [helmet, uni.helmet]]) {
      const want = M.dress.graded(M.dress.linear(hex));
      want.forEach((v, c) => assert.ok(Math.abs(out[i * 16 + c] - v) < 1e-5, `${k} ${head.mats[i].slot}`));
    }
    assert.ok(M.looks.contrastRatio(L.number.fill, uni.jersey) >= 2 || L.number.outline, `${k} number`);
  }
});

test("one material serves every player and answers the weather", () => {
  const { THREE } = M.shared, pal = new THREE.DataTexture(new Float32Array(4), 1, 1);
  const make = (more) => { const light = fakeLight(more), m = M.mat.createMaterials(light, pack, pal); m.body(m.uniforms()); m.body(m.uniforms()); m.visor(); m.visor(); return { light, m }; };
  const dry = make();
  assert.equal(dry.light.asked.length, 3, "one visor material");
  const [a, b] = dry.light.asked;
  assert.equal(a.tag, b.tag);
  assert.equal(a.color, b.color);
  assert.ok(a.player && a.weather === "own" && !("role" in a));
  assert.ok(!a.fPars.includes("WX_WET"));
  const wet = make({ look: { weather: M.weather.createWeatherInputs({ active: true, relit: true, wet: 1 }) } }).light.asked[0];
  assert.ok(wet.fPars.includes("WX_WET") && wet.uniforms.uWxState);
  const snow = make({ look: { weather: M.weather.createWeatherInputs({ active: true, relit: true, snow: 1 }) } }).light.asked[0];
  assert.ok(snow.fPars.includes("WX_SNOW"));
  const lit = make({ version: 2 }).light.asked[0];
  assert.equal(lit.role, "player");
  assert.ok(lit.color.includes(lit.cloth));
  // The shapes go in ahead of skinning.
  const sh = { vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader, uniforms: {} };
  dry.m.body(dry.m.uniforms()).onBeforeCompile(sh);
  assert.ok(sh.vertexShader.includes("vec3 transformed = plPos;"));
});

test("hands close on the ball and open to block", () => {
  const d = core.update({ state: play.state, theme, now: 1, cut: true });
  const man = d.men[0];
  const as = (intent) => M.grip.handShape({ ...man, intent: { hands: {}, ...intent } }, 1);
  const block = as({ hands: { press: 1 } });
  assert.ok(block[0] > 0.5 && block[1] < 0.3);
  assert.ok(as({ speed: 7 })[1] > 0.5, "a runner's hands close");
  const S = man.sk.sides[1], curled = (a) => { const q = Array.from(man.pose.q), s = Math.sin(a / 2); q.splice(S.fingers * 4, 4, S.curl[0] * s, S.curl[1] * s, S.curl[2] * s, Math.cos(a / 2)); return M.grip.handShape({ ...man, pose: { ...man.pose, q }, intent: { hands: {}, eyes: true } }, 1); };
  assert.ok(curled(0.25)[0] > 0.4 && curled(0.8)[1] > 0.7, "in first person only an authored fist closes");

  const G = Object.values(src.head.grips);
  assert.ok(G.length >= 1, "finger rigs");
  for (const g of G) {
    const rig = M.hands.handRig(g);
    for (const kind of Object.keys(g.surf)) for (const i of [0, 1]) {
      const H = M.hands.createHand(rig, i, kind);
      const b = { c: [0, rig.knuckle * 0.9, H.S.face + 6], n: [1, 0, 0], L: 28, hold: 1 };
      M.hands.stepHand(H, [0, 0], b, 0.03, true);
      assert.ok(H.on > 0.8, `${kind} ${i} holds a ball in its palm`);
      const out = new Float32Array(M.hands.FINGER_TEXELS * 4);
      M.hands.writeHand(H, out, 0);
      assert.ok(out.every(Number.isFinite));
      for (let k = 0; k < 30; k++) M.hands.stepHand(H, [0, 0], { ...b, c: [0, 10, 60] }, 0.03, false);
      assert.equal(H.on, 0, "lets go of a ball out of reach");
    }
  }
});

test("the squad draws each man once and spends less at lower quality", () => {
  const light = fakeLight(), squad = M.body.createSquad({ light, theme, data, numbers: null });
  assert.ok(light.asked.some((o) => o.tag === "pl-body"), "the program is in the scene before any player");
  const d = core.update({ state: play.state, theme, now: 1.1, cut: true });
  d.men.forEach((m, i) => (m.it.tall = 600 - i * 25));
  const cost = () => [...squad.men.values()].reduce((a, me) => a + me.main.geometry.drawRange.count / 3, 0);
  squad.update(d.men);
  assert.equal(squad.men.size, 22);
  const Q = M.squad.DETAIL[0];
  assert.equal(squad.drawn.near, Q.full + Q.mid);
  const best = cost(), programs = new Set(light.asked.map((o) => o.tag)).size;
  assert.ok(best < 300000, `${best} triangles`);
  squad.quality(2); squad.update(d.men);
  assert.ok(cost() < best * 0.7, `${cost()} of ${best}`);
  assert.equal(new Set(light.asked.map((o) => o.tag)).size, programs);
  squad.quality(0);
  for (const man of d.men) {
    const me = squad.men.get(man.id);
    assert.ok(Math.abs(me.root.scale.x - man.frame.k) < 1e-6);
    assert.ok([...me.u.uPlDrive.value].every(Number.isFinite));
    assert.ok(me.grip && !me.grip.pair.fresh, "fingers are posed before they are drawn");
  }
  squad.update(d.men.slice(1));
  assert.equal(squad.men.get(d.men[0].id).root.visible, false);
  // From inside his own head.
  const e = core.update({ state: play.state, theme, now: 1.2, cut: true, eyes: play.state.qb.id });
  e.men.forEach((m) => (m.it.tall = 200));
  squad.update(e.men);
  const me = squad.men.get(play.state.qb.id);
  assert.ok(me.inside && me.main.geometry.drawRange.count > 0);
  assert.ok([...me.u.uPlSeat.value].every(Number.isFinite));
  // Leaving his head keeps that geometry where freeing the build finds it.
  const held = me.main.geometry, kept = new Set();
  squad.update(d.men);
  squad.group.traverse((o) => kept.add(o.geometry));
  assert.ok(!me.inside && me.main.geometry !== held && kept.has(held));
});

test("faces do not depend on the camera, and a full squad lets go of absent men", () => {
  const d = core.update({ state: play.state, theme, now: 1.3, cut: true });
  const faces = (sign) => {
    const squad = M.body.createSquad({ light: fakeLight(), theme, data, numbers: null });
    d.men.forEach((m, i) => (m.it.tall = 300 + sign * i));
    squad.update(d.men);
    return d.men.map((m) => squad.men.get(m.id).look.face).join();
  };
  assert.equal(faces(1), faces(-1));
  const squad = M.body.createSquad({ light: fakeLight(), theme, data, numbers: null });
  let freed = 0;
  for (let k = 0; k < 4; k++) {
    const wave = d.men.map((m) => ({ ...m, id: `${m.id}${k}`, it: { ...m.it, p: { ...m.it.p, id: `${m.id}${k}` } } }));
    squad.update(wave);
    for (const m of wave) { const me = squad.men.get(m.id); assert.ok(me.root.visible); me.main.geometry.addEventListener("dispose", () => freed++); }
  }
  const all = [...squad.men.values()];
  assert.ok(all.length <= 48);
  assert.equal(freed, 4 * d.men.length - all.length);
  assert.equal(new Set(all.map((me) => me.row)).size, all.length);
});

test("the committed pack holds every piece that builds into it", () => {
  const { head } = src, has = (k) => head.mats.some((m) => m[k]);
  assert.ok(Object.values(head.bodies).some((b) => b.builds), "builds");
  assert.ok(head.pants && has("pants"), "pants");
  assert.ok(head.arms && head.arms.band && has("arms"), "arms");
  assert.ok(head.deform, "deform");
  assert.ok(has("gearKit"), "gear");
  const { index, nor } = src.A;
  const flat = [...new Set(index)].filter((i) => !nor[i * 4] && !nor[i * 4 + 1] && !nor[i * 4 + 2]);
  assert.equal(flat.length, 0, "every drawn vertex has a normal");
});
