// The equipment along a sideline, each piece modeled about its own origin
// with x toward the field, y along the sideline and z up.
const TAU = Math.PI * 2, H = Math.PI / 2;
export const MAT = {
  alu: [0.42, 0.43, 0.45], steel: [0.12, 0.125, 0.135], black: [0.022, 0.022, 0.025], rubber: [0.015, 0.015, 0.016],
  white: [0.62, 0.62, 0.6], orange: [0.62, 0.14, 0.02], grey: [0.2, 0.21, 0.22],
};
const dim = (c, k) => c.map((v) => v * k);

// Runs fn with its +z along +x (or +y).
const alongX = (K, x, y, z, fn) => K.at(x, y, z, 0, fn, H);
const alongY = (K, x, y, z, fn) => K.at(x, y, z, 0, fn, 0, -H);

function wheel(K, x, y, r, w, seg = 12) {
  alongY(K, x, y, r, () => {
    K.use(MAT.rubber, 0.9);
    K.lathe([[r * 0.5, -w / 2], [r * 0.9, -w / 2], [r, -w * 0.25], [r, w * 0.25], [r * 0.9, w / 2], [r * 0.5, w / 2]], seg);
    K.use(MAT.alu, 0.4);
    K.disc(0, 0, w * 0.42, r * 0.55, 8); K.disc(0, 0, -w * 0.42, r * 0.55, 8, true);
  });
}
const casters = (K, hx, hy, r = 0.055) => {
  K.use(MAT.black, 0.8);
  for (const a of [-1, 1]) for (const b of [-1, 1]) K.box(a * hx, b * hy, r, r * 1.7, r * 0.8, r * 2);
};

// A padded bench on a welded aluminium frame, with a foot rail.
export function bench(K, len, pad, trim) {
  const h = len / 2;
  K.use(pad, 0.5, { grain: 0.15 });
  K.extrude([[0.24, 0.41], [0.28, 0.44], [0.29, 0.48], [0.26, 0.515], [0.2, 0.52], [-0.22, 0.51], [-0.25, 0.49], [-0.25, 0.41]], -h, h);
  K.at(-0.3, 0, 0.6, 0, () => {
    K.use(pad, 0.5, { grain: 0.15 });
    K.extrude([[0.04, 0], [0.05, 0.04], [0.05, 0.4], [0.03, 0.44], [-0.02, 0.44], [-0.04, 0.4], [-0.04, 0]], -h, h);
    K.use(trim, 0.5);
    K.box(0.052, 0, 0.36, 0.006, len - 0.06, 0.05);
    K.use(dim(pad, 0.45), 0.7);
    for (let k = 1; k < 8; k++) K.box(0.051, -h + (len * k) / 8, 0.2, 0.006, 0.012, 0.34);
  }, -0.14);
  K.use(MAT.alu, 0.4);
  K.box(0.2, 0, 0.39, 0.04, len, 0.04, 0, { bottom: true }); K.box(-0.2, 0, 0.39, 0.04, len, 0.04, 0, { bottom: true });
  K.bar([0.2, -h + 0.1, 0.16], [0.2, h - 0.1, 0.16], 0.02, 6);
  const n = 5;
  for (let k = 0; k < n; k++) {
    const y = -h + 0.15 + ((len - 0.3) * k) / (n - 1);
    K.tube([[0.22, y, 0.02], [0.2, y, 0.39], [-0.27, y, 0.39], [-0.31, y, 0.5], [-0.39, y, 0.98]], 0.024, 6);
    K.bar([-0.27, y, 0.39], [-0.33, y, 0.02], 0.024, 6);
    K.bar([-0.38, y, 0.02], [0.28, y, 0.02], 0.02, 4);
  }
  K.use(MAT.black, 0.6);
  for (const s of [-1, 1]) K.tube([[-0.33, s * (h + 0.02), 0.74], [0.1, s * (h + 0.02), 0.74], [0.18, s * (h + 0.02), 0.68], [0.18, s * (h + 0.02), 0.4]], 0.022, 6);
}

// A towel hung over an edge that runs along y; `front`/`back` hang lengths.
export function drape(K, c, width = 0.4, front = 0.4, back = 0.25, thick = 0.05) {
  K.use(c, 0.95, { grain: 0.5 });
  const path = [[thick + 0.035, -front, 1], [thick + 0.025, -front * 0.66, 1], [thick + 0.012, -front * 0.33, 1], [thick, -0.02, 1], [thick * 0.5, 0.016, 0.3], [-thick * 0.5, 0.016, -0.3], [-thick - 0.01, -0.03, -1], [-thick - 0.02, -back * 0.5, -1], [-thick - 0.035, -back, -1]];
  const cols = 10;
  const rows = path.map(([x, z, f], i) => Array.from({ length: cols + 1 }, (_, j) => {
    const t = j / cols, hang = Math.min(1, Math.max(0, -z) / 0.25), wob = (Math.sin(t * 11 + front * 20) * 0.016 + Math.sin(t * 19 + 1) * 0.007) * (0.2 + hang);
    const end = i === 0 || i === path.length - 1 ? (t - 0.5) * 0.07 + Math.sin(t * 11) * 0.012 : 0;
    return [x + wob * f + 0.01 * f, (t - 0.5) * width * (0.92 + hang * 0.1) + hang * 0.03 * f, z + end];
  }));
  // rows go up the front and over: face along (y) x (path) points out.
  K.grid(rows); K.grid(rows, { flip: true });
}
export function foldedTowels(K, c, n = 4, alt = c) {
  for (let i = 0; i < n; i++) {
    K.use(i % 2 ? alt : c, 0.95, { grain: 0.5 });
    K.at(((i * 7) % 3 - 1) * 0.008, ((i * 5) % 3 - 1) * 0.01, 0.025 + i * 0.05, ((i % 3) - 1) * 0.06, () => {
      K.extrude([[0.12, -0.024], [0.14, -0.01], [0.14, 0.012], [0.12, 0.025], [-0.13, 0.025], [-0.13, -0.024]], -0.17, 0.17);
    });
  }
}

// A round drink dispenser on a folding table.
export function cooler(K, c = MAT.orange) {
  K.use(dim(c, 0.9), 0.38);
  K.lathe([[0.2, 0], [0.215, 0.03], [0.235, 0.46], [0.245, 0.47]], 16);
  K.use(dim(c, 0.6), 0.4);
  for (const z of [0.16, 0.3]) K.cyl(0, 0, z, z + 0.015, 0.224 + z * 0.045, 16, 0.225 + z * 0.045, false);
  K.use(MAT.white, 0.4);
  K.lathe([[0.25, 0.465], [0.255, 0.475], [0.255, 0.52], [0.24, 0.54], [0.14, 0.56], [0, 0.565]], 16);
  K.box(0, 0, 0.575, 0.04, 0.16, 0.025);
  for (const s of [-1, 1]) K.tube([[-0.06, s * 0.23, 0.4], [-0.06, s * 0.28, 0.41], [0.06, s * 0.28, 0.41], [0.06, s * 0.23, 0.4]], 0.014, 4);
  K.bar([0.2, 0, 0.07], [0.28, 0, 0.07], 0.022, 6, 0.02, true);
  K.use(MAT.black, 0.4); K.box(0.26, 0, 0.1, 0.02, 0.03, 0.02);
}
export function chestCooler(K, c) {
  K.use(c, 0.4); K.box(0, 0, 0.23, 0.45, 0.85, 0.38, 0.04, { low: 0.7 });
  K.use(MAT.white, 0.4); K.box(0, 0, 0.46, 0.47, 0.87, 0.09, 0.03);
  K.use(MAT.black, 0.6);
  for (const s of [-1, 1]) K.tube([[-0.1, s * 0.43, 0.34], [-0.1, s * 0.48, 0.3], [0.1, s * 0.48, 0.3], [0.1, s * 0.43, 0.34]], 0.015, 4);
  K.box(0.23, 0, 0.41, 0.02, 0.08, 0.06);
}
export function bottleCarrier(K, c) {
  K.use(MAT.black, 0.6);
  K.box(0, 0, 0.06, 0.22, 0.4, 0.12);
  K.tube([[0, -0.2, 0.1], [0, -0.2, 0.33], [0, 0.2, 0.33], [0, 0.2, 0.1]], 0.01, 4);
  K.use(c, 0.45);
  for (let i = 0; i < 4; i++) for (const s of [-1, 1]) { K.cyl(s * 0.052, -0.15 + i * 0.1, 0.1, 0.27, 0.04, 6, 0.04); }
  K.use(MAT.white, 0.5);
  for (let i = 0; i < 4; i++) for (const s of [-1, 1]) K.cyl(s * 0.052, -0.15 + i * 0.1, 0.27, 0.3, 0.03, 5, 0.015, false);
}
export function table(K, len, skirt) {
  const h = len / 2;
  K.use(MAT.white, 0.5); K.box(0, 0, 0.8, 0.8, len, 0.05, 0.015, { bottom: true });
  K.use(MAT.steel, 0.5);
  for (const s of [-1, 1]) {
    for (const a of [-1, 1]) K.bar([a * 0.32, s * (h - 0.2), 0], [a * 0.32, s * (h - 0.22), 0.78], 0.016, 5);
    K.bar([-0.32, s * (h - 0.21), 0.3], [0.32, s * (h - 0.21), 0.3], 0.012, 4);
  }
  if (skirt) {
    // Pleated cloth on three sides.
    K.use(skirt, 0.9, { grain: 0.2 });
    const pts = [];
    const side = (a, b, n) => { for (let i = 0; i <= n; i++) { const t = i / n, o = (i % 2) * 0.025; pts.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, o]); } };
    side([-0.4, -h, 0], [0.4, -h], 8); side([0.4, -h], [0.4, h], Math.round(len * 12)); side([0.4, h], [-0.4, h], 8);
    const row = (z, k) => pts.map(([x, y, o]) => [x + (x / 0.4) * o * k, y + (y / h) * o * k, z]);
    K.grid([row(0.06, 2), row(0.82, 0.3)]);
  }
}

// A big drum fan in a rolling frame.
export function fan(K, c) {
  const R = 0.62, z = 0.85;
  K.use(MAT.steel, 0.45);
  for (const s of [-1, 1]) {
    const y = s * (R + 0.06);
    K.tube([[-0.4, y, 0.1], [0, y, 0.1], [0, y, z + 0.05]], 0.025, 6);
    K.bar([0.35, y, 0.03], [0, y, 0.45], 0.02, 5);
    wheel(K, -0.4, y, 0.1, 0.05, 8); K.use(MAT.steel, 0.45);
  }
  K.bar([0, -R - 0.06, 0.14], [0, R + 0.06, 0.14], 0.02, 5);
  alongX(K, 0, 0, z, () => K.at(0, 0, 0, 0, () => {
    K.use(c, 0.4);
    K.lathe([[R - 0.04, -0.2], [R, -0.2], [R, 0.12], [R + 0.04, 0.16], [R + 0.04, 0.19], [R - 0.01, 0.19]], 20, { sharp: true });
    K.use(dim(c, 0.5), 0.6, { ao: 0.6 }); K.lathe([[R - 0.01, 0.19], [R - 0.01, -0.19]], 20);
    K.use([0.03, 0.03, 0.035], 0.8, { ao: 0.5 }); K.disc(0, 0, -0.15, R - 0.01, 16); K.disc(0, 0, -0.16, R - 0.01, 16, true);
    K.use([0.16, 0.165, 0.17], 0.4);
    for (let k = 0; k < 5; k++) K.at(0, 0, 0, (k * TAU) / 5, () => {
      const q = [[0.1, -0.06, -0.1], [R - 0.06, -0.16, -0.12], [R - 0.05, 0.1, -0.02], [0.1, 0.07, -0.02]];
      K.quad(...q); K.quad(q[3], q[2], q[1], q[0]);
    });
    K.use(MAT.black, 0.4); K.lathe([[0.14, -0.28], [0.14, 0], [0.1, 0.06], [0, 0.08]], 10);
    K.use(MAT.steel, 0.5);
    for (const r of [0.26, 0.44]) K.at(0, 0, 0.17, 0, () => K.torus(r, 0.007, 14, 3));
    for (let k = 0; k < 4; k++) { const a = (k * Math.PI) / 4; K.bar([Math.cos(a) * R, Math.sin(a) * R, 0.17], [-Math.cos(a) * R, -Math.sin(a) * R, 0.17], 0.006, 3); }
  }, 0.12));
}

// A road case with extruded edges, corners, latches and casters.
export function trunk(K, c, d = 0.8, l = 1.4, h = 0.9, { roll = true, lid = 0.7 } = {}) {
  const z0 = roll ? 0.1 : 0, top = z0 + h;
  if (roll) casters(K, d / 2 - 0.1, l / 2 - 0.12);
  K.use(c, 0.45, { grain: 0.25 }); K.box(0, 0, z0 + h / 2, d, l, h, 0.01, { low: 0.75 });
  K.use(MAT.alu, 0.35);
  const e = 0.035;
  for (const a of [-1, 1]) for (const b of [-1, 1]) K.box(a * d / 2, b * l / 2, z0 + h / 2, e, e, h);
  for (const z of [z0 + e / 2, z0 + h * lid, top - e / 2]) {
    for (const a of [-1, 1]) { K.box(a * d / 2, 0, z, 0.025, l, e); K.box(0, a * l / 2, z, d, 0.025, e); }
  }
  K.use(MAT.black, 0.5);
  K.box(d / 2 + 0.013, 0, z0 + h * lid, 0.004, l, 0.008);
  for (const s of [-1, 1]) {
    K.use([0.5, 0.5, 0.52], 0.3); K.box(d / 2 + 0.01, s * l * 0.28, z0 + h * lid, 0.025, 0.1, 0.12);
    K.use(MAT.steel, 0.4); K.box(0, s * (l / 2 + 0.005), z0 + h * 0.5, 0.18, 0.02, 0.12);
    K.use(MAT.black, 0.8); K.box(0, s * (l / 2 + 0.016), z0 + h * 0.5, 0.12, 0.008, 0.06);
  }
  return top;
}
export function duffel(K, c) {
  K.use(c, 0.85, { grain: 0.3 });
  alongY(K, 0, 0, 0.19, () => K.lathe([[0, -0.4], [0.16, -0.38], [0.2, -0.25], [0.21, 0.25], [0.16, 0.38], [0, 0.4]], 10, { sx: 0.92 }));
  K.use(MAT.black, 0.7);
  for (const s of [-1, 1]) alongY(K, 0, s * 0.15, 0.19, () => K.lathe([[0.215, -0.025], [0.215, 0.025]], 10, { sx: 0.92 }));
  K.tube([[0, -0.15, 0.37], [0.02, -0.08, 0.46], [0.02, 0.08, 0.46], [0, 0.15, 0.37]], 0.014, 4);
}

// A pop-up canopy; `walls` closes it in as a medical tent.
export function tent(K, c, trim, { w = 2.8, l = 3.2, walls = true } = {}) {
  const a = w / 2, b = l / 2, eave = 2.25, peak = 3.15;
  K.use(MAT.alu, 0.4);
  for (const i of [-1, 1]) for (const j of [-1, 1]) K.box(i * a, j * b, eave / 2, 0.05, 0.05, eave);
  K.use(MAT.black, 0.7);
  for (const i of [-1, 1]) for (const j of [-1, 1]) K.box(i * a, j * b, 0.06, 0.26, 0.26, 0.12, 0.03);
  const cs = [[a, -b], [a, b], [-a, b], [-a, -b]];
  for (let f = 0; f < 4; f++) {
    const p = cs[f], q = cs[(f + 1) % 4], nx = (p[0] + q[0]) / 2, ny = (p[1] + q[1]) / 2, nl = Math.hypot(nx, ny);
    const at = (t, o, z) => [p[0] + (q[0] - p[0]) * t + (nx / nl) * o, p[1] + (q[1] - p[1]) * t + (ny / nl) * o, z];
    // Roof panel, sagging a little between the ribs.
    K.use(c, 0.85, { grain: 0.2 });
    const roof = [0, 0.33, 0.66, 1].map((v) => [0, 0.25, 0.5, 0.75, 1].map((t) => { const e = at(t, 0.03, eave), s = Math.sin(t * Math.PI) * Math.sin(v * Math.PI) * 0.07 + Math.sin(v * Math.PI) * 0.08; return [e[0] * (1 - v * 0.98), e[1] * (1 - v * 0.98), eave + (peak - eave) * v - s]; }));
    K.grid(roof);
    K.use(dim(c, 0.7), 0.9, { ao: 0.55 }); K.grid(roof, { flip: true });
    K.use(trim, 0.85, { grain: 0.2 }); K.quad(at(0, 0.03, eave - 0.28), at(1, 0.03, eave - 0.28), at(1, 0.03, eave), at(0, 0.03, eave));
    K.use(dim(trim, 0.7), 0.9, { ao: 0.55 }); K.quad(at(1, 0.03, eave - 0.28), at(0, 0.03, eave - 0.28), at(0, 0.03, eave), at(1, 0.03, eave));
    if (!walls) { K.use(MAT.alu, 0.4); K.bar(at(0, -0.03, eave - 0.05), at(0.5, -0.03, eave - 0.45), 0.012, 4); K.bar(at(0.5, -0.03, eave - 0.45), at(1, -0.03, eave - 0.05), 0.012, 4); K.bar(at(0, -0.03, eave - 0.45), at(0.5, -0.03, eave - 0.05), 0.012, 4); K.bar(at(0.5, -0.03, eave - 0.05), at(1, -0.03, eave - 0.45), 0.012, 4); continue; }
    // Walls with soft folds; the front one is tied partly open.
    const spans = f === 0 ? [[0, 0.34], [0.66, 1]] : [[0, 1]];
    for (const [t0, t1] of spans) {
      const N = Math.max(4, Math.round((t1 - t0) * 16));
      const g = [0.05, 0.8, 1.5, eave - 0.25].map((z, r) => Array.from({ length: N + 1 }, (_, i) => {
        const u = i / N;
        let t = t0 + (t1 - t0) * u;
        if (f === 0) { const pull = [0.02, 0.16, 0.08, 0][r]; t = t0 > 0 ? t + pull * (1 - u) : t - pull * u; }
        return at(t, 0.005 + Math.sin(i * 1.9 + f) * (r === 3 ? 0.005 : 0.022), z);
      }));
      K.use(dim(c, 0.9), 0.9, { grain: 0.25 }); K.grid(g, { ao: (i) => [0.8, 0.95, 0.9, 0.7][i] });
      K.use(dim(c, 0.5), 0.9, { ao: 0.4 }); K.grid(g, { flip: true });
    }
  }
  if (walls) { K.use([0.03, 0.03, 0.035], 0.9, { ao: 0.5 }); K.quad([-a, -b, 0.01], [a, -b, 0.01], [a, b, 0.01], [-a, b, 0.01]); }
}

// A medical cart parked along the sideline.
export function cart(K, c, trim) {
  K.at(0, 0, 0, H, () => {
    for (const x of [-0.9, 0.9]) for (const y of [-0.6, 0.6]) wheel(K, x, y, 0.24, 0.2, 14);
    K.use(MAT.black, 0.6);
    K.box(0, 0, 0.34, 2.3, 1.0, 0.12, 0, { bottom: true });
    K.tube([[1.42, -0.5, 0.42], [1.5, -0.3, 0.42], [1.5, 0.3, 0.42], [1.42, 0.5, 0.42]], 0.04, 6);
    K.use(c, 0.28);
    // Front cowl, floor and the body under the seat.
    K.extrude([[0.62, 0.36], [0.66, 0.5], [1.2, 0.5], [1.28, 0.36], [1.44, 0.4], [1.46, 0.62], [1.4, 0.8], [1.25, 0.92], [0.95, 1.05], [0.8, 1.2], [0.72, 1.18], [0.66, 0.95]], -0.68, 0.68);
    K.extrude([[0, 0.36], [0.64, 0.36], [0.64, 0.44], [0, 0.44]], -0.64, 0.64);
    K.extrude([[-0.62, 0.36], [0, 0.36], [0, 0.72], [-0.55, 0.74], [-0.62, 0.68]], -0.66, 0.66);
    K.use(trim, 0.35);
    for (const s of [-1, 1]) { K.box(1.1, s * 0.685, 0.66, 0.6, 0.01, 0.08); K.box(-0.3, s * 0.665, 0.55, 0.56, 0.01, 0.08); }
    K.use(MAT.black, 0.55);
    K.box(-0.27, 0, 0.8, 0.56, 1.26, 0.14, 0.05);
    K.at(-0.6, 0, 1.08, 0, () => K.box(0, 0, 0, 0.12, 1.26, 0.42, 0.04), -0.2);
    K.bar([0.7, 0.3, 1.0], [0.45, 0.3, 1.25], 0.025, 6);
    K.at(0.45, 0.3, 1.26, 0, () => { K.torus(0.17, 0.018, 14, 4); K.bar([0, -0.17, 0], [0, 0.17, 0], 0.015, 4); }, -0.8);
    for (const s of [-1, 1]) { K.bar([0.85, s * 0.56, 1.05], [0.55, s * 0.56, 2.05], 0.025, 6); K.bar([-0.6, s * 0.56, 0.74], [-0.6, s * 0.56, 2.05], 0.025, 6); }
    // Rear deck with a stretcher pad.
    K.box(-1.1, 0, 0.72, 0.95, 1.3, 0.08, 0, { bottom: true });
    K.use(trim, 0.5); K.box(-1.1, 0, 0.82, 0.9, 0.62, 0.12, 0.04); K.box(-1.1, -0.48, 0.8, 0.85, 0.26, 0.08, 0.02);
    K.box(-1.1, 0.48, 0.8, 0.85, 0.26, 0.08, 0.02);
    K.use(MAT.black, 0.7); for (const x of [-1.35, -0.95]) K.box(x, 0, 0.885, 0.06, 0.64, 0.01);
    K.use(MAT.steel, 0.4); K.tube([[-1.5, -0.64, 0.76], [-1.45, -0.64, 1.0], [-0.7, -0.64, 1.0], [-0.68, -0.64, 0.76]], 0.015, 4);
    K.use(c, 0.35); K.box(-0.02, 0, 2.1, 1.55, 1.36, 0.09, 0.04, { bottom: true });
    K.use([0.7, 0.68, 0.6], 0.15); for (const s of [-1, 1]) K.box(1.4, s * 0.45, 0.78, 0.06, 0.2, 0.1);
  });
}

// A broadcast camera on a heavy tripod, looking along +x.
export function broadcastCamera(K) {
  const z = 1.42;
  for (let k = 0; k < 3; k++) {
    const a = (k * TAU) / 3, c = Math.cos(a), s = Math.sin(a);
    K.use(MAT.black, 0.4);
    for (const o of [-0.05, 0.05]) K.bar([c * 0.06 - s * o, s * 0.06 + c * o, z - 0.1], [c * 0.32 - s * o * 0.6, s * 0.32 + c * o * 0.6, z * 0.5], 0.018, 5);
    K.use([0.1, 0.1, 0.11], 0.4);
    K.bar([c * 0.28, s * 0.28, z * 0.56], [c * 0.58, s * 0.58, 0.04], 0.02, 6);
    K.use([0.35, 0.04, 0.03], 0.5); K.box(c * 0.31, s * 0.31, z * 0.51, 0.06, 0.06, 0.06);
    K.use(MAT.black, 0.6);
    K.bar([0, 0, 0.5], [c * 0.4, s * 0.4, 0.47], 0.012, 4);
    K.cyl(c * 0.58, s * 0.58, 0, 0.05, 0.05, 6, 0.03);
  }
  K.use(MAT.black, 0.4);
  K.lathe([[0.08, z - 0.14], [0.09, z - 0.05], [0.07, z], [0.07, z + 0.08]], 10);
  K.box(0, 0, z + 0.1, 0.36, 0.14, 0.04);
  const cz = z + 0.27;
  K.use([0.09, 0.095, 0.105], 0.4);
  K.extrude([[-0.25, cz - 0.13], [0.22, cz - 0.13], [0.22, cz + 0.12], [0.15, cz + 0.15], [-0.22, cz + 0.15], [-0.27, cz + 0.08]], -0.1, 0.1);
  K.use([0.3, 0.31, 0.33], 0.4); K.box(0, -0.102, cz, 0.3, 0.01, 0.14);
  K.use(MAT.black, 0.5);
  K.box(-0.33, 0, cz - 0.02, 0.13, 0.15, 0.22, 0.02);
  K.tube([[0.2, 0, cz + 0.15], [0.15, 0, cz + 0.22], [-0.15, 0, cz + 0.22], [-0.2, 0, cz + 0.15]], 0.016, 5);
  alongX(K, 0.22, 0, cz, () => {
    K.use(MAT.black, 0.4);
    K.lathe([[0.07, 0], [0.085, 0.05], [0.085, 0.16], [0.075, 0.18], [0.075, 0.3], [0.1, 0.36]], 12);
    K.use(MAT.grey, 0.6); K.cyl(0, 0, 0.2, 0.25, 0.08, 12, 0.08, false);
    K.use(MAT.black, 0.5); K.cyl(0, 0, 0.36, 0.48, 0.1, 12, 0.13, false);
    K.use([0.01, 0.015, 0.03], 0.08); K.disc(0, 0, 0.45, 0.125, 12);
  });
  K.use(MAT.black, 0.5);
  K.box(0.22, 0.05, cz + 0.24, 0.1, 0.26, 0.1, 0.02);
  // A monitor on the side and the pan bar.
  K.use([0.03, 0.03, 0.035], 0.4); K.box(-0.08, 0.08, cz + 0.33, 0.06, 0.28, 0.19, 0.015);
  K.bar([-0.06, 0, cz + 0.2], [-0.06, 0.05, cz + 0.3], 0.016, 4);
  K.use([0.03, 0.05, 0.08], 0.2, { glow: 0.4 }); K.box(-0.112, 0.08, cz + 0.33, 0.005, 0.24, 0.15);
  K.use(MAT.steel, 0.4); K.bar([0, -0.08, z + 0.05], [-0.4, -0.14, z + 0.08], 0.014, 5); K.bar([0.05, 0.08, z + 0.05], [-0.38, 0.12, z + 0.03], 0.014, 5);
  cable(K, [[-0.3, 0.05, cz - 0.1], [-0.3, 0.12, 1.1], [-0.2, 0.2, 0.4], [-0.1, 0.35, 0.02], [-0.4, 0.8, 0.02], [-1.3, 1.1, 0.02], [-2.0, 1.0, 0.02], [-2.9, 1.6, 0.02]]);
}
export function cable(K, pts, r = 0.014) {
  K.use(MAT.rubber, 0.6);
  // Rounded through the points.
  const out = [pts[0]];
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i], b = pts[i + 1];
    out.push(a.map((v, k) => v * 0.75 + b[k] * 0.25), a.map((v, k) => v * 0.25 + b[k] * 0.75));
  }
  out.push(pts[pts.length - 1]);
  K.tube(out, r, 4);
}
export function reel(K, c = [0.6, 0.3, 0.02]) {
  K.use(MAT.steel, 0.45);
  for (const s of [-1, 1]) { K.tube([[0.28, s * 0.24, 0.02], [0, s * 0.24, 0.42], [-0.28, s * 0.24, 0.02], [0.28, s * 0.24, 0.02]], 0.018, 4); K.bar([0, s * 0.24, 0.42], [-0.1, s * 0.24, 0.82], 0.018, 4); }
  K.bar([-0.1, -0.24, 0.82], [-0.1, 0.24, 0.82], 0.02, 5);
  alongY(K, 0, 0, 0.4, () => {
    K.use(c, 0.4);
    for (const s of [-1, 1]) { const z = s * 0.17; K.cyl(0, 0, z - 0.012, z + 0.012, 0.3, 16, 0.3); K.disc(0, 0, z - 0.012, 0.3, 16, true); }
    K.use([0.03, 0.03, 0.035], 0.55);
    K.lathe(Array.from({ length: 9 }, (_, i) => [i % 2 ? 0.23 : 0.215, -0.16 + i * 0.04]), 14);
    K.use(MAT.black, 0.5); K.cyl(0, 0, -0.24, 0.24, 0.04, 6);
  });
}
export function coil(K, r = 0.3) {
  K.use(MAT.rubber, 0.6);
  for (let i = 0; i < 2; i++) K.at(i * 0.03, i * -0.02, 0.02 + i * 0.022, 0, () => K.torus(r - i * 0.015, 0.016, 14, 3));
}
// Folding chair facing +x.
export function chair(K, c) {
  K.use(MAT.steel, 0.45);
  for (const s of [-1, 1]) { K.bar([0.22, s * 0.22, 0], [-0.25, s * 0.22, 0.92], 0.013, 4); K.bar([-0.25, s * 0.23, 0], [0.18, s * 0.23, 0.48], 0.013, 4); }
  K.use(c, 0.5);
  K.box(0.02, 0, 0.49, 0.42, 0.42, 0.03, 0.01);
  K.at(-0.22, 0, 0.82, 0, () => K.box(0, 0, 0, 0.025, 0.43, 0.2, 0.01), -0.4);
}
export function bin(K) {
  K.use([0.05, 0.055, 0.06], 0.7, { grain: 0.3 });
  K.lathe([[0.24, 0], [0.3, 0.75], [0.32, 0.77], [0.32, 0.82], [0.28, 0.82], [0.25, 0.5]], 12, { sharp: true });
  K.use([0.01, 0.01, 0.01], 0.9, { ao: 0.4 }); K.disc(0, 0, 0.55, 0.26, 10);
}
// A treatment table.
export function trainer(K, c) {
  K.use(c, 0.5); K.box(0, 0, 0.86, 0.7, 2.0, 0.12, 0.04, { bottom: true });
  K.use(MAT.alu, 0.4);
  for (const a of [-1, 1]) { for (const b of [-1, 1]) K.bar([a * 0.3, b * 0.9, 0], [a * 0.3, b * 0.9, 0.8], 0.02, 5); K.bar([a * 0.3, -0.9, 0.3], [a * 0.3, 0.9, 0.3], 0.015, 4); }
  K.use([0.6, 0.08, 0.03], 0.5); K.box(0, 0.4, 0.42, 0.4, 0.5, 0.24, 0.04);
}
