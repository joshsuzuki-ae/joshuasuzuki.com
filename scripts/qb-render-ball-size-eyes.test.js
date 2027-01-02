"use strict";

// The first-person hold fitted to a true-size football
// (qb/gfx/anim/layers/eyes/ball-size-grips.js, ball-size-frame.js and
// qb/gfx/anim/under/ball-size-grips.js).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const qb = path.join(__dirname, "..", "qb");
const load = (file) => import(pathToFileURL(path.join(qb, file)).href);
const bytes = (file) => { const b = fs.readFileSync(path.join(qb, file)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };

const DEG = 180 / Math.PI, WIDE = 16 / 9, TALL = 390 / 844, PITCH = -0.07, FOV = 66, CM = 28;
const S0 = { t: 2, snap: 0.3, under: false, set: 1.3, seed: 0, stride: 0, gait: 0, sway: [0, 0, 0], tuck: 0, guard: 0, cock: 0, down: 0, lob: 0, rise: 1, ride: 0, side: 1, lean: 0, feed: 0, gather: 0, push: 0, aim: 0, broke: -1, bob: 0, rock: 0, roam: 0, drift: 0,
  stroke: true, deep: 0.5, run: 0, hit: false, way: 0, hide: 0, mesh: 0, cross: 0, one: 1, hurry: 0, drive: 0, gives: false, to: 0, toX: 0, toY: 0, early: 0 };
let M, V, sk, f, size, R, src, srcFk, hands;

test.before(async () => {
  const dir = "gfx/anim/layers/eyes/";
  const files = { pack: "gfx/players/pack.js", H: "gfx/players/hands.js", sk: "gfx/anim/skeleton.js", vec: "gfx/anim/vec.js", B: "gfx/football/ball-size.js",
    rig: dir + "rig.js", mo: dir + "motion.js", view: dir + "view.js", C: dir + "clutch.js", P: dir + "poses.js", st: dir + "stroke.js", F: dir + "ball-size-frame.js", N: dir + "ball-size-mesh.js",
    keys: "gfx/anim/under/keys.js", under: "gfx/anim/under/rig.js", guide: "fp/js/controls/guide-place.js" };
  M = Object.fromEntries(await Promise.all(Object.entries(files).map(async ([k, file]) => [k, await load(file)])));
  V = M.vec;
  const head = (await M.pack.readPack(bytes("gfx/players/assets/players.bin"))).head;
  sk = M.sk.createSkeleton(M.sk.restFrom(head.bones));
  f = M.rig.fitOf(sk);
  size = (M.B.eyesLength(1) / (M.B.EYES_BODY * head.rigs.quarterback.extras.scale)) * M.P.GROW;
  R = M.rig.createRig(sk); src = M.sk.newPose(sk); srcFk = M.sk.makeFK(); M.sk.fkOf(sk, src, srcFk);
  // The hands drawn from his own eyes.
  const own = Object.keys(head.pieces).find((k) => k.includes("/fphand_")).split("/")[0];
  const rig = M.H.handRig(head.grips[own]);
  hands = Object.keys(rig.surf).map((kind) => ({ rig, kind }));
});

function frame(aspect = WIDE, fov = aspect < 1 ? 96 : FOV) {
  const v = Object.assign(M.view.createView(), { fov, aspect, pitch: PITCH, seen: true });
  M.view.followView(v, 0, true);
  return Object.assign(M.mo.frameFor(M.mo.createFrame(), v, f, size), { aspect });
}
const lay = (o = {}, K = frame()) => M.mo.carry(K, { ...S0, ...o }, M.rig.newLayout());
const angle = (a, b) => Math.acos(Math.max(-1, Math.min(1, V.dot(V.norm(a), V.norm(b))))) * DEG;
const wrap = (d) => ((((d + 180) % 360) + 360) % 360) - 180;
// Where a point lands in the picture, in half heights, and its depth.
function see(K, p) {
  const c = Math.cos(PITCH), s = Math.sin(PITCH), z = p[2] * c + p[1] * s, u = p[1] * c - p[2] * s;
  return [-p[0] / z / K.tv, u / z / K.tv, z];
}
// The ball's width on screen as a share of the picture's height.
const across = (K, l) => (M.C.GIRTH * size) / see(K, l.c)[2] / K.tv;
function outline(K, l) {
  const q = M.C.ballFrame(l.nose, l.lace), o = { shown: 0, top: -9, left: 9, right: -9 };
  for (let i = 0; i < 20; i++) for (let j = 0; j < 16; j++) {
    const x = (i + 0.5) / 20 - 0.5, r = M.C.girthAt(x), d = M.C.round(j * 22.5);
    const p = see(K, V.mad(l.c, V.qv(q, [d[0] * r, x, d[2] * r]), size));
    if (Math.abs(p[0]) < K.aspect && Math.abs(p[1]) < 1) o.shown += 1 / 320;
    o.top = Math.max(o.top, p[1]); o.left = Math.min(o.left, p[0]); o.right = Math.max(o.right, p[0]);
  }
  return o;
}
function solve(K, l) {
  l.floor = K.floor;
  M.rig.solve(R, l, size, [0, 0, 0], 0, 0, src, srcFk, true);
  return sk.sides.map((S, i) => {
    const w = M.sk.P(R.fk, S.hand), e = M.sk.P(R.fk, S.arm.b);
    return { w, s: M.sk.P(R.fk, S.arm.a), palm: R.h[i].palm, bend: angle(V.sub(w, e), R.h[i].fwd) };
  });
}

// The fingers of hand `i` closed on grip `g`, in the ball's frame in cm.
function fingers({ rig, kind }, g, i) {
  const { H } = M, o = M.C.placeOn(f.knuckle, g, i, [0, 0, 0], [0, 1, 0], size, 0, {});
  const q = M.sk.handQ(sk.sides[i], o.fwd, o.palm), inv = V.qi(q), h = H.createHand(rig, i, kind);
  const b = { c: H.toHand(rig, i, V.qv(inv, V.mul(o.wrist, -1))), n: H.toHand(rig, i, V.qv(inv, [0, 1, 0]), 1), L: size * 91.44, hold: 1, eyes: true, fit: g.fit };
  H.stepHand(h, [0.5, 0], b, 0.1, true);
  H.writeHand(h, new Float32Array(H.FINGER_TEXELS * 4), 0);
  H.placeBall(b.c.map((v, k) => v + h.off[k]), b.n, b.L);
  const seat = H.seatOf(h);
  let deep = 0, loose = 0;
  const J = [0, 1, 2, 3, 4].map((fi) => {
    const at = [0, 1, 2, 3].map((k) => V.get3(h.J, fi * 12 + k * 3));
    for (let k = 1; k < 4; k++) deep = Math.max(deep, h.S.rad[fi * 3 + k - 1] - H.ballGap(...at[k]));
    loose = Math.max(loose, H.ballGap(...V.mix(at[2], at[3], 0.6)) - h.S.rad[fi * 3 + 2]);
    return at.map((p) => V.mul(V.add(o.wrist, V.qv(q, H.fromHand(rig, i, V.add(p, seat)))), CM / size));
  });
  return { on: h.on, J, deep, loose };
}
// Degrees round the ball from the laces toward the throwing palm.
const roundOf = (p, i = 1) => (i ? 1 : -1) * Math.atan2(-p[2], p[0]) * DEG;
const tip = (F, n) => F.J[n][3];

function throwing(F, i, what) {
  for (const n of [3, 4]) {
    assert.ok(roundOf(F.J[n][0], i) > 30 && roundOf(tip(F, n), i) < 20 && roundOf(tip(F, n), i) > -30, `${what}: finger ${n} ends ${roundOf(tip(F, n), i).toFixed(0)}° off the laces`);
    assert.ok(Math.abs(tip(F, n)[1]) < 6.5, `${what}: finger ${n} beyond the laces at ${tip(F, n)[1].toFixed(1)} cm`);
  }
  assert.ok(Math.abs(roundOf(tip(F, 0), i)) > 145, `${what}: thumb at ${roundOf(tip(F, 0), i).toFixed(0)}°`);
  assert.ok(Math.abs(wrap(roundOf(tip(F, 0), i) - roundOf(tip(F, 2), i))) > 150, `${what}: thumb not opposite the fingers`);
}
function closed(F, what) {
  assert.ok(F.on > 0.99, what);
  assert.ok(F.deep < 0.8, `${what}: a finger lies ${F.deep.toFixed(2)} cm in the ball`);
  assert.ok(F.loose < 1, `${what}: a fingertip ${F.loose.toFixed(2)} cm off the ball`);
}

test("the ball in his hands is true size beside his body", () => {
  assert.equal(M.B.HELD_IN_EYES, 1);
  assert.ok(Math.abs(size * 91.44 - 28) < 0.6, `${size * 91.44} cm`);
  const { rig } = hands[0], hand = rig.knuckle + rig.L[2].reduce((a, b) => a + b, 0);
  assert.ok((size * 91.44) / hand > 1.2, "longer than the hand");
});

test("the throwing fingers land where a quarterback's do on a 28 cm ball", () => {
  for (const h of hands) {
    const F = fingers(h, M.P.GRIP, 1);
    closed(F, h.kind); throwing(F, 1, h.kind);
    // Forefinger near the tail, ring finger on the second lace, little finger at mid-ball.
    [-10.5, -7, -4, 0.5].forEach((s, n) => assert.ok(Math.abs(tip(F, n + 1)[1] - s) < 2, `${h.kind}: finger ${n + 1} at ${tip(F, n + 1)[1].toFixed(1)} cm`));
    const spread = tip(F, 4)[1] - tip(F, 1)[1];
    assert.ok(spread > 9 && spread < 13, `${h.kind}: spread ${spread.toFixed(1)} cm`);
    assert.ok(Math.abs(tip(F, 0)[1] + 7) < 3.5, `${h.kind}: thumb at ${tip(F, 0)[1].toFixed(1)} cm`);
    for (const n of [1, 4]) assert.ok(Math.abs(roundOf(F.J[n][0]) - 46) < 12, `${h.kind}: knuckle ${n} at ${roundOf(F.J[n][0]).toFixed(0)}°`);
    assert.ok(Math.max(...F.J.flat().map((p) => p[1])) < 3, "the front of the ball is bare");
  }
});

test("the off hand steadies it lower, short of the throwing fingers", () => {
  for (const h of hands) {
    const A = fingers(h, M.P.GRIP, 1), F = fingers(h, M.P.CARRY.l, 0);
    closed(F, h.kind);
    assert.ok(F.J[2][0][1] > A.J[2][0][1] + 2, "lower on the ball");
    for (const n of [2, 3]) {
      const gap = wrap(roundOf(tip(A, n)) - roundOf(tip(F, n)));
      assert.ok(gap > 15 && gap < 60, `${h.kind}: ${gap.toFixed(0)}° between the fingers`);
    }
    assert.ok(Math.abs(roundOf(tip(F, 0))) > 140, "thumb on the near side");
    assert.ok(tip(F, 4)[1] - tip(F, 1)[1] > tip(A, 4)[1] - tip(A, 1)[1], "fingers spread wider");
  }
});

test("every other grip fits the true-size ball", () => {
  const P = M.P;
  assert.equal(P.MESH.r, P.GRIP); assert.equal(P.MESH_LEFT.r, P.GRIP); assert.equal(P.UNDER.r, P.GRIP);
  for (const h of hands) {
    const eased = fingers(h, { ...P.GRIP, fit: lay({ ride: 1, mesh: 2, side: 1, gives: true }).hands[1].fit }, 1), firm = fingers(h, P.GRIP, 1);
    closed(eased, "mesh"); throwing(eased, 1, "mesh");
    assert.ok(tip(eased, 4)[1] - tip(eased, 1)[1] < tip(firm, 4)[1] - tip(firm, 1)[1] - 0.5, "fingers less spread at the mesh");
    const left = fingers(h, P.MESH_LEFT.l, 0);
    closed(left, "left mesh"); throwing(left, 0, "left mesh");
    for (const T of [P.THROWS.bullet, P.THROWS.lob, M.st.strokeOf(0), M.st.strokeOf(1)]) {
      const F = fingers(h, T.let.r, 1);
      closed(F, "release"); throwing(F, 1, "release");
    }
    for (const [name, k] of Object.entries({ catch: P.CATCH, shovel: P.SHOVEL })) {
      const [L, Rh] = [fingers(h, k.l, 0), fingers(h, k.r, 1)];
      closed(L, name); closed(Rh, name);
      assert.ok(Math.abs(wrap(roundOf(L.J[2][0]) - roundOf(Rh.J[2][0]))) > 90, `${name}: a hand either side`);
      for (const F of [L, Rh]) for (let n = 1; n <= 4; n++) assert.ok(Math.abs(tip(F, n)[1]) < 12, `${name}: finger ${n} past the end`);
    }
    // Tucked, the first two fingers cross over the tip.
    const T = fingers(h, P.TUCK.r, 1);
    closed(T, "tuck");
    for (const n of [1, 2]) {
      const top = Math.min(...T.J[n].map((p) => p[1]));
      assert.ok(top < -13 && tip(T, n)[1] > top + 1.5, `${h.kind}: finger ${n} not hooked over the tip`);
      assert.ok(Math.abs(wrap(roundOf(tip(T, n)) - roundOf(P.TUCK.r.seat))) > 100, `${h.kind}: finger ${n} stays on the palm's side`);
    }
  }
});

test("the stand-in hands under center hold it in the same grip", () => {
  const K = M.keys, u = M.under.fitOf(sk);
  for (const [name, k] of Object.entries({ meet: K.MEET, pull: K.PULL, gather: K.GATHER, belly: K.BELLY, right: K.OFFER[1], left: K.OFFER[-1] })) {
    const F = fingers(hands[0], k.grip.r, 1), L = fingers(hands[0], k.grip.l, 0);
    closed(F, name); throwing(F, 1, name); closed(L, name);
    assert.equal(k.r.fit, M.P.GRIP.fit);
    const hold = M.under.keyHold(u, k, [0, 0, 0], size, [0, 0, 0, 1]);
    for (const H of hold.hands) assert.ok(V.len(H.at) < size * 0.6, `${name}: a palm off the ball`);
    const open = M.under.keyHold(u, k, [0, 0, 0], size, [0, 0, 0, 1], 1);
    assert.ok(V.dist(open.hands[0].at, open.hands[1].at) > V.dist(hold.hands[0].at, hold.hands[1].at), `${name}: the hands part to take it`);
  }
  assert.ok(Math.abs(M.F.underDepth(size, f.L) * K.GATHER.at[2] - M.F.depthFor(size, f.L) * M.P.CARRY.at[2]) < 0.1, "handed over at the carry's depth");
});

// The smaller ball these holds were first laid out for, and how wide it
// showed in the same hold.
const WAS = 0.3606;
const wasAcross = (K, o) => {
  const k = (M.F.depthFor(WAS * f.L, f.L) / M.F.depthFor(size, f.L)) * (size / (WAS * f.L));
  return across(K, lay(o, K)) / k;
};

test("carried, the ball is held further off and looks little larger than the smaller one did", () => {
  const K = frame(), l = lay({}, K), o = outline(K, l), grew = across(K, l) / wasAcross(K, {});
  assert.ok(grew > 0.98 && grew < 1.08, `${(grew * 100 - 100).toFixed(1)}% larger`);
  assert.ok(o.shown > 0.62 && o.shown < 0.8, `${o.shown} shows`);
  assert.ok(Math.abs(M.P.CARRY.at[1] + 0.895) < 0.02, "no higher than it needs to be");
  assert.ok(l.body[2] > 0.1, "the shoulders come out with it");
  const zone = M.guide.heldZone(1280, 720), px = (x) => 640 + 360 * x, py = (y) => 360 - 360 * y;
  assert.ok(px(o.left) > zone.left && px(o.right) < zone.right && py(o.top) > zone.top - 10, "inside the room the guide leaves it");
});

test("tucked and at the mesh, most of the ball stays in view", () => {
  const K = frame(), o = outline(K, lay({ tuck: 1 }, K));
  assert.ok(o.shown > 0.62, `${o.shown} shows`);
  assert.ok(o.top < -0.55, "kept low, clear of the field");
  for (const side of [1, -1]) {
    const l = lay({ ride: 1, mesh: 2, side }, K);
    assert.ok(outline(K, l).shown > 0.9, `${outline(K, l).shown} shows`);
    assert.ok(see(K, l.c)[2] > see(K, lay({}, K).c)[2], "held out beyond the carry");
  }
});

test("at a mesh the ball gives way to a crowding back only as far as needed", () => {
  const K = frame(), o = { ride: 1, mesh: 2, side: 0, gives: true, drive: 1 }, a = lay(o, K), r0 = V.len(a.c), h = a.c[2];
  const X = { on: true, one: false, kind: "rpo", t: 0.9 }, V0 = { at: [0, 0, 1.8], face: Math.PI / 2 };
  const back = (x, y) => ({ x, y, p: { x, y, vx: 0, vy: 0 } });
  const fitted = (it, man = null, mesh = X) => {
    const room = M.N.readRoom(M.N.createRoom(), mesh, it, man, V0, {}, 0.8, 1, 1, 0.02, true);
    return { room, l: lay({ ...o, room }, K) };
  };
  const still = (q, what) => assert.ok(V.dist(q.l.c, a.c) < 1e-9, what);
  still(fitted(back(0, h + 0.8)), "clear ahead");
  still(fitted(back(1.2, h)), "off to the side");
  still(fitted(back(0, h + 0.1), null, { ...X, one: true }), "one hand under center");
  still(fitted(back(0, h + 0.1), null, { ...X, kind: "fake" }), "a fake");
  // Grazing him, it only moves aside and keeps its distance from the eye.
  const graze = fitted(back(0.22, h + 0.1));
  assert.ok(graze.room.aside !== 0 && graze.room.tight === 0 && Math.abs(V.len(graze.l.c) - r0) < 1e-6, "aside at the same distance");
  assert.ok(M.N.gapTo(graze.room, graze.l.c) > M.N.gapTo(graze.room, a.c));
  const close = fitted(back(0, h + 0.05));
  assert.ok(close.room.tight > 0 && r0 / V.len(close.l.c) < 1.25, "in no further than it must");
  solve(K, close.l).forEach((s) => assert.ok(s.bend < 85 && V.dot(s.s, K.floor) < 0));
  // Eased back once he is by.
  M.N.readRoom(close.room, X, back(0, h + 3), null, V0, {}, 1.1, 1, 1, 0.02, false);
  const was = close.room.tight; lay({ ...o, room: close.room }, K);
  assert.ok(close.room.tight > 0 && close.room.tight < was);
  // A back offering his hands from further off.
  const meet = (y) => ({ meet: { on: true, w: 1, fresh: true, at: [0.1, y, 1.2] } });
  const met = fitted(back(0.1, h + 0.9), meet(h + 0.3));
  assert.ok(met.room.tight === 0 && V.len(met.l.c) > r0 && V.len(met.l.c) < r0 * 1.3, "makes up for the shorter reach");
  const near = fitted(back(0, h + 0.05), meet(h));
  assert.ok(r0 / V.len(near.l.c) < 1.08, "hardly nearer where he has room");
  solve(K, met.l).forEach((s) => assert.ok(s.bend < 85 && V.dot(s.s, K.floor) < 0));
});

test("the takeback keeps its path on screen and only goes out", () => {
  const K = frame(), K0 = Object.assign(M.mo.createFrame(), { aspect: WIDE });
  const v = Object.assign(M.view.createView(), { fov: FOV, aspect: WIDE, pitch: PITCH, seen: true });
  M.view.followView(v, 0, true); M.mo.frameFor(K0, v, f, WAS * f.L);
  for (const lob of [0, 1]) for (let i = 1; i < 10; i++) {
    const o = { cock: i / 10, lob }, p = see(K, lay(o, K).c), q = see(K0, lay(o, K0).c);
    assert.ok(Math.hypot(p[0] - q[0], p[1] - q[1]) < 0.01, `lob ${lob}: off the path at ${i}`);
    const grew = (size / p[2]) / ((WAS * f.L) / q[2]);
    assert.ok(grew < (i < 4 ? 1.05 : 1.02), `lob ${lob}: ${grew.toFixed(3)} times as large at ${i}`);
  }
});

test("through the windup and release it looks no larger than the smaller ball did", () => {
  const K = frame();
  // The smaller ball's width at a framed place.
  const was = (at) => (M.C.GIRTH * WAS * f.L) / see(K, M.mo.spot({ ...K, size: WAS * f.L }, at))[2] / K.tv;
  for (const lob of [0, 0.5, 1]) for (const deep of [0, 0.5, 1]) for (const run of [0, 1]) {
    const what = `lob ${lob}, depth ${deep}, run ${run}`, T = M.st.strokeOf(lob, deep, run);
    const from = lay({ cock: 1, lob, deep, run }, K);
    solve(K, from);
    assert.ok(R.short < 0.03, `${what}: cock ${R.short} out of reach`);
    assert.ok(across(K, from) < was(T.cock.at) * 1.02, `${what}: cocked larger`);
    for (let i = 1; i < 10; i += 2) {
      const o = M.mo.throwing(K, T, from, 1, i * 0.01, 0.1, null, M.rig.newLayout());
      const h = solve(K, o)[1];
      assert.ok(R.short < 0.03, `${what}: ${R.short} out of reach at ${i}`);
      assert.ok(h.bend < 70, `${what}: wrist bent ${h.bend}`);
      assert.ok(V.dot(h.s, K.floor) < 0, `${what}: shoulder in view`);
    }
    // A high lob comes in a little to stay in reach with the shoulder hidden.
    const o = M.mo.throwing(K, T, from, 1, 0.1, 0.1, null, M.rig.newLayout());
    assert.ok(across(K, o) < was(T.let.at) * (lob ? 1.15 : 1.01), `${what}: released ${(across(K, o) / was(T.let.at)).toFixed(3)} times as large`);
  }
});

test("after the release the hand turns over smoothly", () => {
  const K = frame();
  for (const lob of [0, 0.5, 1]) for (const deep of [0, 0.5, 1]) {
    const T = M.st.strokeOf(lob, deep), from = lay({ cock: 1, lob, deep }, K);
    let was = null;
    for (let i = 10; i <= 20; i++) {
      const palm = solve(K, M.mo.throwing(K, T, from, 1, i * 0.01, 0.1, null, M.rig.newLayout()))[1].palm;
      if (was) assert.ok(angle(was, palm) < 45, `lob ${lob}, depth ${deep}: the hand flips ${angle(was, palm)} at ${i}`);
      was = palm;
    }
  }
});

test("every hold stays in view and in reach, on a wide screen and an upright phone", () => {
  for (const aspect of [WIDE, TALL]) {
    const K = frame(aspect), w = Math.min(1, aspect / WIDE);
    const holds = { carry: {}, catch: { t: 0.36 }, gather: { t: 0.5 }, under: { under: true, snap: 0.1, t: 0.3 }, tuck: { tuck: 1 }, shovel: { gather: 1 }, push: { gather: 1, push: 1, aim: 1 },
      cancel: { cock: 0.5, down: 1, lob: 1 }, cock: { cock: 1 }, lob: { cock: 1, lob: 1, deep: 1 } };
    for (const s of [1, -1]) Object.assign(holds, {
      [`roam ${s}`]: { roam: 1, guard: 0.7, drift: s },
      [`mesh ${s}`]: { ride: 1, mesh: 2, side: s, feed: 1, gives: true, drive: 1, to: 1, toX: 0.9 * s * w, toY: -0.7 },
      [`one hand ${s}`]: { ride: 1, mesh: 1, side: s, one: s > 0 ? 1 : 0, feed: 1, gives: true, drive: 1, to: 1, toX: 1.05 * s * w, toY: -0.7 },
      [`fake ${s}`]: { offer: 1, offerAim: s, offerFeed: 1 },
    });
    for (const [name, o] of Object.entries(holds)) {
      const what = `${name} at ${aspect.toFixed(2)}`, l = lay(o, K), seen = outline(K, l);
      assert.ok(seen.shown > 0.5, `${what}: ${seen.shown} shows`);
      if (aspect === TALL) assert.ok(seen.right - seen.left < aspect, `${what}: half the width`);
      solve(K, l).forEach((h, i) => {
        assert.ok(V.dot(h.s, K.floor) < 0, `${what}: shoulder in view`);
        if (l.hands[i].on === 1) assert.ok(h.bend < 80, `${what}: wrist ${i} bent ${h.bend}`);
      });
      assert.ok(R.short < 0.03, `${what}: ${R.short} out of reach`);
    }
    // Let down from a hold, nothing jumps.
    let was = null;
    for (let i = 0; i <= 27; i++) {
      const l = lay({ cock: 1 - i / 27, down: 1, lob: 1 }, K), now = [l.c.slice(), ...[0, 1].map((j) => M.rig.handOf(f, l, j, size, {}).wrist)];
      if (was) now.forEach((p, j) => assert.ok(V.dist(p, was[j]) < 0.1, `cancel jumps at ${i}`));
      was = now;
    }
  }
});
