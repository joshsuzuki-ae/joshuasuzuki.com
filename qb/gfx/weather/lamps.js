// The glow in the air around each floodlight. The lamps are read off the
// stadium's geometry by their finish.
import { THREE, CENTER_X, MID_Y } from "../render/shared.js";

export function findLamps(geo) {
  const P = geo.attributes.position.array, F = geo.attributes.aFin.array;
  const out = [], groups = new Map();
  for (let i = 0; i + 3 < P.length / 3; i++) {
    const glow = F[i * 4 + 3];
    if (glow < 1.2) continue;
    let x = 0, y = 0, z = 0;
    for (let k = 0; k < 4; k++) { x += P[(i + k) * 3] / 4; y += P[(i + k) * 3 + 1] / 4; z += P[(i + k) * 3 + 2] / 4; }
    i += 3;
    if (glow < 1.5) { out.push({ x, y, z, r: 4.5, k: 0.5 }); continue; }
    // The lamps over each scoreboard stand in banks of twelve.
    const key = `${Math.sign(y - MID_Y)}|${Math.floor((x - CENTER_X + 20) / 10)}`;
    const g = groups.get(key) || { x: 0, y: 0, z: 0, n: 0 };
    g.x += x; g.y += y; g.z += z; g.n++;
    groups.set(key, g);
  }
  for (const g of groups.values()) out.push({ x: g.x / g.n, y: g.y / g.n, z: g.z / g.n, r: 16, k: 1 });
  return out;
}

// Lamps a stadium lists itself (parts.stadium.lamps).
export const listedLamps = (list) => list.map((l) => { const k = l.power ?? 1; return { x: l.at[0], y: l.at[1], z: l.at[2], r: Math.max(4.5, (l.w ?? 7) * 2.1), k }; });

export function createGlow(geo, L) {
  const lamps = Array.isArray(geo) ? listedLamps(geo) : findLamps(geo), pos = [], at = [], idx = [];
  const wet = L.rain || L.snow;
  lamps.forEach((l, i) => {
    // Drawn a little toward the field so the lamp's housing doesn't cut it.
    const dx = CENTER_X - l.x, dy = MID_Y - l.y, d = Math.hypot(dx, dy) || 1;
    for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      pos.push(l.x + (dx / d) * 2, l.y + (dy / d) * 2, l.z - (l.k < 1 ? 1.5 : 0.5));
      at.push(u, v, l.r * (wet ? 1.4 : 1), l.k);
    }
    for (const k of [0, 1, 2, 0, 2, 3]) idx.push(i * 4 + k);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("aAt", new THREE.Float32BufferAttribute(at, 4));
  g.setIndex(idx);
  const m = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { uK: { value: new THREE.Vector3(1, 0.97, 0.93).multiplyScalar(L.glow * 0.5) } },
    vertexShader: `attribute vec4 aAt; varying vec3 vAt;
      void main(){
        vec4 mv = viewMatrix * vec4(position, 1.0);
        // Pulled toward the eye, so the roof and housing don't slice it.
        float pull = 14.0 / max(length(mv.xyz), 30.0);
        mv.xyz *= 1.0 - pull;
        mv.xy += aAt.xy * aAt.z * (1.0 - pull);
        vAt = vec3(aAt.xy, aAt.w * smoothstep(25.0, 60.0, -mv.z));
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `uniform vec3 uK; varying vec3 vAt;
      void main(){
        float d = length(vAt.xy);
        float f = max(1.0 - d, 0.0);
        gl_FragColor = vec4(uK * (vAt.z * f * f * f), 1.0);
      }`,
  });
  const mesh = new THREE.Mesh(g, m);
  mesh.name = "lamp glow";
  mesh.frustumCulled = false;
  mesh.renderOrder = 10;
  return mesh;
}
