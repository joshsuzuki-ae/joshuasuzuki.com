"use strict";

// How the quarterback holds the football seen from his own eyes
// (qb/gfx/anim/layers/eyes/hold.js, body.js, gait.js, motion.js).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const qb = path.join(__dirname, "..", "qb");
const load = (file) => import(pathToFileURL(path.join(qb, file)).href);
const bytes = (file) => { const b = fs.readFileSync(path.join(qb, file)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };

const DT = 1 / 60, PITCH = -0.07, FOV = 66, DEG = 180 / Math.PI;
const S0 = { t: 2, snap: 0.3, under: false, set: 0, seed: 0, stride: 0, gait: 0, sway: [0, 0, 0], tuck: 0, guard: 0, cock: 0, lob: 0, rise: 1, back: 0, ride: 0, side: 1, lean: 0, feed: 0, gather: 0, push: 0, aim: 0, broke: -1 };
let M, sk, f, size, R, src, srcFk;

test.before(async () => {
  const eyes = "gfx/anim/layers/eyes/";
  const files = { gltf: "gfx/anim/gltf.js", sk: "gfx/anim/skeleton.js", vec: "gfx/anim/vec.js", handling: "gfx/football/handling.js",
    rig: eyes + "rig.js", mo: eyes + "motion.js", view: eyes + "view.js", body: eyes + "body.js", hold: eyes + "hold.js", gait: eyes + "gait.js" };
  M = Object.fromEntries(await Promise.all(Object.entries(files).map(async ([k, file]) => [k, await load(file)])));
  const model = await M.gltf.parseGlb(bytes("gfx/anim/assets/receiver_lod1.glb"), false);
  sk = M.sk.createSkeleton(M.sk.restFrom(model.bones), M.sk.measure(model));
  f = M.rig.fitOf(sk); size = 0.29 * f.L;
  R = M.rig.createRig(sk); src = M.sk.newPose(sk); srcFk = M.sk.fkOf(sk, src, M.sk.makeFK());
});

function frame(aspect = 16 / 9, pitch = PITCH) {
  const V = Object.assign(M.view.createView(), { fov: FOV, aspect, pitch, seen: true });
  M.view.followView(V, 0, true, 0);
  return M.mo.frameFor(M.mo.createFrame(), V, f, size);
}
const carry = (K, o = {}) => M.mo.carry(K, { ...S0, ...o }, M.rig.newLayout());
const hand = (lay, i) => M.rig.handOf(lay, i, {});
const angle = (a, b) => Math.acos(Math.max(-1, Math.min(1, M.vec.dot(M.vec.norm(a), M.vec.norm(b))))) * DEG;

// Where a point lands in the picture, in half picture heights.
function see(p, pitch = PITCH) {
  const t = Math.tan(FOV / 2 / DEG), c = Math.cos(pitch), s = Math.sin(pitch);
  const z = p[2] * c + p[1] * s, u = -p[2] * s + p[1] * c;
  return [-p[0] / z / t, u / z / t];
}
// Share of the ball's outline inside the picture.
function shown(lay, aspect = 16 / 9) {
  const { mad, perp, norm, cross } = M.vec, n = norm(lay.nose), a = norm(perp(lay.lace, n)), b = cross(n, a), pts = [];
  for (let i = 0; i < 15; i++) {
    const x = -0.49 + (0.98 * i) / 14, r = M.rig.girthAt(x) * size;
    for (let j = 0; j < 12; j++) { const w = (j / 6) * Math.PI; pts.push(see(mad(mad(mad(lay.c, n, x * size), a, r * Math.cos(w)), b, r * Math.sin(w)))); }
  }
  pts.sort((p, q) => p[0] - q[0] || p[1] - q[1]);
  const cr = (o, p, q) => (p[0] - o[0]) * (q[1] - o[1]) - (p[1] - o[1]) * (q[0] - o[0]);
  const half = (L) => { const h = []; for (const p of L) { while (h.length > 1 && cr(h[h.length - 2], h[h.length - 1], p) <= 0) h.pop(); h.push(p); } h.pop(); return h; };
  const area = (P) => Math.abs(P.reduce((s, p, i) => { const q = P[(i + 1) % P.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0)) / 2;
  let P = half(pts).concat(half(pts.reverse()));
  const full = area(P);
  for (const [k, v, sg] of [[0, -aspect, 1], [0, aspect, -1], [1, -1, 1], [1, 1, -1]]) {
    const out = [];
    P.forEach((p, i) => {
      const q = P[(i + 1) % P.length], ip = (p[k] - v) * sg >= 0, iq = (q[k] - v) * sg >= 0;
      if (ip) out.push(p);
      if (ip !== iq) { const u = (v - p[k]) / (q[k] - p[k]); out.push([p[0] + (q[0] - p[0]) * u, p[1] + (q[1] - p[1]) * u]); }
    });
    P = out;
  }
  return area(P) / full;
}
// The throwing hand in the ball's own frame.
function onBall(lay) {
  const { qi, frame: fr, norm, qv, sub } = M.vec, q = qi(fr(norm(lay.nose), lay.lace)), h = hand(lay, 1);
  return { at: qv(q, sub(h.wrist, lay.c)), fwd: qv(q, h.fwd), palm: qv(q, h.palm) };
}
function sameGrip(a, b, what) {
  const x = onBall(a), y = onBall(b);
  assert.ok(M.vec.dist(x.at, y.at) < 1e-4 && angle(x.fwd, y.fwd) < 0.5 && angle(x.palm, y.palm) < 0.5, `${what}: the grip moved on the ball`);
}
// Each arm as solved: how far the wrist bends off the forearm.
function solved(K, lay, pad = 0.2) {
  lay.floor = K.floor; lay.pad = pad;
  M.rig.solve(R, lay, size, [0, 0, 0], 0, 0, src, srcFk, true);
  return sk.sides.map((s, i) => {
    const sh = M.sk.P(R.fk, s.arm.a), el = M.sk.P(R.fk, s.arm.b), wr = M.sk.P(R.fk, s.hand);
    return { sh, el, wr, bend: angle(M.vec.sub(wr, el), R.h[i].fwd) };
  });
}
const weight = (o = {}) => Object.assign(M.gait.createWeight(), o);

test("the carry holds the ball upright, tail up, laces away, right of the middle", () => {
  const K = frame(), lay = carry(K), { norm, mul, dot, cross } = M.vec;
  assert.ok(lay.nose[1] < -0.8, `nose ${lay.nose}`);
  assert.ok(dot(norm(lay.lace), norm(mul(lay.c, -1))) < -0.4, "laces face away from the eyes");
  const p = see(lay.c);
  assert.ok(p[0] > 0.2 && p[0] < 0.6 && p[1] < -0.8, `carried at ${p}`);
  // Both thumbs point up the near side of the ball.
  const h = hand(lay, 1), o = hand(lay, 0);
  for (const thumb of [cross(h.fwd, h.palm), cross(o.palm, o.fwd)]) assert.ok(thumb[1] > 0.6 && thumb[2] < -0.15, `thumb ${thumb}`);
  // Right hand higher on the ball than the left.
  assert.ok(M.hold.GRIPS.pass.at < 0 && M.hold.GRIPS.off.at > M.hold.GRIPS.pass.at + 0.15);
  assert.notDeepEqual(M.hold.FINGERS.pass, M.hold.FINGERS.light);
});

test("enough of the ball shows in every steady hold and framing", () => {
  const K = frame();
  const set = shown(carry(K));
  assert.ok(set > 0.62 && set < 0.9, `set shows ${set}`);
  assert.ok(shown(carry(K, { t: 1, set: 1.3 })) > 0.55, "on the drop");
  assert.ok(shown(carry(K, { tuck: 1 })) > 0.5, "tucked");
  // The deepest dip a step or a knock can give.
  const low = weight({ bob: -1.5, lag: [0, -1.3, 0], load: 1 });
  assert.ok(shown(carry(K, { weight: low })) > 0.4, "on a dip");
  assert.ok(shown(carry(K, { weight: low, tuck: 1 })) > 0.35, "on a dip when tucked");
  for (const aspect of [1.6, 4 / 3, 844 / 390, 390 / 844]) assert.ok(shown(carry(frame(aspect)), aspect) > 0.55, `aspect ${aspect}`);
});

test("the throwing grip stays put through carry, windup and release", () => {
  const K = frame(), held = carry(K);
  sameGrip(held, carry(K, { guard: 1, weight: weight({ bob: 0.8, sway: 0.5, way: [1, 0], load: 1 }) }), "scramble");
  sameGrip(held, carry(K, { ride: 0.5 }), "mesh");
  sameGrip(held, carry(K, { gather: 0.5 }), "shovel");
  sameGrip(held, carry(K, { t: 0.8, snap: 0.14, under: true }), "under center");
  for (const lob of [0, 0.5, 1]) {
    for (let c = 0.1; c <= 1; c += 0.1) sameGrip(held, carry(K, { cock: c, lob }), `windup ${c}`);
    for (const cock of [0, 0.5, 1]) {
      const from = carry(K, { cock, lob });
      for (let s = 0; s < 0.1; s += 0.01) sameGrip(held, M.mo.throwing(K, M.mo.throwOf(lob), from, cock, s, 0.1, null, M.rig.newLayout()), `swing ${s}`);
    }
  }
});

test("both hands load the ball before the off hand lets go, and the nose leads out", () => {
  const K = frame(), held = carry(K), load = carry(K, { cock: 0.35 }), full = carry(K, { cock: 1 });
  assert.equal(load.hands[0].on, 1);
  assert.ok(see(load.c)[0] > see(held.c)[0] + 0.15 && load.c[2] < held.c[2], "right and back");
  assert.ok(full.hands[0].on < 0.05);
  for (const lob of [0, 1]) {
    const T = M.mo.throwOf(lob), lay = M.mo.throwing(K, T, carry(K, { cock: 1, lob }), 1, 0.0999, 0.1, null, M.rig.newLayout());
    assert.ok(lay.nose[2] > 0.85, `nose leads: ${lay.nose}`);
    assert.ok(hand(lay, 1).wrist[0] < lay.c[0] + 0.02 && hand(lay, 1).wrist[1] < lay.c[1], "hand under and outside");
    const after = hand(M.mo.throwing(K, T, carry(K, { cock: 1, lob }), 1, 0.1 + T.after[2][0], 0.1, null, M.rig.newLayout()), 1);
    assert.ok(M.vec.cross(after.fwd, after.palm)[1] < -0.5, "thumb turns down");
  }
});

test("the drawn ball keeps to the hand through the swing", () => {
  const from = { nose: [0, 0, -1], lace: [0, 1, 0] }, line = { nose: [0, 1, 0], lace: [0, 0, 1] };
  const w = M.handling.createWindup(from, true);
  w.step(from, line, 0, DT);
  const mid = { nose: [1, 0, 0], lace: [0, 1, 0] };
  assert.ok(angle(w.step(mid, line, 0.5, DT).pose.nose, mid.nose) < 1);
});

test("a shotgun snap is met with fingers up and thumbs together; under center it rises held", () => {
  const K = frame(), ready = carry(K, { t: 0.2 }), { cross, mul } = M.vec;
  const l = hand(ready, 0), r = hand(ready, 1);
  assert.ok(l.fwd[1] > 0.7 && r.fwd[1] > 0.7, "fingers up");
  assert.ok(cross(r.fwd, r.palm)[0] > 0.6 && mul(cross(l.fwd, l.palm), -1)[0] < -0.6, "thumbs inward");
  const met = carry(K, { t: 0.35 });
  assert.ok(met.nose[2] > 0.8 && met.hands[0].on === 1 && met.hands[1].on === 1, "met end on");
  assert.ok(carry(K, { t: 0.4 }).c[2] < carry(K, { t: 0.3 }).c[2] - 0.05, "gives");
  assert.ok(angle(carry(K, { t: 0.76 }).nose, carry(K).nose) < 1, "gathered");

  const under = { snap: 0.14, under: true, back: 0.5 };
  for (const t of [0.5, 0.7, 0.9]) {
    const lay = carry(K, { ...under, t });
    assert.ok(lay.hands[0].on === 1 && lay.hands[1].on === 1);
  }
  assert.ok(angle(carry(K, { ...under, t: 0.6 }).nose, carry(K).nose) > 15, "comes up on its own line");
  assert.ok(angle(carry(K, { ...under, t: 1.2 }).nose, carry(K).nose) < 1);
});

test("scrambling right takes the ball right, left brings it in, both hands on and upright", () => {
  const K = frame(), go = (way) => carry(K, { guard: 0.7, weight: weight({ way, load: 0.8 }) });
  const right = go([1, 0]), left = go([-1, 0]), held = see(carry(K).c)[0];
  assert.ok(see(right.c)[0] > held + 0.12 && see(left.c)[0] < held - 0.12);
  for (const lay of [right, left, go([0, 1]), go([0, -1])]) {
    assert.ok(lay.hands[0].on === 1 && lay.hands[1].on === 1);
    assert.ok(lay.nose[1] < -0.85, `nose ${lay.nose}`);
  }
});

test("tucked, the fingers cover the top tip and the free hand stays loose", () => {
  const K = frame(), lay = carry(K, { tuck: 1 }), own = M.mo.fingersOf(lay);
  assert.equal(lay.hands[0].on, 0);
  assert.ok(M.body.HOLDS.tuck.r.at < -0.2 && M.body.HOLDS.tuck.r.skew > 45);
  assert.ok(own.loose[0] === 1 && own.free[0][1] < 0.5);
  const bob = (tuck) => Math.abs(carry(K, { tuck, weight: weight({ bob: 1 }) }).c[1] - carry(K, { tuck, weight: weight() }).c[1]);
  assert.ok(bob(1) < bob(0), "steadier than the carry");
});

test("holds sit on a real body and keep natural wrists in the picture", () => {
  const K = frame();
  for (const name of Object.keys(M.body.HOLDS)) {
    const lay = M.rig.newLayout();
    M.body.onBody(K, M.body.HOLDS[name], lay);
    const arms = solved(K, lay, -9);
    assert.ok(R.short < 0.01, `${name} out of reach`);
    arms.forEach((a, i) => { if (lay.hands[i].on) assert.ok(a.bend < 60, `${name} hand ${i} bends ${a.bend.toFixed(0)} on the body`); });
  }
  for (const name of Object.keys(M.body.HOLDS)) {
    const lay = M.mo.posed(K, M.body.HOLDS[name], M.rig.newLayout()), arms = solved(K, lay);
    assert.ok(R.short < 0.01, `${name} out of reach in view`);
    arms.forEach((a, i) => {
      if (lay.hands[i].on) assert.ok(a.bend < 60, `${name} hand ${i} bends ${a.bend.toFixed(0)} in view`);
      assert.ok(M.vec.len(a.wr) * 0.8 * 0.9144 > 0.15, `${name}: clear of the near plane`);
      assert.ok(M.vec.dot(a.sh, K.floor) < -0.2 * f.L, `${name}: shoulder ${i} stays under the picture`);
      if (["load", "cock", "cockLob"].includes(name)) assert.ok(M.vec.dot(a.sh, K.floor) < -0.3 * f.L, `${name}: shoulder ${i} keeps well under it`);
    });
  }
});

test("the shoulders stay under the picture looking down or trailing a turn of the head", () => {
  for (const pitch of [PITCH, -0.19, -0.35]) for (const off of [-0.16, 0, 0.16]) {
    if (pitch === PITCH && !off) continue;
    const V = Object.assign(M.view.createView(), { fov: FOV, aspect: 16 / 9, pitch, seen: true });
    M.view.followView(V, 0, true, 0);
    V.yaw += off;
    const K = M.mo.frameFor(M.mo.createFrame(), V, f, size), lay = carry(K);
    lay.pad = 0.2;
    M.mo.clearEdge(K, V, lay);
    M.rig.solve(R, lay, size, [0, 0, 0], 0, -0.9 * off, src, srcFk, true);
    const edge = M.vec.qv(M.vec.qa(M.vec.UP, off), K.floor);
    assert.ok(R.short < 0.01);
    for (const s of sk.sides) assert.ok(M.vec.dot(M.sk.P(R.fk, s.arm.a), edge) < -0.24 * f.L, `shoulder near the edge at pitch ${pitch}, turned ${off}`);
  }
});

test("no hold jumps on its way into another", () => {
  const K = frame();
  const sweep = (what, at, secs) => {
    let was = null;
    for (let t = 0; t <= secs; t += DT) {
      const lay = carry(K, at(t, t / secs)), now = [hand(lay, 0).wrist, hand(lay, 1).wrist, lay.nose];
      if (was) {
        for (const i of [0, 1]) assert.ok(M.vec.dist(now[i], was[i]) < 0.1, `${what}: hand ${i} jumped at ${t.toFixed(2)}`);
        assert.ok(angle(now[2], was[2]) < 15, `${what}: ball spun at ${t.toFixed(2)}`);
      }
      was = now;
    }
  };
  sweep("snap", (t) => ({ t }), 1);
  sweep("under", (t) => ({ t, snap: 0.14, under: true }), 1.3);
  sweep("tuck", (t, u) => ({ tuck: u }), 0.3);
  sweep("guard", (t, u) => ({ guard: u, weight: weight({ way: [1, 0] }) }), 0.3);
  sweep("mesh", (t, u) => ({ ride: u }), 0.2);
  sweep("shovel", (t, u) => ({ gather: u }), 0.22);
  sweep("windup", (t, u) => ({ cock: u, lob: 1 }), 0.28);
});

test("the ball rides in step with the camera's cadence and is still when set", () => {
  const src = fs.readFileSync(path.join(qb, "fp/js/camera/shake-model.js"), "utf8");
  const m = /cadence = \(([\d.]+) \+ ([\d.]+) \* Math\.min\(sp, (\d+)\)\) \* \(1 \+ ([\d.]+) \* back \+ ([\d.]+) \* across\)/.exec(src);
  assert.ok(m, "the shake's cadence");
  const [a, b, top, back, across] = m.slice(1).map(Number);
  for (const sp of [1, 4, 7, 11]) assert.ok(Math.abs(M.gait.cadenceAt(sp, 0.5, 0.3) - (a + b * Math.min(sp, top)) * (1 + back * 0.5 + across * 0.3)) < 1e-9);

  const run = (vx) => {
    const g = M.gait.createGait(), s = { phase: "live", t: 0, qb: { vx: 0, vy: 0 }, ball: { state: "held" }, offense: [], events: [], drop: { setTime: 1 }, qbSet: true, scramble: { t0: 0 } };
    g.step(s, Math.PI / 2, 0, DT, true);
    s.qb.vx = vx;
    let ups = 0, was = 0, most = 0;
    for (let i = 1; i <= 300; i++) {
      s.t = i * DT; const w = g.step(s, Math.PI / 2, s.t, DT, false);
      if (i > 60) { if (was <= 0 && w.bob > 0) ups++; most = Math.max(most, Math.abs(w.bob)); }
      was = w.bob;
    }
    return { hz: ups / 4, most, way: g.out.way[0] };
  };
  const still = run(0), slow = run(3), fast = run(8);
  assert.equal(still.most, 0);
  assert.ok(fast.most > 0.3 && fast.way > 0.9, "moving right");
  assert.ok(Math.abs(fast.hz - M.gait.cadenceAt(8, 0, 1)) < 0.6 && fast.hz > slow.hz, `${slow.hz} and ${fast.hz} steps a second`);
});
