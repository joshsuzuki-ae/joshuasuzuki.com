// Wind you can see: cloud driven across the sky and gusts in the air.
import { THREE } from "../render/shared.js";
import { SKY } from "../render/assets.js";
import { SKY_PARS as PARS } from "./sky-pars.js";

// Clouds driven across a clear sky on a windy day. They are laid over
// the base look's own dome, which keeps its finish, and are left out of
// the captured light by hiding them.
export function createWindClouds(L, base, U, sunDir) {
  const dusk = L.time === "dusk";
  const avg = (base.skyMap || SKY).avg || SKY.avg, tint = base.skyTint || [1, 1, 1];
  // Lighting that finishes its sky on screen may brighten it there.
  const gain = (base.skyFinish && base.skyFinish.gain) || 1;
  const k = (base.sky ?? 1.2) * gain * (avg[0] * tint[0] * 0.21 + avg[1] * tint[1] * 0.72 + avg[2] * tint[2] * 0.07);
  const sun = base.sunColor || [1, 1, 1];
  const lit = [1, 0.98, 0.95].map((v, i) => v * (0.45 + 0.55 * sun[i]) * k * (dusk ? 2.9 : 3.1));
  const shade = (dusk ? [0.95, 0.9, 1.0] : [0.82, 0.92, 1.1]).map((v) => v * k * (dusk ? 0.95 : 1.05));
  const yaw = base.yaw ?? 0, elev = base.elev ?? 0.8;
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      tWxN: U.tWxN, tWxSky: U.tWxSky, uWxSky: U.uWxSky,
      uSunDir: sunDir || { value: new THREE.Vector3(Math.cos(elev) * Math.cos(yaw), Math.cos(elev) * Math.sin(yaw), Math.sin(elev)) },
      uLit: { value: new THREE.Vector3(...lit) },
      uShade: { value: new THREE.Vector3(...shade) },
      uEdge: { value: new THREE.Vector3(...sun).multiplyScalar(k * 2.5) },
      // The fullest run of cloud stands ahead of the offense.
      uTurn: { value: (L.skyLook.turn ?? 0.4) - 0.25 },
    },
    // Drawn in the opaque pass straight after the sky, so whatever is
    // blended later lies over the clouds.
    side: THREE.BackSide, depthWrite: false,
    blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
    vertexShader: `varying vec3 vD; void main(){ vD = position; vec4 p = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(position, 1.0); gl_Position = p.xyww; }`,
    fragmentShader: /* glsl */ `varying vec3 vD; uniform vec3 uSunDir, uLit, uShade, uEdge; uniform float uTurn;
${PARS}
void main(){
  vec3 d = normalize(vD);
  if (d.z <= 0.05) discard;
  vec2 cu = wxCumulus(d, uTurn);
  float s = max(dot(d, uSunDir), 0.0);
  float cover = cu.y * smoothstep(0.05, 0.2, d.z) * (1.0 - smoothstep(0.93, 0.995, s));
  float body = clamp(0.5 + cu.x * 0.9, 0.0, 1.0);
  vec3 cl = mix(uShade, uLit, body * body * (1.5 - 0.5 * body));
  // Thin edges glow toward the sun.
  cl += uEdge * pow(s, 8.0) * (1.0 - 0.6 * cu.y);
  gl_FragColor = vec4(cl, cover * 0.95);
}`,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(100, 32, 16), mat);
  mesh.geometry.userData.freeAfterUpload = true;
  mesh.frustumCulled = false;
  mesh.renderOrder = 101;
  mesh.name = "wind clouds";
  return mesh;
}

// Moves a sky along with the wind.
export function createSkyDrift(U, rate = 1) {
  let last = null;
  return (now, wind) => {
    const dt = last === null ? 0 : Math.min(Math.max(now - last, 0), 0.25);
    last = now;
    const x = wind ? wind.x || 0 : 0, y = wind ? wind.y || 0 : 0, sp = Math.hypot(x, y), u = U.uWxSky.value;
    u.x = (u.x + dt * (0.0004 + sp * 0.00025) * rate) % 1;
    u.y -= (x * 0.0012 + 0.001) * dt * rate;
    u.z -= (y * 0.0012 + 0.0006) * dt * rate;
  };
}

// Something more to draw on windy days, or null (effects.js). Called in
// every weather look.
export const effect = (ctx) => null;
