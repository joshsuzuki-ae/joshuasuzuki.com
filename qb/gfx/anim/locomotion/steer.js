// Which way a player's hips point while he watches one thing and goes
// another. The simulation turns defenders to what they watch at any speed;
// legs only pedal or shuffle so fast. This picks one way of going (run,
// shuffle either side, backpedal), commits to it, and swings the body round
// at a rate a body can manage, the same way round all through a hip flip.
import { clamp, smooth, wrap, damp, springAngle } from "./math.js";

const H = Math.PI / 2, TAU = 2 * Math.PI, WAYS = [0, H, -H, Math.PI];

// What a caller fills each frame and passes as inp.steer.
//   watch   world heading of what he watches
//   cover   true for a defender in coverage, false for a receiver, who
//           keeps inp.face while that is near the way he runs
//   give    0..1: how far to hand the body back to inp.face
//   open    side (+1 left, -1 right) he would rather open to, or 0
//   hold    keep the heading he has (after the whistle)
//   press   0..1: how urgently he goes, which opens his hips sooner
//   close   handed over, follow inp.face as closely as unsteered locomotion
// and for effort.js:
//   effort  0..1: how much effort and style to lay over the gait
//   arms    0..1: how free his upper body is for it
//   carry   he has the ball
//   threat  0..1: a tackler is near
//   style   seed of his own way of running; heavy 0..1 for his build;
//           slot, his place among teammates, keeps theirs apart
//   far     a break further off than inp.route tells (route.js)
//   lead    radians a receiver turns ahead of inp.face into a break
//   tech    null, or a createTech() filled by the coverage layer: he then
//           keeps his hips square or opens them as his technique has it
export const createSteerInput = () => ({ on: false, watch: 0, cover: true, give: 0, open: 0, hold: false, press: 0, close: false,
  effort: 0, arms: 1, carry: false, threat: 0, style: 0, heavy: 0, slot: -1, far: null, lead: 0, tech: null });

// What a defender's technique asks of his hips. Speeds in world yd/s.
//   square  world heading his hips hold while square
//   ask     what the simulation says he means to do: ASK.* (0 = not said)
//   hold    stay square though the simulation has turned him away
//   go      open now, whatever the simulation's facing
//   back    fastest he pedals; side, fastest he shuffles
//   bail    0..1: running side-on, hips `angle` off his path toward `inside`
//   inside  +1 left or -1 right of his path
//   open    side he would rather open to, or 0
//   quick   how fast his hip turn is, 1 being the usual
//   slide   0..1: how far his hips open into a sideways drop
//   chase   told to run, he runs however nearly forward he goes
//   toward  world heading he means to break toward as he plants, or NaN
//   led     inp.steer.watch is the facing the simulation itself turns, which
//           settles which way round he turns and where slow hips point
//   since   seconds since the simulation had him open his hips
//   lane    world heading a bail runs along, or NaN for his path
//   bailed  seconds since he left his bail
//   round   +1 or -1: the way round he comes back to `toward` out of a plant
//   held    0..1: how much of the way to `toward` he is held
//   steady  0..1: through a plant his hips ignore the swing of a slow path
export const ASK = { none: 0, pedal: 1, shuffle: 2, run: 3, still: 4 };
export const createTech = () => ({ on: false, square: -H, ask: 0, hold: false, go: false, back: 7.4, side: 6.4, bail: 0, angle: 1.1, inside: 1, open: 0, quick: 1, slide: 0.5, chase: false, toward: NaN, led: false, since: 9, lane: NaN, bailed: 9, round: 0, steady: 0, held: 1 });

export function createSteer() {
  return { way: -1, age: 0, want: -1, wantT: 0, flip: 0, flipT: 9, side: 0, goal: 0, live: false, given: false, dir: 0, own: true, adrift: 0, calm: 0, low: 0, bias: 0, watchV: 0, watch: 0,
    tech: false, opened: false, openT: 9, bail: 0, lean: 0, askT: 0, from: 0, swing: 0 };
}
export function resetSteer(S) {
  S.way = -1; S.age = 0; S.want = -1; S.wantT = 0; S.flip = 0; S.flipT = 9; S.side = 0;
  S.live = false; S.given = false; S.own = true; S.adrift = 0; S.calm = 0; S.low = 0; S.bias = 0; S.watchV = 0;
  S.tech = false; S.opened = false; S.openT = 9; S.bail = 0; S.lean = 0; S.askT = 0; S.from = 0; S.swing = 0;
}

// Speeds (rig yards a second) up to which each way is kept and taken up.
const COVER = { back: [4.8, 3.7], side: [3.9, 3.1] };

function choose(S, I, dir, v, acc, now) {
  const cur = S.way;
  // Driving hard, he opens before he is going too fast to.
  const soon = v + clamp(acc - 1, 0, 9) * 0.14 + 0.5 * I.press;
  let best = 0, least = 1e9;
  for (let w = 0; w < 4; w++) {
    const same = w === cur, hips = dir - WAYS[w];
    const off = Math.abs(wrap(I.watch - hips));
    let cost = off;
    if (w) {
      const L = w === 3 ? COVER.back : COVER.side;
      if (same ? soon > L[0] : soon > L[1]) continue;
      if (off > (w === 3 ? 1.2 : 1.1) + (same ? 0.25 : 0)) continue;
    } else cost += 0.6 * (1 - smooth(1.2, 2.8, soon));
    if (same) cost -= 0.45;
    // Of two fair choices, the one that asks less turning.
    cost += 0.2 * Math.abs(wrap(hips - now));
    if (cost < least) { least = cost; best = w; }
  }
  return best;
}

function goalFor(S, I, dir, v, dt, fresh) {
  const w = S.way;
  if (w < 0) { S.bias = 0; return I.watch; }
  const ideal = dir - WAYS[w];
  let off = wrap(I.watch - ideal);
  if (w === 0) {
    // Bailing: hips open a little toward what he watches, less at a sprint.
    if (S.side && off * S.side < -2.3) off += S.side * TAU;
    else if (Math.abs(off) > 0.3) S.side = off < 0 ? -1 : 1;
    const most = I.cover ? 0.3 * (1 - smooth(5, 8.5, v)) : 0.15;
    const bias = clamp(off * 0.3, -most, most);
    S.bias = fresh ? bias : S.bias + clamp(bias - S.bias, -1.5 * dt, 1.5 * dt);
    return ideal + S.bias;
  }
  S.bias = 0;
  return ideal + clamp(off, -0.6, 0.6);
}

// Begins a hip flip of `swing` radians from heading `prev`.
function beginFlip(S, I, a, prev, swing) {
  // Dead astern he opens the way he is already turning, the short way to
  // where his path bends, toward what he watches, or toward his man.
  const ahead = wrap(swing + clamp(a.turnRate, -3, 3) * 0.25);
  if (Math.abs(swing) > 2.6 && Math.abs(ahead) <= 2.75) swing = ahead;
  else if (Math.abs(swing) > 2.75) {
    const to = wrap(I.watch - prev);
    const pick = Math.abs(a.face.v) > 3 ? a.face.v : Math.abs(S.watchV) > 3 ? S.watchV : Math.abs(to) > 0.3 && Math.abs(to) < 2.8 ? to : I.open || (a.opt.seed & 1 ? 1 : -1);
    if (pick * swing < 0) swing += Math.sign(pick) * TAU;
  }
  S.flip = Math.sign(swing); S.flipT = 0;
  S.side = -S.flip;
}

// Advances a.face and returns the heading aimed at. `fresh`: nothing
// carries over.
export function steer(a, I, face, dt, fresh) {
  const S = a.steer, v = a.speed, prev = a.face.x;
  const along = v > 0.1 ? (a.ax * a.vx + a.ay * a.vy) / (v * a.scale) / a.scale : 0;
  if (fresh) { resetSteer(S); S.goal = face; }
  const joined = !S.live && !fresh;
  S.live = true;
  if (joined) S.goal = prev;
  if (fresh || joined) S.watch = I.watch;
  else if (dt > 0) { S.watchV += (clamp(wrap(I.watch - S.watch) / dt, -10, 10) - S.watchV) * damp(0.05, dt); S.watch = I.watch; }
  if (v > 0.5 || fresh) S.dir = Math.atan2(a.vy, a.vx);
  S.age += dt; S.flipT += dt;

  // A receiver goes as the game turns him, unless that has him going
  // backward or sideways faster than legs do.
  if (!I.cover) {
    const off = Math.abs(wrap(face - S.dir)), most = off > 2.1 ? 4.6 : 4.2;
    if (fresh) S.own = !(v > most && off > 1.1);
    else if (S.own) {
      S.adrift = v > most && off > 1.1 && I.give < 0.5 && !I.hold ? S.adrift + dt : 0;
      if (S.adrift > 0.12) {
        S.own = false; S.way = 0; S.age = 0; S.calm = 0; S.adrift = 0; S.flip = 0; S.bias = 0;
        const swing = wrap(S.dir - prev);
        if (Math.abs(swing) > 1.2) beginFlip(S, I, a, prev, swing);
      }
    } else {
      S.calm = off < 0.5 || (v < 1.5 && S.age > 0.3) ? S.calm + dt : 0;
      if ((S.calm > 0.15 && Math.abs(wrap(face - prev)) < 0.6) || S.calm > 0.6) { S.own = true; S.flip = 0; a.goalRate = 0; }
    }
    if (S.own) {
      if (I.lead) face += I.lead;
      S.given = true; S.way = -1; S.goal = face;
      if (dt > 0 && !fresh) {
        a.goalRate += (clamp(wrap(face - a.faceGoal) / dt, -8, 8) - a.goalRate) * damp(0.06, dt);
        const half = v > 3 ? 0.05 : 0.08, max = 11;
        const err = wrap(face + a.goalRate * half * 0.9 - prev);
        springAngle(a.face, prev + clamp(err, -1.4, 1.4), half, dt);
        a.face.v = clamp(a.face.v, -max, max);
        a.face.x = prev + clamp(a.face.x - prev, -max * dt, max * dt);
      }
      return face;
    }
  } else S.own = false;
  S.given = I.give > 0.5;
  const K = I.cover && I.tech && I.tech.on ? I.tech : null;
  if (K) return steerTech(a, S, I, K, face, dt, fresh, joined);
  if (S.tech) {
    // Back to the plain steering from the way he is going.
    S.tech = false; S.opened = false; S.bail = 0; S.bias = 0; S.want = -1; S.wantT = 0;
    if (S.way === 0 && Math.abs(wrap(S.dir - prev)) > 1.2) { S.way = -1; S.age = 0; }
  }

  if (!(I.hold && !fresh)) {
    let next = S.way;
    // Judge by where the path is bending to, so a sweep is one change.
    const dir = S.dir + clamp(a.turnRate, -5, 5) * 0.1 * smooth(1, 2.5, v);
    // Having all but stopped, he chooses afresh.
    S.low = v < 1.6 ? 0.4 : Math.max(0, S.low - dt);
    const anew = fresh || joined || S.way < 0 || (S.low > 0 && !S.flip);
    if (v < (S.way < 0 ? 0.7 : 0.45)) next = -1;
    else if (!I.cover) next = 0;
    else if (S.flip && S.flipT < 0.5 && v > 2) next = 0;
    else next = choose(S, I, dir, v, along, prev);
    if (next !== S.way) {
      if (next === S.want) S.wantT += dt; else { S.want = next; S.wantT = dt; }
      const forced = next === 0 && S.way > 0 && v > (S.way === 3 ? COVER.back[0] : COVER.side[0]) - 1.2;
      // Turning back to pedal or shuffle waits to be sure; opening up does not.
      const wait = fresh || joined || S.way < 0 ? 0 : anew ? 0.03 : forced ? 0.02 : next === 0 ? 0.06 : next < 0 ? 0.12 : 0.18;
      const dwell = anew || forced ? 0 : next === 0 ? 0.2 : 0.5;
      if (S.wantT >= wait && S.age >= dwell) {
        const from = S.way;
        S.way = next; S.age = 0; S.wantT = 0; S.want = -1;
        S.flip = 0;
        if (!fresh && !joined && next === 0 && from !== 0 && I.give < 0.5) {
          const swing = wrap(S.dir - prev);
          if (Math.abs(swing) > 1.0 && (from > 0 || v > 2)) beginFlip(S, I, a, prev, swing);
        }
      }
    } else { S.want = -1; S.wantT = 0; }
    // Running one way and sent sharply back the other: that is a flip too.
    if (!S.flip && S.way === 0 && !fresh && !joined && v > 2.2 && I.give < 0.5 && S.flipT > 0.6) {
      const swing = wrap(S.dir - prev);
      if (Math.abs(swing) > 1.7) beginFlip(S, I, a, prev, swing);
    }
    S.goal = goalFor(S, I, S.way > 0 ? dir : S.dir, v, dt, fresh);
    // Pulling up, he squares back to what he watches.
    if (I.cover && S.way === 0 && !S.flip && along < -4 && v < 3.5) S.goal += wrap(I.watch - S.goal) * (1 - smooth(1.5, 3.5, v)) * smooth(4, 9, -along) * 0.7;
  }
  let goal = S.goal;
  if (I.close && I.give >= 1 && !fresh && dt > 0) {
    // Wholly handed over: follow as closely as unsteered locomotion does.
    S.flip = 0;
    a.goalRate += (clamp(wrap(face - a.faceGoal) / dt, -8, 8) - a.goalRate) * damp(0.06, dt);
    const half = v > 3 ? 0.05 : 0.08, max = 11;
    const err = wrap(face + a.goalRate * half * 0.9 - prev);
    springAngle(a.face, prev + clamp(err, -1.4, 1.4), half, dt);
    a.face.v = clamp(a.face.v, -max, max);
    a.face.x = prev + clamp(a.face.x - prev, -max * dt, max * dt);
    return face;
  }
  if (I.give > 0) { goal += wrap(face - goal) * I.give; if (I.give > 0.5) S.flip = 0; }
  if (fresh) { a.face.x = a.faceGoal = goal; a.face.v = 0; return goal; }
  if (!(dt > 0)) return goal;

  let err = wrap(goal - prev);
  if (S.flip) {
    // Stay on the chosen side until most of the way round.
    if (err * S.flip < 0 && Math.abs(err) > 2.2 && S.flipT < 0.4) err += S.flip * TAU;
    if (Math.abs(err) < 0.45 || S.flipT > 0.7 || err * S.flip < 0) S.flip = 0;
  }
  const big = S.flipT < 0.7 || Math.abs(err) > 1.2;
  const cap = S.flip ? 10.5 : v > 3 || big ? 10 : 7, alpha = S.flip ? 90 : 75, gain = v > 3 ? 16 : 10;
  // Feed forward the turn of the path so a steady curve is tracked.
  const ff = S.way >= 0 && !S.flip && I.give < 0.5 && !I.hold ? clamp(a.turnRate, -5, 5) * smooth(2, 4, v) * (S.way ? 0.5 : 1) : 0;
  const n = Math.max(1, Math.ceil(dt * 120 - 1e-6)), h = dt / n;
  let x = prev, r = a.face.v;
  for (let i = 0; i < n; i++) {
    const e = Math.abs(err);
    const want = clamp(Math.sign(err) * Math.min(cap, e * gain, Math.sqrt(1.5 * alpha * e)) + ff, -cap, cap);
    r += clamp(want - r, -alpha * h, alpha * h);
    x += r * h; err -= (r - ff) * h;
  }
  a.face.x = x; a.face.v = r;
  a.goalRate += (clamp(wrap(goal - a.faceGoal) / dt, -8, 8) - a.goalRate) * damp(0.06, dt);
  return goal;
}

// ---- Technique steering.

// How far hips held square give way toward travel `rel` off square.
function giveWay(rel, v, slide) {
  const r = Math.abs(rel), sg = rel < 0 ? -1 : 1;
  // Creeping forward he turns part of the way; sideways he opens a little
  // more the faster he goes; backward he stays near enough over his path.
  const fwd = r * 0.55 * smooth(0.8, 3, v);
  const side = 0.12 + (0.25 + 0.45 * slide) * smooth(2.2, 5.5, v);
  const back = Math.max(0, Math.PI - r - 0.5) * 0.9;
  let t = fwd + (side - fwd) * smooth(0.7, 1.3, r);
  t += (back - t) * smooth(1.75, 2.45, r);
  return sg * Math.min(t, r) * smooth(0.4, 1.4, v);
}

// Pedaling on a slant, his hips weave part of the way round to keep the
// path behind him, never far off square.
function weave(rel, v, slide) {
  const d = Math.PI - Math.abs(rel), sg = rel < 0 ? -1 : 1;
  const most = 0.36 - 0.08 * slide, x = 0.55 * d;
  const keep = (most * x) / Math.sqrt(most * most + x * x);
  return -sg * keep * (1 - 0.6 * smooth(1.3, 1.9, d)) * smooth(0.3, 1.2, v);
}

// The way round the simulation turns from `prev` to `goal`, or 0.
function ledSide(I, prev, goal) {
  const on = wrap(goal - I.watch), come = wrap(I.watch - prev);
  if (Math.abs(on) > 0.7 && Math.abs(on) < 3.05) return Math.sign(on);
  return Math.abs(come) > 0.5 && Math.abs(come) < 2.9 ? Math.sign(come) : 0;
}
function flipTech(S, I, K, a, prev, swing) {
  const led = K.round && Math.abs(swing) > 2.5 ? K.round : K.led && Math.abs(swing) > 2.2 ? ledSide(I, prev, prev + swing) : 0;
  if (led) { if (led * swing < 0) swing += led * TAU; }
  else if (Math.abs(swing) > 2.5) {
    const to = wrap(I.watch - prev), ahead = wrap(swing + clamp(a.turnRate, -3, 3) * 0.25);
    const pick = Math.abs(a.face.v) > 3 ? a.face.v : Math.abs(swing + clamp(a.turnRate, -3, 3) * 0.25) <= 2.6 ? ahead
      : Math.abs(S.watchV) > 2.5 ? S.watchV : K.open || (Math.abs(to) > 0.3 && Math.abs(to) < 2.8 ? to : I.open || (a.opt.seed & 1 ? 1 : -1));
    if (pick * swing < 0) swing += Math.sign(pick) * TAU;
  }
  S.flip = Math.sign(swing); S.flipT = 0; S.side = -S.flip; S.swing = Math.abs(swing);
}

// Where open hips point: along his path, and as he slows to where the
// simulation faces, a little ahead of it toward his path.
// Once through his first turn, slow hips keep nearer the simulation's.
function ledWay(I, dir, v, since, steady = 0) {
  const d = wrap(dir - I.watch), late = Math.max(smooth(0.6, 1, since), steady);
  const most = 0.3 + 3 * smooth(0.6 + 0.6 * late, 2.6 + 1.6 * late, v);
  return I.watch + clamp(d, -most, most);
}
// How far through a hip turn of `swing` radians he is `t` seconds in.
function through(swing, t, q) {
  const len = clamp(0.1 + Math.abs(swing) / (clamp(Math.abs(swing) * 3.6, 7.5, 11) * q), 0.25, 0.6);
  return smooth(0, len + 0.03, t);
}

function steerTech(a, S, I, K, face, dt, fresh, joined) {
  const v = a.speed * a.scale, prev = a.face.x, anew = fresh || joined || !S.tech;
  const along = v > 0.1 ? (a.ax * a.vx + a.ay * a.vy) / v : 0;
  S.tech = true; S.openT += dt;
  const dir = S.dir + clamp(a.turnRate, -5, 5) * 0.08 * smooth(1, 2.5, v);
  const rel = wrap(dir - K.square), r = Math.abs(rel);
  const off = Math.abs(wrap(I.watch - dir)), away = Math.abs(wrap(I.watch - K.square));
  const most = K.side + (K.back - K.side) * smooth(1.6, 2.3, r);
  const told = K.ask !== ASK.none;
  // The simulation has turned him to run.
  const turned = away > 1.15 && off < 1.25 && r > 1.2;
  const laned = Number.isFinite(K.lane), lane = laned ? K.lane : S.dir;
  const bailing = K.bail > 0.5 && (laned && K.led ? true : (v > 0.6 || !anew) && r > 1.3);
  const led = K.led && told && !bailing, runs = led && K.ask === ASK.run && !K.hold;

  if (!(I.hold && !fresh)) {
    let open = S.opened;
    if (bailing) open = true;
    else if (anew && (fresh || !S.opened)) {
      if (runs && fresh && (K.go || (away > 0.9 && r > 0.9) || (away > 0.9 && v < 1.2))) open = true;
      else if (v < 0.8) open = false;
      else if (told) open = K.ask === ASK.run ? !K.hold && (r > 0.9 || v > 2.2 || K.go) : v > most + 1 || K.go;
      else open = r < 0.9 ? v > 2.6 : v > most || ((turned || K.go) && !K.hold && v > 1.2);
      if (!fresh && open !== (S.way === 0 && Math.abs(wrap(dir - prev)) < 1.2) && v > 2) open = S.way === 0;
      if (K.chase && !led && Number.isFinite(K.toward) && v > 3) open = true;
    } else if (!S.opened) {
      let want = false, wait = 0.05;
      if (runs && K.go && (r >= 0.9 || v < 1.2)) { want = true; wait = 0.02; }
      else if (r < 0.9) { want = told ? (v > (K.ask === ASK.run ? (K.chase || K.go ? 1.8 : 2.6) : 3.8) && along > -2) : (v > 2.6 + 0.8 * (K.hold ? 1 : 0) && along > -3) || (v > 1.3 && along > 4 && I.press > 0); wait = 0.04; }
      else if (v > most) { want = true; wait = 0.06; }
      else if (K.hold) want = false;
      else if (told) { want = (K.ask === ASK.run || K.go) && (v > 0.7 || (runs && away > 1.1)); wait = 0.02; }
      else if (K.go) { want = v > 0.7; wait = 0.02; }
      else { want = turned && v > 1.1; wait = v > 2.5 ? 0.03 : 0.08; }
      // Dead astern, wait the instant it takes the simulation to show its side.
      if (runs && want && v > 1 && Math.abs(wrap(S.dir - I.watch)) > 2.9 && S.askT < 0.08) wait = 0.08;
      S.askT = want ? S.askT + dt : 0;
      // Timed from the record, so any frame rate opens at the same moment.
      if (runs && want && K.go && K.since < 0.3) { if (K.since >= wait - 1e-6) open = true; }
      else if (want && S.askT >= wait - 1e-6) open = true;
    } else {
      let want = false, wait = 0.15;
      if ((runs && v < 0.6) || (K.round !== 0 && K.held >= 1 && v < most - 1)) want = false;
      else if (v < 0.6) { want = !(told && S.from !== 0 && S.openT < 1 && (K.ask === ASK.run || K.ask === ASK.still)); wait = 0.12; }
      else if (K.hold) { want = v < most - 1; wait = 0.1; }
      else if (told) { want = (K.ask === ASK.pedal || K.ask === ASK.shuffle || (K.ask === ASK.still && v < 1.5)) && !K.go && v < most - 0.8; wait = 0.05;
        // Still running on as the simulation faces, the log is behind him.
        if (led && v > 3.4 && off < 0.5 && away > 1.5 && r > 1.5) want = false; }
      else if (r < 0.9) { want = v < 1.8; wait = 0.2; }
      else {
        // Back to a pedal only once he has gathered himself.
        const slow = v < 2.4 || (S.from === 0 && v < 4.6 && along < 3) || (v < 4 && along < -2);
        want = !K.go && slow && away < 0.9 && off > 1.3 && v < most - 1.2; wait = 0.12;
      }
      S.askT = want ? S.askT + dt : 0;
      // Out of a bail he runs on a while, timed from the record.
      const dwell = led && K.bailed < 1 && K.ask !== ASK.run ? K.bailed > 0.4 : S.openT > (S.from === 0 ? 0.3 : told ? 0.4 : 0.6);
      if (want && S.askT >= wait - 1e-6 && dwell) open = false;
    }
    if (open !== S.opened || anew) {
      const was = S.opened;
      S.opened = open; S.askT = 0; S.age = 0; S.lean = anew ? 0 : S.lean;
      if (open) {
        S.openT = anew ? 9 : 0; S.from = S.way;
        if ((!anew || (!fresh && bailing && laned && K.led)) && !was && I.give < 0.5) {
          const goal = bailing ? lane + K.inside * K.angle : runs ? ledWay(I, S.dir, v, K.since) : S.dir;
          let swing = wrap(goal - prev);
          // A bail always opens toward the middle.
          if (bailing && laned && swing * K.inside > 0.6) swing -= K.inside * TAU;
          if (Math.abs(swing) > 0.9) {
            if (bailing && laned) { S.flip = Math.sign(swing); S.flipT = 0; S.side = -S.flip; S.swing = Math.abs(swing); }
            else flipTech(S, I, K, a, prev, swing);
          }
        }
      } else if (!anew) {
        S.flip = 0; S.openT = 0;
        const swing = wrap(K.square - prev);
        if (Math.abs(swing) > 1.4 && I.give < 0.5) flipTech(S, I, K, a, prev, swing);
      }
    }

    if (S.opened) {
      const b = bailing ? K.bail : 0;
      S.bail = anew ? (fresh && !bailing && K.bailed < 0.3 ? 1 - K.bailed / 0.3 : b) : S.bail + clamp(b - S.bail, -dt / 0.3, dt / 0.25);
      if (fresh && S.bail > 0 && !bailing) { S.flipT = S.openT = K.bailed; S.side = K.inside; S.swing = K.angle; S.from = 1; }
      if (!bailing && S.bail > 0 && S.bail + dt / 0.3 >= 1 - 1e-6 && !anew) { S.flipT = 0; S.side = K.inside; S.swing = K.angle; S.openT = 0; S.from = 1; }
      // Planting to come back, his hips start round before his path does.
      const back = K.round !== 0 && Number.isFinite(K.toward) && !bailing;
      const aims = (Number.isFinite(K.toward) || runs) && !bailing || (bailing && laned);
      let way = back ? K.toward : runs ? ledWay(I, S.dir, v, K.since, K.steady) : bailing ? lane : aims ? K.toward : S.dir;
      if (back && K.held < 1) { const on = runs ? ledWay(I, S.dir, v, K.since, K.steady) : S.dir; way = on + wrap(K.toward - on) * K.held; }
      // Running one way and sent sharply back the other.
      if (!S.flip && !anew && !bailing && (v > 2.2 || aims) && I.give < 0.5 && S.flipT > (back && K.held >= 1 ? 0.3 : 0.6)) {
        const swing = wrap(way - prev);
        if (Math.abs(swing) > (back || (runs && v < 3) ? 1.2 : 1.7)) flipTech(S, I, K, a, prev, swing);
      }
      let o = wrap(I.watch - way);
      if (S.side && o * S.side < -2.3) o += S.side * TAU;
      else if (Math.abs(o) > 0.3) S.side = o < 0 ? -1 : 1;
      const lim = 0.25 * (1 - smooth(5, 8.5, v)), bias = clamp(o * 0.3, -lim, lim);
      S.bias = anew ? bias : S.bias + clamp(bias - S.bias, -1.5 * dt, 1.5 * dt);
      const e = S.bail * S.bail * (3 - 2 * S.bail);
      S.goal = (v > 0.8 || S.flip || aims ? way : prev) + (v > 0.8 || S.flip || aims ? S.bias * (1 - e) + K.inside * K.angle * e : 0);
      S.way = 0;
      if (!S.flip && !bailing && !aims && along < -4 && v < 3.5) S.goal += wrap(K.square - S.goal) * (1 - smooth(1.5, 3.5, v)) * smooth(4, 9, -along) * 0.6;
    } else {
      S.bail = 0; S.bias = 0;
      let t = giveWay(rel, v, K.slide);
      // Waiting for the log, or holding square as he opens or pulls up,
      // he keeps the weave he had.
      if (K.ask === ASK.pedal && r > 1.2) t = weave(rel, v, K.slide);
      else if (told && r > 1.2 && K.ask !== ASK.shuffle && (K.hold || K.go || K.ask === ASK.still)) t = anew || K.ask === ASK.still ? weave(rel, v, K.slide) : S.lean;
      else if (K.ask === ASK.shuffle && r > 1.9) t = (rel < 0 ? -1 : 1) * (r - H - 0.35) * smooth(0.6, 1.8, v);
      else if (K.hold && !told) t *= 0.4;
      if (K.steady > 0 && !anew) t *= 1 - K.steady * (1 - smooth(1.2, 2.6, v));
      const rate = K.ask === ASK.pedal || K.steady > 0 ? 1.8 : 4;
      S.lean = anew ? t : S.lean + clamp(t - S.lean, -rate * dt, rate * dt);
      S.goal = K.square + S.lean;
      // The way underneath, for locomotion and whoever reads it.
      const q = wrap(dir - S.goal), aq = Math.abs(q), cur = S.way;
      let w = cur;
      if (v < (cur < 0 ? 0.7 : 0.45)) w = -1;
      else {
        const hy = 0.2;
        if (cur === 3 && aq > 2.0) w = 3;
        else if ((cur === 1 || cur === 2) && aq > 0.7 && aq < 2.4 && (q > 0) === (cur === 1)) w = cur;
        else if (cur === 0 && aq < 0.9 + hy) w = 0;
        else w = aq > 2.2 ? 3 : aq < 0.9 ? 0 : q > 0 ? 1 : 2;
      }
      if (w !== cur) {
        if (w === S.want) S.wantT += dt; else { S.want = w; S.wantT = dt; }
        if (anew || cur < 0 || S.wantT > 0.1) { S.way = w; S.age = 0; S.want = -1; S.wantT = 0; }
      } else { S.want = -1; S.wantT = 0; }
    }
  }
  let goal = S.goal;
  if (I.close && I.give >= 1 && !fresh && dt > 0) {
    S.flip = 0;
    a.goalRate += (clamp(wrap(face - a.faceGoal) / dt, -8, 8) - a.goalRate) * damp(0.06, dt);
    const half = a.speed > 3 ? 0.05 : 0.08, max = 11;
    const err = wrap(face + a.goalRate * half * 0.9 - prev);
    springAngle(a.face, prev + clamp(err, -1.4, 1.4), half, dt);
    a.face.v = clamp(a.face.v, -max, max);
    a.face.x = prev + clamp(a.face.x - prev, -max * dt, max * dt);
    return face;
  }
  if (I.give > 0) { goal += wrap(face - goal) * I.give; if (I.give > 0.5) S.flip = 0; }
  if (fresh) {
    a.face.x = a.faceGoal = goal; a.face.v = 0;
    // Cut into the middle of a turn, he is part of the way round.
    const bails = bailing && laned && K.led;
    if ((runs || bails) && S.opened && I.give < 0.5 && K.since < 0.7) {
      const from = bails ? -H : K.square + (r > 1.2 ? weave(rel, v, K.slide) : giveWay(rel, v, K.slide));
      let swing = wrap(goal - from);
      if (bails) { if (swing * K.inside > 0.6) swing -= K.inside * TAU; }
      else if (Math.abs(swing) > 2.2) { const sg = ledSide(I, from, goal); if (sg * swing < 0) swing += sg * TAU; }
      const u = through(swing, K.since, K.quick), rest = swing * (1 - u);
      if (Math.abs(swing) > 0.9 && Math.abs(rest) > 0.35) {
        S.flip = Math.sign(swing); S.flipT = Math.max(0.01, K.since); S.side = -S.flip; S.swing = Math.abs(swing);
        S.openT = K.since; S.from = 3;
        a.face.x = goal - rest; a.face.v = S.flip * Math.min(8, 30 * K.since);
      }
    }
    return goal;
  }
  if (!(dt > 0)) return goal;

  let err = wrap(goal - prev);
  if (S.flip) {
    if (err * S.flip < 0 && Math.abs(err) > (led ? 1.8 : 2.2) && S.flipT < (led ? 0.6 : 0.45)) err += S.flip * TAU;
    if (Math.abs(err) < 0.3 || S.flipT > 0.8 || err * S.flip < 0) S.flip = 0;
  }
  // A hip turn takes about as long whatever its size: near 0.27 s in press, 0.33 s out of a pedal.
  const q = K.quick, big = S.flipT < 0.7;
  const cap = S.flip ? clamp(S.swing * 3.6, 7.5, 11) * q : big || Math.abs(err) > 1.2 ? 9 : (S.opened && v > 3) || runs ? 9 : 5.5;
  const alpha = S.flip ? 80 * q : runs ? 80 : 60, gain = S.flip || big ? 14 * q : (S.opened && v > 3) || runs ? 14 : 9;
  const ff = S.opened && !S.flip && I.give < 0.5 && !I.hold ? clamp(a.turnRate, -5, 5) * smooth(2, 4, v) : 0;
  const n = Math.max(1, Math.ceil(dt * 120 - 1e-6)), h = dt / n;
  let x = prev, w = a.face.v;
  for (let i = 0; i < n; i++) {
    const e = Math.abs(err);
    const want = clamp(Math.sign(err) * Math.min(cap, e * gain, Math.sqrt(1.5 * alpha * e)) + ff, -cap, cap);
    w += clamp(want - w, -alpha * h, alpha * h);
    x += w * h; err -= (w - ff) * h;
  }
  a.face.x = x; a.face.v = w;
  a.goalRate += (clamp(wrap(goal - a.faceGoal) / dt, -8, 8) - a.goalRate) * damp(0.06, dt);
  return goal;
}
