// Floodlight fixtures and the light they throw into the eye and the air.
// Fixtures come from a stadium's own list (parts.stadium.lamps) or are
// read off the stadium's geometry by their finish.
import { THREE, CENTER_X, MID_Y, dice } from "../render/shared.js";

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const norm = (a) => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

// Where a fixture throws its light: toward the near half of the field.
const aimOf = (p) => norm([CENTER_X - p[0], (MID_Y - p[1]) * 0.6, -p[2]]);
// Across and up the face of a fixture looking along n.
function frameOf(n) {
  const u = Math.abs(n[2]) > 0.97 ? [1, 0, 0] : norm(cross([0, 0, 1], n));
  return { u, v: norm(cross(n, u)) };
}

// The four corners of a quad in order around its edge, however stored.
function around(q, n) {
  const d = [1, 2, 3].map((k) => len(sub(q[k], q[0])));
  const far = 1 + d.indexOf(Math.max(...d));
  let [a, b] = [1, 2, 3].filter((k) => k !== far);
  // Counterclockwise seen from the front.
  if (n && dot(cross(sub(q[a], q[0]), sub(q[b], q[0])), n) < 0) [a, b] = [b, a];
  return [q[0], q[a], q[far], q[b]];
}
const cells = (w, size) => Math.max(1, Math.min(24, Math.round(w / size)));

// Lamp quads in a shell: four corners each with a glow of 1.2 or more.
function lampQuads(geo) {
  const P = geo.attributes.position.array, F = geo.attributes.aFin.array, N = geo.attributes.normal && geo.attributes.normal.array;
  const out = [];
  for (let i = 0; i + 3 < P.length / 3; i++) {
    const glow = F[i * 4 + 3];
    if (glow < 1.2) continue;
    let q = [0, 1, 2, 3].map((k) => [P[(i + k) * 3], P[(i + k) * 3 + 1], P[(i + k) * 3 + 2]]);
    const c = q.reduce((s, p) => add(s, p, 0.25), [0, 0, 0]);
    let n = N ? [N[i * 3], N[i * 3 + 1], N[i * 3 + 2]] : [0, 0, 0];
    if (len(n) < 0.5) n = aimOf(c);
    q = around(q, n);
    if (len(sub(q[2], q[0])) > 0.05) out.push({ q, c, n, glow });
    i += 3;
  }
  return out;
}

// Gathers lamp quads into fixtures. `faces` are the lit panels to draw.
export function findFixtures(geo) {
  const quads = lampQuads(geo), groups = [];
  for (const l of quads) {
    const main = l.glow >= 1.5, reach = main ? 2.6 : 4.5;
    let g = groups.find((g) => g.main === main && g.n < (main ? 48 : 6) && len(sub(g.last, l.c)) < reach && dot(g.face, l.n) > 0.7);
    if (!g && main) g = groups.find((g) => g.main && g.n < 48 && g.quads.some((o) => len(sub(o.c, l.c)) < reach));
    if (!g) groups.push((g = { main, face: l.n, quads: [], n: 0, last: l.c }));
    g.quads.push(l); g.n++; g.last = l.c;
  }
  return groups.map((g) => {
    const at = g.quads.reduce((s, l) => add(s, l.c, 1 / g.n), [0, 0, 0]);
    const pts = g.quads.flatMap((l) => l.q);
    // The long way through the fixture.
    let far = pts[0], w = 0;
    for (const p of pts) { const d = len(sub(p, at)); if (d > w) { w = d; far = p; } }
    const aim = aimOf(at);
    // A panel lying flat under a roof still throws its light at the field.
    const face = g.face[2] < -0.8 ? norm(add(aim, [0, 0, -0.3])) : norm(add(g.face, aim, 0.8));
    const e = sub(far, at), row = g.main ? frameOf(face).u : norm([e[0], e[1], e[2] * 0.5]);
    return { at, aim: face, row, w: w * 2, h: 2, power: g.main ? 1 : 0.45, scanned: true, quads: g.quads.map((l) => ({ q: l.q, n: l.n, cols: cells(len(sub(l.q[1], l.q[0])), 0.5), rows: cells(len(sub(l.q[3], l.q[0])), 0.5) })) };
  });
}

// The same fixtures in the older shape.
export const findLamps = (geo) => findFixtures(geo).map(({ at: [x, y, z], power }) => ({ x, y, z, r: power >= 0.75 ? 16 : 4.5, k: power >= 0.75 ? 1 : 0.5 }));

// Lamps a stadium lists itself (parts.stadium.lamps).
export function listedLamps(list) {
  return list.map((l) => {
    const w = l.w ?? 7, h = l.h ?? Math.max(1, w * 0.4), aim = l.aim ? norm(l.aim) : aimOf(l.at), draw = l.draw || "glare";
    const f = { at: l.at, aim, w, h, power: l.power ?? 1, quads: [], housing: draw === "fixture" };
    if (draw !== "glare") {
      const { u, v } = frameOf(aim), P = (a, b) => add(add(l.at, u, (a * w) / 2), v, (b * h) / 2);
      f.quads.push({ q: [P(-1, -1), P(1, -1), P(1, 1), P(-1, 1)], n: aim, cols: l.cols ?? Math.max(1, Math.round(w / 1.1)), rows: l.rows ?? Math.max(1, Math.round(h / 1.1)) });
    }
    return f;
  });
}

export const fixturesOf = (src) => (Array.isArray(src) ? (src[0] && src[0].quads ? src : listedLamps(src)) : findFixtures(src));

function geometry(attrs, idx) {
  const g = new THREE.BufferGeometry();
  for (const [k, [a, n]] of Object.entries(attrs)) g.setAttribute(k, new THREE.Float32BufferAttribute(a, n));
  g.setIndex(idx);
  g.userData.freeAfterUpload = true;
  return g;
}

const tint = (c, k) => ({ value: new THREE.Vector3(...c).multiplyScalar(k) });

// The lit faces: each panel a grid of round lamps in a dark housing.
export function createFaces(src, L) {
  const list = fixturesOf(src), rnd = dice(41);
  const pos = [], cell = [], info = [], idx = [];
  const quad = (q, n, off, cols, rows, k, seed) => {
    const i0 = pos.length / 3;
    [[0, 0], [1, 0], [1, 1], [0, 1]].forEach(([a, b], j) => {
      pos.push(...add(q[j], n, off));
      cell.push(a * cols, b * rows, a, b);
      info.push(k, seed, cols, rows);
    });
    idx.push(i0, i0 + 1, i0 + 2, i0, i0 + 2, i0 + 3);
  };
  for (const f of list) {
    for (const { q, n, cols, rows } of f.quads) quad(q, n, 0.04, cols, rows, f.power, rnd() * 50);
    if (f.housing) {
      const { u, v } = frameOf(f.aim), W = f.w / 2 + 0.25, H = f.h / 2 + 0.25, D = 0.8;
      const P = (a, b, c) => add(add(add(f.at, u, a * W), v, b * H), f.aim, c);
      const sides = [[[-1, -1, 0], [1, -1, 0], [1, 1, 0], [-1, 1, 0]], [[-1, -1, -D], [1, -1, -D], [1, 1, -D], [-1, 1, -D]], [[-1, 1, 0], [1, 1, 0], [1, 1, -D], [-1, 1, -D]], [[-1, -1, 0], [1, -1, 0], [1, -1, -D], [-1, -1, -D]], [[-1, -1, 0], [-1, 1, 0], [-1, 1, -D], [-1, -1, -D]], [[1, -1, 0], [1, 1, 0], [1, 1, -D], [1, -1, -D]]];
      for (const s of sides) quad(s.map((p) => P(...p)), f.aim, 0, 1, 1, 0, 0);
    }
  }
  if (!idx.length) return null;
  const F = L.flare || {};
  const level = (L.night ? 14 : 7) * (F.core ?? 1);
  const m = new THREE.ShaderMaterial({
    side: list[0].scanned ? THREE.FrontSide : THREE.DoubleSide,
    uniforms: {
      uLamp: tint(L.sunColor, level),
      uHouse: { value: new THREE.Vector4(...(L.night ? [0.012, 0.013, 0.016] : [0.05, 0.052, 0.058]), Math.min(0.5, L.haze * 60)) },
    },
    vertexShader: `attribute vec4 aCell, aInfo; varying vec4 vCell; varying vec4 vInfo; varying float vFar;
      void main(){
        vCell = aCell; vInfo = aInfo;
        vec4 mv = viewMatrix * vec4(position, 1.0); vFar = -mv.z;
        gl_Position = projectionMatrix * mv;
        // Depth drawn a little nearer, so the panel beneath never shows through.
        vec4 nearer = projectionMatrix * vec4(mv.xyz * 0.997, 1.0);
        gl_Position.z = nearer.z / nearer.w * gl_Position.w;
      }`,
    fragmentShader: `uniform vec3 uLamp; uniform vec4 uHouse;
      varying vec4 vCell; varying vec4 vInfo; varying float vFar;
      void main(){
        vec3 housing = uHouse.rgb;
        if (vInfo.x <= 0.0) { gl_FragColor = vec4(housing, 1.0); return; }
        vec2 id = floor(vCell.xy), o = fract(vCell.xy) - 0.5;
        float r = length(o), px = max(fwidth(vCell.x), fwidth(vCell.y));
        float vary = 0.82 + 0.3 * fract(sin(dot(id + vInfo.y, vec2(12.9898, 78.233))) * 43758.5453);
        // A hot core in a reflector, inside a dark bezel.
        float lamp = (1.0 - smoothstep(0.38 - px, 0.47 + px, r)) * (0.55 + 1.4 * exp(-r * r * 16.0));
        lamp = mix(lamp * vary, 0.5, smoothstep(0.3, 0.8, px));
        float k = mix(0.8, 1.0, vInfo.x) * (1.0 - uHouse.w * smoothstep(60.0, 220.0, vFar));
        gl_FragColor = vec4(housing + uLamp * (lamp * k), 1.0);
      }`,
  });
  const mesh = new THREE.Mesh(geometry({ position: [pos, 3], aCell: [cell, 4], aInfo: [info, 4] }, idx), m);
  mesh.name = "lamp faces";
  mesh.frustumCulled = false;
  return mesh;
}

// Glare around each fixture: a glow drawn out along the row of lamps, a
// wide halo in the air, and faint spikes as a broadcast lens draws them.
// `st` is the stadium, when there is one.
export function createGlow(src, L, st = {}) {
  const list = fixturesOf(src), F = { core: 1, halo: 1, streak: 1, ...L.flare }, rnd = dice(7);
  const pos = [], at = [], aim = [], row = [], idx = [];
  list.forEach((f, i) => {
    const main = f.power >= 0.75, r = (main ? Math.max(10, Math.min(20, f.w * 1.8)) : Math.max(6, Math.min(12, f.w * 1.1))) * (0.8 + 0.3 * F.halo);
    const p = add(f.at, f.aim, 1.2), seed = rnd();
    // The row of lamps, so the glow hugs its length.
    const u = f.row || frameOf(f.aim).u, half = Math.min(f.w * (main ? 0.38 : 0.5), r * 0.6);
    for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { pos.push(...p); at.push(x, y, r, main ? f.power : f.power * 0.7); aim.push(...f.aim, main ? seed + 1 : seed); row.push(u[0] * half, u[1] * half, u[2] * half); }
    for (const k of [0, 1, 2, 0, 2, 3]) idx.push(i * 4 + k);
  });
  const m = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { uK: tint(L.sunColor, L.glow * 0.6), uF: { value: new THREE.Vector3(F.core, F.halo, F.streak) } },
    vertexShader: `attribute vec4 aAt, aAim; attribute vec3 aRow; varying vec4 vAt; varying vec3 vRow;
      void main(){
        vec3 toEye = cameraPosition - position;
        float dist = length(toEye);
        // Brightest looking into the beam.
        float into = dot(toEye / max(dist, 1e-3), aAim.xyz);
        float beam = 0.2 + 0.8 * smoothstep(-0.1, 0.8, into);
        vec4 mv = viewMatrix * vec4(position, 1.0);
        // Pulled toward the eye, so the roof and housing don't slice it.
        float pull = min(12.0, aAt.z) / max(dist, 30.0);
        mv.xyz *= 1.0 - pull;
        mv.xy += aAt.xy * aAt.z * (1.0 - pull);
        vRow = vec3((mat3(viewMatrix) * aRow).xy / aAt.z, step(1.0, aAim.w));
        vAt = vec4(aAt.xy, aAt.w * beam * smoothstep(20.0, 55.0, dist), fract(aAim.w));
        gl_Position = vAt.z > 0.002 ? projectionMatrix * mv : vec4(2.0, 2.0, 2.0, 1.0);
      }`,
    fragmentShader: `uniform vec3 uK, uF; varying vec4 vAt; varying vec3 vRow;
      void main(){
        vec2 o = vAt.xy;
        float e = length(o), edge = 1.0 - smoothstep(0.5, 1.0, e);
        float t = clamp(dot(o, vRow.xy) / max(dot(vRow.xy, vRow.xy), 1e-4), -1.0, 1.0);
        float d = length(o - vRow.xy * t * (1.0 - 0.25 * t * t));
        float core = 0.004 / (d * d + 0.004) * uF.x;
        float halo = (exp(-d * 5.0) * 0.4 + exp(-d * 2.5) * 0.08) * uF.y;
        vec3 c = uK * ((core * 0.7 + halo) * edge);
        if (vRow.z > 0.5 && uF.z > 0.0) {
          float a = atan(o.y, o.x + 1e-5) + 0.3 + vAt.w * 0.4;
          float spikes = pow(abs(cos(a * 3.0)), 24.0);
          c += uK * spikes * exp(-e * 11.0) * edge * (0.25 * uF.z);
          float streak = exp(-abs(o.y) * 45.0) * max(1.0 - abs(o.x), 0.0);
          c += uK * vec3(0.65, 0.8, 1.0) * streak * streak * (0.3 * uF.z);
        }
        gl_FragColor = vec4(c * vAt.z, 1.0);
      }`,
  });
  const mesh = new THREE.Mesh(geometry({ position: [pos, 3], aAt: [at, 4], aAim: [aim, 4], aRow: [row, 3] }, idx), m);
  mesh.name = "lamp glow";
  mesh.frustumCulled = false;
  mesh.renderOrder = 10;
  return mesh;
}

// Whether a fixture hangs over one of the main screens, where its shaft
// would lie across the picture.
const overScreen = (f, screens) => screens.some((s) => s && s.at && Math.abs(f.at[1] - s.at[1]) < 25 && Math.abs(f.at[0] - s.at[0]) < (s.w || 40) * 0.5 + 8);

// Fixtures side by side throw one shaft between them.
function gather(list, reach = 14) {
  const out = [];
  for (const f of list) {
    const g = out.find((g) => len(sub(g.first, f.at)) < reach);
    if (!g) { out.push({ first: f.at, at: f.at, w: f.w, power: f.power, n: 1 }); continue; }
    g.n++;
    g.at = add(g.at, sub(f.at, g.at), 1 / g.n);
    g.w = Math.max(g.w, len(sub(g.first, f.at)) + f.w);
  }
  return out;
}

// Shafts of light in damp air, from the strongest fixtures down to the field.
// `screens` are the stadium's main screens, which they keep clear of.
export function createBeams(src, L, noise, screens = [], st = {}) {
  const k = (L.flare && L.flare.beam) || 0;
  if (k <= 0) return null;
  const all = fixturesOf(src).filter((f) => !overScreen(f, screens || []));
  let list = gather(all.filter((f) => f.power >= 0.75));
  const minor = all.filter((f) => f.power < 0.75);
  const every = Math.max(1, Math.ceil(minor.length / 8));
  list = [...list.slice(0, 8), ...minor.filter((_, i) => i % every === Math.floor(every / 2))];
  if (!list.length) return null;
  const pos = [], end = [], at = [], idx = [], rnd = dice(19);
  list.forEach((f, i) => {
    // Each shaft lands on its own patch of the field.
    const tx = CENTER_X + (f.at[0] - CENTER_X) * 0.1 + (rnd() - 0.5) * 30, ty = MID_Y + (f.at[1] - MID_Y) * 0.4 + (rnd() - 0.5) * 20;
    const to = [tx, ty, 0], w0 = Math.max(1.5, Math.min(6, f.w * 0.45)), seed = rnd();
    for (const [u, v] of [[-1, 0], [1, 0], [1, 0.8], [-1, 0.8]]) { pos.push(...f.at); end.push(...to, w0); at.push(u, v, f.power >= 0.75 ? 1 : 0.6, seed); }
    for (const j of [0, 1, 2, 0, 2, 3]) idx.push(i * 4 + j);
  });
  const m = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, forceSinglePass: true,
    uniforms: { tN: { value: noise }, uT: { value: 0 }, uK: tint(L.sunColor, 0.3 * k) },
    vertexShader: `attribute vec4 aEnd, aB; varying vec4 vB; varying float vK;
      void main(){
        vec3 ax = aEnd.xyz - position, p = position + ax * aB.y;
        vec3 eye = normalize(cameraPosition - p), A = normalize(ax);
        vec3 side = cross(A, eye); float sl = length(side);
        side = sl > 1e-3 ? side / sl : vec3(1.0, 0.0, 0.0);
        float w = mix(aEnd.w, aEnd.w * 2.6 + 6.0, aB.y);
        p += side * aB.x * w;
        // Seen end on a flat shaft gives itself away, so it fades.
        vec3 mid = normalize(cameraPosition - (position + ax * 0.4));
        float open = smoothstep(0.1, 0.5, length(cross(A, mid)));
        vK = aB.z * open * smoothstep(15.0, 50.0, length(cameraPosition - p));
        vB = vec4(aB.x, aB.y, aB.w, 0.0);
        gl_Position = open > 0.0 ? projectionMatrix * viewMatrix * vec4(p, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
      }`,
    fragmentShader: `uniform sampler2D tN; uniform float uT; uniform vec3 uK; varying vec4 vB; varying float vK;
      void main(){
        float x = max(1.0 - vB.x * vB.x, 0.0);
        float along = smoothstep(0.0, 0.06, vB.y) * pow(clamp(1.0 - vB.y, 0.0, 1.0), 1.5) * (1.0 - smoothstep(0.45, 0.8, vB.y));
        float rays = texture2D(tN, vec2(vB.x * 0.12 + vB.z, vB.z * 3.0)).b;
        float drift = texture2D(tN, vec2(vB.x * 0.2 + vB.z + uT * 0.01, vB.y * 0.8 - uT * 0.02)).r;
        float f = x * x * along * (0.4 + 1.2 * rays) * (0.6 + 0.8 * drift);
        gl_FragColor = vec4(uK * (f * vK), 1.0);
      }`,
  });
  const mesh = new THREE.Mesh(geometry({ position: [pos, 3], aEnd: [end, 4], aB: [at, 4] }, idx), m);
  mesh.name = "lamp beams";
  mesh.frustumCulled = false;
  mesh.renderOrder = 9;
  return mesh;
}

// Something more to draw around the floodlights, or null (effects.js).
export const effect = (ctx) => null;
