"use strict";

// The strip sack in replays and after them (qb/gfx/football/fumble.js).

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const load = (file) => import(pathToFileURL(path.join(__dirname, "..", "qb", file)).href);
const DT = 1 / 60;
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

let M;
async function mods() {
  if (M) return M;
  const [f, h, B, motion, R, Z] = await Promise.all(["gfx/football/flight.js", "gfx/football/handling.js", "gfx/anim/ball.js", "js/gameday/motion.js", "gfx/football/fumble-replay.js", "gfx/football/ball-size.js"].map(load));
  return (M = { f, h, B, motion, R, Z });
}

// A quarterback and the rusher who strips him, with the frames the game
// and the animation core would hand the ball.
function rig({ lost = true, scale = 1 } = {}) {
  const { f, h, B, motion } = M;
  const qb = { id: "o_QB", side: "O", x: 26, y: 25, vx: 0, vy: 0, facing: Math.PI / 2 };
  const de = { id: "d_LE", side: "D", x: 26.8, y: 24.8, vx: 0, vy: 0, facing: 2.6 };
  const s = { phase: "live", t: 2, los: 30, ballX: 26, formation: "gunTrips", qb, offense: [qb], defense: [de], byId: { o_QB: qb, d_LE: de }, ball: { state: "held", x: 26, y: 25, z: 1 }, carrier: null, result: null, throwInfo: null };
  const result = { kind: "sack", fumble: true, turnover: lost, by: de.id };
  const ball = B.createBallMotion();
  const sky = [26, 3, 21], eye = [26, 25.15, 1.8];
  const viewOf = (eyes) => ({ at: eyes ? eye : sky, ...h.viewFrame(eyes ? [0, 1, -0.07] : f.unit(f.sub([26, 25, 1], sky))), half: 0.47, perYard: 770, pxH: 720 });
  const R = { s, qb, de, result, ball, now: 0, deadFor: 0, cut: true, eyes: false, loop: { hold: 0 }, winner: lost ? de.id : qb.id };
  R.hand = (id) => (id === qb.id ? (R.eyes ? [26, 25.55, 1.5] : [26.2, 25.3, 1.4 * scale]) : [26.5, 24.5, 1.2 * scale]);
  const draw = (frame, d) => {
    const info = new Map();
    for (const p of [qb, de]) {
      const c = R.hand(p.id), holds = d.holder === p;
      info.set(p.id, { ball: c, chest: [p.x, p.y, 1.4 * scale], head: [p.x, p.y, 1.9 * scale], hands: [[c[0] + 0.1, c[1], c[2]], c], ballPose: holds ? f.pose([0.3, 0.5, 0.8], [0, -1, 0.5]) : null, ballSize: R.eyes && p === qb ? M.Z.eyesLength(scale) : M.Z.heldLength(scale, scale), kind: "stand" });
    }
    R.now += DT;
    const out = ball.step({ now: R.now, scale, ballScale: scale, eyes: R.eyes ? qb.id : undefined, ...frame }, { info, lead: 0, wall: DT, cut: R.cut, rewound: false, shift: 0, list: [qb, de].map((p) => ({ p, x: p.x, y: p.y })), men: [], ...d }, viewOf(R.eyes));
    R.cut = false;
    if (out) assert.ok([...out.at, ...out.pose.nose, ...out.pose.lace, out.size].every(Number.isFinite), `finite in ${out.stage}`);
    return out;
  };
  R.live = (extra = {}) => {
    if (s.phase === "dead") R.deadFor += DT; else s.t += DT;
    ball.replayed(s, null, null);
    return draw({ state: s, ...extra }, { play: s, ctx: { deadFor: extra.deadFor ?? R.deadFor, replay: false }, holder: motion.ballHolder(s), dt: DT, tape: null, loose: s.phase === "dead" });
  };
  // Settled with the man the simulation names.
  R.with = (o) => assert.ok(dist(o.at, R.hand(R.winner)) < 1e-6, "on the recoverer's grip");
  R.strip = () => { s.phase = "dead"; s.result = result; s.t = 3; };
  // One frame of the looping replay; `told` false is QB1's own tape.
  R.tape = (t, o = {}, told = true) => {
    const phase = t >= 3 ? "dead" : "live";
    const tape = { t, step: Math.round(t * 60) - 1, fraction: 0, phase, holding: R.loop.hold > 0 || !!o.paused, paused: false, duration: 3, ...o };
    const state = told ? { ...s, phase, t, result: null, ball: { ...s.ball, state: phase === "live" ? "held" : "dead" } } : s;
    ball.replayed(s, told ? result : null, told && tape.duration ? R.loop : null);
    const play = motion.momentOf(state, tape);
    return draw({ state, replay: true, tape, ...(o.frame || {}) }, { play, ctx: { deadFor: 0, replay: true }, holder: motion.ballHolder(play), dt: phase === "dead" || tape.holding ? 0 : DT, tape, loose: false });
  };
  R.rest = (secs = 1.5) => { R.loop.hold = secs; R.cut = true; };
  R.run = (secs, fn) => { const all = []; for (let i = 0; i < Math.round(secs / DT); i++) all.push(fn(i)); return all; };
  R.roll = () => { R.loop.hold = 0; R.cut = true; return R.run(0.3, (i) => R.tape(2.7 + i * DT)); };
  return R;
}
const strips = (all) => all.filter((o) => o && o.stage === "fumble").length;
const jump = (all) => Math.max(...all.slice(1).map((o, i) => dist(o.at, all[i].at)));

test("the replay's opening hold and every loop end show the strip", async () => {
  const { R: P } = await mods();
  for (const lost of [true, false]) {
    const R = rig({ lost });
    R.run(0.3, () => R.live());
    R.strip(); R.rest();
    let all = R.run(1.4, () => R.tape(3));
    assert.equal(all[0].stage, "fumble");
    assert.ok(dist(all[0].at, R.hand("o_QB")) < 1e-6, "starts in the quarterback's hand");
    assert.ok(strips(all) >= 60 && strips(all) <= Math.ceil(P.GATHERED / DT) + 1);
    assert.ok(all[Math.round(P.TOUCH / DT)].at[2] < 0.3, "meets the turf");
    assert.ok(jump(all) < 0.25, `smooth, ${jump(all)}`);
    assert.equal(all.at(-1).stage, `hold:${R.winner}`);
    R.with(all.at(-1));
    assert.ok(R.roll().every((o) => o.stage === "hold:o_QB"), "nothing early");
    R.loop.hold = 0.55;
    all = R.run(1.4, () => R.tape(3));
    assert.equal(R.loop.hold, P.REST);
    assert.equal(all[0].stage, "fumble");
    assert.equal(all.at(-1).stage, `hold:${R.winner}`);
    assert.equal(R.s.result, R.result);
  }
});

test("pausing freezes the strip, scrubbing to the end shows its outcome, a cut carries on", async () => {
  await mods();
  const R = rig();
  R.live(); R.strip(); R.rest();
  const a = R.run(0.3, () => R.tape(3)).at(-1);
  for (const o of R.run(0.5, () => R.tape(3, { paused: true }))) assert.ok(o.stage === "fumble" && dist(o.at, a.at) < 1e-9);
  R.eyes = true; R.cut = true;
  assert.equal(R.tape(3).stage, "fumble");
  R.eyes = false; R.cut = true;
  assert.equal(R.run(1, () => R.tape(3)).at(-1).stage, "hold:d_LE");
  R.loop.hold = 0; R.cut = true;
  assert.equal(R.tape(1.5, { paused: true }).stage, "hold:o_QB");
  R.cut = true;
  const o = R.tape(3, { paused: true });
  assert.equal(o.stage, "hold:d_LE");
  R.with(o);
});

test("the teach tape runs on into the strip", async () => {
  await mods();
  const R = rig();
  R.live(); R.strip(); R.rest();
  R.run(1.4, () => R.tape(3));
  const teach = { duration: undefined, paused: undefined, holding: false };
  R.cut = true;
  R.run(0.3, (i) => R.tape(2.7 + i * DT, teach));
  assert.equal(R.tape(3, teach).stage, "fumble");
  R.rest();
  const all = R.run(1.4, () => R.tape(3));
  assert.equal(all[0].stage, "fumble");
  assert.equal(all.at(-1).stage, "hold:d_LE");
});

test("through the quarterback's eyes a lost ball leaves and a kept one returns", async () => {
  await mods();
  for (const lost of [true, false]) {
    const R = rig({ lost });
    R.eyes = true;
    R.live(); R.strip();
    R.roll(); R.loop.hold = 0.55;
    const all = R.run(1.4, () => R.tape(3));
    assert.ok(strips(all) > 50);
    assert.ok(Math.min(...all.map((o) => dist(o.at, [26, 25.15, 1.8]))) > 0.4, "clear of the eye");
    assert.equal(all.at(-1).stage, `hold:${R.winner}`);
    assert.ok(dist(all.at(-1).at, R.hand(R.winner)) < 1e-6);
  }
});

test("a strip shown live is not shown again when the replay cuts in", async () => {
  await mods();
  const R = rig();
  R.run(0.3, () => R.live()); R.strip();
  assert.ok(strips(R.run(1.5, () => R.live())) > 40);
  R.rest();
  const all = R.run(1, () => R.tape(3));
  assert.equal(strips(all), 0);
  assert.ok(all.every((o) => o.stage === "hold:d_LE"));
  R.roll(); R.loop.hold = 0.55;
  assert.equal(R.tape(3).stage, "fumble");
});

test("live view plays the strip once a play; a replay's own aftermath plays it each time", async () => {
  await mods();
  for (const scale of [1, 1.6]) {
    const R = rig({ scale });
    R.run(0.3, () => R.live()); R.strip();
    assert.ok(strips(R.run(1.5, () => R.live())) > 40);
    for (let n = 0; n < 2; n++) {
      R.cut = true;
      R.run(0.3, (i) => R.tape(2.7 + i * DT, {}, false));
      const after = R.run(1.2, (i) => R.live({ contactReplay: true, deadFor: (i + 1) * DT }));
      assert.ok(strips(after) > 40, "aftermath");
      R.deadFor = 0;
      const back = R.run(1.2, () => R.live());
      assert.equal(strips(back), 0);
      assert.equal(back[0].stage, "hold:d_LE");
    }
    R.cut = true;
    R.run(0.3, (i) => R.tape(2.7 + i * DT, {}, false));
    R.deadFor = 0;
    const out = R.run(1, () => R.live());
    assert.equal(strips(out), 0);
    R.with(out[0]);
  }
  // A clock given on the tape itself drives the strip there.
  const R = rig();
  R.live(); R.strip(); R.rest();
  assert.equal(R.tape(3, { frame: { deadFor: 0.4 } }).stage, "fumble");
  assert.equal(R.tape(3, { frame: { deadFor: 2 } }).stage, "hold:d_LE");
});
