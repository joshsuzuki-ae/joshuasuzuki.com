"use strict";

// Wrists in stances, the get-off, reactions and the huddle: a loose hand
// carries on from its forearm with the thumb leading the bend of the elbow.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const qb = path.join(__dirname, "..", "qb");
const load = (file) => import(pathToFileURL(path.join(qb, file)).href);
const bytes = (file) => { const b = fs.readFileSync(path.join(qb, file)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
const DT = 1 / 60;
const F = { x: 0, y: 0, face: 0, k: 1 };

const M = {};
let env, sk;
test.before(async () => {
  const files = {
    core: "gfx/anim/core.js", cap: "js/gameday/captured.js", gltf: "gfx/anim/gltf.js", themes: "js/render/teams.js",
    lib: "gfx/anim/locomotion/library.js", plays: "../scripts/gfx-preview/plays.js",
    Sk: "gfx/anim/skeleton.js", V: "gfx/anim/vec.js", Z: "gfx/football/ball-size.js",
    body: "gfx/anim/layers/stance/body.js", roles: "gfx/anim/layers/stance/roles.js", getoff: "gfx/anim/layers/stance/getoff.js",
    poser: "gfx/anim/layers/react/poser.js", moves: "gfx/anim/layers/react/moves.js", cast: "gfx/anim/layers/react/cast.js",
  };
  await Promise.all(Object.entries(files).map(async ([k, f]) => (M[k] = await load(f))));
  const models = { receiver: await M.gltf.parseGlb(bytes("gfx/anim/assets/receiver_lod1.glb"), false) };
  env = {
    clips: M.cap.parseClips(bytes("js/gameday/assets/mocap.bin")),
    theme: M.themes.resolveTheme({ playbook: "reid", seedKey: "wrist", kickoff: "day", weather: { kind: "clear" } }),
    builds: M.core.describeBuilds(models, M.lib.parseLibrary(bytes("gfx/anim/locomotion/assets/locomotion.bin"))),
  };
  sk = env.builds.receiver.sk;
});

const deg = (r) => (r * 180) / Math.PI;
const local = (pose, i, s = sk) => M.V.get4(pose.q, s.sides[i].hand * 4);
// How far the hand is rolled about the forearm at the wrist, in degrees.
function roll(pose, i, s = sk) {
  const { V } = M, S = s.sides[i], q = local(pose, i, s), fa = S.arm.L;
  const al = V.qm(V.between(V.qv(q, S.fwd), fa), q);
  return Math.abs(deg(V.angleAbout(V.perp(S.thumb, fa), V.perp(V.qv(al, S.thumb), fa), fa)));
}
// The whole roll off the elbow's neutral, forearm and wrist together.
function whole(fk, i, s = sk) {
  const { V, Sk } = M, S = s.sides[i], fa = V.norm(V.sub(Sk.P(fk, S.hand), Sk.P(fk, S.arm.b)));
  const neutral = V.qm(V.frame(fa, V.qv(Sk.Q(fk, S.arm.a), S.arm.H)), S.arm.invL), q = V.qm(V.qi(neutral), Sk.Q(fk, S.hand)), L = S.arm.L;
  const al = V.qm(V.between(V.qv(q, S.fwd), L), q);
  return Math.abs(deg(V.angleAbout(V.perp(S.thumb, L), V.perp(V.qv(al, S.thumb), L), L)));
}
// Sideways bend of the wrist, toward or away from the thumb.
function sideways(pose, i, s = sk) {
  const { V } = M, S = s.sides[i], back = V.qv(V.qi(local(pose, i, s)), S.arm.L);
  return Math.abs(deg(Math.atan2(V.dot(back, S.thumb), V.dot(back, S.fwd))));
}
const turn = (a, b) => deg(2 * Math.acos(Math.min(1, Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]))));
const dirOf = (fk, i, what) => M.V.qv(M.Sk.Q(fk, sk.sides[i].hand), sk.sides[i][what]);

const ROLES = { center: "three", guard: "three", tight3: "three", fullback3: "three", dtackle: "three", edge3: "three", nose: "three", tackle: "two", tight2: "two", wing: "two", wide: "wr", flanker: "wr", split: "wr", back: "rb", tailback: "rb", fullback: "rb", edge2: "lb", mug: "lb", backer: "lb", press: "db", off: "db", deep: "db", box: "db" };
const SEEDS = [3, 5, 11, 17, 29, 41, 58, 977];

function posed(role, seed, inside = 1) {
  const B = M.body.bodyOf(sk), G = M.getoff.createBody(B, 1);
  const S = M.roles.build(B, { role, kind: ROLES[role], inside, offense: true }, seed, { far: 8, ball: [0, 0.15, 0.33, 0.3] });
  M.getoff.settle(G, S, 0, 0, 0);
  M.getoff.wait(G, 0, 0, 0, 0, 0);
  M.getoff.draw(G, F, 0, true);
  return G;
}
const grip = (G, i) => G.abs[M.body.A0 + i * M.body.AN + M.body.GRIP];

function reacted(name, u, t, ball = false) {
  const { Sk, poser } = M, B = poser.createBody(), S = poser.createShape();
  const pose = Sk.copy(Sk.newPose(sk), under()), fk = Sk.fkOf(sk, pose, Sk.makeFK());
  poser.resetShape(S); S.flip = ball ? -1 : 1;
  M.moves.MOVES[name].fn(S, t, { a: u, b: u, c: u, d: u, ph: 1, girth: 0.05 });
  B.w = 1; B.stand = 1;
  if (ball) B.freeArm[1] = 0;
  poser.poseBody(B, S, sk, pose, fk, F, 0, true);
  if (ball) { poser.ballHand.a[0].set(S.a[0]); poser.carryBall(B, sk, pose, fk, F, 0, 1, M.Z.heldLength(), true); }
  return { pose, fk, S };
}
let base = null;
const under = () => (base ||= M.Sk.copy(M.Sk.newPose(sk), posed("deep", 3).out));

const snap = (id, pre) => {
  const P = M.plays.PLAYS.find((p) => p.id === id);
  return M.plays.createPlay(JSON.parse(fs.readFileSync(path.join(__dirname, `fixtures/first-snaps/${P.date}.json`), "utf8")), { ...P, pre });
};

test("an arm given no hand keeps a straight wrist, palm in and thumb forward", () => {
  const { Sk, V } = M, pose = Sk.newPose(sk), fk = Sk.fkOf(sk, pose, Sk.makeFK());
  for (const i of [0, 1]) {
    const S = sk.sides[i];
    Sk.setArm(sk, pose, fk, i, V.add(Sk.P(fk, S.arm.a), [S.sg * 0.05, -0.5, 0.05]), [S.sg * 0.3, 0, -1]);
    assert.ok(roll(pose, i) < 10, `wrist rolled ${roll(pose, i).toFixed(0)}°`);
    assert.ok(dirOf(fk, i, "palm")[0] * S.sg < -0.7, "palm faces in");
    assert.ok(dirOf(fk, i, "thumb")[2] > 0.4, "thumb points forward");
  }
});

test("the retargeted figure keeps its wrists straight too", () => {
  const c = M.core.createCore({ ...env, layers: false, locomotion: false }), p = snap("pass", 0.5);
  let d;
  for (let k = 0; k < 10; k++) { p.tick(); d = c.update({ state: p.state, theme: env.theme, now: 1 + k * DT, lead: 0, cut: k === 0 }); }
  const all = d.men.filter((m) => m.it.p !== p.state.qb).flatMap((m) => [roll(m.src, 0, m.sk), roll(m.src, 1, m.sk)]).sort((a, b) => a - b);
  assert.ok(all[all.length >> 1] < 30, `median wrist roll ${all[all.length >> 1].toFixed(0)}°`);
});

test("no stance twists a wrist or cocks it far sideways", () => {
  let loose = 0;
  for (const role of Object.keys(ROLES)) for (const seed of SEEDS) for (const inside of [1, -1]) {
    const G = posed(role, seed, inside);
    for (const i of [0, 1]) {
      const w = `${role} seed ${seed} hand ${i}`;
      assert.ok(roll(G.out, i) < 60 && whole(G.fk, i) < 110, `${w} rolled ${whole(G.fk, i).toFixed(0)}°`);
      if (grip(G, i) === 0) { loose++; assert.ok(roll(G.out, i) < 10, `${w} loose and rolled`); }
      if (role !== "center") assert.ok(sideways(G.out, i) < 45, `${w} bent ${sideways(G.out, i).toFixed(0)}° sideways`);
    }
  }
  assert.ok(loose > 100);
});

test("a lineman's free hand in a crouch faces across his body, thumb forward", () => {
  for (const seed of SEEDS) {
    const G = posed("guard", seed, 1), i = grip(G, 0) < grip(G, 1) ? 0 : 1, sg = sk.sides[i].sg;
    assert.ok(dirOf(G.fk, i, "palm")[0] * sg < -0.7, `seed ${seed}: palm faces across`);
    assert.ok(dirOf(G.fk, i, "thumb")[2] > 0.3, `seed ${seed}: thumb leads`);
  }
});

test("wrists come out of the stance without a jump", () => {
  const runs = [["guard", "set", -1.5], ["guard", "fire", 2.5], ["tackle", "set", -2], ["dtackle", "rush", 3], ["wide", "burst", 5], ["backer", "cover", -2], ["press", "cover", -2]];
  for (const [role, mode, speed] of runs) for (const seed of SEEDS.slice(0, 4)) {
    const G = posed(role, seed);
    let was = [local(G.out, 0), local(G.out, 1)], x = 0;
    M.getoff.launch(G, mode, 0, 0, false);
    for (let n = 1; n <= 45; n++) {
      const t = n * DT, v = speed * Math.min(1, t / 0.3); x += v * DT;
      if (mode === "rush" && t > 0.3) G.strikeTo = 1;
      M.getoff.drive(G, x, 0, v, 0, 0, t, DT); M.getoff.draw(G, { ...F, x }, DT);
      const now = [local(G.out, 0), local(G.out, 1)];
      for (const i of [0, 1]) {
        assert.ok(turn(was[i], now[i]) < 35, `${role} ${mode}: wrist turns ${turn(was[i], now[i]).toFixed(0)}° in a frame`);
        assert.ok(roll(G.out, i) < 60, `${role} ${mode}: wrist rolled`);
      }
      was = now;
    }
  }
});

test("no reaction or huddle pose twists a wrist", () => {
  let loose = 0;
  for (const name of Object.keys(M.moves.MOVES)) for (const u of [0.2, 0.6, 0.9]) for (const t of [0.15, 0.6, 1.1]) {
    const R = reacted(name, u, t);
    for (const i of [0, 1]) {
      const a = R.S.a[i];
      if (a[0] < 0.5) continue;
      assert.ok(roll(R.pose, i) < 100, `${name} hand ${i} rolled ${roll(R.pose, i).toFixed(0)}°`);
      if (a[14] === 0) { loose++; assert.ok(roll(R.pose, i) < 15, `${name} hand ${i} loose and rolled`); }
    }
  }
  assert.ok(loose > 300);
});

test("a hand eased between poses half a turn apart does not flip", () => {
  const { Sk, poser } = M, v = { a: 0.5, b: 0.5, c: 0.5, d: 0.5, ph: 1, girth: 0.05 };
  for (const [from, to] of [["shrug", "pump"], ["pump", "shrug"], ["sky", "collar"], ["collar", "sky"], ["huddleClasp", "urge"]]) {
    const B = poser.createBody(), S = poser.createShape(), pose = Sk.newPose(sk), fk = Sk.makeFK();
    let was = null;
    for (let n = 0; n < 90; n++) {
      Sk.copy(pose, under()); Sk.fkOf(sk, pose, fk);
      poser.resetShape(S); S.flip = 1;
      M.moves.MOVES[n < 40 ? from : to].fn(S, 0.6, v);
      if (n === 40) B.jump = true;
      B.w = Math.min(1, 0.02 + n / 24); B.stand = 1;
      poser.poseBody(B, S, sk, pose, fk, F, DT, n === 0);
      const now = [local(pose, 0), local(pose, 1)];
      for (const i of [0, 1]) {
        if (was) assert.ok(turn(was[i], now[i]) < 35, `${from} to ${to}: wrist turns ${turn(was[i], now[i]).toFixed(0)}° in a frame`);
        assert.ok(roll(pose, i) < 100, `${from} to ${to}: wrist rolled ${roll(pose, i).toFixed(0)}°`);
      }
      was = now;
    }
  }
});

test("a ball carried through a reaction stays in the palm", () => {
  const { V, Sk } = M, S = sk.sides[1];
  for (const name of M.cast.BALL_MOVES) {
    const R = reacted(name, 0.3, 0.6, true), off = V.sub(Sk.P(R.fk, 27), Sk.P(R.fk, S.hand));
    assert.ok(V.len(off) < 0.2, `${name}: ball ${V.len(off).toFixed(2)} from the wrist`);
    assert.ok(V.dot(off, dirOf(R.fk, 1, "palm")) > 0.03, `${name}: ball on the palm side`);
    assert.ok(roll(R.pose, 1) < 15, `${name}: wrist rolled`);
  }
});

test("wrists pass between stance, running and reactions without a jump", () => {
  const c = M.core.createCore({ ...env, layers: ["stance", "react"] }), p = snap("pass", 0.4), s = p.state;
  const was = new Map(), crossed = new Set();
  let now = 0, first = true, worst = 0, where = "", held = 0, after = 0;
  while (after < 1.5 && now < 20) {
    if (s.phase === "dead") after += DT; else p.tick();
    now += DT;
    const d = c.update({ state: s, theme: env.theme, now, lead: 0, cut: first });
    first = false;
    for (const m of d.men) {
      if (m.it.p === s.qb) continue;
      const q = [local(m.pose, 0, m.sk), local(m.pose, 1, m.sk)], lay = m.layer || "", o = was.get(m.id);
      let near = o ? o.near : 0;
      if (o && o.lay !== lay) { crossed.add(`${o.lay}>${lay}`); near = 30; }
      if (o && !m.cut && (lay || near > 0)) for (const i of [0, 1]) {
        const a = turn(o.q[i], q[i]);
        if (a > worst) { worst = a; where = `${m.id} ${o.lay}>${lay} at ${s.t.toFixed(2)}`; }
      }
      if (lay) for (const i of [0, 1]) { held++; assert.ok(roll(m.pose, i, m.sk) < 120, `${m.id} ${lay}: wrist rolled`); }
      was.set(m.id, { q, lay, near: near - 1 });
    }
  }
  assert.deepEqual(c.layerErrors, []);
  assert.ok(held > 1000);
  assert.ok(crossed.has("stance>") && crossed.has(">react"), [...crossed].join(" "));
  assert.ok(worst < 45, `wrist turns ${worst.toFixed(0)}° in a frame: ${where}`);
});
