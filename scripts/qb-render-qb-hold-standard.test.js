"use strict";

// How the quarterback holds the ball seen from his own helmet in the
// standard renderer (qb/js/gameday/helmet-hold.js, and what skinned.js,
// bodies.js and ball.js do with it).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { partsOf } = require("./qb-player-parts.js");

const qbDir = path.join(__dirname, "..", "qb");
const load = (file) => import(pathToFileURL(path.join(qbDir, file)).href);
const bytes = (file) => { const b = fs.readFileSync(path.join(qbDir, file)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };

const M = {};
const DT = 1 / 60, DEG = 180 / Math.PI;
test.before(async () => {
  const files = { H: "js/gameday/helmet-hold.js", S: "js/gameday/skinned.js", D: "js/gameday/bodies.js", B: "js/gameday/ball.js", Mo: "js/gameday/motion.js",
    T: "js/gameday/vendor/three.module.min.js", E: "js/sim/engine.js", K: "js/sim/knobs.js", O: "fp/js/options.js", V: "gfx/football/index.js", Tm: "js/render/teams.js", Sh: "fp/js/camera/shake.js",
    RT: "fp/js/camera/replay-tape.js", RH: "fp/js/camera/replay-helmet.js", TH: "fp/js/camera/teach-helmet.js" };
  await Promise.all(Object.entries(files).map(async ([k, f]) => (M[k] = await load(f))));
  M.CP = await import(pathToFileURL(path.join(__dirname, "qb-camera-plays.js")).href);
  const mat = () => new M.T.MeshBasicMaterial();
  M.model = M.S.parseModel(bytes("js/gameday/assets/player.bin"));
  M.sk = M.S.createSkinned({ model: M.model, capacity: 2, shadows: false, materials: { body: mat(), helmet: mat(), stripe: mat(), mask: mat() }, numbers: { material: mat(), version: 0, cell: () => [0, 0, 1, 1] } });
  M.bd = M.D.createBodies({ capacity: 2, numbers: false, shadows: false, materials: { body: mat(), helmet: mat(), stripe: mat(), mask: mat(), skin: mat(), shoe: mat() } });
  M.uni = M.Tm.uniform(M.Tm.TEAMS.BUF, true);
  M.ball = M.B.createBall((o) => new M.T.MeshStandardMaterial(o));
  M.cam = new M.T.PerspectiveCamera(66, 16 / 9, 0.06, 900);
});
test.after(() => M.ball && M.ball.dispose && M.ball.dispose());

const VIEWS = { desk: { fov: 66, aspect: 16 / 9 }, phone: { fov: 96, aspect: 390 / 844 }, square: { fov: 66, aspect: 4 / 3 }, wide: { fov: 78, aspect: 16 / 9 } };
function lensOf(name = "desk", yaw = 0) {
  const { fov, aspect } = VIEWS[name], p = 0.07, c = Math.cos(yaw), s = Math.sin(yaw);
  const view = { at: [0, 0, 1.8], f: [-s * Math.cos(p), c * Math.cos(p), -Math.sin(p)], r: [c, s, 0], u: [-s * Math.sin(p), c * Math.sin(p), Math.cos(p)], half: Math.tan(fov / 2 / DEG), aspect };
  return {
    windup: null, v: view,
    view(eye) { if (eye) view.at = eye; return view; },
    // Where a point is in the picture, -1..1 each way.
    screen(pt) { const d = M.V.sub(pt, view.at), z = M.V.dot(d, view.f); return [M.V.dot(d, view.r) / z / (view.half * aspect), M.V.dot(d, view.u) / z / view.half]; },
    local(pt) { const d = M.V.sub(pt, view.at); return [M.V.dot(d, view.r), M.V.dot(d, view.f), M.V.dot(d, view.u)]; },
    dir(d) { return [M.V.dot(d, view.r), M.V.dot(d, view.f), M.V.dot(d, view.u)]; },
  };
}
const dist = (a, b) => M.V.length(M.V.sub(a, b));
const inView = ([x, y]) => Math.abs(x) < 1 && Math.abs(y) < 1;
// The share of the ball's length inside the picture.
function shown(lens, b) {
  let n = 0;
  for (let i = 0; i <= 20; i++) if (inView(lens.screen(M.V.along(b.at, b.pose.nose, (i / 20 - 0.5) * b.size)))) n++;
  return n / 21;
}

function snapOf({ formation = "gunDoubles", concept = "verts", free = false, seed = 11 } = {}) {
  const s = M.E.createSnap({ seed, knobs: M.K.KNOBS, los: 35, ballX: 160 / 6, dir: 1, down: 1, togo: 10, formation, concept, kill: "drive", coverage: "cover3", ...M.O.SNAP_OPTIONS, playerEyes: false, auto: true, freeScramble: free });
  M.E.command(s, { type: "set" });
  M.E.command(s, { type: "snap" });
  return s;
}
const target = (s) => (s.reads && s.reads[0] ? s.reads[0].id : s.receivers[0].id);

let BODY = null;
function bodyOf(s) {
  if (BODY) return BODY;
  const hh = M.H.createHelmetHold(), mo = M.Mo.createMotion();
  const ctx = { state: s, eyes: s.qb.id, lead: 0, snap: true };
  const pose = mo.pose(s.qb, ctx, DT);
  const h = hh.begin(ctx, lensOf(), pose.kind);
  M.sk.update([{ p: s.qb, pose, uni: M.uni, near: true, headless: true, hold: { fit: (b) => { BODY = b; return h.fit(b); } } }], 1);
  return BODY;
}

// How much later this drop tops out than the one these moments were set
// on, in whole frames.
const later = (s) => (s.clock ? Math.round(s.clock.shift / DT) * DT : 0);
const clocks = {};
const by = (c = {}) => { const k = `${c.formation}|${c.concept}|${c.seed}`; return (clocks[k] ??= later(snapOf(c))); };
// How much later an RPO's mesh comes on the measured clock.
const laterMesh = (s) => (s.physics === 2 && s.drop.ride ? Math.round((s.drop.mesh - 0.65) / DT) * DT : 0);
// Holds him where he stands once his drop is over, through the small
// steps he would take in the pocket. Call after each step.
function keepStill(s) {
  let spot = null;
  return () => {
    if (!s.clock || s.t < s.clock.dropEnd) return;
    spot ??= { x: s.qb.x, y: s.qb.y };
    Object.assign(s.qb, spot, { vx: 0, vy: 0 });
  };
}
// A moment `dt` after the snap reaches his hands.
const caught = (dt, c = {}) => M.B.snapDuration(snapOf(c)) + dt;

// Plays a snap as the scene draws it. acts: [{ at, type, ... }] or
// { at, hold: true|false }. Returns a row a frame.
// `set`: its moments come after the top of the drop and move with it.
// `early`: a throw called before the snap arrives, followed until it has
// gone. `still`: without the small steps he takes in the pocket.
// `mesh`: its moments move with a later mesh, which a throw waits for.
function play({ acts = [], until = 3, view = "desk", yaw = 0, body = null, each = null, hide = 0, bob, set = false, early = false, still = false, mesh = false, ...call } = {}) {
  const s = snapOf(call);
  const late = set ? later(s) : mesh ? laterMesh(s) : 0;
  until += late;
  if (early) until = Math.max(until, s.clock.release + 0.6);
  if (mesh && late) until = Math.max(until, s.drop.ride + 1);
  const hh = M.H.createHelmetHold(), mo = M.Mo.createMotion(), lens = lensOf(view, yaw);
  lens.bob = bob;
  const todo = acts.map((a) => ({ ...a, at: a.at + late }));
  const rows = [];
  let steer = null;
  const hold = still ? keepStill(s) : null;
  for (let i = 0; s.t < until - 1e-6 && s.phase !== "dead"; i++) {
    for (const d of s.defense) d.down = 99;
    for (const a of todo) {
      if (a.done || s.t < a.at - 1e-6) continue;
      a.done = true;
      if (a.hold !== undefined) lens.windup = a.hold ? { id: target(s), lob: !!a.lob } : null;
      else if (a.type === "throw") { lens.windup = null; M.E.command(s, { type: "throw", id: a.id ? a.id(s) : target(s), throwType: a.throwType || "bullet" }); }
      else if (a.type === "move") steer = { type: "move", x: a.x, y: a.y, manual: true, pace: 1 };
      else M.E.command(s, a);
    }
    if (steer && i % 10 === 0 && s.phase === "live") M.E.command(s, steer);
    M.E.step(s, DT);
    if (s.phase === "dead") break;
    if (hold) hold();
    const ctx = { state: s, eyes: s.qb.id, lead: 0, snap: i === 0 };
    const pose = mo.pose(s.qb, ctx, DT);
    const eye = [s.qb.x, s.qb.y, 1.8];
    lens.v.at = eye;
    let h, info = null, item = { p: s.qb, pose, uni: M.uni, near: true, headless: true };
    const stand = s.t < hide ? hh.standIn(ctx, lens, M.uni) : null;
    if (stand) item = stand;
    h = item.hold = hh.begin(ctx, lens, item.pose.kind, { standIn: !!stand });
    if (body) {
      info = body.update([item], 1).get(s.qb.id);
      if (!stand) lens.v.at = info.eye;
    }
    else if (h) h.fit({ ...bodyOf(s), eye });
    const who = M.Mo.ballHolder(s);
    const grip = h && h.ball && who === s.qb && (s.ball.state === "held" || s.ball.state === "air") ? h.ball : null;
    const own = info ? info.ball : [s.qb.x + 0.1, s.qb.y + 0.4, 1.5];
    if (grip && !grip.own && grip.w < 1) grip.own = own;
    M.cam.position.set(...lens.v.at);
    const out = M.ball.update(s, grip ? grip.at : own, 1, M.cam, s.qb.facing, 0, 0, s.ball.state === "air" ? own : null, { qbHeld: who === s.qb, inEyes: who === s.qb, hold: grip });
    const q = M.ball.group.children[0].quaternion;
    const row = { t: s.t, tag: h ? h.tag : "", kind: pose.kind, state: s.ball.state, w: h ? h.w : 0, stand: !!stand,
      drawn: out && lens.local([out.x, out.y, out.z]), nose: lens.dir(new M.T.Vector3(0, 1, 0).applyQuaternion(q).toArray()), size: M.ball.group.children[0].scale.x };
    if (h && h.ball) Object.assign(row, { at: lens.local(h.ball.at), scr: lens.screen(h.ball.at), shown: shown(lens, h.ball),
      arms: h.arms.map((a) => ({ at: lens.local(a.at), wrist: lens.local(a.wrist), elbow: lens.local(a.elbow), sh: lens.local(a.sh), along: lens.dir(a.along), face: lens.dir(a.face), scr: lens.screen(a.at), on: a.on, reach: a.reach, drawn: a.drawn })) });
    rows.push(row);
    if (each) each({ s, h, lens, row, info, item, ctx, hh });
  }
  return { s, rows, lens, hh, mo, by: late };
}
const at = (P, t) => P.rows.reduce((a, b) => (Math.abs(b.t - t) < Math.abs(a.t - t) ? b : a));
const tags = (P) => P.rows.map((r) => r.tag).filter((t, i, a) => t !== a[i - 1]);

// The largest step a frame takes, in yards and degrees.
function worst(P, keep = () => true) {
  const w = { ball: 0, nose: 0, hand: 0, turn: 0, elbow: 0, size: 0, where: {} };
  const note = (k, v, r) => { if (v > w[k]) { w[k] = v; w.where[k] = `${r.t.toFixed(2)} ${r.tag}`; } };
  for (let i = 1; i < P.rows.length; i++) {
    const a = P.rows[i - 1], b = P.rows[i];
    if (!keep(b, a)) continue;
    if (a.drawn && b.drawn && a.state === "held" && b.state === "held") {
      note("ball", dist(a.drawn, b.drawn), b);
      note("nose", Math.acos(Math.min(1, Math.abs(M.V.dot(a.nose, b.nose)))) * DEG, b);
      note("size", Math.abs(b.size / a.size - 1), b);
    }
    if (!a.arms || !b.arms) continue;
    for (let k = 0; k < 2; k++) {
      note("hand", dist(a.arms[k].at, b.arms[k].at), b);
      note("elbow", dist(a.arms[k].elbow, b.arms[k].elbow), b);
      note("turn", Math.max(M.V.angleBetween(a.arms[k].along, b.arms[k].along), M.V.angleBetween(a.arms[k].face, b.arms[k].face)) * DEG, b);
    }
  }
  return w;
}

const CASES = {
  gun: { set: true, acts: [{ at: 1.6, hold: true }, { at: 1.9, type: "throw" }], until: 2.9 },
  tap: { set: true, acts: [{ at: 1.6, type: "throw", throwType: "lob" }], until: 2.2 },
  early: { early: true, acts: [{ at: 0.1, type: "throw" }], until: 1 },
  cancel: { set: true, still: true, acts: [{ at: 1.5, hold: true, lob: true }, { at: 1.8, hold: false }], until: 2.2 },
  uc: { set: true, formation: "ucDoubles", hide: 0.47, view: "wide", acts: [{ at: 2.1, type: "throw" }], until: 2.6 },
  ucearly: { early: true, formation: "ucDoubles", acts: [{ at: 0.05, type: "throw" }], until: 1.2 },
  fake: { formation: "ucDoubles", concept: "paBoot", until: 1.6 },
  fake2: { concept: "paShot", until: 1.6 },
  fake3: { formation: "gunTrips", concept: "paShot", until: 1.4 },
  fake4: { formation: "iPro", concept: "yankee", until: 1.5 },
  run: { set: true, acts: [{ at: 1.4, type: "escape", dir: 1 }, { at: 1.9, type: "run" }], until: 2.8 },
  runw: { set: true, acts: [{ at: 1.4, type: "escape", dir: -1 }, { at: 1.6, hold: true }, { at: 1.9, type: "run" }], until: 2.4 },
  free: { free: true, acts: [{ at: 1, type: "move", x: 1, y: 0 }, { at: 1.5, type: "move", x: 0, y: 1 }], until: 3.3 },
  freet: { free: true, acts: [{ at: 1, type: "move", x: -1, y: 0 }, { at: 2, type: "throw" }], until: 2.5 },
  rpo: { mesh: true, concept: "rpo", acts: [{ at: 0.4, type: "pull" }, { at: 1.3, type: "throw" }], until: 1.8 },
  rpot: { mesh: true, concept: "rpo", acts: [{ at: 0.45, type: "throw" }], until: 1 },
  zr: { concept: "zoneRead", acts: [{ at: 0.5, type: "keep" }], until: 1.4 },
  sh2: { formation: "gunTrey", concept: "shovel", acts: [{ at: 0.5, type: "pull" }, { at: 1.5, type: "throw", id: (s) => s.receivers.find((r) => r.routeKey !== "shovel").id }], until: 2 },
  away: { set: true, acts: [{ at: 1.6, type: "throwAway" }], until: 2.1 },
};
const memo = {};
const run = (k, view = "desk") => (memo[k + view] ||= play({ ...CASES[k], view }));
const holding = (r) => r.arms && r.tag !== "throw" && r.tag !== "out" && r.tag !== "snap" && r.t > 0.15;
const bendOf = (a) => M.V.angleBetween(M.V.unit(M.V.sub(a.wrist, a.elbow)), a.along) * DEG;

// The fingers of one hand on the ball: gap to the shell, place along it
// (-1 tail .. 1 nose) and degrees round from the laces.
function fingers(s, h, side) {
  const P = partsOf(M.sk, M.model, s.qb.id), b = h.ball, p = M.V.cross(b.pose.nose, b.pose.lace), o = {};
  for (const fn of ["index", "middle", "ring", "pinky", "thumb"]) o[fn] = [1, 2, 3, 4].map((j) => {
    const q = P.bone(`${fn}_0${j}${j === 4 ? "_leaf" : ""}_${side}`), d = M.V.sub(q, b.at);
    return { q, gap: h.gap(q), s: M.V.dot(d, b.pose.nose) / (b.size / 2), th: Math.atan2(M.V.dot(d, p), M.V.dot(d, b.pose.lace)) * DEG };
  });
  return o;
}
// One moment drawn on the modeled body.
function moment(c, t, look) {
  let got = null;
  play({ ...c, until: c.set ? t - by(c) : t, body: M.sk, each: (f) => { if (Math.abs(f.s.t - t) < DT / 2) got = look(f); } });
  assert.ok(got !== null, `reached ${t}`);
  return got;
}

test("only the view from the quarterback's own helmet in this renderer has the hold", () => {
  const s = snapOf();
  for (let i = 0; i < 60; i++) M.E.step(s, DT);
  const lens = lensOf(), hh = M.H.createHelmetHold(), ctx = { state: s, eyes: s.qb.id, lead: 0 };
  assert.ok(hh.begin(ctx, lens, "pocket"));
  assert.equal(hh.begin(ctx, null, "pocket"), null);
  assert.equal(hh.begin({ ...ctx, driven: true }, lens, "pocket"), null);
  assert.equal(hh.begin({ ...ctx, eyes: undefined }, lens, "pocket"), null);
  assert.equal(hh.begin({ ...ctx, eyes: s.receivers[0].id }, lens, "pocket"), null);
  assert.equal(hh.begin({ ...ctx, huddle: true }, lens, "pocket"), null);
  for (const f of ["helmet-hold.js", "helmet-gait.js"]) assert.doesNotMatch(fs.readFileSync(path.join(qbDir, "js/gameday", f), "utf8"), /Math\.random|\brng\b|defense/);
});

test("the eye, look and chest are where they were", () => {
  for (const body of [M.sk, M.bd]) {
    let n = 0;
    play({ ...CASES.gun, until: 2.1, body, each: ({ s, h, info, item }) => {
      if (!h || Math.round(s.t * 60) % 15) return;
      const keep = { eye: [...info.eye], look: [...info.look], chest: [...info.chest] };
      const bare = body.update([{ ...item, hold: null }], 1).get(s.qb.id);
      for (const k of Object.keys(keep)) assert.ok(dist(keep[k], bare[k]) < 1e-9, k);
      n++;
    } });
    assert.ok(n > 5);
  }
});

test("the carry stands nearly upright, tail up, laces away under the right fingers", () => {
  moment({ still: true }, 1.8 + by(), ({ s, h, lens, row }) => {
    assert.equal(row.tag, "pocket");
    const nose = lens.dir(h.ball.pose.nose), lace = lens.dir(h.ball.pose.lace);
    assert.ok(nose[2] < -0.9, "the end that leads in flight points down");
    assert.ok(M.V.dot(lace, M.V.unit(row.at)) > 0.4, "laces face away from the eye");
    assert.ok(row.scr[0] > 0.1 && row.scr[1] < -0.6, "right of center and low");
    assert.ok(row.shown > 0.7 && row.shown < 0.85, "about four fifths of it shows");
    const R = fingers(s, h, "r"), L = fingers(s, h, "l");
    assert.ok(R.middle[0].s < -0.2, "right hand on the upper half");
    assert.ok(L.middle[0].s > R.middle[0].s + 0.25, "left hand lower");
    assert.ok(L.pinky.every((f) => f.s < 0.8) && R.pinky.every((f) => f.s < 0.5), "neither cups the lower tip");
    for (const fn of ["ring", "pinky"]) assert.ok(R[fn][0].th > 10 && R[fn][3].th < 5, `${fn} crosses the laces`);
    assert.ok(R.index[3].s < R.pinky[3].s - 0.4, "index finger nearest the tail");
    for (const F of [R, L]) assert.ok(lens.local(F.thumb[3].q)[1] < row.at[1], "thumbs on the near side");
    assert.ok(L.middle[0].gap > R.middle[0].gap, "the guide hand is lighter");
    for (const F of [R, L]) for (const fn of ["index", "middle", "ring", "thumb"]) assert.ok(inView(lens.screen(F[fn][2].q)), `${fn} reads`);
    return true;
  });
});

test("fingers rest on the ball without sinking in, and the arms reach it", () => {
  const uc = { formation: "ucDoubles" };
  const looks = [[{}, caught(0)], [{}, 1.6 + by()], [{ set: true, acts: [{ at: 1.5, hold: true }] }, 1.8 + by()], [uc, caught(0.01, uc)], [CASES.run, 2.4 + by()], [{ view: "phone" }, 1.6 + by()], [{ ...CASES.run, view: "phone" }, 2.4 + by()]];
  for (const [c, t] of looks) moment(c, t, ({ s, h, row }) => {
    ["l", "r"].forEach((side, i) => {
      const a = row.arms[i];
      // (Upright, and tucked, the upper arm is laid out behind the forearm.)
      if (c.view !== "phone" && row.tag !== "run") assert.ok(a.drawn < 0.005 && dist(a.sh, a.wrist) < 0.92 * (dist(a.sh, a.elbow) + dist(a.elbow, a.wrist)), `${row.tag} ${side} reaches with the elbow bent`);
      assert.ok(bendOf(a) < 50, `${row.tag} ${side} wrist bends ${bendOf(a).toFixed(0)}`);
      if (a.on < 1) return;
      const F = fingers(s, h, side);
      let touching = 0;
      for (const [fn, js] of Object.entries(F)) {
        for (const j of js) assert.ok(j.gap > -0.004, `${row.tag} ${side} ${fn} sunk ${j.gap.toFixed(4)}`);
        if (js[3].gap < 0.02) touching++;
      }
      assert.ok(touching >= 3, `${row.tag} ${side}: ${touching} fingers on the ball`);
    });
    return true;
  });
});

test("the same grip carries from the pocket through the windup", () => {
  const seen = [];
  play({ set: true, acts: [{ at: 1.6, hold: true }], until: 1.9, each: ({ s, h, row }) => {
    if (s.t < 1.55 + by()) return;
    const b = h.ball, d = M.V.sub(h.arms[1].at, b.at), p = M.V.cross(b.pose.nose, b.pose.lace);
    seen.push({ row, g: [M.V.dot(d, b.pose.nose), M.V.dot(d, b.pose.lace), M.V.dot(d, p)] });
  } });
  for (const x of seen) assert.ok(dist(x.g, seen[0].g) < 1e-6);
  const first = seen[0].row, last = seen.at(-1).row;
  assert.equal(last.tag, "windup");
  assert.ok(last.scr[0] > first.scr[0] + 0.2 && last.scr[1] > first.scr[1] + 0.1, "back toward the throwing shoulder");
  assert.equal(last.arms[0].on, 0);
  const loading = seen.find((x) => x.row.scr[0] > first.scr[0] + 0.08);
  assert.equal(loading.row.arms[0].on, 1, "both hands start it back");
});

test("a cancelled hold comes back to the carry", () => {
  const P = run("cancel");
  assert.equal(at(P, 1.75 + P.by).tag, "windup");
  assert.equal(at(P, 2.15 + P.by).tag, "pocket");
  assert.ok(dist(at(P, 1.5 + P.by).at, at(P, 2.15 + P.by).at) < 0.005);
});

test("the shotgun catch and the under-center take differ", () => {
  const G = run("gun"), U = run("uc", "wide");
  assert.deepEqual(tags(G).slice(0, 4), ["snap", "catch", "drop", "pocket"]);
  assert.deepEqual(tags(U).slice(0, 3), ["take", "drop", "pocket"]);
  const T = M.B.snapDuration(G.s), T0 = M.B.snapDuration(U.s);
  const c = at(G, T), u = at(U, T0 + 0.01);
  assert.ok(at(G, (2 * T) / 3).arms.every((a) => a.on === 0), "open hands wait for the snap");
  assert.ok(c.arms.every((a) => a.on === 1 && a.along[2] > 0.2), "fingers up in the catch");
  assert.ok(at(G, T + M.H.HOLD.give).at[1] < c.at[1] - 0.04, "the catch gives");
  assert.ok(u.arms[1].face[2] < -0.3 && u.arms[1].at[2] > u.arms[0].at[2], "right hand on top under center");
  const seat = at(U, T0 + M.H.HOLD.seat);
  assert.ok(seat.scr[1] < u.scr[1] - 0.08 && seat.at[1] < u.at[1] - 0.05, "pulled down to the belly");
  // Drawn from the first frame while his body is hidden, and no jump after.
  assert.ok(U.rows[0].stand && U.rows[0].arms && dist(U.rows[0].drawn, U.rows[0].at) < 1e-9);
  assert.ok(worst(U, (r) => r.t > 0.4 && r.t < 0.6).ball < 0.02);
  const thumbs = moment({}, T, ({ s, h }) => [fingers(s, h, "l").thumb[3].q, fingers(s, h, "r").thumb[3].q, h.ball.size]);
  assert.ok(dist(thumbs[0], thumbs[1]) < thumbs[2] * 0.15, "thumbs together behind the ball");
});

test("set in the pocket the ball holds still, whichever way he turns", () => {
  const s = snapOf(), hh = M.H.createHelmetHold(), lens = lensOf(), mo = M.Mo.createMotion(), seen = [];
  const late = Math.round(later(s) / DT);
  const hold = keepStill(s);
  for (let i = 0; i < 150 + late; i++) {
    for (const d of s.defense) d.down = 99;
    if (i === 110 + late) M.E.command(s, { type: "look", id: s.receivers.at(-1).id });
    M.E.step(s, DT);
    hold();
    const ctx = { state: s, eyes: s.qb.id, lead: 0, snap: i === 0 }, pose = mo.pose(s.qb, ctx, DT);
    const h = hh.begin(ctx, lens, pose.kind);
    if (s.t < 1.75 + late * DT) { h.fit(bodyOf(s)); continue; }
    M.sk.update([{ p: s.qb, pose, uni: M.uni, near: true, headless: true, hold: h }], 1);
    seen.push(lens.local(h.ball.at));
  }
  for (const p of seen) assert.ok(dist(p, seen[0]) < 0.001);
});

test("scrambling keeps two hands on the ball and leans with the way he goes", () => {
  const go = (x, y) => play({ free: true, acts: [{ at: 1, type: "move", x, y }], until: 1.8 });
  const R = at(go(1, 0), 1.8), L = at(go(-1, 0), 1.8), B = at(go(0, -1), 1.8);
  for (const r of [R, L, B]) {
    assert.equal(r.tag, "scramble");
    assert.ok(r.arms.every((a) => a.on === 1));
    assert.ok(r.nose[2] < -0.85, "upright");
  }
  assert.ok(R.scr[0] > L.scr[0] + 0.1);
});

test("tucking or crossing the line eases into a one-handed carry in view", () => {
  for (const k of ["run", "free", "zr"]) {
    const P = run(k), rows = P.rows.filter((r) => r.tag === "run");
    assert.ok(rows.length > 20, k);
    const end = rows.at(-1);
    assert.equal(end.arms[0].on, 0);
    assert.equal(end.arms[1].on, 1);
    assert.ok(rows.every((r) => r.shown > 0.6));
    if (k !== "zr") assert.ok(rows[0].arms[0].on > 0.5, "no jump on the first frame");
  }
});

test("tucked, the fingers hook over the top tip and the forearm lies along the outside", () => {
  for (const view of ["desk", "phone"]) moment({ ...CASES.run, view }, 2.4 + by(), ({ s, h, lens, row }) => {
    const F = fingers(s, h, "r"), a = row.arms[1], axis = lens.dir(h.ball.pose.nose);
    const off = (v) => M.V.sub(v, axis.map((x) => x * M.V.dot(v, axis)));
    for (const fn of ["middle", "ring"]) {
      const [k, , j, tip] = F[fn].map((f) => M.V.sub(lens.local(f.q), row.at));
      assert.ok(F[fn][2].s < -0.9, `${view} ${fn} over the tip`);
      assert.ok(M.V.dot(off(k), off(tip)) < 0 && tip[0] < -0.02 && tip[2] < j[2] && F[fn][3].s > F[fn][2].s, `${view} ${fn} hooks down the far side`);
    }
    const fore = M.V.unit(M.V.sub(a.elbow, a.wrist));
    assert.ok(M.V.angleBetween(fore, axis) * DEG < 25, `${view} forearm along the ball`);
    assert.ok(a.wrist[0] > row.at[0] + 0.03, `${view} on its outside`);
    const gap = h.gap(M.V.mix(h.arms[1].wrist, h.arms[1].elbow, 0.25));
    assert.ok(gap > 0.01 && gap < 0.05, `${view} forearm ${gap.toFixed(3)} off the ball`);
    return true;
  });
});

test("the swing keeps toward the right edge", () => {
  for (const [view, least] of [["desk", 0.65], ["phone", 0.5]]) {
    const P = play({ set: true, view, acts: [{ at: 1.5, hold: true, lob: true }, { at: 1.8, type: "throw", throwType: "lob" }], until: 2.1 }), lag = M.Mo.releaseLag(P.s.ball);
    assert.equal(P.s.ball.type, "lob");
    const swing = P.rows.filter((r) => r.tag === "throw" && r.t - P.s.ball.releaseT <= lag + 1e-6);
    for (const r of swing.slice(swing.length >> 1)) assert.ok(r.scr[0] > least && inView(r.scr), `${view} ${r.scr[0].toFixed(2)}`);
  }
});

test("the ball leaves the hand inside the picture and the hands then go", () => {
  for (const view of ["desk", "phone"]) {
    const P = run("gun", view), lag = M.Mo.releaseLag(P.s.ball), t0 = P.s.ball.releaseT;
    const swing = P.rows.filter((r) => r.tag === "throw" && r.t - t0 < lag);
    assert.ok(swing.length >= 4);
    for (const r of swing) assert.ok(dist(r.drawn, r.at) < 1e-6 && inView(r.scr));
    const i = P.rows.indexOf(swing.at(-1)), out = P.rows[i + 1];
    assert.ok(out.nose[1] > 0.5 && M.V.angleBetween(out.nose, swing.at(-1).nose) * DEG < 30, "nose first");
    const gone = at(P, t0 + lag + M.H.HOLD.away - 0.02);
    assert.ok(gone.arms.every((a) => !inView(a.scr) || a.at[1] < 0));
    assert.equal(P.rows.at(-1).tag, "");
  }
});

test("every phase shows the ball and moves without pops", () => {
  for (const view of ["desk", "phone", "square"]) for (const k of Object.keys(CASES)) {
    const P = run(k, view), name = `${k} ${view}`, { fov, aspect } = VIEWS[view], half = Math.tan(fov / 2 / DEG);
    for (const r of P.rows) {
      if (!r.arms) continue;
      assert.ok([...r.at, ...r.arms.flatMap((a) => [...a.at, ...a.elbow, ...a.face])].every(Number.isFinite), name);
      if (!holding(r)) continue;
      assert.ok(r.shown >= 0.6, `${name} ${r.t.toFixed(2)} shows ${r.shown}`);
      assert.ok(r.scr[1] < -0.3, `${name} keeps the middle clear`);
      for (const a of r.arms) {
        // (Upright, the upper arm hangs behind the forearm, out of sight.)
        if (view === "phone") assert.ok(a.sh[1] <= 0 || !inView([a.sh[0] / a.sh[1] / (half * aspect), a.sh[2] / a.sh[1] / half]), `${name} ${r.t.toFixed(2)} shows a shoulder`);
        else assert.ok(a.drawn < 0.01, `${name} ${r.t.toFixed(2)} reach`);
        if (inView(a.scr)) assert.ok(bendOf(a) < 55, `${name} ${r.t.toFixed(2)} wrist ${bendOf(a).toFixed(0)}`);
      }
    }
    const w = worst(P, (r, a) => holding(r) && holding(a) && r.t > Math.max(0.3, M.B.snapDuration(P.s)) + 0.01);
    const say = (n) => `${name} ${n} ${w[n].toFixed(3)} at ${w.where[n]}`;
    assert.ok(w.ball < 0.06, say("ball"));
    assert.ok(w.nose < 18, say("nose"));
    assert.ok(w.hand < 0.06, say("hand"));
    assert.ok(w.turn < 20, say("turn"));
    const t = worst(P, (r) => r.tag === "throw");
    assert.ok(t.hand < 0.16 && t.turn < 40, `${name} throw ${t.hand.toFixed(3)} ${t.turn.toFixed(0)}`);
  }
});

test("on an upright phone the hold stays clear of the joystick", () => {
  // The stick fills the lower left, left of -0.3 across and below -0.55.
  for (const k of ["gun", "uc", "freet", "fake2"]) for (const r of run(k, "phone").rows) {
    if (!holding(r) || r.t < 0.7) continue;
    for (const [x, y] of [r.scr, r.arms[0].scr]) assert.ok(x > -0.3 || y > -0.55, `${k} ${r.t.toFixed(2)} at ${x.toFixed(2)},${y.toFixed(2)}`);
  }
});

test("on an upright phone the forearms keep a natural length and end out of view", () => {
  const ratio = (a) => dist(a.wrist, a.elbow) / dist(a.at, a.wrist);
  assert.ok(ratio(at(run("gun", "phone"), 1.5).arms[1]) < 2.6, "hardly stretched");
  for (const k of ["gun", "uc", "fake2", "free", "freet", "run"]) {
    const P = run(k, "phone"), { fov, aspect } = VIEWS.phone, half = Math.tan(fov / 2 / DEG);
    for (const r of P.rows) {
      if (!holding(r)) continue;
      for (const a of r.arms) {
        const e = a.elbow;
        assert.ok(e[1] <= 0 || !inView([e[0] / e[1] / (half * aspect), e[2] / e[1] / half]), `${k} ${r.t.toFixed(2)} shows an elbow`);
      }
    }
    for (const r of P.rows) if (r.tag === "throw") assert.ok(bendOf(r.arms[1]) < 55, `${k} ${r.t.toFixed(2)} throwing wrist ${bendOf(r.arms[1]).toFixed(0)}`);
  }
});

test("handoffs, the mesh and shovels keep his own arms", () => {
  const shovel = (s) => s.receivers.find((r) => r.routeKey === "shovel").id;
  assert.deepEqual(tags(play({ concept: "zoneRun", until: 1.5 })), [""]);
  assert.deepEqual(tags(play({ concept: "rpo", acts: [{ at: 0.4, type: "give" }], until: 1.5 })), [""]);
  const F = play({ formation: "gunTrey", concept: "shovel", acts: [{ at: 0.5, type: "throw", id: shovel }], until: 1.5 });
  assert.ok(F.s.throwInfo);
  assert.deepEqual(tags(F), [""]);
  const R = run("rpo");
  assert.equal(at(R, 0.5 + R.by).tag, "");
  assert.ok(R.rows.some((r) => r.w > 0.2 && r.w < 0.8) && at(R, 1.1 + R.by).w === 1);
  // On the body too, the ball comes over from his own hands.
  const B = play({ ...CASES.rpo, until: 1, body: M.sk });
  assert.ok(worst(B, (r) => r.t > 0.6 + B.by).ball < 0.08);
  // Thrown straight out of the mesh, the ball is in the hand by the time
  // the swing shows.
  const Q = run("rpot"), lag = M.Mo.releaseLag(Q.s.ball);
  // (On the measured clock the throw waits for the ride.)
  if (Q.by) assert.ok(Q.rows.every((r) => r.t >= Q.s.drop.mesh - 1e-6 || (r.tag === "" && r.kind === "ride")), "he rides it out first");
  const up = Q.rows.filter((r) => r.tag === "throw" && r.t - Q.s.ball.releaseT > 0.6 * lag && r.t - Q.s.ball.releaseT < lag);
  assert.ok(up.length && up.every((r) => r.w === 1 && dist(r.drawn, r.at) < 1e-6));
});

test("pause and slow motion", () => {
  const s = snapOf(), hh = M.H.createHelmetHold(), lens = lensOf();
  for (let i = 0; i < 50; i++) M.E.step(s, DT);
  const body = { ...bodyOf(s), eye: [s.qb.x, s.qb.y, 1.8] };
  const draw = (H, o = {}) => { const h = H.begin({ state: s, eyes: s.qb.id, lead: 0, ...o }, lens, "pocket"); h.fit(body); return [...h.ball.at]; };
  lens.windup = { id: target(s) };
  draw(hh);
  M.E.step(s, DT);
  const a = draw(hh);
  assert.ok(dist(a, draw(hh)) < 1e-12, "paused");
  const b = draw(hh, { lead: DT / 4 });
  assert.ok(dist(a, b) > 0 && dist(a, b) < 0.02, "between steps");
});

test("helmet replays and the teach tape hide his body and show no hold", () => {
  for (const formation of ["ucDoubles", "gunDoubles"]) {
    const s = snapOf({ formation }), frames = [], lens = lensOf();
    for (let i = 0; i < 1500 && s.phase !== "dead"; i++) {
      if (i === 80) M.E.command(s, { type: "throw", id: target(s), throwType: "bullet" });
      M.E.step(s, DT);
      M.CP.record(s, frames);
      if (i === 10) {
        lens.v.at = [s.qb.x, s.qb.y, 1.8];
        const live = M.H.createHelmetHold().standIn({ state: s, eyes: s.qb.id, lead: 0 }, lens, M.uni);
        assert.equal(!!live, formation === "ucDoubles", "live, arms stand in for a hidden body under center");
      }
    }
    assert.ok(s.throwInfo && s.phase === "dead");
    const filmed = M.RT.readPlay(s, frames), shape = M.CP.SHAPES[0];
    for (const cam of [M.RH.bakeHelmet(filmed, shape), M.TH.bakeTeachHelmet(filmed, [], shape)]) {
      const hh = M.H.createHelmetHold();
      for (let i = 0; i * DT < s.throwInfo.t + 0.5; i += 3) {
        const t = i * DT, c = cam.at(t), hide = cam.hide(t, new Set());
        assert.ok(hide.has(s.qb.id), `${formation} ${t.toFixed(2)} hides his body`);
        lens.v.at = [c.x, c.y, c.z];
        const m = M.Mo.momentOf(s, { step: i, phase: t < s.throwInfo.t ? "live" : "air" });
        // As the scene does with a hidden body: arms alone, or none.
        for (const ctx of [{ state: m, replay: true }, { state: m }, { state: Object.assign(Object.create(m), { tape: false }), replay: true }])
          assert.equal(hh.standIn({ eyes: s.qb.id, lead: 0, ...ctx }, lens, M.uni), null, `${formation} ${t.toFixed(2)}`);
      }
    }
  }
});

// A play those cameras cannot film is replayed from the live camera, with
// his body drawn. The same snap played back off the tape, up to `until`.
function replayed(P, until) {
  const s = P.s, hh = M.H.createHelmetHold(), lens = lensOf(), body = { ...bodyOf(s), eye: [0, 0, 1.8] };
  return { s, rows: P.rows.filter((r) => r.t <= until).map((r) => {
    const m = M.Mo.momentOf(s, { step: Math.round(r.t / DT) - 1, phase: r.state === "air" ? "air" : "live" });
    const h = hh.begin({ state: m, eyes: s.qb.id, lead: 0, replay: true }, lens, r.kind);
    h.fit(body);
    return { t: r.t, tag: h.tag, state: r.state, drawn: lens.local(h.ball.at), at: lens.local(h.ball.at), nose: lens.dir(h.ball.pose.nose), size: h.ball.size,
      arms: h.arms.map((a) => ({ at: lens.local(a.at), elbow: lens.local(a.elbow), along: lens.dir(a.along), face: lens.dir(a.face) })) };
  }) };
}

test("a replay that keeps his body draws a moment the same however it is reached", () => {
  const s = snapOf(), lens = lensOf();
  for (let i = 0; i < 50; i++) M.E.step(s, DT);
  const body = { ...bodyOf(s), eye: [s.qb.x, s.qb.y, 1.8] };
  const draw = (H, state) => { const h = H.begin({ state, eyes: s.qb.id, lead: 0, replay: true }, lens, "pocket"); h.fit(body); return [...h.ball.at]; };
  M.E.command(s, { type: "throw", id: target(s), throwType: "bullet" });
  while (s.phase === "live") M.E.step(s, DT);
  const tape = (t, phase) => M.Mo.momentOf(s, { step: Math.round(t / DT) - 1, phase });
  const one = M.H.createHelmetHold(), two = M.H.createHelmetHold();
  const late = tape(s.t + 0.05, "air"), early = tape(0.5, "live");
  const x = draw(one, late);
  draw(two, early);
  assert.ok(dist(x, draw(two, late)) < 1e-9, "the same however it is reached");
  assert.ok(dist(draw(one, early), draw(two, early)) < 1e-9, "scrubbed back");
});

test("a replay that keeps his body winds an early throw up from the catch, as it did live", () => {
  for (const k of ["early", "ucearly"]) {
    const P = run(k), ti = P.s.throwInfo, R = replayed(P, ti.t + 0.15);
    assert.ok(ti.commandT < M.B.snapDuration(P.s) && ti.t > M.B.snapDuration(P.s));
    const i = R.rows.findIndex((r) => r.tag === "windup");
    assert.ok(i > 0);
    assert.ok(dist(R.rows[i - 1].at, R.rows[i].at) < 0.02, `${k} starts from the catch`);
    R.rows.forEach((r, j) => assert.ok(dist(r.at, P.rows[j].at) < 0.06, `${k} ${r.t.toFixed(2)} is ${dist(r.at, P.rows[j].at).toFixed(3)} off`));
    const w = worst(R, (r, a) => r.tag === "windup" || (r.tag === "throw" && a.tag === "windup"));
    assert.ok(w.hand < 0.06 && w.turn < 20, `${k} ${w.hand.toFixed(3)} ${w.turn.toFixed(0)}`);
  }
});

test("a replay that keeps his body winds a queued lob up as a lob", () => {
  const last = (throwType) => {
    const P = play({ early: true, formation: "ucDoubles", acts: [{ at: 0.05, type: "throw", throwType }], until: 0.8 }), R = replayed(P, P.s.throwInfo.t + 0.1);
    const i = R.rows.findIndex((r) => r.tag === "throw");
    assert.equal(R.rows[i - 1].tag, "windup");
    assert.ok(dist(R.rows[i - 1].at, R.rows[i].at) < 0.005, `${throwType} goes on from the windup`);
    assert.ok(dist(R.rows[i - 1].at, P.rows[i - 1].at) < 0.01);
    return R.rows[i - 1].at[2];
  };
  assert.ok(last("lob") > last("bullet") + 0.015);
});

test("leaving the helmet view mid-throw gives back the plain flight", () => {
  const flight = (held, leave) => {
    const s = snapOf(), hh = M.H.createHelmetHold(), lens = lensOf(), ball = M.B.createBall((o) => new M.T.MeshStandardMaterial(o)), body = bodyOf(s), out = [];
    const late = Math.round(later(s) / DT);
    for (let i = 0; i < 200 + late; i++) {
      for (const d of s.defense) d.down = 99;
      if (i === 90 + late) M.E.command(s, { type: "throw", id: target(s), throwType: "lob" });
      M.E.step(s, DT);
      const air = s.ball.state === "air", since = air ? s.t - s.ball.releaseT : -1, inside = since < leave;
      const eye = [s.qb.x, s.qb.y, 1.8], own = [s.qb.x + 0.2, s.qb.y + 0.2, 1.9];
      const h = held && inside ? hh.begin({ state: s, eyes: s.qb.id, lead: 0 }, lens, "pocket") : null;
      if (h) h.fit({ ...body, eye });
      const grip = h && h.ball, hand = grip ? grip.at : own;
      M.cam.position.set(...(inside ? eye : [s.qb.x, s.qb.y - 12, 12]));
      const o = ball.update(s, hand, 1, M.cam, s.qb.facing, 0, 0, air ? hand : null, { qbHeld: true, inEyes: inside, hold: grip });
      if (air) out.push({ since, inside, held: !!grip, at: [o.x, o.y, o.z], size: ball.group.children[0].scale.x });
      if (since > 1.2) break;
    }
    if (ball.dispose) ball.dispose();
    return out;
  };
  for (const leave of [0.05, 0.3]) {
    const plain = flight(false, leave), mine = flight(true, leave);
    assert.ok(dist(plain[0].at, mine[0].at) > 0.1);
    mine.forEach((r, i) => {
      if (r.inside) return;
      assert.ok(dist(r.at, plain[i].at) < 0.01, `${r.since.toFixed(2)} is ${dist(r.at, plain[i].at).toFixed(3)} off`);
      assert.ok(Math.abs(r.size - plain[i].size) < 0.002, `${r.since.toFixed(2)} size ${r.size.toFixed(3)}`);
    });
  }
  // Staying in it, the flight carries on after the arms have gone.
  const stay = flight(true, 99), i = stay.findIndex((r) => !r.held);
  assert.ok(i > 1 && dist(stay[i].at, stay[i - 1].at) < 1.5 * dist(stay[i - 1].at, stay[i - 2].at));
});

test("at low quality his own arms keep the detailed body; the drawn bodies hold it too", () => {
  moment({}, 1, ({ s, h, item }) => {
    // A fresh set of bodies, with none to spare this frame.
    const mat = () => new M.T.MeshBasicMaterial();
    const low = M.S.createSkinned({ model: M.model, capacity: 2, shadows: false, materials: { body: mat(), helmet: mat(), stripe: mat(), mask: mat() }, numbers: { material: mat(), version: 0, cell: () => [0, 0, 1, 1] } });
    const other = { ...item, p: s.receivers[0], headless: false, hold: null, near: false };
    const info = low.update([{ ...item, near: false, spare: true }, other], 1, 0).get(s.qb.id);
    assert.ok(dist(info.ball, h.ball.at) < 1e-9);
    const P = partsOf(low, M.model, s.qb.id);
    assert.ok(P.shows.whole && !P.shows.far && !P.shows.number);
    assert.ok(partsOf(low, M.model, other.p.id).shows.far, "everyone else keeps the far copy");
    assert.ok(dist(P.bone("hand_r"), h.arms[1].wrist) < 1e-3);
    const faces = P.whole.geometry.index.count;
    assert.ok(faces > 3000 && faces < M.model.index.length / 2, "only his arms are drawn");
    const i = M.model.head.bones.findIndex((b) => b.name === "pelvis"), [x, y, z] = M.model.head.bones[i].p;
    const m = P.whole.skeleton.boneMatrices.subarray(i * 16, i * 16 + 16);
    assert.ok(dist([m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]], h.under) < 1e-3, "its trunk is out of the view");
    low.update([{ ...item, hold: null }], 1);
    assert.equal(P.whole.geometry.index.count, M.model.index.length, "and the whole of him again after");
    const d = M.bd.update([item], 1).get(s.qb.id);
    assert.ok(dist(d.hands[1], h.arms[1].wrist) < 1e-9 && dist(d.ball, h.ball.at) < 1e-9);
    return true;
  });
});

test("a play fake tips the ball out and brings it back; looking down shows more of it", () => {
  // (A fake the simulation lays out itself may come later than 0.95 s.)
  const f = snapOf(CASES.fake4), late = f.playAction ? Math.max(0, f.drop.fake - 0.95) : 0;
  const P = late ? play({ ...CASES.fake4, until: CASES.fake4.until + late }) : run("fake4"), out = at(P, 0.8 + late), back = at(P, 1.45 + late);
  assert.equal(out.tag, "fake");
  assert.ok(out.nose[1] > back.nose[1] + 0.3 && out.arms.every((a) => a.on === 1));
  const s = snapOf(), lens = lensOf();
  for (let i = 0; i < 110; i++) M.E.step(s, DT);
  const seen = (p) => {
    Object.assign(lens.v, { f: [0, Math.cos(p), -Math.sin(p)], u: [0, Math.sin(p), Math.cos(p)] });
    const h = M.H.createHelmetHold().begin({ state: s, eyes: s.qb.id, lead: 0 }, lens, "pocket");
    h.fit({ ...bodyOf(s), eye: [0, 0, 1.8] });
    return lens.screen(h.ball.at)[1];
  };
  assert.ok(Math.abs(seen(0.15) - seen(0.07)) < 1e-9, "small nods leave it be");
  assert.ok(seen(0.35) > seen(0.07) + 0.1 && seen(0.35) < -0.5);
});

test("the bob keeps time with the camera's shake", () => {
  for (const concept of ["verts", "drive"]) {
    const s = M.E.createSnap({ seed: 11, knobs: M.K.KNOBS, los: 35, ballX: 160 / 6, dir: 1, down: 1, togo: 10, formation: "gunDoubles", concept, kill: "drive", coverage: "cover3", ...M.O.SNAP_OPTIONS, playerEyes: false, auto: true, freeScramble: true });
    M.E.command(s, { type: "set" });
    const shake = M.Sh.createShake(), view = { mode: "helmet", yaw: Math.PI / 2, pitch: -0.07, z: 1.8, fov: 66 }, ctx = { shake: "full" };
    const hh = M.H.createHelmetHold(), lens = lensOf(), body = { ...bodyOf(snapOf()), eye: [0, 0, 1.8] };
    for (let i = 0; i < 5; i++) {
      M.Sh.stepShake(shake, view, s, ctx, DT, i === 0);
      hh.begin({ state: s, eyes: s.qb.id, lead: 0 }, lens, "");
    }
    M.E.command(s, { type: "snap" });
    const ball = [], head = [];
    for (let i = 0; i < 220; i++) {
      for (const d of s.defense) d.down = 99;
      if (i >= 60 && i % 10 === 0) M.E.command(s, { type: "move", x: 1, y: 0, manual: true, pace: 1 });
      M.E.step(s, DT);
      M.Sh.stepShake(shake, view, s, ctx, DT, false);
      const h = hh.begin({ state: s, eyes: s.qb.id, lead: 0 }, lens, "pocket");
      h.fit(body);
      if (i > 100) { ball.push(lens.screen(h.ball.at)[1]); head.push(-shake.raw.pitch); }
    }
    // (The ball rises as the head dips.) Each less its drift over a third
    // of a second.
    const quick = (x) => x.map((v, i) => { const w = x.slice(Math.max(0, i - 8), i + 9); return v - w.reduce((a, b) => a + b, 0) / w.length; });
    const a = quick(ball), b = quick(head), sum = (f) => a.reduce((t, v, i) => t + f(v, b[i]), 0);
    const r = sum((u, v) => u * v) / Math.sqrt(sum((u) => u * u) * sum((u, v) => v * v));
    assert.ok(r > 0.8, `${concept} correlation ${r.toFixed(2)}`);
  }
});

test("a throw that goes after all while he tucks it starts from the tuck", () => {
  for (const view of ["desk", "phone"]) for (const after of [0.05, 0.15, 0.4]) {
    const P = play({ set: true, view, acts: [{ at: 1.6, hold: true }, { at: 1.75, type: "run" }, { at: 1.75 + after, type: "throw" }], until: 2.6 });
    const i = P.rows.findIndex((r) => r.tag === "throw"), a = P.rows[i - 1], b = P.rows[i], name = `${view} ${after}`;
    assert.equal(a.tag, "run");
    assert.ok(dist(a.at, b.at) < 0.01 && dist(a.drawn, b.drawn) < 0.01, `${name} ball`);
    for (const k of [0, 1]) assert.ok(dist(a.arms[k].at, b.arms[k].at) < 0.01 && M.V.angleBetween(a.arms[k].along, b.arms[k].along) * DEG < 3, `${name} hand ${k}`);
    const w = worst(P, (r) => r.tag === "throw");
    assert.ok(w.hand < 0.16 && w.turn < 45, `${name} ${w.hand.toFixed(3)} ${w.turn.toFixed(0)}`);
    assert.ok(P.rows.filter((r) => r.tag === "throw" && r.t - P.s.ball.releaseT < M.Mo.releaseLag(P.s.ball)).every((r) => dist(r.drawn, r.at) < 1e-6));
  }
});

test("coming back from the film view, the ball is in his grip at once", () => {
  for (const away of [4, 40]) {
    const s = snapOf(), hh = M.H.createHelmetHold(), lens = lensOf(), ball = M.B.createBall((o) => new M.T.MeshStandardMaterial(o)), body = bodyOf(s);
    for (let i = 0; i < 100 + away + 12; i++) {
      for (const d of s.defense) d.down = 99;
      M.E.step(s, DT);
      const inside = i < 100 || i >= 100 + away, eye = [s.qb.x, s.qb.y, 1.8];
      const h = hh.begin({ state: s, eyes: s.qb.id, lead: 0 }, inside ? lens : null, "pocket");
      if (h) h.fit({ ...body, eye });
      M.cam.position.set(...(inside ? eye : [s.qb.x, s.qb.y - 12, 12]));
      ball.update(s, h ? h.ball.at : [s.qb.x, s.qb.y + 0.4, 1.4], 1, M.cam, s.qb.facing, 0, 0, null, { qbHeld: true, inEyes: inside, hold: h && h.ball });
      if (i < 100 + away) continue;
      const nose = new M.T.Vector3(0, 1, 0).applyQuaternion(ball.group.children[0].quaternion).toArray();
      assert.ok(Math.abs(M.V.dot(nose, h.ball.pose.nose)) > 0.9999, `frame ${i - 100 - away} after ${away} away`);
    }
    if (ball.dispose) ball.dispose();
  }
});

test("at the whistle on a run the hold is lowered out of view over 0.2 s", () => {
  const ended = (view) => {
    const P = play({ set: true, view, acts: [{ at: 1.2, type: "run" }], until: 2.2 });
    Object.assign(P.s, { phase: "dead", result: { kind: "scramble", yards: 2, t: P.s.t } });
    return P;
  };
  for (const view of ["desk", "phone", "wide"]) {
    const { s, rows, lens, hh, mo } = ended(view), last = rows.at(-1), eye = [s.qb.x, s.qb.y, 1.8];
    assert.equal(last.tag, "run");
    const ctx = (deadFor) => ({ state: s, eyes: s.qb.id, lead: 0, deadFor });
    let was = last.at;
    const seen = [];
    for (let i = 0; i * DT < M.H.HOLD.lower - 1e-6; i++) {
      const h = hh.begin(ctx(i * DT), lens, "down");
      assert.equal(h.tag, "lower");
      if (i === 3) {
        // His arms alone are drawn; his hidden body is reported as before.
        const item = { p: s.qb, pose: mo.pose(s.qb, ctx(i * DT), DT), uni: M.uni, near: true, headless: true, hideBody: true };
        const bare = { ...M.sk.update([item], 1).get(s.qb.id) }, bones = Array.from(partsOf(M.sk, M.model, s.qb.id).matrices);
        assert.ok(!partsOf(M.sk, M.model, s.qb.id).shows.whole);
        const info = M.sk.update([{ ...item, hold: h }], 1).get(s.qb.id), P = partsOf(M.sk, M.model, s.qb.id);
        assert.ok(P.shows.whole && !P.shows.far && P.whole.geometry.index.count < M.model.index.length / 2);
        assert.deepEqual(Array.from(P.matrices), bones);
        for (const k of ["eye", "look", "chest", "ball"]) assert.ok(dist(info[k], bare[k]) < 1e-9, k);
        M.sk.update([item], 1);
        assert.ok(!partsOf(M.sk, M.model, s.qb.id).shows.whole);
      }
      h.fit({ ...bodyOf(s), eye });
      const o = M.ball.update(s, h.ball.at, 1, M.cam, s.qb.facing, 0, i * DT, null, { qbHeld: true, inEyes: true, hold: h.ball });
      assert.ok(o && dist([o.x, o.y, o.z], h.ball.at) < 1e-9, "the ball stays in the hand");
      const now = lens.local(h.ball.at);
      if (i === 0) assert.ok(dist(now, was) < 1e-9, "starts where it was");
      else assert.ok(now[2] < was[2] && was[2] - now[2] < 0.08, `${view} step ${i}`);
      was = now;
      seen.push(shown(lens, h.ball));
      if ((i + 1) * DT > M.H.HOLD.lower - 1e-6) for (const a of h.arms) for (const p of [a.at, a.wrist, a.elbow]) assert.ok(lens.local(p)[1] <= 0 || lens.screen(p)[1] < -1, `${view} arm left in view`);
    }
    assert.ok(seen[0] > 0.6 && seen[4] > 0 && seen.at(-1) === 0, `${view} ${seen.map((v) => v.toFixed(1))}`);
    assert.equal(hh.begin(ctx(M.H.HOLD.lower), lens, "down"), null);
    assert.equal(hh.begin(ctx(0.1), lens, "down"), null, "and stays gone");
    assert.equal(M.ball.update(s, eye, 1, M.cam, s.qb.facing, 0, 0.2, null, { qbHeld: true, inEyes: true, hold: null }), null);
  }
  // Not across a cut, in a replay, or with nothing held before.
  const A = ended("desk"), ctx = { state: A.s, eyes: A.s.qb.id, lead: 0, deadFor: 0 };
  assert.equal(M.H.createHelmetHold().begin(ctx, A.lens, "down"), null);
  assert.equal(A.hh.begin(ctx, A.lens, "down", { cut: true }), null);
  const B = ended("desk");
  assert.equal(B.hh.begin({ ...ctx, state: B.s, replay: true }, B.lens, "carry"), null);
});

test("the bob with his steps scales with the camera shake setting", () => {
  const c = { free: true, acts: [{ at: 1, type: "move", x: 1, y: 0 }, { at: 2, type: "throw" }], until: 2.3 };
  const [full, one, some, none] = [undefined, 1, 0.45, 0].map((bob) => play({ ...c, bob }).rows);
  let most = 0;
  full.forEach((r, i) => {
    assert.ok(dist(r.at, one[i].at) === 0, "full unless told");
    if (r.tag !== "scramble") return;
    const d = dist(r.at, none[i].at);
    most = Math.max(most, d);
    assert.ok(Math.abs(dist(some[i].at, none[i].at) - 0.45 * d) < 1e-6);
  });
  assert.ok(most > 0.005 && most < 0.03, `bob ${most}`);
  const i = none.findIndex((r) => r.tag === "throw");
  assert.ok(dist(none[i - 1].at, none[i].at) < 0.01, "the swing starts from the steadied carry");
  const src = fs.readFileSync(path.join(qbDir, "js/gameday/world.js"), "utf8");
  assert.match(src, /lens\.bob = Number\.isFinite\(frame\.handBob\)/);
});
