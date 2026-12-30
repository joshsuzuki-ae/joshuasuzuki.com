// The finishes of scenery, set into the shell's shader in materials.js.
// Finishes 16, 17, 23, 26 and 40 and up belong here.
import { MID } from "./glsl.js";

// Declarations added to the fragment shader.
export const FAR_PARS = (wx) => "";

// Branches of the chain over finish `k`. They read N, uv, dx, dy, px, m,
// ex and glow, and set c, bump, stEmit, stRough, stMetal, stAo, stGrain,
// stOpen, stThru and stHaze.
export const FAR_COLOR = (wx) => `  } else if (k == 16) {
    // Distant towers.
    vec2 per = vec2(3.2, 4.2), q = fract(uv / per), id = floor(uv / per);
    float vis = stVis(4.2, px);
    float win = step(0.15, q.x) * step(q.x, 0.85) * step(0.25, q.y) * step(q.y, 0.85);
    float h = stH(id + floor(vGxW.xy / 30.0));
    float w = mix(0.42, win, vis);
    c = mix(c, c * 0.35 + uSkyAvg * 0.12, w);
    stRough = mix(0.8, 0.3, w);
    float lit = mix(0.3, win * step(0.62, h), vis);
    stEmit = vec3(1.0, 0.75, 0.45) * lit * 0.5 * wxNight;
    stHaze = 1.0;
  } else if (k == 17) {
    vec4 l = textureGrad(tN, uv / 6.0, dx / 6.0, dy / 6.0);
    c *= 0.55 + 0.9 * l.b * (0.6 + 0.8 * m.r);
    bump = (l.gb - 0.5) * 1.5;
  } else if (k == 23) {
    vec4 l = textureGrad(tN, vGxW.xy / 160.0, dFdx(vGxW.xy) / 160.0, dFdy(vGxW.xy) / 160.0);
    c *= 0.7 + 0.6 * l.r;
    c = mix(c, c * vec3(1.25, 1.1, 0.8), smoothstep(0.4, 0.7, l.g));
    stHaze = 1.0;
  } else if (k == 26) {
    // Water.
    vec2 w = vGxW.xy;
    float r = textureGrad(tN, w / vec2(60.0, 20.0), dFdx(w) / vec2(60.0, 20.0), dFdy(w) / vec2(60.0, 20.0)).b;
    bump = vec2(r - 0.5, m.b - 0.5) * 0.3;
    stRough = 0.15; stHaze = 1.0; stOpen = 0.0;
`;

// After lighting. Adjust reflectedLight here.
export const FAR_LIGHT = (wx) => `  if (stHaze > 0.0) {
    // Scenery beyond the stadium sits deeper in the air.
    float far = clamp((length(vGxW.xy - ${MID}) - 150.0) / 500.0, 0.0, 1.0);
    vec3 air = uHazeCol;
    float a = 0.2 + 0.45 * far;
    reflectedLight.directDiffuse *= 1.0 - a; reflectedLight.indirectDiffuse = reflectedLight.indirectDiffuse * (1.0 - a) + air * a;
    reflectedLight.directSpecular *= 1.0 - a; reflectedLight.indirectSpecular *= 1.0 - a;
  }`;
