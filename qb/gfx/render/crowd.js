// The crowd: one card per seat, textured from an atlas of thirty
// spectators (and one empty seat) baked from three angles, each with its
// stadium seat behind it, and a few more without seats for standing room.
// The atlas holds coverage, shading, normals and masks for top, its
// trim, trousers, hair or hat, skin and seat. Cards are lit by
// the same sun, sky and stadium shade as everything else; far away their
// colors and shading settle toward the local average so they do not sparkle.
import { THREE, CENTER_X, MID_Y, dice, lin, mix3 } from "./shared.js";
import { progressed } from "./progress.js";
import { LIGHT_GLSL } from "./lighting.js";

const SKINS = ["#e3b394", "#d4a080", "#c58f6c", "#b98362", "#a8765a", "#94644a", "#7a503a", "#5e3c2b"];
const NEUTRAL = ["#34363b", "#4d5057", "#8e8c88", "#a09c95", "#2c2d31", "#3a3c42", "#5f6268", "#77797d", "#33405a", "#5d6c82", "#9a8b74", "#4b5446", "#6a4a3c"];
const PANTS = ["#36445e", "#46597a", "#2c2d31", "#7d7462", "#4c4d51", "#303848", "#5a6a82"];
const HAIR = ["#1c1613", "#1c1613", "#2b1f17", "#3a2a1f", "#4a3526", "#6b5036", "#8c7250", "#77736e"];

const url = (name) => new URL(`./assets/crowd/${name}`, import.meta.url).href;
const texture = (name) => new THREE.TextureLoader().loadAsync(url(name)).catch(() => {
  throw new Error(`could not load crowd ${name}`);
}).then((t) => {
  progressed();
  t.flipY = false;
  t.colorSpace = THREE.NoColorSpace;
  t.anisotropy = 2;
  return t;
});

export async function loadCrowdAssets() {
  const [atlas, normals, meta] = await Promise.all([
    texture("atlas.webp"),
    texture("normals.webp"),
    fetch(url("atlas.json")).then((r) => { if (!r.ok) throw new Error(`could not load crowd atlas: ${r.status}`); return r.json(); }),
  ]);
  const n = meta.cells.length, tab = new Float32Array(n * 12), views = meta.yaws.length;
  const cheering = (f) => (f >= meta.cheer[0] && f < meta.cheer[1]) || f >= meta.freeCheer[0];
  meta.cells.forEach((c, i) => {
    const f = Math.floor(i / views);
    tab.set(c.slice(0, 4), i * 4); tab.set(c.slice(4), (n + i) * 4);
    tab.set([meta.kinds[f] & 1, cheering(f) ? 1 : 0, 0, 0], (2 * n + i) * 4);
  });
  const cells = new THREE.DataTexture(tab, n, 3, THREE.RGBAFormat, THREE.FloatType);
  cells.needsUpdate = true;
  return { atlas, normals, cells, meta };
}

// Smooth repeatable noise in [0, 1].
function hash(x, y, z) {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 2147483647);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function noise(x, y, z, size, seed) {
  x /= size; y /= size; z /= size * 0.6;
  const X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z);
  const e = (t) => t * t * (3 - 2 * t), u = e(x - X), v = e(y - Y), w = e(z - Z);
  const h = (a, b, c) => hash(X + a + seed * 101, Y + b, Z + c);
  const l = (a, b, t) => a + (b - a) * t;
  return l(l(l(h(0, 0, 0), h(1, 0, 0), u), l(h(0, 1, 0), h(1, 1, 0), u), v), l(l(h(0, 0, 1), h(1, 0, 1), u), l(h(0, 1, 1), h(1, 1, 1), u), v), w);
}
const luma = (c) => c[0] * 0.2126 + c[1] * 0.7152 + c[2] * 0.0722;
const scale3 = (c, k) => [c[0] * k, c[1] * k, c[2] * k];
// Cloth in daylight: a little less saturated, and never glaring white.
function cloth(c) {
  const g = luma(c), peak = Math.max(...c), sat = peak > 0 ? (peak - Math.min(...c)) / peak : 0;
  const m = mix3(c, [g, g, g], 0.1 + 0.25 * sat), l = luma(m);
  const want = 0.025 + (l < 0.13 ? l : 0.13 + (l - 0.13) * 0.28) * 0.8;
  const out = scale3(m, want / Math.max(l, 1e-3)), top = Math.max(...out);
  return top > 0.5 ? scale3(out, 0.5 / top) : out;
}

export function createCrowd({ light, seats, theme, density = 0.93, data }) {
  if (data) return build(light, seats, theme, density, data);
  // Not wired to a preloaded `data`: fill in once it arrives.
  const mesh = new THREE.Group();
  let inner = null;
  loadCrowdAssets().then((d) => { inner = build(light, seats, theme, density, d); mesh.add(inner.mesh); }, (e) => console.error(e));
  return { mesh, get count() { return inner ? inner.count : 0; }, update(now, cheer) { if (inner) inner.update(now, cheer); } };
}

function build(light, seats, theme, density, data) {
  const rnd = dice(99), pick = (a) => a[Math.floor(rnd() * a.length)];
  const home = cloth(lin(theme.home.primary)), home2 = mix3(cloth(lin(theme.home.secondary)), [0.08, 0.08, 0.08], 0.3);
  const tame = (c) => scale3(c, Math.min(1, 0.14 / luma(c)));
  const away = tame(cloth(lin(theme.away.primary))), away2 = tame(cloth(lin(theme.away.secondary)));
  const neutral = NEUTRAL.map((c) => cloth(lin(c))), skins = SKINS.map((c) => lin(c, 0.85)), pants = PANTS.map((c) => cloth(lin(c))), hair = HAIR.map((c) => lin(c));
  const mean = (a) => [0, 1, 2].map((k) => a.reduce((s, c) => s + c[k], 0) / a.length);
  const neutralAvg = mean(neutral), caps = [0, 1, 4, 5, 6, 8].map((i) => scale3(neutral[i], 0.8));
  const seatC = scale3(mix3(home, [0.1, 0.1, 0.11], 0.6), 0.8);

  const meta = data.meta, EMPTY = meta.empty;
  const range = ([a, b]) => Array.from({ length: b - a }, (_, i) => a + i);
  const SIT = range(meta.sit), STAND = range(meta.stand), CHEER = range(meta.cheer), FREE = range(meta.free), FREE_CHEER = range(meta.freeCheer);
  // When a spectator changes pose, keep to a look-alike.
  const like = (f, from) => {
    const same = from.filter((g) => meta.kinds[g] === meta.kinds[f]);
    const near = same.length ? same : from.filter((g) => (meta.kinds[g] & 2) === (meta.kinds[f] & 2));
    return pick(near.length ? near : from);
  };

  // A group that stands on one flat floor, where the rest of the stadium
  // is raked, is standing room.
  const groups = new Map();
  const keyOf = (s) => `${s.upper ? 1 : 0}:${s.section}`;
  for (const s of seats) {
    const k = keyOf(s), g = groups.get(k);
    if (!g) groups.set(k, { lo: s.z, hi: s.z, n: 1 });
    else { g.lo = Math.min(g.lo, s.z); g.hi = Math.max(g.hi, s.z); g.n++; }
  }
  let raked = 0;
  for (const g of groups.values()) if (g.hi - g.lo > 0.2) raked += g.n;
  const standing = (s) => { const g = groups.get(keyOf(s)); return raked > seats.length / 2 && g.n >= 4 && g.hi - g.lo < 0.05; };

  // The visiting fans sit together in one lower-bowl section off the
  // visitors' sideline, whichever section that happens to be.
  let visit = null, spot = null, best = Infinity, fans = 0;
  for (const s of seats) {
    if (s.upper || standing(s)) continue;
    const d = (s.x - CENTER_X - 45) ** 2 + (s.y - MID_Y - 62) ** 2 + s.z * s.z * 0.5;
    if (d < best) { best = d; visit = s.section; spot = s; }
  }
  for (const s of seats) if (spot && s.section === visit && !s.upper) fans++;
  const awayAt = (s) => spot && !s.upper && s.section === visit && (fans < seats.length * 0.06 || Math.hypot(s.x - spot.x, s.y - spot.y, s.z - spot.z) < 12);

  // Far more seats than usual: thin them out evenly to hold the budget.
  const step = Math.max(1, seats.length / 100000);
  const list = step > 1 ? seats.filter((_, i) => Math.floor(i / step) !== Math.floor((i - 1) / step)) : seats;
  const n = list.length;
  const A = new Float32Array(n * 4), B = new Float32Array(n * 4);
  const col = () => new Uint8Array(n * 4);
  const S = col(), P = col(), K = col(), R = col(), G = col(), Ht = col();
  const put = (arr, i, c, w = 1) => { for (let k = 0; k < 3; k++) arr[i * 4 + k] = Math.min(255, Math.round(Math.sqrt(Math.max(0, c[k])) * 255)); arr[i * 4 + 3] = Math.round(w * 255); };

  const trims = [scale3(cloth(lin("#d8d4cc")), 0.8), cloth(lin("#26272b"))];
  let count = 0, i = -1;
  list.forEach((s) => {
    const terrace = standing(s);
    const fill = Math.min(1, density + (noise(s.x, s.y, s.z, 6, 3) - 0.5) * 0.3 * Math.min(1, (1 - density) * 8));
    const here = rnd() < fill;
    if (terrace && !here) return;
    i++;
    const away_ = awayAt(s);
    const main = away_ ? away : home, second = away_ ? away2 : home2;
    const big = noise(s.x, s.y, s.z, 14, 1), small = noise(s.x, s.y, s.z, 3.5, 2);
    const share = Math.min(away_ ? 0.5 : 0.75, Math.max(0.2, (away_ ? 0.3 : 0.4) + (big - 0.5) * 0.7 + (small - 0.5) * 0.35));
    // Friends in the same colors: a few seats share one neutral.
    const family = neutral[Math.floor(hash(Math.floor(s.x / 2.2), Math.floor(s.y / 2.2), Math.floor(s.z / 1.1)) * neutral.length)];
    const r = rnd();
    const other = rnd() < 0.5 ? family : pick(neutral);
    const shirt = scale3(r < share ? main : r < share + 0.05 ? second : other, 0.75 + rnd() * 0.4);
    const avg = mix3(mix3(neutralAvg, second, 0.1), scale3(main, 0.95), share);

    const lead = noise(s.x, s.y, s.z, 8, 4);
    const up = !s.upper && s.row < 8 ? 0.4 : 0.18;
    const fig = !here ? EMPTY : terrace ? pick(FREE) : rnd() < up * (0.4 + lead * 1.2) ? pick(STAND) : pick(SIT);
    // Not everyone throws both arms up.
    const calmNow = rnd() < 0.4;
    const cheer = !here ? EMPTY : terrace ? (calmNow ? fig : like(fig, FREE_CHEER)) : calmNow ? (fig >= STAND[0] ? fig : like(fig, STAND)) : like(fig, CHEER);
    if (here) count++;
    // People never sit dead center.
    const off = here ? (rnd() - 0.5) * 0.08 : 0, fwd = here ? (rnd() - 0.5) * 0.08 : 0, cx = Math.cos(s.yaw), sy = Math.sin(s.yaw);
    A.set([s.x + cx * fwd - sy * off, s.y + sy * fwd + cx * off, s.z, s.yaw + (here ? (rnd() - 0.5) * 0.36 : 0)], i * 4);
    // Trim on the top travels in the spare channels.
    const tr = rnd(), trim = tr < 0.3 ? trims[0] : tr < 0.55 ? trims[1] : tr < 0.8 ? (r < share ? second : main) : scale3(shirt, 0.7);
    const tw = trim.map((c) => Math.sqrt(Math.max(0, c)));
    B.set([fig, cheer, rnd(), here ? 0.94 + rnd() * 0.1 : 1], i * 4);
    const hat = rnd() < 0.3 ? main : rnd() < 0.1 ? second : pick(caps), head = pick(hair);
    put(S, i, shirt, s.sky ?? 1);
    put(P, i, pick(pants), tw[0]);
    put(K, i, pick(skins), tw[1]);
    put(R, i, head, tw[2]);
    put(G, i, avg, terrace ? 1 : 0);
    put(Ht, i, hat);
  });

  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0], 3));
  geo.setIndex([0, 1, 2, 0, 2, 3]);
  geo.setAttribute("iA", new THREE.InstancedBufferAttribute(A, 4));
  geo.setAttribute("iB", new THREE.InstancedBufferAttribute(B, 4));
  for (const [k, a] of [["iS", S], ["iP", P], ["iK", K], ["iR", R], ["iG", G], ["iH", Ht]]) geo.setAttribute(k, new THREE.InstancedBufferAttribute(a, 4, true));
  geo.instanceCount = i + 1;

  const [W, H] = meta.size;
  const last = meta.yaws.length - 1;
  const uniforms = { ...light.U, tAtlas: { value: data.atlas }, tNor: { value: data.normals }, tCells: { value: data.cells }, uTime: { value: 0 }, uCheer: { value: 0 }, uSeat: { value: new THREE.Vector3(...seatC) } };
  const VARY = "varying vec2 vC; varying vec4 vS, vP, vF; varying vec3 vK, vR, vL, vW, vT;";
  const material = new THREE.ShaderMaterial({
    uniforms,
    alphaToCoverage: true,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      attribute vec4 iA, iB, iS, iP, iK, iR, iG, iH;
      uniform float uTime, uCheer; uniform highp sampler2D tCells;
      ${light.glsl || LIGHT_GLSL}
      ${VARY}
      void main(){
        vec3 d3 = cameraPosition - iA.xyz;
        vec3 toCam = normalize(vec3(d3.xy, 0.0) + vec3(1e-4, 0.0, 0.0));
        vec3 right = vec3(-toCam.y, toCam.x, 0.0);
        float seed = iB.z;
        bool empty = abs(iB.x - ${EMPTY.toFixed(1)}) < 0.5;
        bool up = !empty && uCheer > seed * 0.9 + 0.08;
        int fig = int((up ? iB.y : iB.x) + 0.5);
        float rel = atan(toCam.y, toCam.x) - iA.w;
        rel = atan(sin(rel), cos(rel));
        // Seen from one side only in the atlas; the other side mirrors it.
        float turn = abs(rel) / ${meta.yaws[1].toFixed(3)};
        float flip = rel > 0.27 || (rel > -0.27 && seed > 0.5 && !empty) ? -1.0 : 1.0;
        int cell = fig * ${last + 1} + int(clamp(floor(turn + 0.5 + (seed - 0.5) * 0.3), 0.0, ${last.toFixed(1)}));
        vec4 uv = texelFetch(tCells, ivec2(cell, 0), 0), rc = texelFetch(tCells, ivec2(cell, 1), 0), kd = texelFetch(tCells, ivec2(cell, 2), 0);
        float sc = iB.w, hz = rc.y + position.y * rc.w;
        vec3 mid = iA.xyz + vec3(0.0, 0.0, 1.0);
        // Pixels per yard on a 720-line picture.
        float depth = max(-(viewMatrix * vec4(mid, 1.0)).z, 0.1);
        float far = smoothstep(0.0, 1.0, 1.0 - clamp((projectionMatrix[1][1] * 360.0 / depth - 8.0) / 26.0, 0.0, 1.0));
        float lift = empty ? 0.0 : smoothstep(0.4, 1.4, hz);
        float bob = abs(sin(uTime * (5.0 + seed * 3.0) + seed * 50.0)) * 0.13 * lift * kd.y;
        float sway = sin(uTime * (0.6 + seed * 0.8) + seed * 30.0) * 0.025 * lift * (1.0 - far);
        // Lean back a little for a camera high above.
        float lean = clamp((d3.z / max(length(d3.xy), 1.0) - 0.14) * 0.5, 0.0, 0.4);
        vec3 p = iA.xyz + right * ((rc.x + position.x * rc.z) * sc * flip + sway) + vec3(0.0, 0.0, hz * sc + bob) - toCam * (hz - 0.8) * lean;
        vC = vec2(uv.x + position.x * uv.z, uv.y + (1.0 - position.y) * uv.w);
        float shade = gxBaked(mid + vec3(0.0, 0.0, 0.3), vec3(0.0));
        vL = vec3(dot(uSunDir, right) * flip, uSunDir.z, dot(uSunDir, toCam));
        vec3 avg = iG.rgb * iG.rgb;
        float calm = far * 0.42;
        vS = vec4(mix(iS.rgb * iS.rgb, avg, calm), far);
        vP = vec4(mix(iP.rgb * iP.rgb, vec3(0.06, 0.065, 0.08), calm), iS.a);
        vK = mix(iK.rgb * iK.rgb, mix(vec3(0.34, 0.2, 0.13), avg, 0.35), calm);
        vec3 r = mix(iR.rgb, iH.rgb, kd.x);
        vR = mix(r * r, avg * 0.7, calm);
        vec3 t3 = vec3(iP.a, iK.a, iR.a); vT = mix(t3 * t3, avg, clamp(calm * 1.3, 0.0, 1.0));
        vF = vec4(shade, hz, far, iG.a);
        vW = p;
        gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D tAtlas, tNor; uniform vec3 uSkyAvg, uSeat;
      ${light.glsl || LIGHT_GLSL}
      ${VARY}
      void main(){
        float far = vF.z;
        vec2 dx = dFdx(vC * vec2(${W}.0, ${H}.0)), dy = dFdy(vC * vec2(${W}.0, ${H}.0));
        float lod = max(0.0, 0.5 * log2(max(dot(dx, dx), dot(dy, dy)) + 1e-6));
        // Past the padding, neighbors in the atlas would bleed in.
        lod = min(lod, 4.0);
        vec2 u = vec2(vC.x, vC.y * 0.5);
        float ml = min(lod + far * 0.6, 3.5);
        vec3 a = textureLod(tAtlas, u, ml).rgb;
        // Coverage thins in the smaller mip levels; lift it back, and let
        // the edge widen with distance.
        float cov = a.b * (1.0 + max(lod - 0.5, 0.0) * 0.28);
        float edge = mix(max(fwidth(cov), 0.08), 0.7, far);
        float alpha = clamp((cov - 0.45) / edge + 0.5, 0.0, 1.0);
        if (alpha < 0.04) discard;
        vec3 m = textureLod(tAtlas, u + vec2(0.0, 0.5), ml).rgb;
        vec3 nm = textureLod(tNor, vC, min(max(ml - 1.0, 0.0), 2.5)).rgb;
        float top = a.g, trim = smoothstep(0.08, 0.92, nm.b);
        float sum = top + m.r + m.g + m.b + trim, k = 1.0 / max(sum, 1.0);
        vec3 alb = (vS.rgb * top + vP.rgb * m.r + vR * m.g + uSeat * m.b + vT * trim) * k + vK * max(0.0, 1.0 - sum);
        vec2 nxy = (nm.rg * 2.0 - 1.0) * (1.0 - far * 0.6);
        vec3 n = vec3(nxy, sqrt(max(0.02, 1.0 - dot(nxy, nxy))));
        n = normalize(n);
        // The same falloff down every row.
        float low = mix(0.35 + 0.25 * vF.w, 1.0, smoothstep(0.1, 1.35, vF.y));
        float ao = mix(a.r / 0.85, 0.72, far * 0.7);
        ao = min(ao, 1.15) * low;
        float nl = clamp(dot(n, vL) * 0.8 + 0.2, 0.0, 1.0);
        float back = pow(1.0 - n.z, 2.0) * clamp(-vL.z, 0.0, 1.0) * (1.0 - far);
        vec3 direct = uSunCol * vF.x * (nl * mix(0.5, 1.0, low) + back * 0.2) * 0.3183;
        vec3 amb = uSkyAvg * vP.a * (0.85 + 0.35 * n.y) * 1.15;
        vec3 c = alb * ao * (direct + amb);
        gl_FragColor = vec4(gxAir(c, vW), alpha);
      }`,
  });
  material.userData.gxTag = "crowd";
  const mesh = new THREE.Mesh(geo, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 4;
  return { mesh, count, dispose() { mesh.removeFromParent(); geo.dispose(); material.dispose(); }, update(now, cheer) { uniforms.uTime.value = now; uniforms.uCheer.value = cheer; } };
}
