// How the turf answers floodlight, cloud, rain, snow and wind. ../turf/
// asks turfWeather() for the pieces of shader that change with the weather
// and builds its own materials around them.
import { CENTER_X, MID_Y } from "../render/shared.js";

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

const DRY_LINES = /* glsl */ `
  // The six-foot white border, with a stripe of the home color let into it.
  float border = gBand(ins.z + 1.0, 1.0, bpx);
  ln = max(ln, border);
  vec3 white = vec3(0.6, 0.61, 0.585) * mix(1.0, shade, 0.85) * (1.0 + 0.02 * g.tone);
  float w = ln * keep;
  alb = mix(alb, white, max(w, num.y * 0.08 * keep));
  if (border > 0.0) alb = mix(alb, uZone * shade, gBand(ins.z + 1.72, 0.1, bpx) * keep * 0.9);
  painted = max(painted, w);
`;

const SNOW_LINES = /* glsl */ `
  // The white border lies under the snow and shows a little brighter.
  float border = gBand(ins.z + 1.2, 0.8, bpx);
  alb = mix(alb, TSNOW * 1.06, border * 0.6);
  float w = ln * max(keep, 0.94);
  // Dye sprayed on snow takes up its lumps and lets a little show through.
  vec3 dye = mix(TLINE, TSNOW * 0.5, saturate(0.06 + (shade - 1.0) * 0.4 + (tLump - 1.0) * 0.6));
  alb = mix(alb, dye, max(w, num.y * 0.12));
  float bound = gBound(p, ft, ins.x) * max(keep, 0.97);
  alb = mix(alb, dye, bound);
  painted = max(painted, max(w, bound));
`;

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

  // Light from the banks the key light does not carry, as radiance off a
  // white face, and the share of the key light reaching that point.
  const floodPars = rig ? /* glsl */ `
#ifdef GX_LIGHT
float tPool(vec2 p){ return gxPool(p); }
vec3 tFloods(vec2 p, vec3 N){ return ${floods ? "gxFloods(vec3(p, 0.0), N)" : "vec3(0.0)"}; }
#else
float tPool(vec2 p){ return 1.0; }
vec3 tFloods(vec2 p, vec3 N){ return vec3(0.0); }
#endif
` : floods ? /* glsl */ `
float tPool(vec2 p){ return wxFalloff(p); }
vec3 tFloods(vec2 p, vec3 N){ return wxAddLight(N, wxVisible(p)) * (0.3183 * wxFalloff(p)); }
` : "float tPool(vec2 p){ return 1.0; }\nvec3 tFloods(vec2 p, vec3 N){ return vec3(0.0); }";

  const sheen = !soft ? 1 : wet ? 0.8 : floods ? 0.85 : 0.7;
  const amb = /* glsl */ `
  vec3 amb = dAlb * irr * (0.3183 * ao * (1.0 + 0.3 * g2 * graze * leafy));
  amb += irr * (0.3183 * 0.01 * g2 * graze * ao);`;
  const lit = !soft ? /* glsl */ `
  // Steeper light response eases off at grazing views, where only tips show.
  float nl = max(0.0, mix(L.z, dot(N, L), 0.8));
  nl = mix(nl, L.z * (1.0 + 0.1 * g2), 0.3 * g2);
  float o = saturate(dot(V, L)); o *= o; o *= o;
  vec3 dir = dAlb * sunL * (nl * sh * 0.3183 * 1.12 * (1.0 + 0.3 * o * leafy));
  float back = saturate(-dot(V.xy, L.xy) * 1.5);
  dir += alb * sunL * vec3(0.13, 0.18, 0.06) * (back * back * g2 * sh * leafy);
  vec3 H = normalize(V + L);
  float sp = saturate(dot(N, H)); sp *= sp; sp *= sp; sp *= sp;
  float lobe = (0.004 + 0.014 * g2) * clamp(1.0 + 3.5 * s, 0.3, 2.4);
  vec3 spec = sunL * (sh * sp * lobe);${amb}
  return dir + amb + spec;` : /* glsl */ `
  float nl = mix(L.z, max(0.0, dot(N, L)), ${floods && !cloud ? "0.6" : "0.45"});
  vec3 dir = dAlb * sunL * (nl * sh * 0.3183 * 1.08);
  ${floods ? "dir += dAlb * tMore * (1.08 * (0.4 + 0.6 * ao));" : ""}${amb}
  ${snow ? "// Snow scatters light sideways under a low view.\n  amb *= 1.0 - 0.14 * g2 * tCov;" : ""}
  return dir + amb;`;

  const W = {
    wet, snow, floods, soft, wind, rig, ownFloods: rig,
    glsl: wx.glsl, uniforms: wx.uniforms, floodPars,
    sheen: num(sheen), light: lit,
    hard: num(!soft ? 1 : floods && !cloud ? 0.75 : 0.45), // how hard the key light models the blades
    // Snow throws light back into every hollow.
    contact: num(snow ? 0.6 : cloud > 0.5 ? 1.1 : floods ? 1.05 : 1),
    sole: num(snow ? 0.45 : 1),
    soil: wet || snow ? "vec3(0.062, 0.045, 0.03)" : "vec3(0.1, 0.076, 0.05)",
    overlayLit: relit ? `lit = ${night ? "1.25" : "1.2"} * (0.55 + 0.4 * lit);` : "",
    overlayK: relit ? "0.9" : "0.82",
    // A dark edge keeps the lines of play readable on white.
    overlayEdge: snow ? "float ew = 0.14 + max(0.09, ft.y); float oe = gBand(da, ew, ft.y); if (uLines.w > 0.5) oe = max(oe, gBand(db, ew, ft.y)); col *= 1.0 - 0.8 * oe * inside;" : "",
    head: snow ? /* glsl */ `
// Trodden snow on the field sits a little under fresh snow and cooler, so
// white uniforms stand off it.
const vec3 TSNOW = WX_SNOW_COLOR * vec3(0.86, 0.88, 0.93);
const vec3 TLINE = vec3(0.034, 0.037, 0.045);` : "",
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

  if (wet) {
    W.site = /* glsl */ `
  {
    vec3 lo = tN(textureGrad(tMacro, ROT * p * (MT * 0.6) + 0.11, dx * (MT * 0.6), dy * (MT * 0.6)).rgb);
    g.churn = saturate(fld.r * 1.1 + fld.b * 0.5);
    // Water gathers in low and trodden places.
    g.site = saturate(0.55 + 0.18 * lo.r + 0.12 * b.g + 0.22 * g.churn + 0.12 * live) * wxWet;
  }`;
    W.scars = "show = saturate(show * 1.2 + 0.04 * g.churn * wxWet);";
    W.fetch = /* glsl */ `
  // Rain turns wear to mud.
  g.col = mix(g.col, vec3(0.052, 0.042, 0.027) * (1.0 + b.r * 0.18), saturate(g.wear * 1.4 + smoothstep(0.5, 1.0, fld.r + 0.1 * b.r) * 0.45) * 0.7 * wxWet);
  g.divot = saturate(g.divot * 1.3);`;
    W.over = "alb *= mix(vec3(1.0), mix(vec3(0.6, 0.74, 0.68), vec3(0.88), painted), wxWet);";
    const glints = (wx.banks || []).some((b) => b.glint > 0);
    W.pars = /* glsl */ `
${glints ? `// The lamps over each end zone, drawn out down the length of the field.
float tEndGlint(vec3 R, float wide){
  vec2 a = normalize(R.xy + 1e-5);
  float up = R.z - 0.42;
  return exp(-(a.x * a.x) / (wide * wide) - up * up * 4.0);
}` : ""}
vec3 tMirror(vec2 p, vec3 V, vec2 jit, float wet, float pool, float grain, float sheen, float ao){
  vec3 N = normalize(vec3(jit, 1.0));
  vec3 R = reflect(-V, N); R.z = max(R.z, 0.02);
  float F = 0.07 + 0.9 * pow(1.0 - saturate(dot(V, N)), 4.0);
  vec3 env = wxReflect(vec3(p, 0.0), R, mix(0.5, 0.25, pool));
  ${glints ? "env += wxBankCol(0) / max(max(wxBankCol(0).r, max(wxBankCol(0).g, wxBankCol(0).b)), 1e-3) * (0.4 * tEndGlint(R, mix(0.18, 0.1, pool)));" : ""}
  float k = wet * clamp(0.92 + 1.2 * (grain - 1.0) + 0.8 * sheen, 0.2, 1.6);
  k = mix(k, 1.3 * wet + 0.1, pool);
  return env * (F * k * ${night ? "0.95" : "0.36"}) * ao * ao;
}`;
    W.after = /* glsl */ `{
  float pool = smoothstep(0.72, 1.0, g.site + 0.2 * g.divot) * (1.0 - 0.7 * painted);
  vec2 jit = (tf.gb * 0.035 + (cn - 0.5).gb * 0.2 * nearK + (grain - 1.0) * 0.05) * (1.0 - 0.6 * pool) + nrm * 0.5 - g.lean * 0.02;
  lit += tMirror(gp, V, jit, saturate(g.site + 0.3 * g.divot - 0.15 * under), pool, grain, sheen, con * sole * wall) * (1.0 - 0.55 * painted);
}`;
    W.bladeH += "\n    h *= 1.0 - 0.15 * wxWet;";
    W.bladeLit = /* glsl */ `
    // Beads of water on the tips, and the sky's sheen along wet leaves.
    float bead = step(0.82, fract(r1 * 13.7 + r3)) * t * t * (1.0 - painted);
    vAmb += vec3(0.95, 1.0, 1.05) * (0.045 * bead * res + 0.012 * t * (1.0 - V.z) * (1.0 - painted)) * ${night ? "5.5" : "1.0"} * wxWet;`;
  }

  if (snow) {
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
    W.scars = "show = saturate(g.churn * 0.6);";
    W.scarred = "g.scuff = tRank(sc.g * (1.0 + 0.4 * blur), k, 0.2 + 0.1 * blur); g.divot *= 0.25;";
    W.fetch = "g.col *= vec3(0.95, 1.0, 1.0);";
    W.cover = /* glsl */ `{
  // Snow fills the gaps between blades first; far off that settles to its share.
  float farS = smoothstep(0.01, 0.05, px);
  float speck = (textureGrad(tTuft, (gp.yx + off) * (TT * 3.3) + 0.5, gx.yx * (TT * 3.3), gy.yx * (TT * 3.3)).r - 0.5) * 6.25;
  float fine = ((0.5 - hv) * 1.3 * nearK + (1.0 - clamp(1.0 + tone * 3.0, 0.6, 1.4)) * 0.9 + speck * 0.06 + tf.r * 0.06 + broad * 0.04) * (0.7 + 0.7 * g.churn);
  float c = g.site + fine * mix(1.0, 0.55, farS) - g.scuff * 0.12 - g.divot * 0.1;
  float soft = mix(0.15, 0.38, smoothstep(0.003, 0.05, px));
  tCov = smoothstep(0.5 - soft, 0.5 + soft, c) * 0.95;
  // Grass showing through still wears a dusting.
  grass = mix(grass, vec3(0.07, 0.076, 0.05), 0.35 * g.churn);
  grass = mix(grass, TSNOW * 0.8, 0.07 * saturate(g.site) * (0.6 + hv * 0.8));
  under *= 1.0 - tCov;
  // Packed snow is greyer and bluer than fresh.
  float pack = saturate(g.churn * 0.7 + g.scuff * 0.4 + g.live * 0.4);
  tPack = pack;
  // Relief, rougher where it has been trodden. Hollows hold less sky.
  float rough = 0.5 + 0.9 * pack;
  vec2 sunH = uSunW.xy / max(length(uSunW.xy), 0.3);
  tLump = 1.0 + rough * (0.1 * dot(tf.gb, -sunH) + 0.045 * tf.r + 0.035 * broad + 0.035 * speck) - 0.07 * g.scuff + 0.4 * tone;
  nrm = mix(nrm, -tf.gb * 0.14 * rough, tCov);
  micro = mix(micro, 1.0, tCov);
}`;
    W.pars = "float tPack = 0.0, tLump = 1.0;";
    W.under = /* glsl */ `
  vec3 snowC = TSNOW * mix(vec3(1.0), vec3(0.84, 0.87, 0.93), tPack) * (clamp(tLump, 0.7, 1.2) * (1.0 + 0.025 * g.tone));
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
  return W;
}
