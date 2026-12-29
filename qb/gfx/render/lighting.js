// Light. One sun, the scanned sky, and image-based light captured from
// inside the lit stadium. The stadium's shadows are drawn once into a map
// of their own; every lit material reads it (shade()), which is also where
// haze, the vision cone, bounce light and fill for the players go in.
import { THREE, CENTER_X, MID_Y, LIVE_SHADOW, BAKED_SHADOW } from "./shared.js";
import { SKY } from "./assets.js";
import { LIVE_HALF, LIVE_RANGE, LIVE_NEAR_WAS, LIVE_SOFT_WAS, GROUND_GLSL, liveNearGlsl, liveSoftGlsl, createGroundMap, shadowTarget, fitBox, bakedSize } from "./lighting-shadows.js";
import { ROLES, glf, roleOf, resolveRig, groundShare, rigUniforms, rigGlsl, createCross } from "./lighting-rig.js";
import { SHADE_PARS, bankPars, keyGlsl, shadeGlsl, fieldPost } from "./lighting-shade.js";
import { skyLook, SKY_LOOK_PARS, SKY_LOOK_GLSL, SKY_PROBE_GLSL } from "./lighting-sky.js";
import { parallel, kitFor, shared, unshare, letGo, warmUp, compiling, warmed, generatorFor, restGenerator, blankCapture, captureInto, rehearseCapture, warmShadows } from "./lighting-warm.js";

// 2: looks may carry a `rig` (lighting-rig.js) and materials the shared
// functions in light.glslMore.
export const LIGHT_VERSION = 2;

// Late afternoon. Levels are in the sky's own units: open sky puts 1 on
// level ground. `yaw` is the compass bearing the sun comes from (radians
// from +x toward +y). It comes from behind the offense's left shoulder,
// so the stands downfield are lit and shadows fall ahead and to the right.
export const LOOK = {
  yaw: (222 * Math.PI) / 180,
  elev: (44 * Math.PI) / 180,
  sun: 7.2,
  sunColor: [1.0, 0.78, 0.56],
  sky: 1.2,
  skyTint: [1.0, 1.0, 1.0],
  env: 1.3,
  exposure: 0.68,
  haze: 0.0011,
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
  //   rig        overcast and floodlight inputs: see lighting-rig.js
  //   skyFinish  how the sky on screen is finished: see lighting-sky.js.
  //              Given beside skyGlsl, it finishes what skyGlsl drew.
  //   tune       { bowl, rim, stands, standsSun }: bounce around the bowl,
  //              rim light on players, lift of shade in the stands, and
  //              the share of sunlight the stands take
};
const TUNE = { bowl: 0.5, rim: 1, stands: 0.15, standsSun: 1 };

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
// The same in daylight, with its penumbra measured in yards whatever box
// the map was fitted to, and never finer than the map's own texels.
const SHADOW_FIT = /* glsl */ `
uniform highp sampler2DShadow uBaked;
uniform mat4 uBakedM;
float gxBaked(vec3 w, vec3 n) {
  vec2 per = vec2(length(vec3(uBakedM[0].x, uBakedM[1].x, uBakedM[2].x)), length(vec3(uBakedM[0].y, uBakedM[1].y, uBakedM[2].y)));
  vec2 px = 1.0 / vec2(textureSize(uBaked, 0));
  vec3 c = (uBakedM * vec4(w + n * max(0.14, 1.6 * px.x / max(per.x, 1e-5)), 1.0)).xyz;
  if (c.x <= 0.0 || c.x >= 1.0 || c.y <= 0.0 || c.y >= 1.0 || c.z >= 1.0) return 1.0;
  vec2 t = max(0.17 * per, 1.3 * px);
  float s = texture(uBaked, vec3(c.xy + t * vec2(0.92, 0.38), c.z));
  s += texture(uBaked, vec3(c.xy + t * vec2(-0.92, -0.38), c.z));
  s += texture(uBaked, vec3(c.xy + t * vec2(-0.38, 0.92), c.z));
  s += texture(uBaked, vec3(c.xy + t * vec2(0.38, -0.92), c.z));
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
// Without the stadium's shade the ground map's sampler is free.
const OPEN_PARS = EXTRA_PARS.replace(/vec3 gxGround\(vec2 p\) \{[\s\S]*?\n\}/, "vec3 gxGround(vec2 p) { return vec3(1.0); }");

let hooked = 0;
const keys = new Map();
const keyOf = (g) => { if (!keys.has(g)) keys.set(g, ++hooked); return keys.get(g); };
const num = (x, d) => (x ?? d);
const f = (x) => (Number.isInteger(x) ? x.toFixed(1) : String(x));
const vec = (v) => `vec3(${v.map(f).join(", ")})`;

const AIR_FN = /vec3 gxAir\(vec3 col, vec3 w\) \{[\s\S]*?\n\}/;
const BAKED_FN = /float gxBaked\(vec3 w, vec3 n\) \{[\s\S]*?\n\}/;

// Haze through the air over the field.
function airFor(rig) {
  const A = rig.air, day = !rig.given;
  const height = day ? 90 : A.height, start = day ? 20 : A.start;
  const glow = A.scatter > 0 ? ` + uSunCol * ${day ? "" : `${glf(A.scatter)} * `}(0.03 * toward * toward + 0.08 * pow(toward, 8.0))` : "";
  return `vec3 gxAir(vec3 col, vec3 w) {
  vec3 d = w - cameraPosition;
  float dist = length(d);
  ${glow ? "float toward = max(dot(d / max(dist, 1e-3), uSunDir), 0.0);" : ""}
  float path = max(dist - ${glf(start)}, 0.0);
  ${height > 0 ? `// Air thins with height: the mean density along the ray.
  float z0 = max(cameraPosition.z, 0.0) / ${glf(height)}, z1 = max(w.z, 0.0) / ${glf(height)}, dz = z1 - z0;
  path *= abs(dz) > 1e-3 ? (exp(-z0) - exp(-z1)) / dz : exp(-z0);` : ""}
  float f = 1.0 - exp(-path * uHaze);
  vec3 air = uHazeCol${A.rise > 0 ? ` * (1.0 + ${glf(A.rise)} * smoothstep(8.0, 50.0, w.z))` : ""}${glow};
  return mix(col, air, f);
}`;
}

// What a look changes in the shared GLSL.
function sharedFor(look, rig) {
  let g = LIGHT_GLSL;
  if (rig.apply) {
    g = rig.stadiumShadow ? SHADOW_FIT + AIR_PARS : LIGHT_GLSL.replace(BAKED_FN, "float gxBaked(vec3 w, vec3 n) { return 1.0; }");
    g = g.replace(AIR_FN, () => airFor(rig));
  } else if (look.hazeScatter !== undefined && look.hazeScatter !== 1) g = g.replace("uHazeCol + uSunCol * (", `uHazeCol + uSunCol * ${f(look.hazeScatter)} * (`);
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
// shade() also takes role, fill, rim, wrap, bounce, flood, gloss, occ,
// cloth, post, air, vertexLight and ownFloods (see lighting-shade.js).
export function createLighting(renderer, scene, assets, look = LOOK) {
  const meta = look.skyMap || SKY;
  const rig = resolveRig(look);
  const glsl = sharedFor(look, rig);
  const hook = look.hook || {};
  const open = rig.apply && !rig.stadiumShadow;
  const crossed = rig.floods.shadows > 0;
  const glslMore = rigGlsl(rig);
  const extra = (open ? OPEN_PARS : EXTRA_PARS) + rigGlsl(rig, { local: !open, cross: crossed ? "uGxGround" : "uGxRCross" }) + (rig.apply ? SHADE_PARS + bankPars(rig) : "");
  // Programs are shared by cache key, so a look with GLSL of its own needs its own.
  const hookKey = look.hook ? `|#${hook.key ?? ++hooked}` : `|#${keyOf(`${glsl}${extra}${rig.softness}`)}`;
  const dir = sunDir(look);
  const sunCol = new THREE.Vector3(...look.sunColor).multiplyScalar(look.sun);
  const tint = new THREE.Vector3(...look.skyTint);

  // The stadium's shadow map is made at the first bake. Until then, and
  // in looks without it, a single cleared texel stands in.
  let baked = shadowTarget(renderer, 1);
  const was = renderer.getRenderTarget();
  renderer.setRenderTarget(baked); renderer.clear(); renderer.setRenderTarget(was);
  const ground = open ? null : createGroundMap(renderer);
  const cross = crossed ? createCross(renderer, rig) : null;
  const center = new THREE.Vector3(CENTER_X, MID_Y, 0);
  const cam = new THREE.OrthographicCamera(-BAKED_HALF, BAKED_HALF, BAKED_HALF, -BAKED_HALF, 50, 650);
  cam.position.copy(center).addScaledVector(dir, 350);
  cam.lookAt(center);
  cam.updateMatrixWorld(true);
  cam.layers.set(BAKED_SHADOW);
  const bakedM = new THREE.Matrix4();
  // `bias` in yards keeps a lit surface clear of its own depth.
  const place = (bias = 0.15) => bakedM.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5 - bias / (cam.far - cam.near), 0, 0, 0, 1).multiply(cam.projectionMatrix).multiply(cam.matrixWorldInverse);
  place();
  // For shaders that read the map themselves.
  if (open) bakedM.set(0, 0, 0, -1, 0, 0, 0, -1, 0, 0, 0, 0, 0, 0, 0, 1);

  const right = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 0, 1), dir).normalize();
  const up = new THREE.Vector3().crossVectors(dir, right);
  const skyAvg = rig.skyAvg ? new THREE.Vector3(...rig.skyAvg) : new THREE.Vector3(...meta.avg).multiply(tint).multiplyScalar(look.sky);
  // A sky drawn by skyGlsl is finished only where the look asks for it.
  const finished = rig.apply && look.skyFinish !== false && (!look.skyGlsl || !!look.skyFinish);
  const S = skyLook(look);
  const T = { ...TUNE, ...(look.tune || {}) };
  const U = {
    uBaked: { value: baked.depthTexture },
    uBakedM: { value: bakedM },
    uSunDir: { value: dir },
    uSunCol: { value: sunCol },
    uHazeCol: { value: rig.air.color ? new THREE.Vector3(...rig.air.color) : skyAvg.clone().lerp(new THREE.Vector3(...(look.hazeColor || [0.5, 0.47, 0.44])).multiplyScalar(look.sky), 0.55) },
    uHaze: { value: look.haze },
    uVis: { value: new THREE.Vector4() },
    uVisCone: { value: new THREE.Vector2(0.4, 1.2) },
    uFill: { value: look.fill },
    uSkyAvg: { value: skyAvg },
    uSky: { value: assets.sky },
    uSkyK: { value: new THREE.Vector4(meta.sunU - (look.yaw + (finished ? S.turn : 0)) / (Math.PI * 2), look.sky, 0, 0) },
    uSkyTint: { value: tint },
    uGxGround: { value: ground ? ground.texture : cross ? cross.texture : null },
    // How depth in the live map changes per uv along level ground.
    uGxLiveK: { value: (up.z / dir.z) * ((LIVE_HALF * 2) / LIVE_RANGE) },
    // Sunlight off the turf, its green held back so uniforms keep color.
    uGxBounce: { value: rig.bounce ? new THREE.Vector3(...rig.bounce) : new THREE.Vector3(...(look.bounce || [0.1, 0.13, 0.055])).multiply(sunCol).multiplyScalar(dir.z / Math.PI) },
    uGxAmb: { value: new THREE.Vector2(1, 0) },
    uGxTune: { value: new THREE.Vector4(T.bowl, T.rim, T.stands, T.standsSun) },
    ...hook.uniforms,
  };
  const more = rigUniforms(rig, U, { ambient: look.env ?? 1, around: rig.stadiumShadow ? 0.9 : 1 });
  if (cross) { more.uGxRCross.value = cross.texture; more.uGxRBox.value = cross.box; cross.draw([]); }
  Object.assign(U, more, hook.uniforms);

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
  if (rig.apply) sun.shadow.intensity = rig.shadow;
  scene.add(sun, sun.target);

  // A field that lights itself reads the key light and the environment
  // straight from three.js, so its share of the rig goes in there and
  // every other surface divides it back out.
  const share = rig.apply ? groundShare(rig, sunCol.toArray(), dir.toArray()) * rig.floods.field : 0;
  const envK = rig.given ? Math.max(rig.ambient.field, 0.01) : 1;
  more.uGxRMix.value.w = envK;
  const keyScale = (k) => { more.uGxRMix.value.z = Math.max(k, 0.01); sun.intensity = look.sun * more.uGxRMix.value.z; };
  if (rig.given) keyScale(rig.key.field);
  // Tells the pipeline which light this scene was built for.
  // `middle` is about what a frame meters under this light, in stops.
  const lum = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  const level = (lum(sunCol.toArray()) * dir.z * (1 + share) * (rig.given ? rig.key.field : 1)) / Math.PI + lum(skyAvg.toArray()) * (look.env ?? 1);
  const albedo = look.overlay && look.overlay.snow ? 0.4 : 0.13;
  scene.userData.gxLight = { hand: rig.hand, given: rig.given, overcast: rig.overcast, floodlit: rig.floodlit, middle: Math.log2(Math.max(level * albedo, 1e-3)) };

  let sunInSky = `float s = max(dot(d, uSunDir), 0.0);
          // Warmer air low in the sky, most of it toward the sun.
          float lowAir = exp(-max(d.z, 0.0) * 4.0) * step(-0.02, d.z);
          float cl = dot(c, vec3(0.2126, 0.7152, 0.0722));
          c = mix(c, mix(vec3(cl), cl * uSunCol / max(uSunCol.r, 1e-3), 0.6) * 1.1, lowAir * 0.6 * (0.4 + 0.6 * s * s));
          c += uSunCol * (0.05 * pow(s, 24.0) + 0.25 * pow(s, 400.0) + 12.0 * smoothstep(0.99985, 0.99995, s));`;
  if (look.skyWarm !== undefined) sunInSky = sunInSky.replace("lowAir * 0.6", `lowAir * ${f(look.skyWarm)}`);
  if (look.glare !== undefined) sunInSky = sunInSky.replace("c += uSunCol * (", `c += uSunCol * ${f(look.glare)} * (`);
  if (finished) sunInSky = SKY_LOOK_GLSL;
  const skyGlsl = skyFor(look);
  const skyMore = (disc) => (look.skyGlsl && (disc || look.skyCapture !== false) ? look.skyGlsl : "");
  const skyExtra = look.skyGlsl ? { ...hook.uniforms } : {};
  const skyB = new THREE.Vector4(S.warm, S.glow, Math.max(0.02, 0.2126 * skyAvg.x + 0.7152 * skyAvg.y + 0.0722 * skyAvg.z), 0);
  const ownSky = finished || rig.probe ? {
    uGxSkyA: { value: new THREE.Vector4(S.gain, S.deep, S.cloud, S.haze) }, uGxSkyB: { value: skyB },
    uGxSkyHaze: U.uHazeCol, uGxSkyProbe: { value: new THREE.Vector3(...(rig.probe || [0, 0, 0])) },
  } : null;
  const skyMat = (disc) =>
    new THREE.ShaderMaterial({
      uniforms: { uSky: U.uSky, uSkyK: U.uSkyK, uSkyTint: U.uSkyTint, uSunDir: U.uSunDir, uSunCol: U.uSunCol, ...ownSky, ...skyExtra },
      side: THREE.BackSide,
      depthWrite: false,
      vertexShader: `varying vec3 vD; void main(){ vD = position; vec4 p = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(position, 1.0); gl_Position = p.xyww; }`,
      fragmentShader: `varying vec3 vD; uniform vec3 uSunDir; uniform vec3 uSunCol; ${skyGlsl}
        ${ownSky ? SKY_LOOK_PARS : ""}
        ${look.skyPars || ""}
        void main(){ vec3 d = normalize(vD); vec3 c = gxSky(d);
        ${disc && finished ? `${skyMore(disc)}\n${sunInSky}` : `${disc ? sunInSky : ""}
        ${skyMore(disc)}`}
        ${rig.probe ? SKY_PROBE_GLSL : ""}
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

  const nearGlsl = rig.apply ? liveNearGlsl(rig.softness) : LIVE_NEAR_WAS;
  const softGlsl = rig.apply ? liveSoftGlsl(rig.softness) : LIVE_SOFT_WAS;

  // Adds the shared light to a standard material. `o` adds the material's
  // own code: uniforms, vertex and fragment declarations, and snippets.
  const shaded = new Map();
  let late = null;
  function shade(material, o = {}) {
    const asked = ROLES.includes(o.role);
    o = { ...o, role: roleOf(o) };
    if (hook.shade) o = hook.shade(o, material) || o;
    const role = roleOf(o);
    if (hook.edit) shaded.set(material, o.tag || (o.player ? "player" : "plain"));
    const tag = o.tag || (o.player ? "player" : "plain");
    const before = material.onBeforeCompile;
    const had = material.customProgramCacheKey !== THREE.Material.prototype.customProgramCacheKey;
    const prior = had ? material.customProgramCacheKey() : "";
    const own = role === "field" && o.body !== undefined;
    if (own && !o.ownFloods && share > 0) keyScale(rig.key.field * (1 + share));
    const key = keyGlsl(rig, role, o);
    const lights = key ? LIGHTS_BEGIN.replace("directLight.color *= gxSun;", `directLight.color *= gxSun;${key}`) : LIGHTS_BEGIN;
    const lit = shadeGlsl(rig, { ...o, asked }, role);
    const post = [own ? fieldPost(rig, o, share) : "", o.post || ""].filter(Boolean).join("\n");
    const seen = o.vision === false ? "outgoingLight" : "gxVision(outgoingLight, vGxW)";
    const out = `${post ? `${post}\n` : ""}outgoingLight = ${o.air === false ? seen : `gxAir(${seen}, vGxW)`};\n#include <opaque_fragment>`;
    const body = o.player || (asked && (role === "player" || role === "ball"));
    const live = body ? nearGlsl : softGlsl;
    const mine = rig.apply ? `|${keyOf(key + lit + post + out + (o.vertexLight ? "v" : ""))}` : "";
    material.onBeforeCompile = (sh, r) => {
      before.call(material, sh, r);
      Object.assign(sh.uniforms, U, o.uniforms || {});
      sh.vertexShader = sh.vertexShader
        .replace("#include <common>", () => `#include <common>\nvarying vec3 vGxW;\n${o.vertexLight ? glslMore : ""}${o.vPars || ""}`)
        .replace(
          "#include <project_vertex>",
          () => `#include <project_vertex>
          ${o.vMain || ""}
          { vec4 gw = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
            gw = instanceMatrix * gw;
          #endif
          vGxW = (modelMatrix * gw).xyz; }`
        );
      let f = sh.fragmentShader;
      f = f.replace("#include <common>", () => `#include <common>\nvarying vec3 vGxW;\nuniform vec3 uSkyAvg;\n${glsl}\n${extra}\nfloat gxSun = 1.0;\nfloat gxAo = 1.0;\nfloat gxLiveV = 1.0;\n${o.fPars || ""}`);
      f = f.replace("#include <shadowmap_pars_fragment>", () => `#include <shadowmap_pars_fragment>\n${live}`);
      if (o.color) f = f.replace("#include <color_fragment>", () => `#include <color_fragment>\n${o.color}`);
      if (o.surface) f = f.replace("#include <roughnessmap_fragment>", () => `#include <roughnessmap_fragment>\n${o.surface}`);
      if (o.normal) f = f.replace("#include <normal_fragment_maps>", () => `#include <normal_fragment_maps>\n${o.normal}`);
      f = f.replace("#include <lights_fragment_begin>", () => `vec3 gwn0 = inverseTransformDirection(nonPerturbedNormal, viewMatrix);
        gxSun = ${o.noBaked ? "1.0" : "gxFieldSun(vGxW, gwn0)"};
        float gxFlat = ${body ? "0.0" : "step(0.97, gwn0.z) * step(vGxW.z, 0.3)"};
        ${lights}`);
      f = f.replace(
        "#include <aomap_fragment>",
        () => `#include <aomap_fragment>
        vec3 gwn = inverseTransformDirection(normal, viewMatrix);
        ${lit}
        // Sunlight a material adds of its own is shadowed by players too.
        gxSun *= gxLiveV;
        ${o.light || ""}`
      );
      f = f.replace("#include <opaque_fragment>", () => out);
      sh.fragmentShader = f;
    };
    material.customProgramCacheKey = () => `${prior}|gx-${tag}${hookKey}${mine}`;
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

  // The stadium's shade. The map is fitted to the stadium the first time.
  let caster = null, measured = null, owed = null, gone = false;
  const casterMat = () => shared(renderer, "caster", () => new THREE.MeshBasicMaterial({ colorWrite: false, side: THREE.DoubleSide }));
  const clear = new THREE.Scene();
  const kept = dome(false);
  clear.add(kept);
  // Programs for the bake and the capture compile while the parts build.
  let early = [];
  if (parallel(renderer)) {
    if (ground) {
      const probe = new THREE.Mesh(new THREE.BufferGeometry(), casterMat());
      warmUp(renderer, probe, cam);
      early = [probe.material, ...ground.warm()];
    }
    if (cross) cross.warm();
    warmUp(renderer, sky, null, scene);
    rehearseCapture(renderer, clear, 0.02, 256);
  }
  function bake() {
    if (open) return;
    if (!caster) {
      caster = casterMat();
      const box = rig.apply ? fitBox(scene, cam, 6) : null;
      const size = box ? bakedSize(box) : [BAKED_SIZE, BAKED_SIZE];
      if (box) {
        Object.assign(cam, box); cam.updateProjectionMatrix();
        place(Math.max(0.15, (1.8 * (box.right - box.left)) / size[0]));
      }
      const held = U.uBaked.value === baked.depthTexture;
      baked.dispose();
      baked = shadowTarget(renderer, ...size);
      if (held) U.uBaked.value = baked.depthTexture;
      // Still compiling: capture() draws it once it is ready, with the
      // same things shown and hidden.
      if (kitFor(renderer).kept && compiling(renderer, early)) {
        owed = [];
        scene.traverse((o) => owed.push([o, o.visible]));
        return;
      }
    }
    owed = null;
    drawBake();
  }
  function payOwed() {
    if (!owed) return;
    const now = owed.map(([o]) => o.visible);
    for (const [o, v] of owed) o.visible = v;
    drawBake();
    owed.forEach(([o], i) => (o.visible = now[i]));
    owed = null;
  }
  function drawBake() {
    scene.overrideMaterial = caster;
    sun.shadow.autoUpdate = false;
    renderer.setRenderTarget(baked);
    renderer.clear();
    renderer.render(scene, cam);
    scene.overrideMaterial = null;
    ground.bake(scene, cam, bakedM, caster, 0.018, baked.depthTexture);
    U.uGxAmb.value.y = 1;
    renderer.setRenderTarget(null);
    sun.shadow.autoUpdate = true;
    measured ||= ground.measure();
  }

  let envMap = null;
  // Light from the sky and everything it and the sun fall on, as seen from
  // a player's chest where the play is.
  // Given `warm`, programs for this light compile side by side meanwhile.
  async function capture(hide, at, warm) {
    const skyOnly = () => {
      skyB.w = 1;
      const t = generatorFor(renderer).fromScene(clear, 0.02, 1, 200);
      skyB.w = 0;
      return t;
    };
    // An empty stand-in lets every material compile before any capture.
    const blank = warm && parallel(renderer) ? blankCapture(renderer, 256) : null;
    let first = blank ? null : skyOnly();
    envMap = blank || first;
    scene.environment = envMap.texture;
    scene.environmentIntensity = look.env * envK;
    // Keep the probe over sunlit turf so the bounce does not depend on
    // which yard line the play starts on.
    let spot = at;
    const warming = warm ? warm() : null;
    if (blank) warmShadows(renderer, scene, cam);
    const ahead = warmed(renderer);
    if (ahead) await ahead;
    if (gone) return;
    payOwed();
    if (ground) {
      if (measured) await measured;
      if (gone) return;
      if (ground.around(at[0], at[1]) < 0.9) {
        let best = -1;
        for (let y = 10; y <= 90; y += 10) for (let x = -15; x <= 15; x += 5) {
          const v = ground.around(CENTER_X + x, y) - 0.002 * Math.hypot(x, y - at[1]);
          if (v > best) { best = v; spot = [CENTER_X + x, y]; }
        }
      }
      U.uGxAmb.value.x = ground.around(spot[0], spot[1]);
    }
    if (warming) await warming;
    if (gone) return;
    if (!first) { first = skyOnly(); scene.environment = first.texture; }
    const was = hide.map((h) => h.visible);
    for (const h of hide) h.visible = false;
    sun.shadow.autoUpdate = false;
    skyB.w = 1;
    // The capture sees the sky as scanned, as the first one did.
    const shown = sky.material;
    if (finished) sky.material = kept.material;
    const env = captureInto(renderer, blank, scene, 0.02, 0.5, 900, { position: new THREE.Vector3(spot[0], spot[1], 3), size: 256 });
    sky.material = shown;
    skyB.w = 0;
    hide.forEach((h, i) => (h.visible = was[i]));
    sun.shadow.autoUpdate = true;
    scene.environment = env.texture;
    first.dispose();
    dropKept();
    envMap = env;
    restGenerator(renderer);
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
  // Each frame, before it is drawn. ctx.out.list holds the players drawn.
  function frame(fr, camera, ctx) {
    if (owed) payOwed();
    if (cross && fr && !fr.blind) cross.draw((ctx && ctx.out && ctx.out.list) || [], fr.scale || 1);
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
  let keptLive = true;
  function dropKept() {
    if (!keptLive) return;
    keptLive = false;
    kept.geometry.dispose(); letGo(renderer, `probe:${look.id || ""}`, kept.material);
  }
  function dispose() {
    gone = true; owed = null;
    scene.remove(sun, sun.target, sky);
    delete scene.userData.gxLight;
    if (envMap && scene.environment === envMap.texture) scene.environment = null;
    sun.shadow.map?.dispose();
    baked.dispose(); ground?.dispose(); cross?.dispose(); envMap?.dispose();
    if (caster) unshare(renderer, "caster", caster);
    restGenerator(renderer);
    dropKept();
    sky.geometry.dispose(); letGo(renderer, `sky:${look.id || ""}`, sky.material);
  }
  return { U, sun, sky, look, glsl, shade, std, finish, bake, capture, follow, vision, quality, dispose, version: LIGHT_VERSION, rig, glslMore, more, frame };
}
