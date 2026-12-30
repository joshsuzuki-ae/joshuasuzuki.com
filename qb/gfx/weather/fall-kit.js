// What falling rain, snow, splashes and veils share.
import { THREE, CENTER_X, MID_Y, dice } from "../render/shared.js";
import { num, v3 } from "./glsl.js";
import { BANKS } from "./looks.js";
import { dirOf } from "./spec.js";

export const SHARE = [1, 0.7, 0.45];
export const MID = `vec2(${num(CENTER_X)}, ${num(MID_Y)})`;

// Each drop stays in one box of fixed size, so that zooming or climbing
// never moves it through the world. Boxes double in size from 8 yards up;
// `shares` are the shares of the drops in each. GLSL for the box of `own`.
export const boxGlsl = (shares) => shares.slice(0, -1).map((_, i) => `step(${num(shares.slice(0, i + 1).reduce((t, v) => t + v))}, own)`).join(" + ");
export const SHARES = [0.2, 0.22, 0.2, 0.17, 0.13, 0.08];

// `count` quads, each with its own aSeed and corners in position.xy.
export function quads(count, seedNo) {
  const rnd = dice(seedNo);
  const seed = new Float32Array(count * 16), idx = new (count * 4 < 65536 ? Uint16Array : Uint32Array)(count * 6), pos = new Float32Array(count * 12);
  for (let i = 0; i < count; i++) {
    const p = [rnd(), rnd(), rnd(), rnd()];
    for (let k = 0; k < 4; k++) { seed.set(p, i * 16 + k * 4); pos[i * 12 + k * 3] = k & 1 ? 1 : -1; pos[i * 12 + k * 3 + 1] = k & 2 ? 1 : -1; }
    idx.set([0, 1, 2, 2, 1, 3].map((v) => v + i * 4), i * 6);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setAttribute("aSeed", new THREE.BufferAttribute(seed, 4));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.userData.freeAfterUpload = true;
  return g;
}

// Light on a drop at p seen along `look`.
export function litGlsl(L, snow) {
  if (!L.night) {
    const dusk = L.time === "dusk";
    return `vec3 lit = uCol.rgb * ${snow ? "(0.8 + 0.4 * r3)" : "(0.8 + 0.35 * r3)"};${dusk ? `
        // Floodlight catches drops over the field.
        lit *= 0.85 + 0.35 * (1.0 - smoothstep(0.5, 1.2, length((p.xy - ${MID}) / vec2(45.0, 80.0))));` : ""}`;
  }
  const lobes = BANKS.map((b, i) => `glint += pow(max(dot(look, ${v3(dirOf(b))}), 0.0), ${snow ? "6.0" : "10.0"}) * ${i ? num(L.banks[i - 1] / L.sun) : "1.0"};`).join("\n        ");
  return `vec3 look = normalize(p - cameraPosition);
        float glint = 0.0;
        ${lobes}
        float inside = 1.0 - smoothstep(0.6, 1.4, length((p.xy - ${MID}) / vec2(50.0, 85.0)));
        float high = 1.0 - smoothstep(35.0, 70.0, p.z);
        vec3 lit = uCol.rgb * mix(0.3, 1.0, inside * high) * ${snow ? "(0.65 + 0.7 * r3)" : "(0.7 + 0.5 * r3)"} * (1.0 + ${snow ? "0.7" : "0.9"} * glint);`;
}

// Carries the fall along. `k` is how much of the wind it takes.
export function carry(U, k) {
  let last = null;
  return (now, wind) => {
    // Wrapping rarely: single floats hold this well enough.
    U.uNow.value = now % 3600;
    const d = U.uDrift.value.set((wind ? wind.x || 0 : 0) * k, (wind ? wind.y || 0 : 0) * k);
    // Carried distance adds up, so a change of wind moves nothing at once.
    const dt = last === null ? 0 : Math.max(-0.25, Math.min(0.25, now - last));
    last = now;
    U.uShift.value.x += d.x * dt; U.uShift.value.y += d.y * dt;
  };
}

export function fallUniforms(D) {
  return {
    uNow: { value: 0 }, uDrift: { value: new THREE.Vector2() }, uShift: { value: new THREE.Vector2() }, uTall: { value: 720 },
    uCol: { value: new THREE.Vector4(...D.col, D.alpha) },
  };
}

// The mesh drops are drawn with, after the grass (-5 and below) and the
// sideline's contact shade (1). Keeps uTall at the height drawn.
export function fallMesh(g, mat, U) {
  const mesh = new THREE.Mesh(g, mat);
  mesh.name = "precipitation";
  mesh.frustumCulled = false;
  mesh.renderOrder = 20;
  const size = new THREE.Vector2();
  mesh.onBeforeRender = (r) => { const t = r.getRenderTarget(); U.uTall.value = t ? t.height : r.getDrawingBufferSize(size).y; };
  return mesh;
}
