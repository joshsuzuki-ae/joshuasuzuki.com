"use strict";

// The throwing stroke rebuilt from tape (qb/gfx/anim/layers/throw/).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const qb = path.join(__dirname, "..", "qb");
const load = (file) => import(pathToFileURL(path.join(qb, file)).href);
const bytes = (file) => { const b = fs.readFileSync(path.join(qb, file)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };

// One snap of its own, so that repicking the preview plays leaves it be.
const SNAP = { date: "2027-01-12", book: "reid", pick: "o_Z", at: 3, pre: 0.05 };

const M = {};
let make, day, keys;
test.before(async () => {
  const files = {
    core: "gfx/anim/core.js", cap: "js/gameday/captured.js", gltf: "gfx/anim/gltf.js", teams: "js/render/teams.js",
    lib: "gfx/anim/locomotion/library.js", sk: "gfx/anim/skeleton.js", motion: "js/gameday/motion.js",
    plays: "../scripts/gfx-preview/plays.js", stroke: "gfx/anim/layers/passer/stroke.js", throws: "gfx/anim/qb-throw.js",
    style: "gfx/anim/layers/throw/style.js", feet: "gfx/anim/layers/throw/feet.js", live: "gfx/anim/layers/throw/live.js",
    body: "gfx/anim/layers/throw/body.js", cast: "gfx/anim/layers/passer/cast.js", plan: "gfx/anim/layers/passer/plan.js",
  };
  await Promise.all(Object.entries(files).map(async ([k, f]) => (M[k] = await load(f))));
  const builds = M.core.describeBuilds({ quarterback: await M.gltf.parseGlb(bytes("gfx/anim/assets/quarterback_lod1.glb"), false) }, M.lib.parseLibrary(bytes("gfx/anim/locomotion/assets/locomotion.bin")));
  M.theme = M.teams.resolveTheme({ playbook: "reid", seedKey: "throw", kickoff: "day", weather: { kind: "clear" } });
  const clips = M.cap.parseClips(bytes("js/gameday/assets/mocap.bin"));
  make = () => M.core.createCore({ clips, theme: M.theme, builds });
  day = fs.readFileSync(path.join(__dirname, `fixtures/first-snaps/${SNAP.date}.json`), "utf8");
  keys = Array.from({ length: 400 }, (_, i) => M.style.keyOf({ commandT: 1.5 + i / 60, targetId: "o_Z" }, 2024));
});

const DT = 1 / 60, DEG = 180 / Math.PI;
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const flex = (a, b, c) => {
  const u = a.map((v, i) => v - b[i]), w = c.map((v, i) => v - b[i]);
  return 180 - Math.acos(Math.max(-1, Math.min(1, (u[0] * w[0] + u[1] * w[1] + u[2] * w[2]) / (Math.hypot(...u) * Math.hypot(...w))))) * DEG;
};
const shape = (ti, d, v = 0, key = null, way = null) => {
  const S = M.throws.pickThrow(ti, d, v, 7);
  return M.stroke.shapeOf(S, 1, M.style.styleOf(ti, d, v, S.name, key, way));
};
const share = (list, f) => list.filter(f).length / list.length;

test("finishes follow the distance thrown", () => {
  const of = (d, ti = {}) => keys.map((k) => M.style.styleOf({ type: "bullet", platform: "set", ...ti }, d, 0, "drive", k));
  const short = of(10), mid = of(22), deep = of(42);
  for (const S of [...short, ...mid, ...deep]) assert.ok(S.wind >= 0.28 && S.wind <= 0.36);
  assert.ok(new Set(mid.map((S) => S.wind.toFixed(2))).size > 4, "the windup varies");
  const through = (L) => share(L, (S) => S.foot === "through");
  assert.ok(through(deep) > 0.68 && through(deep) < 0.92, `deep ${through(deep)}`);
  assert.ok(through(mid) > 0.12 && through(mid) < 0.3, `mid ${through(mid)}`);
  assert.ok(share(mid, (S) => S.foot === "drag") > 0.25 && share(mid, (S) => S.foot === "step") > 0.35);
  assert.equal(share(deep, (S) => S.wide > 0), 0, "from a set base the front arm stays in");
  assert.ok(share(short, (S) => S.wide > 0) < 0.1);
  const pre = share([...short, ...mid, ...mid, ...deep], (S) => S.preset);
  assert.ok(pre > 0.25 && pre < 0.55, `preset ${pre}`);
  const side = share(mid, (S) => S.sidearm);
  assert.ok(side > 0.01 && side < 0.12, `sidearm ${side}`);
  assert.equal(share(deep, (S) => S.sidearm), 0);
  assert.equal(share(of(22, { type: "touch" }), (S) => S.held === 1), 1, "touch throws hold the finish");
  assert.deepEqual(of(22)[5], mid[5], "the same call gives the same throw");
});

test("off-platform throws take their own shapes", () => {
  const hit = shape({ type: "bullet", hit: true }, 20);
  assert.ok(hit.how === "hit" && hit.wind < 0.27 && hit.foot === "stay" && hit.held === 1);
  const run = shape({ type: "bullet", platform: "moving" }, 20, 6, null, { along: 4 });
  assert.ok(run.how === "run" && run.wind < 0.27 && Math.abs(run.slotAt * DEG - 40) < 5);
  const drift = shape({ type: "bullet", platform: "dropping" }, 35, 2.2, null, { along: -2 });
  assert.ok(drift.how === "drift" && drift.wide === 1 && drift.foot === "through" && Math.abs(drift.slotAt * DEG - 40) < 6);
  const G = M.feet.layDrift(drift, Math.PI / 2, [20, 30], 1, 0.15, -0.25, null, [20, 30.4]);
  const a = {}, b = {};
  M.feet.footAt(G, 0, 0, a); M.feet.footAt(G, 1, 0, b);
  assert.ok(Math.hypot(a.x - b.x, a.y - b.y) < 0.65, "feet close at release");
  M.feet.footAt(G, 1, G.end, b);
  assert.ok(b.y > a.y, "the back leg swings through");
});

test("the stroke is extended at release and the sidearm is flat", () => {
  const { strokeArm, strokeGuide, strokeBody, unpace, PART } = M.stroke;
  const bend = (p) => 2 * Math.acos(Math.min(1, Math.hypot(...p))) * DEG;
  const S = shape({ type: "bullet" }, 22);
  assert.ok(Math.abs(unpace(S, PART) + 0.32) < 0.02);
  for (const u of [0, 0.05, 0.1]) assert.ok(bend(strokeArm(S, u, 0).p) < 45, `elbow at ${u}`);
  const deep = shape({ type: "bullet" }, 42);
  assert.ok(Math.abs(deep.tempo - 1) < 0.05, "deep finishes stay quick");
  for (const u of [0, 0.2]) { const g = strokeGuide(u, deep).p; assert.ok(g[0] < 0 && bend(g) > 100, `front arm tucked at ${u}`); }
  const drift = shape({ type: "bullet", platform: "dropping" }, 35, 2.2, null, { along: -2 });
  assert.ok(strokeGuide(0.2, drift).p[0] > strokeGuide(0.2, deep).p[0] + 0.5, "off arm out for balance");
  for (const u of [-0.28, -0.22, -0.18]) assert.ok(bend(strokeArm(S, u, 0).p) > 100, `elbow bent on the way back at ${u}`);
  const cock = strokeArm(S, -0.07, 0).p;
  assert.ok(cock[0] < -0.4 && cock[2] < -0.1, "the cocked hand is out and back");
  assert.ok(-strokeBody(deep, -0.2).chest * DEG > 80, "side-on at the plant");
  assert.ok(strokeBody(deep, 0.2).chest * DEG > 40, "turned well through");
  assert.ok(strokeBody(S, 0.42).lean < strokeBody(S, 0.17).lean * 0.5, "comes back up");
  const touch = shape({ type: "touch" }, 22);
  assert.ok(strokeArm(touch, 0.18, 0).p[1] > strokeArm(S, 0.18, 0).p[1] + 0.5, "held finish");
  const key = keys.find((k) => M.style.styleOf({ type: "bullet" }, 20, 0, "drive", k).sidearm);
  const side = shape({ type: "bullet" }, 20, 0, key), p = strokeArm(side, 0, 0).p;
  assert.ok(Math.abs(Math.atan2(p[1], Math.hypot(p[0], p[2])) * DEG) < 12 && p[0] < -0.8);
  assert.ok(strokeBody(side, 0).tilt < 0.1);
});

test("each finish of the feet runs without jumps", () => {
  const S = shape({ type: "bullet" }, 40);
  for (const [foot, preset] of [["through", false], ["step", false], ["drag", false], ["stay", true], ["step", true]]) {
    const G = M.feet.layFeet({ ...S, foot, preset, kick: foot === "through" ? 0.25 : 0.08 }, Math.PI / 2, [20, 30], 1, 0.15, preset ? M.feet.EARLY : -0.55, null, [20, 30]);
    assert.equal(G.preset, preset);
    if (preset) assert.ok(G.land <= -0.39);
    let top = 0;
    for (const i of [0, 1]) {
      let was = null;
      for (let u = -0.75; u < G.end + 0.1; u += 0.004) {
        const o = {}; M.feet.footAt(G, i, u, o);
        if (was) assert.ok(Math.hypot(o.x - was.x, o.y - was.y, o.lift - was.lift) < 0.05, `${foot} foot ${i} at ${u}`);
        if (i && u > 0 && u < 0.45) top = Math.max(top, o.lift);
        was = o;
      }
    }
    const a = {}, b = {}, c = {};
    M.feet.footAt(G, 0, 0.45, a); M.feet.footAt(G, 1, 0.45, b); M.feet.footAt(G, 1, -0.2, c);
    if (foot === "through") assert.ok(top > 0.22 && b.y > a.y + 0.1);
    if (foot === "step") assert.ok(Math.abs(b.y - a.y) < 0.2);
    if (foot === "drag") assert.ok(top < 0.05 && b.y - c.y > 0.08 && b.y - c.y < 0.3 && a.y - b.y > 0.6, `drag ${b.y - c.y}`);
  }
});

test("a live clock meets the release and survives being moved", () => {
  const { dueOf, liveClock, liveAt, retime, beganOf } = M.live;
  assert.equal(dueOf({ t: 1, throwQueue: { id: "o_Z" } }), null);
  assert.equal(dueOf({ t: 1, throwQueue: { id: "o_Z", releaseT: 1.15 } }), 1.15);
  assert.equal(beganOf({ t: 2, windT: 1.85, commandT: 1.5 }), 1.85);
  assert.equal(beganOf({ t: 2 }), 2);
  const S = shape({ type: "bullet" }, 22);
  for (const W of [0.16, 0.25, 0.4, 0.6]) {
    let K = liveClock(S, 1, 1 + W, 0.1), u = liveAt(K, 1);
    for (let t = 1; t < 1 + W; t += 0.005) {
      if (Math.abs(t - 1.1) < 0.002) { K = retime(K, t, 1 + W + 0.05, u); assert.ok(Math.abs(liveAt(K, t) - u) < 1e-6); }
      const n = liveAt(K, t + 0.005);
      assert.ok(n >= u - 1e-9 && n - u < 0.03, `${W}: ${n - u}`);
      u = n;
    }
    assert.ok(Math.abs(liveAt(K, K.rel)) < 1e-9);
  }
});

// A pass thrown half a second after the top of the drop.
function snap() {
  const play = M.plays.createPlay(JSON.parse(day), SNAP), s = play.state;
  play.plan.t = Infinity;
  for (let i = 0; i < 1200 && s.phase === "presnap"; i++) play.tick();
  assert.notEqual(s.phase, "presnap");
  play.plan.t = ((s.clock && s.clock.dropEnd) || s.drop.setTime) + 0.5;
  return play;
}
const alone = (s) => new Set([...s.offense, ...s.defense].filter((p) => p !== s.qb).map((p) => p.id));
function read(d, s) {
  const m = d.men.find((x) => x.id === s.qb.id), I = d.info.get(s.qb.id), [L, R] = m.sk.sides;
  assert.ok(m.fk.gp.every(Number.isFinite));
  const at = (b) => M.sk.toWorld(m.frame, M.sk.P(m.fk, b)), k = m.frame.k, hip = at(1);
  const rel = (p) => p.map((v, i) => (v - hip[i]) / k), th = m.qb && m.qb.th;
  return { t: d.play.t, seed: m.seed, k, th: th && { full: th.full, K: !!th.K, t: th.t, part: th.T ? th.T.part : 0 }, rel: rel(I.hands[1]),
    elbow: flex(at(R.arm.a), at(R.arm.b), at(R.hand)), knee: flex(at(L.leg.a), at(L.leg.b), at(L.foot)),
    feet: [at(L.foot), at(R.foot)], offBend: flex(at(L.arm.a), at(L.arm.b), at(L.hand)), rearKnee: rel(at(R.leg.b)), stride: Math.hypot(at(L.foot)[0] - at(R.foot)[0], at(L.foot)[1] - at(R.foot)[1]) / k };
}
const near = (F, t) => F.reduce((a, b) => (Math.abs(b.t - t) < Math.abs(a.t - t) ? b : a));
const pop = (F) => { let w = 0; for (let i = 2; i < F.length; i++) w = Math.max(w, Math.hypot(...F[i].rel.map((v, j) => v - 2 * F[i - 1].rel[j] + F[i - 2].rel[j]))); return w; };

function live(core, play, more = {}) {
  const s = play.state, hide = alone(s), out = [];
  for (let i = 0; i < 1200 && s.t < play.plan.t - 1; i++) play.tick();
  let now = 0, queued = null;
  for (let i = 0; i < 900 && !play.over && !(s.throwInfo && s.t > s.throwInfo.t + 1); i++) {
    play.tick(); now += DT;
    const f = read(core.update({ state: s, theme: M.theme, now, cut: !out.length, hide, ...more }), s);
    if (s.throwQueue && !queued) queued = { ...s.throwQueue };
    out.push(f);
  }
  assert.deepEqual(core.layerErrors, []);
  assert.ok(s.throwInfo, "the ball was thrown");
  return { out, now, queued, rel: s.throwInfo.t + M.motion.releaseLag(s.ball) };
}
function tape(core, play, { now = 100, from = -1, to = 0.8, fps = 60, speed = 1, ...more } = {}) {
  const s = play.state, hide = alone(s), rel = s.throwInfo.t + M.motion.releaseLag(s.ball), out = [];
  for (let j = 0, r = from; r <= to + 1e-9; r = from + (++j * speed) / fps) {
    const x = Math.max(0, Math.min(play.frames.length - 1, (rel + r) * 60 - 1)), i = Math.floor(x), f = play.frames[i];
    play.show(i); now += 1 / fps;
    const d = core.update({ state: s, theme: M.theme, now, replay: true, cut: j === 0, hide, ...more,
      tape: { t: (x + 1) / 60, step: i, fraction: x - i, phase: ["live", "air", "yac", "dead"][f[f.length - 1]], holding: false } });
    out.push({ ...read(d, s), t: r });
  }
  assert.deepEqual(core.layerErrors, []);
  return out;
}
function checkRelease(f, what) {
  assert.ok(f.th && f.th.full, `${what}: the full stroke`);
  assert.ok(f.elbow > 25 && f.elbow < 50, `${what}: elbow ${f.elbow}`);
  assert.ok(f.knee > 10 && f.knee < 34, `${what}: knee ${f.knee}`);
  assert.ok(f.stride > 0.75 && f.stride < 1.25, `${what}: stride ${f.stride}`);
}

test("live and on tape it is the same stroke", () => {
  const core = make(), play = snap(), L = live(core, play), s = play.state;
  if (L.queued && Number.isFinite(L.queued.releaseT)) {
    const pre = near(L.out, L.rel - 0.12);
    assert.ok(pre.th && pre.th.K && pre.th.part > 0.5, "winds up before the ball is thrown");
    const out = near(L.out, L.rel);
    checkRelease(out, "live");
    assert.ok(Math.abs(out.th.t) < 0.02, "on time");
    assert.ok(pop(L.out.filter((f) => f.t > L.rel - 0.5)) < 0.18, `live pop ${pop(L.out)}`);
  }
  play.finish();
  const F = tape(core, play, { now: L.now }), out = near(F, 0);
  checkRelease(out, "tape");
  assert.ok(near(F, 0.05).elbow < 45, "stays extended");
  assert.ok(pop(F) < 0.13, `tape pop ${pop(F)}`);
  const began = F.find((f) => f.th && f.th.part > 0.1);
  assert.ok(began.t < -0.27 && began.t > -0.38, `hands part at ${began.t}`);
  if (L.queued && Number.isFinite(L.queued.releaseT)) assert.ok(dist(near(L.out, L.rel).rel, out.rel) < 0.25, "the hand lets go in the same place");
  for (const o of [{ fps: 20 }, { speed: 0.5, from: -0.5, to: 0.1 }, { scale: 1.75, ballScale: 1.5, fps: 30 }]) {
    const g = near(tape(core, play, { now: L.now + 10, ...o }), 0);
    assert.ok(g.elbow < 55 && dist(g.rel, out.rel) < 0.3, `${JSON.stringify(o)}: ${g.elbow} ${dist(g.rel, out.rel)}`);
  }
});

test("a deep throw drives the back leg through with the front arm in; under a hit he does not stride", () => {
  const play = snap().finish(), s = play.state, ti = s.throwInfo;
  const seed = tape(make(), play, { from: 0, to: 0 })[0].seed;
  const as = (more, want) => {
    for (let i = 0; i < 300; i++) {
      const T = { ...ti, ...more, commandT: ti.commandT - i / 60 };
      if (want(M.style.styleOf(T, T.dist, 0, "deep", M.style.keyOf(T, seed)))) { s.throwInfo = T; return tape(make(), play); }
    }
    assert.fail("no such throw");
  };
  const aim = Math.atan2(ti.aim.y - ti.qb.y, ti.aim.x - ti.qb.x);
  const ahead = (f) => ((f.feet[1][0] - f.feet[0][0]) * Math.cos(aim) + (f.feet[1][1] - f.feet[0][1]) * Math.sin(aim)) / f.k;
  const deep = as({ dist: 42, type: "bullet" }, (S) => S.foot === "through" && !S.low);
  const kick = Math.max(...deep.filter((f) => f.t > 0 && f.t < 0.4).map((f) => f.feet[1][2] / f.k)) - near(deep, -0.3).feet[1][2] / deep[0].k;
  assert.ok(kick > 0.2, `kick ${kick}`);
  assert.ok(ahead(near(deep, 0.5)) > 0.05, `through ${ahead(near(deep, 0.5))}`);
  const mid = as({ dist: 22, type: "bullet" }, (S) => S.foot === "drag" && !S.wide && !S.sidearm);
  const rise = Math.max(...deep.filter((f) => f.t > 0.15 && f.t < 0.4).map((f) => f.rearKnee[2])) - near(deep, 0).rearKnee[2];
  assert.ok(rise > 0.15, `the back knee comes up ${rise}`);
  assert.ok(ahead(near(deep, 0.15)) > ahead(near(deep, -0.1)) + 0.4, "the back leg is under way soon after release");
  for (const F of [deep, mid]) for (const t of [0, 0.2]) assert.ok(near(F, t).offBend > 90, `front arm in at ${t}: ${near(F, t).offBend}`);
  assert.ok(ahead(near(mid, 0.45)) < -0.5, "the dragged foot stays behind");
  const hit = as({ dist: 22, hit: true }, () => true);
  assert.ok(near(hit, 0).stride < 0.75);
  assert.ok(near(hit, 0.18).rel[2] > near(mid, 0.18).rel[2] + 0.3, "arm left high");
});

test("the front foot lifts ahead of the hands parting", () => {
  const S = { ...shape({ type: "bullet" }, 22), preset: false }, Q = M.feet.spots(S), aim = Math.PI / 2;
  for (const back of [0, 0.2, 0.4]) {
    const start = [[20 - Q.front[0], 30 + Q.front[1] - 0.35 - back, aim - 0.5, 0, 0.1], [20 - Q.back[0] + 0.1, 30 + Q.back[1], aim - 1, 0, 0.1]];
    const G = M.feet.layFeet(S, aim, [20, 30], 1, 0.15, M.feet.SETTLE, start, [20, 30]), st = G.steps[0][0];
    const lead = M.stroke.unpace(S, M.stroke.PART) - M.stroke.unpace(S, st.t0);
    assert.ok(lead > 0.08 && lead < 0.35, `lifts ${lead} ahead`);
    assert.ok(G.land < -0.17 && G.land > -0.25, `lands at ${G.land}`);
  }
});

test("a throw due once his feet are set counts as set, and a climb carries through the stride", () => {
  const { platformAt, hitchBy } = M.live;
  const s = { platform: "dropping", clock: { dropEnd: 2, setAt: 1.75 } };
  assert.equal(platformAt(s, 1.8), "set");
  assert.equal(platformAt(s, 1.7), "dropping");
  assert.equal(platformAt({ ...s, free: {} }, 1.8), "dropping");
  assert.equal(platformAt({ platform: "dropping", clock: { dropEnd: 2 } }, 1.9), "dropping");
  assert.equal(platformAt({ ...s, platform: "moving" }, 1.9), "moving");

  assert.equal(hitchBy({}, 2, 2.15, 5), null);
  const H = hitchBy({ hitch: { t0: 2, t1: 2.75, dx: 0, dy: 1.1 } }, 2.2, 2.35, 5);
  assert.ok(H.before[1] > 0.2 && H.go[1] > H.before[1] + 0.3 && H.go[1] < 1.1);
  const aim = Math.PI / 2, at = [20, 30 + H.before[1]], rest = [20, 30 + H.go[1]], c = M.feet.carryOn(at, rest, aim, 1);
  assert.ok(c && Math.abs(c.A[1] + c.on[1] - rest[1]) < 1e-9);
  assert.equal(M.feet.carryOn([20, 30], [20, 29.5], aim, 1), null, "not while backing up");
  const S = { ...shape({ type: "bullet" }, 22), foot: "drag", preset: false };
  const G = M.feet.layFeet(S, aim, c.A, 1, 0.15, -0.4, null, [20, 29.8], 1, false, false, c.on), a = {}, b = {};
  M.feet.footAt(G, 0, G.end, a); M.feet.footAt(G, 1, G.end, b);
  assert.ok(b.y > a.y && Math.abs(b.y - rest[1]) < 0.6, "the back foot follows him on");
});

test("a back leg let go of mid-swing comes down without a jump", () => {
  const leg = (a) => ({ leg: { a, lu: 0.5, ll: 0.5, reach: 1 } });
  const m = { sk: { sides: [leg(0), leg(1)], rig: { world: [0, 0, 0, 0, 1.1] }, rest: [0.1, 0, 0, -0.1, 0, 0] }, frame: { x: 0, y: 0, face: 0.7, k: 1 } };
  const S = { ...shape({ type: "bullet" }, 42), foot: "through", kick: 0.3, preset: false };
  const G = M.feet.layFeet(S, 0.7, [0, 0], 1, 0.15, -0.55, null, [0, 0], 1, false, true);
  const C = { feet: [0, 1].map((i) => ({ i, x: 0, y: 0, yaw: 0, lift: 0.1, heel: 0, sw: null })) };
  C.feet[1].sw = { cast: true, u: 0.45, tx: 0.5, ty: 0.5 };
  const th = { full: true, K: {}, S, G, aim: 0.7, u: 0.15, fu: 0.15, bw: 1, gw: 1, T: M.stroke.strokeBody(S, 0.15, 0.15) };
  const fit = () => {
    const F = [{ a: [0.1, 0.1, 0.3] }, { a: [-0.1, 0.2, -0.5] }];
    assert.ok(Number.isFinite(M.body.fitHeight(C, m, th, [0, 0, 0], [0, 0, 0, 1], F, 1.05, DT, false)));
    return F[1].a;
  };
  let was = fit();
  assert.ok(dist(was, [-0.1, 0.2, -0.5]) > 0.1, "the swing lifts the foot");
  const knee = M.body.fitKnee(th, 0);
  M.cast.freeFeet(C, th);
  th.was = { hip: 0, h: 1 }; // what a held throw carries over as it is queued
  assert.ok(Math.abs(M.body.fitKnee(th, 0) - knee) < 1e-9, "the knee keeps its heading");
  for (let i = 0; i < 30; i++) {
    th.gw = Math.max(0, 1 - i / 18);
    const now = fit();
    assert.ok(dist(now, was) < 0.06, `frame ${i}: ${dist(now, was)}`);
    was = now;
  }
  assert.ok(dist(was, [-0.1, 0.2, -0.5]) < 1e-9);
});

test("an RPO throw called early waits for the ride at the mesh", () => {
  const plan = (ride, commandT) => M.plan.planOf({ tape: {}, t: 0.5, offense: [], byId: {}, qb: { x: 0, y: -5 }, ball: {}, drop: { rpo: true, mesh: 0.95, ride },
    throwInfo: { t: 1.2, commandT, targetId: "o_Z", type: "bullet", platform: "set", dist: 12, qb: { x: 0, y: -5 }, aim: { x: 6, y: 5 } } }, 7, 1);
  const rode = plan(1.2, 0.8);
  assert.equal(rode.take, 0.95);
  assert.ok(rode.from >= 0.95 && rode.W > 0.2);
  assert.ok(plan(undefined, 0.8).take < 0.95, "without a ride he comes out early");
  assert.ok(!M.live.ridesOut({ t: 1, drop: { mesh: 0.95, ride: 1.2 } }, 1));
  assert.ok(!M.live.ridesOut({ t: 0.9, drop: { mesh: 0.95, ride: 1.2 }, scramble: { t0: 0.85 } }, 0.8));
  // Live, the full stroke is his as soon as the mesh is over.
  const waits = (ride, t) => M.cast.castWaits({ mode: "load", want: true }, { ctx: {}, play: { t, drop: { rpo: true, mesh: 0.95, ride }, mesh: { kind: "rpo", t: 0.95 },
    byId: { o_Z: { routeKey: "slant" } }, throwQueue: { id: "o_Z", t0: 0.8, releaseT: 1.6 } } });
  assert.ok(waits(1.2, 0.95) && !waits(1.2, 0.9) && !waits(undefined, 0.95));
});

test("a throw out of play action waits for the fake the simulation ran", () => {
  const plan = (playAction) => M.plan.planOf({ tape: {}, t: 1, offense: [], byId: {}, qb: { x: 0, y: -5 }, ball: {}, drop: { fake: 1.3, setTime: 2.5 }, playAction,
    throwInfo: { t: 1.8, commandT: 1.65, targetId: "o_Z", type: "bullet", platform: "dropping", dist: 15, qb: { x: 0, y: -5 }, aim: { x: 6, y: 8 } } }, 7, 1);
  const P = plan({ kind: "drop", t: 1.3 });
  assert.ok(P.from >= 1.45 - 1e-9 && P.from > plan(null).from, `begins at ${P.from}`);
});
