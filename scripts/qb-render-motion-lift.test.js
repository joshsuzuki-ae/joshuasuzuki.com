"use strict";

// The lift a thrown ball gets when QB1 draws its players larger than life
// (qb/gfx/football/lift.js), and that the ball and the catch share it.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const qb = path.join(__dirname, "..", "qb");
const load = (file) => import(pathToFileURL(path.join(qb, file)).href);
const bytes = (file) => { const b = fs.readFileSync(path.join(qb, file)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
const DT = 1 / 60, G = 10.73, SCALES = [1.3, 1.75];
const VIEW = { at: [26, 20, 12], f: [0, 1, 0], r: [1, 0, 0], u: [0, 0, 1], half: 0.5, perYard: 720, pxH: 720 };

const M = {};
let make;
test.before(async () => {
  const files = {
    lift: "gfx/football/lift.js", arc: "gfx/football/flight.js", stage: "gfx/football/stage.js", ctl: "gfx/anim/ball.js",
    flight: "gfx/anim/layers/catch/flight.js", ball: "js/sim/ball.js", plays: "../scripts/gfx-preview/plays.js",
    core: "gfx/anim/core.js", cap: "js/gameday/captured.js", gltf: "gfx/anim/gltf.js", themes: "js/render/teams.js",
    lib: "gfx/anim/locomotion/library.js", vision: "js/sim/vision.js", knobs: "js/sim/knobs.js",
    solid: "js/sim/solid.js", loose: "js/gameday/solid-loose.js",
  };
  await Promise.all(Object.entries(files).map(async ([k, f]) => (M[k] = await load(f))));
  const builds = M.core.describeBuilds({ receiver: await M.gltf.parseGlb(bytes("gfx/anim/assets/receiver_lod1.glb"), false) }, M.lib.parseLibrary(bytes("gfx/anim/locomotion/assets/locomotion.bin")));
  M.theme = M.themes.resolveTheme({ playbook: "reid", seedKey: "lift", kickoff: "day", weather: { kind: "clear" } });
  const clips = M.cap.parseClips(bytes("js/gameday/assets/mocap.bin"));
  make = () => M.core.createCore({ clips, theme: M.theme, builds, layers: ["catch"], passer: false });
});

const near = (a, b, tol, what) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a} against ${b}`);
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const z = (b, t) => M.ball.ballHeightAt(b, t);
const liftOf = (b, scale) => M.lift.arcLift(b, scale, M.ball.ballHeightAt);
const sized = (scale) => ({ scale, ballScale: 1.7 * scale });

function thrown(type, yards, releaseZ = 2.05) {
  const from = { x: 24, y: 30 }, target = { x: 28, y: 30 + yards };
  return { from, target, type, releaseZ, releaseT: 2, ...M.ball.solveArc(from, target, type, 1, releaseZ) };
}
const THROWS = () => [thrown("bullet", 8), thrown("bullet", 25), thrown("touch", 20), thrown("touch", 40), thrown("lob", 50), thrown("bullet", 5, 1.0)];

const days = {};
function snap(spec) {
  const P = typeof spec === "string" ? M.plays.PLAYS.find((p) => p.id === spec) : spec;
  const day = (days[P.date] ||= JSON.parse(fs.readFileSync(path.join(__dirname, `fixtures/first-snaps/${P.date}.json`), "utf8")));
  const play = M.plays.createPlay(day, { ...P, pre: 0.05 });
  for (let i = 0; i < 2000 && !play.state.throwInfo && !play.over; i++) play.tick();
  assert.equal(play.state.ball.state, "air");
  return play;
}
const OVER = { date: "2027-01-17", book: "mccarthy", pick: "o_H", at: 2.4 };
const DROP = { date: "2027-01-13", book: "mccarthy", pick: "o_RB", at: 3.8 };

// The ball and the catch's reading of it, with nobody drawn.
function bare(s, scale) {
  const motion = M.ctl.createBallMotion(), F = { play: s, scale, ballK: 1.7 * scale, items: [], holder: null, frame: {} };
  let first = true;
  return (deadFor = 0, held = false) => {
    const ctx = held && F.ctx ? F.ctx : { replay: false, deadFor, huddle: false, lead: 0 }, dt = held || first ? 0 : DT;
    F.ctx = ctx;
    const d = { play: s, ctx, info: new Map(), holder: null, lead: 0, list: [], men: [], dt, cut: first, loose: s.phase === "dead", tape: null };
    const out = { ball: motion.step({ state: s, ...sized(scale) }, d, VIEW), f: M.flight.stepFlight(F, dt, first) };
    first = false;
    return out;
  };
}

test("at true size the arc and the catch's reading of it are untouched", () => {
  for (const b of THROWS()) {
    for (const scale of [1, undefined, 0, NaN]) assert.equal(liftOf(b, scale), null);
    const plain = M.arc.ballistic({ from: [b.from.x, b.from.y, z(b, 0)], to: [b.target.x, b.target.y, z(b, b.T)], T: b.T, vz0: b.vz0, g: G });
    assert.equal(M.lift.liftArc(plain, null), plain);
    for (const arc of [M.stage.arcOf(b), M.stage.arcOf(b, 1)]) {
      assert.deepEqual(Object.keys(arc), Object.keys(plain));
      for (let i = 0; i <= 10; i++) {
        const t = (b.T * i) / 10;
        assert.deepEqual(arc.at(t), plain.at(t));
        assert.deepEqual(arc.vel(t), plain.vel(t));
      }
    }
  }
  const play = snap("pass"), s = play.state, b = s.ball, step = bare(s, 1);
  for (let i = 0; i < 30; i++) {
    play.tick();
    const { ball, f } = step(), t = s.t - b.releaseT, k = t / b.T;
    assert.equal(f.lift, null);
    assert.ok(Object.is(M.flight.flightAt(f, t)[2], Math.max(0.12, z(b, k * b.T))));
    assert.ok(Object.is(M.flight.flightVel(f, t)[2], ((b.vz0 - G * k * b.T) * b.T) / b.T));
    assert.ok(Object.is(ball.at[2], Math.max(0.12, z(b, 0) + b.vz0 * Math.min(b.T, t) - 0.5 * G * t * t)));
  }
});

test("enlarged, the arc leaves and arrives at the same place on the body", () => {
  for (const b of THROWS()) for (const k of SCALES) {
    const arc = M.stage.arcOf(b, k), plain = M.stage.arcOf(b), what = `${b.type} ${b.T.toFixed(2)}s at ${k}`;
    near(arc.at(0)[2] / k, z(b, 0), 1e-9, `${what} release`);
    near(arc.at(b.T)[2] / k, z(b, b.T), 1e-9, `${what} arrival`);
    const bulge = (a) => a.at(b.T / 2)[2] - (a.at(0)[2] + a.at(b.T)[2]) / 2;
    assert.ok(bulge(arc) <= bulge(plain) + 1e-9 && bulge(arc) > 0.75 * bulge(plain) - 1e-9, `${what} keeps its bulge`);
    if (bulge(plain) < 3) near(bulge(arc), bulge(plain), 1e-9, `${what} is short`);
    if (bulge(plain) > 9) near(arc.at(b.T / 2)[2], plain.at(b.T / 2)[2], 1e-9, `${what} tops out where it did`);
    for (let i = 1; i < 12; i++) {
      const t = (b.T * i) / 10, h = 1e-4, p = arc.at(t), q = plain.at(t);
      assert.equal(p[0], q[0]); assert.equal(p[1], q[1]);
      near(arc.vel(t)[2], (arc.at(t + h)[2] - arc.at(t - h)[2]) / (2 * h), 1e-4, `${what} speed`);
    }
  }
});

test("the lift reads nothing but the shape of the throw", () => {
  const b = thrown("touch", 30), read = new Set();
  const spy = new Proxy(b, { get: (o, key) => (read.add(key), o[key]) });
  liftOf(spy, 1.75);
  for (const key of read) assert.ok(["T", "vz0", "releaseZ"].includes(key), `reads ${String(key)}`);
});

test("the ball and the catch agree in flight, paused and cut into", () => {
  for (const k of SCALES) {
    const play = snap("deep"), s = play.state, b = s.ball, live = bare(s, k), lift = liftOf(b, k);
    for (let i = 0; s.t - b.releaseT < b.T * 0.6; i++) {
      play.tick();
      const { ball, f } = live(), t = s.t - b.releaseT;
      near(ball.at[2], z(b, t) + lift.at(t), 1e-6, "drawn ball");
      near(f.at[2], ball.at[2], 1e-6, "the catch's ball");
      near(M.flight.flightVel(f, t)[2], ball.vel[2], 1e-6, "speed");
      near(f.meet[2] / k, z(b, b.T), 1e-6, "where it is met");
      if (i % 20 === 10) {
        const held = live(0, true);
        assert.deepEqual(held.ball.at, ball.at);
        const cut = bare(s, k)();
        near(dist(cut.ball.at, ball.at), 0, 1e-6, "cut into mid-flight");
        assert.deepEqual(cut.f.meet, f.meet);
      }
    }
  }
});

test("a defender in the lane goes for a ball his body can reach", () => {
  const play = snap("pass"), s = play.state, b = s.ball;
  const f1 = bare(s, 1)().f, f2 = bare(s, 1.75)().f;
  // Stand him on the line a little way along.
  const t = b.T * 0.7, x = b.from.x + (b.target.x - b.from.x) * 0.7, y = b.from.y + (b.target.y - b.from.y) * 0.7;
  f1.now = f2.now = t - 0.3;
  const at = M.flight.laneAt(f2, x, y, 0, 0, 9);
  assert.ok(at > 0);
  assert.equal(M.flight.laneAt(f1, x, y, 0, 0, 9), at);
  const body = (z(b, at - DT) + liftOf(b, 1.75).at(at - DT)) / 1.75;
  assert.equal(M.flight.laneAt(f2, x, y, 0, 0, body + 0.01), at);
  assert.notEqual(M.flight.laneAt(f2, x, y, 0, 0, body - 0.01), at);
});

test("a missed pass comes loose from the lifted arc", (t) => {
  // Without solid bodies; the next test has them.
  const solid = M.solid.SOLID.on;
  M.solid.SOLID.on = false;
  t.after(() => { M.solid.SOLID.on = solid; });
  for (const spec of [OVER, DROP]) {
    const play = snap(spec), s = play.state, b = s.ball, k = 1.75, step = bare(s, k);
    let was = null, now = null;
    for (let i = 0; i < 600; i++) {
      play.tick();
      now = step();
      if (s.ball.state !== "air") break;
      was = { at: [...now.ball.at], vel: [...now.ball.vel] };
    }
    assert.equal(s.result.kind, "incomplete");
    const on = was.at.map((v, i) => v + was.vel[i] * DT);
    assert.ok(Math.min(dist(now.ball.at, was.at), dist(now.ball.at, on)) < 0.05, `jumps ${dist(now.ball.at, was.at)}`);
    const hit = Math.min(b.T, s.t - b.releaseT), want = b.z + liftOf(b, k).at(hit);
    near(now.f.fall[2], was.at[2], 1e-6, "the catch follows it");
    // Cut in at the whistle, with no flight before it.
    const cut = bare(s, k)();
    near(cut.ball.at[2], want, 0.02, "cut in at the whistle");
    near(cut.f.fall[2], want, 0.15, "the catch's reading, cut in");
    let last = now;
    for (let i = 1; i <= 270; i++) last = step(i * DT);
    assert.ok(last.ball.at[2] < 0.6, "comes to rest on the turf");
  }
});

test("a pass knocked loose off a touch comes loose where it met the lifted arc", () => {
  for (const spec of [OVER, DROP]) {
    const play = snap(spec), s = play.state, b = s.ball, k = 1.75, step = bare(s, k);
    let was = null, now = null;
    for (let i = 0; i < 600; i++) {
      play.tick();
      now = step();
      if (s.ball.state !== "air") break;
      was = { at: [...now.ball.at], vel: [...now.ball.vel], e: s.t - b.releaseT };
    }
    assert.equal(s.result.kind, "incomplete");
    const touch = M.loose.looseTouch(s), hit = Math.min(b.T, (touch ? touch.t : s.t) - b.releaseT), want = b.z + liftOf(b, k).at(hit);
    assert.equal(!!touch, spec === DROP);
    // The drawn ball keeps the simulation's time, so a touch may come
    // partway through the frame.
    const on = was.at.map((v, i) => v + was.vel[i] * (touch ? Math.min(DT, Math.max(0, hit - was.e)) : DT));
    assert.ok(Math.min(dist(now.ball.at, was.at), dist(now.ball.at, on)) < 0.05, `jumps ${dist(now.ball.at, on)}`);
    if (touch) near(now.ball.at[2], want, 0.02, "at the lifted touch");
    near(now.f.fall[2], was.at[2], 1e-6, "the catch follows it");
    const cut = bare(s, k)();
    near(cut.ball.at[2], want, 0.02, "cut in at the whistle");
    near(cut.f.fall[2], want, 0.15, "the catch's reading, cut in");
    let last = now;
    for (let i = 1; i <= 270; i++) last = step(i * DT);
    assert.ok(last.ball.at[2] < 0.6, "comes to rest on the turf");
  }
});

// Only those near where it comes down, and the passer when asked.
function nearby(s, passer) {
  const t = s.ball.target;
  return new Set([...s.offense, ...s.defense].filter((p) => p.id !== s.throwInfo.targetId && !(passer && p === s.qb) && Math.hypot(p.x - t.x, p.y - t.y) > 12).map((p) => p.id));
}

function watch(spec, scale, { every = 2, vision = null } = {}) {
  const play = snap(spec), s = play.state, b = s.ball, core = make(), motion = M.ctl.createBallMotion();
  while (!play.over && b.releaseT + b.T - s.t > 1.0) play.tick();
  const hide = nearby(s, false), out = { core, play, s, hide, style: "", gap: NaN, who: "" };
  let now = 1;
  for (let i = 0; i < 200; i++) {
    for (let j = 0; j < every; j++) play.tick();
    now += every * DT;
    const frame = { state: s, theme: M.theme, now, lead: 0, cut: i === 0, hide, ...sized(scale), ...(vision ? { vision: vision(s) } : {}) };
    const d = core.update(frame), ball = motion.step(frame, d, VIEW);
    assert.equal(core.layerErrors.length, 0);
    if (s.ball.state === "air") {
      out.styles = Object.fromEntries(d.men.filter((m) => m.catcher && m.catcher.mode).map((m) => [m.id, m.catcher.style]));
      out.up = Object.fromEntries(d.men.filter((m) => m.catcher && m.catcher.mode).map((m) => [m.id, m.catcher.g.up]));
      continue;
    }
    out.who = d.holder ? d.holder.id : s.throwInfo.targetId;
    const h = d.info.get(out.who);
    out.style = out.styles[out.who];
    out.gap = Math.min(dist(h.hands[0], ball.at), dist(h.hands[1], ball.at)) / scale;
    out.z = ball.at[2] / scale;
    return out;
  }
  assert.fail("the pass never came down");
}

let tall = null;
test("enlarged players catch and intercept as they do at true size", () => {
  for (const id of ["pass", "pick"]) {
    const one = watch(id, 1);
    assert.ok(one.style && one.style !== "scoop", `${id}: ${one.style}`);
    for (const k of SCALES) {
      const big = watch(id, k);
      if (id === "pass" && k === 1.75) tall = big;
      assert.equal(big.who, one.who);
      assert.equal(big.style, one.style, `${id} at ${k}`);
      near(big.up[big.who], one.up[one.who], 0.05, `${id} at ${k}: height read`);
      assert.ok(big.gap < 0.26, `${id} at ${k}: hand ${big.gap} from the ball`);
      near(big.z, one.z, 0.3, `${id} at ${k}: arrival`);
    }
  }
});

test("the ball leaves an enlarged passer's hand", () => {
  const P = M.plays.PLAYS.find((p) => p.id === "pass"), fin = snap(P).state;
  const play = M.plays.createPlay(days[P.date], { ...P, pre: 0.05 }), s = play.state, core = make(), motion = M.ctl.createBallMotion(), k = 1.75;
  play.until(() => s.phase !== "presnap" && s.t >= fin.ball.releaseT - 0.4, "the windup");
  const hide = new Set([...s.offense, ...s.defense].filter((p) => p !== s.qb).map((p) => p.id));
  let was = null, now = 1;
  for (let i = 0; i < 120; i++) {
    play.tick(); now += DT;
    const frame = { state: s, theme: M.theme, now, lead: 0, cut: i === 0, hide, ...sized(k) };
    const d = core.update(frame), ball = motion.step(frame, d, VIEW);
    if (ball.stage === "fly") {
      assert.ok(was && was.stage !== "fly");
      const spare = dist(ball.at, was.at) - Math.hypot(...ball.vel) * DT;
      assert.ok(spare < 0.1 * k, `leaves the hand with a jump of ${spare}`);
      near(ball.at[2] / k, z(s.ball, 0), 0.6, "release height");
      return;
    }
    was = { at: [...ball.at], stage: ball.stage };
  }
  assert.fail("never thrown");
});

test("a cut into the tape shows the same lifted catch", () => {
  const k = 1.75, live = tall || watch("pass", k), play = live.play.finish(), s = play.state, b = s.ball;
  const core = make(), motion = M.ctl.createBallMotion(), lift = liftOf(b, k);
  let now = 1;
  const show = (sec, cut) => {
    const n = play.frames.length, i = Math.max(0, Math.min(n - 1, Math.round(sec * 60) - 1)), f = play.frames[i];
    play.show(i); s.ball.state = s._replayBallAir ? "air" : "carried";
    const tape = { t: (i + 1) / 60, step: i, fraction: 0, phase: ["live", "air", "yac", "dead"][f[f.length - 1]] || "live", holding: false };
    now += DT;
    const frame = { state: s, theme: M.theme, now, lead: 0, cut, replay: true, tape, hide: live.hide, ...sized(k) };
    const d = core.update(frame), ball = motion.step(frame, d, VIEW);
    assert.equal(core.layerErrors.length, 0);
    return { d, ball, C: core.men.get(live.who).catcher };
  };
  const mid = b.releaseT + b.T * 0.5, r = show(mid, true);
  assert.equal(r.ball.stage, "fly");
  const t = r.d.play.t - b.releaseT;
  near(r.ball.at[2], z(b, t) + lift.at(t), 0.1, "tape ball");
  near(r.C.meet[2] / k, z(b, b.T), 0.4, "tape catch point");
  const end = b.releaseT + b.T;
  let q = show(end - 0.2, true);
  for (let i = 1; i < 11; i++) q = show(end - 0.2 + i * DT, false);
  assert.equal(q.C.style, live.style);
});

test("hidden defenders do not move the lifted ball", () => {
  const vision = (s) => ({ v: { ...M.vision.visionFor(s, M.knobs.KNOBS), angle: Math.PI + 0.3 }, mem: new Map(), now: 5 });
  const run = (shift) => {
    const play = snap("deep"), s = play.state, b = s.ball, core = make(), motion = M.ctl.createBallMotion(), seen = [];
    while (!play.over && b.releaseT + b.T - s.t > 0.5) play.tick();
    const hide = nearby(s, false);
    for (let i = 0; i < 14; i++) {
      play.tick(); play.tick();
      if (s.ball.state !== "air") break;
      const kept = s.defense.map((p) => [p.x, p.y]);
      if (shift) for (const p of s.defense) { p.x = b.target.x + 0.3; p.y = b.target.y + 0.3; }
      const frame = { state: s, theme: M.theme, now: 1 + i / 30, lead: 0, cut: i === 0, hide, vision: vision(s), ...sized(1.75) };
      const d = core.update(frame), ball = motion.step(frame, d, VIEW);
      s.defense.forEach((p, j) => ([p.x, p.y] = kept[j]));
      assert.ok(!d.men.some((m) => m.it.p.side === "D"));
      const C = core.men.get(s.throwInfo.targetId).catcher;
      assert.equal(C.mode, "go");
      seen.push([...ball.at, C.style, ...C.meet]);
    }
    return seen;
  };
  const a = run(false);
  assert.ok(a.length > 8);
  assert.deepEqual(run(true), a);
});
