"use strict";

// QB1's read on the new renderer: the push in after the snap
// (qb/gfx/camera/qb1-push.js) as the director drives it.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const root = path.join(__dirname, "..");
const load = (file) => import(pathToFileURL(path.join(root, file)).href);
const DT = 1 / 60;
const POSE = ["x", "y", "z", "lx", "ly", "lz", "fov"];

let D, G, MT, PUSH, CAM, PLAYS, HELD;
test.before(async () => {
  [D, G, MT, PUSH, CAM, PLAYS] = await Promise.all(["qb/gfx/camera/director.js", "qb/gfx/camera/geom.js", "qb/gfx/camera/metrics.js", "qb/gfx/camera/qb1-push.js", "qb/gfx/qb1/camera.js", "scripts/gfx-preview/plays.js"].map(load));
  const { PRESETS } = await load("qb/gfx/camera/presets.js");
  HELD = { ...PRESETS.director, read: null };   // the same preset without the push
});

const WIDE = { aspect: 16 / 9, safe: { left: 0.023, right: 0.977, top: 0.103, bottom: 0.819 }, scale: 1 };
const LAPTOP = { aspect: 1.6, safe: { left: 0.021, right: 0.979, top: 0.082, bottom: 0.856 }, scale: 1 };
const SQUARE = { aspect: 4 / 3, safe: { left: 0.029, right: 0.971, top: 0.096, bottom: 0.831 }, scale: 1 };
const TALL = { aspect: 390 / 656, safe: { left: 0.077, right: 0.923, top: 0.101, bottom: 0.866 }, scale: 1.75 };

// Dropbacks, play action, a boot, screens, bunch and trips, and snaps from
// either end of the field.
const SNAPS = [
  ["2027-01-12", "reid"], ["2026-12-30", "johnson"], ["2027-01-18", "shanahan"], ["2027-01-07", "shanahan"],
  ["2027-02-01", "mcvay"], ["2027-01-03", "mccarthy"], ["2027-01-23", "reid"], ["2027-01-01", "johnson"],
  ["2027-02-05", "mccarthy"], ["2027-01-02", "mcvay"], ["2027-01-11", "mcvay"],
];

const days = new Map();
function play([date, book], pick = "best", pre = 0.3) {
  if (!days.has(date)) days.set(date, JSON.parse(fs.readFileSync(path.join(root, `scripts/fixtures/first-snaps/${date}.json`), "utf8")));
  return PLAYS.createPlay(days.get(date), { book, pick, pre });
}

function camera(view, preset = "director") {
  const dir = D.createDirector({ preset }), jerk = MT.createJerk(view.aspect, 900), b = {};
  const c = {
    dir, b, pose: null, speed: 0, jerk: 0, cuts: 0,
    step(s, more = {}, dt = DT) {
      c.pose = dir.update(s, null, { dt, aspect: view.aspect, safe: view.safe, scale: view.scale, veiled: true, ...more });
      if (c.pose.cut) c.cuts++;
      const j = jerk(c.pose, c.pose.cut, dt);
      if (j) { c.speed = Math.max(c.speed, j.speed); c.jerk = Math.max(c.jerk, Math.sqrt(j.sq)); }
      G.basis(c.pose, view.aspect, b);
      return c.pose;
    },
    calm() { c.speed = c.jerk = 0; },
    // Median height of the players on screen.
    size(s) {
      const v = [...s.offense, ...s.defense].map((p) => MT.sizeOf(b, p.x, p.y, 2 * view.scale)).sort((x, y) => x - y);
      return v[v.length >> 1];
    },
    holds(p) { return MT.inFrame(b, p.x, p.y, view.safe, 2 * view.scale); },
  };
  return c;
}

function toSnap(P, cams) {
  for (const c of cams) c.step(P.state);
  for (let i = 0; i < 900 && P.state.phase === "presnap"; i++) {
    P.tick();
    if (P.state.phase === "presnap") for (const c of cams) c.step(P.state);
  }
  assert.equal(P.state.phase, "live");
  for (const c of cams) c.calm();
}

function inBowl(p, what) {
  assert.ok(POSE.every((k) => Number.isFinite(p[k])), `${what}: finite pose`);
  assert.ok(G.outsideWall(p.x, p.y) < 4, `${what}: camera ${G.outsideWall(p.x, p.y).toFixed(1)} yd outside the wall`);
  assert.ok(p.z >= Math.max(2, G.floorAt(p.x, p.y) - 0.5), `${what}: camera at ${p.z.toFixed(1)} yd`);
}

test("the read pushes in after the snap and leaves the pre-snap shot alone", () => {
  for (const view of [WIDE, LAPTOP]) {
    let gain = 0;
    const snaps = SNAPS.slice(0, 4);
    for (const snap of snaps) {
      const P = play(snap, "hold"), s = P.state, now = camera(view), was = camera(view, HELD);
      toSnap(P, [now, was]);
      for (const k of POSE) assert.equal(now.pose[k], was.pose[k], "pre-snap framing is unchanged");
      for (const d of s.defense) assert.ok(now.holds(d), `${snap}: ${d.id} in view before the snap`);
      while (s.phase === "live" && s.t < 1.4) { P.tick(); now.step(s); was.step(s); }
      gain += now.size(s) / was.size(s);
      assert.ok(now.speed < 6, `${snap}: ${now.speed} px a frame`);
      assert.ok(now.jerk < 0.6, `${snap}: jerk ${now.jerk}`);
      assert.equal(now.cuts, 1, "only the first frame cuts");
    }
    gain /= snaps.length;
    assert.ok(gain > 1.07 && gain < 1.4, `players ${gain.toFixed(3)} times as large`);
  }
});

test("every eligible receiver stays inside the safe area through a held ball", () => {
  for (const snap of SNAPS) for (const view of [WIDE, LAPTOP, SQUARE, TALL]) {
    const P = play(snap, "hold"), s = P.state, c = camera(view);
    toSnap(P, [c]);
    for (let n = 0; n < 480 && s.phase === "live" && !s.qbRunner; n++) {
      c.step(s);
      for (const r of D.eligible(s)) assert.ok(c.holds(r), `${snap} at ${s.t.toFixed(2)} s: ${r.id} outside`);
      assert.ok(MT.pointIn(c.b, s.qb.x, s.qb.y, view.scale, view.safe), `${snap}: quarterback outside`);
      inBowl(c.pose, snap);
      P.tick();
    }
    assert.ok(c.jerk < 0.8, `${snap}: jerk ${c.jerk}`);
  }
});

test("the move to the catch leaves a closer read without a pop", () => {
  for (const snap of SNAPS.slice(0, 6)) {
    const P = play(snap, "deep"), s = P.state, c = camera(LAPTOP);
    toSnap(P, [c]);
    for (let n = 0; n < 600 && (s.phase === "live" || s.phase === "air"); n++) {
      c.step(s);
      if (s.phase === "air" && s.ball.target) {
        const t = s.byId[s.ball.targetId];
        if (t) assert.ok(MT.pointIn(c.b, t.x, t.y, 1), `${snap}: target off screen`);
        assert.ok(MT.pointIn(c.b, s.ball.x, s.ball.y, s.ball.z), `${snap}: ball off screen`);
      }
      P.tick();
    }
    assert.ok(c.jerk < 2, `${snap}: jerk ${c.jerk}`);
    assert.equal(c.cuts, 1);
  }
});

test("the read never follows a defender after the snap", () => {
  const run = (shift) => {
    const P = play(SNAPS[0], "hold"), s = P.state, c = camera(LAPTOP);
    toSnap(P, [c]);
    for (let i = 0; i < 90; i++) {
      P.tick();
      for (const d of s.defense) { d.y += shift; d.x += shift / 4; }
      c.step(s);
      for (const d of s.defense) { d.y -= shift; d.x -= shift / 4; }
    }
    return POSE.map((k) => c.pose[k]);
  };
  const a = run(0), b = run(30);
  a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < 1e-6, POSE[i]));
});

test("a paused read holds still and carries on smoothly", () => {
  const P = play(SNAPS[0], "hold"), s = P.state, page = { covered: false, paused: false };
  const cam = CAM.createCamera({ lead: () => 0, scale: () => 1, veiled: () => true, page: () => page });
  const c = {}, jerk = MT.createJerk(WIDE.aspect, 900);
  const go = () => cam.ease(c, cam.goal("broadcast", s, { aspect: WIDE.aspect, huddle: false, replay: false, routes: null, safe: WIDE.safe, figScale: 1 }), DT, false);
  go();
  while (s.phase === "presnap" || s.t < 0.5) { P.tick(); go(); }
  const held = { ...c };
  page.covered = page.paused = true;
  for (let i = 0; i < 30; i++) go();
  assert.deepEqual(c, held);
  page.covered = page.paused = false;
  jerk(c, true, DT);
  let most = 0;
  for (let i = 0; i < 60; i++) { P.tick(); go(); const j = jerk(c, false, DT); if (j) most = Math.max(most, Math.sqrt(j.sq)); }
  assert.notDeepEqual(c, held);
  assert.ok(most < 0.6, `jerk ${most}`);
});

test("leaving All-22 or resizing mid-read lands on a shot that holds the receivers", () => {
  const P = play(SNAPS[1], "hold"), s = P.state, dir = D.createDirector();
  const go = (view, mode = "broadcast") => dir.update(s, null, { dt: DT, aspect: view.aspect, safe: view.safe, scale: view.scale, mode, veiled: true });
  const check = (view, pose) => {
    const b = G.basis(pose, view.aspect, {});
    for (const r of D.eligible(s)) assert.ok(MT.inFrame(b, r.x, r.y, view.safe, 2 * view.scale), `${r.id} outside at ${s.t.toFixed(2)}`);
    inBowl(pose, "mid-read");
  };
  go(LAPTOP, "all22");
  while (s.phase === "presnap" || s.t < 1) { P.tick(); assert.equal(go(LAPTOP, "all22").shot, "all22"); }
  for (let i = 0; i < 30; i++) { P.tick(); check(LAPTOP, go(LAPTOP)); }
  let pose;
  for (let i = 0; i < 90 && s.phase === "live"; i++) { P.tick(); pose = go(SQUARE); }
  if (s.phase === "live") check(SQUARE, pose);
});

test("a small resize after the snap or a snap during the glide does not pull the read back early", () => {
  const view = { aspect: 620 / 862, safe: { left: 0.05, right: 0.95, top: 0.1, bottom: 0.86 }, scale: 1 };
  const shorter = { ...view, aspect: 620 / 852 };
  const at = (c, s) => MT.sizeOf(c.b, s.ballX, s.los, 2);
  for (const snap of [["2027-01-17", "mcvay"], ["2027-01-10", "reid"], ["2027-01-11", "mcvay"]]) {
    const P = play(snap, "hold"), s = P.state, plain = camera(shorter), moved = camera(view);
    toSnap(P, [plain, moved]);
    const before = at(plain, s);
    let one = 0, late = 0;
    for (let i = 0; i < 180 && s.phase === "live" && !s.qbRunner; i++) {
      plain.step(s);
      moved.step(s, i >= 9 ? { aspect: shorter.aspect } : {});
      if (i >= 9) G.basis(moved.pose, shorter.aspect, moved.b);
      for (const r of D.eligible(s)) assert.ok(moved.holds(r), `${snap} at ${s.t.toFixed(2)} s: ${r.id} outside`);
      if (i === 60) one = at(moved, s) / at(plain, s);
      late = at(moved, s) / before;
      P.tick();
    }
    assert.ok(one > 0.9, `${snap}: ${one.toFixed(2)} of the undisturbed read at 1 s`);
    assert.ok(late < 0.95, `${snap}: opens later (${late.toFixed(2)})`);
  }
  for (const snap of [["2027-01-14", "shanahan"], ["2027-01-25", "mcvay"], ["2027-01-11", "mcvay"]]) for (const v of [LAPTOP, view]) {
    const P = play(snap, "hold", 0.05), s = P.state, c = camera(v);
    for (let i = 0; i < 20; i++) c.step(s, { huddle: true });
    toSnap(P, [c]);
    for (let i = 0; i < 180 && s.phase === "live" && !s.qbRunner; i++) {
      c.step(s);
      if (i >= 60) for (const r of D.eligible(s)) assert.ok(c.holds(r), `${snap} glide at ${s.t.toFixed(2)} s: ${r.id} outside`);
      P.tick();
    }
  }
});

test("a receiver's track follows his route and stops where he settles", () => {
  const P = play(SNAPS[0], "hold"), s = P.state;
  while (s.phase === "presnap" || s.t < 0.5) P.tick();
  const list = D.eligible(s).filter((r) => !r.screenBlock);
  const ahead = list.map((r) => PUSH.track(r, s, 1, 0.2));
  for (const t of ahead) assert.equal(t.length, 6);
  for (let i = 0; i < 48; i++) P.tick();
  list.forEach((r, i) => {
    if (s.scramble || r.screenBlock) return;
    const [x, y] = ahead[i][4];
    assert.ok(Math.hypot(x - r.x, y - r.y) < 3, `${r.id} ${Math.hypot(x - r.x, y - r.y).toFixed(1)} yd off`);
  });
  const still = PUSH.track({ x: 10, y: 40, vx: 0, vy: 0, status: "settled", settleX: 11, route: { pts: [] } }, s, 0.6, 0.2);
  assert.deepEqual(still[3], [10, 40, 11]);
});
