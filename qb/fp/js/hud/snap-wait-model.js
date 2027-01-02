// What an armed snap is waiting for. A press while a called shift or motion
// runs is kept until it is over (callReady in js/sim/engine.js); these are
// the engine's own timings, read only. No DOM here.

export const WAIT = Object.freeze({ motionAt: 0.6, shiftAt: 0.3, shiftSet: 1.0, motionSet: 0.6, jet: 3, pace: Object.freeze({ across: 8.4, orbit: 8.6, return: 5, shift: 5.6, jet: 7.5 }), brake: 0.45 });

const paceOf = (type) => WAIT.pace[type] || WAIT.pace.across;
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

export const armed = (s) => !!s && s.phase === "presnap" && !!s.queuedHuts && s.queuedHuts >= s.snapCount - s.huts;

const shiftsFirst = (s) => !!(s.book && s.book.mechanics && s.book.mechanics.includes("shiftSystem") && s.motionMan && s.motionType === "shift");

// Yards left along his path, up to where the ball may be snapped.
function left(s, m, p) {
  let d = 0, x = p.x, y = p.y;
  for (let i = m.idx; i < m.path.length; i++) {
    const w = m.path[i], l = Math.hypot(w.x - x, w.y - y);
    if (m.type === "jet") {
      const a = Math.abs(x - s.ballX), b = Math.abs(w.x - s.ballX);
      if (a < WAIT.jet) return d;
      if (b < WAIT.jet || (x - s.ballX) * (w.x - s.ballX) < 0) return d + (l * (a - WAIT.jet)) / Math.max(1e-6, Math.abs(w.x - x));
    }
    d += l; x = w.x; y = w.y;
  }
  return d;
}

// Seconds until the snap, as near as can be told.
export function waitLeft(s) {
  const m = s.motion, type = (m && m.type) || s.motionType || "across";
  const hold = type === "jet" ? 0 : type === "shift" ? WAIT.shiftSet : WAIT.motionSet;
  const since = s.t - (s.atLineT || 0);
  const shiftLeft = s.shiftT !== undefined ? Math.max(0, WAIT.shiftSet - (s.t - s.shiftT)) : shiftsFirst(s) && !s.shifts ? Math.max(0, WAIT.shiftAt - since) + WAIT.shiftSet : 0;
  if (!s.motionMan) return shiftLeft;
  if (!m) {
    const p = s.byId[s.motionMan];
    const guess = p ? Math.abs(p.x - s.ballX) + (type === "jet" ? -WAIT.jet : 5) : 10;
    return Math.max(shiftLeft, WAIT.motionAt - since, 0) + Math.max(2, guess) / paceOf(type) + (type === "jet" ? 0 : WAIT.brake) + hold;
  }
  if (m.done) return Math.max(shiftLeft, hold - (s.t - (m.doneT ?? s.t)), 0.05);
  const p = s.byId[m.id];
  if (!p) return 0;
  if (m.settle) return hold + 0.2;
  const d = left(s, m, p);
  return Math.max(shiftLeft, d / paceOf(type) + (type === "jet" ? 0 : WAIT.brake) + hold);
}

// The line under "Snap armed": who it waits for. No longer than the
// "After motion" it stands in for, so the button keeps its width.
export function waitWords(s) {
  const id = s && ((s.motion && s.motion.id) || s.motionMan);
  const p = id && s.byId && s.byId[id];
  const who = p ? String(p.label || p.pos || "").toUpperCase() : "";
  if (!who || who.length > 2) return "After motion";
  const type = (s.motion && s.motion.type) || s.motionType;
  return type === "shift" ? `${who} shifting` : who.length > 1 ? `${who} motion` : `${who} in motion`;
}

export const createWait = () => ({ of: null, from: 0, k: 0 });

// Fills `W.k`, 0 to 1, with how far through the wait this frame is.
export function readWait(W, s) {
  if (!armed(s)) { W.of = null; W.k = 0; return W; }
  if (W.of !== s) { W.of = s; W.from = s.t; W.k = 0; }
  const gone = s.t - W.from;
  W.k = Math.max(W.k, clamp(gone / Math.max(0.05, gone + waitLeft(s)), 0, 0.98));
  return W;
}
