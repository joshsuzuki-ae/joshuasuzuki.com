// The shape and shading of one standing blade. sward.js places them.
import { THREE } from "../render/shared.js";
import { hook } from "./glsl.js";
import { wearBlade, wearBladeH } from "./wear.js";

export const BATCH = 128;          // blades drawn per instance

export function bladeBatch() {
  const P = new Float32Array(BATCH * 12), N = new Float32Array(BATCH * 12), I = new Uint16Array(BATCH * 6);
  const Q = [-1, 0, 1, 0, -1, 1, 1, 1], T = [0, 1, 2, 2, 1, 3];
  for (let i = 0; i < BATCH; i++) {
    for (let v = 0; v < 4; v++) {
      const o = (i * 4 + v) * 3;
      P[o] = Q[v * 2]; P[o + 1] = Q[v * 2 + 1]; P[o + 2] = i; N[o + 2] = 1;
    }
    for (let k = 0; k < 6; k++) I[i * 6 + k] = i * 4 + T[k];
  }
  return { position: new THREE.BufferAttribute(P, 3), normal: new THREE.BufferAttribute(N, 3), index: new THREE.BufferAttribute(I, 1) };
}

export const VARS = "varying vec3 vSun, vAmb;\nvarying vec4 vEdge, vAt;\n";

// Declarations for the vertex shader, after common(W).
export const bladePars = (W) => "";
// Declarations for the fragment shader.
export const bladeFrag = (W) => "";

// Inside the vertex shader for each blade kept. Reads aCell, S, id, seed,
// hs, root, dist, e, r1, r4, keep. Sets transformed, vSun, vAmb, vEdge,
// vAt and tJit. W.bladeKeep, W.bladeH, W.bladeCover and W.bladeLit read
// the names around them, so keep those in place.
export const bladeVertex = (W) => /* glsl */ `
    uint h2 = tMix(hs ^ 0x9e3779b9u), h3 = tMix(h2 + 0x85ebca6bu);
    float r2 = tU(h2), r3 = tU(h3), r5 = tU(tMix(h3 ^ 0xc2b2ae35u));
    uint tSurfH6 = tMix(h3 + 0x27d4eb2fu);
    vec3 tSurfR6 = vec3(float(tSurfH6 & 1023u), float((tSurfH6 >> 10) & 1023u), float((tSurfH6 >> 20) & 1023u)) / 1023.0;
    vec3 V = toC / dist;
    float sub = dist * uPxK; // yards per pixel
    vec2 off = tOff(root);
    Ground g = tFetch(root, vec2(0.03, 0.0), vec2(0.0, 0.03));
    ${wearBlade(W)}
    ${W.bladeKeep}
    float t = position.y;
    // How well one blade still resolves: 1 close up, 0 at the limit.
    float res = 1.0 - smoothstep(3.0, 13.0, e);

    // Neighbouring blades share vigor and facing in patches several pixels across.
    float gl = clamp(log2(e / 1080.0 * 11.0 * TT * 1024.0), 0.0, 6.0);
    vec3 grp = clamp(tN(textureLod(tTuft, (root + off) * TT, gl).rgb) * (1.0 + 0.25 * gl), -2.5, 2.5);
    // And, close up, in crowns a few centimetres across. Each crown draws
    // its leaves a little toward its middle and lays them outward.
    vec2 tSurfCq = root * 26.0 + grp.gb * 0.5;
    ivec2 cell = ivec2(floor(tSurfCq));
    uint hc = tMix(uint(cell.x + 4096) * 73856093u ^ uint(cell.y + 4096) * 19349663u);
    vec3 crown = (vec3(float(hc & 1023u), float((hc >> 10) & 1023u), float((hc >> 20) & 1023u)) / 1023.0 - 0.5) * res;
    // Sparse blades on lower tiers stay quieter.
    float sparse = mix(0.65, 1.0, smoothstep(0.25, 0.7, uSward.w));
    float tSurfFull = smoothstep(0.3, 0.8, uSward.w);
    vec2 tSurfFromC = fract(tSurfCq) - 0.5 - crown.yz * 0.4;
    float tSurfNearC = (1.0 - smoothstep(0.0, 0.6, length(tSurfFromC))) * res;
    root -= tSurfFromC * 0.0046 * res;

    float lensK = smoothstep(0.34, 0.65, uSward.x); // 0 through a long lens
    // Mown short. Heights stay under 0.07 yd, which the pipeline's occlusion counts as ground.
    // Most leaves reach the mower's cut; younger ones stand below it.
    float tSurfCut = smoothstep(0.25, 0.45, r1);
    float h = (0.023 + 0.027 * (1.0 - (1.0 - r1) * (1.0 - r1)) + 0.005 * step(0.95, r5)) * mix(0.85, 1.05, smoothstep(1.5, 8.0, e)) * mix(0.78, 1.0, lensK);
    h *= clamp(1.0 + 0.08 * grp.r + 0.2 * crown.x + 0.08 * (tSurfNearC - 0.4 * res), 0.75, 1.25);
    h = min(0.064, h) * min(g.relief, 1.0) * mix(0.6, 1.0, keep);
    ${wearBladeH(W)}
    float ang = r2 * 6.2832;
    vec2 dirb = normalize(vec2(cos(ang), sin(ang)) + crown.yz * 1.4 + tSurfFromC * 0.8 * res * tSurfFull + 1e-4);
    // Blades under the ball lie down.
    if (uBallA.w > 0.0) {
      vec3 bc = uBall.xyz + uBallA.xyz * 0.7 * tBallD(root);
      float clear = bc.z - uBall.w;
      h *= mix(1.0, mix(0.25, 1.0, smoothstep(uBall.w * 0.4, uBall.w * 1.4, distance(root, bc.xy))), 1.0 - smoothstep(0.02, 0.12, clear));
    }
    // Some leaves stand, some lie well over, and the mower combs them all.
    float tSurfLay = mix(0.2 + 0.8 * r3 * r3, 0.2 + 1.1 * r3 * (0.4 + 0.6 * r3), (1.0 - smoothstep(2.5, 6.0, e)) * (0.3 + 0.7 * tSurfFull));
    vec2 bend = (dirb * tSurfLay + g.lean * 0.5) * h;
    ${W.bladeH}
    vec2 sx = vec2(-V.y, V.x) / max(length(V.xy), 1e-3);
    vec2 own = vec2(-dirb.y, dirb.x);
    if (dot(own, sx) < 0.0) own = -own;
    vec2 side = normalize(mix(own, sx, 0.4 + 0.5 * (1.0 - res)) + 1e-5);

    // Long lenses get shorter, gentler blades.
    float calmK = mix(0.55, 1.0, lensK);
    // Further off, clumps carry more of the contrast and single blades less.
    float kk = mix(0.6, 1.0, res) * calmK * sparse;
    float kg = mix(1.15, 1.3, 1.0 - smoothstep(1.5, 4.0, e)) * calmK * sparse;
    vec3 c = g.col * (1.0 + 0.14 * grp.r + 0.12 * crown.x) * vec3(1.04, 1.0, 0.97);
    c *= mix(vec3(1.0), (0.85 + 0.3 * r5) * (1.0 + vec3(0.6, 0.05, -0.4) * (r3 - 0.5) * 0.7), kk);
    c *= 1.0 + vec3(0.6, 0.05, -0.4) * (0.12 * grp.g + 0.2 * crown.y);
    // Now and then a dry blade.
    float dry = step(0.996 - 0.05 * g.wear, fract(r5 * 31.7 + r1 * 7.1));
    c = mix(c, vec3(0.12, 0.105, 0.05), dry * 0.45 * kk);

    float cur = 0.85 * t;
    float zz = t - 0.25 * t * cur * saturate(length(bend) / max(h, 1e-4));

    // Close up a blade takes the paint at its root. Further off the lookup
    // leans toward the ground seen behind it, which keeps lines true to size.
    vec2 mid = root + bend * 0.5;
    float drag = mix(0.15, 1.0, smoothstep(2.5, 7.0, e));
    float grow = cameraPosition.z / max(cameraPosition.z - h * 0.6, 0.02);
    vec2 look = mix(root, cameraPosition.xy + (mid - cameraPosition.xy) * grow, drag);
    float fpw = max(0.005, sub * (0.6 + 1.2 * drag));
    vec2 ft = fpw * (1.0 + abs(V.xy) * drag * (1.0 / max(V.z, 0.2) - 1.0));
    ${W.bladeCover}
    float painted;
    vec3 alb = tPaint(c, g, look, vec2(ft.x, 0.0), vec2(0.0, ft.y), ft, 0.86 + 0.14 * r2, 0.92 + 0.12 * r5, painted);
    float shrink = 1.0 - 0.35 * painted;

    // Half width of one blade in pixels. Widths follow the frame rather
    // than the pixel, so coverage holds at any resolution.
    float fk = sqrt(uSward.x / uPxK / 720.0);
    float mw = mix(1.3, 0.85, res) * (0.8 + 0.4 * r2) * inversesqrt(max(uSward.w, 0.35) * 0.75 + 0.25) * mix(0.9, 1.0, lensK);
    float hw = max((0.0024 + 0.002 * r5) / sub, mw * fk);
    // How much of one leaf's own form shows.
    float tSurfForm = (1.0 - smoothstep(1.4, 3.2, e)) * (1.0 - 0.5 * painted);
    // The leaf leans inside its quad, so one edge runs straighter than the other.
    float tSurfBow = (tSurfR6.x - 0.5) * 0.8 * hw * tSurfForm;
    float x = position.x * (hw * (1.0 - 0.4 * t) + 1.0);
    // Far off, blades give way along the edges of painted lines. The sign
    // of the width tells cut leaves from young ones.
    vEdge = vec4(x + tSurfBow * t, mix(hw, -hw, step(0.5, tSurfCut * step(0.3, tSurfForm))), t, mix(0.9, 1.0, lensK) * keep * (1.0 - 0.7 * drag * saturate(2.0 - abs(4.0 * painted - 2.0) + 0.5 * painted)));
    transformed = vec3(root + side * x * sub + bend * cur * shrink, h * zz * shrink - 0.003);

    // This blade's own facing. Wrapped diffuse lights the face turned to
    // the sun, and light through the leaf keeps the other from going black.
    vec2 face = vec2(side.y, -side.x);
    vec3 Nb = normalize(vec3(face * 0.6 - dirb * (0.3 + 0.5 * tSurfLay) + (vec2(fract(r2 * 7.7), r5) - 0.5) * 1.3 + crown.yz * 0.8, 0.75 - 0.3 * r3));
    vec3 L = uSunW;
    float front = saturate((dot(Nb, L) + 0.25) / 1.25);
    float leaf = (1.0 - 0.6 * painted) * (1.0 - 0.7 * tCov);
    float green = (1.0 - max(painted, tCov));
    // Neighbours shade some leaves more than others.
    float tSurfDeep = (tSurfR6.z - 0.5) * 0.5 - 0.12 * grp.r + 0.2 * (1.0 - tSurfCut);
    float grad = mix(1.0 - (0.55 + tSurfForm * tSurfDeep) * kg * leaf, 1.0 + (0.45 - 0.4 * 1.0 * tSurfForm * tSurfDeep) * kg * leaf, t);
    // The two halves of a folded leaf take the light differently.
    float tSurfFold = clamp(dot(side, L.xy) * 2.2 + (tSurfR6.y - 0.5) * 1.2, -1.0, 1.0) * 0.3 * tSurfForm * leaf * position.x;
    float lit = mix(1.0, mix(0.5, 0.45, tSurfForm) + mix(1.05, 1.15, tSurfForm) * front, kk * 0.8 * ${W.hard} * leaf) * clamp(1.0 - 0.2 * ${W.hard} * dot(grp.gb, L.xy) + 0.05 * ${W.hard} * grp.r, 0.5, 1.5);
    float sheen = tSheen(g.lean, V) * 1.05;
    // Shade at the soles is read where the eye sees ground behind the blade.
    vec2 op = min(tOpen(root), tOpen(cameraPosition.xy + (mid - cameraPosition.xy) * grow));
    float con = saturate(1.0 - (1.0 - op.x) * ${W.contact}) * mix(1.0, op.y * op.y, ${W.sole});
    vec3 UP = vec3(0.0, 0.0, 1.0);
    vec3 sun = tLight(alb, UP, V, 1.0, 0.0, sheen, painted, vec3(1.0), vec3(0.0));
    // In shade too, tips catch more sky than bases and each leaf its own share.
    float sky = mix(1.0, mix(0.6, 1.4, t), kg * mix(1.0, 0.5, 1.0 - green)) * mix(1.0, 0.65 + 0.7 * saturate(Nb.z + (r2 - 0.5) * 0.6), kk * leaf);
    vAmb = tLight(alb, UP, V, 0.0, 1.0, sheen, painted, vec3(0.0), vec3(1.0)) * con * sky * clamp(1.0 + 0.12 * grp.r, 0.6, 1.4) * 1.1 * (1.0 + 0.5 * tSurfFold);
    // Sunlit tips run warm, bases deep.
    vec3 tint = mix(vec3(0.88, 1.0, 1.06), vec3(1.08, 1.01, 0.94), t);
    vSun = sun * grad * lit * mix(vec3(1.0), tint, min(kg, 1.0) * green) * mix(1.0, con, 0.6) * mix(mix(1.12, mix(1.22, 1.09, res), lensK), 1.0, painted) * tBallSun(root) * (1.0 + tSurfFold);
    ${W.soft ? "" : `// A waxy glint where the leaf turns the sun toward the eye, and light
    // coming through the leaf when the sun stands behind it.
    vec3 Ng = normalize(vec3(Nb.xy * 1.3 + (vec2(r5, r1) - 0.5) * 0.8, 0.6));
    float sp = saturate(dot(Ng, normalize(V + L))); sp *= sp; sp *= sp; sp *= sp; sp *= sp;
    vSun += vec3(1.0, 1.0, 0.8) * (sp * t * t * mix(0.008, 0.016, tSurfForm) * res * green * clamp(1.0 + 1.5 * sheen, 0.4, 1.6));
    float thru = saturate(-dot(V.xy, L.xy) * 1.3 + 0.1) * (1.0 - V.z);
    vSun += alb * vec3(0.11, 0.12, 0.02) * (thru * t * (0.9 + (r5 - 0.5) * mix(0.6, 1.2, tSurfForm)) * green * kk * 1.8);`}
    ${W.bladeLit}
    ${hook(W, "blade")}
    vAt = vec4(root, 1.0 - 0.4 * (1.0 - con), 1.0);
    tJit = root + (vec2(r1, r3) - 0.5) * 0.05;`;

// The start of the fragment body. Sets diffuseColor.a.
export const bladeShape = (W) => /* glsl */ `
float bt = vEdge.z;
// Tapers to a mown tip, blunter on leaves the mower cut.
float bw = abs(vEdge.y) * (1.0 - 0.4 * bt) * (1.0 - (vEdge.y < 0.0 ? 0.4 : 0.6) * smoothstep(0.6, 1.0, bt));
float ba = gBand(vEdge.x, bw, 1.8) * vEdge.w * smoothstep(0.0, 0.2, bt + 0.06) * (1.0 - smoothstep(0.85, 1.05, bt));
if (ba < 0.01) discard;
diffuseColor.a = ba;`;

// In the ground's body. Sets `under`.
export const bedCover = (W) => /* glsl */ `
// Under standing blades the ground is the shaded bed between them.
float under = uSward.z * (1.0 - smoothstep(uSward.y * 0.55, uSward.y, dist * uSward.x)) * min(1.0, uSward.w * 2.0);`;

// In the ground's body after painting. Sets `bed`.
export const bedShade = (W) => W.snow ? /* glsl */ `
under *= 1.0 - 0.6 * painted;
vec3 bed = mix(vec3(1.0), vec3(0.7, 0.72, 0.7), under);` : /* glsl */ `
under *= 1.0 - 0.6 * painted;
// The tops of the bed's own leaves stay in the light; the gaps go dark.
float tSurfTop = clamp(tone * 1.6 + tf.r * 0.06, -0.5, 0.6) * mix(0.2, 1.0, 1.0 - smoothstep(0.002, 0.005, px)) * (1.0 - painted) * (1.0 - g.divot);
vec3 bed = mix(vec3(1.0), vec3(0.76, 0.78, 0.76) * (1.0 + tSurfTop), under);`;

// Declarations and statements added to the turf's shaders (see glsl.js).
export const hooks = (W) => ({});
// Runtime state of this part (see turf.js).
export const part = (ctx) => null;
