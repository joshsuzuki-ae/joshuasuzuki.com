"use strict";

// The shared gameday motion (qb/js/gameday/) on the measured clock and
// bodies of the simulation (state.physics === 2).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const qb = path.join(__dirname, "..", "qb");
const load = (file) => import(pathToFileURL(path.join(qb, file)).href);
const DT = 1 / 60;
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

const M = {};
test.before(async () => {
  const files = {
    E: "js/sim/engine.js", K: "js/sim/knobs.js", O: "js/sim/offense.js", arc: "js/sim/ball.js",
    Mo: "js/gameday/motion.js", C: "js/gameday/captured.js", B: "js/gameday/ball.js", H: "js/gameday/handoff-time.js",
    three: "js/gameday/vendor/three.module.min.js", I: "gfx/anim/intent.js",
    S: "js/gameday/scene.js", Ov: "js/gameday/overlay.js", P: "gfx/overlay/plan.js",
    L: "js/gameday/laid-lane.js", G: "js/gameday/get-off.js", Lens: "js/gameday/lens-ease.js",
    Turn: "fp/js/camera/head-turn.js", Lanes: "gfx/anim/lanes.js", Solid: "js/sim/solid.js",
  };
  await Promise.all(Object.entries(files).map(async ([k, f]) => (M[k] = await load(f))));
  const b = fs.readFileSync(path.join(qb, "js/gameday/assets/mocap.bin"));
  M.lib = M.C.parseClips(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
});

const snapOf = (more = {}) => M.E.createSnap({ seed: 11, knobs: M.K.KNOBS, los: 35, ballX: 160 / 6, dir: 1, down: 1, togo: 10, formation: "gunTrips", concept: "stick", kill: "verts", coverage: "cover3", auto: true, ...more });
const snapped = (more) => { const s = snapOf(more); M.E.command(s, { type: "snap" }); return s; };
// Runs `fn` on snaps without solid bodies, where teammates are drawn going
// round the quarterback.
function unsolid(fn) {
  const { SOLID } = M.Solid, was = SOLID.on;
  SOLID.on = false;
  try { return fn(); } finally { SOLID.on = was; }
}
// The spacing the scene gives solid bodies (gameday/solid-drawn.js), driven
// as createRoundQb is.
function spacing() {
  const A = M.Mo.createApart();
  let first = true;
  return { update(list, s, { scale, dt, cut = first }) { first = false; A.frame(s, 0, null); A.update(list, scale, dt, cut, true, dt); } };
}
// Steps until `done`, and fails when it never comes.
function until(s, done, what, each) {
  for (let i = 0; i < 900 && !done(s) && s.phase !== "dead"; i++) { M.E.step(s); if (each) each(s); }
  assert.ok(done(s), what);
}
const onTape = (s, t, phase) => M.Mo.momentOf(s, { step: Math.round(t / DT) - 1, fraction: 0, phase });

// Poses and joints for some of the men, as the scene asks for them.
function picture(s, men, scale = 1.14) {
  const motion = M.Mo.createMotion(), cap = M.C.createCaptured(M.lib);
  let now = 1, first = true;
  return (dt = DT, state = s) => {
    now += dt;
    const ctx = { state, snap: first, playDt: dt, gentleTurns: true };
    first = false;
    return men.map((p) => {
      const pose = motion.pose(p, ctx, now);
      const it = { p, pose, x: p.x, y: p.y };
      return { it, ctx, pose, J: cap.joints(it, ctx, now, scale), cap };
    });
  };
}

// Fixed cases: a late start, and throws arriving at different heights.
const LATE_STARTS = [["smash", "cover1", 3], ["stick", "cover2", 2], ["verts", "cover2", 6]];
const CATCH_HEIGHTS = [["bullet", 2], ["touch", 8], ["lob", 4]];

test("the snap's flight is known before the snap, for every call and depth", () => {
  const { snapDuration, SNAP_TIME } = M.B;
  const check = (s, what) => {
    const before = snapDuration(s);
    M.E.command(s, { type: "snap" });
    const after = snapDuration(s);
    assert.equal(before, after, `${what}: ${before} s before the snap, ${after} s after`);
    const under = s.formDef.qb === "center";
    assert.equal(after <= SNAP_TIME.center, under, `${what}: told apart as under center`);
    if (s.clock) assert.ok(Math.abs(after - s.clock.snap) < 1e-9, `${what}: drawn ${after} s, played ${s.clock.snap} s`);
    return s;
  };
  let timed = 0;
  for (const formation of ["gunTrips", "iPro"]) for (const concept of Object.keys(M.O.CONCEPTS)) if (check(snapOf({ formation, concept }), `${formation} ${concept}`).clock) timed++;
  assert.ok(timed > 20);
  const alignment = M.O.buildAlignment({ personnel: "11", shell: "trips", qb: "pistol" });
  check(snapOf({ formation: M.O.baseFormationFor(alignment), alignment }), "pistol");
});

test("a queued throw on the tape carries when the ball goes", () => {
  for (const at of [0.1, 1.5]) {
    const s = snapped();
    until(s, (s) => s.t >= at, "the moment to throw");
    assert.ok(M.E.command(s, { type: "throw", id: s.reads[0].id, throwType: "bullet" }));
    const live = { ...s.throwQueue };
    assert.ok(Number.isFinite(live.releaseT));
    until(s, (s) => !!s.throwInfo, "the throw");
    const mid = (live.t0 + s.throwInfo.t) / 2;
    const q = onTape(s, mid, "live").throwQueue;
    assert.ok(q, "queued on the tape");
    assert.equal(q.id, live.id);
    assert.equal(q.t0, live.t0);
    assert.equal(q.releaseT, s.throwInfo.t);
    assert.equal(onTape(s, s.throwInfo.t, "air").throwQueue, null);
  }
});

test("a man who sets off late out of his stance eases into his stride", () => {
  let worst = 0, seen = 0;
  for (const [concept, coverage, seed] of LATE_STARTS) {
    const s = snapOf({ concept, coverage, seed, kill: "stick" });
    const men = s.offense.filter((p) => p.pos === "WR" || p.pos === "TE");
    const frame = picture(s, men, 1);
    for (let i = 0; i < 10; i++) frame();
    M.E.command(s, { type: "snap" });
    let last = frame();
    until(s, (s) => s.t > 0.9, "the first steps", () => {
      const now = frame();
      now.forEach(({ J, it }, i) => {
        const moved = Math.hypot(it.p.vx, it.p.vy) * DT;
        worst = Math.max(worst, dist(J.chest, last[i].J.chest) - moved);
      });
      last = now;
    });
    seen += men.filter((p) => p.startAt > 0.2).length;
  }
  assert.ok(seen > 0, "somebody waited");
  assert.ok(worst < 0.12, `a chest moved ${worst.toFixed(2)} yd in a frame`);
});

test("on a downhill handoff the ball comes out shortly before the exchange, live and on the tape", () => {
  const { HANDOFF_LEAD } = M.H;
  for (const formation of ["aceTwins", "iPro"]) {
    const s = snapped({ formation, concept: "zoneRun", runType: "insideZone", kill: "stick" });
    const rb = s.byId[s.mesh.rb], opens = s.drop.mesh - HANDOFF_LEAD;
    const frame = picture(s, [s.qb, rb]);
    const rows = [];
    until(s, (s) => s.phase === "dead", "the handoff", () => {
      if (s.phase !== "live") return;
      const [q, b] = frame();
      rows.push({ t: s.t, q: q.pose.kind, b: b.pose.kind, at: [s.qb, rb].map((p) => [p.x, p.y, p.vx, p.vy, p.facing]) });
      if (s.t < opens - 1e-6) assert.ok(q.pose.kind !== "ride" && b.pose.kind !== "mesh", `${formation}: at the mesh ${s.t.toFixed(2)} s in`);
    });
    assert.equal(s.result.kind, "run");
    const meshed = rows.filter((r) => r.b === "mesh");
    assert.ok(meshed.length > 10 && meshed.every((r) => r.q === "ride"), `${formation}: ${meshed.length} frames at the mesh`);
    assert.equal(rows.at(-1).b, "mesh", "and he takes it from there");
    // Sought on the tape, before and after it opens.
    for (const r of [rows[Math.floor(rows.length / 2)], rows.at(-3)]) {
      [s.qb, rb].forEach((p, i) => ([p.x, p.y, p.vx, p.vy, p.facing] = r.at[i]));
      const [q, b] = picture(s, [s.qb, rb])(DT, onTape(s, r.t, "live"));
      assert.equal(q.pose.kind === "ride", r.q === "ride");
      assert.equal(b.pose.kind === "mesh", r.b === "mesh");
    }
  }
  // Beside him in the gun the two are at it from the start.
  const g = snapped({ concept: "zoneRun", runType: "insideZone", kill: "stick" });
  M.E.step(g);
  assert.equal(picture(g, [g.byId[g.mesh.rb]])()[0].pose.kind, "mesh");
});

// `eased`: the offset also holds the eased room he gives other teammates,
// so a fresh seek may trail it. The bend behind the quarterback is then
// checked alone, with only the two of them spaced.
function jetPast(make, clear, eased = false) {
  for (const [formation, concept] of [["ucDoubles", "verts"], ["iPro", "drift"], ["aceTwins", "paBoot"]]) for (const scale of [1.14, 1.75]) {
    const s = snapOf({ formation, concept, motion: { type: "jet" }, snapCount: 1 });
    M.E.command(s, { type: "set" });
    for (let i = 0; i < 500 && !M.E.readyToSnap(s); i++) M.E.step(s);
    M.E.command(s, { type: "snap" });
    assert.ok(s.snapInMotion);
    const man = s.byId[s.motion.id], R = make();
    const list = () => s.offense.map((p) => ({ p, x: p.x, y: p.y }));
    const alone = eased && make(), pair = () => [s.qb, man].map((p) => ({ p, x: p.x, y: p.y }));
    let near = 99, fast = 0, was = [0, 0], n = 0, bent = 0;
    until(s, (s) => s.t > 1.2, "past him", () => {
      const L = list();
      R.update(L, s, { scale, dt: DT });
      const two = eased ? pair() : null;
      if (eased) alone.update(two, s, { scale, dt: DT });
      const it = L.find((q) => q.p === man), off = [it.x - man.x, it.y - man.y];
      fast = Math.max(fast, Math.hypot(off[0] - was[0], off[1] - was[1]) / DT);
      const q = L.find((o) => o.p === s.qb);
      near = Math.min(near, Math.hypot(it.x - q.x, it.y - q.y));
      was = off;
      if (++n % 10) return;
      const held = list();
      R.update(held, s, { scale, dt: 0 });
      const h = held.find((q) => q.p === man);
      assert.ok(Math.hypot(h.x - it.x, h.y - it.y) < 1e-9, "held on a held frame");
      const sought = list();
      make().update(sought, onTape(s, s.t, "live"), { scale, dt: 0, cut: true });
      const o = sought.find((q) => q.p === man);
      const same = (o.x - man.x) * off[0] + (o.y - man.y) * off[1] >= -1e-9;
      if (!eased) { assert.ok(same, "the same side when sought"); return; }
      const again = pair();
      make().update(again, onTape(s, s.t, "live"), { scale, dt: 0, cut: true });
      const bend = Math.hypot(two[1].x - man.x, two[1].y - man.y);
      bent = Math.max(bent, bend);
      assert.ok(Math.hypot(again[1].x - two[1].x, again[1].y - two[1].y) < 1e-9, "the same bend when sought");
      if (bend > 0.1 * scale) assert.ok(same, "the same side when sought");
      assert.ok(Math.hypot(o.x - it.x, o.y - it.y) < 0.4 * scale, "sought near where he was drawn");
    });
    if (eased) assert.ok(bent > 0.05, `${formation} ${concept} at ${scale}x: he bends`);
    assert.ok(near > clear * scale, `${formation} ${concept} at ${scale}x: passes ${near.toFixed(2)} from him`);
    assert.ok(fast < 9, `${formation} ${concept} at ${scale}x: moved at ${fast.toFixed(1)} yd/s`);
  }
}

test("a man snapped in jet motion passes clear of the quarterback", () => unsolid(() => jetPast(M.Mo.createRoundQb, 0.65)));

test("with solid bodies a man snapped in jet motion bends clear behind the quarterback", () => jetPast(spacing, 0.55, true));

test("hands and the drawn ball meet at whatever height a throw arrives", () => {
  const heights = [];
  for (const [type, seed] of CATCH_HEIGHTS) {
    const s = snapped({ concept: "verts", kill: "stick", seed });
    until(s, (s) => s.t >= s.clock.dropEnd, "the top of the drop");
    const to = s.byId[s.reads[0].id];
    assert.ok(M.E.command(s, { type: "throw", id: to.id, throwType: type }));
    until(s, (s) => s.phase === "air", "the throw");
    const b = s.ball, z = M.arc.ballHeightAt(b, b.T);
    heights.push(z);
    const ball = M.B.createBall((o) => new M.three.MeshStandardMaterial(o));
    const cam = new M.three.PerspectiveCamera(40, 1.6, 0.1, 900);
    cam.position.set(26, 15, 14);
    const frame = picture(s, [to], 1), I = M.I.createIntent();
    let end = null, hands = null, world = 0;
    for (let i = 0; i < 400 && s.phase === "air"; i++) {
      const d = ball.update(s, null, 1.5, cam, 1.2, 0, 0, [s.qb.x, s.qb.y, 2.1], { qbHeld: false });
      const [{ it, ctx, J, cap }] = frame();
      M.I.readIntent(I, it, { play: s, ctx, holder: null, dt: DT, cut: i === 0, made: cap.made, down: cap.down });
      assert.ok([d.x, d.y, d.z, ...J.chest].every(Number.isFinite));
      end = d.z; world = I.hands.world;
      hands = (J.arms[0].hand[2] + J.arms[1].hand[2]) / 2;
      M.E.step(s);
    }
    assert.ok(Math.abs(end - z) < 0.25, `${type}: drawn at ${end.toFixed(2)}, arriving at ${z.toFixed(2)}`);
    assert.ok(Math.abs(hands - z) < 0.4, `${type}: hands at ${hands.toFixed(2)}, ball at ${z.toFixed(2)}`);
    assert.ok(world > 0.8, `${type}: the hands are on it`);
  }
  assert.ok(Math.max(...heights) - Math.min(...heights) > 0.05);
});

test("the reading aids go once a sack makes contact, live and on the tape", () => {
  const s = snapped({ coverage: "cover0" });
  const knownRoutes = s.receivers.filter((r) => r.readNum).map((r) => ({ id: r.id, x: r.x, y: r.y, pts: [{ x: r.x, y: r.y + 10 }], readNum: r.readNum }));
  // Which aids one moment shows.
  const aids = (at) => {
    const state = Object.assign(Object.create(at), { blind: false, pressure: { level: "hurried", ttc: 0.5, rusherId: s.defense[0].id } });
    const cues = new Set(), art = { cue: (name) => cues.add(name) };
    for (const k of ["line", "disc", "ring", "wedge", "rect"]) art[k] = () => {};
    M.P.drawArt(art, M.P.readFrame({ state, art: { knownRoutes, aids: { ghost: 0.5 } } }));
    let red = 0;
    const g = { measureText: (t) => ({ width: String(t).length * 7 }), createLinearGradient: () => (red++, { addColorStop() {} }) };
    for (const k of ["fillRect", "beginPath", "arc", "fill", "moveTo", "lineTo", "stroke", "closePath", "fillText"]) g[k] = () => {};
    const chips = [], info = new Map(s.offense.map((p) => [p.id, { head: [p.x, p.y, 1.9] }]));
    M.Ov.drawOverlay({ g, W: 1280, H: 720, state, view: { aids: { readNums: true }, chips }, now: 1, project: (x, y) => ({ x: 640 + (x - 26) * 12, y: 500 - (y - 30) * 12 }), info });
    assert.equal(M.S.eyeWedgeShown(state), cues.has("eyes"));
    assert.equal(M.S.pocketClockShown(state), cues.has("clock"));
    return [...["known", "ghost", "eyes", "clock"].filter((c) => cues.has(c)), ...(chips.length ? ["tags"] : []), ...(red ? ["pressure"] : [])];
  };
  const all = ["known", "ghost", "eyes", "clock", "tags", "pressure"];
  until(s, (s) => s.t >= 1, "a moment in the pocket");
  assert.deepEqual(aids(s), all);
  until(s, (s) => !!s.tackle, "contact");
  assert.equal(s.phase, "live");
  assert.deepEqual(aids(s), [], "from contact on");
  until(s, (s) => s.phase === "dead", "the whistle");
  assert.equal(s.result.kind, "sack");
  assert.deepEqual(aids(onTape(s, 1, "live")), all, "rewound to before it");
  assert.deepEqual(aids(onTape(s, s.tackle.t0 + 0.1, "live")), [], "and on into it");
});

function spareSides(solid) {
  // The side the head turn, the lanes and the way round him each give.
  // Solid bodies are not drawn going round him.
  const sides = (s, p) => {
    const it = { p, x: s.qb.x, y: s.qb.y };
    M.Mo.createRoundQb().update([it], s, { scale: 1.14, dt: 0, cut: true });
    const two = [M.Turn.passSide(s, p), M.Lanes.sideFor(s, p, s.defense.map((d) => ({ p: d })))];
    if (!solid) return [...two, Math.sign(it.x - s.qb.x)];
    assert.equal(it.x, s.qb.x, "no way round him is drawn");
    return two;
  };
  const all = (side) => (solid ? [side, side] : [side, side, side]);
  const check = (s, p, name) => {
    const side = M.L.spareSide(s, p);
    assert.ok(side === 1 || side === -1, name);
    assert.equal(M.L.spareSide(onTape(s, 0.5, "live"), p), side, `${name}: the same on the tape`);
    assert.equal(M.L.spareSide(Object.assign(Object.create(s), { physics: 1 }), p), 0);
    until(s, (s) => s.t >= 0.3, "under way");
    assert.deepEqual(sides(s, p), all(side), `${name}: every lane takes it`);
    assert.deepEqual(sides(onTape(s, s.t, "live"), p), all(side), `${name}: every lane on the tape`);
    until(s, (s) => s.t >= s.drop.fake, "the fake");
    assert.equal(Math.sign(p.x - s.qb.x), side, name);
  };
  const spare = (p) => !!p.block && !p.block.rusherId;
  for (const concept of ["paShot", "yankee", "longDig", "paBoot"]) for (const dir of [1, -1]) {
    const s = snapped({ formation: "aceTwins", concept, dir }), rb = s.byRole.rb;
    // (A fake the simulation lays out names his side itself.)
    if (!s.playAction && spare(rb)) check(s, rb, `${concept} ${dir}`);
  }
  // The fullback in the I is spare beside a laid-out fake as well.
  for (const concept of ["drift", "yankee"]) for (const dir of [1, -1]) {
    const s = snapped({ formation: "iPro", concept, dir }), fb = s.byId.o_F, rb = s.byRole.rb, name = `fullback ${concept} ${dir}`;
    assert.ok(spare(fb) && !M.L.fakeLaneOn(s, fb), `${name}: spare`);
    check(s, fb, name);
    // Whichever way the other back's fake is laid out.
    const side = M.L.spareSide(s, fb);
    const laid = Object.assign(Object.create(s), { playAction: { kind: "drop", side: -side, rb: rb.id, t: 1, go: 0.2, out: 1.1, off: null, cross: false } });
    assert.deepEqual(sides(laid, fb), all(side), `${name}: beside a laid fake`);
    assert.deepEqual(sides(laid, rb), all(-side), `${name}: the laid side comes first`);
  }
}

test("a spare back in a shaped pocket is given the side he sets off to", () => unsolid(() => spareSides(false)));

test("with solid bodies a spare back is given the side the simulation sends him to", () => spareSides(true));

test("a rusher off the ball brakes his turn early until his first block, live and on the tape", () => {
  const s = snapped({ formation: "aceTwins" }), d = s.byId.d_LE;
  M.E.step(s);
  assert.equal(M.G.turnBrake(s, d), 1);
  assert.equal(M.G.turnBrake(s, s.byId.o_LT), 2);
  assert.equal(M.G.turnBrake(Object.assign(Object.create(s), { physics: 1 }), d), 2);
  until(s, (s) => s.blocks.some((b) => b.on === d.id), "his first block");
  const b = s.blocks.find((q) => q.on === d.id);
  assert.equal(M.G.turnBrake(s, d), 2);
  assert.equal(M.G.turnBrake(onTape(s, DT, "live"), d), 1);
  assert.equal(M.G.turnBrake(onTape(s, b.t0 + DT, "live"), d), 2);
});

test("a man the lens comes up to starts giving way before he reaches it and is never let on", () => {
  const s = snapped(), d = s.byId.d_LE, draw = picture(s, [d], 1);
  until(s, (s) => s.t >= 0.5, "under way");
  assert.ok(M.Lens.easesOff(d));
  const old = { ...d, attrs: { ...d.attrs, body: 1 } };
  assert.ok(!M.Lens.easesOff(old));
  // Brings an eye at chest height straight at him: how far he is moved at each step.
  const walk = (p) => {
    const guard = M.C.createEyeGuard(), out = [];
    for (let i = 0; i <= 60; i++) {
      const [{ it, J }] = draw(), far = 1.2 - i * 0.015;
      const eye = [J.pelvis[0], J.pelvis[1] - far, J.chest[2]];
      guard.clear([{ p: s.qb }, { ...it, p, J }], s.qb.id, 1 + i * DT, eye, i === 0);
      out.push(Math.hypot(J.pelvis[0] - eye[0], J.pelvis[1] - eye[1]) - far);
    }
    return out;
  };
  const eased = walk(d), plain = walk(old);
  const first = (o) => o.findIndex((v) => v > 1e-6);
  assert.ok(first(plain) > 0 && first(eased) < first(plain), `${first(eased)} ${first(plain)}`);
  eased.forEach((v, i) => assert.ok(v >= plain[i] - 0.01 && v < plain[i] + 0.8, `${i}: ${v} against ${plain[i]}`));
});

// Moves one man by hand for `n` frames: go(i) gives [speed, way, facing].
function steered(s, p, n, go, each, scale = 1) {
  const draw = picture(s, [p], scale);
  for (let i = 0; i < n; i++) {
    const [sp, way, face] = go(i);
    Object.assign(p, { vx: sp * Math.cos(way), vy: sp * Math.sin(way), facing: face });
    p.x += p.vx * DT; p.y += p.vy * DT;
    s.t += DT;
    each(draw()[0], i);
  }
}

test("a receiver stepping backward keeps his hips over his feet and stops without a jump", () => {
  for (const scale of [1, 1.75]) for (const more of [0, 10, 20, 30]) {
    const s = snapped(), p = s.byId.o_X, name = `${scale}x, ${more} frames on`;
    until(s, (s) => s.t >= 0.6, "under way");
    const run = 60 + more;
    let was = null, back = 0;
    steered(s, p, run + 40, (i) => [i < run ? 3 : Math.max(0, 3 - (i - run) * 0.25), -Math.PI / 2 + 0.6, Math.PI / 2], ({ J, cap }, i) => {
      const at = [(J.pelvis[0] - p.x) / scale, (J.pelvis[1] - p.y) / scale, J.pelvis[2] / scale];
      if (cap.made(p.id) === "free:back") back++;
      if (i > 20) {
        assert.ok(Math.hypot(at[0], at[1]) < 0.12, `${name}: hips ${Math.hypot(at[0], at[1]).toFixed(2)} off his spot`);
        assert.ok(dist(at, was) < 0.12, `${name}: hips move ${dist(at, was).toFixed(2)} in a frame`);
      }
      was = at;
    }, scale);
    assert.ok(back > 30, `${name}: ${back} frames stepping back`);
  }
});

test("a defender slowing to a backpedal turns over the shoulder he is looking over", () => {
  const off = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
  for (const side of [1, -1]) {
    const s = snapped(), d = s.byId.d_WILL, up = Math.PI / 2;
    until(s, (s) => s.t >= 0.6, "under way");
    let worst = 0, last = null;
    // What he watches drifts across straight behind him, then he slows.
    steered(s, d, 150, (i) => [i < 90 ? 5 : Math.max(2.6, 5 - (i - 90) * 0.1), up, up + side * (2.9 + 0.3 * Math.min(1, i / 80))], ({ pose, J }, i) => {
      last = pose.face;
      if (i > 60) worst = Math.max(worst, off(Math.atan2(J.headFwd[1], J.headFwd[0]), d.facing));
    });
    assert.ok(off(last, up + Math.PI) < 0.2, "he ends in a backpedal");
    assert.ok(worst < 1.75, `${side}: his face is ${worst.toFixed(2)} rad off what he watches`);
  }
});

function givesWay(make, least, cap = Infinity) {
  for (const side of [1, -1]) for (const scale of [1.14, 1.75]) {
    const s = snapped({ formation: "iPro", concept: "dagger" }), name = `side ${side} at ${scale}x`;
    const p = s.offense.find((p) => p.route && p.route.run && Math.abs(p.x - s.qb.x) < 0.5);
    assert.ok(s.pocket && p, "a back behind him with a planned route");
    until(s, (s) => s.t >= 0.5, "under way");
    const R = make(), pair = (it) => [it, { p: s.qb, x: s.qb.x, y: s.qb.y }];
    let most = 0, was = 0;
    // Up past him, half a yard off his line.
    for (let i = 0; i < 120; i++) {
      p.x = s.qb.x + side * 0.5; p.y = s.qb.y - 4 + i * 4 * DT; p.vx = 0; p.vy = 4;
      const it = { p, x: p.x, y: p.y }, o = { p, x: p.x, y: p.y };
      R.update(pair(it), s, { scale, dt: DT });
      make().update(pair(o), onTape(s, s.t, "live"), { scale, dt: 0, cut: true });
      const out = (it.x - p.x) * side;
      assert.ok(out >= 0 && (o.x - p.x) * side >= 0, `${name}: moved across him`);
      assert.ok(Math.abs(out - was) / DT < 4.5 * scale, `${name}: moved at ${(Math.abs(out - was) / DT).toFixed(1)} yd/s`);
      most = Math.max(most, out); was = out;
    }
    assert.ok(most > least && most < cap, `${name}: gives way ${most.toFixed(2)}`);
  }
}

test("a back the simulation routes round the quarterback gives way on the side he is on", () => unsolid(() => givesWay(M.Mo.createRoundQb, 0.3)));

test("with solid bodies a back routed round the quarterback gives a little way on the side he is on", () => givesWay(spacing, 0.03, 0.45));
