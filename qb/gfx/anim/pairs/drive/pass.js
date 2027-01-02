// The exchanges of a held rep of pass protection, chosen by the
// simulation's fight. This part knows no one scheduler: an adapter
// (pass-a.js, pass-b.js) hands it that scheduler's moves in one common
// form and lays the shape it gives back on the scheduler's channels.
//
// A move: { name, by (0 blocker, 1 rusher), off, sway, surge, open,
// stall, a, b: [pitch, rise, turn, roll, nod], ga, gb: [round, up, twist,
// flare], src }. Sideways channels count toward the side the rusher
// shows on. `surge` + goes toward the rusher.
import { clamp, sat, smooth } from "../math.js";
import { DRIVE, DT, driveOf, kindOf } from "./read.js";

// Moves for each kind of beat, by who makes it. The second list fills
// the beat out.
const BLOCKER = {
  drive: [["drive", "anchor"], ["punch", "mirror"]],
  anchor: [["anchor", "drive"], ["punch", "mirror"]],
  reset: [["punch", "mirror"], ["mirror", "drive", "punch"]],
  lean: [["mirror", "punch"], ["punch", "drive", "mirror"]],
};
const RUSHER = {
  drive: [["power"], ["club", "rip", "inside"]],
  club: [["club"], ["rip", "inside", "power"]],
  swim: [["swim"], ["rip", "club"]],
  rip: [["rip", "speed"], ["club", "inside", "speed"]],
  pull: [["snatch"], ["mirror", "punch"]],
  lean: [["speed", "inside"], ["inside", "club", "rip"]],
};
const PAIR = ["off", "sway", "surge", "open", "stall"];
const NC = 23; // pair 5, a 5, b 5, ga 4, gb 4

function flatten(m, out) {
  for (let i = 0; i < 5; i++) { out[i] = m[PAIR[i]] || 0; out[5 + i] = m.a[i] || 0; out[10 + i] = m.b[i] || 0; }
  for (let i = 0; i < 4; i++) { out[15 + i] = (m.ga && m.ga[i]) || 0; out[19 + i] = (m.gb && m.gb[i]) || 0; }
  return out;
}
const SIDED = [0, 1, 7, 8, 12, 13];
// The way a move carries the pair across.
const wayOf = (m) => Math.sign(Math.abs(m.sway) > 0.03 ? m.sway : m.off || m.b[3] || 1);

// `moves`: name -> move. `home()`: the blocker's side the rusher shows on.
// `start`: seconds after contact before the first exchange.
// Returns null where the scheduler is to choose for itself.
export function createPassDrive(spec, moves, { start = 0.2, force = 1, rush = "power", home = () => 1, stiff = [14, 28], damp = [0.75, 0.55], rock = 1, heave = 1 } = {}) {
  const D = driveOf(spec, { every: 0.3, lead0: -1 });
  if (!D) return null;
  const x = new Float64Array(NC), v = new Float64Array(NC), g = new Float64Array(NC), was = new Float64Array(NC);
  const P = { D, x, move: null, n: 0, t0: -9, len: 0, k: 1, began: false, strain: 0, rush, step };
  const names = Object.keys(moves);
  const mine = [names.filter((n) => !moves[n].by), names.filter((n) => moves[n].by)];
  let owed = false, t = 0, w = 0, last = "", lastWay = 1, i0 = Math.floor(D.R() * 12);
  const ph = D.R() * 6.28;

  // The move that best fits the exchange: of its kind, going its way,
  // and unlike the one before.
  function choose(ex, way) {
    const T = ex.by > 0 ? BLOCKER : RUSHER, L = T[ex.kind] || T.drive, fill = ex.part > 0 && !ex.turned;
    let pool = L[fill ? 1 : 0];
    if (ex.first && ex.by < 0) pool = [P.rush, ...pool];
    pool = pool.filter((n) => moves[n]);
    if (!pool.length) pool = mine[ex.lead > 0 ? 0 : 1].length ? mine[ex.lead > 0 ? 0 : 1] : names;
    let best = pool[0], top = -Infinity;
    for (let j = 0; j < pool.length; j++) {
      const n = pool[(i0 + ex.n + j) % pool.length], m = moves[n];
      let sc = -j * 0.3;
      if (n === last) sc -= 3;
      if (ex.first && n === P.rush) sc += 4;
      if (wayOf(m) === way) sc += ex.told ? 2 : 0.8;
      // Contrast with the shape held now.
      sc += Math.abs(m.a[0] - g[5]) * 2 + Math.abs(m.b[0] - g[10]) * 2 + Math.abs(m.a[3] - g[8]) + Math.abs(m.off - g[0]) * 2;
      if (sc > top) { top = sc; best = n; }
    }
    return moves[best];
  }

  function begin(hm) {
    const ex = D.ex, K = kindOf(ex.kind), fill = ex.part > 0 && !ex.turned;
    const want = ex.told ? ex.dir * hm : -lastWay;
    const m = choose(ex, want);
    for (let i = 0; i < NC; i++) was[i] = x[i];
    flatten(m, g);
    const k = (P.k = force * ex.k * DRIVE.pass);
    // Turned about where the beat names the other way.
    const flip = ex.told && wayOf(m) !== want ? -1 : 1;
    lastWay = wayOf(m) * flip;
    for (let i = 0; i < NC; i++) if (i !== 4) g[i] *= k;
    if (flip < 0) {
      for (const i of SIDED) g[i] = -g[i];
      // He keeps nearer the side he is shown on.
      g[0] = clamp(g[0], -0.18, 0.18);
    }
    g[5] *= heave; g[6] *= heave; g[10] *= heave; g[11] *= heave; g[8] *= rock; g[13] *= rock;
    // Whoever has the exchange carries the pair his way.
    const W = ex.lead > 0 ? 5 : 10, L = ex.lead > 0 ? 10 : 5;
    const along = 0.6 + 0.4 * Math.min(1, Math.abs(K.go));
    g[2] = ex.lead * Math.max(0.12 * k * along, g[2] * ex.lead);
    if (ex.kind === "pull") {
      // Pulled on past him, the blocker stumbles forward.
      g[5] = 0.22 * k; g[6] = -0.08 * k; g[9] = -0.2 * k; g[10] = -0.14 * k; g[11] = 0.06 * k; g[14] = 0.1 * k; g[3] = 0.02 * k; g[4] = 0;
    } else if (ex.kind !== "swim") {
      if (g[W] - g[L] < 0.12 * k) { g[W] += 0.08 * k; g[L] -= 0.08 * k; }
    }
    if (ex.kind === "reset" && !fill) g[3] += 0.03 * k;
    if (fill) {
      // Hands fight on while the same man keeps the ground.
      g[2] *= 0.75; g[W] *= 0.8; g[L] *= 0.8;
      g[3] += (ex.n % 2 ? 0.02 : 0) * k;
      const f = ex.n % 2 ? 1 : -1;
      g[15] = clamp(g[15] + 0.06 * f, -0.35, 0.35); g[16] += 0.03 * f; g[18] = 0.8;
      g[19] = clamp(g[19] - 0.06 * f, -0.35, 0.35); g[20] -= 0.03 * f; g[22] = 0.8;
    }
    g[2] *= DRIVE.surge; g[1] *= D.swayOf() * 1.3; g[4] *= DRIVE.stall;
    last = m.name;
    P.move = { ...m, by: ex.by > 0 ? 0 : 1, off: g[0], sway: g[1], surge: g[2], fill };
    P.t0 = t; P.len = ex.len; P.began = true; P.n++;
  }

  // `go` false starts no new exchanges.
  function step(go = true) {
    D.step();
    P.began = false;
    const hm = home() < 0 ? -1 : 1;
    if (D.began) owed = true;
    if (!go) owed = false;
    else if (owed && t >= start && t - P.t0 > 0.18) { owed = false; begin(hm); }
    else if (!P.n && D.ex.n && t >= start) begin(hm);
    const u = t - P.t0, lag = smooth((u - 0.02) / 0.06), by = P.move ? P.move.by : 1;
    for (let i = 0; i < NC; i++) {
      let goal = g[i];
      if (i >= 5 && i < 15 && (i < 10 ? by === 1 : by === 0)) goal = was[i] + (goal - was[i]) * lag;
      const c = i < 5 ? 0 : 1, s = stiff[c], z = damp[c];
      for (let j = 0; j < 2; j++) { v[i] += ((goal - x[i]) * s * s - 2 * z * s * v[i]) * (DT / 2); x[i] += v[i] * (DT / 2); }
    }
    P.strain = P.n ? sat(u / 0.15) : 0;
    w = clamp(w + (go && P.n ? DT * 4 : -DT * 3), 0, 1);
    under(hm);
    t += DT;
    return P;
  }

  // How the fight stands underneath the exchanges.
  const U = (P.u = new Float64Array(NC));
  function under(hm) {
    const p = D.push * w, l = D.lev * w, s = D.side * hm * w, st = D.strain * w;
    const tr = (0.02 + 0.025 * D.strain) * P.strain * Math.sin(t * 23 + ph);
    U[0] = 0.03 * s; U[1] = 0.03 * s; U[2] = 0.04 * p; U[3] = -0.01 * st;
    U[5] = 0.08 * p + 0.02 * l; U[6] = -0.035 * l - 0.01 * st; U[7] = 0.08 * s + tr * 0.8; U[8] = 0.08 * s + tr;
    U[10] = -0.08 * p - 0.02 * l; U[11] = 0.035 * l - 0.01 * st; U[12] = 0.1 * s; U[13] = 0.08 * s - tr * 0.8;
    U[18] = 0.1 * st; U[22] = 0.1 * st;
  }
  return P;
}
