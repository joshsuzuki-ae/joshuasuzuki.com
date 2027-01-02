"use strict";

// How the quarterback holds the ball seen from his own eyes
// (qb/gfx/anim/layers/eyes/clutch.js, poses.js, motion.js and steps.js).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const qb = path.join(__dirname, "..", "qb");
const load = (file) => import(pathToFileURL(path.join(qb, file)).href);
const bytes = (file) => { const b = fs.readFileSync(path.join(qb, file)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };

const DT = 1 / 60, DEG = 180 / Math.PI, WIDE = 16 / 9, PITCH = -0.07, FOV = 66;
let ASKED; // the length the game asks for the ball in his hands, in rig units
const S0 = { t: 2, snap: 0.3, under: false, set: 1.3, seed: 0, stride: 0, gait: 0, sway: [0, 0, 0], tuck: 0, guard: 0, cock: 0, lob: 0, rise: 1, ride: 0, side: 1, lean: 0, feed: 0, gather: 0, push: 0, aim: 0, broke: -1, bob: 0, rock: 0, roam: 0, drift: 0 };
let M, V, head, sk, f, size, R, src, srcFk;

test.before(async () => {
  const dir = "gfx/anim/layers/eyes/";
  const files = { pack: "gfx/players/pack.js", H: "gfx/players/hands.js", G: "gfx/players/grip.js", sk: "gfx/anim/skeleton.js", vec: "gfx/anim/vec.js", shake: "fp/js/camera/shake-model.js",
    rig: dir + "rig.js", mo: dir + "motion.js", view: dir + "view.js", C: dir + "clutch.js", P: dir + "poses.js", steps: dir + "steps.js", size: "gfx/football/ball-size.js" };
  M = Object.fromEntries(await Promise.all(Object.entries(files).map(async ([k, file]) => [k, await load(file)])));
  V = M.vec;
  head = (await M.pack.readPack(bytes("gfx/players/assets/players.bin"))).head;
  sk = M.sk.createSkeleton(M.sk.restFrom(head.bones));
  f = M.rig.fitOf(sk); ASKED = M.size.eyesLength() / (M.size.EYES_BODY * 1.01); size = ASKED * M.P.GROW;
  R = M.rig.createRig(sk); src = M.sk.newPose(sk); srcFk = M.sk.makeFK(); M.sk.fkOf(sk, src, srcFk);
});

function frame(aspect = WIDE, pitch = PITCH, fov = FOV) {
  const v = Object.assign(M.view.createView(), { fov, aspect, pitch, seen: true });
  M.view.followView(v, 0, true);
  return Object.assign(M.mo.frameFor(M.mo.createFrame(), v, f, size), { aspect, pitch });
}
const lay = (o = {}, K = frame()) => M.mo.carry(K, { ...S0, ...o }, M.rig.newLayout());
const angle = (a, b) => Math.acos(Math.max(-1, Math.min(1, V.dot(V.norm(a), V.norm(b))))) * DEG;
const toEye = (l) => V.norm(V.mul(l.c, -1));
// A direction in the ball's own frame.
const inBall = (l, v) => V.qv(V.qi(M.C.ballFrame(l.nose, l.lace)), v);
const thumbOf = (i, g) => V.norm(i ? V.cross(g.fwd, g.palm) : V.cross(g.palm, g.fwd));
const hand = (l, i) => M.rig.handOf(f, l, i, size, {});
// Where a point lands in the picture, -1..1 each way.
function see(K, p) {
  const c = Math.cos(K.pitch), s = Math.sin(K.pitch), z = p[2] * c + p[1] * s, u = p[1] * c - p[2] * s;
  return [-p[0] / z / K.tv / K.aspect, u / z / K.tv];
}
// The share of the ball's surface that falls inside the picture.
function shown(K, l) {
  const q = M.C.ballFrame(l.nose, l.lace);
  let n = 0, all = 0;
  for (let i = 0; i < 20; i++) for (let j = 0; j < 16; j++) {
    const x = (i + 0.5) / 20 - 0.5, r = M.C.girthAt(x), d = M.C.round(j * 22.5);
    const p = see(K, V.mad(l.c, V.qv(q, [d[0] * r, x, d[2] * r]), size));
    all++; if (Math.abs(p[0]) < 1 && Math.abs(p[1]) < 1) n++;
  }
  return n / all;
}
function solve(K, l) {
  l.floor = K.floor;
  M.rig.solve(R, l, size, [0, 0, 0], 0, 0, src, srcFk, true);
  return sk.sides.map((S, i) => {
    const w = M.sk.P(R.fk, S.hand), e = M.sk.P(R.fk, S.arm.b), s = M.sk.P(R.fk, S.arm.a);
    return { w, e, s, bend: angle(V.sub(w, e), R.h[i].fwd), ...R.h[i] };
  });
}

// The fingers of hand `i` closed on grip `g`, each joint in the ball's
// frame in ball lengths, and how deep the deepest lies in the ball (cm).
function fingers(rig, kind, g, i) {
  const { H } = M, o = M.C.placeOn(f.knuckle, g, i, [0, 0, 0], [0, 1, 0], size, 0, {});
  const q = M.sk.handQ(sk.sides[i], o.fwd, o.palm), inv = V.qi(q), h = H.createHand(rig, i, kind);
  const b = { c: H.toHand(rig, i, V.qv(inv, V.mul(o.wrist, -1))), n: H.toHand(rig, i, V.qv(inv, [0, 1, 0]), 1), L: size * 91.44, hold: 1, eyes: true, fit: g.fit };
  H.stepHand(h, [0.5, 0], b, 0.1, true);
  H.writeHand(h, new Float32Array(H.FINGER_TEXELS * 4), 0);
  H.placeBall(b.c.map((v, k) => v + h.off[k]), b.n, b.L);
  const seat = H.seatOf(h);
  let deep = 0;
  const J = [0, 1, 2, 3, 4].map((fi) => [0, 1, 2, 3].map((k) => {
    const p = V.get3(h.J, fi * 12 + k * 3);
    if (k) deep = Math.max(deep, h.S.rad[fi * 3 + k - 1] - H.ballGap(...p));
    return V.mul(V.add(o.wrist, V.qv(q, H.fromHand(rig, i, V.add(p, seat)))), 1 / size);
  }));
  return { on: h.on, J, deep };
}
const roundOf = (p) => Math.atan2(-p[2], p[0]) * DEG;
const eachRig = (fn) => { for (const [name, G] of Object.entries(head.grips)) { const rig = M.H.handRig(G); for (const kind of Object.keys(rig.surf)) fn(rig, kind, `${name} ${kind}`); } };

test("the throwing fingers wrap across the tail half with the laces under them", () => eachRig((rig, kind, what) => {
  const { on, J, deep } = fingers(rig, kind, M.P.GRIP, 1);
  assert.ok(on > 0.99, what);
  assert.ok(deep < 0.8 * rig.size, `${what}: a finger lies ${deep.toFixed(2)} cm in the ball`);
  assert.ok(J[1][3][1] < -0.25, `${what}: forefinger at ${J[1][3][1]}`);
  for (let i = 2; i <= 4; i++) assert.ok(J[i][3][1] > J[i - 1][3][1] + 0.08, `${what}: finger ${i} out of order`);
  for (const i of [2, 3]) assert.ok(Math.abs(J[i][3][1] - J[i][0][1]) < 0.15, `${what}: finger ${i} runs along the ball`);
  for (const i of [3, 4]) assert.ok(roundOf(J[i][0]) > 20 && roundOf(J[i][3]) < 25, `${what}: finger ${i} stops short of the laces`);
  assert.ok(Math.abs(roundOf(J[0][3])) > 140, `${what}: thumb at ${roundOf(J[0][3])}`);
}));

test("no authored grip sinks its fingers in the ball", () => eachRig((rig, kind, what) => {
  const P = M.P;
  for (const [name, k] of Object.entries({ carry: P.CARRY, catch: P.CATCH, tuck: P.TUCK, shovel: P.SHOVEL, release: P.THROWS.bullet.let })) for (const i of [0, 1]) {
    if (i === 0 && (!k.l || k.free)) continue;
    const { on, deep } = fingers(rig, kind, i ? k.r : k.l, i);
    assert.ok(on > 0.99, `${what} ${name} ${i}`);
    assert.ok(deep < 1 * rig.size, `${what} ${name} ${i}: ${deep.toFixed(2)} cm in the ball`);
  }
  const tuck = fingers(rig, kind, P.TUCK.r, 1);
  // The first two fingers hook over the tip and come down its far side.
  for (const i of [1, 2]) {
    const top = Math.min(...tuck.J[i].map((p) => p[1]));
    assert.ok(top < -0.44 && tuck.J[i][3][1] > top + 0.03, `${what}: the tuck's finger ${i} is not hooked over the tip`);
  }
}));

test("carried upright right of centre, tail up, laces away, the off hand lower", () => {
  const K = frame(), l = lay({}, K), [x, y] = see(K, l.c);
  assert.ok(l.nose[1] < -0.9, `nose ${l.nose}`);
  assert.ok(x > 0.1 && x < 0.3 && y < -0.8, `carried at ${x}, ${y}`);
  assert.ok(Math.abs(V.dot(l.nose, toEye(l))) < 0.75, "seen side-on enough to read as a football");
  assert.ok(V.dot(l.lace, toEye(l)) < -0.3, "laces turned away");
  const [L, Rh] = l.hands;
  assert.ok(L.slide - Rh.slide > 0.2, "the off hand sits lower");
  assert.ok(L.slide < 0.15 && Rh.slide < -0.15, "neither hand cups the lower tip");
  assert.ok(V.dot(L.seat, Rh.seat) < -0.7, "from the other side");
  const q = M.C.ballFrame(l.nose, l.lace);
  assert.ok(V.dot(V.qv(q, M.C.round(165)), toEye(l)) > 0.3, "thumbs on the near side");
  const s = shown(K, l);
  assert.ok(s > 0.6 && s < 0.85, `${s} of the ball shows`);
  for (const h of solve(K, l)) assert.ok(h.e[1] < h.w[1] && h.e[2] < h.w[2], "forearms come from below");
});

test("one grip from the drop through the windup and into the swing", () => {
  const K = frame(), same = (l, what) => {
    const H = l.hands[1], g = M.P.GRIP;
    assert.ok(angle(inBall(l, H.seat), g.seat) < 0.5 && angle(inBall(l, H.along), g.along) < 0.5 && Math.abs(H.slide - g.slide) < 1e-6, what);
  };
  for (let t = 0.8; t < 2; t += 0.05) same(lay({ t, bob: Math.sin(t * 20), rock: Math.cos(t * 10), sway: [0.05, -0.02, 0.03] }, K), `drop ${t}`);
  for (const drift of [-1, 0, 1]) same(lay({ roam: 1, guard: 0.7, drift }, K), `roam ${drift}`);
  same(lay({ under: true, snap: 0.1, t: 0.9 }, K), "under center");
  same(lay({ ride: 0.5 }, K), "mesh");
  for (const lob of [0, 0.5, 1]) {
    for (let c = 0; c <= 1; c += 0.1) same(lay({ cock: c, lob }, K), `cock ${c}`);
    const T = M.mo.throwOf(lob), from = lay({ cock: 1, lob }, K), o = M.rig.newLayout();
    for (let s = 0; s <= 0.03; s += 0.01) same(M.mo.throwing(K, T, from, 1, s, 0.1, null, o), `swing ${s}`);
  }
});

test("both hands load the throw, the off hand waits in front, and the release is natural", () => {
  const K = frame(), rest = lay({}, K);
  for (const lob of [0, 1]) {
    const half = lay({ cock: 0.45, lob }, K), full = lay({ cock: 1, lob }, K);
    assert.equal(half.hands[0].on, 1);
    assert.ok(half.c[0] < rest.c[0] - 0.05, "taken back in both hands");
    assert.equal(full.hands[0].on, 0);
    assert.ok(full.hands[0].at[0] > 0 && full.hands[0].at[2] > 0.4, "the off hand waits in front");
    // Let down, it comes straight back to the ball.
    const home = hand(rest, 0).wrist, back = hand(lay({ cock: 0.5, down: 1, lob }, K), 0).wrist;
    assert.ok(V.dist(back, V.mix(full.hands[0].at, home, 0.5)) < 0.03, "straight back");
    const T = M.mo.throwOf(lob), o = M.rig.newLayout();
    let was = null;
    for (let i = 0; i <= 24; i++) {
      o.low = o.out = 0;
      M.mo.throwing(K, T, full, 1, i * 0.01, 0.1, null, o);
      const h = solve(K, o)[1];
      if (i < 10) assert.ok(h.bend < 65, `lob ${lob}: wrist bent ${h.bend} at ${i}`);
      if (was && i > 10) assert.ok(angle(was, h.palm) < 45, `lob ${lob}: the hand flips over at ${i}`);
      was = h.palm;
      if (i === 10) {
        assert.ok(o.hands[1].seat[0] < -0.7 && o.hands[1].seat[1] < 0, "outside and under the ball");
        const [x, y] = see(K, o.c);
        assert.ok(x > 0.3 && x < 0.7 && y > 0 && y < 0.7, `released at ${x}, ${y}`);
      }
      if (i === 24) assert.ok(thumbOf(1, h)[1] < -0.3, "thumb down after");
    }
  }
});

test("a shotgun snap is met with fingers up and thumbs together; under center it comes up already held", () => {
  const K = frame(), wait = lay({ t: 0.2 }, K), met = lay({ t: 0.36 }, K);
  for (const i of [0, 1]) {
    const g = hand(wait, i), inward = i ? 1 : -1;
    assert.ok(g.fwd[1] > 0.5 && g.palm[2] > 0.5, "fingers up, palms out");
    assert.ok(thumbOf(i, g)[0] * inward > 0.3, "thumbs toward each other");
    const c = hand(met, i);
    assert.ok(c.fwd[1] > 0.6 && V.dot(thumbOf(i, c), toEye(met)) > 0.6, "thumbs behind the ball");
  }
  assert.ok(wait.wait === 1 && lay({}, K).wait === 0, "the fingers wait softly curled");
  assert.ok(V.dot(met.nose, toEye(met)) < -0.95, "caught end-on");
  const under = lay({ under: true, snap: 0.1, t: 0.12 }, K);
  assert.ok(under.hands.every((H) => H.on === 1 && H.gap === 0));
  assert.ok(under.hands[1].seat[0] < -0.7 && under.hands[0].seat[0] > 0.7, "a hand either side");
  assert.ok(angle(under.nose, met.nose) > 45);
  // By the time his body is back in view it is in the carry.
  assert.ok(lay({ under: true, snap: 0.1, t: 0.55 }, K).nose[1] < -0.9);
});

// How far apart the two thumbs lie in the picture, in hundredths of half
// its height.
function thumbGap(rig, kind, K, l) {
  const q = M.C.ballFrame(l.nose, l.lace);
  const [A, B] = [0, 1].map((i) => {
    const H = l.hands[i], g = { ...H, out: inBall(l, H.out), along: inBall(l, H.along), seat: inBall(l, H.seat) };
    return fingers(rig, kind, g, i).J[0].slice(1).map((p) => { const s = see(K, V.mad(l.c, V.qv(q, p), size)); return [s[0] * K.aspect * 100, s[1] * 100]; });
  });
  const off = (p, a, b) => {
    const dx = b[0] - a[0], dy = b[1] - a[1], t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
  };
  let gap = Infinity;
  for (const [X, Y] of [[A, B], [B, A]]) for (let i = 0; i < 2; i++) for (let u = 0; u <= 1; u += 0.1) {
    const p = [X[i][0] + (X[i + 1][0] - X[i][0]) * u, X[i][1] + (X[i + 1][1] - X[i][1]) * u];
    for (let j = 0; j < 2; j++) gap = Math.min(gap, off(p, Y[j], Y[j + 1]));
  }
  return gap;
}

test("the thumbs stay clear of each other through the gather and in the carry", () => {
  const rig = M.H.handRig(Object.values(head.grips)[0]);
  // Gaps in the picture shrink as far as the hold is carried further off.
  const shrunk = Math.min(1, 1.09 / frame().far);
  for (const [K, least] of [[frame(), 5 * shrunk], [frame(390 / 844, PITCH, 96), 3 * shrunk]]) {
    for (let since = 0.04; since < 0.5; since += 0.03) {
      const gap = thumbGap(rig, "hand", K, lay({ t: S0.snap + since }, K));
      assert.ok(gap > least, `thumbs ${gap.toFixed(1)} apart ${since.toFixed(2)} s after the catch at ${K.aspect.toFixed(2)}`);
    }
    assert.ok(thumbGap(rig, "hand", K, lay({}, K)) > least * 1.6, "a gap between the thumbs in the carry");
  }
});

test("scrambling carries the ball the way he runs, upright in both hands; tucked, in one", () => {
  const K = frame(), at = (o) => see(K, lay(o, K).c);
  const mid = at({ roam: 1, guard: 0.7 }), right = at({ roam: 1, guard: 0.7, drift: 1 }), left = at({ roam: 1, guard: 0.7, drift: -1 });
  assert.ok(right[0] > mid[0] + 0.05 && left[0] < mid[0] - 0.05 && left[0] > 0, `${left[0]} ${mid[0]} ${right[0]}`);
  for (const drift of [-1, 1]) {
    const l = lay({ roam: 1, guard: 0.7, drift }, K);
    assert.ok(l.nose[1] < -0.9 && l.hands.every((H) => H.on === 1));
  }
  const tuck = lay({ tuck: 1, bob: -1 }, K);
  assert.ok(tuck.hands[0].on === 0 && tuck.hands[1].on === 1);
  assert.ok(tuck.hands[1].along[1] > 0.4 && tuck.hands[1].along[0] > 0.5, "fingers up and in over the tip");
  assert.ok(shown(K, tuck) > 0.45, `${shown(K, tuck)} of the tucked ball shows`);
  assert.ok(see(K, tuck.c)[0] > see(K, lay({}, K).c)[0] + 0.15, "tucked toward the right ribs");
  const bent = solve(K, lay({ tuck: 1 }, K))[1].bend;
  assert.ok(bent < 28, `the tucked wrist bends ${bent}°`);
  const sway = see(K, lay({ tuck: 1, rock: 1 }, K).c)[0] - see(K, lay({ tuck: 1, rock: -1 }, K).c)[0];
  assert.ok(Math.abs(sway) < 0.01, `the tuck sways ${sway}`);
  // The hand is up on the tip before the ball has got there.
  const [a, b] = [M.P.GRIP.slide, M.P.TUCK.r.slide];
  assert.ok((lay({ tuck: 0.4 }, K).hands[1].slide - a) / (b - a) > 0.8);
});

test("transitions run smoothly and every hold is in reach, clear of the eye and the shoulders", () => {
  const K = frame();
  const runs = {
    snap: (u) => ({ t: 0.1 + u * 0.8 }),
    under: (u) => ({ under: true, snap: 0.1, t: 0.1 + u }),
    cancel: (u) => ({ cock: 1 - u, down: 1, lob: 1 }),
    tuck: (u) => ({ tuck: u }),
    mesh: (u) => ({ ride: u }),
    meshLeft: (u) => ({ ride: u, side: -1 }),
    shovel: (u) => ({ gather: u }),
    windup: (u) => ({ cock: u }),
    lob: (u) => ({ cock: u, lob: 1 }),
  };
  for (const [name, at] of Object.entries(runs)) {
    let was = null;
    for (let i = 0; i <= 40; i++) {
      const l = lay(at(i / 40), K), now = { nose: l.nose.slice(), lace: l.lace.slice(), c: l.c.slice(), w: [0, 1].map((j) => hand(l, j).wrist) };
      if (was) {
        assert.ok(angle(was.nose, now.nose) < 15 && angle(was.lace, now.lace) < 15, `${name}: the ball spins at ${i}`);
        // Steps in rig units grow with the distance the hold is carried off.
        assert.ok(V.dist(was.c, now.c) < 0.05 * Math.max(1, K.far / 1.09), `${name}: the ball jumps at ${i}`);
        for (const j of [0, 1]) assert.ok(V.dist(was.w[j], now.w[j]) < 0.1, `${name}: hand ${j} jumps at ${i}`);
      }
      was = now;
    }
  }
  const holds = [{}, { t: 0.36 }, { t: 0.5 }, { tuck: 1 }, { ride: 1, feed: 1 }, { ride: 1, feed: 1, side: -1 }, { gather: 1, push: 1 }, { cock: 1 }, { cock: 1, lob: 1 }, { roam: 1, drift: 1 }, { roam: 1, drift: -1 }, { under: true, snap: 0.1, t: 0.8 }];
  for (const [aspect, fov] of [[WIDE, 66], [1.6, 66], [4 / 3, 66], [844 / 390, 60], [390 / 844, 96]]) for (const pitch of [PITCH, -0.35]) {
    const F = frame(aspect, pitch, fov);
    for (const o of holds) {
      const l = lay(o, F), what = `${JSON.stringify(o)} at ${aspect.toFixed(2)}, pitch ${pitch}`;
      const hs = solve(F, l);
      assert.ok(R.short < 0.03, `${what}: ${R.short} out of reach`);
      assert.ok(V.len(l.c) - size / 2 > 0.16, `${what}: ball near the eye`);
      hs.forEach((h, i) => {
        assert.ok(V.len(h.w) > 0.16, `${what}: wrist near the eye`);
        assert.ok(V.dot(h.s, F.floor) < 0, `${what}: shoulder in view`);
        if (l.hands[i].on === 1 && pitch === PITCH && aspect === WIDE) assert.ok(h.bend < 80, `${what}: wrist ${i} bent ${h.bend}`);
      });
    }
  }
});

test("the fingers follow each hand's own hold only from his own eyes", () => {
  const K = frame(), name = Object.keys(head.grips)[0], l = lay({ tuck: 1 }, K);
  solve(K, l);
  const own = { on: [0, 1], fit: [M.P.CARRY.l.fit, M.P.TUCK.r.fit], grow: M.P.GROW, show: 0, locked: true };
  const close = (layer) => {
    const g = M.G.gripsOf(head, [`${name}/hand_l`, `${name}/hand_r`]);
    const man = { id: "o_QB", sk, pose: R.pose, frame: { x: 0, y: 0, face: 0, k: 1 }, layer, size: ASKED, grip: { on: 1, eyes: own }, intent: { hands: {}, eyes: true, kind: "carry" } };
    M.G.noteGrip(g, man, DT, true, true);
    M.G.stepGrip(g, null, new Float32Array(M.H.FINGER_TEXELS * 4), 0, new Float32Array(6));
    return g.pair.hands;
  };
  const mine = close("eyes");
  assert.ok(mine[1].on > 0.99 && mine[1].own === own.fit[1]);
  assert.ok(Math.abs(mine[1].seen[6] - size * 91.44) < 0.01, "on the ball as large as it is drawn");
  assert.ok(!close("")[1].own);
});

test("the hands keep time with the head and rest when he stands", () => {
  const { steps } = M, model = M.shake.createModel(), G = steps.createSteps(), out = {};
  const seed = steps.seedOf({ formation: "gunDoubles", concept: "drive", los: 6, ballX: 26, down: 1, togo: 10 });
  model.reset(seed); steps.resetSteps(G, seed);
  const a = [], b = [], c = [], d = [];
  for (let i = 0; i < 300; i++) {
    const sp = Math.min(6.5, i * 0.15);
    model.step({ dt: DT, phase: "scramble", canThrow: true, speed: sp, ahead: sp * 0.6, right: sp * 0.8, effort: sp / 8, fov: 66, aspect: 1.7, events: [] }, out);
    steps.stepSteps(G, sp, sp * 0.6, sp * 0.8, false, DT);
    if (i > 90) { a.push(G.bob); b.push(-out.pitch); c.push(G.side); d.push(out.yaw); }
  }
  const corr = (x, y) => {
    const mean = (v) => v.reduce((p, q) => p + q, 0) / v.length, mx = mean(x), my = mean(y);
    let xy = 0, xx = 0, yy = 0;
    x.forEach((v, i) => { xy += (v - mx) * (y[i] - my); xx += (v - mx) ** 2; yy += (y[i] - my) ** 2; });
    return xy / Math.sqrt(xx * yy);
  };
  assert.ok(corr(a, b) > 0.6, `bob ${corr(a, b)}`);
  assert.ok(corr(c, d) > 0.6, `sway ${corr(c, d)}`);
  assert.ok(Math.abs(steps.cadence(5) - 3.7) < 1e-9);
  for (let i = 0; i < 90; i++) steps.stepSteps(G, 0, 0, 0, false, DT);
  assert.equal(G.bob, 0); assert.equal(G.side, 0);
  const T = steps.createSteps(), one = { ...steps.stepsAt(T, 1.3, 5, 5) };
  steps.stepsAt(T, 0.4, 2, 2);
  assert.deepEqual({ ...steps.stepsAt(T, 1.3, 5, 5) }, one);
});
