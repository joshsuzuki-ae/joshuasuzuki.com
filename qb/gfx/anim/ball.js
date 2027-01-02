// The football in the new renderer. Reads the play and the posed bodies
// and decides where the ball is, how large, and how it turns in every
// stage: on the spot, the snap, in the hands, the release, the flight,
// the catch and loose on the turf. Each stage lives in ../football/
// (see stage.js there); this file picks one and joins them up.
import { ballHeightAt } from "../../js/sim/ball.js";
import { isFlip, deadBall, releaseLag, catchBent, catchEased, drawnFlight, takerOf, ballHolder, downedWith, wonBy, whoFalls } from "../../js/gameday/motion.js";
import { centerSpot, snapBall, snapDuration, SNAP_TIME } from "../../js/gameday/ball.js";
import { clamp, smooth, length, mix, along, pose as poseOf } from "../football/flight.js";
import { steadyPose, flightPose, rateAt, blurFor } from "../football/spiral.js";
import { createSettle, floorSize, viewFrame } from "../football/handling.js";
import { restHeight } from "../football/loose.js";
import { LENGTH, SET, FLAT, TINTS, bindGame, gapOf, hasArc, arcOf, styleFor, plainPose } from "../football/stage.js";
import { EYES_BALL } from "../football/ball-size.js";
import { createCenterSnap } from "../football/snap-center.js";
import { createHands } from "../football/hands.js";
import { turningSettle } from "../football/snap-turn.js";
import { createCatch } from "../football/catch.js";
import { createExchange } from "../football/exchange.js";
import { createFumble } from "../football/fumble.js";
import { createLoose } from "../football/loose-stage.js";
import { deflectCatch, deflectLoose } from "./layers/deflect/ball.js";
import { createKicks } from "../football/kick.js";
import { createBallLook, loadBallLook } from "../football/look.js";
import { progressed } from "../render/progress.js";
import { weatherInputs } from "../weather/inputs.js";

bindGame({ ballHeightAt, isFlip, releaseLag, deadBall, snapDuration, catchBent, catchEased, drawnFlight, takerOf, ballHolder, downedWith, wonBy, whoFalls, centerSpot, snapBall });

// First Person's word on a replay it is about to draw. `state` is the
// finished snap, `outcome` its result (null when nothing is replayed) and
// `loop` the looping replay, or null on the teach tape.
export function createReplayed(fumble) {
  let of = null, told = null, held = null;
  return {
    tell(state, outcome, loop) {
      of = outcome ? state.offense : null;
      told = outcome || null;
      if (!told || !loop || !(loop.hold > 0)) { held = null; return; }
      if (held === loop) return;
      held = loop;
      const more = fumble.hold ? fumble.hold(told, loop.hold, state) : 0;
      if (more > loop.hold) loop.hold = Math.min(more, 3);
    },
    // The result of the play `f` replays, or undefined.
    of: (f) => (told && f.replay && f.tape && f.state && f.state.offense === of ? told : undefined),
  };
}

// The view as plain numbers.
export function viewOf(camera, pxH = 720) {
  const e = camera.matrixWorld.elements, p = camera.position;
  const half = Math.tan(((camera.fov || 60) * Math.PI) / 360);
  return { at: [p.x, p.y, p.z], ...viewFrame([-e[8], -e[9], -e[10]]), half, perYard: pxH / (2 * half), pxH };
}

// The motion without any drawing.
// step(f, d, view) -> { at, pose, size, stage, flying, snapping, rate,
//   smear, vel, far, eyes, grip, dirt, trail } or null when hidden.
// f: the frame. d: what core.update(f) returned. view: viewOf().
export function createBallMotion({ eyesBall = EYES_BALL, kicks = createKicks() } = {}) {
  const settle = turningSettle(createSettle());
  const center = createCenterSnap(), hands = createHands(), catching = deflectCatch(createCatch()), swap = createExchange(), fumble = createFumble(), loose = deflectLoose(createLoose());
  const replayed = createReplayed(fumble);
  let now = 0, last = null, play = null, clockWas = 0, preWas = false, tapeWas = false, stepWas = 1 / 60;
  let spot = null, shot = null, came = null;
  let fromEyes = false, dirt = 0;

  const drop = () => { center.reset(); hands.clear(); catching.reset(); swap.reset(); fumble.reset(); loose.reset(); shot = came = null; };
  const reset = () => { settle.cancel(); hands.reset(); drop(); };

  function step(f, d, view) {
    const { play: s, ctx, info, holder, lead } = d, b = s.ball;
    if (!b) return hide();
    const id = s.offense || s, tape = !!d.tape;
    // (A staged spike copies the state before it, tail and all.)
    const staged = !tape && !!ctx.replay && !s.result && !s.throwInfo && !!s.qb;
    const tail = staged && !hasArc(b) ? null : s.incompleteTail || null;
    const deadFor = ctx.replay ? 0 : ctx.deadFor || 0;
    const clock = (s.t || 0) + (d.loose ? deadFor : lead);
    const same = play === id;
    const jump = clock - clockWas;
    const pre = s.phase === "presnap";
    const moved = pre ? 0 : preWas ? clock : jump;
    const other = !same || !!d.rewound || (tape !== tapeWas && !(tapeWas && d.loose)) || moved < -0.05;
    const broken = other || moved > 0.3;
    const fresh = broken || d.cut || !last;
    let dt = broken ? 0 : d.dt || 0;
    if (!broken && !dt && tape && d.shift > 0) dt = Math.min(0.25, d.shift);
    if (broken) {
      // A stalled frame partway through a throw keeps that throw's path.
      const keep = !other && shot && shot.path && b.state === "air" ? shot : null;
      reset();
      if (keep) shot = keep;
      else { dirt = 0; fromEyes = false; }
    }
    else if (fresh) { settle.cancel(); hands.cut(); }
    if (dt > 1e-5) stepWas = dt;
    now += dt;
    play = id; clockWas = clock; preWas = pre; tapeWas = tape;

    const scale = f.scale || 1, ballK = f.ballScale || scale;
    const full = LENGTH * ballK;
    const eyesId = f.eyes === undefined || f.eyes === null ? null : f.eyes;
    const who = holder ? holder.id : null;
    const inEyes = eyesId !== null && who === eyesId;
    const qb = s.qb;
    // Seen from the quarterback's own eyes his grip sets the ball's size
    // and keeps its laces under his fingers (layers/eyes.js).
    const seer = eyesId !== null && qb && eyesId === qb.id && d.men ? d.men.find((m) => m.id === eyesId) : null;
    const seenGrip = seer && seer.layer === "eyes" && seer.grip && seer.grip.eyes ? seer.grip.eyes : null;
    let hi = holder ? info.get(who) || null : null;
    if (seenGrip && inEyes && hi && hi.ballSize) hi = { ...hi, ballSize: hi.ballSize * seenGrip.grow };
    const item = (k) => d.list.find((it) => it.p.id === k) || null;
    const man = (k) => (d.men ? d.men.find((m) => m.id === k) : null) || null;
    const gripOf = (k, h) => { if (!h || !h.ballPose) return 0; const m = man(k); return m && m.grip ? clamp(m.grip.on) : 1; };
    const velOf = (k) => { const it = item(k); if (!it) return [0, 0, 0]; if (it.v) return [it.v[0], it.v[1], 0]; return d.loose ? [0, 0, 0] : [it.p.vx || 0, it.p.vy || 0, 0]; };
    const away = (p) => gapOf(p, view.at);
    // Far balls keep a few more pixels than true perspective leaves them.
    const readable = (size, p, eyes) => floorSize(size, away(p), view.perYard, view.pxH * (eyes ? 0.022 : 0.012), eyes ? 1.9 : 1.3);

    if (s.phase === "presnap") {
      spot = centerSpot(s, info.get("o_C"), ctx.huddle);
      if (last && last.stage !== "spot" && last.stage !== "set") { reset(); dirt = 0; }
      drop();
    } else if (!spot || broken) spot = { x: s.ballX, y: s.los - 0.055, z: 0.15, spotted: false };

    const r = s.result;
    const hiddenQb = !hi && eyesId !== null && !!qb && who === qb.id && eyesId === qb.id && (staged || !f.coach);
    const sn = snapBall(s, spot, hi ? hi.ball : hiddenQb ? view.at : null, lead, { huddle: !!ctx.huddle, qbHeld: holder === qb });
    const el = Math.max(0, (s.t || 0) + lead);

    let out = null, entry = null, stage = "", taking = null;
    const o = { flying: false, snapping: false, rate: 0, vel: null, far: 0, eyes: 0, grip: 0, trail: null };

    if (b.state === "held") fromEyes = inEyes;
    const under = snapDuration(s) <= SNAP_TIME.center;
    const c = { f, d, view, s, b, r, ctx, info, holder, who, hi, qb, eyesId, inEyes, now, dt, lead, el, deadFor, tape, staged, tail, spot, sn, under, hiddenQb, fresh, broken, last, scale, ballK, full, eyesBall, item, man, gripOf, velOf, away, readable, o, dirt, seenGrip };
    const use = (q) => { stage = q.stage; out = q.out; entry = q.entry || null; taking = q.taking || null; };
    c.outcome = f.outcome || replayed.of(f);
    const own = (f.kick ? kicks.step(c) : fumble.before(c)) || (d.underHands ? d.underHands.ball(c, hands) : null) || (hiddenQb && !(sn && sn.kind !== "snap") ? center.unseen(c) : null);
    if (own === "hide") return hide();

    if (own) use(own);
    // ------------------------------------------------------------ before
    else if (sn && sn.kind !== "snap") {
      stage = sn.kind;
      const pose = sn.kind === "spot" ? FLAT : SET;
      out = { at: [sn.x, sn.y, Math.max(sn.z, restHeight(pose.nose, full))], pose, size: full };
      o.grip = sn.kind === "set" ? 0.5 : 0;
      entry = { over: 0.25 };
      const q = under ? center.set(c, { stage, out, entry }) : null;
      if (q) use(q);
    }
    // -------------------------------------------------------------- snap
    else if (sn && hi) use(sn.under ? center.seen(c) : hands.snap(c));
    // -------------------------------------------------------------- loose
    else if (b.state === "dead") {
      if ((r && r.kind !== "incomplete") || !(Math.abs(b.x) < 500 && Math.abs(b.y) < 500)) return hide();
      use(loose.dead(c, shot));
    }
    // ------------------------------------------------------------- flight
    else if (b.state === "air") {
      if (!hasArc(b) && (!Number.isFinite(b.x) || !Number.isFinite(b.y))) return hide();
      if (!hasArc(b) && !staged) {
        stage = "air";
        out = { at: [b.x, b.y, Math.max(0.12, b.z || 0)], pose: plainPose(holder && Number.isFinite(holder.facing) ? holder.facing : Math.PI / 2, inEyes, false), size: full };
      } else if (!hasArc(b)) use(loose.spike(c));
      else {
        o.flying = true;
        const since = clamp(s.t - b.releaseT + lead, 0, b.T);
        const passer = s.throwInfo && qb ? info.get(qb.id) || null : null;
        const flip = !!(s.byId && isFlip(s));
        if (!shot || shot.id !== b.releaseT) {
          const lag = passer && !flip ? releaseLag(b) : 0;
          const seen = !fresh && last.stage.startsWith("hold") && since < lag + 0.1;
          const st = styleFor(s, b, seen ? lag : 0);
          // Joined partway through a throw from his own eyes.
          if (!seen && passer && eyesId === qb.id) fromEyes = true;
          shot = { id: b.releaseT, arc: arcOf(b, scale), lag, st, seen, phase: 0, path: null, bend: [0, 0, 0], eyes: fromEyes, bent: null, wound: false };
          if (!(flip && swap.begin(c, shot, { since, passer, flip }))) hands.begin(c, shot, { since, passer, flip });
          settle.cancel();
        }
        const { arc, lag, st } = shot, span = b.T - lag;
        const eyesThrow = shot.eyes && eyesId !== null && Math.hypot(view.at[0] - b.from.x, view.at[1] - b.from.y) < 4;
        const hand = passer ? passer.ball : shot.gripAt;
        const v0 = arc.vel(0), steady0 = steadyPose(st, v0, 0, span);
        const t = since - lag;
        if (!shot.path && since < lag && hand) use(hands.wind(c, shot, { since, hand, passer, steady0, eyesThrow }));
        else {
          stage = "fly";
          if (!shot.path) {
            const R = { since, hand, passer, steady0, eyesThrow, span };
            const e = flip ? swap.release(c, shot, R) : undefined;
            entry = e === undefined ? hands.release(c, shot, R) : e;
          }
          const bent = !eyesThrow && !flip ? catchBent(s) : null;
          shot.bent = bent ? [bent.dx, bent.dy] : null;
          const left = b.T - since, tt = Math.max(0, t);
          const base = (tt) => {
            const p = shot.path.at(tt);
            if (shot.bent) { const k = clamp((tt - lag) / span); p[0] += shot.bent[0] * k; p[1] += shot.bent[1] * k; }
            return p;
          };
          const tid = b.targetId || (s.throwInfo && s.throwInfo.targetId);
          const thrownAway = !!(b.throwaway || (s.throwInfo && s.throwInfo.throwaway));
          const rh = tid && !thrownAway ? info.get(tid) : null;
          const F = { since, t, tt, span, left, eyesThrow, flip, base, tid, thrownAway, rh, end: base(b.T) };
          const over = catching.aim(c, shot, F);
          const path = (tt) => catching.path(c, shot, F, over, tt);
          shot.end = path(b.T); shot.left = left;
          const at = path(since);
          const v = shot.path.vel(since);
          // The nose keeps mostly to the arc, so leaving from off to one
          // side of it does not swing the ball about.
          const heading = mix(arc.vel(shot.path.arcTime(since)), v, 0.3);
          const size = catching.size(c, shot, F, over, at);
          out = { at, pose: flightPose(st, heading, tt, span, shot.phase), size };
          o.rate = rateAt(st, tt); o.vel = v;
          o.far = smooth(tt / 0.15);
          o.eyes = eyesThrow ? 1 - smooth(tt / 0.1) : 0;
          o.grip = 1 - smooth(tt / 0.05);
          const speed = length(v), inside = (0.2 * size) / Math.max(speed, 1);
          const back = Math.min(st.trail, 2.6 / Math.max(speed, 1), tt - inside);
          const strength = st.strength * smooth(tt / 0.16) * smooth(left / 0.1);
          if (back > 0.005 && strength > 0.02) o.trail = { at: (k) => path(since - inside - back * (1 - k)), strength, tint: TINTS[st.kind] || 0xffffff };
          out = flip ? swap.fly(c, shot, F, out) : hands.fly(c, shot, F, out);
          if (catching.fly) out = catching.fly(c, shot, F, out) || out;
        }
      }
    }
    // --------------------------------------------------------------- held
    else if (hi) {
      if (inEyes && s.phase === "dead" && r && (r.kind === "sack" || r.kind === "scramble")) return hide();
      // `center.back`: keep calling center.after() when the hidden
      // quarterback comes back into view after the ball has gone.
      if (fresh) came = under && !broken && !d.cut && qb && who === qb.id && center.back ? "center" : null;
      const h = hands.hold(c, `hold:${who}`, (to, hv) => {
        came = last.stage === "fly" ? "catch" : last.stage === "snap" ? (under ? "center" : "snap") : "swap";
        if (came === "catch") return catching.arrival(c, shot, to, hv);
        if (came === "center") return center.arrival(c, to, hv);
        if (came === "snap") return hands.arrival(c, to, hv);
        return swap.arrival(c, to, hv);
      });
      if (came === "catch") catching.after(c, h);
      else if (came === "center") center.after(c, h);
      swap.held(c, h);
      if (h.cancel) { settle.cancel(); hands.cancel(); }
      if (fumble.held(c, h)) { settle.cancel(); hands.cancel(); }
      use(h);
    }
    if (!out) return hide();
    dirt = c.dirt;

    // ------------------------------------------------------------ settle
    settle.see(c, stage);
    if (!fresh && stage !== last.stage) {
      settle.cancel();
      if (entry) {
        const hv = entry.hv || [0, 0, 0], ago = entry.ago ?? dt;
        const was = { ...out, at: along(out.at, hv, -ago) };
        settle.start(now - ago, entry.from ? { ...last, at: entry.from } : last, was, entry);
      }
    } else if (!fresh && entry && (entry.again || (entry.place === false && stage.startsWith("hold")))) settle.start(now - dt, last, out, entry);
    let shown = settle.apply(now, out);
    if (taking) shown = { ...shown, pose: taking.pose };
    if (shown.at[2] < 0.5 && !inEyes) shown = { ...shown, at: [shown.at[0], shown.at[1], Math.max(shown.at[2], Math.min(out.at[2], restHeight(shown.pose.nose, shown.size)))] };

    let smear = o.rate ? blurFor(o.rate, dt > 1e-5 ? dt : stepWas) : 0;
    if (o.rate && last && last.smear && last.stage === stage) smear = dt > 1e-5 ? last.smear + (smear - last.smear) * 0.5 : last.smear;
    if (settle.active && stage === "fly") o.trail = null;
    last = { stage, at: shown.at, pose: shown.pose, size: shown.size, rate: o.rate, vel: o.vel, smear, inEyes };
    return { ...o, at: shown.at, pose: poseOf(shown.pose.nose, shown.pose.lace), size: shown.size, stage, smear, dirt, dt };
  }
  function hide() {
    last = null; settle.cancel(); center.hidden(); hands.hidden(); fumble.hidden();
    return null;
  }
  return { step, kicks, replayed: replayed.tell };
}

// Makes the ball's maps and shape ahead of createAnimBall(), in slices.
export const loadAnimBall = () => loadBallLook({ progressed }).catch((err) => { console.warn("[anim] ball maps will be made later:", err); return null; });

// The drawn ball. core: the animation core, for its first-person size.
// data: what loadAnimBall() resolved to, or null.
export function createAnimBall(THREE, { light, aniso = 8, core = null, data = null }) {
  const look = createBallLook(THREE, { light, wx: weatherInputs(light), aniso, data });
  const motion = createBallMotion({ eyesBall: core && core.eyesBall ? core.eyesBall : EYES_BALL });
  const { group, mesh } = look;
  // First Person reaches the Situations kicks through the drawn mesh.
  Object.defineProperty(mesh.userData, "kicks", { value: motion.kicks, configurable: true });
  Object.defineProperty(mesh.userData, "replayed", { value: motion.replayed, configurable: true });
  return {
    group, mesh, look,
    update(f, d, camera, pxH) {
      camera.updateMatrixWorld();
      const o = motion.step(f, d, viewOf(camera, pxH || 720));
      group.visible = !!o;
      if (!o) return null;
      if (mesh.parent) mesh.parent.userData.stage = o.stage;
      const by = o.grip > 0 && d.holder ? d.info.get(d.holder.id) : null;
      look.show({ at: o.at, pose: o.pose, size: o.size, smear: o.smear, vel: o.vel, dt: o.dt, camera, pxH: pxH || 720, far: o.far, eyes: o.eyes, grip: o.grip, dirt: o.dirt, hands: o.hands || (by && by.hands), stage: o.stage, tune: o.tune });
      if (o.trail) look.trail({ at: o.trail.at, size: o.size, camera, strength: o.trail.strength, tint: o.trail.tint, tune: o.trail.tune });
      return { x: o.at[0], y: o.at[1], z: o.at[2], flying: o.flying, snapping: o.snapping };
    },
    setQuality(level) { if (look.setQuality) look.setQuality(level); },
    // For callers that know only how many players are drawn in full.
    setNear(n) { if (look.setQuality) look.setQuality(n >= 8 ? 0 : n >= 5 ? 1 : 2); },
    dispose() { look.dispose(); },
  };
}
