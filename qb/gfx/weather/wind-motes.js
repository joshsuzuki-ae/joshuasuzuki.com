// A few flecks of cut grass and dust carried low over the turf in gusts.
import { THREE, dice } from "../render/shared.js";
import { gustGlsl } from "./inputs-wind.js";

const COUNT = 420, SHARE = [1, 0.6, 0];
const COL = { day: [1.15, 1.15, 0.8, 0.7], dusk: [1.2, 0.95, 0.6, 0.7], night: [1.0, 1.0, 0.95, 0.6] };

export function createMotes(ctx) {
  const { L, W } = ctx;
  if (!L || L.kind !== "wind" || !W || !W.uniforms || ctx.precipitation === false) return null;
  const rnd = dice(977), seed = new Float32Array(COUNT * 16), pos = new Float32Array(COUNT * 12), idx = new Uint16Array(COUNT * 6);
  for (let i = 0; i < COUNT; i++) {
    const p = [rnd(), rnd(), rnd(), rnd()];
    for (let k = 0; k < 4; k++) { seed.set(p, i * 16 + k * 4); pos[i * 12 + k * 3] = k & 1 ? 1 : -1; pos[i * 12 + k * 3 + 1] = k & 2 ? 1 : -1; }
    idx.set([0, 1, 2, 2, 1, 3].map((v) => v + i * 4), i * 6);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setAttribute("aSeed", new THREE.BufferAttribute(seed, 4));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.userData.freeAfterUpload = true;
  const U = { uWxAir: W.uniforms.uWxAir, uWxGust: W.uniforms.uWxGust, uCol: { value: new THREE.Vector4(...(COL[L.time] || COL.day)) }, uTall: { value: 720 } };
  const mat = new THREE.ShaderMaterial({
    uniforms: U, transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
    blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
    vertexShader: /* glsl */ `attribute vec4 aSeed; uniform vec4 uWxAir, uWxGust, uCol; uniform float uTall;
varying vec3 vM;
${gustGlsl(W)}
void main(){
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0); vM = vec3(0.0);
  vec2 way = uWxAir.xy, side = vec2(-way.y, way.x);
  float r1 = fract(aSeed.w * 7.31), r2 = fract(aSeed.w * 13.17 + aSeed.x);
  vec3 ahead = -vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]);
  float al = length(ahead.xy);
  vec2 fw = al > 0.05 ? ahead.xy / al : vec2(0.0, 1.0);
  const float B = 28.0;
  vec2 mid = cameraPosition.xy + fw * 11.0;
  float pace = 0.85 + 0.45 * r1;
  vec2 q = aSeed.xy * B + way * uWxGust.w * pace;
  vec2 rel = mod(q - mid + B * 0.5, B) - B * 0.5;
  vec2 xy = mid + rel;
  float front = wxGustFront(xy);
  float t = uWxGust.x * (1.5 + 2.0 * r2) + aSeed.w * 40.0;
  // Most skim the grass; a few are tossed higher in a strong gust.
  float h = 0.12 + aSeed.z * aSeed.z * aSeed.z * 2.6 * (0.4 + front) + 0.15 * sin(t);
  vec3 p = vec3(xy + side * 0.4 * sin(t * 0.7), max(h, 0.05));
  vec4 mv = viewMatrix * vec4(p, 1.0);
  float depth = -mv.z;
  if (depth < 1.5) return;
  vec2 e = abs(rel) / (B * 0.5);
  float a = (1.0 - smoothstep(0.6, 1.0, max(e.x, e.y))) * smoothstep(1.5, 4.0, depth) * smoothstep(0.25, 0.8, front);
  a *= clamp((uWxAir.w - 4.0) / 4.0, 0.0, 1.0) * (1.0 - smoothstep(6.0, 12.0, cameraPosition.z));
  // Tumbling flecks wink in and out.
  a *= 0.7 + 0.3 * sin(t * 3.1);
  if (a < 0.02) return;
  float px = 2.0 * depth / (projectionMatrix[1][1] * uTall);
  float k = max(uTall / 900.0, 0.8);
  vec3 fv = mat3(viewMatrix) * vec3(way * uWxAir.w * pace * 0.8, cos(t) * 0.4);
  vec2 dir = fv.xy + mv.xy / depth * fv.z;
  float dl = length(dir);
  dir = dl > 0.01 ? dir / dl : vec2(1.0, 0.0);
  float wpx = clamp(0.016 / px, 1.3 * k, 2.6 * k);
  float lpx = clamp(dl * 0.008 / px, wpx, 9.0 * k);
  mv.xy += (vec2(-dir.y, dir.x) * position.x * wpx + dir * position.y * lpx) * px;
  vM = vec3(position.xy, a * uCol.a * (0.5 + 0.5 * r2));
  gl_Position = projectionMatrix * mv;
}`,
    fragmentShader: `uniform vec4 uCol; varying vec3 vM;
void main(){ vec2 e = clamp(vM.xy, -1.0, 1.0); float f = max(1.0 - dot(e, e), 0.0); gl_FragColor = vec4(uCol.rgb, f * clamp(vM.z, 0.0, 1.0)); }`,
  });
  const mesh = new THREE.Mesh(g, mat);
  mesh.name = "wind motes";
  mesh.frustumCulled = false;
  mesh.renderOrder = 20;
  const size = new THREE.Vector2();
  mesh.onBeforeRender = (r) => { const t = r.getRenderTarget(); U.uTall.value = t ? t.height : r.getDrawingBufferSize(size).y; };
  let share = 1;
  return {
    object: mesh,
    update(frame) { mesh.visible = share > 0 && !(frame && frame.vision && frame.vision.v) && W.wind.speed > 4; },
    quality(level) { share = SHARE[level] ?? 1; g.setDrawRange(0, Math.round(COUNT * share) * 6); },
  };
}
