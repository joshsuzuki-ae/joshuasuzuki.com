// QB1: a click anywhere on a receiver's drawn body picks him, however
// large the window draws him (qb/js/body-pick.js, playerAt() in main.js).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createCamera, updateBasis, project } from "../qb/js/render/camera.js";
import { BODY, bodyAt, drawnScale, standardScale } from "../qb/js/body-pick.js";
import { figureScale } from "../qb/gfx/qb1/backend.js";

const src = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const main = src("qb/js/main.js");
const lift = (re) => (main.match(re) || assert.fail(`main.js has no ${re}`))[0];
const CODE = `${lift(/function playerAt\(ev, filter\) \{[^]*?\n\}\n/)}${lift(/function figScale\(\) \{[^]*?\n\}\n/)}return playerAt;`;

// playerAt() as it was before bodies were added.
function before(app, sx, sy, filter) {
  const s = app.state;
  let best = null, bd = 26;
  for (const p of [...s.offense, ...s.defense]) {
    if (filter && !filter(p)) continue;
    const foot = project(app.cam, p.x, p.y, 0), head = project(app.cam, p.x, p.y, 1.9);
    if (!foot || !head) continue;
    const cy = (foot.y + head.y) / 2;
    const chip = app.chips && app.chips.find((c) => c.id === p.id);
    if (chip && sx >= chip.x1 - 3 && sx <= chip.x2 + 3 && sy >= chip.y1 - 3 && sy <= chip.y2 + 3) return p;
    const d = Math.hypot(sx - foot.x, (sy - cy) * 0.6);
    if (d < Math.max(18, foot.scale * 0.9) && d < bd) { bd = d; best = p; }
  }
  return best;
}

const man = (id, x, y, more = {}) => ({ id, x, y, side: "O", facing: Math.PI / 2, ...more });
const ours = (p) => p.side === "O";

// The real playerAt() over a broadcast camera. look: "new", "std" or "2d".
function rig(W, H, offense, { look = "new", defense = [], chips = [], mode = "broadcast", back = 30, pose = null } = {}) {
  const cam = Object.assign(createCamera(), { x: 26, y: 50 - back, z: back * 0.36, lx: 26, ly: 55, lz: 0, fov: 34, mode, ...pose });
  updateBasis(cam, W, H);
  const app = { cam, W, H, chips, state: { offense, defense } };
  const host = look === "2d" ? null : {};
  const canvas = { getBoundingClientRect: () => ({ left: 0, top: 0 }), parentNode: { querySelector: () => host } };
  const flat = mode === "all22" ? 1 : W < 600 ? 1.6 : 1.25;
  const scale = look === "new" ? figureScale(W / H, W) : look === "std" ? standardScale(mode, W, H) : flat;
  const lookState = () => (look === "2d" ? { name: "classic", stats: null } : { name: "gameday", stats: look === "new" ? { figures: scale } : { scale: 0.5 } });
  const env = { app, canvas, project, bodyAt, drawnScale, lookState };
  const playerAt = new Function(...Object.keys(env), CODE)(...Object.values(env));
  const at = (x, y, z = 0) => project(cam, x, y, z);
  const pick = (x, y) => playerAt({ clientX: x, clientY: y }, ours);
  return { app, scale, at, pick, was: (x, y) => before(app, x, y, ours) };
}

const SIZES = [[1280, 650], [1440, 900], [1920, 1080], [2560, 1440], [3840, 2160], [1100, 1000], [840, 600], [600, 900], [390, 844]];

test("every height of a receiver's body picks him at every window size, on every renderer", () => {
  for (const look of ["new", "std", "2d"]) for (const [W, H] of SIZES) for (const facing of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
    const r = man("a", 30, 52, { facing });
    const g = rig(W, H, [r], { look });
    const foot = g.at(r.x, r.y), top = g.at(r.x, r.y, 2.05 * g.scale), px = foot.scale * g.scale;
    for (let i = 0; i <= 20; i++) {
      const k = i / 20, x = foot.x + (top.x - foot.x) * k, y = foot.y + (top.y - foot.y) * k;
      for (const dx of [-0.15, 0, 0.15]) assert.equal(g.pick(x + dx * px, y), r, `${look} ${W}x${H} facing ${facing.toFixed(1)} at ${k}`);
    }
  }
});

test("the upper body of a large receiver was out of reach and now picks him", () => {
  const r = man("rb", 26, 48);
  const g = rig(1920, 1080, [r], { back: 20 });
  const q = g.at(r.x, r.y, 1.6);
  assert.equal(g.was(q.x, q.y), null);
  assert.equal(g.pick(q.x, q.y), r);
});

test("enlarged figures are measured at the size they are drawn", () => {
  const r = man("a", 26, 52);
  const g = rig(1600, 1500, [r]);
  assert.equal(g.scale, 1.3);
  const q = g.at(r.x, r.y, 2.0 * 1.3);
  assert.equal(g.pick(q.x, q.y), r);
  assert.equal(bodyAt(q.x, q.y, [r], ours, g.at, 1), null);
});

// The game's own cameras and receivers on the first snap of 2027-01-12 (reid).
const ENLARGED = [
  { W: 600, H: 762, scale: 1.75, pose: { x: 26.7, y: 16.8, z: 44.2, lx: 26.7, ly: 78.7, fov: 40 }, men: [[12, 63.3, 1.57], [18.9, 62.6, 1.57], [33.6, 63.3, 1.57], [41.3, 62.6, 1.57], [31.2, 59, 1.57]] },
  { W: 600, H: 752, scale: 1.75, pose: { x: 26.3, y: 22, z: 36.5, lx: 26.3, ly: 73.1, fov: 40 }, men: [[25.1, 68.2, 0.18], [33.6, 73, 1.57], [41.3, 74.3, 1.57], [30.9, 62, 1.43]] },
  { W: 840, H: 600, scale: 1.3, pose: { x: 26.5, y: 30.8, z: 12.1, lx: 26.5, ly: 66.1, fov: 34 }, men: [[25.1, 68.2, 0.18], [33.6, 73, 1.57], [41.3, 74.3, 1.57], [30.9, 62, 1.43]] },
];

test("just below the top of an enlarged receiver's helmet picks him, before and after the snap", () => {
  for (const look of ["new", "std"]) for (const { W, H, scale, pose, men } of ENLARGED) {
    const team = men.map(([x, y, facing], i) => man(`m${i}`, x, y, { facing }));
    const g = rig(W, H, team, { look, pose });
    assert.equal(g.scale, scale);
    let missed = 0;
    for (const r of team) for (const lean of [0, 0.45]) {
      const foot = g.at(r.x, r.y), head = g.at(r.x + Math.cos(r.facing) * lean * scale, r.y + Math.sin(r.facing) * lean * scale, 1.9 * scale);
      const x = head.x, y = head.y + 0.08 * Math.hypot(head.x - foot.x, head.y - foot.y);
      if (!g.was(x, y)) missed++;
      assert.equal(g.pick(x, y), r, `${look} ${W}x${H} ${r.id}`);
    }
    if (scale === 1.75) assert.ok(missed >= team.length, `${missed} missed before`);
  }
});

test("clicks that picked someone before pick the same man, and badges keep priority", () => {
  const men = [man("a", 24, 50), man("b", 24.8, 50.5, { facing: 0 }), man("c", 25.2, 54), man("d", 32, 56, { facing: Math.PI })];
  for (const [W, H] of [[1440, 900], [2560, 1440]]) {
    const probe = rig(W, H, men);
    const over = probe.at(24, 50, 1.9);
    const chips = [{ id: "c", x1: over.x - 20, x2: over.x + 20, y1: over.y - 10, y2: over.y + 10 }];
    const g = rig(W, H, men, { chips, defense: [man("x", 28, 52, { side: "D" })] });
    assert.equal(g.pick(over.x, over.y), men[2]);
    let kept = 0, added = 0;
    const lo = g.at(21, 48), hi = g.at(35, 58, 3);
    for (let x = lo.x; x < hi.x; x += 7) for (let y = hi.y; y < lo.y; y += 7) {
      const was = g.was(x, y), now = g.pick(x, y);
      if (was) { kept++; assert.equal(now, was); } else if (now) { added++; assert.equal(now.side, "O"); }
    }
    assert.ok(kept > 100 && added > 20, `${kept} kept, ${added} added`);
  }
});

test("where two bodies overlap in the added area the nearer one wins", () => {
  const a = man("a", 26, 50), b = man("b", 26.7, 50);
  const g = rig(2560, 1440, [a, b]);
  const A = g.at(a.x, a.y, 1.9), B = g.at(b.x, b.y, 1.9);
  const mix = (k) => [A.x + (B.x - A.x) * k, A.y + (B.y - A.y) * k];
  assert.equal(g.was(...mix(0.4)), null);
  assert.equal(g.pick(...mix(0.4)), a);
  assert.equal(g.pick(...mix(0.6)), b);
  // One behind the other: the feet of the far man meet the near man's helmet.
  const far = man("far", 26, 50);
  const P = (x, y, z) => ({ x: 100, y: 400 - (y - 50) * 20 - z * 50, scale: 50 });
  const behind = man("behind", 26, 54);
  assert.equal(bodyAt(100, 302, [far, behind], null, P, 1), behind);
  assert.equal(bodyAt(100, 316, [behind, far], null, P, 1), far);
});

test("grass clear of a receiver stays empty", () => {
  const r = man("a", 26, 52);
  for (const [W, H] of SIZES) {
    const g = rig(W, H, [r]);
    const foot = g.at(r.x, r.y), top = g.at(r.x, r.y, BODY.tall * g.scale), px = foot.scale * g.scale;
    for (const [x, y] of [[foot.x + px, foot.y - px], [foot.x - px, foot.y - px], [top.x, top.y - 0.6 * px], [foot.x, foot.y + 0.4 * px]]) {
      assert.equal(bodyAt(x, y, [r], ours, g.at, g.scale), null, `${W}x${H}`);
      assert.equal(g.pick(x, y), g.was(x, y));
    }
  }
});

test("small figures, as on a phone, pick exactly as before", () => {
  const men = [man("a", 20, 50), man("b", 30, 56, { facing: 0 })];
  for (const look of ["new", "std", "2d"]) {
    const g = rig(390, 650, men, { look, back: 140 });
    assert.ok(g.at(20, 50).scale * g.scale < 15);
    for (const m of men) {
      const c = g.at(m.x, m.y, 1);
      for (let dx = -40; dx <= 40; dx += 2) for (let dy = -50; dy <= 50; dy += 2) assert.equal(g.pick(c.x + dx, c.y + dy), g.was(c.x + dx, c.y + dy), `${look} ${m.id} ${dx} ${dy} ${g.at(m.x, m.y).scale * g.scale}`);
    }
  }
});

test("the standard renderer's scale matches the one it draws with", () => {
  const text = /figScale: (\([^)]*\) => [^,]+),/.exec(src("qb/js/gameday/index.js"));
  assert.ok(text, "gameday/index.js names its figScale");
  const drawn = new Function(`return ${text[1]};`)();
  assert.match(src("qb/js/gameday/host.js"), /cam\.mode === "all22" \? 1 : figScale\(w \/ h, w\)/);
  for (const [W, H] of SIZES) {
    assert.equal(standardScale("broadcast", W, H), drawn(W / H, W));
    assert.equal(standardScale("all22", W, H), 1);
  }
});

test("the scale follows the renderer on screen without asking the standard one each time", () => {
  let host = {}, calls = 0, st = { name: "gameday", stats: { scale: 0.75 } };
  const canvas = { parentNode: { querySelector: () => host } }, cam = { mode: "broadcast" };
  const ask = () => drawnScale(canvas, cam, 1920, 1080, 1.25, () => (calls++, st));
  for (let i = 0; i < 5; i++) assert.equal(ask(), 1.14);
  assert.equal(calls, 1);
  host = {}; st = { name: "gameday", stats: { figures: 1.3 } };
  assert.equal(ask(), 1.3);
  st = { name: "gameday", stats: { figures: 1 } };
  assert.equal(ask(), 1);
  // Asked while the new renderer still loads, it is asked again later.
  host = {}; st = { name: "gameday", stats: { renderer: "new", loading: true } };
  ask();
  st = { name: "gameday", stats: { renderer: "new", figures: 1.75 } };
  assert.equal(ask(), 1.75);
  host = null; st = { name: "classic", stats: null };
  assert.equal(ask(), 1.25);
});

test("players behind the camera or without a facing are handled", () => {
  assert.equal(bodyAt(0, 0, [man("a", 0, 0)], null, () => null, 1), null);
  const P = (x, y, z) => ({ x: 100 + x * 50, y: 300 - z * 50, scale: 50 });
  const r = { id: "a", x: 0, y: 0 };
  assert.equal(bodyAt(100, 210, [r], null, P, 1), r);
});
