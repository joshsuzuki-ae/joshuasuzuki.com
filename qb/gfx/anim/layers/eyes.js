// The quarterback's own hands and throw, seen from his eyes.
// See index.js for the hooks a layer may have.
//
// The ball and both hands are laid out against the camera (eyes/view.js,
// eyes/motion.js) and the body is fitted under them (eyes/rig.js).
// Handoffs, shovels and falls keep the motion underneath.
import { releaseLag, playLead, isFlip } from "../../../js/gameday/motion.js";
import { snapDuration, SNAP_TIME } from "../../../js/gameday/ball.js";
import { clamp, lerp, smooth, wrap, damp } from "../locomotion/math.js";
import { B, P, Q, fkOf, blend, toLocal, copy } from "../skeleton.js";
import { stepGrip, setSocket } from "../grip.js";
import { mix, norm, qs } from "../vec.js";
import { createView, trackView, guessView, followView } from "./eyes/view.js";
import { createRig, fitOf, solve, newLayout } from "./eyes/rig.js";
import { createFrame, frameFor, carry, throwing, resting, throwOf, throwLength, sink } from "./eyes/motion.js";

const HOLDS = new Set(["pocket", "load", "carry", "ride"]);
const AFTER = new Set(["throw", "stand", "run", "backpedal", "shuffle", "wait"]);
const LOB = { bullet: 0, touch: 0.5, lob: 1 };
const lobOf = (type) => LOB[type] ?? 0;
const WIND = 0.42; // seconds of windup shown on a tape
const KEEP = 0.08; // seconds the socket rides on past the release
const RISE = 0.3; // seconds the hands take to come up into the picture

const shovel = (s, id) => { const r = id && s.byId && s.byId[id]; return !!r && r.routeKey === "shovel"; };
// On a tape the finished play's marks lie ahead of the moment shown.
const past = (s, at) => !!at && (!s.tape || typeof at !== "number" || s.t >= at);

// What this layer does now: "ready", "hold", "throw" or "".
export function modeOf(m, F) {
  const I = m.intent, s = F.play, q = m.it.pose, b = s.ball, k = I.kind;
  if (!I.eyes || !F.eye || !b || m.it.p !== s.qb && m.it.p.id !== (s.qb && s.qb.id)) return "";
  if (I.down || I.rising > 0 || Math.abs(q.fall || 0) > 0.05 || F.ctx.huddle) return "";
  // Spikes and kneels are staged from a camera of their own.
  if (F.frame && F.frame.coach) return "";
  if (F.eye[2] < 1.3 * (F.scale || 1)) return "";
  const d = s.drop || {};
  const mesh = !!d.mesh && (d.rpo || d.option);
  if (s.phase === "presnap") return k === "qbGun" && !d.run && !s.noPass && !(mesh && d.shovel) ? "ready" : "";
  if (s.phase === "live") {
    if (b.state !== "held" || s.carrier || !HOLDS.has(k) || d.run || s.noPass && !s.qbRunner) return "";
    if (mesh && d.shovel && !s.qbRunner && s.t < d.shovel) return "";
    if (s.throwQueue && shovel(s, s.throwQueue.id)) return "";
    if (s.tape && isFlip(s) && s.throwInfo.t - s.t < WIND) return "";
    return "hold";
  }
  const ti = s.throwInfo;
  if (!ti || isFlip(s) || !AFTER.has(k) || s.carrier === m.id || (F.holder && F.holder.id === m.id && b.state === "carried")) return "";
  if (s.phase === "dead" && !F.ctx.replay) return "";
  return s.t >= ti.t - 1e-6 && b.T > 0 ? "throw" : "";
}

// How far into its windup a taped throw is.
function tapedCock(s, t) {
  const ti = s.throwInfo;
  if (!ti || isFlip(s)) return 0;
  const first = snapDuration(s) + 0.05;
  const from = Math.max(first, Math.min(ti.t - WIND, (ti.commandT ?? ti.t) - 0.1));
  return smooth(Math.max(from, ti.t - 0.8), ti.t, t);
}

export default function create() {
  const V = createView(), K = createFrame();
  const S = { t: 0, snap: 0.3, under: false, set: 0, seed: 0, stride: 0, gait: 0, sway: [0, 0, 0], tuck: 0, guard: 0, cock: 0, lob: 0, rise: 1, ride: 0, side: 1, lean: 0 };
  const lay = newLayout(), from = newLayout();
  let R = null, who = null, mode = "", last = "", w = 0, fresh = true;
  let held = 0, grace = 0, size0 = 0, firm = 0, swung = false, cock0 = 0;
  const vel = [0, 0], kick = [0, 0];

  function reset(m) {
    if (!R || R.sk !== m.sk) R = createRig(m.sk);
    who = m; fresh = true; held = grace = 0; swung = false; S.seed = (m.seed % 100) / 10;
  }

  function sense(m, F, dt, cut) {
    const s = F.play, I = m.intent, d = s.drop || {}, ti = s.throwInfo, t = s.phase === "presnap" ? 0 : s.t + playLead(F.ctx);
    S.t = t; S.snap = snapDuration(s); S.under = S.snap <= SNAP_TIME.center;
    S.lean = 0;
    if (t < S.snap + 0.6 && Number.isFinite(s.ballX + s.los) && s.los - I.y > 1) S.lean = clamp(wrap(Math.atan2(s.los - I.y, s.ballX - I.x) - V.face), -0.8, 0.8);
    S.set = d.setTime > 0 && !d.boot ? d.setTime : 0;
    const ease = (x, to, half) => (cut ? to : x + (to - x) * damp(half, dt));

    // Footwork. The stride runs on the play's clock.
    const sp = I.speed;
    S.gait = ease(S.gait, smooth(0.4, 5, sp), 0.08);
    S.stride = t * 2 * Math.PI * 1.7;
    const c = Math.cos(V.face), n = Math.sin(V.face);
    const left = -I.vx * n + I.vy * c, fwd = I.vx * c + I.vy * n;
    if (cut) { vel[0] = left; vel[1] = fwd; kick[0] = kick[1] = 0; }
    // What the body has not caught up with yet.
    vel[0] = ease(vel[0], left, 0.12); vel[1] = ease(vel[1], fwd, 0.12);
    kick[0] = ease(kick[0], clamp((left - vel[0]) * 0.02, -0.08, 0.08), 0.04);
    kick[1] = ease(kick[1], clamp((fwd - vel[1]) * 0.012, -0.05, 0.05), 0.04);
    S.sway[0] = clamp(-kick[0] - left * 0.008 - V.turn * 0.012, -0.12, 0.12);
    S.sway[1] = -Math.abs(kick[1]) * 0.6;
    S.sway[2] = -kick[1];

    const live = s.phase === "live";
    if (live || cut) {
      const tucked = past(s, s.tucked), scr = !!s.scramble && past(s, s.scramble.t0 ?? true);
      // A tape takes any fast move for a run, the drop included.
      const running = s.tape ? s.qbRunner && !s.tucked && (I.y > s.los || (I.vy > 2 && t > (d.setTime || 0))) : s.qbRunner || I.kind === "carry";
      const tuck = live && (tucked || running) ? 1 : 0;
      const guard = live && !tuck && (scr || (!s.tape && s.escapeDir)) ? 1 : 0;
      if (s.tape && tucked && typeof s.tucked === "number") S.tuck = smooth(s.tucked, s.tucked + 0.3, t);
      // A tape marks no moment he took off, so once tucked there he stays so.
      else if (s.tape && !cut) S.tuck = Math.max(S.tuck, clamp(S.tuck + (tuck * dt) / 0.3, 0, 1));
      else S.tuck = cut ? tuck : clamp(S.tuck + ((tuck ? 1 : -1) * dt) / 0.3, 0, 1);
      S.guard = ease(S.guard, guard, 0.12);
      // An RPO: the ball held out for the back until it is pulled.
      let ride = 0;
      if (live && d.mesh && d.rpo && !d.shovel && !s.qbRunner) {
        const until = s.tape && ti ? Math.min(d.mesh, ti.t - 0.15) : d.mesh;
        if (s.tape || !(s.qbPulled || s.throwQueue)) ride = smooth(S.snap, S.snap + 0.2, t) * (1 - smooth(until - 0.1, until + 0.15, t));
        for (const it of F.items || []) if (it.p.routeKey === "mesh") {
          const x = it.x - I.x, y = it.y - I.y;
          S.side = ease(S.side, clamp((x * n - y * c) * 1.5, -1, 1), 0.15);
          break;
        }
      }
      S.ride = s.tape ? ride : ease(S.ride, ride, 0.05);
    }
    if (!live) return;

    // Windup.
    if (s.tape) {
      S.cock = tapedCock(s, t);
      S.lob = s.throwInfo ? lobOf(s.throwInfo.type) : 0;
      return;
    }
    if (cut) { S.cock = 0; S.lob = 0; held = grace = 0; }
    const q = s.throwQueue, W = F.windup && !shovel(s, F.windup.id) && !s.qbRunner ? F.windup : null;
    if (q || W) {
      held += dt; grace = 0.05;
      // A click is a tenth of a second; held on, it becomes a lob.
      const want = q ? lobOf(q.throwType || q.type2) : W.lob ? 1 : smooth(0.13, 0.26, held);
      S.lob = S.cock < 0.05 ? want : ease(S.lob, want, 0.04);
      const top = q || W.lob ? 1 : lerp(0.8, 1, smooth(0.1, 0.26, held));
      // Not before the snap is in his hands.
      if (t >= S.snap - 0.02) S.cock = Math.min(Math.max(S.cock, top), S.cock + dt / (q ? 0.16 : 0.18));
    } else if (grace > 0) grace -= dt; // the throw may land a tick after the hold ends
    else { held = 0; S.cock = Math.max(0, S.cock - dt / 0.28); }
  }

  function build(m, F, dt, size, cut) {
    const s = F.play, b = s.ball, f = fitOf(m.sk);
    const ti = s.throwInfo, lag = releaseLag(b);
    const since = mode === "throw" ? Math.max(0, s.t - (Number.isFinite(b.releaseT) ? b.releaseT : ti.t) + playLead(F.ctx)) : -1;
    if (mode !== "throw") size0 = size;
    else if (cut || !size0) size0 = size / flight(F, b, since);
    const T = throwOf(ti ? lobOf(ti.type) : 0);
    // Through the snap and the throw the hands keep close to the picture.
    const want = mode === "throw" ? 1 - smooth(lag + throwLength(T), lag + throwLength(T) + 0.4, since)
      : Math.max(S.cock, mode === "hold" ? 1 - smooth(0, 0.4, s.t - snapDuration(s)) : 0);
    firm = cut ? want : lerp(firm, want, damp(0.05, dt));
    followView(V, dt, cut, firm);
    sense(m, F, dt, cut);
    frameFor(K, V, f, size0);

    let on = false;
    lay.low = 0;
    if (mode !== "throw") {
      swung = false;
      S.rise = Math.min(1, S.rise + dt / RISE);
      carry(K, S, lay);
      on = mode === "hold";
    } else {
      if (!swung) {
        cock0 = cut || s.tape ? (s.tape ? 1 : 0) : S.cock;
        // A lob hurried into a bullet leaves from the lob's cock.
        if (cut || s.tape || S.cock <= 0) S.lob = lobOf(ti.type);
        if (s.tape || cut) { S.tuck = 0; S.guard = 0; S.ride = 0; }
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
    const O = toLocal(m.frame, V.at);
    solve(R, lay, size0, O, wrap(V.face - m.frame.face), wrap(V.trunk - V.face), m.pose, m.fk, on);
    return on;
  }

  // The way the ball flies, kept near the authored line.
  function aimOf(b, T) {
    const own = norm(T.let.nose);
    if (!b.from || !b.target || !(b.T > 0)) return own;
    const dx = b.target.x - b.from.x, dy = b.target.y - b.from.y, c = Math.cos(V.face), n = Math.sin(V.face);
    const v = norm([-dx * n + dy * c, (b.vz0 || 0) * b.T, dx * c + dy * n], own);
    return norm(mix(own, v, 0.6), own);
  }

  return {
    frame(F, dt, cut) { trackView(V, F, cut, dt); },
    intent(m, F, dt, cut) {
      if (!m.intent.eyes) return;
      if (cut || who !== m) reset(m);
      // A camera standing off behind him sees the body as others do.
      mode = V.outside ? "" : modeOf(m, F);
      if (cut) { S.rise = V.away && mode === "hold" && F.play.t > snapDuration(F.play) ? 0 : 1; V.away = false; }
      if (mode || w > 0) m.layer = "eyes";
    },
    hold(m, F, dt, size, below) {
      if (!m.intent.eyes || who !== m) return false;
      const cut = fresh || m.cut;
      if (!mode && (cut || w <= 0)) { w = 0; fresh = true; return false; }
      if (!V.seen) guessView(V, m, F, dt, cut);
      if (cut) {
        w = 1;
        // Taking over, the hands come up from under the picture.
        if (!m.cut) S.rise = mode === "hold" ? 0 : 1;
      } else w = clamp(w + (mode ? dt / 0.22 : -dt / 0.2), 0, 1);
      if (w <= 0) { fresh = true; return false; }
      const was = mode;
      if (!mode) mode = last;
      const on = build(m, F, dt, size, cut);
      last = mode; mode = was;
      fresh = false;
      const g = m.grip;
      if (w >= 1) {
        copy(m.pose, R.pose);
        m.fk.gq.set(R.fk.gq); m.fk.gp.set(R.fk.gp);
        stepGrip(g, "eyes", on ? 1 : 0, S.tuck > 0.5 || mode === "throw" ? 0 : 1, dt, true);
        g.on = on ? 1 : 0;
        return true;
      }
      // Handing over, once the hands have sunk out of sight.
      const e = smooth(0, 0.6, w);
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
