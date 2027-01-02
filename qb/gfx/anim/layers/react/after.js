// After the whistle. The game's own aftermath (createAfter in motion.js)
// still walks everyone about; this decides what their bodies do on the way.
import { clamp, ramp, wrap, damp } from "./kin.js";
import { SETS, choose, castScene, joinScene, restSet, fitsBall } from "./cast.js";
import { armsRoom } from "./foreground.js";
import { actorOf, clearActor, begin, roll, steerTo, toward, hipsOf, draw } from "./actor.js";

// The old reactions, which this replaces.
const OLD = new Set(["celebrate", "clap", "pump", "over", "up", "dejected"]);
// What a play can leave a man doing that means nothing once it is over.
const LEFT = new Set(["ball", "ride", "mesh", "flip", "block", "rush", "contact", "shed", "rise", "shoved", "pocket"]);
const SHIFTS = new Set(["clear", "space"]);
const FALLS = new Set(["tackle", "sack"]);
const OPT = { moving: false, ball: false, not: null, still: false };

export function createAfter() {
  return { sc: null, of: null, T: 0, sx: 0, sy: 0, qx: 0, qy: 0, hasQ: false, ex: 0, ey: 0, hasE: false };
}

export function stepAfter(W, F, dt, cut) {
  const s = F.play, tail = s.incompleteTail;
  const clock = (tail ? (tail.active ? tail.elapsed : tail.duration || tail.elapsed || 0) : 0) + (F.ctx.deadFor || 0);
  if (!W.sc || W.of !== s.offense || (cut && Math.abs(clock - W.T) > 0.05) || clock < W.T - 0.3) {
    W.sc = castScene(F); W.of = s.offense; W.T = clock; W.sx = W.sc.x; W.sy = W.sc.y;
  } else W.T += dt;
  const sc = W.sc, items = F.items;
  W.hasQ = false;
  for (let i = 0; i < items.length; i++) {
    const it = items[i], id = it.p.id;
    if (sc.follow && id === sc.hero) { W.sx = it.x; W.sy = it.y; }
    if (id === sc.qb) { W.qx = it.x; W.qy = it.y; W.hasQ = true; }
    const c = sc.by.get(id);
    if (c) { c.x = it.x; c.y = it.y; }
  }
  const eye = F.eye || F.lens;
  W.hasE = !!eye;
  if (F.eye) { W.ex = F.eye[0]; W.ey = F.eye[1]; } else if (F.lens) { W.ex = F.lens.x; W.ey = F.lens.y; }
}

// How much contact has of him.
function taken(m) {
  if (m.cut) return 0;
  let k = 0;
  if (m.owned > 0) {
    const kind = m.took && m.took.kind;
    if (FALLS.has(kind)) return 1;
    if (!SHIFTS.has(kind)) k = m.mix;
  } else if (m.leaving > 0) k = (m.leaving / (m.leftAt || 0.25)) * (m.leftW || 0);
  return k;
}

const speedOf = (m, F) => m.intent.speed / Math.max(0.5, F.scale || 1);

function enter(W, m, F) {
  const A = actorOf(m);
  if (A.mode === "live" && A.w > 0 && A.move) {
    // He was already standing about: carry that over.
    A.on = A.resting = A.late = A.holds = A.rose = A.turned = A.walked = A.ball = false;
    A.n = A.held = A.free = A.ballW = A.turnV = A.back = 0; A.goal = A.face; A.steer = A.steer && A.still;
  } else clearActor(A);
  A.mode = "after"; A.scene = W.sc;
  const c = (A.part = W.sc.by.get(m.id) || joinScene(W.sc, F, m.it));
  A.seed = c.seed; A.turns = c.turns; A.wait = c.delay;
  A.crowd = roll(A, 20);
  return A;
}

export function intentAfter(W, m, F, dt, cut) {
  const I = m.intent;
  let A = m.react;
  if (!A || A.mode !== "after" || A.scene !== W.sc) A = enter(W, m, F);
  const c = A.part, isQb = c.qb;
  A.game = I.face;
  if (c.fell && !A.rose) {
    // Left alone on the turf and while getting up.
    const up = OLD.has(I.kind) ? !F.down(m.id) && I.key !== "sitUp" : !I.down && !I.why;
    if (!up || I.rising > 0 || (m.owned > 0 && m.took && FALLS.has(m.took.kind)) || W.T < 1.5) return;
    A.rose = true; A.wait = W.T + 0.4;
  }
  // Off the old takes and onto locomotion's legs.
  const old = OLD.has(I.kind);
  if (old && !F.down(m.id) && I.key !== "sitUp") {
    I.down = false; I.kind = I.speed > 0.6 ? (I.ball.on ? "carry" : "run") : "stand";
    toLegs(I);
  } else if (!I.down && I.why === "catch" && I.over === "upper" && W.T > 0.12 && I.hands.world < 0.3) {
    toLegs(I);
  } else if (!I.down && I.why && LEFT.has(I.why) && (W.T > 0.3 || (I.why === "ball" && W.T > 0.1)) && !(isQb && m.qb && m.qb.on)) {
    if (I.kind === "ride" || I.kind === "mesh" || I.kind === "flip" || I.kind === "block" || I.kind === "pocket") I.kind = I.speed > 0.6 ? "run" : "stand";
    toLegs(I); I.partner = null;
  }
  if (I.down || I.rising > 0) return;
  if (A.on && !I.why) {
    // His head is this layer's now.
    I.bow = 0; I.look = 0; I.chest = 0;
    if (I.over === "right") I.over = "";
    if (I.ball.on && I.ball.style !== "eyes") { I.ball.both = 0; I.ball.style = "tuck"; I.hands.meet = 0; }
  }
  // Facing. Locomotion follows so that setting off again is seamless.
  if (A.steer && !I.why && !(m.qb && m.qb.on)) {
    const sp = speedOf(m, F);
    if (A.still && sp < 1.2) { const quick = !A.resting && A.move.look === "point";
      steerTo(A, A.goal, dt, A.resting ? 2.4 : quick ? 6 : 4.6, A.resting ? 10 : quick ? 36 : 24); I.face = A.face; A.back = 0; }
    else {
      // Round to where the game has him heading, then locomotion has it.
      A.back += dt;
      steerTo(A, A.game, dt, 6, 30);
      if ((Math.abs(wrap(A.game - A.face)) < 0.1 && A.back > 0.1) || A.back > 1) { A.steer = false; A.turnV = A.back = 0; } else I.face = A.face;
    }
  }
  if (A.w > 0.3) m.layer = "react";
}
function toLegs(I) {
  I.why = ""; I.over = ""; I.legs = true; I.source = "locomotion";
  const H = I.hands; H.pin = H.world = H.meet = H.press = H.open = H.reach = 0;
}

function pickFor(W, A, set, moving, k) {
  OPT.moving = moving; OPT.ball = A.ball; OPT.not = A.move; OPT.still = A.part.qb || A.late;
  return choose(set, roll(A, 300 + A.n * 3 + k), A.part, W.sc.all, OPT);
}

// The hand on the side he points to.
function leadFor(W, A, mv, m) {
  if (mv.look !== "point") return 0;
  const aim = aimOf(W, A, m);
  if (A.part.face === "aim") {
    // Facing well away from it, he turns the short way round.
    const off = wrap(aim - A.face);
    if (Math.abs(off) > 1.2 || A.sp > 2.5) return off >= 0 ? 1 : -1;
    // Turned a little off the line, the arm reaches out across the view.
    return sideOf(W, A, m, aim);
  }
  return wrap(aim - A.face) >= 0 ? 1 : -1;
}
function sideOf(W, A, m, aim) {
  if (W.hasE) {
    const view = Math.atan2(m.frame.y - W.ey, m.frame.x - W.ex), off = wrap(aim - view);
    if (Math.abs(off) > 0.08 && Math.abs(off) < 3) return off > 0 ? 1 : -1;
  }
  return A.crowd < 0.5 ? 1 : -1;
}
function aimOf(W, A, m) {
  const c = A.part;
  if (c.face === "aim" || c.face === "crowd" || c.id === W.sc.hero) return c.aim;
  return Math.atan2(W.sy - m.frame.y, W.sx - m.frame.x);
}

function start(W, A, mv, m, blend, t = 0) {
  begin(A, mv, leadFor(W, A, mv, m), blend, t);
  A.part.move = mv;
}

function settle(W, A, m, blend = 0.5, t = 0) {
  A.resting = true; A.walked = !A.still;
  const c = A.part;
  let mv = pickFor(W, A, restSet(c, !A.still), !A.still, 1);
  // Nobody bends over his knees just before walking off.
  if (mv.look === "low" && A.still && !longStand(W, c) && W.T < 2.5) mv = pickFor(W, A, c.mood === "sore" || c.mood === "glum" ? SETS.glumMore : SETS.easeUp, false, 2);
  start(W, A, mv, m, blend, t);
  if (A.still) A.dur = Math.max(A.dur, 2.5) + 2.5 * roll(A, 400 + A.n);
}
const longStand = (W, c) => (W.sc.o.kind === "score" || W.sc.o.kind === "takeaway") && W.sc.o.won === c.side;

function open(W, A, m, late) {
  const c = A.part, sp = A.sp;
  A.on = true;
  if (!c.move || c.mood === "calm" || late > 3.5) {
    A.turns = 0;
    // Pulling up: straight into how he will stand.
    if (!A.still && sp < 3.5 && W.T < 1.2) { A.still = true; A.stillFor = 0; }
    settle(W, A, m, 0.45, Math.max(0, late - 3));
    return;
  }
  let mv = c.move;
  const fast = sp > 2.6;
  if ((A.ball && !fitsBall(mv)) || (fast && (mv.run < 0.5 || (mv.easy && c.mood !== "mild")))) mv = pickFor(W, A, fast ? runSet(c) : c.set || restSet(c, false), fast, 0);
  if (A.late && (mv.look === "low" || mv.name === "hop")) mv = pickFor(W, A, c.set || SETS.glad, false, 0);
  start(W, A, mv, m, 0.3, Math.min(late, 1));
  if (c.mood === "mild") A.dur *= 0.8;
  if (c.mood === "glum") A.dur = Math.max(A.dur, 1.8);
}

function runSet(c) {
  if (c.mood === "sore") return SETS.soreRun;
  if (c.mood === "glum") return SETS.glumRun;
  if (c.mood === "mild") return SETS.mild;
  if (c.role === "signal") return SETS.signal;
  if (c.set === SETS.stuff || c.set === SETS.deny) return SETS.stuffRun;
  return SETS.joyRun;
}

function next(W, A, m) {
  const c = A.part;
  if (A.resting) { settle(W, A, m, 0.7); return; }
  if (A.turns > 0 && c.more) {
    A.turns--;
    start(W, A, pickFor(W, A, c.more, !A.still && A.sp > 1.5, 1), m, 0.35);
    return;
  }
  if (c.mood === "joy" && !A.ball) { A.resting = true; A.walked = !A.still; start(W, A, pickFor(W, A, A.still ? SETS.joyEnd : SETS.walkGlad, !A.still, 1), m, 0.5); A.dur += 3; return; }
  settle(W, A, m, 0.55);
}

// Where he turns and looks.
function direct(W, A, m, F) {
  const c = A.part, f = m.frame, dx = W.sx - f.x, dy = W.sy - f.y, far = Math.hypot(dx, dy), to = Math.atan2(dy, dx);
  const jit = (A.crowd - 0.5) * 0.7, mv = A.move;
  let goal = A.goal, how = c.face;
  if (A.resting && (how === "aim" || how === "qb" || how === "crowd")) how = "keep";
  const aim = aimOf(W, A, m);
  A.aim = aim; A.aimUp = c.aimUp;
  if (mv.look === "point") {
    if (A.part.face === "aim") {
      // Seen along the arm it vanishes: open it out and up.
      let along = 0;
      if (W.hasE) along = 1 - ramp(0.25, 0.9, Math.abs(wrap(aim - Math.atan2(f.y - W.ey, f.x - W.ex))));
      A.aim = aim + A.flip * (0.08 + 0.5 * along);
      A.aimUp = c.aimUp + 0.4 * along;
      goal = A.aim - A.flip * (mv.name === "firstDown2" ? 0.15 : 0.45);
    } else goal = aim - A.flip * 0.35;
  } else if (how === "spot") {
    if (far > 1.2) {
      if (!A.resting) goal = to + jit * 0.6;
      else if (!A.turned) {
        // At ease he only half turns, once.
        const off = wrap(to + jit - A.face);
        goal = A.face + (Math.abs(off) > 0.6 ? clamp(off * 0.7, -1.6, 1.6) : 0); A.turned = true;
      }
    }
  } else if (how === "away") { if (!A.turned && far > 0.5) { goal = to + Math.PI + jit * 1.6; A.turned = true; } }
  else if (how === "crowd") {
    // To those watching.
    const base = W.hasE ? Math.atan2(W.ey - f.y, W.ex - f.x) : c.side === "O" ? -Math.PI / 2 : Math.PI / 2;
    goal = base + jit * 1.2;
  } else if (how === "qb" && W.hasQ) goal = Math.atan2(W.qy - f.y, W.qx - f.x);
  else if (how === "keep" && !A.turned) { goal = A.face + jit * 0.8; A.turned = true; }
  A.goal = goal;

  let look = c.look;
  if (A.resting && (look === "aim" || look === "qb")) look = "spot";
  A.lookW = 0; A.down = 0;
  if (look === "spot" && far > 1.2) { A.look = to; A.lookW = A.resting ? 0.7 : 1; A.down = far < 5 ? 0.3 * (1 - far / 5) + 0.05 : 0; }
  else if (look === "qb" && W.hasQ) { A.look = Math.atan2(W.qy - f.y, W.qx - f.x); A.lookW = 1; }
  else if (look === "aim") { A.look = A.aim; A.lookW = 1; }
  if (!A.still && A.resting) A.lookW *= 0.6;
}

export function poseAfter(W, m, F, dt, pose) {
  const A = m.react;
  if (!A || A.mode !== "after") return;
  const I = m.intent, c = A.part;
  if (c.fell && !A.rose) return;
  const Q = m.qb && m.qb.on ? m.qb : null;
  const out = I.down || I.rising > 0 || I.why === "fall";
  const sp = (A.sp = speedOf(m, F));
  A.pace = A.on ? A.pace + (sp - A.pace) * damp(0.15, dt) : sp;
  const k = taken(m);
  A.snap = false;

  // Standing or going.
  // Coasting to a stop after the whistle counts as standing.
  const coasting = W.T < 1.2 && sp < A.was + 0.02 && sp < 3.5;
  A.was = sp;
  if (A.still) { if (sp > 1.0 && !(coasting && A.on)) { A.still = false; A.goFor = 0; } else A.stillFor += dt; }
  else if (sp < 0.7) { A.still = true; A.stillFor = 0; A.turned = false; A.goal = A.face = hipsOf(m); A.turnV = 0; }
  else A.goFor += dt;

  if (!A.on) {
    if (out) { fade(A, m, pose, dt, true); return; }
    // With nothing to say, the passer keeps his own stance.
    if (Q && c.mood === "calm") return;
    const busy = k > 0.75 || (I.why && !(Q && Q.w > 0.5)) || (m.reach && m.reach.w > 0.35) || (Q && Q.th && !Q.th.done) || (!m.qb && m.pass && m.pass.on && m.pass.w > 0.2);
    if (busy) { A.held = Math.max(W.T, 1e-3); fade(A, m, pose, dt, !!I.why && I.why !== "catch"); return; }
    // Just let go: a beat to find his feet.
    if (W.T < A.wait || (A.held > 0 && !Q && W.T - A.held < 0.02 + 0.1 * roll(A, 21))) { fade(A, m, pose, dt, false); return; }
    A.ball = I.ball.on > 0;
    A.late = !!Q;
    A.B.keepFeet = A.late;
    if (A.w <= 0.001 || !A.move) { A.face = A.goal = hipsOf(m); A.still = sp < 0.8; A.stillFor = A.goFor = 0; }
    else A.goal = A.face;
    A.turned = false;
    const late = m.cut ? Math.max(0, W.T - A.wait) : 0;
    open(W, A, m, late);
    if (m.cut && late > 0.15) { A.snap = true; A.w = Math.min(1, late / 0.3); A.stand = A.still ? 1 : 0; }
    direct(W, A, m, F);
    if (A.snap) A.face = A.goal;
    A.steer = !A.late && A.still;
  } else {
    A.t += dt;
    if (!A.still && A.move.run < 0.5 && A.goFor > 0.12) {
      if (A.resting || A.t > A.dur * 0.5) { if (!A.resting && A.turns > 0) next(W, A, m); else settle(W, A, m, 0.35); }
      else start(W, A, pickFor(W, A, runSet(c), true, 2), m, 0.35);
    } else if (!A.still && A.resting && !A.walked && A.goFor > 0.3) settle(W, A, m, 0.4);
    else if (A.still && A.resting && A.walked && A.stillFor > 0.15) {
      // Arrived beside the man he ran to.
      if (c.mood === "joy" && W.T < 9 && !A.ball) { A.resting = false; A.turns = Math.max(A.turns, 1); start(W, A, pickFor(W, A, SETS.arrive, false, 1), m, 0.3); }
      else settle(W, A, m, 0.5);
    } else if (A.t > A.dur && !(A.resting && !A.still)) next(W, A, m);
    else if (A.move.look === "point" && !A.still && A.goFor > 0.3 && W.T > 1 && Math.abs(wrap(aimOf(W, A, m) - A.face)) > 1.8) {
      // Walking away from what he pointed at.
      A.turns = 0; settle(W, A, m, 0.4);
    }
    if (A.still && !A.steer && !A.late && !I.why && !Q) { A.steer = true; A.face = A.goal = hipsOf(m); A.turnV = 0; A.turned = false; }
    if (!A.steer) A.face = hipsOf(m);
    direct(W, A, m, F);
  }

  // Standing-only moves wait for his feet.
  const ready = A.move.run >= 0.5 || A.still || A.w > 0.5;
  const gone = out || (I.why && !Q && I.why !== "catch") || (k > 0.6 && m.took && FALLS.has(m.took.kind));
  A.w = toward(A.w, gone ? 0 : ready ? 1 : 0, c.mood === "calm" ? 0.4 : A.move.look === "head" || sp > 4 ? 0.32 : 0.26, gone ? 0.2 : 0.4, dt);
  A.stand = toward(A.stand, A.still && sp < 1.3 ? 1 : 0, 0.3, 0.3, dt);
  A.B.amp = 1 - 0.5 * ramp(3, 7, A.pace);
  // Hands on the hips or clapping belong to a walk, and arms stay in near
  // the quarterback's eye.
  let arms = A.move.easy ? 1 - ramp(2.2, 3.8, A.pace) : 1;
  if (F.eye) arms *= ramp(1.3, 2.4, Math.hypot(F.eye[0] - m.frame.x, F.eye[1] - m.frame.y) / (F.scale || 1));
  if (c.side === "O" && !c.eyes && W.sc.o.kind !== "score") arms *= armsRoom(F, A.move, m.frame.x, m.frame.y);
  A.arms = A.snap ? arms : toward(A.arms, arms, 0.4, 0.25, dt);
  // Once the throw's own feet are gone and he has walked off, his stance
  // is this layer's.
  if (A.late && !Q && !A.still && A.stand <= 0.001) { A.late = false; A.B.keepFeet = false; }
  draw(A, m, pose, dt);
  if (A.w > 0.3) m.layer = "react";
}
function fade(A, m, pose, dt, out) {
  if (A.w <= 0.001) return;
  // Carried over from watching the play.
  A.t += dt;
  if (out) A.w = toward(A.w, 0, 0.3, 0.25, dt);
  if (!A.steer) A.face = hipsOf(m);
  A.stand = toward(A.stand, A.still ? 1 : 0, 0.35, 0.25, dt);
  draw(A, m, pose, dt);
}
