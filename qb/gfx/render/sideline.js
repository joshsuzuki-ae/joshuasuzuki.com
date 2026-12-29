// What stands around the field: goal posts, pylons, benches, equipment,
// the chains, and the coaches, reserve players and photographers. The
// people are the stand-in body posed once and frozen into static meshes.
import { THREE, FIELD_WIDTH, CENTER_X, BAKED_SHADOW, createBuilder, dice, lin } from "./shared.js";
import { createSkinned } from "../../js/gameday/skinned.js";
import { sidelinePeople, BENCHES, chainSpots } from "../../js/gameday/sideline.js";
import { basePose, buildOf } from "../../js/gameday/rig.js";
import { dressOf } from "../../js/gameday/looks.js";

function post(B, end) {
  const y = end > 0 ? 110 : -10, top = 3.33, half = 3.08;
  B.use("#ffc81e", { rough: 0.35, grain: 0, glow: 0.03 });
  const back = y + end * 2.2;
  B.bar([CENTER_X, back, 0], [CENTER_X, back, 2.2], 0.11, 12);
  let prev = [CENTER_X, back, 2.2];
  for (let i = 1; i <= 8; i++) {
    const a = (i / 8) * (Math.PI / 2);
    const p = [CENTER_X, back - end * 2.2 * (1 - Math.cos(a)), 2.2 + (top - 2.2) * Math.sin(a)];
    B.bar(prev, p, 0.11, 12);
    prev = p;
  }
  B.bar([CENTER_X - half, y, top], [CENTER_X + half, y, top], 0.075, 10);
  for (const s of [-1, 1]) {
    B.bar([CENTER_X + s * half, y, top - 0.05], [CENTER_X + s * half, y, top + 11.5], 0.085, 10);
    B.use("#e8451c", { grain: 0 });
    B.box(CENTER_X + s * half + 0.4, y + 0.15, top + 11.3, top + 11.42, 0.9, 0.02, 0.35);
    B.use("#ffc81e", { rough: 0.35, grain: 0, glow: 0.03 });
  }
}

function props(theme, snap, rnd) {
  const B = createBuilder();
  for (const end of [1, -1]) {
    post(B, end);
    B.use(theme.home.primary, { rough: 0.5, grain: 0.1 });
    const y = end > 0 ? 112.2 : -12.2;
    B.bar([CENTER_X, y, 0], [CENTER_X, y, 2], 0.4, 16);
    B.use(theme.home.secondary, { rough: 0.5, grain: 0 });
    B.bar([CENTER_X, y, 1.55], [CENTER_X, y, 1.75], 0.41, 16);
  }
  B.use("#f0561a", { rough: 0.5, grain: 0 });
  for (const x of [-0.06, FIELD_WIDTH + 0.06]) for (const y of [-10.06, 0, 100, 110.06]) B.box(x, y, 0, 0.5, 0.12, 0.12);
  const grey = [0.25, 0.26, 0.28];
  for (const side of [-1, 1]) {
    const t = side < 0 ? theme.home : theme.away;
    const X = (o) => (side < 0 ? -o : FIELD_WIDTH + o);
    for (const b of BENCHES) {
      B.use(t.primary, { rough: 0.45, grain: 0.1 });
      B.box(X(b.off), b.y, 0.42, 0.5, 0.55, b.long);
      B.box(X(b.off + 0.32), b.y, 0.6, 1.05, 0.08, b.long);
      B.use(grey, { rough: 0.4, grain: 0 });
      for (let k = -1; k <= 1; k++) { B.box(X(b.off), b.y + k * 3.2, 0, 0.42, 0.45, 0.08); B.box(X(b.off + 0.32), b.y + k * 3.2, 0, 0.7, 0.08, 0.08); }
    }
    // Tables with coolers and bottles in the gaps between benches.
    for (const y of [32.5, 44, 56, 67.5]) {
      B.use("#c9c9c6", { rough: 0.5, grain: 0 }); B.box(X(9.4), y, 0.8, 0.86, 0.9, 2.4);
      B.use(grey); for (const k of [-1, 1]) B.box(X(9.4), y + k * 1.05, 0, 0.8, 0.8, 0.06);
      for (const k of [-0.7, 0]) {
        B.use("#d9621c", { rough: 0.4, grain: 0 }); B.bar([X(9.5), y + k, 0.86], [X(9.5), y + k, 1.4], 0.25, 12, 0.28);
        B.use("#e0e0dc", { rough: 0.4, grain: 0 }); B.bar([X(9.5), y + k, 1.4], [X(9.5), y + k, 1.47], 0.3, 12);
      }
      B.use("#3a6ea5", { rough: 0.4, grain: 0 });
      for (let k = 0; k < 6; k++) B.box(X(9.25 + (k % 2) * 0.3), y + 0.5 + Math.floor(k / 2) * 0.25, 0.86, 1.08, 0.22, 0.2);
    }
    // Equipment trunks and a medical tent behind the benches.
    for (let k = 0; k < 6; k++) {
      const y = 28 + k * 5.5 + rnd() * 2, h = 0.7 + rnd() * 0.5;
      B.use(k % 3 ? t.primary : "#2a2c30", { rough: 0.5, grain: 0.2 }); B.box(X(11.6), y, 0, h, 0.9, 1.3 + rnd() * 0.8);
      B.use(grey, { rough: 0.4 }); B.box(X(11.6), y, h, h + 0.04, 0.92, 1.2);
    }
    B.use("#1d2c48", { rough: 0.8, grain: 0.2 });
    B.box(X(10.8), 74, 0, 2.6, 2.8, 3.2, 0, 0.6);
    B.box(X(10.8), 74, 2.6, 2.75, 3.0, 3.4);
    // Field-level cameras on tripods and carts beyond the team area.
    for (const y of [12, 22, 82, 92]) {
      B.use([0.04, 0.04, 0.045], { rough: 0.4, grain: 0 });
      B.box(X(8), y, 1.45, 1.8, 0.7, 0.3);
      B.bar([X(7.7), y, 1.62], [X(7.2), y, 1.62], 0.09, 8, 0.12);
      for (let k = 0; k < 3; k++) B.bar([X(8), y, 1.45], [X(8) + Math.cos(k * 2.1) * 0.5, y + Math.sin(k * 2.1) * 0.5, 0], 0.025, 4);
    }
    B.use("#d8d8d4", { rough: 0.5, grain: 0 }); B.box(X(11), 20, 0.3, 0.9, 1.3, 2.6); B.box(X(11), 20, 2.0, 2.08, 1.3, 1.8);
    B.use([0.03, 0.03, 0.03]); B.box(X(11), 20.1, 0.9, 1.1, 1.1, 0.6);
    for (const [a, c] of [[-0.6, -0.8], [0.6, -0.8], [-0.6, 0.8], [0.6, 0.8]]) { B.bar([X(11 + a), 20 + c, 0.9], [X(11 + a), 20 + c, 2.0], 0.03, 4); B.bar([X(11 + a * 0.9), 20 + c * 1.1, 0.25], [X(11 + a * 1.2), 20 + c * 1.1, 0.25], 0.25, 10); }
  }
  // Chain gang sticks.
  const c = chainSpots(snap);
  for (const [x, y] of [[c.x, c.back], [c.x, c.front], [c.boxX, c.box]]) {
    B.use([0.05, 0.05, 0.05], { rough: 0.4 }); B.bar([x, y, 0], [x, y, 2.2], 0.025, 6);
    B.use(x === c.boxX ? [0.03, 0.03, 0.03] : "#ff6a13", { rough: 0.4, grain: 0 }); B.box(x, y, 2.1, 2.45, 0.06, 0.35);
    if (x === c.boxX) { B.use([1, 0.45, 0.05], { glow: 0.3, grain: 0 }); B.box(x - 0.035, y, 2.18, 2.37, 0.01, 0.06); }
  }
  return B.geometry();
}

const POSES = {
  easy: {},
  hips: { hands: [[0.05, -0.2, 1.06], [0.05, 0.2, 1.06]] },
  crossed: { hands: [[0.21, 0.07, 1.27], [0.21, -0.07, 1.22]] },
  camera: { pelvisZ: 0.6, pitch: 0.15, feet: [[0.3, -0.15, 0.085], [-0.34, 0.13, 0.1]], hands: [[0.25, -0.06, 1.12], [0.4, 0.05, 1.1]] },
};

function cast(theme, snap, rnd) {
  const list = sidelinePeople(theme, snap).map((it) => ({ ...it, staff: it.role === "coach" || it.role === "chains", cap: it.head === "cap" ? (it.uni.cap === it.uni.jersey ? "#23252a" : it.uni.cap) : null }));
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  let n = 0;
  const add = (x, y, uni, pose, staff, extra = {}) => {
    const p = { id: `gfx${n++}`, side: "O", pos: staff ? "QB" : pick(["WR", "LB", "CB", "TE", "RB", "DL"]), x, y, vx: 0, vy: 0, facing: Math.atan2((snap.los - y) * 0.5, CENTER_X - x), num: 0, down: 0 };
    p.facing += (rnd() - 0.5) * 0.4;
    const b = { ...buildOf(p, uni) };
    list.push({ p, uni, build: b, pose: { ...basePose(), ...POSES[pose] }, staff, head: staff || rnd() < 0.4 ? "bare" : undefined, cap: extra.cap || null });
  };
  const homeU = theme.road ? theme.defense : theme.offense, awayU = theme.road ? theme.offense : theme.defense;
  for (const side of [-1, 1]) {
    const U = side < 0 ? homeU : awayU, T = side < 0 ? theme.home : theme.away;
    const X = (o) => (side < 0 ? -o : FIELD_WIDTH + o);
    for (let k = 0; k < 6; k++) {
      const y = 28 + rnd() * 44, o = 4.6 + rnd() * 3;
      if (list.some((it) => Math.hypot(it.p.x - X(o), it.p.y - y) < 1)) continue;
      if (k % 4 === 3) add(X(o), y, { jersey: pick(["#2b2e34", "#7c7f84", T.primary]), pants: "#26282c", socks: "#26282c" }, pick(["easy", "crossed"]), true, { cap: rnd() < 0.6 && "#23252a" });
      else add(X(o), y, U, pick(["easy", "hips", "crossed", "easy"]), false);
    }
    for (const y of [12, 92]) add(X(8.6), y, { jersey: "#33363c", pants: "#6d6552", socks: "#6d6552" }, "easy", true);
  }
  // Photographers kneeling behind the end lines and outside the team areas.
  const vests = ["#c8b23a", "#3c6e47", "#b8452d", "#55585f", "#2f4c7a"];
  const shooter = (x, y) => { add(x, y, { jersey: pick(vests), pants: "#2a2b2f", socks: "#2a2b2f" }, rnd() < 0.75 ? "camera" : "easy", true, { cap: rnd() < 0.5 && "#2a2b2f" }); list[list.length - 1].p.facing = Math.atan2(snap.los + 5 - y, snap.ballX - x); };
  for (let k = 0; k < 10; k++) { const x = 6 + k * 4.4 + rnd() * 1.5; if (Math.abs(x - CENTER_X) > 3) shooter(x, 113 + rnd() * 2.5); }
  for (let k = 0; k < 6; k++) shooter(-4 - rnd() * 3, k < 3 ? 8 + k * 6 : 74 + k * 6);
  for (let k = 0; k < 4; k++) shooter(FIELD_WIDTH + 5 + rnd() * 2, 80 + k * 6 + rnd() * 2);
  return list;
}

// Bakes posed skinned bodies into static geometry, without numbers.
function freeze(model, people) {
  const m = () => new THREE.MeshStandardMaterial();
  const helmet = m(), stripe = m();
  const BATCH = 16;
  const sk = createSkinned({ model, capacity: BATCH, shadows: false, materials: { body: m(), helmet, stripe, mask: m() }, numbers: { material: m(), version: 0, cell: () => [0, 0, 0, 0] } });
  const far = sk.group.children.find((o) => o.name === "far bodies");
  let shellSrc, stripeSrc;
  sk.group.traverse((o) => {
    if (o.isInstancedMesh && o.material === helmet) shellSrc ||= o;
    if (o.isInstancedMesh && o.material === stripe) stripeSrc ||= o;
  });
  const F = model.far, V = F.verts;
  const A = far.geometry.attributes;
  const out = { pos: [], nor: [], col: [], idx: [] }, hats = [];
  const mat = new THREE.Matrix4(), v = new THREE.Vector3();
  const caps = createBuilder();
  for (let i = 0; i < people.length; i += BATCH) {
    const batch = people.slice(i, i + BATCH).map((it) => {
      const uni = { trim: it.uni.jersey, helmet: it.uni.jersey, stripe: it.uni.jersey, mask: it.uni.jersey, ...it.uni };
      if (!it.staff) return { ...it, uni };
      const d = dressOf(it.p, uni);
      const dress = { ...d, gloveL: null, gloveR: null, tapeL: null, tapeR: null, sleeveL: "none", sleeveR: "none", twoToneSock: false, spat: false, cleat: "#1a1b1e" };
      return { ...it, uni, build: { ...it.build, pad: 0, w: Math.min(it.build.w, 1.0), thigh: 1 }, skin: dress.skin };
    });
    const info = sk.update(batch, 1);
    const bm = far.skeleton.boneMatrices;
    batch.forEach((it, j) => {
      const slot = sk.placeOf(it.p.id).n;
      shellSrc.getMatrixAt(j, mat);
      const start = out.pos.length / 3;
      const I = A.skinIndex.array, W = A.skinWeight.array, P = A.position.array, C = A.color.array, N = A.normal;
      const pantsC = lin(it.uni.pants), shirtC = lin(it.uni.jersey), skinC = it.skin ? lin(it.skin) : null;
      const capC = it.cap ? lin(it.cap) : [0.02, 0.015, 0.012];
      for (let q = 0; q < V; q++) {
        const o = slot * V + q;
        let x = 0, y = 0, z = 0, nx = 0, ny = 0, nz = 0;
        const px = P[o * 3], py = P[o * 3 + 1], pz = P[o * 3 + 2], ax = N.getX(o), ay = N.getY(o), az = N.getZ(o);
        for (let k = 0; k < 4; k++) {
          const w = W[o * 4 + k] / 255;
          if (!w) continue;
          const e = I[o * 4 + k] * 16;
          x += w * (bm[e] * px + bm[e + 4] * py + bm[e + 8] * pz + bm[e + 12]);
          y += w * (bm[e + 1] * px + bm[e + 5] * py + bm[e + 9] * pz + bm[e + 13]);
          z += w * (bm[e + 2] * px + bm[e + 6] * py + bm[e + 10] * pz + bm[e + 14]);
          nx += w * (bm[e] * ax + bm[e + 4] * ay + bm[e + 8] * az);
          ny += w * (bm[e + 1] * ax + bm[e + 5] * ay + bm[e + 9] * az);
          nz += w * (bm[e + 2] * ax + bm[e + 6] * ay + bm[e + 10] * az);
        }
        v.set(nx, ny, nz).normalize();
        out.pos.push(x, y, z); out.nor.push(v.x, v.y, v.z);
        let c = [C[o * 3], C[o * 3 + 1], C[o * 3 + 2]];
        const zone = F.zone[q], bx = F.pos[q * 3], bz = F.pos[q * 3 + 2], sh = (F.shade[q] / 255) * (0.7 + 0.3 * Math.min(1, z / 0.8));
        if (it.staff) {
          if (zone <= 2 || zone === 8 || zone === 9) c = (zone === 2 || zone === 9 ? shirtC : pantsC).map((a) => a * sh);
          else if (zone === 3 || zone === 5 || zone === 7) c = skinC.map((a) => a * sh);
          else if (zone === 4) c = [0.02, 0.02, 0.02];
        } else { c = c.map((a) => a * (0.7 + 0.3 * Math.min(1, z / 0.8))); }
        if (it.head && zone === 3 && Math.abs(F.pos[q * 3 + 1]) < 0.15 && bz > 1.7 && bz > 1.855 - Math.max(0, 0.08 - bx) * 1.0) c = capC;
        out.col.push(c[0], c[1], c[2]);
      }
      for (let k = 0; k < F.index.length; k++) out.idx.push(start + F.index[k]);
      if (!it.head) hats.push({ m: mat.clone(), c: it.uni.helmet, s: it.uni.stripe });
      // A lens for anyone holding a camera.
      if (POSES.camera.hands === it.pose.hands) {
        const f = it.p.facing, me = info.get(it.p.id), h = me.hands[1];
        caps.use([0.03, 0.03, 0.03], { rough: 0.4, grain: 0 });
        caps.bar(h, [h[0] + Math.cos(f) * 0.35, h[1] + Math.sin(f) * 0.35, h[2] + 0.08], 0.07, 8);
      }
    });
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(out.pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(out.nor, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(out.col, 3));
  g.setIndex(out.idx);
  g.computeBoundingSphere();
  return { g, hats, caps: caps.geometry(), shell: shellSrc.geometry, stripe: stripeSrc.geometry };
}

export function createSideline({ light, theme, snap, model, material }) {
  const rnd = dice(41);
  const group = new THREE.Group();
  const add = (mesh) => { mesh.layers.enable(BAKED_SHADOW); mesh.receiveShadow = true; group.add(mesh); return mesh; };
  add(new THREE.Mesh(props(theme, snap, rnd), material));
  if (model) {
    const cloth = light.std({ vertexColors: true, roughness: 0.85 }, { tag: "people" });
    const gloss = light.std({ roughness: 0.3, side: THREE.DoubleSide }, { tag: "people" });
    const all = cast(theme, snap, rnd);
    // In groups, so only those in view are drawn.
    const groups = [];
    for (const p of all) (groups[Math.floor((p.p.x + 20) / 25) * 10 + Math.floor((p.p.y + 20) / 25)] ||= []).push(p);
    groups.splice(0, groups.length, ...groups.filter(Boolean));
    for (const list of groups) {
      if (!list.length) continue;
      const { g, hats, caps, shell, stripe } = freeze(model, list);
      add(new THREE.Mesh(g, cloth));
      if (caps.attributes.position.count) add(new THREE.Mesh(caps, material));
      for (const [geo, key] of [[shell, "c"], [stripe, "s"]]) {
        if (!hats.length) break;
        const im = new THREE.InstancedMesh(geo, gloss, hats.length);
        hats.forEach((h, i) => { im.setMatrixAt(i, h.m); im.setColorAt(i, new THREE.Color(h[key])); });
        im.computeBoundingSphere();
        add(im);
      }
    }
  }
  return { group };
}
