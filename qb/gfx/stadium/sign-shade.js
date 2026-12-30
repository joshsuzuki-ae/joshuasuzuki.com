// The finish of signs and screens, and how the stadium's lights answer a play.
import { weatherInputs } from "../weather/inputs.js";
import { HELP, nightLight } from "./glsl.js";

// Everything printed or shown on a screen, the live board included.
// aEx: x mode (0 printed, 1 video, 2 ribbon, 3 lit sign, 4 cloth, 5 live board), y gain, z phase, w occlusion.
export function signMaterial(light, map, { U }) {
  const wx = weatherInputs(light);
  return light.std({ map, roughness: 0.6 }, {
    tag: "stadium-signs", weather: "own", role: "stands", vision: false,
    uniforms: { ...U, ...wx.uniforms },
    vPars: "attribute vec4 aEx; attribute vec2 aLoc; varying vec4 vEx; varying vec2 vL;",
    vMain: "vEx = aEx; vL = aLoc;",
    fPars: `${wx.glsl}${HELP}
uniform vec3 uAccent; uniform vec4 uSt; varying vec4 vEx; varying vec2 vL; vec3 stLed = vec3(0.0); float stMode = 0.0;`,
    color: `{
  stMode = floor(vEx.x + 0.5);
  vec3 c = diffuseColor.rgb;
  float px = length(fwidth(vL)) + 1e-4;
  if (stMode > 4.5) {
    // The live board: even and crisp, white near 1.4.
    stLed = c * 1.45 * vEx.y * mix(1.0, uWxGlow.z, 0.5);
    diffuseColor.rgb = vec3(0.01);
    stMode = 1.0;
  } else if (stMode > 0.5 && stMode < 3.5) {
    // Cabinet seams and a faint unevenness up close.
    vec2 q = vL / 1.25;
    float seam = max(stRep(q.x, 1.0, 0.012, px / 1.25), stRep(q.y, 1.0, 0.012, px / 1.25));
    float vis = stVis(1.25, px);
    c *= (1.0 - 0.25 * seam) * mix(1.0, 0.96 + 0.08 * stH(floor(q)), vis);
    float gain = vEx.y;
    if (stMode > 1.5 && stMode < 2.5) {
      // A slow sheen along the ribbons, and a chase after a home score.
      float s = vL.x * 0.04 + vEx.z;
      gain *= 0.94 + 0.08 * sin(s * 6.283 - uSt.x * 0.8);
      float chase = 0.5 + 0.5 * uSt.z * sin(vL.x * 0.5 - uSt.x * 8.0);
      c = mix(c, uAccent * (0.6 + 0.8 * chase), uSt.y * 0.5 * uSt.z);
      gain *= 1.0 + 0.3 * uSt.y;
    } else if (stMode < 1.5) gain *= 1.0 + 0.15 * uSt.y;
    stLed = pow(c, vec3(1.08)) * 1.7 * gain * (stMode > 2.5 ? uWxGlow.y * 0.6 : uWxGlow.z);
    diffuseColor.rgb = vec3(0.015);
  } else {
    if (stMode > 3.5) { c *= 0.9 + 0.1 * sin(vL.x * 5.0 + vEx.z * 6.0); }
    else c *= 0.7 + 0.3 * smoothstep(0.0, 2.5, vGxW.z);
    diffuseColor.rgb = c;
    stLed = c * vEx.y * (0.3 + 0.7 * wxNight);
  }
}`,
    surface: `totalEmissiveRadiance += stLed; gxAo = vEx.w; roughnessFactor = stMode > 3.5 ? 0.9 : stMode < 0.5 ? 0.5 : 0.55;`,
    normal: wx.wet ? "if (stMode < 0.5) { diffuseColor.rgb *= 0.85; roughnessFactor = 0.3; }" : "",
    light: wx.lit ? `if (stMode > 0.5 && stMode < 3.5) { reflectedLight.directSpecular = vec3(0.0); reflectedLight.directDiffuse = vec3(0.0); reflectedLight.indirectSpecular *= 0.3; }
  else { ${nightLight(wx, "(0.4 + 0.6 * vEx.w)")} }` : `if (stMode > 0.5 && stMode < 3.5) reflectedLight.indirectSpecular *= 0.5;`,
  });
}

// Fills uSt for a frame: x seconds, y how strongly the stadium answers a
// big home play, z 0 where the crowd is kept calm, w free.
export function stirSigns(st, L) {
  st.x = L.now % 3600;
  // Accent lights answer a big home play: a slow swell where the
  // crowd is kept calm, a chase elsewhere.
  const w = L.won, on = w && w.home && !L.replay && w.size >= 0.7 && L.since < 6;
  const want = on ? w.size * (L.calm ? 0.5 : 1) : 0;
  st.z = L.calm ? 0 : 1;
  st.y = L.cut ? want : st.y + (want - st.y) * (1 - Math.exp(-L.dt * (L.calm ? 1.5 : 3)));
}
