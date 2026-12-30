// Falling rain. Drops wrap inside boxes that follow the camera and are
// lit by the scene's own light. Streaks are soft and uneven, quieter over
// the field of play. Raised and long-lens cameras hand over to the drops
// of rain-high-drops.js.
// A drop's place `p` must not follow the zoom, nor `reach` the camera.
import { THREE } from "../render/shared.js";
import { RAISED, createHighRain } from "./rain-high-drops.js";
import { SHARE, SHARES, boxGlsl, quads, litGlsl, carry, fallUniforms, fallMesh } from "./fall-kit.js";

const COUNT = 10000;
const BOX = boxGlsl(SHARES);

export function createRain(L, noise = null) {
  const g = quads(COUNT, 977);
  const U = fallUniforms(L.drops || { col: [1.3, 1.35, 1.45], alpha: 0.4 });
  const mat = new THREE.ShaderMaterial({
    uniforms: U, transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
    vertexShader: /* glsl */ `
      attribute vec4 aSeed; uniform float uNow, uTall; uniform vec2 uDrift, uShift; uniform vec4 uCol;
      varying vec4 vDrop; varying vec3 vCol; varying float vSoft;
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
        float speed = 10.5 * (0.8 + 0.4 * r2);
        float carry = 0.85 + 0.3 * r3;
        vec3 fall = vec3(uDrift * carry, -speed);
        vec3 p = aSeed.xyz * reach + vec3(uShift * carry, -speed * uNow);
        float r5 = fract(own * 313.7 + aSeed.z * 7.3), r6 = fract(aSeed.x * 91.7 + aSeed.y * 13.1), r7 = fract(aSeed.z * 57.3 + aSeed.x * 29.9);
        // Each drop leans a little its own way.
        fall.xy += (vec2(r5, r7) - 0.5) * 1.4;

        vec3 rel = mod(p - mid + reach * 0.5, reach) - reach * 0.5;
        p = mid + rel;
        vec4 mv = viewMatrix * vec4(p, 1.0);
        float depth = max(-mv.z, 0.1);
        float px = 2.0 * depth / (projectionMatrix[1][1] * uTall);
        float k = max(uTall / 900.0, 0.8);
        // The streak follows the drop's path across the picture.
        vec3 fv = mat3(viewMatrix) * fall;
        vec2 way = fv.xy + mv.xy / depth * fv.z * 0.45;
        float wl = length(way) / length(fall);
        way = wl > 0.02 ? normalize(way) : vec2(0.0, -1.0);
        float near = depth / mix(1.0, lens, 0.8);
        // Most drops are small and faint; a few heavy ones stand out.
        float heavy = r2 * r2;
        // Drops close to the eye are out of focus: wider, softer, fainter.
        float soft = 1.0 - smoothstep(2.0, 10.0, near);
        float wpx = mix(1.4, 3.6, soft * soft) * (0.8 + 0.4 * heavy + 0.25 * r7);
        float lpx = speed * 0.024 * (0.4 + 1.1 * r4 * r4 + 0.4 * heavy) * clamp(wl, 0.4, 1.2) * mix(1.0, lens, 0.6) / (px * k);
        float lmax = 32.0 * (0.55 + 0.7 * r4);
        lpx = max(lmax * (1.0 - exp(-lpx / lmax)), max(wpx * 5.0, 4.0));
        float wide = wpx * px * k, len = lpx * px * k;
        vSoft = soft;
        ${litGlsl(L, false)}
        mv.xy += vec2(-way.y, way.x) * position.x * wide + way * position.y * len;
        vec3 e = abs(rel) / (reach * 0.5);
        float a = (1.0 - smoothstep(0.7, 1.0, max(e.x, max(e.y, e.z)))) * smoothstep(1.3, 4.2, near) * step(0.0, p.z);
        float strength = (0.15 + 1.1 * heavy) * mix(1.0, 0.6, soft) * (1.15 - 0.3 * r4);
        // Sheets of heavier fall drift through with the wind.
        vec2 sh = p.xy - uShift;
        float sheet = 0.5 + 0.5 * sin(sh.x * 0.45 + sin(sh.y * 0.31) * 2.0 + p.z * 0.2) * sin(sh.y * 0.27 - sh.x * 0.13 + p.z * 0.35);
        sheet = sheet * sheet * (3.0 - 2.0 * sheet);
        // Rain seen against the field of play thins and quiets, so that
        // receivers stay easy to read. Against stands and sky it is fuller.
        vec3 ray = normalize(p - cameraPosition);
        float play = 1.0 - smoothstep(1.0, 18.0, cameraPosition.z + ray.z * (40.0 + 2.0 * max(cameraPosition.z, 0.0)));
        float keep = 1.0 - 0.45 * (1.0 - sheet) - 0.2 * play;
        a *= smoothstep(0.0, 0.12, keep * 1.12 - r6);
        // Eases toward a ceiling, so that no streak turns solid.
        strength *= mix(0.6, 1.25, sheet) * uCol.a * 3.0;
        a *= 0.56 * (1.0 - exp(-strength / 0.56));
        a *= mix(1.0, 0.62, play);
        lit *= mix(1.0, 0.85, play);
        // Fewer streaks over the wide view from above, where the whole play is read.
        a *= 1.0 - 0.3 * smoothstep(0.25, 0.6, -ahead.z) * (1.0 - smoothstep(2.0, 4.0, lens));
        // Boxes cross-fade, and outer ones thin out so the far field stays readable.
        a *= smoothstep(-0.6, 0.0, up) * (1.0 - smoothstep(2.2, 3.0, up));
        a *= 1.0 - 0.2 * clamp(up - 0.2, 0.0, 1.0) - 0.35 * clamp(up - 1.2, 0.0, 1.0);
        // Raised and long-lens cameras draw mostly their own drops.
        a *= 1.0 - mix(0.5, 0.8, smoothstep(1.2, 3.0, lens)) * ${RAISED};
        vCol = lit;
        vDrop = vec4(position.xy, a, r4);
        gl_Position = a > 0.002 ? projectionMatrix * mv : vec4(2.0, 2.0, 2.0, 1.0);
      }`,
    fragmentShader: `uniform vec4 uCol; varying vec4 vDrop; varying vec3 vCol; varying float vSoft;
      void main(){
        // A motion-blurred streak: soft across, easing in and out along
        // its length, fullest near the leading end, with a faint flicker.
        float y = 0.5 - vDrop.y * 0.5;
        float xx = vDrop.x / mix(1.0, 0.75, smoothstep(0.35, 1.0, y));
        float across = max(exp(-xx * xx * mix(4.0, 3.2, vSoft)) - 0.045, 0.0) / 0.955;
        float along = smoothstep(0.0, 0.28, y) * (1.0 - smoothstep(0.35, 1.0, y));
        float fl = 0.5 + 0.5 * sin(y * (6.0 + 10.0 * vDrop.w) + vDrop.w * 40.0);
        float s = across * along * (1.0 - 0.2 * fl);
        gl_FragColor = vec4(vCol, min(vDrop.z * s, 1.0));
      }`,
  });
  const mesh = fallMesh(g, mat, U), high = createHighRain(L, U);
  high.mesh.onBeforeRender = mesh.onBeforeRender;
  mesh.add(high.mesh);
  return {
    mesh, uniforms: U,
    move: carry(U, 0.4),
    quality(level) { g.setDrawRange(0, Math.round(COUNT * (SHARE[level] ?? 1)) * 6); high.quality(level); },
    dispose() { g.dispose(); mat.dispose(); high.dispose(); },
  };
}

// Something more to draw beside the fall, or null (effects.js).
export const effect = (ctx) => null;
