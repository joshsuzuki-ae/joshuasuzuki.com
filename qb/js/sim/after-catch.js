// What the rest of the offense does once a pass is caught. The quarterback,
// linemen and backs nobody is steering pull up and watch. Receivers with
// nobody to block leave their routes within a stride or two and turn to the
// play: one near the carrier goes to work for him, one far off jogs over.
// Men that escortBlocks (engine.js) sends at a defender, screen blockers,
// men still in a block and linemen going for one (line-late.js) are left to
// the code that moves them. Further down:
// chasers with no chance ease off, and a throw pressed with his back to the
// defense in an under-center fake waits for him to come round.
//
// Figures from NFL tracking (2022, week 1): a receiver running downfield at
// the catch is a yard a second slower 0.3 s later and eases from about 6 to
// 3 yd/s over two seconds. By then seven in ten are moving toward the
// carrier, and nearly all who have slowed face him. Receivers within 12
// yards of the catch almost never stand still.

import { clamp, lerp, rotateToward } from "./geom.js";
import { atan2, sin, cos } from "./math.js";
import { FIELD_WIDTH, END_LINE_OPP, END_LINE_OWN } from "./field.js";
import { hashString } from "./rng.js";
import { LEAD } from "./read-ladder.js";
import { afterThrowSeeks } from "./line-late.js";

export const AFTER = {
  // Pulling up.
  stop: 5, // yd/s^2 a man with nothing to do brakes at
  stopQb: 4.5,
  // Receivers.
  read: [0.05, 0.25], // seconds from the catch until he leaves his route
  readFar: 0.005, // more for each yard he is from it
  ease: 5, // yd/s^2 he sheds speed at
  easeHard: 6.5, // when he has to come back for the play
  build: 3.2, // yd/s^2 he picks up speed at
  turn: 7, // yd/s^2 sideways
  jog: 3, // yd/s far from the play
  jogVary: 0.5,
  lead: 2.5, // most seconds up the carrier's path he heads for
  back: 0.35, // most of his way that leads back down the field
  // Near the carrier.
  near: 15, // yards from the carrier within which he goes to work
  leave: 20, // and beyond which he lets it go
  work: 6, // yd/s he works at
  workBuild: 5,
  flank: 3.5, // yards to the side of the carrier he runs with him
  ahead: 4.5, // and ahead of him
  wait: 2.2, // yd/s he drifts across at while the carrier comes up to him
  face: 2.2, // yd/s under which he turns his chest to the play
  spin: 6, // rad/s he turns at
};

const len = (x, y) => Math.sqrt(x * x + y * y);
const gapOf = (a, b) => len(a.x - b.x, a.y - b.y);

function asked(p, want) {
  if (p.kin) {
    p.kin.want = want;
    p.kin.asked = true;
  }
}

function shift(p, wx, wy, acc, dt) {
  let ex = wx - p.vx;
  let ey = wy - p.vy;
  const e = len(ex, ey);
  const lim = acc * dt;
  if (e > lim) {
    ex *= lim / e;
    ey *= lim / e;
  }
  p.vx += ex;
  p.vy += ey;
  asked(p, len(wx, wy));
}

// One step toward heading (ux, uy) at `want`, bending round as a runner does.
function bend(p, ux, uy, want, acc, dec, lat, dt) {
  const sp = len(p.vx, p.vy);
  if (sp < 1.5) return shift(p, ux * want, uy * want, sp > 0.3 && (p.vx * ux + p.vy * uy) / sp < 0.5 ? Math.max(dec, 4) : acc, dt);
  const hx = p.vx / sp;
  const hy = p.vy / sp;
  const c = hx * ux + hy * uy;
  if (c < -0.5) {
    // The play is behind him: he pulls up and comes round.
    const v = Math.max(0, sp - dec * dt);
    p.vx = hx * v;
    p.vy = hy * v;
    asked(p, 0);
    return;
  }
  const cross = hx * uy - hy * ux;
  const w = (lat / Math.max(sp, 2.5)) * dt;
  let nx = ux;
  let ny = uy;
  const sw = sin(w);
  if (c < 0 || Math.abs(cross) > sw) {
    const cw = cos(w);
    const sg = cross < 0 ? -sw : sw;
    nx = hx * cw - hy * sg;
    ny = hy * cw + hx * sg;
  }
  const v = want > sp ? Math.min(want, sp + acc * dt) : Math.max(want, sp - dec * dt);
  p.vx = nx * v;
  p.vy = ny * v;
  asked(p, want);
}

// A share in [0, 1) of his own, the same on every replay of the snap.
const own = (state, p, what) => (hashString(`${state.setup ? state.setup.seed : 1}:after:${what}:${p.id}`) % 10007) / 10007;

// Whether he is still in a block that another part of the engine holds.
function held(state, p) {
  const B = state.blocks;
  if (!B) return false;
  for (let i = B.length - 1; i >= 0; i--) if (B[i].t1 === null && B[i].by === p.id) return true;
  return false;
}

const runs = (p) => !!p.route && !p.route.block && !p.route.stalk && p.status !== "blocking" && p.pos !== "OL" && p.pos !== "QB";

function planOf(state, p, c) {
  let m = p.afterCatch;
  if (m && m.t0 === state.yacStart) return m;
  const g = gapOf(p, c);
  m = p.afterCatch = {
    t0: state.yacStart, kind: p === state.qb ? "qb" : runs(p) ? "run" : "idle",
    read: lerp(AFTER.read[0], AFTER.read[1], own(state, p, "a")) + Math.min(0.15, g * AFTER.readFar),
    jog: AFTER.jog + (own(state, p, "b") - 0.5) * 2 * AFTER.jogVary,
    work: g < AFTER.near, side: p.x < c.x ? -1 : 1, wide: clamp(Math.abs(p.x - c.x) * 0.3, 3, 8), look: { x: c.x, y: c.y },
  };
  return m;
}

// One step after the catch for every teammate of the carrier `c` whom
// nothing else steered in it. `p.escortT` is when escortBlocks last did.
export function afterStep(state, c, dt) {
  const since = state.t - state.yacStart;
  if (since <= 0 || c === state.qb) return;
  for (const p of state.offense) {
    if (p === c || p.screenBlock) continue;
    if (p.escortT === state.t || held(state, p) || (state.lateHolds && p.pos === "OL" && afterThrowSeeks(state, p))) {
      if (p.afterCatch && p.faceTarget === p.afterCatch.look) p.faceTarget = null;
      continue;
    }
    const m = planOf(state, p, c);
    if (p.down > 0) {
      p.down = Math.max(0, p.down - dt);
      shift(p, 0, 0, 7, dt);
      continue;
    }
    if (m.kind === "run") runStep(m, p, c, since, dt);
    else shift(p, 0, 0, m.kind === "qb" ? AFTER.stopQb : AFTER.stop, dt);
    faceUp(m, p, c, since, dt);
  }
}

function runStep(m, p, c, since, dt) {
  const sp = len(p.vx, p.vy);
  if (since < m.read) return asked(p, sp); // a stride or two before he sees it
  const g = gapOf(p, c);
  if (m.work ? g > AFTER.leave : g < AFTER.near) {
    m.work = !m.work;
    m.side = p.x < c.x ? -1 : 1;
  }
  const cv = len(c.vx, c.vy);
  // Where the carrier is headed.
  const ux = cv > 1.5 ? (c.vx / cv) * 0.6 : 0;
  const uy = cv > 1.5 ? Math.max(0.5, c.vy / cv) : 1;
  let tx;
  let ty;
  let want;
  let acc = AFTER.build;
  let dec = AFTER.ease;
  if (m.work) {
    // He runs with the carrier off his shoulder, a few yards upfield.
    tx = c.x + ux * AFTER.ahead + m.side * AFTER.flank;
    ty = c.y + uy * AFTER.ahead;
    const far = len(tx - p.x, ty - p.y);
    const over = p.y - ty;
    if (over > 0) {
      // Well upfield of him: he works across into his path and waits there.
      tx = c.x + ux * (AFTER.ahead + over) + m.side * AFTER.flank;
      ty = p.y + 1.5 - Math.min(over, 6) * 0.4;
      want = Math.min(AFTER.work, AFTER.wait + Math.abs(tx - p.x) * 0.7);
    } else {
      const on = clamp(1 - far / 6, 0, 1) * 4;
      tx += ux * on;
      ty += uy * on;
      want = Math.min(AFTER.work, Math.max(2.5, cv) + far * 0.8);
    }
    acc = AFTER.workBuild;
    dec = AFTER.easeHard;
  } else {
    const lead = clamp(g / 8, 0.8, AFTER.lead);
    tx = c.x + ux * Math.max(cv, 4) * lead + m.side * m.wide;
    ty = Math.max(c.y + uy * Math.max(cv, 4) * lead, p.y - Math.abs(tx - p.x) * AFTER.back);
    want = m.jog;
  }
  tx = clamp(tx, 1.5, FIELD_WIDTH - 1.5);
  ty = clamp(ty, END_LINE_OWN + 1.5, END_LINE_OPP - 1.5);
  const dx = tx - p.x;
  const dy = ty - p.y;
  const l = len(dx, dy);
  if (l < 0.2) return shift(p, 0, 0, dec, dt);
  const hx = dx / l;
  const hy = dy / l;
  if (sp > 1.5) {
    const k = (p.vx * hx + p.vy * hy) / sp;
    // A sharp turn is taken slower.
    if (k < 0.6) want = Math.min(want, lerp(1.8, Math.max(1.8, want), clamp((k + 0.3) / 0.9, 0, 1)));
    if (k < 0) dec = Math.max(dec, AFTER.easeHard);
  }
  // He pulls up inside the sideline and the end line.
  const room = roomAhead(p, sp);
  if (room < 12) {
    dec = Math.max(dec, Math.min(9, (sp * sp) / (2 * Math.max(0.4, room))));
    want = Math.min(want, Math.sqrt(10 * room));
  }
  bend(p, hx, hy, want, acc, dec, AFTER.turn, dt);
}

function roomAhead(p, sp) {
  if (sp < 0.5) return Infinity;
  const ux = p.vx / sp;
  const uy = p.vy / sp;
  let r = Infinity;
  if (ux < -0.05) r = Math.max(0, p.x - 0.8) / -ux;
  else if (ux > 0.05) r = Math.max(0, FIELD_WIDTH - 0.8 - p.x) / ux;
  if (uy > 0.05) r = Math.min(r, Math.max(0, END_LINE_OPP - 1 - p.y) / uy);
  return r;
}

// Once slowed, he turns his chest to the play.
function faceUp(m, p, c, since, dt) {
  if (m.kind === "run" && since < m.read) return;
  const sp = len(p.vx, p.vy);
  const watch = sp < (m.kind === "run" ? AFTER.face : 3);
  const to = watch ? atan2(c.y - p.y, c.x - p.x) : atan2(p.vy, p.vx);
  const f = rotateToward(p.facing, to, (watch ? AFTER.spin : 10) * dt);
  m.look.x = p.x + p.vx * dt + cos(f) * 5;
  m.look.y = p.y + p.vy * dt + sin(f) * 5;
  p.faceTarget = m.look;
}

// ------------------------------------------------------------ pursuit

// Real pass rushers chase a catch at about 4 yd/s and coverage defenders
// far off at about 5 (NFL tracking, 2022 week 1).
export const TRAIL = {
  from: 4, // the first this many chasers by rank always run hard
  far: 12, // yards from the carrier beyond which a chaser may ease off
  behind: 3, // and yards he has to be behind him
  back: 9, // nearer than this he chases hard again
  late: 1.2, // seconds behind the first chaser
  after: 0.3, // seconds into the carry
  big: 0.44, // share of top speed a rusher eases to
  small: 0.52, // and anyone else
  vary: 0.06,
  ease: 2.5, // yd/s^2 he sheds speed at
};

// Whether chaser `d` has no real chance at carrier `c`. If so he has taken
// his easier step toward (gx, gy), and `want` was the speed he meant.
export function trailOff(state, d, c, gx, gy, want, dt) {
  const k = c.carry;
  const q = d.chase;
  if (!k.own || c.side !== "O" || state.catchKind !== "complete" || q.roll) return false;
  const g = gapOf(d, c);
  const behind = c.y - d.y;
  if (q.eased) {
    if (g < TRAIL.back || q.rank < TRAIL.from - 1 || behind < 0) q.eased = false;
  } else if (g > TRAIL.far && behind > TRAIL.behind && q.rank >= TRAIL.from && state.t - k.t0 > TRAIL.after) {
    let first = 9;
    for (const o of state.defense) if (o.chase && o.chase.eta < first) first = o.chase.eta;
    if (q.eta - first > TRAIL.late) q.eased = true;
  }
  if (!q.eased) return false;
  if (q.jog === undefined) {
    const big = d.pos === "DL" || d.pos === "EDGE";
    q.jog = d.attrs.speed * ((big ? TRAIL.big : TRAIL.small) + (own(state, d, "c") - 0.5) * 2 * TRAIL.vary);
  }
  d.faceTarget = null;
  bend(d, gx, gy, Math.min(want, q.jog), 3, TRAIL.ease, d.attrs.lat, dt);
  return true;
}

// ------------------------------------------------------------ out of a fake

// Under center the quarterback turns his back on the defense to sell the
// fake. A throw the player presses while turned away waits until he has
// come round. The turn is the one First Person draws (fp/js/camera/
// head-turn-model.js and HURRY.throw in head-turn.js), in outline.
//   far    degrees off downfield at the mesh
//   out    seconds to get round
//   hold   seconds past the fake he stays
//   due    seconds before he is set that he is back within 30 degrees
export const FAKE_HOLD = {
  on: true,
  kinds: {
    boot: { far: 180, out: 1.15, hold: 0, due: 0.66, round: true },
    deep: { far: 140, out: 1.15, hold: 0, due: 0.85 },
    long: { far: 145, out: 1.2, hold: -0.08, due: 0.86 },
    quick: { far: 60, out: 0.95, hold: 0.05, due: 0.7 },
  },
  least: 40, // degrees turned away from which a throw waits
  speed: 340, // degrees a second he hurries round at
  most: 0.55, // seconds that takes at most
  share: 0.95, // share of that turn made before the ball leaves
  windup: 0.15,
  step: 1 / 60,
  // No wait that ends within `clear` seconds of the earliest sack the key
  // found. And the ball goes at once when a rusher is this near: a sack
  // takes 0.85 yd, and nobody closes the rest inside one step.
  clear: 0.5,
  room: 1.2, // yards from any rusher who could sack him
  soon: 0.06, // or seconds at the speed the two are closing
};

const smooth = (u) => {
  const x = clamp(u, 0, 1);
  return x * x * (3 - 2 * x);
};

// About how many degrees he has to turn to face downfield at `t`.
export function turnedAway(state, t) {
  const d = state.drop;
  const key = state.dropKey;
  const K = FAKE_HOLD.kinds[d.boot ? "boot" : key === "paQuick" ? "quick" : key === "paLong" ? "long" : "deep"];
  const due = d.setTime - K.due;
  if (K.round) {
    const mid = due * 0.56;
    if (t < mid) return K.far * clamp((t - 0.1) / (mid - 0.1), 0, 1);
    return Math.max(0, K.far - (K.far - 30) * ((t - mid) / (due - mid)));
  }
  const leave = clamp(d.fake + K.hold, K.out * 0.9, Math.max(K.out * 0.9, due - 0.3));
  if (t < leave) return K.far * smooth((t - 0.1) / (Math.min(K.out, leave) - 0.1));
  return Math.max(0, K.far - (K.far - 30) * ((t - leave) / Math.max(0.2, due - leave)));
}

// Whether a rusher may reach him before a held ball is out.
function rushed(state) {
  const H = FAKE_HOLD;
  const qb = state.qb;
  const pocket = !!state.pocket && !state.runBlocking;
  for (const r of state.rushers) {
    if (r.down > 0) continue;
    // (In the shaped pocket a blocked rusher can't sack him: heldOff.)
    if (pocket && r.rush && r.rush.phase === "engaged" && r.rush.blockerId) continue;
    const dx = qb.x - r.x;
    const dy = qb.y - r.y;
    const g = len(dx, dy) || 1e-6;
    if (g < H.room) return true;
    const closing = ((r.vx - qb.vx) * dx + (r.vy - qb.vy) * dy) / g;
    if (closing > 0 && (g - 0.85) / closing < H.soon) return true;
  }
  return false;
}

const moved = (state) => !!(state.free || state.steered || state.scramble || state.qbRunner || state.tucked || state.escapeDir || state.climbs || state.qbSet);

// When a throw pressed now may leave at the earliest, or 0 for no wait.
function holdUntil(state, q) {
  const H = FAKE_HOLD;
  const d = state.drop;
  if (!H.on || !state.setup.playerEyes || state.physics !== 2 || q.releaseT === undefined) return 0;
  if (!(d.fake > 0) || d.mesh || d.run || d.rpo || d.option || d.shovel || state.rpoRun || state.screen || state.noPass) return 0;
  if (!state.formDef || state.formDef.qb !== "center" || moved(state)) return 0;
  // Only a press made before any window of this read opens, and the ball
  // is gone no later than one pressed at his first moment.
  const an = state.analysis;
  const rd = an && an.reads && an.reads.find((x) => x.id === q.id);
  if (!rd || !Number.isFinite(rd.idealT)) return 0;
  const first = Math.min(rd.idealT, rd.other && Number.isFinite(rd.other.t) ? rd.other.t : Infinity);
  if (q.t0 >= first - LEAD - 0.05) return 0;
  const off = turnedAway(state, q.t0);
  if (off < H.least) return 0;
  const turn = Math.min(H.most, off / H.speed + 0.1) * H.share;
  let until = Math.min(q.t0 + turn, first + H.windup);
  if (Number.isFinite(an.sackT)) until = Math.min(until, an.sackT - H.clear);
  until = q.t0 + Math.floor((until - q.t0) / H.step + 1e-6) * H.step;
  return until > q.releaseT + 1e-6 && !rushed(state) ? until : 0;
}

// Whether the queued throw `q` waits for him to come round. Called as it is
// queued and, while `q.fakeHold` is set, on each step after. The press keeps its own time (q.t0), which
// is what the grade reads. Once the wait is over the ball leaves at once.
export function fakeHolds(state, q) {
  const F = q.fakeHold;
  if (!F) {
    const until = holdUntil(state, q);
    if (!until) return false;
    q.fakeHold = { was: q.releaseT, until };
    q.releaseT = until;
    return true;
  }
  if (state.t >= F.until - 1e-6) return false;
  if (moved(state) || rushed(state)) {
    // Before it would have left anyway, it goes as any other throw.
    if (state.t < F.was - 1e-6) {
      q.releaseT = F.was;
      q.fakeHold = null;
    } else q.releaseT = F.until = state.t;
    return false;
  }
  return true;
}

// A rusher has reached him all the same while a held throw is past the
// moment it would have left: the hold is over and the ball goes now.
export function fakeBeaten(state) {
  const q = state.throwQueue;
  if (!q || !q.fakeHold || state.t < q.fakeHold.was - 1e-6) return false;
  q.releaseT = q.fakeHold.until = state.t;
  return true;
}
