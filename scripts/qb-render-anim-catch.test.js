"use strict";

// Catching in the new renderer (qb/gfx/anim/layers/catch.js).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const qb = path.join(__dirname, "..", "qb");
const load = (file) => import(pathToFileURL(path.join(qb, file)).href);
const bytes = (file) => { const b = fs.readFileSync(path.join(qb, file)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
const DT = 1 / 60;

const M = {};
let make;
test.before(async () => {
  const files = {
    core: "gfx/anim/core.js", cap: "js/gameday/captured.js", gltf: "gfx/anim/gltf.js", themes: "js/render/teams.js",
    lib: "gfx/anim/locomotion/library.js", plays: "../scripts/gfx-preview/plays.js", styles: "gfx/anim/layers/catch/styles.js",
    body: "gfx/anim/layers/catch/body.js", drawn: "gfx/anim/layers/catch/drawn.js", ctl: "gfx/anim/ball.js", ball: "js/sim/ball.js", vision: "js/sim/vision.js", knobs: "js/sim/knobs.js",
    tail: "fp/js/incompletion-tail.js", view: "fp/js/view.js", flight: "gfx/anim/layers/catch/flight.js",
    solid: "js/sim/solid.js",
  };
  await Promise.all(Object.entries(files).map(async ([k, f]) => (M[k] = await load(f))));
  const builds = M.core.describeBuilds({ receiver: await M.gltf.parseGlb(bytes("gfx/anim/assets/receiver_lod1.glb"), false) }, M.lib.parseLibrary(bytes("gfx/anim/locomotion/assets/locomotion.bin")));
  M.theme = M.themes.resolveTheme({ playbook: "reid", seedKey: "catch", kickoff: "day", weather: { kind: "clear" } });
  const clips = M.cap.parseClips(bytes("js/gameday/assets/mocap.bin"));
  make = () => M.core.createCore({ clips, theme: M.theme, builds, layers: ["catch"], passer: false });
});

const days = {};
function snap(spec) {
  const P = typeof spec === "string" ? M.plays.PLAYS.find((p) => p.id === spec) : spec;
  const day = (days[P.date] ||= JSON.parse(fs.readFileSync(path.join(__dirname, `fixtures/first-snaps/${P.date}.json`), "utf8")));
  return M.plays.createPlay(day, { ...P, pre: 0.05 });
}
const DROP = { date: "2027-01-13", book: "mccarthy", pick: "o_RB", at: 3.8 };
const HIGH = { date: "2027-01-10", book: "mccarthy", pick: "o_X", at: 2.6 };
const PICKED = { date: "2027-01-06", book: "reid", pick: "o_H", at: 2.2 };
// On snaps with solid bodies, the first of these that still ends that way.
const SOLID_PICKS = [
  { date: "2027-01-18", book: "shanahan", pick: "o_Z", at: 2.4 },
  { date: "2027-01-24", book: "mcvay", pick: "o_Z", at: 3.2 },
  { date: "2027-02-03", book: "reid", pick: "o_Y", at: 3.2 },
  { date: "2027-02-05", book: "mccarthy", pick: "o_Z", at: 2.4 },
  { date: "2027-01-02", book: "mcvay", pick: "o_Y", at: 1.6 },
];
const SOLID_DROPS = [DROP, { date: "2026-12-28", book: "reid", pick: "o_RB", at: 3.2 }, { date: "2027-01-11", book: "johnson", pick: "o_F", at: 3.2 }];

// Runs `fn` on snaps without solid bodies, where the older behavior holds.
function unsolid(fn) {
  const was = M.solid.SOLID.on;
  M.solid.SOLID.on = false;
  try { return fn(); } finally { M.solid.SOLID.on = was; }
}
function ending(list, kind) {
  const spec = list.find((q) => {
    const play = snap(q), s = play.state;
    for (let i = 0; i < 1200 && !play.over && s.phase !== "yac"; i++) play.tick();
    return s.solid && s.ballTouch && !s.ballTouch.lane && s.ballTouch.kind === kind;
  });
  assert.ok(spec, `no ${kind} left among the snaps listed`);
  return spec;
}

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const mid = (h) => [0, 1, 2].map((i) => (h[0][i] + h[1][i]) / 2);
const twist = (m) => { const a = M.body.chestYaw(m.fk) - M.body.hipYaw(m.fk); return Math.abs(Math.atan2(Math.sin(a), Math.cos(a))) * (180 / Math.PI); };
const finite = (m) => m.fk.gp.every(Number.isFinite) && m.fk.gq.every(Number.isFinite);

// Only the players near where the ball comes down, to keep this quick.
function nearby(s) {
  const t = s.ball.target;
  return new Set([...s.offense, ...s.defense].filter((p) => p.id !== s.throwInfo.targetId && Math.hypot(p.x - t.x, p.y - t.y) > 14).map((p) => p.id));
}
function thrown(spec) {
  const play = snap(spec), s = play.state;
  for (let i = 0; i < 2000 && !s.throwInfo && !play.over; i++) play.tick();
  assert.ok(s.throwInfo && s.ball.state === "air");
  while (!play.over && s.ball.releaseT + s.ball.T - s.t > 1.1) play.tick();
  return { play, s, hide: nearby(s) };
}

// Runs a pass through the catch at `fps`.
function watch(spec, { fps = 60, after = 0.7, extra = {}, each } = {}) {
  const { play, s, hide } = thrown(spec), core = make();
  const out = { core, s, play, most: 0, gap: NaN, apart: NaN, who: null, style: "", layer: "", grip: 0, end: null, last: null };
  const dt = 1 / fps;
  // A controller that bends the flight in to the hands is measured where it draws the ball.
  const motion = M.drawn.BENDS ? M.ctl.createBallMotion() : null;
  let now = 1, acc = 0, since = -1, air = null, film = null;
  for (let i = 0; i < 2000 && since < after; i++) {
    now += dt; acc += dt;
    while (acc > DT - 1e-9) {
      acc -= DT;
      if (film) film.step(); else play.tick();
      if (!film && play.over && extra.tail) film = M.tail.createIncompleteTail(s);
    }
    const frame = { state: s, theme: M.theme, now, lead: Math.max(0, acc), cut: i === 0, hide, ...extra, ...(extra.vision ? { vision: extra.vision(s) } : {}) };
    const d = core.update(frame);
    const shown = motion && motion.step(frame, d, VIEW);
    out.ball = shown ? shown.at : null;
    assert.equal(core.layerErrors.length, 0, core.layerErrors[0] && String(core.layerErrors[0].err.stack));
    for (const m of d.men) if (m.catcher && m.catcher.mode) { assert.ok(finite(m), `${m.id} pose`); if (m.catcher.mode !== "out") out.most = Math.max(out.most, twist(m)); }
    if (s.ball.state === "air") {
      const t = Math.min(s.ball.T, s.t - s.ball.releaseT + d.lead);
      air = { at: [s.ball.from.x + ((s.ball.target.x - s.ball.from.x) * t) / s.ball.T, s.ball.from.y + ((s.ball.target.y - s.ball.from.y) * t) / s.ball.T, M.ball.ballHeightAt(s.ball, t)], hands: new Map([...d.info].map(([k, v]) => [k, v.hands])) };
      const m = core.men.get(s.throwInfo.targetId);
      if (m.catcher && m.catcher.mode) { out.style = m.catcher.style; out.layer = m.layer; out.apart = dist(...d.info.get(m.id).hands); }
    } else if (since < 0) {
      since = 0;
      // (A ball it knocks loose starts back where the frame before drew it.)
      if (out.ball) air.at = s.ball.state === "carried" ? out.ball : [s.ball.target.x, s.ball.target.y, M.ball.ballHeightAt(s.ball, s.ball.T)];
      out.who = s.ball.state === "carried" && d.holder ? d.holder.id : s.throwInfo.targetId;
      const m = core.men.get(out.who), info = d.info.get(out.who);
      out.gap = Math.min(dist(info.hands[0], air.at), dist(info.hands[1], air.at));
      out.mode = m.catcher && m.catcher.mode; out.grip = m.grip.on; out.style = m.catcher ? m.catcher.style : "";
      out.sock = dist(info.ball, air.at);
    } else since += dt;
    out.last = d; out.frame = frame;
    if (each) each({ core, s, d, frame, since, ball: out.ball });
  }
  return out;
}
const VIEW = { at: [26, 20, 12], f: [0, 1, 0], r: [1, 0, 0], u: [0, 0, 1], half: 0.5, perYard: 720, pxH: 720 };
// That controller lets the ball drive on past the socket as it settles.
const slack = (v, more = 0.1) => (M.drawn.BENDS ? v + more : v);

test("each arrival calls for its own catch", () => {
  const g = { up: -0.1, along: 0, lead: 0.3, stray: 0, speed: 3, src: 0.2, foe: 6, T: 1, flip: false };
  const is = (o) => M.styles.choose({ ...g, ...o });
  assert.equal(is({}), "high");
  assert.equal(is({ along: -0.6 }), "low");
  assert.equal(is({ up: -1 }), "scoop");
  assert.equal(is({ up: 0.7 }), "point");
  // A ball at the shoulders is high-pointed only when it can be taken higher.
  assert.equal(is({ up: 0.2, along: 1 }), "high");
  assert.equal(is({ up: 0.2, along: 1, lifts: true }), "point");
  assert.equal(is({ speed: 9, src: 2.8, T: 1.8 }), "basket");
  assert.equal(is({ speed: 7, src: 1.8, lead: -0.5 }), "back");
  assert.equal(is({ foe: 0.8 }), "contest");
  for (const k of Object.keys(M.styles.STYLES)) assert.ok(M.styles.STYLES[k].twist < 1.05, `${k} keeps the back under 60 degrees`);
});

test("hands meet the ball, the back stays in range and the carry takes over", () => {
  for (const id of ["pass", "tackle"]) {
    const r = watch(id);
    assert.equal(r.mode, "held", id);
    assert.equal(r.layer, "catch");
    assert.ok(r.apart < 0.3, `${id}: hands together before it arrives (${r.apart})`);
    assert.ok(r.gap < slack(0.16), `${id}: palm ${r.gap} from the ball`);
    assert.ok(r.sock < slack(0.1), `${id}: socket ${r.sock} from the ball`);
    assert.ok(r.grip > 0);
    assert.ok(r.most < 60, `${id}: twist ${r.most}`);
    const m = r.core.men.get(r.who);
    assert.ok(!m.catcher.mode || m.catcher.mode === "out");
    assert.ok(m.grip.on > 0);
  }
});

test("an interception and a drop are played through", () => {
  const picked = (spec, going) => {
    const on = new Set();
    const pick = watch(spec, { fps: 30, each: ({ d, s }) => { if (s.ball.state === "air") for (const m of d.men) if (going(m)) on.add(m.id); } });
    assert.ok(pick.who.startsWith("d_"));
    assert.equal(pick.mode, "held");
    assert.ok(!pick.core.men.get(pick.who).reach.on);
    assert.ok(pick.gap < slack(0.25), `pick gap ${pick.gap}`);
    return { pick, on };
  };
  const dropped = (spec) => {
    let off = NaN;
    const drop = watch(spec, { fps: 30, after: 1.4, extra: { tail: true }, each: ({ core, s, d, since, ball }) => {
      if (since > 0.55 && Number.isNaN(off)) {
        const C = core.men.get(s.throwInfo.targetId).catcher, i = d.info.get(s.throwInfo.targetId);
        assert.ok(C.round, "he turns after the ball");
        const b = ball ? { x: ball[0], y: ball[1] } : M.tail.sampleTailBall(s.incompleteTail, 0.8), a = Math.atan2(i.look[1], i.look[0]) - Math.atan2(b.y - i.eye[1], b.x - i.eye[0]);
        off = Math.abs(Math.atan2(Math.sin(a), Math.cos(a)));
      }
    } });
    assert.ok(off < 1.2, `looks ${off} rad off the dropped ball`);
    assert.equal(drop.mode, "miss");
    assert.ok(drop.gap < slack(0.25, 0.4), `drop gap ${drop.gap}`);
    const m = drop.core.men.get(drop.who);
    assert.ok(!m.catcher.mode || m.catcher.mode === "out");
  };
  unsolid(() => {
    assert.ok(picked("pick", (m) => m.reach && m.reach.on).on.size, "a defender going for it says so in m.reach.on");
    dropped(DROP);
  });
  // With solid bodies he goes for it in the contest the engine recorded.
  const { pick, on } = picked(ending(SOLID_PICKS, "pick"), (m) => {
    const C = m.catcher;
    return m.reach && C && C.mode === "go" && C.duel && C.duel.on && C.hands * C.live > 0.5;
  });
  assert.ok(on.has(pick.who), "the defender who picks it goes up for it in the contest");
  const m = pick.core.men.get(pick.who);
  assert.equal(m.catcher.duel.kind, "pick");
  assert.ok(!m.catcher.mode || m.catcher.mode === "out", "the carry takes over");
  dropped(ending(SOLID_DROPS, "drop"));
});

test("slow motion, low frame rates, enlarged figures and a pause", () => {
  const slow = watch("pass", { fps: 240, after: 0.15 });
  assert.ok(slow.gap < slack(0.16) && slow.grip > 0, `slow gap ${slow.gap}`);
  const low = watch("pass", { fps: 20, after: 0.3, extra: { scale: 1.75, ballScale: 1.5 } });
  assert.ok(low.gap < slack(0.35) && low.grip > 0 && low.most < 60, `enlarged gap ${low.gap}`);
  const before = Array.from(low.core.men.get(low.who).fk.gp);
  low.core.update({ ...low.frame, cut: false });
  assert.deepEqual(Array.from(low.core.men.get(low.who).fk.gp), before);
});

test("a cut into a tape shows the catch at once", () => {
  const play = snap("pass").finish(), s = play.state, core = make();
  const at = s.catchFrom.t, id = s.catchFrom.id, hide = nearby(s);
  let now = 1;
  const show = (sec) => {
    const n = play.frames.length, x = Math.max(0, Math.min(n - 1, sec * 60 - 1)), i = Math.floor(x), f = play.frames[i];
    play.show(i);
    const tape = { t: (x + 1) / 60, step: i, fraction: x - i, phase: ["live", "air", "yac", "dead"][f[f.length - 1]] || "live", holding: false, paused: false, duration: n / 60 };
    now += DT;
    const d = core.update({ state: M.view.replayViewState(s, tape), theme: M.theme, now, lead: 0, replay: true, tape, hide });
    assert.equal(core.layerErrors.length, 0);
    const m = core.men.get(id);
    assert.ok(finite(m));
    return { m, info: d.info.get(id) };
  };
  let r = show(at - 0.1);
  const C = r.m.catcher, p = r.m.it.p;
  assert.equal(C.mode, "go");
  assert.ok(C.hands > 0.9 && dist(...r.info.hands) < 0.3, "hands up and together");
  // Carried on over what he has still to run, they are where it comes down.
  const h = mid(r.info.hands), end = [s.ball.target.x, s.ball.target.y, M.ball.ballHeightAt(s.ball, s.ball.T)];
  const there = [h[0] + s.catchFrom.x - p.x, h[1] + s.catchFrom.y - p.y, h[2]];
  assert.ok(dist(there, end) < slack(0.6, 0.4), `hands ${dist(there, end)} from the catch point`);
  const cutAt = h;
  r = show(at + 0.1);
  assert.equal(r.m.catcher.mode, "held");
  assert.ok(r.m.grip.on > 0);
  assert.ok(Math.max(dist(r.info.hands[0], r.info.ball), dist(r.info.hands[1], r.info.ball)) < 0.3);
  r = show(at - 0.5);
  assert.equal(r.m.catcher.mode, "go");
  for (let i = 1; i <= 24; i++) r = show(at - 0.5 + i * DT);
  assert.ok(dist(mid(r.info.hands), cutAt) < 0.35, `played in ${dist(mid(r.info.hands), cutAt)} from cut in`);
  for (let i = 25; i <= 42; i++) r = show(at - 0.5 + i * DT);
  assert.equal(r.m.catcher.mode, "held");
});

test("hidden defenders play no part", () => {
  const vision = (s) => ({ v: { ...M.vision.visionFor(s, M.knobs.KNOBS), angle: Math.PI + 0.3 }, mem: new Map(), now: 5 });
  let hidden = 0;
  watch("deep", { fps: 30, after: 0.2, extra: { vision }, each: ({ core, s, d }) => {
    const seen = new Set(d.men.map((m) => m.id));
    hidden = Math.max(hidden, s.defense.filter((p) => !seen.has(p.id)).length);
    const C = core.men.get(s.throwInfo.targetId).catcher;
    if (C && C.mode && C.other) assert.ok(seen.has(C.other));
    if (C && C.mode === "go" && !d.men.some((m) => m.it.p.side === "D")) assert.equal(C.g.foe, 99);
  } });
  assert.ok(hidden > 0);
});

test("elbows, swatting hands and the chest stay steady, and a high ball is taken standing", () => {
  for (const spec of [HIGH, PICKED]) {
    const { date } = spec, seen = new Map();
    let jolt = 0, drop = 0, swaps = 0, flips = 0;
    watch(spec, { after: 0.3, each: ({ d }) => {
      for (const m of d.men) {
        const C = m.catcher;
        if (!C || !C.mode || C.mode === "out") continue;
        const c = M.body.midOf(m.fk), e = [9, 19].map((b) => [0, 1, 2].map((i) => m.fk.gp[b * 3 + i] - c[i]));
        const h = seen.get(m.id) || { e: [], one: -1, aim: 0 };
        seen.set(m.id, h);
        if (C.mode === "go" && C.hands > 0.1) {
          if (h.one >= 0 && C.one >= 0 && h.one !== C.one && C.two < 0.5) swaps++;
          if (C.body > 0.5 && h.aim && Math.abs(C.aimT - h.aim) > 0.8) flips++;
          if (C.style === "point" || (C.g.up > 0.22 && C.style !== "swat")) drop = Math.max(drop, -C.trunk.shift[1] * C.trunk.w);
        }
        if (h.e.length === 2 && C.hands > 0.3 && C.live === 1 && !m.owned) for (let i = 0; i < 2; i++) jolt = Math.max(jolt, Math.hypot(...[0, 1, 2].map((k) => e[i][k] - 2 * h.e[1][i][k] + h.e[0][i][k])));
        h.e = [...h.e.slice(-1), e]; h.one = C.one; h.aim = C.aimT;
      }
    } });
    assert.ok(seen.size > 0, date);
    assert.equal(swaps, 0, `${date}: swat changed hands`);
    assert.equal(flips, 0, `${date}: chest flipped across`);
    assert.ok(jolt < 0.22, `${date}: elbow jolted ${jolt}`);
    assert.ok(drop < 0.08, `${date}: crouched ${drop} for a high ball`);
  }
});

test("the arrival is foreseen without writing to the play", () => {
  const { play, s } = thrown("pass"), b = s.ball, me = s.byId[s.throwInfo.targetId];
  while (!play.over && b.releaseT + b.T - s.t > 0.5) play.tick();
  const f = { key: b.releaseT, T: b.T, skew: 0, tx: b.target.x, ty: b.target.y, fx: b.from.x, fy: b.from.y, settle: Math.min(b.T + DT, Math.max(b.T, Math.ceil((b.releaseT + b.T) / DT - 1e-4) * DT - b.releaseT)) };
  // Any write through this view of the play throws.
  const views = new Map(), refuse = (_, k) => { throw new Error(`wrote ${String(k)}`); };
  const view = (o) => {
    if (!o || typeof o !== "object" || ArrayBuffer.isView(o) || o instanceof Map || o instanceof Set) return o;
    if (!views.has(o)) views.set(o, new Proxy(o, { get: (t, k) => view(t[k]), set: refuse, deleteProperty: refuse, defineProperty: refuse }));
    return views.get(o);
  };
  const guess = M.flight.arrival(f, view(s), view(me), {});
  assert.deepEqual(guess, M.flight.arrival(f, s, me, {}));
  const seen = { ...f, rec: { p: view(me) } }, runs = { ...f, rec: { p: me } };
  for (const d of s.defense) assert.deepEqual(M.flight.arrival(seen, view(s), view(d), {}, true), M.flight.arrival(runs, s, d, {}, true));
  if (s.physics === 2 && b.aim) {
    // Beaten by a miss, he is foreseen running to the spot short of the ball.
    const was = b.short, off = { x: b.target.x + (b.target.x < 26 ? 1.2 : -1.2), y: b.target.y };
    b.short = null;
    const there = M.flight.arrival({ ...f, tx: off.x, ty: off.y }, s, me, {});
    b.short = { miss: 1.2, beaten: true, ...off, gap: 1.2 };
    assert.deepEqual(M.flight.arrival(f, view(s), view(me), {}), there, "he heads for the spot short of the ball");
    // Not yet settled, it is left to the simulation.
    delete b.short;
    M.flight.arrival(f, view(s), view(me), {});
    b.short = was;
  }
  let last = { x: me.x, y: me.y };
  for (let i = 0; i < 120 && s.phase === "air"; i++) { last = { x: me.x, y: me.y }; play.tick(); }
  const miss = Math.hypot(last.x - guess.x, last.y - guess.y);
  assert.ok(miss < 0.25, `foreseen ${miss} yd off`);
});
