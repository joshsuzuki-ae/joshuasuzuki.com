// Wind you can see: cloud driven across the sky and gusts in the air.
import { THREE, dice } from "../render/shared.js";
import { SKY } from "../render/assets.js";
import { SKY_PARS as PARS } from "./sky-pars.js";
import { createGusts } from "./wind-gusts.js";
import { createMotes } from "./wind-motes.js";

// Single clouds cut from gale.jpg: [u0, u1, low, high, cut]. `cut` is how
// far the crop runs through thicker cloud and needs an edge of its own.
const CROPS = [
  [0.205, 0.292, 0.28, 0.53, 0],
  [0.283, 0.392, 0.165, 0.3, 0.2],
  [0.832, 0.925, 0.15, 0.3, 0.2],
  [0.0, 0.095, 0.54, 0.745, 0.3],
  [0.025, 0.185, 0.29, 0.52, 0.3],
  [0.078, 0.165, 0.12, 0.275, 0.4],
  [0.115, 0.163, 0.295, 0.46, 0],
  [0.062, 0.118, 0.22, 0.36, 0.2],
  [0.942, 1.0, 0.205, 0.325, 0.3],
  [0.255, 0.45, 0.41, 0.79, 0.6],
  [0.555, 0.68, 0.41, 0.72, 0.8],
  [0.72, 0.87, 0.27, 0.57, 0.6],
  [0.16, 0.3, 0.07, 0.21, 0.5],
  [0.205, 0.292, 0.28, 0.53, 0],
  [0.283, 0.392, 0.165, 0.3, 0.2],
  [0.832, 0.925, 0.15, 0.3, 0.2],
];
const COUNT = 42, REACH = 8;

// Cards of cloud spread over a deck REACH cloud heights each way.
function cloudCards() {
  const rnd = dice(4111), pos = [], at = [], uv = [], idx = [];
  const n = 7;
  let made = 0;
  for (let i = 0; made < COUNT; i++) {
    // Jittered over a grid, so that clouds neither clump nor leave wide gaps.
    const cell = (i * 11) % (n * n), gx = cell % n, gy = Math.floor(cell / n);
    const x = (gx + 0.1 + 0.8 * rnd()) / n, y = (gy + 0.1 + 0.8 * rnd()) / n;
    const c = CROPS[Math.floor(rnd() * CROPS.length)];
    const el = ((c[2] + c[3]) / 2) * (Math.PI / 2), wide = (c[1] - c[0]) * 4 * Math.cos(el), tall = c[3] - c[2];
    // Half height in cloud heights, keeping each crop near its own size.
    const half = Math.min(0.62, Math.max(0.3, tall * 2.0)) * (0.8 + 0.5 * rnd());
    const flip = rnd() < 0.5, seed = rnd(), z = rnd();
    for (let k = 0; k < 4; k++) {
      const cx = k & 1, cy = k >> 1;
      pos.push(cx * 2 - 1, cy * 2 - 1, wide / tall);
      at.push(x, y, half, z);
      uv.push(flip ? c[1] - cx * (c[1] - c[0]) : c[0] + cx * (c[1] - c[0]), c[2] + cy * tall, c[4], seed);
    }
    const o = made * 4;
    idx.push(o, o + 1, o + 2, o + 2, o + 1, o + 3);
    made++;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("aAt", new THREE.Float32BufferAttribute(at, 4));
  g.setAttribute("aCut", new THREE.Float32BufferAttribute(uv, 4));
  g.setIndex(idx);
  return g;
}

// Clouds driven across a clear sky on a windy day. They are laid over
// the base look's own dome, which keeps its finish, and are left out of
// the captured light by hiding them. Each cloud is a card on a deck
// overhead that travels downwind, so clouds cross the sky the way the
// flags fly.
export function createWindClouds(L, base, U, sunDir) {
  const dusk = L.time === "dusk", night = !!L.night, S = L.skyLook;
  const avg = (base.skyMap || SKY).avg || SKY.avg, tint = base.skyTint || [1, 1, 1];
  // Lighting that finishes its sky on screen may brighten it there.
  const F = base.skyFinish || {};
  const gain = F.gain || 1;
  const k = (base.sky ?? 1.2) * gain * (avg[0] * tint[0] * 0.21 + avg[1] * tint[1] * 0.72 + avg[2] * tint[2] * 0.07);
  const sun = base.sunColor || [1, 1, 1];
  const lit = night ? S.glow : [1, 0.98, 0.95].map((v, i) => v * (0.45 + 0.55 * sun[i]) * k * 3.1);
  const shade = night ? S.cloudCol : (dusk ? [0.95, 0.9, 1.0] : [0.82, 0.92, 1.1]).map((v) => v * k * (dusk ? 0.8 : 0.82));
  const yaw = base.yaw ?? 0, elev = base.elev ?? 0.8;
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      tWxN: U.tWxN, tWxSky: U.tWxSky, uWxSky: U.uWxSky,
      uAir: U.uWxAir || { value: new THREE.Vector4(1, 0, 1, 9) },
      uSunDir: sunDir || { value: new THREE.Vector3(Math.cos(elev) * Math.cos(yaw), Math.cos(elev) * Math.sin(yaw), Math.sin(elev)) },
      uLit: { value: new THREE.Vector3(...lit) },
      uShade: { value: new THREE.Vector3(...shade) },
      uEdge: { value: new THREE.Vector3(...sun).multiplyScalar(night ? 0 : k * 2.5) },
      uHue: { value: new THREE.Vector3(...sun) },
      // halo, gold, 1 at night, cover
      uFin: { value: new THREE.Vector4(night ? 0 : F.halo || 0, night ? 0 : F.gold || 0, night ? 1 : 0, night ? S.cloud ?? 0.9 : 0.96) },
      uTurn: { value: (S.turn ?? 0.4) - 0.25 },
    },
    // Drawn in the opaque pass straight after the sky, so whatever is
    // blended later lies over the clouds.
    side: THREE.DoubleSide, depthWrite: false,
    blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
    vertexShader: /* glsl */ `attribute vec4 aAt, aCut; uniform vec4 uWxSky, uAir; uniform float uTurn;
varying vec3 vD; varying vec4 vCut; varying vec3 vCard;
void main(){
  const float R = ${REACH.toFixed(1)};
  // Lower cloud crosses faster.
  vec2 p = mod(aAt.xy * 2.0 * R + uTurn * 7.0 - uWxSky.yz * (3.2 - 1.2 * aAt.w), 2.0 * R) - R;
  float far = length(p);
  // The deck curves down a little, which fills the low sky.
  vec3 c = vec3(p, (0.9 + 0.25 * aAt.w) * (1.0 + far * 0.05));
  vec3 f = normalize(c);
  vec3 r = normalize(cross(f, vec3(0.0, 0.0, 1.0)) + vec3(1e-4, 0.0, 0.0));
  vec3 u = cross(r, f);
  float h = aAt.z * (1.0 + far * 0.12);
  // Drawn out along the wind as seen from here.
  float stretch = 1.1 + 0.35 * abs(dot(r.xy, uAir.xy));
  vD = c + r * (position.x * h * position.z * stretch) + u * (position.y * h);
  vCut = aCut;
  vCard = vec3(position.xy, 1.0 - smoothstep(R * 0.7, R * 0.97, far));
  vec4 q = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(vD, 1.0);
  gl_Position = q.xyww;
}`,
    fragmentShader: /* glsl */ `varying vec3 vD; varying vec4 vCut; varying vec3 vCard;
uniform vec3 uSunDir, uLit, uShade, uEdge, uHue; uniform vec4 uFin;
${PARS}
void main(){
  vec3 d = normalize(vD);
  vec2 e = clamp(vCard.xy, -1.0, 1.0);
  float cut = vCut.z;
  vec2 at = e * vec2(0.5, 0.32) + vCut.w * 3.7;
  float n1 = texture2D(tWxN, at).g - 0.5, n2 = texture2D(tWxN, at * 0.8 + 0.4).b - 0.5;
  // A rounded body with a flatter base, torn at the rim.
  vec2 o = vec2(e.x, e.y < 0.0 ? e.y * 1.2 : e.y);
  float rim = length(o) + n1 * (0.2 + 1.3 * cut) + n2 * (0.1 + 0.9 * cut);
  float edge = 1.0 - smoothstep(0.85, 1.0, max(abs(e.x), abs(e.y)));
  float keep = (1.0 - smoothstep(mix(0.85, 0.55, cut), mix(1.1, 0.85, cut), rim)) * edge;
  vec2 cu;
  float inner = 1.0;
  if (uWxSky.w > 0.5) {
    float el = clamp(vCut.y, 0.004, 0.996) * 0.5;
    cu = vec2(texture2D(tWxSky, vec2(vCut.x, el + 0.5)).r * 2.0 - 1.0, texture2D(tWxSky, vec2(vCut.x, el)).r);
    if (cu.y < 0.05) discard;
    // How deep inside its cloud this point lies.
    vec2 t = vec2(vCut.x, el);
    inner = 0.25 * (texture2D(tWxSky, t + vec2(0.006, 0.0)).r + texture2D(tWxSky, t - vec2(0.006, 0.0)).r
      + texture2D(tWxSky, t + vec2(0.0, 0.012)).r + texture2D(tWxSky, t - vec2(0.0, 0.012)).r);
  } else {
    cu = vec2(n1 * 1.5 + e.y * 0.3, 1.0 - smoothstep(0.5, 0.8, length(e) + n1 * 1.2 + n2 * 0.6));
  }
  float s = max(dot(d, uSunDir), 0.0);
  float thick = smoothstep(0.1, 0.95, cu.y) * keep;
  float cover = thick * clamp(vCard.z, 0.0, 1.0) * smoothstep(0.03, 0.12, d.z) * (1.0 - smoothstep(0.95, 0.995, s) * (1.0 - uFin.z));
  if (cover < 0.004) discard;
  float body = clamp(0.42 + cu.x * 1.5 + (e.y * 0.25 + n1 * 0.6) * cut, 0.0, 1.0);
  // The picture's shading runs dark along each rim; thin cloud is pale.
  float deep = smoothstep(0.55, 1.0, inner) * smoothstep(0.5, 1.0, cu.y) * smoothstep(0.2, 1.0, keep);
  body = mix(0.7, body, deep);
  // At night floodlight catches the undersides, most low over the rim.
  vec3 cl = mix(uShade, uLit, body * body * (1.5 - 0.5 * body));
  if (uFin.z > 0.5) {
    float st = clamp(cu.x, -1.0, 1.0) * 1.6, hz = d.x / max(length(d.xy), 1e-3);
    float dome = exp(-max(d.z - 0.1, 0.0) * 3.2) * (0.55 + 0.45 * hz * hz);
    float tone = clamp(st * 0.675 + 0.5 - 0.12 * e.y, 0.0, 1.0);
    cl = uShade * exp2(st * 1.5) + uLit * (0.3 + 1.5 * dome) * (0.4 + 1.2 * tone);
  }
  // The same finish the sky behind takes (render/lighting-sky.js).
  const vec3 LW = vec3(0.2126, 0.7152, 0.0722);
  float ang = acos(clamp(dot(d, uSunDir), -1.0, 1.0));
  cl *= max(mix(1.0, 0.36 + 2.4 * exp(-ang * 1.85), uFin.x * 0.75), 0.15);
  vec3 amber = uHue / max(dot(uHue, LW), 1e-3);
  vec3 tinted = dot(cl, LW) * mix(vec3(0.94, 0.97, 1.18) * 0.88, mix(vec3(1.0), amber, 1.3) * 1.12, smoothstep(0.1, 0.6, body));
  cl = mix(cl, tinted, clamp(uFin.y * 0.95, 0.0, 1.0));
  float toward = dot(d.xy, uSunDir.xy) / max(length(d.xy) * length(uSunDir.xy), 1e-3) * 0.5 + 0.5;
  cl = mix(cl, dot(cl, LW) * amber * 1.1, clamp(uFin.y * exp(-max(d.z, 0.0) * 3.5) * (0.3 + 0.7 * toward * toward) * 0.8, 0.0, 1.0));
  // Thin edges glow toward the sun.
  cl += uEdge * pow(s, 8.0) * (1.0 - 0.6 * cu.y);
  // Far cloud sinks into the air.
  float haze = 1.0 - smoothstep(0.08, 0.4, d.z);
  gl_FragColor = vec4(max(cl, 0.0), cover * uFin.w * (1.0 - 0.3 * haze));
}`,
  });
  const mesh = new THREE.Mesh(cloudCards(), mat);
  mesh.geometry.userData.freeAfterUpload = true;
  mesh.frustumCulled = false;
  mesh.renderOrder = 101;
  mesh.name = "wind clouds";
  return mesh;
}

// Moves a sky along with the wind.
export function createSkyDrift(U, rate = 1) {
  let last = null;
  return (now, wind) => {
    const dt = last === null ? 0 : Math.min(Math.max(now - last, 0), 0.25);
    last = now;
    const x = wind ? wind.x || 0 : 0, y = wind ? wind.y || 0 : 0, sp = Math.hypot(x, y), u = U.uWxSky.value;
    u.x = (u.x + dt * (0.0004 + sp * 0.00025) * rate) % 1;
    u.y -= (x * 0.0012 + 0.001) * dt * rate;
    u.z -= (y * 0.0012 + 0.0006) * dt * rate;
  };
}

// Something more to draw on windy days, or null (effects.js). Called in
// every weather look.
export function effect(ctx) {
  const gusts = createGusts(ctx);
  if (!gusts) return null;
  const { L, uniforms, light } = ctx;
  const parts = [gusts, createMotes(ctx)].filter(Boolean);
  const group = new THREE.Group();
  group.name = "wind";
  for (const p of parts) group.add(p.object);
  // By day index.js lays the clouds over the base sky; at night they join here.
  if (L.night && L.skyLook && L.skyLook.driven && uniforms && uniforms.uWxSky) {
    const clouds = createWindClouds(L, {}, uniforms);
    clouds.renderOrder = ((light && light.sky && light.sky.renderOrder) ?? 100) + 1;
    group.add(clouds);
  }
  return {
    object: group,
    update(frame) { for (const p of parts) p.update(frame); },
    quality(level) { for (const p of parts) p.quality(level); },
  };
}
