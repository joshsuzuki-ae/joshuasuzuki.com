"use strict";

// The game's players: the packed character (his whole body and his far
// copy) and the packed motion clips are what the loaders expect, players
// moved by the recorded motion stay whole through a play, and each is drawn
// from the body his size on the screen calls for.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { partsOf } = require("./qb-player-parts.js");

const root = path.join(__dirname, "..", "qb");
const js = (file) => import(pathToFileURL(path.join(root, "js", file)).href);
const bytes = (file) => {
  const b = fs.readFileSync(path.join(root, "js", "gameday", "assets", file));
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
};
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const clampTo = (v, a, b) => Math.max(a, Math.min(b, v));

async function load() {
  const [skinned, captured, rig, motion, engine, knobs, three, scene, policy, world, simplify] = await Promise.all([
    ...["gameday/skinned.js", "gameday/captured.js", "gameday/rig.js", "gameday/motion.js", "sim/engine.js", "sim/knobs.js", "gameday/vendor/three.module.min.js", "gameday/scene.js", "gameday/policy.js", "gameday/world.js"].map(js),
    import(pathToFileURL(path.join(__dirname, "qb-mocap", "simplify.mjs")).href),
  ]);
  return { skinned, captured, rig, motion, engine, knobs, three, scene, policy, world, simplify };
}

const snapSetup = (m) => ({ seed: 42, knobs: m.knobs.KNOBS, los: 30, ballX: 160 / 6, dir: 1, down: 1, togo: 10, formation: "gunTrips", concept: "stick", kill: "verts", coverage: "cover3" });

// The simulation's dice move whenever the engine changes, so a test that
// needs a play to end a certain way looks for the first seed, from the one
// it names, that ends that way. setup: the snap, without its seed.
// play(state): plays it to the whistle. want(state): it ended as wanted.
function seedFor(m, setup, from, play, want, tries = 60) {
  for (let seed = from; seed < from + tries; seed++) {
    const state = m.engine.createSnap({ ...setup, seed });
    m.engine.command(state, { type: "snap" });
    play(state);
    if (want(state)) return seed;
  }
  return assert.fail(`no seed from ${from} to ${from + tries - 1} plays ${setup.concept} against ${setup.coverage} so that ${want}`);
}
// The ball thrown to the first read (a bullet) `at` seconds in, and the
// play run to its whistle.
function throwAt(m, state, at) {
  let thrown = false;
  for (let i = 0; i < 1500 && state.phase !== "dead"; i++) {
    if (!thrown && state.phase === "live" && state.t >= at && state.reads.length) thrown = m.engine.command(state, { type: "throw", id: state.reads[0].id, throwType: "bullet" });
    m.engine.step(state);
  }
}

// Plays a snap; every tick, every player's pose and his joints from the
// recorded motion go to `visit`.
// (`setup` and `when(state)` change the call and when it is thrown.)
function play(m, lib, visit, setup = {}, when = () => 1.5) {
  const state = m.engine.createSnap({ ...snapSetup(m), ...setup });
  const motion = m.motion.createMotion();
  const captured = m.captured.createCaptured(lib);
  let now = 0;
  const each = (ctx) => {
    for (const p of [...state.offense, ...state.defense]) {
      const pose = motion.pose(p, ctx, now);
      const it = { p, pose, x: p.x, y: p.y };
      visit(p, pose, captured.joints(it, ctx, now, 1), state);
    }
    now += 1 / 60;
  };
  for (let i = 0; i < 20; i++) each({ state, snap: i === 0 });
  m.engine.command(state, { type: "snap" });
  let thrown = false;
  for (let i = 0; i < 900 && state.phase !== "dead"; i++) {
    if (!thrown && state.phase === "live" && state.t >= when(state)) thrown = m.engine.command(state, { type: "throw", id: state.reads[0].id, throwType: "bullet" }) || true;
    m.engine.step(state);
    each({ state, snap: false });
  }
  for (let i = 0; i < 30; i++) each({ state, fallers: new Set(state.carrier ? [state.carrier] : []), deadFor: i / 60, snap: false });
  return state;
}

test("the packed character: counts, weights and corners are sound, and the number plates sit on him", async () => {
  const m = await load();
  const model = m.skinned.parseModel(bytes("player.bin"));
  const H = model.head;
  assert.ok(H.verts > 4000 && H.verts < 65536 && H.tris > 6000);
  assert.equal(model.pos.length, H.verts * 3);
  assert.equal(model.index.length, H.tris * 3);
  for (const name of ["pelvis", "spine_03", "Head", "upperarm_l", "lowerarm_r", "hand_l", "thigh_r", "calf_l", "foot_r", "ball_l", "middle_01_r"]) assert.ok(H.bones.some((b) => b.name === name), `no bone named ${name}`);
  for (let v = 0; v < H.verts; v++) {
    assert.equal(model.sw[v * 4] + model.sw[v * 4 + 1] + model.sw[v * 4 + 2] + model.sw[v * 4 + 3], 255, `weights of vertex ${v}`);
    for (let k = 0; k < 4; k++) assert.ok(model.sj[v * 4 + k] < H.bones.length);
    assert.ok(model.zone[v] < H.zones.length);
  }
  for (const i of model.index) assert.ok(i < H.verts);
  // He stands on the turf, about a player's height, facing +x.
  assert.ok(Math.abs(H.min[2]) < 0.03 && H.max[2] > 1.8 && H.max[2] < 2.1);
  // His wrists are taped, and every corner says how much light reaches it:
  // most are fully lit, the hollows less, none black.
  assert.ok(H.zones.includes("tape") && model.zone.includes(H.zones.indexOf("tape")));
  assert.equal(model.shade.length, H.verts);
  const lit = [...model.shade].sort((a, b) => a - b);
  assert.ok(lit[0] >= 255 * 0.5 && lit[Math.floor(H.verts / 2)] > 235 && lit[Math.floor(H.verts * 0.05)] < 235, `shade runs from ${lit[0]} with a middle of ${lit[Math.floor(H.verts / 2)]}`);
  // Every corner of a triangle wears one part of the uniform or its
  // neighbor: a hem is an edge, not a smear across a triangle.
  const zones = new Set();
  for (let t = 0; t < model.index.length; t += 3) zones.add([model.zone[model.index[t]], model.zone[model.index[t + 1]], model.zone[model.index[t + 2]]].sort().join(""));
  const [pants, sock, jersey, skin, tape] = ["pants", "sock", "jersey", "skin", "tape"].map((z) => H.zones.indexOf(z));
  for (const mixed of [[pants, jersey], [pants, sock], [skin, tape]]) for (const key of zones) assert.ok(!(key.includes(String(mixed[0])) && key.includes(String(mixed[1]))), `a triangle spans zones ${key}`);
  // The plates: the chest's is on his front and the back's on his back
  // (a point stored outside the file's box would land on the far side).
  const n = H.plate.u * H.plate.v;
  assert.equal(model.plate.pos.length, n * 2 * 3);
  for (let i = 0; i < n; i++) {
    assert.ok(model.plate.pos[i * 3] > 0.05, `chest plate point ${i} at x ${model.plate.pos[i * 3].toFixed(3)}`);
    assert.ok(model.plate.pos[(n + i) * 3] < -0.03, `back plate point ${i} at x ${model.plate.pos[(n + i) * 3].toFixed(3)}`);
  }
});

test("a helmet reads as one from behind: its parts face outward on a head, the stripe runs down the back to the shell's edge with a bumper at the nape and one over the brow, the mask comes back along the jaw, and it is no more triangles than it was", async () => {
  const m = await load();
  const b = await js("gameday/bodies.js");
  const [shell, stripe, mask] = [b.helmetShell(), b.helmetStripe(), b.helmetMask()];
  // A part goes onto a head through a matrix whose columns are his right,
  // up and forward: a left-handed three, so the part is mirrored. The
  // parts are drawn many at once, and nothing turns a mirrored part's
  // faces back round for it. Wound as they were built, the stripe and the
  // mask showed their backs (which are not drawn: no helmet had a stripe)
  // and the shell was lit as its own inside: black on the side the light
  // was on. Here: a head facing up the field, as the helmet's own
  // quarterback sees his linemen.
  const M = new m.three.Matrix4();
  b.basis(M, [1, 0, 0], [0, 0, 1], [0, 1, 0], 1, 1, 1, 0, 0, 0);
  assert.ok(M.determinant() < 0, `a head's matrix has determinant ${M.determinant()}`);
  const outward = (g) => {
    const [pos, idx] = [g.attributes.position, g.index.array];
    const at = (i) => new m.three.Vector3(pos.getX(i), pos.getY(i), pos.getZ(i)).applyMatrix4(M);
    let out = 0;
    for (let i = 0; i < idx.length; i += 3) {
      const [p, q, r] = [at(idx[i]), at(idx[i + 1]), at(idx[i + 2])];
      const n = q.clone().sub(p).cross(r.clone().sub(p));
      if (n.dot(p.clone().add(q).add(r)) > 0) out++;
    }
    return out / (idx.length / 3);
  };
  assert.ok(outward(shell) > 0.98, `${(outward(shell) * 100).toFixed(0)}% of the shell's faces are wound outward on a head`);
  assert.ok(outward(stripe) > 0.98, `${(outward(stripe) * 100).toFixed(0)}% of the stripe's faces are wound outward on a head`);
  // The mask is bars, not a ball: each face is wound the way its own
  // points' normals face, out from the middle of its bar.
  const ownWay = (g) => {
    const [pos, nor, idx] = [g.attributes.position, g.attributes.normal, g.index.array];
    const at = (a, i) => new m.three.Vector3(a.getX(i), a.getY(i), a.getZ(i));
    let out = 0;
    for (let i = 0; i < idx.length; i += 3) {
      const [p, q, r] = [0, 1, 2].map((k) => at(pos, idx[i + k]).applyMatrix4(M));
      const face = q.clone().sub(p).cross(r.clone().sub(p));
      const faces = [0, 1, 2].reduce((sum, k) => sum.add(at(nor, idx[i + k]).transformDirection(M)), new m.three.Vector3());
      if (face.dot(faces) > 0) out++;
    }
    return out / (idx.length / 3);
  };
  assert.ok(ownWay(mask) > 0.98, `${(ownWay(mask) * 100).toFixed(0)}% of the mask's faces are wound the way its bars face on a head`);
  // The stripe: from the brow over the top and down the back to the
  // shell's edge. (It stopped a fifth of the way down the back: a lineman
  // seen from behind, his head forward, showed none of it even wound the
  // right way.) Head space: x right, y up, z forward.
  // (The points its triangles use: a shell cut from a ball keeps the ball's others.)
  const points = (g) => [...new Set(g.index.array)].map((i) => [g.attributes.position.getX(i), g.attributes.position.getY(i), g.attributes.position.getZ(i)]);
  const [onStripe, onShell, onMask] = [points(stripe), points(shell), points(mask)];
  const lowBack = Math.min(...onStripe.filter((q) => q[2] < 0 && Math.abs(q[0]) < 0.15).map((q) => q[1]));
  const edge = Math.min(...onShell.filter((q) => q[2] < -0.3).map((q) => q[1]));
  assert.ok(lowBack < -0.6 && lowBack < edge + 0.3, `the stripe comes down the back to ${lowBack.toFixed(2)}, and the shell's edge there is at ${edge.toFixed(2)}`);
  // The bumpers, wider than the stripe: at the nape and over the brow.
  const nape = onStripe.filter((q) => q[2] < -0.5 && q[1] < -0.5 && Math.abs(q[0]) > 0.2).length;
  const brow = onStripe.filter((q) => q[2] > 0.8 && q[1] > 0.15 && q[1] < 0.5 && Math.abs(q[0]) > 0.2).length;
  assert.ok(nape >= 4 && brow >= 4, `${nape} points of a bumper at the nape and ${brow} over the brow`);
  // The shell's back stands off the neck: it is not a ball's underside.
  const under = onShell.filter((q) => q[2] < -0.6 && q[1] < -0.6).map((q) => Math.hypot(q[0] / 0.97, q[2] / 1.1));
  assert.ok(Math.min(...under) > 0.8, `low at the back the shell is ${Math.min(...under).toFixed(2)} of its radius from the middle`);
  // The mask comes back along the jaw to the ear.
  const jaw = Math.min(...onMask.map((q) => q[2]));
  assert.ok(jaw < 0.3, `the mask comes back to ${jaw.toFixed(2)} in front of the ear`);
  // No dearer to draw: it is on every head, in every pass.
  const triangles = [shell, stripe, mask].reduce((sum, g) => sum + g.index.count / 3, 0);
  assert.ok(triangles <= 674, `a helmet is ${triangles} triangles (it was 674)`);
});

test("under the lights the players' bodies take no cast shadows; by day and at dusk they do", async () => {
  const m = await load();
  const { atmosphereFor } = await js("gameday/atmosphere.js");
  // At night two banks light a man's back from either side, and the
  // shadow one part of him threw on another came out as a pattern of dots
  // down the backs of his legs: what throws his shadow is the far copy of
  // him, into squares a thirtieth of a yard across or more. His own
  // shading and his shadow on the turf are not this rule's.
  for (const weather of ["clear", "wind", "rain", "snow"]) {
    assert.equal(m.scene.bodiesTakeShadows(atmosphereFor({ time: "night", weather })), false, `at night, ${weather}: the bodies take cast shadows`);
    for (const time of ["day", "dusk"]) assert.equal(m.scene.bodiesTakeShadows(atmosphereFor({ time, weather })), true, `${time}, ${weather}: the bodies take no cast shadows`);
  }
  // (Before the light is known, they do.)
  assert.equal(m.scene.bodiesTakeShadows(null), true);
  // ?bodyshadows=on in the address brings them back at night, to compare
  // the two on one snap. Nothing else in an address does.
  assert.equal(m.scene.bodyShadowsAsked("?kick=night&bodyshadows=on"), true);
  for (const search of ["", "?kick=night", "?bodyshadows=off", "?bodyshadows", "?players=drawn"]) assert.equal(m.scene.bodyShadowsAsked(search), false, `"${search}" brings the bodies' shadows back`);
});

test("a player's belt and the cuffs of his sleeves are cut into him between the jersey and what is under it, the cloth under the jersey's edges is shaded, and both are painted in his uniform's trim", async () => {
  const m = await load();
  const THREE = m.three;
  const model = m.skinned.parseModel(bytes("player.bin"));
  const H = model.head;
  const Z = Object.fromEntries(H.zones.map((z, i) => [z, i]));
  assert.ok(Z.belt !== undefined && Z.cuff !== undefined, `the model's parts are ${H.zones}`);
  for (const [name, b] of [["the body", model], ["the far copy", model.far]]) {
    // A line between two parts is corners in one place wearing one each.
    const at = new Map();
    for (let v = 0; v < b.verts; v++) {
      const key = `${b.pos[v * 3]},${b.pos[v * 3 + 1]},${b.pos[v * 3 + 2]}`;
      if (!at.has(key)) at.set(key, []);
      at.get(key).push(v);
    }
    const lines = [...at.values()].filter((vs) => new Set(vs.map((v) => b.zone[v])).size > 1);
    const where = (x, y) => lines.filter((vs) => vs.some((v) => b.zone[v] === x) && vs.some((v) => b.zone[v] === y));
    // The belt: under the jersey's hem all the way round him, the pants
    // under it, and the jersey and the pants never meet. About an inch wide.
    const belt = [];
    for (let v = 0; v < b.verts; v++) if (b.zone[v] === Z.belt) belt.push(v);
    assert.ok(belt.length > 60, `${name}: ${belt.length} corners of belt`);
    const top = where(Z.jersey, Z.belt);
    const foot = where(Z.belt, Z.pants);
    assert.ok(top.length >= 16 && foot.length >= 16, `${name}: the belt meets the jersey at ${top.length} points and the pants at ${foot.length}`);
    assert.equal(where(Z.jersey, Z.pants).length, 0, `${name}: the jersey meets the pants with no belt between`);
    const mid = [0, 1].map((c) => belt.reduce((sum, v) => sum + b.pos[v * 3 + c], 0) / belt.length);
    const round = new Set(belt.map((v) => Math.floor(((Math.atan2(b.pos[v * 3 + 1] - mid[1], b.pos[v * 3] - mid[0]) + Math.PI) / (2 * Math.PI)) * 8) % 8));
    assert.equal(round.size, 8, `${name}: the belt goes round ${round.size} eighths of him`);
    const zs = belt.map((v) => b.pos[v * 3 + 2]);
    const wide = Math.max(...zs) - Math.min(...zs);
    assert.ok(wide > 0.024 && wide < 0.04, `${name}: the belt is ${wide.toFixed(3)} yd wide`);
    // The cuffs: on both sleeves, between the jersey and the arm. The
    // jersey meets skin only at his collar.
    for (const [side, sign] of [["left", 1], ["right", -1]]) {
      const on = (vs) => b.pos[vs[0] * 3 + 1] * sign > 0.2;
      const ends = [where(Z.jersey, Z.cuff).filter(on).length, where(Z.cuff, Z.skin).filter(on).length];
      assert.ok(ends[0] >= 5 && ends[1] >= 5, `${name}: his ${side} cuff meets the sleeve at ${ends[0]} points and the arm at ${ends[1]}`);
    }
    for (const vs of where(Z.jersey, Z.skin)) assert.ok(Math.abs(b.pos[vs[0] * 3 + 1]) < 0.2, `${name}: the jersey meets skin ${Math.abs(b.pos[vs[0] * 3 + 1]).toFixed(2)} yd out from his middle, with no cuff between`);
    // No triangle is smeared across a line.
    for (let t = 0; t < b.index.length; t += 3) {
      const z = [b.zone[b.index[t]], b.zone[b.index[t + 1]], b.zone[b.index[t + 2]]];
      for (const [x, y] of [[Z.jersey, Z.belt], [Z.belt, Z.pants], [Z.jersey, Z.cuff], [Z.cuff, Z.skin]]) assert.ok(!(z.includes(x) && z.includes(y)), `${name}: triangle ${t / 3} spans parts ${z}`);
    }
    // Under the jersey's edges less light reaches: the belt's top is darker
    // than its foot, and the arm at the sleeve's end than at the tape.
    const lit = (vs, part) => {
      const mine = vs.flat().filter((v) => b.zone[v] === part);
      return mine.reduce((sum, v) => sum + b.shade[v], 0) / mine.length / 255;
    };
    assert.ok(lit(top, Z.belt) < 0.72 && lit(foot, Z.belt) > 0.85, `${name}: the belt is lit ${lit(top, Z.belt).toFixed(2)} under the hem and ${lit(foot, Z.belt).toFixed(2)} at its foot`);
    assert.ok(lit(where(Z.cuff, Z.skin), Z.skin) < 0.72 && lit(where(Z.skin, Z.tape), Z.skin) > 0.85, `${name}: the arm is lit ${lit(where(Z.cuff, Z.skin), Z.skin).toFixed(2)} under the sleeve and ${lit(where(Z.skin, Z.tape), Z.skin).toFixed(2)} at the tape`);
    // None of it black.
    for (let v = 0; v < b.verts; v++) assert.ok(b.shade[v] >= 255 * 0.5 - 1, `${name}: corner ${v} is lit ${(b.shade[v] / 255).toFixed(2)}`);
  }
  // The far copy is drawn for every player, so the trim's cuts are paid
  // for out of its detail: it has no more triangles than it had without.
  assert.ok(model.far.tris <= 3310, `the far copy is ${model.far.tris} triangles (it was 3,300 before the trim)`);

  // Painted: the belt and the cuffs in the trim his uniform carries (the
  // jersey's own color where it carries none), and painted again when only
  // the trim changes.
  const mat = () => new THREE.MeshBasicMaterial();
  const skinned = m.skinned.createSkinned({ model, capacity: 22, shadows: false, materials: { body: mat(), helmet: mat(), stripe: mat(), mask: mat() }, numbers: { material: mat(), version: 0, cell: () => [0, 0, 1, 1] } });
  const state = m.engine.createSnap(snapSetup(m));
  const qb = state.qb;
  const pose = m.motion.createMotion().pose(qb, { state, snap: true }, 0);
  const far = model.far;
  const painted = (uni) => {
    skinned.update([{ p: qb, pose, uni, near: false }], 1);
    return partsOf(skinned, model, qb.id).far.color;
  };
  const dressed = { jersey: "#f3f2ee", pants: "#ffffff", socks: "#002c5f", helmet: "#f4f4f2", mask: "#002c5f", stripe: "#002c5f" };
  const shown = (uni, part, color) => {
    const arr = painted(uni);
    const c = new THREE.Color(color);
    for (let v = 0; v < far.verts; v++) {
      if (far.zone[v] !== part) continue;
      const k = far.shade[v] / 255;
      for (const [i, want] of [c.r, c.g, c.b].entries()) assert.ok(Math.abs(arr[v * 3 + i] - want * k) < 1e-4, `${H.zones[part]} corner ${v} is painted ${[arr[v * 3], arr[v * 3 + 1], arr[v * 3 + 2]].map((x) => x.toFixed(2))} and not ${color}`);
    }
  };
  for (const part of [Z.belt, Z.cuff]) {
    shown({ ...dressed, trim: "#002c5f" }, part, "#002c5f");
    shown({ ...dressed, trim: "#a2aaad" }, part, "#a2aaad");
    shown(dressed, part, dressed.jersey);
  }
  // Every team's uniform carries a trim, at home and away.
  const teams = await js("render/teams.js");
  for (const key of teams.TEAM_KEYS) for (const home of [true, false]) assert.match(teams.uniform(teams.TEAMS[key], home).trim, /^#[0-9a-f]{6}$/i, `${key} ${home ? "at home" : "away"}`);
});

test("the far copy: a quarter of the triangles, the same man, the same uniform and the same bones", async () => {
  const m = await load();
  const model = m.skinned.parseModel(bytes("player.bin"));
  const H = model.head;
  const far = model.far;
  assert.equal(far.verts, H.far.verts);
  assert.equal(far.tris, H.far.tris);
  assert.ok(far.tris > 2000 && far.tris < H.tris / 4, `${far.tris} triangles against the body's ${H.tris}`);
  assert.equal(far.pos.length, far.verts * 3);
  assert.equal(far.index.length, far.tris * 3);
  for (let v = 0; v < far.verts; v++) {
    assert.equal(far.sw[v * 4] + far.sw[v * 4 + 1] + far.sw[v * 4 + 2] + far.sw[v * 4 + 3], 255, `weights of far vertex ${v}`);
    for (let k = 0; k < 4; k++) assert.ok(far.sj[v * 4 + k] < H.bones.length);
  }
  for (const i of far.index) assert.ok(i < far.verts);
  // Every part of the uniform is on it but the eyes, which are left out.
  const zones = new Set(far.zone);
  for (const z of ["pants", "sock", "jersey", "skin", "shoe", "glove", "tape"]) assert.ok(zones.has(H.zones.indexOf(z)), `the far copy has no ${z}`);
  assert.equal(far.shade.length, far.verts);
  assert.ok(!zones.has(H.zones.indexOf("eye")));
  // Its hems are edges too.
  const [pants, sock, jersey] = ["pants", "sock", "jersey"].map((z) => H.zones.indexOf(z));
  for (let t = 0; t < far.index.length; t += 3) {
    const z = [far.zone[far.index[t]], far.zone[far.index[t + 1]], far.zone[far.index[t + 2]]];
    for (const [a, b] of [[pants, jersey], [pants, sock]]) assert.ok(!(z.includes(a) && z.includes(b)), `far triangle ${t / 3} spans zones ${z}`);
  }
  // The same outline: it stands in the same box, and every corner of it
  // lies on the body (within the file's rounding, or a hem's cut).
  const box = (pos) => {
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < pos.length; i++) {
      lo[i % 3] = Math.min(lo[i % 3], pos[i]);
      hi[i % 3] = Math.max(hi[i % 3], pos[i]);
    }
    return [...lo, ...hi];
  };
  const [a, b] = [box(model.pos), box(far.pos)];
  for (let i = 0; i < 6; i++) assert.ok(Math.abs(a[i] - b[i]) < 0.03, `box side ${i}: ${a[i].toFixed(3)} against ${b[i].toFixed(3)}`);
  // Cells of 5 cm, to find the body's corners near a point.
  const cells = new Map();
  const cell = (x, y, z) => `${Math.floor(x / 0.05)},${Math.floor(y / 0.05)},${Math.floor(z / 0.05)}`;
  for (let v = 0; v < H.verts; v++) {
    const k = cell(model.pos[v * 3], model.pos[v * 3 + 1], model.pos[v * 3 + 2]);
    if (!cells.has(k)) cells.set(k, []);
    cells.get(k).push(v);
  }
  let worst = 0;
  for (let v = 0; v < far.verts; v++) {
    const [x, y, z] = [far.pos[v * 3], far.pos[v * 3 + 1], far.pos[v * 3 + 2]];
    let best = Infinity;
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (let dz = -1; dz <= 1; dz++)
          for (const u of cells.get(cell(x + dx * 0.05, y + dy * 0.05, z + dz * 0.05)) || []) best = Math.min(best, Math.hypot(model.pos[u * 3] - x, model.pos[u * 3 + 1] - y, model.pos[u * 3 + 2] - z));
    worst = Math.max(worst, best);
  }
  assert.ok(worst < 0.03, `a far corner is ${worst.toFixed(3)} yd off the body`);
});

test("thinning a mesh: down to the count asked for, still one closed surface facing out, flat places first", async () => {
  const { simplify } = (await load()).simplify;
  // A ball of 1,280 triangles: an icosahedron split three times.
  const t = (1 + Math.sqrt(5)) / 2;
  let P = [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]].map((p) => p.map((c) => c / Math.hypot(1, t)));
  let T = [0, 11, 5, 0, 5, 1, 0, 1, 7, 0, 7, 10, 0, 10, 11, 1, 5, 9, 5, 11, 4, 11, 10, 2, 10, 7, 6, 7, 1, 8, 3, 9, 4, 3, 4, 2, 3, 2, 6, 3, 6, 8, 3, 8, 9, 4, 9, 5, 2, 4, 11, 6, 2, 10, 8, 6, 7, 9, 8, 1];
  for (let pass = 0; pass < 3; pass++) {
    const mid = new Map();
    const half = (a, b) => {
      const key = a < b ? `${a}:${b}` : `${b}:${a}`;
      if (!mid.has(key)) {
        const p = [0, 1, 2].map((c) => P[a][c] + P[b][c]);
        const l = Math.hypot(...p);
        mid.set(key, P.push(p.map((c) => c / l)) - 1);
      }
      return mid.get(key);
    };
    const next = [];
    for (let i = 0; i < T.length; i += 3) {
      const [a, b, c] = [T[i], T[i + 1], T[i + 2]];
      const [ab, bc, ca] = [half(a, b), half(b, c), half(c, a)];
      next.push(a, ab, ca, b, bc, ab, c, ca, bc, ab, bc, ca);
    }
    T = next;
  }
  assert.equal(T.length / 3, 1280);
  const check = (tris, used) => {
    const edges = new Map();
    for (let i = 0; i < tris.length; i += 3) {
      const f = [tris[i], tris[i + 1], tris[i + 2]];
      for (const v of f) assert.ok(used.includes(v));
      // Closed: every edge is walked once each way.
      for (let k = 0; k < 3; k++) {
        const key = `${f[k]}>${f[(k + 1) % 3]}`;
        assert.ok(!edges.has(key), `edge ${key} twice`);
        edges.set(key, true);
      }
      // Facing out: the ball's own middle is behind every face.
      const [a, b, c] = f.map((v) => P[v]);
      const n = [(b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]), (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]), (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])];
      assert.ok(n[0] * a[0] + n[1] * a[1] + n[2] * a[2] > 0, `face ${i / 3} faces in`);
    }
    for (const key of edges.keys()) assert.ok(edges.has(key.split(">").reverse().join(">")), `edge ${key} is open`);
  };
  const { tris, used } = simplify(P, T, 200);
  assert.ok(tris.length / 3 <= 200 && tris.length / 3 >= 190, `${tris.length / 3} triangles`);
  // A closed surface of F triangles has F / 2 + 2 corners.
  assert.equal(used.length, tris.length / 6 + 2);
  check(tris, used);

  // Detail goes where it is asked to: with the top half held dear, most of
  // what is left is there.
  const dear = simplify(P, T, 200, { weigh: (u) => (P[u][2] > 0 ? 20 : 1) });
  check(dear.tris, dear.used);
  const top = dear.used.filter((v) => P[v][2] > 0).length;
  assert.ok(top > dear.used.length * 0.7, `${top} of ${dear.used.length} corners are on the half held dear`);
});

test("the quality ladder: every rung is less work than the one above it, and the watch knows its last rung", async () => {
  const m = await load();
  const { RUNGS, rungFor } = m.scene;
  assert.equal(m.policy.BOTTOM, RUNGS.length - 1);
  // The bodies drawn in code cost the page more than the character's far
  // copies do, so no rung steps down to them.
  const order = ["skinned", "far"];
  for (const small of [false, true]) {
    for (let i = 1; i < RUNGS.length; i++) {
      const [up, r] = [rungFor(i - 1, small), rungFor(i, small)];
      assert.ok(r.scale < up.scale, `rung ${i} draws as many pixels as the one above`);
      assert.ok(r.shadow <= up.shadow && r.near <= up.near && r.second <= up.second && r.gear <= up.gear && r.sidelines <= up.sidelines, `rung ${i} does more than the one above`);
      assert.ok(order.indexOf(r.players) >= order.indexOf(up.players) && order.includes(r.players));
    }
    assert.equal(rungFor(0, small).players, "skinned");
  }
  // The first step down on a computer saves shadows, not only pixels.
  assert.ok(RUNGS[0].second && !RUNGS[1].second && RUNGS[1].shadow < RUNGS[0].shadow);
  // A phone's best rung draws one shadow, no finer than a phone can show.
  assert.ok(!rungFor(0, true).second && rungFor(0, true).shadow < RUNGS[0].shadow);
});

test("a rung without a light's shadow lets its map go and leaves the light saying it throws one, so no program changes", async () => {
  const { scene, three: THREE } = await load();
  const light = new THREE.DirectionalLight(0xffffff, 1);
  light.castShadow = true;
  scene.drawShadow(light, 2048);
  assert.ok(light.shadow.autoUpdate && light.shadow.mapSize.x === 2048);
  let gone = 0;
  const map = () => ({ dispose: () => gone++ });
  // Another size, and none: the old map is let go each time.
  light.shadow.map = map();
  scene.drawShadow(light, 2048);
  assert.ok(gone === 0 && light.shadow.map, "the same size keeps its map");
  scene.drawShadow(light, 1024);
  assert.ok(gone === 1 && light.shadow.map === null && light.shadow.mapSize.x === 1024);
  light.shadow.map = map();
  scene.drawShadow(light, 0);
  assert.ok(gone === 2 && light.shadow.map === null);
  // three.js counts the lights that throw shadows into every program: this
  // one still does. It asks for no pass, and nowhere on the field (or off
  // it) is inside its frame, so nothing is in its shadow.
  assert.equal(light.castShadow, true);
  assert.ok(!light.shadow.autoUpdate && !light.shadow.needsUpdate);
  for (const at of [[0, 0, 0], [26, 50, 1], [53, 120, 30], [-400, -400, 0]]) {
    const v = new THREE.Vector4(...at, 1).applyMatrix4(light.shadow.matrix);
    assert.ok(v.x / v.w > 1 && v.y / v.w > 1, `${at} is inside the frame`);
  }
  scene.drawShadow(light, 1024);
  assert.ok(light.shadow.autoUpdate && light.castShadow);
  // And the renderer's own switch, which is in every program too, is thrown
  // once.
  const src = fs.readFileSync(path.join(root, "js", "gameday", "scene.js"), "utf8");
  assert.deepEqual(src.match(/shadowMap\.enabled\s*=[^=].*/g), ["shadowMap.enabled = true;"]);
});

// A modeled character with 22 places, and the players of a snap to draw.
async function cast(m) {
  const THREE = m.three;
  const model = m.skinned.parseModel(bytes("player.bin"));
  const mat = () => new THREE.MeshBasicMaterial();
  const skinned = m.skinned.createSkinned({ model, capacity: 22, shadows: true, materials: { body: mat(), helmet: mat(), stripe: mat(), mask: mat() }, numbers: { material: mat(), version: 0, cell: () => [0, 0, 1, 1] } });
  const uni = { jersey: "#aa0000", pants: "#ffffff", socks: "#aa0000", helmet: "#aa0000", mask: "#ffffff", stripe: "#ffffff" };
  const state = m.engine.createSnap(snapSetup(m));
  const motion = m.motion.createMotion();
  const list = [...state.offense, ...state.defense].map((p) => ({ p, uni, near: false, pose: motion.pose(p, { state, snap: true }, 0) }));
  return { model, skinned, list, state };
}

test("getting the players ready is done a piece at a time, and then drawing them is not held up by any of it", async () => {
  const m = await load();
  const { model, skinned, list } = await cast(m);
  list.forEach((it, i) => (it.soon = i < 3));
  // With no time to spend it still does one piece a call, and it gets there.
  let calls = 1;
  while (!skinned.prepare(list, 0)) assert.ok(++calls < 1000);
  assert.ok(calls > 22, `all of it was done in ${calls} calls`);
  assert.ok(skinned.prepare(list, 0), "there is nothing left to do");
  const parts = list.map((it) => partsOf(skinned, model, it.p.id));
  const meshes = parts.slice(0, 3).map((his) => his.whole);
  assert.ok(meshes.every((mesh) => mesh && !mesh.visible), "whole bodies made ready are not shown yet");
  assert.ok(parts.slice(3).every((his) => his.whole === null));
  // Drawing them now uploads bones, and nothing of what they wear.
  const versions = () => ["far bodies", "numbers"].flatMap((name) => Object.values(skinned.group.getObjectByName(name).geometry.attributes).map((a) => a.version)).concat(meshes.flatMap((mesh) => Object.values(mesh.geometry.attributes).map((a) => a.version)));
  const was = versions();
  list.forEach((it, i) => (it.near = i < 3));
  skinned.update(list, 1, 0);
  assert.deepEqual(skinned.drawn, { near: 3, far: 19 });
  assert.deepEqual(versions(), was);
  // He looks as he would have if nothing had been made ready.
  const late = await cast(m);
  late.list.forEach((it, i) => (it.near = i < 3));
  late.skinned.update(late.list, 1);
  for (const it of [list[0], list[10]]) {
    const [a, b] = [partsOf(skinned, model, it.p.id), partsOf(late.skinned, late.model, it.p.id)];
    for (const k of Object.keys(a.far)) assert.deepEqual(a.far[k], b.far[k], `${it.p.id} ${k}`);
    for (const k of Object.keys(a.plate)) assert.deepEqual(a.plate[k], b.plate[k], `${it.p.id} number's ${k}`);
    assert.deepEqual(a.matrices, b.matrices);
  }
});

test("while a play runs no more whole bodies are made in a frame than it is told, and whoever waits for his is still drawn", async () => {
  const m = await load();
  const { model, skinned, list } = await cast(m);
  skinned.update(list, 1);
  for (const it of list) it.near = list.indexOf(it) < 4;
  for (let made = 1; made <= 4; made++) {
    skinned.update(list, 1, 1);
    assert.deepEqual(skinned.drawn, { near: made, far: 22 - made });
    for (const it of list) {
      const { shows } = partsOf(skinned, model, it.p.id);
      assert.ok(shows.far !== shows.whole && shows.shadow && shows.number, `${it.p.id} is drawn once`);
    }
  }
});

test("a player keeps his place when others leave the picture, and nobody is dressed again for it", async () => {
  const m = await load();
  const { skinned, list } = await cast(m);
  skinned.update(list, 1);
  const at = new Map(list.map((it) => [it.p.id, skinned.placeOf(it.p.id).n]));
  assert.equal(new Set(at.values()).size, 22);
  const painted = () => skinned.group.getObjectByName("far bodies").geometry.attributes.color.version;
  const was = painted();
  // The quarterback's eyes lose half the defense, then find it again.
  const some = list.filter((it, i) => i < 11 || i % 2);
  skinned.update(some, 1);
  assert.equal(skinned.drawn.far, some.length);
  skinned.update([...list].reverse(), 1);
  for (const it of list) assert.equal(skinned.placeOf(it.p.id).n, at.get(it.p.id), it.p.id);
  assert.equal(painted(), was);
  // One man in for another takes a place nobody is in, and is dressed.
  const sub = { ...list[21], p: { ...list[21].p, id: "d_SUB", num: 77 } };
  skinned.update([...list.slice(0, 21), sub], 1);
  assert.equal(skinned.placeOf("d_SUB").n, at.get(list[21].p.id));
  assert.equal(skinned.placeOf(list[21].p.id), undefined);
  assert.equal(painted(), was + 1);
});

test("where a player's eyes, hands and the ball were stays what it was after the next frame", async () => {
  const m = await load();
  const { skinned, list, state } = await cast(m);
  // (The camera in his eyes and the easing after a catch keep these from one
  // frame to the next.)
  const kept = skinned.update(list, 1).get(state.qb.id);
  const copy = structuredClone(kept);
  for (const it of list) it.x = it.p.x + 5;
  const next = skinned.update(list, 1).get(state.qb.id);
  assert.deepEqual(kept, copy);
  assert.ok(Math.abs(next.eye[0] - kept.eye[0] - 5) < 1e-4);
});

test("credit where it is asked for: Carnegie Mellon's two sentences are in the game, and the licences are beside the files", async () => {
  const m = await load();
  const { CREDITS } = await js("gameday/credits.js");
  const asked = "The data used in this project was obtained from mocap.cs.cmu.edu. The database was created with funding from NSF EIA-0196217.";
  assert.ok(CREDITS.some((line) => line.includes(asked)));
  assert.ok(CREDITS.some((line) => /Quaternius/.test(line) && /CC0/.test(line)));
  // The game's How to play screen shows every line.
  const main = fs.readFileSync(path.join(root, "js", "main.js"), "utf8");
  assert.match(main, /import \{[^}]*\bCREDITS\b[^}]*\} from "\.\/look\.js"/);
  assert.match(main, /CREDITS\.map\(/);
  // The note beside the files names both sources, both licences and the
  // sentences (it wraps them, so compare without the line breaks).
  const note = fs.readFileSync(path.join(root, "js", "gameday", "assets", "CREDITS.md"), "utf8").replace(/\n> ?|\s+/g, " ");
  assert.ok(note.includes(asked));
  for (const word of ["Quaternius", "CC0 1.0 Universal", "creativecommons.org/publicdomain/zero/1.0", "mocap.cs.cmu.edu", "may not resell"]) assert.ok(note.includes(word), `the note doesn't say "${word}"`);
  // And each file says where it is from.
  assert.match(m.skinned.parseModel(bytes("player.bin")).head.source, /Quaternius.*CC0/);
  assert.match(m.captured.parseClips(bytes("mocap.bin")).source, /mocap\.cs\.cmu\.edu.*NSF EIA-0196217/);
  // The script that fetches the sources fetches every take the motion file
  // is built from (it fetched seven of thirteen once), so the file can
  // be rebuilt from nothing but the repository.
  const mocap = path.join(__dirname, "qb-mocap");
  const used = new Set([...fs.readFileSync(path.join(mocap, "convert.mjs"), "utf8").matchAll(/"(\d+_\d+)"/g)].map((x) => x[1]));
  const list = /for take in ([\d_ ]+); do/.exec(fs.readFileSync(path.join(mocap, "fetch-sources.sh"), "utf8"));
  assert.ok(list, "the fetch script has no list of takes");
  assert.deepEqual([...new Set(list[1].trim().split(/\s+/))].sort(), [...used].sort());
  assert.ok(used.size >= 16);
});

test("the packed motion: every clip is there and the strides close into loops", async () => {
  const m = await load();
  const lib = m.captured.parseClips(bytes("mocap.bin"));
  for (const name of ["run", "jog", "back", "backLow", "side", "sideOther", "push", "idle", "ready", "throw", "catch", "dive", "fallFront", "fallBack", "walk", "upFront", "upBack", "celebrate", "clap", "dejected"]) assert.ok(lib.clips[name], `no clip named ${name}`);
  assert.ok(lib.clips.run.speed > lib.clips.jog.speed && lib.clips.jog.speed > lib.clips.back.speed);
  // The crouched backpedal and the push were walked, slowly.
  assert.ok(lib.clips.backLow.dirF < -0.9 && lib.clips.backLow.speed < lib.clips.back.speed);
  assert.ok(lib.clips.push.dirF > 0.9 && lib.clips.push.speed < 1.5);
  assert.ok(lib.clips.throw.mark > 0 && lib.clips.throw.mark < lib.clips.throw.seconds);
  const a = new Float32Array(66);
  const b = new Float32Array(66);
  const gap = (name, t0, t1) => {
    lib.sample(name, t0, a);
    lib.sample(name, t1, b);
    let worst = 0;
    for (let i = 0; i < 66; i++) worst = Math.max(worst, Math.abs(a[i] - b[i]));
    return worst;
  };
  for (const name of ["run", "jog", "back", "backLow", "side", "push", "idle", "ready", "clap"]) {
    const c = lib.clips[name];
    // Across the seam a point moves no more than it does anywhere else.
    let usual = 0;
    for (let f = 0; f < c.frames - 1; f++) usual = Math.max(usual, gap(name, f / 30, (f + 1) / 30));
    assert.ok(gap(name, (c.frames - 1) / 30, c.frames / 30) <= usual * 1.5 + 0.01, `${name} jumps where it repeats`);
  }
});

test("recorded motion: through a whole play every limb keeps its length and nobody sinks into the turf", async () => {
  const m = await load();
  const lib = m.captured.parseClips(bytes("mocap.bin"));
  const { DIM } = m.rig;
  let poses = 0;
  play(m, lib, (p, pose, J) => {
    const k = J.k;
    const where = `${p.id} ${pose.kind}`;
    for (const leg of J.legs) {
      assert.ok(Math.abs(dist(leg.hip, leg.knee) - DIM.thigh * k) < 0.03 * k, `thigh ${where}`);
      assert.ok(Math.abs(dist(leg.knee, leg.ankle) - DIM.shin * k) < 0.03 * k, `shin ${where}`);
      assert.ok(leg.ankle[2] > 0 && leg.toe[2] > 0, `foot above the turf ${where}`);
    }
    for (const arm of J.arms) {
      assert.ok(Math.abs(dist(arm.sh, arm.elbow) - DIM.upperArm * k) < 0.03 * k, `upper arm ${where}`);
      assert.ok(Math.abs(dist(arm.elbow, arm.hand) - DIM.foreArm * k) < 0.03 * k, `forearm ${where}`);
    }
    for (const pt of [J.pelvis, J.chest, J.neck, J.head]) assert.ok(pt.every(Number.isFinite) && pt[2] > 0, `body ${where}`);
    if (Math.abs(pose.fall) < 0.2) assert.ok(J.head[2] > J.pelvis[2], `head over hips ${where}`);
    poses++;
  });
  assert.ok(poses > 22 * 150);
});

test("every take stands on the same floor, and the falls end on it", async () => {
  const m = await load();
  const lib = m.captured.parseClips(bytes("mocap.bin"));
  const P = new Float32Array(66);
  const lowAnkle = () => Math.min(P[8 * 3 + 2], P[12 * 3 + 2]);
  // On his feet, the lower ankle rides about where the rig's does (the
  // captures put the floor anywhere from there to a hand's width under it).
  for (const name of ["jog", "back", "backLow", "side", "push", "idle", "ready"]) {
    const c = lib.clips[name];
    let low = Infinity;
    for (let f = 0; f < c.frames; f++) {
      lib.sample(name, f / 30, P);
      low = Math.min(low, lowAnkle());
    }
    assert.ok(low > 0.02 && low < 0.14, `${name}: the lower ankle gets to ${low.toFixed(3)} yd`);
  }
  // The fall backward begins on his feet where he stood. The fall forward
  // begins with him coming down, his hips under standing height and ahead
  // of his feet. Each ends lying: head and hips within a foot of the turf,
  // and nothing under it.
  for (const [name, way] of [["fallFront", 1], ["fallBack", -1]]) {
    const c = lib.clips[name];
    lib.sample(name, 0, P);
    if (way < 0) assert.ok(Math.hypot(P[0], P[1]) < 0.02 && P[2] > 0.9, `${name} starts off his spot, or not standing`);
    else assert.ok(P[0] > 0.5 && P[0] < 1.3 && Math.abs(P[1]) < 0.3 && P[2] > 0.35 && P[2] < 0.8, `${name} starts with his hips at ${[P[0], P[1], P[2]].map((v) => v.toFixed(2))}`);
    lib.sample(name, c.seconds, P);
    assert.ok(P[2] < 0.33 && P[3 * 3 + 2] < 0.4, `${name} ends with hips at ${P[2].toFixed(2)} and head at ${P[3 * 3 + 2].toFixed(2)}`);
    for (let i = 0; i < 22; i++) assert.ok(P[i * 3 + 2] > -0.05, `${name}: point ${i} ends ${P[i * 3 + 2].toFixed(2)} yd up`);
    // Forward onto his front (head ahead of his hips, the way he faced);
    // backward onto his back.
    assert.ok((P[3 * 3] - P[0]) * way > 0.3, `${name}: his head ends ${(P[3 * 3] - P[0]).toFixed(2)} yd ahead of his hips`);
  }
  // The dive leaves his feet going forward and gets him level.
  lib.sample("dive", lib.clips.dive.seconds, P);
  assert.ok(P[0] > 0.5 && Math.abs(P[1 * 3 + 2] - P[2]) < 0.35, "the dive ends upright or short");
});

test("a take walked slowly is stepped longer, not quicker", async () => {
  const m = await load();
  const lib = m.captured.parseClips(bytes("mocap.bin"));
  const { gait, CADENCE } = m.captured;
  for (const name of ["backLow", "push", "back", "side"]) {
    const c = lib.clips[name];
    const own = c.speed * c.seconds;
    // At the take's own pace and under it: its own stride, legs as recorded.
    for (const v of [0.2, c.speed]) assert.deepEqual(gait(c, v), { stride: own, reach: 1 });
    // Faster: his legs turn over no more than CADENCE times a second, and
    // reach farther, to a limit.
    for (const v of [4, 6, 8]) {
      const g = gait(c, v);
      assert.ok(v / g.stride <= CADENCE + 1e-9, `${name} at ${v} yd/s turns over ${(v / g.stride).toFixed(2)} times a second`);
      assert.ok(g.reach >= 1 && g.reach <= 1.7);
      if (v / CADENCE > own) assert.ok(g.reach > 1 && Math.abs(v / g.stride - CADENCE) < 1e-9);
    }
  }
});

// How the two men of a tackle were going, and which way they faced, when
// they met: a struggle brings both to rest before the whistle. Call it
// after each step; `met` fills in at contact. Without a struggle `atHit`
// gives the man as he is.
function noteHit(state, met) {
  const T = state.tackle;
  if (!T || met[T.by]) return met;
  for (const id of [T.carrier, T.by]) {
    const { x, y, vx, vy, facing } = state.byId[id];
    met[id] = { x, y, vx, vy, facing };
  }
  return met;
}
const atHit = (met, p) => met[p.id] || p;
// Ticks of struggle before the whistle.
const struggleTicks = (state) => (state.tackle ? Math.max(0, Math.round((state.t - state.tackle.t0) * 60)) : 0);
// The first tick watched for a jump of his eyes, of `lead` ticks before the
// whistle: from contact on where the simulation records the hit (`hit`),
// which keeps his velocity going through contact. Before that it could turn
// his velocity round in one step there, so only from a third of a second
// before the whistle.
const eyesFrom = (state, lead) => (state.tackle && state.tackle.hit ? Math.min(lead - 19, lead - struggleTicks(state)) : lead - 19);

test("at the whistle: the man tackled goes down forward without leaping, his tackler lands on him, and a sacked quarterback goes onto his back", async () => {
  const m = await load();
  const lib = m.captured.parseClips(bytes("mocap.bin"));
  // A play to its whistle, then the picture for a second and a half after.
  const run = (setup, press, want) => {
    for (let seed = setup.seed; seed < setup.seed + 80; seed++) {
      const state = m.engine.createSnap({ ...snapSetup(m), ...setup, seed });
      const motion = m.motion.createMotion();
      const captured = m.captured.createCaptured(lib);
      let now = 0;
      const frame = (ctx) => {
        const out = new Map();
        for (const p of [...state.offense, ...state.defense]) {
          const pose = motion.pose(p, ctx, now);
          out.set(p.id, { pose, J: captured.joints({ p, pose, x: p.x, y: p.y }, ctx, now, 1) });
        }
        now += 1 / 60;
        return out;
      };
      frame({ state, snap: true });
      m.engine.command(state, { type: "snap" });
      for (let i = 0; i < 1200 && state.phase !== "dead"; i++) {
        press(state);
        m.engine.step(state);
        frame({ state, snap: false });
      }
      if (!want(state)) continue;
      const c = state.result.kind === "sack" ? state.qb : state.byId[state.carrier];
      const fallers = new Set([c.id, state.result.by]);
      const shots = [];
      for (let i = 0; i <= 90; i++) shots.push(frame({ state, snap: false, fallers, deadFor: i / 60 }));
      return { state, c, by: state.byId[state.result.by], shots };
    }
    return assert.fail("no seed ends that way");
  };
  const along = (J, p, face) => (J.pelvis[0] - p.x) * Math.cos(face) + (J.pelvis[1] - p.y) * Math.sin(face);

  // A catch and a tackle.
  let thrown = false;
  const tackle = run(
    { seed: 5 },
    (s) => {
      if (s.phase === "live" && s.t < 0.02) thrown = false;
      if (!thrown && s.phase === "live" && s.t >= 1.5) thrown = m.engine.command(s, { type: "throw", id: s.reads[0].id, throwType: "bullet" }) || true;
    },
    (s) => s.result && s.result.kind === "complete" && s.result.by && !s.result.oob && s.byId[s.carrier].y < 95 && !m.motion.tacklePlan(s, new Set([s.carrier, s.result.by])).back
  );
  {
    const { c, by, shots } = tackle;
    const first = shots[0].get(c.id);
    const last = shots[shots.length - 1].get(c.id);
    assert.equal(last.pose.kind, "down");
    assert.equal(last.pose.role, "tackled");
    const k = last.J.k;
    // Down: on the turf, forward of where he stood, the way he was facing.
    assert.ok(last.J.pelvis[2] < 0.4 * k && last.J.head[2] < 0.5 * k, `he ends with hips at ${last.J.pelvis[2].toFixed(2)} and head at ${last.J.head[2].toFixed(2)}`);
    const went = along(last.J, c, last.pose.face);
    assert.ok(went > 0.2 && went < 2.2, `he ends ${went.toFixed(2)} yd ahead of where he stood`);
    // No leap: his hips never rise on the way down, and he is most of the
    // way down inside half a second.
    let top = 0;
    for (const s of shots) top = Math.max(top, s.get(c.id).J.pelvis[2]);
    assert.ok(top < first.J.pelvis[2] + 0.06 * k, `his hips rise from ${first.J.pelvis[2].toFixed(2)} to ${top.toFixed(2)}`);
    assert.ok(shots[30].get(c.id).J.pelvis[2] < 0.62 * k, `half a second in, his hips are still at ${shots[30].get(c.id).J.pelvis[2].toFixed(2)}`);
    // No snap either: from frame to frame no part of him moves faster than
    // a falling man does (seven yards a second), and he doesn't hang on his
    // feet first: a tenth of a second after the whistle he is on his way.
    for (let i = 1; i < shots.length; i++) {
      const [a, b] = [shots[i - 1].get(c.id).J, shots[i].get(c.id).J];
      for (const part of ["pelvis", "chest", "head"]) assert.ok(dist(a[part], b[part]) < 0.12 * k, `his ${part} moves ${dist(a[part], b[part]).toFixed(2)} yd in frame ${i}`);
    }
    assert.ok(dist(first.J.chest, shots[6].get(c.id).J.chest) > 0.12 * k, `a tenth of a second on his chest has moved ${dist(first.J.chest, shots[6].get(c.id).J.chest).toFixed(2)} yd`);
    // Down in two thirds of a second, and not before half of one.
    const fall = Math.round(m.captured.FALL * 60);
    assert.ok(shots[fall + 2].get(c.id).J.chest[2] < 0.35 * k, `his chest is ${shots[fall + 2].get(c.id).J.chest[2].toFixed(2)} yd up when he should be down`);
    assert.ok(shots[20].get(c.id).J.chest[2] > 0.7 * k, `a third of a second on his chest is already at ${shots[20].get(c.id).J.chest[2].toFixed(2)} yd`);
    // The tackler: in the air at first, then down beside him.
    const t0 = shots[6].get(by.id);
    const t1 = shots[shots.length - 1].get(by.id);
    assert.equal(t1.pose.role, "tackler");
    assert.ok(t0.J.pelvis[2] > 0.3 * t0.J.k, "the tackler is on the ground a tenth of a second after the whistle");
    assert.ok(t1.J.pelvis[2] < 0.4 * t1.J.k && t1.J.head[2] < 0.55 * t1.J.k, `the tackler ends with hips at ${t1.J.pelvis[2].toFixed(2)}`);
    assert.ok(Math.hypot(t1.J.pelvis[0] - last.J.pelvis[0], t1.J.pelvis[1] - last.J.pelvis[1]) < 2.2, "the tackler ends away from the man he tackled");
    // He goes down on his front too, at a man's speed: never onto his head
    // with his hips in the air (the recorded dive is the start of a roll),
    // and his hips never rise.
    const bySpeed = Math.hypot(by.vx || 0, by.vy || 0);
    for (let i = 1; i < shots.length; i++) {
      const [a, b] = [shots[i - 1].get(by.id).J, shots[i].get(by.id).J];
      for (const part of ["pelvis", "chest", "head"]) assert.ok(dist(a[part], b[part]) < Math.max(0.14, (bySpeed + 2) / 60) * b.k, `the tackler's ${part} moves ${dist(a[part], b[part]).toFixed(2)} yd in frame ${i}`);
      assert.ok(b.head[2] > b.pelvis[2] - 0.12 * b.k || b.pelvis[2] < 0.5 * b.k, `frame ${i}: the tackler's head is at ${b.head[2].toFixed(2)} yd with his hips at ${b.pelvis[2].toFixed(2)}`);
      assert.ok(b.pelvis[2] < shots[0].get(by.id).J.pelvis[2] + 0.05 * b.k, `frame ${i}: the tackler's hips rise to ${b.pelvis[2].toFixed(2)} yd`);
    }
  }

  // A sack, by a man who hit him from in front.
  const sack = run({ seed: 3 }, () => {}, (s) => s.result && s.result.kind === "sack" && s.result.by && m.motion.tacklePlan(s, new Set([s.qb.id, s.result.by])).back);
  {
    const { c, shots } = sack;
    const last = shots[shots.length - 1].get(c.id);
    assert.equal(last.pose.role, "sacked");
    const k = last.J.k;
    assert.ok(last.J.pelvis[2] < 0.4 * k && last.J.head[2] < 0.5 * k, `he ends with hips at ${last.J.pelvis[2].toFixed(2)} and head at ${last.J.head[2].toFixed(2)}`);
    // On his back, behind where he stood: his face is to the sky.
    assert.ok(last.J.headFwd[2] > 0.5, `his face points ${last.J.headFwd[2].toFixed(2)} up`);
    assert.ok(along(last.J, c, last.pose.face) < 0.1, "he ends ahead of where he stood");
  }
});

test("the tackle is a wrap: the tackler's arms go round the hips of the man he hit, his head beside them, and the man goes down the way he is hit", async () => {
  const m = await load();
  const lib = m.captured.parseClips(bytes("mocap.bin"));
  const { tackleEase, tacklePlan } = m.motion;
  const off = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

  // The plan, on three hits. A runner going north at 8 yd/s:
  const hitBy = (dx, dy, vx, vy, runner = { vx: 0, vy: 8, facing: Math.PI / 2 }) => {
    const c = { id: "o_H", side: "O", x: 20, y: 40, ...runner };
    const d = { id: "d_SS", side: "D", x: 20 + dx, y: 40 + dy, vx, vy, facing: Math.atan2(vy, vx) };
    const state = { phase: "dead", result: { kind: "complete", by: d.id }, carrier: c.id, byId: { [c.id]: c, [d.id]: d }, qb: { id: "o_QB" } };
    return tacklePlan(state, new Set([c.id, d.id]));
  };
  // caught from behind: he goes down forward, onto his front;
  const behind = hitBy(0, -0.8, 0, 9);
  assert.ok(off(behind.way, Math.PI / 2) < 0.05 && !behind.back);
  // met head on: he is stopped and put on his back, the way he was hit;
  const head = hitBy(0, 0.8, 0, -7);
  assert.ok(off(head.way, -Math.PI / 2) < 0.05 && head.back);
  // hit from his left: forward and across, onto his front, and the tackler
  // ends on the side of his legs he came from (his own left, turned the
  // way the man fell).
  const left = hitBy(-0.8, 0, 7, 0);
  assert.ok(left.way > 0.3 && left.way < 1.3 && !left.back, `he goes down toward ${left.way.toFixed(2)}`);
  assert.equal(left.side, -1);
  assert.equal(hitBy(0.8, 0, -7, 0).side, 1);
  // A man standing goes the way he is hit, whichever way that is.
  for (const a of [0, 1, 2, 3, 4, 5]) {
    const p = hitBy(-Math.cos(a) * 0.8, -Math.sin(a) * 0.8, Math.cos(a) * 6, Math.sin(a) * 6, { vx: 0, vy: 0, facing: Math.PI / 2 });
    assert.ok(off(p.way, a) < 0.01 && off(p.from, a) < 0.01);
    assert.equal(p.back, off(a, Math.PI / 2) > 1.75);
  }
  // Never back through the man who hit him, however he was running.
  for (let a = 0; a < 6.3; a += 0.3) for (let b = 0; b < 6.3; b += 0.3) {
    const p = hitBy(-Math.cos(a) * 0.8, -Math.sin(a) * 0.8, Math.cos(a) * 5, Math.sin(a) * 5, { vx: Math.cos(b) * 8, vy: Math.sin(b) * 8, facing: b });
    assert.ok(off(p.way, p.from) < Math.PI / 2 + 1e-6, `hit from ${a.toFixed(1)}, running ${b.toFixed(1)}: down toward ${p.way.toFixed(2)}`);
  }
  // Nobody to wrap, no plan: out of bounds, or one man down alone.
  const lone = { phase: "dead", result: { kind: "complete" }, carrier: "o_H", byId: { o_H: { id: "o_H", side: "O", x: 1, y: 1 } }, qb: {} };
  assert.equal(tacklePlan(lone, new Set(["o_H"])), null);

  // And drawn, through whole plays that end in a tackle or a sack.
  const plays = [
    ["gunTrips", "spacing", "cover3", 1.5],
    ["gunTrips", "stick", "cover2", 1.5],
    ["gunTrips", "bubbleScreen", "cover3", 0.6],
    ["gunTrey", "flood", "cover3", 1.6],
    ["gunTrey", "shovel", "cover1", 0.5],
    ["gunTrips", "stick", "cover1", 99],
    ["gunTrips", "smash", "cover1", 1.8],
    ["iPro", "yankee", "cover3", 99],
  ];
  const near = (p, a, b) => {
    const v = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const w = [p[0] - a[0], p[1] - a[1], p[2] - a[2]];
    const t = Math.max(0, Math.min(1, (v[0] * w[0] + v[1] * w[1] + v[2] * w[2]) / (v[0] * v[0] + v[1] * v[1] + v[2] * v[2] || 1)));
    return Math.hypot(w[0] - v[0] * t, w[1] - v[1] * t, w[2] - v[2] * t);
  };
  const seen = { tackles: 0, back: 0, front: 0, sacks: 0 };
  const from = 16;
  for (let n = from; n < from + 32; n++) {
    const [formation, concept, coverage, at] = plays[n % plays.length];
    const state = m.engine.createSnap({ ...snapSetup(m), seed: 1 + n, los: 35, formation, concept, kill: "stick", coverage, auto: true });
    const motion = m.motion.createMotion();
    const captured = m.captured.createCaptured(lib);
    let now = 0;
    const frame = (ctx) => {
      const lunged = tackleEase(state, ctx.fallers || null, ctx.deadFor || 0);
      const out = new Map();
      for (const p of [...state.offense, ...state.defense]) {
        const pose = motion.pose(p, ctx, now);
        const [dx, dy] = lunged && lunged.id === p.id ? [lunged.dx, lunged.dy] : [0, 0];
        out.set(p.id, { J: captured.joints({ p, pose, x: p.x + dx, y: p.y + dy }, ctx, now, 1), pose });
      }
      now += 1 / 60;
      return out;
    };
    frame({ state, snap: true });
    m.engine.command(state, { type: "snap" });
    let thrown = false;
    const met = {};
    for (let i = 0; i < 1500 && state.phase !== "dead"; i++) {
      if (!thrown && state.phase === "live" && state.t >= at && state.reads.length) thrown = m.engine.command(state, { type: "throw", id: state.reads[0].id, throwType: "bullet" });
      m.engine.step(state);
      noteHit(state, met);
      frame({ state, snap: false });
    }
    const r = state.result;
    const c = r.kind === "sack" ? state.qb : state.carrier ? state.byId[state.carrier] : null;
    if (!c || r.oob || !r.by || !["sack", "complete", "scramble", "run"].includes(r.kind) || c.y >= 100) continue;
    const fallers = new Set([c.id, r.by]);
    const plan = tacklePlan(state, fallers);
    assert.ok(plan && plan.carrier === c.id && plan.tackler === r.by);
    const d = state.byId[r.by];
    const was = Math.hypot(atHit(met, d).vx, atHit(met, d).vy);
    const what = `play ${n} (${concept}, ${r.kind})`;
    let prev = null;
    let first = null;
    let last = null;
    for (let i = 1; i <= 90; i++) {
      const f = frame({ state, snap: false, fallers, deadFor: i / 60 });
      const C = f.get(c.id).J;
      const D = f.get(d.id).J;
      first = first || { C, D };
      last = { C, D, pose: f.get(c.id).pose };
      if (prev) {
        // Nothing snaps: the man hit at a falling man's speed, the tackler
        // no more than eight yards a second faster than he was running.
        for (const part of ["pelvis", "chest", "head"]) {
          assert.ok(dist(prev.C[part], C[part]) < 0.16 * C.k, `${what}: the man hit's ${part} moves ${dist(prev.C[part], C[part]).toFixed(2)} yd in frame ${i}`);
          assert.ok(dist(prev.D[part], D[part]) < ((was + 8) / 60) * D.k, `${what}: the tackler's ${part} moves ${dist(prev.D[part], D[part]).toFixed(2)} yd in frame ${i}, and he was going ${was.toFixed(1)} yd/s`);
        }
      }
      // Neither man's hips rise on the way down.
      assert.ok(C.pelvis[2] < first.C.pelvis[2] + 0.08 * C.k && D.pelvis[2] < first.D.pelvis[2] + 0.08 * D.k, `${what}: hips rise in frame ${i}`);
      if (i > 24) {
        // Wrapped: his hands are put a fifth of a yard from the middle of
        // the man's hips, at the top of his thighs. Both are within an
        // arm's bend of there, one of them on him; and his head is beside
        // the man, not through his trunk or his thighs.
        const top = Math.max(0.09 * C.k, C.pelvis[2] - 0.1 * C.k);
        const hands = D.arms.map((A) => Math.hypot(A.hand[0] - C.pelvis[0], A.hand[1] - C.pelvis[1], A.hand[2] - top));
        assert.ok(Math.max(...hands) < 0.62 * D.k && Math.min(...hands) < 0.42 * D.k, `${what}: in frame ${i} his hands are ${hands.map((h) => h.toFixed(2)).join(" and ")} yd from the man's hips`);
        const clear = Math.min(near(D.head, C.pelvis, C.chest), ...C.legs.map((L) => near(D.head, L.hip, L.knee)));
        assert.ok(clear > 0.08 * D.k, `${what}: in frame ${i} his head is ${clear.toFixed(2)} yd from the middle of the man`);
      }
      prev = { C, D };
    }
    // Both down, the tackler's chest at the man's hips.
    assert.ok(last.C.pelvis[2] < 0.4 * last.C.k && last.D.pelvis[2] < 0.4 * last.D.k);
    assert.ok(Math.hypot(last.D.chest[0] - last.C.pelvis[0], last.D.chest[1] - last.C.pelvis[1]) < 0.6, `${what}: his chest ends ${Math.hypot(last.D.chest[0] - last.C.pelvis[0], last.D.chest[1] - last.C.pelvis[1]).toFixed(2)} yd from the man's hips`);
    // The man lies the way he went down, his head that way from his hips:
    // on his back if that was behind him, on his front if it was ahead.
    const lies = Math.atan2(last.C.head[1] - last.C.pelvis[1], last.C.head[0] - last.C.pelvis[0]);
    assert.ok(off(lies, plan.way) < 0.4, `${what}: he lies ${off(lies, plan.way).toFixed(2)} rad off the way he went down`);
    assert.ok(off(plan.way, plan.from) < Math.PI / 2 + 1e-6);
    assert.equal(last.pose.back, plan.back);
    assert.ok(plan.back ? last.C.headFwd[2] > 0.4 : last.C.headFwd[2] < 0.1, `${what}: ${plan.back ? "on his back" : "on his front"}, his face points ${last.C.headFwd[2].toFixed(2)} up`);
    seen.tackles++;
    seen[plan.back ? "back" : "front"]++;
    if (r.kind === "sack") seen.sacks++;
  }
  assert.ok(seen.tackles >= 14 && seen.back >= 4 && seen.front >= 4 && seen.sacks >= 3, JSON.stringify(seen));
});

test("after the whistle: the men who went down get up, everyone eases out of the play and heads back, and the next snap brings each man in from where he was", async () => {
  const m = await load();
  const lib = m.captured.parseClips(bytes("mocap.bin"));
  const { createAfter, createApart, tackleEase, shoveEase, upTimes, GET_UP } = m.motion;
  const model = m.skinned.parseModel(bytes("player.bin"));
  const mat = () => new m.three.MeshBasicMaterial();
  const skinned = m.skinned.createSkinned({ model, capacity: 22, shadows: false, materials: { body: mat(), helmet: mat(), stripe: mat(), mask: mat() }, numbers: { material: mat(), version: 0, cell: () => [0, 0, 1, 1] } });
  const uni = { jersey: "#aa0000", pants: "#ffffff", socks: "#aa0000", helmet: "#aa0000", mask: "#ffffff", stripe: "#ffffff" };
  const P = new Float32Array(66);
  const Q = new Float32Array(66);
  const HEAD = 3;

  // The recorded get-ups: each starts where its fall leaves him lying, the
  // same way round, and ends with him on his feet.
  for (const [fall, up] of [["fallFront", "upFront"], ["fallBack", "upBack"]]) {
    lib.sample(fall, lib.clips[fall].seconds, P);
    lib.sample(up, 0, Q);
    assert.ok(Math.hypot(P[0] - Q[0], P[1] - Q[1]) < 0.12 && Q[2] < 0.3, `${up} starts ${Math.hypot(P[0] - Q[0], P[1] - Q[1]).toFixed(2)} yd from where ${fall} ends`);
    const lies = (A) => Math.atan2(A[HEAD * 3 + 1] - A[1], A[HEAD * 3] - A[0]);
    assert.ok(Math.abs(Math.atan2(Math.sin(lies(P) - lies(Q)), Math.cos(lies(P) - lies(Q)))) < 0.3, `${up} starts lying another way than ${fall} ends`);
    lib.sample(up, lib.clips[up].seconds, Q);
    assert.ok(Q[2] > 0.9 && Q[HEAD * 3 + 2] > 1.35, `${up} ends with his hips at ${Q[2].toFixed(2)}`);
    // (Played faster than it was recorded, but not twice as fast.)
    const rate = lib.clips[up].seconds / GET_UP[up === "upBack" ? "back" : "front"];
    assert.ok(rate > 1 && rate < 1.7, `${up} is played at ${rate.toFixed(2)} times its speed`);
  }
  // The tackler is up before the man he hit starts; the player the camera
  // sits in stays down.
  const hit = upTimes({ role: "tackled", back: false }, "o_H");
  const got = upTimes({ role: "tackler", back: false, wrap: { back: false } }, "d_SS");
  assert.ok(got.rise < hit.rise && got.rise > 1.2 && hit.up < 5 && Math.abs(hit.up - hit.rise - GET_UP.front) < 1e-9);
  assert.equal(upTimes({ role: "sacked", back: true }, "o_QB", true).rise, Infinity);

  // Whole plays, wired as the scene wires them. (eyes: the player a camera
  // sits in, on some of them.)
  // Each is here for the way it ends: two completions tackled in the field
  // of play, two run out of bounds, an incompletion and a sack by a man who
  // comes at him from in front at a run (it is seen from his eyes for the
  // man it puts on the lens: one from behind his shoulder puts nobody
  // there, and a man who arrives at a walk is under it). (Named by
  // its seed alone, a play that came to end in an interception on another
  // seed had this test complaining of a defender going 7.5 yd/s after the
  // whistle: he was running to the man who took it, as he should, and
  // that has its own test. So each looks for the first seed, from the one
  // it had, that ends its way.)
  let met = {};
  const toContact = (st, at) => {
    met = {};
    if (at < 99) return throwAt(m, st, at);
    for (let i = 0; i < 1500 && st.phase !== "dead"; i++) {
      m.engine.step(st);
      noteHit(st, met);
    }
  };
  const ENDS = {
    tackled: (st) => st.result.kind === "complete" && !st.result.oob && !st.result.td && !!st.result.by && st.byId[st.carrier].y < 100,
    out: (st) => st.result.kind === "complete" && !!st.result.oob && !st.result.td,
    incomplete: (st) => st.result.kind === "incomplete",
    sack: (st) => {
      const [q, d] = [st.qb, st.result.kind === "sack" ? st.byId[st.result.by] : null];
      if (!d) return false;
      const [qm, dm] = [atHit(met, q), atHit(met, d)];
      const bears = Math.atan2(d.y - q.y, d.x - q.x) - qm.facing;
      return Math.abs(Math.atan2(Math.sin(bears), Math.cos(bears))) < 1 && Math.hypot(dm.vx, dm.vy) >= 5;
    },
  };
  const plays = [
    ["gunTrips", "spacing", "cover3", 1.5, "tackled"],
    ["gunDoubles", "mesh", "cover3", 2.2, "out"],
    ["gunTrips", "mesh", "cover3", 2.2, "out"],
    ["gunTrips", "bubbleScreen", "cover3", 0.6, "tackled"],
    ["gunTrey", "flood", "cover3", 1.6, "incomplete"],
    ["gunTrips", "stick", "cover0", 99, "sack"],
  ];
  const LIMIT = { pelvis: 0.17, chest: 0.24, head: 0.27, ankle: 0.42, hand: 0.5 };
  const seen = { fell: 0, walked: 0, back: 0, turned: 0, kept: 0, stayed: 0 };
  const wire = (state, n, eyes) => {
    const motion = m.motion.createMotion();
    const captured = m.captured.createCaptured(lib);
    const after = createAfter();
    const apart = createApart();
    const guard = m.captured.createEyeGuard();
    let now = 0;
    let prev = null;
    let wasLoose = false;
    const lying = [];
    const frame = (ctx, st = state) => {
      ctx.eyes = eyes;
      const lunged = tackleEase(st, ctx.fallers || null, ctx.deadFor || 0);
      const shoved = shoveEase(st, ctx.deadFor || 0) || [];
      after.update(st, { deadFor: ctx.deadFor || 0, dt: 1 / 60, replay: false, fallers: ctx.fallers, down: captured.down, bodies: lying, apart, scale: 1, shoved, huddle: !!ctx.huddle, eyes });
      const loose = st.phase === "dead";
      const out = new Map();
      const list = [];
      for (const p of [...st.offense, ...st.defense]) {
        const run = shoved.find((e) => e.id === p.id) || null;
        const a = after.get(p.id) || run;
        const on = a ? { ...a } : null;
        const pose = motion.pose(p, ctx, now, on);
        const [lx, ly] = lunged && lunged.id === p.id ? [lunged.dx, lunged.dy] : [0, 0];
        list.push({ p, pose, on, x: p.x + (on ? on.dx : 0) + lx, y: p.y + (on ? on.dy : 0) + ly, v: on ? [on.vx, on.vy] : null, out: !!run && (ctx.deadFor || 0) < 1.2, fixed: p.id === eyes });
      }
      // In play the picture eases apart men the simulation has on one
      // spot; after the whistle they keep off each other themselves, from
      // where that left them.
      if (!loose) apart.update(list, 1, 1 / 60, !!ctx.snap || wasLoose, st.phase !== "presnap");
      wasLoose = loose;
      lying.length = 0;
      for (const it of list) {
        const J = (it.J = captured.joints(it, ctx, now, 1));
        if (J.release) after.place(it.p.id, J.release[0], J.release[1]);
        it.feet = [(J.legs[0].ankle[0] + J.legs[1].ankle[0]) / 2, (J.legs[0].ankle[1] + J.legs[1].ankle[1]) / 2];
        if (captured.down(it.p.id) || it.pose.kind === "down") lying.push(J.head[0], J.head[1], J.pelvis[0], J.pelvis[1], it.feet[0], it.feet[1]);
        // (Where he is put, before anyone is kept off a lens.)
        [it.rx, it.ry] = [it.x, it.y];
      }
      // From a camera in a player's eyes nobody else is on the lens, and
      // the picture leaves him where the simulation has him.
      const me = list.find((it) => it.fixed);
      if (me) {
        seen.kept += guard.clear(list, eyes, now, skinned.update([{ ...me, uni, near: true, headless: true }], 1).get(eyes).eye);
        assert.ok(Math.hypot(me.x - me.p.x, me.y - me.p.y) < 1e-9, `play ${n}: ${eyes}, whose eyes the camera is in, is drawn ${Math.hypot(me.x - me.p.x, me.y - me.p.y).toFixed(2)} yd from where the simulation has him`);
      }
      for (const it of list) {
        const { p, pose, on, J, feet } = it;
        const [x, y] = [it.rx, it.ry];
        const pts = { pelvis: [...J.pelvis], chest: [...J.chest], head: [...J.head], ankle0: [...J.legs[0].ankle], ankle1: [...J.legs[1].ankle], hand0: [...J.arms[0].hand], hand1: [...J.arms[1].hand] };
        const rec = { x, y, k: J.k, kind: pose.kind, made: captured.made(p.id), down: captured.down(p.id), pts, feet, v: it.v, sp: on ? Math.hypot(on.vx, on.vy) : 0, out: it.out, face: pose.face ?? p.facing };
        out.set(p.id, rec);
        // Nothing of him jumps: over the ground, less what he is walking.
        // (The frame he is up the ground under him is handed over; he
        // doesn't move.)
        const w = prev && prev.get(p.id);
        if (w && !ctx.snap && (ctx.deadFor > 0 || st.phase === "presnap"))
          for (const [name, v] of Object.entries(pts)) {
            const d = Math.max(0, dist(v, w.pts[name]) - rec.sp / 60 - (ctx.deadFor < 1.3 ? Math.hypot(p.vx, p.vy) / 60 : 0));
            assert.ok(d < LIMIT[name.replace(/\d$/, "")], `play ${n}, ${(ctx.deadFor || 0).toFixed(2)} s after the whistle: ${p.id}'s ${name} moves ${d.toFixed(2)} yd in a frame (${w.made} then ${rec.made}; ${w.kind} then ${rec.kind}; root ${Math.hypot(x - w.x, y - w.y).toFixed(2)}; walking ${rec.sp.toFixed(1)}; facing ${w.face.toFixed(2)} then ${rec.face.toFixed(2)}; hips ${dist(pts.pelvis, w.pts.pelvis).toFixed(2)})`);
          }
      }
      prev = out;
      now += 1 / 60;
      return out;
    };
    return { frame, after, captured };
  };
  let carried = null;
  for (let n = 0; n < plays.length; n++) {
    const [formation, concept, coverage, at, ends] = plays[n];
    const setup = { ...snapSetup(m), los: 35, formation, concept, kill: "stick", coverage, auto: true };
    const seed = seedFor(m, setup, 3 + n, (st) => toContact(st, at), ENDS[ends]);
    const state = m.engine.createSnap({ ...setup, seed });
    // (A completion and the sack from a camera in the quarterback's eyes.)
    const eyes = n === 1 || n === 5 ? state.qb.id : undefined;
    const { frame, after, captured } = wire(state, n, eyes);
    frame({ state, snap: true });
    m.engine.command(state, { type: "snap" });
    let thrown = false;
    for (let i = 0; i < 1500 && state.phase !== "dead"; i++) {
      if (!thrown && state.phase === "live" && state.t >= at && state.reads.length) thrown = m.engine.command(state, { type: "throw", id: state.reads[0].id, throwType: "bullet" });
      m.engine.step(state);
      if (state.phase !== "dead") frame({ state, snap: false });
    }
    const r = state.result;
    const c = r.kind === "sack" ? state.qb : state.carrier ? state.byId[state.carrier] : null;
    const fallers = new Set();
    if (c && !r.oob && ["sack", "complete", "scramble", "run"].includes(r.kind) && c.y < 100) {
      fallers.add(c.id);
      if (r.by) fallers.add(r.by);
    }
    const all = [...state.offense, ...state.defense];
    const spot = c && ["complete", "run", "scramble", "sack"].includes(r.kind) ? c.y : state.los;
    let last = null;
    const first = frame({ state, snap: false, fallers, deadFor: 0 });
    const lay = new Map();
    const clear = new Set();
    let aSecondAgo = null;
    for (let i = 1; i <= 9 * 60; i++) {
      const t = i / 60;
      const before = last || first;
      if (i === 8 * 60 + 1) aSecondAgo = before;
      last = frame({ state, snap: false, fallers, deadFor: t });
      // Nobody is walked through or slid about. Two men on their feet
      // stay as far apart as two bodies are (or as they were when the
      // whistle went); a man is moved over the ground by his own walking;
      // he turns no faster than a man walking does; and one who is clear
      // of a man on the ground doesn't walk on to him.
      for (let a = 0; a < all.length; a++) {
        const v = last.get(all[a].id);
        const w = before.get(all[a].id);
        if (v.down || w.down || fallers.has(all[a].id) || v.out) continue;
        const what = `play ${n}, ${t.toFixed(2)} s after the whistle: ${all[a].id}`;
        const slid = Math.hypot((v.x - w.x) * 60 - (v.v ? v.v[0] : 0), (v.y - w.y) * 60 - (v.v ? v.v[1] : 0));
        assert.ok(slid < 1.3, `${what} is slid at ${slid.toFixed(1)} yd/s`);
        if (v.sp > 0.5 && w.sp > 0.5) {
          const turns = Math.abs(Math.atan2(v.v[0] * w.v[1] - v.v[1] * w.v[0], v.v[0] * w.v[0] + v.v[1] * w.v[1])) * 60;
          assert.ok(turns < 3.3, `${what} turns at ${turns.toFixed(1)} radians a second`);
          if (turns > 0.5) seen.turned++;
        }
        for (const id of fallers) {
          const b = last.get(id);
          if (!b.down || b.pts.pelvis[2] > 0.5 * b.k) continue;
          const d = Math.min(Math.hypot(v.x - b.pts.head[0], v.y - b.pts.head[1]), Math.hypot(v.x - b.pts.pelvis[0], v.y - b.pts.pelvis[1]), Math.hypot(v.x - b.feet[0], v.y - b.feet[1]));
          if (d > 0.8) clear.add(all[a].id + id);
          else if (clear.has(all[a].id + id)) assert.ok(d > 0.4, `${what} walks on to ${id}, ${d.toFixed(2)} yd from him on the ground`);
        }
        for (let b = a + 1; b < all.length; b++) {
          const u = last.get(all[b].id);
          // (Nor a man being run out of bounds: he was passed over as the
          // first of a pair and not as the second, so a man chasing beside
          // the tackler was held to keep off him.)
          if (u.down || u.out) continue;
          const [fa, fb] = [first.get(all[a].id), first.get(all[b].id)];
          const d = Math.hypot(v.x - u.x, v.y - u.y);
          assert.ok(d > Math.min(Math.hypot(fa.x - fb.x, fa.y - fb.y), 0.62) - 0.05, `${what} and ${all[b].id} are ${d.toFixed(2)} yd apart`);
        }
      }
      for (const p of all) {
        const v = last.get(p.id);
        const was = Math.hypot(p.vx, p.vy);
        // Nobody runs on: he never goes faster than he was going, and
        // from a second and a half on nobody is faster than a jog. (A man
        // run out of bounds is run out: that has its own test.)
        if (!v.out) assert.ok(v.sp < Math.max(was, 4.2) + 0.2 && (t < 1.5 || v.sp < 4.2), `play ${n}: ${p.id} is going ${v.sp.toFixed(1)} yd/s ${t.toFixed(2)} s after the whistle`);
        if (!fallers.has(p.id)) continue;
        // A man who went down stays where he lies until he is up. (Where
        // he lies half a second in. A tackle made from a step off is drawn
        // as a dive: the tackler is brought to the man over the first fifth
        // to a third of a second, up to two yards. Taken from his first
        // frame down, that dive was called a slide.)
        if (v.down && t >= 0.5) {
          if (!lay.has(p.id)) lay.set(p.id, [v.x, v.y]);
          assert.ok(Math.hypot(v.x - lay.get(p.id)[0], v.y - lay.get(p.id)[1]) < 0.35, `play ${n}: ${p.id} slides ${Math.hypot(v.x - lay.get(p.id)[0], v.y - lay.get(p.id)[1]).toFixed(2)} yd while he is down`);
        }
        if (t > 1.2 && t < 1.4) assert.ok(v.pts.pelvis[2] < 0.5 * v.k, `play ${n}: ${p.id} isn't down ${t.toFixed(2)} s after the whistle`);
        // And he is on his feet inside six seconds (the last man's clock
        // has him up at five) and stays on them: not down, his hips over
        // three quarters of his size. (Getting up, they come through a half
        // of it. A man standing still has them from 0.84 of it up, swaying.
        // Asking for 0.85 at the ninth second called a man who had got up
        // and walked to his place "still down" when it found him low in the
        // sway: one in twelve of them on other seeds.)
        if (t >= 6 && p.id !== eyes) assert.ok(!v.down && v.pts.pelvis[2] > 0.75 * v.k, `play ${n}: ${p.id} is not on his feet ${t.toFixed(2)} s after the whistle (his hips are at ${(v.pts.pelvis[2] / v.k).toFixed(2)} of his size)`);
      }
      // A second into the next play's result the next snap can be set
      // under them: keep one such moment for the carry below.
      if (n === 0 && i === 75) carried = { state, seed, spots: new Map([...last].map(([id, v]) => [id, [v.x, v.y]])), down: [...fallers] };
    }
    for (const id of fallers) {
      // (The player the camera sits in doesn't get up: a camera in his
      // eyes would rise through his own linemen looking at the sky.)
      if (id === eyes) {
        assert.ok(last.get(id).down && last.get(id).pts.pelvis[2] < 0.5 * last.get(id).k, `play ${n}: ${id}, whose eyes the camera is in, got up`);
        seen.stayed++;
        continue;
      }
      seen.fell++;
    }
    // Everyone has headed back: the offense behind where the ball is dead,
    // the defense beyond it, and nearly all of them have moved. A man who
    // isn't back yet is still on his way: he has covered a yard in the
    // last second. (It was his speed at the ninth second that was asked
    // for. A receiver 24 yd downfield at the whistle, jogging back, was
    // called stopped in the frame he came up to a man in his way.) (Not the
    // player the camera sits in: the picture never walks him anywhere.)
    for (const p of all) {
      const v = last.get(p.id);
      const went = Math.hypot(v.x - first.get(p.id).x, v.y - first.get(p.id).y);
      if (p.id === eyes) {
        assert.ok(went < 1e-9 && after.get(p.id) === null, `play ${n}: ${p.id}, whose eyes the camera is in, was walked ${went.toFixed(2)} yd`);
        continue;
      }
      if (went > 1) seen.walked++;
      if (p.side === "O" ? v.y < spot - 3 : v.y > spot + 2) seen.back++;
      else assert.ok(Math.hypot(v.x - aSecondAgo.get(p.id).x, v.y - aSecondAgo.get(p.id).y) > 1, `play ${n}: ${p.id} has stopped ${(v.y - spot).toFixed(1)} yd from where the ball is dead, on the wrong side of it`);
    }
    assert.equal(captured.down("nobody"), false);
    assert.equal(after.get("nobody"), null);
  }
  // (And men did go round each other.)
  assert.ok(seen.fell >= 5 && seen.stayed === 1 && seen.walked > 100 && seen.back > 100 && seen.turned > 1000 && seen.kept > 5, JSON.stringify(seen));

  // The next snap set a second and a quarter after the whistle, with two
  // men still on the ground: everyone comes in from where he was drawn.
  {
    const next = m.engine.createSnap({ ...snapSetup(m), seed: 11, los: 41 });
    const motion = m.motion.createMotion();
    const after = createAfter();
    after.carry(next, carried.spots);
    let most = 0;
    let was = null;
    for (let i = 0; i < 7 * 60; i++) {
      // (In the huddle for five seconds, then at the line.)
      after.update(next, { deadFor: 0, dt: 1 / 60, replay: false, fallers: null, down: null, shoved: [], huddle: i < 300 });
      const at = new Map();
      for (const p of [...next.offense, ...next.defense]) {
        const a = after.get(p.id);
        const [x, y] = [p.x + (a ? a.dx : 0), p.y + (a ? a.dy : 0)];
        at.set(p.id, [x, y]);
        if (i === 0 && carried.spots.has(p.id)) {
          // He starts where he was, however far that is.
          const from = carried.spots.get(p.id);
          assert.ok(Math.hypot(x - from[0], y - from[1]) < 0.2, `${p.id} starts ${Math.hypot(x - from[0], y - from[1]).toFixed(2)} yd from where he was drawn`);
        }
        if (was) most = Math.max(most, Math.hypot(x - was.get(p.id)[0], y - was.get(p.id)[1]) * 60);
        // He strides in: the pose is a man moving, not a man in a huddle.
        if (a && Math.hypot(a.vx, a.vy) > 2) assert.notEqual(motion.pose(p, { state: next, huddle: true, carry: true }, i / 60, { dx: a.dx, dy: a.dy, vx: a.vx, vy: a.vy }).kind, "huddle");
      }
      was = at;
    }
    // Nobody pops: no faster than a man running in, and all of them home.
    assert.ok(most < 7.7, `a man comes in at ${most.toFixed(1)} yd/s`);
    for (const p of [...next.offense, ...next.defense]) assert.equal(after.get(p.id), null, `${p.id} isn't in after seven seconds`);
    // And a man still far off when they come to the line is on his spot
    // within a second of it.
    const late = createAfter();
    const near = new Map([...next.offense, ...next.defense].map((p) => [p.id, [p.x + 2, p.y + 1, 0]]));
    assert.equal(late.carry(next, new Map([...near, [next.qb.id, [next.qb.x + 30, next.qb.y + 20, 0]]])), true);
    assert.ok(Math.abs(late.get(next.qb.id).dx - 30) < 1e-6);
    for (let i = 0; i < 66; i++) late.update(next, { deadFor: 0, dt: 1 / 60, replay: false, down: null, shoved: [], huddle: false });
    assert.equal(late.get(next.qb.id), null);
    // A next snap far up the field is another moment of the game: nobody
    // runs forty yards to it. They are in its huddle, as on any cut.
    const far = createAfter();
    assert.equal(far.carry(next, new Map([...near].map(([id, at]) => [id, [at[0], at[1] + 40, 0]]))), false);
    for (const p of [...next.offense, ...next.defense]) assert.equal(far.get(p.id), null);
  }

  // The same with the bodies themselves. The two men on the ground stay on
  // the ground where they lie when the next snap is set under them, get up
  // as they would have, and then come in.
  {
    const [formation, concept, coverage, at] = plays[0];
    const state = m.engine.createSnap({ ...snapSetup(m), seed: carried.seed, los: 35, formation, concept, kill: "stick", coverage, auto: true });
    const { frame, after, captured } = wire(state, "carried");
    frame({ state, snap: true });
    m.engine.command(state, { type: "snap" });
    let thrown = false;
    for (let i = 0; i < 1500 && state.phase !== "dead"; i++) {
      if (!thrown && state.phase === "live" && state.t >= at && state.reads.length) thrown = m.engine.command(state, { type: "throw", id: state.reads[0].id, throwType: "bullet" });
      m.engine.step(state);
      if (state.phase !== "dead") frame({ state, snap: false });
    }
    const fallers = new Set(carried.down);
    assert.equal(fallers.size, 2);
    let last = null;
    for (let i = 0; i <= 75; i++) last = frame({ state, snap: false, fallers, deadFor: i / 60 });
    const lay = new Map([...fallers].map((id) => [id, [...last.get(id).pts.pelvis]]));
    const next = m.engine.createSnap({ ...snapSetup(m), seed: 11, los: 41 });
    const from = new Map([...last].map(([id, v]) => [id, [v.x, v.y, v.face, v.v ? v.v[0] : 0, v.v ? v.v[1] : 0]]));
    after.carry(next, from);
    let up = 0;
    for (let i = 0; i < 9 * 60; i++) {
      const f = frame({ state: next, snap: false, carry: i === 0, from: i === 0 ? from : null, huddle: true }, next);
      if (i === 0) for (const [id, v] of f) assert.ok(Math.hypot(v.x - from.get(id)[0], v.y - from.get(id)[1]) < 0.2, `${id} pops when the next snap is set`);
      // Coming in, nobody walks through anybody. (From hips to hips, not
      // from where one man is put to where the other is: the frame a man
      // is up off the ground he is still put where he went down, and his
      // hips are a step from there.)
      const ids = [...f.keys()];
      for (let a = 0; a < ids.length; a++)
        for (let b = a + 1; b < ids.length; b++) {
          const [u, w] = [f.get(ids[a]), f.get(ids[b])];
          if (u.down || w.down || (!after.get(ids[a]) && !after.get(ids[b]))) continue;
          const d = Math.hypot(u.pts.pelvis[0] - w.pts.pelvis[0], u.pts.pelvis[1] - w.pts.pelvis[1]);
          assert.ok(d > 0.45, `${ids[a]} and ${ids[b]} are ${d.toFixed(2)} yd apart ${(i / 60).toFixed(2)} s after the next snap was set`);
        }
      for (const id of fallers) {
        const v = f.get(id);
        if (!v) continue;
        // Down, he is where he lay; nobody drags him to the huddle.
        if (v.down) assert.ok(dist(v.pts.pelvis, lay.get(id)) < 1.6 && (i > 30 || v.pts.pelvis[2] < 0.5 * v.k), `${id} is ${dist(v.pts.pelvis, lay.get(id)).toFixed(2)} yd from where he lay, ${(i / 60).toFixed(2)} s after the next snap was set`);
        else if (i === 9 * 60 - 1) up++;
      }
      last = f;
    }
    assert.equal(up, [...fallers].filter((id) => last.has(id)).length);
    for (const id of fallers) if (last.has(id)) assert.ok(last.get(id).pts.pelvis[2] > 0.8 * last.get(id).k && after.get(id) === null, `${id} isn't up and in nine seconds after the next snap was set`);
  }
});

// The walking after the whistle and the walking in to the next snap, without
// a snap's dice: the simulation's players put where a scene wants them.
// Where `after` (motion.js createAfter) draws a man: [x, y, how fast he is
// going: x, y].
const drawnAt = (after, p) => {
  const a = after.get(p.id);
  return a ? [p.x + a.dx, p.y + a.dy, a.vx, a.vy] : [p.x, p.y, 0, 0];
};
// A play just dead (an incompletion), everyone standing where he lined up.
function deadPlay(m) {
  const state = m.engine.createSnap(snapSetup(m));
  m.engine.command(state, { type: "snap" });
  m.engine.step(state);
  for (const p of [...state.offense, ...state.defense]) [p.vx, p.vy, p.down] = [0, 0, 0];
  state.phase = "dead";
  state.result = { kind: "incomplete" };
  return state;
}
const whistled = (i, more = {}) => ({ deadFor: i / 60, dt: 1 / 60, replay: false, fallers: new Set(), down: () => false, bodies: [], scale: 1, shoved: [], huddle: false, ...more });

test("after the whistle a man goes round whoever is in his way: a man knocked down in the play, a man a little to one side of dead ahead, and a man he is face to face with beside one on the ground", async () => {
  const m = await load();
  const { createAfter } = m.motion;

  // A man knocked down in the play (a cut block, a broken tackle) is on his
  // knees where he is until he gets up and walks. He was left out of the
  // men in the way, and a man running on after the whistle ran through
  // him. Now the runner goes round him or pulls up, and he is not moved.
  for (const [from, speed] of [[2, 7], [1.2, 5], [3, 8]]) {
    const state = deadPlay(m);
    const [a, b] = [state.byId.d_FS, state.byId.d_SS];
    [a.x, a.y, a.down] = [10, 60, 0.4];
    [b.x, b.y, b.vx, b.vy, b.facing] = [10, 60 - from, 0, speed, Math.PI / 2];
    const after = createAfter();
    let nearest = Infinity;
    for (let i = 0; i <= 40; i++) {
      after.update(state, whistled(i));
      const [A, B] = [drawnAt(after, a), drawnAt(after, b)];
      nearest = Math.min(nearest, Math.hypot(A[0] - B[0], A[1] - B[1]));
      if (i <= 27) assert.ok(Math.hypot(A[0] - a.x, A[1] - a.y) < 1e-9, `the man on his knees is moved ${Math.hypot(A[0] - a.x, A[1] - a.y).toFixed(2)} yd`);
    }
    assert.ok(nearest > 0.57, `a man running on at ${speed} yd/s from ${from} yd comes within ${nearest.toFixed(2)} yd of a man knocked down in the play`);
  }

  // A man pulled up is moved by the parting and no more: the frame he
  // stops he was moved a last step with no speed to show for it.
  for (const speed of [1, 0.6, 2.5]) {
    const state = deadPlay(m);
    const [a, b] = [state.byId.d_FS, state.byId.d_SS];
    [a.x, a.y, a.vx, a.vy] = [10, 60, 0, speed];
    // (The other man is behind him: they are parted the way he is going.)
    [b.x, b.y] = [10, 59.9];
    const after = createAfter();
    let prev = null;
    for (let i = 0; i <= 60; i++) {
      after.update(state, whistled(i));
      const A = drawnAt(after, a);
      if (prev) {
        const slid = Math.hypot((A[0] - prev[0]) * 60 - A[2], (A[1] - prev[1]) * 60 - A[3]);
        assert.ok(slid < 1.2 + 1e-6, `going ${speed} yd/s at the whistle, he is moved ${slid.toFixed(2)} yd/s beyond his own speed in frame ${i}`);
      }
      prev = A;
    }
  }

  // Walking back, a man who comes up against another a little to the left
  // of dead ahead goes round him. (He passes a man dead ahead on the one
  // hand and a man well to one side on the other; the veer eased from one
  // to the other through none at all, and at a sine of about 0.13 he turned
  // into the man and stood there: for 13 seconds, in this scene.)
  const walksTo = (id, from) => {
    const state = deadPlay(m);
    const p = state.byId[id];
    [p.x, p.y] = from;
    const after = createAfter();
    for (let i = 0; i <= 900; i++) after.update(state, whistled(i, { eyes: "o_QB" }));
    return drawnAt(after, p);
  };
  const from = [14, 52];
  const to = walksTo("d_FS", from);
  for (const sine of [0, 0.08, 0.119, 0.13, 0.14, 0.16, 0.3, -0.1]) {
    const state = deadPlay(m);
    const [b, a] = [state.byId.d_FS, state.qb];
    [b.x, b.y] = from;
    const far = Math.hypot(to[0] - b.x, to[1] - b.y);
    const [ux, uy] = [(to[0] - b.x) / far, (to[1] - b.y) / far];
    // (The quarterback, whom nothing moves when the camera is in his eyes,
    // stands up against him, that far to the left of his way.)
    const ang = Math.asin(sine);
    [a.x, a.y] = [b.x + 0.63 * (ux * Math.cos(ang) - uy * Math.sin(ang)), b.y + 0.63 * (uy * Math.cos(ang) + ux * Math.sin(ang))];
    const after = createAfter();
    let stood = 0;
    let longest = 0;
    let got = null;
    for (let i = 0; i <= 720; i++) {
      after.update(state, whistled(i, { eyes: a.id }));
      const B = drawnAt(after, b);
      // (Up against him and all but stopped, once he has set off.)
      stood = i > 120 && Math.hypot(B[0] - a.x, B[1] - a.y) < 1 && Math.hypot(B[2], B[3]) < 0.3 ? stood + 1 : 0;
      longest = Math.max(longest, stood);
      if (got === null && Math.hypot(B[0] - to[0], B[1] - to[1]) < 0.3) got = i / 60;
    }
    assert.ok(longest < 30 && got !== null, `a man standing ${sine} to the left of dead ahead (the sine): he stands against him for ${(longest / 60).toFixed(2)} s and ${got === null ? "isn't where he was going 12 s after the whistle" : `is where he was going at ${got.toFixed(1)} s`}`);
  }

  // After a sack seen from the quarterback's eyes he does not get up. A
  // guard walking back and an end walking the other way, each with the
  // other on the side he would pass by and the quarterback on the ground
  // on the other, each turned into the other and stood there for as long
  // as it was shown. Kept standing, a man now tries the other hand.
  // [how far west and south of the guard the quarterback's hips are; how
  // far east and south of him the end is; the way the quarterback lies.]
  for (const [qx, qy, ex, ey, lies] of [[0.54, 1.57, 0.23, 1.05, 1.45], [0.25, 0.92, 0.09, 0.91, 0.14], [0.8, 1.23, -0.13, 0.77, 0.74]]) {
    const state = deadPlay(m);
    state.result = { kind: "sack", by: "d_LDT", yards: -7 };
    const [q, a, b] = [state.qb, state.byId.o_RG, state.byId.d_RE];
    // (Everyone else well away.)
    for (const p of [...state.offense, ...state.defense]) if (p !== q && p !== a && p !== b) [p.x, p.y] = [p.x < 26 ? 4 + (p.y % 7) : 48 - (p.y % 7), p.y + (p.side === "O" ? -14 : 14)];
    [a.x, a.y] = [27.3, 29.4];
    [b.x, b.y] = [a.x + ex, a.y - ey];
    [q.x, q.y] = [a.x - qx, a.y - qy];
    const [cx, cy] = [Math.cos(lies), Math.sin(lies)];
    const bodies = [q.x + cx * 0.9, q.y + cy * 0.9, q.x, q.y, q.x - cx * 0.95, q.y - cy * 0.95];
    const after = createAfter();
    for (let i = 0; i <= 600; i++) after.update(state, whistled(i, { fallers: new Set([q.id]), down: (id) => id === q.id, bodies, eyes: q.id }));
    const [A, B] = [drawnAt(after, a), drawnAt(after, b)];
    assert.ok(A[1] < q.y - 3 && B[1] > q.y + 2, `ten seconds after the sack the guard is ${(A[1] - q.y).toFixed(1)} yd from the ball's line and the end ${(B[1] - q.y).toFixed(1)}: neither has got past the other`);
  }
});

test("coming in to the next snap nobody is run into, walked through or stood on: a man running in sees a man in his way in time, two men bound for places side by side part, and a man whose place is where a man lies waits by him", async () => {
  const m = await load();
  const { createAfter } = m.motion;
  const next = () => m.engine.createSnap({ ...snapSetup(m), seed: 11, los: 41 });
  const coming = (more = {}) => ({ deadFor: 0, dt: 1 / 60, replay: false, fallers: null, down: null, shoved: [], huddle: true, scale: 1, ...more });

  // A man up late off the ground runs in from fifteen yards at seven and a
  // half yards a second. He began to go round a man from a walker's yard
  // off: he ran on to one standing in his way, stopped dead (7.5 yd/s to
  // nothing in a frame) and squeezed by 0.37 to 0.56 yd from him. Running,
  // he now sees him from further off.
  for (const aside of [0, 0.1, -0.1, 0.3]) {
    const state = next();
    const [b, a] = [state.byId.d_FS, state.byId.d_SS];
    const gap = Math.hypot(a.x - b.x, a.y - b.y);
    const [ux, uy] = [(a.x - b.x) / gap, (a.y - b.y) / gap];
    // (He starts nine yards beyond the other man, who stands in his own
    // place: on the line through their two places, and `aside` off it.)
    const after = createAfter();
    assert.equal(after.carry(state, new Map([[b.id, [a.x + ux * 9 - uy * aside, a.y + uy * 9 + ux * aside, 0, 0, 0]]])), true);
    let nearest = Infinity;
    let was = 0;
    let fastest = 0;
    for (let i = 0; i < 480; i++) {
      after.update(state, coming());
      const B = drawnAt(after, b);
      nearest = Math.min(nearest, Math.hypot(B[0] - a.x, B[1] - a.y));
      const sp = Math.hypot(B[2], B[3]);
      fastest = Math.max(fastest, sp);
      // (On his way, not as he pulls up in his place.)
      if (Math.hypot(B[0] - b.x, B[1] - b.y) > 2) assert.ok(was - sp < 2, `with a man standing ${aside} yd off his line, he goes from ${was.toFixed(1)} to ${sp.toFixed(1)} yd/s in a frame`);
      was = sp;
    }
    assert.ok(fastest > 7, `he runs in at ${fastest.toFixed(1)} yd/s`);
    assert.ok(nearest > 0.62, `with a man standing ${aside} yd off his line, he passes ${nearest.toFixed(2)} yd from him`);
    assert.equal(after.get(b.id), null, "he isn't in his place eight seconds on");
  }

  // Two linemen whose places are side by side, a yard and a third apart,
  // each from `[yards to the right of his place, yards behind it]`. Each
  // walks his last steps straight in, and they came 0.61 to 0.77 yd from
  // each other in these (0.41 in a whole play): two linemen are 0.9 yd
  // wide. Now they part.
  for (const [id, by, mine, his] of [["o_C", "o_RG", [4.95, 6.76], [1.93, 6.92]], ["o_C", "o_RG", [4.5, 6], [1.5, 6.5]], ["o_RG", "o_RT", [5.2, 7], [2.2, 7]], ["o_LG", "o_C", [5, 6.8], [2, 6.9]]]) {
    const state = next();
    const [b, a] = [state.byId[id], state.byId[by]];
    const after = createAfter();
    assert.equal(after.carry(state, new Map([[b.id, [b.x + mine[0], b.y - mine[1], 0, 0, 0]], [a.id, [a.x + his[0], a.y - his[1], 0, 0, 0]]])), true);
    let nearest = Infinity;
    for (let i = 0; i < 360; i++) {
      after.update(state, coming());
      const [B, A] = [drawnAt(after, b), drawnAt(after, a)];
      nearest = Math.min(nearest, Math.hypot(B[0] - A[0], B[1] - A[1]));
    }
    assert.ok(nearest > 0.88, `${id} and ${by}, walking in to places side by side, come ${nearest.toFixed(2)} yd from each other`);
    assert.ok(after.get(b.id) === null && after.get(a.id) === null, `${id} and ${by} aren't both in their places six seconds on`);
  }

  // A man whose place in the next snap is where a man lies. He walked on to
  // him (his last steps are straight in) and stood there while the man got
  // up under him. Now he waits by him, and takes his place when he is up.
  // [where the man's hips are from the other's place.] He lies for 3 s.
  for (const [dx, dy] of [[0, 0], [0.3, 0.2], [0.5, -0.4]]) {
    const state = next();
    const [b, f] = [state.byId.d_NB, state.byId.d_FS];
    const hips = [b.x + dx, b.y + dy];
    const bodies = [hips[0] - 0.9, hips[1], hips[0], hips[1], hips[0] + 0.95, hips[1]];
    const after = createAfter();
    assert.equal(after.carry(state, new Map([[b.id, [b.x + 3, b.y - 5, 0, 0, 0]], [f.id, [hips[0], hips[1], 0, 0, 0]]])), true);
    let nearest = Infinity;
    let before = null;
    let got = null;
    for (let i = 0; i < 360; i++) {
      const lying = i < 180;
      after.update(state, coming({ down: (id) => lying && id === f.id, bodies: lying ? bodies : [] }));
      const B = drawnAt(after, b);
      if (lying) nearest = Math.min(nearest, ...[0, 2, 4].map((j) => Math.hypot(B[0] - bodies[j], B[1] - bodies[j + 1])));
      if (i === 149) before = B;
      // (Waiting, he edges round him at a third of a walk at the most:
      // he doesn't walk on the spot.)
      if (i === 179) assert.ok(Math.hypot(B[0] - before[0], B[1] - before[1]) < 0.3 && Math.hypot(B[2], B[3]) < 0.6, `waiting by a man lying ${dx}, ${dy} from his place he goes ${Math.hypot(B[0] - before[0], B[1] - before[1]).toFixed(2)} yd in half a second, and is walking at ${Math.hypot(B[2], B[3]).toFixed(2)} yd/s`);
      if (got === null && !after.get(b.id)) got = i / 60;
    }
    assert.ok(nearest > 0.66, `with a man lying ${dx}, ${dy} from his place, he comes ${nearest.toFixed(2)} yd from his head, his hips or his feet`);
    assert.ok(got !== null && got > 3 && got < 4, `with a man lying ${dx}, ${dy} from his place for 3 s, he is in it ${got === null ? "never" : `${got.toFixed(1)} s after the next snap was set`}`);
  }
});

test("after the whistle nobody is left in mid-stride, and a man run out of bounds runs out on his own legs", async () => {
  const m = await load();
  const lib = m.captured.parseClips(bytes("mocap.bin"));
  const { shoveEase } = m.motion;
  // A screen run out of bounds, drawn to its whistle and a second and a half on.
  let found = null;
  for (const coverage of ["cover1", "cover2", "cover3"]) {
    for (let seed = 1; !found && seed <= 60; seed++) {
      const state = m.engine.createSnap({ ...snapSetup(m), seed, los: 35, formation: "gunTrips", concept: "bubbleScreen", kill: "stick", coverage, auto: true });
      const motion = m.motion.createMotion();
      const captured = m.captured.createCaptured(lib);
      let now = 0;
      const frame = (ctx) => {
        const out = new Map();
        const on = shoveEase(state, ctx.deadFor || 0) || [];
        for (const p of [...state.offense, ...state.defense]) {
          const e = on.find((o) => o.id === p.id) || null;
          const pose = motion.pose(p, ctx, now, e);
          const it = { p, pose, x: p.x + (e ? e.dx : 0), y: p.y + (e ? e.dy : 0), v: e ? [e.vx, e.vy] : null };
          out.set(p.id, { pose, it, J: captured.joints(it, ctx, now, 1) });
        }
        now += 1 / 60;
        return out;
      };
      frame({ state, snap: true });
      m.engine.command(state, { type: "snap" });
      let thrown = false;
      for (let i = 0; i < 1200 && state.phase !== "dead"; i++) {
        if (!thrown && state.phase === "live" && state.t >= 0.6) thrown = m.engine.command(state, { type: "throw", id: state.reads[0].id, throwType: "bullet" });
        m.engine.step(state);
        frame({ state, snap: false });
      }
      if (!state.result.oob || !state.result.by) continue;
      const shots = [];
      for (let i = 0; i <= 90; i++) shots.push(frame({ state, snap: false, fallers: new Set(), deadFor: i / 60 }));
      found = { state, shots };
    }
  }
  assert.ok(found, "a snap where the ball carrier is run out of bounds");
  const { state, shots } = found;
  const c = state.byId[state.carrier];
  const d = state.byId[state.result.by];
  const ankles = (J) => [J.legs[0].ankle, J.legs[1].ankle];
  const up = (J) => Math.max(...ankles(J).map((a) => a[2] / J.k));

  // Everyone who was running when it blew: in mid-stride then, and a second
  // on standing with both feet down. (The simulation leaves him the speed he
  // had; nothing moves him, so nothing steps his legs on.)
  const running = [...state.offense, ...state.defense].filter((p) => p !== c && p !== d && !(p.down > 0) && Math.hypot(p.vx, p.vy) > 5);
  assert.ok(running.length >= 3, `only ${running.length} men were running at the whistle`);
  assert.ok(running.some((p) => up(shots[0].get(p.id).J) > 0.2), "someone has a foot off the ground at the whistle");
  for (const p of running) {
    for (const i of [60, 90]) {
      const { pose, J } = shots[i].get(p.id);
      assert.equal(pose.kind, "stand", `${p.id} ${i} frames after the whistle`);
      assert.ok(up(J) < 0.14, `${p.id} has a foot ${up(J).toFixed(2)} yd up ${i} frames after the whistle`);
    }
    const [a, b] = [shots[60].get(p.id).J, shots[90].get(p.id).J];
    // (He breathes and shifts his weight; he doesn't travel.)
    assert.ok(dist(a.pelvis, b.pelvis) < 0.15, `${p.id}'s hips go ${dist(a.pelvis, b.pelvis).toFixed(2)} yd in the half second after that`);
  }

  // The two at the sideline run on. Each foot comes off the ground and goes
  // back down while he covers his ground, his body is where he is drawn,
  // and at the end he stands.
  for (const p of [c, d]) {
    const lifts = [0, 0];
    const was = [false, false];
    let far = 0;
    for (let i = 0; i <= 90; i++) {
      const { it, J } = shots[i].get(p.id);
      assert.ok(Math.hypot(J.pelvis[0] - it.x, J.pelvis[1] - it.y) < 0.6, `${p.id}'s hips are ${Math.hypot(J.pelvis[0] - it.x, J.pelvis[1] - it.y).toFixed(2)} yd from where he is drawn`);
      ankles(J).forEach((a, s) => {
        const off = a[2] / J.k > 0.17;
        if (off && !was[s]) lifts[s]++;
        was[s] = off;
      });
      far = Math.hypot(it.x - p.x, it.y - p.y);
    }
    if (far > 1.5) assert.ok(lifts[0] + lifts[1] >= 2, `${p.id} goes ${far.toFixed(1)} yd on ${lifts[0] + lifts[1]} steps`);
    assert.ok(up(shots[90].get(p.id).J) < 0.14, `${p.id} ends with a foot ${up(shots[90].get(p.id).J).toFixed(2)} yd up`);
  }
  const out = shots[90].get(c.id);
  const edge = c.x < 160 / 6 ? -1 : 1;
  assert.ok((out.J.pelvis[0] - (edge < 0 ? 0 : 160 / 3)) * edge > 0.5, "the carrier's hips end over the line");
  assert.equal(out.pose.kind, "carry");
});

// The seed of the ninth play below (spacing against cover 3), on which a
// defender misses a tackle after the catch and goes down.
const FLOORED_SEED = 6;

test("nothing of a player jumps: through whole plays, the whistle and after it, every part of him moves at a body's speed", async () => {
  const m = await load();
  const lib = m.captured.parseClips(bytes("mocap.bin"));
  const { tackleEase, shoveEase, createApart, createAfter, whoFalls, slides, wonBy } = m.motion;
  // The most a part may move in a sixtieth of a second, over the ground his
  // own legs covered (yards): his hips at ten yards a second, his chest at
  // thirteen and his head at fourteen (a blocker leaning three quarters of a
  // yard over his feet and turning with his man as fast as a man is drawn
  // turning), a foot at twenty-five (a sprinter's), a hand at thirty (a posed
  // hand goes at twenty, and he may be turning as fast as a man turns), and
  // the hand that throws at thirty-six. That counts everything the picture
  // does to him as well as his pose: easing him off a man he stands on,
  // diving him in to a tackle, keeping him off a camera in another man's
  // eyes. Before the changes of what a man is made of were eased, a change
  // of stride moved his hips a fifth of a yard in one frame, the arm jumped
  // three quarters of a yard at the release, a defender's hand to a ball
  // arriving was up in one frame, and a man knocked down was on his feet
  // again in one frame. Before the easing apart was eased, a quarterback
  // whose blocker got up beside him was thrown a third of a yard in one.
  const LIMIT = { pelvis: 0.17, chest: 0.21, head: 0.24, ankle: 0.42, hand: 0.5 };
  const model = m.skinned.parseModel(bytes("player.bin"));
  const mat = () => new m.three.MeshBasicMaterial();
  const skinned = m.skinned.createSkinned({ model, capacity: 22, shadows: false, materials: { body: mat(), helmet: mat(), stripe: mat(), mask: mat() }, numbers: { material: mat(), version: 0, cell: () => [0, 0, 1, 1] } });
  const uni = { jersey: "#aa0000", pants: "#ffffff", socks: "#aa0000", helmet: "#aa0000", mask: "#ffffff", stripe: "#ffffff" };
  const plays = [
    ["gunTrips", "spacing", "cover3", 1.5],
    ["gunTrips", "stick", "cover2", 1.5],
    ["gunTrips", "smash", "cover1", 1.8],
    ["gunTrips", "bubbleScreen", "cover3", 0.6],
    ["gunTrey", "flood", "cover3", 1.6],
    ["gunTrips", "verts", "cover2", 2.2],
    ["gunTrey", "shovel", "cover1", 0.5],
    ["gunTrips", "stick", "cover1", 99],
  ];
  // And four where the quarterback runs with it, from the cameras and from
  // his own eyes: tackled twice, and sliding twice (the last entry: how far
  // past the line he slides).
  const runs = [
    ["gunTrips", "verts", "cover2", 99, null],
    ["gunTrips", "smash", "cover3", 99, null],
    ["gunTrips", "stick", "cover1", 99, 4],
    ["gunTrips", "flood", "cover3", 99, 4],
  ];
  // And a touchdown pass from the cameras and an interception from his
  // eyes, with everyone's reactions after them.
  const scores = [scoringSnap(m, "td"), scoringSnap(m, "int")];
  const seen = { ticks: 0, made: new Set(), floored: 0, fell: 0, threw: 0, caught: 0, kept: 0, held: 0, slid: 0, ranDown: 0, scored: 0, taken: 0 };
  const most = {};
  for (let n = 0; n < 22; n++) {
    const running = n >= 16 && n < 20;
    const score = n >= 20 ? scores[n - 20] : null;
    const [formation, concept, coverage, at, slideAt] = score ? ["gunTrips", score.concept, score.coverage, 99, null] : running ? runs[n - 16] : plays[n % plays.length];
    const setup = { ...snapSetup(m), los: 35, formation, concept, kill: "stick", coverage, auto: !running, scramble: running };
    // (A run that ends the way it is here for: tackled in the field of
    // play, or with him sliding.)
    const seed = running ? seedFor(m, setup, 1 + n, (st) => runWithIt(m, st, n % 2 ? 1 : -1, slideAt, () => {}), (st) => (slideAt === null ? whoFalls(st).has(st.qb.id) && !slides(st) : slides(st))) : n === 8 ? FLOORED_SEED : 1 + n;
    const state = m.engine.createSnap(score ? scoreSetup(m, score) : { ...setup, seed });
    const motion = m.motion.createMotion();
    const captured = m.captured.createCaptured(lib);
    const apart = createApart();
    const after = createAfter();
    const guard = m.captured.createEyeGuard();
    // (Every other play from a camera in the quarterback's eyes: he is not
    // eased out of anyone's way, and nobody is let on to the lens.)
    const eyes = n % 2 ? state.qb.id : undefined;
    let now = 0;
    let prev = null;
    let wasLoose = false;
    const lying = [];
    const eased = new Map();
    const held = new Map();
    const placed = new Map();
    const stoodAt = new Map();
    const slidTo = new Map();
    const views = new Map();
    const frame = (ctx) => {
      ctx.eyes = eyes;
      ctx.alone = guard.alone();
      const lunged = tackleEase(state, ctx.fallers || null, ctx.deadFor || 0);
      const on = shoveEase(state, ctx.deadFor || 0) || [];
      const loose = state.phase === "dead";
      // (How far each man was eased off the next when the whistle went: he
      // starts from there, and it is not ground his legs covered.)
      if (loose && !wasLoose) for (const p of [...state.offense, ...state.defense]) eased.set(p.id, [...(apart.get(p.id) || [0, 0])]);
      after.update(state, { deadFor: ctx.deadFor || 0, dt: 1 / 60, replay: false, fallers: ctx.fallers, down: captured.down, bodies: lying, apart, scale: 1, shoved: on, eyes });
      const cur = new Map();
      // As the scene puts them: where the simulation has him, run on if he
      // was run out of bounds, eased out of the play after the whistle,
      // dived in if he made the tackle from a step off, eased off the men
      // he stands on, his joints from the recorded motion, and kept off
      // the lens.
      const list = [];
      for (const p of [...state.offense, ...state.defense]) {
        const walked = after.get(p.id);
        const a = walked || on.find((o) => o.id === p.id) || null;
        const e = a ? { ...a } : null;
        const it = { p, pose: motion.pose(p, ctx, now, e), x: p.x + (e ? e.dx : 0), y: p.y + (e ? e.dy : 0), v: e ? [e.vx, e.vy] : null, fixed: p.id === eyes };
        // Where his own legs have taken him.
        const off = walked ? eased.get(p.id) : null;
        [it.gx, it.gy] = [it.x - (off ? off[0] : 0), it.y - (off ? off[1] : 0)];
        if (lunged && lunged.id === p.id) {
          it.x += lunged.dx;
          it.y += lunged.dy;
        }
        list.push(it);
      }
      if (!loose) apart.update(list, 1, 1 / 60, !!ctx.snap || wasLoose, state.phase !== "presnap");
      wasLoose = loose;
      lying.length = 0;
      for (const it of list) {
        const J = (it.J = captured.joints(it, ctx, now, 1));
        // (On his feet after getting up, a step from where he went down:
        // from the next frame the picture has him there, and that step is
        // not one his parts take.)
        if (J.release) {
          after.place(it.p.id, J.release[0], J.release[1]);
          placed.set(it.p.id, [J.release[0], J.release[1]]);
        }
        if (captured.down(it.p.id) || it.pose.kind === "down") lying.push(J.head[0], J.head[1], J.pelvis[0], J.pelvis[1], (J.legs[0].ankle[0] + J.legs[1].ankle[0]) / 2, (J.legs[0].ankle[1] + J.legs[1].ankle[1]) / 2);
      }
      const me = list.find((it) => it.fixed);
      for (const it of list) [it.bx, it.by] = [it.x, it.y];
      const eye = me ? [...skinned.update([{ ...me, uni, near: true, headless: true }], 1).get(eyes).eye] : null;
      seen.kept += guard.clear(list, eyes, now, eye);
      for (const it of list) {
        const { p, pose, J } = it;
        // A man kept off the lens is not thrown about in the picture. From
        // the eye, his hips go no further in a frame than a man running by
        // (twelve yards a second), or than a tenth of a yard more than
        // they would have gone had he been left where he was: the guard
        // lets him back at four yards a second. (It was how far the guard
        // moved him over the ground that was held to a running man's
        // speed. A man who tackles the quarterback head on closes with him
        // at sixteen yards a second and is stopped at the lens: the guard
        // moves him a quarter of a yard that frame, and from the eye his
        // hips go half as far as they would have.) His parts are counted
        // over the ground he was moved as well.
        const off = [it.x - it.bx, it.y - it.by];
        const before = held.get(p.id) || [0, 0];
        held.set(p.id, off);
        if (eye) {
          const from = [J.pelvis[0] - eye[0], J.pelvis[1] - eye[1], J.pelvis[2] - eye[2]];
          const left = [from[0] - off[0], from[1] - off[1], from[2]];
          const was = views.get(p.id);
          views.set(p.id, { from, left });
          if (was && !ctx.snap && (off[0] || off[1] || before[0] || before[1])) {
            const goes = dist(from, was.from);
            const would = dist(left, was.left);
            seen.held++;
            most.kept = Math.max(most.kept || 0, goes - would);
            assert.ok(goes < Math.max(0.2, would + 0.1), `play ${n} at ${state.t.toFixed(2)} s${ctx.deadFor ? ` and ${ctx.deadFor.toFixed(2)} after the whistle` : ""}: kept off the lens, ${p.id}'s hips go ${goes.toFixed(2)} yd in a frame from the eye (${would.toFixed(2)} if he had been left)`);
          }
        } else views.delete(p.id);
        const stood = stoodAt.get(p.id) || [0, 0];
        // (A slide carries him on over the turf at the speed he was
        // running: that is ground he covers, like his stride's. Counted as
        // his hips moving, a quarterback sliding at eight and a half yards
        // a second was at the limit by that alone. He gets up where it
        // left him.)
        if (captured.slid(p.id).some((v) => v)) slidTo.set(p.id, [...captured.slid(p.id)]);
        const slid = slidTo.get(p.id) || [0, 0];
        const [x, y] = [it.gx + off[0] - stood[0] + slid[0], it.gy + off[1] - stood[1] + slid[1]];
        if (it.fixed) assert.ok(Math.hypot(it.x - p.x, it.y - p.y) < 1e-9, `${p.id}, whose eyes the camera is in, is drawn ${Math.hypot(it.x - p.x, it.y - p.y).toFixed(2)} yd from where the simulation has him`);
        const made = captured.made(p.id);
        seen.made.add(made.split(":")[0]);
        if (pose.role === "floored") seen.floored++;
        if (made === "fall") seen.fell++;
        if (made === "throw") seen.threw++;
        if (made.endsWith(":catch")) seen.caught++;
        const pts = { pelvis: [...J.pelvis], chest: [...J.chest], head: [...J.head], ankle0: [...J.legs[0].ankle], ankle1: [...J.legs[1].ankle], hand0: [...J.arms[0].hand], hand1: [...J.arms[1].hand] };
        const rec = { x, y, kind: pose.kind, made, pts };
        cur.set(p.id, rec);
        const was = prev && prev.get(p.id);
        if (!was || ctx.snap) continue;
        for (const [name, v] of Object.entries(pts)) {
          const w = was.pts[name];
          const d = Math.hypot(v[0] - w[0] - (x - was.x), v[1] - w[1] - (y - was.y), v[2] - w[2]);
          const part = name.replace(/\d$/, "");
          const lim = part === "hand" && (rec.made === "throw" || was.made === "throw") ? 0.6 : LIMIT[part];
          most[part] = Math.max(most[part] || 0, d);
          assert.ok(d < lim, `play ${n} (${concept}) at ${state.t.toFixed(2)} s${ctx.deadFor ? ` and ${ctx.deadFor.toFixed(2)} after the whistle` : ""}: ${p.id}'s ${part} moves ${d.toFixed(2)} yd in a frame (${was.kind} to ${rec.kind}, made of ${was.made} then ${rec.made})`);
        }
      }
      for (const [id, by] of placed) stoodAt.set(id, [(stoodAt.get(id) || [0, 0])[0] + by[0], (stoodAt.get(id) || [0, 0])[1] + by[1]]);
      placed.clear();
      prev = cur;
      now += 1 / 60;
      seen.ticks++;
    };
    for (let i = 0; i < 30; i++) frame({ state, snap: i === 0 });
    m.engine.command(state, { type: "snap" });
    let thrown = false;
    if (running) runWithIt(m, state, n % 2 ? 1 : -1, slideAt, frame);
    if (score) throwIt(m, state, score, frame);
    for (let i = 0; i < 1500 && state.phase !== "dead"; i++) {
      if (!thrown && state.phase === "live" && state.t >= at && state.reads.length) thrown = m.engine.command(state, { type: "throw", id: state.reads[0].id, throwType: "bullet" });
      m.engine.step(state);
      frame({ state, snap: false });
    }
    const r = state.result;
    const c = r.kind === "sack" ? state.qb : state.carrier ? state.byId[state.carrier] : null;
    const fallers = running || score ? whoFalls(state) : new Set();
    if (!running && !score && c && !r.oob && ["sack", "complete", "scramble", "run"].includes(r.kind)) {
      fallers.add(c.id);
      if (r.by) fallers.add(r.by);
    }
    if (running && fallers.has(state.qb.id)) seen[slides(state) ? "slid" : "ranDown"]++;
    if (score) seen[wonBy(state) === "O" ? "scored" : "taken"]++;
    // (Six seconds on: until the men who went down are on their feet
    // again and walking.)
    for (let i = 1; i <= 360; i++) frame({ state, snap: false, fallers, deadFor: i / 60 });
  }
  // All of it was there to be checked.
  assert.ok(seen.ticks > 4000, `${seen.ticks} frames`);
  for (const what of ["pose", "throw", "fall", "ready", "held", "free", "still", "celebrate", "clap", "dejected"]) assert.ok(seen.made.has(what), `nobody was made of "${what}" (${[...seen.made].join(", ")})`);
  assert.ok(seen.floored > 20 && seen.fell > 400 && seen.threw > 100 && seen.caught > 100 && seen.kept > 10 && seen.held > 10 && seen.slid === 2 && seen.ranDown === 2 && seen.scored === 1 && seen.taken === 1, JSON.stringify({ ...seen, made: [...seen.made] }));
  // And the limits are a body's, not loose ones: the fastest hips are well
  // under a sprinter's foot.
  assert.ok(most.pelvis < most.ankle && most.ankle < most.hand, JSON.stringify(most));
});

// Seconds past the top of the drop that the throw seen from his eyes goes.
const EYES_THROW = 0.8;

test("a man stopped in one frame gathers his feet at a body's speed, and whatever he is made of a hand or a foot goes no faster than a man's", async () => {
  const m = await load();
  const lib = m.captured.parseClips(bytes("mocap.bin"));
  const fresh = () => {
    const state = m.engine.createSnap({ ...snapSetup(m), seed: 3, los: 35, concept: "verts", kill: "stick", auto: true });
    m.engine.command(state, { type: "snap" });
    m.engine.step(state);
    return state;
  };
  // A receiver run at a jog, a run and a sprint, and at the whistle stopped
  // dead (as the picture stops a man running on into another), at each of
  // twenty-four places in his stride. The speed his legs are drawn at used
  // to follow in a twelfth of a second, through three takes that are a
  // long way apart at one place in the stride: a foot went 0.3 to 0.4
  // yards in a frame. Now no faster than 0.26, and his feet are still
  // inside half a second: he is not left running on the spot.
  for (const speed of [5, 6.5, 8, 9.5])
    for (let at = 0; at < 24; at++) {
      const state = fresh();
      const p = state.byId.o_X;
      const motion = m.motion.createMotion();
      const captured = m.captured.createCaptured(lib);
      [p.x, p.y, p.facing] = [10, 40, Math.PI / 2];
      let now = 0;
      let prev = null;
      let settled = 0;
      for (let i = 0; i < 60 + at + 40; i++) {
        const since = i - 60 - at;
        const going = since < 0;
        [p.vx, p.vy] = [0, speed];
        if (going) p.y += speed / 60;
        else [state.phase, state.result] = ["dead", { kind: "incomplete" }];
        // (After the whistle the picture runs him on: here, not at all.)
        const on = going ? null : { dx: 0, dy: 0, vx: 0, vy: 0, keeps: true, easy: false, act: null, since: 0, low: false, toward: null };
        const ctx = going ? { state, snap: i === 0 } : { state, snap: false, deadFor: since / 60, fallers: new Set() };
        const J = captured.joints({ p, pose: motion.pose(p, ctx, now, on), x: p.x, y: p.y, v: on ? [0, 0] : null }, ctx, now, 1);
        now += 1 / 60;
        const feet = J.legs.map((L) => [L.ankle[0] - p.x, L.ankle[1] - p.y, L.ankle[2]]);
        if (prev && !going) {
          const step = Math.max(dist(feet[0], prev[0]), dist(feet[1], prev[1]));
          assert.ok(step < 0.26, `stopped from ${speed} yd/s at place ${at} of his stride: a foot moves ${step.toFixed(2)} yd in a frame, ${since} frames on`);
          if (step > 0.02) settled = since;
        }
        prev = feet;
      }
      assert.ok(settled < 30, `stopped from ${speed} yd/s at place ${at} of his stride: his feet are still moving ${settled} frames on`);
    }
  // A pose's hand, then its foot, put a yard off in one frame, on a man
  // going too slowly for a stride's arms and legs to be over them (as a
  // defender's hand up for the ball was uncovered when he slowed, or an
  // arm swings round part way through a change of what he is made of). It was
  // drawn there the same frame. Now it goes there at a hand's speed, or a
  // foot's, and gets there. At life size and at the size he is drawn on a
  // phone: the speed is for his size (held to a life-size man's, the
  // bigger man's hands and feet were held back eight hundred times in 88
  // plays).
  for (const scale of [1, 1.6])
    for (const [what, most, put] of [["hand", 25 / 60, (pose) => (pose.hands[1] = [0.45, 0.2, 2.3])], ["foot", 21 / 60, (pose) => (pose.feet[0] = [0.7, -0.15, 0.45])]]) {
      const state = fresh();
      const p = state.byId.d_FS;
      [p.vx, p.vy, p.facing] = [0, -0.4, -Math.PI / 2];
      const motion = m.motion.createMotion();
      const captured = m.captured.createCaptured(lib);
      let now = 0;
      let prev = null;
      let far = 0;
      let fastest = 0;
      for (let i = 0; i < 60; i++) {
        p.y -= 0.4 / 60;
        const ctx = { state, snap: i === 0 };
        const pose = { ...motion.pose(p, ctx, now) };
        [pose.hands, pose.feet] = [pose.hands.map((h) => [...h]), pose.feet.map((f) => [...f])];
        if (i >= 40) put(pose);
        const J = captured.joints({ p, pose, x: p.x, y: p.y }, ctx, now, scale);
        now += 1 / 60;
        const end = what === "hand" ? J.arms[1].hand : J.legs[0].ankle;
        // (As a share of his size.)
        const at = [(end[0] - p.x) / J.k, (end[1] - p.y) / J.k, end[2] / J.k];
        if (prev && i >= 40) {
          const d = dist(at, prev);
          assert.ok(d < most + 1e-6, `at ${scale} times life size his ${what} moves ${d.toFixed(2)} of his size in a frame, ${i - 40} frames on`);
          fastest = Math.max(fastest, d);
          if (i < 46) far += d;
        }
        prev = at;
      }
      // (It was a jump of well over a frame's worth, and it is made inside
      // a tenth of a second.)
      assert.ok(fastest > most - 1e-3 && far > 0.7, `at ${scale} times life size his ${what} goes ${far.toFixed(2)} of his size in six frames, ${fastest.toFixed(2)} at the fastest`);
    }
  // The hand that throws is left to the throw, at every size he is drawn:
  // from his own eyes it goes half his size in a frame, faster than a hand
  // is otherwise let go, and the ball leaves from where the take has it.
  const throwing = (scale) => {
    const state = m.engine.createSnap({ ...snapSetup(m), seed: 1, los: 35, concept: "stick", kill: "stick", coverage: "cover2", auto: true });
    const q = state.qb;
    const motion = m.motion.createMotion();
    const captured = m.captured.createCaptured(lib);
    let now = 0;
    let prev = null;
    let thrown = false;
    let fastest = 0;
    const frame = (ctx) => {
      ctx.eyes = q.id;
      const J = captured.joints({ p: q, pose: motion.pose(q, ctx, now), x: q.x, y: q.y }, ctx, now, scale);
      now += 1 / 60;
      const made = captured.made(q.id);
      const hands = J.arms.map((A) => [(A.hand[0] - q.x) / J.k, (A.hand[1] - q.y) / J.k, A.hand[2] / J.k]);
      if (prev && (made === "throw" || prev.made === "throw")) fastest = Math.max(fastest, dist(hands[0], prev.hands[0]), dist(hands[1], prev.hands[1]));
      prev = { hands, made };
    };
    frame({ state, snap: true });
    m.engine.command(state, { type: "snap" });
    // (Once he is set at the top of his drop, and standing still there.)
    const at = state.clock ? state.clock.dropEnd + EYES_THROW : 1.5;
    let spot = null;
    for (let i = 0; i < 600 && state.phase !== "dead"; i++) {
      if (!thrown && state.phase === "live" && state.t >= at && state.reads.length) thrown = m.engine.command(state, { type: "throw", id: state.reads[0].id, throwType: "bullet" });
      m.engine.step(state);
      if (state.clock && state.t >= state.clock.dropEnd) {
        spot ??= { x: q.x, y: q.y };
        Object.assign(q, spot, { vx: 0, vy: 0 });
      }
      frame({ state, snap: false });
    }
    assert.ok(thrown, "he throws");
    return fastest;
  };
  const [life, phone] = [throwing(1), throwing(1.6)];
  assert.ok(life > 25 / 60 + 0.03, `throwing, his hand goes ${life.toFixed(2)} of his size in a frame at the fastest`);
  assert.ok(Math.abs(phone - life) < 1e-6, `at 1.6 times life size his throwing hand goes ${phone.toFixed(3)} of his size in a frame at the fastest, and ${life.toFixed(3)} at life size`);
});

test("a man whose hips pass under the eye of the player the camera is in is held off the lens the way he came: he is not thrown from one side of it to the other", async () => {
  const m = await load();
  const lib = m.captured.parseClips(bytes("mocap.bin"));
  // A defender walked straight through where the quarterback stands, his
  // hips passing a hand's breadth and a finger's from under the
  // quarterback's eye, with that eye where it is on his feet and where it
  // is as he goes down. A man in the way is moved straight away from the
  // lens, from the eye to his hips: with his hips all but under the eye
  // that bearing turns right round in a frame, and he was put on the other
  // side of the lens, up to 0.57 yd across the picture. Now he is held off
  // it the way he came, and comes round after.
  for (const aside of [0.1, 0.02])
    for (const up of [1.74, 1]) {
      const state = m.engine.createSnap({ ...snapSetup(m), seed: 3, los: 35, concept: "verts", kill: "stick", auto: true });
      m.engine.command(state, { type: "snap" });
      m.engine.step(state);
      const [q, d] = [state.qb, state.byId.d_MIKE];
      const motion = m.motion.createMotion();
      const captured = m.captured.createCaptured(lib);
      const guard = m.captured.createEyeGuard();
      [q.vx, q.vy] = [0, 0];
      [d.x, d.y, d.facing, d.vx, d.vy] = [q.x - 1.6, q.y + aside, 0, 4, 0];
      const eye = [q.x, q.y, up];
      const what = `${aside} yd aside, the eye ${up} yd up`;
      let now = 0;
      let was = null;
      const seen = { moved: 0, under: 0 };
      for (let i = 0; i < 48; i++) {
        d.x += d.vx / 60;
        const ctx = { state, snap: i === 0 };
        const list = [q, d].map((p) => ({ p, x: p.x, y: p.y, J: captured.joints({ p, pose: motion.pose(p, ctx, now), x: p.x, y: p.y }, ctx, now, 1) }));
        const J = list[1].J;
        const left = [J.pelvis[0] - eye[0], J.pelvis[1] - eye[1], J.pelvis[2] - eye[2]];
        seen.moved += guard.clear(list, q.id, now, eye);
        now += 1 / 60;
        const from = [J.pelvis[0] - eye[0], J.pelvis[1] - eye[1], J.pelvis[2] - eye[2]];
        if (Math.hypot(left[0], left[1]) < 0.3) seen.under++;
        // (Nothing of him is on the lens: his head is a helmet's reach and
        // more from the eye.)
        assert.ok(dist(J.head, eye) > 0.25, `${what}, frame ${i}: his head is ${dist(J.head, eye).toFixed(2)} yd from the eye`);
        if (was) {
          const goes = dist(from, was.from);
          const would = dist(left, was.left);
          assert.ok(goes < Math.max(0.2, would + 0.1), `${what}, frame ${i}: from the eye his hips go ${goes.toFixed(2)} yd in a frame (${would.toFixed(2)} if he had been left)`);
        }
        was = { from, left };
      }
      // (He was in the way, and his hips did go under the eye.)
      assert.ok(seen.moved > 8 && seen.under > 3, `${what}: ${JSON.stringify(seen)}`);
    }
});

test("a ball thrown from straight behind him: as it changes shoulder his hands come round to it, they are not thrown from one side of him to the other", async () => {
  const m = await load();
  const lib = m.captured.parseClips(bytes("mocap.bin"));
  // A receiver running straight upfield, drifting across the line the ball
  // was thrown along, both ways: where it came from goes through straight
  // behind him part way through the catch. His shoulders were turned to
  // that bearing, so they swung from one side to the other in the frame it
  // crossed, and his hands went two thirds of a yard. Now they come round
  // in a tenth of a second, and are on the side it comes from when it
  // lands.
  for (const way of [1, -1]) {
    const state = m.engine.createSnap({ ...snapSetup(m), seed: 3, los: 35, concept: "verts", kill: "stick", auto: true });
    m.engine.command(state, { type: "snap" });
    m.engine.step(state);
    const p = state.byId.o_X;
    const motion = m.motion.createMotion();
    const captured = m.captured.createCaptured(lib);
    [p.x, p.y, p.facing] = [20 - way * 0.25, 40, Math.PI / 2];
    const from = { x: 20, y: 28 };
    let now = 0;
    let prev = null;
    let crossed = 0;
    let most = 0;
    for (let i = 0; i < 90; i++) {
      // (The last half second of the ball's flight is the last thirty
      // frames.)
      const tta = (89 - i) / 60;
      [p.vx, p.vy] = [i >= 50 ? way * 0.6 : 0, 6];
      p.x += p.vx / 60;
      p.y += p.vy / 60;
      const ctx = { state, snap: i === 0 };
      const pose = { ...motion.pose(p, ctx, now) };
      if (tta < 0.5) {
        pose.kind = "catch";
        Object.assign(state.ball, { state: "air", T: 1, releaseT: state.t - (1 - tta), from });
      }
      const J = captured.joints({ p, pose, x: p.x, y: p.y }, ctx, now, 1);
      now += 1 / 60;
      const hands = J.arms.map((A) => [(A.hand[0] - p.x) / J.k, (A.hand[1] - p.y) / J.k, A.hand[2] / J.k]);
      const bears = Math.atan2(from.y - p.y, from.x - p.x) - pose.face;
      const side = Math.sign(Math.sin(bears));
      if (prev && tta < 0.33) {
        if (side !== prev.side) crossed++;
        const d = Math.max(dist(hands[0], prev.hands[0]), dist(hands[1], prev.hands[1]));
        most = Math.max(most, d);
        assert.ok(d < 0.3, `drifting ${way > 0 ? "right" : "left"}, ${tta.toFixed(2)} s before it lands a hand moves ${d.toFixed(2)} of his size in a frame (made of ${captured.made(p.id)})`);
      }
      prev = { hands, side };
    }
    // (It did go through straight behind him while his hands were up for
    // it, and they came round: more in a frame than a catch's hands move
    // by themselves.)
    assert.ok(crossed >= 1 && most > 0.1, `the bearing crossed ${crossed} times; his hands moved ${most.toFixed(2)} of his size in a frame at most`);
  }
});

// A defender moved by hand, and a ball in the air set by hand, coming down
// beside him: no play is run. c.goes(tta) is how he moves and faces
// ([vx, vy, facing]) with `tta` seconds to go (negative once it has
// landed); c.lands is where it lands from where he is then ([yards ahead of
// him, to his right, up]); c.speed how fast it goes over the ground
// (downfield), c.falls how fast it is coming down. Returns, for every
// frame from half a second before it is thrown to half a second after it
// lands: how far up the pose has his hand (reach) and how high it asks
// each, what he is made of, and each hand from where he stands and how far
// it is over its own shoulder (all as a share of his size).
function ballBy(m, lib, c, scale = 1) {
  const state = m.engine.createSnap({ ...snapSetup(m), seed: 3, los: 35, concept: "verts", kill: "stick", auto: true });
  m.engine.command(state, { type: "snap" });
  m.engine.step(state);
  const p = state.byId.d_FS;
  const motion = m.motion.createMotion();
  const captured = m.captured.createCaptured(lib);
  state.throwInfo = { ...(state.throwInfo || {}), targetId: "o_X", throwaway: false };
  const [lead, flight, after] = [30, 36, 30];
  const path = [];
  let [x, y] = [20, 50];
  for (let i = 0; i < lead + flight + after; i++) {
    const [vx, vy, face] = c.goes((lead + flight - 1 - i) / 60);
    x += vx / 60;
    y += vy / 60;
    path.push([x, y, vx, vy, face]);
  }
  const [ax, ay, , , af] = path[lead + flight - 1];
  const [ahead, right, high] = c.lands;
  const land = [ax + Math.cos(af) * ahead + Math.sin(af) * right, ay + Math.sin(af) * ahead - Math.cos(af) * right];
  const rows = [];
  let now = 0;
  for (let i = 0; i < path.length; i++) {
    const tta = (lead + flight - 1 - i) / 60;
    [p.x, p.y, p.vx, p.vy, p.facing] = path[i];
    if (tta >= 0) Object.assign(state.ball, { state: "air", T: 1, releaseT: state.t - (1 - tta), x: land[0], y: land[1] - c.speed * tta, z: high + c.falls * tta, from: { x: land[0], y: land[1] - 20 } });
    else Object.assign(state.ball, { state: "dead", T: null });
    const ctx = { state, snap: i === 0 };
    const pose = motion.pose(p, ctx, now);
    const J = captured.joints({ p, pose, x: p.x, y: p.y }, ctx, now, scale);
    now += 1 / 60;
    rows.push({
      tta,
      reach: pose.reach || 0,
      asked: pose.hands.map((h) => h[2]),
      made: captured.made(p.id),
      hands: J.arms.map((A) => [(A.hand[0] - p.x) / J.k, (A.hand[1] - p.y) / J.k, A.hand[2] / J.k]),
      over: J.arms.map((A) => (A.hand[2] - A.sh[2]) / J.k),
    });
  }
  return rows;
}

test("a defender the ball comes down beside gets his hand up to it whatever he is made of: at a run, breaking on it, pulling up, standing and setting off; and it comes down as an arm does", async () => {
  const m = await load();
  const lib = m.captured.parseClips(bytes("mocap.bin"));
  const up = Math.PI / 2;
  // The pose has always put a defender's right hand up for a ball about to
  // land within two yards of him. On a modeled man it never showed:
  // running, his stride's arms were drawn over the pose's, and standing,
  // the idle take's. (On 180 throws a hand was asked over a shoulder 189
  // times, and drawn over one once.) Now that arm is the pose's, whatever
  // the rest of him is.
  const scenes = {
    // Running downfield with a receiver, the ball over his right
    // shoulder, and over his left (his right hand, across him).
    "running, the ball to his right": { goes: () => [0, 8, up], lands: [0.5, 0.6, 2.2], speed: 20, falls: 3 },
    "running, the ball to his left": { goes: () => [0, 8, up], lands: [0.5, -0.6, 2.2], speed: 20, falls: 3 },
    // Going back, he breaks forward on it as it comes (what he is made
    // of changes while his hand is going up), and running, he pulls up.
    "going back, and breaking forward on it": { goes: (tta) => [0, 3.5 - 7.5 * clampTo((0.25 - tta) / 0.2, 0, 1), -up], lands: [0.5, 0.5, 2.1], speed: 5, falls: 6, changes: true },
    "pulling up as it comes": { goes: (tta) => [0, clampTo(tta * 30 - 2, 0, 6), up], lands: [0.5, 0.5, 2.1], speed: 20, falls: 2 },
    // Standing, a lob coming down beside him.
    "standing under a lob": { goes: () => [0, 0, -up], lands: [0.4, 0.5, 2.0], speed: 5, falls: 8 },
    // Standing, he sets off for it a quarter of a second before it lands.
    // A change of what a man is made of is eased over a fifth of a
    // second: how he was drawn is let go slowly. Stood still his arms
    // hang, and his hand going up was held half his size under where the
    // pose had it while that was let go. `tracks`: how far under it may
    // be, once the pose has it a third of the way up.
    "standing, and setting off to his right as it comes": { goes: (tta) => [-3 * clampTo((0.25 - tta) * 5, 0, 1), 0, -up], lands: [0.4, 0.5, 2.0], speed: 5, falls: 8, changes: true, tracks: 0.35 },
  };
  for (const scale of [1, 1.6])
    for (const [name, c] of Object.entries(scenes)) {
      const rows = ballBy(m, lib, c, scale);
      const say = `${name}, at ${scale} times life size`;
      const at = rows.findIndex((r) => r.tta === 0);
      // It goes up: over his shoulder by most of an arm, and as the ball
      // lands it is as high as the pose asks. His left hand stays down.
      const top = Math.max(...rows.map((r) => r.over[1]));
      assert.ok(top > 0.4, `${say}: his right hand gets ${top.toFixed(2)} of his size over his shoulder at the most`);
      const short = rows[at].asked[1] - rows[at].hands[1][2];
      assert.ok(Math.abs(short) < 0.25, `${say}: as the ball lands the pose asks his right hand ${rows[at].asked[1].toFixed(2)} up and it is drawn ${rows[at].hands[1][2].toFixed(2)} up`);
      const low = Math.max(...rows.map((r) => r.over[0]));
      assert.ok(low < 0, `${say}: his left hand gets ${low.toFixed(2)} of his size over its shoulder`);
      if (c.changes) {
        const made = [...new Set(rows.filter((r) => r.reach > 0.05 && r.tta >= 0).map((r) => r.made))];
        assert.ok(made.length > 1, `${say}: with his hand going up he is made of ${made.join(", then ")}`);
      }
      if (c.tracks) {
        const under = Math.max(...rows.filter((r) => r.tta >= 0 && r.reach >= 1 / 3).map((r) => r.asked[1] - r.hands[1][2]));
        assert.ok(under < c.tracks, `${say}: going up, his right hand is drawn ${under.toFixed(2)} of his size under where the pose has it`);
      }
      // Up and down it goes no faster than a man's hand does, and coming
      // down a good deal slower: it was down in four frames, a punch
      // downward. Down it does come.
      let [fastest, drops] = [0, 0];
      for (let i = 1; i < rows.length; i++) {
        fastest = Math.max(fastest, dist(rows[i].hands[0], rows[i - 1].hands[0]), dist(rows[i].hands[1], rows[i - 1].hands[1]));
        if (i > at) drops = Math.max(drops, rows[i - 1].hands[1][2] - rows[i].hands[1][2]);
      }
      assert.ok(fastest < 25 / 60 + 1e-6, `${say}: a hand moves ${fastest.toFixed(2)} of his size in a frame`);
      assert.ok(drops < 0.25, `${say}: after the ball has landed his right hand comes down ${drops.toFixed(2)} of his size in a frame`);
      const down = rows.slice(at).findIndex((r) => r.over[1] < 0);
      assert.ok(down > 3 && down < 20, `${say}: his right hand is back under his shoulder ${down} frames after the ball lands`);
    }
});

test("on throws from snaps, a defender the pose puts a hand up on has it drawn up: over his shoulder whenever it is asked over it with a tenth of a second to get there", async () => {
  const m = await load();
  const lib = m.captured.parseClips(bytes("mocap.bin"));
  // Every defender the ball comes down within two yards of (the pose's own
  // rule: not a rusher, not the man thrown to, the ball within 0.3 s of
  // landing and 1.9 yards of him), on 45 throws. The dice move when the
  // engine does, so no one play is named: there have to be a good many of
  // them, most of them running.
  const found = [];
  for (let seed = 1; seed <= 3; seed++)
    for (const [concept, coverage] of [["verts", "cover1"], ["smash", "cover3"], ["stick", "cover2"], ["flood", "cover3"], ["mesh", "cover1"]])
      for (const [at, which] of [[1.6, 0], [2.2, 1], [2.8, 0]]) {
        const state = m.engine.createSnap({ ...snapSetup(m), seed, los: 35, concept, kill: "stick", coverage, auto: true });
        const motion = m.motion.createMotion();
        const captured = m.captured.createCaptured(lib);
        let now = 0;
        const open = new Map();
        const frame = (ctx) => {
          const ball = state.ball;
          const ti = state.throwInfo;
          const tta = ball.state === "air" && ti && !ti.throwaway && ball.T ? ball.T - (state.t - ball.releaseT) : null;
          for (const p of state.defense) {
            const pose = motion.pose(p, ctx, now);
            const J = captured.joints({ p, pose, x: p.x, y: p.y }, ctx, now, 1);
            const on = tta !== null && ti.targetId !== p.id && !p.rush && tta < 0.3 && Math.hypot(ball.x - p.x, ball.y - p.y) < 1.9;
            let rec = open.get(p.id);
            if (on && !rec) open.set(p.id, (rec = { who: `seed ${seed}, ${concept} against ${coverage}, thrown at ${at} s: ${p.id}`, speed: Math.hypot(p.vx, p.vy), ticks: 0, asked: 0, over: -9, since: 0 }));
            if (!rec || rec.since > 15) continue;
            if (on) rec.ticks++;
            else rec.since++;
            rec.asked = Math.max(rec.asked, pose.hands[0][2], pose.hands[1][2]);
            rec.over = Math.max(rec.over, ...J.arms.map((A) => (A.hand[2] - A.sh[2]) / J.k));
          }
          now += 1 / 60;
        };
        frame({ state, snap: true });
        m.engine.command(state, { type: "snap" });
        let thrown = false;
        for (let i = 0; i < 1500 && state.phase !== "dead"; i++) {
          if (!thrown && state.phase === "live" && state.t >= at && state.reads.length) thrown = m.engine.command(state, { type: "throw", id: state.reads[Math.min(which, state.reads.length - 1)].id, throwType: "bullet" });
          m.engine.step(state);
          frame({ state, snap: false });
        }
        for (let i = 0; i < 16; i++) frame({ state, snap: false, deadFor: i / 60 });
        found.push(...open.values());
      }
  // (Asked over his shoulder: the pose's hand above 1.6 yards, a standing
  // man's shoulder being a little under one and a half.)
  const asked = found.filter((r) => r.ticks >= 6 && r.asked > 1.6);
  const running = asked.filter((r) => r.speed >= 3);
  assert.ok(asked.length >= 20 && running.length >= 12, `${found.length} times a defender has the ball come down beside him; ${asked.length} of them with a hand asked over his shoulder and a tenth of a second to get it there, ${running.length} of those running`);
  for (const r of asked) assert.ok(r.over > 0, `${r.who}, going ${r.speed.toFixed(1)} yd/s: the pose asks a hand ${r.asked.toFixed(2)} up and the highest either is drawn is ${r.over.toFixed(2)} of his size over its shoulder`);
});

// A play watched from a camera in the quarterback's eyes: the players wired
// as the scene wires them (kept), or as it did before #58 (everyone eased
// apart at once, the quarterback too, and nobody kept off the lens), and
// first person's camera worked out each tick. tools: { lib, skinned, uni }.
// Returns { frame, rows, seen }: frame(ctx) draws one tick; rows has, for
// each, what of another man the lens is inside of ({ name, gap, id } or
// null), how many degrees of it one of his own legs covers, his eyes, the
// way his head faces, and where the simulation has him; seen.moved counts the men kept off the
// lens. visit(list, ctx, captured), if given, is shown every tick's
// players as they are drawn.
function watchFromHisEyes(m, tools, state, kept, visit = null) {
  const { lib, skinned, uni } = tools;
  const { tackleEase, separate, createApart, createAfter } = m.motion;
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  // How near a point comes to the line from a to b.
  const toLine = (p, a, b) => {
    const ab = sub(b, a);
    const t = Math.max(0, Math.min(1, dot(sub(p, a), ab) / Math.max(1e-9, dot(ab, ab))));
    return Math.hypot(...sub(p, [a[0] + ab[0] * t, a[1] + ab[1] * t, a[2] + ab[2] * t]));
  };
  // First person's camera: at his eyes over the ground, its height eased
  // toward them (fourteen a second), looking where he was looking (the way
  // he is going, when he runs with it) and, at a sack, tipping up half a
  // radian over a third of a second after the whistle. Its lens sees
  // nothing nearer than 0.06 yd: a body that near is cut open, and the
  // picture is the inside of it.
  const NEAR = 0.06;
  const motion = m.motion.createMotion();
  const captured = m.captured.createCaptured(lib);
  const apart = createApart();
  const after = createAfter();
  const guard = m.captured.createEyeGuard();
  const eyes = state.qb.id;
  const cam = { z: null, yaw: Math.PI / 2, pitch: -0.07 };
  const seen = { moved: 0 };
  let now = 0;
  let last = null;
  let wasLoose = false;
  const lying = [];
  const rows = [];
  const frame = (ctx) => {
    ctx.eyes = eyes;
    // (Whether anyone was near him on the last frame: down, he gets up
    // once nobody is.)
    ctx.alone = kept && guard.alone();
    const lunged = tackleEase(state, ctx.fallers || null, ctx.deadFor || 0);
    const loose = kept && state.phase === "dead";
    // (After the whistle the others ease out of the play and walk
    // back, round him.)
    if (kept) after.update(state, { deadFor: ctx.deadFor || 0, dt: 1 / 60, replay: false, fallers: ctx.fallers, down: captured.down, bodies: lying, apart, scale: 1, shoved: [], eyes });
    const list = [];
    for (const p of [...state.offense, ...state.defense]) {
      const a = kept ? after.get(p.id) : null;
      const on = a ? { ...a } : null;
      const it = { p, uni, pose: motion.pose(p, ctx, now, on), x: p.x + (on ? on.dx : 0), y: p.y + (on ? on.dy : 0), v: on ? [on.vx, on.vy] : null, near: true, fixed: kept && p.id === eyes, headless: p.id === eyes };
      if (lunged && lunged.id === p.id) {
        it.x += lunged.dx;
        it.y += lunged.dy;
      }
      list.push(it);
    }
    if (!kept) {
      if (state.phase !== "presnap") separate(list, 1);
    } else if (!loose) apart.update(list, 1, 1 / 60, !!ctx.snap || wasLoose, state.phase !== "presnap");
    wasLoose = loose;
    lying.length = 0;
    for (const it of list) {
      const J = (it.J = captured.joints(it, ctx, now, 1));
      if (kept && J.release) after.place(it.p.id, J.release[0], J.release[1]);
      if (kept && (captured.down(it.p.id) || it.pose.kind === "down")) lying.push(J.head[0], J.head[1], J.pelvis[0], J.pelvis[1], (J.legs[0].ankle[0] + J.legs[1].ankle[0]) / 2, (J.legs[0].ankle[1] + J.legs[1].ankle[1]) / 2);
    }
    now += 1 / 60;
    const me = list.find((it) => it.p.id === eyes);
    // (Only the men round him are worked out as the picture works them out.)
    const round = list.filter((it) => Math.hypot(it.x - me.x, it.y - me.y) < 4);
    let info = skinned.update(round, 1);
    if (kept) {
      const far = new Map(list.map((it) => [it.p.id, [it.x, it.y]]));
      if (guard.clear(list, eyes, now, info.get(eyes).eye)) info = skinned.update(round, 1);
      // A man kept off the lens goes straight away from him, and is
      // let back no faster than a man steps.
      for (const it of list) {
        const off = Math.hypot(it.x - far.get(it.p.id)[0], it.y - far.get(it.p.id)[1]);
        const was = last ? last.get(it.p.id) || 0 : 0;
        if (off > 0) seen.moved++;
        assert.ok(off > was - 4 / 60 - 1e-6, `${it.p.id} comes back ${(was - off).toFixed(2)} yd in a tick`);
        (last ||= new Map()).set(it.p.id, off);
      }
      assert.ok(Math.hypot(me.x - state.qb.x, me.y - state.qb.y) < 1e-9, "the picture moved the man the camera is in");
    }
    const mine = info.get(eyes);
    if (cam.z === null) cam.z = mine.eye[2];
    const k = (g) => 1 - Math.exp(-g / 60);
    const turn = (to, g) => (cam.yaw += Math.atan2(Math.sin(to - cam.yaw), Math.cos(to - cam.yaw)) * k(g));
    if (state.phase === "live" && state.qbRunner) turn(Math.hypot(state.qb.vx, state.qb.vy) > 1 ? Math.atan2(state.qb.vy, state.qb.vx) : state.qb.facing, 6);
    else if (state.phase === "live" && state.qbEyes) turn(state.qbEyes.angle, 24);
    if (state.phase === "dead" && state.result.kind === "sack") cam.pitch += (0.5 * Math.min(1, (ctx.deadFor || 0) * 3) - cam.pitch) * k(8);
    const at = [mine.eye[0], mine.eye[1], cam.z];
    const fwd = [Math.cos(cam.yaw) * Math.cos(cam.pitch), Math.sin(cam.yaw) * Math.cos(cam.pitch), Math.sin(cam.pitch)];
    cam.z += (mine.eye[2] - cam.z) * k(14);
    // What of another man the lens is in: his helmet as the picture
    // has it, and his trunk and limbs as lines with a thickness.
    let inside = null;
    for (const o of round) {
      if (o === me) continue;
      const inf = info.get(o.p.id);
      const b = m.rig.buildOf(o.p);
      const hr = (inf.head[2] - inf.eye[2]) / (1.15 - 0.55 * inf.look[2]);
      const J = o.J;
      const parts = [["helmet", Math.hypot(...sub(at, [inf.head[0], inf.head[1], inf.head[2] - 1.25 * hr])) - hr], ["trunk", toLine(at, J.pelvis, J.chest) - 0.15 * b.d], ["shoulders", toLine(at, J.arms[0].sh, J.arms[1].sh) - 0.13 * b.d], ["hips", toLine(at, J.legs[0].hip, J.legs[1].hip) - 0.14 * b.d]];
      for (const A of J.arms) parts.push(["arm", toLine(at, A.sh, A.elbow) - 0.06 * b.limb], ["arm", toLine(at, A.elbow, A.hand) - 0.055 * b.limb]);
      for (const L of J.legs) parts.push(["leg", toLine(at, L.hip, L.knee) - 0.095 * b.limb], ["leg", toLine(at, L.knee, L.ankle) - 0.065 * b.limb]);
      for (const [name, gap] of parts) if (gap < NEAR && (!inside || gap < inside.gap)) inside = { name, gap, id: o.p.id };
    }
    // How much of the lens one of his own legs covers: the half-angle
    // of it, in degrees (the lens is 33 from its middle to its top).
    let leg = 0;
    for (const L of me.J.legs)
      for (const [a, b, r] of [[L.hip, L.knee, 0.095], [L.knee, L.ankle, 0.065]])
        for (let t = 0.15; t <= 1; t += 0.17) {
          const q = sub([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t], at);
          const far = Math.hypot(...q);
          const depth = dot(q, fwd);
          if (depth < 0.01) continue;
          const half = (Math.asin(Math.min(0.999, r / far)) * 180) / Math.PI;
          if ((Math.acos(Math.max(-1, Math.min(1, depth / far))) * 180) / Math.PI - half < 20) leg = Math.max(leg, half);
        }
    rows.push({ inside, leg, eye: [...mine.eye], look: [...mine.look], at: [state.qb.x, state.qb.y] });
    if (visit) visit(list, ctx, captured);
  };
  return { frame, rows, seen };
}

// What it takes to watch from his eyes: the motion, the modeled player, a
// uniform.
function eyeTools(m) {
  const model = m.skinned.parseModel(bytes("player.bin"));
  const mat = () => new m.three.MeshBasicMaterial();
  const skinned = m.skinned.createSkinned({ model, capacity: 22, shadows: false, materials: { body: mat(), helmet: mat(), stripe: mat(), mask: mat() }, numbers: { material: mat(), version: 0, cell: () => [0, 0, 1, 1] } });
  return { lib: m.captured.parseClips(bytes("mocap.bin")), skinned, uni: { jersey: "#aa0000", pants: "#ffffff", socks: "#aa0000", helmet: "#aa0000", mask: "#ffffff", stripe: "#ffffff" } };
}

// A second rusher who runs on through the quarterback in the struggle
// before the whistle. The simulation keeps other men off him now, so that
// is staged: the nearest defender not on him comes straight in from where
// he is at contact, crosses the quarterback's spot halfway to the whistle
// and stops a little past it. Returns what moves him after each step.
function runThrough(state) {
  let run = null;
  return () => {
    const T = state.tackle, q = state.qb;
    if (!T || !T.hit) return;
    if (!run) {
      const far = (p) => Math.hypot(p.x - q.x, p.y - q.y);
      const d = state.defense.filter((p) => p.id !== T.by && !(p.down > 0) && far(p) > 0.1).sort((a, b) => far(a) - far(b))[0];
      if (!d) return;
      const gap = far(d);
      run = { d, gap, ux: (d.x - q.x) / gap, uy: (d.y - q.y) / gap, t0: state.t, mid: Math.max(0.1, (T.t1 - state.t) / 2) };
      return;
    }
    const { d, gap, ux, uy, t0, mid } = run;
    const along = Math.max(-0.15, gap * (1 - (state.t - t0) / mid));
    // (A hair to one side, so that he never stands on the very spot.)
    const x = q.x + ux * along - uy * 0.02, y = q.y + uy * along + ux * 0.02;
    d.vx = (x - d.x) * 60;
    d.vy = (y - d.y) * 60;
    d.x = x;
    d.y = y;
  };
}

test("from a camera in the quarterback's eyes a sack never puts the lens inside another man, and the picture never moves him", async () => {
  const m = await load();
  const tools = eyeTools(m);
  const plays = [
    ["gunTrips", "stick", "cover1"],
    ["gunTrips", "verts", "cover3"],
    ["gunTrey", "flood", "cover3"],
    ["gunTrips", "smash", "cover1"],
    ["gunTrips", "spacing", "cover2"],
    ["gunTrips", "verts", "cover2"],
  ];
  // The same snaps held to the sack twice: as the scene draws them, and
  // as it drew them before (everyone eased apart at once, the quarterback
  // too, and nobody kept off the lens).
  const run = (kept) => {
    const seen = { sacks: 0, ticks: 0, inside: 0, parts: {}, leg: 0, step: 0, moved: 0 };
    for (let n = 0; n < 30; n++) {
      const [formation, concept, coverage] = plays[n % plays.length];
      const state = m.engine.createSnap({ ...snapSetup(m), seed: 1 + n, los: 35, formation, concept, kill: "stick", coverage, auto: true });
      const { frame, rows, seen: its } = watchFromHisEyes(m, tools, state, kept);
      // (On every fifth sack a second rusher runs on through him.)
      const through = n % 5 === 0 ? runThrough(state) : null;
      frame({ state, snap: true });
      m.engine.command(state, { type: "snap" });
      for (let i = 0; i < 1500 && state.phase !== "dead"; i++) {
        m.engine.step(state);
        if (through) through();
        if (state.phase !== "dead") frame({ state, snap: false });
      }
      const r = state.result;
      if (r.kind !== "sack") continue;
      // From a third of a second before the hit (the whistle, or contact
      // before a struggle) to a second and a half after the whistle; as the
      // scene draws them, on until his tackler is up and everyone has walked
      // off round him (five and a half seconds).
      const lead = Math.min(rows.length, 20 + struggleTicks(state));
      rows.splice(0, rows.length - lead);
      const eyes = eyesFrom(state, lead);
      const fallers = new Set([state.qb.id, r.by]);
      for (let i = 0; i <= (kept ? 330 : 90); i++) frame({ state, snap: false, fallers, deadFor: i / 60 });
      seen.sacks++;
      seen.moved += its.moved;
      for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        seen.ticks++;
        if (row.inside) {
          seen.inside++;
          seen.parts[row.inside.name] = (seen.parts[row.inside.name] || 0) + 1;
          if (kept) assert.fail(`play ${n}, tick ${i - lead} from the whistle: the lens is ${row.inside.gap.toFixed(2)} yd from the middle of ${row.inside.id}'s ${row.inside.name}`);
        }
        seen.leg = Math.max(seen.leg, row.leg);
        // How far his eyes go in the tick, over what the simulation moved
        // him, through the struggle and after it (see eyesFrom).
        if (i > 0 && i >= eyes) seen.step = Math.max(seen.step, dist(row.eye, rows[i - 1].eye) - Math.hypot(row.at[0] - rows[i - 1].at[0], row.at[1] - rows[i - 1].at[1]));
      }
    }
    return seen;
  };
  const now = run(true);
  const before = run(false);
  // Dozens of sacks, and on none of them is the picture ever the inside of
  // a helmet, a jersey or a leg; his own legs never fill it; and his eyes
  // never go faster than a man going down (six and a half yards a second).
  assert.ok(now.sacks >= 24 && now.ticks > 2500, JSON.stringify(now));
  assert.equal(now.inside, 0);
  assert.ok(now.leg < 20, `one of his own legs covers ${now.leg.toFixed(0)} degrees either side of it`);
  assert.ok(now.step < 0.11, `his eyes go ${now.step.toFixed(2)} yd in a tick`);
  // And men were kept off it: the count is not empty because nobody came near.
  assert.ok(now.moved > 300, JSON.stringify(now));
  // As it was drawn before, the same sacks put the lens in the sacker's
  // helmet for dozens of ticks and threw his eyes a third of a yard in one.
  assert.ok(before.inside > 60 && before.parts.helmet > 50, JSON.stringify(before));
  assert.ok(before.step > 0.2, `before, his eyes went ${before.step.toFixed(2)} yd in a tick at most`);
});

// A snap that ends in a touchdown pass ("td") or an interception ("int"):
// the one pinned here if it still does, or the first one found (the
// engine's dice move when it changes). { los, concept, coverage, seed, at,
// which, type }: thrown `at` seconds to the `which`th read.
// And it ends with the men on the field the test below needs to see: two
// or more of his side near enough to the man with the ball to run to him
// (within 15 yd), and after a touchdown three or more of them by the
// quarterback, a long way back (11 yd from him at most, 23 yd or more up
// the field from the scorer), to react where they stand. A play where the
// nearest teammate is 25 yd off shows nobody coming to him.
// With `together`, that many pairs of those men by the quarterback stand
// within 3.5 yd of each other at the whistle. They react where they stand,
// so they are most of the men side by side after a touchdown.
const SCORES = {
  td: { los: 70, concept: "verts", coverage: "cover1", seed: 2, at: 1.6, which: 0, type: "bullet" },
  int: { los: 35, concept: "flood", coverage: "cover3", seed: 1, at: 2.8, which: 1, type: "lob" },
};
const scoreSetup = (m, c) => ({ ...snapSetup(m), seed: c.seed, los: c.los, formation: "gunTrips", concept: c.concept, kill: "stick", coverage: c.coverage, auto: true });
// Plays it to the whistle; `frame`, if given, draws each tick.
function throwIt(m, state, c, frame = null) {
  let thrown = false;
  for (let i = 0; i < 1500 && state.phase !== "dead"; i++) {
    if (!thrown && state.phase === "live" && state.t >= c.at && state.reads.length) thrown = m.engine.command(state, { type: "throw", id: state.reads[Math.min(c.which, state.reads.length - 1)].id, throwType: c.type });
    m.engine.step(state);
    if (frame) frame({ state, snap: false });
  }
  return state;
}
// More of a man as he is drawn, for the checks after a score. Lengths are
// shares of his size.
//   raised: how many of his hands are above the middle of his head;
//   over: how far above it his hands are, on average, and reach: each;
//   leans: how far back his trunk leans (radians: his neck behind his
//     hips, the way he faces);
//   nods: how far down his face points (the sine of it);
//   ankle: how high his higher ankle is (standing, under 0.14);
//   ballUp: his right hand (the one a ball is in) is above his chin
//     (0.15 under the middle of his head: tucked, the ball is at 0.23).
function drawn(it) {
  const J = it.J;
  const [a, b] = [J.arms[0].hand, J.arms[1].hand];
  const face = it.pose.face ?? it.p.facing;
  const tall = Math.max(0.1, J.neck[2] - J.pelvis[2]);
  return {
    raised: (a[2] > J.head[2] ? 1 : 0) + (b[2] > J.head[2] ? 1 : 0),
    over: ((a[2] + b[2]) / 2 - J.head[2]) / J.k,
    reach: [(a[2] - J.head[2]) / J.k, (b[2] - J.head[2]) / J.k],
    leans: -Math.atan2((J.neck[0] - J.pelvis[0]) * Math.cos(face) + (J.neck[1] - J.pelvis[1]) * Math.sin(face), tall),
    nods: -J.headFwd[2],
    ankle: Math.max(J.legs[0].ankle[2], J.legs[1].ankle[2]) / J.k,
    ballUp: b[2] > J.head[2] - 0.15 * J.k,
  };
}
// How far a man creeps: the ground he covers at under a walking step
// (between 0.3 and 1.2 yd/s) while he is not getting going. Under a yard
// and a half a second a man's legs are drawn standing, or nearly: ground
// covered so is a slide. (Pulling up from a run he is through it in a
// tenth of a yard.) And whether he steps to his place: the highest an
// ankle of his gets, of his size, in the half second before he last
// stops (standing, both are under 0.14).
function creeps(rows) {
  let far = 0;
  rows.forEach((row, i) => {
    if (i > 21 && row.speed > 0.3 && row.speed < 1.2 && row.speed <= rows[i - 1].speed + 1e-6) far += row.speed / 60;
  });
  return far;
}
function lastStep(rows) {
  const last = rows.reduce((n, row, i) => (row.speed > 0.3 ? i : n), 0);
  return Math.max(...rows.slice(Math.max(0, last - 30), last + 1).map((row) => row.ankle));
}
// Whether a hand of his is seen from (ex, ey) on the field by someone
// behind him: over the top of his own head, or above his shoulders and
// outside them. (In front of his chest it is behind his back from there.)
function shownFrom(J, ex, ey) {
  const [dx, dy] = [J.pelvis[0] - ex, J.pelvis[1] - ey];
  const far = Math.hypot(dx, dy) || 1;
  const across = (v) => (v[1] * dx - v[0] * dy) / far;
  const sh = J.arms.map((a) => across(a.sh));
  const [lo, hi] = [Math.min(...sh) - 0.08 * J.k, Math.max(...sh) + 0.08 * J.k];
  const top = J.head[2] + 0.15 * J.k;
  const line = Math.max(J.arms[0].sh[2], J.arms[1].sh[2]);
  return J.arms.some((a) => a.hand[2] > top || (a.hand[2] > line && (across(a.hand) < lo || across(a.hand) > hi)));
}
function scoringSnap(m, kind, together = 0) {
  const ends = (c) => {
    const state = m.engine.createSnap(scoreSetup(m, c));
    m.engine.command(state, { type: "snap" });
    const r = throwIt(m, state, c).result;
    if (!(kind === "td" ? r.kind === "complete" && !!r.td : r.kind === "int")) return false;
    const hero = state.byId[kind === "td" ? state.carrier : r.by];
    if (!hero) return false;
    const mates = (hero.side === "O" ? state.offense : state.defense).filter((p) => p !== hero);
    const far = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
    if (mates.filter((p) => far(p, hero) < 15).length < 2) return false;
    if (kind !== "td") return true;
    const back = mates.filter((p) => p !== state.qb && far(p, state.qb) < 11 && hero.y - p.y > 23);
    const pairs = back.reduce((n, a, i) => n + back.slice(i + 1).filter((b) => far(a, b) <= 3.5).length, 0);
    return back.length >= 3 && pairs >= together;
  };
  if (ends(SCORES[kind])) return SCORES[kind];
  for (let seed = 1; seed <= 40; seed++)
    for (const [concept, coverage] of kind === "td" ? [["verts", "cover1"], ["smash", "cover1"], ["verts", "cover2"]] : [["flood", "cover3"], ["verts", "cover2"], ["smash", "cover3"]])
      for (const at of [1.6, 2.2, 2.8])
        for (const which of [0, 1]) {
          const c = { ...SCORES[kind], seed, concept, coverage, at, which };
          if (ends(c)) return c;
        }
  throw new Error(`no snap found that ends in ${kind}`);
}

// A quarterback who leaves the pocket at two seconds (to `dir`), tucks the
// ball at 2.4 (or `tuck`) and runs. With `slideAt` he slides that many yards
// past the line; without, he runs until he is tackled. `frame` draws each tick.
function runWithIt(m, state, dir, slideAt, frame, tuck = 2.4) {
  let out = false;
  let ran = false;
  for (let i = 0; i < 1500 && state.phase !== "dead"; i++) {
    if (!out && state.t >= 2.0) out = m.engine.command(state, { type: "escape", dir });
    if (out && !ran && state.t >= tuck) ran = m.engine.command(state, { type: "run" });
    if (slideAt !== null && state.qb.y > state.los + slideAt) m.engine.command(state, { type: "slide" });
    m.engine.step(state);
    if (state.phase !== "dead") frame({ state, snap: false });
  }
}

test("a quarterback who runs with it goes down: tackled, the way he is hit, with the man who got him; sliding, feet first and by himself; and from his own eyes nothing is on the lens", async () => {
  const m = await load();
  const tools = eyeTools(m);
  const flat = await js("render/renderer.js");
  const { whoFalls, slides, downedWith, tacklePlan } = m.motion;
  const plays = [
    ["verts", "cover2"],
    ["smash", "cover3"],
    ["stick", "cover1"],
    ["flood", "cover3"],
  ];
  const seen = { tackled: 0, slid: 0, front: 0, back: 0, ticks: 0, step: 0, moved: 0, slides: [], near: 9 };
  // How near a point comes to the line from a to b, over the ground.
  const toLine2 = (p, a, b) => {
    const [sx, sy] = [b[0] - a[0], b[1] - a[1]];
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * sx + (p[1] - a[1]) * sy) / Math.max(1e-9, sx * sx + sy * sy)));
    return Math.hypot(p[0] - a[0] - sx * t, p[1] - a[1] - sy * t);
  };
  const from = 60;
  // (Seeds of a few more runs after those 24, for when no 24 in a row have
  // every kind of ending. Each is played as run n = seed - 1.)
  const extra = [];
  for (const n of [...Array.from({ length: 24 }, (_, i) => from + i), ...extra.map((seed) => seed - 1)]) {
    const [concept, coverage] = plays[n % plays.length];
    // (Every third run ends in a slide, four yards past the line.)
    const slideAt = n % 3 === 2 ? 4 : null;
    const state = m.engine.createSnap({ ...snapSetup(m), seed: 1 + n, los: 35, formation: "gunTrips", concept, kill: "stick", coverage, auto: false, scramble: true });
    // The quarterback and whoever else goes down, each tick after the whistle.
    const shots = [];
    const met = {};
    const { frame, rows, seen: its } = watchFromHisEyes(m, tools, state, true, (list, ctx, captured) => {
      noteHit(state, met);
      if (ctx.deadFor === undefined) return;
      const q = list.find((it) => it.p === state.qb);
      const J = q.J;
      const others = list.filter((it) => it.p !== state.qb && it.pose.kind === "down" && it.pose.role !== "floored").map((it) => ({ id: it.p.id, role: it.pose.role, wrap: !!it.pose.wrap }));
      const feet = [(J.legs[0].ankle[0] + J.legs[1].ankle[0]) / 2, (J.legs[0].ankle[1] + J.legs[1].ankle[1]) / 2];
      // How near a man on his feet stands to the line of him on the
      // ground (head to hips to feet).
      let stands = { d: 9, id: "" };
      for (const it of list) {
        if (it.p === state.qb || captured.down(it.p.id)) continue;
        const d = Math.min(toLine2(it.J.pelvis, J.head, J.pelvis), toLine2(it.J.pelvis, J.pelvis, feet));
        if (d < stands.d) stands = { d, id: it.p.id };
      }
      shots.push({ t: ctx.deadFor, role: q.pose.role, back: !!q.pose.back, made: captured.made(state.qb.id), head: [...J.head], pelvis: [...J.pelvis], feet, others, stands });
    });
    frame({ state, snap: true });
    m.engine.command(state, { type: "snap" });
    // (Tucked once he is clear of the pocket.)
    runWithIt(m, state, n % 2 ? 1 : -1, slideAt, frame, 2.8);
    const r = state.result;
    if (r.kind !== "scramble" || r.oob || r.td) continue;
    const qb = state.qb;
    const ran = atHit(met, qb);
    const speed = Math.hypot(ran.vx, ran.vy);
    const way = [ran.vx / speed, ran.vy / speed];
    // The simulation names no carrier for him: he is the man with the ball
    // all the same, and he goes down, in the flat look too.
    assert.ok(!state.carrier, "the simulation names him the carrier now: downedWith can say so");
    assert.equal(downedWith(state), qb);
    const fallers = whoFalls(state);
    assert.deepEqual([...flat.whoFalls(state)].sort(), [...fallers].sort());
    const plan = tacklePlan(state, fallers);
    if (r.by) {
      assert.deepEqual([...fallers].sort(), [qb.id, r.by].sort());
      assert.ok(plan && plan.carrier === qb.id && plan.tackler === r.by, JSON.stringify(plan));
      assert.ok(!slides(state));
    } else {
      // (However near the men chasing him are.)
      assert.ok(slides(state));
      assert.deepEqual([...fallers], [qb.id]);
      assert.equal(plan, null);
    }
    // From a third of a second before the hit to five and a half seconds
    // after the whistle, when the man who got him is up and everyone has
    // walked off round him.
    const lead = Math.min(rows.length, 20 + struggleTicks(state));
    rows.splice(0, rows.length - lead);
    const eyes = eyesFrom(state, lead);
    for (let i = 0; i <= 330; i++) frame({ state, snap: false, fallers, deadFor: i / 60 });
    seen.moved += its.moved;
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      seen.ticks++;
      assert.ok(!row.inside, `run ${n}, tick ${i - lead} from the whistle: the lens is ${row.inside && row.inside.gap.toFixed(2)} yd from the middle of ${row.inside && row.inside.id}'s ${row.inside && row.inside.name}`);
      // His eyes never jump: over what the simulation moved him, they go no
      // faster than he was running, or than a man going down, through the
      // struggle and after it (see eyesFrom).
      if (i > 0 && i >= eyes) {
        const step = dist(row.eye, rows[i - 1].eye) - Math.hypot(row.at[0] - rows[i - 1].at[0], row.at[1] - rows[i - 1].at[1]);
        seen.step = Math.max(seen.step, step);
        assert.ok(step < Math.max(0.11, speed / 60 + 0.02), `run ${n}, tick ${i - lead} from the whistle: his eyes go ${step.toFixed(2)} yd in a tick (he was running ${speed.toFixed(1)} yd/s)`);
      }
    }
    // He is on the ground inside a second, and there he stays until the
    // men round him have gone (the man the camera is in gets up only
    // then, which has its own test): his eyes were a yard and three
    // quarters up.
    const stood = shots[0].head[2];
    assert.ok(stood > 1.4, `at the whistle his head is ${stood.toFixed(2)} yd up`);
    const rises = shots.findIndex((shot) => shot.made === "up" || shot.made === "sitUp");
    if (rises >= 0) {
      assert.ok(shots[rises].t > 3.5, `run ${n}: he starts up ${shots[rises].t.toFixed(2)} s after the whistle`);
      shots.length = rises;
    }
    for (const shot of shots) if (shot.t >= 1) assert.ok(shot.head[2] < 0.65, `run ${n}: ${shot.t.toFixed(2)} s after the whistle his head is ${shot.head[2].toFixed(2)} yd up`);
    // Nobody is left standing on him: the men who were running at him
    // when he went down have stepped off him a second and a half later.
    for (const shot of shots) {
      if (shot.t < 1.5) continue;
      seen.near = Math.min(seen.near, shot.stands.d);
      assert.ok(shot.stands.d > 0.2, `run ${n}: ${shot.t.toFixed(2)} s after the whistle ${shot.stands.id} stands ${shot.stands.d.toFixed(2)} yd from the line of him on the ground`);
    }
    const last = shots[shots.length - 1];
    const along = (a, b) => (a[0] - b[0]) * way[0] + (a[1] - b[1]) * way[1];
    if (r.by) {
      // Tackled: down the way he is hit (onto his back when that is behind
      // him), and the man who got him goes down with him, wrapping him.
      seen.tackled++;
      seen[plan.back ? "back" : "front"]++;
      for (const shot of shots) {
        assert.equal(shot.role, "tackled");
        assert.equal(shot.back, plan.back);
        if (shot.t > 0.05 && shot.t < 1) assert.deepEqual(shot.others, [{ id: r.by, role: "tackler", wrap: true }], `run ${n} at ${shot.t.toFixed(2)} s`);
      }
      assert.equal(shots[30].made, plan.back ? "fallBack" : "fall");
    } else {
      // Slid: nobody goes down with him. He sits down and goes onto his
      // back with his feet in front of him, the way he was running, and
      // slides on that way from the speed he had, never faster, never back,
      // and no further than three yards.
      seen.slid++;
      let far = 0;
      for (let i = 0; i < shots.length; i++) {
        const shot = shots[i];
        assert.equal(shot.role, "slid");
        assert.ok(shot.back);
        assert.equal(shot.made, "fallBack");
        assert.deepEqual(shot.others, [], `run ${n} at ${shot.t.toFixed(2)} s`);
        if (i === 0) continue;
        const went = along(shot.pelvis, shots[i - 1].pelvis);
        far += went;
        assert.ok(went < speed / 60 + 0.03 && went > -0.03, `run ${n} at ${shot.t.toFixed(2)} s: his hips go ${went.toFixed(2)} yd in a tick (he was running ${speed.toFixed(1)} yd/s)`);
      }
      seen.slides.push(+far.toFixed(2));
      assert.ok(far > 0.8 && far < 3.2, `run ${n}: his hips slide ${far.toFixed(2)} yd from ${speed.toFixed(1)} yd/s`);
      assert.ok(along(last.feet, last.pelvis) > 0.5 && along(last.pelvis, last.head) > 0.3, `run ${n}: feet ${along(last.feet, last.pelvis).toFixed(2)} yd ahead of his hips, hips ${along(last.pelvis, last.head).toFixed(2)} yd ahead of his head`);
      assert.ok(last.pelvis[2] < 0.35, `run ${n}: his hips end ${last.pelvis[2].toFixed(2)} yd up`);
    }
  }
  // Tackles from in front and from behind, and slides, were all there.
  assert.ok(seen.tackled >= 10 && seen.slid >= 5 && seen.front >= 3 && seen.back >= 1 && seen.ticks > 5000, JSON.stringify(seen));
  // And men were kept off the lens: nothing was on it, and not because
  // nobody came near.
  assert.ok(seen.moved > 50, JSON.stringify(seen));
});

test("after a touchdown the man who scored reacts, the men near him run to him, the rest of his side react where they stand (so that the quarterback, behind his line, sees it), and the other side walks off; after an interception it is the defense that reacts", async () => {
  const m = await load();
  const lib = m.captured.parseClips(bytes("mocap.bin"));
  const { createAfter, createApart, whoFalls, wonBy } = m.motion;
  const WIDTH = 160 / 3;
  // (The takes, and the three made in motion.js to be seen from behind.)
  const MADE = ["up", "over", "pump"];
  const REACTS = ["celebrate", "clap", ...MADE];
  const turn = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
  const seen = { joined: 0, stayed: 0, left: 0, sulked: 0, beside: 0, threw: 0, behind: 0, next: 0, made: new Set(), cameBack: 0, hemmed: 0, ups: 0, jogged: 0, walked: 0 };
  // The touchdown from the cameras and from the quarterback's own eyes,
  // and the interception.
  for (const [kind, eyed] of [["td", false], ["td", true], ["int", false]]) {
    const c = scoringSnap(m, kind, 4);
    const state = m.engine.createSnap(scoreSetup(m, c));
    const motion = m.motion.createMotion();
    const captured = m.captured.createCaptured(lib);
    const apart = createApart();
    const after = createAfter();
    const eyes = eyed ? state.qb.id : undefined;
    let now = 0;
    let wasLoose = false;
    const lying = [];
    // As the scene puts them (the home team is the offense: its sideline
    // is at x = 0, the defense's across the field).
    const frame = (ctx) => {
      ctx.eyes = eyes;
      const loose = state.phase === "dead";
      after.update(state, { deadFor: ctx.deadFor || 0, dt: 1 / 60, replay: false, fallers: ctx.fallers, down: captured.down, bodies: lying, apart, scale: 1, shoved: [], eyes, home: "O" });
      const list = [];
      for (const p of [...state.offense, ...state.defense]) {
        const a = after.get(p.id);
        const on = a ? { ...a } : null;
        list.push({ p, on, pose: motion.pose(p, ctx, now, on), x: p.x + (on ? on.dx : 0), y: p.y + (on ? on.dy : 0), v: on ? [on.vx, on.vy] : null, fixed: p.id === eyes });
      }
      if (!loose) apart.update(list, 1, 1 / 60, !!ctx.snap || wasLoose, state.phase !== "presnap");
      wasLoose = loose;
      lying.length = 0;
      for (const it of list) it.J = captured.joints(it, ctx, now, 1);
      now += 1 / 60;
      return list;
    };
    frame({ state, snap: true });
    m.engine.command(state, { type: "snap" });
    throwIt(m, state, c, frame);
    const r = state.result;
    const won = wonBy(state);
    assert.equal(won, kind === "td" ? "O" : "D");
    // Nobody goes down: the man with the ball is over the line, or has
    // just taken it away.
    const fallers = whoFalls(state);
    assert.equal(fallers.size, 0);
    const hero = state.byId[kind === "td" ? state.carrier : r.by];
    const winners = won === "O" ? state.offense : state.defense;
    const losers = won === "O" ? state.defense : state.offense;
    // Each man, every tick: where he is, what he is doing, which way he
    // faces, how fast he is going. (Six seconds are looked at; it runs
    // three more for a scorer who has to come back into the field first.)
    const track = new Map([...winners, ...losers].map((p) => [p.id, []]));
    for (let i = 0; i <= 540; i++) {
      const list = frame({ state, snap: false, fallers, deadFor: i / 60 });
      const qb = list.find((it) => it.p === state.qb);
      for (const it of list) {
        const rows = track.get(it.p.id);
        const was = rows[rows.length - 1];
        // (Over the ground a man goes no faster than he was going, or than
        // a man running to a teammate.)
        if (was) assert.ok(Math.hypot(it.x - was.x, it.y - was.y) < Math.max(Math.hypot(it.p.vx, it.p.vy), 8) / 60 + 0.03, `${kind}: ${it.p.id} goes ${Math.hypot(it.x - was.x, it.y - was.y).toFixed(2)} yd in a tick ${(i / 60).toFixed(2)} s after the whistle`);
        rows.push({ t: i / 60, x: it.x, y: it.y, kind: it.pose.kind, since: it.pose.since || 0, span: dist(it.J.arms[0].hand, it.J.arms[1].hand) / it.J.k, face: it.pose.face, low: !!(it.on && it.on.low), made: captured.made(it.p.id), head: it.J.head[2], hands: Math.max(it.J.arms[0].hand[2], it.J.arms[1].hand[2]), top: it.J.head[2] + 0.15 * it.J.k, behind: shownFrom(it.J, qb.x, qb.y), back: Math.hypot(it.x - qb.x, it.y - qb.y), speed: was ? Math.hypot(it.x - was.x, it.y - was.y) * 60 : Math.hypot(it.p.vx, it.p.vy), ...drawn(it) });
      }
    }
    const at = (id, t) => track.get(id)[Math.round(t * 60)];
    const end = (id) => at(id, 6);
    const did = (id, kinds, from, to) => track.get(id).some((row) => row.t >= from && row.t <= to && kinds.includes(row.kind));
    const went = (id) => Math.hypot(end(id).x - at(id, 0).x, end(id).y - at(id, 0).y);
    const h = end(hero.id);
    // The man with the ball: he pulls up, throws his arms out inside two
    // and a half seconds of the whistle, pumps the fist that is free, and
    // ends up standing with the ball under his arm, all of it inside the
    // field (to half a yard of its lines). (A man who catches
    // it at a run two yards from the end line cannot stop on it. Carried
    // out of the back of the end zone, he comes back in, and it is from
    // when he is back in, `outFor` after the whistle, that he has two
    // seconds to throw them out. He used to stay out there, by the
    // goalpost.)
    const inField = (row) => row.y < 110.5 && row.y > -10.5 && row.x > -0.5 && row.x < WIDTH + 0.5;
    const outFor = track.get(hero.id).reduce((t, row) => (row.t <= 6 && !inField(row) ? row.t : t), 0);
    seen.cameBack += outFor > 0 ? 1 : 0;
    assert.ok(went(hero.id) < 9 && inField(h) && outFor < 3, `${kind}: he ends ${went(hero.id).toFixed(1)} yd on, at ${h.x.toFixed(1)}, ${h.y.toFixed(1)}, out of the field until ${outFor.toFixed(2)} s after the whistle`);
    assert.ok(did(hero.id, ["celebrate"], 0.2, Math.max(2.5, outFor + 2)), `${kind}: ${hero.id} never throws his arms out`);
    assert.ok(!track.get(hero.id).some((row) => row.kind === "celebrate" && !inField(row)), `${kind}: ${hero.id} throws his arms out outside the field`);
    // (He has the ball: he doesn't clap. In the clapping take it sat in
    // his right hand at his chin for as long as he was shown, and seven
    // seconds of that is a statue. It is above his chin for no more than
    // three seconds in all.)
    assert.ok(!track.get(hero.id).some((row) => row.kind === "clap"), `${kind}: ${hero.id} claps with the ball in his hand`);
    assert.ok(did(hero.id, ["pump"], 0.2, 6 + outFor), `${kind}: ${hero.id} never pumps his fist`);
    assert.equal(at(hero.id, Math.min(9, 7.5 + outFor)).kind, "carry");
    const ballUp = track.get(hero.id).filter((row) => row.ballUp).length / 60;
    assert.ok(ballUp < 3, `${kind}: ${hero.id} has the ball above his chin for ${ballUp.toFixed(2)} s`);
    // (His arms really are up: a hand over his own head at some moment.)
    assert.ok(track.get(hero.id).some((row) => row.kind === "celebrate" && row.hands > row.head - 0.05), `${kind}: his hands never get as high as his head`);
    // Where a man of his side ends up: where he is at six seconds, or a
    // second after he has stopped, for one who gets to his place later
    // than five (and he has by eight). With nine of them coming to a man
    // from one side, the last has the farthest to go round, and when he
    // gets there he has still to turn to him.
    const rest = (id) => {
      const stopped = track.get(id).reduce((t, row) => (row.speed >= 0.5 ? row.t : t), 0);
      return stopped <= 8 ? at(id, Math.max(6, stopped + 1)) : null;
    };
    for (const p of winners) {
      if (p === hero) continue;
      const e = rest(p.id);
      assert.ok(e, `${kind}: ${p.id} is still on his way eight seconds after the whistle`);
      const far = Math.hypot(e.x - h.x, e.y - h.y);
      const toHim = Math.atan2(h.y - e.y, h.x - e.x);
      if (p.id === eyes) {
        // The man the camera is in is left where he is.
        assert.ok(went(p.id) < 1e-9, `${kind}: the picture moved the man the camera is in ${went(p.id).toFixed(2)} yd`);
        continue;
      }
      if (far < 4) {
        // Come to him: standing round him, a body apart, turned to him,
        // reacting.
        seen.joined++;
        assert.ok(far > 0.9, `${kind}: ${p.id} ends ${far.toFixed(2)} yd from him`);
        assert.ok(REACTS.includes(e.kind), `${kind}: ${p.id}, come to him, is ${e.kind}`);
        assert.ok(turn(e.face, toHim) < 0.5, `${kind}: ${p.id} stands ${turn(e.face, toHim).toFixed(2)} radians off facing him`);
      } else {
        // Where he was (a few steps to pull up), turned to him, and his
        // arms went out or he clapped.
        seen.stayed++;
        assert.ok(went(p.id) < 8, `${kind}: ${p.id}, ${far.toFixed(0)} yd away, goes ${went(p.id).toFixed(1)} yd`);
        assert.ok(did(p.id, REACTS, 0.2, 3), `${kind}: ${p.id} never reacts`);
        assert.ok(turn(at(p.id, 3).face, toHim) < 0.6, `${kind}: ${p.id} is ${turn(at(p.id, 3).face, toHim).toFixed(2)} radians off facing him`);
      }
    }
    // From behind. After a touchdown thrown over them the quarterback is
    // behind his line, and a man clapping in front of his chest is, from
    // there, a man standing with his elbows moving: three of five were,
    // and the line read as quiet. Of the men who react where they stand
    // within 12 yd of him, in the first three seconds all (but one, who
    // may have men either side of him doing everything there is to do)
    // show a hand from where he stands for half a second or more: over
    // the top of the man's own head, or above his shoulders and wide of
    // them. And from one second after the whistle to three, a third of
    // them or more are showing one on average, and never for a third of
    // a second is nobody. (As it was, nobody was for 0.57 s, and for two
    // seconds on one play. The bar was half a second while the men
    // waiting for a turn were served in the order of the roster; they
    // go first now, the longest waiting first.)
    if (kind === "td") {
      const line = winners.filter((p) => p !== hero && p !== state.qb && Math.hypot(end(p.id).x - h.x, end(p.id).y - h.y) >= 4 && at(p.id, 1).back < 12);
      assert.ok(line.length >= 3, `${line.length} men of his side react where they stand within 12 yd of the quarterback`);
      const quiet = line.filter((p) => track.get(p.id).filter((row) => row.t <= 3 && row.behind).length < 30);
      assert.ok(quiet.length <= 1, `from behind, ${quiet.map((p) => p.id).join(", ")} of ${line.length} show no hand for half a second of the first three`);
      seen.behind += line.length - quiet.length;
      let [showing, nobody] = [0, 0];
      for (let i = 60; i <= 180; i++) {
        const n = line.filter((p) => track.get(p.id)[i].behind).length;
        showing += n / 121;
        nobody = n ? 0 : nobody + 1;
        assert.ok(nobody < 20, `from behind, nobody of the ${line.length} shows a hand for a third of a second, to ${(i / 60).toFixed(2)} s after the whistle`);
      }
      assert.ok(showing >= line.length / 3, `from behind, ${showing.toFixed(2)} of the ${line.length} are showing a hand on average, from one second after the whistle to three`);
    }
    // The men who were within 22 yd of him came (all but the camera's).
    for (const p of winners) if (p !== hero && p.id !== eyes && Math.hypot(at(p.id, 0).x - at(hero.id, 1.5).x, at(p.id, 0).y - at(hero.id, 1.5).y) < 20) assert.ok(Math.hypot(rest(p.id).x - h.x, rest(p.id).y - h.y) < 4, `${kind}: ${p.id} was near him and did not come`);
    // No two men side by side move together. (Three linemen side by side
    // used to bend, fling their arms out wide and straighten in the same
    // frames: a pose, not three men.) From the hands themselves, how far
    // apart a man's are as a share of his size (standing 0.9, clapping
    // 0.3, his arms thrown out 1.6 to 1.8): no two men of his side within
    // three and a half yards of each other have their arms out wide in the
    // same frame, and no two who end within eight throw them out inside
    // 0.4 s of each other. Nor are two of them at the same place in the
    // clapping (within 0.15 s of it) while both clap.
    // And no two men who are side by side in the picture show the same
    // thing. Side by side: next to each other (within 2.6 yd), or in line
    // from where the quarterback is (within ten yards of each other, one
    // within a yard of the line from him to the other): the cameras are
    // behind the offense and look down the field as he does, so a man
    // five yards behind another stands beside him in every picture. The
    // same thing: by what they are doing, both arms up and clapping over
    // his head are one thing from behind (a pair of hands over a head),
    // and a pumped fist another, for no more than a frame or two (the
    // man with the ball goes on to his next whatever they are at, and
    // they give way the frame after); and by the hands themselves, both
    // over the middle of his head, one over it, or thrown out wide, for
    // no longer than a third of a second (hands on their way up and
    // down). They were one take each, so "up" beside "over" passed, and
    // two men a yard and a half apart along the quarterback's line of
    // sight put their hands over their heads a tenth of a second apart.
    // Nor do two such men begin within 0.4 s of each other, while the
    // first is still at what he began.
    const mates = winners.filter((p) => p.id !== eyes);
    const WIDE = 1.3;
    const LOOK = { up: "high", over: "high", pump: "fist" };
    const lookOf = (row) => (row.span >= WIDE ? "wide" : row.raised === 2 ? "high" : row.raised === 1 ? "fist" : "");
    const inLine = (ra, rb) => {
      const q = state.qb;
      if (Math.hypot(ra.x - rb.x, ra.y - rb.y) > 10) return false;
      const [ux, uy, wx, wy] = [ra.x - q.x, ra.y - q.y, rb.x - q.x, rb.y - q.y];
      const [da, db] = [Math.hypot(ux, uy), Math.hypot(wx, wy)];
      return da >= 1 && db >= 1 && ux * wx + uy * wy > 0 && (Math.abs(ux * wy - uy * wx) / (da * db)) * Math.min(da, db) < 1;
    };
    const begins = (id) => track.get(id).flatMap((row, i, rows) => (i > 0 && i <= 360 && [...MADE, "celebrate"].includes(row.kind) && rows[i - 1].kind !== row.kind ? [i] : []));
    const out = (id) => track.get(id).filter((row, i, rows) => i > 30 && i <= 360 && row.span >= WIDE && rows[i - 1].span < WIDE).map((row) => row.t);
    const beat = lib.clips.clap.seconds;
    for (const a of mates)
      for (const b of mates) {
        if (a.id >= b.id) continue;
        const [ra, rb] = [track.get(a.id), track.get(b.id)];
        let [same, shown] = [0, 0];
        for (let i = 30; i <= 360; i++) {
          const apart = Math.hypot(ra[i].x - rb[i].x, ra[i].y - rb[i].y);
          if (apart < 2.6 || inLine(ra[i], rb[i])) {
            seen.next++;
            const where = `${apart.toFixed(1)} yd apart${apart < 2.6 ? "" : " and in line from the quarterback"}`;
            same = LOOK[ra[i].kind] && LOOK[ra[i].kind] === LOOK[rb[i].kind] ? same + 1 : 0;
            assert.ok(same <= 2, `${kind}: ${a.id} and ${b.id}, ${where}, are at "${ra[i].kind}" and "${rb[i].kind}" ${ra[i].t.toFixed(2)} s after the whistle`);
            const look = lookOf(ra[i]);
            shown = look && look === lookOf(rb[i]) ? shown + 1 : 0;
            assert.ok(shown <= 18, `${kind}: ${a.id} and ${b.id}, ${where}, both have ${{ high: "both hands over their heads", fist: "one hand over their heads", wide: "their arms out wide" }[look]} for a third of a second, to ${ra[i].t.toFixed(2)} s after the whistle`);
          } else [same, shown] = [0, 0];
          if (apart > 3.5) continue;
          seen.beside++;
          assert.ok(ra[i].span < WIDE || rb[i].span < WIDE, `${kind}: ${a.id} and ${b.id}, ${Math.hypot(ra[i].x - rb[i].x, ra[i].y - rb[i].y).toFixed(1)} yd apart, both have their arms out wide ${ra[i].t.toFixed(2)} s after the whistle`);
          if (ra[i].kind !== "clap" || rb[i].kind !== "clap") continue;
          const off = Math.abs((((ra[i].since - rb[i].since) % beat) + beat * 1.5) % beat - beat / 2);
          assert.ok(off > 0.15, `${kind}: ${a.id} and ${b.id}, side by side, are ${off.toFixed(2)} s apart in the clapping ${ra[i].t.toFixed(2)} s after the whistle`);
        }
        for (const ia of begins(a.id))
          for (const ib of begins(b.id)) {
            const [i1, i2] = [Math.min(ia, ib), Math.max(ia, ib)];
            const first = ia <= ib ? ra : rb;
            if (first.slice(i1, i2 + 1).some((row) => row.kind !== first[i1].kind)) continue;
            if (Math.hypot(ra[i2].x - rb[i2].x, ra[i2].y - rb[i2].y) >= 2.4 && !inLine(ra[i2], rb[i2])) continue;
            assert.ok(i2 - i1 >= 23, `${kind}: ${a.id} begins "${ra[ia].kind}" ${ra[ia].t.toFixed(2)} s after the whistle and ${b.id}, by him, "${rb[ib].kind}" ${rb[ib].t.toFixed(2)} s after it`);
          }
        if (Math.hypot(end(a.id).x - end(b.id).x, end(a.id).y - end(b.id).y) > 8) continue;
        for (const ta of out(a.id)) for (const tb of out(b.id)) assert.ok(Math.abs(ta - tb) >= 0.4, `${kind}: ${a.id} throws his arms out ${ta.toFixed(2)} s after the whistle and ${b.id}, ${Math.hypot(end(a.id).x - end(b.id).x, end(a.id).y - end(b.id).y).toFixed(1)} yd from him, ${tb.toFixed(2)} s after it`);
      }
    // They still celebrate: besides the man with the ball, at least seven
    // of his side do something in the six seconds that is seen from across
    // the field, their arms thrown out wide or a hand over the top of
    // their heads; and none of the men beside him throws his arms out
    // before he has. (It was three throwing their arms out. When all ten
    // run to a man who has taken the ball away they stand round him
    // within four yards of each other, where only one man's arms are out
    // at a time: one or two men in six seconds. The others pump a fist or
    // have both arms up.)
    const first = (id) => track.get(id).find((row) => row.t > 0.2 && row.t <= 6 && row.span >= WIDE);
    const threw = mates.filter((p) => p !== hero && first(p.id));
    seen.threw += threw.length;
    const big = mates.filter((p) => p !== hero && track.get(p.id).some((row) => row.t > 0.2 && row.t <= 6 && (row.span >= WIDE || row.hands > row.top)));
    for (const p of mates) for (const row of track.get(p.id)) if (MADE.includes(row.kind) && row.made === row.kind) seen.made.add(row.kind);
    assert.ok(big.length >= 7, `${kind}: ${big.length} of his side throw their arms out or get a hand over their heads`);
    for (const p of threw) if (Math.hypot(end(p.id).x - h.x, end(p.id).y - h.y) < 3.5) assert.ok(first(p.id).t > first(hero.id).t, `${kind}: ${p.id}, beside him, throws his arms out ${first(p.id).t.toFixed(2)} s after the whistle, and he does ${first(hero.id).t.toFixed(2)} s after it`);
    // No two of the men round him stand on one spot.
    const round = winners.filter((p) => Math.hypot(rest(p.id).x - h.x, rest(p.id).y - h.y) < 4);
    for (const a of round) for (const b of round) if (a.id < b.id) assert.ok(Math.hypot(rest(a.id).x - rest(b.id).x, rest(a.id).y - rest(b.id).y) > 0.55, `${kind}: ${a.id} and ${b.id} end ${Math.hypot(rest(a.id).x - rest(b.id).x, rest(a.id).y - rest(b.id).y).toFixed(2)} yd apart`);
    // Nobody slides to a spot. A man who is moved somewhere steps there:
    // nobody covers 0.4 yd in all at under a walking step (creeps). (A
    // scorer coming back into the field went his last yard so, slowing
    // all the way down to nothing; so did a man walked a step or two to
    // his place, and the man beaten for it stepping clear: half a yard
    // each on most plays, and 0.9 yd. See the scenes without a snap,
    // below.)
    for (const p of [...winners, ...losers]) {
      if (p.id === eyes) continue;
      const far = creeps(track.get(p.id));
      assert.ok(far < 0.4, `${kind}: ${p.id} slides ${far.toFixed(2)} yd at under a walking step`);
    }
    // Each man's own arms-up. A man who has both arms up for long enough
    // to see (from 0.6 s into it, for three quarters of a second or
    // more): his hands move (the higher of them a tenth of his size or
    // more up and down: they were still to 0.05), his trunk leans back
    // with them (it leaned forward, as the recorded man clapping
    // stands), and no two men in a play have the same: they differ by
    // 0.06 of a man's size in how far apart their hands are, or by 0.04
    // in how high they get, or in how much higher one is than the other.
    // (It was one position for every man, to a hundredth.)
    const ups = [];
    for (const p of mates) {
      let [from, held] = [-1, []];
      const close = () => {
        if (held.length >= 45) {
          const top = [0, 1].map((n) => Math.max(...held.map((row) => row.reach[n])));
          const low = [0, 1].map((n) => Math.min(...held.map((row) => row.reach[n])));
          ups.push({ id: p.id, span: held.map((row) => row.span).sort((x, y) => x - y)[held.length >> 1], over: (top[0] + top[1]) / 2, tilt: top[1] - top[0], moves: Math.max(top[0] - low[0], top[1] - low[1]), leans: held.reduce((sum, row) => sum + row.leans, 0) / held.length });
        }
        held = [];
      };
      track.get(p.id).forEach((row, i) => {
        if (row.kind === "up" && i <= 420) {
          if (from < 0) from = i;
          if (i - from >= 36) held.push(row);
        } else {
          close();
          from = -1;
        }
      });
      close();
    }
    seen.ups += ups.length;
    for (const u of ups) {
      assert.ok(u.moves >= 0.09, `${kind}: ${u.id}, both arms up, moves his hands ${u.moves.toFixed(3)} of his size`);
      assert.ok(u.leans > 0.02, `${kind}: ${u.id}, both arms up, leans ${u.leans.toFixed(3)} radians back`);
    }
    for (const a of ups)
      for (const b of ups) {
        if (a.id >= b.id) continue;
        const far = Math.max(Math.abs(a.span - b.span) / 0.06, Math.abs(a.over - b.over) / 0.04, Math.abs(a.tilt - b.tilt) / 0.04);
        assert.ok(far >= 1, `${kind}: ${a.id} and ${b.id} have their arms up the same way: hands ${a.span.toFixed(3)} and ${b.span.toFixed(3)} apart, ${a.over.toFixed(3)} and ${b.over.toFixed(3)} over their heads, one ${a.tilt.toFixed(3)} and ${b.tilt.toFixed(3)} over the other`);
      }
    // The other side turns away: nobody reacts as the winners do, everyone
    // (but the camera's man) has set off for his own bench by six seconds,
    // head down, and the man nearest the play (or the quarterback who
    // threw it away) has stood a moment with a hand to his head.
    // Set off for his bench: he is a yard and a half or more nearer the
    // stretch of his own sideline between the 12 yard lines than the
    // farthest he was from it (unless that was within four yards), and in
    // the second before that is looked at he is walking. It was measured across the
    // field only and from the whistle, and that held two things against
    // him that are not his: the steps a man runs on after the whistle,
    // whichever way they take him, and that a man in the end zone has to
    // walk up the field to get to his bench.
    const edge = won === "O" ? WIDTH : 0;
    const bench = (row) => Math.hypot(row.x - edge, row.y - Math.max(12, Math.min(88, row.y)));
    for (const p of losers) {
      if (p.id === eyes) continue;
      assert.ok(!did(p.id, REACTS, 0, 6), `${kind}: ${p.id}, on the side it went against, celebrates`);
      // (By six seconds; two seconds after his hand is down from his
      // head, for a man who has stood with it there; and by nine for a man
      // who was within four and a half yards of the scorer, who has the
      // scorer's teammates to get out from among, or round.)
      const crowded = track.get(p.id).some((row) => row.t <= 6 && Math.hypot(row.x - h.x, row.y - h.y) < 4.5);
      const by = Math.max(crowded ? 9 : 6, track.get(p.id).reduce((t, row) => (row.kind === "dejected" ? row.t + 2 : t), 0));
      assert.ok(by <= 9, `${kind}: ${p.id} still has a hand to his head ${(by - 2).toFixed(2)} s after the whistle`);
      const rows = track.get(p.id).filter((row) => row.t <= by);
      const [a, e] = [rows.reduce((far, row) => (bench(row) > bench(far) ? row : far)), rows[rows.length - 1]];
      if (bench(a) > 4) {
        seen.left++;
        assert.ok(bench(e) < bench(a) - 1.5, `${kind}: ${p.id} is ${bench(e).toFixed(1)} yd from his bench ${by.toFixed(2)} s after the whistle, and was ${bench(a).toFixed(1)} from it at ${a.t.toFixed(2)} s`);
        assert.ok(bench(e) < 3 || rows.some((row) => row.t >= by - 1 && row.speed > 1), `${kind}: ${p.id}, ${bench(e).toFixed(1)} yd from his bench, is not walking to it ${by.toFixed(2)} s after the whistle`);
        assert.ok(rows.some((row) => row.low), `${kind}: ${p.id} never hangs his head`);
      }
      if (did(p.id, ["dejected"], 0.2, 4.5)) seen.sulked++;
      // His head hangs at a walk and is up at a jog: for half a second
      // at 3.1 yd/s or more it is down no more than 0.3 (of one: the
      // way his face points, straight down being one), and for half a
      // second between one and 2.4 yd/s it is down half or more. (It
      // hung the same at a jog, 0.68.)
      const all = track.get(p.id);
      all.forEach((row, i) => {
        if (i < 30 || i % 6) return;
        const half = all.slice(i - 30, i + 1);
        if (!half.every((r2) => r2.low)) return;
        if (half.every((r2) => r2.speed >= 3.1)) {
          seen.jogged++;
          assert.ok(row.nods <= 0.3, `${kind}: ${p.id}, jogging off, hangs his head ${row.nods.toFixed(2)} at ${row.t.toFixed(2)} s after the whistle`);
        } else if (half.every((r2) => r2.speed >= 1 && r2.speed <= 2.4)) {
          seen.walked++;
          assert.ok(row.nods >= 0.5, `${kind}: ${p.id}, walking off, has his head ${row.nods.toFixed(2)} down at ${row.t.toFixed(2)} s after the whistle`);
        }
      });
      // A man who stops with a hand to his head is clear of the men of
      // the other side standing by him (within six yards), as the
      // cameras see it: 1.2 yd or more from each across the field, or
      // four yards away. (He stopped a yard behind their backs, which
      // from behind the offense was in among them.)
      if (p !== state.qb)
        all.forEach((row, i) => {
          if (row.kind !== "dejected") return;
          for (const w of winners) {
            const wr = track.get(w.id)[i];
            const far = Math.hypot(wr.x - row.x, wr.y - row.y);
            if (wr.speed <= 0.5 && far < 6) assert.ok(Math.abs(wr.x - row.x) >= 1.2 || far >= 4, `${kind}: ${p.id} stands with a hand to his head ${far.toFixed(1)} yd from ${w.id}, ${Math.abs(wr.x - row.x).toFixed(1)} yd across the field, ${row.t.toFixed(2)} s after the whistle`);
          }
        });
    }
    // Someone of the other side stops with a hand to his head, when one
    // of them was within 7 yd of him at the whistle, unless the scorer's
    // teammates were up against the nearest of them (within 0.9 yd of
    // him, in the first two and a half seconds; two men about as near,
    // within three quarters of a yard of each other, are both the
    // nearest). A man beaten for it turns away at once and stops when he
    // is clear of where they are coming to stand, if he is by three and
    // a half seconds after the whistle; with them in his way, or later
    // than that, he doesn't stop at all: he used to stop wherever he
    // was, and after an interception caught half a yard from him they
    // gathered round the two of them. Either way he doesn't stand among
    // them: from one second after the whistle to six he is not standing
    // still, within 1.2 yd across the field of a man of theirs who is
    // standing within four yards of him, for more than a second in all
    // (a man who pulls up from a run beside the scorer is 0.7 s at it
    // before he is going again). (He stood so for two seconds and more.)
    const off = (p) => Math.hypot(at(p.id, 0).x - at(hero.id, 0).x, at(p.id, 0).y - at(hero.id, 0).y);
    const others = losers.filter((p) => p.id !== eyes);
    const least = Math.min(...others.map(off));
    const beaten = others.filter((p) => off(p) < least + 0.75);
    const crowded = beaten.some((p) => winners.some((w) => w !== hero && track.get(p.id).some((row, i) => i <= 150 && Math.hypot(row.x - track.get(w.id)[i].x, row.y - track.get(w.id)[i].y) < 0.9)));
    seen.hemmed += crowded ? 1 : 0;
    const among = (p) => track.get(p.id).filter((row, i) => i >= 60 && i <= 360 && row.speed <= 0.5 && winners.some((w) => ((wr) => wr.speed <= 0.5 && Math.abs(wr.x - row.x) < 1.2 && Math.hypot(wr.x - row.x, wr.y - row.y) < 4)(track.get(w.id)[i]))).length / 60;
    if (least <= 7) for (const p of beaten) assert.ok(among(p) <= 1, `${kind}: ${p.id}, beaten for it, stands among them for ${among(p).toFixed(2)} s`);
    // (walkedOn: clear of them too late to stop, he is going at four and a half seconds.)
    const walkedOn = beaten.every((p) => at(p.id, 4.5).speed > 1);
    assert.ok(least > 7 || crowded || walkedOn || losers.some((p) => did(p.id, ["dejected"], 0.2, 4.5)), `${kind}: nobody on the side it went against stops with a hand to his head (${beaten.map((p) => p.id).join(" and ")}, ${least.toFixed(1)} yd from him at the whistle)`);
    // (The quarterback who threw it stands with a hand to his head inside
    // two seconds; chasing the man who took it, within twelve yards of
    // him at the whistle, he turns away first, as the man beaten for it
    // does, and has until 3.6 s.)
    if (kind === "int") {
      const chasing = Math.hypot(at(state.qb.id, 0).x - at(hero.id, 0).x, at(state.qb.id, 0).y - at(hero.id, 0).y) < 12;
      assert.ok(did(state.qb.id, ["dejected"], 0.2, chasing ? 3.6 : 2), "the quarterback who threw it shows nothing");
    }
  }
  // And the three plays showed what is checked above. These are not bars
  // on the world: each is what the plays picked (scoringSnap) are sure to
  // show, whatever the dice, or well under the fewest seen on 256 other
  // seed sets. Men who came to him: two a play, six seen. Men who reacted
  // where they stood: three on each touchdown, 13 seen. Men of the other
  // side who walked off: 32 seen. A hand to the head: the quarterback's,
  // after the interception. Arms thrown out by men other than the man
  // with the ball: 10 seen (1 after an interception, 3 after a touchdown).
  // Men by the quarterback who showed a hand from behind: all but one of
  // three, on each touchdown.
  // Frames of two men side by side: four pairs of the men by the
  // quarterback stand so at the whistle of the touchdown picked.
  assert.ok(seen.joined >= 4 && seen.stayed >= 6 && seen.left >= 25 && seen.sulked >= 1 && seen.beside > 5000 && seen.threw >= 6 && seen.behind >= 4 && seen.next > 1500 && seen.made.size === 3, JSON.stringify({ ...seen, made: [...seen.made] }));
});

// A play just dead with a score, set by hand: the man with the ball
// (`heroId`: a touchdown if he is on the offense, the ball taken away if on
// the defense; `how` is the result's kind), and whoever `men` moves from
// where he lined up, { id: [x, y, vx, vy] }.
function scoredPlay(m, how, heroId, men) {
  const state = deadPlay(m);
  for (const [id, [x, y, vx = 0, vy = 0]] of Object.entries(men)) {
    const p = state.byId[id];
    [p.x, p.y, p.vx, p.vy] = [x, y, vx, vy];
    if (vx || vy) p.facing = Math.atan2(vy, vx);
  }
  state.carrier = heroId;
  state.result = state.byId[heroId].side === "O" ? { kind: how, td: true } : { kind: how, by: heroId };
  return state;
}

test("after a score, without a snap: a scorer carried out of the back of the end zone comes back in; they gather round the camera's man where he is; a man beaten for it gets out from among them, and stops with a hand to his head clear of them; and men standing at the whistle don't begin together", async () => {
  const m = await load();
  const { createAfter, createMotion, wonBy } = m.motion;
  const WIDTH = 160 / 3;
  const apart = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

  // A man who catches it two yards from the end line at eight yards a
  // second cannot stop on it. He is carried out of the back of the end
  // zone, and he comes back in: it is inside the field that he reacts, and
  // there that the men who run to him stand round him. (He stayed where he
  // pulled up, two and a half yards behind the end line, and they came to
  // him there.)
  {
    const state = scoredPlay(m, "complete", "o_X", { o_X: [30, 108, 0, 8], o_Z: [22, 100], o_Y: [36, 97], d_RCB: [31, 104, 0, 7] });
    assert.equal(wonBy(state), "O");
    const after = createAfter();
    let [most, outside] = [0, 0];
    for (let i = 0; i <= 420; i++) {
      after.update(state, whistled(i));
      const [, y] = drawnAt(after, state.byId.o_X);
      most = Math.max(most, y);
      if (after.get("o_X").act && y > 110) outside++;
    }
    const [he, z, yy] = ["o_X", "o_Z", "o_Y"].map((id) => drawnAt(after, state.byId[id]));
    assert.ok(most > 111, `he is carried no further than ${most.toFixed(1)}`);
    assert.ok(he[1] < 110 && he[1] > 107, `he ends at ${he[1].toFixed(1)}`);
    assert.equal(outside, 0, `he reacts for ${outside} frames behind the end line`);
    assert.ok(after.get("o_X").act, "back in, he does not react");
    for (const mate of [z, yy]) assert.ok(apart(mate, he) < 3 && apart(mate, he) > 0.9 && mate[1] < 110, `a man who came to him ends ${apart(mate, he).toFixed(1)} yd from him, at ${mate[1].toFixed(1)}`);
  }

  // The player the camera sits in is left where the simulation has him. A
  // quarterback who runs it in is still going eight yards a second at the
  // whistle, and his teammates gathered round where he would have pulled
  // up, four and a half yards in front of him. They come to where he is.
  {
    const state = scoredPlay(m, "scramble", "o_QB", { o_QB: [30, 101, 0, 8], o_X: [23, 100], o_Z: [37, 96], o_Y: [30, 91] });
    assert.equal(wonBy(state), "O");
    const after = createAfter();
    for (let i = 0; i <= 360; i++) after.update(state, whistled(i, { eyes: "o_QB" }));
    assert.equal(after.get("o_QB"), null);
    for (const id of ["o_X", "o_Z", "o_Y"]) {
      const far = apart(drawnAt(after, state.byId[id]), [30, 101]);
      assert.ok(far < 2.5 && far > 0.9, `${id} ends ${far.toFixed(1)} yd from the quarterback`);
    }
  }

  // The ball is taken away half a yard from the man it was thrown to, and
  // eight of the defense run to the man who has it. The man beaten for it
  // stood there with a hand to his head while they gathered round the two
  // of them, a yard apart, and then could not get out. He steps clear
  // first (or doesn't stop), goes out by the side they leave open if he
  // is caught among them, and round them to his own bench: at eight
  // seconds he is well clear of them and on his way.
  {
    const ring = ["d_SS", "d_NB", "d_MIKE", "d_WILL", "d_LCB", "d_RCB", "d_LE", "d_RE"];
    const men = { d_FS: [30, 60], o_X: [30.4, 60.2] };
    // (They come from the side his own bench is on.)
    ring.forEach((id, k) => (men[id] = [30 + Math.cos(Math.PI + (k - 3.5) * 0.3) * (6 + (k % 3) * 2), 60 + Math.sin(Math.PI + (k - 3.5) * 0.3) * (6 + (k % 3) * 2)]));
    const state = scoredPlay(m, "int", "d_FS", men);
    assert.equal(wonBy(state), "D");
    const after = createAfter();
    let stuck = 0;
    for (let i = 0; i <= 480; i++) {
      after.update(state, whistled(i));
      const [he, him] = [drawnAt(after, state.byId.o_X), drawnAt(after, state.byId.d_FS)];
      // (Standing among them, once they have come.)
      if (i > 180 && apart(he, him) < 2.5 && Math.hypot(he[2], he[3]) < 0.3) stuck++;
    }
    const [he, him] = [drawnAt(after, state.byId.o_X), drawnAt(after, state.byId.d_FS)];
    assert.ok(stuck < 60, `the man beaten for it stands among them for ${(stuck / 60).toFixed(1)} s`);
    assert.ok(apart(he, him) > 4 && he[0] < 28.9, `eight seconds on he is ${apart(he, him).toFixed(1)} yd from the man with the ball, ${he[0].toFixed(1)} yd from his own sideline`);
    // (And the eight are round the man with the ball.)
    for (const id of ring) assert.ok(apart(drawnAt(after, state.byId[id]), him) < 4, `${id} ends ${apart(drawnAt(after, state.byId[id]), him).toFixed(1)} yd from him`);
  }

  // Beaten for it at the end line, with the scorer between him and the
  // field: straight away from the scorer is out of the back of the end
  // zone. He steps clear into the field, and stops there with a hand to
  // his head: two yards or more from the scorer, where he used to stop
  // half a yard from him, in among the men coming.
  {
    const state = scoredPlay(m, "complete", "o_X", { o_X: [30, 109.2], d_RCB: [30, 109.7], o_Z: [24, 104], o_Y: [35, 102] });
    const after = createAfter();
    let stopped = null;
    for (let i = 0; i <= 300 && !stopped; i++) {
      after.update(state, whistled(i));
      if (after.get("d_RCB").act === "dejected") stopped = [i / 60, drawnAt(after, state.byId.d_RCB), drawnAt(after, state.byId.o_X)];
    }
    assert.ok(stopped && stopped[0] < 4.5, `he ${stopped ? `stops ${stopped[0].toFixed(2)} s after the whistle` : "never stops with a hand to his head"}`);
    const [, he, him] = stopped;
    assert.ok(apart(he, him) > 2 && he[1] < 110 && he[0] > 0 && he[0] < WIDTH, `he stops ${apart(he, him).toFixed(1)} yd from the scorer, at ${he[0].toFixed(1)}, ${he[1].toFixed(1)}`);
  }

  // Nobody reacts before the picture lets go of the play, a third of a
  // second after the whistle. A lineman standing at the whistle used to
  // begin a tenth of a second after it: he was drawn doing it only from
  // when the picture let go, part of the way into it, and three of the
  // five were first drawn reacting on that same frame.
  {
    const state = scoredPlay(m, "complete", "o_X", { o_X: [30, 104] });
    const [after, motion] = [createAfter(), createMotion()];
    const line = ["o_LT", "o_LG", "o_C", "o_RG", "o_RT"];
    const began = new Map();
    const drawn = new Map();
    for (let i = 0; i <= 150; i++) {
      after.update(state, whistled(i));
      const ctx = { state, snap: false, fallers: new Set(), deadFor: i / 60 };
      for (const id of line) {
        const a = after.get(id);
        if (a.act && !began.has(id)) began.set(id, i / 60);
        const pose = motion.pose(state.byId[id], ctx, i / 60, a ? { ...a } : null);
        if (["celebrate", "clap", "up", "over", "pump"].includes(pose.kind) && !drawn.has(id)) drawn.set(id, i);
      }
    }
    for (const id of line) {
      assert.ok(began.get(id) > 0.35, `${id} begins to react ${began.has(id) ? began.get(id).toFixed(2) : "never, in"} s after the whistle`);
      assert.ok(drawn.get(id) / 60 - began.get(id) < 0.03, `${id} is first drawn reacting ${(drawn.get(id) / 60 - began.get(id)).toFixed(2)} s after he began`);
    }
    const frames = [...drawn.values()];
    assert.ok(new Set(frames).size >= 4, `the five linemen are first drawn reacting on frames ${frames.join(", ")}`);
  }
});

// A scored play (scoredPlay) drawn as the scene draws it for `secs`
// seconds from the whistle: each man, every tick, where he is, what he is
// doing, how fast he is going, and his hands, trunk and feet (drawn).
function drawnScore(m, lib, state, secs, more = {}) {
  const [after, motion, captured] = [m.motion.createAfter(), m.motion.createMotion(), m.captured.createCaptured(lib)];
  const all = [...state.offense, ...state.defense];
  const track = new Map(all.map((p) => [p.id, []]));
  for (let i = 0; i <= secs * 60; i++) {
    const ctx = { state, snap: false, fallers: new Set(), deadFor: i / 60, eyes: more.eyes };
    after.update(state, whistled(i, { down: captured.down, ...more }));
    for (const p of all) {
      const a = after.get(p.id);
      const on = a ? { ...a } : null;
      const it = { p, on, pose: motion.pose(p, ctx, i / 60, on), x: p.x + (on ? on.dx : 0), y: p.y + (on ? on.dy : 0), v: on ? [on.vx, on.vy] : null, fixed: p.id === more.eyes };
      it.J = captured.joints(it, ctx, i / 60, 1);
      const rows = track.get(p.id);
      const was = rows[rows.length - 1];
      rows.push({ t: i / 60, x: it.x, y: it.y, kind: it.pose.kind, own: on ? on.own : undefined, low: !!(on && on.low), span: dist(it.J.arms[0].hand, it.J.arms[1].hand) / it.J.k, speed: was ? Math.hypot(it.x - was.x, it.y - was.y) * 60 : Math.hypot(p.vx, p.vy), ...drawn(it) });
    }
  }
  return track;
}

test("after a score, without a snap, as the cameras see it: nobody slides to a spot; a man whose place is a step behind him doesn't run a circle to it; a scorer held up on his way back in doesn't react outside the field; the man with the ball doesn't clap; the men round him have room, where they stand and on the way in; men in line from the quarterback don't show the same thing or begin together; each man has his own arms-up; a man beaten at the end line stops clear of them across the field; and a man jogging off has his head up", async () => {
  const m = await load();
  const lib = m.captured.parseClips(bytes("mocap.bin"));
  const { wonBy } = m.motion;
  const apart = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const SHOWS = ["celebrate", "up", "over", "pump"];

  // The scorer carried out of the back of the end zone comes back in on
  // his feet. He jogs back and settles on his last step: he covers no
  // ground to speak of at under a walking step (creeps), and in his last
  // half second a foot is off the ground (lastStep). So with the men who
  // run to him, and the man who was on him, walking off. (He slowed all
  // the way down to nothing as he came to his place, and under a yard
  // and a half a second his legs were drawn standing: 0.44 yd of it.)
  {
    const state = scoredPlay(m, "complete", "o_X", { o_X: [30, 108, 0, 8], o_Z: [22, 100], o_Y: [36, 97], d_RCB: [31, 104, 0, 7] });
    const track = drawnScore(m, lib, state, 9);
    for (const id of ["o_X", "o_Z", "o_Y", "d_RCB"]) {
      const far = creeps(track.get(id));
      assert.ok(far < 0.2, `${id} slides ${far.toFixed(2)} yd at under a walking step`);
    }
    assert.ok(lastStep(track.get("o_X")) >= 0.18, `coming to his place the scorer lifts a foot ${lastStep(track.get("o_X")).toFixed(2)} of his size`);
    // (He has the ball: he throws his arms out and pumps the fist that is
    // free, and never claps.)
    const he = track.get("o_X");
    assert.ok(!he.some((row) => row.kind === "clap"), "the man with the ball claps");
    assert.ok(he.some((row) => row.kind === "celebrate") && he.some((row) => row.kind === "pump"), "the man with the ball doesn't throw his arms out and pump his fist");
    assert.equal(he[he.length - 1].kind, "carry");
    // (And the man who was on him has his head up while he jogs, and
    // hanging when he walks.)
    const him = track.get("d_RCB");
    let [jogged, walked] = [0, 0];
    him.forEach((row, i) => {
      if (i < 30) return;
      const half = him.slice(i - 30, i + 1);
      if (!half.every((r2) => r2.low)) return;
      if (half.every((r2) => r2.speed >= 3.1)) {
        jogged++;
        assert.ok(row.nods <= 0.3, `jogging off, he hangs his head ${row.nods.toFixed(2)} at ${row.t.toFixed(2)} s after the whistle`);
      } else if (half.every((r2) => r2.speed >= 1 && r2.speed <= 2.4)) {
        walked++;
        assert.ok(row.nods >= 0.5, `walking off, he has his head ${row.nods.toFixed(2)} down at ${row.t.toFixed(2)} s after the whistle`);
      }
    });
    assert.ok(jogged > 30 && walked > 30, `he jogs for ${jogged} frames and walks for ${walked}`);
  }

  // A man running on at the whistle with his place by the scorer a step
  // behind him pulls up, turns and walks to it. (He kept the way he
  // faced and slid back to it at under a yard a second; made to face the
  // way he goes and step, he ran a circle four yards across to it at a
  // jog.)
  {
    const state = scoredPlay(m, "complete", "o_X", { o_X: [30, 100], o_Z: [31, 98.6, 0.6, 5.6], o_Y: [24, 95] });
    const track = drawnScore(m, lib, state, 6);
    const [z, he] = [track.get("o_Z"), track.get("o_X")];
    const last = z.reduce((n, row, i) => (row.speed > 0.3 ? i : n), 0);
    let gone = 0;
    for (let i = 1; i <= last; i++) gone += Math.hypot(z[i].x - z[i - 1].x, z[i].y - z[i - 1].y);
    assert.ok(gone < 6, `he goes ${gone.toFixed(1)} yd to a place ${apart(z[last], z[0]).toFixed(1)} yd from where he was at the whistle`);
    assert.ok(z[last].t < 3, `he is still on his way ${z[last].t.toFixed(2)} s after the whistle`);
    assert.ok(creeps(z) < 0.2 && lastStep(z) >= 0.18, `he slides ${creeps(z).toFixed(2)} yd at under a walking step, and coming to his place lifts a foot ${lastStep(z).toFixed(2)} of his size`);
    assert.ok(apart(z[last], he[last]) > 1.4 && apart(z[last], he[last]) < 2.3, `he ends ${apart(z[last], he[last]).toFixed(2)} yd from the scorer`);
  }

  // A scorer held up on his way back in doesn't react out there. The man
  // the camera is in stands on the end line where he comes back in, and
  // is not moved: the scorer goes round him and reacts inside the field.
  // (Kept standing by a man a step or two short of his place he reacted
  // where he was: behind the end line.)
  {
    const state = scoredPlay(m, "complete", "o_X", { o_X: [30, 108, 3, 7.5], o_Z: [22, 100], o_Y: [36, 97], d_FS: [32, 110.4] });
    const track = drawnScore(m, lib, state, 9, { eyes: "d_FS" });
    const he = track.get("o_X");
    const outside = he.filter((row) => SHOWS.includes(row.kind) && row.y > 110).length;
    const end = he[he.length - 1];
    assert.ok(Math.max(...he.map((row) => row.y)) > 111, "he is not carried out of the back of the end zone");
    assert.equal(outside, 0, `he reacts for ${outside} frames behind the end line`);
    assert.ok(end.y < 110 && he.some((row) => row.kind === "celebrate" && row.y < 110), `he ends at ${end.x.toFixed(1)}, ${end.y.toFixed(1)}, and ${he.some((row) => row.kind === "celebrate") ? "throws his arms out" : "never throws his arms out"}`);
  }

  // Five men come to a scorer standing in the open. They stand a yard
  // and a half or more from him and from each other. (Their places were
  // a yard and a half apart, and a man stopped a quarter of a yard short
  // of his.)
  {
    const state = scoredPlay(m, "complete", "o_X", { o_X: [30, 100], o_Z: [22, 95], o_Y: [37, 94], o_H: [30, 90], o_RB: [25, 88], o_QB: [34, 87] });
    const track = drawnScore(m, lib, state, 7);
    const ids = ["o_X", "o_Z", "o_Y", "o_H", "o_RB", "o_QB"];
    const ends = ids.map((id) => track.get(id)[420]);
    let least = [9, "", ""];
    ids.forEach((a, i) => ids.forEach((b, j) => { if (i < j && apart(ends[i], ends[j]) < least[0]) least = [apart(ends[i], ends[j]), a, b]; }));
    for (let i = 1; i < ids.length; i++) assert.ok(apart(ends[i], ends[0]) < 3, `${ids[i]} ends ${apart(ends[i], ends[0]).toFixed(1)} yd from him`);
    assert.ok(least[0] >= 1.5, `${least[1]} and ${least[2]} end ${least[0].toFixed(2)} yd apart`);
  }

  // Two men come to a scorer from the sideline. The cameras look down
  // the field: they stand 0.9 yd or more apart across it, and three
  // quarters of a yard or more from him across it, not one behind the
  // other. (Their places were on the
  // side they came from, one up the field of the other: a column of
  // three, 0.2 yd apart across the field.)
  {
    const state = scoredPlay(m, "complete", "o_X", { o_X: [40, 100], o_Z: [28, 102], o_Y: [29, 97] });
    const track = drawnScore(m, lib, state, 6);
    const [he, z, y] = ["o_X", "o_Z", "o_Y"].map((id) => track.get(id)[360]);
    assert.ok(apart(z, he) < 3 && apart(y, he) < 3, `they end ${apart(z, he).toFixed(1)} and ${apart(y, he).toFixed(1)} yd from him`);
    assert.ok(Math.abs(z.x - y.x) >= 0.9 && apart(z, y) >= 1.5, `they end ${Math.abs(z.x - y.x).toFixed(2)} yd apart across the field, ${apart(z, y).toFixed(2)} yd apart`);
    assert.ok(Math.abs(z.x - he.x) >= 0.75 && Math.abs(y.x - he.x) >= 0.75, `they end ${Math.abs(z.x - he.x).toFixed(2)} and ${Math.abs(y.x - he.x).toFixed(2)} yd from him across the field`);
  }

  // A quarterback runs it in, with the camera in his helmet, and all ten
  // of his side come to him from behind. They end within three yards of
  // him, and on the way in none comes nearer him than two yards: the
  // room the ring keeps where they stand is kept on the way to it. (Men
  // with places on his far side cut across by him, and went round the
  // men standing by the inside: on first person's page a tackle's chest
  // passed 0.96 to 1.18 yd from his eyes, filling a corner of the view.
  // Here the nearest came 1.89 yd.)
  {
    const men = { o_QB: [30, 101, 0, 8], o_LT: [27, 95], o_LG: [28.5, 95], o_C: [30, 95], o_RG: [31.5, 95], o_RT: [33, 95], o_Y: [34.5, 95.5], o_X: [24, 93], o_Z: [36, 93], o_H: [25.5, 95.5], o_RB: [30, 93] };
    const state = scoredPlay(m, "scramble", "o_QB", men);
    const track = drawnScore(m, lib, state, 7, { eyes: "o_QB" });
    const he = track.get("o_QB");
    let nearest = [9, "", 0];
    for (const id of Object.keys(men)) {
      if (id === "o_QB") continue;
      track.get(id).forEach((row, i) => {
        if (apart(row, he[i]) < nearest[0]) nearest = [apart(row, he[i]), id, row.t];
      });
      const end = track.get(id)[420];
      assert.ok(apart(end, he[420]) < 3, `${id} ends ${apart(end, he[420]).toFixed(2)} yd from him`);
    }
    assert.ok(nearest[0] >= 2, `${nearest[1]} comes ${nearest[0].toFixed(2)} yd from him, ${nearest[2].toFixed(2)} s after the whistle`);
  }

  // Four men stand in a line from the quarterback, three and a half
  // yards apart: none is next to another by the tape, and from where he
  // is, and from the cameras behind him, they are one behind the other.
  // No two of them show the same thing (see the touchdown test), and no
  // two begin within 0.4 s of each other.
  {
    const state = scoredPlay(m, "complete", "o_X", { o_X: [8, 104] });
    const q = state.qb;
    const ids = ["o_C", "o_Y", "o_Z", "o_H"];
    const [ux, uy] = [0.1, 0.995];
    ids.forEach((id, k) => ([state.byId[id].x, state.byId[id].y] = [q.x + ux * (5 + 3.5 * k), q.y + uy * (5 + 3.5 * k)]));
    const track = drawnScore(m, lib, state, 6);
    const LOOK = { up: "high", over: "high", pump: "fist" };
    const lookOf = (row) => (row.span >= 1.3 ? "wide" : row.raised === 2 ? "high" : row.raised === 1 ? "fist" : "");
    const begins = (id) => track.get(id).flatMap((row, i, rows) => (i > 0 && i <= 360 && SHOWS.includes(row.kind) && rows[i - 1].kind !== row.kind ? [i] : []));
    for (const a of ids)
      for (const b of ids) {
        if (a >= b) continue;
        const [ra, rb] = [track.get(a), track.get(b)];
        let [same, shown] = [0, 0];
        for (let i = 30; i <= 360; i++) {
          same = LOOK[ra[i].kind] && LOOK[ra[i].kind] === LOOK[rb[i].kind] ? same + 1 : 0;
          assert.ok(same <= 2, `${a} and ${b}, in line from the quarterback, are at "${ra[i].kind}" and "${rb[i].kind}" ${ra[i].t.toFixed(2)} s after the whistle`);
          const look = lookOf(ra[i]);
          shown = look && look === lookOf(rb[i]) ? shown + 1 : 0;
          assert.ok(shown <= 18, `${a} and ${b}, in line from the quarterback, show the same thing (${look}) for a third of a second, to ${ra[i].t.toFixed(2)} s after the whistle`);
        }
        for (const ia of begins(a))
          for (const ib of begins(b)) {
            const [i1, i2] = [Math.min(ia, ib), Math.max(ia, ib)];
            const first = ia <= ib ? ra : rb;
            if (first.slice(i1, i2 + 1).some((row) => row.kind !== first[i1].kind)) continue;
            assert.ok(i2 - i1 >= 23, `${a} begins "${ra[ia].kind}" ${ra[ia].t.toFixed(2)} s after the whistle and ${b}, in line with him, "${rb[ib].kind}" ${rb[ib].t.toFixed(2)} s after it`);
          }
      }
    // (And each of them shows something: nobody is kept waiting for the
    // whole of it.)
    for (const id of ids) assert.ok(begins(id).length > 0, `${id} shows nothing in six seconds`);
  }

  // Each man has his own arms-up: every man of a side is given a
  // different one, and drawn, any two of them differ (by 0.06 of a man's
  // size in how far apart his hands are, or 0.04 in how high they get,
  // or in how much higher one gets than the other), the hands move (a
  // tenth of his size or more), and the trunk leans back.
  {
    const state = scoredPlay(m, "complete", "o_X", { o_X: [30, 104] });
    const track = drawnScore(m, lib, state, 1);
    const owns = state.offense.map((p) => track.get(p.id)[60].own);
    assert.equal(new Set(owns).size, 11, `the offense's arms-up are ${owns.join(", ")}`);
    const p = state.byId.o_LG;
    const rows = [];
    for (const own of [...new Set(owns)].sort((x, y) => x - y)) {
      const [motion, captured] = [m.motion.createMotion(), m.captured.createCaptured(lib)];
      const held = [];
      for (let i = 0; i <= 210; i++) {
        const t = i / 60;
        const on = { dx: 0, dy: 0, vx: 0, vy: 0, act: i < 30 ? null : "up", since: Math.max(0, t - 0.5), beat: t, own, low: false };
        const ctx = { state, snap: false, fallers: new Set(), deadFor: 1 + t };
        const it = { p, on, pose: motion.pose(p, ctx, 10 + t, on), x: p.x, y: p.y, v: [0, 0] };
        it.J = captured.joints(it, ctx, 10 + t, 1);
        if (i >= 66) held.push({ span: dist(it.J.arms[0].hand, it.J.arms[1].hand) / it.J.k, ...drawn(it) });
      }
      const top = [0, 1].map((n) => Math.max(...held.map((row) => row.reach[n])));
      const low = [0, 1].map((n) => Math.min(...held.map((row) => row.reach[n])));
      rows.push({ own, span: held.map((row) => row.span).sort((x, y) => x - y)[held.length >> 1], over: (top[0] + top[1]) / 2, tilt: top[1] - top[0], moves: Math.max(top[0] - low[0], top[1] - low[1]), leans: held.reduce((sum, row) => sum + row.leans, 0) / held.length });
    }
    for (const a of rows) {
      assert.ok(a.moves >= 0.1, `arms-up ${a.own}: his hands move ${a.moves.toFixed(3)} of his size`);
      assert.ok(a.leans > 0.03, `arms-up ${a.own}: he leans ${a.leans.toFixed(3)} radians back`);
      for (const b of rows) {
        if (a.own >= b.own) continue;
        const far = Math.max(Math.abs(a.span - b.span) / 0.06, Math.abs(a.over - b.over) / 0.04, Math.abs(a.tilt - b.tilt) / 0.04);
        assert.ok(far >= 1.5, `arms-up ${a.own} and ${b.own} are alike: hands ${a.span.toFixed(3)} and ${b.span.toFixed(3)} apart, ${a.over.toFixed(3)} and ${b.over.toFixed(3)} over their heads, one ${a.tilt.toFixed(3)} and ${b.tilt.toFixed(3)} over the other`);
      }
    }
  }

  // Beaten for it at the end line, with the scorer between him and the
  // field. He turns away at once, toward his own bench, and when he
  // stops with a hand to his head he is clear of the scorer and the men
  // come to him as the cameras see it: 1.2 yd or more from each across
  // the field. (He stepped two yards straight into the field and stopped
  // there: clear by the tape, and in the middle of them from behind.)
  {
    const state = scoredPlay(m, "complete", "o_X", { o_X: [30, 109.2], d_RCB: [30, 109.7], o_Z: [24, 104], o_Y: [35, 102] });
    assert.equal(wonBy(state), "O");
    const track = drawnScore(m, lib, state, 7);
    const he = track.get("d_RCB");
    const off = he.findIndex((row) => row.speed > 1.5);
    const stops = he.findIndex((row) => row.kind === "dejected");
    assert.ok(off >= 0 && off < 90, `he sets off ${off < 0 ? "never" : `${(off / 60).toFixed(2)} s after the whistle`}`);
    assert.ok(stops >= 0 && stops < 240, `he ${stops < 0 ? "never stops with a hand to his head" : `stops ${(stops / 60).toFixed(2)} s after the whistle`}`);
    he.forEach((row, i) => {
      if (row.kind !== "dejected") return;
      assert.ok(row.y < 110 && row.x > 0 && row.x < 160 / 3, `he stops at ${row.x.toFixed(1)}, ${row.y.toFixed(1)}`);
      for (const id of ["o_X", "o_Z", "o_Y"]) {
        const w = track.get(id)[i];
        if (w.speed <= 0.5 && apart(w, row) < 6) assert.ok(Math.abs(w.x - row.x) >= 1.2 || apart(w, row) >= 4, `he stands with a hand to his head ${apart(w, row).toFixed(1)} yd from ${id}, ${Math.abs(w.x - row.x).toFixed(1)} yd across the field, ${row.t.toFixed(2)} s after the whistle`);
      }
    });
  }
});

test("after a score, without a snap: the men who come to him flank him. Nobody's place is between the cameras and him, there is a man on each side of him when two or more come, and nobody is sent outside the field's lines for it", async () => {
  const m = await load();
  const lib = m.captured.parseClips(bytes("mocap.bin"));
  const W = 160 / 3;
  // The cameras look down the field from behind the offense. A man come
  // to the scorer from their side had his place on the line from them to
  // him, and stood in front of him for as long as he was shown: on 61 of
  // 96 scores a man of his side was within 0.6 yd of that line, in front
  // of him, six seconds on. `men`: who is moved from where he lined up
  // ({ id: [x, y] }), the first of them the man with the ball and the
  // rest the men who come to him; `also`: anyone else to be moved.
  // `line(row, he)`: how far across the field from the cameras' line to
  // him a man is, if he is nearer them than he is (9 if he isn't).
  const down = (row, he) => (row.y < he.y - 0.3 ? Math.abs(row.x - he.x) : 9);
  const apart = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const scene = (name, how, men, check, also = {}) => {
    const ids = Object.keys(men);
    const state = scoredPlay(m, how, ids[0], { ...men, ...also });
    const track = drawnScore(m, lib, state, 6);
    const rows = (id) => track.get(id);
    const [he, ...ends] = ids.map((id) => rows(id)[360]);
    const others = ids.slice(1);
    // They come to him, and have the room they had.
    others.forEach((id, i) => assert.ok(apart(ends[i], he) < 3.2 && apart(ends[i], he) >= 1.5, `${name}: ${id} ends ${apart(ends[i], he).toFixed(2)} yd from him`));
    others.forEach((a, i) => others.forEach((b, j) => i < j && assert.ok(apart(ends[i], ends[j]) >= 1.5, `${name}: ${a} and ${b} end ${apart(ends[i], ends[j]).toFixed(2)} yd apart`)));
    // Nobody stands in front of him: 0.9 yd or more across the field
    // from the line, and from a second and a half on nobody is within
    // 0.6 yd of it for as long as a second (a man going round the front
    // of him to the far side passes it).
    others.forEach((id, i) => assert.ok(down(ends[i], he) >= 0.9, `${name}: ${id} ends ${down(ends[i], he).toFixed(2)} yd across the field from the cameras' line to him, in front of him`));
    let hidden = 0;
    for (let i = 90; i <= 360; i++) if (others.some((id) => apart(rows(id)[i], rows(ids[0])[i]) < 4.5 && down(rows(id)[i], rows(ids[0])[i]) < 0.6)) hidden++;
    assert.ok(hidden < 60, `${name}: a man is in front of him, within 0.6 yd of the cameras' line, for ${(hidden / 60).toFixed(2)} s`);
    // And on the way nobody comes nearer him than a yard and a half.
    let near = 9;
    for (let i = 0; i <= 360; i++) for (const id of others) near = Math.min(near, apart(rows(id)[i], rows(ids[0])[i]));
    assert.ok(near >= 1.5, `${name}: the nearest any of them comes to him is ${near.toFixed(2)} yd`);
    if (check) check({ state, he, ends, others, rows });
    return { he, ends };
  };
  const bothSides = (name) => ({ he, ends }) => assert.ok(ends.some((e) => e.x < he.x) && ends.some((e) => e.x > he.x), `${name}: they end ${ends.map((e) => (e.x - he.x).toFixed(2)).join(" and ")} yd across the field from him`);

  // One man, come from straight down the field: he stood on the line.
  scene("one man from the cameras' side", "complete", { o_X: [30, 100], o_Z: [30.3, 94] });
  // Three from down the field: the middle one stood on it.
  scene("three men from the cameras' side", "complete", { o_X: [30, 100], o_Z: [27.5, 94], o_Y: [30, 93], o_H: [32.5, 94] }, bothSides("three men from the cameras' side"));
  // Two from one sideline: both stood on that side of him, the nearer
  // 0.8 yd across from him. Now one goes round the front of him.
  scene("two men from one sideline", "complete", { o_X: [40, 100], o_Z: [28, 102], o_Y: [29, 97] }, bothSides("two men from one sideline"));
  // The defense, after an interception: the same.
  scene("three men to a man who took it away", "int", { d_FS: [30, 60], d_SS: [27.5, 54], d_NB: [30, 53], d_MIKE: [32.5, 54] }, bothSides("three men to a man who took it away"));
  // Hard by a sideline there is no far side of him to go to: both stay
  // on the field's side of him, inside its lines, and clear of the line.
  scene("two men to a scorer a yard from the sideline", "complete", { o_X: [W - 1, 100], o_Z: [W - 9, 97], o_Y: [W - 8, 102] }, ({ ends }) => ends.forEach((e) => assert.ok(e.x < W - 0.3, `a yard from the sideline: a man ends ${(e.x - W).toFixed(2)} yd past it`)));
  // After a touchdown the quarterback is looking too, from where he
  // stands: the line from him is kept clear as well. (Here it is a
  // quarter of the way round from straight down the field, and the man
  // comes along it.)
  scene(
    "one man from where the quarterback is",
    "complete",
    { o_X: [46, 100], o_Z: [43, 95] },
    ({ state, he, ends }) => {
      const q = state.qb;
      const [ux, uy] = [he.x - q.x, he.y - q.y];
      const off = Math.abs(ux * (ends[0].y - q.y) - uy * (ends[0].x - q.x)) / Math.hypot(ux, uy);
      assert.ok(off >= 0.9, `one man from where the quarterback is: he ends ${off.toFixed(2)} yd across from the quarterback's line to the scorer`);
    },
    { o_QB: [22, 60] },
  );
});

test("after his own touchdown, without a snap, from his helmet: nobody of the other side stays in his face. A man who pulled up in front of him steps out by the side he is on and walks off, a man running on at him turns aside, a man whose way off crosses him goes round, and his own side still come to him; from another camera they go as they did", async () => {
  const m = await load();
  const lib = m.captured.parseClips(bytes("mocap.bin"));
  const apart = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const angleBetween = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b));
  const BERTH = 1.5;
  // He has run it in and stands a yard into the end zone, his ten a few
  // yards behind him. Of the other side: the WILL has pulled up a yard
  // straight in front of him; the nickel is at his right elbow, going his
  // way; the left corner is running on at him from four yards deep; the
  // free safety stands two and a half yards off, in where his teammates
  // will stand, with him on the straight way to its own sideline (0.8 yd
  // from it); the Mike is beside him, three yards off.
  const men = {
    o_QB: [30, 101, 0, 8], o_LT: [27, 95], o_LG: [28.5, 95], o_C: [30, 95], o_RG: [31.5, 95], o_RT: [33, 95], o_Y: [34.5, 95.5], o_X: [24, 93], o_Z: [36, 93], o_H: [25.5, 95.5], o_RB: [30, 93],
    d_WILL: [30.15, 102.1], d_NB: [30.65, 101.05, 0, 2.5], d_LCB: [29.4, 105, 0.6, -5.5], d_FS: [28.6, 102.9], d_MIKE: [33, 100.5],
  };
  const other = Object.keys(men).filter((id) => id.startsWith("d_"));
  const drawn = (eyes) => {
    const state = scoredPlay(m, "scramble", "o_QB", men);
    return drawnScore(m, lib, state, 7, eyes ? { eyes } : {});
  };
  const track = drawn("o_QB");
  const he = track.get("o_QB");
  const off = (id, i) => apart(track.get(id)[i], he[i]);
  const bearing = (id, i) => Math.atan2(track.get(id)[i].y - he[i].y, track.get(id)[i].x - he[i].x);
  if (process.env.DIAG) for (const id of other) console.log(id, track.get(id).filter((r, i) => i % 12 === 0 && i <= 300).map((r, i) => `${off(id, i * 12).toFixed(2)}/${r.speed.toFixed(1)}${r.kind === "dejected" ? "d" : ""}`).join(" "));
  // He is where the simulation has him throughout.
  assert.ok(apart(he[0], he[420]) < 1e-6);
  // From a second and a quarter after the whistle nobody of the other side
  // is inside the berth, and nobody comes back into it.
  for (const id of [...track.keys()].filter((x) => x.startsWith("d_")))
    for (let i = 75; i <= 420; i++) assert.ok(off(id, i) >= BERTH - 0.03, `${id} is ${off(id, i).toFixed(2)} yd from him ${(i / 60).toFixed(2)} s after the whistle`);
  // The man in front of him doesn't stand there. He is moving within
  // half a second and out within 1.1 s, and he goes out by the side he
  // is on: not across him.
  const will = track.get("d_WILL");
  assert.ok(off("d_WILL", 0) < 1.2);
  assert.ok(will[30].speed > 0.3, `half a second after the whistle the man in front of him is going ${will[30].speed.toFixed(2)} yd/s`);
  const outAt = will.findIndex((r, i) => off("d_WILL", i) >= BERTH);
  assert.ok(outAt > 0 && outAt <= 66, `the man in front of him is out of the berth ${(outAt / 60).toFixed(2)} s after the whistle`);
  for (let i = 0; i <= outAt; i++) assert.ok(Math.abs(angleBetween(bearing("d_WILL", i), bearing("d_WILL", 0))) < 0.8, `${(i / 60).toFixed(2)} s after the whistle he is ${angleBetween(bearing("d_WILL", i), bearing("d_WILL", 0)).toFixed(2)} rad round him from where he was`);
  // The man at his elbow is out by a second and a quarter.
  const nbOut = track.get("d_NB").findIndex((r, i) => i > 6 && off("d_NB", i) >= BERTH);
  assert.ok(nbOut > 0 && nbOut <= 75, `the man at his elbow is out of the berth ${(nbOut / 60).toFixed(2)} s after the whistle`);
  // The man running on at him never comes into it, and the man whose way
  // off crossed him goes by outside it and gets off.
  for (const id of ["d_LCB", "d_FS"]) {
    const least = Math.min(...track.get(id).map((r, i) => off(id, i)));
    assert.ok(least >= BERTH - 0.03, `${id} comes ${least.toFixed(2)} yd from him`);
  }
  assert.ok(track.get("d_FS")[420].y < he[420].y - 2 && off("d_FS", 420) > 5, `the free safety ends ${off("d_FS", 420).toFixed(1)} yd from him`);
  // Every one of them gets off: none is still by him at the end.
  for (const id of other) assert.ok(off(id, 420) > 4, `${id} ends ${off(id, 420).toFixed(2)} yd from him`);
  // His own side still come to him, as they did: all ten within three
  // yards of him, none nearer than two on the way.
  for (const id of Object.keys(men).filter((x) => x.startsWith("o_") && x !== "o_QB")) {
    assert.ok(off(id, 420) < 3, `${id} ends ${off(id, 420).toFixed(2)} yd from him`);
    const least = Math.min(...track.get(id).map((r, i) => off(id, i)));
    assert.ok(least >= 2, `${id} comes ${least.toFixed(2)} yd from him`);
  }

  // From any other camera nothing is asked of them. The same men, with
  // the camera in the free safety's helmet: the man in front of him still
  // goes off by him, inside what would be the berth.
  {
    const far = drawn("d_FS");
    const him = far.get("o_QB");
    const least = Math.min(...far.get("d_WILL").map((r, i) => (i >= 45 && r.speed > 0.6 ? apart(r, him[i]) : 9)));
    if (process.env.DIAG) console.log("from another camera the WILL goes by at", least.toFixed(2));
    assert.ok(least < BERTH - 0.2, `from another camera the man in front of him goes by ${least.toFixed(2)} yd from him`);
  }
});

test("the player the camera is in gets up once he is alone: slowly, his head level and downfield before his eyes are a yard up, and nothing on the lens", async () => {
  const m = await load();
  const tools = eyeTools(m);
  const { whoFalls } = m.motion;
  const { SLOW_RISE } = m.captured;
  const seen = { sacks: 0, runs: 0, rose: 0, ticks: 0, step: 0, starts: [], level: 0, turns: 0 };
  const smooth = (x) => {
    const t = Math.max(0, Math.min(1, x));
    return t * t * (3 - 2 * t);
  };
  const turn = (a, b) => Math.atan2(Math.sin(b - a), Math.cos(b - a));
  // Sacks (he holds the ball until they get him), a run that ends in a
  // tackle and one that ends in a slide.
  const cases = [
    { n: 0, formation: "gunTrips", concept: "stick", coverage: "cover1", run: false },
    { n: 1, formation: "gunTrey", concept: "verts", coverage: "cover3", run: false },
    { n: 2, formation: "gunTrips", concept: "flood", coverage: "cover3", run: false },
    { n: 3, formation: "gunTrey", concept: "smash", coverage: "cover1", run: false },
    { n: 4, formation: "gunTrips", concept: "stick", coverage: "cover1", run: false },
    { n: 5, formation: "gunTrey", concept: "verts", coverage: "cover3", run: false },
    { n: 6, formation: "gunTrips", concept: "flood", coverage: "cover3", run: false },
    { n: 7, formation: "gunTrey", concept: "smash", coverage: "cover1", run: false },
    { n: 2, formation: "gunTrips", concept: "verts", coverage: "cover2", run: true, slideAt: null },
    { n: 2, formation: "gunTrips", concept: "stick", coverage: "cover1", run: true, slideAt: 4 },
  ];
  for (const c of cases) {
    const state = m.engine.createSnap({ ...snapSetup(m), seed: 1 + c.n, los: 35, formation: c.formation, concept: c.concept, kill: "stick", coverage: c.coverage, auto: !c.run, scramble: c.run });
    // First person's view after the whistle, as its view.js has it (at
    // f51145e): it stays where it was looking, and once his eyes are under
    // 1.35 yd (fully by 0.9) it tips and turns with his head: tipped half a
    // radian at most, and not turning while his head is tipped much
    // further. A head more than a quarter turn round from the view is
    // taken for one tipped past straight up. Returns [yaw, pitch].
    const view = { yaw: Math.PI / 2, pitch: -0.07 };
    const firstPerson = (eye, look) => {
      const k = smooth((1.35 - eye[2]) / 0.45);
      let [yaw, pitch] = [view.yaw, view.pitch];
      if (k > 0) {
        const flat = Math.hypot(look[0], look[1]);
        const up = Math.atan2(look[2], flat);
        let [hy, hp] = [view.yaw, up];
        if (flat > 0.1) {
          const at = Math.atan2(look[1], look[0]);
          const over = Math.abs(turn(view.yaw, at)) > Math.PI / 2;
          hy = view.yaw + (over ? turn(view.yaw, at + Math.PI) : turn(view.yaw, at));
          hp = over ? Math.sign(up || 1) * Math.PI - up : up;
        }
        yaw += (hy - yaw) * k * (1 - smooth((Math.abs(hp) - 0.5) / 0.3));
        pitch += (Math.max(-0.5, Math.min(0.5, hp)) - pitch) * k;
      }
      view.yaw += turn(view.yaw, yaw) * (1 - Math.exp(-8 / 60));
      view.pitch += (pitch - view.pitch) * (1 - Math.exp(-8 / 60));
      return [view.yaw, view.pitch];
    };
    // After the whistle, each tick: what he is made of, and how near the
    // nearest other man's hips are to his eyes over the ground.
    const shots = [];
    const { frame, rows } = watchFromHisEyes(m, tools, state, true, (list, ctx, captured) => {
      if (ctx.deadFor === undefined) return;
      const q = list.find((it) => it.p === state.qb);
      const eye = rows[rows.length - 1].eye;
      let near = Infinity;
      let who = "";
      for (const it of list) if (it !== q && Math.hypot(it.J.pelvis[0] - eye[0], it.J.pelvis[1] - eye[1]) < near) [near, who] = [Math.hypot(it.J.pelvis[0] - eye[0], it.J.pelvis[1] - eye[1]), it.p.id];
      // (Which way his body faces: a quarter turn from the line of his
      // shoulders.)
      shots.push({ t: ctx.deadFor, made: captured.made(state.qb.id), near, who, eye: [...eye], look: [...rows[rows.length - 1].look], body: Math.atan2(q.J.right[0], -q.J.right[1]), view: firstPerson(eye, rows[rows.length - 1].look) });
    });
    frame({ state, snap: true });
    m.engine.command(state, { type: "snap" });
    if (c.run) runWithIt(m, state, c.n % 2 ? 1 : -1, c.slideAt, frame, 2.8);
    for (let i = 0; i < 1500 && state.phase !== "dead"; i++) {
      m.engine.step(state);
      if (state.phase !== "dead") frame({ state, snap: false });
    }
    const r = state.result;
    if (r.oob || r.td || (r.kind !== "sack" && r.kind !== "scramble")) continue;
    seen[c.run ? "runs" : "sacks"]++;
    const fallers = whoFalls(state);
    const before = rows.length;
    // Until he has been on his feet two seconds: twenty seconds at most,
    // which is long enough for the men round him to have gone.
    for (let i = 0, up = 0; i <= 1200 && up < 120; i++) {
      frame({ state, snap: false, fallers, deadFor: i / 60 });
      if (i > 60 && rows[rows.length - 1].eye[2] > 1.45) up++;
    }
    // Nothing is ever on the lens, down or on the way up, and his eyes
    // never jump.
    for (let i = before; i < rows.length; i++) {
      seen.ticks++;
      assert.ok(!rows[i].inside, `case ${c.n}${c.run ? " (run)" : ""}, ${((i - before) / 60).toFixed(2)} s after the whistle: the lens is in ${rows[i].inside && rows[i].inside.id}'s ${rows[i].inside && rows[i].inside.name}`);
    }
    const start = shots.findIndex((shot) => shot.made === "up" || shot.made === "sitUp");
    assert.ok(start > 0, `case ${c.n}${c.run ? " (run)" : ""}: he never gets up (at the end ${shots[shots.length - 1].who} is ${shots[shots.length - 1].near.toFixed(1)} yd from his eyes)`);
    seen.rose++;
    seen.starts.push(+shots[start].t.toFixed(1));
    // Not before the men round him have gone, and not straight away.
    assert.ok(shots[start].t > SLOW_RISE.after, `he starts up ${shots[start].t.toFixed(2)} s after the whistle`);
    assert.ok(shots[start - 1].near > SLOW_RISE.room - 0.1, `he starts up with a man ${shots[start - 1].near.toFixed(2)} yd from his eyes`);
    // Until then he is on the ground.
    for (const shot of shots.slice(60, start)) assert.ok(shot.eye[2] < 0.65, `${shot.t.toFixed(2)} s after the whistle, before he starts up, his eyes are ${shot.eye[2].toFixed(2)} yd up`);
    // He takes his time: three seconds at least, with his eyes never
    // faster than a yard and a half a second, and never jumping.
    const stood = shots.findIndex((shot, i) => i > start && shot.eye[2] > 1.45);
    assert.ok(stood > 0, `case ${c.n}: his eyes get to ${Math.max(...shots.slice(start).map((shot) => shot.eye[2])).toFixed(2)} yd`);
    assert.ok(shots[stood].t - shots[start].t > 2.2, `he is up in ${(shots[stood].t - shots[start].t).toFixed(2)} s`);
    for (let i = start + 1; i < shots.length; i++) {
      const step = dist(shots[i].eye, shots[i - 1].eye);
      seen.step = Math.max(seen.step, step);
      assert.ok(step < 0.05, `case ${c.n}${c.run ? " (run)" : ""}, ${shots[i].t.toFixed(2)} s: his eyes go ${step.toFixed(3)} yd in a tick getting up`);
      // From a yard up (0.9: where first person's view stops following
      // his head) his head is level and faces downfield.
      if (shots[i].eye[2] >= 0.9) {
        const look = shots[i].look;
        const tip = Math.abs(Math.atan2(look[2], Math.hypot(look[0], look[1])));
        const off = Math.abs(Math.atan2(look[0], look[1]));
        seen.level++;
        assert.ok(tip < 0.1 && off < 0.1, `case ${c.n}${c.run ? " (run)" : ""}, ${shots[i].t.toFixed(2)} s, eyes ${shots[i].eye[2].toFixed(2)} yd up: his head is tipped ${tip.toFixed(2)} radians and ${off.toFixed(2)} off downfield`);
      }
      // And first person's view, which follows his head while he is down,
      // never spins: it turns no faster than a head does, and ends level
      // and downfield.
      const turned = Math.abs(Math.atan2(Math.sin(shots[i].view[0] - shots[i - 1].view[0]), Math.cos(shots[i].view[0] - shots[i - 1].view[0])));
      seen.turns = Math.max(seen.turns, turned);
      assert.ok(turned < 2.4 / 60, `case ${c.n}${c.run ? " (run)" : ""}, ${shots[i].t.toFixed(2)} s: first person's view turns ${(turned * 60).toFixed(1)} radians a second`);
    }
    // And on his feet he stays, facing downfield, body and head.
    for (const shot of shots.slice(stood)) assert.ok(shot.eye[2] > 1.4, `${shot.t.toFixed(2)} s: his eyes are back down at ${shot.eye[2].toFixed(2)} yd`);
    const end = shots[shots.length - 1];
    const faces = [Math.abs(Math.atan2(Math.cos(end.body), Math.sin(end.body))), Math.abs(Math.atan2(end.look[0], end.look[1]))];
    assert.ok(faces[0] < 0.2 && faces[1] < 0.1, `case ${c.n}${c.run ? " (run)" : ""}: on his feet his body is ${faces[0].toFixed(2)} radians off downfield and his head ${faces[1].toFixed(2)}`);
    const off = Math.abs(Math.atan2(Math.cos(end.view[0]), Math.sin(end.view[0])));
    assert.ok(off < 0.1 && Math.abs(end.view[1]) < 0.1, `case ${c.n}${c.run ? " (run)" : ""}: first person's view ends ${off.toFixed(2)} radians off downfield and tipped ${end.view[1].toFixed(2)}`);
  }
  assert.ok(seen.sacks >= 5 && seen.runs === 2 && seen.rose === seen.sacks + seen.runs && seen.ticks > 5000, JSON.stringify(seen));
});

test("men standing on one spot are eased apart at a man's speed, and the man the camera is in is left where he is", async () => {
  const m = await load();
  const { separate, createApart } = m.motion;
  const man = (id, pos, x, y, extra = {}) => ({ p: { id, pos, down: 0 }, x, y, ...extra });
  // A rusher and a quarterback half a yard apart: drawn, each gives half
  // the room two bodies need (0.76 yd with a lineman).
  let list = [man("qb", "QB", 20, 30), man("dt", "DL", 20, 30.5)];
  separate(list, 1);
  assert.ok(Math.abs(list[1].y - list[0].y - 0.76) < 1e-9 && Math.abs(list[0].y - 29.87) < 1e-9);
  // From a camera in the quarterback's eyes he stays put and the rusher
  // gives all of it.
  list = [man("qb", "QB", 20, 30, { fixed: true }), man("dt", "DL", 20, 30.5)];
  separate(list, 1);
  assert.deepEqual([list[0].x, list[0].y], [20, 30]);
  assert.ok(Math.abs(list[1].y - 30.76) < 1e-9);
  list = [man("dt", "DL", 20, 30.5), man("qb", "QB", 20, 30, { fixed: true })];
  separate(list, 1);
  assert.deepEqual([list[1].x, list[1].y], [20, 30]);
  assert.ok(Math.abs(list[0].y - 30.76) < 1e-9);

  // Over time. A man first drawn already on top of another is where he
  // should be at once; one who arrives is eased off at two yards a second,
  // and eased back at that when the other man is gone.
  const apart = createApart();
  const at = (y) => {
    const l = [man("qb", "QB", 20, 30), man("dt", "DL", 20, y)];
    return l;
  };
  list = at(30.5);
  apart.update(list, 1, 1 / 60, false);
  assert.ok(Math.abs(list[1].y - list[0].y - 0.76) < 1e-9);
  // (He steps a third of a yard nearer in one tick: a blocker getting up
  // under him did as much.)
  let was = list[0].y;
  for (let i = 0; i < 12; i++) {
    list = at(30.2);
    apart.update(list, 1, 1 / 60, false);
    assert.ok(Math.abs(list[0].y - was) < 2 / 60 + 1e-9, `the quarterback is moved ${Math.abs(list[0].y - was).toFixed(3)} yd in a tick`);
    was = list[0].y;
  }
  assert.ok(Math.abs(list[1].y - list[0].y - 0.76) < 1e-6, `${(list[1].y - list[0].y).toFixed(2)} yd apart after a fifth of a second`);
  // The rusher is knocked down (the simulation stops counting him): the
  // quarterback comes back to his spot at the same speed, not in one tick.
  list = at(30.2);
  list[1].p.down = 0.5;
  apart.update(list, 1, 1 / 60, false);
  assert.ok(Math.abs(list[0].y - was) < 2 / 60 + 1e-9 && list[0].y > was);
  // Before the snap nobody is eased apart, and a cut is a cut.
  list = at(30.2);
  apart.update(list, 1, 1 / 60, true, false);
  assert.deepEqual([list[0].y, list[1].y], [30, 30.2]);
  list = at(30.2);
  apart.update(list, 1, 1 / 60, true);
  assert.ok(Math.abs(list[1].y - list[0].y - 0.76) < 1e-9);
});

// A rusher who beats his man, for the players tests below. No play is
// run. A quarterback, a rusher and the blocker he is locked
// up with are put by hand as the simulation has them: the blocker 0.95
// yd from the rusher, square between him and the quarterback. Then the
// rusher wins, as the simulation's rush does it: he is free, his blocker
// is stopped for a quarter of a second, and he goes straight at the
// quarterback, which is through the blocker. Wired as the scene wires
// them. `from`: how far from the quarterback, `wide`: how far to one side
// of him, `other`: a lineman with nobody on him, that far [across, up]
// from the blocker (as the simulation has a spare lineman, he helps on
// any rusher, or, `only`, on those of the quarterback's count), `beats`:
// false for a rusher who comes free with
// nobody ever on him, `letGo`: his blocker lets him go as the ball is
// thrown (he has not won), `floored`: the blocker is knocked down with
// his man still on him, `replay`: a replay that isn't told which moment
// it is showing, `every`: a page that draws one frame in that many,
// `live`: false for a play nobody draws live, `tape`: the teach tape,
// run after the play from that step on (the rows are the tape's),
// `moving`: the blocker backing up in his set at a yard a second, his
// man with him, until the rusher wins, and after his quarter second
// going after him (gathering to 3 yd/s), as the simulation has him.
function shedPlay(m, lib, { from = 6, wide = 0, edge = false, beats = true, letGo = false, floored = false, replay = false, other = null, only = null, secs = 1.4, every = 1, live = true, tape = null, moving = false } = {}) {
  const off = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
  const state = m.engine.createSnap({ ...snapSetup(m), seed: 3, los: 35, concept: "verts", kill: "stick", auto: true });
  m.engine.command(state, { type: "snap" });
  m.engine.step(state);
  const q = state.qb;
  const r = state.rushers.find((d) => d.pos === "DL" && d.rush.blockerId);
  const b = state.byId[r.rush.blockerId];
  const n = state.offense.find((o) => o.pos === "OL" && o !== b);
  const mine = new Set([q, r, b, ...(other ? [n] : [])]);
  for (const p of [...state.offense, ...state.defense]) if (!mine.has(p)) p.x += 60;
  [q.vx, q.vy] = [0, 0];
  const far = Math.hypot(wide, from);
  // (Locked up for half a second of the two he needs.)
  Object.assign(r.rush, { edge, phase: "engaged", engagedT: 0.5, winT: 2 });
  [r.x, r.y, r.vx, r.vy] = [q.x + wide, q.y + from, 0, 0];
  [b.x, b.y, b.vx, b.vy] = [r.x - (wide / far) * 0.95, r.y - (from / far) * 0.95, 0, 0];
  b.block = { rusherId: r.id, engaged: true };
  if (other) {
    [n.x, n.y, n.vx, n.vy] = [b.x + other[0], b.y + other[1], 0, 0];
    n.block = { rusherId: null, help: true, ...(only ? { only: new Set(only) } : {}) };
  }
  const wire = () => ({ motion: m.motion.createMotion(), captured: m.captured.createCaptured(lib), apart: m.motion.createApart(), now: 0, rows: [] });
  const draw = (W, ctx, i, dt) => {
    const list = [...mine].map((p) => ({ p, pose: W.motion.pose(p, ctx, W.now, null), x: p.x, y: p.y, v: null }));
    W.apart.update(list, 1, dt, !!ctx.snap, true);
    for (const it of list) it.J = W.captured.joints(it, ctx, W.now, 1);
    W.now += dt;
    if (i < 0) return;
    const [R, B, N] = [r, b, n].map((p) => list.find((it) => it.p === p));
    const d = Math.hypot(q.x - r.x, q.y - r.y);
    const [ux, uy] = [(q.x - r.x) / d, (q.y - r.y) / d];
    const was = W.rows[W.rows.length - 1];
    W.rows.push({
      t: i / 60, d,
      // (Where he is drawn against where he is: across his way to the
      // quarterback, along it, and how much nearer the quarterback.)
      side: -(R.x - r.x) * uy + (R.y - r.y) * ux, along: (R.x - r.x) * ux + (R.y - r.y) * uy, nearer: d - Math.hypot(q.x - R.x, q.y - R.y), out: (R.x - r.x) * Math.sign(r.x - state.ballX),
      gives: -(B.x - b.x) * uy + (B.y - b.y) * ux, apart: Math.hypot(B.x - R.x, B.y - R.y), is: Math.hypot(b.x - r.x, b.y - r.y),
      kind: B.pose.kind, head: B.J.head[2] / B.J.k, faces: off(B.pose.face ?? b.facing, Math.atan2(R.y - B.y, R.x - B.x)), twist: R.pose.twist || 0,
      freed: R.pose.freed || null, beaten: B.pose.beaten || null, r: r.id, b: b.id,
      // (The blocker's feet: where each ankle is and how high, as a share
      // of his size; how fast each went over the turf since the last
      // frame; which way he faces and how far he turned in the frame.)
      feet: B.J.legs.map((L) => [L.ankle[0], L.ankle[1], L.ankle[2] / B.J.k]), goes: B.J.legs.map((L, k) => (was ? Math.hypot(L.ankle[0] - was.feet[k][0], L.ankle[1] - was.feet[k][1]) / dt : 0)),
      face: B.pose.face ?? b.facing, turned: was ? off(B.pose.face ?? b.facing, was.face) : 0,
      // (And how far off the rusher his head is: his hips and his look.)
      sees: off((B.pose.face ?? b.facing) + (B.pose.look || 0), Math.atan2(R.y - B.y, R.x - B.x)), hips: [(B.J.legs[0].hip[0] + B.J.legs[1].hip[0]) / 2, (B.J.legs[0].hip[1] + B.J.legs[1].hip[1]) / 2],
      // (Which way his shoulders face; how far his right ankle is to the
      // left of his left one across his hips, yards; how far he is drawn
      // off where he is.)
      chest: Math.atan2(B.J.arms[1].sh[1] - B.J.arms[0].sh[1], B.J.arms[1].sh[0] - B.J.arms[0].sh[0]) + Math.PI / 2,
      cross: (() => { const [h0, h1] = [B.J.legs[0].hip, B.J.legs[1].hip]; const a = Math.atan2(h1[1] - h0[1], h1[0] - h0[0]) + Math.PI / 2; const lft = (v) => -Math.sin(a) * v[0] + Math.cos(a) * v[1]; return lft(B.J.legs[1].ankle) - lft(B.J.legs[0].ankle); })(),
      drawn: [B.x - b.x, B.y - b.y], away: B.pose.gives || null,
      beside: N ? { faces: off(N.pose.face ?? n.facing, Math.atan2(R.y - N.y, R.x - N.x)), face: N.pose.face ?? n.facing, sees: off((N.pose.face ?? n.facing) + (N.pose.look || 0), Math.atan2(R.y - N.y, R.x - N.x)) } : null,
    });
  };
  const frames = [];
  const seen = wire();
  for (let i = -30; i < secs * 60; i++) {
    if (i === 0 && floored) b.down = 0.25;
    else if (i === 0 && letGo) [r.rush.phase, b.block.engaged] = ["free", false];
    else if (i === 0 && beats) [r.rush.phase, r.rush.engagedT, b.block.engaged, b.down] = ["free", r.rush.winT, false, 0.25];
    else if (i === 0) [r.rush.phase, r.rush.blockerId, b.block] = ["free", null, { rusherId: null, engaged: false }];
    if (moving) {
      const [e, d] = [Math.hypot(q.x - b.x, q.y - b.y), Math.hypot(r.x - b.x, r.y - b.y)];
      const sp = Math.min(3, Math.hypot(b.vx, b.vy) + 6 / 60);
      [b.vx, b.vy] = i < 0 ? [(q.x - b.x) / e, (q.y - b.y) / e] : b.down > 0 || d < 0.3 ? [0, 0] : [((r.x - b.x) / d) * sp, ((r.y - b.y) / d) * sp];
      if (i < 0) [r.x, r.y] = [r.x + b.vx / 60, r.y + b.vy / 60];
      [b.x, b.y] = [b.x + b.vx / 60, b.y + b.vy / 60];
    }
    if (i > 0) {
      state.t += 1 / 60;
      b.down = Math.max(0, (b.down || 0) - 1 / 60);
      const d = Math.hypot(q.x - r.x, q.y - r.y);
      const sp = floored ? 0 : Math.min(5, 1.6 + 9 * (i / 60));
      [r.vx, r.vy] = d > 0.7 ? [((q.x - r.x) / d) * sp, ((q.y - r.y) / d) * sp] : [0, 0];
      [r.x, r.y] = [r.x + r.vx / 60, r.y + r.vy / 60];
    }
    // (What the game's tape keeps of a step: where each man is, how
    // fast, and how long he is still on the ground.)
    frames.push({ i, t: state.t, r: [r.x, r.y, r.vx, r.vy], down: b.down || 0 });
    if (live && (i + 30) % every === 0) draw(seen, { state, snap: i === -30, replay }, i, every / 60);
  }
  if (tape === null) return seen.rows;
  // The teach tape: the men put back where they were at each step, and
  // the picture handed that moment of the finished play.
  const taped = wire();
  for (const f of frames) {
    if (f.i < tape) continue;
    [r.x, r.y, r.vx, r.vy] = f.r;
    b.down = f.down;
    draw(taped, { state: m.motion.momentOf(state, { step: Math.round(f.t * 60) - 1, fraction: 0, phase: "live" }), snap: !taped.now, replay: true }, f.i, 1 / 60);
  }
  return taped.rows;
}

test("a rusher who beats his man, without a snap: he goes by one shoulder and the blocker turns with him on his feet, stepping round; he is drawn to one side, never nearer the quarterback than he is, back where he is once he is past, and on his spot when he gets to the quarterback; the linemen beside them turn to him; the teach tape shows it as it was drawn live; a lineman with nobody on him turns to a rusher nobody had whom he helps on; and with nobody beaten, by a rusher he doesn't help on, and on a replay that is not told its moment, they are drawn as they were", async () => {
  const m = await load();
  const lib = m.captured.parseClips(bytes("mocap.bin"));
  const off = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
  const shed = (o) => shedPlay(m, lib, o);
  const most = (rows, f) => Math.max(...rows.map(f));
  const least = (rows, f) => Math.min(...rows.map(f));

  // An inside man, six yards from the quarterback.
  let rows = shed();
  // (The simulation has him go through the blocker: middle to middle they
  // come within a tenth of a yard.)
  assert.ok(least(rows, (w) => w.is) < 0.1);
  // The blocker stays on his feet in his set: he was folded at the waist
  // on the falling take for the quarter second, his head a yard up.
  assert.ok(rows.every((w) => w.kind === "block"), `the beaten blocker is posed ${[...new Set(rows.map((w) => w.kind))].join(", ")}`);
  assert.ok(least(rows, (w) => w.head) > 1.45, `his head comes down to ${least(rows, (w) => w.head).toFixed(2)} of his size up`);
  // The rusher goes by one shoulder: drawn most of half a yard to one side
  // of where he is, no more than half a yard from it, and to that one side.
  const way = Math.sign(rows.reduce((a, w) => (Math.abs(w.side) > Math.abs(a) ? w.side : a), 0)) || 1;
  assert.ok(most(rows, (w) => w.side * way) > 0.35 && most(rows, (w) => Math.hypot(w.side, w.along)) <= 0.5 + 1e-9 && least(rows, (w) => w.side * way) > -1e-9, `he is drawn ${most(rows, (w) => w.side * way).toFixed(2)} yd to one side and ${(-least(rows, (w) => w.side * way)).toFixed(2)} to the other, ${most(rows, (w) => Math.hypot(w.side, w.along)).toFixed(2)} from where he is at the most`);
  // He is never drawn nearer the quarterback than he is: not while he
  // goes by, and not afterwards.
  assert.ok(most(rows, (w) => w.nearer) < 1e-9, `he is drawn ${most(rows, (w) => w.nearer).toFixed(3)} yd nearer the quarterback than he is`);
  // Once he is past his man he is drawn where he is: here inside six
  // tenths of a second, and from then on.
  assert.ok(most(rows.filter((w) => w.t >= 0.6 && w.t <= 1.1), (w) => Math.hypot(w.side, w.along)) < 0.05, `from 0.6 s he is drawn ${most(rows.filter((w) => w.t >= 0.6 && w.t <= 1.1), (w) => Math.hypot(w.side, w.along)).toFixed(2)} yd from where he is`);
  // The blocker gives way to the other side, and the two brush by: their
  // middles were drawn a quarter of a yard apart.
  assert.ok(least(rows, (w) => w.gives * way) < -0.3, `the blocker gives ${(-least(rows, (w) => w.gives * way)).toFixed(2)} yd to the other side`);
  assert.ok(least(rows, (w) => w.apart) > 0.7, `they are drawn ${least(rows, (w) => w.apart).toFixed(2)} yd apart at the nearest`);
  // He turns with the man going by him, as fast as a lineman steps round
  // (five radians a second: this rusher goes by at five yards a second,
  // and gets ahead of him), and stays turned to him, four yards past him
  // and on the quarterback (he turned his back on him once he was a yard
  // and a half past); and the rusher turns his near shoulder through the
  // gap.
  const deg = (a) => ((a * 180) / Math.PI).toFixed(0);
  assert.ok(most(rows, (w) => w.faces) < (75 * Math.PI) / 180 && most(rows.filter((w) => w.t >= 0.8), (w) => w.faces) < (20 * Math.PI) / 180 && most(rows, (w) => w.is) > 4, `the blocker faces ${deg(most(rows, (w) => w.faces))} degrees off him at the most, ${deg(most(rows.filter((w) => w.t >= 0.8), (w) => w.faces))} from 0.8 s`);
  assert.ok(most(rows.slice(1), (w, i) => w.turned) <= 5 / 60 + 1e-9, `he turns ${(most(rows.slice(1), (w) => w.turned) * 60).toFixed(1)} radians a second`);
  // His head and shoulders go onto the man first and his hips come round
  // under them: his head within 15 degrees of him while his hips are more
  // than 30 off, and never more than 30 off him itself. (His head was
  // his hips', a turret following the man round.)
  const turning = rows.filter((w) => w.t >= 0.05 && w.t <= 0.4);
  assert.ok(most(turning, (w) => w.sees) < (15 * Math.PI) / 180 && most(turning, (w) => w.faces) > (30 * Math.PI) / 180 && most(rows, (w) => w.sees) < (30 * Math.PI) / 180, `turning, his head is ${deg(most(turning, (w) => w.sees))} degrees off him at the most and his hips ${deg(most(turning, (w) => w.faces))}; ${deg(most(rows, (w) => w.sees))} at the most in all`);
  // And he steps round: he turns right round (he faced up the field and
  // ends facing his own goal line) with each foot down on one spot of
  // turf between steps, and picked up to step. His feet went round with
  // him as on a turntable, never lifted.
  const round = rows.filter((w) => w.t <= 0.95);
  assert.ok(off(round[round.length - 1].face, round[0].face) > (150 * Math.PI) / 180, `he turns ${deg(off(round[round.length - 1].face, round[0].face))} degrees`);
  for (const i of [0, 1]) {
    const floor = least(round, (w) => w.feet[i][2]);
    const down = round.slice(1).filter((w, n) => w.feet[i][2] < floor + 0.004 && round[n].feet[i][2] < floor + 0.004);
    const slides = down.filter((w) => w.goes[i] > 0.5).length / down.length;
    let steps = 0;
    for (let n = 1; n < round.length; n++) if (round[n].feet[i][2] > floor + 0.03 && round[n - 1].feet[i][2] <= floor + 0.03) steps++;
    assert.ok(steps >= 2 && slides < 0.1 && down.length > 15, `foot ${i} is picked up ${steps} times; down (${down.length} frames) it goes over half a yard a second across the turf on ${Math.round(slides * 100)}% of them`);
  }
  // He opens his hips to the side the man went by: the first foot he picks
  // up once he is beaten is on that side (his left is the first), and it
  // comes down farther back, as he faced when he picked it up, than it
  // was. (The foot his stepping aside left behind went first, on whichever
  // side that was.)
  const opens = (rows) => {
    const turnsLeft = Math.atan2(Math.sin(rows.find((w) => w.t >= 0.3).face - rows[0].face), Math.cos(rows.find((w) => w.t >= 0.3).face - rows[0].face)) > 0;
    const from = 0;
    const floor = least(rows, (w) => Math.min(w.feet[0][2], w.feet[1][2]));
    const up = rows.findIndex((w, n) => n > from && [0, 1].some((i) => w.feet[i][2] > floor + 0.03 && rows[n - 1].feet[i][2] <= floor + 0.03));
    const i = [0, 1].find((i) => rows[up].feet[i][2] > floor + 0.03 && rows[up - 1].feet[i][2] <= floor + 0.03);
    const lands = rows.findIndex((w, n) => n > up && w.feet[i][2] < floor + 0.004);
    const [c, s] = [Math.cos(rows[up].face), Math.sin(rows[up].face)];
    const ahead = (w) => (w.feet[i][0] - w.hips[0]) * c + (w.feet[i][1] - w.hips[1]) * s;
    return { side: i === (turnsLeft ? 0 : 1), back: ahead(rows[up - 1]) - ahead(rows[lands]) };
  };
  const opened = opens(rows);
  assert.ok(opened.side && opened.back > 0.1, `turning, the first foot he picks up is ${opened.side ? "on the side he turns to" : "the other one"} and comes down ${opened.back.toFixed(2)} yd farther back`);
  assert.ok(most(rows, (w) => -w.twist * way) > 0.5 && least(rows, (w) => -w.twist * way) > -0.1, `the rusher's shoulders turn ${most(rows, (w) => -w.twist * way).toFixed(2)}`);
  // (It is kept on the pose for the picture's easing apart: the rusher
  // freed for the rest of the play, the blocker beaten while he goes by.)
  assert.ok(rows.every((w) => w.freed && w.freed.beat === w.b), "the rusher's pose says whom he beat");
  assert.ok(rows.filter((w) => w.t < 1.1).every((w) => w.beaten === w.r) && !rows[rows.length - 1].beaten, "the blocker's pose says who is going by him, and for how long");

  // Which shoulder. An inside man goes by the one away from the nearest
  // other blocker; an edge rusher round the outside, whoever is there.
  for (const across of [-1.2, 1.2]) {
    rows = shed({ other: [across, 0] });
    assert.ok(most(rows, (w) => -w.side * across) > 0.35 && least(rows, (w) => -w.side * across) > -1e-9, `with a lineman ${across} yd across he goes ${most(rows, (w) => -w.side * Math.sign(across)).toFixed(2)} yd away from him and ${most(rows, (w) => w.side * Math.sign(across)).toFixed(2)} toward him`);
    // That lineman, with nobody on him, turns to the man coming free
    // beside him: he stood facing up the field with the rusher going by
    // his shoulder.
    assert.ok(most(rows.filter((w) => w.t >= 0.3 && w.t <= 0.7), (w) => w.beside.faces) < (30 * Math.PI) / 180, `the lineman beside them faces ${((most(rows.filter((w) => w.t >= 0.3 && w.t <= 0.7), (w) => w.beside.faces) * 180) / Math.PI).toFixed(0)} degrees off the free rusher`);
    const opened = opens(rows);
    assert.ok(opened.side && opened.back > 0.1, `with a lineman ${across} yd across, turning, the first foot the beaten man picks up is ${opened.side ? "on the side he turns to" : "the other one"} and comes down ${opened.back.toFixed(2)} yd farther back`);
  }
  // A lineman a little farther off, three yards across: his head goes to
  // the man coming free before his hips turn to him (from four yards; his
  // hips from two and a half). His head was his hips': nobody saw a
  // lineman beside them react until his body did.
  rows = shed({ other: [3.2, 0] });
  const head = rows.findIndex((w) => w.beside.sees < (20 * Math.PI) / 180);
  const hips = rows.findIndex((w) => w.beside.faces < (60 * Math.PI) / 180);
  assert.ok(head >= 0 && (hips < 0 || rows[hips].t - rows[head].t > 0.1), `three yards across, the lineman's head is on the free rusher ${head < 0 ? "never" : `at ${rows[head].t.toFixed(2)} s`}, his hips within 60 degrees of him ${hips < 0 ? "never" : `at ${rows[hips].t.toFixed(2)} s`}`);
  for (const wide of [-4, 4]) {
    for (const other of [null, [Math.sign(wide) * 1.2, 0]]) {
      rows = shed({ wide, edge: true, other });
      assert.ok(most(rows, (w) => w.out) > 0.25 && least(rows, (w) => w.out) > -1e-9, `an edge rusher ${wide} yd wide goes ${most(rows, (w) => w.out).toFixed(2)} yd to the outside`);
      assert.ok(most(rows, (w) => w.nearer) < 1e-9 && most(rows, (w) => Math.hypot(w.side, w.along)) <= 0.5 + 1e-9 && least(rows, (w) => w.apart) > 0.7, `an edge rusher ${wide} yd wide is drawn ${most(rows, (w) => w.nearer).toFixed(3)} yd nearer the quarterback than he is, ${most(rows, (w) => Math.hypot(w.side, w.along)).toFixed(2)} from where he is at the most, and ${least(rows, (w) => w.apart).toFixed(2)} from his blocker at the nearest`);
    }
  }

  // Hard by the quarterback he is not drawn to one side at all (a sack
  // lands when the simulation says); the blocker gives what he can't. And
  // standing on the quarterback with the man he beat on his back, he is
  // still not drawn nearer him: it is the blocker who gives the room.
  rows = shed({ from: 2 });
  // (Until he is on the quarterback himself, whom he gives room as
  // anyone does: two bodies' worth, 0.76 yd.)
  assert.ok(most(rows.filter((w) => w.d <= 1 && w.d > 0.77), (w) => Math.hypot(w.side, w.along)) < 0.02 && most(rows.filter((w) => w.d <= 1), (w) => Math.abs(w.side)) < 0.02, `within a yard of the quarterback he is drawn ${most(rows.filter((w) => w.d <= 1 && w.d > 0.77), (w) => Math.hypot(w.side, w.along)).toFixed(2)} yd from where he is, ${most(rows.filter((w) => w.d <= 1), (w) => Math.abs(w.side)).toFixed(2)} to one side`);
  assert.ok(most(rows, (w) => Math.abs(w.gives)) > 0.6 && least(rows, (w) => w.apart) > 0.7, `the blocker gives ${most(rows, (w) => Math.abs(w.gives)).toFixed(2)} yd; they are drawn ${least(rows, (w) => w.apart).toFixed(2)} apart at the nearest`);
  assert.ok(most(rows, (w) => w.nearer) < 1e-9, `he is drawn ${most(rows, (w) => w.nearer).toFixed(3)} yd nearer the quarterback than he is`);

  // A rusher who comes free with nobody ever on him is not drawn to one
  // side, and nobody is beaten. The lineman beside him, with nobody on
  // him, turns to him, as the simulation slides him to help on him: he
  // stood facing up the field with the rusher going by his shoulder.
  rows = shed({ beats: false, other: [1.2, 0] });
  assert.ok(rows.every((w) => !w.freed && !w.beaten && Math.abs(w.side) < 1e-9));
  assert.ok(most(rows.filter((w) => w.t >= 0.3 && w.t <= 0.7), (w) => w.beside.faces) < (30 * Math.PI) / 180, `the lineman beside a rusher nobody had faces ${((most(rows.filter((w) => w.t >= 0.3 && w.t <= 0.7), (w) => w.beside.faces) * 180) / Math.PI).toFixed(0)} degrees off him`);
  // As they were: with the quarterback's count leaving that rusher out,
  // the simulation doesn't slide him to him, and he faces up the field.
  rows = shed({ beats: false, other: [1.2, 0], only: [] });
  assert.ok(rows.every((w) => !w.freed && !w.beaten && Math.abs(w.side) < 1e-9 && Math.abs(w.beside.face - Math.PI / 2) < 1e-6));
  // A blocker knocked down with his man still on him is on the ground.
  rows = shed({ floored: true });
  assert.ok(rows.filter((w) => w.t > 0 && w.t < 0.2).every((w) => w.kind === "down" && !w.freed && !w.beaten));
  // His blocker letting him go as the ball is thrown: he has not won.
  rows = shed({ letGo: true, other: [1.2, 0] });
  assert.ok(rows.every((w) => !w.freed && !w.beaten && Math.abs(w.side) < 1e-9 && Math.abs(w.beside.face - Math.PI / 2) < 1e-6));
  // A replay that isn't told which moment it is showing.
  rows = shed({ replay: true, other: [1.2, 0] });
  assert.ok(rows.every((w) => !w.freed && !w.beaten && Math.abs(w.side) < 1e-9 && Math.abs(w.beside.face - Math.PI / 2) < 1e-6));

  // The teach tape shows him going by as he was drawn live: the same
  // shoulder at the same moments, the blocker on his feet and giving way.
  // (It showed the rusher through a blocker folded at the waist.)
  const seen = shed({ other: [1.2, 0] });
  const same = (taped, what) => {
    for (const w of taped) {
      const k = Math.round(w.t * 60);
      const l = seen[k];
      // (The tape's clock is the step's number and the play's was added up
      // a sixtieth at a time: what ends on a moment may end a frame apart.)
      const goingBy = [seen[k - 1], l, seen[k + 1]].some((x) => x && x.beaten === w.beaten);
      assert.ok(Math.abs(w.side - l.side) < 0.02 && Math.abs(w.along - l.along) < 0.02 && Math.abs(w.gives - l.gives) < 0.02 && w.kind === l.kind && goingBy && !!w.freed === !!l.freed, `${what}, ${w.t.toFixed(2)} s after he wins: he is drawn ${w.side.toFixed(2)} yd to one side (${l.side.toFixed(2)} live), the blocker ${w.gives.toFixed(2)} (${l.gives.toFixed(2)}) and posed ${w.kind} (${l.kind})`);
    }
    assert.ok(taped.length > 20 && most(taped, (w) => Math.abs(w.side)) > 0.35 && least(taped.filter((w) => w.t < 0.6), (w) => w.apart) > 0.7, `${what}: he is drawn ${most(taped, (w) => Math.abs(w.side)).toFixed(2)} yd to one side`);
  };
  same(shed({ other: [1.2, 0], tape: -30 }), "on the tape");
  // Picked up a fifth of a second after he won (a tape scrubbed to there):
  // he is by that shoulder from its first frame.
  same(shed({ other: [1.2, 0], tape: 12 }), "on a tape picked up after he won");
  // And a play nobody drew live (the 2D look, then the tape in this one):
  // the tape puts back how long the blocker is stopped at each step, and
  // the shed is found from that.
  same(shed({ other: [1.2, 0], live: false, tape: -30 }), "on the tape of a play not drawn live");

  // A page drawing two or three frames a second never draws one inside the
  // blocker's quarter second. The simulation's own count says he won: on
  // the first frame after it he is by the shoulder, the blocker on his
  // feet. (He was drawn the old way all the way through.) A rusher let go
  // as the ball is thrown is not taken for one who won.
  rows = shed({ every: 24 });
  const late = rows.find((w) => w.t > 0.25);
  assert.ok(late.t < 0.35 && Math.abs(late.side) > 0.3 && late.apart > 0.7 && late.kind === "block" && late.freed, `on a slow page, ${late.t.toFixed(2)} s after he wins he is drawn ${late.side.toFixed(2)} yd to one side and ${late.apart.toFixed(2)} from his blocker, who is posed ${late.kind}`);
  assert.ok(shed({ every: 24, letGo: true }).every((w) => !w.freed && !w.beaten && Math.abs(w.side) < 1e-9));

  // The easing apart, by itself. Between a rusher and the man he has
  // beaten the blocker gives all the room: brushing by while he goes by
  // (0.95 yd), as two linemen stand (0.9) afterwards.
  const man = (id, x, y, pose) => ({ p: { id, pos: id === "r" || id === "e" ? "DL" : id === "q" ? "QB" : "OL", down: id === "b" ? 0.2 : 0 }, x, y, pose });
  for (const [by, room] of [[[0, 0], 0.95], [null, 0.9]]) {
    const list = [man("b", 20, 30, { beaten: "r" }), man("r", 20, 30.3, { freed: { beat: "b", to: [0, -1], by, yields: 1 } })];
    m.motion.separate(list, 1);
    assert.ok(Math.abs(list[1].y - 30.3) < 1e-9 && Math.abs(list[1].y - list[0].y - room) < 1e-9, `${by ? "going by" : "afterwards"} the rusher is put at ${list[1].y.toFixed(2)} and they are ${(list[1].y - list[0].y).toFixed(2)} yd apart`);
  }
  // And as he closes on the quarterback the room between him and any
  // other man is more and more the other man's to give, and all of it
  // inside `clear` yards. Two such men give each other half, as anyone
  // does, so they are never drawn in one body. The quarterback he gives
  // room as anyone does.
  const closing = (yields) => ({ freed: { beat: "b", to: [0, -1], by: null, yields } });
  for (const [yields, his] of [[1, 0.2], [0.5, 0.4 / 3], [0, 0]]) {
    const list = [man("r", 20, 30, closing(yields)), man("c", 20.5, 30, {})];
    m.motion.separate(list, 1);
    assert.ok(Math.abs(20 - list[0].x - his) < 1e-9 && Math.abs(list[1].x - list[0].x - 0.9) < 1e-9, `giving ${yields} of his share he is moved ${(20 - list[0].x).toFixed(3)} yd and they are ${(list[1].x - list[0].x).toFixed(2)} apart`);
  }
  let pair = [man("r", 20, 30, closing(0)), man("e", 20.5, 30, closing(0))];
  m.motion.separate(pair, 1);
  assert.ok(Math.abs(20 - pair[0].x - 0.2) < 1e-9 && Math.abs(pair[1].x - 20.7) < 1e-9, `two of them are moved ${(20 - pair[0].x).toFixed(2)} and ${(pair[1].x - 20.5).toFixed(2)} yd`);
  // Eased over time, one behind the other on their way to him: the man in
  // front is eased his half nearer the quarterback, as anyone would be.
  const apart = m.motion.createApart();
  for (let i = 0; i < 30; i++) {
    pair = [man("r", 20, 30, closing(0)), man("e", 20, i ? 30.5 : 30.9, closing(0))];
    apart.update(pair, 1, 1 / 60, false);
  }
  assert.ok(Math.abs(pair[0].y - 29.8) < 1e-9 && Math.abs(pair[1].y - 30.7) < 1e-9, `one behind the other they are eased to ${pair[0].y.toFixed(2)} and ${pair[1].y.toFixed(2)}`);
  pair = [man("r", 20, 30, closing(0)), man("q", 20.5, 30, {})];
  m.motion.separate(pair, 1);
  assert.ok(Math.abs(20 - pair[0].x - 0.13) < 1e-9 && Math.abs(pair[1].x - 20.63) < 1e-9, `on the quarterback he is moved ${(20 - pair[0].x).toFixed(2)} yd`);
});

test("a blocker beaten turning to run after his man, without a snap: he is drawn aside gathering and slowing as a man does, never stopped dead in a frame; his feet never cross; his shoulders turn no faster than his hips may", async () => {
  const m = await load();
  const lib = m.captured.parseClips(bytes("mocap.bin"));
  const off = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
  // Standing in his set, and backing up in it and going after the man
  // once he may, from in front of the quarterback and from out wide, with
  // a lineman beside him or not, and two yards from the quarterback.
  for (const o of [{}, { from: 2 }, { moving: true }, { moving: true, other: [1.2, 0] }, { moving: true, other: [-1.2, 0] }, { moving: true, wide: 4, edge: true }, { moving: true, wide: -4, edge: true }]) {
    const at = JSON.stringify(o);
    const rows = shedPlay(m, lib, { ...o, other: o.other || null });
    assert.ok(rows.some((w) => w.beaten), `${at}: he is beaten`);
    // How fast he is drawn off where he is, and how much of that changes
    // in a frame: never two yards a second, and slowing never one
    // (stepping aside at a steady 3.2 yd/s, he was at it in one frame and
    // stopped in one).
    const sp = rows.slice(1).map((w, i) => [(w.drawn[0] - rows[i].drawn[0]) * 60, (w.drawn[1] - rows[i].drawn[1]) * 60]);
    const jolt = Math.max(...sp.slice(1).map((v, i) => Math.hypot(v[0] - sp[i][0], v[1] - sp[i][1])));
    const lost = Math.max(...sp.slice(1).map((v, i) => Math.hypot(...sp[i]) - Math.hypot(...v)));
    assert.ok(Math.max(...sp.map((v) => Math.hypot(...v))) > 1, `${at}: he is drawn aside`);
    assert.ok(jolt < 2 && lost < 1, `${at}: how fast he is drawn aside changes by ${jolt.toFixed(2)} yd/s in a frame, and slows by ${lost.toFixed(2)}`);
    // Back the way his man goes by (against the way he gives him) while he
    // is still beaten, no faster than a yard a second (eased back as anyone
    // is, at 2 yd/s, he stepped back into him).
    const back = Math.max(...rows.slice(1).map((w, i) => {
      const a = w.beaten && rows[i].beaten && w.away && Math.hypot(...w.away);
      return a > 1e-9 ? ((rows[i].drawn[0] - w.drawn[0]) * w.away[0] + (rows[i].drawn[1] - w.drawn[1]) * w.away[1]) * (60 / a) : 0;
    }));
    assert.ok(back < 1.05, `${at}: he goes back into his man at ${back.toFixed(2)} yd/s`);
    // His feet: the right ankle never over 0.03 yd to the left of the left.
    const crossed = Math.max(...rows.map((w) => w.cross));
    assert.ok(crossed < 0.03, `${at}: his right ankle is ${crossed.toFixed(3)} yd to the left of his left one`);
    // His shoulders lead his hips by no more than he may twist, eased:
    // they turn no faster than his hips turn to a man who has got by
    // (5 radians a second) and what the take adds.
    const turn = Math.max(...rows.slice(1).map((w, i) => off(w.chest, rows[i].chest) * 60));
    assert.ok(turn < 5.5, `${at}: his shoulders turn ${((turn * 180) / Math.PI).toFixed(0)} deg/s`);
  }
});

// Frames of men looking off their hips over eight snaps, and of those under
// 60 degrees, enough to judge by now that the simulation opens a
// defender's hips itself.
const LOOKS = { turned: 400, small: 200 };

test("a defender on the move has his hips square to the way he goes and his head on what he is watching: nobody backpedals at a sprint", async () => {
  const m = await load();
  const lib = m.captured.parseClips(bytes("mocap.bin"));
  const off = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
  // Two routes out and everyone else kept in (Yankee from the I): seven in
  // coverage with nobody to cover, walling, bracketing and robbing while
  // they watch the quarterback. One snap of it, every defender on the move
  // every tick.
  const watch = (coverage, seed, hips) => {
    const state = m.engine.createSnap({ ...snapSetup(m), seed, los: 35, formation: "iPro", concept: "yankee", coverage, auto: true });
    const motion = m.motion.createMotion();
    const captured = m.captured.createCaptured(lib);
    let now = 0;
    const seen = { moving: 0, square: 0, turned: 0, looking: 0, drawn: 0, small: 0, smallLooking: 0, smallDrawn: 0, away: 0 };
    const late = new Map();
    m.engine.command(state, { type: "snap" });
    for (let i = 0; i < 270 && state.phase !== "dead"; i++) {
      m.engine.step(state);
      const ctx = { state, snap: i === 0 };
      for (const p of state.defense) {
        const pose = motion.pose(p, ctx, now);
        const J = captured.joints({ p, pose, x: p.x, y: p.y }, ctx, now, 1);
        const sp = Math.hypot(p.vx, p.vy);
        if (sp < 2.5 || pose.kind === "rush" || pose.kind === "down") continue;
        seen.moving++;
        // Going forward, backward or sideways by his hips, not on a slant
        // across them (that is what slid).
        const way = off(Math.atan2(p.vy, p.vx), pose.face);
        const slant = Math.min(way, Math.abs(way - Math.PI / 2), Math.PI - way);
        if (slant < 0.45) seen.square++;
        // Never sideways or backward faster than legs go that way (the
        // pedal no faster than it keeps its height), for longer than it
        // takes him to turn and run (a quarter of a second).
        late.set(p.id, (way > 0.8 && sp > 4.9) || (way > 2.4 && sp > 3.9) ? (late.get(p.id) || 0) + 1 : 0);
        if (hips) assert.ok(late.get(p.id) <= 15, `${coverage} at ${state.t.toFixed(2)} s: ${p.id} has gone ${sp.toFixed(1)} yd/s ${(way * 57.3).toFixed(0)} degrees off the way his hips face for ${late.get(p.id)} frames`);
        // Where the simulation has him looking is where his face is turned,
        // as far round as a neck goes: the modeled player's, and the drawn
        // player's (the pose itself). And on the small turns alone (under
        // 60 degrees: a deep man looking back at the quarterback as he
        // runs), where a head that is late shows most.
        const round = off(p.facing, pose.face);
        if (round > 0.6) {
          seen.turned++;
          if (round < 1.05) seen.small++;
          const Jd = m.rig.solve(pose, p, m.rig.buildOf(p), 1);
          for (const [head, all, small] of [[J.headFwd, "looking", "smallLooking"], [Jd.headFwd, "drawn", "smallDrawn"]]) {
            const face = Math.atan2(head[1], head[0]);
            if (off(face, p.facing) < round - 0.4) {
              seen[all]++;
              if (round < 1.05) seen[small]++;
            }
            seen.away = Math.max(seen.away, off(face, p.facing));
          }
        }
      }
      now += 1 / 60;
    }
    return seen;
  };
  // His hips, against zone and against man.
  for (const coverage of ["cover3", "cover1"]) {
    const seen = watch(coverage, 5, true);
    assert.ok(seen.moving > 800, `${coverage}: ${seen.moving} frames of defenders on the move`);
    assert.ok(seen.square > 0.9 * seen.moving, `${coverage}: hips square to the way he goes on ${seen.square} of ${seen.moving} frames`);
  }
  // His head, on every snap of eight against each of six coverages (three
  // deep, man free, two deep, quarters, two-man and a zone pressure): one
  // snap is as few as a hundred frames of men looking off their hips, and
  // which men look back, and when, changes with every round of the
  // defense's rules.
  for (const coverage of ["cover3", "cover1", "cover2", "cover4", "twoMan", "fireZone"]) {
    const sum = { turned: 0, small: 0, smallLooking: 0, smallDrawn: 0 };
    for (let seed = 1; seed <= 8; seed++) {
      const seen = watch(coverage, seed, false);
      for (const k of Object.keys(sum)) sum[k] += seen[k];
      assert.ok(seen.looking > 0.9 * seen.turned, `${coverage}, seed ${seed}: head turned to what he watches on ${seen.looking} of ${seen.turned} frames`);
      assert.ok(seen.drawn > 0.9 * seen.turned, `${coverage}, seed ${seed}: the drawn player's head turned to what he watches on ${seen.drawn} of ${seen.turned} frames`);
      assert.ok(seen.away < 1.75, `${coverage}, seed ${seed}: his face is ${(seen.away * 57.3).toFixed(0)} degrees off what he watches`);
    }
    // (Enough of them to judge by, and the small turns among them.)
    assert.ok(sum.turned > LOOKS.turned && sum.small > LOOKS.small, `${coverage}: ${sum.turned} frames of men looking off their hips, ${sum.small} of them by under 60 degrees`);
    assert.ok(sum.smallLooking > 0.9 * sum.small, `${coverage}: on turns under 60 degrees, head turned to what he watches on ${sum.smallLooking} of ${sum.small} frames`);
    assert.ok(sum.smallDrawn > 0.9 * sum.small, `${coverage}: on turns under 60 degrees, the drawn player's head turned to what he watches on ${sum.smallDrawn} of ${sum.small} frames`);
  }
  // How far round a man looks: shoulders first, the head the rest, and no
  // further than a neck goes.
  const { overShoulder } = m.motion;
  assert.deepEqual(overShoulder(0), [0, 0]);
  for (const look of [-3, -1.2, -0.4, 0.4, 1.2, 3]) {
    const [twist, yaw] = overShoulder(look);
    assert.ok(Math.sign(twist) === Math.sign(look) && Math.sign(yaw) === Math.sign(look));
    assert.ok(Math.abs(twist) <= 0.7 + 1e-9 && Math.abs(yaw) <= 1.05 + 1e-9 && Math.abs(twist + yaw) <= Math.abs(look) + 1e-9);
  }
});

test("a defender shuffling steadily picks up the foot he steps with, and the foot he stands on holds the turf", async () => {
  const m = await load();
  const lib = m.captured.parseClips(bytes("mocap.bin"));
  // One defender moved across the way he looks at a steady pace, both ways,
  // from a walk to the fastest he shuffles.
  for (const way of [1, -1])
    for (const speed of [1.5, 2, 2.5, 3, 3.5]) {
      const state = m.engine.createSnap({ ...snapSetup(m), seed: 3, los: 35, formation: "gunTrips", concept: "verts", coverage: "cover3", auto: true });
      m.engine.command(state, { type: "snap" });
      m.engine.step(state);
      const p = state.byId.d_FS;
      const motion = m.motion.createMotion();
      const captured = m.captured.createCaptured(lib);
      const look = -Math.PI / 2;
      [p.x, p.y, p.facing, p.down] = [26, 60, look, 0];
      let now = 0;
      let prev = null;
      // Each foot, each tick once he is going: how high its ankle is and
      // how fast it goes over the ground.
      const seen = { held: 0, slid: 0, stepped: 0, low: 9, high: 0, made: new Set() };
      for (let i = 0; i < 300; i++) {
        [p.vx, p.vy] = [way * speed, 0];
        p.x += p.vx / 60;
        const ctx = { state, snap: i === 0 };
        const J = captured.joints({ p, pose: motion.pose(p, ctx, now), x: p.x, y: p.y }, ctx, now, 1);
        now += 1 / 60;
        const feet = J.legs.map((L) => [L.ankle[0], L.ankle[1], L.ankle[2] / J.k]);
        if (i > 90 && prev) {
          seen.made.add(captured.made(p.id));
          for (let k = 0; k < 2; k++) {
            const goes = Math.hypot(feet[k][0] - prev[k][0], feet[k][1] - prev[k][1]) * 60;
            if (goes > 2 * speed) {
              // Stepping: going twice as fast as he is. It is off the turf.
              seen.stepped++;
              seen.low = Math.min(seen.low, feet[k][2]);
              seen.high = Math.max(seen.high, feet[k][2]);
            } else if (feet[k][2] < 0.105 && prev[k][2] < 0.105) {
              // Down: it stays where it is put.
              seen.held++;
              seen.slid += goes;
            }
          }
        }
        prev = feet;
      }
      const what = `shuffling to his ${way > 0 ? "left" : "right"} at ${speed} yd/s`;
      assert.deepEqual([...seen.made], [way > 0 ? "free:sideOther" : "free:side"], what);
      assert.ok(seen.stepped > 30 && seen.held > 30, `${what}: ${JSON.stringify(seen)}`);
      // The foot on the ground goes under half a yard a second (the take's
      // own give), whatever his pace.
      assert.ok(seen.slid / seen.held < 0.5, `${what}: the foot he stands on slides ${(seen.slid / seen.held).toFixed(2)} yd/s`);
      // The foot he steps with is never down at the turf while it goes
      // (an ankle on the ground is 0.09 yd up; the take carried it at 0.10
      // going nine yards a second), and at a defender's pace it comes a
      // good hand's breadth higher than that.
      assert.ok(seen.low > 0.125, `${what}: the foot he steps with is ${seen.low.toFixed(3)} yd up at its lowest`);
      if (speed >= 3) assert.ok(seen.high > 0.24, `${what}: the foot he steps with gets ${seen.high.toFixed(2)} yd up`);
    }
});

test("a lineman in his pass set keeps its height whichever way he steps: going back, sliding either way and stepping up he sits at one height with his knees bent, and his feet stay on the turf", async () => {
  const m = await load();
  const lib = m.captured.parseClips(bytes("mocap.bin"));
  const angle = (a, b, c) => {
    const [u, v] = [a.map((x, i) => x - b[i]), c.map((x, i) => x - b[i])];
    return (Math.acos((u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) / (Math.hypot(...u) * Math.hypot(...v))) * 180) / Math.PI;
  };
  const middle = (v) => [...v].sort((a, b) => a - b)[v.length >> 1];
  // The left tackle on a dropback, moved by hand at a lineman's pace: no
  // play is run. His upper body is the pose's and his legs a recorded
  // take, chosen by the way he moves. Going back that is the low pedal,
  // which sits him as a pass set sits. The sideways shuffle and the
  // forward stride were recorded nearly upright, and he stood up into
  // them: his head six inches higher every time he slid, the top of his
  // helmet that far over the quarterback's eyes (on 72 dropbacks, four
  // inches or more over them on 51% of looks from the gun). `sets`: with
  // the pose saying he is in his set, or (false) not saying it, as a run
  // block doesn't.
  const moved = (vx, vy, sets = true, off = 1.5) => {
    const state = m.engine.createSnap({ ...snapSetup(m), seed: 3, los: 35, concept: "verts", kill: "stick", auto: true });
    m.engine.command(state, { type: "snap" });
    m.engine.step(state);
    const p = state.byId.o_LT;
    const motion = m.motion.createMotion();
    const captured = m.captured.createCaptured(lib);
    p.facing = Math.PI / 2;
    // (His rusher stays `off` yards in front of him, so that he faces
    // up the field whichever way he steps, as a lineman mirroring a
    // rusher does: a yard and a half, his hands on him, or four.)
    const man = state.defense.find((d) => d.rush);
    p.block = { ...(p.block || {}), rusherId: man.id };
    const rows = [];
    for (let i = 0; i < 100; i++) {
      const k = clampTo(i / 12, 0, 1);
      [p.vx, p.vy] = [vx * k, vy * k];
      p.x += p.vx / 60;
      p.y += p.vy / 60;
      [man.x, man.y, man.vx, man.vy] = [p.x, p.y + off, p.vx, p.vy];
      const ctx = { state, snap: i === 0 };
      const pose = motion.pose(p, ctx, i / 60);
      assert.ok(pose.kind === "block" && pose.sets, `moved ${vx}, ${vy}: the pose has him ${pose.kind}${pose.sets ? ", in his set" : ""}`);
      const J = captured.joints({ p, pose: sets ? pose : { ...pose, sets: false }, x: p.x, y: p.y }, ctx, i / 60, 1);
      if (i >= 40) rows.push({ made: captured.made(p.id), head: J.head[2] / J.k, hips: J.pelvis[2] / J.k, knee: Math.min(...J.legs.map((L) => angle(L.hip, L.knee, L.ankle))), low: Math.min(...J.legs.map((L) => L.ankle[2])) / J.k });
    }
    return { made: rows[rows.length - 1].made, head: middle(rows.map((r) => r.head)), hips: middle(rows.map((r) => r.hips)), knee: middle(rows.map((r) => r.knee)), low: Math.min(...rows.map((r) => r.low)), bobs: Math.max(...rows.map((r) => r.head)) - Math.min(...rows.map((r) => r.head)) };
  };
  const back = moved(0, -2.2);
  assert.ok(back.made.endsWith("backLow") && back.hips < 0.9 && back.knee < 115, `going back he is made of ${back.made}, his hips ${back.hips.toFixed(2)} of his size up and his knees at ${back.knee.toFixed(0)} degrees`);
  for (const [name, vx, vy, take, off] of [["sliding to his left", -2.2, 0, "side", 1.5], ["sliding to his right", 2.2, 0, "side", 1.5], ["stepping up to a man four yards off", 0, 1.8, "fwd", 4]]) {
    const he = moved(vx, vy, true, off);
    assert.ok(he.made.includes(take), `${name} he is made of ${he.made}`);
    // His head within two inches of where it is going back, his hips
    // down and his knees bent.
    assert.ok(Math.abs(he.head - back.head) < 0.055, `${name} his head is ${he.head.toFixed(2)} of his size up, and ${back.head.toFixed(2)} going back`);
    assert.ok(he.hips < 0.9 && he.knee < 125, `${name} his hips are ${he.hips.toFixed(2)} of his size up and his knees at ${he.knee.toFixed(0)} degrees`);
    // He steps, on the turf: bent, his feet are where the take had them.
    assert.ok(he.low > 0.02 && he.bobs < 0.08, `${name} his lower ankle gets to ${he.low.toFixed(3)} of his size up, and his head goes up and down ${he.bobs.toFixed(2)}`);
    // (Without the set, the same legs are as tall as they were: a run
    // block is left as it was.)
    const tall = moved(vx, vy, false, off);
    assert.ok(tall.head - he.head > 0.1, `${name} without his set his head is ${tall.head.toFixed(2)} of his size up, and ${he.head.toFixed(2)} in it`);
  }
  // Stepping into a man he has his hands on he is on the pushing take,
  // which is drawn low already: that is left as it was.
  const [drives, drove] = [moved(0, 1.8), moved(0, 1.8, false)];
  assert.ok(drives.made.includes("fwd") && Math.abs(drives.head - drove.head) < 0.01 && drives.head < back.head + 0.02, `stepping into a man he has, his head is ${drives.head.toFixed(2)} of his size up, ${drove.head.toFixed(2)} without his set, and ${back.head.toFixed(2)} going back`);
});

test("a lineman in his pass set stands on his feet at any pace, without a snap: going back, sliding either way and kicking back at an angle, slowly or fast, each foot holds its spot of turf until he picks it up to step, and they take turns", async () => {
  const m = await load();
  const lib = m.captured.parseClips(bytes("mocap.bin"));
  // The left tackle on a dropback, moved by hand with his rusher a yard
  // and a half in front of him: no play is run. His legs were a recorded
  // take, which swings on through its stride and slides over the turf
  // with him: on 216 dropbacks the foot he stood on went over a yard a
  // second on 22% of looks, and on 71% of them once he was going over
  // two. Here each foot's ankle was at the turf on a sixth of the frames
  // at the most, and kicking back at an angle the one that was slid
  // across it at up to two yards a second.
  for (const [name, ux, uy] of [["going back", 0, -1], ["sliding to his left", -1, 0], ["sliding to his right", 1, 0], ["kicking back to his left", -0.7, -0.7]])
    for (const speed of [0.6, 1.5, 3]) {
      const state = m.engine.createSnap({ ...snapSetup(m), seed: 3, los: 35, formation: "gunTrips", concept: "verts", kill: "stick", coverage: "cover3", auto: true });
      m.engine.command(state, { type: "snap" });
      m.engine.step(state);
      const p = state.byId.o_LT;
      const motion = m.motion.createMotion();
      const captured = m.captured.createCaptured(lib);
      p.facing = Math.PI / 2;
      const man = state.defense.find((d) => d.rush);
      p.block = { ...(p.block || {}), rusherId: man.id };
      // Each tick from half a second in: each ankle, how high as a share
      // of his size, and how fast it went over the turf.
      const rows = [];
      let was = null;
      for (let i = 0; i < 150; i++) {
        const k = clampTo(i / 12, 0, 1);
        [p.vx, p.vy] = [ux * speed * k, uy * speed * k];
        p.x += p.vx / 60;
        p.y += p.vy / 60;
        [man.x, man.y, man.vx, man.vy] = [p.x, p.y + 1.5, p.vx, p.vy];
        const ctx = { state, snap: i === 0 };
        const pose = motion.pose(p, ctx, i / 60);
        assert.ok(pose.kind === "block" && pose.sets);
        const J = captured.joints({ p, pose, x: p.x, y: p.y }, ctx, i / 60, 1);
        const feet = J.legs.map((L) => [L.ankle[0], L.ankle[1], L.ankle[2] / J.k]);
        if (i >= 30) rows.push({ feet, goes: feet.map((f, n) => (was ? Math.hypot(f[0] - was[n][0], f[1] - was[n][1]) * 60 : 0)) });
        was = feet;
      }
      const what = `${name} at ${speed} yd/s`;
      const floor = Math.min(...rows.flatMap((w) => w.feet.map((f) => f[2])));
      for (const i of [0, 1]) {
        // Down: at the turf this frame and the last. Up: a step's lift.
        const down = rows.slice(1).filter((w, n) => w.feet[i][2] < floor + 0.004 && rows[n].feet[i][2] < floor + 0.004);
        const slides = down.filter((w) => w.goes[i] > 0.5).length / Math.max(1, down.length);
        let steps = 0;
        for (let n = 1; n < rows.length; n++) if (rows[n].feet[i][2] > floor + 0.03 && rows[n - 1].feet[i][2] <= floor + 0.03) steps++;
        assert.ok(steps >= 2 && down.length > 25 && slides < 0.05, `${what}: foot ${i} is picked up ${steps} times in two seconds and is down on ${down.length} of ${rows.length} frames, going over half a yard a second across the turf on ${Math.round(slides * 100)}% of them`);
      }
      // One at a time: both off the turf together on few frames.
      const both = rows.filter((w) => w.feet.every((f) => f[2] > floor + 0.03)).length;
      assert.ok(both < rows.length * 0.15, `${what}: both his feet are off the turf on ${both} of ${rows.length} frames`);
    }
});

test("a lineman blocking on the run steps on his own stride, without a snap: let go out in front of a screen or run-blocking, at 5 to 9 yards a second, up the field, across it or at an angle, his feet are his take's; in pass protection at the same pace they are still stepped", async () => {
  const m = await load();
  const lib = m.captured.parseClips(bytes("mocap.bin"));
  // The left tackle moved by hand with his man a yard and a half in front
  // of him: no play is run. Stepping at any pace was for pass protection,
  // but it took everyone drawn in a set, so a lineman running out to block
  // on a screen, or run-blocking before the handoff, was stepped as one
  // too: at 5 to 9 yards a second each ankle was drawn up to 0.9 yards from
  // where his stride put it. Here he is drawn as posed and again not in
  // his set, which differ by no more than the set's crouch where his feet
  // are his own.
  for (const [name, ux, uy] of [["up the field", 0, 1], ["across it", 1, 0], ["at an angle", 0.7, 0.7]])
    for (const speed of [5, 7, 9])
      for (const how of ["out in front of a screen", "run-blocking", "in pass protection"]) {
        const state = m.engine.createSnap({ ...snapSetup(m), seed: 3, los: 35, formation: "gunTrips", concept: "verts", kill: "stick", coverage: "cover3", auto: true });
        m.engine.command(state, { type: "snap" });
        m.engine.step(state);
        const p = state.byId.o_LT;
        const man = state.defense.find((d) => d.pos === "LB");
        const own = how !== "in pass protection";
        if (how === "out in front of a screen") p.screenBlock = { released: true, engaged: man.id };
        else p.block = { ...(p.block || {}), rusherId: man.id };
        if (how === "run-blocking") state.runBlocking = true;
        const [motion, twin, captured, other] = [m.motion.createMotion(), m.motion.createMotion(), m.captured.createCaptured(lib), m.captured.createCaptured(lib)];
        let most = 0;
        for (let i = 0; i < 90; i++) {
          const k = clampTo(i / 12, 0, 1);
          [p.vx, p.vy] = [ux * speed * k, uy * speed * k];
          p.x += p.vx / 60;
          p.y += p.vy / 60;
          p.facing = Math.atan2(uy, ux);
          [man.x, man.y, man.vx, man.vy] = [p.x + ux * 1.5, p.y + uy * 1.5, p.vx, p.vy];
          const ctx = { state, snap: i === 0 };
          const pose = motion.pose(p, ctx, i / 60);
          assert.ok(pose.kind === "block" && pose.sets);
          const J = captured.joints({ p, pose, x: p.x, y: p.y }, ctx, i / 60, 1);
          const stride = other.joints({ p, pose: { ...twin.pose(p, ctx, i / 60), sets: false }, x: p.x, y: p.y }, ctx, i / 60, 1);
          if (i >= 30) for (const n of [0, 1]) most = Math.max(most, Math.hypot(J.legs[n].ankle[0] - stride.legs[n].ankle[0], J.legs[n].ankle[1] - stride.legs[n].ankle[1]));
        }
        const what = `${how}, ${name} at ${speed} yd/s`;
        if (own) assert.ok(most < 0.15, `${what}: an ankle is drawn ${most.toFixed(2)} yd from where his stride has it`);
        else assert.ok(most > 0.3, `${what}: his ankles are drawn within ${most.toFixed(2)} yd of his stride, not stepped`);
      }
});

test("the throw: the ball stays in his hand while the arm comes through, and the arm never jumps", async () => {
  const m = await load();
  const { releaseLag, drawnFlight, RELEASE } = m.motion;
  // The ball is drawn in his hand for the first tenth of a second of its
  // flight (less for a ball in the air under four tenths), never goes
  // backward, and is where the simulation has it at the catch.
  for (const T of [0.2, 0.3, 0.45, 0.7, 1.6, 3]) {
    const ball = { T };
    const lag = releaseLag(ball);
    assert.ok(lag > 0 && lag <= RELEASE + 1e-9 && lag <= T / 4 + 1e-9, `a ${T} s flight is held ${lag} s`);
    assert.equal(drawnFlight(ball, 0), 0);
    assert.equal(drawnFlight(ball, lag), 0);
    assert.ok(Math.abs(drawnFlight(ball, T) - T) < 1e-9, `at the catch it is drawn ${drawnFlight(ball, T)} s into a ${T} s flight`);
    let was = 0;
    for (let e = 0; e <= T + 1e-9; e += T / 40) {
      const at = drawnFlight(ball, e);
      assert.ok(at >= was - 1e-9 && at <= e + 1e-9, `drawn ${at} s along, ${e} s after the release`);
      was = at;
    }
    // It leaves no more than a third faster than the simulation's.
    assert.ok(T / (T - lag) < 1.34, `a ${T} s flight is drawn ${(T / (T - lag)).toFixed(2)} times as fast`);
  }
  assert.equal(releaseLag({}), 0);

  const lib = m.captured.parseClips(bytes("mocap.bin"));
  // A throw let go the instant it is called for (most are), and one the
  // simulation holds until his eyes are on his man (he is drawn loading).
  for (const [auto, read] of [[false, 0], [true, -1]]) {
    const state = m.engine.createSnap({ ...snapSetup(m), auto });
    const motion = m.motion.createMotion();
    const captured = m.captured.createCaptured(lib);
    const qb = state.qb;
    let now = 0;
    const frame = (ctx) => {
      const pose = motion.pose(qb, ctx, now);
      const J = captured.joints({ p: qb, pose, x: qb.x, y: qb.y }, ctx, now, 1);
      now += 1 / 60;
      const f = pose.face ?? qb.facing;
      const h = J.arms[1].hand;
      return { kind: pose.kind, hand: [...h], ahead: (h[0] - J.head[0]) * Math.cos(f) + (h[1] - J.head[1]) * Math.sin(f), up: h[2] - J.head[2] };
    };
    frame({ state, snap: true });
    m.engine.command(state, { type: "snap" });
    const shots = [];
    let pressed = false;
    for (let i = 0; i < 600 && state.phase !== "dead"; i++) {
      if (!pressed && state.phase === "live" && state.t >= 1.5) pressed = m.engine.command(state, { type: "throw", id: state.reads.at(read).id, throwType: "bullet" });
      m.engine.step(state);
      shots.push({ t: state.t, since: state.throwInfo ? state.t - state.throwInfo.t : -1, ...frame({ state, snap: false }) });
    }
    const first = shots.findIndex((s) => s.kind === "throw");
    const loaded = shots.filter((s) => s.kind === "load").length;
    assert.ok(first > 0 && (auto ? loaded >= 1 : loaded === 0), `${loaded} frames loading`);
    const lag = releaseLag(state.ball);
    assert.ok(lag > 0.05, `this throw is held ${lag} s`);
    // From the pocket to the follow-through the hand never moves faster
    // than a passer's does (thirty-six yards a second).
    let top = 0;
    for (let i = Math.max(1, first - loaded - 2); i < Math.min(shots.length, first + 24); i++) {
      const d = dist(shots[i].hand, shots[i - 1].hand);
      top = Math.max(top, d);
      assert.ok(d < 0.6, `at ${shots[i].t.toFixed(2)} s (${shots[i - 1].kind} to ${shots[i].kind}) the hand moves ${d.toFixed(2)} yd in a frame`);
    }
    // (And it does come through: at the release it covers its yard in a
    // tenth of a second, as the recorded passer's did.)
    assert.ok(top > 0.12, `the hand never moves more than ${top.toFixed(2)} yd in a frame`);
    // While the ball is still drawn in it the hand is back by his ear, and
    // as the ball leaves it is out in front of him and above his head: the
    // arm has come through under the ball.
    const held = shots.filter((s) => s.kind === "throw" && s.since < lag - 0.02);
    const leaves = shots.find((s) => s.kind === "throw" && s.since >= lag + 0.01);
    assert.ok(held.length >= 3 && leaves, `${held.length} frames with the ball in his hand`);
    const back = Math.min(...held.map((s) => s.ahead));
    assert.ok(back < 0.12, `cocked, his hand is ${back.toFixed(2)} yd ahead of his head`);
    assert.ok(leaves.ahead > 0.3 && leaves.up > -0.02, `as the ball leaves his hand is ${leaves.ahead.toFixed(2)} yd ahead of his head and ${leaves.up.toFixed(2)} above it`);
    assert.ok(leaves.ahead - back > 0.3, `the arm comes ${(leaves.ahead - back).toFixed(2)} yd through`);
    // In the pocket before it, the ball was at his chest.
    const pocket = shots[first - loaded - 3];
    assert.equal(pocket.kind, "pocket");
    assert.ok(pocket.up > -0.45 && pocket.up < -0.25, `in the pocket his hand is ${pocket.up.toFixed(2)} yd above his head`);
  }
});

// A call on which defenders back up and then turn and run, and how long
// past the top of the drop the ball is held.
const PEDAL_CALL = { concept: "verts", past: 1 };

test("before the snap a set defender shifts his weight and a lineman in his stance is still; a defender backing up stays low", async () => {
  const m = await load();
  const lib = m.captured.parseClips(bytes("mocap.bin"));
  const state = m.engine.createSnap(snapSetup(m));
  const motion = m.motion.createMotion();
  const captured = m.captured.createCaptured(lib);
  const moved = new Map();
  const was = new Map();
  let now = 0;
  for (let i = 0; i < 240; i++) {
    for (const p of [...state.offense, ...state.defense]) {
      const pose = motion.pose(p, { state, snap: i === 0 }, now);
      const J = captured.joints({ p, pose, x: p.x, y: p.y }, { state, snap: i === 0 }, now, 1);
      const pts = [J.pelvis, J.chest, J.head, J.arms[0].hand, J.arms[1].hand].map((v) => [...v]);
      if (i === 30) was.set(p.id, { pts, kind: pose.kind });
      else if (i > 30) moved.set(p.id, Math.max(moved.get(p.id) || 0, ...pts.map((v, n) => dist(v, was.get(p.id).pts[n]))));
    }
    now += 1 / 60;
  }
  const kinds = (k) => [...was].filter(([, w]) => w.kind === k).map(([id]) => id);
  assert.ok(kinds("three").length >= 5 && kinds("lb").length + kinds("db").length >= 5);
  for (const id of kinds("three")) assert.ok(moved.get(id) < 0.02, `${id}, a hand on the ground, moves ${moved.get(id).toFixed(3)} yd`);
  for (const id of [...kinds("lb"), ...kinds("db")]) assert.ok(moved.get(id) > 0.02 && moved.get(id) < 0.3, `${id}, set on two feet, moves ${moved.get(id).toFixed(3)} yd`);

  // Through a play: the defenders backpedalling are in a crouch (hips well
  // under standing height), on legs the right length, and never in a lunge
  // (stepped longer to go faster than 3.5 yards a second the recorded pedal
  // sank to 0.7 of standing height). Faster than that they have turned to
  // run, and stand up into it. (A deep call, held past the top of the
  // drop, so they have turned and run.)
  const hips = [];
  const ran = [];
  let lowest = 9;
  play(m, lib, (p, pose, J, st) => {
    if (p.side !== "D" || st.phase !== "live" || pose.kind === "down") return;
    const sp = Math.hypot(p.vx || 0, p.vy || 0);
    const f = pose.face ?? p.facing;
    const ahead = sp > 0.3 ? (p.vx * Math.cos(f) + p.vy * Math.sin(f)) / sp : 0;
    if (sp > 1.2 && sp < 3.2 && ahead < -0.85) hips.push(J.pelvis[2] / J.k);
    if (sp > 1.2 && ahead < -0.85) lowest = Math.min(lowest, J.pelvis[2] / J.k);
    if (sp > 5 && ahead > 0.9) ran.push(J.pelvis[2] / J.k);
  }, { concept: PEDAL_CALL.concept, kill: PEDAL_CALL.concept === "stick" ? "verts" : "stick" }, (st) => (st.clock ? st.clock.dropEnd + PEDAL_CALL.past : 1.5));
  assert.ok(hips.length > 20 && ran.length > 100, `${hips.length} frames of a defender backing up, ${ran.length} running`);
  const mean = (list) => list.reduce((a, b) => a + b, 0) / list.length;
  assert.ok(mean(hips) < 0.9, `backing up, a defender's hips ride ${mean(hips).toFixed(2)} of a standing man's`);
  assert.ok(mean(ran) > mean(hips) + 0.08, `running, his hips ride ${mean(ran).toFixed(2)}, and ${mean(hips).toFixed(2)} backing up`);
  assert.ok(lowest > 0.74, `backing up, a defender's hips sink to ${lowest.toFixed(2)} of a standing man's`);
});

test("from his own helmet the quarterback carries the ball where he can see it, and his fingers close on it", async () => {
  const m = await load();
  const THREE = m.three;
  const state = m.engine.createSnap(snapSetup(m));
  m.engine.command(state, { type: "snap" });
  for (let i = 0; i < 70; i++) m.engine.step(state);
  const qb = state.qb;
  // The same moment drawn from outside and from his own eyes.
  const poseOf = (eyes) => {
    const motion = m.motion.createMotion();
    let pose;
    for (let i = 0; i < 40; i++) pose = motion.pose(qb, { state, snap: i === 0, eyes }, i / 60);
    return pose;
  };
  const [out, own] = [poseOf(undefined), poseOf(qb.id)];
  assert.equal(out.kind, "pocket");
  assert.equal(own.kind, "pocket");
  for (const h of [0, 1]) {
    // Out in front of his chest, under his eyes: not in at his chest on
    // his throwing side, where it is carried for a camera behind him.
    assert.ok(own.hands[h][0] > out.hands[h][0] + 0.2, "the ball isn't carried farther out");
    assert.ok(own.hands[h][2] > 1.35 && own.hands[h][2] < 1.5, "the ball is in front of his face, or under the picture");
    assert.ok(Math.abs(own.hands[h][1]) < 0.12 && out.hands[h][1] > own.hands[h][1] + 0.1, "the ball isn't in front of him");
  }
  // Nobody else carries it that way.
  const other = m.motion.createMotion().pose(qb, { state, snap: true, eyes: "o_C" }, 0);
  assert.deepEqual(other.hands, m.motion.createMotion().pose(qb, { state, snap: true }, 0).hands);

  // From his eye, looking the way he faces, the top of the ball is in the
  // picture (a 62 degree lens tipped 3 degrees down sees 34 below level)
  // and under the middle of it.
  const model = m.skinned.parseModel(bytes("player.bin"));
  const mat = () => new THREE.MeshBasicMaterial();
  const skinned = m.skinned.createSkinned({ model, capacity: 22, shadows: false, materials: { body: mat(), helmet: mat(), stripe: mat(), mask: mat() }, numbers: { material: mat(), version: 0, cell: () => [0, 0, 1, 1] } });
  const uni = { jersey: "#aa0000", pants: "#ffffff", socks: "#aa0000", helmet: "#aa0000", mask: "#ffffff", stripe: "#ffffff" };
  const me = skinned.update([{ p: qb, pose: own, uni, near: true, headless: true }], 1).get(qb.id);
  const ahead = (me.ball[0] - me.eye[0]) * Math.cos(own.face) + (me.ball[1] - me.eye[1]) * Math.sin(own.face);
  const below = Math.atan2(me.eye[2] - (me.ball[2] + 0.15), ahead);
  assert.ok(ahead > 0.25 && below > 0.2 && below < 0.56, `the top of the ball is ${ahead.toFixed(2)} yd ahead of his eye and ${((below * 180) / Math.PI).toFixed(0)} degrees below it`);

  // His fingers: closed round the ball, more than a hand hanging open.
  const spread = (s) => dist(partsOf(skinned, model, qb.id).bone(`middle_04_leaf_${s}`), partsOf(skinned, model, qb.id).bone(`hand_${s}`));
  const closed = [spread("l"), spread("r")];
  skinned.update([{ p: qb, pose: { ...own, kind: "stand", grip: undefined }, uni, near: true }], 1);
  const open = [spread("l"), spread("r")];
  for (const h of [0, 1]) assert.ok(closed[h] < open[h] - 0.01, `hand ${h}: fingertip ${closed[h].toFixed(3)} yd from the wrist on the ball, ${open[h].toFixed(3)} open`);
  // And an open hand is not flat either: the fingertip sits inside the
  // hand's full length.
  const flat = model.head.bones.find((b) => b.name === "middle_04_leaf_l").p.map((v, i) => v - model.head.bones.find((b) => b.name === "hand_l").p[i]);
  assert.ok(open[0] < Math.hypot(...flat) - 0.004);
});

// A call from the gun on which he drops at a good pace.
const GUN_DROP = "verts";

test("from his own helmet the ball rides in one place: set from his eyes, and he keeps one height dropping, set and hitching", async () => {
  const m = await load();
  const lib = m.captured.parseClips(bytes("mocap.bin"));
  // A drop from the gun and one from under center, drawn from his eyes on
  // recorded legs, as first person draws them.
  const drop = (setup) => {
    const state = m.engine.createSnap({ ...snapSetup(m), ...setup });
    const motion = m.motion.createMotion();
    const captured = m.captured.createCaptured(lib);
    const qb = state.qb;
    let now = 0;
    const rows = [];
    const frame = (snap) => {
      const ctx = { state, snap, eyes: qb.id };
      const pose = motion.pose(qb, ctx, now);
      const J = captured.joints({ p: qb, pose, x: qb.x, y: qb.y }, ctx, now, 1);
      now += 1 / 60;
      const ball = m.rig.ballInHands(J, pose);
      const out = (ball[0] - J.head[0]) * Math.cos(pose.face) + (ball[1] - J.head[1]) * Math.sin(pose.face);
      // How far under level, from his head, the top of the ball is.
      return { t: state.t, kind: pose.kind, made: captured.made(qb.id), head: J.head[2] / J.k, out: out / J.k, under: Math.atan2(J.head[2] - ball[2] - 0.12 * J.k, out), speed: Math.hypot(qb.vx, qb.vy) };
    };
    for (let i = 0; i < 20; i++) frame(i === 0);
    const before = qb.y > state.los - 2.2;
    m.engine.command(state, { type: "snap" });
    for (let i = 0; i < 84; i++) {
      m.engine.step(state);
      rows.push(frame(false));
    }
    return { rows, under: before };
  };
  const span = (list) => Math.max(...list) - Math.min(...list);
  for (const setup of [{ concept: GUN_DROP, kill: "stick" }, { formation: "iPro", concept: "yankee", auto: true }]) {
    const { rows, under } = drop(setup);
    const held = rows.filter((r) => r.kind === "pocket");
    assert.ok(held.length > 70, `${held.length} frames in the pocket`);
    // He moves and he stands in it, on recorded legs and on his own.
    assert.ok(held.some((r) => r.speed > 2 && r.made.startsWith("held:")) && held.some((r) => r.speed < 0.3), "he never both moves and stands");
    // One height: his head within a tenth of a yard from a third of a
    // second on. (On the takes as they were walked it rose and fell a
    // fifth of a yard each time he moved and set.)
    const settled = held.filter((r) => r.t > 0.45);
    assert.ok(span(settled.map((r) => r.head)) < 0.1, `his head moves ${span(settled.map((r) => r.head)).toFixed(2)} yd up and down`);
    // The ball out in front of him, its top a steady angle under level:
    // that is one place in the picture.
    for (const r of settled) assert.ok(r.out > 0.36 && r.out < 0.56, `at ${r.t.toFixed(2)} s the ball is ${r.out.toFixed(2)} yd out`);
    assert.ok(span(settled.map((r) => r.under)) < 0.14, `the top of the ball moves ${span(settled.map((r) => r.under)).toFixed(2)} rad up and down the picture`);
    const mean = settled.reduce((a, r) => a + r.under, 0) / settled.length;
    // (Measured from the middle of his head, a little behind and under
    // his eyes. First person's 64 degree lens sees 0.56 rad below level:
    // this is in the lower half of its picture, clear of the bottom.)
    assert.ok(mean > 0.2 && mean < 0.4, `the top of the ball is ${mean.toFixed(2)} rad under level`);
    // From under center it comes up from the snap: under the picture for
    // the first fifth of a second.
    assert.equal(under, !!setup.formation);
    const early = held.filter((r) => r.t > 0.05 && r.t < 0.2);
    if (under) for (const r of early) assert.ok(r.under > mean + 0.15, `at ${r.t.toFixed(2)} s the top of the ball is ${r.under.toFixed(2)} rad under level, ${mean.toFixed(2)} later`);
  }
});

test("the player the camera sits in is drawn without his head, and his helmet still throws its shadow", async () => {
  const m = await load();
  const THREE = m.three;
  const state = m.engine.createSnap(snapSetup(m));
  const qb = state.qb;
  const pose = m.motion.createMotion().pose(qb, { state, snap: true, eyes: qb.id }, 0);
  const model = m.skinned.parseModel(bytes("player.bin"));
  const mat = () => new THREE.MeshBasicMaterial();
  const skinned = m.skinned.createSkinned({ model, capacity: 22, shadows: true, materials: { body: mat(), helmet: mat(), stripe: mat(), mask: mat() }, numbers: { material: mat(), version: 0, cell: () => [0, 0, 1, 1] } });
  const uni = { jersey: "#aa0000", pants: "#ffffff", socks: "#aa0000", helmet: "#aa0000", mask: "#ffffff", stripe: "#ffffff" };
  const iHead = model.head.bones.findIndex((b) => b.name === "Head");
  // How far the corners of his head are from the top of his neck, on the
  // body the picture draws and on the one the lights draw.
  const reach = () => {
    const his = partsOf(skinned, model, qb.id);
    const joint = his.bone("Head");
    const m4 = his.matrices.subarray(iHead * 16, iHead * 16 + 16);
    const whole = Object.fromEntries(Object.entries(his.whole.geometry.attributes).map(([name, a]) => [name, a.array]));
    // (Both bodies are bent by the same matrices.)
    assert.deepEqual([...his.whole.skeleton.boneMatrices.subarray(0, his.matrices.length)], [...his.matrices]);
    return [whole, his.far].map((body) => {
      let far = 0;
      let n = 0;
      for (let i = 0; i < body.position.length / 3; i++) {
        if (body.skinIndex[i * 4] !== iHead || body.skinWeight[i * 4] < 0.99 * 255) continue;
        const [x, y, z] = body.position.subarray(i * 3, i * 3 + 3);
        far = Math.max(far, dist([0, 1, 2].map((r) => m4[r] * x + m4[4 + r] * y + m4[8 + r] * z + m4[12 + r]), joint));
        n++;
      }
      assert.ok(n > 20, `only ${n} corners move with his head alone`);
      return far;
    });
  };
  const standIn = () => skinned.group.children.find((c) => c.isMesh && !c.isSkinnedMesh && !c.isInstancedMesh);
  assert.ok(standIn() && !standIn().visible);

  const me = skinned.update([{ p: qb, pose, uni, near: true, headless: true }], 1).get(qb.id);
  const gone = reach();
  assert.equal(gone.length, 2, "both of his bodies are there");
  for (const far of gone) assert.ok(far < 0.002, `a corner of his head is drawn ${far.toFixed(4)} yd from the top of his neck`);
  // His eyes are where his head was.
  assert.ok(me.eye[2] > 1.6 && me.eye[2] < 2 && Math.hypot(me.eye[0] - qb.x, me.eye[1] - qb.y) < 0.5);
  // Nothing of his helmet in the picture: its three parts have no size.
  for (const part of skinned.group.children.filter((c) => c.isInstancedMesh)) assert.equal(Math.hypot(...part.instanceMatrix.array.slice(0, 3)), 0);
  // The stand-in is where his helmet would be, a helmet across, and only
  // the lights see it.
  const sh = standIn();
  assert.ok(sh.visible && sh.castShadow);
  assert.equal(sh.layers.mask, 1 << m.skinned.SHADOW_LAYER);
  sh.updateMatrixWorld(true);
  const at = new THREE.Vector3().setFromMatrixPosition(sh.matrixWorld);
  assert.ok(at.distanceTo(new THREE.Vector3(...me.eye)) < 0.2, `the stand-in is ${at.distanceTo(new THREE.Vector3(...me.eye)).toFixed(2)} yd from his eyes`);
  const across = new THREE.Vector3().setFromMatrixScale(sh.matrixWorld).x;
  assert.ok(across > 0.1 && across < 0.25, `the stand-in is scaled ${across.toFixed(3)}`);

  // Drawn from outside again, the same man has his head back.
  skinned.update([{ p: qb, pose, uni, near: true }], 1);
  for (const far of reach()) assert.ok(far > 0.1, `his head reaches ${far.toFixed(3)} yd from the top of his neck`);
  assert.ok(!standIn().visible);
  for (const part of skinned.group.children.filter((c) => c.isInstancedMesh)) assert.ok(Math.hypot(...part.instanceMatrix.array.slice(0, 3)) > 0.1);
});

test("a camera carried above his eyes takes the ball he holds in the pocket up with it: for the man it sits in and nobody else, with his hands on it; and told nothing, he carries it where he did", async () => {
  const m = await load();
  const lib = m.captured.parseClips(bytes("mocap.bin"));
  const state = m.engine.createSnap(snapSetup(m));
  m.engine.command(state, { type: "snap" });
  for (let i = 0; i < 70; i++) m.engine.step(state);
  const qb = state.qb;
  // The same moment in the pocket, as each camera has the world pose it.
  const poseOf = (p, ctx) => {
    const motion = m.motion.createMotion();
    let pose;
    for (let i = 0; i < 40; i++) pose = motion.pose(p, { state, snap: i === 0, ...ctx }, i / 60);
    return pose;
  };
  const own = poseOf(qb, { eyes: qb.id });
  assert.equal(own.kind, "pocket");
  // Told nothing, or told the camera is at his eyes: the carry is where it was.
  assert.deepEqual(poseOf(qb, { eyes: qb.id, eyesUp: 0 }), own);
  assert.deepEqual(poseOf(qb, { eyes: qb.id, eyesUp: undefined }), own);
  for (const h of [0, 1]) assert.ok(own.hands[h][2] > 1.35 && own.hands[h][2] < 1.5, `his hand is at ${own.hands[h][2].toFixed(2)} yd`);
  // A fifth of a yard above them: his hands are that much higher, no
  // farther out and no farther apart. Nothing else of him moves: it is the
  // camera that is higher, not the man.
  const up = poseOf(qb, { eyes: qb.id, eyesUp: 0.2 });
  for (const h of [0, 1]) {
    assert.ok(Math.abs(up.hands[h][2] - own.hands[h][2] - 0.2) < 0.01, `hand ${h} is ${(up.hands[h][2] - own.hands[h][2]).toFixed(3)} yd higher`);
    assert.ok(Math.abs(up.hands[h][0] - own.hands[h][0]) < 0.005 && Math.abs(up.hands[h][1] - own.hands[h][1]) < 0.005, `hand ${h} moved out or across`);
  }
  assert.deepEqual({ ...up, hands: null }, { ...own, hands: null });
  // No higher than his arms take it, and never lower than it was.
  const most = poseOf(qb, { eyes: qb.id, eyesUp: 1 });
  for (const h of [0, 1]) assert.ok(Math.abs(most.hands[h][2] - own.hands[h][2] - 0.25) < 0.01, `asked a yard up, hand ${h} is ${(most.hands[h][2] - own.hands[h][2]).toFixed(3)} yd higher`);
  assert.deepEqual(poseOf(qb, { eyes: qb.id, eyesUp: -0.3 }), own);
  // Only for the man the camera sits in: from any other camera, and for
  // every other player, it changes nothing.
  assert.deepEqual(poseOf(qb, { eyesUp: 0.2 }), poseOf(qb, {}));
  assert.deepEqual(poseOf(qb, { eyes: "o_C", eyesUp: 0.2 }), poseOf(qb, { eyes: "o_C" }));
  for (const p of [...state.offense, ...state.defense]) if (p !== qb) assert.deepEqual(poseOf(p, { eyes: qb.id, eyesUp: 0.2 }), poseOf(p, { eyes: qb.id }), `${p.id} is posed another way`);

  // Drawn on recorded legs through a drop and a throw, from the gun and
  // from under center, the camera coming up with his drop as first person
  // brings it (none at the snap, all of it by the top of the drop, held
  // through the throw).
  const drawn = (setup, most, throwAt) => {
    const st = m.engine.createSnap({ ...snapSetup(m), ...setup });
    const motion = m.motion.createMotion();
    const captured = m.captured.createCaptured(lib);
    const q = st.qb;
    let now = 0;
    let was = null;
    let thrown = false;
    const rows = [];
    const frame = (snap) => {
      const k = clampTo(st.t / Math.max(0.4, st.drop.setTime), 0, 1);
      const eyesUp = most * k * k * (3 - 2 * k);
      const ctx = { state: st, snap, eyes: q.id, eyesUp };
      const pose = motion.pose(q, ctx, now);
      const J = captured.joints({ p: q, pose, x: q.x, y: q.y }, ctx, now, 1);
      now += 1 / 60;
      const ball = m.rig.ballInHands(J, pose);
      const out = (ball[0] - J.head[0]) * Math.cos(pose.face) + (ball[1] - J.head[1]) * Math.sin(pose.face);
      const rel = J.arms.map((A) => [0, 1, 2].map((i) => A.hand[i] - J.pelvis[i]));
      const speed = was && !snap ? Math.max(...rel.map((r, h) => dist(r, was[h]) * 60)) : 0;
      was = rel;
      const bend = J.arms.map((A) => {
        const [u, f, whole] = [dist(A.sh, A.elbow), dist(A.elbow, A.hand), dist(A.sh, A.hand)];
        return (Math.acos(clampTo((u * u + f * f - whole * whole) / (2 * u * f), -1, 1)) * 180) / Math.PI;
      });
      const mid = [0, 1, 2].map((i) => (J.arms[0].hand[i] + J.arms[1].hand[i]) / 2);
      // (The top of the ball under level, from the camera: over the middle of his head.)
      return { t: st.t, kind: pose.kind, head: J.head[2] / J.k, out: out / J.k, under: Math.atan2(J.head[2] + eyesUp * J.k - ball[2] - 0.12 * J.k, out), apart: dist(J.arms[0].hand, J.arms[1].hand) / J.k, off: dist(ball, mid) / J.k, bend, speed, full: eyesUp >= most * 0.95 };
    };
    for (let i = 0; i < 20; i++) frame(i === 0);
    m.engine.command(st, { type: "snap" });
    // (As long after the top of the drop as it was on the earlier clock.)
    const later = st.clock ? Math.max(0, st.clock.shift) : 0;
    for (let i = 0; i < 160 + later * 60 && st.phase !== "dead"; i++) {
      if (!thrown && st.t >= throwAt + later) thrown = m.engine.command(st, { type: "throw", id: st.reads[0].id, throwType: "bullet" }) || true;
      m.engine.step(st);
      rows.push(frame(false));
    }
    return rows;
  };
  const mean = (list) => list.reduce((a, v) => a + v, 0) / list.length;
  for (const [name, setup, throwAt] of [["from the gun", {}, 1.7], ["from under center", { formation: "iPro", concept: "yankee", auto: true }, 2.4]]) {
    const [low, high] = [drawn(setup, 0, throwAt), drawn(setup, 0.2, throwAt)];
    const held = (rows) => rows.filter((r) => r.kind === "pocket" && r.t > 0.45);
    const [a, b] = [held(low), held(high).filter((r) => r.full)];
    assert.ok(a.length > 50 && b.length > 20, `${name}: ${a.length} and ${b.length} frames in the pocket`);
    // He is no taller.
    for (let i = 0; i < low.length; i++) assert.ok(Math.abs(low[i].head - high[i].head) < 1e-6, `${name}: at ${low[i].t.toFixed(2)} s his head is ${(high[i].head - low[i].head).toFixed(3)} yd higher`);
    // From the camera the top of the ball is where it was in the picture
    // (left low it was 0.58 rad under level, out of the bottom of first
    // person's picture, which sees 0.56), as far out, and it stays there.
    const [was, is] = [mean(a.map((r) => r.under)), mean(b.map((r) => r.under))];
    assert.ok(Math.abs(is - was) < 0.03, `${name}: the top of the ball is ${is.toFixed(2)} rad under level from the camera, ${was.toFixed(2)} with the camera at his eyes`);
    for (const r of b) assert.ok(r.out > 0.36 && r.out < 0.56 && Math.abs(r.under - is) < 0.07, `${name}: at ${r.t.toFixed(2)} s the ball is ${r.out.toFixed(2)} yd out, its top ${r.under.toFixed(2)} rad under`);
    // His hands are on it: as far apart as on the ball where it was (to a
    // hundredth of a yard and a half: his throwing arm is at its full
    // length), the ball between them, and his other elbow bent.
    for (const r of b) {
      assert.ok(r.apart < 0.2 && r.off < 0.03, `${name}: at ${r.t.toFixed(2)} s his hands are ${r.apart.toFixed(3)} yd apart, the ball ${r.off.toFixed(3)} from between them`);
      assert.ok(Math.min(...r.bend) < 160, `${name}: at ${r.t.toFixed(2)} s both his arms are straight (${r.bend.map((v) => v.toFixed(0))} degrees)`);
    }
    assert.ok(Math.max(...a.map((r) => r.apart)) < 0.19);
    // And the throw from up there asks little more of his hands than
    // from where it was. Thrown straight from the carry (from the gun
    // here) they have less far to go. Loaded first (from under center
    // here, thrown once he is set), his front hand drops a fifth of a yard
    // further to where the load has it, and for one frame is a sixth
    // faster than it was.
    const [fastLow, fastHigh] = [low, high].map((rows) => Math.max(...rows.map((r) => r.speed)));
    assert.ok(low.some((r) => r.kind === "throw") && high.some((r) => r.kind === "throw"), `${name}: he never throws`);
    assert.equal(high.some((r) => r.kind === "load"), !!setup.formation, `${name}: he loads, or doesn't`);
    assert.ok(fastHigh <= fastLow * (setup.formation ? 1.2 : 1), `${name}: a hand moves ${fastHigh.toFixed(1)} yd/s against his hips with the camera up, ${fastLow.toFixed(1)} with it at his eyes`);
  }
});

test("from his own helmet the shovel flip comes up where he can see it", async () => {
  const m = await load();
  const THREE = m.three;
  const state = m.engine.createSnap({ ...snapSetup(m), los: 35, formation: "gunTrey", concept: "shovel", coverage: "cover1", kill: "stick", auto: true });
  const qb = state.qb;
  const [outside, own] = [m.motion.createMotion(), m.motion.createMotion()];
  const model = m.skinned.parseModel(bytes("player.bin"));
  const mat = () => new THREE.MeshBasicMaterial();
  const skinned = m.skinned.createSkinned({ model, capacity: 22, shadows: false, materials: { body: mat(), helmet: mat(), stripe: mat(), mask: mat() }, numbers: { material: mat(), version: 0, cell: () => [0, 0, 1, 1] } });
  const uni = { jersey: "#aa0000", pants: "#ffffff", socks: "#aa0000", helmet: "#aa0000", mask: "#ffffff", stripe: "#ffffff" };
  // How far below level each hand is from his eyes.
  const below = (pose, headless) => {
    const me = skinned.update([{ p: qb, pose, uni, near: true, headless }], 1).get(qb.id);
    return me.hands.map((h) => Math.atan2(me.eye[2] - h[2], Math.hypot(h[0] - me.eye[0], h[1] - me.eye[1])));
  };
  m.engine.command(state, { type: "snap" });
  const to = state.offense.find((p) => p.routeKey === "shovel");
  let pressed = false;
  const seen = { own: [], outside: [] };
  for (let i = 0; i < 400 && state.phase !== "dead"; i++) {
    if (!pressed && state.phase === "live" && state.t >= 0.5) {
      m.engine.command(state, { type: "throw", id: to.id, throwType: "bullet" });
      pressed = true;
    }
    m.engine.step(state);
    const ctx = { state, huddle: false, fallers: null, deadFor: 0, replay: false, snap: i === 0 };
    const [a, b] = [outside.pose(qb, ctx, i / 60), own.pose(qb, { ...ctx, eyes: qb.id }, i / 60)];
    const since = state.throwInfo ? state.t - state.throwInfo.t : -1;
    if (state.ball.state !== "air" || since < 0.08 || since > 0.3) continue;
    assert.equal(a.kind, "flip");
    assert.equal(b.kind, "flip");
    seen.outside.push(Math.max(...below(a, false)));
    seen.own.push(Math.max(...below(b, true)));
  }
  assert.ok(seen.own.length > 5, `only ${seen.own.length} frames of the flip`);
  // A 66 degree lens looking a few degrees down sees 37 below level, and
  // the bottom of that is behind his facemask. Drawn from outside, the push
  // is down there; from his helmet both hands are well inside it.
  const deg = (r) => ((r * 180) / Math.PI).toFixed(0);
  assert.ok(Math.max(...seen.own) < 0.58, `from his helmet a hand is ${deg(Math.max(...seen.own))} degrees below his eyes`);
  seen.own.forEach((own, n) => assert.ok(seen.outside[n] > own + 0.07, `frame ${n}: ${deg(own)} degrees below his eyes from his helmet, ${deg(seen.outside[n])} from outside`));
});

test("a camera in a player's eyes is carried with him over the ground", async () => {
  const { carried } = (await load()).world;
  // Aimed from where his eyes were; they have gone a third of a yard since.
  const close = (got, want) => assert.ok(got && got.length === 2 && Math.hypot(got[0] - want[0], got[1] - want[1]) < 1e-9, `${got} is not ${want}`);
  close(carried([20, 30], [20, 30, 1.8], [20.1, 29.7, 1.7]), [20.1, 29.7]);
  // A camera a little off his eyes keeps its offset.
  close(carried([20.05, 30], [20, 30, 1.8], [21, 31, 1.8]), [21.05, 31]);
  // One that isn't in his eyes (a film camera, a view lifted off him) stays.
  assert.equal(carried([20, 22], [20, 30, 1.8], [20.1, 29.7, 1.7]), null);
  // And so does one on the first frame, before anyone has said where they are.
  assert.equal(carried([20, 30], null, [20.1, 29.7, 1.7]), null);
});

test("the skinned player: his bones follow the joints he is given", async () => {
  const m = await load();
  const THREE = m.three;
  const model = m.skinned.parseModel(bytes("player.bin"));
  const lib = m.captured.parseClips(bytes("mocap.bin"));
  const mat = () => new THREE.MeshBasicMaterial();
  // The sheet of numbers: each number asked for gets a cell of its own.
  const asked = [];
  const numbers = { material: mat(), version: 0, cell: (side, num) => (asked.push(`${side}${num}`), [0.25, 0.5, 0.125, 0.25]) };
  const skinned = m.skinned.createSkinned({ model, capacity: 22, shadows: true, materials: { body: mat(), helmet: mat(), stripe: mat(), mask: mat() }, numbers });
  const uni = { jersey: "#aa0000", pants: "#ffffff", socks: "#aa0000", helmet: "#aa0000", mask: "#ffffff", stripe: "#ffffff" };
  // The last frame of a play: some standing, some running, one on the ground.
  const last = new Map();
  const state = play(m, lib, (p, pose, J) => last.set(p.id, { p, pose: { ...pose }, J, uni }));
  const list = [...state.offense, ...state.defense].map((p) => last.get(p.id));
  // Three of them are large on the screen.
  const big = new Set(list.slice(0, 3).map((it) => it.p.id));
  for (const it of list) it.near = big.has(it.p.id);
  const info = skinned.update(list, 1);
  assert.equal(info.size, 22);
  assert.deepEqual(skinned.drawn, { near: 3, far: 19 });
  // Every player's number was asked for once, and his plates are mapped
  // onto the cell he was given.
  assert.deepEqual([...asked].sort(), list.map((it) => `${it.p.side}${it.p.num}`).sort());
  for (const it of list) {
    const { uv } = partsOf(skinned, model, it.p.id).plate;
    for (let i = 0; i < uv.length; i += 2) assert.ok(uv[i] >= 0.25 - 1e-6 && uv[i] <= 0.375 + 1e-6 && uv[i + 1] >= 0.5 - 1e-6 && uv[i + 1] <= 0.75 + 1e-6);
  }
  // Asked again only when the sheet says it was painted again.
  skinned.update(list, 1);
  assert.equal(asked.length, 22);
  numbers.version++;
  skinned.update(list, 1);
  assert.equal(asked.length, 44);
  // Each of the three is drawn from his whole body, and his far copy only
  // throws his shadow. Everyone else is his far copy, in the picture and in
  // the shadows. Nobody has a whole body he never needed.
  const parts = (it) => partsOf(skinned, model, it.p.id);
  for (const it of list) {
    const { shows, whole } = parts(it);
    assert.deepEqual(shows, { far: !it.near, shadow: true, number: true, whole: it.near }, it.p.id);
    assert.equal(!!whole, it.near, it.p.id);
    if (whole) assert.ok(whole.layers.mask === 1 && !whole.castShadow && whole.geometry.index.count === model.tris * 3);
  }
  // Only the lights see what throws the shadows, and nothing in the picture
  // throws them again.
  const named = (name) => skinned.group.getObjectByName(name);
  assert.equal(named("body shadows").layers.mask, 1 << m.skinned.SHADOW_LAYER);
  assert.ok(named("body shadows").castShadow && !named("far bodies").castShadow && !named("numbers").castShadow);
  // All of the copies are one call when nobody near breaks the run, and all
  // of the shadows and the numbers always are.
  assert.equal(named("body shadows").geometry.groups.length, 1);
  assert.equal(named("numbers").geometry.groups.length, 1);
  // When they are small again their whole bodies are put away, not thrown
  // away, and the copies are back in the picture.
  const had = list.filter((it) => it.near).map((it) => parts(it).whole);
  for (const it of list) it.near = false;
  skinned.update(list, 1);
  assert.deepEqual(skinned.drawn, { near: 0, far: 22 });
  for (const it of list) assert.deepEqual(parts(it).shows, { far: true, shadow: true, number: true, whole: false }, it.p.id);
  assert.equal(named("far bodies").geometry.groups.length, 1);
  // Nobody to draw (the players are being drawn in code): all hidden.
  skinned.update([], 1);
  for (const it of list) assert.deepEqual(parts(it).shows, { far: false, shadow: false, number: false, whole: false }, it.p.id);
  for (const it of list) it.near = big.has(it.p.id);
  skinned.update(list, 1);
  assert.deepEqual(list.filter((it) => it.near).map((it) => parts(it).whole), had);
  const at = (it, name) => parts(it).bone(name);
  const gaps = [];
  list.forEach((it, n) => {
    const J = it.J;
    const who = `${it.p.id} ${it.pose.kind}`;
    const me = info.get(it.p.id);
    for (const pt of [me.head, me.eye, me.chest, me.hands[0], me.hands[1], me.ball]) assert.ok(pt.every(Number.isFinite), `finite ${who}`);
    // Each limb points the way the joints say, and the lower foot is where
    // theirs is.
    for (const [s, side] of [["l", 0], ["r", 1]]) {
      const leg = J.legs[side];
      const want = [leg.knee[0] - leg.hip[0], leg.knee[1] - leg.hip[1], leg.knee[2] - leg.hip[2]];
      const a = at(it, `thigh_${s}`);
      const b = at(it, `calf_${s}`);
      const got = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const cos = (want[0] * got[0] + want[1] * got[1] + want[2] * got[2]) / (Math.hypot(...want) * Math.hypot(...got));
      assert.ok(cos > 0.995, `thigh of ${who} is ${Math.acos(Math.min(1, cos)).toFixed(2)} rad off`);
    }
    // The middle of each palm is where the joints have the hand (his arm
    // is solved to it), short only when it is out of his reach.
    for (const side of [0, 1]) {
      const off = dist(me.hands[side], J.arms[side].hand);
      gaps.push(off / J.k);
      const sh = at(it, `upperarm_${side ? "r" : "l"}`);
      if (dist(sh, J.arms[side].hand) < 0.6 * J.k) assert.ok(off < 0.03 * J.k, `${side ? "right" : "left"} hand of ${who} is ${off.toFixed(3)} yd from where it is aimed`);
    }
    const low = Math.min(at(it, "foot_l")[2], at(it, "foot_r")[2]);
    assert.ok(Math.abs(low - Math.min(J.legs[0].ankle[2], J.legs[1].ankle[2])) < 0.02, `feet of ${who}`);
    assert.ok(dist(me.head, J.head) < 0.45 * J.k, `head of ${who}`);
  });
  gaps.sort((a, b) => a - b);
  assert.ok(gaps[Math.floor(gaps.length * 0.9)] < 0.03, `one hand in ten is ${gaps[Math.floor(gaps.length * 0.9)].toFixed(3)} yd or more off`);
});

// Before the snap, wired as the scene wires it: createBefore, the pose with
// what it gives (`led`), and the recorded motion. frame(ctx) draws every
// player and returns, by id, where he is drawn, what it gave, and his parts.
function lineWire(m, lib, state, scale = 1, drawn = true) {
  const motion = m.motion.createMotion();
  const captured = m.captured.createCaptured(lib);
  const before = drawn ? m.motion.createBefore() : null;
  let now = 0;
  const frame = (ctx) => {
    if (before) before.update(state, { now, cut: !!ctx.snap, scale });
    const out = new Map();
    for (const p of [...state.offense, ...state.defense]) {
      const led = before ? before.get(p.id) : null;
      const it = { p, pose: motion.pose(p, ctx, now, null, led), x: p.x + (led ? led.dx : 0), y: p.y + (led ? led.dy : 0), v: null };
      const J = captured.joints(it, ctx, now, scale);
      out.set(p.id, { x: it.x, y: it.y, k: J.k, led: led ? { dx: led.dx, dy: led.dy, stepping: led.stepping } : null, pts: { pelvis: [...J.pelvis], head: [...J.head], ankle0: [...J.legs[0].ankle], ankle1: [...J.legs[1].ankle], hand0: [...J.arms[0].hand], hand1: [...J.arms[1].hand] } });
    }
    now += 1 / 60;
    return out;
  };
  return { frame, before, now: () => now };
}

test("before the snap a defender takes with his feet the steps the simulation gives him, and at the snap finishes the one he is on: nothing of him jumps through a step, a shift's realignment or the snap", async () => {
  const m = await load();
  const lib = m.captured.parseClips(bytes("mocap.bin"));
  const { bookSetup } = await js("sim/playbooks.js");
  // The simulation moves a defender at the line in steps, one each half
  // second of the play clock, and has him stand still between (engine.js,
  // the tell's lattice). Two snaps that step:
  // - a defense showing two deep safeties and playing Cover 3, set at the
  //   line with 16 s on the clock: the men out of place leak to their real
  //   spots, 1.2 yd a tick at first and less than half a yard after. The
  //   ball is snapped a tenth of a second after a tick, with steps under way.
  // - the same from a shift-system book with 30 s on the clock: the offense
  //   shifts, the defense shows its real look for a second and goes back.
  // Each at life size and at the size the game draws its players on a
  // phone (1.6 times): a foot is put down where it was on the ground, not
  // where it was on the man.
  const LIMIT = { pelvis: 0.17, head: 0.27, ankle: 0.42, hand: 0.5 };
  const seen = { steps: 0, long: 0, short: 0, atSnap: 0, shifted: 0 };
  const offs = new Set();
  for (const [what, setup, ticks, size] of [
    ["a disguise", { playClock: 16 }, 366, 1],
    ["a disguise at phone size", { playClock: 16 }, 366, 1.6],
    ["a shift", { formation: "gunDoubles", playClock: 30, book: bookSetup("johnson", null), motion: { type: "shift" } }, 240, 1],
    ["a shift at phone size", { formation: "gunDoubles", playClock: 30, book: bookSetup("johnson", null), motion: { type: "shift" } }, 240, 1.6],
  ]) {
    const state = m.engine.createSnap({ ...snapSetup(m), seed: 3, los: 35, kill: "stick", shownShell: 2, auto: true, ...setup });
    m.engine.command(state, { type: "set" });
    const { frame } = lineWire(m, lib, state, size);
    let prev = frame({ state, snap: true });
    const sim = new Map(state.defense.map((d) => [d.id, [d.x, d.y]]));
    const rest = new Map(state.defense.map((d) => [d.id, Math.min(prev.get(d.id).pts.ankle0[2], prev.get(d.id).pts.ankle1[2])]));
    const open = [];
    // A step done (he has stopped, or the simulation has stepped him
    // again): how he was drawn then.
    const arrived = (st, v, at, i) => {
      st.done = true;
      // He is on his new spot (within his sway of it) before the next
      // tick's step.
      assert.ok(i - st.i <= 30 && Math.hypot(v.x - st.to[0], v.y - st.to[1]) < 0.13, `${at}: ${((i - st.i) / 60).toFixed(2)} s after a step of ${st.far.toFixed(2)} yd he is drawn ${Math.hypot(v.x - st.to[0], v.y - st.to[1]).toFixed(2)} yd from where it put him`);
      if (st.far >= 0.3) {
        seen.long++;
        assert.ok(Math.min(...st.up) > 0.04, `${at}: on a step of ${st.far.toFixed(2)} yd his feet come ${st.up.map((n) => n.toFixed(2)).join(" and ")} yd off the ground`);
      } else {
        seen.short++;
        assert.ok(Math.max(...st.up) > 0.03, `${at}: on a step of ${st.far.toFixed(2)} yd neither foot comes off the ground`);
      }
      // (As it looks on a man his size: of his size. A tenth of it, or
      // 15% of the way his feet go: the stance's own shifting of his feet
      // is half of that, and a step that was slid is all of it.)
      const slid = Math.max(...st.slid.map((n) => Math.hypot(n[0], n[1]))) / v.k;
      assert.ok(slid < Math.max(0.1, 0.15 * st.went), `${at}: on a step of ${st.far.toFixed(2)} yd his feet go ${st.went.toFixed(2)} yd between them, and one is slid ${slid.toFixed(2)} of his size over the ground`);
    };
    const started = new Map();
    const setOff = new Set();
    let snapped = null;
    for (let i = 0; i < ticks + 60; i++) {
      if (i === ticks) {
        m.engine.command(state, { type: "snap" });
        snapped = i;
      }
      m.engine.step(state);
      const cur = frame({ state, snap: false });
      const presnap = state.phase === "presnap";
      for (const d of state.defense) {
        const [v, w] = [cur.get(d.id), prev.get(d.id)];
        const at = `${what}, ${d.id}, ${(i / 60).toFixed(2)} s`;
        // The simulation's step: he is somewhere else, either a discrete tell
        // step (standing still) or smooth shift realignment (running at vx,vy).
        const was = sim.get(d.id);
        const far = presnap ? Math.hypot(d.x - was[0], d.y - was[1]) : 0;
        const sp = Math.hypot(d.vx, d.vy);
        sim.set(d.id, [d.x, d.y]);
        if (far > 0.02 && sp < 1e-9) {
          assert.ok(far < 1.21, `${at}: the simulation steps him ${far.toFixed(2)} yd`);
          // (The step before it is over: he had got to where it put him.)
          for (const st of open) if (st.id === d.id && !st.done) arrived(st, w, at, i - 1);
          open.push({ id: d.id, i, far, to: [d.x, d.y], slid: [[0, 0], [0, 0]], up: [0, 0], went: 0, done: false });
          started.set(d.id, (started.get(d.id) || new Set()).add(i));
          seen.steps++;
          if (state.shifts) seen.shifted++;
        } else if (far > 0.02) {
          assert.ok(Math.abs(far - sp / 60) < 0.03, `${at}: running realignment jumped ${far.toFixed(2)} yd vs ${(sp / 60).toFixed(2)} yd`);
          for (const st of open) if (st.id === d.id && !st.done) st.done = true;
        }
        // Nothing of him jumps. (Less his own running, in realignment or live.)
        const own = sp / 60;
        for (const [name, pt] of Object.entries(v.pts)) {
          const goes = dist(pt, w.pts[name]) - own;
          assert.ok(goes < LIMIT[name.replace(/\d$/, "")] * v.k, `${at}${presnap ? "" : " (after the snap)"}: his ${name} goes ${goes.toFixed(2)} yd in a frame`);
        }
        // His feet take it, from when he sets off (a moment after the
        // simulation's tick, each man in his own time) to when he is there.
        // On a step of a third of a yard or more each foot comes off the
        // ground, and neither is slid over it (a foot within 0.02 yd of
        // where it rests is on the ground: how far it is moved while it
        // is there, all told).
        for (const st of open) {
          if (st.id !== d.id || st.done || !presnap) continue;
          const stepping = !!v.led && v.led.stepping;
          [0, 1].forEach((f) => {
            const [a, b] = [v.pts[`ankle${f}`], w.pts[`ankle${f}`]];
            st.went += Math.hypot(a[0] - b[0], a[1] - b[1]);
            if (a[2] < rest.get(d.id) + 0.02 && b[2] < rest.get(d.id) + 0.02) {
              st.slid[f][0] += a[0] - b[0];
              st.slid[f][1] += a[1] - b[1];
            }
            st.up[f] = Math.max(st.up[f], a[2] - rest.get(d.id));
          });
          if (!stepping && i - st.i >= 2) arrived(st, v, at, i);
        }
        // (When he sets off: the first frame his body is moved after a
        // tick. The men who step don't all set off on the same frame.)
        const tick = [...(started.get(d.id) || [])].pop();
        if (presnap && tick !== undefined && i - tick < 12 && !setOff.has(`${d.id} ${tick}`) && Math.hypot(v.x - w.x, v.y - w.y) > 0.004) {
          setOff.add(`${d.id} ${tick}`);
          offs.add(i - tick);
        }
        // At the snap he finishes the step he is on: under way then, and
        // done half a second later.
        if (i === snapped && v.led && v.led.stepping) seen.atSnap++;
        if (snapped !== null && i === snapped + 30) assert.ok(!v.led || (!v.led.stepping && Math.hypot(v.led.dx, v.led.dy) < 1e-9), `${at}: half a second after the snap he is still drawn ${v.led ? Math.hypot(v.led.dx, v.led.dy).toFixed(2) : 0} yd from where the simulation has him`);
      }
      prev = cur;
    }
  }
  // (All of it was there to be checked.)
  assert.ok(seen.steps > 120 && seen.long >= 40 && seen.short > 30 && seen.atSnap >= 4 && seen.shifted >= 16, JSON.stringify(seen));
  assert.ok(offs.size >= 4, `the men who step set off ${[...offs].sort((a, b) => a - b).join(", ")} frames after the tick`);
});

test("the defense at the line sways, and it is the picture's: made of a man's id and the picture's clock, the same whatever the snap's dice, his feet where they were under it, gone a third of a second after the snap, and nothing of it reaches the simulation", async () => {
  const m = await load();
  const lib = m.captured.parseClips(bytes("mocap.bin"));
  const snap = (seed, coverage) => m.engine.createSnap({ ...snapSetup(m), seed, los: 35, kill: "stick", coverage, playClock: 30, auto: false });

  // Two snaps with other dice and another coverage, set at the line at the
  // same moment of the picture: a tackle sways the same in both.
  const [a, b] = [snap(3, "cover3"), snap(77, "cover1")];
  const [wa, wb] = [m.motion.createBefore(), m.motion.createBefore()];
  const crossings = { n: 0, was: 0 };
  let most = 0;
  for (let i = 0; i < 480; i++) {
    const now = 20 + i / 60;
    for (const s of [a, b]) {
      // (In the huddle for half a second, where nobody sways.)
      if (i === 30) m.engine.command(s, { type: "set" });
      m.engine.step(s);
    }
    wa.update(a, { now, cut: i === 0 });
    wb.update(b, { now, cut: i === 0 });
    const [la, lb] = [wa.get("d_LDT"), wb.get("d_LDT")];
    if (i < 30) assert.ok(!la && !lb, "a tackle sways in the huddle");
    else {
      const dx = la ? la.dx : 0;
      assert.ok(Math.abs(dx - (lb ? lb.dx : 0)) < 1e-12, `${(i / 60).toFixed(2)} s: on other dice he sways ${(lb ? lb.dx : 0).toFixed(3)} yd where he swayed ${dx.toFixed(3)}`);
      assert.ok(!la || Math.abs(la.dy) < 1e-12, "he sways up and down the field");
      // It comes in over half a second, and is 0.12 yd either way on a
      // sine of 1.7 radians a second: his id and the clock, nothing else.
      const came = Math.min(1, (i - 30) / 30);
      const want = Math.sin(now * 1.7 + "d_LDT".length) * 0.12 * came * came * (3 - 2 * came);
      assert.ok(Math.abs(dx - want) < 1e-9, `${(i / 60).toFixed(2)} s: he sways ${dx.toFixed(4)} yd, and his id and the clock make it ${want.toFixed(4)}`);
      most = Math.max(most, Math.abs(dx));
      if (dx * crossings.was < 0) crossings.n++;
      if (dx) crossings.was = dx;
    }
  }
  assert.ok(most > 0.119 && crossings.n >= 3 && crossings.n <= 5, `he sways ${most.toFixed(3)} yd at the most and crosses over ${crossings.n} times in seven and a half seconds`);

  // Drawn, at life size and at a phone's: his hips go with it and his feet
  // stay where they were. Then the ball is snapped, and a third of a second
  // on nobody is swayed.
  for (const size of [1, 1.6]) {
  const state = snap(3, "cover3");
  m.engine.command(state, { type: "set" });
  const { frame } = lineWire(m, lib, state, size);
  const first = frame({ state, snap: true });
  const span = { hips: [Infinity, -Infinity], feet: 0 };
  for (let i = 0; i < 300; i++) {
    m.engine.step(state);
    const v = frame({ state, snap: false }).get("d_LDT");
    span.hips = [Math.min(span.hips[0], v.pts.pelvis[0]), Math.max(span.hips[1], v.pts.pelvis[0])];
    for (const f of ["ankle0", "ankle1"]) span.feet = Math.max(span.feet, Math.hypot(v.pts[f][0] - first.get("d_LDT").pts[f][0], v.pts[f][1] - first.get("d_LDT").pts[f][1]));
  }
  assert.ok(span.hips[1] - span.hips[0] > 0.2 && span.feet < 0.04, `at ${size} times life size, in five seconds his hips sway over ${(span.hips[1] - span.hips[0]).toFixed(2)} yd and a foot goes ${span.feet.toFixed(2)} yd from where it was`);
  m.engine.command(state, { type: "snap" });
  let prev = null;
  for (let i = 0; i < 30; i++) {
    m.engine.step(state);
    const cur = frame({ state, snap: false });
    for (const d of state.defense) {
      const v = cur.get(d.id);
      if (i >= 18) assert.ok(!v.led || Math.hypot(v.led.dx, v.led.dy) < 1e-9, `${d.id} is still swayed ${v.led ? Math.abs(v.led.dx).toFixed(3) : 0} yd ${((i + 1) / 60).toFixed(2)} s after the snap`);
      // (And it goes out, it isn't dropped: less his own running, he is
      // drawn no further from the frame before than the sway goes.)
      if (prev) assert.ok(Math.hypot(v.x - prev.get(d.id).x, v.y - prev.get(d.id).y) - Math.hypot(d.vx, d.vy) / 60 < 0.02, `${d.id} is moved ${Math.hypot(v.x - prev.get(d.id).x, v.y - prev.get(d.id).y).toFixed(3)} yd in a frame as the sway goes out`);
    }
    prev = cur;
  }
  }

  // Nothing of it reaches the simulation. Drawing a snap writes nothing to
  // it, and a snap that is drawn every frame plays, step for step, as the
  // same snap not drawn at all: a disguised defense, set at the line for
  // three seconds of steps and sway, snapped and thrown.
  const twin = () => m.engine.createSnap({ ...snapSetup(m), seed: 9, los: 35, kill: "stick", shownShell: 2, playClock: 16, auto: true });
  const [shown, dark] = [twin(), twin()];
  const picture = lineWire(m, lib, shown);
  const all = (s) => [...s.offense, ...s.defense].flatMap((p) => [p.x, p.y, p.vx, p.vy, p.facing]);
  for (const s of [shown, dark]) m.engine.command(s, { type: "set" });
  picture.frame({ state: shown, snap: true });
  for (let i = 0; i < 1200 && shown.phase !== "dead"; i++) {
    if (i === 180) for (const s of [shown, dark]) m.engine.command(s, { type: "snap" });
    for (const s of [shown, dark]) m.engine.step(s);
    const was = all(shown);
    picture.frame({ state: shown, snap: false });
    assert.deepEqual(all(shown), was, `drawing the frame at ${(i / 60).toFixed(2)} s moved a player in the simulation`);
    assert.deepEqual(all(shown), all(dark), `${(i / 60).toFixed(2)} s: the snap that is drawn and the one that is not have come apart`);
    assert.deepEqual([shown.phase, shown.t, shown.ball.x, shown.ball.y], [dark.phase, dark.t, dark.ball.x, dark.ball.y]);
  }
  assert.ok(shown.phase === "dead" && dark.phase === "dead" && shown.result.kind === dark.result.kind, "the play was played out");
});

test("before the snap each position takes its own stance from tape, with seeded differences and planted hands kept on the turf", async () => {
  const m = await load();
  const lib = m.captured.parseClips(bytes("mocap.bin"));
  const snap = (formation, coverage = "cover3", seed = 7) =>
    m.engine.createSnap({ ...snapSetup(m), seed, los: 35, formation, concept: "stick", kill: "verts", coverage, auto: true });
  const posed = (state) => {
    const motion = m.motion.createMotion();
    const out = new Map();
    for (const p of [...state.offense, ...state.defense]) {
      const pose = motion.pose(p, { state, snap: true }, 0);
      const build = m.rig.buildOf(p);
      const J = m.rig.solve(pose, p, build, 1);
      out.set(p.id, { p, pose, build, J });
    }
    return out;
  };
  const handZ = (it, i) => it.J.arms[i].hand[2] / it.build.h;
  const footSpan = (it) => Math.abs(it.pose.feet[0][0] - it.pose.feet[1][0]);
  const footWidth = (it) => Math.abs(it.pose.feet[0][1] - it.pose.feet[1][1]);
  const inSide = (p, s) => (p.side === "O" ? (p.x < s.ballX ? 1 : -1) : p.x < s.ballX ? -1 : 1);

  // Shotgun trips vs Cover 3: OL split (2-pt tackles, 3-pt guards, center over ball),
  // DL split (3-tech 3-pt vs 4-pt nose), EDGE split (stand-up vs wide hand-down),
  // upright LBs, deep upright FS vs box SS, off open-hipped CBs, sprinter WRs, upright gun QB & offset RB.
  const sGun = snap("gunTrips", "cover3", 7);
  const g = posed(sGun);
  const lt = g.get("o_LT"), rt = g.get("o_RT"), lg = g.get("o_LG"), rg = g.get("o_RG"), c = g.get("o_C");
  for (const ot of [lt, rt]) {
    assert.equal(ot.pose.kind, "two");
    assert.ok(ot.pose.pelvisZ > lg.pose.pelvisZ + 0.12 && ot.pose.pitch < lg.pose.pitch - 0.45, "tackle sits higher in two points than guard");
    assert.ok(handZ(ot, 0) > 0.5 && handZ(ot, 1) > 0.5, "tackle keeps both hands off the turf");
    assert.ok(footSpan(ot) > 0.25, "tackle staggers outside foot back");
  }
  for (const og of [lg, rg]) {
    assert.equal(og.pose.kind, "three");
    const outIdx = inSide(og.p, sGun) > 0 ? 0 : 1;
    assert.ok(handZ(og, outIdx) < 0.15 && handZ(og, 1 - outIdx) > 0.35, "guard plants outside hand on turf and rests inside hand on thigh");
  }
  assert.equal(c.pose.kind, "three");
  assert.ok(footWidth(c) > 0.5 && handZ(c, 1) < 0.18 && Math.abs(c.pose.hands[1][1]) < 0.12 && handZ(c, 0) > 0.35, "center straddles ball with snapping hand down");

  // Nose in four points (both hands on turf), 3-tech in three points (one hand on turf).
  const nose = g.get("d_RDT"), dt = g.get("d_LDT");
  assert.equal(nose.pose.kind, "three");
  assert.ok(handZ(nose, 0) < 0.15 && handZ(nose, 1) < 0.15, "nose plants both hands on turf");
  assert.equal(dt.pose.kind, "three");
  assert.ok((handZ(dt, 0) < 0.15) !== (handZ(dt, 1) < 0.15), "3-tech plants one hand on turf");

  // Edges with one inline TE (gunDoubles): TE-side stands in two points, open-side puts inside hand down.
  const sDbl = snap("gunDoubles", "cover3", 7);
  const dbl = posed(sDbl);
  const eStand = dbl.get("d_RE"), eDown = dbl.get("d_LE");
  assert.equal(eStand.pose.kind, "lb");
  assert.ok(eStand.pose.pelvisZ > 0.8 && handZ(eStand, 0) > 0.6 && handZ(eStand, 1) > 0.6, "stand-up edge stays in two points");
  assert.equal(eDown.pose.kind, "three");
  assert.ok((handZ(eDown, 0) < 0.15) !== (handZ(eDown, 1) < 0.15), "wide edge puts one hand on turf");
  assert.equal(dbl.get("o_Y").pose.kind, "two", "shotgun inline TE stays in two points");

  // Linebackers upright with loose arms; mugged A-gap LB (cover0) stands tall over the line.
  const mike = g.get("d_MIKE"), will = g.get("d_WILL");
  for (const lb of [mike, will]) {
    assert.equal(lb.pose.kind, "lb");
    assert.ok(lb.pose.pitch < 0.4 && lb.pose.pelvisZ > 0.88, "off-ball LB stands upright");
    assert.ok(footWidth(lb) > 0.45 && handZ(lb, 0) > 0.8 && handZ(lb, 1) > 0.8, "off-ball LB keeps wide feet and loose arms");
  }
  const mug = posed(snap("gunDoubles", "cover0", 7)).get("d_MIKE");
  assert.equal(mug.pose.kind, "lb");
  assert.ok(mug.pose.pitch < 0.32 && mug.pose.pelvisZ > 0.9, "mugged A-gap LB stands tall");

  // Safeties: deep shell nearly straight upright, taller than box safety.
  const fs = g.get("d_FS"), ss = g.get("d_SS");
  assert.ok(fs.pose.pitch < 0.18 && fs.pose.pelvisZ > 0.95, "deep safety stands nearly straight upright");
  assert.ok(ss.pose.pitch > fs.pose.pitch + 0.08 && ss.pose.pitch < 0.38, "box safety flexes lower than deep safety");

  // Corners: off CB open-hipped inward vs press CB square and lower.
  const cbOff = g.get("d_LCB"), cbPress = posed(snap("gunDoubles", "cover0", 7)).get("d_LCB");
  assert.ok(Math.abs(cbOff.pose.twist) > 0.45 && cbOff.pose.twist * -inSide(cbOff.p, sGun) > 0, "off CB opens hips inward toward the ball");
  assert.ok(cbOff.pose.pitch < cbPress.pose.pitch - 0.04 && Math.abs(cbPress.pose.twist) < 0.05, "press CB squares up and sits lower than off CB");

  // Receivers: on-ball sprinter stagger looking inside, taller slot/off stance, split TE receiver stance.
  const wrOn = g.get("o_X"), wrOff = dbl.get("o_H");
  assert.ok(footSpan(wrOn) > 0.5 && wrOn.pose.headYaw * inSide(wrOn.p, sGun) > 0.35, "on-ball WR holds sprinter stagger looking inside");
  assert.ok(wrOff.pose.pitch < wrOn.pose.pitch - 0.1 && wrOff.pose.pelvisZ > wrOn.pose.pelvisZ, "slot/off WR stands taller than on-ball WR");
  assert.equal(posed(snap("gunBunch", "cover3", 7)).get("o_Y").pose.kind, "wr", "split/slot TE uses upright receiver stance");

  // Under center vs shotgun: QB hinge, inline TE 3-pt, deep singleback RB, I-form 3-pt FB vs gun-split 2-pt FB.
  const sUc = snap("aceTwins", "cover3", 7);
  const uc = posed(sUc);
  assert.equal(g.get("o_QB").pose.kind, "qbGun");
  assert.equal(uc.get("o_QB").pose.kind, "qbUnder");
  assert.ok(g.get("o_QB").pose.pitch < 0.18 && uc.get("o_QB").pose.pitch > 0.55, "shotgun QB upright vs under-center QB hinged");
  assert.ok(uc.get("o_RB").pose.pitch < g.get("o_RB").pose.pitch - 0.06, "deep singleback RB stands taller than gun offset RB");
  assert.equal(uc.get("o_F").pose.kind, "three", "under-center inline TE puts hand down");
  assert.equal(posed(snap("iPro", "cover3", 7)).get("o_F").pose.kind, "three", "I-form FB takes three-point stance");
  assert.equal(posed(snap("gunSplit21", "cover3", 7)).get("o_F").pose.kind, "rb", "gun-split FB takes two-point stance");

  // Seeded man-to-man differences inside a position group, deterministic by id.
  assert.notEqual(lt.pose.pitch, rt.pose.pitch, "left and right tackles differ slightly from id seed");
  assert.notEqual(lg.pose.pitch, rg.pose.pitch, "left and right guards differ slightly from id seed");
  assert.notEqual(mike.pose.pitch, will.pose.pitch, "off-ball LBs differ slightly from id seed");
  assert.equal(posed(sGun).get("o_LT").pose.pitch, lt.pose.pitch, "seeded differences repeat deterministically");

  // Zero IK clamping on any hand-down stance, and both hands of the 4-pt nose stay planted on turf through idle sway.
  for (const it of [...g.values(), ...uc.values(), ...dbl.values()]) {
    for (let i = 0; i < 2; i++) {
      const wantZ = it.pose.hands[i][2] * it.build.h;
      assert.ok(Math.abs(it.J.arms[i].hand[2] - wantZ) < 0.03, `${it.p.id} hand ${i} reaches target height without clamping`);
    }
  }
  const sSway = snap("gunTrips", "cover3", 3);
  m.engine.command(sSway, { type: "set" });
  const { frame } = lineWire(m, lib, sSway, 1);
  const first = frame({ state: sSway, snap: true });
  let hipMin = Infinity, hipMax = -Infinity, handDrift = 0;
  for (let i = 0; i < 240; i++) {
    m.engine.step(sSway);
    const v = frame({ state: sSway, snap: false }).get("d_RDT");
    hipMin = Math.min(hipMin, v.pts.pelvis[0]);
    hipMax = Math.max(hipMax, v.pts.pelvis[0]);
    for (const h of ["hand0", "hand1"]) handDrift = Math.max(handDrift, Math.hypot(v.pts[h][0] - first.get("d_RDT").pts[h][0], v.pts[h][1] - first.get("d_RDT").pts[h][1]));
  }
  assert.ok(hipMax - hipMin > 0.2 && handDrift < 0.04, `4-pt nose hips sway ${(hipMax - hipMin).toFixed(2)} yd while both hands stay planted within ${handDrift.toFixed(3)} yd`);
});

test("team-seeded builds: pre-snap steps/sway and the eye guard use each player's team build rather than the slot alone", async () => {
  const m = await load();
  const lib = m.captured.parseClips(bytes("mocap.bin"));
  const { buildOf } = await js("gameday/looks.js");

  // MIN and PHI give d_RE contrasting team-seeded builds (MIN heavy/compact vs PHI tall/lean).
  const sample = { id: "d_RE", pos: "DL", label: "DE" };
  const bMin = buildOf(sample, "MIN");
  const bPhi = buildOf(sample, "PHI");
  assert.ok(bPhi.h - bMin.h > 0.08 && bMin.d - bPhi.d > 0.12, `expected contrasting d_RE builds (MIN h=${bMin.h.toFixed(3)} d=${bMin.d.toFixed(3)}, PHI h=${bPhi.h.toFixed(3)} d=${bPhi.d.toFixed(3)})`);

  // Pre-snap sway and step feet stay pinned to the turf under the team-seeded drawn body.
  for (const team of ["MIN", "PHI"]) {
    const state = m.engine.createSnap({ ...snapSetup(m), seed: 7, los: 35, formation: "gunTrips", concept: "stick", coverage: "cover3", playClock: 16, shownShell: 2, auto: true });
    m.engine.command(state, { type: "set" });
    const motion = m.motion.createMotion();
    const captured = m.captured.createCaptured(lib);
    const before = m.motion.createBefore();
    const uni = { team };
    const scale = 1.6;
    const b = buildOf(state.byId.d_RE, uni);
    before.update(state, { now: 0, cut: true, scale, defense: uni });
    const d = state.byId.d_RE;
    const x0 = d.x;
    const y0 = d.y;
    const stepX = 0.28;
    d.x += stepX;
    // Single-foot step begins at t = 0.05; mid-step at t = 0.22 the planted foot (z === 0) stays at x0.
    before.update(state, { now: 0.05, cut: false, scale, defense: uni });
    const led = before.get(d.id);
    const it = { p: d, uni, build: b, pose: motion.pose(d, { state, snap: false }, 0.05, null, led), x: d.x + led.dx, y: d.y + led.dy, v: null };
    const J = captured.joints(it, { state, snap: false }, 0.05, scale);
    before.update(state, { now: 0.22, cut: false, scale, defense: uni });
    const mid = before.get(d.id);
    assert.ok(mid.feet[0][2] === 0 || mid.feet[1][2] === 0, `${team} d_RE has one planted foot mid-step`);
    const planted = mid.feet[0][2] === 0 ? 0 : 1;
    const worldDelta = mid.dx + mid.feet[planted][0] * J.k;
    assert.ok(Math.abs(worldDelta - -stepX) < 1e-6, `${team} d_RE planted foot landed at ${worldDelta.toFixed(4)} yd instead of ${(-stepX).toFixed(4)} yd`);
    // Also verify captured.joints falls back to buildOf(p, it.uni) when it.build is omitted.
    const itNoBuild = { p: d, uni, pose: motion.pose(d, { state, snap: false }, 0.05, null, led), x: x0, y: y0, v: null };
    const J2 = captured.joints(itNoBuild, { state, snap: true }, 0.05, scale);
    assert.ok(Math.abs(J2.k - scale * b.h) < 1e-9, `${team} d_RE captured fallback scale ${J2.k} !== ${scale * b.h}`);
  }

  // Eye guard reads each player's team-seeded thickness instead of slot-only buildOf(it.p),
  // even when it.build has not been cached on the item yet.
  const state = m.engine.createSnap({ ...snapSetup(m), seed: 7, los: 35, formation: "gunTrips", concept: "stick", coverage: "cover3", auto: true });
  const qb = state.qb;
  const re = state.byId.d_RE;
  const motion = m.motion.createMotion();
  const clearDist = (team, explicitBuild) => {
    const captured = m.captured.createCaptured(lib);
    const guard = m.captured.createEyeGuard();
    const uni = { team };
    const qIt = { p: qb, uni: { team: "PIT" }, build: buildOf(qb, "PIT"), pose: motion.pose(qb, { state, snap: true }, 0), x: qb.x, y: qb.y, v: null };
    const dIt = { p: re, uni, pose: motion.pose(re, { state, snap: true }, 0), x: qb.x, y: qb.y + 0.28, v: null };
    qIt.J = captured.joints(qIt, { state, snap: true }, 0, 1);
    dIt.J = captured.joints(dIt, { state, snap: true }, 0, 1);
    if (explicitBuild) dIt.build = explicitBuild;
    else delete dIt.build;
    dIt.J = { ...dIt.J, k: 1, hips: [dIt.x, dIt.y, 0.9], chest: [dIt.x, dIt.y, 1.35], head: [dIt.x, dIt.y, 1.7] };
    const eye = [qIt.J.head[0], qIt.J.head[1], 1.15];
    guard.clear([qIt, dIt], qb.id, 0, eye);
    return dIt.y - (qb.y + 0.28);
  };
  const pushMin = clearDist("MIN");
  const pushPhi = clearDist("PHI");
  const pushMinExact = clearDist("MIN", buildOf(re, "MIN"));
  const pushSlotOnly = clearDist("MIN", buildOf(re));
  assert.ok(pushMin > pushPhi + 0.015, `expected heavier MIN d_RE (${pushMin.toFixed(4)} yd) to clear further than leaner PHI d_RE (${pushPhi.toFixed(4)} yd)`);
  assert.ok(Math.abs(pushMin - pushMinExact) < 1e-9, `partsOf team build (${pushMin.toFixed(6)}) must match explicit buildOf(p, uni) (${pushMinExact.toFixed(6)})`);
  assert.ok(Math.abs(pushMin - pushSlotOnly) > 0.005, `partsOf team build (${pushMin.toFixed(4)}) should differ from slot-only (${pushSlotOnly.toFixed(4)})`);
});

test("dead-ball cast resolves fumble recoverer and spot and handles every simulation result kind without null crashes", async () => {
  const m = await load();
  const { createAfter, createMotion, whoFalls, wonBy, takerOf, ballHolder, tackleEase, shoveEase } = m.motion;

  // Step a dead play through both broadcast (QB1 / HC1) and first-person
  // helmet views, asserting every non-eyes player gets a valid non-null
  // record and pose with finite coordinates.
  const exercise = (label, state, { frames = 180, expectWon = undefined, expectHolder = undefined } = {}) => {
    if (expectWon !== undefined) assert.equal(wonBy(state), expectWon, `${label}: wonBy`);
    const holder = ballHolder(state);
    assert.ok(holder, `${label}: ballHolder must not be null`);
    if (expectHolder !== undefined) assert.equal(holder.id, expectHolder, `${label}: ballHolder id`);

    const fallers = whoFalls(state);
    assert.ok(fallers instanceof Set, `${label}: whoFalls`);
    assert.doesNotThrow(() => tackleEase(state, fallers, 0.2), `${label}: tackleEase`);
    assert.doesNotThrow(() => shoveEase(state, 0.2), `${label}: shoveEase`);

    for (const eyes of [undefined, state.qb.id]) {
      const after = createAfter();
      const motion = createMotion();
      for (let i = 0; i <= frames; i++) {
        const deadFor = i / 60;
        after.update(state, { deadFor, dt: 1 / 60, fallers, down: (id) => fallers.has(id) && deadFor < 1.2, eyes });
        if (i === 0 || i === 60 || i === frames) {
          for (const p of [...state.offense, ...state.defense]) {
            const rec = after.get(p.id);
            if (p.id === eyes) {
              assert.equal(rec, null, `${label} (eyes=${eyes}): eyes player has no after record`);
              continue;
            }
            assert.ok(rec !== null && rec !== undefined, `${label} (eyes=${eyes}) frame ${i}: ${p.id} after record is null`);
            assert.ok(Number.isFinite(rec.dx) && Number.isFinite(rec.dy) && Number.isFinite(rec.vx) && Number.isFinite(rec.vy), `${label} (eyes=${eyes}) frame ${i}: ${p.id} non-finite after record`);
            const pose = motion.pose(p, { state, deadFor }, deadFor, rec);
            assert.ok(pose && typeof pose.kind === "string", `${label} (eyes=${eyes}) frame ${i}: ${p.id} pose missing`);
          }
        }
      }
    }
  };

  // Helper to build a clean dead snap positioned on the field with a given result.
  const deadSnap = (result, { carrier = null, ballState = "held", los = 35, throwInfo = null, mutate = null } = {}) => {
    const state = m.engine.createSnap({ ...snapSetup(m), seed: 11, los, formation: "iPro", concept: "paCrossers", coverage: "fireZone", auto: true });
    m.engine.command(state, { type: "snap" });
    for (let i = 0; i < 90 && state.phase !== "dead"; i++) m.engine.step(state, 1 / 60);
    state.phase = "dead";
    state.carrier = carrier;
    state.ball = { ...state.ball, state: ballState, x: state.qb.x, y: state.qb.y, z: 0.5 };
    if (throwInfo) state.throwInfo = throwInfo;
    state.result = result;
    if (mutate) mutate(state);
    return state;
  };

  // 1. Live playtester repro: strip-sack fumble turnover on paCrossers / iPro / fireZone
  //    (Daily 2026-12-15, Johnson's book, snap 1, seed 630918869).
  {
    const state = m.engine.createSnap({ ...snapSetup(m), seed: 630918869, los: 61, formation: "iPro", concept: "paCrossers", coverage: "fireZone", auto: true });
    m.engine.command(state, { type: "snap" });
    while (state.phase !== "dead" && state.t < 8) {
      state.qb.facing = 0.2;
      m.engine.step(state, 1 / 60);
    }
    const rusherId = state.result && state.result.by ? state.result.by : "d_LDT";
    state.result = { ...state.result, kind: "sack", by: rusherId, blind: true, fumble: true, turnover: true };
    const taker = takerOf(state);
    assert.ok(taker && taker.id === rusherId, `strip-sack recoverer resolved to ${taker && taker.id}, expected ${rusherId}`);
    exercise("strip-sack fumble turnover (paCrossers repro)", state, { frames: 240, expectWon: "D", expectHolder: rusherId });

    // Confirm the recoverer celebrates once up and nearby defenders gather around the fumble spot.
    const fallers = whoFalls(state);
    const after = createAfter();
    let celebrated = false;
    for (let i = 0; i <= 240; i++) {
      const deadFor = i / 60;
      after.update(state, { deadFor, dt: 1 / 60, fallers, down: (id) => fallers.has(id) && deadFor < 1.2, eyes: state.qb.id });
      if (after.get(rusherId).act) celebrated = true;
    }
    assert.ok(celebrated, "strip-sack recoverer should celebrate after getting up");
    const rec = state.byId[rusherId];
    const hAt = [rec.x + after.get(rusherId).dx, rec.y + after.get(rusherId).dy];
    const gathered = state.defense.filter((d) => d.id !== rusherId && Math.hypot(d.x + after.get(d.id).dx - hAt[0], d.y + after.get(d.id).dy - hAt[1]) < 4.5);
    assert.ok(gathered.length >= 2, `expected defensive teammates gathered around fumble recoverer, got ${gathered.length}`);
  }

  // 2. Every result kind the simulation can produce.
  const cases = [
    // Interceptions (normal, pick-six, and missing `by` fallback)
    ["int (normal)", deadSnap({ kind: "int", by: "d_FS", turnover: true, yards: 0 }, { carrier: "d_FS", ballState: "carried" }), { expectWon: "D", expectHolder: "d_FS" }],
    ["int (pick6)", deadSnap({ kind: "int", by: "d_LCB", turnover: true, pick6: true, returnTo: 0, yards: 0 }, { carrier: "d_LCB", ballState: "carried" }), { expectWon: "D", expectHolder: "d_LCB" }],
    ["int (missing by)", deadSnap({ kind: "int", turnover: true, yards: 0 }, { carrier: null, ballState: "held" }), { expectWon: "D" }],

    // Fumbles (strip-sack offense recovery, run fumble without `by`, explicit `fumble` with recoverer + spot, spot-only, offense recovery)
    ["fumble (strip-sack offense recovers)", deadSnap({ kind: "sack", by: "d_RE", blind: true, fumble: true, turnover: false, yards: -7 }), { expectWon: null, expectHolder: "o_QB" }],
    ["fumble (run turnover without by)", deadSnap({ kind: "run", yards: -2, turnover: true }, { carrier: "o_RB", ballState: "carried" }), { expectWon: "D" }],
    [
      "fumble (explicit kind with recoveredBy and spot)",
      deadSnap({ kind: "fumble", recoveredBy: "d_MIKE", spot: { x: 26, y: 31 }, turnover: true, yards: -3 }),
      { expectWon: "D", expectHolder: "d_MIKE" },
    ],
    [
      "fumble (explicit kind with spot only)",
      deadSnap({ kind: "fumble", spot: { x: 26, y: 31 }, turnover: true, yards: -3 }, {
        mutate: (s) => {
          s.byId.d_WILL.x = 26.2;
          s.byId.d_WILL.y = 31.1;
        },
      }),
      { expectWon: "D", expectHolder: "d_WILL" },
    ],
    ["fumble (explicit kind offense recovers)", deadSnap({ kind: "fumble", recoveredBy: "o_LG", turnover: false, yards: -1 }), { expectWon: null }],

    // Sacks (normal and OOB/timeout without `by`)
    ["sack (normal)", deadSnap({ kind: "sack", by: "d_LE", blind: false, fumble: false, turnover: false, yards: -6 }), { expectWon: null, expectHolder: "o_QB" }],
    ["sack (oob without by)", deadSnap({ kind: "sack", oob: true, yards: -4 }), { expectWon: null, expectHolder: "o_QB" }],

    // Throwaways (engine incomplete+throwaway and explicit kind)
    [
      "throwaway (incomplete with throwaway info)",
      deadSnap({ kind: "incomplete", why: "thrown away" }, { ballState: "dead", throwInfo: { t: 1.5, throwaway: true, targetId: null } }),
      { expectWon: null },
    ],
    ["throwaway (explicit kind)", deadSnap({ kind: "throwaway", yards: 0 }, { ballState: "dead" }), { expectWon: null }],

    // Incompletions (broken up, dropped, spike)
    ["incompletion (broken up)", deadSnap({ kind: "incomplete", why: "broken up", by: "d_RCB" }, { ballState: "dead" }), { expectWon: null }],
    ["incompletion (dropped)", deadSnap({ kind: "incomplete", why: "dropped" }, { ballState: "dead" }), { expectWon: null }],
    ["incompletion (spike)", deadSnap({ kind: "incomplete", why: "spike", spike: true }, { ballState: "dead" }), { expectWon: null }],

    // Scores (passing TD, rushing TD, scramble TD)
    [
      "score (passing TD)",
      deadSnap({ kind: "complete", catcher: "o_X", yards: 65, td: true }, {
        carrier: "o_X",
        ballState: "carried",
        mutate: (s) => {
          s.byId.o_X.y = 103;
        },
      }),
      { expectWon: "O", expectHolder: "o_X" },
    ],
    [
      "score (rushing TD)",
      deadSnap({ kind: "run", yards: 65, td: true }, {
        carrier: "o_RB",
        ballState: "carried",
        mutate: (s) => {
          s.byId.o_RB.y = 103;
        },
      }),
      { expectWon: "O", expectHolder: "o_RB" },
    ],
    [
      "score (scramble TD)",
      deadSnap({ kind: "scramble", yards: 65, td: true }, {
        mutate: (s) => {
          s.qb.y = 103;
        },
      }),
      { expectWon: "O", expectHolder: "o_QB" },
    ],

    // Safeties (own end zone sack and explicit safety kind, with and without turnover flag)
    [
      "safety (sack in own end zone)",
      deadSnap({ kind: "sack", by: "d_LDT", yards: -8 }, {
        los: 4,
        mutate: (s) => {
          s.qb.y = -2;
          s.byId.d_LDT.y = -1.5;
        },
      }),
      { expectWon: null },
    ],
    ["safety (explicit kind)", deadSnap({ kind: "safety", by: "d_LDT", yards: -6 }, { los: 4 }), { expectWon: null }],
    ["safety (turnover flag)", deadSnap({ kind: "safety", by: "d_LDT", turnover: true, yards: -6 }, { los: 4 }), { expectWon: "D", expectHolder: "d_LDT" }],

    // Complete / Run / Scramble (non-TD)
    ["complete (normal)", deadSnap({ kind: "complete", catcher: "o_X", by: "d_LCB", yards: 12 }, { carrier: "o_X", ballState: "carried" }), { expectWon: null, expectHolder: "o_X" }],
    ["complete (oob)", deadSnap({ kind: "complete", catcher: "o_X", oob: true, yards: 9 }, { carrier: "o_X", ballState: "carried", mutate: (s) => { s.byId.o_X.x = 1; } }), { expectWon: null, expectHolder: "o_X" }],
    ["run (normal)", deadSnap({ kind: "run", by: "d_MIKE", yards: 4 }, { carrier: "o_RB", ballState: "carried" }), { expectWon: null, expectHolder: "o_RB" }],
    ["scramble (slide)", deadSnap({ kind: "scramble", yards: 6 }), { expectWon: null, expectHolder: "o_QB" }],

    // Penalties (unsnapped delay of game and explicit penalty kind)
    [
      "penalty (delay of game, unsnapped)",
      (() => {
        const s = m.engine.createSnap({ ...snapSetup(m), seed: 11, los: 35, formation: "iPro", concept: "paCrossers", coverage: "fireZone", auto: true });
        s.phase = "dead";
        s.result = { kind: "delay", yards: -5, note: "Delay of game." };
        return s;
      })(),
      { expectWon: null },
    ],
    ["penalty (explicit kind)", deadSnap({ kind: "penalty", yards: -10, note: "Holding." }), { expectWon: null }],
  ];

  for (const [label, state, opts] of cases) {
    if (opts.expectWon === "D") assert.ok(takerOf(state) && takerOf(state).side === "D", `${label}: takerOf must resolve a defender`);
    exercise(label, state, opts);
  }

  // 3. Degraded states with no resolvable taker/scorer must never throw.
  {
    const noDef = deadSnap({ kind: "sack", by: "missing_id", blind: true, fumble: true, turnover: true, yards: -7 }, {
      mutate: (s) => {
        s.defense = [];
      },
    });
    assert.equal(takerOf(noDef), null);
    exercise("fumble turnover with empty defense (no taker)", noDef, { frames: 60, expectWon: "D" });

    const noDefNoSpot = deadSnap({ kind: "int", by: "missing_id", turnover: true, yards: 0 }, {
      mutate: (s) => {
        s.defense = [];
      },
    });
    assert.equal(takerOf(noDefNoSpot), null);
    exercise("int turnover with no taker (at === null)", noDefNoSpot, { frames: 60, expectWon: "D" });

    const noScorer = deadSnap({ kind: "complete", yards: 20, td: true }, { carrier: null });
    exercise("offensive TD with missing carrier", noScorer, { frames: 60, expectWon: null });
  }
});

test("at the snap a lineman rises out of his stance on a curve, staggered from the center, without a frame-2 pop or a mid-rise freeze", async () => {
  const m = await load();
  const lib = m.captured.parseClips(bytes("mocap.bin"));
  const ol = ["o_LT", "o_LG", "o_C", "o_RG", "o_RT"];
  const dl = ["d_LE", "d_LDT", "d_RDT", "d_RE"];
  const all = [...ol, ...dl];
  const upperRel = (J) => [J.chest, J.head, J.arms[0].sh, J.arms[0].elbow, J.arms[0].hand, J.arms[1].sh, J.arms[1].elbow, J.arms[1].hand]
    .map((pt) => [pt[0] - J.pelvis[0], pt[1] - J.pelvis[1], pt[2] - J.pelvis[2]]);

  for (const formation of ["gunTrips", "aceTwins"]) {
    const state = m.engine.createSnap({ ...snapSetup(m), seed: 6, los: 35, formation, concept: "stick", coverage: "cover3", playClock: 16, shownShell: 2, auto: true });
    m.engine.command(state, { type: "set" });
    const motion = m.motion.createMotion();
    const captured = m.captured.createCaptured(lib);
    let now = 0;
    const sample = (snap) => {
      const out = new Map();
      for (const id of all) {
        const p = state.byId[id];
        const pose = motion.pose(p, { state, snap }, now);
        const J = captured.joints({ p, pose, x: p.x, y: p.y }, { state, snap }, now, 1);
        out.set(id, { kind: pose.kind, pitch: pose.pitch, headZ: J.head[2], rel: upperRel(J) });
      }
      now += 1 / 60;
      return out;
    };

    let prev = sample(true);
    for (let i = 0; i < 4; i++) prev = sample(false);
    const start = prev;
    m.engine.command(state, { type: "snap" });

    const firstMove = new Map();
    const peakHeadV = new Map();
    const f2HeadV = new Map();
    const maxHeadDv = new Map();
    const maxUpperDv = new Map();
    const headVs = new Map(all.map((id) => [id, []]));
    const prevRelV = new Map();

    for (let f = 1; f <= 30; f++) {
      m.engine.step(state);
      const cur = sample(false);
      for (const id of all) {
        const a = prev.get(id);
        const b = cur.get(id);
        const hv = (b.headZ - a.headZ) * 60;
        const hist = headVs.get(id);
        if (f >= 2 && f <= 18) maxHeadDv.set(id, Math.max(maxHeadDv.get(id) || 0, Math.abs(hv - hist[hist.length - 1])));
        hist.push(hv);
        if (!firstMove.has(id) && Math.abs(b.headZ - start.get(id).headZ) > 0.002) firstMove.set(id, f);
        if (f <= 20) peakHeadV.set(id, Math.max(peakHeadV.get(id) || 0, Math.abs(hv)));
        if (f === 2) f2HeadV.set(id, Math.abs(hv));
        const vs = b.rel.map((pt, i) => [(pt[0] - a.rel[i][0]) * 60, (pt[1] - a.rel[i][1]) * 60, (pt[2] - a.rel[i][2]) * 60]);
        if (f >= 2 && f <= 18) {
          const pv = prevRelV.get(id);
          let mdv = 0;
          for (let i = 0; i < vs.length; i++) mdv = Math.max(mdv, dist(vs[i], pv[i]));
          maxUpperDv.set(id, Math.max(maxUpperDv.get(id) || 0, mdv));
        }
        prevRelV.set(id, vs);
      }
      prev = cur;
    }

    // Center moves first on frame 1; the other four OL are staggered 1-3 frames behind, no two adjacent on the same frame.
    assert.equal(firstMove.get("o_C"), 1, `${formation}: center starts on frame 1`);
    for (const id of ["o_LT", "o_LG", "o_RG", "o_RT"]) {
      assert.ok(firstMove.get(id) >= 2 && firstMove.get(id) <= 5, `${formation}: ${id} staggered start frame ${firstMove.get(id)}`);
    }
    for (let i = 0; i + 1 < ol.length; i++) {
      assert.notEqual(firstMove.get(ol[i]), firstMove.get(ol[i + 1]), `${formation}: adjacent OL ${ol[i]} and ${ol[i + 1]} should not move on the same frame (${firstMove.get(ol[i])})`);
    }

    // Three-point defensive linemen also stagger behind the center with no adjacent pair on the same frame,
    // and keep their hips down with the rising pose instead of popping upright when the running clip blends in.
    const downDl = dl.filter((id) => start.get(id).kind === "three");
    assert.ok(downDl.length >= 3, `${formation}: expected at least 3 down DL`);
    for (const id of downDl) {
      assert.ok(firstMove.get(id) >= 2 && firstMove.get(id) <= 5, `${formation}: down DL ${id} starts at frame ${firstMove.get(id)} after the center`);
      const share = f2HeadV.get(id) / Math.max(1e-6, peakHeadV.get(id));
      assert.ok(share < 0.25, `${formation}: down DL ${id} frame-2 head speed share ${share.toFixed(2)} should ease in`);
      assert.ok(peakHeadV.get(id) < 8.0, `${formation}: down DL ${id} peak head rise speed ${peakHeadV.get(id).toFixed(2)} yd/s must stay below 8.0 yd/s`);
      assert.ok(maxHeadDv.get(id) < 2.0, `${formation}: down DL ${id} head velocity jump ${maxHeadDv.get(id).toFixed(2)} yd/s during rise (f2..18) must stay under 2.0 yd/s`);
      const vs = headVs.get(id);
      for (let f = 2; f <= 14; f++) {
        const dipped = vs[f - 1] < 0.4 * vs[f - 2] && vs[f - 2] > 1.0 && vs[f] > 2.0 * vs[f - 1] + 1.0;
        assert.ok(!dipped, `${formation}: down DL ${id} froze and rebounded at frame ${f} (head v: ${vs[f - 2].toFixed(2)} -> ${vs[f - 1].toFixed(2)} -> ${vs[f].toFixed(2)} yd/s)`);
      }
    }
    for (let i = 0; i + 1 < dl.length; i++) {
      if (start.get(dl[i]).kind === "three" && start.get(dl[i + 1]).kind === "three") {
        assert.notEqual(firstMove.get(dl[i]), firstMove.get(dl[i + 1]), `${formation}: adjacent down DL ${dl[i]} and ${dl[i + 1]} should not move on the same frame (${firstMove.get(dl[i])})`);
      }
    }

    // Every OL eases in (frame 2 far below peak), keeps upper-body single-frame speed changes under 2 yd/s through frame 18,
    // avoids a mid-rise freeze-and-rebound across frames 1-10, and settles into pass-set lean by 0.5 s.
    for (const id of ol) {
      const share = f2HeadV.get(id) / Math.max(1e-6, peakHeadV.get(id));
      assert.ok(share < 0.25, `${formation}: ${id} frame-2 head speed share ${share.toFixed(2)} must stay below 25% of peak`);
      assert.ok(maxHeadDv.get(id) < 2.0, `${formation}: ${id} head velocity jump ${maxHeadDv.get(id).toFixed(2)} yd/s during rise (f2..18) must stay under 2.0 yd/s`);
      assert.ok(maxUpperDv.get(id) < 2.0, `${formation}: ${id} upper-body speed change ${maxUpperDv.get(id).toFixed(2)} yd/s during rise (f2..18) must stay under 2.0 yd/s`);
      assert.ok(prev.get(id).pitch < 0.55, `${formation}: ${id} settles into pass set by 0.5 s (pitch ${(prev.get(id).pitch * 180 / Math.PI).toFixed(1)} deg)`);
      if (start.get(id).kind === "three") {
        assert.ok(peakHeadV.get(id) < 8.0, `${formation}: 3-pt ${id} peak head rise speed ${peakHeadV.get(id).toFixed(2)} yd/s must stay below 8.0 yd/s`);
        const vs = headVs.get(id);
        for (let f = 2; f <= 10; f++) {
          const dipped = vs[f - 1] < 0.4 * vs[f - 2] && vs[f - 2] > 1.0 && vs[f] > 2.0 * vs[f - 1] + 1.0;
          assert.ok(!dipped, `${formation}: ${id} froze and rebounded at frame ${f} (head v: ${vs[f - 2].toFixed(2)} -> ${vs[f - 1].toFixed(2)} -> ${vs[f].toFixed(2)} yd/s)`);
        }
      }
    }
  }

  // An inline 3-point tight end under center also staggers and eases out of his stance without double-freezing.
  {
    const state = m.engine.createSnap({ ...snapSetup(m), seed: 6, los: 35, formation: "aceTwins", concept: "stick", coverage: "cover3", playClock: 16, shownShell: 2, auto: true });
    m.engine.command(state, { type: "set" });
    const motion = m.motion.createMotion();
    const captured = m.captured.createCaptured(lib);
    const te = state.offense.find((p) => p.pos === "TE");
    let now = 0;
    let prevZ = 0;
    let startKind = "";
    for (let i = 0; i < 5; i++) {
      const po = motion.pose(te, { state, snap: i === 0 }, now);
      const J = captured.joints({ p: te, pose: po, x: te.x, y: te.y }, { state, snap: i === 0 }, now, 1);
      prevZ = J.head[2];
      startKind = po.kind;
      now += 1 / 60;
    }
    assert.equal(startKind, "three", "inline TE under center starts in a 3-point stance");
    const startZ = prevZ;
    m.engine.command(state, { type: "snap" });
    let firstTe = 0;
    const vs = [];
    for (let f = 1; f <= 20; f++) {
      m.engine.step(state);
      const po = motion.pose(te, { state, snap: false }, now);
      const J = captured.joints({ p: te, pose: po, x: te.x, y: te.y }, { state, snap: false }, now, 1);
      vs.push((J.head[2] - prevZ) * 60);
      if (!firstTe && Math.abs(J.head[2] - startZ) > 0.002) firstTe = f;
      prevZ = J.head[2];
      now += 1 / 60;
    }
    assert.ok(firstTe >= 2 && firstTe <= 4, `inline 3-pt TE starts staggered behind center (frame ${firstTe})`);
    const peak = Math.max(...vs.map(Math.abs));
    assert.ok(Math.abs(vs[1]) / Math.max(1e-6, peak) < 0.25, `inline 3-pt TE frame-2 speed share ${(Math.abs(vs[1]) / peak).toFixed(2)} must ease in`);
    assert.ok(peak < 8.0, `inline 3-pt TE peak rise speed ${peak.toFixed(2)} yd/s must stay below 8.0 yd/s`);
    for (let f = 2; f <= 14; f++) {
      const dipped = vs[f - 1] < 0.4 * vs[f - 2] && vs[f - 2] > 1.0 && vs[f] > 2.0 * vs[f - 1] + 1.0;
      assert.ok(!dipped, `inline 3-pt TE froze and rebounded at frame ${f} (head v: ${vs[f - 2].toFixed(2)} -> ${vs[f - 1].toFixed(2)} -> ${vs[f].toFixed(2)} yd/s)`);
    }
  }

  // Defensive linemen coming off the ball drop the stance-rise low-hip gate once
  // up to speed so a planted foot does not slide > 1 yd/s between 0.30 and 0.40 s.
  for (const formation of ["gunTrips", "aceTwins"]) {
    const state = m.engine.createSnap({ ...snapSetup(m), seed: 1, los: 35, formation, concept: "stick", coverage: "cover1", auto: true });
    const motion = m.motion.createMotion();
    const captured = m.captured.createCaptured(lib);
    const after = m.motion.createAfter();
    const apart = m.motion.createApart();
    const eyes = state.qb.id;
    let now = 0;
    let prev = new Map();
    const step = (snap) => {
      const ctx = { state, lead: 0, huddle: false, fallers: null, deadFor: 0, replay: false, snap, eyes };
      after.update(state, { deadFor: 0, dt: 1 / 60, replay: false, fallers: null, down: captured.down, bodies: [], apart, scale: 1, shoved: [], eyes, home: "O" });
      const list = [...state.offense, ...state.defense].map((p) => ({ p, pose: motion.pose(p, ctx, now, null), x: p.x, y: p.y, v: null, fixed: p.id === eyes }));
      apart.update(list, 1, 1 / 60, snap, state.phase !== "presnap");
      for (const it of list) {
        it.J = captured.joints(it, ctx, now, 1);
        const was = prev.get(it.p.id);
        if (it.p.side === "D" && it.p.rush && was && state.phase === "live" && state.t >= 0.3 && state.t <= 0.4) {
          const f = it.J.legs.map((L) => L.ankle);
          const wf = was.J.legs.map((L) => L.ankle);
          const i = f[0][2] <= f[1][2] ? 0 : 1;
          const down = f[i][2] < 0.105 * it.J.k && wf[i][2] < 0.105 * it.J.k && Math.abs(f[i][2] - wf[i][2]) * 60 < 0.4;
          if (down) {
            const slide = Math.hypot(f[i][0] - wf[i][0], f[i][1] - wf[i][1]) * 60;
            assert.ok(slide <= 1, `${formation} ${it.p.id} at t=${state.t.toFixed(3)}s: planted foot slides ${slide.toFixed(2)} yd/s (> 1 yd/s)`);
          }
        }
      }
      prev = new Map(list.map((it) => [it.p.id, it]));
      now += 1 / 60;
    };
    step(true);
    m.engine.command(state, { type: "snap" });
    for (let f = 0; f < 26 && state.phase === "live"; f++) {
      m.engine.step(state);
      step(false);
    }
  }

  // A cut/replay into live play does not re-hold a lineman in his pre-snap stance.
  const state = m.engine.createSnap({ ...snapSetup(m), seed: 6, los: 35, formation: "gunTrips", concept: "stick", coverage: "cover3", auto: true });
  m.engine.command(state, { type: "set" });
  const motion = m.motion.createMotion();
  motion.pose(state.byId.o_RT, { state, snap: true }, 0);
  m.engine.command(state, { type: "snap" });
  m.engine.step(state);
  const cutPose = motion.pose(state.byId.o_RT, { state, snap: true }, 1 / 60);
  assert.equal(cutPose.kind, "block", "cutting directly into live play must not hold a lineman in pre-snap stance");
});

test("on a sack the sacker carries through the whistle, the quarterback is driven back without a knee snap or whip, and the helmet camera feels the hit with zero inside-man ticks", async () => {
  const m = await load();
  const lib = m.captured.parseClips(bytes("mocap.bin"));
  const tools = eyeTools(m);
  const { tacklePlan, createMotion, createAfter, createApart } = m.motion;
  const { createCaptured } = m.captured;
  const { carried } = m.world;
  const jointsOf = (J) => [
    J.chest,
    J.head,
    ...J.arms.flatMap((a) => [a.sh, a.elbow, a.hand]),
    ...J.legs.flatMap((l) => [l.hip, l.knee, l.ankle]),
  ];
  const relPts = (J) => jointsOf(J).map((q) => [q[0] - J.pelvis[0], q[1] - J.pelvis[1], q[2] - J.pelvis[2]]);
  const yawOf = (a, b) => Math.atan2(b[1] - a[1], b[0] - a[0]);
  const angDiff = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
  const cases = [
    ["gunTrips", "stick", "cover3", 6],
    ["gunDoubles", "mesh", "cover0", 19],
    ["gunTrips", "stick", "cover1", 1],
    ["gunEmpty", "stick", "cover0", 1],
    ["gunTrips", "stick", "cover0", 1],
    ["gunTrips", "stick", "cover3", 2],
    ["gunDoubles", "mesh", "cover0", 2],
    ["gunEmpty", "stick", "cover0", 2],
  ];

  // Side/broadcast view (EYES=0) and helmet view (EYES=1) on the same sacks.
  let checkedSide = 0;
  let checkedFront = 0;
  let checkedHelmet = 0;
  const whips = [];
  for (const [formation, concept, coverage, seed] of cases) {
    // 1. Side/broadcast path (createAfter drives both sacker and QB).
    {
      const state = m.engine.createSnap({ ...snapSetup(m), seed, los: 35, formation, concept, kill: "stick", coverage, auto: true });
      const motion = createMotion();
      const captured = createCaptured(lib);
      const after = createAfter();
      const apart = createApart();
      let now = 0;
      const snaps = [];
      const met = {};
      const tick = (ctx) => {
        const dt = 1 / 60;
        const loose = state.phase === "dead";
        after.update(state, { deadFor: ctx.deadFor || 0, dt, replay: false, fallers: ctx.fallers || null, down: captured.down, bodies: [], apart, scale: 1, shoved: [], eyes: undefined, home: "O" });
        const list = [...state.offense, ...state.defense].map((p) => {
          const at = after.get(p.id);
          const pose = motion.pose(p, ctx, now, at);
          return { p, pose, x: p.x + (at ? at.dx : 0), y: p.y + (at ? at.dy : 0), v: at ? [at.vx, at.vy] : null };
        });
        if (!loose) apart.update(list, 1, dt, !!ctx.snap, state.phase !== "presnap");
        for (const it of list) it.J = captured.joints(it, ctx, now, 1);
        now += dt;
        return new Map(list.map((it) => [it.p.id, it]));
      };
      tick({ state, snap: true });
      m.engine.command(state, { type: "snap" });
      for (let i = 0; i < 1500 && state.phase !== "dead"; i++) {
        m.engine.step(state);
        noteHit(state, met);
        if (state.phase !== "dead") snaps.push(tick({ state, snap: false }));
      }
      const r = state.result;
      if (r.kind === "sack" && r.by) {
        const fallers = new Set([state.qb.id, r.by]);
        const plan = tacklePlan(state, fallers);
        if (plan) {
          const pre = snaps.slice(-4);
          const post = [];
          for (let i = 0; i <= 51; i++) post.push(tick({ state, snap: false, fallers, deadFor: i / 60 }));
          const win = [...pre, ...post];
          const w0 = pre.length;
          const wx = Math.cos(plan.way);
          const wy = Math.sin(plan.way);
          const d0 = post[0].get(r.by);
          const q0 = post[0].get(state.qb.id);
          const d25 = post[15].get(r.by);
          const d40 = post[24].get(r.by);
          const q25 = post[15].get(state.qb.id);
          const q40 = post[24].get(state.qb.id);

          // Sacker and QB move forward together as one mass (no dead-stop wall).
          const sackerAlong25 = (d25.J.pelvis[0] - d0.J.pelvis[0]) * wx + (d25.J.pelvis[1] - d0.J.pelvis[1]) * wy;
          const sackerAlong40 = (d40.J.pelvis[0] - d0.J.pelvis[0]) * wx + (d40.J.pelvis[1] - d0.J.pelvis[1]) * wy;
          assert.ok(sackerAlong25 > 0.25, `seed ${seed}: sacker pelvis along way at 0.25 s is ${sackerAlong25.toFixed(2)} yd`);
          assert.ok(sackerAlong40 > 0.35, `seed ${seed}: sacker pelvis along way at 0.40 s is ${sackerAlong40.toFixed(2)} yd`);
          const qbAlong25 = (q25.J.pelvis[0] - q0.J.pelvis[0]) * wx + (q25.J.pelvis[1] - q0.J.pelvis[1]) * wy;
          const qbAlong40 = (q40.J.pelvis[0] - q0.J.pelvis[0]) * wx + (q40.J.pelvis[1] - q0.J.pelvis[1]) * wy;
          assert.ok(qbAlong25 > 0.3, `seed ${seed}: QB pelvis driven ${qbAlong25.toFixed(2)} yd along way at 0.25 s`);
          assert.ok(qbAlong40 > 0.5, `seed ${seed}: QB pelvis driven ${qbAlong40.toFixed(2)} yd along way at 0.40 s`);

          // One-mass 60 Hz holds: no torso pass-through, sacker never ahead of QB,
          // no WRAP yank-back / rebound, no empty-air separation, shared travel direction.
          const rPelv = 0.14 * (q0.build.d * q0.J.k + d0.build.d * d0.J.k);
          const rChest = 0.15 * (q0.build.d * q0.J.k + d0.build.d * d0.J.k);
          const p0Dist = Math.hypot(q0.J.pelvis[0] - d0.J.pelvis[0], q0.J.pelvis[1] - d0.J.pelvis[1]);
          const c0Dist = Math.hypot(q0.J.chest[0] - d0.J.chest[0], q0.J.chest[1] - d0.J.chest[1], q0.J.chest[2] - d0.J.chest[2]);
          const sk0 = atHit(met, state.byId[r.by]);
          const sdv = Math.hypot(sk0.vx || 0, sk0.vy || 0);
          const ux = sdv > 0.5 ? sk0.vx / sdv : wx;
          const uy = sdv > 0.5 ? sk0.vy / sdv : wy;
          let minPelv3 = Infinity;
          let minChest3 = Infinity;
          let maxAheadP = -Infinity;
          let maxAheadC = -Infinity;
          let bestAlong = -Infinity;
          let maxRebound = 0;
          let bestOwn = -Infinity;
          let maxReboundOwn = 0;
          let maxGapOpen = 0;
          for (let i = 0; i < post.length; i++) {
            const Q = post[i].get(state.qb.id).J;
            const D = post[i].get(r.by).J;
            const pp3 = Math.hypot(Q.pelvis[0] - D.pelvis[0], Q.pelvis[1] - D.pelvis[1], Q.pelvis[2] - D.pelvis[2]);
            const cc3 = Math.hypot(Q.chest[0] - D.chest[0], Q.chest[1] - D.chest[1], Q.chest[2] - D.chest[2]);
            const pp2 = Math.hypot(Q.pelvis[0] - D.pelvis[0], Q.pelvis[1] - D.pelvis[1]);
            minPelv3 = Math.min(minPelv3, pp3);
            minChest3 = Math.min(minChest3, cc3);
            maxAheadP = Math.max(maxAheadP, (D.pelvis[0] - Q.pelvis[0]) * wx + (D.pelvis[1] - Q.pelvis[1]) * wy);
            maxAheadC = Math.max(maxAheadC, (D.chest[0] - Q.chest[0]) * wx + (D.chest[1] - Q.chest[1]) * wy);
            const along = (D.pelvis[0] - d0.J.pelvis[0]) * wx + (D.pelvis[1] - d0.J.pelvis[1]) * wy;
            bestAlong = Math.max(bestAlong, along);
            maxRebound = Math.max(maxRebound, bestAlong - along);
            const alongOwn = (D.pelvis[0] - d0.J.pelvis[0]) * ux + (D.pelvis[1] - d0.J.pelvis[1]) * uy;
            bestOwn = Math.max(bestOwn, alongOwn);
            maxReboundOwn = Math.max(maxReboundOwn, bestOwn - alongOwn);
            maxGapOpen = Math.max(maxGapOpen, pp2 - p0Dist);
          }
          const dispAngle = (i) => {
            const Q = post[i].get(state.qb.id).J.pelvis;
            const D = post[i].get(r.by).J.pelvis;
            const qdx = Q[0] - q0.J.pelvis[0], qdy = Q[1] - q0.J.pelvis[1];
            const ddx = D[0] - d0.J.pelvis[0], ddy = D[1] - d0.J.pelvis[1];
            const qd = Math.hypot(qdx, qdy), dd = Math.hypot(ddx, ddy);
            return qd > 0.08 && dd > 0.08 ? (Math.acos(Math.max(-1, Math.min(1, (qdx * ddx + qdy * ddy) / (qd * dd)))) * 180) / Math.PI : 0;
          };
          const overlapped = c0Dist < 0.39 * d0.J.k;
          assert.ok(minPelv3 >= rPelv, `seed ${seed}: pelvis distance ${minPelv3.toFixed(2)} < radii ${rPelv.toFixed(2)}`);
          assert.ok(minChest3 >= Math.min(rChest, c0Dist - 0.03), `seed ${seed}: chest distance ${minChest3.toFixed(2)} collapsed below contact ${c0Dist.toFixed(2)} / radii ${rChest.toFixed(2)}`);
          assert.ok(maxAheadP < 0, `seed ${seed}: sacker pelvis ahead of QB by ${maxAheadP.toFixed(2)} yd`);
          assert.ok(maxAheadC < 0, `seed ${seed}: sacker chest ahead of QB by ${maxAheadC.toFixed(2)} yd`);
          assert.ok(maxRebound < 0.1 && maxReboundOwn < 0.12, `seed ${seed}: sacker rebound ${maxRebound.toFixed(2)} / own ${maxReboundOwn.toFixed(2)} yd`);
          assert.ok(maxGapOpen < (overlapped ? 0.27 : 0.2), `seed ${seed}: pelvis gap opened ${maxGapOpen.toFixed(2)} yd`);
          assert.ok(
            overlapped ? dispAngle(9) < 25 && dispAngle(18) < 28 : dispAngle(9) < 5 && dispAngle(18) < 15,
            `seed ${seed}: travel angle ${dispAngle(9).toFixed(1)}° @0.15s, ${dispAngle(18).toFixed(1)}° @0.30s`
          );

          // Sacker retains inelastic post-impact speed, with low sideways slide
          // and no ankle velocity-freeze pop (>= 10 yd/s) across the whistle.
          let maxSackerSide = 0;
          let maxQbJointDv = 0;
          let maxQbWhip = 0;
          let maxAnkleWhistleDv = 0;
          for (let i = 2; i < win.length; i++) {
            const dA = win[i - 2].get(r.by);
            const dB = win[i - 1].get(r.by);
            const dC = win[i].get(r.by);
            if (i > w0 && i <= w0 + 18) {
              const pvAcross = Math.abs(-((dC.J.pelvis[0] - dB.J.pelvis[0]) * 60) * wy + ((dC.J.pelvis[1] - dB.J.pelvis[1]) * 60) * wx);
              maxSackerSide = Math.max(maxSackerSide, pvAcross);
            }
            if (i >= w0 && i <= w0 + 3) {
              const rA = relPts(dA.J);
              const rB = relPts(dB.J);
              const rC = relPts(dC.J);
              for (const idx of [rA.length - 1, rA.length - 4]) {
                const dv = Math.hypot((rC[idx][0] - 2 * rB[idx][0] + rA[idx][0]) * 60, (rC[idx][1] - 2 * rB[idx][1] + rA[idx][1]) * 60, (rC[idx][2] - 2 * rB[idx][2] + rA[idx][2]) * 60);
                maxAnkleWhistleDv = Math.max(maxAnkleWhistleDv, dv);
              }
            }
            const qA = win[i - 2].get(state.qb.id);
            const qB = win[i - 1].get(state.qb.id);
            const qC = win[i].get(state.qb.id);
            const qrA = relPts(qA.J);
            const qrB = relPts(qB.J);
            const qrC = relPts(qC.J);
            for (let j = 0; j < qrA.length; j++) {
              const dv = Math.hypot((qrC[j][0] - 2 * qrB[j][0] + qrA[j][0]) * 60, (qrC[j][1] - 2 * qrB[j][1] + qrA[j][1]) * 60, (qrC[j][2] - 2 * qrB[j][2] + qrA[j][2]) * 60);
              maxQbJointDv = Math.max(maxQbJointDv, dv);
            }
            if (i >= w0 && i <= w0 + 24) {
              const cYaw1 = yawOf(qB.J.arms[0].sh, qB.J.arms[1].sh);
              const cYaw2 = yawOf(qC.J.arms[0].sh, qC.J.arms[1].sh);
              const hYaw1 = yawOf(qB.J.legs[0].hip, qB.J.legs[1].hip);
              const hYaw2 = yawOf(qC.J.legs[0].hip, qC.J.legs[1].hip);
              maxQbWhip = Math.max(maxQbWhip, (angDiff(cYaw2, cYaw1) * 60 * 180) / Math.PI, (angDiff(hYaw2, hYaw1) * 60 * 180) / Math.PI);
            }
          }
          assert.ok(maxSackerSide < 2.2, `seed ${seed}: sacker sideways slide ${maxSackerSide.toFixed(2)} yd/s`);
          assert.ok(maxAnkleWhistleDv < 10, `seed ${seed}: sacker ankle pop across whistle ${maxAnkleWhistleDv.toFixed(2)} yd/s`);
          if (plan.back) {
            assert.ok(maxQbJointDv < 6.0, `seed ${seed}: QB joint pop during sack ${maxQbJointDv.toFixed(2)} yd/s (l.knee cutoff snap)`);
            assert.ok(maxQbWhip < 450, `seed ${seed}: QB chest/hip whip ${maxQbWhip.toFixed(0)} deg/s`);
            whips.push(maxQbWhip);
            checkedSide++;
          } else checkedFront++;
        }
      }
    }

    // 2. Helmet path (EYES=1 with eyeGuard): camera driven back with QB, zero inside-man & own-leg ticks.
    {
      const state = m.engine.createSnap({ ...snapSetup(m), seed, los: 35, formation, concept, kill: "stick", coverage, auto: true });
      const { frame, rows } = watchFromHisEyes(m, tools, state, true);
      frame({ state, snap: true });
      m.engine.command(state, { type: "snap" });
      for (let i = 0; i < 1500 && state.phase !== "dead"; i++) {
        m.engine.step(state);
        if (state.phase !== "dead") frame({ state, snap: false });
      }
      const r = state.result;
      if (r.kind === "sack" && r.by) {
        const fallers = new Set([state.qb.id, r.by]);
        const plan = tacklePlan(state, fallers);
        if (plan && plan.back) {
          const atWhistle = rows.length;
          for (let i = 0; i <= 45; i++) frame({ state, snap: false, fallers, deadFor: i / 60 });
          const post = rows.slice(atWhistle);
          for (let i = 0; i < post.length; i++) {
            assert.equal(post[i].inside, null, `seed ${seed} helmet tick ${i}: inside another man`);
            assert.ok(post[i].leg < 20, `seed ${seed} helmet tick ${i}: own leg covers ${post[i].leg.toFixed(0)} deg`);
          }
          // Drive the helmet camera with world.carried from the whistle frame and check recoil along plan.way.
          let camAt = [post[0].eye[0], post[0].eye[1]];
          for (let i = 1; i < post.length; i++) {
            const next = carried(camAt, post[i - 1].eye, post[i].eye);
            assert.ok(next, `seed ${seed} helmet tick ${i}: camera remained seated`);
            camAt = next;
          }
          const recoil = (camAt[0] - post[0].eye[0]) * Math.cos(plan.way) + (camAt[1] - post[0].eye[1]) * Math.sin(plan.way);
          assert.ok(recoil > 0.45, `seed ${seed}: helmet camera driven back only ${recoil.toFixed(2)} yd along impact`);
          checkedHelmet++;
        }
      }
    }
  }
  assert.ok(checkedSide >= 5 && checkedFront >= 1 && checkedHelmet >= 5, `expected front+back sack seeds checked, got back=${checkedSide} front=${checkedFront} helmet=${checkedHelmet}`);
  whips.sort((a, b) => a - b);
  assert.ok(whips[whips.length >> 1] < 360, `median QB chest/hip whip ${whips[whips.length >> 1].toFixed(0)} deg/s`);
});

test("a rusher who beats his man eases into and out of his aside draw without a single-frame dead stop, live or across the whistle", async () => {
  const m = await load();
  const lib = m.captured.parseClips(bytes("mocap.bin"));
  const { createMotion, createAfter, createApart } = m.motion;
  const { createCaptured } = m.captured;
  const plays = [
    ["gunTrips", "stick", "cover3", 6],
    ["gunTrips", "stick", "cover1", 1],
    ["gunTrips", "verts", "cover3", 2],
    ["gunTrey", "flood", "cover3", 3],
    ["gunTrips", "smash", "cover1", 4],
    ["gunTrips", "spacing", "cover2", 5],
    ["aceTwins", "stick", "cover3", 6],
    ["aceTwins", "verts", "cover1", 2],
  ];
  let easedRushers = 0;
  let deadStops = 0;
  let bigDrops = 0;
  for (const [formation, concept, coverage, seed] of plays) {
    const state = m.engine.createSnap({ ...snapSetup(m), seed, los: 35, formation, concept, kill: "stick", coverage, auto: true });
    const motion = createMotion();
    const captured = createCaptured(lib);
    const after = createAfter();
    const apart = createApart();
    const eyes = state.qb.id;
    let now = 0;
    const prev = new Map();
    const seenFreed = new Set();
    const step = (ctx) => {
      const dt = 1 / 60;
      const loose = state.phase === "dead";
      after.update(state, { deadFor: ctx.deadFor || 0, dt, replay: false, fallers: ctx.fallers || null, down: captured.down, bodies: [], apart, scale: 1, shoved: [], eyes, home: "O" });
      const list = [...state.offense, ...state.defense].map((p) => {
        const at = after.get(p.id);
        const pose = motion.pose(p, ctx, now, at);
        return { p, pose, x: p.x + (at ? at.dx : 0), y: p.y + (at ? at.dy : 0), v: at ? [at.vx, at.vy] : null, fixed: p.id === eyes };
      });
      if (!loose) apart.update(list, 1, dt, !!ctx.snap, state.phase !== "presnap");
      for (const it of list) it.J = captured.joints(it, ctx, now, 1);
      for (const it of list) {
        const p = it.p;
        if (p.side !== "D" || !p.rush) continue;
        if (it.pose.freed) seenFreed.add(p.id);
        const ox = it.x - p.x;
        const oy = it.y - p.y;
        const was = prev.get(p.id);
        if (was && seenFreed.has(p.id) && !loose) {
          const sp = Math.hypot(ox - was.ox, oy - was.oy) * 60;
          if (sp >= 1.0 && !was.counted) {
            easedRushers++;
            was.counted = true;
          }
          if (was.sp !== null) {
            if (was.sp - sp >= 1.5) bigDrops++;
            if (was.sp >= 1.9 && sp <= 0.1) deadStops++;
          }
          prev.set(p.id, { ox, oy, sp, counted: was.counted, x: it.x, y: it.y });
        } else if (was && seenFreed.has(p.id) && loose && ctx.deadFor === 0 && was.sp !== null && was.sp >= 1.0) {
          // Across the whistle frame: createAfter must inherit the active glide velocity instead of stopping it dead.
          const dSp = Math.hypot(it.x - was.x, it.y - was.y) * 60;
          const simSp = Math.hypot(p.vx || 0, p.vy || 0);
          if (simSp < 0.5 && was.sp >= 1.9 && dSp <= 0.1) deadStops++;
          prev.set(p.id, { ox, oy, sp: null, counted: was.counted, x: it.x, y: it.y });
        } else {
          prev.set(p.id, { ox, oy, sp: null, counted: was ? was.counted : false, x: it.x, y: it.y });
        }
      }
      now += dt;
    };
    step({ state, snap: true });
    m.engine.command(state, { type: "snap" });
    for (let i = 0; i < 1500 && state.phase !== "dead"; i++) {
      m.engine.step(state);
      if (state.phase !== "dead") step({ state, snap: false });
    }
    const r = state.result;
    const fallers = r && r.kind === "sack" && r.by ? new Set([state.qb.id, r.by]) : null;
    for (let i = 0; i <= 15; i++) step({ state, snap: false, fallers, deadFor: i / 60 });
  }
  assert.ok(easedRushers >= 6, `expected at least 6 freed rushers eased aside, got ${easedRushers}`);
  assert.equal(deadStops, 0, `freed rushers had ${deadStops} single-frame dead stops`);
  assert.equal(bigDrops, 0, `freed rushers had ${bigDrops} single-frame >=1.5 yd/s drops`);
});

test("every non-sack tackle across thrown plays keeps the side arrived from without dragging through the carrier's hips", async () => {
  const m = await load();
  const lib = m.captured.parseClips(bytes("mocap.bin"));
  const { createMotion, createAfter, createApart, whoFalls, tacklePlan, tackleEase } = m.motion;
  const { createCaptured } = m.captured;

  const runTackle = ({ seed, formation, concept, coverage, throwAt, readIdx, targetId, over }) => {
    const state = m.engine.createSnap({ ...snapSetup(m), seed, los: 35, formation, concept, kill: "verts", coverage, auto: true });
    m.engine.command(state, { type: "snap" });
    const motion = createMotion();
    const captured = createCaptured(lib);
    const after = createAfter();
    const apart = createApart();
    const dt = 1 / 60;
    let now = 0;
    let deadAt = null;
    let fallers = null;
    let plan = null;
    let wasLoose = false;
    let thrown = false;
    const lying = [];
    const rows = [];

    for (let f = 0; f < 600; f++) {
      if (state.phase !== "dead") {
        if (!thrown && state.phase === "live" && state.t >= throwAt) {
          const id = targetId || (state.reads && state.reads.length ? state.reads[Math.min(readIdx, state.reads.length - 1)].id : null);
          if (id) thrown = !!m.engine.command(state, { type: "throw", id, throwType: "bullet" });
        }
        m.engine.step(state);
      }
      now += dt;
      if (state.phase === "dead" && deadAt === null) {
        if (state.result && state.result.kind === "sack") return null;
        deadAt = now;
        fallers = whoFalls(state);
        // A tackler starts ahead of his man along the way they fall only
        // when the two overlap at the whistle, both going the same way, as
        // on a tackle made at the catch. A struggle eases them apart, so
        // the pinned cases stage that: the tackler a quarter yard from his
        // man, `over` radians off the line they fall along.
        const T = state.tackle;
        if (over !== undefined && T && fallers.has(T.carrier) && fallers.has(T.by)) {
          const c = state.byId[T.carrier], d = state.byId[T.by];
          const way = Math.atan2(d.y - c.y, d.x - c.x), wx = Math.cos(way), wy = Math.sin(way);
          d.x = c.x + Math.cos(way + over) * 0.27;
          d.y = c.y + Math.sin(way + over) * 0.27;
          T.hit = { cvx: wx * 4.5, cvy: wy * 4.5, dvx: wx * 3.5, dvy: wy * 3.5, facing: way };
        }
        plan = tacklePlan(state, fallers);
        if (!plan) return null;
      }
      const deadFor = deadAt === null ? 0 : now - deadAt;
      if (deadAt !== null && deadFor > 0.76) break;
      const ctx = { state, lead: 0, huddle: false, fallers, deadFor, replay: false, snap: f === 0, eyes: null, eyesUp: 0 };
      const loose = state.phase === "dead";
      const lunged = tackleEase(state, fallers, deadFor);
      after.update(state, { deadFor, dt, replay: false, fallers, down: captured.down, bodies: lying, apart, scale: 1, shoved: [], eyes: null, home: "O" });
      const list = [...state.offense, ...state.defense].map((p) => {
        const a = after.get(p.id);
        const on = a ? { ...a } : null;
        const it = { p, on, pose: motion.pose(p, ctx, now, on), x: p.x + (on ? on.dx : 0), y: p.y + (on ? on.dy : 0), v: on ? [on.vx, on.vy] : null };
        if (lunged && lunged.id === p.id) [it.x, it.y] = [it.x + lunged.dx, it.y + lunged.dy];
        return it;
      });
      if (!loose) apart.update(list, 1, dt, f === 0 || wasLoose, state.phase !== "presnap");
      wasLoose = loose;
      lying.length = 0;
      for (const it of list) {
        it.J = captured.joints(it, ctx, now, 1);
        if (it.J.down) lying.push(it);
      }
      if (deadAt !== null) {
        const C = list.find((it) => it.p.id === plan.carrier);
        const T = list.find((it) => it.p.id === plan.tackler);
        if (C && T) {
          const cw = Math.cos(plan.way);
          const sw = Math.sin(plan.way);
          rows.push({
            a: (T.J.pelvis[0] - C.J.pelvis[0]) * cw + (T.J.pelvis[1] - C.J.pelvis[1]) * sw,
            p3: Math.hypot(T.J.pelvis[0] - C.J.pelvis[0], T.J.pelvis[1] - C.J.pelvis[1], T.J.pelvis[2] - C.J.pelvis[2]),
            progT: T.J.pelvis[0] * cw + T.J.pelvis[1] * sw,
          });
        }
      }
    }
    if (!rows.length) return null;
    const a0 = rows[0].a;
    const p0 = rows[0].p3;
    const minP3 = Math.min(...rows.map((r) => r.p3));
    const flip = rows.some((r) => Math.abs(a0) > 0.05 && Math.sign(r.a) !== Math.sign(a0) && Math.abs(r.a) > 0.08);
    let pk = -Infinity;
    let rebT = 0;
    for (const r of rows) {
      if (r.progT > pk) pk = r.progT;
      else rebT = Math.max(rebT, pk - r.progT);
    }
    return { carrier: plan.carrier, tackler: plan.tackler, a0, aEnd: rows[rows.length - 1].a, p0, minP3, rebT, flip };
  };

  const combos = [
    ["gunTrips", "mesh", "cover3"],
    ["gunDoubles", "mesh", "cover3"],
    ["gunTrips", "stick", "cover3"],
    ["gunTrips", "smash", "cover2"],
    ["gunDoubles", "curlFlat", "cover1"],
    ["aceTwins", "flood", "cover3"],
  ];
  const explicit = [
    { seed: 5, formation: "gunDoubles", concept: "curlFlat", coverage: "cover1", throwAt: 1.8, readIdx: 1, over: -0.15 },
    { seed: 1, formation: "gunTrips", concept: "smash", coverage: "cover2", throwAt: 1.8, readIdx: 1, over: 0.15 },
    { seed: 1, formation: "gunDoubles", concept: "curlFlat", coverage: "cover1", throwAt: 1.8, readIdx: 1, over: 0.3 },
    { seed: 1, formation: "gunTrips", concept: "stick", coverage: "cover3", throwAt: 1.8, readIdx: 1, over: 0.15 },
    { seed: 1, formation: "gunDoubles", concept: "curlFlat", coverage: "cover3", throwAt: 1.8, readIdx: 1, over: -0.3 },
    { seed: 1, formation: "gunDoubles", concept: "mesh", coverage: "cover3", throwAt: 1.8, readIdx: 1, over: 0.15 },
  ];

  let tackles = 0;
  let headOn = 0;
  const check = (label, res) => {
    if (!res) return;
    tackles++;
    assert.equal(res.flip, false, `${label} (${res.carrier}/${res.tackler}): tackler dragged across carrier hips (a0=${res.a0.toFixed(2)} -> aEnd=${res.aEnd.toFixed(2)})`);
    assert.ok(res.minP3 >= Math.min(0.4, res.p0 - 0.03), `${label} (${res.carrier}/${res.tackler}): pelvis collapsed to ${res.minP3.toFixed(2)} yd (p0=${res.p0.toFixed(2)})`);
    if (res.a0 > 0.05) {
      headOn++;
      assert.ok(res.aEnd > 0, `${label} (${res.carrier}/${res.tackler}): head-on tackler ended behind carrier (aEnd=${res.aEnd.toFixed(2)})`);
      assert.ok(res.rebT < 0.38, `${label} (${res.carrier}/${res.tackler}): head-on tackler dragged back ${res.rebT.toFixed(2)} yd`);
    }
  };

  // Each staged case on the first seed from its own whose catch ends in a
  // tackle with both men down.
  for (const cfg of explicit) {
    const { seed: from, formation, concept, coverage, throwAt: at, readIdx } = cfg;
    const playOut = (state) => {
      let thrown = false;
      for (let f = 0; f < 540 && state.phase !== "dead"; f++) {
        if (!thrown && state.phase === "live" && state.t >= at && state.reads.length) thrown = !!m.engine.command(state, { type: "throw", id: state.reads[Math.min(readIdx, state.reads.length - 1)].id, throwType: "bullet" });
        m.engine.step(state);
      }
    };
    const tackled = (state) => {
      const T = state.tackle;
      if (state.phase !== "dead" || state.result.kind !== "complete" || !T || !T.at || !T.spot) return false;
      const fallers = whoFalls(state);
      return fallers.has(T.carrier) && fallers.has(T.by);
    };
    const seed = seedFor(m, { ...snapSetup(m), los: 35, formation, concept, kill: "verts", coverage, auto: true }, from, playOut, tackled);
    const label = `s${seed} ${concept} ${coverage} t=${at}`;
    const res = runTackle({ ...cfg, seed });
    assert.ok(res && res.a0 > 0.15, `${label}: expected head-on tackle`);
    check(label, res);
  }
  for (let seed = 1; seed <= 45; seed++) {
    for (const [formation, concept, coverage] of combos) {
      check(`s${seed} ${formation} ${concept}`, runTackle({ seed, formation, concept, coverage, throwAt: 1.35 + (seed % 3) * 0.25, readIdx: seed % 2 }));
    }
  }
  assert.ok(tackles >= 120, `expected >= 120 non-sack tackles across 270+ thrown plays, got ${tackles}`);
  assert.ok(headOn >= 6, `expected >= 6 head-on (a0 > 0) tackles checked, got ${headOn}`);
});

test("pre-overlapped sacks settle from frame one so upright trunks and helmets never merge", async () => {
  const m = await load();
  const lib = m.captured.parseClips(bytes("mocap.bin"));
  const { createMotion, createAfter, createApart, whoFalls, tacklePlan, tackleEase } = m.motion;
  const { createCaptured } = m.captured;

  const ptSeg3 = (p, a, b) => {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const l2 = ux * ux + uy * uy + uz * uz;
    const t = l2 > 1e-12 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * ux + (p[1] - a[1]) * uy + (p[2] - a[2]) * uz) / l2)) : 0;
    return Math.hypot(p[0] - (a[0] + ux * t), p[1] - (a[1] + uy * t), p[2] - (a[2] + uz * t));
  };
  const segSeg3 = (a, b, c, d) => {
    let best = Infinity;
    for (let i = 0; i <= 16; i++) {
      const s = i / 16;
      best = Math.min(best, ptSeg3([a[0] + (b[0] - a[0]) * s, a[1] + (b[1] - a[1]) * s, a[2] + (b[2] - a[2]) * s], c, d));
    }
    return best;
  };

  const cases = [
    ["s1-will-blitz", 1, "gunTrips", "stick", "cover0"],
    ["s15-will", 15, "gunTrips", "stick", "cover0"],
    ["s8-le", 8, "gunEmpty", "stick", "cover0"],
    ["s24-re", 24, "gunTrips", "stick", "cover3"],
    ["s19-ss", 19, "gunDoubles", "mesh", "cover0"],
  ];

  for (const scale of [1, 1.14]) {
    for (const [label, seed, formation, concept, coverage] of cases) {
      const state = m.engine.createSnap({ ...snapSetup(m), seed, los: 35, formation, concept, kill: "verts", coverage, auto: true });
      m.engine.command(state, { type: "snap" });
      const motion = createMotion();
      const captured = createCaptured(lib);
      const after = createAfter();
      const apart = createApart();
      const dt = 1 / 60;
      let now = 0;
      let deadAt = null;
      let fallers = null;
      let plan = null;
      let wasLoose = false;
      const lying = [];
      let maxUpTr = 0;
      let maxUpHd = 0;
      let maxLateTr = 0;
      let maxLateHd = 0;

      for (let f = 0; f < 600; f++) {
        if (state.phase !== "dead") m.engine.step(state);
        now += dt;
        if (state.phase === "dead" && deadAt === null) {
          deadAt = now;
          fallers = whoFalls(state);
          plan = tacklePlan(state, fallers);
        }
        const deadFor = deadAt === null ? 0 : now - deadAt;
        if (deadAt !== null && deadFor > 0.76) break;
        const ctx = { state, lead: 0, huddle: false, fallers, deadFor, replay: false, snap: f === 0, eyes: null, eyesUp: 0 };
        const loose = state.phase === "dead";
        const lunged = tackleEase(state, fallers, deadFor);
        after.update(state, { deadFor, dt, replay: false, fallers, down: captured.down, bodies: lying, apart, scale, shoved: [], eyes: null, home: "O" });
        const list = [...state.offense, ...state.defense].map((p) => {
          const a = after.get(p.id);
          const on = a ? { ...a } : null;
          const it = { p, on, pose: motion.pose(p, ctx, now, on), x: p.x + (on ? on.dx : 0), y: p.y + (on ? on.dy : 0), v: on ? [on.vx, on.vy] : null };
          if (lunged && lunged.id === p.id) [it.x, it.y] = [it.x + lunged.dx, it.y + lunged.dy];
          return it;
        });
        if (!loose) apart.update(list, scale, dt, f === 0 || wasLoose, state.phase !== "presnap");
        wasLoose = loose;
        lying.length = 0;
        for (const it of list) {
          it.J = captured.joints(it, ctx, now, scale);
          if (it.J.down) lying.push(it);
        }
        if (deadAt !== null && plan) {
          const C = list.find((it) => it.p.id === plan.carrier);
          const T = list.find((it) => it.p.id === plan.tackler);
          const rC = 0.165 * m.rig.buildOf(C.p).d * C.J.k;
          const rT = 0.165 * m.rig.buildOf(T.p).d * T.J.k;
          const tr = Math.max(0, rC + rT - segSeg3(C.J.pelvis, C.J.chest, T.J.pelvis, T.J.chest));
          const hd = Math.max(
            0,
            0.15 * T.J.k + rC - ptSeg3(T.J.head, C.J.pelvis, C.J.chest),
            0.15 * C.J.k + rT - ptSeg3(C.J.head, T.J.pelvis, T.J.chest)
          );
          const bothUpright = C.J.chest[2] > 0.85 * C.J.k && T.J.chest[2] > 0.55 * T.J.k;
          if (bothUpright && deadFor <= 0.35) {
            maxUpTr = Math.max(maxUpTr, tr);
            maxUpHd = Math.max(maxUpHd, hd);
            if (deadFor >= 0.15) {
              maxLateTr = Math.max(maxLateTr, tr);
              maxLateHd = Math.max(maxLateHd, hd);
            }
          }
        }
      }
      assert.ok(plan, `${label} (scale ${scale}): expected sack`);
      assert.ok(maxUpTr <= 0.14, `${label} (scale ${scale}): upright trunk penetration ${maxUpTr.toFixed(2)} yd`);
      assert.ok(maxUpHd <= 0.17, `${label} (scale ${scale}): upright helmet penetration ${maxUpHd.toFixed(2)} yd`);
      assert.ok(maxLateTr <= 0.1, `${label} (scale ${scale}): upright trunk penetration >=150ms is ${maxLateTr.toFixed(2)} yd`);
      assert.ok(maxLateHd <= 0.08, `${label} (scale ${scale}): upright helmet penetration >=150ms is ${maxLateHd.toFixed(2)} yd`);
    }
  }
});

test("fallBack trims its standing preamble so the QB's eyes drop from the whistle in step with his sacker", async () => {
  const m = await load();
  const lib = m.captured.parseClips(bytes("mocap.bin"));
  const { createMotion, createAfter, createApart, whoFalls, tacklePlan, tackleEase } = m.motion;
  const { createCaptured, createEyeGuard } = m.captured;

  const cases = [
    ["s6-rdt", 6, "gunTrips", "stick", "cover3"],
    ["s1-will", 1, "gunTrips", "stick", "cover0"],
    ["s16-re", 16, "gunTrips", "stick", "cover3"],
    ["s3-re", 3, "gunTrips", "stick", "cover3"],
    ["s1-le", 1, "gunEmpty", "stick", "cover0"],
    ["s1-re", 1, "gunTrips", "stick", "cover1"],
    ["s1-re", 1, "gunTrips", "smash", "cover1"],
    ["s2-re", 2, "gunDoubles", "mesh", "cover0"],
  ];

  // Same level helmet-camera vertical projection as qb/dev/eye.js (fov 62°, pitch -0.06 rad).
  const tanHalf = Math.tan((62 * Math.PI) / 360);
  const pitch = -0.06;
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);

  let checked = 0;
  for (const [label, seed, formation, concept, coverage] of cases) {
    const state = m.engine.createSnap({ ...snapSetup(m), seed, los: 35, formation, concept, kill: "verts", coverage, auto: true });
    m.engine.command(state, { type: "snap" });
    const motion = createMotion();
    const captured = createCaptured(lib);
    const after = createAfter();
    const apart = createApart();
    const eg = createEyeGuard();
    const dt = 1 / 60;
    const eyes = state.qb.id;
    let now = 0;
    let deadAt = null;
    let fallers = null;
    let plan = null;
    let wasLoose = false;
    const lying = [];
    const post = [];

    for (let f = 0; f < 600; f++) {
      if (state.phase !== "dead") m.engine.step(state);
      now += dt;
      if (state.phase === "dead" && deadAt === null) {
        deadAt = now;
        fallers = whoFalls(state);
        plan = tacklePlan(state, fallers);
      }
      const deadFor = deadAt === null ? 0 : now - deadAt;
      if (deadAt !== null && deadFor > 0.56) break;
      const ctx = { state, lead: 0, huddle: false, fallers, deadFor, replay: false, snap: f === 0, eyes, eyesUp: 0, alone: eg.alone() };
      const loose = state.phase === "dead";
      const lunged = tackleEase(state, fallers, deadFor);
      after.update(state, { deadFor, dt, replay: false, fallers, down: captured.down, bodies: lying, apart, scale: 1, shoved: [], eyes, home: "O" });
      const list = [...state.offense, ...state.defense].map((p) => {
        const a = after.get(p.id);
        const on = a ? { ...a } : null;
        const it = { p, on, pose: motion.pose(p, ctx, now, on), x: p.x + (on ? on.dx : 0), y: p.y + (on ? on.dy : 0), v: on ? [on.vx, on.vy] : null, fixed: p.id === eyes };
        if (lunged && lunged.id === p.id) [it.x, it.y] = [it.x + lunged.dx, it.y + lunged.dy];
        return it;
      });
      if (!loose) apart.update(list, 1, dt, f === 0 || wasLoose, state.phase !== "presnap");
      wasLoose = loose;
      lying.length = 0;
      for (const it of list) {
        it.J = captured.joints(it, ctx, now, 1);
        if (it.J.down) lying.push(it);
      }
      const me = list.find((it) => it.p.id === eyes);
      const hr = 0.145 * me.J.k;
      const fw = me.J.headFwd;
      const eye = [me.J.head[0] + fw[0] * hr * 0.55, me.J.head[1] + fw[1] * hr * 0.55, me.J.head[2] + fw[2] * hr * 0.55 + hr * 0.1];
      eg.clear(list, eyes, now, eye);

      if (deadAt !== null && plan && plan.back) {
        const T = list.find((it) => it.p.id === plan.tackler);
        const dx = T.J.head[0] - eye[0];
        const dy = T.J.head[1] - eye[1];
        const dz = T.J.head[2] - eye[2];
        const hLen = Math.hypot(fw[0], fw[1]) || 1;
        const fwd = (dx * fw[0] + dy * fw[1]) / hLen;
        const depth = fwd * cp + dz * sp;
        const up = -fwd * sp + dz * cp;
        const ndcY = depth > 0.05 ? up / (depth * tanHalf) : 0;
        post.push({ deadFor, eye, ndcY, J: me.J });
      }
    }
    if (!post.length) continue;
    checked++;

    const z0 = post[0].eye[2];
    const zAt = (s) => post[Math.min(post.length - 1, Math.round(s * 60))].eye[2];
    assert.ok(zAt(0.1) <= z0 - 0.08, `${label}: eyeZ at 0.10 s (${zAt(0.1).toFixed(2)}) stalled near standing ${z0.toFixed(2)}`);
    assert.ok(zAt(0.2) <= 1.46, `${label}: eyeZ at 0.20 s (${zAt(0.2).toFixed(2)}) stalled above 1.46 yd`);
    assert.ok(zAt(0.3) <= 1.12, `${label}: eyeZ at 0.30 s (${zAt(0.3).toFixed(2)}) stalled above 1.12 yd`);

    let offTicks = 0;
    let maxStep = 0;
    let maxKneeDv = 0;
    for (let i = 0; i < post.length; i++) {
      assert.ok(post[i].eye[2] <= z0 + 0.015, `${label}: eyeZ rose to ${post[i].eye[2].toFixed(2)} above ${z0.toFixed(2)}`);
      if (post[i].deadFor <= 0.5 && post[i].ndcY < -1) offTicks++;
      if (i > 0) {
        maxStep = Math.max(maxStep, Math.hypot(post[i].eye[0] - post[i - 1].eye[0], post[i].eye[1] - post[i - 1].eye[1], post[i].eye[2] - post[i - 1].eye[2]));
      }
      if (i >= 2) {
        for (let leg = 0; leg < 2; leg++) {
          const a = post[i - 2].J.legs[leg].knee;
          const b = post[i - 1].J.legs[leg].knee;
          const c = post[i].J.legs[leg].knee;
          const pa = post[i - 2].J.pelvis;
          const pb = post[i - 1].J.pelvis;
          const pc = post[i].J.pelvis;
          const dv = Math.hypot(
            (c[0] - pc[0] - 2 * (b[0] - pb[0]) + (a[0] - pa[0])) * 60,
            (c[1] - pc[1] - 2 * (b[1] - pb[1]) + (a[1] - pa[1])) * 60,
            (c[2] - pc[2] - 2 * (b[2] - pb[2]) + (a[2] - pa[2])) * 60
          );
          maxKneeDv = Math.max(maxKneeDv, dv);
        }
      }
    }
    assert.ok(offTicks <= 4, `${label}: sacker helmet dropped off bottom for ${(offTicks * 1000 / 60).toFixed(0)} ms`);
    assert.ok(maxStep <= 0.12, `${label}: eye step ${maxStep.toFixed(3)} yd/tick`);
    assert.ok(maxKneeDv < 4.2, `${label}: QB knee Δv ${maxKneeDv.toFixed(2)} yd/s`);
  }
  assert.ok(checked >= 7, `expected >= 7 fallBack sacks checked, got ${checked}`);
});

test("rig arm IK stays continuous when a hand sweeps across the elbow-hint ray", async () => {
  const m = await load();
  const build = { h: 1, w: 1, d: 1 };
  const p = { x: 0, y: 0 };
  for (const side of [0, 1]) {
    const s = side ? 1 : -1;
    let prev = null;
    let maxStep = 0;
    // Sweep the hand straight across the default (-0.75, s*0.55, -0.5) hint
    // ray behind the shoulder (matching a beaten blocker's turn-to-run).
    for (let i = 0; i <= 40; i++) {
      const a = -0.15 + (0.3 * i) / 40;
      const hands = [
        [0.34, -0.18, 1.16],
        [0.34, 0.18, 1.16],
      ];
      hands[side] = [-0.15, s * 0.474, 1.255 + a];
      const J = m.rig.solve({ kind: "block", engaged: true, face: Math.PI / 2, pelvisF: 0, pelvisR: 0, pelvisZ: 0.96, pitch: 0.3, roll: 0, twist: 0, headYaw: 0, headPitch: 0, hands, feet: [[0, -0.16, 0], [0, 0.16, 0]] }, p, build, 1);
      const e = J.arms[side].elbow;
      if (prev) maxStep = Math.max(maxStep, Math.hypot(e[0] - prev[0], e[1] - prev[1], e[2] - prev[2]));
      prev = e;
    }
    assert.ok(maxStep < 0.08, `arm ${side} elbow jumped ${maxStep.toFixed(3)} yd across the hint ray`);
    // Near-zero shoulder-to-hand distance must clamp to |l1 - l2| so neither
    // arm bone stretches past its rest length.
    const collapsed = m.rig.solve({ kind: "rush", face: Math.PI / 2, pelvisF: 0, pelvisR: 0, pelvisZ: 0.88, pitch: 0.5, roll: 0, twist: 0, headYaw: 0, headPitch: 0, hands: [[0.25, -0.25, 1.35], [0.25, 0.25, 1.35]], feet: [[0, -0.16, 0], [0, 0.16, 0]] }, p, build, 1);
    const arm = collapsed.arms[side];
    const l1 = Math.hypot(arm.elbow[0] - arm.sh[0], arm.elbow[1] - arm.sh[1], arm.elbow[2] - arm.sh[2]);
    const l2 = Math.hypot(arm.hand[0] - arm.elbow[0], arm.hand[1] - arm.elbow[1], arm.hand[2] - arm.elbow[2]);
    assert.ok(Math.abs(l1 - m.rig.DIM.upperArm) < 0.002 && Math.abs(l2 - m.rig.DIM.foreArm) < 0.002, `arm ${side} bone lengths stretched (${l1.toFixed(4)}, ${l2.toFixed(4)})`);
    // Ball-reach arms (reach > 0.03) stay off the trench elbow steering so
    // captured WRs/DBs grafting rig.solve arms never gain extra elbow snaps.
    const reachHands = [[0.34, -0.18, 1.16], [0.34, 0.18, 1.16]];
    reachHands[side] = [-0.15, s * 0.474, 1.255];
    const baseReach = m.rig.solve({ kind: "run", reach: 0, face: Math.PI / 2, pelvisF: 0, pelvisR: 0, pelvisZ: 0.96, pitch: 0.3, roll: 0, twist: 0, headYaw: 0, headPitch: 0, hands: reachHands, feet: [[0, -0.16, 0], [0, 0.16, 0]] }, p, build, 1);
    const passReach = m.rig.solve({ kind: "block", engaged: true, reach: 0.6, face: Math.PI / 2, pelvisF: 0, pelvisR: 0, pelvisZ: 0.96, pitch: 0.3, roll: 0, twist: 0, headYaw: 0, headPitch: 0, hands: reachHands, feet: [[0, -0.16, 0], [0, 0.16, 0]] }, p, build, 1);
    const dReach = Math.hypot(baseReach.arms[side].elbow[0] - passReach.arms[side].elbow[0], baseReach.arms[side].elbow[1] - passReach.arms[side].elbow[1], baseReach.arms[side].elbow[2] - passReach.arms[side].elbow[2]);
    assert.ok(dReach < 1e-6, `ball-reach arm ${side} drifted ${dReach.toFixed(4)} yd from neutral hint`);
  }
  // Drawn fallback bodies (captured clips off) must keep run/free-rush elbows
  // tucked at the sides, avoid elbow flips, and preserve exact bone lengths.
  const bendNormal = (a) => {
    const ux = a.hand[0] - a.sh[0], uy = a.hand[1] - a.sh[1], uz = a.hand[2] - a.sh[2];
    const ul = Math.hypot(ux, uy, uz) || 1;
    const ex = a.elbow[0] - a.sh[0], ey = a.elbow[1] - a.sh[1], ez = a.elbow[2] - a.sh[2];
    const d = (ex * ux + ey * uy + ez * uz) / ul;
    const px = ex - (ux / ul) * d, py = ey - (uy / ul) * d, pz = ez - (uz / ul) * d;
    const pl = Math.hypot(px, py, pz);
    return pl > 0.015 ? [px / pl, py / pl, pz / pl] : null;
  };
  let runFrames = 0;
  let runOver15 = 0;
  let lineOver15 = 0;
  let badBoneLen = 0;
  let drawnFlips = 0;
  let freeRushMaxFlare = 0;
  for (const [seed, formation, coverage] of [
    [1, "gunTrips", "cover3"], [2, "aceTwins", "cover3"], [3, "gunTrips", "cover0"],
    [4, "aceTwins", "cover0"], [5, "gunTrips", "cover0"], [6, "aceTwins", "cover1Blitz"],
  ]) {
    const state = m.engine.createSnap({ ...snapSetup(m), seed, los: 35, formation, concept: seed % 2 ? "stick" : "flood", kill: "verts", coverage, auto: true });
    m.engine.command(state, { type: "snap" });
    const motion = m.motion.createMotion();
    const prev = new Map();
    const prevN = new Map();
    for (let i = 0; i < 200 && state.phase !== "dead"; i++) {
      m.engine.step(state);
      const ctx = { state, snap: i === 0, fallers: new Set(), deadFor: 0 };
      for (const pl of [...state.offense, ...state.defense]) {
        const pose = motion.pose(pl, ctx, (i + 1) / 60, null);
        const J = m.rig.solve(pose, pl, m.rig.buildOf(pl), 1, pl.x, pl.y);
        const rx = J.arms[1].sh[0] - J.arms[0].sh[0], ry = J.arms[1].sh[1] - J.arms[0].sh[1], rl = Math.hypot(rx, ry) || 1;
        for (let s = 0; s < 2; s++) {
          const a = J.arms[s];
          const l1 = Math.hypot(a.elbow[0] - a.sh[0], a.elbow[1] - a.sh[1], a.elbow[2] - a.sh[2]);
          const l2 = Math.hypot(a.hand[0] - a.elbow[0], a.hand[1] - a.elbow[1], a.hand[2] - a.elbow[2]);
          if (Math.abs(l1 - m.rig.DIM.upperArm * J.k) > 0.01 || Math.abs(l2 - m.rig.DIM.foreArm * J.k) > 0.01) badBoneLen++;
          // (Once a tackle has begun the rush is over: he is in the pile or running to it.)
          if (!state.tackle && pose.kind === "rush" && !pose.engaged && !pose.handTarget && (pose.rise === undefined || pose.rise >= 1) && Math.hypot(pl.vx || 0, pl.vy || 0) > 2) {
            const fl = (((a.elbow[0] - a.sh[0]) * rx + (a.elbow[1] - a.sh[1]) * ry) / rl) * (s ? 1 : -1) / J.k;
            if (fl > freeRushMaxFlare) freeRushMaxFlare = fl;
          }
        }
        const eb = J.arms.map((a) => [a.elbow[0] - J.pelvis[0], a.elbow[1] - J.pelvis[1], a.elbow[2] - J.pelvis[2]]);
        const ns = [bendNormal(J.arms[0]), bendNormal(J.arms[1])];
        const h = prev.get(pl.id);
        const pn = prevN.get(pl.id);
        if (h && h.length === 2 && pn && i > 15) {
          if (pose.kind === "run") runFrames++;
          for (let s = 0; s < 2; s++) {
            const dv = Math.hypot((eb[s][0] - 2 * h[1][s][0] + h[0][s][0]) * 60, (eb[s][1] - 2 * h[1][s][1] + h[0][s][1]) * 60, (eb[s][2] - 2 * h[1][s][2] + h[0][s][2]) * 60);
            if (dv > 15) {
              if (pose.kind === "run") runOver15++;
              else if (pose.kind === "block" || pose.kind === "rush") lineOver15++;
            }
            if (ns[s] && pn[s]) {
              const ang = (Math.acos(Math.max(-1, Math.min(1, ns[s][0] * pn[s][0] + ns[s][1] * pn[s][1] + ns[s][2] * pn[s][2]))) * 180) / Math.PI;
              if (ang > 60) drawnFlips++;
            }
          }
        }
        prev.set(pl.id, h ? [h[1] || h[0], eb] : [eb]);
        prevN.set(pl.id, ns);
      }
    }
  }
  assert.strictEqual(badBoneLen, 0, `drawn fallback stretched arm bones ${badBoneLen} times`);
  assert.ok(runFrames > 1000 && runOver15 / runFrames < 0.05, `drawn run elbow >15 yd/s rate ${(100 * runOver15 / Math.max(1, runFrames)).toFixed(2)}% (${runOver15}/${runFrames})`);
  assert.ok(drawnFlips <= 50, `drawn elbow >60deg flips=${drawnFlips}`);
  assert.ok(lineOver15 <= 4, `drawn block/rush elbow >15 yd/s count=${lineOver15}`);
  assert.ok(freeRushMaxFlare < 0.22, `drawn free-rusher elbow flared ${freeRushMaxFlare.toFixed(3)} yd sideways`);
});

test("lineman engagement intent releases cleanly on shed, pumps free-rusher sprint arms, and avoids shed elbow flips", async () => {
  const m = await load();
  const lib = m.captured.parseClips(bytes("mocap.bin"));
  const { createMotion, createApart } = m.motion;
  const { createCaptured } = m.captured;

  const plays = [
    ["aceTwins", "flood", "cover3", 6],
    ["gunTrips", "mesh", "cover3", 8],
    ["gunTrips", "stick", "cover3", 10],
    ["gunTrips", "stick", "cover0", 1],
    ["aceTwins", "verts", "cover3", 3],
    ["gunTrips", "flood", "cover3", 2],
  ];

  let shedFrames = 0;
  let beatenEngaged = 0;
  let freedEngaged = 0;
  let preFarEngaged = 0;
  let preFarTotal = 0;
  let missingTarget = 0;
  let engagedChecks = 0;
  let maxShedDv = 0;
  const freeExts = [];
  const freeSpans = new Map();
  let sawSackReach = false;

  for (const [formation, concept, coverage, seed] of plays) {
    const state = m.engine.createSnap({ ...snapSetup(m), seed, los: 35, formation, concept, kill: "verts", coverage, auto: true });
    m.engine.command(state, { type: "snap" });
    const motion = createMotion();
    const captured = createCaptured(lib);
    const apart = createApart();
    const dt = 1 / 60;
    let now = 0;
    const prevRel = new Map();
    const prevV = new Map();
    const shedAt = new Map();
    const hadContact = new Set();

    for (let f = 0; f < 320; f++) {
      m.engine.step(state);
      now += dt;
      if (state.phase === "dead") break;
      const ctx = { state, lead: 0, huddle: false, fallers: null, deadFor: 0, replay: false, snap: f === 0, eyes: state.qb.id, eyesUp: 0 };
      const list = [...state.offense, ...state.defense].map((p) => ({ p, on: null, pose: motion.pose(p, ctx, now, null), x: p.x, y: p.y, v: null }));
      apart.update(list, 1, dt, f === 0, state.phase !== "presnap");
      const byId = new Map();
      for (const it of list) {
        it.J = captured.joints(it, ctx, now, 1);
        byId.set(it.p.id, it);
      }
      for (const d of state.defense) {
        if (!d.rush) continue;
        const b = d.rush.blockerId ? state.byId[d.rush.blockerId] : null;
        if (d.rush.phase === "engaged") hadContact.add(d.id);
        // (A rusher let go in the struggle without having won his block has neither shed it nor set off on a rush.)
        const letGo = !!state.tackle && hadContact.has(d.id) && !shedAt.has(d.id) && !(d.rush.engagedT >= d.rush.winT);
        if (d.rush.phase === "free" && hadContact.has(d.id) && !shedAt.has(d.id) && !letGo) shedAt.set(d.id, { t: now, blockerId: d.rush.blockerId });
        const itD = byId.get(d.id);
        const itB = b ? byId.get(b.id) : null;
        // Pre-contact far approach should not engage into empty air.
        if (d.rush.phase === "approach" && b && state.t >= 0.3) {
          const dist = Math.hypot(d.x - b.x, d.y - b.y);
          if (dist > 1.7 && dist < 2.6) {
            preFarTotal++;
            if (itD.pose.engaged || (itB && itB.pose.engaged)) preFarEngaged++;
          }
        }
        if (itD.pose.engaged) {
          engagedChecks++;
          if (!itD.pose.handTarget || !itD.pose.handTarget.id) missingTarget++;
        }
        if (itB && itB.pose.engaged) {
          engagedChecks++;
          if (!itB.pose.handTarget || !itB.pose.handTarget.id) missingTarget++;
        }
        // Track shed window (0..0.75 s after rusher wins).
        const sh = shedAt.get(d.id);
        if (sh && now - sh.t <= 0.75) {
          shedFrames++;
          if (itD.pose.engaged) freedEngaged++;
          const beatIt = sh.blockerId ? byId.get(sh.blockerId) : null;
          if (beatIt && beatIt.pose.engaged) beatenEngaged++;
        }
        // Free rusher arms: pumping sprint > 2.5 yd from QB, sackReach when closing inside 1.8 yd.
        if (d.rush.phase === "free") {
          const qd = Math.hypot(d.x - state.qb.x, d.y - state.qb.y);
          if (qd < 1.6 && itD.pose.handTarget && itD.pose.handTarget.role === "sackReach") sawSackReach = true;
          if (qd > 2.5 && state.t >= 0.5 && itD.pose.kind === "rush" && !letGo) {
            const armLen = (m.rig.DIM.upperArm + m.rig.DIM.foreArm) * itD.J.k;
            const e0 = Math.hypot(itD.J.arms[0].hand[0] - itD.J.arms[0].sh[0], itD.J.arms[0].hand[1] - itD.J.arms[0].sh[1], itD.J.arms[0].hand[2] - itD.J.arms[0].sh[2]) / armLen;
            const e1 = Math.hypot(itD.J.arms[1].hand[0] - itD.J.arms[1].sh[0], itD.J.arms[1].hand[1] - itD.J.arms[1].sh[1], itD.J.arms[1].hand[2] - itD.J.arms[1].sh[2]) / armLen;
            freeExts.push(Math.max(e0, e1));
            const key = `${formation}:${seed}:${d.id}`;
            const fh = (itD.J.arms[0].hand[0] - itD.J.arms[0].sh[0]) * Math.cos(itD.pose.face) + (itD.J.arms[0].hand[1] - itD.J.arms[0].sh[1]) * Math.sin(itD.pose.face);
            const rec = freeSpans.get(key) || { lo: Infinity, hi: -Infinity, n: 0 };
            rec.lo = Math.min(rec.lo, fh);
            rec.hi = Math.max(rec.hi, fh);
            rec.n++;
            freeSpans.set(key, rec);
          }
        }
      }
      // Track upper-body joint velocity discontinuities during shed windows.
      for (const it of list) {
        const J = it.J;
        const pts = [J.chest, J.head, J.arms[0].sh, J.arms[0].elbow, J.arms[0].hand, J.arms[1].sh, J.arms[1].elbow, J.arms[1].hand].map((q) => [q[0] - J.pelvis[0], q[1] - J.pelvis[1], q[2] - J.pelvis[2]]);
        const pr = prevRel.get(it.p.id);
        if (pr) {
          const vs = pts.map((q, i) => [(q[0] - pr[i][0]) / dt, (q[1] - pr[i][1]) / dt, (q[2] - pr[i][2]) / dt]);
          const pv = prevV.get(it.p.id);
          if (pv) {
            let inShed = false;
            for (const [rid, sh] of shedAt) if ((rid === it.p.id || sh.blockerId === it.p.id) && now - sh.t <= 0.75) inShed = true;
            if (inShed) {
              for (let i = 0; i < vs.length; i++) {
                const dv = Math.hypot(vs[i][0] - pv[i][0], vs[i][1] - pv[i][1], vs[i][2] - pv[i][2]);
                if (dv > maxShedDv) maxShedDv = dv;
              }
            }
          }
          prevV.set(it.p.id, vs);
        }
        prevRel.set(it.p.id, pts);
      }
    }
  }

  freeExts.sort((a, b) => a - b);
  const freeExtP90 = freeExts[Math.floor(freeExts.length * 0.9)] || 0;
  const pumpedRushers = [...freeSpans.values()].filter((r) => r.n >= 15 && r.hi - r.lo > 0.12).length;
  const longRushers = [...freeSpans.values()].filter((r) => r.n >= 15).length;

  assert.ok(shedFrames > 100, `expected shed frames, got ${shedFrames}`);
  assert.strictEqual(beatenEngaged, 0, `beaten blocker stayed engaged on ${beatenEngaged}/${shedFrames} shed frames`);
  assert.strictEqual(freedEngaged, 0, `freed rusher stayed engaged on ${freedEngaged}/${shedFrames} shed frames`);
  assert.ok(preFarTotal > 50 && preFarEngaged === 0, `engaged into empty air beyond 1.7 yd on ${preFarEngaged}/${preFarTotal} pre-contact frames`);
  assert.ok(engagedChecks > 100 && missingTarget === 0, `engaged poses missing handTarget on ${missingTarget}/${engagedChecks}`);
  assert.ok(maxShedDv < 14, `shed upper-body Δv spiked to ${maxShedDv.toFixed(2)} yd/s`);
  assert.ok(freeExtP90 < 0.8, `free rusher >2.5 yd from QB arm extension p90=${freeExtP90.toFixed(2)} (should pump sprint arms, not lock straight)`);
  assert.ok(longRushers > 0 && pumpedRushers === longRushers, `only ${pumpedRushers}/${longRushers} free rushers pumped their arms while sprinting`);
  assert.ok(sawSackReach, "expected closing free rusher to enter sackReach inside 1.6 yd of QB");
});

test("placeHands keeps locked hands on the man, arms clear of each other, and smooth on shed and fall", async () => {
  const m = await load();
  const lib = m.captured.parseClips(bytes("mocap.bin"));
  const { createMotion, createApart } = m.motion;
  const { createCaptured } = m.captured;
  const { DIM, buildOf } = m.rig;

  const segDist = (p, a, b) => {
    const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
    const l2 = dx * dx + dy * dy + dz * dz;
    const t = l2 > 1e-9 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy + (p[2] - a[2]) * dz) / l2)) : 0;
    return Math.hypot(p[0] - (a[0] + dx * t), p[1] - (a[1] + dy * t), p[2] - (a[2] + dz * t));
  };
  const segSegDist = (a0, a1, b0, b1) => {
    let best = Infinity;
    for (let i = 0; i <= 6; i++) {
      const s = i / 6;
      const q = [a0[0] + (a1[0] - a0[0]) * s, a0[1] + (a1[1] - a0[1]) * s, a0[2] + (a1[2] - a0[2]) * s];
      const d = segDist(q, b0, b1);
      if (d < best) best = d;
    }
    return best;
  };
  const bodyCapsOf = (it) => {
    const J = it.J, k = J.k, b = buildOf(it.p);
    return [
      [J.pelvis, J.chest, 0.145 * b.d * k],
      [J.arms[0].sh, J.arms[1].sh, 0.125 * b.d * k],
      [J.legs[0].hip, J.legs[1].hip, 0.135 * b.d * k],
      [J.head, J.head, 0.165 * k],
    ];
  };
  const bendN = (arm) => {
    const ax = arm.hand[0] - arm.sh[0], ay = arm.hand[1] - arm.sh[1], az = arm.hand[2] - arm.sh[2];
    const al = Math.hypot(ax, ay, az);
    if (al < 1e-4) return null;
    const ux = ax / al, uy = ay / al, uz = az / al;
    const ex = arm.elbow[0] - arm.sh[0], ey = arm.elbow[1] - arm.sh[1], ez = arm.elbow[2] - arm.sh[2];
    const d = ex * ux + ey * uy + ez * uz;
    const nx = ex - ux * d, ny = ey - uy * d, nz = ez - uz * d;
    const nl = Math.hypot(nx, ny, nz);
    return nl > 0.03 ? [nx / nl, ny / nl, nz / nl] : null;
  };

  const plays = [
    ["aceTwins", "flood", "cover3", 6],
    ["gunTrips", "mesh", "cover3", 8],
    ["gunTrips", "stick", "cover3", 10],
    ["gunTrips", "stick", "cover0", 1],
    ["aceTwins", "verts", "cover3", 3],
    ["gunTrips", "flood", "cover3", 2],
    ["gunDoubles", "slantFlat", "cover1", 4],
    ["gunBunch", "mesh", "cover2", 7],
  ];

  for (const scale of [1, 1.14]) {
    let lockedPairs = 0;
    let bInR = 0;
    let rInB = 0;
    let armCross = 0;
    let bAir = 0;
    let rArmFrames = 0;
    let rElbHighWide = 0;
    let rReachArms = 0;
    let rReachOffPad = 0;
    let rFarFloat = 0;
    let helmHits = 0;
    let badBone = 0;
    let trenchFlips = 0;
    let maxShedDf1 = 0;
    let shedChecks = 0;
    const bClosest = [];

    for (const [formation, concept, coverage, seed] of plays) {
      const state = m.engine.createSnap({ ...snapSetup(m), seed, los: 35, formation, concept, kill: "verts", coverage, auto: true });
      m.engine.command(state, { type: "snap" });
      const motion = createMotion();
      const captured = createCaptured(lib);
      const apart = createApart();
      assert.strictEqual(typeof captured.placeHands, "function", "createCaptured must expose placeHands");
      const dt = 1 / 60;
      let now = 0;
      const prevN = new Map();
      const prevRel = new Map();
      const prevV = new Map();
      const hadEng = new Set();
      const shedTick = new Map();

      for (let f = 0; f < 300; f++) {
        m.engine.step(state);
        now += dt;
        const dead = state.phase === "dead";
        const ctx = { state, lead: 0, huddle: false, fallers: null, deadFor: dead ? 0.1 : 0, replay: false, snap: f === 0, eyes: state.qb.id, eyesUp: 0 };
        const list = [...state.offense, ...state.defense].map((p) => ({ p, on: null, pose: motion.pose(p, ctx, now, null), x: p.x, y: p.y, v: null }));
        apart.update(list, scale, dt, f === 0, state.phase !== "presnap");
        const byId = new Map();
        for (const it of list) {
          it.J = captured.joints(it, ctx, now, scale);
          byId.set(it.p.id, it);
        }
        captured.placeHands(list, ctx, now);

        for (const it of list) {
          const J = it.J;
          for (let h = 0; h < 2; h++) {
            const a = J.arms[h];
            const l1 = Math.hypot(a.elbow[0] - a.sh[0], a.elbow[1] - a.sh[1], a.elbow[2] - a.sh[2]);
            const l2 = Math.hypot(a.hand[0] - a.elbow[0], a.hand[1] - a.elbow[1], a.hand[2] - a.elbow[2]);
            if (Math.abs(l1 - DIM.upperArm * J.k) > 0.01 || Math.abs(l2 - DIM.foreArm * J.k) > 0.01) badBone++;
            const n = bendN(a);
            const k = `${it.p.id}:${h}`;
            const pn = prevN.get(k);
            if (n && pn && (it.pose.kind === "block" || it.pose.kind === "rush") && f > 5) {
              const ang = (Math.acos(Math.max(-1, Math.min(1, n[0] * pn[0] + n[1] * pn[1] + n[2] * pn[2]))) * 180) / Math.PI;
              if (ang > 60) trenchFlips++;
            }
            prevN.set(k, n);
          }
        }

        for (const d of state.defense) {
          if (!d.rush) continue;
          if (d.rush.phase === "engaged") hadEng.add(d.id);
          if (d.rush.phase === "free" && hadEng.has(d.id) && !shedTick.has(d.id)) shedTick.set(d.id, f);
          const itD = byId.get(d.id);
          const itB = d.rush.blockerId ? byId.get(d.rush.blockerId) : null;
          if (!dead && d.rush.phase === "engaged" && itB && itB.pose.engaged && itD.pose.engaged) {
            lockedPairs++;
            const cR = bodyCapsOf(itD);
            const cB = bodyCapsOf(itB);
            const bB = buildOf(itB.p), bR = buildOf(itD.p);
            const rForeB = 0.055 * bB.d * itB.J.k, rHandB = 0.045 * itB.J.k;
            const rForeR = 0.055 * bR.d * itD.J.k, rHandR = 0.045 * itD.J.k;
            const rUpB = 0.065 * bB.d * itB.J.k, rUpR = 0.065 * bR.d * itD.J.k;

            let worstB = -9, minGapB0 = 9, minGapB1 = 9;
            for (let h = 0; h < 2; h++) {
              const a = itB.J.arms[h];
              for (const [ca, cb, rc] of cR) {
                const ph = rc + rHandB - segDist(a.hand, ca, cb);
                const pf = rc + rForeB - segSegDist(a.elbow, a.hand, ca, cb);
                if (ph > worstB) worstB = ph;
                if (pf > worstB) worstB = pf;
                const gap = segDist(a.hand, ca, cb) - (rc + rHandB);
                if (h === 0 && gap < minGapB0) minGapB0 = gap;
                if (h === 1 && gap < minGapB1) minGapB1 = gap;
              }
            }
            if (worstB > 0.05) bInR++;
            if (minGapB0 > 0.15 && minGapB1 > 0.15) bAir++;
            bClosest.push(Math.min(minGapB0, minGapB1));

            let worstR = -9;
            const kR = itD.J.k;
            const armLenR = (DIM.upperArm + DIM.foreArm) * kR;
            const sLenR = Math.hypot(itD.J.spine[0], itD.J.spine[1], itD.J.spine[2]) || 1;
            const rLenR = Math.hypot(itD.J.right[0], itD.J.right[1], itD.J.right[2]) || 1;
            for (let h = 0; h < 2; h++) {
              const a = itD.J.arms[h];
              rArmFrames++;
              const ex = a.elbow[0] - a.sh[0], ey = a.elbow[1] - a.sh[1], ez = a.elbow[2] - a.sh[2];
              const eUp = (ex * itD.J.spine[0] + ey * itD.J.spine[1] + ez * itD.J.spine[2]) / sLenR;
              const eOut = ((ex * itD.J.right[0] + ey * itD.J.right[1] + ez * itD.J.right[2]) / rLenR) * (h ? 1 : -1);
              if (eOut > 0.22 * kR && eUp > -0.14 * kR) rElbHighWide++;
              let dShSurf = Infinity;
              let dHandSurf = Infinity;
              for (let ci = 0; ci < cB.length; ci++) {
                const [ca, cb, rc] = cB[ci];
                const ph = rc + rHandR - segDist(a.hand, ca, cb);
                const pf = rc + rForeR - segSegDist(a.elbow, a.hand, ca, cb);
                if (ph > worstR) worstR = ph;
                if (pf > worstR) worstR = pf;
                if (ci < 3) {
                  const gs = segDist(a.sh, ca, cb) - rc;
                  const gh = segDist(a.hand, ca, cb) - rc;
                  if (gs < dShSurf) dShSurf = gs;
                  if (gh < dHandSurf) dHandSurf = gh;
                } else if (ph > 0.02) {
                  helmHits++;
                }
              }
              if (dShSurf < 0.85 * armLenR) {
                rReachArms++;
                if (dHandSurf > 0.15) rReachOffPad++;
              }
              if (dHandSurf > 0.25) rFarFloat++;
            }
            if (worstR > 0.05) rInB++;

            let worstArm = -9;
            const segsB = [
              [itB.J.arms[0].sh, itB.J.arms[0].elbow, rUpB], [itB.J.arms[0].elbow, itB.J.arms[0].hand, rForeB],
              [itB.J.arms[1].sh, itB.J.arms[1].elbow, rUpB], [itB.J.arms[1].elbow, itB.J.arms[1].hand, rForeB],
            ];
            const segsR = [
              [itD.J.arms[0].sh, itD.J.arms[0].elbow, rUpR], [itD.J.arms[0].elbow, itD.J.arms[0].hand, rForeR],
              [itD.J.arms[1].sh, itD.J.arms[1].elbow, rUpR], [itD.J.arms[1].elbow, itD.J.arms[1].hand, rForeR],
            ];
            for (const [a0, a1, ra] of segsB) {
              for (const [b0, b1, rb] of segsR) {
                const pen = ra + rb - segSegDist(a0, a1, b0, b1);
                if (pen > worstArm) worstArm = pen;
              }
            }
            if (worstArm > 0.05) armCross++;
          }
        }

        // Check freed-rusher +17 ms (df+1) velocity jump after shed let-go.
        for (const it of list) {
          const J = it.J;
          const pts = [J.arms[0].elbow, J.arms[0].hand, J.arms[1].elbow, J.arms[1].hand].map((q) => [q[0] - J.pelvis[0], q[1] - J.pelvis[1], q[2] - J.pelvis[2]]);
          const pr = prevRel.get(it.p.id);
          if (pr) {
            const vs = pts.map((q, i) => [(q[0] - pr[i][0]) / dt, (q[1] - pr[i][1]) / dt, (q[2] - pr[i][2]) / dt]);
            const pv = prevV.get(it.p.id);
            const sf = shedTick.get(it.p.id);
            if (pv && sf !== undefined && f === sf + 1) {
              shedChecks++;
              for (let i = 0; i < vs.length; i++) {
                const dv = Math.hypot(vs[i][0] - pv[i][0], vs[i][1] - pv[i][1], vs[i][2] - pv[i][2]);
                if (dv > maxShedDf1) maxShedDf1 = dv;
              }
            }
            prevV.set(it.p.id, vs);
          }
          prevRel.set(it.p.id, pts);
        }
        if (dead) break;
      }
    }

    bClosest.sort((a, b) => a - b);
    const medGap = bClosest[Math.floor(bClosest.length / 2)] ?? 9;

    assert.ok(lockedPairs > 400, `scale ${scale}: expected locked trench pairs, got ${lockedPairs}`);
    assert.strictEqual(badBone, 0, `scale ${scale}: stretched arm bones ${badBone} times`);
    assert.strictEqual(trenchFlips, 0, `scale ${scale}: trench elbow flipped >60deg ${trenchFlips} times`);
    assert.ok(bInR / lockedPairs < 0.08, `scale ${scale}: blocker passed into rusher >0.05 yd on ${(100 * bInR / lockedPairs).toFixed(1)}% (${bInR}/${lockedPairs})`);
    assert.ok(rInB / lockedPairs < 0.1, `scale ${scale}: rusher passed into blocker >0.05 yd on ${(100 * rInB / lockedPairs).toFixed(1)}% (${rInB}/${lockedPairs})`);
    assert.ok(armCross / lockedPairs < 0.15, `scale ${scale}: locked arms crossed >0.05 yd on ${(100 * armCross / lockedPairs).toFixed(1)}% (${armCross}/${lockedPairs})`);
    assert.ok(bAir / lockedPairs < 0.12, `scale ${scale}: blocker hands hung >0.15 yd off rusher on ${(100 * bAir / lockedPairs).toFixed(1)}% (${bAir}/${lockedPairs})`);
    assert.ok(rElbHighWide / rArmFrames < 0.04, `scale ${scale}: locked rusher elbows winged high&wide on ${(100 * rElbHighWide / rArmFrames).toFixed(1)}% (${rElbHighWide}/${rArmFrames})`);
    assert.ok(rReachArms > 200 && rReachOffPad / rReachArms < (scale > 1.05 ? 0.08 : 0.06), `scale ${scale}: reachable rusher hand >0.15 yd off blocker pad on ${(100 * rReachOffPad / rReachArms).toFixed(1)}% (${rReachOffPad}/${rReachArms})`);
    assert.ok(rFarFloat / rArmFrames < 0.12, `scale ${scale}: locked rusher hands floated >0.25 yd off blocker on ${(100 * rFarFloat / rArmFrames).toFixed(1)}% (${rFarFloat}/${rArmFrames})`);
    assert.strictEqual(helmHits, 0, `scale ${scale}: locked rusher hand hit blocker helmet ${helmHits} times`);
    assert.ok(medGap < 0.07 * scale, `scale ${scale}: blocker closest-hand median gap=${medGap.toFixed(3)} yd`);
    assert.ok(shedChecks > 0 && maxShedDf1 < 4.5, `scale ${scale}: freed-rusher +17ms let-go arm Δv=${maxShedDf1.toFixed(2)} yd/s (${shedChecks} sheds)`);
  }
});

test("at contact both bodies absorb the hit and settle without a lean, take swaps cross-fade, and beaten/throw turns never snap at 14 rad/s", async () => {
  const m = await load();
  const lib = m.captured.parseClips(bytes("mocap.bin"));
  const { createMotion, createApart } = m.motion;
  const { createCaptured } = m.captured;
  const dt = 1 / 60;
  const angDiff = (a, b) => ((a - b + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
  const leanDeg = (J, face) => Math.atan2((J.chest[0] - J.pelvis[0]) * Math.cos(face) + (J.chest[1] - J.pelvis[1]) * Math.sin(face), J.chest[2] - J.pelvis[2]) * (180 / Math.PI);

  let contacts = 0;
  let maxBlockBodyDv = 0;
  let maxRushBodyDv = 0;
  let maxBlockUpperDv = 0;
  let rusherGives = 0;
  let blockerRocks = 0;
  let maxSustainedLeanDrift = 0;
  let maxSurge = 0;
  let beatenChecks = 0;
  let maxBeatenFaceRate = 0;
  let maxThrowTrenchFaceRate = 0;
  let fbThrowSwaps = 0;
  let maxFbThrowUpperDv = 0;

  const cases = [
    { seed: 4, formation: "gunTrips", concept: "stick", coverage: "cover1", throwAt: 1.8 },
    { seed: 8, formation: "gunTrips", concept: "mesh", coverage: "cover1", throwAt: 1.8 },
    { seed: 10, formation: "gunTrips", concept: "stick", coverage: "cover1", throwAt: null },
    { seed: 10, formation: "gunTrips", concept: "mesh", coverage: "cover1", throwAt: null },
    { seed: 21, formation: "aceTwins", concept: "stick", coverage: "cover1", throwAt: 1.8 },
    { seed: 18, formation: "aceTwins", concept: "flood", coverage: "cover1", throwAt: 1.8 },
  ];

  for (const tc of cases) {
    const state = m.engine.createSnap({ ...snapSetup(m), seed: tc.seed, los: 35, formation: tc.formation, concept: tc.concept, coverage: tc.coverage, auto: true });
    const motion = createMotion();
    const captured = createCaptured(lib);
    const apart = createApart();
    const eyes = state.qb.id;
    let now = 0;
    let thrown = false;
    const prev = new Map();
    const joltTrack = new Map();
    const wasEng = new Map();

    const step = (f, snap) => {
      const ctx = { state, lead: 0, huddle: false, fallers: null, deadFor: 0, replay: false, snap, eyes };
      const list = [...state.offense, ...state.defense].map((p) => ({ p, pose: motion.pose(p, ctx, now, null), x: p.x, y: p.y, v: null, fixed: p.id === eyes }));
      apart.update(list, 1, dt, snap, state.phase !== "presnap");
      for (const it of list) it.J = captured.joints(it, ctx, now, 1);
      captured.placeHands(list, ctx, now);
      const byId = new Map(list.map((it) => [it.p.id, it]));

      if (!snap && (state.phase === "live" || state.phase === "air")) {
        const bodyDvById = new Map();
        const nextPrev = new Map();
        for (const it of list) {
          const p = it.p;
          const pr = prev.get(p.id);
          const vx = pr ? (it.x - pr.x) / dt : 0;
          const vy = pr ? (it.y - pr.y) / dt : 0;
          const bodyDv = pr && pr.hasV ? Math.hypot(vx - pr.vx, vy - pr.vy) : 0;
          bodyDvById.set(p.id, bodyDv);
          const made = captured.made(p.id);
          const J = it.J;
          const upperPts = [J.chest, J.head, J.arms[0].sh, J.arms[0].elbow, J.arms[0].hand, J.arms[1].sh, J.arms[1].elbow, J.arms[1].hand].map((q) => [q[0] - J.pelvis[0], q[1] - J.pelvis[1], q[2] - J.pelvis[2]]);
          const upperV = pr ? upperPts.map((q, i) => [(q[0] - pr.upperPts[i][0]) / dt, (q[1] - pr.upperPts[i][1]) / dt, (q[2] - pr.upperPts[i][2]) / dt]) : null;
          let upperDv = 0;
          if (upperV && pr.upperV) {
            for (let i = 0; i < upperV.length; i++) {
              const dv = Math.hypot(upperV[i][0] - pr.upperV[i][0], upperV[i][1] - pr.upperV[i][1], upperV[i][2] - pr.upperV[i][2]);
              if (dv > upperDv) upperDv = dv;
            }
          }
          const faceRate = pr ? Math.abs(angDiff(it.pose.face, pr.face)) / dt : 0;
          const isTrench = p.pos === "OL" || p.pos === "DL" || p.pos === "EDGE" || !!p.rush || !!p.block;

          if (it.pose.beaten && pr) {
            beatenChecks++;
            if (faceRate > maxBeatenFaceRate) maxBeatenFaceRate = faceRate;
          }
          if (state.phase === "air" && isTrench && pr) {
            // (A defender caught mid-turn at the release, where he may turn at 8 rad/s, brakes down to 5 at 45 rad/s².)
            const braking = p.side === "D" && !!state.throwInfo && state.t - state.throwInfo.t < 0.1 && pr.faceRate <= 8.01 && faceRate <= pr.faceRate - 40 * dt;
            if (!braking && faceRate > maxThrowTrenchFaceRate) maxThrowTrenchFaceRate = faceRate;
            if ((pr.made === "free:back" && made === "free") || (pr.made === "free" && made === "free:back")) {
              fbThrowSwaps++;
              if (upperDv > maxFbThrowUpperDv) maxFbThrowUpperDv = upperDv;
            }
          }

          if (p.rush && state.phase === "live") {
            const eng = p.rush.phase === "engaged";
            const b = p.rush.blockerId ? byId.get(p.rush.blockerId) : null;
            if (eng && !wasEng.get(p.id) && b) {
              contacts++;
              joltTrack.set(p.id, {
                f0: f,
                blockerId: b.p.id,
                rLean0: leanDeg(J, it.pose.face),
                rLeanMax: leanDeg(J, it.pose.face),
                bLean0: leanDeg(b.J, b.pose.face),
                bLeanMin: leanDeg(b.J, b.pose.face),
                done: false,
              });
            }
            wasEng.set(p.id, eng);
          }

          const tr = joltTrack.get(p.id);
          if (tr && !tr.done && state.phase === "live") {
            const df = f - tr.f0;
            const b = byId.get(tr.blockerId);
            if (!b || !p.rush || p.rush.phase !== "engaged") tr.done = true;
            else {
              if (df >= 0 && df <= 16) {
                if (bodyDv > maxRushBodyDv) maxRushBodyDv = bodyDv;
                const bDv = bodyDvById.get(b.p.id) || 0;
                if (bDv > maxBlockBodyDv) maxBlockBodyDv = bDv;
                const rl = leanDeg(J, it.pose.face);
                const bl = leanDeg(b.J, b.pose.face);
                if (rl > tr.rLeanMax) tr.rLeanMax = rl;
                if (bl < tr.bLeanMin) tr.bLeanMin = bl;
              }
              if (df === 36) {
                if (tr.rLeanMax - tr.rLean0 >= 2) rusherGives++;
                if (tr.bLean0 - tr.bLeanMin >= 1.2) blockerRocks++;
                // (Less the surge of his fight, which goes on while he is engaged.)
                const surge = Math.abs(captured.surge(p.id)) * (180 / Math.PI);
                if (surge > maxSurge) maxSurge = surge;
                const rDrift = Math.abs(leanDeg(J, it.pose.face) - captured.surge(p.id) * (180 / Math.PI) - 28.8);
                if (rDrift > maxSustainedLeanDrift) maxSustainedLeanDrift = rDrift;
                tr.done = true;
              }
            }
          }
          if (p.block && p.block.engaged && state.phase === "live") {
            for (const t of joltTrack.values()) {
              if (t.blockerId === p.id && f >= t.f0 && f <= t.f0 + 18 && upperDv > maxBlockUpperDv) maxBlockUpperDv = upperDv;
            }
          }

          nextPrev.set(p.id, { x: it.x, y: it.y, vx, vy, hasV: !!pr, face: it.pose.face, faceRate, made, upperPts, upperV });
        }
        prev.clear();
        for (const [k, v] of nextPrev) prev.set(k, v);
      } else {
        for (const it of list) {
          const J = it.J;
          const upperPts = [J.chest, J.head, J.arms[0].sh, J.arms[0].elbow, J.arms[0].hand, J.arms[1].sh, J.arms[1].elbow, J.arms[1].hand].map((q) => [q[0] - J.pelvis[0], q[1] - J.pelvis[1], q[2] - J.pelvis[2]]);
          prev.set(it.p.id, { x: it.x, y: it.y, vx: 0, vy: 0, hasV: false, face: it.pose.face, faceRate: 0, made: captured.made(it.p.id), upperPts, upperV: null });
        }
      }
      now += dt;
    };

    step(0, true);
    m.engine.command(state, { type: "snap" });
    for (let f = 1; f <= 260 && state.phase !== "dead"; f++) {
      if (tc.throwAt !== null && !thrown && state.phase === "live" && state.t >= tc.throwAt && state.reads.length) {
        thrown = m.engine.command(state, { type: "throw", id: state.reads[0].id, throwType: "bullet" });
      }
      m.engine.step(state);
      step(f, false);
    }
  }

  assert.ok(contacts >= 15, `expected >= 15 trench contacts, got ${contacts}`);
  assert.ok(maxBlockBodyDv < 3.6, `contact blocker drawn body Δv=${maxBlockBodyDv.toFixed(2)} yd/s (expected < 3.6)`);
  assert.ok(maxRushBodyDv < 4.5, `contact rusher drawn body Δv=${maxRushBodyDv.toFixed(2)} yd/s (expected < 4.5)`);
  assert.ok(maxBlockUpperDv < 3.2, `contact blocker upper-body Δv=${maxBlockUpperDv.toFixed(2)} yd/s (expected < 3.2)`);
  assert.ok(rusherGives >= 8, `expected rusher trunk carry-in on >= 8 contacts, got ${rusherGives}`);
  assert.ok(blockerRocks >= 8, `expected blocker trunk rock-back on >= 8 contacts, got ${blockerRocks}`);
  assert.ok(maxSustainedLeanDrift < 2.5, `rusher lean did not settle back (drift=${maxSustainedLeanDrift.toFixed(2)} deg)`);
  assert.ok(maxSurge < 10, `rusher surge tipped him ${maxSurge.toFixed(1)} deg (expected < 10)`);
  assert.ok(beatenChecks > 40, `expected beaten blocker frames, got ${beatenChecks}`);
  assert.ok(maxBeatenFaceRate <= 5.2, `beaten blocker facing rate=${maxBeatenFaceRate.toFixed(2)} rad/s (expected <= 5.2)`);
  assert.ok(maxThrowTrenchFaceRate <= 5.2, `trench throw facing rate=${maxThrowTrenchFaceRate.toFixed(2)} rad/s (expected <= 5.2)`);
  assert.ok(fbThrowSwaps > 0, `expected free:back <-> free throw transitions, got ${fbThrowSwaps}`);
  assert.ok(maxFbThrowUpperDv < 2.5, `free:back <-> free throw upper-body Δv=${maxFbThrowUpperDv.toFixed(2)} yd/s (expected < 2.5)`);
});

test("contact jolt and trench turns stay stable across stalled frames (dt = 1/60, 0.05, 0.083, and a single 0.1 s hitch)", async () => {
  const m = await load();
  const { createMotion, createApart } = m.motion;
  const angDiff = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b));
  const forms = ["gunTrips", "aceTwins", "gunDoubles", "gunBunch", "gunTrey"];
  const concepts = ["stick", "mesh", "flood", "verts", "slantFlat"];
  const covs = ["cover1", "cover2", "cover3", "cover0", "cover4"];
  const setups = [];
  for (let i = 0; i < 20; i++) {
    setups.push({
      seed: i + 1,
      formation: forms[i % forms.length],
      concept: concepts[i % concepts.length],
      coverage: covs[i % covs.length],
      throwAt: i % 3 === 0 ? 1.9 + (i % 4) * 0.25 : null,
    });
  }

  const runSchedule = (schedule) => {
    let vFlips = 0;
    let faceOvershoots = 0;
    let maxExtraStep = 0;
    let resets = 0;
    for (const tc of setups) {
      const state = m.engine.createSnap({ ...snapSetup(m), seed: tc.seed, los: 35, formation: tc.formation, concept: tc.concept, coverage: tc.coverage, auto: true });
      const motion = createMotion();
      const apart = createApart();
      const eyes = state.qb.id;
      let now = 0;
      let thrown = false;
      let drawIdx = 0;
      const prev = new Map();

      const draw = (dt, snap) => {
        const ctx = { state, lead: 0, huddle: false, fallers: null, deadFor: 0, replay: false, snap, eyes };
        const list = [...state.offense, ...state.defense].map((p) => ({ p, pose: motion.pose(p, ctx, now, null), x: p.x, y: p.y, v: null, fixed: p.id === eyes }));
        apart.update(list, 1, dt, snap, state.phase !== "presnap");
        if (!snap && (state.phase === "live" || state.phase === "air")) {
          for (const it of list) {
            const p = it.p;
            if (!(p.pos === "OL" || p.pos === "DL" || p.pos === "EDGE" || p.rush || p.block)) continue;
            const pr = prev.get(p.id);
            if (pr) {
              const simStep = Math.hypot(p.x - pr.sx, p.y - pr.sy);
              const drawnStep = Math.hypot(it.x - pr.x, it.y - pr.y);
              const extra = drawnStep - simStep;
              if (extra > maxExtraStep) maxExtraStep = extra;
              const vx = (it.x - pr.x) / dt;
              const vy = (it.y - pr.y) / dt;
              if (pr.has && vx * pr.vx + vy * pr.vy < 0 && Math.hypot(vx, vy) > 2.5 && Math.hypot(pr.vx, pr.vy) > 2.5) vFlips++;
              const df = angDiff(it.pose.face, pr.face);
              const dsf = angDiff(p.facing, pr.sf);
              // (Turns in the struggle after a tackle's contact are not trench turns.)
              if (pr.has && !state.tackle && df * pr.df < 0 && Math.abs(df) > 0.08 && Math.abs(pr.df) > 0.08 && Math.abs(dsf) < 0.25) faceOvershoots++;
              prev.set(p.id, { x: it.x, y: it.y, sx: p.x, sy: p.y, vx, vy, face: it.pose.face, sf: p.facing, df, has: true });
            } else {
              prev.set(p.id, { x: it.x, y: it.y, sx: p.x, sy: p.y, vx: 0, vy: 0, face: it.pose.face, sf: p.facing, df: 0, has: false });
            }
          }
        }
      };

      draw(0, true);
      m.engine.command(state, { type: "snap" });
      let acc = 0;
      let nextDt = schedule(0);
      for (let f = 1; f <= 300 && state.phase !== "dead"; f++) {
        if (tc.throwAt !== null && !thrown && state.phase === "live" && state.t >= tc.throwAt && state.reads.length) {
          thrown = m.engine.command(state, { type: "throw", id: state.reads[0].id, throwType: "bullet" });
        }
        m.engine.step(state);
        acc += 1 / 60;
        if (acc + 1e-6 >= nextDt) {
          const dt = Math.min(0.1, acc);
          now += dt;
          draw(dt, false);
          acc = 0;
          drawIdx++;
          nextDt = schedule(drawIdx);
        }
      }
      resets += apart.joltResets();
    }
    return { vFlips, faceOvershoots, maxExtraStep, resets };
  };

  const schedules = [
    ["60 Hz (dt=1/60)", () => 1 / 60],
    ["20 Hz (dt=0.05)", () => 0.05],
    ["12 Hz (dt=0.083)", () => 5 / 60],
    ["single 0.1 s hitch", (i) => (i === 80 ? 0.1 : 1 / 60)],
    ["periodic 0.1 s hitch", (i) => (i % 10 === 9 ? 0.1 : 1 / 60)],
  ];
  for (const [label, sched] of schedules) {
    const r = runSchedule(sched);
    assert.ok(r.vFlips <= 7, `${label}: trench velocity sign flips=${r.vFlips} (expected <= 7)`);
    assert.ok(r.maxExtraStep <= 0.42, `${label}: largest extra one-frame step=${r.maxExtraStep.toFixed(3)} yd (expected <= 0.42)`);
    assert.ok(r.faceOvershoots <= 15, `${label}: trench facing overshoots=${r.faceOvershoots} (expected <= 15)`);
    assert.strictEqual(r.resets, 0, `${label}: expected 0 false jolt resets, got ${r.resets}`);
  }
});

test("engaged blockers keep both hands on the chest or pads below the rusher's shoulder line, including on outside edge reaches, at both scales", async () => {
  const m = await load();
  const lib = m.captured.parseClips(bytes("mocap.bin"));
  const { createMotion, createApart } = m.motion;
  const { createCaptured } = m.captured;
  const { buildOf } = await js("gameday/looks.js");
  const { resolveTheme } = await js("render/teams.js");
  const { DIM } = m.rig;
  const theme = resolveTheme({ playbook: "shanahan" });

  const segDist = (p, a, b) => {
    const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
    const l2 = dx * dx + dy * dy + dz * dz;
    const t = l2 > 1e-9 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy + (p[2] - a[2]) * dz) / l2)) : 0;
    return Math.hypot(p[0] - (a[0] + dx * t), p[1] - (a[1] + dy * t), p[2] - (a[2] + dz * t));
  };

  const plays = [
    ["aceTwins", "flood", "cover0", 15],
    ["aceTwins", "mesh", "cover0", 10],
    ["gunDoubles", "mesh", "cover0", 41],
    ["gunEmpty", "verts", "cover2", 37],
    ["gunBunch", "verts", "cover2", 59],
    ["gunDoubles", "mesh", "cover1", 27],
    ["gunTrips", "flood", "cover1", 31],
    ["gunEmpty", "stick", "cover0", 3],
    ["gunTrips", "mesh", "cover0", 6],
    ["gunBunch", "flood", "cover2", 54],
    ["aceTwins", "verts", "cover3", 25],
    ["gunTrips", "stick", "cover3", 46],
  ];

  for (const scale of [1, 1.14]) {
    let olArmFrames = 0;
    let abvOwnSh = 0;
    let abvFoeSh = 0;
    let abvFoeRim = 0;
    let maxOverFoeSh = -9;
    let reachFarFrames = 0;
    let reachFarGapSum = 0;
    let reachFarReachable = 0;
    let reachFarOff15 = 0;
    let reachFarOff25 = 0;
    let shaped = false;

    for (const [formation, concept, coverage, seed] of plays) {
      const state = m.engine.createSnap({ ...snapSetup(m), seed, los: 35, formation, concept, kill: "verts", coverage, auto: true });
      const motion = createMotion();
      const captured = createCaptured(lib);
      const apart = createApart();
      const dt = 1 / 60;
      let now = 0;

      const stepFrame = (snap) => {
        const ctx = { state, lead: 0, huddle: false, fallers: null, deadFor: 0, replay: false, snap, eyes: state.qb.id, theme };
        const list = [
          ...state.offense.map((p) => ({ p, uni: theme.offense })),
          ...state.defense.map((p) => ({ p, uni: theme.defense })),
        ].map(({ p, uni }) => ({ p, uni, build: buildOf(p, uni), pose: motion.pose(p, ctx, now, null), x: p.x, y: p.y, v: null, fixed: p.id === state.qb.id }));
        apart.update(list, scale, dt, snap, state.phase !== "presnap");
        const byId = new Map();
        for (const it of list) {
          it.J = captured.joints(it, ctx, now, scale);
          byId.set(it.p.id, it);
        }
        captured.placeHands(list, ctx, now);

        if (state.phase === "live") {
          for (const it of list) {
            const p = it.p;
            const ht = it.pose.handTarget;
            if (!p.block || !p.block.engaged || !ht) continue;
            const B = byId.get(ht.id);
            if (!B || !B.J) continue;

            const J = it.J, BJ = B.J, k = J.k, kB = BJ.k, bB = B.build;
            const armLen = (DIM.upperArm + DIM.foreArm) * k;
            const foeShMax = Math.max(BJ.arms[0].sh[2], BJ.arms[1].sh[2]);
            const foeHeadRim = BJ.head[2] - 0.145 * kB;
            const rLen = Math.hypot(J.right[0], J.right[1], J.right[2]) || 1;
            const bSide = ((BJ.chest[0] - J.chest[0]) * J.right[0] + (BJ.chest[1] - J.chest[1]) * J.right[1]) / rLen;
            const rHand = 0.045 * k;
            const pads = [
              [BJ.pelvis, BJ.chest, 0.145 * bB.d * kB],
              [BJ.arms[0].sh, BJ.arms[1].sh, 0.125 * bB.d * kB],
              [BJ.legs[0].hip, BJ.legs[1].hip, 0.135 * bB.d * kB],
            ];

            for (let side = 0; side < 2; side++) {
              const arm = J.arms[side];
              const h = arm.hand;
              olArmFrames++;
              if (h[2] > arm.sh[2] + 0.05) abvOwnSh++;
              const overFoeSh = h[2] - foeShMax;
              if (overFoeSh > maxOverFoeSh) maxOverFoeSh = overFoeSh;
              if (overFoeSh > 0) abvFoeSh++;
              if (h[2] > foeHeadRim) abvFoeRim++;

              const sgn = side === 0 ? -1 : 1;
              if (Math.abs(bSide) > 0.3 * k && bSide * sgn < 0) {
                let minGap = Infinity;
                let minShGap = Infinity;
                for (const [ca, cb, rc] of pads) {
                  const g = segDist(h, ca, cb) - (rc + rHand);
                  const gs = segDist(arm.sh, ca, cb) - rc;
                  if (g < minGap) minGap = g;
                  if (gs < minShGap) minShGap = gs;
                }
                reachFarFrames++;
                reachFarGapSum += minGap;
                if (minShGap < 0.9 * armLen) {
                  reachFarReachable++;
                  if (minGap > 0.15) reachFarOff15++;
                  if (minGap > 0.25) reachFarOff25++;
                }
              }
            }
          }
        }
        now += dt;
      };

      stepFrame(true);
      m.engine.command(state, { type: "snap" });
      if (state.pocket) shaped = true;
      for (let f = 1; f <= 200 && state.phase !== "dead"; f++) {
        m.engine.step(state);
        stepFrame(false);
      }
    }

    assert.ok(olArmFrames > 8000, `scale ${scale}: expected engaged OL arm frames, got ${olArmFrames}`);
    assert.strictEqual(abvOwnSh, 0, `scale ${scale}: blocker hand rose >0.05 yd above own shoulder ${abvOwnSh}/${olArmFrames} times`);
    assert.strictEqual(abvFoeRim, 0, `scale ${scale}: blocker hand rose above rusher helmet rim ${abvFoeRim}/${olArmFrames} times`);
    assert.strictEqual(abvFoeSh, 0, `scale ${scale}: blocker hand rose above rusher shoulder line ${abvFoeSh}/${olArmFrames} times (max=+${maxOverFoeSh.toFixed(3)} yd)`);
    // (The shaped pocket holds a rusher's chest to the quarterback and his blocker square to him, so outside reaches are rare there: about 100-160 frames in these plays.)
    assert.ok(reachFarFrames > (shaped ? 60 : 600) && reachFarReachable > (shaped ? 50 : 400), `scale ${scale}: expected outside-reach far-hand frames, got ${reachFarFrames} (${reachFarReachable} reachable)`);
    assert.ok(reachFarGapSum / reachFarFrames < 0.18, `scale ${scale}: outside-reach far-hand mean gap=${(reachFarGapSum / reachFarFrames).toFixed(3)} yd (expected < 0.18)`);
    assert.ok(reachFarOff15 / reachFarReachable < 0.2, `scale ${scale}: reachable outside-reach far hand >0.15 yd off rusher on ${(100 * reachFarOff15 / reachFarReachable).toFixed(1)}% (${reachFarOff15}/${reachFarReachable})`);
    assert.ok(reachFarOff25 / reachFarReachable < 0.03, `scale ${scale}: reachable outside-reach far hand >0.25 yd off rusher on ${(100 * reachFarOff25 / reachFarReachable).toFixed(1)}% (${reachFarOff25}/${reachFarReachable})`);
  }
});

test("createApart seeds contact filter from sim velocity and resets on target jumps (0.35 yd pre-contact step & 30-tick unpainted harness)", async () => {
  const m = await load();
  const { createMotion, createApart, createAfter, whoFalls } = m.motion;
  const DT = 1 / 60;

  // 1. A rusher whose spot is stepped 0.35 yd in the frame before engagement
  //    (21 yd/s finite-difference spike, as from an external separator) keeps
  //    his simulated approach velocity and stays within 0.3 yd of his spot.
  {
    const apart = createApart();
    let rx = 20;
    let ry = 38;
    const bx = 20;
    const by = 35;
    const mk = (eng) => [
      { p: { id: "d_LE", side: "D", pos: "EDGE", x: rx, y: ry, vx: 0, vy: eng ? 0 : -6, rush: { phase: eng ? "engaged" : "free", blockerId: "o_LT" } }, pose: {}, x: rx, y: ry, v: null, fixed: false },
      { p: { id: "o_LT", side: "O", pos: "OL", x: bx, y: by, vx: 0, vy: 0, block: { engaged: eng, rusherId: "d_LE" } }, pose: {}, x: bx, y: by, v: null, fixed: false },
    ];
    apart.update(mk(false), 1, DT, true, true);
    for (let f = 1; f <= 10; f++) {
      ry -= 6 * DT;
      apart.update(mk(false), 1, DT, false, true);
    }
    rx += 0.35;
    ry -= 6 * DT;
    apart.update(mk(false), 1, DT, false, true);
    let maxOff = 0;
    for (let f = 12; f <= 45; f++) {
      const list = mk(true);
      apart.update(list, 1, DT, false, true);
      const off = Math.hypot(list[0].x - rx, list[0].y - ry);
      if (off > maxOff) maxOff = off;
    }
    assert.ok(maxOff < 0.3, `0.35 yd pre-contact step flung rusher ${maxOff.toFixed(3)} yd off his spot (expected < 0.3)`);
  }

  // Also verify on a real QB1 snap: stepping an edge rusher 0.35 yd outward on
  // the frame before engagement holds him within 0.3 yd through the hit.
  {
    const base = { ...snapSetup(m), seed: 1, los: 35, formation: "gunTrips", concept: "stick", coverage: "cover1", auto: true };
    const probe = m.engine.createSnap(base);
    m.engine.command(probe, { type: "snap" });
    let engF = 0;
    for (let f = 1; f <= 120 && !engF; f++) {
      m.engine.step(probe);
      if (probe.byId.d_LE.rush && probe.byId.d_LE.rush.phase === "engaged") engF = f;
    }
    assert.ok(engF > 5, `expected d_LE engagement frame, got ${engF}`);
    const s = m.engine.createSnap(base);
    const motion = createMotion();
    const apart = createApart();
    let now = 0;
    let maxOff = 0;
    const drawAt = (f, cut) => {
      const ctx = { state: s, lead: 0, huddle: false, fallers: null, deadFor: 0, replay: false, snap: cut, eyes: s.qb.id };
      const list = [...s.offense, ...s.defense].map((p) => {
        const shift = p.id === "d_LE" && f >= engF - 1 ? -0.35 : 0;
        return { p, pose: motion.pose(p, ctx, now, null), x: p.x + shift, y: p.y, v: null, fixed: p.id === s.qb.id };
      });
      const target = list.find((it) => it.p.id === "d_LE");
      const tx = target.x;
      const ty = target.y;
      apart.update(list, 1, cut ? 0 : DT, cut, s.phase !== "presnap");
      if (f >= engF && f <= engF + 30) {
        const off = Math.hypot(target.x - tx, target.y - ty);
        if (off > maxOff) maxOff = off;
      }
    };
    drawAt(0, true);
    m.engine.command(s, { type: "snap" });
    for (let f = 1; f <= engF + 30 && s.phase !== "dead"; f++) {
      m.engine.step(s);
      now += DT;
      drawAt(f, false);
    }
    assert.ok(maxOff < 0.3, `QB1 snap d_LE stepped 0.35 yd pre-contact drifted ${maxOff.toFixed(3)} yd (expected < 0.3)`);
  }

  // 2. 30-tick (0.5 s) unpainted harness + one painted frame (dt = 0.1 s):
  //    jumping rushers reset onto their targets instead of lagging 1.5-2.5 yd
  //    and handing that lag to createAfter() on a whistle.
  {
    const forms = ["gunTrips", "aceTwins", "gunDoubles", "gunBunch", "gunTrey"];
    const concepts = ["stick", "mesh", "flood", "verts", "slantFlat"];
    const covs = ["cover1", "cover2", "cover3", "cover0", "cover4"];
    let totalResets = 0;
    let maxJumpLag = 0;
    let maxAfterOff = 0;
    for (let i = 0; i < 20; i++) {
      for (const startAt of [20, 35, 50, 70, 90]) {
        const s = m.engine.createSnap({ ...snapSetup(m), seed: i + 1, los: 35, formation: forms[i % 5], concept: concepts[i % 5], coverage: covs[i % 5], auto: true });
        const motion = createMotion();
        const apart = createApart();
        const apartCut = createApart();
        const eyes = s.qb.id;
        let now = 0;
        const paint = (ap, dt, cut) => {
          const ctx = { state: s, lead: 0, huddle: false, fallers: null, deadFor: 0, replay: false, snap: cut, eyes };
          const list = [...s.offense, ...s.defense].map((p) => ({ p, pose: motion.pose(p, ctx, now, null), x: p.x, y: p.y, v: null, fixed: p.id === eyes }));
          ap.update(list, 1, dt, cut, s.phase !== "presnap");
          return list;
        };
        paint(apart, 0, true);
        m.engine.command(s, { type: "snap" });
        for (let f = 1; f <= startAt && s.phase !== "dead"; f++) {
          m.engine.step(s);
          now += DT;
          paint(apart, DT, false);
        }
        if (s.phase === "dead") continue;
        for (let k = 0; k < 30 && s.phase !== "dead"; k++) m.engine.step(s);
        if (s.phase === "dead") continue;
        now += 0.1;
        const list = paint(apart, 0.1, false);
        const ref = paint(apartCut, 0.1, true);
        totalResets += apart.joltResets();
        for (let idx = 0; idx < list.length; idx++) {
          const it = list[idx];
          if (!(it.p.rush || it.p.block)) continue;
          const lag = Math.hypot(it.x - ref[idx].x, it.y - ref[idx].y);
          if (lag > maxJumpLag) maxJumpLag = lag;
        }
        // Check a whistle on the very next tick (as in the scripted sack harness).
        m.engine.step(s);
        if (s.phase === "dead" && s.result) {
          const after = createAfter();
          after.update(s, { deadFor: 0, dt: DT, replay: false, fallers: whoFalls(s), down: null, bodies: [], apart, scale: 1, shoved: [], huddle: false, eyes });
          for (const p of [...s.offense, ...s.defense]) {
            const on = after.get(p.id);
            if (!on) continue;
            const d = Math.hypot(on.dx, on.dy);
            if (d > maxAfterOff) maxAfterOff = d;
          }
        }
      }
    }
    assert.ok(totalResets > 0, `expected jump resets on 30-tick unpainted jumps, got ${totalResets}`);
    assert.ok(maxJumpLag < 0.9, `30-tick unpainted jump left ${maxJumpLag.toFixed(3)} yd jolt lag (expected < 0.9; was 2.45 yd)`);
    assert.ok(maxAfterOff < 0.9, `whistle after 30-tick jump handed ${maxAfterOff.toFixed(3)} yd offset to createAfter (expected < 0.9)`);
  }
});

test("freed rusher clearance: freedState read-only lookup, third-player air clearance, 3D lean clearance, and 5-book sweep at 1.0/1.14/1.25/1.75 (60 Hz and 12 Hz)", async () => {
  const m = await load();
  const [playbooks, defense] = await Promise.all([js("sim/playbooks.js"), js("sim/defense.js")]);
  const { createMotion, createApart, freedState } = m.motion;
  const DT = m.engine.DT;

  const applyInitTell = (state) => {
    const initTell = Math.max(0, Math.min(1, (20 - state.playClock) / 16)) * state.knobs.tellAmount;
    if (initTell <= 0) return;
    state.tell = initTell;
    for (const d of state.defense) {
      const blitzer = d.ai && d.ai.assign && d.ai.assign.t === "rush" && d.pos !== "DL" && d.pos !== "EDGE";
      let k = state.tell || 0;
      if (blitzer) k = Math.min(1, k * 1.25);
      if (defense.COVERAGES[state.coverageKey]?.fake && !blitzer && d.y - state.los < 3) k = 0;
      d.x = d.show.x + (d.truePre.x - d.show.x) * k;
      d.y = d.show.y + (d.truePre.y - d.show.y) * k;
    }
  };

  const makeSetup = (spec) => ({
    seed: spec.seed,
    knobs: m.knobs.KNOBS,
    los: 35,
    ballX: 26.67,
    dir: 1,
    down: 1,
    togo: 10,
    formation: spec.formation,
    concept: spec.concept,
    kill: spec.concept,
    coverage: spec.coverage,
    personnel: spec.personnel || "base",
    slide: -1,
    runCredibility: 0.4,
    runSide: 1,
    runKey: 0,
    weather: null,
    auto: true,
    book: playbooks.bookSetup(spec.book, { concept: spec.concept, name: spec.name }, spec.formation),
    playClock: 14.5,
    motion: null,
    ...(spec.protection ? { protection: spec.protection } : {}),
  });

  // The four named repros (Cause A in phase === "air" and Cause B in phase === "live").
  const repros = [
    {
      name: "sack_s8",
      book: "shanahan",
      formation: "gunTrips",
      concept: "drift",
      coverage: "cover1",
      personnel: "nickel",
      seed: 8,
      commands: [{ tick: 0, cmd: { type: "set" } }, { tick: 66, cmd: { type: "snap" } }, { tick: 236, cmd: { type: "throwAway" } }],
    },
    {
      name: "mcvay_tight13_leak",
      book: "mcvay",
      formation: "tight13",
      concept: "leakShot",
      coverage: "cover3",
      personnel: "base",
      seed: 6,
      commands: [{ tick: 0, cmd: { type: "set" } }, { tick: 66, cmd: { type: "snap" } }, { tick: 271, cmd: { type: "throw", id: "o_Y", throwType: "touch", offset: { x: -1.4368944990047199, y: 6.779596928349642 } } }],
    },
    {
      name: "john_ace_pacross",
      book: "johnson",
      formation: "aceTwins",
      concept: "paCrossers",
      coverage: "cover1",
      personnel: "base",
      seed: 6,
      protection: "check",
      commands: [{ tick: 0, cmd: { type: "set" } }, { tick: 66, cmd: { type: "snap" } }, { tick: 228, cmd: { type: "throw", id: "o_Y", throwType: "bullet", offset: { x: -0.44947307566355565, y: -1.5156928562687433 } } }],
    },
    {
      name: "burner-post",
      book: "shanahan",
      formation: "aceTwins",
      concept: "burnerPost",
      coverage: "cover3",
      personnel: "base",
      seed: 3,
      protection: "check",
      commands: [{ tick: 0, cmd: { type: "set" } }, { tick: 66, cmd: { type: "snap" } }, { tick: 291, cmd: { type: "throw", id: "o_Y", throwType: "bullet", offset: { x: 0.7304222378496945, y: 1.3621920607236382 } } }],
    },
    {
      name: "sack_s8_iPro",
      book: "shanahan",
      formation: "iPro",
      concept: "yankee",
      coverage: "cover1",
      personnel: "base",
      seed: 8,
      protection: "check",
      commands: [{ tick: 0, cmd: { type: "set" } }, { tick: 66, cmd: { type: "snap" } }, { tick: 256, cmd: { type: "throw", id: "o_Z", throwType: "bullet", offset: { x: 1.0367636852269475, y: -2.2090096651928697 } } }],
    },
    {
      name: "johnson_boot_flood",
      book: "johnson",
      formation: "aceTwins",
      concept: "paBoot",
      coverage: "cover1",
      personnel: "base",
      seed: 6,
      afterWin: -0.1,
      commands: [
        { tick: 0, cmd: { type: "set" } },
        { tick: 66, cmd: { type: "snap" } },
        { tick: 158, cmd: { type: "move", x: 1, y: 0, sprint: false } },
        { tick: 174, cmd: { type: "throw", id: "o_F", throwType: "bullet", offset: { x: -1.0922389257793723, y: -2.0953860960828163 } } },
      ],
    },
    {
      name: "johnson_pa_crossers",
      book: "johnson",
      formation: "iPro",
      concept: "paCrossers",
      coverage: "cover3",
      personnel: "base",
      seed: 6,
      protection: "check",
      commands: [{ tick: 0, cmd: { type: "set" } }, { tick: 66, cmd: { type: "snap" } }, { tick: 228, cmd: { type: "throw", id: "o_Y", throwType: "bullet", offset: { x: -0.45002090124369565, y: -1.5175402090096692 } } }],
    },
  ];

  // On the measured movement blocks hold longer and winners come free nearer
  // the quarterback. There the ball is held until the first win is due
  // (d.rush.shedAt), `after` seconds past it, and 3 s at the most.
  const firstWin = (s) => {
    let due = Infinity;
    for (const r of s.defense) if (r.rush && Number.isFinite(r.rush.shedAt)) due = Math.min(due, r.rush.shedAt);
    return due;
  };
  const heldForWin = (s, from, after) => s.physics === 2 && s.phase === "live" && s.t < Math.min(firstWin(s) + after, from + 3);
  // A repro's next command, its throw held the same way.
  const reproDue = (spec, c, tick, s) => !!c && (c.tick === tick || (c.tick < tick && s.physics === 2)) && !((c.cmd.type === "throw" || c.cmd.type === "throwAway") && heldForWin(s, (c.tick - 66) / 60, spec.afterWin ?? 0.1));
  // (A pass block can outlast the old 420 frames.)
  const SWEEP_FRAMES = 600;
  const SWEEP_AFTER_WIN = -0.1;
  // A beaten lineman displaced beside a third player while the ball is in the air.
  const THIRD = { play: "mccarthy/gunEmpty/spacing/", seed: 8, blocker: "o_RT", third: "o_C" };

  // Five-book sweep covering all five playbooks (4 plays/book x 2 coverages x 2 seeds = 80 plays).
  // (One early throw and one late one: two seeds keep the floors below met with room to spare.)
  const bookPlays = [
    ["shanahan", "iPro", "paBoot"],
    ["shanahan", "iPro", "yankee", "check"],
    ["shanahan", "aceTwins", "burnerPost", "check"],
    ["shanahan", "iPro", "drift", "check"],
    ["mcvay", "tight13", "leakShot"],
    ["mcvay", "ucDoubles", "drift", "check"],
    ["mcvay", "ucDoubles", "dagger"],
    ["mcvay", "gunBunch", "mesh"],
    ["mccarthy", "gunTrips", "slantFlat"],
    ["mccarthy", "gunDoubles", "lion"],
    ["mccarthy", "gunDoubles", "texas"],
    ["mccarthy", "gunEmpty", "spacing"],
    ["reid", "gunTrips", "rpoSlants"],
    ["reid", "gunTrey", "rpoStick"],
    ["reid", "gunTrips", "allGoSpecial"],
    ["reid", "gunBunch", "mesh"],
    ["johnson", "gunTrips", "slantFlat"],
    ["johnson", "aceTwins", "longDig", "check"],
    ["johnson", "iPro", "paCrossers", "check"],
    ["johnson", "aceTwins", "paBoot"],
  ];

  const quickConcepts = new Set(["slantFlat", "rpoSlants", "rpoStick", "spacing"]);
  const deepConcepts = new Set(["yankee", "burnerPost", "leakShot", "longDig", "paCrossers"]);
  const sweepSpecs = [...repros];
  for (const [book, formation, concept, protection] of bookPlays) {
    for (const coverage of ["cover1", "cover3"]) {
      for (const seed of [3, 8]) {
        const baseThrow = quickConcepts.has(concept) ? 1.85 : deepConcepts.has(concept) ? 2.75 : 2.3;
        sweepSpecs.push({
          name: `${book}/${formation}/${concept}/${coverage}/s${seed}`,
          book,
          formation,
          concept,
          coverage,
          personnel: "base",
          seed,
          protection,
          autoThrowAt: baseThrow + (seed % 3) * 0.25,
        });
      }
    }
  }

  const runPlay = (spec, scale, ticksPerDraw) => {
    const s = m.engine.createSnap(makeSetup(spec));
    applyInitTell(s);
    const mot = createMotion();
    const apart = createApart();
    const dt = ticksPerDraw / 60;
    let ci = 0;
    let tick = 0;
    let now = 1;
    let thrown = false;
    let airFrames = 0;
    const seenWonPairs = new Set();
    const seenLetGoPairs = new Set();
    const prevDrawn = new Map();
    const prevRaw = new Map();
    let lt05 = 0;
    let minD = Infinity;
    let maxSlideR = 0;
    let maxSlideB = 0;
    let throwHitchR = 0;
    let throwHitchB = 0;
    let throwRevR = 0;
    let throwRevB = 0;
    let sackOff = 0;
    let freedStateChecks = 0;
    let freedStateMismatches = 0;
    let shiftedThirdMin = Infinity;
    let yacSeen = false;

    // (Past the catch there is nothing left to see but freedState() empty.)
    for (let f = 0; f < SWEEP_FRAMES && s.phase !== "dead" && !(s.physics === 2 && s.phase === "yac" && yacSeen); f++) {
      yacSeen = s.phase === "yac";
      for (let k = 0; k < ticksPerDraw && s.phase !== "dead"; k++) {
        if (spec.commands) {
          while (reproDue(spec, spec.commands[ci], tick, s)) {
            const c = spec.commands[ci++].cmd;
            if (c.type === "snap") for (const d of s.defense) { d.vx = 0; d.vy = 0; }
            m.engine.command(s, c);
          }
        } else {
          if (tick === 0) m.engine.command(s, { type: "set" });
          if (tick === 66) {
            for (const d of s.defense) { d.vx = 0; d.vy = 0; }
            m.engine.command(s, { type: "snap" });
          }
          if (!thrown && s.phase === "live" && s.t >= spec.autoThrowAt && !heldForWin(s, spec.autoThrowAt, SWEEP_AFTER_WIN + (spec.seed % 3) * 0.2)) {
            const tgt = (s.reads && s.reads[0] && s.reads[0].id) || null;
            thrown = m.engine.command(s, tgt ? { type: "throw", id: tgt, throwType: "bullet" } : { type: "throwAway" }) || true;
          }
        }
        m.engine.step(s, DT);
        tick++;
      }
      now += dt;
      if (s.phase === "air") airFrames++;
      else airFrames = 0;
      const inThrow = s.phase === "air" && airFrames === 1;
      const rawNow = new Map([...s.offense, ...s.defense].map((p) => [p.id, [p.x, p.y]]));
      const ctx = { state: s, huddle: false, fallers: null, deadFor: 0, replay: false, snap: f === 0 };
      const list = [...s.offense, ...s.defense].map((p) => ({ p, x: p.x, y: p.y, pose: mot.pose(p, ctx, now, null, null) }));
      if (s.phase !== "dead") apart.update(list, scale, dt, f === 0, s.phase !== "presnap");
      const drawn = new Map(list.map((it) => [it.p.id, it]));

      if (s.phase === "presnap" || s.phase === "yac") {
        for (const p of [...s.offense, ...s.defense]) {
          if (freedState(s, p, false) !== null) freedStateMismatches++;
        }
      }
      if (s.phase === "live" || s.phase === "air") {
        const ownedIds = new Set();
        const pairPartner = new Map();
        for (const r of s.defense) {
          if (!r.rush || r.rush.phase !== "free" || !r.rush.blockerId) continue;
          const bl = s.byId[r.rush.blockerId];
          if (!bl) continue;
          const won = r.rush.engagedT >= r.rush.winT && !(r.down > 0);
          const ir = drawn.get(r.id);
          const ib = drawn.get(bl.id);
          const owned = !!(ir.pose && (ir.pose.freed || ir.pose.airFree));
          const fsR = freedState(s, r, false);
          const fsB = freedState(s, bl, false);
          freedStateChecks++;
          if (owned !== won || !!fsR !== won || !!fsB !== won) freedStateMismatches++;
          if (!won) {
            seenLetGoPairs.add(`${r.id}:${bl.id}`);
            continue;
          }
          seenWonPairs.add(`${r.id}:${bl.id}`);
          ownedIds.add(r.id);
          ownedIds.add(bl.id);
          pairPartner.set(r.id, bl.id);
          pairPartner.set(bl.id, r.id);
          const d = Math.hypot(ir.x - ib.x, ir.y - ib.y);
          if (d < minD) minD = d;
          if (d < 0.5) lt05++;

          if (s.phase === "live") {
            if (fsR && (fsR.role !== "rusher" || fsR.phase !== "live" || fsR.airFree !== false || fsR.beat !== ir.pose.freed.beat || fsR.blockerId !== ir.pose.freed.beat || fsR.goingBy !== !!ir.pose.freed.by)) freedStateMismatches++;
            if (fsB && (fsB.role !== "blocker" || fsB.phase !== "live" || fsB.airFree !== false || fsB.rusherId !== r.id || fsB.blockerId !== bl.id || fsB.goingBy !== !!ib.pose.beaten)) freedStateMismatches++;
          } else if (s.phase === "air") {
            if (fsR && (fsR.role !== "rusher" || fsR.phase !== "air" || fsR.airFree !== true || fsR.beat !== bl.id || fsR.blockerId !== bl.id || fsR.goingBy !== false)) freedStateMismatches++;
            if (fsB && (fsB.role !== "blocker" || fsB.phase !== "air" || fsB.airFree !== true || fsB.rusherId !== r.id || fsB.blockerId !== bl.id || fsB.goingBy !== false)) freedStateMismatches++;
          }
          if (fsR && fsR.by) {
            const orig = fsR.by[0];
            fsR.by[0] = 999;
            const fsR2 = freedState(s, r, false);
            if (!fsR2 || !fsR2.by || fsR2.by[0] !== orig) freedStateMismatches++;
          }

          for (const [it, id, isR] of [[ir, r.id, true], [ib, bl.id, false]]) {
            const pr = prevDrawn.get(id);
            const rr = prevRaw.get(id);
            if (!pr || !rr) continue;
            const [rx, ry] = rawNow.get(id);
            const sl = Math.hypot((it.x - rx) - (pr[0] - rr[0]), (it.y - ry) - (pr[1] - rr[1]));
            if (isR) maxSlideR = Math.max(maxSlideR, sl);
            else maxSlideB = Math.max(maxSlideB, sl);
            if (inThrow) {
              const rvx = rx - rr[0];
              const rvy = ry - rr[1];
              const rs = Math.hypot(rvx, rvy);
              if (rs > 0.03) {
                const proj = ((it.x - pr[0]) * rvx + (it.y - pr[1]) * rvy) / rs;
                if (proj < -0.01) {
                  if (isR) throwRevR++;
                  else throwRevB++;
                } else if (proj < rs * 0.25) {
                  if (isR) throwHitchR++;
                  else throwHitchB++;
                }
              }
            }
          }
        }
        for (const p of [...s.offense, ...s.defense]) {
          if (!ownedIds.has(p.id) && freedState(s, p, false) !== null) freedStateMismatches++;
        }
        if (s.phase === "air" && spec.name.startsWith(THIRD.play) && spec.seed === THIRD.seed) {
          const rg = drawn.get(THIRD.blocker);
          const fb = drawn.get(THIRD.third);
          if (rg && fb) shiftedThirdMin = Math.min(shiftedThirdMin, Math.hypot(rg.x - fb.x, rg.y - fb.y));
        }
      }
      if (s.phase === "dead" && s.result && s.result.kind === "sack") {
        const sacker = s.defense.find((d) => d.rush && d.rush.phase === "free");
        if (sacker) {
          const [rx, ry] = rawNow.get(sacker.id);
          const ir = drawn.get(sacker.id);
          sackOff = Math.max(sackOff, Math.hypot(ir.x - rx, ir.y - ry));
        }
      }
      for (const it of list) {
        prevDrawn.set(it.p.id, [it.x, it.y]);
        prevRaw.set(it.p.id, rawNow.get(it.p.id));
      }
    }
    apart.reset();
    // Null outside live/air play (dead, yac, or invalid args).
    if (s.phase === "dead" || s.phase === "yac") {
      for (const p of [...s.offense, ...s.defense]) assert.equal(freedState(s, p, false), null);
    }
    assert.equal(freedState({ ...s, phase: "dead" }, s.defense[0], false), null);
    assert.equal(freedState({ ...s, phase: "yac" }, s.defense[0], false), null);
    assert.equal(freedState(null, null), null);
    return { wonPairs: seenWonPairs.size, letGoPairs: seenLetGoPairs.size, lt05, minD, maxSlideR, maxSlideB, throwHitchR, throwHitchB, throwRevR, throwRevB, sackOff, freedStateChecks, freedStateMismatches, shiftedThirdMin };
  };

  for (const [scale, ticksPerDraw] of [[1, 1], [1, 5], [1.14, 1], [1.14, 5], [1.25, 1], [1.25, 5], [1.75, 1], [1.75, 5]]) {
    const hz = ticksPerDraw === 1 ? "60Hz" : "12Hz";
    const dt = ticksPerDraw / 60;
    let totalWon = 0;
    let totalLetGo = 0;
    let totalLt05 = 0;
    let minD = Infinity;
    let maxSlideR = 0;
    let maxSlideB = 0;
    let throwHitchR = 0;
    let throwHitchB = 0;
    let throwRevR = 0;
    let throwRevB = 0;
    let sackOff = 0;
    let fsChecks = 0;
    let fsMismatches = 0;
    let shiftedThirdMin = Infinity;

    for (const spec of sweepSpecs) {
      const r = runPlay(spec, scale, ticksPerDraw);
      totalWon += r.wonPairs;
      totalLetGo += r.letGoPairs;
      totalLt05 += r.lt05;
      if (r.minD < minD) minD = r.minD;
      maxSlideR = Math.max(maxSlideR, r.maxSlideR);
      maxSlideB = Math.max(maxSlideB, r.maxSlideB);
      throwHitchR += r.throwHitchR;
      throwHitchB += r.throwHitchB;
      throwRevR += r.throwRevR;
      throwRevB += r.throwRevB;
      sackOff = Math.max(sackOff, r.sackOff);
      fsChecks += r.freedStateChecks;
      fsMismatches += r.freedStateMismatches;
      shiftedThirdMin = Math.min(shiftedThirdMin, r.shiftedThirdMin);
    }

    assert.ok(totalWon >= 50, `scale=${scale} ${hz}: expected >=50 won free-rusher pairs across 5 books, saw ${totalWon}`);
    assert.ok(totalLetGo >= 80, `scale=${scale} ${hz}: expected >=80 let-go pairs excluded from freedState, saw ${totalLetGo}`);
    assert.equal(totalLt05, 0, `scale=${scale} ${hz}: freed rusher drawn <0.5 yd from beaten blocker on ${totalLt05} ticks (minD=${minD.toFixed(3)})`);
    assert.ok(shiftedThirdMin >= 0.45 * scale, `scale=${scale} ${hz}: displaced blocker ${THIRD.blocker} crowded third player ${THIRD.third} to ${shiftedThirdMin.toFixed(3)} yd < ${(0.45 * scale).toFixed(3)} yd`);
    assert.ok(sackOff < 1e-6, `scale=${scale} ${hz}: sack arrival offset ${sackOff.toFixed(4)} yd (expected 0.000)`);
    assert.ok(fsChecks > 0 && fsMismatches === 0, `scale=${scale} ${hz}: freedState mismatches=${fsMismatches} over ${fsChecks} checks`);
    assert.ok(maxSlideR <= 3.2 * dt + 1e-3, `scale=${scale} ${hz}: rusher slide=${maxSlideR.toFixed(4)} yd exceeds BY.rate*dt (${(3.2 * dt).toFixed(4)})`);
    assert.ok(maxSlideB <= 3.2 * 1.3 * dt + 1e-3, `scale=${scale} ${hz}: blocker slide=${maxSlideB.toFixed(4)} yd exceeds BY.rate*1.3*dt (${(3.2 * 1.3 * dt).toFixed(4)})`);
    if (ticksPerDraw === 1) {
      assert.equal(throwHitchR, 0, `scale=${scale} 60Hz: freed rusher hitched on throw edge on ${throwHitchR} ticks`);
      assert.equal(throwRevR, 0, `scale=${scale} 60Hz: freed rusher reversed on throw edge on ${throwRevR} ticks`);
      assert.ok(maxSlideR <= 0.25 && maxSlideB <= 0.25, `scale=${scale} 60Hz: slide > 0.25 yd (R=${maxSlideR.toFixed(3)}, B=${maxSlideB.toFixed(3)})`);
    } else {
      assert.ok(throwHitchR <= 6 && throwRevR <= (scale <= 1.25 ? 10 : 16), `scale=${scale} 12Hz: throw-edge rusher hitch=${throwHitchR} rev=${throwRevR}`);
      // Stalled 12 Hz keeps motion's own rate*dt instead of clamping to a 60 Hz per-frame cap.
      assert.ok(maxSlideR > 0.25 && maxSlideR <= 3.2 * dt + 1e-3, `scale=${scale} 12Hz: rusher slide=${maxSlideR.toFixed(4)} yd out of rate*dt range`);
    }
  }

  // Early-throw snaps (t_throw = 1.0 s, zero won blocks): freedState() stays
  // null for every player in live and air phases (let-go rushers are unowned).
  let totalEarlyLetGo = 0;
  for (const spec of sweepSpecs.slice(0, 12)) {
    const s = m.engine.createSnap(makeSetup(spec));
    applyInitTell(s);
    const mot = createMotion();
    const apart = createApart();
    let tick = 0;
    let now = 1;
    let thrown = false;
    for (let f = 0; f < 300 && s.phase !== "dead"; f++) {
      if (tick === 0) m.engine.command(s, { type: "set" });
      if (tick === 66) {
        for (const d of s.defense) { d.vx = 0; d.vy = 0; }
        m.engine.command(s, { type: "snap" });
      }
      if (!thrown && s.phase === "live" && s.t >= 1.0) {
        const tgt = (s.reads && s.reads[0] && s.reads[0].id) || null;
        thrown = m.engine.command(s, tgt ? { type: "throw", id: tgt, throwType: "bullet" } : { type: "throwAway" }) || true;
      }
      m.engine.step(s, DT);
      tick++;
      now += DT;
      const ctx = { state: s, huddle: false, fallers: null, deadFor: 0, replay: false, snap: f === 0 };
      const list = [...s.offense, ...s.defense].map((p) => ({ p, x: p.x, y: p.y, pose: mot.pose(p, ctx, now, null, null) }));
      if (s.phase !== "dead") apart.update(list, 1.25, DT, f === 0, s.phase !== "presnap");
      if (s.phase === "live" || s.phase === "air") {
        for (const it of list) {
          if (it.p.rush && it.p.rush.phase === "free" && it.p.rush.blockerId && it.p.rush.engagedT < it.p.rush.winT) totalEarlyLetGo++;
          assert.equal(freedState(s, it.p, false), null, `${spec.name}: early throw must not own ${it.p.id}`);
          assert.equal(!!(it.pose && (it.pose.freed || it.pose.airFree)), false, `${spec.name}: early throw pose must not flag ${it.p.id}`);
        }
      }
    }
  }
  assert.ok(totalEarlyLetGo > 0, "expected let-go free rushers across early-throw snaps");

  // Read-only guarantee for freedState(): calling it at simulation rate across
  // 0.35 s render stalls (including before motion.pose) must change nothing
  // that is drawn.
  for (const name of ["mcvay_tight13_leak", "john_ace_pacross"]) {
    const spec = repros.find((sp) => sp.name === name);
    assert.ok(spec, `missing ${name} repro`);
    const runStalled = (pollSimRate) => {
      const s = m.engine.createSnap(makeSetup(spec));
      applyInitTell(s);
      const mot = createMotion();
      const apart = createApart();
      let ci = 0;
      let tick = 0;
      let now = 1;
      let stallLeft = 0;
      let frame = 0;
      const frames = [];
      for (let guard = 0; guard < 540 && s.phase !== "dead"; guard++) {
        while (reproDue(spec, spec.commands[ci], tick, s)) {
          const c = spec.commands[ci++].cmd;
          if (c.type === "snap") for (const d of s.defense) { d.vx = 0; d.vy = 0; }
          m.engine.command(s, c);
        }
        m.engine.step(s, DT);
        tick++;
        now += DT;
        if (tick === 75 || tick === 130) stallLeft = 21;
        if (pollSimRate) {
          for (const p of [...s.offense, ...s.defense]) {
            freedState(s, p, false);
            freedState(s, p, true);
          }
        }
        if (stallLeft > 0) {
          stallLeft--;
          continue;
        }
        const dtRender = tick === 96 || tick === 151 ? 22 * DT : DT;
        const ctx = { state: s, huddle: false, fallers: null, deadFor: 0, replay: false, snap: frame === 0 };
        const list = [...s.offense, ...s.defense].map((p) => ({ p, x: p.x, y: p.y, pose: mot.pose(p, ctx, now, null, null) }));
        if (s.phase !== "dead") apart.update(list, 1.14, dtRender, frame === 0, s.phase !== "presnap");
        frames.push(list.map((it) => [it.x, it.y]));
        frame++;
      }
      return frames;
    };
    const withoutPoll = runStalled(false);
    const withPoll = runStalled(true);
    assert.equal(withPoll.length, withoutPoll.length, `${name}: stalled frame count mismatch`);
    let maxDiff = 0;
    for (let i = 0; i < withoutPoll.length; i++) {
      for (let j = 0; j < withoutPoll[i].length; j++) {
        maxDiff = Math.max(maxDiff, Math.hypot(withoutPoll[i][j][0] - withPoll[i][j][0], withoutPoll[i][j][1] - withPoll[i][j][1]));
      }
    }
    assert.equal(maxDiff, 0, `${name}: polling freedState() across 0.35s stalls shifted drawn positions by ${maxDiff.toFixed(6)} yd`);
  }

  // 3D lean clearance on won pairs (sack_s8_iPro d_LDT vs o_LG, and sack_s8
  // d_LE vs o_LT): drawn trunks and helmets clear <= 0.10 yd at 1.0/1.14/1.25
  // (60 Hz and 12 Hz), and improve well below base (0.315 yd) at 1.75.
  {
    const lib = m.captured.parseClips(bytes("mocap.bin"));
    const sub3 = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
    const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const len3 = (a) => Math.hypot(a[0], a[1], a[2]);
    const ptSeg3 = (p, a, b) => {
      const ab = sub3(b, a);
      const ap = sub3(p, a);
      const d = dot3(ab, ab);
      const t = d > 1e-12 ? Math.max(0, Math.min(1, dot3(ap, ab) / d)) : 0;
      return len3([p[0] - (a[0] + ab[0] * t), p[1] - (a[1] + ab[1] * t), p[2] - (a[2] + ab[2] * t)]);
    };
    const segSeg3 = (a, b, c, d) => {
      let best = Infinity;
      for (let i = 0; i <= 8; i++) {
        const s = i / 8;
        best = Math.min(best, ptSeg3([a[0] + (b[0] - a[0]) * s, a[1] + (b[1] - a[1]) * s, a[2] + (b[2] - a[2]) * s], c, d));
      }
      return best;
    };
    for (const [specName, rId, bId, pairs] of [
      ["sack_s8", "d_LE", "o_LT", [[1, 1], [1.14, 5], [1.14, 1], [1.25, 1], [1.75, 1]]],
      ["sack_s8_iPro", "d_LDT", "o_LG", [[1, 1], [1.14, 5], [1.14, 1], [1.25, 1], [1.75, 1]]],
      ["mcvay_tight13_leak", "d_LDT", "o_LG", [[1.75, 5]]],
    ]) {
      const spec = repros.find((sp) => sp.name === specName);
      for (const [scale, ticksPerDraw] of pairs) {
        const s = m.engine.createSnap(makeSetup(spec));
        applyInitTell(s);
        const mot = createMotion();
        const apart = createApart();
        const cap = m.captured.createCaptured(lib);
        const dt = ticksPerDraw / 60;
        let ci = 0;
        let tick = 0;
        let now = 1;
        let maxTr = 0;
        let maxHd = 0;
        let minAirD = Infinity;
        for (let f = 0; f < SWEEP_FRAMES && s.phase !== "dead"; f++) {
          for (let k = 0; k < ticksPerDraw && s.phase !== "dead"; k++) {
            while (reproDue(spec, spec.commands[ci], tick, s)) {
              const c = spec.commands[ci++].cmd;
              if (c.type === "snap") for (const d of s.defense) { d.vx = 0; d.vy = 0; }
              m.engine.command(s, c);
            }
            m.engine.step(s, DT);
            tick++;
          }
          now += dt;
          const ctx = { state: s, huddle: false, fallers: null, deadFor: 0, replay: false, snap: f === 0 };
          const list = [...s.offense, ...s.defense].map((p) => ({ p, x: p.x, y: p.y, pose: mot.pose(p, ctx, now, null, null) }));
          if (s.phase !== "dead") apart.update(list, scale, dt, f === 0, s.phase !== "presnap");
          for (const it of list) it.J = cap.joints(it, ctx, now, scale);
          cap.placeHands(list, ctx, now);
          if (s.phase === "live" || s.phase === "air") {
            const r = list.find((it) => it.p.id === rId);
            const b = list.find((it) => it.p.id === bId);
            if (r && b && freedState(s, r, false)) {
              if (s.phase === "air") minAirD = Math.min(minAirD, Math.hypot(r.x - b.x, r.y - b.y));
              const rA = 0.165 * m.rig.buildOf(r.p).d * r.J.k;
              const rB = 0.165 * m.rig.buildOf(b.p).d * b.J.k;
              const tr = Math.max(0, rA + rB - segSeg3(r.J.pelvis, r.J.chest, b.J.pelvis, b.J.chest));
              const hd = Math.max(0, 0.15 * b.J.k + rA - ptSeg3(b.J.head, r.J.pelvis, r.J.chest), 0.15 * r.J.k + rB - ptSeg3(r.J.head, b.J.pelvis, b.J.chest));
              maxTr = Math.max(maxTr, tr);
              maxHd = Math.max(maxHd, hd);
            }
          }
        }
        const limit = scale <= 1.25 ? 0.1 : 0.15;
        assert.ok(maxTr <= limit, `${specName} scale=${scale} stride=${ticksPerDraw}: 3D trunk overlap ${maxTr.toFixed(3)} yd > ${limit} yd`);
        assert.ok(maxHd <= limit, `${specName} scale=${scale} stride=${ticksPerDraw}: 3D helmet overlap ${maxHd.toFixed(3)} yd > ${limit} yd`);
        if (specName === "mcvay_tight13_leak") {
          assert.ok(minAirD >= 1.15, `${specName} scale=${scale} stride=${ticksPerDraw}: air won pair collapsed to ${minAirD.toFixed(3)} yd`);
        }
      }
    }
  }

  // When third players sit directly along a won air pair's radial axis at a
  // stalled 12 Hz (blocking straight radial pushes via rayTrimFromOthers),
  // tangent air search must clear laterally without moving bystanders or
  // pinching the flanking third players.
  {
    const apart = createApart();
    const dt12 = 5 / 60;
    const scale = 1.14;
    const makeAirList = (rx, ry, bx, by, cy, fy) => {
      const rP = { id: "d_LDT", side: "D", pos: "DL", x: rx, y: ry, vx: 0, vy: 2.0, face: Math.PI / 2, rush: { phase: "free", blockerId: "o_LG", engagedT: 2.0, winT: 1.5 } };
      const bP = { id: "o_LG", side: "O", pos: "OL", x: bx, y: by, vx: 0, vy: -1.0, face: -Math.PI / 2 };
      const cP = { id: "o_C", side: "O", pos: "OL", x: bx, y: cy, vx: 0, vy: 0, face: Math.PI / 2 };
      const fP = { id: "o_F", side: "O", pos: "RB", x: rx, y: fy, vx: 0, vy: 0, face: Math.PI / 2 };
      const rPose = { kind: "rush", airFree: true, airBeat: "o_LG", lean: 0.2 };
      const bPose = { kind: "run", airFree: true, lean: 0.2 };
      const idlePose = { kind: "run", lean: 0.1 };
      return [
        { p: rP, x: rP.x, y: rP.y, pose: rPose },
        { p: bP, x: bP.x, y: bP.y, pose: bPose },
        { p: cP, x: cP.x, y: cP.y, pose: idlePose, fixed: true },
        { p: fP, x: fP.x, y: fP.y, pose: idlePose, fixed: true },
      ];
    };
    const l0 = makeAirList(25, 29.1, 25, 30.2, 31.2, 28.0);
    apart.update(l0, scale, dt12, true, true);
    const l1 = makeAirList(25, 29.6, 25, 30.0, 30.62, 28.98);
    apart.update(l1, scale, dt12, false, true);
    const [rIt, bIt, cIt, fIt] = l1;
    const pairD = Math.hypot(rIt.x - bIt.x, rIt.y - bIt.y);
    assert.ok(pairD >= 0.55, `flanked 12 Hz air pair stayed pinched at ${pairD.toFixed(3)} yd (expected >= 0.55)`);
    assert.equal(Math.hypot(cIt.x - cIt.p.x, cIt.y - cIt.p.y), 0, "flanking bystander o_C moved");
    assert.equal(Math.hypot(fIt.x - fIt.p.x, fIt.y - fIt.p.y), 0, "flanking bystander o_F moved");
    assert.ok(Math.hypot(bIt.x - cIt.x, bIt.y - cIt.y) >= 0.62 - 1e-3, "blocker pinched flanking o_C");
    assert.ok(Math.hypot(rIt.x - fIt.x, rIt.y - fIt.y) >= 0.62 - 1e-3, "rusher pinched flanking o_F");
  }

  // An external separator pushing a blocker 0.45 yd toward his won freed rusher
  // in phase === "air" must not provoke an unbounded single-frame snap.
  for (const name of ["sack_s8", "sack_s8_iPro"]) {
    const spec = repros.find((sp) => sp.name === name);
    assert.ok(spec, `missing ${name} spec`);
    const s = m.engine.createSnap(makeSetup(spec));
    applyInitTell(s);
    const mot = createMotion();
    const apart = createApart();
    let ci = 0;
    let tick = 0;
    let now = 1;
    let pushed = false;
    let maxRespB = 0;
    let maxRespR = 0;
    const prevOff = new Map();
    for (let f = 0; f < SWEEP_FRAMES && s.phase !== "dead"; f++) {
      while (reproDue(spec, spec.commands[ci], tick, s)) {
        const c = spec.commands[ci++].cmd;
        if (c.type === "snap") for (const d of s.defense) { d.vx = 0; d.vy = 0; }
        m.engine.command(s, c);
      }
      m.engine.step(s, DT);
      tick++;
      now += DT;
      const ctx = { state: s, huddle: false, fallers: null, deadFor: 0, replay: false, snap: f === 0 };
      const list = [...s.offense, ...s.defense].map((p) => ({ p, x: p.x, y: p.y, pose: mot.pose(p, ctx, now, null, null) }));
      const wonR = s.defense.find((d) => freedState(s, d, false));
      const fs = wonR && freedState(s, wonR, false);
      const rg = wonR && list.find((it) => it.p.id === wonR.id);
      const bg = fs && list.find((it) => it.p.id === fs.blockerId);
      if (s.phase === "air" && rg && bg && !pushed) {
        const dx = rg.x - bg.x;
        const dy = rg.y - bg.y;
        const dl = Math.hypot(dx, dy) || 1;
        bg.x += (dx / dl) * 0.45;
        bg.y += (dy / dl) * 0.45;
        pushed = true;
      }
      if (s.phase !== "dead") {
        apart.update(list, 1.75, DT, f === 0, s.phase !== "presnap");
        if (pushed && rg && bg) {
          const poB = prevOff.get(bg.p.id);
          const poR = prevOff.get(rg.p.id);
          if (poB) maxRespB = Math.max(maxRespB, Math.hypot((bg.x - bg.ox) - poB[0], (bg.y - bg.oy) - poB[1]));
          if (poR) maxRespR = Math.max(maxRespR, Math.hypot((rg.x - rg.ox) - poR[0], (rg.y - rg.oy) - poR[1]));
        }
        for (const it of list) prevOff.set(it.p.id, [it.x - it.ox, it.y - it.oy]);
      }
    }
    assert.ok(pushed, `${name}: expected air won pair for external push check`);
    assert.ok(maxRespB <= 3.2 * 1.3 * DT + 1e-3, `${name}: blocker air floor response ${maxRespB.toFixed(4)} yd exceeded BY.rate*1.3*dt`);
    assert.ok(maxRespR <= 3.2 * DT + 1e-3, `${name}: rusher air floor response ${maxRespR.toFixed(4)} yd exceeded BY.rate*dt`);
  }
});

test("freed-rusher and beaten-blocker easing follows play-clock speed across slow-mo, teach tape, and holds", async () => {
  const m = await load();
  const { bookSetup, PLAYBOOKS } = await js("sim/playbooks.js");
  const { createMotion, createApart, stepPlayClock, aheadX, aheadY } = m.motion;
  const DT = m.engine.DT;

  // 1. stepPlayClock edge cases: presnap->live reset without cut, shallow-copy
  // teach tape preserving offense identity, pause/overlay resume, multi-tick capture.
  {
    const offA = [];
    const offB = [];
    const pc = { at: null, offense: null, tape: false, phase: null };
    assert.equal(stepPlayClock(pc, { t: 4.5, lead: 0, phase: "presnap", offense: offA, tape: false, cut: true, first: true, dt: 0 }), 0);
    assert.equal(pc.rewound, false);
    // presnap -> live sets state.t back to 0 without cut (not a rewind)
    assert.equal(stepPlayClock(pc, { t: 0, lead: 0, phase: "live", offense: offA, tape: false, cut: false, first: false, dt: DT }), 0);
    assert.equal(pc.rewound, false);
    assert.ok(Math.abs(stepPlayClock(pc, { t: DT, lead: 0, phase: "live", offense: offA, tape: false, cut: false, first: false, dt: DT }) - DT) < 1e-9);
    assert.equal(pc.rewound, false);
    // 0.2x slow-mo advances smoothly via lead on every frame
    assert.ok(Math.abs(stepPlayClock(pc, { t: DT, lead: DT * 0.2, phase: "live", offense: offA, tape: false, cut: false, first: false, dt: DT }) - DT * 0.2) < 1e-9);
    assert.equal(pc.rewound, false);
    // Held/paused frame with large wall-clock dt returns 0 (not a rewind)
    assert.equal(stepPlayClock(pc, { t: DT, lead: DT * 0.2, phase: "live", offense: offA, tape: false, cut: false, first: false, dt: 0.1 }), 0);
    assert.equal(pc.rewound, false);
    // Live pause that zeroes sub-frame lead while `t` stays put holds cleanly (not a rewind)
    assert.equal(stepPlayClock(pc, { t: DT, lead: 0, phase: "live", offense: offA, tape: false, cut: false, first: false, dt: DT }), 0);
    assert.equal(pc.rewound, false);
    // Resuming after pause with dt=0.1 while play moved one frame returns 1 frame, not 0.1s
    assert.ok(Math.abs(stepPlayClock(pc, { t: DT * 2, lead: DT * 0.2, phase: "live", offense: offA, tape: false, cut: false, first: false, dt: 0.1 }) - DT) < 1e-9);
    assert.equal(pc.rewound, false);
    // Multi-tick capture advancing 5 ticks between two paints returns 5*DT
    assert.ok(Math.abs(stepPlayClock(pc, { t: DT * 7, lead: DT * 0.2, phase: "live", offense: offA, tape: false, cut: false, first: false, dt: DT }) - 5 * DT) < 1e-9);
    assert.equal(pc.rewound, false);
    // Non-tape film rewind (`t` steps backward) marks rewound and returns 0
    assert.equal(stepPlayClock(pc, { t: DT * 2, lead: 0, phase: "live", offense: offA, tape: false, cut: false, first: false, dt: DT }), 0);
    assert.equal(pc.rewound, true);
    // Rewind from post-snap back into presnap marks rewound even when presnap `t` is larger
    assert.equal(stepPlayClock(pc, { t: 4.5, lead: 0, phase: "presnap", offense: offA, tape: false, cut: false, first: false, dt: DT }), 0);
    assert.equal(pc.rewound, true);
    // Teach tape toggle resets once as a cut, then advances smoothly across shallow-copied state
    assert.equal(stepPlayClock(pc, { t: 1.0, lead: 0, phase: "live", offense: offA, tape: true, cut: false, first: false, dt: DT }), 0);
    assert.equal(pc.rewound, true);
    assert.ok(Math.abs(stepPlayClock(pc, { t: 1.0, lead: DT * 0.5, phase: "live", offense: offA, tape: true, cut: false, first: false, dt: DT }) - DT * 0.5) < 1e-9);
    assert.equal(pc.rewound, false);
    // Backward tape rewind without cut returns 0, flags rewound, and recovers on next frame
    assert.equal(stepPlayClock(pc, { t: 0.2, lead: 0, phase: "live", offense: offA, tape: true, cut: false, first: false, dt: DT }), 0);
    assert.equal(pc.rewound, true);
    assert.ok(Math.abs(stepPlayClock(pc, { t: 0.2, lead: DT * 0.5, phase: "live", offense: offA, tape: true, cut: false, first: false, dt: DT }) - DT * 0.5) < 1e-9);
    assert.equal(pc.rewound, false);
    // New snap (different offense array) without cut resets as a cut
    assert.equal(stepPlayClock(pc, { t: 0.0, lead: 0, phase: "presnap", offense: offB, tape: false, cut: false, first: false, dt: DT }), 0);
    assert.equal(pc.rewound, true);
    // Already-slowed snap (presnap -> live with clock < dt) returns clock, not full dt
    assert.ok(Math.abs(stepPlayClock(pc, { t: 0, lead: DT * 0.2, phase: "live", offense: offB, tape: false, cut: false, first: false, dt: DT }) - DT * 0.2) < 1e-9);
    assert.equal(stepPlayClock(pc, { t: 4.5, lead: 0, phase: "presnap", offense: offB, tape: false, cut: false, first: false, dt: DT }), 0);
    assert.ok(Math.abs(stepPlayClock(pc, { t: DT * 2, lead: DT * 0.5, phase: "live", offense: offB, tape: false, cut: false, first: false, dt: 5 * DT }) - 2.5 * DT) < 1e-9);
    // Full-speed 12 Hz mid-frame snap (clock = 4*DT, dt = 5*DT, lead = 0) still aligns to dt
    assert.equal(stepPlayClock(pc, { t: 4.5, lead: 0, phase: "presnap", offense: offB, tape: false, cut: false, first: false, dt: 5 * DT }), 0);
    assert.equal(stepPlayClock(pc, { t: 4 * DT, lead: 0, phase: "live", offense: offB, tape: false, cut: false, first: false, dt: 5 * DT }), 5 * DT);
  }

  // 2. End-to-end slow-motion, teach-tape hold, pause hold, and choice open/close
  // on Shanahan Gun Trips Drift vs Cover 1. Each case is a win more than
  // 2.5 yd from the quarterback. The blocker's offset can still depend on
  // the step size, as he sets off after the win or late in the struggle
  // after a tackle, once he has chased his man into the pile (seed 15 d_LE,
  // won at 3.5 yd, is a known fault). How fast he moves in slow motion
  // includes the simulation's own step, so each case is one where that
  // step leaves room under 1.4 yd/s for the easing's capped rate.
  const play = PLAYBOOKS.shanahan.plays.find((p) => p.concept === "drift");
  const makeDrift = (seed) => {
    const s = m.engine.createSnap({
      seed, knobs: m.knobs.KNOBS, los: 35, ballX: 29.75, dir: 1, down: 1, togo: 10,
      formation: "gunTrips", concept: "drift", kill: null, coverage: "cover1",
      weather: null, runCredibility: 0.35, auto: true, scramble: true, motion: null,
      book: bookSetup("shanahan", play, "gunTrips"),
    });
    m.engine.command(s, { type: "snap" });
    return s;
  };

  function runSchedule({ seed, rId, mode, openOffset = -0.04, scale = 1.0 }) {
    const s = makeDrift(seed);
    const mot = createMotion();
    const apart = createApart();
    const pc = { at: null, offense: null, tape: false, phase: null };
    const dtReal = 1 / 60;
    let now = 10;
    let acc = 0;
    let first = true;
    let timeScale = mode === "0.5x" || mode === "tape" ? 0.5 : mode === "0.2x" ? 0.2 : 1.0;
    let choice = "before";
    let choiceT = 0;
    let winT = null;
    let bId = null;
    let holdLeft = 0;
    let heldOnce = false;
    let maxRRate = 0;
    let maxBRate = 0;
    let minD = Infinity;
    let maxSlowBSpd = 0;
    let maxCloseJump = 0;
    let pausePairMove = 0;
    let prevROff = null;
    let prevBOff = null;
    let prevBPos = null;
    let prevFaceB = null;
    let pauseFaceMove = 0;
    let prevChoice = "before";
    const ticks = new Map();

    for (let f = 0; f < 3600; f++) {
      let paused = false;
      if (mode === "choice" && winT !== null) {
        if (choice === "before" && s.t >= winT + openOffset) { choice = "open"; choiceT = 0; }
        if (choice === "open") {
          choiceT += dtReal;
          if (choiceT >= 0.62) choice = "closed";
        }
        const target = choice === "open" ? 0.2 : 1.0;
        timeScale += (target - timeScale) * (1 - Math.exp(-dtReal * 16));
        if (Math.abs(timeScale - target) < 0.005) timeScale = target;
      } else if ((mode === "pause" || mode === "tape") && winT !== null) {
        if (!heldOnce && s.t >= winT + 0.05) { heldOnce = true; holdLeft = mode === "tape" ? 2.6 : 0.5; }
        if (holdLeft > 0) { paused = true; holdLeft -= dtReal; }
      }

      if (!paused) {
        acc += dtReal * timeScale;
        while (acc >= DT - 1e-12) {
          m.engine.step(s, DT);
          acc = Math.max(0, acc - DT);
          if (s.phase === "dead") { acc = 0; break; }
        }
      }
      if (s.phase === "dead" || (winT !== null && s.t > winT + 1.0)) break;

      const rP = s.byId[rId];
      if (winT === null && rP.rush && rP.rush.phase === "free") {
        winT = s.t;
        bId = rP.rush.blockerId;
      }

      const lead = Math.min(Math.max(acc, 0), 0.05);
      const dt = first ? 0 : dtReal;
      const isTape = mode === "tape";
      const viewState = isTape ? { ...s, tape: true } : s;
      const playDt = stepPlayClock(pc, { t: viewState.t, lead, phase: viewState.phase, offense: s.offense, tape: isTape, cut: first, first, dt });
      const ctx = { state: viewState, lead, playDt, huddle: false, fallers: null, deadFor: 0, replay: isTape, snap: first };
      const list = [...s.offense, ...s.defense].map((p) => ({ p, pose: mot.pose(p, ctx, now, null, null), x: aheadX(p, lead), y: aheadY(p, lead), v: null }));
      apart.update(list, scale, dt, first, s.phase !== "presnap", playDt);

      if (bId) {
        const rIt = list.find((x) => x.p.id === rId);
        const bIt = list.find((x) => x.p.id === bId);
        const ro = [rIt.x - rIt.ox, rIt.y - rIt.oy];
        const bo = [bIt.x - bIt.ox, bIt.y - bIt.oy];
        minD = Math.min(minD, Math.hypot(rIt.x - bIt.x, rIt.y - bIt.y));
        if (prevROff && playDt > 1e-6) {
          maxRRate = Math.max(maxRRate, Math.hypot(ro[0] - prevROff[0], ro[1] - prevROff[1]) / (3.2 * playDt));
          maxBRate = Math.max(maxBRate, Math.hypot(bo[0] - prevBOff[0], bo[1] - prevBOff[1]) / (3.2 * 1.3 * playDt));
        }
        if (mode === "choice" && choice === "open" && timeScale <= 0.25 && prevBPos) {
          maxSlowBSpd = Math.max(maxSlowBSpd, Math.hypot(bIt.x - prevBPos[0], bIt.y - prevBPos[1]) / dtReal);
        }
        if (mode === "choice" && choice === "closed" && prevChoice === "open" && prevBOff && prevROff) {
          maxCloseJump = Math.max(maxCloseJump, Math.hypot(bo[0] - prevBOff[0], bo[1] - prevBOff[1]), Math.hypot(ro[0] - prevROff[0], ro[1] - prevROff[1]));
        }
        if (paused && prevBOff && prevROff) {
          pausePairMove = Math.max(pausePairMove, Math.hypot(bo[0] - prevBOff[0], bo[1] - prevBOff[1]), Math.hypot(ro[0] - prevROff[0], ro[1] - prevROff[1]));
          if (prevFaceB !== null) pauseFaceMove = Math.max(pauseFaceMove, Math.abs(bIt.pose.face - prevFaceB));
        }
        if (Math.abs(lead) < 1e-6) ticks.set(Math.round(s.t * 60), { ro, bo });
        prevROff = ro;
        prevBOff = bo;
        prevBPos = [bIt.x, bIt.y];
        prevFaceB = bIt.pose.face;
      }
      prevChoice = choice;
      now += dtReal;
      first = false;
    }
    return { ticks, maxRRate, maxBRate, minD, maxSlowBSpd, maxCloseJump, pausePairMove, pauseFaceMove };
  }

  const EASE_CASES = [[20, "d_LE"], [26, "d_LE"]];
  for (const [seed, rId] of EASE_CASES) {
    const r1 = runSchedule({ seed, rId, mode: "1.0x" });
    const r05 = runSchedule({ seed, rId, mode: "0.5x" });
    const r02 = runSchedule({ seed, rId, mode: "0.2x" });
    const rCh = runSchedule({ seed, rId, mode: "choice", openOffset: -0.04 });
    const rChWon = runSchedule({ seed, rId, mode: "choice", openOffset: +0.03 });
    const rPause = runSchedule({ seed, rId, mode: "pause" });
    const rTape = runSchedule({ seed, rId, mode: "tape" });

    for (const [label, cur] of [["0.5x", r05], ["0.2x", r02], ["tape", rTape]]) {
      let maxR = 0;
      let maxB = 0;
      let compared = 0;
      for (const [k, a] of r1.ticks) {
        const b = cur.ticks.get(k);
        if (!b) continue;
        compared++;
        maxR = Math.max(maxR, Math.hypot(a.ro[0] - b.ro[0], a.ro[1] - b.ro[1]));
        maxB = Math.max(maxB, Math.hypot(a.bo[0] - b.bo[0], a.bo[1] - b.bo[1]));
      }
      assert.ok(compared >= 30, `seed ${seed} ${label}: expected >= 30 shared ticks, got ${compared}`);
      assert.ok(maxR <= 0.05, `seed ${seed} ${label}: rusher offset diverged by ${maxR.toFixed(4)} yd > 0.05 yd`);
      assert.ok(maxB <= 0.05, `seed ${seed} ${label}: blocker offset diverged by ${maxB.toFixed(4)} yd > 0.05 yd`);
      assert.ok(cur.maxRRate <= 1.01, `seed ${seed} ${label}: rusher exceeded BY.rate*playDt (${cur.maxRRate.toFixed(3)}x)`);
      assert.ok(cur.maxBRate <= 1.01, `seed ${seed} ${label}: blocker exceeded BY.rate*1.3*playDt (${cur.maxBRate.toFixed(3)}x)`);
      assert.ok(cur.minD >= 0.5, `seed ${seed} ${label}: pair fell under 0.5 yd (${cur.minD.toFixed(3)})`);
    }

    assert.equal(rPause.pausePairMove, 0, `seed ${seed} pause: freed pair moved ${rPause.pausePairMove} yd while paused`);
    assert.equal(rPause.pauseFaceMove, 0, `seed ${seed} pause: beaten blocker hips turned ${rPause.pauseFaceMove} rad while paused`);
    assert.equal(rTape.pausePairMove, 0, `seed ${seed} tape caption hold: freed pair moved ${rTape.pausePairMove} yd`);
    assert.equal(rTape.pauseFaceMove, 0, `seed ${seed} tape caption hold: beaten blocker hips turned ${rTape.pauseFaceMove} rad`);
    assert.ok(rCh.maxSlowBSpd <= 1.4, `seed ${seed} win-during choice: blocker moved at ${rCh.maxSlowBSpd.toFixed(2)} yd/s during 0.2x slow-mo`);
    assert.ok(rCh.maxBRate <= 1.01 && rChWon.maxBRate <= 1.01, `seed ${seed} choice: blocker exceeded BY.rate*1.3*playDt (${Math.max(rCh.maxBRate, rChWon.maxBRate).toFixed(3)}x)`);
    assert.ok(rCh.maxCloseJump <= 0.05, `seed ${seed} win-during choice close jumped ${rCh.maxCloseJump.toFixed(4)} yd`);
    assert.ok(rCh.minD >= 0.5, `seed ${seed} win-during choice: pair fell under 0.5 yd (${rCh.minD.toFixed(3)})`);
    assert.ok(rChWon.maxSlowBSpd <= 1.4, `seed ${seed} already-won choice: blocker moved at ${rChWon.maxSlowBSpd.toFixed(2)} yd/s during 0.2x slow-mo`);
    assert.ok(rChWon.maxCloseJump <= 0.05, `seed ${seed} already-won choice close jumped ${rChWon.maxCloseJump.toFixed(4)} yd`);
    assert.ok(rChWon.minD >= 0.5, `seed ${seed} already-won choice: pair fell under 0.5 yd (${rChWon.minD.toFixed(3)})`);
  }
});

test("QB1 teach-tape 0.5x speed, Release/Catch-point caption holds, and pause freeze every player in apart", async () => {
  const m = await load();
  const { createMotion, createApart, stepPlayClock } = await import("../qb/js/gameday/motion.js");
  const { PLAYBOOKS, bookSetup } = await import("../qb/js/sim/playbooks.js");
  const DT = m.engine.DT;

  const driftPlay = PLAYBOOKS.shanahan.plays.find((p) => p.concept === "drift");
  const yankeePlay = PLAYBOOKS.shanahan.plays.find((p) => p.concept === "yankee");
  const driftSetup = { seed: 8, formation: "gunTrips", concept: "drift", coverage: "cover1", book: bookSetup("shanahan", driftPlay, "gunTrips") };
  const yankeeSetup = { seed: 1, formation: "iPro", concept: "yankee", coverage: "cover3", book: bookSetup("shanahan", yankeePlay, "iPro") };

  function runQb1Play(setup, { speed = 1, throwAt = null, targetId = "o_H", holdAt = null, pauseAt = null, catchHold = false, scale = 1.14 }) {
    const s = m.engine.createSnap({
      knobs: m.knobs.KNOBS, los: 35, ballX: 26.67, dir: 1, down: 1, togo: 10,
      kill: "verts", weather: null, auto: true, snapCount: 1, motion: null, ...setup,
    });
    m.engine.command(s, { type: "snap" });
    const frames = [];
    let thrown = false;
    let catchFrame = null;
    for (let i = 0; i < 360 && s.phase !== "dead"; i++) {
      m.engine.step(s, DT);
      if (throwAt !== null && !thrown && s.t >= throwAt && s.phase === "live") {
        const target = s.byId[targetId] || s.receivers[0];
        m.engine.command(s, { type: "throw", id: target.id, throwType: "bullet" });
        thrown = true;
      }
      if (catchHold && thrown && catchFrame === null && s.throwInfo && s.ball && s.ball.T && s.t >= s.throwInfo.t + s.ball.T - 2 * DT) {
        catchFrame = frames.length;
      }
      frames.push({
        t: s.t, phase: s.phase, los: s.los, ballX: s.ballX, dir: s.dir,
        ball: { ...s.ball }, throwInfo: s.throwInfo ? { ...s.throwInfo } : null,
        result: s.result, tape: holdAt !== null || catchHold || speed !== 1,
        offense: s.offense.map((p) => ({ ...p, rush: p.rush ? { ...p.rush } : null, block: p.block ? { ...p.block } : null })),
        defense: s.defense.map((p) => ({ ...p, rush: p.rush ? { ...p.rush } : null, block: p.block ? { ...p.block } : null })),
      });
    }
    // Speeds are compared over the 0.42 s from d_LDT beating o_LG, when the
    // pair is eased apart (2.58 s on the earlier movement).
    const wonAt = s.physics === 2 ? frames.find((f) => f.defense.some((d) => d.id === "d_LDT" && d.rush && d.rush.phase === "free" && d.rush.blockerId === "o_LG")) : null;
    const from = wonAt ? wonAt.t : 2.58;
    const to = wonAt ? from + 0.42 : 3.0;
    const mot = createMotion();
    const apart = createApart();
    const pc = { at: null, offense: null, tape: false, phase: null };
    const view = { ...frames[0], offense: frames[0].offense.map((p) => ({ ...p })), defense: frames[0].defense.map((p) => ({ ...p })), byId: {} };
    for (const p of [...view.offense, ...view.defense]) view.byId[p.id] = p;
    view.qb = view.byId.o_QB;
    const loadFrame = (idx, frac) => {
      const f = frames[Math.min(idx, frames.length - 1)];
      const f1 = frames[Math.min(idx + 1, frames.length - 1)];
      view.t = f.t;
      view.phase = f.phase;
      view.ball = f.ball;
      view.throwInfo = f.throwInfo;
      for (const side of ["offense", "defense"]) {
        for (let k = 0; k < f[side].length; k++) {
          Object.assign(view[side][k], f[side][k]);
          if (frac > 0) {
            view[side][k].x += (f1[side][k].x - f[side][k].x) * frac;
            view[side][k].y += (f1[side][k].y - f[side][k].y) * frac;
          }
        }
      }
    };
    const isTape = holdAt !== null || catchHold || speed !== 1;
    let fi = 0;
    let now = 10;
    let holdLeft = 0;
    let heldOnce = false;
    let maxHoldMove = 0;
    let maxHoldWho = "";
    const holdStart = new Map();
    const peaks = new Map();
    const sums = new Map();
    const counts = new Map();
    const prevPos = new Map();
    for (let stepIdx = 0; stepIdx < 1100 && Math.floor(fi) < frames.length - 1; stepIdx++) {
      const cut = stepIdx === 0;
      const holding = holdLeft > 0;
      if (!cut && !holding) fi += speed;
      if (holdLeft > 0) holdLeft--;
      const idx = Math.min(Math.floor(fi), frames.length - 1);
      const frac = Math.min(1, Math.max(0, fi - idx));
      loadFrame(idx, frac);
      const shouldHold = catchHold
        ? catchFrame !== null && idx >= catchFrame
        : (holdAt ?? pauseAt) !== null && view.t >= (holdAt ?? pauseAt);
      if (shouldHold && !heldOnce) {
        heldOnce = true;
        holdLeft = 156;
      }
      const lead = frac * DT;
      const playDt = stepPlayClock(pc, { t: view.t, lead, phase: view.phase, offense: view.offense, tape: isTape, cut, first: cut, dt: DT });
      const ctx = { state: view, lead, playDt, huddle: false, fallers: null, deadFor: 0, replay: isTape, snap: cut };
      const list = [...view.offense, ...view.defense].map((p) => ({ p, x: p.x, y: p.y, pose: mot.pose(p, ctx, now) }));
      apart.update(list, scale, DT, cut, true, playDt);
      if (holdLeft === 156) {
        holdStart.clear();
        for (const it of list) holdStart.set(it.p.id, [it.x, it.y]);
      } else if (holdLeft > 0) {
        for (const it of list) {
          const st = holdStart.get(it.p.id);
          if (st) {
            const mv = Math.hypot(it.x - st[0], it.y - st[1]);
            if (mv > maxHoldMove) { maxHoldMove = mv; maxHoldWho = it.p.id; }
          }
        }
      }
      if (view.t >= from && view.t <= to && !holding) {
        for (const it of list) {
          const pp = prevPos.get(it.p.id);
          if (pp) {
            const spd = Math.hypot(it.x - pp[0], it.y - pp[1]) / DT;
            peaks.set(it.p.id, Math.max(peaks.get(it.p.id) || 0, spd));
            sums.set(it.p.id, (sums.get(it.p.id) || 0) + spd);
            counts.set(it.p.id, (counts.get(it.p.id) || 0) + 1);
          }
        }
      }
      for (const it of list) prevPos.set(it.p.id, [it.x, it.y]);
      now += DT;
    }
    const avg = (id) => (sums.get(id) || 0) / Math.max(1, counts.get(id) || 0);
    return {
      won: wonAt ? wonAt.t : s.physics === 2 ? NaN : 2.58, left: s.physics === 2 ? (wonAt ? frames[frames.length - 1].t - wonAt.t : 0) : Infinity,
      heldOnce, maxHoldMove, maxHoldWho,
      lgPeak: peaks.get("o_LG") || 0, ldtPeak: peaks.get("d_LDT") || 0,
      hAvg: avg("o_H"), zAvg: avg("o_Z"),
    };
  }

  const live = runQb1Play(driftSetup, { speed: 1.0, scale: 1.14 });
  const half = runQb1Play(driftSetup, { speed: 0.5, scale: 1.14 });
  assert.ok(live.left >= 0.42, `d_LDT must beat o_LG 0.42 s before the end on Shanahan Drift seed ${driftSetup.seed}`);
  const lgRatio = half.lgPeak / live.lgPeak;
  const ldtRatio = half.ldtPeak / live.ldtPeak;
  const hRatio = half.hAvg / live.hAvg;
  assert.ok(lgRatio >= 0.44 && lgRatio <= 0.58, `o_LG 0.5x tape speed ratio=${lgRatio.toFixed(3)} (expected ~0.50)`);
  assert.ok(ldtRatio >= 0.44 && ldtRatio <= 0.58, `d_LDT 0.5x tape speed ratio=${ldtRatio.toFixed(3)} (expected ~0.50)`);
  assert.ok(Math.abs(hRatio - 0.5) < 0.03, `o_H 0.5x tape speed ratio=${hRatio.toFixed(3)}`);

  // (The release hold and the pause fall just after that win.)
  const releaseHold = runQb1Play(driftSetup, { speed: 0.5, throwAt: live.won + 0.01, holdAt: live.won + 0.02, scale: 1.14 });
  assert.ok(releaseHold.heldOnce, `Release hold must trigger on Shanahan Drift seed ${driftSetup.seed}`);
  assert.equal(releaseHold.maxHoldMove, 0, `Release hold moved ${releaseHold.maxHoldWho} by ${releaseHold.maxHoldMove} yd`);

  const catchPointHold = runQb1Play(driftSetup, { speed: 0.5, throwAt: 2.59, targetId: "o_Y", catchHold: true, scale: 1.14 });
  assert.ok(catchPointHold.heldOnce, `Catch-point hold must trigger on Shanahan Drift seed ${driftSetup.seed}`);
  assert.equal(catchPointHold.maxHoldMove, 0, `Catch-point hold moved ${catchPointHold.maxHoldWho} by ${catchPointHold.maxHoldMove} yd`);

  const livePause = runQb1Play(driftSetup, { speed: 1.0, pauseAt: live.won + 0.02, scale: 1.14 });
  assert.ok(livePause.heldOnce, `Pause must trigger at ${(live.won + 0.02).toFixed(3)}s on Shanahan Drift seed ${driftSetup.seed}`);
  assert.equal(livePause.maxHoldMove, 0, `Live pause moved ${livePause.maxHoldWho} by ${livePause.maxHoldMove} yd`);

  const yankeeHold = runQb1Play(yankeeSetup, { speed: 0.5, throwAt: 2.76, holdAt: 2.8, scale: 1.25 });
  assert.ok(yankeeHold.heldOnce, `Release hold must trigger on iPro Yankee seed ${yankeeSetup.seed}`);
  assert.equal(yankeeHold.maxHoldMove, 0, `Yankee hold moved ${yankeeHold.maxHoldWho} by ${yankeeHold.maxHoldMove} yd`);
});

test("easing-back offset never moves a won pair inside clearance (McCarthy Dragon seed 7 and Yankee seed 21)", async () => {
  const m = await load();
  const { createMotion, createApart } = await import("../qb/js/gameday/motion.js");
  const { PLAYBOOKS, bookSetup } = await import("../qb/js/sim/playbooks.js");
  const DT = m.engine.DT;

  const dragon = PLAYBOOKS.mccarthy.plays.find((p) => p.concept === "slantFlat");
  const yankee = PLAYBOOKS.shanahan.plays.find((p) => p.concept === "yankee");
  const cases = [
    { name: "McCarthy Dragon s7", seed: 7, formation: "gunTrips", concept: "slantFlat", coverage: "cover1", book: bookSetup("mccarthy", dragon, "gunTrips") },
    { name: "iPro Yankee s21", seed: 21, formation: "iPro", concept: "yankee", coverage: "cover3", book: bookSetup("shanahan", yankee, "iPro") },
  ];

  for (const c of cases) {
    for (const scale of [1.0, 1.14, 1.25]) {
      for (const rate of [60, 12]) {
        const stepN = Math.round(60 / rate);
        const s = m.engine.createSnap({
          seed: c.seed, knobs: m.knobs.KNOBS, los: 35, ballX: 26.67, dir: 1, down: 1, togo: 10,
          formation: c.formation, concept: c.concept, kill: "verts", coverage: c.coverage,
          weather: null, auto: true, snapCount: 1, motion: null, book: c.book,
        });
        m.engine.command(s, { type: "snap" });
        const mot = createMotion();
        const apart = createApart();
        let wonSeen = 0;
        let minD = Infinity;
        let worstPair = "";
        let worstT = 0;
        for (let i = 0; i < 360 && s.phase !== "dead"; i++) {
          m.engine.step(s, DT);
          if (i % stepN !== 0 && s.phase !== "dead") continue;
          const dt = i === 0 ? DT : stepN * DT;
          const ctx = { state: s, snap: i === 0, presnap: false, replay: false, after: null, playDt: dt };
          const list = [...s.offense, ...s.defense].map((p) => ({ p, x: p.x, y: p.y, pose: mot.pose(p, ctx, s.t) }));
          apart.update(list, scale, dt, i === 0, true, dt);
          const byId = new Map(list.map((x) => [x.p.id, x]));
          for (const d of s.defense) {
            if (d.rush && d.rush.phase === "free" && d.rush.blockerId) {
              wonSeen++;
              const rIt = byId.get(d.id);
              const bIt = byId.get(d.rush.blockerId);
              if (!rIt || !bIt) continue;
              const dd = Math.hypot(rIt.x - bIt.x, rIt.y - bIt.y);
              if (dd < minD) { minD = dd; worstPair = `${d.id}/${d.rush.blockerId}`; worstT = s.t; }
            }
          }
        }
        assert.ok(wonSeen > 0, `${c.name} scale=${scale} ${rate}Hz: expected a won block`);
        if (c.name === "iPro Yankee s21" && scale === 1.25 && rate === 60) {
          assert.ok(minD >= 0.35, `${c.name} scale=${scale} ${rate}Hz: ${worstPair} regressed to ${minD.toFixed(3)} yd at t=${worstT.toFixed(3)}s`);
        } else {
          assert.ok(minD >= 0.5, `${c.name} scale=${scale} ${rate}Hz: ${worstPair} clipped to ${minD.toFixed(3)} yd at t=${worstT.toFixed(3)}s`);
        }
      }
    }
  }
});

test("play-clock rewind cuts leftover offsets across mid-play, hold, air, post-whistle, and film rewinds while keeping snap smooth", async () => {
  const m = await load();
  const lib = m.captured.parseClips(bytes("mocap.bin"));
  const { createMotion, createApart, momentOf, stepPlayClock, aheadX, aheadY } = m.motion;
  const { PLAYBOOKS, bookSetup } = await js("sim/playbooks.js");
  const DT = m.engine.DT;
  const TAPE_PHASES = ["presnap", "live", "air", "yac", "dead"];
  const playDef = PLAYBOOKS.shanahan.plays.find((p) => p.concept === "drift");

  // (On the measured movement blocks hold longer: the ball is held until `afterWin` seconds past the first win, 3 s at the most.)
  const firstWin = (s) => Math.min(Infinity, ...s.defense.map((r) => (r.rush && Number.isFinite(r.rush.shedAt) ? r.rush.shedAt : Infinity)));
  const heldForWin = (s, from, afterWin) => s.physics === 2 && s.t < Math.min(firstWin(s) + afterWin, from + 3);
  function recordPlay({ seed, throwAt = null, afterWin = 0, targetId = "o_Y" }) {
    const s = m.engine.createSnap({
      seed, knobs: m.knobs.KNOBS, los: 35, ballX: 29.75, dir: 1, down: 1, togo: 10,
      formation: "gunTrips", concept: "drift", kill: null, coverage: "cover1",
      weather: null, runCredibility: 0.35, auto: true, scramble: true, motion: null,
      book: bookSetup("shanahan", playDef, "gunTrips"),
    });
    m.engine.command(s, { type: "snap" });
    const frames = [];
    let thrown = false;
    for (let i = 0; i < 600 && s.phase !== "dead"; i++) {
      if (throwAt !== null && !thrown && s.t >= throwAt && !heldForWin(s, throwAt, afterWin)) {
        m.engine.command(s, { type: "throw", id: targetId, throwType: "touch" });
        thrown = true;
      }
      m.engine.step(s, DT);
      const players = [...s.offense, ...s.defense];
      const f = new Float32Array(players.length * 7 + 5);
      players.forEach((p, idx) => {
        const k = idx * 7;
        f[k] = p.x; f[k + 1] = p.y; f[k + 2] = p.facing; f[k + 3] = p.vx; f[k + 4] = p.vy; f[k + 5] = p.down > 0 ? p.down : 0; f[k + 6] = -1;
      });
      const o = players.length * 7;
      f[o] = s.ball.x ?? 0; f[o + 1] = s.ball.y ?? 0; f[o + 2] = s.ball.z ?? 0;
      f[o + 3] = s.ball.state === "air" ? 1 : 0;
      f[o + 4] = TAPE_PHASES.indexOf(s.phase);
      frames.push(f);
    }
    return { s, frames };
  }

  function applyFrame(s, f) {
    const players = [...s.offense, ...s.defense];
    players.forEach((p, idx) => {
      const k = idx * 7;
      p.x = f[k]; p.y = f[k + 1]; p.facing = f[k + 2]; p.vx = f[k + 3]; p.vy = f[k + 4]; p.down = f[k + 5];
    });
    const o = players.length * 7;
    s.ball.x = f[o]; s.ball.y = f[o + 1]; s.ball.z = f[o + 2];
  }

  // Mirror scene.js's exact playClock -> cut / ctx.snap -> motion -> apart -> captured wiring.
  function makeDriver(s, scale = 1.14, withCaptured = false) {
    const mot = createMotion();
    const apart = createApart();
    const cap = withCaptured ? m.captured.createCaptured(lib) : null;
    const pc = { at: null, t: null, offense: null, tape: false, phase: null, rewound: false };
    let now = 10;
    let first = true;
    let wasLoose = false;
    return {
      pc,
      step({ play, lead = 0, tape = false, replay = false, frameCut = false }) {
        const loose = play.phase === "dead" && !replay;
        const pLead = loose ? 0 : lead;
        const baseCut = frameCut || first || wasLoose;
        let playDt = 0;
        let rewound = false;
        if (loose) {
          pc.at = null; pc.t = null; pc.offense = null; pc.tape = false; pc.phase = null; pc.rewound = false;
        } else {
          playDt = stepPlayClock(pc, { t: play.t, lead: pLead, phase: play.phase, offense: s.offense, tape, cut: baseCut, first, dt: DT });
          rewound = !!pc.rewound;
        }
        const cut = baseCut || rewound;
        const snap = frameCut || rewound || (wasLoose && replay);
        const ctx = { state: play, lead: pLead, playDt, huddle: false, fallers: null, deadFor: 0, replay, snap };
        const list = [...s.offense, ...s.defense].map((p) => ({
          p,
          pose: mot.pose(p, ctx, now, null, null),
          x: aheadX(p, pLead),
          y: aheadY(p, pLead),
          v: null,
        }));
        if (!loose) apart.update(list, scale, DT, cut, play.phase !== "presnap", playDt);
        if (cap) for (const it of list) it.J = cap.joints(it, ctx, now, scale);
        wasLoose = loose;
        first = false;
        now += DT;
        return { list, playDt, rewound, cut, snap };
      },
    };
  }

  const maxOffsetOf = (list) => Math.max(...list.map((it) => Math.hypot(it.x - it.ox, it.y - it.oy)));

  // 1. Teach tape restarted from mid-play (live), during a hold, in the air,
  // and after the whistle (both inside a running tape and from live dead).
  const afterWin = 0.15;
  const { s, frames } = recordPlay({ seed: 8, throwAt: 2.59, afterWin, targetId: "o_Y" });
  const phaseOf = (idx) => TAPE_PHASES[frames[idx][frames[idx].length - 1]] ?? "live";
  // (The mid-play stop comes 0.1 s after that throw is called, while the ball is still in hand.)
  const fromIdx = s.physics === 2 && Number.isFinite(firstWin(s)) ? Math.max(145, Math.round((firstWin(s) + afterWin + 0.1) / DT)) : 145;
  const liveIdx = frames.findIndex((_, i) => i >= fromIdx && phaseOf(i) === "live");
  const airIdx = frames.findIndex((_, i) => phaseOf(i) === "air");
  const deadIdx = frames.length - 1;
  assert.ok(liveIdx >= 145, "expected live frame after a won block");
  assert.ok(airIdx > liveIdx, "expected air frame on throw play");
  assert.equal(phaseOf(deadIdx), "dead", "expected dead final frame on tape");

  function tapeViewAt(rpI) {
    const stepIdx = Math.min(Math.floor(rpI), frames.length - 1);
    const frac = stepIdx < frames.length - 1 ? rpI - Math.floor(rpI) : 0;
    applyFrame(s, frames[stepIdx]);
    const tape = { t: (stepIdx + 1 + frac) * DT, step: stepIdx, fraction: frac, phase: phaseOf(stepIdx), holding: false };
    return { play: momentOf(s, tape), lead: frac * DT };
  }

  // Reference fresh frame-0 and Pre-snap hold (rp.i = 0.5 then 1.0 held 156 frames)
  const fresh = makeDriver(s, 1.14, true);
  const freshF0 = fresh.step({ ...tapeViewAt(0.5), tape: true, replay: true, frameCut: true });
  const freshF0Snap = freshF0.list.map((it) => ({
    id: it.p.id, x: it.x, y: it.y, face: it.pose.face, chest: it.pose.chest,
    pelvis: [it.J.pelvis[0], it.J.pelvis[1]],
  }));
  const freshH0 = fresh.step({ ...tapeViewAt(1.0), tape: true, replay: true });
  assert.ok(maxOffsetOf(freshF0.list) <= 1e-6, `fresh frame-0 offset ${maxOffsetOf(freshF0.list)}`);
  assert.ok(maxOffsetOf(freshH0.list) <= 1e-6, `fresh Pre-snap hold offset ${maxOffsetOf(freshH0.list)}`);

  for (const scenario of [
    { name: "mid-play (live)", stopAt: liveIdx + 0.5, holdFrames: 0, liveDeadBefore: false },
    { name: "during Release hold", stopAt: liveIdx + 0.5, holdFrames: 60, liveDeadBefore: false },
    { name: "ball in the air", stopAt: airIdx + 12.5, holdFrames: 0, liveDeadBefore: false },
    { name: "after whistle (inside tape)", stopAt: deadIdx, holdFrames: 0, liveDeadBefore: false },
    { name: "after whistle (live dead -> tape)", stopAt: deadIdx, holdFrames: 0, liveDeadBefore: true },
  ]) {
    const drv = makeDriver(s, 1.14, true);
    let peakBefore = 0;
    for (let rpI = 0.5; rpI <= scenario.stopAt + 1e-9; rpI += 0.5) {
      const r = drv.step({ ...tapeViewAt(Math.min(rpI, scenario.stopAt)), tape: true, replay: true });
      peakBefore = Math.max(peakBefore, maxOffsetOf(r.list));
    }
    assert.ok(peakBefore > 0.25, `${scenario.name}: expected large mid-play apart offset before restart, got ${peakBefore.toFixed(4)}`);
    for (let h = 0; h < scenario.holdFrames; h++) {
      drv.step({ ...tapeViewAt(scenario.stopAt), tape: true, replay: true });
    }
    if (scenario.liveDeadBefore) {
      applyFrame(s, frames[deadIdx]);
      drv.step({ play: s, lead: 0, tape: false, replay: false });
    }
    // Restart teach tape to frame 0 (rp.i = 0.5) without caller setting cut
    const f0 = drv.step({ ...tapeViewAt(0.5), tape: true, replay: true });
    if (!scenario.liveDeadBefore) assert.equal(f0.rewound, true, `${scenario.name}: restart must flag rewound`);
    assert.equal(f0.cut, true, `${scenario.name}: restart must trigger cut`);
    assert.equal(f0.snap, true, `${scenario.name}: restart must set ctx.snap`);
    assert.ok(maxOffsetOf(f0.list) <= 1e-6, `${scenario.name}: frame-0 leftover offset ${maxOffsetOf(f0.list).toFixed(4)} yd`);
    for (let i = 0; i < f0.list.length; i++) {
      assert.ok(Math.hypot(f0.list[i].x - freshF0Snap[i].x, f0.list[i].y - freshF0Snap[i].y) <= 1e-6, `${scenario.name}: ${f0.list[i].p.id} frame-0 differs from fresh start`);
      assert.ok(Math.abs(f0.list[i].pose.face - freshF0Snap[i].face) <= 1e-6, `${scenario.name}: ${f0.list[i].p.id} frame-0 facing kept stale state`);
      assert.equal(f0.list[i].pose.chest, freshF0Snap[i].chest, `${scenario.name}: ${f0.list[i].p.id} frame-0 chest kept stale state`);
      assert.ok(Math.hypot(f0.list[i].J.pelvis[0] - f0.list[i].x, f0.list[i].J.pelvis[1] - f0.list[i].y) <= 0.3, `${scenario.name}: ${f0.list[i].p.id} pelvis offset from spot`);
      for (const leg of f0.list[i].J.legs) {
        assert.ok(Math.hypot(leg.ankle[0] - f0.list[i].J.pelvis[0], leg.ankle[1] - f0.list[i].J.pelvis[1]) <= 0.85, `${scenario.name}: ${f0.list[i].p.id} foot left at stale world spot`);
      }
    }
    // Hold on Pre-snap caption (rp.i = 1.0) for the full 2.6 s (156 frames)
    for (let h = 0; h < 156; h++) {
      const hr = drv.step({ ...tapeViewAt(1.0), tape: true, replay: true });
      assert.equal(hr.rewound, false, `${scenario.name}: Pre-snap hold frame ${h} must not re-cut`);
      assert.ok(maxOffsetOf(hr.list) <= 1e-6, `${scenario.name}: Pre-snap hold frame ${h} offset ${maxOffsetOf(hr.list).toFixed(4)} yd`);
    }
  }

  // 2. Non-tape film rewind (First Person / HC1 style: tape=false, replay=true,
  // rewinding `t` backward and also rewinding from post-snap back to presnap).
  {
    const drv = makeDriver(s, 1.14);
    for (let idx = 0; idx <= liveIdx; idx++) {
      applyFrame(s, frames[idx]);
      const play = { ...s, t: (idx + 1) * DT, phase: phaseOf(idx) };
      drv.step({ play, lead: 0, tape: false, replay: true });
    }
    applyFrame(s, frames[0]);
    const rw = drv.step({ play: { ...s, t: DT, phase: "live" }, lead: 0, tape: false, replay: true });
    assert.equal(rw.rewound, true, "non-tape film rewind must flag rewound");
    assert.ok(maxOffsetOf(rw.list) <= 1e-6, `non-tape film rewind left ${maxOffsetOf(rw.list).toFixed(4)} yd offset`);
    const rwHold = drv.step({ play: { ...s, t: DT, phase: "live" }, lead: 0, tape: false, replay: true });
    assert.ok(maxOffsetOf(rwHold.list) <= 1e-6, `non-tape film hold after rewind left ${maxOffsetOf(rwHold.list).toFixed(4)} yd offset`);
    // Rewind from live back into presnap (presnap t > live t)
    const backPre = drv.step({ play: { ...s, t: 4.2, phase: "presnap" }, lead: 0, tape: false, replay: true });
    assert.equal(backPre.rewound, true, "live -> presnap rewind must flag rewound");
    assert.ok(maxOffsetOf(backPre.list) <= 1e-6, `live -> presnap rewind left ${maxOffsetOf(backPre.list).toFixed(4)} yd offset`);
  }

  // 3. Snap's own step back to 0 (presnap -> live) must NOT cut and must keep
  // frame-to-frame player jumps <= 0.05 yd on the first frames after the snap.
  {
    const sSnap = m.engine.createSnap({
      seed: 8, knobs: m.knobs.KNOBS, los: 35, ballX: 29.75, dir: 1, down: 1, togo: 10,
      formation: "gunTrips", concept: "drift", kill: null, coverage: "cover1",
      weather: null, runCredibility: 0.35, auto: true, scramble: true, motion: null,
      book: bookSetup("shanahan", playDef, "gunTrips"),
    });
    const drv = makeDriver(sSnap, 1.14);
    let prev = null;
    for (let i = 0; i < 120; i++) {
      m.engine.step(sSnap, DT);
      const r = drv.step({ play: sSnap, lead: 0, tape: false, replay: false });
      assert.equal(r.rewound, false, `presnap frame ${i} must not flag rewound`);
      prev = new Map(r.list.map((it) => [it.p.id, [it.x, it.y]]));
    }
    m.engine.command(sSnap, { type: "snap" });
    let maxSnapJump = 0;
    for (let i = 0; i < 10; i++) {
      const r = drv.step({ play: sSnap, lead: 0, tape: false, replay: false });
      assert.equal(r.rewound, false, `snap frame ${i} must not flag rewound`);
      assert.equal(r.cut, false, `snap frame ${i} must not cut`);
      for (const it of r.list) {
        const was = prev.get(it.p.id);
        if (was) maxSnapJump = Math.max(maxSnapJump, Math.hypot(it.x - was[0], it.y - was[1]));
      }
      prev = new Map(r.list.map((it) => [it.p.id, [it.x, it.y]]));
      m.engine.step(sSnap, DT);
    }
    assert.ok(maxSnapJump <= 0.05, `first frames after snap jumped ${maxSnapJump.toFixed(4)} yd > 0.05 yd`);
  }
});

test("guardPairReturn trims against third players and stays idle on wide won pairs", async () => {
  const m = await load();
  const { createMotion, createApart } = m.motion;
  const { PLAYBOOKS, bookSetup } = await js("sim/playbooks.js");
  const DT = m.engine.DT;

  function runPairs(cfg) {
    const playDef = PLAYBOOKS[cfg.book].plays.find((p) => p.concept === cfg.concept);
    const s = m.engine.createSnap({
      seed: cfg.seed, knobs: m.knobs.KNOBS, los: 35, ballX: cfg.ballX, dir: 1, down: 1, togo: 10,
      formation: cfg.formation, concept: cfg.concept, kill: cfg.kill ?? "verts", coverage: cfg.coverage,
      weather: null, auto: true, snapCount: 1, motion: null,
      book: bookSetup(cfg.book, playDef, cfg.formation),
    });
    m.engine.command(s, { type: "snap" });
    const mot = createMotion();
    const apart = createApart();
    const stepN = Math.round(60 / cfg.rate);
    let thrown = false;
    let minD = Infinity;
    let worstT = 0;
    for (let i = 0; i < 420 && s.phase !== "dead"; i++) {
      if (cfg.throwAt != null && !thrown && s.t >= cfg.throwAt) {
        m.engine.command(s, { type: "throw", id: cfg.targetId, throwType: "touch" });
        thrown = true;
      }
      m.engine.step(s, DT);
      if (i % stepN !== 0 && s.phase !== "dead") continue;
      const dt = i === 0 ? DT : stepN * DT;
      const ctx = { state: s, snap: i === 0, presnap: false, replay: false, after: null, playDt: dt };
      const list = [...s.offense, ...s.defense].map((p) => ({ p, x: p.x, y: p.y, pose: mot.pose(p, ctx, s.t) }));
      apart.update(list, cfg.scale, dt, i === 0, true, dt);
      const a = list.find((x) => x.p.id === cfg.pair[0]);
      const b = list.find((x) => x.p.id === cfg.pair[1]);
      if (a && b) {
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (d < minD) { minD = d; worstT = s.t; }
      }
    }
    return { minD, worstT };
  }

  // Look #1: shanahan/iPro/drift/cover1/s8 o_LG:o_C at 1.25x 60 Hz must not clip under 0.5*1.25
  const driftPair = runPairs({ book: "shanahan", formation: "iPro", concept: "drift", coverage: "cover1", seed: 8, ballX: 29.75, scale: 1.25, rate: 60, throwAt: 2.55, targetId: "o_Y", pair: ["o_LG", "o_C"] });
  assert.ok(driftPair.minD >= 0.5 * 1.25, `iPro Drift s8 o_LG:o_C dropped to ${driftPair.minD.toFixed(3)} yd at t=${driftPair.worstT.toFixed(3)}s`);

  // Look #1: shanahan/gunTrips/drift/cover1/s8 sack d_LE:d_RDT at 1.25x 12 Hz must stay >= 0.5*1.25
  const sackPair = runPairs({ book: "shanahan", formation: "gunTrips", concept: "drift", coverage: "cover1", seed: 8, ballX: 29.75, scale: 1.25, rate: 12, pair: ["d_LE", "d_RDT"] });
  assert.ok(sackPair.minD >= 0.5 * 1.25, `gunTrips Drift s8 sack d_LE:d_RDT dropped to ${sackPair.minD.toFixed(3)} yd at t=${sackPair.worstT.toFixed(3)}s`);

  // HC1 #1: yac_headon_s58 o_LG:o_RG at 1.25x 60 Hz must have 0 clips under 0.50 yd
  const headon = runPairs({ book: "shanahan", formation: "gunTrips", concept: "yankee", coverage: "cover3", seed: 58, ballX: 26.67, scale: 1.25, rate: 60, throwAt: 2.0, targetId: "o_Z", pair: ["o_LG", "o_RG"] });
  assert.ok(headon.minD >= 0.5, `yac_headon_s58 o_LG:o_RG clipped to ${headon.minD.toFixed(3)} yd at t=${headon.worstT.toFixed(3)}s`);
});

test("stepPlayClock keeps full-speed bit parity and stepAside keeps sub-60Hz braking under 0.05 yd", async () => {
  const m = await load();
  const { createMotion, createApart, stepPlayClock } = m.motion;
  const { PLAYBOOKS, bookSetup } = await js("sim/playbooks.js");
  const DT = m.engine.DT;

  // Look #2: full-speed no-won-pair early throws match direct dt bit-for-bit at 60 Hz and 12 Hz
  const dragon = PLAYBOOKS.mccarthy.plays.find((p) => p.concept === "slantFlat");
  for (const rate of [60, 12]) {
    const stepN = Math.round(60 / rate);
    const s = m.engine.createSnap({
      seed: 1, knobs: m.knobs.KNOBS, los: 35, ballX: 26.67, dir: 1, down: 1, togo: 10,
      formation: "gunTrips", concept: "slantFlat", kill: "verts", coverage: "cover1",
      weather: null, auto: true, snapCount: 1, motion: null,
      book: bookSetup("mccarthy", dragon, "gunTrips"),
    });
    const motA = createMotion(), apA = createApart();
    const motB = createMotion(), apB = createApart();
    const pc = { at: null, t: null, offense: null, tape: false, phase: null, rewound: false };
    let maxDiff = 0;
    // Presnap frames then snap and early throw at t=1.2s
    for (let i = 0; i < 30; i++) {
      m.engine.step(s, DT);
      if (i % stepN !== 0) continue;
      const dt = stepN * DT;
      const pdt = stepPlayClock(pc, { t: s.t, lead: 0, phase: s.phase, offense: s.offense, tape: false, cut: false, first: i === 0, dt });
      const lA = [...s.offense, ...s.defense].map((p) => ({ p, x: p.x, y: p.y, pose: motA.pose(p, { state: s, snap: i === 0, replay: false, playDt: dt }, s.t) }));
      const lB = [...s.offense, ...s.defense].map((p) => ({ p, x: p.x, y: p.y, pose: motB.pose(p, { state: s, snap: i === 0, replay: false, playDt: pdt }, s.t) }));
      apA.update(lA, 1.14, dt, i === 0, true, dt);
      apB.update(lB, 1.14, dt, i === 0, true, pdt);
    }
    m.engine.command(s, { type: "snap" });
    let thrown = false;
    let prevI = -1;
    for (let i = 0; i < 240 && s.phase !== "dead"; i++) {
      if (!thrown && s.t >= 1.2) { m.engine.command(s, { type: "throw", id: "o_X", throwType: "bullet" }); thrown = true; }
      m.engine.step(s, DT);
      if (i % stepN !== 0 && s.phase !== "dead") continue;
      const dt = (i - prevI) * DT;
      prevI = i;
      const pdt = stepPlayClock(pc, { t: s.t, lead: 0, phase: s.phase, offense: s.offense, tape: false, cut: false, first: false, dt });
      const lA = [...s.offense, ...s.defense].map((p) => ({ p, x: p.x, y: p.y, pose: motA.pose(p, { state: s, snap: false, replay: false, playDt: dt }, s.t) }));
      const lB = [...s.offense, ...s.defense].map((p) => ({ p, x: p.x, y: p.y, pose: motB.pose(p, { state: s, snap: false, replay: false, playDt: pdt }, s.t) }));
      apA.update(lA, 1.14, dt, false, true, dt);
      apB.update(lB, 1.14, dt, false, true, pdt);
      for (let k = 0; k < lA.length; k++) {
        maxDiff = Math.max(maxDiff, Math.hypot(lA[k].x - lB[k].x, lA[k].y - lB[k].y));
      }
    }
    assert.equal(maxDiff, 0, `${rate}Hz full-speed stepPlayClock drifted by ${maxDiff} yd`);
  }

  // Look #3: Shanahan Drift s9 at 0.5x and 0.2x keeps max lineman frame-to-frame move <= 0.05 yd,
  // or no more than the simulation itself moved him in the last 0.2 s where a pair carries on faster.
  const drift = PLAYBOOKS.shanahan.plays.find((p) => p.concept === "drift");
  for (const ballX of [26.67, 29.75]) {
    for (const speed of [0.5, 0.2]) {
      const s = m.engine.createSnap({
        seed: 9, knobs: m.knobs.KNOBS, los: 35, ballX, dir: 1, down: 1, togo: 10,
        formation: "gunTrips", concept: "drift", kill: null, coverage: "cover1",
        weather: null, runCredibility: 0.35, auto: true, scramble: true, snapCount: 1, motion: null,
        book: bookSetup("shanahan", drift, "gunTrips"),
      });
      m.engine.command(s, { type: "snap" });
      const frames = [];
      let thrown = false;
      for (let i = 0; i < 360 && s.phase !== "dead"; i++) {
        if (!thrown && s.t >= 2.55) { m.engine.command(s, { type: "throw", id: "o_Y", throwType: "touch" }); thrown = true; }
        m.engine.step(s, DT);
        frames.push({
          t: s.t, phase: s.phase,
          snap: [...s.offense, ...s.defense].map((p) => ({
            id: p.id, x: p.x, y: p.y, vx: p.vx, vy: p.vy, facing: p.facing, down: p.down,
            rush: p.rush ? { ...p.rush } : null, block: p.block ? { ...p.block } : null,
          })),
        });
      }
      const mot = createMotion();
      const apart = createApart();
      const pc = { at: null, t: null, offense: null, tape: false, phase: null, rewound: false };
      let prev = null;
      let maxJump = 0;
      let worstWho = "";
      let maxAdded = 0;
      const recent = new Map();
      const span = Math.round(0.2 / (speed * DT));
      for (let k = 0; k * speed < frames.length - 1; k++) {
        const fi = k * speed;
        const i0 = Math.floor(fi), i1 = Math.min(frames.length - 1, i0 + 1), a = fi - i0;
        const f0 = frames[i0], f1 = frames[i1];
        const all = [...s.offense, ...s.defense];
        for (let j = 0; j < all.length; j++) {
          const p = all[j], p0 = f0.snap[j], p1 = f1.snap[j];
          p.x = p0.x + (p1.x - p0.x) * a; p.y = p0.y + (p1.y - p0.y) * a;
          p.vx = p0.vx + (p1.vx - p0.vx) * a; p.vy = p0.vy + (p1.vy - p0.vy) * a;
          p.facing = p0.facing; p.down = p0.down; p.rush = p0.rush; p.block = p0.block;
        }
        s.t = f0.t + (f1.t - f0.t) * a;
        s.phase = f0.phase;
        const pdt = stepPlayClock(pc, { t: s.t, lead: 0, phase: s.phase, offense: s.offense, tape: true, cut: false, first: k === 0, dt: DT });
        const list = all.map((p) => ({ p, x: p.x, y: p.y, pose: mot.pose(p, { state: s, snap: k === 0, replay: true, playDt: pdt }, s.t) }));
        apart.update(list, 1.14, DT, k === 0, true, pdt);
        if (prev) {
          for (const it of list) {
            if (it.p.pos !== "OL") continue;
            const w = prev.get(it.p.id);
            const mv = Math.hypot(it.x - w[0], it.y - w[1]);
            const sim = Math.hypot(it.p.x - w[2], it.p.y - w[3]);
            const seen = recent.get(it.p.id) || [];
            seen.push(sim);
            if (seen.length > span) seen.shift();
            recent.set(it.p.id, seen);
            maxAdded = Math.max(maxAdded, (mv - sim) / speed);
            const most = Math.max(...seen);
            const over = mv - Math.max(0.05, most + 0.004);
            if (over > maxJump || !worstWho) { maxJump = over; worstWho = `${it.p.id}@${k} moved ${mv.toFixed(4)} yd`; }
          }
        }
        prev = new Map(list.map((it) => [it.p.id, [it.x, it.y, it.p.x, it.p.y]]));
      }
      assert.ok(maxJump <= 0, `Drift s9 ballX=${ballX} ${speed}x: ${worstWho}, ${maxJump.toFixed(4)} yd over 0.05 yd or the simulation's own step`);
      assert.ok(maxAdded <= 0.05, `Drift s9 ballX=${ballX} ${speed}x: easing added ${maxAdded.toFixed(4)} yd per 1/60 s over the simulation's step`);
    }
  }
});

// Sacks at whose whistle a blocker is still twisted toward his man.
const TWISTED_SEEDS = { yankee: 24, drift: 3 };

test("dead-phase beaten blockers unwind chest twist after the whistle while post-whistle pause stays frozen", async () => {
  const m = await load();
  const { createMotion, createApart } = m.motion;
  const { PLAYBOOKS, bookSetup } = await js("sim/playbooks.js");
  const DT = m.engine.DT;

  const cases = [
    { concept: "yankee", coverage: "cover0", seed: TWISTED_SEEDS.yankee },
    { concept: "drift", coverage: "cover1", seed: TWISTED_SEEDS.drift },
  ];

  for (const c of cases) {
    const playDef = PLAYBOOKS.shanahan.plays.find((p) => p.concept === c.concept);
    const s = m.engine.createSnap({
      seed: c.seed, knobs: m.knobs.KNOBS, los: 35, ballX: 29.75, dir: 1, down: 1, togo: 10,
      formation: "gunTrips", concept: c.concept, kill: null, coverage: c.coverage,
      weather: null, runCredibility: 0.35, auto: true, scramble: true, snapCount: 1, motion: null,
      book: bookSetup("shanahan", playDef, "gunTrips"),
    });
    m.engine.command(s, { type: "snap" });
    const mot = createMotion();
    const apart = createApart();
    let enteredTwisted = 0;
    for (let i = 0; i < 420 && s.phase !== "dead"; i++) {
      m.engine.step(s, DT);
      const list = [...s.offense, ...s.defense].map((p) => ({
        p, x: p.x, y: p.y,
        pose: mot.pose(p, { state: s, snap: i === 0, replay: false, playDt: DT }, s.t),
      }));
      apart.update(list, 1.14, DT, i === 0, true, DT);
    }
    assert.equal(s.phase, "dead", `${c.concept} s${c.seed} must reach dead phase`);
    const twistedIds = [];
    for (const p of s.offense) {
      if (p.pos !== "OL" || p.down > 0) continue;
      const pose = mot.pose(p, { state: s, snap: false, replay: false, playDt: 0 }, s.t);
      if (Math.abs(pose.chest) > 0.05) { twistedIds.push(p.id); enteredTwisted++; }
    }
    assert.ok(enteredTwisted > 0, `${c.concept} s${c.seed}: expected at least one twisted standing blocker at the whistle`);

    // Advance 60 dead frames (1.0 s) with play.t frozen (playDt=0) while render clock runs
    let tRender = s.t;
    for (let k = 0; k < 60; k++) {
      tRender += DT;
      const list = [...s.offense, ...s.defense].map((p) => ({
        p, x: p.x, y: p.y,
        pose: mot.pose(p, { state: s, snap: false, replay: false, playDt: 0 }, tRender),
      }));
      apart.update(list, 1.14, DT, false, true, DT);
    }
    for (const id of twistedIds) {
      const p = s.byId[id];
      const pose = mot.pose(p, { state: s, snap: false, replay: false, playDt: 0 }, tRender);
      const chest = pose.chest ?? 0;
      assert.ok(Math.abs(chest) <= 0.05, `${c.concept} s${c.seed}: ${id} stayed twisted at ${chest.toFixed(4)} rad after 1s dead`);
    }

    // Post-whistle pause (tRender held constant, dt=0) must freeze chest and apart positions
    const beforePause = [...s.offense, ...s.defense].map((p) => ({
      p, x: p.x, y: p.y,
      pose: mot.pose(p, { state: s, snap: false, replay: false, playDt: 0 }, tRender),
    }));
    apart.update(beforePause, 1.14, 0, false, true, 0);
    const snapPos = new Map(beforePause.map((it) => [it.p.id, [it.x, it.y, it.pose.chest]]));
    for (let k = 0; k < 20; k++) {
      const held = [...s.offense, ...s.defense].map((p) => ({
        p, x: p.x, y: p.y,
        pose: mot.pose(p, { state: s, snap: false, replay: false, playDt: 0 }, tRender),
      }));
      apart.update(held, 1.14, 0, false, true, 0);
      for (const it of held) {
        const w = snapPos.get(it.p.id);
        assert.equal(Math.hypot(it.x - w[0], it.y - w[1]), 0, `${c.concept} s${c.seed}: ${it.p.id} drifted during post-whistle pause`);
        assert.equal(it.pose.chest, w[2], `${c.concept} s${c.seed}: ${it.p.id} chest drifted during post-whistle pause`);
      }
    }
  }
});

test("searchAir guards clear high-scale pairs from third-party merges and slow-mo jolts obey apart rate caps", async () => {
  const m = await load();
  const { createMotion, createApart, stepPlayClock, aheadX, aheadY } = m.motion;
  const { bookSetup } = await js("sim/playbooks.js");
  const DT = m.engine.DT;

  const makeSnap = ({ book, formation, concept, coverage, personnel = "base", seed, protection }) => {
    const s = m.engine.createSnap({
      seed, knobs: m.knobs.KNOBS, los: 35, ballX: 26.67, dir: 1, down: 1, togo: 10,
      formation, concept, kill: concept, coverage, personnel, slide: -1,
      runCredibility: 0.4, runSide: 1, runKey: 0, weather: null, auto: true,
      book: bookSetup(book, { concept, name: concept }, formation),
      playClock: 14.5, motion: null, ...(protection ? { protection } : {}),
    });
    if (s.tell) {
      for (const d of s.defense) {
        if (d.show && d.truePre) {
          d.x = d.show.x + (d.truePre.x - d.show.x) * s.tell;
          d.y = d.show.y + (d.truePre.y - d.show.y) * s.tell;
        }
      }
    }
    return s;
  };

  // 1. mcvay/gunBunch/mesh/cover1/s8 at 1.75x (60 Hz & 12 Hz): o_LT:d_LDT stays clear (>= 0.5 * 1.75)
  for (const rate of [60, 12]) {
    const stride = Math.round(60 / rate);
    const dt = stride * DT;
    const s = makeSnap({ book: "mcvay", formation: "gunBunch", concept: "mesh", coverage: "cover1", seed: 8 });
    const mot = createMotion(), ap = createApart();
    const pc = { at: null, t: null, offense: null, tape: false, phase: null, rewound: false };
    let tick = 0, now = 1, thrown = false, minThird = Infinity;
    for (let f = 0; f < 420 && s.phase !== "dead"; f++) {
      for (let k = 0; k < stride && s.phase !== "dead"; k++) {
        if (tick === 0) m.engine.command(s, { type: "set" });
        if (tick === 66) {
          for (const d of s.defense) { d.vx = 0; d.vy = 0; }
          m.engine.command(s, { type: "snap" });
        }
        if (!thrown && s.phase === "live" && s.t >= 2.8 && s.reads.length) {
          m.engine.command(s, { type: "throw", id: s.reads[0].id, throwType: "bullet" });
          thrown = true;
        }
        m.engine.step(s, DT);
        tick++;
      }
      now += dt;
      const playDt = stepPlayClock(pc, { t: s.t, lead: 0, phase: s.phase, offense: s.offense, tape: false, cut: f === 0, first: f === 0, dt });
      const ctx = { state: s, lead: 0, playDt, huddle: false, fallers: new Set(), deadFor: 0, replay: false, snap: f === 0 };
      const list = [...s.offense, ...s.defense].map((p) => ({ p, pose: mot.pose(p, ctx, now), x: p.x, y: p.y }));
      ap.update(list, 1.75, dt, f === 0, s.phase !== "presnap", playDt);
      if (s.phase === "air") {
        const lt = list.find((it) => it.p.id === "o_LT");
        const ldt = list.find((it) => it.p.id === "d_LDT");
        minThird = Math.min(minThird, Math.hypot(lt.x - ldt.x, lt.y - ldt.y));
      }
    }
    const minOk = rate === 60 ? 0.55 : 0.7;
    assert.ok(minThird >= minOk, `mesh s8 1.75x ${rate}Hz collapsed o_LT:d_LDT to ${minThird.toFixed(3)} yd (expected >= ${minOk})`);
  }

  // 2. Slow-mo jolts stay <= 1.000x of apart rate caps on johnson_pa_crossers & yankee s6 at 0.5x and 0.2x
  const slowCases = [
    { name: "johnson_pa_crossers", book: "johnson", formation: "iPro", concept: "paCrossers", coverage: "cover3", seed: 6, protection: "check", rId: "d_RDT", bId: "o_RG" },
    { name: "yankee_s6", book: "shanahan", formation: "iPro", concept: "yankee", coverage: "cover1", seed: 6, protection: "check", rId: "d_RDT", bId: "o_RG" },
  ];
  for (const sc of slowCases) {
    for (const speed of [0.5, 0.2]) {
      const s = makeSnap(sc);
      m.engine.command(s, { type: "snap" });
      const mot = createMotion(), ap = createApart();
      const pc = { at: null, t: null, offense: null, tape: false, phase: null, rewound: false };
      let now = 10, acc = 0, first = true, winT = null, prevR = null, prevB = null;
      let maxRRate = 0, maxBRate = 0;
      for (let f = 0; f < 2400 && s.phase !== "dead"; f++) {
        acc += DT * speed;
        while (acc >= DT - 1e-12) {
          m.engine.step(s, DT);
          acc = Math.max(0, acc - DT);
          if (s.phase === "dead") { acc = 0; break; }
        }
        if (s.phase === "dead" || (winT !== null && s.t > winT + 1.2)) break;
        if (winT === null && s.byId[sc.rId]?.rush?.phase === "free") winT = s.t;
        const lead = Math.min(Math.max(acc, 0), 0.05);
        const dt = first ? 0 : DT;
        const playDt = stepPlayClock(pc, { t: s.t, lead, phase: s.phase, offense: s.offense, tape: false, cut: first, first, dt });
        const ctx = { state: s, lead, playDt, huddle: false, fallers: new Set(), deadFor: 0, replay: false, snap: first };
        const list = [...s.offense, ...s.defense].map((p) => ({ p, pose: mot.pose(p, ctx, now), x: aheadX(p, lead), y: aheadY(p, lead) }));
        ap.update(list, 1.14, dt, first, true, playDt);
        const rIt = list.find((it) => it.p.id === sc.rId);
        const bIt = list.find((it) => it.p.id === sc.bId);
        const ro = [rIt.x - rIt.ox, rIt.y - rIt.oy];
        const bo = [bIt.x - bIt.ox, bIt.y - bIt.oy];
        if (prevR && winT !== null && playDt > 1e-6) {
          maxRRate = Math.max(maxRRate, Math.hypot(ro[0] - prevR[0], ro[1] - prevR[1]) / (3.2 * playDt));
          maxBRate = Math.max(maxBRate, Math.hypot(bo[0] - prevB[0], bo[1] - prevB[1]) / (3.2 * 1.3 * playDt));
        }
        prevR = ro;
        prevB = bo;
        now += DT;
        first = false;
      }
      assert.ok(winT !== null, `${sc.name} ${speed}x did not trigger rusher win`);
      assert.ok(maxRRate <= 1.001, `${sc.name} ${speed}x rusher rate ${maxRRate.toFixed(3)}x exceeded 1.000x`);
      assert.ok(maxBRate <= 1.001, `${sc.name} ${speed}x blocker rate ${maxBRate.toFixed(3)}x exceeded 1.000x`);
    }
  }
});

// Phone-portrait (scale > 1.25) forward-reach cap in captured.js: keep height
// and build intact, preserve laptop sizes (1.00 / 1.14 / 1.25) identically,
// clear opening-snap OL-DL trunk overlap, and keep blocker hands on target.
test("phone-size forward reach in captured.js holds trench lean to 1.25x while keeping height, build, laptop parity, and blocker hands", async () => {
  const m = await load();
  const lib = m.captured.parseClips(bytes("mocap.bin"));
  const { createMotion, createApart, createBefore, createCatchEase, createMeshEase, stepPlayClock } = m.motion;
  const { bookSetup } = await js("sim/playbooks.js");
  const { unpack } = await js("app/first-snaps.js");
  const { snapSetup: gameSnapSetup } = await js("sim/game.js");
  const DT = m.engine.DT;

  const segSeg3 = (a0, a1, b0, b1) => {
    const u = [a1[0] - a0[0], a1[1] - a0[1], a1[2] - a0[2]];
    const v = [b1[0] - b0[0], b1[1] - b0[1], b1[2] - b0[2]];
    const w = [a0[0] - b0[0], a0[1] - b0[1], a0[2] - b0[2]];
    const a = u[0] * u[0] + u[1] * u[1] + u[2] * u[2];
    const b = u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
    const c = v[0] * v[0] + v[1] * v[1] + v[2] * v[2];
    const d = u[0] * w[0] + u[1] * w[1] + u[2] * w[2];
    const e = v[0] * w[0] + v[1] * w[1] + v[2] * w[2];
    const D = a * c - b * b;
    let sN, sD = D, tN, tD = D;
    if (D < 1e-8) { sN = 0; sD = 1; tN = e; tD = c; }
    else {
      sN = b * e - c * d; tN = a * e - b * d;
      if (sN < 0) { sN = 0; tN = e; tD = c; } else if (sN > sD) { sN = sD; tN = e + b; tD = c; }
    }
    if (tN < 0) { tN = 0; if (-d < 0) sN = 0; else if (-d > a) sN = sD; else { sN = -d; sD = a; } }
    else if (tN > tD) { tN = tD; if (-d + b < 0) sN = 0; else if (-d + b > a) sN = sD; else { sN = -d + b; sD = a; } }
    const sc = Math.abs(sN) < 1e-8 ? 0 : sN / sD;
    const tc = Math.abs(tN) < 1e-8 ? 0 : tN / tD;
    return Math.hypot(w[0] + sc * u[0] - tc * v[0], w[1] + sc * u[1] - tc * v[1], w[2] + sc * u[2] - tc * v[2]);
  };
  const ptSeg3 = (pt, a, b) => {
    const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
    const l2 = dx * dx + dy * dy + dz * dz;
    const t = l2 > 1e-9 ? Math.max(0, Math.min(1, ((pt[0] - a[0]) * dx + (pt[1] - a[1]) * dy + (pt[2] - a[2]) * dz) / l2)) : 0;
    return Math.hypot(pt[0] - a[0] - dx * t, pt[1] - a[1] - dy * t, pt[2] - a[2] - dz * t);
  };

  // 1. Pre-snap stances: three-point stances stay identical to un-capped geometry
  //    at every scale (down hand on turf, center hand on ball, centerSpot unchanged),
  //    two-point stances hold forward reach to 1.25 at 1.75 while keeping height & build,
  //    and 1.25 -> 1.30 moves smoothly (<= 0.02 yd beyond size ratio, <= 2 deg pitch).
  const snapFile = path.join(__dirname, "fixtures", "first-snaps", "2026-12-28.json");
  const dailyDay = unpack(JSON.parse(fs.readFileSync(snapFile, "utf8")).books.shanahan);
  const dailySetup = gameSnapSetup({ options: { playbook: "shanahan" }, knobs: m.knobs.KNOBS }, dailyDay.scenarios[0]);
  const sPre = m.engine.createSnap(dailySetup);
  m.engine.command(sPre, { type: "set" });
  m.engine.step(sPre, DT);
  const preCtx = { state: sPre, lead: 0, playDt: DT, huddle: false, fallers: new Set(), deadFor: 0, replay: false, snap: true };
  const byScale = new Map();
  for (const scale of [1.0, 1.14, 1.25, 1.3, 1.75]) {
    const mot = createMotion();
    const cap = m.captured.createCaptured(lib);
    const map = new Map();
    for (const p of [...sPre.offense, ...sPre.defense]) {
      const b = m.rig.buildOf(p);
      const pose = mot.pose(p, preCtx, 1, null, null);
      const J = cap.joints({ p, uni: p.side === "O" ? "SF" : "KC", build: b, pose, x: p.x, y: p.y }, preCtx, 1, scale);
      map.set(p.id, { p, b, pose, J });
    }
    byScale.set(scale, map);
  }
  const fwdProj = (rec) => {
    const fa = rec.pose.face ?? rec.p.facing;
    return (rec.J.chest[0] - rec.J.pelvis[0]) * Math.cos(fa) + (rec.J.chest[1] - rec.J.pelvis[1]) * Math.sin(fa);
  };
  const pitchDeg = (rec) => Math.atan2(fwdProj(rec), rec.J.chest[2] - rec.J.pelvis[2]) * (180 / Math.PI);
  for (const id of ["o_C", "o_LG", "o_LT", "d_LDT", "d_RDT", "d_LE"]) {
    const r100 = byScale.get(1.0).get(id);
    const r114 = byScale.get(1.14).get(id);
    const r125 = byScale.get(1.25).get(id);
    const r130 = byScale.get(1.3).get(id);
    const r175 = byScale.get(1.75).get(id);
    assert.ok(Math.abs(fwdProj(r114) / r114.J.k - fwdProj(r100) / r100.J.k) < 1e-12, `${id}: 1.14 normalized forward reach drifted`);
    assert.ok(Math.abs(fwdProj(r125) / r125.J.k - fwdProj(r100) / r100.J.k) < 1e-12, `${id}: 1.25 normalized forward reach drifted`);
    assert.ok(Math.abs(pitchDeg(r130) - pitchDeg(r125)) <= 2, `${id}: 1.25->1.30 pitch jumped ${Math.abs(pitchDeg(r130) - pitchDeg(r125)).toFixed(2)} deg`);
    const ratio = 1.3 / 1.25;
    for (const ptKey of ["pelvis", "chest", "neck", "head"]) {
      const a = r125.J[ptKey], b = r130.J[ptKey];
      const d = Math.hypot(b[0] - (r125.p.x + (a[0] - r125.p.x) * ratio), b[1] - (r125.p.y + (a[1] - r125.p.y) * ratio), b[2] - a[2] * ratio);
      assert.ok(d <= 0.02, `${id} ${ptKey}: 1.25->1.30 moved ${d.toFixed(4)} yd beyond size ratio`);
    }
    assert.ok(Math.abs(r175.J.k - 1.75 * r175.b.h) < 1e-12, `${id}: 1.75 height/scale k altered`);
    const torsoLen = Math.hypot(r175.J.chest[0] - r175.J.pelvis[0], r175.J.chest[1] - r175.J.pelvis[1], r175.J.chest[2] - r175.J.pelvis[2]);
    assert.ok(Math.abs(torsoLen - m.rig.DIM.torso * r175.J.k) < 1e-5, `${id}: 1.75 torso bone length distorted`);
    if (r100.pose.kind === "three") {
      assert.ok(Math.abs(fwdProj(r175) / r175.J.k - fwdProj(r100) / r100.J.k) < 1e-12, `${id}: three-point stance altered at 1.75`);
      const minZ100 = Math.min(r100.J.arms[0].hand[2], r100.J.arms[1].hand[2]);
      const minZ175 = Math.min(r175.J.arms[0].hand[2], r175.J.arms[1].hand[2]);
      assert.ok(Math.abs(minZ175 / r175.J.k - minZ100 / r100.J.k) < 1e-12, `${id}: three-point down hand lifted off turf at 1.75`);
    } else {
      assert.ok(Math.abs(fwdProj(r175) - fwdProj(r125)) < 1e-5, `${id}: 1.75 forward torso reach (${fwdProj(r175).toFixed(4)}) did not match 1.25 (${fwdProj(r125).toFixed(4)})`);
    }
  }

  // Catch pose stays uncapped at 1.75x (exact proportional scaling vs 1.00x).
  {
    const recP = sPre.offense.find((p) => p.pos === "WR") || sPre.offense[0];
    const recB = m.rig.buildOf(recP);
    const catchPose = { ...m.rig.basePose(), kind: "catch", face: Math.PI / 2, pitch: 0.35, pelvisF: 0.08 };
    const jC100 = m.captured.createCaptured(lib).joints({ p: recP, uni: "SF", build: recB, pose: catchPose, x: recP.x, y: recP.y }, preCtx, 1, 1.0);
    const jC175 = m.captured.createCaptured(lib).joints({ p: recP, uni: "SF", build: recB, pose: catchPose, x: recP.x, y: recP.y }, preCtx, 1, 1.75);
    assert.ok(Math.abs((jC175.chest[1] - jC175.pelvis[1]) / jC175.k - (jC100.chest[1] - jC100.pelvis[1]) / jC100.k) < 1e-12, "catch pose should stay uncapped at 1.75x");
  }

  // 2. Opening 0.35 s after the snap at 1.75x: no OL-defender trunk overlap > 0.25 yd,
  //    smooth rise out of three-point stance with no pitch or hand pop, and engaged
  //    blockers still place hands on the defender they block.
  const cases = [
    { name: "daily:2026-12-28/shanahan", setup: dailySetup, snapAt: 12 },
    {
      name: "mcvay/tight13/leakShot/s6",
      setup: {
        seed: 6, knobs: m.knobs.KNOBS, los: 35, ballX: 26.67, dir: 1, down: 1, togo: 10,
        formation: "tight13", concept: "leakShot", kill: "leakShot", coverage: "cover3",
        personnel: "base", slide: -1, runCredibility: 0.4, runSide: 1, runKey: 0,
        weather: null, auto: true, motion: null, playClock: 14.5,
        book: bookSetup("mcvay", { concept: "leakShot", name: "leakShot" }, "tight13"),
      },
      snapAt: 66,
    },
    {
      name: "shanahan/iPro/wideZone/s4",
      setup: {
        seed: 4, knobs: m.knobs.KNOBS, los: 35, ballX: 26.67, dir: 1, down: 1, togo: 10,
        formation: "iPro", concept: "zoneRun", runType: "wideZone", kill: "stick", coverage: "cover3",
        personnel: "base", runSide: 1, runKey: 0, weather: null, auto: true, motion: null,
        book: bookSetup("shanahan", { concept: "zoneRun", type: "run", runType: "wideZone", name: "wideZone" }, "iPro"),
      },
      snapAt: 12,
    },
  ];
  let engHandPairs = 0;
  let engHandHits = 0;
  for (const c of cases) {
    const s = m.engine.createSnap(c.setup);
    const mot = createMotion(), ap = createApart(), bef = createBefore(), ce = createCatchEase(), me = createMeshEase();
    const cap = m.captured.createCaptured(lib);
    const pc = { at: null, t: null, offense: null, tape: false, phase: null, rewound: false };
    let now = 1, snapped = false, earlyMaxTr = 0, maxDpitch = 0, maxDhand = 0;
    const prev = new Map(), wasThree = new Set();
    for (let f = 0; f < 160 && s.phase !== "dead"; f++) {
      if (f === 0) m.engine.command(s, { type: "set" });
      if (!snapped && (f === c.snapAt || (c.snapAt === 12 && s.phase === "presnap" && m.engine.readyToSnap(s) && (!s.motion || s.motion.done)))) {
        if (c.snapAt === 66) for (const d of s.defense) { d.vx = 0; d.vy = 0; }
        m.engine.command(s, { type: "snap" });
        snapped = true;
      }
      m.engine.step(s, DT);
      now += DT;
      const cut = f === 0;
      const playDt = s.phase === "dead" ? DT : stepPlayClock(pc, { t: s.t, lead: 0, phase: s.phase, offense: s.offense, tape: false, cut, first: cut, dt: DT });
      const ctx = { state: s, lead: 0, playDt, huddle: false, fallers: new Set(), deadFor: 0, replay: false, snap: cut };
      bef.update(s, { now, cut, scale: 1.75, defense: "KC" });
      const eased = ce.update(s, { now, lead: 0, replay: false, deadFor: 0, cut: false });
      const meshed = me.update(s, now, false, false);
      const list = [];
      for (const p of [...s.offense, ...s.defense]) {
        const led = p.side === "D" ? bef.get(p.id) : null;
        const it = { p, uni: p.side === "O" ? "SF" : "KC", build: m.rig.buildOf(p), pose: mot.pose(p, ctx, now, null, led), x: p.x + (led ? led.dx : 0), y: p.y + (led ? led.dy : 0), v: null };
        if (eased && eased.id === p.id) { it.x += eased.dx; it.y += eased.dy; }
        if (meshed && meshed.id === p.id) { it.x += meshed.dx; it.y += meshed.dy; }
        list.push(it);
      }
      ap.update(list, 1.75, DT, cut, s.phase !== "presnap", playDt);
      for (const it of list) it.J = cap.joints(it, ctx, now, 1.75);
      cap.placeHands(list, ctx, now);
      for (const it of list) {
        if (s.phase === "presnap" && it.pose.kind === "three") wasThree.add(it.p.id);
        const pd = pitchDeg(it);
        const h0 = it.J.arms[0].hand, h1 = it.J.arms[1].hand;
        if (s.phase === "live" && s.t <= 0.35 + 1e-9 && wasThree.has(it.p.id) && prev.has(it.p.id)) {
          const pv = prev.get(it.p.id);
          maxDpitch = Math.max(maxDpitch, Math.abs(pd - pv.pd));
          maxDhand = Math.max(maxDhand, Math.hypot(h0[0] - pv.h0[0], h0[1] - pv.h0[1], h0[2] - pv.h0[2]), Math.hypot(h1[0] - pv.h1[0], h1[1] - pv.h1[1], h1[2] - pv.h1[2]));
        }
        prev.set(it.p.id, { pd, h0: [...h0], h1: [...h1] });
      }
      if (s.phase === "live" && s.t <= 0.35 + 1e-9) {
        for (let i = 0; i < list.length; i++) {
          const A = list[i];
          if (A.p.pos !== "OL" || A.p.down > 0) continue;
          for (let j = 0; j < list.length; j++) {
            const B = list[j];
            if (B.p.side !== "D" || B.p.down > 0) continue;
            const rA = 0.165 * A.build.d * A.J.k;
            const rB = 0.165 * B.build.d * B.J.k;
            const tr = Math.max(0, rA + rB - segSeg3(A.J.pelvis, A.J.chest, B.J.pelvis, B.J.chest));
            if (tr > earlyMaxTr) earlyMaxTr = tr;
          }
        }
      }
      if (s.phase === "live") {
        const byId = new Map(list.map((it) => [it.p.id, it]));
        for (const it of list) {
          const ht = it.pose.handTarget;
          if (!ht || (ht.role !== "block" && ht.role !== "runBlock") || (it.pose.rise !== undefined && it.pose.rise < 0.7)) continue;
          const B = byId.get(ht.id);
          if (!B || B.p.down > 0) continue;
          const eng = (B.p.rush && B.p.rush.blockerId === it.p.id && B.p.rush.phase === "engaged") || (it.p.block && it.p.block.rusherId === B.p.id && it.p.block.engaged);
          if (!eng) continue;
          const rTr = 0.15 * B.build.d * B.J.k, rSh = 0.13 * B.build.d * B.J.k, rH = 0.045 * it.J.k;
          const minGap = Math.min(...[0, 1].map((h) => {
            const pt = it.J.arms[h].hand;
            return Math.max(0, Math.min(ptSeg3(pt, B.J.pelvis, B.J.chest) - (rTr + rH), ptSeg3(pt, B.J.arms[0].sh, B.J.arms[1].sh) - (rSh + rH)));
          }));
          engHandPairs++;
          if (minGap <= 0.15) engHandHits++;
        }
      }
    }
    assert.ok(earlyMaxTr <= 0.25, `${c.name} at 1.75x had opening-snap OL-D trunk overlap ${earlyMaxTr.toFixed(3)} yd (> 0.25)`);
    assert.ok(maxDpitch <= 12, `${c.name} at 1.75x popped trunk pitch ${maxDpitch.toFixed(2)} deg in one frame rising from three-point stance`);
    assert.ok(maxDhand <= 0.3, `${c.name} at 1.75x popped a hand ${maxDhand.toFixed(3)} yd in one frame rising from three-point stance`);
  }
  assert.ok(engHandPairs > 100 && engHandHits / engHandPairs >= 0.85, `engaged blocker hand contact at 1.75x dropped to ${engHandHits}/${engHandPairs}`);
});

test("player asset loader: hanging player.bin or mocap.bin retries only the missing file, never auto-retries, and settles on slow arrival", async () => {
  const { scene } = await load();
  const deferred = () => {
    let resolve, reject;
    const promise = new Promise((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  };
  const flush = () => new Promise((r) => setTimeout(r, 15));

  // Case 1: mocap.bin arrives, player.bin hangs -> retry() aborts only player.bin and re-fetches only player.bin with cache: "no-store".
  const clipCalls = [];
  const modelCalls = [];
  const clipReq = deferred();
  const modelReq1 = deferred();
  const modelReq2 = deferred();
  let appliedClips = 0;
  let appliedModels = 0;
  const assets = scene.createPlayerAssets({
    fetchClips: (opts) => {
      clipCalls.push(opts);
      return clipReq.promise;
    },
    fetchModel: (opts) => {
      modelCalls.push(opts);
      return modelCalls.length === 1 ? modelReq1.promise : modelReq2.promise;
    },
    onClips: () => appliedClips++,
    onModel: () => appliedModels++,
    onError: () => {},
  });

  clipReq.resolve({ bytes: 1000 });
  await flush();
  assert.equal(clipCalls.length, 1);
  assert.equal(modelCalls.length, 1);
  assert.equal(appliedClips, 1);
  assert.equal(appliedModels, 0);
  assert.equal(assets.loading.ready, false);
  assert.equal(assets.loading.error, "");
  assert.equal(modelCalls[0].signal.aborted, false);

  // Waiting does not trigger any automatic retry.
  await flush();
  assert.equal(clipCalls.length, 1);
  assert.equal(modelCalls.length, 1);

  assets.retry();
  assert.equal(modelCalls[0].signal.aborted, true, "retry aborts the hung player.bin request");
  await flush();
  assert.equal(clipCalls.length, 1, "retry does not re-fetch mocap.bin once loaded");
  assert.equal(modelCalls.length, 2, "retry asks once more for missing player.bin");
  assert.equal(modelCalls[1].cache, "no-store");
  assert.equal(assets.loading.ready, false);

  // Late rejection from the aborted first attempt is ignored.
  modelReq1.reject(new Error("aborted"));
  await flush();
  assert.equal(assets.loading.ready, false);
  assert.equal(assets.loading.error, "");

  modelReq2.resolve({ bytes: 2500 });
  await flush();
  assert.equal(appliedModels, 1);
  assert.equal(assets.loading.ready, true);
  assert.equal(assets.loading.error, "");
  assert.equal(assets.loading.bytes, 3500);

  // Case 2: player.bin arrives, mocap.bin hangs -> slow arrival settles without retry, and a separate mocap hang retries only mocap.bin.
  const slowClips = deferred();
  const fastModel = deferred();
  let slowClipApplied = 0;
  const slowAssets = scene.createPlayerAssets({
    fetchClips: () => slowClips.promise,
    fetchModel: () => fastModel.promise,
    onClips: () => slowClipApplied++,
    onModel: () => {},
    onError: () => {},
  });
  fastModel.resolve({ bytes: 2000 });
  await flush();
  assert.equal(slowAssets.loading.ready, false);
  slowClips.resolve({ bytes: 800 });
  await flush();
  assert.equal(slowClipApplied, 1);
  assert.equal(slowAssets.loading.ready, true);
  assert.equal(slowAssets.loading.error, "");
  assert.equal(slowAssets.loading.bytes, 2800);

  const mocapCalls = [];
  const playerCalls = [];
  const m1 = deferred();
  const m2 = deferred();
  const p1 = deferred();
  const mocapHang = scene.createPlayerAssets({
    fetchClips: (opts) => {
      mocapCalls.push(opts);
      return mocapCalls.length === 1 ? m1.promise : m2.promise;
    },
    fetchModel: (opts) => {
      playerCalls.push(opts);
      return p1.promise;
    },
    onClips: () => {},
    onModel: () => {},
    onError: () => {},
  });
  p1.resolve({ bytes: 2000 });
  await flush();
  mocapHang.retry();
  await flush();
  assert.equal(playerCalls.length, 1, "retry does not re-fetch player.bin once loaded");
  assert.equal(mocapCalls.length, 2, "retry asks once more for missing mocap.bin");
  assert.equal(mocapCalls[0].signal.aborted, true);
  assert.equal(mocapCalls[1].cache, "no-store");
  m2.resolve({ bytes: 900 });
  await flush();
  assert.equal(mocapHang.loading.ready, true);
  assert.equal(mocapHang.loading.error, "");
});

test("player asset loader: 403, 500, and dropped-connection failures do not auto-retry and recover on manual retry", async () => {
  const { scene, skinned, captured } = await load();
  const flush = () => new Promise((r) => setTimeout(r, 15));

  // Verify loadModel and loadClips forward fetch opts and surface 403, 500, and dropped connections.
  const prevFetch = globalThis.fetch;
  try {
    const seen = [];
    globalThis.fetch = async (url, opts) => {
      seen.push({ url, opts });
      if (url.includes("403")) return { ok: false, status: 403 };
      if (url.includes("500")) return { ok: false, status: 500 };
      throw new TypeError("Failed to fetch");
    };
    const ctrl = new AbortController();
    await assert.rejects(() => skinned.loadModel("https://local/403/player.bin", { signal: ctrl.signal, cache: "no-store" }), /player model: 403/);
    await assert.rejects(() => captured.loadClips("https://local/500/mocap.bin", { signal: ctrl.signal, cache: "no-store" }), /motion clips: 500/);
    await assert.rejects(() => skinned.loadModel("https://local/drop/player.bin", { signal: ctrl.signal }), /Failed to fetch/);
    assert.equal(seen[0].opts.cache, "no-store");
    assert.equal(seen[0].opts.signal, ctrl.signal);
    assert.equal(seen[1].opts.cache, "no-store");
  } finally {
    globalThis.fetch = prevFetch;
  }

  // Test 403 -> 500 -> dropped connection -> 200 recovery with zero automatic retries and no re-fetch of loaded sibling.
  const clipCalls = [];
  const modelCalls = [];
  const failures = [
    new Error("player model: 403"),
    new Error("player model: 500"),
    new TypeError("Failed to fetch"),
  ];
  let appliedModels = 0;
  const assets = scene.createPlayerAssets({
    fetchClips: async (opts) => {
      clipCalls.push(opts);
      return { bytes: 1200 };
    },
    fetchModel: async (opts) => {
      modelCalls.push(opts);
      const err = failures.shift();
      if (err) throw err;
      return { bytes: 3400 };
    },
    onClips: () => {},
    onModel: () => appliedModels++,
    onError: () => {},
  });

  await flush();
  assert.equal(clipCalls.length, 1);
  assert.equal(modelCalls.length, 1);
  assert.equal(assets.loading.ready, true);
  assert.equal(assets.loading.error, "player model: 403");

  // Confirm no automatic retry loop runs while idle.
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(modelCalls.length, 1, "no automatic retry after 403");

  // Manual retry hits 500 -> single fetch, no auto-retry, sibling untouched.
  assets.retry();
  assert.equal(assets.loading.ready, false);
  assert.equal(assets.loading.error, "");
  await flush();
  assert.equal(clipCalls.length, 1);
  assert.equal(modelCalls.length, 2);
  assert.equal(modelCalls[1].cache, "no-store");
  assert.equal(assets.loading.ready, true);
  assert.equal(assets.loading.error, "player model: 500");

  // Manual retry hits dropped connection -> single fetch, no auto-retry.
  assets.retry();
  await flush();
  assert.equal(modelCalls.length, 3);
  assert.equal(assets.loading.ready, true);
  assert.equal(assets.loading.error, "Failed to fetch");

  // Manual retry succeeds -> clears error, applies model, never re-fetches clips.
  assets.retry();
  await flush();
  assert.equal(clipCalls.length, 1);
  assert.equal(modelCalls.length, 4);
  assert.equal(appliedModels, 1);
  assert.equal(assets.loading.ready, true);
  assert.equal(assets.loading.error, "");
  assert.equal(assets.loading.bytes, 4600);
});

test("animation keeps the play's clock: a held frame holds every player, and the throw moves between simulation steps", async () => {
  const m = await load();
  const lib = m.captured.parseClips(bytes("mocap.bin"));
  const { createMotion, stepPlayClock } = m.motion;
  const DT = m.engine.DT;
  const state = m.engine.createSnap(snapSetup(m));
  const motion = createMotion();
  const captured = m.captured.createCaptured(lib);
  const pc = { at: null, t: null, offense: null, tape: false, phase: null, rewound: false };
  let now = 0;
  let first = true;
  const frame = (lead = 0) => {
    now += DT;
    const playDt = stepPlayClock(pc, { t: state.t, lead, phase: state.phase, offense: state.offense, cut: first, first, dt: DT });
    const ctx = { state, lead, playDt, snap: first };
    first = false;
    const list = [...state.offense, ...state.defense].map((p) => ({ p, pose: motion.pose(p, ctx, now), x: m.motion.aheadX(p, lead), y: m.motion.aheadY(p, lead) }));
    for (const it of list) it.J = captured.joints(it, ctx, now, 1);
    captured.placeHands(list, ctx, now);
    return list;
  };
  const pts = (list) => list.flatMap(({ J }) => [J.pelvis, J.head, ...J.arms.map((a) => a.hand), ...J.legs.map((l) => l.ankle)].map((v) => [...v]));
  frame();
  m.engine.command(state, { type: "snap" });
  for (let i = 0; i < 40; i++) {
    m.engine.step(state);
    frame();
  }
  const a = pts(frame());
  let b = a;
  for (let i = 0; i < 20; i++) b = pts(frame());
  const drift = Math.max(...a.map((v, i) => dist(v, b[i])));
  assert.ok(drift < 0.02, `a joint drifts ${drift.toFixed(3)} yd on a held frame`);
  m.engine.command(state, { type: "throw", id: state.reads[0].id, throwType: "bullet" });
  for (let i = 0; i < 120 && !(state.throwInfo && state.t - state.throwInfo.t > 0.15); i++) {
    m.engine.step(state);
    frame();
  }
  assert.equal(state.phase, "air");
  const hand = (list) => [...list.find((it) => it.p === state.qb).J.arms[1].hand];
  m.engine.step(state);
  const h0 = hand(frame(0));
  const h1 = hand(frame(DT / 2));
  assert.ok(dist(h0, h1) > 0.01, `between steps the throwing hand moves ${dist(h0, h1).toFixed(3)} yd`);
  // A tape holding after the whistle holds them too.
  const after = (holding) => ({ state: m.motion.momentOf(state, { step: 200, fraction: 0, phase: "dead", holding }), replay: true, playDt: DT });
  assert.equal(m.motion.animDt(after(true), DT), 0);
  assert.equal(m.motion.animDt(after(false), DT), DT);
});

test("a caught ball settles from the end of its flight into the hands, and a defender's backpedal keeps its planted foot down", async () => {
  const m = await load();
  const lib = m.captured.parseClips(bytes("mocap.bin"));
  const { createBall } = await js("gameday/ball.js");
  const seed = seedFor(m, snapSetup(m), 42, (s) => throwAt(m, s, 1.5), (s) => !!s.catchFrom && s.result.kind === "complete" && s.t - s.catchFrom.t > 0.5);
  const state = m.engine.createSnap({ ...snapSetup(m), seed });
  const was = globalThis.document;
  globalThis.document = { createElement: () => ({ getContext: () => ({ fillRect() {}, createRadialGradient: () => ({ addColorStop() {} }) }) }) };
  let ball;
  try {
    ball = createBall((o) => new m.three.MeshStandardMaterial(o));
  } finally {
    globalThis.document = was;
  }
  const cam = new m.three.PerspectiveCamera();
  cam.position.set(26, 10, 12);
  m.engine.command(state, { type: "snap" });
  let thrown = false;
  let prev = null;
  let atCatch = null;
  let size0 = 0;
  for (let i = 0; i < 600 && state.phase !== "dead"; i++) {
    if (!thrown && state.t >= 1.5) thrown = m.engine.command(state, { type: "throw", id: state.reads[0].id, throwType: "bullet" });
    m.engine.step(state);
    const who = m.motion.ballHolder(state);
    const held = [who.x + 0.3, who.y + 0.3, 1.2];
    const out = ball.update(state, held, 1.7, cam, who.facing, 0, 0, null, { qbHeld: who === state.qb });
    const at = [out.x, out.y, out.z];
    const size = ball.group.children[0].scale.x;
    if (state.ball.state === "carried") {
      if (!atCatch) {
        atCatch = at;
        assert.ok(dist(at, [state.ball.target.x, state.ball.target.y, at[2]]) < 0.05, "the ball starts from where its flight ended");
        assert.ok(Math.abs(size - size0) < 1e-6, "its size does not jump at the catch");
      } else if (state.t - state.catchFrom.t > 0.35) {
        assert.ok(dist(at, held) < 1e-6, "settled, it is in his hands");
        break;
      } else assert.ok(dist(at, prev) < 0.35, `settling, the ball moves ${dist(at, prev).toFixed(2)} yd in a frame`);
    }
    prev = at;
    size0 = size;
  }
  assert.ok(atCatch);
  // Two hands to one: halfway, the ball is halfway.
  const J = { arms: [{ hand: [0, 0, 1] }, { hand: [1, 0, 1] }] };
  assert.ok(Math.abs(m.rig.ballInHands(J, { tuck: 0.5 })[0] - 0.75) < 1e-9);

  const s2 = m.engine.createSnap({ ...snapSetup(m), seed: 3, auto: true });
  m.engine.command(s2, { type: "snap" });
  m.engine.step(s2);
  const p = s2.byId.d_FS;
  const motion = m.motion.createMotion();
  const captured = m.captured.createCaptured(lib);
  [p.x, p.y, p.facing, p.down] = [26, 60, -Math.PI / 2, 0];
  let last = null;
  let slid = 0;
  let n = 0;
  for (let i = 0; i < 180; i++) {
    [p.vx, p.vy] = [0.8, 2.6];
    p.x += p.vx / 60;
    p.y += p.vy / 60;
    const ctx = { state: s2, snap: i === 0 };
    const pose = { ...motion.pose(p, ctx, i / 60), face: -Math.PI / 2 };
    const feet = captured.joints({ p, pose, x: p.x, y: p.y }, ctx, i / 60, 1).legs.map((l) => l.ankle);
    if (i > 60)
    for (const k of [0, 1])
      if (feet[k][2] < 0.1 && last[k][2] < 0.1) {
        slid += Math.hypot(feet[k][0] - last[k][0], feet[k][1] - last[k][1]) * 60;
        n++;
      }
    last = feet;
  }
  assert.ok(n > 40 && slid / n < 0.3, `pedalling at an angle, the planted foot slides ${(slid / n).toFixed(2)} yd/s over ${n} frames`);
});

test("a catch that ends at the whistle: the receiver's hands and the ball ease out of the reach, going down, scoring or missing it", async () => {
  const m = await load();
  const lib = m.captured.parseClips(bytes("mocap.bin"));
  const seed = seedFor(m, snapSetup(m), 42, (s) => throwAt(m, s, 1.5), (s) => !!s.catchFrom && s.result.kind === "complete" && !s.result.td);
  for (const how of ["tackled", "touchdown", "missed"]) {
    const state = m.engine.createSnap({ ...snapSetup(m), seed });
    const motion = m.motion.createMotion();
    const captured = m.captured.createCaptured(lib);
    const p = state.byId[state.reads[0].id];
    let now = 0;
    let was = null;
    let moved = null;
    let worst = 0;
    const made = new Set();
    const off = [0, 0];
    const frame = (ctx, counts) => {
      const pose = motion.pose(p, ctx, now);
      const J = captured.joints({ p, pose, x: p.x + off[0], y: p.y + off[1] }, ctx, now, 1);
      if (J.release) {
        off[0] += J.release[0];
        off[1] += J.release[1];
      }
      now += 1 / 60;
      const pts = [J.arms[0].hand, J.arms[1].hand, m.rig.ballInHands(J, pose)].map((q) => q.map((v, n) => v - J.pelvis[n]));
      if (was) {
        const v = pts.map((q, i) => q.map((c, n) => c - was[i][n]));
        if (counts && moved) for (let i = 0; i < (how === "missed" ? 2 : 3); i++) worst = Math.max(worst, dist(v[i], moved[i]));
        moved = v;
      }
      was = pts;
      if (counts) made.add(captured.made(p.id));
    };
    frame({ state, snap: true });
    m.engine.command(state, { type: "snap" });
    let thrown = false;
    for (let i = 0; i < 600; i++) {
      if (!thrown && state.t >= 1.5) thrown = m.engine.command(state, { type: "throw", id: p.id, throwType: "bullet" });
      m.engine.step(state);
      const b = state.ball;
      if (how === "missed" ? b.state === "air" && b.T - (state.t - b.releaseT) < 0.03 : !!state.catchFrom) break;
      frame({ state });
    }
    state.phase = "dead";
    if (how === "missed") {
      state.ball = { ...state.ball, state: "dead" };
      state.result = { kind: "incomplete", why: "dropped" };
    } else state.result = how === "touchdown" ? { kind: "complete", td: true, yards: 10 } : { kind: "complete", yards: 10 };
    const fallers = new Set(how === "tackled" ? [p.id] : []);
    for (let i = 0; i < 360; i++) frame({ state, fallers, deadFor: i / 60 }, true);
    if (how === "tackled") assert.ok(made.has("fall") || made.has("fallBack"), `${how}: he goes down (${[...made]})`);
    assert.ok(!captured.made(p.id).endsWith(":catch"), `${how}: he is still reaching six seconds on`);
    assert.ok(worst < 0.25, `${how}: a hand or the ball pops ${worst.toFixed(2)} yd after the whistle`);
  }
});

test("a sliver of a step on the play's clock does not throw a crossfade, and slow motion keeps the speed it carries", async () => {
  const m = await load();
  const lib = m.captured.parseClips(bytes("mocap.bin"));
  const DT = m.engine.DT;
  // The same snap, its first live frame a sliver or a little way in.
  const snapped = (lead) => {
    const state = m.engine.createSnap(snapSetup(m));
    const motion = m.motion.createMotion();
    const captured = m.captured.createCaptured(lib);
    const pc = { at: null, t: null, offense: null, tape: false, phase: null, rewound: false };
    const men = state.offense.filter((p) => p.pos === "WR" || p.pos === "RB");
    const rows = [];
    let now = 0;
    const frame = (l) => {
      const first = now === 0;
      now += DT;
      const playDt = m.motion.stepPlayClock(pc, { t: state.t, lead: l, phase: state.phase, offense: state.offense, cut: first, first, dt: DT });
      const ctx = { state, lead: l, playDt, snap: first };
      rows.push(men.flatMap((p) => {
        const J = captured.joints({ p, pose: motion.pose(p, ctx, now), x: m.motion.aheadX(p, l), y: m.motion.aheadY(p, l) }, ctx, now, 1);
        return [[...J.pelvis], [...J.head]];
      }));
    };
    for (let i = 0; i < 20; i++) frame(0);
    m.engine.command(state, { type: "snap" });
    assert.equal(state.phase, "live");
    frame(lead);
    for (let i = 0; i < 15; i++) {
      m.engine.step(state);
      frame(lead);
    }
    return rows;
  };
  const apart = (a, b) => Math.max(...a.map((v, i) => dist(v, b[i])));
  const [sliver, usual] = [snapped(1e-9), snapped(0.002)];
  const off = Math.max(...sliver.map((row, i) => apart(row, usual[i])));
  assert.ok(off < 0.05, `after a sliver of a first step a player is ${off.toFixed(2)} yd from where he should be`);

  // At a fifth of full speed on a 144 Hz screen, a defender reverses.
  const h = 0.2 / 144;
  const cut = 400;
  const reversed = (steps = {}) => {
    const state = m.engine.createSnap({ ...snapSetup(m), seed: 3, auto: true });
    m.engine.command(state, { type: "snap" });
    m.engine.step(state);
    const p = state.byId.d_FS;
    const motion = m.motion.createMotion();
    const captured = m.captured.createCaptured(lib);
    [p.x, p.y, p.facing, p.down] = [26, 60, -Math.PI / 2, 0];
    const made = [];
    let pts;
    for (let i = 0; i <= cut + 30; i++) {
      [p.vx, p.vy] = [0, i < cut ? -6 : 3];
      const playDt = steps[i] ?? h;
      p.y += p.vy * playDt;
      const ctx = { state, snap: i === 0, playDt };
      const pose = { ...motion.pose(p, ctx, i / 144), face: -Math.PI / 2 };
      const J = captured.joints({ p, pose, x: p.x, y: p.y }, ctx, i / 144, 1);
      made[i] = captured.made(p.id);
      pts = [J.pelvis, J.head, J.arms[0].hand, J.arms[1].hand, J.legs[0].knee, J.legs[1].knee].map((v) => [v[0] - p.x, v[1] - p.y, v[2]]);
    }
    assert.notEqual(made[cut], made[cut - 1], "reversing changes his stride");
    return pts;
  };
  const even = reversed();
  // (A crossfade begun on a held frame carries no speed.)
  const carried = apart(even, reversed({ [cut]: 0 }));
  assert.ok(carried > 0.02, `in slow motion the crossfade carries ${carried.toFixed(3)} yd of his speed`);
  for (const at of [cut, cut - 1]) {
    const d = apart(even, reversed({ [at]: 1e-8 }));
    assert.ok(d < 0.02, `a sliver of a step ${cut - at} frames before a crossfade moves him ${d.toFixed(3)} yd`);
  }
});

test("engaged linemen fight: their feet chop, their hands work and their trunks rock, at 60 and 120 frames a second, and hold on a held frame", async () => {
  const m = await load();
  const lib = m.captured.parseClips(bytes("mocap.bin"));
  const DT = m.engine.DT;
  const play = (per) => {
    const state = m.engine.createSnap({ ...snapSetup(m), seed: 10, los: 35, formation: "gunTrips", concept: "mesh", coverage: "cover1", auto: true });
    const motion = m.motion.createMotion();
    const captured = m.captured.createCaptured(lib);
    const apart = m.motion.createApart();
    const pc = { at: null, t: null, offense: null, tape: false, phase: null, rewound: false };
    let now = 0, first = true;
    const frame = (lead = 0) => {
      const dt = DT / per;
      now += dt;
      const playDt = m.motion.stepPlayClock(pc, { t: state.t, lead, phase: state.phase, offense: state.offense, cut: first, first, dt });
      const ctx = { state, lead, playDt, snap: first };
      const list = [...state.offense, ...state.defense].map((p) => ({ p, pose: motion.pose(p, ctx, now), x: m.motion.aheadX(p, lead), y: m.motion.aheadY(p, lead) }));
      apart.update(list, 1, dt, first, state.phase !== "presnap");
      for (const it of list) it.J = captured.joints(it, ctx, now, 1);
      captured.placeHands(list, ctx, now);
      first = false;
      return list;
    };
    const next = (fn) => {
      for (let i = 1; i < per; i++) fn(frame((DT * i) / per));
      m.engine.step(state);
      fn(frame());
    };
    frame();
    m.engine.command(state, { type: "snap" });
    const seen = new Map();
    const sums = { O: { t: 0, hand: 0, up: 0 }, D: { t: 0, hand: 0, up: 0 } };
    const spread = { O: [], D: [] };
    let prev = new Map();
    const watch = (list) => {
      const nowM = new Map();
      for (const it of list) {
        const J = it.J;
        if (!it.pose.engaged || !["OL", "DL", "EDGE"].includes(it.p.pos)) { seen.delete(it.p.id); continue; }
        const c = Math.cos(it.pose.face), s = Math.sin(it.pose.face);
        const loc = (v) => [((v[0] - J.pelvis[0]) * c + (v[1] - J.pelvis[1]) * s), ((v[0] - J.pelvis[0]) * s - (v[1] - J.pelvis[1]) * c), v[2] - J.pelvis[2]];
        const cur = { hands: J.arms.map((A) => loc(A.hand)), chest: loc(J.chest), on: (prev.get(it.p.id) || { on: 0 }).on + DT / per, lift: (prev.get(it.p.id) || {}).lift || 0 };
        const diff = J.legs[0].ankle[2] - J.legs[1].ankle[2];
        if (Math.abs(diff) > 0.08) cur.lift = Math.sign(diff);
        nowM.set(it.p.id, cur);
        const was = prev.get(it.p.id);
        if (!was || cur.on < 0.7) continue;
        const S = sums[it.p.side];
        S.t += DT / per;
        S.hand += (dist(cur.hands[0], was.hands[0]) + dist(cur.hands[1], was.hands[1])) / 2;
        if (was.lift && cur.lift !== was.lift) S.up++;
        const run = seen.get(it.p.id) || [];
        run.push(cur.chest);
        seen.set(it.p.id, run);
        if (run.length >= Math.round((0.5 * per) / DT)) {
          const mean = [0, 1, 2].map((n) => run.reduce((a, q) => a + q[n], 0) / run.length);
          spread[it.p.side].push(Math.sqrt(run.reduce((a, q) => a + dist(q, mean) ** 2, 0) / run.length));
          seen.set(it.p.id, []);
        }
      }
      prev = nowM;
    };
    return { state, frame, next, watch, captured, sums, spread };
  };
  for (const per of [1, 2]) {
    const P = play(per);
    let held = false;
    while (P.state.phase === "live" && P.state.t < 3.2) {
      P.next(P.watch);
      if (!held && P.state.t > 1.8) {
        held = true;
        const fighting = P.state.offense.concat(P.state.defense).filter((p) => P.captured.surge(p.id) !== 0);
        assert.ok(fighting.length >= 4, `expected pairs fighting 1.8 s in, got ${fighting.length}`);
        const pts = (list) => list.filter((it) => fighting.includes(it.p)).flatMap(({ J }) => [J.chest, J.head, ...J.arms.map((a) => a.hand), ...J.legs.map((l) => l.knee), ...J.legs.map((l) => l.ankle)].map((v) => [...v]));
        const a = pts(P.frame());
        let b = a;
        for (let i = 0; i < 15; i++) b = pts(P.frame());
        const drift = Math.max(...a.map((v, i) => dist(v, b[i])));
        assert.ok(drift < 0.02, `a fighting lineman's joint drifts ${drift.toFixed(3)} yd on a held frame`);
      }
    }
    for (const side of ["O", "D"]) {
      const S = P.sums[side], sp = P.spread[side];
      const tag = `${side === "O" ? "blockers" : "rushers"} at ${(per / DT).toFixed(0)} frames a second`;
      assert.ok(S.t > 2 && sp.length >= 3, `${tag}: expected long engagements, got ${S.t.toFixed(1)} s`);
      const chest = sp.reduce((a, b) => a + b, 0) / sp.length;
      assert.ok(S.hand / S.t > 0.68, `${tag}: hands move ${(S.hand / S.t).toFixed(2)} yd/s`);
      assert.ok(S.up / S.t > 1.8, `${tag}: feet take turns ${(S.up / S.t).toFixed(1)} times a second`);
      assert.ok(chest > 0.009, `${tag}: chests rock ${chest.toFixed(3)} yd`);
    }
    // Let go once the play is over.
    for (let i = 0; i < 900 && P.state.phase !== "dead"; i++) P.next(() => {});
    for (let i = 0; i < 40; i++) P.next(() => {});
    for (const p of P.state.offense.concat(P.state.defense)) assert.equal(P.captured.surge(p.id), 0, `${p.id} still fights after the whistle`);
  }
});

test("on play action linemen fight in bursts on a stance no wider than their legs, a fall mid-fight starts from the legs drawn, and a sought replay frame keeps the fight", async () => {
  const m = await load();
  const F = await js("gameday/player-fight.js");
  const lib = m.captured.parseClips(bytes("mocap.bin"));
  const DT = m.engine.DT;
  let kneeT = 0, allT = 0;
  const { unpack } = await js("app/first-snaps.js");
  const game = await js("sim/game.js");
  // (The play on which a sacker's legs once snapped, and one with crowded legs.)
  for (const [date, book, scale] of [["2027-01-10", "mcvay", 1.14], ["2027-01-09", "mcvay", 1]]) {
    const file = path.join(__dirname, "fixtures", "first-snaps", `${date}.json`);
    const day = unpack(JSON.parse(fs.readFileSync(file, "utf8")).books[book]);
    const concept = `${date} ${book}`;
    const state = m.engine.createSnap(game.snapSetup(game.createGame("daily", m.knobs.KNOBS, { dateKey: date, playbook: book, terminology: "book", prebuilt: { scenarios: [day.scenarios[0]], weather: day.weather } }), day.scenarios[0]));
    assert.ok(/^PA/.test(state.drop.name), `${concept} is play action`);
    const motion = m.motion.createMotion(), captured = m.captured.createCaptured(lib), apart = m.motion.createApart();
    let now = 1, snap = true;
    const frame = () => {
      now += DT;
      const ctx = { state, lead: 0, playDt: DT, snap, fallers: null, deadFor: 0, replay: false };
      const list = [...state.offense, ...state.defense].map((p) => ({ p, pose: motion.pose(p, ctx, now, null), x: p.x, y: p.y }));
      apart.update(list, scale, DT, snap, state.phase !== "presnap");
      for (const it of list) it.J = captured.joints(it, ctx, now, scale);
      captured.placeHands(list, ctx, now);
      snap = false;
      return list;
    };
    state.playClock = 20;
    m.engine.command(state, { type: "set" });
    for (let i = 0; i < 600 && (i < 10 || !m.engine.readyToSnap(state)); i++) {
      m.engine.step(state);
      frame();
    }
    for (let i = 0; i < state.snapCount; i++) m.engine.command(state, { type: "hut" });
    if (state.phase === "presnap") m.engine.command(state, { type: "snap" });
    const on = new Map(), lift = new Map();
    let t = 0, wide = 0, knees = 0, steps = 0, list, last = null;
    const legs = (J) => J.legs.flatMap((L) => [[...L.knee], [...L.ankle]]);
    while (state.phase === "live" && (state.t < 3.2 || (!last && state.t < 4.5))) {
      m.engine.step(state);
      list = frame();
      last = null;
      for (const it of list) {
        const id = it.p.id, J = it.J, k = J.k;
        if (!it.pose.engaged || !["OL", "DL", "EDGE"].includes(it.p.pos)) { on.delete(id); lift.delete(id); continue; }
        on.set(id, (on.get(id) || 0) + DT);
        if (on.get(id) < 0.5) continue;
        t += DT;
        const [a, b] = J.legs.map((L) => L.ankle);
        if (Math.hypot(a[0] - b[0], a[1] - b[1]) / k > 0.9) wide += DT;
        const up = (a[2] - b[2]) / k;
        if (Math.abs(up) > 0.06) { if (lift.has(id) && lift.get(id) !== Math.sign(up)) steps++; lift.set(id, Math.sign(up)); }
        for (const q of list) {
          if (q === it || Math.hypot(q.x - it.x, q.y - it.y) > 2.5) continue;
          if (J.legs.some((L) => q.J.legs.some((R) => Math.min(dist(L.knee, R.knee), dist(L.knee, R.ankle), dist(L.ankle, R.knee)) / k < 0.12))) knees += DT;
        }
        if (it.p.side === "D" && captured.fights(id) && (!last || Math.hypot(it.p.vx, it.p.vy) < Math.hypot(last.p.vx, last.p.vy))) last = it;
      }
    }
    const tag = `${concept} at ${scale}`;
    assert.ok(t > 2, `${tag}: expected engagements, got ${t.toFixed(1)} s`);
    assert.ok(wide / t < 0.01, `${tag}: feet over 0.9 yd apart ${(100 * wide / t).toFixed(1)}% of the time`);
    kneeT += knees; allT += t;
    assert.ok(steps / t > 1.5, `${tag}: ${(steps / t).toFixed(1)} steps a second`);

    // The same moment sought cold in a replay has the fight on it. (Asked of
    // `fights`: a fighting rusher's surge is 0 when the helmets are close.)
    assert.ok(last, `${tag}: no rusher fighting`);
    const cold = m.captured.createCaptured(lib);
    const again = (snapped) => {
      now += DT;
      const ctx = { state, lead: 0, playDt: 0, snap: snapped, replay: true };
      const men = list.map(({ p, pose, x, y }) => ({ p, pose, x, y, J: cold.joints({ p, pose, x, y }, ctx, now, scale) }));
      cold.placeHands(men, ctx, now);
      return men;
    };
    const sought = again(true).find((it) => it.p === last.p);
    assert.ok(cold.fights(last.p.id), `${tag}: no fight on a sought replay frame`);
    const held = again(false).find((it) => it.p === last.p);
    const drift = Math.max(dist(sought.J.chest, held.J.chest), ...legs(sought.J).map((v, i) => dist(v, legs(held.J)[i])));
    assert.ok(drift < 0.02, `${tag}: a sought frame drifts ${drift.toFixed(3)} yd`);

    // Sought forward by the clock alone, everyone takes up the fight, and
    // drops it again sought on past the whistle.
    const ahead = m.captured.createCaptured(lib), view = Object.create(state);
    const show = (at, phase, dt) => {
      view.t = at; view.phase = phase; now += DT;
      const ctx = { state: view, lead: 0, playDt: dt, snap: false, replay: true };
      for (const { p, pose, x, y } of list) ahead.joints({ p, pose, x, y }, ctx, now, scale);
      return list.filter((it) => ahead.fights(it.p.id)).length;
    };
    const coldly = list.filter((it) => cold.fights(it.p.id)).length;
    show(0.5, "live", DT);
    show(0.5 + DT, "live", DT);
    assert.equal(show(state.t, state.phase, 0.1), coldly, `${tag}: seeking forward leaves men out of the fight`);
    assert.equal(show(state.t + 0.5, "dead", 0.1), 0, `${tag}: seeking past the whistle keeps the fight`);

    // He goes down out of the fight.
    const before = legs(last.J), ctxDown = { state, lead: 0, playDt: DT, snap: false, fallers: new Set([last.p.id]), deadFor: 0, replay: false };
    const pose = { ...last.pose, kind: "down", role: "tackler", fall: 0, engaged: false, handTarget: null };
    const J = captured.joints({ p: last.p, pose, x: last.x, y: last.y }, ctxDown, now, scale);
    const jump = Math.max(...legs(J).map((v, i) => dist(v, before[i]))) / J.k;
    assert.ok(captured.down(last.p.id) && jump < 0.15, `${tag}: legs jump ${jump.toFixed(2)} yd as he goes down`);
  }

  assert.ok(kneeT / allT < 0.01, `knees overlap on play action ${(100 * kneeT / allT).toFixed(1)}% of the time`);

  // The module itself: a new deal each snap, shoves that land fast and let
  // go slowly, more driving for the man gaining ground.
  assert.notEqual(F.createFight("o_LT", "O", "1").seed, F.createFight("o_LT", "O", "2").seed);
  const run = (gain) => {
    const f = F.createFight("d_LE", "D", "7");
    const o = { engaged: true, man: "o_LT", idle: false, clock: 0, dt: DT, gap: 1.2, heads: 0.7, square: 1, ax: 1, ay: 0, gain, size: 1.14, stands: true };
    let sum = 0, rise = 0, fall = 0, prev = 0, lean = 0, shift = 0;
    for (let i = 0; i < 1200; i++) {
      o.clock += DT;
      const d = Math.abs(F.stepFight(f, o).trunk.pitch);
      lean = Math.max(lean, Math.abs(f.trunk.roll)); shift = Math.max(shift, Math.abs(f.trunk.shift));
      if (i > 120) { sum += f.trunk.pitch; rise = Math.max(rise, d - prev); fall = Math.max(fall, prev - d); }
      prev = d;
    }
    return { mean: sum / 1080, rise, fall, lean, shift };
  };
  const [up, lose] = [run(1.2), run(-1.2)];
  assert.ok(up.mean > lose.mean + 0.03, `lean ${up.mean.toFixed(3)} gaining ground, ${lose.mean.toFixed(3)} losing it`);
  assert.ok(up.lean <= 0.1 && up.shift > 0.1, `weight shifts ${up.shift.toFixed(2)} yd with ${up.lean.toFixed(2)} rad of lean`);
  assert.ok(lose.rise > lose.fall * 1.5, "a shove lands faster than it lets go");
  const g = F.createFight("o_RG", "O", "7");
  g.w = 1;
  let rest = 0, longest = 0, shortest = 9;
  for (let n = 0; n < 40 && rest < 5; ) {
    rest += DT;
    if (F.chopDue(g, rest)) { if (n) { longest = Math.max(longest, rest); shortest = Math.min(shortest, rest); } F.nextChop(g); rest = 0; n++; }
  }
  assert.ok(shortest < 0.1 && longest > 0.25 && longest < 0.6, `rests between steps run ${shortest.toFixed(2)} to ${longest.toFixed(2)} s`);
});
