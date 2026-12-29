// Standing blades for low and replay cameras. Blades keep fixed places on
// tiles of ground. Each frame a few tile sizes wrap around the stretch
// in view, densest nearest, chosen by how large grass appears on screen.
// That carries them out to a long-lens replay shot as well as around the
// quarterback's eyes.
//
// Every blade is a quad a little wider than itself. The fragment shader
// blends in the share of each pixel the blade covers, so thin blades glide
// across pixels where opaque slivers would pop.
import { THREE, dice } from "../../render/shared.js";
import { COMMON, PAINT } from "./glsl.js";
import { MARKS } from "./marks.js";

// Tile i is S0 * 2^i yards wide. At most SPAN of them draw at once.
const S0 = 1.25, LEVELS = 6, SPAN = 3.3;
// Blades per tile, how far out they run (in frame heights) and how far a
// tile reaches for its width.
// A normal lens draws 56000 per tile; long lenses draw up to SPARE times that.
const SPARE = 1.7;
const COUNT = Math.round(56000 * SPARE), REACH = 15, CASC = 1.3;

// One plain mesh in random order on a jittered grid: a shorter draw range
// thins it evenly, and GPUs draw it far faster than many tiny instances.
// The fourth random number rises through the buffer, so blades that would
// fade out entirely are left off the end of the draw.
function geometry(pos, idx, count, seed) {
  const rnd = dice(seed), nv = pos.length / 2, ni = idx.length;
  const P = new Float32Array(count * nv * 3), N = new Float32Array(count * nv * 3), A = new Float32Array(count * nv * 4), I = new Uint32Array(count * ni);
  const side = Math.ceil(Math.sqrt(count)), cells = new Uint32Array(side * side).map((_, i) => i);
  for (let i = cells.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)), t = cells[i]; cells[i] = cells[j]; cells[j] = t; }
  for (let i = 0; i < count; i++) {
    const c = cells[i], x = ((c % side) + rnd()) / side, y = (Math.floor(c / side) + rnd()) / side, r1 = rnd(), r2 = (i + 0.5) / count;
    for (let v = 0; v < nv; v++) {
      const o = (i * nv + v) * 3, a = (i * nv + v) * 4;
      P[o] = pos[v * 2]; P[o + 1] = pos[v * 2 + 1]; N[o + 2] = 1;
      A[a] = x; A[a + 1] = y; A[a + 2] = r1; A[a + 3] = r2;
    }
    for (let k = 0; k < ni; k++) I[i * ni + k] = i * nv + idx[k];
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(P, 3));
  g.setAttribute("normal", new THREE.BufferAttribute(N, 3));
  g.setAttribute("aRoot", new THREE.BufferAttribute(A, 4));
  g.setIndex(new THREE.BufferAttribute(I, 1));
  g.userData = { count, per: ni };
  return g;
}

const VARS = "varying vec3 vSun, vAmb;\nvarying vec4 vEdge, vAt;\n";
// uSward: frame heights per yard of distance, where blades end in frame
// heights, overall strength, density share. uCasc is the part of every
// tile in use, which grows as the lens narrows.
const VPARS = "uniform vec4 uSward;\nuniform float uCasc;\nuniform vec4 uTile; // center xy, tile width, outer end (yards)\nuniform vec2 uBand; // weight of the whole tile, 1 where it reaches back to the eye\nuniform float uPxK;\nattribute vec4 aRoot;\n" + COMMON + PAINT + VARS + /* glsl */ `
vec2 tJit = vec2(0.0); // where the blade reads the live shadow map
float tH(float n){ return fract(sin(n * 91.345) * 47453.5453); }
`;

const VMAIN = /* glsl */ `
{
  float S = uTile.z;
  vec2 root = uTile.xy + mod(aRoot.xy * S - uTile.xy + 0.5 * S, S) - 0.5 * S;
  vec3 toC = cameraPosition - vec3(root, 0.0);
  float dist = length(toC);
  float e = dist * uSward.x;
  float r1 = aRoot.z, r4 = aRoot.w;
  vec2 edge = abs(root - uTile.xy) / (0.5 * S);
  float gd = length(toC.xy) / uTile.w;
  // Each tile serves its own stretch; a coarser one takes over beyond it.
  float left = uBand.x * (1.0 - smoothstep(0.55, 1.0, gd)) * max(uBand.y, smoothstep(0.3, 0.5, gd));
  left *= 1.0 - smoothstep(0.72, 1.0, max(edge.x, edge.y));
  left *= (1.0 - smoothstep(uSward.y * 0.6, uSward.y, e)) * uSward.z;
  // Right under the camera blades are many pixels wide, so fewer will do.
  float thick = mix(0.75, 1.0, smoothstep(2.5, 6.0, e));
  left *= thick;
  r4 /= uSward.w * uCasc;
  float keep = saturate((left * 1.25 - r4) * 4.0);
  vec4 cl = projectionMatrix * viewMatrix * vec4(root, 0.02, 1.0);
  if (cl.w < 0.0 || abs(cl.x) > cl.w * 1.06 + 0.1 || cl.y > cl.w * 1.02 + 0.02 || cl.y < -cl.w * 1.1 - 0.12) keep = 0.0;
  transformed = vec3(root, -1.0);
  vSun = vAmb = vec3(0.0); vEdge = vec4(0.0); vAt = vec4(root, 1.0, 1.0);
  if (keep > 0.0) {
    float r2 = tH(r1 + 0.13), r3 = tH(r1 * 3.1 + 0.7), r5 = tH(r4 * 5.3 + 0.31);
    vec3 V = toC / dist;
    float sub = dist * uPxK; // yards per pixel
    vec2 off = tOff(root);
    Ground g = tFetch(root, vec2(0.03, 0.0), vec2(0.0, 0.03));
    keep *= (1.0 - smoothstep(0.1, 0.5, g.divot)) * saturate((1.1 - g.wear * 0.55 - r5 * 0.8) * 5.0);
    float t = position.y;
    // How well one blade still resolves: 1 close up, 0 at the limit.
    float res = 1.0 - smoothstep(3.0, 13.0, e);

    // Neighbouring blades share vigor and facing in patches several pixels across.
    float gl = clamp(log2(e / 1080.0 * 8.0 * 51.0), 0.0, 6.0);
    vec3 grp = (textureLod(tClump, (root + off) * 0.4, gl).rgb - 0.5) * 5.88 * (1.0 + 0.25 * gl);
    grp = clamp(grp, -2.5, 2.5);

    float lensK = smoothstep(0.34, 0.65, uSward.x); // 0 through a long lens
    // Heights stay under 0.07 yd, which the pipeline's occlusion counts as ground.
    float h = (0.025 + 0.04 * r1) * mix(0.75, 1.0, smoothstep(1.5, 8.0, e)) * mix(0.72, 1.0, lensK) * clamp(1.0 + 0.09 * grp.r, 0.75, 1.25);
    h = min(0.066, h) * min(g.relief, 1.0) * mix(0.6, 1.0, keep) * (1.0 - 0.5 * g.live * g.live);
    float ang = r2 * 6.2832;
    vec2 dirb = vec2(cos(ang), sin(ang));
    // Blades under the ball lie down.
    if (uBallA.w > 0.0) {
      vec3 bc = uBall.xyz + uBallA.xyz * 0.7 * tBallD(root);
      float clear = bc.z - uBall.w;
      h *= mix(1.0, mix(0.25, 1.0, smoothstep(uBall.w * 0.4, uBall.w * 1.4, distance(root, bc.xy))), 1.0 - smoothstep(0.02, 0.12, clear));
    }
    vec2 bend = (dirb * (0.2 + 0.9 * r3 * r3) + g.lean * 0.25) * h;
    vec2 sx = vec2(-V.y, V.x) / max(length(V.xy), 1e-3);
    vec2 own = vec2(-dirb.y, dirb.x);
    if (dot(own, sx) < 0.0) own = -own;
    vec2 side = normalize(mix(own, sx, 0.45 + 0.45 * (1.0 - res)));

    // Long lenses get more blades, each shorter and gentler.
    float calmK = mix(0.55, 1.0, lensK);
    float kk = mix(0.7, 1.0, res) * calmK;
    float kg = 1.3 * calmK;
    vec3 c = g.col * (1.0 + 0.11 * grp.r) * vec3(1.08, 1.0, 1.03);
    c *= mix(vec3(1.0), (0.85 + 0.3 * r5) * (1.0 + vec3(0.6, 0.05, -0.35) * (r3 - 0.5) * 0.85), kk);
    c *= 1.0 + vec3(0.6, 0.05, -0.35) * 0.16 * grp.g;

    float cur = 0.85 * t;
    float zz = t - 0.18 * t * cur * saturate(length(bend) / max(h, 1e-4));

    // Close up a blade takes the paint at its root. Further off the lookup
    // leans toward the ground seen behind it, which keeps lines true to size.
    vec2 mid = root + bend * 0.5;
    float drag = mix(0.12, 1.0, smoothstep(2.5, 7.0, e));
    float grow = cameraPosition.z / max(cameraPosition.z - h * 0.6, 0.02);
    vec2 look = mix(root, cameraPosition.xy + (mid - cameraPosition.xy) * grow, drag);
    float fpw = max(0.006, sub * (0.6 + 1.4 * drag));
    vec2 ft = fpw * (1.0 + abs(V.xy) * drag * (1.0 / max(V.z, 0.2) - 1.0));
    float painted;
    vec3 alb = tPaint(c, g, look, vec2(ft.x, 0.0), vec2(0.0, ft.y), ft, 0.6, 0.85 + 0.15 * r2, 0.92 + 0.1 * r5, painted);
    float shrink = 1.0 - 0.3 * painted;

    // Half width in pixels. The quad reaches half a filter past it.
    // Widths follow the frame rather than the pixel, so coverage holds at any resolution.
    float fk = sqrt(uSward.x / uPxK / 720.0);
    float mw = mix(1.3, 0.8, res) * (0.8 + 0.4 * r2) * inversesqrt(max(uSward.w, 0.4) * 0.75 + 0.25) * inversesqrt(thick) * mix(0.85, 1.0, lensK);
    float hw = max((0.0024 + 0.0018 * r5) / sub, mw * fk);
    float x = position.x * (hw * (1.0 - 0.4 * t) + 1.0);
    // Far off, blades give way along the edges of painted lines.
    vEdge = vec4(x, hw, t, mix(0.9, 1.0, lensK) * keep * (1.0 - 0.7 * drag * saturate(2.0 - abs(4.0 * painted - 2.0) + 0.5 * painted)));
    transformed = vec3(root + side * x * sub + bend * cur * shrink, h * zz * shrink - 0.003);

    // This blade's own facing. Wrapped diffuse lights the face turned to
    // the sun, and light through the leaf keeps the other from going black.
    vec2 face = vec2(side.y, -side.x);
    vec3 Nb = normalize(vec3(face * 0.7 - dirb * 0.3 + (vec2(tH(r2 * 1.7 + 0.2), r5) - 0.5) * 1.4 + side * position.x * 0.3 * res, 0.7 - 0.25 * r3));
    vec3 L = uSunW;
    float front = saturate((dot(Nb, L) + 0.25) / 1.25);
    float leaf = 1.0 - 0.6 * painted;
    float grad = mix(1.0 - 0.5 * kg * leaf, 1.0 + 0.5 * kg * leaf, t);
    float lit = mix(1.0, 0.5 + 1.05 * front, kk * 0.8 * leaf) * clamp(1.0 - 0.13 * dot(grp.gb, L.xy), 0.55, 1.45);
    float sheen = tSheen(g.lean, V) * 1.05;
    float con = tOpen(root);
    vec3 UP = vec3(0.0, 0.0, 1.0);
    vec3 sun = tLight(alb, UP, V, 1.0, 0.0, sheen, painted, vec3(1.0), vec3(0.0));
    // In shade too, tips catch more sky than bases and each leaf its own share.
    float sky = mix(1.0, mix(0.6, 1.4, t), kg * mix(1.0, 0.5, painted)) * mix(1.0, 0.65 + 0.7 * saturate(Nb.z + (r2 - 0.5) * 0.6), kk * leaf);
    vAmb = tLight(alb, UP, V, 0.0, 1.0, sheen, painted, vec3(0.0), vec3(1.0)) * con * sky * clamp(1.0 + 0.11 * grp.r, 0.6, 1.4) * 1.1;
    vec3 tint = mix(vec3(0.96, 1.0, 1.02), vec3(1.05, 1.01, 0.96), t);
    vSun = sun * grad * lit * mix(vec3(1.0), tint, min(kg, 1.0) * (1.0 - painted)) * mix(1.0, con, 0.5) * mix(mix(1.12, mix(1.2, 1.15, res), lensK), 1.0, painted) * tBallSun(root);
    // A waxy glint where the leaf turns the sun toward the eye.
    vec3 Ng = normalize(vec3(Nb.xy * 1.3 + (vec2(r5, r1) - 0.5) * 0.8, 0.6));
    float sp = saturate(dot(Ng, normalize(V + L))); sp *= sp; sp *= sp; sp *= sp; sp *= sp;
    vSun += vec3(1.0, 1.0, 0.75) * (sp * t * t * 0.006 * res * (1.0 - painted) * clamp(1.0 + 1.5 * sheen, 0.4, 1.6));
    vAt = vec4(root, 1.0 - 0.4 * (1.0 - con), 1.0);
    tJit = root + (vec2(r1, r3) - 0.5) * 0.05;
  }
  mvPosition = viewMatrix * vec4(transformed, 1.0);
  gl_Position = keep > 0.0 ? projectionMatrix * mvPosition : vec4(2.0, 2.0, 2.0, 1.0);
}`;

const FPARS = MARKS.slice(MARKS.indexOf("float gBand"), MARKS.indexOf("float gNear")) + VARS + "uniform vec4 uLines;\nuniform vec3 uLosC, uGainC;\n" + PAINT.slice(PAINT.indexOf("vec3 tOverlay")) ;

const BODY = /* glsl */ `
float bt = saturate(vEdge.z);
// Tapers to a mown tip.
float bw = vEdge.y * (1.0 - 0.4 * bt) * (1.0 - 0.6 * smoothstep(0.55, 1.0, bt));
float ba = gBand(vEdge.x, bw, 2.0) * vEdge.w * smoothstep(0.0, 0.2, bt + 0.06) * (1.0 - smoothstep(0.85, 1.05, bt));
if (ba < 0.01) discard;
diffuseColor.a = ba;
float sVis;
#ifdef T_BLADE
vec3 sL = tSun(sVis, vAt.w);
#else
vec3 sL = tSun(sVis);
#endif
vec3 sLit = max(vSun, 0.0) * sL * sVis + max(vAmb, 0.0) * tIrr(viewMatrix[2].xyz);
// The scrimmage overlay is a picture laid over grass, so it stays crisp.
if (uLines.z > 0.5 && min(abs(vAt.y - uLines.x), abs(vAt.y - uLines.y)) < 1.5) {
  vec2 back = cameraPosition.xy + (vGxW.xy - cameraPosition.xy) * (cameraPosition.z / max(cameraPosition.z - vGxW.z, 0.05));
  sLit = tOverlay(sLit, mix(vGxW.xy, back, 0.85), vec2(0.01), (0.7 + 0.5 * sVis) * vAt.z);
}
reflectedLight.directDiffuse = sLit;
`;

// make(params, o) builds a material on the turf's own light path.
export function createSward(make, uniforms) {
  const share = uniforms.uSward, lens = (uniforms.uCasc = { value: 1 / SPARE }), calm = uniforms.uSwardCalm.value;
  // Two layouts, so the patterns of neighbouring tile sizes never line up.
  const src = [77, 191].map((seed) => geometry([-1, 0, 1, 0, -1, 1, 1, 1], [0, 1, 2, 2, 1, 3], COUNT, seed)), per = src[0].userData.per;
  // Each size keeps its own mesh, so its blades stay put.
  const tiles = [];
  for (let i = 0; i < LEVELS; i++) {
    const g = new THREE.BufferGeometry(), S = S0 * 2 ** i, own = src[i % 2];
    for (const k in own.attributes) g.setAttribute(k, own.attributes[k]);
    g.setIndex(own.index);
    const tile = new THREE.Vector4(0, 0, S, 1), band = new THREE.Vector2();
    const mat = make({ side: THREE.DoubleSide, transparent: true, depthWrite: false, forceSinglePass: true }, {
      tag: "sward", uniforms: { ...uniforms, uTile: { value: tile }, uBand: { value: band } }, vPars: VPARS, vMain: VMAIN, atVertex: "if (transformed.z > -0.5) { vAt.w = tShadeAt(transformed); tLiveAt(vec3(tJit, transformed.z)); }", fPars: FPARS, body: BODY,
      normal: "normal = normalize((viewMatrix * vec4(0.0, 0.0, 1.0, 0.0)).xyz); nonPerturbedNormal = normal;",
    });
    const m = new THREE.Mesh(g, mat);
    // Farthest tile first, and every tile before other blended things.
    m.frustumCulled = false; m.receiveShadow = true; m.renderOrder = -5 - i;
    g.setDrawRange(0, 0);
    tiles.push({ m, tile, band, S });
  }
  const ray = new THREE.Vector3(), eye = new THREE.Vector3();
  const { smoothstep, clamp } = THREE.MathUtils;
  let density = 1, span = REACH;
  // Yards along the ground to where this point of the screen meets it.
  const hit = (cam, x, y) => {
    ray.set(x, y, 0.5).unproject(cam).sub(eye).normalize();
    return ray.z > -0.004 ? 1e4 : (Math.hypot(ray.x, ray.y) * eye.z) / -ray.z;
  };
  return {
    meshes: tiles.map((t) => t.m),
    set(d, r = 1) { density = d; span = REACH * r; for (const t of tiles) t.m.visible = d > 0; if (d <= 0) share.value.z = 0; },
    // Raising the camera fades the blades, so a descent never pops.
    place(cam, fx, fy, on) {
      eye.setFromMatrixPosition(cam.matrixWorld);
      const P = cam.projectionMatrix.elements, k = 2 / P[5], wide = 1 / P[0];
      const tele = 1 - smoothstep(k, 0.35, 0.8);
      const lim = span * (1 - 0.25 * tele);
      const dmax = Math.sqrt(Math.max(0, (lim / k) ** 2 - eye.z ** 2));
      const low = on && density > 0 && eye.z > 0 ? 1 - smoothstep(eye.z, 4.6, 5.8) : 0;
      calm.set(low, low * 0.3 * (1 - smoothstep(k, 0.35, 0.7)));
      const d0 = low > 0 ? Math.min(hit(cam, 0, -1), hit(cam, -1, -1), hit(cam, 1, -1)) : 1e4;
      const tall = low * (1 - smoothstep(d0 / Math.max(dmax, 1e-3), 0.7, 0.95));
      if (tall > 0) {
        // Yards a tile reaches per yard of its width. It follows the lens
        // only as far as a tile can still cover the ground it is given.
        const want = CASC / k, reachK = Math.min(want, 0.95 / (0.6 + 0.4 * Math.sin(Math.atan(wide))));
        lens.value = (1 + (SPARE - 1) * tele) / SPARE;
        const lv = (d) => Math.log2(Math.max(d, 1e-3) / reachK / S0);
        // Finer tiles give way as the nearest grass in view recedes.
        const first = Math.max(lv(d0 * 1.8) - 0.4, lv(dmax) - SPAN, -1);
        const d1 = Math.min(dmax, Math.max(d0, hit(cam, -0.6, 1), hit(cam, 0.6, 1), hit(cam, 0, 1)));
        const ax = Math.max(Math.abs(fx), Math.abs(fy), 0.7);
        for (let i = 0; i < LEVELS; i++) {
          const { m, tile, band, S } = tiles[i], out = S * reachK, prev = out / 2;
          // Tiles past the limit or beyond the top of the frame stay off.
          let w = clamp((i - first) * 2.5, 0, 1) * smoothstep(dmax, prev * 0.72, prev * 0.92);
          if (w > 0) w *= smoothstep(d1, prev * 0.9, prev * 1.1);
          const open = i === 0 ? 1 : 1 - clamp((i - 1 - first) * 2.5, 0, 1);
          const a = d0 + (Math.max(d0, out * 0.35) - d0) * (1 - open), b = Math.max(a, Math.min(out, d1));
          const mid = Math.min((a + b) / 2, a + (S * 0.36) / ax);
          tile.set(eye.x + fx * mid, eye.y + fy * mid, S, out);
          band.set(w, open);
          // No blade in this tile can keep more than this share.
          const most = w * tall;
          m.geometry.setDrawRange(0, w > 0 ? Math.round(COUNT * lens.value * density * Math.min(1, most * 1.25)) * per : 0);
        }
      } else for (const t of tiles) t.m.geometry.setDrawRange(0, 0);
      share.value.set(k, lim, tall, Math.max(density, 0.01));
    },
  };
}
