// The quarterback's hands and ball in the new renderer while his head
// turns through a play-action fake (qb/gfx/anim/turn/, under/turned.js,
// layers/eyes/turned.js, football/snap-turn.js).
import test from "node:test";
import assert from "node:assert/strict";
import { DT, loadTree, makeSnap, run, measure, parity, reachSide, swing, spin } from "./qb-head-turn-hands.js";
import { createTrack, createOffer, meshSpot, aimOffer, keepOffer, cutTrack, sizeOffer, passedBack, TOKEN } from "../qb/gfx/anim/turn/track.js";
import { turningSettle, createTurnAim, createRound, roundAngle, roundSnap, roundPath, clearOfEye } from "../qb/gfx/football/snap-turn.js";
import { createAim, createSettle, eyesSnapPoint } from "../qb/gfx/football/handling.js";
import { planOf } from "../qb/gfx/anim/under/turned.js";
import { ballistic, drawnPath, pose } from "../qb/gfx/football/flight.js";

const BOOT = "2027-01-02:shanahan", OTHER = "2027-01-11:johnson", DEEP = "2026-12-30:shanahan", GUN = "gunTrey/paShot", GUN2 = "gunTrey/paShot/-1";
const SPUN = "mesh:2027-01-28:johnson", LATE = ["2026-12-28:shanahan", "away:2027-01-01:johnson"], PLAIN = "2027-01-01:shanahan";
const WIDE = swing({ far: 170, from: 0.02, out: 0.4, hold: 0.25 });
const FAST = swing({ far: 160, way: -1, from: 0, out: 0.25, back: 0.3 });
const SMALL = swing({ far: 60, out: 0.35 });
const SLIGHT = swing({ far: 8, pitch: 0 });
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const told = (o = {}) => ({ on: 1, yaw: 0.5, speed: 0, side: 1, way: 1, t: 0.5, fake: 0.75, kind: "deep", cut: "", ...o });

let M;
test.before(async () => { M = await loadTree(); });

function clean(r, what, { step = 0.16, jerk = 0.07 } = {}) {
  const m = measure(r);
  assert.equal(m.lost, 0, `${what}: ball lost`);
  assert.ok(m.seen > 0.97, `${what}: ball in view ${m.seen}`);
  assert.ok(m.step < step, `${what}: step ${m.step} at ${m.stepAt}`);
  assert.ok(m.jerk < jerk, `${what}: jerk ${m.jerk} at ${m.jerkAt}`);
  assert.ok(m.arm > 0.28, `${what}: arm ${m.arm} from the lens`);
  assert.ok(m.top < -1, `${what}: trunk at ${m.top}`);
  assert.ok(m.gap < 0.3, `${what}: ball ${m.gap} from the hands`);
  return m;
}

test("the track waits for a turn and keeps it for the snap", () => {
  const qb = { id: "q" }, s = { qb, offense: [qb], phase: "live", t: 0.2, drop: { fake: 0.75 } };
  const f = { eyes: "q" }, tr = createTrack();
  assert.equal(tr.step(f, s, DT), null);
  const T = tr.step({ ...f, headTurn: told({ yaw: 3 }) }, s, DT);
  assert.equal(T.side, 1);
  s.t += DT;
  tr.step({ ...f, headTurn: told({ yaw: -3.1, cut: "move" }) }, s, DT);
  assert.ok(Math.abs(T.d - (2 * Math.PI - 6.1)) < 1e-9, "a spin carries on past half way");
  s.t += DT;
  assert.equal(tr.step(f, s, DT), T);
  assert.equal(T.live, false); assert.equal(T.yaw, 0); assert.equal(T.cut, "move");
  cutTrack(T, "throw");
  assert.equal(T.cut, "throw");
  assert.equal(tr.step({ ...f, replay: true, headTurn: told() }, s, DT), null);
  assert.equal(tr.step({ ...f, headTurn: told() }, { ...s, drop: { fake: 0.5, mesh: 0.5 } }, DT), null);
});

test("the ball is offered on the side the turn names, whatever the back does", () => {
  const rb = { id: "b", x: 0.8, y: -1, vx: 0, vy: 5 }, qb = { id: "q", x: 0, y: 0 };
  const s = { qb, byRole: { rb }, offense: [qb, rb], defense: [] };
  for (const side of [1, -1]) {
    const T = { side, speed: 0, cut: "" };
    assert.equal(Math.sign(meshSpot(T, s, [], 0, 0)[0]), -side);
    // Facing downfield, +1 in yaw is to the left of the picture.
    assert.ok(aimOffer(createOffer(), T, s, [], 0, 0, Math.PI / 2, DT) * -side > 0.5);
  }
  const O = createOffer(), T = { side: 1, speed: 0, cut: "" };
  let was = aimOffer(O, T, s, [], 0, 0, Math.PI / 2, DT);
  assert.ok(was < -0.5);
  for (let i = 0; i < 60; i++) {
    const a = aimOffer(O, T, s, [], 0, 0, -Math.PI / 2 + 0.3, DT);
    assert.ok(Math.abs(a - was) < 0.1, "the aim never jumps");
    was = a;
  }
  assert.ok(was > 0.5);
  T.cut = "throw";
  let k = 1;
  for (let i = 0; i < 13; i++) k = keepOffer(O, T, DT, 0.2);
  assert.equal(k, 0);
});

test("turning the head leaves the reported eye, look and view alone", () => {
  for (const name of [DEEP, GUN]) {
    const p = parity(run(M, name, { until: 1.6 }), run(M, name, { curve: WIDE, until: 1.6 }));
    assert.ok(p.n > 20 && p.miss === 0);
    assert.ok(p.eye < 1e-6 && p.view < 1e-6 && p.look < 1e-4, JSON.stringify(p));
  }
});

test("hands come round with the head on wide, fast, small and spinning turns", () => {
  for (const [name, curve, what] of [[BOOT, WIDE, "wide"], [DEEP, FAST, "fast"], [OTHER, spin({}), "spin"], [BOOT, SMALL, "small"],
    [GUN, WIDE, "gun wide"], [GUN2, FAST, "gun fast"], [GUN, spin({ way: -1, from: 0, over: 1 }), "gun spin"]]) {
    const r = run(M, name, { curve, until: 1.9 });
    assert.ok(r.frames.some((q) => q.turn), what);
    clean(r, what);
  }
  const snap = M.old.snapDuration(makeSnap(M, GUN));
  const lag = measure(run(M, GUN, { curve: spin({ from: snap - 0.2, over: 0.5 }), tell: false, until: snap + 0.5 }));
  assert.ok(lag.step > 0.2, "untold, the hands lag");
});

test("hands reach toward headTurn.side", () => {
  for (const name of [OTHER, BOOT]) {
    let F = null;
    const r = run(M, name, { curve: SLIGHT, until: 1.6, each: (q, { s }) => { F ||= M.under.fakeOf(s); } }), [a, b] = [F.go + F.reach, F.back + 0.05];
    const on = reachSide(r, a, b);
    assert.ok(on.told && on.across * on.told > 0.4, `${name}: ${on.across}`);
    assert.equal(Math.sign(on.back), on.told);
    const extra = (s) => ({ headTurn: s.t > 0.05 ? told({ on: 0.1, yaw: 0, side: on.told, t: s.t }) : undefined });
    const flip = reachSide(run(M, name, { until: b + 0.05, extra }), a, b);
    assert.ok(flip.across * on.told < -0.4, `${name} flipped: ${flip.across}`);
  }
  for (const name of [GUN, GUN2]) {
    const snap = M.old.snapDuration(makeSnap(M, name)), [a, b] = [snap + 0.25, snap + 0.35];
    const off = reachSide(run(M, name, { until: b + 0.05 }), a, b), on = reachSide(run(M, name, { curve: SLIGHT, until: b + 0.05 }), a, b);
    assert.ok((on.across - off.across) * on.told > 0.1, `${name}: ${on.across - off.across}`);
  }
});

test("the reach is smaller when the back will not arrive in time", () => {
  const P = { go: 0.4, back: 1 }, qb = { id: "q", x: 0, y: 0 };
  const size = (rb) => sizeOffer(createOffer(), P, { qb, byRole: { rb } }, 0.4, DT);
  assert.equal(size({ id: "b", x: 0, y: -4.8, vx: 0, vy: 5.6 }), 1);
  assert.equal(size({ id: "b", x: 0, y: -5.6, vx: 0, vy: 2.2 }), TOKEN);
  // Driving back at a back who waits is not the back coming.
  const waiting = { id: "b", x: 0, y: -6.3, vx: 0, vy: 0 };
  assert.equal(sizeOffer(createOffer(), P, { physics: 2, qb: { ...qb, vy: -4 }, byRole: { rb: waiting } }, 0.4, DT), TOKEN);
  // A quick fake whose back is held, and a fake whose back is kept out of
  // reach ("away:"), for when every back the game has comes in time.
  for (const name of LATE) {
    let F = null, x = null;
    const away = name.startsWith("away:");
    const extra = away ? (s) => {
      const rb = s.byRole.rb;
      x ??= rb.x;
      // Further off than the quarterback's drive back could close.
      const off = 4 + 2 * Math.max(0, -(s.qb.vy || 0));
      if (s.phase !== "presnap") Object.assign(rb, { x, y: Math.min(rb.y, s.qb.y - off), vx: 0, vy: 0 });
      return null;
    } : null;
    const r = run(M, away ? name.slice(5) : name, { curve: SLIGHT, until: 1.8, extra, each: (q, { s }) => { F ||= M.under.fakeOf(s); } });
    clean(r, name);
    const on = reachSide(r, F.go + F.reach, F.back + 0.05), far = on.across * on.told;
    assert.ok(far > 0.2 && far < 0.5, `${name}: ${far}`);
  }
});

test("a gun snap comes evenly into the hands on a small turn", () => {
  const E = [0, 0, 1.7], from = [0, 5, 0.2], chest = [0, 0.5, 1.34], d = 0.5, to = [-Math.sin(d) * 0.7, Math.cos(d) * 0.7, 1.3];
  const path = (q, k) => eyesSnapPoint(from, chest, q, k, 0.3);
  const off = (p) => Math.atan2(-p[0], p[1]);
  assert.ok(off(roundSnap(E, d, to, 0.5, path)) > 0.6 * d, "bent toward the hands by half way");
  assert.ok(dist(roundSnap(E, d, to, 0, path), from) < 1e-9 && dist(roundSnap(E, d, to, 1, path), to) < 1e-9);
  assert.deepEqual(roundSnap(E, 0.2, to, 0.5, path, 0), path(to, 0.5));
  for (const name of [GUN, GUN2]) {
    const snap = M.old.snapDuration(makeSnap(M, name));
    const F = run(M, name, { curve: "own", until: snap + 0.1 }).frames.filter((q) => q.v && q.hands.length && q.t < snap + 0.05);
    const x = F.map((q) => q.v[0] - (q.hands[0][0] + q.hands[1][0]) / 2);
    assert.ok(F.some((q) => q.turn && Math.abs(q.turn.yaw) > 0.3), name);
    assert.ok(Math.max(...x.map(Math.abs)) < 0.2, `${name}: ${Math.max(...x.map(Math.abs))}`);
    for (let i = 1; i < x.length; i++) assert.ok(Math.abs(x[i] - x[i - 1]) < 0.07, `${name}: jumps at ${F[i].t}`);
  }
});

test("on a boot's spin the ball comes back once the head has passed the back", () => {
  const rb = { id: "b", x: 1, y: -2 }, qb = { id: "q", x: 0, y: 0 }, s = { qb, byRole: { rb } };
  const T = { kind: "boot", way: -1, side: -1, d: -2.8, cut: "" }, at = Math.atan2(-2, 1);
  assert.equal(passedBack(createOffer(), T, s, [], 0, 0, at + 0.2), false);
  assert.equal(passedBack(createOffer(), T, s, [], 0, 0, at - 0.6), true);
  assert.equal(passedBack(createOffer(), { ...T, kind: "deep" }, s, [], 0, 0, at - 0.6), false);
  assert.equal(passedBack(createOffer(), { ...T, d: -0.8 }, s, [], 0, 0, at - 0.6), false, "a part turn");
  // A back run up through the mesh on the side away from the boot, level
  // as the fake ends ("mesh:"), for when no boot the game has brings one
  // by in time. The turn is told that side, whatever the pocket planned.
  const mesh = SPUN.startsWith("mesh:"), name = mesh ? SPUN.slice(5) : SPUN;
  const drive = () => {
    let from = null, boot = 0;
    const stepTurn = (h, view, s, ...rest) => { boot = Math.sign(s.bootSide || 0); return M.turn.stepTurn(h, view, s, ...rest); };
    // -x on the field is +1 in yaw.
    const turnTold = (h) => { const o = M.turn.turnTold(h); return o && { ...o, side: boot }; };
    const extra = (s) => {
      if (s.phase === "presnap") return null;
      const b = s.byRole.rb, q = s.qb;
      if (!from) { const { back } = M.under.fakeOf(s); from = { x: b.x, at: back, v: (q.y - b.y) / back }; }
      const u = Math.min(1, s.t / from.at), w = u * u * (3 - 2 * u), dw = (6 * u * (1 - u)) / from.at, to = q.x - 0.6 * boot;
      Object.assign(b, { x: from.x + (to - from.x) * w, y: q.y + from.v * (s.t - from.at), vx: (to - from.x) * dw + (q.vx || 0) * w, vy: from.v + (q.vy || 0) });
      return null;
    };
    return { M: { ...M, turn: { ...M.turn, stepTurn, turnTold } }, extra };
  };
  const spun = (o) => { const D = mesh ? drive() : { M, extra: null }; return run(D.M, name, { curve: "own", extra: D.extra, ...o }); };
  // When the head goes on past the back while the ball is out.
  const track = createTrack(), O = createOffer();
  let P = null, past = -1;
  const r = spun({ until: 1.8, each: (q, { s, d, f }) => {
    P ||= planOf(M.under.fakeOf(s), M.under.TAKE.hit);
    const H = track.step(f, s, q.dt);
    if (H && past < 0 && passedBack(O, H, s, d.list, q.cam.x, q.cam.y, q.cam.yaw) && q.t > P.go + P.reach * 0.7 && q.t < P.back) past = q.t;
  } });
  clean(r, "own spin");
  assert.ok(past > 0, `${SPUN}: the head never passed the back`);
  const x = (t) => r.frames.find((q) => q.t >= t - 1e-6).v[0];
  assert.ok(x(past) < -0.3, `offered: ${x(past)}`);
  assert.ok(x(past + 0.2) > 0, `back in: ${x(past + 0.2)}`);
  clean(spun({ act: { kind: "throw", at: past + 0.15 }, until: past + 0.8 }), "throw while coming back", { step: 0.22, jerk: 0.13 });
});

test("early throws and scrambles draw the fake in cleanly", () => {
  for (const [name, act] of [[DEEP, { kind: "throw", at: 0.7 }], [OTHER, { kind: "throw", at: 0.8 }], [GUN2, { kind: "throw", at: 0.7 }], [DEEP, { kind: "move", at: 0.5 }], [GUN, { kind: "move", at: 0.5 }]]) {
    const r = run(M, name, { curve: WIDE, act, until: 1.5 });
    assert.ok(r.ok && r.frames.some((q) => q.turn && q.turn.cut === act.kind), `${name} ${act.kind}`);
    const m = clean(r, `${name} ${act.kind}`, { step: 0.22, jerk: 0.13 });
    assert.ok(m.ballNear > 0.35, `${name}: ball ${m.ballNear} from the lens`);
  }
});

test("hands hold up on a phone, looking aside and at uneven frame rates", () => {
  clean(run(M, BOOT, { curve: WIDE, aspect: 390 / 844, until: 1.6 }), "phone");
  clean(run(M, GUN2, { curve: SMALL, aspect: 390 / 844, until: 1.3 }), "phone gun");
  clean(run(M, DEEP, { curve: WIDE, look: () => 0.8, until: 1.6 }), "looking aside");
  clean(run(M, OTHER, { curve: spin({}), dt: (i) => (i % 47 === 0 ? 0.05 : 0.008 + ((i * 7) % 17) / 1000), fixed: true, until: 1.6 }), "uneven");
});

test("a turn first told partway through eases in", () => {
  for (const name of [DEEP, GUN]) {
    const extra = (s) => ({ headTurn: s.t > 0.6 && s.t < 1.2 ? told({ on: 0.2, yaw: 0, t: s.t }) : undefined });
    clean(run(M, name, { until: 1.4, extra }), name);
  }
});

test("with no turn told, and on plays with no fake, nothing changes", () => {
  const same = (a, b) => assert.deepEqual(a.frames.map((q) => [q.at, q.hands]), b.frames.map((q) => [q.at, q.hands]));
  same(run(M, GUN, { until: 0.6 }), run(M, GUN, { until: 0.6, extra: () => ({ headTurn: undefined }) }));
  assert.ok(!M.turn.fakes(makeSnap(M, PLAIN)));
  same(run(M, PLAIN, { until: 0.6 }), run(M, PLAIN, { until: 0.6, extra: (s) => ({ headTurn: s.t > 0.05 ? told({ yaw: 0 }) : undefined }) }));
});

test("the ball settles in the frame the hands turn with", () => {
  const qb = { id: "q" }, s = { qb, offense: [qb], phase: "live" };
  const c = (yaw) => ({ f: { headTurn: yaw === null ? undefined : told({ yaw }) }, s, qb, eyesId: "q", who: "q", inEyes: true, view: { at: [0, 0, 1.7] } });
  const P = pose([0, 1, 0], [0, 0, 1]), from = { at: [0, 0.7, 1.3], pose: P, size: 0.2 }, to = { at: [0, 0.6, 1.3], pose: P, size: 0.2 };
  const a = createSettle(), b = turningSettle();
  b.see(c(null), "hold:q");
  a.start(0, from, to); b.start(0, from, to);
  assert.deepEqual(b.apply(0.05, to), a.apply(0.05, to));

  const d = turningSettle();
  d.see(c(0), "hold:q"); d.start(0, from, to);
  d.see(c(Math.PI / 2), "hold:q");
  const r = d.apply(0.05, { ...to, at: [-0.6, 0, 1.3], pose: pose([-1, 0, 0], [0, 0, 1]) }), want = a.apply(0.05, to);
  assert.ok(dist(r.at, [-want.at[1], 0, 1.3]) < 1e-9 && dist(r.pose.nose, [-1, 0, 0]) < 1e-6);

  const aim = createTurnAim(), base = createAim();
  const first = aim.step(c(null), base, [0.3, 0.6, 1.3], [0, 0, 0], 0.3, DT);
  assert.ok(dist(aim.step(c(0.1), base, [0.2, 0.6, 1.3], [0, 0, 0], 0.3, DT), first) < 1e-9, "taken over without a jump");
  assert.ok(dist(aim.step(c(0.1), base, [0.2, 0.6, 1.3], [0, 0, 0], 1, DT), [0.2, 0.6, 1.3]) < 1e-6);
});

test("snaps and throws go round the lens", () => {
  const E = [0, 0, 1.7], R = createRound(), a = [0, 1, 1.2], b = [0.05, -0.6, 1.3];
  const d = roundAngle(R, E, a, b, 1);
  assert.ok(d > 3);
  assert.ok(roundAngle(R, E, a, [-0.05, -0.6, 1.3], 1) > 3, "keeps the way round");
  const line = (to, k) => [0 + to[0] * k, 4 + (to[1] - 4) * k, 1.3];
  for (let i = 0; i <= 20; i++) {
    const u = i / 20, p = roundPath(E, d, a, b, u, a), q = roundSnap(E, d, b, u, line);
    assert.ok(Math.hypot(p[0], p[1]) > 0.55 && Math.hypot(q[0], q[1]) > 0.5);
  }
  assert.ok(dist(roundPath(E, d, a, b, 1, a), b) < 1e-9 && dist(roundSnap(E, d, b, 1, line), b) < 1e-9);

  const arc = ballistic({ from: [0, 0.3, 1.7], to: [0, 20, 1.5], T: 1, vz0: 5 });
  const path = drawnPath(arc, { lag: 0.05, offset: [0.02, -0.9, 0], over: 0.6 });
  const near = (P) => Math.min(...Array.from({ length: 60 }, (_, i) => dist(P.at(0.05 + i * 0.005), E)));
  assert.equal(clearOfEye({ f: {}, view: { at: E } }, path), path);
  const bent = clearOfEye({ f: { headTurn: told() }, view: { at: E } }, path);
  assert.ok(near(path) < 0.2 && near(bent) > 0.4, `${near(path)} -> ${near(bent)}`);
  assert.ok(dist(bent.at(0.05), path.at(0.05)) < 1e-9 && dist(bent.at(1), path.at(1)) < 1e-9);
});
