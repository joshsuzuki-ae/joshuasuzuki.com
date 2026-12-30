// Shader pieces the stadium's materials share.
import { CENTER_X, MID_Y } from "../render/shared.js";

export const f = (v) => (Number.isInteger(v) ? v.toFixed(1) : String(+v.toFixed(4)));
export const MID = `vec2(${f(CENTER_X)}, ${f(MID_Y)})`;

export const HELP = /* glsl */ `
float stH(vec2 p){ vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
// Coverage of a line of half width w at distance d, filtered over px.
float stLine(float d, float w, float px){ px = max(px, 1e-4); return (clamp(d + w, -px * 0.5, px * 0.5) - clamp(d - w, -px * 0.5, px * 0.5)) / px; }
float stRep(float v, float p, float w, float px){ return mix(stLine(v - floor(v / p + 0.5) * p, w, px), 2.0 * w / p, smoothstep(0.3, 1.0, px / p)); }
float stVis(float per, float px){ return 1.0 - smoothstep(0.15, 0.5, px / per); }
`;

// Floodlight on the stands where lighting's rig doesn't supply it.
export const nightLight = (wx, seen) => (wx.lit && !wx.rigged ? `
  reflectedLight.directDiffuse = vec3(0.0);
  reflectedLight.directSpecular *= 0.2;
  reflectedLight.indirectDiffuse += diffuseColor.rgb * wxStandsOn(vGxW, gwn) * (0.3183 * (${seen}));
  reflectedLight.indirectSpecular *= ${seen};` : wx.lit ? `reflectedLight.indirectDiffuse *= ${seen}; reflectedLight.indirectSpecular *= ${seen};` : "");
