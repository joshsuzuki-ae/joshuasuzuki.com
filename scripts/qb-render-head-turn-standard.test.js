"use strict";

// The hands, ball and nearby backs seen from the quarterback's helmet in
// the standard renderer while his head turns through a play-action fake
// (qb/js/gameday/helmet-turn.js, qb/fp/js/camera/head-turn-lane.js).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const qbDir = path.join(__dirname, "..", "qb");
const load = (file) => import(pathToFileURL(path.join(qbDir, file)).href);
const src = (file) => fs.readFileSync(path.join(qbDir, file), "utf8");
const bytes = (file) => { const b = fs.readFileSync(path.join(qbDir, file)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };

const M = {};
const DT = 1 / 60, DEG = 180 / Math.PI;
test.before(async () => {
  const files = { H: "js/gameday/helmet-hold.js", HT: "js/gameday/helmet-turn.js", S: "js/gameday/skinned.js", B: "js/gameday/ball.js", Mo: "js/gameday/motion.js",
    T: "js/gameday/vendor/three.module.min.js", E: "js/sim/engine.js", K: "js/sim/knobs.js", O: "fp/js/options.js", V: "gfx/football/index.js", Tm: "js/render/teams.js",
    W: "fp/js/view.js", PB: "js/sim/playbooks.js", C: "fp/js/camera/head-turn.js", L: "fp/js/camera/head-turn-lane.js" };
  await Promise.all(Object.entries(files).map(async ([k, f]) => (M[k] = await load(f))));
  M.CP = await import(pathToFileURL(path.join(__dirname, "qb-camera-plays.js")).href);
  const mat = () => new M.T.MeshBasicMaterial();
  const model = M.S.parseModel(bytes("js/gameday/assets/player.bin"));
  M.sk = M.S.createSkinned({ model, capacity: 2, shadows: false, materials: { body: mat(), helmet: mat(), stripe: mat(), mask: mat() }, numbers: { material: mat(), version: 0, cell: () => [0, 0, 1, 1] } });
  M.uni = M.Tm.uniform(M.Tm.TEAMS.BUF, true);
  M.ball = M.B.createBall((o) => new M.T.MeshStandardMaterial(o));
  M.cam = new M.T.PerspectiveCamera(66, 16 / 9, 0.06, 900);
});
test.after(() => M.ball && M.ball.dispose && M.ball.dispose());

const ease = (u) => { const c = Math.min(1, Math.max(0, u)); return c * c * c * (c * (c * 6 - 15) + 10); };
// Test curves for the host. way: 1 toward the back, -1 away.
const swing = (deg, way, from = 0.05, out = 0.45, stay = 0.3, back = 0.55) => () => {
  let w = 1, leave = 0;
  return {
    begin(p) { w = way * (p.side || 1); leave = Math.max(from + out, p.fake + stay); },
    step(i, o) {
      if (i.t >= leave + back) { o.done = true; return; }
      const k = ease((i.t - from) / out) * (1 - ease((i.t - leave) / back));
      o.yaw = (w * deg * k) / DEG; o.on = k; o.look = 0.5; o.pitch = (-6 * k) / DEG;
    },
  };
};
const spin = (way) => () => {
  let w = 1, T = 1.6;
  return {
    begin(p) { w = way * (p.side || 1); T = Math.max(1.4, p.fake + 0.8); },
    step(i, o) {
      const u = (i.t - 0.08) / T;
      if (u >= 1) { o.done = true; return; }
      o.home = w * 2 * Math.PI; o.yaw = o.home * ease(u); o.on = Math.min(1, Math.max(0, u * 5), (1 - u) * 5); o.look = 0.5;
    },
  };
};
const CURVES = { slight: swing(8, 1), deep: swing(170, 1), away: swing(120, -1, 0, 0.35), late: swing(60, 1, 0.35, 0.3), spin: spin(1), spinback: spin(-1) };

const VIEWS = { desk: { fov: 66, aspect: 16 / 9 }, phone: { fov: 96, aspect: 390 / 844 }, wide: { fov: 78, aspect: 16 / 9 } };
function lensOf(name) {
  const { fov, aspect } = VIEWS[name];
  const v = { at: [0, 0, 1.8], f: [0, 1, 0], r: [1, 0, 0], u: [0, 0, 1], half: Math.tan(fov / 2 / DEG), aspect };
  const local = (pt) => { const d = M.V.sub(pt, v.at); return [M.V.dot(d, v.r), M.V.dot(d, v.f), M.V.dot(d, v.u)]; };
  return {
    windup: null, v, headTurn: undefined, local,
    view() { return v; },
    aim(at, yaw, down = 0.07) {
      const c = Math.cos(yaw), s = Math.sin(yaw), cp = Math.cos(down), sp = Math.sin(down);
      Object.assign(v, { at, f: [c * cp, s * cp, -sp], r: [s, -c, 0], u: [c * sp, s * sp, cp] });
    },
    screen(pt) { const [x, y, z] = local(pt); return [x / y / (v.half * aspect), z / y / v.half]; },
    dir(d) { return [M.V.dot(d, v.r), M.V.dot(d, v.f), M.V.dot(d, v.u)]; },
  };
}
const dist = (a, b) => M.V.length(M.V.sub(a, b));
const inView = ([x, y]) => Math.abs(x) < 1 && Math.abs(y) < 1;
function shown(lens, b) {
  let n = 0;
  for (let i = 0; i <= 20; i++) if (inView(lens.screen(M.V.along(b.at, b.pose.nose, (i / 20 - 0.5) * b.size)))) n++;
  return n / 21;
}

// book: [playbook, play name] for a play as that book calls it.
function snapOf({ formation = "ucDoubles", concept = "paShot", dir = 1, seed = 11, coverage = "cover3", protection = null, book = null } = {}) {
  const call = book && M.PB.PLAYBOOKS[book[0]].plays.find((p) => p.name === book[1]);
  const s = M.E.createSnap({ seed, knobs: M.K.KNOBS, los: 35, ballX: 160 / 6, dir, down: 1, togo: 10, formation, concept: call ? call.concept : concept, kill: "drive", coverage, ...(protection ? { protection } : {}),
    ...(call ? { book: M.PB.bookSetup(book[0], call, formation) } : {}), ...M.O.SNAP_OPTIONS, playerEyes: false, auto: true });
  M.E.command(s, { type: "set" });
  M.E.command(s, { type: "snap" });
  return s;
}
// The receiver nearest straight downfield.
const target = (s) => s.receivers.filter((r) => r !== s.byRole.rb).sort((a, b) => Math.abs(a.x - s.qb.x) - Math.abs(b.x - s.qb.x))[0].id;

let BODY = null;
function bodyOf(s) {
  if (BODY) return BODY;
  const hh = M.H.createHelmetHold(), mo = M.Mo.createMotion();
  const ctx = { state: s, eyes: s.qb.id, lead: 0, snap: true };
  const pose = mo.pose(s.qb, ctx, DT);
  const h = hh.begin(ctx, lensOf("desk"), pose.kind);
  M.sk.update([{ p: s.qb, pose, uni: M.uni, near: true, headless: true, hold: { fit: (b) => { BODY = b; return h.fit(b); } } }], 1);
  return BODY;
}

// Plays a snap as the page and the scene draw it. curve: a model maker,
// or none for no turn. tell: false turns the camera without telling.
function play({ curve = null, acts = [], until = 2.2, view = "desk", tell = true, side = 0, each = null, ...call } = {}) {
  const s = snapOf(call);
  const hh = M.H.createHelmetHold(), mo = M.Mo.createMotion(), lens = lensOf(view);
  const host = curve ? M.C.createTurn(typeof curve === "string" ? CURVES[curve] : curve) : null;
  const ctxv = M.CP.context({ turn: "full", aspect: VIEWS[view].aspect });
  const look = { mode: "helmet", x: 0, y: 0, yaw: Math.PI / 2 };
  const mem = new Map();
  const todo = acts.map((a) => ({ ...a }));
  const rows = [];
  let steer = null;
  for (let i = 0; s.t < until - 1e-6 && s.phase !== "dead"; i++) {
    for (const d of s.defense) d.down = 99;
    for (const a of todo) {
      if (a.done || s.t < a.at - 1e-6) continue;
      a.done = true;
      if (a.hold !== undefined) lens.windup = a.hold ? { id: target(s), lob: false } : null;
      else if (a.type === "throw") { lens.windup = null; M.E.command(s, { type: "throw", id: a.id || target(s), throwType: "bullet" }); }
      else if (a.type === "move") steer = { type: "move", x: a.x, y: a.y, manual: true, pace: 1 };
      else M.E.command(s, a);
    }
    if (steer && i % 10 === 0 && s.phase === "live") M.E.command(s, steer);
    M.E.step(s, DT);
    if (s.phase === "dead") break;
    Object.assign(look, { x: s.qb.x, y: s.qb.y });
    ctxv.holding = !!lens.windup;
    let told;
    const cam = { yaw: look.yaw, pitch: 0, roll: 0, fov: 66 };
    if (host) {
      M.C.stepTurn(host, look, s, ctxv, DT, false);
      M.C.turnOn(host, look, cam);
      told = M.C.turnTold(host);
      if (told && side) told.side = side;
    }
    lens.headTurn = tell ? told : undefined;
    const eye = [s.qb.x, s.qb.y, 1.8];
    lens.aim(eye, cam.yaw, 0.07 - cam.pitch);
    const sh = M.L.laneOn(mem, s, lens.headTurn) ? M.W.clearNearLens(s, { x: eye[0], y: eye[1] }, mem, 0, DT, lens.headTurn) : null;
    const ctx = { state: s, eyes: s.qb.id, lead: 0, snap: i === 0, eyesYaw: M.HT.unturned(cam.yaw, lens.headTurn) };
    const pose = mo.pose(s.qb, ctx, 1 + i * DT);
    const h = hh.begin(ctx, lens, pose.kind);
    if (h) h.fit({ ...bodyOf(s), eye });
    const who = M.Mo.ballHolder(s);
    const grip = h && h.ball && who === s.qb && (s.ball.state === "held" || s.ball.state === "air") ? h.ball : null;
    const own = [s.qb.x + 0.1, s.qb.y + 0.4, 1.5];
    M.cam.position.set(...eye);
    const out = M.ball.update(s, grip ? grip.at : own, 1, M.cam, s.qb.facing, 0, 0, s.ball.state === "air" ? own : null, { qbHeld: who === s.qb, inEyes: who === s.qb, hold: grip });
    const q = M.ball.group.children[0].quaternion;
    const rb = s.byRole.rb;
    const row = { t: s.t, tag: h ? h.tag : "", state: s.ball.state, face: pose.face, yaw: told ? told.yaw : 0, cut: told ? told.cut : "", side: told ? told.side : 0,
      drawn: out && lens.local([out.x, out.y, out.z]), seen: out && lens.screen([out.x, out.y, out.z]), nose: lens.dir(new M.T.Vector3(0, 1, 0).applyQuaternion(q).toArray()),
      back: rb ? [rb.x - eye[0], rb.y - eye[1]] : null, backSeen: rb ? lens.local([rb.x, rb.y, 1]) : null };
    if (h && h.ball) Object.assign(row, { at: lens.local(h.ball.at), scr: lens.screen(h.ball.at), shown: shown(lens, h.ball), turned: !!h.ball.turn,
      arms: h.arms.map((a) => ({ at: lens.local(a.at), wrist: lens.local(a.wrist), elbow: lens.local(a.elbow), sh: lens.local(a.sh), along: lens.dir(a.along), face: lens.dir(a.face), scr: lens.screen(a.at), on: a.on, drawn: a.drawn })) });
    rows.push(row);
    if (each) each({ s, h, lens, row, pose });
    M.W.restoreNearLens(sh);
  }
  return { s, rows };
}
const at = (P, t) => P.rows.reduce((a, b) => (Math.abs(b.t - t) < Math.abs(a.t - t) ? b : a));

function worst(P, keep = () => true) {
  const w = { ball: 0, nose: 0, hand: 0, turn: 0, elbow: 0, where: {} };
  const note = (k, v, r) => { if (v > w[k]) { w[k] = v; w.where[k] = `${r.t.toFixed(2)} ${r.tag}`; } };
  for (let i = 1; i < P.rows.length; i++) {
    const a = P.rows[i - 1], b = P.rows[i];
    if (!keep(b, a)) continue;
    if (a.drawn && b.drawn && a.state === "held" && b.state === "held") {
      note("ball", dist(a.drawn, b.drawn), b);
      note("nose", Math.acos(Math.min(1, Math.abs(M.V.dot(a.nose, b.nose)))) * DEG, b);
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
const holding = (r) => r.arms && r.tag !== "throw" && r.tag !== "out" && r.tag !== "snap" && r.t > 0.15;
const steady = (r, a) => holding(r) && holding(a) && r.t > 0.31;
const bendOf = (a) => M.V.angleBetween(M.V.unit(M.V.sub(a.wrist, a.elbow)), a.along) * DEG;

const CALLS = { deep: {}, boot: { formation: "aceTwins", concept: "paBoot" }, quick: { concept: "drift" }, long: { formation: "aceTwins", concept: "longDig" }, gun: { formation: "gunTrey" } };
const nearest = (P) => P.rows.reduce((a, b) => (Math.hypot(...b.back) < Math.hypot(...a.back) ? b : a));
const cuts = (P) => [...new Set(P.rows.map((r) => r.cut).filter(Boolean))];
const reachAt = (P) => at(P, Math.max(0.7, P.s.drop.fake));
// How much later than 0.95 s a fake the simulation lays out itself comes.
// He is let go to scramble only after it.
const laterFake = (call = {}) => { const s = snapOf(call); return s.playAction ? Math.max(0, s.drop.fake - 0.95) : 0; };

function clean(P, name, view = "desk", reach = 0.01) {
  for (const r of P.rows) {
    if (!r.arms) continue;
    assert.ok([...r.at, ...r.arms.flatMap((a) => [...a.at, ...a.elbow, ...a.face])].every(Number.isFinite), name);
    if (!holding(r)) continue;
    const where = `${name} ${r.t.toFixed(2)}`;
    assert.ok(r.shown >= 0.6, `${where} shows ${r.shown}`);
    assert.ok(r.scr[1] < -0.3 && Math.abs(r.scr[0]) < 0.8, `${where} at ${r.scr}`);
    for (const a of r.arms) {
      if (view !== "phone") assert.ok(a.drawn < reach, `${where} reach ${a.drawn}`);
      if (inView(a.scr)) assert.ok(bendOf(a) < 55, `${where} wrist ${bendOf(a).toFixed(0)}`);
    }
    if (view === "phone" && r.t > 0.7) for (const [x, y] of [r.scr, r.arms[0].scr]) assert.ok(x > -0.3 || y > -0.55, `${where} over the joystick`);
  }
  const w = worst(P, steady), say = (n) => `${name} ${n} ${w[n].toFixed(3)} at ${w.where[n]}`;
  assert.ok(w.ball < 0.06, say("ball"));
  assert.ok(w.hand < 0.06, say("hand"));
  assert.ok(w.nose < 18, say("nose"));
  assert.ok(w.turn < 20, say("turn"));
}

// Only the backs, with the defense playing.
function lanes({ side = 0, on = true, until = 2.6, throwAt = 0, runAt = 0, ...call } = {}) {
  const s = snapOf(call), mem = new Map(), rb = s.byRole.rb;
  const told = { on: 1, yaw: 1, speed: 0, side: side || -M.C.passSide(s, rb), way: 1, t: 0, fake: s.drop.fake, kind: "deep", cut: "" };
  const out = { s, min: 99, dx: 0, jump: 0, most: 0, rows: [] };
  let was = [0, 0];
  while (s.t < until && (s.phase === "live" || s.phase === "air")) {
    if (throwAt && s.t >= throwAt && s.phase === "live" && !s.throwQueue) M.E.command(s, { type: "throw", id: "o_Z", throwType: "bullet" });
    if (runAt && s.t >= runAt && Math.round(s.t * 60) % 10 === 0) M.E.command(s, { type: "move", x: -told.side, y: 0, manual: true, pace: 1 });
    M.E.step(s, DT);
    if (!M.L.laneKeeps(mem, s) && s.phase !== "live") mem.clear();
    const x = rb.x, y = rb.y, cam = { x: s.qb.x, y: s.qb.y };
    const turn = on && s.t > 0.05 && s.t < 1.5 ? told : undefined;
    const sh = s.phase === "live" || M.L.laneOn(mem, s, turn) ? M.W.clearNearLens(s, cam, mem, 0, DT, turn) : null;
    const d = Math.hypot(rb.x - cam.x, rb.y - cam.y), now = [rb.x - x, rb.y - y];
    if (d < out.min) { out.min = d; out.dx = rb.x - cam.x; }
    out.jump = Math.max(out.jump, Math.hypot(now[0] - was[0], now[1] - was[1]));
    out.most = Math.max(out.most, Math.hypot(...now));
    out.rows.push([s.t, s.phase, now[0], x - cam.x]);
    was = now;
    M.W.restoreNearLens(sh);
    assert.ok(rb.x === x && rb.y === y, "put back where the simulation has him");
  }
  out.want = -told.side;
  return out;
}

test("the turn reaches the lens, the body and the backs", () => {
  assert.match(src("js/gameday/world.js"), /lens\.headTurn = frame\.headTurn;/);
  assert.match(src("js/gameday/scene.js"), /ctx\.eyesYaw = unturned\(Math\.atan2\(camFwd\.y, camFwd\.x\), frame\.helmet && frame\.helmet\.headTurn\)/);
  assert.match(src("fp/js/main.js"), /!picture\.isNew && \(\(underCenter && s\.phase === "live" && !s\.qbRunner && !s\.scramble\) \|\| laneOn\(nearLensMem, s, turned\)\)/);
  assert.doesNotMatch(src("js/gameday/helmet-turn.js"), /Math\.random|\brng\b|defense|rushers|\.block\b/);
  assert.doesNotMatch(src("fp/js/camera/head-turn-lane.js"), /Math\.random|\brng\b|gfx\//);
});

test("without a turn nothing of this runs", () => {
  const P = play({ curve: "deep", tell: false, until: 1.2 });
  assert.ok(P.rows.every((r) => !r.turned));
  assert.equal(M.HT.unturned(1.234, undefined), 1.234);
  assert.equal(M.HT.unturned(1.234, null), 1.234);
  const s = snapOf(), mem = new Map();
  M.E.step(s, DT);
  assert.equal(M.L.laneOn(mem, s, undefined), false);
  assert.equal(mem.size, 0);
  assert.equal(M.L.laneKeeps(mem, s), false);
  for (const d of [1.29, 1.31]) assert.equal(M.L.laneHides(mem, { id: "x", x: d, y: 0 }, { x: 0, y: 0 }), d < 1.3);
  // A play with no fake ignores one.
  const plain = snapOf({ concept: "verts" });
  M.E.step(plain, DT);
  assert.equal(M.L.laneOn(mem, plain, { side: 1, yaw: 1 }), false);
  M.E.step(plain, 0.5);
  const lens = lensOf("desk"), hh = M.H.createHelmetHold();
  lens.headTurn = { on: 1, yaw: 0, speed: 0, side: 1, fake: 0.75, kind: "deep", cut: "" };
  const h = hh.begin({ state: plain, eyes: plain.qb.id, lead: 0, snap: true }, lens, "pocket");
  h.fit(bodyOf(plain));
  assert.ok(h.ball && !h.ball.turn);
});

test("the body under the helmet faces where he looks, not where the turn draws", () => {
  for (const yaw of [-3, -1, 0.4, 2.9]) assert.ok(Math.abs(M.HT.unturned(1.2 + yaw, { yaw }) - 1.2) < 1e-9);
  const acts = [{ at: 0.5, type: "move", x: 1, y: 0 }];
  const until = 1.3 + laterFake();
  const off = play({ acts, until }), on = play({ acts, curve: "deep", until }), bare = play({ acts, curve: "deep", tell: false, until });
  const gap = (P) => Math.max(...P.rows.map((r, i) => Math.abs(r.face - off.rows[i].face)));
  assert.ok(gap(bare) > 0.02, "the turned camera alone would move it");
  assert.ok(gap(on) < 1e-9);
});

test("the ball goes out toward the back and comes home", () => {
  for (const [k, call] of Object.entries(CALLS)) {
    const P = play({ ...call, curve: "slight", until: 2.6 }), Q = play({ ...call, until: 2.6 });
    assert.ok(dist(at(P, 0.2).at, at(Q, 0.2).at) < 0.01, `${k} takes the snap as before`);
    const r = reachAt(P);
    assert.ok(r.at[1] > at(P, 2.5).at[1] + 0.05, `${k} reaches out`);
    assert.ok(dist(P.rows.at(-1).at, Q.rows.at(-1).at) < 0.015, `${k} comes home`);
  }
  // Facing the back, the offer follows him across the picture.
  const P = play({ curve: "deep", until: 1.2 }), r = at(P, 0.9);
  assert.ok(r.backSeen[1] > 0);
  assert.equal(Math.sign(r.scr[0] - M.HT.OFFER.wide.x[1]), Math.sign(r.backSeen[0]));
});

// Fakes on which the back still comes up close behind the quarterback, so
// that either side can be named for him. Seconds after the fake.
const EITHER_SIDE = { calls: [{ protection: "check" }, { formation: "aceTwins", concept: "paBoot", protection: "check" }], after: 0.35 };

test("the back passes and the hands reach on the side the turn names", () => {
  const boot = { formation: "aceTwins", book: ["johnson", "Boot Flood"], seed: 12 };
  const check = { formation: "ucDoubles", book: ["mcvay", "Drift"], protection: "check" };
  const long = { formation: "aceTwins", book: ["johnson", "Long-Fake Dig"], protection: "check" };
  for (const call of [boot, check, long]) for (const dir of [1, -1]) {
    const late = laterFake({ ...call, dir });
    const P = play({ ...call, dir, curve: "slight", until: 2.1 + late }), Q = play({ ...call, dir, until: 1.4 + late });
    const r = reachAt(P), want = -r.side, mid = M.HT.OFFER.wide.x[1];
    const name = `${call.book[1]} ${dir}`, s0 = snapOf({ ...call, dir });
    assert.equal(want, M.C.passSide(s0, s0.byRole.rb), name);
    // (A laid-out fake names its side for the plain fake too.)
    if (s0.playAction) assert.equal(Math.sign(at(Q, r.t).scr[0] - mid), want, `${name}: the plain fake reaches that way too`);
    else assert.equal(Math.sign(at(Q, r.t).scr[0] - mid), -want, `${name}: the plain fake reaches the other way`);
    assert.equal(Math.sign(r.scr[0] - mid), want, `${name} hands`);
    assert.equal(Math.sign(nearest(P).back[0]), want, `${name} back`);
    const A = M.HT.aimOf({ sx: want, under: true }, P.s, [P.s.qb.x, P.s.qb.y, 1.8]);
    assert.equal(Math.sign(A.x), want);
  }
  for (const side of [1, -1]) for (const call of EITHER_SIDE.calls) {
    const P = play({ ...call, curve: "slight", side, until: snapOf(call).drop.fake + EITHER_SIDE.after });
    assert.equal(Math.sign(reachAt(P).scr[0] - M.HT.OFFER.wide.x[1]), -side);
    assert.equal(Math.sign(nearest(P).back[0]), -side);
  }
});

test("every kind of turn keeps the ball in view without pops", () => {
  for (const curve of ["deep", "away", "late", "spin", "spinback"]) for (const k of ["deep", "boot", "gun"]) clean(play({ ...CALLS[k], curve }), `${k} ${curve}`);
  for (const k of ["quick", "long"]) clean(play({ ...CALLS[k], curve: "deep" }), k);
  for (const view of ["phone", "wide"]) for (const curve of ["deep", "away", "spin"]) for (const k of ["deep", "gun"]) clean(play({ ...CALLS[k], curve, view }), `${k} ${curve} ${view}`, view);
});

test("an early throw leaves cleanly from the offer", () => {
  for (const curve of ["deep", "away", "spinback"]) for (const k of ["deep", "gun"]) {
    const name = `${k} ${curve}`, fake = snapOf(CALLS[k]).drop.fake;
    const tap = play({ ...CALLS[k], curve, acts: [{ at: fake - 0.1, type: "throw", id: "o_Z" }], until: fake + 0.85 });
    assert.deepEqual(cuts(tap), ["throw"]);
    const t = worst(tap, (r) => r.tag === "throw");
    assert.ok(t.hand < 0.16 && t.turn < 40, `${name} tap ${t.hand.toFixed(3)} ${t.turn.toFixed(0)}`);
    const lag = M.Mo.releaseLag(tap.s.ball), t0 = tap.s.ball.releaseT;
    const out = tap.rows.filter((r) => r.state === "air" && r.t - t0 >= lag && r.t - t0 < lag + 0.3);
    assert.ok(out.length > 10);
    assert.ok(out.every((r) => r.drawn[1] > 0), `${name}: the ball stays in front of the eye`);
    assert.ok(inView(out[2].seen), `${name}: and leaves inside the picture`);
    const held = play({ ...CALLS[k], curve, acts: [{ at: fake - 0.15, hold: true }, { at: fake + 0.1, type: "throw", id: "o_Z" }], until: fake + 0.8 });
    clean(held, `${name} held`);
    const h = worst(held, (r) => r.tag === "throw");
    assert.ok(h.hand < 0.16 && h.turn < 40, `${name} held ${h.hand.toFixed(3)} ${h.turn.toFixed(0)}`);
  }
  clean(play({ curve: "away", acts: [{ at: 0.6, hold: true }, { at: 0.7, hold: false }] }), "cancelled");
});

test("a bent throw ends on its true line", () => {
  const arc = { T: 1, at: (t) => [0, 20 * t, 2], vel: () => [0, 20, 0] };
  const O = { yaw: 2.5, head: Math.PI / 2 + 2.5, shot: null };
  const rel = [0.5 * Math.cos(O.head - 0.6), 0.5 * Math.sin(O.head - 0.6), 2];
  const p = M.HT.throwRound(O, arc, 0.1, [0, 0, 1.8], rel);
  assert.ok(dist(p.at(0.1), rel) < 1e-6, "leaves from the hand");
  assert.deepEqual(p.at(0.9), arc.at(0.9));
  assert.equal(M.HT.throwRound({ yaw: 0.02, head: 1 }, arc, 0.1, [0, 0, 1.8], rel), arc);
});

test("a scramble or a tuck takes the ball back in cleanly", () => {
  for (const curve of ["deep", "away", "spin"]) {
    const late = laterFake();
    const P = play({ curve, acts: [{ at: 0.5, type: "move", x: 1, y: 0 }], until: 1.8 + late });
    assert.deepEqual(cuts(P), ["move"]);
    assert.ok(at(P, 1.2 + late).at[1] < 0.6, "back in");
    // (The plain scramble reaches about 0.0104 here.)
    clean(P, `scramble ${curve}`, "desk", 0.015);
    // (As soon as the simulation lets him tuck it.)
    const tuck = 0.6 * snapOf(CALLS.quick).drop.setTime + 0.05;
    const R = play({ ...CALLS.quick, curve, acts: [{ at: tuck, type: "run" }], until: tuck + 0.95 });
    assert.equal(R.rows.at(-1).tag, "run");
    clean(R, `tuck ${curve}`);
  }
});

test("a shotgun snap comes round into the hands", () => {
  for (const curve of ["deep", "away"]) {
    const P = play({ ...CALLS.gun, curve, until: 0.5 }), Q = play({ ...CALLS.gun, curve, tell: false, until: 0.5 });
    const seen = (X) => X.rows.filter((r) => r.t > 0.15 && r.t < 0.3 && r.drawn[1] > 0 && inView(r.seen)).length;
    assert.ok(seen(P) > seen(Q), `${curve} ${seen(P)} ${seen(Q)}`);
    const i = P.rows.findIndex((r) => r.tag === "catch");
    assert.ok(i > 0 && dist(P.rows[i].drawn, P.rows[i].at) < 0.05);
  }
});

test("backs pass clear of the lens on their side", () => {
  const calls = [CALLS.deep, CALLS.boot, CALLS.quick, CALLS.long, { formation: "iPro", concept: "yankee" }, { formation: "aceTwins", book: ["johnson", "Boot Flood"], seed: 12 }, { formation: "aceTwins", concept: "longDig", protection: "check" }];
  for (const call of calls) for (const coverage of ["cover3", "cover0"]) {
    const L = lanes({ ...call, coverage }), name = `${JSON.stringify(call)} ${coverage}`;
    // (On some blitzes his own path crosses over and he goes round behind.)
    const crosses = call.book && coverage === "cover0";
    assert.ok(L.min > (crosses ? 1.1 : 1.25), `${name} ${L.min.toFixed(2)}`);
    assert.equal(Math.sign(L.dx), L.want, name);
    assert.ok(L.jump < 0.14, `${name} jump ${L.jump.toFixed(3)}`);
    assert.ok(L.most < (crosses ? 3.2 : 2.6), name);
  }
  const G = lanes(CALLS.gun);
  assert.ok(G.min > 1.35 && G.jump < 0.13);
});

test("run at by a scrambling quarterback, the back gives way round him", () => {
  for (const call of [CALLS.deep, CALLS.boot, { formation: "iPro", concept: "yankee" }]) for (const runAt of [0.75, 0.95]) {
    const L = lanes({ ...call, runAt, until: 2 });
    assert.ok(L.min > 1.2, `${JSON.stringify(call)} ${runAt} ${L.min.toFixed(2)}`);
    assert.ok(L.jump < 0.18, `jump ${L.jump.toFixed(3)}`);
  }
  // Left well behind on the other side, he is not dragged after him.
  const away = { formation: "iPro", concept: "yankee" };
  const L = lanes({ ...away, runAt: 0.75, until: 2.4 + laterFake(away) });
  const gone = L.rows.filter((r) => r[3] * L.want < -3.5);
  assert.ok(gone.length > 5 && gone.every((r) => Math.abs(r[2]) < 0.5), "left where he is");
});

// A fake on which the lane holds the back well aside, and how long after
// the fake the ball is thrown and the whistle blown.
const HELD_ASIDE = { call: { formation: "ucDoubles", concept: "paShot", protection: "check" }, after: -0.05 };

test("a lane outlives the throw and lets go smoothly", () => {
  const { call } = HELD_ASIDE, thrown = snapOf(call).drop.fake + HELD_ASIDE.after;
  const L = lanes({ ...call, throwAt: thrown, until: thrown + 1.1 });
  const air = L.rows.filter((r) => r[1] === "air");
  assert.ok(air.length > 10 && Math.abs(air[0][2]) > 0.5, "still aside at release");
  assert.ok(L.jump < 0.13, `jump ${L.jump}`);
  const home = 3.4 + laterFake(call), end = lanes({ ...call, until: home }).rows.at(-1);
  assert.ok(end[0] > home - 0.1 && Math.abs(end[2]) < 0.05, "home again");
  // Nor does an early whistle drop him back.
  const w = snapOf(call), kept = new Map(), rb = w.byRole.rb, blow = Math.round((thrown + 0.1) * 60);
  let last = 0, most = 0, jump = 0;
  for (let i = 0; i < blow + 160; i++) {
    if (i < blow) M.E.step(w, DT);
    const st = i < blow ? w : { ...w, phase: "dead" }, cam = { x: w.qb.x, y: w.qb.y };
    assert.ok(i < blow || M.L.laneKeeps(kept, st));
    if (i >= blow) assert.ok(!M.L.laneHides(kept, rb, cam), "stays drawn");
    const sh = M.W.clearNearLens(st, cam, kept, 0, DT, i < blow ? { side: -M.C.passSide(w, rb) } : undefined);
    const now = Math.hypot(rb.x - cam.x, rb.y - cam.y);
    jump = Math.max(jump, Math.abs(now - last) * (i > blow ? 1 : 0));
    most = Math.max(most, now); last = now;
    M.W.restoreNearLens(sh);
  }
  assert.ok(most > 1.3 && jump < 0.13, `eases back, ${jump}`);
  assert.ok(last > 1.25 && last <= most, `and stays off the lens, ${last}`);
  // The next snap starts over.
  const s = snapOf(), mem = new Map();
  M.E.step(s, DT);
  assert.ok(M.L.laneOn(mem, s, { side: 1 }));
  const n = snapOf();
  M.E.step(n, DT);
  assert.equal(M.L.laneOn(mem, n, undefined), false);
});
