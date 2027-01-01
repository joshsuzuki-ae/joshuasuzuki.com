// Handoffs, meshes and fakes, seen from outside. The quarterback's body
// (handoff/giver.js) is laid over whatever moves him beneath, the back runs
// on locomotion's legs, and both men's arms and the ball between them are
// set together once everyone is posed (handoff/hands.js).
// See index.js for the hooks a layer may have.
import { clamp, lerp, smooth, wrap, damp } from "../locomotion/math.js";
import { stepGrip } from "../grip.js";
import { scrambling } from "../../../js/gameday/free-animation.js";
import { replayed, tackleAt } from "../sim-read.js";
import { createCalm, calmHands } from "./passer/hands.js";
import { DOWNFIELD, bearing, hasExchange, planFor, createClock, timeIt, near, plannedOption, runsThrough } from "./handoff/plan.js";
import { createSpace, spaceAt } from "./handoff/space.js";
import { createGiver, shapeOf, shareAt, stepGiver } from "./handoff/giver.js";
import { createHands, resetHands, backShare, readyShare, layHands, calmHold } from "./handoff/hands.js";
import { handFeet } from "./handoff/body.js";
import { laidFake } from "../avoid.js";

const OURS = new Set(["ride", "mesh", "ball", "pocket", "flip", "rise", "qbGun", "qbUnder"]);
const BUSY = new Set(["block", "contact", "catch", "shed", "shoved", "fall"]);
const SHIFT = new Set(["clear", "space", "second"]);
const hyp = Math.hypot;
const KEYS = ["qx", "qy", "bx", "by", "qvx", "qvy", "bvx", "bvy"];

function toLegs(I) {
  I.why = ""; I.over = ""; I.legs = true; I.source = "locomotion"; I.partner = null;
  const H = I.hands; H.pin = H.world = H.meet = H.press = H.open = H.reach = 0;
}
const itemOf = (F, id) => {
  const L = F.items;
  for (let i = 0; i < L.length; i++) if (L[i].p.id === id) return L[i];
  return null;
};
// How much of him a contact has.
const held = (m) => (m.owned > 0 && !m.over && !(m.took && SHIFT.has(m.took.kind)) ? m.owned : 0);
// A back getting set to block may still finish selling the fake.
const setting = (m) => !!m.took && m.took.kind === "set";

export default function create() {
  const K = createClock(), S = createSpace(), E = createSpace(), H = createHands();
  const mem = { kept: -1, old: false, due: 0 }, calm = createCalm(), mate = { x: 0, y: 0 };
  let X = null, shape = null, of = null, qi = null, bi = null, giver = null;
  let on = false, t = 0, after = 0, lastT = -1, fresh = true, over = false, taped = false;
  let allow = true, quit = false, back = 1, backQuit = false, known = "", eased = false, dead = 1;
  let sells = null, sellsTill = 0, through = false, easing = 0;
  let gave = 0, once = false, steer = 0, steerW = 0, face = 0, faceW = 0, w = 0, wb = 0, soft = 0, letGo = false;

  const stop = () => {
    if (giver) { giver.on = false; giver.left = false; }
    on = false; X = null; calm.seen = calm.live = 0; easing = 0; qi = bi = null; w = wb = 0;
    resetHands(H);
  };
  const reset = () => {
    stop();
    mem.kept = -1; mem.due = 0; mem.old = false; soft = 0; letGo = false; allow = true; quit = backQuit = false; back = 1; known = ""; eased = false; dead = 1;
    steerW = faceW = gave = 0; once = false; after = 0; over = false; fresh = true;
    for (const k of KEYS) E[k] = 0;
  };

  // Whether something else needs the quarterback now.
  function taken(s, m) {
    const I = m.intent;
    if (I.down || I.rising > 0 || I.why === "fall") return true;
    if (!m.cut && !fresh && held(m) > 0.3) return true;
    if (K.known === "give") return false;
    if (X.kind === "read") return false;
    if (scrambling(s) && (X.kind === "fake" || t < X.T - 0.05)) return true;
    if (s.scramble && t >= (s.scramble.t0 || 0)) return true;
    if (tackleAt(s, t)) return true;
    return s.phase !== "live" && !K.flip && !(K.rel < Infinity);
  }

  return {
    frame(F, dt, cut) {
      const s = F.play, ctx = F.ctx;
      // A back on a path laid for a fake runs it through before he settles
      // to block. Decided in first person too, where contact is recorded.
      const L = s && s.mesh && s.mesh.kind === "fake" && s.phase === "live" && !ctx.huddle ? laidFake(s) : null;
      sells = L && !(s.free && scrambling(s)) ? L.id : null;
      if (L) { const off = s.playAction && Number.isFinite(s.playAction.off) ? s.playAction.off : Infinity; sellsTill = Math.min(L.t + 0.35, Math.max(off, L.t - 0.1)); }
      // So does the back of a planned option, also one kept in to block.
      through = !L && !!s && !!s.mesh && (s.phase === "live" || s.phase === "air") && !ctx.huddle && plannedOption(s);
      if (through) { sells = s.mesh.rb; sellsTill = runsThrough(s); }
      if (!hasExchange(s) || F.eye || ctx.huddle || s.phase === "presnap" || !(s.t >= 0)) {
        if (of) { stop(); of = null; }
        return;
      }
      // A replay's aftermath plays straight on without its tape.
      const seen = replayed(s, ctx), tail = !seen && taped && !cut && of === s.offense && s.phase === "dead" && Math.abs(s.t - lastT) < 0.1;
      const old = seen || tail;
      // A handoff pressed between two ticks may step the clock back a hair.
      const slip = !old && !cut && s.t < lastT && lastT - s.t < 0.06;
      if (cut || of !== s.offense || old !== taped || (s.t < lastT - 1e-6 && !slip)) reset();
      of = s.offense; taped = mem.old = old; lastT = s.t;
      if (over) return;
      // The play's clock stops at the whistle; this one runs on.
      if (s.phase === "dead") after = fresh ? ctx.deadFor || 0 : after + dt;
      t = s.t + after;

      // A live fake may be planned again until shortly before it.
      if (!X || (X.kind === "fake" && !X.laid && !old && !quit && t < X.T - 0.6)) {
        const N = planFor(s, F);
        if (!N) {
          if (!X) { if (t > 0.6 || old || !s.drop.fake || s.phase !== "live") over = true; return; }
          quit = backQuit = true;
        } else if (!X) {
          X = N; shape = shapeOf(X);
          if (fresh && (s.phase === "dead" || t > X.T + 4)) { stop(); over = true; return; }
        } else {
          X.T += (N.T - X.T) * damp(0.15, dt);
          if (N.side !== X.side && t < 0.1) { X = N; shape = shapeOf(X); }
        }
      }
      qi = itemOf(F, X.qb); bi = itemOf(F, X.id);
      if (!qi || !bi) { stop(); over = true; return; }
      timeIt(X, s, F, F.last(X.qb), mem, K);
      if (fresh && K.skip && !X.option) { stop(); over = true; return; }
      if (fresh && K.known && t > Math.max(K.e1, K.c1 + 0.8) && (K.known === "keep" || X.carried || X.laid)) { stop(); over = true; return; }

      const px = S.qx, py = S.qy, pbx = S.bx, pby = S.by;
      spaceAt(X, K, s, t, F.scale || 1, qi, bi, S);
      // What a surprise decision moves is carried off.
      if (!fresh && K.known !== known) { E.qx = px - S.qx; E.qy = py - S.qy; E.bx = pbx - S.bx; E.by = pby - S.by; eased = true; }
      known = K.known;
      if (eased) {
        const r = 1 - damp(0.1, dt);
        E.qx *= r; E.qy *= r; E.bx *= r; E.by *= r;
        S.qx += E.qx; S.qy += E.qy; S.bx += E.bx; S.by += E.by;
        if (Math.abs(E.qx) + Math.abs(E.qy) + Math.abs(E.bx) + Math.abs(E.by) < 1e-3) eased = false;
      }
      if (s.phase === "dead") {
        // After the whistle he drifts back to where the game has him.
        dead = 1 - smooth(0.6, 3, after);
        const rate = (1 - smooth(0.6, 3, after + 0.02) - dead) / 0.02;
        for (const k of KEYS) S[k] *= dead;
        if (dead > 0) { S.qvx += (S.qx / dead) * rate; S.qvy += (S.qy / dead) * rate; S.bvx += (S.bx / dead) * rate; S.bvy += (S.by / dead) * rate; }
      }
      on = true;
    },

    intent(m, F, dt, cut) {
      if (sells !== null && m.id === sells && F.play.t < sellsTill) {
        const I = m.intent, q = m.it.pose;
        if (I.kind === "block" && I.why === "block" && m.anim && !q.engaged && !I.partner && !m.it.v && (through || !(q.rise < 0.5))) {
          toLegs(I); I.kind = I.speed > 0.6 ? "run" : "stand"; I.fade = 0.3;
        }
        if (through && I.legs && !I.why && !I.down && !(I.rising > 0) && !q.engaged && m.layer !== "stance") {
          // Faces the way he runs, also once the ball is thrown.
          const u = smooth(0.4, 1.4, I.speed / (F.scale || 1)) * (1 - smooth(sellsTill - 0.3, sellsTill, F.play.t));
          if (u > 0) {
            I.face += wrap(DOWNFIELD + clamp(wrap(Math.atan2(I.vy, I.vx) - DOWNFIELD), -1.6, 1.6) - I.face) * u;
            I.look *= 1 - u; I.chest *= 1 - u; I.bow *= 1 - u;
            if (I.kind === "shuffle" && u > 0.5) I.kind = "run";
          }
        }
        if (through && !I.why && (!m.layer || m.layer === "trench")) m.layer = "handoff";
      }
      if (!on) return;
      if (m.id === X.qb) giverIntent(m, F, dt, cut || fresh);
      else if (m.id === X.id) backIntent(m, F, dt, cut || fresh);
    },

    loco(m, inp) {
      if (!on || m.id !== X.id) return;
      // Through the mesh he faces the way this has him.
      const T = inp.steer;
      if (steerW > 0) {
        const u = smooth(0, 1, steerW);
        if (T && T.on) { T.give = Math.max(T.give, u); if (steerW >= 1) T.close = true; }
        if (!once) inp.face += wrap(steer - inp.face) * u;
      }
      const g = inp.gait;
      if (g && wb > 0) {
        if (Number.isFinite(g.arms)) g.arms *= 1 - wb;
        if (Number.isFinite(g.most)) g.most = Math.min(g.most, lerp(1, 0.5, wb));
      }
    },

    base(m, F, dt) {
      if (!on || m.id !== X.qb) return;
      const C = m.qb, s = F.play, D = C && C.on && C.drop && typeof C.drop === "object" ? C.drop : null;
      if (C && X.kind === "fake") {
        if (quit || t > K.c1) C.fakeDone = true;
        else if (C.met != null) C.met = Math.max(C.met, K.c1);
      }
      if (!giver || giver.m !== m) giver = m.exch = createGiver(m);
      if (!allow && !giver.on) { w = 0; return; }
      mate.x = bi.x + S.bx; mate.y = bi.y + S.by;
      let look = NaN;
      const foe = s.conflictId != null && X.kind !== "run" && X.kind !== "fake" ? itemOf(F, s.conflictId) : null;
      if (foe) look = bearing(foe.x - m.frame.x, foe.y - m.frame.y);
      const aim = D && D.on && Number.isFinite(D.chest) ? wrap(D.chest - DOWNFIELD) : NaN;
      const aimHip = Number.isFinite(aim) && Number.isFinite(D.hip) ? wrap(D.hip - DOWNFIELD) : NaN;
      // Beneath a body wholly this one's, the passer has no pose of his own to carry off.
      if ((X.option || (X.kind === "fake" && X.laid)) && C && C.took && giver.on && giver.w >= 1 && !m.cut && K.known === "keep" && K.rel < Infinity && !K.flip) C.took = null;
      stepGiver(giver, m, X, shape, K, s, t, dt, m.cut, mate, look, allow, aim, aimHip);
      w = giver.on ? giver.w : 0;
      // While hidden, the stepper beneath keeps its feet under these.
      if (m.cut) letGo = false;
      if (!letGo && w >= 1 && C && C.on && C.feet && !C.free && !(D && D.on) && !(C.th && C.th.G)) {
        handFeet(giver, m, C, dt);
        if (K.known === "keep" && t + dt >= (X.kind === "fake" ? K.c1 : K.e0 - 0.05)) letGo = true;
      } else if (w < 1 && w > 0) letGo = true;
    },

    hold(m, F, dt, size, below) {
      if (!on || m.id !== X.qb || w <= 0) return false;
      const g = m.grip, I = m.intent;
      if (w < 1) { below(); return true; }
      const has = I.ball.on > 0 || (F.holder && F.holder.id === m.id && F.play.phase === "live" && t > Math.min(X.snap * 0.55, X.snap * 0.7 - 0.07));
      const style = K.out === "keep" && t > K.p1 ? (X.kind === "read" ? "tuck" : "pocket") : "belly";
      if (has) {
        stepGrip(g, style, 1, style === "tuck" ? 0 : 1, dt, m.cut);
        if (g.on < 1) g.on = Math.max(g.on, clamp((t / X.snap - 0.4) / 0.28, 0, 1));
      } else stepGrip(g, "", 0, 0, dt, true);
      return true;
    },

    all(list, F, dt) {
      if (!on) return;
      const q = F.man(X.qb), b = F.man(X.id);
      if (!q) { stop(); over = true; return; }
      const wq = w * (1 - held(q));
      let took = b ? held(b) * (setting(b) ? soft : 1) : 0;
      if (b && X.kind === "fake" && X.laid) {
        // A block may own him at once and show over a few frames. His arms
        // come out of the fake as it does.
        took = Math.min(took, smooth(0, 0.6, b.mix ?? 1));
        gave = fresh || b.cut ? took : gave + clamp(took - gave, -dt / 0.25, dt / 0.2);
        took = gave;
      }
      const wbb = b ? back * (1 - took) : 0;
      if (wq > 1e-3 || (b && Math.max(backShare(X, K, t), readyShare(X, K, t)) * wbb > 1e-3)) {
        let aim = null;
        if (K.flip) {
          const ti = F.play.throwInfo, ball = F.play.ball, to = ti && (ti.aim || ball.aim || ball.target);
          if (to) aim = [to.x, to.y];
          else if (X.option && F.play.throwQueue) { const r = itemOf(F, F.play.throwQueue.id); if (r) aim = [r.x + (r.p.vx || 0) * 0.3, r.y + (r.p.vy || 0) * 0.3]; }
        }
        H.face = steer; H.faceW = smooth(0, 1, steerW);
        layHands(H, q, b, X, shape, K, t, dt, fresh || q.cut || (!!b && b.cut), wq, wbb, aim);
      } else if (H.on || H.bon || H.ron) resetHands(H);
      easeOut(q, wq, dt);
      // Whoever eases his hands next starts from where they are drawn.
      if (q.calm && (wq > 0 || easing > 0)) { q.calm.live = 0; calmHands(q.calm, q, false, dt); }
      fresh = false;
      if (easing > 0 || steerW > 0 || faceW > 0 || w > 0 || (b && backShare(X, K, t) * back > 1e-3)) return;
      const left = hyp(S.qx, S.qy) + hyp(S.bx, S.by) > 1e-3;
      if (!left && (t > Math.max(K.e1, K.c1 + 0.8) || (quit && back <= 0) || dead <= 0)) { stop(); over = true; }
    },
  };

  // Out of an option or a fake into a throw, his hands are eased across the handover
  // and a moment past it.
  function easeOut(q, wq, dt) {
    if (X.kind === "run" || X.kind === "read" || (X.kind === "fake" && !X.laid) || K.flip) return;
    if (q.cut || fresh) { calm.seen = calm.live = 0; easing = 0; }
    const throws = K.known === "keep" && (K.rel < Infinity || K.hurry > 0 || (giver && giver.hurry > 0));
    const free = !q.intent.down && !(q.owned > 0.05) && !(q.leaving > 0) && !q.intent.eyes;
    if (throws && free && wq > 1e-3 && wq < 1 && calm.seen) { calmHold(calm, q, true, dt, H.left); easing = 0.3; }
    else if (throws && free && wq <= 1e-3 && easing > 0) {
      easing -= dt;
      calmHands(calm, q, easing > 0.2, dt);
      if (easing <= 0) { easing = 0; calm.seen = calm.live = 0; }
    } else {
      easing = 0;
      if (wq > 1e-3) { calm.live = 0; calmHands(calm, q, false, dt); } else calm.seen = calm.live = 0;
    }
  }

  function giverIntent(m, F, dt, first) {
    const I = m.intent, s = F.play;
    if (!quit && taken(s, m)) quit = true;
    allow = !quit && !I.eyes;
    if (S.qx || S.qy || S.qvx || S.qvy) { I.x += S.qx; I.y += S.qy; I.vx += S.qvx; I.vy += S.qvy; I.speed = hyp(I.vx, I.vy); }
    const share = allow ? (!first && giver && giver.left ? 0 : shareAt(K, t)) : first || !giver || !giver.on ? 0 : giver.w;
    if (I.down || I.eyes) { faceW = 0; return; }
    const give = K.out === "give", keep = K.out === "keep";
    if (share > 0) {
      if (m.pace) m.pace.wary = 0.3;
      if (m.qb && X.kind === "fake") {
        if (quit || t > K.c1) m.qb.fakeDone = true;
        else if (m.qb.met != null) { m.qb.met = Math.max(m.qb.met, K.c1); if (!m.qb.free && m.qb.fakeDone && t < K.c1) m.qb.fakeDone = false; }
      }
      if (share > 0.5) m.layer = "handoff";
      // Beneath him stand the legs he will be handed back to.
      if (OURS.has(I.why) || (I.why && !I.legs && !BUSY.has(I.why) && I.why !== "load" && I.why !== "throw" && I.why !== "catch" && I.why !== "rising")) {
        if (allow || share > 0.5) {
          toLegs(I);
          if (I.kind === "ride" || I.kind === "mesh" || I.kind === "flip" || I.kind === "qbGun" || I.kind === "qbUnder") I.kind = X.kind === "fake" || (keep && X.kind === "rpo") ? "pocket" : I.speed > 0.6 ? "run" : "stand";
        }
      }
      if (allow && share > 0.5) {
        if (give) { I.ball.both = 0; I.hands.meet = 0; }
        else if (I.ball.on && keep && X.kind === "read") { I.ball.style = "tuck"; I.ball.both = 0; I.hands.meet = 0; }
        else if (I.ball.on && !keep) { I.ball.style = "both"; I.ball.both = 1; I.hands.meet = 0; }
      }
    }
    // Locomotion beneath faces the way this has him, then lets go.
    const mine = give || (keep && (X.kind === "read" || X.kind === "shovel"));
    if (mine && giver && giver.on && share > 0.5 && !first) { face = DOWNFIELD + giver.hip; faceW = 1; }
    else if (mine && first && share > 0.5) { face = DOWNFIELD + (give ? shape.out : shape.end); faceW = t > K.b1 ? 1 : 0; }
    else faceW = first ? 0 : Math.max(0, faceW - dt / 0.6);
    if (faceW > 0) {
      const u = smooth(0, 1, faceW);
      I.face += wrap(face - I.face) * u;
      I.look *= 1 - u; I.chest *= 1 - u; I.bow *= 1 - u;
    }
  }

  function backIntent(m, F, dt, first) {
    const I = m.intent, s = F.play, give = K.out === "give";
    H.stood = m.layer === "stance";
    const hit = I.down || I.rising > 0 || I.eyes || (give && !!tackleAt(s, t));
    const busy = BUSY.has(I.why) || (!first && held(m) > 0.3 && !setting(m));
    soft = K.known ? smooth(K.c1 - 0.05, K.c1 + 0.2, t) : 0;
    // Getting set to block, he finishes the fake first.
    const sets = I.why === "block" && !m.it.pose.engaged && (first || held(m) <= 0.3 || setting(m));
    if (hit || (busy && t > K.c1 + (sets ? 0.05 : -0.05)) || (quit && t < K.c0) || (s.phase === "dead" && !give)) backQuit = true;
    if (backQuit) back = first ? 0 : Math.max(0, back - dt / (hit ? 0.15 : 0.3));
    wb = backShare(X, K, t) * back;
    if (S.bx || S.by || S.bvx || S.bvy) {
      I.x += S.bx; I.y += S.by; I.vx += S.bvx; I.vy += S.bvy; I.speed = hyp(I.vx, I.vy);
    }
    if (hit) { steerW = 0; return; }
    const until = give ? K.c1 + 0.8 : Math.max(K.c1 + 0.7, X.laid && X.off < Infinity ? Math.min(X.off, K.c1 + 1) : 0);
    if (t < until && !(backQuit && back <= 0)) {
      if (m.pace) m.pace.wary = 0.3;
      if (!busy && m.anim) {
        if (I.why === "mesh" || I.kind === "mesh" || (give && I.why === "ball")) {
          toLegs(I);
          if (I.kind === "mesh") I.kind = I.speed > 0.6 ? "run" : "stand";
        } else if (!I.why) I.hands.pin = 0;
        if (give && I.ball.on) {
          I.ball.style = "tuck"; I.ball.both = 0; I.hands.meet = 0;
          if (I.over === "right") { I.over = ""; I.hands.reach = 0; }
        }
      }
      if (wb > 0.3 && !busy) m.layer = "handoff";
    }
    // He comes through the mesh facing the way he runs, opened a little
    // toward the quarterback.
    const free = !backQuit && !busy && s.phase !== "dead";
    // Out of a laid fake a back on a route turns onto it at once, and one
    // who blocks squares up over what is left of the fake.
    const fakes = X.kind === "fake" && X.laid;
    const runsOn = fakes && X.next === "route" ? smooth(K.c1 - 0.08, K.c1 + 0.25, t) : 0;
    const squares = fakes && X.next === "block" ? clamp(X.off - 0.1, K.c1 + 0.45, K.c1 + 0.7) : K.c1 + 0.45;
    const want = free ? smooth(Math.max(0, K.c0 - 0.8), Math.max(0.15, K.c0 - 0.35), t) * (K.known ? 1 - smooth(K.c1 + 0.05, squares, t) : 1) : 0;
    steerW = first ? want : steerW + clamp(want - steerW, -dt / 0.35, dt / 0.3);
    if (steerW > 0) {
      const v = I.speed / (F.scale || 1);
      const cross = X.style === "cross", most = cross ? (X.laid || X.fore ? 1.1 : 0.95) : X.style === "open" ? 0.5 : 0.55;
      let goal = X.laid || X.fore ? bearing(X.dx, X.dy) : cross ? -X.side * 0.9 : X.style === "open" ? -X.side * 0.2 : X.from * 0.2;
      const way = near(bearing(I.vx, I.vy), goal);
      if (X.laid || X.timed) goal = lerp(goal, way, smooth(1.2, 2.5, v) * (X.fore && !give ? 0.35 : cross ? 0.5 : 0.6));
      else goal = lerp(goal, way, smooth(2.2, 4, v));
      // Out of his stance he turns only as he gets going.
      const going = smooth(0.1, Math.max(0.3, K.c0 - 0.2), t);
      goal = DOWNFIELD + clamp(goal + X.near * 0.1, -most, most) * lerp(0.4, 1, going);
      if (runsOn > 0) goal += clamp(wrap(I.face - goal), -1.6, 1.6) * runsOn;
      steer = first || steerW <= dt / 0.3 + 1e-9 ? goal : steer + wrap(goal - steer) * damp(0.1, dt);
      // Letting go after a fake, he is turned here alone, over the whole ease.
      once = fakes && t > K.c1;
      I.face += wrap(steer - I.face) * smooth(0, 1, steerW);
    }
  }
}
