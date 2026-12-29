// Impostors: distant people as camera-facing cards showing the nearest of
// eight baked views, lit through baked normals by the scene's own light.
import { THREE } from "../../../render/shared.js";
import { editLast } from "../../../render/lighting.js";
import { createTable } from "./materials.js";

export function createCards(light, sheet, list, pal, NS) {
  const people = list.filter((it) => sheet.figs[it.fig]);
  const n = people.length;
  // Plain indexed quads: three uploads attribute buffers before
  // onBeforeRender but reads the index afterwards.
  const g = new THREE.BufferGeometry(), corners = [[-0.5, 0], [0.5, 0], [0.5, 1], [-0.5, 1]];
  const P = new Float32Array(n * 12), N = new Float32Array(n * 12), A = new Float32Array(n * 4);
  for (let i = 0; i < n * 4; i++) { P.set([...corners[i % 4], 0], i * 3); N[i * 3 + 2] = 1; A[i] = i >> 2; }
  g.setAttribute("position", new THREE.BufferAttribute(P, 3));
  g.setAttribute("normal", new THREE.BufferAttribute(N, 3));
  g.setAttribute("aCard", new THREE.BufferAttribute(A, 1));
  const index = new THREE.BufferAttribute(new Uint16Array(Math.max(1, n) * 6), 1).setUsage(THREE.DynamicDrawUsage);
  g.setIndex(index);
  g.setDrawRange(0, 0);
  const table = createTable(Math.max(1, n), 3);
  people.forEach((it, i) => {
    const [at, a, b, c, fx, fy] = sheet.figs[it.fig], cs = Math.cos(it.yaw), sn = Math.sin(it.yaw);
    it.cardAt = i;
    table.set(i, it.x + (cs * fx - sn * fy) * it.k, it.y + (sn * fx + cs * fy) * it.k, it.z, it.k, it.yaw, at, 0, 0, it.id * NS + a, it.id * NS + b, it.id * NS + c, 0);
  });
  const { cols, rows, views, span, aspect, base, height } = sheet;
  const m = new THREE.MeshStandardMaterial({ roughness: 0.8, alphaToCoverage: true });
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace("#include <beginnormal_vertex>", `#include <beginnormal_vertex>
      int ci = int(aCard + 0.5);
      vec4 ca = tCardsAt(ci, 0), cb = tCardsAt(ci, 1);
      vec2 toCam = normalize(cameraPosition.xy - ca.xy + 1e-4);
      vec2 right = vec2(-toCam.y, toCam.x);
      vRight = vec4(right, toCam);
      objectNormal = vec3(toCam, 0.0);`).replace("#include <begin_vertex>", `
      vec3 transformed = ca.xyz + vec3(right * position.x * ${(span * aspect).toFixed(4)}, ${base.toFixed(3)} + position.y * ${span.toFixed(3)}) * ca.w;
      transformed.xy += toCam * 0.1;`);
  };
  light.shade(m, {
    tag: "xs-cards",
    uniforms: { uToward: light.U.uSunDir, tSheet: { value: sheet.map }, tPal: { value: pal.tex }, tCards: { value: table.tex } },
    vPars: `attribute float aCard; uniform vec3 uToward; ${pal.glsl("tPal")} ${table.glsl("tCards")}
      varying vec2 vUv; varying vec4 vRight; varying vec3 vG0, vG1, vG2, vLook;`,
    vMain: `float rel = atan(toCam.y, toCam.x) - cb.x;
      float cell = cb.y + mod(floor(rel / ${(Math.PI * 2 / views).toFixed(6)} + 0.5), ${views}.0);
      vec2 corner = vec2(mod(cell, ${cols}.0), floor(cell / ${cols}.0 + 0.001));
      vUv = (corner + vec2(position.x + 0.5, 1.0 - position.y)) / vec2(${cols}.0, ${rows * 3}.0);
      vec4 cc3 = tCardsAt(ci, 2);
      vG0 = tPalAt(int(cc3.x + 0.5), 0).rgb; vG1 = tPalAt(int(cc3.y + 0.5), 0).rgb; vG2 = tPalAt(int(cc3.z + 0.5), 0).rgb;
      vLook = ca.xyz + vec3(0.0, 0.0, 1.2) + uToward * 0.9;`,
    fPars: "uniform sampler2D tSheet; varying vec2 vUv; varying vec4 vRight; varying vec3 vG0, vG1, vG2, vLook;",
    color: `vec3 s0 = texture2D(tSheet, vUv).rgb;
      vec2 tx = dFdx(vUv) * ${(height * 3).toFixed(1)}, ty = dFdy(vUv) * ${(height * 3).toFixed(1)};
      float lod = max(0.0, 0.5 * log2(max(dot(tx, tx), dot(ty, ty))));
      float cov = s0.b * (1.0 + lod * 0.35);
      float alpha = clamp((cov - 0.42) / max(fwidth(cov), 0.08) + 0.5, 0.0, 1.0);
      if (alpha < 0.02) discard;
      diffuseColor.a = alpha;
      vec3 wts = texture2D(tSheet, vUv + vec2(0.0, 1.0 / 3.0)).rgb;
      float cshade = texture2D(tSheet, vUv + vec2(0.0, 2.0 / 3.0)).r * 1.25;
      float tinted = min(1.0, wts.r + wts.g + wts.b);
      // Fixed darks are folded into the shade of an untinted white.
      vec3 cc = vG0 * wts.r + vG1 * wts.g + vG2 * wts.b + vec3(0.62, 0.62, 0.6) * (1.0 - tinted);
      float lit = mix(0.85, min(cshade, 1.2), tinted);
      diffuseColor.rgb = cc * (cshade / lit) * (0.45 + 0.55 * lit);`,
    surface: "gxAo = clamp(lit, 0.0, 1.0);",
    normal: `vec2 nxy = s0.rg * 2.0 - 1.0;
      vec3 wn = normalize(vec3(vRight.xy * nxy.x + vRight.zw * sqrt(max(0.0, 1.0 - dot(nxy, nxy))), nxy.y));
      normal = normalize((viewMatrix * vec4(wn, 0.0)).xyz);`,
  });
  // The figure's own mesh is in the baked shadow map; look past it.
  editLast(m, "past", (f) => f.replace("gxBaked(vGxW, gn)", "gxBaked(vLook, vec3(0.0))"));

  const mesh = new THREE.Mesh(g, m);
  mesh.name = "sideline impostors";
  mesh.frustumCulled = false;
  mesh.renderOrder = 2.8;
  const api = {
    mesh, drawn: 0,
    write() {
      let k = 0;
      for (const it of people) if (it.level === 3) { const v = it.cardAt * 4; index.array.set([v, v + 1, v + 2, v, v + 2, v + 3], k++ * 6); }
      g.setDrawRange(0, k * 6);
      index.needsUpdate = true;
      api.drawn = k * 2;
    },
    dispose() { table.tex.dispose(); },
  };
  return api;
}
