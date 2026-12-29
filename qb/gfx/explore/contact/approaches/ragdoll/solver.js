// Compact position-based (XPBD, substepped) solver for two articulated
// bodies. Bodies are point masses joined by distance and range constraints,
// driven by implicit PD motors, and collide through the capsules in body.js.

// Particles of one man. Gut and sternum sit off the torso plane so that
// each half of the trunk has a full orientation.
export const PEL = 0, HL = 1, HR = 2, GUT = 3, CH = 4, SL = 5, SR = 6, ST = 7, HEAD = 8;
export const EL = 9, ER = 10, WL = 11, WR = 12, KL = 13, KR = 14, AL = 15, AR = 16;
export const NP = 17;
export const N = NP * 2;
export const LOWER = [PEL, HL, HR, GUT], UPPER = [CH, SL, SR, ST], TRUNK = [...LOWER, ...UPPER];
export const G = 10.7; // yd/s^2

// Reference cluster for each particle's muscle (0 lower trunk, 1 upper, -1 none).
export const PARENT = Int8Array.from([-1, -1, -1, -1, 0, 0, 0, 0, 1, 1, 1, 1, 1, 0, 0, 0, 0]);

const F = (n) => new Float64Array(n);

// Orthonormal frame of a cluster: o = origin, axes left/up/fwd in out[o..o+11].
export function frameOf(X, c, o, out, at) {
  const a = (c + o) * 3, l = (c + o + 1) * 3, r = (c + o + 2) * 3, f = (c + o + 3) * 3;
  let ux, uy, uz, lx = X[l] - X[r], ly = X[l + 1] - X[r + 1], lz = X[l + 2] - X[r + 2];
  const n = 1 / (Math.sqrt(lx * lx + ly * ly + lz * lz) || 1);
  lx *= n; ly *= n; lz *= n;
  if (o === 0) {
    // Pelvis: left axis leads, forward from the gut point.
    ux = X[f] - X[a]; uy = X[f + 1] - X[a + 1]; uz = X[f + 2] - X[a + 2];
    const d = ux * lx + uy * ly + uz * lz; ux -= lx * d; uy -= ly * d; uz -= lz * d;
    const m = 1 / (Math.sqrt(ux * ux + uy * uy + uz * uz) || 1); ux *= m; uy *= m; uz *= m;
    // up = fwd x left
    out[at + 6] = uy * lz - uz * ly; out[at + 7] = uz * lx - ux * lz; out[at + 8] = ux * ly - uy * lx;
    out[at + 9] = ux; out[at + 10] = uy; out[at + 11] = uz;
  } else {
    ux = (X[l] + X[r]) * 0.5 - X[a]; uy = (X[l + 1] + X[r + 1]) * 0.5 - X[a + 1]; uz = (X[l + 2] + X[r + 2]) * 0.5 - X[a + 2];
    const d = ux * lx + uy * ly + uz * lz; ux -= lx * d; uy -= ly * d; uz -= lz * d;
    const m = 1 / (Math.sqrt(ux * ux + uy * uy + uz * uz) || 1); ux *= m; uy *= m; uz *= m;
    out[at + 6] = ux; out[at + 7] = uy; out[at + 8] = uz;
    out[at + 9] = ly * uz - lz * uy; out[at + 10] = lz * ux - lx * uz; out[at + 11] = lx * uy - ly * ux;
  }
  out[at] = X[a]; out[at + 1] = X[a + 1]; out[at + 2] = X[a + 2];
  out[at + 3] = lx; out[at + 4] = ly; out[at + 5] = lz;
}

export class World {
  constructor(substeps = 4) {
    this.sub = substeps;
    this.x = F(N * 3); this.p = F(N * 3); this.v = F(N * 3); this.start = F(N * 3);
    this.w = F(N); this.w0 = F(N); this.m = F(N);
    // External motors (balance and support).
    this.goal = F(N * 3); this.gvel = F(N * 3); this.om = F(N); this.omZ = F(N); this.maxA = F(N);
    this.anti = F(N); // gravity compensation 0..1
    this.zeta = 1;
    // Muscles that pull a joint toward a spot in its parent cluster's frame.
    this.mus = F(N); this.mloc = F(N * 3); this.mmax = 400;
    this.damp = F(N); // joint damping toward the trunk's mean velocity
    this.force = F(N * 3); // extra acceleration this frame
    this.gr = F(N); this.fric = F(N);
    this.links = [];
    this.fr = F(48); this.tfr = F(48);
    this.cv = F(12);
    this.caps = [];
    this.mc = F(6); this.si = new Int32Array(8); this.sw = F(8); this.sn = new Int32Array(8); this.gf = F(3);
    this.grips = [];
    this.collide = 1; this.maxPush = 0.02; this.margin = 0.01;
    this.hinges = []; this.rigid = []; this.limit = 1;
    this.air = 0.1;
    this.bodyFric = 0.1; this.kill = 0.3; this.stiff = 0.5;
    this.sepX = 1; this.sepY = 0;
    this.acc = F(N * 3);
  }

  mass(i, m) { this.m[i] = m; this.w0[i] = this.w[i] = 1 / m; }
  // kind 0 exact, 1 min, 2 max
  link(a, b, len, kind = 0, stiff = 1) { this.links.push(a * 3, b * 3, len, kind, stiff); this.lk = null; }

  // Capsule whose ends ride on particles. e = [i, j, t]
  cap(owner, ea, eb, r) {
    const c = { id: this.caps.length, owner, ea, eb, r, rigid: false, mTot: 1, rep: ea[0], offA: [0, 0, 0], offB: [0, 0, 0] };
    this.caps.push(c);
    return c;
  }
  // Keeps a four-point cluster rigid about its centroid.
  cluster(first, pts) {
    const c = [0, 0, 0];
    for (const p of pts) for (let d = 0; d < 3; d++) c[d] += p[d] / 4;
    const rest = new Float64Array(12);
    pts.forEach((p, i) => { for (let d = 0; d < 3; d++) rest[i * 3 + d] = p[d] - c[d]; });
    this.rigid.push({ first, base: first < NP ? 0 : NP, rest, f: F(12) });
  }
  solidify({ first, base, rest, f }) {
    const X = this.x, j0 = first * 3;
    frameOf(X, base, first - base, f, 0);
    const cx = (X[j0] + X[j0 + 3] + X[j0 + 6] + X[j0 + 9]) / 4, cy = (X[j0 + 1] + X[j0 + 4] + X[j0 + 7] + X[j0 + 10]) / 4, cz = (X[j0 + 2] + X[j0 + 5] + X[j0 + 8] + X[j0 + 11]) / 4;
    for (let i = 0; i < 12; i += 3) {
      const a = rest[i], b = rest[i + 1], c = rest[i + 2];
      X[j0 + i] = cx + f[3] * a + f[6] * b + f[9] * c; X[j0 + i + 1] = cy + f[4] * a + f[7] * b + f[10] * c; X[j0 + i + 2] = cz + f[5] * a + f[8] * b + f[11] * c;
    }
  }
  prepare(pairs) {
    this.lk = F(this.links);
    const ex = [];
    for (let q = 0; q < this.links.length; q += 5) {
      const a = (this.links[q] / 3) % NP, b = (this.links[q + 1] / 3) % NP;
      // Links inside a cluster are settled once it is made solid.
      if (this.links[q + 3] !== 0 || (b < 8 && (a < 4) === (b < 4))) continue;
      ex.push(...this.links.slice(q, q + 5));
    }
    this.lkEx = F(ex);
    const nc = this.caps.length;
    this.cw = F(nc * 6); this.box = F(nc * 6);
    this.cand0 = Int32Array.from(pairs); this.cand = new Int32Array(pairs.length); this.ncand = 0;
    this.trunkCaps = [0, 1].map((k) => Int32Array.from(this.caps.filter((c) => c.rigid && c.owner === k).map((c) => c.id * 6)));
  }

  frames(X = this.x, out = this.fr) { frameOf(X, 0, 0, out, 0); frameOf(X, 0, 4, out, 12); frameOf(X, NP, 0, out, 24); frameOf(X, NP, 4, out, 36); }

  // Store muscle targets (world array T) in their parent frames.
  setMuscles(T) {
    const fr = this.tfr, L = this.mloc;
    this.frames(T, fr);
    for (let i = 0; i < N; i++) {
      const par = PARENT[i % NP]; if (par < 0) continue;
      const f = ((i < NP ? 0 : 2) + par) * 12, j = i * 3;
      const dx = T[j] - fr[f], dy = T[j + 1] - fr[f + 1], dz = T[j + 2] - fr[f + 2];
      L[j] = dx * fr[f + 3] + dy * fr[f + 4] + dz * fr[f + 5];
      L[j + 1] = dx * fr[f + 6] + dy * fr[f + 7] + dz * fr[f + 8];
      L[j + 2] = dx * fr[f + 9] + dy * fr[f + 10] + dz * fr[f + 11];
    }
  }

  capAt(i) {
    const c = this.caps[i], X = this.x, W = this.cw, k = i * 6;
    let e = c.ea, a = e[0] * 3, b = e[1] * 3, t = e[2], o = c.offA;
    W[k] = X[a] + (X[b] - X[a]) * t + o[0]; W[k + 1] = X[a + 1] + (X[b + 1] - X[a + 1]) * t + o[1]; W[k + 2] = X[a + 2] + (X[b + 2] - X[a + 2]) * t + o[2];
    e = c.eb; a = e[0] * 3; b = e[1] * 3; t = e[2]; o = c.offB;
    W[k + 3] = X[a] + (X[b] - X[a]) * t + o[0]; W[k + 4] = X[a + 1] + (X[b + 1] - X[a + 1]) * t + o[1]; W[k + 5] = X[a + 2] + (X[b + 2] - X[a + 2]) * t + o[2];
  }

  broad(slack) {
    const P = this.cand0, W = this.cw, X = this.box, C = this.caps; let n = 0;
    for (let i = 0; i < C.length; i++) {
      this.capAt(i);
      const r = C[i].r + (this.margin + slack) / 2;
      for (let a = i * 6, e = a + 3; a < e; a++) {
        const u = W[a], v = W[a + 3];
        X[a] = (u < v ? u : v) - r; X[a + 3] = (u < v ? v : u) + r;
      }
    }
    for (let q = 0; q < P.length; q += 2) {
      const a = P[q] * 6, b = P[q + 1] * 6;
      if (X[a] > X[b + 3] || X[b] > X[a + 3] || X[a + 1] > X[b + 4] || X[b + 1] > X[a + 4] || X[a + 2] > X[b + 5] || X[b + 2] > X[a + 5]) continue;
      this.cand[n++] = P[q]; this.cand[n++] = P[q + 1];
    }
    this.ncand = n;
  }

  step(dt) {
    const S = this.sub, h = dt / S, X = this.x, P = this.p, V = this.v, W = this.w;
    this.broad(0.12);
    this.start.set(X);
    const mc = this.mc;
    for (let s = 0; s < S; s++) {
      const u = (s + 1) / S, back = (u - 1) * dt;
      // Mean trunk velocity per man for joint damping.
      for (let k = 0; k < 2; k++) {
        let mx = 0, my = 0, mz = 0, mm = 0;
        for (let t = 0; t < 8; t++) { const i = k * NP + TRUNK[t], m = this.m[i]; mx += V[i * 3] * m; my += V[i * 3 + 1] * m; mz += V[i * 3 + 2] * m; mm += m; }
        mc[k * 3] = mx / mm; mc[k * 3 + 1] = my / mm; mc[k * 3 + 2] = mz / mm;
        for (let f = 0; f < 2; f++) {
          let ax = 0, ay = 0, az = 0;
          for (let t = 0; t < 4; t++) { const j = (k * NP + f * 4 + t) * 3; ax += V[j]; ay += V[j + 1]; az += V[j + 2]; }
          const q = (k * 2 + f) * 3; this.cv[q] = ax / 4; this.cv[q + 1] = ay / 4; this.cv[q + 2] = az / 4;
        }
      }
      this.frames();
      const fr = this.fr, acc = this.acc, L = this.mloc, air = 1 - this.air * h;
      acc.fill(0);
      for (let i = 0; i < N; i++) {
        if (W[i] === 0) continue;
        const j = i * 3, k = i < NP ? 0 : 1;
        let ax = this.force[j], ay = this.force[j + 1], az = this.force[j + 2] - G * (1 - this.anti[i]);
        const om = this.om[i], omz = this.omZ[i];
        if (om > 0 || omz > 0) {
          const gx = this.goal[j] + this.gvel[j] * back - X[j], gy = this.goal[j + 1] + this.gvel[j + 1] * back - X[j + 1], gz = this.goal[j + 2] + this.gvel[j + 2] * back - X[j + 2];
          const kp = om * om, kd = 2 * this.zeta * om, den = 1 / (1 + kd * h + kp * h * h);
          let fx = (kp * gx + kd * (this.gvel[j] - V[j])) * den, fy = (kp * gy + kd * (this.gvel[j + 1] - V[j + 1])) * den, fz = 0;
          if (omz > 0) { const kz = omz * omz, dz = 2 * this.zeta * omz; fz = (kz * gz + dz * (this.gvel[j + 2] - V[j + 2])) / (1 + dz * h + kz * h * h); }
          const lim = this.maxA[i];
          if (lim > 0) { const l2 = fx * fx + fy * fy + fz * fz; if (l2 > lim * lim) { const c = lim / Math.sqrt(l2); fx *= c; fy *= c; fz *= c; } }
          ax += fx; ay += fy; az += fz;
        }
        const mw = this.mus[i];
        if (mw > 0) {
          const par = PARENT[i - k * NP], fi = k * 2 + par, f = fi * 12, q = fi * 3;
          const l0 = L[j], l1 = L[j + 1], l2 = L[j + 2];
          const gx = fr[f] + fr[f + 3] * l0 + fr[f + 6] * l1 + fr[f + 9] * l2 - X[j];
          const gy = fr[f + 1] + fr[f + 4] * l0 + fr[f + 7] * l1 + fr[f + 10] * l2 - X[j + 1];
          const gz = fr[f + 2] + fr[f + 5] * l0 + fr[f + 8] * l1 + fr[f + 11] * l2 - X[j + 2];
          const kp = mw * mw, kd = 1.6 * mw, den = 1 / (1 + kd * h + kp * h * h);
          let fx = (kp * gx + kd * (this.cv[q] - V[j])) * den, fy = (kp * gy + kd * (this.cv[q + 1] - V[j + 1])) * den, fz = (kp * gz + kd * (this.cv[q + 2] - V[j + 2])) * den;
          const n2 = fx * fx + fy * fy + fz * fz, lim = this.mmax;
          if (n2 > lim * lim) { const c = lim / Math.sqrt(n2); fx *= c; fy *= c; fz *= c; }
          ax += fx; ay += fy; az += fz;
        }
        acc[j] += ax; acc[j + 1] += ay; acc[j + 2] += az;
      }
      for (let g = 0; g < this.grips.length; g++) this.grip(this.grips[g], h);
      for (let i = 0; i < N; i++) {
        const j = i * 3;
        P[j] = X[j]; P[j + 1] = X[j + 1]; P[j + 2] = X[j + 2];
        if (W[i] === 0) {
          const o = this.start;
          X[j] = o[j] + (this.goal[j] - o[j]) * u; X[j + 1] = o[j + 1] + (this.goal[j + 1] - o[j + 1]) * u; X[j + 2] = o[j + 2] + (this.goal[j + 2] - o[j + 2]) * u;
          continue;
        }
        let vx = (V[j] + acc[j] * h) * air, vy = (V[j + 1] + acc[j + 1] * h) * air, vz = (V[j + 2] + acc[j + 2] * h) * air;
        const d = this.damp[i];
        if (d > 0) { const c = Math.min(1, d * h), q = i < NP ? 0 : 3; vx += (mc[q] - vx) * c; vy += (mc[q + 1] - vy) * c; vz += (mc[q + 2] - vz) * c; }
        X[j] += vx * h; X[j + 1] += vy * h; X[j + 2] += vz * h;
      }
      this.solveLinks();
      this.frames();
      for (let q = 0; q < this.hinges.length; q++) this.hinges[q](this);
      if (this.collide > 0 && this.ncand) this.solveContacts();
      this.ground();
      this.solveLinks();
      for (let q = 0; q < this.rigid.length; q++) this.solidify(this.rigid[q]);
      this.solveLinks(this.lkEx);
      const ih = 1 / h;
      for (let j = 0; j < N * 3; j++) V[j] = (X[j] - P[j]) * ih;
    }
    this.force.fill(0);
  }

  solveLinks(K = this.lk) {
    const X = this.x, W = this.w;
    for (let q = 0; q < K.length; q += 5) {
      const a = K[q], b = K[q + 1], L = K[q + 2], kind = K[q + 3];
      const wa = W[a / 3], wb = W[b / 3], ws = wa + wb;
      if (ws === 0) continue;
      const dx = X[a] - X[b], dy = X[a + 1] - X[b + 1], dz = X[a + 2] - X[b + 2];
      const d2 = dx * dx + dy * dy + dz * dz;
      if (kind === 1 ? d2 >= L * L : kind === 2 ? d2 <= L * L : false) continue;
      const d = Math.sqrt(d2) || 1e-9, c = ((d - L) / d / ws) * K[q + 4];
      X[a] -= dx * c * wa; X[a + 1] -= dy * c * wa; X[a + 2] -= dz * c * wa;
      X[b] += dx * c * wb; X[b + 1] += dy * c * wb; X[b + 2] += dz * c * wb;
    }
  }

  ground() {
    const X = this.x, P = this.p;
    for (let i = 0; i < N; i++) {
      const r = this.gr[i]; if (r <= 0 || this.w[i] === 0) continue;
      const j = i * 3, pen = r - X[j + 2];
      if (pen <= 0) continue;
      X[j + 2] = r;
      const dx = X[j] - P[j], dy = X[j + 1] - P[j + 1], d = Math.sqrt(dx * dx + dy * dy);
      if (d > 1e-9) {
        const mu = this.fric[i] * Math.min(pen, 0.05), c = d <= mu * 1.2 ? 1 : mu / d;
        X[j] -= dx * c; X[j + 1] -= dy * c;
      }
    }
  }

  // Hand (or other particle) held to a point riding on the other body.
  grip(g, h) {
    if (g.om <= 0) return;
    const X = this.x, V = this.v, acc = this.acc, a = g.a * 3, b = g.b * 3, c = g.c * 3, t = g.t, o = g.off;
    const kp = g.om * g.om, kd = 2 * g.om, den = 1 / (1 + kd * h + kp * h * h);
    const q = this.gf;
    for (let d = 0; d < 3; d++) {
      const tx = X[b + d] + (X[c + d] - X[b + d]) * t + o[d], tv = V[b + d] + (V[c + d] - V[b + d]) * t;
      q[d] = (kp * (tx - X[a + d]) + kd * (tv - V[a + d])) * den;
    }
    let f0 = q[0], f1 = q[1], f2 = q[2];
    const n2 = f0 * f0 + f1 * f1 + f2 * f2;
    if (n2 > g.max * g.max) { const s = g.max / Math.sqrt(n2); f0 *= s; f1 *= s; f2 *= s; }
    acc[a] += f0; acc[a + 1] += f1; acc[a + 2] += f2;
    const r = g.react * this.m[g.a];
    if (r > 0) {
      const rb = (r * (1 - t)) / this.m[g.b], rc = (r * t) / this.m[g.c];
      acc[b] -= f0 * rb; acc[b + 1] -= f1 * rb; acc[b + 2] -= f2 * rb;
      acc[c] -= f0 * rc; acc[c + 1] -= f1 * rc; acc[c + 2] -= f2 * rc;
    }
  }

  solveContacts() {
    for (let i = 0; i < this.caps.length; i++) this.capAt(i);
    const W = this.cw, X = this.x, P = this.p;
    for (let q = 0; q < this.ncand; q += 2) {
      const ia = this.cand[q], ib = this.cand[q + 1], A = this.caps[ia], B = this.caps[ib], a = ia * 6, b = ib * 6;
      const d1x = W[a + 3] - W[a], d1y = W[a + 4] - W[a + 1], d1z = W[a + 5] - W[a + 2];
      const d2x = W[b + 3] - W[b], d2y = W[b + 4] - W[b + 1], d2z = W[b + 5] - W[b + 2];
      const rx = W[a] - W[b], ry = W[a + 1] - W[b + 1], rz = W[a + 2] - W[b + 2];
      const aa = d1x * d1x + d1y * d1y + d1z * d1z + 1e-10, ee = d2x * d2x + d2y * d2y + d2z * d2z + 1e-10;
      const ff = d2x * rx + d2y * ry + d2z * rz, cc = d1x * rx + d1y * ry + d1z * rz, bb = d1x * d2x + d1y * d2y + d1z * d2z;
      const den = aa * ee - bb * bb;
      let s = den > 1e-9 ? (bb * ff - cc * ee) / den : 0; s = s < 0 ? 0 : s > 1 ? 1 : s;
      let t = (bb * s + ff) / ee;
      if (t < 0) { t = 0; s = -cc / aa; s = s < 0 ? 0 : s > 1 ? 1 : s; } else if (t > 1) { t = 1; s = (bb - cc) / aa; s = s < 0 ? 0 : s > 1 ? 1 : s; }
      let nx = rx + d1x * s - d2x * t, ny = ry + d1y * s - d2y * t, nz = rz + d1z * s - d2z * t;
      const R = A.r + B.r + (A.owner === B.owner ? 0 : this.margin), l2 = nx * nx + ny * ny + nz * nz;
      if (l2 >= R * R) continue;
      const l = Math.sqrt(l2);
      if (l > 1e-5) { nx /= l; ny /= l; nz /= l; } else { nx = this.sepX; ny = this.sepY; nz = 0; }
      if (A.rigid !== B.rigid && (A.rigid ? nz : -nz) > 0.2) {
        // A limb caught under a trunk slips out sideways.
        const z = A.rigid ? W[b + 2] + d2z * t : W[a + 2] + d1z * s;
        if (z < 0.3) {
          let hx = nx, hy = ny, hl = Math.sqrt(hx * hx + hy * hy);
          if (hl < 0.05) { const sg = A.rigid ? -1 : 1; hx = sg * this.sepX; hy = sg * this.sepY; hl = 1; }
          const f = Math.min(1, (0.3 - z) / 0.15 + 0.3);
          nx += (hx / hl - nx) * f; ny += (hy / hl - ny) * f; nz -= nz * f;
          const il = 1 / (Math.sqrt(nx * nx + ny * ny + nz * nz) || 1); nx *= il; ny *= il; nz *= il;
        }
      }
      const pen = Math.min((R - l) * this.collide, this.maxPush);
      if (A.rigid && B.rigid) {
        const ka = A.owner * NP, kb = B.owner * NP, sa = B.mTot / (A.mTot + B.mTot) * pen, sb = pen - sa;
        this.shiftTrunk(ka, nx * sa, ny * sa, nz * sa, this.kill);
        this.shiftTrunk(kb, -nx * sb, -ny * sb, -nz * sb, this.kill);
        continue;
      }
      const wa = this.spread(A, s, 0), wb = this.spread(B, t, 4), ws = wa + wb;
      if (ws <= 0) continue;
      let cx = nx * pen, cy = ny * pen, cz = nz * pen;
      if (this.bodyFric > 0 && A.owner !== B.owner) {
        const i0 = A.rep * 3, j0 = B.rep * 3;
        let vx = X[i0] - P[i0] - X[j0] + P[j0], vy = X[i0 + 1] - P[i0 + 1] - X[j0 + 1] + P[j0 + 1], vz = X[i0 + 2] - P[i0 + 2] - X[j0 + 2] + P[j0 + 2];
        const vn = vx * nx + vy * ny + vz * nz; vx -= nx * vn; vy -= ny * vn; vz -= nz * vn;
        cx -= vx * this.bodyFric; cy -= vy * this.bodyFric; cz -= vz * this.bodyFric;
      }
      const fa = wa / ws, fb = -wb / ws;
      this.push(0, cx * fa, cy * fa, cz * fa); this.push(4, cx * fb, cy * fb, cz * fb);
      for (let o = 0; o < 6; o += 3) {
        W[a + o] += cx * fa; W[a + o + 1] += cy * fa; W[a + o + 2] += cz * fa;
        W[b + o] += cx * fb; W[b + o + 1] += cy * fb; W[b + o + 2] += cz * fb;
      }
    }
  }

  // `kill` is the share of the correction that adds no velocity.
  shiftTrunk(k, dx, dy, dz, kill) {
    const X = this.x, P = this.p;
    for (let i = k * 3, e = (k + 9) * 3; i < e; i += 3) {
      X[i] += dx; X[i + 1] += dy; X[i + 2] += dz;
      P[i] += dx * kill; P[i + 1] += dy * kill; P[i + 2] += dz * kill;
    }
    // Keep the cached capsules in step.
    const W = this.cw, T = this.trunkCaps[k ? 1 : 0];
    for (let c = 0; c < T.length; c++) for (let o = T[c]; o < T[c] + 6; o += 3) { W[o] += dx; W[o + 1] += dy; W[o + 2] += dz; }
  }

  // Fills the share of a correction each supporting particle takes.
  spread(C, s, o) {
    const si = this.si, sw = this.sw, IW = this.w;
    if (C.rigid) { si[o] = -1 - C.owner; this.sn[o] = 1; return this.stiff / C.mTot; }
    const i = C.ea[0], j = C.ea[1];
    if (i === j) { si[o] = i; sw[o] = 1; this.sn[o] = 1; return IW[i]; }
    const u = C.ea[2] + (C.eb[2] - C.ea[2]) * s, ub = Math.max(u, 0.3);
    // The end nearer the trunk yields less than the free end.
    const wi = IW[i] * (i % NP < 9 ? 0.15 : 0.6), wj = IW[j];
    const ka = (1 - u) * wi, kb = ub * wj, den = ka * (1 - u) + kb * ub;
    if (den < 1e-9) { this.sn[o] = 0; return 0; }
    si[o] = i; sw[o] = Math.min(1.6, ka / den); si[o + 1] = j; sw[o + 1] = Math.min(1.6, kb / den); this.sn[o] = 2;
    return wi * (1 - u) + wj * u;
  }
  push(o, dx, dy, dz) {
    if (this.sn[o] === 1 && this.si[o] < 0) { this.shiftTrunk((-1 - this.si[o]) * NP, dx, dy, dz, this.kill); return; }
    const X = this.x, P = this.p;
    for (let n = o; n < o + this.sn[o]; n++) {
      const j = this.si[n] * 3, w = this.sw[n], c = w * this.kill * 0.6;
      X[j] += dx * w; X[j + 1] += dy * w; X[j + 2] += dz * w;
      P[j] += dx * c; P[j + 1] += dy * c; P[j + 2] += dz * c;
    }
  }
}
