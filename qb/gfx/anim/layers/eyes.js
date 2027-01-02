// The quarterback's own hands and throw, seen from his eyes.
// See index.js for the hooks a layer may have.
//
// The ball and both hands are laid out against the camera (eyes/view.js,
// eyes/motion.js) and the body is fitted under them (eyes/rig.js).
// Handoffs and shovels are its own too. Falls keep the motion underneath.
import { releaseLag, RELEASE, playLead, isFlip } from "../../../js/gameday/motion.js";
import { snapDuration, SNAP_TIME } from "../../../js/gameday/ball.js";
import { scrambling, freeSince, freeRunner, freeRun, freeIn } from "../../../js/gameday/free-animation.js";
import { clamp, lerp, smooth, wrap, damp } from "../locomotion/math.js";
import { B, P, Q, fkOf, blend, toLocal, toWorld, copy } from "../skeleton.js";
import { stepGrip, setSocket } from "../grip.js";
import { mix, norm, qs } from "../vec.js";
import { createView, trackView, guessView, followView } from "./eyes/view.js";
import { createTurnedEyes } from "./eyes/turned.js";
import { createRig, fitOf, solve, newLayout } from "./eyes/rig.js";
import { GROW } from "./eyes/poses.js";
import { createSteps, resetSteps, stepSteps, stepsAt, seedOf } from "./eyes/steps.js";
import { createFrame, frameFor, carry, throwing, resting, throwLength, sink, pushing, pushLength } from "./eyes/motion.js";
import { strokeOf } from "./eyes/stroke.js";
import { followThrough } from "./eyes/follow.js";
import { createDrop, readDrop, droppingAt, dropGain, slowGain, createHitch, hitchAt, beatsAt, swingOf, hurryOf, PART, QUICKEST, HELD, PULL, throwDist, depthOf, runOf, motionOf, thrownRun, queuedAt, knownCock, liveCock, heldUntil, createMesh, readMesh, meshRide, meshFeed, meshDrive, foldFor, fakeSide } from "./eyes/timing.js";
import { createGive, aimGive, startGive, stepGive, passBall } from "./eyes/give.js";
import { reachOut, keptOut, stayOn, leanAfter } from "../mesh/meet.js";
import { createTrack } from "../turn/track.js";
import { createRoom, clearRoom, meets, roomFor } from "./eyes/ball-size-room.js";

const HOLDS = new Set(["pocket", "load", "carry", "ride"]);
const AFTER = new Set(["throw", "flip", "ride", "stand", "run", "backpedal", "shuffle", "wait"]);
const LOB = { bullet: 0, touch: 0.5, lob: 1 };
const lobOf = (type) => LOB[type] ?? 0;
const KEEP = 0.08; // seconds the socket rides on past the release
const RISE = 0.3; // seconds the hands take to come up into the picture
const FADE = 0.35; // seconds a handover to or from the motion underneath takes

const shovel = (s, id) => { const r = id && s.byId && s.byId[id]; return !!r && r.routeKey === "shovel"; };
// On a tape the finished play's marks lie ahead of the moment shown.
const past = (s, at) => !!at && (!s.tape || typeof at !== "number" || s.t >= at);

const flips = (s) => !!s.throwInfo && !!s.byId && isFlip(s);
const meshed = (d) => !!d.mesh && !!(d.rpo || d.option || d.run);
// When the ball was handed to the back, or -1.
const givenAt = (s) => (!s.throwInfo && (s.run || s.rpoGave) ? (Number.isFinite(s.handoffT) ? s.handoffT : Number.isFinite(s.yacStart) ? s.yacStart : -1) : -1);
// The side a called run is handed off on (runCall in sim/run-game.js).
const runSide = (s) => Math.sign((s.setup && s.setup.runSide) || s.dir || 1) || 1;

// What this layer does now: "ready", "hold", "throw", "flip", "give" or "".
export function modeOf(m, F) {
  const I = m.intent, s = F.play, q = m.it.pose, b = s.ball, k = I.kind;
  if (!I.eyes || !F.eye || !b || m.it.p !== s.qb && m.it.p.id !== (s.qb && s.qb.id)) return "";
  if (I.down || I.rising > 0 || Math.abs(q.fall || 0) > 0.05 || F.ctx.huddle) return "";
  // Spikes and kneels are staged from a camera of their own.
  if (F.frame && F.frame.coach) return "";
  if (F.eye[2] < 1.3 * (F.scale || 1)) return "";
  if (s.phase === "presnap") return k === "qbGun" ? "ready" : "";
  if (s.phase === "live") return b.state === "held" && !s.carrier && HOLDS.has(k) ? "hold" : "";
  const ti = s.throwInfo;
  if (!AFTER.has(k) || s.carrier === m.id || (F.holder && F.holder.id === m.id && b.state === "carried")) return "";
  if (s.phase === "dead" && !F.ctx.replay) return "";
  if (!ti) { const at = givenAt(s); return at >= 0 && s.t >= at - 1e-6 ? "give" : ""; }
  if (!(s.t >= ti.t - 1e-6 && b.T > 0)) return "";
  return flips(s) ? "flip" : "throw";
}

// How far into its windup a taped throw is.
function tapedCock(s, t) {
  const ti = s.throwInfo;
  if (!ti || isFlip(s)) return 0;
  return knownCock(s, ti, t, motionOf(throwDist(s, ti), thrownRun(s, ti), !!ti.hit));
}

// When the ball is pulled out of a timed mesh. A throw called during it
// pulls it at once, and an option kept when he keeps it.
function pullAt(X, s, t) {
  const d = s.drop || {}, ti = s.throwInfo;
  // Kept early, or the back has left his fake.
  if (X.cut < X.out) {
    if (X.kind !== "fake") return X.cut;
    const off = Math.max(X.go, X.cut);
    if (s.tape) return ti ? Math.min(off, Math.max(X.go, Math.min(ti.commandT ?? ti.t, ti.t - PULL))) : off;
    return s.throwQueue ? Math.min(off, Math.max(X.go, s.throwQueue.t0 ?? t)) : off;
  }
  if (s.optionKeep && s.scramble && Number.isFinite(s.scramble.t0)) return Math.min(X.out, s.scramble.t0);
  // Where a throw waits out the ride, the ball stays in it to the end.
  if (X.rides && (s.tape || !s.qbRunner)) return X.out;
  if (s.tape) return ti ? Math.min(X.out, Math.max(X.go, Math.min(ti.commandT ?? ti.t, ti.t - PULL))) : X.out;
  if (s.throwQueue) return Math.min(X.out, Math.max(X.go, s.throwQueue.t0 ?? t));
  if (s.qbRunner || (s.qbPulled && !d.run) || (X.given === false && X.kind !== "fake")) return Math.min(X.out, t);
  return X.out;
}

// How far the ball is held out to the back at `t`, and how far it has
// been fed on toward him. `giving`: the handoff is known to come at `at`.
function rideAt(s, snap, t, giving = -1) {
  const d = s.drop || {}, ti = s.throwInfo;
  if (!meshed(d)) return 0;
  const up = smooth(snap, snap + 0.2, t);
  if (d.run) return up;
  const at = giving >= 0 ? giving : s.tape ? givenAt(s) : -1;
  if (at >= 0) return up;
  if (d.option) {
    const kept = s.optionKeep && s.scramble && Number.isFinite(s.scramble.t0) ? s.scramble.t0 : -1;
    if (s.tape) return up * (kept >= 0 ? 1 - smooth(kept, kept + 0.2, t) : 1 - smooth(d.mesh, d.mesh + 0.2, t));
    return s.qbPulled || s.qbRunner ? 0 : up;
  }
  if (d.shovel) {
    // Pulled out of the mesh in time to gather for the flip.
    const called = s.tape ? (ti ? ti.commandT ?? ti.t : Infinity) : s.throwQueue ? s.throwQueue.t0 ?? t : Infinity;
    const from = Math.min(d.mesh, Math.max(called, snap + 0.1));
    if (!s.tape && s.qbRunner) return 0;
    return up * (1 - smooth(from, from + 0.22, t));
  }
  if (!s.tape && s.qbRunner) return 0;
  const until = s.tape && ti ? Math.min(d.mesh, ti.t - 0.15) : d.mesh;
  if (!s.tape && (s.qbPulled || s.throwQueue)) return 0;
  return up * (1 - smooth(until - 0.1, until + 0.15, t));
}
function feedAt(s, t, giving = -1) {
  const d = s.drop || {};
  if (!meshed(d)) return 0;
  const at = giving >= 0 ? giving : s.tape ? givenAt(s) : -1;
  if (d.run || d.option || d.shovel) return smooth(d.mesh - 0.25, d.mesh, t);
  return at >= 0 ? smooth(at - 0.25, at, t) : 0;
}
// A taped or known shovel: how far gathered and pushed out at `t`.
function gatherAt(snap, called, rel, t) {
  const from = Math.max(snap, Math.min(called, rel - 0.2), rel - 0.6);
  return smooth(from, Math.max(from + 0.12, Math.min(rel - 0.05, from + 0.3)), t);
}
const pushAt = (rel, t) => smooth(rel - 0.16, rel, t);
// Pulled out of a shovel's mesh, the ball is held ready to flip for a while.
function readyAt(s, t) {
  const d = s.drop || {};
  if (!d.shovel || !d.mesh || givenAt(s) >= 0) return 0;
  return smooth(d.mesh, d.shovel, t) * (1 - smooth(d.shovel + 0.8, d.shovel + 1.2, t));
}

export default function create() {
  const V = createView(), K = createFrame();
  const S = { t: 0, snap: 0.3, under: false, set: 0, seed: 0, stride: 0, gait: 0, sway: [0, 0, 0], tuck: 0, guard: 0, cock: 0, down: 0, lob: 0, rise: 1, ride: 0, side: 1, lean: 0, feed: 0, gather: 0, push: 0, aim: 0, broke: -1, bob: 0, rock: 0, roam: 0, drift: 0 };
  const lay = newLayout(), from = newLayout();
  // What the fingers (players/grip.js) and the drawn ball (anim/ball.js)
  // are told.
  const own = { on: [1, 1], fit: [null, null], grow: GROW, show: 0, wait: 0, locked: true };
  const passing = { on: [1, 1], fit: null, grow: 1, share: 0, show: 0, locked: false };
  const G = createSteps(), H = createTurnedEyes();
  const D = createDrop(), Hc = createHitch(), X = createMesh(), turn = createTrack();
  Object.assign(S, { drop: D, hitch: Hc, stroke: true, deep: 0.5, run: 0, hit: false, way: 0, hide: 0, mesh: 0, cross: 0, one: 1, hurry: 0, drive: 0, gives: false, to: 0, toX: 0, toY: 0, early: 0, aside: 0, out: 0 });
  const room = createRoom();
  const Gv = createGive(), let0 = [0, 0, 0], chase = [0, 0, 0];
  let chased = false;
  let pulled = Infinity, due = false;
  let clock = 0;
  let R = null, who = null, mode = "", last = "", w = 0, fresh = true;
  let held = 0, grace = 0, size0 = 0, firm = 0, swung = false, cock0 = 0, wait = 0, off = 0, fromT = 0, heldT = 0, carryOn = false, of = null;
  const vel = [0, 0], kick = [0, 0];

  function reset(m) {
    if (!R || R.sk !== m.sk) R = createRig(m.sk);
    who = m; fresh = true; held = grace = 0; swung = false; S.seed = (m.seed % 100) / 10;
    pulled = Infinity; due = false; S.cross = S.hurry = 0; S.to = S.drive = 0; S.aside = S.out = 0; clearRoom(room); Gv.going = false; Gv.ball = false; own.pass = null;
  }

  // His steps, counted every frame from the snap whether or not he is drawn.
  function tread(F, dt, cut) {
    const s = F.play, q = s && s.qb;
    if (!q || F.ctx.eyes === undefined || F.ctx.eyes === null) return;
    const live = s.phase === "live" && !!s.ball && s.ball.state === "held";
    const vx = live ? q.vx || 0 : 0, vy = live ? q.vy || 0 : 0, sp = Math.hypot(vx, vy);
    const c = Math.cos(V.yaw), n = Math.sin(V.yaw), ahead = vx * c + vy * n, right = vx * n - vy * c;
    if (s.tape || F.tape) { stepsAt(G, s.t, sp, ahead, readDrop(D, s).timed ? D.rate : 0); G.of = null; return; }
    const of = s.offense || s, t = s.phase === "presnap" ? 0 : (s.t || 0) + playLead(F.ctx);
    if (G.of !== of || t < clock - 0.05 || (cut && !F.rewound && t - clock > 0.25)) { resetSteps(G, seedOf(s)); G.of = of; clock = t; }
    const span = live ? Math.max(0, t - clock) : dt;
    clock = Math.max(clock, t);
    if (span > 0) stepSteps(G, sp, ahead, right, live && !s.qbRunner && !!(F.windup || s.throwQueue), span);
  }

  function sense(m, F, dt, cut) {
    const s = F.play, I = m.intent, d = s.drop || {}, ti = s.throwInfo, t = s.phase === "presnap" ? 0 : s.t + playLead(F.ctx);
    S.t = t; S.snap = snapDuration(s); S.under = S.snap <= SNAP_TIME.center;
    S.lean = 0;
    if (t < S.snap + 0.6 && Number.isFinite(s.ballX + s.los) && s.los - I.y > 1) S.lean = clamp(wrap(Math.atan2(s.los - I.y, s.ballX - I.x) - V.face), -0.8, 0.8);
    readDrop(D, s);
    S.set = D.end > 0 && !d.boot ? D.plant : 0;
    readMesh(X, s, mode === "give" ? givenAt(s) : s.tape ? givenAt(s) : -1);
    S.mesh = X.on ? (X.one ? 1 : 2) : 0;
    const broke = s.free && scrambling(s) ? freeSince(s.free) : -1;
    S.broke = broke;
    const ease = (x, to, half) => (cut ? to : x + (to - x) * damp(half, dt));

    // Footwork, in time with the head.
    const sp = I.speed;
    S.gait = ease(S.gait, broke >= 0 ? smooth(0.4, 5, sp) + 0.4 * smooth(4.5, 7.5, sp) : smooth(0.4, 5, sp), 0.08);
    // As strong as the player has set the camera's shake.
    const bob = F.frame && Number.isFinite(F.frame.handBob) ? clamp(F.frame.handBob, 0, 1) : 1;
    const c = Math.cos(V.face), n = Math.sin(V.face);
    // Pocket moves carry a rhythm of their own.
    const moves = s.phase === "live" || mode === "throw";
    hitchAt(Hc, moves ? s.hitches : null, t, V.face, s.beats);
    if (moves && D.timed && D.end > 0 && !D.boot && broke < 0 && !Array.isArray(s.hitches) && !s.scramble) beatsAt(Hc, s.beats, t);
    const gain = broke >= 0 || !D.timed ? 1 : dropGain(sp) * (1 - 0.6 * Hc.on), inDrop = droppingAt(D, t);
    const slow = D.timed && broke < 0 ? lerp(1, slowGain(sp), inDrop) : 1;
    S.stride = G.stride; S.bob = G.bob * bob * gain * slow * lerp(1, D.bob, inDrop); S.rock = G.side * bob * gain * lerp(1, slow, 0.5) * lerp(1, D.rock, inDrop);
    S.way = D.roll * n;
    // Out of a boot fake the ball stays hidden in close for a while.
    S.hide = D.boot && D.after > 0 && !turn.now ? smooth(D.after, D.after + 0.3, t) * (1 - smooth(D.after + 0.8, D.after + 1.3, t)) : 0;
    const left = -I.vx * n + I.vy * c, fwd = I.vx * c + I.vy * n;
    if (cut) { vel[0] = left; vel[1] = fwd; kick[0] = kick[1] = 0; }
    // What the body has not caught up with yet.
    vel[0] = ease(vel[0], left, 0.12); vel[1] = ease(vel[1], fwd, 0.12);
    kick[0] = ease(kick[0], clamp((left - vel[0]) * 0.02, -0.08, 0.08), 0.04);
    kick[1] = ease(kick[1], clamp((fwd - vel[1]) * 0.012, -0.05, 0.05), 0.04);
    S.sway[1] = -Math.abs(kick[1]) * 0.4;
    S.sway[2] = -kick[1];

    const live = s.phase === "live";
    if (live || cut) {
      const tucked = past(s, s.tucked), scr = !!s.scramble && past(s, s.scramble.t0 ?? true);
      // A tape takes any fast move for a run, the drop included.
      const running = broke >= 0 ? freeRunner(s) || (!s.tape && I.kind === "carry") : s.tape ? s.qbRunner && !s.tucked && (I.y > s.los || (I.vy > 2 && t > (D.end || d.setTime || 0))) : s.qbRunner || I.kind === "carry";
      const tuck = live && (tucked || running) ? 1 : 0;
      const guard = live && !tuck && (scr || (!s.tape && s.escapeDir)) ? 1 : broke >= 0 && live && !tuck ? 0.7 * freeRun(sp) : 0;
      const kept = s.tape && s.optionKeep && s.scramble && Number.isFinite(s.scramble.t0) ? s.scramble.t0 : -1;
      if (kept >= 0) S.tuck = live ? smooth(kept, kept + 0.3, t) : 0;
      else if (s.tape && tucked && typeof s.tucked === "number") S.tuck = smooth(s.tucked, s.tucked + 0.3, t);
      else if (broke >= 0 && s.tape && Number.isFinite(s.crossedAt)) S.tuck = live ? smooth(s.crossedAt, s.crossedAt + 0.3, t) : 0;
      // A tape marks no moment he took off, so once tucked there he stays so.
      else if (s.tape && !cut) S.tuck = Math.max(S.tuck, clamp(S.tuck + (tuck * dt) / 0.3, 0, 1));
      else S.tuck = cut ? tuck : clamp(S.tuck + ((tuck ? 1 : -1) * dt) / 0.3, 0, 1);
      S.guard = ease(S.guard, guard, 0.12);
      // Still a passer on the move, faster than a step in the pocket, and
      // which way across the view he goes.
      const pace = broke >= 0 ? Math.max(smooth(3.5, 5, sp), s.tape ? 0 : clamp(s.free.effort || 0, 0, 1)) * freeIn(s, 0.3) : 0;
      const roam = !live || tuck ? 0 : Math.max(pace, broke >= 0 ? (scr ? 1 : 0) : guard);
      // Eased on a tape too while it plays on, so a change of direction
      // doesn't jump. A cut or a seek lands at once.
      S.roam = ease(S.roam, roam, roam > S.roam ? 0.08 : 0.2);
      S.drift = ease(S.drift, clamp(-left / 4, -1, 1), 0.12);
      // The mesh: the ball held out for the back until it is pulled or given.
      let ride = 0, feed = 0;
      if (X.on) {
        if (live) {
          let at = pullAt(X, s, t);
          if (!s.tape) { if (at < X.out) pulled = Math.min(pulled, at); at = Math.min(at, pulled); }
          // A fake he turns his head for is shown by turned.js.
          if (!(X.kind === "fake" && turn.now)) { ride = meshRide(X, t, at); feed = meshFeed(X, Math.min(t, at)); }
          if (X.kind === "fake") ride *= 0.85;
          if (t < X.go || S.ride <= 0.001 || cut) meshSide(s, m, F);
          S.gives = X.kind !== "fake";
          const drive = meshDrive(X, Math.min(t, at));
          S.drive = s.tape || cut || S.ride <= 0.001 ? drive : clamp(drive, S.drive - dt / 0.2, S.drive + dt / 0.15);
          if (t > X.go - 0.1 && (t <= at || cut)) aimAt(s, F, t, dt, cut || S.ride <= 0.001);
          else if (t <= X.go - 0.1) S.to = 0;
        }
        // The plan itself is smooth; only a change of plan is eased.
        S.ride = s.tape || cut ? ride : clamp(ride, S.ride - dt / 0.2, S.ride + dt / 0.15);
        S.feed = s.tape || cut || S.ride <= 0.001 ? feed : clamp(feed, S.feed - dt / 0.2, S.feed + dt / 0.1);
      } else {
        if (live && meshed(d) && (s.tape || d.run || d.option || d.shovel || !s.qbRunner)) {
          ride = rideAt(s, S.snap, t); feed = feedAt(s, t);
          const side = sideOf(s, m, F);
          if (side !== null) S.side = d.run || s.tape ? side : ease(S.side, side, 0.15);
        }
        S.ride = s.tape ? ride : ease(S.ride, ride, 0.05);
        S.feed = s.tape ? feed : ease(S.feed, feed, 0.05);
      }
    }
    // Out of the pocket the ball goes the way he runs (S.drift).
    const lagging = 1 - S.roam;
    S.sway[0] = clamp(-kick[0] * (0.4 + 0.6 * lagging) - left * 0.008 * lagging - V.turn * 0.012, -0.12, 0.12);
    if (!live) { if (cut) S.gather = S.push = S.aim = 0; return; }

    // The shovel, gathered and pushed out.
    if (s.tape) {
      if (flips(s)) {
        S.gather = Math.max(readyAt(s, t), gatherAt(S.snap, ti.commandT ?? ti.t, ti.t, t)); S.push = pushAt(ti.t, t); S.aim = aimAcross(s.ball);
      } else { S.gather = readyAt(s, t); S.push = S.aim = 0; }
    } else {
      if (cut) { S.gather = S.push = S.aim = 0; wait = 0; }
      const q = s.throwQueue, id = q ? (shovel(s, q.id) ? q.id : null) : F.windup && !s.qbRunner && shovel(s, F.windup.id) ? F.windup.id : null;
      if (id) {
        wait = 0.05;
        if (t >= S.snap - 0.02 && t >= heldUntil(s)) {
          S.gather = Math.min(1, S.gather + dt / 0.22);
          const rel = q && Number.isFinite(q.releaseT) ? q.releaseT : Math.max(d.shovel || 0, (q ? q.t0 ?? t : t) + 0.12);
          S.push = Math.max(S.push, Math.min(S.push + dt / 0.12, q ? pushAt(rel, t) : 0));
        }
        for (const it of F.items || []) if (it.p.id === id) {
          const x = it.x - I.x, y = it.y - I.y;
          const a = clamp(Math.atan2(x * n - y * c, Math.max(0.5, x * c + y * n)) * 1.5, -1, 1);
          S.aim = S.gather <= 0.1 ? a : ease(S.aim, a, 0.08);
          break;
        }
      } else if (wait > 0) wait -= dt;
      else {
        const ready = s.qbPulled && !s.qbRunner ? readyAt(s, t) : 0;
        S.gather = Math.max(ready, S.gather - dt / 0.28); S.push = Math.max(0, S.push - dt / 0.2);
        S.aim = ease(S.aim, 0, 0.15);
      }
    }

    // Windup.
    if (s.tape) {
      S.cock = tapedCock(s, t); S.down = 0; S.hurry = 0;
      S.lob = s.throwInfo ? lobOf(s.throwInfo.type) : 0;
      if (ti) known(s, ti);
      return;
    }
    if (cut) { S.cock = 0; S.down = 0; S.lob = 0; held = grace = 0; S.deep = 0.5; S.run = 0; S.hit = false; S.hurry = 0; }
    due = false;
    const q = s.throwQueue && !shovel(s, s.throwQueue.id) ? s.throwQueue : null, W = F.windup && !shovel(s, F.windup.id) && !s.qbRunner ? F.windup : null;
    if (q || W) {
      held += dt; grace = 0.05;
      // Taken up again on the way down, the off hand goes back the way it came.
      if (S.cock >= S.down) S.down = 0;
      // A click is a tenth of a second; held on, it becomes a lob.
      const want = q ? lobOf(q.throwType || q.type2) : W.lob ? 1 : smooth(0.13, 0.26, held);
      S.lob = S.cock < 0.05 ? want : ease(S.lob, want, 0.04);
      // How far it will go and whether he is on the run.
      const id = q ? q.id : W.id;
      let far = 20;
      for (const it of F.items || []) if (it.p.id === id) { far = Math.hypot(it.x - I.x, it.y - I.y) + 3; break; }
      const run = d.boot || broke >= 0 || s.scramble || s.escapeDir || s.platform === "moving" ? runOf(sp) : 0;
      S.deep = S.cock < 0.05 ? depthOf(far) : ease(S.deep, depthOf(far), 0.08);
      S.run = S.cock < 0.05 ? run : ease(S.run, run, 0.08);
      S.hit = false;
      // Not before the snap is in his hands, nor out of an RPO's ride.
      if (t >= S.snap - 0.02 && t >= heldUntil(s)) {
        // Counted from the frame before, so full cock falls on the frame
        // the swing begins and the ball never stands still there.
        const left = q ? queuedAt(s) + RELEASE - swingOf(RELEASE) - t + dt : NaN, span = motionOf(far, run);
        // Called with no hold before it, the off hand takes a shorter way.
        if (S.cock < PART) S.hurry = q ? hurryOf(left, S.cock, span) : 0;
        S.cock = liveCock(S.cock, left, span, HELD, dt);
        due = left <= 0.08;
      }
    } else if (grace > 0) {
      // The throw may land a tick after the hold ends; the hands go on.
      grace -= dt;
      if (grace > 0.03 && t >= S.snap - 0.02) S.cock = liveCock(S.cock, NaN, motionOf(20, S.run), HELD, dt);
    }
    else {
      // Let down from a hold, the off hand comes straight back to the ball.
      held = 0;
      // Once thrown, the swing keeps leaving from where it began.
      if (mode === "hold" && !S.down) S.down = S.cock;
      S.cock = Math.max(0, S.cock - dt / 0.45);
      if (!S.cock && mode === "hold") S.down = 0;
    }
  }

  function known(s, ti) { S.deep = depthOf(throwDist(s, ti)); S.run = thrownRun(s, ti); S.hit = !!ti.hit; }

  function backOf(s, F) {
    const id = X.rb ?? s.carrier ?? (s.byRole && s.byRole.rb ? s.byRole.rb.id : null);
    for (const it of F.items || []) if (it.p.id === id) return it;
    return null;
  }
  const posed = (F, it) => (it && F.last ? F.last(it.p.id) : null);
  // Aims the reach at where the back will take the ball.
  function aimAt(s, F, t, dt, now) {
    const it = backOf(s, F), wide = Math.min(1, V.aspect / (16 / 9));
    const reach = (X.one ? 1.05 : 0.9) * wide;
    aimGive(Gv, V, it, X.t - t, S.side, Math.min(1, Math.abs(S.cross) * 1.5), F.scale || 1, reach, X.planned && (X.kind === "handoff" || X.reads || X.way) ? X : null, X.reads);
    const w = Gv.w * (X.kind === "fake" ? 0.7 : 1);
    // Dropping away under center, the camera leaves a fake lower than aimed.
    if (X.kind === "fake" && S.under) Gv.y += 0.1;
    // Meeting a back who crosses in front, it is out early to ride with him.
    S.early = now || S.to <= 0.001 ? Gv.front : clamp(Gv.front, S.early - dt / 0.3, S.early + dt / 0.3);
    if (now || S.to <= 0.001) { S.to = w; S.toX = Gv.x; S.toY = Gv.y; return; }
    const most = 4 * dt;
    S.to = clamp(w, S.to - dt / 0.2, S.to + dt / 0.2);
    // Once well on its way out it is not drawn back in.
    if (w > 0 && Math.abs(S.cross) < 0.3 && S.drive > 0.3 && Math.sign(Gv.x) === Math.sign(S.toX) && Math.abs(Gv.x) < Math.abs(S.toX)) Gv.x = S.toX;
    if (w > 0) { S.toX = clamp(Gv.x, S.toX - most, S.toX + most); S.toY = clamp(Gv.y, S.toY - most, S.toY + most); }
  }
  // Slides the hold clear of a back who meets it in front of the eye.
  function makeRoom(m, F, dt, now) {
    const it = X.on && S.mesh === 2 && !F.play.tape ? backOf(F.play, F) : null, man = posed(F, it);
    if (!meets(man) && !S.aside && !S.out) return;
    S.aside = S.out = 0;
    if (meets(man)) carry(K, S, lay);
    roomFor(room, lay.c, man, { toView: (p) => toView(m, p), k: 1 / m.frame.k, scale: F.scale || 1, size: K.size, L: K.L, far: K.far, dt, now });
    S.aside = room.x; S.out = room.out.x;
  }
  // World to view space and back.
  const toView = (m, p) => { const x = (p[0] - V.at[0]) / m.frame.k, y = (p[1] - V.at[1]) / m.frame.k, c = Math.cos(V.face), n = Math.sin(V.face); return [-x * n + y * c, (p[2] - V.at[2]) / m.frame.k, x * c + y * n]; };

  // The side of a timed mesh, toward where the exchange is planned, and
  // S.cross, the way the back crosses in front of him. Fixed before the
  // reach begins, from what is planned, so a tape lands on the same.
  function meshSide(s, m, F) {
    const I = m.intent, c = Math.cos(V.face), n = Math.sin(V.face), d = s.drop || {};
    let back = null;
    for (const it of F.items || []) if (X.rb !== null ? it.p.id === X.rb : it.p.routeKey === "mesh") { back = it; break; }
    const p = back ? back.p : (X.rb !== null && s.byId && s.byId[X.rb]) || (s.byRole && s.byRole.rb) || null;
    const home = p && p.home && Number.isFinite(p.home.x) ? p.home : null;
    S.cross = 0;
    let side;
    if (!Number.isFinite(X.x + X.y)) {
      side = sideOf(s, m, F);
      if (side === null) side = X.kind === "fake" ? fakeSide(s, p) * n : home && Number.isFinite(s.ballX) ? clamp((home.x - s.ballX) * n * 1.5, -1, 1) : back ? clamp(((back.x - I.x) * n - (back.y - I.y) * c) * 1.5, -1, 1) : S.side;
    } else {
      // Measured from where he will be then, when his path is told.
      let qx = I.x, qy = I.y;
      const P = s.dropPath;
      if (X.planned) { qx = X.qx; qy = X.qy; }
      else if (Array.isArray(P) && P.length && P[0]) {
        let a = P[0], b = P[0];
        for (let i = 0; i < P.length; i++) { b = P[i] || a; if (b.t >= X.t) break; a = b; }
        const k = b.t > a.t ? clamp((X.t - a.t) / (b.t - a.t), 0, 1) : 1;
        if (Number.isFinite(a.x + b.x + a.y + b.y)) { qx = lerp(a.x, b.x, k); qy = lerp(a.y, b.y, k); }
      } else if (s.qbStart && Number.isFinite(s.qbStart.x + s.qbStart.y)) {
        qx = s.qbStart.x; qy = S.under ? Math.min(s.qbStart.y, X.y) : s.qbStart.y;
      }
      const dx = X.x - qx, dy = X.y - qy;
      let r = dx * n - dy * c;
      if (X.way && X.planned) {
        // A laid fake meets a crossing back on the side he comes from
        // and otherwise goes out the way the run is faked.
        if (X.crosses) {
          S.cross = clamp(X.way * n * 1.4, -1, 1); r -= 0.3 * S.cross;
          side = clamp(r * 1.4, -1, 1);
        } else side = clamp(X.way * n * Math.max(r * X.way * n, 0.7) * 1.4, -1, 1);
      } else if (X.kind === "fake" && Math.abs(r) < 0.3) {
        // Planned where he himself will stand, it goes out the way the
        // back comes by. The stand-in hands (under/hands.js) choose alike.
        const from = s.qbStart || I, off = X.x - from.x;
        const way = Math.abs(off) > 0.25 ? Math.sign(off) : fakeSide(s, p);
        r = 0.7 * way * n;
        side = clamp(r * 1.4, -1, 1);
      } else {
        if (X.crosses !== null && Number.isFinite(X.head)) {
          const go = Math.cos(X.head) * n - Math.sin(X.head) * c;
          if (X.crosses && !X.one && Math.abs(go) > 0.2) { S.cross = clamp(go * 1.4, -1, 1); r -= 0.3 * S.cross; }
        } else if (home && !X.one) {
          const go = (X.x - home.x) * n - (X.y - (home.y ?? X.y)) * c;
          // Crossing in front, the ball meets him on the side he comes from.
          if (Math.abs(go) > 0.8) { S.cross = clamp(go / 1.5, -1, 1); r -= 0.3 * S.cross; }
        }
        side = Math.abs(r) < 0.15 && !S.cross ? sideOf(s, m, F) ?? clamp(runSide(s) * n, -1, 1) * (d.run || X.one ? 1 : 0.5) : clamp(r * 1.4, -1, 1);
      }
    }
    S.side = side; S.one = side < -0.2 ? 0 : 1;
  }

  // Which side of the view the back takes the ball on, -1 left to 1 right.
  function sideOf(s, m, F) {
    const I = m.intent, d = s.drop || {}, c = Math.cos(V.face), n = Math.sin(V.face);
    // On a called run he comes from behind to a spot beside him.
    if (d.run) return clamp(runSide(s) * 0.7 * n * 1.5, -1, 1);
    if (d.option && s.readSide) return clamp(s.readSide * n * 1.5, -1, 1);
    let back = null;
    for (const it of F.items || []) if (it.p.routeKey === "mesh") { back = it; break; }
    // Otherwise he stays on the side he lined up on, which a tape can
    // tell at any moment.
    const p = back ? back.p : s.byRole && s.byRole.rb, home = p && p.routeKey === "mesh" && p.home ? p.home.x - s.ballX : 0;
    if (Math.abs(home) > 0.5 && (s.tape || s.phase !== "live" || !back)) return clamp((home * n - 0.3 * c) * 1.5, -1, 1);
    return back ? clamp(((back.x - I.x) * n - (back.y - I.y) * c) * 1.5, -1, 1) : null;
  }
  // Which way across the view a flip goes.
  function aimAcross(b) {
    if (!b.from || !b.target) return 0;
    const x = b.target.x - b.from.x, y = b.target.y - b.from.y, c = Math.cos(V.face), n = Math.sin(V.face);
    return clamp(Math.atan2(x * n - y * c, Math.max(0.5, x * c + y * n)) * 1.5, -1, 1);
  }

  function build(m, F, dt, size, cut) {
    const s = F.play, b = s.ball, f = fitOf(m.sk);
    const ti = s.throwInfo, lag = releaseLag(b);
    const push = mode === "flip" || mode === "give", gone = push || mode === "throw";
    const left = mode === "give" ? givenAt(s) : ti ? (Number.isFinite(b.releaseT) ? b.releaseT : ti.t) : 0;
    const since = gone ? Math.max(0, s.t - left + playLead(F.ctx)) : -1;
    if (!gone) size0 = size * GROW;
    else if (cut || !size0) size0 = (size / flight(F, b, since)) * GROW;
    const T = mode === "throw" ? strokeOf(lobOf(ti.type), depthOf(throwDist(s, ti)), thrownRun(s, ti), !!ti.hit) : strokeOf(0);
    const fold = mode === "give" && readMesh(X, s, left).on ? foldFor(s, left) : 0, after = push ? pushLength(mode, fold) : 0;
    // Nothing of the last snap's throw or handoff carries over to the
    // next, which may come without a cut. Left over, a windup would hold
    // the hands up in the picture before the snap.
    if (mode === "ready") {
      S.cock = S.down = S.lob = S.gather = S.push = S.aim = S.tuck = S.guard = S.ride = S.feed = S.roam = S.drift = 0;
      held = grace = wait = 0; pulled = Infinity; due = false; S.to = S.drive = 0; S.aside = S.out = 0; clearRoom(room); Gv.going = false; Gv.ball = null; S.cross = S.run = S.hide = S.hurry = 0; S.hit = false;
    }
    // Through the snap and the throw the hands keep close to the picture.
    const want = mode === "throw" ? 1 - smooth(lag + throwLength(T), lag + throwLength(T) + 0.4, since)
      : push ? 1 - smooth(after, after + 0.4, since)
      : Math.max(S.cock, S.gather, mode === "hold" ? 1 - smooth(0, 0.4, s.t - snapDuration(s)) : 0);
    firm = cut ? want : lerp(firm, want, damp(0.05, dt));
    H.before(V, dt, cut);
    followView(V, dt, cut, firm);
    sense(m, F, dt, cut);
    H.after(V, S, F, dt, cut, firm, !gone);
    frameFor(K, V, f, size0);

    let on = false;
    lay.low = 0; lay.out = 0; lay.show = 0; lay.wait = 0; lay.close = 0;
    if (!gone) {
      swung = false; own.pass = null; Gv.going = false;
      S.rise = Math.min(1, S.rise + dt / RISE);
      makeRoom(m, F, dt, cut);
      carry(K, S, lay);
      const met = X.on && S.mesh === 2 ? posed(F, backOf(s, F)) : null;
      if (met && met.meet) reachOut(met.meet, lay, toView(m, met.meet.at), K.L, dt);
      heldT = S.t;
      on = mode === "hold";
    } else if (push) {
      const at = mode === "give" ? left : ti.t;
      if (!swung) {
        const known = cut || s.tape;
        if (known) { S.aside = S.out = 0; clearRoom(room); }
        cock0 = known ? 0 : S.cock;
        fromT = known ? at : heldT;
        if (known) {
          S.tuck = S.guard = S.roam = 0; S.rise = 1;
          const g = mode === "give" ? at : -1;
          if (X.on) {
            const pull = mode === "give" ? Infinity : pullAt(X, s, at);
            S.ride = meshRide(X, at, pull); S.feed = meshFeed(X, Math.min(at, pull));
            meshSide(s, m, F);
            S.gives = X.kind !== "fake"; S.drive = meshDrive(X, Math.min(at, pull));
            aimAt(s, F, at, dt, true);
          } else {
            S.ride = rideAt(s, S.snap, at, g); S.feed = feedAt(s, at, g);
            const side = sideOf(s, m, F);
            if (side !== null) S.side = side;
          }
          S.gather = mode === "flip" ? Math.max(readyAt(s, ti.t), gatherAt(S.snap, ti.commandT ?? ti.t, ti.t, ti.t)) : 0;
          S.push = mode === "flip" ? 1 : 0;
          S.aim = mode === "flip" ? aimAcross(b) : 0;
        }
        off = mode === "flip" ? 0.5 * (S.aim || aimAcross(b)) : 0.7 * S.side * Math.max(0.5, S.ride) + (fold ? 0.25 * S.cross * S.feed : 0);
        swung = true;
        Gv.going = false; Gv.ball = null; own.pass = null; chased = false;
        if (fold > 0 && !cut) {
          const it = backOf(s, F);
          startGive(Gv, V, it, posed(F, it), let0, F.scale || 1, m.intent.vx || 0, m.intent.vy || 0);
          if (Gv.going) own.pass = pass;
        }
      }
      if (since < after + 0.3) {
        const now = S.t; S.t = fromT; S.cock = cock0;
        carry(K, S, from);
        S.t = now;
        if (Gv.going && Gv.met) keptOut(Gv.met, from, K.L);
        let after2 = null;
        if (Gv.going) {
          // The hands go on with the ball for a moment, as far as they reach.
          const it = backOf(s, F), p = toView(m, stepGive(Gv, V, it, posed(F, it), dt));
          const keep = lerp(0.1, 0.03, Gv.rush), hold = chased ? 1 - smooth(keep, keep + 0.05, since) : 1;
          if (Gv.met) { stayOn(chase, p, from.c, K.L, since, dt, chased); chased = true; }
          else if (hold > 0) {
            const d = [p[0] - from.c[0], Math.min(0, p[1] - from.c[1]), Math.min(p[2] - from.c[2], 0.2 * K.L)], l = Math.hypot(d[0], d[1], d[2]), cap = 0.5 * K.L;
            const g = l > 1e-5 ? (cap * Math.tanh(l / cap)) / l : 0, most = 4.5 * K.L * dt * hold;
            for (let i = 0; i < 3; i++) { const was = chased ? chase[i] : 0; chase[i] = clamp(d[i] * g, was - most, was + most); }
            chased = true;
          }
          after2 = chase;
        }
        pushing(K, mode, from, since, off, lay, fold, after2, after2 ? Gv.rush : 0);
        if (after2 && Gv.met) leanAfter(lay, after2, K.L, since);
      } else resting(K, S, lay);
      // Looking down after the runner, the dropped hands stay under the picture.
      const low = smooth(0.1, 0.5, V.tilt - V.pitch) * smooth(after * 0.6, after + 0.3, since);
      if (low > 0) sink(K, lay, low);
    } else {
      if (!swung) {
        cock0 = cut || s.tape ? (s.tape ? 1 : 0) : S.cock;
        // The last step of a takeback fitted to this moment.
        if (due && !cut && !s.tape && cock0 > 0) cock0 = Math.min(1, cock0 + Math.max(dt, since) / QUICKEST);
        due = false;
        // A lob hurried into a bullet leaves from the lob's cock.
        if (cut || s.tape || S.cock <= 0) { S.lob = lobOf(ti.type); known(s, ti); }
        if (cut) H.clear(S);
        if (s.tape || cut) { S.aside = S.out = 0; clearRoom(room); }
        if (s.tape || cut) { S.hurry = 0; S.tuck = 0; S.guard = 0; S.ride = 0; S.gather = 0; S.roam = 0; }
        swung = true;
      }
      const end = lag + throwLength(T) + 0.3;
      if (since < end) {
        // The layout the swing left, framed as the picture is now.
        const now = S.t; S.t = ti.t; S.cock = cock0;
        carry(K, S, from);
        S.t = now;
        throwing(K, T, from, cock0, since, lag, aimOf(b, T), lay);
      } else resting(K, S, lay);
      on = since < lag + KEEP;
    }
    if (w < 1) sink(K, lay, 1 - smooth(0, 1, w));
    lay.floor = K.floor;
    // A guessed camera may sit a little lower than the eye.
    lay.pad = V.seen ? 0.2 : 0.45;
    // Hands reaching out after a ball draw the pads toward the picture.
    if (push) lay.pad += 0.3 * smooth(0, 0.15, since);
    const O = toLocal(m.frame, V.at);
    solve(R, lay, size0, O, wrap(V.face - m.frame.face), wrap(V.trunk - V.face), m.pose, m.fk, on);
    if (mode === "throw" || mode === "flip") followThrough(R, lay, K, V, s, mode, since, lag, O, wrap(V.face - m.frame.face), on, w, T, from, cock0);
    if (!gone) { const w0 = toWorld(m.frame, R.c); let0[0] = w0[0]; let0[1] = w0[1]; let0[2] = w0[2]; }
    for (let i = 0; i < 2; i++) { own.on[i] = lay.hands[i].on; own.fit[i] = lay.hands[i].fit; }
    own.on[0] = Math.max(own.on[0], lay.close);
    own.show = lay.show; own.wait = lay.wait; own.loose = mode === "throw" && lay.loose > 0;
    return on;
  }

  const pass = (c, h) => { try { passBall(Gv, c, h); } catch { Gv.ball = null; } };

  // The way the ball flies, kept near the authored line.
  function aimOf(b, T) {
    const own = norm(T.let.nose);
    if (!b.from || !b.target || !(b.T > 0)) return own;
    const dx = b.target.x - b.from.x, dy = b.target.y - b.from.y, face = H.face(V), c = Math.cos(face), n = Math.sin(face);
    const v = norm([-dx * n + dy * c, (b.vz0 || 0) * b.T, dx * c + dy * n], own);
    return norm(mix(own, v, 0.6), own);
  }

  return {
    frame(F, dt, cut) {
      trackView(V, F, cut, dt); H.frame(V, F, S, dt);
      if (F.tape || F.ctx.replay) turn.reset(); else turn.step(F.frame, F.play, dt);
      tread(F, dt, cut); H.counted(V);
    },
    intent(m, F, dt, cut) {
      if (!m.intent.eyes) return;
      // A camera standing off behind him sees the body as others do.
      const next = V.outside ? "" : modeOf(m, F), s = F.play;
      // A handoff called between two ticks can step the clock back a hair.
      carryOn = !!cut && !!F.rewound && !s.tape && !(F.frame && F.frame.cut) && who === m && !fresh && w >= 1 &&
        last === "hold" && next === "give" && of === s.offense && Math.abs(s.t - heldT) < 0.06;
      if (carryOn) cut = false;
      if (cut || who !== m) reset(m);
      of = s.offense; mode = next;
      if (cut) { S.rise = V.away && mode === "hold" && F.play.t > snapDuration(F.play) ? 0 : 1; V.away = false; }
      if (mode || w > 0) m.layer = "eyes";
      if (m.grip) m.grip.eyes = null;
    },
    hold(m, F, dt, size, below) {
      if (!m.intent.eyes || who !== m) return false;
      const cut = fresh || (m.cut && !carryOn);
      if (!mode && (cut || w <= 0)) { w = 0; fresh = true; return false; }
      if (!V.seen) guessView(V, m, F, dt, cut);
      if (cut) {
        // Taking over from the motion underneath, the body blends across
        // below the picture and the hands come up after.
        w = m.cut ? 1 : 1e-3 + dt / FADE;
        if (!m.cut) S.rise = 1;
      } else w = clamp(w + ((mode ? 1 : -1) * dt) / FADE, 0, 1);
      if (w <= 0) { fresh = true; return false; }
      const was = mode;
      if (!mode) {
        mode = last;
        // What it was letting go of is no longer there to follow.
        if (mode === "give" ? givenAt(F.play) < 0 : (mode === "flip" || mode === "throw") && !F.play.throwInfo) { w = 0; fresh = true; return false; }
      }
      const on = build(m, F, dt, size, cut);
      last = mode; mode = was;
      fresh = false;
      const g = m.grip;
      if (w >= 1) {
        copy(m.pose, R.pose);
        m.fk.gq.set(R.fk.gq); m.fk.gp.set(R.fk.gp);
        stepGrip(g, "eyes", on ? 1 : 0, S.tuck > 0.5 || mode === "throw" ? 0 : 1, dt, true);
        g.on = on ? 1 : 0; g.eyes = own;
        return true;
      }
      // Handing over, once the hands have sunk out of sight.
      const e = smooth(0, 0.75, w);
      passing.grow = lerp(1, GROW, e); passing.share = e; g.eyes = passing;
      below();
      const had = g.on > 0, c0 = P(m.fk, B.socket_ball), q0 = Q(m.fk, B.socket_ball);
      blend(m.pose, m.pose, R.pose, e);
      fkOf(m.sk, m.pose, m.fk);
      if (had) setSocket(m.sk, m.pose, m.fk, mix(c0, R.c, e), qs(q0, R.q, e), 1);
      else if (on && was) { setSocket(m.sk, m.pose, m.fk, R.c, R.q, 1); g.on = 1; }
      return true;
    },
  };
}

// How much larger than in his hand the game asks for a ball in flight
// (flightScale in fp/js/view.js), for a cut straight into a throw.
function flight(F, b, since) {
  if (!(b.T > 0) || b.state !== "air") return 1;
  const ramp = Math.min(0.25, b.T / 3), k = 1 + 0.5 * smooth(0, 1, since / ramp) * smooth(0, 1, (b.T - since) / ramp);
  return Math.abs(k - F.ballK) < 0.02 ? k : 1;
}
