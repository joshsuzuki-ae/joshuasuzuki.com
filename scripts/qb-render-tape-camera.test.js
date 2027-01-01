// Cameras on the measured movement (s.physics === 2): what they foresee of
// routes, and how they carry a tackle from contact to the whistle.
import test from "node:test";
import assert from "node:assert/strict";
import { command, createSnap, step, autoThrowType } from "../qb/js/sim/engine.js";
import { KNOBS } from "../qb/js/sim/knobs.js";
import { DROPS } from "../qb/js/sim/offense.js";
import { relayRoute } from "../qb/js/sim/route-run.js";
import { SNAP_OPTIONS } from "../qb/fp/js/options.js";
import * as v from "../qb/fp/js/view.js";
import * as T from "../qb/fp/js/camera/replay-tape.js";
import * as F from "../qb/fp/js/camera/measured.js";
import * as M from "../qb/gfx/camera/measured.js";
import { createFeel, feelBefore, feelAfter } from "../qb/fp/js/camera/feel.js";
import { chase } from "../qb/fp/js/camera/chase.js";
import { watch } from "../qb/fp/js/camera/watch.js";
import { fall } from "../qb/fp/js/camera/run.js";
import { holdOf } from "../qb/fp/js/camera/watch-follow.js";
import { shakePhase, createShake, stepShake } from "../qb/fp/js/camera/shake.js";
import { fakes, playOf, passSide } from "../qb/fp/js/camera/head-turn.js";
import { planTurn } from "../qb/fp/js/camera/head-turn-model.js";
import { bakeHelmet } from "../qb/fp/js/camera/replay-helmet.js";
import { createDirector, alongRoute, eligible } from "../qb/gfx/camera/director.js";
import { track } from "../qb/gfx/camera/qb1-push.js";
import { createLanes, sideFor } from "../qb/gfx/anim/lanes.js";
import { basis } from "../qb/gfx/camera/geom.js";
import { createJerk, pointIn } from "../qb/gfx/camera/metrics.js";
import { createReplay } from "../qb/gfx/camera/replay.js";
import { forwardEdit } from "../qb/gfx/camera/fp-edit.js";
import { DT, SHAPES, DOWNFIELD, camera, see, finite, onScreen, record } from "./qb-camera-plays.js";

const KIT = { aim: false, keep: false, wider: 1, may: true, riseFull: 0, hold: 2.5, down: 0.7, yawRate: 0, base: { x: 26.67, y: 10, z: 20, yaw: DOWNFIELD, pitch: -0.6, fov: 50 } };
const POSE = ["x", "y", "z", "lx", "ly", "lz", "fov"];
const dist = (a, b) => Math.hypot(a[0] - b.x, a[1] - b.y);

function make(concept, more = {}) {
  const s = createSnap({ seed: 11, knobs: KNOBS, auto: true, ballX: 26.67, dir: 1, formation: "gunDoubles", concept, coverage: "cover3", los: 35, down: 1, togo: 10, playClock: 20, ...more });
  command(s, { type: "set" });
  return s;
}
function go(s, each = () => {}) {
  for (let i = 0; i < 900 && s.phase === "presnap"; i++) {
    each(s);
    if (i > 5 && i % 10 === 0) command(s, { type: "hut" });
    if (i > 400) command(s, { type: "snap" });
    step(s, DT);
  }
  assert.equal(s.phase, "live");
  return s;
}
const until = (s, t) => { for (let i = 0; i < 900 && s.t < t && s.phase === "live" && !s.tackle; i++) step(s, DT); };

// Plays a snap out. `how`: "hold", "run" or the index of a receiver.
function playOut(s, how, each = () => {}, after = 0) {
  const frames = [];
  let done = how === "hold", dead = 0;
  for (let i = 0; i < 1500 && dead <= after; i++) {
    if (!done && s.phase === "live" && s.t >= s.drop.setTime) {
      const L = s.receivers.filter((r) => r.status !== "blocking"), r = L[how % L.length];
      const ok = how === "run" ? command(s, { type: "run", decidedAt: s.t }) : command(s, { type: "throw", id: r.id, throwType: autoThrowType(s, r) });
      done = ok !== false || s.t > s.drop.setTime + 1;
    }
    if (s.phase === "dead") dead++;
    else { step(s, DT); record(s, frames); }
    each(s, dead * DT);
  }
  assert.equal(s.phase, "dead");
  return { s, frames };
}

// The first snap that ends in the kind of tackle wanted, whatever the tuning.
const found = {};
function finding(kind) {
  if (found[kind]) return found[kind];
  const concepts = ["mesh", "smash", "drive", "dagger", "flood", "slantFlat"];
  for (let i = 0; i < 40; i++) {
    const how = kind === "sack" ? "hold" : kind === "scramble" ? "run" : i % 5;
    const again = () => make(concepts[i % concepts.length], { seed: 11 + i * 7, ...SNAP_OPTIONS, playerEyes: true });
    const { s } = playOut(go(again()), how);
    if (s.tackle && s.result.kind === kind && s.result.by) return (found[kind] = { again, how });
  }
  assert.fail(`no ${kind} ended in a tackle`);
}
const tackles = (kind, each, after, before) => { const { again, how } = finding(kind); return playOut(go(again(), before), how, each, after); };

const ROUTES = [["dagger", "cover3"], ["mesh", "cover1"], ["flood", "cover2"], ["smash", "cover4"], ["drive", "cover3"], ["verts", "cover1"], ["yCross", "cover1"], ["curlFlat", "cover1"]];

test("routes are foreseen along the path the receiver runs", () => {
  const err = [], near = [], tag = [];
  for (const [concept, coverage] of ROUTES) {
    const s = go(make(concept, { coverage }));
    until(s, s.drop.setTime * 0.4);
    const t = s.t;
    const said = eligible(s).filter((r) => M.onRoute(r, s) && !r.route.run.covert && !r.route.run.legs.some((L) => L.end === "sit"))
      .map((r) => ({ r, far: track(r, s, 1.6, 0.2)[8], near: alongRoute(r, s, 0.6), tag: F.manAhead(s, r, 0.6) }));
    until(s, t + 0.6);
    for (const p of said) { near.push(dist(p.near, p.r)); tag.push(dist([p.tag.x, p.tag.y], p.r)); }
    until(s, t + 1.6);
    if (s.t >= t + 1.6 - 1e-6 && !s.scramble) for (const p of said) err.push(dist(p.far, p.r));
  }
  const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
  assert.ok(err.length > 5, `${err.length} routes`);
  assert.ok(mean(err) < 1, `1.6 s ahead: ${mean(err)}`);
  assert.ok(mean(near) < 0.6, `0.6 s ahead: ${mean(near)}`);
  assert.ok(mean(tag) < 1.5, `tags 0.6 s ahead: ${mean(tag)}`);
});

test("the planned drop is read by each sample's own time", () => {
  const s = { physics: 2, dropPath: [{ t: 0, x: 0, y: 0 }, { t: 0.1, x: 1, y: 0 }, { t: 0.11, x: 2, y: 0 }, { t: 1, x: 2, y: 8.9 }] };
  for (const at of [M.dropPathAt, F.dropPathAt]) {
    assert.equal(at(s, 0.11).x, 2);
    assert.ok(Math.abs(at(s, 0.105).x - 1.5) < 1e-9);
    assert.ok(Math.abs(at(s, 0.555).y - 4.45) < 1e-9);
    assert.equal(at(s, 5).y, 8.9);
    assert.equal(at({ ...s, physics: 1 }, 0.5), null);
  }
});

// ---- Nothing is written into the simulation.
function deepFreeze(o, seen = new Set()) {
  if (!o || typeof o !== "object" || seen.has(o) || ArrayBuffer.isView(o)) return o;
  seen.add(o);
  Object.freeze(o);
  for (const k of Reflect.ownKeys(o)) deepFreeze(o[k], seen);
  return o;
}
// The same, kept as plain data, to catch writes that don't throw.
function copyOf(o, seen = new Map()) {
  if (!o || typeof o !== "object") return typeof o === "function" ? "fn" : o;
  if (seen.has(o)) return "(again)";
  seen.set(o, true);
  if (o instanceof Map || o instanceof Set) return [...o].map((x) => copyOf(x, seen));
  if (Array.isArray(o) || ArrayBuffer.isView(o)) return Array.from(o, (x) => copyOf(x, seen));
  return Object.fromEntries(Object.keys(o).map((k) => [k, copyOf(o[k], seen)]));
}

test("foreseeing a route writes nothing into the live simulation", () => {
  const kinds = new Set();
  let n = 0;
  for (const [concept, coverage] of ROUTES) for (const share of [0, 0.5, 1]) for (const covert of [false, true]) {
    const s = go(make(concept, { coverage }));
    until(s, s.drop.setTime * share);
    const men = eligible(s).filter((r) => M.onRoute(r, s));
    if (covert) for (const r of men) r.route.run.covert = true;
    const before = copyOf(s);
    for (const r of men) { deepFreeze(r.route); deepFreeze(r.attrs); deepFreeze(r); }
    deepFreeze(s);
    for (const r of men) {
      const run = r.route.run;
      kinds.add(run.covert ? "covert" : run.sits ? "sits" : "plain");
      if (run.rel) kinds.add("release");
      for (const L of run.legs.slice(run.k)) kinds.add(L.end || L.kind || "open");
      // Long enough to reach the end of any route, the sideline or the end line.
      const ahead = M.routeTrack(r, s, 8, 0.2);
      if (ahead) { n++; assert.ok(ahead.every(([x, y]) => Number.isFinite(x) && Number.isFinite(y))); }
      track(r, s, 3, 0.2);
      alongRoute(r, s, 0.7);
      F.manAhead(s, r, 2);
    }
    assert.deepEqual(copyOf(s), before);
  }
  assert.ok(n > 50, `${n} routes`);
  for (const k of ["plain", "sit", "covert", "release"]) assert.ok(kinds.has(k), `no ${k} route was tried`);
});

test("a route the coverage chose is not given away", () => {
  let covert = 0, sits = 0;
  for (const [concept, coverage] of ROUTES) {
    const s = go(make(concept, { coverage }));
    until(s, s.drop.setTime * 0.3);
    for (const r of eligible(s).filter((r) => M.onRoute(r, s))) {
      const run = r.route.run, k = run.legs.findIndex((L, i) => i >= run.k && L.kind), L = run.legs[k];
      if (!L) continue;
      if (!run.covert && run.legs.some((q, i) => i >= run.k && q.end === "sit")) {
        // Taken to run on as drawn, as he would against man: laid out from
        // where he lined up, on a copy that keeps no record of breaks.
        const plan = { x: run.x0, y: run.y0, vx: 0, vy: 0, attrs: r.attrs, route: { ...r.route, idx: 0, run: { ...run, sits: false, k: 0, legs: run.legs.slice() } } };
        relayRoute(plan);
        const g = { ...r, kin: null, route: { ...r.route, run: { ...run, sits: false, legs: plan.route.run.legs } } };
        const a = M.routeTrack(r, s, 4, 0.2), b = M.routeTrack(g, s, 4, 0.2);
        if (a) { sits++; a.forEach((p, i) => assert.ok(Math.hypot(p[0] - b[i][0], p[1] - b[i][1]) < 1e-6)); }
      }
      const left = L.l - ((r.x - L.ax) * L.ux + (r.y - L.ay) * L.uy);
      const off = ([x, y]) => Math.abs((x - L.ax) * -L.uy + (y - L.ay) * L.ux);
      if (left > L.lead + 6 && k === run.k && run.legs[k + 1] && Math.abs(L.turn) > 0.8) {
        const g = { ...r, jetSnap: false, route: { ...r.route, run: { ...run, covert: true, legs: run.legs.slice() } } };
        const end = M.routeTrack(g, s, 4, 0.2).at(-1), tag = F.manAhead(s, g, 4);
        assert.ok(off(end) < 1.5, `${concept}: ${off(end)} yd off his line`);
        assert.ok(off([tag.x, tag.y]) < 1.5);
        covert++;
      }
    }
  }
  assert.ok(covert > 0 && sits > 0, `${covert} covert, ${sits} sits`);
});

test("the director ignores defenders hidden from the quarterback", () => {
  const run = (shift, mode) => {
    const s = make("dagger"), d = createDirector({ preset: "director" }), out = [];
    const look = () => d.update(s, null, { dt: DT, aspect: 16 / 9, scale: 1.14, veiled: true, mode });
    go(s, look);
    look();
    for (let i = 0; i < 90 && s.phase === "live" && !s.tackle; i++) {
      step(s, DT);
      for (const m of s.defense) m.y += shift;
      const p = look();
      for (const m of s.defense) m.y -= shift;
      out.push(POSE.map((k) => p[k]));
    }
    return out;
  };
  for (const mode of ["broadcast", "all22"]) assert.deepEqual(run(6, mode), run(0, mode));
});

test("the director closes in from contact and carries on through the whistle", () => {
  for (const [aspect, scale, every] of [[16 / 9, 1.14, 1], [390 / 656, 1.75, 3]]) {
    const d = createDirector({ preset: "director" }), jerk = createJerk(aspect, 900), dt = DT * every;
    const look = (s, more) => d.update(s, null, { dt, aspect, scale, veiled: true, ...more });
    let i = 0, worst = 0, shot = "", checked = false;
    const { s } = tackles("complete", (s, dead) => {
      if (i++ % every) return;
      const p = look(s), j = jerk(p, p.cut, dt);
      assert.ok(POSE.every((k) => Number.isFinite(p[k])));
      if (!s.tackle) return;
      assert.equal(p.cut, false);
      assert.notEqual(p.shot, "run", "the chase is over at contact");
      assert.equal(p.subject, s.tackle.carrier);
      const c = s.byId[s.tackle.carrier];
      assert.ok(pointIn(basis(p, aspect, {}), c.x, c.y, 1), "the carrier stays in view");
      if (j) worst = Math.max(worst, Math.sqrt(j.sq));
      if (s.phase !== "dead" && !checked) {
        checked = true;
        const was = POSE.map((k) => p[k]);
        assert.deepEqual(POSE.map((k) => look(s, { dt: 0 })[k]).map((x, n) => Math.abs(x - was[n]) < 1e-6), was.map(() => true), "a held frame holds");
        // Cut into the middle of the struggle.
        const q = createDirector({ preset: "director" }).update(s, null, { dt, aspect, scale, cut: true });
        assert.ok(pointIn(basis(q, aspect, {}), c.x, c.y, 1));
      }
      if (dead > 0 && !shot) shot = p.shot;
    }, 90, (s) => look(s));
    assert.ok(checked && shot && s.tackle);
    assert.ok(worst < 4, `jerk ${worst}`);
  }
});

test("replays are timed to contact and hold through the struggle", () => {
  for (const kind of ["sack", "complete", "scramble"]) {
    const { s, frames } = tackles(kind);
    const tk = s.tackle;
    const rp = createReplay(s, frames, { style: "fixed" });
    const A = rp.play, last = rp.shots.at(-1);
    assert.ok(Math.abs(A.hitT - tk.t0) < 0.05);
    if (kind === "sack") {
      assert.ok(Math.abs(A.keyT - tk.t0) < 0.05);
      assert.ok(Math.abs(last.beatInfo.key - tk.t0) < 0.05);
      assert.ok(last.t0 < tk.t0 - 0.5 && last.t1 >= A.end - 1e-6);
    }
    assert.ok(!(last.t1 > tk.t0 + 0.05 && last.t1 < A.end - 0.05), `${kind}: the last shot stops inside the struggle`);
    let beats = null, B = null;
    createReplay(s, frames, { whistle: true, aftermath: false, style: "fixed", edit: (t, a, kit) => { forwardEdit()(t, a, kit, { tail: 1.2 }); beats = kit.beats.slice(); B = a; } });
    assert.ok(beats.length > 0);
    for (const b of beats.slice(0, -1)) assert.ok(b.t1 <= B.hitT - 0.4 + 1e-6, `${kind}: a cut at ${b.t1}`);

    const play = T.readPlay(s, frames);
    assert.ok(Math.abs(play.met - tk.t0) < 0.05 && play.met < play.end);
    if (kind === "sack") {
      const cam = bakeHelmet(play, SHAPES[0]);
      assert.ok(Math.abs(cam.at(play.met).roll) > 0.04, "the helmet dips at contact");
      assert.ok(Math.abs(cam.at(Math.max(0, play.met - 1)).roll) < 0.01);
    }
    // Without a tackle record nothing changes.
    const bare = { ...s, physics: 1 };
    assert.equal("met" in T.readPlay(bare, frames), false);
    assert.equal(createReplay(bare, frames, { style: "fixed" }).play.hitT, undefined);
  }
});

test("First Person's watching cameras come to rest from contact", () => {
  const cams = [camera("helmet"), camera("sky")];
  const f = createFeel(), g = createFeel();
  const a = { ...v.createView(), snapped: false }, b = { ...v.createView(), mode: "sky", snapped: false };
  let seen = 0;
  const look = (s, dead = 0) => {
    for (const c of cams) {
      see(c.ctx, s);
      c.ctx.deadFor = dead;
      v.updateView(c.view, s, c.ctx, DT);
      v.cameraOf(c.view, 0, c.cam, c.ctx.aspect);
      assert.ok(finite(c.cam));
    }
    if (s.phase !== "air" && s.phase !== "yac") return;
    const ctx = cams[0].ctx, goal = { x: s.qb.x, y: s.qb.y, z: 1.8, yaw: DOWNFIELD, pitch: 0, fov: 60 };
    assert.equal(watch(f, a, s, ctx, goal, DT, false, KIT), true);
    assert.equal(chase(g, b, s, ctx, DT, false, KIT), true);
    assert.equal(!!f.stopped, !!s.tackle);
    if (!s.tackle) return;
    seen++;
    assert.equal(g.hx, s.tackle.spot.x);
    assert.equal(g.hy, s.tackle.spot.y);
    const c = s.byId[s.tackle.carrier];
    for (const cam of cams) {
      const p = onScreen(cam.cam, cam.ctx.aspect, c.x, c.y, 1);
      assert.ok(p.f > 0 && Math.abs(p.x) < 1 && Math.abs(p.y) < 1, `${cam.view.mode} holds the carrier`);
    }
    // A replay rewound to before contact is not in the struggle.
    assert.equal(F.struggleOf({ ...s, t: s.tackle.t0 - 0.1 }), null);
    assert.equal(M.struggleAt({ ...s, t: s.tackle.t0 - 0.1 }), null);
    const d = s.defense[0];
    assert.equal(holdOf({ ...s, tackle: { ...s.tackle, carrier: d.id } }).kind, "int");
  };
  tackles("complete", look, 30, (s) => look(s));
  assert.ok(seen > 0);
});

test("the helmet view goes down with the drawn body", () => {
  for (const kind of ["sack", "scramble"]) for (const falls of [false, true]) {
    const c = camera("helmet"), f = createFeel(), fv = { ...v.createView(), snapped: false };
    let seen = 0;
    tackles(kind, (s, dead) => {
      see(c.ctx, s);
      c.ctx.deadFor = dead;
      c.ctx.head = [0, 1, -0.5];
      const live = !!s.tackle && s.phase === "live";
      if (falls && s.tackle) c.ctx.eye[2] = 1.2;
      // Being told who has him is not going down.
      if (s.tackle) c.ctx.sacker = { head: [s.qb.x, s.qb.y + 1, 1.8], chest: [s.qb.x, s.qb.y + 1, 1.4] };
      v.updateView(c.view, s, c.ctx, DT);
      v.cameraOf(c.view, 0, c.cam, c.ctx.aspect);
      assert.ok(finite(c.cam));
      if (kind === "scramble" && s.tackle) assert.equal(fall(f, fv, s, c.ctx, { x: s.qb.x, y: s.qb.y, z: c.ctx.eye[2], yaw: DOWNFIELD, pitch: 0, fov: 66 }, DT, false, KIT), falls || !live);
      if (!live) return;
      seen++;
      // A body that stays up until the whistle keeps the view it had.
      assert.equal(shakePhase(s) === "down", falls);
      if (kind === "sack") assert.equal(c.view.sacked, falls);
      else if (falls) assert.ok(f.fall.time >= 0.55);
    }, 20, (s) => v.updateView(c.view, s, see(c.ctx, s), DT));
    assert.ok(seen > 0);
  }
});

test("a sack knocks once, whenever the page asks for it", () => {
  // The page may ask at the whistle or at contact; the body may go down
  // before the whistle or after it.
  for (const [asked, falls, when] of [["whistle", false, "dead"], ["whistle", true, "live"], ["contact", false, "live"], ["contact", true, "live"], ["both", true, "live"], ["both", false, "live"]]) {
    const f = createFeel(), view = { ...v.createView(), snapped: false }, ctx = camera().ctx;
    const knocks = [], blows = [];
    const h = createShake(() => ({ reset() {}, step(i) { for (const e of i.events) if (e.kind === "tackle") blows.push([i.s.phase, e.strength]); } }));
    let met = false;
    tackles("sack", (s, dead) => {
      see(ctx, s);
      if (s.tackle) {
        if (!met && asked !== "whistle") view.shake = 0.8;
        met = true;
        if (falls && s.t >= s.tackle.fallT) ctx.eye[2] = 1.2;
      }
      F.seeFall(s, ctx);
      if (dead === DT && asked !== "contact") view.shake = 1;
      feelBefore(f, view, s, ctx, { x: s.qb.x, y: s.qb.y, z: ctx.eye[2], yaw: DOWNFIELD, pitch: 0, fov: 66 }, DT, false, { ...KIT, aim: !s.tackle });
      if (f.joltT === 0) knocks.push([s.phase, f.jolt]);
      feelAfter(f, view, s, ctx, DT, false, KIT);
      ctx.shake = "full";
      stepShake(h, view, s, ctx, DT, false);
      view.shake *= Math.exp(-DT * 6);
    }, 10, (s) => { ctx.shake = "full"; stepShake(h, view, s, see(ctx, s), DT, false); });
    const once = [[when, asked === "whistle" ? 1 : 0.8]], what = `${asked}, falls early: ${falls}`;
    assert.deepEqual(knocks, once, what);
    // The body motion that stands in for it by default.
    assert.deepEqual(blows, [[when, when === "dead" ? 1 : once[0][1]]], what);
  }
});

test("the head turn meets a later fake without waiting for it", () => {
  let n = 0;
  for (const formation of ["gunDoubles", "aceTwins"]) for (const concept of ["drift", "paShot", "longDig"]) {
    const s = go(make(concept, { formation, auto: false, ...SNAP_OPTIONS, playerEyes: true }));
    if (!fakes(s) || s.physics !== 2) continue;
    const c = camera();
    const play = playOf(s, c.view, c.ctx, "full");
    const later = s.drop.fake - DROPS[s.dropKey].fake;
    if (!(later > 0)) continue;
    assert.ok(Math.abs(play.later - later) < 1e-9);
    const P = planTurn(play), Q = planTurn({ ...play, later: 0 });
    assert.ok(P.B.t0 >= Q.B.t0 - 1e-9);
    assert.ok(P.B.t0 - (P.A.t0 + P.A.T) <= Q.B.t0 - (Q.A.t0 + Q.A.T) + 0.05);
    assert.ok(P.end <= play.setTime, `${formation} ${concept}: home at ${P.end}`);
    n++;
  }
  assert.ok(n > 0);
});

test("the head turn and the lanes follow a fake the simulation lays out", () => {
  const qb = { id: "q", side: "O", pos: "QB", x: 20, y: 36, vx: 0, vy: 0 };
  const rb = { id: "r", side: "O", pos: "RB", role: "rb", x: 20, y: 31, vx: 0, vy: 0, home: { x: 20, y: 31 }, route: { pts: [{ x: 23, y: 45 }] } };
  const fb = { ...rb, id: "f", pos: "FB", role: "fb" };
  const s = { phase: "live", t: 0, los: 40, dir: 1, qb, qbStart: { x: 20, y: 39 }, dropTarget: { x: 20, y: 32 }, formation: "aceTwins", formDef: { qb: "center" }, dropKey: "paShot", drop: { fake: 1, setTime: 2.6 }, ball: { state: "held" }, offense: [qb, rb], defense: [], byRole: { rb }, byId: { q: qb, r: rb }, reads: [] };
  const both = (p) => { const side = passSide(s, p); assert.equal(sideFor(s, p, []), side); return side; };
  // Without one, or with one that can't be read, his route decides.
  assert.equal(both(rb), 1);
  for (const none of [null, {}, { side: 0, rb: "r" }, { side: NaN, rb: "r" }, { side: -1, rb: "other" }]) { s.playAction = none; assert.equal(both(rb), 1); }
  const laid = (more) => (s.playAction = { kind: "drop", side: -1, rb: "r", t: 1, go: 0.2, out: 1.1, then: "route", off: null, cross: false, qb: { x: 20, y: 36 }, at: { x: 19.1, y: 36 }, ...more });
  laid();
  assert.equal(both(rb), -1);
  assert.equal(both(fb), 1, "another back keeps his own side");
  assert.equal(playOf(s, camera().view, {}, "full").side, 1);
  // Crossing in front, he is met on the side he comes from.
  laid({ side: 1, cross: true });
  assert.equal(both(rb), -1);
  laid({ rb: null });
  assert.equal(passSide(s, null), -1);
  assert.equal(both(rb), 1);

  // He comes up through the mesh on the left, leaning right at first, and
  // then goes where `then` takes him.
  const drive = (turn, then) => {
    laid();
    const lanes = createLanes(), rows = [];
    let x = -0.2, y = -5, vx = 0, vy = 5;
    for (let i = 1; i <= 170; i++) {
      s.t = i * DT;
      if (s.t <= 1) { vx = s.t < 0.4 ? 1 : (-0.9 - x) / Math.max(DT, 1 - s.t + DT); vy = 5; }
      else [vx, vy] = then(s.t - 1, x, y);
      x += vx * DT; y += vy * DT;
      Object.assign(rb, { x: 20 + x, y: 36 + y, vx, vy });
      const it = { p: rb, x: rb.x, y: rb.y, pose: { kind: "run" } };
      lanes.update([it], s, { eyes: "q", dt: DT, frame: { eyes: "q", state: s, headTurn: turn ? { on: 1, yaw: 1, side: 1 } : undefined } });
      rows.push({ t: s.t, x, y, off: it.x - rb.x });
    }
    for (let i = 1; i < rows.length; i++) assert.ok(Math.abs(rows[i].off - rows[i - 1].off) < 0.11, "no jump");
    return rows;
  };
  for (const turn of [false, true]) {
    const on = drive(turn, () => [-1, 6]);
    assert.ok(on.every((r) => r.off <= 0), "held to the laid side");
    assert.ok(on[59].x + on[59].off < -1.2, `clear at the mesh (${on[59].x + on[59].off})`);
    // Back across after the fake: let go, and free to pass on the other side.
    const back = drive(turn, (u, x) => (u < 0.8 ? [3.5, -2] : x > 0.8 ? [-2, 4] : [0, 4]));
    assert.ok(back.every((r) => r.x < 1.2 || r.off > -0.3), "not dragged back across");
    assert.ok(back.some((r) => r.t > 1.8 && r.off > 0.2), "passes on the side he went to");
  }
});

test("plays on the earlier movement read nothing new", () => {
  // Whatever records a snap carries, only the measured movement's are read.
  const s = go(make("dagger"));
  assert.ok(eligible(s).some((r) => M.onRoute(r, s)));
  s.physics = 1;
  assert.equal(M.shiftOf(s), 0);
  assert.equal(M.dropPathAt(s, 0.5), null);
  assert.equal(F.dropPathAt(s, 0.5), null);
  for (const r of s.receivers) { assert.equal(M.onRoute(r, s), false); assert.equal(F.manAhead(s, r, 1), null); }
  s.tackle = { t0: 0, t1: 9, carrier: s.qb.id, by: s.defense[0].id, kind: "sack", spot: { x: 0, y: 0 } };
  F.seeFall(s, { eye: [0, 0, 1] });
  assert.equal(M.struggleAt(s), null);
  assert.equal(F.sacking(s), null);
  assert.notEqual(shakePhase(s), "down");
});
