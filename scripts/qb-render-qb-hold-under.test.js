"use strict";

// The quarterback's hands taking an under-center snap, seen from his own
// eyes (qb/gfx/anim/under/).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const qb = path.join(__dirname, "..", "qb");
const load = (file) => import(pathToFileURL(path.join(qb, file)).href);
const bytes = (file) => { const b = fs.readFileSync(path.join(qb, file)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };

let M, builds, clips, theme;
const DT = 1 / 60;
const DROP = ["2027-01-01", "shanahan"], FAKE = ["2027-01-20", "shanahan"], GUN = ["2027-01-12", "reid"];
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

test.before(async () => {
  const files = { core: "gfx/anim/core.js", cap: "js/gameday/captured.js", themes: "js/render/teams.js", lib: "gfx/anim/locomotion/library.js", pack: "gfx/players/pack.js",
    plays: "../scripts/gfx-preview/plays.js", engine: "js/sim/engine.js", sk: "gfx/anim/skeleton.js", vec: "gfx/anim/vec.js", grip: "gfx/anim/grip.js", ball: "gfx/anim/ball.js",
    handling: "gfx/football/handling.js", seen: "gfx/football/snap-eyes.js", under: "gfx/anim/under/hands.js", rig: "gfx/anim/under/rig.js",
    keys: "gfx/anim/under/keys.js", poses: "gfx/anim/layers/eyes/poses.js", clutch: "gfx/anim/layers/eyes/clutch.js" };
  M = Object.fromEntries(await Promise.all(Object.entries(files).map(async ([k, f]) => [k, await load(f)])));
  const h = (await M.pack.readPack(bytes("gfx/players/assets/players.bin"))).head, models = {};
  for (const [n, r] of Object.entries(h.rigs)) models[n] = { bones: h.bones, prims: [], extras: r.extras || {}, calibration: r.calibration };
  builds = M.core.describeBuilds(models, M.lib.parseLibrary(bytes("gfx/anim/locomotion/assets/locomotion.bin")));
  theme = M.themes.resolveTheme({ playbook: "shanahan", seedKey: "under", kickoff: "day", weather: { kind: "clear" } });
  clips = M.cap.parseClips(bytes("js/gameday/assets/mocap.bin"));
});

const days = {};
function newPlay([date, book]) {
  days[date] ||= JSON.parse(fs.readFileSync(path.join(__dirname, `fixtures/first-snaps/${date}.json`), "utf8"));
  return M.plays.createPlay(days[date], { book, pick: "hold", pre: 0.05 });
}
const newCore = (o = {}) => M.core.createCore({ clips, theme, builds, layers: ["eyes"], ...o });

// The game's camera waiting behind the quarterback, hiding his body until
// his drop reaches it. `shape` may alter what the core hands on.
function camera([date, book] = DROP, { aspect = 16 / 9, fov = 0, yaw = 0, pitch = 0, more = {}, opts = {}, shape = (d) => d, squad = null } = {}) {
  const play = newPlay([date, book]), s = play.state, core = newCore(opts), id = s.qb.id;
  const under = M.under.createUnderHands({ builds, theme, core, opts });
  const motion = M.ball.createBallMotion({ eyesBall: core.eyesBall });
  const keep = new Set([id, "o_C", s.byRole.rb && s.byRole.rb.id]);
  const others = [...s.offense, ...s.defense].filter((p) => !keep.has(p.id)).map((p) => p.id);
  const c = { play, s, core, under, id, now: 1, first: true, hidden: true, cam: [s.ballX, s.los - 1.85, 1.72], frames: [] };
  c.draw = (extra = {}, dt = DT) => {
    c.now += dt;
    const pre = s.phase === "presnap", t = pre ? 0 : s.t;
    c.hidden = pre || (s.phase === "live" && !s.qbSet && c.cam[1] < s.qb.y - (c.hidden ? 0.05 : 0.25) && (c.hidden || t < 0.1));
    const F = fov || 78 - 12 * Math.min(1, t / 1.2), p = -0.15 + 0.08 * Math.min(1, t / 0.45) + pitch, a = Math.PI / 2 + yaw;
    const fwd = [Math.cos(a) * Math.cos(p), Math.sin(a) * Math.cos(p), Math.sin(p)];
    const lens = { x: c.cam[0], y: c.cam[1], z: c.cam[2], fwd, fov: F, aspect };
    core.look(lens);
    const f = { state: s, theme, now: c.now, cut: c.first, eyes: id, steadyEye: true, hide: new Set(c.hidden ? [...others, id] : others), ...more, ...extra };
    c.first = false;
    const d = shape(core.update(f), id);
    const real = d.info.get(id) || null, man = d.men.find((m) => m.id === id) || null;
    const before = real && JSON.stringify([real.eye, real.look, real.ball, real.hands]);
    const joints = man && Array.from(man.pose.q).concat(Array.from(man.pose.p));
    let o = null, shown = d;
    if (squad) shown = under.draw(squad, f, d, lens);
    else { o = under.step(f, d, lens); if (o) shown = o.d; }
    if (under.error) throw under.error;
    if (real) assert.equal(JSON.stringify([d.info.get(id).eye, d.info.get(id).look, d.info.get(id).ball, d.info.get(id).hands]), before);
    if (man) assert.deepEqual(Array.from(man.pose.q).concat(Array.from(man.pose.p)), joints);
    const half = Math.tan((F * Math.PI) / 360);
    const view = { at: c.cam.slice(), ...M.handling.viewFrame(fwd), half, perYard: 720 / (2 * half), pxH: 720 };
    const ball = motion.step(f, shown, view);
    if (real) {
      if (c.seat) view.at = [c.cam[0] + real.eye[0] - c.seat[0], c.cam[1] + real.eye[1] - c.seat[1], c.cam[2]];
      c.cam = real.eye.slice();
    }
    c.seat = real ? real.eye.slice() : null;
    const keepOf = (i) => i && { ...i, ball: i.ball.slice(), hands: i.hands.map((h) => h.slice()), ballPose: i.ballPose && { nose: i.ballPose.nose.slice(), lace: i.ballPose.lace.slice() } };
    const body = shown.men.find((m) => m.id === id) || null;
    const see = (v) => M.seen.inView(view, v);
    const rb = s.byRole.rb && d.list.find((it) => it.p.id === s.byRole.rb.id);
    const q = { t, pre, back: rb ? rb.x - s.qb.x : 0, hidden: c.hidden, o, d, shown, real: keepOf(real), man, ball: ball && { ...ball, at: ball.at.slice(), pose: { nose: ball.pose.nose.slice(), lace: ball.pose.lace.slice() } }, view, see, v: ball && see(ball.at),
      body, info: keepOf(shown.info.get(id)), same: shown === d, inCore: d.info.has(id) || d.men.some((m) => m.id === id),
      trunk: o ? TRUNK.map((k) => see(joint(body, k))) : [], grip: body ? body.grip.on : 0, told: body ? body.grip.eyes : null };
    if (!pre) c.frames.push(q);
    return (c.last = q);
  };
  c.run = (until, extra = () => ({})) => {
    for (let n = 0; n < 600 && (s.phase === "presnap" || s.t < until); n++) { play.tick(); c.draw(extra(s)); }
    return c;
  };
  c.at = (t) => c.frames.find((q) => q.t >= t - 1e-6);
  return c;
}

const TRUNK = ["pelvis", "spine_01", "spine_02", "spine_03", "neck_01", "clavicle_l", "clavicle_r", "upperarm_l", "upperarm_r"];
const joint = (m, k) => M.sk.toWorld(m.frame, M.sk.P(m.fk, M.sk.B[k]));
function trunkHidden(q, aspect = 16 / 9) {
  q.trunk.forEach(([x, y, z], i) => {
    assert.ok(z <= 0 || y < -1.1 || Math.abs(x) > aspect + 0.2, `${TRUNK[i]} shows at ${x.toFixed(2)}, ${y.toFixed(2)} after ${q.t.toFixed(2)} s`);
  });
}
// The largest step the ball takes in the picture between frames.
function jump(frames) {
  let most = 0;
  for (let i = 1; i < frames.length; i++) most = Math.max(most, Math.hypot(frames[i].v[0] - frames[i - 1].v[0], frames[i].v[1] - frames[i - 1].v[1]));
  return most;
}
const held = (c) => c.frames.filter((q) => q.t >= M.under.TAKE.hit);
const handed = (c) => c.frames.findIndex((q, i) => i > 0 && !q.o && c.frames[i - 1].o);

let plain = null;
const drop = () => (plain ||= camera().run(1.4));

test("both hands meet the snap in the picture, the throwing hand on top", () => {
  const c = drop(), { hit } = M.under.TAKE;
  assert.ok(c.frames[0].hidden && c.frames[0].o && c.frames[0].o.hidden, "a stand-in while the body is hidden");
  assert.equal(c.at(0.08).ball.stage, "snap");
  const q = c.at(hit);
  assert.ok(q.hidden);
  assert.ok(Math.abs(q.v[0]) < 0.4 && q.v[1] < -0.55 && q.v[1] > -1, `met at ${q.v}`);
  const [l, r] = q.info.hands;
  for (const h of [l, r]) assert.ok(dist(h, q.ball.at) < q.ball.size * 0.8, "a hand on the ball");
  assert.ok(r[2] > q.ball.at[2] && l[2] < q.ball.at[2], "right hand over, left hand under");
  assert.ok(q.see(r)[1] > q.see(l)[1] && q.see(r)[1] > -1);
  assert.ok(c.at(hit + 0.05).grip > 0.9);
});

test("the ball is carried up into the real hold without vanishing or jumping", () => {
  const c = drop(), end = handed(c);
  assert.ok(end > 0 && c.frames[end].t < 1.3, "handed over");
  const run = held(c).filter((q) => q.t <= c.frames[end].t + 0.1);
  for (const q of run) {
    assert.ok(q.ball && q.ball.stage === `hold:${c.id}`, `held at ${q.t}`);
    assert.ok(dist(q.ball.at, q.info.ball) < 0.01);
    if (q.o && q.o.w < 0.5) assert.ok(q.v[1] > -1.1 && q.v[1] < (q.o.w > 0 ? 0 : -0.5), `in view at ${q.t}: ${q.v}`);
    if (q.o) trunkHidden(q);
  }
  assert.ok(jump(run) < 0.1, `jumped ${jump(run)}`);
  // Hands and joints arrive where the real body has them.
  const a = c.frames[end - 1];
  assert.ok(dist(a.info.ball, a.real.ball) < 0.01);
  for (const i of [0, 1]) assert.ok(dist(a.info.hands[i], a.real.hands[i]) < 0.03, `hand ${i} off by ${dist(a.info.hands[i], a.real.hands[i])}`);
  assert.ok(Math.abs(dot(a.info.ballPose.nose, a.real.ballPose.nose)) > 0.99);
  assert.ok(c.frames[end].same);
  assert.ok(c.frames.slice(end).every((q) => !q.o));
});

test("the camera's eye and the core's own bodies are left exactly as they were", () => {
  const c = drop();
  for (const q of c.frames) {
    if (q.hidden) assert.ok(!q.inCore);
    if (q.o && q.real) { assert.deepEqual(q.info.eye, q.real.eye); assert.ok(q.body !== q.man); }
  }
  const src = fs.readFileSync(path.join(qb, "gfx/anim/players.js"), "utf8");
  assert.match(src, /return \{ info: d\.info,/);
});

test("whatever hold the eyes layer makes is the one taken over", () => {
  // The same body with the ball turned end for end and shifted aside.
  const shape = (d, id) => {
    const m = d.men.find((o) => o.id === id);
    if (!m) return d;
    const pose = M.sk.copy(M.sk.newPose(m.sk), m.pose), fk = M.sk.makeFK();
    pose.p[0] -= 0.06; pose.p[1] += 0.04;
    M.sk.fkOf(m.sk, pose, fk);
    const sq = M.sk.Q(fk, M.sk.B.socket_ball);
    M.grip.setSocket(m.sk, pose, fk, M.sk.P(fk, M.sk.B.socket_ball), M.vec.qm(sq, M.vec.qa([1, 0, 0], Math.PI)), 1);
    const alt = { ...m, pose, fk }, info = new Map(d.info);
    info.set(id, M.rig.reportOf({ sk: m.sk, fk }, m.frame, d.info.get(id).ballSize, d.info.get(id)));
    return { ...d, men: d.men.map((o) => (o === m ? alt : o)), info };
  };
  const c = camera(DROP, { shape }).run(1.4), end = handed(c);
  assert.ok(end > 0);
  const a = c.frames[end - 1];
  assert.ok(dist(a.info.ball, a.real.ball) < 0.01);
  for (const i of [0, 1]) assert.ok(dist(a.info.hands[i], a.real.hands[i]) < 0.03);
  assert.ok(Math.abs(dot(a.info.ballPose.nose, a.real.ballPose.nose)) > 0.99);
  assert.ok(jump(held(c)) < 0.12, `jumped ${jump(held(c))}`);
  // A larger ball in the eyes.
  const big = camera(DROP, { opts: { eyes: { ball: 1.05 } } }).run(1.3);
  assert.ok(handed(big) > 0 && Math.abs(big.at(0.3).ball.size - big.at(1.2).ball.size) < 1e-6);
});

test("a carry that sizes the ball itself and fixes its leading end is met smoothly", () => {
  const shape = (d, id) => {
    const m = d.men.find((o) => o.id === id);
    if (!m || !d.info.get(id).ballPose) return d;
    const pose = M.sk.copy(M.sk.newPose(m.sk), m.pose), fk = M.sk.makeFK();
    M.sk.fkOf(m.sk, pose, fk);
    // Nose up, against the stand-in's own way of holding it.
    const sq = M.sk.Q(fk, M.sk.B.socket_ball);
    if (M.vec.qv(sq, [0, 0, 1])[1] < 0) M.grip.setSocket(m.sk, pose, fk, M.sk.P(fk, M.sk.B.socket_ball), M.vec.qm(sq, M.vec.qa([1, 0, 0], Math.PI)), 1);
    const eyes = { on: [0, 1], fit: [{}, {}], grow: 1, show: 0.3, locked: true };
    const alt = { ...m, pose, fk, grip: { ...m.grip, eyes } }, info = new Map(d.info);
    info.set(id, M.rig.reportOf({ sk: m.sk, fk }, m.frame, d.info.get(id).ballSize * 1.2, d.info.get(id)));
    return { ...d, men: d.men.map((o) => (o === m ? alt : o)), info };
  };
  const c = camera(DROP, { shape }).run(1.4), end = handed(c);
  assert.ok(end > 0);
  const run = held(c);
  for (let i = 1; i < run.length; i++) {
    assert.ok(Math.abs(run[i].ball.size / run[i - 1].ball.size - 1) < 0.03, `size jumped at ${run[i].t}`);
    assert.ok(dot(run[i].ball.pose.nose, run[i - 1].ball.pose.nose) > 0.8, `turned over at ${run[i].t}`);
  }
  const a = c.frames[end - 1];
  assert.ok(dot(a.info.ballPose.nose, a.real.ballPose.nose) > 0.99, "the same end leads");
  const first = c.frames.find((q) => q.o && q.man);
  assert.ok(first.told.on[0] > 0.9 && first.told.fit[0] === null, "both hands still hold");
  assert.equal(first.man.grip.eyes.on[0], 0);
});

test("a play fake holds the ball out to the back and brings it home", () => {
  const c = camera(FAKE).run(0.05), F = M.under.fakeOf(c.s);
  assert.ok(F && F.go > M.under.TAKE.hit && F.back > F.go + F.reach && F.home > F.back);
  c.run(F.up + 0.8);
  const out = c.at(F.go + F.reach + 0.05), home = c.at(F.home);
  assert.ok(Math.abs(out.v[0]) > 0.5 && Math.abs(out.v[0]) < 1.4, `offered at ${out.v}`);
  assert.equal(Math.sign(out.v[0]), Math.sign(out.back), "toward the back");
  assert.ok(Math.abs(home.v[0]) < 0.45);
  const end = handed(c);
  assert.ok(end > 0 && c.frames[end].t > F.home);
  for (const q of c.frames) if (q.o) trunkHidden(q);
  assert.ok(jump(held(c)) < 0.2, `jumped ${jump(held(c))}`);
  assert.equal(M.under.fakeOf(drop().s), null);
});

test("phones, looks aside and down keep the trunk out of the picture", () => {
  for (const o of [{ aspect: 0.46, fov: 98 }, { yaw: 0.7 }, { yaw: -0.7, pitch: -0.3 }, { pitch: 0.2 }]) {
    const c = camera(DROP, o).run(1.3), aspect = o.aspect || 16 / 9;
    const q = c.at(M.under.TAKE.hit);
    assert.ok(Math.abs(q.v[0]) < aspect && q.v[1] > -1.1 && q.v[1] < -0.3, `${JSON.stringify(o)} met at ${q.v}`);
    for (const f of c.frames) if (f.o && f.o.w < 0.6) trunkHidden(f, aspect);
    assert.ok(handed(c) > 0, JSON.stringify(o));
  }
});

test("a paused frame holds still, slow motion moves smoothly and a throw takes over at once", () => {
  const c = camera().run(0.6), was = c.last.info.ball.slice(), rel = (q) => q.info.ball.map((v, i) => v - q.view.at[i]);
  for (let i = 0; i < 3; i++) assert.deepEqual(c.draw({}, 0).info.ball, was);
  let prev = rel(c.last);
  for (let i = 0; i < 12; i++) {
    c.play.tick();
    for (let k = 0; k < 4; k++) {
      const q = c.draw({ lead: (k * DT) / 4 }, DT / 4);
      assert.ok(dist(rel(q), prev) < 0.04, `moved ${dist(rel(q), prev)}`);
      prev = rel(q);
    }
  }
  const w = camera().run(0.5), id = w.s.reads[0].id;
  w.run(1.1, () => ({ windup: { id, lob: false } }));
  assert.ok(!w.last.o, "a windup is the real body's");
  const e = camera(["2026-12-31", "johnson"]).run(0.1);
  assert.ok(M.engine.command(e.s, { type: "throw", id: e.s.reads[0].id, throwType: "bullet" }));
  e.run(1.0);
  assert.ok(e.s.throwInfo);
  assert.ok(e.frames.filter((q) => q.t > e.s.throwInfo.t + 0.12).every((q) => !q.o), "gone by the release");
  for (const q of held(e)) if (q.o && q.t < e.s.throwInfo.t && q.o.w < 0.5) assert.ok(q.v[1] > -1.1, `kept in view at ${q.t}`);
});

test("staged snaps, replays, other views and shotgun snaps are untouched", () => {
  const tape = { t: 0.1, step: 5, fraction: 0, phase: "live", holding: false, paused: false, duration: 3 };
  for (const extra of [{ replay: true, coach: true, steadyEye: undefined }, { replay: true }, { coach: true }, { eyes: undefined }, { steadyEye: undefined }, { contactReplay: true }]) {
    const c = camera().run(0.1, () => extra);
    assert.ok(c.frames.every((q) => !q.o), JSON.stringify(extra));
  }
  const c = camera().run(0.1), { d } = c.last, lens = { x: c.cam[0], y: c.cam[1], z: c.cam[2], fwd: [0, 1, 0], fov: 78, aspect: 1.7 };
  const f = { state: c.s, eyes: c.id, steadyEye: true, hide: new Set([c.id]) };
  assert.ok(M.under.liveEyes(f, d));
  assert.ok(!M.under.liveEyes({ ...f, tape }, d) && !M.under.liveEyes(f, { ...d, tape }));
  assert.ok(!M.under.liveEyes(f, { ...d, ctx: { ...d.ctx, replay: true } }));
  // Joined late, or from far off.
  const late = camera().run(0.3, (s) => (s.phase === "presnap" || s.t < 0.2 ? { eyes: undefined } : {}));
  assert.ok(late.frames.every((q) => !q.o));
  const fresh = M.under.createUnderHands({ builds, theme, core: c.core });
  assert.ok(!fresh.step(f, d, { ...lens, z: 12 }));
  assert.ok(fresh.step(f, d, lens));
  assert.ok(camera(GUN).run(0.1).frames.every((q) => !q.o));
  assert.equal(M.under.createUnderHands({ builds, theme, opts: { layers: false } }), null);
});

test("the squad draws the stand-in without a shadow and carries its fingers over", () => {
  const men = new Map(), squad = { men, list: null, update(list) {
    this.list = list;
    for (const m of list) {
      if (!men.has(m.id)) men.set(m.id, { cast: { visible: true }, of: null, seen: -1 });
      const me = men.get(m.id);
      me.fresh = me.of !== m || m.tick < me.seen; me.of = m; me.seen = m.tick;
    }
  } };
  const c = camera(DROP, { squad }).run(0.2), me = men.get(c.id);
  assert.ok(c.last.shown.underHands && !me.cast.visible && !me.fresh);
  let over = false;
  while (c.s.t < 1.4) {
    c.play.tick();
    const was = c.last.shown.underHands, q = c.draw();
    if (q.man) assert.ok(me.cast.visible && !me.fresh, `fresh at ${q.t}`);
    if (was && !q.shown.underHands) { over = true; assert.ok(me.of === q.man); }
  }
  assert.ok(over);
});

test("the hands arrive in the carry's grip, upright, with the same fingers and the laces in place", () => {
  const V = M.vec;
  // Where the laces lie from the line between the hands.
  const laces = (i) => { const n = i.ballPose.nose; return (V.angleAbout(V.norm(V.perp(i.ballPose.lace, n)), V.norm(V.perp(V.sub(i.hands[1], i.hands[0]), n)), n) * 180) / Math.PI; };
  for (const c of [drop(), camera(FAKE).run(2)]) {
    const end = handed(c), last = c.frames[end];
    assert.ok(end > 0);
    for (const q of held(c)) {
      assert.ok(q.told.fit[0] === last.told.fit[0] && q.told.fit[1] === last.told.fit[1], `fingers switched at ${q.t}`);
      if (q.real) assert.ok(q.real.ballPose.nose[2] < -0.85, `the carry leans over at ${q.t}`);
    }
    const first = c.frames.find((q) => q.o && q.real);
    assert.ok(Math.abs(laces(first.info) - laces(last.real)) < 25, `laces roll ${laces(first.info) - laces(last.real)}`);
  }
  // Once gathered, the stand-in holds it as the carry does.
  const f = M.rig.fitOf(drop().last.man.sk), { GATHER } = M.keys, h = M.rig.keyHold(f, GATHER, [0, 0, 0], 0.2, [0, 0, 0, 1]);
  const q = M.clutch.ballFrame(h.nose, h.lace);
  for (const [i, g] of [[0, M.poses.CARRY.l], [1, M.poses.CARRY.r]]) {
    const o = M.clutch.placeOn(f.knuckle, { ...g, out: V.qv(q, g.out), along: V.qv(q, g.along), seat: V.qv(q, g.seat) }, i, [0, 0, 0], h.nose, 0.2, 0, {});
    assert.ok(dist(h.hands[i].at, V.mad(o.wrist, o.fwd, f.palm)) < 1e-6);
  }
});

test("the stand-in draws the ball at the real carry's size from the start", () => {
  for (const c of [drop(), camera(FAKE, { more: { scale: 1.14, ballScale: 1.14 } }).run(2)]) {
    const early = c.at(0.3), late = c.last;
    assert.ok(early.o && early.hidden && !late.o);
    const real = late.real.ballSize * late.told.grow;
    assert.ok(Math.abs(late.told.grow - M.poses.GROW) < 1e-6 && late.told.grow > 1);
    assert.ok(Math.abs(early.ball.size - real) < 1e-6, `${early.ball.size} against ${real}`);
    assert.ok(Math.abs(late.ball.size - real) < 1e-6);
    for (const q of held(c)) assert.ok(Math.abs(q.ball.size - real) < 1e-6, `resized at ${q.t}`);
  }
});

test("a fault in drawing the stand-in's ball turns the stand-in off and leaves the frame whole", (t) => {
  t.mock.method(console, "warn", () => {});
  const c = camera().run(0.3), { d, o, view } = c.last;
  const f = { state: c.s, theme, now: c.now, eyes: c.id, steadyEye: true, hide: new Set([c.id]) };
  const fault = { s: c.s, b: c.s.ball, who: c.id, last: { stage: "snap" } }, hands = { hold() { throw new Error("fault"); } };
  assert.equal(o.d.underHands.ball(fault, hands), null);
  assert.match(String(c.under.error), /fault/);
  assert.ok(!c.under.active);
  assert.equal(o.d.underHands.ball(fault, hands), null);
  assert.equal(c.under.step(f, d, { x: c.cam[0], y: c.cam[1], z: c.cam[2], fwd: [0, 1, 0], fov: 78, aspect: 1.7 }), null);
  M.ball.createBallMotion({ eyesBall: c.core.eyesBall }).step(f, o.d, view);
});
