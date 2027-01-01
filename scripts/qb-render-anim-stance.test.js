"use strict";

// Stances before the snap and the get-off (qb/gfx/anim/layers/stance.js).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const qb = path.join(__dirname, "..", "qb");
const load = (file) => import(pathToFileURL(path.join(qb, file)).href);
const bytes = (file) => { const b = fs.readFileSync(path.join(qb, file)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
const DT = 1 / 60;

const M = {};
let env, live;
test.before(async () => {
  const files = {
    core: "gfx/anim/core.js", cap: "js/gameday/captured.js", gltf: "gfx/anim/gltf.js", themes: "js/render/teams.js",
    lib: "gfx/anim/locomotion/library.js", ball: "js/gameday/ball.js", engine: "js/sim/engine.js", knobs: "js/sim/knobs.js",
    body: "gfx/anim/layers/stance/body.js", roles: "gfx/anim/layers/stance/roles.js", getoff: "gfx/anim/layers/stance/getoff.js",
    plays: "../scripts/gfx-preview/plays.js",
  };
  await Promise.all(Object.entries(files).map(async ([k, f]) => (M[k] = await load(f))));
  const models = { receiver: await M.gltf.parseGlb(bytes("gfx/anim/assets/receiver_lod1.glb"), false) };
  env = {
    clips: M.cap.parseClips(bytes("js/gameday/assets/mocap.bin")),
    theme: M.themes.resolveTheme({ playbook: "reid", seedKey: "stance", kickoff: "day", weather: { kind: "clear" } }),
    builds: M.core.describeBuilds(models, M.lib.parseLibrary(bytes("gfx/anim/locomotion/assets/locomotion.bin"))),
  };
});

const core = (layers = ["stance"]) => M.core.createCore({ ...env, layers });
const snap = (pre = 1, spec = M.plays.PLAYS[0]) => M.plays.createPlay(JSON.parse(fs.readFileSync(path.join(__dirname, `fixtures/first-snaps/${spec.date}.json`), "utf8")), { ...spec, pre });
const driven = (d) => d.men.filter((m) => m.layer === "stance");
const pads = (m) => (m.fk.gp[25] + m.fk.gp[55]) / 2;
// A few joints in world space.
function joints(m) {
  const g = m.fk.gp, f = m.frame, c = Math.cos(f.face) * f.k, n = Math.sin(f.face) * f.k, out = [];
  for (const b of [1, 6, 8, 10, 14, 18, 20, 24]) out.push(f.x + g[b * 3 + 2] * c - g[b * 3] * n, f.y + g[b * 3 + 2] * n + g[b * 3] * c, g[b * 3 + 1] * f.k);
  return out;
}
const gap = (a, b) => { let e = 0; for (let i = 0; i < a.length; i += 3) e += Math.hypot(a[i] - b[i], a[i + 1] - b[i + 1], a[i + 2] - b[i + 2]); return e / (a.length / 3); };
const shot = (d) => new Map(d.men.map((m) => [m.id, { j: joints(m), on: m.layer === "stance", pads: pads(m), pos: m.it.p.pos, stance: m.intent.stance }]));

// Plays one snap live once and keeps what the tests look at.
function played() {
  if (live) return live;
  const c = core(), play = snap(1.5), s = play.state, at = {};
  let now = 0, first = true, pre = null, ball = null, kinds = [], qbOn = false, moved = 0, last = null;
  while (!play.over && (s.phase === "presnap" || s.t < 1.5)) {
    play.tick(); now += DT;
    const d = c.update({ state: s, theme: env.theme, now, lead: 0, cut: first });
    first = false;
    if (d.men.some((m) => m.it.p === s.qb && m.layer === "stance")) qbOn = true;
    if (s.phase === "presnap") {
      const now2 = shot(d);
      if (last) for (const m of d.men) if (m.it.p.side === "O" && m.layer) moved = Math.max(moved, gap(last.get(m.id).j, now2.get(m.id).j) / DT);
      last = pre = now2;
      const info = d.info.get("o_C");
      ball = { ...M.ball.centerSpot(s, info), hands: info.hands.map((h) => [...h]) };
      const ctx = { qbUnder: s.qb.y > s.los - 2.2, teL: false, teR: false };
      for (const p of s.offense) if (M.roles.inlineTight(p, s, p.x, p.y)) ctx[p.x < s.ballX ? "teL" : "teR"] = true;
      kinds = d.men.filter((m) => m.intent.stance).map((m) => [m.id, m.intent.stance, M.roles.classify(m.it.p, s, m.it.p.x, m.it.p.y, ctx).kind]);
    } else at[Math.round(s.t * 60)] = shot(d);
  }
  play.finish();
  return (live = { c, play, s, pre, at, ball, kinds, qbOn, moved });
}

const ROLES = { center: "three", guard: "three", tight3: "three", fullback3: "three", dtackle: "three", edge3: "three", nose: "three", tackle: "two", tight2: "two", wing: "two", wide: "wr", flanker: "wr", split: "wr", back: "rb", tailback: "rb", fullback: "rb", edge2: "lb", mug: "lb", backer: "lb", press: "db", off: "db", deep: "db", box: "db" };

function posed(role, seed, inside = 1, clock = 0) {
  const B = M.body.bodyOf(env.builds.receiver.sk), G = M.getoff.createBody(B, 1);
  const S = M.roles.build(B, { role, kind: ROLES[role], inside, offense: true }, seed, { far: 8, ball: [0, 0.15, 0.33, 0.3] });
  M.getoff.settle(G, S, 0, 0, 0);
  M.getoff.wait(G, 0, 0, 0, clock, 0);
  M.getoff.draw(G, { x: 0, y: 0, face: 0, k: 1 }, 0, true);
  return G;
}

test("every stance is a sound pose, its own for each player", () => {
  const sk = env.builds.receiver.sk;
  for (const role of Object.keys(ROLES)) for (const inside of [1, -1]) {
    const a = posed(role, 11, inside), b = posed(role, 977, inside), g = a.fk.gp;
    assert.ok(g.every(Number.isFinite), role);
    assert.ok(g[4] > 0.55 && g[4] < 1.15, `${role} hips at ${g[4]}`);
    for (const S of sk.sides) {
      assert.ok(g[S.foot * 3 + 1] < S.ankle + 0.15 && g[S.toe * 3 + 1] > -0.03, `${role} foot on the turf`);
      assert.ok(g[S.hand * 3 + 1] > 0.03, `${role} hand above the turf`);
    }
    if (ROLES[role] === "three") assert.ok(Math.min(g[31], g[61]) < 0.45, `${role} has a hand down`);
    let diff = 0; for (let i = 0; i < g.length; i++) diff = Math.max(diff, Math.abs(g[i] - b.fk.gp[i]));
    assert.ok(diff > 0.01, `${role} varies`);
  }
});

test("a waiting player breathes and looks about without moving his feet", () => {
  for (const role of ["guard", "wide", "backer", "off"]) {
    const a = posed(role, 5, 1, 0).fk.gp, b = posed(role, 5, 1, 1.3).fk.gp;
    const d = (i) => Math.hypot(a[i * 3] - b[i * 3], a[i * 3 + 1] - b[i * 3 + 1], a[i * 3 + 2] - b[i * 3 + 2]);
    assert.ok(d(14) < 0.005 && d(24) < 0.005, `${role} feet stay`);
    assert.ok(d(6) + d(8) > 0.002, `${role} is alive`);
    assert.ok(d(1) < 0.1, `${role} stays put`);
  }
});

test("everyone but the quarterback takes the stance the game gives him", () => {
  const L = played();
  assert.deepEqual(L.c.layerErrors, []);
  assert.ok(!L.qbOn);
  assert.ok([...L.pre.values()].filter((v) => v.on).length >= 19);
  for (const [id, was, is] of L.kinds) assert.equal(is, was, id);
  assert.ok(L.moved < 0.5, `offense moves at ${L.moved} yd/s before the snap`);
});

test("the center holds the ball where the game spots it", () => {
  const { s, ball } = played();
  assert.equal(ball.spotted, false);
  const mx = (ball.hands[0][0] + ball.hands[1][0]) / 2, my = (ball.hands[0][1] + ball.hands[1][1]) / 2;
  assert.ok(Math.abs(mx - s.ballX) < 0.04 && Math.abs(my - (s.los - 0.055)) < 0.04, `midpoint off by ${mx - s.ballX}, ${my - s.los}`);
  assert.ok(Math.min(...ball.hands.map((h) => Math.hypot(h[0] - ball.x, h[1] - ball.y, h[2] - ball.z))) < 0.2);
});

test("linemen stay low out of the snap and are handed over within a second and a half", () => {
  const L = played(), low = [...L.pre].filter(([, v]) => v.stance === "three").map(([id]) => id);
  assert.ok(low.length >= 4);
  const mean = (k) => low.reduce((a, id) => a + L.at[k].get(id).pads, 0) / low.length;
  assert.ok(mean(24) < 1.4, `pads at ${mean(24)} after 0.4 s`);
  assert.ok([...L.at[12].values()].some((v) => v.on));
  assert.ok(![...L.at[85].values()].some((v) => v.on));
  for (let k = 2; k < 40; k++) for (const [id, v] of L.at[k]) if (v.on && L.at[k - 1].get(id).on) assert.ok(gap(v.j, L.at[k - 1].get(id).j) < 0.25, `${id} jumps at ${k}`);
});

test("a replay cut in at the snap begins from the stance", () => {
  const L = played();
  let now = 100;
  const show = (c, k, cut, held = false) => {
    L.play.show(k - 1); now += DT;
    return c.update({ state: L.s, theme: env.theme, now, lead: 0, replay: true, cut, tape: { t: k / 60, step: k - 1, fraction: 0, phase: "live", holding: held, paused: held, duration: L.play.frames.length / 60 } });
  };
  for (const c of [L.c, core()]) {
    const d = shot(show(c, 1, true));
    let n = 0, e = 0;
    for (const [id, v] of d) if (v.on && L.at[1].get(id).on) { n++; e += gap(v.j, L.at[1].get(id).j); }
    assert.ok(n >= 15, `${n} in stance on the tape`);
    assert.ok(e / n < 0.08, `tape is ${e / n} yd off`);
    for (let k = 2; k < 10; k++) show(c, k, false);
    const mid = show(c, 20, true, true);
    assert.ok(driven(mid).length > 3);
    for (const m of driven(mid)) assert.ok(m.fk.gp.every(Number.isFinite) && m.fk.gp[4] > 0.5);
    const a = shot(mid), b = shot(show(c, 20, false, true));
    for (const [id, v] of a) assert.equal(gap(v.j, b.get(id).j), 0);
    assert.deepEqual(c.layerErrors, []);
  }
});

test("the huddle is left alone and enlarged figures work at a low frame rate", () => {
  const c = core(), play = snap(0.6), s = play.state;
  let now = 0, i = 0, seen = 0;
  while (!play.over && (s.phase === "presnap" || s.t < 1)) {
    for (let k = 0; k < 3; k++) play.tick();
    now += 0.05;
    const huddle = i < 4;
    const d = c.update({ state: s, theme: env.theme, now, lead: 0, cut: i === 0, huddle, scale: 1.75, ballScale: 1.5 });
    if (huddle) assert.equal(driven(d).length, 0);
    seen = Math.max(seen, driven(d).length);
    for (const m of driven(d)) assert.ok(m.fk.gp.every(Number.isFinite));
    i++;
  }
  assert.ok(seen > 15);
  assert.deepEqual(c.layerErrors, []);
});

test("a back runs to the handoff on his own legs and keeps his hands where the ball comes", () => {
  const s = M.engine.createSnap({ knobs: M.knobs.KNOBS, los: 35, ballX: 160 / 6, dir: 1, down: 1, togo: 10, formation: "gunTrips", concept: "zoneRun", kill: "verts", coverage: "cover3", seed: 3318, auto: true, runType: "wideZone", playClock: 20 });
  M.engine.command(s, { type: "set" });
  const a = M.core.createCore({ ...env, layers: ["stance"], contact: false }), b = M.core.createCore({ ...env, layers: false, contact: false });
  const back = (d) => d.men.find((m) => m.it.p.routeKey === "mesh");
  let now = 0, n = 0, off = 0;
  for (let i = 0; i < 200 && (s.phase === "presnap" || (s.phase === "live" && s.t < 1.2)); i++) {
    if (i > 20 && s.phase === "presnap") M.engine.command(s, { type: "snap" });
    M.engine.step(s, DT); now += DT;
    const f = { state: s, theme: env.theme, now, lead: 0, cut: i === 0 };
    const x = back(a.update({ ...f })), y = back(b.update({ ...f }));
    if (s.phase !== "live" || x.intent.why !== "mesh") continue;
    assert.ok(x.intent.legs && x.intent.over === "upper");
    // A laid path says when the ball is reached out; until then he runs.
    const reach = s.mesh && s.mesh.reach;
    if (++n > 18 && !(reach > 0 && s.t < reach)) {
      const p = joints(x), q = joints(y);
      off = Math.max(off, Math.hypot((p[9] + p[18] - q[9] - q[18]) / 2, (p[10] + p[19] - q[10] - q[19]) / 2, (p[11] + p[20] - q[11] - q[20]) / 2));
    }
  }
  assert.ok(n > 18, `${n} frames at the mesh`);
  assert.ok(off < 0.12, `hands ${off} yd off`);
  assert.deepEqual(a.layerErrors, []);
});

test("linemen firing out on play action meet without driving through each other", () => {
  const c = core(), play = snap(0.3, { date: "2027-01-20", book: "shanahan", pick: "best" }), s = play.state;
  const chest = (m) => { const j = joints(m); return [(j[6] + j[15]) / 2, (j[7] + j[16]) / 2, (j[8] + j[17]) / 2]; };
  const nearest = (d) => {
    let e = 9;
    for (const a of d.men) if (a.it.p.pos === "OL") for (const b of d.men) {
      if (b.it.p.side === "O" || (a.layer !== "stance" && b.layer !== "stance")) continue;
      const p = chest(a), q = chest(b);
      e = Math.min(e, Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]));
    }
    return e;
  };
  let now = 0, first = true, live = 9, tape = 9, cut = 9;
  while (!play.over && (s.phase === "presnap" || s.t < 0.7)) {
    play.tick(); now += DT;
    const d = c.update({ state: s, theme: env.theme, now, lead: 0, cut: first });
    first = false;
    if (s.phase !== "presnap") live = Math.min(live, nearest(d));
  }
  assert.ok(s.drop && (s.drop.fake || s.drop.boot), "a play-action snap");
  play.finish();
  const show = (k, from) => {
    play.show(k - 1); now += DT;
    return c.update({ state: s, theme: env.theme, now, lead: 0, replay: true, cut: from, tape: { t: k / 60, step: k - 1, fraction: 0, phase: "live", holding: false, paused: false, duration: play.frames.length / 60 } });
  };
  for (let k = 1; k <= 40; k++) tape = Math.min(tape, nearest(show(k, k === 1)));
  for (let k = 20; k <= 30; k++) cut = Math.min(cut, nearest(show(k, k === 20)));
  for (const [what, e] of [["live", live], ["replay", tape], ["cut", cut]]) assert.ok(e > 0.3 && e < 1, `${what}: chests ${e} yd apart`);
  assert.deepEqual(c.layerErrors, []);
});

test("a rusher with open grass ahead keeps his full drive", () => {
  const reach = (room) => {
    const G = posed("edge3", 5);
    M.getoff.launch(G, "rush", 0, 0, false);
    G.room = room;
    let x = 0;
    for (let i = 1; i <= 24; i++) { const v = i / 6; x += v * DT; M.getoff.drive(G, x, 0, v, 0, 0, i * DT, DT); }
    M.getoff.draw(G, { x, y: 0, face: 0, k: 1 }, DT, true);
    return (G.fk.gp[26] + G.fk.gp[56]) / 2;
  };
  const open = reach(M.getoff.OPEN), met = reach(1);
  assert.equal(reach(2.2), open);
  assert.ok(met < open - 0.15 && met < 0.3, `${met} against ${open}`);
});
