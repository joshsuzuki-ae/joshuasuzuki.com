"use strict";

// A lineman the game turns more than half way round during his get-off
// keeps to the side he was turning to (qb/gfx/anim/layers/stance.js).
// Where a give waits for the mesh (s.rpoRun.asked), his get-off is over by
// then. The first test watches the whole line from the handoff on: out of
// their pass sets the linemen turn smoothly and none of them spins round
// through the backfield (qb/js/gameday/option-mesh.js and
// qb/gfx/anim/layers/runblock.js).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const qb = path.join(__dirname, "..", "qb");
const load = (file) => import(pathToFileURL(path.join(qb, file)).href);
const bytes = (file) => { const b = fs.readFileSync(path.join(qb, file)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
const DT = 1 / 60, UP = Math.PI / 2;
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

let M, env, sk, B;
test.before(async () => {
  const files = { core: "gfx/anim/core.js", cap: "js/gameday/captured.js", gltf: "gfx/anim/gltf.js", themes: "js/render/teams.js", lib: "gfx/anim/locomotion/library.js",
    engine: "js/sim/engine.js", game: "js/sim/game.js", knobs: "js/sim/knobs.js", film: "js/sim/run-film.js", skel: "gfx/anim/skeleton.js", intent: "gfx/anim/intent.js",
    stance: "gfx/anim/layers/stance.js", body: "gfx/anim/layers/stance/body.js", roles: "gfx/anim/layers/stance/roles.js", getoff: "gfx/anim/layers/stance/getoff.js", mesh: "js/gameday/option-mesh.js" };
  M = Object.fromEntries(await Promise.all(Object.entries(files).map(async ([k, f]) => [k, await load(f)])));
  env = {
    clips: M.cap.parseClips(bytes("js/gameday/assets/mocap.bin")),
    theme: M.themes.resolveTheme({ playbook: "reid", seedKey: "turn", kickoff: "day", weather: { kind: "clear" } }),
    builds: M.core.describeBuilds({ receiver: await M.gltf.parseGlb(bytes("gfx/anim/assets/receiver_lod1.glb"), false) }, M.lib.parseLibrary(bytes("gfx/anim/locomotion/assets/locomotion.bin"))),
  };
  sk = env.builds.receiver.sk; B = M.body.bodyOf(sk);
});

// Which way the hips face on the field.
const heading = (fk, face) => { const g = fk.gp; return face + Math.atan2(-(g[38] - g[68]), g[36] - g[66]); };

// Gives on which a spare lineman has to come round his man, and when the
// handoff is pressed. `runType` and `runSide`, when given, name the run
// handed off.
const GIVES = [
  { date: "2027-01-07", book: "reid", at: 0.4 },
  { date: "2027-01-18", book: "reid", at: 0.4, runType: "insideZone", runSide: -1 },
];

// How each lineman's hips, and the way the game faces him, turn over the
// 0.7 s after the handoff.
function lineAfterGive(G) {
  const E = M.engine, day = JSON.parse(fs.readFileSync(path.join(__dirname, `fixtures/first-snaps/${G.date}.json`), "utf8")), b = day.books[G.book], sc = b.scenarios[0];
  const game = M.game.createGame("daily", M.knobs.KNOBS, { dateKey: day.date, playbook: G.book, snapOptions: { protectionCalls: true, scramble: true, fullCall: true, playerEyes: true }, prebuilt: { scenarios: b.scenarios, weather: b.weather } });
  const run = G.runType ? { runType: G.runType, runSide: G.runSide } : {};
  const s = E.createSnap({ ...M.game.snapSetup(game, sc), playClock: 20, ...run });
  s.analysis = sc.analysis;
  E.command(s, { type: "set" });
  assert.ok(s.drop.rpo, "the snap is an RPO");
  const core = M.core.createCore(env);
  let now = 1, n = 0, line = new Map();
  const draw = (cut = false) => { now += E.DT; return core.update({ state: s, theme: env.theme, now, lead: 0, cut }); };
  draw(true);
  while (s.phase === "presnap" && n < 900) { if (n++ % 27 === 20) E.command(s, { type: "hut" }); E.step(s, E.DT); if (n % 6 === 0 || s.phase !== "presnap") draw(); }
  const watch = () => {
    for (const m of draw().men) {
      if (m.it.p.pos !== "OL") continue;
      const h = heading(m.fk, m.frame.face), g = m.it.pose.face;
      let w = line.get(m.id);
      if (!w) line.set(m.id, (w = { h, g, total: 0, worst: 0, back: 0, game: 0, gameBack: 0 }));
      const d = wrap(h - w.h);
      w.worst = Math.max(w.worst, Math.abs(d)); w.total += d; w.game += wrap(g - w.g);
      w.back = Math.max(w.back, Math.abs(wrap(h - UP))); w.gameBack = Math.max(w.gameBack, Math.abs(wrap(g - UP)));
      w.h = h; w.g = g;
    }
  };
  while (s.phase === "live" && s.t < G.at - 1e-6) { E.step(s, E.DT); draw(); }
  assert.ok(E.command(s, { type: "give" }));
  // A give pressed early waits for the mesh. The line is watched from the
  // frame before the handoff.
  for (let k = 0; k < 600 && s.phase === "live" && !s.qbPulled; k++) {
    E.step(s, E.DT);
    if (s.phase === "live") { line = new Map(); watch(); }
  }
  s.runAwaitingFilm = false;
  const film = M.film.createRunFilm(s);
  assert.ok(film, "the ball is handed off");
  const until = s.t + 0.7;
  for (let k = 0; k < 600 && s.t < until; k++) { film.step(E.DT); watch(); }
  assert.deepEqual(core.layerErrors, []);
  return line;
}

test("linemen turn smoothly after an RPO give and none of them spins", () => {
  for (const G of GIVES) {
    const line = lineAfterGive(G);
    assert.equal(line.size, 5);
    let most = 0;
    for (const [id, w] of line) {
      const who = `${id} on ${G.date}`;
      most = Math.max(most, Math.abs(w.total));
      assert.ok(w.worst < 0.7, `${who} turned ${w.worst} rad in one frame`);
      assert.ok(Math.abs(w.total) < Math.PI, `${who} turned ${w.total} rad`);
      assert.ok(w.back < 2.4, `${who} faced ${w.back} rad off downfield`);
      assert.ok(Math.abs(w.game) < 4 && w.gameBack < 2.4, `the game turned ${who} ${w.game} rad, to ${w.gameBack} rad off downfield`);
    }
    assert.ok(most > 0.8, `on ${G.date} no lineman turned more than ${most} rad`);
  }
});

test("after a give a lineman comes right round by way of downfield", () => {
  const d = { id: "d", x: 1, y: -0.2 }, p = { id: "o", x: 0, y: 0, vx: 0, vy: -2 };
  const s = { t: 1, yacStart: 1, mesh: { t: 1 } };
  // From square left to a man on his right and a little behind.
  let face = UP + 1.7, total = 0;
  for (let i = 0; i < 60; i++) {
    const step = wrap(M.mesh.givenFace(p, s, d, face) - face), by = Math.max(-0.1, Math.min(0.1, step));
    face += by; total += by;
    assert.ok(Math.abs(wrap(face - UP)) < 1.8, `faced ${wrap(face - UP)} off downfield`);
  }
  assert.ok(total < -3, `he turned ${total} rad`);
  // With nobody to block he lets a backward drift be.
  assert.ok(Math.abs(wrap(M.mesh.givenFace(p, s, null, UP + 0.5) - (UP + 0.5))) < 1e-9);
});

function body() {
  const G = M.getoff.createBody(B, 1), S = M.roles.build(B, { role: "tackle", kind: "two", inside: 1, offense: true }, 5, { far: 3 });
  M.getoff.settle(G, S, 0, 0, 0);
  M.getoff.wait(G, 0, 0, 0, 0, 0);
  M.getoff.launch(G, "set", 0, 0, false);
  return G;
}

test("the get-off keeps its side past half a turn until launched again", () => {
  const G = body(), h0 = G.h0;
  for (let i = 1; i <= 50; i++) M.getoff.drive(G, 0, 0, 0, 0, wrap(h0 + Math.min(4, i * 0.15)), i * DT, DT);
  assert.ok(G.h - h0 > 1, `held at ${G.h - h0}`);
  M.getoff.launch(G, "set", 0, 0, false);
  const h1 = G.h0;
  for (let i = 1; i <= 30; i++) M.getoff.drive(G, 0, 0, 0, 0, wrap(h1 - 2.3), i * DT, DT);
  assert.ok(G.h - h1 < -0.5, `after a new launch ${G.h - h1}`);
});

test("a blend keeps its way round past half a turn", () => {
  const G = body(), f = { x: 0, y: 0, face: 0, k: 1 };
  M.getoff.draw(G, f, 0, true);
  const o = M.skel.newPose(sk), fk = M.skel.makeFK();
  const mix = (d, held, w = 0.5) => {
    M.skel.copy(o, G.out);
    M.skel.rebase(o, { ...f, face: -d }, f);
    M.skel.fkOf(sk, o, fk);
    M.body.mixOver(B, o, fk, G.out, G.fk, w, w, w, null, held);
    return wrap(heading(fk, 0) - heading(G.fk, 0));
  };
  const held = { on: false, d: 0 };
  const before = mix(2.8, held), after = mix(3.5, held);
  assert.ok(Math.sign(before) === Math.sign(after) && Math.abs(after - before) < 0.6, `${before} then ${after}`);
  assert.ok(Math.sign(mix(3.5, null)) !== Math.sign(after), "without it the hips go the short way");
  assert.ok(Math.abs(wrap(mix(1.8, { on: true, d: 1.7 }) - mix(1.8, null))) < 1e-6, "an ordinary blend is untouched");
  mix(3.5, held, 1);
  assert.equal(held.on, false);
});

// One tackle driven straight through the stance layer.
function tackle(L = M.stance.default(), id = "o_RT") {
  const G = body();
  M.getoff.draw(G, { x: 0, y: 0, face: 0, k: 1 }, 0, true);
  const p = { id, side: "O", pos: "OL", label: "RT", x: 3, y: 19 };
  const m = { id, sk, seed: 7, it: { p, pose: {} }, intent: M.intent.createIntent(), frame: { x: 3, y: 19, face: UP, k: 1 }, base: M.skel.newPose(sk), fk: M.skel.makeFK(), owned: 0, mix: 0 };
  const T = { m, play: null };
  T.newPlay = () => { T.play = { offense: [p], los: 20, ballX: 0, phase: "presnap", t: 0, drop: {} }; };
  T.newPlay();
  T.step = (turn, o = {}) => {
    const s = T.play, cut = !!o.cut;
    if (s.phase !== "presnap") s.t = o.t ?? s.t + DT;
    const F = { play: s, ctx: { lead: 0, replay: !!o.tape }, dt: DT, cut, ballK: 1, items: [], frame: {}, tape: null, rewound: false, shift: DT, ...o };
    Object.assign(m.intent, { x: 3, y: 19, face: wrap(UP + turn), stance: s.phase === "presnap" ? "two" : "", kind: "block", why: "block", legs: !!o.legs, speed: 0 });
    m.layer = "";
    L.frame(F, DT, cut);
    L.intent(m, F, DT, cut);
    m.frame.face = m.intent.face;
    M.skel.copy(m.base, G.out); M.skel.fkOf(sk, m.base, m.fk);
    L.base(m, F, DT);
    return wrap(heading(m.fk, m.frame.face) - UP);
  };
  T.snap = () => { T.play.phase = "presnap"; T.play.t = 0; T.step(0, { cut: true }); T.step(0); T.play.phase = "live"; };
  // Turns him `by` radians and on to time `to`.
  T.turn = (by, to) => { let h = 0; while (T.play.t < to - 1e-6) h = T.step(by * Math.min(1, (T.play.t + DT) / 0.3)); return h; };
  return T;
}

test("a held turn ends at a cut, a seek, a rewind or a new play", () => {
  const tape = { paused: true };
  const breaks = {
    cut: { cut: true },
    rewound: { rewound: true, cut: true, t: 0.3 },
    seek: { frame: { seek: true } },
    scrub: { tape, shift: DT },
    back: { tape: {}, shift: -DT, t: 0.38 },
  };
  // Before the blend, 3.6 rad round: held he leans left, let go he leans right.
  const run = (o) => { const T = tackle(); T.snap(); T.turn(3.6, 0.4); T.step(3.6, o); return T.turn(3.6, 0.55); };
  const kept = run({ tape: {}, shift: DT });
  assert.ok(kept > 0.6, `kept ${kept}`);
  for (const what of ["seek", "scrub", "back"]) { const h = run(breaks[what]); assert.ok(h < kept - 0.4, `${what}: ${h} against ${kept}`); }
  // A cut replays a recorded path the same way round. Without one it starts over.
  assert.ok(run(breaks.cut) > 0.4);
  for (const o of [breaks.cut, breaks.rewound]) {
    const T = tackle(); T.snap();
    while (T.play.t < 0.4) T.step(3.6 * Math.min(1, (T.play.t + DT) / 0.3), { tape: {} });
    assert.ok(T.step(3.6, { tape: {} }) > 0.4);
    T.step(3.6, { tape: {}, ...o });
    let h = 0; while (T.play.t < 0.55) h = T.step(3.6, { tape: {} });
    assert.ok(h < -0.3, `cut on tape: ${h}`);
  }
  // During the blend.
  const mid = (o) => { const T = tackle(); T.snap(); while (T.play.t < 0.65) T.step(0); for (let i = 1; i <= 4; i++) T.step(Math.min(3.6, i * 1.2)); return T.step(3.6, o); };
  const b = mid({});
  assert.ok(b > 1, `kept ${b}`);
  for (const what of ["seek", "scrub", "back"]) {
    const d = mid({ ...breaks[what], t: what === "back" ? 0.7 : undefined });
    assert.ok(Math.abs(wrap(d - b)) > 1, `${what}: ${d} against ${b}`);
  }
  // The next play, and another man beside him, start clean.
  const T = tackle(); T.snap(); T.turn(3.6, 0.5);
  T.newPlay(); T.snap();
  assert.ok(T.turn(-2.6, 0.5) < -0.6);
  const L = M.stance.default(), one = tackle(L, "o_RT"), two = tackle(L, "o_RT2");
  two.play = one.play; one.play.offense.push(two.m.it.p);
  one.step(0, { cut: true }); two.step(0, { cut: true }); one.play.phase = "live";
  let h1 = 0, h2 = 0;
  while (one.play.t < 0.5) { const k = Math.min(1, (one.play.t + DT) / 0.3); h1 = one.step(3.6 * k); h2 = two.step(-3.6 * k, { t: one.play.t }); }
  assert.ok(h1 > 0.6 && h2 < -0.6, `${h1} and ${h2}`);
});

test("a lineman turned far away leaves the get-off early", () => {
  const on = (by) => { const T = tackle(); T.snap(); while (T.play.t < 0.5) T.step(by, { legs: true }); return T.m.layer; };
  assert.equal(on(1), "stance");
  assert.equal(on(2), "");
});
