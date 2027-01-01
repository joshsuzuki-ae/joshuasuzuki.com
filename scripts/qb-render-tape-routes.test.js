"use strict";

// Route breaks in the new renderer (qb/gfx/anim/route.js, layers/routes.js).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const qb = path.join(__dirname, "..", "qb");
const load = (file) => import(pathToFileURL(path.join(qb, file)).href);
const bytes = (file) => { const b = fs.readFileSync(path.join(qb, file)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const UP = Math.PI / 2;

let L, A, S, R, B, layer, D, lib;
test.before(async () => {
  [L, A, S, R, B, layer, D] = await Promise.all(["locomotion/library", "locomotion/animator", "locomotion/steer", "route", "layers/routes/body", "layers/routes", "locomotion/gait-drive"].map((f) => load(`gfx/anim/${f}.js`)));
  lib = L.parseLibrary(bytes("gfx/anim/locomotion/assets/locomotion.bin"));
});

const record = (o) => ({ idx: 0, x: 20, y: 40, kind: "square", style: "sharp", in: UP, out: Math.PI, turn: UP, t: 3, brakeT: 2.2, doneT: 3.5, vIn: 6.6, vCut: 4.8, covert: false, settled: false, off: null, ...o });
const receiver = (o) => ({ id: "o_X", side: "O", pos: "WR", status: "route", x: 20, y: 35, vx: 0, vy: 6.6, home: { x: 20, y: 25 }, routeKey: "dig",
  attrs: { speed: 10, accel: 8.9, decel: 5.7, lat: 7.5 }, route: { key: "dig", idx: 0, pts: [{ x: 20, y: 40 }, { x: 5, y: 40 }] }, ...o });
const snapOf = (o) => ({ phase: "live", t: 2.2, physics: 2, los: 25, ballX: 26, qb: { id: "o_QB", x: 26, y: 19 }, ...o });

test("planned breaks are told about a second ahead, past a skipped sit", () => {
  const plan = R.createBreakPlan(), p = receiver({ breaks: [record()] }), s = snapOf({ t: 1.2 });
  assert.equal(R.planBreak(plan, p, s), null);
  s.t = 2.2;
  const b = R.planBreak(plan, p, s);
  assert.ok(b && b.known && b.kind === "square" && b.style === "sharp" && b.turn > 1.5);
  assert.ok(b.until > 0.2 && b.until <= 0.8 && b.brake > 0.2, `${b.until} ${b.brake}`);

  p.breaks = [record({ kind: "stop", t: 2.5, y: 36, covert: true, off: 2.0 }), record({ idx: 1, style: "round" })];
  const c = R.planBreak(plan, p, s);
  assert.ok(c && c.kind === "square" && c.style === "round" && !c.covert);
  // On a replay the same sit still stands before it was given up.
  p.breaks[0].off = 2.4;
  assert.equal(R.planBreak(plan, p, snapOf({ t: 2.2, tape: {} }), true).kind, "stop");
  // Records with fields missing are read without harm.
  p.breaks = [null, { t: 3, x: 20, y: 40, in: UP, out: Math.PI }];
  assert.ok(Number.isFinite(R.planBreak(plan, p, s).until));
});

test("a stop turns the same way round whenever it is read", () => {
  const plan = R.createBreakPlan(), turn = 2.26;
  const p = receiver({ y: 36, route: { key: "curl", idx: 0, pts: [{ x: 20, y: 40 }, { x: 19.2, y: 39.3, stop: true }] },
    breaks: [record({ kind: "stop", turn, out: UP + turn, vCut: 1.4, made: false })] });
  const side = (x, y, t, replay) => Math.sign(R.planBreak(plan, p, snapOf({ t, qb: { id: "o_QB", x, y, home: { x: 30, y: 20 } } }), replay).turn);
  const first = side(30, 24, 2.2, false);
  assert.equal(side(30, 16, 2.8, false), first);
  assert.equal(side(29, 15, 3.2, true), first);
});

test("a break he still makes after an early throw is kept", () => {
  const plan = R.createBreakPlan(), p = receiver({ breaks: [record({ off: 2.1 })] });
  const s = snapOf({ phase: "air", throwInfo: { targetId: "o_X", t: 2.02, aim: { x: 12, y: 40 } }, ball: { targetId: "o_X", target: { x: 12, y: 40 } } });
  const b = R.planBreak(plan, p, s);
  assert.ok(b && b.thrown && b.kind === "square");
  s.ball.target = s.throwInfo.aim = { x: 20, y: 60 };
  assert.equal(R.planBreak(plan, p, s), null, "sent straight on");
});

test("bodies without planned breaks get theirs from the waypoints", () => {
  const plan = R.createBreakPlan(), s = snapOf({ physics: 1 }), attrs = { speed: 9.6, accel: 9, decel: 16 };
  const p = receiver({ attrs, y: 34, vy: 8 });
  const b = R.planBreak(plan, p, s);
  assert.ok(b && !b.known && b.kind === "square" && b.turn > 1.5 && b.until > 0.4 && b.until < 1.1, b && `${b.until}`);
  p.route.pts = [{ x: 20, y: 40 }, { x: 21.5, y: 38, stop: true }];
  const c = R.planBreak(plan, p, s);
  assert.ok(c && c.kind === "stop" && c.turn < -2 && c.back > 2);
  p.route.vsMan = "out";
  assert.ok(R.planBreak(plan, p, s).covert);
  assert.equal(R.planBreak(plan, { ...p, side: "D" }, s), null);
});

// Runs up +y and breaks left at T0. Returns what the body did.
const T0 = 2;
function run({ kind = "square", style = "sharp", fps = 60, scale = 1, hidden = false, from = 0, on = true, swerve = 0, each } = {}) {
  const a = A.createAnimator(lib, { seed: 3, scale }), steer = S.createSteerInput();
  Object.assign(steer, { on: true, cover: false, effort: 1, style: 5 });
  const K = (a.effort.brk = B.createBreak()), stop = kind === "stop";
  const turn = stop ? 2.6 : UP, vIn = 6.5, vCut = stop ? 1.2 : 4.8, dec = stop ? 5 : 2.6, bend = stop ? 8 : 1.8;
  Object.assign(K.plan, { key: 1, kind, style, x: 0, y: 0, in: UP, out: UP + turn, turn, brake: (vIn - vCut) / dec, after: 0.8, vIn, vCut, back: stop ? 2 : 0, stem: 12, decel: dec, known: true, soft: true, arc: stop ? 0 : 0.15, curve: stop ? 0 : bend });
  const dt = 1 / fps, o = { steps: [], early: 0, lead: 0, low: 9, high: 0, n: 0, lat: 0, out: 0, pop: 0, rot: [], hist: [] };
  let x = 0, y = 0, v = vIn, h = UP + swerve, begun = false, last = null;
  const down = [false, false];
  for (let i = 0; i * dt < T0 + 2; i++) {
    const t = i * dt - T0;
    if (t < 0) v = Math.min(vIn, vCut - dec * (t + (stop ? 0 : 0.15)));
    else v = stop ? Math.min(2.2, v + 3 * dt) : Math.min(7, v + (t > 0.6 ? 2 : 0) * dt);
    if (t > (stop ? 0 : -0.15)) h = Math.min(UP + turn, h + bend * dt);
    const vx = Math.cos(h) * v, vy = Math.sin(h) * v;
    x += vx * dt; y += vy * dt;
    if (t < from - T0) continue;
    const face = stop && t > 0 ? UP + turn : h;
    steer.watch = face;
    if (on && !begun && t > -1.2) { begun = true; K.tau = t - (a.started ? dt : 0); B.beginBreak(K, !a.started); }
    K.face = face; K.hidden = hidden && t < 0; K.detour = swerve !== 0 && t < 0.1;
    const inp = { x: x * scale, y: y * scale, vx: vx * scale, vy: vy * scale, face, flags: 0, steer };
    a.update(inp, dt);
    const g = a.body.fk.gp;
    assert.ok(g.every(Number.isFinite));
    const W = (b) => [x + g[b * 3 + 2] * a.cos - g[b * 3] * a.sin, y + g[b * 3 + 2] * a.sin + g[b * 3] * a.cos, g[b * 3 + 1]];
    const hip = W(1), l = W(8), r = W(18);
    const chest = wrap(Math.atan2(l[1] - r[1], l[0] - r[0]) - UP - UP);
    o.rot.push([t, chest < -1.5 ? chest + 2 * Math.PI : chest]);
    if (t > -0.8 && t < -0.2) o.early = Math.max(o.early, Math.abs(wrap(a.heading - UP)), K.live ? Math.abs(K.twist) + Math.abs(K.look) + K.wide : 0);
    if (Math.abs(t + 0.25) < dt) o.lead = chest;
    if (t < -1.1 && t > -1.6) { o.high += hip[2]; o.n++; }
    if (Math.abs(t) < 0.3) {
      o.low = Math.min(o.low, hip[2]);
      o.lat = Math.max(o.lat, Math.atan2(-((l[0] + r[0]) / 2 - hip[0]), (l[2] + r[2]) / 2 - hip[2]));
    }
    for (let s = 0; s < 2; s++) {
      const d = a.pose.c[s] > 0.5, f = W(s ? 25 : 15);
      if (d && !down[s]) {
        if (last && t > -1.1 && t < 0.12) o.steps.push(Math.hypot(f[0] - last[0], f[1] - last[1]));
        last = f;
        if (Math.abs(t) < 0.15) o.out = Math.max(o.out, Math.hypot(f[0] - hip[0], f[1] - hip[1]));
      }
      down[s] = d;
    }
    o.hist.push(a.joints(new Float32Array(60)));
    if (o.hist.length > 4) {
      const [p, q, c] = o.hist.slice(-3);
      for (let k = 3; k < 60; k += 3) o.pop = Math.max(o.pop, Math.hypot(c[k] - 2 * q[k] + p[k], c[k + 1] - 2 * q[k + 1] + p[k + 1], c[k + 2] - 2 * q[k + 2] + p[k + 2]) / scale);
    }
    if (each) each({ a, K, t, inp, hip });
  }
  o.drop = o.high / (o.n || 1) - o.low;
  const at = (f) => o.rot.find(([t, c]) => t > -1 && c > f * turn)[0];
  o.span = at(0.9) - at(0.1);
  o.K = K; o.a = a;
  return o;
}

test("a square cut brakes in shortening steps, turns early and plants wide", () => {
  const o = run(), plain = run({ on: false });
  assert.ok(o.steps.length >= 3, `${o.steps}`);
  assert.ok(o.steps[o.steps.length - 1] < o.steps[0] * 0.8, `${o.steps}`);
  assert.ok(o.drop > 0.1 && o.drop < 0.3, `drop ${o.drop}`);
  assert.ok(o.lead > 0.12 && o.lead > plain.lead + 0.1, `lead ${o.lead}`);
  assert.ok(o.out > 0.3 && o.out < 0.7, `out ${o.out}`);
  assert.ok(o.lat > 0.3 && o.lat < 0.68, `lat ${o.lat}`);
  assert.ok(o.pop * 91.44 < 20, `pop ${o.pop * 91.44} cm`);
  assert.ok(!o.K.live, "handed back");
  const soft = run({ style: "round" });
  assert.ok(soft.drop < o.drop - 0.02 && soft.out < o.out, `round ${soft.drop} ${soft.out}`);
});

test("a stop cut sinks and comes round over about half a second", () => {
  const o = run({ kind: "stop" });
  assert.ok(o.drop > 0.1, `drop ${o.drop}`);
  assert.ok(o.span > 0.4 && o.span < 0.95, `turn ${o.span}`);
  assert.ok(o.steps[o.steps.length - 1] < o.steps[0] * 0.8, `${o.steps}`);
  assert.ok(o.pop * 91.44 < 20, `pop ${o.pop * 91.44} cm`);
});

test("a hidden break shows no direction early", () => {
  for (const kind of ["square", "stop"]) {
    const o = run({ kind, hidden: true }), plain = run({ kind, on: false });
    const open = run({ kind });
    assert.ok(o.early < plain.early + 0.05 && open.early > o.early + 0.1, `${kind} ${o.early} ${plain.early} ${open.early}`);
  }
});

test("breaks hold at other rates and sizes, on a held frame and after a cut", () => {
  const o = run();
  for (const [fps, scale] of [[20, 1], [144, 1.75], [240, 1.14]]) {
    const q = run({ fps, scale });
    assert.ok(Math.abs(q.drop - o.drop) < 0.08 && Math.abs(q.lat - o.lat) < 0.15, `${fps} fps: ${q.drop} ${q.lat}`);
  }
  run({ kind: "stop", each({ a, inp, t }) {
    if (Math.abs(t) > 0.008) return;
    const was = a.joints(new Float32Array(60));
    a.update(inp, 0);
    assert.deepEqual(a.joints(new Float32Array(60)), was);
  } });
  const cut = run({ kind: "stop", from: T0 + 0.2 });
  assert.ok(cut.low < 1.0, `low ${cut.low}`);
});

test("the layer keeps a covert break hidden in live play only", () => {
  const go = (replay) => {
    const a = A.createAnimator(lib, { seed: 3 }), lay = layer.default();
    const p = receiver({ y: 28, breaks: [record({ covert: true, t: 2, brakeT: 1.2, doneT: 2.5 })] });
    const s = snapOf({ t: 0.2, tape: replay ? {} : undefined });
    const I = { x: 20, y: 28, face: UP, legs: true, eyes: false, chest: 0, look: 0, ball: { on: false }, hands: { meet: 0, world: 0, pin: 0 } };
    const m = { it: { p, x: 20, y: 28 }, anim: a, intent: I, seed: 7, chest: 0, look: 0, layer: "" };
    const F = { play: s, ctx: { replay }, items: [m.it] }, inp = { x: 20, y: 28, vx: 0, vy: 0, face: UP, flags: 0 };
    let most = 0, gathered = 0;
    for (let i = 0; i < 80; i++) {
      s.t += 1 / 60; p.vy = Math.max(4.8, p.vy - 2.6 / 60); p.y += p.vy / 60; I.y = inp.y = p.y; inp.vy = p.vy;
      lay.frame(F); lay.intent(m, F, 1 / 60, i === 0); lay.loco(m, inp, F, 1 / 60);
      a.update(inp, 1 / 60);
      const K = a.effort.brk;
      most = Math.max(most, Math.abs(K.twist), Math.abs(K.hips)); gathered = Math.max(gathered, K.drop);
    }
    return { most, gathered };
  };
  const live = go(false), again = go(true);
  assert.ok(live.gathered > 0.02 && live.most < 1e-6, `${live.gathered} ${live.most}`);
  assert.ok(again.most > 0.05, `${again.most}`);
});

// A way round somebody on the leg into the record's break.
const detour = (o) => ({ legs: [{ ax: 20, ay: 25, bx: 20, by: 40, ux: 0, uy: 1, l: 15, d0: 0, b: 0 }], k: 0,
  around: { bumps: [{ a: -1.5, b: 1, c: 10, d: 14, x: -2, y: 0 }], end: 15.5, step: null }, ...o });

test("a way round somebody keeps the planned break and is none itself", () => {
  const plan = R.createBreakPlan(), s = snapOf({ t: 1.9 }), h = UP + 1.0;
  const p = receiver({ x: 19, y: 34, vx: Math.cos(h) * 6, vy: Math.sin(h) * 6, startAt: 0.3, breaks: [record()] });
  assert.equal(R.planBreak(plan, p, s, false, 1.3), null, "shoved off his route");
  p.route.run = detour();
  assert.ok(R.detouring(p, s) && R.detouring(p, s, 1000, true));
  for (const replay of [false, true]) assert.equal(R.planBreak(plan, p, s, replay, 1.3).key, 1000);
  // Stepping aside before he goes.
  s.t = 1.9; p.startAt = 2.1;
  assert.equal(R.planBreak(plan, p, s, false, 1.3), null);
  p.startAt = 0.3; p.y = 37; p.vx = 0; p.vy = 6; s.t = 2.5;
  assert.equal(R.routeBreak(R.createBreakHint(), p, s), null);
  p.route.run.around = null;
  assert.ok(R.routeBreak(R.createBreakHint(), p, s));

  // His hips stay on the line he runs, and the turn waits for the break.
  for (const swerve of [0.6, -0.5]) {
    let most = 0, off = 0;
    const o = run({ swerve, each({ a, K, t }) {
      if (t > -0.8 && t < -0.55) { most = Math.max(most, Math.abs(K.path), K.hips); off = Math.max(off, Math.abs(wrap(a.heading - UP - swerve))); }
    } });
    assert.ok(most < 0.05 && off < 0.15, `${swerve}: ${most} ${off}`);
    assert.ok(o.pop * 91.44 < 20, `pop ${o.pop * 91.44} cm`);
    assert.ok(!o.K.live, "handed back");
  }
});

test("a way round somebody gives no covert break away", () => {
  const a = A.createAnimator(lib, { seed: 3 }), lay = layer.default(), h = UP + 0.5;
  const p = receiver({ y: 28, startAt: 0.1, breaks: [record({ covert: true, t: 2, brakeT: 1.2, doneT: 2.5 })] });
  p.route.run = detour();
  const s = snapOf({ t: 0.2 });
  const I = { x: 20, y: 28, face: h, legs: true, eyes: false, chest: 0, look: 0, ball: { on: false }, hands: { meet: 0, world: 0, pin: 0 } };
  const m = { it: { p, x: 20, y: 28 }, anim: a, intent: I, seed: 7, chest: 0, look: 0, layer: "" };
  const F = { play: s, ctx: { replay: false }, items: [m.it] }, inp = { x: 20, y: 28, vx: 0, vy: 0, face: h, flags: 0 };
  let hid = 0, calm = 0, v = 6.6;
  for (let i = 0; i < 80; i++) {
    s.t += 1 / 60; v = Math.max(4.8, v - 2.6 / 60); p.vx = inp.vx = Math.cos(h) * v; p.vy = inp.vy = Math.sin(h) * v;
    p.x += p.vx / 60; p.y += p.vy / 60; I.x = inp.x = p.x; I.y = inp.y = p.y;
    lay.frame(F); lay.intent(m, F, 1 / 60, i === 0); lay.loco(m, inp, F, 1 / 60);
    const K = a.effort.brk;
    if (B.keepsGait(K) && !K.live) calm++;
    a.update(inp, 1 / 60);
    if (K.live) { assert.ok(K.hidden, `shown at ${K.tau}`); hid++; }
  }
  assert.ok(hid > 30 && calm > 5, `${hid} ${calm}`);
});

test("the older hint is held back only where the layer sets it aside", () => {
  const go = (breaks, down) => {
    const a = A.createAnimator(lib, { seed: 3 }), lay = layer.default();
    const p = receiver({ y: 37, breaks }), s = snapOf({ t: 2.5 });
    const I = { x: 20, y: 37, face: UP, legs: true, eyes: false, down, chest: 0, look: 0, ball: { on: false }, hands: { meet: 0, world: 0, pin: 0 } };
    const m = { it: { p, x: 20, y: 37 }, anim: a, intent: I, seed: 7, chest: 0, look: 0, layer: "", bend: R.createBreakHint() };
    const F = { play: s, ctx: { replay: false }, items: [m.it] }, inp = { x: 20, y: 37, vx: 0, vy: p.vy, face: UP, flags: 0, route: null };
    const plain = R.routeBreak(R.createBreakHint(), p, s);
    assert.ok(plain);
    lay.frame(F); lay.intent(m, F, 1 / 60, true);
    inp.route = R.routeBreak(m.bend, p, s, false);
    lay.loco(m, inp, F, 1 / 60);
    return { got: inp.route && { ...inp.route }, plain: { ...plain } };
  };
  assert.equal(go([record()], false).got, null);
  const kept = go([record()], true);
  assert.deepEqual(kept.got, kept.plain);
  // A hint nobody collects is told again the next time.
  const h = R.createBreakHint(), p = receiver({ y: 37 });
  R.holdHint(h);
  assert.equal(R.routeBreak(h, p, snapOf()), null);
  assert.ok(R.routeBreak(h, p, snapOf()));
});

test("coming into a break out of a hard drive, the drive fades gradually and less of it is borrowed", () => {
  const go = (driven) => {
    const a = A.createAnimator(lib, { seed: 3 }), lay = layer.default(), dt = 1 / 60;
    const gait = Object.assign(D.createGaitInput(), { w: 1, top: 10, accel: 8.9, measured: true, planned: true });
    const p = receiver({ y: 26, vy: driven ? 2.5 : 6.6, breaks: [record({ t: 2.4, brakeT: 1.7, doneT: 2.9 })] });
    const s = snapOf({ t: 0.3 });
    const I = { x: 20, y: 26, face: UP, legs: true, eyes: false, chest: 0, look: 0, ball: { on: false }, hands: { meet: 0, world: 0, pin: 0 } };
    const m = { it: { p, x: 20, y: 26 }, anim: a, intent: I, seed: 7, chest: 0, look: 0, layer: "" };
    const F = { play: s, ctx: { replay: false }, items: [m.it] }, inp = { x: 20, y: 26, vx: 0, vy: p.vy, face: UP, flags: 0, gait };
    const o = { drive: 0, fall: 0, under: 0, pop: 0, held: 0 }, hist = [];
    let was = 0;
    for (let i = 0; i < 110; i++) {
      s.t += dt;
      if (driven) p.vy += 8.9 * (1 - p.vy / 10.26) * dt;
      p.y += p.vy * dt; I.y = inp.y = p.y; inp.vy = p.vy;
      gait.near = 0; gait.most = 1; gait.arms = 1;
      lay.frame(F); lay.intent(m, F, dt, i === 0); lay.loco(m, inp, F, dt);
      a.update(inp, dt);
      const K = a.effort.brk, st = a.sel.st;
      if (D.comesIn(a)) {
        o.drive = Math.max(o.drive, st.drive); o.fall = Math.max(o.fall, was - st.drive);
        if (K.hold && K.seen) { o.held++; o.under = Math.max(o.under, K.under); }
      }
      was = st.drive;
      hist.push(a.joints(new Float32Array(60)));
      if (hist.length > 10 && K.live && K.hold) {
        const [q0, q1, q2] = hist.slice(-3);
        for (let k = 3; k < 60; k += 3) o.pop = Math.max(o.pop, Math.hypot(q2[k] - 2 * q1[k] + q0[k], q2[k + 1] - 2 * q1[k + 1] + q0[k + 1], q2[k + 2] - 2 * q1[k + 2] + q0[k + 2]));
      }
    }
    return o;
  };
  const hard = go(true), easy = go(false);
  assert.ok(hard.held > 30 && easy.held > 30 && hard.drive > 0.6 && easy.drive < 0.1, JSON.stringify([hard, easy]));
  assert.ok(hard.fall < 0.055, `drive fell ${hard.fall} in a frame`);
  assert.ok(hard.under < 0.8 && easy.under > 0.95, `borrowed ${hard.under} ${easy.under}`);
  assert.ok(hard.pop * 91.44 < 20, `pop ${hard.pop * 91.44} cm`);
});

test("ordinary braking and turning show on the gentler measured body", () => {
  const go = (soft) => {
    const a = A.createAnimator(lib, { seed: 3 }), steer = Object.assign(S.createSteerInput(), { on: true, cover: false, effort: 1, style: 5, soft });
    let x = 0, y = 0, v = 6, h = 0, brake = 0, bend = 0;
    for (let i = 0; i < 200; i++) {
      const t = i / 60;
      if (t > 1 && t < 1.6) h += 1.1 / 60; else if (t > 2.2) v = Math.max(0, v - 5 / 60);
      x += Math.cos(h) * v / 60; y += Math.sin(h) * v / 60; steer.watch = h;
      a.update({ x, y, vx: Math.cos(h) * v, vy: Math.sin(h) * v, face: h, flags: 0, steer }, 1 / 60);
      brake = Math.max(brake, a.effort.brake.x); bend = Math.max(bend, a.effort.load.x);
    }
    return { brake, bend };
  };
  const soft = go(true), old = go(false);
  assert.ok(soft.brake > 0.5 && soft.brake > old.brake + 0.3, `${soft.brake} ${old.brake}`);
  assert.ok(soft.bend > 0.3 && soft.bend > old.bend + 0.2, `${soft.bend} ${old.bend}`);
});

test("the routes layer drives a live snap without errors", async () => {
  const [core, cap, gltf, themes, plays] = await Promise.all(["gfx/anim/core.js", "js/gameday/captured.js", "gfx/anim/gltf.js", "js/render/teams.js", "../scripts/gfx-preview/plays.js"].map(load));
  const builds = core.describeBuilds({ receiver: await gltf.parseGlb(bytes("gfx/anim/assets/receiver_lod1.glb"), false) }, lib);
  const theme = themes.resolveTheme({ playbook: "reid", seedKey: "routes", kickoff: "day", weather: { kind: "clear" } });
  const c = core.createCore({ clips: cap.parseClips(bytes("js/gameday/assets/mocap.bin")), theme, builds, layers: ["loco", "routes", "catch"] });
  const P = plays.PLAYS.find((q) => q.id === "sack"), d = plays.createPlay(JSON.parse(fs.readFileSync(path.join(__dirname, `fixtures/first-snaps/${P.date}.json`), "utf8")), { ...P, pre: 0.05 });
  for (let i = 0; i < 600 && d.state.phase === "presnap"; i++) d.tick();
  let held = 0;
  for (let i = 0; i < 120 && !d.over; i++) {
    d.tick(); d.tick();
    const o = c.update({ state: d.state, theme, now: 1 + i / 30, cut: i === 0 || i === 90 });
    for (const m of o.men) {
      assert.ok(m.fk.gp.every(Number.isFinite));
      const K = m.anim && m.anim.effort.brk;
      if (K && K.live && K.hold) { held++; assert.equal(m.it.p.side, "O"); }
    }
  }
  assert.deepEqual(c.layerErrors, []);
  assert.ok(held > 10, `${held}`);
});
