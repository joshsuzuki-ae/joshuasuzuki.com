// The finishes of scenery, set into the shell's shader in materials.js.
// Finishes 16, 17, 23, 26 and 40 and up belong here.
import { MID, f } from "./glsl.js";

// Own finishes. `extra` sets how bright `lamp` glows after dark (its
// `rough` picks the tint: 0 warm, 0.5 white, 1 red) and which pattern
// `wall` wears: 0 grid, 0.25 piers, 0.5 bands, 0.75 glass, 1 masonry.
export const F = { lamp: 40, wall: 41, plain: 42, rock: 43, town: 44, wood: 45 };

// How much light windows give: none by day, some at dusk.
const lamps = (wx) => (wx.night > 0 ? f(Math.min(1, 0.35 + wx.night)) : "0.0");

// Declarations added to the fragment shader.
export const FAR_PARS = (wx) => `
float farFill = 0.0;
// Share of a period per covered by the band from a to b, filtered over px.
float farBand(float v, float per, float a, float b, float px){
  float q = (fract(v / per) - 0.5 * (a + b)) * per, w = 0.5 * (b - a) * per;
  return mix(clamp((w - abs(q)) / px + 0.5, 0.0, 1.0), b - a, smoothstep(0.2, 0.6, px / per));
}
// Lit windows: whole floors and runs of offices switch together.
vec3 farWin(vec2 uv, vec2 per, float win, float px){
  vec2 id = floor(uv / per) + floor(vGxW.xy / 40.0) * 7.0;
  float run = stH(vec2(floor(id.x / 4.0), id.y)), one = stH(id + 3.1);
  float on = step(0.58, run) * step(0.25, one) * (0.6 + 0.6 * one);
  float vis = 1.0 - smoothstep(0.35, 1.1, px / per.y);
  vec3 tint = mix(vec3(1.0, 0.7, 0.4), vec3(0.8, 0.9, 1.0), step(0.7, stH(floor(id / vec2(8.0, 5.0)))));
  return tint * mix(0.13, on * win, vis) * ${lamps(wx)} * 0.75;
}`;

// Branches of the chain over finish `k`. They read N, uv, dx, dy, px, m,
// ex and glow, and set c, bump, stEmit, stRough, stMetal, stAo, stGrain,
// stOpen, stThru and stHaze.
export const FAR_COLOR = (wx) => `  } else if (k == 16 || k == 41) {
    // Distant towers: windows in a wall, or a curtain of glass.
    float pat = k == 16 ? 0.0 : floor(ex * 4.0 + 0.5);
    vec2 per = pat == 1.0 ? vec2(5.0, 4.4) : pat == 2.0 ? vec2(4.0, 6.0) : pat == 4.0 ? vec2(3.8, 4.2) : vec2(3.6, 4.4);
    vec4 bd = pat == 1.0 ? vec4(0.38, 0.92, 0.1, 0.95) : pat == 2.0 ? vec4(0.04, 0.96, 0.4, 0.95) : pat == 3.0 ? vec4(0.06, 0.96, 0.14, 0.96) : pat == 4.0 ? vec4(0.3, 0.7, 0.3, 0.75) : vec4(0.15, 0.85, 0.25, 0.85);
    float win = farBand(uv.x, per.x, bd.x, bd.y, px) * farBand(uv.y, per.y, bd.z, bd.w, px);
    // A dark plant floor every so often holds up at any distance.
    float mech = farBand(uv.y + 9.0, 52.0, 0.0, 0.09, px) * step(pat, 3.5);
    float h = mix(0.5, stH(floor(uv / (per * vec2(2.0, 1.0)))), stVis(per.y * 1.5, px));
    vec3 glass = c * 0.28 + uSkyAvg * (0.04 + 0.07 * h);
    if (pat == 3.0) {
      // Glass mirrors the sky, brighter toward the top.
      float sky = smoothstep(0.0, 220.0, vGxW.z) * 0.6 + 0.4 * m.r;
      glass = c * 0.7 + uSkyAvg * (0.06 + 0.22 * sky) * (0.7 + 0.6 * h);
      c *= 1.5;
      win *= 1.0 - 0.6 * farBand(uv.x, 18.0, 0.0, 0.08, px);
    }
    c = mix(c * (0.94 + 0.12 * m.g), glass, win) * (1.0 - 0.55 * mech);
    stRough = mix(0.8, 0.35, win);
    stEmit = farWin(uv, per, win, px) * (1.0 - mech);
    stOpen = 0.0; stHaze = 0.7; farFill = 1.0;
  } else if (k == 40) {
    float r = vMat.x;
    vec3 tint = r < 0.25 ? vec3(1.0, 0.72, 0.42) : r < 0.75 ? vec3(0.85, 0.92, 1.0) : vec3(1.0, 0.12, 0.06);
    stEmit = tint * ex * 1.6 * ${lamps(wx)};
    stRough = 0.8; stOpen = 0.0; stHaze = 0.7; farFill = 1.0;
  } else if (k == 42) {
    c *= 0.93 + 0.14 * m.g;
    stHaze = 0.7; farFill = 1.0;
  } else if (k == 17) {
    vec4 l = textureGrad(tN, uv / 6.0, dx / 6.0, dy / 6.0);
    vec4 l2 = textureGrad(tN, uv / 22.0, dx / 22.0, dy / 22.0);
    c *= 0.5 + 0.6 * l.b + 0.5 * l2.b;
    bump = (l2.gb - 0.5) * 1.2;
    stOpen *= 0.6; stHaze = 0.9; farFill = 0.6;
  } else if (k == 23 || k == 45) {
    // Open ground, and wooded slopes seen from afar.
    vec2 g = vGxW.xy + vGxW.z * vec2(0.6, 0.8);
    vec2 gx = dFdx(g), gy = dFdy(g);
    vec4 l = textureGrad(tN, g / 220.0, gx / 220.0, gy / 220.0);
    vec4 s = textureGrad(tN, g / 70.0, gx / 70.0, gy / 70.0);
    c *= 0.72 + 0.56 * l.r;
    c = mix(c, c * vec3(1.2, 1.08, 0.82), smoothstep(0.4, 0.7, l.g));
    float crown = k == 45 ? 1.0 : 0.6;
    c *= mix(1.0, 0.45 + 1.1 * s.b, crown);
    bump = (vec2(s.b, l.b) - 0.5) * 1.6 * crown;
    stGrain = s.b;
    if (k == 45) stOpen *= 0.55;
    stHaze = 1.0; farFill = 0.6;
  } else if (k == 43) {
    // Rock: strata and streaks down the fall line.
    vec2 g = vec2(vGxW.x + vGxW.y * 0.7, vGxW.z);
    vec2 gx = dFdx(g), gy = dFdy(g), sc = vec2(90.0, 260.0);
    vec4 l = textureGrad(tN, g / sc, gx / sc, gy / sc);
    vec4 s = textureGrad(tN, g / vec2(200.0, 60.0), gx / vec2(200.0, 60.0), gy / vec2(200.0, 60.0));
    c *= 0.55 + 0.55 * l.g + 0.4 * s.b;
    bump = (vec2(l.g, s.b) - 0.5) * 1.4;
    stGrain = l.g; stOpen *= 0.8;
    stHaze = 1.1; farFill = 0.8;
  } else if (k == 44) {
    // Streets and lots around a city, strung with lamps at night.
    vec2 g = mat2(0.92, 0.39, -0.39, 0.92) * vGxW.xy, per = vec2(70.0, 48.0);
    float gp = length(fwidth(g)) * 0.7 + 1e-3;
    float road = max(stRep(g.x, per.x, 3.0, gp), stRep(g.y, per.y, 3.0, gp));
    vec2 lot = floor(g / vec2(14.0, 12.0));
    float h = stH(lot), vis = stVis(14.0, gp);
    vec4 l = textureGrad(tN, g / 300.0, dFdx(g) / 300.0, dFdy(g) / 300.0);
    vec3 lots = c * mix(1.0, 0.8 + 0.4 * h, vis) * (0.88 + 0.24 * stH(floor(g / per)));
    lots = mix(lots, vec3(0.05, 0.08, 0.035), smoothstep(0.6, 0.7, l.r) * 0.6);
    c = mix(lots * (0.85 + 0.3 * l.g), vec3(0.05), road * 0.6);
    float dots = mix(0.3, step(0.6, stH(floor(g / 6.0))), stVis(6.0, gp));
    stEmit = vec3(1.0, 0.62, 0.3) * (road * dots * 0.9 + step(0.93, h) * vis * 0.15) * ${lamps(wx)};
    stHaze = 1.0;
  } else if (k == 26) {
    // Water: deep color under a broken mirror of the sky.
    vec2 w = vGxW.xy, wx2 = dFdx(w), wy2 = dFdy(w);
    vec3 V = normalize(cameraPosition - vGxW);
    vec2 ac = normalize(vec2(-V.y, V.x) + 1e-5);
    vec2 q = vec2(dot(w, ac), dot(w, V.xy)) / vec2(160.0, 30.0);
    float r = textureGrad(tN, q, vec2(length(wx2)) / 80.0, vec2(length(wy2)) / 80.0).b;
    float r2 = textureGrad(tN, w / 400.0, wx2 / 400.0, wy2 / 400.0).r;
    float fr = 0.04 + 0.96 * pow(1.0 - clamp(V.z, 0.0, 1.0), 5.0);
    c *= 0.7 + 0.6 * r2;
    stEmit = uSkyAvg * (0.03 + 0.28 * fr) * (0.4 + 1.2 * r) * (1.0 - 0.7 * wxNight);
    float streak = textureGrad(tN, vec2(q.x * 3.0, q.y * 0.15), vec2(0.01), vec2(0.01)).b;
    stEmit += vec3(1.0, 0.65, 0.35) * smoothstep(0.55, 0.8, streak) * 0.25 * ${lamps(wx)};
    bump = vec2(r - 0.5, r2 - 0.5) * 0.15;
    stRough = 0.6; stHaze = 0.8; stOpen = 0.0;
`;

// Aerial perspective per condition: yards over which the air hides
// about two thirds, and the most it may hide.
function airOf(wx) {
  if (wx.snow > 0) return { reach: 520, most: 0.72, blue: 0 };
  if (wx.wet > 0) return { reach: 650, most: 0.66, blue: 0 };
  if (wx.overcast > 0) return { reach: 1400, most: 0.5, blue: 0.3 };
  if (wx.night > 0.6) return { reach: 1500, most: 0.45, blue: 0 };
  return { reach: wx.time === "dusk" ? 1500 : 1900, most: 0.48, blue: 1 };
}

// After lighting. Adjust reflectedLight here.
export const FAR_LIGHT = (wx) => {
  const A = airOf(wx), dark = wx.night > 0.6;
  const fill = dark
    // Moonlight and the glow of the town keep silhouettes readable.
    ? `col = col * 0.5 + alb * vec3(0.035, 0.045, 0.07) * (0.4 + 0.8 * side);`
    : `col += alb * (uSkyAvg * 0.25 + uSunCol * 0.09) * farFill * (0.25 + 1.1 * side) * (1.0 - 0.7 * saturate(dot(gwn, uSunDir) * 2.0)) * (1.0 - 0.5 * wxOvercast);`;
  return `  if (stHaze > 0.0) {
    vec3 alb = diffuseColor.rgb * (0.4 + 0.6 * stAo);
    vec3 col = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + reflectedLight.directSpecular + reflectedLight.indirectSpecular;
    vec2 toEye = normalize(cameraPosition.xy - vGxW.xy + 1e-4);
    // A fill from one side of the eye keeps form on faces in shade.
    float side = saturate(dot(gwn, normalize(vec3(toEye * 0.5 + vec2(-toEye.y, toEye.x) * 0.8, 0.45))));
    ${fill}
    // The air the renderer lays over this, as a scale and an offset.
    vec3 off = gxAir(vec3(0.0), vGxW), keep = max(gxAir(vec3(1.0), vGxW) - off, vec3(0.04));
    float had = 1.0 - keep.g;
    vec3 air = had > 0.02 ? off / had : uHazeCol;
    float d = max(length(cameraPosition - vGxW) - 100.0, 0.0);
    float low = mix(1.3, ${wx.overcast > 0 ? "0.9" : "0.7"}, smoothstep(0.0, 200.0, vGxW.z));
    float a = min(${f(A.most)}, 1.0 - exp(-d * low * stHaze / ${f(A.reach)}));
    col = mix(col, vec3(dot(col, vec3(0.3, 0.6, 0.1))), 0.45 * wxOvercast);
    // Close by the walls the renderer's own air holds.
    a = mix(had, a, smoothstep(90.0, 200.0, length(vGxW.xy - ${MID})));
    vec3 tr = pow(vec3(1.0 - a), mix(vec3(1.0), vec3(0.85, 1.0, 1.2), ${f(A.blue)}));
    vec3 seen = col * tr + air * (1.0 - tr) + totalEmissiveRadiance * mix(tr, vec3(1.0), 0.4);
    reflectedLight.directDiffuse = vec3(0.0); reflectedLight.directSpecular = vec3(0.0); reflectedLight.indirectSpecular = vec3(0.0);
    totalEmissiveRadiance = vec3(0.0);
    reflectedLight.indirectDiffuse = (seen - off) / keep;
  }`;
};
