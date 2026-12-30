// Rain as raised and long-lens cameras see it: the film camera, broadcast
// and replay shots. The drops around the eye (fall-rain.js) thin to nothing
// there, so these take over. They fall in the air between the camera and
// what it looks at, in boxes of fixed size that double from 4 yards up.
// The zoom only picks which boxes show and how many of their drops; the
// camera only shifts the window each drop wraps in.
import { THREE, dice } from "../render/shared.js";
import { num } from "./glsl.js";
import { BANKS } from "./looks.js";
import { dirOf } from "./spec.js";
import { SHARE, MID } from "./fall-kit.js";

const FIRST = 4, BOXES = 7, EACH = 1800;
const COUNT = BOXES * EACH;

// How far a camera is from the eye's view: 0 at eye level, 1 once it
// stands well above the players or looks through a long lens. The helmet
// camera stays under 4.5 yards and wider than 35 degrees.
const RISE = [4.6, 7.6], ZOOM = [3.3, 4.6];
export const RAISED = `max(smoothstep(${num(RISE[0])}, ${num(RISE[1])}, cameraPosition.z), smoothstep(${num(ZOOM[0])}, ${num(ZOOM[1])}, projectionMatrix[1][1]))`;

// strength, light, length and share of drops for each light.
const LOOKS = {
  day: [1.1, 1.1, 1.0, 1.0],
  dusk: [1.3, 1.15, 1.0, 1.0],
  night: [1.15, 1.1, 1.0, 1.0],
};

function litGlsl(L) {
  const over = `1.0 - smoothstep(0.7, 1.7, length((p.xy - ${MID}) / vec2(50.0, 85.0)))`;
  if (L.night) {
    const lobes = BANKS.map((b, i) => {
      const w = i && L.banks && L.sun ? L.banks[i - 1] / L.sun : 1;
      const d = dirOf(b), h = Math.hypot(d[0], d[1]) || 1;
      // Mostly the bearing of the bank, since these cameras look down.
      return `glint += pow(max(dot(bearing, vec2(${num(d[0] / h)}, ${num(d[1] / h)})), 0.0), 3.0) * ${num(w || 0.5)};`;
    }).join("\n        ");
    return `float over = ${over};
        vec2 bearing = ray.xy / max(length(ray.xy), 0.05);
        float glint = 0.0;
        ${lobes}
        vec3 lit = uCol.rgb * mix(0.6, 1.0, over) * (0.75 + 0.5 * r3) * (0.95 + 0.25 * min(glint, 1.5));`;
  }
  if (L.time === "dusk") return `float over = ${over};
        vec3 lit = uCol.rgb * mix(0.85, 1.1, over) * (0.85 + 0.3 * r3);`;
  return `vec3 lit = uCol.rgb * (0.85 + 0.3 * r3);`;
}

// One texel a drop, box after box and in each by rank, so that only the
// drops a camera can show need drawing.
const WIDE = 256;
function seeds() {
  const rnd = dice(4211), list = [];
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

// Which drops a camera can show: [first box, last box, share of each], or
// null at eye level. The shader's reckoning, with room to spare.
export function boxesFor(camera, share = 1) {
  const e = camera.matrixWorld.elements, P = camera.projectionMatrix.elements, z = e[14];
  if (z <= RISE[0] && P[5] <= ZOOM[0]) return null;
  const lift = Math.max(z - 1.2, 0.3), most = 16 + 3 * Math.max(z, 0), down = Math.max(e[10], 0);
  const seen = Math.min(lift / Math.sqrt(down * down + (lift / most) ** 2), 160), far = 13 * ((seen / 13) ** 4 + 1) ** 0.25;
  const span = 1 / Math.sqrt(Math.max(P[0] * P[5], 0.01));
  const level = (k) => clamp(Math.log2(Math.max(far * k * span * 4, 0.01) / FIRST), 0, BOXES - 1);
  const lo = level(0.25 + 0.15 * smooth(0.05, 0.35, down)) - 0.03, hi = level(0.9) + 0.03;
  const all = share * (0.4 + 0.5 * smooth(0.06, 0.6, span));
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
export function createHighRain(L, U, before = null) {
  const g = quad(), t = seeds();
  const pick = new THREE.Vector2(0, EACH);
  const look = LOOKS[L.night ? "night" : L.time === "dusk" ? "dusk" : "day"];
  const mat = new THREE.ShaderMaterial({
    uniforms: { ...U, uHigh: { value: new THREE.Vector4(...look) }, uPick: { value: pick }, tSeed: { value: t } },
    transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
    vertexShader: /* glsl */ `
      uniform float uNow, uTall; uniform vec2 uDrift, uShift; uniform vec4 uCol, uHigh; uniform vec2 uPick; uniform highp sampler2D tSeed;
      varying vec4 vDrop; varying vec3 vCol;
      void main(){
        vDrop = vec4(0.0); vCol = vec3(0.0); gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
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

        vec3 ahead = -vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]);
        // About how far off the play is, from the camera's height and tilt.
        float lift = max(cameraPosition.z - 1.2, 0.3);
        float most = 16.0 + 3.0 * max(cameraPosition.z, 0.0);
        float down = max(-ahead.z, 0.0);
        float seen = min(lift / sqrt(down * down + (lift / most) * (lift / most)), 160.0);
        float q = seen / 13.0;
        q *= q;
        float far = 13.0 * sqrt(sqrt(q * q + 1.0));
        // Each drop keeps to its own share of that way, nearer when the
        // camera looks out level, so that the near field has rain too.
        float along = far * mix(mix(0.25, 0.4, smoothstep(0.05, 0.35, down)), 0.9, r5);

        // The box that spans the picture there. Zooming in hands over to
        // smaller boxes and thins the larger, so about as many show.
        float span = 1.0 / sqrt(max(projectionMatrix[0][0] * projectionMatrix[1][1], 0.01));
        float level = clamp(log2(max(along * span * 4.0, 0.01) / ${num(FIRST)}), 0.0, ${num(BOXES - 1)});
        float off = box - level;
        if (abs(off) >= 1.0) return;
        // Wider lenses lose more of a box past the frame, and long ones
        // draw longer streaks, so fewer of them.
        float share = uHigh.w * mix(0.4, 0.9, smoothstep(0.06, 0.6, span));
        float keep = min(share * (1.0 - abs(off)) * exp2(-2.0 * off), 1.0);
        float shown = clamp((keep - rank) / (0.25 * keep + 0.02), 0.0, 1.0);
        if (shown <= 0.0) return;

        vec3 mid = cameraPosition + ahead * along;
        // Large boxes sit higher, with less of them under the turf.
        mid.z += max(reach * 0.45 - mid.z, 0.0) * mix(0.6, 0.0, r5);
        // Drops of the larger boxes fall a little faster, those of the
        // smallest a little slower, so that every lens sees rain move.
        float pace = clamp(exp2((box - 2.0) * 0.35), 0.7, 1.9);
        float speed = 10.5 * (0.85 + 0.3 * r2) * pace;
        float carry = (0.85 + 0.3 * r3) * pace;
        vec3 fall = vec3(uDrift * carry + (vec2(r4, r6) - 0.5) * 1.1 * pace, -speed);
        vec3 p = aSeed.xyz * reach + vec3(uShift * carry, -speed * uNow);
        vec3 rel = mod(p - mid + reach * 0.5, reach) - reach * 0.5;
        p = mid + rel;

        vec4 mv = viewMatrix * vec4(p, 1.0);
        float depth = max(-mv.z, 0.1);
        float px = 2.0 * depth / (projectionMatrix[1][1] * uTall);
        float k = max(uTall / 900.0, 0.8);
        vec3 fv = mat3(viewMatrix) * fall;
        vec2 way = fv.xy + mv.xy / depth * fv.z * 0.7;
        float wl = length(way) / length(fall);
        way = wl > 0.02 ? normalize(way) : vec2(0.0, -1.0);

        vec3 e = abs(rel) / (reach * 0.5);
        float a = 1.0 - smoothstep(0.65, 1.0, max(e.x, max(e.y, e.z)));
        a *= smoothstep(0.1, 0.6 + reach * 0.06, p.z) * smoothstep(0.1, 0.25, depth / far) * shown * on;
        if (a <= 0.002) return;

        float heavy = r2 * r2;
        // Nearer drops are a little wider and softer.
        float close = 1.0 - smoothstep(0.35, 0.8, depth / far);
        float wpx = (1.2 + 0.45 * heavy + 0.3 * r6) * (1.0 + 0.6 * close);
        // Pixels crossed in one exposure, eased into a range every lens reads.
        float travel = speed * clamp(wl, 0.45, 1.2) * 0.03 / (px * k);
        float lpx = 24.0 * sqrt(max(travel, 0.0) / 20.0 + 0.5);
        lpx = 70.0 * (1.0 - exp(-lpx / 70.0));
        lpx *= (0.5 + 1.0 * r4 * r4 + 0.35 * heavy) * uHigh.z;

        vec3 ray = (p - cameraPosition) / max(length(p - cameraPosition), 0.01);
        ${litGlsl(L)}
        // Sheets of heavier fall, sized to the box, drift with the wind.
        vec3 sh = (p - vec3(uShift * pace, -4.0 * pace * uNow)) / reach * 9.0;
        float sheet = 0.5 + 0.5 * sin(sh.x + sin(sh.y * 0.7) * 1.7) * sin(sh.y * 0.8 - sh.x * 0.3 + sh.z * 0.6);

        // Most drops are faint; a few heavier ones stand out.
        float strength = (0.22 + 1.1 * heavy) * mix(0.6, 1.35, sheet) * uCol.a * 1.6 * uHigh.x;
        strength *= mix(1.0, 0.85, close) * (1.15 - 0.3 * r4);
        a *= 0.44 * (1.0 - exp(-strength / 0.44));
        // Quieter over the middle of the picture, where the play is.
        vec2 at = mv.xy / depth * vec2(projectionMatrix[0][0], projectionMatrix[1][1]);
        a *= mix(0.72, 1.0, smoothstep(0.15, 0.85, length(at * vec2(1.0, 1.2))));
        // Wide lenses gather many drops toward the top of the picture.
        a *= 1.0 - 0.25 * smoothstep(0.2, 1.0, at.y) * smoothstep(0.2, 0.5, span);

        mv.xy += (vec2(-way.y, way.x) * position.x * wpx + way * position.y * lpx) * px * k;
        vCol = max(lit * uHigh.y, vec3(0.0));
        vDrop = vec4(position.xy, clamp(a, 0.0, 1.0), r4);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `varying vec4 vDrop; varying vec3 vCol;
      void main(){
        // A motion-blurred streak, fullest toward its leading end.
        float y = clamp(0.5 - vDrop.y * 0.5, 0.0, 1.0);
        float x = clamp(vDrop.x, -1.0, 1.0);
        float across = max(exp(-x * x * 3.6) - 0.03, 0.0) / 0.97;
        float along = smoothstep(0.0, 0.3, y) * (1.0 - smoothstep(0.4, 1.0, y));
        float fl = 0.5 + 0.5 * sin(y * (5.0 + 8.0 * vDrop.w) + vDrop.w * 40.0);
        gl_FragColor = vec4(vCol, clamp(vDrop.z, 0.0, 1.0) * across * along * (1.0 - 0.15 * fl));
      }`,
  });
  const mesh = new THREE.Mesh(g, mat);
  mesh.name = "raised rain";
  mesh.frustumCulled = false;
  mesh.renderOrder = 20;
  let each = EACH;
  mesh.onBeforeRender = (r, scene, camera, ...rest) => {
    if (before) before(r, scene, camera, ...rest);
    const span = camera && camera.projectionMatrix ? boxesFor(camera, mat.uniforms.uHigh.value.w) : [0, BOXES - 1, 1];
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
