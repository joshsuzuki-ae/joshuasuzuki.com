// Falling snow. Flakes wrap inside boxes that follow the camera, tumble
// and are lit by the scene's own light.
// A drop's place `p` must not follow the zoom, nor `reach` the camera.
import { THREE } from "../render/shared.js";
import { SHARE, SHARES, boxGlsl, quads, litGlsl, carry, fallUniforms, fallMesh } from "./fall-kit.js";

const COUNT = 14000;
const BOX = boxGlsl(SHARES);

export function createSnow(L, noise = null) {
  const g = quads(COUNT, 977);
  const U = fallUniforms(L.drops || { col: [1.3, 1.35, 1.45], alpha: 0.8 });
  const mat = new THREE.ShaderMaterial({
    uniforms: U, transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
    vertexShader: /* glsl */ `
      attribute vec4 aSeed; uniform float uNow, uTall; uniform vec2 uDrift, uShift; uniform vec4 uCol;
      varying vec4 vDrop; varying vec3 vCol;
      void main(){
        float own = aSeed.w, r2 = fract(own * 13.1), r3 = fract(own * 71.7 + aSeed.x), r4 = fract(own * 191.3 + aSeed.y);
        // High cameras and long lenses bring the wider boxes forward.
        float lens = clamp(projectionMatrix[1][1] / 2.2, 0.8, 6.0);
        float want = 10.0 * lens * (1.0 + clamp((cameraPosition.z - 6.0) / 20.0, 0.0, 1.0));
        float box = ${BOX};
        float reach = 8.0 * exp2(box);
        // How many doublings outside the nearest box wanted this one lies.
        float up = box - min(log2(want / 8.0) - 0.3, 3.2);
        vec3 ahead = -vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]);
        vec3 mid = cameraPosition + ahead * reach * 0.32;
        float speed = 1.4 * (0.8 + 0.4 * r2);
        float carry = 0.85 + 0.3 * r3;
        vec3 fall = vec3(uDrift * carry, -speed);
        vec3 p = aSeed.xyz * reach + vec3(uShift * carry, -speed * uNow);

        p.xy += (0.2 + 0.3 * r2) * vec2(sin(uNow * (1.1 + r4) + own * 40.0), cos(uNow * (0.9 + r3) + own * 23.0));
        p.z += 0.08 * sin(uNow * 2.3 + own * 61.0);
        vec3 rel = mod(p - mid + reach * 0.5, reach) - reach * 0.5;
        p = mid + rel;
        vec4 mv = viewMatrix * vec4(p, 1.0);
        float depth = max(-mv.z, 0.1);
        float px = 2.0 * depth / (projectionMatrix[1][1] * uTall);
        float k = max(uTall / 900.0, 0.8);
        // The streak follows the drop's path across the picture.
        vec3 fv = mat3(viewMatrix) * fall;
        vec2 way = fv.xy + mv.xy / depth * fv.z * 0.7;
        float wl = length(way) / length(fall);
        way = wl > 0.02 ? normalize(way) : vec2(0.0, -1.0);
        float near = depth / mix(1.0, lens, 0.8);
        float size = (0.012 + 0.02 * r3 * r3) * mix(1.0, lens, 0.65);
        // Flakes close to the lens spread into soft discs.
        float blur = 1.0 + 1.0 * (1.0 - smoothstep(1.2, 4.0, near));
        float wide = clamp(size * blur, px * 1.15 * k, px * 6.0 * k);
        float len = wide * (1.0 + clamp(length(fall) * 0.08 * min(wl, 1.0), 0.0, 0.5));
        ${litGlsl(L, true)}
        mv.xy += vec2(-way.y, way.x) * position.x * wide + way * position.y * len;
        vec3 e = abs(rel) / (reach * 0.5);
        float a = (1.0 - smoothstep(0.7, 1.0, max(e.x, max(e.y, e.z)))) * smoothstep(0.9, 2.4, near) * step(0.0, p.z);
        a *= clamp(0.5 + 0.9 * size / wide, 0.6, 1.0) * (0.65 + 0.35 * r2) / blur;
        // Sheets of heavier fall drift through with the wind.
        vec2 sh = p.xy - uShift;
        a *= 0.8 + 0.2 * sin(sh.x * 0.21 + sin(sh.y * 0.17) * 2.0 + p.z * 0.1);

        // Boxes cross-fade, and outer ones thin out so the far field stays readable.
        a *= smoothstep(-0.6, 0.0, up) * (1.0 - smoothstep(2.2, 3.0, up));
        a *= 1.0 - 0.1 * clamp(up - 0.2, 0.0, 1.0) - 0.35 * clamp(up - 1.2, 0.0, 1.0);
        vCol = lit;
        vDrop = vec4(position.xy, a, r4);
        gl_Position = a > 0.002 ? projectionMatrix * mv : vec4(2.0, 2.0, 2.0, 1.0);
      }`,
    fragmentShader: `uniform vec4 uCol; varying vec4 vDrop; varying vec3 vCol;
      void main(){
        // Each flake a little out of round.
        vec2 o = vDrop.xy * vec2(1.0 + 0.25 * vDrop.w, 1.0);
        float s = 1.0 - smoothstep(0.25, 1.0, length(o));
        gl_FragColor = vec4(vCol, min(uCol.a * vDrop.z * s, 1.0));
      }`,
  });
  return {
    mesh: fallMesh(g, mat, U), uniforms: U,
    move: carry(U, 0.38),
    quality(level) { g.setDrawRange(0, Math.round(COUNT * (SHARE[level] ?? 1)) * 6); },
    dispose() { g.dispose(); mat.dispose(); },
  };
}

// Something more to draw beside the fall, or null (effects.js).
export const effect = (ctx) => null;
