// Gusts seen crossing the turf on a windy day. A sheet laid over the
// grass scales the light it gives back: blades laid over by a passing
// gust show their paler faces, and between gusts the grass stands darker.
import { THREE, CENTER_X, MID_Y } from "../render/shared.js";
import { gustGlsl } from "./inputs-wind.js";

// strength of the gusts' sheen, depth of cloud shade
const LOOK = { day: [0.33, 0.12], dusk: [0.31, 0.1], night: [0.31, 0] };

export function createGusts(ctx) {
  const { L, W, noise } = ctx;
  // Wet turf keeps its own gusts, which have no fronts.
  if (!L || L.kind !== "wind" || !W || !W.uniforms || !noise || W.kind !== "wind" || W.wet > 0) return null;
  const U = W.uniforms, [sheen, shade] = LOOK[L.time] || LOOK.day;
  const bowl = U.uWxBowl.value, hw = bowl.z + 1, hl = bowl.w + 1;
  const turf = ctx.parts && ctx.parts.turf && ctx.parts.turf.uniforms;
  const lines = (turf && turf.uLines) || { value: new THREE.Vector4() };
  const uni = {
    uWxAir: U.uWxAir, uWxGust: U.uWxGust, tN: { value: noise }, uLines: lines,
    uK: { value: new THREE.Vector4(sheen, shade, 1, 1) },
    uBox: { value: new THREE.Vector4(CENTER_X, MID_Y, hw, hl) },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms: uni,
    transparent: true, depthWrite: false,
    // Doubled multiply: half grey leaves the turf as it was.
    blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
    blendSrc: THREE.DstColorFactor, blendDst: THREE.SrcColorFactor,
    blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
    // The broad shape of the gusts is worked out per vertex; each pixel
    // adds only the ripples.
    vertexShader: /* glsl */ `uniform vec4 uWxAir, uWxGust, uK, uBox; uniform sampler2D tN;
varying vec2 vP; varying vec3 vG; varying vec2 vR;
${gustGlsl(W)}
void main(){
  vec4 w = modelMatrix * vec4(position, 1.0);
  vec2 p = w.xy, way = uWxAir.xy, side = vec2(-way.y, way.x);
  float run = uWxGust.w;
  vec3 V = cameraPosition - vec3(p, 0.0);
  V /= max(length(V), 1e-3);
  vec2 q = vec2(dot(p, way) - run, dot(p, side));
  float rag = textureLod(tN, q * vec2(0.02, 0.01), 0.0).r - 0.5;
  vec2 pw = p + way * rag * 6.0;
  float front = wxGustFront(pw);
  float crest = smoothstep(0.38, 0.9, wxGustAt(pw));
  float low = smoothstep(0.4, 0.85, 1.0 - clamp(V.z, 0.0, 1.0));
  // Grass laid away from the eye shows most; across and against the
  // wind the waves still read. Seen from high up they are quieter.
  float along = dot(way, -V.xy) / max(length(V.xy), 0.2);
  vec2 e = abs(p - uBox.xy) - uBox.zw;
  float on = (1.0 - smoothstep(-6.0, -1.0, max(e.x, e.y))) * uK.w * clamp((uWxAir.w - 3.0) / 4.0, 0.0, 1.0);
  // Shade of cloud passing over.
  float cl = textureLod(tN, vec2(q.x + run * 0.1, q.y) * vec2(0.0036, 0.0028) + 0.21, 0.0).r;
  float sh = uK.y * on * mix(0.3, -1.0, smoothstep(0.48, 0.68, cl));
  vP = p;
  vG = vec3(crest - 0.38, uK.x * mix(0.65, 1.4, low) * (0.85 + 0.2 * along) * on, sh);
  vR = vec2(1.8 * (0.4 + front), 1.4 * uK.z * (0.5 + front) * low);
  gl_Position = projectionMatrix * viewMatrix * w;
}`,
    fragmentShader: /* glsl */ `varying vec2 vP; varying vec3 vG; varying vec2 vR;
uniform vec4 uWxAir, uWxGust, uLines;
uniform sampler2D tN;
void main(){
  vec2 p = vP, way = uWxAir.xy;
  // Finer ripples run through each front a little faster, coarse
  // enough to be followed from frame to frame.
  vec2 r = vec2(dot(p, way) - uWxGust.w * 1.15, dot(p, vec2(-way.y, way.x)));
  float px = length(fwidth(p));
  float rip = (texture2D(tN, r * vec2(0.045, 0.016) + 0.37).g - 0.5) * (1.0 - smoothstep(0.3, 1.0, px));
  float fine = (texture2D(tN, r * vec2(0.1, 0.04) + 0.11).g - 0.5) * (1.0 - smoothstep(0.06, 0.25, px));
  float keep = 1.0;
  // The lines of play keep their color.
  if (uLines.z > 0.5) {
    float dl = min(abs(p.y - uLines.x), uLines.w > 0.5 ? abs(p.y - uLines.y) : 9.0);
    keep = smoothstep(0.15, 0.6, dl);
  }
  float amp = clamp(vG.y, 0.0, 1.0) * (1.0 - 0.6 * smoothstep(0.8, 3.0, px)) * keep;
  float s = (clamp(vG.x, -0.4, 0.7) + rip * clamp(vR.x, 0.0, 3.0) + fine * clamp(vR.y, 0.0, 3.0)) * amp;
  vec3 m = 1.0 + s * (s > 0.0 ? vec3(1.2, 1.0, 1.15) : vec3(1.0, 0.95, 0.9));
  float sh = clamp(vG.z, -0.2, 0.2) * keep;
  m *= 1.0 + sh * (sh < 0.0 ? vec3(1.1, 1.0, 0.7) : vec3(1.0));
  gl_FragColor = vec4(clamp(m, 0.5, 1.6) * 0.5, 1.0);
}`,
  });
  const geo = new THREE.PlaneGeometry(hw * 2, hl * 2, Math.ceil(hw * 1.8), Math.ceil(hl * 1.8));
  geo.deleteAttribute("normal"); geo.deleteAttribute("uv");
  geo.userData.freeAfterUpload = true;
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(CENTER_X, MID_Y, 0.004);
  mesh.updateMatrix(); mesh.matrixAutoUpdate = false;
  mesh.name = "wind gusts";
  // Over the blended blades, under contact shade and everything else.
  mesh.renderOrder = -4;
  return {
    object: mesh,
    update(frame) {
      mesh.visible = !(frame && frame.vision && frame.vision.v) && W.wind.speed > 3;
    },
    quality(level) { uni.uK.value.z = level >= 2 ? 0.5 : 1; },
  };
}
