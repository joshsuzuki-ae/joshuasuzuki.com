"use strict";

// Player visual variety (shared Gameday 3D world): builds by position,
// shoulder-pad silhouettes, and per-player determinism from player id.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { partsOf } = require("./qb-player-parts.js");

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

test("skinned meshes: flat non-balloon pads, barrel lineman waists, thick thighs, valid normals and numbers printed into the jersey", async () => {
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

  const wholeMeshes = sample.map((p) => partsOf(sk, model, p.id).whole);
  assert.ok(wholeMeshes.every((mesh) => mesh && mesh.visible && mesh.geometry.index.count === model.tris * 3));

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

  // Numbers are printed into the jersey at one physical size on every
  // build, and only onto the torso's cloth.
  const sizes = [];
  sample.forEach((p, i) => {
    const b = looks.buildOf(p);
    const { far } = partsOf(sk, model, p.id);
    const near = wholeMeshes[i].geometry.attributes;
    for (const [m, print, surf] of [[model, near.aPrint.array, near.aSurf.array], [model.far, far.aPrint, far.aSurf]]) {
      sizes.push(print[2] * b.h);
      let printed = 0;
      for (let v = 0; v < m.verts; v++) {
        if (!surf[v * 4 + 3]) continue;
        printed++;
        assert.equal(m.zone[v], 2, `${p.id} number printed off the jersey`);
      }
      assert.ok(printed > 100, `${p.id} has ${printed} corners that take his number`);
    }
  });
  assert.ok(Math.max(...sizes) - Math.min(...sizes) < 0.003, `number size varies across builds: ${sizes.map((v) => v.toFixed(4))}`);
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

  const bodies = ["o_LG", "o_LT"].flatMap((id) => {
    const { whole, far } = partsOf(sk, model, id);
    const near = whole.geometry.attributes;
    return [
      { along: near.aAlong.array, band: near.aBand.array, idx: whole.geometry.index.array },
      { along: far.aAlong, band: far.aBand, idx: model.far.index },
    ];
  });
  for (const { along, band, idx } of bodies) {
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
  const { looks, skinned, three: THREE, engine, knobs } = await load();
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
  // Each brace is two halves, one along the thigh and one along the shin.
  const braced = all.reduce((n, it) => n + looks.gearOf(it.p, uni).braces.filter(Boolean).length, 0);
  assert.equal(counts[7], braced * 2);
  {
    const M = new THREE.Matrix4();
    gearGroup.children[7].getMatrixAt(0, M);
    const up = new THREE.Vector3().setFromMatrixColumn(M, 1).normalize();
    gearGroup.children[7].getMatrixAt(1, M);
    const dn = new THREE.Vector3().setFromMatrixColumn(M, 1).normalize();
    assert.ok(up.z > 0.5 && dn.z < -0.5, `brace halves run ${up.z.toFixed(2)} and ${dn.z.toFixed(2)}`);
  }
  assert.ok(counts[8] > 0, "back plates populated");
  assert.equal(counts[9], 1, "QB wristband populated");

  // Empty update clears every gear instanced mesh.
  sk.update([], 1);
  for (const m of gearGroup.children) assert.equal(m.count, 0);
});

test("headless QB hides own body when down/dead, numbers print only on the torso, and tan uniforms avoid bare-foot cleat color", async () => {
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
  // When down in helmet view, his body and his number are not drawn; his
  // shadow still is.
  assert.deepEqual(partsOf(sk, model, state.qb.id).shows, { far: false, shadow: true, number: false, whole: false });

  // The nose tackle's number is printed on his torso, never out on his arms.
  const standPose = { pelvisF: 0, pelvisZ: 1.0, pitch: 0.06, roll: 0, twist: 0, headPitch: 0, headYaw: 0, feet: [[0, -0.13, 0.085], [0, 0.13, 0.085]], hands: [[0.06, -0.3, 0.98], [0.06, 0.3, 0.98]], fall: 0, kind: "stand" };
  sk.update([{ p: state.byId.d_RDT, pose: standPose, uni: sf, near: true }], 1);
  const g = partsOf(sk, model, "d_RDT").whole.geometry.attributes;
  const half = g.aPrint.array[2] / 2;
  for (let v = 0; v < model.verts; v++) {
    const y = g.position.array[v * 3 + 1];
    const z = g.position.array[v * 3 + 2];
    if (Math.abs(y) > half * 0.8 || Math.abs(z - skinned.PRINT.front) > half * 0.7) continue;
    let arm = 0;
    for (let k = 0; k < 4; k++) if (/^(upperarm|lowerarm)_/.test(model.head.bones[g.skinIndex.array[v * 4 + k]].name)) arm += g.skinWeight.array[v * 4 + k] / 255;
    assert.ok(arm < 0.3, `number corner ${v} follows an arm by ${arm.toFixed(2)}`);
    assert.ok(g.aSurf.array[v * 4 + 3] > 200, `number corner ${v} is masked out`);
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
      const { whole } = partsOf(sk, model, id);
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
        if (z >= 0.92 && z <= 1.07 && x < -0.075 && model.zone[v] === 0) {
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
      assert.ok(cleftMaxX - rearMinX < 0.035, `${key} rear pants cleft too deep: ${(cleftMaxX - rearMinX).toFixed(3)}`);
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
          assert.ok(res.outline && res.outlineWeight >= 0.05 && res.outlineWeight <= 0.07, `${tag} colored jersey needs crisp thin border (got ${res.outlineWeight})`);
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

test("U2 watertightness: rendering every stance and live pose from behind shows zero background holes through the body and no 3-point center crease", async () => {
  const { looks, skinned, three: THREE, engine, knobs } = await load();
  const { createMotion } = await js("gameday/motion.js");
  const { TEAMS, uniform } = await js("render/teams.js");
  const model = skinned.parseModel(bytes("player.bin"));
  const mat = () => new THREE.MeshBasicMaterial();
  const sk = skinned.createSkinned({
    model,
    capacity: 4,
    shadows: false,
    materials: { body: mat(), helmet: mat(), stripe: mat(), mask: mat() },
    numbers: { material: mat(), version: 0, cell: () => [0, 0, 1, 1] },
  });
  const kc = uniform(TEAMS.KC, false);
  const armBone = model.head.bones.map((b) => /^(upperarm|lowerarm|hand|thumb|index|middle|ring|pinky)_/.test(b.name));

  // Precompute welded seam groups on near and far meshes to verify watertightness.
  const weldGroups = (m) => {
    const map = new Map();
    for (let i = 0; i < m.verts; i++) {
      const k = `${Math.round(m.pos[i * 3] * 1e4)},${Math.round(m.pos[i * 3 + 1] * 1e4)},${Math.round(m.pos[i * 3 + 2] * 1e4)}`;
      if (!map.has(k)) map.set(k, []);
      map.get(k).push(i);
    }
    return [...map.values()].filter((g) => g.length > 1);
  };
  const nearSeams = weldGroups(model);
  const farSeams = weldGroups(model.far);

  // Rasterize the posed body core (trunk + pelvis + legs, FrontSide culled)
  // from a behind-the-player perspective camera at QB helmet height and return
  // any enclosed interior background pixels (holes through the mesh).
  function renderBehind(p, pose, uni, checkCrease = false) {
    sk.update([{ p, x: p.x, y: p.y, pose, uni, build: looks.buildOf(p, uni), near: true }], 1);
    const { whole, far } = partsOf(sk, model, p.id);
    const posA = whole.geometry.attributes.position.array;
    const farPosA = far.position;
    const norA = whole.geometry.attributes.normal.array;
    const sjA = whole.geometry.attributes.skinIndex.array;
    const swA = whole.geometry.attributes.skinWeight.array;
    const farSjA = far.skinIndex;
    const farSwA = far.skinWeight;

    // 1. Welded seam peers must never split in position or skin weights (near & far).
    for (const [label, seams, pa, sja, swa] of [
      ["near", nearSeams, posA, sjA, swA],
      ["far", farSeams, farPosA, farSjA, farSwA],
    ]) {
      for (const grp of seams) {
        const i0 = grp[0];
        for (let g = 1; g < grp.length; g++) {
          const j = grp[g];
          const d = Math.hypot(pa[i0 * 3] - pa[j * 3], pa[i0 * 3 + 1] - pa[j * 3 + 1], pa[i0 * 3 + 2] - pa[j * 3 + 2]);
          assert.ok(d < 5e-4, `${p.id} ${label} seam split by ${d.toFixed(4)} yd`);
          for (let k = 0; k < 4; k++) {
            assert.equal(sja[i0 * 4 + k], sja[j * 4 + k], `${p.id} ${label} seam bone mismatch`);
            assert.equal(swa[i0 * 4 + k], swa[j * 4 + k], `${p.id} ${label} seam weight mismatch`);
          }
        }
      }
    }

    // 2. Skin vertices into world space using the real posed skeleton.
    const skinMats = whole.skeleton.bones.map((_, j) => new THREE.Matrix4().fromArray(whole.skeleton.boneMatrices, j * 16));
    const n = model.verts;
    const wx = new Float32Array(n);
    const wy = new Float32Array(n);
    const wz = new Float32Array(n);
    const wnx = new Float32Array(n);
    const wnz = new Float32Array(n);
    const isArmV = new Uint8Array(n);
    let pelvSumZ = 0;
    let pelvCnt = 0;
    for (let i = 0; i < n; i++) {
      const vx = posA[i * 3];
      const vy = posA[i * 3 + 1];
      const vz = posA[i * 3 + 2];
      const nx0 = norA[i * 3] / 127;
      const ny0 = norA[i * 3 + 1] / 127;
      const nz0 = norA[i * 3 + 2] / 127;
      let rx = 0, ry = 0, rz = 0, rnx = 0, rny = 0, rnz = 0;
      let armW = 0;
      for (let k = 0; k < 4; k++) {
        const w = swA[i * 4 + k] / 255;
        if (!w) continue;
        const bi = sjA[i * 4 + k];
        if (armBone[bi]) armW += w;
        const e = skinMats[bi].elements;
        rx += w * (e[0] * vx + e[4] * vy + e[8] * vz + e[12]);
        ry += w * (e[1] * vx + e[5] * vy + e[9] * vz + e[13]);
        rz += w * (e[2] * vx + e[6] * vy + e[10] * vz + e[14]);
        if (checkCrease) {
          rnx += w * (e[0] * nx0 + e[4] * ny0 + e[8] * nz0);
          rny += w * (e[1] * nx0 + e[5] * ny0 + e[9] * nz0);
          rnz += w * (e[2] * nx0 + e[6] * ny0 + e[10] * nz0);
        }
      }
      wx[i] = rx;
      wy[i] = ry;
      wz[i] = rz;
      if (armW > 0.35) isArmV[i] = 1;
      if (checkCrease) {
        const l = Math.hypot(rnx, rny, rnz) || 1;
        wnx[i] = rnx / l;
        wnz[i] = rnz / l;
      }
      if (model.pos[i * 3 + 2] > 0.9 && model.pos[i * 3 + 2] < 1.25) {
        pelvSumZ += rz;
        pelvCnt++;
      }
    }

    const f = pose.face ?? p.facing ?? Math.PI / 2;
    const fx = Math.cos(f);
    const fy = Math.sin(f);
    const cam = new THREE.PerspectiveCamera(42, 1, 0.1, 20);
    cam.up.set(0, 0, 1);
    cam.position.set(p.x - fx * 2.6, p.y - fy * 2.6, 1.55);
    cam.lookAt(p.x, p.y, pelvCnt ? pelvSumZ / pelvCnt : 0.95);
    cam.updateMatrixWorld(true);
    const vp = new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    const W = 128;
    const H = 128;
    const px = new Float32Array(n);
    const py = new Float32Array(n);
    const e = vp.elements;
    for (let i = 0; i < n; i++) {
      const x = wx[i], y = wy[i], z = wz[i];
      const cw = e[3] * x + e[7] * y + e[11] * z + e[15];
      px[i] = (((e[0] * x + e[4] * y + e[8] * z + e[12]) / cw) * 0.5 + 0.5) * W;
      py[i] = (0.5 - ((e[1] * x + e[5] * y + e[9] * z + e[13]) / cw) * 0.5) * H;
    }

    const idx = whole.geometry.index.array;
    const grid = new Uint8Array(W * H);
    // Rasterize the continuous trunk/waistband/pelvis/upper-seat band
    // (bind z in [0.86, 1.50], excluding arms) so legitimate openings between
    // arms/legs or shoulder sockets are excluded while any mesh gap or seam
    // tear across the jersey, belt, waistband, or pants shows up as enclosed
    // background pixels straight through the body.
    for (let t = 0; t < idx.length; t += 3) {
      const a = idx[t], b = idx[t + 1], c = idx[t + 2];
      if (isArmV[a] || isArmV[b] || isArmV[c]) continue;
      const za = model.pos[a * 3 + 2], zb = model.pos[b * 3 + 2], zc = model.pos[c * 3 + 2];
      if ((za < 0.86 && zb < 0.86 && zc < 0.86) || (za > 1.50 && zb > 1.50 && zc > 1.50)) continue;
      const x0 = px[a], y0 = py[a], x1 = px[b], y1 = py[b], x2 = px[c], y2 = py[c];
      if ((x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0) >= 0) continue;
      const minX = Math.max(0, Math.floor(Math.min(x0, x1, x2)));
      const maxX = Math.min(W - 1, Math.ceil(Math.max(x0, x1, x2)));
      const minY = Math.max(0, Math.floor(Math.min(y0, y1, y2)));
      const maxY = Math.min(H - 1, Math.ceil(Math.max(y0, y1, y2)));
      for (let yy = minY; yy <= maxY; yy++) {
        for (let xx = minX; xx <= maxX; xx++) {
          const sx = xx + 0.5;
          const sy = yy + 0.5;
          if ((x1 - x0) * (sy - y0) - (y1 - y0) * (sx - x0) <= 1e-4 && (x2 - x1) * (sy - y1) - (y2 - y1) * (sx - x1) <= 1e-4 && (x0 - x2) * (sy - y2) - (y0 - y2) * (sx - x2) <= 1e-4) {
            grid[yy * W + xx] = 1;
          }
        }
      }
    }

    // Flood-fill exterior background from the border; any remaining empty pixel
    // is an interior hole where background shows straight through the body.
    const ext = new Uint8Array(W * H);
    const q = [];
    for (let x = 0; x < W; x++) {
      if (!grid[x]) { ext[x] = 1; q.push(x); }
      const bot = (H - 1) * W + x;
      if (!grid[bot]) { ext[bot] = 1; q.push(bot); }
    }
    for (let y = 0; y < H; y++) {
      if (!grid[y * W]) { ext[y * W] = 1; q.push(y * W); }
      const rt = y * W + W - 1;
      if (!grid[rt]) { ext[rt] = 1; q.push(rt); }
    }
    for (let h = 0; h < q.length; h++) {
      const u = q[h];
      const ux = u % W;
      const uy = (u - ux) / W;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = ux + dx;
        const ny = uy + dy;
        if (nx < 0 || nx >= W || ny < 0 || ny >= H) continue;
        const v = ny * W + nx;
        if (!grid[v] && !ext[v]) { ext[v] = 1; q.push(v); }
      }
    }
    let holes = 0;
    let bodyPx = 0;
    for (let i = 0; i < W * H; i++) {
      if (grid[i]) bodyPx++;
      else if (!ext[i]) holes++;
    }

    if (checkCrease) {
      // On the posed 3-point center seat (wz 0.65..0.78), verify there is no
      // sharp vertical midline crease or fin sticking behind the glutes.
      let maxCenterSideNor = 0;
      let minCenterNz = 9;
      let centerMinDy = 9;
      let sideMinDy = 9;
      for (let i = 0; i < n; i++) {
        const dx = Math.abs(wx[i] - p.x);
        const dy = wy[i] - p.y;
        const dz = wz[i];
        if (dz < 0.65 || dz > 0.78 || dy > -0.15) continue;
        if (dx < 0.03) {
          maxCenterSideNor = Math.max(maxCenterSideNor, Math.abs(wnx[i]));
          minCenterNz = Math.min(minCenterNz, wnz[i]);
          centerMinDy = Math.min(centerMinDy, dy);
        } else if (dx >= 0.035 && dx <= 0.09) {
          sideMinDy = Math.min(sideMinDy, dy);
        }
      }
      assert.ok(maxCenterSideNor < 0.45, `o_C 3pt seat midline normal folded sideways: |nx|=${maxCenterSideNor.toFixed(2)}`);
      assert.ok(minCenterNz > 0.55, `o_C 3pt seat midline normal dipped down: nz=${minCenterNz.toFixed(2)}`);
      assert.ok(Math.abs(centerMinDy - sideMinDy) < 0.045, `o_C 3pt seat midline diverged from sides: ${centerMinDy.toFixed(3)} vs ${sideMinDy.toFixed(3)}`);
    }

    return { bodyPx, holes };
  }

  // Test every pre-snap stance across shotgun (gunTrips) and under center (iPro).
  for (const formation of ["gunTrips", "iPro"]) {
    const state = engine.createSnap({ seed: 7, knobs: knobs.KNOBS, los: 35, ballX: 160 / 6, dir: 1, down: 1, togo: 10, formation, concept: "stick", kill: "verts", coverage: "cover3" });
    const mot = createMotion();
    const ctx = { state, huddle: false, snap: true, replay: false };
    for (const id of ["o_LT", "o_LG", "o_C", "o_RG", "o_RT", "o_Y", "o_FB", "o_X", "d_LDT", "d_RDT", "d_LE", "d_RE", "d_MLB"]) {
      const p = state.byId[id];
      if (!p) continue;
      const pose = mot.pose(p, ctx, 0);
      const r = renderBehind(p, pose, kc, formation === "gunTrips" && id === "o_C");
      assert.ok(r.bodyPx >= 800, `${formation} ${id} (${pose.kind}) missed camera (${r.bodyPx} px)`);
      assert.equal(r.holes, 0, `${formation} ${id} (${pose.kind}) showed ${r.holes} interior background hole px from behind`);
    }

    // Advance into live pass-pro pocket, pass rush, and running strides.
    engine.command(state, { type: "snap" });
    let tNow = 0;
    for (const targetT of [0.6, 1.1, 1.8]) {
      while (state.t < targetT && state.phase === "live") {
        engine.step(state);
        tNow += engine.DT;
        const liveCtx = { state, huddle: false, snap: false, replay: false };
        for (const id of ["o_LT", "o_LG", "o_C", "o_RG", "o_RT", "o_X", "d_LDT", "d_RDT", "d_MLB"]) {
          const p = state.byId[id];
          if (p) mot.pose(p, liveCtx, tNow);
        }
      }
      const liveCtx = { state, huddle: false, snap: false, replay: false };
      for (const id of ["o_LT", "o_LG", "o_C", "o_RG", "o_RT", "o_X", "d_LDT", "d_RDT", "d_MLB"]) {
        const p = state.byId[id];
        if (!p) continue;
        const pose = mot.pose(p, liveCtx, tNow);
        const r = renderBehind(p, pose, kc);
        assert.ok(r.bodyPx >= 600, `${formation} live@${targetT} ${id} (${pose.kind}) missed camera (${r.bodyPx} px)`);
        assert.equal(r.holes, 0, `${formation} live@${targetT} ${id} (${pose.kind}) showed ${r.holes} interior background hole px from behind`);
      }
    }
  }
});

test("drawn fallback watertightness: rendering every stance and live pose from helmet and broadcast cameras shows zero holes through the body", async () => {
  const { looks, three: THREE, engine, knobs } = await load();
  const [bodies, { createMotion }, { TEAMS, uniform }] = await Promise.all([
    js("gameday/bodies.js"),
    js("gameday/motion.js"),
    js("render/teams.js"),
  ]);
  const mat = () => new THREE.MeshBasicMaterial();
  const bd = bodies.createBodies({
    capacity: 2,
    numbers: false,
    shadows: false,
    materials: { body: mat(), helmet: mat(), stripe: mat(), mask: mat(), skin: mat(), shoe: mat(), cloth: mat(), brace: mat(), hair: mat(), gear: mat(), visor: mat() },
  });
  const pit = uniform(TEAMS.PIT, true);
  const mesh = bd.group.children.find((c) => c.isMesh && !c.isInstancedMesh);
  const idx = mesh.geometry.index.array;
  const posA = mesh.geometry.attributes.position.array;
  const norA = mesh.geometry.attributes.normal.array;
  const L = bodies.BODY_LAYOUT;
  const legPerSide = (L.legRings - 1) * L.segLeg * 2;
  const legTris = 2 * legPerSide;
  const armTris = 2 * (L.armRings - 1) * L.segArm * 2;
  const armEndTri = legTris + armTris;
  const trisPerPlayer = idx.length / 6;
  const vertsPerPlayer = mesh.geometry.attributes.position.count / 2;
  const torsoVertStart = 2 * L.legRings * L.segLeg + 2 * L.armRings * L.segArm;

  function renderDrawn(p, pose, camMode, qb) {
    bd.update([{ p, x: p.x, y: p.y, pose, uni: pit, build: looks.buildOf(p, pit) }], 1);
    let cx = 0, cy = 0, cz = 0, cnt = 0;
    for (let v = torsoVertStart; v < torsoVertStart + 64; v++) {
      cx += posA[v * 3];
      cy += posA[v * 3 + 1];
      cz += posA[v * 3 + 2];
      cnt++;
    }
    cx /= cnt;
    cy /= cnt;
    cz /= cnt;
    const f = pose.face ?? p.facing ?? Math.PI / 2;
    const fx = Math.cos(f);
    const fy = Math.sin(f);
    const cam = new THREE.PerspectiveCamera(camMode === "helmet" ? 28 : 18, 1, 0.1, 80);
    cam.up.set(0, 0, 1);
    if (camMode === "helmet") {
      if (qb && p.side === "O" && Math.hypot(p.x - qb.x, p.y - qb.y) < 7.5 && p.id !== qb.id) cam.position.set(qb.x, qb.y, 1.55);
      else cam.position.set(p.x - fx * 3.0, p.y - fy * 3.0, 1.55);
    } else {
      cam.position.set(p.x - fx * 8.5, p.y - fy * 8.5, 4.8);
    }
    cam.lookAt(cx, cy, cz);
    cam.updateMatrixWorld(true);
    const vp = new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    const W = 256;
    const H = 256;
    const px = new Float32Array(vertsPerPlayer);
    const py = new Float32Array(vertsPerPlayer);
    const e = vp.elements;
    for (let i = 0; i < vertsPerPlayer; i++) {
      const x = posA[i * 3], y = posA[i * 3 + 1], z = posA[i * 3 + 2];
      const cw = e[3] * x + e[7] * y + e[11] * z + e[15];
      px[i] = (((e[0] * x + e[4] * y + e[8] * z + e[12]) / cw) * 0.5 + 0.5) * W;
      py[i] = (0.5 - ((e[1] * x + e[5] * y + e[9] * z + e[13]) / cw) * 0.5) * H;
    }

    // Rasterize the continuous torso + hip/upper-thigh core (FrontSide CCW)
    // excluding arms and lower calves/ankles so legitimate open air between
    // limbs is excluded while any open pipe mouth or seat gap shows through.
    const grid = new Uint8Array(W * H);
    for (let t = 0; t < trisPerPlayer; t++) {
      if (t >= legTris && t < armEndTri) continue;
      if (t < legTris) {
        const ringIdx = Math.floor((t % legPerSide) / (L.segLeg * 2));
        if (ringIdx >= 8) continue;
      }
      const a = idx[t * 3], b = idx[t * 3 + 1], c = idx[t * 3 + 2];
      const x0 = px[a], y0 = py[a], x1 = px[b], y1 = py[b], x2 = px[c], y2 = py[c];
      if ((x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0) >= 0) continue;
      const minX = Math.max(0, Math.floor(Math.min(x0, x1, x2)));
      const maxX = Math.min(W - 1, Math.ceil(Math.max(x0, x1, x2)));
      const minY = Math.max(0, Math.floor(Math.min(y0, y1, y2)));
      const maxY = Math.min(H - 1, Math.ceil(Math.max(y0, y1, y2)));
      for (let yy = minY; yy <= maxY; yy++) {
        for (let xx = minX; xx <= maxX; xx++) {
          const sx = xx + 0.5;
          const sy = yy + 0.5;
          if ((x1 - x0) * (sy - y0) - (y1 - y0) * (sx - x0) <= 1e-4 && (x2 - x1) * (sy - y1) - (y2 - y1) * (sx - x1) <= 1e-4 && (x0 - x2) * (sy - y2) - (y0 - y2) * (sx - x2) <= 1e-4) {
            grid[yy * W + xx] = 1;
          }
        }
      }
    }

    const ext = new Uint8Array(W * H);
    const q = [];
    for (let x = 0; x < W; x++) {
      if (!grid[x]) { ext[x] = 1; q.push(x); }
      const bot = (H - 1) * W + x;
      if (!grid[bot]) { ext[bot] = 1; q.push(bot); }
    }
    for (let y = 0; y < H; y++) {
      if (!grid[y * W]) { ext[y * W] = 1; q.push(y * W); }
      const rt = y * W + W - 1;
      if (!grid[rt]) { ext[rt] = 1; q.push(rt); }
    }
    for (let h = 0; h < q.length; h++) {
      const u = q[h];
      const ux = u % W;
      const uy = (u - ux) / W;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = ux + dx;
        const ny = uy + dy;
        if (nx < 0 || nx >= W || ny < 0 || ny >= H) continue;
        const v = ny * W + nx;
        if (!grid[v] && !ext[v]) { ext[v] = 1; q.push(v); }
      }
    }
    let holes = 0;
    let bodyPx = 0;
    for (let i = 0; i < W * H; i++) {
      if (grid[i]) bodyPx++;
      else if (!ext[i]) holes++;
    }
    return { bodyPx, holes };
  }

  // Verify every cap triangle winds strictly outward with finite unit normals.
  const capSnap = engine.createSnap({ seed: 7, knobs: knobs.KNOBS, los: 35, ballX: 160 / 6, dir: 1, down: 1, togo: 10, formation: "gunTrips", concept: "stick", kill: "verts", coverage: "cover3" });
  const capMot = createMotion();
  const c0 = capSnap.byId.o_C;
  bd.update([{ p: c0, x: c0.x, y: c0.y, pose: capMot.pose(c0, { state: capSnap, huddle: false, snap: true, replay: false }, 0), uni: pit, build: looks.buildOf(c0, pit) }], 1);
  for (const [name, s, e] of [
    ["TORSO bottom cap", armEndTri, armEndTri + L.segTorso * 2],
    ["TORSO top cap", trisPerPlayer - L.segTorso * 2, trisPerPlayer],
    ["LEG top cap", 0, L.segLeg * 2],
    ["LEG bottom cap", legPerSide - L.segLeg * 2, legPerSide],
  ]) {
    let outward = 0;
    let inward = 0;
    for (let t = s; t < e; t++) {
      const a = idx[t * 3], b = idx[t * 3 + 1], c = idx[t * 3 + 2];
      const ux = posA[b * 3] - posA[a * 3], uy = posA[b * 3 + 1] - posA[a * 3 + 1], uz = posA[b * 3 + 2] - posA[a * 3 + 2];
      const vx = posA[c * 3] - posA[a * 3], vy = posA[c * 3 + 1] - posA[a * 3 + 1], vz = posA[c * 3 + 2] - posA[a * 3 + 2];
      const fnx = uy * vz - uz * vy, fny = uz * vx - ux * vz, fnz = ux * vy - uy * vx;
      if (Math.hypot(fnx, fny, fnz) < 1e-8) continue;
      const vnx = norA[a * 3] + norA[b * 3] + norA[c * 3];
      const vny = norA[a * 3 + 1] + norA[b * 3 + 1] + norA[c * 3 + 1];
      const vnz = norA[a * 3 + 2] + norA[b * 3 + 2] + norA[c * 3 + 2];
      if (fnx * vnx + fny * vny + fnz * vnz > 0) outward++;
      else inward++;
    }
    assert.ok(outward > 0 && inward === 0, `${name}: outward=${outward}, inward=${inward}`);
  }
  for (let i = 0; i < vertsPerPlayer; i++) {
    const l = Math.hypot(norA[i * 3], norA[i * 3 + 1], norA[i * 3 + 2]);
    assert.ok(Number.isFinite(l) && l > 0.95 && l < 1.05, `drawn body vertex ${i} invalid normal length ${l}`);
  }

  // Test every pre-snap stance and live pose from both helmet and broadcast cameras.
  for (const formation of ["gunTrips", "iPro"]) {
    const state = engine.createSnap({ seed: 7, knobs: knobs.KNOBS, los: 35, ballX: 160 / 6, dir: 1, down: 1, togo: 10, formation, concept: "stick", kill: "verts", coverage: "cover3" });
    const mot = createMotion();
    const ctx = { state, huddle: false, snap: true, replay: false };
    for (const id of ["o_LT", "o_LG", "o_C", "o_RG", "o_RT", "o_Y", "o_FB", "o_X", "d_LDT", "d_RDT", "d_LE", "d_RE", "d_MLB"]) {
      const p = state.byId[id];
      if (!p) continue;
      const pose = mot.pose(p, ctx, 0);
      for (const camMode of ["helmet", "broadcast"]) {
        const r = renderDrawn(p, pose, camMode, state.qb);
        assert.ok(r.bodyPx >= 400, `drawn ${formation} ${id} (${pose.kind}) ${camMode} missed camera (${r.bodyPx} px)`);
        assert.equal(r.holes, 0, `drawn ${formation} ${id} (${pose.kind}) ${camMode} showed ${r.holes} interior background hole px`);
      }
    }

    engine.command(state, { type: "snap" });
    let tNow = 0;
    for (const targetT of [0.6, 1.1, 1.8]) {
      while (state.t < targetT && state.phase === "live") {
        engine.step(state);
        tNow += engine.DT;
        const liveCtx = { state, huddle: false, snap: false, replay: false };
        for (const id of ["o_LT", "o_LG", "o_C", "o_RG", "o_RT", "o_X", "d_LDT", "d_RDT", "d_MLB"]) {
          const p = state.byId[id];
          if (p) mot.pose(p, liveCtx, tNow);
        }
      }
      const liveCtx = { state, huddle: false, snap: false, replay: false };
      for (const id of ["o_LT", "o_LG", "o_C", "o_RG", "o_RT", "o_X", "d_LDT", "d_RDT", "d_MLB"]) {
        const p = state.byId[id];
        if (!p) continue;
        const pose = mot.pose(p, liveCtx, tNow);
        for (const camMode of ["helmet", "broadcast"]) {
          const r = renderDrawn(p, pose, camMode, state.qb);
          assert.ok(r.bodyPx >= 400, `drawn ${formation} live@${targetT} ${id} (${pose.kind}) ${camMode} missed camera (${r.bodyPx} px)`);
          assert.equal(r.holes, 0, `drawn ${formation} live@${targetT} ${id} (${pose.kind}) ${camMode} showed ${r.holes} interior background hole px`);
        }
      }
    }
  }
});

test("one- and two-digit numbers stay whole on every build through the drop, the throw and the catch", async () => {
  const { looks, rig, skinned, three: THREE, engine, knobs } = await load();
  const [{ paintNumber }, motion, captured] = await Promise.all([js("gameday/field-paint.js"), js("gameday/motion.js"), js("gameday/captured.js")]);
  // How far the ink of any number reaches in its cell, outline and all.
  let half = 0;
  let tall = 0;
  let at = [0, 0];
  const ctx = {
    save() {}, restore() {}, scale() {}, beginPath() {}, closePath() {}, fill() {},
    translate(x, y) { at = [x, y]; },
    moveTo(x, y) { this.lineTo(x, y); },
    lineTo(x, y) {
      half = Math.max(half, Math.abs(at[0] + x - 0.5));
      tall = Math.max(tall, Math.abs(at[1] - y - 0.5));
    },
  };
  for (let n = 0; n < 100; n++) paintNumber(ctx, n, 0, 0, 1, "#ffffff", "#000000", 0.085, false);
  assert.ok(half < 0.45 && tall < 0.42, `a number reaches ${half.toFixed(2)} by ${tall.toFixed(2)} of its cell`);

  const model = skinned.parseModel(bytes("player.bin"));
  const lib = captured.parseClips(bytes("mocap.bin"));
  const mat = () => new THREE.MeshBasicMaterial();
  const sk = skinned.createSkinned({ model, capacity: 2, shadows: false, materials: { body: mat(), helmet: mat(), stripe: mat(), mask: mat() }, numbers: { material: mat(), version: 0, cell: () => [0, 0, 1, 1] } });
  const uni = { jersey: "#00338d", pants: "#f4f4f2", socks: "#00338d", helmet: "#f4f4f2", mask: "#002a5e", stripe: "#c60c30", trim: "#c60c30" };
  const setup = { seed: 7, knobs: knobs.KNOBS, los: 35, ballX: 160 / 6, dir: 1, down: 1, togo: 10, formation: "gunEmpty", concept: "spacing", kill: "stick", coverage: "cover3" };
  const names = model.head.bones.map((b) => b.name);
  const chest = names.indexOf("spine_03") * 16;
  const isArm = names.map((n) => /arm|hand/.test(n));
  const { PRINT } = skinned;
  const inside = (P, a, b, c, y, z) => {
    const [ay, az, by, bz, cy, cz] = [P[a * 3 + 1], P[a * 3 + 2], P[b * 3 + 1], P[b * 3 + 2], P[c * 3 + 1], P[c * 3 + 2]];
    const den = (bz - cz) * (ay - cy) + (cy - by) * (az - cz);
    if (Math.abs(den) < 1e-12) return null;
    const u = ((bz - cz) * (y - cy) + (cy - by) * (z - cz)) / den;
    const v = ((cz - az) * (y - cy) + (ay - cy) * (z - cz)) / den;
    return u >= 0 && v >= 0 && u + v <= 1 ? [u, v, 1 - u - v] : null;
  };
  const mix = (P, t, w, k) => w[0] * P[t[0] * 3 + k] + w[1] * P[t[1] * 3 + k] + w[2] * P[t[2] * 3 + k];
  // The triangles of a body that carry each number, and the points of the
  // number's box on them.
  const printed = (m, A, side, mid) => {
    const size = A.aPrint[2];
    const tris = [];
    for (let i = 0; i < m.index.length; i += 3) {
      const t = [m.index[i], m.index[i + 1], m.index[i + 2]];
      if (t.some((v) => Math.abs(A.position[v * 3 + 2] - mid) > size || Math.abs(A.position[v * 3 + 1]) > size)) continue;
      tris.push(t);
    }
    const out = [];
    for (let i = -3; i <= 3; i++)
      for (let j = -2; j <= 2; j++) {
        const y = (i / 3) * half * size;
        const z = mid + (j / 2) * tall * size;
        let hit = null;
        for (const t of tris) {
          const w = inside(A.position, t[0], t[1], t[2], y, z);
          if (!w) continue;
          const x = mix(A.position, t, w, 0);
          const mask = (w[0] * A.aSurf[t[0] * 4 + 3] + w[1] * A.aSurf[t[1] * 4 + 3] + w[2] * A.aSurf[t[2] * 4 + 3]) / 255;
          if (x >= PRINT.split !== side > 0 || mask < 0.8) continue;
          if (!hit || x * side > hit.x * side) hit = { t, w, x };
        }
        out.push(hit);
      }
    return out;
  };
  const attrs = (P) => Object.fromEntries(Object.entries(P.whole.geometry.attributes).map(([k, v]) => [k, v.array]));
  const buildFor = (p, group) => ({ ...looks.buildOf(p), ...looks.BUILD_GROUPS[group], group });

  // Every build has room for the whole number, front and back, near and far.
  const first = engine.createSnap(setup);
  const builds = Object.keys(looks.BUILD_GROUPS).map((group) => buildFor(first.qb, group));
  // (And the slimmest and shortest men drawn for each position.)
  for (const pos of ["OL", "DL", "LB", "TE", "FB", "RB", "WR", "CB", "S"]) {
    const drawn = Array.from({ length: 40 }, (_, i) => looks.buildOf({ id: `fit_${pos}_${i}`, pos }));
    builds.push(drawn.reduce((a, b) => (b.w < a.w ? b : a)), drawn.reduce((a, b) => (b.h < a.h ? b : a)));
  }
  for (const build of builds) {
    const p = first.qb;
    const group = build.group;
    sk.update([{ p, pose: rig.basePose(), uni, near: true, build }], 1);
    const P = partsOf(sk, model, p.id);
    for (const [m, A, which] of [[model, attrs(P), "near"], [model.far, P.far, "far"]])
      for (const [side, mid] of [[1, PRINT.front], [-1, PRINT.back]]) {
        const lost = printed(m, A, side, mid).filter((h) => !h).length;
        assert.equal(lost, 0, `${group} ${which} ${side > 0 ? "front" : "back"}: ${lost} points of the number are off the jersey`);
      }
  }

  // And no arm comes across the number on his back.
  const covered = (id) => {
    const P = partsOf(sk, model, id);
    const m = model.far;
    const A = P.far;
    const M = P.matrices;
    const k2 = M[chest] ** 2 + M[chest + 1] ** 2 + M[chest + 2] ** 2;
    const W = new Float32Array(m.verts * 3);
    const arm = new Float32Array(m.verts);
    for (let v = 0; v < m.verts; v++) {
      const [x, y, z] = [A.position[v * 3], A.position[v * 3 + 1], A.position[v * 3 + 2]];
      const q = [0, 0, 0];
      for (let j = 0; j < 4; j++) {
        const w = A.skinWeight[v * 4 + j] / 255;
        if (!w) continue;
        const b = A.skinIndex[v * 4 + j];
        if (isArm[b]) arm[v] += w;
        const o = b * 16;
        for (let c = 0; c < 3; c++) q[c] += (M[o + c] * x + M[o + 4 + c] * y + M[o + 8 + c] * z + M[o + 12 + c]) * w;
      }
      for (let c = 0; c < 3; c++) W[v * 3 + c] = (M[chest + c * 4] * (q[0] - M[chest + 12]) + M[chest + c * 4 + 1] * (q[1] - M[chest + 13]) + M[chest + c * 4 + 2] * (q[2] - M[chest + 14])) / k2;
    }
    const arms = [];
    for (let i = 0; i < m.index.length; i += 3) {
      const t = [m.index[i], m.index[i + 1], m.index[i + 2]];
      if (arm[t[0]] + arm[t[1]] + arm[t[2]] >= 1.5) arms.push(t);
    }
    const pts = printed(m, A, -1, PRINT.back);
    let n = 0;
    for (const h of pts) {
      const [x, y, z] = [0, 1, 2].map((c) => mix(W, h.t, h.w, c));
      if (arms.some((t) => { const w = inside(W, t[0], t[1], t[2], y, z); return w && mix(W, t, w, 0) < x - 0.005; })) n++;
    }
    return n / pts.length;
  };
  for (const group of ["QB", "WR_SLOT", "TE", "FB_JUMBO"]) {
    const state = engine.createSnap(setup);
    const mo = motion.createMotion();
    const ca = captured.createCaptured(lib);
    const target = state.byId[state.reads[0].id];
    const seen = { drop: 0, throw: 0, catch: 0 };
    let now = 0;
    let thrown = false;
    const tick = (snap, look) => {
      const c = { state, snap, playDt: 1 / 60 };
      for (const p of [state.qb, target]) {
        const it = { p, pose: mo.pose(p, c, now), x: p.x, y: p.y, uni, near: true, build: buildFor(p, group) };
        it.J = ca.joints(it, c, now, 1);
        if (!look) continue;
        const b = state.ball;
        let what = null;
        if (p === state.qb && state.phase === "live") what = "drop";
        else if (p === state.qb && state.phase === "air" && state.t - b.releaseT < 0.5) what = "throw";
        else if (p === target && ((state.phase === "air" && b.T - (state.t - b.releaseT) < 0.4) || (state.phase === "yac" && state.carrier === p.id))) what = "catch";
        if (!what) continue;
        sk.update([it], 1);
        const hid = covered(p.id);
        assert.ok(hid <= 0.05, `${group}: an arm covers ${(hid * 100).toFixed(0)}% of his back number in the ${what} at ${state.t.toFixed(2)} s`);
        seen[what]++;
      }
      now += 1 / 60;
    };
    for (let i = 0; i < 10; i++) tick(i === 0, false);
    engine.command(state, { type: "snap" });
    for (let i = 0; i < 400 && state.phase !== "dead"; i++) {
      if (!thrown && state.phase === "live" && state.t >= 1.85) thrown = engine.command(state, { type: "throw", id: target.id, throwType: engine.autoThrowType(state, target) }) || state.t > 2.5;
      engine.step(state);
      tick(false, i % 8 === 0);
      if (state.phase === "yac" && state.t - state.yacStart > 0.4) break;
    }
    assert.ok(seen.drop && seen.throw && seen.catch, `${group}: saw ${JSON.stringify(seen)}`);
  }
});
