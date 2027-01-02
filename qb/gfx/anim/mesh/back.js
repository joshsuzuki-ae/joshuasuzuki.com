// The running back through a shotgun exchange, seen from the quarterback's
// eyes. The exchange drawn from outside (layers/handoff.js) stands aside
// there. Here he runs on locomotion's legs from his first step through the
// handoff, faces the way he goes, opens his chest to the quarterback and
// makes a pocket for the ball. The ball goes into his belly, is held there
// a moment and then tucked away. Where he runs is laid out in room.js.
import { P, Q, fkOf, socketQ, toLocal } from "../skeleton.js";
import { add, sub, mix, norm, qv, qa, qs, UP } from "../vec.js";
import { clamp, lerp, smooth, wrap, damp } from "../locomotion/math.js";
import { stepGrip, setSocket } from "../grip.js";
import { tackleAt } from "../sim-read.js";
import { DOWNFIELD, bearing, near, planFor, givenAt, keptAt } from "../layers/handoff/plan.js";
import { midOf, chestYaw, sizeOf, layClav, fitOf, handOn, layArm, layHead, poleOf } from "../layers/catch/body.js";
import { bendTrunk } from "../layers/carry/pose.js";
import { liveEyes, gunExchange } from "./room.js";

const BUSY = new Set(["block", "contact", "catch", "shed", "shoved", "fall"]);
const SHIFT = new Set(["clear", "space", "second", "anticipate"]);
const held = (m) => (m.owned > 0 && !m.over && !(m.took && SHIFT.has(m.took.kind)) ? m.owned : 0);

// Seconds about the exchange.
export const TAKE = Object.freeze({ open: 0.5, ready: 0.2, arrive: 0.12, keep: 0.3, tuck: 0.7, fold: 0.2, drop: 0.6 });

function toLegs(I) {
  I.why = ""; I.over = ""; I.legs = true; I.source = "locomotion"; I.partner = null;
  const H = I.hands; H.pin = H.world = H.meet = H.press = H.open = H.reach = 0;
}

export default function create() {
  const mem = { kept: -1, old: false, due: 0 }, elbows = { b: [null, null], dt: 0 }, head = { yaw: 0, pitch: 0 };
  let X = null, of = null, on = false, over = false, fresh = true, t = 0, lastT = 0;
  let given = -1, kept = -1, D = 0, steer = 0, steerW = 0, arms = 0, shut = 0, twist = 0, free = 1, quit = false, reach = 0;
  const from = [0, 0, 0], lensAt = [0, 0, 0];
  let seen = false;

  const reset = () => {
    X = null; on = over = quit = seen = false; fresh = true; given = kept = -1; mem.kept = -1;
    steerW = arms = shut = twist = reach = 0; free = 1; elbows.b[0] = elbows.b[1] = null; head.yaw = head.pitch = 0;
  };

  return {
    frame(F, dt, cut) {
      const s = F.play;
      if (!F.eye || !liveEyes(F.frame, s) || s.phase === "presnap") { if (of) { reset(); of = null; } return; }
      if (cut || of !== s.offense || s.t < lastT - 0.06) { reset(); of = s.offense; }
      lastT = t = s.t;
      if (over) return;
      if (!X) {
        X = gunExchange(s) ? planFor(s, F) : null;
        if (!X || X.kind === "fake" || X.under || X.style === "open" || t > X.T + 1) { X = null; over = true; return; }
      }
      given = givenAt(s);
      if (given < 0 && kept < 0) kept = keptAt(X, s, F, mem);
      if (given < 0 && kept < 0 && s.phase !== "live") kept = t;
      D = given >= 0 ? given : kept >= 0 ? Math.min(kept, X.T) : X.T;
      on = true;
      if ((given >= 0 || kept >= 0) && t > Math.max(D, X.T) + 1.2 && steerW <= 0 && arms <= 0) { on = false; over = true; }
    },

    intent(m, F, dt, cut) {
      if (!on || m.id !== X.id) return;
      const I = m.intent, s = F.play, first = cut || fresh, give = given >= 0, done = give || kept >= 0;
      const hit = I.down || I.rising > 0 || (give && !!tackleAt(s, t));
      const busy = BUSY.has(I.why) || (!first && held(m) > 0.3);
      if (hit || (busy && t > D) || s.phase === "dead") quit = true;
      if (quit) free = first ? 0 : Math.max(0, free - dt / (hit ? 0.15 : 0.3));
      if (m.pace) m.pace.wary = 0.3;
      if (!busy && !hit && m.anim) {
        if (I.why === "mesh" || I.kind === "mesh" || (give && I.why === "ball")) {
          toLegs(I);
          if (I.kind === "mesh") I.kind = I.speed > 0.6 ? "run" : "stand";
        } else if (!I.why) I.hands.pin = 0;
        if (give && I.ball.on) { I.ball.style = "tuck"; I.ball.both = 0; I.hands.meet = 0; }
      }
      // Arms open before the exchange and close on the ball.
      let want = smooth(Math.max(0.1, X.T - TAKE.open), X.T - TAKE.ready, t);
      if (give) want = Math.max(want, smooth(D, D + 0.08, t)) * (1 - smooth(D + TAKE.keep, D + TAKE.tuck, t));
      else if (kept >= 0) want *= 1 - smooth(Math.max(kept, D) + TAKE.fold, Math.max(kept, D) + TAKE.drop, t);
      want *= free;
      arms = first ? want : arms + clamp(want - arms, -dt / 0.25, dt / 0.2);
      const close = give ? Math.max(0.35, smooth(D - 0.05, D + TAKE.arrive, t)) : kept >= 0 ? smooth(D - 0.15, D + 0.15, t) : 0.35 * smooth(X.T - 0.15, X.T, t);
      shut = first ? close : shut + clamp(close - shut, -dt / 0.15, dt / 0.12);
      if (arms > 0.3 && !busy) m.layer = "handoff";

      // Faces the way he runs, a little open toward the quarterback.
      const w = quit ? 0 : smooth(Math.max(0.05, X.T - 0.85), Math.max(0.25, X.T - 0.4), t) * (done ? 1 - smooth(D + 0.2, D + 0.8, t) : 1);
      steerW = first ? w : steerW + clamp(w - steerW, -dt / 0.35, dt / 0.3);
      if (steerW > 0 && !hit) {
        const v = I.speed / (F.scale || 1), cross = X.style === "cross";
        let goal = bearing(X.dx, X.dy);
        goal = lerp(goal, near(bearing(I.vx, I.vy), goal), smooth(1, 2.5, v) * 0.75);
        const most = cross ? 1.9 : 1.1, open = given >= 0 ? 1 - smooth(D + 0.1, D + 0.6, t) : kept >= 0 ? 1 - smooth(D, D + 0.45, t) : 1;
        goal = DOWNFIELD + clamp(goal + X.near * (cross ? 0.2 : 0.1) * open, -most, most);
        steer = first || steerW <= dt / 0.3 + 1e-9 ? goal : steer + clamp(wrap(goal - steer) * damp(0.08, dt), -6 * dt, 6 * dt);
        I.face += wrap(steer - I.face) * smooth(0, 1, steerW);
      } else if (hit) steerW = 0;
    },

    loco(m, inp) {
      if (!on || m.id !== X.id) return;
      const T = inp.steer;
      if (steerW > 0) {
        const u = smooth(0, 1, steerW);
        if (T && T.on) { T.give = Math.max(T.give, u); if (steerW >= 1) T.close = true; }
        inp.face += wrap(steer - inp.face) * u;
      }
      const g = inp.gait;
      if (g && arms > 0) {
        if (Number.isFinite(g.arms)) g.arms *= 1 - arms;
        if (Number.isFinite(g.most)) g.most = Math.min(g.most, lerp(1, 0.5, arms));
      }
    },

    hold(m, F, dt, size, below) {
      if (!on || m.id !== X.id) return false;
      const w = smooth(0, 1, arms) * (1 - held(m));
      const first = fresh || m.cut;
      fresh = false;
      // Where the quarterback holds the ball, for the hands to reach toward.
      const q = F.last(X.qb);
      if (given < 0 && q && q.grip && q.grip.on > 0.5) {
        const g = q.fk.gp, f = q.frame, c = Math.cos(f.face) * f.k, n = Math.sin(f.face) * f.k;
        from[0] = f.x + g[83] * c - g[81] * n; from[1] = f.y + g[83] * n + g[81] * c; from[2] = g[82] * f.k; seen = true;
      }
      if (w <= 1e-3) { elbows.b[0] = elbows.b[1] = null; return false; }
      const give = given >= 0 && m.intent.ball.on > 0;
      if (give) stepGrip(m.grip, "tuck", 1, 0, dt, true);
      below();
      pose(m, F, dt, size, w, first, give && m.grip.on > 0);
      return true;
    },
  };

  function pose(b, F, dt, size, w, first, has) {
    const { sk, pose: B, fk } = b, z = sizeOf(sk), L = z.arm, sg = X.near, eye = F.eye;
    elbows.dt = dt;
    if (first) elbows.b[0] = elbows.b[1] = null;
    // Chest opened toward the quarterback.
    if (F.lens && Math.hypot(F.lens.x - eye[0], F.lens.y - eye[1]) < 2) { lensAt[0] = F.lens.x; lensAt[1] = F.lens.y; lensAt[2] = F.lens.z; } else { lensAt[0] = eye[0]; lensAt[1] = eye[1]; lensAt[2] = eye[2]; }
    const to = toLocal(b.frame, lensAt), m0 = midOf(fk), off = wrap(Math.atan2(to[0] - m0[0], to[2] - m0[2]) - chestYaw(fk));
    const side = off * sg < -2.2 ? off + sg * 2 * Math.PI : off;
    const lim = X.style === "cross" ? 0.6 : 0.45, tw = clamp(side * 0.5, -lim, lim) * (1 - 0.6 * (given >= 0 || kept >= 0 ? smooth(D + 0.1, D + 0.6, t) : 0));
    twist = first ? tw : twist + clamp((tw - twist) * damp(0.08, dt), -3.5 * dt, 3.5 * dt);
    bendTrunk(sk, B, fk, twist * w, (0.03 + 0.1 * shut) * w, 0);
    const look = given >= 0 || kept >= 0 ? 1 - smooth(D, D + 0.4, t) : 1, ly = clamp((side - twist) * 0.7, -0.9, 0.9) * look, lp = 0.1 + 0.2 * look;
    if (first) { head.yaw = ly; head.pitch = lp; }
    else { head.yaw += clamp((ly - head.yaw) * damp(0.06, dt), -4 * dt, 4 * dt); head.pitch += (lp - head.pitch) * damp(0.06, dt); }
    layHead(sk, B, fk, head, w * 0.8);

    const mid = midOf(fk), fq = qs(qa(UP, chestYaw(fk)), Q(fk, 4), 0.35), V = (v) => qv(fq, v);
    // The pocket: against his belly on the quarterback's side, turned
    // toward the camera so that the near shoulder leaves it in sight.
    const fit = fitOf(size), base = add(mid, V([sg * 0.3 * L, -0.34 * L, z.front + 0.3 * fit + 0.06]));
    const axis = add(mid, V([0, -0.34 * L, z.front * 0.3]));
    let dx = to[0] - axis[0], dz = to[2] - axis[2];
    const dl = Math.hypot(dx, dz) || 1; dx /= dl; dz /= dl;
    const round = z.front * 0.7 + 0.3 * fit + 0.12;
    let c = mix(base, [axis[0] + dx * round, base[1], axis[2] + dz * round], 0.6);
    // Hands go a little way out to meet the ball and bring it in.
    const out = given >= 0 ? 1 - smooth(D + 0.04, D + TAKE.arrive + 0.1, t) : kept >= 0 ? 0 : smooth(X.T - 0.3, X.T - 0.05, t);
    reach = first ? out : reach + clamp(out - reach, -dt / 0.2, dt / 0.2);
    if (reach > 0) {
      const d = sub(toLocal(b.frame, seen ? from : lensAt), c), n = Math.hypot(d[0], d[2]) || 1, r = Math.min(n, 0.16 * L) * reach;
      c = [c[0] + (d[0] / n) * r, c[1] + 0.03 * L * reach, c[2] + (d[2] / n) * r];
    }
    const had = has ? { c: P(fk, 27), q: Q(fk, 27), wrist: P(fk, sk.sides[1].hand), hq: Q(fk, sk.sides[1].hand), pole: poleOf(sk, fk, 1) } : null;
    const top = sg > 0 ? 0 : 1, low = 1 - top, gap = 1 - shut;
    // Near arm on top, elbow high and forearm across the chest; far arm beneath.
    const tc = add(c, V([-sg * 0.05 * L * gap, 0.2 * L * gap, -0.04 * L * gap]));
    const th = handOn(sk, top, tc, V([sg * 0.35, 1, -0.35]), V([-sg, -0.1, 0.5]), size);
    const tp = V([sg * 1.1, lerp(0.15, -0.6, shut), lerp(-0.3, -0.2, shut)]);
    const lc = add(c, V([-sg * 0.05 * L * gap, -0.16 * L * gap, 0]));
    const lh = handOn(sk, low, lc, V([-sg * 0.3, -0.9, 0.3]), V([sg, 0.1, 0.4]), size);
    const lpole = V([-sg * 0.5, -0.85, -0.2]);
    const curl = -0.05 + 0.3 * shut;
    layClav(sk, B, fk, top, 0.05 * w * gap, 0.1 * w * gap);
    const arm = (i, h, pole) => {
      if (had && i === 1) {
        // The right hand carries the ball from the pocket into the tuck.
        layArm(sk, B, fk, 1, mix(had.wrist, h.wrist, w), qs(had.hq, h.q, w), norm(mix(had.pole, norm(pole), w), pole), curl, 1, null, elbows);
      } else layArm(sk, B, fk, i, h.wrist, h.q, pole, curl, w, add(P(fk, sk.sides[i].arm.a), V([sk.sides[i].sg * 0.15 * L, -0.5 * L, 0.6 * L])), elbows);
    };
    arm(top, th, tp); arm(low, lh, lpole);
    if (had) {
      // Lies across his belly, nose up toward the far shoulder.
      const r = socketQ(norm(V([-sg * 0.8, 0.5, 0.25])), V([0, 0, -1]));
      const got = P(fk, sk.sides[1].hand), mine = mix(had.wrist, top === 1 ? th.wrist : lh.wrist, w);
      const at = add(c, sub(got, mine));
      setSocket(sk, B, fk, mix(had.c, at, w), qs(had.q, r, w), 1);
    }
    fkOf(sk, B, fk);
  }
}
