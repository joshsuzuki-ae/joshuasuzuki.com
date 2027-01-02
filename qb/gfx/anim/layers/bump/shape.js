// What a collision does to one man's body over time. Every curve is a
// function of the seconds since the two met, so a replay scrubbed into
// the middle lands where live play would be.
import { clamp, lerp, smooth } from "../../locomotion/math.js";

export const BUMP = {
  on: true,
  gain: 1, // overall size of every reaction
  dv: 4, // yd/s change of velocity that counts as a full blow
  full: 0.6, // recorded force that counts as a full blow
  swerve: 0.12, // radians of lean into a detour
  tied: 0.7, // share of a shove a man tied up in a block shows
  passer: 0.7, // share a scrambling quarterback shows with the ball in both hands
  escape: 0.6, // share a carrier shows of a blow he is already moving away from
  shift: 0.4, // share of the keyed hip shift shown
  most: 0.04, // most body yards the hips move off his spot
  room: 0.5, // body yards kept between his trunk and a neighbour's
  into: 0.3, // and between a piling carrier's and the man he drives into
  ease: 0.03, // half-life in seconds of the easing over all that is asked
  sharp: 0.022, // and over the first moments of a back running into his blocker
  struck: 0.95, // share of it a blocker shows when his back runs into him
  press: 0.36, // body yards a blocker so struck may lean toward the man he blocks
  after: 1.25, // seconds a reaction may outlast the touch
  // Least and most strength each kind shows.
  brush: [0.4, 1], bump: [0.45, 1], hit: [0.8, 1.1], jam: [0.55, 1], pile: [0.75, 1.1],
};

// Seconds each reaction lasts from first touch.
export const SPAN = { brush: 0.6, bump: 0.7, hit: 1.15, jam: 0.75, pile: 1.1, shoved: 0.9 };
const HOLD = 0.5; // seconds a long touch may stretch a reaction

export const kindOf = (r) => (SPAN[r.kind] && r.kind !== "shoved" ? r.kind : "bump");

// Up over `rise`, held for `hold`, down over `fall`.
export function swell(u, rise, hold, fall) {
  if (u <= 0) return 0;
  if (u < rise) { const x = u / rise; return x * x * (3 - 2 * x); }
  const v = (u - rise - hold) / fall;
  if (v <= 0) return 1;
  if (v >= 1) return 0;
  const x = 1 - v;
  return x * x * (3 - 2 * x);
}
// A blow: sharp in, easing out.
export function jolt(u, rise, fall) {
  if (u <= 0 || u >= rise + fall) return 0;
  if (u < rise) { const x = u / rise; return x * x * (3 - 2 * x); }
  const x = (u - rise) / fall, y = 1 - x;
  return y * y * (1 + 2 * x) * (1 - 0.6 * x * y);
}

export const createHit = () => ({
  on: false, rec: null, t0: 0, kind: "", who: null, k: 0, span: 0, hold: 0,
  // World directions: toward the other man, and the way he is pushed.
  tx: 0, ty: 1, px: 0, py: -1,
  // His heading when they met, and the side the other man was on (+1 left).
  head: 0, side: 1, turn: 1, front: 1, giver: false, foot: 0, first: true, base: "", goal: 0, share: 1, late: 0, drive: false, roll: 0,
});
// A back run into his own blocker: the record tells which way he comes off.
export const driven = (r, s) => r.kind === "pile" && (r.side === 1 || r.side === -1) && !(s && s.qb && r.a === s.qb.id);

// How hard this man feels it.
export function strengthOf(r, mine, kind) {
  const f = clamp((Number.isFinite(r.force) ? r.force : (r.close || 3) / 11) / (kind === "pile" ? 1 : kind === "brush" ? BUMP.full * 0.6 : BUMP.full), 0, 1);
  const d = mine && Number.isFinite(mine.vx) && Number.isFinite(mine.vy) ? Math.hypot(mine.vx, mine.vy) : 0;
  const took = clamp(d / (kind === "brush" ? BUMP.dv * 0.6 : BUMP.dv), 0, 1.2);
  const [lo, hi] = BUMP[kind] || BUMP.bump;
  // The one who gave the blow feels it too, less than the one moved.
  const x = kind === "pile" ? clamp(0.75 * f + 0.35 * took, 0, 1) : clamp(0.6 * f + 0.5 * took, 0, 1);
  return lerp(lo, hi, x) * BUMP.gain;
}

// Fills H for man `id` in record r. `head` is the way his body faces,
// `pref` a side to fall back on.
// `running`: the ball is being run, so there is no coverage to jam.
export function beginHit(H, r, id, head, pref, defense, running = false, drive = false) {
  const first = r.a === id, d = first ? r.da : r.db;
  let kind = kindOf(r);
  if (kind === "jam" && running) kind = r.force > 0.6 ? "hit" : "bump";
  let nx = Number.isFinite(r.nx) ? r.nx : 0, ny = Number.isFinite(r.ny) ? r.ny : 0;
  let n = Math.hypot(nx, ny);
  if (n < 1e-3) { nx = Math.cos(head); ny = Math.sin(head); n = 1; if (!first) { nx = -nx; ny = -ny; } }
  nx /= n; ny /= n;
  if (!first) { nx = -nx; ny = -ny; }
  H.on = true; H.rec = r; H.t0 = r.t0; H.who = first ? r.b : r.a;
  H.tx = nx; H.ty = ny;
  const dx = d && Number.isFinite(d.vx) ? d.vx : 0, dy = d && Number.isFinite(d.vy) ? d.vy : 0, dv = Math.hypot(dx, dy);
  // Pushed away from him, bent toward the change of velocity he took.
  let px = -nx, py = -ny;
  if (dv > 0.2) {
    const w = 0.6 * smooth(0.2, 1.5, dv);
    px = lerp(px, dx / dv, w); py = lerp(py, dy / dv, w);
    const l = Math.hypot(px, py);
    if (l < 0.2) { px = -nx; py = -ny; } else { px /= l; py /= l; }
  }
  H.px = px; H.py = py;
  H.first = first; H.base = kind; H.share = 1; H.late = 0; H.drive = drive && kind === "pile";
  H.k = H.goal = strengthOf(r, d, kind);
  if (kind === "pile" && !first) kind = "shoved";
  H.kind = kind; H.span = SPAN[kind]; H.hold = 0;
  H.giver = kind === "jam" && defense;
  const c = Math.cos(head), s = Math.sin(head);
  H.head = head;
  const left = -nx * s + ny * c;
  H.front = nx * c + ny * s;
  H.side = Math.abs(left) > 0.08 ? Math.sign(left) : pref;
  // The way he is turned off: where his change of velocity sends him,
  // else away from the side he was met on.
  const dl = dv > 0.3 ? (-dx * s + dy * c) / dv : 0;
  H.turn = first && (r.side === 1 || r.side === -1) ? r.side : Math.abs(dl) > 0.2 ? Math.sign(dl) : -H.side;
  // The foot on the side he is pushed to catches him.
  const pl = -px * s + py * c;
  H.foot = Math.abs(pl) > 0.25 ? (pl > 0 ? 0 : 1) : H.turn > 0 ? 0 : 1;
  // The shoulder the back runs into is driven round the way he pushes.
  // Struck square, the man is spun off the side the back comes round.
  const spin = (nx * py - ny * px);
  H.roll = Math.abs(spin) > 0.15 ? Math.sign(spin) : -(r.side || 1);
  return H;
}

// Follows what a record may still change after it is written: the change
// of velocity over its first moments, and an end noted late.
export function followHit(H, t, dt, snap) {
  const r = H.rec, u = t - H.t0;
  if (u < 0.25 || snap) H.goal = Math.max(H.goal, strengthOf(r, H.first ? r.da : r.db, H.base) * H.share);
  H.k = snap ? H.goal : H.k + clamp(H.goal - H.k, 0, dt * 3);
  const end = r.t1 == null ? t : Math.min(t, r.t1);
  const most = H.drive ? 0 : H.kind === "jam" ? HOLD : H.kind === "shoved" || H.kind === "bump" ? 0.2 : 0.1;
  const hold = clamp(end - H.t0 - 0.15, 0, most);
  H.hold = snap ? hold : Math.max(H.hold, Math.min(hold, H.hold + dt));
}
export const endOf = (H) => H.span + H.hold;

// The sum of what is asked of a body. Vectors in the world.
export const createAsk = () => ({
  lx: 0, ly: 0, // trunk lean, radians
  hx: 0, hy: 0, // head's own lean on top
  dx: 0, dy: 0, // pelvis shift, body yards
  sink: 0, // share of standing hip height
  twist: 0, hips: 0, look: 0,
  dip: 0, // left shoulder dropped, radians
  shrug: 0,
  bal: 0, // arms thrown out for balance
  tuck: [0, 0], // each arm drawn in
  reach: [0, 0], who: null, brace: 0, // hands onto another man
  cx: 0, cy: 0, step: 0, foot: 0, // a catching step
  w: 0,
});
export function clearAsk(A) {
  A.lx = A.ly = A.hx = A.hy = A.dx = A.dy = A.sink = A.twist = A.hips = A.look = A.dip = A.shrug = 0;
  A.bal = A.brace = A.cx = A.cy = A.step = A.w = 0;
  A.reach[0] = A.reach[1] = A.tuck[0] = A.tuck[1] = 0; A.who = null;
  return A;
}

const lean = (A, x, y, k) => { A.lx += x * k; A.ly += y * k; };
const nod = (A, x, y, k) => { A.hx += x * k; A.hy += y * k; };
const shift = (A, x, y, k) => { A.dx += x * k; A.dy += y * k; };
// Left of his heading when they met.
const sideLean = (A, H, k) => lean(A, -Math.sin(H.head), Math.cos(H.head), k);
function catchStep(A, H, size) {
  if (size <= A.step) return;
  A.step = size; A.cx = H.px; A.cy = H.py; A.foot = H.foot;
}
function hands(A, H, l, r, brace = 0) {
  if (Math.max(l, r) <= Math.max(A.reach[0], A.reach[1])) return;
  A.reach[0] = l; A.reach[1] = r; A.who = H.who; A.brace = brace;
}
// The head lags a blow and then follows it through.
const whip = (u) => -jolt(u, 0.13, 0.22) + 0.7 * jolt(u - 0.18, 0.16, 0.3);

// Adds what H asks at `t`. `ball`: he carries the ball in his right arm.
export function askHit(A, H, t, ball) {
  const u = t - H.t0;
  if (u < 0) return;
  const hold = H.hold;
  if (u > H.span + hold) return;
  if (H.drive) { askDrive(A, H, u, H.late > 0 ? H.k * smooth(H.late, H.late + 0.15, u) : H.k, ball); return; }
  const k = H.late > 0 ? H.k * smooth(H.late, H.late + 0.15, u) : H.k, sd = H.side, tx = H.tx, ty = H.ty, px = H.px, py = H.py;
  // Square on, a blow turns him less than one on the shoulder.
  const off = lerp(1, 0.55, smooth(0.75, 1, H.front));
  // Met from behind, the struck shoulder goes forward.
  const roll = (H.front < -0.3 ? -sd : sd) * off;
  const near = sd > 0 ? 0 : 1;
  switch (H.kind) {
    case "brush": {
      const e = swell(u, 0.11, 0.05 + hold, 0.42);
      A.twist += roll * 0.55 * k * e;
      A.hips += roll * 0.14 * k * e;
      A.dip += sd * 0.3 * k * swell(u, 0.1, 0.05 + hold, 0.4);
      lean(A, px, py, 0.16 * k * jolt(u, 0.1, 0.45));
      A.sink += 0.035 * k * e;
      A.look -= roll * 0.3 * k * e;
      nod(A, px, py, 0.12 * k * whip(u));
      if (!(ball && near === 1)) A.tuck[near] = Math.max(A.tuck[near], Math.min(1, e * k));
      A.w = Math.max(A.w, e);
      break;
    }
    case "bump": {
      const e = jolt(u, 0.13, 0.42), back = jolt(u - 0.26, 0.14, 0.28);
      lean(A, px, py, (0.36 * e - 0.1 * back) * k);
      shift(A, px, py, 0.07 * k * jolt(u - 0.02, 0.1, 0.5));
      nod(A, px, py, 0.28 * k * whip(u));
      A.twist += roll * 0.34 * k * e;
      A.sink += 0.06 * k * swell(u - 0.03, 0.1, 0.05 + hold, 0.4);
      A.bal = Math.max(A.bal, 0.55 * k * swell(u - 0.04, 0.18, 0.06, 0.4));
      catchStep(A, H, 0.17 * k * swell(u, 0.06, 0.2, 0.3));
      A.w = Math.max(A.w, e);
      break;
    }
    case "hit": {
      const e = jolt(u, 0.14, 0.6), long = swell(u, 0.15, 0.27 + hold, 0.55);
      // Knocked over, he fights back past upright and wobbles out.
      const sway = Math.sin((u - 0.2) * 11) * smooth(0.15, 0.35, u) * (1 - smooth(0.55, 1.0, u));
      lean(A, px, py, (0.46 * e + 0.12 * long) * k);
      lean(A, -py, px, 0.16 * k * sway * sd);
      shift(A, px, py, 0.11 * k * swell(u - 0.02, 0.14, 0.15, 0.6));
      nod(A, px, py, 0.3 * k * whip(u));
      A.twist += roll * (0.4 * e + 0.2 * long) * k + 0.15 * sway * k;
      A.hips += roll * 0.25 * k * long;
      A.sink += 0.11 * k * long;
      A.look -= roll * 0.35 * k * long;
      A.bal = Math.max(A.bal, Math.min(1, 1.05 * k * swell(u - 0.03, 0.2, 0.26 + hold, 0.5)));
      catchStep(A, H, 0.24 * k * swell(u, 0.06, 0.45, 0.35));
      A.w = Math.max(A.w, long);
      break;
    }
    case "jam": {
      const e = jolt(u, 0.12, 0.4), on = swell(u, 0.17, 0.12 + hold, 0.32);
      const square = smooth(0.55, 0.85, H.front);
      if (H.giver) {
        // He punches through and takes the shock in his chest.
        lean(A, tx, ty, (0.2 * on - 0.16 * jolt(u - 0.06, 0.1, 0.3)) * k);
        nod(A, px, py, 0.2 * k * whip(u - 0.05));
        A.sink += 0.06 * k * on;
        A.twist -= sd * 0.25 * on * (1 - square);
        const far = on * lerp(0.25, 1, square) * (H.front > 0.2 ? 1 : 0);
        hands(A, H, near ? far : on, near ? on : far);
      } else {
        // Knocked back, he swats at the hands and turns a shoulder.
        lean(A, px, py, (0.3 * e - 0.1 * jolt(u - 0.25, 0.12, 0.3)) * k);
        shift(A, px, py, 0.05 * k * e);
        nod(A, px, py, 0.3 * k * whip(u));
        A.twist += roll * 0.35 * k * on;
        A.sink += 0.04 * k * on;
        const sw = swell(u - 0.03, 0.17, 0.08 + hold, 0.3) * 0.85, far = sw * square * 0.7;
        hands(A, H, near ? far : sw, near ? sw : far, 1);
      }
      A.w = Math.max(A.w, on);
      break;
    }
    case "pile": {
      // Pads down into his back at once.
      const into = swell(u, 0.14, 0.08 + hold, 0.28);
      // Checked: the hips stop under him and the trunk rocks up.
      const check = jolt(u - 0.16 - hold, 0.14, 0.4);
      // Turned off his line.
      const away = swell(u - 0.12 - hold, 0.24, 0.16, 0.42);
      const low = swell(u, 0.14, 0.32 + hold, 0.5);
      lean(A, tx, ty, (0.5 * into - 0.24 * check) * k);
      lean(A, Math.cos(H.head + H.turn * 0.8), Math.sin(H.head + H.turn * 0.8), 0.28 * k * away);
      sideLean(A, H, 0.1 * k * H.turn * away);
      shift(A, -tx, -ty, 0.1 * k * swell(u - 0.03, 0.14, 0.12 + hold, 0.4));
      A.sink += (0.08 * into + 0.07 * low) * k;
      nod(A, tx, ty, 0.25 * k * whip(u - 0.04));
      // The free shoulder leads in, then the body comes round.
      const lead = ball ? -1 : -sd;
      A.twist += lead * 0.25 * k * into + H.turn * 0.5 * k * away;
      A.hips += H.turn * 0.3 * k * away;
      A.dip += (ball ? 1 : sd) * 0.16 * k * into;
      A.look += H.turn * 0.35 * away;
      const br = swell(u, 0.18, 0.12 + hold, 0.3);
      hands(A, H, br, ball ? 0 : br * 0.8, 1);
      A.bal = Math.max(A.bal, 0.5 * k * swell(u - 0.35 - hold, 0.15, 0.1, 0.35));
      catchStep(A, H, 0.14 * k * swell(u - 0.1, 0.08, 0.3, 0.3));
      A.w = Math.max(A.w, low);
      break;
    }
    case "shoved": {
      const e = jolt(u, 0.13, 0.6), long = swell(u, 0.14, 0.15 + hold, 0.5);
      lean(A, px, py, (0.34 * e + 0.08 * long) * k);
      shift(A, px, py, 0.1 * k * swell(u, 0.12, 0.1 + hold, 0.5));
      nod(A, px, py, 0.3 * k * whip(u));
      A.twist += roll * 0.35 * k * e;
      A.shrug = Math.max(A.shrug, 0.2 * k * e);
      A.sink += 0.05 * k * long;
      A.bal = Math.max(A.bal, 0.6 * k * long);
      catchStep(A, H, 0.2 * k * swell(u, 0.08, 0.25, 0.3));
      A.w = Math.max(A.w, long);
      break;
    }
    default: break;
  }
}

// A back running into his own blocker. The two are together for a tenth
// of a second or so; he is checked for a third and gathers after that.
function askDrive(A, H, u, k, ball) {
  const tx = H.tx, ty = H.ty, px = H.px, py = H.py;
  if (H.kind === "pile") {
    // Pads into him as they meet.
    const into = swell(u, 0.1, 0.03, 0.16);
    // Checked: the hips sit and the trunk comes up off him.
    const check = swell(u - 0.1, 0.13, 0.06, 0.3);
    // Turned off his line and going again.
    const away = swell(u - 0.16, 0.22, 0.16, 0.4);
    const low = swell(u, 0.1, 0.3, 0.5);
    lean(A, tx, ty, (0.36 * into - 0.32 * check) * k);
    const way = H.head + H.turn * 0.9;
    lean(A, Math.cos(way), Math.sin(way), 0.3 * k * swell(u - 0.28, 0.2, 0.14, 0.4));
    shift(A, -tx, -ty, 0.1 * k * swell(u, 0.1, 0.2, 0.4));
    A.sink += (0.07 * into + 0.1 * low) * k;
    nod(A, tx, ty, (0.22 * swell(u - 0.02, 0.08, 0, 0.16) - 0.2 * check) * k);
    // The shoulder nearer him takes the blow and is knocked back; then
    // the body comes round to the open side.
    A.twist += -H.turn * 0.22 * k * into + H.turn * 0.55 * k * away;
    A.hips += H.turn * 0.3 * k * away;
    A.dip += -H.turn * 0.2 * k * into;
    A.look += H.turn * 0.4 * swell(u - 0.1, 0.18, 0.2, 0.4);
    const br = swell(u, 0.1, 0.16, 0.3);
    hands(A, H, br, ball ? 0 : br * 0.8, 2);
    A.bal = Math.max(A.bal, 0.6 * k * swell(u - 0.3, 0.15, 0.12, 0.35));
    catchStep(A, H, 0.14 * k * swell(u - 0.08, 0.08, 0.3, 0.3));
    A.w = Math.max(A.w, low);
    return;
  }
  // The man he hits is jolted off his feet, spun and catches himself.
  const e = swell(u, 0.13, 0.05, 0.45), long = swell(u, 0.14, 0.25, 0.5), back = jolt(u - 0.42, 0.16, 0.3);
  lean(A, px, py, (0.44 * e + 0.1 * long - 0.1 * back) * k);
  shift(A, px, py, 0.1 * k * swell(u, 0.1, 0.2, 0.45));
  nod(A, px, py, (-0.28 * swell(u, 0.11, 0.02, 0.16) + 0.24 * jolt(u - 0.16, 0.14, 0.3)) * k);
  A.twist += H.roll * (0.34 * e + 0.12 * long) * k;
  A.hips += H.roll * 0.14 * k * long;
  A.dip += H.roll * 0.2 * k * e;
  A.shrug = Math.max(A.shrug, 0.26 * k * e);
  A.sink += 0.1 * k * swell(u - 0.04, 0.14, 0.2, 0.45);
  A.look -= H.roll * 0.3 * k * long;
  A.bal = Math.max(A.bal, Math.min(1, 0.95 * k * swell(u - 0.02, 0.16, 0.2, 0.45)));
  catchStep(A, H, 0.24 * k * swell(u, 0.08, 0.3, 0.3));
  A.w = Math.max(A.w, long);
}

// Lean into a detour round another man. The record's end and size may
// change as he goes, so `S` follows them smoothly.
export const createSwerve = () => ({ rec: null, v: 0, side: 1, k: 0, on: false });
export function resetSwerve(S) { S.rec = null; S.v = S.k = 0; S.on = false; }
export function stepSwerve(S, r, t, dt, snap) {
  if (r && r !== S.rec) {
    if (!S.rec || S.rec.t0 !== r.t0) { S.side = r.side < 0 ? -1 : 1; S.k = 0; }
    S.rec = r;
  }
  let goal = 0, more = false;
  const w = S.rec;
  if (w && t >= w.t0) {
    const off = Number.isFinite(w.off) ? Math.abs(w.off) : 0.5;
    S.k = Math.max(S.k, clamp(off / 0.8, 0.35, 1.1));
    const u = t - w.t0, end = w.t1 == null ? Infinity : w.t1 - w.t0;
    // Out toward his side as he leaves his line, and a little back as he rejoins it.
    const out = Math.min(end, 0.6), home = Math.min(end, 1.2);
    if (u < out) goal = S.side * S.k;
    else if (u >= home && u < home + 0.3) goal = -S.side * S.k * 0.35;
    more = u < home + 0.3;
  }
  if (snap) S.v = goal;
  else S.v += (goal - S.v) * (1 - Math.exp(-dt / 0.13));
  S.on = more || Math.abs(S.v) > 0.02;
  if (!S.on) S.v = 0;
  return S.v;
}
export function askSwerve(A, v, head, speed) {
  const k = BUMP.swerve * BUMP.gain * v * smooth(1.5, 4.5, speed);
  lean(A, -Math.sin(head), Math.cos(head), k);
  A.twist += k * 0.9;
  A.look += k * 1.2;
}

// Eases all that is asked of a body, so that blows landing together, a
// change in who has him or room taken away never jerk him.
const CH = ["lx", "ly", "hx", "hy", "dx", "dy", "sink", "twist", "hips", "look", "dip", "shrug", "bal"];
const NC = CH.length, ALL = NC + 2;
export const createEase = () => ({ x: new Float64Array(ALL), v: new Float64Array(ALL), busy: false });
export function resetEase(E) { E.x.fill(0); E.v.fill(0); E.busy = false; }
// Up to `knee` as asked, then bending over toward `most`.
const cap = (x, knee, most) => {
  const a = Math.abs(x);
  if (a <= knee) return x;
  const r = most - knee;
  return Math.sign(x) * (knee + r * Math.tanh((a - knee) / r));
};
const G = new Float64Array(ALL);
export function easeAsk(E, A, w, dt, snap, half = BUMP.ease) {
  const l = Math.hypot(A.lx, A.ly), kl = l > 1e-6 ? cap(l, 0.45, 0.72) / l : 1;
  const h = Math.hypot(A.hx, A.hy), kh = h > 1e-6 ? cap(h, 0.25, 0.42) / h : 1;
  A.lx *= kl; A.ly *= kl; A.hx *= kh; A.hy *= kh;
  A.twist = cap(A.twist, 0.5, 0.78); A.hips = cap(A.hips, 0.3, 0.48); A.look = cap(A.look, 0.4, 0.6);
  A.sink = cap(A.sink, 0.12, 0.18); A.dip = cap(A.dip, 0.28, 0.4); A.shrug = cap(A.shrug, 0.2, 0.3); A.bal = Math.min(1, A.bal);
  for (let i = 0; i < NC; i++) G[i] = A[CH[i]] * w;
  G[NC] = A.tuck[0] * w; G[NC + 1] = A.tuck[1] * w;
  const y = 1.3863 / half, e = Math.exp(-y * dt), ya = y * 0.7, ea = Math.exp(-ya * dt);
  let busy = false;
  for (let i = 0; i < ALL; i++) {
    const g = G[i];
    if (snap) { E.x[i] = g; E.v[i] = 0; }
    else {
      const arm = i >= NC - 1, k = arm ? ya : y, d = arm ? ea : e;
      const j0 = E.x[i] - g, j1 = E.v[i] + j0 * k;
      E.x[i] = d * (j0 + j1 * dt) + g; E.v[i] = d * (E.v[i] - j1 * k * dt);
      if (Math.abs(E.x[i]) + Math.abs(E.v[i]) * 0.05 > 2e-3) busy = true;
    }
    if (i < NC) A[CH[i]] = E.x[i]; else A.tuck[i - NC] = E.x[i];
  }
  E.busy = busy;
  if (!busy && !snap && w <= 0) resetEase(E);
}
