"use strict";

// The quarterback's throw seen from outside (qb/gfx/anim/layers/passer/).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const qb = path.join(__dirname, "..", "qb");
const load = (file) => import(pathToFileURL(path.join(qb, file)).href);
const bytes = (file) => { const b = fs.readFileSync(path.join(qb, file)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };

const M = {};
let make, day;
test.before(async () => {
  const files = {
    core: "gfx/anim/core.js", cap: "js/gameday/captured.js", gltf: "gfx/anim/gltf.js", teams: "js/render/teams.js",
    lib: "gfx/anim/locomotion/library.js", sk: "gfx/anim/skeleton.js", vec: "gfx/anim/vec.js", motion: "js/gameday/motion.js",
    ball: "js/gameday/ball.js", plays: "../scripts/gfx-preview/plays.js", stroke: "gfx/anim/layers/passer/stroke.js",
    plan: "gfx/anim/layers/passer/plan.js", throws: "gfx/anim/qb-throw.js", avoid: "gfx/anim/avoid.js",
    style: "gfx/anim/layers/throw/style.js",
  };
  await Promise.all(Object.entries(files).map(async ([k, f]) => (M[k] = await load(f))));
  const builds = M.core.describeBuilds({ quarterback: await M.gltf.parseGlb(bytes("gfx/anim/assets/quarterback_lod1.glb"), false) }, M.lib.parseLibrary(bytes("gfx/anim/locomotion/assets/locomotion.bin")));
  M.theme = M.teams.resolveTheme({ playbook: "reid", seedKey: "passer", kickoff: "day", weather: { kind: "clear" } });
  const clips = M.cap.parseClips(bytes("js/gameday/assets/mocap.bin"));
  make = () => M.core.createCore({ clips, theme: M.theme, builds });
  day = fs.readFileSync(path.join(__dirname, `fixtures/first-snaps/${M.plays.PLAYS[0].date}.json`), "utf8");
});

const DT = 1 / 60;
const snap = () => M.plays.createPlay(JSON.parse(day), { ...M.plays.PLAYS[0], pre: 0.05 });
const alone = (s) => new Set([...s.offense, ...s.defense].filter((p) => p !== s.qb).map((p) => p.id));
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

// What matters of the drawn quarterback.
function read(d, s) {
  const m = d.men.find((x) => x.id === s.qb.id), I = d.info.get(s.qb.id);
  assert.ok(m.fk.gp.every(Number.isFinite), "finite pose");
  const at = (b) => M.sk.toWorld(m.frame, M.sk.P(m.fk, b));
  const yaw = (b) => { const l = M.vec.qv(M.sk.Q(m.fk, b), [1, 0, 0]); return m.frame.face - Math.atan2(l[2], l[0]); };
  const hip = at(1), rel = (p) => p.map((v, i) => (v - hip[i]) / m.frame.k);
  return { m, I, t: d.play.t, hand: I.hands[1], chest: I.chest, hipYaw: yaw(1), chestYaw: yaw(4), feet: [at(14), at(24)],
    shape: [rel(I.hands[0]), rel(I.hands[1]), rel(at(14)), rel(at(24))], layer: m.layer };
}
const apart = (a, b) => Math.max(...a.shape.map((p, i) => dist(p, b.shape[i])));

function live(core, play, { from = 0, until = Infinity, windup = null, each, ...more } = {}) {
  const s = play.state, hide = alone(s);
  while (from && !play.over && (s.phase === "presnap" || s.t < from)) play.tick();
  let now = 0, i = 0;
  while (!play.over && (s.phase === "presnap" || s.t < until)) {
    play.tick(); now += DT;
    const d = core.update({ state: s, theme: M.theme, now, cut: i++ === 0, hide, windup: windup && s.phase === "live" ? windup(s) : null, ...more });
    if (each && s.phase !== "presnap") each(read(d, s), s);
  }
  assert.deepEqual(core.layerErrors, []);
  return now;
}

function tape(core, play, { now = 100, ...more } = {}) {
  const s = play.state, hide = alone(s), ti = s.throwInfo;
  const rel = ti.t + M.motion.releaseLag(s.ball);
  const aim = Math.atan2(ti.aim.y - ti.qb.y, ti.aim.x - ti.qb.x);
  const show = (t, { dt = DT, cut = false, held = false } = {}) => {
    const n = play.frames.length, x = Math.max(0, Math.min(n - 1, t * 60 - 1)), i = Math.floor(x), f = play.frames[i];
    play.show(i); now += dt;
    const d = core.update({ state: s, theme: M.theme, now, replay: true, cut, hide, ...more,
      tape: { t: (x + 1) / 60, step: i, fraction: x - i, phase: ["live", "air", "yac", "dead"][f[f.length - 1]], holding: held } });
    return read(d, s);
  };
  const run = (from, to, { fps = 60, speed = 1 } = {}) => {
    const out = [];
    for (let i = 0, t = from; t <= to + 1e-9; t = from + (++i * speed) / fps) out.push({ ...show(rel + t, { dt: 1 / fps, cut: i === 0 }), r: t });
    assert.deepEqual(core.layerErrors, []);
    return out;
  };
  return { show: (r, o) => show(rel + r, o), run, aim, rel };
}
const near = (frames, r) => frames.reduce((a, b) => (Math.abs(b.r - r) < Math.abs(a.r - r) ? b : a));
const raised = (f) => (f.hand[2] - f.chest[2]) / f.m.frame.k;
const pop = (frames) => {
  let worst = 0;
  for (let i = 2; i < frames.length; i++) {
    const [a, b, c] = [frames[i - 2], frames[i - 1], frames[i]];
    worst = Math.max(worst, Math.hypot(...c.hand.map((v, j) => v - 2 * b.hand[j] + a.hand[j])) / c.m.frame.k);
  }
  return worst;
};

// Now and then a bullet is thrown sidearm. Shifting when it was called for
// by a few frames picks the overhand or the sidearm form of the same throw.
function thrown(play, sidearm = false) {
  const s = play.state, ti = s.throwInfo, m = tape(make(), play).show(0, { cut: true }).m;
  const dist = Number.isFinite(ti.dist) && ti.dist > 0 ? ti.dist : Math.hypot(ti.aim.x - ti.qb.x, ti.aim.y - ti.qb.y);
  const name = M.throws.pickThrow(ti, dist, 0, m.seed).name;
  for (let i = 0; i < 300; i++) {
    const T = i ? { ...ti, commandT: (ti.commandT ?? ti.t) - i / 60 } : ti;
    if (!!M.style.styleOf(T, dist, 0, name, M.style.keyOf(T, m.seed)).sidearm === sidearm) { s.throwInfo = T; return play; }
  }
  assert.fail(`no ${sidearm ? "sidearm" : "overhand"} form of this throw`);
}

function checkThrow(T, frames, sidearm = false) {
  const cock = near(frames, -0.2), out = near(frames, 0);
  assert.equal(out.layer, "passer");
  assert.equal(!!out.m.qb.th.S.sidearm, sidearm);
  if (sidearm) {
    // A sidearm takes the ball back low behind him.
    const ahead = ((cock.hand[0] - cock.chest[0]) * Math.cos(T.aim) + (cock.hand[1] - cock.chest[1]) * Math.sin(T.aim)) / cock.m.frame.k;
    assert.ok(ahead < -0.4 && raised(cock) < 0.1, `the ball is back low before the release (${ahead}, ${raised(cock)})`);
  } else assert.ok(raised(cock) > 0.1, `the ball is up before the release (${raised(cock)})`);
  assert.ok(Math.max(...frames.filter((f) => f.r < 0).map((f) => wrap(f.hipYaw - f.chestYaw))) > 0.25, "hips open ahead of the shoulders");
  assert.ok(Math.abs(wrap(out.chestYaw - T.aim)) < 0.35, "chest faces the target at release");
  const a = near(frames, -0.05), b = near(frames, 0.05);
  const dir = Math.atan2(b.hand[1] - b.chest[1] - (a.hand[1] - a.chest[1]), b.hand[0] - b.chest[0] - (a.hand[0] - a.chest[0]));
  assert.ok(Math.abs(wrap(dir - T.aim)) < 0.5, "the hand drives at the target");
  for (const f of frames) if (f.r > -0.5 && f.r < -0.02) assert.ok(f.I.ballPose, `the ball stays on the socket at ${f.r}`);
  const fw = [Math.cos(T.aim), Math.sin(T.aim)];
  assert.ok(((out.feet[0][0] - out.feet[1][0]) * fw[0] + (out.feet[0][1] - out.feet[1][1]) * fw[1]) / out.m.frame.k > 0.5, "he has stridden toward the target");
}

test("the stroke is a smooth function of time, however short the windup", () => {
  const { strokeBody, strokeArm, before, after, shapeOf, BEGIN } = M.stroke;
  for (const name of Object.keys(M.throws.STYLES)) {
    const S = shapeOf({ ...M.throws.STYLES[name], name });
    let last = null;
    for (let u = BEGIN; u < 0.8; u += 0.005) {
      const B = strokeBody(S, u), A = strokeArm(S, u, B.off);
      assert.ok([B.hip, B.chest, B.lean, B.drive, ...A.p, ...A.e, ...A.n].every(Number.isFinite), name);
      if (last) assert.ok(Math.abs(B.chest - last.chest) < 0.1 && dist(A.p, last.p) < 0.1, `${name} at ${u}`);
      last = { chest: B.chest, p: A.p };
    }
    assert.equal(after(S, 0), 0);
  }
  for (const W of [0.14, 0.25, 0.4, 0.55]) {
    let prev = -Infinity;
    for (let i = 0; i <= 50; i++) { const u = before(-W + (W * i) / 50, W, W < 0.5 ? -0.42 : BEGIN); assert.ok(u >= prev - 1e-9); prev = u; }
    assert.ok(Math.abs(prev) < 1e-9, "reaches the release on time");
  }
});

test("laid-out footwork moves without jumps and plants for the release", () => {
  const S = M.stroke.shapeOf({ ...M.throws.STYLES.drive, name: "drive" });
  const G = M.plan.layFeet(S, 1.2, [20, 30], 1, 0.15, -0.55, null, [20, 30]);
  for (const i of [0, 1]) {
    let o = {}, was = null;
    for (let u = -0.6; u < G.end; u += 0.004) {
      const x = M.plan.footAt(G, i, u, o);
      if (was) assert.ok(Math.hypot(o.x - was.x, o.y - was.y, o.lift - was.lift) < 0.05, `foot ${i} at ${u}`);
      if (i === 0 && Math.abs(u) < 0.05) assert.equal(x, -1, "front foot down");
      was = { ...o };
    }
  }
});

test("a tape shows the whole windup, also when cut into, held or scrubbed", () => {
  const core = make(), play = snap();
  const now = live(core, play, { eyes: play.state.qb.id });
  const T = tape(core, thrown(play), { now });
  const frames = T.run(-1, 1.4);
  checkThrow(T, frames);
  assert.ok(pop(frames) < 0.12, `smooth hand (${pop(frames)})`);

  for (const r of [-0.3, -0.15, 0, 0.3]) {
    const f = near(frames, r), c = T.show(f.r, { cut: true });
    assert.ok(apart(f, c) < 0.2, `a cut to ${r} finds the same pose (${apart(f, c)})`);
  }
  // Held.
  T.run(-0.8, -0.2);
  const h = T.show(-0.2 + DT, { held: true });
  for (let i = 0; i < 5; i++) assert.ok(apart(h, T.show(-0.2 + DT, { held: true })) < 1e-4);
  // Scrubbed back and forth.
  for (let r = 0.4; r > -0.7; r -= 0.04) T.show(r, { held: true });
  for (let r = -0.7; r < 0.4; r += 0.02) T.show(r, { held: true });
  const back = near(frames, -0.2);
  assert.ok(dist(T.show(back.r, { held: true }).shape[1], back.shape[1]) < 0.15);
  assert.deepEqual(core.layerErrors, []);
});

test("a tape nobody watched live, at other rates and sizes", () => {
  const play = thrown(snap().finish());
  const T = tape(make(), play);
  const frames = T.run(-1, 0.5);
  checkThrow(T, frames);
  const ref = near(frames, 0);
  for (const [o, more] of [[{ fps: 20 }, {}], [{ fps: 144 }, { scale: 1.75, ballScale: 1.5 }], [{ speed: 0.25 }, { scale: 1.14 }]]) {
    const got = tape(make(), play, more).run(o.speed ? -0.4 : -0.8, 0.1, o), f = near(got, 0);
    assert.ok(dist(f.shape[1], ref.shape[1]) < 0.25, `same release at ${JSON.stringify(o)} (${dist(f.shape[1], ref.shape[1])})`);
  }
});

test("a sidearm takes the ball back low and keeps the rest of the throw", () => {
  const play = snap().finish(), ti = play.state.throwInfo;
  // Firm, mid-range and under pressure, where a sidearm is likeliest.
  play.state.throwInfo = { ...ti, type: "bullet", dist: 20, pressure: "muddy", hit: false };
  const T = tape(make(), thrown(play, true)), frames = T.run(-1, 1.4);
  checkThrow(T, frames, true);
  assert.ok(pop(frames) < 0.12, `smooth hand (${pop(frames)})`);
});

test("the hands meet the snap on his midline and close in time", () => {
  const play = snap(), span = M.ball.snapDuration(play.state);
  let seen = 0;
  live(make(), play, { until: span + 0.1, each: (f, s) => {
    const k = s.t / span;
    if (k > 1) return;
    const mid = (f.I.hands[0][0] + f.I.hands[1][0]) / 2;
    assert.ok(Math.abs(mid - s.qb.x) < 0.12, `hands ${mid - s.qb.x} off the midline at ${k}`);
    if (k >= 0.7) { seen++; assert.ok(f.m.grip.on > 0.95 && f.I.ballPose, `grip closed at ${k}`); }
  } });
  assert.ok(seen > 0);
});

test("a held throw winds up live and lets go smoothly", () => {
  const ti = snap().finish().state.throwInfo, cmd = ti.commandT ?? ti.t;
  const watch = (windup, until = ti.t + 0.6) => { const out = []; live(make(), snap(), { from: cmd - 1.5, until, windup, each: (f) => out.push(f) }); return out; };
  const plain = watch(null), held = watch((s) => (s.t > cmd - 0.4 ? { id: ti.targetId, lob: true } : null));
  const at = (fr, t) => fr.find((f) => f.t >= t - 1e-6);
  assert.ok(raised(at(held, cmd - 0.05)) > raised(at(plain, cmd - 0.05)) + 0.1, "the ball comes up while held");
  assert.ok(pop(held.filter((f) => f.t > cmd - 0.6)) < 0.16, `smooth (${pop(held)})`);
  for (const f of held) if (f.t > cmd - 0.4 && f.t < ti.t + 0.05) assert.ok(f.I.ballPose);
  // Let go without throwing, he settles back.
  const off = watch((s) => (s.t > cmd - 1 && s.t < cmd - 0.7 ? { id: ti.targetId, lob: false } : null), cmd);
  assert.ok(pop(off.filter((f) => f.t > cmd - 1.1 && f.t < cmd)) < 0.12);
  assert.ok(dist(at(off, cmd - 0.1).shape[1], at(plain, cmd - 0.1).shape[1]) < 0.15);
});

test("a quick tap still turns him onto the target", () => {
  const ti = snap().finish().state.throwInfo, cmd = ti.commandT ?? ti.t, out = [];
  const aim = Math.atan2(ti.aim.y - ti.qb.y, ti.aim.x - ti.qb.x);
  live(make(), snap(), { from: cmd - 1.2, until: ti.t + 0.5, windup: (s) => (s.t > cmd - 0.1 ? { id: ti.targetId, lob: false } : null), each: (f) => f.t > cmd - 0.3 && out.push(f) });
  const rel = out.find((f) => f.t >= ti.t + 0.1 - 1e-6);
  assert.ok(Math.abs(wrap(rel.chestYaw - aim)) < 0.4, `chest ${wrap(rel.chestYaw - aim)} off the target`);
  assert.ok(pop(out) < 0.16, `smooth hand (${pop(out)})`);
  assert.ok(pop(out.map((f) => ({ ...f, hand: f.chest }))) < 0.05, "smooth chest");
});

// A back running straight past a standing quarterback, with or without a
// lineman standing where the way round would take him.
function goRound({ dt = DT, scale = 1, blocked = true, from = -6, hold = false } = {}) {
  const man = (id, pos, x, y, vy = 0) => ({ id, pos, side: "O", x: x * scale, y: y * scale, vx: 0, vy, attrs: { speed: 8 } });
  const qb = man("qb", "QB", 0, 0), rb = man("rb", "RB", 0.2, from, 8), ol = man("ol", "OL", 0.85, 2.2);
  const offense = blocked ? [qb, rb, ol] : [qb, rb];
  const s = { t: 0.5, phase: "live", qb, offense, drop: {}, qbSet: true, byId: {}, ball: {} };
  const around = M.avoid.createAvoid(), out = { qb: Infinity, ol: Infinity, most: 0, back: 0, left: 0 };
  const frame = (d, cut = false) => {
    const list = offense.map((p) => ({ p, x: p.x, y: p.y, pose: { kind: "run" } }));
    around(list, { state: s, playDt: d }, scale, d, cut);
    return list[1];
  };
  let was = 0;
  for (let i = 0; rb.y < 6 * scale; i++, s.t += dt, rb.y += rb.vy * dt) {
    const b = frame(dt, i === 0), o = b.avoid ? Math.hypot(b.avoid[0], b.avoid[1]) / scale : 0;
    assert.ok(Number.isFinite(b.x + b.y));
    if (hold && i % 10 === 5) assert.equal(frame(0).x, b.x, "held still");
    out.qb = Math.min(out.qb, Math.hypot(b.x, b.y) / scale);
    out.ol = Math.min(out.ol, Math.hypot(b.x - ol.x, b.y - ol.y) / scale);
    out.most = Math.max(out.most, o);
    if (i) out.back = Math.max(out.back, (was - o) / dt);
    if (rb.y > ol.y) out.left = Math.max(out.left, o);
    was = o;
  }
  return out;
}

test("a back going round the quarterback cuts back in before a lineman", () => {
  const open = goRound({ blocked: false });
  assert.ok(open.qb > 0.85 && open.back < 2.1, "eases back when the way is open");
  for (const o of [{ hold: true }, { dt: 1 / 20 }, { dt: 1 / 144 }, { dt: 0.004 }, { scale: 1.14 }, { scale: 1.75 }, { from: -3 }]) {
    const r = goRound(o), what = `${JSON.stringify(o)} ${JSON.stringify(r)}`;
    assert.ok(r.qb > 0.7 && r.most > 0.5, `clears the quarterback ${what}`);
    assert.ok(r.ol > 0.6 && r.left < 0.05, `clears the lineman ${what}`);
    assert.ok(r.back > (o.scale > 1.5 ? 2.5 : 3.2) && r.back < 4.1, `cuts back in ${what}`);
  }
});
