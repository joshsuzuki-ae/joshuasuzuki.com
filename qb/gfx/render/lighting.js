// Light. One sun, the scanned sky, and image-based light captured from
// inside the lit stadium. The stadium's shadows are drawn once into a map
// of their own; every lit material reads it (shade()), which is also where
// haze, the vision cone and fill for the players go in.
import { THREE, CENTER_X, MID_Y, LIVE_SHADOW, BAKED_SHADOW } from "./shared.js";
import { SKY } from "./assets.js";

// Late afternoon. Levels are in the sky's own units: open sky puts 1 on
// level ground. `yaw` is the compass bearing the sun comes from (radians
// from +x toward +y).
export const LOOK = {
  yaw: (212 * Math.PI) / 180,
  elev: (45 * Math.PI) / 180,
  sun: 5.6,
  sunColor: [1.0, 0.8, 0.58],
  sky: 1.15,
  skyTint: [1.08, 1.0, 0.92],
  env: 1.45,
  exposure: 0.76,
  haze: 0.0009,
  fill: 0.14,
};

export const sunDir = (look = LOOK) => new THREE.Vector3(Math.cos(look.elev) * Math.cos(look.yaw), Math.cos(look.elev) * Math.sin(look.yaw), Math.sin(look.elev));

const BAKED_SIZE = 4096;
const BAKED_HALF = 150;
const LIVE_HALF = 30;

const SHADOW_PARS = /* glsl */ `
uniform highp sampler2DShadow uBaked;
uniform mat4 uBakedM;
// Four hardware-filtered taps: a fixed penumbra of about a third of a yard.
float gxBaked(vec3 w, vec3 n) {
  vec3 c = (uBakedM * vec4(w + n * 0.12, 1.0)).xyz;
  if (c.x <= 0.0 || c.x >= 1.0 || c.y <= 0.0 || c.y >= 1.0 || c.z >= 1.0) return 1.0;
  float t = ${(1.6 / BAKED_SIZE).toFixed(6)};
  float s = texture(uBaked, vec3(c.xy + vec2(t, 0.4 * t), c.z));
  s += texture(uBaked, vec3(c.xy + vec2(-t, -0.4 * t), c.z));
  s += texture(uBaked, vec3(c.xy + vec2(-0.4 * t, t), c.z));
  s += texture(uBaked, vec3(c.xy + vec2(0.4 * t, -t), c.z));
  return s * 0.25;
}
`;
const AIR_PARS = /* glsl */ `
uniform vec3 uSunDir;
uniform vec3 uSunCol;
uniform vec3 uHazeCol;
uniform float uHaze;
uniform vec4 uVis;
uniform vec2 uVisCone;
uniform float uFill;
vec3 gxAir(vec3 col, vec3 w) {
  vec3 d = w - cameraPosition;
  float dist = length(d);
  float toward = pow(max(dot(d / max(dist, 1e-3), uSunDir), 0.0), 4.0);
  float f = 1.0 - exp(-max(dist - 20.0, 0.0) * uHaze);
  return mix(col, uHazeCol + uSunCol * 0.06 * toward, f);
}
// QB1's vision cone: outside it the field loses its color and light.
vec3 gxVision(vec3 col, vec3 w) {
  if (uVis.w < 0.5) return col;
  vec2 d = w.xy - uVis.xy;
  float feel = 1.0 - smoothstep(4.5, 6.5, length(d));
  float a = abs(atan(d.y, d.x) - uVis.z);
  a = min(a, 6.2831853 - a);
  float s = max(feel, 1.0 - smoothstep(uVisCone.x, uVisCone.y, a));
  float g = dot(col, vec3(0.299, 0.587, 0.114));
  return mix(mix(mix(col, vec3(g), 0.9), vec3(0.007, 0.01, 0.02), 0.5), col, s);
}
`;
export const LIGHT_GLSL = SHADOW_PARS + AIR_PARS;

// Edits a program after everything else has been added to it.
export function editLast(material, tag, edit) {
  const before = material.onBeforeCompile, key = material.customProgramCacheKey();
  material.onBeforeCompile = (sh, r) => {
    before.call(material, sh, r);
    sh.fragmentShader = edit(sh.fragmentShader);
  };
  material.customProgramCacheKey = () => `${key}|${tag}`;
}

const SKY_GLSL = /* glsl */ `
uniform sampler2D uSky;
uniform vec4 uSkyK;
uniform vec3 uSkyTint;
vec3 gxSky(vec3 d) {
  float az = atan(d.y, d.x) * 0.15915494 + uSkyK.x;
  float el = asin(clamp(d.z, 0.0, 1.0)) * 0.63661977;
  vec3 c = texture2D(uSky, vec2(az, clamp(el, 0.004, 0.998))).rgb;
  c = pow(c, vec3(${SKY.gamma})) * ${SKY.range.toFixed(1)} * uSkyK.y * uSkyTint;
  // Below the horizon, ground in the light.
  return mix(vec3(0.07, 0.09, 0.04) * uSkyK.y, c, smoothstep(-0.02, 0.01, d.z));
}
`;

// The sun's own light on a surface is scaled by the stadium's shade.
const dirLine = "getDirectionalLightInfo( directionalLight, directLight );";
const LIGHTS_BEGIN = THREE.ShaderChunk.lights_fragment_begin.replace(dirLine, `${dirLine}\n\t\tdirectLight.color *= gxSun;`);

export function createLighting(renderer, scene, assets, look = LOOK) {
  const dir = sunDir(look);
  const sunCol = new THREE.Vector3(...look.sunColor).multiplyScalar(look.sun);
  const tint = new THREE.Vector3(...look.skyTint);

  const depth = new THREE.DepthTexture(BAKED_SIZE, BAKED_SIZE);
  depth.compareFunction = THREE.LessEqualCompare;
  depth.minFilter = depth.magFilter = THREE.LinearFilter;
  const baked = new THREE.WebGLRenderTarget(BAKED_SIZE, BAKED_SIZE, { depthTexture: depth, format: THREE.RedFormat, generateMipmaps: false });
  const center = new THREE.Vector3(CENTER_X, MID_Y, 0);
  const cam = new THREE.OrthographicCamera(-BAKED_HALF, BAKED_HALF, BAKED_HALF, -BAKED_HALF, 50, 650);
  cam.position.copy(center).addScaledVector(dir, 350);
  cam.lookAt(center);
  cam.updateMatrixWorld(true);
  cam.layers.set(BAKED_SHADOW);
  const bias = 0.00025;
  const bakedM = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5 - bias, 0, 0, 0, 1).multiply(cam.projectionMatrix).multiply(cam.matrixWorldInverse);

  const skyAvg = new THREE.Vector3(...SKY.avg).multiply(tint).multiplyScalar(look.sky);
  const U = {
    uBaked: { value: depth },
    uBakedM: { value: bakedM },
    uSunDir: { value: dir },
    uSunCol: { value: sunCol },
    uHazeCol: { value: skyAvg.clone().lerp(new THREE.Vector3(0.45, 0.46, 0.48).multiplyScalar(look.sky), 0.5) },
    uHaze: { value: look.haze },
    uVis: { value: new THREE.Vector4() },
    uVisCone: { value: new THREE.Vector2(0.4, 1.2) },
    uFill: { value: look.fill },
    uSkyAvg: { value: skyAvg },
    uSky: { value: assets.sky },
    uSkyK: { value: new THREE.Vector4(SKY.sunU - look.yaw / (Math.PI * 2), look.sky, 0, 0) },
    uSkyTint: { value: tint },
  };

  const sun = new THREE.DirectionalLight(new THREE.Color().setRGB(...look.sunColor, THREE.LinearSRGBColorSpace), look.sun);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -LIVE_HALF, right: LIVE_HALF, top: LIVE_HALF, bottom: -LIVE_HALF, near: 40, far: 200 });
  sun.shadow.camera.layers.enable(LIVE_SHADOW);
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.025;
  sun.shadow.radius = 2.5;
  scene.add(sun, sun.target);

  const skyMat = (disc) =>
    new THREE.ShaderMaterial({
      uniforms: { uSky: U.uSky, uSkyK: U.uSkyK, uSkyTint: U.uSkyTint, uSunDir: U.uSunDir, uSunCol: U.uSunCol },
      side: THREE.BackSide,
      depthWrite: false,
      vertexShader: `varying vec3 vD; void main(){ vD = position; vec4 p = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(position, 1.0); gl_Position = p.xyww; }`,
      fragmentShader: `varying vec3 vD; uniform vec3 uSunDir; uniform vec3 uSunCol; ${SKY_GLSL}
        void main(){ vec3 d = normalize(vD); vec3 c = gxSky(d);
        ${disc ? "float s = max(dot(d, uSunDir), 0.0); c += uSunCol * (0.05 * pow(s, 24.0) + 0.25 * pow(s, 400.0) + 12.0 * smoothstep(0.99985, 0.99995, s));" : ""}
        gl_FragColor = vec4(c, 1.0); }`,
    });
  const dome = (disc) => {
    const m = new THREE.Mesh(new THREE.SphereGeometry(100, 32, 16), skyMat(disc));
    m.frustumCulled = false;
    m.renderOrder = 100;
    return m;
  };
  const sky = dome(true);
  scene.add(sky);

  // Adds the shared light to a standard material. `o` adds the material's
  // own code: uniforms, vertex and fragment declarations, and snippets.
  function shade(material, o = {}) {
    const tag = o.tag || (o.player ? "player" : "plain");
    const before = material.onBeforeCompile;
    const had = material.customProgramCacheKey !== THREE.Material.prototype.customProgramCacheKey;
    const prior = had ? material.customProgramCacheKey() : "";
    material.onBeforeCompile = (sh, r) => {
      before.call(material, sh, r);
      Object.assign(sh.uniforms, U, o.uniforms || {});
      sh.vertexShader = sh.vertexShader
        .replace("#include <common>", `#include <common>\nvarying vec3 vGxW;\n${o.vPars || ""}`)
        .replace(
          "#include <project_vertex>",
          `#include <project_vertex>
          ${o.vMain || ""}
          { vec4 gw = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
            gw = instanceMatrix * gw;
          #endif
          vGxW = (modelMatrix * gw).xyz; }`
        );
      let f = sh.fragmentShader;
      f = f.replace("#include <common>", `#include <common>\nvarying vec3 vGxW;\nuniform vec3 uSkyAvg;\n${LIGHT_GLSL}\nfloat gxSun = 1.0;\nfloat gxAo = 1.0;\n${o.fPars || ""}`);
      if (o.color) f = f.replace("#include <color_fragment>", `#include <color_fragment>\n${o.color}`);
      if (o.surface) f = f.replace("#include <roughnessmap_fragment>", `#include <roughnessmap_fragment>\n${o.surface}`);
      if (o.normal) f = f.replace("#include <normal_fragment_maps>", `#include <normal_fragment_maps>\n${o.normal}`);
      f = f.replace("#include <lights_fragment_begin>", `{ vec3 gn = inverseTransformDirection(nonPerturbedNormal, viewMatrix); gxSun = ${o.noBaked ? "1.0" : "gxBaked(vGxW, gn)"}; }\n${LIGHTS_BEGIN}`);
      f = f.replace(
        "#include <aomap_fragment>",
        `#include <aomap_fragment>
        reflectedLight.indirectDiffuse *= gxAo;
        reflectedLight.indirectSpecular *= mix(1.0, gxAo, 0.8);
        ${
          o.player
            ? // Players keep a little shape and lift in shade so they stay readable.
              `{ float gnv = saturate(dot(normal, geometryViewDir));
                 vec3 gsky = uSkyAvg * 3.14159;
                 reflectedLight.indirectDiffuse += material.diffuseContribution * gsky * RECIPROCAL_PI * uFill * (0.4 + 0.6 * gnv);
                 reflectedLight.indirectSpecular += gsky * RECIPROCAL_PI * 0.07 * pow(1.0 - gnv, 4.0); }`
            : ""
        }
        ${o.light || ""}`
      );
      f = f.replace("#include <opaque_fragment>", `outgoingLight = gxAir(${o.vision === false ? "outgoingLight" : "gxVision(outgoingLight, vGxW)"}, vGxW);\n#include <opaque_fragment>`);
      sh.fragmentShader = f;
    };
    material.customProgramCacheKey = () => `${prior}|gx-${tag}`;
    material.needsUpdate = true;
    return material;
  }
  const std = (params, o) => shade(new THREE.MeshStandardMaterial(params), o);

  // The stadium's shade, once.
  function bake() {
    const m = new THREE.MeshBasicMaterial({ colorWrite: false, side: THREE.DoubleSide });
    scene.overrideMaterial = m;
    sun.shadow.autoUpdate = false;
    renderer.setRenderTarget(baked);
    renderer.clear();
    renderer.render(scene, cam);
    renderer.setRenderTarget(null);
    scene.overrideMaterial = null;
    sun.shadow.autoUpdate = true;
    m.dispose();
  }

  const pmrem = new THREE.PMREMGenerator(renderer);
  // Light from the sky and everything it and the sun fall on, as seen from
  // a player's chest where the play is.
  function capture(hide, at) {
    const open = new THREE.Scene();
    open.add(dome(false));
    const first = pmrem.fromScene(open, 0.02, 1, 200);
    scene.environment = first.texture;
    scene.environmentIntensity = look.env;
    const was = hide.map((h) => h.visible);
    for (const h of hide) h.visible = false;
    sun.shadow.autoUpdate = false;
    const env = pmrem.fromScene(scene, 0.02, 0.5, 900, { position: new THREE.Vector3(at[0], at[1], 3), size: 256 });
    hide.forEach((h, i) => (h.visible = was[i]));
    sun.shadow.autoUpdate = true;
    scene.environment = env.texture;
    first.dispose();
    pmrem.dispose();
  }

  // Keep the live shadow box on the play, in whole texels.
  const right = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 0, 1), dir).normalize();
  const up = new THREE.Vector3().crossVectors(dir, right);
  const c = new THREE.Vector3();
  function follow(x, y) {
    const texel = (LIVE_HALF * 2) / sun.shadow.mapSize.x;
    c.set(x, y, 0);
    const r = Math.round(c.dot(right) / texel) * texel, u = Math.round(c.dot(up) / texel) * texel, f = c.dot(dir);
    c.copy(right).multiplyScalar(r).addScaledVector(up, u).addScaledVector(dir, f);
    sun.target.position.copy(c);
    sun.position.copy(c).addScaledVector(dir, 120);
    sun.target.updateMatrixWorld();
  }
  function vision(v) {
    if (!v) return void (U.uVis.value.w = 0);
    U.uVis.value.set(v.x, v.y, v.angle, 1);
    U.uVisCone.value.set(v.sharp, v.periph);
  }
  function quality(size) {
    if (sun.shadow.mapSize.x === size) return;
    if (sun.shadow.map) sun.shadow.map.dispose();
    sun.shadow.map = null;
    sun.shadow.mapSize.set(size, size);
  }
  follow(CENTER_X, MID_Y);
  return { U, sun, sky, shade, std, bake, capture, follow, vision, quality };
}
