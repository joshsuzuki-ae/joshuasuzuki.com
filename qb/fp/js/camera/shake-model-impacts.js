// Authored envelopes for the knocks, plants and follow-throughs of the body
// motion model (see shake-model.js). Each envelope is a few turning points
// [seconds, share of the peak], joined by eased curves that leave and reach
// every point at rest. No DOM or WebGL here.

// Timings fitted to the reference clip.
export const ENVELOPES = Object.freeze({
  // A collision: out in about 70 ms, back by 200 ms, one small rebound.
  knock: [[0, 0], [0.07, 1], [0.24, -0.28], [0.38, 0.08], [0.5, 0]],
  // The last knock before the replay cuts in.
  down: [[0, 0], [0.065, 1], [0.22, -0.2], [0.38, 0]],
  // A juke: one way in 0.2 s, the other way 0.25 s later, settled by 0.7 s.
  juke: [[0, 0], [0.17, 1], [0.43, -0.55], [0.72, 0]],
  // The dip as he sets off.
  dip: [[0, 0], [0.22, 1], [0.6, 0]],
  // Planting the back foot: give, come up a little past level, settle.
  settle: [[0, 0], [0.16, 1], [0.44, -0.3], [0.68, 0.08], [0.9, 0]],
  // One short step.
  step: [[0, 0], [0.12, 1], [0.34, -0.25], [0.52, 0]],
  // The throwing motion carrying through.
  follow: [[0, 0], [0.14, 1], [0.42, -0.15], [0.65, 0]],
});

export function envelopeAt(e, t) {
  if (t <= 0) return 0;
  for (let k = 1; k < e.length; k++) {
    if (t < e[k][0]) {
      const a = e[k - 1], b = e[k];
      const u = (t - a[0]) / (b[0] - a[0]);
      return a[1] + (b[1] - a[1]) * u * u * u * (u * (u * 6 - 15) + 10);
    }
  }
  return 0;
}
export const envelopeEnd = (e) => e[e.length - 1][0];

// Peak offsets per event. `side` scales with which way the knock pushes
// (+1 pushed to his left), `fore` with whether it came from in front.
// Order: right, ahead, up, yaw, pitch, roll.
//   flat  the same whichever way it comes
//   side  times the sideways push (+ to his left)
//   fore  times the push from in front (+1) or behind (-1)
export const IMPACTS = Object.freeze({
  snap: { env: "dip", flat: [0, 0, -0.01, 0, -0.008, 0] },
  plant: { env: "settle", flat: [0, -0.005, -0.014, 0, -0.008, 0], side: [0, 0, 0, 0.0015, 0, 0.004] },
  hitch: { env: "step", flat: [0, 0.006, -0.01, 0, -0.006, 0], side: [0, 0, 0, 0, 0, 0.004] },
  climb: { env: "step", flat: [0, 0.006, -0.01, 0, -0.006, 0], side: [0, 0, 0, 0, 0, 0.004] },
  go: { env: "dip", flat: [0, 0.005, -0.012, 0, -0.008, 0] },
  cross: { env: "dip", flat: [0, 0.005, -0.008, 0, -0.006, 0] },
  throw: { env: "follow", flat: [0, 0.012, -0.012, 0.005, -0.011, 0.009] },
  evade: { env: "juke", flat: [0, 0, -0.016, 0, -0.01, 0], side: [-0.016, 0, 0, 0.012, 0, 0.036] },
  break: { env: "knock", flat: [0, 0, -0.02, 0, -0.018, 0], side: [-0.02, 0, 0, 0.024, 0, 0.048], fore: [0, -0.016, 0, 0, 0.016, 0] },
  hit: { env: "knock", flat: [0, 0, -0.018, 0, -0.008, 0], side: [-0.018, 0, 0, 0.018, 0, 0.036], fore: [0, -0.014, 0, 0, 0.018, 0] },
  tackle: { env: "down", flat: [0, 0, -0.025, 0, -0.022, 0], side: [-0.018, 0, 0, 0.02, 0, 0.038], fore: [0, -0.016, 0, 0, 0.01, 0] },
  slide: { env: "settle", flat: [0, 0, -0.025, 0, 0.016, 0] },
  out: { env: "settle", flat: [0, 0, -0.012, 0, -0.008, 0] },
  score: { env: "settle", flat: [0, 0, 0.01, 0, 0.01, 0] },
});

const VOICES = 8;

export function createImpacts() {
  const voices = [];
  for (let k = 0; k < VOICES; k++) voices.push({ env: null, t: 0, end: 0, amp: new Float64Array(6) });
  return { voices, sum: new Float64Array(6) };
}

export function clearImpacts(p) {
  for (const v of p.voices) v.env = null;
  p.sum.fill(0);
}

// `side` +1 when pushed to his left, `fore` +1 when struck from in front.
export function strike(p, kind, gain, side, fore) {
  const I = IMPACTS[kind];
  if (!I || !(gain > 0)) return;
  let v = p.voices[0];
  for (const w of p.voices) {
    if (!w.env) { v = w; break; }
    if (w.t / w.end > v.t / v.end) v = w;
  }
  v.env = ENVELOPES[I.env];
  v.end = envelopeEnd(v.env);
  v.t = 0;
  for (let c = 0; c < 6; c++) v.amp[c] = gain * (I.flat[c] + (I.side ? I.side[c] * side : 0) + (I.fore ? I.fore[c] * fore : 0));
}

export function stepImpacts(p, dt) {
  const sum = p.sum;
  sum.fill(0);
  for (let k = 0; k < VOICES; k++) {
    const v = p.voices[k];
    if (!v.env) continue;
    v.t += dt;
    if (v.t >= v.end) { v.env = null; continue; }
    const e = envelopeAt(v.env, v.t);
    for (let c = 0; c < 6; c++) sum[c] += e * v.amp[c];
  }
  return sum;
}
