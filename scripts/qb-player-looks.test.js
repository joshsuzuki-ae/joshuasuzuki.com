"use strict";

// Player visual variety (shared Gameday 3D world): builds by position,
// shoulder-pad silhouettes, and per-player determinism from player id.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const js = (file) => import(pathToFileURL(path.join(__dirname, "..", "qb", "js", file)).href);
const bytes = (name) => {
  const b = fs.readFileSync(path.join(__dirname, "..", "qb", "js", "gameday", "assets", name));
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
};

async function load() {
  const [looks, rig, skinned, three, engine, knobs] = await Promise.all([
    js("gameday/looks.js"),
    js("gameday/rig.js"),
    js("gameday/skinned.js"),
    js("gameday/vendor/three.module.min.js"),
    js("sim/engine.js"),
    js("sim/knobs.js"),
  ]);
  return { looks, rig, skinned, three, engine, knobs };
}

test("builds: seeded strictly from player id and consistent across snaps and games", async () => {
  const { looks, rig, engine, knobs } = await load();
  assert.equal(rig.buildOf, looks.buildOf);
  const setup = (seed, formation) => ({
    seed,
    knobs: knobs.KNOBS,
    los: 35,
    ballX: 160 / 6,
    dir: 1,
    down: 1,
    togo: 10,
    formation,
    concept: "stick",
    kill: "verts",
    coverage: "cover3",
  });
  const s1 = engine.createSnap(setup(1, "gunSplit21"));
  const s2 = engine.createSnap(setup(99, "gunSplit21"));
  for (const p1 of [...s1.offense, ...s1.defense]) {
    const p2 = s2.byId[p1.id];
    assert.deepEqual(looks.buildOf(p1), looks.buildOf(p2), `${p1.id} differs between snaps`);
  }
  // Sideline fallback (pos only, no label/role) is still deterministic and valid.
  const sideA = { id: "side-1player00", pos: "OL" };
  const sideB = { id: "side-1player01", pos: "DL" };
  assert.deepEqual(looks.buildOf(sideA), looks.buildOf(sideA));
  assert.ok(["OT", "OG", "C"].includes(looks.buildOf(sideA).group));
  assert.ok(["NT", "DT3"].includes(looks.buildOf(sideB).group));
});

test("builds: seeded from team + slot so rosters differ across teams, while QB eye height stays fixed", async () => {
  const { looks, skinned, three: THREE, engine, knobs } = await load();
  const [{ TEAMS, uniform }, bodies] = await Promise.all([js("render/teams.js"), js("gameday/bodies.js")]);
  const lt = { id: "o_LT", pos: "OL", label: "LT", side: "O", num: 71, x: 24, y: 34, facing: Math.PI / 2 };
  const lg = { id: "o_LG", pos: "OL", label: "LG", side: "O", num: 66, x: 25, y: 34, facing: Math.PI / 2 };
  const fb = { id: "o_F", pos: "FB", label: "F", side: "O", num: 85, x: 25, y: 30, facing: Math.PI / 2 };
  const qb = { id: "o_QB", pos: "QB", label: "QB", side: "O", num: 9, x: 26.67, y: 30, facing: Math.PI / 2 };

  // Same team home vs away yields identical builds.
  assert.deepEqual(looks.buildOf(lt, uniform(TEAMS.BUF, true)), looks.buildOf(lt, uniform(TEAMS.BUF, false)));

  // Across the 32 teams, LT and LG vary in height, bulk, and outliers, and
  // FBs roll both jumbo and classic archetypes.
  const ltHeights = new Set();
  const ltOutliers = new Set();
  const lgOutliers = new Set();
  const fbGroups = new Set();
  for (const k of Object.keys(TEAMS)) {
    const u = uniform(TEAMS[k], true);
    assert.equal(u.team, TEAMS[k].abbr);
    const bLT = looks.buildOf(lt, u);
    const bLG = looks.buildOf(lg, u);
    const bFB = looks.buildOf(fb, u);
    ltHeights.add(bLT.h);
    if (bLT.outlier) ltOutliers.add(bLT.outlier);
    if (bLG.outlier) lgOutliers.add(bLG.outlier);
    fbGroups.add(bFB.group);
    // QB build (and specifically height h = 1.02) stays identical across all 32 teams.
    const bQB = looks.buildOf(qb, u);
    assert.equal(bQB.h, 1.02, `${k} QB height drifted to ${bQB.h}`);
    assert.equal(bQB.w, looks.BUILD_GROUPS.QB.w);
    assert.equal(bQB.pad, looks.BUILD_GROUPS.QB.pad);
  }
  assert.ok(ltHeights.size >= 20, `only ${ltHeights.size} distinct LT heights across 32 teams`);
  assert.ok(fbGroups.has("FB_JUMBO") && fbGroups.has("FB"), `FB archetypes across 32 teams: ${[...fbGroups]}`);
  assert.ok(ltOutliers.size >= 1 && lgOutliers.size >= 1, "outliers vary by team");

  // Drawn QB eye height in both skinned.js and bodies.js is constant across teams
  // and matches baseline h = 1.02.
  const model = skinned.parseModel(bytes("player.bin"));
  const mat = () => new THREE.MeshBasicMaterial();
  const sk = skinned.createSkinned({ model, capacity: 2, shadows: false, materials: { body: mat(), helmet: mat(), stripe: mat(), mask: mat() }, numbers: { material: mat(), version: 0, cell: () => [0, 0, 1, 1] } });
  const bd = bodies.createBodies({ capacity: 2, numbers: false, shadows: false, materials: { body: mat(), helmet: mat(), stripe: mat(), mask: mat(), skin: mat(), shoe: mat() } });
  const pose = { pelvisF: 0, pelvisZ: 1.0, pitch: 0.06, roll: 0, twist: 0, headPitch: 0, headYaw: 0, feet: [[0, -0.13, 0.085], [0, 0.13, 0.085]], hands: [[0.06, -0.3, 0.98], [0.06, 0.3, 0.98]], fall: 0, kind: "stand" };
  const baseSkEye = sk.update([{ p: qb, pose, uni: uniform(TEAMS.BUF, true), near: true }], 1).get(qb.id).eye[2];
  const baseBdEye = bd.update([{ p: qb, pose, uni: uniform(TEAMS.BUF, true) }], 1).get(qb.id).eye[2];
  for (const k of ["PIT", "SF", "KC", "DAL", "PHI"]) {
    const u = uniform(TEAMS[k], true);
    const eSk = sk.update([{ p: qb, pose, uni: u, near: true }], 1).get(qb.id).eye[2];
    const eBd = bd.update([{ p: qb, pose, uni: u }], 1).get(qb.id).eye[2];
    assert.equal(eSk, baseSkEye, `${k} skinned QB eye height changed`);
    assert.equal(eBd, baseBdEye, `${k} drawn QB eye height changed`);
  }
  void engine;
  void knobs;
});

test("builds: tackles, guards and centers apart; nose tackles apart from three-techniques; jumbo FB and slim skill pads", async () => {
  const { looks } = await load();
  const G = looks.BUILD_GROUPS;
  // OL sub-positions apart: tackles tallest, guards blockiest/roundest belly, centers sleekest/shortest.
  assert.ok(G.OT.h > G.OG.h && G.OG.h > G.C.h, `OL heights OT=${G.OT.h} OG=${G.OG.h} C=${G.C.h}`);
  assert.ok(G.OG.belly > G.OT.belly && G.OG.belly > G.C.belly, `OG belly ${G.OG.belly} vs OT ${G.OT.belly} vs C ${G.C.belly}`);
  assert.ok(G.OT.w > G.C.w && G.OG.w > G.C.w, `C should be narrower than OT and OG`);
  // Sub-position classifier maps actual game OL & DL slots.
  assert.equal(looks.subPositionOf({ id: "o_LT", pos: "OL", label: "LT" }), "OT");
  assert.equal(looks.subPositionOf({ id: "o_RT", pos: "OL", label: "RT" }), "OT");
  assert.equal(looks.subPositionOf({ id: "o_LG", pos: "OL", label: "LG" }), "OG");
  assert.equal(looks.subPositionOf({ id: "o_RG", pos: "OL", label: "RG" }), "OG");
  assert.equal(looks.subPositionOf({ id: "o_C", pos: "OL", label: "C" }), "C");
  // Nose tackle (RDT) apart from three-technique (LDT).
  assert.equal(looks.subPositionOf({ id: "d_RDT", pos: "DL", role: "RDT", label: "RDT" }), "NT");
  assert.equal(looks.subPositionOf({ id: "d_LDT", pos: "DL", role: "LDT", label: "LDT" }), "DT3");
  assert.ok(G.NT.w > G.DT3.w && G.NT.d > G.DT3.d && G.NT.belly > G.DT3.belly + 0.35 && G.NT.thigh > G.DT3.thigh);
  // Barrel middles & thick thighs on linemen and jumbo fullback vs slim skill players.
  for (const heavy of ["OT", "OG", "C", "NT", "FB_JUMBO"]) {
    assert.ok(G[heavy].belly >= 0.85, `${heavy} belly=${G[heavy].belly}`);
    assert.ok(G[heavy].thigh >= 1.25, `${heavy} thigh=${G[heavy].thigh}`);
  }
  // Starter fullback o_F rolls the jumbo FB archetype so it shows up on 21-personnel snaps.
  assert.equal(looks.subPositionOf({ id: "o_F", pos: "FB", label: "F" }), "FB_JUMBO");
  // Slim flat pads on QB, WR, CB, S; broad pads on OL, DL, jumbo FB.
  for (const slim of ["QB", "WR", "WR_X", "WR_SLOT", "CB", "NB", "FS"]) {
    assert.ok(G[slim].pad <= 0.34, `${slim} pad=${G[slim].pad}`);
    assert.ok(G[slim].belly <= 0.05, `${slim} belly=${G[slim].belly}`);
  }
  for (const trench of ["OT", "OG", "C", "NT", "DT3", "FB_JUMBO"]) {
    assert.ok(G[trench].pad >= 0.82, `${trench} pad=${G[trench].pad}`);
  }
});

test("builds: wider intra-group height and bulk spread with tall and heavy outliers", async () => {
  const { looks } = await load();
  for (const [pos, label] of [["OL", "LT"], ["DL", "LDT"], ["LB", "MIKE"], ["WR", "Z"], ["CB", "LCB"], ["RB", "RB"]]) {
    const hs = [];
    const ws = [];
    const outliers = new Set();
    for (let i = 0; i < 80; i++) {
      const b = looks.buildOf({ id: `${pos}_${label}_${i}`, pos, label });
      hs.push(b.h);
      ws.push(b.w);
      if (b.outlier) outliers.add(b.outlier);
    }
    const hSpan = (Math.max(...hs) - Math.min(...hs)) / (hs.reduce((a, b) => a + b, 0) / hs.length);
    const wSpan = (Math.max(...ws) - Math.min(...ws)) / (ws.reduce((a, b) => a + b, 0) / ws.length);
    assert.ok(hSpan > 0.065, `${pos} height span ${(hSpan * 100).toFixed(1)}% too narrow`);
    assert.ok(wSpan > 0.10, `${pos} bulk span ${(wSpan * 100).toFixed(1)}% too narrow`);
    assert.ok(outliers.has("tall"), `${pos} never produced a tall outlier`);
  }
  // Heavy outliers appear in heavy groups.
  const heavyOutliers = [];
  for (let i = 0; i < 80; i++) {
    const b = looks.buildOf({ id: `NT_sample_${i}`, pos: "DL", label: "RDT" });
    if (b.outlier === "heavy") heavyOutliers.push(b);
  }
  assert.ok(heavyOutliers.length >= 2, `only ${heavyOutliers.length} heavy NT outliers in 80 draws`);
});

test("skinned meshes: flat non-balloon pads, barrel lineman waists, thick thighs, valid normals and clean number plates", async () => {
  const { looks, skinned, three: THREE, engine, knobs } = await load();
  const model = skinned.parseModel(bytes("player.bin"));
  const mat = () => new THREE.MeshBasicMaterial();
  const sk = skinned.createSkinned({
    model,
    capacity: 22,
    shadows: false,
    materials: { body: mat(), helmet: mat(), stripe: mat(), mask: mat() },
    numbers: { material: mat(), version: 0, cell: () => [0, 0, 1, 1] },
  });
  const state = engine.createSnap({
    seed: 7,
    knobs: knobs.KNOBS,
    los: 35,
    ballX: 160 / 6,
    dir: 1,
    down: 1,
    togo: 10,
    formation: "gunSplit21",
    concept: "stick",
    kill: "verts",
    coverage: "cover3",
  });
  const uni = { jersey: "#00338d", pants: "#f4f4f2", socks: "#00338d", helmet: "#f4f4f2", mask: "#002a5e", stripe: "#c60c30", trim: "#c60c30" };
  const pose = { pelvisF: 0, pelvisZ: 1.0, pitch: 0.06, roll: 0, twist: 0, headPitch: 0, headYaw: 0, feet: [[0, -0.13, 0.085], [0, 0.13, 0.085]], hands: [[0.06, -0.3, 0.98], [0.06, 0.3, 0.98]], fall: 0, kind: "stand" };
  const sample = [state.byId.o_QB, state.byId.o_X, state.byId.o_LG, state.byId.o_LT, state.byId.o_C, state.byId.o_F, state.byId.d_RDT, state.byId.d_LDT];
  sk.update(sample.map((p) => ({ p, pose, uni, near: true })), 1);

  const wholeMeshes = sk.group.children.filter((c) => c.isSkinnedMesh && c.geometry.attributes.color && c.geometry.index.count === model.tris * 3);
  const plateMeshes = sk.group.children.filter((c) => c.isSkinnedMesh && c.geometry.attributes.uv);
  assert.equal(wholeMeshes.length, sample.length);

  const statsOf = (mesh) => {
    const pos = mesh.geometry.attributes.position.array;
    const nor = mesh.geometry.attributes.normal.array;
    let waistY = 0;
    let waistXMin = Infinity;
    let waistXMax = -Infinity;
    let shTopZ = -Infinity;
    let thighWidth = 0;
    let badNor = 0;
    for (let v = 0; v < model.verts; v++) {
      const x = pos[v * 3];
      const y = pos[v * 3 + 1];
      const z = pos[v * 3 + 2];
      assert.ok(Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z));
      const nl = Math.hypot(nor[v * 3] / 127, nor[v * 3 + 1] / 127, nor[v * 3 + 2] / 127);
      if (nl < 0.85 || nl > 1.15) badNor++;
      if (z > 1.18 && z < 1.28) {
        waistY = Math.max(waistY, Math.abs(y));
        waistXMin = Math.min(waistXMin, x);
        waistXMax = Math.max(waistXMax, x);
      }
      if (Math.abs(y) > 0.16 && Math.abs(y) < 0.34 && z > 1.45) shTopZ = Math.max(shTopZ, z);
      if (z > 0.72 && z < 0.88 && y > 0) thighWidth = Math.max(thighWidth, y);
    }
    return { waistY, waistDepth: waistXMax - waistXMin, shTopZ, thighWidth, badNor };
  };

  const byId = Object.fromEntries(sample.map((p, i) => [p.id, statsOf(wholeMeshes[i])]));
  for (const [id, st] of Object.entries(byId)) {
    assert.equal(st.badNor, 0, `${id} has ${st.badNor} degenerate normals`);
    // Flattened pad deck: nobody keeps the raw 1.68+ yd superhero balloon peak.
    assert.ok(st.shTopZ < 1.645, `${id} shoulder peak ${st.shTopZ.toFixed(3)} still balloon-tall`);
  }
  // Slim flat pads on QB & WR vs broader pads on OG/NT.
  assert.ok(byId.o_QB.shTopZ < byId.o_LG.shTopZ - 0.015, `QB pad top ${byId.o_QB.shTopZ.toFixed(3)} vs LG ${byId.o_LG.shTopZ.toFixed(3)}`);
  assert.ok(byId.o_X.shTopZ < byId.d_RDT.shTopZ - 0.015, `WR pad top ${byId.o_X.shTopZ.toFixed(3)} vs NT ${byId.d_RDT.shTopZ.toFixed(3)}`);
  // Barrel middles & thick thighs on linemen & jumbo FB vs WR/QB.
  for (const big of ["o_LG", "o_LT", "o_C", "o_F", "d_RDT"]) {
    assert.ok(byId[big].waistY > byId.o_X.waistY * 1.45, `${big} waistY ${byId[big].waistY.toFixed(3)} vs WR ${byId.o_X.waistY.toFixed(3)}`);
    assert.ok(byId[big].waistDepth > byId.o_X.waistDepth * 1.45, `${big} waistDepth ${byId[big].waistDepth.toFixed(3)} vs WR ${byId.o_X.waistDepth.toFixed(3)}`);
    assert.ok(byId[big].thighWidth > byId.o_X.thighWidth * 1.15, `${big} thigh ${byId[big].thighWidth.toFixed(3)} vs WR ${byId.o_X.thighWidth.toFixed(3)}`);
  }
  // Nose tackle noticeably wider/deeper at waist than 3-tech.
  assert.ok(byId.d_RDT.waistY > byId.d_LDT.waistY + 0.015);
  assert.ok(byId.d_RDT.waistDepth > byId.d_LDT.waistDepth + 0.02);

  // Number plates keep exact rectangular shape and constant physical size on
  // every build (no horizontal stretch or trapezoid tilt on wide linemen),
  // while staying proud of the deformed jersey surface.
  const pu = model.head.plate.u;
  const pv = model.head.plate.v;
  const n = pu * pv;
  const worldWidths = [];
  const worldHeights = [];
  sample.forEach((p, i) => {
    const b = looks.buildOf(p);
    const pp = plateMeshes[i].geometry.attributes.position.array;
    for (let f = 0; f < 2; f++) {
      const base = f * n;
      // Every grid column keeps constant y (no trapezoid flare/tilt).
      for (let u = 0; u < pu; u++) {
        const y0 = pp[(base + u) * 3 + 1];
        for (let v = 1; v < pv; v++) {
          const yv = pp[(base + v * pu + u) * 3 + 1];
          assert.ok(Math.abs(yv - y0) < 1e-5, `${p.id} face ${f} col ${u} tilted: ${y0.toFixed(4)} vs ${yv.toFixed(4)}`);
        }
      }
      // Every grid row keeps constant z.
      for (let v = 0; v < pv; v++) {
        const z0 = pp[(base + v * pu) * 3 + 2];
        for (let u = 1; u < pu; u++) {
          const zu = pp[(base + v * pu + u) * 3 + 2];
          assert.ok(Math.abs(zu - z0) < 1e-5, `${p.id} face ${f} row ${v} skewed: ${z0.toFixed(4)} vs ${zu.toFixed(4)}`);
        }
      }
      const wPhys = Math.abs(pp[(base + pu - 1) * 3 + 1] - pp[base * 3 + 1]) * b.h;
      const hPhys = Math.abs(pp[(base + (pv - 1) * pu) * 3 + 2] - pp[base * 3 + 2]) * b.h;
      worldWidths.push(wPhys);
      worldHeights.push(hPhys);
    }
    for (let k = 0; k < n; k++) {
      assert.ok(pp[k * 3] > 0.025, `${p.id} front plate ${k} x=${pp[k * 3].toFixed(3)}`);
      assert.ok(pp[(n + k) * 3] < -0.02, `${p.id} back plate ${k} x=${pp[(n + k) * 3].toFixed(3)}`);
    }
  });
  assert.ok(Math.max(...worldWidths) - Math.min(...worldWidths) < 0.003, `number width varies across builds: ${worldWidths.map((v) => v.toFixed(4))}`);
  assert.ok(Math.max(...worldHeights) - Math.min(...worldHeights) < 0.003, `number height varies across builds: ${worldHeights.map((v) => v.toFixed(4))}`);
});
