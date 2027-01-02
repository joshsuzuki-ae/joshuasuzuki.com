// Solid bodies: steering round each other, trading momentum, keeping apart
// (qb/js/sim/solid.js, solid-rules.js).
import test from "node:test";
import assert from "node:assert/strict";
import { DT, createSnap, command, step, autoThrowType, earliestRelease } from "../qb/js/sim/engine.js";
import { KNOBS } from "../qb/js/sim/knobs.js";
import { FIELD_WIDTH, HASH_RIGHT } from "../qb/js/sim/field.js";
import { createPlayer, steer, brake, integrate } from "../qb/js/sim/players.js";
import { SOLID, startSolid, bodiesStep, ruleFor, endSolid } from "../qb/js/sim/solid.js";
import { RULES, RUB, noteTies, grounded, createPair, clearPair, settlePair, rulesNow } from "../qb/js/sim/solid-rules.js";
import { gapOf, bumpAt, swerveAt } from "../qb/js/sim/solid-read.js";

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const speed = (p) => Math.hypot(p.vx, p.vy);

// A bare field. Each man means to hold the line and pace he starts with.
function field(list, more = {}) {
  const s = { solidBare: true, t: 0, phase: "live", los: 0, ball: { state: "none" }, byId: {}, offense: [], defense: [], blocks: [], misses: [], qb: null, ...more };
  const men = list.map((q, i) => {
    const p = createPlayer({ id: "p" + i, side: q.side || "O", pos: q.pos || "WR", x: q.x, y: q.y });
    p.vx = q.vx || 0;
    p.vy = q.vy || 0;
    p.facing = Math.atan2(p.vy || (p.vx ? 0 : 1), p.vx);
    p.down = 0;
    p.line = { x: q.x, y: q.y, vx: p.vx, vy: p.vy, v: Math.hypot(p.vx, p.vy) };
    (p.side === "O" ? s.offense : s.defense).push(p);
    s.byId[p.id] = p;
    return p;
  });
  startSolid(s);
  noteTies(s, "play");
  return { s, men };
}

function run({ s, men }, T, { raw = false, each } = {}) {
  let least = Infinity;
  let jump = 0;
  for (let k = 0; k < T / DT; k++) {
    s.t += DT;
    for (const p of men) {
      const L = p.line;
      if (raw) {
        p.vx = L.vx;
        p.vy = L.vy;
      } else if (L.v < 0.1) brake(p, DT);
      else {
        const ux = L.vx / L.v;
        const uy = L.vy / L.v;
        const on = (p.x - L.x) * ux + (p.y - L.y) * uy + 4;
        steer(p, L.x + ux * on, L.y + uy * on, DT, { arrive: false, speed: L.v });
      }
    }
    const was = men.map((p) => [p.x, p.y]);
    bodiesStep(s, DT);
    men.forEach((p, i) => {
      jump = Math.max(jump, Math.hypot(p.x - was[i][0], p.y - was[i][1]));
      integrate(p, DT);
    });
    for (let i = 0; i < men.length; i++) for (let j = i + 1; j < men.length; j++) least = Math.min(least, dist(men[i], men[j]));
    if (each) each();
  }
  return { least, jump };
}

function without(obj, key, fn) {
  const was = obj[key];
  obj[key] = false;
  try {
    return fn();
  } finally {
    obj[key] = was;
  }
}

test("men on a crossing course steer round each other and come back to their line", () => {
  const cases = {
    "head on": [{ x: 20, y: 20, vy: 7 }, { x: 20.05, y: 36, vy: -7 }],
    across: [{ x: 12, y: 30, vx: 7 }, { x: 28, y: 30.05, vx: -7 }],
    crossing: [{ x: 20, y: 20, vy: 7 }, { x: 12, y: 28, vx: 7 }],
    "from the right": [{ x: 20, y: 20, vy: 7 }, { x: 28, y: 28, vx: -7 }],
    standing: [{ x: 20, y: 20, vy: 7 }, { x: 20, y: 28 }],
  };
  for (const [name, list] of Object.entries(cases)) {
    const F = field(list);
    const { least } = run(F, 3.5);
    assert.ok(least > gapOf(F.men[0], F.men[1]), `${name}: ${least}`);
    assert.equal(F.s.bumps.length, 0, name);
    assert.ok(F.s.swerves.length >= 1, name);
    for (const w of F.s.swerves) {
      assert.ok(w.t1 > w.t0 && w.t1 - w.t0 <= SOLID.longest + 0.05, `${name}: ${w.t1 - w.t0}`);
      assert.ok(w.side === 1 || w.side === -1);
      assert.ok(w.off > 0);
      assert.equal(swerveAt(F.s, w.id, (w.t0 + w.t1) / 2), w);
    }
    for (const p of F.men) {
      const L = p.line;
      if (L.v < 0.1) continue;
      const off = Math.abs(((p.x - L.x) * L.vy - (p.y - L.y) * L.vx) / L.v);
      assert.ok(off < 0.5, `${name}: ends ${off} off his line`);
    }
  }
});

test("bodies closing at 20 yd/s never pass through each other", () => without(SOLID, "steer", () => {
  for (const off of [0, 0.1, 0.3, 0.5]) {
    const F = field([{ x: 20, y: 20, vy: 10 }, { x: 20 + off, y: 30, vy: -10 }]);
    const { least, jump } = run(F, 1.5, { raw: true });
    assert.ok(least > gapOf(F.men[0], F.men[1]) * 0.8, `${off}: ${least}`);
    assert.ok(jump <= SOLID.nudge * DT + 1e-9);
    assert.equal(F.s.bumps.length, 1);
  }
}));

test("the lighter man takes more of a hit, and it costs him speed for a moment", () => without(SOLID, "steer", () => {
  const F = field([{ x: 20, y: 20, vy: 8, pos: "TE" }, { x: 20, y: 26, vy: -8, pos: "WR" }]);
  const [big, small] = F.men;
  let hit = null;
  run(F, 0.6, { each: () => { if (!hit && F.s.bumps.length) hit = { big: big.solid.dvy, small: small.solid.dvy, shake: small.solid.shake, v: speed(small) }; } });
  assert.ok(hit);
  assert.ok(Math.abs(hit.small) > Math.abs(hit.big) * 1.1);
  assert.ok(hit.shake > 0.3);
  assert.ok(hit.v < 3);
  const b = F.s.bumps[0];
  assert.equal(b.kind, "hit");
  assert.equal(bumpAt(F.s, small.id, b.t0), b);
  for (const k of ["x", "y", "nx", "ny", "close", "force"]) assert.ok(Number.isFinite(b[k]), k);
  run(F, 1);
  assert.equal(small.solid.shake, 0);
}));

test("a glancing touch carries on round", () => without(SOLID, "steer", () => {
  const F = field([{ x: 20, y: 20, vy: 8 }, { x: 20.5, y: 25 }]);
  F.men[1].solid.fixed = true;
  let low = 9;
  run(F, 1.5, { each: () => { low = Math.min(low, F.men[0].vy); } });
  assert.ok(low > 4, `${low}`);
  assert.ok(F.men[0].y > 28);
  assert.equal(F.men[1].x, 20.5);
}));

test("a man pinned against a wall of bodies works free", () => without(SOLID, "steer", () => {
  const wall = [-1.4, -0.7, 0, 0.7, 1.4].map((dx) => ({ x: 20 + dx, y: 24, pos: "OL" }));
  for (const dx of [-0.2, 0, 0.2]) {
    const F = field([{ x: 20 + dx, y: 22.5, vy: 4, pos: "RB" }, ...wall]);
    for (const p of F.men.slice(1)) p.solid.fixed = true;
    let out = false;
    const { least } = run(F, 4, { each: () => { if (F.men[0].solid.w && F.men[0].solid.w.out > 0) out = true; } });
    const p = F.men[0];
    assert.ok(out);
    assert.ok(p.y > 25, `got to ${p.x}, ${p.y}`);
    assert.ok(least > 0.44);
  }
}));

test("a crowd meeting in one spot stays apart and settles", () => without(SOLID, "steer", () => {
  const list = [0, 1, 2, 3, 4, 5].map((i) => {
    const a = (i * Math.PI) / 3;
    return { x: 25 + 4 * Math.cos(a), y: 30 + 4 * Math.sin(a), vx: -5 * Math.cos(a), vy: -5 * Math.sin(a) };
  });
  const F = field(list);
  let k = 0;
  const { least } = run(F, 3, { each: () => { if (++k === 70) for (const p of F.men) p.line.v = 0; } });
  assert.ok(least > 0.45, `${least}`);
  for (const p of F.men) assert.ok(speed(p) < 0.3);
}));

test("a man releasing out of the backfield takes a short, tight detour", () => {
  const F = field([{ x: 20, y: -3, vy: 5, pos: "RB" }, { x: 20.1, y: -1, pos: "OL" }, { x: 20.1, y: -0.5, side: "D", pos: "DL" }, { x: 30, y: 20 }, { x: 31, y: 20 }]);
  const [rb, ol, dl, w1, w2] = F.men;
  F.s.blocks.push({ by: ol.id, on: dl.id, t0: 0, t1: null });
  noteTies(F.s, "play");
  const near = { ...ruleFor(F.s, rb, ol, "play") };
  const far = { ...ruleFor(F.s, w1, w2, "play") };
  assert.ok(near.avoid);
  assert.ok(near.look < far.look && near.room < far.room && near.long < far.long);
  assert.equal(near.keep, 1);
  assert.ok(near.gap < gapOf(rb, ol) && near.gap > 0.55);
});

test("a free rusher keeps the full gap passing someone else's block", () => {
  const F = field([{ x: 20, y: 0, pos: "OL" }, { x: 22, y: 0, pos: "OL" }, { x: 20, y: 0.5, side: "D", pos: "DL" }, { x: 21, y: 0, side: "D", pos: "DL" }]);
  const [o1, o2, d1, d2] = F.men;
  d1.rush = { phase: "engaged", blockerId: o1.id };
  d2.rush = { phase: "free", blockerId: o2.id };
  F.s.blocks.push({ by: o1.id, on: d1.id, t0: 0, t1: null }, { by: o2.id, on: d2.id, t0: 0, t1: 0.5 });
  F.s.t = 0.6;
  noteTies(F.s, "play");
  for (const q of [o1, d1]) {
    const R = ruleFor(F.s, q, d2, "play");
    assert.equal(R.gap, gapOf(q, d2));
    assert.equal(R.squeeze, 1);
  }
  assert.ok(ruleFor(F.s, o2, d2, "play").gap < gapOf(o2, d2));
});

test("after a miss only the carrier who beat him comes close, unless he is really down", () => {
  const F = field([{ x: 20, y: 30, pos: "RB" }, { x: 21, y: 30 }, { x: 20, y: 31, side: "D", pos: "LB" }], { phase: "yac", carrier: "p0" });
  const [c, mate, d] = F.men;
  F.s.t = 3.4;
  d.down = 0.6;
  const miss = { id: d.id, carrier: c.id, t0: 3, t1: 4, kind: "juke" };
  F.s.misses.push(miss);
  noteTies(F.s, "play");
  assert.ok(ruleFor(F.s, c, d, "play").gap < gapOf(c, d));
  assert.equal(ruleFor(F.s, mate, d, "play").gap, gapOf(mate, d));
  miss.fall = true;
  assert.ok(grounded(F.s, d));
  assert.ok(Math.abs(ruleFor(F.s, mate, d, "play").gap - gapOf(mate, d) * RULES.down) < 1e-9);
  F.s.t = 3.05;
  assert.ok(!grounded(F.s, d));
});

test("a man run into is not thrown aside in one step", () => without(SOLID, "steer", () => {
  // The light man is told to take nearly all of it.
  const F = field([{ x: 20, y: 20, vy: 9, pos: "RB" }, { x: 20, y: 25, pos: "WR" }]);
  const [runner, stood] = F.men;
  runner.solid.firm = 20;
  let most = 0;
  const { least } = run(F, 1, { each: () => { most = Math.max(most, Math.hypot(stood.solid.dvx, stood.solid.dvy)); } });
  assert.ok(F.s.bumps.length === 1);
  assert.ok(most > 0.5 && most <= SOLID.most + 1e-6, `${most}`);
  assert.ok(least > gapOf(runner, stood) * 0.8, `${least}`);
}));

test("a place or pace that is no number spreads to nobody", () => {
  const go = () => {
    for (const [key, bad] of [["x", NaN], ["y", Infinity], ["vx", NaN], ["vy", -Infinity]]) {
      for (const when of [0, 0.3, 0.52, 0.6, 0.65, 0.7]) {
        const F = field([{ x: 20, y: 20, vy: 7 }, { x: 20.1, y: 30, vy: -7 }, { x: 21.5, y: 25 }]);
        const [a, b, c] = F.men;
        run(F, when);
        b[key] = bad;
        const y0 = a.y;
        for (let k = 0; k < 90; k++) {
          F.s.t += DT;
          a.vy = Math.max(a.vy, 5);
          bodiesStep(F.s, DT);
          for (const p of [a, c]) {
            integrate(p, DT);
            assert.ok([p.x, p.y, p.vx, p.vy, p.solid.dvx, p.solid.dvy, p.solid.ox, p.solid.oy].every(Number.isFinite), `${key} at ${when}`);
          }
          assert.equal(a.solid.touch, 0, `${key} at ${when}`);
        }
        assert.ok(a.y > y0 + 6);
      }
    }
  };
  go();
  without(SOLID, "steer", go);
});

test("endSolid closes every open record", () => {
  const F = field([{ x: 20, y: 20 }]);
  F.s.t = 2;
  F.s.bumps.push({ a: "p0", b: "x", t0: 1, t1: null });
  F.s.swerves.push({ id: "p0", of: "x", t0: 1.8, t1: 2.5 });
  endSolid(F.s);
  assert.equal(F.s.bumps[0].t1, 2);
  assert.equal(F.s.swerves[0].t1, 2);
});

function play(i, each) {
  const concept = ["mesh", "drive", "texas", "slantFlat", "flood", "curlFlat"][i % 6];
  const s = createSnap({ seed: 300 + i * 17, knobs: KNOBS, los: 35, ballX: FIELD_WIDTH / 2, dir: i % 2 ? -1 : 1, down: 1, togo: 10, formation: "gunDoubles", concept, kill: concept, coverage: ["cover3", "cover1", "cover2"][i % 3], auto: true, motion: null });
  command(s, { type: "snap" });
  let thrown = false;
  for (let n = 0; n < 1500 && s.phase !== "dead"; n++) {
    if (i % 3 !== 2 && !thrown && s.phase === "live" && s.t >= Math.max(earliestRelease(s), s.drop.setTime)) {
      const r = s.byId[s.reads[i % Math.min(3, s.reads.length)].id];
      thrown = command(s, { type: "throw", id: r.id, throwType: autoThrowType(s, r) });
    }
    step(s);
    if (each) each(s);
  }
  assert.equal(s.phase, "dead");
  return s;
}

test("on real snaps free bodies keep apart and every record is closed", () => {
  let swerves = 0;
  let bumps = 0;
  // Six snaps, and more while one kind of record hasn't come up yet.
  for (let i = 0; i < 6 || (i < 30 && (!swerves || !bumps)); i++) {
    let deep = 0;
    const s = play(i, (s) => {
      if (s.tackle || s.phase === "dead") return;
      const all = [...s.offense, ...s.defense];
      for (let a = 0; a < all.length; a++) for (let b = a + 1; b < all.length; b++) {
        const p = all[a];
        const q = all[b];
        if (Math.abs(p.x - q.x) > 0.35 || dist(p, q) > 0.35) continue;
        if (p === s.qb || q === s.qb || p.id === s.carrier || q.id === s.carrier) continue;
        if ((p.solid.tie !== null && p.solid.tie === q.solid.tie) || p.blockedUntil > s.t || q.blockedUntil > s.t) continue;
        if (ruleFor(s, p, q, "play").gap > 0) deep++;
      }
    });
    assert.equal(s.solid, 1);
    assert.ok(deep < 20, `snap ${i}: ${deep} steps of overlap`);
    for (const r of [...s.bumps, ...s.swerves]) assert.ok(r.t1 != null && r.t1 >= r.t0 - 1e-6 && r.t1 <= s.t + 1e-6, JSON.stringify(r));
    swerves += s.swerves.length;
    bumps += s.bumps.length;
  }
  assert.ok(swerves > 0 && bumps > 0, `${swerves} swerves, ${bumps} bumps`);
});

test("the same snap plays out the same, and the switch turns bodies off", () => {
  const a = play(1);
  const b = play(1);
  assert.deepEqual(a.result, b.result);
  assert.deepEqual(a.bumps, b.bumps);
  const off = without(SOLID, "on", () => play(1));
  assert.ok(!off.solid);
});

test("asking only the rules that can apply gives the same answers", () => {
  const one = createPair();
  const two = createPair();
  let asked = 0;
  for (const i of [0, 4]) {
    let n = 0;
    play(i, (s) => {
      if (s.phase === "dead" || n++ % 15) return;
      const how = s.struggle ? "struggle" : "play";
      const k = rulesNow(s, how);
      const all = [...s.offense, ...s.defense];
      for (let a = 0; a < all.length; a++) for (let b = a + 1; b < all.length; b++) {
        const g = gapOf(all[a], all[b]);
        if (dist(all[a], all[b]) > 6) continue;
        settlePair(s, all[a], all[b], how, clearPair(one, g), k);
        without(RULES, "pick", () => settlePair(s, all[a], all[b], how, clearPair(two, g)));
        assert.deepEqual(one, two, `${all[a].id} ${all[b].id} at ${s.t}`);
        asked++;
      }
    });
  }
  assert.ok(asked > 300);
});

test("a block let go between looks over the field still keeps the two apart", () => without(SOLID, "steer", () => {
  const F = field([{ x: 20, y: 20, pos: "OL" }, { x: 20, y: 20.55, side: "D", pos: "DL" }]);
  const [o, d] = F.men;
  F.s.blocks.push({ by: o.id, on: d.id, t0: 0, t1: null });
  run(F, 0.5);
  assert.equal(o.solid.tie, d.id);
  assert.ok(dist(o, d) < 0.56);
  F.s.blocks[0].t1 = F.s.t;
  run(F, 0.1);
  assert.equal(o.solid.tie, null);
  assert.equal(o.solid.was, d.id);
  assert.ok(dist(o, d) > 0.6, `${dist(o, d)}`);
  run(F, 1);
  assert.equal(o.solid.was, null);
}));

test("past the other man a receiver is left to his route at once", () => {
  const held = (pos) => {
    const F = field([{ x: 20, y: 20, vy: 7, pos }, { x: 20.1, y: 27 }]);
    const r = F.men[0];
    r.status = "route";
    r.route = { pts: [{ x: 20, y: 60 }], idx: 0, run: { seen: { t: 0 } } };
    let swerved = false;
    let after = 0;
    run(F, 2.5, { each: () => {
      r.route.run.seen.t = F.s.t + DT;
      if (r.solid.of !== null) r.line.x = r.x + Math.sign(r.x - 20) * 2;
      if (r.solid.of !== null) swerved = true;
      else if (swerved && r.solid.on) after++;
    } });
    assert.ok(swerved);
    return after;
  };
  assert.equal(held("WR"), 0);
  assert.equal(held("TE"), 0);
  assert.ok(held("RB") > 0);
  assert.ok(without(RULES, "findsHome", () => held("WR")) > 0);
});

test("a defender takes the whole way round a receiver, who stays free to make another", () => {
  const held = (flip) => {
    const list = [{ x: 20, y: 20, vy: 7 }, { x: 12, y: 28, vx: 7, side: "D", pos: "LB" }];
    const F = field(flip ? list.reverse() : list);
    const r = F.s.offense[0];
    const d = F.s.defense[0];
    r.status = "route";
    r.route = { pts: [{ x: 20, y: 60 }], idx: 0, run: { seen: { t: 0 } } };
    let mine = 0;
    let his = 0;
    const { least } = run(F, 2.5, { each: () => {
      r.route.run.seen.t = F.s.t + DT;
      if (r.solid.of !== null) mine++;
      if (d.solid.of !== null) his++;
    } });
    assert.ok(his > 0);
    assert.ok(least > gapOf(r, d) * 0.95, `${least}`);
    return mine;
  };
  for (const flip of [false, true]) {
    assert.equal(held(flip), 0);
    assert.ok(without(RULES, "token", () => held(flip)) > 0);
  }
});

test("a receiver who runs into a defender takes no more than his share of the touch", () => without(SOLID, "steer", () => {
  const moved = (flip) => {
    const list = [{ x: 20, y: 25, vy: 9 }, { x: 20, y: 30, side: "D", pos: "LB" }];
    const F = field(flip ? list.reverse() : list);
    const r = F.s.offense[0];
    r.status = "route";
    r.route = { pts: [{ x: 20, y: 60 }], idx: 0, run: { seen: { t: 0 } } };
    let most = 0;
    const { least } = run(F, 1, { each: () => { most = Math.max(most, Math.hypot(r.solid.dvx, r.solid.dvy)); } });
    assert.ok(least > gapOf(r, F.s.defense[0]) * 0.8, `${least}`);
    return most;
  };
  for (const flip of [false, true]) {
    const kept = moved(flip);
    const given = without(RULES, "keepsShare", () => moved(flip));
    assert.ok(kept > 0.5 && kept < given - 1, `${kept} ${given}`);
  }
}));

test("a man defender gets round the route another receiver is about to run", () => {
  // gunTrips slantFlat: the flat defender has to cross the bending slant.
  const play = () => {
    let sum = 0, held = 0, went = 0;
    for (const seed of [11, 100, 101, 102, 103, 104, 105, 106]) {
      const s = createSnap({ seed, knobs: { ...KNOBS, rushTime: 50 }, los: 35, ballX: HASH_RIGHT, dir: 1, down: 1, togo: 10, formation: "gunTrips", concept: "slantFlat", kill: "verts", coverage: "cover1" });
      command(s, { type: "snap" });
      const r = s.receivers.find((p) => p.route && p.route.key === "flat");
      const d = s.defense.find((p) => p.ai.assign && p.ai.assign.t === "man" && p.ai.assign.targetId === r.id);
      const o = s.byId.o_Z;
      let most = 0;
      while (s.t < 3 && s.phase === "live") {
        step(s);
        if (s.t > 1.5) most = Math.max(most, dist(d, r));
        if (o.solid.of === d.id) held++;
        if (d.solid.on && d.solid.w.rub) went++;
      }
      sum += most;
    }
    return { gap: sum / 8, held, went };
  };
  const now = play();
  const was = without(RUB, "on", play);
  assert.ok(now.went > 0 && was.went === 0);
  assert.equal(now.held, 0, "the slant runner keeps his route");
  assert.ok(now.gap < 5.5 && now.gap < was.gap - 2, `${now.gap} yd off, was ${was.gap}`);
});
