// Builds a venue's geometry and works out how much sky each part sees.
import { progressed } from "../render/progress.js";
import { K, clamp, mix, sub, cross, norm } from "./kit.js";
import { createOcclusion } from "./occlusion.js";
import { venueSteps, venueOf } from "./venues.js";

const WEIGHT = { [K.cushion]: 110, [K.cloth]: 170, [K.steel]: 110, [K.leaf]: 120, [K.lamp]: 60, [K.glow]: 60 };

function pack(C) {
  const pos = new Float32Array(C.pos), n = pos.length / 3, nrm = new Float32Array(pos.length);
  const p = (i) => [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]];
  for (let i = 0; i < n; i += 4) {
    const N = norm(cross(sub(p(i + 2), p(i)), sub(p(i + 3), p(i + 1))));
    for (let k = 0; k < 4; k++) nrm.set(N, (i + k) * 3);
  }
  return { pos, nrm, uv: new Float32Array(C.uv), ex: new Float32Array(C.ex), loc: new Float32Array(C.loc), idx: n < 65536 ? new Uint16Array(C.idx) : new Uint32Array(C.idx), count: n };
}

const AO = new Float32Array(257).map((_, i) => 0.14 + 0.86 * Math.pow(i / 256, 1.25));

// The work in steps, so that a page can breathe between them.
function* make(v) {
  let t0 = performance.now(), spent = 0;
  const it = venueSteps(v);
  let r = it.next();
  while (!r.done) { spent += performance.now() - t0; yield; t0 = performance.now(); r = it.next(); }
  const { S, ext, dyes } = r.value;
  const shell = S.B.done(), far = S.far.done();
  const signs = pack(S.signs), live = pack(S.live), glass = pack(S.glass), rails = pack(S.rails);
  spent += performance.now() - t0;
  const ms = { build: spent, shade: 0 };
  yield;
  let t1 = performance.now();
  const lap = () => { ms.shade += performance.now() - t1; };

  const O = createOcclusion();
  const { pos, nrm, col, mat } = shell;
  const weight = (i) => WEIGHT[mat[i * 4]] ?? 255;
  for (let t = 0; t < shell.idx.length; t += 60000) {
    O.fill(shell.pos, shell.idx, weight, t, Math.min(shell.idx.length, t + 60000));
    lap(); yield; t1 = performance.now();
  }
  for (const C of [signs, live, glass]) O.fill(C.pos, C.idx);
  shell.sky = new Uint8Array(shell.count);
  for (let i0 = 0; i0 < shell.count; i0 += 8000) {
    for (let i = i0, e = Math.min(shell.count, i0 + 8000); i < e; i++) {
      const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2], nx = nrm[i * 4] / 127, ny = nrm[i * 4 + 1] / 127, nz = nrm[i * 4 + 2] / 127;
      col[i * 4 + 3] = (col[i * 4 + 3] * AO[(O.sky(x, y, z, nx, ny, nz) * 256) | 0] + 0.5) | 0;
      shell.sky[i] = nz > -0.2 ? (255 * O.open(x + nx * 1.2, y + ny * 1.2, z + nz)) | 0 : 0;
    }
    lap(); yield; t1 = performance.now();
  }
  far.sky = new Uint8Array(far.count).fill(255);
  for (const C of [signs, live, glass, rails]) for (let i = 0; i < C.count; i += 4) {
    const c = (k) => (C.pos[i * 3 + k] + C.pos[i * 3 + 6 + k]) / 2;
    const n = C === rails ? [0, 0, 1] : [C.nrm[i * 3], C.nrm[i * 3 + 1], C.nrm[i * 3 + 2]];
    const ao = 0.4 + 0.6 * O.sky(c(0), c(1), c(2), n[0], n[1], n[2]);
    for (let k = i; k < i + 4; k++) if (C === glass) C.loc[k * 2] = ao; else C.ex[k * 4 + 3] = ao;
  }
  // Seats: sampled every few, since neighbours see the same sky.
  let seen = 1;
  const seats = S.seats;
  for (let i = 0; i < seats.length; i++) {
    const s = seats[i];
    if (i % 6 === 0 || s.section !== seats[i - 1].section) seen = clamp(mix(0.4, 1, Math.pow(O.sky(s.x, s.y, s.z + 1.2, Math.cos(s.yaw) * 0.6, Math.sin(s.yaw) * 0.6, 0.8), 1.1)));
    s.sky = seen;
    if (i % 15000 === 14999) { lap(); yield; t1 = performance.now(); }
  }
  lap();
  spent += ms.shade;
  return { key: v.shape, dyes, ext, shell, far, signs, live, glass, rails, seats, screens: S.screens, lamps: S.lamps, flags: S.flags, banks: S.banks, ms: { ...ms, all: spent } };
}

// The last venue built is kept: a change of weather, or of teams that
// play in the same kind of stadium, reuses it.
let kept = null;
const keep = (G) => (kept = G);

export function stadiumGeometry(theme) {
  const v = venueOf(theme);
  if (!kept || kept.key !== v.shape) {
    const it = make(v);
    let r = it.next();
    while (!r.done) r = it.next();
    keep(r.value);
  }
  return { ...kept, venue: v };
}

// The same, a slice at a time, ahead of createStadium().
export async function prepareStadium(theme, slice = 20) {
  const v = venueOf(theme);
  if (kept && kept.key === v.shape) return;
  const it = make(v);
  let t = performance.now();
  for (;;) {
    const r = it.next();
    if (r.done) { keep(r.value); return; }
    if (performance.now() - t > slice) {
      progressed();
      await new Promise((go) => setTimeout(go, 0));
      t = performance.now();
    }
  }
}

// Lets go of the kept venue, emptying what it was built from. Whoever
// asks next builds it anew. Screens, lamps and banks stay as they are.
export function forgetStadium(G) {
  if (!kept || !G || kept.shell !== G.shell) return false;
  const K = kept;
  kept = null;
  for (const k of ["shell", "far", "signs", "live", "glass", "rails"]) for (const a in K[k]) if (ArrayBuffer.isView(K[k][a])) K[k][a] = null;
  K.dyes.length = 0;
  K.seats.length = 0;
  K.flags.length = 0;
  return true;
}
