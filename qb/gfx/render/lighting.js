// Light. One sun, the scanned sky, and image-based light captured from
// inside the lit stadium. The stadium's shadows are drawn once into a map
// of their own; every lit material reads it (shade()), which is also where
// haze, the vision cone, bounce light and fill for the players go in.
import { THREE, CENTER_X, MID_Y, LIVE_SHADOW, BAKED_SHADOW } from "./shared.js";
import { SKY } from "./assets.js";
import { LIVE_HALF, LIVE_RANGE, LIVE_NEAR_GLSL, LIVE_SOFT_GLSL, GROUND_GLSL, createGroundMap, shadowTarget } from "./lighting-shadows.js";

// Late afternoon. Levels are in the sky's own units: open sky puts 1 on
// level ground. `yaw` is the compass bearing the sun comes from (radians
// from +x toward +y). It comes from the left and a little downfield, so
// shadows fall toward the camera and faces downfield are lit.
export const LOOK = {
  yaw: (138 * Math.PI) / 180,
  elev: (41 * Math.PI) / 180,
  sun: 7.2,
  sunColor: [1.0, 0.77, 0.55],
  sky: 1.2,
  skyTint: [1.0, 1.0, 1.0],
  env: 1.4,
  exposure: 0.74,
  haze: 0.001,
  fill: 0.34,
  // Optional in a look; these defaults are the late afternoon's.
  //   skyMap     { url, range, gamma, sunU, avg }: another sky, packed as SKY
  //   skyGlsl, skyPars   GLSL editing `c` of the sky ray `d`, and its declarations;
  //              the captured light sees it too unless skyCapture is false
  //   skyWarm    how far low air takes the sun's color (0.6); glare: scale of the sun's glare (1)
  //   hazeColor  [r, g, b] the haze leans to; hazeScatter: sun glow in haze (1)
  //   bounce     [r, g, b] of the turf's bounce, times the sun
  //   vision     { grey, tint, amount }: strength of the cone's outside
  //   hook       a look's reach into every material: see createLighting()
};

export const sunDir = (look = LOOK) => new THREE.Vector3(Math.cos(look.elev) * Math.cos(look.yaw), Math.cos(look.elev) * Math.sin(look.yaw), Math.sin(look.elev));

const BAKED_SIZE = 4096;
const BAKED_HALF = 150;

const SHADOW_PARS = /* glsl */ `
uniform highp sampler2DShadow uBaked;
uniform mat4 uBakedM;
// Four hardware-filtered taps: a fixed penumbra of about half a yard.
float gxBaked(vec3 w, vec3 n) {
  vec3 c = (uBakedM * vec4(w + n * 0.14, 1.0)).xyz;
  if (c.x <= 0.0 || c.x >= 1.0 || c.y <= 0.0 || c.y >= 1.0 || c.z >= 1.0) return 1.0;
  float t = ${(2.0 / BAKED_SIZE).toFixed(6)};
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
  float toward = max(dot(d / max(dist, 1e-3), uSunDir), 0.0);
  float f = 1.0 - exp(-max(dist - 22.0, 0.0) * uHaze);
  return mix(col, uHazeCol + uSunCol * (0.025 * toward * toward + 0.07 * pow(toward, 8.0)), f);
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

const EXTRA_PARS = /* glsl */ `
${GROUND_GLSL}
uniform vec3 uGxBounce;   // radiance off sunlit turf
uniform vec2 uGxAmb;      // x: sunlight around the environment probe, y: 1 once baked
// Over the field, read the prefiltered shade where the light ray lands.
float gxFieldSun(vec3 w, vec3 n) {
  if (w.z < 5.0 && uGxAmb.y > 0.5) {
    vec2 g = gxGround(w.xy - uSunDir.xy / max(uSunDir.z, 0.2) * w.z).rg;
    g.y *= 1.0 - smoothstep(3.5, 5.0, w.z);
    if (g.y > 0.995) return g.x;
    if (g.y > 0.005) return mix(gxBaked(w, n), g.x, g.y);
  }
  return gxBaked(w, n);
}
`;

// The sun's own light on a surface is scaled by the stadium's shade.
const dirLine = "getDirectionalLightInfo( directionalLight, directLight );";
const shadowLine = "directLight.color *= ( directLight.visible && receiveShadow ) ? getShadow( directionalShadowMap[ i ], directionalLightShadow.shadowMapSize, directionalLightShadow.shadowIntensity, directionalLightShadow.shadowBias, directionalLightShadow.shadowRadius, vDirectionalShadowCoord[ i ] ) : 1.0;";
const LIGHTS_BEGIN = THREE.ShaderChunk.lights_fragment_begin
  .replace(dirLine, `${dirLine}\n\t\tdirectLight.color *= gxSun;`)
  .replace(shadowLine, `#if defined( SHADOWMAP_TYPE_PCF ) && UNROLLED_LOOP_INDEX == 0
		gxLiveV = ( directLight.visible && receiveShadow && gxSun > 0.002 ) ? gxLive( vDirectionalShadowCoord[ i ], directionalLightShadow.shadowMapSize, directionalLightShadow.shadowIntensity, directionalLightShadow.shadowBias, gxFlat ) : 1.0;
		directLight.color *= gxLiveV;
		#else
		${shadowLine}
		#endif`);

// Players keep their shape and stay readable in shade and in sun.
const PLAYER_GLSL = `{ float gnv = saturate(dot(normal, geometryViewDir));
    #ifdef USE_AOMAP
      float gocc = ambientOcclusion;
    #else
      float gocc = 1.0;
    #endif
    float gup = saturate(gwn.z * 0.5 + 0.5);
    // Sky reaches shoulders more than the undersides of arms and legs.
    float gshape = mix(0.55, 1.2, gup) * mix(0.7, 1.0, smoothstep(0.0, 1.4, vGxW.z));
    reflectedLight.indirectDiffuse *= gshape;
    reflectedLight.indirectSpecular *= 0.6 + 0.5 * gup;
    reflectedLight.indirectDiffuse += material.diffuseContribution * uSkyAvg * uFill * (0.4 + 0.6 * gnv) * (0.5 + 0.8 * gup) * gocc * mix(1.5, 1.0, gxSun);
    // Cloth passes a little sunlight around the terminator and along edges.
    float gnl = dot(gwn, uSunDir);
    float glit = gxSun * gxLiveV;
    float cloth = smoothstep(0.3, 0.55, material.roughness);
    vec3 gsun = uSunCol * RECIPROCAL_PI * glit * cloth;
    reflectedLight.directDiffuse += material.diffuseContribution * gsun * 0.8 * max(0.0, saturate((gnl + 0.5) / 1.5) - saturate(gnl));
    reflectedLight.directSpecular += gsun * 0.9 * pow(1.0 - gnv, 3.0) * saturate(gnl + 0.3) * (0.3 + 0.7 * material.diffuseContribution) * gocc;
    reflectedLight.indirectSpecular += uSkyAvg * 0.1 * pow(1.0 - gnv, 4.0) * mix(0.5, 1.4, gup) * gocc; }`;

const AMBIENT_GLSL = `if (vGxW.z < 30.0) {
    // Sunlight thrown back up off the turf around this spot, over what the
    // captured environment holds, and less of it deep in shade.
    float lowK = 1.0 - smoothstep(8.0, 30.0, vGxW.z);
    float around = mix(uGxAmb.x, gxGround(vGxW.xy + gwn.xy * 2.0).b, uGxAmb.y);
    float under = 0.5 - 0.5 * gwn.z;
    float delta = (around - uGxAmb.x) * lowK;
    reflectedLight.indirectDiffuse *= clamp(1.0 + delta * (0.15 + 0.5 * under), 0.65, 1.2);
    reflectedLight.indirectDiffuse += diffuseColor.rgb * (1.0 - metalnessFactor) * uGxBounce * 1.5 * around * (under + 0.06) * lowK;
  }`;

let hooked = 0;
const keys = new Map();
const keyOf = (g) => { if (!keys.has(g)) keys.set(g, ++hooked); return keys.get(g); };
const num = (x, d) => (x ?? d);
const f = (x) => (Number.isInteger(x) ? x.toFixed(1) : String(x));
const vec = (v) => `vec3(${v.map(f).join(", ")})`;

// What a look changes in the shared GLSL. The default look leaves it as is.
function sharedFor(look) {
  let g = LIGHT_GLSL;
  if (look.hazeScatter !== undefined && look.hazeScatter !== 1) g = g.replace("uHazeCol + uSunCol * (", `uHazeCol + uSunCol * ${f(look.hazeScatter)} * (`);
  const v = look.vision;
  if (v) g = g.replace("mix(mix(col, vec3(g), 0.9), vec3(0.007, 0.01, 0.02), 0.5)", `mix(mix(col, vec3(g), ${f(num(v.grey, 0.9))}), ${vec(v.tint || [0.007, 0.01, 0.02])}, ${f(num(v.amount, 0.5))})`);
  if (look.hook && look.hook.glsl) g = look.hook.glsl(g);
  return g;
}
function skyFor(look) {
  const m = look.skyMap || SKY;
  return m === SKY ? SKY_GLSL : SKY_GLSL.replace(`vec3(${SKY.gamma})) * ${SKY.range.toFixed(1)}`, `vec3(${m.gamma ?? SKY.gamma})) * ${(m.range ?? SKY.range).toFixed(1)}`);
}

// look.hook lets a look reach into every lit material:
//   key                 optional name; builds with the same key may share programs
//   uniforms            more shared uniforms, added to light.U
//   glsl(src)           rewrites the shared GLSL (gxBaked, gxAir, gxVision)
//   shade(o, material)  returns changed options for shade()
//   edit(shader, tag)   last edit of { vertexShader, fragmentShader, uniforms }.
//                       `tag` is the material's: "g-flat" (turf ground),
//                       "sward" (blades), "gear-mask", "skin-pbr", "shell",
//                       "led", "glass", "xs-props", "crowd", "rails", ...
export function createLighting(renderer, scene, assets, look = LOOK) {
  const meta = look.skyMap || SKY;
  const glsl = sharedFor(look);
  const hook = look.hook || {};
  // Programs are shared by cache key, so a look with GLSL of its own needs its own.
  const hookKey = look.hook ? `|#${hook.key ?? ++hooked}` : glsl !== LIGHT_GLSL ? `|#${keyOf(glsl)}` : "";
  const dir = sunDir(look);
  const sunCol = new THREE.Vector3(...look.sunColor).multiplyScalar(look.sun);
  const tint = new THREE.Vector3(...look.skyTint);

  const baked = shadowTarget(renderer, BAKED_SIZE), depth = baked.depthTexture;
  const ground = createGroundMap(renderer);
  const center = new THREE.Vector3(CENTER_X, MID_Y, 0);
  const cam = new THREE.OrthographicCamera(-BAKED_HALF, BAKED_HALF, BAKED_HALF, -BAKED_HALF, 50, 650);
  cam.position.copy(center).addScaledVector(dir, 350);
  cam.lookAt(center);
  cam.updateMatrixWorld(true);
  cam.layers.set(BAKED_SHADOW);
  const bias = 0.00025;
  const bakedM = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5 - bias, 0, 0, 0, 1).multiply(cam.projectionMatrix).multiply(cam.matrixWorldInverse);

  const right = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 0, 1), dir).normalize();
  const up = new THREE.Vector3().crossVectors(dir, right);
  const skyAvg = new THREE.Vector3(...meta.avg).multiply(tint).multiplyScalar(look.sky);
  const U = {
    uBaked: { value: depth },
    uBakedM: { value: bakedM },
    uSunDir: { value: dir },
    uSunCol: { value: sunCol },
    uHazeCol: { value: skyAvg.clone().lerp(new THREE.Vector3(...(look.hazeColor || [0.5, 0.47, 0.44])).multiplyScalar(look.sky), 0.55) },
    uHaze: { value: look.haze },
    uVis: { value: new THREE.Vector4() },
    uVisCone: { value: new THREE.Vector2(0.4, 1.2) },
    uFill: { value: look.fill },
    uSkyAvg: { value: skyAvg },
    uSky: { value: assets.sky },
    uSkyK: { value: new THREE.Vector4(meta.sunU - look.yaw / (Math.PI * 2), look.sky, 0, 0) },
    uSkyTint: { value: tint },
    uGxGround: { value: ground.texture },
    // How depth in the live map changes per uv along level ground.
    uGxLiveK: { value: (up.z / dir.z) * ((LIVE_HALF * 2) / LIVE_RANGE) },
    // Sunlight off the turf, its green held back so uniforms keep color.
    uGxBounce: { value: new THREE.Vector3(...(look.bounce || [0.1, 0.13, 0.055])).multiply(sunCol).multiplyScalar(dir.z / Math.PI) },
    uGxAmb: { value: new THREE.Vector2(1, 0) },
    ...hook.uniforms,
  };

  const sun = new THREE.DirectionalLight(new THREE.Color().setRGB(...look.sunColor, THREE.LinearSRGBColorSpace), look.sun);
  sun.castShadow = true;
  const liveMap = (size) => {
    sun.shadow.mapSize.set(size, size);
    sun.shadow.map = shadowTarget(renderer, size);
    sun.shadow.camera.updateProjectionMatrix();
  };
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -LIVE_HALF, right: LIVE_HALF, top: LIVE_HALF, bottom: -LIVE_HALF, near: 40, far: 40 + LIVE_RANGE });
  sun.shadow.camera.layers.enable(LIVE_SHADOW);
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.03;
  // (Only for receivers that did not go through shade().)
  sun.shadow.radius = 1.8;
  scene.add(sun, sun.target);

  let sunInSky = `float s = max(dot(d, uSunDir), 0.0);
          // Warmer air low in the sky, most of it toward the sun.
          float lowAir = exp(-max(d.z, 0.0) * 4.0) * step(-0.02, d.z);
          float cl = dot(c, vec3(0.2126, 0.7152, 0.0722));
          c = mix(c, mix(vec3(cl), cl * uSunCol / max(uSunCol.r, 1e-3), 0.6) * 1.1, lowAir * 0.6 * (0.4 + 0.6 * s * s));
          c += uSunCol * (0.05 * pow(s, 24.0) + 0.25 * pow(s, 400.0) + 12.0 * smoothstep(0.99985, 0.99995, s));`;
  if (look.skyWarm !== undefined) sunInSky = sunInSky.replace("lowAir * 0.6", `lowAir * ${f(look.skyWarm)}`);
  if (look.glare !== undefined) sunInSky = sunInSky.replace("c += uSunCol * (", `c += uSunCol * ${f(look.glare)} * (`);
  const skyGlsl = skyFor(look);
  const skyMore = (disc) => (look.skyGlsl && (disc || look.skyCapture !== false) ? look.skyGlsl : "");
  const skyExtra = look.skyGlsl ? { ...hook.uniforms } : {};
  const skyMat = (disc) =>
    new THREE.ShaderMaterial({
      uniforms: { uSky: U.uSky, uSkyK: U.uSkyK, uSkyTint: U.uSkyTint, uSunDir: U.uSunDir, uSunCol: U.uSunCol, ...skyExtra },
      side: THREE.BackSide,
      depthWrite: false,
      vertexShader: `varying vec3 vD; void main(){ vD = position; vec4 p = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(position, 1.0); gl_Position = p.xyww; }`,
      fragmentShader: `varying vec3 vD; uniform vec3 uSunDir; uniform vec3 uSunCol; ${skyGlsl}
        ${look.skyPars || ""}
        void main(){ vec3 d = normalize(vD); vec3 c = gxSky(d);
        ${disc ? sunInSky : ""}
        ${skyMore(disc)}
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
  const shaded = new Map();
  let late = null;
  function shade(material, o = {}) {
    if (hook.shade) o = hook.shade(o, material) || o;
    if (hook.edit) shaded.set(material, o.tag || (o.player ? "player" : "plain"));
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
      f = f.replace("#include <common>", `#include <common>\nvarying vec3 vGxW;\nuniform vec3 uSkyAvg;\n${glsl}\n${EXTRA_PARS}\nfloat gxSun = 1.0;\nfloat gxAo = 1.0;\nfloat gxLiveV = 1.0;\n${o.fPars || ""}`);
      f = f.replace("#include <shadowmap_pars_fragment>", `#include <shadowmap_pars_fragment>\n${o.player ? LIVE_NEAR_GLSL : LIVE_SOFT_GLSL}`);
      if (o.color) f = f.replace("#include <color_fragment>", `#include <color_fragment>\n${o.color}`);
      if (o.surface) f = f.replace("#include <roughnessmap_fragment>", `#include <roughnessmap_fragment>\n${o.surface}`);
      if (o.normal) f = f.replace("#include <normal_fragment_maps>", `#include <normal_fragment_maps>\n${o.normal}`);
      f = f.replace("#include <lights_fragment_begin>", `vec3 gwn0 = inverseTransformDirection(nonPerturbedNormal, viewMatrix);
        gxSun = ${o.noBaked ? "1.0" : "gxFieldSun(vGxW, gwn0)"};
        float gxFlat = ${o.player ? "0.0" : "step(0.97, gwn0.z) * step(vGxW.z, 0.3)"};
        ${LIGHTS_BEGIN}`);
      f = f.replace(
        "#include <aomap_fragment>",
        `#include <aomap_fragment>
        vec3 gwn = inverseTransformDirection(normal, viewMatrix);
        #ifdef STANDARD
        ${AMBIENT_GLSL}
        #endif
        reflectedLight.indirectDiffuse *= gxAo;
        reflectedLight.indirectSpecular *= mix(1.0, gxAo, 0.8);
        ${o.player ? PLAYER_GLSL : ""}
        // Sunlight a material adds of its own is shadowed by players too.
        gxSun *= gxLiveV;
        ${o.light || ""}`
      );
      f = f.replace("#include <opaque_fragment>", `outgoingLight = gxAir(${o.vision === false ? "outgoingLight" : "gxVision(outgoingLight, vGxW)"}, vGxW);\n#include <opaque_fragment>`);
      sh.fragmentShader = f;
    };
    material.customProgramCacheKey = () => `${prior}|gx-${tag}${hookKey}`;
    material.needsUpdate = true;
    if (late) { shaded.delete(material); late(material, tag); }
    return material;
  }
  const std = (params, o) => shade(new THREE.MeshStandardMaterial(params), o);

  // Runs the look's last edit over everything in `root`. Call once the
  // parts are built, since some edit their materials after shade().
  function finish(root) {
    if (!hook.edit) return;
    const done = (m, tag) => {
      if (!m || m.userData.gxHooked) return;
      m.userData.gxHooked = true;
      const before = m.onBeforeCompile, key = m.customProgramCacheKey();
      m.onBeforeCompile = (sh, r) => { before.call(m, sh, r); Object.assign(sh.uniforms, hook.uniforms || {}); hook.edit(sh, tag, m); };
      m.customProgramCacheKey = () => `${key}|hooked${hookKey}`;
      m.needsUpdate = true;
    };
    for (const [m, tag] of shaded) done(m, tag);
    shaded.clear();
    // Materials shaded from here on get it at once.
    late = done;
    root.traverse((o) => o.material && o.material.userData.gxTag && done(o.material, o.material.userData.gxTag));
  }

  // The stadium's shade, once.
  function bake() {
    const m = new THREE.MeshBasicMaterial({ colorWrite: false, side: THREE.DoubleSide });
    scene.overrideMaterial = m;
    sun.shadow.autoUpdate = false;
    renderer.setRenderTarget(baked);
    renderer.clear();
    renderer.render(scene, cam);
    scene.overrideMaterial = null;
    ground.bake(scene, cam, bakedM, m, 0.016);
    U.uGxAmb.value.y = 1;
    renderer.setRenderTarget(null);
    sun.shadow.autoUpdate = true;
    m.dispose();
  }

  const pmrem = new THREE.PMREMGenerator(renderer);
  let envMap = null;
  // Light from the sky and everything it and the sun fall on, as seen from
  // a player's chest where the play is.
  // Given `warm`, programs for this light compile side by side meanwhile.
  async function capture(hide, at, warm) {
    const open = new THREE.Scene();
    const kept = dome(false);
    open.add(kept);
    const first = pmrem.fromScene(open, 0.02, 1, 200);
    scene.environment = first.texture;
    scene.environmentIntensity = look.env;
    // Keep the probe over sunlit turf so the bounce does not depend on
    // which yard line the play starts on.
    let spot = at;
    if (ground.around(at[0], at[1]) < 0.9) {
      let best = -1;
      for (let y = 10; y <= 90; y += 10) for (let x = -15; x <= 15; x += 5) {
        const v = ground.around(CENTER_X + x, y) - 0.002 * Math.hypot(x, y - at[1]);
        if (v > best) { best = v; spot = [CENTER_X + x, y]; }
      }
    }
    U.uGxAmb.value.x = ground.around(spot[0], spot[1]);
    if (warm) await warm();
    const was = hide.map((h) => h.visible);
    for (const h of hide) h.visible = false;
    sun.shadow.autoUpdate = false;
    const env = pmrem.fromScene(scene, 0.02, 0.5, 900, { position: new THREE.Vector3(spot[0], spot[1], 3), size: 256 });
    hide.forEach((h, i) => (h.visible = was[i]));
    sun.shadow.autoUpdate = true;
    scene.environment = env.texture;
    first.dispose();
    kept.geometry.dispose(); kept.material.dispose();
    envMap = env;
    pmrem.dispose();
    // Made only now: the capture skips the live shadow, which expects none.
    liveMap(sun.shadow.mapSize.x);
  }

  // Keep the live shadow box on the play, in whole texels.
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
    if (!sun.shadow.map) return void sun.shadow.mapSize.set(size, size);
    sun.shadow.map.dispose();
    liveMap(size);
  }
  follow(CENTER_X, MID_Y);
  function dispose() {
    scene.remove(sun, sun.target, sky);
    if (envMap && scene.environment === envMap.texture) scene.environment = null;
    sun.shadow.map?.dispose();
    baked.dispose(); ground.dispose(); envMap?.dispose(); pmrem.dispose();
    sky.geometry.dispose(); sky.material.dispose();
  }
  return { U, sun, sky, look, glsl, shade, std, finish, bake, capture, follow, vision, quality, dispose };
}
