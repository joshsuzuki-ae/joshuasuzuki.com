// The crowd: one card per spectator, textured from an atlas that holds
// twelve poses from four angles with normals and clothing masks (baked
// from the players' body). They are lit by the same sun, sky and stadium
// shade as everything else.
import { THREE, dice, lin, mix3 } from "./shared.js";
import { LIGHT_GLSL } from "./lighting.js";

const SIT = [0, 1, 2, 3], STAND = [4, 5, 6, 7, 8, 9], CHEER = [10, 11];
const SKINS = ["#e8b796", "#d9a07c", "#c68a62", "#b87a55", "#a86f4a", "#8a5a3c", "#6a432c", "#4e3022"];
const NEUTRAL = ["#2a2c30", "#4b4e55", "#cfcbc4", "#bdb8b0", "#1c1c1f", "#232427", "#55585e", "#8d8f93", "#26344d", "#5b6f8c", "#b9a58a", "#3f4a3a"];
const PANTS = ["#2c3a55", "#3d5170", "#1e1f23", "#8a7d66", "#4a4b4f", "#232a38"];

export function createCrowd({ light, assets, seats, theme, density = 0.93 }) {
  const rnd = dice(99);
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const home = lin(theme.home.primary), home2 = lin(theme.home.secondary), away = lin(theme.away.primary), away2 = lin(theme.away.secondary);
  const neutral = NEUTRAL.map((c) => lin(c)), skins = SKINS.map((c) => lin(c)), pants = PANTS.map((c) => lin(c));
  const people = [];
  for (const s of seats) {
    if (rnd() > density) continue;
    const visiting = s.section === 22 && !s.upper;
    const r = rnd();
    let shirt = visiting ? (r < 0.5 ? away : r < 0.7 ? away2 : pick(neutral)) : r < 0.5 ? home : r < 0.49 ? home2 : pick(neutral);
    shirt = mix3(shirt, [0.2, 0.2, 0.2], rnd() * 0.3).map((v) => v * 0.8);
    const k = 0.75 + rnd() * 0.3;
    const pose = rnd() < (s.row < 6 && !s.upper ? 0.5 : 0.25) ? STAND[Math.floor(rnd() * 5)] : pick(SIT);
    people.push({ ...s, yaw: s.yaw + (rnd() - 0.5) * 0.5, shirt: shirt.map((v) => v * k), pants: pick(pants), skin: pick(skins), pose, cheer: pick(CHEER), scale: 0.95 + rnd() * 0.16 });
  }
  return makeCards({ light, assets, people });
}

export function makeCards({ light, assets, people }) {
  const rnd = dice(7);
  const n = people.length;
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0], 3));
  geo.setIndex([0, 1, 2, 0, 2, 3]);
  const A = new Float32Array(n * 4), Bc = new Float32Array(n * 4), S = new Float32Array(n * 3), P = new Float32Array(n * 3), K = new Float32Array(n * 3);
  people.forEach((p, i) => {
    A.set([p.x, p.y, p.z, p.yaw], i * 4);
    Bc.set([p.pose, p.cheer ?? p.pose, rnd(), p.scale ?? 1], i * 4);
    S.set(p.shirt.map((v) => v), i * 3);
    P.set(p.pants, i * 3);
    K.set(p.skin, i * 3);
  });
  const O = new Float32Array(people.map((p) => p.sky ?? 1));
  geo.setAttribute("iA", new THREE.InstancedBufferAttribute(A, 4));
  geo.setAttribute("iB", new THREE.InstancedBufferAttribute(Bc, 4));
  geo.setAttribute("iS", new THREE.InstancedBufferAttribute(S, 3));
  geo.setAttribute("iP", new THREE.InstancedBufferAttribute(P, 3));
  geo.setAttribute("iK", new THREE.InstancedBufferAttribute(K, 3));
  geo.setAttribute("iO", new THREE.InstancedBufferAttribute(O, 1));
  geo.instanceCount = n;
  const uniforms = { ...light.U, tAtlas: { value: assets.crowd }, uTime: { value: 0 }, uCheer: { value: 0 } };
  const material = new THREE.ShaderMaterial({
    uniforms,
    alphaToCoverage: true,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      attribute vec4 iA, iB; attribute vec3 iS, iP, iK; attribute float iO;
      uniform float uTime, uCheer;
      ${LIGHT_GLSL}
      varying vec2 vC; varying vec4 vLit; varying vec3 vS, vP, vK, vW, vL;
      void main(){
        vec3 toCam = cameraPosition - iA.xyz; toCam.z = 0.0; toCam = normalize(toCam + vec3(1e-4, 0.0, 0.0));
        vec3 right = vec3(-toCam.y, toCam.x, 0.0);
        float seed = iB.z;
        bool up = iB.x != iB.y && uCheer > seed * 0.9 + 0.08;
        float pose = up ? iB.y : iB.x;
        // Which of the baked angles faces the camera.
        float rel = atan(toCam.y, toCam.x) - iA.w;
        rel = -atan(sin(rel), cos(rel));
        // Past the baked range the mirrored card covers a little more.
        float flip = rel > 0.8 && rel < 1.6 ? -1.0 : 1.0;
        float r = rel * flip;
        float view = r < -0.62 ? 0.0 : r < -0.07 ? 1.0 : r < 0.47 ? 2.0 : 3.0;
        float cell = pose * 4.0 + view;
        float h = 2.35 * iB.w, w = h * 128.0 / 224.0;
        float bob = up ? abs(sin(uTime * (5.0 + seed * 3.0) + seed * 50.0)) * 0.16 : sin(uTime * (0.8 + seed) + seed * 90.0) * 0.025;
        float sway = sin(uTime * (0.6 + seed * 0.8) + seed * 30.0) * 0.04 * position.y;
        vec3 p = iA.xyz + right * (position.x * w + sway) + vec3(0.0, 0.0, position.y * h - 0.06 * iB.w + bob);
        float u = flip > 0.0 ? position.x + 0.5 : 0.5 - position.x;
        vC = (vec2(mod(cell, 8.0), floor(cell / 8.0 + 0.01)) + vec2(u, 1.0 - position.y)) / vec2(8.0, 12.0);
        float shade = gxBaked(iA.xyz + vec3(0.0, 0.0, 1.3), vec3(0.0));
        vLit = vec4(shade, iO, position.y, iB.x < 3.5 && !up ? 1.0 : 0.0);
        vL = vec3(dot(uSunDir, right) * flip, uSunDir.z, dot(uSunDir, toCam));
        vS = iS; vP = iP; vK = iK; vW = p;
        gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D tAtlas; uniform vec3 uSkyAvg;
      ${LIGHT_GLSL}
      varying vec2 vC; varying vec4 vLit; varying vec3 vS, vP, vK, vW, vL;
      void main(){
        vec3 a = texture2D(tAtlas, vC).rgb;
        // Coverage thins in the smaller mip levels; lift it back.
        vec2 dx = dFdx(vC * vec2(1024.0, 2688.0)), dy = dFdy(vC * vec2(1024.0, 2688.0));
        float lod = max(0.0, 0.5 * log2(max(dot(dx, dx), dot(dy, dy))));
        float cov = a.b * (1.0 + lod * 0.4);
        float alpha = clamp((cov - 0.45) / max(fwidth(cov), 0.05) + 0.5, 0.0, 1.0);
        if (alpha < 0.05) discard;
        vec3 m = texture2D(tAtlas, vC + vec2(0.0, 0.5)).rgb;
        vec2 nxy = a.rg * 2.0 - 1.0;
        vec3 n = vec3(nxy, sqrt(max(0.0, 1.0 - dot(nxy, nxy))));
        vec3 alb = vS * m.g + vP * m.b + vK * max(0.0, 1.0 - m.g - m.b);
        // Legs sit down in the row.
        float low = mix(0.4, 1.0, smoothstep(0.15, mix(0.6, 0.4, vLit.w), vLit.z));
        alb = mix(alb, vec3(dot(alb, vec3(0.3, 0.59, 0.11))), 0.12);
        float ao = m.r * low;
        float nl = saturate(dot(n, vL) * 0.85 + 0.15);
        float back = pow(1.0 - n.z, 2.0) * saturate(-vL.z);
        vec3 direct = uSunCol * vLit.x * (nl * mix(0.55, 1.0, low) + back * 0.3) * 0.3183;
        vec3 amb = uSkyAvg * vLit.y * (0.85 + 0.35 * n.y) * 1.15;
        vec3 c = alb * ao * (direct + amb);
        gl_FragColor = vec4(gxAir(c, vW), alpha);
      }`.replace("void main(){", "#include <common>\nvoid main(){"),
  });
  const mesh = new THREE.Mesh(geo, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 4;
  return {
    mesh,
    count: n,
    update(now, cheer) { uniforms.uTime.value = now; uniforms.uCheer.value = cheer; },
  };
}
