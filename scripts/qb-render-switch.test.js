// QB1's camera on the new renderer when it first sees a play part way
// through, as when Enhanced graphics are chosen in the settings mid-game.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const load = (file) => import(pathToFileURL(path.join(root, file)).href);
const [{ createDirector }, { createCamera, roomy }, { basis, project }, { PLAYS, createPlay }, { command, step, DT }] = await Promise.all(
  ["qb/gfx/camera/director.js", "qb/gfx/qb1/camera.js", "qb/gfx/camera/geom.js", "scripts/gfx-preview/plays.js", "qb/js/sim/engine.js"].map(load),
);

const MENU = { left: 0.04, right: 0.96, top: 0.08, bottom: 0.6 };
const OPEN = { left: 0.02, right: 0.98, top: 0.08, bottom: 0.85 };
const CARD = { ...OPEN, right: 0.67 };
const POSE = ["x", "y", "z", "lx", "ly", "lz", "fov"];

const play = (id, pick) => {
  const spec = PLAYS.find((p) => p.id === id);
  const day = JSON.parse(fs.readFileSync(path.join(root, `scripts/fixtures/first-snaps/${spec.date}.json`), "utf8"));
  return createPlay(day, { ...spec, pick: pick || spec.pick, pre: 0.1 });
};
const sound = (c, what) => {
  for (const k of POSE) assert.ok(Number.isFinite(c[k]), `${what}: ${k} is ${c[k]}`);
  assert.ok(c.z > 1 && c.z < 200 && c.fov > 10 && c.fov < 100, `${what}: ${JSON.stringify(c)}`);
};
const apart = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const framed = (c, who, r, aspect, what) => {
  const q = project(basis(c, aspect, {}), who.x, who.y, 1, {});
  assert.ok(q.u >= r.left && q.u <= r.right && q.v >= r.top && q.v <= r.bottom, `${what}: subject at ${q.u}, ${q.v}`);
};

// A camera as QB1 drives it, made under the menu.
function camera(s, aspect = 1.6) {
  const page = { covered: true, paused: true }, c = {};
  const cam = createCamera({ lead: () => 0, scale: () => 1, veiled: () => true, page: () => page, size: () => [1280, 800] });
  const C = {
    c, mode: "broadcast",
    go(safe, dt = 0.05, more = {}) {
      cam.ease(c, cam.goal(C.mode, s, { aspect, huddle: false, replay: false, routes: null, safe, figScale: 1, ...more }), dt, false);
      sound(c, `${s.phase} at ${s.t.toFixed(2)}`);
      return { ...c };
    },
    hold(safe, n = 40, more) { for (let i = 0; i < n; i++) C.go(safe, 0.05, more); return { ...c }; },
    resume(safe = OPEN, more) { page.covered = page.paused = false; return C.go(safe, 0.05, more); },
  };
  return C;
}

test("a camera that first sees a finished play keeps a sound shot when the menu closes", () => {
  const kinds = new Set();
  for (const { id } of PLAYS) {
    const s = play(id).finish().state;
    kinds.add(s.result.kind);
    for (const aspect of [1.6, 1]) {
      const C = camera(s, aspect);
      C.go(MENU, 0);
      C.go(MENU);
      C.resume(CARD);
      const shot = C.hold(CARD);
      const want = { ...createDirector().update(s, null, { dt: 0, aspect, safe: roomy(CARD), cut: true, veiled: true }) };
      assert.ok(apart(shot, want) < 0.05, `${id}: settles on the shot a camera cut to there would take`);
      framed(shot, s.byId[want.subject], CARD, aspect, id);
      C.hold(OPEN);
      assert.ok(apart(C.hold(CARD), shot) < 0.05, `${id}: the same place however often`);
    }
  }
  assert.ok(kinds.has("complete") && kinds.has("sack") && kinds.has("int"), [...kinds].join());
});

test("leaving All-22 or the teach tape after the whistle, and then resizing, keeps a sound shot", () => {
  for (const id of ["pass", "deep", "pick"]) {
    const P = play(id), s = P.state, dir = createDirector();
    const go = (o) => { const p = { ...dir.update(s, null, { dt: 0.05, aspect: 1.6, safe: OPEN, ...o }) }; sound(p, id); return p; };
    go({ mode: "all22" });
    while (!P.over) { for (let i = 0; i < 3; i++) P.tick(); go({ mode: "all22" }); }
    const cut = go({});
    for (let i = 0; i < 40; i++) go({ safe: CARD });
    let back;
    for (let i = 0; i < 40; i++) back = go({});
    assert.ok(apart(cut, back) < 0.05, id);
    for (let i = 0; i < 40; i++) go({ aspect: 1.3 });

    const C = camera(s);
    C.go(MENU, 0, { replay: true });
    C.resume(OPEN, { replay: true });
    C.hold(OPEN, 5, { replay: true });
    C.hold(OPEN, 5);
    C.hold(CARD);
  }
});

test("a camera that joins a play at any moment films the rest of it", () => {
  const seen = new Set();
  for (const id of ["pass", "deep", "pick", "sack"]) {
    const P = play(id), s = P.state, cams = [];
    let phase = "", since = 0;
    while (!P.over) {
      if (s.phase !== phase) { phase = s.phase; since = 0; }
      if (since === 0 || since === 12) {
        seen.add(phase);
        const C = camera(s);
        C.go(MENU, 0);
        C.resume();
        cams.push(C);
      }
      for (let i = 0; i < 3; i++) P.tick();
      since++;
      for (const C of cams) C.go(OPEN);
    }
    for (const C of cams) { C.hold(CARD, 30); C.mode = "all22"; C.hold(CARD, 3); C.mode = "broadcast"; C.hold(CARD, 3); C.hold(OPEN, 30); }
  }
  assert.deepEqual([...seen].sort(), ["air", "live", "presnap", "yac"]);
});

test("a camera that joins a huddle, a scramble, a throwaway or a delay of game keeps a sound shot", () => {
  const H = play("pass").state, huddle = camera(H);
  huddle.go(MENU, 0, { huddle: true });
  huddle.resume(CARD, { huddle: true });
  huddle.hold(OPEN);

  for (const [cmd, done] of [[{ type: "move", x: 0.6, y: 1, sprint: true }, (s) => s.qbRunner], [{ type: "throwAway" }, (s) => s.phase === "air"]]) {
    const P = play("deep", "hold"), s = P.state;
    P.until(() => s.phase !== "presnap" && s.t >= 0.5, "0.5 s");
    assert.ok(command(s, cmd), cmd.type);
    while (!done(s) && !P.over) P.tick();
    for (let i = 0; i < 10; i++) P.tick();
    assert.ok(done(s), cmd.type);
    const C = camera(s);
    C.go(MENU, 0);
    C.resume();
    for (let n = 0; !P.over && n < 800; n++) { for (let i = 0; i < 3; i++) P.tick(); C.go(OPEN); }
    assert.ok(P.over, cmd.type);
    C.hold(CARD);
    const late = camera(s);
    late.go(MENU, 0);
    late.resume(CARD);
    late.hold(CARD);
  }

  const D = play("pass", "hold").state;
  for (let n = 0; D.phase !== "dead" && n < 4000; n++) step(D, DT);
  assert.equal(D.result.kind, "delay");
  const C = camera(D);
  C.go(MENU, 0);
  C.resume(CARD);
  C.hold(CARD);
});
