// Cloth in the wind: the streamers on the goal posts and the flags over
// the end stands. They follow clothAt() in js/gameday/atmosphere.js: from
// about 8 mph cloth stands straight out downwind, and waves faster the
// harder it blows.
import { THREE, CENTER_X, MID_Y } from "../render/shared.js";
import { swap, num, v3 } from "./glsl.js";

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
uniform vec4 uWxWind;  // way x, way y, how far cloth lifts (0..1), speed
uniform vec4 uWxWave;  // flutter phase, gust 0..1, seconds
// Offset from its tie of a point 'along' a cloth. 'across' shifts the
// waves over its width, and 'least' is how far it stands out in calm air.
vec3 wxCloth(float along, float len, float phase, float quick, float across, float least){
  float lift = clamp(uWxWind.z * (0.82 + 0.36 * uWxWave.y), 0.0, 1.0);
  float out_ = max(lift, least);
  // The cloth keeps its length as it swings up, and sags in a curve.
  float ang = mix(1.45, 0.06, out_) + (1.0 - out_) * 0.35 * (along - 0.5);
  float d = along * len;
  float ph = uWxWave.x * quick + phase + across * 1.4;
  // Past the speed that lifts it, harder wind whips the cloth harder.
  float hard = clamp((uWxWind.w - 4.0) / 7.0, 0.0, 1.0);
  float amp = len * (0.35 + 0.75 * lift) * (1.0 + 0.15 * hard * (0.7 + 0.6 * uWxWave.y)) * along * (0.6 + 0.4 * along);
  // A skewed wave, steep on one face, snaps as it runs off the end.
  float w1 = ph - along * 6.5;
  float snap = sin(w1 + 0.45 * sin(w1));
  float wave = (snap * 0.1 + sin(ph * 1.7 - along * 11.5 + 1.3) * 0.04 + sin(ph * 2.9 - along * 17.0) * (0.015 + 0.01 * hard)) * amp;
  float bob = (sin(ph * 0.8 - along * 5.0 + 2.0) * 0.05 + sin(ph * 1.9 - along * 8.0) * (0.02 + 0.005 * hard)) * amp * (0.4 + lift);
  vec2 side = vec2(-uWxWind.y, uWxWind.x);
  return vec3(uWxWind.xy * d * cos(ang) * (0.97 - 0.02 * hard * along) + side * wave, -d * sin(ang) * 0.95 + bob);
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
        vec3 fly = wxCloth(t, len, float(best) * 1.7, 1.4, 0.0, 0.0);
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

const KINDS = { flag: 0, streamer: 1, banner: 2 };

// Rippling cloth in place of flat quads. Each is { root, len, tall, col }
// and may have `trim`, a second color, and `kind`.
export function flagGeometry(flags) {
  const pos = [], nor = [], col = [], trim = [], at = [], how = [], idx = [];
  flags.forEach((f, n) => {
    const kind = KINDS[f.kind] ?? 0, banner = kind === 2, streamer = kind === 1;
    const NU = banner ? 10 : f.len > f.tall * 2.2 ? 24 : 18, NV = banner ? 5 : streamer ? 2 : 8;
    const tall = streamer ? Math.min(f.tall, f.len * 0.25) : f.tall;
    const l = f.col[0] * 0.3 + f.col[1] * 0.6 + f.col[2] * 0.1;
    const near = f.trim && Math.abs(f.trim[0] - f.col[0]) + Math.abs(f.trim[1] - f.col[1]) + Math.abs(f.trim[2] - f.col[2]) < 0.15;
    const second = (near ? null : f.trim) || (l > 0.35 ? f.col.map((c) => c * 0.25) : [0.62, 0.62, 0.6]);
    const style = f.trim || f.kind ? (streamer ? 0 : banner ? 3 : 1 + (n % 2)) : n % 3 === 2 ? 0 : 1 + (n % 2);
    // A banner hangs across the way to midfield.
    const to = Math.atan2(MID_Y - f.root[1], CENTER_X - f.root[0]);
    const i0 = pos.length / 3;
    for (let v = 0; v <= NV; v++) for (let u = 0; u <= NU; u++) {
      const a = u / NU, b = v / NV;
      const taper = streamer ? 0.5 + (b - 0.5) * (1 - 0.75 * a) : b;
      pos.push(f.root[0], f.root[1], f.root[2] - taper * tall);
      nor.push(0, 0, 1); col.push(...f.col); trim.push(...second);
      at.push(a, b, f.len, n * 1.3);
      how.push(kind, style, tall, to);
    }
    for (let v = 0; v < NV; v++) for (let u = 0; u < NU; u++) { const k = i0 + v * (NU + 1) + u; idx.push(k, k + 1, k + NU + 2, k, k + NU + 2, k + NU + 1); }
  });
  const g = new THREE.BufferGeometry();
  const put = (name, a, k) => g.setAttribute(name, new THREE.Float32BufferAttribute(a, k));
  put("position", pos, 3); put("normal", nor, 3); put("color", col, 3); put("aWxTrim", trim, 3); put("aWxFlag", at, 4); put("aWxKind", how, 4);
  g.setIndex(idx);
  g.userData.freeAfterUpload = true;
  return g;
}

// Options for light.std() that fly the cloth flagGeometry() makes.
// `L` is the weather look, whose light the cloth takes.
export function flagOptions(U, L = {}, st = {}) {
  const night = !!L.night;
  return {
    tag: "shell-flag", weather: "own", role: "prop", vision: false, ...(night ? { flood: 0 } : {}),
    uniforms: { uWxWind: U.uWxWind, uWxWave: U.uWxWave },
    vPars: `${CLOTH_GLSL}
attribute vec4 aWxFlag; attribute vec4 aWxKind; attribute vec3 aWxTrim;
varying vec3 vWxN; varying vec3 vWxTrim; varying vec4 vWxAt; varying vec2 vWxFold;
vec3 wxSheet(float a, float b){
  float len = aWxFlag.z, ph = aWxFlag.w, kind = aWxKind.x;
  if (kind > 1.5) {
    // Hung from its top edge: the hem swings downwind and ripples.
    vec2 face = vec2(cos(aWxKind.w), sin(aWxKind.w)), run = vec2(-face.y, face.x);
    float lift = uWxWind.z * (0.7 + 0.6 * uWxWave.y), hang = b * aWxKind.z;
    float rip = sin(uWxWave.x * 0.9 - a * 7.0 + ph + b * 2.0) * 0.06 * aWxKind.z * b * (0.3 + lift);
    return vec3(run * (a - 0.5) * len + uWxWind.xy * hang * 0.45 * lift + face * rip, hang * 0.12 * lift);
  }
  // High over the stands a flag never hangs quite flat to its pole.
  // Long pennants carry more waves along their length.
  float tall = aWxKind.z, hard = clamp((uWxWind.w - 4.0) / 7.0, 0.0, 1.0);
  float reach = clamp(len / max(tall, 0.1) / 1.5, 1.0, 2.5);
  vec3 o = wxCloth(a, len, ph, kind > 0.5 ? 1.4 : 1.0, b * 1.2, 0.4);
  vec2 side = vec2(-uWxWind.y, uWxWind.x);
  // A long pennant swings less for its length than a flag does.
  o.xy -= side * dot(o.xy, side) * (1.0 - 1.0 / sqrt(reach));
  float t = uWxWave.x + ph;
  // Folds run slantwise from the hoist, and the free edge twists and cracks.
  float fold = sin(t * 1.6 - a * 9.0 * min(reach, 1.6) + b * 3.2) * 0.1 * tall * a * (0.3 + hard);
  float twist = (sin(t * 0.9 - a * 3.0) * 0.2 + sin(t * 2.3 - a * 7.0) * 0.1) * (b - 0.5) * tall * a * a * (0.4 + hard);
  float crack = sin(t * 3.1 - a * 14.0 * min(reach, 1.4) + b * 4.0) * 0.05 * tall * a * a * a * hard;
  o.xy += side * (fold + twist + crack);
  o.z += sin(t * 1.3 - a * 4.0 + b) * 0.03 * tall * a * a * hard;
  return o;
}`,
    vMain: `{
      vec2 q = aWxFlag.xy;
      vec3 here = wxSheet(q.x, q.y);
      vec3 du = wxSheet(q.x + 0.04, q.y) - here;
      vec3 dv = wxSheet(q.x, q.y + 0.1) - here - vec3(0.0, 0.0, 0.1 * aWxKind.z);
      vec3 nn = cross(du, dv);
      vWxN = dot(nn, nn) > 1e-10 ? normalize(nn) : vec3(-uWxWind.y, uWxWind.x, 0.0);
      vWxTrim = aWxTrim;
      vWxAt = vec4(q, aWxKind.y, aWxFlag.z / max(aWxKind.z, 0.01));
      vWxFold = vec2(aWxFlag.w, aWxKind.x > 1.5 ? 0.0 : 1.0);
      transformed += here;
      mvPosition = viewMatrix * modelMatrix * vec4(transformed, 1.0);
      gl_Position = projectionMatrix * mvPosition;
    }`,
    fPars: `varying vec3 vWxN; varying vec3 vWxTrim; varying vec4 vWxAt; varying vec2 vWxFold;
uniform vec4 uWxWind; uniform vec4 uWxWave;
// Light and dark of the folds running down the cloth, -1..1.
float wxFolds(){
  vec2 q = clamp(vWxAt.xy, 0.0, 1.0);
  float reach = clamp(vWxAt.w / 1.5, 1.0, 2.5), t = uWxWave.x + vWxFold.x;
  float hard = clamp((uWxWind.w - 4.0) / 7.0, 0.0, 1.0);
  float w1 = t - q.x * 6.5 + q.y * 1.68;
  float f = cos(w1 + 0.45 * sin(w1)) * 0.6 + cos(t * 1.6 - q.x * 9.0 * reach + q.y * 3.2) * 0.4;
  return f * smoothstep(0.0, 0.5, q.x) * (0.45 + 0.55 * hard) * clamp(vWxFold.y, 0.0, 1.0);
}`,
    color: `{
      vec2 q = vWxAt.xy; float st = floor(vWxAt.z + 0.5), e = max(fwidth(q.y), 0.004), m = 0.0;
      if (st == 1.0) m = 1.0 - smoothstep(0.16 - e, 0.16 + e, abs(q.y - 0.5));
      else if (st == 2.0) m = max(1.0 - smoothstep(0.05 - e, 0.05 + e, abs(abs(q.y - 0.5) - 0.3)), 1.0 - smoothstep(0.22 - e, 0.22 + e, q.x));
      else if (st == 3.0) m = 1.0 - smoothstep(0.04 - e, 0.04 + e, abs(max(abs(q.x - 0.5), abs(q.y - 0.5)) - 0.4));
      diffuseColor.rgb = mix(diffuseColor.rgb, vWxTrim, m) * (1.0 + 0.35 * wxFolds());
    }`,
    surface: `totalEmissiveRadiance += diffuseColor.rgb * ${night ? "0.02" : "0.16"};`,
    normal: `{ vec3 wn = normalize(vWxN);
      if (dot(wn, cameraPosition - vGxW) < 0.0) wn = -wn;
      normal = normalize((viewMatrix * vec4(wn, 0.0)).xyz); }`,
    light: night
      ? `{ // Floodlight spills up out of the bowl onto the face turned to it,
      // and a little comes through the cloth from behind.
      vec3 toBowl = vec3(${num(CENTER_X)}, ${num(MID_Y)}, 10.0) - vGxW;
      toBowl /= max(length(toBowl), 1.0);
      float face = dot(gwn, toBowl);
      float spill = 0.35 + 0.75 * saturate(face * 0.8 + 0.3) + 0.3 * saturate(-face);
      spill *= 1.0 - 0.35 * clamp(1.0 - vWxAt.y, 0.0, 1.0);
      reflectedLight.directDiffuse *= 0.35;
      reflectedLight.directSpecular *= 0.3;
      reflectedLight.indirectDiffuse = reflectedLight.indirectDiffuse * 0.6 + diffuseColor.rgb * ${v3(L.stands || [1.7, 1.8, 2.15], 0.1)} * spill; }`
      // Thin cloth lets light through from behind.
      : `{ float back = saturate(-dot(gwn, uSunDir));
      reflectedLight.directDiffuse += diffuseColor.rgb * uSunCol * (0.3183 * (0.12 + 0.6 * back) * gxSun); }`,
  };
}

export function createCloth() {
  const vecs = () => Array.from({ length: MAX }, () => new THREE.Vector4(0, 0, 0, 0));
  const U = { uWxWind: { value: new THREE.Vector4(1, 0, 0, 0) }, uWxWave: { value: new THREE.Vector4(0, 0.5, 0, 0) }, uWxRoot: { value: vecs() }, uWxRun: { value: vecs() } };
  let last = null;
  return {
    U,
    tie(items) {
      streamers(items).forEach((s, i) => { U.uWxRoot.value[i].set(...s.root, 1); U.uWxRun.value[i].set(...s.run, 1); });
    },
    blow(now, wind) {
      const x = wind ? wind.x || 0 : 0, y = wind ? wind.y || 0 : 0, sp = Math.hypot(x, y), w = U.uWxWind.value, v = U.uWxWave.value;
      // Hold the last bearing when the wind drops.
      if (sp > 0.2) w.set(x / sp, y / sp, Math.min(1, sp / 4), sp); else { w.z = 0; w.w = 0; }
      // The same gusts surfaces feel (inputs.js).
      const gust = sp > 0.2 ? Math.min(1, Math.max(0, 0.5 + 0.3 * Math.sin(now * 0.7) + 0.2 * Math.sin(now * 1.9 + 1.3))) : 0.5;
      const dt = last === null ? 0 : Math.max(-0.1, Math.min(0.1, now - last));
      last = now;
      // Phase adds up, so a change of wind never jumps the cloth.
      v.x = (v.x + dt * (3 + sp * 0.8) * (0.8 + 0.4 * gust)) % (Math.PI * 2000);
      v.y = gust; v.z = now % 3600;
    },
  };
}

// Something more to draw in the wind, or null (effects.js).
export const effect = (ctx) => null;
