import { command, leadPoint, earliestRelease, autoThrowType } from "../../qb/js/sim/engine.js";
import { throwSpeed } from "../../qb/js/sim/ball.js";
import { CONCEPTS } from "../../qb/js/sim/offense.js";
import { clamp } from "../../qb/js/sim/geom.js";

// The simulated quarterback. He works the progression in order: as each
// route comes on time he judges the window he sees, with some error, and
// throws it or moves on. A free rusher makes him throw hot if he saw it
// coming; under pressure he checks down, throws it away or takes the sack.
// He is a solid starter, not a star.
export const QB_PROFILE = {
  processing: 0.72, // how true his picture of a window is, and how fast he sees a free rusher
  poise: 0.72, // getting rid of the ball instead of taking the sack
  aggression: 0.5, // how tight a window he will throw into
  anticipation: 0.55, // how far before the break he will let it go
  deepBall: 0.3, // how well he places a ball that travels 20 yards and more
};

// Routes that are open (or not) from the first step; the rest wait for the break.
const FROM_THE_SNAP = new Set(["slant", "flat", "arrow", "glance", "shallow", "meshHigh", "meshLow"]);
const THINK = 0.1; // seconds between looks at the picture
const OPEN_ENOUGH = 0.55;
const DEEP_BAR = 0.7; // a deep ball has to look clearly open
const LOOK_TIME = 0.4; // seconds a read gets before he comes off it

export function createQb(rng, profile = QB_PROFILE) {
  return { rng, profile, nextThink: 0, bias: new Map(), seen: new Map(), since: new Map(), spent: new Set(), hot: null, rpo: null, bail: null, threw: null, log: [] };
}

function note(ai, state, kind, extra = {}) {
  ai.log.push({ t: state.t, kind, ...extra });
}

// How open a throw to `r` would be when the ball gets there: the yards the
// nearest defender is short of the catch point, and the room in the lane.
export function windowFor(state, r, type) {
  const qb = state.qb;
  const P = leadPoint(state, r, type);
  const dist = Math.hypot(P.x - qb.x, P.y - qb.y);
  const T = Math.max(0.18, dist / throwSpeed(type, dist, state.knobs.arm));
  let margin = 9;
  let lane = 9;
  for (const d of state.defense) {
    if (d.rush && d.rush.phase !== "dropped") continue;
    const dx = P.x - d.x;
    const dy = P.y - d.y;
    const dn = Math.hypot(dx, dy);
    const vmax = d.attrs.speed * 0.95;
    const toward = dn > 0.01 ? Math.max(0, (d.vx * dx + d.vy * dy) / dn) : 0;
    const react = toward > vmax * 0.5 ? 0.06 : d.ai.assign.t === "man" ? 0.16 : 0.26;
    const tAcc = Math.max(0, (vmax - toward) / d.attrs.accel);
    const dAcc = toward * tAcc + 0.5 * d.attrs.accel * tAcc * tAcc;
    const tMove = dn <= dAcc ? (-toward + Math.sqrt(toward * toward + 2 * d.attrs.accel * dn)) / d.attrs.accel : tAcc + (dn - dAcc) / vmax;
    margin = Math.min(margin, (react + tMove - T) * vmax);
    // Can he step into the lane before the ball passes him?
    const l2 = dist * dist || 1;
    const tt = ((d.x - qb.x) * (P.x - qb.x) + (d.y - qb.y) * (P.y - qb.y)) / l2;
    if (tt < 0.08 || tt > 0.9) continue;
    if (type !== "bullet" && tt > 0.18 && tt < 0.8) continue; // the ball is over his head
    const cx = qb.x + (P.x - qb.x) * tt;
    const cy = qb.y + (P.y - qb.y) * tt;
    const reach = d.attrs.speed * 0.8 * Math.max(0, tt * T - 0.2);
    lane = Math.min(lane, Math.hypot(d.x - cx, d.y - cy) - reach);
  }
  let open = clamp(Math.min(margin / 2.4, lane / 1.3 + 0.15), -1, 1.5);
  // A receiver still running away from the spot (the top of a hitch or a
  // curl) can't get back to it before the ball does.
  const ready = reachTime(r, P) <= T + 0.1;
  if (!ready) open = Math.min(open, -0.5);
  return { P, T, dist, depth: P.y - state.los, margin, lane, open, ready };
}

// Seconds for a receiver to get to a point, from his speed toward or away from it.
function reachTime(r, P) {
  const dx = P.x - r.x;
  const dy = P.y - r.y;
  const d = Math.hypot(dx, dy);
  if (d < 0.4) return 0;
  const a = r.attrs.accel;
  const vmax = r.attrs.speed;
  const along = (r.vx * dx + r.vy * dy) / d;
  let t = 0;
  let dist = d;
  let v = along;
  if (along < 0) {
    const brake = r.attrs.decel * 0.9;
    t = -along / brake;
    dist = d + (along * along) / (2 * brake);
    v = 0;
  }
  const tAcc = Math.max(0, (vmax - v) / a);
  const dAcc = v * tAcc + 0.5 * a * tAcc * tAcc;
  return t + (dist <= dAcc ? (-v + Math.sqrt(v * v + 2 * a * dist)) / a : tAcc + (dist - dAcc) / vmax);
}

// Whether the route is far enough along to throw: quick routes at once,
// the rest near the break (how near is his anticipation).
function onTime(ai, state, r) {
  const route = r.route;
  if (!route || r.status === "settled") return true;
  // A screen is thrown once the man has turned and has room to catch it.
  if (CONCEPTS[state.concept].family === "screen") return route.idx >= 1 && Math.hypot(r.x - state.qb.x, r.y - state.qb.y) >= 7;
  if (state.t < route.delay + (r.releaseDelay || 0) + 0.25) return false;
  if (route.check || route.pts.length < 2 || FROM_THE_SNAP.has(route.key)) return true;
  if (route.idx >= 1) return true;
  if (route.depth === "short" && route.pts.length < 3) return true;
  const wp = route.pts[0];
  return Math.hypot(wp.x - r.x, wp.y - r.y) < 1.2 + 3.2 * ai.profile.anticipation;
}

// One look at a receiver: the real window plus his error. Now and then he
// doesn't see the defender sitting in the lane, which is how picks happen.
function look(ai, state, r, { glance = false } = {}) {
  const type = CONCEPTS[state.concept].family === "screen" ? "touch" : autoThrowType(state, r);
  const w = windowFor(state, r, type);
  const p = ai.profile;
  if (!ai.bias.has(r.id)) ai.bias.set(r.id, { err: ai.rng.gauss(0, 0.12 + 0.6 * (1 - p.processing)), blind: ai.rng.chance(0.7 * (1 - p.processing)) });
  const b = ai.bias.get(r.id);
  const pressure = state.pressure.level;
  const jitter = ai.rng.gauss(0, (pressure === "clean" ? 0.04 : 0.12) + (glance ? 0.12 : 0));
  const seen = b.blind ? clamp(w.margin / 2.4, -1, 1.5) : w.open;
  const view = { id: r.id, type, open: seen + b.err + jitter, real: w.open, depth: w.depth, dist: w.dist, t: state.t };
  ai.seen.set(r.id, view);
  return view;
}

// The bar a window has to clear for him to throw it.
function bar(ai, state, view, { last, alert }) {
  let b = OPEN_ENOUGH + (0.5 - ai.profile.aggression) * 0.3;
  if (view.depth > 16) b += DEEP_BAR;
  if (alert) b += 0.08;
  if (last) b -= 0.22;
  const pressure = state.pressure.level;
  if (pressure === "muddy") b -= 0.1;
  if (pressure === "hurried") b -= 0.28;
  // Third and fourth down: don't take the short one early with time to wait.
  if (state.down >= 3 && !last && pressure === "clean" && view.depth < state.togo - 1.5) b += 0.3;
  return b;
}

function throwIt(ai, state, view, why) {
  // On the boot he plants his feet first, unless the end is on him.
  if (state.drop.boot && !state.scramble && state.pressure.level !== "hurried" && state.platform !== "set") {
    if (!ai.plant) ai.plant = state.t;
    if (state.t - ai.plant < 0.45) {
      command(state, { type: "move", x: -state.bootSide, y: 0 });
      ai.nextThink = state.t + 0.05;
      return false;
    }
  }
  // The long ball is the hardest one to place: the farther it travels, the
  // more it drifts off the spot.
  const sd = Math.max(0, (view.dist || 0) - 14) * (0.13 - 0.07 * ai.profile.deepBall);
  const offset = sd > 0 ? { x: ai.rng.gauss(0, sd), y: ai.rng.gauss(0, sd * 1.2) } : null;
  if (!command(state, { type: "throw", id: view.id, throwType: view.type, offset })) return false;
  ai.threw = { id: view.id, why, open: view.open, real: view.real, t: state.t, pressure: state.pressure.level, deep: sd > 0.8 };
  note(ai, state, "throw", { id: view.id, why });
  return true;
}

function throwAway(ai, state, why) {
  if (!command(state, { type: "throwAway" })) return false;
  ai.threw = { id: null, why, t: state.t, pressure: state.pressure.level };
  note(ai, state, "throwAway", { why });
  return true;
}

// Called once per engine tick while the play is live.
export function qbStep(ai, state) {
  if (state.phase !== "live" || state.ball.state !== "held" || state.throwQueue || state.qbDown) return;
  if (state.t < ai.nextThink) return;
  ai.nextThink = state.t + THINK;
  if (state.t < earliestRelease(state) || state.blind || state.noPass) return;
  const reads = state.reads;
  const byId = state.byId;
  const pressure = state.pressure.level;
  const p = ai.profile;

  // RPO: read the conflict defender during the mesh, then throw or give.
  if (state.drop.rpo && !state.drop.run) {
    if (state.t >= state.drop.mesh) return;
    if (!ai.rpo) {
      const right = ai.rng.chance(0.74 + 0.22 * p.processing);
      ai.rpo = { throwIt: right ? !!state.rpoBite : !state.rpoBite, right };
      note(ai, state, "rpoRead", { bite: !!state.rpoBite, right });
    }
    if (!ai.rpo.throwIt || !reads.length) return;
    const view = look(ai, state, byId[reads[0].id]);
    if (view.open >= 0.3) throwIt(ai, state, view, "rpo");
    return;
  }

  // A rusher nobody has: throw hot if he saw it, or once he feels it.
  if (state.hotFree && state.hotId) {
    if (!ai.hot) {
      const saw = ai.rng.chance(clamp(0.45 + 0.5 * p.processing + (state.predictedFree && state.predictedFree.length ? 0.1 : 0), 0, 0.97));
      ai.hot = { saw, at: saw ? 0 : 9 };
      note(ai, state, "hot", { saw });
    }
    const feels = state.pressure.ttc < 0.75;
    if (ai.hot.saw || feels) {
      const view = look(ai, state, byId[state.hotId]);
      if (view.open >= 0.22) return void throwIt(ai, state, view, ai.hot.saw ? "hot" : "hotLate");
    }
  }

  // The boot: out of the fake he rolls high and slow, and runs from the end
  // if the end didn't bite.
  if (state.drop.boot && !state.scramble && !ai.plant && state.t > state.drop.fake + 0.1) command(state, { type: "move", x: state.bootSide, y: 0, sprint: state.pressure.ttc < 0.9 });

  // With time, he gets to the top of his drop first; a screen waits for the
  // rush to come upfield.
  if (pressure !== "hurried" && (!state.qbSet || (CONCEPTS[state.concept].family === "screen" && state.t < state.beats[0] + 0.15))) return;

  // Work the progression in order. He stays on a read until its route has
  // had its moment (he waits for the break, then gives it a beat), throws it
  // if it looks open, and only then comes off to the next. The last read
  // (usually the checkdown) is where he ends up.
  const eyeId = state.qbEyes && state.qbEyes.id;
  const lastIdx = reads.length - 1;
  let idx = reads.findIndex((rd) => byId[rd.id] && byId[rd.id].status !== "blocking" && !ai.spent.has(rd.id));
  if (idx < 0) idx = lastIdx;
  const cur = idx >= 0 ? byId[reads[idx].id] : null;
  const last = idx === lastIdx && reads.length > 1;
  let waiting = false;
  if (cur && cur.status !== "blocking") {
    if (onTime(ai, state, cur)) {
      if (!ai.since.has(cur.id)) ai.since.set(cur.id, state.t);
      const view = look(ai, state, cur, { glance: cur.id !== eyeId });
      const alert = state.hcAlert === cur.id;
      if (view.open >= bar(ai, state, view, { last, alert })) {
        const why = alert ? "alert" : last ? "checkdown" : idx === 0 ? "first" : "progression";
        return void throwIt(ai, state, view, why);
      }
      if (!last && state.t - ai.since.get(cur.id) >= LOOK_TIME) ai.spent.add(cur.id);
    } else if (!last && state.t > state.lastBeat) ai.spent.add(cur.id);
    else waiting = !last;
  }

  // Out of time or the rush is home: anyone at all, then the ball in the
  // stands or the sack.
  const out = state.t > state.lastBeat + 0.5 && !waiting;
  if (pressure === "hurried" || out) {
    if (!ai.bail) ai.bail = { away: ai.rng.chance(0.1 + 0.45 * p.poise), force: ai.rng.chance(0.2 + 0.4 * p.aggression) };
    let best = null;
    for (const rd of reads) {
      const r = byId[rd.id];
      if (!r || r.status === "blocking" || !onTime(ai, state, r)) continue;
      const view = look(ai, state, r, { glance: r.id !== eyeId });
      if (!best || view.open > best.open) best = view;
    }
    // The longer he holds it, the tighter the window he'll try.
    const held = clamp((state.t - state.lastBeat - 0.5) / 1.2, 0, 1);
    const floor = pressure === "hurried" ? (ai.bail.force ? 0.08 : 0.26) : 0.42 - 0.24 * held * (0.5 + p.aggression);
    if (best && best.open >= floor) return void throwIt(ai, state, best, pressure === "hurried" ? "underPressure" : "late");
    if (pressure === "hurried" ? ai.bail.away : state.t > state.lastBeat + 1.7) return void throwAway(ai, state, pressure === "hurried" ? "pressure" : "nothingThere");
  }
}
