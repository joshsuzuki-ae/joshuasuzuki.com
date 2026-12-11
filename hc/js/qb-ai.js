import { command, leadPoint, earliestRelease, autoThrowType } from "../../qb/js/sim/engine.js";
import { throwSpeed } from "../../qb/js/sim/ball.js";
import { CONCEPTS } from "../../qb/js/sim/offense.js";
import { clamp } from "../../qb/js/sim/geom.js";
import { FIELD_WIDTH } from "../../qb/js/sim/field.js";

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
  arm: 56, // the farthest he will try to throw it, in yards from where he stands
};

// Quick routes with no break to wait for; the rest wait for the break.
const FROM_THE_SNAP = new Set(["slant", "flat", "arrow", "glance", "shallow", "meshHigh", "meshLow"]);
const THINK = 0.1; // seconds between looks at the picture
const OPEN_ENOUGH = 0.55; // how open a read has to look for him to throw it on time
const LAYER = 9; // yards downfield where a touch throw over the underneath coverage is an option
const DEEP = 20; // yards downfield where a throw counts as a deep ball
const DEEP_BAR = 0.3; // a deep ball has to look clearly open
const LOOK_TIME = 0.4; // seconds a read gets before he comes off it
const QUICK_T = 0.85; // the earliest a quick route is thrown, in seconds after the snap
const LATE_FLOOR = 0.35; // the window he'll take once the progression is done
const LATE_DEEP = 0.3; // how much more open a late deep ball has to look
const GIVE_UP = 1.8; // seconds past his last hitch before he throws it away
const AWAY = 0.02; // base chance he throws it away instead of taking the sack
const BLIND = 0.35; // how often he misses the defender sitting in the lane
const ERR = 0.4; // how far off his picture of a window can be, at no processing at all
const PLACEMENT_SHORT = 0.25; // yards his ball is off the spot on a throw of 8 yards or less, on top of the engine's own error
const PLACEMENT = 0.8; // the same at 16 yards and beyond
const FAR = 18; // yards in the air where his placement starts to go
const BOOT_RUN = 0.45; // seconds: an unblocked rusher this close on the boot and he runs for it
const BOOT_HURRIED = 0.3; // seconds: this close and he has to get rid of it
const SCREEN_BAR = -0.5; // a screen is thrown unless the window looks this bad (a defender sitting on it)
const SIDELINE = 1.6; // yards from the sideline where he won't put the ball

export function createQb(rng, profile = QB_PROFILE) {
  return { rng, profile, nextThink: 0, bias: new Map(), seen: new Map(), since: new Map(), spent: new Set(), sharp: new Map(), back: new Map(), hot: null, rpo: null, bail: null, threw: null, log: [] };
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
  // The ball would get there after a sharp cut he hasn't made yet: he'll
  // come out of it slower than the lead allows.
  if (cutAhead(r, P)) open = Math.min(open, -0.5);
  // No room left: the catch point is on the sideline.
  if (P.x < SIDELINE || P.x > FIELD_WIDTH - SIDELINE) open = Math.min(open, -0.5);
  return { P, T, dist, depth: P.y - state.los, margin, lane, open, ready };
}

// Whether the lead point lies past a cut of more than 45 degrees that the
// receiver still has in front of him.
function cutAhead(r, P) {
  const route = r.route;
  if (!route || r.status === "settled") return false;
  const a = route.pts[route.idx];
  const b = route.pts[route.idx + 1];
  if (!a || !b) return false;
  const ux = a.x - r.x;
  const uy = a.y - r.y;
  const vx = b.x - a.x;
  const vy = b.y - a.y;
  const du = Math.hypot(ux, uy);
  const dv = Math.hypot(vx, vy);
  if (du < 0.3 || dv < 0.3 || (ux * vx + uy * vy) / (du * dv) > 0.707) return false;
  return Math.hypot(P.x - r.x, P.y - r.y) > du + 0.5;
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

// Whether the route is far enough along to throw: quick routes once the
// receiver is into them, the rest near the break (how near is his
// anticipation).
function onTime(ai, state, r) {
  const route = r.route;
  if (!route || r.status === "settled") return true;
  // A screen is thrown once the man has turned and has room to catch it.
  if (CONCEPTS[state.concept].family === "screen") {
    // The back's screen goes once he has slipped out past the rush; a bubble
    // or a tight end screen as soon as the man has turned for it.
    if (route.key === "screen") return r.status !== "check" && route.idx >= 1;
    return route.idx >= 1;
  }
  if (state.t < route.delay + (r.releaseDelay || 0) + 0.25) return false;
  // On the boot the flat is thrown once he has turned upfield on the last leg of it, with the quarterback rolled out to him.
  if (state.drop.boot && FROM_THE_SNAP.has(route.key)) {
    const n = route.pts.length;
    const corner = n >= 2 ? route.pts[n - 2] : null;
    const past = corner ? Math.hypot(r.x - corner.x, r.y - corner.y) : 9;
    return route.idx >= n - 1 && past >= 2 && Math.hypot(r.x - state.qb.x, r.y - state.qb.y) >= 4;
  }
  if (route.check || route.pts.length < 2) return true;
  if (FROM_THE_SNAP.has(route.key)) return route.idx >= 1 && state.t >= QUICK_T;
  // A route that doubles back (the back's angle) is thrown on the break back in.
  if (doublesBack(ai, r, route)) return route.idx >= route.pts.length - 2;
  if (route.idx >= 1) return true;
  // A square cut costs the receiver his speed: that one he waits to see.
  if (sharpBreak(ai, r, route)) return false;
  if (route.depth === "short" && route.pts.length < 3) return true;
  const wp = route.pts[0];
  return Math.hypot(wp.x - r.x, wp.y - r.y) < 1.2 + 3.2 * ai.profile.anticipation;
}

// Out one way and back the other, judged the first time he looks.
function doublesBack(ai, r, route) {
  if (!ai.back.has(r.id)) {
    const n = route.pts.length;
    const out = route.pts[0].x - r.x;
    const back = n >= 3 ? route.pts[n - 1].x - route.pts[n - 2].x : 0;
    ai.back.set(r.id, Math.abs(out) > 1.5 && Math.abs(back) > 1.5 && out * back < 0);
  }
  return ai.back.get(r.id);
}

// Judged the first time he looks, while the receiver is still in his stem.
function sharpBreak(ai, r, route) {
  if (!ai.sharp.has(r.id)) {
    const a = route.pts[0];
    const b = route.pts[1];
    const ux = a.x - r.x;
    const uy = a.y - r.y;
    const vx = b.x - a.x;
    const vy = b.y - a.y;
    const n = Math.hypot(ux, uy) * Math.hypot(vx, vy);
    ai.sharp.set(r.id, n > 0.01 && (ux * vx + uy * vy) / n < 0.45);
  }
  return ai.sharp.get(r.id);
}

// One look at a receiver: the real window plus his error. Now and then he
// doesn't see the defender sitting in the lane, which is how picks happen.
function look(ai, state, r, { glance = false } = {}) {
  let type = CONCEPTS[state.concept].family === "screen" ? "touch" : autoThrowType(state, r);
  let w = windowFor(state, r, type);
  // Past the linebackers he can take something off it and layer the ball over them.
  // On the boot he throws downfield with touch, over whoever is trailing the play.
  const boot = !!state.drop.boot;
  if (type === "bullet" && w.depth >= LAYER && (w.open < OPEN_ENOUGH || boot)) {
    const over = windowFor(state, r, "touch");
    if (over.open > w.open || (boot && over.open >= w.open - 0.3)) {
      type = "touch";
      w = over;
    }
  }
  const p = ai.profile;
  if (!ai.bias.has(r.id)) ai.bias.set(r.id, { err: ai.rng.gauss(0, 0.08 + ERR * (1 - p.processing)), blind: ai.rng.chance(BLIND * (1 - p.processing)) });
  const b = ai.bias.get(r.id);
  const pressure = state.pressure.level;
  const jitter = ai.rng.gauss(0, (pressure === "clean" ? 0.04 : 0.12) + (glance ? 0.12 : 0));
  const seen = b.blind ? clamp(w.margin / 2.4, -1, 1.5) : w.open;
  const view = { id: r.id, type, open: w.dist > p.arm ? -1 : seen + b.err + jitter, real: w.open, depth: w.depth, dist: w.dist, t: state.t };
  ai.seen.set(r.id, view);
  return view;
}

// The bar a window has to clear for him to throw it.
function bar(ai, state, view, { last, alert }) {
  // A trick play is called to take the shot: he lets it go unless his man is blanketed.
  if (isTrick(state)) return -0.3;
  // A screen is thrown unless a defender has jumped it: the blockers out in
  // front are there for the men near the catch.
  if (CONCEPTS[state.concept].family === "screen") return SCREEN_BAR;
  let b = OPEN_ENOUGH + (0.5 - ai.profile.aggression) * 0.3;
  // The farther downfield, the more open it has to look.
  b += DEEP_BAR * clamp((view.depth - 10) / (DEEP - 10), 0, 1);
  if (alert) b += 0.08;
  // The checkdown is where the ball goes when nothing else was there.
  if (last && view.depth < 8) b -= 0.22;
  const pressure = state.pressure.level;
  if (pressure === "muddy") b -= 0.1;
  if (pressure === "hurried") b -= 0.28;
  // Third and fourth down: don't take the short one early with time to wait.
  if (state.down >= 3 && !last && pressure === "clean" && view.depth < state.togo - 1.5) b += 0.3;
  return b;
}

// Seconds until the nearest rusher nobody is blocking gets to the
// quarterback. On the boot that is the man who matters: the engine's
// pressure meter also counts a blocked lineman he rolls past.
function freeRusher(state) {
  let best = 9;
  for (const r of state.rushers) {
    if (!r.rush || r.rush.blockerId || r.rush.phase === "engaged" || r.rush.phase === "dropped") continue;
    best = Math.min(best, Math.hypot(r.x - state.qb.x, r.y - state.qb.y) / Math.max(4, r.attrs.speed * 0.9));
  }
  return best;
}

// The back's screen (the slow one, behind a releasing line), as opposed to a
// bubble or a tight end screen, which go out at once.
function backScreen(state) {
  const man = state.reads.length ? state.byId[state.reads[0].id] : null;
  return CONCEPTS[state.concept].family === "screen" && !!man && !!man.route && man.route.key === "screen";
}

function isTrick(state) {
  return !!state.hc && state.hc.play.type === "trick";
}

function throwIt(ai, state, view, why) {
  // On the boot he plants his feet for a throw downfield, unless the end is
  // on him; the flat he throws on the move.
  if (state.drop.boot && !state.scramble && state.pressure.level !== "hurried" && state.platform !== "set") {
    if (!ai.plant) ai.plant = state.t;
    if (state.t - ai.plant < (view.depth > 8 ? 0.45 : 0.25)) {
      command(state, { type: "move", x: -state.bootSide, y: 0 });
      ai.nextThink = state.t + 0.05;
      return false;
    }
  }
  // He is a starter, not a surgeon: every throw is a little off the spot,
  // more the farther it goes (a screen is a toss). The long ball is the
  // hardest one to place.
  const far = view.dist || 0;
  const sd = (CONCEPTS[state.concept].family === "screen" ? 0 : PLACEMENT_SHORT + (PLACEMENT - PLACEMENT_SHORT) * clamp((far - 8) / 8, 0, 1)) + Math.max(0, far - FAR) * (0.24 - 0.13 * ai.profile.deepBall) + Math.max(0, far - 36) ** 2 * 0.012;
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
  const p = ai.profile;
  // On the boot the end he left unblocked is right behind him by design: he
  // only feels him once he's about to be hit, or once he has held it too long.
  const threat = state.drop.boot ? freeRusher(state) : 9;
  const booting = state.drop.boot && threat > BOOT_HURRIED && state.pressure.ttc > 0.15;
  const pressure = booting && state.pressure.level === "hurried" ? "muddy" : state.pressure.level;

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
  // (Not on the boot, where the end is left free by design, or on a screen,
  // which is the answer to the rush already.)
  if (state.hotFree && state.hotId && !state.drop.boot && CONCEPTS[state.concept].family !== "screen") {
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
  // The boot: the engine rolls him out behind the fake. Just before that
  // drop ends he keeps the roll going himself, flat and unhurried, so the
  // routes stay on (the engine's own roll turns into a scramble drill), and
  // he runs for it earlier if the end didn't bite.
  if (state.drop.boot && !state.scramble && !ai.plant && state.t > state.drop.fake + 0.1) {
    const run = threat < BOOT_RUN;
    if (state.qbSet || run || state.t >= state.drop.setTime - 0.2) command(state, { type: "move", x: state.bootSide, y: 0, sprint: run });
  }

  if (state.drop.boot && state.t < state.drop.fake + 0.5 && state.pressure.ttc > 0.25) return;

  // With time, he gets to the top of his drop first; a screen waits for the
  // rush to come upfield.
  // On a trick play he lets it go as soon as he has the ball back.
  const ready = state.qbSet || (isTrick(state) && state.t >= state.drop.fake + 0.3) || (!!state.drop.boot && state.t >= state.drop.fake + 0.5);
  // A rhythm throw can come out on his last step, before his feet are set.
  const first = reads.length ? byId[reads[0].id] : null;
  const lastStep = !ready && state.drop.fake && !state.drop.boot && state.t >= state.beats[0] - 0.3 && first && first.route && FROM_THE_SNAP.has(first.route.key) && !ai.spent.size;
  if (pressure !== "hurried" && lastStep) {
    if (first.status !== "blocking" && onTime(ai, state, first)) {
      const view = look(ai, state, first);
      if (view.open >= bar(ai, state, view, { last: false, alert: state.hcAlert === first.id }) + 0.1) throwIt(ai, state, view, "first");
    }
    return;
  }
  if (pressure !== "hurried" && (!ready || (backScreen(state) && state.t < state.beats[0] + 0.15))) return;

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
    } else if (!last && state.t > Math.max(state.lastBeat + (state.drop.boot ? 0.6 : 0.2), QUICK_T + 0.15) + (ai.back.get(cur.id) ? 0.6 : 0)) ai.spent.add(cur.id);
    else waiting = !last;
  }

  // Out of time or the rush is home: anyone at all, then the ball in the
  // stands or the sack.
  const screen = CONCEPTS[state.concept].family === "screen";
  const out = state.t > (screen ? state.beats[0] : state.lastBeat) + 0.5 && !waiting;
  // A screen invites the rush: with a rusher on him before the screen man is
  // out, he gives ground, and only at the last moment dumps it or eats it.
  if (screen && pressure === "hurried" && cur && cur.status !== "blocking" && !onTime(ai, state, cur)) {
    if (state.pressure.ttc > 0.22) {
      command(state, { type: "move", x: 0, y: -1 });
      ai.nextThink = state.t + 0.05;
      return;
    }
    if (cur.status !== "check" && cur.route && state.t > cur.route.delay + 0.3) {
      const view = look(ai, state, cur);
      if (view.open >= SCREEN_BAR) return void throwIt(ai, state, view, "underPressure");
    }
  }
  if (pressure === "hurried" || out) {
    if (!ai.bail) ai.bail = { away: ai.rng.chance(AWAY + 0.35 * p.poise), force: ai.rng.chance(0.2 + 0.4 * p.aggression) };
    let best = null;
    for (const rd of reads) {
      const r = byId[rd.id];
      if (!r || r.status === "blocking" || !onTime(ai, state, r)) continue;
      const view = look(ai, state, r, { glance: r.id !== eyeId });
      // A late heave downfield has to be wide open; underneath he'll take less.
      const worth = isTrick(state) ? view.open : view.open - LATE_DEEP * clamp((view.depth - 10) / (DEEP - 10), 0, 1);
      if (!best || worth > best.worth) best = { ...view, worth };
    }
    // The longer he holds it, the tighter the window he'll try.
    const held = clamp((state.t - state.lastBeat - 0.5) / 1.2, 0, 1);
    const floor = screen ? SCREEN_BAR : pressure === "hurried" ? (ai.bail.force ? 0.05 : 0.22) : LATE_FLOOR - 0.2 * held * (0.5 + p.aggression);
    if (best && best.worth >= floor) return void throwIt(ai, state, best, pressure === "hurried" ? "underPressure" : "late");
    // A screen that's covered goes in the dirt: he was never going to hold it.
    if (screen && (pressure === "hurried" || state.t > state.beats[0] + 1.2)) return void throwAway(ai, state, "screenCovered");
    // Nothing there: with the rush on him he gets rid of it if he has the
    // poise; with time he gives it a little longer first.
    if (pressure === "hurried" ? ai.bail.away : state.t > state.lastBeat + (isTrick(state) ? 0.8 : GIVE_UP)) return void throwAway(ai, state, pressure === "hurried" ? "pressure" : "nothingThere");
  }
}
