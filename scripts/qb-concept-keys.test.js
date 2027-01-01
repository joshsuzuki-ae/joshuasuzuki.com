"use strict";

// A concept's read as data (qb/js/sim/offense.js `read`) and the key defender
// and his move on a snap (qb/js/sim/concept-keys.js). It adds and reads, and
// changes nothing: every snap, every answer key and a Daily come out the same
// with the read watched every tick, and with the data taken off the concepts.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const sim = path.join(__dirname, "..", "qb", "js", "sim");
const js = (file) => import(pathToFileURL(path.join(sim, file)).href);

async function load() {
  const [engine, knobs, offense, defense, keys, oracle, game] = await Promise.all(["engine.js", "knobs.js", "offense.js", "defense.js", "concept-keys.js", "oracle.js", "game.js"].map(js));
  return { engine, knobs, offense, defense, keys, oracle, game };
}

const FORMATION = { stick: "gunTrips", slantFlat: "gunTrips", smash: "gunDoubles", curlFlat: "gunDoubles", paShot: "aceTwins", yankee: "iPro", burnerPost: "aceTwins", daggerStick: "gunTrips" };
const READS = Object.keys(FORMATION);

const setupFor = (m, concept, coverage, seed = 500, more = {}) => ({ seed, knobs: m.knobs.KNOBS, los: 30, ballX: 160 / 6, dir: 1, down: 1, togo: 10, formation: FORMATION[concept] || "gunDoubles", concept, kill: concept, coverage, auto: true, ...more });

function snapped(m, concept, coverage, seed, more) {
  const s = m.engine.createSnap(setupFor(m, concept, coverage, seed, more));
  m.engine.command(s, { type: "snap" });
  return s;
}

// Runs the snap until the read has started and `after` more seconds have gone.
function atTheRead(m, s, after = 0) {
  let t0 = null;
  for (let i = 0; i < 600 && s.phase !== "dead"; i++) {
    const r = m.keys.keyMove(s);
    if (r && r.started && t0 == null) t0 = s.t;
    if (t0 != null && s.t >= t0 + after - 1e-9) return m.keys.keyMove(s);
    m.engine.step(s);
  }
  return null;
}

const coverageOf = (s, id) => {
  const d = s.byId[id];
  return `${d.role} ${d.ai.assign.t === "zone" ? d.ai.assign.zone : d.ai.assign.t}`;
};

test("the read is the note as data: one job, the route that starts it, and two moves that each point to the other route (or one that points away)", async () => {
  const m = await load();
  const withRead = Object.keys(m.offense.CONCEPTS).filter((k) => m.offense.CONCEPTS[k].keyRead);
  assert.deepEqual(withRead.sort(), READS.slice().sort(), "the concepts that carry a read");
  for (const k of withRead) {
    const c = m.offense.CONCEPTS[k];
    const { key, after, moves } = c.keyRead;
    assert.ok(m.keys.JOBS[key], `${k}: "${key}" is a job concept-keys.js can find`);
    assert.ok(moves.length === 1 || moves.length === 2, `${k}: one move or two`);
    // A call built on holding the post safety with the eyes names the route
    // under him for the engine (holdEyes): the one his move to the post is on.
    if (key === "post") {
      const toPost = moves.find((x) => c.routes[x.to] === "post");
      assert.ok(toPost && c.holdEyes === toPost.on, `${k}: the eyes hold ${toPost && toPost.on}, the route under the post safety`);
    }
    const [a, b] = moves;
    assert.ok(c.keyNote.includes(a.name), `${k}: the first move is in the note's own word ("${a.name}")`);
    if (!b) {
      // One move (is he on this route?): it points to another.
      for (const role of [after, a.on, a.to]) assert.ok(c.routes[role] && c.routes[role] !== "block", `${k}: ${role} runs a route`);
      assert.ok(a.on !== a.to && after === a.on, `${k}: on the route that starts the read, it points to another`);
      continue;
    }
    for (const role of [after, a.on, a.to, b.on, b.to]) assert.ok(c.routes[role] && c.routes[role] !== "block", `${k}: ${role} runs a route`);
    assert.ok(a.on === b.to && b.on === a.to && a.on !== b.on, `${k}: on one route, the read points to the other`);
    assert.notEqual(a.name, b.name, `${k}: the moves have different names`);
    assert.ok([a.on, b.on].includes(after), `${k}: the route that starts the read is one of the two`);
  }
});

test("the key defender is the man with that job in the coverage, on the side of the read", async () => {
  const m = await load();
  const who = (concept, coverage, more) => {
    const s = snapped(m, concept, coverage, 500, more);
    const k = m.keys.keyDefender(s);
    return k ? coverageOf(s, k.id) : null;
  };
  // The flat defender: a flat corner, a curl-flat or a seam-flat man to the call side.
  assert.equal(who("stick", "cover2"), "RCB flatR");
  assert.equal(who("stick", "cover2", { dir: -1 }), "LCB flatL", "the call flipped, the other corner");
  assert.equal(who("stick", "cover3"), "NB curlFlatS");
  assert.equal(who("stick", "cover3", { dir: -1 }), "NB curlFlatS");
  assert.equal(who("stick", "cover3Match"), "NB seamFlatS");
  assert.equal(who("curlFlat", "cover4"), "NB curlFlatS");
  assert.equal(who("slantFlat", "cover6"), "NB curlFlatS");
  // Nobody has the flat in man, and in Palms the corner and the curl man trade it.
  for (const coverage of ["cover0", "cover1", "twoMan", "cover1Dog", "palms"]) assert.equal(who("stick", coverage), null, `stick against ${coverage}: no flat defender to read`);
  // The corner is the corner, whatever he is playing.
  assert.equal(who("smash", "cover2"), "RCB flatR");
  assert.equal(who("smash", "cover3"), "RCB thirdR");
  assert.equal(who("smash", "cover1"), "RCB man");
  assert.equal(who("smash", "cover4", { dir: -1 }), "LCB quarterL");
  // The post safety: the one man in the deep middle; a two-deep coverage has none.
  for (const concept of ["paShot", "yankee", "burnerPost"]) {
    assert.equal(who(concept, "cover3"), "FS thirdM");
    assert.equal(who(concept, "cover1"), "FS deepMiddle");
    for (const coverage of ["cover2", "cover4", "cover6", "twoMan", "cover0"]) assert.equal(who(concept, coverage), null, `${concept} against ${coverage}: no post safety`);
  }
  // Every time there is a key he is a defender in coverage with the job's assignment.
  for (const concept of READS) {
    for (const coverage of Object.keys(m.defense.COVERAGES)) {
      for (const dir of [1, -1]) {
        const s = snapped(m, concept, coverage, 500, { dir });
        const k = m.keys.keyDefender(s);
        if (!k) continue;
        const d = s.byId[k.id];
        assert.ok(d && d.side === "D" && d.ai.assign.t !== "rush" && !d.rush, `${concept} against ${coverage}: the key is a man in coverage`);
        assert.equal(k.job, m.offense.CONCEPTS[concept].keyRead.key);
        const first = s.byRole[m.offense.CONCEPTS[concept].keyRead.moves[0].on];
        assert.equal(k.side, first.home.x < s.ballX ? -1 : 1, `${concept}: the side of the read's routes`);
      }
    }
  }
});

test("no key when the snap isn't running the read: a concept without one, a set without the receiver, a route changed at the line", async () => {
  const m = await load();
  const mesh = snapped(m, "mesh", "cover3");
  assert.equal(m.keys.keyDefender(mesh), null);
  assert.equal(m.keys.keyMove(mesh), null);
  assert.equal(m.keys.watchKey(mesh), null);
  // Stick from two by two has no arrow.
  const two = snapped(m, "stick", "cover3", 500, { formation: "gunDoubles" });
  assert.equal(m.keys.keyDefender(two), null);
  // A hot route on one of the read's two routes.
  const s = m.engine.createSnap(setupFor(m, "smash", "cover3"));
  assert.ok(m.keys.keyDefender(s), "smash as called has its key");
  assert.ok(m.engine.command(s, { type: "hotRoute", id: s.byRole.f2.id, route: "slant" }));
  assert.equal(m.keys.keyDefender(s), null, "the corner route was changed: no smash read");
  // A man in the read kept in to block.
  const shot = m.engine.createSnap(setupFor(m, "burnerPost", "cover3"));
  assert.ok(m.keys.keyDefender(shot), "Burner Post as called has its key");
  shot.byRole.f2.routeKey = "block";
  assert.equal(m.keys.keyDefender(shot), null, "the dig stayed in: no read");
});

test("his move: none before the route breaks, then the route he is on and the throw it points to", async () => {
  const m = await load();
  for (const concept of READS) {
    const read = m.offense.CONCEPTS[concept].keyRead;
    const names = read.moves.map((x) => x.name);
    const coverage = read.key === "post" ? "cover3" : "cover2";
    const s = snapped(m, concept, coverage);
    const before = m.keys.keyMove(s);
    assert.ok(before && !before.started && before.move === null && before.to === null, `${concept}: no move at the snap`);
    assert.equal(before.id, m.keys.keyDefender(s).id);
    const now = atTheRead(m, s, 0.5);
    assert.ok(now && now.started, `${concept}: the read starts when the ${read.after} route breaks`);
    assert.equal(before.late, null, `${concept}: no lateness before the read starts`);
    const [ra, rb] = read.moves.map((x) => x.on);
    const one = read.moves.length === 1;
    assert.ok(Number.isFinite(now.late[ra]) && (one || Number.isFinite(now.late[rb])), `${concept}: how late he is to each route`);
    if (now.move && one) {
      assert.ok(now.late[ra] < m.keys.KEY_MARGIN && Math.abs(m.keys.KEY_MARGIN - now.late[ra] - now.by) < 1e-9, `${concept}: on the one route, inside the margin`);
    } else if (now.move) {
      assert.ok(now.late[now.on] < now.late[now.on === ra ? rb : ra], `${concept}: he is on the route he is less late to`);
      assert.ok(Math.abs(Math.abs(now.late[ra] - now.late[rb]) - now.by) < 1e-9, `${concept}: \`by\` is the gap between the two`);
    } else if (one) assert.ok(now.late[ra] >= m.keys.KEY_MARGIN, `${concept}: no move when he isn't there`);
    if (now.move) {
      const move = read.moves[names.indexOf(now.move)];
      assert.ok(move, `${concept}: "${now.move}" is one of the read's two moves`);
      assert.equal(now.on, move.on);
      assert.equal(now.to, move.to);
      assert.equal(now.toId, s.byRole[move.to].id);
      if (!one) assert.ok(now.by >= m.keys.KEY_MARGIN);
    } else assert.equal(now.to, null);
  }
});

test("the moves say what the notes say: a deep-third corner bails off Smash, a seam-flat man sits on Stick, the post safety stays on top of Burner Post", async () => {
  const m = await load();
  const moves = (concept, coverage, after) => [500, 501, 502, 503, 504, 505].map((seed) => atTheRead(m, snapped(m, concept, coverage, seed, { dir: seed % 2 ? -1 : 1 }), after).move);
  // (Routes break at their own times from snap to snap: on one snap in six he may still be between the two.)
  const says = (concept, coverage, after, move, what) => {
    const seen = moves(concept, coverage, after);
    assert.ok(seen.filter((x) => x === move).length >= 5 && seen.every((x) => x === move || x === null), `${what} (${seen.join(", ")})`);
  };
  says("smash", "cover3", 0, "bails", "Cover 3: the corner bails, so the hitch");
  says("smash", "cover4", 0, "bails", "Quarters: the corner bails, so the hitch");
  says("smash", "cover2", 0, "squats", "Cover 2: the corner squats, so the corner route");
  // (On a snap or two he is still between the two when the stick breaks: no move yet.)
  const stick = moves("stick", "cover3Match", 0);
  assert.ok(stick.filter((x) => x === "sits").length >= 4 && !stick.includes("widens"), `Cover 3 Match: the seam-flat man sits on the stick, so the arrow (${stick.join(", ")})`);
  // The dig's read starts while the quarterback is still in his drop and the post is on its stem, so this
  // is read on the second beat, the dig's, once both routes are under way. Where the engine committed the
  // safety to the dig he has come down, and the read says so.
  const post = { stays: 0, held: 0, down: 0, jumped: 0 };
  for (let seed = 500; seed < 512; seed++) {
    const s = snapped(m, "burnerPost", "cover3", seed, { dir: seed % 2 ? -1 : 1 });
    assert.ok(atTheRead(m, s), `seed ${seed}: the read starts`);
    const r = atTheRead(m, s, Math.max(0.4, s.beats[1] - s.t));
    if (r.fact && r.fact.by === "jumped") {
      post.jumped += 1;
      if (r.move === "comes down") post.down += 1;
    } else {
      post.held += 1;
      if (r.move === "stays") post.stays += 1;
    }
  }
  assert.ok(post.held >= 6 && post.stays >= post.held - 1, `Cover 3: the safety stays on top of the post, so the dig (${post.stays} of ${post.held})`);
  assert.ok(post.down >= post.jumped - 1, `Cover 3: a safety committed to the dig has come down (${post.down} of ${post.jumped})`);
  says("slantFlat", "cover2", 0.5, "sinks", "Cover 2: the corner sinks under the slant, so the flat");
});

// Every held tick of a snap: the read, the key defender and the record.
function eachTick(m, concept, coverage, seed, more, visit) {
  const s = snapped(m, concept, coverage, seed, more);
  for (let i = 0; i < 700 && s.phase !== "dead"; i++) {
    if (s.phase === "live" && s.ball.state === "held") {
      const k = m.keys.keyMove(s);
      if (k && k.started) visit(s, k, s.byId[k.id]);
    }
    m.engine.step(s);
    if (s.phase === "live" && s.t > s.lastBeat + 0.8) break;
  }
}

test("the engine's own facts about the key defender are on the record: the safety's jump, a man corner's man, a deep corner's route", async () => {
  const m = await load();
  const seen = { jumped: 0, held: 0, man: 0, deep: 0, none: 0 };
  // The post safety: the fact is the engine's commit (coverage.js ai.jumped), from the tick it is made.
  for (const coverage of ["cover3", "cover1"]) {
    for (let seed = 500; seed < 524; seed++) {
      eachTick(m, "yankee", coverage, seed, {}, (s, k, d) => {
        if (d.ai.jumped) {
          assert.deepEqual(k.fact, { id: d.ai.jumped.id, by: "jumped", on: "f1" }, "the safety jumped the deep over");
          seen.jumped += 1;
        } else {
          assert.ok(!k.fact || k.fact.by !== "jumped", "no jump on the record without the engine's commit");
          seen.held += 1;
        }
      });
    }
  }
  assert.ok(seen.jumped > 100 && seen.held > 1000, `ticks with the safety committed ${seen.jumped}, not committed ${seen.held}`);
  // A corner in man: his man. A corner in a deep third: the route he has in the deep men's plan.
  for (let seed = 500; seed < 506; seed++) {
    eachTick(m, "smash", "cover1", seed, {}, (s, k, d) => {
      assert.deepEqual(k.fact, { id: d.ai.assign.targetId, by: "man", on: "f1" }, "Cover 1: the corner's man is the hitch");
      seen.man += 1;
    });
    eachTick(m, "smash", "cover3", seed, {}, (s, k, d) => {
      const mine = s.deepPlan && s.deepPlan.get(d.id);
      if (!mine) return void assert.equal(k.fact, null, "no route in the deep plan yet: no fact");
      assert.equal(k.fact.by, "deep");
      assert.equal(k.fact.id, mine.id, "the route the engine's deep plan gives him");
      if (mine.id === s.byRole.f2.id) seen.deep += 1;
    });
    // An underneath zone man: the engine keeps nothing to read.
    eachTick(m, "stick", "cover3", seed, {}, (s, k) => {
      assert.equal(k.fact, null);
      seen.none += 1;
    });
  }
  assert.ok(seen.man > 100 && seen.none > 100, `${seen.man} ticks in man, ${seen.none} with no fact`);
  assert.ok(seen.deep > 30, `the deep-third corner has the corner route on ${seen.deep} ticks`);
});

test("the move he has made is a fact: he can get to the route, he has left the other, and the engine's fact agrees", async () => {
  const m = await load();
  const { KEY_THERE, KEY_GONE } = m.keys;
  const deep = (s, d) => d.ai.assign.t === "zone" && s.zones[d.ai.assign.zone].kind === "deep";
  const named = {};
  let leanOnly = 0;
  for (const concept of READS) {
    const read = m.offense.CONCEPTS[concept].keyRead;
    for (const coverage of Object.keys(m.defense.COVERAGES)) {
      for (const seed of [500, 501, 502]) {
        eachTick(m, concept, coverage, seed, { dir: seed % 2 ? -1 : 1 }, (s, k, d) => {
          const c = k.commit;
          if (!c) {
            if (k.move) leanOnly += 1;
            return;
          }
          const move = read.moves.find((x) => x.name === c.move);
          assert.ok(move && c.on === move.on && c.to === move.to && c.toId === s.byRole[move.to].id, `${concept}: "${c.move}" is one of the read's moves`);
          named[`${concept}: ${c.move} (${c.by})`] = (named[`${concept}: ${c.move} (${c.by})`] || 0) + 1;
          // He can get there, and (with two routes) he has left the other.
          assert.ok(k.late[c.on] <= KEY_THERE, `${concept} against ${coverage}: on the ${c.on} route, ${k.late[c.on].toFixed(2)} s late`);
          const other = read.moves.find((x) => x !== move);
          if (other) assert.ok(k.late[other.on] >= KEY_GONE, `${concept} against ${coverage}: ${k.late[other.on].toFixed(2)} s late to the other route`);
          // Where the engine has him on one of the read's routes, it is that one.
          if (k.fact && k.fact.on) assert.equal(k.fact.on, c.on, `${concept} against ${coverage}: the engine has him on the ${k.fact.on} route (${k.fact.by})`);
          assert.equal(c.by, k.fact && k.fact.on ? k.fact.by : "reach");
          // The post safety is on the route under him only by the engine's commit, and stays only without one.
          if (k.job === "post") {
            if (s.byRole[c.on].routeKey === "post") assert.ok(!d.ai.jumped && c.by !== "jumped", `${concept}: he stays only when the engine hasn't committed him`);
            else assert.ok(d.ai.jumped && d.ai.jumped.id === s.byRole[c.on].id && c.by === "jumped", `${concept}: "${c.move}" only when the engine committed him`);
          } else if (deep(s, d)) assert.equal(c.by, "deep", `${concept} against ${coverage}: a deep zone man is on the route the deep plan gives him`);
        });
      }
    }
  }
  // The lean names a move far more often than he has made one.
  assert.ok(leanOnly > 2000, `${leanOnly} ticks with a lean and no move made`);
  for (const k of ["yankee: jumps (jumped)", "yankee: stays (reach)", "yankee: stays (deep)", "burnerPost: comes down (jumped)", "burnerPost: stays (reach)", "smash: squats (reach)", "smash: bails (deep)", "stick: sits (reach)", "stick: widens (reach)", "slantFlat: sinks (reach)", "curlFlat: widens (reach)", "daggerStick: sits (reach)"]) assert.ok(named[k] > 0, `seen: ${k} (${JSON.stringify(named)})`);
});

test("the move the record names is where he is when the ball arrives (and a jump is the engine's commit, every time)", async () => {
  const m = await load();
  // Each of the read's routes thrown at three moments after the read starts. The record at the release
  // against the catch: thrown to the route it has him on, he is within 4 yards of it when the ball gets
  // there; thrown to the other, he isn't. (The lean, on the same throws, for comparison.)
  const t = { commit: [0, 0], lean: [0, 0], by: {}, throws: 0, jumps: 0 };
  const wrong = [];
  for (const concept of READS) {
    const read = m.offense.CONCEPTS[concept].keyRead;
    const routes = [...new Set(read.moves.flatMap((x) => [x.on, x.to]))];
    for (const coverage of Object.keys(m.defense.COVERAGES)) {
      for (const seed of [500, 501, 502]) {
        for (const role of routes) {
          for (const after of [0.15, 0.5, 0.85]) {
            const s = snapped(m, concept, coverage, seed, { dir: seed % 2 ? -1 : 1 });
            if (!m.keys.keyDefender(s)) continue;
            let t0 = null;
            let asked = false;
            let rel = null;
            let dist = null;
            for (let i = 0; i < 1500 && s.phase !== "dead"; i++) {
              const held = s.phase === "live" && s.ball.state === "held";
              if (held) {
                const k = m.keys.keyMove(s);
                if (k && k.started && t0 == null) t0 = s.t;
                if (t0 != null && !asked && s.t >= t0 + after) asked = m.engine.command(s, { type: "throw", id: s.byRole[role].id, throwType: m.engine.autoThrowType(s, s.byRole[role]) });
                if (k) rel = { commit: k.commit, lean: k.move ? { move: k.move, on: k.on, to: k.to } : null, jumped: !!s.byId[k.id].ai.jumped, id: k.id };
              }
              const was = s.phase;
              m.engine.step(s);
              if (was === "air" && s.phase !== "air" && rel) dist = Math.hypot(s.byId[rel.id].x - s.byRole[role].x, s.byId[rel.id].y - s.byRole[role].y);
            }
            if (!asked || !rel || dist == null) continue;
            t.throws += 1;
            const fits = (c) => (role === c.on ? dist < 4 : role === c.to ? dist >= 4 : null);
            if (rel.lean && fits(rel.lean) !== null) {
              t.lean[1] += 1;
              if (fits(rel.lean)) t.lean[0] += 1;
            }
            const c = rel.commit;
            if (!c || fits(c) === null) continue;
            if (c.by === "jumped") t.jumps += 1;
            assert.ok(c.by !== "jumped" || rel.jumped, "a jump only when the engine committed him");
            t.commit[1] += 1;
            const b = (t.by[`${concept}: ${c.move}`] ||= [0, 0]);
            b[1] += 1;
            if (fits(c)) {
              t.commit[0] += 1;
              b[0] += 1;
            } else wrong.push(`${concept} against ${coverage}, seed ${seed}: "${c.move}" (${c.by}), thrown to ${role}, ${dist.toFixed(1)} yards from it at the catch`);
          }
        }
      }
    }
  }
  console.log(`  ${t.throws} throws. The move he has made fits at the catch on ${t.commit[0]} of ${t.commit[1]}; the lean on ${t.lean[0]} of ${t.lean[1]}. ${Object.entries(t.by).map(([k, [a, b]]) => `${k} ${a}/${b}`).join(", ")}`);
  for (const w of wrong) console.log(`  not where it said: ${w}`);
  assert.ok(t.commit[1] >= 200 && t.jumps >= 8, `${t.commit[1]} throws with a move on the record, ${t.jumps} of them a jump`);
  assert.ok(t.commit[0] / t.commit[1] >= 0.96, `the move he has made fits at the catch on ${t.commit[0]} of ${t.commit[1]}`);
  // (The lean is the lesser claim: it fits less often than the move he has made.)
  assert.ok(t.lean[0] / t.lean[1] < Math.min(0.95, t.commit[0] / t.commit[1] - 0.03), `the lean fits on ${t.lean[0]} of ${t.lean[1]}`);
});

test("watchKey keeps the read on the snap: who, when it started, every change of his move, and nothing once the ball is gone", async () => {
  const m = await load();
  const s = snapped(m, "stick", "cover3");
  // (Times set on the earlier clock, moved by how much later this drop is.)
  const shift = s.clock ? s.clock.shift : 0;
  let thrown = false;
  let atThrow = null;
  for (let i = 0; i < 900 && s.phase !== "dead"; i++) {
    const rec = m.keys.watchKey(s);
    assert.equal(rec, s.keyMoves);
    if (!thrown && s.phase === "live" && s.t >= 2.2 + shift) {
      m.engine.command(s, { type: "throw", id: s.byRole.f2.id, throwType: "bullet" });
      thrown = true;
    }
    m.engine.step(s);
    if (thrown && !atThrow && s.phase !== "live") atThrow = JSON.stringify(s.keyMoves);
  }
  const rec = s.keyMoves;
  assert.equal(rec.concept, "stick");
  assert.equal(rec.job, "flat");
  assert.equal(coverageOf(s, rec.id), "NB curlFlatS");
  assert.equal(rec.after, "f2");
  assert.ok(rec.startedAt > 0.8 + shift && rec.startedAt < 1.8 + shift, `the stick breaks at ${rec.startedAt}`);
  assert.ok(rec.moves.length >= 1, "he makes a move while the ball is held");
  const names = m.offense.CONCEPTS.stick.keyRead.moves.map((x) => x.name);
  let last = rec.startedAt;
  let prev = null;
  for (const mv of rec.moves) {
    assert.ok(names.includes(mv.move));
    assert.ok(mv.at >= last, "in order");
    assert.notEqual(mv.move, prev, "a new entry only when he goes to the other route");
    assert.equal(mv.toId, s.byRole[mv.to].id);
    last = mv.at;
    prev = mv.move;
  }
  assert.equal(JSON.stringify(rec), atThrow, "the record stops at the throw");
  // What he did, beside the lean. An underneath zone man: the engine keeps no fact about him.
  assert.equal(rec.fact, null);
  assert.ok(Array.isArray(rec.commits) && "commit" in rec);
});

test("watchKey keeps what he did beside the lean: the engine's fact with when it first held, and each move he made", async () => {
  const m = await load();
  const held = (concept, coverage, seed) => {
    const s = snapped(m, concept, coverage, seed);
    let jumpedAt = null;
    for (let i = 0; i < 700 && s.phase === "live" && s.t < s.lastBeat + 1; i++) {
      const rec = m.keys.watchKey(s);
      if (jumpedAt == null && s.byId[rec.id].ai.jumped) jumpedAt = s.t;
      // A move he has made is a move he is leaning to, never the other one.
      if (rec.commit) assert.equal(rec.commit.move, rec.now, `${concept} against ${coverage}, seed ${seed}, at ${s.t.toFixed(2)}`);
      m.engine.step(s);
    }
    const rec = s.keyMoves;
    let prev = null;
    let last = rec.startedAt;
    for (const c of rec.commits) {
      assert.notEqual(c.move, prev, "a new entry only when he makes the other move");
      assert.ok(c.at >= last, "in order");
      assert.equal(c.toId, s.byRole[c.to].id);
      assert.ok(rec.moves.some((x) => x.move === c.move && x.at <= c.at), "he leaned to it first");
      prev = c.move;
      last = c.at;
    }
    assert.ok(Array.isArray(rec.moves) && "now" in rec, "the lean is still there");
    return { s, rec, jumpedAt };
  };
  // Yankee against Cover 3, held to a second past the last beat. The lean has the safety jump the over
  // on most snaps, as the over crosses under him; the record names the jump only where the engine committed him.
  let jumps = 0;
  let leans = 0;
  for (let seed = 500; seed < 512; seed++) {
    const { rec, jumpedAt } = held("yankee", "cover3", seed);
    if (rec.moves.some((x) => x.move === "jumps")) leans += 1;
    const jump = rec.commits.find((c) => c.move === "jumps");
    if (jumpedAt == null) {
      assert.equal(jump, undefined, `seed ${seed}: no jump on the record, the engine never committed him`);
      assert.ok(!rec.fact || rec.fact.by !== "jumped");
      continue;
    }
    if (!jump) continue;
    jumps += 1;
    assert.equal(jump.by, "jumped");
    assert.equal(jump.to, "b1", "the safety jumped the over: the post");
    assert.ok(jump.at >= jumpedAt, "not before the engine committed him");
    assert.deepEqual({ by: rec.fact.by, on: rec.fact.on }, { by: "jumped", on: "f1" });
    assert.ok(Math.abs(rec.fact.at - jumpedAt) < 1e-9, "the fact carries when the engine committed him");
  }
  assert.ok(leans >= 8 && leans > jumps && jumps >= 1 && jumps <= 6, `the lean has him jump on ${leans} snaps of 12; he made the jump on ${jumps}`);
  // Smash against Cover 3: the corner's bail is the deep plan giving him the corner route. (The plan may
  // give it to him before the hitch breaks and the read starts.)
  const { rec } = held("smash", "cover3", 500);
  assert.deepEqual(rec.commits.map((c) => [c.move, c.to, c.by]), [["bails", "f1", "deep"]]);
  assert.deepEqual({ by: rec.fact.by, on: rec.fact.on }, { by: "deep", on: "f2" });
  assert.ok(rec.fact.at <= rec.commits[0].at && rec.moves[0].at <= rec.commits[0].at, "he leans and the plan gives him the route before he has made the move");
});

// Everything a snap did, to the whistle: where every player and the ball were
// on every tick, the pressure, the log, the throw and the result. The dice
// are dealt again at the throw, so it is the snaps where he holds it and
// runs that an extra draw would change: every tackle on him, the rusher he
// makes miss, a fumble and who recovers are drawn from the snap's dice.
function playOut(m, setup, watch) {
  const s = m.engine.createSnap(setup);
  const seen = [];
  const mark = () => {
    let line = `${s.phase}|${s.t.toFixed(4)}`;
    for (const p of [...s.offense, ...s.defense]) line += `|${p.x},${p.y},${p.vx},${p.vy},${p.status || ""}`;
    if (s.ball) line += `|${s.ball.state},${s.ball.x},${s.ball.y}`;
    seen.push(line);
  };
  m.engine.command(s, { type: "snap" });
  let thrown = false;
  for (let i = 0; i < 1500 && s.phase !== "dead"; i++) {
    if (watch) {
      m.keys.watchKey(s);
      m.keys.keyMove(s);
      m.keys.keyDefender(s);
    }
    if (setup.throwAt == null && s.phase === "live" && s.t >= 1.4) m.engine.command(s, { type: "move", x: setup.dir, y: 0.4, sprint: true });
    if (!thrown && setup.throwAt != null && s.phase === "live" && s.t >= setup.throwAt) {
      m.engine.command(s, { type: "throw", id: s.byRole[setup.throwTo].id, throwType: m.engine.autoThrowType(s, s.byRole[setup.throwTo]) });
      thrown = true;
    }
    m.engine.step(s);
    mark();
  }
  return JSON.stringify({ seen, result: s.result, log: s.log, throwInfo: s.throwInfo, pressure: s.pressure });
}

// Takes `read` off every concept for the length of `fn`.
function withoutTheData(m, fn) {
  const kept = {};
  for (const [k, c] of Object.entries(m.offense.CONCEPTS)) {
    if (!c.keyRead) continue;
    kept[k] = c.keyRead;
    delete c.keyRead;
  }
  try {
    return fn();
  } finally {
    for (const [k, r] of Object.entries(kept)) m.offense.CONCEPTS[k].keyRead = r;
  }
}

test("it changes nothing: every snap plays out the same, tick for tick to the whistle, watched or not and with the data taken away", async () => {
  const m = await load();
  let snaps = 0;
  let withKey = 0;
  const ends = {};
  const coverages = Object.keys(m.defense.COVERAGES);
  for (const concept of [...READS, "mesh", "drive"]) {
    const c = m.offense.CONCEPTS[concept];
    const read = c.keyRead;
    // A concept with a read: one snap thrown at one of the read's two routes (so the catch, the run
    // after it and the tackle are compared) and one where he holds it and runs until he is brought
    // down. A concept without one: thrown at its first read.
    for (const [k, coverage] of coverages.entries()) {
      for (const seed of read ? [11, 13] : [12]) {
        const throwTo = read ? read.moves[k % read.moves.length].to : c.reads[0];
        const setup = { ...setupFor(m, concept, coverage, seed, { dir: (k + seed) % 2 ? -1 : 1 }), throwAt: seed === 13 ? null : 1.6 + (k % 3) * 0.3, throwTo };
        const plain = playOut(m, setup, false);
        const kind = JSON.parse(plain).result?.kind;
        ends[kind] = (ends[kind] || 0) + 1;
        const watched = playOut(m, setup, true);
        const bare = withoutTheData(m, () => playOut(m, setup, false));
        assert.ok(plain === watched, `${concept} against ${coverage}, seed ${seed}: watching the key changed the snap`);
        assert.ok(plain === bare, `${concept} against ${coverage}, seed ${seed}: the read data changed the snap`);
        snaps += 1;
        if (read && m.keys.keyDefender(m.engine.createSnap(setup))) withKey += 1;
      }
    }
  }
  assert.ok(snaps >= 220 && withKey >= 80, `${snaps} snaps compared, ${withKey} of them with a key`);
  console.log(`  ${snaps} snaps compared, ${withKey} with a key; they ended ${Object.entries(ends).map(([k, n]) => `${k} ${n}`).join(", ")}`);
  assert.ok(ends.complete >= 30 && ends.incomplete >= 15 && (ends.sack || 0) + (ends.scramble || 0) >= 60, `the snaps compared end every way: ${JSON.stringify(ends)}`);
});

test("it changes nothing: the answer keys and a Daily are the same with the data taken away", async () => {
  const m = await load();
  const keyFor = (concept, coverage) => JSON.stringify(m.oracle.analyzeSnap({ ...setupFor(m, concept, coverage, 42), auto: false }));
  for (const [concept, coverage] of [["stick", "cover3"], ["yankee", "cover1"]]) {
    const a = keyFor(concept, coverage);
    const b = withoutTheData(m, () => keyFor(concept, coverage));
    assert.ok(a && a !== "null", `${concept} against ${coverage} has an answer key`);
    assert.ok(a === b, `${concept} against ${coverage}: the answer key changed`);
  }
  // The first date from here whose five call three concepts that carry a read.
  const daily = (dateKey) => {
    const g = m.game.createGame("daily", m.knobs.KNOBS, { dateKey });
    while (g.scenarios.length < g.total) m.game.addDailySnap(g);
    return g;
  };
  const readsIn = (g) => { const called = new Set(g.scenarios.flatMap((s) => [s.concept, s.kill])); return READS.filter((k) => called.has(k)).length; };
  let dateKey = null;
  let a = null;
  for (let day = 10; day <= 15 && (!a || readsIn(a) < 3); day++) a = daily((dateKey = `2026-12-${day}`));
  assert.ok(readsIn(a) >= 3, "the Daily compared calls concepts that carry a read");
  const b = withoutTheData(m, () => daily(dateKey));
  assert.ok(JSON.stringify({ scenarios: a.scenarios, weather: a.weather }) === JSON.stringify({ scenarios: b.scenarios, weather: b.weather }), "the Daily changed");
});

test("it only reads: no dice in the file, one field written, and nothing else in the simulation looks at either", async () => {
  const src = fs.readFileSync(path.join(sim, "concept-keys.js"), "utf8");
  const code = src.replace(/\/\/.*$/gm, "");
  assert.ok(!/\brng\b|Math\.random|createRng/.test(code), "concept-keys.js draws from no dice");
  const writes = code.match(/\b[\w.]+(\[[^\]]+\])?\s*(=|\+=|-=|\+\+|--)(?!=)/g) || [];
  const toState = writes.filter((w) => /^(state|s|d|p|r|key|read|c)\./.test(w.trim()));
  assert.deepEqual([...new Set(toState.map((w) => w.replace(/\s*=$/, "").trim()))], ["state.keyMoves"], "the only thing it writes on a snap is state.keyMoves");
  for (const f of fs.readdirSync(sim)) {
    if (!f.endsWith(".js") || f === "concept-keys.js") continue;
    // offense.js defines each concept's keyRead; nothing may read it.
    const other = fs.readFileSync(path.join(sim, f), "utf8").replace(/\/\/.*$/gm, "").replace(/^\s+keyRead: \{/gm, "");
    assert.ok(!/concept-keys|keyRead|keyMove|keyDefender|watchKey/.test(other), `${f} doesn't use the key`);
  }
});
