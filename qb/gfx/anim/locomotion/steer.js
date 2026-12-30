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
export const createSteerInput = () => ({ on: false, watch: 0, cover: true, give: 0, open: 0, hold: false, press: 0, close: false,
  effort: 0, arms: 1, carry: false, threat: 0, style: 0, heavy: 0, slot: -1, far: null, lead: 0 });

export function createSteer() {
  return { way: -1, age: 0, want: -1, wantT: 0, flip: 0, flipT: 9, side: 0, goal: 0, live: false, given: false, dir: 0, own: true, adrift: 0, calm: 0, low: 0, bias: 0, watchV: 0, watch: 0 };
}
export function resetSteer(S) {
  S.way = -1; S.age = 0; S.want = -1; S.wantT = 0; S.flip = 0; S.flipT = 9; S.side = 0;
  S.live = false; S.given = false; S.own = true; S.adrift = 0; S.calm = 0; S.low = 0; S.bias = 0; S.watchV = 0;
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
