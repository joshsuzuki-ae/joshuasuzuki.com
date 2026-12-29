// For comparison only (index.html?strips, with atlases from strips.py in
// alt/strips/): whole runs of six fans baked into a single card.
import { THREE, dice } from "../../../../render/shared.js";
import { LIGHT_GLSL } from "../../../../render/lighting.js";
import { image, floatTex } from "../load.js";
import { runs, palette } from "../seating.js";
import { COMMON_F } from "../shaders.js";

export async function loadStrips() {
  const at = (f) => new URL(`../alt/strips/${f}`, import.meta.url);
  const [meta, color, shade, mask] = await Promise.all([fetch(at("strips.json")).then((r) => r.json()), image(at("color.webp")), image(at("shade.webp")), image(at("mask.webp"))]);
  return { meta, color, shade, mask };
}

export function createStrips({ light, seats, theme, loaded }) {
  const { meta } = loaded, { K } = meta, rnd = dice(5);
  const A = [], B = [];
  for (const run of runs(seats).list) {
    for (let i = 0; i < run.length; i += K) {
      const part = run.slice(i, i + K), a = seats[part[0]], b = seats[part[part.length - 1]];
      A.push((a.x + b.x) / 2, (a.y + b.y) / 2, a.z, (part.length < K ? part.length / K : 1));
      B.push(seats[part[part.length >> 1]].yaw, (rnd() < 0.6 ? 0 : 3) + Math.floor(rnd() * 3), rnd(), a.away ? 1 : 0);
    }
  }
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0], 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  g.setAttribute("iA", new THREE.InstancedBufferAttribute(new Float32Array(A), 4));
  g.setAttribute("iB", new THREE.InstancedBufferAttribute(new Float32Array(B), 4));
  g.instanceCount = A.length / 4;
  const pal = palette(theme);
  const NA = meta.az.length, NE = meta.el.length;
  const arr = (a) => `float[${a.length}](${a.map((d) => ((d * Math.PI) / 180).toFixed(4)).join(", ")})`;
  const calm = (c) => { const v = new THREE.Vector3(...c); const s = Math.min(1, 0.4 / Math.max(...c)); return v.multiplyScalar(s * 0.85).addScalar(0.02); };
  const U = { ...light.U, tColor: { value: loaded.color }, tShade: { value: loaded.shade }, tMask: { value: loaded.mask }, tRect: { value: floatTex(meta.rects.flat()) },
    uTime: { value: 0 }, uCheer: { value: 0.1 }, uLook: { value: new THREE.Vector4(1, 1.2, 0.4, 0) },
    uTeam: { value: [...pal.home, ...pal.away].map(calm) } };
  const V = (q) => `${q} vec4 vL; ${q} vec3 vV;`;
  const m = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, side: THREE.DoubleSide, alphaToCoverage: true, uniforms: U,
    vertexShader: `
${LIGHT_GLSL}
const float AZ[${NA}] = ${arr(meta.az)}; const float EL[${NE}] = ${arr(meta.el)};
const vec2 AT = vec2(${meta.W}.0, ${meta.H}.0);
uniform sampler2D tRect; uniform float uTime, uCheer;
in vec4 iA, iB; ${V("flat out")} out vec2 vUV; out vec3 vW;
void main(){
  vec3 v = normalize(cameraPosition - iA.xyz - vec3(0, 0, 1));
  float rel = atan(v.y, v.x) - iB.x; rel = atan(sin(rel), cos(rel));
  float fl = rel < 0.0 ? -1.0 : 1.0, az = abs(rel), el = asin(v.z);
  int ia = 0, ie = 0;
  for (int i = 1; i < ${NA}; i++) if (az > 0.5 * (AZ[i - 1] + AZ[i])) ia = i;
  for (int i = 1; i < ${NE}; i++) if (el > 0.5 * (EL[i - 1] + EL[i])) ie = i;
  int grp = uCheer > 0.25 + iB.z * 0.5 ? 6 + int(iB.y) % 3 : int(iB.y);
  int r = (grp * ${NE} + ie) * ${NA} + ia;
  vec4 R = texelFetch(tRect, ivec2(r * 2, 0), 0), Q = texelFetch(tRect, ivec2(r * 2 + 1, 0), 0);
  vec2 q = Q.xy + Q.zw * position.xy;
  // The strip stays pinned to its row: it leans back to face the eye but keeps the row's direction.
  vec3 along = vec3(-sin(iB.x), cos(iB.x), 0.0);
  vec3 vc = normalize(vec3(cos(iB.x) * cos(AZ[ia]) + along.x * sin(AZ[ia]) * fl, sin(iB.x) * cos(AZ[ia]) + along.y * sin(AZ[ia]) * fl, 0.0) * cos(EL[ie]) + vec3(0, 0, sin(EL[ie])));
  vec3 rt = normalize(cross(vec3(0, 0, 1), vc)), up = cross(vc, rt);
  // Undo the foreshortening so the projected strip lands on the row plane.
  vec3 fn = vec3(cos(iB.x), sin(iB.x), 0.0);
  vec3 off = rt * q.x * fl * iA.w + up * q.y;
  off -= fn * dot(off, fn) / dot(fn, vc) * vc;
  vec3 w = iA.xyz + off + vec3(0, 0, (grp >= 6 ? 0.05 : 0.01) * sin(uTime * (grp >= 6 ? 9.0 : 1.5) + iB.z * 60.0) * position.y);
  vUV = (R.xy + vec2(position.x, 1.0 - position.y) * R.zw) / AT;
  vec3 L = vec3(dot(uSunDir, rt) * fl, dot(uSunDir, up), dot(uSunDir, vc));
  vL = vec4(L, gxBaked(iA.xyz + vec3(0, 0, 1.4), vec3(0.0)));
  vV = vec3(vc.z, iB.w, dot(uSunDir, fn));
  vW = w; gl_Position = projectionMatrix * viewMatrix * vec4(w + v * 0.3, 1.0);
}` ,
    fragmentShader: `
${COMMON_F}
uniform sampler2D tColor, tShade, tMask; uniform vec3 uTeam[4];
${V("flat in")} in vec2 vUV; in vec3 vW; out vec4 outC;
void main(){
  vec3 c0 = texture(tColor, vUV).rgb, s = texture(tShade, vUV).rgb, mk = texture(tMask, vUV).rgb;
  int t = vV.y > 0.5 ? 2 : 0;
  vec3 alb = c0 * c0 + (uTeam[t] * mk.r + uTeam[t + 1] * mk.g * vec3(0.8)) / 0.75;
  vec2 e = s.rg * 2.0 - 1.0; vec3 n = normalize(vec3(e, sqrt(max(0.02, 1.0 - dot(e, e)))));
  // Light in the strip's own frame.
  float nl = dot(n, vL.xyz), diff = clamp((nl + 0.18) / 1.18, 0.0, 1.0), self = smoothstep(0.15, 0.85, s.b);
  vec3 Ls = uSunCol * 0.3183 * vL.w;
  float nz = n.y * sqrt(1.0 - vV.x * vV.x) + n.z * vV.x;
  float back = clamp(-vL.z, 0.0, 1.0), e1 = 1.0 - n.z;
  vec3 c = alb * (Ls * diff * mix(0.3, 1.0, self) + (uSkyAvg * (0.8 + 0.4 * nz) * uLook.y + Ls * 0.05) * (0.1 + 0.95 * s.b));
  c += (alb * 0.8 + 0.03) * Ls * e1 * e1 * e1 * back * back * uLook.z;
  float a = clamp((mk.b * 1.2 - 0.5) / 0.6 + 0.5, 0.0, 1.0);
  if (a < 0.08) discard;
  outC = vec4(gxAir(c, vW), a);
}` });
  const mesh = new THREE.Mesh(g, m);
  mesh.frustumCulled = false; mesh.renderOrder = 4;
  return { mesh, count: g.instanceCount, stats: { strips: g.instanceCount, triangles: g.instanceCount * 2 }, update(now, cheer) { U.uTime.value = now; U.uCheer.value = cheer; } };
}
