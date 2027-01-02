// The freely steered quarterback on the measured bodies and clock
// (qb/js/sim/free-scramble*.js).
import test from "node:test";
import assert from "node:assert/strict";
import { createSnap, command, step, DT } from "../qb/js/sim/engine.js";
import { KNOBS } from "../qb/js/sim/knobs.js";
import { FIELD_WIDTH } from "../qb/js/sim/field.js";
import { FREE, freeFrom, freeReady } from "../qb/js/sim/free-scramble.js";
import { DEFEND, freeMiss, freeSlips } from "../qb/js/sim/free-scramble-defense.js";
import { dodgeAt } from "../qb/js/sim/free-scramble-throw.js";

function snap(more = {}, { rush = true } = {}) {
  const s = createSnap({ seed: 42, knobs: KNOBS, los: 40, ballX: FIELD_WIDTH / 2, dir: 1, down: 1, togo: 10, formation: "gunDoubles", concept: "verts", kill: "smash", coverage: "cover3", auto: true, scramble: true, freeScramble: true, ...more });
  command(s, { type: "snap" });
  if (!rush) for (const r of s.rushers) r.down = 99;
  return s;
}
const speed = (p) => Math.hypot(p.vx, p.vy);
const steer = (s, x, y, pace) => command(s, pace === undefined ? { type: "move", x, y, manual: true } : { type: "move", x, y, manual: true, pace });
function wait(s, sec, until = () => false) {
  for (let i = 0; i < Math.round(sec / DT) && s.phase === "live" && !until(s); i++) step(s);
  return s;
}
function go(s, x, y, sec, pace, until) {
  steer(s, x, y, pace);
  return wait(s, sec, until);
}
const within = (v, lo, hi, what) => assert.ok(v >= lo && v <= hi, `${what}: ${v} not in ${lo}..${hi}`);
const tuned = (over, fn) => {
  const was = { ...DEFEND };
  Object.assign(DEFEND, over);
  try {
    return fn();
  } finally {
    Object.assign(DEFEND, was);
  }
};
// Alone on the field at the top of the drop, with room ahead.
function alone() {
  const s = snap();
  for (const d of s.defense) d.down = 99;
  s.rushers = [];
  s.hitchN = 1e9;
  wait(s, s.drop.setTime + 0.3);
  s.qb.y = s.los - 25;
  s.setPoint = { x: s.qb.x, y: s.qb.y };
  return s;
}
const set = (more, o) => {
  const s = snap(more, o);
  return wait(s, s.drop.setTime + 0.2);
};

test("his feet are his once the snap has reached him", () => {
  const s = snap();
  assert.equal(s.physics, 2);
  within(freeFrom(s) - s.clock.snap, 0, 0.15, "after the catch");
  steer(s, 1, 0);
  wait(s, 2, (q) => !!q.free);
  within(s.free.since - freeFrom(s), 0, 0.05, "opens");
  const c = snap({ formation: "ucDoubles" });
  assert.ok(freeFrom(c) >= c.clock.snap);
  wait(c, 1, freeReady);
  assert.ok(freeReady(c));
});

test("he answers at once and builds speed with weight", () => {
  const s = alone();
  go(s, 0, 1, DT);
  within(speed(s.qb), 0.8, 2, "first step");
  assert.ok(s.qb.kin.want > 2, "kin.want shows what he is after");
  const top = 8 * FREE.pace;
  const t0 = s.t - DT;
  go(s, 0, 1, 2, undefined, (q) => speed(q.qb) >= 0.9 * top);
  within(s.t - t0, 0.75, 1.0, "to 90%");
  go(s, 0, 1, 0.6);
  within(speed(s.qb), top - 0.05, top + 0.05, "top speed");
  const y = s.qb.y;
  go(s, 0, 0, 0.8);
  assert.equal(speed(s.qb), 0);
  within(s.qb.y - y, 1.7, 2.6, "stopping distance");
  assert.equal(s.qb.kin.want, 0);
});

test("a quick tap is a pocket step and wiggling doesn't stall him", () => {
  const s = alone();
  const x = s.qb.x;
  go(go(s, 1, 0, 0.08), 0, 0, 0.8);
  within(s.qb.x - x, 0.6, 1.0, "tap");
  const w = alone();
  for (let i = 0; i < 10; i++) go(w, i % 2 ? 0.4 : -0.4, 1, 0.15);
  assert.ok(speed(w.qb) > 5.5, `wiggling at ${speed(w.qb)}`);
});

test("taking over in the middle of a hitch ends it smoothly", () => {
  const s = snap({}, { rush: false });
  wait(s, 5, (q) => !!q.hitch && q.t > q.hitch.t0 + 0.25);
  assert.ok(s.hitch, "a hitch under way");
  const h = s.hitches[s.hitches.length - 1];
  const t1 = h.t1;
  let { vx, vy } = s.qb;
  steer(s, 1, 0);
  for (let i = 0; i < 30; i++) {
    step(s);
    assert.ok(Math.hypot(s.qb.vx - vx, s.qb.vy - vy) <= FREE.push + 0.5, "no jump in pace");
    ({ vx, vy } = s.qb);
  }
  assert.equal(s.hitch, null);
  assert.ok(h.t1 < t1 && h.t1 >= h.t0);
});

test("stepping through the end of the drop hands over without a jump", () => {
  for (const [x, y] of [[1, 0], [0, 1], [-0.7, -0.7]]) {
    const s = snap({ formation: "ucDoubles" }, { rush: false });
    wait(s, 3, (q) => q.t > q.drop.setTime - 0.3);
    steer(s, x, y, 0.3);
    let { vx, vy } = s.qb;
    let most = 0;
    for (let i = 0; i < 40; i++) {
      step(s);
      if (i > 0) most = Math.max(most, Math.hypot(s.qb.vx - vx, s.qb.vy - vy));
      ({ vx, vy } = s.qb);
    }
    assert.ok(s.qbSet && !s.free.ride);
    assert.ok(most < 1, `${x},${y} changed ${most} yd/s in a tick`);
  }
});

test("an escape from pressure gets a way out for its first steps, once a snap", () => {
  tuned({ pressed: 99 }, () => {
    const s = set({}, { rush: false });
    go(s, 1, 0, 0.3);
    const D = s.free.def;
    assert.ok(D.dodge > 0.9 && D.awake === null);
    const r = s.rushers[0];
    assert.ok(freeMiss(s, r) > DEFEND.pocketMiss);
    D.dodged = DEFEND.bDodgeFor;
    wait(s, DT);
    assert.equal(D.dodge, 0);
    const up = go(set({}, { rush: false }), 0, 1, 0.3);
    assert.ok(up.free.def.dodge > 0 && up.free.def.dodge < 0.9, "less of it straight up");
    const light = go(set({}, { rush: false }), 1, 0, 0.3, 0.2);
    assert.equal(light.free.def.dodge, 0, "none for a light step");
  });
  const calm = go(set({}, { rush: false }), 1, 0, 0.3);
  assert.equal(calm.free.def.dodge, 0, "none in a clean pocket");
});

test("he slips by a rusher his blocker still holds", () => {
  const s = go(set({}, { rush: false }), 1, 0, 0.3);
  const r = s.rushers[0];
  r.rush.phase = "engaged";
  assert.ok(freeSlips(s, r, 0.7));
  assert.ok(!freeSlips(s, r, 0.3), "not straight through him");
  r.rush.phase = "free";
  assert.ok(!freeSlips(s, r, 0.7));
});

test("rolling out flat from the top of the drop, a blocker rides his man off the path", () => {
  tuned({ pressed: -99, bPressed: 0 }, () => {
    const roll = (x, y, pace) => go(set({}, { rush: false }), x, y, 0.45, pace);
    const s = roll(1, 0);
    const D = s.free.def;
    assert.ok(D.wash > 0.9 && D.awake === null);
    const r = s.rushers.find((q) => q.rush.edge);
    const b = s.offense.find((q) => q.block);
    Object.assign(r, { down: 0, x: s.qb.x + 2.5, y: s.qb.y + 0.1, vx: 0, vy: 0 });
    Object.assign(r.rush, { phase: "engaged", blockerId: b.id, engagedT: 0, winT: 5 });
    Object.assign(b, { x: r.x - 0.5, y: r.y + 0.3 });
    const y0 = r.y;
    wait(s, 0.2);
    assert.ok(r.y < y0 - 0.05, `an edge level with him goes on past: ${r.y - y0}`);
    assert.ok(r.rush.engagedT >= 0.19, "the block runs on meanwhile");
    D.washed = DEFEND.bWashFor;
    wait(s, DT);
    assert.equal(D.wash, 0, "once a snap");
    assert.equal(roll(1, 0, 0.2).free.def.wash, 0, "none for a walk");
    assert.equal(roll(0.7, 0.7).free.def.wash, 0, "none at an angle");
    const early = snap({}, { rush: false });
    go(early, 1, 0, 1.2);
    assert.ok(early.free.abandoned);
    assert.equal(early.free.def.wash, 0, "none breaking out of the drop");
  });
  tuned({ pressed: 99 }, () => assert.equal(go(set({}, { rush: false }), 1, 0, 0.45).free.def.wash, 0, "none under pressure"));
});

test("blocks give warning before they are shed, and chasers run on their own bodies", () => {
  let warned = 0;
  for (const seed of [1, 2, 3, 4]) {
    const s = set({ seed });
    go(s, 1, 0, 2, 1, (q) => q.free && q.free.def && q.free.def.awake !== null);
    const D = s.free && s.free.def;
    if (!D || D.awake === null) continue;
    wait(s, 0.1);
    for (const r of s.rushers) {
      const m = D.men[r.id];
      if (r.rush.phase !== "engaged" || !m || m.shedAt === null) continue;
      if (r.rush.shedAt !== null && r.rush.shedAt > s.t) warned++;
      if (D.side) assert.equal(r.rush.winSide, D.side);
    }
    go(s, 1, 0.3, 1.2, 1);
    for (const r of s.rushers) {
      assert.equal(r.attrs.body, 2);
      assert.ok(speed(r) <= r.attrs.speed * 1.06, `${r.id} at ${speed(r)}`);
    }
  }
  assert.ok(warned > 0);
});

test("a runner's hard cut and the tackle that ends his run are on the record", () => {
  const s = alone();
  go(s, 0, 1, 6, undefined, (q) => q.qbRunner);
  go(s, 0, 1, 0.5);
  go(s, -1, 0, 0.6);
  const m = s.moves.find((q) => q.id === s.qb.id);
  assert.ok(m, "a cut recorded");
  assert.equal(m.kind, "cut");
  assert.equal(m.side, 1, "to his left");
  assert.ok(m.t1 > m.t0);

  tuned({ runMiss: 0, runMissSide: 0, missBig: 0, bust: 0 }, () => {
    const q = alone();
    go(q, 0, 1, 6, undefined, (z) => z.qbRunner);
    go(q, 0, 1, 0.5);
    const d = q.defense[q.defense.length - 1];
    Object.assign(d, { down: 0, x: q.qb.x + 0.5, y: q.qb.y + 0.6, vx: 0, vy: 0, blockedUntil: 0 });
    wait(q, 0.2, (z) => !!z.tackle);
    assert.ok(q.tackle && q.tackle.carrier === q.qb.id);
    const T = q.tackle;
    within(Math.hypot(T.spot.x - T.at.x, T.spot.y - T.at.y), 0, 2.5, "ground after contact");
    assert.equal(q.free.top, 0);
    wait(q, 3);
    assert.equal(q.result.kind, "scramble");
  });
});

test("a miss behind the line is recorded and a sack's struggle isn't held against him", () => {
  tuned({ pressed: 99, bPocket: 5, graceMax: 1 }, () => {
    const s = set({}, { rush: false });
    go(s, 1, 0, 0.3);
    const r = s.rushers[0];
    Object.assign(r, { down: 0, x: s.qb.x + 0.5, y: s.qb.y + 0.3 });
    r.rush.phase = "free";
    step(s);
    assert.ok(r.missed && r.down > 0.6);
    assert.equal(s.misses[s.misses.length - 1].id, r.id);
    assert.equal(s.moves[s.moves.length - 1].id, s.qb.id);
    // Down, he doesn't slide on.
    Object.assign(r, { vx: -8, vy: 0 });
    wait(s, 0.3);
    assert.ok(Math.hypot(r.vx, r.vy) < 5, "slowed on the ground");
    // Now he is caught.
    Object.assign(r, { down: 0, x: s.qb.x - 0.5, y: s.qb.y });
    wait(s, 0.1, (q) => !!q.tackle);
    const T = s.tackle;
    assert.equal(T.kind, "sack");
    assert.ok(T.spot.y <= s.los);
    s.free.footwork.dodge = { t: T.t0 - 1, pressure: "muddy", ttc: 0.8, rusherId: r.id };
    wait(s, 3);
    assert.equal(s.result.kind, "sack");
    assert.ok(dodgeAt(s, T.t0 + 5), "counted from contact");
  });
});

test("pursuers gather, keep their gaits current and bring him down", () => {
  let gathered = 0;
  let down = 0;
  for (const seed of [3, 5, 8, 11, 13]) {
    const s = set({ seed }, { rush: false });
    go(s, seed % 2 ? 0.6 : -0.6, 1, 9, 1);
    assert.equal(s.phase, "dead");
    if (s.tackle) down++;
    gathered += s.breakdowns.length;
    for (const d of s.defense) {
      if (!d.cover) continue;
      const g = d.cover.gaits;
      for (let i = 1; i < g.length; i++) assert.ok(g[i].t >= g[i - 1].t);
    }
  }
  assert.ok(down >= 4, `${down} tackled`);
  assert.ok(gathered > 0, "someone gathered");
});

test("a tackler meeting him head on breaks down and closes at a speed he can tackle at", () => {
  const meet = () => {
    const s = alone();
    // Near enough the line that they meet well before the whistle.
    s.qb.y = s.los - 12;
    s.setPoint = { x: s.qb.x, y: s.qb.y };
    go(s, 0, 1, 6, undefined, (q) => q.qbRunner);
    go(s, 0, 1, 0.8);
    const d = s.defense[s.defense.length - 1];
    Object.assign(d, { down: 0, x: s.qb.x + 0.3, y: s.qb.y + 16, vx: 0, vy: -7, blockedUntil: 0 });
    let least = 1;
    wait(s, 3, (q) => {
      if (!q.tackle) least = Math.min(least, q.free.def.brace);
      return !!q.tackle;
    });
    assert.ok(s.tackle && s.tackle.by === d.id, "he is tackled");
    const close = s.tackle.close;
    wait(s, 3);
    return { close, least, past: d.y < s.qb.y - 0.3 };
  };
  tuned({ runMiss: 0, runMissSide: 0, missBig: 0, bust: 0 }, () => {
    const now = meet();
    within(now.close, 2, 10, "closing speed");
    assert.ok(now.least < 1, "the runner gathers too");
    assert.ok(!now.past, "the tackler stays on his side");
    const wild = tuned({ bControlAt: -5, bBrace: 1 }, meet);
    assert.ok(wild.close > now.close + 2, `${wild.close} without gathering, ${now.close} with`);
  });
});

test("tacklers gather for a quarterback who kept it on a zone read too", () => {
  const covers = ["cover3", "cover1", "cover2", "cover4", "cover6", "tampa2"];
  const keeps = () => {
    const close = [];
    const yds = [[], []];
    let gathered = 0;
    for (let i = 0; i < 24; i++) {
      const s = snap({ seed: 500 + i * 61, formation: i % 2 ? "gunTrips" : "gunDoubles", concept: "zoneRead", kill: "zoneRead", coverage: covers[i % covers.length], runCredibility: 0.6 });
      wait(s, 3, (q) => q.t >= q.drop.mesh - 0.15);
      assert.ok(command(s, { type: "keep" }));
      wait(s, 12, (q) => !!q.tackle);
      if (s.tackle && s.endCrash) {
        close.push(s.tackle.close);
        gathered += s.breakdowns.length;
      }
      wait(s, 5);
      assert.equal(s.phase, "dead");
      yds[s.endCrash ? 1 : 0].push(s.result.yards || 0);
    }
    const avg = (a) => a.reduce((x, y) => x + y, 0) / a.length;
    return { close: avg(close), gathered, edge: avg(yds[1]) - avg(yds[0]) };
  };
  const now = keeps();
  const wild = tuned({ bControlAt: -5 }, keeps);
  assert.ok(now.gathered > 0, "someone gathered");
  within(now.close, 3, 10, "closing speed");
  assert.ok(wild.close > now.close + 2, `${wild.close} without gathering, ${now.close} with`);
  assert.ok(now.edge > 2, `keeping on a crash gains ${now.edge} more than on a sit`);
});

test("a step up early in the drop isn't taken for a climb into the line", () => {
  for (const seed of [1, 2, 3, 4]) {
    const s = wait(snap({ seed, formation: "ucDoubles" }), 3, freeReady);
    let most = 0;
    const watch = (q) => {
      if (q.free && q.free.broke === null) most = Math.max(most, q.pocket.up);
      return q.t >= q.drop.setTime;
    };
    go(s, 0, 1, 0.6, 0, watch);
    go(s, 0, 0, 4, undefined, watch);
    assert.ok(s.free, "he steered");
    assert.equal(most, 0, `seed ${seed}`);
  }
});

test("a steered play runs the same without p.kin, as answer keys run it", () => {
  const play = (bare) => {
    const s = snap({ seed: 7 });
    if (bare) for (const p of [...s.offense, ...s.defense]) if (p.kin) p.kin = null;
    wait(s, s.drop.setTime + 0.2);
    go(s, 1, 0.2, 1.2);
    go(s, 0.4, 1, 6);
    return JSON.stringify([s.result, s.defense.map((d) => [d.x, d.y, d.cover && d.cover.openT, d.cover && d.cover.gaits])]);
  };
  assert.equal(play(true), play(false));
});
