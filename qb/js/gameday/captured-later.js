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
// no fade was under way. Only where a runner's planted foot was held can
// then differ, by a little and for a step.
//
// Until then the player carries a stand-in: his last figure, moved and
// turned with him. Its points (pelvis, chest, neck, head, legs, arms) serve
// the soft shade under him. Reading any of its directions (spine, right,
// hipRight, headUp, headFwd), as every reader of the whole figure does
// first, makes the real joints and puts them in the same object.

// What carries from frame to frame in a record of captured.js and moves
// while joints wait.
const KEPT = ["t", "x", "y", "ph", "idle", "sp", "drive", "hold", "holdV", "fast", "steps", "key", "w", "cross", "fade", "hasPrev", "took", "usual", "over", "bow", "fromThree", "clock", "way", "wayOf", "stepped", "onSteps", "bank", "coast", "gait", "seen"];
const KEPT_FIGHT = ["t", "on", "w", "up", "idle", "waits", "over", "chop", "weight", "drove", "stands", "from"];
// The fields of a pose that joints(), placeHands() and rig.js read on such
// frames.
const POSE = ["pelvisF", "pelvisZ", "pitch", "roll", "twist", "headPitch", "headYaw", "fall", "kind", "role", "engaged", "carries", "rise", "reach", "face", "look", "chest", "low", "walks", "sets", "strides", "pivots", "steps", "since", "beat", "beaten", "freed", "airFree"];

// keeps: seconds of waiting frames kept at least. most: frames kept before
// older ones may go sooner. fewest: frames kept at least. limit: frames
// kept whatever happens. stays: seconds a figure once asked for goes on
// being made at once.
export const LATER = { keeps: 0.5, most: 48, fewest: 6, limit: 240, stays: 0.25 };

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

// Makes the joints of a stand-in now if it stands near (x, y).
export function settleNear(J, x, y, within) {
  const S = J[LATER_MARK];
  if (S !== undefined && S.n) {
    const dx = J.pelvis[0] - x, dy = J.pelvis[1] - y;
    if (dx * dx + dy * dy < within * within) S.wake(S);
  }
}

function record() {
  const pose = {};
  for (const k of POSE) pose[k] = undefined;
  pose.feet = [v3(), v3()]; pose.hands = [v3(), v3()]; pose.handTarget = null;
  const state = { phase: "", t: 0, tape: null, tapeHeld: false, ball: { state: "" }, throwInfo: null, catchFrom: null, carrier: null, qb: null, setup: null, los: 0, concept: "", formation: "" };
  const p = { id: "", pos: "", side: "", facing: 0, vx: 0, vy: 0, x: 0, y: 0 };
  return {
    p, pose, state, setup: { seed: 0 },
    it: { p, pose, uni: null, build: null, x: 0, y: 0, v: null, joltV: undefined, bend: undefined, bendV: undefined, glide: null, J: null },
    ctx: { state, lead: 0, huddle: false, fallers: null, deadFor: 0, replay: false, snap: false, eyes: undefined, alone: false, driven: true, carry: undefined, playDt: 0 },
    v: [0, 0], jolt: [0, 0], bendV: [0, 0], caught: { id: "", t: 0 },
    now: 0, scale: 1, dt: 0, hands: 0, handsAt: 0, handsDt: 0, handsRush: false,
  };
}

function mark() {
  const m = { r: {}, f: {} };
  for (const k of KEPT) m.r[k] = undefined;
  for (const k of KEPT_FIGHT) m.f[k] = undefined;
  return m;
}
function keep(m, r) {
  for (let i = 0; i < KEPT.length; i++) m.r[KEPT[i]] = r[KEPT[i]];
  if (r.fight) for (let i = 0; i < KEPT_FIGHT.length; i++) m.f[KEPT_FIGHT[i]] = r.fight[KEPT_FIGHT[i]];
}
function restore(m, r) {
  for (let i = 0; i < KEPT.length; i++) r[KEPT[i]] = m.r[KEPT[i]];
  if (r.fight) for (let i = 0; i < KEPT_FIGHT.length; i++) r.fight[KEPT_FIGHT[i]] = m.f[KEPT_FIGHT[i]];
}

const pair = (o, v) => { if (!v) return v; o[0] = v[0]; o[1] = v[1]; return o; };

function fill(R, it, ctx, now, scale) {
  const p = it.p, q = it.pose, s = ctx.state, o = R.pose, c = R.ctx, t = R.state, I = R.it, P = R.p;
  P.id = p.id; P.pos = p.pos; P.side = p.side; P.facing = p.facing; P.vx = p.vx; P.vy = p.vy; P.x = p.x; P.y = p.y;
  for (let i = 0; i < POSE.length; i++) o[POSE[i]] = q[POSE[i]];
  put(o.feet[0], q.feet[0]); put(o.feet[1], q.feet[1]); put(o.hands[0], q.hands[0]); put(o.hands[1], q.hands[1]);
  I.uni = it.uni; I.build = it.build; I.x = it.x; I.y = it.y; I.bend = it.bend; I.J = null;
  I.v = pair(R.v, it.v); I.joltV = pair(R.jolt, it.joltV); I.bendV = pair(R.bendV, it.bendV);
  c.lead = ctx.lead; c.huddle = ctx.huddle; c.deadFor = ctx.deadFor; c.replay = ctx.replay; c.snap = ctx.snap;
  c.eyes = ctx.eyes; c.alone = ctx.alone; c.driven = ctx.driven; c.carry = ctx.carry; c.playDt = ctx.playDt;
  t.phase = s.phase; t.t = s.t; t.tape = s.tape ? true : s.tape; t.tapeHeld = s.tapeHeld; t.carrier = s.carrier;
  t.ball.state = s.ball ? s.ball.state : "";
  if (s.catchFrom && s.catchFrom.id === p.id) { R.caught.id = p.id; R.caught.t = s.catchFrom.t; t.catchFrom = R.caught; } else t.catchFrom = null;
  if (s.setup) { R.setup.seed = s.setup.seed; t.setup = R.setup; } else t.setup = s.setup;
  t.los = s.los; t.concept = s.concept; t.formation = s.formation;
  R.now = now; R.scale = scale; R.hands = 0; R.handsRush = false;
}

// One player's waiting frames.
export function createWaiting(id, r, wake) {
  const S = { id, r, wake, list: [], n: 0, spare: [], start: mark(), next: mark(), cut: -1, cutAt: 0, trying: false, span: 0, dropped: false, owedRush: false, last: null, lastX: 0, lastY: 0, lastFace: 0, lastZ: 0, z0: 0, taken: false, px: 0, py: 0, awake: -Infinity, J: null, D: null, pts: null, body: null };
  standIn(S);
  return S;
}

// Remembers the figure last made in full, to stand in from.
export function made(S, J, x, y, face, z) {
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
export function wait(S, it, ctx, now, scale) {
  const r = S.r;
  if (!S.taken) take(S);
  S.trying = false;
  if (!S.n) { keep(S.start, r); S.cut = -1; S.span = 0; S.dropped = false; S.owedRush = false; }
  else if (S.cut < 0 && r.fade >= 1 && (S.span >= LATER.keeps * 0.5 || S.n >= LATER.most * 0.5)) { keep(S.next, r); S.trying = true; }
  const R = S.spare.pop() || record();
  fill(R, it, ctx, now, scale);
  S.list[S.n++] = R;
  return R;
}

// After the frame was stepped: places the stand-in and lets old frames go.
// `clean`: this frame's points owe nothing to the frames before it.
export function waited(S, R, dt, face, clean) {
  R.dt = dt;
  if (S.trying && clean) { S.cut = S.n - 1; S.cutAt = S.span; }
  S.span += dt;
  if (S.cut > 0 && S.n - S.cut >= LATER.fewest && (S.span - S.cutAt >= LATER.keeps || S.n > LATER.most)) {
    for (let i = 0; i < S.cut; i++) { const o = S.list[i]; if (o.handsRush) S.owedRush = true; o.it.J = null; S.spare.push(o); }
    S.list.copyWithin(0, S.cut, S.n);
    S.n -= S.cut;
    for (let i = S.n; i < S.n + S.cut; i++) S.list[i] = undefined;
    const m = S.start; S.start = S.next; S.next = m;
    S.span -= S.cutAt; S.cut = -1; S.dropped = true;
  }
  const x = R.it.x, y = R.it.y, c = Math.cos(face), s = Math.sin(face), B = S.body, P = S.pts;
  // His hips follow the pose's height; his feet stay down.
  const lift = (R.pose.pelvisZ - S.z0) * S.J.k, top = B[2] || 1;
  for (let i = 0; i < P.length; i++) {
    const f = B[i * 3], l = B[i * 3 + 1], z = B[i * 3 + 2], o = P[i];
    o[0] = x + f * c - l * s; o[1] = y + f * s + l * c;
    o[2] = lift ? Math.max(0.03, z + lift * Math.min(1, Math.max(0, (z - 0.1) / (top - 0.1)))) : z;
  }
  S.px = P[0][0]; S.py = P[0][1];
  return S.J;
}

// Notes that placeHands() passed over the stand-in on this frame. A second
// pass over the same figure (one held over from an earlier frame) moves
// the time on.
export function oweHands(S, now, playDt, rush) {
  const R = S.list[S.n - 1];
  R.hands++; R.handsAt = now; R.handsDt = playDt; if (rush) R.handsRush = true;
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
  made(S, S.J, R.it.x + dx, R.it.y + dy, (R.pose.face ?? R.p.facing) + (R.it.bend || 0), R.pose.pelvisZ);
  forget(S);
}

export function forget(S) {
  for (let i = 0; i < S.n; i++) { S.list[i].it.J = null; S.spare.push(S.list[i]); S.list[i] = undefined; }
  S.n = 0; S.cut = -1; S.owedRush = false;
}
