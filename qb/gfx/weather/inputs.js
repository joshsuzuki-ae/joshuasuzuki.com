// What the weather hands every surface of the new renderer. Any part may
// import this; it pulls in none of the weather looks.
//
//   const wx = weatherInputs(light);        // never null, in all 12 looks
//   light.std(params, {
//     tag: "mine", weather: "own",          // weather leaves this material alone
//     uniforms: { ...mine, ...wx.uniforms },
//     fPars: wx.glsl + mine,
//     light: wx.stdLight(),
//   });
//
// World space: yards, +x across the field, +y downfield, +z up. Light is
// linear and in the units of uSunCol: irradiance on a face turned to the
// light, so a white matte face returns color * 0.3183.
import { THREE, CENTER_X, MID_Y } from "../render/shared.js";

export const WEATHER_INPUTS = 1;

const num = (v) => { const r = +(+v).toFixed(5); return Number.isInteger(r) ? r.toFixed(1) : String(r); };
const v3 = (c) => `vec3(${c.map(num).join(", ")})`;
const v4 = (a = 0, b = 0, c = 0, d = 0) => ({ value: new THREE.Vector4(a, b, c, d) });

// Everything a surface may ask for, as clear daylight has it.
const CALM = {
  id: "clear", time: "day", kind: "clear",
  active: false,   // one of the ten weather looks
  relit: false,    // weather replaces the daylight rig: no baked stadium shade
  wet: 0,          // 0 dry .. 1 the game's full rain
  snow: 0,         // 0 bare .. 1 the game's full snowfall
  overcast: 0,     // 0 clear sky .. 1 solid cloud
  night: 0,        // 0 day .. 1 full night
  flood: 0,        // 0 floodlights off .. 1 full
  snowColor: [0.6, 0.62, 0.66],
  banks: [],       // four { dir, at, color, key, glint }
  onPlayers: 1,    // scale of the extra banks on players
  rim: 0,          // rim light the extra banks give players
  lift: 0,         // even fill that keeps players apart from dark stands
  pool: 0,         // how far floodlight falls off past the field's edge
  deepen: 0,       // how far one bank's shadow also dims the others, so each reads
  stands: [0, 0, 0], // floodlight spilling into the stands
  glow: { lamp: 1, house: 1, led: 1, glass: 1 },
  mirror: { low: [0.1, 0.1, 0.1], high: [0.3, 0.4, 0.6] },
  bowl: { hw: CENTER_X + 13, hl: 74, depth: 70, top: 50 },
  ball: 1,         // scale for the ball's own glow
  rigged: false,   // lighting applies floodlight and overcast shading itself (look.rig)
};

function glslFor(W) {
  const lit = W.banks.some((b) => !b.key && b.color.some((c) => c > 0));
  const glints = W.banks.some((b) => b.glint > 0);
  const defs = [["WX_ON", W.active], ["WX_RELIT", W.relit], ["WX_WET", W.wet > 0], ["WX_SNOW", W.snow > 0], ["WX_OVERCAST", W.overcast > 0], ["WX_NIGHT", W.night > 0], ["WX_FLOOD", lit], ["WX_RIGGED", W.rigged]]
    .filter(([, on]) => on).map(([n]) => `#define ${n}`).join("\n");
  return /* glsl */ `
#ifndef WX_INPUTS
#define WX_INPUTS
${defs}
#define wxWet uWxState.x
#define wxSnow uWxState.y
#define wxOvercast uWxState.z
#define wxNight uWxState.w
#define wxFlood uWxRig.x
uniform vec4 uWxState;   // wet, snow, overcast, night
uniform vec4 uWxRig;     // flood, extra banks on players, pool, rim
uniform vec4 uWxGlow;    // scales for lamps, house lights, LED boards, lit windows
uniform vec4 uWxAir;     // xy: way the wind blows (unit), z: cloth lift 0..1, w: speed yd/s
uniform vec4 uWxGust;    // x: seconds, y: flutter phase (radians, runs faster in wind), z: gust now 0..1
uniform vec4 uWxBowl;    // center x, y, half width, half length of the field's surround
const vec3 WX_SNOW_COLOR = ${v3(W.snowColor)};

// A gust passing over ground point p, 0..1. Gusts travel downwind.
float wxGustAt(vec2 p){
  float s = dot(p, uWxAir.xy), c = dot(p, vec2(-uWxAir.y, uWxAir.x)), t = uWxGust.x * (4.0 + uWxAir.w);
  return clamp(0.5 + 0.3 * sin((s - t) * 0.11 + sin(c * 0.07) * 1.5) + 0.2 * sin((s - t * 1.3) * 0.29 + c * 0.13), 0.0, 1.0);
}
// Offset from its tie of a point 'along' (0..1) a cloth 'len' yards long.
// Hangs in still air and stands out downwind from about 8 mph.
vec3 wxFly(float along, float len, float phase){
  float lift = uWxAir.z, d = along * len, ph = uWxGust.y + phase;
  vec2 side = vec2(-uWxAir.y, uWxAir.x);
  float wave = (sin(ph - along * 5.2) * 0.1 + sin(ph * 1.9 - along * 9.0) * 0.035) * len * (0.3 + lift) * along;
  float bob = sin(ph * 1.3 - along * 6.0 + 1.0) * 0.05 * len * along * lift;
  return vec3(uWxAir.xy * d * lift + side * wave, -(1.0 - lift) * d * 0.9 + bob);
}
// Share of a point under snow. up: world normal z. open: 0 sheltered .. 1 open sky. grain: noise about 0.5.
float wxSnowOn(float up, float open, float grain){
  return smoothstep(0.45, 0.8, up + 0.6 * (grain - 0.5)) * open * uWxState.y;
}
// How wet a point is, with the same arguments.
float wxWetOn(float up, float open){
  return (0.4 + 0.6 * smoothstep(0.2, 0.8, up)) * open * uWxState.x;
}
${W.banks.length ? /* glsl */ `uniform vec4 uWxBankDir[4];  // xyz toward the bank, w 1 when the key light supplies it
uniform vec4 uWxBankCol[4];  // rgb irradiance, w glint in reflections
uniform vec4 uWxBankAt[4];   // xyz where the bank hangs
uniform vec4 uWxStands;      // rgb spill, w player lift
uniform vec4 uWxBowlK;       // depth of the stands, height of the rim
vec3 wxBankDir(int i){ return uWxBankDir[i].xyz; }
vec3 wxBankCol(int i){ return uWxBankCol[i].rgb; }
// What a surface adds for bank i: nothing for the bank the key light supplies.
vec3 wxBankAdd(int i){ return uWxBankCol[i].rgb * (1.0 - uWxBankDir[i].w); }
` : /* glsl */ `vec3 wxBankDir(int i){ return vec3(0.0, 0.0, 1.0); }
vec3 wxBankCol(int i){ return vec3(0.0); }
vec3 wxBankAdd(int i){ return vec3(0.0); }
`}uniform vec4 uWxMirrorLo;
uniform vec4 uWxMirrorHi;
${lit ? /* glsl */ `uniform sampler2D tWxShade;
uniform vec4 uWxShadeBox;    // x0, y0, 1/width, 1/height
uniform vec4 uWxShadeMix;    // each extra bank's share of the light on level ground
// Share of the floodlight reaching ground point p. Multiply the key light by it too.
float wxFalloff(vec2 p){
  vec2 q = (p - uWxBowl.xy) / vec2(34.0, 68.0);
  return 1.0 - uWxRig.z * smoothstep(0.55, 1.45, length(q));
}
// Players' shadows from each bank on the ground: 1 lit .. 0 blocked.
vec4 wxVisible(vec2 p){
  vec2 uv = (p - uWxShadeBox.xy) * uWxShadeBox.zw, e = min(uv, 1.0 - uv);
${W.deepen ? `  vec4 s = textureLod(tWxShade, uv, 0.0) * smoothstep(0.0, 0.03, min(e.x, e.y));
  vec4 o = s * step(0.001, uWxShadeMix);
  return 1.0 - max(s, vec4(max(max(o.x, o.y), max(o.z, o.w)) * ${num(W.deepen)}));` : "  return 1.0 - textureLod(tWxShade, uv, 0.0) * smoothstep(0.0, 0.03, min(e.x, e.y));"}
}
// The same for all extra banks together.
float wxAddVisible(vec2 p){ return dot(wxVisible(p), uWxShadeMix); }
// Irradiance the extra banks put on a face at p turned to N, before falloff.
// vis: wxVisible(p.xy) on the ground, vec4(1.0) elsewhere.
vec3 wxAddLight(vec3 N, vec4 vis){
  return wxBankAdd(0) * (max(dot(N, uWxBankDir[0].xyz), 0.0) * vis.x)
       + wxBankAdd(1) * (max(dot(N, uWxBankDir[1].xyz), 0.0) * vis.y)
       + wxBankAdd(2) * (max(dot(N, uWxBankDir[2].xyz), 0.0) * vis.z)
       + wxBankAdd(3) * (max(dot(N, uWxBankDir[3].xyz), 0.0) * vis.w);
}
// Floodlight spilling over the stands at p, as irradiance. Multiply by 0.3183 * albedo.
vec3 wxStandsAt(vec3 p){
  vec2 q = p.xy - uWxBowl.xy;
  float swell = 0.86 + 0.14 * sin(atan(q.y * 0.6, q.x + 1e-4) * 9.0 + 1.0);
  float out_ = length(max(abs(q) - uWxBowl.zw, 0.0));
  float inside = 1.0 - smoothstep(uWxBowlK.x * 0.88, uWxBowlK.x * 1.14, out_);
  return uWxStands.rgb * (swell * mix(1.2, 0.42, smoothstep(8.0, uWxBowlK.y * 0.95, p.z)) * mix(0.15, 1.0, inside));
}
// The same on a face turned to N: faces looking into the bowl take more.
vec3 wxStandsOn(vec3 p, vec3 N){
  vec3 toF = normalize(vec3((uWxBowl.xy - p.xy) * vec2(1.0, 0.5), 30.0));
  return wxStandsAt(p) * clamp(dot(N, toF) * 0.6 + 0.45, 0.0, 1.0);
}
// Diffuse and one glint from the extra banks, for a standing surface.
void wxAddShade(vec3 p, vec3 N, vec3 V, vec3 alb, float rough, float k, float rim, inout vec3 dif, inout vec3 spe){
  float nv = clamp(dot(N, V), 0.0, 1.0), a = max(rough * rough, 0.03), edge = 1.0 - nv;
  float F = 0.03 + 0.5 * edge * edge * edge * edge * edge;
  for (int i = 0; i < 4; i++) {
    vec3 D = uWxBankDir[i].xyz, c = wxBankAdd(i) * (0.3183 * k);
    float nl = dot(N, D), nh = clamp(dot(N, normalize(D + V)), 0.0, 1.0);
    dif += alb * c * clamp((nl + 0.15) / 1.15, 0.0, 1.0);
    float t = 1.0 / (nh * nh * (a * a - 1.0) + 1.0);
    spe += c * (min(a * a * t * t, 60.0) * F * clamp(nl * 4.0, 0.0, 1.0));
    spe += c * (0.12 + 0.88 * alb) * (pow(edge, 3.5) * clamp(nl * 1.4, 0.0, 1.0) * clamp(0.3 - dot(D, V), 0.0, 1.0) * rim);
  }
}
` : /* glsl */ `float wxFalloff(vec2 p){ return 1.0; }
vec4 wxVisible(vec2 p){ return vec4(1.0); }
float wxAddVisible(vec2 p){ return 1.0; }
vec3 wxAddLight(vec3 N, vec4 vis){ return vec3(0.0); }
vec3 wxStandsAt(vec3 p){ return vec3(0.0); }
vec3 wxStandsOn(vec3 p, vec3 N){ return vec3(0.0); }
void wxAddShade(vec3 p, vec3 N, vec3 V, vec3 alb, float rough, float k, float rim, inout vec3 dif, inout vec3 spe){}
`}// Radiance a wet face at p mirrors along R: stands low, sky high, and the
// banks drawn out into streaks. rough 0..1 widens them. No Fresnel applied.
vec3 wxReflect(vec3 p, vec3 R, float rough){
  vec3 env = mix(uWxMirrorLo.rgb, uWxMirrorHi.rgb, smoothstep(0.05, 0.4, R.z));
${glints ? `  float wide = mix(0.05, 0.3, rough);
  vec2 a = normalize(R.xy + 1e-5);
  for (int i = 0; i < 4; i++) {
    vec3 D = normalize(uWxBankAt[i].xyz - p);
    vec2 b = normalize(D.xy + 1e-5);
    float side = a.x * b.y - a.y * b.x, up = R.z - D.z;
    float f = step(0.0, dot(a, b)) * exp(-(side * side) / (wide * wide) - up * up / (0.04 + 0.5 * rough));
    env += uWxBankCol[i].rgb / max(max(uWxBankCol[i].r, max(uWxBankCol[i].g, uWxBankCol[i].b)), 1e-3) * (f * uWxBankCol[i].w);
  }
` : ""}  return env;
}
#endif
`;
}

let blank = null;
function blankShade() {
  if (!blank) { blank = new THREE.DataTexture(new Uint8Array(4), 1, 1); blank.needsUpdate = true; }
  return blank;
}

// Builds the inputs of one look. The weather looks call this; a test may
// call it too and hang the result on a look as `weather`.
export function createWeatherInputs(spec = {}) {
  const W = { ...CALM, ...spec, glow: { ...CALM.glow, ...spec.glow }, mirror: { ...CALM.mirror, ...spec.mirror }, bowl: { ...CALM.bowl, ...spec.bowl } };
  W.version = WEATHER_INPUTS;
  W.banks = W.banks.slice(0, 4).map((b) => ({ key: false, glint: 0, ...b }));
  while (W.banks.length && W.banks.length < 4) W.banks.push({ dir: [0, 0, 1], at: [CENTER_X, MID_Y, 60], color: [0, 0, 0], key: false, glint: 0 });
  const B = W.bowl, G = W.glow;
  const share = W.banks.map((b) => (b.key ? 0 : (b.color[0] + b.color[1] + b.color[2]) * Math.max(b.dir[2], 0)));
  const total = share.reduce((s, v) => s + v, 0);
  W.lit = total > 0;
  const U = {
    uWxState: v4(W.wet, W.snow, W.overcast, W.night),
    uWxRig: v4(W.flood, W.onPlayers, W.pool, W.rim),
    uWxGlow: v4(G.lamp, G.house, G.led, G.glass),
    uWxAir: v4(1, 0, 0, 0),
    uWxGust: v4(0, 0, 0.5, 0),
    uWxBowl: v4(CENTER_X, MID_Y, B.hw, B.hl),
    uWxMirrorLo: v4(...W.mirror.low, 0),
    uWxMirrorHi: v4(...W.mirror.high, 0),
  };
  if (W.banks.length) Object.assign(U, {
    uWxBankDir: { value: W.banks.map((b) => new THREE.Vector4(...b.dir, b.key ? 1 : 0)) },
    uWxBankCol: { value: W.banks.map((b) => new THREE.Vector4(...b.color, b.glint)) },
    uWxBankAt: { value: W.banks.map((b) => new THREE.Vector4(...b.at, 1)) },
    uWxStands: v4(...W.stands, W.lift),
    uWxBowlK: v4(B.depth, B.top, 0, 0),
  });
  if (W.lit) Object.assign(U, {
    tWxShade: { value: blankShade() },
    uWxShadeBox: v4(0, 0, 1, 1),
    uWxShadeMix: v4(...share.map((v) => v / total)),
  });
  W.uniforms = U;
  W.glsl = glslFor(W);
  // Live wind, updated every frame: velocity in yd/s, its speed, cloth lift and gust.
  W.wind = { x: 0, y: 0, speed: 0, lift: 0, gust: 0.5, now: 0 };

  // Snippet for `o.light` of a standard material: the extra banks, falloff
  // and, on players, rim and fill. Needs wx.glsl in fPars.
  W.stdLight = ({ player = false, occ = player ? "mix(0.5, 1.0, gxAo)" : "mix(0.3, 1.0, gxAo)", scale = 1, gloss = 1 } = {}) => {
    if (W.rigged) return "";
    if (W.lit) return `{
  float wxK = wxFalloff(vGxW.xy);
  vec3 wxD = vec3(0.0), wxS = vec3(0.0);
  wxAddShade(vGxW, gwn, normalize(cameraPosition - vGxW), material.diffuseContribution, material.roughness, (${occ}) * wxK * ${player ? "uWxRig.y" : "1.0"} * ${num(scale)}, ${player ? "uWxRig.w * 1.4" : "0.0"}, wxD, wxS);
  reflectedLight.directDiffuse = reflectedLight.directDiffuse * wxK + wxD;
  reflectedLight.directSpecular = reflectedLight.directSpecular * wxK + wxS * ${num(gloss)};
  ${player && W.lift ? "reflectedLight.indirectDiffuse += (material.diffuseContribution * 0.5 + 0.006) * uWxStands.w;" : ""}
}`;
    if (player && W.overcast > 0) return "reflectedLight.indirectDiffuse *= mix(0.82, 1.12, clamp(gwn.z * 0.5 + 0.5, 0.0, 1.0));";
    return "";
  };
  // Snippet for `o.normal` of a standard material: plain wet and snow response.
  W.stdSurface = ({ open = "1.0", grain = "0.5", wet = 1, snow = 1 } = {}) => {
    if (!W.wet && !W.snow) return "";
    const up = "float wxUp = inverseTransformDirection(nonPerturbedNormal, viewMatrix).z;";
    return `{ ${up}
  ${W.wet ? `float wxW = wxWetOn(wxUp, ${open}) * ${num(wet)};
  diffuseColor.rgb *= 1.0 - 0.25 * wxW * (1.0 - metalnessFactor);
  roughnessFactor = mix(roughnessFactor, min(roughnessFactor, 0.3 + 0.3 * roughnessFactor), wxW * 0.8);` : ""}
  ${W.snow ? `float wxN = wxSnowOn(wxUp, ${open}, ${grain}) * ${num(snow)};
  diffuseColor.rgb = mix(diffuseColor.rgb, WX_SNOW_COLOR, wxN * 0.92);
  roughnessFactor = mix(roughnessFactor, 0.85, wxN);
  metalnessFactor *= 1.0 - wxN;` : ""}
}`;
  };
  return W;
}

// Advances the live wind. For the weather looks and for tests.
export function blowInputs(W, now, wind) {
  const x = wind ? wind.x || 0 : 0, y = wind ? wind.y || 0 : 0, sp = Math.hypot(x, y);
  const a = W.uniforms.uWxAir.value, g = W.uniforms.uWxGust.value, L = W.wind;
  const dt = Math.min(Math.max(now - L.now, 0), 0.1);
  const gust = sp > 0.2 ? Math.min(1, Math.max(0, 0.5 + 0.3 * Math.sin(now * 0.7) + 0.2 * Math.sin(now * 1.9 + 1.3))) : 0;
  const lift = Math.min(1, (sp / 4) * (0.85 + 0.3 * gust));
  if (sp > 0.2) a.set(x / sp, y / sp, lift, sp); else { a.z = 0; a.w = 0; }
  g.x = now % 3600;
  g.y = (g.y + dt * (3 + sp * 0.8) * (0.8 + 0.4 * gust)) % (Math.PI * 2000);
  g.z = gust;
  Object.assign(L, { x, y, speed: sp, lift: a.z, gust, now });
}

const calm = new WeakMap();
// The weather inputs of the world `light` belongs to.
export function weatherInputs(light) {
  const look = (light && light.look) || {};
  if (look.weather && look.weather.version) return look.weather;
  if (light && calm.has(light)) return calm.get(light);
  const avg = light && light.U && light.U.uSkyAvg ? light.U.uSkyAvg.value.toArray() : CALM.mirror.high;
  const W = createWeatherInputs({ id: look.id || "clear", time: look.id === "afternoon" ? "dusk" : "day", mirror: { low: avg.map((v) => v * 0.4), high: avg } });
  if (light) calm.set(light, W);
  return W;
}

// Whether a material answers the weather itself.
export const ownsWeather = (o, material) => (o && o.weather === "own") || !!(material && material.userData && material.userData.weather === "own");
