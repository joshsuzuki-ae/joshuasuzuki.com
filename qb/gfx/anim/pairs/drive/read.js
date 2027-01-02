// The fight the simulation plays inside a held block (s.fights), read for
// the solvers that draw it. One reader serves every solver: it follows
// one pair's fight a 60 Hz step at a time and cuts each of the
// simulation's beats into the shorter exchanges the picture shows.
// Read only.
import { fightAt, fightNow, createFightNow, fightHelpAt } from "../../solid-read.js";
import { clamp, sat, hash, rng } from "../math.js";

export const DT = 1 / 60;

export const DRIVE = {
  on: true,
  // Strength of the blow at contact: `jolt` of `mid` draws at `at`, each
  // unit of jolt adds `per`, within [lo, hi].
  jolt: { mid: 0.5, held: 0.49, rpo: 0.62, screen: 0.57, at: 1.05, per: 3, pass: 5, lo: 0.75, hi: 1.35 },
  // Size of an exchange for a beat of force 0.55 and 0.95.
  force: [0.85, 1.12],
  // Gain on the recorded push, leverage and sideways pressure, and the
  // leverage of an even fight.
  push: 1.15, lev: 2.6, levMid: 0.1, side: 1.5,
  // Share of the picture's own travel kept, since the simulation already
  // moves the pair: along the line between them, across it when the beat
  // goes sideways, and across it on a straight beat.
  surge: 0.5, sway: 0.6, straight: 0.85,
  // Seconds into a beat before the man winning ground may take it from
  // the one who began it, how clearly he must be winning, and how
  // clearly to take it at once.
  turnAfter: 0.14, turn: 0.25, turnNow: 0.6,
  // Size of the hand fighting that fills out a beat.
  fill: 0.8,
  // Size of every exchange in pass protection and on runs.
  pass: 1, run: 1.05,
  // Size of the trade across a held run block, and of a double team's turns.
  trade: 1, tandem: 1.12,
  // Seconds a pair waits for its fight to be recorded, and holds on to
  // one that has ended.
  wait: 0.12, after: 0.1,
  // Share of invented displacement kept (space.js).
  way: 0.6, wayMost: 0.45, wayTurn: 0.75,
  helper: { given: 1.15, found: 1.05, meet: 0.8, reach: 2.2, loose: 2.2, way: 0.6 },
  // The jolt through a block the ball carrier piles into (pile.js): its
  // size, the least a back's hit shows, yards the pair is knocked along
  // and across, radians it is wrung round and the far man's pads come up,
  // and the size of what the struck man himself shows. `back`: yd/s a
  // block ahead of him loses ground at before the defender is shown
  // driving it there.
  pile: { on: true, gain: 1, least: 0.8, go: 0.24, across: 0.2, twist: 0.16, rock: 0.38, struck: 1, back: [0.5, 1.4] },
  // Steadiness of a held run block the simulation throws about
  // (steady.js). `spin` rad/s and `jerk` yd/s of sudden change at which
  // it begins and is full; seconds it lasts after; share of the
  // picture's own motion let through each step; rad/s the pair follows
  // and turns in all (`least` while the simulation holds it square); yd/s the defender crosses his blocker. `brace`:
  // seconds before the ball carrier reaches the blocker at which the
  // pair begins to set itself and is set, and how far off his path (yd).
  // `wide`, `far`: furthest the second blocker of a double team stands
  // across and off the defender's chest. `lag`: how far behind his spot
  // he is carried along, at up to `carry` yd/s.
  steady: { on: true, spin: [1.3, 2.8], jerk: [1.5, 2.8], hold: 0.6, keep: 0.012, rate: 1.8, most: 2.2, least: 1.4, across: 0.35, brace: [0.5, 0.3, 0.5, 0.9], wide: 0.68, far: 1.02, lag: [0.05, 0.2], carry: 3.5 },
  // A block cut short on its way in is replayed from where it was shown (handover.js).
  cut: { on: true },
  // Room between neighbouring blocks and as a block lets go after the
  // whistle (room.js). Yards between trunks' axes, and the share of the
  // difference in bulk added to them.
  room: {
    on: true, clear: 0.46, bulk: 0.4,
    // Furthest a pair is held back, and how far past its own spot.
    most: 0.6, spare: 0.15,
    // Seconds looked ahead at the pace two men close.
    look: 0.1,
    // Whether a man alone in his set counts too. The guard on drawn
    // bodies moves him; the second man of a double team always counts.
    set: false,
    // Seconds over which two men who blocked each other come to count.
    grace: 0.6,
    // Room the second man of a double team keeps from his teammate and
    // from the rusher, and the furthest he gives while he holds on.
    mate: 0.38, rusher: 0, mateMost: 0.1,
    // After the whistle: the same room, what is asked ahead of it, the
    // furthest each steps, seconds it comes on over, how lately a block
    // must have held, and when it is let go.
    part: 0.5, ahead: 0.04, partMost: 0.3, rise: 0.3, lately: 1, until: 1.8, fade: 0.8,
    // Stiffness going out and coming back, and top speeds.
    stiff: 22, back: 7, home: 5, speed: 2.6, slow: 1.2,
  },
};

// Whether this snap's fights drive the picture.
export const driven = (s) => !!DRIVE.on && !!s && Array.isArray(s.fights);
const stateOf = (sim) => (sim && sim.state ? sim.state() : null);
// The same for a solver's `spec`.
export const drivenSpec = (spec) => !!spec && !!spec.sim && !!spec.sim.a && !!spec.sim.b && driven(stateOf(spec.sim));

// How much of each kind of beat goes along the line, across it, into
// lower pads and into opening the gap.
export const KINDS = {
  drive: { go: 1, across: 0, low: 0.6, open: -1 },
  anchor: { go: 0.9, across: 0, low: 1, open: -0.4 },
  club: { go: 0.7, across: 0.8, low: 0.3, open: -0.6 },
  swim: { go: 0.6, across: 1, low: -0.2, open: 0.2 },
  rip: { go: 0.75, across: 0.9, low: 0.9, open: -0.3 },
  pull: { go: -0.8, across: 0.3, low: -0.3, open: 1 },
  reset: { go: 0.6, across: 0.6, low: 0.5, open: 0.8 },
  lean: { go: 0.3, across: 1.1, low: 0.4, open: 0 },
};
export const kindOf = (k) => KINDS[k] || KINDS.drive;

// The fight defender `on` is in at `t` with `by` in it. `any` takes the
// fight whoever holds him.
export function fightOf(s, by, on, t = s.t || 0, any = false, after = DRIVE.after) {
  const f = fightAt(s, on, t, after);
  if (!f || f.on !== on) return null;
  return any || f.by === by || fightHelpAt(f, t) === by || (f.help === by && t >= (f.helpT0 ?? f.t0) - 0.2) ? f : null;
}

// The beat under way at `t`, or the last one begun. Times are recorded
// to the millisecond, so one may start a hair after its fight.
function beatAt(f, t) {
  const B = f.beats;
  if (!B || !B.length) return null;
  for (let i = B.length - 1; i >= 0; i--) if (B[i].t <= t + 0.002) return B[i];
  return B[0];
}

export function joltOf(s, f) {
  const J = DRIVE.jolt, j = Number.isFinite(f.jolt) ? f.jolt : J.mid;
  const mid = s && s.rpoRun && s.rpoRun.line ? J.rpo : s && s.screen && s.screen.kind ? J.screen : f.kind === "pass" ? J.held : J.mid;
  return clamp(J.at + (j - mid) * (f.kind === "pass" ? J.pass : J.per), J.lo, J.hi);
}
export const forceOf = (force) => DRIVE.force[0] + (DRIVE.force[1] - DRIVE.force[0]) * clamp(((force ?? 0.75) - 0.55) / 0.4, -0.3, 1.1);

// 0..1: how hard the block of fight `f` is being driven back into the
// ball carrier's path on a run. The fight's own record knows nothing of
// that, so it is read off the way the pair travels.
export function drivenBack(s, f, t) {
  const P = DRIVE.pile;
  if (!P.on || !P.back || !f || (f.kind !== "run" && f.kind !== "double" && f.kind !== "pull") || s.phase !== "yac" || !s.carryLanes || !s.runFit || !s.runFit.live || !s.byId) return 0;
  const c = s.byId[s.carrier], a = s.byId[f.by], b = s.byId[f.on];
  if (!c || !a || !b || c === a) return 0;
  const vy = ((a.vy || 0) + (b.vy || 0)) / 2;
  if (vy >= -P.back[0]) return 0;
  const ahead = a.y - c.y, off = Math.abs(a.x - c.x), up = a.y - s.los;
  if (ahead < 0 || ahead > 7 || off > 4 || up > 4 || t - f.t0 < 0.3) return 0;
  const dx = b.x - a.x, dy = b.y - a.y, l = Math.sqrt(dx * dx + dy * dy) || 1;
  const along = -((((a.vx || 0) + (b.vx || 0)) / 2) * dx + vy * dy) / l;
  const v = Math.min(-vy, along + 0.3);
  // Once he has hit, what moves the pair is the shove.
  const L = s.bumps;
  let left = 1;
  if (L) for (let i = L.length - 1; i >= 0; i--) if (L[i].kind === "pile" && L[i].t0 <= t) { left = sat(1 - (t - L[i].t0) / 0.2); break; }
  const edge = (x, lo, hi, w) => sat((x - lo) / w) * sat((hi - x) / w);
  return left * sat((v - P.back[0]) / (P.back[1] - P.back[0])) * edge(ahead, 0, 7, 0.4) * sat((4 - off) / 1) * sat((4 - up) / 1) * sat((t - f.t0 - 0.3) / 0.2);
}

// What the man winning ground does when he takes over another's beat.
const OWN = ["drive", "lean", "club", "reset", "rip", "anchor"];

// A reader for one drawn pair. `by` blocker, `on` defender.
//   every   seconds an exchange of the picture lasts at least; a beat
//           long enough for two is filled out with a second
//   any     follow the fight on `on` whoever holds him
//   back    give the fight to the defender while drivenBack() says so
//
// After each `step()`:
//   live    a fight is being read
//   seen    one has been read at some time
//   push, lev, side   -1..1, eased. + is the blocker's, and his left.
//   strain  0..1 how hard the two are working
//   jolt    strength of the blow at contact, about 1
//   began   an exchange began on this step
//   ex      the exchange under way:
//     by      +1 blocker, -1 defender: who makes the move
//     lead    +1 or -1: the way it carries the pair (+ toward the defender)
//     kind    the simulation's kind of move
//     dir     +1 toward the blocker's left, -1 right. `told` when the
//             beat named it.
//     k       its size, about 1
//     len     seconds it is meant to last
//     part    0 for the beat itself, 1.. for what fills it out
//     turned  taken over by the man winning ground
//     help    made by the second blocker
//     first   the blow at contact
//     win     the defender's winning move
//     own     made up after the fight ended
//     n       count of exchanges
export function createDrive(state, by, on, { every = 0.26, any = false, lead0 = 1, back = false } = {}) {
  const R = rng(hash(`drive|${by}|${on}`));
  const now = createFightNow();
  const ex = { by: 1, lead: 1, kind: "drive", dir: 1, told: false, k: 1, len: 0.4, part: 0, turned: false, help: false, first: false, win: false, own: false, n: 0, at: 0, beat: null };
  const D = { live: false, seen: false, waiting: true, f: null, t: 0, age: 0, push: 0, lev: 0, side: 0, gap: 0, strain: 0, jolt: 1, back: 0, helper: null, began: false, ex, R, step, swayOf };
  let clock = null, raw = null, beat = null, parts = 1, span = 0.4, ownAt = 0, lost = 0, eased = false;

  function swayOf() { return ex.told ? DRIVE.sway : DRIVE.straight; }

  function begin(who, kind, dir, k, len, part) {
    const K = kindOf(kind);
    ex.by = who; ex.kind = kind; ex.lead = K.go < 0 ? -who : who;
    ex.told = !!dir && part === 0;
    // Unnamed, the pair rocks back the other way.
    ex.dir = dir || -ex.dir;
    ex.k = k; ex.len = len; ex.part = part; ex.at = D.t; ex.n++;
    ex.turned = false; ex.own = false;
    D.began = true;
  }

  function open(f, b, t) {
    beat = b;
    const who = b.by === f.on ? -1 : 1, dur = b.dur > 0 ? b.dur : 0.6, age = Math.max(0, t - b.t);
    parts = Math.max(1, Math.min(3, Math.floor(dur / every + 0.25)));
    span = dur / parts;
    ex.beat = b;
    ex.first = f.beats[0] === b && age < 0.25;
    ex.help = who > 0 && b.by !== f.by;
    ex.win = who < 0 && b.force >= 0.95 && !!b.dir && !fightHelpAt(f, t);
    let dir = b.dir > 0 ? 1 : b.dir < 0 ? -1 : 0;
    if (!dir && Math.abs(now.side) > 0.45) dir = Math.sign(now.side);
    const part = Math.min(parts - 1, Math.floor(age / span));
    begin(who, KINDS[b.kind] ? b.kind : "drive", dir, forceOf(b.force), span, part);
    ex.told = !!b.dir;
    ex.at = t - (age - part * span);
  }

  // The rest of a beat: the same man works on, or the one winning ground
  // takes it.
  function fill(part, turn) {
    const b = beat, who = b.by === on ? -1 : 1, kind = KINDS[b.kind] ? b.kind : "drive";
    const len = Math.max(0.15, (b.t + (b.dur || 0.6) - D.t) / Math.max(1, parts - part));
    if (turn || ex.turned) {
      const w = turn || ex.by;
      begin(w, w > 0 && kind === "drive" ? "anchor" : "drive", 0, forceOf(b.force), Math.min(len, span), part);
      ex.turned = true;
    } else begin(who, kind, 0, forceOf(b.force) * DRIVE.fill, Math.min(len, span), part);
    ex.first = false;
  }

  // Held on after the fight is over, they trade on by themselves.
  function alone() {
    const who = -ex.by, kind = who > 0 ? OWN[Math.floor(R() * 2) * 3] : OWN[Math.floor(R() * 3) * 2];
    begin(who, kind, 0, 0.9, every * 1.3, 0);
    ex.own = true; ex.first = ex.help = ex.win = false; ex.beat = null;
    ownAt = D.t + ex.len;
  }

  function step() {
    const s = state();
    D.began = false; D.age += DT;
    const st = s && Number.isFinite(s.t) ? s.t : clock ?? 0;
    // Several steps may fall on one moment of the simulation.
    if (clock === null || st !== raw) { clock = clock === null || Math.abs(st - clock) > 0.1 ? st : Math.max(st, clock + DT * 0.5); raw = st; }
    else if (clock - st < 0.06) clock += DT;
    const t = (D.t = clock);
    const f = s ? fightOf(s, by, on, st, any) : null;
    let gp = 0, gl = 0, gs = 0, gw = 0.5;
    if (f) {
      if (f !== D.f) { D.f = f; beat = null; D.jolt = joltOf(s, f); eased = false; }
      D.live = D.seen = true; D.waiting = false; lost = 0;
      fightNow(f, t, now);
      D.gap = now.gap; D.helper = fightHelpAt(f, t);
      // Driven back toward the ball carrier, the defender has the fight.
      let push = now.push;
      if (back) {
        const g = drivenBack(s, f, st);
        D.back += clamp(g - D.back, -DT * 2.5, DT * 6);
        if (D.back > 0) push += (Math.min(push, -0.9) - push) * D.back;
      }
      const b = beatAt(f, t);
      if (b && b !== beat) {
        open(f, b, t);
        if (D.back > 0.5 && ex.lead > 0) { ex.by = ex.lead = -1; ex.kind = "drive"; ex.turned = true; ex.help = false; }
      } else if (b && ex.beat === b) {
        const age = t - b.t, part = Math.min(parts - 1, Math.floor(age / span));
        const against = -ex.lead * push;
        if (D.back > 0.5 && ex.lead > 0 && t - ex.at > 0.1) fill(Math.max(part, Math.min(parts - 1, ex.part + 1)), -1);
        else if (!ex.turned && !ex.win && (age > DRIVE.turnAfter || against > DRIVE.turnNow) && against > DRIVE.turn && (b.dur || 0.6) - age > 0.15) {
          // Taken early, it stands for the exchange that was to follow.
          fill(Math.max(part, Math.min(parts - 1, ex.part + 1)), -ex.lead);
        } else if (part > ex.part) fill(part, 0);
      }
      gp = clamp(push * DRIVE.push, -1, 1);
      gl = clamp((now.lev - DRIVE.levMid) * DRIVE.lev, -1, 1);
      if (D.back > 0) gl += (Math.min(gl, -0.6) - gl) * D.back;
      gs = clamp(now.side * DRIVE.side, -1, 1);
      gw = sat(0.35 + 0.4 * Math.abs(now.push) + 0.3 * Math.abs(now.side) + 0.3 * ((b ? b.force : 0.7) - 0.55) * 2);
      if (!eased) { D.push = gp; D.lev = gl; D.side = gs; D.strain = gw; eased = true; }
    } else if (D.seen || D.age > DRIVE.wait) {
      // A pair the simulation records no fight for trades on by itself.
      D.live = D.waiting = false; lost += DT; D.back = Math.max(0, D.back - DT * 4);
      if (!ex.n) { begin(lead0, "drive", 0, 1, every * 1.3, 0); ex.own = ex.first = true; ownAt = t + ex.len; }
      else if (lost > 0.2 && t >= ownAt && t - ex.at > every) alone();
      gp = ex.lead * 0.4;
    }
    const e = 0.2;
    D.push += (gp - D.push) * e; D.lev += (gl - D.lev) * e; D.side += (gs - D.side) * e; D.strain += (gw - D.strain) * 0.1;
    return D;
  }
  return D;
}

// The reader for a solver's pair, or null where the solver is to choose
// for itself because this snap has no fights.
export function driveOf(spec, o) {
  if (!drivenSpec(spec)) return null;
  const { a, b } = spec.sim;
  return createDrive(() => stateOf(spec.sim), a.id, b.id, o);
}

// The first of `names` that `table` has, starting `i` along and passing
// over `not` where there is another.
export function pickMove(table, names, i = 0, not = "") {
  let any = null;
  for (let j = 0; j < names.length; j++) {
    const n = names[(i + j) % names.length];
    if (!table[n]) continue;
    if (n !== not) return n;
    any = n;
  }
  return any;
}
