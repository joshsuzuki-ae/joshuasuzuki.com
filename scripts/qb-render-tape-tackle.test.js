"use strict";

// Tackles drawn through the simulation's own struggle, from contact to the
// whistle (qb/gfx/anim/pairs/takedown/).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const qb = path.join(__dirname, "..", "qb");
const load = (file) => import(pathToFileURL(path.join(qb, file)).href);
const bytes = (file) => { const b = fs.readFileSync(path.join(qb, file)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
const DT = 1 / 60;
const dir = "gfx/anim/pairs/takedown/";

const M = {};
let env, contact, chosen;
test.before(async () => {
  const files = {
    core: "gfx/anim/core.js", cap: "js/gameday/captured.js", gltf: "gfx/anim/gltf.js", themes: "js/render/teams.js",
    lib: "gfx/anim/locomotion/library.js", plays: "../scripts/gfx-preview/plays.js", bundled: "gfx/anim/bundled.js",
    view: "fp/js/view.js", fall: "gfx/render/fall.js", read: dir + "read.js", plan: dir + "plan.js", pose: dir + "pose.js", sim: "js/sim/contact.js",
    engine: "js/sim/engine.js", past: dir + "past.js", after: "gfx/anim/aftermath.js", page: "fp/js/motion/aftermath.js", rec: "fp/js/motion/tape-recording.js",
  };
  await Promise.all(Object.entries(files).map(async ([k, f]) => (M[k] = await load(f))));
  const builds = M.core.describeBuilds({ receiver: await M.gltf.parseGlb(bytes("gfx/anim/assets/receiver_lod1.glb"), false) }, M.lib.parseLibrary(bytes("gfx/anim/locomotion/assets/locomotion.bin")));
  const theme = M.themes.resolveTheme({ playbook: "reid", seedKey: "tackle", kickoff: "day", weather: { kind: "clear" } });
  env = { clips: M.cap.parseClips(bytes("js/gameday/assets/mocap.bin")), theme, builds, layers: false };
  contact = await M.bundled.loadContact();
  // The "tackle" play, or the first other one that ends in a tackle.
  const order = [...M.plays.PLAYS].sort((a, b) => (b.id === "tackle") - (a.id === "tackle"));
  for (const P of order) {
    if (P.pick === "hold") continue;
    const T = snap(P).finish().state.tackle;
    if (T && T.carrier !== "o_QB" && T.carrier.startsWith("o_")) { chosen = { P, t0: T.t0 }; break; }
  }
  assert.ok(chosen, "some preview play ends in a tackle");
});

const snap = (P = chosen.P) => M.plays.createPlay(JSON.parse(fs.readFileSync(path.join(__dirname, `fixtures/first-snaps/${P.date}.json`), "utf8")), { ...P, pre: 0.05 });
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

// A made-up struggle for the poser alone.
function staged(kind, angle, { dur = 0.85, far = 2, helpers = [], seed = 7, scale = 1 } = {}) {
  const byId = { o_X: { id: "o_X", side: "O", pos: "WR" } };
  for (const id of ["d_A", "d_B", "d_C"]) byId[id] = { id, side: "D", pos: "CB" };
  const t0 = 3, bearing = Math.PI / 2 + angle;
  const spot = kind === "sack" ? { x: 20 - Math.cos(bearing) * far, y: 40 - Math.sin(bearing) * far } : { x: 20, y: 40 + far };
  const T = { t0, t1: t0 + dur, fallT: t0 + dur - 0.35, carrier: "o_X", by: "d_A", helpers, kind, angle, close: 5, at: { x: 20, y: 40 }, spot };
  const s = { byId, setup: { seed }, tackle: T, phase: "yac", physics: 2 };
  const R = M.read.readTackle(s);
  const P = M.plan.makePlan(R, { bearing, near: { d_B: bearing + 2, d_C: bearing - 2 } }, () => "receiver", scale);
  const pose = M.pose.createPoser(P);
  const at = (t) => {
    const u = Math.min(1, Math.max(0, t / P.total)), e = 1 - (1 - u) ** 2;
    return pose(t0 + t, (20 + (spot.x - 20) * e) / scale, (40 + (spot.y - 40) * e) / scale).map((Q) => Q.p.map((p) => p.slice()));
  };
  return { s, T, R, P, at };
}

test("the record is read defensively and only where it applies", () => {
  const { s, T } = staged("wrap", 0.5);
  const { tackleOf, readTackle } = M.read;
  assert.equal(tackleOf(s), T);
  assert.equal(tackleOf({ ...s, tackle: null }), null);
  assert.equal(tackleOf({ ...s, physics: 1 }), null, "old movement keeps the old fall");
  const back = { ...T, carrier: "d_B", by: "o_X" };
  assert.equal(tackleOf({ ...s, tackle: back }), back, "a return after an interception is covered");
  assert.equal(readTackle({ ...s, tackle: back }).up, -1);
  assert.equal(tackleOf({ ...s, tackle: { ...back, spot: { x: 20, y: -1 } } }), null, "over the goal line he runs for");
  assert.equal(tackleOf({ ...s, tackle: { ...T, spot: { x: 20, y: 101 } } }), null);
  assert.ok(M.read.drawnEarly(s) && M.read.drawnEarly({ ...s, tackle: back }));
  for (const q of [null, {}, { ...s, tackle: null }, { ...s, physics: 1 }, { ...s, tackle: { ...T, by: "nobody" } }]) assert.equal(M.read.drawnEarly(q), false);
  assert.equal(tackleOf({ ...s, tackle: { ...T, t0: NaN } }), null);
  // A run's result is known before contact; it changes nothing.
  assert.equal(tackleOf({ ...s, result: { kind: "run" } }), T);
  const R = readTackle({ ...s, tackle: { t0: 2, carrier: "o_X", by: "d_A", helpers: ["d_B", "d_B"] } });
  assert.equal(R.kind, "wrap");
  assert.ok(R.t1 > R.fallT && R.fallT >= R.t0);
  assert.deepEqual(R.helpers.map((h) => h.id), ["d_B"]);
  assert.equal(readTackle({ ...s, tackle: { ...T, helpers: [{ id: "nobody" }] } }).helpers.length, 0);
});

test("every kind goes down with the clock, smoothly, and rests on the turf", () => {
  const seen = [];
  for (const [kind, angle, o] of [["wrap", 0.4], ["wrap", 1.6], ["drag", 3, { dur: 1.1, far: 3 }], ["dive", 0.3, { dur: 1 }], ["dive", -2.8, { dur: 1 }],
    ["hit", 0.1, { dur: 0.6, far: 1.2 }], ["gang", -1, { helpers: [{ id: "d_B", t: 3.05 }, { id: "d_C", t: 3.5 }] }], ["sack", 1.5, { dur: 0.45, far: 0.4 }], ["sack", -1.5, { dur: 0.68, far: 0.8 }]]) {
    const { P, at } = staged(kind, angle, o);
    assert.ok(at(0)[0][1][2] > 0.85, `${kind}: up at contact`);
    assert.ok(at(P.total)[0][1][2] < 0.4, `${kind}: down at the whistle`);
    let a = null, b = null, worst = 0;
    for (let t = 0; t <= P.end - P.t0; t += DT) {
      const c = at(t);
      c.forEach((Q, j) => {
        if (P.t0 + t < P.men[j].from + 0.05) return;
        for (const i of [1, 6, 9, 10, 13, 14, 19, 20, 23, 24]) {
          assert.ok(Q[i].every(Number.isFinite) && Q[i][2] > -0.12, `${kind}: joint ${i} at ${Q[i][2]}`);
          if (a && b) worst = Math.max(worst, Math.hypot(...[0, 1, 2].map((k) => Q[i][k] - 2 * b[j][i][k] + a[j][i][k])));
        }
      });
      a = b; b = c;
    }
    assert.ok(worst < 0.15, `${kind}: no jumps (${worst})`);
    assert.ok(b[1][1][2] < 0.5, `${kind}: the tackler is down too`);
    assert.ok(Math.hypot(b[0][1][0] - P.spot[0], b[0][1][1] - P.spot[1]) < 0.5, `${kind}: on the spot`);
    assert.ok(Math.hypot(b[0][1][0] - b[1][1][0], b[0][1][1] - b[1][1][1]) < 1.3, `${kind}: together`);
    assert.deepEqual(at(0.3), at(0.3));
    seen.push(at(0.25)[1][4].map((v, k) => v - at(0.25)[0][1][k]));
  }
  assert.ok(dist(seen[0], seen[3]) > 0.1, "a dive and a wrap differ");
});

test("feet on the ground stay put through the struggle", () => {
  for (const [kind, angle, o] of [["wrap", 0.5, { dur: 1.1, far: 2.5 }], ["drag", 3, { dur: 1.2, far: 3 }], ["gang", 1, { dur: 1, far: 1.5 }]]) {
    const { P, at } = staged(kind, angle, o);
    let was = at(0), run = [0, 0, 0, 0], worst = 0, down = 0;
    for (let t = DT; t < P.drive; t += DT) {
      const now = at(t);
      [[0, 15], [0, 25], [1, 15], [1, 25]].forEach(([j, i], n) => {
        if (now[j][i][2] > 0.05 || was[j][i][2] > 0.05) { run[n] = 0; return; }
        down++; run[n] += dist(now[j][i], was[j][i]); worst = Math.max(worst, run[n]);
      });
      was = now;
    }
    assert.ok(down > 10, `${kind}: feet touch the ground`);
    assert.ok(worst < 0.25, `${kind}: a planted foot slides ${worst}`);
  }
});

test("a runner stopped short goes down smoothly onto the spot", () => {
  const run = (kind, angle, far, dur, seed) => {
    const { s, T } = staged(kind, angle, { dur, far, seed });
    const R = M.read.readTackle({ ...s, tackle: { ...T, hit: { cvx: 0, cvy: 7, dvx: 0, dvy: 3, facing: Math.PI / 2 } } });
    return M.plan.makePlan(R, { bearing: Math.PI / 2 + angle, near: {}, way: M.past.coastPath(R.at, R.spot, 0, 7, dur) }, () => "receiver");
  };
  assert.equal(run("wrap", 1.5, 3, 0.8, 7).checked, 0, "carried on as usual, nothing changes");
  for (const [kind, angle, dur] of [["wrap", 1.5, 0.75], ["wrap", -1.2, 0.7], ["gang", 1, 0.8], ["drag", 3, 1.2]]) for (const seed of [3, 7, 11]) {
    const P = run(kind, angle, 0.8, dur, seed), pose = M.pose.createPoser(P);
    assert.equal(P.checked, 1);
    let a = null, b = null, worst = 0;
    for (let t = 0; t <= P.end - P.t0; t += DT) {
      const c = pose(P.t0 + t, ...P.way(Math.min(1, t / P.total)))[0].p.map((p) => p.slice());
      if (a) for (const i of [13, 14, 23, 24]) worst = Math.max(worst, Math.hypot(...[0, 1, 2].map((k) => c[i][k] - 2 * b[i][k] + a[i][k] - (c[1][k] - 2 * b[1][k] + a[1][k]))));
      a = b; b = c;
    }
    assert.ok(worst < 0.15, `${kind} ${seed}: legs jump ${worst}`);
    assert.ok(b[1][2] < 0.4 && Math.hypot(b[1][0] - P.spot[0], b[1][1] - P.spot[1]) < 0.3, `${kind} ${seed}: down on the spot`);
  }
});

test("one more man joining, or a wrap turning into a gang, moves nobody", () => {
  const one = staged("wrap", 0.6), two = staged("wrap", 0.6, { helpers: [{ id: "d_B", t: 3.2 }] });
  assert.ok(M.read.sameLayout(one.R, two.R));
  assert.ok(M.read.sameLayout(one.R, { ...two.R, kind: "gang" }));
  assert.ok(!M.read.sameLayout(one.R, { ...two.R, kind: "hit" }));
  assert.deepEqual(one.at(0.15)[1], two.at(0.15)[1]);
  assert.deepEqual(one.at(1.2)[1], two.at(1.2)[1]);
  // Seen only at its end, a wrap that became a gang is laid out as a wrap.
  for (const crowd of M.read.STRAIGHT ? [0, 2] : []) {
    const men = [{ id: "o_X", side: "O", x: 20, y: 40, vx: 0, vy: 5 }];
    for (let i = 0; i < 3; i++) men.push({ id: "d_" + i, side: "D", x: 20.6 + i * 0.1, y: 40.5 + (i && !crowd ? 10 : 0), vx: 0, vy: 3 });
    const s = { t: 3, setup: { seed: 11 }, byId: Object.fromEntries(men.map((m) => [m.id, m])), offense: men.slice(0, 1), defense: men.slice(1) };
    const T = M.sim.startTackle(s, men[0], men[1], {});
    const began = T.kind;
    T.helpers.push({ id: "d_1", t: 3.1 }, { id: "d_2", t: 3.2 }); T.kind = "gang";
    assert.equal(began, crowd ? "gang" : "wrap");
    assert.equal(M.read.readTackle(s).kind, began);
  }
  // Every figure size shows the same tackle.
  assert.equal(staged("wrap", 0.6, { scale: 1.75 }).P.F, one.P.F);
});

// Plays the chosen snap live from just before contact.
function live({ scale = 1, fps = 60, strip = false, play = snap(), from = chosen.t0, layers = false, more = {}, each = null } = {}) {
  const s = play.state, core = M.core.createCore({ ...env, layers, contact: contact() });
  for (let n = 0; s.t < from - 0.3 && s.phase !== "dead" && n < 3600; n++) play.tick();
  const dt = 1 / fps, seen = new Map();
  let now = 1, acc = 0, dead = 0, d, i = 0, kept = null;
  for (let n = 0; dead < 0.5 && n < 10 * fps; n++) {
    now += dt; acc += dt;
    if (kept) s.tackle = kept;
    while (acc > DT - 1e-9) { acc -= DT; if (s.phase === "dead") dead += DT; else play.tick(); }
    if (strip) { kept = s.tackle; s.tackle = null; }
    d = core.update({ state: s, theme: env.theme, now, lead: 0, cut: i++ === 0, scale, ...more });
    assert.equal(core.contactError, null);
    if (each) each(s, d, dead);
    if (s.tackle && s.phase !== "dead") seen.set(play.frames.length - 1, d.info.get(s.tackle.carrier).head.slice());
  }
  assert.ok(dead >= 0.5, "the play ends");
  return { play, s, core, d, seen, now };
}

function replayAt(play, core, i, now, more = {}) {
  play.show(i);
  const tape = { t: (i + 1) * DT, step: i, fraction: 0, phase: ["live", "air", "yac", "dead"][play.frames[i].at(-1)], holding: false, paused: false };
  M.rec.withRecording(tape, play.state, play.frames);
  return core.update({ state: M.view.replayViewState(play.state, tape, M.view.createStateOverlay()), theme: env.theme, now, lead: 0, replay: true, tape, cut: true, ...more });
}

test("live, replayed, scrubbed and skipped, it is the same tackle", () => {
  const L = live(), T = L.s.tackle, was = JSON.stringify(T);
  const mid = Math.round(((T.t0 + T.t1) / 2 + 0.1) * 60) - 1;
  assert.equal(L.d.info.get(T.carrier).contact.kind, "tackle");
  assert.ok(L.d.info.get(T.carrier).head[2] < 0.9, "down after the whistle");
  assert.ok(M.fall.recordedFall(L.core, L.s, 1), "the fall is there for other readers");

  const fresh = M.core.createCore({ ...env, contact: contact() });
  for (const core of [L.core, fresh]) {
    const d = replayAt(L.play, core, mid, L.now + 1);
    const head = d.info.get(T.carrier).head.slice();
    assert.ok(dist(head, L.seen.get(mid)) < 0.15, `replay matches live (${dist(head, L.seen.get(mid))})`);
    replayAt(L.play, core, mid - 40, L.now + 1.1);
    const again = replayAt(L.play, core, mid, L.now + 1.2);
    assert.ok(dist(again.info.get(T.carrier).head, head) < 0.02, "scrubbing back lands on the same pose");
    assert.equal(core.contactError, null);
  }
  assert.equal(JSON.stringify(T), was, "the record is left alone");
  // A bystander guessed to have made the tackle stays on his feet.
  const other = L.s.defense.find((d) => d.id !== T.by).id;
  const after = fresh.update({ state: L.s, theme: env.theme, now: L.now + 2, lead: 0, cut: true, contactReplay: true, fallers: new Set([T.carrier, other]), deadFor: 0.5 });
  assert.deepEqual([...after.ctx.fallers], [T.carrier, T.by]);
});

test("enlarged figures at a low frame rate go down the same way", () => {
  const L = live({ scale: 1.75, fps: 20 }), T = L.s.tackle;
  assert.ok(L.d.info.get(T.carrier).head[2] / 1.75 < 0.9);
  assert.equal(L.d.info.get(T.by).contact.kind, "tackle");
});

test("without a struggle the old fall begins at the whistle", () => {
  const L = live({ strip: true });
  const c = L.d.info.get(L.s.carrier).contact;
  assert.ok(c && c.kind === "tackle" && !/takedown/.test(c.clip || ""));
});

// A snap in which `act(s)` may step in before each tick.
function steered(P, act) {
  const play = snap(P), tick = play.tick;
  play.tick = function () { if (play.state.phase !== "presnap") act(play.state); return tick.call(play); };
  return play;
}
const nearest = (list, c) => list.filter((p) => p !== c && !(p.down > 0)).sort((a, b) => Math.hypot(a.x - c.x, a.y - c.y) - Math.hypot(b.x - c.x, b.y - c.y))[0];
const pageOf = (core, mode = "sky", app = {}) => ({ app, view: { mode }, picture: () => ({ isNew: !!core, world: { world: { parts: { players: { core } } } } }), calm: () => false });

test("a return after an interception ends in the same tackle, live and in the aftermath", () => {
  // The ball changes hands in the air, so that this holds however plays are tuned.
  const make = () => steered({ ...chosen.P, pick: "hold" }, (s) => {
    if (s.phase !== "live" || s.t < 1.5) return;
    const c = s.defense.find((d) => d.y - s.los > 8 && d.y > 10) || s.defense.at(-1), by = nearest(s.offense, c);
    Object.assign(s, { phase: "yac", carrier: c.id, catchPoint: { x: c.x, y: c.y }, catchKind: "int", yacStart: s.t });
    s.ball.state = "carried";
    Object.assign(c, { vx: 0, vy: -5 });
    Object.assign(by, { x: c.x + 0.7, y: c.y - 0.5, vx: -2, vy: 2 });
    M.sim.startTackle(s, c, by, { kind: "int", by: c.id, turnover: true, returnTo: c.y });
  });
  const L = live({ play: make(), from: 1.5 }), T = L.s.tackle;
  assert.equal(L.s.result.kind, "int");
  for (const id of [T.carrier, T.by]) {
    assert.equal(L.d.info.get(id).contact.kind, "tackle");
    assert.ok(L.d.info.get(id).head[2] < 1, `${id} is down`);
  }
  const mid = Math.round((T.t1 - 0.1) * 60);
  const fresh = M.core.createCore({ ...env, contact: contact() });
  assert.ok(dist(replayAt(L.play, fresh, mid, 5).info.get(T.carrier).head, L.seen.get(mid)) < 0.15);

  const last = L.play.frames.length - 1;
  L.play.show(last);
  assert.ok(M.after.falls(L.s));
  assert.ok(!M.after.falls({ ...L.s, tackle: null }), "without a struggle an interception ends as before");
  const app = { frames: L.play.frames, loopReplay: { i: last, hold: 0.5, speed: 1, paused: false }, replay: null };
  const core = M.core.createCore({ ...env, contact: contact() });
  M.page.createAftermath(pageOf(core, "sky", app)).frame(L.s, { step: last }, DT);
  assert.ok(app.loopReplay.hold > 0.5, "the replay holds for it");
  const d = replayAt(L.play, core, last, 6, { tape: { t: (last + 1) * DT, step: last, fraction: 0, phase: "dead", holding: true, paused: false } });
  assert.ok(core.aftermath.shown >= 0);
  assert.ok(d.info.get(T.carrier).head[2] < 1, "down in the aftermath");
});

test("game flow can ask whether the picture draws the fall early", () => {
  const s = snap().finish().state, core = M.core.createCore({ ...env, contact: contact() });
  assert.ok(core.aftermath.drawnEarly(s));
  assert.ok(!M.core.createCore({ ...env, contact: null }).aftermath.drawnEarly(s), "not without contact");
  const game = pageOf(core), A = M.page.createAftermath(game);
  assert.ok(A.drawnEarly(s) && M.page.drawnEarly(s));
  const sack = { ...s, result: { kind: "sack" }, tackle: { ...s.tackle, kind: "sack" } };
  assert.ok(A.drawnEarly(sack));
  game.view.mode = "helmet";
  assert.ok(A.drawnEarly(s));
  assert.ok(A.drawnEarly(sack), "a sack seen from the helmet falls before the whistle too");
  M.page.createAftermath(pageOf(null));
  assert.equal(M.page.drawnEarly(s), false, "not with the earlier renderer");
});

test("tackled on a scramble, the eye in his helmet goes down before the whistle", () => {
  const make = () => steered({ ...chosen.P, pick: "hold" }, (s) => {
    s.setup.scramble = true;
    if (s.phase !== "live" || s.tackle) return;
    if (!s.qbRunner && s.t > s.drop.setTime + 0.1) M.engine.command(s, { type: "run", decidedAt: s.t });
    if (s.qbRunner && s.qb.y > s.los + 2) {
      const by = nearest(s.defense, s.qb);
      Object.assign(by, { x: s.qb.x + 0.5, y: s.qb.y + 0.9, vx: 0, vy: -3 });
      M.sim.startTackle(s, s.qb, by, { kind: "scramble", catcher: s.qb.id, yards: s.qb.y - s.los, by: by.id });
    }
  });
  const T0 = make().finish().state.tackle;
  assert.ok(T0 && T0.carrier === "o_QB" && T0.kind !== "sack");
  let high = 0, low = 0, was = null, jump = 0, took = null;
  const L = live({ play: make(), from: T0.t0, layers: ["takedown"], more: { eyes: "o_QB", steadyEye: true }, each(s, d) {
    const e = d.info.get("o_QB").eye;
    if (!s.tackle) { high = e[2]; was = e.slice(); return; }
    if (was) jump = Math.max(jump, dist(e, was));
    was = e.slice();
    if (s.phase === "dead" && !low) { low = e[2]; took = d.info.get(s.tackle.by); }
  } });
  assert.deepEqual(L.core.layerErrors, []);
  assert.ok(high > 1.5 && low < 0.7, `eye from ${high} to ${low}`);
  assert.ok(jump < 0.25, `no jump (${jump})`);
  assert.ok(took.contact && took.contact.kind === "tackle" && took.head[2] < 1.1, "the tackler goes down with him");
  // A held frame stays still.
  const f = { state: L.s, theme: env.theme, now: L.now, lead: 0, cut: false, scale: 1, eyes: "o_QB", steadyEye: true };
  const a = L.core.update(f).info.get("o_QB").eye.slice();
  assert.ok(dist(a, L.core.update(f).info.get("o_QB").eye) < 1e-6);
  // Replayed from his helmet, whose camera stays up, the tackler drives on
  // from where that camera stood him.
  const T = L.s.tackle, i = Math.round((T.t1 - 0.1) * 60), by = L.s.byId[T.by];
  const seen = (now, more) => {
    L.play.show(i);
    const x = L.s.qb.x + 1.7, y = L.s.qb.y;
    Object.assign(by, { x, y });
    const tape = M.rec.withRecording({ t: (i + 1) * DT, step: i, fraction: 0, phase: "live", holding: false, paused: false }, L.s, L.play.frames);
    L.core.update({ state: M.view.replayViewState(L.s, tape, M.view.createStateOverlay()), theme: env.theme, now, lead: 0, replay: true, tape, cut: true, ...more });
    const b = L.core.contact.bodies.get(T.by);
    return { off: Math.hypot(b.x - x, b.y - y), head: b.head.slice(), ahead: b.head[0] - b.x };
  };
  const lens = { eyes: "o_QB", steadyEye: true, hide: new Set(["o_QB"]) }, inLens = seen(L.now + 1, lens);
  assert.ok(inLens.off < 0.6 && inLens.head[2] > 1.2 && inLens.ahead < -0.1, `off the lens, facing it (${inLens.off}, ${inLens.head[2]}, ${inLens.ahead})`);
  const outside = seen(L.now + 2, {});
  assert.ok(outside.off > 0.8 && outside.head[2] < 1.2, "seen from outside he goes down on the carrier");
  assert.ok(dist(seen(L.now + 3, lens).head, inLens.head) < 0.02);
});

test("the speeds recorded at contact place the tackle however it is reached", () => {
  const { s, T } = staged("sack", 1.5, { dur: 0.6, far: 0.6 });
  const R = M.read.readTackle({ ...s, tackle: { ...T, hit: { cvx: 0, cvy: -2, dvx: 0, dvy: 0, facing: 1.2 } } });
  const P = M.plan.makePlan(R, { bearing: 0, near: {} }, () => "receiver");
  assert.ok(Math.abs(P.head - 1.2) < 1e-9, "a sacked quarterback keeps his facing");
  assert.equal(M.read.readTackle({ ...s, tackle: { ...T, hit: { cvx: NaN } } }).hit, null);
  const way = M.past.coastPath([0, 40], [1, 43], 2, 6, 1);
  assert.ok(Math.hypot(...way(0).map((v, i) => v - [0, 40][i])) < 1e-9);
  assert.deepEqual(way(1), [1, 43]);
  assert.ok(Math.abs(way(0.01)[1] - 40.06) < 0.01, "he sets off at the speed he had");

  const hit = (s) => { const T = s.tackle; if (T && !T.hit) { const c = s.byId[T.carrier]; T.hit = { cvx: c.vx, cvy: c.vy, dvx: 0, dvy: 0, facing: c.facing }; } };
  const play = snap(), tick = play.tick;
  play.tick = function () { tick.call(play); hit(play.state); };
  const L = live({ play }), E = L.s.tackle, mid = Math.round((E.t1 - 0.1) * 60);
  const fresh = M.core.createCore({ ...env, contact: contact() });
  const headOf = (core) => { replayAt(L.play, core, mid, L.now + 1); return core.contact.bodies.get(E.by).head.slice(); };
  assert.ok(dist(headOf(fresh), headOf(L.core)) < 0.05);
});

test("a struggle lengthened just after contact is followed without a jump", () => {
  const { T } = staged("hit", 0.1, { dur: 0.5, far: 1 });
  const M0 = {};
  assert.equal(M.read.markOf(T, M0), false);
  assert.equal(M.read.markOf(T, M0), true);
  assert.equal(M.read.markOf(Object.assign(T, { fall: "back" }), M0), false, "a changed landing is read again");
  // Seen on the step of contact, the record reads as the next step leaves it.
  const men = [{ id: "o_X", side: "O", x: 20, y: 40, vx: 0, vy: 8, facing: Math.PI / 2 }, { id: "d_A", side: "D", x: 20, y: 41, vx: 0, vy: -4 }];
  const sim = { t: 3, setup: { seed: 5 }, byId: Object.fromEntries(men.map((p) => [p.id, p])), offense: men.slice(0, 1), defense: men.slice(1) };
  if (!M.read.STRAIGHT) {
    const K = M.sim.startTackle(sim, men[0], men[1], true);
    Object.assign(K, { t1: 3.5, fallT: 3.2, fall: "forward", spot: { x: 20, y: 39 } });
    const early = M.read.readTackle(sim);
    assert.ok(early.t1 > 3.9 && early.lands === "back");
    assert.equal(K.t1, 3.5, "the record is left alone");
    sim.struggle.ready = true;
    Object.assign(K, { t1: 3.95, fallT: 3.65, fall: "back" });
    assert.ok(M.read.sameLayout(early, M.read.readTackle(sim)));
  }
  // Lengthened some other way, the bodies ease over to the new plan.
  let moved = false, was = null, jump = 0, end = 0;
  const play = steered(chosen.P, (q) => {
    const K = q.tackle;
    if (!K || moved || q.t < K.t0 - 1e-6) return;
    moved = true; end = K.t1 += 0.4; K.fallT += 0.4; K.fall = K.fall === "back" ? "forward" : "back";
  });
  const L = live({ play, each(q, d) {
    if (!q.tackle || q.phase === "dead") return;
    const h = d.info.get(q.tackle.carrier).head.slice();
    if (was) jump = Math.max(jump, dist(h, was));
    was = h;
  } });
  assert.ok(moved && jump < 0.35, `no jump (${jump})`);
  const mid = Math.round((end - 0.15) * 60), fresh = M.core.createCore({ ...env, contact: contact() });
  assert.ok(dist(replayAt(L.play, fresh, mid, 5).info.get(L.s.tackle.carrier).head, L.seen.get(mid)) < 0.15);
});

test("a layout asked for again is reused, and one spread over frames is the same", () => {
  const helpers = [{ id: "d_B", t: 3.2 }, { id: "d_C", t: 3.5 }];
  const { R, P } = staged("gang", 0.8, { helpers, seed: 21 });
  const plan = (Q = R) => M.plan.makePlan(Q, { bearing: Math.PI / 2 + 0.8, near: { d_B: Math.PI / 2 + 2.8, d_C: Math.PI / 2 - 1.2 } }, () => "receiver");
  const look = (pose, t) => pose(3 + t, 20, 41).map((Q, i) => (3 + t >= P.men[i].from ? Q.p.map((p) => p.slice()) : null));
  const whole = M.pose.createPoser(plan());
  const spread = M.pose.createPoser(plan(), { keep: true, now: 3 });
  assert.equal(spread.fix.length, 2, "men yet to join wait");
  assert.deepEqual(look(spread, 0.1), look(whole, 0.1));
  assert.equal(spread.ahead(), true);
  assert.equal(spread.ahead(), false);
  for (const t of [0.3, 0.6, 1.4]) assert.deepEqual(look(spread, t), look(whole, t));
  const again = M.pose.createPoser(plan(), { keep: true, now: 3 });
  assert.equal(again.fix[3], spread.fix[3], "the same layout is reused");
  // Another man joining in that place leaves the first layout alone.
  const other = M.pose.createPoser(plan({ ...R, helpers: [{ id: "d_C", t: 3.3 }] }), { keep: true });
  assert.equal(other.fix[1], spread.fix[1]);
  assert.notEqual(other.fix[2], spread.fix[2]);
  assert.deepEqual(look(spread, 0.6), look(whole, 0.6));
  assert.notEqual(M.pose.createPoser(plan({ ...R, seed: 5 }), { keep: true }).fix[0], spread.fix[0]);
  // A very long struggle is laid out too.
  const long = staged("drag", 3, { dur: 4, far: 8, helpers });
  assert.ok(long.at(long.P.total)[0][1][2] < 0.4 && long.at(2)[1].every((p) => p.every(Number.isFinite)));
  assert.ok([...M.pose.rehearse(plan())].length > 10, "the trial runs come in small pieces");
});
