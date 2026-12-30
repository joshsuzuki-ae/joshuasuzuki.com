"use strict";

// The garbage-free helpers of locomotion and the animation layers give the
// same numbers, to the last bit, as the helpers they stand in for.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const qb = path.join(__dirname, "..", "qb");
const load = (file) => import(pathToFileURL(path.join(qb, "gfx/anim", file)).href);
const bytes = (file) => { const b = fs.readFileSync(path.join(qb, file)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };

let H, M, K, V, W, S, R, L, A, lib;
test.before(async () => {
  [H, M, K, V, W, S, R, L, A] = await Promise.all(["locomotion/hypot.js", "locomotion/math.js", "layers/react/kin.js", "vec.js", "layers/borrow.js", "skeleton.js", "locomotion/rig.js", "locomotion/library.js", "locomotion/animator.js"].map(load));
  lib = L.parseLibrary(bytes("gfx/anim/locomotion/assets/locomotion.bin"));
});

let seed = 7;
const next = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296 - 0.5; };
const vec = () => [next(), next(), next()];
const unit = () => V.norm(vec());
const quat = () => V.qa(unit(), next() * 6.2);
const same = (a, b, what) => {
  a = typeof a === "number" ? [a] : Array.from(a); b = typeof b === "number" ? [b] : Array.from(b);
  assert.equal(a.length, b.length, what);
  for (let i = 0; i < a.length; i++) assert.ok(Object.is(a[i], b[i]), `${what}[${i}]: ${a[i]} != ${b[i]}`);
};
const f3 = (v) => Float64Array.from(v);

test("hypot2 and hypot3 match Math.hypot", () => {
  const odd = [0, -0, 1, -1, 1e-310, 5e-324, 1e308, -1.7e308, Infinity, -Infinity, NaN, 3.5];
  for (const x of odd) for (const y of odd) {
    same(H.hypot2(x, y), Math.hypot(x, y), `hypot2(${x}, ${y})`);
    for (const z of odd) same(H.hypot3(x, y, z), Math.hypot(x, y, z), `hypot3(${x}, ${y}, ${z})`);
  }
  const out = new Float64Array(1);
  for (let i = 0; i < 5000; i++) {
    const k = 10 ** ((i % 40) - 20), x = next() * k, y = next() * k * (i % 7), z = next() * k;
    same(H.hypot2(x, y), Math.hypot(x, y), "hypot2");
    same(H.hypot3(x, y, z), Math.hypot(x, y, z), "hypot3");
    H.put2(x, y); H.hypotNow(); same(H.h2[2], Math.hypot(x, y), "hypotNow");
    H.hypotInto(f3([x, y, z]), 0, out, 0); same(out[0], Math.hypot(x, y, z), "hypotInto");
  }
});

test("array forms in locomotion/math.js match the scalar forms", () => {
  const o = new Float64Array(4), p = new Float64Array(4), s1 = { x: 0.3, v: 0 }, s2 = { x: 0.3, v: 0 };
  const X1 = [0.2], V1 = [0.1], X2 = [0.2], V2 = [0.1];
  const pairs = [[[0, 1, 0], [0, -1, 0]], [[1, 0, 0], [-1, 0, 0]], [[0, 0, 1], [0, 0, 1]]];
  for (let i = 0; i < 300; i++) pairs.push([unit(), unit()]);
  for (const [a, b] of pairs) {
    const q = quat(), t = next() * 6;
    M.qrot(o, 0, q, 0, ...a); M.qrotV(p, 0, q, 0, f3([9, ...a]), 1); same(p, o, "qrotV");
    M.qaxis(o, 0, ...a, t); M.qaxisV(p, 0, f3(a), t); same(p, o, "qaxisV");
    M.qexp(o, 0, ...a); M.qexpV(p, 0, f3(a), 0); same(p, o, "qexpV");
    M.qfromto(o, 0, ...a, ...b); M.qfromtoV(p, 0, f3(a), f3(b)); same(p, o, "qfromtoV");
    const X = V.norm(V.perp(b, a), V.norm(V.cross(a, Math.abs(a[2]) < 0.9 ? V.FWD : V.LEFT)));
    M.qbasis(o, 0, ...X, ...a, ...V.cross(X, a)); M.qbasisV(p, 0, f3(X), f3(a)); same(p, o, "qbasisV");
    M.spring(s1, t, 0.08, 1 / 60); M.springIn[2] = 1 / 60; M.aimSpring(t, 0.08); M.springNow(s2); same([s2.x, s2.v], [s1.x, s1.v], "springNow");
    M.decay(X1, V1, 0, 0.1, 1 / 60); M.decayIn[0] = 0.1; M.decayIn[1] = 1 / 60; M.decayNow(X2, V2, 0); same([X2[0], V2[0]], [X1[0], V1[0]], "decayNow");
  }
  M.qexp(o, 0, 1e-9, 0, -1e-9); M.qexpV(p, 0, f3([1e-9, 0, -1e-9]), 0); same(p, o, "qexpV small");
});

test("array forms in layers/react/kin.js match the scalar forms", () => {
  const o = K.q4(), p = K.q4(), u = K.v3(), w = K.v3();
  const pairs = [[[0, 1, 0], [0, -1, 0]], [[0, 0, 1], [0, 0, 1]], [[1, 0, 0], [1, 0, 0]]];
  for (let i = 0; i < 300; i++) pairs.push([unit(), unit()]);
  for (const [a, b] of pairs) {
    const q = f3(quat()), r = f3(quat()), t = next() + 0.5;
    K.qrot(u, q, ...a); K.qrotV(w, q, f3(a)); same(w, u, "qrotV");
    K.qunrot(u, q, ...a); K.qunrotV(w, q, f3(a)); same(w, u, "qunrotV");
    K.qaxis(o, ...a, t); K.qaxisV(p, f3(a), t); same(p, o, "qaxisV");
    K.put1(t); K.qaxisNow(p, f3(a)); same(p, o, "qaxisNow");
    K.qfromto(o, ...a, ...b); K.qfromtoV(p, f3(a), f3(b)); same(p, o, "qfromtoV");
    K.qframe(o, ...a, ...b); K.qframeV(p, f3(a), f3(b)); same(p, o, "qframeV");
    K.qypr(o, a[0] * 3, a[1], a[2]); K.put3(a[0] * 3, a[1], a[2]); K.qyprNow(p); same(p, o, "qyprNow");
    K.qmix(o, q, r, t); K.put1(t); K.qmixNow(p, q, r); same(p, o, "qmixNow");
    K.vnorm(K.vset(u, ...a), ...b); K.vnormV(K.vset(w, ...a), f3(b)); same(w, u, "vnormV");
  }
  same(K.vnormV(K.v3(), f3([0, 0, 1])), [0, 0, 1], "vnormV fallback");
});

test("lent vectors in layers/borrow.js match vec.js and skeleton.js", () => {
  const cases = [[[0, 1, 0], [0, -1, 0]], [[1, 0, 0], [-1, 0, 0]], [[0, 0, 1], [0, 0, 1]], [[0, 1, 0], [0, 1, 0]], [[0, 0, 1], [0, 0, -1]]];
  for (let i = 0; i < 300; i++) cases.push([unit(), unit()]);
  const side = { invHand: quat() };
  for (const [a, b] of cases) {
    const m = W.mark(), q = quat(), r = quat(), t = next() + 0.5;
    for (const [name, args] of [["add", [a, b]], ["sub", [a, b]], ["mul", [a, t]], ["mad", [a, b, t]], ["mix", [a, b, t]], ["cross", [a, b]], ["norm", [V.mul(a, 3)]], ["perp", [a, b]],
      ["qi", [q]], ["qm", [q, r]], ["qv", [q, a]], ["qa", [a, t * 5]], ["qs", [q, r, t]], ["qs", [q, V.qs(q, r, 0.01), t]], ["between", [a, b]], ["frame", [a, b]], ["angleAbout", [a, b, unit()]], ["within", [a, b, t]]]) {
      same(W[name](...args), V[name](...args), name);
    }
    same(W.handQ(side, a, b), S.handQ(side, a, b), "handQ");
    same(W.socketQ(a, b), S.socketQ(a, b), "socketQ");
    W.release(m);
  }
  const m = W.mark();
  same(W.norm([0, 0, 0]), V.norm([0, 0, 0]), "norm fallback");
  same(W.norm([0, 0, 0], [1, 0, 0]), [1, 0, 0], "norm given fallback");
  W.release(m);
});

test("lent vectors are reused, nest and survive overflow", () => {
  const m = W.mark(), a = W.vec(1, 2, 3), kept = W.own3(a), inner = W.mark(), b = W.vec(4, 5, 6);
  W.release(inner);
  assert.equal(W.vec(7, 8, 9), b);
  same(a, [1, 2, 3], "outer vector");
  const many = Array.from({ length: 1500 }, (_, i) => W.vec(i, i, i));
  many.forEach((v, i) => assert.equal(v[0], i));
  W.release(m);
  assert.equal(W.mark(), m);
  assert.equal(W.vec(0, 0, 0), a);
  same(kept, [1, 2, 3], "own3");
  W.release(m);
});

test("sampleNow and solveLegAt match sample and solveLeg", () => {
  const c = lib.byName.run, one = R.makePose(), two = R.makePose();
  for (const [t, w] of [[0.1, 1], [0.37, 0.4], [5.2, 0.7]]) {
    L.sample(lib, c, t, one, w); L.sampleIn[0] = t; L.sampleIn[1] = w; L.sampleNow(lib, c, two, null);
    same(two.q, one.q, "q"); same(two.p, one.p, "p"); same(two.c, one.c, "c");
  }
  const f1 = R.forward(lib.rig, one, R.makeFK()), f2 = R.forward(lib.rig, two, R.makeFK()), leg = lib.rig.legs[0], o = leg.ft * 3;
  const to = f3([f1.gp[o] + 0.05, f1.gp[o + 1] + 0.1, f1.gp[o + 2] + 0.08]);
  R.solveLeg(lib.rig, one, f1, leg, ...to); R.solveLegAt(lib.rig, two, f2, leg, to, 0);
  same(two.q, one.q, "leg q"); same(f2.gp, f1.gp, "leg gp");
});

test("a running player stays finite and repeatable", () => {
  const run = () => {
    const a = A.createAnimator(lib, { seed: 5 });
    let x = 0, y = 0;
    for (let i = 0; i < 360; i++) {
      const h = i < 120 ? 0 : 1.5, v = i < 20 || i > 300 ? 0 : 7, vx = Math.cos(h) * v, vy = Math.sin(h) * v;
      x += vx / 60; y += vy / 60;
      a.update({ x, y, vx, vy, face: h, flags: i > 200 ? A.FLAG.BALL : 0 }, 1 / 60);
      for (const n of a.pose.q) if (!Number.isFinite(n)) assert.fail(`frame ${i}`);
    }
    return a.pose.q;
  };
  same(run(), run(), "pose");
});
