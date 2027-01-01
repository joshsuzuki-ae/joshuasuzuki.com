"use strict";

// The blend that eases the ball carrier into a tackle keeps each bone
// turning the same way round (qb/gfx/anim/contact-blend.js).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const qb = path.join(__dirname, "..", "qb");
const load = (file) => import(pathToFileURL(path.join(qb, file)).href);
const bytes = (file) => { const b = fs.readFileSync(path.join(qb, file)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
const DT = 1 / 60, RAD = Math.PI / 180, ARM = 8 * 4;

const M = {};
let env;
test.before(async () => {
  const files = {
    core: "gfx/anim/core.js", cap: "js/gameday/captured.js", gltf: "gfx/anim/gltf.js", themes: "js/render/teams.js",
    lib: "gfx/anim/locomotion/library.js", plays: "../scripts/gfx-preview/plays.js", sk: "gfx/anim/skeleton.js",
    v: "gfx/anim/vec.js", cb: "gfx/anim/contact-blend.js",
  };
  await Promise.all(Object.entries(files).map(async ([k, f]) => (M[k] = await load(f))));
  const builds = M.core.describeBuilds({ receiver: await M.gltf.parseGlb(bytes("gfx/anim/assets/receiver_lod1.glb"), false) }, M.lib.parseLibrary(bytes("gfx/anim/locomotion/assets/locomotion.bin")));
  const theme = M.themes.resolveTheme({ playbook: "reid", seedKey: "blend", kickoff: "day", weather: { kind: "clear" } });
  env = { clips: M.cap.parseClips(bytes("js/gameday/assets/mocap.bin")), theme, builds, layers: false, passer: false };
  M.skel = builds.receiver.sk;
});

const turn = (deg, ax = [0, 0, 1]) => M.v.qa(ax, deg * RAD);
const get = (q, j = ARM) => Array.from(q.slice(j, j + 4));
// Degrees between two rotations.
const apart = (a, b) => (2 * Math.acos(Math.min(1, Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3])))) / RAD;
const clock = (o = {}) => ({ dt: DT, shift: 0, rewound: false, tape: null, frame: {}, ...o });
const contact = (o = {}) => ({ keepBall: true, kind: "tackle", role: "carrier", partner: "d_LCB", clip: "side", mask: null, ...o });

// One man as core.js hands him over, with blend()'s result beside it.
function man() {
  const m = { pose: M.sk.newPose(M.skel), base: M.sk.newPose(M.skel), other: M.sk.newPose(M.skel), plain: M.sk.newPose(M.skel), cut: false, owned: 0, tick: 0, dt: DT };
  m.step = (deg, w, c = contact(), F = clock()) => {
    if (deg !== null) m.other.q.set(turn(deg), ARM);
    m.tick++;
    M.sk.blend(m.plain, m.base, m.other, w, c.mask);
    M.cb.contactBlend(m, c, w, F);
    m.owned = w; m.cut = false;
    return get(m.pose.q);
  };
  m.same = () => m.pose.q.every((v, i) => Object.is(v, m.plain.q[i]));
  return m;
}
// Carries the arm from 140 to 200 degrees apart, held at half weight.
function across(m = man()) { for (let d = 140; d <= 200; d += 10) m.step(d, 0.5); return m; }

test("joints that stay on one side of half a turn blend bit for bit as before", () => {
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const m = man(), axes = [], from = [];
  for (let i = 0; i < M.sk.NB; i++) { axes.push(M.v.norm([rnd() - 0.5, rnd() - 0.5, rnd() - 0.5])); from.push(rnd() * 300); }
  for (let n = 1; n < 18; n++) {
    for (let i = 1; i < M.sk.NB; i++) {
      m.base.q.set(turn(from[i] + n, axes[i]), i * 4);
      const q = turn(from[i] + (i % 2 ? 20 : 150) + n * 2, axes[i]);
      m.other.q.set(n % 3 ? q : q.map((v) => -v), i * 4);
    }
    m.base.p[1] = 1; m.other.p[1] = 0.5; m.other.c[0] = 1;
    m.step(null, n / 18);
    assert.ok(m.same(), `frame ${n}`);
    assert.deepEqual(Array.from(m.pose.p), Array.from(m.plain.p));
    assert.deepEqual(Array.from(m.pose.c), Array.from(m.plain.c));
  }
});

test("a joint sweeping past half a turn keeps going the same way", () => {
  const m = man();
  let was = null, plainWas = null, worst = 0, plainWorst = 0;
  for (let n = 1; n < 18; n++) {
    const u = n / 18, w = u * u * (3 - 2 * u), deg = 90 + 150 * u;
    const q = m.step(n % 2 ? deg : deg + 360, w), p = get(m.plain.q);
    if (was) { worst = Math.max(worst, apart(q, was)); plainWorst = Math.max(plainWorst, apart(p, plainWas)); }
    if (deg > 185) assert.ok(apart(q, turn(deg * w)) < 20, `on the held way at ${deg}`);
    was = q; plainWas = p;
  }
  assert.ok(plainWorst > 60, `blend() flips: ${plainWorst}`);
  assert.ok(worst < 30, `held: ${worst}`);
});

test("crossing half a turn leaves no step", () => {
  const m = man();
  m.step(170, 0.3);
  const a = m.step(179.9, 0.3), b = m.step(180.1, 0.3);
  assert.ok(apart(a, b) < 0.5);
  assert.ok(!m.same());
});

test("a cut, a scrub, a gap and a new contact start over on the short way", () => {
  const tape = { paused: true };
  const cases = {
    cut: (m) => { m.cut = true; m.step(200, 0.5); },
    rewound: (m) => m.step(200, 0.5, contact(), clock({ rewound: true })),
    seek: (m) => m.step(200, 0.5, contact(), clock({ frame: { seek: true } })),
    scrub: (m) => m.step(200, 0.5, contact(), clock({ tape, shift: 0.05 })),
    back: (m) => m.step(200, 0.5, contact(), clock({ tape: {}, shift: -0.05 })),
    dragged: (m) => m.step(200, 0.5, contact(), clock({ tape: {}, shift: 0.05, dt: 0 })),
    gap: (m) => { m.tick++; m.step(200, 0.5); },
    reset: (m) => { M.cb.resetContactBlend(m); m.step(200, 0.5); },
    kind: (m) => m.step(200, 0.5, contact({ kind: "sack" })),
    partner: (m) => m.step(200, 0.5, contact({ partner: "d_SS" })),
    clip: (m) => m.step(200, 0.5, contact({ clip: "front" })),
    role: (m) => m.step(200, 0.5, contact({ role: "other" })),
    ended: (m) => { m.step(200, 1); m.step(200, 0.9); },
    dropped: (m) => { m.step(200, 0); m.step(200, 0.1); },
  };
  for (const [name, go] of Object.entries(cases)) {
    const m = across();
    assert.ok(!m.same());
    go(m);
    assert.ok(m.same(), name);
  }
  // Playing on, or a paused tape standing still, keeps the way.
  for (const F of [clock({ tape: {}, shift: DT }), clock({ tape, shift: 0 }), clock({ shift: -0.01 })]) {
    const m = across();
    m.step(200, 0.5, contact(), F);
    assert.ok(!m.same());
  }
});

test("a way that grows too long is given up over several frames", () => {
  const m = man();
  let was = m.step(150, 0.3), worst = 0;
  for (let d = 155; d <= 300; d += 5) { const q = m.step(d, 0.3); worst = Math.max(worst, apart(q, was)); was = q; }
  for (let n = 0; n < 8; n++) { const q = m.step(300, 0.3); worst = Math.max(worst, apart(q, was)); was = q; }
  assert.ok(m.same(), "back on the short way");
  assert.ok(worst < 45, `worked off: ${worst}`);
});

test("an input that jumps in one frame picks the short way again", () => {
  const m = man();
  m.step(100, 0.5);
  m.step(230, 0.5);
  assert.ok(m.same());
});

test("other players, full weight and masked bones are left to blend()", () => {
  const m = man();
  for (let d = 140; d <= 200; d += 10) { m.step(d, 0.5, contact({ keepBall: false })); assert.ok(m.same()); }
  assert.equal(m.heldWay, undefined);
  const mask = new Float32Array(M.sk.NB).fill(1); mask[8] = 0;
  const k = man();
  for (let d = 140; d <= 200; d += 10) { k.step(d, 0.5, contact({ mask })); assert.ok(k.same()); }
  const f = across();
  f.step(200, 1);
  assert.ok(f.same());
  assert.equal(f.heldWay.on, false);
});

test("the memory is made once and reused", () => {
  const m = across(), W = m.heldWay, a = W.a;
  m.step(200, 1);
  across(m);
  assert.equal(m.heldWay, W); assert.equal(W.a, a);
});

test("the animation core holds the carrier's way and forgets it on a cut or a new slot", () => {
  const P = M.plays.PLAYS.find((p) => p.id === "tackle");
  const play = M.plays.createPlay(JSON.parse(fs.readFileSync(path.join(__dirname, `fixtures/first-snaps/${P.date}.json`), "utf8")), { ...P, pre: 0.05 });
  const s = play.state;
  play.until(() => s.phase !== "presnap", "the snap");
  const who = s.offense.find((p) => p.pos !== "QB" && p.pos !== "OL").id;
  let deg = 140, on = true;
  const pose = M.sk.newPose(M.skel), out = new Map();
  const slot = () => ({
    update(v) {
      out.clear();
      const m = v.get(who);
      if (!m || !on) return out;
      M.sk.copy(pose, m.base);
      pose.q.set(M.v.qm(get(m.base.q), turn(deg)), ARM);
      out.set(who, { pose, ...contact({ w: 0.5 }) });
      return out;
    },
  });
  const core = M.core.createCore({ ...env, contact: slot() });
  let now = 1;
  const draw = (cut = false) => { play.tick(); now += DT; core.update({ state: s, theme: env.theme, now, lead: 0, cut }); assert.equal(core.contactError, null); return core.men.get(who); };
  // Degrees the drawn arm is turned from the base pose, the held way round.
  const held = (m) => {
    const rel = M.v.qm(M.v.qi(get(m.base.q)), get(m.pose.q));
    return (2 * Math.atan2(rel[2], rel[3])) / RAD;
  };
  const sweep = () => { for (deg = 140; deg <= 200; deg += 10) draw(); deg = 200; return core.men.get(who); };
  draw(true);
  assert.ok(Math.abs(held(sweep()) - 100) < 3, "held through the core");
  assert.ok(Math.abs(held(draw(true)) + 80) < 3, "a cut starts over");
  on = false; assert.equal(draw().heldWay.on, false);
  on = true; assert.ok(Math.abs(held(sweep()) - 100) < 3);
  core.setContact(slot());
  assert.ok(Math.abs(held(draw()) + 80) < 3, "a new slot starts over");
});
