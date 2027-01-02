"use strict";

// Reactions to collisions and missed tackles between solid bodies
// (qb/gfx/anim/layers/bump.js, layers/bump/), on staged snaps.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const qb = path.join(__dirname, "..", "qb");
const load = (file) => import(pathToFileURL(path.join(qb, file)).href);
const bytes = (file) => { const b = fs.readFileSync(path.join(qb, file)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };

const M = {};
let make;
test.before(async () => {
  const files = {
    core: "gfx/anim/core.js", cap: "js/gameday/captured.js", gltf: "gfx/anim/gltf.js", themes: "js/render/teams.js",
    lib: "gfx/anim/locomotion/library.js", plays: "../scripts/gfx-preview/plays.js",
    shape: "gfx/anim/layers/bump/shape.js", pass: "gfx/anim/layers/bump/pass.js", miss: "gfx/anim/layers/pursuit/miss.js", read: "gfx/anim/layers/pursuit/read.js",
  };
  await Promise.all(Object.entries(files).map(async ([k, f]) => (M[k] = await load(f))));
  const builds = M.core.describeBuilds({ receiver: await M.gltf.parseGlb(bytes("gfx/anim/assets/receiver_lod1.glb"), false) }, M.lib.parseLibrary(bytes("gfx/anim/locomotion/assets/locomotion.bin")));
  M.theme = M.themes.resolveTheme({ playbook: "reid", seedKey: "bump", kickoff: "day", weather: { kind: "clear" } });
  const clips = M.cap.parseClips(bytes("js/gameday/assets/mocap.bin"));
  make = (layers) => M.core.createCore({ clips, theme: M.theme, builds, layers, passer: false });
});

// Two receivers and a defender moved by hand, everyone else parked.
// `men` maps a, b, d to (t) => [x, y].
function stage({ men, bumps = [], swerves = [], misses = [], moves = [], carry = false, layers = ["bump"], fps = 60, extra = {}, solid = true, ahead = false }) {
  const P = M.plays.PLAYS.find((p) => p.id === "pass");
  const play = M.plays.createPlay(JSON.parse(fs.readFileSync(path.join(__dirname, `fixtures/first-snaps/${P.date}.json`), "utf8")), { ...P, pre: 0.05 });
  const s = play.state;
  for (let i = 0; i < 600 && (s.phase === "presnap" || s.t < 0.5); i++) play.tick();
  assert.notEqual(s.phase, "presnap");
  const t0 = s.t, all = [...s.offense, ...s.defense];
  all.forEach((p, i) => Object.assign(p, { x: 3 + (i % 11) * 1.5, y: 12 - Math.floor(i / 11) * 2, vx: 0, vy: 0, facing: Math.PI / 2, block: null, rush: null, route: null, routeKey: null, status: "idle", down: 0, trail: [], blockedUntil: 0, shedUntil: 0 }));
  const wr = s.offense.filter((p) => p.pos === "WR"), who = { a: wr[0], b: wr[1], d: s.defense.find((p) => p.pos === "CB") || s.defense[s.defense.length - 1] };
  Object.assign(s, { physics: 2, moves: [], misses: [], breakdowns: [], blocks: [], tackle: null, bumps: [], swerves: [], reaches: [], fights: [], ballTouch: null, throwInfo: null, catchFrom: null });
  if (solid) s.solid = 1; else delete s.solid;
  if (carry) {
    Object.assign(s, { phase: "yac", carrier: who.a.id, yacStart: t0 - 1 });
    Object.assign(s.ball, { state: "carried", holder: who.a.id });
  }
  const rec = (r) => {
    const o = { ...r, t0: r.t0 + t0, t1: r.t1 + t0 };
    for (const k of ["a", "b", "id", "of", "carrier", "on"]) if (who[r[k]]) o[k] = who[r[k]].id;
    if (r.at != null) o.at = r.at + t0;
    return o;
  };
  const R = { bumps: bumps.map(rec), swerves: swerves.map(rec), misses: misses.map(rec), moves: moves.map(rec) };
  const core = make(layers), dt = 1 / fps;
  let t = 0, now = 1, cut = true;
  const G = {
    core, s, who, t0,
    get t() { return t; },
    m: (k) => core.men.get(who[k].id),
    place(u) {
      t = u; s.t = t0 + u;
      for (const k in men) {
        const p = who[k], [x, y] = men[k](u), [x2, y2] = men[k](u + 0.01);
        Object.assign(p, { x: 26 + x, y: 40 + y, vx: (x2 - x) * 100, vy: (y2 - y) * 100 });
        if (Math.hypot(p.vx, p.vy) > 1) p.facing = Math.atan2(p.vy, p.vx);
        p.trail = p.trail.filter((e) => e.t < s.t); p.trail.push({ t: s.t, x: p.x, y: p.y, vx: p.vx, vy: p.vy });
      }
      if (carry) Object.assign(s.ball, { x: who.a.x, y: who.a.y, z: 1.2 });
      for (const k in R) s[k] = ahead ? R[k] : R[k].filter((r) => r.t0 <= s.t + 1e-9);
      const q = misses[0];
      who.d.down = q && u >= q.t0 && u < q.t1 ? q.t1 - u : 0;
    },
    frame(h = dt, more = {}) {
      now += h;
      core.update({ state: s, theme: M.theme, now, lead: 0, cut, ...extra, ...more });
      cut = false;
      assert.equal(core.layerErrors.length, 0, core.layerErrors[0] && String(core.layerErrors[0].err.stack));
      for (const k in men) { const m = G.m(k); if (m) assert.ok(m.fk.gp.every(Number.isFinite), "a sound pose"); }
    },
    until(end, each) { while (t < end - 1e-6) { G.place(t + dt); G.frame(); if (each) each(t); } return G; },
  };
  G.place(0); G.frame(0);
  return G;
}

// A joint in the world, in body yards.
function at(m, b) {
  const f = m.frame, g = m.fk.gp, c = Math.cos(f.face), s = Math.sin(f.face), x = g[b * 3], z = g[b * 3 + 2];
  return [f.x / f.k + z * c - x * s, f.y / f.k + z * s + x * c, g[b * 3 + 1]];
}
const gap = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
const run = (x, y, vx, vy) => (t) => [x + vx * t, y + vy * t];
const blow = (kind, force = 0.8, more = {}) => ({ a: "a", b: "d", t0: 0.8, t1: 0.95, kind, x: 26, y: 44, nx: 1, ny: 0, close: 6 * force, force, da: { vx: -2 * force, vy: 0 }, db: { vx: 4 * force, vy: 0 }, ...more });
const pair = { a: run(0, 0, 0, 5), d: run(0.8, 0, 0, 5) };

// How far each man's head is moved by the layer, and the worst jerk.
function compare(spec, end = 1.6) {
  const A = stage(spec), Z = stage({ ...spec, layers: [] }), out = { head: 0, hips: 0, jerk: 0, kinds: new Set() };
  const H = [];
  A.until(end, () => {
    Z.until(A.t);
    const m = A.m("d"), z = Z.m("d");
    if (m.bump && m.bump.on && m.bump.kind) out.kinds.add(m.bump.kind);
    out.head = Math.max(out.head, gap(at(m, 6), at(z, 6)));
    const p = at(m, 1), q = at(z, 1);
    out.hips = Math.max(out.hips, Math.hypot(p[0] - q[0], p[1] - q[1]));
    const h = at(m, 6), o = at(z, 6);
    H.push([h[0] - o[0], h[1] - o[1], h[2] - o[2]]);
    const n = H.length;
    if (n > 2) out.jerk = Math.max(out.jerk, Math.hypot(...[0, 1, 2].map((i) => H[n - 1][i] - 2 * H[n - 2][i] + H[n - 3][i])));
  });
  return out;
}

test("a harder blow moves a body further, and the one moved feels more", () => {
  const { strengthOf, beginHit, createHit, askHit, createAsk } = M.shape;
  assert.ok(strengthOf({ force: 0.6 }, { vx: 3, vy: 0 }, "bump") > strengthOf({ force: 0.2 }, { vx: 1, vy: 0 }, "bump"));
  assert.ok(strengthOf({ force: 0.4 }, { vx: 4, vy: 0 }, "bump") > strengthOf({ force: 0.4 }, { vx: 0.5, vy: 0 }, "bump"));
  const r = { ...blow("bump"), a: "a", b: "b" }, H = beginHit(createHit(), r, "b", Math.PI / 2, 1, true), A = createAsk();
  askHit(A, H, r.t0 + 0.13, false);
  assert.ok(A.lx > 0.15, "pushed away from the man who hit him");
  assert.ok(A.step > 0.05, "with a catching step");
  assert.equal(beginHit(createHit(), { ...r, kind: "pile" }, "b", 0, 1, false).kind, "shoved");
});

test("each kind of collision shows, smoothly and with the hips near home", () => {
  const seen = {};
  for (const kind of ["brush", "bump", "hit"]) {
    const o = (seen[kind] = compare({ men: pair, bumps: [blow(kind)] }));
    assert.ok(o.kinds.has(kind), kind);
    assert.ok(o.head > 0.04, `${kind} moves the head ${o.head}`);
    assert.ok(o.hips < 0.12, `${kind} moves the hips ${o.hips}`);
    assert.ok(o.jerk < 0.04, `${kind} jerks ${o.jerk}`);
  }
  assert.ok(seen.hit.head > seen.bump.head && seen.bump.head > seen.brush.head);
  // Two at once add only a little.
  const two = compare({ men: { ...pair, b: run(0.8, -0.8, 0, 5) }, bumps: [blow("hit"), blow("hit", 0.8, { a: "b", t0: 0.82 })] });
  assert.ok(two.jerk < 0.05 && two.head < seen.hit.head * 1.3, `two hits: ${two.head}, ${two.jerk}`);
});

test("a jam puts hands out and a pile drops the carrier's pads", () => {
  // They close until their bodies touch.
  const meet = (t) => Math.min(t, 0.9), face = { a: (t) => [0, 1.5 * meet(t)], d: (t) => [0, 2.4 - 0.5 * meet(t)] };
  const G = stage({ men: face, bumps: [blow("jam", 0.5, { nx: 0, ny: 1, t1: 1.1 })] });
  G.who.d.facing = -Math.PI / 2;
  let reach = 0;
  G.until(1.1, () => { const B = G.m("d").bump; if (B) reach = Math.max(reach, B.mem.a[0].w, B.mem.a[1].w); });
  assert.ok(reach > 0.5, `reach ${reach}`);

  const spec = { carry: true, men: { a: run(0, 0, 0, 5), b: run(0, 0.9, 0, 5) }, bumps: [blow("pile", 0.9, { b: "b", nx: 0, ny: 1, side: 1, da: { vx: 1, vy: -3 }, db: { vx: 0, vy: 2 } })] };
  const A = stage({ ...spec, layers: ["carry", "bump"] }), Z = stage({ ...spec, layers: ["carry"] });
  let drop = 0, moved = 0, shoved = false;
  A.until(1.5, () => {
    Z.until(A.t);
    drop = Math.max(drop, at(Z.m("a"), 1)[2] - at(A.m("a"), 1)[2]);
    moved = Math.max(moved, gap(at(Z.m("a"), 6), at(A.m("a"), 6)));
    shoved ||= !!(A.m("b").bump && A.m("b").bump.kind === "shoved");
  });
  assert.ok(drop > 0.05 && moved > 0.15 && shoved, `pile drops ${drop}, moves ${moved}`);
});

test("a swerve leans him a little, and nothing shows without solid bodies", () => {
  const o = compare({ men: pair, swerves: [{ id: "d", of: "a", t0: 0.6, t1: 1.2, side: -1, off: 0.8 }] });
  assert.ok(o.kinds.has("swerve") && o.head > 0.02 && o.head < 0.2, `swerve ${o.head}`);
  const off = compare({ men: pair, bumps: [blow("hit")], solid: false }, 1.2);
  assert.equal(off.head, 0);
  // A tackle has him to itself.
  const G = stage({ men: pair, bumps: [blow("hit")], carry: true });
  G.s.tackle = { t0: G.t0 + 0.5, t1: G.t0 + 2, fallT: G.t0 + 1.5, carrier: G.who.a.id, by: G.who.d.id, helpers: [] };
  G.until(1);
  assert.ok(!(G.m("a").bump && G.m("a").bump.on));
});

test("reactions hold still on a held frame, after a cut and at other rates", () => {
  for (const [fps, extra] of [[20, { scale: 1.75, ballScale: 1.5 }], [144, { scale: 1.14 }]]) {
    const G = stage({ men: pair, bumps: [blow("hit")], fps, extra, ahead: true });
    G.until(0.7);
    assert.ok(!(G.m("d").bump && G.m("d").bump.on), "nothing ahead of its time");
    G.until(1.05);
    const m = G.m("d"), was = m.fk.gp.slice(), lean = m.bump.A.lx;
    assert.ok(lean > 0.15, `lean ${lean}`);
    G.frame(0);
    assert.deepEqual(m.fk.gp, was, "a held frame holds");
    G.frame(0, { cut: true });
    const again = G.m("d");
    assert.ok(again.bump.on && Math.abs(again.bump.A.lx - lean) < 0.15, `after a cut ${again.bump.A.lx} against ${lean}`);
    G.until(2.8);
    assert.ok(!G.m("d").bump.on, "and it ends");
  }
});

// A carrier breaking past a defender coming the other way.
const ease = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const past = (kind, lead = 0.4) => ({
  carry: true, layers: ["carry", "pursuit", "bump"],
  men: { a: (t) => [1.0 * ease(0.8, 1.3, t), 6 * t], d: (t) => [0.1, 11 - 4 * Math.min(t, 1) - (t > 1 ? 4 * Math.min(t - 1, 0.5) - 4 * Math.min(t - 1, 0.5) ** 2 : 0)] },
  moves: [{ id: "a", kind, side: 1, t0: 1 - lead, t1: 1.35 }], misses: [{ id: "d", carrier: "a", kind, t0: 1, t1: 2 }],
});

test("a missed tackler always goes down, beside the carrier", () => {
  const { downStyle, timeMiss, grounded } = M.miss;
  for (const kind of ["juke", "cut", "spin", "stiff", ""]) for (let i = 0; i < 10; i++) assert.ok(grounded({ style: downStyle(kind, 1, i) }), kind);
  const X = { style: "sprawl", by: M.pass.createBy() };
  X.by.on = true; timeMiss(X, 1);
  assert.ok(X.fall <= 0.45 && X.end >= 1 && X.end <= 1.4);
  for (const style of ["sprawl", "trip", "drop"]) {
    X.style = style; timeMiss(X, 0.4);
    assert.ok(X.end - X.rise - X.fall > 0.1, `${style}: time to settle`);
  }

  const B = M.pass.createBy();
  M.pass.foreBy(B, 0.5, -1.5, 0, -4, 0, 6, 1);
  M.pass.aimBy(B, -1.2, -Math.PI / 2, 0.55, 0.9, 1, 0.2);
  assert.ok(Math.cos(B.dir) < 0.2, "he falls off the carrier's side");
  // Crowded from the start, his hips set off gently.
  let jerk = 0, was = [0, 0, 0, 0];
  for (let i = 0; i < 20; i++) {
    M.pass.keepBy(B, B.dir, i / 60, 0.3, 0, 0, 0, 0, 0, 0, -0.5, 1 / 60, false, 1);
    jerk = Math.max(jerk, Math.hypot(B.ox - 2 * was[0] + was[2], B.oy - 2 * was[1] + was[3]));
    was = [B.ox, B.oy, was[0], was[1]];
  }
  assert.ok(Math.hypot(B.ox, B.oy) > 0.1 && jerk < 0.01, `gives ${Math.hypot(B.ox, B.oy)} with jerk ${jerk}`);

  for (const kind of ["juke", "stiff"]) {
    const G = stage(past(kind));
    let near = 9;
    G.until(1.5, (t) => {
      if (t < 1) return;
      const d = G.m("d"), c = G.m("a");
      near = Math.min(near, gap(at(d, 6), at(c, 1)), gap(at(d, 6), at(c, 5)), gap(at(d, 1), at(c, 1)));
    });
    const d = G.m("d");
    assert.ok(d.pursuit.miss.on && grounded(d.pursuit.miss), `${kind}: ${d.pursuit.miss.style}`);
    assert.ok(at(d, 6)[2] < 1.15, `${kind}: head at ${at(d, 6)[2]}`);
    assert.ok(near > 0.25, `${kind}: ${near} apart`);
    G.until(2.6);
    assert.ok(!d.pursuit.miss.on);
  }
});

test("the carrier's move is under way when the tackler misses", () => {
  const { runEscape, runLead, swamped } = M.pass, s = { runFit: {}, qb: { id: "q" }, moves: [] };
  const laid = { id: "r", kind: "cut", t0: 2.1, t1: 2.6 }, esc = { id: "r", kind: "cut", t0: 2, t1: 2.67 };
  s.moves.push(esc, laid);
  assert.ok(runEscape(s, esc) && !runEscape(s, laid) && swamped(s, laid));
  assert.ok(Math.abs(runLead(esc) - 0.32) < 1e-6);

  const G = stage({ ...past("spin", 0.5), ahead: true });
  G.until(1);
  const R = G.m("a").runner.run;
  assert.equal(R.act, "spin");
  assert.ok((R.spun * R.dir) / (2 * Math.PI) > 0.2, `turned ${R.spun}`);
});

test("a back run into his blocker is checked at once and comes off on the side named", () => {
  const { driven, beginHit, createHit, askHit, createAsk, clearAsk } = M.shape;
  const s = { qb: { id: "q" } }, r = blow("pile", 1, { a: "a", b: "b", nx: 0, ny: 1, side: -1, da: { vx: 4, vy: -3 }, db: { vx: -1.2, vy: 0.7 } });
  assert.ok(driven(r, s) && !driven({ ...r, a: "q" }, s) && !driven({ ...r, side: undefined }, s));
  const ask = (H, u) => { const A = clearAsk(createAsk()); askHit(A, H, r.t0 + u, true); return A; };
  const H = beginHit(createHit(), r, "a", Math.PI / 2, 1, false, true, true);
  assert.ok(ask(H, 0.1).ly > 0.25, "pads in as they meet");
  assert.ok(ask(H, 0.25).ly < -0.15, "then rocked back");
  assert.ok(ask(H, 0.5).twist < -0.4 && ask(H, 0.5).lx > 0.1, "then off to his right");
  const O = beginHit(createHit(), r, "b", Math.PI / 2, 1, false, true, true), A = ask(O, 0.15);
  assert.ok(O.kind === "shoved" && Math.hypot(A.lx, A.ly) > 0.4 && Math.abs(A.twist) > 0.3, "the blocker is jolted");
});

test("an escape that names its man is matched to his miss and timed by its record", () => {
  const { toldLead, moveFor } = M.pass, { moveOf, escapeAt } = M.read;
  const r = { id: "c", kind: "cut", t0: 2, t1: 2.7, on: "x", at: 2.6 }, q = { id: "x", carrier: "c", kind: "cut", t0: 2.6 };
  const other = { id: "c", kind: "cut", t0: 2.5, t1: 3 }, stray = { id: "y", carrier: "c", kind: "cut", t0: 2.2 };
  assert.equal(moveFor([r, other], q, "c"), r);
  assert.equal(moveOf([r, other], q, "c", true), r);
  assert.equal(moveOf([r], stray, "c", true), null, "another man's miss is not its own");
  assert.equal(escapeAt([r], [stray], "c", 2.3, true), r);
  assert.equal(escapeAt([r], [q], "c", 2.7, true), null);
  assert.ok(Math.abs(toldLead({ runFit: {} }, r) - 0.6) < 1e-9 && toldLead({}, r) > 0.4 && toldLead({}, r) <= 0.6);

  const plant = (lead) => {
    const spec = past("juke", 0.6);
    Object.assign(spec.moves[0], { on: "d", at: 0.4 + lead });
    const G = stage(spec);
    G.until(0.95);
    const R = G.m("a").runner.run;
    assert.equal(R.by, G.who.d.id);
    return R.t0;
  };
  assert.ok(plant(0.75) > plant(0.3) + 0.03, "a later meeting holds the plant back");
});
