// Lays the driven pass fight on createBeats() of
// fight/rep/pass-beats.js. Its tables come in as arguments, so this
// stands whether or not that scheduler is there.
import { createPassDrive } from "./pass.js";

const BODY = ["pitch", "rise", "turn", "roll", "nod"];
const HAND = ["u", "v", "w", "e"];
// The exchange whose hardest beat stands for each move.
const FROM = { power: "power", speed: "speed", inside: "inside", swim: "swim", rip: "rip", club: "club", drive: "bull", anchor: "power", mirror: "speed", punch: "wrench", snatch: "snap" };
const RUSH = new Set(["power", "speed", "inside", "swim", "rip", "club"]);

const tables = new WeakMap();
function movesOf(CH, EX) {
  let T = tables.get(EX);
  if (T) return T;
  T = {};
  const row = (v, pre, L) => L.map((c) => v[CH[pre + c]] || 0);
  for (const [name, from] of Object.entries(FROM)) {
    const by = RUSH.has(name) ? 1 : 0, list = (EX[from] || []).filter((b) => b.by === by);
    if (!list.length) continue;
    const size = (b) => Math.abs(b.v[CH.surge]) + Math.abs(b.v[CH.ang]) + Math.abs(b.v[CH.apitch]);
    const B = list.reduce((a, b) => (size(b) > size(a) ? b : a)), v = B.v;
    T[name] = { name, from, src: B, by, off: v[CH.ang] * 0.7, sway: v[CH.sway], surge: v[CH.surge], open: v[CH.gap], stall: 0,
      a: row(v, "a", BODY), b: row(v, "b", BODY), ga: row(v, "ao", HAND), gb: row(v, "bo", HAND) };
  }
  tables.set(EX, T);
  return T;
}

// `make` is createBeats; `CH` and `EX` its tables.
export function driveBeats(spec, home, CH, EX, make, R, rush, start, onBeat, others, tempo = 1) {
  const P = createPassDrive(spec, movesOf(CH, EX), { start: Math.min(start, 0.3), force: 1.1, rush, home, stiff: [16, 18], damp: [0.8, 0.8] });
  if (!P) return make(R, rush, start, onBeat, others, tempo);
  const x = new Float64Array(CH.n), rest = new Float64Array(CH.n);
  const api = { x, name: rush, count: 0, by: 1, drive: P.D, step, open(n) { if (!P.n) { api.name = n; P.rush = n; } } };
  const at = (pre, L) => L.map((c) => CH[pre + c]);
  const A = at("a", BODY), B = at("b", BODY), GA = at("ao", HAND), GB = at("bo", HAND);
  const REST = [CH.ahip, CH.bhip, ...at("ai", HAND), ...at("bi", HAND)].filter((c) => c !== undefined);
  let k = 1;
  function step(amp) {
    P.step(true);
    const m = P.move;
    if (P.began) {
      if (!m.fill || !api.count) { api.count++; api.name = m.from; }
      api.by = m.by; k = P.k;
      if (onBeat) onBeat({ ...m.src, by: m.by }, api.name, !m.fill || P.n === 1);
    }
    const y = P.x, u = P.u, c = (i) => (y[i] + u[i]) * amp;
    x[CH.ang] = c(0) / 0.7; x[CH.sway] = c(1); x[CH.surge] = c(2); x[CH.gap] = c(3);
    for (let i = 0; i < 5; i++) { x[A[i]] = c(5 + i); x[B[i]] = c(10 + i); }
    for (let i = 0; i < 4; i++) { x[GA[i]] = c(15 + i); x[GB[i]] = c(19 + i); }
    if (m) for (const i of REST) { rest[i] += (m.src.v[i] * k - rest[i]) * 0.25; x[i] = rest[i] * amp; }
    return x;
  }
  return api;
}
