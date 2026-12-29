// Cloth in the wind: the streamers on the goal posts and the flags over
// the end stands. They follow clothAt() in js/gameday/atmosphere.js: from
// about 8 mph cloth stands straight out downwind, and waves faster the
// harder it blows.
import { THREE } from "../render/shared.js";
import { swap } from "./glsl.js";

const MAX = 8;

// Where each streamer is tied and which way it points as modeled. Fitted
// from the vertices that flutter, so it holds for any post.
export function streamers(items) {
  const out = [];
  for (const it of items || []) {
    const l = it.model && it.model.lods[0];
    if (!l || !l.anim) continue;
    const c = Math.cos(it.yaw), s = Math.sin(it.yaw), k = it.k || 1, top = l.anim instanceof Uint8Array ? 255 : 1;
    const groups = [];
    for (let i = 0; i < l.count; i++) {
      if (!l.anim[i]) continue;
      const x = l.pos[i * 3] * k, y = l.pos[i * 3 + 1] * k;
      const p = [it.x + c * x - s * y, it.y + s * x + c * y, (it.z || 0) + l.pos[i * 3 + 2] * k, l.anim[i] / top];
      let g = groups.find((q) => Math.hypot(q[0][0] - p[0], q[0][1] - p[1], q[0][2] - p[2]) < 2.5);
      if (!g) groups.push((g = []));
      g.push(p);
    }
    for (const g of groups) {
      const n = g.length, mean = [0, 1, 2, 3].map((a) => g.reduce((t, p) => t + p[a], 0) / n);
      const va = g.reduce((t, p) => t + (p[3] - mean[3]) ** 2, 0);
      if (va < 1e-6) continue;
      const run = [0, 1, 2].map((a) => g.reduce((t, p) => t + (p[3] - mean[3]) * (p[a] - mean[a]), 0) / va);
      out.push({ root: run.map((r, a) => mean[a] - r * mean[3]), run });
    }
  }
  return out.slice(0, MAX);
}

const CLOTH_GLSL = /* glsl */ `
uniform vec4 uWxWind; // way x, way y, how far cloth lifts (0..1), speed
vec3 wxCloth(float along, float len, float t, float phase, float quick){
  float lift = uWxWind.z, d = along * len;
  float wave = sin(t * (3.0 + uWxWind.w * 0.8) * quick - along * 5.2 + phase) * 0.1 * len * (0.3 + lift) * along;
  return vec3(uWxWind.xy * d * lift + vec2(-uWxWind.y, uWxWind.x) * wave, -(1.0 - lift) * d * 0.9);
}`;

const OLD = /if \(aSurf\.w > 0\.0\) \{\s*float t = aSurf\.w[\s\S]*?\n\s*\}/;

// The goal posts' streamers, swung about where each is tied.
export function streamerVertex(src) {
  if (!OLD.test(src)) throw new Error("weather: shader no longer flutters aSurf.w");
  const moved = `if (aSurf.w > 0.0) {
      int best = -1; float near = 9.0;
      for (int i = 0; i < ${MAX}; i++) {
        if (uWxRun[i].w < 0.5) break;
        vec3 e = uWxRoot[i].xyz - position; float q = dot(e, e);
        if (q < near) { near = q; best = i; }
      }
      if (best >= 0) {
        float t = aSurf.w;
        vec3 root = uWxRoot[best].xyz, run = uWxRun[best].xyz;
        vec3 was = normalize(run);
        float len = length(run);
        // The ribbon's own width stays across the way it flies.
        vec3 thick = position - root - run * t;
        float climb = sin(uTime * (4.0 + uWxWind.w) - t * 6.0 + float(best) * 2.1) * 0.06 * len * t;
        vec3 fly = wxCloth(t, len, uTime, float(best) * 1.7, 1.3) + vec3(0.0, 0.0, climb);
        vec3 now_ = normalize(fly + vec3(0.0, 0.0, -1e-3));
        vec3 ax = cross(was, now_);
        float axl = length(ax), ca = dot(was, now_);
        if (axl > 1e-4) { ax /= axl; thick = thick * ca + cross(ax, thick) * axl + ax * dot(ax, thick) * (1.0 - ca); }
        moved = root + fly + thick;
      }
    }`;
  return swap(src.replace(OLD, moved), "uniform float uTime;", `uniform float uTime;\n${CLOTH_GLSL}\nuniform vec4 uWxRoot[${MAX}], uWxRun[${MAX}];`);
}

// Flags in the stadium's shell are upright quads of cloth with a glow of
// 0.05. Their tied edge is a fifth of a yard higher than their free edge.
export function findFlags(geo) {
  const P = geo.attributes.position.array, N = geo.attributes.normal.array, F = geo.attributes.aFin.array, C = geo.attributes.color.array;
  const flags = [];
  for (let i = 0; i + 3 < P.length / 3; i++) {
    const o = i * 4;
    if (F[o + 2] !== 4 || Math.abs(F[o + 3] - 0.05) > 0.005 || Math.abs(N[i * 3 + 2]) > 0.2) continue;
    const q = [0, 1, 2, 3].map((k) => [P[(i + k) * 3], P[(i + k) * 3 + 1], P[(i + k) * 3 + 2]]).sort((a, b) => b[2] - a[2]);
    flags.push({ root: q[0], len: Math.hypot(q[1][0] - q[0][0], q[1][1] - q[0][1]), tall: q[0][2] - q[2][2], col: [C[i * 3], C[i * 3 + 1], C[i * 3 + 2]] });
    for (let k = 0; k < 4; k++) P.set(q[0], (i + k) * 3);
    i += 3;
  }
  if (flags.length) geo.attributes.position.needsUpdate = true;
  return flags;
}

// Rippling flags in place of the flat ones.
export function flagGeometry(flags) {
  const pos = [], nor = [], col = [], fin = [], at = [], idx = [], NU = 8, NV = 3;
  flags.forEach((f, n) => {
    const i0 = pos.length / 3;
    for (let v = 0; v <= NV; v++) for (let u = 0; u <= NU; u++) {
      pos.push(f.root[0], f.root[1], f.root[2] - (v / NV) * f.tall);
      nor.push(0, 0, 1); col.push(...f.col); fin.push(1, 0.7, 4, 0.05);
      at.push(u / NU, v / NV, f.len, n * 1.3);
    }
    for (let v = 0; v < NV; v++) for (let u = 0; u < NU; u++) { const k = i0 + v * (NU + 1) + u; idx.push(k, k + 1, k + NU + 2, k, k + NU + 2, k + NU + 1); }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute("aFin", new THREE.Float32BufferAttribute(fin, 4));
  g.setAttribute("aWxFlag", new THREE.Float32BufferAttribute(at, 4));
  g.setIndex(idx);
  return g;
}

export function flagOptions(o, U) {
  return {
    ...o, tag: "shell-flag", uniforms: { ...o.uniforms, uWxWind: U.uWxWind, uWxNow: U.uWxNow },
    vPars: `${o.vPars}\n${CLOTH_GLSL}\nattribute vec4 aWxFlag; uniform float uWxNow;`,
    vMain: `${o.vMain}
    { float t = aWxFlag.x;
      vec3 fly = wxCloth(t, aWxFlag.z, uWxNow, aWxFlag.w + aWxFlag.y, 1.0);
      // High over the stands a flag never hangs quite flat to its pole.
      fly.xy += uWxWind.xy * t * aWxFlag.z * 0.45 * (1.0 - uWxWind.z);
      fly.z = max(fly.z, -0.6 * t * aWxFlag.z) + 0.12 * t * sin(uWxNow * 5.0 + aWxFlag.w);
      vec3 slope = vec3(-uWxWind.y, uWxWind.x, 0.0);
      vWN = normalize(slope + vec3(uWxWind.xy * 0.8 * cos(uWxNow * (3.0 + uWxWind.w * 0.8) - t * 5.2 + aWxFlag.w + aWxFlag.y), 0.35));
      transformed += fly;
      mvPosition = viewMatrix * modelMatrix * vec4(transformed, 1.0);
      gl_Position = projectionMatrix * mvPosition;
    }`,
  };
}

export function createCloth() {
  const vecs = () => Array.from({ length: MAX }, () => new THREE.Vector4(0, 0, 0, 0));
  const U = { uWxWind: { value: new THREE.Vector4(1, 0, 0, 0) }, uWxNow: { value: 0 }, uWxRoot: { value: vecs() }, uWxRun: { value: vecs() } };
  return {
    U,
    tie(items) {
      streamers(items).forEach((s, i) => { U.uWxRoot.value[i].set(...s.root, 1); U.uWxRun.value[i].set(...s.run, 1); });
    },
    blow(now, wind) {
      const x = wind ? wind.x || 0 : 0, y = wind ? wind.y || 0 : 0, sp = Math.hypot(x, y), w = U.uWxWind.value;
      // Hold the last bearing when the wind drops.
      if (sp > 0.2) w.set(x / sp, y / sp, Math.min(1, sp / 4), sp); else { w.z = 0; w.w = 0; }
      U.uWxNow.value = now;
    },
  };
}
