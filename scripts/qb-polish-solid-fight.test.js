// The fight inside every block (qb/js/sim/line-fight.js, solid-fight.js, line-late.js).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createSnap, command, step, autoThrowType, earliestRelease } from "../qb/js/sim/engine.js";
import { KNOBS } from "../qb/js/sim/knobs.js";
import { FIELD_WIDTH } from "../qb/js/sim/field.js";
import { createRunFilm } from "../qb/js/sim/run-film.js";
import { freeReady } from "../qb/js/sim/free-scramble.js";
import { copySnap } from "../qb/js/sim/oracle-replay.js";
import { markStudied, markUnwatched } from "../qb/js/sim/unseen.js";
import { fightAt, fightNow, fightHelpAt, fightSway, fightSways, gapOf } from "../qb/js/sim/solid-read.js";
import { FIGHT, fightStep, endFights } from "../qb/js/sim/line-fight.js";
import { FIGHT_RULES } from "../qb/js/sim/solid-fight.js";
import { LATE } from "../qb/js/sim/line-late.js";
import { SETTLE } from "../qb/js/sim/run-block.js";
import { createSwayed } from "../qb/js/gameday/fight-sway.js";
import { parseClips } from "../qb/js/gameday/captured.js";
import { momentOf } from "../qb/js/gameday/motion.js";
import { resolveTheme } from "../qb/js/render/teams.js";
import { bodyMoment } from "../qb/js/render/body-moment.js";
import { replayViewState } from "../qb/fp/js/view.js";
import { createDriver } from "../qb/gfx/anim/driver.js";
import { createDirector } from "../qb/gfx/anim/pairs/director.js";
import { APPROACHES, init } from "../qb/gfx/anim/pairs/approaches/index.js";

const DT = 1 / 60;
const FP = { protectionCalls: true, scramble: true, fullCall: true, freeScramble: true, screenRules: true, playerEyes: false };
const KINDS = ["drive", "anchor", "club", "swim", "rip", "pull", "reset", "lean"];
const apart = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
const off = (o) => Math.hypot(o.x, o.y);

function snap(concept, formation, coverage, seed, more = {}) {
  const s = createSnap({ seed, knobs: KNOBS, los: 35, ballX: FIELD_WIDTH / 2, dir: seed % 2 ? -1 : 1, down: 2, togo: 8, formation, concept, kill: concept, coverage, auto: true, motion: null, ...more });
  command(s, { type: "snap" });
  assert.equal(s.phase, "live");
  return s;
}
function play(s, each = () => {}, throwAt = Infinity) {
  let thrown = false;
  for (let k = 0; k < 1500 && s.phase !== "dead"; k++) {
    if (!thrown && s.phase === "live" && s.t >= throwAt) thrown = !!command(s, { type: "throw", id: s.reads[0].id, throwType: autoThrowType(s, s.byId[s.reads[0].id]) });
    step(s);
    each(s);
  }
  if (s.run && s.result.kind === "run") {
    const film = createRunFilm(s);
    for (let k = 0; k < 1200 && !film.step(DT); k++) each(s);
  }
  return s;
}

// Most reversals inside one second, as the shared kit counts them.
function reversals(T) {
  const at = [];
  let ax = 0, ay = 0, most = 0;
  for (let i = 6; i < T.length; i += 6) {
    const dx = T[i][0] - T[i - 6][0], dy = T[i][1] - T[i - 6][1];
    if (Math.hypot(dx, dy) > 0.03 && Math.hypot(ax, ay) > 0.03 && dx * ax + dy * ay < 0) {
      at.push(i);
      while (i - at[0] >= 60) at.shift();
      most = Math.max(most, at.length);
    }
    ax = dx;
    ay = dy;
  }
  return most;
}

function checkRecords(s) {
  assert.ok(s.fights.length > 0, `${s.setup.concept}: fights recorded`);
  for (const b of s.blocks) {
    if (b.t1 - b.t0 < 0.05) continue;
    const mid = (b.t0 + b.t1) / 2;
    assert.ok(s.fights.some((f) => f.on === b.on && f.t0 <= mid && f.t1 >= mid), `${s.setup.concept}: a fight for ${b.by} on ${b.on}`);
  }
  for (const f of s.fights) {
    assert.ok(f.t1 !== null && f.t1 >= f.t0, "closed by the whistle");
    assert.ok(f.jolt >= 0 && f.jolt <= 1);
    assert.equal(f.track.length % 4, 0);
    assert.ok(f.track.length >= 4);
    for (let i = 0; i < f.track.length; i++) assert.ok(i % 4 === 3 ? f.track[i] >= 0 : Math.abs(f.track[i]) <= 1);
    assert.ok(Math.abs(f.beats[0].t - f.t0) < 0.01);
    f.beats.forEach((e, i) => {
      assert.ok(KINDS.includes(e.kind) && [-1, 0, 1].includes(e.dir) && e.force >= 0 && e.force <= 1);
      assert.ok(e.dur >= 0.4 - 1e-6 && e.dur <= 0.8 + 1e-6, `beat of ${e.dur} s`);
      assert.ok(e.by === f.by || e.by === f.on || s.byId[e.by].side === "O");
      if (i) assert.ok(e.t > f.beats[i - 1].t && e.t <= f.beats[i - 1].t + f.beats[i - 1].dur + 0.12, "beats follow one another");
    });
    if (f.help) assert.equal(fightHelpAt(f, (f.helpT0 + f.helpT1) / 2), f.help);
    if (f.t1 - f.t0 > 0.2) assert.equal(fightAt(s, f.on, (f.t0 + f.t1) / 2).on, f.on);
    for (const w of f.sway) {
      assert.ok(w.id !== s.qb.id && w.t0 >= f.t0 && w.t1 > w.t0, "sway closed");
      assert.equal(w.path.length % 4, 0);
      assert.deepEqual([...w.path.slice(0, 4), ...w.path.slice(-4)], [0, 0, 0, 0, 0, 0, 0, 0]);
      for (let i = 0; i < w.path.length; i += 4) assert.ok(Math.hypot(w.path[i], w.path[i + 1]) < 0.36, "modest sway");
    }
  }
}

let held = null;
function holds() {
  if (held) return held;
  held = [];
  const plays = [["verts", "gunDoubles", "cover3"], ["dagger", "gunTrey", "cover1Blitz"], ["mesh", "gunTrips", "cover2"], ["yankee", "iPro", "cover4"], ["stick", "gunDoubles", "fireZone"], ["curlFlat", "aceTwins", "cover1"]];
  plays.forEach(([c, f, cov], i) => {
    const seen = {}, wins = [], tracks = {}, swings = [], frames = [];
    let mid = null, passed = 0, crossed = 0, closest = 9, nearQb = 0, fast = 0, into = 0, jump = 0, was = new Map();
    const s = play(snap(c, f, cov, 900 + i * 13, i % 2 ? FP : {}), (s) => {
      const men = [...s.offense, ...s.defense], now = fightSways(s, s.t);
      frames.push({ t: s.t, phase: s.phase, men: men.map((p) => [p.x, p.y, p.vx, p.vy]), sway: now });
      // The snap as it stood then, while its blocks still hold.
      if (!i && !mid && frames.length > 1 && [...now.values()].some((o) => off(o) > 0.15)) mid = copySnap(s);
      for (const [id, o] of now) {
        const q = was.get(id) || { x: 0, y: 0 };
        jump = Math.max(jump, apart(o, q));
        fast = Math.max(fast, Math.hypot(o.vx, o.vy));
        if (frames.length % 6) continue;
        const p = s.byId[id], g = fightAt(s, id, s.t, 0.7);
        for (const r of men) {
          if (r === p || (g && [g.by, g.on, g.help].includes(r.id))) continue;
          const w = now.get(r.id) || { x: 0, y: 0 };
          into = Math.max(into, Math.min(apart(p, r), gapOf(p, r)) - Math.hypot(p.x + o.x - r.x - w.x, p.y + o.y - r.y - w.y));
        }
      }
      was = now;
      if (s.phase !== "live" || s.tackle) return;
      for (const d of s.rushers) {
        const rs = d.rush;
        const h = (seen[d.id] ||= { L: [], was: rs.phase, by: null });
        if (rs.phase === "engaged") {
          h.L.push({ t: s.t, at: rs.shedAt, side: rs.winSide });
          h.by = rs.blockerId;
        } else if (rs.phase === "free" && h.was === "engaged" && h.L.length > 60 && rs.shedAt != null && Math.abs(rs.shedAt - s.t) < 0.05) wins.push({ id: d.id, t: s.t, then: h.L[h.L.length - 48], last: h.L[h.L.length - 1] });
        if (rs.phase === "free" && h.by) {
          const b = s.byId[h.by];
          closest = Math.min(closest, apart(d, b));
          if (rs.round === b.id && b.block && b.block.offOf === d.id) {
            passed++;
            if (rs.roundSide === b.block.offSide) crossed++;
          }
        }
        h.was = rs.phase;
      }
      if (!s.fightSim) return;
      for (const [id, m] of now) {
        const p = s.byId[id];
        if (p.side === "D" && apart(p, s.qb) < 1.5) nearQb = Math.max(nearQb, off(m));
      }
      for (const g of s.fightSim.live) {
        const m = now.get(g.on) || { x: 0, y: 0 };
        (tracks[g.on + g.t0] ||= []).push([m.x, m.y]);
      }
    });
    for (const T of Object.values(tracks)) for (let k = 0; k + 60 <= T.length; k += 60) {
      const W = T.slice(k, k + 60);
      const span = (j) => Math.max(...W.map((w) => w[j])) - Math.min(...W.map((w) => w[j]));
      swings.push(Math.hypot(span(0), span(1)));
    }
    held.push({ s, mid, wins, frames, tracks: Object.values(tracks), swings, passed, crossed, closest, nearQb, fast, into, jump });
  });
  return held;
}

test("every block in every family has a fight on record", () => {
  for (const { s } of holds()) checkRecords(s);
  checkRecords(play(snap("zoneRun", "gunDoubles", "cover3", 77, { ...FP, kill: "stick", runType: "insideZone", motionRate: 0 })));
  checkRecords(play(snap("rbScreen", "gunDoubles", "cover3", 78, FP)));
  checkRecords(play(snap("rpoSlants", "gunTrips", "cover2", 79, FP)));
  assert.ok(holds().some(({ s }) => s.fights.some((f) => f.help)), "double teams are in");
});

test("pairs push and give smoothly, and give the offset up near the quarterback", () => {
  const swings = holds().flatMap((h) => h.swings).sort((a, b) => a - b);
  const mid = swings[swings.length >> 1];
  assert.ok(mid > 0.1 && mid < 0.35, `median swing ${mid.toFixed(2)} yd a second`);
  for (const h of holds()) {
    assert.ok(h.fast <= FIGHT.hurryTop + 0.3, `offset moves at ${h.fast.toFixed(2)} yd/s`);
    assert.ok(h.jump < 0.04, `offset jumps ${h.jump.toFixed(3)} yd in a step`);
    assert.ok(h.into < 0.15, `swayed ${h.into.toFixed(2)} yd into a third man`);
    assert.ok(h.nearQb < 0.08, `offset ${h.nearQb.toFixed(2)} by the quarterback`);
    for (const T of h.tracks) assert.ok(reversals(T) < 3, "no wobble");
  }
});

test("a win is foretold, trends the winner's way and goes round the blocker", () => {
  const wins = holds().flatMap((h) => h.wins.map((w) => ({ ...w, s: h.s })));
  assert.ok(wins.length >= 4);
  for (const w of wins) {
    assert.ok(Math.abs(w.then.at - w.t) < 0.25, `foretold ${w.then.at} for ${w.t}`);
    assert.ok(w.then.side && w.then.side === w.last.side);
  }
  const long = wins.map((w) => w.s.fights.find((f) => f.on === w.id && Math.abs(f.t1 - w.t) < 0.05)).filter((f) => f && f.t1 - f.t0 > 1.6);
  assert.ok(long.length >= 2);
  assert.ok(mean(long.map((f) => fightNow(f, f.t1 - 0.1).lev)) < -0.4);
  assert.ok(mean(long.map((f) => fightNow(f, f.t1 - 0.1).push)) < mean(long.map((f) => fightNow(f, f.t1 - 1.4).push)) - 0.4);
  for (const h of holds()) assert.ok(h.closest > 0.5, `winner came ${h.closest.toFixed(2)} yd from his blocker`);
  assert.ok(holds().some((h) => h.passed > 0));
  for (const h of holds()) assert.equal(h.crossed, 0, "the winner takes the side his blocker leaves open");
});

// One pair standing still with the field to itself, worked by the fight alone.
function staged(seed, b, d, help, third = false) {
  const s = snap("verts", "gunDoubles", "cover3", seed);
  const B = s.offense.find((p) => p.pos === b), D = s.defense.find((p) => p.pos === d), H = s.offense.find((p) => p.pos === "OL" && p !== B);
  const T = s.defense.find((p) => p.pos === "DL" && p !== D);
  [...s.offense, ...s.defense].forEach((p, i) => Object.assign(p, { x: 2 + i * 2, y: 80, vx: 0, vy: 0, rush: null, blockedUntil: 0 }));
  Object.assign(s.qb, { x: 26, y: 20 });
  Object.assign(B, { x: 26, y: 30 });
  Object.assign(D, { x: 26, y: 30.9 });
  if (help) Object.assign(H, { x: 26.8, y: 30.2 });
  if (third) Object.assign(T, { x: 26, y: 30.9 + gapOf(D, T) });
  s.blocks = [{ by: B.id, on: D.id, t0: s.t, t1: null, kind: "pass" }];
  if (help) s.blocks.push({ by: H.id, on: D.id, t0: s.t, t1: null, kind: "double" });
  let sum = 0, n = 0, most = -9;
  const tick = () => {
    s.t += DT;
    fightStep(s, DT, "play");
  };
  for (let i = 0; i < 180; i++) {
    tick();
    const o = fightSway(s, D.id);
    most = Math.max(most, o.y);
    if (i > 60) {
      sum += o.y;
      n++;
    }
  }
  return { s, B, D, T, ground: sum / n, most, tick };
}

test("the heavier side and a double team win ground", () => {
  const over = (b, d, help) => mean([1, 2, 3, 4, 5, 6, 7, 8].map((k) => staged(k, b, d, help).ground));
  const heavy = over("OL", "LB"), light = over("RB", "DL"), even = over("OL", "DL"), two = over("OL", "DL", true);
  assert.ok(heavy > even + 0.04 && even > light + 0.04, `${heavy} ${even} ${light}`);
  assert.ok(two > even + 0.05, `${two} ${even}`);
});

test("the sway is on the record only, and keeps off a third man", () => {
  const { s, B, D, tick } = staged(3, "OL", "LB");
  assert.deepEqual([B.x, B.y, D.x, D.y, D.vx, D.vy], [26, 30, 26, 30.9, 0, 0]);
  const o = fightSway(s, D.id);
  assert.ok(off(o) > 0.02);
  assert.ok(apart(fightSways(s, s.t).get(D.id), o) < 1e-12);
  assert.equal(off(fightSway(s, D.id, 0)), 0);
  assert.equal(off(fightSway({}, D.id, 1)), 0);
  assert.equal(fightSways({ ...s, physics: undefined }, s.t).size, 0);
  // An end nobody foresaw eases off.
  s.blocks[0].t1 = s.t;
  let was = o;
  for (let i = 0; i < 60; i++) {
    tick();
    const now = fightSway(s, D.id);
    assert.ok(apart(now, was) < 0.04);
    was = now;
  }
  assert.equal(off(was), 0);
  endFights(s);
  assert.ok(s.fights.every((f) => f.t1 !== null));
  for (const k of [1, 2, 3, 4]) assert.ok(staged(k, "OL", "LB", false, true).most < 0.06, "into the man behind him");
});

test("the sway is gone by the time a foreseen hold ends", () => {
  const { s, D, tick } = staged(3, "OL", "LB");
  D.blockedUntil = s.t + 1;
  for (let i = 0; i < 60; i++) tick();
  assert.ok(off(fightSway(s, D.id)) < 1e-6);
  const ends = holds().flatMap((h) => h.s.fights.filter((f) => f.sway.length).map((f) => off(fightSway(h.s, f.on, f.t1))));
  assert.ok(ends.length > 10 && ends.filter((e) => e < 0.02).length >= 0.9 * ends.length, `${ends.filter((e) => e >= 0.02).length} of ${ends.length} ends still swayed`);
});

test("twists and boot ends keep to their own paths", () => {
  const make = (more) => {
    const s = createSnap({ knobs: KNOBS, los: 50, ballX: FIELD_WIDTH / 2, dir: 1, down: 1, togo: 10, coverage: "cover3", auto: true, ...more });
    command(s, { type: "snap" });
    return s;
  };
  // About one snap in four has a twist: take the first four.
  let twists = 0;
  for (let seed = 2; seed <= 100 && twists < 4; seed++) {
    const s = make({ seed, formation: "ucDoubles", concept: "verts", kill: "smash", scramble: true, freeScramble: true });
    const r = s.rushers.find((d) => d.rush.crash);
    if (!r) continue;
    twists++;
    const run = (n, until = () => false) => {
      for (let i = 0; i < n && s.phase === "live" && !until(); i++) {
        step(s);
        if (r.rush.phase === "approach") assert.ok(!r.rush.round, "the crossing is left to the twist");
      }
    };
    run(120, () => freeReady(s));
    // Step away from him: toward him, he now and then runs wide of the tackle.
    command(s, { type: "move", x: -r.rush.side, y: 0, manual: true });
    run(15);
    command(s, { type: "move", x: 0, y: 0, manual: true });
    run(72);
    assert.notEqual(r.rush.phase, "approach", `seed ${seed}: ${apart(r, s.byId[r.rush.blockerId]).toFixed(1)} yd off his blocker`);
  }
  assert.equal(twists, 4, "four snaps with a twist");
  // One end who contains and one who chases the fake.
  const kinds = new Set();
  for (let seed = 1; seed <= 40 && kinds.size < 2; seed++) {
    const s = make({ seed, los: 30, formation: "iPro", concept: "paBoot", kill: "stick" });
    const end = s.defense.find((d) => d.rush && (d.rush.contain || d.rush.chaseFake));
    assert.ok(end, `seed ${seed} has a boot end`);
    if (kinds.has(!!end.rush.contain)) continue;
    kinds.add(!!end.rush.contain);
    let at = Infinity;
    while (s.t < 3.4 && s.phase === "live" && at === Infinity) {
      step(s);
      assert.ok(!end.rush.round, "the boot end keeps his path");
      if (apart(end, s.qb) < 1.2) at = s.t;
    }
    assert.ok(end.rush.contain ? at < 3.4 : at > 2.5, `seed ${seed}: there at ${at}`);
  }
  assert.equal(kinds.size, 2, "both kinds of boot end");
});

test("after the throw pairs let go in turn", () => {
  let spread = 0, n = 0;
  for (let i = 0; i < 4; i++) {
    const s = snap("verts", "gunDoubles", "cover3", 300 + i);
    play(s, () => {}, Math.max(earliestRelease(s), s.drop.setTime) + 0.2);
    const kept = s.blocks.filter((b) => b.late === "keep");
    for (const b of s.blocks) assert.ok(b.t1 !== null);
    if (kept.length < 2) continue;
    const ends = kept.map((b) => b.t1 - s.ball.releaseT);
    spread += Math.max(...ends) - Math.min(...ends);
    n++;
  }
  assert.ok(n >= 2 && spread / n > 0.3, `spread ${spread / n}`);
});

test("the shovel's lane stays open", () => {
  let caught = 0, swayed = 0, closest = 9;
  ["cover3", "cover1", "cover2", "cover4"].forEach((cov, i) => {
    const s = snap("shovel", "gunTrey", cov, 410 + i * 7, { runCredibility: 0.6, ...(i % 2 ? FP : {}) });
    const c = s.byId[s.rpoRun.flip];
    assert.ok(s.rpoRun.front && s.rpoRun.front.lane !== null);
    let thrown = false;
    for (let k = 0; k < 1500 && s.phase !== "dead" && !s.tackle; k++) {
      if (!thrown && s.t >= 0.8) thrown = !!command(s, { type: "throw", id: c.id, throwType: autoThrowType(s, c) });
      step(s);
      assert.ok(!s.lateHolds, "the line engine keeps these blocks");
      for (const b of s.blocks) {
        if (b.t1 !== null || b.kind === "stalk") continue;
        for (const p of [s.byId[b.by], s.byId[b.on]]) {
          const g = apart(p, c);
          if (g < 1.6) swayed = Math.max(swayed, off(fightSway(s, p.id)));
          if (s.phase === "yac") closest = Math.min(closest, g);
        }
      }
    }
    if (s.catchKind === "complete") caught++;
  });
  assert.ok(caught >= 2);
  assert.ok(swayed < 0.05, `sway of ${swayed.toFixed(2)} yd beside the shovel's man`);
  assert.ok(closest > 0.5, `came ${closest.toFixed(2)} yd from a held pair`);
});

test("held pairs settle on a long run", () => {
  const run = (on) => {
    SETTLE.on = on;
    let fast = 0, held = 0, early = 0;
    const ends = [];
    try {
      for (const seed of [61, 62, 63]) {
        const s = snap("zoneRun", "aceTwins", "cover3", seed, { ...FP, kill: "stick", runType: "wideZone", motionRate: 0 });
        const watch = () => {
          if (s.struggle || s.tackle || !s.runFit) return;
          for (const m of s.runFit.men) {
            const p = s.byId[m.id];
            if (m.rec < 0 || p.pos !== "OL") continue;
            const v = Math.hypot(p.vx, p.vy);
            if (s.t < 1.2) early += v * DT;
            if (s.t < 2.5) continue;
            held++;
            if (v > 2.5) fast++;
          }
        };
        for (let k = 0; k < 600 && s.phase !== "dead"; k++) {
          step(s);
          watch();
        }
        ends.push(JSON.stringify(s.result));
        const film = createRunFilm(s, { ...s.run, yards: 24 });
        for (let k = 0; k < 900 && !film.step(DT); k++) watch();
      }
    } finally {
      SETTLE.on = true;
    }
    return { share: fast / held, held, early, ends };
  };
  const was = run(false), now = run(true);
  assert.deepEqual(now.ends, was.ends, "the yards are the same");
  assert.ok(was.early > 0 && Math.abs(now.early - was.early) < 0.02 * was.early, "the first stretch keeps its pace");
  assert.ok(now.held > 0.6 * was.held && now.held > 120, `held ${now.held} of ${was.held}`);
  assert.ok(now.share < 0.15 && now.share < 0.5 * was.share, `${now.share.toFixed(2)} of late holds fast, ${was.share.toFixed(2)} before`);
});

test("a copied or unseen snap ends the same; switched off, nothing is recorded", () => {
  const make = () => snap("dagger", "gunTrey", "cover1", 515);
  const end = (s) => {
    play(s);
    return JSON.stringify([s.result, s.defense.map((d) => [d.x, d.y])]);
  };
  const a = make();
  const b = make();
  markStudied(b, 30);
  const c = make();
  for (let i = 0; i < 100; i++) step(c);
  const copy = copySnap(c);
  const want = end(a);
  assert.equal(end(b), want);
  assert.equal(b.fights.length, 0);
  const d = make();
  markUnwatched(d);
  assert.equal(end(copySnap(d)), want);
  assert.equal(end(copy), want);
  assert.deepEqual(copy.fights, a.fights, "a copy fights on the same");
  FIGHT.on = FIGHT_RULES.on = LATE.on = false;
  try {
    const s = make();
    play(s, () => {}, 2.5);
    assert.equal(s.fights.length, 0);
    assert.ok(!s.fightSim && !s.lateHolds);
  } finally {
    FIGHT.on = FIGHT_RULES.on = LATE.on = true;
  }
});

test("live play and replays draw each man on the same spot", async () => {
  const b = fs.readFileSync(new URL("../qb/js/gameday/assets/mocap.bin", import.meta.url));
  const clips = parseClips(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
  const theme = resolveTheme({ playbook: "reid", seedKey: "fight", kickoff: "day", weather: { kind: "clear" } });
  const { s, mid, frames } = holds()[0];
  const men = [...s.offense, ...s.defense];
  const size = (f) => Math.max(0, ...[...f.sway.values()].map(off));
  const k = frames.findIndex((f) => size(f) > 0.15);
  assert.ok(k > 0);
  const F = frames[k];
  men.forEach((p, i) => ([p.x, p.y, p.vx, p.vy] = F.men[i]));
  const tape = { t: F.t, step: k, fraction: 0, phase: F.phase, holding: false };
  assert.ok(Math.abs(momentOf(s, tape).t - F.t) < 1e-9);
  assert.ok(Math.abs(bodyMoment(s, tape, true).t - F.t) < 1e-9);
  const shared = createSwayed();
  shared.frame(momentOf(s, tape), F.t);
  const spots = (frame) => new Map(createDriver(clips, theme, false, false).update({ now: 1, cut: true, theme, ...frame }).list.map((it) => [it.p.id, it]));
  const then = { ...s, t: F.t, phase: F.phase, result: null, tackle: null, carrier: null };
  const views = [spots({ state: then }), spots({ state: s, replay: true, tape }), spots({ state: replayViewState(s, tape), replay: true, tape })];
  for (const p of men) {
    const o = F.sway.get(p.id) || { x: 0, y: 0 };
    assert.ok(apart(shared.get(p.id) || { x: 0, y: 0 }, o) < 1e-9);
    for (const v of views) {
      const it = v.get(p.id);
      assert.ok(Math.hypot(it.ox - p.x - o.x, it.oy - p.y - o.y) < 1e-6, `${p.id} drawn off his spot`);
    }
  }
  // Pairs in contact are told the same spot.
  await init();
  const where = (fights) => {
    const dir = createDirector(APPROACHES.keyed, { clock: true });
    dir.update(DT, { ...mid, fights }, null, { t: F.t });
    return dir.bodies;
  };
  const swayed = where(s.fights), bare = where([]);
  const [id, o] = [...F.sway].find(([id, o]) => off(o) > 0.1 && bare.has(id)) || [];
  assert.ok(id, "a swaying man is drawn in a pair");
  const on = swayed.get(id).pelvis, plain = bare.get(id).pelvis;
  assert.ok(Math.hypot(on[0] - plain[0] - o.x, on[1] - plain[1] - o.y) < 0.05);
});

test("a blitzer nobody blocks gets round the pairs in his lane on time", () => {
  const probes = [["ucDoubles", 101], ["ucDoubles", 1005], ["ucDoubles", 1035], ["iPro", 1035], ["iPro", 1053], ["iPro", 1056], ["gunTrey", 1000], ["gunTrey", 1008]];
  let rounded = 0;
  for (const [formation, seed] of probes) {
    const s = createSnap({ seed, knobs: KNOBS, los: 35, ballX: FIELD_WIDTH / 2, dir: 1, down: 1, togo: 10, formation, concept: "smash", kill: "stick", coverage: "cover0", shownShell: "0", press: false });
    command(s, { type: "snap" });
    let hit = null, closest = 9, round = false;
    for (let k = 0; k < 480 && s.phase !== "dead" && hit === null; k++) {
      step(s);
      if (s.tackle) hit = s.tackle.t0;
      for (const r of s.rushers) {
        if (!r.rush || r.rush.due == null || r.rush.phase !== "free") continue;
        if (r.rush.round) round = true;
        for (const b of s.offense) if (b.pos === "OL") closest = Math.min(closest, apart(r, b));
      }
    }
    if (round) rounded++;
    assert.ok(hit !== null && hit - s.clock.dropEnd <= 1.3, `${formation}/${seed} arrived ${hit - s.clock.dropEnd} s after the drop`);
    assert.ok(closest > 0.5, `${formation}/${seed} came ${closest.toFixed(2)} yd from a lineman`);
  }
  assert.ok(rounded >= 6, `${rounded} blitzers went round a body`);
});
