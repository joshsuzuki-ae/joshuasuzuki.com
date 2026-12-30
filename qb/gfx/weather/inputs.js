// What the weather hands every surface of the new renderer. Any part may
// import this; it pulls in none of the weather looks. The GLSL of each
// kind of response lives in inputs-*.js.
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
import { gustGlsl, blow, more as windMore } from "./inputs-wind.js";
import { surfaceGlsl, reflectGlsl, stdSurface, more as surfaceMore } from "./inputs-surface.js";
import { shadeGlsl, addShadeGlsl, stdLight, more as floodMore } from "./inputs-flood.js";
import { standsGlsl, more as standsMore } from "./inputs-stands.js";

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

${gustGlsl(W)}${surfaceGlsl(W)}${W.banks.length ? /* glsl */ `uniform vec4 uWxBankDir[4];  // xyz toward the bank, w 1 when the key light supplies it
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
${shadeGlsl(W)}// Irradiance the extra banks put on a face at p turned to N, before falloff.
// vis: wxVisible(p.xy) on the ground, vec4(1.0) elsewhere.
vec3 wxAddLight(vec3 N, vec4 vis){
  return wxBankAdd(0) * (max(dot(N, uWxBankDir[0].xyz), 0.0) * vis.x)
       + wxBankAdd(1) * (max(dot(N, uWxBankDir[1].xyz), 0.0) * vis.y)
       + wxBankAdd(2) * (max(dot(N, uWxBankDir[2].xyz), 0.0) * vis.z)
       + wxBankAdd(3) * (max(dot(N, uWxBankDir[3].xyz), 0.0) * vis.w);
}
${standsGlsl(W)}${addShadeGlsl(W)}` : /* glsl */ `float wxFalloff(vec2 p){ return 1.0; }
vec4 wxVisible(vec2 p){ return vec4(1.0); }
float wxAddVisible(vec2 p){ return 1.0; }
vec3 wxAddLight(vec3 N, vec4 vis){ return vec3(0.0); }
vec3 wxStandsAt(vec3 p){ return vec3(0.0); }
vec3 wxStandsOn(vec3 p, vec3 N){ return vec3(0.0); }
void wxAddShade(vec3 p, vec3 N, vec3 V, vec3 alb, float rough, float k, float rim, inout vec3 dif, inout vec3 spe){}
`}${reflectGlsl(W, glints)}#endif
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
  for (const more of [windMore, surfaceMore, floodMore, standsMore]) Object.assign(U, more(W));
  W.uniforms = U;
  W.glsl = glslFor(W);
  // Live wind, updated every frame: velocity in yd/s, its speed, cloth lift and gust.
  W.wind = { x: 0, y: 0, speed: 0, lift: 0, gust: 0.5, now: 0 };

  // Snippet for `o.light` of a standard material: the extra banks, falloff
  // and, on players, rim and fill. Needs wx.glsl in fPars.
  W.stdLight = ({ player = false, occ = player ? "mix(0.5, 1.0, gxAo)" : "mix(0.3, 1.0, gxAo)", scale = 1, gloss = 1 } = {}) => {
    if (W.rigged) return "";
    return stdLight(W, { player, occ, scale, gloss });
  };
  // Snippet for `o.normal` of a standard material: plain wet and snow response.
  W.stdSurface = ({ open = "1.0", grain = "0.5", wet = 1, snow = 1 } = {}) => {
    return stdSurface(W, { open, grain, wet, snow });
  };
  return W;
}

// Advances the live wind. For the weather looks and for tests.
export function blowInputs(W, now, wind) {
  blow(W, now, wind);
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
