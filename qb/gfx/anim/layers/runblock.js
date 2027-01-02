// Run blockers outside the engaged pair: the zone step, the pull, the
// climb to the second level, the second man of a double team and the
// receiver stalking his corner. Engaged pairs are pairs/runblock/.
// See index.js for the hooks a layer may have.
//
// Free blockers come off the old figure onto locomotion, face where their
// work takes them, and carry themselves over that stride. The layer goes
// by the name "trench", whose men these are on a run.
import { clamp, lerp, smooth, wrap, damp, spring } from "../locomotion/math.js";
import { newPose, copy, blend, fkOf, rebase } from "../skeleton.js";
import { createSteerInput } from "../locomotion/steer.js";
import { keepStyle } from "./loco.js";
import { jit } from "./stance/roles.js";
import { bodyOf } from "./stance/body.js";
import { OPEN } from "./stance/getoff.js";
import { leanRoom } from "./trench.js";
import { createShape, shape, chestYaw, leanOf, strideOf, open } from "./runblock/shape.js";
import { createScene, createRead, readScene, readBlocker, blocker, NONE, ZONE, DOWN, PULL, CLIMB, DOUBLE, STALK, CONVOY, EASE } from "./runblock/scene.js";
import { createMate, mateTurn, mateOpen, mateSpot, mateShape, mateHand, mateHold, mateKeep, mateMoved } from "./runblock/tandem.js";
import { CARRY } from "./runblock/carry.js";
import { roomFrom } from "./runblock/cover.js";
import { createSteps, startSteps, stepSteps } from "./runblock/steps.js";
import { BEAT } from "../pairs/runblock/kinds.js";

const NAME = "trench", UP = Math.PI / 2;
const HEAVY = { OL: 1, TE: 0.9, FB: 0.9, RB: 0.6, WR: 0.4 };
const SLOT = { LT: 0, LG: 1, C: 2, RG: 3, RT: 4, Y: 10, F: 11, RB: 12, X: 3, Z: 6, H: 9 };
// What the old figure holds a blocker for that locomotion can do instead.
const TAKE = { block: 1, contact: 1, shed: 1, rise: 1, three: 1, two: 1, wr: 1, rb: 1 };
const HEADS = 0.5, BACK = 0.28, CLOSE = 1.05, GIVE = 0.14;
const ease = (t) => t * t * (3 - 2 * t);
const toward = (v, goal, up, down) => clamp(goal, v - down, v + up);
const hyp = (x, y) => Math.sqrt(x * x + y * y);
const S = () => ({ x: 0, v: 0 });
const AT = new Float64Array(6), ROOM = [0, 0];
const go = (sp, goal, half, dt, fresh) => { if (fresh) { sp.x = goal; sp.v = 0; return goal; } return spring(sp, goal, half, dt); };
const SPOT = [0, 0], SHAPE = { lean: 0, low: 0, aim: 0, bank: 0, fwd: 0, side: 0 };
const mixA = (a, b, k) => a + wrap(b - a) * k;
// Heading turned `by` radians from straight downfield toward world x `side`.
const off = (side, by) => UP - side * by;

const SPRINGS = ["lean", "sink", "guard", "hit", "bank", "aim", "look", "add", "beat", "room", "under", "sit", "gx", "gy", "chop", "spread", "pump", "nod", "shrug", "throw", "fit", "gone", "mirror", "ox", "oy", "hx", "hy", "hz", "lat", "swing", "drive", "open", "step", "low", "cap", "now", "chip", "brush", "set2", "side"];
const HAND = ["k", "x", "y", "z", "on", "out", "back", "grip", "most", "curl"];

export default function create() {
  const men = new WeakMap(), W = createScene();
  let live = false, t = 0, any = false, idle = 0, epoch = 0;

  function of(m) {
    let o = men.get(m);
    if (o) return o;
    const p = m.it.p, seed = (m.seed * 131 + (p.num | 0) * 7919) | 0 || 1, B = bodyOf(m.sk);
    const T = createSteerInput();
    T.cover = false; T.give = 1; T.close = true; T.style = seed;
    const heavy = HEAVY[p.pos] ?? 0.6;
    T.heavy = Math.max(0.6, heavy); T.slot = SLOT[p.label] ?? (m.seed % 13);
    o = {
      T, C: createShape(), R: createRead(), M: createMate(), B, u: B.u, heavy, mode: NONE, was: null, age: 0,
      on: false, w: 0, arms: 1, fresh: true, set: false, steer: false, face: 0, faceV: 0, goal: 0, back: 0, stance: false, took: false, keeps: false,
      j0: jit(seed, 11), j1: jit(seed, 12), j2: jit(seed, 13), j3: jit(seed, 14),
      fx: 0, fy: 0, fz: 1.3, has: false, inner: 1, ax: 0, ay: 0, track: UP, epoch, grip: null, placed: false, next: NONE, nextFor: 0, opened: false, steps: createSteps(), az: 0, vx: 0, vy: 0, left: null, guessed: false, late: false, from: null, fromAt: { x: 0, y: 0, face: 0, k: 1 }, holds: 0, heldAt: 1,
      hands: [0, 1].map(() => { const h = {}; for (const k of HAND) h[k] = S(); return h; }),
    };
    for (const k of SPRINGS) o[k] = S();
    m.runblock = o;
    men.set(m, o);
    return o;
  }

  function frame(F, dt, cut) {
    live = readScene(W, F);
    if (live) { t = W.t + (F.ctx.lead > 0 ? F.ctx.lead : 0); any = true; idle = 0; }
    else if (cut || (any && (idle += dt) > 2)) { any = false; epoch++; }
  }

  // How free he is of whoever else has a claim on him.
  function share(m, F) {
    const I = m.intent, s = F.play, p = m.it.p;
    if (I.ball.on || (F.holder && F.holder.id === p.id)) return 0;
    const ti = s.throwInfo;
    if (s.phase === "air" && ti && ti.targetId === p.id && !ti.throwaway) return 0;
    let w = 1;
    const C = m.catcher, A = m.react;
    if (C && C.mode) w *= C.mode === "held" ? 0 : C.mode === "go" && !C.lane && C.left >= 0 ? smooth(0.5, 0.9, C.left) : 1 - smooth(0, 0.4, Math.max(C.body || 0, C.hands || 0) * (C.live ?? 1));
    if (A && A.mode && A.w > 0) w *= 1 - smooth(0, 0.8, A.w);
    return w;
  }

  // Where a man is drawn: contact may have moved him off his spot.
  function seen(F, it, cut, o) {
    o.fx = it.x; o.fy = it.y; o.fz = -1;
    const q = cut ? null : F.last(it.p.id);
    const b = q && q.owned > 0.3 && !q.over && q.took && q.took.body;
    if (b && b.chest && hyp(b.chest[0] - it.x, b.chest[1] - it.y) < 1.5 * q.frame.k) { o.fx = b.chest[0]; o.fy = b.chest[1]; o.fz = b.chest[2]; return true; }
    // A free man he reaches for: where his shoulders were drawn.
    if (o.R.chip > 0 && q && q.fk && q.frame) {
      const g = q.fk.gp, f = q.frame, c = Math.cos(f.face) * f.k, n = Math.sin(f.face) * f.k, mx = (g[24] + g[54]) / 2, mz = (g[26] + g[56]) / 2;
      const x = f.x + mz * c - mx * n, y = f.y + mz * n + mx * c;
      if (hyp(x - it.x, y - it.y) < 1.2 * f.k) { o.fx = x; o.fy = y; o.fz = ((g[25] + g[55]) / 2 - 0.12) * f.k; }
    }
    return false;
  }

  function intent(m, F, dt, cut) {
    if (!any) return;
    const p = m.it.p;
    if (p.side !== "O") return;
    const I = m.intent;
    let o = men.get(m);
    if (o && o.epoch !== epoch) {
      o.epoch = epoch; o.on = false; o.opened = false; o.holds = 0;
      o.w = 0; o.fresh = true; o.set = false; o.steer = false; o.keeps = false; o.mode = NONE; o.was = null; o.ox.x = o.oy.x = o.ox.v = o.oy.v = 0;
    }
    // One man moved in mid-play is still seen moving.
    else if (cut && !F.cut && !m.fresh && t > 0.3 && !(o && o.on)) cut = false;
    if (o && cut) o.opened = false;
    let mine = live && !!m.anim && !I.eyes && p !== F.play.qb && !I.down && !(I.rising > 0) && !m.it.v && (!I.why || TAKE[I.why] === 1 || (I.why === I.key && I.key.startsWith("held"))) && !I.ball.on;
    // Once his, he stays his until the whistle, unless something else
    // claims him.
    if (mine && !blocker(W, p)) mine = !!o && o.on && !cut && W.runs && p.id !== W.s.carrier && p.id !== W.back && !p.screenBlock;
    // Over the instant of the exchange he carries on as he was.
    if (mine && W.between) {
      if (!(o && o.on) || cut) mine = false;
      else { I.vx = o.vx; I.vy = o.vy; I.speed = hyp(I.vx, I.vy); }
    }
    if (mine && m.layer && m.layer !== "stance" && m.layer !== "loco" && m.layer !== NAME) mine = false;
    if (!mine) {
      if (!o) return;
      // Let go in mid-play, he eases back into the trench layer's hands.
      if (o.on && live && !cut && m.trench && !(m.trench.w > 0)) { m.trench.fresh = false; m.trench.set = false; }
      o.on = false; o.stance = false; o.took = false;
      if (cut || I.eyes || I.down) { o.w = 0; o.fresh = true; o.set = false; o.steer = false; o.mode = NONE; o.was = null; o.ox.x = o.oy.x = o.ox.v = o.oy.v = 0; return; }
      // Handed back, the heading comes round to the game's.
      if (o.steer) {
        o.back += dt;
        turnTo(o, I.face, dt, 6);
        if (Math.abs(wrap(I.face - o.face)) < 0.06 || o.back > 0.8 || !I.legs || (m.react && m.react.mode && m.react.steer)) o.steer = false;
        else I.face = o.face;
      }
      if (o.ox.x || o.oy.x) {
        spring(o.ox, 0, 0.15, dt); spring(o.oy, 0, 0.15, dt);
        if (Math.abs(o.ox.x) + Math.abs(o.oy.x) < 2e-3) o.ox.x = o.oy.x = o.ox.v = o.oy.v = 0;
        I.x += o.ox.x; I.y += o.oy.x;
      }
      return;
    }
    o ||= of(m);
    const anew = cut || !o.on;
    if (cut) { o.fresh = true; o.set = false; o.steer = false; o.late = false; o.mode = NONE; o.was = null; o.ox.x = o.oy.x = o.ox.v = o.oy.v = 0; }
    else if (anew) {
      o.mode = NONE; o.was = null;
      // However early the handoff comes, a play that only now turns into
      // a run finds him under way.
      const mid = t > 0.3 || (W.runs && W.given && (!W.called || W.late > 0));
      o.late = mid && m.legs < 0.5;
      o.holds = o.late ? 1 : 0;
      // Taken over in mid-stride, he eases across and keeps his way of running.
      if (m.anim.started && m.legs > 0.5 && mid) { o.fresh = false; o.keeps = p.pos !== "OL" && !(m.trench && m.trench.w > 0.5); }
      else if (o.fresh && mid && o.w <= 0) { o.fresh = false; o.keeps = false; }
      if (o.keeps) keepStyle(o.T, p);
      else { o.T.heavy = Math.max(0.6, o.heavy); o.T.slot = SLOT[p.label] ?? (m.seed % 13); }
    }
    o.on = true; o.back = 0;
    const R = readBlocker(W, o.R, m.it, I.vx, I.vy, o.was, o.mode);
    // A guess must hold a moment before he changes his mind.
    if (anew || R.mode === o.mode || o.mode === NONE || (R.kind && R.kind !== "run") || o.mode === DOUBLE || R.mode === DOUBLE) o.nextFor = 0;
    else {
      if (R.mode !== o.next) { o.next = R.mode; o.nextFor = 0; }
      if ((o.nextFor += dt) < 0.15) R.mode = o.mode; else o.nextFor = 0;
    }
    if (R.mode !== o.mode) o.left = !anew && o.mode === DOUBLE && R.mode === CLIMB ? o.was : null;
    if (R.sure || (R.kind && R.kind !== "run")) o.guessed = false;
    if (R.mode === DOUBLE) o.guessed = !R.sure && !(R.kind && R.kind !== "run");
    if (R.mode !== o.mode) { o.age = cut ? Math.min(R.since, 2) : 0; o.mode = R.mode; } else o.age += dt;
    o.was = R.foe ? R.foe.p.id : null;
    o.has = R.foe ? seen(F, R.foe, cut, o) : false;

    // Off the old figure.
    o.stance = m.layer === "stance";
    o.took = !!I.why;
    if (I.why) {
      I.why = ""; I.over = ""; I.legs = true; I.source = "locomotion";
      if (o.stance && !cut) I.fade = 0.01;
    }
    if (I.kind === "block" || I.stance) I.kind = I.speed > 0.6 ? "run" : "stand";
    I.partner = null;
    const H = I.hands;
    if (H.world <= 0) { H.pin = H.press = H.meet = H.reach = 0; if (I.over === "right") I.over = ""; }
    I.look = I.chest = I.bow = 0;
    m.layer = NAME;

    const k = m.frame.k || F.scale || 1;
    o.vx = I.vx; o.vy = I.vy;
    fitTo(o, m, F, dt, cut, k);
    I.x += o.ox.x; I.y += o.oy.x;
    // Settling back into a fit is no reason to backpedal.
    const hd = o.M.hold, vy1 = o.oy.v + hd.cy;
    I.vx += (o.ox.v + hd.cx) * 0.6; I.vy += vy1 > 0 ? vy1 * 0.6 : 0; I.speed = hyp(I.vx, I.vy);

    o.goal = heading(o, m, F, k, cut);
    if (!o.steer) {
      o.steer = true; o.faceV = 0;
      o.face = cut ? o.goal : m.anim.started && m.legs > 0.5 ? m.anim.heading : I.face;
    }
    // Off the snap the hips open in the first step.
    // Taken off the old figure in mid-play, he turns once he is off it.
    if (o.late && m.legs >= 1) o.late = false;
    if (!cut && !o.late) turnTo(o, o.goal, dt, o.mode === PULL || (t < 0.5 && o.mode !== STALK) ? 10 : 7.5, t < 0.5 ? 1.8 : 1.3, settling(o.mode) > 0);
    I.face = o.face;
    // The game's name for how he moves may no longer fit how he is shown.
    if (I.kind === "backpedal" && o.mode !== STALK && (o.mode === DOUBLE || I.speed < 0.6 || Math.abs(wrap(Math.atan2(I.vy, I.vx) - o.goal)) < 2)) I.kind = I.speed > 0.6 ? "run" : "stand";
  }

  // `front`: by way of downfield when that is not much further.
  function turnTo(o, goal, dt, most, quick = 1, front = false) {
    if (!(dt > 0)) return;
    let err = wrap(goal - o.face);
    if (front) { const by = wrap(goal - UP) - wrap(o.face - UP); if (Math.abs(by) < 4.2) err = by; }
    const want = clamp(err * 9 * quick, -most, most);
    o.faceV += clamp(want - o.faceV, -60 * quick * dt, 60 * quick * dt);
    o.face = wrap(o.face + o.faceV * dt);
  }

  // The second man of a double team closes up beside the first, hip to
  // hip, each on his half of the defender and both driving one way.
  function fitTo(o, m, F, dt, cut, k) {
    const R = o.R, I = m.intent;
    let gx = 0, gy = 0;
    o.M.on = false;
    if (R.mode === DOUBLE && R.foe && R.mate) {
      let ax = R.mate.x, ay = R.mate.y;
      // A guessed double keeps near his own spot.
      const q = cut || o.guessed ? null : F.last(R.mate.p.id), b = q && q.owned > 0.3 && !q.over && q.took && q.took.body;
      const drawn = !!(b && b.pelvis && hyp(b.pelvis[0] - ax, b.pelvis[1] - ay) < 1.5 * k);
      const mv = mateMoved(o.M, drawn && o.has ? F.last(R.foe.p.id) : null, W.s, dt, !cut);
      if (o.has && drawn) { o.fx += mv.sx; o.fy += mv.sy; }
      if (drawn) { ax = b.pelvis[0] + mv.sx; ay = b.pelvis[1] + mv.sy; }
      o.ax = ax; o.ay = ay; o.az = drawn ? b.pelvis[2] : 0;
      // The way both drive: from between them, kept near straight ahead.
      const mid = Math.atan2(R.foe.y - (R.mate.y + I.y) / 2, R.foe.x - (R.mate.x + I.x) / 2);
      o.track = UP + clamp(wrap(mid - UP), -1.2, 1.2) * 0.2;
      const ux = Math.cos(o.track), uy = Math.sin(o.track);
      // Across that, on his own side of it.
      const lx = -uy, ly = ux;
      let off1 = (I.x - R.mate.x) * lx + (I.y - R.mate.y) * ly;
      if (Math.abs(off1) < 0.15 * k) { const p = m.it.p, a = R.mate.p; off1 = p.home && a.home ? (p.home.x - a.home.x) * lx : off1; }
      const sd = off1 >= 0 ? 1 : -1;
      o.inner = -sd; // the side of him his partner is on, +1 left
      const wide = 0.66 * k * o.u;
      o.M.on = drawn && o.has;
      // His hips level with his partner's, or as far behind the defender.
      const fx = o.guessed ? R.foe.x : o.fx, fy = o.guessed ? R.foe.y : o.fy;
      const along = drawn ? (ax - fx) * ux + (ay - fy) * uy : -0.95 * k;
      // Arriving ahead of him, he gives back only part of that ground.
      const own = (I.x - fx) * ux + (I.y - fy) * uy - 0.08 * k;
      const deep = clamp(Math.max(along, Math.min(own, along + 0.12 * k)), -1.3 * k, -0.8 * k);
      // Beside his partner, and no further off the defender than his half.
      const by = (ax - fx) * lx + (ay - fy) * ly;
      // Hip to hip with his partner, as near his own half as that allows.
      const side = sd * clamp(Math.max(sd * by + wide, Math.min(0.3 * k, sd * by + wide * 1.15)), 0.15 * k, Math.max(0.55 * k, sd * by + wide));
      let tx = fx + ux * deep + lx * side, ty = fy + uy * deep + ly * side;
      if (o.M.on) {
        // Turned with the group for the quarterback, round the defender's
        // side and clear of his partner's shoulder.
        o.track += mateOpen(W.s && W.s.qb, R.foe.x, R.foe.y, sd);
        const vx = Math.cos(o.track), vy = Math.sin(o.track);
        mateSpot(mateTurn(o.M, R.foe.p.id, t, W.s), -(ax - fx) * vy + (ay - fy) * vx, (ax - fx) * vx + (ay - fy) * vy, sd, k, SPOT);
        mateHold(o.M, SPOT, sd, k);
        tx = fx + vx * SPOT[0] - vy * SPOT[1]; ty = fy + vy * SPOT[0] + vx * SPOT[1];
      }
      // The hips ride a little behind his spot.
      gx = tx + ux * 0.08 * k - I.x; gy = ty + uy * 0.08 * k - I.y;
      const g = hyp(gx, gy), most = o.guessed ? 0.3 : (o.M.on ? 1.2 : 0.9) * k;
      if (g > most) { gx *= most / g; gy *= most / g; }
      gx *= R.firm; gy *= R.firm;
      if (F.eye) { const c = smooth(1.5, 3, hyp(F.eye[0] - I.x, F.eye[1] - I.y) / k); gx *= c; gy *= c; }
    } else if (R.chip > 0 && R.foe) {
      // Half a step in toward the man he puts a hand on.
      const dx = o.fx - I.x, dy = o.fy - I.y, d = hyp(dx, dy) || 1, go1 = clamp(d - 1.0 * k, -0.15 * k, 0.3 * k) * R.chip * (1 - 0.6 * R.brush);
      gx = (dx / d) * go1; gy = (dy / d) * go1;
      if (F.eye) { const c = smooth(1.5, 3, hyp(F.eye[0] - I.x, F.eye[1] - I.y) / k); gx *= c; gy *= c; }
    } else if (R.loose) {
      roomFrom(W, m.it, I.x, I.y, k, ROOM);
      gx = ROOM[0]; gy = ROOM[1];
      if (F.eye) { const c = smooth(1.5, 3, hyp(F.eye[0] - I.x, F.eye[1] - I.y) / k); gx *= c; gy *= c; }
    }
    if (cut) { o.ox.x = gx; o.oy.x = gy; o.ox.v = o.oy.v = 0; o.M.hold.on = false; o.M.hold.cx = o.M.hold.cy = 0; return; }
    const keep = mateKeep(o.M, o.ox, o.oy, gx, gy, dt, k, o.M.on && o.age > 0.3);
    const half = R.mode === DOUBLE ? (o.guessed ? 0.1 : o.M.on ? 0.09 - 0.03 * keep : 0.12) : o.guessed ? 0.12 : 0.2;
    spring(o.ox, gx, half, dt); spring(o.oy, gy, half, dt);
    const sv = hyp(o.ox.v, o.oy.v), cap = (o.M.on ? 2.4 + 1.2 * keep : 1.8) * k;
    if (sv > cap) { o.ox.v *= cap / sv; o.oy.v *= cap / sv; }
  }

  function heading(o, m, F, k, cut) {
    const R = o.R, I = m.intent, C = CARRY[R.mode], call = W.call;
    // Which way he faces goes by his pace over the field, whatever his size.
    const vx = o.vx, vy = o.vy, v = hyp(vx, vy);
    const run = v > 0.2 ? Math.atan2(vy, vx) : I.face;
    const d = R.foe ? hyp(o.fx - I.x, o.fy - I.y) / k : 9;
    const to = R.foe && d > 0.25 ? Math.atan2(o.fy - I.y, o.fx - I.x) : NaN, has = to === to;
    const near = has ? 1 - smooth(C.near, C.far + 1, Math.min(d, R.soon / k)) : 0;
    const loose = !R.sure && !(R.kind && R.kind !== "run");
    let face = loose && R.mode !== PULL && R.mode !== CONVOY ? square(o, m, vx, v, run, d, to, near) : facing(o, m, k, vx, v, run, d, to, near);
    const out = loose ? 0 : settling(R.mode);
    if (out > 0) face = outOfSet(o, m, k, vx, v, run, d, to, near, face, out);
    if (R.loose && R.mode === CONVOY) face = escort(o, m, vx, v, run, d, to);
    if (R.chip > 0 && has) {
      // Square up to him as far as his legs allow.
      const e = wrap(to - face), most = lerp(2.4, 1.1, smooth(2, 5, v / k)) * (1 - 0.4 * R.brush);
      face += clamp(e, -most, most) * R.chip * (1 - smooth(2.5, 3.1, Math.abs(e)));
    }
    // Contact has him: keep to the way it holds him, and come round as
    // it lets him go.
    const held = !cut && m.owned > 0.5 && m.mix > 0.3 && !m.over && m.took && m.took.kind === "block" && m.took.body;
    if (held) {
      const q = W.byId.get(m.took.partner), b = q && F.last(q.p.id), qb = b && b.owned > 0 && b.took && b.took.body;
      const qx = qb ? qb.chest[0] : q ? q.x : 0, qy = qb ? qb.chest[1] : q ? q.y : 0;
      if (q && hyp(qx - held.pelvis[0], qy - held.pelvis[1]) > 0.3 * k) {
        const a = Math.atan2(qy - held.pelvis[1], qx - held.pelvis[0]);
        // Beaten, he does not spin round after the man who got by.
        const h = R.mode === ZONE ? mixA(UP + clamp(wrap(a - UP), -1.5, 1.5), off(call.side, call.scheme === "wide" ? 0.9 : 0.5), 0.7)
          : R.mode === STALK || R.mode === CONVOY || R.mode === PULL ? a : UP + clamp(wrap(a - UP), -1.5, 1.5);
        return mixA(face, h, smooth(0.3, 0.9, m.mix));
      }
    }
    return face;
  }

  // Leading a screen: the way he runs, opening to his man as he nears him.
  function escort(o, m, vx, v, run, d, to) {
    const I = m.intent, has = to === to, k = m.frame.k || 1;
    const rest = has ? to : W.seen ? Math.atan2(W.cy - I.y, W.cx - I.x) : I.face;
    let face = UP + clamp(wrap(rest - UP), -1.9, 1.9);
    if (v > 0.3) {
      const go1 = smooth(0.6, 2, v / k) * (has ? lerp(0.35, 1, smooth(1.8, 4.5, d)) : 1);
      face = mixA(face, run, go1);
      const most = lerp(2.6, 0.9, smooth(2.5, 4.5, v / k));
      face = run + clamp(wrap(face - run), -most, most);
    }
    return face;
  }

  // Where the blocking is only guessed, men drift back and across one
  // another. He keeps his chest to the defense there and turns only so
  // far off straight downfield. Angles here are measured from that.
  function square(o, m, vx, v, run, d, to, near, held = false) {
    const R = o.R, I = m.intent, call = W.call, ps = -call.side, has = to === to;
    const te = has ? wrap(to - UP) : 0, re = v > 0.2 ? wrap(run - UP) : 0;
    // A man behind him, or a drift back toward his own goal, is let be.
    const see = has ? 1 - smooth(1.7, 2.6, Math.abs(te)) : 0, ahead = 1 - smooth(1.7, 2.5, Math.abs(re));
    const foe = clamp(te, -1.2, 1.2), way = clamp(re, -1.3, 1.3);
    let e;
    switch (R.mode) {
      case ZONE: {
        const flow = clamp((vx * call.side) / 2.5, -1, 1.3);
        const open = (call.scheme === "wide" ? 0.95 : 0.55) + 0.15 * Math.max(0, flow) - 0.5 * Math.max(0, -flow);
        const on = 1 - 0.6 * smooth(Math.max(1.2, W.mesh + 0.6), Math.max(2.4, W.mesh + 1.8), t);
        e = lerp(ps * open * on, foe, see * (0.1 + 0.25 * near + 0.3 * (1 - on)));
        e = lerp(e, way, ahead * smooth(1.2, 3, v) * 0.6 * (has ? smooth(1.6, 2.8, d) : 1));
        break;
      }
      case DOWN:
        e = lerp(-ps * 0.5 * (1 - smooth(W.mesh + 0.4, W.mesh + 1.4, t)), foe, see * (0.3 + 0.5 * near));
        e = lerp(e, way, ahead * smooth(1.5, 3.5, v) * 0.6 * (1 - 0.6 * near));
        break;
      case CLIMB:
        e = lerp(foe * see * 0.8, way, ahead * smooth(0.5, 1.8, v) * (0.8 - 0.5 * near));
        break;
      case DOUBLE: {
        e = has ? lerp(wrap(o.track - UP), foe, R.mate ? 0.15 : 0.6) : 0;
        if (call.scheme === "wide" || call.scheme === "inside") e = lerp(e, ps * (call.scheme === "wide" ? 0.8 : 0.45), 0.6);
        return UP + e;
      }
      case STALK: {
        const rest = W.given && W.seen ? lean1(W.cx - I.x, W.cy - I.y) * 0.35 : 0;
        e = lerp(rest, clamp(te, -1.6, 1.6), see * (0.6 + 0.4 * near));
        e = lerp(e, way, ahead * smooth(1.5, 3.5, v) * (1 - near * 0.8));
        return UP + e;
      }
      case EASE:
        e = lerp(W.seen ? lean1(W.cx - I.x, W.cy - I.y) * 0.6 : 0, way, ahead * smooth(1, 2.5, v));
        break;
      default:
        e = lerp(ps * 0.12, foe, see * (0.4 + 0.45 * near));
        e = lerp(e, way, ahead * smooth(1, 3, v) * 0.7 * (1 - 0.7 * near));
    }
    // At a real run back toward his own goal he does turn and go.
    const gone = held ? 0 : (1 - ahead) * smooth(3, 4.5, v);
    return gone > 0 ? mixA(UP + e, run, gone) : UP + e;
  }
  // How much a lineman given his block at the handoff is still coming out
  // of his pass set, 0..1.
  const settling = (mode) => (W.late > 0 && mode !== STALK && mode !== CONVOY && mode !== EASE ? 1 - smooth(0.9, 1.4, t - W.late) : 0);
  // Out of that set he still drifts back, and may have to walk round his
  // man. He keeps his chest to the defense meanwhile. Going forward he
  // faces as on any run.
  function outOfSet(o, m, k, vx, v, run, d, to, near, face, w) {
    const R = o.R, has = to === to;
    const te = has ? wrap(to - UP) : 0, re = v > 0.2 ? wrap(run - UP) : 0;
    let e;
    if (R.mode === PULL) e = clamp(wrap(face - UP), -1.9, 1.9);
    else {
      const ahead = v > 0.3 ? 1 - smooth(1.75, 2.4, Math.abs(re)) : 1;
      const man = has ? UP + clamp(te, -1.5, 1.5) * (1 - smooth(2, 2.8, Math.abs(te))) : to;
      e = ahead > 0 ? clamp(wrap(facing(o, m, k, vx, v, run, d, man, near) - UP), -1.5, 1.5) : 0;
      if (ahead < 1) e = lerp(wrap(square(o, m, vx, v, run, d, to, near, true) - UP), e, ahead);
    }
    return w < 1 ? mixA(face, UP + e, w) : UP + e;
  }
  const lean1 = (x, y) => { const e = wrap(Math.atan2(y, x) - UP); return clamp(e, -1.3, 1.3) * (1 - smooth(1.8, 2.8, Math.abs(e))); };

  function facing(o, m, k, vx, v, run, d, to, near) {
    const R = o.R, I = m.intent, C = CARRY[R.mode], call = W.call, has = to === to;
    let face;
    switch (R.mode) {
      case ZONE: {
        // Shoulders open toward the play side, further on a wide track
        // and further as he flows that way.
        const flow = clamp((vx * call.side) / 2.5, -1, 1.3);
        const open = (call.scheme === "wide" ? 0.95 : 0.55) + 0.15 * Math.max(0, flow) - 0.5 * Math.max(0, -flow);
        const on = 1 - 0.6 * smooth(Math.max(1.2, W.mesh + 0.6), Math.max(2.4, W.mesh + 1.8), t);
        face = off(call.side, open * on);
        if (has) face = mixA(face, to, 0.1 + 0.25 * near + 0.3 * (1 - on));
        // Free and going somewhere else, he runs that way.
        const free = has ? smooth(1.8, 2.6, d) : 1;
        if (free > 0) face = mixA(face, run, free * smooth(1, 2.5, v) * (0.35 + 0.5 * smooth(0.8, 1.8, Math.abs(wrap(run - face)))));
        break;
      }
      case DOWN:
        face = off(-call.side, 0.5 * (1 - smooth(W.mesh + 0.4, W.mesh + 1.4, t)));
        if (has) face = mixA(face, to, 0.4 + 0.5 * near);
        break;
      case PULL: {
        // Hips open square to the way he pulls; he squares up to strike.
        face = mixA(off(R.way, 1.45), run, smooth(0.8, 2, v));
        if (has) face = mixA(face, to, near * 0.85);
        break;
      }
      case CLIMB: case CONVOY: {
        // Forward, the way he is going, until he is on his man.
        const rest = has ? UP + clamp(wrap(to - UP), -1.4, 1.4) : UP;
        face = mixA(rest, run, smooth(0.3, 1.0, v) * (1 - 0.7 * near * (R.idle ? 0 : 1)));
        break;
      }
      case DOUBLE:
        // Both drive the same way; he turns in only a little.
        if (!has) return UP;
        if (!R.mate) return to;
        if (o.M.on) return mixA(o.track, to, 0.6);
        face = mixA(o.track, to, 0.15);
        // On zone both keep their shoulders down the track.
        return call.scheme === "wide" || call.scheme === "inside" ? mixA(face, off(call.side, call.scheme === "wide" ? 0.8 : 0.45), 0.6) : face;
      case STALK: {
        let rest = has ? to : (W.given || W.keeps) && W.seen ? mixA(UP, Math.atan2(W.cy - I.y, W.cx - I.x), 0.35) : UP;
        // He keeps the play in front of him unless his man is close.
        const lim = lerp(1.5, 2.6, near);
        rest = UP + clamp(wrap(rest - UP), -lim, lim);
        face = mixA(rest, run, smooth(1.5, 3.5, v) * (1 - near * 0.8));
        break;
      }
      case EASE: {
        const rest = W.seen ? Math.atan2(W.cy - I.y, W.cx - I.x) : I.face;
        face = mixA(rest, run, smooth(1, 2.5, v));
        break;
      }
      default:
        face = has ? mixA(UP, UP + clamp(wrap(to - UP), -1.6, 1.6), 0.55 + 0.4 * near) : off(call.side, 0.12);
        face = mixA(face, run, (has ? smooth(2, 4, v) * (1 - near) * 0.6 : smooth(0.5, 1.8, v) * 0.85));
    }
    // Legs only go sideways so fast, and a run blocker seldom backs up.
    if (v > 0.3) {
      let e = wrap(face - run);
      const back = 0.6 * smooth(1.9, 2.5, Math.abs(e));
      let most = lerp(3.2, C.most, smooth(2.4 + back, 4 + back, v));
      if (C.back < 3) {
        most = Math.min(most, lerp(3.2, Math.max(C.back, C.most), smooth(0.3, 0.9, v)));
        // Dead astern he opens the way that keeps him nearer downfield,
        // or toward the play side.
        if (Math.abs(e) > 2.5) {
          const l = Math.sin(run + most) - Math.sin(run - most);
          e = Math.abs(e) * (Math.abs(l) > 0.3 ? Math.sign(l) : -call.side);
        }
      }
      face = run + clamp(e, -most, most);
    }
    return face;
  }

  function loco(m, inp, F, dt) {
    if (!any) return;
    const o = men.get(m);
    if (!o) return;
    const T = o.T, I = m.intent, a = m.anim;
    if (!a.started) { o.fresh = true; o.set = false; }
    const want = o.on ? share(m, F) * smooth(0, 0.1, t) : 0;
    if (o.fresh) o.w = want;
    else if (I.legs) o.w = toward(o.w, want, dt / 0.3, dt / (live ? 0.3 : 0.45));
    if (o.w <= 0 && !o.on) { T.on = false; o.fresh = true; o.set = false; o.keeps = false; return; }
    // The trench layer lets go of him as this one takes him.
    const tr = m.trench;
    if (o.on && tr && tr.w > 0 && !o.fresh) o.w = Math.max(o.w, Math.min(want, 1 - tr.w));
    T.on = true; T.watch = inp.face; T.give = 1; T.close = true;
    T.effort = o.on ? ease(o.w) * (o.fresh ? 1 : 1 - clamp(o.room.x, 0, 1)) : 0;
    T.arms = 1 - 0.7 * Math.max(clamp(o.guard.x, 0, 1), clamp(o.swing.x, 0, 1));
    T.threat = 0.5 * clamp(o.hit.x, 0, 1);
    inp.steer = T; inp.route = null;
    const G = inp.gait;
    if (G) { const g = Math.max(clamp(o.guard.x, 0, 1), clamp(o.swing.x, 0, 1)) * o.w; G.arms *= 1 - g; G.most *= 1 - 0.7 * g; }
  }

  function hand(o, i, dt, fresh, k, x, y, z, on, out, back, grip, most, curl) {
    const h = o.hands[i], H = o.C.hands[i];
    H.k = clamp(go(h.k, k, k > h.k.x ? 0.06 : 0.12, dt, fresh), 0, 1);
    H.x = go(h.x, x, 0.07, dt, fresh); H.y = go(h.y, y, 0.07, dt, fresh); H.z = go(h.z, z, 0.07, dt, fresh);
    H.on = clamp(go(h.on, on, on > h.on.x && o.chip.x > 0.2 ? 0.045 : 0.08, dt, fresh), 0, 1);
    H.out = go(h.out, out, 0.08, dt, fresh); H.back = go(h.back, back, 0.08, dt, fresh);
    H.grip = clamp(go(h.grip, grip, 0.08, dt, fresh), 0, 1); H.most = go(h.most, most, 0.08, dt, fresh); H.curl = go(h.curl, curl, 0.1, dt, fresh);
  }

  function run(m, F, dt) {
    if (!any) return;
    const o = men.get(m);
    if (!o) return;
    if (o.stance) m.layer = "stance";
    if (o.w <= 0) { o.fresh = o.set = false; return; }
    const I = m.intent, p = m.it.p, a = m.anim, sk = m.sk, fk = m.runFk, C = o.C, k = m.frame.k, R = o.R, B = o.B;
    const fresh = o.fresh || !o.set; o.fresh = false; o.set = true;
    const tr = m.trench, w = ease(o.w) * (tr && tr.w > 0 ? 1 - ease(clamp(tr.w, 0, 1)) : 1);
    const yaw = chestYaw(fk), head = m.frame.face + yaw, hc = Math.cos(head), hs = Math.sin(head);
    const v = I.speed / k, along = v > 0.05 ? (I.vx * hc + I.vy * hs) / I.speed : 0, across = v > 0.05 ? (-I.vx * hs + I.vy * hc) / I.speed : 0;
    const move = smooth(0.4, 2.2, v), fast = smooth(3, 7, v), fwd = smooth(-0.1, 0.7, along) * move;
    const x = m.frame.x, y = m.frame.y, mode = o.mode, K = CARRY[mode] || CARRY.fire;
    const fc = Math.cos(m.frame.face), fs = Math.sin(m.frame.face), g0 = fk.gp;
    const mx = (g0[24] + g0[54]) / 2, mz = (g0[26] + g0[56]) / 2, bx = mz * fc - mx * fs, by = mz * fs + mx * fc;
    const dbl = mode === DOUBLE, duo = dbl && o.on && o.M.on && !!R.foe;
    const duoW = clamp(go(o.M.w, duo ? 1 : 0, 0.1, dt, fresh), 0, 1);

    // Room ahead and bodies beside him.
    let room = OPEN, crowd = 0, gx = 0, gy = 0;
    const items = F.items, foe = o.on ? R.foe : null, strikes = !!foe && !R.idle && (mode === PULL || mode === CLIMB || mode === CONVOY || R.chip > 0);
    for (let i = 0; i < items.length; i++) {
      const it = items[i], q = it.p;
      if (q.id === m.id) continue;
      const dx = (it.x - x) / k, dy = (it.y - y) / k;
      if (dx > 3.2 || dx < -3.2 || dy > 3.2 || dy < -3.2) continue;
      const f = dx * hc + dy * hs, l = Math.abs(-dx * hs + dy * hc);
      const mineFoe = dbl && it === foe && !o.guessed;
      // His partner on a double team stands hip to hip with him.
      if (dbl && it === R.mate && !o.guessed) continue;
      // Coming off it, he slips past that defender with his pads down.
      const past = !dbl && R.sure && it !== foe && q.side !== p.side && (q.id === R.left || q.id === o.left) ? 1 - smooth(0.7, 1.3, o.age) : 0;
      if (f > -0.2 && f < OPEN && l < 1.2) {
        const closing = Math.max(0, ((I.vx - (q.vx || 0)) * hc + (I.vy - (q.vy || 0)) * hs) / k);
        // He keeps his pads down into the man he is about to hit.
        const ahead = strikes && it === foe ? Math.max(0, f) + 0.9 : Math.max(0, f - Math.min(0.5, closing * 0.16)) + (mineFoe ? 1 : it === foe && !R.idle ? 0.3 : past);
        // Pulling and climbing, he slips past his own men.
        const by = (mode === PULL || mode === CLIMB) && q.side === p.side ? 0.6 : 1 - 0.4 * past;
        const aside = Math.max(smooth(0.5 * by, 1.2 * by, l), 1 - smooth(-0.1, 0.35, f));
        room = Math.min(room, ahead + (OPEN - ahead) * aside);
      }
      if (f < 2 && f > -2 && l < 2 && it.pose.kind !== "down") {
        const ex = dx - bx, ey = dy - by, d = hyp(ex, ey), lim = (q.side === p.side ? 0.8 : mineFoe ? 0.7 : CLOSE) * o.u;
        if (q.side !== p.side && !mineFoe && !(strikes && it === foe)) crowd = Math.max(crowd, (1 - past) * (1 - smooth(0.8, 1.4, Math.min(d, hyp(f, l)))));
        if (d < lim && d > 1e-3) {
          const give = (Math.min(GIVE * o.u, (lim - d) * 0.45) * smooth(0.05, 0.25, d)) / d;
          gx -= ex * give; gy -= ey * give;
        }
      }
    }
    let clear = 1;
    if (F.eye) clear = smooth(1.2, 2.6, hyp(F.eye[0] - x, F.eye[1] - y) / k);
    if (m.it.lane) clear *= 1 - 0.6 * smooth(0, 0.3, hyp(m.it.lane[0], m.it.lane[1]));

    // His man, from his chest.
    let toX = 0, toY = 0, d = 9, front = 0;
    if (foe) {
      toX = (o.fx - x) / k; toY = (o.fy - y) / k; d = hyp(toX, toY);
      front = smooth(-0.2, 0.6, (toX * hc + toY * hs) / Math.max(0.4, d));
    }
    const beat = go(o.beat, clamp(strideOf(fk, yaw) / (0.6 * o.u), -1, 1) * fwd, 0.03, dt, fresh);
    // The arms swing with the stride whichever way he goes.
    const stride = go(o.drive, clamp(strideOf(fk, yaw) / (0.4 * o.u), -1, 1) * smooth(0.3, 1.6, v), 0.025, dt, fresh);
    const ph = t * BEAT + (dbl ? 0 : o.j3 * 2);

    if (o.on || fresh) {
      const big = mode === STALK ? 1 : lerp(0.8, 1, o.heavy);
      const soon = foe ? Math.min(d, lerp(d, R.soon / k, mode === STALK || dbl ? 1 : 0.6)) : 9;
      // Beaten, he reaches after his man only for a moment.
      const ch = clamp(go(o.chip, foe ? R.chip : 0, R.chip > o.chip.x ? 0.04 : 0.07, dt, fresh), 0, 1);
      if (R.chip > 0 || fresh) go(o.brush, R.brush, 0.1, dt, fresh);
      const hit = Math.max(ch, foe ? (1 - smooth(K.near, K.far, soon)) * front * (R.idle && mode !== STALK ? 1 - smooth(0.3, 0.8, R.since) : 1) : 0);
      const gone = go(o.gone, mode === EASE ? 0 : R.gone, 0.2, dt, fresh);
      let lean = lerp(K.lean, K.leanGo, move) * big + K.gather * hit + 0.05 * o.j0, quick = 1;
      let sink = lerp(K.sink, K.sinkGo, move) + 0.025 * hit + 0.01 * o.j1;
      // Free, he runs with his arms. The hands come up near contact.
      let guard = Math.max(lerp(K.guard, K.guardGo, smooth(0.5, 2, v)), hit);
      let swing = mode === STALK || dbl ? 0 : (0.6 + 0.4 * move) * (1 - 0.6 * fast) * (mode === EASE ? 0.4 : 1);
      let chop = K.chop * (1 - smooth(0.6, 1.8, v)), spread = K.spread * (1 - move), nod = 0, shrug = 0, thr = 0, mirror = 0;
      let bank = clamp((a.turnRate || 0) * v * 0.02, -0.22, 0.22) * fwd * 0.7;
      let aim = 0, look = 0;
      const rel = foe ? wrap(Math.atan2(toY, toX) - head) : 0, see = foe ? 1 - smooth(1.5, 2.3, Math.abs(rel)) : 0;
      aim = clamp(rel * 0.3, -0.3, 0.3) * see; look = clamp(rel * 0.5, -0.6, 0.6) * see;
      const early = 1 - smooth(0.5, 1.4, t);
      switch (mode) {
        case ZONE: {
          // Chest leads down the track; the eyes stay inside on his man.
          const ps = -W.call.side, flow = clamp(across * ps * v / 2.5, 0, 1);
          aim = aim * 0.5 + ps * 0.16 * (0.6 + flow) * (1 - smooth(1.2, 2.4, t) * 0.6); bank += ps * 0.05 * (flow + 0.5 * early);
          lean += 0.06 * early;
          break;
        }
        case DOWN: {
          const ps = W.call.side;
          aim += ps * 0.12; bank += ps * 0.06; lean += 0.05 * early;
          break;
        }
        case PULL: {
          // The play-side elbow is thrown back to open the hips.
          thr = 1 - smooth(0.15, 0.5, o.age);
          const ps = -R.way;
          aim += ps * 0.3 * thr; bank += ps * 0.08 * thr;
          guard *= 1 - thr * 0.5;
          sink += 0.03 * hit;
          // Eyes downfield along the line as he runs it.
          if (!foe || !see) look = clamp(wrap(UP - head) * 0.35, -0.5, 0.5);
          break;
        }
        case CLIMB: case CONVOY:
          look = clamp(rel * 0.7, -0.7, 0.7) * see; nod = -0.04 * (1 - hit);
          sink += 0.02 * hit;
          if (R.loose) {
            // Pads down and hands ready in front, breaking down as he nears his man.
            const set = go(o.set2, Math.max(1 - smooth(1.5, 4, v), foe ? 1 - smooth(3.5, 8, soon) : 0), 0.12, dt, fresh);
            const sway = Math.sin(t * 3.3 + o.j2 * 3);
            lean = lerp(0.56, 0.68, set) + 0.1 * hit + 0.04 * o.j0;
            sink = lerp(0.07, 0.12, set) + 0.02 * hit;
            guard = Math.max(hit, lerp(0.8, 1, set));
            swing *= 0.6;
            chop = 0.8 * set * (1 - smooth(0.8, 2.2, v)); spread = 0.06 * set * (1 - move);
            aim = clamp(rel * 0.45, -0.45, 0.45) * see;
            bank += 0.04 * sway * set;
            shrug = 0.03 * set;
          }
          break;
        case DOUBLE: {
          // Inside shoulder into the defender, hips tight to his partner.
          const fit = 1 - smooth(1.3, 2.2, d);
          aim = clamp(rel * 0.25, -0.2, 0.2);
          bank = o.inner * 0.06 * fit; shrug = 0.06 * fit;
          lean += 0.04 * Math.sin(t * 3.1 + o.j0 * 3);
          if (duo) {
            // His turn to shove, then his partner's.
            const Z = mateShape(o.M.T, o.inner, rel, SHAPE);
            o.M.want = lerp(aim, Z.aim, fit); bank = Z.bank * fit; lean += Z.lean * fit; quick = 0.45;
            gx += (hc * Z.fwd - hs * Z.side) * fit; gy += (hs * Z.fwd + hc * Z.side) * fit;
          }
          chop = K.chop * (1 - smooth(1.5, 3.2, v)) * (0.4 + 0.6 * fit);
          if (R.eye && (o.age > 0.5 || (!R.kind && R.since > 1.1))) {
            const e = wrap(Math.atan2(R.eye.y - y, R.eye.x - x) - head);
            look = clamp(e, -0.8, 0.8) * (1 - smooth(1.6, 2.4, Math.abs(e))); nod = -0.08;
          }
          break;
        }
        case STALK: {
          // Broken down in front of his man, he mirrors him.
          const set = (1 - smooth(1.5, 3.5, v)) * (foe ? 1 - smooth(6, 11, d) : 0.5) * smooth(0.2, 0.6, t);
          mirror = set;
          const sway = Math.sin(t * 2.6 + o.j2 * 3) * 0.6 + Math.sin(t * 4.3 + o.j3 * 3) * 0.4;
          bank += 0.05 * sway * set + clamp(across * v * 0.03, -0.08, 0.08);
          gx += -hs * 0.04 * sway * set; gy += hc * 0.04 * sway * set;
          lean = lerp(K.leanGo, K.lean, Math.max(set, hit)) + K.gather * hit * 0.5 + 0.04 * o.j0;
          sink = lerp(K.sinkGo, K.sink, Math.max(set, hit * 0.8));
          guard = Math.max(hit, set * 0.85);
          chop = K.chop * set * (1 - smooth(0.6, 1.8, v)); spread = K.spread * set;
          break;
        }
        case EASE:
          if (W.seen) { const e = wrap(Math.atan2(W.cy - y, W.cx - x) - head); look = clamp(e * 0.7, -0.8, 0.8) * (1 - smooth(1.8, 2.6, Math.abs(e))); aim = clamp(e * 0.2, -0.25, 0.25); }
          break;
        default:
          lean += 0.06 * early;
      }
      let turn = 0.4;
      if (ch > 0.01) {
        // Chest round to him, shoulder into the shove.
        const shove = Math.sin(t * 9 + o.j1 * 3);
        turn = lerp(0.4, 0.85, ch);
        aim = lerp(aim, clamp(rel * 0.7, -0.85, 0.85), ch);
        look = lerp(look, clamp(rel * 0.5, -0.7, 0.7), ch);
        lean += (0.08 + 0.05 * shove) * ch; sink += 0.03 * ch; shrug += 0.05 * ch;
        guard = Math.max(guard, ch);
      }
      lean = lerp(lean, 0.3, gone * 0.8) * lerp(0.4, 1, clear); sink *= 1 - 0.6 * gone; guard *= (1 - 0.8 * gone) * clear; chop *= 1 - gone;
      go(o.lean, lean, 0.1 * quick, dt, fresh);
      if (duo) go(o.bank, bank * clear, 0.12 * quick, dt, fresh);
      go(o.sink, sink, 0.1, dt, fresh);
      go(o.swing, swing * (1 - 0.6 * gone) * clear, 0.12, dt, fresh);
      go(o.guard, guard, guard > o.guard.x ? 0.06 : mode === CLIMB ? 0.08 : 0.12, dt, fresh);
      go(o.hit, hit * clear, hit > o.hit.x ? 0.05 : 0.12, dt, fresh);
      go(o.bank, bank * clear * (dbl ? 1 : smooth(0.8, 1.8, room)), 0.12, dt, fresh);
      go(o.aim, clamp(aim, -turn, turn), t < 0.5 ? 0.06 : 0.12, dt, fresh);
      go(o.look, clamp(look, -0.85, 0.85), 0.1, dt, fresh);
      go(o.chop, chop * clear, 0.12, dt, fresh);
      go(o.spread, spread, 0.15, dt, fresh);
      go(o.pump, K.pump, 0.12, dt, fresh);
      go(o.nod, nod, 0.12, dt, fresh);
      go(o.shrug, shrug, 0.12, dt, fresh);
      go(o.throw, thr, 0.06, dt, fresh);
      go(o.mirror, mirror, 0.15, dt, fresh);
      go(o.fit, dbl && foe ? (1 - smooth(1.2, 1.9, d)) * front * clear : 0, 0.08, dt, fresh);
    }

    const tight = clamp(go(o.room, crowd, 0.08, dt, fresh), 0, 1);
    const gl = hyp(gx, gy), gk = (gl > GIVE * o.u ? (GIVE * o.u) / gl : 1) * clear;
    const wx = go(o.gx, gx * gk, 0.08, dt, fresh), wy = go(o.gy, gy * gk, 0.08, dt, fresh);
    const have = leanOf(sk, fk, yaw);
    const TK = m.took && m.took.kind, edit = !m.cut && m.owned > 0 && m.over && TK !== "space" && TK !== "set" ? m.mix : 0;
    const under = go(o.under, edit, 0.05, dt, fresh);
    const full = clamp((o.lean.x - have - 0.25 * under) * 1.15, 0, lerp((dbl && !o.guessed) || mode === PULL ? 0.8 : 0.65, 0.95, duoW));
    let more = full;
    if (more > 0 && room < OPEN) {
      const sx = Math.sin(yaw), sz = Math.cos(yaw), tilt = have + B.rest;
      let fits = leanRoom(more, tilt, mx * sx + mz * sz, room, B.torso, B.u);
      fits = leanRoom(fits, tilt, g0[18] * sx + g0[20] * sz, room, B.torso + (sk.headAt[1] - sk.shoulder[1]), B.u, HEADS);
      more = fits;
    }
    // Room ahead changes at once as he takes up other work, so what it
    // takes off is eased.
    const lost = Math.max(0, go(o.cap, full - more, full - more > o.cap.x ? 0.04 : 0.08, dt, fresh));
    more = Math.max(0, full - lost);
    // Part of it follows at once, so a stride that straightens up or
    // folds over does not swing him past where he means to be.
    const add = Math.max(0, lerp(go(o.add, more, more < o.add.x ? 0.06 : mode === PULL ? 0.04 : 0.08, dt, fresh), go(o.now, more, 0.02, dt, fresh), mode === PULL ? 0.8 : 0.5));
    const sit = go(o.sit, Math.min(0.04, lost * 0.1), 0.1, dt, fresh);
    const H = I.hands, arms = I.over || H.meet > 0 || H.world > 0 || H.pin > 0 ? 0 : 1;
    o.arms = fresh ? arms : !I.legs ? o.arms : toward(o.arms, arms, dt / 0.25, dt / 0.15);

    const fit = clamp(o.fit.x, 0, 1), chipW = clamp(o.chip.x, 0, 1), calm = 1 - 0.7 * tight * (1 - Math.max(fit, chipW));
    const swing = clamp(o.swing.x, 0, 1);
    C.w = w; C.add = add; C.back = BACK * Math.max(0, add) * (1 - 0.5 * fit);
    C.gx = -wx * fs + wy * fc; C.gz = wx * fc + wy * fs;
    C.sink = Math.max(0, (o.sink.x + sit) * (1 - 0.3 * tight) - 0.08 * under) * (0.25 + 0.75 * smooth(0.72, 0.9, g0[4] / B.stand));
    C.bank = o.bank.x * calm; C.beat = beat;
    C.rock = (0.035 + 0.03 * o.heavy) * (1 + 0.3 * o.j3) * calm; C.twist = (0.05 + 0.05 * o.heavy) * calm;
    const more1 = go(o.M.aim, duo ? clamp(o.M.want, -0.7, 0.7) - o.aim.x : 0, duo ? 0.07 : 0.15, dt, fresh);
    C.aim = (o.aim.x + more1) * (1 - under) * (0.5 + 0.5 * calm); C.look = o.look.x * (1 - under); C.nod = o.nod.x;
    C.pump = o.pump.x * smooth(1.5, 4, v) * (1 - 0.5 * smooth(7, 10, v));
    C.wide = 0.06 + 0.08 * o.heavy;
    C.chop = clamp(o.chop.x, 0, 1) * (1 - under); C.chopPh = ph - 2 * Math.floor(ph / 2);
    C.spread = Math.max(0, o.spread.x); C.shrug = Math.max(0, o.shrug.x);

    // Beside his partner he churns his feet on the same beat.
    const St = o.steps, stepping = o.on && dbl && foe && d < 2.2 && v < 4.5 ? clear : 0;
    const sw1 = (C.step = clamp(go(o.step, stepping, stepping > o.step.x ? 0.07 : 0.1, dt, fresh), 0, 1));
    if (fresh || (sw1 < 0.01 && !stepping)) St.live = false;
    if (sw1 > 0.01 || stepping) {
      const u = o.u * k, L0 = sk.rig.legs[0], hx0 = g0[3] + C.gx * w - Math.sin(yaw) * C.back * o.u * w, hz0 = g0[5] + C.gz * w - Math.cos(yaw) * C.back * o.u * w, px = x + (hz0 * fc - hx0 * fs) * k, py = y + (hz0 * fs + hx0 * fc) * k;
      if (!St.live) {
        for (let i = 0; i < 2; i++) {
          const j = i ? 72 : 42;
          AT[i * 3] = x + (g0[j + 2] * fc - g0[j] * fs) * k; AT[i * 3 + 1] = y + (g0[j + 2] * fs + g0[j] * fc) * k;
          AT[i * 3 + 2] = clamp(g0[j + 1] - L0.ankleH, 0, 0.3) * k;
        }
        startSteps(St, AT, head);
      }
      stepSteps(St, px, py, o.on ? o.vx + o.ox.v + o.M.hold.cx : I.vx, o.on ? o.vy + o.oy.v + o.M.hold.cy : I.vy, head, u, t * BEAT, dt);
      for (let i = 0; i < 2; i++) {
        const f = St.feet[i], dx = (f.x - x) / k, dy = (f.y - y) / k;
        C.at[i * 3] = -dx * fs + dy * fc; C.at[i * 3 + 1] = L0.ankleH + 0.02 * o.u + f.z / k; C.at[i * 3 + 2] = dx * fc + dy * fs;
        C.turn[i] = wrap(f.yaw - m.frame.face) + (i ? -0.15 : 0.15);
      }
      C.sway = St.sway;
      C.low = go(o.low, clamp(o.az > 0 ? o.az / k : B.stand * 0.84, B.stand * 0.76, B.stand * 0.9) - (duo ? mateShape(o.M.T, o.inner, 0, SHAPE).low * fit : 0), duo ? 0.06 : 0.12, dt, fresh || !o.low.x);
    } else C.step = 0;

    // Hands.
    const guard = clamp(o.guard.x, 0, 1), hit = clamp(o.hit.x, 0, 1), thr = clamp(o.throw.x, 0, 1), mir = clamp(o.mirror.x, 0, 1);
    // Where his man's chest is, in rig space.
    // The hands come off one man before they go to another.
    const id = foe ? foe.p.id : null;
    if (fresh || (id !== o.grip && Math.max(o.hands[0].on.x, o.hands[1].on.x) < 0.04)) { o.grip = id; o.hx.v = o.hy.v = o.hz.v = 0; o.placed = false; }
    const same = !!foe && id === o.grip;
    if (same) {
      const rx = -toX * fs + toY * fc, rz = toX * fc + toY * fs, rl = hyp(rx - mx, rz - mz) || 1;
      const skin = (o.has ? 0.2 : chipW > 0.05 ? 0.24 : 0.3) * o.u, far = clamp(rl - skin, 0.5 * o.u, 1.1 * o.u);
      // Kept in front of his chest, in the frame it faces.
      let ahead = ((rx - mx) * Math.sin(yaw) + (rz - mz) * Math.cos(yaw)) / rl, left = ((rx - mx) * Math.cos(yaw) - (rz - mz) * Math.sin(yaw)) / rl;
      go(o.side, left, 0.08, dt, !o.placed);
      ahead = Math.max(ahead, lerp(0.5, 0.15, chipW)); left = clamp(left, -0.9 - 0.6 * chipW, 0.9 + 0.6 * chipW);
      if (dbl) left = clamp(left, -0.6, 0.6);
      const nl = hyp(ahead, left); ahead /= nl; left /= nl;
      const cz = (o.fz > 0 ? o.fz / k : (g0[25] + g0[55]) / 2) - 0.06 * o.u, jump = !o.placed;
      o.placed = true;
      go(o.hx, left * far, 0.04, dt, jump); go(o.hz, ahead * far, 0.04, dt, jump); go(o.hy, cz, 0.06, dt, jump);
      go(o.lat, (duo ? 0.16 : dbl ? 0.1 : 0.16) * o.u, 0.08, dt, jump);
    }
    const cy = Math.cos(yaw), sy = Math.sin(yaw), hl = hyp(o.hx.x, o.hz.x) || 1;
    const rx = mx + o.hx.x * cy + o.hz.x * sy, rz = mz - o.hx.x * sy + o.hz.x * cy;
    const nx = (rx - mx) / hl, nz = (rz - mz) / hl;
    const reachOn = same ? Math.max(fit, chipW, (1 - smooth(1.0, 1.6, d)) * front * 0.7 * (R.idle ? 0.5 : 1)) : 0;
    // How much of the arm is in its running swing.
    const run1 = swing > 0.01 ? (1 - guard) * swing : 0, all = Math.max(guard, run1);
    const sw = all > 0.01 ? clamp(1 - guard / Math.max(all, 0.3), 0, 1) * (run1 > 0 ? 1 : 0) : 0;
    for (let i = 0; i < 2; i++) {
      const sg = sk.sides[i].sg, bob = (i ? beat : -beat) * 0.07 * (1 - hit), pm = (i ? stride : -stride) * (0.6 + K.pump * 1.5);
      let hk = all, hx = K.wide + 0.03 * hit + 0.1 * mir * (1 - hit), hy = K.high + 0.05 * o.j2 + 0.07 * hit + bob * 0.6, hz = K.fwd + 0.1 * hit + bob - 0.08 * tight * (1 - hit);
      let py = 0, pz = 0, on = reachOn, out = 0.35 + 0.4 * mir, bk = 0.45, grip = 1 - 0.5 * mir * (1 - hit), most = 0.78, curl = 0.25;
      if (mode === ZONE) {
        // The play-side hand leads.
        const lead = sg === -W.call.side ? 1 : 0;
        hz += 0.06 * lead - 0.04 * (1 - lead); hx += 0.05 * lead;
      }
      if (sw > 0) {
        // Elbows bent, fists driving fore and aft at his sides.
        hx = lerp(hx, 0.0, sw); hy = lerp(hy, -0.68, sw); hz = lerp(hz, 0.06, sw);
        py = (pm > 0 ? 0.28 : 0.14) * pm * sw; pz = (pm > 0 ? 0.36 : 0.42) * pm * sw;
        out = lerp(out, 0.25, sw); bk = lerp(bk, 1.3, sw); grip = lerp(grip, 0, sw); curl = lerp(curl, 0.7, sw); on *= 1 - sw;
      }
      if (mode === PULL && sg === -R.way && thr > 0.01) {
        hk = Math.max(hk, thr);
        hx = lerp(hx, 0.35, thr); hy = lerp(hy, -0.45, thr); hz = lerp(hz, -0.25, thr); py *= 1 - thr; pz *= 1 - thr;
        out = lerp(out, 0.8, thr); bk = lerp(bk, 1.6, thr); grip = lerp(grip, 0, thr); curl = lerp(curl, 0.8, thr);
      } else if (dbl) {
        // The outside hand on his chest, the inside one tucked in tight.
        const inner = sg === o.inner;
        if (inner) { hx = -0.18; hy = -0.4; hz = 0.45; on = reachOn * (duo ? 0.9 : 0.6); out = 0.15; }
        else { hx = -0.15; hy = -0.3; hz = 0.6; out = duo ? 0.6 : 0.3; }
        bk = 0.6; most = duo ? 0.92 : 0.84; curl = 0.5;
      } else if (mode === STALK) {
        hy += 0.04 * Math.sin(t * 5 + i * 2 + o.j1 * 3) * mir;
      }
      let jab = 0, lift = 0;
      if (chipW > 0.01) {
        // The far hand stays in when he is off to one side or going by.
        const off1 = clamp(-sg * o.side.x * 1.8, 0, 1), less = Math.max(smooth(0.3, 0.9, off1), o.brush.x * smooth(0.05, 0.4, -sg * o.side.x)) * chipW;
        on *= 1 - less;
        most = lerp(most, 0.93, chipW); out = lerp(out, 0.5, chipW); curl = lerp(curl, 0.45, chipW);
        const u1 = t * 8.5 + i * 2.4 + o.j0 * 4;
        jab = 0.05 * o.u * Math.sin(u1) * chipW; lift = 0.05 * o.u * Math.sin(u1 * 0.7 + 1) * chipW;
      } else if (R.loose && mode === CONVOY) { hx += 0.14; hy += 0.1; hz += 0.1; out = 0.7; }
      if (o.on || fresh) hand(o, i, dt, fresh, hk, hx, hy, hz, on, out, bk, grip, most, curl);
      const Hd = C.hands[i], lat = o.lat.x * sg;
      Hd.wx = rx + nz * lat + nx * jab; Hd.wz = rz - nx * lat + nz * jab; Hd.wy = o.hy.x + lift;
      Hd.k = clamp(o.hands[i].k.x, 0, 1) * ease(o.arms);
      Hd.py = py; Hd.pz = pz;
      if (duoW > 0.001) {
        // The outside hand works over the defender's shoulder, in view.
        const inner = sg === o.inner, on1 = o.u * fit * duoW, fw = inner ? 0 : 0.1 * on1;
        Hd.wx += nx * fw; Hd.wz += nz * fw; Hd.wy += ((inner ? 0 : 0.12) + mateHand(o.M.T, i, inner)) * on1;
      }
    }
    shape(sk, m.run, fk, C);
  }

  // The get-off holds a lineman squarer than his first step on zone or
  // on a pull. Whatever turn it leaves short is made up here.
  function openUp(o, m, dt) {
    const snap = !o.opened;
    o.opened = true;
    if (snap) o.open.x = o.open.v = 0;
    if (t > 1.8 && !o.open.x) return;
    let want = 0;
    const side = o.mode === ZONE ? -W.call.side : o.mode === PULL ? -o.R.way : o.mode === DOWN ? W.call.side : 0;
    if (side && o.on && live && !o.late && o.w > 0 && t < 1.6 && !(W.late && !W.called) && m.anim && m.anim.started && m.legs > 0) {
      const aim = wrap(m.frame.face + chestYaw(m.runFk) - UP) * side, has = wrap(m.frame.face + chestYaw(m.fk) - UP) * side;
      const most = o.mode === PULL ? 1.1 : o.mode === DOWN ? 0.4 : 0.8;
      // Only while both face much the same way.
      const near = 1 - smooth(1.4, 2.2, Math.max(Math.abs(aim), Math.abs(has)));
      want = side * clamp(Math.min(aim, o.mode === PULL ? 1.5 : 1.05) - has, 0, most) * near * smooth(0.05, 0.3, t) * (1 - smooth(1.1, 1.6, t)) * smooth(0.2, 0.8, m.legs) * ease(o.w);
    }
    const was = o.open.x;
    let by = go(o.open, want, 0.05, dt, snap);
    if (!snap) {
      by = o.open.x = clamp(by, was - 5 * dt, was + 5 * dt);
      if (!want && Math.abs(by) < 1e-3) by = o.open.x = o.open.v = 0;
    }
    open(m.sk, m.base, m.fk, by);
  }

  // Taken off the old figure in mid-play, he leaves from the pose it had.
  // The old figure may spin round under him meanwhile, and a blend from
  // one that faces the other way flips.
  function src(m, F, dt) {
    if (!any) return;
    const o = men.get(m);
    if (!o || !o.holds) return;
    const A = o.fromAt, f = m.frame;
    if (o.holds === 1) {
      if (!o.on || m.cut) { o.holds = 0; return; }
      o.from = copy(o.from || newPose(m.sk), m.src); A.face = f.face; o.holds = 2;
      return;
    }
    if (m.cut || (!o.on && m.legs <= 0)) { o.holds = 0; return; }
    A.x = f.x; A.y = f.y; A.k = f.k;
    rebase(o.from, A, f); A.face = f.face;
    if (o.on && o.holds === 2) copy(m.src, o.from);
    else {
      // Let go before he is off it, the old figure comes back as he goes.
      if (o.holds === 2) { o.holds = 3; o.heldAt = Math.max(m.legs, 1e-3); }
      blend(m.src, m.src, o.from, ease(clamp(m.legs / o.heldAt, 0, 1)));
    }
    fkOf(m.sk, m.src, m.srcFk);
  }

  // Named for measuring only while he is really shown this way.
  function base(m, F, dt) {
    if (!any) return;
    const o = men.get(m);
    if (o) { if (m.legs >= 1 || m.cut) o.holds = 0; openUp(o, m, dt); }
    if (!o || !o.on || m.layer !== NAME) return;
    if (o.stance) m.layer = "stance";
    else if (o.w < 0.5 || (m.owned > 0 && m.mix > 0.5 && m.took && m.took.kind !== "space")) m.layer = "";
  }

  return { frame, intent, loco, run, src, base };
}
