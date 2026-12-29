// Falling rain and snow, carried over from createFalling() in
// js/gameday/scene.js. Drops wrap inside boxes that follow the camera and
// blend over the picture after the grass. They are lit by the scene's own
// light, so at night they catch the floodlights and fade high up.
import { THREE, CENTER_X, MID_Y, dice } from "../render/shared.js";
import { num } from "./glsl.js";

const COUNT = { rain: 6400, snow: 10600 };
const SHARE = [1, 0.7, 0.45];
// Each drop stays in one box of fixed size, so that zooming or climbing
// never moves it through the world. Boxes double in size from 8 yards up;
// these are the shares of the drops in each. The camera only sets how
// strongly each box shows.
const SHARES = [0.25, 0.25, 0.2, 0.16, 0.09, 0.05];
const BOX = SHARES.slice(0, -1).map((_, i) => `step(${num(SHARES.slice(0, i + 1).reduce((t, v) => t + v))}, own)`).join(" + ");
export function createFall(L) {
  const snow = !!L.snow, count = COUNT[L.kind], rnd = dice(977);
  const seed = new Float32Array(count * 16), idx = new Uint32Array(count * 6), pos = new Float32Array(count * 12);
  for (let i = 0; i < count; i++) {
    const p = [rnd(), rnd(), rnd(), rnd()];
    for (let k = 0; k < 4; k++) { seed.set(p, i * 16 + k * 4); pos[i * 12 + k * 3] = k & 1 ? 1 : -1; pos[i * 12 + k * 3 + 1] = k & 2 ? 1 : -1; }
    idx.set([0, 1, 2, 2, 1, 3].map((v) => v + i * 4), i * 6);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setAttribute("aSeed", new THREE.BufferAttribute(seed, 4));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  const col = L.night ? (snow ? [1.3, 1.35, 1.45] : [1.3, 1.36, 1.5]) : snow ? [1.9, 1.95, 2.05] : [0.95, 1.0, 1.08];
  const dim = !L.night && L.time === "dusk" ? 0.8 : 1;
  const U = {
    uNow: { value: 0 }, uDrift: { value: new THREE.Vector2() }, uTall: { value: 720 },
    uCol: { value: new THREE.Vector4(...col.map((v) => v * dim), snow ? 0.8 : 0.3) },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms: U, transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
    vertexShader: /* glsl */ `
      attribute vec4 aSeed; uniform float uNow, uTall; uniform vec2 uDrift; uniform vec4 uCol;
      varying vec3 vDrop; varying vec3 vCol;
      void main(){
        float own = aSeed.w, r2 = fract(own * 13.1), r3 = fract(own * 71.7 + aSeed.x);
        // High cameras and long lenses bring the wider boxes forward.
        float lens = clamp(projectionMatrix[1][1] / 2.2, 0.8, 5.0);
        float want = 10.0 * lens * (1.0 + clamp((cameraPosition.z - 6.0) / 20.0, 0.0, 1.0));
        float box = ${BOX};
        float reach = 8.0 * exp2(box);
        // How many doublings outside the nearest box wanted this one lies.
        float up = box - min(log2(want / 8.0) - 0.3, 2.5);
        vec3 ahead = -vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]);
        vec3 mid = cameraPosition + ahead * reach * 0.3;
        float speed = ${snow ? "1.5" : "10.0"} * (0.8 + 0.4 * r2);
        vec3 fall = vec3(uDrift * (0.85 + 0.3 * r3), -speed);
        vec3 p = aSeed.xyz * reach + fall * uNow;
        ${snow ? "p.xy += (0.25 + 0.25 * r2) * vec2(sin(uNow * 1.3 + own * 40.0), cos(uNow * 1.1 + own * 23.0));" : ""}
        vec3 rel = mod(p - mid + reach * 0.5, reach) - reach * 0.5;
        p = mid + rel;
        vec4 mv = viewMatrix * vec4(p, 1.0);
        float depth = max(-mv.z, 0.1);
        float px = 2.0 * depth / (projectionMatrix[1][1] * uTall);
        float k = uTall / 900.0;
        float size = ${snow ? "(0.011 + 0.016 * r3 * r3)" : "0.006"} * mix(1.0, lens, 0.6);
        float wide = clamp(size, px * ${snow ? "0.9" : "0.75"} * max(k, 0.8), px * ${snow ? "5.0" : "2.0"} * max(k, 0.8));
        vec2 way = (viewMatrix * vec4(fall, 0.0)).xy;
        float wl = length(way) / length(fall);
        way = wl > 0.02 ? normalize(way) : vec2(0.0, -1.0);
        float len = ${snow ? "wide" : "clamp(speed * 0.014 * (0.5 + r3) * max(wl, 0.3) * mix(1.0, lens, 0.5), wide * 4.0, px * 32.0 * max(k, 0.8))"};
        mv.xy += vec2(-way.y, way.x) * position.x * wide + way * position.y * len;
        vec3 e = abs(rel) / (reach * 0.5);
        float a = (1.0 - smoothstep(0.7, 1.0, max(e.x, max(e.y, e.z)))) * smoothstep(${snow ? "1.2" : "1.5"}, ${snow ? "3.0" : "5.0"} * mix(1.0, lens, 0.7), depth) * step(0.0, p.z);
        a *= clamp(0.35 + 0.9 * size / wide, 0.4, 1.0) * (${snow ? "0.55 + 0.45" : "0.4 + 0.6"} * r2);
        // Boxes cross-fade, and outer ones thin out so the far field stays readable.
        a *= smoothstep(-0.6, 0.0, up) * (1.0 - smoothstep(2.2, 3.0, up));
        a *= 1.0 - 0.2 * clamp(up - 0.2, 0.0, 1.0) - 0.4 * clamp(up - 1.2, 0.0, 1.0);
        ${L.night ? `vec2 q = (p.xy - vec2(${num(CENTER_X)}, ${num(MID_Y)})) / vec2(50.0, 85.0);
        vCol = uCol.rgb * mix(1.0, 0.35, smoothstep(0.6, 1.3, length(q))) * (0.7 + 0.6 * r3);` : "vCol = uCol.rgb * (0.85 + 0.3 * r3);"}
        vDrop = vec3(position.xy, a);
        gl_Position = a > 0.002 ? projectionMatrix * mv : vec4(2.0, 2.0, 2.0, 1.0);
      }`,
    fragmentShader: `uniform vec4 uCol; varying vec3 vDrop; varying vec3 vCol;
      void main(){
        ${snow ? "float s = 1.0 - smoothstep(0.2, 1.0, length(vDrop.xy));" : "float s = (1.0 - abs(vDrop.x)) * (1.0 - vDrop.y * vDrop.y) * (0.75 - 0.25 * vDrop.y);"}
        gl_FragColor = vec4(vCol, uCol.a * vDrop.z * s);
      }`,
  });
  // After the grass (-5 and below) and the sideline's contact shade (1).
  const mesh = new THREE.Mesh(g, mat);
  mesh.name = "precipitation";
  mesh.frustumCulled = false;
  mesh.renderOrder = 20;
  const size = new THREE.Vector2();
  mesh.onBeforeRender = (r) => { const t = r.getRenderTarget(); U.uTall.value = t ? t.height : r.getDrawingBufferSize(size).y; };
  return {
    mesh, uniforms: U,
    move(now, wind) {
      // Wrapping rarely: single floats hold this well enough.
      U.uNow.value = now % 3600;
      const k = snow ? 0.3 : 0.4;
      U.uDrift.value.set((wind ? wind.x || 0 : 0) * k, (wind ? wind.y || 0 : 0) * k);
    },
    quality(level) { g.setDrawRange(0, Math.round(count * (SHARE[level] ?? 1)) * 6); },
    dispose() { g.dispose(); mat.dispose(); mesh.removeFromParent(); },
  };
}
