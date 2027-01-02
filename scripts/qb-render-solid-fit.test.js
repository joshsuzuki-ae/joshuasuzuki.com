"use strict";

// Men moved off the lowered helmet view keep out of each other on snaps
// with solid bodies (qb/gfx/camera/down-fit.js).

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const load = (file) => import(pathToFileURL(path.join(__dirname, "..", "qb", file)).href);
const M = {};
test.before(async () => {
  [M.room, M.fit, M.down] = await Promise.all(["gfx/camera/tackle-room.js", "gfx/camera/down-fit.js", "js/gameday/down-view.js"].map(load));
});

const EYE = [0, 0, 0.7];
const hyp = Math.hypot;

// The lens at the origin looking up +y. Men stand off to its side.
function fall(more = {}) {
  const s = { solid: 1, phase: "live", t: 3, qb: { id: "q" }, offense: [], byId: {}, tackle: { t0: 3, by: "hit" }, ...more };
  const plan = { t0: 3, by: "hit", x: 0, y: 0, z: 0.7, toYaw: Math.PI / 2, side: 1 };
  M.down.tellFall(s, plan);
  return { s, plan, room: M.room.createTackleRoom(), view: { live: s, frame: { state: s, eyes: "q", steadyEye: true }, dt: 1 / 60, scale: 1 } };
}
function body(x, y, k) {
  const at = (z) => [x * k, y * k, z * k];
  return { k, pelvis: at(1), chest: at(1.4), neck: at(1.6), head: at(1.75), arms: [], legs: [] };
}
// One frame as guard.js runs it. Returns each man's drawn spot and offset.
function frame(F, men, { dt = 1 / 60, cut = false, k = 1 } = {}) {
  Object.assign(F.view, { dt, scale: k });
  F.s.t += dt;
  assert.ok(F.room.begin(F.view, "q", EYE, cut));
  const list = [{ p: { id: "q" } }];
  for (const m of men) {
    const J = body(m.x, m.y || 0, k), o = F.room.push(m.id, J, EYE, F.view, null) || [0, 0];
    list.push({ m: { id: m.id, owned: m.took ? 1 : 0, took: m.took }, x: o[0], y: o[1], J });
  }
  if (F.room.fits(F.view)) F.room.keep(list, F.view);
  return Object.fromEntries(list.slice(1).map((e) => [e.m.id, { x: e.J.pelvis[0] / k, y: e.J.pelvis[1] / k, ox: e.x / k, oy: e.y / k }]));
}
function run(F, men, secs = 1, o = {}) {
  const dt = o.dt || 1 / 60, out = [];
  for (let i = 0; i < Math.round(secs / dt); i++) out.push(frame(F, men, o));
  return out;
}
const gap = (f, a, b) => hyp(f[a].x - f[b].x, f[a].y - f[b].y);
const PAIR = [{ id: "a", x: 1.2 }, { id: "b", x: 2.6 }];

test("a man pushed off the lens carries the man behind him along", () => {
  for (const fps of [20, 60, 144]) for (const k of [1, 1.75]) {
    const F = fall(), out = run(F, PAIR, 1, { dt: 1 / fps, k }), end = out.at(-1);
    assert.ok(hyp(end.a.x, end.a.y) > 2.2, "the near man is still off the lens");
    assert.ok(Math.min(...out.map((f) => gap(f, "a", "b"))) > 0.4, `${fps} fps, scale ${k}: kept apart`);
    assert.ok(end.b.x > end.a.x, "nobody passes through");
    assert.ok(hyp(F.plan.drawn.get("b")[0] / k - end.b.x, F.plan.drawn.get("b")[1] / k - end.b.y) < 1e-6, "told where he is drawn");
  }
});

test("two men locked in a block move as one", () => {
  const men = [{ id: "a", x: 1.2, took: { kind: "block", partner: "b" } }, { id: "b", x: 2, took: { kind: "block", partner: "a" } }];
  const end = run(fall(), men).at(-1);
  assert.ok(hyp(end.a.ox, end.a.oy) > 0.8);
  assert.ok(hyp(end.a.ox - end.b.ox, end.a.oy - end.b.oy) < 0.02);
});

test("the tackler holds his ground and others go round him", () => {
  const men = [{ id: "hit", x: 2.4, took: { kind: "tackle", partner: "q" } }, { id: "a", x: 1.2 }];
  const end = run(fall(), men).at(-1);
  assert.deepEqual([end.hit.ox, end.hit.oy], [0, 0]);
  assert.ok(gap(end, "a", "hit") > 0.4);
});

test("the push gathers speed, holds on a held frame and resets on a cut", () => {
  const F = fall(), out = run(F, PAIR, 0.6);
  let jerk = 0;
  for (let i = 2; i < out.length; i++) for (const id of ["a", "b"]) {
    const [p, q, r] = [out[i - 2][id], out[i - 1][id], out[i][id]];
    jerk = Math.max(jerk, hyp(r.ox - 2 * q.ox + p.ox, r.oy - 2 * q.oy + p.oy));
  }
  assert.ok(jerk < 0.06, `jerk ${jerk}`);
  const held = frame(F, PAIR, { dt: 0 });
  assert.deepEqual(held, out.at(-1));
  const cut = frame(F, PAIR, { cut: true });
  assert.ok(gap(cut, "a", "b") > 0.45, "apart at once after a cut");
  const away = frame(F, [{ id: "a", x: 5 }, { id: "b", x: 6 }], { cut: true });
  assert.deepEqual([away.b.ox, away.b.oy], [0, 0]);
});

test("without solid bodies, or switched off, each man is pushed alone", () => {
  const plain = fall({ solid: 0 }), off = fall();
  const was = run(plain, PAIR, 0.5).at(-1);
  assert.equal(plain.room.fits(plain.view), false);
  M.fit.FIT.on = false;
  try { assert.deepEqual(run(off, PAIR, 0.5).at(-1), was); } finally { M.fit.FIT.on = true; }
});
