// RPOs, zone reads and the shovel option on the measured bodies and clock:
// how the back comes to the mesh and carries on through it, when a ball kept
// there is thrown, how the option routes are run and how the man the
// quarterback reads plays it. engine.js keeps the decisions and the controls.
//
// Figures from NFL tracking and tape: the mesh comes about 1.0 s after the
// snap (1.1 on a read option), 4.4 yards deep, with the back at 3.9 yd/s and
// 0.7 to 0.8 yards from the quarterback. The ball rides for about 0.25 s.
// Kept, an RPO is thrown from 1.2 s on and the back gains 2.5 yards in the
// next second. Given, the quarterback carries out 2.3 yards (3.2 on a read).
// Kept on a read, he builds from 1 yd/s at the mesh to 4 in 0.8 s.
//
// State a picture may read, all kept on the finished snap:
//   s.mesh      { kind: "rpo" | "option", rb, t0, t, t1, x, y, given } as
//               mesh.js fills it, and `side` (the run's), `runType`, `track`
//               ("cross" | "same" | "center" | "pistol"), `cross`, `pivot`,
//               `hands`, `near` (+1 with the quarterback on his left), `head`
//               (his heading there), `v` (his speed), `qx`, `qy`, `go` (when
//               he leaves), `reach`, `at` (the planned moment) and `early`
//               { x, y } (where he was when it was decided before that; x, y
//               stay the planned spot). A back kept in to block has one too.
//   s.carryOut  { t0, t1, x, y, peak, shape }; null once the ball is kept.
//   s.drop.ride when a throw pressed before the mesh leaves at the earliest.
//   s.rpoRun    { fam: "rpo" | "option" | "shovel", side, rb, decided (when
//               the mesh was settled, or null), asked (when an early give
//               was pressed, or null), turn { at, done } (when his eyes go
//               to a throw that waited for the ride), settle { t0, t1, dy },
//               ran (when the box read him running a kept shovel), ... }.
//               `back.drive`: until when a shovel's back drives on across.

import { solidLanes, bendLane, fitDepth } from "./solid-scramble.js";
import { clamp, lerp } from "./geom.js";
import { hypot, atan2 } from "./math.js";
import { FIELD_WIDTH, END_LINE_OWN, END_LINE_OPP } from "./field.js";
import { steer, moveDir, brake, delayedState, oldLegs, oldSteer } from "./players.js";
import { RUN, planRoute, routeAhead, runTrack, aroundOf, takeAround } from "./route-run.js";
import { runCall, runOutlook, RUN_TYPES } from "./run-game.js";
import { createRng } from "./rng.js";
import { throwFeel } from "./ball.js";
import { COVER } from "./cover-move.js";
import { dropAt } from "./play-clock.js";
import { widen, narrow } from "./front.js";
import { planLine, lineFoe, lineMan } from "./line-engine.js";
import { ROOM, roomy, solidNow } from "./backfield-room.js";

export const RPO = {
  // The back's way to the mesh.
  start: 0.12, // seconds after the snap he leaves at the earliest
  speed: { rpo: 3.9, option: 4.1, shovel: 3.9, same: 3.1, center: 4.6 },
  vary: 0.25, // yd/s either way
  bend: 1.6, // least ratio of his arrival speed to his average on the way
  ride: [0.18, 0.08], // seconds of the mesh window before and after the exchange
  // Where he takes it, from the quarterback: toward the run and upfield.
  // (hx, hy) his heading there, (sx, sy) the way he leaves, and how far
  // each holds the curve, as shares of the straight line.
  cross: { x: 0.25, y: 0.8, hx: 1, hy: 0.5, sx: 0.6, sy: 0.8, r1: 0.6, r2: 0.3 },
  // With an end to read on the side the back comes from, the back takes it
  // short of the quarterback's middle, as backs do, and that end stays in
  // view. `step`: how far the quarterback steps with the run and upfield
  // when the back has less than `least` yards to cover.
  read: { x: -0.6, y: 0.56, hx: 0.8, hy: 0.6, sx: 1, sy: 0, r1: 0.5, r2: 0.45, ride: [0.12, 0.14], turn: 0.3, step: [0.3, 0.2], least: 1.45 },
  same: { x: 0.64, y: 0.52, hx: -0.35, hy: 0.95, sx: -0.8, sy: -0.6, r1: 0.75, r2: 0.75 },
  under: { x: 0.8, y: -0.3, hx: 0.35, hy: 0.94, sx: 0.3, sy: 0.95, r1: 0.45, r2: 0.45 },
  far: 6, // yards from the quarterback beyond which a back has no mesh
  // The ball changes hands only with the back within `reach` yards. One
  // held up on his way is waited for `grace` seconds; then it is kept.
  reach: 1.1,
  grace: 0.4,
  // A back kept in to block goes back to his protection `after` seconds
  // past the mesh when he has a man to block, or a free one within `help`.
  protect: { after: 0.15, help: 4 },
  // After a pull he sells the run on.
  sell: 2.6, // yards
  sellFor: 1.0,
  sellPace: 3.2,
  // With a lineman in the way of it he bends by, keeping `gap` yards off him.
  room: { gap: 0.9, look: 0.2, hold: 0.25, acc: 10 },
  // A keep from that mesh. Pressed within `late` seconds of it, the
  // quarterback rides it out to `hold` past it, easing `out` and `back`
  // (yd/s) while the back goes across. Pressed sooner, the back checks to
  // `pace` and goes on behind him.
  pass: { late: 0.25, hold: 0.08, out: 1.6, back: 0.3, pace: 1.8, clear: 0.5, under: 0.6, acc: 14 },
  // The quarterback's run on a keep, on his measured legs.
  // `drive` is the share of his acceleration he uses, from `first` up to
  // it over `ramp` seconds; `top` the share of his top speed. He heads for
  // the edge the end left, `lane` yards off the ball and `y` from the line,
  // for `lead` seconds, and on past it when left to himself, `on` yards out
  // for each yard up. `turn` and `brake` scale those when he is steered.
  keep: { first: 0.8, drive: 1.1, ramp: 0.3, top: 0.92, lead: 0.7, lane: 4, y: 0.5, on: 0.25, turn: 1.6, brake: 1.5 },
  // The quarterback.
  press: 0.15, // seconds before the mesh the throw is called for
  carry: { rpo: [2.8, -0.25, 1.9, 2.6], option: [4.2, 0.8, 1.9, 4.1], same: [-1.6, -1.2, 1.9, 2.4], center: [1.2, -3.6, 1.9, 4.2] }, // away, up, seconds, top pace
  carryVary: 0.5,
  settle: 0.3, // yards he gives after pulling it
  settleFor: 0.6,
  // The read defender on an RPO: the underneath man nearest where the first
  // read will be caught (`pick` seconds in).
  pick: 1.9,
  bite: { from: 0.05, speed: 4.6, depth: 2.4, floor: 1.2, inside: 2.2, hold: 0.7, late: 0.4 }, // (`late`: seconds into the throw he stays in it)
  sit: { from: 0.05, speed: 2.6, back: 1.6, hold: 0.1, give: 0.5, until: -0.1 }, // (`give`: yards he gives while he sits on a route, until `until` past the mesh)
  drift: 1.5, // yd/s a man in his run fit goes on through it
  // Defenders who sit on a quick route: the share of them in man and in
  // zone (and for the man read when he sits), when they go, how far ahead
  // they play him, the room they leave over him and inside him, their pace,
  // and how they read and drive on the throw.
  squat: { man: 0.6, zone: 0.7, read: 0.8, from: 0.3, lead: 0.3, room: 0.7, inside: 0.4, gain: 2.6, pace: 0.85, reach: 8, pad: 2, until: 1.2, ball: 0.7, drive: 0.92 },
  // When the man read bites, the rest of the coverage is late to the throw
  // (a scale on its reaction, underneath and deep).
  fooled: 1.2,
  fooledDeep: 1.1,
  // Other box defenders who read the run first, and the safeties with a run fit.
  flow: { share: 0.85, bit: 1, wide: 9, from: 0.3, speed: 3.2, depth: 1.6, side: 1.6, hold: 0.7, late: 0.25, fit: 1.5, fitHold: 0.3 },
  // A ball thrown at or behind `under` yards: defenders within `reach` come
  // for it `after` seconds on.
  swarm: { under: 3.2, reach: 16, after: 0, bit: 0.15, pace: 0.95, up: 0.3 },
  // The defender who widens with a bubble or a flat: how often, when he
  // goes, how far over and outside the catch he sets, and his pace.
  widen: { share: 1, bit: 0.8, from: 0.3, over: 1.6, out: 0.8, speed: 6, reach: 12 },
  // The zone read.
  // The end crashes flat down the line, `under` yards behind the linemen
  // in his way, then turns to (x, y). Once the
  // quarterback keeps it he goes on at the back and pulls up `room` yards
  // off him, slowing by `slow` yd/s for each yard left.
  crash: { from: 0.05, speed: 7, flat: 1.2, flatY: -0.4, x: -1.8, y: -3.2, recover: 1.1, room: 0.8, slow: 3.6, lead: 0.3, acc: 11, under: 1.0 },
  // The line blocks the run. A man with nobody to block steps `step` yards
  // with it and climbs `up`, then goes on at `on` yd/s. A pair locked up
  // goes `flow` yd/s with it and `push` upfield, `gap` apart. A man more than
  // `shedOff` yards toward the keep comes off his block `shed` seconds into it.
  line: { speed: 3.4, step: 1.6, up: 1.2, on: 1.2, flow: 1.3, push: 0.7, gap: 0.9, meet: 1.2, shed: 0.4, shedOff: -1.5, acc: 10 },
  // Bodies kept apart: how far ahead a runner looks for a lineman in his
  // way, the room he wants, and how hard he bends round him.
  clear: { look: 3.5, room: 1.1, bend: 1.6, bias: 0.5 },
  // Or he waits wide at (x, y) for the quarterback.
  wait: { speed: 4, x: 3.8, y: -1.1, react: 0.1, close: 6.5 },
  scrape: { speed: 7 },
  // `on`: yd/s they flow on with the fake once the quarterback has kept it.
  fit: { speed: 5, x: 3, y: 2.2, on: 1.8 },
  // Seconds after a keep before they come for him. When the end crashed the
  // rest are sold on the fake: linebackers flow on with it, the one who
  // scrapes over the top and the others sooner. When the end sat they are
  // quicker to it. (They gather before they meet him, so they start sooner
  // than a chase at full speed would.)
  chase: { flow: 0.9, other: 0.3, scrape: 0.55, sat: 0.25, satFlow: 0.6 },
  // The shovel: the end chases the back to (x, y) off the mesh or sits at
  // (sitX, sitY) off the ball; `arm` and `dz` firm up and lower the flip.
  // `sold`: how long past the flip's moment he follows the fake if the ball is still held.
  // `fit`: the share of linebackers who fill the hole it is flipped into (`fitBit` when the end chases).
  shovel: { from: 0.05, speed: 7.5, x: 2.2, y: 1.4, hold: 0.4, sold: 1.1, sitSpeed: 5, sitX: 2.8, sitY: 0.2, close: 7, late: 0.3, lead: 0.3, delay: 0.25, arm: 1.4, dz: -0.2, meet: 0.05, fit: 0.75, fitBit: 0.35, fitY: 2.6, fitX: 1.5, fitSpeed: 4.5 },
  // A quarterback who keeps the shovel and runs it himself. The box reads
  // that once he has come `up` yards upfield of the mesh at `pace` or more.
  // Linebackers, the nickel and safeties lined up within `deep` yards go
  // `react` seconds on, `bit` more for one filling against the flip and
  // `per` more for each yard off. They look `lead` seconds ahead at most
  // and meet him `y` past the line or deeper until he is within `near`.
  // The end comes after `end`, `endBit` later when he chased the back.
  downhill: { up: 0.4, pace: 2, deep: 11, react: 0.1, bit: 0.15, per: 0.005, y: 0.5, near: 3, speed: 1, lead: 1.5, end: 0.1, endBit: 0.5 },
  // Option routes: when he leaves, how hard he runs, how deep the stem is,
  // `squat` (how often a defender sits on it; `read` for the man read) and
  // `wait` past the ride.
  route: { start: [0.12, 0.24], pace: 1.08, drive: 1 },
  routes: {
    slant: { squat: 1.3, wait: 0 },
    glance: { stem: 3, squat: 0.7, wait: 0.15 },
    hitch: { stem: 5, squat: 1.3, wait: 0.15 },
    stick: { stem: 5, squat: 0.6, read: 0.45, wait: 0.25 },
    stickOut: { stem: 5, squat: 0.6, read: 0.2, wait: 0.25 },
    flat: { squat: 1.5, wait: 0 },
  },
  // The bubble, where no screen rules shape it: out and back, then along the line.
  bubble: { delay: 0.3, pace: 0.85, pts: [[1.5, -1.4], [3.5, -1.5], [5.5, -0.8], [7, 0.6]] },
  // A free rusher reads the mesh first: from `from` until `until` past the release.
  free: { from: 0.2, until: -0.3, speed: 3 },
  // The screen inside an option: when its man turns upfield at the earliest,
  // how long past the mesh a spare man waits, and the defenders' rally.
  screen: { turn: 1.5, turnShovel: 1.57, spare: 0.25, rally: 0.25, rallyPace: 1 },
};

const dice = (state, what) => createRng(`${state.setup.seed ?? 1}:rpo:${what}`);
const r3 = (v) => Math.round(v * 1000) / 1000;
// Spots across the box are written for the narrower front (front.js).
const boxX = (state, off) => widen(state.ballX + off, state.ballX);

// Whether this snap is one of these plays on the measured clock.
const isRpoRun = (state) => state.physics === 2 && !!state.drop && !state.drop.run && !!(state.drop.rpo || state.drop.option);
const familyOf = (d) => (d.option ? "option" : d.shovel ? "shovel" : "rpo");

// ------------------------------------------------------------ the plan

// When a ball kept at the mesh leaves his hand.
const releaseOf = (d) => d.shovel || d.ride || d.mesh;

// The rhythm beat of an RPO is the press at the mesh, the answer key's moment.
function rpoBeats(state) {
  if (!state.drop.rpo) return;
  state.beats = [r3(state.drop.mesh - RPO.press)];
  state.lastBeat = state.beats[0];
}

// Sets s.rpoRun, s.mesh and s.carryOut. Called once the read is set up.
export function planRpo(state) {
  if (!isRpoRun(state)) return;
  const d = state.drop;
  const fam = familyOf(d);
  const call = runCall(state);
  const rb = state.byRole.rb;
  let side = call.side || 1;
  // A zone read goes away from the end it reads.
  if (fam === "option" && state.readSide && !state.setup.runSide) side = -state.readSide;
  const g = dice(state, "mesh");
  rpoBeats(state);
  const lined = [...state.defense, ...state.offense.filter((p) => p.pos === "TE" || p.pos === "FB")].map((p) => [p.id, p.x, p.y]);
  state.rpoRun = { fam, side, runType: call.runType, rb: null, back: null, settle: null, decided: null, asked: null, turn: null, flip: null, flipSide: 0, lined, readY: state.byId[state.conflictId] ? state.byId[state.conflictId].y : 0 };
  state.mesh = null;
  state.carryOut = null;
  // Kept in to block, he comes through the mesh all the same.
  if (rb && rb.route && (rb.route.key === "mesh" || rb.status === "blocking") && hypot(rb.x - state.dropTarget.x, rb.y - state.dropTarget.y) < RPO.far) {
    if (roomy(state) && state.clock && state.clock.kind === "center") {
      if (ROOM.jet.on && state.snapInMotion) letJetBy(state);
      // Away from the mesh, or on a zone read from where a keep goes.
      if (ROOM.rpo.on) roundQb(state, rb, fam === "option" ? side : -side);
    }
    planBack(state, rb, g);
  }
  if (fam === "rpo") {
    for (const r of state.receivers) if (r.route && r.route.key === "bubble") shapeBubble(state, r);
    planCover(state);
    planWiden(state);
    planFlow(state);
  }
  if (fam === "shovel") {
    const S = RPO.shovel;
    const wait = state.rpoRun.back && state.rpoRun.back.drive ? ROOM.flip.wait : 0;
    if (wait) state.drop = { ...state.drop, shovel: r3(d.shovel + wait) };
    for (const r of state.receivers) {
      if (!r.route || r.route.key !== "shovel") continue;
      r.route.delay = (r.route.delay || 0) + S.delay + wait;
      state.rpoRun.flip = r.id;
      state.rpoRun.flipSide = -Math.sign(r.x - state.ballX) || 1;
      // Every flip leaves alike.
      const f = throwFeel(state, r.id);
      if (f.pace === undefined) f.arm = S.arm;
      else {
        f.pace = 0;
        f.arm = 1;
      }
      f.dz = S.dz;
    }
    const h = dice(state, "fit");
    for (const m of state.defense) {
      const roll = h.next();
      if (m.rush || m.pos !== "LB" || m.id === state.conflictId || !m.ai || !m.ai.assign || m.ai.assign.t !== "zone" || roll >= (state.rpoBite ? S.fitBit : S.fit)) continue;
      const off = narrow(m.x, state.ballX) - state.ballX;
      m.ai.rpoFlow = { x: boxX(state, state.rpoRun.flipSide * S.fitX + off * 0.4), y: Math.min(m.y, state.los + S.fitY), until: state.drop.shovel + 0.4 };
    }
  }
  if (fam === "option" && ROOM.rpo.on && roomy(state)) leaveEnd(state);
  planLine(state);
}

// On a zone read the man lined up inside the end being read leaves him
// alone: he releases inside with the run, out of the end's way down the line.
function leaveEnd(state) {
  const e = state.byId[state.conflictId];
  const side = state.readSide;
  if (!e || !side) return;
  const K = ROOM.rpo;
  for (const r of state.receivers) {
    const route = r.route;
    if (!route || !route.stalk || route.run || !route.pts.length || r.status === "blocking") continue;
    const inside = (e.x - r.x) * side;
    if (inside < -0.3 || inside > K.leave || r.y < state.los - 3) continue;
    route.pts = route.pts.map((p) => ({ ...p, x: p.x - side * Math.max(0, K.leave - inside) }));
  }
}

// Under center a man snapped in jet motion crosses behind the quarterback
// just as he would go back to the mesh. The quarterback waits for him to
// come level, then takes a shorter drop.
function letJetBy(state) {
  const K = ROOM.jet;
  const legs = state.dropPlan && state.dropPlan.legs;
  const r = state.motion && state.byId[state.motion.id];
  if (!legs || legs.length !== 1 || !r || !r.jetSnap || !r.route || !r.route.run) return;
  const L = legs[0];
  const way = state.motion.dir || 1;
  const n = Math.ceil(K.most * 10);
  const T = runTrack(r, 0, n);
  if ((r.x - L.x0) * way >= 0) return;
  let at = K.most;
  for (let i = 0; i < n; i++) {
    const x0 = (T[i * 3] - L.x0) * way;
    const x1 = (T[i * 3 + 3] - L.x0) * way;
    if (x1 < 0) continue;
    at = (i - x0 / (x1 - x0)) / 10;
    break;
  }
  const t0 = r3(Math.min(K.most, at));
  if (t0 <= L.t0) return;
  const d = state.drop;
  const t1 = r3(Math.max(L.t1, d.mesh - K.late));
  const back = Math.min(L.y0 - L.y1, Math.max(K.least, K.pace * (t1 - t0)));
  L.t0 = t0;
  L.t1 = t1;
  L.y1 = L.y0 - back;
  state.dropTarget = { x: L.x1, y: L.y1 };
  state.drop = { ...d, setTime: t1, setDepth: state.los - L.y1 };
  if (!d.rpo) {
    state.beats = [t1];
    state.lastBeat = t1;
  }
  state.clock.dropStart = t0;
  state.clock.dropEnd = t1;
  const path = [];
  for (let i = 0; i * 0.1 < t1 - 1e-6; i++) path.push({ t: i * 0.1, ...dropAt(state, i * 0.1) });
  path.push({ t: t1, x: L.x1, y: L.y1 });
  state.dropPath = path;
}

// A back lined up between the quarterback and `rb`, and headed up through
// him, goes round the quarterback on `side`.
function roundQb(state, rb, side) {
  const K = ROOM.rpo;
  const qx = state.dropTarget.x;
  for (const r of state.receivers) {
    const route = r.route;
    if (r === rb || r.jetSnap || !route || !route.pts.length || route.legal || r.status === "blocking") continue;
    if (r.y > state.los - 2.5 || r.y < rb.y || Math.abs(r.x - qx) > K.by) continue;
    const to = route.pts[0];
    const dx = to.x - r.x;
    const dy = to.y - r.y;
    if (dy <= 0 || Math.abs(r.x + (dx * Math.min(1, (state.qb.y - r.y) / dy)) - qx) > K.by) continue;
    const x = qx + side * K.by - r.x;
    const run = route.run;
    if (run) {
      // He steps aside at once, before the drop reaches him.
      const had = run.around;
      const B = { a: -3, b: -2, c: K.hold, d: K.hold + 4, x, y: 0 };
      const W = { t: 0, x: r.x + x, y: r.y + 0.3 };
      takeAround(r, aroundOf(had ? [...had.bumps, B] : [B], W), Math.max(r.startAt, K.aside));
    } else if (route.stalk) {
      const end = route.pts[route.pts.length - 1];
      route.pts = [{ ...end, x: r.x + x, y: r.y + K.up, stop: false }, { ...end, x: r.x + x }];
    }
  }
}

// The quarterback's short step with the run before the mesh.
function stepWith(state, rb, G, side) {
  const legs = state.dropPlan && state.dropPlan.legs;
  if (!legs || legs.length !== 1) return;
  const a = state.qbStart;
  const b = state.dropTarget;
  const share = clamp((G.least - hypot(b.x + side * G.x - rb.x, b.y + G.y - rb.y)) / 0.5, 0, 1);
  if (share <= 0) return;
  const q = { x: lerp(b.x, a.x + side * G.step[0], share), y: lerp(b.y, a.y + G.step[1], share) };
  state.dropTarget = q;
  legs[0].x1 = q.x;
  legs[0].y1 = q.y;
  state.drop = { ...state.drop, setDepth: state.los - q.y };
  for (const p of state.dropPath || []) dropAt(state, p.t, p);
}

const N = 16;
function planBack(state, rb, g) {
  const d = state.drop;
  const P = state.rpoRun;
  const side = P.side;
  const off = (rb.x - state.dropTarget.x) * side;
  const kind = rb.y < state.dropTarget.y - 1.2 && Math.abs(off) < 1.2 ? "under" : off < -0.4 ? "cross" : "same";
  const end = state.byId[state.conflictId];
  const reads = kind === "cross" && P.fam !== "rpo" && !!end && (end.x - state.ballX) * side < 0;
  const G = reads ? RPO.read : RPO[kind];
  if (reads) stepWith(state, rb, G, side);
  const q = state.dropTarget;
  const ride = G.ride || RPO.ride;
  const mx = q.x + side * G.x;
  const my = q.y + G.y;
  const hl = hypot(G.hx, G.hy);
  const hx = (side * G.hx) / hl;
  const hy = G.hy / hl;
  // Flipped to a man coming from the run's side, the ball goes by behind him.
  const F = reads && P.fam === "shovel" && ROOM.flip.on && roomy(state) && state.receivers.some((r) => r.route && r.route.key === "shovel" && (r.x - state.ballX) * side > 0) ? ROOM.flip : null;
  let v = F ? F.speed + g.range(-F.vary, F.vary) : (kind === "under" ? RPO.speed.center : kind === "same" ? RPO.speed.same : RPO.speed[P.fam]) + g.range(-RPO.vary, RPO.vary);
  const chord = hypot(mx - rb.x, my - rb.y);
  // He bends round the quarterback onto his heading at the mesh.
  const sl = hypot(G.sx, G.sy);
  const r1 = Math.max(0.4, chord * G.r1);
  const r2 = Math.max(0.3, chord * G.r2);
  const c1x = rb.x + ((side * G.sx) / sl) * r1;
  const c1y = rb.y + (G.sy / sl) * r1;
  const c2x = mx - hx * r2;
  const c2y = my - hy * r2;
  const xs = [];
  const ys = [];
  const ls = [];
  for (let i = 0; i <= N; i++) {
    const u = i / N;
    const w = 1 - u;
    const a = w * w * w;
    const b = 3 * w * w * u;
    const c = 3 * w * u * u;
    const e = u * u * u;
    xs.push(a * rb.x + b * c1x + c * c2x + e * mx);
    ys.push(a * rb.y + b * c1y + c * c2y + e * my);
    ls.push(i ? ls[i - 1] + hypot(xs[i] - xs[i - 1], ys[i] - ys[i - 1]) : 0);
  }
  const L = Math.max(0.1, ls[N]);
  // Ground covered grows as u^k, so he arrives at k times his average pace.
  const most = d.mesh - RPO.start;
  let k = clamp((v * most) / L, RPO.bend, 2.6);
  const span = Math.min(most, (k * L) / v);
  v = (k * L) / span;
  if (v > 6) {
    v = 6;
    k = Math.max(1.2, (v * span) / L);
  }
  const hole = (RUN_TYPES[P.runType] || {}).gap ?? 1.5;
  let ax = state.ballX + side * Math.min(hole, 4.5) - mx;
  let ay = state.los - 1.2 - my;
  const al = hypot(ax, ay) || 1;
  const turn = G.turn ?? 0.6;
  ax = lerp(hx, ax / al, turn);
  ay = lerp(hy, ay / al, turn);
  const bl = hypot(ax, ay) || 1;
  P.rb = rb.id;
  P.back = { kind, xs, ys, ls, L, t0: d.mesh - span, span, k, v, hx, hy, sx: mx + (ax / bl) * RPO.sell, sy: my + (ay / bl) * RPO.sell };
  if (reads) P.back.reads = true;
  if (F) P.back.drive = d.mesh + F.drive;
  if (rb.status === "blocking") P.back.kept = true;
  const shape = kind !== "under" ? "gun" : state.clock && state.clock.kind === "center" ? "center" : "pistol";
  state.mesh = {
    kind: d.option ? "option" : "rpo", rb: rb.id, t0: r3(d.mesh - ride[0]), t: d.mesh, t1: r3(d.mesh + ride[1]), x: mx, y: my, given: null,
    side, runType: P.runType, track: shape === "gun" ? kind : shape, cross: kind === "cross",
    pivot: "open", hands: shape === "gun" ? 2 : 1, near: hx * (q.y - my) - hy * (q.x - mx) > 0 ? 1 : -1,
    head: atan2(hy, hx), v, qx: q.x, qy: q.y, go: d.mesh - span, reach: Math.max(0, d.mesh - ride[0] - 0.25), at: d.mesh, early: null,
  };
  const C = RPO.carry[kind === "under" ? "center" : kind === "same" ? "same" : P.fam === "option" ? "option" : "rpo"];
  const away = C[0] + g.range(-RPO.carryVary, RPO.carryVary) * Math.sign(C[0]);
  state.carryOut = { t0: d.mesh, t1: r3(d.mesh + C[2]), x: clamp(q.x - side * away, 1, FIELD_WIDTH - 1), y: Math.max(END_LINE_OWN + 1, q.y + C[1]), peak: C[3], shape };
}

const AT = { x: 0, y: 0 };
function backAt(B, t) {
  const u = clamp((t - B.t0) / B.span, 0, 1);
  // u^k by a blend of u and u^2 and u^3, close enough and exact at the ends.
  const k = B.k;
  const s = (k <= 2 ? lerp(u, u * u, k - 1) : lerp(u * u, u * u * u, k - 2)) * B.L;
  let i = 1;
  while (i < N && B.ls[i] < s) i++;
  const f = clamp((s - B.ls[i - 1]) / Math.max(1e-6, B.ls[i] - B.ls[i - 1]), 0, 1);
  AT.x = lerp(B.xs[i - 1], B.xs[i], f);
  AT.y = lerp(B.ys[i - 1], B.ys[i], f);
  return AT;
}

const fitted = (state) => ROOM.rpo.on && solidNow(state);

const SELL = { speed: 0, brake: 0.6, turn: 1, free: true, planned: true };
// One step of the back. False when something else moves him.
export function rpoBackStep(state, r, dt) {
  const P = state.rpoRun;
  if (P.flip === r.id) return flipStep(state, r, dt);
  if (r.id !== P.rb || r.screenBlock) return false;
  const B = P.back;
  const m = state.mesh;
  if (!m) return false;
  // Thrown away, or never settled: he runs the fake out all the same.
  if (P.decided === null && (state.ball.state !== "held" || state.t > m.at + RPO.grace + 0.1)) rpoDone(state, false);
  if (B.kept && P.decided !== null && !state.optionKeep) {
    const k = r.block;
    if (!B.back && k && (k.engaged || (state.t > Math.max(m.at + RPO.protect.after, B.drive || 0) && (k.rusherId || state.rushers.some((d) => d.rush && d.rush.phase === "free" && hypot(d.x - r.x, d.y - r.y) < RPO.protect.help))))) B.back = true;
    if (B.back) return false;
  }
  r.faceTarget = null;
  if (P.decided === null && state.t > m.at + 1e-6) {
    // Held up on his way: on to the quarterback's side.
    const dx = state.qb.x + (m.x - m.qx) - r.x;
    const dy = state.qb.y + (m.y - m.qy) - r.y;
    const l = hypot(dx, dy) || 1;
    const v = Math.min(6, l * 8);
    ease(r, (dx / l) * v, (dy / l) * v, 20, dt);
    return true;
  }
  if (B.pass && B.pass.behind && state.t < B.pass.until) return passStep(state, r, B, dt);
  if (state.t <= m.at + 1e-6) {
    // (His place now is where the last step left him.)
    const p = backAt(B, state.t);
    const vx = (p.x - r.x) / dt;
    const vy = (p.y - r.y) / dt;
    if (hypot(vx - r.vx, vy - r.vy) > 1 || hypot(vx, vy) > 8) {
      // Pushed off his path: he works back to it.
      const sp = hypot(vx, vy) || 1;
      const k = Math.min(1, 7 / sp);
      ease(r, vx * k, vy * k, 20, dt);
      return true;
    }
    r.vx = vx;
    r.vy = vy;
    if (r.kin) {
      r.kin.want = hypot(vx, vy);
      r.kin.asked = true;
    }
    return true;
  }
  if (state.optionKeep && !rpoSells(state, r)) return false;
  if (B.drive && state.t < B.drive) {
    const F = ROOM.flip;
    const k = (B.v + F.push) / hypot(B.hx, B.hy * F.up);
    ease(r, B.hx * k, B.hy * F.up * k, F.acc, dt);
    // He pulls up ahead of where that leaves him, bending upfield.
    const sp = hypot(r.vx, r.vy) || 1;
    const ux = r.vx / sp;
    const uy = r.vy / sp + F.turn;
    const l = hypot(ux, uy) || 1;
    B.sx = r.x + (ux / l) * F.sell;
    B.sy = r.y + (uy / l) * F.sell;
    return true;
  }
  const left = hypot(B.sx - r.x, B.sy - r.y);
  if ((P.fam !== "option" || (state.optionKeep && fitted(state))) && (state.phase === "air" || (P.decided !== null && !(B.kept && r.block && r.block.rusherId))) && roomStep(state, r, B, left, dt)) return true;
  // Carried past that spot after driving across, he pulls up where he is.
  const past = !!B.drive && (B.sx - r.x) * B.hx + (B.sy - r.y) * B.hy <= 0;
  if (past) {
    B.sx = r.x;
    B.sy = r.y;
  }
  if (left < 0.3 || past || state.t > m.at + RPO.sellFor * 1.8) {
    brake(r, dt, 0.8);
    return true;
  }
  SELL.speed = RPO.sellPace;
  steer(r, B.sx, B.sy, dt, SELL);
  return true;
}

// Ways the back may take his fake: (share along it, share across to the run's side).
const BENDS = [[1, 0], [0.92, 0.4], [0.92, -0.4], [0.7, 0.7], [0.7, -0.7], [0.4, 0.92], [0.4, -0.92]];
// How near a lineman `r` comes going at (vx, vy).
function roomOn(state, r, vx, vy) {
  let near = 9;
  for (const b of state.blockers) {
    if (b === r || (b.pos !== "OL" && b.status !== "blocking")) continue;
    for (let k = 1; k <= 4; k++) {
      const h = k * RPO.room.look;
      const g = hypot(r.x + vx * h - b.x - b.vx * h, r.y + vy * h - b.y - b.vy * h);
      if (g < near) near = g;
    }
  }
  if (fitted(state)) {
    // And a defender in his way, other than the end who comes for him.
    const D = state.defense;
    for (let i = 0; i < D.length; i++) {
      const o = D[i];
      if (Math.abs(o.x - r.x) > 6 || Math.abs(o.y - r.y) > 6 || o.down > 0 || (o.id === state.conflictId && state.optionKeep)) continue;
      for (let k = 1; k <= 4; k++) {
        const h = k * RPO.room.look;
        const g = hypot(r.x + vx * h - o.x - o.vx * h, r.y + vy * h - o.y - o.vy * h);
        if (g < near) near = g;
      }
    }
  }
  return near;
}
// The fake with a lineman in its way: he takes the nearest clear way by
// and holds it.
const FITTED = { ...RPO.room };
function roomStep(state, r, B, left, dt) {
  let M = RPO.room;
  if (fitted(state)) {
    FITTED.gap = ROOM.rpo.gap;
    M = FITTED;
  }
  const since = state.t - state.mesh.at;
  let W = B.way;
  if (!W) {
    const ux = (B.sx - r.x) / (left || 1);
    const uy = (B.sy - r.y) / (left || 1);
    const v = Math.min(RPO.sellPace, left * 1.6);
    if (since > RPO.sellFor || roomOn(state, r, ux * v, uy * v) >= M.gap) return false;
    // Across his way, toward the run's side.
    const f = uy * state.rpoRun.side < 0 ? -1 : 1;
    W = B.way = { ux, uy, nx: uy * f, ny: -ux * f, x: ux, y: uy, at: -1 };
  }
  const v = RPO.sellPace * clamp(1.15 - since / (RPO.sellFor * 1.6), 0, 1);
  const go = Math.max(v, 1.5);
  if (state.t - W.at > M.hold && roomOn(state, r, W.x * go, W.y * go) < M.gap) {
    let best = -Infinity;
    for (let i = 0; i < BENDS.length; i++) {
      const [f, c] = BENDS[i];
      let x = W.ux * f + W.nx * c;
      let y = Math.max(0.1, W.uy * f + W.ny * c);
      const l = hypot(x, y) || 1;
      x /= l;
      y /= l;
      const score = Math.min(roomOn(state, r, x * go, y * go), M.gap + 0.2) - i * 0.05 - hypot(x * go - r.vx, y * go - r.vy) * 0.06;
      if (score > best) {
        best = score;
        W.x = x;
        W.y = y;
      }
    }
    W.at = state.t;
  }
  ease(r, W.x * v, W.y * v, M.acc, dt);
  return true;
}

// Whether `b`, a back kept in to block, is on his way through the mesh.
export const rpoTakes = (state, b) => b.id === state.rpoRun.rb && !!state.rpoRun.back.kept && !state.rpoRun.back.back && !b.screenBlock && !(state.optionKeep && !rpoSells(state, b));

// Whether the ball may go to the back now. A give asked for early stands
// and waits for the mesh. With the back out of reach the quarterback keeps
// it: `keep` is engine.js's keep on an option.
export function rpoGives(state, keep) {
  const P = state.rpoRun;
  const rb = state.byRole.rb;
  if (!rb) return true;
  const m = state.mesh;
  const t = state.t;
  const due = state.drop.mesh;
  if (t < due) {
    if (P.asked === null) P.asked = t;
    state.pullRequested = false;
    state.throwQueue = null;
    return false;
  }
  if (hypot(rb.x - state.qb.x, rb.y - state.qb.y) <= RPO.reach) return true;
  if (m && !rb.screenBlock && t < due + RPO.grace) return false;
  if (state.drop.option) keep(state, state.readSide);
  else {
    state.qbPulled = true;
    rpoDone(state, false);
  }
  return false;
}
// Whether a give has been asked for and waits for the mesh.
export const rpoAsked = (state) => state.rpoRun.asked !== null && state.rpoRun.decided === null;

// Whether `r` is the back still selling the run after a keep.
export const rpoSells = (state, r) => r.id === state.rpoRun.rb && !!state.mesh && !!state.optionKeep && state.t - Math.max(state.scramble.t0, state.mesh.at) <= RPO.sellFor;

// The back lets a quarterback who kept it early go by in front of him.
function passStep(state, r, B, dt) {
  const q = state.qb;
  const side = state.rpoRun.side;
  const K = RPO.pass;
  if ((q.x - r.x) * side < -K.clear) {
    B.pass.until = state.t;
    const l = hypot(B.sx - r.x, B.sy - r.y) || 1;
    B.sx = r.x + side * Math.max(0.4, ((B.sx - r.x) * side) / l) * RPO.sell;
    B.sy = r.y + Math.max(0.7, (B.sy - r.y) / l) * RPO.sell;
  }
  ease(r, side * K.pace, clamp((q.y - (fitted(state) ? ROOM.rpo.under : K.under) - r.y) * 3, -1, 1), K.acc, dt);
  return true;
}

// Whether the quarterback is still riding the mesh out on a keep (and moves him so).
export function rpoRides(state, qb, dt) {
  const W = state.rpoRun.back && state.rpoRun.back.pass;
  if (!W || W.gone) return false;
  if (W.behind || state.t >= W.until) {
    W.gone = true;
    return false;
  }
  ease(qb, state.readSide * RPO.pass.out, -RPO.pass.back, 10, dt);
  return true;
}

const RUN_ON = { speed: 0, cruise: 0, drive: 1, turn: 1, brake: 1, free: true, planned: true };
// One step of the quarterback's run on a keep. `mv` is where he is sent;
// `own` when he picks his way himself.
export function rpoKeepStep(state, qb, mv, own, dt) {
  const K = RPO.keep;
  const since = state.t - rpoKeepFrom(state);
  const side = state.readSide || 1;
  let x = mv.x;
  let y = mv.y;
  if (since < K.lead || own) {
    const dy = state.los + K.y - qb.y;
    if (dy > 1) {
      x = state.ballX + side * K.lane - qb.x;
      y = dy;
    } else {
      x = side * K.on;
      y = 1;
    }
  }
  qb.faceTarget = null;
  if (!x && !y) return brake(qb, dt, K.brake);
  if ((since < K.lead || own) && qb.y < state.los + 2) {
    const w = round(state, qb, x, y, side);
    x = w.x;
    y = w.y;
  }
  if ((since < K.lead || own) && solidLanes(state)) {
    const w = bendLane(state, { x, y });
    x = w.x;
    y = w.y;
  }
  RUN_ON.speed = qb.attrs.speed * K.top;
  RUN_ON.cruise = qb.attrs.speed;
  RUN_ON.drive = lerp(K.first, K.drive, clamp(since / K.ramp, 0, 1));
  RUN_ON.turn = K.turn;
  RUN_ON.brake = K.brake;
  moveDir(qb, x, y, 1, dt, RUN_ON);
}
const WAY = { x: 0, y: 0 };
// Bends the way (x, y) of `p` round the linemen in it, into WAY. `out` is
// the side across he leans to.
function round(state, p, x, y, out) {
  const C = RPO.clear;
  const l = hypot(x, y) || 1;
  const ux = x / l;
  const uy = y / l;
  // Across his way, to the side `out`.
  let nx = uy;
  let ny = -ux;
  if (nx * out < 0) {
    nx = -nx;
    ny = -ny;
  }
  let push = 0;
  for (const b of state.blockers) {
    if (b === p || b.id === state.rpoRun.rb || (b.pos !== "OL" && b.status !== "blocking")) continue;
    const rx = b.x + b.vx * 0.3 - p.x;
    const ry = b.y + b.vy * 0.3 - p.y;
    const along = rx * ux + ry * uy;
    if (along < -0.3 || along > C.look) continue;
    const off = rx * nx + ry * ny;
    const miss = C.room - Math.abs(off);
    if (miss <= 0) continue;
    const w = miss * clamp(1.5 - along / C.look, 0, 1);
    push += (off > C.bias ? -1 : 1) * w;
  }
  WAY.x = ux + nx * push * C.bend;
  WAY.y = uy + ny * push * C.bend;
  return WAY;
}

// One step of a lineman. On a zone read he blocks the run and stays out of
// the backfield. False leaves him to rush.js.
export function rpoLine(state, b, dt) {
  const P = state.rpoRun;
  if (P.front && lineMan(state, b, dt)) return true;
  if (P.fam !== "option") return holdOff(state, b, dt);
  if (b.pos === "RB" || !b.block || state.phase !== "live") return false;
  const L = RPO.line;
  const r = b.block.rusherId ? state.byId[b.block.rusherId] : null;
  const rs = r && r.rush;
  if (rs && rs.blockerId === b.id && (rs.phase === "engaged" || rs.phase === "approach")) {
    b.faceTarget = { x: r.x, y: r.y };
    // On the backfield side of his man, a little toward the run.
    const tx = r.x + P.side * 0.3 * L.gap;
    const ty = r.y - 0.95 * L.gap;
    if (rs.phase === "approach") {
      to(b, tx, Math.min(ty, state.los + 1), L.speed + 1.5, dt, 1.5);
      return true;
    }
    const ex = clamp((tx - b.x) * 5, -3, 3);
    const ey = clamp((ty - b.y) * 5, -3, 3);
    ease(b, r.vx + ex, r.vy + ey, 16, dt);
    return true;
  }
  b.faceTarget = null;
  if (b.down > 0) {
    steer(b, b.x, b.y, dt);
    return true;
  }
  // Nobody to block, or beaten: on with the run and up to the second level.
  if (b.block.climb === undefined) b.block.climb = { x: b.x + P.side * L.step, y: Math.max(b.y, state.los + L.up) };
  const z = b.block.climb;
  const on = Math.max(0, state.t - 0.6) * L.on;
  let tx = z.x + P.side * on * 0.6;
  let ty = z.y + on * 0.8;
  // He lets the crashing end by on his way back.
  const e = state.optionKeep && state.endCrash ? state.byId[state.conflictId] : null;
  if (e) {
    const ex = b.x - (e.x + e.vx * 0.4);
    const ey = b.y - (e.y + e.vy * 0.4);
    const g = hypot(ex, ey) || 1;
    if (g < 2) {
      tx = b.x + (ex / g) * 2;
      ty = Math.max(b.y, b.y + (ey / g) * 2) + 1;
    }
  }
  to(b, tx, ty, L.speed, dt, L.on);
  return true;
}

// With the ball out on an RPO or a shovel, a lineman locked up gives no
// more ground into the backfield, and an idle one stays off the back.
function holdOff(state, b, dt) {
  const P = state.rpoRun;
  if (state.phase !== "air" || b.pos === "RB" || !b.block || b.screenBlock || !P.back || !state.mesh || state.mesh.given) return false;
  const M = RPO.room;
  const r = b.block.rusherId ? state.byId[b.block.rusherId] : null;
  const rb = state.byId[P.rb];
  if (r && r.rush && r.rush.phase === "engaged") {
    const dx = b.x - r.x;
    const dy = b.y - r.y;
    const g = hypot(dx, dy) || 1;
    const k = clamp((g - 0.95) * 4, -2, 2);
    ease(b, r.vx - (dx / g) * k, Math.max(r.vy, 0) * 0.5 - (dy / g) * k, M.acc, dt);
    return true;
  }
  const tgt = state.ball.target;
  if (!tgt || !rb) return false;
  const dx = b.x - rb.x;
  const dy = b.y - rb.y;
  const g = hypot(dx, dy) || 1;
  if (g > 2 && !b.block.aside) return false;
  b.block.aside = true;
  const tx = tgt.x - b.x;
  const ty = clamp(tgt.y - b.y, 0, 6);
  const l = hypot(tx, ty) || 1;
  const v = Math.min(b.attrs.speed * 0.45, l * 1.5);
  const w = clamp(2 - g, 0, 1.5) * 3;
  ease(b, (tx / l) * v + (dx / g) * w, Math.max(0, (ty / l) * v) + (dy / g) * w, M.acc, dt);
  return true;
}

// One step of a defender the line has on a zone read.
function zoneRush(state, d, dt) {
  const L = RPO.line;
  const rs = d.rush;
  const b = rs.blockerId ? state.byId[rs.blockerId] : null;
  if (!b || b.pos === "RB" || !b.block || rs.phase === "free") return false;
  if (rs.phase === "approach") {
    if (hypot(b.x - d.x, b.y - d.y) >= L.meet) return false;
    rs.phase = "engaged";
    rs.engagedT = 0;
    b.block.engaged = true;
  }
  if (rs.phase !== "engaged") return false;
  rs.engagedT += dt * (1 + (state.pocketCollapse || 0) * 0.8);
  const off = state.optionKeep && state.t - rpoKeepFrom(state) > L.shed && (d.x - state.ballX) * state.readSide > L.shedOff;
  if (rs.engagedT >= rs.winT || off) {
    rs.phase = "free";
    b.block.engaged = false;
    b.down = 0.25;
    rs.shedAt = state.t;
    d.faceTarget = null;
    return true;
  }
  d.faceTarget = { x: b.x, y: b.y };
  ease(d, state.rpoRun.side * L.flow, d.y - state.los < 2 ? L.push : 0.2, L.acc, dt);
  return true;
}

// The crashing end after a keep: at the back, pulling up off him.
function crashOn(state, d, dt) {
  const C = RPO.crash;
  const rb = state.byId[state.rpoRun.rb];
  const side = state.readSide;
  let tx = state.ballX + side * C.x;
  let ty = state.los + C.y;
  let vx = 0;
  let vy = 0;
  if (rb) {
    vx = rb.vx;
    vy = rb.vy;
    tx = rb.x + vx * C.lead;
    ty = rb.y + vy * C.lead;
  }
  const dx = tx - d.x;
  const dy = ty - d.y;
  const g = hypot(dx, dy) || 1;
  const room = fitted(state) ? ROOM.rpo.room : C.room;
  const v = clamp((g - room) * C.slow, -2, C.speed);
  const ride = clamp(1 - (g - room) / 2, 0, 1);
  let wy = (dy / g) * v + vy * ride;
  const low = underLine(state, d);
  if (d.y > low - 0.3 && g > room + 0.5) wy = Math.min(wy, clamp((low - d.y) * 5, -C.speed, 0));
  ease(d, (dx / g) * v + vx * ride, wy, C.acc, dt);
}
// The depth at which the crashing end goes by behind the linemen ahead of him.
function underLine(state, d) {
  const C = RPO.crash;
  let low = Infinity;
  for (const b of state.blockers) {
    if (b.id === state.rpoRun.rb || (b.pos !== "OL" && b.status !== "blocking")) continue;
    const ahead = (d.x - b.x) * state.readSide;
    if (ahead > -0.8 && ahead < 3 && b.y < d.y + 1.5) low = Math.min(low, b.y - C.under);
  }
  return low;
}

// When a keep's way out of the mesh begins.
function rpoKeepFrom(state) {
  const W = state.rpoRun.back && state.rpoRun.back.pass;
  return W && !W.behind ? W.until : state.scramble.t0;
}

// The man the shovel goes to takes it in stride.
function flipStep(state, r, dt) {
  const b = state.ball;
  if (state.phase !== "air" || b.targetId !== r.id || b.throwaway || r.screenBlock || (r.route && r.route.legal)) return false;
  const since = state.t - b.releaseT;
  if (since < RPO.shovel.meet) return false;
  const remain = Math.max(dt, b.T - since);
  const dx = b.target.x - r.x;
  const dy = b.target.y - r.y;
  const d = hypot(dx, dy);
  r.faceTarget = null;
  if (d < 0.1) {
    brake(r, dt);
    return true;
  }
  const want = Math.min(oldLegs(r).speed * 1.1, d / remain);
  ease(r, (dx / d) * want, (dy / d) * want, 16, dt);
  return true;
}

// The decision at the mesh is made.
export function rpoDone(state, given) {
  const P = state.rpoRun;
  if (P.decided !== null) return;
  P.decided = state.t;
  const m = state.mesh;
  const d = state.drop;
  if (!given && P.fam === "rpo" && state.qbSet && state.ball.state === "held" && RPO.settle > 0) P.settle = { t0: state.t, t1: state.t + RPO.settleFor, dy: -RPO.settle, done: false };
  if (!m) return;
  m.given = given;
  const early = state.t < d.mesh - 1e-6;
  if (given && state.t > d.mesh + 0.05) {
    // Waited for.
    const rb = state.byId[m.rb];
    m.t = state.t;
    m.t1 = m.t + RPO.ride[1];
    m.x = rb.x;
    m.y = rb.y;
    if (state.carryOut) {
      state.carryOut.t1 += m.t - state.carryOut.t0;
      state.carryOut.t0 = m.t;
    }
  }
  if (early) {
    // Decided before the mesh. The spot stays the planned one.
    const rb = state.byId[m.rb];
    m.t = state.t;
    m.t0 = Math.max(0, m.t - RPO.ride[0]);
    m.t1 = m.t + RPO.ride[1];
    m.early = { x: rb.x, y: rb.y };
  }
  if (given) return;
  state.carryOut = null;
  if (state.optionKeep && P.back && P.back.reads) {
    const behind = state.t < m.at - RPO.pass.late;
    P.back.pass = { behind, until: behind ? state.t + 0.8 : m.at + RPO.pass.hold, gone: false };
  }
}

// What the give is worth: the run game's read of the box as it lined up.
// (By this later mesh the second level has left the spots the model counts.)
export function rpoOutlook(state) {
  const P = state.rpoRun;
  const now = [];
  for (const [id, x, y] of P.lined) {
    const p = state.byId[id];
    now.push(p.x, p.y);
    p.x = x;
    p.y = y;
  }
  const outlook = runOutlook(state, { runKey: state.setup.runKey, side: P.side });
  P.lined.forEach(([id], i) => {
    const p = state.byId[id];
    p.x = now[2 * i];
    p.y = now[2 * i + 1];
  });
  return outlook;
}

// ------------------------------------------------------------ the quarterback

// Whether a press made before the mesh still waits for the ride. The planned
// release on the queue says so from the press on.
export function rpoHolds(state, q) {
  const d = state.drop;
  let at = d.shovel || 0;
  if (d.ride && q.t0 < d.mesh && !state.scramble && !state.qbRunner) {
    const r = state.byId[q.id];
    const own = r && r.route && RPO.routes[r.route.key];
    at = d.ride + ((own && own.wait) || 0);
  }
  if (q.releaseT !== undefined && q.releaseT < at) q.releaseT = at;
  return state.t < at - 1e-6;
}

// Whether his eyes stay where they are for now on a throw that waits for
// the ride: they go to the man once the mesh is over. `look` is engine.js's
// setEyes.
export function rpoHoldsEyes(state, cmd) {
  const d = state.drop;
  const P = state.rpoRun;
  P.turn = null;
  if (!d.ride || state.t >= d.mesh || !state.byId[cmd.id] || !state.qbEyes || state.qbEyes.id === cmd.id || state.scramble || state.qbRunner) return false;
  P.turn = { at: d.mesh, done: false };
  return true;
}
export function rpoTurns(state, q, look) {
  const T = state.rpoRun.turn;
  if (!T || T.done || (state.t < T.at - 1e-6 && !state.scramble && !state.qbRunner)) return;
  T.done = true;
  T.at = state.t;
  look(state, { id: q.id });
}
// Since when his eyes have been on their way to the queued throw.
export const rpoTurnFrom = (state, q) => (state.rpoRun.turn ? state.rpoRun.turn.at : q.t0);

// A short step back out of the mesh, his platform kept.
export function rpoQbStep(state, qb, dt) {
  const h = state.rpoRun.settle;
  if (!h || h.done) return false;
  if (state.t >= h.t1) {
    h.done = true;
    qb.vx = 0;
    qb.vy = 0;
    return false;
  }
  const span = h.t1 - h.t0;
  const u = clamp((state.t - h.t0 + dt / 2) / span, 0, 1);
  qb.vx = 0;
  qb.vy = (h.dy * 6 * u * (1 - u)) / span;
  if (qb.kin) {
    qb.kin.want = Math.abs(qb.vy);
    qb.kin.asked = true;
  }
  return true;
}

// ------------------------------------------------------------ routes

// Plans an option route: off the line sooner and run harder than on a drop.
export function planRpoRoute(state, r, o) {
  if (!isRpoRun(state)) return planRoute(state, r, o);
  const route = r.route;
  const own = RPO.routes[route.key] || {};
  const pace = RPO.route.pace;
  if (own.stem && !route.customDepth && !r.routeMod && route.pts.length) {
    const top = route.pts[0].y - state.los;
    const by = Math.min(0, own.stem - top);
    if (by < 0 && top > 3) route.pts = route.pts.map((p) => ({ ...p, y: Math.min(END_LINE_OPP - 1, p.y + by) }));
  }
  const start = RUN.start;
  const drive = RUN.drive;
  const attrs = r.attrs;
  RUN.start = RPO.route.start;
  RUN.drive = RPO.route.drive;
  r.attrs = { ...attrs, speed: attrs.speed * pace };
  try {
    planRoute(state, r, o);
  } finally {
    RUN.start = start;
    RUN.drive = drive;
    r.attrs = attrs;
  }
  // (The read is made at the mesh, before a deeper route has broken.)
  if (route.run) route.run.ready = true;
}

function shapeBubble(state, r) {
  const route = r.route;
  const B = RPO.bubble;
  route.delay = (route.delay || 0) + B.delay;
  if (route.legal || route.pts.length !== B.pts.length || route.customDepth || r.routeMod) return;
  const out = Math.sign(route.pts[0].x - r.x) || 1;
  route.pace = B.pace;
  route.pts = route.pts.map((p, i) => ({ ...p, x: clamp(r.x + out * B.pts[i][0], 2.5, FIELD_WIDTH - 2.5), y: state.los + B.pts[i][1] }));
}

// ------------------------------------------------------------ the defense

const quick = (r) => !!r && r.status !== "blocking" && !!r.route && !!r.route.run && !!RPO.routes[r.route.key];
const underZone = (state, d) => {
  const z = d.ai.assign.t === "zone" ? state.zones[d.ai.assign.zone] : null;
  return z && z.kind !== "deep" ? z : null;
};

// The defender an RPO reads, of `cands` (nearest the apex first). Against
// zone it is the one whose ground the first read is caught in.
export function rpoReader(state, cands) {
  const c = cands[0];
  if (!c || !isRpoRun(state) || c.ai.assign.t === "man") return c;
  const r = state.reads && state.reads[0] && state.byId[state.reads[0].id];
  if (!quick(r)) return c;
  const p = routeAhead(state, r, RPO.pick);
  let best = c;
  let low = Infinity;
  for (const d of cands) {
    const z = underZone(state, d);
    if (!z || d.rush || d.ai.assign.t === "rush") continue;
    const k = hypot(d.x - p.x, (d.y - p.y) * 0.7) + hypot(z.lx - p.x, 0) * 0.6;
    if (k < low) {
      low = k;
      best = d;
    }
  }
  return best;
}

// Who sits on which quick route.
function planCover(state) {
  const Q = RPO.squat;
  const g = dice(state, "squat");
  const cov = state.defense.filter((d) => !d.rush && d.ai && d.ai.assign);
  const bit = !!state.rpoBite;
  if (bit) for (const d of cov) if (d.ai.assign.t === "zone") d.ai.ballReact *= underZone(state, d) ? RPO.fooled : RPO.fooledDeep;
  const take = (d, r, share, roll) => {
    const own = RPO.routes[r.route.key];
    const k = d.id === state.conflictId ? own.read ?? Q.read : share * (own.squat ?? 1);
    if (d.ai.rpoBite || roll >= k) return;
    d.ai.rpoOn = r.id;
    d.ai.ballReact *= Q.ball;
  };
  const taken = new Set();
  const pairs = [];
  for (const r of state.receivers) {
    if (!quick(r)) continue;
    const roll = g.next();
    const d = cov.find((o) => o.ai.assign.t === "man" && o.ai.assign.targetId === r.id);
    if (d) {
      take(d, r, Q.man, roll);
      continue;
    }
    const p = routeAhead(state, r, releaseOf(state.drop) + (RPO.routes[r.route.key].wait || 0) + 0.5);
    const o = { r, roll };
    for (const m of cov) {
      const z = underZone(state, m);
      if (!z || p.x < z.x0 - Q.pad || p.x > z.x1 + Q.pad) continue;
      const k = hypot(m.x - p.x, m.y - p.y) - (m.id === state.conflictId ? 3 : 0);
      if (k < Q.reach) pairs.push({ d: m, o, k });
    }
  }
  pairs.sort((a, b) => a.k - b.k);
  for (const { d, o } of pairs) {
    if (taken.has(d.id) || taken.has(o.r.id)) continue;
    taken.add(d.id);
    taken.add(o.r.id);
    take(d, o.r, Q.zone, o.roll);
  }
}

// He sits on his man and drives on the break.
function squatStep(state, d, dt) {
  const Q = RPO.squat;
  const r = state.byId[d.ai.rpoOn];
  const t = state.t;
  if (!r || r.screenBlock || state.scramble || state.qbRunner || state.tucked || state.free) return false;
  const b = state.ball;
  const top = d.attrs.speed;
  if (state.phase === "air") {
    if (b.throwaway || !b.target) return false;
    const since = t - b.releaseT;
    if (since >= d.ai.ballReact) {
      const dist = hypot(b.target.x - d.x, b.target.y - d.y);
      if (dist > 10) return false;
      d.faceTarget = null;
      const need = dist / Math.max(0.1, b.T - since);
      to(d, b.target.x, b.target.y, clamp(need * 1.3, 4, top * Q.drive), dt, 3.5);
      return true;
    }
  } else if (state.phase !== "live" || t > releaseOf(state.drop) + Q.until) return false;
  if (t < Q.from) {
    eyes(state, d);
    brake(d, dt);
    return true;
  }
  const run = r.route.run;
  const ahead = run && !run.left && r.status !== "settled" ? routeAhead(state, r, Q.lead) : r;
  const inside = r.x < state.ballX ? 1 : -1;
  const tx = clamp(ahead.x + inside * Q.inside, 0.8, FIELD_WIDTH - 0.8);
  let ty = Math.max(state.los + 1.5, ahead.y + Q.room);
  // The man read shows what he is doing: sitting, he gives ground first.
  if (d.id === state.conflictId && t < state.drop.mesh + RPO.sit.until) ty = Math.max(ty, state.rpoRun.readY + RPO.sit.give);
  const ex = tx - d.x;
  const ey = ty - d.y;
  const e = hypot(ex, ey);
  const c = Math.min(e * Q.gain, Math.sqrt(2 * d.attrs.decel * 0.7 * e));
  const seen = delayedState(r, t, d.ai.react * 0.6);
  const wx = seen.vx * 0.6 + (e > 1e-6 ? (ex / e) * c : 0);
  const wy = seen.vy * 0.6 + (e > 1e-6 ? (ey / e) * c : 0);
  const w = Math.min(top * Q.pace, hypot(wx, wy));
  if (w > 4.2 && wy > -1) d.faceTarget = null;
  else if (w < 3.4 || wy < -1.5) eyes(state, d);
  if (w < 0.3) {
    brake(d, dt);
    return true;
  }
  RUNON.speed = w;
  RUNON.cruise = top * 0.9;
  moveDir(d, wx, wy, 1, dt, RUNON);
  return true;
}
const RUNON = { speed: 0, cruise: 0, drive: 1, brake: 1, turn: 1, free: true, planned: false };

function planWiden(state) {
  const W = RPO.widen;
  const g = dice(state, "widen");
  for (const rd of state.reads) {
    const r = state.byId[rd.id];
    const roll = g.next();
    if (!r || !r.route || (r.route.key !== "bubble" && r.route.key !== "flat") || r.status === "blocking") continue;
    if (roll >= (state.rpoBite ? W.bit : W.share)) continue;
    const pts = r.route.pts;
    const out = Math.sign(pts[pts.length - 1].x - r.x) || 1;
    const p = r.route.run ? routeAhead(state, r, releaseOf(state.drop) + 0.6) : pts[Math.min(2, pts.length - 1)];
    let best = null;
    let low = W.reach;
    for (const d of state.defense) {
      if (d.rush || d.ai.rpoBite || d.ai.rpoOn || d.ai.rpoWide || d.y - state.los > 10) continue;
      const a = d.ai.assign;
      if (a.t === "man" ? a.targetId !== r.id : !underZone(state, d) && !(d.pos === "CB" && r.route.key === "bubble" && !state.rpoBite)) continue;
      const k = hypot(d.x - p.x, d.y - p.y);
      if (k < low) {
        low = k;
        best = d;
      }
    }
    if (best) best.ai.rpoWide = { x: clamp(p.x + out * W.out, 1.5, FIELD_WIDTH - 1.5), y: Math.max(state.los, p.y) + W.over };
  }
}

function planFlow(state) {
  const F = RPO.flow;
  const g = dice(state, "flow");
  const bit = !!state.rpoBite;
  const mesh = state.drop.mesh;
  for (const d of state.defense) {
    const roll = g.next();
    if (d.rush || d.id === state.conflictId || d.ai.rpoOn || d.ai.rpoWide) continue;
    const off = d.x - state.ballX;
    const depth = d.y - state.los;
    if (bit && (d.role === "FS" || d.role === "SS") && /^quarter[SWLR]I$/.test(d.ai.assign.zone || "")) {
      d.ai.rpoFlow = { x: d.x - clamp(off, -1, 1), y: d.y - F.fit, until: mesh + F.fitHold };
      continue;
    }
    if (!underZone(state, d) || depth > 8.5 || Math.abs(off) > F.wide || (d.pos !== "LB" && !bit)) continue;
    if (roll >= (bit ? F.bit : F.share)) continue;
    d.ai.rpoFlow = { x: intoBox(state, d, F.side), y: Math.min(d.y, Math.max(state.los + RPO.bite.floor, d.y - F.depth)), until: mesh + F.hold };
  }
}

// Where a defender filling against the run ends up across the field: in
// toward the box, and with the flow once he is in it.
function intoBox(state, d, by) {
  const off = narrow(d.x, state.ballX) - state.ballX;
  if (Math.abs(off) > 3.5) return boxX(state, off - Math.sign(off) * Math.min(by, Math.abs(off) - 2));
  return boxX(state, off + state.rpoRun.side * by * 0.7);
}

const GO = { speed: 0, arrive: true, vEnd: undefined, brake: 1, drive: 1, turn: 1, free: false };
function to(d, x, y, v, dt, vEnd = 0) {
  GO.speed = v;
  GO.vEnd = vEnd;
  steer(d, x, y, dt, GO);
}
const eyes = (state, d) => {
  d.faceTarget = { x: state.qb.x, y: state.qb.y };
};

// Into his run fit, and on through it once he is there.
function fill(state, d, at, v, dt) {
  const on = clamp((state.t - state.drop.mesh + 0.2) * RPO.drift, 0, 1.5);
  const off = at.x - state.ballX;
  to(d, at.x + state.rpoRun.side * on * 0.3 - Math.sign(off) * Math.min(on, Math.abs(off)) * 0.7, Math.max(state.los + 0.8, at.y - on * 0.5), v, dt);
}

// A ball thrown out to the flat or behind the line: the defense comes for it.
function swarmStep(state, d, dt) {
  const W = RPO.swarm;
  const b = state.ball;
  if (b.throwaway || !b.target || b.target.y - state.los > W.under || (state.screen && state.screen.option) || d.blockedUntil > state.t || state.free) return false;
  if (state.t - b.releaseT < (state.rpoBite ? W.bit : W.after)) return false;
  if (hypot(b.target.x - d.x, b.target.y - d.y) > W.reach) return false;
  d.faceTarget = null;
  const v = d.attrs.speed * W.pace;
  to(d, b.target.x, Math.max(state.los + 0.5, b.target.y + W.up), v, dt, v);
  return true;
}

// Whether the man who bit is still in his run fit.
const rpoBiting = (state, d) => !!d.ai.rpoBite && state.t < state.drop.mesh + RPO.bite.hold && !(state.phase === "air" && state.t - state.ball.releaseT > RPO.bite.late);

// One step of a defender these plays script. False leaves him to engine.js.
export function rpoDefend(state, d, dt) {
  if (!defend(state, d, dt)) return false;
  if (d.legs && d.cover) noteGait(state, d);
  return true;
}

// Keeps d.cover.gaits up while these plays move him, with cover-move.js's
// own debounce.
function noteGait(state, d) {
  const L = d.legs;
  const t = state.t;
  const sp = hypot(d.vx, d.vy);
  let gait = "run";
  if (sp < (L.gait === "still" ? 0.9 : 0.5)) gait = "still";
  else if (d.faceTarget) {
    const fx = d.faceTarget.x - d.x;
    const fy = d.faceTarget.y - d.y;
    const k = (fx * d.vx + fy * d.vy) / ((hypot(fx, fy) || 1) * sp);
    if (k <= (L.gait === "run" ? 0.35 : 0.55)) {
      L.side = L.side ? k > -0.45 : k > -0.25;
      gait = L.side ? "shuffle" : "pedal";
    }
  } else if (d.vy > 0 && sp > 3 && d.cover.openT === null) d.cover.openT = t;
  if (gait === L.gait) {
    L.next = gait;
    return;
  }
  if (gait !== L.next) {
    L.next = gait;
    L.nextT = t;
  }
  if (t - L.nextT < (COVER.settle ?? 0.12) || t - L.since < (COVER.dwell ?? 0.4)) return;
  L.gait = gait;
  L.since = t;
  if (d.cover.gaits.length < 40) d.cover.gaits.push({ t, gait });
}

function defend(state, d, dt) {
  const P = state.rpoRun;
  const t = state.t;
  const mesh = state.drop.mesh;
  const live = state.phase === "live" && state.ball.state === "held";
  if (P.front && d.rush && !(live && state.qbPulled && P.fam === "shovel" && downhill(state, d, dt)) && lineFoe(state, d, dt)) return true;
  if (P.fam === "shovel") {
    const S = RPO.shovel;
    const side = P.flipSide || 1;
    if (state.phase !== "live" && state.phase !== "air") return false;
    if (live && state.qbPulled && downhill(state, d, dt)) return true;
    if (d.id !== state.conflictId) {
      const f = d.ai.rpoFlow;
      if (!f || d.rush || state.scramble || state.free || t >= f.until || (state.phase === "air" && t - state.ball.releaseT > 0.2)) return false;
      eyes(state, d);
      if (t < 0.25) brake(d, dt);
      else to(d, f.x, f.y, S.fitSpeed, dt);
      return true;
    }
    if (!d.ai.rpoBite && state.phase === "air" && S.close && state.ball.targetId === P.flip) {
      const r = state.byId[P.flip];
      d.faceTarget = null;
      closeOn(d, r, S.lead, S.close, dt);
      return true;
    }
    if (state.scramble) return false;
    if (t >= state.drop.shovel + (d.ai.rpoBite ? S.hold : 0)) {
      if (live && !d.ai.rpoBite && ROOM.letBy.on && roomy(state) && letsBy(state, d, side, dt)) return true;
      // The ball still held, he goes on after the fake before he turns back.
      // (No longer for the moment the flip waited.)
      const sold = P.back && P.back.drive ? S.sold - ROOM.flip.wait : S.sold;
      if (!d.ai.rpoBite || !live || t >= state.drop.shovel + sold) return false;
      d.faceTarget = null;
      to(d, boxX(state, side * S.x), state.los - 1.5, S.speed * 0.6, dt);
      return true;
    }
    if (d.ai.rpoBite) {
      d.faceTarget = null;
      if (t < S.from) brake(d, dt);
      else to(d, state.dropTarget.x + side * S.x, state.dropTarget.y + S.y, S.speed, dt, 2);
    } else {
      eyes(state, d);
      to(d, boxX(state, side * S.sitX), state.los + S.sitY, S.sitSpeed, dt);
    }
    return true;
  }
  if (P.fam === "option") {
    if (d.rush && state.phase === "live") return zoneRush(state, d, dt);
    if (d.rush || state.phase !== "live") return false;
    const side = state.readSide;
    const since = state.optionKeep ? t - rpoKeepFrom(state) : 0;
    if (d.ai.optionRead === "crash" && (!state.qbRunner || since < RPO.crash.recover)) {
      const C = RPO.crash;
      d.faceTarget = null;
      if (t < C.from) brake(d, dt);
      else if ((d.x - state.ballX) * side > C.flat + 0.4 && d.y - state.los > C.flatY - 0.8) to(d, state.ballX + side * (C.flat - 1), Math.min(state.los + C.flatY, underLine(state, d)), C.speed, dt, C.speed);
      else if (state.optionKeep) crashOn(state, d, dt);
      else to(d, state.ballX + side * C.x, state.los + C.y, C.speed, dt, 2);
      return true;
    }
    if (state.optionKeep && d.ai.optionRead === "sit" && since < 2.5) {
      const W = RPO.wait;
      if (since < W.react) {
        to(d, boxX(state, side * W.x), state.los + W.y, W.speed, dt);
        return true;
      }
      const q = state.qb;
      const lead = clamp(hypot(q.x - d.x, q.y - d.y) / 9, 0, 0.8);
      d.faceTarget = null;
      to(d, q.x + q.vx * lead, q.y + q.vy * lead, W.close, dt, W.close);
      return true;
    }
    if (state.qbRunner && !(state.optionKeep && !d.ai.optionRead && t - state.scramble.t0 <= rpoChase(state, d))) return false;
    if (d.ai.optionRead) {
      const W = RPO.wait;
      eyes(state, d);
      to(d, boxX(state, side * W.x), state.los + W.y, W.speed, dt);
      return true;
    }
    if (d.ai.scrape) {
      to(d, d.ai.scrape.x, d.ai.scrape.y, RPO.scrape.speed, dt);
      return true;
    }
    if (d.pos === "LB" || (d.role === "SS" && d.y - state.los < 9)) {
      const F = RPO.fit;
      if (d.ai.rpoSpot === undefined) d.ai.rpoSpot = { x: state.ballX - side * F.x + (d.x - state.ballX) * 0.3, y: state.los + F.y };
      eyes(state, d);
      const on = Math.max(0, since) * F.on;
      const fy = Math.max(state.los + 0.8, d.ai.rpoSpot.y - on * 0.5);
      to(d, d.ai.rpoSpot.x - side * on, state.optionKeep && state.solid ? fitDepth(state, d, d.ai.rpoSpot.x - side * on, fy) : fy, F.speed, dt);
      return true;
    }
    return false;
  }
  // RPO.
  if (d.rush && !d.rush.blockerId && live && !state.scramble && t > RPO.free.from && t < releaseOf(state.drop) + RPO.free.until) {
    // A free rusher reads the mesh before he comes.
    to(d, state.qb.x, state.qb.y, RPO.free.speed, dt, RPO.free.speed);
    return true;
  }
  if (d.rush) return false;
  const w = d.ai.rpoWide;
  if (w && live && !state.scramble && !state.free && t < releaseOf(state.drop) + 0.8) {
    eyes(state, d);
    if (t < RPO.widen.from) brake(d, dt);
    else to(d, w.x, w.y, RPO.widen.speed, dt);
    return true;
  }
  if (d.id === state.conflictId) {
    if (d.ai.rpoBite) {
      const B = RPO.bite;
      if (!rpoBiting(state, d)) return state.phase === "air" && swarmStep(state, d, dt);
      if (!d.ai.rpoSpot) d.ai.rpoSpot = { x: intoBox(state, d, B.inside), y: Math.min(d.y, Math.max(state.los + B.floor, d.y - B.depth)) };
      eyes(state, d);
      if (t < B.from) brake(d, dt);
      else fill(state, d, d.ai.rpoSpot, B.speed, dt);
      return true;
    }
    if (d.ai.rpoOn) return squatStep(state, d, dt);
    if (state.phase === "air") return swarmStep(state, d, dt);
    const S = RPO.sit;
    if (S.back > 0 && d.ai.assign.t === "zone" && live && t < mesh + S.hold) {
      if (!d.ai.rpoSpot) d.ai.rpoSpot = { x: d.x, y: d.y + S.back };
      eyes(state, d);
      if (t < S.from) brake(d, dt);
      else to(d, d.ai.rpoSpot.x, d.ai.rpoSpot.y, S.speed, dt);
      return true;
    }
    return false;
  }
  if (d.ai.rpoOn) return squatStep(state, d, dt);
  if (state.phase === "air" && swarmStep(state, d, dt)) return true;
  const f = d.ai.rpoFlow;
  if (f && (live || (state.phase === "air" && t - state.ball.releaseT < RPO.flow.late)) && !state.scramble && !state.free && t < f.until) {
    eyes(state, d);
    if (t < RPO.flow.from) brake(d, dt);
    else fill(state, d, f, RPO.flow.speed, dt);
    return true;
  }
  return false;
}

// One step of a defender against a quarterback running the shovel himself.
function downhill(state, d, dt) {
  const P = state.rpoRun;
  const D = RPO.downhill;
  const q = state.qb;
  const t = state.t;
  if (P.ran == null) {
    if (!(state.free || state.steered) || state.throwQueue) return false;
    if (!state.qbRunner && (q.y - state.dropTarget.y < D.up || q.vy < D.pace)) return false;
    P.ran = t;
  }
  const end = d.id === state.conflictId;
  if (!end) {
    if (d.rush || !d.ai) return false;
    if (d.ai.rpoRan === undefined) {
      const at = P.lined.find((l) => l[0] === d.id);
      const box = d.pos === "LB" || d.role === "NB" || (d.pos === "S" && at && at[2] - state.los < D.deep);
      d.ai.rpoRan = box ? P.ran + D.react + (d.ai.rpoFlow ? D.bit : 0) + D.per * hypot(q.x - d.x, q.y - d.y) : null;
    }
    if (d.ai.rpoRan === null || t < d.ai.rpoRan) return false;
  } else if (t < P.ran + D.end + (d.ai.rpoBite ? D.endBit : 0)) return false;
  // (On the legs the chase of a quarterback is built on.)
  const v = oldLegs(d).speed * D.speed;
  const rx = q.x - d.x;
  const ry = q.y - d.y;
  const gap = hypot(rx, ry);
  const vy = Math.max(q.vy, 3);
  const A = q.vx * q.vx + vy * vy - v * v;
  const B = 2 * (rx * q.vx + ry * vy);
  const disc = B * B - 4 * A * gap * gap;
  let lead = D.lead;
  if (Math.abs(A) > 1e-6 && disc >= 0) {
    const r = Math.sqrt(disc);
    const t1 = (-B - r) / (2 * A);
    const t2 = (-B + r) / (2 * A);
    const m = t1 > 0 && t2 > 0 ? Math.min(t1, t2) : Math.max(t1, t2);
    if (m > 0) lead = Math.min(m, D.lead);
  }
  let y = q.y + vy * lead;
  if (!end && gap > D.near) y = Math.max(y, state.los + D.y);
  d.faceTarget = null;
  CHASE.speedFrac = D.speed;
  oldSteer(d, clamp(q.x + q.vx * lead, 0.5, FIELD_WIDTH - 0.5), Math.min(y, END_LINE_OPP - 0.6), dt, CHASE);
  return true;
}
const CHASE = { arrive: false, speedFrac: 1 };

// Seconds after a keep before `d` comes for the quarterback.
export function rpoChase(state, d) {
  const C = RPO.chase;
  const flows = d.pos === "LB" || !!d.ai.rpoSpot;
  const lead = rpoKeepFrom(state) - state.scramble.t0;
  if (!state.endCrash) return (flows ? C.satFlow : C.sat) + lead;
  return (d.ai.scrape ? C.scrape : flows ? C.flow : C.other) + lead;
}

// ------------------------------------------------------------ the screen in it

// The screen man's times on this clock. `R` is his set of rules. The key's
// moment is the press before the mesh, and he holds behind the line for as
// long as that moment keeps its worth.
export function rpoScreenTimes(state, R) {
  const d = state.drop;
  if (!isRpoRun(state) || !d.rpo) return;
  const span = R.turnAt - R.lastKey;
  R.lastKey = r3(d.mesh - RPO.press);
  const turn = Math.max(R.lastKey + span, d.shovel ? RPO.screen.turnShovel : RPO.screen.turn);
  R.turnAt = R.spare ? Math.min(turn, d.mesh + RPO.screen.spare) : turn;
}

// Whether `d` may rally to an option's bubble now.
export function rpoRallies(state, d) {
  return state.t >= state.throwInfo.t + RPO.screen.rally && !rpoBiting(state, d);
}
export function rpoRally(state, d, x, y, dt) {
  to(d, x, y, d.attrs.speed * RPO.screen.rallyPace, dt, d.attrs.speed);
  if (d.legs && d.cover) noteGait(state, d);
}

// The shovel held where the man it goes to crosses behind the line (screen
// rules): the end who sat lets him by in front before he rushes.
function letsBy(state, d, side, dt) {
  const K = ROOM.letBy;
  const id = state.rpoRun.flip;
  const sc = state.screen;
  if (!sc || !sc.men || !sc.men[id] || state.t >= state.drop.shovel + K.most) return false;
  // (A quarterback coming upfield is gone after at once.)
  const mv = state.moveInput;
  if (state.rpoRun.ran != null || state.qbRunner || state.qb.vy > K.climb || (mv && mv.y > K.climbIn)) return false;
  const r = state.byId[id];
  if (!r || (d.x - r.x) * side < -K.by || r.vx * side < K.pace) return false;
  const S = RPO.shovel;
  eyes(state, d);
  to(d, boxX(state, side * S.sitX), Math.max(state.los + S.sitY, r.y + Math.max(0, r.vy) * K.look + K.clear), K.speed, dt);
  return true;
}

// One step of the shovel's end after the catch. False leaves him to engine.js.
export function rpoPursue(state, d, c, dt) {
  const S = RPO.shovel;
  if (d.id !== state.conflictId || c.id !== state.rpoRun.flip) return false;
  const since = state.t - state.yacStart;
  if (d.ai.rpoBite) {
    if (since > S.late) return false;
    brake(d, dt, 0.7);
    return true;
  }
  if (!S.close || since > 1.5) return false;
  d.shedAt = state.t; // (the end the play reads is left unblocked)
  closeOn(d, c, clamp(hypot(c.x - d.x, c.y - d.y) / 8, 0, S.lead), S.close, dt);
  return true;
}

// Straight at where `c` will be `lead` seconds on, expecting him to turn up.
function closeOn(d, c, lead, v, dt) {
  const dx = c.x + c.vx * lead - d.x;
  const dy = c.y + Math.max(c.vy, 3) * lead - d.y;
  const l = hypot(dx, dy) || 1;
  ease(d, (dx / l) * v, (dy / l) * v, 14, dt);
}

function ease(p, wx, wy, acc, dt) {
  let ex = wx - p.vx;
  let ey = wy - p.vy;
  const e = hypot(ex, ey);
  const lim = acc * dt;
  if (e > lim) {
    ex *= lim / e;
    ey *= lim / e;
  }
  p.vx += ex;
  p.vy += ey;
  if (p.kin) {
    p.kin.want = hypot(wx, wy);
    p.kin.asked = true;
  }
}
