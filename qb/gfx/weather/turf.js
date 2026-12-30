// How the turf answers floodlight, cloud, rain, snow and wind. ../turf/
// asks turfWeather() for the pieces of shader that change with the weather
// and builds its own materials around them. Floodlight, rain and snow
// each live in a file of their own under ../turf/.
import { CENTER_X, MID_Y } from "../render/shared.js";
import { floodlight } from "../turf/floods.js";
import { dayLight } from "../turf/lawn.js";
import { DRY_LINES } from "../turf/paint.js";
import { wetTurf } from "../turf/rain.js";
import { snowTurf, SNOW_LIGHT } from "../turf/snow.js";

const num = (v) => { const r = +(+v).toFixed(4); return Number.isInteger(r) ? r.toFixed(1) : String(r); };

export const dirOf = ({ yaw, elev }) => [Math.cos(elev) * Math.cos(yaw), Math.cos(elev) * Math.sin(yaw), Math.sin(elev)];

// How much of the key light falls on the field at a point.
export const poolGlsl = (L) => L.pool ? /* glsl */ `
float wxPool(vec2 p){
  vec2 q = (p - vec2(${num(CENTER_X)}, ${num(MID_Y)})) / vec2(34.0, 68.0);
  return 1.0 - ${num(L.pool)} * smoothstep(0.55, 1.45, length(q));
}` : "float wxPool(vec2 p){ return 1.0; }";

// Every turf material answers the weather itself.
export const turfMaterial = (o) => o;

// wx: weatherInputs(light). light: the renderer's lighting.
export function turfWeather(wx, light = {}) {
  const wet = wx.wet > 0, snow = wx.snow > 0, relit = !!wx.relit;
  const rig = (light.version || 1) >= 2 && (wx.rigged || !!light.rig);
  const rigFloods = rig && (wx.lit || !!(light.rig && light.rig.floodlit));
  const floods = rig ? rigFloods : !!wx.lit;
  const cloud = Math.min(1, Math.max(wx.overcast || 0, rig && light.rig ? light.rig.overcast || 0 : 0));
  const soft = relit || cloud > 0 || floods;
  const wind = !!wx.active && !snow;
  const night = (wx.night || 0) > 0.6 || floods;

  const C = { wx, light, wet, snow, relit, rig, floods, cloud, soft, wind, night };
  const F = floodlight(C);

  const sheen = !soft ? 1 : wet ? 0.8 : floods ? 0.85 : 0.7;
  const amb = /* glsl */ `
  vec3 amb = dAlb * irr * (0.3183 * ao * (1.0 + 0.3 * g2 * graze * leafy));
  amb += irr * (0.3183 * 0.01 * g2 * graze * ao);`;
  const lit = !soft ? dayLight(amb) : /* glsl */ `
  float nl = mix(L.z, max(0.0, dot(N, L)), ${floods && !cloud ? "0.6" : "0.45"});
  vec3 dir = dAlb * sunL * (nl * sh * 0.3183 * 1.08);
  ${F.light}${amb}
  ${snow ? SNOW_LIGHT : ""}
  return dir + amb;`;

  const W = {
    wet, snow, floods, soft, wind, rig, ownFloods: rig, cloud, night, wx,
    glsl: wx.glsl, uniforms: wx.uniforms, floodPars: F.pars, floodGround: F.ground, floodBlade: F.blade,
    sheen: num(sheen), light: lit,
    hard: num(!soft ? 1 : floods && !cloud ? 0.75 : 0.45), // how hard the key light models the blades
    contact: num(cloud > 0.5 ? 1.1 : floods ? 1.05 : 1),
    sole: num(1),
    soil: wet || snow ? "vec3(0.062, 0.045, 0.03)" : "vec3(0.1, 0.076, 0.05)",
    overlayLit: relit ? `lit = ${night ? "1.25" : "1.2"} * (0.55 + 0.4 * lit);` : "",
    overlayK: relit ? "0.9" : "0.82",
    overlayEdge: "",
    head: "",
    site: "", scars: "", scarred: "", fetch: "", pars: "", under: "", zone: "", lines: DRY_LINES, over: "",
    cover: "", after: "",
    bladeKeep: "", bladeH: "", bladeCover: "", bladeLit: "",
  };

  if (wind) {
    // Gusts lay the blades over in passing waves.
    W.cover = /* glsl */ `
float gust = (wxGustAt(gp) - 0.5) * saturate((uWxAir.w - 3.0) / 7.0);
sheen += gust * 0.12 * dot(uWxAir.xy, -V.xy) * g.relief;`;
    W.bladeH = "bend += uWxAir.xy * h * 0.35 * saturate((uWxAir.w - 3.0) / 7.0) * (wxGustAt(root) + 0.25 * sin(uWxGust.y * 2.0 + r2 * 6.28));";
  }

  if (wet) wetTurf(W, C);
  if (snow) snowTurf(W, C);
  Object.assign(W, F.set);
  return W;
}
