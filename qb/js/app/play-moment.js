// What the game's flow and pictures need to know about a snap played on the
// measured clock and bodies (sim/play-clock.js, sim/contact.js). Every
// helper reads the snap only, and answers neutrally on a snap without it.

export const MOMENT = {
  // Seconds a fixed early-play moment moves when the drop doesn't say.
  shift: 0.5,
  // Closing speed (yd/s) of a soft and of a hard tackle.
  soft: 2.5,
  hard: 8,
  // Camera jolt for a sack, by how hard it was.
  sackShake: [0.7, 1],
  // How much of the fall a second tackler shares.
  helperFall: 0.6,
  // Seconds a man who missed a tackle takes to go down and to get up.
  missFall: 0.25,
  missRise: 0.3,
};

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

// Contact has been made and the whistle hasn't blown. `phase` is the phase
// of the moment drawn, for a tape.
export function inStruggle(s, phase = s && s.phase) {
  return !!s && !!s.tackle && (phase === "live" || phase === "yac");
}

// The tackle under way at sim time `t`, or null before contact.
export function tackleAt(s, t = s && s.t) {
  const T = s && s.tackle;
  return T && t >= T.t0 - 1e-6 ? T : null;
}

// "drive", "fall" or "down" at sim time `t`; null before contact.
export function tackleStage(s, t = s && s.t) {
  const T = tackleAt(s, t);
  if (!T) return null;
  return t >= T.t1 - 1e-6 ? "down" : t >= T.fallT ? "fall" : "drive";
}

// What the play will be called once he is down.
export function tackleOutcome(s) {
  const T = s && s.tackle;
  if (!T) return null;
  if (s.result) return s.result.kind;
  if (T.kind === "sack") return "sack";
  const c = s.byId && s.byId[T.carrier];
  if (c && c.side === "D") return "int";
  return s.qb && T.carrier === s.qb.id ? "scramble" : "complete";
}

// 0 for a soft tackle, 1 for a hard one.
export function tackleForce(T) {
  if (!T) return 0;
  const f = clamp01(((T.close || 0) - MOMENT.soft) / (MOMENT.hard - MOMENT.soft));
  return T.kind === "hit" ? Math.max(f, 0.8) : T.kind === "drag" ? f * 0.6 : f;
}

export function sackShake(T) {
  const [lo, hi] = MOMENT.sackShake;
  return lo + (hi - lo) * tackleForce(T);
}

// Whether `id` has hold of the carrier at `t`.
export function holdsCarrier(T, id, t) {
  if (!T || t < T.t0) return false;
  if (T.by === id) return true;
  if (T.helpers) for (const h of T.helpers) if (h.id === id && t >= h.t) return true;
  return false;
}

// How far down a man is in the tackle at `t`: 0 standing, 1 on the ground.
export function tackleFall(s, id, t = s && s.t) {
  const T = tackleAt(s, t);
  if (!T) return 0;
  const u = clamp01((t - T.fallT) / Math.max(0.05, T.t1 - T.fallT));
  if (id === T.carrier) return u;
  if (id === T.by) return u * (T.kind === "gang" ? 0.8 : 1);
  return holdsCarrier(T, id, t) ? u * MOMENT.helperFall : 0;
}

// The record of `list` (s.moves, s.misses, s.breakdowns) for `id` at `t`.
export function recordAt(list, id, t) {
  if (!list) return null;
  for (let i = list.length - 1; i >= 0; i--) {
    const r = list[i];
    if (r.id === id && t >= r.t0 && t <= r.t1) return r;
  }
  return null;
}

// How far down a man who missed a tackle is at `t`, or -1 with no record.
export function missFall(s, id, t = s && s.t) {
  const m = s && recordAt(s.misses, id, t);
  if (!m) return -1;
  return Math.min(clamp01((t - m.t0) / MOMENT.missFall), clamp01((m.t1 - t) / MOMENT.missRise));
}

// How much later this play's drop tops out than the earlier clock's.
export function clockShift(s) {
  if (!s) return 0;
  if (s.clock && Number.isFinite(s.clock.shift)) return s.clock.shift;
  const d = s.drop;
  if (d && d.was !== undefined) return Math.max(0, d.setTime - d.was);
  return s.physics === 2 ? MOMENT.shift : 0;
}

// A fixed moment of the earlier clock, moved with this play's drop.
export const later = (s, t) => t + clockShift(s);

// The top of the drop on the earlier clock, for telling quick drops from deep ones.
export const dropClass = (d) => (d ? d.was ?? d.setTime : 0);

// When the play was decided: contact, or the whistle.
export const decidedAt = (s) => (s.tackle ? s.tackle.t0 : s.result ? s.result.t : s.t);

// Where the rhythm bar's marker stands. On the measured clock it stops at
// the press, which is what is graded, ahead of the windup.
export function rhythmTime(s) {
  const ti = s.throwInfo;
  if (ti) return s.clock ? ti.commandT ?? ti.t : ti.t;
  if (s.clock && s.throwQueue && Number.isFinite(s.throwQueue.t0)) return s.throwQueue.t0;
  return s.tackle ? s.tackle.t0 : s.t;
}

// How long he had the ball: to the throw, the handoff or the hit.
export const pocketTime = (s) => (s.throwInfo ? s.throwInfo.t : s.handoffT ?? (s.tackle ? s.tackle.t0 : s.t));
