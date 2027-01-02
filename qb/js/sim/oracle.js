import { newKey, watchSeed, studySnap, sameSack, sackSnap, scanSnap, scanStep, scanDone, scannedSack, scanOnly } from "./oracle-replay.js";
import { successYards } from "./field.js";
import { readWorth } from "./grading.js";
import { caughtEnough, ANSWER_WORTH } from "./key-answer.js";
import { createSnap, step, command, readSnapshot, earliestRelease, routeReady, readyToSnap, autoThrowType, protectionLook, windowAround } from "./engine.js";
import { hypot } from "./math.js";
import { KEY_CLOCK, windupOf, flightAndCarry } from "./key-clock.js";
import { SOUND_SHARE, SOUND_INT, isTrap, LEAD } from "./read-ladder.js";
import { leadTrace, traceLead, leadOf, leadJudged } from "./key-lead.js";
import { touchedInLane, steadyLanes, clearAnswer, laneScan } from "./lane-read.js";

// The oracle plays a snap headlessly to find out what was really there: when
// each receiver is most open, and what happens if you throw to him then. Each
// throw is replayed with independent throw/catch dice (`throwSeed`) while
// everything before the release stays identical. That gives honest odds for
// the film room and a simulated "best read" for grading the decision.

const AT_LINE_CLOCK = 20; // the game's huddle breaks and the offense is set with this left
const SNAP_AT_CLOCK = 12; // a typical QB lets the play clock run to here
// The player may snap any time from when the call is ready until the clock
// is nearly out, and the defense keeps moving until he does: its tells, and
// its answer to a shift or motion. The answer has to be there whenever he
// snaps, so the rush is timed at the first chance, early, at the typical
// snap and late.
// Every moment the fairness sweep snaps at (scripts/qb-sim/fairness-sweep.mjs
// MODES): a blitz can land from one and not the next.
const SNAP_CHOICES = [null, 16, SNAP_AT_CLOCK, 9, 7, 6, 5, 4.5, 4];
// The count pressed before the offense is ready: queued, it snaps the ball
// the moment a shift or motion allows.
const EARLY = "early";
const SNAP_FRAMES = [1, 2];
// Between huts, as fast as a player calls them.
const HUT_STEPS = 9;

// (Exported for the tests: the key's snap against the player's.)
export function freshSnap(setup, extra = {}, snapAt = SNAP_AT_CLOCK, keep = false, lag = 0, tick = 0) {
  // The offense sets at the line when the game's does, so shifts, motion and
  // the defense's answer to them run on the player's clock.
  // `lag` frames: his count lands that many frames after the key's. `tick`
  // frames: the play clock reads that many frames off the key's when he sets.
  const s = createSnap(watchSeed({ ...setup, ...extra, playClock: AT_LINE_CLOCK + tick / 60 }));
  command(s, { type: "set" });
  makeLineCalls(s, setup.lineCalls);
  const calls = callsAt(s, setup);
  for (let i = 0; i < lag && s.phase === "presnap"; i++) calls.step();
  if (snapAt === EARLY) {
    // He pressed the count as soon as he set (or made his last call): the
    // huts wait for the shift or motion and the ball comes the moment it's
    // ready (engine.js "hut").
    calls.made();
    for (let h = 0; h < s.snapCount; h++) command(s, { type: "hut" });
    for (let i = 0; i < 900 && s.phase === "presnap"; i++) step(s);
    if (keep && s.drop && s.drop.rpo && !s.drop.run) command(s, { type: "pull" });
    return s;
  }
  if (snapAt !== null) while (s.phase === "presnap" && s.playClock > snapAt) calls.step();
  calls.made();
  // Called shifts and motions finish (or a jet crosses) before the snap.
  for (let i = 0; i < 600 && s.phase === "presnap" && !readyToSnap(s); i++) step(s);
  // The ball comes on the count, as it does for the player: each hut before
  // it takes its time off the clock, and the defense's tells go on moving.
  for (let h = 0; h < s.snapCount && s.phase === "presnap"; h++) {
    command(s, { type: "hut" });
    for (let i = 0; i < HUT_STEPS && s.phase === "presnap"; i++) step(s);
  }
  if (s.phase === "presnap") command(s, { type: "snap" });
  // `keep`: an RPO's scans keep the ball, so they see the play and not the
  // handoff. Its throws are played as the player plays them: one that isn't
  // out before the mesh is a handoff. A give is judged by the RPO's own rule
  // (grading.js).
  if (keep && s.drop && s.drop.rpo && !s.drop.run) command(s, { type: "pull" });
  return s;
}

// A key under protection calls makes them as the player does: at the line.
function makeLineCalls(s, c) {
  if (!c) return;
  if (s.mikeId !== c.mikeId) command(s, { type: "mike", id: c.mikeId });
  if (s.slide !== c.slide) command(s, { type: "slide", value: c.slide });
  if (c.protection === "max") command(s, { type: "maxProtect", on: true });
}

// QB1's calls at the line (setup.callsMade, engine.js PLAY_CALLS): a key made
// under them makes them as he did, in his order, each at the moment he made
// it (`at`, the time since he set). The snap at the line steps the same as
// his, so a call meets the same dice there: a late call busts the same man,
// a hard count gets the same flinch. `step()` steps the snap and makes the
// calls that are due; `made()` steps on to his last call (the ball can't be
// snapped before it).
function callsAt(s, setup) {
  const calls = setup.callsMade || [];
  let next = 0;
  const due = () => {
    while (s.phase === "presnap" && next < calls.length && calls[next].at <= s.t + 1e-9) {
      const { at, ...cmd } = calls[next++];
      command(s, cmd);
    }
  };
  due();
  return {
    step: () => (step(s), due()),
    made: () => {
      while (s.phase === "presnap" && next < calls.length) (step(s), due());
    },
  };
}

// Whether calls at the line change the snap: the snap with them and without,
// made at the line, the same play (its concept, drop, reads in order and
// every man's route), the same play clock (the defense's tells run on it, so
// a call that takes clock moves them against the rest of the snap) and the
// defense shown the same, or not. A hot route to the route a man already
// runs, or a call made and taken back, changes nothing. (Calls draw from dice
// of their own, engine.js lineRng: what one does doesn't hang on when.)
// `setup.lineCalls`: the protection calls the key in force carries, made
// first on both, so max protect over a key that asked for it changes nothing.
export function callsChangePlay(setup, calls) {
  const at = (callsMade) => {
    const s = createSnap({ ...setup, playClock: AT_LINE_CLOCK });
    command(s, { type: "set" });
    makeLineCalls(s, setup.lineCalls);
    for (const { at, ...cmd } of callsMade) command(s, cmd);
    return JSON.stringify([s.concept, s.dropKey, s.reads.map((r) => r.id), s.offense.map((p) => [p.id, p.routeKey]), s.playClock, s.revealed || 0, s.revealUntil !== undefined]);
  };
  return at(calls) !== at([]);
}

// The protection the line would set changes as the defense moves before the
// snap. One snap moment inside each stretch of the play clock with its own
// protection, aimed so the ball (which comes on the count) is snapped mid-stretch.
function protectionMoments(setup) {
  const s = createSnap({ ...setup, playClock: AT_LINE_CLOCK });
  command(s, { type: "set" });
  const calls = callsAt(s, setup);
  const stretches = [];
  let cur = null;
  for (let i = 0; s.phase === "presnap" && s.playClock > 1; i++) {
    calls.step();
    if (i % 3 || !readyToSnap(s)) continue;
    const look = protectionLook(s);
    if (cur && cur.look === look) cur.lo = s.playClock;
    else stretches.push((cur = { look, hi: s.playClock, lo: s.playClock }));
  }
  const countLag = (s.snapCount - 1) * (0.5 + HUT_STEPS / 60);
  return stretches.map((st) => Math.min(AT_LINE_CLOCK, (st.hi + st.lo) / 2 + countLag));
}

// A defender who moves before the snap (the tell's drift out of a disguise
// or a walk-up, 20 to 4 seconds left, or a realignment to a shift) can win a
// race from one spot and not the next: the rush is timed in every TELL_STEP
// of the clock on a snap where anyone does.
// (engine.js: the defense at the line steps only at ticks of half a second,
// so one snap inside each tick plays them all.)
const TELL_STEP = 0.5;
const TELL_MOVES = 0.02;
// Whether anyone on defense takes a step after the first tick at the line (the
// tell's drift, or a realignment to a shift or motion), the offense left to
// run its called movement.
function defenseSteps(setup) {
  const s = createSnap({ ...setup, playClock: AT_LINE_CLOCK });
  command(s, { type: "set" });
  const calls = callsAt(s, setup);
  let was = null;
  let firstTick = null;
  for (let i = 0; s.phase === "presnap" && s.playClock > 3.5; i++) {
    calls.step();
    if (!s.atLine || s.tellTick === undefined) continue;
    if (firstTick === null) firstTick = s.tellTick;
    const at = s.defense.map((d) => [d.x, d.y]);
    if (was && s.tellTick !== firstTick && at.some(([x, y], k) => hypot(x - was[k][0], y - was[k][1]) > TELL_MOVES)) return true;
    was = at;
  }
  return false;
}
function tellMoments(setup) {
  if (!defenseSteps(setup)) return [];
  const out = [];
  for (let c = AT_LINE_CLOCK - TELL_STEP / 2; c >= 4 - TELL_STEP; c -= TELL_STEP) out.push(c);
  return out;
}

// When the rush gets home if nobody throws, snapping at `snapAt`.
function sackTime(setup, snapAt, horizon, lag = 0, tick = 0, seen = null) {
  const s = sackSnap(horizon, () => freshSnap(setup, {}, snapAt, true, lag, tick));
  if (seen) seen.inMotion = jetSnapped(s);
  if (s.reads[0] && !setup.auto) command(s, { type: "look", id: s.reads[0].id });
  return sameSack(s, horizon, () => {
    while (s.phase !== "dead" && !s.tackle && s.t < horizon) step(s);
    if (s.tackle) return s.tackle.t0;
    return s.phase === "dead" ? s.t : Infinity;
  });
}

// A read's value is what the throw does for the series. A successful play
// (40% of the distance on first down, 60% on second, all of it on third and
// fourth) is worth 0.7 of a conversion and the conversion the rest, so on
// third and fourth down, where they're the same, the value is the
// conversion rate as before; on early downs a throw that stays on schedule
// counts even short of the sticks. Big plays, yards and picks count as before.
export const KEY_FIT = {
  success: 0.7,
  big: 0.3, // a gain of 20 yards or more
  perYard: 0.02,
  pick: 2.5, // taken off for an interception
  onBeat: 0.08, // openness a release on a beat is credited with
  // A clear key: worth more than clearWorth, clearGap ahead of the second
  // read, and that read worth no more than clearShare of it.
  clearWorth: 0.25,
  clearGap: 0.1,
  clearShare: 0.8,
};
// Whether read `a` is clearly the better throw than `b`.
const clearOf = (a, b) => a.value - b.value >= KEY_FIT.clearGap && b.value <= KEY_FIT.clearShare * a.value;

// Twins: two men running the same route, neither throw clearly better than
// the other, and both clearly better than every other read. The read is
// that route, so either man is the answer and the key is clear. Only on
// dropbacks and play action, only two men, and only where the two throws
// are alike: caught within `air` yards of each other and worth the same on
// the card. The twin passes the answer's tests, gets out every time and was
// picked in none of its studied throws. A key whose first read is beaten
// stays beaten.
export const TWIN = { air: 4 };
export function twinOf(reads, field) {
  const [a, ...rest] = reads;
  if (!a || !(a.value > KEY_FIT.clearWorth) || !caughtEnough(a) || !a.route || a.route === "screen") return null;
  const near = rest.filter((rd) => !clearOf(a, rd));
  if (near.length !== 1) return null;
  const b = near[0];
  if (b.route !== a.route || b.value > a.value || b.value < ANSWER_WORTH || !caughtEnough(b)) return null;
  if (b.int !== 0 || (b.chosenOn && b.chosenOn.int !== 0) || b.out < 1) return null;
  if (Math.abs(a.air - b.air) > TWIN.air) return null;
  if (readWorth(field, a).value !== readWorth(field, b).value) return null;
  return rest.every((rd) => rd === b || clearOf(b, rd)) ? b : null;
}
// The answer's second study throws with these dice (study's seeds are 1..variants).
const RESTUDY_SEED = 100;
export { caughtEnough };
// Throw to `id` at `t`, `variants` times with fresh throw dice: what it does
// (`out`: the share of throws that got out of his hand).
// `left`: filled with when the ball left and how far it went.
function study(setup, id, t, variants, snapAt = SNAP_AT_CLOCK, seedBase = 0, left = null) {
  let comp = 0;
  let conv = 0;
  let succ = 0;
  let big = 0;
  let ints = 0;
  let yards = 0;
  let type = "bullet";
  let outs = 0;
  let span = 0;
  let guess = null;
  let touched = 0;
  let early = false; // the first throw was touched on the way: a later one says where it comes down
  const out = {};
  // Throws share the snap up to the first step the loop below acts on: keep `acts` in step with it.
  const acts = (q) => (setup.auto ? q.phase === "live" && q.t >= t : q.t >= t - KEY_CLOCK.look);
  // What the study does before a step until it has pressed throw: the
  // throw's type once it has. (Shared on through the windup too.)
  const act = (q) => {
    if (!setup.auto && q.t >= t - KEY_CLOCK.look && q.t < t) command(q, { type: "look", id });
    if (q.phase !== "live" || q.t < t) return undefined;
    const kind = autoThrowType(q, q.byId[id]);
    command(q, { type: "throw", id, throwType: kind });
    return kind;
  };
  for (let v = 0; v < variants; v++) {
    const [s, i0, pressed] = studySnap(setup, seedBase + v + 1, snapAt, variants, freshSnap, KEY_CLOCK.steps, acts, act);
    let thrown = false;
    if (pressed !== undefined) {
      thrown = true;
      type = pressed;
    }
    for (let i = i0; i < KEY_CLOCK.steps && s.phase !== "dead"; i++) {
      if (!thrown) {
        const kind = act(s);
        if (kind !== undefined) {
          type = kind;
          thrown = true;
        }
      }
      const inAir = s.phase === "air";
      step(s);
      // Where the ball was put and how tight it was there when it came
      // down: the same on every variant (the dice only move the ball).
      const cut = inAir && s.phase !== "air" && touchedInLane(s);
      if (cut) touched++;
      if (early && inAir && s.phase !== "air" && !cut) {
        out.window = s.catchWindow ?? windowAround(s, s.ball.aim);
        early = false;
      }
      if (v === 0 && inAir && s.phase !== "air" && s.ball && s.ball.aim) {
        out.air = s.ball.aim.y - s.los;
        out.window = s.catchWindow ?? windowAround(s, s.ball.aim);
        out.route = s.byId[id].route ? s.byId[id].route.key : null;
        if (s.physics === 2 && s.throwInfo) guess = s.throwInfo.t - t + flightAndCarry(s.throwInfo.type, s.throwInfo.dist);
        if (left && s.throwInfo) Object.assign(left, { release: s.throwInfo.t, dist: s.throwInfo.dist, flight: cut ? s.ball.T : s.t - s.throwInfo.t });
        early = cut;
      }
    }
    if (s.throwInfo) outs++;
    const res = s.result || { kind: "none" };
    if (res.kind === "complete") {
      comp++;
      span += res.t - t;
      yards += res.yards;
      if (res.yards >= setup.togo || res.td) conv++;
      if (res.yards >= successYards(setup) || res.td) succ++;
      if (res.yards >= 20) big++;
    } else if (res.kind === "int") ints++;
    else if (res.kind === "penalty") yards += res.yards;
  }
  const n = variants;
  // Seconds from the press to the whistle when it's caught, for the clock.
  if (guess !== null) out.span = Math.round((comp ? span / comp : guess) * 100) / 100;
  if (touched) out.touched = touched / n;
  out.out = outs / n;
  out.type = type;
  out.comp = comp / n;
  out.conv = conv / n;
  out.succ = succ / n;
  out.big = big / n;
  out.int = ints / n;
  out.ypa = yards / n;
  out.value = KEY_FIT.success * out.succ + (1 - KEY_FIT.success) * out.conv + KEY_FIT.big * out.big + KEY_FIT.perYard * out.ypa - KEY_FIT.pick * out.int;
  return out;
}

export function analyzeSnap(setup, opts = {}) {
  newKey();
  const variants = opts.variants ?? 5;
  // `opts.snapAt`: the moment the key's snap is taken (the in-motion key's is
  // the first the game allows).
  const snapAt = opts.snapAt === undefined ? SNAP_AT_CLOCK : opts.snapAt;
  // 1. Scan: no throw, eyes on read 1, record openness over time.
  const scan = scanSnap(() => freshSnap(setup, {}, snapAt, true), opts.sackT === undefined, variants > 1 ? setup : null, snapAt, freshSnap);
  if (scan.phase === "dead") return null;
  if (scan.reads[0] && !setup.auto) command(scan, { type: "look", id: scan.reads[0].id });
  const curves = new Map();
  // On the measured clock the press comes a windup before the release. The
  // key's times and the beats are presses: each press is judged by the field
  // as it stands when that ball leaves, and keeps its room from the rush
  // counted from that release.
  const wind = windupOf(scan);
  const HITCH = KEY_CLOCK.hitch;
  const margin = KEY_CLOCK.sackMargin + wind;
  const horizon = scan.lastBeat + KEY_CLOCK.horizon + wind;
  let sackT = Infinity;
  let tick = 0;
  const wanted = scanOnly(scan, routeReady);
  // Lanes are read only as far as a moment can be chosen (`last`, below).
  const unbounded = scan.drop.shovel || scan.drop.ride || scan.screen || scan.reads.some((rd) => scan.byId[rd.id] && scan.byId[rd.id].route && scan.byId[rd.id].route.key === "screen");
  const kept = new Set(scan.reads.map((rd) => rd.id));
  const glance = laneScan(unbounded ? Infinity : Math.max(scan.lastBeat, scan.beats[0] + (scan.drop.beat || HITCH)) + scan.knobs.rhythmWidth + wind + 0.15, (r) => kept.has(r.id) && routeReady(r));
  const trace = leadTrace(scan);
  const traceFrom = Math.max(earliestRelease(scan), scan.beats[0] - KEY_CLOCK.before + wind) - LEAD - 0.1;
  while (scan.phase !== "dead" && scan.t < horizon) {
    scanStep(scan);
    if (scan.phase === "dead" || scan.tackle) {
      sackT = scan.tackle ? scan.tackle.t0 : scan.t;
      break;
    }
    if (trace && scan.t >= traceFrom) traceLead(trace, scan);
    if (tick++ % 3 === 0 && scan.t > Math.max(earliestRelease(scan), scan.beats[0] - KEY_CLOCK.before + wind)) {
      for (const s of readSnapshot(scan, wanted, glance)) {
        // Not before the route can be thrown (a screen once the back has slipped out, not while he's selling the block).
        if (!routeReady(scan.byId[s.id])) continue;
        if (!curves.has(s.id)) curves.set(s.id, []);
        const c = { t: scan.t - wind, open: s.open, depth: s.depth };
        if (s.look !== undefined) Object.assign(c, { look: s.look, risk: s.risk, held: !!s.held });
        curves.get(s.id).push(c);
      }
    }
  }
  scanDone(scan);
  // (The first of these snaps also answers snapsInMotion.)
  const seen = { inMotion: null };
  if (opts.sackT !== undefined) sackT = Math.min(sackT, opts.sackT);
  else {
    scannedSack(scan, horizon, sackT);
    for (const at of [...SNAP_CHOICES, EARLY, ...protectionMoments(setup), ...tellMoments(setup)]) if (at !== SNAP_AT_CLOCK) sackT = Math.min(sackT, sackTime(setup, at, horizon, 0, 0, at === null ? seen : null));
    // A press lands on any frame: the first chance and the early count a frame
    // or two either side too (a blitz can get home on one and not the next).
    for (const f of SNAP_FRAMES) for (const at of [null, EARLY]) sackT = Math.min(sackT, sackTime(setup, at, horizon, f, 0), sackTime(setup, at, horizon, 0, f), sackTime(setup, at, horizon, 0, -f));
  }
  const reads = [];
  // (How open he looks is what makes a trap: a man sitting in the lane is
  // the trap itself, so that keeps the picture without the lane.)
  const lookOf = (c) => (c.look !== undefined ? c.look : c.open);
  for (const rd of scan.reads) {
    const curve = steadyLanes(curves.get(rd.id) || []);
    let best = null;
    // On an RPO he throws before the mesh or the ball rides to the back. On
    // the shovel option he presses during the ride and the flip comes at
    // `shovel`: the throw is studied there.
    const flip = scan.drop.shovel || scan.drop.ride;
    const before = scan.drop.rpo && !scan.drop.run && !flip ? scan.drop.mesh : Infinity;
    // Never past the last hitch's window: a read is thrown on its beat or one
    // hitch later. (A screen, which can't be thrown until it's set up, has
    // its own first moment's window; the shovel's moment is the flip.)
    const rr = scan.byId[rd.id];
    const screen = rr && rr.route && rr.route.key === "screen";
    // On a drop with no hitches the last beat is the set: one hitch past it
    // is still a beat.
    const lastBeat = Math.max(scan.lastBeat, scan.beats[0] + (scan.drop.beat || HITCH));
    let last = flip ? Infinity : Math.max(lastBeat, screen && curve.length ? curve[0].t : 0) + scan.knobs.rhythmWidth; // (the book's window)
    // (Under setup.screenRules, early enough that he holds behind the line through all of it.)
    const rules = scan.screen && ((scan.screen.men && scan.screen.men[rd.id]) || scan.screen.rules || scan.screen.cap);
    if (!flip && rules && rules.id === rd.id && curve.length) last = Math.min(last, Math.max(rules.lastKey, curve[0].t));
    for (const c of curve) {
      if (c.t > sackT - margin || c.t >= before || c.t > last) break;
      if (flip && (c.t + wind < flip - 0.02 || c.t + wind > flip + 0.3)) continue;
      // Favor on-rhythm releases: open late is worth less than open on time.
      // The answer has to be throwable on rhythm: past the last hitch's
      // window it costs a lot, and landing on a beat earns a little.
      const w = scan.knobs.rhythmWidth;
      const onBeat = scan.beats.some((b) => Math.abs(c.t - b) <= w);
      const score = c.open + (onBeat ? KEY_FIT.onBeat : 0);
      if (!best || score > best.score + 0.02) best = { ...c, score };
    }
    if (!best) continue;
    // The shovel's moment is the press during the ride; the engine flips it later.
    const read = { id: rd.id, n: rd.n, idealT: flip ? scan.drop.mesh - 0.15 : best.t, openAtIdeal: lookOf(best) };
    // A read is thrown on its rhythm beat or one hitch later: the later beat
    // is studied too (step 2), with no timing cost, if he can still get the
    // ball out there.
    const hitch = best.t + (scan.drop.beat || HITCH);
    // (Inside the scan, which is where the rush is timed.)
    if (!flip && hitch < Math.min(sackT - margin, before, horizon - margin) && hitch <= last) {
      const at = curve.reduce((m, c) => (Math.abs(c.t - hitch) < Math.abs(m.t - hitch) ? c : m), curve[0]);
      read.hitch = { t: hitch, open: lookOf(at) };
    }
    reads.push(read);
  }
  // 2. Throw to each read at his ideal time, several times.
  // Each read keeps the better of its two beats; the other stays as
  // `other` (its time and what a throw there does), for the grade.
  const lefts = new Map();
  for (const rd of reads) {
    const left = trace ? {} : null;
    const beat = study(setup, rd.id, rd.idealT, variants, snapAt, 0, left);
    if (left && left.release !== undefined) lefts.set(rd.id, left);
    const hitch = rd.hitch ? study(setup, rd.id, rd.hitch.t, variants, snapAt) : null;
    const later = hitch && (hitch.value > beat.value ? clearAnswer(hitch, [beat]) === hitch : clearAnswer(beat, [hitch]) === hitch);
    const take = later ? hitch : beat;
    const leave = later ? beat : hitch;
    if (leave) rd.other = { t: later ? rd.idealT : rd.hitch.t, open: later ? rd.openAtIdeal : rd.hitch.open, ...leave, beat: later ? "rhythm" : "hitch" };
    if (later) Object.assign(rd, { idealT: rd.hitch.t, openAtIdeal: rd.hitch.open, onHitch: true });
    delete rd.hitch;
    Object.assign(rd, take);
  }
  reads.sort((a, b) => b.value - a.value);
  // setup.noPickOnRightRead: the answer is never a read that was picked in
  // any of its sampled throws (the game won't let the right read be picked,
  // so it mustn't be one that would be). The answer leads the list.
  const best = setup.noPickOnRightRead ? reads.find((rd) => rd.int === 0) : reads[0];
  if (best) reads.unshift(...reads.splice(reads.indexOf(best), 1));
  // The answer is the best of several reads on a few throws each (and on a
  // Daily one none of whose throws was picked), so its own throws flatter it,
  // most of all deep. It is studied again on fresh throws, and those are its
  // numbers: the odds, its value, and the bar a sound read is held to. What
  // chose it stays as `chosenOn`.
  const restudy = (rd, saveRightRead) => {
    const again = study(setup, rd.id, rd.idealT, variants, snapAt, RESTUDY_SEED);
    // (On a Daily the right read on time is never picked: those are breakups.)
    if (saveRightRead && setup.noPickOnRightRead && again.int) Object.assign(again, { value: again.value + KEY_FIT.pick * again.int, saved: again.int, int: 0 });
    rd.chosenOn = { comp: rd.comp, ypa: rd.ypa, int: rd.int, value: rd.value };
    for (const k of ["comp", "conv", "succ", "big", "int", "ypa", "value"]) rd[k] = again[k];
    if (again.span !== undefined && again.comp > 0) rd.span = again.span;
    if (again.touched !== undefined) rd.touched = again.touched;
    else delete rd.touched;
  };
  let beaten = false;
  if (best) {
    restudy(best, true);
    // A read whose first throws reach the answer's fresh value is studied
    // on the same fresh throws, so the card compares like with like. One
    // still ahead beats the answer on its own key (`beaten`): not a Daily snap.
    for (const rd of reads) if (rd !== best && rd.value >= best.value) restudy(rd, false);
    beaten = reads.some((rd) => rd !== best && rd.value > best.value);
  }
  const second = reads[1];
  const field = { los: setup.los, togo: setup.togo };
  for (const rd of reads) {
    if (rd === best) rd.grade = "B";
    else if (isTrap(rd)) rd.grade = "T"; // looks open, gets picked: the trap
    else if (best && rd.value >= SOUND_SHARE * best.value && rd.int < SOUND_INT && caughtEnough(rd)) rd.grade = "A";
    else rd.grade = "C";
  }
  // A key made under his calls at the line (setup.callsMade) can't be drawn
  // again when another read beats its first, as the Daily is: of the reads
  // that beat it, those that pass the answer's own tests and were picked in
  // none of their studied throws (their first eight, `chosenOn`, and their
  // fresh eight), the best becomes a second answer (`answers`: the first's id
  // and its, in that order; key-answer.js keyAnswers), tagged "B" with the
  // first, and given a later moment on its own worth. It isn't studied
  // again with the no-pick rule on, as the first is: the rule only turns a
  // pick into a hand on the ball, and it has none, so its fresh numbers are
  // what that study would give.
  let answers = null;
  if (best && beaten && Array.isArray(setup.callsMade)) {
    const also = reads.filter((rd) => rd !== best && rd.value > best.value && rd.chosenOn && rd.chosenOn.int === 0 && rd.int === 0 && rd.value >= ANSWER_WORTH && caughtEnough(rd)).sort((a, b) => b.value - a.value)[0];
    if (also) {
      also.grade = "B";
      answers = [best.id, also.id];
    }
  }
  const twin = best && !beaten && leadJudged(scan) ? twinOf(reads, field) : null;
  if (twin) {
    twin.grade = "B";
    reads.splice(1, 0, ...reads.splice(reads.indexOf(twin), 1));
  }
  // Where a press in the lead stops being rushed, and whether there is a
  // break to anticipate (key-lead.js). (After an earlier beat the key
  // studied, that beat speaks for the lead.)
  for (const rd of reads) {
    const left = lefts.get(rd.id);
    if (!left || rd.onHitch || (rd.grade !== "B" && rd.grade !== "A" && rd !== reads[0])) continue;
    const l = leadOf(trace, scan, rd.id, rd.idealT, left.release, left.dist, left.flight);
    if (l && l.rushed) rd.rushed = l.rushed;
    if (l && l.noBreak) rd.noBreak = true;
  }
  // A later moment for the grade (`rd.later`, never an answer and never a
  // beat): for the answer and each sound read with no later beat studied, a
  // hitch after the read's moment, past the drop's last hitch if that is
  // where it falls. Is a throw a hair late still there, or has the defense
  // taken it back (grading.js laterMoment)? knobs.laterStudy says which reads:
  // "plus" (the default: worth a plus, a sound read's worth capped at the
  // answer's, as the grade counts it), "all" or "none". When no throw gets
  // out there on the key's own snap (sacked first), or the ball was handed
  // off, nothing is known: no `later`, and `laterBlocked` says why. (The
  // fairness rule guards the on-time throw, not a late one, so a sack close
  // behind the moment doesn't block it: the study prices the throw.)
  const which = scan.knobs.laterStudy ?? "plus";
  const hitch = scan.drop.beat || HITCH;
  const answerWorth = best ? readWorth(field, best).value : 0;
  for (const rd of which === "none" ? [] : reads) {
    if ((rd.grade !== "B" && rd.grade !== "A") || (rd.other && rd.other.t > rd.idealT) || scan.drop.shovel) continue;
    // (An answer is priced on its own worth, the second as the first; a sound read on the lesser of its own and the first answer's.)
    const own = readWorth(field, rd).value;
    if (which === "plus" && (rd === best || (answers && answers.includes(rd.id)) ? own : Math.min(own, answerWorth)) <= 0) continue;
    const t = rd.idealT + hitch;
    if (scan.drop.rpo && !scan.drop.run && t >= scan.drop.mesh) {
      rd.laterBlocked = { t, why: "handoff" };
      continue;
    }
    // The study says whether the ball gets out there, and what a throw under
    // that rusher is worth when it does.
    const later = study(setup, rd.id, t, variants, snapAt);
    if (later.out > 0) rd.later = { t, ...later };
    else rd.laterBlocked = { t, why: "sacked" };
  }
  const clear = !!twin || (!!best && best.value > KEY_FIT.clearWorth && (!second || clearOf(best, second)));
  // setup.protectionCalls: when the center's calls leave no answer the
  // quarterback can get out, the snap is keyed under the calls that pick up
  // the most (rush.js reviewProtection), and the key carries them: the
  // pre-snap fix is part of the answer ("point No. 50, Ram, then Z").
  // If those calls can't do it either, max protection with them (a back and
  // a tight end stay in), when the play has anyone to keep in.
  const rv = scan.protectionReview;
  if (!best && setup.protectionCalls && !opts.underCalls && rv && rv.best) {
    const mike = scan.byId[rv.best.mikeId];
    const calls = { mikeId: rv.best.mikeId, mikeNum: mike ? mike.num : null, mikeLabel: mike ? mike.label : null, slide: rv.best.slide };
    const tries = [];
    if (rv.best.mikeId !== rv.mikeId || rv.best.slide !== rv.slide) tries.push({ ...calls, protection: null });
    // (Not where his own calls set max protect: what he left it at stands.)
    if (!setup.protection && !(setup.callsMade || []).some((c) => c.type === "maxProtect")) tries.push({ ...calls, protection: "max" });
    for (const t of tries) {
      const fixed = analyzeSnap({ ...setup, lineCalls: t }, { ...opts, underCalls: true });
      if (fixed && fixed.bestId) return { ...fixed, calls: t };
    }
  }
  const key = { reads, bestId: best ? best.id : null, clear, beaten, sackT, lastBeat: scan.lastBeat };
  if (answers) key.answers = answers;
  if (twin) key.twin = twin.id;
  // Snapped the moment the game first allows, a man still in jet motion runs
  // the flat (engine.js snap): that snap has its own key, which the engine
  // takes when the ball is snapped that way (engine.js keyAtSnap).
  if (!opts.inMotion && (seen.inMotion ?? snapsInMotion(setup))) key.inMotion = analyzeSnap(setup, { ...opts, snapAt: null, inMotion: true, sackT });
  return key;
}

function snapsInMotion(setup) {
  return jetSnapped(freshSnap(setup, {}, null, true));
}
const jetSnapped = (s) => s.offense.some((p) => p.jetSnap);
