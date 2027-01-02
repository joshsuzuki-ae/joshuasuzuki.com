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

// Room between receivers on solid snaps. Of those on one side of the
// carrier the innermost keeps the spot above and each further out takes
// one of his own, wider and a few yards off in depth. On the way there
// each gives a teammate a berth.
export const APART = {
  on: true,
  flank: 3, // yards further out for each man inside him at work
  stagger: 2.5, // and further back
  wide: 5, // yards further out for each man inside him jogging over
  drop: 0.6, // and seconds less up the carrier's path
  keep: 1.5, // yards by which a man must pass inside another to swap spots
  every: 0.2, // seconds between looks at who is inside whom
  berth: 3, // yards he keeps off a teammate
  fore: 0.8, // seconds ahead he looks for one
  give: 1.4, // how hard he bends off him
  steady: 3, // yd/s under which he keeps his facing until he reads the catch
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
  if (m.kind === "run" && state.solid) {
    m.slot = 0;
    m.slotT = 0;
  }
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
    if (m.kind === "run") runStep(m, p, c, since, dt, APART.on && state.solid ? state : null);
    else shift(p, 0, 0, m.kind === "qb" ? AFTER.stopQb : AFTER.stop, dt);
    faceUp(m, p, c, since, dt, APART.on && state.solid ? APART.steady : 0);
  }
}

// How far out from the carrier's path a man is, for dealing spots.
const outOf = (p, c) => Math.abs(p.x - c.x) + 0.25 * Math.abs(p.y - c.y - AFTER.ahead);

// How many teammates on his side of the carrier run inside him.
function slotOf(state, m, p, c) {
  if (m.slotT > state.t) return m.slot;
  const was = m.slot;
  const me = outOf(p, c);
  const R = state.receivers;
  let n = 0;
  const i0 = R.indexOf(p);
  for (let i = 0; i < R.length; i++) {
    const o = R[i];
    if (o === p || o === c || o.down > 0) continue;
    const q = o.afterCatch;
    if (o.escortT > state.t - 0.3 || o.screenBlock) {
      // One already at work on this shoulder has the inside.
      if (m.work && (o.x - c.x) * m.side > 0.5 && gapOf(o, c) < 8 && outOf(o, c) < me + 1) n++;
      continue;
    }
    if (!q || q.t0 !== m.t0 || q.kind !== "run" || q.side !== m.side) continue;
    // A man far behind the play shares no ground with one well ahead.
    if (!m.work && Math.abs(o.y - p.y) > 12) continue;
    const his = q.slot;
    const edge = his < was ? -APART.keep : his > was ? APART.keep : i < i0 ? -0.01 : 0.01;
    if (outOf(o, c) + edge < me) n++;
  }
  m.slot = n;
  m.slotT = state.t + APART.every;
  return n;
}

// Scratch for one call of berth().
const OFF = { x: 0, y: 0, slow: 1 };

// Which way to bend off teammates near him or soon to be, heading (hx, hy).
function berth(state, p, c, hx, hy, sp) {
  OFF.x = OFF.y = 0;
  OFF.slow = 1;
  const B = APART.berth;
  const O = state.offense;
  const pace = Math.max(sp, 2.5);
  for (let i = 0; i < O.length; i++) {
    const o = O[i];
    if (o === p || o === c) continue;
    const dx = o.x - p.x;
    const dy = o.y - p.y;
    if (dx > 7 || dx < -7 || dy > 7 || dy < -7) continue;
    const g = len(dx, dy) || 0.01;
    // Nearest the two come on the way he means to go.
    const rx = o.vx - hx * pace;
    const ry = o.vy - hy * pace;
    const rr = rx * rx + ry * ry;
    const t = rr > 0.01 ? clamp(-(dx * rx + dy * ry) / rr, 0, APART.fore) : 0;
    const ex = dx + rx * t;
    const ey = dy + ry * t;
    const e = Math.min(g, len(ex, ey));
    if (e >= B) continue;
    const w = (1 - e / B) * APART.give * (1 - (0.5 * t) / APART.fore);
    // Across his heading, away from the side the other passes on.
    let side = hx * ey - hy * ex;
    if (Math.abs(side) < 0.3) side = hx * dy - hy * dx;
    if (Math.abs(side) < 0.05) side = p.solid && o.solid && p.solid.i < o.solid.i ? 1 : -1;
    const s = side > 0 ? -1 : 1;
    OFF.x += -hy * s * w;
    OFF.y += hx * s * w;
    const fore = (dx * hx + dy * hy) / g;
    if (fore > 0.3) {
      // Coming up behind him: he drops in.
      const on = o.vx * hx + o.vy * hy;
      OFF.slow = Math.min(OFF.slow, Math.max(0.45, (on + (g - B * 0.6) * 1.5) / pace));
    } else if (g < B && fore < -0.3) {
      // The other is coming up behind: he carries on.
      OFF.x += hx * w * 0.3;
      OFF.y += hy * w * 0.3;
    }
  }
  const o = len(OFF.x, OFF.y);
  if (o > 0.9) {
    OFF.x *= 0.9 / o;
    OFF.y *= 0.9 / o;
  }
  return o > 0 || OFF.slow < 1;
}

function runStep(m, p, c, since, dt, state) {
  const sp = len(p.vx, p.vy);
  if (since < m.read) return asked(p, sp); // a stride or two before he sees it
  const g = gapOf(p, c);
  if (m.work ? g > AFTER.leave : g < AFTER.near) {
    m.work = !m.work;
    m.side = p.x < c.x ? -1 : 1;
    if (state) m.slotT = m.slot = 0;
  }
  const slot = state ? slotOf(state, m, p, c) : 0;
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
    let flank = AFTER.flank;
    let ahead = AFTER.ahead;
    if (slot) {
      flank += slot * APART.flank;
      ahead -= slot * APART.stagger;
      // No room outside: he trails instead.
      const edge = m.side < 0 ? c.x - 1.5 : FIELD_WIDTH - 1.5 - c.x;
      if (flank > edge) {
        ahead -= (flank - Math.max(edge, AFTER.flank)) * 1.2;
        flank = Math.max(AFTER.flank, edge - (slot % 2) * 1.5);
      }
    }
    tx = c.x + ux * ahead + m.side * flank;
    ty = c.y + uy * ahead;
    const far = len(tx - p.x, ty - p.y);
    const over = p.y - ty;
    if (over > 0) {
      // Well upfield of him: he works across into his path and waits there.
      tx = c.x + ux * (ahead + over) + m.side * flank;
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
    let lead = clamp(g / 8, 0.8, AFTER.lead);
    let wide = m.wide;
    if (slot) {
      wide += slot * APART.wide;
      lead -= slot * APART.drop * (p.y < c.y + 6 ? 1 : -0.5);
    }
    tx = c.x + ux * Math.max(cv, 4) * lead + m.side * wide;
    ty = Math.max(c.y + uy * Math.max(cv, 4) * lead, p.y - Math.abs(tx - p.x) * AFTER.back);
    want = m.jog;
  }
  tx = clamp(tx, 1.5, FIELD_WIDTH - 1.5);
  ty = clamp(ty, END_LINE_OWN + 1.5, END_LINE_OPP - 1.5);
  const dx = tx - p.x;
  const dy = ty - p.y;
  const l = len(dx, dy);
  if (l < 0.2) return shift(p, 0, 0, dec, dt);
  let hx = dx / l;
  let hy = dy / l;
  if (state && berth(state, p, c, hx, hy, sp)) {
    const bx = hx + OFF.x;
    const by = hy + OFF.y;
    const bl = len(bx, by) || 1;
    hx = bx / bl;
    hy = by / bl;
    want *= OFF.slow;
  }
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
function faceUp(m, p, c, since, dt, steady) {
  const sp = len(p.vx, p.vy);
  if (m.kind === "run" && since < m.read) {
    // Left to his drift he would whip round before turning to the play.
    if (sp < steady) {
      m.look.x = p.x + p.vx * dt + cos(p.facing) * 5;
      m.look.y = p.y + p.vy * dt + sin(p.facing) * 5;
      p.faceTarget = m.look;
    } else if (steady && p.faceTarget === m.look) p.faceTarget = null;
    return;
  }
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
  // On solid snaps a chaser this far behind with `from` men nearer the
  // carrier eases off whatever his rank, and stays eased. (Chasing a fast
  // carrier, the time to reach him can put distant linemen first.)
  byGap: true,
  lostFrom: 20,
};

// Whether `n` chasers on their feet are nearer the carrier than `d`, who
// is far off.
function lost(state, d, c, g, n) {
  if (!TRAIL.byGap || !state.solid || g < TRAIL.lostFrom) return false;
  const D = state.defense;
  let k = 0;
  for (let i = 0; i < D.length; i++) {
    const o = D[i];
    if (o === d || !o.chase || o.down > 0) continue;
    const dx = o.x - c.x;
    const dy = o.y - c.y;
    if (dx * dx + dy * dy < g * g && ++k >= n) return true;
  }
  return false;
}

// Whether chaser `d` has no real chance at carrier `c`. If so he has taken
// his easier step toward (gx, gy), and `want` was the speed he meant.
export function trailOff(state, d, c, gx, gy, want, dt) {
  const k = c.carry;
  const q = d.chase;
  if (!k.own || c.side !== "O" || state.catchKind !== "complete" || q.roll) return false;
  const g = gapOf(d, c);
  const behind = c.y - d.y;
  if (q.eased) {
    if (g < TRAIL.back || behind < 0 || (q.rank < TRAIL.from - 1 && !lost(state, d, c, g, TRAIL.from - 1))) q.eased = false;
  } else if (g > TRAIL.far && behind > TRAIL.behind && state.t - k.t0 > TRAIL.after) {
    if (q.rank >= TRAIL.from) {
      let first = 9;
      for (const o of state.defense) if (o.chase && o.chase.eta < first) first = o.chase.eta;
      if (q.eta - first > TRAIL.late) q.eased = true;
    }
    if (!q.eased && lost(state, d, c, g, TRAIL.from)) q.eased = true;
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
