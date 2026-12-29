// A stadium modeled and lit in Blender. Drop-in for render/stadium.js:
//   const loaded = await loadStadium();
//   const stadium = createStadium({ light, assets, theme, snap, loaded });
// One palette material draws the whole shell. Its indirect light comes
// from a lightmap baked in Cycles; the sun's shadows come from the
// renderer's own stadium shadow map. Modeling and baking scripts live
// with the exploration notes.
import { THREE, BAKED_SHADOW, lin, mix3 } from "../../render/shared.js";
import { editLast } from "../../render/lighting.js";
import { surfaceMaterial } from "../../render/stadium.js";
import { paintSigns } from "./signs.js";
import { readStadiumGlb } from "./glb.js";
import { ledMaterial, glassMaterial, railMaterial } from "./card-materials.js";

export { BOWL, PERIMETER, at } from "../../render/stadium-build.js";

const url = (name) => new URL(`./assets/${name}`, import.meta.url).href;

async function bitmap(name) {
  const res = await fetch(url(name));
  if (!res.ok) throw new Error(`${name}: ${res.status}`);
  return createImageBitmap(await res.blob(), { colorSpaceConversion: "none", premultiplyAlpha: "none" });
}

function flat(bmp) {
  const t = new THREE.Texture(bmp);
  t.flipY = false;
  t.generateMipmaps = false;
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

function layers(bmp, aniso) {
  const n = bmp.width, cv = document.createElement("canvas");
  cv.width = n; cv.height = bmp.height;
  const g = cv.getContext("2d", { willReadFrequently: true });
  g.drawImage(bmp, 0, 0);
  const t = new THREE.DataArrayTexture(new Uint8Array(g.getImageData(0, 0, n, bmp.height).data.buffer), n, n, bmp.height / n);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = aniso;
  t.needsUpdate = true;
  bmp.close();
  return t;
}

const decoder = (m) => Float32Array.from({ length: 256 }, (_, i) => Math.pow(i / 255, m.gamma) * m.range);

function readSeats(glb) {
  const S = glb.meta.seats, dec = decoder(glb.meta);
  const P = glb.get(S.pos), Y = glb.get(S.yaw), I = glb.get(S.info), A = glb.get(S.amb), V = glb.get(S.sun);
  const k = S.span / 65535;
  return Array.from(Y, (yaw, i) => {
    const f = I[i * 4 + 3];
    return {
      x: S.lo[0] + P[i * 3] * k, y: S.lo[1] + P[i * 3 + 1] * k, z: S.lo[2] + P[i * 3 + 2] * k,
      yaw: (yaw / 65535) * Math.PI * 2, sky: A[i * 4 + 3] / 255,
      section: I[i * 4] * 256 + I[i * 4 + 1], row: I[i * 4 + 2], upper: !!(f & 8),
      sun: V[i] / 255, amb: [dec[A[i * 4]], dec[A[i * 4 + 1]], dec[A[i * 4 + 2]]],
      away: !!(f & 1), club: !!(f & 2), stand: !!(f & 4),
    };
  });
}

// `compare` loads the bake that also holds direct sun (for mode "baked").
export async function loadStadium({ aniso = 8, compare = false } = {}) {
  const [glb, light, aux, alb, nrm] = await Promise.all([
    readStadiumGlb(url("stadium.glb.gz")), bitmap("stadium-light.jpg"), bitmap(compare ? "stadium-compare.jpg" : "stadium-ao.jpg"),
    bitmap("surfaces.jpg"), bitmap("surfaces-nrm.jpg"),
  ]);
  return { glb, seats: readSeats(glb), light: flat(light), aux: flat(aux), auxRgb: compare, alb: layers(alb, aniso), nrm: layers(nrm, Math.min(aniso, 4)) };
}

function palette(meta, theme) {
  const team = [null, lin(theme.home.primary), lin(theme.home.secondary || "#999999"), lin(theme.away.primary)];
  return meta.palette.map((m) => {
    let c = m.col;
    if (m.tint) { const base = mix3(team[m.tint], [m.greyv, m.greyv, m.greyv], m.grey); c = c.map((v, i) => v * base[i]); }
    return new THREE.Vector4(c[0], c[1], c[2], m.glow);
  });
}

const LIGHT_DECODE = (m) => `vec3 DEC(vec3 c){ return pow(c, vec3(${m.gamma.toFixed(2)})) * ${m.range.toFixed(3)}; }`;

// mode "hybrid": baked bounce light, sun from the renderer's shadow map.
// mode "baked": the sun's direct light read from the bake as well.
// mode "plain": the renderer's image-based light, with only the baked
// occlusion standing in for the ambient occlusion a hand-built stadium has.
function shellMaterial(light, assets, L, U) {
  const m = L.glb.meta, n = m.palette.length;
  return light.shade(new THREE.MeshStandardMaterial({ roughness: 0.8 }), {
    tag: "stadium-shell", vision: false,
    uniforms: { ...U, tLight: { value: L.light }, tAux: { value: L.aux }, tAlb: { value: L.alb }, tNrm: { value: L.nrm }, tN: { value: assets.noise } },
    vPars: `attribute vec2 aLm; attribute float aSurf; attribute vec4 aLight;
      uniform vec4 uCol[${n}]; uniform vec4 uFin[${n}];
      varying vec2 vLm; varying vec3 vWN; varying vec4 vPt; varying vec4 vPal; flat varying vec4 vFin;`,
    vMain: `{ int i = int(aSurf + 0.5); vPal = uCol[i]; vFin = uFin[i];
      vLm = aLm; vWN = mat3(modelMatrix) * objectNormal; vPt = aLight; }`,
    fPars: `precision highp sampler2DArray;
      uniform sampler2D tLight, tAux, tN; uniform sampler2DArray tAlb, tNrm; uniform vec4 uTune; uniform float uMode;
      varying vec2 vLm; varying vec3 vWN; varying vec4 vPt; varying vec4 vPal; flat varying vec4 vFin;
      vec2 gUv, gSlope = vec2(0.0); float gRough = 0.0, gMetal = 0.0, gOcc = 1.0, gSunB = 0.0; vec3 gGi;
      ${LIGHT_DECODE(m)}
      // Distance round the bowl, to the viewer's right, at this depth.
      float bowlU(vec2 w){
        vec2 p = w - vec2(26.6667, 50.0), c = vec2(15.6667, 50.0);
        vec2 o = max(abs(p) - c, 0.0); float r = 24.0;
        float qx = 2.0 * c.x, qy = 2.0 * c.y, R = r + (length(o) - r) * 0.8;
        float a;
        if (o.x > 0.0 && o.y > 0.0) { float ang = atan(p.y - sign(p.y) * c.y, p.x - sign(p.x) * c.x); a = ang < 0.0 ? ang + 6.2831853 : ang; }
        else a = o.x > 0.0 ? (p.x > 0.0 ? 0.0 : 3.14159265) : (p.y > 0.0 ? 1.5707963 : 4.712389);
        float arc = a * R;
        float st = p.x > 0.0 ? p.y + c.y : qy + (c.y - p.y);
        if (p.y > c.y && o.x > 0.0) st = p.x > 0.0 ? qy : qy + qx; else if (p.y < -c.y && o.x > 0.0) st = p.x < 0.0 ? 2.0 * qy + qx : 2.0 * qy + 2.0 * qx;
        else if (o.x == 0.0) st = p.y > 0.0 ? qy + c.x - p.x : 2.0 * qy + qx + p.x + c.x;
        return st + arc;
      }
      vec3 glowOf(float g, float layer, float nz, vec3 c){ if (int(layer + 0.5) == 11) return nz > 0.3 ? vec3(0.0) : c * g * (uSkyAvg * 1.6 + uSunCol * 0.08); return c * g; }
      float sH(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
      float seam(float v, float per, float w, float px){ float d = abs(fract(v / per + 0.5) - 0.5) * per; return (1.0 - smoothstep(w, w + px, d)) * min(1.0, (2.0 * w + 0.5 * px) / px); }
      float fadeK(float per, float px){ return 1.0 - smoothstep(0.15, 0.6, px / per); }`,
    color: `{
      int k = int(floor(vFin.x + 0.5));
      vec3 c = vPal.rgb; gRough = vFin.y; gMetal = vFin.z;
      vec3 wn = normalize(vWN);
      vec2 uv;
      if (abs(wn.z) > 0.8) uv = vGxW.xy;
      else {
        vec2 T = normalize(vec2(-wn.y, wn.x));
        vec2 rel = vGxW.xy - vec2(26.6667, 50.0), dir = normalize(sign(rel) * max(abs(rel) - vec2(15.6667, 50.0), 0.0) + 1e-5);
        float across = length(wn.xy);
        uv = vec2(abs(dot(wn.xy / across, dir)) > 0.97 ? bowlU(vGxW.xy) * sign(dot(wn.xy, dir)) : dot(vGxW.xy, T), vGxW.z / max(across, 0.6));
      }
      gUv = uv;
      vec2 dx = dFdx(uv), dy = dFdy(uv); float px = max(length(fwidth(uv)), 1e-4);
      vec4 mac = textureGrad(tN, uv / 43.0, dx / 43.0, dy / 43.0);
      float wall = 1.0 - step(0.7, abs(vWN.z));
      if (k >= 0 && k < 8) {
        float tl = vFin.w; vec2 q = vec2(uv.x, -uv.y) / tl, gx = vec2(dx.x, -dx.y) / tl, gy = vec2(dy.x, -dy.y) / tl;
        vec3 a = textureGrad(tAlb, vec3(q, float(k)), gx, gy).rgb * 1.41421; a *= a;
        vec3 b = textureGrad(tNrm, vec3(q, float(k)), gx, gy).rgb;
        if (k < 2) a = 1.0 + (a - 1.0) * 1.6;
        c *= a * (0.86 + 0.28 * mac.r);
        if (k < 3) {
          float st = textureGrad(tN, uv / vec2(4.0, 34.0), dx / vec2(4.0, 34.0), dy / vec2(4.0, 34.0)).g;
          c *= mix(1.0, 0.86 + 0.26 * st, wall);
          if (k == 0) c *= 1.0 - 0.22 * wall * max(seam(uv.x, 3.6, 0.012, px), seam(uv.y, 2.4, 0.012, px));
        }
        gSlope = (b.rg * 2.0 - 1.0) * 1.1; gRough = clamp(gRough + (b.b - 0.5) * 0.8, 0.1, 1.0);
      } else if (k == 10) {
        float per = 0.62, f = fract(uv.x / per), v = 0.85 * fadeK(per * 1.2, px);
        float gap = smoothstep(0.04, 0.14, f) * (1.0 - smoothstep(0.86, 0.96, f));
        c *= mix(0.85, mix(0.28, 1.0, gap) * (0.88 + 0.24 * sH(vec2(floor(uv.x / per), 3.0))), v);
        gSlope.x = (f - 0.5) * 0.7 * v;
      } else if (k == 11) {
        float per = 6.5, f = fract(uv.x / per);
        c *= (0.9 + 0.12 * sin(f * 3.1416)) * (1.0 - 0.2 * seam(uv.x, per, 0.05, px)) * (0.94 + 0.12 * mac.g);
      } else if (k == 12) {
        vec2 per = vec2(1.8, 3.0);
        c *= (0.93 + 0.12 * sH(floor(uv / per))) * (1.0 - 0.45 * max(seam(uv.x, per.x, 0.012, px), seam(uv.y, per.y, 0.012, px)));
      } else if (k == 13) {
        float per = 0.3, f = fract(uv.y / per), v = fadeK(per, px);
        c *= mix(0.8, mix(0.35, 1.2, smoothstep(0.1, 0.6, f)), v); gSlope.y = 0.5 * v;
        c *= 1.0 - 0.3 * seam(uv.x, 3.0, 0.04, px);
      } else if (k == 14) {
        float per = 0.6, v = fadeK(per, px);
        gSlope.x = sin(uv.x / per * 6.2832) * 0.35 * v;
        c *= (0.92 + 0.16 * mac.g) * mix(1.0, 0.8 + 0.3 * sin(uv.x / per * 6.2832), v);
      } else if (k == 15) {
        vec2 per = vec2(3.0, 4.0); vec2 f = fract(uv / per); float h = sH(floor(uv / per) + floor(vGxW.xy / 20.0));
        float win = step(0.15, f.x) * step(0.25, f.y); float v = fadeK(4.0, px);
        c = mix(c, mix(vec3(0.12, 0.14, 0.17), vec3(0.3, 0.34, 0.4), h * 0.6 + 0.4 * step(0.5, mac.g)), mix(0.55, win * 0.8, v));
        gRough = 0.5; gMetal = 0.2;
      } else c *= 0.95 + 0.1 * mac.g;
      diffuseColor.rgb = c;
    }`,
    surface: `{
      roughnessFactor = gRough;
      // Fabric passes daylight through; everything else with a glow is a lamp.
      totalEmissiveRadiance += glowOf(vPal.a, vFin.x, vWN.z, diffuseColor.rgb);
      if (vPt.a > 0.5) { gGi = DEC(vPt.rgb); gOcc = clamp(dot(gGi, vec3(0.3, 0.6, 0.1)) * 4.0, 0.3, 1.0); }
      else { gGi = DEC(texture2D(tLight, vLm).rgb); vec2 ax = texture2D(tAux, vLm).${L.auxRgb ? "rg" : "rr"}; gOcc = ax.y; gSunB = ax.x * ${m.sunMax.toFixed(4)}; }
      gxAo = gOcc;
    }`,
    normal: `{
      vec3 N = nonPerturbedNormal;
      vec3 p1 = dFdx(-vViewPosition), p2 = dFdy(-vViewPosition); vec2 t1 = dFdx(gUv), t2 = dFdy(gUv);
      vec3 c2 = cross(p2, N), c1 = cross(N, p1);
      vec3 T = c2 * t1.x + c1 * t2.x, B = c2 * t1.y + c1 * t2.y;
      float s = inversesqrt(max(max(dot(T, T), dot(B, B)), 1e-20));
      normal = normalize(N + (T * gSlope.x + B * gSlope.y) * s);
    }`,
    light: `if (uMode < 1.5) {
      // Relief the lightmap is too coarse to hold.
      float relief = clamp(1.0 + 1.5 * (dot(normal, (viewMatrix * vec4(0.0, 0.0, 1.0, 0.0)).xyz) - dot(nonPerturbedNormal, (viewMatrix * vec4(0.0, 0.0, 1.0, 0.0)).xyz)), 0.6, 1.4);
      // The bake's direction and color, lifted toward the renderer's own fill.
      vec3 gi = gGi * uTune.x + uSkyAvg * uTune.y * (0.3 + 0.7 * gOcc);
      float gl = dot(gi, vec3(0.3, 0.59, 0.11));
      gi = mix(vec3(gl), gi, 0.8);
      reflectedLight.indirectDiffuse = material.diffuseContribution * gi * relief;
      float open = clamp(dot(gGi, vec3(0.3, 0.6, 0.1)) / dot(uSkyAvg, vec3(0.3, 0.6, 0.1)), 0.0, 1.2);
      reflectedLight.indirectSpecular *= mix(0.25, 1.0, open) * uTune.z;

      // The far skyline sits deeper in the air.
      if (int(vFin.x + 0.5) == 15) { reflectedLight.directDiffuse *= 0.45; reflectedLight.directSpecular *= 0.3; reflectedLight.indirectSpecular *= 0.5; reflectedLight.indirectDiffuse += uHazeCol * (0.28 + 0.2 * (1.0 - smoothstep(0.0, 120.0, vGxW.z))); }
      if (uMode > 0.5 && vPt.a < 0.5) {
        reflectedLight.directDiffuse = material.diffuseContribution * gSunB * uSunCol / uSunCol.r;
        reflectedLight.directSpecular = vec3(0.0);
      }
    }`,
  });
}

export function createStadium({ light, assets, theme, snap, loaded, mode = "hybrid" }) {
  const meta = loaded.glb.meta;
  const sd = light.U.uSunDir.value;
  if (Math.cos(Math.atan2(sd.y, sd.x) - meta.look.yaw) < 0.98) console.warn("stadium: the lightmap was baked for another sun direction");
  const U = {
    uCol: { value: palette(meta, theme) },
    uFin: { value: meta.palette.map((p) => new THREE.Vector4(p.layer, p.rough, p.metal, meta.tiles[p.layer] || 1)) },
    uTune: { value: new THREE.Vector4(1.4, 0.14, 1.0, 0) },
    uMode: { value: { hybrid: 0, baked: 1, plain: 2 }[mode] ?? 0 },
  };
  const shell = shellMaterial(light, assets, loaded, U);
  editLast(shell, "metal", (f) => f.replace("#include <metalnessmap_fragment>", "#include <metalnessmap_fragment>\nmetalnessFactor = gMetal;"));
  const map = paintSigns({ theme, snap });
  const mats = {
    shell,
    led: ledMaterial(light, map),
    glass: glassMaterial(light),
    rail: railMaterial(light),
    matte: light.std({ map, roughness: 0.55, side: THREE.DoubleSide }, {
      tag: "stadium-matte", vision: false,
      vPars: "attribute vec4 aLight; varying vec3 vAmb;", vMain: "vAmb = aLight.rgb;",
      fPars: `varying vec3 vAmb; ${LIGHT_DECODE(meta)}`,
      surface: "gxAo = 0.5 + 0.5 * smoothstep(0.0, 2.0, vGxW.z);",
      // Each cushion on the field wall bulges between its seams.
      normal: `{ float cu = vMapUv.x * 32.0, f = fract(cu), vis = (1.0 - smoothstep(0.1, 0.4, fwidth(cu))) * step(vGxW.z, 3.0);
        vec3 side = normalize(cross(mat3(viewMatrix) * vec3(0.0, 0.0, 1.0), nonPerturbedNormal) + 1e-5);
        normal = normalize(nonPerturbedNormal + side * (f - 0.5) * 0.8 * vis); }`,
      light: `reflectedLight.indirectDiffuse = material.diffuseContribution * (DEC(vAmb) * 1.5 + uSkyAvg * 0.25) * gxAo;
      reflectedLight.indirectDiffuse += diffuseColor.rgb * uGxBounce * 1.2 * (1.0 - smoothstep(2.0, 6.0, vGxW.z));`,
    }),
  };
  const group = new THREE.Group();
  group.name = "stadium";
  for (const M of loaded.glb.meshes) {
    const g = M.geometry;
    if (M.material !== "shell" && !g.attributes.uv) {
      const uv = Float32Array.from(g.attributes.aUv.array);
      if (M.material === "led" || M.material === "matte") for (let i = 1; i < uv.length; i += 2) uv[i] = 1 - uv[i];
      g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
    }
    const mesh = new THREE.Mesh(g, mats[M.material]);
    mesh.name = M.name;
    if (M.material === "shell") { mesh.renderOrder = 3; if (!M.extras.skyline) mesh.layers.enable(BAKED_SHADOW); }
    if (M.material === "led") mesh.layers.enable(BAKED_SHADOW);
    if (M.material === "rail") mesh.renderOrder = 5;
    group.add(mesh);
  }
  return {
    group, seats: loaded.seats, material: surfaceMaterial(light, assets), uniforms: U, triangles: meta.triangles,
    setMode(k) { U.uMode.value = { hybrid: 0, baked: 1, plain: 2 }[k] ?? 0; },
    setTheme(next) {
      theme = next; U.uCol.value = palette(meta, next);
      const t = paintSigns({ theme, snap }); map.image = t.image; map.needsUpdate = true;
    },
    dispose() { Object.values(mats).forEach((m) => m.dispose()); map.dispose(); },
  };
}
