"use strict";

// A tackle or sack in First Person is recorded at its whistle or later
// when it is recorded for a replay or after a long gap in live frames
// (qb/gfx/anim/pairs/director.js). Recorded early, it drags the carrier to
// the tackle spot from that moment on in every replay. Ordinary live
// frames stamp it as they always have.
//
// That holds for plays whose struggle (`s.tackle`) is kept from the
// picture. Shown the struggle, contact draws the fall from `s.tackle.t0`
// on and has the men down at the whistle, the same however the moment is
// reached. Each test of a simulated play runs both ways.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const qb = path.join(__dirname, "..", "qb");
const load = (file) => import(pathToFileURL(path.join(qb, file)).href);
const bytes = (file) => { const b = fs.readFileSync(path.join(qb, file)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
const DT = 1 / 60;
const PHASES = ["live", "air", "yac", "dead"];

let M, contact, env;
let drawn = false; // whether the picture is shown `s.tackle`
const plays = {};

// ---- Plays, each simulated once and kept step by step.
const PLAYS = {
  give: { date: "2027-01-02", book: "reid", kind: "run" },
  handoff: { seed: 7, kind: "run" },
  catch: { date: "2027-01-17", book: "mccarthy", how: "throw", kind: "complete" },
  sack: { date: "2026-12-30", book: "shanahan", kind: "sack" },
  scramble: { date: "2027-01-04", book: "johnson", how: "run", kind: "scramble" },
};

function simulate({ date, book, seed, how }) {
  const E = M.engine, opts = { ...M.options.SNAP_OPTIONS, playerEyes: true };
  let s, read = null;
  if (seed) s = E.createSnap({ seed, knobs: M.knobs.KNOBS, auto: false, ballX: 26.67, dir: 1, formation: "iPro", concept: "zoneRun", runType: "wideZone", kill: "stick", coverage: "cover3", los: 40, down: 1, togo: 10, ...opts });
  else {
    const day = JSON.parse(fs.readFileSync(path.join(__dirname, `fixtures/first-snaps/${date}.json`), "utf8"));
    const prebuilt = M.first.unpack(day.books[book]);
    const game = M.game.createGame("daily", M.knobs.KNOBS, { dateKey: date, playbook: book, prebuilt, snapOptions: opts });
    s = M.game.startSnap(game, M.game.nextScenario(game));
    const an = prebuilt.scenarios[0].analysis, reads = an.reads.filter((r) => /^o_/.test(r.id) && Number.isFinite(r.idealT));
    read = reads.find((r) => r.id === an.bestId) || reads[0];
  }
  E.command(s, { type: "set" });
  for (let i = 0; i < 900 && s.phase === "presnap"; i++) { E.command(s, { type: i % 27 ? "hut" : "snap" }); E.step(s, DT); }
  const all = [...s.offense, ...s.defense], o = all.length * 7, frames = [], steps = [];
  let done = !how, film = null;
  for (let i = 0; i < 1500; i++) {
    if (film) { if (film.step(DT)) s.phase = "dead"; }
    else {
      if (!done && s.phase === "live") {
        // The engine refuses a run before 0.6 of the drop.
        if (how === "run") { if (s.t > Math.max(1.2, 0.7 * s.drop.setTime)) { done = true; E.command(s, { type: "run", decidedAt: s.t }); } }
        else { E.command(s, { type: "look", id: read.id }); if (s.t >= read.idealT) { done = true; E.command(s, { type: "throw", id: read.id, throwType: "bullet" }); } }
      }
      E.step(s, DT);
      if (s.phase === "dead" && s.result.kind === "run" && s.run) { s.runAwaitingFilm = false; film = M.film.createRunFilm(s); }
    }
    const f = new Float32Array(o + 5);
    all.forEach((p, k) => f.set([p.x, p.y, p.facing, p.vx, p.vy, p.down > 0 ? p.down : 0, -1], k * 7));
    f.set([s.ball.x ?? 0, s.ball.y ?? 0, s.ball.z ?? 0, s.ball.state === "air" ? 1 : 0, PHASES.indexOf(s.phase)], o);
    frames.push(f);
    steps.push({ t: s.t, phase: s.phase, carrier: s.carrier, ball: s.ball.state, run: s.run, result: s.result, qbRunner: s.qbRunner });
    if (s.phase === "dead") break;
  }
  assert.equal(s.phase, "dead");
  const end = { t: s.t, phase: "dead", carrier: s.carrier, ball: s.ball.state, run: s.run, result: s.result, qbRunner: s.qbRunner };
  const hit = M.adapter.findTackle(s);
  const P = { s, frames, steps, end, last: frames.length - 1, hit: hit && { a: hit.a.id, b: hit.b.id, kind: hit.kind, x: hit.a.x, y: hit.a.y }, T: s.tackle || null };
  P.met = P.T ? steps.findIndex((x) => x.t >= P.T.t0 - 1e-4) : Infinity; // the first step of the struggle
  P.show = (i) => {
    const f = frames[i];
    all.forEach((p, k) => { const j = k * 7; p.x = f[j]; p.y = f[j + 1]; p.facing = f[j + 2]; p.vx = f[j + 3]; p.vy = f[j + 4]; p.down = f[j + 5]; });
    s.ball.x = f[o]; s.ball.y = f[o + 1]; s.ball.z = f[o + 2]; s._replayBallAir = f[o + 3] === 1;
  };
  // The state as it stood live at step i, or finished.
  P.live = (i) => {
    const { ball, ...st } = i >= P.last ? end : steps[i];
    P.show(Math.min(i, P.last));
    Object.assign(s, st); s.ball.state = ball;
    s.tackle = drawn && i >= P.met ? P.T : null;
    return s;
  };
  P.tape = (i, holding = false) => ({ t: (i + 1) * DT, step: i, fraction: 0, phase: PHASES[frames[i][o + 4]], holding, paused: false });
  return P;
}

test.before(async () => {
  const files = {
    engine: "js/sim/engine.js", knobs: "js/sim/knobs.js", game: "js/sim/game.js", film: "js/sim/run-film.js", first: "js/app/first-snaps.js",
    options: "fp/js/options.js", view: "fp/js/view.js", page: "fp/js/motion/aftermath.js", motion: "js/gameday/motion.js",
    adapter: "gfx/anim/pairs/sim-adapter.js", bundled: "gfx/anim/bundled.js", fall: "gfx/render/fall.js",
    core: "gfx/anim/core.js", cap: "js/gameday/captured.js", gltf: "gfx/anim/gltf.js", themes: "js/render/teams.js", lib: "gfx/anim/locomotion/library.js",
  };
  M = Object.fromEntries(await Promise.all(Object.entries(files).map(async ([k, f]) => [k, await load(f)])));
  contact = await M.bundled.loadContact();
  for (const [id, p] of Object.entries(PLAYS)) {
    plays[id] = simulate(p);
    assert.equal(plays[id].end.result.kind, p.kind, id);
    assert.ok(plays[id].hit, `${id} ends in a tackle`);
  }
});

// Runs `fn` once with the struggle hidden and once with it shown.
function both(name, shown, fn) {
  test(name, async () => { drawn = false; await fn(); });
  test(shown, async () => {
    for (const [id, P] of Object.entries(plays)) assert.ok(P.T && P.met > 0, `${id} has a struggle`);
    drawn = true;
    try { await fn(); } finally { drawn = false; }
  });
}

const fell = (x) => !!x && (x.kind === "tackle" || x.kind === "sack");
const FP = { steadyEye: true }; // what every frame First Person draws carries

// ---- The contact slot alone, fed as core.js feeds it.
const none = () => null;
function slotRig(P, frame = FP) {
  const slot = contact();
  const R = { slot };
  R.live = (i, dt = DT, deadFor = 0) => { const s = P.live(i); slot.update({ state: s, live: s, frame, dt, scale: 1, deadFor, replay: false, get: none }); return slot.slots; };
  R.watch = (from, to) => { for (let i = Math.max(0, from); i <= to; i++) R.live(i); };
  R.tape = (i, cut = false) => { P.live(P.last); P.show(i); slot.update({ state: M.motion.momentOf(P.s, P.tape(i)), live: P.s, frame, dt: DT, scale: 1, cut, replay: true, deadFor: 0, get: none }); return slot.slots; };
  // The aftermath the All-22 replay shows on its last frame.
  R.after = (deadFor, cut = false) => { const s = { ...P.live(P.last), result: { ...P.end.result } }; slot.update({ state: s, live: s, frame: { ...frame, pacedFall: true }, dt: DT, scale: 1, cut, replay: true, deadFor, get: none }); return slot.slots; };
  // The aftermath the broadcast angle shows.
  R.cast = (deadFor) => { const s = { ...P.live(P.last), result: { ...P.end.result } }; slot.update({ state: s, live: s, frame, dt: DT, scale: 1, replay: true, deadFor, get: none }); return slot.slots; };
  R.arm = () => slot.paceFall(P.live(P.last));
  R.read = () => M.fall.recordedFall({ contact: slot }, P.live(P.last), 1);
  return R;
}

const apart = (a, b) => Math.hypot(a[0] - b.x, a[1] - b.y);
const moved = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
// Where the carrier's and the tackler's hips are at `t`, read back.
function hipsAt(P, rec, t, what) {
  const all = rec.at(t), out = [];
  for (const id of [P.T.carrier, P.T.by]) {
    const e = all.get(id);
    assert.ok(fell(e), `${what}: ${id} is in the tackle at ${t.toFixed(3)}`);
    out.push(e.pose.p[1].slice());
  }
  return out;
}

// The struggle as it reads back, however it was reached: nothing before
// contact, up where they met, down on the spot at the whistle.
function onStruggle(P, rec, what) {
  const T = P.T, W = P.end.t;
  assert.ok(rec && rec.deadAt !== null, `${what}: the fall is known`);
  // The last frame of these tapes can read a step before the whistle.
  const late = Math.min(DT, W - P.tape(P.last).t);
  assert.ok(rec.deadAt >= W - late - 1e-4 && rec.deadAt <= W + 1e-4, `${what}: stamped at ${rec.deadAt.toFixed(3)}, whistle at ${W.toFixed(3)}`);
  assert.ok(rec.end > W + 2.5, `${what}: known whole`);
  assert.equal(rec.tracks.filter(fell).length, 0, `${what}: no second fall from the whistle`);
  for (const e of rec.at(T.t0 - DT).values()) assert.ok(!fell(e), `${what}: a fall before contact`);
  const [a] = hipsAt(P, rec, T.t0, what), [b, d] = hipsAt(P, rec, W, what);
  assert.ok(a[2] > 0.8 && apart(a, T.at) < 0.3, `${what}: begins standing where they met`);
  assert.ok(b[2] < 0.45 && d[2] < 0.7 && apart(b, T.spot) < 0.8, `${what}: down on the spot at the whistle`);
  const seen = [0.1, 0.5, 0.9, 1.5].flatMap((k) => hipsAt(P, rec, T.t0 + k * (T.t1 - T.t0), what));
  P.seen ??= seen;
  seen.forEach((p, i) => assert.ok(moved(p, P.seen[i]) < 0.02, `${what}: the same fall as any other way`));
}

function onTime(P, slot, what) {
  const rec = slot.recording, W = P.end.t;
  if (drawn) return onStruggle(P, rec, what);
  assert.ok(rec && rec.deadAt !== null, `${what}: the fall is recorded`);
  assert.ok(rec.deadAt >= W - 1e-4, `${what}: stamped at ${rec.deadAt.toFixed(3)}, whistle at ${W.toFixed(3)}`);
  assert.ok(rec.deadAt <= W + 3 * DT, `${what}: stamped late at ${rec.deadAt.toFixed(3)}, whistle at ${W.toFixed(3)}`);
  const tracks = rec.tracks.filter(fell);
  assert.equal(tracks.length, 2, `${what}: both men fall`);
  for (const tr of tracks) assert.ok(tr.from * DT >= W - 1e-4, `${what}: ${tr.id} falls from ${(tr.from * DT).toFixed(3)}`);
  const b = rec.at(rec.deadAt).get(P.hit.a).pose.p[1];
  assert.ok(Math.hypot(b[0] - P.hit.x, b[1] - P.hit.y) < 2.5, `${what}: the fall begins at the whistle's spot`);
}

// Nothing of the fall shows on the tape before the whistle, played
// through, looped, or scrubbed either way.
function cleanTape(P, R, what) {
  const look = (i, how, cut) => {
    const slots = R.tape(i, cut), t = P.tape(i).t, when = `${what}: at ${t.toFixed(2)} (${how})`;
    if (!drawn || t < P.T.t0 - 1e-4) { for (const x of slots.values()) assert.ok(!fell(x), `${when} ${x.id} in a ${x.kind}`); return; }
    const x = slots.get(P.T.carrier), c = P.s.byId[P.T.carrier];
    assert.ok(fell(x) && fell(slots.get(P.T.by)), `${when} both men are in the tackle`);
    assert.ok(apart(x.pose.p[1], c) < 1, `${when} the carrier is ${apart(x.pose.p[1], c).toFixed(2)} yd off his path`);
    if (cut) assert.ok(moved(x.pose.p[1], hipsAt(P, R.slot.recording, t, what)[0]) < 0.3, `${when} as read back`);
  };
  const stop = P.last - 1;
  if (drawn) {
    const from = P.steps.findIndex((x, i) => P.tape(i).t >= P.T.t0 - 1e-4);
    for (const i of [from - 1, from, (from + stop) >> 1, from - 1, stop]) look(i, "seek", true);
    for (let i = from - 3; i <= stop; i += 3) look(i, "through", i === from - 3);
    for (let i = stop; i > from - 3; i -= 3) look(i, "drag back");
  }
  for (let loop = 0; loop < 2; loop++) {
    for (let i = 0; i < stop; i += 7) look(i, `loop ${loop}`, !i);
    look(stop, `loop ${loop}`);
    R.after(0.5);
  }
  for (const k of [0.9, 0.1, 0.6, 0.3, 0.99, 0.5, 0]) look(Math.floor(stop * k), "seek", true);
  for (let i = stop; i > 0; i -= 5) look(i, "drag back");
  for (let i = 0; i < stop; i += 5) look(i, "drag on");
  assert.ok(fell(R.after(0.6, true).get(P.hit.a)), `${what}: the fall still plays after the whistle`);
}

// Seconds before the whistle at which live play was left.
const LEFT = [1.5, 0.5, 0.3, 0.22, 0.15, 0.1, 0.05, 2 * DT];

both("a play left before its whistle records its fall at the whistle when the replay opens", "a play left before its whistle shows its struggle from contact when the replay opens", () => {
  for (const [id, P] of Object.entries(plays)) {
    for (const left of LEFT) {
      const R = slotRig(P), at = P.last - Math.round(left * 60), what = `${id} left ${left.toFixed(2)} s early`;
      R.watch(at - 12, at);
      R.arm();
      R.after(0, true);
      onTime(P, R.slot, what);
      if (!drawn) assert.ok(R.slot.recording.end - P.end.t < 0.5, `${what}: still recorded a little at a time`);
      cleanTape(P, R, what);
    }
  }
});

both("a play never followed live records its fall at the whistle", "a play never followed live shows its struggle from contact", () => {
  for (const [id, P] of Object.entries(plays)) {
    const R = slotRig(P);
    R.arm();
    for (let i = 0; i < P.last; i += 20) R.tape(i, !i);
    R.after(0);
    onTime(P, R.slot, id);
    cleanTape(P, R, id);
  }
});

both("other readers of the fall find it at the whistle", "other readers of the fall find the struggle", () => {
  for (const [id, P] of Object.entries(plays)) for (const left of [1, 0.2, 0.05]) {
    const at = P.last - Math.round(left * 60);
    const ways = {
      read: (R) => assert.ok(R.read(), "read back"),
      cast: (R) => R.cast(0.1),
      field: (R) => R.live(P.last, DT, 0.1),
    };
    for (const [way, go] of Object.entries(ways)) {
      const R = slotRig(P), what = `${id} left ${left} s early, then ${way}`;
      R.watch(at - 6, at);
      R.arm();
      R.after(0, true);
      go(R);
      onTime(P, R.slot, what);
      cleanTape(P, R, what);
    }
  }
});

both("a long gap in live frames up to the whistle stamps the fall at the whistle", "a long gap in live frames up to the whistle leaves the struggle as it was", () => {
  for (const [id, P] of Object.entries(plays)) for (const left of [1.5, 0.6, 0.3, 0.2, 0.15, 7 * DT]) {
    const R = slotRig(P), at = P.last - Math.round(left * 60), what = `${id} gap of ${left.toFixed(2)} s`;
    R.watch(at - 12, at);
    assert.ok(fell(R.live(P.last, Math.min(0.1, left)).get(P.hit.a)), `${what}: shown on the frame that brings the whistle`);
    onTime(P, R.slot, what);
    // Straight on into a replay, which carries the fall through.
    R.tape(P.last, true);
    assert.ok(R.slot.recording.end > P.end.t + 2.5, `${what}: carried through`);
    onTime(P, R.slot, what);
    cleanTape(P, R, what);
  }
});

both("a replay opened before any frame showed the whistle has no early fall", "a replay opened before any frame showed the whistle has no fall before contact", () => {
  for (const [id, P] of Object.entries(plays)) {
    const R = slotRig(P);
    R.watch(P.last - 20, P.last - 6);
    const begun = (i) => drawn && P.tape(i).t >= P.T.t0 - 1e-4;
    for (let i = 0; i <= P.last; i += 9) {
      const slots = R.tape(i, !i);
      if (begun(i)) assert.ok(fell(slots.get(P.T.carrier)), id);
      else for (const x of slots.values()) assert.ok(!fell(x), id);
    }
    if (drawn) assert.ok(R.tape(P.last).get(P.T.carrier).pose.p[1][2] < 0.45, `${id}: down at the end of the tape`);
    else for (const x of R.tape(P.last).values()) assert.ok(!fell(x), id);
    R.arm();
    R.after(0, true);
    onTime(P, R.slot, id);
    cleanTape(P, R, id);
  }
});

// What row `j` of one recorded track holds, whatever else was recorded
// for that man on the same tick. The pose is good until the next read.
function rowOf(rec, tr, j) {
  const all = rec.tracks.splice(0, rec.tracks.length, tr), next = tr.next;
  try { return rec.at((tr.from + j) / 60).get(tr.id); } finally { rec.tracks.splice(0, 1, ...all); tr.next = next; }
}

// Plays the last moments live at `hz`, with the simulation stepping at
// 60 Hz underneath as snap-flow.js steps it. A frame falls `late` ticks
// after the whistle. Returns how many ticks after the whistle the fall
// was stamped (below 0: before it) and everything recorded.
function stamped(P, hz, late, frame) {
  const R = slotRig(P, frame), dt = 1 / hz, W = P.end.t, T0 = W + late * DT;
  let dead = null;
  for (let n = -Math.ceil(0.3 / dt); T0 + n * dt < W + 0.15; n++) {
    const T = T0 + n * dt, i = P.last + Math.floor((T - W) * 60 + 1e-6);
    if (dead === null && i < P.last) {
      const s = P.live(i);
      R.slot.update({ state: s, live: s, frame, ctx: { lead: Math.max(0, T - s.t) }, dt, scale: 1, deadFor: 0, replay: false, get: none });
      continue;
    }
    dead ??= T;
    assert.ok(fell(R.live(P.last, dt, T - dead).get(P.hit.a)), `${hz} Hz: shown at once`);
  }
  const rec = R.slot.recording;
  const all = rec.tracks.map((tr) => {
    const e = rowOf(rec, tr, tr.n - 1);
    return [tr.id, tr.kind, tr.from, tr.n, e.edit ? { ...e.edit } : [e.w, e.pose.yaw, ...e.pose.p.flat()]];
  });
  if (drawn) all.push(...[0.2, 0.6, 1].flatMap((k) => hipsAt(P, rec, P.T.t0 + k * (P.T.t1 - P.T.t0), `${hz} Hz`)));
  return { at: Math.round((rec.deadAt - W) * 60) || 0, all };
}

both("ordinary live frames at 30 Hz stamp the fall exactly as before", "ordinary live frames at 30 Hz stamp the struggle at the whistle", () => {
  // The fall is stamped on the director's next tick, a tick early when a
  // frame lands on the whistle. These ticks are what was stamped before
  // `onTime` existed.
  for (const [id, P] of Object.entries(plays)) for (const [late, at] of [[0, -1], [0.4, 0], [1, 0], [1.4, 1]]) {
    const mine = stamped(P, 30, late, FP);
    assert.equal(mine.at, drawn ? 0 : at, `${id}, frame ${late} ticks after the whistle`);
    assert.deepEqual(mine, stamped(P, 30, late, {}), `${id}, frame ${late} ticks after the whistle`);
  }
});

both("ordinary live frames at every other rate stamp the fall as before", "ordinary live frames at every other rate stamp the struggle at the whistle", () => {
  for (const id of ["give", "scramble"]) {
    const P = plays[id];
    // At 10 Hz a frame covers all the 0.1 s that main.js allows.
    assert.equal(stamped(P, 10, 0, FP).at, drawn ? 0 : -5, id);
    for (const hz of [10, 12, 20, 24, 45, 60, 144]) for (const late of [0, 0.4, 1]) {
      assert.deepEqual(stamped(P, hz, late, FP), stamped(P, hz, late, {}), `${id} at ${hz} Hz`);
    }
  }
});

// A whistle in the first half second, where a director joining late used
// to start from the snap.
function early(t, kind = "sack") {
  const man = (id, side, pos, x, y) => ({ id, side, pos, x, y, vx: 0, vy: 0, facing: side === "O" ? Math.PI / 2 : -Math.PI / 2 });
  const q = man("o_QB", "O", "QB", 26, 36), r = man("o_RB", "O", "RB", 24, 38), d = man("d_MLB", "D", "LB", kind === "sack" ? 26.3 : 24.3, kind === "sack" ? 36.8 : 38.8);
  const a = kind === "sack" ? q : r;
  return { phase: "dead", t, los: 40, togo: 10, qb: q, carrier: a.id, ball: { state: "carried" }, offense: [q, r], defense: [d], byId: { [q.id]: q, [r.id]: r, [d.id]: d }, result: { kind, by: d.id, yards: a.y - 40 } };
}

test("a whistle in the first half second is kept to as well", () => {
  for (const t of [0.1, 0.25, 0.4, 0.5]) for (const kind of ["sack", "run"]) {
    const s = early(t, kind), what = `${kind} at ${t}`;
    const check = (slot, how) => {
      const at = slot.recording.deadAt;
      assert.ok(at !== null && at >= t - 1e-4 && at <= t + 3 * DT, `${what}, ${how}: stamped at ${at}`);
      for (const tr of slot.recording.tracks.filter(fell)) assert.ok(tr.from * DT >= t - 1e-4);
    };
    if (t > 0.1) {
      const joined = contact();
      joined.update({ state: s, live: s, frame: FP, dt: DT, scale: 1, deadFor: 0, get: none });
      check(joined, "joined live");
    }

    const paced = contact();
    paced.paceFall(s);
    paced.update({ state: { ...s }, live: s, frame: { pacedFall: true }, dt: DT, scale: 1, cut: true, replay: true, deadFor: 0, get: none });
    check(paced, "paced");

    const behind = contact();
    Object.assign(s, { phase: "live", t: DT });
    behind.update({ state: s, live: s, frame: FP, dt: DT, scale: 1, deadFor: 0, get: none });
    Object.assign(s, { phase: "dead", t });
    behind.paceFall(s);
    behind.update({ state: { ...s }, live: s, frame: { pacedFall: true }, dt: DT, scale: 1, cut: true, replay: true, deadFor: 0, get: none });
    check(behind, "left behind");
  }
});

both("plays without a tackle record no fall, and other games keep their own timing", "plays without a tackle record no fall, and other games show the same struggle", () => {
  for (const result of [{ kind: "int", by: "d_MLB" }, { kind: "incomplete" }, { kind: "complete", oob: true }, { kind: "run", td: true }]) {
    const s = Object.assign(early(2), { result }), slot = contact();
    slot.paceFall(s);
    slot.update({ state: s, live: s, frame: FP, dt: DT, scale: 1, deadFor: 0, get: none });
    assert.ok(!slot.recording.tracks.some(fell), result.kind);
  }
  // Without First Person's frames the director stamps on its next tick, as ever.
  const P = plays.sack, R = slotRig(P, {});
  R.watch(P.last - 20, P.last - 6);
  R.live(P.last, 0.1);
  if (drawn) return onStruggle(P, R.slot.recording, "sack without First Person's frames");
  assert.ok(Math.abs(R.slot.recording.deadAt - (P.end.t - 5 * DT)) < 1e-6, `stamped at ${R.slot.recording.deadAt}`);
});

// ---- Through the players themselves, as the page drives them.
function coreRig(P) {
  const core = M.core.createCore({ ...env, contact: contact() }), ov = M.view.createStateOverlay();
  const app = { frames: P.frames, loopReplay: null, replay: null }, view = { mode: "helmet" };
  const page = M.page.createAftermath({ app, view, picture: () => ({ isNew: true, world: { world: { parts: { players: { core } } } } }), carryOn: { holds: () => false }, calm: () => false });
  const R = { core, app, view, now: 1, cut: true, d: null };
  R.draw = (dt) => {
    R.now += dt;
    const lp = app.loopReplay;
    let tape = null, st = P.s;
    if (lp) {
      const i = Math.floor(lp.i), f = i < P.last ? lp.i - i : 0;
      P.show(i);
      tape = { ...P.tape(i, lp.paused || lp.hold > 0), t: (i + 1 + f) * DT, fraction: f, paused: lp.paused };
      st = M.view.replayViewState(P.s, tape, ov);
    }
    page.frame(P.s, tape, dt);
    const f = { state: st, theme: env.theme, now: R.now, lead: 0, replay: !!lp, tape, cut: R.cut, scale: 1, steadyEye: true, eyes: view.mode === "helmet" ? P.s.qb.id : undefined };
    R.cut = false;
    return (R.d = core.update(f));
  };
  R.seek = (i) => { Object.assign(app.loopReplay, { i: Math.max(0, Math.min(P.last, i)), hold: 0 }); };
  R.step = (dt) => {
    const lp = app.loopReplay;
    if (!lp.paused) {
      if (lp.hold > 0) { if ((lp.hold -= dt) <= 0) R.seek(0); }
      else { lp.i += dt * 60 * lp.speed; if (lp.i >= P.last) Object.assign(lp, { i: P.last, hold: 0.55 }); }
    }
    return R.draw(dt);
  };
  // How far the carrier is drawn from where the tape has him.
  R.off = () => { const p = P.s.byId[P.hit.a], r = R.d.info.get(P.hit.a).root; return Math.hypot(r[0] - p.x, r[1] - p.y); };
  return R;
}

async function bodies() {
  if (env) return;
  const builds = M.core.describeBuilds({ receiver: await M.gltf.parseGlb(bytes("gfx/anim/assets/receiver_lod1.glb"), false) }, M.lib.parseLibrary(bytes("gfx/anim/locomotion/assets/locomotion.bin")));
  const theme = M.themes.resolveTheme({ playbook: "reid", seedKey: "jumps", kickoff: "day", weather: { kind: "clear" } });
  env = { clips: M.cap.parseClips(bytes("js/gameday/assets/mocap.bin")), theme, builds, layers: false };
}

both("skipping the run's film leaves the back on his path through loops and scrubbing", "skipping the run's film keeps the back on his path and his struggle from contact", async () => {
  await bodies();
  const P = plays.give, R = coreRig(P), dt = 1 / 20;
  const mesh = P.steps.findIndex((x) => x.run);
  assert.ok(mesh > 0);
  for (let i = mesh - 9; i <= mesh + 12; i += 3) { P.live(i); R.draw(dt); }
  // Skipped: the film runs out at once and the replay opens on its end.
  P.live(P.last);
  R.view.mode = "sky"; R.cut = true;
  R.app.loopReplay = { i: P.last, speed: 1, paused: false, hold: 1.1 };
  R.draw(dt);
  onTime(P, R.core.contact, "skipped film");
  const lp = R.app.loopReplay;
  let met = 0;
  const held = () => {
    const c = R.d.info.get(P.hit.a).contact, t = (Math.floor(lp.i) + 1) * DT;
    if (drawn && t >= P.T.t0 - 1e-4) { met++; assert.ok(fell(c), `the back is in no tackle at ${t.toFixed(2)}`); }
    else assert.ok(!fell(c), `the back is in a tackle at ${(lp.i * DT).toFixed(2)}`);
    assert.ok(R.off() < 1.2, `the back is ${R.off().toFixed(2)} yd off his path at ${(lp.i * DT).toFixed(2)}`);
  };
  let loops = 0, was = lp.i, falls = 0;
  for (let n = 0; n < 400 && loops < 3; n++) {
    R.step(dt);
    if (lp.i < was) loops++;
    was = lp.i;
    if (R.d.tape && lp.i < P.last - 1) held();
    else if (!R.d.tape && fell(R.d.info.get(P.hit.a).contact)) falls++;
  }
  assert.equal(loops, 3);
  if (drawn) assert.ok(met > 20, "the struggle plays before the end of each loop");
  assert.ok(falls > 20, "the fall plays off the end of each loop");
  lp.paused = true;
  for (const k of [0.8, 0.2, 0.5, 0.05, 0.95]) { R.seek(Math.floor(P.last * k)); R.step(dt); held(); }
  for (let i = P.last - 4; i > 10; i -= 8) { R.seek(i); R.step(dt); held(); }
  for (let i = 10; i < P.last - 4; i += 8) { R.seek(i); R.step(dt); held(); }
  lp.paused = false; lp.speed = 0.5; R.seek(P.last - 20); R.cut = true;
  while (lp.i < P.last - 1) { R.step(dt); if (lp.i < P.last - 1) held(); }
  assert.equal(R.core.contactError, null);
});

both("blocks carried across a short gap before the whistle do not hop", "blocks and the struggle carried across a short gap before the whistle do not hop", async () => {
  await bodies();
  // On this handoff a man let out of a block used to hop a yard.
  const P = simulate({ seed: 3 });
  for (const live of [false, true]) {
    const left = 14, R = coreRig(P), at = P.last - left, what = live ? "live" : "replay";
    R.view.mode = "sky";
    for (let i = at - 70; i <= at; i++) { P.live(i); R.draw(DT); }
    P.live(P.last);
    if (live) R.draw(DT);
    R.cut = true;
    R.app.loopReplay = { i: P.last, speed: 1, paused: false, hold: 0.3 };
    for (let i = 0; i < 5; i++) R.step(DT);
    onTime(P, R.core.contact, what);
    const rec = R.core.contact.recording, W = Math.round(rec.deadAt * 60);
    let seen = 0;
    for (const tr of rec.tracks) {
      if (tr.edit || fell(tr)) continue;
      for (let j = 1; j < tr.n; j++) {
        if (tr.from + j <= W - left || tr.from + j > W) continue;
        // How far his recorded ground spot moves in a tick.
        const A = rowOf(rec, tr, j - 1).pose.root.slice(), B = rowOf(rec, tr, j).pose.root, hop = Math.hypot(B[0] - A[0], B[1] - A[1]);
        seen++;
        assert.ok(hop < 0.25, `${what}: ${tr.id} (${tr.kind}) hops ${hop.toFixed(2)} yd`);
      }
    }
    assert.ok(seen > 20, `${what}: blocks run through the gap`);
    if (drawn) {
      // The two in the tackle are read back outside the tracks.
      for (let k = W - left + 1; k <= W; k++) {
        const A = hipsAt(P, rec, (k - 1) / 60, what), B = hipsAt(P, rec, k / 60, what);
        B.forEach((b, j) => assert.ok(moved(A[j], b) < 0.25, `${what}: ${j ? P.T.by : P.T.carrier} hops ${moved(A[j], b).toFixed(2)} yd in the tackle`));
      }
    }
  }
});
