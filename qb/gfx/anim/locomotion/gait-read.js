// What the play tells locomotion about one runner's body and how free he
// is to show his effort (gait-drive.js). Only reads the simulation.
import { clamp, smooth } from "./math.js";
import { measured, replayed, shiftOf, breakNear, breakdownAt, moveAt, tackleAt } from "../sim-read.js";
import { createGaitInput, TOP, A0 } from "./gait-drive.js";

const OTHER = new Set(["OL", "DL", "EDGE", "QB"]);
const SLOTS = 7, HZ = 60; // a recorded step: x, y, facing, vx, vy, ...

// Whether his running is general running.
function runs(m, s) {
  const p = m.it.p, I = m.intent;
  if (I.eyes || p === s.qb || OTHER.has(p.pos)) return false;
  if (s.phase !== "live" && s.phase !== "air" && s.phase !== "yac") return false;
  if (p.side === "D") return s.phase === "yac" || !(p.rush && p.rush.phase !== "dropped");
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
  const sp = Math.hypot(I.vx, I.vy);
  if (sp < 1 || !F.items) return 9;
  const ux = I.vx / sp, uy = I.vy / sp;
  let room = 9;
  for (let i = 0; i < F.items.length; i++) {
    const it = F.items[i], dx = (it.x - I.x) / k, dy = (it.y - I.y) / k;
    if (dx > 2.5 || dx < -2.5 || dy > 2.5 || dy < -2.5 || !it.p || it.p.side === side) continue;
    const f = dx * ux + dy * uy;
    if (f < 0.2 || f >= room || Math.abs(dx * uy - dy * ux) > 0.7) continue;
    // A man running along ahead of him leaves room to drive.
    if (sp - ((it.p.vx || 0) * ux + (it.p.vy || 0) * uy) < 1.5) continue;
    room = f;
  }
  return room;
}

// Whether he runs on the measured body just now. Screens and the scramble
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
  return !(r && A && A.was && !r.run && !p.breaks);
}

// How close a planned break he means to make is, 0..1.
function nearBreak(p, t) {
  const b = breakNear(p, t);
  if (!b || !Number.isFinite(b.t)) return 0;
  // A break the coverage decides is only followed once he is in it.
  if (b.covert && t < b.t) return 0;
  const size = Math.abs(b.turn || 0);
  const sharp = b.kind === "stop" ? 1 : b.kind === "square" ? 0.6 + 0.4 * smooth(1, 1.5, size) : 0.35 * smooth(0.5, 1, size);
  if (sharp <= 0) return 0;
  // brakeT marks his fastest moment, which may lie well back.
  const from = clamp(Number.isFinite(b.brakeT) ? b.brakeT : b.t, b.t - 0.8, b.t - 0.25), done = Number.isFinite(b.doneT) ? b.doneT : b.t + 0.3;
  // Out of it he drives again.
  return sharp * smooth(from - 0.45, from - 0.05, t) * (1 - smooth(b.t, Math.max(done, b.t + 0.15), t));
}

// Fills inp.gait for this frame. Layers may change it afterwards.
export function readGait(m, inp, F) {
  const G = inp.gait || (inp.gait = createGaitInput()), s = F.play, p = m.it.p, I = m.intent, ctx = F.ctx;
  const two = onBody(p, s), A = two && p.attrs ? p.attrs : null;
  G.measured = two;
  G.top = A && A.speed > 3 ? A.speed : TOP;
  G.accel = A && A.accel > 2 ? A.accel : A0;
  // Coverage drives at full strength; chases at the share of his position.
  G.use = p.side === "D" && s.phase !== "yac" ? 1 : A && A.usage && A.usage.drive > 0.3 ? A.usage.drive : 0.95;
  G.push = 0; G.most = 1; G.known = NaN; G.hold = 0; G.near = 0; G.planned = false; G.cap = 0; G.cadence = 1;
  if (two && s.phase === "live") G.hold = Math.min(1.5, (Number.isFinite(p.startAt) ? p.startAt + 0.35 : shiftOf(s) + 0.45) - s.t);
  if (!runs(m, s) || (ctx && ctx.huddle) || (m.trench && m.trench.on) || (m.qb && m.qb.on)) { G.w = G.was = 0; G.arms = 0; return G; }

  let w = m.it.v || (m.owned > 0 && !m.over) || m.leaving > 0 ? 0 : 1;
  // Leaving for the bridge, the core's own fade carries the stride off.
  if (!I.legs) w = m.anim.started ? G.was : 0;
  G.was = w; G.w = w;
  if (!w) { G.arms = 0; return G; }

  const R = m.reach, C = m.catcher && m.catcher.mode ? m.catcher : null, k = m.frame.k || 1;
  const taken = C ? clamp(Math.max(C.body || 0, C.hands || 0) * (C.live ?? 1), 0, 1) : 0;
  // Coverage pushes are short and he keeps his eyes up through them.
  let most = p.side === "D" ? (s.phase !== "yac" ? 0.65 : 0.6) : 1, arms = 1;
  if (R && (R.on || R.open > 0 || R.took >= 0)) most *= R.on || R.took >= 0 ? 0 : 1 - smooth(0, 0.5, R.open);
  if (taken > 0) most *= 1 - smooth(0.1, 0.6, taken);
  if (C && C.mode === "go" && C.left >= 0) most *= smooth(0.3, 0.7, C.left);
  if (I.over === "upper" && !I.ball.on) most *= 0.5;
  // Carrying and chasing have postures of their own.
  if (I.ball.on) most *= 0.6;
  else if (s.phase === "yac" && F.holder && Number.isFinite(F.holder.x)) {
    const near = 1 - smooth(2.5, 7, Math.hypot(F.holder.x - I.x, F.holder.y - I.y) / k);
    most *= 1 - 0.7 * near; arms *= 1 - near;
  }
  const A2 = m.react;
  if (A2 && A2.mode && A2.w > 0) { const r = 1 - smooth(0, 0.8, A2.w); most *= r; arms *= r; }
  if (two) {
    const run = p.route && p.route.run;
    // A route the coverage converted keeps its pace to itself.
    if (run && !run.covert && run.cruise > 2 && (s.phase === "live" || (s.phase === "air" && s.ball && s.ball.targetId !== p.id))) G.cap = run.cruise * (p.fatigue ?? 1);
    if (p.breaks && p.breaks.length && p.side !== "D" && (s.phase === "live" || s.phase === "air")) { G.planned = true; G.near = nearBreak(p, s.t); }
    if (s.phase === "yac" || s.tackle) {
      const T = tackleAt(s);
      if ((T && (T.carrier === p.id || T.by === p.id)) || breakdownAt(s, p.id) || moveAt(s, p.id)) { most = 0; arms = 0; }
    }
  }
  if (most > 0 && (m.anim.gait.work > 0.02 || !m.anim.started)) most *= 0.5 + 0.5 * smooth(0.8, 2, roomAhead(F, I, k, p.side));
  const brace = m.owned > 0 && m.over && m.took && m.took.kind !== "space" ? smooth(0.3, 0.8, m.mix) : 0;
  G.most = most * (1 - 0.6 * brace);
  const H = I.hands;
  G.arms = I.over || H.meet > 0 || H.world > 0 || H.pin > 0 || I.ball.both > 0.2 || (R && R.w > 0) || taken > 0.02 ? 0 : arms * (1 - 0.8 * brace);
  // Near the first-person eye the arms stay in.
  if (F.eye && G.arms > 0) G.arms *= smooth(1, 2.5, Math.hypot(F.eye[0] - I.x, F.eye[1] - I.y) / k);
  if (!m.anim.started && F.tape && replayed(s, ctx)) G.known = taped(F.tape, s, p.id);
  return G;
}
