// Route breaks: the gather, the plant and the drive out.
// See index.js for the hooks a layer may have.
//
// This layer only follows which break a receiver is making and how far off
// its plant is. The body itself is shaped inside locomotion (routes/body.js,
// routes/shape.js), so its feet stay locked to the turf.
import { hypot2 } from "../../../js/gameday/hypot.js";
import { clamp, wrap, smooth } from "../locomotion/math.js";
import { createBreakPlan, planBreak, wallBreak, holdHint, owedHint, isThrownTo, detouring, breakDue } from "../route.js";
import { oweHint } from "./loco.js";
import { createKin, trackKin, replayed, measured } from "../sim-read.js";
import { createBreak, beginBreak, dropBreak, STOP, SPEED } from "./routes/body.js";

const KEYS = Object.keys(createBreakPlan());
const copyPlan = (o, p) => { for (let i = 0; i < KEYS.length; i++) o[KEYS[i]] = p[KEYS[i]]; return o; };
const hash = (seed, k) => {
  let h = Math.imul((seed | 0) ^ Math.imul(k + 7, 0x9e3779b1), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

export default function create() {
  const men = new WeakMap(), next = createBreakPlan(), wall = createBreakPlan();
  let qx = 0, qy = 0, seen = false;

  return {
    frame(F) {
      seen = false;
      const s = F.play, L = F.items;
      if (!s.qb || !L) return;
      for (let i = 0; i < L.length; i++) if (L[i].p === s.qb || L[i].p.id === s.qb.id) { qx = L[i].x; qy = L[i].y; seen = true; break; }
    },
    intent(m, F, dt, cut) {
      const p = m.it.p;
      if (p.side !== "O" || !m.anim) return;
      let o = men.get(m);
      if (!o) {
        if (p.pos === "OL" || p.pos === "QB" || (!p.route && !p.breaks)) return;
        o = { B: createBreak(), kin: createKin(), fresh: true, key: -1, lost: 0, held: 0, shown: false, wait: 0, gather: 1, slow: 0, dice: 0, sells: false, fix: 0 };
        men.set(m, o); m.anim.effort.brk = o.B;
      }
      if (cut) { o.fresh = true; o.key = -1; o.wait = 0; dropBreak(o.B); }
      const B = o.B;
      B.calm = false;
      // Locomotion was stopped under him: what it holds next starts clean.
      if (B.live && !m.anim.started && !m.intent.legs) dropBreak(B);
      if (B.live && B.w > 0.3 && !m.layer && m.intent.legs) m.layer = "loco";
      // The older hint is worked out only if it is kept.
      if (m.bend) holdHint(m.bend);
    },
    loco(m, inp, F, dt) {
      const o = men.get(m);
      if (!o) return;
      const keep = follow(o, m, inp, F, dt), H = m.bend;
      if (!H || !H.later) return;
      const T = inp.steer;
      if (H.later === 2) inp.route = owedHint(H, m.it.p, F.play, F.ctx.replay, keep);
      else H.later = 0;
      if (T && T.owed) { if (keep && T.on) oweHint(T, inp.route, m.it.p, F.play); else T.owed = null; }
    },
  };

  // True when the older hints are kept.
  function follow(o, m, inp, F, dt) {
    const B = o.B, I = m.intent, p = m.it.p, s = F.play, a = m.anim;
    const fresh = o.fresh || !a.started;
    o.fresh = false;
    const on = (s.phase === "live" || s.phase === "air") && I.legs && !I.eyes && !m.it.v && !I.ball.on && !I.down && !(m.owned > 0 && !m.over) && !(m.leaving > 0);
    if (!on) {
      if (fresh) dropBreak(B);
      else if (B.live) { B.quit = true; B.face = inp.face; B.chestIn = m.chest; B.lookIn = m.look; }
      o.kin.seen = false;
      return true;
    }
    const K = trackKin(o.kin, p, s, p.vx || 0, p.vy || 0, dt, fresh, F.ctx);
    const braking = K.accel < (measured(s) ? -1.8 : -5);
    o.slow = fresh ? 0 : braking ? o.slow + dt : Math.max(0, o.slow - dt * 0.5);

    // Share of him left by a catch or a hit.
    const C = m.catcher && m.catcher.mode ? m.catcher : null, R = m.reach;
    let share = 1, arms = 1, eyes = 1;
    if (C) {
      if (C.mode === "held") share = 0;
      else {
        const live = C.live ?? 1, body = (C.body || 0) * live, hands = (C.hands || 0) * live;
        share = 1 - smooth(0.15, 0.7, Math.max(body, hands));
        if (C.mode === "go" && !C.lane && C.left >= 0) share = Math.min(share, smooth(0.35, 0.7, C.left));
        // A catch that plants its own feet takes them over.
        if (C.feet && C.feet.kind && C.feet.kind !== "chop") share *= 1 - smooth(0.05, 0.5, C.feet.w || 0);
        arms = 1 - smooth(0.02, 0.3, hands);
        eyes = 1 - smooth(0.05, 0.5, (C.eyes || 0) * live);
      }
    }
    if (R && (R.on || R.took >= 0)) share = 0;
    else if (R && R.open > 0) share *= 1 - smooth(0, 0.5, R.open);
    if (m.owned > 0 && m.took && m.took.kind !== "space" && m.took.kind !== "clear") share *= 1 - smooth(0.2, 0.7, m.mix);
    if (m.layer && m.layer !== "loco" && m.layer !== "stance" && m.layer !== "catch" && m.layer !== "contest") share = 0;
    const H = I.hands;
    if (I.over || H.meet > 0 || H.world > 0 || H.pin > 0) arms = 0;
    if (I.over === "upper") share *= 0.4;

    const replay = replayed(s, F.ctx);
    let N = null;
    o.wait -= dt;
    const going = B.live && !B.quit && !fresh;
    // Past the plant only a new break or a throw matters.
    const past = going && B.tau > 0;
    // A known plan well ahead of its plant is read twenty times a second.
    const rests = going && !past && o.wait > 0 && B.plan.known && B.tau < -0.4 && o.lost === 0 && isThrownTo(p, s) === B.plan.thrown;
    if (past && o.wait > 0) {
      if (B.kind !== SPEED && !B.plan.edge) B.plan.thrown = isThrownTo(p, s);
    } else if (!rests && (B.live || fresh || o.wait <= 0)) {
      N = share > 0.3 || B.live ? planBreak(next, p, s, replay, 1.3, o.slow > 0.08 || (B.live && B.plan.maybe), going ? B.plan.key : -1) : null;
      if (N && N.known && N.until < -0.3 && N.kind !== "stop" && Array.isArray(p.breaks)) {
        const W = wallBreak(wall, p, s, replay, 1.3);
        if (W) N = W;
      }
      if (!N || past) o.wait = 0.08;
      else if (going && N.known && N.key === B.plan.key && N.until > 0.4) o.wait = 0.045;
    }

    // Bending round the quarterback or a lineman.
    const round = !!(p.route && p.route.run && p.route.run.around);
    if (round) B.calm = detouring(p, s, -1, replay) && !breakDue(p, s);

    if (N && (!B.live || B.quit || N.key !== B.plan.key)) {
      const again = N.key === o.key && !fresh;
      // A gentle bend that follows waits until the cut before it has run out.
      const hold = B.kind === STOP ? 0.8 : N.kind === "speed" && B.kind !== SPEED ? 0.75 : 0.3;
      const busy = B.live && !B.quit && !B.done && B.tau < hold && B.tau > -0.5;
      const late = !fresh && N.until < (N.kind === "stop" ? -0.5 : -0.15);
      if (!again && !busy && !late && share > 0.3 && !(fresh && N.until < -1)) {
        copyPlan(B.plan, N);
        B.tau = -N.until; o.dice = (m.seed * 31 + Math.round(N.x * 3) * 131 + Math.round(N.y * 3) * 17) | 0; B.seed = hash(o.dice, N.key); B.share = share;
        beginBreak(B, fresh);
        o.sells = !N.covert && B.kind !== STOP && B.size > 0.7 && N.stem > 7 && hash(o.dice, N.key + 50) < 0.4;
        o.fix = 0;
        o.key = N.key; o.wait = 0; o.lost = 0; o.held = 0; o.shown = false; o.gather = N.maybe && !replay ? 0 : 1;
        N = null;
      }
    }
    if (!B.live) {
      // With every break planned, the older hints have nothing to add.
      if (Array.isArray(p.breaks) && share > 0.3 && !(p.route && p.route.run && p.route.run.left && !replay)) {
        inp.route = null;
        if (inp.steer && inp.steer.on) inp.steer.far = null;
        return false;
      }
      return true;
    }
    const P = B.plan, v = hypot2(p.vx || 0, p.vy || 0);
    B.detour = round && B.tau < 0.1 && detouring(p, s, P.key, replay);
    const aside = B.detour && B.tau < -P.arc - 0.05;

    if (rests) {
      // The correction found at the last reading goes on between readings.
      const d = clamp(o.fix, -2 * dt, 2 * dt); B.tau += d; o.fix -= d;
    } else if (N && N.key === P.key && !B.quit) {
      o.lost = 0;
      const tau = -N.until;
      if (P.known) {
        // The plan may still be corrected.
        if (tau < 0) { const d = clamp(tau - B.tau, -2 * dt, 2 * dt); o.fix = tau - B.tau - d; B.tau += d; P.brake = N.brake; P.vIn = N.vIn; P.vCut = N.vCut; }
        else if (B.tau < 0) B.tau += clamp(tau - B.tau, 0, 3 * dt);
        P.thrown = N.thrown; P.after = N.after; P.settled = N.settled;
      } else {
        if (tau < 0 && B.tau < 0) B.tau += clamp(tau - B.tau, -1.5 * dt, 2 * dt);
        else if (tau >= 0 && B.tau < -0.03) B.tau = Math.min(-0.01, B.tau + 4 * dt);
        if (B.tau < 0) P.vIn = Math.max(P.vIn, v);
        P.thrown = N.thrown;
      }
    } else if (B.tau < -0.12 && B.age > 0) {
      o.lost += dt;
      if (o.lost > 0.12) B.quit = true;
    }
    // Held short of a plant that has not come.
    if (!P.known && B.tau > -0.02 && B.tau < 0.1 && !B.quit && !fresh && B.kind === STOP && o.held < 0.3) {
      const fwd = (p.vx || 0) * Math.cos(P.in) + (p.vy || 0) * Math.sin(P.in);
      if (fwd > 3) { B.tau -= dt; o.held += dt; }
    }
    // Still going straight well after the plant: he never made it.
    if (!B.quit && B.tau > 0.45 && v > 4) {
      const gone = Math.abs(wrap(Math.atan2(p.vy, p.vx) - P.in));
      if (gone < 0.2 && B.size > 0.5) B.quit = true;
    }

    // A break the coverage decides shows no direction until he is in it.
    if (P.covert && !replay && !o.shown) {
      // Coming in off a way round, it shows from the line that left him on.
      const way = P.in + B.sign * B.swerve;
      const gone = v > 1.2 && !aside ? wrap(Math.atan2(p.vy, p.vx) - way) * B.sign : 0;
      const fwd = (p.vx || 0) * Math.cos(way) + (p.vy || 0) * Math.sin(way);
      if (gone > 0.25 || (B.kind === STOP && B.tau > -0.15 && fwd < 2.5) || B.tau > 0.2) o.shown = true;
    }
    B.hidden = P.covert && !replay && !o.shown;
    if (P.maybe && !replay) {
      const slows = o.slow > 0.06 && !(B.detour && B.tau < -Math.max(B.span, P.brake) - 0.2);
      const g = o.shown || (slows && B.kind !== SPEED) ? 1 : o.gather > 0.5 ? 1 : 0;
      o.gather = clamp(g, o.gather - dt / 0.3, o.gather + dt / 0.2);
    } else o.gather = 1;
    B.gather = o.gather;

    B.share = share; B.arms = arms; B.eyesFree = eyes; B.thrown = P.thrown;
    B.face = inp.face;
    B.chestIn = fresh ? I.chest : m.chest; B.lookIn = fresh ? clamp(I.look, -1.3, 1.3) : m.look;
    B.aimed = seen && B.kind !== SPEED && !P.thrown;
    if (B.aimed) B.aim = Math.atan2(qy - I.y, qx - I.x);

    // Some receivers sell the other way before a break they chose.
    B.fake = 0;
    if (o.sells && !B.quit) {
      const t0 = -(B.span + 0.1);
      B.fake = -B.sign * smooth(t0 - 0.5, t0 - 0.28, B.tau) * (1 - smooth(t0 - 0.2, t0 + 0.02, B.tau)) * smooth(3.5, 5, v) * smooth(0, 0.2, B.age) * B.share;
    }

    // The break has him: the older hints stand down.
    const T = inp.steer;
    if (!B.quit && B.gather > 0.5) {
      inp.route = null;
      if (T && T.on) { T.far = null; }
    }
    if (B.detour || B.calm) { inp.route = null; if (T && T.on) T.far = null; }
    const keep = (B.quit || !(B.gather > 0.5)) && !B.detour && !B.calm;
    const G = inp.gait;
    if (G && B.w > 0 && B.kind !== SPEED) {
      // The drive gait (inp.gait, where locomotion has one) gives way.
      G.most = Math.min(G.most ?? 1, 1 - 0.7 * B.w);
      G.arms = Math.min(G.arms ?? 1, 1 - B.aw);
      if (!B.hidden && B.tau < 0.2) G.near = Math.max(G.near || 0, B.w);
    }
    return keep;
  }
}
