// Packs a rigged character (glTF with a .bin beside it) into the compact
// file the game's players are drawn from (qb/js/gameday/assets/player.bin):
//
//   node scripts/qb-mocap/pack-model.mjs <character.gltf> <out .bin>
//
// The character is Quaternius's CC0 "Universal Base Characters" superhero
// male (see fetch-sources.sh). The packer puts him in the game's space and
// size (x forward, y to his left, z up, yards, legs as long as the rig's),
// marks each vertex with the part of the uniform it wears (his belt and the
// cuffs of his sleeves among them), pushes the jersey out over the shoulders
// and chest where pads would be, and makes the far copy: the same man in
// about a fifth of the triangles. The result is our own format, not a model
// file other tools open.
import fs from "node:fs";
import path from "node:path";
import { simplify } from "./simplify.mjs";

const [src, out] = process.argv.slice(2);
if (!src || !out) {
  console.error("usage: pack-model.mjs <character.gltf> <out.bin>");
  process.exit(1);
}
const g = JSON.parse(fs.readFileSync(src, "utf8"));
const bin = fs.readFileSync(path.join(path.dirname(src), g.buffers[0].uri));

const TYPES = { 5120: [Int8Array, 1], 5121: [Uint8Array, 1], 5122: [Int16Array, 2], 5123: [Uint16Array, 2], 5125: [Uint32Array, 4], 5126: [Float32Array, 4] };
const WIDTH = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
function read(index) {
  const a = g.accessors[index];
  const v = g.bufferViews[a.bufferView];
  const [T, size] = TYPES[a.componentType];
  const w = WIDTH[a.type];
  const stride = v.byteStride || size * w;
  const outArr = new Float64Array(a.count * w);
  const base = (v.byteOffset || 0) + (a.byteOffset || 0);
  const dv = new DataView(bin.buffer, bin.byteOffset);
  const get = { 5120: "getInt8", 5121: "getUint8", 5122: "getInt16", 5123: "getUint16", 5125: "getUint32", 5126: "getFloat32" }[a.componentType];
  const norm = a.normalized ? { 5121: 255, 5123: 65535, 5120: 127, 5122: 32767 }[a.componentType] : 1;
  for (let i = 0; i < a.count; i++) for (let k = 0; k < w; k++) outArr[i * w + k] = dv[get](base + i * stride + k * size, true) / norm;
  void T;
  return { data: outArr, count: a.count, width: w };
}

// 4x4 matrices, column-major as glTF writes them.
const ident = () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
function mmul(a, b) {
  const o = new Array(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
  return o;
}
function trs(n) {
  if (n.matrix) return n.matrix.slice();
  const [x, y, z, w] = n.rotation || [0, 0, 0, 1];
  const [sx, sy, sz] = n.scale || [1, 1, 1];
  const [tx, ty, tz] = n.translation || [0, 0, 0];
  return [
    (1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0,
    2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
    2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0,
    tx, ty, tz, 1,
  ];
}
const point = (m, p) => [m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12], m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13], m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14]];
const vec = (m, p) => [m[0] * p[0] + m[4] * p[1] + m[8] * p[2], m[1] * p[0] + m[5] * p[1] + m[9] * p[2], m[2] * p[0] + m[6] * p[1] + m[10] * p[2]];

const parent = {};
g.nodes.forEach((n, i) => (n.children || []).forEach((c) => (parent[c] = i)));
const world = [];
const worldOf = (i) => world[i] || (world[i] = parent[i] === undefined ? trs(g.nodes[i]) : mmul(worldOf(parent[i]), trs(g.nodes[i])));

const skin = g.skins[0];
const ibm = read(skin.inverseBindMatrices).data;
const joints = skin.joints;
const jointWorld = joints.map((j) => worldOf(j));
const skinMat = joints.map((_, k) => mmul(jointWorld[k], Array.from(ibm.subarray(k * 16, k * 16 + 16))));
const names = joints.map((j) => g.nodes[j].name);
const J = (name) => names.indexOf(name);
const head = (name) => jointWorld[J(name)].slice(12, 15);

// The game's space from glTF's (y up): x forward, y to his left, z up. Which
// way he faces in the file is read off his feet.
const front = Math.sign(head("ball_l")[2] - head("foot_l")[2]) || 1;
const leftX = Math.sign(head("thigh_l")[0] - head("thigh_r")[0]) || 1;
if (front * leftX < 0) throw new Error("the character's left and forward make a mirrored frame");
const len = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const S = 0.94 / (len(head("thigh_l"), head("calf_l")) + len(head("calf_l"), head("foot_l")));
const turn = (p) => [p[2] * front, p[0] * leftX, p[1]];
const place = (p) => turn(p).map((v) => v * S);

// Bones: name, parent among the bones, and where each sits and how it is
// turned in the bind pose, in the game's space.
function quat(m) {
  // m: three columns (unit vectors).
  const [a, b, c] = m;
  const t = a[0] + b[1] + c[2];
  let q;
  if (t > 0) {
    const s = Math.sqrt(t + 1) * 2;
    q = [(b[2] - c[1]) / s, (c[0] - a[2]) / s, (a[1] - b[0]) / s, s / 4];
  } else if (a[0] > b[1] && a[0] > c[2]) {
    const s = Math.sqrt(1 + a[0] - b[1] - c[2]) * 2;
    q = [s / 4, (b[0] + a[1]) / s, (c[0] + a[2]) / s, (b[2] - c[1]) / s];
  } else if (b[1] > c[2]) {
    const s = Math.sqrt(1 + b[1] - a[0] - c[2]) * 2;
    q = [(b[0] + a[1]) / s, s / 4, (c[1] + b[2]) / s, (c[0] - a[2]) / s];
  } else {
    const s = Math.sqrt(1 + c[2] - a[0] - b[1]) * 2;
    q = [(c[0] + a[2]) / s, (c[1] + b[2]) / s, s / 4, (a[1] - b[0]) / s];
  }
  const l = Math.hypot(...q);
  return q.map((v) => v / l);
}
const unit = (v) => {
  const l = Math.hypot(...v);
  return v.map((x) => x / l);
};
const bones = joints.map((j, k) => {
  const m = jointWorld[k];
  const cols = [0, 4, 8].map((o) => unit(turn([m[o], m[o + 1], m[o + 2]])));
  let p = parent[j];
  while (p !== undefined && !joints.includes(p)) p = parent[p];
  return { name: names[k], parent: p === undefined ? -1 : joints.indexOf(p), q: quat(cols).map((v) => +v.toFixed(6)), p: place(m.slice(12, 15)).map((v) => +v.toFixed(5)) };
});

// Uniform zones.
const ZONE = { pants: 0, sock: 1, jersey: 2, skin: 3, shoe: 4, glove: 5, eye: 6, tape: 7, belt: 8, cuff: 9 };
// The trim, in yards and in shares of the upper arm: how wide his belt is
// under the jersey's hem, and how much of the sleeve's end its cuff is.
const BELT_WIDE = 0.032;
const CUFF_FROM = 0.42;
// How much of the light reaches the cloth or skin right under an edge of
// the jersey (its hem at the waist, the ends of its sleeves): the edge
// stands off what is under it and shades it.
const UNDER_AN_EDGE = 0.62;
// How far down the forearm the tape on his wrist starts.
const TAPE_FROM = 0.74;
const boneAt = (name) => bones[J(name)].p;
const belt = boneAt("pelvis")[2] + 0.1;
const shoulderZ = (boneAt("upperarm_l")[2] + boneAt("upperarm_r")[2]) / 2;
function along(p, a, b) {
  const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const l2 = d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
  return ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1] + (p[2] - a[2]) * d[2]) / l2;
}
const smooth = (a, b, x) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
// The collar: a ring round the neck. Inside it is neck, outside it jersey,
// however far down the chest the neck's bone reaches.
const neckAt = boneAt("neck_01");
const collar = (p) => Math.hypot(p[0] - neckAt[0], p[1]) - 0.092;
function zoneOf(name, p) {
  if (/^Head/.test(name)) return ZONE.skin;
  if (/^neck/.test(name)) return collar(p) >= 0 ? ZONE.jersey : ZONE.skin;
  if (/^(hand|index|middle|ring|pinky|thumb)/.test(name)) return ZONE.glove;
  if (/^lowerarm/.test(name)) return ZONE.skin;
  if (/^upperarm/.test(name)) {
    const s = name.slice(-1);
    return along(p, boneAt(`upperarm_${s}`), boneAt(`lowerarm_${s}`)) < 0.5 ? ZONE.jersey : ZONE.skin;
  }
  if (/^(clavicle|spine_03)/.test(name)) return collar(p) >= 0 || p[2] < neckAt[2] - 0.12 ? ZONE.jersey : ZONE.skin;
  if (/^spine_02/.test(name)) return ZONE.jersey;
  if (/^(spine_01|pelvis|root)/.test(name)) return p[2] > belt ? ZONE.jersey : ZONE.pants;
  if (/^thigh/.test(name)) return ZONE.pants;
  if (/^calf/.test(name)) {
    const s = name.slice(-1);
    return along(p, boneAt(`calf_${s}`), boneAt(`foot_${s}`)) < 0.16 ? ZONE.pants : ZONE.sock;
  }
  return ZONE.shoe;
}

// The character as he is in the file: every corner in the game's space and
// size, with its normal, the bone it follows most and its bone weights.
// `eyes` are the corners of the eyes' own mesh.
const raw = { p: [], n: [], lead: [], joints: [], weights: [], eyes: [], idx: [] };
for (const [meshName, eyes] of [["Sphere.005_Retopology.004", false], ["Face.001", true]]) {
  const mesh = g.meshes.find((m) => m.name === meshName);
  if (!mesh) throw new Error(`no mesh named ${meshName}`);
  for (const prim of mesh.primitives) {
    const P = read(prim.attributes.POSITION);
    const N = read(prim.attributes.NORMAL);
    const JJ = read(prim.attributes.JOINTS_0);
    const WW = read(prim.attributes.WEIGHTS_0);
    const I = read(prim.indices);
    const base = raw.p.length;
    for (let v = 0; v < P.count; v++) {
      const p0 = [P.data[v * 3], P.data[v * 3 + 1], P.data[v * 3 + 2]];
      const n0 = [N.data[v * 3], N.data[v * 3 + 1], N.data[v * 3 + 2]];
      const p = [0, 0, 0];
      const n = [0, 0, 0];
      let top = 0;
      let tw = -1;
      const w4 = [0, 1, 2, 3].map((k) => WW.data[v * 4 + k]);
      const sum = w4.reduce((a, b) => a + b, 0) || 1;
      for (let k = 0; k < 4; k++) {
        const w = w4[k] / sum;
        if (!w) continue;
        const j = JJ.data[v * 4 + k];
        const a = point(skinMat[j], p0);
        const b = vec(skinMat[j], n0);
        for (let c = 0; c < 3; c++) {
          p[c] += a[c] * w;
          n[c] += b[c] * w;
        }
        if (w > tw) {
          tw = w;
          top = j;
        }
      }
      raw.p.push(place(p));
      raw.n.push(unit(turn(n)));
      raw.lead.push(names[top]);
      const order = [0, 1, 2, 3].sort((a, b) => w4[b] - w4[a]);
      const bytes = order.map((k) => Math.round((w4[k] / sum) * 255));
      bytes[0] += 255 - bytes.reduce((a, b) => a + b, 0);
      raw.joints.push(order.map((k) => JJ.data[v * 4 + k]));
      raw.weights.push(bytes);
      raw.eyes.push(eyes);
    }
    for (let i = 0; i < I.count; i++) raw.idx.push(base + I.data[i]);
  }
}

// The far copy: the same body with about a fifth of the triangles, for
// players too small on the screen to show the difference and for the pass
// that draws shadows. The eyes are left out. Corners the file repeats (it
// splits them where its textures meet) are joined first, so the surface is
// whole when it is thinned. Detail goes first from the fingers and from the
// head, which the helmet covers, and last from the joints, which need their
// rings of corners to bend well.
// (The hems cut into it afterwards bring it to about 3,300. It was 2,700
// before the belt and the cuffs, which cut 310 more: the far copy is drawn
// for every player, so they are paid for here and it draws no more than it
// did.)
const FAR_TRIANGLES = 2450;
function thin(goal) {
  const at = new Map();
  const first = [];
  const to = raw.p.map((p, v) => {
    if (raw.eyes[v]) return -1;
    const key = p.map((c) => Math.round(c * 1e5)).join(",");
    let i = at.get(key);
    if (i === undefined) {
      i = first.length;
      at.set(key, i);
      first.push(v);
    }
    return i;
  });
  // The joined corner's normal is the mean of the ones it replaces.
  const mean = first.map(() => [0, 0, 0]);
  to.forEach((i, v) => {
    if (i >= 0) for (let c = 0; c < 3; c++) mean[i][c] += raw.n[v][c];
  });
  const tris = [];
  for (let t = 0; t < raw.idx.length; t += 3) {
    const f = [to[raw.idx[t]], to[raw.idx[t + 1]], to[raw.idx[t + 2]]];
    if (f[0] >= 0 && f[1] >= 0 && f[2] >= 0) tris.push(...f);
  }
  const shareOf = (v) => {
    const m = new Map();
    raw.joints[v].forEach((j, k) => m.set(j, (m.get(j) || 0) + raw.weights[v][k] / 255));
    return m;
  };
  const shares = first.map(shareOf);
  const worth = first.map((v) => (/^(index|middle|ring|pinky|thumb)/.test(raw.lead[v]) ? 0.12 : /^Head/.test(raw.lead[v]) ? 0.35 : 1));
  const weigh = (u, v) => {
    let apart = 0;
    for (const [j, w] of shares[u]) apart += Math.abs(w - (shares[v].get(j) || 0));
    for (const [j, w] of shares[v]) if (!shares[u].has(j)) apart += w;
    return worth[u] * (1 + 3 * apart);
  };
  const { tris: left, used } = simplify(first.map((v) => raw.p[v]), tris, goal, { weigh });
  const slot = new Map(used.map((i, k) => [i, k]));
  return {
    p: used.map((i) => raw.p[first[i]]),
    n: used.map((i) => unit(mean[i])),
    lead: used.map((i) => raw.lead[first[i]]),
    joints: used.map((i) => raw.joints[first[i]]),
    weights: used.map((i) => raw.weights[first[i]]),
    eyes: used.map(() => false),
    idx: left.map((i) => slot.get(i)),
  };
}

// The uniform on a body: each corner's zone, the pads, and the hems.
function dress(body) {
  const pos = [];
  const nor = [];
  const zone = [];
  const sj = [];
  const sw = [];
  const idx = body.idx.slice();
  const lead = []; // the bone each vertex follows most
  for (let v = 0; v < body.p.length; v++) {
    let pm = body.p[v];
    const nm = body.n[v];
    const top = body.lead[v];
    const z = body.eyes[v] ? ZONE.eye : zoneOf(top, pm);
    // Pads: the jersey stands off the shoulders and upper chest, and the
    // sleeve off the top of the arm.
    if (z === ZONE.jersey) {
      const f = /^upperarm/.test(top) ? 1 - smooth(0.1, 0.5, along(pm, boneAt(`upperarm_${top.slice(-1)}`), boneAt(`lowerarm_${top.slice(-1)}`))) : smooth(shoulderZ - 0.34, shoulderZ - 0.08, pm[2]);
      pm = [pm[0] + nm[0] * 0.04 * f, pm[1] + nm[1] * 0.04 * f, pm[2] + nm[2] * 0.04 * f + 0.012 * f];
    } else if (z === ZONE.pants) pm = [pm[0] + nm[0] * 0.008, pm[1] + nm[1] * 0.008, pm[2] + nm[2] * 0.008];
    pos.push(...pm);
    nor.push(...nm);
    zone.push(z);
    lead.push(body.eyes[v] ? "" : top);
    sj.push(...body.joints[v]);
    sw.push(...body.weights[v]);
  }

  // Hems. Where two parts of the uniform meet along a line (the belt, the
  // ends of the sleeves, the tops of the socks), the triangles that straddle
  // the line are cut along it and each side gets its own corners there, so
  // the line is straight and sharp instead of a saw's edge that fades.
  // (It hands back the new corners on the lower side of the line.)
  function hem(applies, field, above, below) {
    const made = new Map();
    const under = [];
    const f = [];
    for (let v = 0; v < zone.length; v++) f[v] = applies(v) ? field([pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]], v) : null;
    for (let v = 0; v < f.length; v++) if (f[v] !== null) zone[v] = f[v] >= 0 ? above : below;
    // The point where the edge a-b crosses the line, once for each side.
    const split = (a, b) => {
      const key = a < b ? `${a}:${b}` : `${b}:${a}`;
      let m = made.get(key);
      if (m) return m;
      const t = f[a] / (f[a] - f[b]);
      const at = (arr, w, c) => arr[a * w + c] + (arr[b * w + c] - arr[a * w + c]) * t;
      const p = [0, 1, 2].map((c) => at(pos, 3, c));
      const n = unit([0, 1, 2].map((c) => at(nor, 3, c)));
      const w = new Map();
      for (const [v, share] of [[a, 1 - t], [b, t]]) for (let i = 0; i < 4; i++) w.set(sj[v * 4 + i], (w.get(sj[v * 4 + i]) || 0) + (sw[v * 4 + i] / 255) * share);
      const top4 = [...w].sort((x, y) => y[1] - x[1]).slice(0, 4);
      while (top4.length < 4) top4.push([top4[0][0], 0]);
      const total = top4.reduce((sum, e) => sum + e[1], 0);
      const bytes = top4.map((e) => Math.round((e[1] / total) * 255));
      bytes[0] += 255 - bytes.reduce((x, y) => x + y, 0);
      m = {};
      for (const [side, z] of [["up", above], ["down", below]]) {
        m[side] = zone.length;
        pos.push(...p);
        nor.push(...n);
        zone.push(z);
        lead.push(lead[a]);
        sj.push(...top4.map((e) => e[0]));
        sw.push(...bytes);
        f.push(null);
      }
      under.push(m.down);
      made.set(key, m);
      return m;
    };
    const tris = idx.length;
    for (let t = 0; t < tris; t += 3) {
      const v = [idx[t], idx[t + 1], idx[t + 2]];
      if (v.some((x) => f[x] === null)) continue;
      const up = v.map((x) => f[x] >= 0);
      if (up[0] === up[1] && up[1] === up[2]) continue;
      // The corner alone on its side, then the other two in winding order.
      const k = up[0] !== up[1] && up[0] !== up[2] ? 0 : up[1] !== up[0] && up[1] !== up[2] ? 1 : 2;
      const [a, b, c] = [v[k], v[(k + 1) % 3], v[(k + 2) % 3]];
      const ab = split(a, b);
      const ac = split(a, c);
      const mine = up[k] ? "up" : "down";
      const theirs = up[k] ? "down" : "up";
      idx[t] = a;
      idx[t + 1] = ab[mine];
      idx[t + 2] = ac[mine];
      idx.push(ab[theirs], b, c, ab[theirs], c, ac[theirs]);
    }
    return under;
  }
  // The corners right under an edge of the jersey.
  const shaded = [];
  shaded.push(...hem((v) => (zone[v] === ZONE.jersey || zone[v] === ZONE.pants) && /^(spine|pelvis|root|thigh)/.test(lead[v]), (p) => p[2] - belt, ZONE.jersey, ZONE.pants));
  // His belt: the top of the pants, under the jersey's hem.
  hem((v) => zone[v] === ZONE.pants && /^(spine|pelvis|root|thigh)/.test(lead[v]), (p) => p[2] - (belt - BELT_WIDE), ZONE.belt, ZONE.pants);
  hem((v) => (zone[v] === ZONE.jersey || zone[v] === ZONE.skin) && /^(neck|clavicle|spine_03)/.test(lead[v]) && pos[v * 3 + 2] > neckAt[2] - 0.12, collar, ZONE.jersey, ZONE.skin);
  for (const side of ["l", "r"]) {
    shaded.push(...hem((v) => lead[v] === `upperarm_${side}`, (p) => 0.5 - along(p, boneAt(`upperarm_${side}`), boneAt(`lowerarm_${side}`)), ZONE.jersey, ZONE.skin));
    // The sleeve's cuff: the last of it before the arm.
    hem((v) => lead[v] === `upperarm_${side}` && zone[v] === ZONE.jersey, (p) => CUFF_FROM - along(p, boneAt(`upperarm_${side}`), boneAt(`lowerarm_${side}`)), ZONE.jersey, ZONE.cuff);
    hem((v) => lead[v] === `calf_${side}`, (p) => 0.16 - along(p, boneAt(`calf_${side}`), boneAt(`foot_${side}`)), ZONE.pants, ZONE.sock);
    hem((v) => lead[v] === `lowerarm_${side}`, (p) => TAPE_FROM - along(p, boneAt(`lowerarm_${side}`), boneAt(`hand_${side}`)), ZONE.skin, ZONE.tape);
    // And the tape ends in a line at the wrist, where the hand begins.
    hem((v) => (lead[v] === `lowerarm_${side}` && zone[v] === ZONE.tape) || lead[v] === `hand_${side}`, (p) => 1.03 - along(p, boneAt(`lowerarm_${side}`), boneAt(`hand_${side}`)), ZONE.tape, ZONE.glove);
  }
  if (pos.length / 3 > 65535) throw new Error("too many vertices for 16-bit indices");

  // Shade. A corner that sits in a hollow of the surface (under the pads,
  // between muscles, where a limb meets the trunk) is painted a little
  // darker, as less of the sky reaches it. It is worked out once, here, from
  // how far his neighbors stand above the plane he faces, and smoothed.
  const count = zone.length;
  const same = new Map();
  const group = [];
  for (let v = 0; v < count; v++) {
    const key = `${Math.round(pos[v * 3] * 1e5)},${Math.round(pos[v * 3 + 1] * 1e5)},${Math.round(pos[v * 3 + 2] * 1e5)}`;
    if (!same.has(key)) same.set(key, same.size);
    group[v] = same.get(key);
  }
  const near = Array.from({ length: same.size }, () => new Set());
  for (let t = 0; t < idx.length; t += 3)
    for (let k = 0; k < 3; k++) {
      const a = group[idx[t + k]];
      const b = group[idx[t + ((k + 1) % 3)]];
      if (a !== b) {
        near[a].add(b);
        near[b].add(a);
      }
    }
  const at = [];
  const facing = Array.from({ length: same.size }, () => [0, 0, 0]);
  for (let v = 0; v < count; v++) {
    at[group[v]] = [pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]];
    for (let c = 0; c < 3; c++) facing[group[v]][c] += nor[v * 3 + c];
  }
  let dark = at.map((p, g) => {
    const n = unit(facing[g].some((c) => c) ? facing[g] : [0, 0, 1]);
    let hollow = 0;
    for (const o of near[g]) {
      const d = [at[o][0] - p[0], at[o][1] - p[1], at[o][2] - p[2]];
      hollow += (d[0] * n[0] + d[1] * n[1] + d[2] * n[2]) / (Math.hypot(...d) || 1);
    }
    return Math.max(0, Math.min(0.45, (hollow / (near[g].size || 1)) * 1.5));
  });
  for (let pass = 0; pass < 2; pass++) dark = dark.map((d, g) => (near[g].size ? d * 0.5 + ([...near[g]].reduce((sum, o) => sum + dark[o], 0) / near[g].size) * 0.5 : d));
  const shade = group.map((g) => Math.round(255 * (1 - dark[g])));
  for (const v of shaded) shade[v] = Math.max(128, Math.round(shade[v] * UNDER_AN_EDGE));
  return { pos, nor, zone, shade, sj, sw, idx };
}

const near = dress(raw);
const far = dress(thin(FAR_TRIANGLES));
const { pos, nor, zone, sj, sw, idx } = near;

// Number plates: a small grid laid on the chest and another on the back, a
// hair off the jersey, bent by the same bones as the cloth under it. The
// game maps each player's number onto them.
const PLATE = { u: 9, v: 7, wide: 0.27, tall: 0.24, off: 0.006 };
const plate = { pos: [], nor: [], sj: [], sw: [] };
{
  const zMid = belt + (shoulderZ - belt) * 0.57;
  const tri = [];
  for (let t = 0; t < idx.length; t += 3) {
    const [a, b, c] = [idx[t], idx[t + 1], idx[t + 2]];
    if (zone[a] === ZONE.jersey && zone[b] === ZONE.jersey && zone[c] === ZONE.jersey) tri.push([a, b, c, Math.sign(nor[a * 3] + nor[b * 3] + nor[c * 3])]);
  }
  const at = (v) => [pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]];
  for (const dir of [1, -1]) {
    for (let v = 0; v < PLATE.v; v++)
      for (let u = 0; u < PLATE.u; u++) {
        // Read left to right by someone looking at that side of him.
        const y = (u / (PLATE.u - 1) - 0.5) * PLATE.wide * dir;
        const z = zMid + (v / (PLATE.v - 1) - 0.5) * PLATE.tall;
        let best = null;
        for (const [a, b, c, facing] of tri) {
          // Only cloth that faces this side: never the far side seen
          // through a gap.
          if (facing !== dir) continue;
          const [A, B, C] = [at(a), at(b), at(c)];
          const den = (B[1] - A[1]) * (C[2] - A[2]) - (C[1] - A[1]) * (B[2] - A[2]);
          if (Math.abs(den) < 1e-12) continue;
          const wb = ((y - A[1]) * (C[2] - A[2]) - (C[1] - A[1]) * (z - A[2])) / den;
          const wc = ((B[1] - A[1]) * (z - A[2]) - (y - A[1]) * (B[2] - A[2])) / den;
          const wa = 1 - wb - wc;
          if (wa < -1e-6 || wb < -1e-6 || wc < -1e-6) continue;
          const x = A[0] * wa + B[0] * wb + C[0] * wc;
          if (!best || x * dir > best.x * dir) best = { x, w: [wa, wb, wc], v: [a, b, c] };
        }
        if (!best) throw new Error(`no jersey under the number plate at y ${y.toFixed(3)}, z ${z.toFixed(3)}`);
        const n = unit([0, 1, 2].map((c) => best.v.reduce((sum, vi, k) => sum + nor[vi * 3 + c] * best.w[k], 0)));
        plate.pos.push(best.x + n[0] * PLATE.off, y + n[1] * PLATE.off, z + n[2] * PLATE.off);
        plate.nor.push(...n);
        const mixW = new Map();
        best.v.forEach((vi, k) => {
          for (let i = 0; i < 4; i++) mixW.set(sj[vi * 4 + i], (mixW.get(sj[vi * 4 + i]) || 0) + (sw[vi * 4 + i] / 255) * best.w[k]);
        });
        const top = [...mixW].sort((p, q) => q[1] - p[1]).slice(0, 4);
        while (top.length < 4) top.push([top[0][0], 0]);
        const total = top.reduce((sum, e) => sum + e[1], 0);
        const bytes = top.map((e) => Math.round((e[1] / total) * 255));
        bytes[0] += 255 - bytes.reduce((p, q) => p + q, 0);
        plate.sj.push(...top.map((e) => e[0]));
        plate.sw.push(...bytes);
      }
  }
}

const verts = pos.length / 3;
const min = [Infinity, Infinity, Infinity];
const max = [-Infinity, -Infinity, -Infinity];
// The box every stored point is measured in: the body, its far copy and the
// plates, which stand a little proud of it.
for (const list of [pos, plate.pos, far.pos])
  for (let i = 0; i < list.length; i++) {
    min[i % 3] = Math.min(min[i % 3], list[i]);
    max[i % 3] = Math.max(max[i % 3], list[i]);
  }
const packPos = (list) => {
  const q = new Int16Array(list.length);
  for (let i = 0; i < list.length; i++) q[i] = Math.round(((list[i] - min[i % 3]) / (max[i % 3] - min[i % 3])) * 65535 - 32768);
  return Buffer.from(q.buffer);
};
const packNor = (list) => Buffer.from(Int8Array.from(list.map((v) => Math.round(v * 127))).buffer);
const bytes = (list) => Buffer.from(Uint8Array.from(list).buffer);
const packBody = (m) => [packPos(m.pos), packNor(m.nor), bytes(m.zone), bytes(m.shade), bytes(m.sj), bytes(m.sw), Buffer.from(Uint16Array.from(m.idx).buffer)];
const header = Buffer.from(
  JSON.stringify({
    verts,
    tris: idx.length / 3,
    min: min.map((v) => +v.toFixed(5)),
    max: max.map((v) => +v.toFixed(5)),
    zones: Object.keys(ZONE),
    plate: { u: PLATE.u, v: PLATE.v },
    far: { verts: far.pos.length / 3, tris: far.idx.length / 3 },
    bones,
    source: "Universal Base Characters by Quaternius (quaternius.com), CC0 1.0; repainted and padded for the game",
  })
);
// The body (where each corner is, the way it faces, its zone, its shade,
// its bones and their weights, then the triangles), the number plates, then
// the far copy laid out like the body. The reader copies each block out, so
// none has to sit on an even offset.
const parts = [...packBody(near), packPos(plate.pos), packNor(plate.nor), bytes(plate.sj), bytes(plate.sw), ...packBody(far)];
const pad = (4 - ((4 + header.length) % 4)) % 4;
const size4 = Buffer.alloc(4);
size4.writeUInt32LE(header.length + pad, 0);
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, Buffer.concat([size4, header, Buffer.alloc(pad, 0x20), ...parts]));
const size = fs.statSync(out).size;
console.log(`${out}: ${verts} vertices, ${idx.length / 3} triangles, ${bones.length} bones, ${size} bytes; standing ${max[2].toFixed(2)} yd tall, facing ${front > 0 ? "+z" : "-z"} in the file, scaled by ${S.toFixed(4)}`);
console.log("zones:", Object.keys(ZONE).map((k) => `${k} ${zone.filter((z) => z === ZONE[k]).length}`).join(", "));
console.log(`far copy: ${far.pos.length / 3} vertices, ${far.idx.length / 3} triangles`);
