// What the replay cameras read from a play on which the player ran the
// quarterback himself (state.free). That record holds end-of-play values,
// so only its timestamps and the tape's own positions are used here.

const DOWNFIELD = Math.PI / 2;
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const smooth = (k) => {
  const c = clamp(k, 0, 1);
  return c * c * (3 - 2 * c);
};
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

export const FREE_TAPE = Object.freeze({
  lead: 0.6, // seconds before he crosses the line that he counts as taking off
  lean: 0.4, // furthest his eyes lean the way he roams
  pace: 6, // yd/s across the field for all of that lean
  roam: 10, // yards off the ball for all of it
  span: 0.9, // seconds either side the lean is judged over
  turn: 0.6, // furthest he turns off downfield as a runner
  ahead: 1.1, // seconds ahead his heading as a runner is read
  behind: 0.6,
  hand: 1.1, // seconds the turn onto that heading takes
  ease: 0.1, // seconds his path is smoothed over
});

export const freePlay = (s) => !!(s && s.free && Number.isFinite(s.free.since));

// When he took off. Leaving the pocket can come seconds before he commits
// to running, so the run begins shortly before he crosses the line.
export function freeTakeoff(s, t) {
  if (!freePlay(s) || s.optionKeep || !Number.isFinite(s.crossedAt)) return t;
  const left = s.scramble && s.scramble.t0 > 0 ? s.scramble.t0 : s.crossedAt;
  const go = Math.max(left, s.crossedAt - FREE_TAPE.lead);
  return [s.tucked > 0 ? Math.min(s.tucked, go) : go];
}

// The moments the film camera has to keep him in the picture.
export function freeSpan(play) {
  if (!freePlay(play.s)) return null;
  const from = Math.max(0, play.s.free.since - 1 / 60);
  const to = play.thrown ? play.release : play.handed ? play.handoff : play.len;
  return to > from ? { from, to } : null;
}

// How far off downfield his eyes lean while he roams behind the line: to
// the side he is on and the way he is going, slowly, and not at all while
// he backs straight up.
export function roamLean(play) {
  const C = FREE_TAPE;
  const from = play.s.free.since;
  const A = {};
  const B = {};
  const P = {};
  return (t) => {
    const w = smooth((t - from) / 0.8);
    if (w <= 0) return 0;
    play.at(play.qb, t - C.span, A);
    play.at(play.qb, t + C.span, B);
    play.at(play.qb, t, P);
    const going = clamp((B.x - A.x) / (2 * C.span) / C.pace, -1, 1);
    const off = clamp((P.x - play.ballX) / C.roam, -1, 1);
    return -C.lean * clamp(0.6 * going + 0.6 * off, -1, 1) * w;
  };
}

// His heading as a runner, read over a longer stretch than usual so that a
// cutback turns the head gently. Null while he hardly moves.
export function runHeading(play, t, A, B) {
  const C = FREE_TAPE;
  play.at(play.qb, t - C.behind, A);
  play.at(play.qb, t + C.ahead, B);
  const dx = B.x - A.x;
  const dy = B.y - A.y;
  const d = Math.hypot(dx, dy);
  if (d < 1.2) return null;
  const h = wrap(Math.atan2(Math.max(dy, d * 0.5), dx) - DOWNFIELD) * 0.7;
  return C.turn * Math.tanh(h / C.turn);
}

// Where the film camera makes room for him over the grid G: his path,
// reaching a little ahead of him and eased, so the frame opens before he
// gets there and never kinks. `envelope` is replay-tape.js's.
export function roamRoom(play, span, G, envelope) {
  const xs = G.make();
  const ys = G.make();
  const P = {};
  for (let i = 0; i < G.n; i++) {
    play.at(play.qb, clamp(G.t(i), span.from, span.to), P);
    xs[i] = P.x;
    ys[i] = P.y;
  }
  const sigma = 0.45 * G.hz;
  const neg = (a) => a.map((v) => -v);
  const right = envelope(xs, sigma);
  const left = neg(envelope(neg(xs), sigma));
  const low = neg(envelope(neg(ys), sigma));
  return { left, right, low };
}

// max(0, d) with its corner rounded over `k` yards.
export const softOver = (d, k = 6) => (d >= k ? d : d <= -k ? 0 : ((d + k) * (d + k)) / (4 * k));

// His path with the corners taken off where he plants and goes, blended in
// around the moment he first steered. `blur` is replay-tape.js's.
export function easeRoam(play, a, G, blur) {
  const from = play.s.free.since;
  const b = blur(a, FREE_TAPE.ease * G.hz);
  for (let i = 0; i < G.n; i++) a[i] += (b[i] - a[i]) * smooth((G.t(i) - from + 0.3) / 0.25);
  return a;
}
