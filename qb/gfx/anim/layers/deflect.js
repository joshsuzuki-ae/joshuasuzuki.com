// Hands up in a passing lane, and the touch that decides a throw.
// Reads s.reaches ("bat", "lane") and s.ballTouch with `lane`.
// See index.js for the hooks a layer may have.
import { deflects, laneTouch, touchAhead, reachOf, handedOn, anyLane, thrown, strikes, hitReach } from "./deflect/read.js";
import { ballHeightAt } from "../../../js/sim/ball.js";
import { createDeflect, foresee, begin, stop, stepDeflect, poseDeflect, holds, holdDeflect } from "./deflect/pose.js";

export default function create() {
  let live = false, air = false, ahead = null, touch = null, now = 0, was = NaN, told = NaN, still = 0, of = null;

  const B0 = {}, K0 = { t: 0, x: 0, y: 0, z: 0, part: "", kind: "body", lane: true, out: null };

  // What is about to meet this man, where that can be told.
  function coming(s, m, r) {
    const b = s.ball;
    if (ahead) return ahead.by === m.id && ahead.t - now < (r ? 1 : 0.25) && !(r && (ahead.part === "hand" || ahead.part === "hands" || ahead.kind === "tip")) ? ahead : null;
    if (s.ballTouch && s.ballTouch.t > s.t) return null;
    // A man going up to tip it meets it with his hand.
    if (r && r.kind === "lane" && hitReach(s, s.t) === r) return null;
    const p = m.it.p;
    if (!strikes(s, p, p.x, p.y, p.vx || 0, p.vy || 0, s.t - b.releaseT, 0.2, B0)) return null;
    const t = b.releaseT + B0.e;
    const k = B0.e / b.T;
    K0.t = t; K0.x = b.from.x + (b.target.x - b.from.x) * k; K0.y = b.from.y + (b.target.y - b.from.y) * k; K0.z = ballHeightAt(b, B0.e); K0.part = B0.part;
    return K0;
  }

  return {
    frame(F, dt, cut) {
      const s = F.play, b = s.ball;
      live = air = false; touch = ahead = null;
      if (!deflects(s) || !b || s.phase === "presnap" || !(thrown(s) || (b.state === "held" && anyLane(s)))) { was = NaN; return; }
      const lead = F.loose ? 0 : F.ctx.lead || 0, tail = s.incompleteTail;
      let t = s.t + lead;
      if (s.phase === "dead") {
        const after = F.ctx.replay ? 0 : F.ctx.deadFor || 0;
        if (tail && Number.isFinite(tail.missT)) {
          if (tail.active) t = tail.missT + (tail.elapsed || 0) + lead;
          else if (F.ctx.replay && Number.isFinite(tail.missTapeT)) t = tail.missT + Math.max(0, t - tail.missTapeT);
          else t = tail.missT + tail.duration + after;
        } else t += after;
        // A clock that has stopped leaves him the picture's.
        const clock = t;
        if (!cut && of === s.offense && was === was) {
          still = clock > told + 1e-6 ? 0 : still + dt;
          t = Math.max(clock, was + (still > 0.05 ? dt : 0));
        } else still = 0;
        told = clock;
      } else { told = t; still = 0; }
      was = now = t; of = s.offense;
      touch = laneTouch(s, Math.max(now, s.t));
      air = b.state === "air" && thrown(s) && !touch;
      ahead = air ? touchAhead(s, s.t) : null;
      live = air || !!touch || anyLane(s);
    },

    intent(m, F, dt, cut) {
      let D = m.deflect;
      if (!live) { if (D && D.on) stop(D, m); return; }
      const s = F.play, I = m.intent;
      if (D && D.on && (cut || I.eyes || D.of !== s.offense || (D.key >= 0 && D.key !== s.ball.releaseT))) stop(D, m);
      if (I.eyes || m.it.p === s.qb) return;
      const k = touch && touch.by === m.id ? touch : null;
      let r = reachOf(s, m.id, Math.max(now, s.t));
      // The catch has taken him over: let go of him.
      if (r && !k && handedOn(s, r, Math.max(now, s.t))) r = null;
      if (D && D.on && !k && !D.k && D.r && !D.yields && handedOn(s, D.r, Math.max(now, s.t))) { D.yields = true; D.ahead = false; if (m.reach) m.reach.open = 0; }
      // A reach begun after a hit on his body was foreseen, or after an
      // earlier reach of his, takes him over.
      if (D && D.on && !D.k && r && r !== D.r && r.kind === "lane" && (k ? Math.abs(r.t - k.t) < 0.15 : r.t > now && (D.ahead || D.quit || D.yields || D.mode !== "go" || !D.r))) begin(D, m, F, r, k, now, cut);
      else if (D && D.on && k && !D.k && k.kind === "tip" && D.hands * D.live < 0.3 && (D.ahead || D.quit || D.yields || (D.r && Math.abs(D.r.t - k.t) > 0.15))) begin(D, m, F, r && Math.abs(r.t - k.t) < 0.15 ? r : null, k, now, cut);
      const soon = air && !k ? coming(s, m, r) : null;
      if (soon && !(D && D.on && D.mode !== "go" && !D.ahead)) {
        D = m.deflect ||= createDeflect();
        if (!D.on && r) begin(D, m, F, r, null, now, cut);
        D.dt = dt || 0;
        foresee(D, m, F, soon, now, cut);
      } else if (D && D.on) {
        // A later reach of his takes over once this one is past.
        if (r && r !== D.r && !k && D.u > 0.1 && r.t > now && r.t0 > D.r?.t0) begin(D, m, F, r, null, now, cut);
      } else {
        if (!r && !k) return;
        if (k && (!r || Math.abs(r.t - k.t) > 0.15)) r = reachOf(s, m.id, k.t);
        const t = k ? k.t : r.t;
        if (now - t > 0.6 || (k && !k.out && !I.ball.held)) return;
        if (!k && s.ball.state !== "air" && s.ball.state !== "held" && now < t) return;
        // Already called off.
        if (!k && r.t1 != null && r.t1 <= r.t + 1e-6 && now >= r.t1) return;
        if (!k && s.ball.state === "held" && r.hit === false && !s.tape && !s.throwQueue) return;
        D = m.deflect ||= createDeflect();
        begin(D, m, F, r, k, now, cut);
      }
      D.dt = dt || (F.tape && F.shift > 0 ? Math.min(0.1, F.shift) : 0);
      stepDeflect(D, m, F, k, now, D.dt, cut);
    },

    hold(m, F, dt, size, below) {
      const D = m.deflect;
      if (!holds(D)) return false;
      return (D.posed2 = holdDeflect(D, m, F, D.dt, size, below));
    },

    post(m, F) {
      const D = m.deflect;
      if (!D || !D.on) return;
      if (D.posed2) { D.posed2 = false; return; }
      // Once the ball is tucked away the carry has him.
      if (D.mode === "held") return;
      poseDeflect(D, m, F, D.dt);
    },
  };
}
