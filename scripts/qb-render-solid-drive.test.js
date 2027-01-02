"use strict";

// The drawn line fight driven by the simulation's (qb/gfx/anim/pairs/drive/).

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const root = path.join(__dirname, "..", "qb", "gfx/anim/pairs");
const load = (file) => import(pathToFileURL(path.join(root, file)).href);
const DT = 1 / 60, UP = Math.PI / 2;
let M, dice;
test.before(async () => {
  const files = { read: "drive/read.js", run: "drive/run.js", dbl: "drive/double.js", space: "drive/space.js", tan: "drive/tandem.js", tandem: "runblock/fight/tandem.js", mate: "../layers/runblock/tandem.js", beats: "fight/rep/pass-beats.js", b: "drive/pass-beats.js", room: "drive/room.js", sway: "drive/sway.js", pile: "drive/pile.js", steady: "drive/steady.js", contact: "index.js", reader: "fight/rep/read.js", rec: "replay.js",
    ex: "runblock/fight/exchange.js", rhythm: "fight/double/rhythm.js", rep: "fight/rep/index.js", pair: "runblock/index.js", math: "math.js" };
  M = Object.fromEntries(await Promise.all(Object.entries(files).map(async ([k, f]) => [k, await load(f)])));
  ({ rng: dice } = M.math);
});

// A fight of 0.6 s beats: [who, kind, dir] each, who +1 the blocker.
const TRADE = [[-1, "drive", 0], [1, "anchor", 0], [-1, "club", 1], [1, "reset", -1], [-1, "rip", -1], [1, "lean", 1], [-1, "swim", 1], [1, "drive", 0]];
function fightOf(list = TRADE, { by = "a", on = "b", t0 = 0, kind = "pass", jolt = 0.5, force = 0.8 } = {}) {
  const f = { by, on, help: null, t0, t1: null, kind, jolt, beats: [], dt: 0.1, track: [] };
  list.forEach(([who, k, dir], i) => {
    f.beats.push({ t: +(t0 + i * 0.6).toFixed(3), dur: 0.6, by: who > 0 ? by : on, kind: k, dir, force });
    for (let j = 0; j < 6; j++) f.track.push(who * 0.8, who * 0.3, dir * 0.6, 0.9);
  });
  return f;
}
const same = (who, kind = "drive", dir = 0) => Array.from({ length: 8 }, () => [who, kind, dir]);

function stage(f, kind = "pass") {
  const A = { x: 20, y: 40, vx: 0, vy: 0, yaw: UP }, B = { x: 20, y: 40.95, vx: 0, vy: 0, yaw: -UP };
  const a = { id: "a", label: "LG", pos: "OL", side: "O", x: A.x, y: A.y, vx: 0, vy: 0, block: { engaged: true, rusherId: "b" } };
  const b = { id: "b", pos: "DL", side: "D", x: B.x, y: B.y, vx: 0, vy: 0, rush: { phase: "engaged", blockerId: "a", edge: false, move: "power", winSide: 1, shedAt: null, winT: Infinity } };
  const q = { id: "q", pos: "QB", side: "O", x: 20, y: 33, vx: 0, vy: 0 };
  const s = { phase: "live", t: 0, los: 41, ballX: 20, togo: 10, setup: { seed: 1 }, qb: q, offense: [q, a], defense: [b], byId: { q, a, b }, blocks: [{ by: "a", on: "b", t0: 0, t1: null, kind }] };
  if (kind === "run") { Object.assign(s, { phase: "yac", drop: { run: true }, run: { runType: "duo", side: 1 }, carrier: "q" }); delete b.rush; }
  if (f) s.fights = [f];
  return { s, A, B, spec: { kind: "block", builds: ["lineman", "lineman"], seed: 1, a: A, b: B, edge: false, out: 1, sim: { state: () => s, a, b, scale: 1 } } };
}

// The pass scheduler, read as { surge, sway, lean, pad, n }.
function passOf(spec) {
  const { CH } = M.beats;
  let n = 0;
  const o = M.b.driveBeats(spec, () => 1, dice(5), "power", 0.2, () => n++, null, 1);
  return { o, step: () => { const x = o.step(1); return { surge: x[CH.surge], sway: x[CH.sway], lean: x[CH.apitch] - x[CH.bpitch], pad: x[CH.brise] - x[CH.arise], n }; } };
}
function runOf(spec) {
  const o = M.run.driveExchange(spec, () => 1, M.ex.createExchange, "drive", dice(5), { hit: 1, gain: 1 });
  return { o, step: () => { const x = o.step(0, 0, false); return { surge: x[0], sway: x[1], trade: o.trade, lean: x[5] - x[9], pad: x[6] - x[10], n: o.hands[0].n }; } };
}
function play(make, f, secs = 4.6) {
  const g = stage(f), X = make(g.spec), rows = [];
  for (let i = 0; i < secs * 60; i++) { g.s.t += DT; rows.push({ t: g.s.t, ...X.step() }); }
  return { X, rows, g };
}
const mean = (rows, k) => rows.reduce((a, r) => a + r[k], 0) / rows.length;

test("the reader follows each beat, fills it out and yields to the man winning ground", () => {
  const f = fightOf(), s = { t: 0, fights: [f] }, D = M.read.createDrive(() => s, "a", "b", { every: 0.3 });
  const seen = [];
  for (let i = 0; i < 280; i++) { s.t += DT; D.step(); if (D.began) seen.push({ ...D.ex, t: s.t }); }
  assert.ok(D.live && seen[0].first && seen[0].by === -1);
  assert.equal(seen.length, 16, "two exchanges to a beat");
  const club = seen.find((e) => e.kind === "club");
  assert.ok(club.told && club.dir === 1 && club.lead === -1 && Math.abs(club.t - 1.2) < 0.02);

  const g = fightOf([[-1, "drive", 0], [-1, "drive", 0]]);
  for (let i = 0; i < g.track.length; i += 4) g.track[i] = 0.5;
  const E = M.read.createDrive(() => s, "a", "b");
  s.fights = [g];
  for (s.t = 0; s.t < 1; s.t += DT) E.step();
  assert.ok(E.ex.turned && E.ex.lead === 1);

  assert.ok(M.read.joltOf(s, { jolt: 0.56, kind: "pass" }) > M.read.joltOf(s, { jolt: 0.45, kind: "pass" }));
  assert.ok(M.read.forceOf(0.9) > M.read.forceOf(0.6));
});

for (const [name, make] of [["pass", passOf], ["run", runOf]]) {
  test(`${name} exchanges go with the beat in time, direction and lean`, () => {
    const f = fightOf(), { rows } = play(make, f);
    const late = rows.filter((r) => r.t > 0.6 && (r.t % 0.6) > 0.15);
    const agree = late.filter((r) => r.surge * TRADE[Math.floor(r.t / 0.6)][0] > 0).length / late.length;
    assert.ok(agree > 0.9, `agree ${agree}`);
    for (let i = 1; i < 7; i++) {
      const at = rows.find((r, j) => j && r.t >= i * 0.6 - 0.01 && r.n !== rows[j - 1].n);
      assert.ok(at && at.t - i * 0.6 < 0.1, `beat ${i} at ${at && at.t}`);
    }
    const up = play(make, fightOf(same(1)), 2).rows.slice(40), down = play(make, fightOf(same(-1)), 2).rows.slice(40);
    assert.ok(mean(up, "lean") > mean(down, "lean") + 0.15, "the driver leans in");
    assert.ok(mean(up, "pad") > mean(down, "pad"), "the man with leverage is lower");
    const left = play(make, fightOf(same(-1, "club", 1)), 2).rows.slice(40), right = play(make, fightOf(same(-1, "club", -1)), 2).rows.slice(40);
    assert.ok(mean(left, "sway") > mean(right, "sway"), "carried the beat's way");
  });
}

test("the helper shoves with the blockers and gives with the rusher", () => {
  const f = fightOf(), s = { t: 0, fights: [f] };
  const J = M.dbl.driveJob(s, { id: "c" }, { id: "b", mode: "help", given: true, far: 1.7, mate: { side: 1 } });
  assert.ok(J.far < 1.7);
  const o = M.dbl.driveRhythm(M.rhythm.createRhythm, dice(3), () => J);
  o.start();
  const rows = [];
  for (let i = 0; i < 280; i++) { s.t += DT; o.step(0, 1); if (s.t > 0.6) rows.push({ who: TRADE[Math.floor(s.t / 0.6)][0], pitch: o.pitch, beat: o.beat }); }
  const of = (w) => rows.filter((r) => r.who === w);
  assert.ok(mean(of(1), "pitch") > mean(of(-1), "pitch") + 0.1);
  assert.ok(mean(of(1), "beat") > 0.3);
  assert.ok(M.dbl.helpReach(s, { id: "c" }, { id: "b" }, 3.2, false, false) < 3.2);
});

test("run blocks trade across with each exchange", () => {
  const { rows } = play(runOf, fightOf());
  let flips = 0;
  for (let i = 1; i < rows.length; i++) if (rows[i].trade * rows[i - 1].trade < 0) flips++;
  assert.ok(flips >= 10, `${flips} trades`);
  assert.ok(Math.max(...rows.map((r) => Math.abs(r.trade))) > 0.7);
  // With leverage on his left, a positive trade carries the defender right.
  const left = play(runOf, fightOf(same(-1, "club", 1)), 2).rows.slice(40), right = play(runOf, fightOf(same(-1, "club", -1)), 2).rows.slice(40);
  assert.ok(mean(left, "trade") < mean(right, "trade"));
});

test("a driven run block keeps moving without throwing the defender's hips about", () => {
  const run = (on) => {
    M.read.DRIVE.on = on;
    let fast = 0, wide = 0;
    try {
      for (let seed = 1; seed <= 4; seed++) {
        const g = stage(fightOf(TRADE, { kind: "run", force: 0.95 }), "run");
        g.spec.seed = seed; g.s.setup.seed = seed;
        const c = M.pair.runBlock(g.spec), H = [];
        for (let i = 0; i < 270; i++) {
          g.s.t += DT; c.step(g.A, g.B, null);
          H.push(c.poses[1].p[1].slice(0, 2));
          if (i < 42) continue;
          fast = Math.max(fast, Math.hypot(H[i][0] - H[i - 12][0], H[i][1] - H[i - 12][1]));
          if (i % 30 === 0 && i >= 60) { const xs = H.slice(i - 30).map((h) => h[0]); wide += (Math.max(...xs) - Math.min(...xs)) / 32; }
        }
      }
    } finally { M.read.DRIVE.on = true; }
    return { fast, wide };
  };
  const own = run(false), mine = run(true);
  assert.ok(mine.fast < 0.8, `${mine.fast} yd in 0.2 s`);
  assert.ok(mine.wide > 0.8 * own.wide, `${mine.wide} yd across in 0.5 s against ${own.wide}`);
});

test("a double team on a run takes its turns from the fight", () => {
  const f = fightOf(TRADE, { kind: "run" }), s = { t: 0, fights: [f] };
  f.help = "c"; f.beats[7].by = "c";
  const { createTandem, tandemAt } = M.tandem, T = createTandem(), mate = M.mate.createMate(), rows = [];
  let n = -1, turns = 0;
  for (let t = 0.01; t < 4.8; t += DT) {
    M.tan.driveTandem(tandemAt, T, s, "b", t, 0.3);
    assert.deepEqual(M.mate.mateTurn(mate, "b", t, s), T, "both blockers read the same turn");
    if (T.n !== n) { turns++; n = T.n; }
    rows.push({ who: TRADE[Math.floor(t / 0.6)][0], ...T });
  }
  assert.equal(turns, 16);
  const of = (w) => rows.filter((r) => r.who === w);
  assert.ok(mean(of(-1), "back") > 0.3 && mean(of(1), "back") < 0.05);
  assert.ok(mean(of(1), "both") > 0.2 && mean(of(1), "lead") > mean(of(-1), "lead"));
  assert.ok(mean(rows, "mate") > 0.2 && mean(rows, "lead") > 0.2);
  assert.ok(M.tan.driveTandem(tandemAt, T, s, "b", 4.35, 0.3).mate > 0.5, "the second blocker shoves on his own beat");
  // Beats that come a little late neither double a shove nor skip a turn.
  f.beats.forEach((b, i) => { b.t = +(i * 0.64).toFixed(3); });
  let was = -1, kind = -1;
  for (let t = 0.01; t < 5; t += DT) {
    M.tan.driveTandem(tandemAt, T, s, "b", t, 0.3);
    assert.ok(Math.abs(T.lead - T.mate) < 1.35);
    if (T.n !== was) { assert.ok(was < 0 || (T.n === was + 1 && T.kind !== kind)); was = T.n; kind = T.kind; }
  }
  assert.equal(was, 15);
});

test("without fights, or switched off, every scheduler is its own", () => {
  const g = stage(null), mark = {};
  const make = () => mark;
  assert.equal(M.run.driveExchange(g.spec, () => 1, make, "drive", () => 0.5, {}), mark);
  assert.equal(M.space.driveWay(g.spec, make, 1), mark);
  assert.ok(!M.b.driveBeats(g.spec, () => 1, dice(5), "power", 0.2, null, null, 1).drive);
  assert.equal(M.tan.driveTandem(make, {}, g.s, "b", 1, 0), mark);
  const J = { id: "b", mode: "help", far: 1.7 };
  assert.deepEqual(M.dbl.driveJob(g.s, { id: "c" }, { ...J }), J);
  assert.equal(M.dbl.helpReach(g.s, {}, {}, 3.2), 3.2);
  assert.equal(M.dbl.helpWay(J), 1);
  const plain = play(passOf, null, 1.5).rows, own = M.beats.createBeats(dice(5), "power", 0.2, () => {}, null, 1);
  for (const r of plain) assert.equal(r.surge, own.step(1)[M.beats.CH.surge]);
  M.read.DRIVE.on = false;
  try { assert.deepEqual(play(passOf, fightOf(), 1.5).rows, plain); } finally { M.read.DRIVE.on = true; }
});

test("less ground is invented", () => {
  const g = stage(fightOf());
  const W = M.space.driveWay(g.spec, () => ({ at: [0.8, 0, 0, 0.8], vel: [1, 0, 0, 1], taken: [], turn: 0.4, on: 1, calm: 0.5, step() {}, drop() {} }), 1);
  W.step();
  assert.ok(W.at[0] > 0.1 && W.at[0] <= M.read.DRIVE.wayMost && W.turn < 0.4);
});

test("the solvers draw the driven fight with bodies apart and leave the record alone", () => {
  for (const kind of ["pass", "run"]) {
    const f = fightOf(TRADE, { kind }), keep = JSON.stringify(f), g = stage(f, kind);
    const c = kind === "pass" ? M.rep.rep(g.spec) : M.pair.runBlock(g.spec);
    let lean = [0, 0], n = [0, 0];
    for (let i = 0; i < 270; i++) {
      g.s.t += DT;
      c.step(g.A, g.B, null);
      const [P, Q] = c.poses;
      assert.ok(P.p[1].every(Number.isFinite) && Q.p[6].every(Number.isFinite));
      if (i < 40) continue;
      assert.ok(Math.hypot(P.p[1][0] - Q.p[1][0], P.p[1][1] - Q.p[1][1]) > 0.5, "bodies apart");
      const k = TRADE[Math.floor(g.s.t / 0.6)][0] > 0 ? 0 : 1;
      lean[k] += (P.p[5][1] - P.p[1][1]) + (Q.p[5][1] - Q.p[1][1]); n[k]++;
    }
    assert.ok(lean[0] / n[0] > lean[1] / n[1], `${kind}: drawn lean follows`);
    assert.equal(JSON.stringify(f), keep);
  }
});

test("neighbouring blocks are held apart and a released pair parts after the whistle", () => {
  const g = stage(null), c = M.rep.rep(g.spec);
  for (let i = 0; i < 30; i++) { g.s.t += DT; c.step(g.A, g.B, null); }
  const poseAt = (i, x, y) => { const P = c.poses[i].twin(); return P.shift([x - P.p[1][0], y - P.p[1][1], 0]); };
  const run = (fights) => {
    const man = (id, side, x, y) => ({ id, pos: side === "O" ? "OL" : "DL", side, x, y });
    const [a, b, d, e] = [man("a", "O", 20, 40), man("b", "D", 20, 40.9), man("d", "O", 21, 40), man("e", "D", 21, 40.9)];
    const s = { phase: "live", t: 1, byId: { a, b, d, e }, carrier: null };
    if (fights) s.fights = [fightOf(TRADE, { by: "a", on: "b" }), fightOf(TRADE, { by: "d", on: "e" })];
    const pairs = new Map(), live = new Map(), recording = M.rec.createRecording(1);
    recording.layer = true;
    const add = (p, q, x) => { const key = `${p.id}|${q.id}`, o = { key, kind: "block", a: p, b: q, n: 50, x, c: { leaving: false, share: 1 } }; pairs.set(key, o); return o; };
    const one = add(a, b, 20.8), two = add(d, e, 21);
    const own = (id) => { const p = s.byId[id]; return poseAt(p.side === "O" ? 0 : 1, p.x, id === "b" ? 40.2 : p.y); };
    const R = M.room.createRoom({ scale: 1, pairs, live, edits: new Map(), recording, watch: null, raw: own, own, taken: () => false, man: (p) => p });
    let tick = 0, jump = 0, was = 0;
    const step = (n) => {
      for (let i = 0; i < n; i++) {
        recording.tick(++tick); R.begin(); live.clear();
        for (const o of pairs.values()) [o.a, o.b].forEach((p, j) => {
          const P = poseAt(j, o.x, 40 + j * 0.9), meta = { key: o.key, kind: "block", role: "block", partner: (j ? o.a : o.b).id };
          recording.pose(tick, p.id, meta, P, o.c.share);
          live.set(p.id, { P, of: P, meta, share: o.c.share, mix: o.c.share });
        });
        R.step(s, tick, null);
        const x = R.men.has("a") ? R.men.get("a").x : 0;
        jump = Math.max(jump, Math.abs(x - was)); was = x;
      }
    };
    step(60);
    const gap = live.get("d").P.p[1][0] - live.get("a").P.p[1][0];
    const hold = live.get("b").P.p[1][0] - live.get("a").P.p[1][0];
    const gave = 20.8 - live.get("a").P.p[1][0];
    pairs.delete(two.key);
    s.phase = "dead"; one.c.leaving = true; one.c.share = 0.5;
    step(20); pairs.clear(); step(40);
    const off = (id) => (live.get(id) ? live.get(id).edit.dy : 0);
    const apart = off("b") - off("a"), back = recording.at(tick / 60, true).get("a");
    const replayed = back ? (back.edit || back.onto).dy : 0, shown = off("a");
    step(200);
    return { gap, hold, gave, apart, jump, shown, replayed, left: R.men.size };
  };
  const r = run(true);
  assert.ok(r.gap > 0.4, `gap ${r.gap}`);
  assert.ok(Math.abs(r.hold) < 0.01 && r.gave > 0.1, "the pair drawn off its spot gives as one");
  assert.ok(r.jump < 0.05, `jump ${r.jump}`);
  assert.ok(r.apart > 0.1, `apart ${r.apart}`);
  assert.ok(Math.abs(r.shown - r.replayed) < 0.01);
  assert.equal(r.left, 0);
  const plain = run(false);
  assert.ok(Math.abs(plain.gap - 0.2) < 1e-6 && plain.apart === 0);
});

test("spots read straight off the simulation carry the fight's sway", () => {
  const f = fightOf(), g = stage(f), { s } = g;
  const h = { id: "h", pos: "OL", side: "O", x: 21, y: 40, vx: 0, vy: 0, block: { engaged: true, rusherId: "b" } };
  s.offense.push(h); s.byId.h = h; s.physics = 2; s.t = 1;
  s.blocks.push({ by: "h", on: "b", t0: 0, t1: null, kind: "double" });
  assert.equal(M.sway.drawnAt(s, h), h);
  f.sway = [{ id: "h", t0: 0, t1: null, dt: 2, path: [0.2, -0.1, 0, 0, 0.2, -0.1, 0, 0] }];
  const at = M.sway.drawnAt(s, h);
  assert.ok(Math.abs(at.x - 21.2) < 1e-9 && Math.abs(at.y - 39.9) < 1e-9);
  assert.ok(Math.abs(M.sway.drawnDx(s, s.byId.a, h) - 1.2) < 1e-9);
  g.spec.sim.scale = 2;
  const seen = M.reader.createReader(g.spec).helper();
  assert.ok(Math.abs(seen[0] - 10.6) < 1e-9 && Math.abs(seen[1] - 19.95) < 1e-9, `${seen}`);
  assert.equal(h.x, 21);
});

test("a ball carrier piling into a run block jolts both men", () => {
  const pile = (o = {}) => ({ a: "q", b: "a", t0: 1.5, t1: 1.7, kind: "pile", x: 20, y: 39.6, nx: 0, ny: 1, close: 6, force: 1, da: { vx: 0, vy: -3 }, db: { vx: -1.2, vy: 0.8 }, side: -1, ...o });
  const f = fightOf(same(1), { kind: "run" }), s = { t: 0, fights: [f], bumps: [pile()] };
  assert.equal(M.pile.pileAt(s, "a", "b", 1.4), null, "nothing ahead of the hit");
  assert.equal(M.pile.pileAt(s, "a", "b", 1.6), s.bumps[0]);
  assert.equal(M.pile.pileAt(s, "c", "d", 1.6), null);
  assert.ok(M.pile.pileForce(pile()) > M.pile.pileForce(pile({ force: 0.3 })));

  const run = (bumps) => {
    const g = stage(fightOf(same(1), { kind: "run" }), "run"), c = M.pair.runBlock(g.spec), rows = [];
    g.s.bumps = bumps;
    for (let i = 0; i < 200; i++) {
      g.s.t += DT; c.step(g.A, g.B, null);
      rows.push({ t: g.s.t, p: c.poses.map((P) => [P.p[1].slice(), P.p[6].slice()]) });
    }
    return rows;
  };
  const rec = [pile()], keep = JSON.stringify(rec), hit = run(rec), calm = run([pile({ kind: "brush" })]);
  assert.equal(JSON.stringify(rec), keep);
  const off = (r, i, k, j) => Math.hypot(...r.p[k][j].map((v, d) => v - calm[i].p[k][j][d]));
  for (const k of [0, 1]) {
    assert.ok(hit.every((r, i) => r.t >= 1.5 || off(r, i, k, 1) < 1e-9));
    const most = Math.max(...hit.map((r, i) => (r.t < 2.1 ? off(r, i, k, 1) : 0)));
    assert.ok(most > 0.1, `man ${k} head moved ${most}`);
  }
  const i = hit.findIndex((r) => r.t > 1.72), lean = (r) => r.p[1][0][1] - r.p[1][1][1];
  assert.ok(lean(hit[i]) < lean(calm[i]) - 0.05, "the defender's pads come up");
  assert.ok(hit[i].p[1][1][1] > calm[i].p[1][1][1] + 0.05, "carried on downfield");
  const other = run([pile({ db: { vx: 1.2, vy: 0.8 }, side: 1 })]), mid = (r) => (r.p[0][1][0] + r.p[1][1][0]) / 2;
  assert.ok(mid(hit[i]) < mid(other[i]) - 0.1, "and across the way he is shoved");
  assert.ok(hit.every((r) => Math.hypot(r.p[0][0][0] - r.p[1][0][0], r.p[0][0][1] - r.p[1][0][1]) > 0.5));

  // The second blocker of a double team feels it too.
  f.help = "c";
  const T = M.mate.mateTurn(M.mate.createMate(), "b", 1.7, s);
  assert.ok(T.pile && T.pile.hit > 0.3);
  assert.ok(M.mate.mateShape(T, 1, 0, {}).lean > M.mate.mateShape({ ...T, pile: null }, 1, 0, {}).lean + 0.05);
  // Struck himself, he is the bump layer's.
  s.bumps = [pile({ b: "c" })];
  assert.equal(M.mate.mateTurn(M.mate.createMate(), "b", 1.7, s).pile, null);
  assert.equal(M.pile.pileAt(s, "a", "b", 1.7), s.bumps[0], "and the pair still takes it");
  assert.equal(M.pile.drivePile(stage(null, "run").spec), null);
});

test("a man held in a run block is jolted by the block alone", () => {
  const r = { a: "q", b: "a", t0: 1.5, t1: 1.7, kind: "pile", nx: 0, ny: 1, force: 1, side: 1 };
  const held = { kind: "block", role: "blocker", partner: "b" }, { pileCovers } = M.pile;
  const { s } = stage(fightOf(same(1), { kind: "run" }), "run");
  s.t = 1.5;
  assert.ok(pileCovers(s, r, held));
  assert.ok(pileCovers(s, { ...r, b: "b" }, { kind: "block", role: "rusher", partner: "a" }));
  assert.ok(!pileCovers(s, r, null) && !pileCovers(s, r, { ...held, kind: "release" }), "a free man is the bump layer's");
  assert.ok(!pileCovers(s, { ...r, kind: "hit" }, held));
  const pass = stage(fightOf()).s;
  pass.t = 1.5;
  assert.ok(!pileCovers(pass, r, held), "so is a man in pass protection");
  assert.ok(!pileCovers(stage(null, "run").s, r, held));
  M.read.DRIVE.pile.on = false;
  try { assert.ok(!pileCovers(s, r, held)); } finally { M.read.DRIVE.pile.on = true; }
});

test("a run block driven back toward the ball carrier shows the defender winning", () => {
  const run = (vy, lanes = true) => {
    const f = fightOf(same(1), { kind: "run" }), g = stage(f, "run"), { s } = g, { a, b } = g.spec.sim;
    Object.assign(s, { runFit: { live: true }, bumps: [] });
    if (lanes) s.carryLanes = [];
    s.qb.y = 36;
    const X = runOf(g.spec), rows = [];
    for (let i = 0; i < 150; i++) {
      s.t += DT; a.vy = b.vy = s.t > 1.3 ? vy : 0;
      const r = X.step();
      if (s.t > 1.7) rows.push({ ...r, lead: X.o.drive.ex.lead });
    }
    return { rows, s, f };
  };
  const held = run(0), lost = run(-2);
  assert.equal(mean(held.rows, "lead"), 1);
  assert.equal(mean(lost.rows, "lead"), -1);
  assert.ok(mean(lost.rows, "surge") < mean(held.rows, "surge") - 0.1);
  assert.ok(mean(lost.rows, "lean") < mean(held.rows, "lean") - 0.2);
  assert.equal(mean(run(-2, false).rows, "lead"), 1, "only on carries the simulation steers");

  const { s, f } = lost;
  assert.equal(M.read.drivenBack(s, f, s.t), 1);
  f.help = "c";
  const T = M.tan.driveTandem(M.tandem.tandemAt, M.tandem.createTandem(), s, "b", s.t, 0.3);
  assert.ok(T.back >= 0.5 && T.both === 0, "and on a double team");
  s.bumps.push({ a: "q", b: "a", t0: s.t - 0.25, kind: "pile" });
  assert.equal(M.read.drivenBack(s, f, s.t), 0);
});

test("a run block the simulation spins round is not whipped further by the picture", () => {
  const pile = { a: "q", b: "a", t0: 1.5, t1: 1.7, kind: "pile", x: 20, y: 39.6, nx: 0, ny: 1, close: 6, force: 1, da: { vx: 0, vy: -3 }, db: { vx: -1.2, vy: 0.8 }, side: -1 };
  const run = (bumps, seed, at) => {
    const g = stage(fightOf(TRADE, { kind: "run", force: 0.95 }), "run"), { a, b } = g.spec.sim;
    g.spec.seed = seed; g.s.setup.seed = seed;
    g.s.bumps = bumps.map((r) => ({ ...r, t0: at, t1: at + 0.2 }));
    g.s.blocks.push({ by: "x", on: "y", t0: 0, t1: null, kind: "climb" });
    const H = [];
    let most = 0, c = null;
    for (let i = 0; i < 200; i++) {
      g.s.t += DT;
      // 50 degrees in a fifth of a second, about the middle of the pair.
      const u = Math.min(1, Math.max(0, (g.s.t - at) / 0.2)), w = u > 0 && u < 1 ? -4.4 : 0, ang = UP - 0.35 - 0.88 * u, r = 0.4 - 0.15 * u;
      for (const [I, p, sg] of [[g.A, a, -1], [g.B, b, 1]]) {
        I.x = p.x = 20 + sg * r * Math.cos(ang); I.y = p.y = 40.5 + sg * r * Math.sin(ang);
        I.vx = p.vx = -sg * r * w * Math.sin(ang); I.vy = p.vy = sg * r * w * Math.cos(ang);
      }
      c ||= M.pair.runBlock(g.spec);
      c.step(g.A, g.B, null);
      const [P, Q] = c.poses;
      H.push(Math.atan2(Q.p[1][1] - P.p[1][1], Q.p[1][0] - P.p[1][0]));
      if (g.s.t > at && g.s.t < at + 0.8) most = Math.max(most, Math.abs(M.math.wrap(H[i] - H[i - 18])));
    }
    return (most * 180) / Math.PI;
  };
  const all = (on) => {
    M.read.DRIVE.steady.on = on;
    try { return [[pile], []].flatMap((bumps) => [[1, 1.5], [2, 1.7], [3, 1.9], [4, 2.1]].map(([seed, at]) => run(bumps, seed, at))); }
    finally { M.read.DRIVE.steady.on = true; }
  };
  const held = all(true), loose = all(false), avg = (L) => L.reduce((x, y) => x + y, 0) / L.length;
  assert.ok(Math.max(...held) < 45, `${Math.max(...held).toFixed(0)} degrees in 0.3 s`);
  assert.ok(avg(held) < avg(loose) - 3, `${avg(held).toFixed(0)} degrees against ${avg(loose).toFixed(0)}`);
  // Left to stand, the blow still turns the pair a little.
  const g = stage(fightOf(same(1), { kind: "run" }), "run"), J = M.pile.drivePile(g.spec);
  g.s.bumps = [pile];
  let tw = 0;
  for (let i = 0; i < 150; i++) { g.s.t += DT; tw = Math.max(tw, Math.abs(J.step(UP, 0, false).twist)); }
  assert.ok(tw > 0.05 && tw < 0.25, `${tw} rad of twist`);
  // The pair sets itself as the ball carrier bears down on it, and not
  // as he runs by.
  const q = g.s.qb, a = g.spec.sim.a; g.s.t += 1; J.step(UP, 0, false);
  Object.assign(q, { x: a.x + 0.2, y: a.y - 1.8, vx: 0, vy: 5 });
  assert.ok(J.step(UP, 0, false).soon > 0.9);
  q.x = a.x + 1.5;
  assert.equal(J.step(UP, 0, false).soon, 0);
});

test("the second blocker of a double team stays on his man when the pair is shoved", () => {
  const pile = { a: "q", b: "a", t0: 1.5, t1: 1.7, kind: "pile", nx: 0.3, ny: 1, force: 1, db: { vx: 1, vy: 1 }, side: 1 };
  const shove = (two) => {
    const g = stage(fightOf(same(1), { kind: "run" }), "run"), J = M.pile.drivePile(g.spec);
    g.s.bumps = [pile];
    let most = 0, hit = 0;
    for (let i = 0; i < 150; i++) { g.s.t += DT; J.step(UP, two, false); most = Math.max(most, Math.hypot(J.surge, J.sway)); hit = Math.max(hit, J.men[0].pitch); }
    return { most, hit };
  };
  const one = shove(0), two = shove(1);
  assert.ok(two.most < 0.5 * one.most && two.most < 0.15, `${two.most} yd against ${one.most}`);
  assert.ok(two.hit > 0.1, "the blow still shows in his pads");

  const f = fightOf(TRADE, { kind: "run" }), s = { t: 1, fights: [f] }, mate = M.mate.createMate();
  f.help = "c";
  const T = M.mate.mateTurn(mate, "b", 1, s);
  // His partner thrown across in front of the defender, or left behind.
  for (const [by, along] of [[0.3, -1], [0.6, -1.4], [-0.4, -1.6]]) {
    const [x, y] = M.mate.mateHold(mate, M.mate.mateSpot(T, by, along, 1, 1, [0, 0]), 1, 1);
    assert.ok(Math.hypot(x, y) <= M.read.DRIVE.steady.far && y <= M.read.DRIVE.steady.wide && y > 0.4);
  }
  // A spot that runs off is kept up with.
  const lag = (on) => {
    const ox = { x: 0, v: 0 }, oy = { x: 0, v: 0 };
    let gx = 0, most = 0;
    M.mate.mateKeep(mate, ox, oy, 0, 0, DT, 1, false);
    for (let i = 0; i < 40; i++) {
      if (i > 5 && i < 25) gx += 3 * DT;
      M.mate.mateKeep(mate, ox, oy, gx, 0, DT, 1, on);
      ox.x += (gx - ox.x) * 0.1;
      most = Math.max(most, gx - ox.x);
    }
    return most;
  };
  assert.ok(lag(true) < 0.6 * lag(false));
  // And the pair is followed where it was drawn.
  const gp = new Float64Array(90), q = { fk: { gp }, frame: { x: 10.3, y: 20, face: 0, k: 1 }, owned: 1, over: false, took: { body: { pelvis: [10, 20, 1] } } };
  for (let i = 0; i < 30; i++) M.mate.mateMoved(mate, q, s, DT, true);
  assert.ok(Math.abs(mate.hold.sx - 0.3) < 0.01 && Math.abs(mate.hold.sy) < 1e-6);
  // Without fights he stands where he always did.
  const plain = M.mate.createMate();
  M.mate.mateTurn(plain, "b", 1, { t: 1 });
  assert.deepEqual(M.mate.mateHold(plain, [-1.3, 1.2], 1, 1), [-1.3, 1.2]);
});

test("a block that ends on its way in is replayed from where it was shown", () => {
  const run = (on, after) => {
    M.read.DRIVE.cut.on = on;
    try {
      const g = stage(fightOf(TRADE, { kind: "run" }), "run"), first = M.pair.runBlock(g.spec);
      first.step(g.A, g.B, null);
      const enter = [first.poses[0].clone().shift([0.6, -0.2, 0]), first.poses[1].clone().shift([0.6, 0.2, 0])];
      const c = M.contact.createContact(M.pair.runBlock, { ...g.spec, enter });
      let was = null, jump = 0, shown = [];
      for (let i = 0; i < 120 && !c.done; i++) {
        g.s.t += DT;
        if (i === after) { c.ease(0.5, 0, {}); c.end("release"); }
        c.step(g.A, g.B, c.leaving || c.soon ? enter : null);
        const now = [0, 1].map((k) => c.kept(k).p[1].slice());
        if (was) for (let k = 0; k < 2; k++) jump = Math.max(jump, Math.hypot(now[k][0] - was[k][0], now[k][1] - was[k][1]));
        was = now; shown.push(c.poses[1].p[1].slice());
      }
      assert.ok(c.done);
      return { jump, shown };
    } finally { M.read.DRIVE.cut.on = true; }
  };
  const kept = run(true, 1), cut = run(false, 1);
  assert.ok(cut.jump > 0.3, `${cut.jump} yd jump without`);
  assert.ok(kept.jump < 0.15, `${kept.jump} yd in one step`);
  assert.deepEqual(kept.shown, cut.shown, "live play is untouched");
  assert.equal(run(true, 40).jump, run(false, 40).jump);
});
