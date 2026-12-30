// Wear on the field: worn patches, divots and scuffs, and the trail feet
// leave behind during play.
import { THREE } from "../render/shared.js";
import { gray, blot } from "./blot.js";

export const SCAR_TILE = 8; // yards the scar map spans

// How hard the field has been played on. 0 is a fresh broadcast field;
// `light`, the default, keeps it mainly green with some natural variation.
export const WEAR = { lush: 0, light: 0.3, worn: 1 };
const wearOf = (w) => Math.min(1.5, Math.max(0, Number.isFinite(w) ? w : WEAR[w] ?? WEAR.light));

// uLook: x wear 0..1, y share of tears shown, z spread beyond the hotspots.
export const wearLook = (v, w) => { const k = wearOf(w); v.set(Math.min(1, k), Math.min(1, 0.1 + 0.6 * k), Math.min(1, 0.03 + 0.9 * k), 0); };

export const wearPars = (W) => /* glsl */ `
// Where the scar map is read. Every ten yards it turns and shifts.
vec2 tScarUv(vec2 p, out float flip){
  float i = floor(p.y / 10.0);
  flip = 1.0 - 2.0 * mod(i, 2.0);
  return p * flip * ST + fract(i * vec2(0.618, 0.382));
}
// Marks in the scar map are ranked by brightness; k reveals that share.
float tRank(float v, float k, float soft){
  float th = 1.02 - 0.74 * k;
  return smoothstep(th - soft, th + soft, v) * step(0.001, k);
}`;

// In tFetch. Sets `live`, g.live, `heat`, g.heat and clears the scar fields.
export const wearLive = (W) => /* glsl */ `
  float live = uQ.z > 0.5 ? textureLod(tLive, (p - uLive.xy) * uLive.zw, 0.0).r : 0.0;
  g.live = live;

  float heat = max(fld.b * smoothstep(0.03, 0.35, fld.r), uLook.z * smoothstep(0.15, 0.8, fld.r));
  heat = max(heat, fld.b * 0.6);
  g.heat = heat;
  g.divot = 0.0; g.scuff = 0.0; g.soil = 0.0; g.site = 0.0; g.churn = 0.0;`;

// In tFetch. Sets `show`.
export const wearShow = (W) => /* glsl */ `
  float show = saturate(uLook.y * smoothstep(0.08, 0.85, heat + 0.08 * b.g));`;

export const wearScars = (W) => /* glsl */ `
  if (show > 0.0) {
    float flip; vec2 su = tScarUv(p, flip);
    vec3 sc = textureGrad(tScar, su, dx * ST, dy * ST).rgb;
    // Far off, filtered marks sink below their rank; lower the bar to match.
    float blur = smoothstep(0.008, 0.08, fp);
    float seam = smoothstep(0.05, 0.4, abs(gNear(p.y, 10.0)));
    float k = show * seam;
    g.divot = tRank(sc.r * (1.0 + 1.6 * blur), k, 0.05 + 0.1 * blur) * (1.0 - 0.35 * blur);
    g.scuff = tRank(sc.g * (1.0 + 0.5 * blur), saturate(k * 1.1 + 0.1 * seam), 0.12 + 0.1 * blur);
    g.soil = (sc.b - 0.5) * 6.25;
    ${W.scarred}
  }`;

// In tFetch, inside lawn.js. Sets g.wear and `tram`.
export const wearFetch = (W) => /* glsl */ `
  float worn = fld.r * (0.1 + 1.0 * W) * (0.85 + 0.2 * a.g + 0.15 * b.g);
  g.wear = saturate(smoothstep(0.08, 1.0, worn) * (0.2 + 0.8 * W) + g.scuff * (0.15 + 0.3 * W) + live * (0.04 + 0.1 * W));
  float tram = saturate(live * (0.3 + 0.5 * W) + g.scuff * 0.7);`;

// In tFetch. Sets g.col from `base`.
export const wearColor = (W) => /* glsl */ `
  g.col = mix(base, vec3(0.068, 0.082, 0.032) * (1.0 + b.r * 0.12), g.wear * 0.8);
  g.col *= 1.0 - 0.05 * tram;`;

// In tFetch. Sets g.lean from `lean`.
export const wearLean = (W) => /* glsl */ `
  g.lean = lean * (1.0 - 0.6 * tram) * (1.0 - 0.5 * g.wear);`;

export const wearSoil = (W) => /* glsl */ `
vec3 tSoil(Ground g){ return ${W.soil} * (1.0 + 0.22 * g.soil + 0.08 * g.tone); }`;

// In the ground's body, inside canopy.js.
export const wearGround = (W) => /* glsl */ `
if (g.divot > 0.005) {
  // Bare soil shows first between the blades, then swallows them.
  float ragged = (hv - 0.5) * 1.2 * nearK + (grain - 1.0) * 0.5;
  // Seen from afar, blades around a tear hide much of its floor.
  float seen = mix(1.0, 0.7, smoothstep(0.006, 0.03, px) * (1.0 - 0.5 * uLook.x)) * mix(0.85, 1.0, saturate(V.z * 2.0));
  float bare = smoothstep(0.2, 0.8, g.divot - ragged * 0.5 * (1.0 - g.divot * 0.6));
  vec3 soil = mix(tSoil(g), g.col, 0.15) * mix(1.0, clamp(grain, 0.6, 1.4), 0.4);
  // The floor of a tear lies in its own shade.
  soil *= 1.0 - 0.3 * (1.0 - smoothstep(0.5, 1.0, g.divot)) * nearK;
  grass = mix(grass, soil, bare * 0.95 * seen);
  bare *= seen;
  nrm *= 1.0 - bare; micro = mix(micro, 1.0, bare); under *= 1.0 - 0.7 * bare;
  g.divot = bare;
}`;

// For each blade, after tFetch.
export const wearBlade = (W) => /* glsl */ `
    keep *= (1.0 - smoothstep(0.1, 0.5, g.divot)) * saturate((1.1 - g.wear * 0.55 - r5 * 0.8) * 5.0);`;

// For each blade, once `h` is set.
export const wearBladeH = (W) => /* glsl */ `
    h *= 1.0 - 0.5 * g.live * g.live;`;

const LW = 192, LH = 360, LX = 56, LY = 124; // trample map over the field

export function createTrample(centerX) {
  const live = gray(LW, LH);
  const box = new THREE.Vector4(centerX - LX / 2, 50 - LY / 2, 1 / LX, 1 / LY);
  const last = new Float32Array(40 * 3).fill(NaN);
  let liveDirty = false, tick = 0;
  return {
    map: live.t, box,
    clear() { live.data.fill(0); live.t.needsUpdate = true; last.fill(NaN); },
    // bodies: x, y, height, scale. shoes: x, y, toe x, toe y, lift.
    // limbs: a, b, radius. list: the players as world.js hands them over.
    step(bodies, shoes, limbs, list, scale) {
    // A mark wherever a player has moved on a stride.
    for (let i = 0, n = 0; i < bodies.length && n < last.length; i += 4, n += 3) {
      const d = Math.hypot(bodies[i] - last[n], bodies[i + 1] - last[n + 1]);
      if (d < 0.7) continue;
      last[n] = bodies[i]; last[n + 1] = bodies[i + 1];
      if (d < 4) {
        blot(live.data, LW, LH, ((bodies[i] - box.x) / LX) * LW, ((bodies[i + 1] - box.y) / LY) * LH, 1.3, 1.3, 1, 0, 0.22);
        liveDirty = true;
      }
    }
    if (liveDirty && ++tick % 6 === 0) { live.t.needsUpdate = true; liveDirty = false; }
    },
  };
}

// Declarations and statements added to the turf's shaders (see glsl.js).
export const hooks = (W) => ({});
// Runtime state of this part (see turf.js).
export const part = (ctx) => null;
