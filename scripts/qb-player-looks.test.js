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

test("dress: position-weighted skin tones, varied sleeves, gloves, two-tone socks, spatting and cleat colours", async () => {
  const { looks } = await load();
  const { TEAMS, uniform } = await js("render/teams.js");
  const buf = uniform(TEAMS.BUF, true);

  // Determinism from team + player id, and variety across teams for the same slot.
  const p0 = { id: "o_LG", pos: "OL", label: "LG" };
  assert.deepEqual(looks.dressOf(p0, buf, { cold: false }), looks.dressOf(p0, buf, { cold: false }));
  const teamSleeves = new Set();
  const teamSkins = new Set();
  const teamCleats = new Set();
  for (const k of Object.keys(TEAMS)) {
    const d = looks.dressOf(p0, uniform(TEAMS[k], true), { cold: false });
    teamSleeves.add(d.sleeveStyle);
    teamSkins.add(d.skinIdx);
    teamCleats.add(d.cleat);
  }
  assert.ok(teamSleeves.size >= 4 && teamSkins.size >= 4 && teamCleats.size >= 4, "same slot varies dress across teams");

  // Coaches / ghosts with explicit shoe or skin stay untouched.
  const coachUni = { jersey: "#00338d", pants: "#b6a57e", socks: "#b6a57e", shoe: "#e9e9e9", trim: "#c60c30" };
  const coachDress = looks.dressOf({ id: "side-1coach0", pos: "QB" }, coachUni, { cold: true });
  assert.equal(coachDress.sleeveStyle, "none");
  assert.equal(coachDress.twoToneSock, false);
  assert.equal(coachDress.spat, false);
  assert.equal(coachDress.cleat, "#e9e9e9");

  // Skin-tone weighting by position group (all 8 tones remain possible everywhere).
  const countDark = (pos, label) => {
    const seen = new Set();
    let dark = 0;
    const N = 400;
    for (let i = 0; i < N; i++) {
      const idx = looks.dressOf({ id: `${pos}_${i}`, pos, label }, buf).skinIdx;
      seen.add(idx);
      if (idx <= 4) dark++;
    }
    return { share: dark / N, tones: seen.size };
  };
  const cbSkin = countDark("CB", "LCB");
  const olSkin = countDark("OL", "LT");
  assert.equal(cbSkin.tones, looks.SKIN.length, "all skin tones possible at CB");
  assert.equal(olSkin.tones, looks.SKIN.length, "all skin tones possible at OT");
  assert.ok(cbSkin.share > 0.72 && olSkin.share < 0.52, `skin shares CB=${cbSkin.share.toFixed(2)} OT=${olSkin.share.toFixed(2)}`);

  // Sleeves: rich styles, QB-only 3/4 sleeve, QB never sleeves only throwing (right) arm,
  // cold weather increases full-sleeve share.
  const styles = new Set();
  let warmFull = 0;
  let coldFull = 0;
  for (let i = 0; i < 200; i++) {
    const qbD = looks.dressOf({ id: `qb_${i}`, pos: "QB", label: "QB" }, buf, { cold: false });
    assert.notEqual(qbD.sleeveStyle, "right_full");
    assert.equal(qbD.gloveR, null, "QB throwing hand stays bare");
    styles.add(qbD.sleeveStyle);
    const wrWarm = looks.dressOf({ id: `wr_${i}`, pos: "WR", label: "Z" }, buf, { cold: false });
    const wrCold = looks.dressOf({ id: `wr_${i}`, pos: "WR", label: "Z" }, buf, { cold: true });
    assert.notEqual(wrWarm.sleeveStyle, "qb_3quarter");
    styles.add(wrWarm.sleeveStyle);
    if (wrWarm.sleeveStyle === "both_full") warmFull++;
    if (wrCold.sleeveStyle === "both_full") coldFull++;
    const olD = looks.dressOf({ id: `ol_${i}`, pos: "OL", label: "LG" }, buf, { cold: false });
    styles.add(olD.sleeveStyle);
  }
  for (const s of ["none", "both_full", "left_full", "right_full", "both_elbow", "qb_3quarter", "bicep_band"]) {
    assert.ok(styles.has(s), `missing sleeve style ${s}`);
  }
  assert.ok(coldFull > warmFull * 1.6, `cold full sleeves ${coldFull} vs warm ${warmFull}`);

  // Gloves & center snapping-hand asymmetry.
  let cBareRight = 0;
  let wrGloved = 0;
  for (let i = 0; i < 200; i++) {
    const cd = looks.dressOf({ id: `c_${i}`, pos: "OL", label: "C" }, buf);
    if (cd.gloveL && !cd.gloveR) cBareRight++;
    const wd = looks.dressOf({ id: `wr_g_${i}`, pos: "WR", label: "X" }, buf);
    if (wd.gloveL && wd.gloveR) wrGloved++;
  }
  assert.ok(cBareRight > 70, `only ${cBareRight}/200 centers had bare snapping hand + gloved off-hand`);
  assert.ok(wrGloved > 180, `only ${wrGloved}/200 WRs had dual gloves`);

  // Two-tone socks vs solid tights across the 32 teams (team-coherent).
  let twoToneTeams = 0;
  for (const k of Object.keys(TEAMS)) {
    const u = uniform(TEAMS[k], true);
    const a = looks.dressOf({ id: "o_LT", pos: "OL", label: "LT" }, u).twoToneSock;
    const b = looks.dressOf({ id: "o_X", pos: "WR", label: "X" }, u).twoToneSock;
    assert.equal(a, b, `${k} teammates disagree on team sock style`);
    if (a) twoToneTeams++;
  }
  assert.ok(twoToneTeams >= 12 && twoToneTeams <= 26, `${twoToneTeams}/32 home teams wear two-tone socks`);

  // Spatting & cleat variety.
  let olSpats = 0;
  let wrSpats = 0;
  const cleats = new Set();
  for (let i = 0; i < 200; i++) {
    const ol = looks.dressOf({ id: `ol_s_${i}`, pos: "OL", label: "RG" }, buf);
    const wr = looks.dressOf({ id: `wr_s_${i}`, pos: "WR", label: "X" }, buf);
    if (ol.spat) olSpats++;
    if (wr.spat) wrSpats++;
    cleats.add(ol.cleat);
  }
  assert.ok(olSpats >= 45 && olSpats <= 95, `OL spat rate ${olSpats}/200`);
  assert.equal(wrSpats, 0, "WRs should not wear lineman ankle spatting");
  assert.ok(cleats.size >= 3, `expected white, black, and accent cleats; got ${[...cleats]}`);
});

test("skinned dress bands: no triangle crosses active/inactive limb boundary and band attributes populate cleanly", async () => {
  const { skinned, three: THREE, engine, knobs } = await load();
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
  sk.update([state.byId.o_LG, state.byId.o_LT].map((p) => ({ p, pose, uni, near: true })), 1);

  const meshes = sk.group.children.filter((c) => c.isSkinnedMesh && c.geometry.attributes.aAlong);
  assert.equal(meshes.length, 4);
  for (const mesh of meshes) {
    const along = mesh.geometry.attributes.aAlong.array;
    const band = mesh.geometry.attributes.aBand.array;
    const idx = mesh.geometry.index.array;
    let activeVerts = 0;
    for (let v = 0; v < along.length; v++) if (along[v] >= 0 && band[v * 2] <= band[v * 2 + 1]) activeVerts++;
    assert.ok(activeVerts > 20, "expected active limb band vertices (two-tone socks / spatting / sleeves)");
    for (let t = 0; t < idx.length; t += 3) {
      const vs = [idx[t], idx[t + 1], idx[t + 2]];
      const hasPos = vs.some((v) => along[v] >= 0);
      const hasNeg = vs.some((v) => along[v] < 0);
      assert.ok(!(hasPos && hasNeg), `triangle ${t / 3} bridges limb aAlong>=0 and non-limb aAlong<0`);
      if (hasPos) {
        assert.equal(band[vs[0] * 2], band[vs[1] * 2], `triangle ${t / 3} mixes different limb bands`);
        assert.equal(band[vs[0] * 2], band[vs[2] * 2], `triangle ${t / 3} mixes different limb bands`);
      }
    }
  }
});

test("gear: 3 facemask cages, chinstraps, clear visors, hair, towels, knee braces, back plates, and QB wristband", async () => {
  const { looks } = await load();
  const { TEAMS, uniform } = await js("render/teams.js");
  const buf = uniform(TEAMS.BUF, true);

  // Determinism from team + player id, and variety across teams for the same slot.
  const qbp = { id: "o_QB", pos: "QB", label: "QB" };
  assert.deepEqual(looks.gearOf(qbp, buf, { cold: false }), looks.gearOf(qbp, buf, { cold: false }));
  const wrTeamGear = new Set();
  const ltTeamBraces = new Set();
  for (const k of Object.keys(TEAMS)) {
    const u = uniform(TEAMS[k], true);
    const wg = looks.gearOf({ id: "o_Z", pos: "WR", label: "Z" }, u);
    wrTeamGear.add(`${wg.visor ? 1 : 0}:${wg.hair ? wg.hair.style : ""}:${wg.towel ? wg.towel.spot : ""}:${wg.backPlate ? 1 : 0}`);
    const lg = looks.gearOf({ id: "o_LT", pos: "OL", label: "LT" }, u);
    ltTeamBraces.add(`${lg.braces[0] ? 1 : 0}${lg.braces[1] ? 1 : 0}`);
  }
  assert.ok(wrTeamGear.size >= 6, `WR gear varied across only ${wrTeamGear.size} patterns`);
  assert.ok(ltTeamBraces.size >= 3, `LT knee braces varied across only ${ltTeamBraces.size} patterns`);

  // Coaches / ghosts carry no player gear.
  const coachUni = { jersey: "#00338d", pants: "#b6a57e", socks: "#b6a57e", shoe: "#e9e9e9", trim: "#c60c30" };
  const cg = looks.gearOf({ id: "side-1coach0", pos: "QB" }, coachUni, { cold: true });
  assert.equal(cg.chinstrap, false);
  assert.equal(cg.wristband, null);
  assert.equal(cg.towel, null);

  // Three facemask cages by position group.
  assert.equal(looks.gearOf({ id: "o_QB", pos: "QB", label: "QB" }, buf).mask, "open");
  assert.equal(looks.gearOf({ id: "o_X", pos: "WR", label: "X" }, buf).mask, "open");
  assert.equal(looks.gearOf({ id: "d_LCB", pos: "CB", label: "LCB" }, buf).mask, "open");
  assert.equal(looks.gearOf({ id: "o_RB", pos: "RB", label: "RB" }, buf).mask, "medium");
  assert.equal(looks.gearOf({ id: "d_MIKE", pos: "LB", label: "MIKE" }, buf).mask, "medium");
  assert.equal(looks.gearOf({ id: "o_LT", pos: "OL", label: "LT" }, buf).mask, "heavy");
  assert.equal(looks.gearOf({ id: "d_RDT", pos: "DL", label: "RDT" }, buf).mask, "heavy");
  assert.equal(looks.gearOf({ id: "o_F", pos: "FB", label: "F" }, buf).mask, "heavy");

  // QB wristband always on QB (and cold hand warmer only in cold games), never on non-QB.
  assert.ok(looks.gearOf(qbp, buf, { cold: false }).wristband);
  assert.equal(looks.gearOf(qbp, buf, { cold: false }).handWarmer, null);
  assert.ok(looks.gearOf(qbp, buf, { cold: true }).handWarmer);
  assert.equal(looks.gearOf({ id: "o_X", pos: "WR", label: "X" }, buf, { cold: true }).wristband, null);

  // Shares across 200 ids per group match study ranges.
  let olBraces = 0, olBilateral = 0, olVisors = 0;
  let wrVisors = 0, wrHair = 0, wrDreads = 0, wrTuft = 0, wrBP = 0, wrTowels = 0;
  let qbTowels = 0;
  for (let i = 0; i < 200; i++) {
    const ol = looks.gearOf({ id: `ol_g_${i}`, pos: "OL", label: "LG" }, buf);
    assert.equal(ol.chinstrap, true);
    if (ol.braces[0] || ol.braces[1]) olBraces++;
    if (ol.braces[0] && ol.braces[1]) olBilateral++;
    if (ol.visor) olVisors++;
    assert.equal(ol.backPlate, null);

    const wr = looks.gearOf({ id: `wr_g_${i}`, pos: "WR", label: "Z" }, buf);
    assert.equal(wr.chinstrap, true);
    if (wr.visor) wrVisors++;
    if (wr.hair) {
      wrHair++;
      if (wr.hair.style === "dreads") wrDreads++;
      else wrTuft++;
    }
    if (wr.backPlate) wrBP++;
    if (wr.towel) {
      wrTowels++;
      assert.equal(wr.towel.color, "#f3f3ee");
    }
    assert.deepEqual(wr.braces, [false, false]);

    const qb = looks.gearOf({ id: `qb_g_${i}`, pos: "QB", label: "QB" }, buf);
    if (qb.towel) qbTowels++;
  }
  assert.ok(olBraces >= 150, `OL knee braces ${olBraces}/200`);
  assert.ok(olBilateral >= 80 && olBilateral < olBraces, `OL bilateral ${olBilateral} vs total ${olBraces}`);
  assert.equal(olVisors, 0);
  assert.ok(wrVisors >= 35 && wrVisors <= 85, `WR visors ${wrVisors}/200`);
  assert.ok(wrHair >= 45 && wrDreads > 15 && wrTuft > 5, `WR hair ${wrHair} (${wrDreads} dreads, ${wrTuft} tuft)`);
  assert.ok(wrBP >= 40 && wrBP <= 95, `WR back plates ${wrBP}/200`);
  assert.ok(wrTowels >= 45 && qbTowels >= 145, `towels WR=${wrTowels}/200 QB=${qbTowels}/200`);
});

test("gear meshes and skinned gear layer: outward winding, headless safety, and full 22-player population", async () => {
  const { skinned, three: THREE, engine, knobs } = await load();
  const [gear, bodies] = await Promise.all([js("gameday/gear.js"), js("gameday/bodies.js")]);

  // Head-space parts wind outward under the head's mirrored basis matrix.
  const M = new THREE.Matrix4();
  bodies.basis(M, [1, 0, 0], [0, 0, 1], [0, 1, 0], 1, 1, 1, 0, 0, 0);
  const ownWay = (g) => {
    const [pos, nor, idx] = [g.attributes.position, g.attributes.normal, g.index.array];
    const at = (a, i) => new THREE.Vector3(a.getX(i), a.getY(i), a.getZ(i));
    let out = 0;
    for (let i = 0; i < idx.length; i += 3) {
      const [p, q, r] = [0, 1, 2].map((k) => at(pos, idx[i + k]).applyMatrix4(M));
      const face = q.clone().sub(p).cross(r.clone().sub(p));
      const faces = [0, 1, 2].reduce((sum, k) => sum.add(at(nor, idx[i + k]).transformDirection(M)), new THREE.Vector3());
      if (face.dot(faces) > 0) out++;
    }
    return out / (idx.length / 3);
  };
  for (const [name, g] of [
    ["open mask", gear.helmetMaskVariant("open")],
    ["medium mask", gear.helmetMaskVariant("medium")],
    ["heavy mask", gear.helmetMaskVariant("heavy")],
    ["chinstrap", gear.helmetChinstrap()],
    ["visor", gear.helmetVisor()],
    ["dreads", gear.helmetHair("dreads")],
    ["tuft", gear.helmetHair("tuft")],
  ]) {
    assert.ok(ownWay(g) > 0.96, `${name}: ${(ownWay(g) * 100).toFixed(1)}% outward`);
  }
  // Body-space gear parts are low-poly and finite.
  for (const [name, g, maxTris] of [
    ["towel", gear.towelGeom(), 200],
    ["knee brace", gear.kneeBraceGeom(), 400],
    ["back plate", gear.backPlateGeom(), 200],
    ["wristband", gear.wristbandGeom(), 200],
    ["hand warmer", gear.handWarmerGeom(), 150],
  ]) {
    const tris = g.index.count / 3;
    assert.ok(tris > 10 && tris <= maxTris, `${name}: ${tris} tris (limit ${maxTris})`);
    for (const v of g.attributes.position.array) assert.ok(Number.isFinite(v), `${name} non-finite position`);
  }

  // Skinned gear layer populates on 22 players, hides head gear on headless QB,
  // and clears cleanly on empty update.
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
  const gearGroup = sk.group.children.find((c) => c.name === "gear");
  assert.ok(gearGroup, "expected gear child group on skinned.group");

  // Single headless QB: zero head gear (masks, visor, hair), wristband still present.
  sk.update([{ p: state.qb, pose, uni, near: true, headless: true }], 1);
  const byCount = gearGroup.children.map((m) => m.count);
  // First 6 meshes in gearGroup are maskOpen, maskMed, maskHeavy, visor, hairDreads, hairTuft.
  for (let i = 0; i < 6; i++) assert.equal(byCount[i], 0, `head gear mesh ${i} drawn on headless QB`);

  // All 22 players: all 3 facemask variants, visors, hair, towels, braces, back plates, and QB wristband populated.
  const all = [...state.offense, ...state.defense].map((p) => ({ p, pose, uni, near: false }));
  sk.update(all, 1);
  const counts = gearGroup.children.map((m) => m.count);
  // maskOpen + maskMed + maskHeavy === 22
  assert.equal(counts[0] + counts[1] + counts[2], 22, `facemask counts ${counts.slice(0, 3)}`);
  assert.ok(counts[0] > 0 && counts[1] > 0 && counts[2] > 0, `all 3 facemask variants populated: ${counts.slice(0, 3)}`);
  assert.ok(counts[3] > 0, "visors populated");
  assert.ok(counts[4] + counts[5] > 0, "hair populated");
  assert.ok(counts[6] > 0, "towels populated");
  assert.ok(counts[7] >= 8, `knee braces populated (${counts[7]})`);
  assert.ok(counts[8] > 0, "back plates populated");
  assert.equal(counts[9], 1, "QB wristband populated");

  // Empty update clears every gear instanced mesh.
  sk.update([], 1);
  for (const m of gearGroup.children) assert.equal(m.count, 0);
});

test("headless QB hides own body when down/dead, number plates bind only to trunk bones, and tan uniforms avoid bare-foot cleat color", async () => {
  const { looks, skinned, three: THREE, engine, knobs } = await load();
  const { TEAMS, uniform } = await js("render/teams.js");
  const model = skinned.parseModel(bytes("player.bin"));
  const mat = () => new THREE.MeshBasicMaterial();
  const sk = skinned.createSkinned({
    model,
    capacity: 22,
    shadows: true,
    materials: { body: mat(), helmet: mat(), stripe: mat(), mask: mat(), cloth: mat(), brace: mat(), hair: mat(), gear: mat(), visor: mat() },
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
  const sf = uniform(TEAMS.SF, true);
  // SF khaki gold (#B3995D) is never assigned as a cleat color.
  for (let i = 0; i < 60; i++) {
    const d = looks.dressOf({ id: `sf_ol_${i}`, pos: "OL", label: "LG" }, sf);
    assert.notEqual(d.cleat.toUpperCase(), "#B3995D", "SF cleats should not use skin-like khaki gold");
  }
  const downPose = { pelvisF: 0, pelvisZ: 0.25, pitch: -1.35, roll: 0.2, twist: 0, headPitch: 0, headYaw: 0, feet: [[0, -0.15, 0.08], [0, 0.15, 0.08]], hands: [[0.2, -0.3, 0.2], [0.2, 0.3, 0.2]], fall: 1, kind: "down" };
  sk.update([{ p: state.qb, pose: downPose, uni: sf, near: true, headless: true }], 1);
  // When down in helmet view, near mesh & number plate hide and far mesh stays shadow-layer-only.
  const meshes = sk.group.children.filter((c) => c.isSkinnedMesh);
  const nearMesh = meshes.find((m) => m.geometry.index && m.geometry.index.count === model.tris * 3);
  const farMesh = meshes.find((m) => m.geometry.index && m.geometry.index.count === model.far.tris * 3);
  const plateMesh = meshes.find((m) => m.geometry.attributes.uv);
  assert.equal(nearMesh.visible, false, "down headless QB near body must be hidden from camera");
  assert.equal(plateMesh.visible, false, "down headless QB number plate must be hidden");
  assert.equal(farMesh.layers.mask & 1, 0, "down headless QB far body must stay off camera layer 0");
  assert.ok((farMesh.layers.mask & (1 << 1)) !== 0, "down headless QB far body keeps shadow layer");

  // Nose tackle number plates bind purely to trunk bones (pelvis/spine), never clavicle/upperarm.
  const standPose = { pelvisF: 0, pelvisZ: 1.0, pitch: 0.06, roll: 0, twist: 0, headPitch: 0, headYaw: 0, feet: [[0, -0.13, 0.085], [0, 0.13, 0.085]], hands: [[0.06, -0.3, 0.98], [0.06, 0.3, 0.98]], fall: 0, kind: "stand" };
  sk.update([{ p: state.byId.d_RDT, pose: standPose, uni: sf, near: true }], 1);
  const ntPlate = sk.group.children.find((c) => c.isSkinnedMesh && c.geometry.attributes.uv);
  const sj = ntPlate.geometry.attributes.skinIndex.array;
  const sw = ntPlate.geometry.attributes.skinWeight.array;
  for (let i = 0; i < sj.length; i++) {
    if (sw[i] === 0) continue;
    const bn = model.head.bones[sj[i]].name;
    assert.match(bn, /^(pelvis|spine_0[123])$/, `number plate vertex bound to non-trunk bone ${bn}`);
  }
});

test("U2: linemen have flat padded rear pants without a cleft, sturdy ankles, and stay no wider or taller than baseline", async () => {
  const { looks, skinned, three: THREE } = await load();
  const { TEAMS, uniform } = await js("render/teams.js");
  const model = skinned.parseModel(bytes("player.bin"));
  const mat = () => new THREE.MeshBasicMaterial();
  const sk = skinned.createSkinned({
    model,
    capacity: 10,
    shadows: false,
    materials: { body: mat(), helmet: mat(), stripe: mat(), mask: mat() },
    numbers: { material: mat(), version: 0, cell: () => [0, 0, 1, 1] },
  });
  const pose = { pelvisF: 0, pelvisZ: 1.0, pitch: 0.06, roll: 0, twist: 0, headPitch: 0, headYaw: 0, feet: [[0, -0.13, 0.085], [0, 0.13, 0.085]], hands: [[0.06, -0.3, 0.98], [0.06, 0.3, 0.98]], fall: 0, kind: "stand" };

  // Recorded b415af1/6ee4019 baseline OL/DL physical bounds (yd): no lineman
  // may get wider or taller than baseline so QB sightlines never worsen.
  const BASELINE = {
    "BUF:o_LT":  { hTop: 2.1302, shW: 0.8085, hipW: 0.5325, waistW: 0.5382 },
    "BUF:o_LG":  { hTop: 2.0811, shW: 0.7855, hipW: 0.5303, waistW: 0.5397 },
    "BUF:o_C":   { hTop: 1.9514, shW: 0.7311, hipW: 0.4803, waistW: 0.4845 },
    "BUF:o_RG":  { hTop: 2.0437, shW: 0.7814, hipW: 0.5383, waistW: 0.5522 },
    "BUF:o_RT":  { hTop: 2.1086, shW: 0.7932, hipW: 0.5168, waistW: 0.5173 },
    "BUF:d_LDT": { hTop: 2.0654, shW: 0.7543, hipW: 0.4848, waistW: 0.4514 },
    "BUF:d_RDT": { hTop: 1.9848, shW: 0.7583, hipW: 0.5271, waistW: 0.5422 },
    "SF:o_LT":   { hTop: 2.0811, shW: 0.7970, hipW: 0.5323, waistW: 0.5413 },
    "SF:o_LG":   { hTop: 2.0772, shW: 0.8050, hipW: 0.5795, waistW: 0.6027 },
    "SF:o_C":    { hTop: 2.0162, shW: 0.7400, hipW: 0.4800, waistW: 0.4671 },
    "SF:o_RG":   { hTop: 1.9907, shW: 0.7594, hipW: 0.5214, waistW: 0.5342 },
    "SF:o_RT":   { hTop: 2.1341, shW: 0.8125, hipW: 0.5376, waistW: 0.5446 },
    "SF:d_LDT":  { hTop: 2.0398, shW: 0.7554, hipW: 0.4866, waistW: 0.4678 },
    "SF:d_RDT":  { hTop: 2.0143, shW: 0.7673, hipW: 0.5309, waistW: 0.5451 },
  };

  for (const tk of ["BUF", "SF"]) {
    const u = uniform(TEAMS[tk], true);
    for (const [id, pos, label] of [["o_LT", "OL", "LT"], ["o_LG", "OL", "LG"], ["o_C", "OL", "C"], ["o_RG", "OL", "RG"], ["o_RT", "OL", "RT"], ["d_LDT", "DL", "LDT"], ["d_RDT", "DL", "RDT"]]) {
      const p = { id, side: pos === "DL" ? "D" : "O", pos, label, num: 70, x: 0, y: 0, facing: 0 };
      const b = looks.buildOf(p, u);
      const info = sk.update([{ p, pose, uni: u, build: b, near: true }], 1).get(id);
      const whole = sk.group.children.find((c) => c.isSkinnedMesh && c.geometry.attributes.color && c.geometry.index.count === model.tris * 3);
      const posA = whole.geometry.attributes.position.array;
      const colA = whole.geometry.attributes.color.array;
      let maxY = 0;
      let hipY = 0;
      let waistY = 0;
      let rearMinX = 9;
      let cleftMaxX = -9;
      let cleftMinLit = 9;
      let ankleMinY = 9;
      let ankleMaxY = 0;
      const pantsCol = new THREE.Color(u.pants);
      const pantsL = Math.max(1e-4, pantsCol.r + pantsCol.g + pantsCol.b);
      for (let v = 0; v < model.verts; v++) {
        const x = posA[v * 3];
        const y = Math.abs(posA[v * 3 + 1]);
        const z = posA[v * 3 + 2];
        if (z >= 1.35 && z <= 1.65 && y < 0.45 && model.zone[v] === 2) maxY = Math.max(maxY, y);
        if (z >= 0.90 && z <= 1.12 && (model.zone[v] === 0 || model.zone[v] === 8)) hipY = Math.max(hipY, y);
        if (z >= 1.18 && z <= 1.28) waistY = Math.max(waistY, y);
        if (z >= 0.88 && z <= 1.07 && x < -0.04 && model.zone[v] === 0) {
          if (y >= 0.05 && y <= 0.12) rearMinX = Math.min(rearMinX, x);
          if (y < 0.025) {
            cleftMaxX = Math.max(cleftMaxX, x);
            const lit = (colA[v * 3] + colA[v * 3 + 1] + colA[v * 3 + 2]) / pantsL;
            cleftMinLit = Math.min(cleftMinLit, lit);
          }
        }
        if (z >= 0.12 && z <= 0.22 && posA[v * 3 + 1] > 0) {
          ankleMinY = Math.min(ankleMinY, posA[v * 3 + 1]);
          ankleMaxY = Math.max(ankleMaxY, posA[v * 3 + 1]);
        }
      }
      const key = `${tk}:${id}`;
      const base = BASELINE[key];
      assert.ok(info.head[2] <= base.hTop + 1e-4, `${key} taller than baseline: ${info.head[2]} > ${base.hTop}`);
      assert.ok(maxY * 2 * b.h <= base.shW + 1e-4, `${key} shoulders wider than baseline: ${(maxY * 2 * b.h).toFixed(4)} > ${base.shW}`);
      assert.ok(hipY * 2 * b.h <= base.hipW + 1e-4, `${key} hips wider than baseline: ${(hipY * 2 * b.h).toFixed(4)} > ${base.hipW}`);
      assert.ok(waistY * 2 * b.h <= base.waistW + 1e-4, `${key} waist wider than baseline: ${(waistY * 2 * b.h).toFixed(4)} > ${base.waistW}`);
      assert.ok(rearMinX > -0.175, `${key} rear glute too bulbous: cheekX=${rearMinX.toFixed(3)}`);
      assert.ok(cleftMaxX - rearMinX < 0.025, `${key} rear pants cleft too deep: ${(cleftMaxX - rearMinX).toFixed(3)}`);
      assert.ok(cleftMinLit >= 0.92, `${key} rear pants center keeps dark baked AO: lit=${cleftMinLit.toFixed(3)}`);
      const ankleSpan = ankleMaxY - ankleMinY;
      assert.ok(ankleSpan >= 0.098 && ankleSpan <= 0.145, `${key} ankle span out of sturdy range: ${ankleSpan.toFixed(3)}`);
      assert.ok(ankleMinY > 0.055, `${key} left/right ankles too close: minY=${ankleMinY.toFixed(3)}`);
    }
  }
});

test("U4: every team's jersey numbers are readable on fill plus edge, keep true palette colors, and bleed transparent edges cleanly", async () => {
  const { looks } = await load();
  const { TEAMS, HISTORICAL_TEAMS, uniform } = await js("render/teams.js");
  const { paintNumber } = await js("gameday/field-paint.js");

  // Only these six uniforms swap fill and outline to match what the real NFL
  // teams actually wear (white numbers on CAR/CIN/CLE/DEN home; black/brown
  // numbers on CAR/CLE white away). Every other uniform keeps its exact
  // palette fill color.
  const REAL_FILL_SWAPS = new Set(["CAR:home", "CIN:home", "CLE:home", "DEN:home", "CAR:away", "CLE:away"]);
  const swapped = [];

  for (const [key, team] of [...Object.entries(TEAMS), ...Object.entries(HISTORICAL_TEAMS)]) {
    for (const home of [true, false]) {
      const u = uniform(team, home);
      const res = looks.numberColorsFor(u);
      const jLum = looks.relativeLuminance(u.jersey);
      const cr = looks.contrastRatio(u.jersey, res.fill);
      const id = `${key}:${home ? "home" : "away"}`;
      const tag = `${key} ${home ? "home" : "away"}`;

      if (res.fill.toLowerCase() !== u.number.toLowerCase()) {
        swapped.push(id);
        assert.ok(REAL_FILL_SWAPS.has(id), `${tag} unexpectedly shifted palette fill ${u.number} -> ${res.fill}`);
        assert.equal(res.fill.toLowerCase(), u.outline.toLowerCase(), `${tag} fill ${res.fill} must come from team palette`);
      } else {
        assert.ok(!REAL_FILL_SWAPS.has(id), `${tag} expected real-uniform fill swap from ${u.number} to ${u.outline}`);
      }

      if (jLum < 0.08) {
        assert.ok(cr >= 7.5, `${tag} dark jersey fill contrast ${cr.toFixed(2)}:1 < 7.5:1`);
      } else if (jLum > 0.65) {
        if (cr < 7.0) {
          assert.ok(cr >= 3.5, `${tag} away jersey fill contrast ${cr.toFixed(2)}:1 < 3.5:1`);
          assert.ok(res.outline && res.outlineWeight >= 0.08, `${tag} away jersey needs crisp dark edge`);
          assert.ok(looks.contrastRatio(u.jersey, res.outline) >= 7.0, `${tag} away edge contrast too low`);
        }
      } else {
        assert.ok(cr >= 3.3, `${tag} colored jersey fill contrast ${cr.toFixed(2)}:1 < 3.3:1`);
        if (cr < 7.0) {
          assert.ok(res.outline && res.outlineWeight >= 0.105, `${tag} colored jersey needs bold border`);
          assert.ok(looks.contrastRatio(res.fill, res.outline) >= 12.0, `${tag} colored border edge contrast too low`);
        }
      }
      if (res.outline) {
        assert.notEqual(res.outline.toLowerCase(), u.jersey.toLowerCase(), `${tag} outline equals jersey`);
        assert.notEqual(res.outline.toLowerCase(), res.fill.toLowerCase(), `${tag} outline equals fill`);
      }
    }
  }
  assert.deepEqual(swapped.sort(), [...REAL_FILL_SWAPS].sort(), "swapped fills match real-uniform set");

  // Spot check CAR black, DEN orange (real white numbers + navy outline), and TEN navy.
  const carHome = looks.numberColorsFor(uniform(TEAMS.CAR, true));
  assert.equal(carHome.fill.toUpperCase(), "#FFFFFF");
  assert.ok(looks.contrastRatio(TEAMS.CAR.homeJersey, carHome.fill) >= 17.0);
  const denHome = looks.numberColorsFor(uniform(TEAMS.DEN, true));
  assert.equal(denHome.fill.toUpperCase(), "#FFFFFF");
  assert.equal(denHome.outline.toUpperCase(), "#002244");
  const tenHome = looks.numberColorsFor(uniform(TEAMS.TEN, true));
  assert.ok(looks.contrastRatio(TEAMS.TEN.homeJersey, tenHome.fill) >= 15.0);

  // paintNumber bleeds outer RGB into transparent pixels (alpha 0) to prevent black mipmap halos.
  const data = new Uint8ClampedArray(16 * 16 * 4);
  data[0] = 255; data[1] = 255; data[2] = 255; data[3] = 255;
  let wrote = null;
  const mockCtx = {
    save() {}, restore() {}, translate() {}, scale() {},
    beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, clip() {}, rect() {}, fill() {},
    getImageData: () => ({ data }),
    putImageData: (img) => { wrote = img.data; },
  };
  paintNumber(mockCtx, 54, 0, 0, 16, "#FFFFFF", "#4B92DB", 0.055);
  assert.ok(wrote, "paintNumber wrote bled ImageData");
  // Pixel 1 (alpha 0) carries outline RGB (#4B92DB = 75,146,219), never black (0,0,0).
  assert.equal(wrote[4], 75);
  assert.equal(wrote[5], 146);
  assert.equal(wrote[6], 219);
  assert.equal(wrote[7], 0);
});
