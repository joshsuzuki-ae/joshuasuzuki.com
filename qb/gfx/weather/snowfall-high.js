// Snow as raised and long-lens cameras see it: the film camera, broadcast
// and replay shots. The flakes around the eye (fall-snow.js) thin out
// there, so these take over, laid out as rain-high-drops.js lays out rain.
// They fall in the air between the camera and what it looks at, in boxes
// of fixed size that double from 4 yards up. The zoom only picks which
// boxes show and how many of their flakes; the camera only shifts the
// window each flake wraps in.
import { THREE, dice } from "../render/shared.js";
import { num } from "./glsl.js";
import { SHARE } from "./fall-kit.js";
import { PARS, QUAD, lookOf, flakeLight, fringe, flakeFrag } from "./snowfall-flake.js";

const FIRST = 4, BOXES = 7,  EACH = 2200;
const COUNT = BOXES * EACH;

// 0 at eye level, 1 well above the players or through a long lens. The
// helmet camera stays under 4.5 yards and wider than 35 degrees.
const RISE = [4.6, 7.6], ZOOM = [3.3, 4.6];
export const RAISED = `max(smoothstep(${num(RISE[0])}, ${num(RISE[1])}, cameraPosition.z), smoothstep(${num(ZOOM[0])}, ${num(ZOOM[1])}, projectionMatrix[1][1]))`;

// strength, size and share of flakes for each light.
const LOOKS = {
  day: [1.1, 1.2, 1.0],
  dusk: [1.05, 1.15, 1.0],
  night: [1.1, 1.2, 1.0],
};

// One texel a flake, box after box and in each by rank, so that only the
// flakes a camera can show need drawing.
const WIDE = 256;
function seeds() {
  const rnd = dice(5303), list = [];
  for (let i = 0; i < COUNT; i++) {
    const box = i % BOXES, rank = Math.min((Math.floor(i / BOXES) * 0.6180339887 + box * 0.137) % 1, 0.999);
    list.push([rnd(), rnd(), rnd(), (box + rank) / BOXES]);
  }
  list.sort((p, q) => p[3] - q[3]);
  const tall = Math.ceil(COUNT / WIDE), data = new Float32Array(WIDE * tall * 4);
  list.forEach((v, i) => data.set(v, i * 4));
  const t = new THREE.DataTexture(data, WIDE, tall, THREE.RGBAFormat, THREE.FloatType);
  t.needsUpdate = true;
  return t;
}

function quad() {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0], 3));
  g.setIndex([0, 1, 2, 2, 1, 3]);
  g.instanceCount = COUNT;
  g.userData.freeAfterUpload = true;
  return g;
}

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

// Which flakes a camera can show: [first box, last box, share of each], or
// null at eye level. The shader's reckoning, with room to spare.
export function boxesFor(camera, share = 1) {
  const e = camera.matrixWorld.elements, P = camera.projectionMatrix.elements, z = e[14];
  if (z <= RISE[0] && P[5] <= ZOOM[0]) return null;
  const lift = Math.max(z - 1.2, 0.3), most = 16 + 3 * Math.max(z, 0), down = Math.max(e[10], 0);
  const seen = Math.min(lift / Math.sqrt(down * down + (lift / most) ** 2), 160), far = 13 * ((seen / 13) ** 4 + 1) ** 0.25;
  const span = 1 / Math.sqrt(Math.max(P[0] * P[5], 0.01));
  const level = (k) => clamp(Math.log2(Math.max(far * k * span * 4, 0.01) / FIRST), 0, BOXES - 1);
  const lo = level(0.25 + 0.15 * smooth(0.05, 0.35, down)) - 0.03, hi = level(0.9) + 0.03;
  const all = share * (0.52 + 0.4 * smooth(0.1, 0.6, span));
  let first = BOXES, last = -1, top = 0;
  for (let b = 0; b < BOXES; b++) {
    let k = 0;
    for (let i = 0; i <= 16; i++) {
      const off = b - clamp(lo + ((hi - lo) * i) / 16, 0, BOXES - 1);
      if (Math.abs(off) < 1) k = Math.max(k, all * (1 - Math.abs(off)) * 4 ** -off);
    }
    if (k <= 0) continue;
    first = Math.min(first, b); last = b; top = Math.max(top, k);
  }
  return last < 0 ? null : [first, last, Math.min(1, top + 0.04)];
}

// Returns { mesh, quality(level), dispose() }. `U` holds the fall's
// uniforms; `before` is the fall mesh's onBeforeRender.
export function createHighSnow(L, U, before = null) {
  const g = quad(), t = seeds();
  const pick = new THREE.Vector2(0, EACH);
  const look = LOOKS[L.night ? "night" : L.time === "dusk" ? "dusk" : "day"];
  const K = lookOf(L);
  const mat = new THREE.ShaderMaterial({
    uniforms: { ...U, uHigh: { value: new THREE.Vector3(...look) }, uPick: { value: pick }, tSeed: { value: t } },
    transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
    vertexShader: /* glsl */ `${PARS}
      uniform vec3 uHigh; uniform vec2 uPick; uniform highp sampler2D tSeed;
      void main(){
        vDrop = vec4(0.0); vCol = vec3(0.0); vForm = vec4(0.0); gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        float on = ${RAISED};
        if (on <= 0.0) return;
        int each = int(uPick.y + 0.5);
        int id = (int(uPick.x + 0.5) + gl_InstanceID / each) * ${EACH} + gl_InstanceID % each;
        vec4 aSeed = texelFetch(tSeed, ivec2(id % ${WIDE}, id / ${WIDE}), 0);
        float slot = aSeed.w * ${num(BOXES)};
        float box = floor(slot);
        float rank = fract(slot);
        float reach = ${num(FIRST)} * exp2(box);
        float r2 = fract(aSeed.x * 37.13 + aSeed.y * 11.71), r3 = fract(aSeed.y * 53.31 + aSeed.z * 7.17);
        float r4 = fract(aSeed.z * 29.77 + aSeed.x * 91.3), r5 = fract(aSeed.x * 113.7 + aSeed.z * 17.9 + rank * 3.1);
        float r6 = fract(aSeed.y * 157.3 + aSeed.x * 23.9 + rank * 7.7);
        float heavy = r2 * r2 * r2;

        vec3 ahead = -vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]);
        // About how far off the play is, from the camera's height and tilt.
        float lift = max(cameraPosition.z - 1.2, 0.3);
        float most = 16.0 + 3.0 * max(cameraPosition.z, 0.0);
        float down = max(-ahead.z, 0.0);
        float seen = min(lift / sqrt(down * down + (lift / most) * (lift / most)), 160.0);
        float q = seen / 13.0;
        q *= q;
        float far = 13.0 * sqrt(sqrt(q * q + 1.0));
        float along = far * mix(mix(0.25, 0.4, smoothstep(0.05, 0.35, down)), 0.9, r5);

        float span = 1.0 / sqrt(max(projectionMatrix[0][0] * projectionMatrix[1][1], 0.01));
        float level = clamp(log2(max(along * span * 4.0, 0.01) / ${num(FIRST)}), 0.0, ${num(BOXES - 1)});
        float off = box - level;
        if (abs(off) >= 1.0) return;
        float share = uHigh.z * mix(0.52, 0.92, smoothstep(0.1, 0.6, span));
        float keep = min(share * (1.0 - abs(off)) * exp2(-2.0 * off), 1.0);
        float shown = clamp((keep - rank) / (0.25 * keep + 0.02), 0.0, 1.0);
        if (shown <= 0.0) return;

        vec3 mid = cameraPosition + ahead * along;
        mid.z += max(reach * 0.45 - mid.z, 0.0) * mix(0.6, 0.0, r5);
        // Flakes of the larger boxes move faster and swing wider, so that
        // every lens sees snow fall.
        float pace = clamp(exp2((box - 2.0) * 0.45), 0.6, 2.8);
        float speed = 1.5 * (0.8 + 0.3 * r3 + 0.4 * heavy) * pace;
        float carry = (0.85 + 0.3 * r4) * pace;
        vec3 tv;
        vec3 sw = sfTumble(r3, r4, r6, heavy, pace * 0.5, tv);
        vec3 fall = vec3((uDrift + uBlow) * carry, -speed) + tv;
        vec3 p = aSeed.xyz * reach + vec3((uShift + uGust.xy) * carry, -speed * uNow) + sw;
        vec3 rel = mod(p - mid + reach * 0.5, reach) - reach * 0.5;
        p = mid + rel;
        vec3 ev;
        float stir = 0.008 * reach * uGust.w * (0.6 + 0.8 * uGust.z);
        vec3 ed = sfEddy((p - vec3(uShift * pace, 0.0)) / reach * 10.0, ev) * stir;
        p += ed;
        fall += ev * stir;

        vec4 mv = viewMatrix * vec4(p, 1.0);
        float depth = max(-mv.z, 0.1);
        float px = 2.0 * depth / (projectionMatrix[1][1] * uTall);
        float k = max(uTall / 900.0, 0.8);

        vec3 e = abs(rel) / (reach * 0.5);
        float a = 1.0 - smoothstep(0.65, 1.0, max(e.x, max(e.y, e.z)));
        a *= smoothstep(0.1, 0.6 + reach * 0.06, p.z) * smoothstep(0.1, 0.25, depth / far) * shown * on;
        if (a <= 0.002) return;

        // Nearer flakes are wider, softer and fainter.
        float close = 1.0 - smoothstep(0.35, 0.75, depth / far);
        // Long lenses magnify the flakes too.
        float tele = 1.0 - smoothstep(0.06, 0.36, span);
        float wpx = (1.7 + 0.8 * r6 + 2.8 * heavy) * (1.0 + 1.3 * close * close) * uHigh.y * (1.0 + 0.5 * tele);
        float soft = clamp(0.15 + 0.3 * r4 + 0.7 * close + 0.2 * tele, 0.0, 1.0);
        float stretch = 0.007;

        vec3 ray = (p - cameraPosition) / max(length(p - cameraPosition), 0.01);
        ${flakeLight(L)}
        ${fringe(L)}
        vec3 sh = (p - vec3(uShift * pace, -1.5 * pace * uNow)) / reach * 9.0;
        float sheet = 0.5 + 0.5 * sin(sh.x + sin(sh.y * 0.7) * 1.7) * sin(sh.y * 0.8 - sh.x * 0.3 + sh.z * 0.6);
        float turn = uNow * (1.5 + 3.0 * r6) * (r4 < 0.5 ? -1.0 : 1.0) + r2 * 40.0;
        float flick = 0.95 + 0.12 * sin(turn * 1.7);
        lit *= flick;

        float strength = (0.65 + 0.5 * heavy + 0.25 * r3) * mix(0.7, 1.15, sheet) * uCol.a * ${num(K.gain)} * uHigh.x;
        strength *= mix(1.0, mix(0.55, 0.7, tele), close);
        a *= min(strength, 0.92);
        // Quieter over the middle of the picture, where the play is.
        vec2 at = mv.xy / depth * vec2(projectionMatrix[0][0], projectionMatrix[1][1]);
        a *= mix(0.75, 1.0, smoothstep(0.15, 0.85, length(at * vec2(1.0, 1.2))));
        a *= 1.0 - 0.2 * smoothstep(0.2, 1.0, at.y) * smoothstep(0.2, 0.5, span);
        float lump = smoothstep(0.05, 0.4, heavy) * (1.0 - 0.6 * soft);
        ${QUAD}
      }`,
    fragmentShader: flakeFrag(L),
  });
  const mesh = new THREE.Mesh(g, mat);
  mesh.name = "raised snow";
  mesh.frustumCulled = false;
  mesh.renderOrder = 20;
  let each = EACH;
  mesh.onBeforeRender = (r, scene, camera, ...rest) => {
    if (before) before(r, scene, camera, ...rest);
    const span = camera && camera.projectionMatrix ? boxesFor(camera, mat.uniforms.uHigh.value.z) : [0, BOXES - 1, 1];
    const n = span ? Math.max(1, Math.min(each, Math.ceil(span[2] * EACH))) : 1;
    g.instanceCount = span ? (span[1] - span[0] + 1) * n : 0;
    pick.set(span ? span[0] : 0, n);
  };
  return {
    mesh,
    quality(level) { each = Math.round(EACH * (SHARE[level] ?? 1)); pick.y = each; g.instanceCount = each * BOXES; },
    dispose() { g.dispose(); mat.dispose(); t.dispose(); },
  };
}
