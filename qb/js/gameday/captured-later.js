// Joints of captured.js made later, only if someone reads them.
//
// Under the newer figures most players are drawn from locomotion alone, and
// all that is read of captured.js's work for them is what they are made of
// (`made`). With `later` given to createCaptured, such a player's clocks,
// stride and fades go on every frame while his joints wait. What each
// waiting frame was given is kept. Whoever first asks for the figure has
// those frames made, in order, by the same code that makes every other
// frame, so the figure is the one that would have been drawn.
//
// Frames older than LATER.keeps seconds are let go, from a frame on which
// no fade was under way. Where a runner's planted foot was held, and how
// far a lineman's hands still trail after a block, can then differ for a
// moment.
//
// Until then the player carries a stand-in: his last figure, moved and
// turned with him. Its points (pelvis, chest, neck, head, legs, arms) serve
// the soft shade under him. Reading any of its directions (spine, right,
// hipRight, headUp, headFwd), as every reader of the whole figure does
// first, makes the real joints and puts them in the same object.

// keeps: seconds of waiting frames kept at least. most: frames kept before
// older ones may go sooner. fewest: frames kept at least. limit: frames
// kept whatever happens. stays: seconds a figure once asked for goes on
// being made at once. on: false makes every figure at once (for tests).
export const LATER = { on: true, keeps: 0.5, most: 48, fewest: 6, limit: 240, stays: 0.25 };

export const LATER_MARK = Symbol("later");

const v3 = () => [0, 0, 0];
const put = (o, v) => { o[0] = v[0]; o[1] = v[1]; o[2] = v[2]; };

function pointsOf(J) {
  const out = [J.pelvis, J.chest, J.neck, J.head];
  for (const L of J.legs) out.push(L.hip, L.knee, L.ankle, L.toe);
  for (const A of J.arms) out.push(A.sh, A.elbow, A.hand);
  return out;
}

function standIn(S) {
  const D = { headUp: v3(), headFwd: v3(), spine: v3(), right: v3(), hipRight: v3() };
  const J = {
    pelvis: v3(), chest: v3(), neck: v3(), head: v3(),
    get headUp() { if (S.n) S.wake(S); return D.headUp; },
    get headFwd() { if (S.n) S.wake(S); return D.headFwd; },
    get spine() { if (S.n) S.wake(S); return D.spine; },
    get right() { if (S.n) S.wake(S); return D.right; },
    get hipRight() { if (S.n) S.wake(S); return D.hipRight; },
    legs: [{ hip: v3(), knee: v3(), ankle: v3(), toe: v3() }, { hip: v3(), knee: v3(), ankle: v3(), toe: v3() }],
    arms: [{ sh: v3(), elbow: v3(), hand: v3() }, { sh: v3(), elbow: v3(), hand: v3() }],
    k: 1,
  };
  Object.defineProperty(J, LATER_MARK, { value: S });
  S.J = J; S.D = D; S.pts = pointsOf(J); S.body = new Float64Array(S.pts.length * 3);
}

// The waiting frames behind a stand-in, or null.
export function waitingOf(J) {
  const S = J[LATER_MARK];
  return S !== undefined && S.n ? S : null;
}

// The state behind a stand-in, waiting or made.
export const stateOf = (J) => J[LATER_MARK];

// Makes the joints of a stand-in now if it stands near (x, y).
export function settleNear(J, x, y, within) {
  const S = J[LATER_MARK];
  if (S !== undefined && S.n) {
    const dx = J.pelvis[0] - x, dy = J.pelvis[1] - y;
    if (dx * dx + dy * dy < within * within) S.wake(S);
  }
}

// What a frame's ctx and state held, shared by everyone waiting on it.
function frame() {
  const state = { phase: "", t: 0.5, tape: null, tapeHeld: false, ball: { state: "" }, throwInfo: null, catchFrom: null, carrier: null, qb: null, setup: null, los: 0.5, concept: "", formation: "" };
  return { state, setup: { seed: 0 }, caught: { id: "", t: 0.5 }, ctx: { state, lead: 0.5, huddle: false, fallers: null, deadFor: 0.5, replay: false, snap: false, eyes: undefined, alone: false, driven: true, carry: undefined, playDt: 0.5 }, now: 0.5, seq: 0, hands: 0, handsAt: 0.5, handsDt: 0.5, live: false };
}

// Frames kept for all players of one createCaptured(). A record points at
// a frame for LATER.limit frames at most while its player is drawn. For
// one who left the picture with frames waiting, `expire(seq)` makes those
// frames before the ring comes round to them.
export function createFrames(expire) {
  const ring = [];
  let at = 0, of = null, seq = 0;
  return {
    of(ctx, now) {
      let G = ring[at];
      if (G && of === ctx && G.now === now) return G;
      if (++seq % 64 === 0) expire(seq - LATER.limit - 8);
      at = (at + 1) % (LATER.limit + 80);
      G = ring[at] || (ring[at] = frame());
      G.seq = seq;
      of = ctx;
      const c = G.ctx, t = G.state, s = ctx.state;
      c.lead = ctx.lead; c.huddle = ctx.huddle; c.deadFor = ctx.deadFor; c.replay = ctx.replay; c.snap = ctx.snap;
      c.eyes = ctx.eyes; c.alone = ctx.alone; c.driven = ctx.driven; c.carry = ctx.carry; c.playDt = ctx.playDt;
      t.phase = s.phase; t.t = s.t; t.tape = s.tape ? true : s.tape; t.tapeHeld = s.tapeHeld; t.carrier = s.carrier;
      t.ball.state = s.ball ? s.ball.state : "";
      if (s.catchFrom) { G.caught.id = s.catchFrom.id; G.caught.t = s.catchFrom.t; t.catchFrom = G.caught; } else t.catchFrom = null;
      if (s.setup) { G.setup.seed = s.setup.seed; t.setup = G.setup; } else t.setup = s.setup;
      t.los = s.los; t.concept = s.concept; t.formation = s.formation;
      G.now = now; G.hands = 0;
      return G;
    },
  };
}

// The fields of a pose that joints(), placeHands() and rig.js read on
// waiting frames. Numbers are packed; the rest are kept as they are.
const NUMS = 12;
function record() {
  return { n: new Float64Array(NUMS + 20), kind: "", carries: undefined, since: undefined, beat: undefined, low: undefined, walks: undefined, sets: undefined, steps: undefined, chest: undefined, G: null, build: null, has: 0, now: 0.5, scale: 0.5, playDt: 0.5, dt: 0.5, rush: false };
}

// What a record is unpacked into to be made.
function unpacker(id) {
  const pose = { pelvisF: 0.5, pelvisZ: 0.5, pitch: 0.5, roll: 0.5, twist: 0.5, headPitch: 0.5, headYaw: 0.5, fall: 0.5, rise: 0.5, reach: 0.5, face: 0.5, look: 0.5, kind: "", carries: undefined, since: undefined, beat: undefined, low: undefined, walks: undefined, sets: undefined, steps: undefined, chest: undefined, role: "", engaged: false, beaten: null, freed: null, feet: [v3(), v3()], hands: [v3(), v3()], handTarget: null };
  const p = { id, pos: "", side: "", facing: 0.5, vx: 0.5, vy: 0.5, x: 0.5, y: 0.5 };
  return { p, pose, it: { p, pose, uni: null, build: null, x: 0.5, y: 0.5, v: null, joltV: undefined, bend: undefined, bendV: undefined, glide: null, J: null }, v: [0.5, 0.5], jolt: [0.5, 0.5], bendV: [0.5, 0.5] };
}

const mark = () => ({ r: { t: undefined, x: undefined, y: undefined, ph: undefined, idle: undefined, sp: undefined, drive: undefined, hold: undefined, holdV: undefined, fast: undefined, steps: undefined, key: undefined, w: undefined, cross: undefined, fade: undefined, hasPrev: undefined, took: undefined, usual: undefined, over: undefined, bow: undefined, fromThree: undefined, clock: undefined, way: undefined, wayOf: undefined, stepped: undefined, onSteps: undefined, bank: undefined, coast: undefined, gait: undefined, seen: undefined }, f: { t: undefined, on: undefined, w: undefined, up: undefined, idle: undefined, waits: undefined, over: undefined, chop: undefined, weight: undefined, drove: undefined, stands: undefined, from: undefined } });
function keep(m, r) {
  const o = m.r;
  o.t = r.t; o.x = r.x; o.y = r.y; o.ph = r.ph; o.idle = r.idle; o.sp = r.sp; o.drive = r.drive; o.hold = r.hold;
  o.holdV = r.holdV; o.fast = r.fast; o.steps = r.steps; o.key = r.key; o.w = r.w; o.cross = r.cross; o.fade = r.fade;
  o.hasPrev = r.hasPrev; o.took = r.took; o.usual = r.usual; o.over = r.over; o.bow = r.bow; o.fromThree = r.fromThree;
  o.clock = r.clock; o.way = r.way; o.wayOf = r.wayOf; o.stepped = r.stepped; o.onSteps = r.onSteps; o.bank = r.bank;
  o.coast = r.coast; o.gait = r.gait; o.seen = r.seen;
  const F = r.fight, g = m.f;
  if (F) {
    g.t = F.t; g.on = F.on; g.w = F.w; g.up = F.up; g.idle = F.idle; g.waits = F.waits; g.over = F.over; g.chop = F.chop;
    g.weight = F.weight; g.drove = F.drove; g.stands = F.stands; g.from = F.from;
  }
}
function restore(m, r) {
  const o = m.r;
  r.t = o.t; r.x = o.x; r.y = o.y; r.ph = o.ph; r.idle = o.idle; r.sp = o.sp; r.drive = o.drive; r.hold = o.hold;
  r.holdV = o.holdV; r.fast = o.fast; r.steps = o.steps; r.key = o.key; r.w = o.w; r.cross = o.cross; r.fade = o.fade;
  r.hasPrev = o.hasPrev; r.took = o.took; r.usual = o.usual; r.over = o.over; r.bow = o.bow; r.fromThree = o.fromThree;
  r.clock = o.clock; r.way = o.way; r.wayOf = o.wayOf; r.stepped = o.stepped; r.onSteps = o.onSteps; r.bank = o.bank;
  r.coast = o.coast; r.gait = o.gait; r.seen = o.seen;
  const F = r.fight, g = m.f;
  if (F) {
    F.t = g.t; F.on = g.on; F.w = g.w; F.up = g.up; F.idle = g.idle; F.waits = g.waits; F.over = g.over; F.chop = g.chop;
    F.weight = g.weight; F.drove = g.drove; F.stands = g.stands; F.from = g.from;
  }
}

function fill(R, it, G, ctx, now, scale) {
  const p = it.p, q = it.pose, n = R.n;
  n[0] = q.pelvisF; n[1] = q.pelvisZ; n[2] = q.pitch; n[3] = q.roll; n[4] = q.twist; n[5] = q.headPitch; n[6] = q.headYaw; n[7] = q.fall; n[8] = q.rise; n[9] = q.reach || 0; n[10] = q.face; n[11] = q.look;
  let a;
  a = q.feet[0]; n[12] = a[0]; n[13] = a[1]; n[14] = a[2];
  a = q.feet[1]; n[15] = a[0]; n[16] = a[1]; n[17] = a[2];
  a = q.hands[0]; n[18] = a[0]; n[19] = a[1]; n[20] = a[2];
  a = q.hands[1]; n[21] = a[0]; n[22] = a[1]; n[23] = a[2];
  let has = 0;
  const v = it.v || it.joltV;
  if (v) { n[24] = v[0]; n[25] = v[1]; has = it.v ? 1 : 2; }
  else { n[24] = p.vx || 0; n[25] = p.vy || 0; }
  n[26] = it.x; n[27] = it.y;
  if (it.bend !== undefined) { n[28] = it.bend; has |= 4; }
  if (it.bendV) { n[29] = it.bendV[0]; n[30] = it.bendV[1]; has |= 8; }
  R.has = has; R.kind = q.kind; R.build = it.build;
  R.carries = q.carries; R.since = q.since; R.beat = q.beat; R.low = q.low; R.walks = q.walks; R.sets = q.sets; R.steps = q.steps; R.chest = q.chest;
  R.G = G; R.now = now; R.scale = scale; R.playDt = ctx.playDt; R.rush = false;
}

// The item a record was made from.
export function unpack(S, R) {
  const U = S.U, o = U.pose, I = U.it, n = R.n, has = R.has;
  o.pelvisF = n[0]; o.pelvisZ = n[1]; o.pitch = n[2]; o.roll = n[3]; o.twist = n[4]; o.headPitch = n[5]; o.headYaw = n[6]; o.fall = n[7]; o.rise = n[8]; o.reach = n[9]; o.face = n[10]; o.look = n[11];
  let a;
  a = o.feet[0]; a[0] = n[12]; a[1] = n[13]; a[2] = n[14];
  a = o.feet[1]; a[0] = n[15]; a[1] = n[16]; a[2] = n[17];
  a = o.hands[0]; a[0] = n[18]; a[1] = n[19]; a[2] = n[20];
  a = o.hands[1]; a[0] = n[21]; a[1] = n[22]; a[2] = n[23];
  o.kind = R.kind; o.carries = R.carries; o.since = R.since; o.beat = R.beat; o.low = R.low; o.walks = R.walks; o.sets = R.sets; o.steps = R.steps; o.chest = R.chest;
  const v = has & 1 ? U.v : has & 2 ? U.jolt : null;
  if (v) { v[0] = n[24]; v[1] = n[25]; } else { U.p.vx = n[24]; U.p.vy = n[25]; }
  I.v = has & 1 ? v : null; I.joltV = has & 2 ? v : undefined;
  I.x = n[26]; I.y = n[27];
  I.bend = has & 4 ? n[28] : undefined;
  if (has & 8) { U.bendV[0] = n[29]; U.bendV[1] = n[30]; I.bendV = U.bendV; } else I.bendV = undefined;
  I.build = R.build; I.J = null;
  return I;
}

// One player's waiting frames.
export function createWaiting(p, r, wake) {
  const id = p.id, U = unpacker(id);
  U.p.pos = p.pos; U.p.side = p.side;
  const S = { id, r, wake, U, list: [], n: 0, spare: [], start: mark(), next: mark(), cut: -1, cutAt: 0, trying: false, span: 0, dropped: false, owedRush: false, last: null, lastX: 0, lastY: 0, lastFace: 0, lastZ: 0, z0: 0, taken: false, px: 0, py: 0, awake: -Infinity, at: 0.5, given: false, heldAt: -1, raw: new Float64Array(12), J: null, D: null, pts: null, body: null };
  standIn(S);
  return S;
}

// Remembers the figure last made in full, to stand in from.
export function made(S, J, x, y, face, z) {
  S.given = false;
  S.last = J; S.lastX = x; S.lastY = y; S.lastFace = face; S.lastZ = z; S.taken = false;
}

function take(S) {
  const J = S.last, pts = pointsOf(J), c = Math.cos(S.lastFace), s = Math.sin(S.lastFace), B = S.body;
  for (let i = 0; i < pts.length; i++) {
    const dx = pts[i][0] - S.lastX, dy = pts[i][1] - S.lastY;
    B[i * 3] = dx * c + dy * s; B[i * 3 + 1] = dy * c - dx * s; B[i * 3 + 2] = pts[i][2];
  }
  S.J.k = J.k; S.z0 = S.lastZ;
  // placeHands() may have put arrays of its own in the stand-in's arms.
  const A = S.J.arms, P = S.pts;
  P[13] = A[0].elbow; P[14] = A[0].hand; P[16] = A[1].elbow; P[17] = A[1].hand;
  S.taken = true;
}

// Notes a frame whose joints will wait. Call before the frame is stepped.
export function wait(S, it, G, ctx, now, scale) {
  const r = S.r;
  if (!S.taken) take(S);
  S.trying = false; S.given = true; S.at = now; S.heldAt = -1;
  if (!S.n) { keep(S.start, r); S.cut = -1; S.span = 0; S.dropped = false; S.owedRush = false; }
  else if (S.cut < 0 && r.fade >= 1 && (S.span >= LATER.keeps * 0.5 || S.n >= LATER.most * 0.5)) { keep(S.next, r); S.trying = true; }
  const R = S.spare.pop() || record();
  fill(R, it, G, ctx, now, scale);
  S.list[S.n++] = R;
  return R;
}

// After the frame was stepped: places the stand-in and lets old frames go.
// `clean`: this frame's points owe nothing to the frames before it.
export function waited(S, R, dt, c, s, clean) {
  R.dt = dt;
  if (S.trying && clean) { S.cut = S.n - 1; S.cutAt = S.span; }
  S.span += dt;
  if (S.cut > 0 && S.n - S.cut >= LATER.fewest && (S.span - S.cutAt >= LATER.keeps || S.n > LATER.most)) {
    for (let i = 0; i < S.cut; i++) { const o = S.list[i]; if (o.rush && o.G.hands) S.owedRush = true; S.spare.push(o); }
    S.list.copyWithin(0, S.cut, S.n);
    S.n -= S.cut;
    for (let i = S.n; i < S.n + S.cut; i++) S.list[i] = undefined;
    const m = S.start; S.start = S.next; S.next = m;
    S.span -= S.cutAt; S.cut = -1; S.dropped = true;
  }
  const x = R.n[26], y = R.n[27], B = S.body, P = S.pts;
  // His hips follow the pose's height; his feet stay down.
  const lift = (R.n[1] - S.z0) * S.J.k, top = B[2] || 1;
  for (let i = 0; i < P.length; i++) {
    const f = B[i * 3], l = B[i * 3 + 1], z = B[i * 3 + 2], o = P[i];
    o[0] = x + f * c - l * s; o[1] = y + f * s + l * c;
    o[2] = lift ? Math.max(0.03, z + lift * Math.min(1, Math.max(0, (z - 0.1) / (top - 0.1)))) : z;
  }
  S.px = P[0][0]; S.py = P[0][1];
  return S.J;
}

// Notes that placeHands() passed over the stand-ins of this frame.
export function oweHands(G, now, playDt) {
  G.hands++; G.handsAt = now; G.handsDt = playDt;
}

// A caller may hand the same figure back on a later frame, moved along
// and with the arms it saw when the figure was given. Those were the
// stand-in's, so the arms joints() made on the last frame, before its
// hands were placed, are kept here.
export function keepRaw(S, J) {
  const o = S.raw;
  for (let h = 0; h < 2; h++) {
    const A = J.arms[h], i = h * 6;
    for (let c = 0; c < 3; c++) { o[i + c] = A.elbow[c] - A.sh[c]; o[i + 3 + c] = A.hand[c] - A.sh[c]; }
  }
}
// Gives a figure handed back those arms.
export function mendArms(S) {
  const o = S.raw;
  for (let h = 0; h < 2; h++) {
    const A = S.J.arms[h], i = h * 6;
    for (let c = 0; c < 3; c++) { A.elbow[c] = A.sh[c] + o[i + c]; A.hand[c] = A.sh[c] + o[i + 3 + c]; }
  }
}

// Puts the record back to where the kept frames begin.
export function rewind(S) {
  const r = S.r;
  restore(S.start, r);
  if (S.dropped) { r.ends = null; r.plant = null; }
}

// The frames have been made: the stand-in becomes the figure `J`.
export function done(S, J) {
  const R = S.list[S.n - 1];
  const dx = S.pts[0][0] - S.px, dy = S.pts[0][1] - S.py;
  const pts = pointsOf(J);
  for (let i = 0; i < pts.length; i++) {
    const o = S.pts[i];
    put(o, pts[i]);
    if (dx || dy) { o[0] += dx; o[1] += dy; }
  }
  const D = S.D;
  put(D.headUp, J.headUp); put(D.headFwd, J.headFwd); put(D.spine, J.spine); put(D.right, J.right); put(D.hipRight, J.hipRight);
  S.J.k = J.k;
  S.awake = R.now;
  made(S, S.J, S.U.it.x + dx, S.U.it.y + dy, S.U.pose.face + (S.U.it.bend || 0), S.U.pose.pelvisZ);
  S.given = true;
  forget(S);
}

export function forget(S) {
  for (let i = 0; i < S.n; i++) { S.spare.push(S.list[i]); S.list[i] = undefined; }
  S.n = 0; S.cut = -1; S.owedRush = false;
}
