"use strict";

// Catching as redesigned from tape (qb/gfx/anim/layers/catch/): late
// hands, the over-the-shoulder catch, footwork and dives after a miss.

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
    body: "gfx/anim/layers/catch/body.js", dive: "gfx/anim/layers/catch/dive.js", side: "gfx/anim/layers/catch/sideline.js",
    flight: "gfx/anim/layers/catch/flight.js", driver: "gfx/anim/driver.js", tail: "fp/js/incompletion-tail.js", view: "fp/js/view.js",
  };
  await Promise.all(Object.entries(files).map(async ([k, f]) => (M[k] = await load(f))));
  const builds = M.core.describeBuilds({ receiver: await M.gltf.parseGlb(bytes("gfx/anim/assets/receiver_lod1.glb"), false) }, M.lib.parseLibrary(bytes("gfx/anim/locomotion/assets/locomotion.bin")));
  M.theme = M.themes.resolveTheme({ playbook: "reid", seedKey: "catch", kickoff: "day", weather: { kind: "clear" } });
  M.clips = M.cap.parseClips(bytes("js/gameday/assets/mocap.bin"));
  make = () => M.core.createCore({ clips: M.clips, theme: M.theme, builds, layers: ["catch"], passer: false });
});

// Plays to try, in order. The first that still fits is used, since the
// simulation keeps changing under them.
const SLOW = [["2027-01-03", "mccarthy", "best"], ["2026-12-29", "johnson", "short"], ["2027-01-25", "johnson", "best"], ["2026-12-30", "johnson", "short"], ["2027-01-11", "johnson", "best"]];
const DEEP = [["2026-12-28", "mcvay", "deep"], ["2027-02-03", "reid", "best"], ["2027-01-03", "mcvay", "deep"], ["2026-12-29", "mcvay", "deep"], ["2026-12-28", "reid", "best"], ["2027-01-06", "reid", "deep"], ["2027-02-06", "shanahan", "deep"], ["2027-02-03", "reid", "deep", 0.4], ["2027-01-11", "mcvay", "deep"]];

const days = {};
const dayOf = (date) => (days[date] ||= JSON.parse(fs.readFileSync(path.join(__dirname, `fixtures/first-snaps/${date}.json`), "utf8")));
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const finite = (m) => m.fk.gp.every(Number.isFinite) && m.fk.gq.every(Number.isFinite);
const left = (s) => s.ball.releaseT + s.ball.T - s.t;

// A play with the ball just thrown, or null. `beyond` yards carry the
// throw on past where it was going.
function thrown([date, book, pick, later = 0], beyond = 0) {
  const play = M.plays.createPlay(dayOf(date), { book, pick, pre: 0.05 }), s = play.state;
  if (play.plan) play.plan.t += later;
  for (let i = 0; i < 2000 && !s.throwInfo && !play.over; i++) play.tick();
  if (!s.throwInfo || s.ball.state !== "air" || !s.byId[s.throwInfo.targetId]) return null;
  const b = s.ball;
  if (beyond) {
    const L = Math.hypot(b.target.x - b.from.x, b.target.y - b.from.y) || 1;
    b.target.x += ((b.target.x - b.from.x) / L) * beyond; b.target.y += ((b.target.y - b.from.y) / L) * beyond;
  }
  return { play, s, id: s.throwInfo.targetId };
}

// What became of a play, read off a dry run.
const seen = new Map();
function outcome(spec, beyond = 0) {
  const key = spec.join() + beyond;
  if (seen.has(key)) return seen.get(key);
  const r = thrown(spec, beyond);
  let o = null;
  if (r) {
    const { play, s, id } = r, b = s.ball, p = s.byId[id];
    let v = 0, src = 0;
    for (let i = 0; i < 400 && s.ball.state === "air"; i++) {
      v = Math.hypot(p.vx, p.vy);
      src = Math.abs(wrap(Math.atan2(b.from.y - b.target.y, b.from.x - b.target.x) - Math.atan2(p.vy, p.vx)));
      play.tick();
    }
    const ci = s.catchInfo || {}, t = s.t, caught = s.ball.state === "carried" && !!s.catchFrom && s.catchFrom.id === id;
    for (let i = 0; i < 60 && !play.over; i++) play.tick();
    o = { T: b.T, v, src, caught, post: s.t - t, why: ci.why || "", dr: ci.dr ?? 9, dd: ci.dd ?? 99 };
  }
  seen.set(key, o);
  return o;
}
// More plays to fall back on, a bounded number of them.
function* others(pick, later) {
  const files = fs.readdirSync(path.join(__dirname, "fixtures/first-snaps")).filter((f) => f.endsWith(".json")).sort();
  let n = 0;
  for (const f of files) {
    const date = f.slice(0, -5);
    for (const book of Object.keys(dayOf(date).books || {})) {
      if (n++ >= 24) return;
      yield [date, book, pick, later];
    }
  }
}
const found = new Map();
function find(name, list, more, fits) {
  if (found.has(name)) return found.get(name);
  let hit;
  for (const from of [list, more]) {
    for (const spec of from) { const o = outcome(spec); if (o && fits(o)) { hit = spec; break; } }
    if (hit) break;
  }
  found.set(name, hit);
  return hit;
}
const slow = () => find("slow", SLOW, others("best", 0.8), (o) => o.caught && o.v < 3.5 && o.T > 0.55 && o.post > 0.9 && o.dd > 1.6);
const deep = () => find("deep", DEEP, others("deep", 0.4), (o) => o.caught && o.v > 5.5 && o.src > 2.4 && o.T > 0.9 && o.post > 0.9 && o.dd > 1.8);

// Only the players near where the ball comes down, to keep this quick.
function nearby(s) {
  const t = s.ball.target;
  return new Set([...s.offense, ...s.defense].filter((p) => p.id !== s.throwInfo.targetId && Math.hypot(p.x - t.x, p.y - t.y) > 12).map((p) => p.id));
}

// Shows a pass from shortly before it arrives until `after` seconds on.
function watch(spec, { fps = 60, after = 0.9, beyond = 0, extra = {}, each } = {}) {
  const { play, s, id } = thrown(spec, beyond), core = make(), dt = 1 / fps;
  for (let i = 0; i < 400 && left(s) > 0.8; i++) play.tick();
  const hide = nearby(s), out = { core, s, id, start: NaN, kind: "", feet: "", dive: "", mode: "", held: 0, frame: null };
  let now = 1, acc = 0, since = -1, film = null;
  for (let i = 0; i < 3000 && since < after; i++) {
    now += dt; acc += dt;
    while (acc > DT - 1e-9) {
      acc -= DT;
      if (film) film.step(); else play.tick();
      if (!film && play.over) film = M.tail.createIncompleteTail(s);
    }
    const frame = { state: s, theme: M.theme, now, lead: Math.max(0, acc), cut: i === 0, hide, ...extra };
    const d = core.update(frame);
    assert.equal(core.layerErrors.length, 0, core.layerErrors[0] && String(core.layerErrors[0].err.stack));
    const m = core.men.get(id), C = m.catcher;
    assert.ok(finite(m), "pose");
    if (s.ball.state === "air") {
      if (C && C.mode === "go") {
        if (Number.isNaN(out.start) && C.hands > 0.05) out.start = C.left;
        out.kind = C.kind; out.feet = C.feet.kind;
      }
    } else if (since < 0) {
      since = 0;
      if (C) { out.mode = C.mode; out.dive = C.dive.kind; }
    } else since += dt;
    if (C && C.mode === "held") out.held = since;
    out.frame = frame;
    if (each && each({ m, C, d, s, since })) break;
  }
  return out;
}

test("over the shoulder most balls are taken beside the helmet, and a throw keeps its height", () => {
  const { overHigh, heightFor, choose, STYLES, OVER } = M.styles;
  const g = { up: 0, along: 0, lead: 0.2, stray: 0, speed: 8, src: 2.8, foe: 6, T: 1.4, flip: false, lifts: true, true: true };
  assert.equal(choose(g), "basket");
  let high = 0;
  for (let i = 0; i < 20; i++) if (overHigh(g, (i + 0.5) / 20)) high++;
  assert.ok(high >= 12 && high < 20, `${high} of 20 beside the helmet`);
  assert.ok(!overHigh({ ...g, up: -0.6 }, 0), "a low one drops into the basket");
  assert.ok(OVER.at[1] > STYLES.basket.at[1] + 0.4);
  for (const S of [STYLES.high, STYLES.low, OVER, STYLES.contest]) assert.ok(heightFor(S, 1.8, g, 0.5) > heightFor(S, 1.5, g, 0.5));
  assert.ok(OVER.twist < 1.05);
});

test("a dive is kept for a ball just beyond a man at a run", () => {
  const { diveFor } = M.dive;
  assert.equal(diveFor("off target", 1.2, 7, 0.8, 4, 0.1), "layout");
  assert.equal(diveFor("dropped", 0.1, 7, 1, 4, 0.1), "after");
  assert.equal(diveFor("off target", 0.2, 7, 0.8, 4, 0.1), "after", "one he ran under gets away like a drop");
  assert.equal(diveFor("off target", 1.2, 2, 0.8, 4, 0.1), "", "not from a walk");
  assert.equal(diveFor("off target", 6, 7, 0.8, 4, 0.1), "", "not for a hopeless ball");
  assert.equal(diveFor("off target", 1.2, 7, 0.8, 0.5, 0.1), "", "not into a defender");
  assert.equal(diveFor("contested", 1.2, 7, 0.8, 4, 0.1), "");
});

test("a catch on the sideline stays in his hands without touching the simulation", () => {
  const s = { phase: "dead", carrier: null, offense: [], byId: { o_X: {} }, catchFrom: { id: "o_X", x: 0.5, y: 40, t: 3 }, catchInfo: { kind: "complete", toeTap: true }, result: { kind: "complete" }, ball: { state: "dead", target: { x: 0.05, y: 40 } } };
  const v = M.side.sidelineCatch(s);
  assert.equal(v.carrier, "o_X");
  assert.equal(v.ball.state, "carried");
  assert.equal(s.carrier, null);
  assert.equal(s.ball.state, "dead");
  const mid = { ...s, catchInfo: { kind: "complete" }, ball: { state: "dead", target: { x: 20, y: 40 } } };
  assert.equal(M.side.sidelineCatch(mid), mid);
});

// A pass in the air, and `end` to finish it `sec` seconds on as the
// simulation ends a catch made on the sideline. (Staged, since few plays
// end that way.)
function sidelinePass() {
  let r = null;
  for (const spec of [...SLOW, ...DEEP]) if ((r = thrown(spec))) break;
  assert.ok(r, "a pass is thrown");
  const { play, s, id } = r;
  r.end = (sec) => {
    const t = s.t + sec;
    for (let i = 0, n = Math.round(sec / DT); i < n && s.ball.state === "air"; i++) play.tick();
    const p = s.byId[id];
    Object.assign(s, { t, phase: "dead", carrier: null, catchPoint: null, catchFrom: { id, x: p.x, y: p.y, t: s.t }, catchInfo: { kind: "complete", toeTap: true }, result: { kind: "complete", catcher: id, yards: 10, oob: true, t: s.t } });
    s.ball.state = "dead";
    return s;
  };
  return r;
}

test("skipping to the end of a sideline catch is a cut, as on any other play", () => {
  const viewer = () => {
    const D = M.driver.createDriver(M.clips, M.theme);
    let now = 1;
    return (state, more = {}) => D.update({ state, theme: M.theme, now: (now += DT), lead: 0, ...more });
  };
  // Skipped ahead.
  let r = sidelinePass(), show = viewer();
  show(r.s);
  const d = show(r.end(0.5));
  assert.equal(d.play.carrier, r.id);
  assert.equal(r.s.carrier, null);
  assert.equal(d.cut, true, "the skip cuts");
  assert.equal(show(r.s).cut, false, "and only once");
  // Played on through the whistle.
  r = sidelinePass(); show = viewer();
  show(r.s);
  assert.equal(show(r.end(DT)).cut, false, "playing on does not cut");
  // Another play's end is no skip within this one.
  r = sidelinePass(); show = viewer();
  show(r.s);
  assert.equal(show(sidelinePass().end(0.5)).cut, false, "a different play does not count as a skip");
  // Each moment of a tape is an object of its own, so it never counts as
  // the live play.
  r = sidelinePass(); show = viewer();
  show(r.s, { tape: { step: Math.round(r.s.t / DT) - 1, fraction: 0, phase: "air" } });
  assert.equal(show(r.end(0.5)).cut, false, "a tape's moment does not count as the live play");
});

test("hands go late, a foot is planted through the catch, and the carry takes over", (t) => {
  const spec = slow();
  if (!spec) return t.skip("no settled catch among the plays tried");
  let planted = 0, spread = 0;
  const r = watch(spec, { each: ({ m, C, since }) => {
    if (!C || !C.mode) return;
    for (const k of ["body", "hands", "live", "left", "round", "t"]) assert.ok(Number.isFinite(C[k]), k);
    if (C.feet.w > 0.9 && C.feet.f.some((o) => o.down && o.kind === "pivot")) planted++;
    if (since === 0) {
      const g = m.fk.gp, [a, b] = m.sk.sides.map((S) => S.foot * 3);
      spread = Math.hypot(g[a] - g[b], g[a + 2] - g[b + 2]);
    }
  } });
  assert.equal(r.mode, "held");
  assert.ok(r.start > 0.15 && r.start < 0.45, `hands start ${r.start} s out`);
  assert.ok(r.held < 0.7, `held in both hands ${r.held} s`);
  if (r.feet === "plant") {
    assert.ok(planted > 5, "a foot is planted through the catch");
    assert.ok(spread > 0.25, `base ${spread} wide`);
  }
  const C = r.core.men.get(r.id).catcher;
  assert.ok(!C.mode || C.mode === "out");
  assert.ok(!(C.feet.w > 0.01), "the feet are handed back");
});

test("an over-the-shoulder catch runs on, at 20 fps on larger figures and through a pause", (t) => {
  const spec = deep();
  if (!spec) return t.skip("no deep catch among the plays tried");
  const r = watch(spec, { fps: 20, after: 0.2, extra: { scale: 1.75, ballScale: 1.5 } });
  assert.equal(r.mode, "held");
  assert.notEqual(r.feet, "plant");
  const m = r.core.men.get(r.id), before = Array.from(m.fk.gp);
  r.core.update({ ...r.frame, cut: false });
  assert.deepEqual(Array.from(m.fk.gp), before);
  // Cut into the same moment, he is still securing the same catch.
  const core = make();
  core.update({ ...r.frame, cut: true });
  assert.equal(core.layerErrors.length, 0);
  const C = core.men.get(r.id).catcher;
  assert.equal(C.mode, "held");
  assert.equal(C.feet.kind, r.feet);
  assert.ok(finite(core.men.get(r.id)));
});

test("a cut into the tape lands on his feet", (t) => {
  const spec = slow();
  if (!spec) return t.skip("no settled catch among the plays tried");
  const { play, s, id } = thrown(spec);
  for (let i = 0; i < 500 && left(s) > -1 && !play.over; i++) play.tick();
  const at = s.catchFrom.t, hide = nearby(s), core = make();
  let now = 1;
  const show = (sec) => {
    const n = play.frames.length, x = Math.max(0, Math.min(n - 1, sec * 60 - 1)), i = Math.floor(x), f = play.frames[i];
    play.show(i);
    const tape = { t: (x + 1) / 60, step: i, fraction: x - i, phase: ["live", "air", "yac", "dead"][f[f.length - 1]] || "live", holding: false, paused: false, duration: n / 60 };
    now += DT;
    core.update({ state: M.view.replayViewState(s, tape), theme: M.theme, now, lead: 0, replay: true, tape, hide });
    assert.equal(core.layerErrors.length, 0, core.layerErrors[0] && String(core.layerErrors[0].err.stack));
    const m = core.men.get(id);
    assert.ok(finite(m));
    return m;
  };
  for (const [off, mode] of [[-0.1, "go"], [0.1, "held"], [-0.3, "go"]]) {
    const m = show(at + off);
    assert.equal(m.catcher.mode, mode);
    const low = Math.min(...m.sk.sides.map((S) => m.fk.gp[S.foot * 3 + 1]));
    assert.ok(low > 0 && low < 0.4, `lowest foot ${low} at ${off}`);
  }
});

test("he goes to the ground after a ball beyond him and gets back up", (t) => {
  const fits = (o) => o.T > 0.6 && o.v > 5 && o.src > 2.5 && o.dd > 1.8 && o.dr > 1 && o.dr < 3.2 && /off target|overthrown|uncatchable/.test(o.why);
  let low = 9, down = false, end = 0, r = null, tried = 0, again = "";
  // (Not every such miss is dived for.)
  for (const beyond of [3, 4, 5]) for (const spec of DEEP) {
    if (tried >= 4 || (r && r.dive)) break;
    const o = outcome(spec, beyond);
    if (!o || !fits(o)) continue;
    tried++;
    r = watch(spec, { fps: 30, after: M.dive.DIVE_END + 0.2, beyond, each: ({ m, C, s, since }) => {
      end = m.fk.gp[4];
      if (since > 0.5 && since < 1) { low = Math.min(low, end); down ||= !!m.intent.down; }
      // Cut into the same fall once he has slowed.
      if (!again && since > 0.9) {
        const core = make();
        core.update({ state: s, theme: M.theme, now: 1, lead: 0, cut: true, hide: nearby(s) });
        again = core.men.get(m.id).catcher?.dive.kind || "none";
      }
      return since >= 0 && !(C && C.dive.on) && since < 0.1;
    } });
    if (!r.dive) { low = 9; down = false; again = ""; }
  }
  if (!r) return t.skip("no overthrow among the plays tried");
  assert.equal(r.dive, "layout");
  assert.ok(down && low < 0.5, `hips ${low} on the turf`);
  assert.equal(again, "layout", "a cut into the fall finds it");
  assert.ok(end > 0.7, `hips ${end} back up`);
  assert.ok(!r.core.men.get(r.id).catcher.dive.on);
});

test("where he meets the ball is foreseen from the throw alone, and remembered after it", (t) => {
  const spec = deep() || slow();
  if (!spec) return t.skip("no catch among the plays tried");
  const { play, s, id } = thrown(spec), b = s.ball, me = s.byId[id];
  for (let i = 0; i < 400 && left(s) > 0.5; i++) play.tick();
  const f = { key: b.releaseT, T: b.T, skew: 0, tx: b.target.x, ty: b.target.y, fx: b.from.x, fy: b.from.y, settle: Math.min(b.T + DT, Math.max(b.T, Math.ceil((b.releaseT + b.T) / DT - 1e-4) * DT - b.releaseT)) };
  const views = new Map(), refuse = (_, k) => { throw new Error(`wrote ${String(k)}`); };
  const view = (o) => {
    if (!o || typeof o !== "object" || ArrayBuffer.isView(o) || o instanceof Map || o instanceof Set) return o;
    if (!views.has(o)) views.set(o, new Proxy(o, { get: (q, k) => view(q[k]), set: refuse, deleteProperty: refuse, defineProperty: refuse }));
    return views.get(o);
  };
  const guess = M.flight.arrival(f, view(s), view(me), {});
  assert.deepEqual(guess, M.flight.arrival(f, s, me, {}));
  // A defender running with him is foreseen off the receiver handed over.
  const seen = { ...f, rec: { p: view(me) } }, runs = { ...f, rec: { p: me } };
  let near = null, nd = 3, his = null, stood = null;
  for (const d of s.defense) {
    const g = M.flight.arrival(seen, view(s), view(d), {}, true);
    assert.deepEqual(g, M.flight.arrival(runs, s, d, {}, true));
    const far = Math.hypot(g.x - f.tx, g.y - f.ty);
    if (far < nd && M.flight.breaks(s, d)) { nd = far; near = d; his = g; }
  }
  if (s.physics === 2 && b.aim) {
    // Beaten by the throw, he is foreseen at the spot short of it.
    const was = b.short, off = { x: b.target.x + (b.target.x < 26 ? 1.2 : -1.2), y: b.target.y };
    b.short = null;
    const there = M.flight.arrival({ ...f, tx: off.x, ty: off.y }, s, me, {});
    b.short = { miss: 1.2, beaten: true, ...off, gap: 1.2 };
    assert.deepEqual(M.flight.arrival(f, view(s), view(me), {}), there, "he heads for the spot short of the ball");
    const own = M.flight.ownOff({ ...f, short: b.short, wide: 0 }, off.x, off.y);
    assert.ok(own < 1, `a defender counts him ${own} yd off`);
    delete b.short;
    M.flight.arrival(f, view(s), view(me), {});
    b.short = was;
  }
  let last = me;
  for (let i = 0; i < 120 && s.ball.state === "air"; i++) {
    last = { x: me.x, y: me.y, vx: me.vx, vy: me.vy };
    if (near) stood = { x: near.x, y: near.y };
    play.tick();
  }
  if (stood) assert.ok(Math.hypot(stood.x - his.x, stood.y - his.y) < 0.5, `defender foreseen ${Math.hypot(stood.x - his.x, stood.y - his.y)} yd off`);
  assert.ok(Math.hypot(last.x - guess.x, last.y - guess.y) < 0.4, "foreseen near where he was");
  for (let i = 0; i < 12; i++) play.tick();
  const was = {};
  if (s.physics === 2 && s.catchInfo && s.catchInfo.style) {
    assert.ok(M.flight.ranInto(s, me, was));
    assert.ok(Math.hypot(was.vx - last.vx, was.vy - last.vy) < 1.5, "remembered how he ran into it");
  }
});
