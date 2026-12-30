// Every body, head and hand-held thing once, in a table the vertex shader
// reads. People on screen borrow runs of vertex numbers that point into it,
// so a hundred players cost one set of meshes.
import { THREE } from "../render/shared.js";
import { B, NB, carriers, createBody, recover, solve, skinInto, invert, foreOf, solved } from "./rig.js";

export const RUN = 512;       // vertex numbers lent at a time
export const RUNS = 1024;      // runs in all
export const MESH_W = 2048;   // texels across the mesh table, two a vertex
export const RIG = NB * 3 + 1; // texels a person: bones, then (palette, fade, ground, darkening)

const CURL = 1.0;

// Curl of the fingers, as a 3x4 about the knuckles.
function curlOf(S) {
  const d = [0, 1, 2].map((i) => S.fg[i] - S.wr[i]), l = Math.hypot(...d);
  const f = d.map((v) => v / l), inw = [0, -S.sg, -0.5];
  let a = [f[1] * inw[2] - f[2] * inw[1], f[2] * inw[0] - f[0] * inw[2], f[0] * inw[1] - f[1] * inw[0]];
  const al = Math.hypot(...a); a = a.map((v) => v / al);
  const [x, y, z] = a, c = Math.cos(CURL), s = Math.sin(CURL), t = 1 - c;
  const m = [t * x * x + c, t * x * y - s * z, t * x * z + s * y, 0, t * x * y + s * z, t * y * y + c, t * y * z - s * x, 0, t * x * z - s * y, t * y * z + s * x, t * z * z + c, 0];
  for (let r = 0; r < 3; r++) m[r * 4 + 3] = S.fg[r] - (m[r * 4] * S.fg[0] + m[r * 4 + 1] * S.fg[1] + m[r * 4 + 2] * S.fg[2]);
  return m;
}

const apply = (m, o, x, y, z, out) => {
  for (let r = 0; r < 3; r++) out[r] = m[o + r * 4] * x + m[o + r * 4 + 1] * y + m[o + r * 4 + 2] * z + m[o + r * 4 + 3];
  return out;
};
const byte = (v) => Math.max(0, Math.min(255, Math.round((v * 0.5 + 0.5) * 255)));

// Bare arms and hands take slots of their own, so that one person may wear
// long sleeves and the next none. Returns the slots with these added.
export function limbSlots(slots) {
  const n = Math.max(...Object.values(slots)) + 1;
  return { ...slots, arm_l: n, arm_r: n + 1, hand: n + 2 };
}

// parts: per part, three levels of { count, pos, nor, uv, surf, joints, weights, index }.
// figs: the file's figures. rest: rest joints by body part. mats: baked matrices.
export function buildSkins({ parts, figs, rest, mats, joints, kitParts = new Set(), slots = null }) {
  const carry = joints.map(carriers), heldJ = joints.length;
  const bodies = {}, owner = {};
  for (const k in rest) bodies[k] = createBody(rest[k], joints);
  for (const f of Object.values(figs)) if (bodies[f.m[0]]) for (const m of f.m) owner[m] = bodies[f.m[0]];

  // ---- reduce each mesh to three bones
  const seen = new Map();
  let total = 0;
  const reduce = (p, body, limbs) => {
    if (seen.has(p)) return seen.get(p);
    const n = p.count, out = { count: n, base: total, pos: new Float32Array(n * 3), nor: new Float32Array(n * 3), uv: p.uv, surf: p.surf, bones: new Uint8Array(n * 3), w: new Uint8Array(n * 3), index: p.index, held: n > 0 && p.joints[0] === heldJ };
    total += n;
    seen.set(p, out);
    const acc = new Float32Array(NB), used = [];
    if (out.held) {
      out.pos.set(p.pos); out.nor.set(p.nor);
      const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
      for (let i = 0; i < n * 3; i++) { const c = i % 3; lo[c] = Math.min(lo[c], p.pos[i]); hi[c] = Math.max(hi[c], p.pos[i]); }
      out.lo = lo; out.hi = hi;
      // A monopod's foot stays where it was planted.
      const pole = lo[2] < 0.1 && hi[2] > 1;
      if (pole) {
        let sx = 0, sy = 0, c = 0;
        for (let i = 0; i < n; i++) if (p.pos[i * 3 + 2] < 0.1) { sx += p.pos[i * 3]; sy += p.pos[i * 3 + 1]; c++; }
        out.foot = [sx / c, sy / c, 0];
      }
      for (let i = 0; i < n; i++) {
        const up = pole ? Math.round(255 * Math.max(0, Math.min(1, p.pos[i * 3 + 2] / (hi[2] - 0.2)))) : 255;
        out.bones[i * 3] = up ? B.held : B.plant; out.bones[i * 3 + 1] = B.plant; out.bones[i * 3 + 2] = B.plant;
        out.w[i * 3] = up || 255; out.w[i * 3 + 1] = up ? 255 - up : 0;
      }
      return out;
    }
    const curl = body.sides.map(curlOf);
    for (let i = 0; i < n; i++) {
      const x = p.pos[i * 3], y = p.pos[i * 3 + 1], z = p.pos[i * 3 + 2], a = p.nor[i * 3], b = p.nor[i * 3 + 1], c = p.nor[i * 3 + 2];
      let px = 0, py = 0, pz = 0, nx = 0, ny = 0, nz = 0, sum = 0;
      used.length = 0;
      for (let j = i * 4; j < i * 4 + 4; j++) {
        const w = p.weights[j] / 255;
        if (!w) continue;
        const J = p.joints[j], name = joints[J];
        sum += w;
        if (name.startsWith("fingers")) {
          const m = curl[name.endsWith("_r") ? 1 : 0];
          px += w * (m[0] * x + m[1] * y + m[2] * z + m[3]); py += w * (m[4] * x + m[5] * y + m[6] * z + m[7]); pz += w * (m[8] * x + m[9] * y + m[10] * z + m[11]);
          nx += w * (m[0] * a + m[1] * b + m[2] * c); ny += w * (m[4] * a + m[5] * b + m[6] * c); nz += w * (m[8] * a + m[9] * b + m[10] * c);
        } else { px += w * x; py += w * y; pz += w * z; nx += w * a; ny += w * b; nz += w * c; }
        for (const [k, s] of carry[J]) { if (!acc[k]) used.push(k); acc[k] += w * s; }
      }
      sum = sum || 1;
      out.pos[i * 3] = px / sum; out.pos[i * 3 + 1] = py / sum; out.pos[i * 3 + 2] = pz / sum;
      out.nor[i * 3] = nx; out.nor[i * 3 + 1] = ny; out.nor[i * 3 + 2] = nz;
      if (used.length > 1) used.sort((u, v) => acc[v] - acc[u]);
      const k0 = used[0] ?? 0, k1 = used[1] ?? k0, k2 = used[2] ?? k0;
      const w0 = acc[k0] || 1, w1 = used.length > 1 ? acc[k1] : 0, w2 = used.length > 2 ? acc[k2] : 0, t = w0 + w1 + w2;
      const q1 = Math.round((w1 / t) * 255), q2 = Math.round((w2 / t) * 255);
      out.bones[i * 3] = k0; out.bones[i * 3 + 1] = k1; out.bones[i * 3 + 2] = k2;
      out.w[i * 3] = 255 - q1 - q2; out.w[i * 3 + 1] = q1; out.w[i * 3 + 2] = q2;
      for (const k of used) acc[k] = 0;
    }
    if (limbs) {
      const surf = (out.surf = Uint8Array.from(p.surf));
      for (let i = 0; i < n; i++) {
        const s = i * 4;
        if (surf[s] !== slots.skin || surf[s + 1] !== slots.skin) continue;
        const b = out.bones[i * 3];
        if (b !== B.arm_l && b !== B.fore_l && b !== B.arm_r && b !== B.fore_r) continue;
        const side = b === B.arm_l || b === B.fore_l ? 0 : 1, S = body.sides[side];
        const along = ((out.pos[i * 3] - S.el[0]) * S.da2[0] + (out.pos[i * 3 + 1] - S.el[1]) * S.da2[1] + (out.pos[i * 3 + 2] - S.el[2]) * S.da2[2]) / S.a2;
        surf[s] = surf[s + 1] = along > 0.93 ? slots.hand : side ? slots.arm_r : slots.arm_l;
      }
    }
    return out;
  };
  const meshes = parts.map((lods, i) => lods.map((p) => reduce(p, bodies[i] || owner[i], !!(bodies[i] && slots && slots.hand !== undefined))));

  // ---- the table
  const rows = Math.ceil((total * 2) / MESH_W), data = new Float32Array(MESH_W * rows * 4);
  // How each surface takes the atlas's shading (materials.js): the players'
  // kit carries blotches and the faces are bright with deep hollows.
  const kit = new Set();
  for (const f of Object.values(figs)) if (f.m && kitParts.has(f.m[0])) for (const i of f.m) for (const m of meshes[i]) kit.add(m);
  for (const m of seen.values()) {
    for (let i = 0; i < m.count; i++) {
      const o = (m.base + i) * 8, v = i * 3, s = i * 4;
      const l = 1 / (Math.hypot(m.nor[v], m.nor[v + 1], m.nor[v + 2]) || 1);
      data[o] = m.pos[v]; data[o + 1] = m.pos[v + 1]; data[o + 2] = m.pos[v + 2];
      data[o + 3] = byte(m.nor[v] * l) + byte(m.nor[v + 1] * l) * 256 + byte(m.nor[v + 2] * l) * 65536;
      const calm = m.surf[s] === 0 || (slots && m.surf[s] >= slots.arm_l) ? 1 : kit.has(m) ? 2 : 0;
      data[o + 4] = m.uv[i * 2] + m.surf[s] * 65536 + calm * 2097152;
      data[o + 5] = m.uv[i * 2 + 1] + m.surf[s + 1] * 65536;
      data[o + 6] = m.bones[v] + m.bones[v + 1] * 32 + m.bones[v + 2] * 1024 + m.surf[s + 2] * 32768;
      data[o + 7] = m.w[v] + m.w[v + 1] * 256 + m.w[v + 2] * 65536;
    }
  }
  const tex = new THREE.DataTexture(data, MESH_W, rows, THREE.RGBAFormat, THREE.FloatType);
  tex.needsUpdate = true;
  tex.userData.freeAfterUpload = true;

  // ---- figures
  const out = {};
  for (const [name, f] of Object.entries(figs)) {
    const lods = [0, 1, 2].map((l) => f.m.map((i) => meshes[i][l]));
    const fig = { ...f, name, meshes: lods, tris: lods.map((ms) => ms.reduce((s, m) => s + m.index.length / 3, 0)), body: bodies[f.m[0]] || null, hold: null };
    fig.rest = new Float32Array(NB * 12);
    fig.rest.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0], B.held * 12);
    fig.rest.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0], B.plant * 12);
    if (fig.body) {
      fig.pose = recover(fig.body, mats, f.b);
      fig.ends = new Float64Array(12);
      solve(fig.body, fig.pose, fig.ends);
      fig.joints = Float32Array.from(solved.W);
      skinInto(fig.body, fig.rest);
      const h = lods[0].find((m) => m.held);
      if (h) fig.hold = holdOf(fig, h);
    }
    out[name] = fig;
  }
  return { tex, figs: out, bodies, vertices: total };
}

// How a hand-held thing rides: in one hand, or between both.
function holdOf(fig, h) {
  const gap = (s) => {
    const S = fig.body.sides[s], k = apply(fig.rest, foreOf(s) * 12, ...S.fg, [0, 0, 0]);
    let best = 1e9;
    for (let i = 0; i < h.count; i++) best = Math.min(best, Math.hypot(h.pos[i * 3] - k[0], h.pos[i * 3 + 1] - k[1], h.pos[i * 3 + 2] - k[2]));
    return best;
  };
  const g = [gap(0), gap(1)], side = g[0] < g[1] ? 0 : 1, both = Math.max(g[0], g[1]) < 0.2;
  const mid = [0, 1, 2].map((i) => (h.lo[i] + h.hi[i]) / 2);
  if (h.foot) mid[2] = h.hi[2] - 0.08;
  // Helmets swing with the arm; everything else keeps its tilt to the chest.
  const swing = !both && h.hi[2] - h.lo[2] > 0.3 && mid[2] < 1.1 && Math.abs(mid[1]) > 0.3;
  return { side, both, swing, mid, foot: h.foot || null, back: invert(fig.rest, (swing ? foreOf(side) : B.chest) * 12), wrist: Array.from(fig.ends.slice(side * 3, side * 3 + 3)) };
}

// Lends runs of vertex numbers to whoever is in view. Same face as
// createBatch() in batch.js.
export function createSkinBatch(items, runs, capacity, fadeRoom = 24000) {
  for (const it of items) {
    it.ranges = it.lods;
    it.tris = it.lods.map((ms) => ms.reduce((s, m) => s + m.index.length / 3, 0));
    it.lods = null;
  }
  // three.js wants a position; the shader reads gl_VertexID.
  const pos = new THREE.BufferAttribute(new Uint8Array(RUN * RUNS), 1);
  const sphere = new THREE.Sphere(new THREE.Vector3(26, 50, 0), 120);
  const list = (cap) => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", pos);
    geo.boundingSphere = sphere;
    const index = new THREE.BufferAttribute(new Uint32Array(cap), 1).setUsage(THREE.DynamicDrawUsage);
    geo.setIndex(index);
    geo.setDrawRange(0, 0);
    const L = {
      geo, t: 0,
      fits: (n) => L.t + n <= cap,
      put(it, ms, out) {
        const I = index.array, D = runs.data;
        for (const m of ms) {
          const need = Math.ceil(m.count / RUN);
          for (let k = 0; k < need; k++, run++) {
            D[run * 4] = it.id; D[run * 4 + 1] = m.base + k * RUN; D[run * 4 + 2] = out; D[run * 4 + 3] = it.pal;
          }
          const o = (run - need) * RUN, src = m.index;
          for (let i = 0, t = L.t; i < src.length; i++) I[t + i] = o + src[i];
          L.t += src.length;
        }
      },
      done() {
        geo.setDrawRange(0, L.t);
        index.clearUpdateRanges();
        index.addUpdateRange(0, Math.max(L.t, 3));
        index.needsUpdate = true;
        return L.t / 3;
      },
    };
    return L;
  };
  let run = 0;
  const main = list(capacity * 3), both = list(fadeRoom * 3);
  const needs = (ms) => { let n = 0; for (const m of ms) n += Math.ceil(m.count / RUN); return n; };
  const api = {
    geometry: main.geo, fading: both.geo, items, vertices: 0, drawn: 0, faded: 0,
    write() {
      main.t = both.t = run = 0;
      let v = 0;
      for (const it of items) {
        if (it.level < 0) continue;
        const r = it.ranges[it.level], n = it.tris[it.level] * 3;
        for (const m of r) v += m.count;
        if (it.from >= 0) {
          const o = it.ranges[it.from];
          if (both.fits(n + it.tris[it.from] * 3) && run + needs(r) + needs(o) <= RUNS) { both.put(it, r, 0); both.put(it, o, 1); continue; }
          it.from = -1;
        }
        if (main.fits(n) && run + needs(r) <= RUNS) main.put(it, r, 0);
      }
      runs.tex.needsUpdate = true;
      api.vertices = v;
      api.faded = both.done();
      api.drawn = main.done() + api.faded;
    },
  };
  return api;
}

// A still copy of some figures for the stadium's baked shade alone.
export function casterGeometry(items, level = 1) {
  let nv = 0, ni = 0;
  for (const it of items) for (const m of it.f.meshes[level]) { nv += m.count; ni += m.index.length; }
  const P = new Float32Array(nv * 3), I = new Uint32Array(ni);
  let v = 0, t = 0;
  for (const it of items) {
    const c = Math.cos(it.yaw) * it.k, s = Math.sin(it.yaw) * it.k, M = it.f.rest;
    for (const m of it.f.meshes[level]) {
      for (let i = 0; i < m.index.length; i++) I[t++] = v + m.index[i];
      for (let i = 0; i < m.count; i++, v++) {
        const x = m.pos[i * 3], y = m.pos[i * 3 + 1], z = m.pos[i * 3 + 2];
        let a = 0, b = 0, d = 0;
        for (let j = i * 3; j < i * 3 + 3; j++) {
          const w = m.w[j] / 255;
          if (!w) continue;
          const o = m.bones[j] * 12;
          a += w * (M[o] * x + M[o + 1] * y + M[o + 2] * z + M[o + 3]);
          b += w * (M[o + 4] * x + M[o + 5] * y + M[o + 6] * z + M[o + 7]);
          d += w * (M[o + 8] * x + M[o + 9] * y + M[o + 10] * z + M[o + 11]);
        }
        P[v * 3] = it.x + c * a - s * b; P[v * 3 + 1] = it.y + s * a + c * b; P[v * 3 + 2] = (it.z || 0) + d * it.k;
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(P, 3));
  g.setIndex(new THREE.BufferAttribute(I, 1));
  g.computeBoundingSphere();
  g.userData.freeAfterUpload = true;
  return g;
}
