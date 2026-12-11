// Packs a rigged character (glTF with a .bin beside it) into the compact
// file the skinned-player trial loads:
//
//   node scripts/qb-mocap/pack-model.mjs <character.gltf> <out .bin>
//
// The trial's character is Quaternius's CC0 "Universal Base Characters"
// superhero male (see fetch-sources.sh). The packer puts him in the game's
// space and size (x forward, y to his left, z up, yards, legs as long as the
// rig's), marks each vertex with the part of the uniform it wears, and
// pushes the jersey out over the shoulders and chest where pads would be.
// The result is our own format, not a model file other tools open, which is
// also what a licensed character would have to ship as.
import fs from "node:fs";
import path from "node:path";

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
const ZONE = { pants: 0, sock: 1, jersey: 2, skin: 3, shoe: 4, glove: 5, eye: 6 };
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

const pos = [];
const nor = [];
const zone = [];
const sj = [];
const sw = [];
const idx = [];
const lead = []; // the bone each vertex follows most
for (const [meshName, forced] of [["Sphere.005_Retopology.004", null], ["Face.001", ZONE.eye]]) {
  const mesh = g.meshes.find((m) => m.name === meshName);
  if (!mesh) throw new Error(`no mesh named ${meshName}`);
  for (const prim of mesh.primitives) {
    const P = read(prim.attributes.POSITION);
    const N = read(prim.attributes.NORMAL);
    const JJ = read(prim.attributes.JOINTS_0);
    const WW = read(prim.attributes.WEIGHTS_0);
    const I = read(prim.indices);
    const base = pos.length / 3;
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
      let pm = place(p);
      const nm = unit(turn(n));
      const z = forced ?? zoneOf(names[top], pm);
      // Pads: the jersey stands off the shoulders and upper chest, and the
      // sleeve off the top of the arm.
      if (z === ZONE.jersey) {
        const f = /^upperarm/.test(names[top]) ? 1 - smooth(0.1, 0.5, along(pm, boneAt(`upperarm_${names[top].slice(-1)}`), boneAt(`lowerarm_${names[top].slice(-1)}`))) : smooth(shoulderZ - 0.34, shoulderZ - 0.08, pm[2]);
        pm = [pm[0] + nm[0] * 0.04 * f, pm[1] + nm[1] * 0.04 * f, pm[2] + nm[2] * 0.04 * f + 0.012 * f];
      } else if (z === ZONE.pants) pm = [pm[0] + nm[0] * 0.008, pm[1] + nm[1] * 0.008, pm[2] + nm[2] * 0.008];
      pos.push(...pm);
      nor.push(...nm);
      zone.push(z);
      lead.push(forced === null ? names[top] : "");
      const order = [0, 1, 2, 3].sort((a, b) => w4[b] - w4[a]);
      const bytes = order.map((k) => Math.round((w4[k] / sum) * 255));
      bytes[0] += 255 - bytes.reduce((a, b) => a + b, 0);
      sj.push(...order.map((k) => JJ.data[v * 4 + k]));
      sw.push(...bytes);
    }
    for (let i = 0; i < I.count; i++) idx.push(base + I.data[i]);
  }
}

// Hems. Where two parts of the uniform meet along a line (the belt, the ends
// of the sleeves, the tops of the socks), the triangles that straddle the
// line are cut along it and each side gets its own corners there, so the
// line is straight and sharp instead of a saw's edge that fades.
function hem(applies, field, above, below) {
  const made = new Map();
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
}
hem((v) => (zone[v] === ZONE.jersey || zone[v] === ZONE.pants) && /^(spine|pelvis|root|thigh)/.test(lead[v]), (p) => p[2] - belt, ZONE.jersey, ZONE.pants);
hem((v) => (zone[v] === ZONE.jersey || zone[v] === ZONE.skin) && /^(neck|clavicle|spine_03)/.test(lead[v]) && pos[v * 3 + 2] > neckAt[2] - 0.12, collar, ZONE.jersey, ZONE.skin);
for (const side of ["l", "r"]) {
  hem((v) => lead[v] === `upperarm_${side}`, (p) => 0.5 - along(p, boneAt(`upperarm_${side}`), boneAt(`lowerarm_${side}`)), ZONE.jersey, ZONE.skin);
  hem((v) => lead[v] === `calf_${side}`, (p) => 0.16 - along(p, boneAt(`calf_${side}`), boneAt(`foot_${side}`)), ZONE.pants, ZONE.sock);
}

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
if (verts > 65535) throw new Error("too many vertices for 16-bit indices");
const min = [Infinity, Infinity, Infinity];
const max = [-Infinity, -Infinity, -Infinity];
// The box every stored point is measured in: the body and the plates, which
// stand a little proud of it.
for (const list of [pos, plate.pos])
  for (let i = 0; i < list.length; i++) {
    min[i % 3] = Math.min(min[i % 3], list[i]);
    max[i % 3] = Math.max(max[i % 3], list[i]);
  }
const qPos = new Int16Array(verts * 3);
for (let v = 0; v < verts; v++) for (let c = 0; c < 3; c++) qPos[v * 3 + c] = Math.round(((pos[v * 3 + c] - min[c]) / (max[c] - min[c])) * 65535 - 32768);
const qNor = new Int8Array(verts * 3);
for (let i = 0; i < qNor.length; i++) qNor[i] = Math.round(nor[i] * 127);
const pv = plate.pos.length / 3;
const pPos = new Int16Array(pv * 3);
for (let v = 0; v < pv; v++) for (let c = 0; c < 3; c++) pPos[v * 3 + c] = Math.round(((plate.pos[v * 3 + c] - min[c]) / (max[c] - min[c])) * 65535 - 32768);
const pNor = Int8Array.from(plate.nor.map((v) => Math.round(v * 127)));
const header = Buffer.from(
  JSON.stringify({
    verts,
    tris: idx.length / 3,
    min: min.map((v) => +v.toFixed(5)),
    max: max.map((v) => +v.toFixed(5)),
    zones: Object.keys(ZONE),
    plate: { u: PLATE.u, v: PLATE.v },
    bones,
    source: "Universal Base Characters by Quaternius (quaternius.com), CC0 1.0; repainted and padded for the game",
  })
);
const parts = [Buffer.from(qPos.buffer), Buffer.from(qNor.buffer), Buffer.from(Uint8Array.from(zone).buffer), Buffer.from(Uint8Array.from(sj).buffer), Buffer.from(Uint8Array.from(sw).buffer), Buffer.from(Uint16Array.from(idx).buffer), Buffer.from(pPos.buffer), Buffer.from(pNor.buffer), Buffer.from(Uint8Array.from(plate.sj).buffer), Buffer.from(Uint8Array.from(plate.sw).buffer)];
const pad = (4 - ((4 + header.length) % 4)) % 4;
const size4 = Buffer.alloc(4);
size4.writeUInt32LE(header.length + pad, 0);
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, Buffer.concat([size4, header, Buffer.alloc(pad, 0x20), ...parts]));
const size = fs.statSync(out).size;
console.log(`${out}: ${verts} vertices, ${idx.length / 3} triangles, ${bones.length} bones, ${size} bytes; standing ${max[2].toFixed(2)} yd tall, facing ${front > 0 ? "+z" : "-z"} in the file, scaled by ${S.toFixed(4)}`);
console.log("zones:", Object.keys(ZONE).map((k) => `${k} ${zone.filter((z) => z === ZONE[k]).length}`).join(", "));
