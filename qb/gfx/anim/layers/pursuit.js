// Defenders closing on the ball carrier for the tackle.
// See index.js for the hooks a layer may have.
import { clamp, smooth, wrap, damp, spring } from "../locomotion/math.js";
import { createFeet, shape } from "./pursuit/body.js";
import { freeNotice, freeLeft } from "../../../js/gameday/free-animation.js";
import { freeChase } from "../free-animation.js";

const S = () => ({ x: 0, v: 0 });
const FAR = 30; // yards off beyond which a chaser runs as he did
const GRAB = 0.8; // seconds an arm stays out after a carrier it can't touch
const TUCK = 0.5; // seconds defenders take to read a quarterback tucking it

// Whether the quarterback has become a runner. A tape may call him one
// while he is still dropping back.
export function isRunner(s, y = s.qb ? s.qb.y : 0) {
  if (!s.qbRunner) return false;
  if (!s.tape) return true;
  if (Number.isFinite(s.crossedAt)) return s.t >= s.crossedAt;
  if (s.optionKeep) return !!s.scramble && s.t >= s.scramble.t0;
  return y > s.los;
}

// Seconds since the ball became a runner's, or -1 while nobody carries it.
// `y` is where the carrier is drawn.
export function carriedFor(s, holder, y) {
  if (!s || !holder || holder.side !== "O" || !s.ball) return -1;
  if (s.phase === "yac") {
    if (!s.carrier) return -1;
    const t0 = Number.isFinite(s.yacStart) ? s.yacStart : s.catchFrom && Number.isFinite(s.catchFrom.t) ? s.catchFrom.t : NaN;
    return Number.isFinite(t0) ? Math.max(0, s.t - t0) : 9;
  }
  if (s.phase !== "live" || s.ball.state !== "held" || !s.qb || holder.id !== s.qb.id) return -1;
  const tuck = s.tucked > 0 && s.t >= s.tucked + TUCK ? s.t - s.tucked - TUCK : -1;
  if (!isRunner(s, y)) return tuck;
  const t0 = Number.isFinite(s.crossedAt) ? s.crossedAt : s.scramble && Number.isFinite(s.scramble.t0) ? s.scramble.t0 : NaN;
  const ran = Number.isFinite(t0) ? Math.max(0, s.t - t0) : 9;
  return Math.max(ran, tuck);
}

// What the way he closes on the carrier asks of him. `rx, ry` run from him
// to the carrier; velocities in yards a second. Fills o.{drive, gather,
// reach, close}.
export function readChase(o, rx, ry, vx, vy, cvx, cvy) {
  const gap = Math.hypot(rx, ry) || 1e-3, ux = rx / gap, uy = ry / gap;
  const v = Math.hypot(vx, vy), cv = Math.hypot(cvx, cvy);
  const closing = (vx - cvx) * ux + (vy - cvy) * uy;
  const left = Math.max(0, gap - 0.9), eta = left / Math.max(closing, 2);
  // +1 square in the carrier's path, -1 on his heels. A carrier standing
  // or turning is met square.
  const front = -(ux * cvx + uy * cvy) / (cv || 1);
  const going = smooth(1, 3, cv);
  const square = 1 + (smooth(0.15, 0.55, front) - 1) * going;
  // Whether their paths meet.
  const wx = vx - cvx, wy = vy - cvy, w2 = wx * wx + wy * wy;
  const tc = w2 > 1e-3 ? clamp((wx * rx + wy * ry) / w2, 0, 1.5) : 0;
  const miss = Math.hypot(rx - wx * tc, ry - wy * tc);
  const meets = 1 - smooth(2.5, 5, miss);

  const soon = Math.max((1 - smooth(0.4, 1.0, eta)) * smooth(0.5, 3, closing) * meets * (1 - smooth(11, 15, gap)), 1 - smooth(3, 6, gap));
  o.gather = soon * square;
  // Out of arm's length he reaches only while he is gaining; otherwise
  // both arms keep pumping.
  const gains = smooth(0.3, 1.8, closing);
  const grab = Math.max(1 - smooth(1.6 + 1.4 * gains, 2.8 + 2.4 * gains, gap), (1 - smooth(0.35, 0.85, eta)) * smooth(1, 3, closing) * meets * (1 - smooth(6, 9, gap)));
  o.reach = grab * (1 - square);
  o.close = 1 - smooth(1.0, 3.2, gap);
  const toward = v > 0.1 ? (vx * ux + vy * uy) / v : 0;
  o.drive = smooth(2.5, 5.5, v) * smooth(-0.3, 0.3, toward) * (1 - smooth(FAR - 8, FAR, gap)) * (1 - Math.max(o.gather, 0.7 * o.reach));
  return o;
}

const KEYS = ["drive", "gather", "reach", "close", "look"];
function create(m) {
  return { on: false, drive: S(), gather: S(), reach: S(), close: S(), look: S(), rush: 0, to: 0, held: 0, out: 0, spent: false, side: 0, pref: m.seed & 1 ? 1 : -1,
    feet: createFeet(), o: { drive: 0, gather: 0, reach: 0, close: 0, side: 1, to: 0, rush: 0, look: 0, beat: 0 } };
}
function ease(s, goal, up, down, dt, snap) {
  if (snap) { s.x = goal; s.v = 0; return goal; }
  return spring(s, goal, goal > s.x ? up : down, dt);
}

export default function make() {
  const men = new WeakMap(), goal = { drive: 0, gather: 0, reach: 0, close: 0 };
  let since = -1, live = false, loose = false, runs = false, busy = 0, cx = 0, cy = 0, cvx = 0, cvy = 0, step = 0;

  // How free he is to be shaped.
  function freeOf(m, F, cut) {
    const I = m.intent, p = m.it.p, s = F.play;
    if (!I.legs || I.over === "upper" || m.it.v || I.ball.on || I.hands.meet > 0 || I.hands.pin > 0) return 0;
    // Coverage and free linemen hand him over as they fade.
    if (m.layer && m.layer !== "loco" && m.layer !== "cover" && m.layer !== "trench") return 0;
    // Before the quarterback crosses, rushers are still rushing.
    if (s.phase === "live" && !runs && p.rush && p.rush.phase !== "dropped") return 0;
    if (!s.tape && p.blockedUntil > s.t) return 0;
    // Coming off the old figure, wait until locomotion has him.
    if (!cut && m.legs < 0.9) return 0;
    let w = 1;
    if (!cut && m.owned > 0 && m.took && m.took.kind !== "space" && m.took.kind !== "anticipate") w = m.over ? 1 - smooth(0, 0.4, m.mix) : 1 - smooth(0.05, 0.5, m.mix);
    if (!cut && m.leaving > 0) w = 0;
    const C = m.catcher, R = m.reach;
    if (C && C.mode) w *= C.mode === "held" ? 0 : 1 - smooth(0.05, 0.5, Math.max(C.body || 0, C.hands || 0) * (C.live ?? 1));
    if (R) w *= R.on || R.took >= 0 ? 0 : 1 - smooth(0.05, 0.5, R.w || 0);
    if (m.react && m.react.mode && m.react.on) w *= 1 - smooth(0.05, 0.4, m.react.w || 0);
    return w;
  }

  return {
    frame(F, dt, cut) {
      step = dt || (F.tape ? clamp(F.shift || 0, 0, 0.25) : 0);
      live = loose = false;
      const s = F.play, H = F.holder;
      if (H && H.side === "O" && (s.phase === "yac" || (s.phase === "live" && (s.qbRunner || s.tucked > 0)))) {
        const items = F.items;
        for (let i = 0; i < items.length; i++) {
          const it = items[i];
          if (it.p.id !== H.id) continue;
          since = carriedFor(s, H, it.y);
          if (since < 0) break;
          cx = it.x; cy = it.y; cvx = it.v ? it.v[0] : it.p.vx || 0; cvy = it.v ? it.v[1] : it.p.vy || 0;
          runs = s.phase === "live" && isRunner(s, cy);
          live = true;
          break;
        }
      }
      // A freely scrambled quarterback with the ball still up draws the
      // defenders already closing on him.
      if (!live && s.free && H && s.qb && H.id === s.qb.id && freeNotice(s) > 0) {
        const items = F.items;
        for (let i = 0; i < items.length; i++) {
          const it = items[i];
          if (it.p.id !== H.id) continue;
          since = s.t - freeLeft(s.free);
          cx = it.x; cy = it.y; cvx = it.p.vx || 0; cvy = it.p.vy || 0;
          runs = false; live = loose = true;
          break;
        }
      }
      if (live) busy = 4; else if (cut) busy = 0; else if (busy > 0) busy -= step;
    },
    intent(m, F, dt, cut) {
      if (m.it.p.side !== "D") return;
      let P = men.get(m);
      if (cut && P) P.on = false;
      if (!live && (busy <= 0 || !P || !P.on)) { if (P) P.on = false; return; }
      const I = m.intent;
      if (!m.anim || I.eyes) { if (P) P.on = false; return; }
      const rx = cx - I.x, ry = cy - I.y;
      if ((!P || !P.on) && (rx * rx + ry * ry > FAR * FAR)) return;
      if (loose && (!P || !P.on) && rx * rx + ry * ry > 14 * 14) return;
      if (!P) men.set(m, (P = create(m)));
      const snap = !P.on && cut;
      if (!P.on) {
        P.on = true; P.rush = 0; P.held = 0; P.out = 0; P.spent = false; P.side = 0; P.to = Math.atan2(ry, rx);
        P.feet.x.fill(0); P.feet.y.fill(0); P.feet.any = false; P.feet.had = NaN; P.feet.fresh = true; P.feet.sw.fill(0);
        for (const k of KEYS) { P[k].x = 0; P[k].v = 0; }
      }
      const h = dt > step ? dt : step;
      const took = !cut && m.owned > 0 ? m.took : null;
      const edit = took && m.over && took.kind === "anticipate" && took.role === "rush" ? m.mix : 0;
      const was = Math.max(P.drive.x, P.gather.x, P.reach.x);
      // Taken off his feet or into a tackle: the pose he had is what that
      // starts from, so it holds while he goes.
      const taken = (!I.legs && I.over !== "upper") || (took && !m.over && (took.kind === "tackle" || took.kind === "sack"));
      if (taken && was > 0.05 && P.held < 0.4) {
        P.held += h;
        return;
      }
      if (!taken) P.held = 0;
      // Follows the edit in; lets go of it slowly, and not at all while he
      // fades out.
      if (snap) P.rush = edit;
      else if (edit > P.rush) P.rush += (edit - P.rush) * damp(0.02, h);
      else if (live && !taken) P.rush += (edit - P.rush) * damp(0.12, h);

      let w = 0;
      goal.drive = goal.gather = goal.reach = 0;
      if (live) {
        w = freeOf(m, F, cut) * smooth(0, 0.3, since);
        readChase(goal, rx, ry, I.vx, I.vy, cvx, cvy);
        if (loose) {
          const gap = Math.hypot(rx, ry) || 1e-3;
          w *= 0.7 * freeChase(F.play, gap, ((I.vx - cvx) * rx + (I.vy - cvy) * ry) / gap);
          goal.reach *= 0.5;
        }
        // Near the first-person eye, arms stay in.
        if (F.eye) {
          const e = Math.hypot(F.eye[0] - I.x, F.eye[1] - I.y) / (F.scale || 1);
          const k = 0.4 + 0.6 * smooth(1, 2.5, e);
          goal.gather *= k; goal.reach *= k;
        }
        const to = Math.atan2(ry, rx);
        P.to = snap || was < 0.02 ? to : wrap(P.to + clamp(wrap(to - P.to) * damp(0.05, h), -8 * h, 8 * h));
        // The arm nearer the carrier leads, and keeps the lead.
        const head = m.anim.started && !snap ? m.anim.heading : I.face;
        const rel = wrap(P.to - head);
        if (!P.side || P.reach.x < 0.02) P.side = Math.abs(rel) < 0.12 ? P.side || P.pref : Math.sign(rel);
        else if (rel * P.side < -0.5) goal.reach = 0;
        // Nothing to reach for behind his back.
        goal.reach *= 1 - smooth(1.6, 2.3, Math.abs(rel));
        goal.gather *= 1 - smooth(1.3, 2.2, Math.abs(rel));
        // A grab that finds nothing is given up, until he is on the carrier
        // or a fresh chance comes.
        const near = 1 - smooth(1.2, 1.8, Math.hypot(rx, ry));
        if (P.spent) {
          P.out = goal.reach < 0.2 ? P.out - h : Math.max(P.out, 0.6);
          if (P.out <= 0) { P.spent = false; P.out = 0; }
        } else if (P.reach.x > 0.4 && near < 0.5) {
          if ((P.out += h) > GRAB) P.spent = true;
        } else P.out = Math.max(0, P.out - 0.5 * h);
        if (P.spent) {
          const kept = goal.reach * near;
          goal.drive = Math.min(1, goal.drive + 0.7 * (goal.reach - kept) * smooth(2.5, 5.5, I.speed));
          goal.reach = kept;
        }
        ease(P.close, goal.close, 0.06, 0.12, h, snap);
        ease(P.look, w * Math.max(goal.drive, goal.gather, goal.reach) * (1 - smooth(10, 20, Math.hypot(rx, ry))) * 0.7, 0.1, 0.15, h, snap);
      } else ease(P.look, 0, 0.1, 0.15, h, snap);
      const out = live ? 0.12 : 0.16;
      ease(P.drive, goal.drive * w, 0.12, out, h, snap);
      ease(P.gather, goal.gather * w, 0.07, out, h, snap);
      ease(P.reach, goal.reach * w, 0.07, out, h, snap);
      const now = Math.max(P.drive.x, P.gather.x, P.reach.x);
      if (now > 0.2 && I.legs && (w > 0 || !m.layer || m.layer === "loco")) m.layer = "pursuit";
      if (!live && now < 0.01 && P.look.x < 0.02 && (!P.feet.any || !I.legs)) P.on = false;
      else if (live && rx * rx + ry * ry > (FAR + 2) * (FAR + 2) && now < 0.01) P.on = false;
    },
    run(m, F, dt) {
      if (busy <= 0) return;
      const P = men.get(m);
      if (!P || !P.on) return;
      const o = P.o;
      o.drive = clamp(P.drive.x, 0, 1); o.gather = clamp(P.gather.x, 0, 1); o.reach = clamp(P.reach.x, 0, 1);
      o.look = clamp(P.look.x, 0, 1);
      if (o.drive + o.gather + o.reach + o.look < 0.01 && !P.feet.any) return;
      o.close = clamp(P.close.x, 0, 1); o.side = P.side || P.pref; o.rush = P.rush;
      o.to = wrap(P.to - m.frame.face);
      o.beat = F.play.t * 9 + m.seed;
      shape(m, o, P.feet, dt > step ? dt : step, m.cut);
    },
  };
}
