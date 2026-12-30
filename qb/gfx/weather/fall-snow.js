// Falling snow. Flakes wrap inside boxes that follow the camera, tumble,
// ride gusts and are lit by the scene's own light. Most are fine and a few
// are heavy clumps; those near the eye blur into soft discs and those far
// off thin into a fine veil. Raised and long-lens cameras hand over to the
// flakes of snowfall-high.js.
// A drop's place `p` must not follow the zoom, nor `reach` the camera.
import { THREE } from "../render/shared.js";
import { num } from "./glsl.js";
import { SHARE, boxGlsl, quads, carry, fallUniforms, fallMesh } from "./fall-kit.js";
import { PARS, QUAD, lookOf, gusts, flakeLight, fringe, flakeFrag } from "./snowfall-flake.js";
import { RAISED, createHighSnow } from "./snowfall-high.js";

const COUNT = 10500;
// Shares of the flakes in boxes of 4, 8, 16, 32, 64 and 128 yards. The
// few in the smallest are the soft ones that drift past the eye.
const BOX = `${boxGlsl([0.012, 0.19, 0.24, 0.26, 0.188, 0.11])} - 1.0`;

export function createSnow(L, noise = null) {
  const g = quads(COUNT, 977);
  const U = fallUniforms(L.drops || { col: [1.3, 1.35, 1.45], alpha: 0.8 });
  const G = gusts(U), V = { ...U, ...G.uniforms }, K = lookOf(L);
  const mat = new THREE.ShaderMaterial({
    uniforms: V, transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
    vertexShader: /* glsl */ `${PARS}
      attribute vec4 aSeed;
      void main(){
        vDrop = vec4(0.0); vCol = vec3(0.0); vForm = vec4(0.0); gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        // Raised and long-lens cameras draw mostly their own flakes, so
        // most of these step aside one by one.
        float aside = mix(0.65, 1.0, smoothstep(2.6, 6.0, projectionMatrix[1][1])) * ${RAISED};
        float left = clamp((fract(aSeed.y * 211.7 + aSeed.z * 31.3) * 0.9 + 0.1 - aside * 1.1) * 10.0, 0.0, 1.0);
        if (left <= 0.002) return;
        float own = aSeed.w, r2 = fract(own * 13.1), r3 = fract(own * 71.7 + aSeed.x), r4 = fract(own * 191.3 + aSeed.y);
        float r5 = fract(own * 313.7 + aSeed.z * 7.3), r6 = fract(aSeed.x * 91.7 + aSeed.y * 13.1), r7 = fract(aSeed.z * 57.3 + aSeed.x * 29.9);
        float heavy = r2 * r2 * r2;
        // High cameras and long lenses bring the wider boxes forward.
        float lens = clamp(projectionMatrix[1][1] / 2.2, 0.8, 6.0);
        float want = 10.0 * lens * (1.0 + clamp((cameraPosition.z - 6.0) / 20.0, 0.0, 1.0));
        float box = ${BOX};
        float reach = 8.0 * exp2(box);
        // How many doublings outside the nearest box wanted this one lies.
        float up = box - min(log2(want / 8.0) - 0.3, 2.2);
        float fore = 1.0 - step(-0.5, box);
        float shown = smoothstep(-0.6, 0.0, up + fore) * (1.0 - smoothstep(2.4, 3.2, up));
        shown *= left;
        if (shown <= 0.002) return;
        vec3 ahead = -vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]);
        vec3 mid = cameraPosition + ahead * reach * 0.34;
        mid.z += max(reach * 0.4 - mid.z, 0.0) * 0.4;

        float speed = 1.35 * (0.75 + 0.35 * r3 + 0.45 * heavy);
        float carry = 1.1 - 0.3 * r5 - 0.15 * heavy;
        vec3 tv;
        vec3 sw = sfTumble(r4, r6, r7, heavy, 1.4, tv);
        vec3 fall = vec3((uDrift + uBlow) * carry, -speed) + tv;
        vec3 p = aSeed.xyz * reach + vec3((uShift + uGust.xy) * carry, -speed * uNow) + sw;
        vec3 rel = mod(p - mid + reach * 0.5, reach) - reach * 0.5;
        p = mid + rel;
        // Eddies and gusts move neighbors together.
        vec3 ev;
        float stir = (0.3 + 0.01 * reach) * uGust.w * (0.6 + 0.8 * uGust.z) * (0.7 + 0.6 * r5);
        vec3 ed = sfEddy((p - vec3(uShift, 0.0)) * 0.55, ev) * stir;
        p += ed;
        fall += ev * stir;

        vec4 mv = viewMatrix * vec4(p, 1.0);
        float depth = max(-mv.z, 0.1);
        float px = 2.0 * depth / (projectionMatrix[1][1] * uTall);
        float k = max(uTall / 900.0, 0.8);
        float near = depth / mix(1.0, lens, 0.8);
        vec3 e = abs(rel) / (reach * 0.5);
        float a = shown * (1.0 - smoothstep(0.7, 1.0, max(e.x, max(e.y, e.z)))) * smoothstep(0.7, 2.0, near) * smoothstep(0.0, 0.25, p.z);
        if (a <= 0.002) return;

        // Three depths: soft discs near the eye, crisp flakes in the
        // middle, fine faint ones beyond.
        float close = 1.0 - smoothstep(1.0, 4.2, near);
        float deep = smoothstep(8.0, 40.0, near);
        float size = (0.009 + 0.007 * r6 + 0.024 * heavy) * mix(1.0, lens, 0.65);
        float raw = size / (px * k);
        float wpx = clamp(raw, 1.15 + 0.5 * heavy, 5.0);
        wpx = min(wpx * (1.0 + 0.6 * close * close) + (1.5 + 5.5 * r5 * r5) * close * close, 12.0);
        float soft = clamp(0.1 + 0.35 * r7 + 0.8 * close + 0.2 * deep, 0.0, 1.0);
        float stretch = (0.005 + 0.006 * uGust.z) * (1.0 - 0.6 * close);

        vec3 ray = (p - cameraPosition) / max(length(p - cameraPosition), 0.01);
        ${flakeLight(L)}
        ${fringe(L)}
        rim *= 0.6 * (1.0 - close) * (1.0 - 0.6 * deep);
        float turn = uNow * (1.5 + 3.5 * r5) * (r6 < 0.5 ? -1.0 : 1.0) + own * 40.0;
        // Faces turning to the light catch it.
        lit *= 0.92 + 0.12 * sin(turn * 1.7);

        float strength = (0.48 + 0.5 * heavy + 0.28 * r3) * clamp(0.5 + 0.8 * raw / 1.15, 0.65, 1.0);
        strength *= mix(1.0, 0.45, close) * mix(1.0, 0.75, deep);
        // Sheets of heavier fall drift through with the wind.
        vec2 sh = p.xy - uShift;
        float sheet = 0.5 + 0.5 * sin(sh.x * 0.35 + sin(sh.y * 0.27) * 2.0 + p.z * 0.2) * sin(sh.y * 0.23 - sh.x * 0.11 + p.z * 0.3);
        strength *= mix(0.75, 1.15, sheet) * (0.92 + 0.16 * uGust.z);
        a *= min(strength * uCol.a * ${num(K.gain)}, 1.0);
        a *= 1.0 - 0.08 * clamp(up - 0.2, 0.0, 1.0) - 0.3 * clamp(up - 1.2, 0.0, 1.0);
        float lump = smoothstep(0.05, 0.4, heavy) * (1.0 - 0.6 * soft);
        ${QUAD}
      }`,
    fragmentShader: flakeFrag(L),
  });
  const mesh = fallMesh(g, mat, U), high = createHighSnow(L, V, mesh.onBeforeRender);
  mesh.add(high.mesh);
  const blow = carry(U, 0.38);
  return {
    mesh, uniforms: U,
    move(now, wind) { blow(now, wind); G.move(now); },
    quality(level) { g.setDrawRange(0, Math.round(COUNT * (SHARE[level] ?? 1)) * 6); high.quality(level); },
    dispose() { g.dispose(); mat.dispose(); high.dispose(); },
  };
}

// Something more to draw beside the fall, or null (effects.js).
export const effect = (ctx) => null;
