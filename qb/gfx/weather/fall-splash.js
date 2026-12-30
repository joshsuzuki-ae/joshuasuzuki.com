// Rain where it lands, and curtains of heavier rain or snow far off.
import { THREE, CENTER_X, MID_Y } from "../render/shared.js";
import { num } from "./glsl.js";
import { SHARE, MID, quads } from "./fall-kit.js";

const VEILS = 14;
const SPLASHES = 1400;

function createSplashes(L, U) {
  const g = quads(SPLASHES, 313);
  const mat = new THREE.ShaderMaterial({
    uniforms: U, transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
    vertexShader: /* glsl */ `
      attribute vec4 aSeed; uniform float uNow, uTall; uniform vec4 uCol;
      varying vec4 vS;
      void main(){
        float rate = 2.2 + 1.6 * aSeed.w, t = uNow * rate + aSeed.z * 17.0, n = floor(t), age = fract(t);
        float span = aSeed.w < 0.6 ? 14.0 : 36.0;
        vec2 h = fract(sin(vec2(n * 12.9898 + aSeed.x * 78.233, n * 39.346 + aSeed.y * 11.135)) * 43758.5453);
        vec3 ahead = -vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]);
        // Centered where the view meets the ground.
        float down = ahead.z < -0.05 ? min(cameraPosition.z / -ahead.z, 60.0) : 60.0;
        vec2 mid = cameraPosition.xy + ahead.xy * min(down, span * 0.45 + max(down - 10.0, 0.0));
        vec2 rel = mod(h * span - mid + span * 0.5, span) - span * 0.5;
        vec3 w = vec3(mid + rel, 0.03);
        vec4 mv = viewMatrix * vec4(w, 1.0);
        float depth = max(-mv.z, 0.1), px = 2.0 * depth / (projectionMatrix[1][1] * uTall);
        float life = clamp(age / 0.35, 0.0, 1.0);
        float size = max(0.06 + 0.06 * aSeed.x, px * 2.0) * (0.6 + 0.6 * life);
        mv.xy += vec2(position.x * size, (position.y * 0.5 + 0.4) * size * 1.1);
        vec2 e = abs(rel) / (span * 0.5);
        float a = (1.0 - life) * (1.0 - smoothstep(0.6, 1.0, max(e.x, e.y))) * smoothstep(1.0, 3.0, depth) * (1.0 - smoothstep(30.0, 60.0, depth));
        a *= step(abs(w.x - ${num(CENTER_X)}), 39.0) * step(abs(w.y - ${num(MID_Y)}), 73.0);
        vS = vec4(position.xy, a, aSeed.y);
        gl_Position = a > 0.01 ? projectionMatrix * mv : vec4(2.0, 2.0, 2.0, 1.0);
      }`,
    fragmentShader: `uniform vec4 uCol; varying vec4 vS;
      void main(){
        // A small crown of spray.
        vec2 o = vec2(vS.x, vS.y * 0.5 + 0.5);
        float crown = (1.0 - smoothstep(0.0, 1.0, abs(o.x))) * (1.0 - o.y);
        float beads = 0.55 + 0.45 * sin(o.x * 9.0 + vS.w * 30.0);
        gl_FragColor = vec4(uCol.rgb * 0.9, 0.42 * vS.z * crown * beads);
      }`,
  });
  const mesh = new THREE.Mesh(g, mat);
  mesh.name = "splashes";
  mesh.frustumCulled = false;
  mesh.renderOrder = 19;
  return mesh;
}

// Curtains of heavier fall drifting across the bowl, too far off to make
// out single drops. Each stands at its own place in the world.
function createVeils(L, U, noise, snow) {
  const g = quads(VEILS, 571);
  const V = (L.drops && L.drops.veil) || [L.hazeCol[0], L.hazeCol[1], L.hazeCol[2], 0.1];
  const mat = new THREE.ShaderMaterial({
    uniforms: { ...U, tN: { value: noise }, uVeil: { value: new THREE.Vector4(...V) } },
    transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
    vertexShader: /* glsl */ `
      attribute vec4 aSeed; uniform vec2 uShift, uDrift; uniform vec4 uVeil;
      varying vec4 vV; varying vec3 vW; varying vec2 vLean;
      void main(){
        vec2 span = vec2(110.0, 170.0);
        vec2 rel = mod(aSeed.xy * span + uShift * 1.6, span) - span * 0.5;
        vec2 c = ${MID} + rel;
        vec2 to = cameraPosition.xy - c;
        float dist = length(to);
        to /= max(dist, 1e-3);
        vec2 side = vec2(-to.y, to.x);
        float w = 16.0 + 14.0 * aSeed.z, h = 34.0 + 16.0 * aSeed.w;
        float y = position.y * 0.5 + 0.5;
        vW = vec3(c + side * position.x * w, y * h);
        vec2 e = abs(rel) / (span * 0.5);
        vec3 ahead = -vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]);
        // Only from afar and from low down, where a sheet reads as weather.
        float a = (1.0 - smoothstep(0.7, 1.0, max(e.x, e.y))) * smoothstep(35.0, 75.0, dist) * (1.0 - smoothstep(0.35, 0.7, -ahead.z));
        vV = vec4(position.x, y, a * (0.6 + 0.6 * aSeed.w), aSeed.x * 7.0);
        vLean = vec2(dot(uDrift, side) / ${snow ? "1.4" : "10.5"}, w);
        gl_Position = a > 0.01 ? projectionMatrix * viewMatrix * vec4(vW, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
      }`,
    fragmentShader: /* glsl */ `uniform sampler2D tN; uniform float uNow; uniform vec4 uVeil;
      varying vec4 vV; varying vec3 vW; varying vec2 vLean;
      void main(){
        float x = vV.x * vLean.y + vW.z * clamp(vLean.x, -1.2, 1.2);
        vec2 q = vec2(x, vW.z + uNow * ${snow ? "1.6" : "11.0"});
        float body = texture2D(tN, vec2(x / 90.0, (vW.z + uNow * 1.5) / 110.0) + vV.w).r;
        float fine = texture2D(tN, q / ${snow ? "vec2(9.0, 9.0)" : "vec2(5.0, 60.0)"} + vV.w).b;
        float edge = max(1.0 - vV.x * vV.x, 0.0);
        float f = edge * edge * smoothstep(0.0, 0.3, vV.y) * (1.0 - smoothstep(0.45, 1.0, vV.y));
        f *= smoothstep(0.3, 0.7, body) * (0.45 + 1.1 * fine);
        gl_FragColor = vec4(uVeil.rgb, uVeil.a * vV.z * f);
      }`,
  });
  const mesh = new THREE.Mesh(g, mat);
  mesh.name = "veils";
  mesh.frustumCulled = false;
  mesh.renderOrder = 18;
  return mesh;
}

// What is drawn along with the fall, as children of its mesh. `U` holds
// the fall's uniforms. Returns { quality(level), move(now, wind), dispose() }.
export function attach(mesh, L, U, noise) {
  const snow = !!L.snow;
  const splash = snow ? null : createSplashes(L, U);
  if (splash) { splash.onBeforeRender = mesh.onBeforeRender; mesh.add(splash); }
  const veils = noise ? createVeils(L, U, noise, snow) : null;
  if (veils) mesh.add(veils);
  return {
    move() {},
    quality(level) {
      const s = SHARE[level] ?? 1;
      if (splash) splash.geometry.setDrawRange(0, Math.round(SPLASHES * s) * 6);
      if (veils) veils.visible = level < 2;
    },
    dispose() { for (const m of [splash, veils]) if (m) { m.geometry.dispose(); m.material.dispose(); } },
  };
}

// Something more to draw in the world, or null (effects.js).
export const effect = (ctx) => null;
