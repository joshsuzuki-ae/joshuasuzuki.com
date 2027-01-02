// The running back through a shotgun exchange, seen from the quarterback's
// eyes. The exchange drawn from outside (layers/handoff.js) stands aside
// there. Here he runs on locomotion's legs from his first step through the
// handoff with hips and legs along his path. Only his shoulders open to
// the quarterback. He reaches for the ball, takes it out of the
// quarterback's hands (meet.js), draws it into his belly and tucks it
// away. Where he runs is laid out in room.js.
import { P, Q, fkOf, socketQ, toLocal, toWorld, dirWorld } from "../skeleton.js";
import { add, sub, mix, norm, mad, mul, dot, qv, qa, qs, UP, FWD } from "../vec.js";
import { clamp, lerp, smooth, wrap, damp } from "../locomotion/math.js";
import { stepGrip, setSocket } from "../grip.js";
import { tackleAt } from "../sim-read.js";
import { DOWNFIELD, bearing, near, planFor, givenAt, keptAt } from "../layers/handoff/plan.js";
import { midOf, chestYaw, sizeOf, layClav, fitOf, handOn, layArm, layHead, poleOf } from "../layers/catch/body.js";
import { bendTrunk } from "../layers/carry/pose.js";
import { liveEyes, gunExchange } from "./room.js";
import { MEET, createMeet } from "./meet.js";

const BUSY = new Set(["block", "contact", "catch", "shed", "shoved", "fall"]);
const SHIFT = new Set(["clear", "space", "second", "anticipate"]);
const held = (m) => (m.owned > 0 && !m.over && !(m.took && SHIFT.has(m.took.kind)) ? m.owned : 0);

// Seconds about the exchange.
export const TAKE = Object.freeze({ open: 0.42, ready: 0.18, arrive: MEET.carry, keep: 0.32, tuck: 0.68, fold: 0.15, drop: 0.5 });
// Radians the shoulders turn off the hips, and the head off the shoulders.
export const OPEN = Object.freeze({ chest: 0.42, beside: 0.6, head: 0.35 });
const dirLocal = (f, v) => { const c = Math.cos(f.face), n = Math.sin(f.face); return [-v[0] * n + v[1] * c, v[2], v[0] * c + v[1] * n]; };

function toLegs(I) {
  I.why = ""; I.over = ""; I.legs = true; I.source = "locomotion"; I.partner = null;
  const H = I.hands; H.pin = H.world = H.meet = H.press = H.open = H.reach = 0;
}

export default function create() {
  const mem = { kept: -1, old: false, due: 0 }, elbows = { b: [null, null], dt: 0 }, head = { yaw: 0, pitch: 0 };
  let X = null, of = null, on = false, over = false, fresh = true, t = 0, lastT = 0;
  let given = -1, kept = -1, D = 0, steer = 0, steerW = 0, arms = 0, shut = 0, twist = 0, free = 1, quit = false, reach = 0;
  const from = [0, 0, 0], lensAt = [0, 0, 0], meet = createMeet();
  let seen = false, took = null, nose = null, lace = null, man = null;

  const drop = () => { meet.on = meet.takes = meet.held = false; meet.w = 0; };
  const reset = () => {
    drop(); meet.d[0] = meet.d[1] = meet.d[2] = 0; meet.fresh = true; took = nose = lace = man = null;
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
      if ((given >= 0 || kept >= 0) && t > Math.max(D, X.T) + 1.2 && steerW <= 0 && arms <= 0) { on = false; over = true; drop(); }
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
      else if (kept >= 0) want *= 0.8 * (1 - smooth(Math.max(kept, D) + TAKE.fold, Math.max(kept, D) + TAKE.drop, t));
      want *= free;
      arms = first ? want : arms + clamp(want - arms, -dt / 0.25, dt / 0.15);
      const close = give ? 1 : kept >= 0 ? 1 : 0.3 + 0.7 * smooth(X.T - 0.2, X.T - 0.03, t);
      shut = first ? close : shut + clamp(close - shut, -dt / 0.15, dt / 0.06);
      if (arms > 0.3 && !busy) m.layer = "handoff";

      // Hips and legs along the way he is drawn going.
      const w = quit ? 0 : smooth(Math.max(0.05, X.T - 0.85), Math.max(0.25, X.T - 0.45), t) * (done ? 1 - smooth(D + 0.3, D + 0.8, t) : 1);
      steerW = first ? w : steerW + clamp(w - steerW, -dt / 0.35, dt / 0.25);
      if (steerW > 0 && !hit) {
        const v = I.speed / (F.scale || 1);
        let goal = bearing(X.dx, X.dy);
        goal = lerp(goal, near(bearing(I.vx, I.vy), goal), smooth(0.8, 2, v));
        goal = DOWNFIELD + clamp(goal, -1.75, 1.75);
        steer = first || steerW <= dt / 0.25 + 1e-9 ? goal : steer + clamp(wrap(goal - steer) * damp(0.03, dt), -9 * dt, 9 * dt);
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
      // Where the quarterback holds the ball, for the hands to reach for.
      const q = F.last(X.qb);
      if (given < 0 && q && q.grip && q.grip.on > 0.5 && q.grip.eyes) {
        const g = toWorld(q.frame, P(q.fk, 27)), o = Q(q.fk, 27);
        from[0] = g[0]; from[1] = g[1]; from[2] = g[2]; seen = true;
        nose = dirWorld(q.frame, qv(o, FWD)); lace = dirWorld(q.frame, qv(o, UP));
      }
      if (man !== m) { man = m; m.meet = meet; }
      if (w <= 1e-3) { elbows.b[0] = elbows.b[1] = null; drop(); return false; }
      const give = given >= 0 && m.intent.ball.on > 0;
      if (give) stepGrip(m.grip, "tuck", 1, 0, dt, true);
      below();
      pose(m, F, dt, size, w, first, give && m.grip.on > 0);
      return true;
    },
  };

  function pose(b, F, dt, size, w, first, has) {
    const { sk, pose: B, fk } = b, z = sizeOf(sk), L = z.arm, sg = X.near, eye = F.eye, f = b.frame;
    elbows.dt = dt;
    if (first) elbows.b[0] = elbows.b[1] = null;
    if (F.lens && Math.hypot(F.lens.x - eye[0], F.lens.y - eye[1]) < 2) { lensAt[0] = F.lens.x; lensAt[1] = F.lens.y; lensAt[2] = F.lens.z; } else { lensAt[0] = eye[0]; lensAt[1] = eye[1]; lensAt[2] = eye[2]; }
    const to = toLocal(f, lensAt), m0 = midOf(fk), c0 = chestYaw(fk), way = wrap(steer - f.face) * smooth(0, 1, steerW);
    const off = wrap(Math.atan2(to[0] - m0[0], to[2] - m0[2]) - way);
    const side = off * sg < -2.2 ? off + sg * 2 * Math.PI : off;
    const give = given >= 0, done = give || kept >= 0;
    // Only the shoulders open toward the quarterback, measured off his path.
    const beside = X.style !== "cross", lim = (beside ? OPEN.beside : OPEN.chest) * (kept >= 0 ? 0.6 : 1);
    const tw = clamp(way + clamp(side * (beside ? 0.6 : 0.4), -lim, lim) - c0, -0.75, 0.75) * (done ? 1 - smooth(D + 0.05, D + 0.45, t) : 1);
    twist = first ? tw : twist + clamp((tw - twist) * damp(0.08, dt), -3.5 * dt, 3.5 * dt);
    bendTrunk(sk, B, fk, twist * w, (0.04 + 0.06 * shut) * w, 0);
    const look = done ? 1 - smooth(D, D + 0.3, t) : 1, ly = clamp(wrap(side + way - c0 - twist) * 0.3, -OPEN.head, OPEN.head) * look, lp = 0.1 + 0.15 * look;
    if (first) { head.yaw = ly; head.pitch = lp; }
    else { head.yaw += clamp((ly - head.yaw) * damp(0.06, dt), -4 * dt, 4 * dt); head.pitch += (lp - head.pitch) * damp(0.06, dt); }
    layHead(sk, B, fk, head, w * 0.7);

    const mid = midOf(fk), fq = qs(qa(UP, chestYaw(fk)), Q(fk, 4), 0.35), V = (v) => qv(fq, v);
    const top = sg > 0 ? 0 : 1, low = 1 - top;
    // The pocket: against his belly, a little to the quarterback's side.
    const fit = fitOf(size), base = add(mid, V([sg * (beside ? 0.6 : 0.4) * L, -0.36 * L, z.front + 0.3 * fit - (beside ? 0.1 * L : 0)]));
    const shN = P(fk, sk.sides[top].arm.a), shF = P(fk, sk.sides[low].arm.a);
    // The furthest toward `p` both hands can go from the pocket.
    const within = (p) => {
      let c = p.slice();
      for (let i = 0; i < 3; i++) for (const [sh, most] of [[shN, 1.0], [shF, 1.15]]) {
        const d = sub(c, sh), n = Math.hypot(d[0], d[1], d[2]);
        if (n > most * L) c = mad(sh, d, (most * L) / n);
      }
      return c;
    };
    const ball = seen ? toLocal(f, from) : null;
    const spot = toWorld(f, base);
    meet.at[0] = spot[0]; meet.at[1] = spot[1]; meet.at[2] = spot[2];
    meet.on = true;
    meet.w = give || kept >= 0 ? 0 : smooth(X.T - 0.4, X.T - 0.08, t) * free;

    // Hands go out to the ball and draw it in.
    let c = base;
    if (give) {
      if (!took) took = { gap: ball && !first ? sub(ball, base) : [0, 0, 0], t: t, ok: !!ball && !first && meet.takes };
      // From the very spot it was let go into his belly.
      if (took.ok) c = mad(base, took.gap, 1 - smooth(0, TAKE.arrive, t - took.t));
      meet.held = took.ok;
    } else if (ball) {
      const out = kept >= 0 ? 0 : smooth(X.T - 0.25, X.T - 0.04, t);
      reach = first ? out : reach + clamp(out - reach, -dt / 0.25, dt / 0.2);
      const near0 = 1 - smooth(1.1 * L, 1.8 * L, Math.hypot(ball[0] - base[0], ball[1] - base[1], ball[2] - base[2]));
      c = mix(base, within(ball), reach * near0);
      const miss = Math.hypot(c[0] - ball[0], c[1] - ball[1], c[2] - ball[2]) * f.k;
      meet.takes = kept < 0 && w > 0.9 && miss < 0.3;
    } else meet.takes = false;

    const had = has ? { c: P(fk, 27), q: Q(fk, 27), wrist: P(fk, sk.sides[1].hand), hq: Q(fk, sk.sides[1].hand), pole: poleOf(sk, fk, 1) } : null;
    const gap = 1 - shut, ext = clamp(Math.hypot(c[0] - base[0], c[1] - base[1], c[2] - base[2]) / (0.4 * L), 0, 1);
    // Near arm on top, elbow out; far arm beneath.
    // Reaching out, both hands cup it from the sides and below, elbows down.
    const tc = add(c, V([sg * 0.1 * L * gap, -0.02 * L * gap, -0.05 * L * gap]));
    const th = handOn(sk, top, tc, V([sg * lerp(0.5, 1, ext), lerp(0.9, 0, ext), -0.5]), V([-sg * 0.5, -0.1, 0.9]), size);
    const tp = V([sg * 0.9, -0.7 - 0.3 * ext, -0.4]);
    const lc = add(c, V([-sg * 0.04 * L * gap, -0.1 * L * gap, 0]));
    const lh = handOn(sk, low, lc, V([-sg * 0.35, -0.9, 0.1]), V([sg * 0.8, 0.1, 0.6]), size);
    const lpole = V([-sg * 0.5, -0.85, -0.2]);
    const curl = 0.0 + 0.25 * shut;
    layClav(sk, B, fk, top, (0.05 * gap + 0.15 * ext) * w, 0);
    layClav(sk, B, fk, low, 0.2 * ext * w, 0);
    const arm = (i, h, pole) => {
      if (had && i === 1) {
        // The right hand carries the ball from the pocket into the tuck.
        layArm(sk, B, fk, 1, mix(had.wrist, h.wrist, w), qs(had.hq, h.q, w), norm(mix(had.pole, norm(pole), w), pole), curl, 1, null, elbows);
      } else layArm(sk, B, fk, i, h.wrist, h.q, pole, curl, w, add(P(fk, sk.sides[i].arm.a), V([sk.sides[i].sg * 0.15 * L, -0.5 * L, 0.6 * L])), elbows);
    };
    arm(top, th, tp); arm(low, lh, lpole);
    if (had) {
      // Lies across his belly, nose up toward the far shoulder.
      let n = norm(V([-sg * 0.8, 0.5, 0.25])), y = V([0, 0, -1]);
      if (took.ok && nose) {
        // Taken as it lay in the quarterback's hands.
        const n0 = dirLocal(f, nose), y0 = dirLocal(f, lace), u = smooth(0, TAKE.arrive + 0.1, t - took.t);
        if (!took.flip) { took.flip = dot(n0, n) < 0 ? -1 : 1; took.roll = dot(y0, y) < 0 ? -1 : 1; }
        n = mul(n, took.flip); y = mul(y, took.roll);
        n = norm(mix(n0, n, u), n); y = norm(mix(y0, y, u), y);
      }
      const r = socketQ(n, y);
      const got = P(fk, sk.sides[1].hand), mine = mix(had.wrist, top === 1 ? th.wrist : lh.wrist, w);
      const at = add(c, sub(got, mine));
      setSocket(sk, B, fk, mix(had.c, at, w), qs(had.q, r, w), 1);
    }
    fkOf(sk, B, fk);
  }
}
