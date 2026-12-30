// The finish of signs and screens, and how the stadium's lights answer a play.
import { THREE } from "../render/shared.js";
import { editLast } from "../render/lighting.js";
import { weatherInputs } from "../weather/inputs.js";
import { HELP, MID, nightLight } from "./glsl.js";
import { KINDS } from "./sign-art.js";

// Per stadium, keyed by its uSt: x the screens' own clock, y how lively
// they may be, z how far they have turned to celebrate.
const moods = new WeakMap();

// Screens trade places with a partner panel now and then, carry a slow
// sheen, and turn to cheers after a big home play.
const LIFE = `
uniform vec4 uSg; uniform float uSgK; uniform vec3 uSgA; uniform vec3 uSgB;
vec3 sgAt(sampler2D tx, vec2 p, vec2 dx, vec2 dy) { return textureGrad(tx, vec2(p.x / 2048.0, 1.0 - p.y / 1280.0), dx, dy).rgb; }
vec3 sgLife(sampler2D tx, vec3 c, vec2 uv, vec2 dx, vec2 dy, float ph, inout float gain) {
  vec2 p = vec2(uv.x * 2048.0, (1.0 - uv.y) * 1280.0), o = vec2(0.0), sz = vec2(1024.0, 64.0), to = vec2(0.0), win = vec2(0.0);
  float id = 0.0, swaps = 1.0, turns = 0.0;
  if (p.y < 320.0) {
    vec2 g = floor(p / sz); o = g * sz; id = g.y * 2.0 + g.x;
    float j = mod(id + 5.0, 10.0);
    to = vec2(mod(j, 2.0), floor(j / 2.0)) * sz - o;
    if (id == 2.0 || id == 7.0) swaps = 0.0;
    if (id != 7.0) { win = vec2(1024.0, 64.0) - o; turns = 1.0; }
  } else if (p.y > 512.0 && p.y < 832.0) {
    bool hero = p.x < 1280.0;
    sz = vec2(hero ? 640.0 : 192.0, 320.0);
    float x0 = hero ? 0.0 : 1280.0;
    id = floor((p.x - x0) / sz.x); o = vec2(x0 + id * sz.x, 512.0);
    to.x = hero ? (id < 0.5 ? 640.0 : -640.0) : (id < 1.5 ? 384.0 : -384.0);
    if (!hero) { win.x = (mod(id, 2.0) < 0.5 ? 1280.0 : 1856.0) - o.x; turns = 1.0; }
  } else if (p.y > 832.0 && p.y < 1088.0 && p.x < 768.0) {
    sz = vec2(128.0, 256.0); id = floor(p.x / 128.0); o = vec2(id * 128.0, 832.0);
    to.x = id < 2.5 ? 384.0 : -384.0;
  } else if (p.y > 832.0 && p.y < 1088.0 && p.x > 1536.0) {
    sz = vec2(256.0, 128.0); vec2 g = floor((p - vec2(1536.0, 832.0)) / sz); o = vec2(1536.0, 832.0) + g * sz; id = g.x + g.y * 2.0;
    to.x = g.x < 0.5 ? 256.0 : -256.0;
  } else if (p.y > 832.0 && p.y < 1088.0) {
    // Murals keep their picture and take a panel's soft light.
    sz = vec2(384.0, 256.0); id = floor((p.x - 768.0) / 384.0); o = vec2(768.0 + id * 384.0, 832.0); swaps = 0.0;
  } else { o = vec2(floor(p.x / 1024.0) * 1024.0, 1216.0); swaps = 0.0; }
  vec2 l = (p - o) / sz;
  float kind = uSgK, t = uSg.x, asp = sz.x / sz.y;
  // Each kind of venue wipes in its own way.
  float lean = kind < 0.5 ? 0.6 : kind > 4.5 ? -0.5 : 0.0;
  float w = (l.x * asp + l.y * lean) / (asp + abs(lean)) + (lean < 0.0 ? 0.5 / (asp + 0.5) : 0.0);
  if (kind > 1.5 && kind < 2.5) w = abs(l.x - 0.5) * 2.0;
  if (kind > 2.5 && kind < 3.5) w = mix(w, 1.0 - l.y, 0.35);
  float soft = kind > 3.5 && kind < 4.5 ? 1.2 : kind > 1.5 && kind < 2.5 ? 0.35 : 0.06;
  // Hold, wipe across, hold, wipe back.
  float cyc = fract(t / 20.0 + 0.3 * fract(id * 0.37 + ph * 0.5)) * 2.0;
  float back = step(1.0, cyc), go = clamp((fract(cyc) - 0.82) / 0.18, 0.0, 1.0);
  float edge = go * (1.0 + soft) - w;
  float m = smoothstep(0.0, soft, edge);
  float show = swaps * abs(back - m);
  if (show > 0.0) c = mix(c, sgAt(tx, p + to, dx, dy), show);
  float rim = swaps * (1.0 - smoothstep(0.0, 0.05, abs(edge - soft * 0.5))) * step(0.001, go) * step(go, 0.999);
  c += uSgB * rim * 0.5 * uSg.y * step(soft, 0.5);
  // A soft sheen travelling round the bowl.
  vec2 d = vGxW.xy - ${MID};
  float around = atan(d.y, d.x) * 90.0 + vGxW.z * 0.6;
  float sheen = smoothstep(0.75, 1.0, sin(around * 0.09 - t * 0.7 + l.y * 0.4));
  c += (c * 0.35 + uSgB * 0.03) * sheen * uSg.y;
  if (uSg.z > 0.001 && p.y < 1200.0) {
    float k = smoothstep(0.0, 0.3, uSg.z * 1.3 - w);
    vec3 h = c;
    if (turns > 0.5) h = sgAt(tx, p + win, dx, dy);
    // Chevrons of light run behind the type.
    float sp = mix(0.5, 1.4, uSt.z), band = fract((around + abs(l.y - 0.5) * 2.5) * 0.25 - t * sp);
    float wv = smoothstep(0.0, 0.3, band) * (1.0 - smoothstep(0.4, 0.8, band));
    if (sz.y < 100.0) {
      float dark = 1.0 - smoothstep(0.16, 0.3, dot(h, vec3(0.3, 0.6, 0.1)));
      h = mix(h, mix(uSgA * 0.55, mix(uSgA, uSgB, 0.18) * 1.5, wv), id == 7.0 ? 0.0 : dark * 0.85);
    } else h = h * (0.9 + 0.4 * wv) + uSgB * 0.08 * wv * step(l.y, 0.75);
    c = mix(c, h, k);
    gain *= 1.0 + 0.12 * uSg.z;
  }
  return c;
}`;

// The share of a weather look's haze left on the live board, so the
// score keeps its contrast through snow and rain.
export const BOARD_HAZE = 0.4;
// Lighting lays its haze on in this one statement, with or without `o.air`.
const AIR = "outgoingLight = gxAir(outgoingLight, vGxW);";
export const thinHaze = (src) => src.replace(AIR, () => `{ vec3 sgClear = outgoingLight; ${AIR} outgoingLight = mix(sgClear, outgoingLight, ${BOARD_HAZE.toFixed(2)}); }`);

// Everything printed or shown on a screen, the live board included.
// aEx: x mode (0 printed, 1 video, 2 ribbon, 3 lit sign, 4 cloth, 5 live board), y gain, z phase, w occlusion.
export function signMaterial(light, map, { U, live, venue }) {
  const wx = weatherInputs(light);
  let mood = moods.get(U.uSt.value);
  if (!mood) moods.set(U.uSt.value, (mood = new THREE.Vector4(0, 1, 0, 0)));
  const [a, b] = (map.userData && map.userData.sign) || ["#1d3557", "#c8c8c8"];
  const m = light.std({ map, roughness: 0.6 }, {
    tag: "stadium-signs", weather: "own", role: "stands", vision: false,
    uniforms: { ...U, ...wx.uniforms, uSg: { value: live ? new THREE.Vector4() : mood }, uSgK: { value: Math.max(0, KINDS.indexOf(venue && venue.kind)) }, uSgA: { value: new THREE.Color(a) }, uSgB: { value: new THREE.Color(b) } },
    vPars: "attribute vec4 aEx; attribute vec2 aLoc; varying vec4 vEx; varying vec2 vL;",
    vMain: "vEx = aEx; vL = aLoc;",
    fPars: `${wx.glsl}${HELP}
uniform vec3 uAccent; uniform vec4 uSt; varying vec4 vEx; varying vec2 vL; vec3 stLed = vec3(0.0); float stMode = 0.0;${LIFE}`,
    color: `{
  stMode = floor(vEx.x + 0.5);
  vec3 c = diffuseColor.rgb;
  float px = length(fwidth(vL)) + 1e-4;
  vec2 sgDx = dFdx(vMapUv), sgDy = dFdy(vMapUv);
  if (stMode > 4.5) {
    // The live board: even and crisp, white near 1.4.
    stLed = c * 1.45 * vEx.y * mix(1.0, uWxGlow.z, 0.5);
    diffuseColor.rgb = vec3(0.01);
    stMode = 1.0;
  } else if (stMode > 0.5 && stMode < 3.5) {
    float gain = vEx.y;
    if (stMode < 2.5) c = sgLife(map, c, vMapUv, sgDx, sgDy, vEx.z, gain);
    // Cabinet seams and a faint unevenness up close.
    vec2 q = vL / 1.25;
    float seam = max(stRep(q.x, 1.0, 0.012, px / 1.25), stRep(q.y, 1.0, 0.012, px / 1.25));
    float vis = stVis(1.25, px);
    c *= (1.0 - 0.25 * seam) * mix(1.0, 0.96 + 0.08 * stH(floor(q)), vis);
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
  // Only looks that bring air of their own; windy days keep the clear air.
  if (live && wx.relit) editLast(m, "thin-haze", thinHaze);
  return m;
}

const big = (o) => !!o && !!o.home && o.size >= 0.7;

// Fills uSt for a frame: x seconds, y how strongly the stadium answers a
// big home play, z 0 where the crowd is kept calm, w free.
export function stirSigns(st, L) {
  st.x = L.now % 3600;
  // Accent lights answer a big home play: a slow swell where the
  // crowd is kept calm, a chase elsewhere.
  const w = L.won, on = big(w) && !L.replay && L.since < 6;
  const want = on ? w.size * (L.calm ? 0.5 : 1) : 0;
  st.z = L.calm ? 0 : 1;
  st.y = L.cut ? want : st.y + (want - st.y) * (1 - Math.exp(-L.dt * (L.calm ? 1.5 : 3)));
  const m = moods.get(st);
  if (!m) return;
  // A replay's end celebrates too. First Person's replay drops the
  // result, so m.w remembers it, and holds its last frame only briefly,
  // so the cheer starts a moment early.
  const o = L.outcome || w;
  if (!L.replay || o) m.w = big(o) ? 1 : 0;
  const end = L.phase === "dead" ? L.since < 6 : L.length > 0 && L.t > L.length - Math.min(L.phase === "yac" ? 0.8 : 0.4, L.length * 0.3);
  // A held replay holds the screens still.
  const dt = L.paused ? 0 : L.dt;
  // Where the crowd is kept calm the screens nearly hold still while
  // the ball is live. A big play gets a quick wipe, since First Person
  // cuts to its replay about a second after the whistle.
  const ball = L.phase === "live" || L.phase === "air" || L.phase === "yac";
  const lively = L.calm ? (ball ? 0.15 : 0.7) : 1, cheer = (L.replay ? m.w > 0 && end : on) ? 1 : 0;
  m.y = L.cut ? lively : m.y + (lively - m.y) * (1 - Math.exp(-dt * 2));
  m.x = (m.x + dt * (L.calm && !ball ? 0.9 : m.y)) % 2400;
  m.z = L.cut || L.paused ? cheer : cheer > m.z ? Math.min(cheer, m.z + dt / (L.calm ? 0.3 : 0.4)) : Math.max(cheer, m.z - dt * (L.calm ? 0.7 : 1.2));
}
