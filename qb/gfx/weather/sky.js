// Skies for the weather looks. Each starts from a photographed cloud deck
// kept as one channel of brightness (assets/, CREDITS.md) and is colored,
// lit and moved here. Without its picture a sky falls back to noise.
import { THREE } from "../render/shared.js";
import { progressed, readBody } from "../render/progress.js";
import { SKY } from "../render/assets.js";
import { num, v3 } from "./glsl.js";

// `sunU`: where across the picture its brightest part lies. A `pair`
// holds the shading of separate clouds over the matte that cuts them out.
export const SKIES = {
  storm: { url: new URL("./assets/storm.jpg", import.meta.url).href, sunU: 0.611 },
  deck: { url: new URL("./assets/deck.jpg", import.meta.url).href, sunU: 0.588 },
  mackerel: { url: new URL("./assets/mackerel.jpg", import.meta.url).href, sunU: 0.611 },
  gale: { url: new URL("./assets/gale.jpg", import.meta.url).href, sunU: 0.6, pair: true },
};

function texture(data, w, h) {
  const t = new THREE.DataTexture(data, w, h, THREE.RedFormat, THREE.UnsignedByteType);
  t.wrapS = THREE.RepeatWrapping; t.wrapT = THREE.ClampToEdgeWrapping;
  t.magFilter = t.minFilter = THREE.LinearFilter;
  t.generateMipmaps = false;
  t.unpackAlignment = 1;
  t.needsUpdate = true;
  return t;
}
let flat = null;
export const flatSky = () => (flat ||= texture(new Uint8Array([128, 128, 128, 128]), 2, 2));

async function fetchSky(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`weather: could not load ${url}`);
  const bmp = await createImageBitmap(new Blob([await readBody(res)], { type: "image/jpeg" }), { colorSpaceConversion: "none" });
  const w = bmp.width, h = bmp.height, cv = document.createElement("canvas");
  cv.width = w; cv.height = h;
  const g = cv.getContext("2d", { willReadFrequently: true });
  g.drawImage(bmp, 0, 0);
  if (bmp.close) bmp.close();
  const px = g.getImageData(0, 0, w, h).data, out = new Uint8Array(w * h);
  // Top row of the picture is the zenith; textures count up from below.
  for (let y = 0, o = 0; y < h; y++) for (let i = (h - 1 - y) * w * 4, end = i + w * 4; i < end; i += 4) out[o++] = px[i];
  cv.width = cv.height = 1;
  progressed();
  const t = texture(out, w, h);
  t.userData.freeAfterUpload = true;
  // Once on the GPU the bytes here are of no more use.
  t.onUpdate = () => { t.image.data = null; t.onUpdate = null; };
  return t;
}

// The picture for one sky, or null when it can't be had. Each build
// loads its own and disposes of it.
export function loadClouds(name) {
  const S = SKIES[name];
  if (!S || typeof createImageBitmap !== "function" || typeof fetch !== "function") return Promise.resolve(null);
  return fetchSky(S.url).catch(() => null);
}

const PARS = /* glsl */ `
uniform sampler2D tWxN;
uniform sampler2D tWxSky;
uniform float uWxProbe;
uniform vec4 uWxSky; // x: turn of the picture, yz: drift of the low scud, w: 1 with a picture
// Stops above or below the middle of the cloud deck along d.
float wxDeck(vec3 d, float turn){
  float up = max(d.z, 0.0);
  if (uWxSky.w > 0.5) {
    float az = atan(d.y, d.x + 1e-6) * 0.15915494 + turn + uWxSky.x;
    float el = asin(clamp(up, 0.0, 1.0)) * 0.63661977;
    return (textureLod(tWxSky, vec2(az, clamp(el, 0.002, 0.998)), 0.0).r - 0.5) * 4.0;
  }
  vec2 uv = d.xy / (up + 0.12);
  float a = textureLod(tWxN, uv * 0.16 + 0.3, 0.0).r, b = textureLod(tWxN, mat2(0.6, 0.8, -0.8, 0.6) * uv * 0.47, 0.0).g;
  return (a * 0.65 + b * 0.35 - 0.5) * 5.0;
}
// Separate clouds along d: x shading (-1..1), y cover.
vec2 wxCumulus(vec3 d, float turn){
  float up = max(d.z, 0.0);
  if (uWxSky.w > 0.5) {
    float az = atan(d.y, d.x + 1e-6) * 0.15915494 + turn + uWxSky.x;
    float el = clamp(asin(clamp(up, 0.0, 1.0)) * 0.63661977, 0.004, 0.996) * 0.5;
    return vec2(textureLod(tWxSky, vec2(az, el + 0.5), 0.0).r * 2.0 - 1.0, textureLod(tWxSky, vec2(az, el), 0.0).r);
  }
  float n = wxDeck(d, turn);
  return vec2(n * 0.3, smoothstep(0.3, 1.2, n));
}
// Ragged low cloud racing under the deck.
float wxScud(vec3 d){
  vec2 uv = d.xy / (max(d.z, 0.0) + 0.1);
  float a = textureLod(tWxN, uv * 0.11 + uWxSky.yz, 0.0).r;
  float b = textureLod(tWxN, mat2(0.8, 0.6, -0.6, 0.8) * uv * 0.31 + uWxSky.yz * 2.6, 0.0).g;
  return smoothstep(0.5, 0.78, a * 0.7 + b * 0.3) * smoothstep(0.04, 0.3, d.z);
}
`;

const v2 = (yaw) => `vec2(${num(Math.cos(yaw))}, ${num(Math.sin(yaw))})`;

// Look fields for render/lighting.js. While uWxProbe is 1 the sky carries
// some extra even light, which only the captured environment sees.
export function skyFields(L) {
  const S = L.skyLook, pic = SKIES[S.pic] || { sunU: 0.5 };
  const sunYaw = S.sunYaw ?? L.yaw;
  const turn = pic.sunU - sunYaw / (Math.PI * 2) + (S.turn || 0);
  const con = S.contrast ?? 1;
  const common = `
      float up = max(d.z, 0.0);
      vec2 hz = normalize(d.xy + 1e-5);
      ${pic.pair ? `vec2 cu = wxCumulus(d, ${num(turn)});
      float st = cu.x * 1.6, cover = cu.y;` : `float st = wxDeck(d, ${num(turn)});`}
      float deck = exp2(st * ${num(con)});
      float tone = clamp(st * ${num(con * 0.45)} + 0.5, 0.0, 1.0);
      float scud = ${S.scud ? `wxScud(d) * ${num(S.scud)}` : "0.0"};`;
  const body = L.night ? `
      c = mix(${v3(S.horizon)}, ${v3(S.zenith)}, pow(smoothstep(0.0, 0.8, up), 0.6));
      // Floodlight thrown up into the air over the rim, most over the long sides.
      float sides = abs(hz.x);
      float dome = exp(-max(up - 0.1, 0.0) * ${num(S.fall ?? 3.6)}) * (0.55 + 0.45 * sides * sides);
      ${pic.pair ? `// Undersides of separate clouds catch that light.
      float cv = cover * ${num(S.cloud)};
      c += ${v3(S.glow)} * dome * (1.0 - 0.4 * cv);
      c = mix(c, ${v3(S.cloudCol)} * deck + ${v3(S.glow)} * (0.25 + 1.5 * dome) * (0.4 + 1.2 * tone), cv);` : `// Undersides of cloud catch that light; the thick parts catch most.
      float under = mix(1.0, deck, ${num(S.cloud)});
      c = mix(c, ${v3(S.cloudCol)} * under, ${num(S.cloud)});
      c += ${v3(S.glow)} * dome * mix(1.0, 0.35 + 1.3 * tone, ${num(S.cloud)});`}
      c += ${v3(S.glow)} * scud * (0.25 + dome);` : `
      float toward = dot(hz, ${v2(sunYaw)}) * 0.5 + 0.5;
      vec3 low = mix(${v3(S.horizon)}, ${v3(S.warm || S.horizon)}, toward * toward * toward);
      c = mix(low, ${v3(S.zenith)}, pow(smoothstep(0.0, ${num(S.rise ?? 0.8)}, up), 0.65));
      // Thick cloud is darker and cooler than the thin places light comes through.
      vec3 tint = mix(${v3(S.dark || [0.92, 0.96, 1.04])}, ${v3(S.bright || [1.04, 1.01, 0.97])}, tone);
      c *= tint * mix(1.0, deck, ${num(S.cloud)} * smoothstep(0.0, 0.18, up));
      vec3 sd = vec3(${v2(sunYaw)} * ${num(Math.cos(S.sunElev ?? L.elev))}, ${num(Math.sin(S.sunElev ?? L.elev))});
      float s = max(dot(d, sd), 0.0);
      c += ${v3(S.glow)} * (s * s * s * 0.6 + pow(s, 12.0) * 0.8) * (0.3 + 1.4 * tone);
      ${S.band ? `c += ${v3(S.band)} * exp(-up * ${num(S.bandFall ?? 7)}) * (0.15 + 0.85 * toward * toward) * (0.5 + tone);` : ""}
      c = mix(c, ${v3(S.cloudCol)} * (0.7 + 0.6 * tone), scud);`;
  return {
    // The sky here replaces the renderer's own picture of it.
    skyMap: false, skyCapture: true, skyWarm: 0, glare: 0,
    skyPars: PARS,
    skyGlsl: /* glsl */ `{${common}${body}
      // The sky runs into the haze that lies over the far stands.
      c = mix(${v3(S.mist || L.hazeCol)}, c, smoothstep(-0.01, ${num(S.mistTop ?? 0.12)}, up));
      c = mix(${v3(S.ground)}, c, smoothstep(-0.04, 0.0, d.z));
      ${L.probeFill ? `c += ${v3(L.probeFill)} * (uWxProbe * smoothstep(-0.1, 0.7, d.z));` : ""}
    }`,
  };
}

// Clouds driven across a clear sky on a windy day. They are laid over
// the base look's own dome, which keeps its finish, and are left out of
// the captured light by hiding them.
export function createWindClouds(L, base, U, sunDir) {
  const dusk = L.time === "dusk";
  const avg = (base.skyMap || SKY).avg || SKY.avg, tint = base.skyTint || [1, 1, 1];
  // Lighting that finishes its sky on screen may brighten it there.
  const gain = (base.skyFinish && base.skyFinish.gain) || 1;
  const k = (base.sky ?? 1.2) * gain * (avg[0] * tint[0] * 0.21 + avg[1] * tint[1] * 0.72 + avg[2] * tint[2] * 0.07);
  const sun = base.sunColor || [1, 1, 1];
  const lit = [1, 0.98, 0.95].map((v, i) => v * (0.45 + 0.55 * sun[i]) * k * (dusk ? 2.9 : 3.1));
  const shade = (dusk ? [0.95, 0.9, 1.0] : [0.82, 0.92, 1.1]).map((v) => v * k * (dusk ? 0.95 : 1.05));
  const yaw = base.yaw ?? 0, elev = base.elev ?? 0.8;
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      tWxN: U.tWxN, tWxSky: U.tWxSky, uWxSky: U.uWxSky,
      uSunDir: sunDir || { value: new THREE.Vector3(Math.cos(elev) * Math.cos(yaw), Math.cos(elev) * Math.sin(yaw), Math.sin(elev)) },
      uLit: { value: new THREE.Vector3(...lit) },
      uShade: { value: new THREE.Vector3(...shade) },
      uEdge: { value: new THREE.Vector3(...sun).multiplyScalar(k * 2.5) },
      // The fullest run of cloud stands ahead of the offense.
      uTurn: { value: (L.skyLook.turn ?? 0.4) - 0.25 },
    },
    // Drawn in the opaque pass straight after the sky, so whatever is
    // blended later lies over the clouds.
    side: THREE.BackSide, depthWrite: false,
    blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
    vertexShader: `varying vec3 vD; void main(){ vD = position; vec4 p = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(position, 1.0); gl_Position = p.xyww; }`,
    fragmentShader: /* glsl */ `varying vec3 vD; uniform vec3 uSunDir, uLit, uShade, uEdge; uniform float uTurn;
${PARS}
void main(){
  vec3 d = normalize(vD);
  if (d.z <= 0.05) discard;
  vec2 cu = wxCumulus(d, uTurn);
  float s = max(dot(d, uSunDir), 0.0);
  float cover = cu.y * smoothstep(0.05, 0.2, d.z) * (1.0 - smoothstep(0.93, 0.995, s));
  float body = clamp(0.5 + cu.x * 0.9, 0.0, 1.0);
  vec3 cl = mix(uShade, uLit, body * body * (1.5 - 0.5 * body));
  // Thin edges glow toward the sun.
  cl += uEdge * pow(s, 8.0) * (1.0 - 0.6 * cu.y);
  gl_FragColor = vec4(cl, cover * 0.95);
}`,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(100, 32, 16), mat);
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
