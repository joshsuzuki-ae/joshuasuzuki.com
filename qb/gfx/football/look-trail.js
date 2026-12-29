// What a fast football leaves behind it: a short smear in the ball's own
// lit color, as a camera's shutter draws it. Used for the trail and for
// the slighter blur of the ball itself.
import { clamp, cross, dot, length, smooth, square, sub, unit } from "./flight.js";

const VERT = /* glsl */ `
attribute vec3 aAcross;
varying vec2 vUv;
varying vec3 vAcross;
varying vec3 vW;
void main() {
  vUv = uv; vAcross = aAcross;
  vec4 w = modelMatrix * vec4(position, 1.0);
  vW = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

const frag = (glsl) => /* glsl */ `
${glsl}
uniform vec3 uKey;     // radiance off a white face turned to the key light
uniform vec3 uAmb;     // and off one lit by everything else
uniform vec3 uBody;
uniform vec3 uPale;
uniform vec4 uSmear;   // x: opacity, y: pale streaks, z: falloff along, w: fade in at the head
varying vec2 vUv;
varying vec3 vAcross;
varying vec3 vW;
void main() {
  float u = vUv.x, c = vUv.y * 2.0 - 1.0;
  // Treat the ribbon as the round body swept along its path.
  vec3 V = normalize(cameraPosition - vW);
  vec3 A = normalize(vAcross);
  float cc = clamp(c * 1.15, -1.0, 1.0);
  vec3 N = normalize(A * cc + V * sqrt(max(1.0 - cc * cc, 0.0)) + vec3(0.0, 0.0, 0.15));
  float nl = clamp(dot(N, uSunDir) * 0.8 + 0.2, 0.0, 1.0);
  vec3 lit = uKey * nl * gxBaked(vW, vec3(0.0, 0.0, 1.0)) + uAmb * (0.7 + 0.4 * N.z);
  // Faint lengthwise streaks where laces and highlights ran.
  float streak = 0.5 + 0.5 * sin(c * 7.0 + 1.3) * sin(c * 3.1 - 0.4);
  float pale = uSmear.y * (0.3 + 0.7 * smoothstep(0.45, 1.0, streak)) * (1.0 - 0.7 * abs(c));
  vec3 col = mix(uBody, uPale, pale) * lit;
  float edge = 1.0 - smoothstep(mix(0.0, 0.4, u), 1.0, abs(c));
  float along = pow(u, uSmear.z) * (1.0 - smoothstep(1.0 - uSmear.w, 1.0, u));
  float a = uSmear.x * edge * along * (0.85 + 0.15 * streak);
  gl_FragColor = vec4(gxAir(gxVision(col, vW), vW), a);
}`;

const PLAIN = /* glsl */ `
uniform vec3 uSunDir;
vec3 gxAir(vec3 col, vec3 w) { return col; }
float gxBaked(vec3 w, vec3 n) { return 1.0; }
vec3 gxVision(vec3 col, vec3 w) { return col; }`;

// Share of the view's height a length `size` takes at distance `away`.
export function shareOfView(camera, size, away) {
  if (!camera) return 0.05;
  if (camera.isOrthographicCamera) return (size * (camera.zoom || 1)) / (camera.top - camera.bottom);
  return (size * (camera.zoom || 1)) / (2 * Math.max(away, 1e-3) * Math.tan(((camera.fov || 45) * Math.PI) / 360));
}

export function createSmear(THREE, light, { name, segments = 16, key, amb, body, pale, falloff = 1.8, head = 0.1, streaks = 0.2, renderOrder = 6 }) {
  const n = segments + 1;
  const pos = new Float32Array(n * 6), across = new Float32Array(n * 6), uv = [], idx = [];
  for (let i = 0; i < n; i++) {
    uv.push(i / segments, 0, i / segments, 1);
    if (i < segments) idx.push(i * 2, i * 2 + 2, i * 2 + 1, i * 2 + 1, i * 2 + 2, i * 2 + 3);
  }
  const geo = new THREE.BufferGeometry();
  const P = new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage);
  const A = new THREE.BufferAttribute(across, 3).setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute("position", P);
  geo.setAttribute("aAcross", A);
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1);
  const shared = light && light.glsl && light.U;
  const U = {
    ...(shared ? light.U : { uSunDir: { value: new THREE.Vector3(0, 0, 1) } }),
    uKey: { value: new THREE.Vector3(...key) },
    uAmb: { value: new THREE.Vector3(...amb) },
    uBody: { value: new THREE.Vector3(...body) },
    uPale: { value: new THREE.Vector3(...pale) },
    uSmear: { value: new THREE.Vector4(0, streaks, falloff, head) },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms: U, vertexShader: VERT, fragmentShader: frag(shared ? light.glsl : PLAIN),
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
  });
  mat.forceSinglePass = true;
  mat.userData.weather = "own";
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = name;
  mesh.renderOrder = renderOrder;
  mesh.visible = false;
  mesh.frustumCulled = false;
  const tintC = new THREE.Color();
  const pts = Array.from({ length: n }, () => [0, 0, 0]);

  return {
    mesh,
    // width: full width at the head, in ball lengths. tail: share of it left at the far end.
    // paleFar: share of pale streaks kept when the ball is small.
    show({ at, size, camera, alpha, tint, close = 0.4, width = 0.62, tail = 0.35, least = 0.3, paleFar = 1 }) {
      mesh.visible = false;
      if (!camera || !at || !(alpha > 0.003)) return false;
      for (let i = 0; i < n; i++) { const p = at(i / segments); pts[i][0] = p[0]; pts[i][1] = p[1]; pts[i][2] = p[2]; }
      const e = [camera.position.x, camera.position.y, camera.position.z];
      const top = pts[segments], span = length(sub(top, pts[0]));
      if (!(span > size * least)) return false;
      const view = sub(e, top), away = length(view);
      const dir = unit(sub(top, pts[Math.max(0, segments - 3)]));
      const c = dot(dir, unit(view));
      // Seen end on a ribbon is only a smudge beside the ball.
      const sideOn = smooth((Math.sqrt(Math.max(0, 1 - c * c)) - 0.15) / 0.35);
      const big = smooth((shareOfView(camera, size, away) - 0.04) / 0.1);
      const near = 1 - (1 - close) * big;
      const a = clamp(alpha * sideOn * near);
      if (a <= 0.003) return false;
      let last = null;
      for (let i = 0; i < n; i++) {
        const d = unit(sub(pts[Math.min(segments, i + 1)], pts[Math.max(0, i - 1)]), dir);
        let side = cross(d, sub(e, pts[i]));
        side = length(side) > 1e-6 ? unit(side) : last || square(d, [0, 0, 1]);
        last = side;
        const w = 0.5 * width * size * (tail + (1 - tail) * Math.pow(i / segments, 0.7));
        for (let k = 0; k < 3; k++) {
          pos[i * 6 + k] = pts[i][k] - side[k] * w;
          pos[i * 6 + 3 + k] = pts[i][k] + side[k] * w;
          across[i * 6 + k] = across[i * 6 + 3 + k] = side[k];
        }
      }
      P.needsUpdate = A.needsUpdate = true;
      geo.boundingSphere.center.set(top[0], top[1], top[2]);
      geo.boundingSphere.radius = span + size;
      tintC.set(tint === undefined || tint === null ? 0xffffff : tint);
      U.uBody.value.set(body[0] * tintC.r, body[1] * tintC.g, body[2] * tintC.b);
      U.uPale.value.set(pale[0] * tintC.r, pale[1] * tintC.g, pale[2] * tintC.b);
      U.uSmear.value.x = a;
      U.uSmear.value.y = streaks * (paleFar + (1 - paleFar) * big);
      mesh.visible = true;
      return true;
    },
    hide() { mesh.visible = false; },
    dispose() { geo.dispose(); mat.dispose(); },
  };
}
