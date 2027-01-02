// Ball carriers among solid bodies (qb/js/sim/carry-lanes.js, solid-carry.js).
import test from "node:test";
import assert from "node:assert/strict";
import { DT, createSnap, command, step, autoThrowType, earliestRelease } from "../qb/js/sim/engine.js";
import { freshSnap } from "../qb/js/sim/oracle.js";
import { KNOBS } from "../qb/js/sim/knobs.js";
import { FIELD_WIDTH } from "../qb/js/sim/field.js";
import { createRunFilm } from "../qb/js/sim/run-film.js";
import { CONTACT, startCarry } from "../qb/js/sim/contact.js";
import { LANES, TRAFFIC } from "../qb/js/sim/carry-lanes.js";
import { CARRY_RULES, carryRule } from "../qb/js/sim/solid-carry.js";
import { createPair } from "../qb/js/sim/solid-rules.js";
import { ANCHOR } from "../qb/js/sim/run-block.js";

const speed = (p) => Math.hypot(p.vx, p.vy);
const apart = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const base = { knobs: KNOBS, los: 40, ballX: FIELD_WIDTH / 2, dir: 1, down: 1, togo: 10, formation: "aceTwins", coverage: "cover3", auto: true, motionRate: 0 };

function withSet(o, set, fn) {
  const was = { ...o };
  Object.assign(o, set);
  try {
    return fn();
  } finally {
    Object.assign(o, was);
  }
}

// A called run of `yards`, with the back's track up to the tackle.
function carry(i, yards, each, runType = ["insideZone", "duo", "power"][i % 3]) {
  const s = createSnap({ ...base, seed: 700 + i * 31, dir: i % 2 ? -1 : 1, concept: "zoneRun", kill: "stick", runType });
  command(s, { type: "snap" });
  for (let n = 0; n < 900 && s.phase !== "dead"; n++) step(s);
  const rb = s.byRole.rb;
  const film = createRunFilm(s, { ...s.run, yards });
  const track = [];
  let gap = null;
  for (let n = 0; n < 900 && !film.step(DT); n++) {
    if (s.tackle) {
      if (gap === null) gap = apart(rb, s.byId[s.tackle.by]);
      continue;
    }
    track.push({ t: s.t, x: rb.x, y: rb.y, v: speed(rb), off: s.runWay ? s.runWay.off : 0 });
    if (each) each(s, film, track.length);
  }
  assert.ok(film.done);
  return { s, rb, track, gap };
}

test("a back reads a gap, runs into a shut one, loses speed and still ends on his yards", () => {
  assert.ok(![LANES, TRAFFIC, CARRY_RULES].some(Object.isFrozen));
  let piles = 0;
  withSet(LANES, { crowd: [1, 1] }, () => {
    // About half of these carries end up in a pile (power rarely does), so
    // play enough of them that a few unlucky seeds don't decide the count.
    for (let i = 0; i < 30; i++) {
      let room = null;
      let from = null;
      let veer = 0;
      const { s, rb, track, gap } = carry(i, 4, (st) => {
        const W = st.runWay;
        if (!W.hits) from = W.into ? W.intoOff : null;
        else if (room === null) {
          room = roomBeside(st, st.byId[W.hitId]);
          if (from !== null) veer = Math.abs(W.off - from);
        }
      }, i & 2 ? "duo" : "insideZone");
      assert.ok(s.carryLanes.length > 0);
      for (const l of s.carryLanes) {
        assert.equal(l.id, rb.id);
        assert.ok(["press", "cut", "bounce", "bend"].includes(l.kind));
        assert.ok(Number.isFinite(l.x) && Number.isFinite(l.y));
      }
      assert.ok(Math.abs(rb.y - (s.los + 4)) < 0.06, `ended at ${rb.y - s.los}`);
      assert.ok(gap !== null && gap < 1.6, `tackled from ${gap}`);
      for (let k = 90; k < track.length; k++) assert.ok(apart(track[k], track[k - 60]) > 0.8, "never parked");
      const b = s.bumps.find((r) => r.kind === "pile");
      if (!b) continue;
      piles++;
      assert.equal(b.a, rb.id);
      assert.ok(b.t1 > b.t0 && b.force > 0 && Math.abs(b.side) === 1);
      assert.ok(s.carryLanes.some((l) => l.closed));
      const k = track.findIndex((p) => p.t >= b.t0 - 1e-6);
      const low = Math.min(...track.slice(k, k + 25).map((p) => p.v));
      assert.ok(low < track[Math.max(0, k - 1)].v * 0.9, "the hit slows him");
      assert.ok(low > 1, "without stopping him");
      assert.ok(veer < 0.4, `the hole shut on him; he veered ${veer} yd into it`);
      assert.ok(room < 3.2, `${room} yd of room beside the man he hit`);
    }
  });
  assert.ok(piles >= 6, `${piles} piles in 30 carries`);
});

// Yards to the next body on the wider side of p.
function roomBeside(s, p) {
  let l = 9;
  let r = 9;
  for (const o of [...s.offense, ...s.defense]) {
    if (o === p || o === s.byRole.rb || o === s.qb || o.y < p.y - 1.5 || o.y > p.y + 2.8 || Math.abs(o.x - p.x) < (o.side !== p.side ? 0.8 : 0.3)) continue;
    if (o.x < p.x) l = Math.min(l, p.x - o.x);
    else r = Math.min(r, o.x - p.x);
  }
  return Math.max(l, r);
}

test("a hole shuts across the line without blocks backing into the carrier", () => {
  assert.ok(!Object.isFrozen(ANCHOR));
  let shut = 0;
  let worst = 0;
  let whip = 0;
  let jolt = 0;
  withSet(LANES, { crowd: [1, 1] }, () => {
    for (let i = 0; i < 12; i++) {
      const top = {};
      const turns = [];
      const vels = [];
      let seen = false;
      carry(i, 4, (st) => {
        const W = st.runWay;
        if (W.drive) seen = true;
        for (const d of st.runFit.foes) {
          if (d.lvl !== 0 || !d.by.length) {
            delete top[d.id];
            continue;
          }
          if (st.runFit.men.find((m) => m.id === d.by[0]).lost) continue;
          const q = st.byId[d.id];
          top[d.id] = Math.max(top[d.id] ?? q.y, q.y);
          worst = Math.max(worst, top[d.id] - q.y);
          if (W.hits && st.t - W.hitT < 0.8 && d.by.includes(W.hitId)) {
            const p = st.byId[W.hitId];
            turns.push(Math.atan2(p.x - q.x, q.y - p.y));
            const k = turns.length - 1;
            vels.push([p.vx, p.vy]);
            if (k >= 6 && k < 36) jolt = Math.max(jolt, Math.hypot(p.vx - vels[k - 6][0], p.vy - vels[k - 6][1]));
            if (k >= 24) whip = Math.max(whip, Math.abs(Math.atan2(Math.sin(turns[k] - turns[k - 24]), Math.cos(turns[k] - turns[k - 24]))));
          }
        }
      }, i & 2 ? "duo" : "insideZone");
      if (seen) shut++;
    }
  });
  assert.ok(shut >= 4, `${shut} holes shut in 12 carries`);
  assert.ok(worst < 1.1, `a held block was driven back ${worst.toFixed(2)} yd`);
  assert.ok(jolt < 4.5, `the man he ran into changed pace by ${jolt.toFixed(2)} yd/s in 0.1 s`);
  assert.ok(whip < 1.1, `a pair the back ran into turned ${whip.toFixed(2)} rad in 0.4 s`);
});

test("with an open way beside every block, the back takes one", () => {
  withSet(LANES, { crowd: [1, 1], stuck: 9, wide: 0, tight: 0 }, () => {
    for (let i = 0; i < 3; i++) {
      const { s, rb } = carry(i, 4);
      assert.ok(!s.bumps.some((r) => r.kind === "pile" && r.side));
      assert.ok(s.carryLanes.every((l) => !l.closed));
      assert.ok(Math.abs(rb.y - (s.los + 4)) < 0.06);
    }
  });
});

test("when his tackler is held up, another man brings the back down promptly", () => {
  for (let i = 0; i < 3; i++) {
    let first = null;
    const { s, rb, track, gap } = carry(i, 5, (st, film, n) => {
      if (n === 50) {
        first = film.tackler;
        st.byId[first].down = 3;
      }
    });
    assert.ok(first && s.tackle.by !== first);
    assert.ok(gap < 1.6, `tackled from ${gap}`);
    assert.ok(Math.abs(rb.y - (s.los + 5)) < 0.06);
    for (let k = 90; k < track.length; k++) assert.ok(apart(track[k], track[k - 60]) > 0.8, "never parked");
  }
});

// A caught ball, the carrier at (26, 50) and everyone else cleared away.
function staged(i = 0) {
  for (let j = i; j < i + 40; j++) {
    const s = freshSnap({ ...base, los: 35, seed: 400 + j * 13, formation: "gunDoubles", concept: "stick", kill: "stick", motion: null });
    const r = s.byId[s.reads[j % 2].id];
    let thrown = false;
    for (let n = 0; n < 900 && s.phase !== "dead" && s.phase !== "yac"; n++) {
      if (!thrown && s.phase === "live" && s.t >= Math.max(earliestRelease(s), s.drop.setTime)) thrown = command(s, { type: "throw", id: r.id, throwType: autoThrowType(s, r) });
      step(s);
    }
    if (s.phase !== "yac" || s.catchKind !== "complete" || s.tackle || s.struggle) continue;
    const c = s.byId[s.carrier];
    Object.assign(c, { x: 26, y: 50, vx: 0, vy: 6, carry: null });
    for (const b of s.blocks) if (b.t1 === null) b.t1 = s.t;
    // Moves made at the real catch don't belong to the staged carry.
    s.moves.length = 0;
    s.misses.length = 0;
    startCarry(s, c);
    s.defense.forEach((d, n) => Object.assign(d, { x: 6 + n * 4, y: 15, vx: 0, vy: 0, blockedUntil: 0, down: 0 }));
    s.offense.forEach((p, n) => p !== c && Object.assign(p, { x: 6 + n * 4, y: 25, vx: 0, vy: 0 }));
    return { s, c };
  }
  throw new Error("no catch");
}

test("after the catch the carrier goes round a blocked pair in his way", () => {
  const { s, c } = staged();
  const m = s.offense.find((p) => p !== c && p.pos === "WR");
  const d = s.defense[5];
  // Held on the spot, so only his own way round decides how close he comes.
  const hold = () => {
    Object.assign(m, { x: 26.1, y: 54.5, vx: 0, vy: 0 });
    Object.assign(d, { x: 26.1, y: 55.3, vx: 0, vy: 0, blockedUntil: s.t + 3 });
  };
  hold();
  let near = 9;
  for (let n = 0; n < 100 && !s.tackle; n++) {
    step(s);
    near = Math.min(near, apart(c, m), apart(c, d));
    hold();
  }
  assert.ok(c.y > 57, "he gets past");
  assert.ok(near > 0.8, `came within ${near}`);
  assert.ok(s.carryLanes.some((l) => l.id === c.id));
});

test("on a shovel a pair making way turns back when he is going to cross beyond it", () => {
  let s = null;
  let pair = null;
  for (let i = 0; i < 20 && !pair; i++) {
    s = createSnap({ ...base, los: 35, seed: 900 + i * 71, formation: "gunTrey", concept: "shovel", kill: "shovel", motion: null, runCredibility: 0.9 });
    command(s, { type: "snap" });
    const r = s.byId[s.rpoRun.flip];
    let thrown = false;
    for (let n = 0; n < 600 && s.phase !== "dead" && s.phase !== "yac"; n++) {
      if (!thrown && s.phase === "live" && s.t >= 0.8) thrown = command(s, { type: "throw", id: r.id, throwType: autoThrowType(s, r) });
      step(s);
    }
    if (s.phase !== "yac" || s.carrier !== r.id || s.struggle || s.tackle) continue;
    pair = s.rpoRun.front.foes.find((f) => !f.two && s.byId[f.id].rush.phase === "engaged" && s.byId[f.id].rush.keepTo > s.t);
  }
  assert.ok(pair, "a pair is held at the catch");
  const c = s.byId[s.carrier];
  const d = s.byId[pair.id];
  const b = s.byId[pair.by];
  [...s.offense, ...s.defense].forEach((p, n) => ![c, d, b].includes(p) && Object.assign(p, { x: 4 + n * 2, y: 12, vx: 0, vy: 0 }));
  d.rush.keepTo = s.t + 2;
  pair.way = 1;
  pair.turned = false;
  const run = (x, vx) => {
    Object.assign(c, { x, y: 33, vx, vy: 3 });
    Object.assign(b, { x: 26, y: 35, vx: 0, vy: 0 });
    Object.assign(d, { x: 26, y: 35.8, vx: 0, vy: 0 });
    for (let n = 0; n < TRAFFIC.every; n++) step(s);
  };
  run(25.5, 0);
  assert.equal(pair.way, 1, "it keeps its side while he is short of it");
  run(25.5, 6);
  assert.equal(pair.way, -1);
  // It goes back a short way and then stands, though he is still in front of it.
  const from = d.x;
  for (let n = 0; n < 80; n++) {
    Object.assign(c, { x: d.x + 0.5, y: d.y - 2.5, vx: 0, vy: 3 });
    step(s);
  }
  assert.equal(d.rush.phase, "engaged");
  assert.ok(from - d.x > 0.3 && from - d.x < TRAFFIC.backMost + 0.3, `went back ${from - d.x}`);
  assert.ok(Math.abs(d.vx) < 0.8, `still going at ${d.vx}`);
});

// Moves made on, and misses by, rushers the line still holds on shovels.
function heldEscapes() {
  let moves = 0;
  let misses = 0;
  for (let i = 0; i < 5; i++) {
    const s = createSnap({ ...base, los: 35, seed: 900 + i * 71, dir: i % 2 ? -1 : 1, formation: "gunTrey", concept: "shovel", kill: "shovel", motion: null, runCredibility: 0.9 });
    command(s, { type: "snap" });
    const r = s.byId[s.rpoRun.flip];
    const held = (d) => d.rush && d.rush.phase === "engaged" && d.rush.keepTo > s.t;
    let thrown = false;
    for (let n = 0; n < 900 && s.phase !== "dead" && !s.tackle; n++) {
      if (!thrown && s.phase === "live" && s.t >= 0.8) thrown = command(s, { type: "throw", id: r.id, throwType: autoThrowType(s, r) });
      const now = s.phase === "yac" ? s.defense.filter(held) : [];
      const had = s.misses ? s.misses.length : 0;
      step(s);
      if (s.phase !== "yac" || !r.carry) continue;
      if (r.carry.dodge !== null && now.includes(s.byId[r.carry.dodge])) moves++;
      if (s.misses) for (const m of s.misses.slice(had)) if (now.includes(s.byId[m.id])) misses++;
    }
  }
  return { moves, misses };
}

test("on a shovel the carrier makes no move on a rusher the line still holds", () => {
  withSet(CONTACT, { escape: 3 }, () => {
    const was = withSet(TRAFFIC, { heldEsc: true }, heldEscapes);
    assert.ok(was.moves > 0, "without the rule he does");
    assert.deepEqual(heldEscapes(), { moves: 0, misses: 0 });
  });
});

test("pursuers running together spread apart and still reach the carrier", () => {
  withSet(CONTACT, { escape: 0 }, () => {
    const { s, c } = staged(1);
    const [a, b] = [s.defense[8], s.defense[9]];
    Object.assign(a, { x: 34, y: 52, vx: -4, vy: 4 });
    Object.assign(b, { x: 34.8, y: 52, vx: -4, vy: 4 });
    let gap = 0;
    for (let n = 0; n < 400 && !s.tackle && s.phase !== "dead"; n++) {
      step(s);
      if (n === 50) gap = apart(a, b);
    }
    assert.ok(gap > 1.1, `pursuers ${gap} apart`);
    assert.ok(s.tackle && [a.id, b.id].includes(s.tackle.by));
  });
});

test("a move begins before the miss and the beaten man goes by beside the carrier", () => {
  withSet(CONTACT, { escape: 3 }, () => {
    let misses = 0;
    for (let i = 0; i < 3; i++) {
      const { s, c } = staged(i);
      const d = s.defense[8];
      Object.assign(d, { x: 26 + (i - 1) * 0.8, y: 57, vx: 0, vy: -3 });
      let near = 9;
      for (let n = 0; n < 150 && !s.tackle; n++) {
        step(s);
        near = Math.min(near, apart(c, d));
      }
      const m = s.misses[0];
      if (!m) continue;
      misses++;
      const v = s.moves.filter((q) => q.id === c.id && q.kind === m.kind && q.t0 <= m.t0).pop();
      assert.ok(v && m.t0 - v.t0 > 0.2, "the move leads");
      assert.ok(v.on === d.id && v.at > v.t0);
      assert.ok(near > 0.7, `passed ${near} away`);
    }
    assert.ok(misses >= 2);
  });
});

test("on a return each escort takes a man of his own", () => {
  const { s, c } = staged(2);
  c.carry = null;
  const r = s.defense[9];
  for (const p of s.defense) p.chase = null;
  Object.assign(r, { x: 26, y: 60, vx: 0, vy: -5, carry: null });
  Object.assign(s.defense[7], { x: 21, y: 59 });
  Object.assign(s.defense[8], { x: 31, y: 59 });
  s.carrier = r.id;
  s.catchKind = "int";
  startCarry(s, r);
  Object.assign(s.offense[7], { x: 21, y: 50 });
  Object.assign(s.offense[8], { x: 31, y: 50 });
  step(s);
  const on = s.defense.map((p) => p.escortOn).filter(Boolean);
  assert.equal(on.length, 2);
  assert.equal(new Set(on).size, 2);
  for (let n = 0; n < 1200 && s.phase !== "dead"; n++) step(s);
  assert.equal(s.result.kind, "int");
  assert.ok(s.tackle);
});

test("a pursuer may come well inside tackle range, and screens are left alone", () => {
  const { s, c } = staged();
  step(s);
  const d = s.defense[8];
  const out = Object.assign(createPair(), { gap: 0.64 });
  assert.ok(carryRule(s, c, d, "play", out));
  assert.ok(out.gap < CONTACT.reach * 0.6 && !out.avoid);
  c.carry.screen = true;
  assert.ok(!carryRule(s, c, d, "play", out));
});
