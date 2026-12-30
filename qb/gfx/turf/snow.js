// Snow on the turf. Fills in the pieces of W that ../weather/turf.js lists.
import { CENTER_X } from "../render/shared.js";

const num = (v) => { const r = +(+v).toFixed(4); return Number.isInteger(r) ? r.toFixed(1) : String(r); };

// Inside tLight.
export const SNOW_LIGHT = "// Snow scatters light sideways under a low view.\n  amb *= 1.0 - 0.14 * g2 * tCov;";

const SNOW_LINES = /* glsl */ `
  float w = ln * max(keep, 0.94), bound = 0.0;
  // Border and boundary lie outside the field, so most of it skips them.
  if (ins.z < 0.1 + max(ft.x, ft.y)) {
    // The white border lies under the snow and shows a little brighter.
    float border = gBand(ins.z + 1.2, 0.8, bpx);
    alb = mix(alb, TSNOW * 1.06, border * 0.6);
    bound = gBound(p, ft, ins.x) * max(keep, 0.97);
  }
  float tSnowInk = max(w, num.y * 0.12);
  if (max(tSnowInk, bound) > 0.0) {
    // Dye sprayed on snow takes up its lumps and lets a little show through.
    vec3 dye = mix(TLINE, TSNOW * 0.5, saturate(0.06 + (shade - 1.0) * 0.4 + (tLump - 1.0) * 0.6));
    alb = mix(alb, dye, tSnowInk);
    alb = mix(alb, dye, bound);
    painted = max(painted, max(w, bound));
  }
`;

// C: { wx, light, wet, snow, relit, rig, floods, cloud, soft, wind, night }.
// Under floodlights and at dusk the trodden middle settles into a softer,
// greyer cover, so a ball crossing it stands out.
const late = (C) => !!C.night || ((C.wx && C.wx.night) || 0) >= 0.5;
export function snowTurf(W, C) {
  const dusk = late(C), pick = (day, dim) => (dusk ? dim : day);
  W.contact = pick("0.6", "0.8"); W.sole = pick("0.45", "0.65"); // Snow throws light back into every hollow.
  // A dark edge keeps the lines of play readable on white.
  W.overlayEdge = "float ew = 0.14 + max(0.09, ft.y); float oe = gBand(da, ew, ft.y); if (uLines.w > 0.5) oe = max(oe, gBand(db, ew, ft.y)); col *= 1.0 - 0.8 * oe * inside;";
  W.head = /* glsl */ `
// Trodden snow on the field sits a little under fresh snow and cooler, so
// white uniforms stand off it.
const vec3 TSNOW = WX_SNOW_COLOR * vec3(0.86, 0.88, 0.93);
const vec3 TLINE = vec3(0.034, 0.037, 0.045);`;
    // Here tTuft holds trodden snow: height and its two slopes.
    W.site = /* glsl */ `
  {
    vec3 lo = tN(textureGrad(tMacro, ROT * p * (MT * 0.5) + 0.11, dx * (MT * 0.5), dy * (MT * 0.5)).rgb);
    float off_ = smoothstep(0.5, 5.0, -ins.z - 2.0 + lo.g * 0.6);
    float mid = 1.0 - smoothstep(4.0, 18.0, abs(p.x - ${num(CENTER_X)}));
    g.churn = saturate(0.45 * mid + 0.55 * saturate(fld.r * 1.1 + fld.b * 0.3) + 0.1 * lo.g + 0.4 * live) * (1.0 - off_ * 0.85);
    float c = 0.88 + 0.07 * lo.r + 0.07 * b.g - 0.33 * g.churn - 0.24 * live;
    // A little thinner over the painted end zones.
    c *= mix(1.0, 0.64, saturate(-ins.y) * saturate(ins.x));
    g.site = mix(c, 1.08, off_) - (1.0 - wxSnow) * 0.8;
  }`;
    // Snow buries divots, and scuffs under it only grey it a little. Their
    // average share, fitted over churn and distance, stands in for the
    // scar map, which would otherwise be read across the whole field.
    W.scars = /* glsl */ `
  show = 0.0;
  g.scuff = g.churn * g.churn * (0.1 + 0.075 * smoothstep(0.02, 0.07, fp)) * (1.0 - 0.75 * smoothstep(0.08, 0.26, fp));`;
    W.fetch = "g.col *= vec3(0.95, 1.0, 1.0);";
    W.cover = /* glsl */ `{
  // Snow fills the gaps between blades first; far off that settles to its share.
  float farS = smoothstep(0.01, 0.05, px);${pick("", `
  // Calmer from a few yards off, and most from above.
  float tCalm = max(smoothstep(0.004, 0.02, px) * 0.6, smoothstep(4.5, 8.0, cameraPosition.z));`)}
  vec2 sunH = uSunW.xy / max(length(uSunW.xy), 0.3);
  // The slope across the light, which the relief leaves unused, breaks up
  // the cover without another lookup. It eases off as a finer map would.
  float speck = dot(tf.gb, vec2(-sunH.y, sunH.x)) * mix(1.0, 0.7, smoothstep(0.005, 0.025, px));
  float fine = ((0.5 - hv) * 1.3 * nearK + (1.0 - clamp(1.0 + tone * 3.0, 0.6, 1.4)) * 0.9 + speck * 0.06 + tf.r * 0.06 + broad * 0.04) * (0.7 + 0.7 * g.churn);
  float c = g.site + fine * mix(1.0, 0.55, farS)${pick("", " * (1.0 - 0.5 * tCalm)")} - g.scuff * 0.12;
  float soft = mix(0.15, 0.38, smoothstep(0.003, 0.05, px))${pick("", " + 0.12 * tCalm")};
  tCov = smoothstep(0.5 - soft, 0.5 + soft, c) * 0.95;
  // Grass showing through still wears a dusting.
  grass = mix(grass, vec3(0.07, 0.076, 0.05), 0.35 * g.churn);
  grass = mix(grass, TSNOW * 0.8, 0.07 * saturate(g.site) * (0.6 + hv * 0.8));${pick("", `
  grass = mix(grass, mix(g.col, TSNOW * 0.7, 0.28), 0.65 * tCalm * saturate(g.site * 1.3));`)}
  under *= 1.0 - tCov;
  // Packed snow is greyer and bluer than fresh.
  float pack = saturate(g.churn * 0.7 + g.scuff * 0.4 + g.live * 0.4);
  tPack = pack;
  // Relief, rougher where it has been trodden. Hollows hold less sky.
  float rough = ${pick("0.5 + 0.9 * pack", "(0.5 + 0.9 * pack) * (1.0 - 0.45 * tCalm)")};
  tLump = 1.0 + rough * (0.1 * dot(tf.gb, -sunH) + 0.045 * tf.r + 0.035 * broad + 0.035 * speck) - 0.07 * g.scuff + 0.4 * tone${pick("", " * (1.0 - 0.6 * tCalm)")};
  nrm = mix(nrm, -tf.gb * 0.14 * rough, tCov);
  micro = mix(micro, 1.0, tCov);
}`;
    W.pars = "float tPack = 0.0, tLump = 1.0;";
    W.under = /* glsl */ `
  vec3 snowC = TSNOW * mix(vec3(1.0), vec3(0.84, 0.87, 0.93), tPack) * (clamp(tLump, 0.7, 1.2) * (1.0 + 0.025 * g.tone));${pick("", `
  // Seen from above, the field sits a shade under white cloth.
  snowC *= mix(vec3(1.0), vec3(0.88, 0.9, 0.94), smoothstep(4.5, 8.0, cameraPosition.z));`)}
  alb = mix(alb, snowC, tCov);`;
    W.zone = "alb = mix(alb, snowC, tCov * zone);";
    W.lines = SNOW_LINES;
    W.bladeKeep = /* glsl */ `
    // Fewer blades stand out of deeper snow, and the boundary is kept clear.
    float open = saturate((1.08 - g.site + g.scuff * 0.1) * 1.7);
    keep *= saturate((open - fract(r5 * 7.3 + r2) * 0.9) * 3.0);
    keep *= smoothstep(0.2, 0.28, abs(tIn(root).z + 0.2));`;
    W.bladeH = "h *= mix(1.05, 0.75, saturate(g.site));";
    W.bladeCover = "tCov = saturate((g.site - 0.22) * 1.5) * mix(0.45, 1.0, fract(r3 * 5.1 + r1)) * (0.55 + 0.4 * t); tPack = g.churn * 0.7;";
}

// Declarations and statements added to the turf's shaders (see glsl.js).
export const hooks = (W) => ({});
// Runtime state of this part (see turf.js).
export const part = (ctx) => null;
