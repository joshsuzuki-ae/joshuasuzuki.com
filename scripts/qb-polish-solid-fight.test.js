// The fight inside every block (qb/js/sim/line-fight.js, solid-fight.js, line-late.js).
import test from "node:test";
import assert from "node:assert/strict";
import { createSnap, command, step, autoThrowType, earliestRelease } from "../qb/js/sim/engine.js";
import { KNOBS } from "../qb/js/sim/knobs.js";
import { FIELD_WIDTH } from "../qb/js/sim/field.js";
import { createRunFilm } from "../qb/js/sim/run-film.js";
import { copySnap } from "../qb/js/sim/oracle-replay.js";
import { markStudied } from "../qb/js/sim/unseen.js";
import { fightAt, fightNow, fightHelpAt } from "../qb/js/sim/solid-read.js";
import { FIGHT, fightStep, liftFights, endFights, truePos, asSeen } from "../qb/js/sim/line-fight.js";
import { FIGHT_RULES } from "../qb/js/sim/solid-fight.js";
import { LATE } from "../qb/js/sim/line-late.js";

const DT = 1 / 60;
const FP = { protectionCalls: true, scramble: true, fullCall: true, freeScramble: true, screenRules: true, playerEyes: false };
const KINDS = ["drive", "anchor", "club", "swim", "rip", "pull", "reset", "lean"];
const apart = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
const offOf = (s, id) => (s.fightSim && s.fightSim.men.find((m) => m.id === id)) || { x: 0, y: 0, vx: 0, vy: 0 };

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
  }
}

let held = null;
function holds() {
  if (held) return held;
  held = [];
  const plays = [["verts", "gunDoubles", "cover3"], ["dagger", "gunTrey", "cover1Blitz"], ["mesh", "gunTrips", "cover2"], ["yankee", "iPro", "cover4"], ["stick", "gunDoubles", "fireZone"], ["curlFlat", "aceTwins", "cover1"]];
  plays.forEach(([c, f, cov], i) => {
    const seen = {}, wins = [], tracks = {}, swings = [];
    let closest = 9, nearQb = 0, fast = 0;
    const s = play(snap(c, f, cov, 900 + i * 13, i % 2 ? FP : {}), (s) => {
      if (s.phase !== "live" || s.tackle) return;
      for (const d of s.rushers) {
        const rs = d.rush;
        const h = (seen[d.id] ||= { L: [], was: rs.phase, by: null });
        if (rs.phase === "engaged") {
          h.L.push({ t: s.t, at: rs.shedAt, side: rs.winSide });
          h.by = rs.blockerId;
        } else if (rs.phase === "free" && h.was === "engaged" && h.L.length > 60 && rs.shedAt != null && Math.abs(rs.shedAt - s.t) < 0.05) wins.push({ id: d.id, t: s.t, then: h.L[h.L.length - 48], last: h.L[h.L.length - 1] });
        if (rs.phase === "free" && h.by) closest = Math.min(closest, apart(d, s.byId[h.by]));
        h.was = rs.phase;
      }
      if (!s.fightSim) return;
      for (const m of s.fightSim.men) {
        const p = s.byId[m.id];
        fast = Math.max(fast, Math.hypot(m.vx, m.vy));
        if (p.side === "D" && apart(p, s.qb) < 1.5) nearQb = Math.max(nearQb, Math.hypot(m.x, m.y));
      }
      for (const g of s.fightSim.live) {
        const m = offOf(s, g.on);
        (tracks[g.on + g.t0] ||= []).push([m.x, m.y]);
      }
    });
    for (const T of Object.values(tracks)) for (let k = 0; k + 60 <= T.length; k += 60) {
      const W = T.slice(k, k + 60);
      const span = (j) => Math.max(...W.map((w) => w[j])) - Math.min(...W.map((w) => w[j]));
      swings.push(Math.hypot(span(0), span(1)));
    }
    held.push({ s, wins, tracks: Object.values(tracks), swings, closest, nearQb, fast });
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
  assert.ok(mid > 0.12 && mid < 0.45, `median swing ${mid.toFixed(2)} yd a second`);
  for (const h of holds()) {
    assert.ok(h.fast <= FIGHT.hurryTop + 0.05, `offset moves at ${h.fast.toFixed(2)} yd/s`);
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
});

// One pair standing still, worked by the fight alone.
function staged(seed, b, d, help) {
  const s = snap("verts", "gunDoubles", "cover3", seed);
  const B = s.offense.find((p) => p.pos === b), D = s.defense.find((p) => p.pos === d), H = s.offense.find((p) => p.pos === "OL" && p !== B);
  Object.assign(s.qb, { x: 26, y: 20, vx: 0, vy: 0 });
  Object.assign(B, { x: 26, y: 30, vx: 0, vy: 0 });
  Object.assign(D, { x: 26, y: 30.9, vx: 0, vy: 0, rush: null, blockedUntil: 0 });
  Object.assign(H, { x: 26.8, y: 30.2, vx: 0, vy: 0 });
  s.blocks = [{ by: B.id, on: D.id, t0: s.t, t1: null, kind: "pass" }];
  if (help) s.blocks.push({ by: H.id, on: D.id, t0: s.t, t1: null, kind: "double" });
  let sum = 0, n = 0;
  const tick = () => {
    s.t += DT;
    liftFights(s);
    fightStep(s, DT, "play");
    for (const p of [B, D, H]) {
      p.x += p.vx * DT;
      p.y += p.vy * DT;
    }
  };
  for (let i = 0; i < 180; i++) {
    tick();
    if (i > 60) {
      sum += D.y - 30.9;
      n++;
    }
  }
  return { s, B, D, ground: sum / n, tick };
}

test("the heavier side and a double team win ground", () => {
  const over = (b, d, help) => mean([1, 2, 3, 4, 5, 6, 7, 8].map((k) => staged(k, b, d, help).ground));
  const heavy = over("OL", "LB"), light = over("RB", "DL"), even = over("OL", "DL"), two = over("OL", "DL", true);
  assert.ok(heavy > even + 0.05 && even > light + 0.05, `${heavy} ${even} ${light}`);
  assert.ok(two > even + 0.08, `${two} ${even}`);
});

test("truePos and asSeen give where a man is seen; the offset comes off after the hold", () => {
  const { s, B, D, tick } = staged(3, "OL", "LB");
  const seen = { x: D.x, y: D.y };
  assert.ok(Math.abs(seen.y - 30.9) > 0.02);
  liftFights(s);
  assert.ok(Math.abs(D.y - 30.9) < 1e-9 && Math.abs(B.y - 30) < 1e-9);
  const at = truePos(s, D);
  assert.ok(apart(at, seen) < 1e-9 && Math.abs(at.vy) < 1e-9);
  assert.ok(asSeen(s, (q, p) => apart(p, seen), D) < 1e-9);
  assert.ok(Math.abs(D.y - 30.9) < 1e-9);
  s.blocks[0].t1 = s.t;
  for (let i = 0; i < 240; i++) tick();
  assert.ok(Math.abs(D.y - 30.9) < 0.015);
  endFights(s);
  assert.ok(s.fights.every((f) => f.t1 !== null));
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
  assert.equal(end(copy), want);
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
