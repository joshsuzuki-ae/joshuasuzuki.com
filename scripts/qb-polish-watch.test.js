// The live helmet camera around a throw and after a handoff
// (qb/fp/js/camera/watch*.js).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { command, createSnap, step } from "../qb/js/sim/engine.js";
import { KNOBS } from "../qb/js/sim/knobs.js";
import { createRunFilm } from "../qb/js/sim/run-film.js";
import { startSnap } from "../qb/js/sim/game.js";
import { practiceScenario, defaultSeed } from "../qb/fp/js/screen-practice.js";
import { SNAP_OPTIONS } from "../qb/fp/js/options.js";
import * as v from "../qb/fp/js/view.js";
import { OVER, overLimit, clearHeight } from "../qb/fp/js/camera/watch.js";
import { TURN, leaveFor, swing } from "../qb/fp/js/camera/watch-turn.js";
import { LEAN, hidden, leanFor } from "../qb/fp/js/camera/watch-sight.js";
import { openedBy } from "../qb/fp/js/camera/watch-open.js";
import { createInput } from "../qb/fp/js/controls/input.js";
import { createControlSettings } from "../qb/fp/js/controls/settings.js";
import { centeredTarget } from "../qb/fp/js/controls/aim.js";
import { RUN, OUTSIDE, createRun, startRun, breakOut, leadOut } from "../qb/fp/js/camera/watch-run.js";
import { CLEARING, createClearing, startClearing, stepClearing } from "../qb/fp/js/camera/watch-clear.js";
import { DT, DOWNFIELD, camera, see, onScreen, finite } from "./qb-camera-plays.js";

function staged(concept, formation = "gunTrips", more = {}) {
  const s = createSnap({ seed: 11, knobs: KNOBS, auto: false, ballX: 26.67, dir: 1, formation, concept, coverage: "cover2", los: 40, down: 1, togo: 10, ...SNAP_OPTIONS, playerEyes: true, ...more });
  command(s, { type: "set" });
  for (let i = 0; i < 900 && s.phase === "presnap"; i++) {
    command(s, { type: "hut" });
    step(s);
  }
  assert.equal(s.phase, "live");
  return s;
}
const frame = (c, s, dt = DT) => {
  v.updateView(c.view, s, see(c.ctx, s), dt);
  v.cameraOf(c.view, 0, c.cam, c.ctx.aspect);
  assert.ok(finite(c.cam));
  return c.cam;
};
const read = (s, key) => s.reads.map((r) => s.byId[r.id]).find((p) => p.routeKey === key);

// Plays a throw pressed at `at`, calling `each` after every frame.
function thrown(s, id, at, cams, each, fps = 60) {
  let done = false, t = 0;
  const dt = 1 / fps;
  for (let i = 0; i < fps * 12 && s.phase !== "dead"; i++) {
    if (s.phase === "live") {
      if (s.drop.rpo && s.t < s.drop.mesh && !s.pullRequested) command(s, { type: "pull" });
      if (!done && s.t >= at) done = command(s, { type: "throw", id, throwType: "bullet" });
    }
    for (t += dt; t >= DT - 1e-9; t -= DT) step(s);
    for (const c of cams) frame(c, s, dt);
    if (each(s) === false) break;
  }
}

test("a short throw is watched from his eyes and a deep one rises gently", () => {
  assert.equal(overLimit(10), 0);
  assert.equal(overLimit(13), 0);
  assert.ok(overLimit(20) > 0.5 && overLimit(40) <= OVER.most);
  const lift = (concept, key, at) => {
    const s = staged(concept, "gunDoubles");
    const c = camera();
    const p = s.offense.find((m) => key.includes(m.routeKey));
    let top = 0, climb = 0, was = null, far = 0;
    thrown(s, p.id, at, [c], () => {
      if (s.phase === "live") return;
      if (s.phase !== "air") return false;
      far = Math.hypot(s.throwInfo.aim.x - s.throwInfo.qb.x, s.throwInfo.aim.y - s.throwInfo.qb.y);
      top = Math.max(top, c.view.z - 1.8);
      if (was !== null) climb = Math.max(climb, (c.view.z - was) / DT);
      was = c.view.z;
    });
    return { top, climb, far };
  };
  const short = lift("rpoSlants", ["slant"], 0.8);
  assert.ok(short.far > 0 && short.far < OVER.none, `a short throw (${short.far})`);
  assert.ok(short.top < 1e-6, `no lift (${short.top})`);
  const deep = lift("verts", ["go", "seam"], 2.6);
  assert.ok(deep.far > 26, `a deep throw (${deep.far})`);
  assert.ok(deep.top > 0.6 && deep.top <= OVER.most + 1e-6, `lifts ${deep.top}`);
  assert.ok(deep.climb < 2, `climbs at ${deep.climb} yd/s`);
});

test("a turn keeps under its cap and a quick target is left off the middle", () => {
  const k = { x: 0, v: 0, a: 0 };
  let peak = 0;
  for (let i = 0; i < 180; i++) peak = Math.max(peak, (swing(k, 1.2, 0, DT, TURN.top), k.v));
  assert.ok(peak <= TURN.top + 1e-9 && Math.abs(k.x - 1.2) < 0.01);
  assert.ok(leaveFor(0.8, 0.6, 0.6, 0.8) > 0.2);
  assert.equal(leaveFor(0.8, 2.5, 2.5, 0.8), 0);
});

test("a lean clears the look and keeps to one side", () => {
  const man = (id, x, y, pos = "OL") => ({ id, x, y, vx: 0, vy: 0, pos });
  const qb = man("qb", 20, 10, "QB"), a = man("a", 20.15, 14);
  const s = { qb, phase: "air", offense: [qb, a], defense: [] };
  const before = hidden(s, 20, 10, 1.8, 20, 30, null);
  assert.ok(before > 0.5);
  const l = leanFor(s, 20, 10, 1.8, 20, 30, null, 0);
  assert.ok(l < 0 && -l <= LEAN.most && hidden(s, 20 + l, 10, 1.8, 20, 30, null) < before);
  a.x = 19.6;
  assert.ok(leanFor(s, 20, 10, 1.8, 20, 30, null, 0, -0.3) <= 0, "never swings across");
});

test("men drawn close to the lens count as in the way", () => {
  const qb = { id: "qb", x: 20, y: 10, pos: "QB" };
  const s = { qb, offense: [qb], defense: [{ id: "d", x: 20, y: 11.1, pos: "EDGE" }] };
  assert.ok(hidden(s, 20, 10, 1.8, 20, 22, null) > 0.5);
  assert.ok(clearHeight(s, 20, 10, 1.8, 20, 22, null) > 2.1);
});

// A short catch, then everyone held where `place` puts them.
function afterCatch(place, each, seconds = 1.5) {
  for (const at of [0.8, 1, 1.2, 1.5]) {
    const s = staged("rpoSlants", "gunDoubles");
    const c = camera();
    let air = 0;
    thrown(s, s.offense.find((m) => m.routeKey === "slant").id, at, [c], () => {
      if (s.phase !== "air") return;
      air = Math.max(air, c.view.z - 1.8);
      // Stop short of the catch, to arrange the field before it is seen.
      if (s.t - s.throwInfo.t < s.ball.T - 0.05) return;
      for (let i = 0; i < 30 && s.phase === "air"; i++) step(s);
      return false;
    });
    if (s.phase !== "yac") continue;
    assert.ok(air < 1e-6, `no lift in flight (${air})`);
    const man = s.byId[s.carrier], eye = { x: c.ctx.eye[0], y: c.ctx.eye[1] };
    const rest = [...s.offense, ...s.defense].filter((p) => p !== s.qb && p !== man);
    for (const p of [...rest, man, s.qb]) Object.assign(p, { vx: 0, vy: 0 });
    for (const p of rest) Object.assign(p, { x: eye.x, y: eye.y - 20 });
    Object.assign(man, { x: eye.x, y: eye.y + 11, carry: null });
    // (Still running: the view chooses before contact.)
    s.tackle = s.struggle = null;
    place(rest.filter((p) => p.pos === "OL"), eye, man);
    for (let i = 0; i < seconds * 60; i++) {
      s.t += DT;
      frame(c, s);
      each(c, s, eye, i * DT);
    }
    return c;
  }
  assert.fail("no catch");
}

test("after a short catch the view stays down when clear and rises gently when a wall of men hides him", () => {
  afterCatch(() => {}, (c) => assert.ok(c.view.z - 1.8 < 1e-6, "clear: at eye level"));
  let was = 1.8, climb = 0, early = 0;
  const wall = (men, eye) => men.forEach((p, i) => Object.assign(p, { x: eye.x + (i - 2) * 0.9, y: eye.y + 2.2 }));
  const c = afterCatch(wall, (c, s, eye, t) => {
    climb = Math.max(climb, (c.view.z - was) / DT);
    was = c.view.z;
    if (t < 0.4) early = c.view.z - 1.8;
  });
  assert.ok(early > 0.1, `sets off promptly (${early})`);
  assert.ok(c.view.z - 1.8 > 0.35 && c.view.z - 1.8 <= CLEARING.lift + 1e-6, `rises ${c.view.z - 1.8}`);
  assert.ok(climb < 2.4, `climbs at ${climb} yd/s`);
});

test("after the catch a lean goes round one man, keeps off bodies and holds through the tackle", () => {
  const man = (id, x, y, pos = "OL") => ({ id, x, y, vx: 0, vy: 0, pos });
  const run = (others, hit = 90) => {
    const qb = man("qb", 20, 10, "QB"), c = man("c", 20, 22, "WR");
    const s = { qb, t: 3, phase: "yac", offense: [qb, c, ...others], defense: [] };
    const o = createClearing();
    startClearing(o, 20, 10, 20, 10, c, 0);
    for (let i = 0; i < 90; i++) stepClearing(o, s, c, i >= hit ? { x: 20, y: 22 } : null, i >= hit, 20, 10, 1.8, DT, false);
    return { o, s };
  };
  for (const hit of [90, 45]) {
    const { o, s } = run([man("a", 20.25, 12.5)], hit);
    assert.ok(o.x < 19.7 && o.x >= 20 - CLEARING.lean - 1e-6, `leans left (${o.x})`);
    assert.ok(hidden(s, o.x, o.y, 1.8 + o.up, 20, 22, "c") < 0.3);
  }
  // Brought down at once, nothing new is begun.
  const down = run([man("a", 20.25, 12.5)], 0).o;
  assert.deepEqual([down.x, down.y, down.up], [20, 10, 0]);
  // With a man standing where that lean would go, it doesn't go there.
  const beside = man("b", 18.8, 10);
  const { o } = run([man("a", 20.25, 12.5), beside]);
  assert.ok(Math.hypot(o.x - beside.x, o.y - beside.y) > CLEARING.room - 0.05, "keeps off the body beside him");
  const clear = run([]).o;
  assert.deepEqual([clear.x, clear.y, clear.up], [20, 10, 0]);
});

test("while the view is opened, Space and the lit man follow the drawn view", () => {
  const s = staged("rpo");
  const c = camera("helmet", { opens: true });
  const app = { look: { yaw: 0, pitch: 0 }, lookSource: "keys", mouseLook: v.createMouseLook(), held: {}, visibleTargets: s.offense.filter((p) => v.eligible(s, p)).map((p) => ({ id: p.id, x: 0, y: 0 })), aimId: null, ease: null, touch: false, state: s };
  const input = createInput({ app, view: c.view, values: createControlSettings().values, now: () => 0, manual: () => true });
  command(s, { type: "pull" });
  let n = 0;
  for (let i = 0; i < 100 && s.phase === "live"; i++) {
    step(s);
    // He turns on toward the bubble man.
    const man = read(s, "bubble");
    if (s.t > 0.8) app.look.yaw = c.ctx.look.yaw = c.ctx.look.yaw + Math.sign(v.angleDiff(DOWNFIELD, Math.atan2(man.y - s.qb.y, man.x - s.qb.x))) * 0.02;
    frame(c, s);
    const off = openedBy(c.view);
    assert.ok(Math.abs(off - v.angleDiff(c.view.yaw, c.cam.yaw)) < 1e-9);
    const want = centeredTarget(s, DOWNFIELD + app.look.yaw + off, { was: input.st.lit });
    assert.equal(input.choose(s), want ? want.id : null);
    if (want) n++;
  }
  assert.ok(n > 0, "someone is lit");
});

test("the RPO bubble opens into view and the turn starts when the throw is pressed, on the drawn camera only", () => {
  const s = staged("rpo");
  const p = read(s, "bubble");
  const c = camera("helmet", { opens: true }), plain = camera("helmet", { polish: false });
  let early = null, peak = 0, was = null, last = null, jump = 0, live = true;
  thrown(s, p.id, 0.8, [c, plain], () => {
    if (s.phase === "live") {
      assert.deepEqual([c.view.yaw, c.view.pitch, c.view.z], [plain.view.yaw, plain.view.pitch, plain.view.z]);
      if (s.t > 0.75 && !early) early = onScreen(c.cam, c.ctx.aspect, p.x, p.y, 1.2).x;
    } else if (s.phase !== "air") return false;
    if (was !== null) {
      const d = Math.abs(v.angleDiff(was, c.cam.yaw));
      peak = Math.max(peak, d / DT);
      if (live && s.phase === "air") jump = d;
    }
    live = s.phase === "live";
    was = c.cam.yaw;
    if (!live) last = onScreen(c.cam, c.ctx.aspect, s.ball.target.x, s.ball.target.y, 1.2).x;
  });
  assert.ok(Math.abs(early) < 1, `in view before the press (${early})`);
  assert.ok(peak <= TURN.most + 0.05, `peaks at ${peak} rad/s`);
  assert.ok(jump <= peak * DT + 1e-9, "no jump at the release");
  assert.ok(Math.abs(last) < 0.8, `in view at the catch (${last})`);
});

test("with the opening turn off, and on a shovel, the drawn view keeps its place", () => {
  const s = staged("rpo");
  const off = camera();
  for (let i = 0; i < 50; i++) {
    step(s);
    frame(off, s);
  }
  assert.equal(off.cam.yaw, off.view.yaw);

  const t = staged("shovel", "gunTrey");
  const key = t.byId[t.conflictId];
  const c = camera("helmet", { opens: true, softLook: true });
  const to = v.openingYaw(t, c.ctx.aspect);
  const side = Math.sign(v.angleDiff(DOWNFIELD, Math.atan2(key.y - t.qb.y, key.x - t.qb.x)));
  command(t, { type: "pull" });
  for (let i = 0; i < 50; i++) {
    if (t.t >= 0.15) c.ctx.eased = c.ctx.look.yaw += (to - c.ctx.look.yaw) * (1 - Math.exp(-DT * 16));
    step(t);
    frame(c, t);
    assert.ok(side * v.angleDiff(DOWNFIELD, c.cam.yaw) > -0.03, "never away from the defender read");
  }
  assert.ok(Math.abs(onScreen(c.cam, c.ctx.aspect, key.x, key.y, 2).x) < 1);
  const held = { ...c.cam };
  assert.deepEqual(frame(c, t, 0), held, "a held frame holds");
});

// A shovel with the page's own opening turn, from a look `pre` toward the
// defender read. `steer(t, side)` adds the player's own turn each frame.
function shovel(pre, steer = () => 0, until = 1.4) {
  const game = { knobs: { ...KNOBS }, options: { terminology: "book", snapOptions: { ...SNAP_OPTIONS, playerEyes: true } } };
  const sc = practiceScenario("shovel", defaultSeed("shovel"), 0, { down: 1, togo: 10, los: 35, ballX: 26.67, quarter: 1, clock: 900, score: 0 }, game.knobs);
  const s = startSnap(game, { ...sc, analysis: null });
  command(s, { type: "set" });
  command(s, { type: "hut" });
  for (let i = 0; i < 300 && s.phase === "presnap"; i++) step(s);
  const key = s.byId[s.conflictId];
  const side = Math.sign(v.angleDiff(DOWNFIELD, Math.atan2(key.y - s.qb.y, key.x - s.qb.x)));
  const c = camera("helmet", { opens: true, softLook: true, aspect: 1.6 });
  const to = v.openingYaw(s, c.ctx.aspect);
  assert.ok(to * side < 0, "the page turns away from him");
  let look = (c.ctx.eased = pre * side), easing = true;
  c.ctx.look.yaw = look;
  frame(c, { ...s, phase: "presnap" });
  command(s, { type: "pull" });
  const rows = [];
  while (s.t < until && s.phase === "live") {
    const by = steer(s.t) * side * DT;
    if (by) { easing = false; look += by; }
    else if (easing && s.t >= 0.15) look = c.ctx.eased = look + (to - look) * (1 - Math.exp(-DT * 16));
    c.ctx.look.yaw = look;
    step(s);
    frame(c, s);
    rows.push({ t: s.t, look: look * side, drawn: v.angleDiff(DOWNFIELD, c.cam.yaw) * side, x: Math.abs(onScreen(c.cam, c.ctx.aspect, key.x, key.y, 2).x) });
  }
  return (t) => rows.find((r) => r.t >= t) || rows[rows.length - 1];
}

test("shovel framing holds from a look a little toward the defender read", () => {
  for (const pre of [0.07, 0.12, -0.1]) {
    const at = shovel(pre);
    assert.ok(at(0.6).look < -0.1 && at(0.6).drawn > -0.01, `from ${pre}: drawn ${at(0.6).drawn}`);
    assert.ok(at(0.8).x < 1);
  }
});

test("steering on a shovel moves the view one for one and stops with the hand", () => {
  for (const way of [1, -1]) for (const from of [0.3, 0.7]) {
    const at = shovel(0, (t) => (t >= from && t < from + 0.25 ? way * 1.2 : 0));
    const a = at(from), b = at(from + 0.35), c = at(from + 0.65);
    const input = c.look - a.look, moved = c.drawn - a.drawn;
    assert.ok(Math.abs(moved - input) < 0.05, `way ${way} at ${from}: ${moved} for ${input}`);
    assert.ok(Math.abs(c.drawn - b.drawn) < 0.02, `no drift after (${c.drawn - b.drawn})`);
  }
});

test("after a handoff the camera stays with the runner", () => {
  for (const formation of ["iPro", "gunDoubles"]) {
    const s = staged("zoneRun", formation, { runType: "insideZone", kill: "stick" });
    const c = camera();
    let film = null, from = null, back = 0, n = 0, seen = 0;
    for (let i = 0; i < 900 && !(film && film.done); i++) {
      if (film) film.step(DT);
      else step(s);
      if (!film && s.phase === "dead") film = createRunFilm(s);
      frame(c, s);
      if (!film) continue;
      from ||= { ...c.view };
      back = Math.max(back, from.y - c.view.y);
      const rb = s.byId[s.carrier];
      if (film.t > 0.8) {
        n++;
        if (Math.abs(onScreen(c.cam, c.ctx.aspect, rb.x, rb.y, 1.1).x) < 0.7) seen++;
      }
    }
    assert.ok(film && n > 10, "a handoff was run");
    assert.ok(back < 0.4, `${formation}: goes back ${back} yd`);
    assert.ok(seen > n * 0.9, `${formation}: runner in view ${seen}/${n}`);
    assert.ok(c.view.z - 1.8 <= RUN.lift + 1e-6 && c.view.z - 1.8 > 0.4);
  }
});

test("only an RPO run breaking outside starts the turn early", () => {
  const wide = (runType, yaw = DOWNFIELD) => {
    const s = { qb: { vx: 0, vy: 0 }, los: 40, ballX: 26, rpoRun: { fam: "rpo", side: 1, runType } };
    const r = createRun();
    startRun(r, s, 26, 35, false);
    breakOut(r, s, yaw, 0.85);
    return r;
  };
  const r = wide("wideZone");
  assert.ok(r.wide > 0.9 && leadOut(r) > 0);
  r.t = OUTSIDE.time;
  assert.equal(leadOut(r), 0);
  assert.equal(wide("insideZone").wide, 0);
  assert.equal(wide("wideZone", 0.7).wide, 0, "already looking that way");
});

test("the same turn at 30 and 120 frames a second", () => {
  const at = (fps) => {
    const s = staged("rpo");
    const c = camera("helmet", { opens: true });
    let yaw = 0;
    thrown(s, read(s, "bubble").id, 0.6, [c], () => {
      yaw = c.cam.yaw;
      if (s.t >= 1.5) return false;
    }, fps);
    return yaw;
  };
  assert.ok(Math.abs(v.angleDiff(at(30), at(120))) < 0.08);
});

test("the page asks for it", () => {
  const main = fs.readFileSync(new URL("../qb/fp/js/main.js", import.meta.url), "utf8");
  assert.match(main, /viewCtx\.opens = !!ctl\.openingTurn;/);
  assert.match(main, /if \(opening\) viewCtx\.eased = look\.yaw;/);
  assert.match(main, /aimedReceiver\(s, yaw \+ opened,/);
  assert.match(main, /aimed: seen \? seen\.id : null/);
  assert.match(main, /if \(aimed\) command\(s, \{ type: "look", id: aimed\.id \}\);/);
});
