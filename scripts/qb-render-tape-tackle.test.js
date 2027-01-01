"use strict";

// Tackles drawn through the simulation's own struggle, from contact to the
// whistle (qb/gfx/anim/pairs/takedown/).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const qb = path.join(__dirname, "..", "qb");
const load = (file) => import(pathToFileURL(path.join(qb, file)).href);
const bytes = (file) => { const b = fs.readFileSync(path.join(qb, file)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
const DT = 1 / 60;
const dir = "gfx/anim/pairs/takedown/";

const M = {};
let env, contact, chosen;
test.before(async () => {
  const files = {
    core: "gfx/anim/core.js", cap: "js/gameday/captured.js", gltf: "gfx/anim/gltf.js", themes: "js/render/teams.js",
    lib: "gfx/anim/locomotion/library.js", plays: "../scripts/gfx-preview/plays.js", bundled: "gfx/anim/bundled.js",
    view: "fp/js/view.js", fall: "gfx/render/fall.js", read: dir + "read.js", plan: dir + "plan.js", pose: dir + "pose.js", sim: "js/sim/contact.js",
  };
  await Promise.all(Object.entries(files).map(async ([k, f]) => (M[k] = await load(f))));
  const builds = M.core.describeBuilds({ receiver: await M.gltf.parseGlb(bytes("gfx/anim/assets/receiver_lod1.glb"), false) }, M.lib.parseLibrary(bytes("gfx/anim/locomotion/assets/locomotion.bin")));
  const theme = M.themes.resolveTheme({ playbook: "reid", seedKey: "tackle", kickoff: "day", weather: { kind: "clear" } });
  env = { clips: M.cap.parseClips(bytes("js/gameday/assets/mocap.bin")), theme, builds, layers: false };
  contact = await M.bundled.loadContact();
  // The "tackle" play, or the first other one that ends in a tackle.
  const order = [...M.plays.PLAYS].sort((a, b) => (b.id === "tackle") - (a.id === "tackle"));
  for (const P of order) {
    if (P.pick === "hold") continue;
    const T = snap(P).finish().state.tackle;
    if (T && T.carrier !== "o_QB") { chosen = { P, t0: T.t0 }; break; }
  }
  assert.ok(chosen, "some preview play ends in a tackle");
});

const snap = (P = chosen.P) => M.plays.createPlay(JSON.parse(fs.readFileSync(path.join(__dirname, `fixtures/first-snaps/${P.date}.json`), "utf8")), { ...P, pre: 0.05 });
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

// A made-up struggle for the poser alone.
function staged(kind, angle, { dur = 0.85, far = 2, helpers = [], seed = 7, scale = 1 } = {}) {
  const byId = { o_X: { id: "o_X", side: "O", pos: "WR" } };
  for (const id of ["d_A", "d_B", "d_C"]) byId[id] = { id, side: "D", pos: "CB" };
  const t0 = 3, bearing = Math.PI / 2 + angle;
  const spot = kind === "sack" ? { x: 20 - Math.cos(bearing) * far, y: 40 - Math.sin(bearing) * far } : { x: 20, y: 40 + far };
  const T = { t0, t1: t0 + dur, fallT: t0 + dur - 0.35, carrier: "o_X", by: "d_A", helpers, kind, angle, close: 5, at: { x: 20, y: 40 }, spot };
  const s = { byId, setup: { seed }, tackle: T, phase: "yac", physics: 2 };
  const R = M.read.readTackle(s);
  const P = M.plan.makePlan(R, { bearing, near: { d_B: bearing + 2, d_C: bearing - 2 } }, () => "receiver", scale);
  const pose = M.pose.createPoser(P);
  const at = (t) => {
    const u = Math.min(1, Math.max(0, t / P.total)), e = 1 - (1 - u) ** 2;
    return pose(t0 + t, (20 + (spot.x - 20) * e) / scale, (40 + (spot.y - 40) * e) / scale).map((Q) => Q.p.map((p) => p.slice()));
  };
  return { s, T, R, P, at };
}

test("the record is read defensively and only where it applies", () => {
  const { s, T } = staged("wrap", 0.5);
  const { tackleOf, readTackle } = M.read;
  assert.equal(tackleOf(s), T);
  assert.equal(tackleOf({ ...s, tackle: null }), null);
  assert.equal(tackleOf({ ...s, physics: 1 }), null, "old movement keeps the old fall");
  assert.equal(tackleOf({ ...s, tackle: { ...T, carrier: "d_B" } }), null, "returns keep their ending");
  assert.equal(tackleOf({ ...s, tackle: { ...T, t0: NaN } }), null);
  // A run's result is known before contact; it changes nothing.
  assert.equal(tackleOf({ ...s, result: { kind: "run" } }), T);
  const R = readTackle({ ...s, tackle: { t0: 2, carrier: "o_X", by: "d_A", helpers: ["d_B", "d_B"] } });
  assert.equal(R.kind, "wrap");
  assert.ok(R.t1 > R.fallT && R.fallT >= R.t0);
  assert.deepEqual(R.helpers.map((h) => h.id), ["d_B"]);
  assert.equal(readTackle({ ...s, tackle: { ...T, helpers: [{ id: "nobody" }] } }).helpers.length, 0);
});

test("every kind goes down with the clock, smoothly, and rests on the turf", () => {
  const seen = [];
  for (const [kind, angle, o] of [["wrap", 0.4], ["wrap", 1.6], ["drag", 3, { dur: 1.1, far: 3 }], ["dive", 0.3, { dur: 1 }], ["dive", -2.8, { dur: 1 }],
    ["hit", 0.1, { dur: 0.6, far: 1.2 }], ["gang", -1, { helpers: [{ id: "d_B", t: 3.05 }, { id: "d_C", t: 3.5 }] }], ["sack", 1.5, { dur: 0.45, far: 0.4 }], ["sack", -1.5, { dur: 0.68, far: 0.8 }]]) {
    const { P, at } = staged(kind, angle, o);
    assert.ok(at(0)[0][1][2] > 0.85, `${kind}: up at contact`);
    assert.ok(at(P.total)[0][1][2] < 0.4, `${kind}: down at the whistle`);
    let a = null, b = null, worst = 0;
    for (let t = 0; t <= P.end - P.t0; t += DT) {
      const c = at(t);
      c.forEach((Q, j) => {
        if (P.t0 + t < P.men[j].from + 0.05) return;
        for (const i of [1, 6, 9, 10, 13, 14, 19, 20, 23, 24]) {
          assert.ok(Q[i].every(Number.isFinite) && Q[i][2] > -0.12, `${kind}: joint ${i} at ${Q[i][2]}`);
          if (a && b) worst = Math.max(worst, Math.hypot(...[0, 1, 2].map((k) => Q[i][k] - 2 * b[j][i][k] + a[j][i][k])));
        }
      });
      a = b; b = c;
    }
    assert.ok(worst < 0.15, `${kind}: no jumps (${worst})`);
    assert.ok(b[1][1][2] < 0.5, `${kind}: the tackler is down too`);
    assert.ok(Math.hypot(b[0][1][0] - P.spot[0], b[0][1][1] - P.spot[1]) < 0.5, `${kind}: on the spot`);
    assert.ok(Math.hypot(b[0][1][0] - b[1][1][0], b[0][1][1] - b[1][1][1]) < 1.3, `${kind}: together`);
    assert.deepEqual(at(0.3), at(0.3));
    seen.push(at(0.25)[1][4].map((v, k) => v - at(0.25)[0][1][k]));
  }
  assert.ok(dist(seen[0], seen[3]) > 0.1, "a dive and a wrap differ");
});

test("feet on the ground stay put through the struggle", () => {
  for (const [kind, angle, o] of [["wrap", 0.5, { dur: 1.1, far: 2.5 }], ["drag", 3, { dur: 1.2, far: 3 }], ["gang", 1, { dur: 1, far: 1.5 }]]) {
    const { P, at } = staged(kind, angle, o);
    let was = at(0), run = [0, 0, 0, 0], worst = 0, down = 0;
    for (let t = DT; t < P.drive; t += DT) {
      const now = at(t);
      [[0, 15], [0, 25], [1, 15], [1, 25]].forEach(([j, i], n) => {
        if (now[j][i][2] > 0.05 || was[j][i][2] > 0.05) { run[n] = 0; return; }
        down++; run[n] += dist(now[j][i], was[j][i]); worst = Math.max(worst, run[n]);
      });
      was = now;
    }
    assert.ok(down > 10, `${kind}: feet touch the ground`);
    assert.ok(worst < 0.25, `${kind}: a planted foot slides ${worst}`);
  }
});

test("one more man joining, or a wrap turning into a gang, moves nobody", () => {
  const one = staged("wrap", 0.6), two = staged("wrap", 0.6, { helpers: [{ id: "d_B", t: 3.2 }] });
  assert.ok(M.read.sameLayout(one.R, two.R));
  assert.ok(M.read.sameLayout(one.R, { ...two.R, kind: "gang" }));
  assert.ok(!M.read.sameLayout(one.R, { ...two.R, kind: "hit" }));
  assert.deepEqual(one.at(0.15)[1], two.at(0.15)[1]);
  assert.deepEqual(one.at(1.2)[1], two.at(1.2)[1]);
  // Seen only at its end, a wrap that became a gang is laid out as a wrap.
  for (const crowd of [0, 2]) {
    const men = [{ id: "o_X", side: "O", x: 20, y: 40, vx: 0, vy: 5 }];
    for (let i = 0; i < 3; i++) men.push({ id: "d_" + i, side: "D", x: 20.6 + i * 0.1, y: 40.5 + (i && !crowd ? 10 : 0), vx: 0, vy: 3 });
    const s = { t: 3, setup: { seed: 11 }, byId: Object.fromEntries(men.map((m) => [m.id, m])), offense: men.slice(0, 1), defense: men.slice(1) };
    const T = M.sim.startTackle(s, men[0], men[1], {});
    const began = T.kind;
    T.helpers.push({ id: "d_1", t: 3.1 }, { id: "d_2", t: 3.2 }); T.kind = "gang";
    assert.equal(began, crowd ? "gang" : "wrap");
    assert.equal(M.read.readTackle(s).kind, began);
  }
  // Every figure size shows the same tackle.
  assert.equal(staged("wrap", 0.6, { scale: 1.75 }).P.F, one.P.F);
});

// Plays the chosen snap live from just before contact.
function live({ scale = 1, fps = 60, strip = false } = {}) {
  const play = snap(), s = play.state, core = M.core.createCore({ ...env, contact: contact() });
  for (let n = 0; s.t < chosen.t0 - 0.3 && s.phase !== "dead" && n < 3600; n++) play.tick();
  const dt = 1 / fps, seen = new Map();
  let now = 1, acc = 0, dead = 0, d, i = 0, kept = null;
  for (let n = 0; dead < 0.5 && n < 10 * fps; n++) {
    now += dt; acc += dt;
    if (kept) s.tackle = kept;
    while (acc > DT - 1e-9) { acc -= DT; if (s.phase === "dead") dead += DT; else play.tick(); }
    if (strip) { kept = s.tackle; s.tackle = null; }
    d = core.update({ state: s, theme: env.theme, now, lead: 0, cut: i++ === 0, scale });
    assert.equal(core.contactError, null);
    if (s.tackle && s.phase !== "dead") seen.set(play.frames.length - 1, d.info.get(s.tackle.carrier).head.slice());
  }
  assert.ok(dead >= 0.5, "the play ends");
  return { play, s, core, d, seen, now };
}

function replayAt(play, core, i, now, more = {}) {
  play.show(i);
  const tape = { t: (i + 1) * DT, step: i, fraction: 0, phase: ["live", "air", "yac", "dead"][play.frames[i].at(-1)], holding: false, paused: false };
  return core.update({ state: M.view.replayViewState(play.state, tape, M.view.createStateOverlay()), theme: env.theme, now, lead: 0, replay: true, tape, cut: true, ...more });
}

test("live, replayed, scrubbed and skipped, it is the same tackle", () => {
  const L = live(), T = L.s.tackle, was = JSON.stringify(T);
  const mid = Math.round(((T.t0 + T.t1) / 2 + 0.1) * 60) - 1;
  assert.equal(L.d.info.get(T.carrier).contact.kind, "tackle");
  assert.ok(L.d.info.get(T.carrier).head[2] < 0.9, "down after the whistle");
  assert.ok(M.fall.recordedFall(L.core, L.s, 1), "the fall is there for other readers");

  const fresh = M.core.createCore({ ...env, contact: contact() });
  for (const core of [L.core, fresh]) {
    const d = replayAt(L.play, core, mid, L.now + 1);
    const head = d.info.get(T.carrier).head.slice();
    assert.ok(dist(head, L.seen.get(mid)) < 0.15, `replay matches live (${dist(head, L.seen.get(mid))})`);
    replayAt(L.play, core, mid - 40, L.now + 1.1);
    const again = replayAt(L.play, core, mid, L.now + 1.2);
    assert.ok(dist(again.info.get(T.carrier).head, head) < 0.02, "scrubbing back lands on the same pose");
    assert.equal(core.contactError, null);
  }
  assert.equal(JSON.stringify(T), was, "the record is left alone");
});

test("enlarged figures at a low frame rate go down the same way", () => {
  const L = live({ scale: 1.75, fps: 20 }), T = L.s.tackle;
  assert.ok(L.d.info.get(T.carrier).head[2] / 1.75 < 0.9);
  assert.equal(L.d.info.get(T.by).contact.kind, "tackle");
});

test("without a struggle the old fall begins at the whistle", () => {
  const L = live({ strip: true });
  const c = L.d.info.get(L.s.carrier).contact;
  assert.ok(c && c.kind === "tackle" && !/takedown/.test(c.clip || ""));
});
