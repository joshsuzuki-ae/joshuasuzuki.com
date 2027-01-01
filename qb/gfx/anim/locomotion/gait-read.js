// What the play tells locomotion about one runner's body and how free he
// is to show his effort (gait-drive.js). Only reads the simulation.
import { clamp, smooth } from "./math.js";
import { measured, replayed, shiftOf, breakNear, breakdownAt, moveAt, tackleAt } from "../sim-read.js";
import { runsScreenRoute, screenStart } from "../../../js/sim/screen-play.js";
import { createGaitInput, TOP, A0 } from "./gait-drive.js";

const SLOTS = 7, HZ = 60; // a recorded step: x, y, facing, vx, vy, ...

// Whether his running is general running.
function runs(p, I, s, yac) {
  if (I.eyes || p === s.qb) return false;
  const pos = p.pos;
  if (pos === "OL" || pos === "DL" || pos === "EDGE" || pos === "QB") return false;
  if (p.side === "D") return yac || !(p.rush && p.rush.phase !== "dropped");
  if (s.carrier === p.id) return true;
  const r = p.route;
  return !(p.block || p.screenBlock || (r && (r.block || r.stalk)) || p.status === "blocking");
}

// Along-path acceleration around the moment a tape shows, or NaN.
function taped(tape, s, id) {
  const rec = tape && tape.recording, R = rec && rec.state, f = rec && rec.frames;
  if (!R || !f || !f.length || !R.offense || !R.defense || R.offense !== s.offense) return NaN;
  const n = R.offense.length;
  if (f[0].length !== (n + R.defense.length) * SLOTS + 5) return NaN;
  let k = -1;
  for (let i = 0; i < n && k < 0; i++) if (R.offense[i].id === id) k = i;
  for (let i = 0; i < R.defense.length && k < 0; i++) if (R.defense[i].id === id) k = n + i;
  if (k < 0) return NaN;
  const i = clamp(Math.floor(tape.step) || 0, 0, f.length - 1), a = Math.max(0, i - 9), b = Math.min(f.length - 1, i + 6);
  if (b - a < 4) return NaN;
  const o = k * SLOTS + 3, A = f[a], B = f[b];
  return ((Math.hypot(B[o], B[o + 1]) - Math.hypot(A[o], A[o + 1])) * HZ) / (b - a);
}

// How near the closest opponent he is closing on is, in rig units.
function roomAhead(F, I, k, side) {
  const sp = Math.sqrt(I.vx * I.vx + I.vy * I.vy), items = F.items;
  if (sp < 1 || !items) return 9;
  const ux = I.vx / sp, uy = I.vy / sp, x = I.x, y = I.y, far = 2.5 * k, inv = 1 / k;
  let room = 9;
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    let dx = it.x - x, dy = it.y - y;
    if (dx > far || dx < -far || dy > far || dy < -far || !it.p || it.p.side === side) continue;
    dx *= inv; dy *= inv;
    const f = dx * ux + dy * uy;
    if (f < 0.2 || f >= room || Math.abs(dx * uy - dy * ux) > 0.6) continue;
    // A man running along ahead of him leaves room to drive.
    if (sp - ((it.p.vx || 0) * ux + (it.p.vy || 0) * uy) < 1.5) continue;
    room = f;
  }
  return room;
}

// Whether screen-play.js runs his route: a screen or bubble man slipping out.
function slips(p, s) {
  const r = p.route;
  if (!r || r.run) return false;
  const sc = s.screen;
  if (r.legal) {
    const R = sc && sc.rules && (sc.rules.id === p.id ? sc.rules : sc.men && sc.men[p.id]);
    return !!(R && R.body);
  }
  return !!r.pts && runsScreenRoute(s, p);
}

// Whether he runs on the measured body just now. Options and the scramble
// drill keep the earlier legs inside a snap on the measured one.
function onBody(p, s) {
  if (!measured(s)) return false;
  const A = p.attrs;
  if (A && A.body !== undefined && A.body !== 2) return false;
  if (s.phase !== "live" && s.phase !== "air") return !(s.carrier && s.qb && s.carrier === s.qb.id);
  const sc = s.scramble, drill = !!sc && (!Number.isFinite(sc.t0) || s.t - sc.t0 > 0.3);
  if (p.side === "D") return !(drill && (s.free || s.qbRunner));
  if (drill) return false;
  const r = p.route;
  return !(r && A && A.was && !r.run && !p.breaks) || slips(p, s);
}

// How close a planned break he means to make is, 0..1.
function nearBreak(p, t) {
  const b = breakNear(p, t);
  if (!b || !Number.isFinite(b.t) || t <= b.t - 1.25) return 0;
  // A break the coverage decides is only followed once he is in it.
  if (b.covert && t < b.t) return 0;
  const size = Math.abs(b.turn || 0);
  // A bend he builds speed through is still part of the drive.
  const lost = b.vIn > 0 && b.vCut > 0 ? smooth(0.02, 0.12, 1 - b.vCut / b.vIn) : 1;
  const sharp = b.kind === "stop" ? 1 : b.kind === "square" ? 0.6 + 0.4 * smooth(1, 1.5, size) : 0.35 * smooth(0.5, 1, size) * (0.3 + 0.7 * lost);
  if (sharp <= 0) return 0;
  // brakeT marks his fastest moment, which may lie well back.
  const from = clamp(Number.isFinite(b.brakeT) ? b.brakeT : b.t, b.t - 0.8, b.t - 0.25), done = Number.isFinite(b.doneT) ? b.doneT : b.t + 0.3;
  // Out of it he drives again.
  return sharp * smooth(from - 0.45, from - 0.05, t) * (1 - smooth(b.t, Math.max(done, b.t + 0.15), t));
}

// Share of his acceleration a receiver gives on his route, as route-run.js
// has it: backs and tight ends leave the line harder, and everyone comes
// out of a square cut at half.
function routeDrive(p, t) {
  const pos = p.pos, d = pos === "TE" ? 1.22 : pos === "RB" || pos === "FB" ? 1.1 : 1, L = p.breaks;
  if (L) for (let i = L.length - 1; i >= 0; i--) {
    const b = L[i];
    if (b.kind === "square" && t >= b.t && !(b.off != null && b.off <= b.t)) return d * 0.6;
  }
  return d;
}

function helps(T, id, t) {
  const H = T.helpers;
  if (H) for (let i = 0; i < H.length; i++) if (H[i] && H[i].id === id && !(t < H[i].t)) return true;
  return false;
}

const AGAIN = 0.05; // seconds a reading of the play serves for

// Fills inp.gait for this frame. Layers may change it afterwards.
export function readGait(m, inp, F) {
  const G = inp.gait || (inp.gait = createGaitInput()), s = F.play, p = m.it.p, I = m.intent, ctx = F.ctx, an = m.anim, K = an.gait.seen;
  G.push = 0; G.known = NaN; G.cadence = 1;
  const ph = s.phase, yac = ph === "yac";
  const free = (yac || ph === "live" || ph === "air") && runs(p, I, s, yac) && !(ctx && ctx.huddle) && !(m.trench && m.trench.on) && !(m.qb && m.qb.on);
  let w = 0;
  if (free) {
    w = m.it.v || (m.owned > 0 && !m.over) || m.leaving > 0 ? 0 : 1;
    // Leaving for the bridge, the core's own fade carries the stride off.
    if (!I.legs) w = an.started ? G.was : 0;
  }
  G.was = w; G.w = w;
  if (!w) {
    K.at = -1; G.arms = 0; G.most = 1; G.hold = 0; G.near = 0; G.planned = false; G.cap = 0;
    // Nothing of his body is read while the gait is off.
    if (an.gait.on && an.started) { body(G, p, s, yac); G.hold = Math.min(1.5, heldTo(G.measured, p, s) - s.t); }
    return G;
  }

  const R = m.reach, C = m.catcher && m.catcher.mode ? m.catcher : null, k = m.frame.k || 1, A2 = m.react;
  // The play is read afresh twenty times a second, and at once when
  // something else takes hold of him.
  const key = (I.ball.on ? 1 : 0) | (C ? 2 : 0) | (m.owned > 0 ? 4 : 0) | (R && (R.on || R.open > 0 || R.took >= 0) ? 8 : 0) | (A2 && A2.mode && A2.w > 0 ? 16 : 0) | (I.over ? 32 : 0) | (s.tackle ? 64 : 0);
  const age = an.time - K.at;
  let taken = -1;
  if (K.at < 0 || !an.started || m.cut || key !== K.key || ph !== K.ph || age >= AGAIN || age < 0) {
    K.at = an.time; K.key = key; K.ph = ph;
    taken = C ? clamp(Math.max(C.body || 0, C.hands || 0) * (C.live ?? 1), 0, 1) : 0;
    look(K, G, m, F, s, p, I, R, C, A2, k, taken, yac);
  }
  G.measured = K.two; G.top = K.top; G.accel = K.accel; G.use = K.use;
  G.most = K.most; G.cap = K.cap; G.near = K.near; G.planned = K.planned;
  G.hold = Math.min(1.5, K.held - s.t);
  const H = I.hands;
  let arms = K.arms;
  if (arms > 0 && (I.over || H.meet > 0 || H.world > 0 || H.pin > 0 || I.ball.both > 0.2 || (R && R.w > 0))) arms = 0;
  if (arms > 0 && C) {
    if (taken < 0) taken = clamp(Math.max(C.body || 0, C.hands || 0) * (C.live ?? 1), 0, 1);
    if (taken > 0.02) arms = 0;
  }
  // Near the first-person eye the arms stay in.
  if (F.eye && arms > 0) {
    const dx = (F.eye[0] - I.x) / k, dy = (F.eye[1] - I.y) / k, d = dx * dx + dy * dy;
    if (d < 6.25) arms *= smooth(1, 2.5, Math.sqrt(d));
  }
  G.arms = arms;
  if (!an.started && F.tape && replayed(s, ctx)) G.known = taped(F.tape, s, p.id);
  return G;
}

// His body and the share of it he gives. Whether he slips out on a screen.
function body(G, p, s, yac) {
  const two = onBody(p, s), A = two && p.attrs ? p.attrs : null, def = p.side === "D";
  G.measured = two;
  G.top = A && A.speed > 3 ? A.speed : TOP;
  G.accel = A && A.accel > 2 ? A.accel : A0;
  // Coverage drives at full strength, a route at its own share and chases
  // at the share of his position.
  const slip = !def && !yac && !!A && slips(p, s), sc = s.screen;
  G.use = (def && (!yac || (sc && sc.kind))) || slip ? 1 : !def && !yac && A && p.route && p.route.run ? routeDrive(p, s.t) : A && A.usage && A.usage.drive > 0.3 ? A.usage.drive : 0.95;
  return slip;
}
// A receiver keeps his stance until his first step.
function heldTo(two, p, s, slip = false) {
  if (!two || p.side === "D" || s.phase !== "live") return -1;
  return Number.isFinite(p.startAt) ? p.startAt + 0.35 : slip ? screenStart(p) + 0.35 : shiftOf(s) + 0.45;
}

function look(K, G, m, F, s, p, I, R, C, A2, k, taken, yac) {
  const an = m.anim, def = p.side === "D", slip = body(G, p, s, yac), two = (K.two = G.measured);
  K.top = G.top; K.accel = G.accel; K.use = G.use;
  K.held = heldTo(two, p, s, slip);
  K.cap = 0; K.near = 0; K.planned = false;
  // Coverage pushes are short and he keeps his eyes up through them.
  let most = def ? (yac ? 0.6 : 0.65) : 1, arms = 1;
  // Slipping out for a screen is a short burst at half speed.
  if (slip) { most = 0.6; K.cap = 5; }
  if (R && (R.on || R.open > 0 || R.took >= 0)) most *= R.on || R.took >= 0 ? 0 : 1 - smooth(0, 0.5, R.open);
  if (taken > 0) most *= 1 - smooth(0.1, 0.6, taken);
  if (C && C.mode === "go" && C.left >= 0) most *= smooth(0.3, 0.7, C.left);
  if (I.over === "upper" && !I.ball.on) most *= 0.5;
  // Carrying and chasing have postures of their own.
  if (I.ball.on) most *= 0.6;
  else if (yac && F.holder && Number.isFinite(F.holder.x)) {
    const dx = F.holder.x - I.x, dy = F.holder.y - I.y, near = 1 - smooth(2.5, 7, Math.sqrt(dx * dx + dy * dy) / k);
    most *= 1 - 0.7 * near; arms *= 1 - near;
  }
  if (A2 && A2.mode && A2.w > 0) { const r = 1 - smooth(0, 0.8, A2.w); most *= r; arms *= r; }
  if (two) {
    // Where he means to level off is left to be read from his velocity,
    // alike in live play and in replays.
    if (!yac && !def && p.breaks && p.breaks.length) { K.planned = true; K.near = nearBreak(p, s.t); }
    if (yac || s.tackle) {
      const T = tackleAt(s);
      if ((T && (T.carrier === p.id || T.by === p.id || helps(T, p.id, s.t))) || breakdownAt(s, p.id) || moveAt(s, p.id)) { most = 0; arms = 0; }
    }
  }
  if (most > 0 && (an.gait.work > 0.02 || !an.started)) most *= 0.65 + 0.35 * smooth(0.6, 1.8, roomAhead(F, I, k, p.side));
  const brace = m.owned > 0 && m.over && m.took && m.took.kind !== "space" ? smooth(0.3, 0.8, m.mix) : 0;
  K.most = most * (1 - 0.6 * brace);
  K.arms = arms * (1 - 0.8 * brace);
}
