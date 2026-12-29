// The stadium: a two-tier bowl with stepped rows, aisles, tunnels, a club
// level of suites, ribbon boards, a roof ring with light banks and two video
// boards. Returns its meshes and where every seat is, for the crowd.
import { THREE, CENTER_X, MID_Y, BAKED_SHADOW, createBuilder, dice, lin, mix3 } from "./shared.js";
import { FONT } from "./turf.js";

export const BOWL = { hw: CENTER_X + 13, hl: 74, r: 24 };

// The outline, walked counter-clockwise from above. `t` is in yards along
// the inner wall; `at(t, d)` is d yards outside it.
const sx = 2 * (BOWL.hw - BOWL.r), sy = 2 * (BOWL.hl - BOWL.r), arc = (BOWL.r * Math.PI) / 2;
const cx0 = BOWL.hw - BOWL.r, cy0 = BOWL.hl - BOWL.r;
// Each leg: length, and a point and outward normal at share u.
const LEGS = [
  { len: sy, p: (u) => [BOWL.hw, -cy0 + sy * u, 0] },
  { len: arc, c: [cx0, cy0], a: 0 },
  { len: sx, p: (u) => [cx0 - sx * u, BOWL.hl, Math.PI / 2] },
  { len: arc, c: [-cx0, cy0], a: Math.PI / 2 },
  { len: sy, p: (u) => [-BOWL.hw, cy0 - sy * u, Math.PI] },
  { len: arc, c: [-cx0, -cy0], a: Math.PI },
  { len: sx, p: (u) => [-cx0 + sx * u, -BOWL.hl, Math.PI * 1.5] },
  { len: arc, c: [cx0, -cy0], a: Math.PI * 1.5 },
];
export const PERIMETER = LEGS.reduce((a, l) => a + l.len, 0);
export function at(t, d, z = 0) {
  t = ((t % PERIMETER) + PERIMETER) % PERIMETER;
  for (let i = 0; i < LEGS.length; i++) {
    const L = LEGS[i];
    if (t <= L.len || i === LEGS.length - 1) {
      const u = Math.min(1, t / L.len);
      let x, y, a;
      if (L.p) [x, y, a] = L.p(u);
      else { a = L.a + (u * Math.PI) / 2; x = L.c[0] + Math.cos(a) * BOWL.r; y = L.c[1] + Math.sin(a) * BOWL.r; }
      const nx = Math.cos(a), ny = Math.sin(a);
      return [CENTER_X + x + nx * d, MID_Y + y + ny * d, z];
    }
    t -= L.len;
  }
}
const normalAt = (t) => { const a = at(t, 0), b = at(t, 1); return Math.atan2(b[1] - a[1], b[0] - a[0]); };
const legStart = (i) => LEGS.slice(0, i).reduce((a, l) => a + l.len, 0);

// How fast the outline grows with d along a stretch.
function stretch(t) { let s = t; for (const L of LEGS) { if (s < L.len) return L.c ? 1 / BOWL.r : 0; s -= L.len; } return 0; }

const LOWER = { rows: 32, d0: 1.2, z0: 3.0, run: 0.92, rise: 0.46 };
const UPPER = { rows: 30, d0: 31, z0: 30, run: 0.92, rise: 0.6 };
const top = (T) => ({ d: T.d0 + T.rows * T.run, z: T.z0 + T.rows * T.rise });

// The finish every built surface shares.
export function surfaceMaterial(light, assets) {
  return light.shade(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 }), {
    tag: "built",
    vision: false,
    uniforms: { tConc: { value: assets.concrete }, tN: { value: assets.noise } },
    vPars: "attribute vec4 aFin; varying vec4 vFin; varying vec3 vWN;",
    vMain: "vFin = aFin; vWN = mat3(modelMatrix) * objectNormal;",
    fPars: "uniform sampler2D tConc, tN; varying vec4 vFin; varying vec3 vWN;",
    color: `{
      vec3 an = abs(vWN);
      vec2 guv = an.z > 0.6 ? vGxW.xy : vec2(vGxW.x + vGxW.y, vGxW.z);
      float g = texture2D(tConc, guv / 3.0).r - 0.5;
      float m = texture2D(tN, guv / 41.0).r - 0.5;
      diffuseColor.rgb *= 1.0 + (g * 0.9 + m * 0.35) * vFin.z;
    }`,
    surface: "gxAo = vFin.x; roughnessFactor = vFin.y; totalEmissiveRadiance += diffuseColor.rgb * vFin.w * 8.0;",
    light: "reflectedLight.directDiffuse *= mix(1.0, vFin.x, 0.45);",
  });
}

// One strip of lettering and stripes for the boards around the bowl.
function boardTexture(theme, snap) {
  const cv = document.createElement("canvas");
  cv.width = 2048; cv.height = 512;
  const g = cv.getContext("2d");
  const { primary, secondary } = theme.home;
  const name = (theme.home.label || "").toUpperCase();
  const downs = ["1ST", "2ND", "3RD", "4TH"][(snap.down || 1) - 1] || "1ST";
  g.textAlign = "center"; g.textBaseline = "middle";
  // Row 0: ribbon board.
  g.fillStyle = "#0a0b0e"; g.fillRect(0, 0, 2048, 96);
  const words = [`${downs} & ${snap.togo}`, name, "DEFENSE", name];
  words.forEach((w, i) => {
    g.fillStyle = i % 2 ? primary : "#101218";
    g.fillRect(i * 512, 0, 512, 96);
    g.fillStyle = secondary; g.fillRect(i * 512, 86, 512, 10);
    g.fillStyle = "#f2f2f2"; g.font = `800 66px ${FONT}`;
    g.fillText(w, i * 512 + 256, 46, 440);
  });
  // Row 1: wall padding.
  g.fillStyle = primary; g.fillRect(0, 96, 2048, 160);
  g.fillStyle = "rgba(8,10,14,0.72)"; g.fillRect(0, 96, 2048, 160);
  for (let x = 0; x < 2048; x += 128) { g.fillStyle = "rgba(0,0,0,0.5)"; g.fillRect(x, 96, 4, 160); g.fillStyle = "rgba(255,255,255,0.06)"; g.fillRect(x + 4, 96, 6, 160); }
  g.fillStyle = secondary; g.fillRect(0, 96, 2048, 10);
  g.fillStyle = "rgba(255,255,255,0.6)"; g.font = `800 84px ${FONT}`;
  g.fillText(name.split("").join(" "), 512, 180, 800); g.fillText(name.split("").join(" "), 1536, 180, 800);
  // Row 2: the video board.
  const grad = g.createLinearGradient(0, 256, 0, 512);
  grad.addColorStop(0, primary); grad.addColorStop(1, "#120608");
  g.fillStyle = grad; g.fillRect(0, 256, 1024, 256);
  g.fillStyle = "rgba(255,255,255,0.07)";
  for (let x = -256; x < 1024; x += 90) { g.beginPath(); g.moveTo(x, 512); g.lineTo(x + 256, 256); g.lineTo(x + 296, 256); g.lineTo(x + 40, 512); g.fill(); }
  g.fillStyle = "#fff"; g.font = `800 150px ${FONT}`; g.fillText(name, 512, 370, 940);
  g.fillStyle = secondary; g.fillRect(212, 455, 600, 16);
  g.fillStyle = "#0b0d12"; g.fillRect(1024, 256, 1024, 256);
  [[theme.home, 1280], [theme.away, 1792]].forEach(([t, x]) => {
    g.fillStyle = t.primary; g.fillRect(x - 240, 270, 480, 150); g.fillStyle = t.secondary; g.fillRect(x - 240, 410, 480, 10);
    g.fillStyle = "#fff"; g.font = `800 90px ${FONT}`; g.fillText((t.label || "").toUpperCase(), x, 345, 430);
  });
  g.fillStyle = "#fff"; g.font = `800 64px ${FONT}`; g.fillText(`${downs} & ${snap.togo}`, 1536, 466);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace; tex.wrapS = THREE.RepeatWrapping; tex.anisotropy = 8;
  return tex;
}

function stripBuilder() {
  const pos = [], uv = [], nor = [], idx = [];
  return {
    quad(a, b, c, d, u0, v0, u1, v1) {
      const i = pos.length / 3;
      const n = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).cross(new THREE.Vector3(d[0] - a[0], d[1] - a[1], d[2] - a[2])).normalize();
      for (const p of [a, b, c, d]) { pos.push(...p); nor.push(n.x, n.y, n.z); }
      uv.push(u0, v0, u1, v0, u1, v1, u0, v1);
      idx.push(i, i + 1, i + 2, i, i + 2, i + 3);
    },
    mesh(material) {
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
      g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
      g.setIndex(idx);
      return new THREE.Mesh(g, material);
    },
  };
}

export function createStadium({ light, assets, theme, snap }) {
  const rnd = dice(2026);
  const B = createBuilder();
  const group = new THREE.Group();
  const seats = [];
  const home = lin(theme.home.primary), second = lin(theme.home.secondary);
  const concrete = [0.3, 0.29, 0.27], dark = [0.05, 0.052, 0.058], steel = [0.16, 0.17, 0.19], trimC = mix3(home, [0.05, 0.05, 0.05], 0.35);

  // Sampling points round the bowl: fixed in t so every offset lines up.
  const cuts = [];
  LEGS.forEach((L, i) => { const n = L.c ? 16 : Math.ceil(L.len / 25); for (let k = 0; k < n; k++) cuts.push(legStart(i) + (L.len * k) / n); });
  cuts.push(PERIMETER);
  // A band round the whole bowl from (d0,z0) to (d1,z1); faces inward when z1 > z0.
  const band = (d0, z0, d1, z1, ao0 = 1, ao1 = 1, list = cuts) => {
    for (let i = 0; i + 1 < list.length; i++) {
      const a = list[i], b = list[i + 1];
      B.quad(at(b, d0, z0), at(a, d0, z0), at(a, d1, z1), at(b, d1, z1), [ao0, ao0, ao1, ao1]);
    }
  };
  // Sections between aisles.
  const aisles = [];
  LEGS.forEach((L, i) => { const n = Math.max(2, Math.round(L.len / 15)); for (let k = 0; k < n; k++) aisles.push(legStart(i) + (L.len * k) / n); });
  // Tunnels onto the field, in two corners.
  const tunnels = [legStart(1) + arc / 2, legStart(3) + arc / 2, legStart(5) + arc / 2, legStart(7) + arc / 2];
  const inTunnel = (t, r, tier) => tier === LOWER && r < 9 && tunnels.some((c) => Math.abs(t - c) < 3.4 - r * 0.1);
  const inPortal = (s, u, r, tier) => s % 3 === 1 && u > 0.38 && u < 0.62 && r >= tier.rows - 14 && r < tier.rows - 10;

  function tier(T, under) {
    const seatC = mix3(home, [0.1, 0.1, 0.11], 0.7).map((v) => v * 0.4);
    for (let r = 0; r < T.rows; r++) {
      const d = T.d0 + r * T.run, z = T.z0 + r * T.rise;
      const sky = under(d, z);
      B.use(concrete, { grain: 0.8 });
      band(d, z - T.rise, d, z, 0.35 * sky, 0.7 * sky);
      B.use(seatC, { grain: 0.6, rough: 0.5 });
      band(d, z, d + T.run, z, 0.8 * sky, 0.35 * sky);
      for (let s = 0; s < aisles.length; s++) {
        const a = aisles[s], b = s + 1 < aisles.length ? aisles[s + 1] : PERIMETER;
        const grow = 1 + d * stretch((a + b) / 2);
        const len = (b - a) * grow;
        const gap = 0.75 / grow;
        // Concrete aisle steps over the run of seats.
        B.use([0.4, 0.39, 0.37], { grain: 0.8 });
        B.quad(at(b - 0.7 / grow, d, z + 0.01), at(b, d, z + 0.01), at(b, d + T.run, z + 0.01), at(b - 0.7 / grow, d + T.run, z + 0.01), [sky, sky, 0.6 * sky, 0.6 * sky]);
        B.quad(at(a + 0.7 / grow, d, z + 0.01), at(a, d, z + 0.01), at(a, d + T.run, z + 0.01), at(a + 0.7 / grow, d + T.run, z + 0.01), [sky, sky, 0.6 * sky, 0.6 * sky]);
        const n = Math.floor((len - 1.5) / 0.58);
        for (let k = 0; k < n; k++) {
          const u = (k + 0.5) / n;
          const t = a + gap + (b - a - 2 * gap) * u;
          if (inTunnel(t, r, T) || inPortal(s, u, r, T)) continue;
          const p = at(t, d + T.run * 0.62, z);
          seats.push({ x: p[0], y: p[1], z, yaw: normalAt(t) + Math.PI, sky, section: s, upper: T === UPPER, row: r });
        }
      }
    }
    // Portals through the stands.
    for (let s = 1; s < aisles.length; s += 3) {
      const a = aisles[s], b = s + 1 < aisles.length ? aisles[s + 1] : PERIMETER;
      const r0 = T.rows - 14;
      const d = T.d0 + r0 * T.run, z = T.z0 + r0 * T.rise;
      const grow = 1 + d * stretch((a + b) / 2), gap = 0.75 / grow;
      const t0 = a + gap + (b - a - 2 * gap) * 0.38, t1 = a + gap + (b - a - 2 * gap) * 0.62;
      const m = at((t0 + t1) / 2, d + 2.0), yaw = normalAt((t0 + t1) / 2), w = (t1 - t0) * grow;
      B.use(concrete, { grain: 0.8 });
      B.box(m[0], m[1], z - 0.5, z + 2.9, 4, w, yaw, 0.5);
      const f = at((t0 + t1) / 2, d - 0.03);
      B.use([0.01, 0.01, 0.012], { grain: 0 });
      B.box(f[0], f[1], z, z + 2.5, 0.05, w - 0.7, yaw);
      B.use(steel);
      B.bar(at(t0, d, z + 3.9), at(t1, d, z + 3.9), 0.06, 4);
      B.bar(at(t0, d, z + 2.9), at(t0, d, z + 3.9), 0.05, 4); B.bar(at(t1, d, z + 2.9), at(t1, d, z + 3.9), 0.05, 4);
    }
  }

  const lo = top(LOWER), up = top(UPPER);
  // Field wall (its face is the padded strip below).
  B.use(concrete, { grain: 0.8 });
  band(0, 3.0, LOWER.d0, 3.0, 1, 0.8);
  band(0.02, 0, 0.02, 3.0);
  tier(LOWER, (d, z) => 1 - 0.55 * Math.max(0, (d - 20) / 11));
  for (const c of tunnels) {
    const yaw = normalAt(c);
    // Mouth of the tunnel, framed in concrete.
    const face = at(c, -0.12);
    B.use([0.2, 0.2, 0.2], { grain: 0.8 });
    B.box(...at(c, 4.6).slice(0, 2), 0, 7.3, 9.3, 7.6, yaw, 0.5);
    B.use([0.008, 0.008, 0.01], { grain: 0 });
    B.box(face[0], face[1], 0, 4.6, 0.06, 6, yaw);
    B.use(trimC, { grain: 0.2, rough: 0.5 });
    B.box(face[0] - Math.cos(yaw) * 0.05, face[1] - Math.sin(yaw) * 0.05, 4.6, 6.2, 0.06, 7.6, yaw);
    B.use(second.map((v) => v * 0.6), { grain: 0, rough: 0.5 });
    B.box(face[0] - Math.cos(yaw) * 0.09, face[1] - Math.sin(yaw) * 0.09, 5.3, 5.5, 0.04, 7.6, yaw);
  }
  // Rail along the front row.
  B.use([0.3, 0.31, 0.33], { rough: 0.4, grain: 0 });
  for (let i = 0; i + 1 < cuts.length; i++) {
    B.bar(at(cuts[i], 0.2, 4.0), at(cuts[i + 1], 0.2, 4.0), 0.04, 4);
  }
  

  // Club level: two floors of suites behind glass.
  const clubD = lo.d + 1.5, clubTop = UPPER.z0 - 3.2;
  B.use(concrete); band(lo.d, lo.z, clubD, lo.z, 0.6, 0.3);
  const floorH = (clubTop - lo.z) / 2;
  for (let f = 0; f < 2; f++) {
    const z0 = lo.z + f * floorH, z1 = z0 + floorH;
    B.use(dark, { grain: 0.3 }); band(clubD, z0, clubD, z1, 0.4, 0.3);
    B.use(steel, { rough: 0.5, grain: 0.2 }); band(clubD - 0.6, z1 - 0.9, clubD - 0.6, z1, 0.5, 0.7); band(clubD, z1 - 0.9, clubD - 0.6, z1 - 0.9, 0.4, 0.4);
    const grow = (t) => 1 + clubD * stretch(t);
    for (let t = 0; t < PERIMETER - 1; ) {
      const w = 1.6 / grow(t + 0.01);
      if (t + w > PERIMETER) break;
      const room = Math.floor(t / 4.5);
      const lit = (Math.sin(room * 12.9898 + f * 7.1) * 43758.5453) % 1;
      const v = Math.abs(lit);
      // Dimly lit rooms behind glass.
      const span = [t + 0.06 / grow(t), t + w];
      const g = v < 0.3 ? 0.08 : 0.15 + 0.35 * v;
      B.use([0.05, 0.034, 0.022], { glow: g, grain: 0.0, rough: 0.15 });
      band(clubD - 0.08, z0 + 1.1, clubD - 0.08, z1 - 0.95, 0.5, 0.6, span);
      B.use([1.0, 0.75, 0.5], { glow: 0.25 * g, grain: 0 });
      band(clubD - 0.1, z1 - 1.3, clubD - 0.1, z1 - 1.15, 1, 1, [t + w * 0.2, t + w * 0.8]);
      if (rnd() < 0.2) { B.use([0.35, 0.5, 0.9], { glow: 0.05, grain: 0 }); band(clubD - 0.1, z0 + 2.5, clubD - 0.1, z0 + 3.0, 1, 1, [t + w * 0.3, t + w * 0.7]); }
      // People standing at the glass.
      B.use([0.012, 0.012, 0.014], { grain: 0 });
      for (let k = 0; k < 2; k++) if (rnd() < 0.45) { const u = t + w * (0.15 + 0.5 * rnd() + k * 0.2), pw = 0.42 / grow(t); band(clubD - 0.13, z0 + 1.1, clubD - 0.13, z0 + 2.5 + rnd() * 0.25, 1, 1, [u, u + pw]); }
      t += w;
    }
    B.use(steel, { rough: 0.5 });
    for (let t = 0; t < PERIMETER; t += 6) { const p = at(t, clubD - 0.3); B.box(p[0], p[1], z0, z1, 0.6, 0.7, normalAt(t), 0.4); }
  }
  // Soffit under the upper deck.
  B.use([0.22, 0.22, 0.23], { grain: 0.6 });
  band(clubD, clubTop, UPPER.d0 - 0.4, UPPER.z0 - 1.2, 0.35, 0.6);
  B.use(dark); band(UPPER.d0 - 0.4, UPPER.z0 - 1.2, UPPER.d0 - 0.4, UPPER.z0 + 0.6, 0.7, 1);
  band(UPPER.d0 - 0.4, UPPER.z0 + 0.6, UPPER.d0, UPPER.z0 + 0.6);

  const roofZ = up.z + 7, roofIn = lo.d + 12;
  tier(UPPER, (d) => 0.9 - 0.45 * Math.max(0, Math.min(1, (d - roofIn) / (up.d - roofIn))));
  // Concourse behind the top row, the back of the stadium.
  B.use([0.08, 0.08, 0.09]); band(up.d, up.z - 1, up.d, roofZ + 2, 0.5, 0.4);
  B.use([0.2, 0.2, 0.2]); band(up.d + 2, -2, up.d + 2, roofZ + 2);
  for (let t = 0; t < PERIMETER; t += 15) {
    const p = at(t, up.d - 0.5);
    B.use([0.35, 0.35, 0.36]); B.box(p[0], p[1], up.z - 1, roofZ + 1, 1.2, 1.4, normalAt(t), 0.5);
  }
  // Roof ring on trusses.
  const roof = [0.42, 0.43, 0.45];
  B.use(roof, { rough: 0.6, grain: 0.3 });
  band(up.d + 2, roofZ + 1, roofIn, roofZ + 3, 0.45, 0.8);
  band(roofIn, roofZ + 4.2, up.d + 2, roofZ + 2.2);
  B.use([0.6, 0.61, 0.63], { rough: 0.5 }); band(roofIn, roofZ + 2.6, roofIn, roofZ + 4.4, 0.9, 1);
  B.use(trimC, { rough: 0.5 }); band(roofIn - 0.05, roofZ + 3.3, roofIn - 0.05, roofZ + 3.8);
  B.use([0.3, 0.31, 0.33], { rough: 0.5, grain: 0 });
  for (let t = 0; t < PERIMETER; t += 7.5) {
    const A = at(t, up.d, roofZ - 1), M = at(t, roofIn + 10, roofZ + 0.8), E = at(t, roofIn + 0.5, roofZ + 2.4);
    B.bar(A, M, 0.25, 5); B.bar(M, E, 0.22, 5);
    for (let k = 0; k < 5; k++) {
      const d0 = up.d - ((up.d - roofIn - 0.5) * k) / 5, d1 = up.d - ((up.d - roofIn - 0.5) * (k + 1)) / 5;
      const low = (d) => roofZ - 1 + ((up.d - d) / (up.d - roofIn - 0.5)) * 3.4, high = (d) => roofZ + 1 + ((up.d + 2 - d) / (up.d + 2 - roofIn)) * 2;
      B.bar(at(t, d0, low(d0)), at(t, d1, high(d1)), 0.12, 3);
    }
  }
  // Light banks hung under the roof's edge.
  for (const i of [0, 4]) for (let k = 0; k < 8; k++) {
    const t = legStart(i) + 8 + (k * (sy - 16)) / 7;
    const p = at(t, roofIn + 1), yaw = normalAt(t);
    B.use(dark); B.box(p[0], p[1], roofZ - 0.6, roofZ + 1.6, 0.8, 8, yaw); B.box(p[0], p[1], roofZ + 1.6, roofZ + 3, 0.4, 0.4, yaw);
    B.use([1, 0.95, 0.88], { glow: 1.0, grain: 0 });
    for (let j = -3; j <= 3; j++) for (const zz of [-0.3, 0.7]) { const q = at(t + j * 1.1, roofIn + 0.57); B.box(q[0], q[1], roofZ + zz, roofZ + zz + 0.65, 0.1, 0.8, yaw); }
  }

  // Boards.
  const map = boardTexture(theme, snap);
  const lit = stripBuilder(), pad = stripBuilder();
  const wrap = (S, d, z0, z1, v0, v1, reps) => {
    // Measure along the stretched outline so lettering keeps its shape.
    const ts = [];
    LEGS.forEach((L, i) => { const n = Math.ceil(L.len / (L.c ? 2.5 : 10)); for (let k = 0; k < n; k++) ts.push(legStart(i) + (L.len * k) / n); });
    ts.push(PERIMETER);
    const len = [0];
    for (let i = 1; i < ts.length; i++) { const a = at(ts[i - 1], d), b = at(ts[i], d); len.push(len[i - 1] + Math.hypot(a[0] - b[0], a[1] - b[1])); }
    const total = len[len.length - 1];
    for (let i = 0; i + 1 < ts.length; i++) {
      const u0 = -(len[i + 1] / total) * reps, u1 = -(len[i] / total) * reps;
      S.quad(at(ts[i + 1], d, z0), at(ts[i], d, z0), at(ts[i], d, z1), at(ts[i + 1], d, z1), u0, v0, u1, v1);
    }
  };
  wrap(lit, UPPER.d0 - 0.45, UPPER.z0 - 1.0, UPPER.z0 + 0.4, 1 - 96 / 512, 1, 14);
  wrap(pad, -0.02, 0, 3.0, 1 - 256 / 512, 1 - 96 / 512, 10);
  for (const end of [-1, 1]) {
    const y = MID_Y + end * (BOWL.hl + UPPER.d0 + 4), w = 26, z0 = UPPER.z0 + 4, h = 14;
    B.use(dark, { rough: 0.5 }); B.box(CENTER_X, y + end * 1.5, z0 - 1.2, z0 + h + 1.2, w * 2 + 2.4, 3);
    B.use(steel); B.box(CENTER_X - 16, y + end * 2, lo.z, z0, 1.5, 1.5); B.box(CENTER_X + 16, y + end * 2, lo.z, z0, 1.5, 1.5);
    B.use(second, { rough: 0.4, grain: 0 }); B.box(CENTER_X, y + end * 1.5, z0 + h + 1.2, z0 + h + 1.8, w * 2 + 2.4, 3.2);
    const fy = y - end * 0.05;
    lit.quad([CENTER_X - end * w, fy, z0], [CENTER_X + end * w, fy, z0], [CENTER_X + end * w, fy, z0 + h], [CENTER_X - end * w, fy, z0 + h], end > 0 ? 0 : 0.5, 0, end > 0 ? 0.5 : 1, 0.5);
    for (let i = seats.length - 1; i >= 0; i--) if (Math.abs(seats[i].x - CENTER_X) < w + 1 && Math.abs(seats[i].y - (y + end * 1.5)) < 3) seats.splice(i, 1);
  }
  const ledMat = new THREE.MeshBasicMaterial({ map, color: new THREE.Color(1.25, 1.25, 1.25) });
  group.add(lit.mesh(ledMat));
  const padMesh = pad.mesh(light.std({ map, roughness: 0.55, color: new THREE.Color(1.1, 1.1, 1.1) }, { tag: "pad" }));
  padMesh.receiveShadow = true;
  group.add(padMesh);

  const material = surfaceMaterial(light, assets);
  const shell = new THREE.Mesh(B.geometry(), material);
  shell.layers.enable(BAKED_SHADOW);
  shell.renderOrder = 3;
  group.add(shell);
  return { group, seats, material };
}
