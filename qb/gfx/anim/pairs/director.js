// Runs every contact in a live play.
//
//   const dir = createDirector(approach, { clips });
//   const poses = dir.update(dt, state, (id, { prior, ago }) => poseNow(id)); // Map id -> Pose
//   dir.slots      Map id -> { id, pose, w, mix, kind, role, partner, clip, edit, keepBall, body }
//   dir.bodies     Map id -> where each body is drawn (bodyOf in replay.js)
//   dir.slotsAt(t, poseOf)  the same slots at any recorded moment
//
// `poseOf(id, o)` is the pose a man would have without contact. With
// `prior` it is what he showed a frame ago, and with `ago` what he showed
// one 1/60 s step before the pose asked for; either may be null. Set
// `o.final` when a prior pose already carries the edits made here.
//
// Everything advances in 1/60 s ticks and a call with dt 0 holds still.
// Ticks follow the sum of `dt`. With `clock` they follow the play's own
// time, `s.t + (o.deadFor || 0)` or `o.t`, where `o` is update()'s fourth
// argument.
import { createContact, DT } from "./index.js";
import { asPlayed } from "../../../js/gameday/screen-picture.js";
import { fightSways } from "../solid-read.js";
import { Pose, blankPose, blendPose, followWay, fwdOf } from "./rig.js";
import { hash, spring, ramp, sat, smooth, smoother, clampLen, wrap, clamp } from "./math.js";
import { createInertia } from "./inertia.js";
import { floorFeet } from "./fight/rep/floor.js";
import { buildOf, findBlocks, blockOutcome, findTackle, snapSeed, carrierOf, chasing, shedIn, outsideOf, isSpare, boundsOf, running, byWay, findRunBlocks, runPlay, oddsOf } from "./sim-adapter.js";
import { threat, createAnticipation, anticipate, applyEdit } from "./overlay.js";
import { spanOf, spotSpan, shove } from "./space.js";
import { ROOM, trimsRoom, trimStep } from "../solid-room.js";
import { createRecording, bodyOf } from "./replay.js";
import { createWatch } from "./fight/watch.js";
import { fitted } from "./fight/rep/mate.js";
import { withTakedown, UNDER } from "./takedown/index.js";
import { createCover, letGo } from "./cover/hold.js";
import { createRoom } from "./drive/room.js";
import { FILL, stepsOf, fillable, createFill } from "./cover/skip.js";
import { hypot2, hypot4 } from "../../../js/gameday/hypot.js";

// Poses are moved between two uniformly scaled copies of the same world, so
// that enlarged figures still meet without overlapping.
export function rescale(P, k, out) {
  const m = (v) => [v[0] * k, v[1] * k, v[2] * k];
  if (out === undefined) out = P.twin();
  else if (out !== P) out.copy(P);
  out.k *= k; out.root = m(out.root);
  for (let i = 0; i < out.p.length; i++) out.p[i] = m(out.p[i]);
  return out;
}

const NONE = {};
const gapOf = (p, q) => hypot2(p.x - q.x, p.y - q.y);
function nearest(p, [a, b]) {
  const dx = b[0] - a[0], dy = b[1] - a[1], l = dx * dx + dy * dy;
  const u = l > 1e-9 ? sat(((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l) : 0;
  return [a[0] + dx * u, a[1] + dy * u];
}
// The stretch of ground a body covers, head to ankles.
const span = (P) => [P.at(6, [0, 0.08, 0.04]), [(P.p[14][0] + P.p[24][0]) / 2, (P.p[14][1] + P.p[24][1]) / 2]];
const scaleEdit = (e, k) => (k === 1 ? e : { ...e, tx: e.tx * k, ty: e.ty * k, tz: e.tz * k, dx: e.dx * k, dy: e.dy * k });
const facing = (p, q) => Math.abs(wrap(Math.atan2(q.y - p.y, q.x - p.x) - p.yaw)) < 1.3;
const blank = () => ({ x: 0, v: 0 });
// Radians off his facing at which a spot has gone by him, and radians a second he turns after one.
const PASSED = 2, TURN = 3.5;
const SLIP = 45; // ticks over which an off-grid takeover rejoins the grid
// The first tick at or after the whistle of a finished play.
const whistleTick = (s) => Math.max(0, Math.ceil(s.t / DT - 1e-3));
// The most seconds of play one live frame covers (main.js clamps it).
const FRAME = 0.1;
// Seconds a director may be behind the whistle and still carry on from
// what it last saw. Further back, the play was skipped.
const BEHIND = 0.25;
const BLOCK_FADE = 0.2; // seconds a replayed block eases in over

// Lays one recorded entry over the pose a man would have.
export function compose(e, base, out, way = e.way) {
  if (out === undefined) {
    if (!e.edit && (e.w >= 0.999 || !base)) { const Q = e.pose.twin(); return e.aside ? Q.shift(e.aside) : Q; }
    out = blankPose((e.pose || base).build);
  }
  const P = e.edit ? applyEdit(out, base, e.edit) : e.w >= 0.999 || !base ? out.copy(e.pose) : floorFeet(blendPose(out, base, e.pose, e.w, null, way), base, e.pose, e.w, e.role);
  return e.aside ? P.shift(e.aside) : P;
}

function slotOf(id, e, P) {
  return {
    id, pose: e.pose && e.w < 0.999 ? e.pose : P, shown: P, w: e.pose ? e.w : 1,
    mix: e.edit ? e.edit.w : e.mix ?? e.w,
    kind: e.kind, role: e.role, partner: e.partner, clip: e.clip || null, edit: e.edit || null,
    keepBall: e.role === "carrier",
    body: P ? bodyOf(P, null, e) : null,
  };
}

// What `recording` holds at `t`, as slots over the poses `poseOf` gives.
// With `fade` seconds each man taken over eases in from the pose he has
// in this playback, which need not be the one he had live. `kept`, a Map
// carried through one unbroken run of playback, holds each blend to the
// way round it began.
export function replayAt(recording, t, poseOf, fade = 0, kept = null) {
  const slots = new Map(), wayOf = (key, w) => {
    if (!kept || !w) return w;
    let way = kept.get(key);
    if (!way || way.of !== w) kept.set(key, (way = followWay(w)));
    return way;
  };
  for (const [id, e] of recording.at(t, true, fade * 60)) {
    const share = e.w, quick = e.fade && fade ? Math.min(fade, e.fade) : fade, into = quick && e.pose && e.age < quick ? smoother(e.age / quick) : 1;
    e.w *= into;
    let B0 = poseOf && (e.edit || e.w < 0.999) ? poseOf(id, NONE) : null;
    if (e.edit && !B0) continue;
    // Start from what was on him before: a reach, or a block half let go.
    if (B0 && e.over) {
      // It has to be gone by the end of the fade even where the new pose is itself fading out.
      const u = e.over, left = 1 - smoother((e.age / quick - 0.3) / 0.65);
      if (u.edit) { for (const k of ["w", "reach", "dx", "dy"]) u.edit[k] *= left; B0 = applyEdit(blankPose(B0.build), B0, u.edit); }
      else {
        // It keeps turning the way it was turning while it was on top.
        const key = `${id}|under`, held = kept && kept.get(id);
        if (held && u.way && held.track === u.from) kept.set(key, held);
        B0 = compose({ role: e.role, pose: u.pose, w: left * u.w * smoother(u.age / quick) }, B0, undefined, wayOf(key, u.way));
      }
    }
    const way = B0 ? wayOf(id, e.way) : e.way;
    if (kept && B0 && way) way.track = e.from;
    let P = compose(e, B0, undefined, way);
    // The game often jolts a man as he is taken. While he eases in, his
    // body goes the way it was recorded going and only works off the gap.
    if (kept && B0 && into < 1 && e.role !== "carrier" && P !== e.pose) {
      const key = `${id}|gap`, since = Math.round((t - e.age) * 60), dx = B0.p[1][0] - e.pose.p[1][0], dy = B0.p[1][1] - e.pose.p[1][1];
      let g = kept.get(key);
      if (!g || g.since !== since) kept.set(key, (g = { since, dx, dy }));
      const k = (1 - e.w) * share;
      P.shift([(g.dx - dx) * k, (g.dy - dy) * k, 0]);
    }
    if (e.steps && B0 && P !== e.pose) e.steps.shown(P, B0, e.pose, e.w, into, share);
    if (e.onto) P = applyEdit(blankPose(P.build), P, e.onto);
    slots.set(id, slotOf(id, e, P));
  }
  if (kept) for (const id of kept.keys()) if (!slots.has(id) && !slots.has(id.replace(/\|(under|gap)$/, ""))) kept.delete(id);
  return slots;
}

export function createDirector(approach, { clips, seed = "", scale = 1, clock = false, anticipation = true, extras = true, lines = true, memory = {}, build = buildOf, lone = false, brace = true, between = false, runBlocks = true, sets = false, fresh = false, takedown = null, cover = false } = {}) {
  // `fresh`: every pose `poseOf` gives is the director's to keep.
  const mine = (P) => (fresh ? P : P.clone());
  const rested = new Map();
  const pairs = new Map(), last = new Map(), shown = new Map(), before = new Map(), loose = new Map(), edits = new Map(), live = new Map();
  let out = new Map(), slots = new Map(), bodies = new Map();
  const recording = createRecording(scale), frame = new Map();
  // With `between`, drawings may fall anywhere between ticks. `drawnAt` is
  // then the moment, in ticks, that was last drawn before the current tick.
  let drawnAt = null, ahead = 0, at = 0;
  let dealt = 0;
  let tackled = false, fall = null, tick = -1, acc = 0, s = null, get = null, time = 0, snap = "";
  // With `o.onTime`, the tick before which no fall may begin, however far
  // behind the whistle this director was when it first heard of it.
  let due = -1;
  // Over the ticks nobody saw before `due`, each man travels evenly from
  // where he was last seen to where the whistle found him, so that no
  // block recorded there jumps. { from, left }: the last tick seen, and
  // the share of that way still ahead.
  let bridge = null;
  // The push and give of a held block, drawn on top of where he stands.
  const sways = new Map(), STILL = { x: 0, y: 0, vx: 0, vy: 0 }, swayOf = (id) => (sways.size && sways.get(id)) || STILL;
  const back = (id, ticks = 0) => {
    const o = bridge && last.get(id), p = o && s.byId[id];
    if (!p) return null;
    const k = bridge.left + ticks / (due - bridge.from), w = swayOf(id);
    return [(o.x - (p.x + w.x) / scale) * k, (o.y - (p.y + w.y) / scale) * k];
  };
  const man = (p) => {
    const w = swayOf(p.id), m = { x: (p.x + w.x) / scale, y: (p.y + w.y) / scale, vx: ((p.vx || 0) + w.vx) / scale, vy: ((p.vy || 0) + w.vy) / scale, yaw: p.facing }, d = back(p.id);
    if (d) { m.x += d[0]; m.y += d[1]; }
    return m;
  };
  const moved = (id, P, ticks) => { const d = P && back(id, ticks); return d ? P.clone().shift([d[0] * scale, d[1] * scale, 0]) : P; };
  const looked = (id) => { const L = look(id), d = L && back(id); return d ? { ...L, x: L.x + d[0] * scale, y: L.y + d[1] * scale } : L; };
  const everyone = () => [...s.offense, ...s.defense];
  const world = (P) => (scale === 1 ? P : rescale(P, scale));
  // The struggle the simulation is playing out (takedown/), whose men are left to it.
  let down = null;
  const taken = (id) => down !== null && down.has(id, tick * DT);
  const busy = (id) => { if (taken(id)) return true; for (const o of pairs.values()) if (o.a.id === id || o.b.id === id) return true; return false; };
  // Free, or nearly done handing back from an earlier block.
  const released = (id) => { if (taken(id)) return false; for (const o of pairs.values()) if ((o.a.id === id || o.b.id === id) && !(o.c.outcome && o.c.share < 0.4)) return false; return true; };
  // On his way out of a block or a set.
  const going = (id) => {
    if (loose.has(id) || (watch && watch.leaving(id))) return true;
    for (const o of pairs.values()) if (o.a.id === id || o.b.id === id) return o.kind === "block" && !!o.c.outcome;
    return false;
  };

  // The man's own pose this frame, in world yards.
  function raw(id) {
    if (!get) return null;
    if (!frame.has(id)) { const P = get(id, NONE); frame.set(id, P ? mine(P) : null); }
    return bridge ? moved(id, frame.get(id)) : frame.get(id);
  }
  const own = (id, o = NONE) => {
    if (bridge && o.ago && !o.prior) { raw(id); const P = get && moved(id, frame.get(id), 1); return P ? rescale(P, 1 / scale) : null; }
    if (o.prior || o.ago) { const P = get && get(id, o); return P ? (fresh && scale === 1 ? P : rescale(P, 1 / scale)) : null; }
    const P = raw(id);
    return P && scale !== 1 ? rescale(P, 1 / scale) : P;
  };
  // Carrying a cut-short play on with nobody watching: whatever is still
  // held is let go gradually in the recording.
  let blind = false;
  // The stretch each free man's own body covers, worked out once a tick.
  const spans = new Map();
  const under = (id) => {
    if (!spans.has(id)) {
      const P = get ? own(id) : null, S = P ? spanOf(P) : null, e = S && edits.get(id);
      // A helper tips in toward his man.
      if (e && e.now && e.role === "rush" && e.now.w > 0) {
        const dx = e.tx - S.a[0], dy = e.ty - S.a[1], l = (0.22 * e.now.w * P.k) / (hypot2(dx, dy) || 1);
        S.b = [S.b[0] + dx * l, S.b[1] + dy * l, 0];
      }
      spans.set(id, S);
    }
    return spans.get(id);
  };
  // A free man near the line may step aside for a pair. The ball carrier,
  // and anyone running a route or covering one are left alone.
  const canGive = (p) => {
    if (!get || p === s.qb || p.id === s.carrier || p.down > 0 || busy(p.id) || loose.has(p.id) || (watch && watch.has(p.id))) return false;
    if (s.phase !== "yac" && (p.side === "O" ? !p.block && !p.screenBlock : !p.rush)) return false;
    const e = edits.get(p.id);
    return !e || e.meta.kind === "space" || (e.meta.kind === "help" && e.role === "rush");
  };
  const midOf = (S) => ({ x: (S.a[0] + S.b[0]) / 2, y: (S.a[1] + S.b[1]) / 2 });
  function around(a, b) {
    const list = [];
    for (const p of everyone()) {
      if (p === a || p === b || gapOf(p, a) > 3.2 * scale || fitted(b, p.id)) continue;
      const P = shown.get(p.id);
      if (P) { list.push({ x: (P.p[1][0] + P.p[4][0]) / 2, y: (P.p[1][1] + P.p[4][1]) / 2, r: 0.4, feet: [P.p[14], P.p[24]], span: spanOf(P), gain: watch && watch.has(p.id) ? watch.gain(p.id) : 1 }); continue; }
      const d = back(p.id), w = swayOf(p.id), x = (p.x + w.x) / scale + (d ? d[0] : 0), y = (p.y + w.y) / scale + (d ? d[1] : 0), U = s.phase !== "dead" && (gapOf(p, a) < 2.4 * scale || gapOf(p, b) < 2.4 * scale) && under(p.id);
      if (!U) list.push({ x, y, r: 0.35, span: spotSpan(x, y, 0.28), gain: 0.8 });
      // Downed men outside a pair lie under the ones standing.
      else if (p.down > 0 && p.side === "D") continue;
      else list.push({ ...midOf(U), r: 0.35, span: U, gain: canGive(p) ? 0.8 : 1.2 });
    }
    return list;
  }

  // Where a man was seen as contact takes him over, and a step before.
  function entry(p, block) {
    const S = shown.get(p.id);
    if (S) return { now: S.twin(), was: (before.get(p.id) || S).twin(), late: true };
    const e = edits.get(p.id), prior = !block;
    const o = { prior };
    let now = own(p.id, o);
    if (!now) return null;
    let was = own(p.id, { prior, ago: true });
    // A caller that ignores `ago` hands back the same pose.
    if (was && [1, 10, 14].every((b) => was.p[b].every((v, i) => Math.abs(v - now.p[b][i]) < 1e-6))) was = null;
    // Edits laid over him are part of what was seen, unless already in there.
    if (e && e.now && !o.final) { now = applyEdit(new Pose(now.build), now, e.now); if (was) was = applyEdit(new Pose(was.build), was, e.now); }
    return { now, was, late: prior };
  }

  function start(key, kind, a, b, prox = false) {
    const block = kind === "block", two = [a, b], inp = (p) => (block ? man(p) : last.get(p.id) || man(p));
    // After the whistle the renderer may already show its own fall, so
    // tackles start from the pose before it. A man coming out of another
    // block carries on from where that left him.
    const E = get ? two.map((p) => entry(p, block)) : [];
    const has = E.length === 2 && E.every(Boolean);
    // With `lone`, one man seen is enough for him to start from there.
    const one = !has && lone && E.some(Boolean);
    // A man leaving his set for a block carries on a step, where the other
    // man starts from this frame's pose.
    if (watch && E.some((e) => e && !e.late)) E.forEach((e, i) => {
      if (!e || !e.late || !watch.has(two[i].id)) return;
      const d = clampLen([e.now.p[1][0] - e.was.p[1][0], e.now.p[1][1] - e.was.p[1][1], 0], 0.12);
      E[i] = { now: e.now.twin().shift(d), was: e.now, late: false };
    });
    const [A, Bm] = two.map(inp);
    const spec = {
      kind, builds: two.map(build), seed: hash(`${seed}|${snap}|${key}|${tick}`), clips, a: A, b: Bm,
      enter: has || one ? E.map((e) => e && e.now) : null,
      enterWas: (has || one) && E.some((e) => e && e.was) ? E.map((e, i) => e && (e.was || e.now.twin().shift([-(i ? Bm : A).vx * DT, -(i ? Bm : A).vy * DT, 0]))) : null,
      enterLate: (has || one) && E.every((e) => !e || e.late),
    };
    // The pose a step before each man's first.
    const pre = between ? two.map((p, i) => {
      const S = shown.get(p.id), P = spec.enter && spec.enter[i];
      if (S) return { P: S.twin(), older: (before.get(p.id) || S).twin() };
      if (!P) return null;
      if (spec.enterLate) return { P: P.twin(), sync: drawnAt === null ? null : { from: drawnAt, at: tick - 1, rows: [P.twin()] } };
      return spec.enterWas && spec.enterWas[i] ? { P: spec.enterWas[i].twin() } : null;
    }) : null;
    for (const [k, o] of [...pairs]) if (two.includes(o.a) || two.includes(o.b)) drop(k, o, two);
    for (const p of two) { if (watch) watch.forget(p.id); loose.delete(p.id); edits.delete(p.id); live.delete(p.id); shown.delete(p.id); before.delete(p.id); }
    const tag = `${key}@${tick}`;
    const o = {
      key, kind, a, b, prox, c: null, help: 0, helper: null, n: 0, sides: new Map(),
      meta: [0, 1].map((j) => ({ key: tag, kind, role: block ? (j ? "rusher" : "blocker") : j ? "tackler" : "carrier", partner: (j ? a : b).id, clip: null })),
    };
    // The simulation behind the pair, to read only. Its yards are `scale`
    // times the pair's.
    spec.sim = o.sim = { state: () => s, a, b, scale };
    if (block) Object.assign(spec, { edge: !!(b.rush && b.rush.edge), out: outsideOf(s, a, b), shedIn: () => shedIn(s, b), around: extras ? () => around(a, b) : null, help: () => o.help,
      run: prox || !!s.run, byWay: () => byWay(s, b), urgent: () => urgent(b) || taken(a.id) || taken(b.id),
      // Once the ball is out the rep stays as it stood.
      odds: b.rush ? () => (s.phase === "live" ? (o.odds = oddsOf(s, b)) : o.odds ?? 0.5) : null, deal: { n: dealt++, o: hash(`${seed}|${snap}`) & 0xffff },
      others: () => { const l = []; for (const q of pairs.values()) if (q !== o && q.c.core.move) l.push(q.c.core.move); return l; } });
    else {
      const L = lines ? boundsOf(s) : null;
      Object.assign(spec, { bounds: L && { lo: L.lo / scale, hi: L.hi / scale }, avoid: memory.avoid, spot: L ? (s.los + (asPlayed(s.result).yards || 0)) / scale : undefined });
    }
    o.c = createContact(approach, spec);
    o.pre = pre;
    if (o.c.core.steps) for (const m of o.meta) m.steps = o.c.core.steps;
    // Recorded from the pose he was seen in, a block needs little easing in.
    if (covers && block && (has || one)) for (const m of o.meta) m.fade = BLOCK_FADE;
    if (o.c.core.clip) { memory.avoid = o.c.core.clip; for (const m of o.meta) m.clip = o.c.core.clip; }
    pairs.set(key, o);
    return o;
  }

  // Whether a man let out of a block is about to reach the ball carrier,
  // or the whistle has gone.
  function urgent(b) {
    if (s.phase === "dead") return true;
    const c = carrierOf(s);
    return !!c && chasing(s, b) && gapOf(man(c), man(b)) < 2.2;
  }

  function drop(k, o, taken) {
    if (o.prox) for (const p of [o.a, o.b]) rested.set(p.id, tick);
    [o.a, o.b].forEach((p, i) => {
      const P = shown.get(p.id);
      shown.delete(p.id); live.delete(p.id);
      const was = before.get(p.id) || P;
      before.delete(p.id);
      if (watch && i === 0 && P && o.kind === "block" && !(taken && taken.includes(p)) && watch.after(o, P.twin(), !taken && o.eased && o.c.share === 0, !taken)) return;
      // The man left behind by a broken pair eases back from where he was.
      if (P && taken && !taken.includes(p)) loose.set(p.id, { P: P.twin(), was: was.twin(), from: man(p), t: 0, ease: createInertia(0.35, { ends: true, maxLin: 4, steady: {}, knees: true }), meta: { key: `let${tick}`, kind: "release", role: o.meta[i].role, partner: o.meta[i].partner } });
    });
    o.c.dispose(); pairs.delete(k);
  }

  function keep(id, P, kept, meta, share, mix = share, under = null) {
    const old = live.get(id);
    const now = { P: P.twin(), of: P, was: old && old.meta === meta ? old.P : null, older: ahead && old ? old.was : null, meta, mix };
    if (takedown) { now.share = share; now.kept = share < 1 ? kept.twin() : null; }
    live.set(id, now);
    const tr = recording.pose(tick, id, meta, world(kept), share, between && get ? () => under || own(id) : null);
    tr.holds = meta.kind === "tackle" || meta.kind === "sack";
  }
  // Blockers waiting in their set, where the caller says who is drawn.
  const watch = sets && extras ? createWatch({
    scale, build, seed: () => `${seed}|${snap}`, own, busy: (id) => busy(id) || loose.has(id), shown, before, edits, keep,
    take(id) { edits.delete(id); live.delete(id); },
    let(id) { live.delete(id); shown.delete(id); before.delete(id); },
    pre(id, P) { const e = live.get(id); if (between && e && !e.was) e.was = P; },
  }) : null;
  let look = null, showing = null;
  const room = extras ? createRoom({ scale, pairs, live, edits, recording, watch, raw, own, taken, man }) : null;
  const covers = cover && runBlocks && extras ? createCover() : null;
  const host = covers && { taken, age: (k) => { const o = pairs.get(k); return o ? o.n * DT : 0; } };
  function stepLoose(id, L) {
    const dur = 0.35, B0 = own(id) || (blind && L.t <= dur ? L.P : null);
    if (!B0 || L.t > dur) { loose.delete(id); live.delete(id); shown.delete(id); return; }
    const m = man(s.byId[id]);
    if (!L.on) { L.ease.start(L.P, B0, { fromV: [L.was, L.P], ahead: true }); L.on = true; }
    L.t += DT;
    const P = L.ease.apply(new Pose(B0.build), B0);
    shown.set(id, P);
    // Recorded as the frozen pose travelling with him.
    keep(id, P, L.P.twin().shift([m.x - L.from.x, m.y - L.from.y, 0]), L.meta, smooth(1 - L.t / dur), undefined, B0);
    if (between && !live.get(id).was) { live.get(id).was = L.P; live.get(id).older = L.was; }
  }

  // ---- Edits for men outside a pair.
  function want(id, role, kind, partner, at, o) {
    let e = edits.get(id);
    // He stays with one man until he has let go of him.
    if (e && e.on !== partner && e.now && e.now.w > 0.05) return;
    // Stepping aside never keeps him from a man.
    if (e && e.on !== partner && e.meta.kind === "space" && kind !== "space") Object.assign(e, { on: partner, role, tx: at[0], ty: at[1], tz: at[2] ?? 1.15 });
    if (e && e.on !== partner && e.best < 0) Object.assign(e, { on: partner, tx: at[0], ty: at[1], tz: at[2] ?? 1.15 });
    if (e && e.on !== partner) return;
    if (!e) edits.set(id, (e = { a: createAnticipation(), j: blank(), x: blank(), y: blank(), role, tx: at[0], ty: at[1], tz: at[2] ?? 1.15, goal: 0, join: 0, ox: 0, oy: 0, best: -1, on: partner, now: null, meta: { key: `edit@${tick}`, kind, role, partner } }));
    const pull = (o.w || 0) + (o.join || 0);
    if (pull >= e.best) { e.best = pull; e.gx = at[0]; e.gy = at[1]; e.gz = at[2] ?? 1.15; if (!e.now || !/help|chip|second/.test(e.meta.kind)) Object.assign(e.meta, { kind, partner }); }
    e.goal = Math.max(e.goal, o.w || 0); e.join = Math.max(e.join, o.join || 0);
    e.ox += o.dx || 0; e.oy += o.dy || 0;
  }
  // After the whistle a man may run right past the spot he reaches for.
  // He turns after it no faster than a body can and, once it is behind
  // his shoulder, lets it go for good.
  function aimAt(e, id, dx, dy) {
    const P = raw(id), A = e.aim || (e.aim = { off: null, far: 0, x: e.tx, y: e.ty, passed: false, gone: blank() });
    spring(A.gone, A.passed ? 1 : 0, 10, DT);
    if (!P) return A;
    const x = P.p[1][0] / scale + dx, y = P.p[1][1] / scale + dy, f = fwdOf(P.q[4]), face = Math.atan2(f[1], f[0]);
    const off = wrap(Math.atan2(e.ty - y, e.tx - x) - face), far = hypot2(e.tx - x, e.ty - y);
    if (A.off === null) { A.off = off; A.far = far; }
    if (Math.abs(off) > PASSED) A.passed = true;
    if (!A.passed) A.off += clamp((off - A.off) * 0.3, -TURN * DT, TURN * DT);
    // Reached for at arm's length or more, so that drawing him a little
    // off this spot, as a replay may, hardly turns him.
    A.far += (Math.max(1.5, far) - A.far) * 0.1;
    A.x = x + Math.cos(face + A.off) * A.far; A.y = y + Math.sin(face + A.off) * A.far;
    return A;
  }
  function think() {
    for (const e of edits.values()) { e.goal = 0; e.join = 0; e.ox = 0; e.oy = 0; e.best = -1; }
    const c = anticipation ? carrierOf(s) : null;
    if (c && (!busy(c.id) || taken(c.id))) {
      // Every likely tackler gathers himself; the carrier braces for the worst.
      const C = man(c);
      let most = 0, who = null;
      const pocket = running(s) ? 0.9 : 0.6;
      for (const d of s.defense) {
        if (!chasing(s, d) || loose.has(d.id) || taken(d.id)) continue;
        const w = threat(C, man(d));
        // One still coming out of a block is seen coming all the same.
        if (busy(d.id)) { if (extras && w > most) for (const o of pairs.values()) if (o.b === d && o.kind === "block" && o.c.outcome) { most = w; who = d; } continue; }
        if (w <= 0) continue;
        want(d.id, "rush", "anticipate", c.id, [C.x, C.y], { w });
        if (w > most) { most = w; who = d; }
      }
      if (who && brace && !taken(c.id)) { const D = man(who); want(c.id, "brace", "anticipate", who.id, [D.x, D.y], { w: most * pocket }); }
    }
    if (extras) { spares(); if (s.phase !== "dead") giveWay(); if (fall && fall.on !== false) crowd(); }
    for (const [id, e] of edits) {
      const w = anticipate(e.a, e.goal, DT), j = sat(spring(e.j, e.join, e.join > e.j.x ? 11 : 7, DT));
      const O = e.best < 0 && s.phase !== "dead" && s.byId[e.on];
      if (O) { const W = swayOf(O.id); e.gx = (O.x + W.x) / scale; e.gy = (O.y + W.y) / scale; }
      if (e.gx !== undefined) { e.tx += (e.gx - e.tx) * 0.3; e.ty += (e.gy - e.ty) * 0.3; e.tz += (e.gz - e.tz) * 0.2; }
      const [gx, gy] = clampLen([e.ox, e.oy, 0], e.aside ? 1 : 2);
      const ws = e.aside && (gx || gy) ? 11 : e.meta.kind === "space" || e.meta.kind === "help" ? (gx || gy ? 12 : 6) : 8;
      spring(e.x, gx, ws, DT); spring(e.y, gy, ws, DT);
      const dx = e.x.x, dy = e.y.x;
      let ww = Math.min(1, w + j), tx = e.tx, ty = e.ty;
      if (fall && e.role === "rush" && (ww > 0 || e.aim)) {
        const A = aimAt(e, id, dx, dy);
        tx = A.x; ty = A.y; ww *= 1 - sat(A.gone.x);
      }
      // Still coming out of a block or a set: that pose is moved with him.
      const L = e.aside && live.get(id), held = L && !L.edit;
      if (ww < 0.005 && hypot4(dx, dy, gx, gy) < 0.005 && !e.goal && !e.join) { edits.delete(id); if (!held) live.delete(id); continue; }
      e.now = { role: e.role, w: ww, reach: e.role === "rush" ? 0.85 * ww : 0, tx, ty, tz: e.tz, dx, dy };
      if (held) { L.of = null; L.P.shift([dx, dy, 0]); recording.aside(id, dx * scale, dy * scale); continue; }
      live.set(id, { edit: e.now, meta: e.meta });
      recording.edit(tick, id, e.meta, scaleEdit(e.now, scale));
    }
  }

  const free = (id, other) => { const e = edits.get(id); return !e || e.on === other || !e.now || e.now.w <= 0.05; };
  // Spare blockers chip a free rusher going by, or lend a hand against an
  // engaged one.
  function spares() {
    const used = new Set();
    for (const o of pairs.values()) {
      if (o.kind !== "block") continue;
      o.help = 0;
      if (o.c.outcome) continue;
      if (watch && (o.help = watch.helps(o))) { o.helper = null; continue; }
      const A = man(o.a), D = man(o.b);
      const ok = (p, r) => !!p && !used.has(p.id) && !(watch && watch.covers(p)) && isSpare(s, p) && free(p.id, o.b.id) && !busy(p.id) && !loose.has(p.id) && gapOf(man(p), D) < r && facing(man(p), D) && hypot2(p.vx || 0, p.vy || 0) < 3;
      if (!ok(o.helper, 1.8)) o.helper = s.offense.filter((p) => ok(p, 1.4)).sort((p, q) => gapOf(p, o.b) - gapOf(q, o.b))[0] || null;
      if (!o.helper) continue;
      const H = man(o.helper), R = o.c.poses[1].p[4];
      used.add(o.helper.id);
      o.help = (D.x - A.x) * (H.y - A.y) - (D.y - A.y) * (H.x - A.x) > 0 ? 1 : -1;
      want(o.helper.id, "rush", "help", o.b.id, [R[0], R[1], 1.2], { join: 0.75 });
    }
    if (s.phase !== "live") return;
    for (const p of s.offense) {
      if (used.has(p.id) || (watch && watch.covers(p)) || !isSpare(s, p) || !p.block.help || loose.has(p.id)) continue;
      const H = man(p);
      for (const d of s.defense) {
        if (busy(d.id) || !chasing(s, d) || gapOf(man(d), H) > 1.7) continue;
        const D = man(d);
        if (!facing(H, D)) continue;
        want(p.id, "rush", "chip", d.id, [D.x, D.y, 1.2], { join: 0.8 });
        break;
      }
    }
  }

  // Where a neighbour is drawn, for trimming a step aside on solid snaps.
  const spot = [0, 0];
  const spotOf = (q) => {
    const P = shown.get(q.id);
    if (P) { spot[0] = P.p[1][0]; spot[1] = P.p[1][1]; return spot; }
    if (q.down > 0) return null;
    const M = man(q); spot[0] = M.x; spot[1] = M.y; return spot;
  };
  // A free man beside a pair gives a little ground.
  function giveWay() {
    const push = new Map(), all = everyone(), trim = trimsRoom(s);
    for (const o of pairs.values()) {
      if (o.kind !== "block") continue;
      const on = ramp(o.n, 0, 12) * (o.c.kept ? o.c.share : 1), S = [null, null];
      for (const p of all) {
        if (p === o.a || p === o.b || (gapOf(p, o.a) > 2.4 * scale && gapOf(p, o.b) > 2.4 * scale) || !canGive(p)) continue;
        const U = under(p.id);
        if (!U) continue;
        // The second man of a double team fits in hip to hip.
        const slack = o.c.core.mate && o.c.core.mate(p) ? -0.3 : trim ? ROOM.slack : 0.06;
        for (let k = 0; k < 2; k++) {
          const v = shove(U, S[k] || (S[k] = spanOf(o.c.poses[k])), 0, 0, slack);
          if (!v) continue;
          let q = push.get(p.id);
          if (!q) { const e = edits.get(p.id); push.set(p.id, (q = { x: 0, y: 0, who: e ? e.on : (k ? o.b : o.a).id, at: e ? [e.tx, e.ty, e.tz] : o.c.poses[k].p[4] })); }
          q.x += v[0] * on; q.y += v[1] * on;
        }
      }
    }
    for (const [id, q] of push) {
      let [dx, dy] = clampLen([q.x, q.y, 0], 0.35);
      const e = edits.get(id), U = trim && under(id);
      if (U) [dx, dy] = trimStep(s.byId[id], U.a[0], U.a[1], dx, dy, ROOM.give, all, spotOf);
      if (e && e.best >= 0) { e.ox += dx; e.oy += dy; e.join *= 1 - 0.5 * ramp(hypot2(q.x, q.y), 0.2, 0.5); } else want(id, "rush", "space", q.who, q.at, { dx, dy });
    }
  }

  // Men around a fall keep off the bodies. The next defender in closes up
  // beside the pile and reaches over it.
  function crowd() {
    const { c, a: A, b: Bm, sides } = fall, rest = c.core.rest || c.poses, t = c.t;
    const take = fall.take, lying = rest.map(span), trim = trimsRoom(s), clear = trim ? ROOM.clear : take ? 0.7 : 0.8;
    const mid = [(rest[0].p[1][0] + rest[1].p[1][0]) / 2, (rest[0].p[1][1] + rest[1].p[1][1]) / 2];
    // Men still letting go of a block or a set give way too, where the fall is in sight.
    // Before the whistle another block may take him up from where that left him.
    const early = !!look && !!look(A.id) && !!look(Bm.id) && !(take && s.phase !== "dead");
    if (fall.second === undefined) {
      const at0 = last.get(A.id) || man(A);
      const near = (A.side === "D" ? s.offense : s.defense).filter((d) => d !== Bm && !(d.down > 0) && !busy(d.id) && !(fall.take && fall.take.ids.has(d.id)) && gapOf(last.get(d.id) || man(d), at0) < 3);
      near.sort((p, q) => gapOf(p, A) - gapOf(q, A));
      fall.second = near[0] || null;
      // A pile with men of its own needs nobody else reaching over it.
      if (take && take.P.men.length > 2) fall.second = null;
    }
    for (const p of everyone()) {
      if (p === A || p === Bm || p.down > 0 || (fall.take && fall.take.ids.has(p.id))) continue;
      const held = busy(p.id) || loose.has(p.id) || (watch && watch.has(p.id));
      if (held && !(early && shown.has(p.id) && going(p.id) && look(p.id))) continue;
      const M = man(p);
      if (hypot2(M.x - mid[0], M.y - mid[1]) > 8) continue;
      // Where he is being walked to underneath, or is drawn on his way out.
      const H = held && shown.get(p.id), B0 = H || raw(p.id), at = H ? [H.p[1][0], H.p[1][1]] : B0 ? [B0.p[1][0] / scale, B0.p[1][1] / scale] : [M.x, M.y];
      if (hypot2(at[0] - mid[0], at[1] - mid[1]) > 5.5) continue;
      const second = p === fall.second;
      let g = at, join = 0;
      // Each man goes round on the side he came from, or the one his own
      // pose is on when he is still letting go.
      if (!sides.has(p.id)) {
        let ux = at[0] - mid[0], uy = at[1] - mid[1];
        const R = H && raw(p.id);
        if (R) {
          const l0 = hypot2(ux, uy) || 1;
          ux = ux / l0 + 4 * (R.p[1][0] / scale - at[0]); uy = uy / l0 + 4 * (R.p[1][1] / scale - at[1]);
        }
        const l = hypot2(ux, uy);
        sides.set(p.id, l > 0.05 ? [ux / l, uy / l] : [1, 0]);
      }
      const U = sides.get(p.id);
      if (second) {
        const off = (L) => { const c = nearest(at, L); return hypot2(at[0] - c[0], at[1] - c[1]); };
        const q = nearest(at, off(lying[0]) <= off(lying[1]) ? lying[0] : lying[1]), d = off([q, q]) || 1;
        // Only a lean in: this shift does not move his legs.
        const go = Math.min(0.2, Math.max(0, d - clear - 0.1)) * ramp(t, 0, 0.8) * (1 - ramp(t, 1.4, 2.8));
        g = [at[0] + ((q[0] - at[0]) / d) * go, at[1] + ((q[1] - at[1]) / d) * go];
        if (!held) join = 0.9 * (1 - ramp(t, 1.0, 1.7)) * (1 - 0.6 * ramp(d, 1.4, 2.4));
      }
      const now = t < 1.2 ? [...lying, ...c.core.poses.map(span)] : lying;
      for (let i = 0; i < 4; i++) for (const L of now) {
        const q = nearest(g, L), dx = g[0] - q[0], dy = g[1] - q[1], d = hypot2(dx, dy);
        if (d >= clear) continue;
        let ux = (d > 1e-3 ? dx / d : 0) + U[0] * 0.5, uy = (d > 1e-3 ? dy / d : 0) + U[1] * 0.5;
        if (ux * U[0] + uy * U[1] < -0.2 && d < 0.4) { ux = U[0]; uy = U[1]; }
        const l = hypot2(ux, uy) || 1, r = Math.min(0.5, clear - d);
        g = [g[0] + (ux / l) * r, g[1] + (uy / l) * r];
      }
      let dx = g[0] - at[0], dy = g[1] - at[1];
      // Round a pile that forms while they are still running, a shorter
      // step aside, taken up gradually.
      if (take) [dx, dy] = clampLen([dx, dy, 0], 0.8 * ramp(t, -0.2, 0.5));
      if (trim) [dx, dy] = trimStep(p, at[0], at[1], dx, dy, ROOM.crowd, everyone(), spotOf, (q) => q === A || q === Bm || (take && take.ids.has(q.id)));
      if (hypot2(dx, dy) < 0.01 && join <= 0) continue;
      const C = c.poses[0].p[4];
      want(p.id, "rush", second ? "second" : "clear", A.id, [C[0], C[1], Math.max(0.85, C[2])], { join, dx, dy });
      if (held) edits.get(p.id).aside = true;
    }
  }

  // Men joining the struggle leave whatever held them here. A block ends
  // as any other does, so that the man left behind comes out of it the
  // usual way. Anything else stays underneath while they ease in.
  const seized = new Map();
  function seize() {
    for (const m of down.P.men) {
      if (!taken(m.id)) continue;
      let H = seized.get(m.id);
      if (!H) {
        const p = s.byId[m.id], e = live.get(m.id);
        H = { left: Math.round(UNDER / DT), e: e || null, from: man(p), P: e && !e.edit ? e.P.twin() : null };
        seized.set(m.id, H);
        let ends = false;
        for (const [k, o] of [...pairs]) if (o.a === p || o.b === p) { if (o.kind === "block") ends = true; else drop(k, o, [p]); }
        if (ends) { H.e = H.P = null; edits.delete(m.id); continue; }
        if (watch) watch.forget(m.id);
        loose.delete(m.id); edits.delete(m.id); live.delete(m.id); shown.delete(m.id); before.delete(m.id);
        if (e && !e.edit) live.set(m.id, e);
      }
      if (!H.e) continue;
      if (H.left-- <= 0) { H.e = H.P = null; live.delete(m.id); continue; }
      if (H.e.edit) { live.set(m.id, H.e); recording.edit(tick, m.id, H.e.meta, scaleEdit(H.e.edit, scale)); }
      else {
        const q = man(s.byId[m.id]), d = [q.x - H.from.x, q.y - H.from.y, 0], P = H.P.twin().shift(d), K = H.e.kept;
        keep(m.id, P, K ? K.twin().shift(d) : P, H.e.meta, H.e.share ?? 1, H.e.mix);
      }
    }
    if (!fall || fall.plan !== down.P) {
      const rest = down.lying(), a = s.byId[down.R.carrier], b = s.byId[down.R.by];
      fall = { take: down, plan: down.P, on: fall && fall.take ? fall.on : false, a, b, sides: fall && fall.take ? fall.sides : new Map(), c: { t: 0, poses: rest, core: { rest, poses: rest } } };
    }
  }

  function once() {
    tick++;
    recording.tick(tick);
    if (bridge) bridge = tick < due ? { from: bridge.from, left: (due - tick) / (due - bridge.from) } : null;
    if (s.phase !== "dead") for (const p of everyone()) last.set(p.id, man(p));
    const now = new Set();
    spans.clear();
    if (watch) watch.begin(s, blind ? null : bridge && look ? looked : look, tick, bridge ? undefined : showing);
    if (takedown) down = s.tackle ? takedown.of(s, tick * DT) : null;
    if (room) room.begin();
    if (down) { recording.asWas = true; seize(); }
    const locked = down ? findBlocks(s).filter((q) => !taken(q.a.id) && !taken(q.b.id)) : findBlocks(s);
    if (runBlocks && extras && runPlay(s)) {
      const held = [];
      for (const o of pairs.values()) if (o.prox && !o.c.outcome) held.push({ a: o.a, b: o.b, age: o.n * DT });
      const skip = (id) => !released(id) || loose.has(id) || tick - (rested.get(id) ?? -99) < 12;
      locked.push(...findRunBlocks(s, locked, held, skip));
    }
    if (covers && !bridge) covers.step(s, locked, host);
    for (const { a, b, run, turn, cover: cov } of locked) {
      const key = `${a.id}|${b.id}`, o = pairs.get(key);
      now.add(key);
      // `turn`: pass protection that has become a run block.
      if (!o || o.c.outcome || (turn && !o.c.core.tech)) start(key, "block", a, b, !!run);
      else if (cov) o.cover = cov;
      else { o.prox = !!run; if (o.cover) o.cover = null; }
    }
    if (s.phase === "dead" && !tackled && tick >= due) {
      tackled = true; recording.deadAt = tick * DT;
      const t = down ? null : findTackle(s);
      if (t) {
        // Keep the momentum they had just before the whistle.
        for (const p of [t.a, t.b]) { const m = man(p), o = last.get(p.id); if (o && hypot2(m.vx, m.vy) > hypot2(o.vx, o.vy)) last.set(p.id, m); }
        fall = start(`${t.a.id}|${t.b.id}|down`, t.kind, t.a, t.b);
      }
    }
    for (const [id, P] of shown) {
      const e = live.get(id);
      before.set(id, e && e.of === P ? e.P : P.twin());
    }
    // A defender knocked down is out of his block at once.
    if (extras) for (const [k, o] of [...pairs]) if (o.kind === "block" && o.b.down > 0) drop(k, o, []);
    for (const [id, L] of loose) stepLoose(id, L);
    for (const [k, o] of pairs) {
      if (o.kind === "block" && !now.has(k)) {
        if (covers && !o.c.outcome && o.c.ease) letGo(s, o);
        o.c.end(o.prox ? "release" : blockOutcome(s, o.a, o.b));
      }
      let exit = (o.c.leaving || o.c.soon) && get ? [own(o.a.id), own(o.b.id)] : null;
      // A blocker still in protection is handed on into his set.
      const into = exit && watch && o.kind === "block" && o.c.kept && exit[0] && exit[1] ? watch.exitFor(o) : null;
      if (into) exit = [into, exit[1]];
      if (watch) o.eased = !!into;
      // A man lost sight of on the way out goes on from where he was last going, so the other keeps his.
      if (exit && !blind && o.went && !exit.every(Boolean)) exit = exit.map((P, i) => P || o.went[i].twin().shift([(((i ? o.b : o.a).vx || 0) + swayOf((i ? o.b : o.a).id).vx) * DT / scale, (((i ? o.b : o.a).vy || 0) + swayOf((i ? o.b : o.a).id).vy) * DT / scale, 0]));
      if (exit && !exit.every(Boolean)) exit = blind ? exit.map((P, i) => P || o.c.poses[i].twin()) : null;
      if (exit && o.c.leaving) o.went = exit.map((P) => P.twin());
      const c = o.c;
      const held1 = o.cover ? covers.spots(o.cover, man(o.a), man(o.b), !!c.outcome) : null;
      if (held1) c.step(held1.A, held1.B, exit);
      else c.step(man(o.a), man(o.b), exit);
      o.n++;
      if (c.done) { drop(k, o); continue; }
      [o.a, o.b].forEach((p, i) => {
        shown.set(p.id, c.poses[i]);
        const share = c.kept && !(into && i === 0) ? c.share : 1;
        keep(p.id, c.poses[i], c.kept && !(into && i === 0) ? c.kept(i) : c.poses[i], o.meta[i], share, c.kept ? share : c.weight, exit ? exit[i] : null);
        const q = o.pre && o.pre[i];
        if (q) {
          const e = live.get(p.id);
          if (o.n === 1) { e.was = q.P; e.older = q.older || null; }
          if (!q.sync || o.n > SLIP + 4 || c.leaving) o.pre[i] = null;
          else { q.sync.rows.push(e.P); e.sync = q.sync; }
        }
      });
    }
    if (watch) watch.step();
    if (down && fall && fall.take) { fall.c.t = tick * DT - down.P.fallT; if (tick * DT >= down.P.fallT - 0.2) fall.on = true; }
    think();
    if (room) room.step(s, tick, look);
  }

  // His first pose belongs one step after he was last drawn. Playback starts
  // there and gradually rejoins the ticks.
  function synced({ from, at, rows }, x) {
    const u = x - from, j = Math.min(rows.length - 1, Math.max(0, u + (at - from) * smooth(u / SLIP)));
    const i = Math.min(rows.length - 2, Math.floor(j));
    return blendPose(blankPose(rows[0].build), rows[i], rows[i + 1], j - i);
  }

  function show(f) {
    out = new Map(); slots = new Map(); bodies = new Map();
    for (const [id, e] of live) {
      let P;
      if (e.edit) {
        const B0 = raw(id);
        if (!B0) continue;
        P = applyEdit(new Pose(B0.build), B0, scaleEdit(e.edit, scale));
      } else if (e.sync) P = world(synced(e.sync, at));
      else if (ahead && e.was) {
        const g = 1 + at - tick;
        P = world(g >= 0 || !e.older ? blendPose(new Pose(e.P.build), e.was, e.P, sat(g)) : blendPose(new Pose(e.P.build), e.older, e.was, sat(1 + g)));
      }
      else P = world(e.was && f < 0.999 ? blendPose(new Pose(e.P.build), e.was, e.P, f) : e.P);
      const M = e.meta, slot = slotOf(id, { kind: M.kind, role: M.role, partner: M.partner, clip: M.clip, pose: e.edit ? null : P, edit: e.edit && scaleEdit(e.edit, scale), w: 1, mix: e.mix }, P);
      out.set(id, P); slots.set(id, slot); bodies.set(id, slot.body);
    }
  }

  const api = {
    pairs, recording,
    get slots() { return slots; },
    get bodies() { return bodies; },
    // The recorded moment now on screen.
    get time() { return time; },
    update(dt, state, poseOf, o = {}) {
      let t = acc + Math.max(0, dt || 0);
      if (clock) t = Math.max(0, o.t ?? state.t + (o.deadFor || 0));
      else if (tick >= 0 && !(dt > 0)) return out;
      s = state; get = poseOf || null; look = o.look || null; showing = o.showing || null; frame.clear(); blind = !!o.blind;
      if (s.physics === 2) recording.layer = true;
      fightSways(s, clock && s.phase !== "dead" ? s.t + Math.min(0.05, Math.max(0, t - s.t)) : s.t, sways);
      due = o.onTime && clock && !tackled && s.phase === "dead" && findTackle(s) ? whistleTick(s) : -1;
      if (due >= 0 && t < s.t) t = s.t;
      if (due >= 0 && tick >= 0 && s.t - time > BEHIND) {
        // Skipped ahead to the whistle: what was recorded stays, and
        // everything from here on starts where the whistle found them.
        for (const q of pairs.values()) q.c.dispose();
        for (const m of [pairs, last, shown, before, loose, edits, live, rested, spans]) m.clear();
        if (watch) watch.reset(); if (room) room.reset();
        tick = due - 1; acc = s.t; ahead = 0;
      } else if (due >= 0 && tick >= 0 && due - tick > 2) {
        bridge = { from: tick, left: 1 };
        looked.veiled = !!(look && look.veiled);
      }
      if (tick < 0) {
        snap = snapSeed(s);
        if (!clock) t = 0;
        // Joining late: start here, or at the whistle if it has blown.
        else if (due >= 0) tick = due - 1;
        else if (t > 0.5) tick = Math.max(-1, Math.ceil(Math.min(t, s.t) / DT - 1e-3) - 1);
      }
      // Tick up to the one at or just after `t` and show the blend behind it.
      const x = t / DT;
      let goal = Math.ceil(x - 1e-3) + ahead;
      drawnAt = null;
      if (between && clock && tick >= 0 && s.phase === "dead" && !tackled && t > acc && t - acc < 0.1) {
        // Off the grid, answer the whistle on this frame with a step in hand.
        const was = acc / DT, off = (v) => Math.abs(v - Math.round(v)) > 2e-3;
        if ((off(was) || off(x) || goal === tick) && findTackle(s)) { ahead = 1; goal += 1; drawnAt = tick + 1 < due ? null : was; }
      }
      at = x;
      if (!clock && goal - tick > 12) { goal = tick + 12; t = goal * DT; }
      acc = t;
      while (tick < goal) once();
      bridge = null;
      time = t;
      show(sat(1 + t / DT - tick));
      return out;
    },
    slotsAt(t, poseOf, fade, kept) { return replayAt(recording, t, poseOf, fade, kept); },
    // Moves every pair over to other objects standing for the same men.
    swap(to) {
      for (const o of pairs.values()) { o.a = o.sim.a = to(o.a.id) || o.a; o.b = o.sim.b = to(o.b.id) || o.b; }
      if (covers) covers.reset();
    },
    // Leaves out the stretch up to the whistle of `state`. What was
    // recorded stays, and eases away where it stopped.
    skipTo(state) {
      for (const o of pairs.values()) o.c.dispose();
      for (const m of [pairs, last, shown, before, loose, edits, live, rested, spans]) m.clear();
      if (watch) watch.reset(); if (room) room.reset();
      if (covers) covers.reset();
      down = null; seized.clear(); bridge = null;
      tick = Math.max(tick, Math.ceil(state.t / DT - 1e-3) - 1);
      acc = time = tick * DT;
      recording.tick(tick);
    },
    reset() {
      for (const o of pairs.values()) o.c.dispose();
      for (const m of [pairs, last, shown, before, loose, edits, live, frame, rested, spans]) m.clear();
      out = new Map(); slots = new Map(); bodies = new Map();
      if (watch) watch.reset(); if (room) room.reset();
      if (covers) covers.reset();
      down = null; seized.clear();
      tackled = false; due = -1; bridge = null; fall = null; dealt = 0; ahead = 0; tick = -1; acc = 0; time = 0;
      recording.clear();
    },
  };
  return api;
}

// Follows a game from play to play. Live frames run a director on the
// play's clock; replay frames (`replay`, or a state rebuilt from a tape)
// read back what that play recorded. `read(id)` is the man's own pose;
// `drawn(id, i)`, if given, is what he finally showed i + 1 frames ago.
//   f: { state, live?, dt, scale?, cut?, replay?, lead?, deadFor?, t? }
// A finished play picked up again after a replay goes on from where its
// fall had got to, even if the caller's `deadFor` starts over.
// With `onTime`, which First Person's frames (`frame.steadyEye`) and
// paceFall() turn on too, a tackle or sack recorded for a replay, or on a
// live frame further behind than any ordinary frame, is never recorded
// before its whistle. Ordinary live frames stamp it as ever.
export function createSession(approach, opts = {}) {
  return withTakedown((takedown) => session(approach, { ...opts, takedown }), opts);
}
function session(approach, { fade = 0, onTime = false, ...opts } = {}) {
  const plays = new WeakMap(), memory = {}, fresh = !!opts.fresh;
  const mine = (P) => (fresh ? P : P.clone());
  let kept = new Map(), run = null, cur = null, hist = [], gap = DT, slots = new Map(), bodies = new Map(), lastT = null;
  const none = () => { slots = new Map(); bodies = new Map(); return slots; };
  const give = (m) => { slots = m; bodies = new Map(); for (const [id, x] of m) bodies.set(id, x.body); return m; };
  // ---- Falls carried on a little at a time, for a game that asks for it
  // with paceFall(). Nothing here runs for any other game.
  let paced = null; // { key, state, spot }
  const menOf = (s) => [...s.offense, ...s.defense];
  const spotOf = (s) => menOf(s).map((p) => [p.x, p.y]);
  // Whether the men still stand where the whistle found them.
  const atSpot = (P) => menOf(P.state).every((p, i) => Math.abs(p.x - P.spot[i][0]) + Math.abs(p.y - P.spot[i][1]) < 0.05);
  // Records on to `until`, at most `most` ticks in this call.
  const carry = (c, until, most, read = null, look = null, showing = null) => {
    const P = c.pace, d = c.dir, s = P.state, end = s.t + 2.8;
    // The ticks allowed are counted from the whistle at the earliest.
    const from = onTime && d.recording.deadAt === null ? Math.max(d.time, s.t) : d.time;
    const to = Math.min(end, until, from + most * DT);
    if (to <= d.time + 1e-6 || !atSpot(P)) return;
    const poseOf = (id, o = {}) => {
      if (o.ago) return null;
      let Q = read ? read(id) : null;
      if (Q) { Q = mine(Q); c.kept.set(id, Q); return Q; }
      return o.prior ? null : c.kept.get(id) || null;
    };
    d.update(DT, s, poseOf, { t: to, blind: !read, look, onTime, showing });
  };
  // Stands in for finish() on a paced play once a frame showing its fall
  // (`mine`) has come. Other drawn frames wait; anyone reading the fall
  // back without a frame gets the rest at once.
  const paceOn = (c, P, t, f, read, mine) => {
    const d = c.dir, s = P.state;
    if (!c.pace) {
      if (!mine || (c.done && !c.unseen)) return;
      c.pace = P; c.done = true; c.unseen = false;
      if (!c.kept) c.kept = new Map();
    }
    if (d.time >= s.t + 2.8 - 1e-6) return;
    if (mine) {
      // A few ticks ahead of what is shown, and a little more each frame.
      const want = Math.max(t + 4 * DT, d.time + 2 * DT), fresh = d.recording.deadAt === null;
      // With `look`, blockers in their set let go of it as they do live.
      // They need it for the whole of that ease, however far ahead this is.
      const sees = t - d.time > -0.15 || d.time - s.t < 0.6;
      // Each showing of the aftermath walks its men from the whistle anew.
      carry(c, fresh ? Math.max(want, s.t + 4 * DT) : want, fresh ? 24 : 12, sees ? read : null, sees ? f.look || null : null, f.live || f.state);
    } else if (!f.frame) carry(c, s.t + 2.8, 1e9);
    else if (!f.state.tape) carry(c, t + 4 * DT, 1e9);
  };
  // Plays a few more ticks of a skipped stretch. Shown from its end, or
  // from too far ahead to catch up, the rest is left out.
  const fillOn = (c, t) => {
    const d = c.dir, F = c.fill;
    if (t !== Infinity && t - d.time > FILL.ahead) F.stop();
    for (let n = 0; n < FILL.ticks && !F.done; n++) d.update(DT, F.state, null, { t: F.next(), blind: true });
    if (F.done) { c.fill = null; d.skipTo(c.state); }
  };
  // Carries a skipped fall through to the ground.
  const finish = (c) => {
    const d = c.dir, s = c.state;
    if (c.done || s.phase !== "dead") return;
    c.done = true;
    // Left before its whistle was shown: there is no fall to carry on
    // (changed for the animation layer).
    if (!c.kept) { c.unseen = true; return; }
    if (d.time < s.t + 2.8) d.update(DT, s, (id, o) => (o.prior || o.ago ? null : c.kept.get(id) || null), { t: s.t + 2.8, blind: true, onTime });
  };
  return {
    get pairs() { return cur ? cur.dir.pairs : new Map(); },
    get slots() { return slots; },
    get bodies() { return bodies; },
    get recording() { return cur ? cur.dir.recording : null; },
    // The recording of any earlier play of this session.
    recordingOf: (s) => (plays.get(s.offense) || { dir: {} }).dir.recording || null,
    // Lets this finished play's fall be recorded as a replay shows it,
    // also when its whistle was never seen live. Call while the men stand
    // where the whistle found them. Frames showing it carry `frame.pacedFall`.
    paceFall(s) {
      if (!s) { paced = null; return; }
      onTime = true;
      if (paced && paced.key === s.offense) return;
      paced = s.phase === "dead" && findTackle(s) ? { key: s.offense, state: s, spot: spotOf(s) } : null;
    },
    update(f, read, drawn = null) {
      const s = f.state, key = s.offense, scale = f.scale || 1, replay = f.replay || !!s.tape;
      let t = f.t ?? s.t + (s.phase === "dead" ? f.deadFor || 0 : Math.min(f.lead || 0, 0.05));
      let c = plays.get(key);
      if (!onTime && f.frame && f.frame.steadyEye) onTime = true;
      if (replay) {
        // A tape may be played over a copy; fall back on the latest play.
        if (!c && cur && cur.seed === snapSeed(s)) c = cur;
        const P = paced && paced.key === key ? paced : null, mine = !!P && !!f.frame && !!f.frame.pacedFall && s.phase === "dead";
        if (opts.cover && c && c.state.offense === key && c.scale === scale && !c.kept && !c.pace && !c.skipped && c.state.phase === "dead" && c.state.run && c.state.t - c.dir.time > BEHIND) {
          c.skipped = true; c.kept = new Map();
          const fr = stepsOf(c.state, f.tape || (f.frame && f.frame.tape));
          if (fillable(c.state, fr) && c.dir.time >= c.state.yacStart) { c.fill = createFill(c.state, fr, c.dir.time); c.dir.swap(c.fill.stand); }
          else c.dir.skipTo(c.state);
        }
        if (c && c.fill) fillOn(c, s.phase === "dead" ? Infinity : t);
        // Never followed live, or left far behind: begin at the whistle.
        if (mine && (!c || c.state.offense !== key || c.scale !== scale || (!c.kept && !c.pace && P.state.t - c.dir.time > 0.25))) {
          if (c && c.state.offense === key) c.dir.reset();
          c = cur = { seed: snapSeed(s), scale, state: P.state, dir: createDirector(approach, { memory, ...opts, scale, clock: true }) };
          plays.set(key, c);
        }
        if (!c || c.scale !== scale) return none();
        c.away = true;
        if (c.fill && s.phase === "dead") return none();
        if (P && s.phase === "dead" && c.state.offense === key) paceOn(c, P, t, f, read, mine);
        if (s.phase === "dead") { finish(c); if (c.unseen) return none(); }
        lastT = null; hist = [];
        if (f.cut || !run || run.dir !== c.dir || t < run.t - 1e-6 || t - run.t > 0.1) kept = new Map();
        run = { dir: c.dir, t };
        return give(c.dir.slotsAt(t, read, fade, kept));
      }
      run = null;
      if (s.phase === "presnap") { hist = []; lastT = null; return none(); }
      if (c && f.t === undefined && s.phase === "dead") {
        // A game drops the part of a step it had banked when the whistle blew.
        const lost = opts.between && !c.away && lastT !== null && c.seen === undefined && f.dt > 0 ? lastT + f.dt - t : 0;
        if (Math.abs(lost) > 1e-4 && Math.abs(lost) < 1.5 * DT) c.plus = lost;
        if (c.away && c.seen !== undefined) c.plus = Math.max(0, c.seen - t);
        c.away = false;
        c.seen = t += c.plus || 0;
      }
      // Back from a replay to a finished play: show it as recorded. If the
      // replay had frozen it early, the bodies stay where they came down.
      if (c && c.fill) { fillOn(c, Infinity); if (c.fill) return none(); }
      if (c && c.scale === scale && (c.done || t < c.dir.time - 0.05)) { if (c.pace) carry(c, t + 4 * DT, 1e9); finish(c); if (c.unseen) return none(); hist = []; lastT = null; return give(c.dir.slotsAt(t, read)); }
      if (!c || c.scale !== scale) {
        if (c) c.dir.reset();
        c = { seed: snapSeed(s), scale, state: s, dir: createDirector(approach, { memory, ...opts, scale, clock: true }) };
        plays.set(key, c); hist = []; lastT = null;
      }
      cur = c;
      if (f.cut || (onTime && s.phase === "dead" && c.dir.recording.deadAt === null && s.t - c.dir.time > BEHIND)) hist = [];
      const seen = new Map(), own = (id) => { if (!seen.has(id)) { const P = read(id); seen.set(id, P ? mine(P) : null); } return seen.get(id); };
      const back = (id, i) => { const P = (hist[i] && hist[i].get(id)) || null; return P && fresh && !P.p ? P.get() : P; };
      // Remembered poses a display frame apart are respaced to one step.
      const apart = (P, Q, k) => (!P || !Q || Math.abs(k - DT) < 1e-3 || !(k > 1e-3) ? Q : blendPose(blankPose(P.build), P, Q, Math.min(3, DT / k)));
      const poseOf = (id, o = {}) => {
        if (o.prior) {
          const i = o.ago ? 1 : 0, D = drawn && hist[i] ? drawn(id, i) : null; o.final = !!D;
          if (!i) return D || back(id, 0) || own(id);
          return D ? apart(drawn(id, 0), D, gap) : apart(back(id, 0), back(id, 1), gap);
        }
        return o.ago ? apart(own(id), back(id, 0), f.dt || DT) : own(id);
      };
      c.dir.update(f.dt, s, poseOf, { t, look: f.look, onTime: onTime && s.phase === "dead" && s.t - c.dir.time > FRAME + 1e-3 });
      if (s.phase === "dead" && !c.kept) c.kept = new Map();
      if (c.kept) for (const [id, P] of seen) if (P) c.kept.set(id, P);
      // Who could be hit on the next frame.
      const who = s.phase === "yac" ? s.byId[s.carrier] : s.phase === "live" ? s.qb : s.phase === "air" && s.throwInfo ? s.byId[s.throwInfo.targetId] : null;
      if (lastT === null || t > lastT + 1e-6) {
        const h = new Map(), note = (id) => { const P = seen.has(id) ? seen.get(id) : read(id, true); if (P) h.set(id, seen.has(id) ? P : mine(P)); };
        for (const id of seen.keys()) note(id);
        if (who) for (const p of who.side === "D" ? [who, ...s.offense] : [who, ...s.defense]) if (!h.has(p.id) && gapOf(p, who) <= 4 * scale) note(p.id);
        // And blockers about to meet a man.
        if (s.phase !== "dead") for (const o of s.offense) {
          if (h.has(o.id) || !(o.block || o.screenBlock || (opts.runBlocks !== false && runPlay(s) && /^(OL|TE|FB)$/.test(o.pos))) || (slots.has(o.id) && !slots.get(o.id).edit)) continue;
          for (const d of s.defense) if (gapOf(o, d) < 2.6 * scale && !slots.has(d.id)) { if (!h.has(o.id)) note(o.id); if (!h.has(d.id)) note(d.id); }
        }
        hist = [h, hist[0]]; gap = lastT === null ? DT : t - lastT;
      }
      lastT = t;
      return give(c.dir.slots);
    },
    reset() { if (cur) { cur.dir.reset(); plays.delete(cur.state.offense); } cur = null; paced = null; hist = []; lastT = null; none(); },
  };
}
