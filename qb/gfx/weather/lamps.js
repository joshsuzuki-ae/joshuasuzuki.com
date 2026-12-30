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

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const isMain = (f) => f.power >= 0.75;
// Whether rain or snow hangs in the air.
const dampOf = (L) => !!(L.rain || L.snow);

// How each kind of venue wears its glare and shafts. `halo` scales the
// glow in the air, `minor` the glow of small fixtures, `beam` the shafts.
const FIT = {
  cauldron: { halo: 1, minor: 0.85, beam: 1 },
  mast: { halo: 1, minor: 1, beam: 0.95 },
  span: { halo: 0.92, minor: 0.8, beam: 0.95 },
  // The ring roof glows by itself.
  halo: { halo: 0.85, minor: 0.7, beam: 0.85 },
  open: { halo: 1, minor: 0.9, beam: 1 },
  // Four tall towers carry nearly all the light.
  heritage: { halo: 1, minor: 1, beam: 0.85 },
};
const fitOf = (st) => ({ halo: 1, minor: 1, beam: 1, ...((st && FIT[st.venue]) || {}) });

// The size and weight of each fixture's glare, and the share of it each
// keeps where neighbors' glare overlaps, so a cluster glows a little
// more than one lamp and never piles up.
export function fitGlare(src, L, st = {}) {
  const list = fixturesOf(src), F = { core: 1, halo: 1, streak: 1, ...L.flare }, fit = fitOf(st);
  // `spread` sizes the halo apart from its strength.
  const grow = F.spread ?? 0.8 + 0.3 * F.halo;
  const out = list.map((f) => {
    const main = isMain(f), h = f.h || 2;
    const size = Math.sqrt(Math.max(f.w * h, 0.5));
    // Yards over which the glare falls away.
    const reach = (main ? clamp(9 + 1.4 * size, 12, 22) : clamp(4 + 1.3 * size, 6, 12)) * grow;
    const k = main ? f.power * clamp(0.75 + size / 28, 0.85, 1.15) : f.power * 0.7 * fit.minor * clamp(0.7 + size / 12, 0.8, 1.15);
    return { f, main, reach, k, half: f.w * (main ? 0.36 : 0.4), tall: main ? h * 0.25 : h * 0.15, core: 1, halo: 1, streak: main ? 1 : 0 };
  });
  for (const a of out) {
    let near = 0, wide = 0;
    for (const b of out) {
      const d = len(sub(a.f.at, b.f.at));
      if (d > 60) continue;
      const rn = (a.reach + b.reach) * 0.22, rw = (a.reach + b.reach) * 0.5;
      // Small fixtures give way to a main bank beside them.
      const w = a.main && !b.main ? b.k * 0.3 : b.k;
      near += w * Math.exp(-(d * d) / (rn * rn));
      wide += w * Math.exp(-(d * d) / (rw * rw));
      // One set of spikes to a cluster: the strongest fixture's.
      if (b !== a && b.main && d < 16 && (b.k > a.k || (b.k === a.k && out.indexOf(b) < out.indexOf(a)))) a.streak = 0;
    }
    if (a.k > 0) {
      a.core = Math.pow(a.k / Math.max(near, a.k), 0.6);
      a.halo = Math.pow(a.k / Math.max(wide, a.k), 0.85) * fit.halo;
    }
  }
  // A roof lined with lamps glows little more in all than a few banks do.
  const small = out.reduce((s, a) => s + (a.main ? 0 : a.k * a.halo), 0);
  if (small > 4) for (const a of out) if (!a.main) a.halo *= Math.sqrt(4 / small);
  return out;
}

// Glare around each fixture: a glow fitted to the face of the fixture, a
// wide halo in the air, and faint spikes as a broadcast lens draws them.
// L.flare sets core, halo and streak, and may set `spread`, the halo's size.
// `st` is the stadium, when there is one.
export function createGlow(src, L, st = {}) {
  const F = { core: 1, halo: 1, streak: 1, ...L.flare }, rnd = dice(7);
  const pos = [], at = [], aim = [], row = [], fit = [], idx = [];
  fitGlare(src, L, st).forEach((g, i) => {
    const { f } = g, p = add(f.at, f.aim, 1.2), seed = rnd();
    const u = f.row || frameOf(f.aim).u, half = Math.min(g.half, g.reach * 0.6);
    for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      pos.push(...p); at.push(x, y, g.reach, g.k); aim.push(...f.aim, seed);
      row.push(u[0] * half, u[1] * half, u[2] * half, g.tall);
      fit.push(g.core, g.halo, F.streak > 0 ? g.streak : 0, g.main ? 1 : 0);
    }
    for (const k of [0, 1, 2, 0, 2, 3]) idx.push(i * 4 + k);
  });
  const m = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { uK: tint(L.sunColor, L.glow * 0.6), uF: { value: new THREE.Vector4(F.core, F.halo, F.streak, dampOf(L) ? 1.15 : 0.9) } },
    vertexShader: `attribute vec4 aAt, aAim, aRow, aFit;
      varying vec4 vAt; varying vec4 vRow; varying vec4 vFit;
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
        vec2 r = (mat3(viewMatrix) * aRow.xyz).xy / aAt.z;
        float tall = aRow.w / aAt.z;
        // A box that just holds the glare around the face.
        vec2 ext = abs(r) + tall + 1.0;
        vec2 o = aAt.xy * ext;
        mv.xy += o * aAt.z * (1.0 - pull);
        vRow = vec4(r, tall, aAim.w);
        vFit = aFit;
        vAt = vec4(o, aAt.w * beam * smoothstep(20.0, 55.0, dist), ext.x);
        gl_Position = vAt.z > 0.002 ? projectionMatrix * mv : vec4(2.0, 2.0, 2.0, 1.0);
      }`,
    fragmentShader: `uniform vec3 uK; uniform vec4 uF; varying vec4 vAt; varying vec4 vRow; varying vec4 vFit;
      void main(){
        vec2 o = vAt.xy;
        float hl = length(vRow.xy);
        vec2 ax = hl > 1e-3 ? vRow.xy / hl : vec2(1.0, 0.0);
        vec2 q = abs(vec2(dot(o, ax), dot(o, vec2(-ax.y, ax.x))));
        // Distance from the face of the fixture, its corners rounded.
        vec2 e = max(q - vec2(hl, vRow.z), 0.0);
        float d = length(e);
        float edge = 1.0 - smoothstep(0.45, 1.0, d);
        // The heart of the glow eases off toward the ends of the row.
        float ends = 1.0 - 0.35 * smoothstep(0.3, 1.0, q.x / max(hl, 1e-3));
        float core = 0.004 / (d * d + 0.004) * uF.x * vFit.x * ends;
        float halo = (exp(-d * 5.0) * 0.4 + exp(-d * 2.6) * 0.085 * uF.w) * uF.y * vFit.y;
        // The halo cools a little as it thins into the air.
        vec3 c = uK * ((core * 0.62 + halo * mix(vec3(1.0), vec3(0.86, 0.94, 1.1), smoothstep(0.0, 0.6, d))) * edge);
        if (vFit.z > 0.0 && uF.z > 0.0) {
          float s = uF.z * vFit.z, r = length(o);
          float a = atan(o.y, o.x + 1e-5) + 0.3 + vRow.w * 0.4;
          float spikes = pow(max(abs(cos(a * 3.0)), 1e-4), 24.0);
          c += uK * spikes * exp(-r * 9.0) * (0.25 * s);
          float streak = exp(-abs(o.y) * 45.0) * max(1.0 - abs(o.x) / max(vAt.w, 1e-3), 0.0);
          c += uK * vec3(0.65, 0.8, 1.0) * streak * streak * (0.3 * s);
        }
        gl_FragColor = vec4(c * max(vAt.z, 0.0), 1.0);
      }`,
  });
  const mesh = new THREE.Mesh(geometry({ position: [pos, 3], aAt: [at, 4], aAim: [aim, 4], aRow: [row, 4], aFit: [fit, 4] }, idx), m);
  mesh.name = "lamp glow";
  mesh.frustumCulled = false;
  mesh.renderOrder = 10;
  return mesh;
}

// Whether a fixture hangs over one of the main screens, where its shaft
// would lie across the picture.
const overScreen = (f, screens, pad = 8) => screens.some((s) => s && s.at && Math.abs(f.at[1] - s.at[1]) < 25 && Math.abs(f.at[0] - s.at[0]) < (s.w || 40) * 0.5 + pad);

// Fixtures side by side throw one shaft between them, from the one
// nearest their middle.
function gather(list, reach = 14) {
  const out = [];
  for (const f of list) {
    const g = out.find((g) => len(sub(g.first, f.at)) < reach);
    if (!g) { out.push({ first: f.at, at: f.at, w: f.w, h: f.h || 2, power: f.power, n: 1, all: [f] }); continue; }
    g.n++;
    g.at = add(g.at, sub(f.at, g.at), 1 / g.n);
    g.w = Math.max(g.w, len(sub(g.first, f.at)) + f.w);
    g.all.push(f);
  }
  return out.map((g) => {
    const f = g.all.reduce((a, b) => (len(sub(b.at, g.at)) < len(sub(a.at, g.at)) ? b : a));
    return { ...g, at: f.at, aim: f.aim, row: f.row };
  });
}

// Where a shaft lands: on the stretch of field its fixture covers, along
// the way the fixture points. Corner banks throw mostly across the field,
// so the shaft shows its length to someone standing on it.
function landing(f, jitter) {
  const [x, y, z] = f.at, aim = f.aim || aimOf(f.at);
  const run = aim[2] < -0.15 ? z / -aim[2] : 100;
  const hit = [x + aim[0] * run, y + aim[1] * run];
  const own = [CENTER_X + (x - CENTER_X) * 0.15, MID_Y + (y - MID_Y) * 1.1];
  const tx = clamp(own[0] * 0.8 + hit[0] * 0.2 + jitter[0], CENTER_X - 24, CENTER_X + 24);
  const ty = clamp(own[1] * 0.85 + hit[1] * 0.15 + jitter[1], MID_Y - 52, MID_Y + 52);
  return [tx, ty, 0];
}

// The fixtures that throw shafts: every main bank, and a few small ones
// spread well apart from those and from each other.
export function shaftSources(src, L, screens = []) {
  screens = (screens || []).filter((s) => s && s.at);
  const all = fixturesOf(src).filter((f) => !overScreen(f, screens));
  const list = gather(all.filter(isMain)).slice(0, 8);
  const damp = dampOf(L);
  const most = list.length ? (damp ? 4 : 2) : 8;
  const gap = list.length ? (damp ? 28 : 34) : 20;
  const pool = all.filter((f) => !isMain(f) && !overScreen(f, screens, 22));
  const picked = [];
  while (picked.length < most) {
    let best = null, top = 0;
    for (const f of pool) {
      if (picked.includes(f)) continue;
      let room = 80;
      for (const o of [...list, ...picked]) room = Math.min(room, len(sub(o.at, f.at)));
      if (room < gap) continue;
      // No more than half of them on one side of the field.
      const side = (o) => o.at[0] < CENTER_X;
      if (list.length && picked.filter((o) => side(o) === side(f)).length >= Math.ceil(most / 2)) continue;
      // The strongest first, then those with the most room.
      const score = f.power * 40 + Math.min(f.w, 12) + room * 0.3;
      if (score > top) { top = score; best = f; }
    }
    if (!best) break;
    picked.push(best);
  }
  return [...list, ...picked];
}

// Shafts of light in the air, from the strongest fixtures down to the
// field. Each is one quad facing the eye that bounds a soft cone; every
// pixel of it finds where its ray crosses the cone, so the shaft keeps
// its shape from any side.
// `screens` are the stadium's main screens, which they keep clear of.
export function createBeams(src, L, noise, screens = [], st = {}) {
  const F = L.flare || {}, k = F.beam || 0;
  if (k <= 0) return null;
  const list = shaftSources(src, L, screens);
  if (!list.length) return null;
  const damp = dampOf(L), fit = fitOf(st);
  const pos = [], axis = [], shape = [], quad = [], idx = [], rnd = dice(19);
  list.forEach((f, i) => {
    const main = isMain(f), seed = rnd();
    const to = landing(f, [(rnd() - 0.5) * 8, (rnd() - 0.5) * 10]);
    const from = add(f.at, f.aim || aimOf(f.at), 0.8);
    const ax = sub(to, from), A = norm(ax);
    const reach = len(ax) * (damp ? 0.92 : 0.85);
    const r0 = clamp(f.w * 0.32, 1.3, 6);
    const spread = (main ? 0.11 : 0.1) * (damp ? 1.15 : 1);
    const power = main ? 1 : damp ? 0.5 : 0.35;
    for (const [u, v] of [[-1, 0], [1, 0], [1, 1], [-1, 1]]) { pos.push(...from); axis.push(...A, reach); shape.push(r0, spread, power, seed); quad.push(u, v); }
    for (const j of [0, 1, 2, 0, 2, 3]) idx.push(i * 4 + j);
  });
  const S = (screens || []).filter((s) => s && s.at).slice(0, 2);
  const scr = (i) => (S[i] ? new THREE.Vector4(S[i].at[0], S[i].at[1], S[i].at[2], (S[i].w || 40) * 0.5) : new THREE.Vector4(0, 0, -1000, 0));
  const m = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, forceSinglePass: true,
    uniforms: {
      tN: { value: noise }, uT: { value: 0 }, uK: tint(L.sunColor, (damp ? 0.24 : 0.38) * k * fit.beam),
      // x: how fast the light thins, y: strength of separate rays, z: drift of the air, w: share of the length drawn.
      uS: { value: new THREE.Vector4(damp ? 1.3 : 1.5, damp ? 0.5 : 0.45, damp ? 0.5 : 0.25, damp ? 0.95 : 0.9) },
      uScr0: { value: scr(0) }, uScr1: { value: scr(1) },
    },
    vertexShader: `attribute vec4 aAxis, aShape; attribute vec2 aQuad; uniform vec4 uS; uniform vec4 uScr0; uniform vec4 uScr1;
      varying vec4 vQ; varying vec4 vC; varying vec2 vF; varying vec4 vScr;
      void main(){
        vec3 A = aAxis.xyz;
        float len = aAxis.w, r0 = aShape.x, sp = aShape.y, r1 = r0 + sp * len;
        vec3 C = position - cameraPosition;
        vec3 mid = C + A * (len * 0.4);
        float far = max(length(mid), 1.0);
        vec3 N = mid / far;
        vec3 S = cross(A, N);
        float sl = length(S);
        S = sl > 1e-3 ? S / sl : vec3(1.0, 0.0, 0.0);
        vec3 U = cross(N, S);
        // Seen at a slant the cone is drawn slimmer and carries further,
        // so it still reads as a shaft.
        float slant = 1.0 - smoothstep(0.3, 0.8, sl);
        sp *= 1.0 - 0.4 * slant;
        r0 *= 1.0 - 0.1 * slant;
        // The axis as it falls on a plane facing the eye. Depth and height
        // along it are linear in s, the yards from the fixture, and h is
        // how far the eye stands off the axis.
        float z0 = dot(C, N), z1 = dot(A, N), n0 = dot(C, U), h = max(sl * far, 0.1);
        // Only the stretch well in front of the eye is drawn.
        float zmin = far * 0.3;
        float L = len * uS.w;
        if (z1 < -1e-3) L = clamp((zmin - z0) / z1, len * 0.05, L);
        // Mouth of the cone, in radii on screen: tight seen from the side,
        // rounder seen at a slant.
        float capK = mix(1.5, 2.6, sl * sl);
        float toCap = len * max(sl, 0.05) * capK / r0;
        float back = 1.2 * len / toCap;
        if (z1 > 1e-3) back = min(back, max((z0 - zmin) / z1, 0.0));
        float zt = max(z0 - z1 * back, 0.5), zm = max(z0, 0.5), zb = max(z0 + z1 * L, 0.5);
        float yt = (n0 - sl * back) / zt, ym = n0 / zm, yb = (n0 + sl * L) / zb;
        // A trapezoid that holds the cone, its mouth included.
        float wb = 1.45 * (r0 + sp * L) / zb, wm = 1.45 * r0 / zm;
        float t = clamp((ym - yt) / max(yb - yt, 1e-4), 0.0, 0.9);
        float wt = max(1.45 * r0 / zt, (wm - t * wb) / (1.0 - t));
        float y = mix(yt, yb, aQuad.y), x = aQuad.x * mix(wt, wb, aQuad.y);
        // s = num / den and the yards across = x * h / den, both exact in
        // perspective anywhere on the quad.
        float den = sl - y * z1, num = y * z0 - n0;
        // Drawn nearer the eye than the axis, so what stands just behind
        // the axis doesn't cut the shaft.
        float D = max(far - (r0 + sp * len * 0.4) * 1.2, far * 0.6);
        vec3 ray = (N + U * y + S * x) * D;
        // Forward scatter (Henyey-Greenstein, g 0.45): brightest looking
        // back toward the lamps, where a ray also crosses more lit air.
        vec3 V = C + A * (len * mix(0.1, 0.6, aQuad.y));
        float b = dot(A, V) / max(length(V), 1e-3);
        float g = 0.45, ph = (1.0 - g * g) / pow(max(1.0 + g * g + 2.0 * g * b, 0.05), 1.5);
        ph = clamp(0.6 + 0.55 * ph, 0.0, 1.6) * min(inversesqrt(max(1.0 - b * b, 0.02)), 1.5);
        // Seen end on, from inside, or from where it would seem to climb
        // into the sky, the cone gives way to the glare.
        float climb = U.z / max(length(N.xy), 0.2);
        float near = length(C + A * clamp(-dot(C, A), 0.0, len));
        float k = aShape.z * smoothstep(0.1, 0.28, sl) * smoothstep(15.0, 50.0, far) * smoothstep(r1 * 0.5, r1 * 1.5, near) * smoothstep(zmin * 0.5, zmin, z0) * smoothstep(0.2, 0.5, L / len) * (1.0 - smoothstep(-0.1, 0.35, climb));
        vQ = vec4(x * h, num / len, den, k * ph);
        vF = vec2(aShape.w, 1.0 - 0.6 * slant);
        vC = vec4(r0, sp * len, toCap, len / L);
        // Where this ray meets the plane of the main screen ahead, as a
        // ratio that holds across the quad.
        vec4 sc = (uScr0.y - cameraPosition.y) * mid.y > 0.0 ? uScr0 : uScr1;
        float dy = sc.y - cameraPosition.y;
        vScr = vec4(0.0, 0.0, -1.0, 1.0);
        if (sc.w > 0.0 && abs(dy) > 1.0) {
          float q = ray.y / dy;
          vScr = vec4(ray.xz + (cameraPosition.xz - sc.xz) * q, q, sc.w);
        }
        gl_Position = k > 0.01 ? projectionMatrix * viewMatrix * vec4(cameraPosition + ray, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
      }`,
    fragmentShader: `uniform sampler2D tN; uniform float uT; uniform vec3 uK; uniform vec4 uS;
      varying vec4 vQ; varying vec4 vC; varying vec2 vF; varying vec4 vScr;
      void main(){
        // Along the cone as a share of its length, and across it in radii.
        vec2 p = vQ.xy / max(vQ.z, 1e-4);
        float v = p.y, u = clamp(v, 0.0, 1.0);
        float x = p.x / max(vC.x + vC.y * u, 0.5);
        // A soft core across the cone, rounded off at its mouth.
        float m = v * vC.z, cap = min(m, 0.0);
        float body = max(exp(-1.7 * (x * x + cap * cap)) - 0.03, 0.0);
        // Light leaves the face softly and thins as the cone opens.
        float along = smoothstep(-1.2, 0.8, m) * (1.0 - smoothstep(0.35, 1.0, u * vC.w)) / (1.0 + uS.x * vF.y * u * (1.0 + 2.0 * u));
        // Separate groups of lamps fan out and merge further on, and
        // air drifts through them.
        vec4 n = textureLod(tN, vec2(x * 0.22 + vF.x, vF.x * 3.0 + u * 0.5 - uT * 0.012), 2.0);
        float fan = max(1.0 + uS.y * (n.g - 0.5) * 3.0 * (1.0 - smoothstep(0.1, 0.7, u)), 0.0);
        float f = body * along * fan * (1.0 + uS.z * (n.r - 0.5) * 2.0);
        // Kept off a main screen behind it.
        if (vScr.z > 1e-3) {
          vec2 q = abs(vScr.xy / vScr.z) - vec2(vScr.w, vScr.w * 0.5);
          f *= mix(0.15, 1.0, smoothstep(-2.0, 14.0, max(q.x, q.y)));
        }
        // The far end of the shaft cools into the night air.
        vec3 c = uK * mix(vec3(1.04, 1.0, 0.95), vec3(0.86, 0.93, 1.1), min(u * 1.67, 1.0));
        gl_FragColor = vec4(c * (max(f, 0.0) * max(vQ.w, 0.0)), 1.0);
      }`,
  });
  const mesh = new THREE.Mesh(geometry({ position: [pos, 3], aAxis: [axis, 4], aShape: [shape, 4], aQuad: [quad, 2] }, idx), m);
  mesh.name = "lamp beams";
  mesh.frustumCulled = false;
  mesh.renderOrder = 9;
  return mesh;
}

// Something more to draw around the floodlights, or null (effects.js).
export const effect = (ctx) => null;
