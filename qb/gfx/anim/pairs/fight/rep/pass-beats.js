// The exchanges of a grappling rep, laid out to be read from behind the
// blocker. Each is a run of short, hard beats: the rusher attacks and the
// blocker answers, or the other way about. They run off the time since
// contact alone.

const DT = 1 / 60;

// Channels. Sideways ones count + toward the side the rusher shows on.
// ang    radians further round the blocker
// sway   yards the pair slides that way
// surge  yards the pair moves toward the rusher's end
// gap    extra room between the trunks
// For each man (a blocker, b rusher): pitch, rise, turn, roll, nod, hip
// (yards his hips shift). turn and roll + go toward the shown side.
// For each hand: u round the body, v up it, e elbow flare, w wrist twist.
// Hands: ao, ai the blocker's on the shown side and the other; bo, bi the rusher's.
const PAIR = ["ang", "sway", "surge", "gap"];
const BODY = ["pitch", "rise", "turn", "roll", "nod", "hip"];
const HAND = ["u", "v", "e", "w"];
const HANDS = ["ao", "ai", "bo", "bi"];
export const CH = {};
{
  let i = 0;
  for (const c of PAIR) CH[c] = i++;
  for (const m of ["a", "b"]) for (const c of BODY) CH[m + c] = i++;
  for (const h of HANDS) for (const c of HAND) CH[h + c] = i++;
  CH.n = i;
}
const N = CH.n;
// How stiffly each channel follows. The blocker answers a touch later.
const STIFF = new Float64Array(N).fill(24);
STIFF[CH.ang] = 17; STIFF[CH.sway] = 16; STIFF[CH.surge] = 13; STIFF[CH.gap] = 20;
for (const c of BODY) { STIFF[CH["a" + c]] = c === "hip" ? 14 : 15; STIFF[CH["b" + c]] = c === "hip" ? 14 : 16; }
STIFF[CH.anod] = 14; STIFF[CH.bnod] = 14;

// One beat: `hold` seconds, then the channels named.
function beat(hold, o) {
  const v = new Float64Array(N);
  for (const c of PAIR) v[CH[c]] = o[c] || 0;
  for (const m of ["a", "b"]) if (o[m]) BODY.forEach((c, i) => { v[CH[m + c]] = o[m][i] || 0; });
  for (const h of HANDS) if (o[h]) HAND.forEach((c, i) => { v[CH[h + c]] = o[h][i] || 0; });
  return { hold, v, by: o.by ?? 1, hit: o.hit || null };
}
// Body rows: [pitch, rise, turn, roll, nod, hip]. Hand rows: [u, v, e, w].
// hit: [hand, strike].
export const EXCHANGES = {
  // Gathers low and heaves up through the pads, rocking the blocker back
  // and over; the blocker sinks and drives him back.
  power: [
    beat(0.14, { surge: 0.06, gap: 0.03, b: [0.14, -0.09, -0.15, -0.06, -0.05], a: [0.06, -0.03, 0, 0, 0], bo: [-0.2, -0.3, 0.2], bi: [0, -0.35, 0.3], ao: [0, -0.1, 0.2] }),
    beat(0.26, { ang: 0.14, sway: -0.1, surge: -0.24, gap: -0.06, b: [0.1, 0.06, 0.3, -0.2, 0.1, 0.04], a: [-0.26, 0.1, -0.35, -0.3, 0.3, -0.06], bo: [0.3, 0.3, 0.5, 0.6], bi: [0.1, 0.4, 0.5, -0.5], ao: [0.5, 0.35, 0.8, 0.5], ai: [0.4, 0.3, 0.7] }),
    beat(0.28, { by: 0, ang: -0.16, sway: 0.12, surge: 0.1, gap: -0.03, hit: ["ao", "jab"], a: [0.2, -0.1, 0.3, 0.24, 0.05, 0.07], b: [-0.22, 0.08, 0.35, 0.26, 0.25, 0.05], ao: [-0.2, 0.4, 0.5, -0.6], ai: [-0.1, 0.35, 0.4], bo: [0.4, -0.25, 0.6, -0.5], bi: [0.3, -0.2, 0.5] }),
  ],
  // Shows wide, then cuts back across the face; the blocker mirrors and
  // wrenches him out again.
  inside: [
    beat(0.18, { ang: 0.24, sway: 0.12, surge: -0.06, b: [0.06, -0.04, 0.3, 0.26, 0, 0.08], a: [0.02, 0, 0.2, 0.16, 0, 0.06], bo: [0.3, 0.1, 0.5], ao: [0.2, 0.1, 0.5], hit: ["bi", "swipe"] }),
    beat(0.26, { ang: -0.42, sway: -0.16, surge: -0.16, gap: -0.05, b: [0.16, -0.08, -0.4, -0.3, 0, -0.1], a: [-0.08, 0.05, -0.3, -0.26, 0.15, -0.05], bi: [0.6, 0.4, 0.7, 0.6], bo: [-0.4, -0.2, 0.2, -0.6], ai: [0.5, 0.3, 0.8], ao: [-0.3, -0.2, 0.3] }),
    beat(0.28, { by: 0, ang: 0.14, sway: -0.06, surge: 0.08, gap: -0.02, a: [0.14, -0.08, 0.4, 0.26, 0.05, -0.06], b: [-0.14, 0.05, 0.4, 0.3, 0.2, 0.06], ai: [-0.2, 0.3, 0.6, -0.7], ao: [0.4, -0.3, 0.8, 0.7], bo: [0.2, 0.2, 0.6], bi: [0, -0.3, 0.3] }),
  ],
  // Clubs the near arm down and throws his own over the top of the pad;
  // the blocker gets under it and shoves him off.
  swim: [
    beat(0.16, { ang: 0.08, surge: 0.02, b: [0.08, -0.05, -0.3, -0.1, 0], a: [0.12, -0.05, 0.1, 0.12, -0.1], bo: [0, -0.5, 0.3], ao: [0.2, -0.45, 0.5], bi: [0, -0.2, 0.2] }),
    beat(0.28, { ang: 0.24, sway: 0.12, surge: -0.16, gap: -0.06, hit: ["bo", "swim"], b: [-0.06, 0.08, 0.4, -0.22, 0.1, 0.06], a: [0.16, -0.08, 0.35, 0.26, -0.12, 0.03], bo: [0.6, 0.4, 0.7, 0.5], ao: [0.3, -0.3, 0.8], bi: [-0.1, -0.3, 0.2, -0.5], ai: [0.2, 0.2, 0.5] }),
    beat(0.26, { by: 0, ang: -0.14, sway: 0.14, surge: 0.1, gap: 0.02, a: [0.1, 0.02, -0.25, 0.2, 0.1, 0.08], b: [-0.2, 0.06, -0.35, 0.28, 0.25, 0.04], ao: [0, 0.45, 0.6, 0.6], ai: [0, 0.3, 0.5], bo: [0.2, -0.3, 0.6, -0.6], bi: [0.3, 0, 0.5] }),
  ],
  // Works out round the edge and dips under the outside hand; the blocker
  // kicks across and rides him wide.
  speed: [
    beat(0.24, { ang: 0.26, sway: 0.16, surge: -0.14, gap: -0.04, b: [0.16, -0.09, 0.15, -0.32, 0.05, 0.08], a: [0.06, -0.02, 0.35, 0.26, 0, 0.06], bo: [0.4, -0.2, 0.5, 0.5], bi: [0.1, 0.4, 0.4, -0.5], ao: [0.4, 0.2, 0.8], ai: [-0.2, 0.1, 0.3] }),
    beat(0.26, { by: 0, ang: -0.12, sway: 0.2, surge: 0.06, gap: -0.02, hit: ["ao", "jab"], a: [0.16, -0.08, -0.2, 0.22, 0.05, 0.1], b: [-0.16, 0.07, -0.35, 0.26, 0.2, 0.06], ao: [-0.1, 0.35, 0.5, -0.6], ai: [0.2, 0.25, 0.5], bo: [0.3, 0.25, 0.6, -0.5], bi: [0.3, -0.2, 0.5] }),
    beat(0.2, { ang: 0.12, sway: 0.02, surge: -0.1, gap: -0.04, b: [0.12, -0.06, 0.2, -0.2, 0, 0.04], a: [-0.06, 0.03, 0.15, -0.14, 0.1], bo: [-0.2, 0.1, 0.4], bi: [0.2, 0.2, 0.4], ao: [0.3, -0.1, 0.6] }),
  ],
  // Chops down, dips and rips up through; the blocker clamps and sits.
  rip: [
    beat(0.16, { ang: 0.06, surge: 0.04, gap: 0.03, hit: ["bi", "chop"], b: [-0.06, 0.05, -0.25, 0.1, 0.05], a: [0.1, -0.04, 0.1, 0.1, -0.08], bi: [0.1, -0.5, 0.3], ai: [0.2, -0.4, 0.5], bo: [0.2, 0, 0.4] }),
    beat(0.24, { ang: 0.24, sway: 0.1, surge: -0.18, gap: -0.06, b: [0.14, -0.08, -0.3, -0.32, 0.05, 0.06], a: [-0.14, 0.07, 0.4, -0.24, 0.2, -0.04], bi: [0.2, 0.5, 0.4, 0.6], bo: [0.5, 0.2, 0.6], ao: [0.5, 0.3, 0.9, 0.5], ai: [0.3, 0.3, 0.6] }),
    beat(0.26, { by: 0, ang: -0.18, sway: 0.1, surge: 0.08, gap: -0.02, a: [0.16, -0.1, -0.3, 0.22, 0, 0.08], b: [-0.18, 0.06, 0.3, 0.28, 0.2], ao: [0.1, -0.2, 0.7, -0.7], ai: [-0.1, 0.3, 0.5, 0.6], bo: [-0.3, -0.2, 0.4], bi: [0.2, -0.2, 0.4] }),
  ],
  // The blocker takes hold and wrenches him across; the rusher fights back out.
  wrench: [
    beat(0.26, { by: 0, ang: -0.3, sway: 0.14, surge: 0.04, gap: -0.04, a: [0.12, -0.08, -0.45, -0.28, 0.05, 0.08], b: [0.14, -0.06, -0.45, -0.32, -0.1, -0.06], ao: [0.5, -0.35, 0.9, 0.8], ai: [-0.2, 0.4, 0.5, -0.8], bo: [0.4, -0.2, 0.6], bi: [0.4, 0.2, 0.6] }),
    beat(0.26, { ang: 0.22, sway: -0.1, surge: -0.14, gap: -0.04, b: [0.04, 0.05, 0.4, 0.28, 0.15, 0.08], a: [-0.14, 0.07, 0.35, 0.26, 0.2, -0.04], bo: [0.4, 0.35, 0.7, -0.7], bi: [-0.1, -0.3, 0.3, 0.6], ao: [0.1, 0.35, 0.6], ai: [0.4, -0.2, 0.7] }),
    beat(0.18, { by: 0, ang: -0.06, sway: 0.04, surge: 0.05, a: [0.12, -0.06, -0.2, -0.16], b: [-0.06, 0.02, -0.2, -0.18], ao: [0, 0.2, 0.6], bo: [0, -0.2, 0.5] }),
  ],
  // A club to the shoulder that knocks the blocker round; he answers with
  // a fresh punch.
  club: [
    beat(0.24, { ang: 0.18, sway: -0.12, surge: -0.12, gap: -0.05, hit: ["bo", "chop"], b: [0.12, -0.03, -0.4, -0.24, 0, 0.04], a: [0.08, -0.06, 0.45, -0.3, -0.1, -0.06], bo: [0.3, -0.1, 0.8, 0.7], ao: [0.3, -0.4, 0.8], bi: [0.2, 0.2, 0.4], ai: [0.3, 0.2, 0.6] }),
    beat(0.26, { by: 0, ang: -0.14, sway: 0.1, surge: 0.14, gap: 0.03, hit: ["ai", "jab"], a: [0.1, 0.03, -0.3, 0.2, 0.1, 0.06], b: [-0.26, 0.09, -0.3, 0.26, 0.3, 0.04], ai: [0, 0.4, 0.5, 0.6], ao: [0.1, 0.3, 0.6, -0.6], bo: [0.5, 0.1, 0.7], bi: [0.4, -0.1, 0.6] }),
    beat(0.18, { ang: 0.08, surge: -0.08, gap: -0.03, b: [0.12, -0.06, 0.25, -0.18], a: [-0.06, 0.02, 0.2, -0.16], bo: [0, 0.2, 0.5], ao: [0.2, -0.2, 0.6] }),
  ],
  // Two heaves one after the other, stalling and surging.
  bull: [
    beat(0.2, { ang: 0.1, sway: 0.1, surge: -0.16, gap: -0.06, b: [0.16, -0.07, 0.3, -0.18, 0, 0.05], a: [-0.18, 0.07, 0.3, -0.22, 0.2], bo: [0.2, 0.3, 0.5, 0.5], bi: [0, 0.3, 0.4], ao: [0.4, 0.2, 0.7], ai: [0.3, 0.1, 0.6] }),
    beat(0.2, { ang: -0.12, sway: -0.1, surge: -0.26, gap: -0.06, b: [0.16, -0.06, -0.3, 0.2, 0, -0.05], a: [-0.2, 0.08, -0.3, 0.24, 0.25], bo: [-0.2, 0.1, 0.4, -0.5], bi: [0.4, 0.4, 0.6, 0.5], ao: [0.2, 0, 0.6], ai: [0.5, 0.3, 0.8] }),
    beat(0.3, { by: 0, ang: 0.04, sway: 0.04, surge: 0.12, gap: -0.02, a: [0.22, -0.11, 0.1, 0.1, 0.05], b: [-0.24, 0.09, 0.2, 0.16, 0.3], ao: [-0.1, 0.45, 0.5], ai: [-0.1, 0.45, 0.5], bo: [0.5, -0.1, 0.7], bi: [0.4, -0.2, 0.6] }),
  ],
  // The blocker snaps him down and forward; the rusher comes up fighting.
  snap: [
    beat(0.24, { by: 0, ang: -0.14, sway: 0.08, surge: -0.06, gap: -0.02, a: [0.1, -0.06, -0.35, -0.26, 0.1, 0.06], b: [0.22, -0.1, -0.35, -0.26, -0.2, -0.03], ao: [0.5, 0.5, 0.9, 0.7], ai: [0.3, 0.5, 0.7, -0.6], bo: [0.2, -0.4, 0.6], bi: [0.3, -0.4, 0.6] }),
    beat(0.24, { ang: 0.14, sway: -0.08, surge: -0.12, gap: -0.05, hit: ["bo", "rip"], b: [0.04, 0.07, 0.3, 0.26, 0.2, 0.05], a: [-0.12, 0.05, 0.3, 0.24, 0.2, -0.05], bo: [0.3, 0.4, 0.7, -0.6], bi: [0, 0.4, 0.5], ao: [0.4, -0.1, 0.8], ai: [0.3, 0, 0.6] }),
    beat(0.18, { by: 0, ang: -0.08, surge: 0.06, a: [0.14, -0.06, -0.2, -0.16], b: [-0.08, 0.03, -0.2, -0.18, 0.15], ao: [0, 0.3, 0.6], bo: [0.2, -0.2, 0.5] }),
  ],
};

const NEXT = {
  power: ["bull", "wrench", "rip", "club", "inside", "snap"],
  speed: ["rip", "club", "inside", "wrench", "speed", "snap"],
  inside: ["rip", "wrench", "club", "power", "snap", "inside"],
  swim: ["rip", "club", "wrench", "snap", "swim", "inside"],
};

// `onBeat(beat, name)` is called as each beat begins.
export function createBeats(R, rush, start, onBeat, others, tempo = 1) {
  const x = new Float64Array(N), v = new Float64Array(N), g = new Float64Array(N);
  let drift = 0, name = rush, list = null, i = 0, left = start, gain = 1, rate = 1, count = 0, last = "", fresh = false;
  const api = { x, name, count: 0, by: 1, step, open(n) { if (!list) name = n; } };
  function next() {
    if (count) {
      const pool = NEXT[rush] || NEXT.power, taken = others ? others() : [];
      let pick = pool[Math.floor(R() * pool.length)];
      for (let k = 0; k < 4 && (pick === last || taken.includes(pick)); k++) pick = pool[Math.floor(R() * pool.length)];
      if (pick === last) pick = pool[(pool.indexOf(pick) + 1) % pool.length];
      name = pick;
    }
    // The first attack comes straight off the hit.
    list = EXCHANGES[name] || EXCHANGES.power; last = name; i = !count && list.length > 2 && list[0].hold < 0.2 ? 0 : -1; count++; fresh = true; api.count = count; api.name = name;
    gain = 1.05 + R() * 0.2; rate = (0.85 + R() * 0.3) * tempo; drift = (R() - 0.5) * 0.3;
  }
  // `amp` sizes the whole fight.
  function step(amp) {
    left -= DT;
    if (left <= 0) {
      if (!list || i + 1 >= list.length) next();
      i++;
      const B = list[i];
      left += B.hold * rate;
      for (let c = 0; c < N; c++) g[c] = B.v[c] * gain;
      g[CH.ang] += drift;
      api.by = B.by;
      onBeat(B, name, fresh); fresh = false;
    }
    for (let c = 0; c < N; c++) {
      const w = STIFF[c], goal = g[c] * amp;
      v[c] += ((goal - x[c]) * w * w - 1.6 * w * v[c]) * DT;
      x[c] += v[c] * DT;
    }
    return x;
  }
  return api;
}
