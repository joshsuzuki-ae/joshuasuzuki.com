// What every snowflake shares, near the eye (fall-snow.js) and from raised
// cameras (snowfall-high.js): how it tumbles, how gusts carry it, how it
// is lit and how it is drawn.

import { THREE } from "../render/shared.js";
import { num, v3 } from "./glsl.js";
import { BANKS } from "./looks.js";
import { dirOf } from "./spec.js";
import { MID } from "./fall-kit.js";

// Per light. gain, light: scales on drops.alpha and drops.col.
// rim: how far a cool fringe sets flakes off the snow on the ground.
// shade: that fringe's share of the color.
export const LOOKS = {
  day: { gain: 1.05, light: 1.05, rim: 0.8, shade: 0.12 },
  dusk: { gain: 1.0, light: 1.0, rim: 0.55, shade: 0.12 },
  night: { gain: 1.15, light: 1.25, rim: 0.8, shade: 0.12 },
};
export const lookOf = (L) => LOOKS[L.night ? "night" : L.time === "dusk" ? "dusk" : "day"];

// How hard the wind gusts at `t` seconds, 0..1.
export function gustAt(t) {
  const g = 0.5 + 0.3 * Math.sin(t * 0.83) + 0.22 * Math.sin(t * 1.91 + 1.3) + 0.16 * Math.sin(t * 0.37 + 4.1);
  const x = Math.min(1, Math.max(0, (g - 0.2) / 0.7));
  return x * x * (3 - 2 * x);
}

// uGust: xy yards gusts have carried the flakes beyond uShift, z how hard
// it gusts now, w how much the air stirs. uBlow: xy the gusts' speed now.
// Both add up over time, so a change of wind moves nothing at once.
export function gusts(U) {
  const G = { uGust: { value: new THREE.Vector4(0, 0, 0.4, 0.6) }, uBlow: { value: new THREE.Vector2() } };
  let last = null, stir = null;
  const move = (now) => {
    const d = U.uDrift.value, sp = Math.hypot(d.x, d.y), g = gustAt(now);
    const dt = last === null ? 0 : Math.max(-0.25, Math.min(0.25, now - last));
    last = now;
    const want = 0.55 + 0.75 * Math.min(sp / 3, 1);
    stir = stir === null ? want : stir + (want - stir) * Math.min(1, Math.abs(dt) * 1.5);
    // Gusts surge along the wind and swing across it.
    const push = (g - 0.45) * 1.3, swing = 0.35 * Math.sin(now * 0.61 + 2.0) * (0.4 + g);
    const bx = d.x * push - d.y * swing, by = d.y * push + d.x * swing;
    const v = G.uGust.value;
    v.x += bx * dt; v.y += by * dt; v.z = g; v.w = stir;
    G.uBlow.value.set(bx, by);
  };
  return { uniforms: G, move };
}

export const PARS = /* glsl */ `
uniform float uNow, uTall; uniform vec2 uDrift, uShift, uBlow; uniform vec4 uCol, uGust;
varying vec4 vDrop; varying vec3 vCol; varying vec4 vForm;

// One flake's own tumble. Returns where it has swung to; vel is how fast.
// Light flakes swing wide and slow, heavy clumps drop straighter.
vec3 sfTumble(float r1, float r2, float r3, float heavy, float amp, out vec3 vel){
  float w = (1.3 + 1.7 * r1) * (1.0 - 0.3 * heavy);
  float ph = uNow * w + r2 * 50.0;
  float ang = r3 * 6.2832 + 0.6 * sin(uNow * 0.3 + r1 * 20.0);
  vec2 ax = vec2(cos(ang), sin(ang)), cr = vec2(-ax.y, ax.x);
  float A = amp * (0.12 + 0.22 * r2) * (1.15 - 0.5 * heavy);
  // Some swing like a pendulum, some spiral.
  float spin = step(0.6, fract(r1 * 7.3 + r3 * 3.1));
  float s1 = sin(ph), c1 = cos(ph), s2 = sin(2.0 * ph), c2 = cos(2.0 * ph);
  vec2 o = ax * s1 * A + cr * mix(0.3 * s2, 0.9 * c1, spin) * A;
  vec2 vo = (ax * c1 + cr * mix(0.6 * c2, -0.9 * s1, spin)) * A * w;
  // A pendulum rides up at each end of its swing.
  float B = A * mix(0.28, 0.12, spin);
  float ph2 = uNow * (0.5 + 0.5 * r3) + r1 * 31.0;
  vec2 o2 = vec2(sin(ph2), cos(ph2 * 0.8 + r2 * 9.0)) * A * 1.3;
  vel = vec3(vo + vec2(cos(ph2), -0.8 * sin(ph2 * 0.8 + r2 * 9.0)) * A * 1.3 * (0.5 + 0.5 * r3), 2.0 * w * B * s2);
  return vec3(o + o2, -B * c2);
}

// Eddies that carry neighbors together. q is a place in the air, sized so
// that one eddy spans about six units.
vec3 sfEddy(vec3 q, out vec3 vel){
  float t = uNow;
  vec3 a = vec3(q.y * 0.9 + q.z * 0.5 + t * 1.1, q.x * 0.8 - q.z * 0.6 - t * 0.9, q.x * 0.6 + q.y * 0.7 + t * 1.3);
  vec3 b = vec3(q.z * 1.7 - q.x * 1.3 - t * 1.9, q.y * 1.5 + q.z * 1.1 + t * 1.7, q.y * 1.9 - q.x * 1.2 - t * 2.1);
  vel = vec3(1.1, -0.9, 1.3) * cos(a) + 0.4 * vec3(-1.9, 1.7, -2.1) * cos(b);
  return sin(a) + 0.4 * sin(b);
}

// How far the ray from the eye ends on the snow inside the bowl.
float sfOver(vec3 ray){
  float down = max(-ray.z, 0.0);
  vec2 hit = cameraPosition.xy + ray.xy * (max(cameraPosition.z, 0.2) / max(down, 0.02));
  vec2 o = abs(hit - ${MID}) / vec2(40.0, 74.0);
  return (1.0 - smoothstep(0.9, 1.25, max(o.x, o.y))) * smoothstep(0.01, 0.06, down);
}
`;

// Light on a flake at p seen along ray. Sets vec3 lit.
export function flakeLight(L) {
  const K = lookOf(L);
  if (L.night) {
    const lobes = BANKS.map((b, i) => {
      const w = i && L.banks && L.sun ? L.banks[i - 1] / L.sun : 1;
      return `glint += pow(max(dot(ray, ${v3(dirOf(b))}), 0.0), 5.0) * ${num(w || 0.5)};`;
    }).join("\n        ");
    return `float glint = 0.0;
        ${lobes}
        float inside = 1.0 - smoothstep(0.7, 1.6, length((p.xy - ${MID}) / vec2(50.0, 85.0)));
        float high = 1.0 - smoothstep(40.0, 80.0, p.z);
        vec3 lit = uCol.rgb * ${num(K.light)} * mix(0.45, 1.0, inside * high) * (0.8 + 0.5 * r3) * (1.0 + 0.6 * min(glint, 1.5));`;
  }
  if (L.time === "dusk") return `vec3 lit = uCol.rgb * ${num(K.light)} * (0.85 + 0.35 * r3) * (0.88 + 0.32 * (1.0 - smoothstep(0.5, 1.2, length((p.xy - ${MID}) / vec2(45.0, 80.0)))));`;
  return `vec3 lit = uCol.rgb * ${num(K.light)} * (0.85 + 0.3 * r3);`;
}

// How much fringe a flake seen along ray takes.
export function fringe(L) {
  const K = lookOf(L);
  return `float rim = ${num(K.rim)} * sfOver(ray);`;
}

// vDrop: xy corner, z alpha, w softness 0..1.
// vForm: xy corner turned with the flake, z fringe, w lumpiness.
export function flakeFrag(L) {
  const K = lookOf(L);
  return /* glsl */ `varying vec4 vDrop; varying vec3 vCol; varying vec4 vForm;
      void main(){
        vec2 o = clamp(vDrop.xy, -1.0, 1.0);
        float soft = clamp(vDrop.w, 0.0, 1.0), rim = clamp(vForm.z, 0.0, 1.0), lump = clamp(vForm.w, 0.0, 1.0);
        float r = length(o);
        vec2 n = vForm.xy / max(r, 1e-3);
        // Clumps are lobed: two- and three-fold bulges that turn with them.
        float c2 = n.x * n.x - n.y * n.y, c3 = n.x * (4.0 * n.x * n.x - 3.0);
        float edge = 1.0 - lump * (0.18 + 0.1 * c2 + 0.08 * c3);
        // With a fringe the core draws in to leave it room.
        float core = edge * (1.0 - 0.4 * rim);
        float d = r / core;
        float crisp = 1.0 - smoothstep(0.3, 1.0, d);
        float haze = max(exp(-d * d * 3.2) - 0.04, 0.0) / 0.96;
        float s = mix(crisp, haze, soft);
        float halo = rim * 0.55 * (1.0 - smoothstep(core * 0.7, 1.0, r));
        float a = s + halo * (1.0 - s);
        vec3 c = (vCol * s + vCol * vec3(${num(K.shade * 0.85)}, ${num(K.shade)}, ${num(K.shade * 1.3)}) * halo * (1.0 - s)) / max(a, 1e-3);
        gl_FragColor = vec4(max(c, vec3(0.0)), clamp(vDrop.z, 0.0, 1.0) * clamp(a, 0.0, 1.0));
      }`;
}

// Lays the quad out. Needs mv, depth, px, k, fall, wpx (half width in
// pixels), stretch, a, soft, rim, lump, turn.
export const QUAD = /* glsl */ `
        vec3 fv = mat3(viewMatrix) * fall;
        vec2 way = fv.xy + mv.xy / depth * fv.z * 0.6;
        float wl = length(way);
        way = wl > 0.05 ? way / wl : vec2(0.0, -1.0);
        // A short smear along the path.
        float smear = min(wl * stretch / (px * k), wpx * 0.6);
        float grow = 1.0 / (1.0 - 0.4 * rim);
        float wide = wpx * grow * px * k, len = (wpx * grow + smear) * px * k;
        mv.xy += vec2(-way.y, way.x) * position.x * wide + way * position.y * len;
        vec2 tn = vec2(cos(turn), sin(turn));
        vForm = vec4(tn.x * position.x - tn.y * position.y, tn.y * position.x + tn.x * position.y, rim, lump);
        vCol = max(lit, vec3(0.0));
        vDrop = vec4(position.xy, clamp(a * (1.0 - 0.3 * smear / (wpx + smear)), 0.0, 1.0), clamp(soft, 0.0, 1.0));
        gl_Position = projectionMatrix * mv;`;
