// Screens on solid bodies (qb/js/sim/screen-space.js, solid-screens.js).
import test from "node:test";
import assert from "node:assert/strict";
import { step, command } from "../qb/js/sim/engine.js";
import { ballHeightAt } from "../qb/js/sim/ball.js";
import { copySnap } from "../qb/js/sim/oracle-replay.js";
import { gapOf } from "../qb/js/sim/solid-read.js";
import { createPair, clearPair } from "../qb/js/sim/solid-rules.js";
import { SCREEN_SPACE, spaced, roundAim, carryWay, easeLine, byMan, loftFlip, heldPast } from "../qb/js/sim/screen-space.js";
import { SCREENS_RULES, screensRule } from "../qb/js/sim/solid-screens.js";
import { SNAP_OPTIONS } from "../qb/fp/js/options.js";
import { screenSetup, screenSnap, playScreen, optionSetup, optionSnap } from "./qb-sim/screen-snaps.mjs";

const plain = (setup) => {
  const su = { ...setup };
  for (const k of [...Object.keys(SNAP_OPTIONS), "playerEyes"]) delete su[k];
  return su;
};
const onTime = (s) => Math.max(s.screen.rules ? s.screen.rules.readyAt : 0, s.drop.setTime, 0.8) + 0.1;
const apart = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
const BIG = new Set(["OL", "DL", "EDGE"]);

function play(i, fp) {
  const { setup } = screenSetup(i);
  const s = screenSnap(fp ? setup : plain(setup), { extra: { throwSeed: 700 + i } });
  const man = s.byId[s.screen.targetId];
  const sc = s.screen;
  const men = [...sc.ol, ...sc.stalk].map((id) => s.byId[id]);
  const skill = [...s.offense, ...s.defense].filter((p) => !BIG.has(p.pos));
  const backs = s.offense.filter((p) => p.passWay || (p.screenBlock && p.screenBlock.passWay));
  const row = { s, man, kind: sc.kind, qb: 99, shared: 0, looks: 0, close: 0, stack: 0, pile: 0, backs: backs.length, split: 0, spread: null };
  const run = new Map();
  const cuts = { at: null, way: 0, t: -9, back: 0, walk: 0, slow: 0 };
  row.cuts = cuts;
  row.lurch = 0;
  row.knock = 0;
  const rush = s.defense.filter((p) => p.rush).map((p) => ({ p, vx: 0, vy: 0 }));
  const paces = sc.ol.map((id) => ({ p: s.byId[id], v: [] }));
  playScreen(s, onTime, {
    each: (q) => {
      if (q.tackle) return;
      const post = q.phase === "yac";
      for (const { p, v } of paces) {
        v.push(Math.hypot(p.vx, p.vy));
        if (v.length > 12) row.lurch = Math.max(row.lurch, Math.abs(v.at(-1) - v.at(-13)) / 0.2);
      }
      if (!post) row.qb = Math.min(row.qb, apart(man, q.qb));
      if (!post && sc.kind !== "bubble") for (const w of rush) {
        const p = w.p;
        if (q.t > 0.1 && apart(p, man) < 1.1 && p.rush && p.rush.phase !== "engaged") row.knock = Math.max(row.knock, Math.hypot(p.vx - w.vx, p.vy - w.vy));
        w.vx = p.vx;
        w.vy = p.vy;
      }
      if (backs.length === 2 && q.t > 1 && q.t < 1.5) row.split = Math.max(row.split, Math.abs(backs[0].x - backs[1].x));
      if (q.phase === "live" || post) {
        const after = men.filter((b) => b.screenBlock.released && !b.screenBlock.engaged && b.screenBlock.after).map((b) => b.screenBlock.after);
        row.looks++;
        if (new Set(after).size < after.length) row.shared++;
      }
      if (post && row.spread === null) {
        row.caught = true;
        const xs = sc.ol.map((id) => q.byId[id].x);
        row.spread = xs.length > 1 ? Math.max(...xs) - Math.min(...xs) : -1;
      }
      if (post && man.carry && man.carry.lane != null) {
        const k = man.carry;
        if (cuts.at !== null && Math.abs(k.lane - cuts.at) > 0.2) {
          const way = Math.sign(k.lane - cuts.at);
          if (way === -cuts.way && q.t - cuts.t < 1.2 && k.lane * way > 0.4) cuts.back++;
          cuts.way = way;
          cuts.t = q.t;
        }
        cuts.at = k.lane;
        cuts.slow = q.t - k.t0 > 0.6 && Math.hypot(man.vx, man.vy) < 2 ? cuts.slow + 1 / 60 : 0;
        cuts.walk = Math.max(cuts.walk, cuts.slow);
      }
      if (post) {
        let n = 0;
        for (const p of [...q.offense, ...q.defense]) {
          if (p === man) continue;
          const g = apart(p, man);
          if (g < 3) n++;
          if (g < 0.55 && (p.side === "O" || p.heldBy)) row.close++;
        }
        row.pile = Math.max(row.pile, n);
      }
      for (let a = 0; a < skill.length; a++) for (let b = a + 1; b < skill.length; b++) {
        const x = skill[a], y = skill[b];
        if (x.side !== y.side) continue;
        const k = a * 100 + b;
        const v = apart(x, y) < 1 ? (run.get(k) || 0) + 1 : 0;
        run.set(k, v);
        row.stack = Math.max(row.stack, v / 60);
      }
    },
  });
  return row;
}

const PLAYED = [];
for (let i = 0; i < 12; i++) for (const fp of [true, false]) PLAYED.push(play(i, fp));
const CAUGHT = PLAYED.filter((r) => r.caught);

// How many of the plays `is` holds for. Where that misses `fits(n, of)`,
// the same plays on further snaps join in, up to three times as many.
const MORE = [];
function tally(is, fits) {
  const rows = [...PLAYED];
  let n = rows.filter(is).length;
  while (!fits(n, rows.length) && rows.length < PLAYED.length * 3) {
    for (let j = 0; j < PLAYED.length; j++) {
      const k = rows.length - PLAYED.length;
      const r = (MORE[k] ||= play(Math.floor(rows.length / 2), j % 2 === 0));
      rows.push(r);
      if (is(r)) n++;
    }
  }
  return { n, of: rows.length };
}
// At most `most` of the 24 plays, or the same share of more.
function atMost(most, is, what) {
  const fits = (n, of) => n <= (most * of) / PLAYED.length;
  const { n, of } = tally(is, fits);
  assert.ok(fits(n, of), `${n} of ${of} screens ${what}`);
}

test("called screens make room only on solid bodies", () => {
  for (const { s } of PLAYED) {
    assert.equal(s.solid, 1);
    assert.ok(spaced(s));
  }
  SCREEN_SPACE.on = false;
  try {
    const s = screenSnap(screenSetup(2).setup);
    assert.ok(!s.screen.space && !spaced(s));
    assert.ok(!s.byId[s.screen.targetId].route.clear);
  } finally {
    SCREEN_SPACE.on = true;
  }
  const o = optionSnap(optionSetup(0).setup);
  assert.ok(!spaced(o));
});

test("the back clears the quarterback and two backs in file split round him", () => {
  for (const r of PLAYED) if (r.kind === "rb") assert.ok(r.qb > 1, `${r.qb} yd from the quarterback`);
  const pairs = PLAYED.filter((r) => r.backs === 2);
  assert.ok(pairs.length >= 2);
  for (const r of pairs) {
    const ways = r.s.offense.map((p) => p.passWay || (p.screenBlock && p.screenBlock.passWay)).filter(Boolean);
    assert.equal(ways[0], -ways[1]);
    assert.ok(r.split > 1.5, `${r.split} yd apart`);
  }
});

test("each blocker has a man of his own and the convoy spreads", () => {
  const shared = PLAYED.reduce((n, r) => n + r.shared, 0);
  const looks = PLAYED.reduce((n, r) => n + r.looks, 0);
  assert.ok(shared <= looks * 0.02, `${shared} of ${looks} steps with two blockers after one man`);
  const spread = CAUGHT.filter((r) => r.spread >= 0).map((r) => r.spread);
  assert.ok(spread.length >= 6);
  assert.ok(mean(spread) > 3, `convoy ${mean(spread)} yd wide`);
});

test("the carrier picks his way through traffic and keeps off his own men", () => {
  const enough = (n, of) => n > of * 0.6;
  const got = tally((r) => r.caught, enough);
  assert.ok(enough(got.n, got.of), `${got.n} of ${got.of} caught`);
  for (const r of CAUGHT) {
    const lanes = r.s.carryLanes.filter((l) => l.id === r.man.id);
    assert.ok(lanes.length > 0);
    for (const l of lanes) {
      assert.ok(["press", "cut", "bounce", "bend"].includes(l.kind));
      assert.ok(Number.isFinite(l.x) && Number.isFinite(l.y) && typeof l.closed === "boolean");
    }
  }
  atMost(2, (r) => r.caught && r.close > 3, "with the carrier in his own men");
  assert.ok(mean(CAUGHT.map((r) => r.pile)) < 4.2, `${mean(CAUGHT.map((r) => r.pile))} men round the carrier`);
  atMost(3, (r) => r.stack > 1.5, "with teammates stacked over 1.5 s");
});

test("the carrier commits to the lane he cuts to", () => {
  atMost(2, (r) => r.caught && r.cuts.back > 0, "with the carrier cutting back");
  atMost(1, (r) => r.caught && r.cuts.walk > 0.6, "with the carrier walking");
  const s = screenSnap(screenSetup(2).setup);
  s.offense.forEach((p, i) => Object.assign(p, { x: 5 + i * 4, y: 90, vx: 0, vy: 0 }));
  s.defense.forEach((p, i) => Object.assign(p, { x: 5 + i * 4, y: 100, vx: 0, vy: 0, down: 0, blockedUntil: 0 }));
  const c = s.byId[s.screen.targetId];
  const [d, e, f] = s.defense;
  Object.assign(c, { x: 26, y: 50, vx: 0, vy: 5, carry: { t0: s.t - 2, screen: true } });
  const look = (n) => { for (let i = 0; i < n; i++) { s.t += 1 / 60; carryWay(s, c, 0, 1, s.defense, 1 / 60, 0); } };
  look(10);
  Object.assign(d, { x: 26.3, y: 53.5, blockedUntil: s.t + 9 });
  Object.assign(f, { x: 27.5, y: 53.5, blockedUntil: s.t + 9 });
  look(20);
  const lane = c.carry.lane;
  assert.ok(lane < -0.2, `cut to ${lane}`);
  // A body now shows up in that lane: he does not cut back across the field.
  Object.assign(f, { x: 45, y: 100 });
  const x = 26 + Math.sin(lane) * 3.5, y = 50 + Math.cos(lane) * 3.5;
  Object.assign(d, { x: x - 1.2, y });
  Object.assign(e, { x, y, blockedUntil: s.t + 9 });
  look(50);
  assert.ok(c.carry.lane < 0.15, `cut back to ${c.carry.lane}`);
});

test("a free blocker aims round a teammate in his way", () => {
  const s = screenSnap(screenSetup(2).setup);
  const [b, o] = s.screen.stalk.map((id) => s.byId[id]);
  s.offense.forEach((p, i) => Object.assign(p, { x: 5 + i * 4, y: 90, vx: 0, vy: 0 }));
  s.defense.forEach((p, i) => Object.assign(p, { x: 5 + i * 4, y: 100, vx: 0, vy: 0 }));
  Object.assign(b, { x: 20, y: 50 });
  assert.equal(roundAim(s, b, 20, 60, null).bent, false);
  Object.assign(o, { x: 20.3, y: 52.5 });
  const to = roundAim(s, b, 20, 60, null);
  assert.ok(to.bent);
  assert.ok(to.x < 20, "by the nearer side");
  o.x = 19.9;
  assert.ok(roundAim(s, b, 20, 60, null).x < 20, "and keeps that side");
});

test("pair rules keep free bodies apart and let a blocker meet his man", () => {
  const s = screenSnap(screenSetup(2).setup);
  while (s.t < 0.5) step(s);
  const b = s.byId[s.screen.stalk[0]];
  const [d, e] = s.defense.filter((p) => !p.rush);
  const ask = (x, y) => {
    const out = clearPair(createPair(), gapOf(x, y));
    return screensRule(s, x, y, "play", out) ? out : null;
  };
  b.screenBlock.after = d.id;
  const meet = ask(b, d);
  assert.ok(meet && !meet.avoid && meet.kind === "");
  const by = ask(b, e);
  assert.ok(by && by.avoid && by.gap * by.squeeze >= SCREENS_RULES.least - 1e-9);
  const other = s.byId[s.screen.stalk[1]];
  const mates = ask(b, other);
  assert.ok(mates && mates.gap * mates.squeeze >= SCREENS_RULES.least - 1e-9);
  const man = s.byId[s.screen.targetId];
  assert.equal(ask(man, other).give, SCREENS_RULES.manGive);
  assert.equal(ask(other, man).give, 1 - SCREENS_RULES.manGive);
  SCREENS_RULES.on = false;
  try {
    assert.equal(ask(b, e), null);
  } finally {
    SCREENS_RULES.on = true;
  }
});

test("released linemen ease past bodies without a jolt", () => {
  atMost(1, (r) => r.lurch > 15, "with a lineman jolted");
  let s;
  for (let i = 0; !s || !s.screen.ol.length; i++) s = screenSnap(screenSetup(i).setup);
  while (s.screen.releasedAt == null) step(s);
  const all = [...s.offense, ...s.defense];
  all.forEach((p, i) => {
    Object.assign(p, { x: 3 + i * 2, y: 100, vx: 0, vy: 0 });
    Object.assign(p.solid, { tie: null, was: null });
  });
  const b = s.byId[s.screen.ol[0]];
  const o = s.byId[s.screen.stalk[0]];
  // (Nothing left over from easing past someone on the snap itself.)
  Object.assign(b.screenBlock, { released: true, engaged: null, after: null, by: null, easeAt: null });
  Object.assign(o.screenBlock, { engaged: null });
  Object.assign(b, { x: 20, y: 50, vx: 0, vy: 5 });
  Object.assign(o, { x: 20.2, y: 53.5, vx: 0, vy: -2 });
  const dt = 1 / 60;
  let near = 99;
  for (let i = 0; i < 50; i++) {
    s.t += dt;
    const v0 = Math.hypot(b.vx, b.vy);
    easeLine(s, dt);
    assert.ok(Math.abs(Math.hypot(b.vx, b.vy) - v0) / dt <= SCREEN_SPACE.ease.most + 1e-6);
    for (const p of [b, o]) { p.x += p.vx * dt; p.y += p.vy * dt; }
    near = Math.min(near, apart(b, o));
  }
  assert.ok(near > b.solid.r + o.solid.r, `passed ${near} yd apart`);
  assert.ok(b.x < o.x, "by the nearer side");
  Object.assign(b, { x: 20, y: 50, vx: 0, vy: 5 });
  Object.assign(o, { x: 20, y: 51, vx: 0, vy: -2 });
  const out = clearPair(createPair(), gapOf(b, o));
  assert.ok(screensRule(s, b, o, "play", out));
  assert.ok(!out.avoid && out.kind === "" && out.gap * out.squeeze >= SCREENS_RULES.least - 1e-9);
  assert.ok(out.give * 7 <= SCREENS_RULES.lineMost + 1e-9, `takes ${out.give}`);
});

test("a snap copied mid-play goes on the same", () => {
  const { setup } = screenSetup(4);
  const s = screenSnap(setup, { extra: { throwSeed: 704 } });
  while (s.t < 1.2) step(s);
  const c = copySnap(s, s.setup);
  playScreen(s, onTime);
  playScreen(c, onTime);
  assert.equal(c.result.kind, s.result.kind);
  assert.equal(c.result.yards, s.result.yards);
});

test("a spare back picks up a rusher the line lets through", () => {
  let held = 0, n = 0;
  // Six snaps, and more while under half of them have one: about two in three do.
  for (let i = 0; i < 108 && (n < 6 || (n < 30 && held < n / 2)); i++) {
    const s = screenSnap(screenSetup(i).setup);
    const b = s.offense.find((p) => p.pos !== "OL" && p.block && p.block.help && !p.block.rusherId);
    if (s.screen.kind !== "te" || !b) continue;
    n++;
    while (s.phase === "live" && s.t < 2.6) {
      step(s);
      const r = b.block && b.block.rusherId && s.byId[b.block.rusherId];
      if (r && r.rush.letGo !== undefined && r.rush.phase === "engaged") {
        assert.equal(r.rush.blockerId, b.id);
        held++;
        break;
      }
    }
  }
  assert.ok(n >= 3 && held >= n / 2, `${held} of ${n} picked up`);
});

test("a back left in protection keeps his own lane after the catch", () => {
  let n = 0;
  for (const { s, man } of CAUGHT) for (const b of s.offense) {
    if (b === man || b.pos === "OL" || b.pos === "QB" || b.screenBlock || !man.carry || !man.carry.screen) continue;
    n++;
    // (A carrier tackled as he catches it leaves him that one step.)
    assert.ok(b.escortT >= s.yacStart, `${b.id} not steered`);
    assert.ok(!b.afterCatch, `${b.id} also steered by after-catch.js`);
  }
  assert.ok(n > 0);
});

test("a shovel flip held past the line is lofted over a rusher under it", () => {
  const s = optionSnap(optionSetup(1).setup, { extra: { throwSeed: 201 } });
  const R = s.screen.rules;
  let pressed = false;
  while (s.phase === "live" && s.t < 5) {
    if (!pressed && s.t >= R.turnAt + 0.6) pressed = command(s, { type: "throw", id: R.id, throwType: "bullet" });
    step(s);
  }
  assert.equal(s.phase, "air");
  assert.ok(s.ball.lane.flip && !s.ball.lane.screen, "a flip, which lane clearance for called screens leaves alone");
  assert.ok(!R.safe && s.ball.target.y > s.los);
  const r = s.defense.find((d) => d.rush && d.rush.phase !== "dropped");
  s.defense.forEach((d, i) => Object.assign(d, { x: 3 + i * 4, y: s.los + 30, vx: 0, vy: 0, down: 0 }));
  const ball = () => ({ targetId: R.id, from: { x: 26, y: s.los - 6 }, target: { x: 26, y: s.los + 3 }, T: 0.5, releaseZ: 1, catchZ: 1.3, vz0: 0, apex: 0 });
  const clear = ball();
  loftFlip(s, clear);
  assert.equal(clear.T, 0.5, "nobody under it");
  Object.assign(r, { x: 26.2, y: s.los - 2 });
  const b = ball();
  loftFlip(s, b);
  assert.ok(b.T > 0.5 && b.T <= 0.5 * SCREEN_SPACE.loft.most + 1e-9, `flight ${b.T} s`);
  assert.ok(Math.abs(ballHeightAt(b, b.T) - b.catchZ) < 1e-6, "comes down where it was going");
  R.safe = true;
  const safe = ball();
  loftFlip(s, safe);
  assert.equal(safe.T, 0.5, "an on-time flip keeps its flight");
});

test("the defense closes faster on a screen held too long", () => {
  const s = screenSnap(screenSetup(1).setup);
  const last = s.screen.rules.lastKey;
  s.throwInfo = { t: last, commandT: last };
  assert.equal(heldPast(s), 0);
  s.throwInfo = { t: last + 1, commandT: last + 1 };
  assert.equal(heldPast(s), 1);
  const on = CAUGHT.filter((r) => r.kind === "te");
  assert.ok(on.length && on.every((r) => !r.man.carry.held));
  let late = 0;
  for (let i = 1; i < 40 && !late; i += 3) {
    const q = playScreen(screenSnap(screenSetup(i).setup, { calm: true, extra: { throwSeed: 900 + i } }), (x) => x.screen.rules.turnAt + 0.1);
    const k = q.byId[q.screen.targetId].carry;
    if (k && k.screen) late = k.held;
  }
  assert.equal(late, SCREEN_SPACE.held.te);
});

test("rushers let through on a running back screen run past the quarterback and sack one who holds it", () => {
  let n = 0, early = 0, late = 0, past = 0, hurried = 0;
  for (let i = 0; i < 60 && n < 16; i++) {
    const { setup } = screenSetup(i);
    const s = screenSnap(n % 2 ? setup : plain(setup));
    if (s.screen.kind !== "rb") continue;
    n++;
    assert.ok(s.screen.space.rush);
    const set = s.drop.setTime;
    let by = false, felt = false;
    while (s.phase === "live" && !s.tackle && s.t < set + 1.1) {
      step(s);
      if (s.t < set + 0.35 && s.pressure.level === "hurried") felt = true;
      if (s.rushers.some((r) => r.rush && r.rush.pastQb && r.y < s.qb.y)) by = true;
    }
    if (felt) hurried++;
    if (by) past++;
    if (s.tackle || s.phase !== "live") {
      if (s.t < set + 0.4) early++;
      else late++;
    }
  }
  assert.equal(n, 16);
  assert.ok(early <= 1, `${early} sacked on time`);
  assert.ok(late >= 11, `${late} of ${n} sacked when held`);
  assert.ok(past >= 4, `${past} of ${n} with a rusher past him`);
  assert.ok(hurried >= 6, `${hurried} of ${n} hurried on time`);
  const s = screenSnap(screenSetup(0).setup);
  while (s.t < s.drop.setTime + 0.3) step(s);
  const c = copySnap(s, s.setup);
  for (const q of [s, c]) while (q.phase === "live" && !q.tackle && q.t < 4) step(q);
  assert.equal(c.t, s.t, "a copy goes on the same");
});

test("a rusher bends round the screen man without being knocked back", () => {
  atMost(3, (r) => r.knock > 2.5, "with a rusher jolted by the screen man");
  let s;
  for (let i = 0; !s || s.screen.kind !== "rb"; i++) s = screenSnap(screenSetup(i).setup);
  while (s.t < 1) step(s);
  [...s.offense, ...s.defense].forEach((p, i) => {
    Object.assign(p, { x: 3 + i * 2, y: 100, vx: 0, vy: 0 });
    Object.assign(p.solid, { tie: null, was: null });
  });
  const man = s.byId[s.screen.targetId];
  const r = s.defense.find((p) => p.rush);
  Object.assign(r.rush, { phase: "free", byAt: null });
  r.blockedUntil = 0;
  man.status = "settled";
  Object.assign(man, { x: 20.2, y: 50, vx: 0, vy: 3 });
  Object.assign(r, { x: 20, y: 55, vx: 0, vy: -5 });
  const dt = 1 / 60;
  let near = 99;
  for (let i = 0; i < 60; i++) {
    s.t += dt;
    const vx = r.vx, vy = r.vy;
    byMan(s, dt);
    assert.ok(Math.hypot(r.vx - vx, r.vy - vy) / dt <= SCREEN_SPACE.byMan.acc * 1.5, "bends a little at a time");
    assert.ok(man.vx === 0 && man.vy === 3, "the screen man keeps his line");
    for (const p of [r, man]) { p.x += p.vx * dt; p.y += p.vy * dt; }
    near = Math.min(near, apart(r, man));
  }
  assert.ok(near > r.solid.r + man.solid.r, `passed ${near} yd apart`);
  const out = clearPair(createPair(), gapOf(r, man));
  assert.ok(screensRule(s, r, man, "play", out));
  assert.equal(out.give, 1 - SCREENS_RULES.manGive);
  assert.equal(out.soft, 0);
});

test("a contest for a screen is planned where the screen man will really be", () => {
  const dt = 1 / 60;
  const off = [];
  for (let i = 0; i < 200 && off.length < 16; i++) {
    const { setup } = screenSetup(i);
    const s = screenSnap(setup, { calm: true, extra: { throwSeed: 900 + i } });
    const man = s.byId[s.screen.targetId];
    let plan = null;
    playScreen(s, (q) => q.screen.rules.turnAt + 0.3 + (i % 5) * 0.2, { move: 0.8, each: (q) => {
      const M = q.ball.meet;
      if (!M || q.phase !== "air") {
        if (q.phase === "yac") q.phase = "dead";
        return;
      }
      if (!plan && M.rolls && (M.rx || M.ry)) plan = { x: M.rx, y: M.ry, at: M.at };
      if (plan && q.t + dt > plan.at - dt / 2) {
        off.push(apart(plan, man));
        q.phase = "dead";
      }
    } });
  }
  assert.equal(off.length, 16);
  off.sort((a, b) => a - b);
  assert.ok(off[8] < 0.25, `planned ${off[8].toFixed(2)} yd off`);
});
