// Screens on the measured bodies and clock (qb/js/sim/screen-play.js).
import test from "node:test";
import assert from "node:assert/strict";
import { step, CONCEPTS } from "../qb/js/sim/engine.js";
import { onNewClock } from "../qb/js/sim/play-clock.js";
import { SCREEN_HOLD, SCREEN_PLAY, screenHold, screenBody, runsScreenRoute, screenRouteAhead } from "../qb/js/sim/screen-play.js";
import { screenManAhead } from "../qb/js/sim/screen-rules.js";
import { SNAP_OPTIONS } from "../qb/fp/js/options.js";
import { SCREENS, screenSetup, screenSnap, playScreen, optionSetup } from "./qb-sim/screen-snaps.mjs";

const plain = (setup) => {
  const su = { ...setup };
  for (const k of [...Object.keys(SNAP_OPTIONS), "playerEyes"]) delete su[k];
  return su;
};
const onTime = (s) => Math.max(s.screen.rules ? s.screen.rules.readyAt : 0, s.drop.setTime, 0.8) + 0.1;
const median = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
const speed = (p) => Math.hypot(p.vx, p.vy);

// Every screen in both games, thrown on time.
const PLAYED = [];
for (let i = 0; i < 24; i++) {
  for (const fp of [true, false]) {
    const { setup } = screenSetup(i);
    const s = screenSnap(fp ? setup : plain(setup), { extra: { throwSeed: 300 + i } });
    const man = s.byId[s.screen.targetId];
    const row = { s, man, fp, peak: 0, jerk: 0, lurch: 0, holds: [] };
    const line = s.offense.filter((p) => p.pos === "OL").map((p) => ({ p, v: [] }));
    let px = man.x, py = man.y, vx = 0, vy = 0, was = s.phase;
    const seen = new Set();
    playScreen(s, onTime, {
      each: (q) => {
        if (q.phase === "live") {
          row.peak = Math.max(row.peak, speed(man));
          if (q.t > 0.05) row.jerk = Math.max(row.jerk, Math.hypot(man.vx - vx, man.vy - vy) * 60);
        }
        if (!q.tackle) for (const { p, v } of line) {
          v.push(speed(p));
          if (v.length > 12) row.lurch = Math.max(row.lurch, Math.abs(v[v.length - 1] - v[v.length - 13]) / 0.2);
        }
        if (q.phase === "live" && q.screen.releasedAt != null && q.t < q.screen.releasedAt + 0.8) {
          for (const id of q.screen.ol) for (const d of q.defense) {
            const b = q.byId[id];
            if (d.rush && d.rush.phase === "free" && !b.screenBlock.engaged && Math.hypot(b.x - d.x, b.y - d.y) < 0.3) row.through = true;
          }
        }
        if (was === "air" && q.phase === "yac") Object.assign(row, { ct: q.t, cv: speed(man) });
        if (row.ct != null && row.after == null && q.t >= row.ct + 0.5 && !q.tackle) row.after = speed(man);
        if (was === q.phase && q.phase !== "dead" && !q.tackle) assert.ok(Math.hypot(man.x - px, man.y - py) < 0.3, "the screen man never jumps");
        for (const b of q.blocks) {
          if ((b.kind !== "screen" && b.kind !== "stalk") || seen.has(b)) continue;
          seen.add(b);
          const sb = q.byId[b.by].screenBlock;
          row.holds.push({ kind: b.kind, len: sb.full || sb.until - b.t0 });
        }
        px = man.x; py = man.y; vx = man.vx; vy = man.vy; was = q.phase;
      },
    });
    PLAYED.push(row);
  }
}
const CAUGHT = PLAYED.filter((r) => r.ct != null);

test("a receiver's screen block holds longer than a lineman's", () => {
  assert.ok(SCREEN_HOLD.WR > SCREEN_HOLD.OL && SCREEN_HOLD.TE > SCREEN_HOLD.OL);
  assert.ok(SCREEN_PLAY.manHold > SCREEN_HOLD.OL);
  for (const u of [0, 0.5, 1]) assert.ok(screenHold({ pos: "WR" }, false, u, false) > screenHold({ pos: "OL" }, false, u, false));
  assert.ok(screenHold({ pos: "WR" }, false, 1, false) > 1.8 * screenHold({ pos: "WR" }, false, 0, false), "with a wide spread");
  const of = (k) => PLAYED.flatMap((r) => r.holds).filter((h) => h.kind === k).map((h) => h.len);
  assert.ok(of("screen").length > 10 && of("stalk").length > 10);
  assert.ok(mean(of("stalk")) > mean(of("screen")) + 0.4, `${mean(of("stalk"))} against ${mean(of("screen"))}`);
});

test("called screens play on the new clock in both games", () => {
  for (const [concept] of SCREENS) assert.ok(onNewClock(CONCEPTS[concept].drop || "gun1", CONCEPTS[concept]));
  assert.ok(onNewClock("screenDrift", CONCEPTS.rbScreen));
  for (const { s, fp } of PLAYED) {
    assert.equal(s.physics, 2);
    assert.ok(["rb", "te", "bubble"].includes(s.screen.kind));
    assert.ok(s.clock);
    assert.equal(!!(s.screen.rules && s.screen.rules.body), fp);
  }
  SCREEN_PLAY.on = false;
  try {
    assert.ok(!onNewClock("screenDrift", CONCEPTS.rbScreen));
    assert.notEqual(screenSnap(screenSetup(0).setup).physics, 2);
  } finally {
    SCREEN_PLAY.on = true;
  }
});

test("screen blocks are recorded in s.blocks and closed", () => {
  const kinds = new Set();
  for (const { s } of PLAYED) {
    for (const b of s.blocks) {
      assert.ok(b.t1 !== null && b.t1 >= b.t0, JSON.stringify(b));
      if (b.kind !== "screen" && b.kind !== "stalk") continue;
      kinds.add(b.kind);
      assert.equal(s.byId[b.by].pos === "OL", b.kind === "screen");
      assert.equal(s.byId[b.on].side, "D");
    }
  }
  assert.deepEqual([...kinds].sort(), ["screen", "stalk"]);
});

test("the screen man moves at a measured pace and keeps it through the catch", () => {
  assert.ok(CAUGHT.length > PLAYED.length * 0.6, `${CAUGHT.length} of ${PLAYED.length} caught`);
  assert.ok(median(PLAYED.map((r) => r.peak)) < 5.5);
  for (const r of PLAYED) assert.ok(r.jerk < 15, `jerk ${r.jerk}`);
  const cv = median(CAUGHT.map((r) => r.cv));
  assert.ok(cv > 1.5 && cv < 5, `speed at the catch ${cv}`);
  const after = median(CAUGHT.filter((r) => r.after != null).map((r) => r.after));
  assert.ok(after > 2.5 && after < 6, `speed half a second on ${after}`);
  for (const r of CAUGHT) assert.ok(r.man.carry.screen);
  const yds = mean(PLAYED.map((r) => r.s.result.yards || 0));
  assert.ok(yds > 3 && yds < 11, `${yds} yards a snap`);
});

test("linemen change pace smoothly, let the rush by and tackles are made under control", () => {
  const lurched = PLAYED.filter((r) => r.lurch > 15).length;
  assert.ok(lurched <= PLAYED.length * 0.05, `${lurched} of ${PLAYED.length} screens with a lineman lurching`);
  const close = CAUGHT.filter((r) => r.s.tackle && r.s.tackle.kind !== "sack").map((r) => r.s.tackle.close);
  assert.ok(close.length > 10);
  assert.ok(median(close) > 2.5 && median(close) < 5.5, `median closing speed ${median(close)}`);
  const released = PLAYED.filter((r) => r.s.screen.ol.length);
  const through = released.filter((r) => r.through).length;
  assert.ok(through <= released.length * 0.3, `${through} of ${released.length} screens with a rusher running through a released lineman`);
});

test("the prediction of his path matches where he goes", () => {
  for (let i = 0; i < 6; i++) {
    for (const fp of [true, false]) {
      const { setup } = screenSetup(i);
      const s = screenSnap(fp ? setup : plain(setup), { calm: true });
      const man = s.byId[s.screen.targetId];
      while (s.t < 0.9) step(s);
      const at = fp ? screenManAhead(s, man, 0.5, false) : screenRouteAhead(s, man, 0.5);
      for (let k = 0; k < 30; k++) step(s);
      assert.ok(Math.hypot(at.x - man.x, at.y - man.y) < 0.4, `${s.concept} ${fp}`);
    }
  }
});

test("late throws still draw flags and on-time ones never do", () => {
  for (const r of PLAYED) if (r.fp && r.s.throwInfo) assert.ok(r.s.throwInfo.screen.safe && r.s.ball.target.y < r.s.los);
  let flags = 0, n = 0;
  for (let i = 0; i < 12; i++) {
    const s = playScreen(screenSnap(screenSetup(i).setup, { calm: true }), (q) => q.screen.rules.turnAt + 0.9, { type: "bullet" });
    n++;
    if (s.throwInfo && s.throwInfo.screen && s.throwInfo.screen.zone === "clear") flags++;
  }
  assert.ok(flags >= n * 0.7, `${flags} of ${n} clear`);
});

test("without screen rules a screen held too long is read by the defense", () => {
  for (const r of PLAYED) assert.equal(!!r.s.screen.cap, !r.fp);
  const yds = (late) => {
    const out = [];
    for (let i = 0; i < 15; i++) {
      const s = playScreen(screenSnap(plain(screenSetup(i).setup), { extra: { throwSeed: 500 + i } }), (q) => q.screen.cap.lastKey + late);
      out.push(s.result ? s.result.yards || 0 : 0);
    }
    return mean(out);
  };
  const on = yds(-0.1), held = yds(0.6);
  assert.ok(held < on - 1.5, `${held} held against ${on} on time`);
});

test("bubble and stalk routes on other plays take the same legs; option screens keep theirs", () => {
  const more = { down: 1, togo: 10, los: 35, customPlay: { name: "Custom", family: "quick", routes: { f1: "stalk", f2: "bubble", f3: "go", b1: "hitch", rb: "block" }, reads: ["f2", "b1"] } };
  const { setup } = optionSetup(0, more, ["curlFlat", "gunTrips"]);
  const s = screenSnap(plain(setup), { calm: true });
  const men = s.receivers.filter((r) => r.route && (r.route.key === "bubble" || r.route.key === "stalk"));
  assert.equal(men.length, 2);
  for (const r of men) assert.ok(runsScreenRoute(s, r));
  const was = men.map(() => [0, 0]);
  let peak = 0;
  while (s.phase === "live" && s.t < 3.5) {
    step(s);
    men.forEach((r, k) => {
      peak = Math.max(peak, speed(r));
      assert.ok(Math.hypot(r.vx - was[k][0], r.vy - was[k][1]) * 60 < 15);
      was[k] = [r.vx, r.vy];
    });
  }
  assert.ok(peak > 3 && peak < 6);
  for (const r of men) assert.equal(r.status, "settled");
  const o = screenSnap(setup);
  assert.ok(o.screen.option);
  assert.ok(!screenBody(o));
  assert.ok(!o.screen.rules.body);
});
