// A blocker still easing out of his set when live play is left for the
// replay goes on from where he was recorded (qb/gfx/anim/pairs/fight/watch.js).
// Each showing of the aftermath walks him from the whistle anew, so he
// used to jump back toward it where the recording was taken up again.
import test from "node:test";
import assert from "node:assert/strict";
import { createSession, rescale } from "../qb/gfx/anim/pairs/director.js";
import { APPROACHES, init } from "../qb/gfx/anim/pairs/approaches/index.js";
import { createSet } from "../qb/gfx/anim/pairs/fight/set.js";

const DT = 1 / 60, WALK = 4; // yards a second he walks on after the whistle
await init();

// A sack far from a blocker waiting in his set.
function rig(scale = 1) {
  const man = (id, side, pos, x, y, o) => ({ id, side, pos, x: x * scale, y: y * scale, vx: 0, vy: 0, facing: side === "O" ? Math.PI / 2 : -Math.PI / 2, ...o });
  const q = man("q", "O", "QB", 26, 34), b = man("b", "O", "OL", 18, 39, { block: { engaged: false } }), d = man("d", "D", "DL", 26.5, 34.9);
  const s = { phase: "live", t: 0, los: 40 * scale, togo: 10 * scale, qb: q, carrier: "q", ball: { state: "held" }, offense: [q, b], defense: [d], byId: { q, b, d } };
  const own = {};
  for (const p of [q, b, d]) own[p.id] = rescale(createSet({ seed: 9, build: p === q ? "quarterback" : "lineman" }).step({ x: p.x / scale, y: p.y / scale, vx: 0, vy: 0, yaw: p.facing, foes: [], around: [] }).clone(), scale);
  const C = createSession(APPROACHES.keyed, { lone: true, sets: true, between: true, fade: 0.3 });
  const draw = (deadFor, more) => {
    const gone = deadFor * WALK * scale;
    const read = (id) => (id === "b" ? own.b.clone().shift([0, gone, 0]) : own[id]);
    const look = (id) => { const p = s.byId[id]; return { x: p.x, y: p.y + (p === b ? gone : 0), vx: 0, vy: p === b && s.phase === "dead" ? WALK * scale : 0, yaw: p.facing, set: p === b, down: false }; };
    return C.update({ state: s, live: s, frame: { steadyEye: true }, dt: DT, scale, deadFor, look, ...more }, read);
  };
  for (let i = 0; i <= 90; i++) { s.t = i * DT; draw(0); }
  assert.equal(C.slots.get("b").kind, "set");
  Object.assign(s, { phase: "dead", result: { kind: "sack", by: "d", yards: -6 } });
  const R = { C, s };
  R.live = (n) => { for (let i = 0; i < n; i++) draw(i * DT); };
  // One showing of the aftermath, on a copy of the state of its own.
  R.after = (n, from = 0) => {
    C.paceFall(s);
    const copy = { ...s, result: { ...s.result } };
    for (let i = 0; i < n; i++) draw(from + i * DT, { state: copy, live: copy, frame: { steadyEye: true, pacedFall: true }, replay: true, cut: !i });
  };
  // Where he was recorded on each tick past the whistle.
  R.path = () => {
    const rec = C.recording, W = Math.round(rec.deadAt * 60), tr = rec.tracks.find((x) => x.id === "b" && x.kind === "set");
    // The ground spot of each recorded tick.
    return tr.rows.slice(W - tr.from).map((_, j) => rec.at((W + j) / 60).get("b").pose.root.slice(0, 2).map((v) => v / scale));
  };
  return R;
}

function smooth(path, what) {
  assert.ok(path.length > 25, `${what}: his way out of the set is recorded whole (${path.length})`);
  for (let i = 1; i < path.length; i++) {
    const hop = Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]);
    assert.ok(hop < 1.5 * WALK * DT, `${what}: hops ${hop.toFixed(2)} yd on tick ${i}`);
  }
  // And he still travels with the man underneath.
  const gone = path.at(-1)[1] - path[0][1];
  assert.ok(gone > 0.25 * WALK * DT * path.length, `${what}: travels only ${gone.toFixed(2)} yd`);
}

test("leaving live play mid-ease does not throw a blocker back", () => {
  for (const scale of [1, 1.5]) for (const n of [6, 15, 24]) {
    const R = rig(scale);
    R.live(n);
    R.after(60);
    smooth(R.path(), `${n} live frames at scale ${scale}`);
  }
});

test("a second showing taking over from the first carries on as well", () => {
  const R = rig();
  R.live(5);
  R.after(6);
  R.after(60);
  smooth(R.path(), "second showing");
});

test("a showing that opens further on carries on too", () => {
  const R = rig();
  R.live(5);
  R.after(40, 0.3);
  smooth(R.path(), "opened late");
});
