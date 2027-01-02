// What an armed snap is waiting for. A press while a called shift or motion
// runs is kept until it is over (callReady in js/sim/engine.js); these are
// the engine's own timings, read only. No DOM here.

export const WAIT = Object.freeze({ motionAt: 0.6, shiftAt: 0.3, shiftSet: 1.0, motionSet: 0.6, jet: 3, pace: Object.freeze({ across: 8.4, orbit: 8.6, return: 5, shift: 5.6, jet: 7.5 }), brake: 0.45, least: 0.5 });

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

export function createWait() {
  return { of: null, from: 0, k: 0, stage: "", title: "", text: "", who: "", what: "", id: null, x: 0, y: 0, way: 0, lo: 0, hi: 0, a: 0, b: 0, known: false, show: false };
}

// Fills `W` for this frame. `W.show` says whether there is a wait to tell of.
export function readWait(W, s) {
  if (!armed(s)) { W.of = null; W.show = false; return W; }
  const rem = waitLeft(s);
  if (W.of !== s) {
    W.of = s; W.from = s.t; W.k = 0; W.known = false;
    // A wait too short to read goes unannounced.
    W.show = rem >= WAIT.least;
  }
  const gone = s.t - W.from;
  W.k = Math.max(W.k, clamp(gone / Math.max(0.05, gone + rem), 0, 0.98));
  const m = s.motion, id = (m && m.id) || s.motionMan || null, p = id && s.byId[id];
  const type = (m && m.type) || s.motionType || "across";
  const what = type === "shift" ? "shift" : "motion";
  W.id = p ? id : null;
  W.who = p ? String(p.label || p.pos || "").toUpperCase() : "";
  const stage = !p ? "set" : !m ? "soon" : !m.done && !m.settle ? "go" : s.t - (m.doneT ?? s.t) >= (type === "shift" ? WAIT.shiftSet : WAIT.motionSet) ? "adjust" : "set";
  if (stage !== W.stage || gone === 0 || !W.title) {
    W.stage = stage;
    W.title = "Snap armed";
    W.what = what;
    W.text = stage === "soon" ? `${W.who} ${what} is about to start` : stage === "go" ? (type === "jet" ? `Snaps as ${W.who} crosses` : `Waiting on ${W.who} ${what}`) : stage === "adjust" ? "Defense is adjusting" : p ? `${W.who} is getting set` : "Getting set";
  }
  if (!p) return W;
  if (m && !W.known) {
    W.known = true;
    let lo = m.from.x, hi = m.from.x;
    for (const w of m.path) { lo = Math.min(lo, w.x); hi = Math.max(hi, w.x); }
    W.lo = Math.min(lo, s.ballX - 5) - 1.5; W.hi = Math.max(hi, s.ballX + 5) + 1.5;
    W.a = lo; W.b = hi;
  } else if (!W.known) {
    W.lo = Math.min(p.x, s.ballX - 8) - 1.5; W.hi = Math.max(p.x, s.ballX + 8) + 1.5;
    W.a = W.b = p.x;
  }
  W.x = p.x; W.y = p.y;
  W.way = stage === "go" ? (Math.abs(p.vx || 0) > 0.5 ? Math.sign(p.vx) : m.dir || 0) : 0;
  return W;
}
