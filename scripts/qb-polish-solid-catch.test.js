// Contests at the catch point on solid bodies (qb/js/sim/catch-body.js, solid-catch.js).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createSnap, command, step, autoThrowType, routeReady } from "../qb/js/sim/engine.js";
import { KNOBS } from "../qb/js/sim/knobs.js";
import { FIELD_WIDTH } from "../qb/js/sim/field.js";
import { PLAYBOOKS, PLAYBOOK_ORDER } from "../qb/js/sim/playbooks.js";
import { copySnap } from "../qb/js/sim/oracle-replay.js";
import { markStudied } from "../qb/js/sim/unseen.js";
import { bulkOf, gapOf } from "../qb/js/sim/solid-read.js";
import { CATCH_BODY, catchOdds, contestRoom, closeContest, arriveCatch, savedPick } from "../qb/js/sim/catch-body.js";
import { CATCH_RULES, catchRule } from "../qb/js/sim/solid-catch.js";
import { createPair } from "../qb/js/sim/solid-rules.js";
import { resolveCatch } from "../qb/js/sim/ball.js";
import { createRng } from "../qb/js/sim/rng.js";

const COVERS = ["cover3", "cover1", "cover2", "cover4", "cover1Blitz", "cover6"];
const PLAYS = ["verts", "smash", "yankee", "slantFlat", "longDig", "drift"];
const FP = { protectionCalls: true, scramble: true, fullCall: true, freeScramble: true, screenRules: true, playerEyes: false };
const formationOf = (c) => PLAYBOOK_ORDER.flatMap((id) => PLAYBOOKS[id].plays).find((p) => p.concept === c).formations[0];
const apart = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const plain = (v) => JSON.parse(JSON.stringify(v));
const flying = (s) => (s.phase === "live" || s.phase === "air") && !s.tackle;

function snap(i, extra = {}) {
  const concept = PLAYS[i % PLAYS.length];
  const s = createSnap({ seed: 4100 + i * 37, knobs: KNOBS, los: 30, ballX: FIELD_WIDTH / 2, dir: i % 2 ? -1 : 1, down: 2, togo: 8, formation: formationOf(concept), concept, kill: concept, coverage: COVERS[(i + Math.floor(i / 6)) % COVERS.length], auto: true, motion: null, ...extra });
  command(s, { type: "snap" });
  assert.equal(s.phase, "live");
  while (s.phase === "live" && !s.tackle && s.t < s.drop.setTime + 0.4) step(s);
  return s;
}
function throws(s) {
  if (s.phase !== "live" || s.tackle) return [];
  return s.reads.map((rd) => s.byId[rd.id]).filter((r) => r && r.route && r.status !== "blocking" && routeReady(r)).slice(0, 3).map((r) => r.id);
}
function toss(s0, id, seed = 1) {
  const s = copySnap(s0, { ...s0.setup, throwSeed: seed });
  return command(s, { type: "throw", id, throwType: autoThrowType(s, s.byId[id]) }) ? s : null;
}
// Plays the flight out and keeps where everyone stood as the ball arrived.
function fly(s, each) {
  let at = null;
  for (let i = 0; i < 600 && flying(s); i++) {
    if (s.phase === "air") {
      at = {};
      for (const p of [...s.offense, ...s.defense]) at[p.id] = { x: p.x, y: p.y };
      if (each) each(s, at);
    }
    step(s);
  }
  return at;
}

let played = null;
function sample() {
  if (played) return played;
  played = [];
  for (let i = 0; i < 24; i++) {
    const s0 = snap(i, i % 3 === 2 ? FP : {});
    for (const id of throws(s0)) {
      const s = toss(s0, id, i + 1);
      if (!s) continue;
      let low = 9;
      let raised = null;
      const at = fly(s, (q, now) => {
        const M = q.ball.meet;
        if (M && M.def) low = Math.min(low, apart(now[M.def], now[M.rec]));
        const k = q.reaches.find((x) => x.kind === "contest");
        if (k && !raised) raised = { ...k };
      });
      played.push({ s, at, low, raised, id, i });
    }
  }
  return played;
}

test("every play credited to a defender comes from real contact", () => {
  const seen = {};
  for (const { s, at, low, raised } of sample()) {
    const ci = s.catchInfo;
    const k = s.ballTouch;
    for (const r of s.reaches) if (r.kind === "contest") assert.notEqual(r.hit, null, "no reach is left open");
    assert.ok(low > 0.45, `the defender came within ${low.toFixed(2)} yd of the receiver`);
    if (!ci) {
      assert.equal(s.ball.meet, undefined, "a flight cut short leaves no plan");
      continue;
    }
    const want = ci.kind === "int" ? "pick" : ci.kind === "pbu" ? "breakup" : ci.why === "contested" ? "contest" : ci.why === "dropped" ? "drop" : null;
    if (want) assert.equal(k && k.kind, want, `${ci.kind} ${ci.why || ""}`);
    if (!k) continue;
    seen[k.kind] = (seen[k.kind] || 0) + 1;
    assert.equal(k.lane, false);
    assert.deepEqual(plain(k), k);
    const P = s.ball.target;
    if (k.kind === "pick" || k.kind === "catch") assert.equal(k.out, null);
    else {
      const h = Math.hypot(k.out.vx, k.out.vy);
      assert.ok(h > 2.99 && h < 10.01 && Math.abs(k.out.vz) <= 5, `out ${h}`);
    }
    if (k.kind === "drop") {
      assert.equal(k.by, ci.rec.id);
      continue;
    }
    const d = s.byId[k.kind === "catch" ? k.with : k.by];
    const r = ci.rec;
    assert.equal(d.side, "D");
    if (k.kind !== "catch") assert.equal(ci.def.id, d.id);
    if (s.result && k.kind !== "catch" && k.kind !== "pick") assert.equal(s.result.by, d.id);
    const reach = s.reaches.find((x) => x.kind === "contest" && x.id === d.id && x.t === k.t);
    assert.ok(reach, "he reached for it");
    assert.equal(reach.hit, k.kind === "breakup" || k.kind === "pick");
    assert.equal(reach.play, k.kind);
    assert.ok(reach.t0 < reach.t && reach.t1 > reach.t);
    for (const f of ["ax", "ay", "rx", "ry"]) assert.ok(Number.isFinite(reach[f]), f);
    if (raised) assert.equal(raised.hit, null);
    if (k.kind === "breakup") assert.ok(apart(at[d.id], P) <= CATCH_BODY.hand * (bulkOf(d).arm / 0.86) + 1e-6, "his hand is on the ball");
    if (k.kind === "pick") assert.ok(apart(at[d.id], P) <= CATCH_BODY.hold + 1e-6, "he is at the ball");
    if (k.kind === "contest") assert.ok(apart(at[d.id], at[r.id]) <= gapOf(d, r) + CATCH_BODY.touch + 1e-6, "his body is on the receiver");
    for (const p of [...s.offense, ...s.defense]) assert.ok(!p.solid.blind || p.id !== d.id, "let go after the catch");
  }
  assert.ok((seen.breakup || 0) + (seen.contest || 0) >= 5, JSON.stringify(seen));
  const leads = sample().filter((x) => x.raised && x.s.catchInfo).map((x) => x.raised.t - x.raised.t0);
  assert.ok(leads.filter((l) => l >= 0.3).length >= leads.length * 0.8, "hands go up early");
});

// A snap in flight with a defender going for the ball.
function contest() {
  for (let i = 0; i < 40; i++) {
    const s0 = snap(i);
    for (const id of throws(s0)) {
      const s = toss(s0, id, i + 1);
      if (!s) continue;
      for (let n = 0; n < 600 && flying(s); n++) {
        step(s);
        const M = s.ball.meet;
        if (s.phase === "air" && M && M.def && M.reach >= 0) return s;
      }
    }
  }
  throw new Error("no contest found");
}

test("a snap copied mid-contest, or studied unseen, ends the same", () => {
  const s = contest();
  assert.deepEqual(plain(s.ball.meet), s.ball.meet);
  assert.ok(s.ball.meet.runs.length <= CATCH_BODY.most, "only a few defenders' runs are kept");
  const a = copySnap(s);
  const b = copySnap(s);
  markStudied(b, 30);
  const end = (q) => {
    fly(q);
    assert.equal(q.ball.meet.runs, null);
    return [q.catchInfo.kind, q.catchInfo.why, q.catchInfo.def && q.catchInfo.def.id, q.byId[q.ball.targetId].x];
  };
  const was = end(s);
  assert.deepEqual(end(a), was);
  assert.deepEqual(end(b), was);
});

test("closeContest ends the contest when the flight is cut short", () => {
  const s = contest();
  const d = s.byId[s.ball.meet.def];
  const k = s.reaches[s.ball.meet.reach];
  closeContest(s);
  assert.equal(s.ball.meet, undefined);
  assert.equal(k.hit, false);
  assert.ok(k.t <= s.t && k.t1 <= s.t + 0.2);
  assert.equal(d.solid.blind, false);
  const once = plain(s.reaches);
  closeContest(s);
  assert.deepEqual(plain(s.reaches), once);
});

test("a touch in the lane is kept, and a saved pick is a breakup", () => {
  const s = contest();
  const lane = { t: s.t, by: s.defense[0].id, kind: "tip", lane: true, out: { vx: 1, vy: 1, vz: 1 } };
  const a = copySnap(s);
  a.ballTouch = lane;
  arriveCatch(a, createRng("lane"));
  assert.equal(a.ballTouch, lane);
  const b = copySnap(s);
  b.ballTouch = { t: s.t, by: s.ball.meet.def, kind: "pick", part: "hands", force: 0.3, out: null, lane: false };
  const k = b.reaches[b.ball.meet.reach];
  k.t = s.t;
  k.play = "pick";
  savedPick(b);
  assert.equal(b.ballTouch.kind, "breakup");
  assert.equal(k.play, "breakup");
  assert.ok(b.ballTouch.out);
});

test("the pair at the catch may hand fight; a third man goes round", () => {
  const s = contest();
  const M = s.ball.meet;
  const r = s.byId[M.rec];
  const d = s.byId[M.def];
  const out = createPair();
  assert.ok(catchRule(s, r, d, "play", out));
  assert.ok(out.gap < gapOf(r, d) && out.gap > 0.45);
  assert.equal(out.avoid, false);
  assert.ok(out.give < 0.5);
  const o = s.defense.find((q) => q !== d && !q.rush && !(q.down > 0) && q.solid.tie === null);
  o.x = r.x + 3;
  o.y = r.y;
  o.vx = r.vx;
  o.vy = r.vy;
  assert.ok(catchRule(s, r, o, "play", out));
  assert.ok(out.gap >= gapOf(r, o));
  assert.equal(out.give, 0);
  assert.ok(catchRule(s, o, r, "play", out));
  assert.equal(out.give, 1);
  // Running straight into him, the target takes a share of the knock.
  o.x = r.x + gapOf(r, o) + 0.08;
  o.vx = r.vx - 8;
  assert.ok(catchRule(s, r, o, "play", out));
  assert.ok(out.give > 0.2 && out.give <= 0.5);
});

test("a defender held off the ball by the receiver's body can still pick it", () => {
  const s = contest();
  const M = s.ball.meet;
  const r = s.byId[M.rec];
  const d = s.byId[M.def];
  const P = { x: FIELD_WIDTH / 2, y: s.los + 6 };
  const ball = { ...s.ball, from: { x: P.x, y: s.los - 5 }, target: P, aim: { ...P }, short: null, guess: 0, releaseDef: null, T: 1 };
  const at = (p, dx, dy) => ({ ...p, x: P.x + dx, y: P.y + dy, vx: 0, vy: 0, facing: -Math.PI / 2, rush: null });
  const B = CATCH_BODY;
  const odds = { edge: 1, room: B.room[0], roomFull: B.roomFull, roomOut: B.roomOut };
  const share = (off, o, kind) => {
    const v = { ...s, ball, receivers: [at(r, 0, 0)], defense: [at(d, 0, -off)] };
    let n = 0;
    for (let i = 0; i < 200; i++) {
      const next = () => (i + 0.5) / 200;
      if (resolveCatch(v, { next, chance: (q) => next() < q }, o).kind === kind) n++;
    }
    return n / 200;
  };
  const held = gapOf(r, d);
  assert.ok(share(held, odds, "int") > share(held, null, "int") + 0.03, "more picks at body distance");
  assert.ok(share(held, odds, "int") <= share(0.1, null, "int") + 0.05, "no more than standing on the ball gave");
  for (const kind of ["int", "pbu", "complete"]) assert.equal(share(B.roomOut + 0.05, odds, kind), share(B.roomOut + 0.05, null, kind), kind);
});

test("a deep ball gets a smaller allowance for picks than a short one", () => {
  const B = CATCH_BODY;
  const s = contest();
  const M = s.ball.meet;
  const r = s.byId[M.rec];
  const d = s.byId[M.def];
  assert.equal(catchOdds(15, s).room, B.room[1]);
  assert.equal(catchOdds(30, s).room, B.room[2]);
  assert.ok(B.room[2] > 0 && B.room[2] <= B.room[0] / 2, "a little, and well under the short one");
  const P = { x: FIELD_WIDTH / 2, y: s.los + 30 };
  const ball = { ...s.ball, from: { x: P.x, y: s.los - 5 }, target: P, aim: { ...P }, short: null, guess: 0, releaseDef: null, T: 2 };
  const at = (p, dx, dy) => ({ ...p, x: P.x + dx, y: P.y + dy, vx: 0, vy: 0, facing: -Math.PI / 2, rush: null });
  // The receiver a yard off it, the defender between him and the passer.
  const v = { ...s, ball, receivers: [at(r, 0, 1)], defense: [at(d, 0, -0.5)] };
  const picks = (room) => {
    let n = 0;
    for (let i = 0; i < 1000; i++) {
      const next = () => (i + 0.5) / 1000;
      if (resolveCatch(v, { next, chance: (q) => next() < q }, { ...catchOdds(30, s), room }).kind === "int") n++;
    }
    return n / 1000;
  };
  const none = picks(0);
  const now = picks(catchOdds(30, s).room);
  assert.ok(now > none, "some picks won back");
  assert.ok(now - none <= 0.015, `only a point or so (${now - none})`);
});

test("on an RPO a defender sitting on the route picks a little more, and only there", () => {
  const B = CATCH_BODY;
  const rpo = (i, concept = "rpoSlants") => {
    const s = createSnap({ seed: 500 + i * 61, knobs: KNOBS, los: 35, ballX: FIELD_WIDTH / 2, dir: i % 2 ? -1 : 1, down: 1, togo: 10, formation: "gunTrips", concept, kill: concept, coverage: COVERS[i % COVERS.length], auto: true, motion: null, runCredibility: 0.6 });
    command(s, { type: "snap" });
    while (s.phase === "live" && s.t < 0.5) step(s);
    return s;
  };
  let s = null;
  for (let i = 0; i < 20 && !s; i++) {
    const q = rpo(i);
    const d = q.defense.find((o) => o.ai && o.ai.rpoOn && q.reads.some((rd) => rd.id === o.ai.rpoOn));
    if (!d || !command(q, { type: "throw", id: d.ai.rpoOn, throwType: autoThrowType(q, q.byId[d.ai.rpoOn]) })) continue;
    while (q.phase === "live" && q.t < 3) step(q);
    if (q.phase === "air") s = q;
  }
  assert.ok(s, "an RPO thrown at a man sitting on the route");
  const other = contest();
  assert.equal(catchOdds(5, other).room, B.room[0]);
  assert.equal(catchOdds(5, rpo(0, "shovel")).room, B.room[0]);
  assert.ok(B.rpoRoom > 0 && B.rpoRoom <= 0.2);
  assert.ok(Math.abs(catchOdds(5, s).room - B.room[0] - B.rpoRoom) < 1e-9);
  assert.equal(catchOdds(5, s).edge, catchOdds(5, other).edge);

  // Settled at arrival with nothing planned: the same dice, with and without.
  const P = { x: FIELD_WIDTH / 2, y: s.los + 6 };
  const r = s.byId[s.ball.targetId];
  const d = s.defense.find((o) => o.ai && o.ai.rpoOn === r.id);
  s.ball = { ...s.ball, from: { x: P.x, y: s.los - 5 }, target: P, aim: { ...P }, short: null, guess: 0, releaseDef: null, T: 1, meet: undefined };
  s.ballTouch = null;
  for (const o of s.defense) o.y = P.y + 30;
  Object.assign(r, { x: P.x, y: P.y, vx: 0, vy: 0 });
  const picks = (off, more) => {
    Object.assign(d, { x: P.x, y: P.y - off, vx: 0, vy: 0, facing: -Math.PI / 2 });
    const was = B.rpoRoom;
    B.rpoRoom = more;
    let n = 0;
    try {
      for (let i = 0; i < 200; i++) {
        const next = () => (i + 0.5) / 200;
        if (arriveCatch(s, { next, chance: (q) => next() < q }).kind === "int") n++;
      }
    } finally {
      B.rpoRoom = was;
    }
    return n / 200;
  };
  const held = gapOf(r, d);
  assert.ok(picks(held, B.rpoRoom) > picks(held, 0), "more picks at body distance");
  assert.equal(picks(B.roomOut + 0.05, B.rpoRoom), picks(B.roomOut + 0.05, 0), "none added further off");
});

// Nearest the ball comes to any covering defender's middle below his helmet.
function passesBy(s) {
  let g = 9;
  for (let i = 0; i < 600 && flying(s); i++) {
    const b = s.ball;
    const air = s.phase === "air";
    const x0 = b.x;
    const y0 = b.y;
    const was = air ? s.defense.map((d) => [d.x, d.y]) : null;
    step(s);
    if (!air) continue;
    const on = s.phase === "air";
    if (on && b.z > 2) continue;
    const x1 = on ? b.x : b.target.x;
    const y1 = on ? b.y : b.target.y;
    s.defense.forEach((d, k) => {
      if (d.rush && d.rush.phase !== "dropped") return;
      const ax = x0 - was[k][0];
      const ay = y0 - was[k][1];
      const ex = x1 - d.x - ax;
      const ey = y1 - d.y - ay;
      const l2 = ex * ex + ey * ey;
      const u = l2 ? Math.max(0, Math.min(1, -(ax * ex + ay * ey) / l2)) : 0;
      g = Math.min(g, Math.hypot(ax + ex * u, ay + ey * u));
    });
  }
  return g;
}

test("a caught ball goes by the defender in front of the receiver, and is still caught", () => {
  const B = CATCH_BODY;
  const clear = B.clear;
  let through = 0;
  for (const { s: done, id, i } of sample()) {
    if (through >= 3) break;
    if (!done.catchInfo || done.catchInfo.kind !== "complete" || done.ball.meet.play !== "catch") continue;
    const s = toss(snap(i, i % 3 === 2 ? FP : {}), id, i + 1);
    while (flying(s) && !(s.phase === "air" && s.ball.T - (s.t - s.ball.releaseT) < 0.6)) step(s);
    if (s.phase !== "air" || s.ball.meet) continue;
    // Set him chasing from underneath, on the ball's line.
    const b = s.ball;
    const r = s.byId[id];
    const l = apart(b.from, b.target);
    const ux = (b.target.x - b.from.x) / l;
    const uy = (b.target.y - b.from.y) / l;
    Object.assign(s.byId[done.ball.meet.def], { x: r.x - ux * 1.6, y: r.y - uy * 1.6, vx: r.vx + ux * 1.5, vy: r.vy + uy * 1.5 });
    const was = copySnap(s);
    let before;
    B.clear = 0;
    try {
      before = passesBy(was);
    } finally {
      B.clear = clear;
    }
    if (before >= 0.35 || !was.catchInfo || was.catchInfo.kind !== "complete" || was.ball.meet.play !== "catch") continue;
    through++;
    while (flying(s) && !s.ball.meet) step(s);
    assert.deepEqual(plain(s.ball.meet), s.ball.meet);
    const copy = copySnap(s);
    const now = passesBy(s);
    assert.ok(now > 0.45, `the ball passes ${now.toFixed(2)} yd off him (${before.toFixed(2)} before)`);
    assert.equal(s.catchInfo.kind, "complete");
    assert.equal(passesBy(copy), now, "a copy made mid-flight plays out the same");
  }
  assert.ok(through >= 2, `only ${through} staged catches went through him before`);
});

test("switched off, nothing is planned or recorded", () => {
  CATCH_BODY.on = CATCH_RULES.on = false;
  try {
    assert.equal(contestRoom(1, 5), 1);
    const s0 = snap(0);
    const s = toss(s0, throws(s0)[0]);
    fly(s);
    assert.equal(s.ball.meet, undefined);
    assert.ok(!s.reaches.some((k) => k.kind === "contest"));
    assert.ok(!s.ballTouch || s.ballTouch.lane);
  } finally {
    CATCH_BODY.on = CATCH_RULES.on = true;
  }
  for (const air of [3, 15, 30]) {
    assert.equal(contestRoom(0, air), 0);
    assert.equal(contestRoom(6, air), 6);
    assert.ok(Math.abs(contestRoom(1, air) - 1) < 0.6);
  }
});

test("what a defender is going for stays out of grading, keys and the UI", () => {
  const qb = path.join(path.dirname(fileURLToPath(import.meta.url)), "../qb");
  const files = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(path.join(qb, dir), { withFileTypes: true })) {
      const f = `${dir}/${e.name}`;
      if (e.isDirectory()) walk(f);
      else if (f.endsWith(".js")) files.push(f);
    }
  };
  for (const dir of ["js/ui", "js/app", "fp/js/hud", "fp/js/scoreboard", "fp/js/controls"]) walk(dir);
  for (const f of fs.readdirSync(path.join(qb, "js/sim"))) if (/grad|key|oracle|ladder|score|lane-read|ball-read/.test(f)) files.push(`js/sim/${f}`);
  assert.ok(files.includes("js/sim/grading.js") && files.includes("js/sim/oracle.js"));
  for (const f of files) {
    const src = fs.readFileSync(path.join(qb, f), "utf8");
    assert.ok(!/\.reaches\b|\breachAt\b|\b(ball|b)\??\.meet\b/.test(src), `${f} reads the contest before it happens`);
  }
});
