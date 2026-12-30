// Envelopes for the knocks, plants and follow-throughs of the body motion
// model (see shake-model.js). Each is the response of a damped spring to
// one short push, worked out once into a table. Frequencies and damping
// come from fits to the reference clip. No DOM or WebGL here.
import { DEG, smooth } from "./track.js";
import { TICK } from "./shake-model-spectrum.js";

// hz, damping   of the spring
// push          seconds the push lasts
// back          how much slower the spring is on the way back
// end           seconds until it is wholly at rest
export const SPRINGS = Object.freeze({
  // A collision: out in about 70 ms, one direction, a trace of rebound.
  knock: { hz: 3.2, damping: 0.65, push: 0.03, back: 0.7, end: 0.4 },
  // The last knock before the replay cuts in 0.45 s later.
  down: { hz: 3.4, damping: 0.7, push: 0.03, back: 0.7, end: 0.4 },
  // Pulling free of a tackle: a little looser.
  brush: { hz: 2.8, damping: 0.6, push: 0.04, back: 0.85, end: 0.45 },
  // A juke: slower, with one soft swing the other way.
  juke: { hz: 2, damping: 0.5, push: 0.1, back: 1, end: 0.7 },
  // The dip as he sets off.
  dip: { hz: 1.8, damping: 0.8, push: 0.12, back: 1, end: 0.6 },
  // Planting the back foot, or one short step: gone in 0.3 s.
  settle: { hz: 2.8, damping: 1, push: 0.07, back: 1, end: 0.4 },
  // The throwing motion carrying through.
  follow: { hz: 2.2, damping: 0.9, push: 0.1, back: 1, end: 0.5 },
  // Going down on purpose.
  land: { hz: 2, damping: 0.7, push: 0.08, back: 1, end: 0.55 },
});

function bake({ hz, damping, push, back, end }) {
  const n = Math.round(end / TICK), sub = 4, h = TICK / sub;
  const e = new Float64Array(n + 1);
  let x = 0, v = 0, top = 0, turned = false;
  for (let k = 1; k <= n; k++) {
    for (let j = 0; j < sub; j++) {
      const t = ((k - 1) * sub + j) * h;
      const w = 2 * Math.PI * hz * (turned ? back : 1);
      const f = t < push ? Math.sin((Math.PI * t) / push) ** 2 : 0;
      v += (f - w * w * x - 2 * damping * w * v) * h;
      x += v * h;
      if (t >= push && v < 0) turned = true;
    }
    e[k] = x;
    if (x > top) top = x;
  }
  for (let k = 0; k <= n; k++) e[k] = (e[k] / top) * (1 - smooth((k / n - 0.7) / 0.3));
  e[n] = 0;
  return e;
}

export const ENVELOPES = Object.freeze(Object.fromEntries(Object.entries(SPRINGS).map(([k, s]) => [k, bake(s)])));
export const envelopeEnd = (e) => (e.length - 1) * TICK;
export const envelopeAt = (e, t) => {
  const k = Math.round(t / TICK);
  return k > 0 && k < e.length ? e[k] : 0;
};

// Peak offsets: rotations in degrees, `up` in yards.
//   pitch, up   the same whichever way it comes
//   fore        pitch added when struck from in front, taken off from behind
//   yaw, roll   away from the other man, for one square on his side
//   floor       the least share of yaw and roll, for a knock head on
const impact = (env, { pitch = 0, fore = 0, yaw = 0, roll = 0, up = 0, floor = 0.4 }) =>
  ({ env, pitch: pitch * DEG, fore: fore * DEG, yaw: yaw * DEG, roll: roll * DEG, up, floor });

export const IMPACTS = Object.freeze({
  snap: impact("dip", { pitch: -0.5 }),
  plant: impact("settle", { pitch: -0.5, roll: 0.15, floor: 1 }),
  hitch: impact("settle", { pitch: -0.3, roll: 0.15, floor: 1 }),
  climb: impact("settle", { pitch: -0.3, roll: 0.15, floor: 1 }),
  go: impact("dip", { pitch: -0.7, up: -0.006 }),
  cross: impact("dip", { pitch: -0.4 }),
  throw: impact("follow", { pitch: -0.8, roll: 0.3, floor: 1 }),
  // Sized for a full run behind the line; less at a standstill.
  evade: impact("juke", { pitch: -0.7, yaw: 0.3, roll: 2.2, up: -0.008, floor: 0.7 }),
  break: impact("brush", { pitch: -1.5, yaw: 0.8, roll: 2.8, up: -0.01, floor: 0.6 }),
  hit: impact("knock", { fore: 1.7, yaw: 0.9, roll: 2.3, up: -0.008 }),
  // Sized for a tackle on a run; less out of the pocket.
  tackle: impact("down", { fore: 2.5, yaw: 1.2, roll: 3.4, up: -0.012 }),
  slide: impact("land", { pitch: -1.5, up: -0.012 }),
  out: impact("follow", { pitch: -0.5 }),
  score: impact("follow", { pitch: 0.6 }),
});

const VOICES = 8;

export function createImpacts() {
  const voices = [];
  for (let k = 0; k < VOICES; k++) voices.push({ env: null, k: 0, amp: new Float64Array(6) });
  return { voices, sum: new Float64Array(6) };
}

export function clearImpacts(p) {
  for (const v of p.voices) v.env = null;
  p.sum.fill(0);
}

// `side` -1..1, +1 when pushed to his left; `fore` +1 when struck from in
// front, -1 from behind.
export function strike(p, kind, gain, side, fore) {
  const I = IMPACTS[kind];
  if (!I || !(gain > 0)) return;
  let v = p.voices[0];
  for (const w of p.voices) {
    if (!w.env) { v = w; break; }
    if (w.k / w.env.length > v.k / v.env.length) v = w;
  }
  v.env = ENVELOPES[I.env];
  v.k = 0;
  const s = (side < 0 ? -1 : 1) * (I.floor + (1 - I.floor) * Math.min(1, Math.abs(side)));
  const a = v.amp;
  a[2] = gain * I.up;
  a[3] = gain * I.yaw * s;
  a[4] = gain * (I.pitch + (fore < -0.3 ? -1 : 1) * I.fore * (0.5 + 0.5 * Math.abs(fore)));
  a[5] = gain * I.roll * s;
}

// One internal step on.
export function stepImpacts(p) {
  const sum = p.sum;
  sum.fill(0);
  for (let n = 0; n < VOICES; n++) {
    const v = p.voices[n];
    if (!v.env) continue;
    if (++v.k >= v.env.length - 1) { v.env = null; continue; }
    const e = v.env[v.k];
    for (let c = 2; c < 6; c++) sum[c] += e * v.amp[c];
  }
  return sum;
}
