"use strict";

const nodeTest = require("node:test");
// verify.sh runs this file as QB_HC_SHARDS shards (HC_SIM_SHARD is "i/n"):
// every test in exactly one. The heaviest tests are placed by name so both
// shards come out about even; the rest go round in order.
const SHARD = process.env.HC_SIM_SHARD ? process.env.HC_SIM_SHARD.split("/").map(Number) : null;
const PLACED = [
  ["no call is a cheat code", 0],
  ["sacks come from pressure:", 0],
  ["max protect on four verticals", 0],
  ["the simulated quarterback plays like a believable starter", 0],
  ["third and short: an underneath defender cuts", 0],
  ["drawn separator keeps locked block pairs together", 1],
  ["short yardage converts about as often", 1],
  ["call results predicate audit:", 1],
  ["every play of every book runs on QB1's engine", 1],
  ["play-action is only as good as the fake:", 1],
  ["no ready-made shot is a sack trap", 1],
  ["the Flea Flicker is a run-down call", 1],
  ["Stick, Dagger-Stick and Burner Post are read off", 1],
  ["3D separator hands only tackle carry", 1],
  ["a pass with nobody underneath comes with an outlet:", 1],
  ["freed edge rusher clears beaten tackle", 1],
];
let order = 0;
function test(name, fn) {
  if (!SHARD) return nodeTest(name, fn);
  const [i, n] = SHARD;
  const placed = PLACED.find(([prefix]) => name.startsWith(prefix));
  const shard = placed ? placed[1] % n : order++ % n;
  if (shard === i) return nodeTest(name, fn);
}
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const ROOT = path.join(__dirname, "..");
const load = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href);

async function modules() {
  const names = ["install", "call", "custom", "snap", "qb-ai", "defense-ai", "roster", "drive", "sheet", "feedback"];
  const mods = await Promise.all(names.map((n) => load(`hc/js/${n}.js`)));
  const m = Object.fromEntries(names.map((n, i) => [n.replace(/-(.)/g, (_, c) => c.toUpperCase()), mods[i]]));
  m.random = await load("qb/js/sim/rng.js");
  m.lexicon = await load("qb/js/audio/lexicon.js");
  m.offense = await load("qb/js/sim/offense.js");
  m.routes = await load("qb/js/sim/routes.js");
  m.knobs = await load("qb/js/sim/knobs.js");
  m.runGame = await load("qb/js/sim/run-game.js");
  m.defense = await load("qb/js/sim/defense.js");
  m.players = await load("qb/js/sim/players.js");
  m.keys = await load("qb/js/sim/concept-keys.js");
  return m;
}

const SIT = { down: 1, togo: 10, los: 30, ballX: 160 / 6, quarter: 1, clock: 600, margin: 0 };
// A concept's read as data (the engine's offense.js). The one place HC1 names the field: `keyRead` from the
// engine's next round, `read` before it.
const keyReadOf = (concept) => concept.keyRead || concept.read;
const neutral = (over = {}) => ({ coverage: "cover3", personnel: "nickel", pRun: 0.5, mods: {}, why: [], paBite: 0.6, ...over });

// Every legal call of a book: each play from each formation it can run from,
// with every motion, protection and tag that applies.
function* everyCall(m, book, { full = false } = {}) {
  const inst = m.install.installFor(book);
  for (const personnel of Object.keys(m.offense.PERSONNEL)) {
    for (const formation of m.offense.formationsFor(personnel)) {
      for (const play of inst.plays) {
        if (m.call.playAllowed(play, formation)) continue;
        const base = m.call.normalizeCall({ book, personnel, formation, dir: 1, play: play.id });
        yield base;
        if (!full) continue;
        for (const motion of m.call.MOTION_ORDER) if (motion !== "none" && m.offense.motionAllowed(formation, motion)) yield m.call.normalizeCall({ ...base, motion, dir: -1 });
        for (const protection of m.call.PROTECTION_ORDER) {
          if (!m.call.protectionAllowed(base, protection)) continue;
          const c = m.call.normalizeCall({ ...base, protection });
          for (const tag of m.call.tagOptions(c)) yield m.call.normalizeCall({ ...c, tag: tag.id });
        }
      }
    }
  }
}

test("every HC1 call is spoken in words the recorded coach voice has", async () => {
  const m = await modules();
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "qb", "audio", "manifest.json"), "utf8"));
  const has = (id) => !!manifest.clips[id];
  let n = 0;
  for (const book of m.install.PLAYBOOK_ORDER) {
    for (const call of everyCall(m, book, { full: true })) {
      const tokens = m.call.callTokens(call);
      const { groups, missing } = m.lexicon.callClipGroups(tokens, has);
      assert.deepEqual(missing, [], `${m.call.callText(call)}: no clip for ${missing.join(", ")}`);
      assert.ok(groups.length >= 3, m.call.callText(call));
      n += 1;
    }
  }
  assert.ok(n > 2000, `only ${n} calls checked`);
});

test("a call is assembled in order: personnel, formation, motion, protection, play, tag", async () => {
  const m = await modules();
  const call = m.call.normalizeCall({ book: "shanahan", personnel: "21", formation: "iPro", dir: 1, play: "yankee", motion: "across", protection: "max" });
  assert.equal(m.call.callText(call), "21 Personnel, Brown Right, Z Zip, 19 Max, Yankee");
  const tagged = m.call.normalizeCall({ book: "mccarthy", personnel: "11", formation: "gunDoubles", dir: -1, play: "smash", protection: "strong", tag: "X:go" });
  assert.equal(m.call.callText(tagged), "11, Gun Split Left, 60 Lion, Smash, X Go");
  const run = m.call.normalizeCall({ book: "mcvay", personnel: "13", formation: "tight13", dir: 1, play: "duo", tag: "weak" });
  assert.equal(m.call.callText(run), "13, Tight Right, Duo Left");
  const kinds = m.call.callTokens(call).map((t) => t.kind);
  assert.deepEqual(kinds, ["personnel", "formation", "motion", "protection", "concept"]);
});

test("each playbook installs its plays, a run package and every personnel grouping", async () => {
  const m = await modules();
  for (const book of m.install.PLAYBOOK_ORDER) {
    const inst = m.install.installFor(book);
    assert.deepEqual([...inst.groups].sort(), Object.keys(m.offense.PERSONNEL).sort(), `${book} groupings`);
    assert.ok(inst.plays.filter((p) => p.type === "run").length >= 4, `${book} run package`);
    assert.ok(inst.plays.length >= 11);
  }
});

test("every play of every book runs on QB1's engine to a real result, the same every time", async () => {
  const m = await modules();
  let n = 0;
  for (const book of m.install.PLAYBOOK_ORDER) {
    for (const call of everyCall(m, book)) {
      const spec = { call, defense: neutral({ personnel: ["12", "13", "21"].includes(call.personnel) ? "base" : "nickel" }), sit: SIT, seed: 100 + n };
      const a = m.snap.runToEnd(m.snap.createPlay(spec));
      const b = m.snap.runToEnd(m.snap.createPlay(spec));
      assert.ok(a && Number.isFinite(a.yards), `${m.call.callText(call)}: ${JSON.stringify(a)}`);
      assert.deepEqual({ kind: a.kind, yards: a.yards }, { kind: b.kind, yards: b.yards }, m.call.callText(call));
      if (m.install.isRun(m.call.playOf(call))) assert.equal(a.kind, "run");
      n += 1;
    }
  }
  assert.ok(n > 400);
});

test("the called motion, protection and tag are what the engine runs", async () => {
  const m = await modules();
  const base = { book: "mccarthy", personnel: "11", formation: "gunDoubles", dir: 1, play: "drive" };
  const still = m.snap.createPlay({ call: m.call.normalizeCall(base), defense: neutral(), sit: SIT, seed: 5 });
  m.snap.runToEnd(still);
  assert.equal(still.state.motion, null);
  const moved = m.snap.createPlay({ call: m.call.normalizeCall({ ...base, motion: "across" }), defense: neutral(), sit: SIT, seed: 5 });
  m.snap.runToEnd(moved);
  assert.equal(moved.state.motion.type, "across");
  assert.equal(moved.state.byId[moved.state.motion.id].label, "H");
  // Protection: scat sends the back out, max keeps the back and the tight end in.
  const blockers = (protection) => {
    const p = m.snap.createPlay({ call: m.call.normalizeCall({ ...base, protection }), defense: neutral(), sit: SIT, seed: 5 });
    while (!p.snapped && !p.tick());
    return p.state.offense.filter((o) => o.pos !== "OL" && (o.routeKey === "block" || o.routeKey === "checkdown")).length;
  };
  assert.equal(blockers("scat"), 0);
  assert.equal(blockers("weak"), 1);
  assert.equal(blockers("max"), 2);
  assert.equal(m.call.protectionCount(m.call.normalizeCall({ ...base, protection: "max" })), 7);
  // The slide is the engine's.
  const slide = (protection) => m.snap.buildSnap({ call: m.call.normalizeCall({ ...base, protection }), defense: neutral(), sit: SIT, seed: 5 }).slide;
  assert.equal(slide("weak"), -1);
  assert.equal(slide("strong"), 1);
  // A tag changes one route and makes that man the first look, even after a motion re-deals the routes.
  const tagged = m.snap.createPlay({ call: m.call.normalizeCall({ ...base, motion: "across", tag: "Z:post" }), defense: neutral(), sit: SIT, seed: 5 });
  while (!tagged.snapped && !tagged.tick());
  const z = tagged.state.offense.find((o) => o.label === "Z");
  assert.equal(z.routeKey, "post");
  assert.equal(tagged.state.reads[0].id, z.id);
});

test("the simulated quarterback plays like a believable starter", async () => {
  const m = await modules();
  // The calls come from the sheet's section for the spot, sent in by the simulated caller the balance is
  // measured with (scripts/hc-sim/caller.mjs): he runs about as often as NFL callers do there.
  const { pickCall } = await load("scripts/hc-sim/caller.mjs");
  const t = { att: 0, comp: 0, yds: 0, sack: 0, int: 0, away: 0, runs: 0, runYds: 0, plays: 0, runCalls: 0, draws: 0 };
  for (let g = 0; g < 60; g++) {
    const book = m.install.PLAYBOOK_ORDER[g % 5];
    const inst = m.install.installFor(book);
    const dc = m.defenseAi.createCoordinator(m.random.createRng(`dc${g}`));
    const pick = m.random.createRng(`pick${g}`);
    for (let i = 0; i < 24; i++) {
      const sit = { ...SIT, down: pick.int(1, 3), togo: pick.int(2, 11), los: pick.int(15, 75) };
      const section = m.sheet.sectionFor({ ...sit, us: 0, them: 0, section: "openers" }, i);
      const call = pickCall(pick, m.sheet.quickCalls(inst, section, sit), section);
      const play0 = m.call.playOf(call);
      t.plays += 1;
      if (play0.type === "run") t.runCalls += 1;
      if (play0.runType === "draw") t.draws += 1;
      const defense = m.defenseAi.callDefense(dc, sit, call, m.knobs.KNOBS);
      const play = m.snap.createPlay({ call, defense, sit, seed: g * 100 + i });
      const r = m.snap.runToEnd(play);
      m.defenseAi.recordPlay(dc, sit, call, defense, { kind: r.kind, yards: m.snap.gainOf(r), success: m.snap.isSuccess(r, sit) });
      if (r.kind === "run") {
        t.runs += 1;
        t.runYds += r.yards;
      } else if (r.kind === "sack") t.sack += 1;
      else {
        t.att += 1;
        if (play.state.throwInfo && play.state.throwInfo.throwaway) t.away += 1;
        if (r.kind === "complete") {
          t.comp += 1;
          t.yds += r.yards;
        }
        if (r.kind === "int") t.int += 1;
      }
    }
  }
  // Each band sits two or three points either side of the signed-off long-run mean (noted beside it), so a
  // drift in the quarterback or the engine under him fails here. 60 games (1,440 snaps) keeps sampling error
  // below the yards-per-attempt band without changing any signed-off band. Reset bands only on a retune.
  const comp = t.comp / t.att;
  const ypa = t.yds / t.att;
  const sack = t.sack / (t.att + t.sack);
  assert.ok(comp > 0.615 && comp < 0.675, `completion rate ${comp.toFixed(3)}`); // 0.635 (0.633 over 3,600 snaps)
  assert.ok(ypa > 6.13 && ypa < 7.13, `yards per attempt ${ypa.toFixed(2)}`); // 6.44 (6.63 over 3,600 snaps)
  // Sacks come from pressure (qb-ai.js heldUp): with a loose rusher closing, some snaps he doesn't get it out.
  assert.ok(sack > 0.045 && sack < 0.095, `sack rate ${sack.toFixed(3)}`); // 0.047
  // Over whole games he is picked on 2.2% of throws, the floor of the 2.2 to 2.5% target (it was 1.5% until
  // the engine made a defender on the ball underneath take it more often). He was not tuned to get there:
  // his throws are where a starter's are, about 15% into tight or covered windows.
  assert.ok(t.int / t.att > 0.005 && t.int / t.att < 0.028, `interception rate ${(t.int / t.att).toFixed(3)}`); // 0.015
  // (Low against Sundays' 5%: a pass with nobody underneath comes with a back who checks and releases.)
  assert.ok(t.away / t.att > 0.003 && t.away / t.att < 0.035, `throwaway rate ${(t.away / t.att).toFixed(3)}`); // 0.015
  assert.ok(t.runYds / t.runs > 3.80 && t.runYds / t.runs < 4.70, `yards per carry ${(t.runYds / t.runs).toFixed(2)}`); // 4.26
  // The caller: with a third of these snaps on third down he runs on about a third of them, and the draw is a change-up.
  assert.ok(t.runCalls / t.plays > 0.28 && t.runCalls / t.plays < 0.34, `runs called on ${(t.runCalls / t.plays).toFixed(2)} of plays`);
  assert.ok(t.draws / t.runCalls < 0.18, `draws are ${(t.draws / t.runCalls).toFixed(2)} of the runs called`);
});

// One call, a fresh coordinator every snap, on first and ten: yards per call
// and what went wrong when it went wrong.
function trial(m, call, { reps = 80, sit = SIT, force = null, back = null, against = null } = {}) {
  const t = { yards: 0, sq: 0, sacks: 0, away: 0, ints: 0, convert: 0, converts: [] };
  for (let i = 0, n = 0; n < reps; i++) {
    const dc = m.defenseAi.createCoordinator(m.random.createRng(`trial${i}`));
    const defense = force ? force(dc, i) : m.defenseAi.callDefense(dc, sit, call, m.knobs.KNOBS);
    // `against: "pressure"`: only the snaps the coordinator answered with a pressure; "coverage": the rest.
    if (against && !!m.defense.COVERAGES[defense.coverage].pressure !== (against === "pressure")) continue;
    n += 1;
    const team = m.roster.createTeam();
    // A substitution: this man at running back.
    if (back) team.pins["RB:RB"] = back;
    const play = m.snap.createPlay({ call, defense, sit, seed: 500 + i, team, lineup: m.roster.lineupFor(team, call.formation) });
    const r = m.snap.runToEnd(play);
    const gain = r.kind === "int" ? 0 : m.snap.gainOf(r);
    t.yards += gain;
    t.sq += gain * gain;
    t.converts.push(gain >= sit.togo ? 1 : 0);
    if (gain >= sit.togo) t.convert += 1;
    if (r.kind === "sack") t.sacks += 1;
    if (r.kind === "int") t.ints += 1;
    if (play.state.throwInfo && play.state.throwInfo.throwaway) t.away += 1;
  }
  const mean = t.yards / reps;
  // `se`: the standard error of yards a call on this sample.
  return { yards: mean, se: Math.sqrt(Math.max(0, t.sq / reps - mean * mean) / reps), sacks: t.sacks / reps, away: t.away / reps, ints: t.ints / reps, convert: t.convert / reps, converts: t.converts, reps };
}

// A band on a number (not on a limit) is centred on what a large sample measures and is SES standard
// errors of the test's own sample either side, so an engine head that changes no football doesn't trip it.
// A band reset to whatever a small sample happened to measure trips at the next head. (Three, not two:
// there are fifteen of these, and at two one of them would trip at every other head by chance.)
// HC_CENTRES=1 runs these tests on eight times the snaps and prints the centres to put in CENTRES, at each
// retune:  HC_CENTRES=1 node --test scripts/hc-sim.test.js 2>&1 | grep CENTRE
const BIG = process.env.HC_CENTRES ? 8 : 1;
const SES = 3;
const CENTRES = {
  "johnson:boot-flood": 6.794,
  "johnson:flea-flicker": 8.046,
  "reid:texas": 5.728,
  "shanahan:boot-keeper": 5.562,
  "all-go, max protect: thrown away": 0.646,
  "all-go, max protect: yards a call": 1.967,
  "all-go, the back out: yards a call": 4.351,
  "all-go-special, max protect: thrown away": 0.67,
  "all-go-special, max protect: yards a call": 2.569,
  "all-go-special, the back out: yards a call": 4.974,
  "shallow on third and 3": 0.635,
  "drive on third and 3": 0.689,
  "runs, third and one, the power back": 0.744,
  "runs, third and one, the feature back": 0.652,
  "runs, third and three": 0.532,
};
const seOfRate = (p, n) => Math.sqrt((p * (1 - p)) / n);
function near(name, value, se, { floor = false } = {}) {
  if (BIG > 1) return void console.log(`CENTRE "${name}": ${value.toFixed(3)},`);
  const centre = CENTRES[name];
  assert.ok(centre !== undefined, `no centre for ${name}`);
  const off = value - centre;
  assert.ok(floor ? off >= -SES * se : Math.abs(off) <= SES * se, `${name}: ${value.toFixed(3)}; a large sample measures ${centre} and ${SES} standard errors of this one are ${(SES * se).toFixed(3)}`);
}

// Calls allowed over their first-and-10 band, by how many yards, each with its reason where it is used.
const OVER_BAND = { "shanahan:yankee": 3 };

test("no call is a cheat code and none is a wasted call", async () => {
  const m = await modules();
  const seen = {};
  const measured = {};
  for (const book of m.install.PLAYBOOK_ORDER) {
    const inst = m.install.installFor(book);
    // Each call is measured with the protection the sheet sends it in with (13 Leak Shot with max protect,
    // the four-vertical calls sliding strong).
    const sent = {};
    for (const section of ["normal", "thirdLong"]) for (const q of m.sheet.quickCalls(inst, section, SIT)) sent[q.call.play] = q.call.protection;
    for (const play of inst.plays) {
      if (play.type === "run" || !play.book) continue;
      const formation = play.formations[0];
      const call = m.call.normalizeCall({ book, personnel: m.install.FORMATIONS[formation].personnel, formation, dir: 1, play: play.id, motion: "none", protection: sent[play.id] || "weak" });
      // Shots are boom or bust: they need more snaps to settle (over 200 a shot's yards swing by more than one a call).
      const shot = play.type === "pa" || play.type === "trick";
      const reps = shot ? 500 : play.type === "dropback" ? 150 : 80;
      const r = trial(m, call, { reps });
      seen[`${book}:${play.id}`] = r.yards;
      measured[`${book}:${play.id}`] = { call, reps, se: r.se };
      // The bands are 3 to 12 yards a call, 3 to 15 for a shot. One named exception: Yankee, up to 3 yards
      // over. With an underneath man walling its deep over it measures 14.8 over 4,000 snaps, which these
      // 500 would put past 15 about four times in ten. The over is still caught 83% against man (the man on
      // it trails it), which is on the engine's list; the exception goes when that lands.
      // (13 Leak Shot needs none now: 11.8.)
      const over = OVER_BAND[`${book}:${play.id}`] || 0;
      assert.ok(r.yards >= 3 && r.yards <= (shot ? 15 : 12) + over, `${book} ${play.name}: ${r.yards.toFixed(1)} yards a call`);
    }
  }
  // The calls the first build got wrong (Yankee inside its named exception).
  for (const key of ["shanahan:yankee", "johnson:long-fake-dig"]) assert.ok(seen[key] < 15 + (OVER_BAND[key] || 0), `${key} ${seen[key].toFixed(1)}`);
  // Floors: no more than SES standard errors under what a large sample measures. (Texas was 7.6 before the
  // engine's underneath zone men handed receivers on to each other. Boot Keeper's flat is the fullback's,
  // and man coverage covers him.)
  for (const key of ["johnson:boot-flood", "johnson:flea-flicker", "reid:texas", "shanahan:boot-keeper"]) {
    const { call, reps, se } = measured[key];
    near(key, BIG > 1 ? trial(m, call, { reps: reps * BIG }).yards : seen[key], se, { floor: true });
  }
  // Boot Keeper is the riskier of the two boots, not the better one for free.
  assert.ok(seen["shanahan:boot-keeper"] < seen["johnson:boot-flood"] + 1.5, `boot keeper ${seen["shanahan:boot-keeper"].toFixed(1)} vs boot flood ${seen["johnson:boot-flood"].toFixed(1)}`);
});

test("max protect on four verticals costs the checkdown: thrown away, not held until the pocket goes", async () => {
  const m = await modules();
  // Max protect keeps the back in: there is no checkdown. He used to wait on it for 4.3 seconds and was
  // sacked on two calls in three. Now, on first and 10, both are thrown away on about seven calls in ten for
  // a yard or two a call, and with the back out (the checkdown) they are about five a call, sacked 4 to 7%,
  // which is why the sheet sends these two in sliding strong. The numbers are in CENTRES.
  for (const [book, id] of [["mccarthy", "all-go"], ["reid", "all-go-special"]]) {
    const base = m.call.normalizeCall({ book, personnel: "11", formation: "gunTrips", dir: 1, play: id, motion: "none" });
    const shot = trial(m, m.call.normalizeCall({ ...base, protection: "max" }), { reps: 600 * BIG });
    const outlet = trial(m, base, { reps: 600 * BIG });
    const line = `${id} with max protect: sacked ${shot.sacks.toFixed(2)}, thrown away ${shot.away.toFixed(2)}, intercepted ${shot.ints.toFixed(2)}, ${shot.yards.toFixed(1)} yards a call`;
    assert.ok(shot.sacks < 0.07, line);
    assert.ok(shot.ints < 0.09, line);
    assert.ok(shot.away > 0.5, line);
    assert.ok(outlet.sacks < 0.11 && outlet.yards > shot.yards + 2, `${id} with the back out: sacked ${outlet.sacks.toFixed(2)}, ${outlet.yards.toFixed(1)} yards a call`);
    near(`${id}, max protect: thrown away`, shot.away, seOfRate(shot.away, shot.reps));
    near(`${id}, max protect: yards a call`, shot.yards, shot.se);
    near(`${id}, the back out: yards a call`, outlet.yards, outlet.se);
  }
});

test("no ready-made shot is a sack trap, and each comes with the protection it needs", async () => {
  const m = await modules();
  // The sheet's shots, as it calls them on a normal down and on third and long.
  const seen = new Map();
  for (const book of m.install.PLAYBOOK_ORDER) {
    const inst = m.install.installFor(book);
    for (const [section, sit] of [["normal", SIT], ["thirdLong", { ...SIT, down: 3, togo: 8 }]]) {
      for (const q of m.sheet.quickCalls(inst, section, sit)) if (q.kind === "shot") seen.set(`${book}:${q.call.play}`, q.call);
    }
  }
  assert.equal(seen.size, 5, `${seen.size} shots on the sheets`);
  const want = { "all-go": "strong", "all-go-special": "strong", "13-leak-shot": "max", yankee: "weak", "flea-flicker": "weak" };
  for (const [key, call] of seen) {
    assert.equal(call.protection, want[call.play], `${key} comes with ${call.protection}`);
    const r = trial(m, call, { reps: 150 });
    // Neither a sack trap nor a throwaway: each is sacked on 1 to 7% of these snaps and thrown away on 1%,
    // but for the Leak Shot. A named exception: on the engine's longer fake its leak to the flat has run
    // out of field by the time he is set, so with max protect he has one route left. Without Zip pulling
    // the Cover 3 corners inside onto that deep crosser, it stays well under the 33% ceiling (~26%).
    assert.ok(r.away < (call.play === "13-leak-shot" ? 0.33 : 0.1), `${key} is thrown away on ${r.away.toFixed(2)} of its calls`);
    assert.ok(r.sacks < 0.1, `${key} (${call.protection}) is sacked on ${r.sacks.toFixed(2)} of its calls, thrown away on ${r.away.toFixed(2)}, ${r.yards.toFixed(1)} yards a call`);
  }
});

test("a pass with nobody underneath comes with an outlet: the back checks and releases, and max protect keeps him in", async () => {
  const m = await modules();
  const callOf = (book, id, over = {}) => {
    const play = m.install.installFor(book).playById[id];
    const formation = play.formations[0];
    return m.call.normalizeCall({ book, personnel: m.install.FORMATIONS[formation].personnel, formation, dir: 1, play: id, motion: "none", ...over });
  };
  // Yankee from the I: the post and the deep cross, and both backs and the tight end blocking.
  const yankee = callOf("shanahan", "yankee");
  assert.equal(m.call.outletOf(yankee).pos, "RB");
  assert.equal(m.call.engineProtection(yankee), "check");
  const s = m.snap.buildSnap({ call: yankee, defense: neutral(), sit: SIT, seed: 1 });
  assert.equal(s.byRole.rb.routeKey, "checkdown");
  assert.equal(s.reads[s.reads.length - 1].role, "rb", "he is the last look");
  assert.equal(s.byRole.b2.routeKey, "block", "the fullback still blocks");
  // Max protect is the coach keeping him in: the play as drawn.
  const kept = callOf("shanahan", "yankee", { protection: "max" });
  assert.equal(kept.protection, "max", "max protect can be called on it");
  assert.equal(m.call.outletOf(kept), null);
  assert.equal(m.call.engineProtection(kept), undefined);
  assert.equal(m.snap.buildSnap({ call: kept, defense: neutral(), sit: SIT, seed: 1 }).byRole.rb.routeKey, "block");
  // The call is spoken the same either way: a checking back still counts in the protection.
  assert.equal(m.call.protectionCount(yankee), m.call.protectionCount(kept));
  // A play that already has a man underneath, or no back to release, runs as drawn.
  for (const [book, id] of [["mcvay", "13-leak-shot"], ["johnson", "boot-flood"], ["mccarthy", "all-go"], ["mcvay", "over-wheel"], ["reid", "bubble-screen"]]) {
    assert.equal(m.call.outletOf(callOf(book, id)), null, `${book}:${id}`);
  }
  // With him out, the play-action shots are thrown, not thrown away (each was 25 to 56% without him).
  for (const [book, id] of [["shanahan", "yankee"], ["shanahan", "drift"], ["johnson", "pa-crossers"], ["johnson", "long-fake-dig"]]) {
    const r = trial(m, callOf(book, id), { reps: 150 });
    assert.ok(r.away < 0.12, `${book}:${id} is thrown away on ${r.away.toFixed(2)} of its calls`);
  }
});

test("sacks come from pressure: against a blitz the protection decides it, and its price is routes", async () => {
  const m = await modules();
  const callOf = (book, id, protection) => {
    const play = m.install.installFor(book).playById[id];
    const formation = play.formations[0];
    return m.call.normalizeCall({ book, personnel: m.install.FORMATIONS[formation].personnel, formation, dir: 1, play: id, motion: "none", protection });
  };
  // 150 snaps each that the coordinator answered with a pressure. Max protect is never sacked more than
  // either slide on the same call; what it costs is the routes, which shows as throwaways.
  for (const [book, id] of [["reid", "z-in"], ["mccarthy", "smash"], ["mcvay", "dagger"], ["mccarthy", "all-go"]]) {
    const weak = trial(m, callOf(book, id, "weak"), { reps: 150, against: "pressure" });
    const strong = trial(m, callOf(book, id, "strong"), { reps: 150, against: "pressure" });
    const max = trial(m, callOf(book, id, "max"), { reps: 150, against: "pressure" });
    const line = `${book}:${id} against pressure, sacked / thrown away: slide weak ${weak.sacks.toFixed(2)} / ${weak.away.toFixed(2)}, slide strong ${strong.sacks.toFixed(2)} / ${strong.away.toFixed(2)}, max protect ${max.sacks.toFixed(2)} / ${max.away.toFixed(2)}`;
    // (It measures, sacked: Z-In 4% and 5% sliding against 0% with max protect, Smash 3% and 3% against 0%,
    // Dagger 15% and 15% against 3%, All-Go 25% and 17% against 4%.)
    assert.ok(max.sacks <= Math.min(weak.sacks, strong.sacks), line);
    if (id === "dagger" || id === "all-go") assert.ok(max.sacks < Math.min(weak.sacks, strong.sacks) - 0.05, line);
    // (Four verticals with the back kept in have no checkdown, so it is thrown away more: 45% against 23%
    // and 10%.)
    if (id === "all-go") assert.ok(max.away > Math.max(weak.away, strong.away), line);
  }
  // With men kept in and fewer than three reads from the concept, he reads the routes it doesn't: a go as a
  // peek off his last step, before the concept's reads; anything else after them.
  const readsOf = (book, id, protection) => {
    const play = m.snap.createPlay({ call: callOf(book, id, protection), defense: neutral(), sit: SIT, seed: 7 });
    m.snap.runToEnd(play);
    return play.ai.reads.map((rd) => `${play.state.byId[rd.id].routeKey}${rd.peek ? " (peek)" : ""}`);
  };
  assert.deepEqual(readsOf("shanahan", "burner-post", "max"), ["go (peek)", "post"]);
  assert.deepEqual(readsOf("johnson", "pa-crossers", "max"), ["go (peek)", "post"]);
  assert.deepEqual(readsOf("mcvay", "over-wheel", "max"), ["go (peek)", "deepCross"]);
  assert.deepEqual(readsOf("shanahan", "drift", "max"), ["go", "post"]);
  // (Over-Wheel from ace twins: its flat isn't on the field, so the concept reads two of its four routes.)
  assert.deepEqual(readsOf("mcvay", "over-wheel", "weak"), ["go (peek)", "deepCross", "wheel", "dig"]);
  assert.deepEqual(readsOf("shanahan", "dagger-stick", "max"), ["daggerDig", "seam", "flat"]);
  // With three reads from the concept he reads it as drawn.
  assert.deepEqual(readsOf("shanahan", "burner-post", "weak"), ["post", "dig", "checkdown"]);
  assert.deepEqual(readsOf("shanahan", "yankee", "weak"), ["post", "deepCross", "checkdown"]);
  // Where max protect leaves two routes that are both shots downfield, against plain coverage it is well
  // short of the same call with its routes out. (It measures Burner Post 2.6 against 8.7, PA Crossers 1.8
  // against 9.4, Over-Wheel 5.2 against 14.2. Yankee and Shanahan's Drift are not on this list any more:
  // on this engine Yankee's deep cross with everyone kept in is completed six times in ten at 3.3 s, and
  // they measure 13.3 against 12.5 and 9.9 against 8.6.)
  for (const [book, id, margin] of [["shanahan", "burner-post", 3], ["johnson", "pa-crossers", 3], ["mcvay", "over-wheel", 3]]) {
    const kept = trial(m, callOf(book, id, "max"), { reps: 300, against: "coverage" });
    const released = trial(m, callOf(book, id, "weak"), { reps: 300, against: "coverage" });
    assert.ok(kept.yards < released.yards - margin, `${book}:${id} against coverage: max protect ${kept.yards.toFixed(1)} yards a call, released ${released.yards.toFixed(1)}`);
  }
  // Where max protect leaves two routes out, the sheet's hint line says what the coach is buying.
  const hint = (book, id, protection) => m.call.glossary(callOf(book, id, protection)).protection;
  for (const [book, id] of [["shanahan", "burner-post"], ["johnson", "pa-crossers"], ["shanahan", "drift"], ["mcvay", "drift"], ["mcvay", "over-wheel"]]) {
    assert.equal(m.call.routesOut(callOf(book, id, "max")), 2, `${book}:${id}`);
    assert.match(hint(book, id, "max"), /leaves two routes out: built for a blitz, and against coverage there is often nobody open\.$/, `${book}:${id}`);
    assert.doesNotMatch(hint(book, id, "weak"), /built for a blitz/, `${book}:${id}`);
  }
  // Not where it leaves three or more, nor where it only keeps the outlet in on a play drawn with two.
  for (const [book, id] of [["mcvay", "dagger"], ["reid", "bunch-mesh"], ["mccarthy", "all-go"], ["johnson", "long-fake-dig"], ["johnson", "flea-flicker"]]) {
    assert.doesNotMatch(hint(book, id, "max"), /built for a blitz/, `${book}:${id}`);
  }
  // A screen is thrown over the rush and a boot runs from it: neither is a sack because a rusher is close.
  for (const [book, id] of [["mcvay", "rb-screen"], ["johnson", "boot-flood"]]) {
    const r = trial(m, callOf(book, id, "weak"), { reps: 100, against: "pressure" });
    assert.ok(r.sacks < 0.04, `${book}:${id} against pressure: sacked ${r.sacks.toFixed(2)}`);
  }
});

test("play-action is only as good as the fake: a defense playing pass rushes through it", async () => {
  const m = await modules();
  const D = m.defenseAi;
  const yankee = m.call.normalizeCall({ book: "shanahan", personnel: "21", formation: "iPro", dir: 1, play: "yankee" });
  const run = m.call.normalizeCall({ book: "shanahan", personnel: "21", formation: "iPro", dir: 1, play: "wide-zone" });
  const told = (plays) => (dc) => {
    for (const [call, result] of plays) D.recordPlay(dc, SIT, call, { personnel: "base", coverage: "cover3" }, result);
    // His own call: a coordinator who has seen the fake also plays coverage for it.
    return D.callDefense(dc, SIT, yankee, m.knobs.KNOBS);
  };
  const ran = { kind: "run", yards: 5, success: true };
  const threw = { kind: "complete", yards: 14, success: true };
  const setUp = told(Array.from({ length: 6 }, () => [run, ran]));
  const worn = told(Array.from({ length: 6 }, () => [yankee, threw]));
  const a = setUp(D.createCoordinator(m.random.createRng(1)));
  const b = worn(D.createCoordinator(m.random.createRng(1)));
  assert.ok(a.paBite > b.paBite + 0.3, `bite ${a.paBite.toFixed(2)} vs ${b.paBite.toFixed(2)}`);
  // The bite is the run read the engine plays the fake by: its rush comes
  // slower against a bought fake.
  const { fakeRead } = await load("qb/js/sim/defense.js");
  const rush = (d) => d.mods.rushTime * fakeRead(d.paBite).rushTime;
  assert.ok(rush(a) > rush(b) + 0.15, `rush ${rush(a).toFixed(2)} vs ${rush(b).toFixed(2)}`);
  assert.ok(b.why.some((w) => /fake/.test(w)), b.why.join(" "));
  // (400 snaps a side: a shot's yards swing by two a call over 80. It measures 11.5 against 6.4 yards a
  // call, first downs on 36% against 19%, and a sack on 0% against 13%.)
  const good = trial(m, yankee, { force: setUp, reps: 400 });
  const bad = trial(m, yankee, { force: worn, reps: 400 });
  assert.ok(good.yards > bad.yards + 1.5, `${good.yards.toFixed(1)} vs ${bad.yards.toFixed(1)} yards a call`);
  // And it moves the chains less often, and gets him hit more.
  assert.ok(good.convert > bad.convert + 0.05, `first downs ${good.convert.toFixed(2)} vs ${bad.convert.toFixed(2)}`);
  assert.ok(good.sacks < bad.sacks - 0.04, `sacks ${good.sacks.toFixed(2)} vs ${bad.sacks.toFixed(2)}`);
});

test("the Flea Flicker is a run-down call, and the sheet's hint says so", async () => {
  const m = await modules();
  const D = m.defenseAi;
  const flea = m.call.normalizeCall({ book: "johnson", personnel: "11", formation: "ucDoubles", dir: 1, play: "flea-flicker" });
  assert.match(m.call.glossary(flea).play, /A call for a run down: worth most when he is leaning run or isn't sure, least when he is leaning pass/);
  // Here, a coordinator fresh for each snap: on first and 10
  // he isn't sure (a run read of 0.53), on third and 8 he is playing pass (0.10), and after three quick
  // passes from this grouping he is too (0.24). It measures 8.4, 4.8 and 5.1 yards a call (a shot's yards swing by one or two over 300 snaps). The margin is loose: the engine's run action is being rebalanced, and the hint's numbers wait for it.
  const cold = trial(m, flea, { reps: 300 });
  const long = trial(m, flea, { reps: 300, sit: { ...SIT, down: 3, togo: 8 } });
  const quick = m.call.normalizeCall({ book: "johnson", personnel: "11", formation: "gunTrips", dir: 1, play: "shift-slant-flat" });
  const shown = (dc) => {
    for (let i = 0; i < 3; i++) D.recordPlay(dc, SIT, quick, { personnel: "nickel", coverage: "cover3" }, { kind: "complete", yards: 6, success: true });
    return D.callDefense(dc, SIT, flea, m.knobs.KNOBS);
  };
  const lean = shown(D.createCoordinator(m.random.createRng(1)));
  assert.ok(lean.pRun <= 0.35, `after three passes from this grouping he expects run ${lean.pRun.toFixed(2)}`);
  const thrown = trial(m, flea, { reps: 300, force: shown });
  assert.ok(cold.yards > long.yards + 1.5, `first and 10 ${cold.yards.toFixed(1)} vs third and 8 ${long.yards.toFixed(1)} yards a call`);
  assert.ok(cold.yards > thrown.yards + 1.5, `first and 10 ${cold.yards.toFixed(1)} vs after three passes ${thrown.yards.toFixed(1)} yards a call`);
});

test("the slant is a read: he waits for the receiver to clear the man inside him, and throws at once when nobody is there", async () => {
  const m = await modules();
  const D = m.drive;
  const call = m.call.normalizeCall({ book: "johnson", personnel: "11", formation: "gunTrips", dir: 1, play: "shift-slant-flat" });
  const waited = [];
  const atOnce = [];
  let told = 0;
  for (const coverage of ["cover3", "cover1", "cover2", "cover4"]) {
    for (let seed = 1; seed <= 25; seed++) {
      const spec = { call, defense: neutral({ coverage }), sit: SIT, seed };
      const play = m.snap.createPlay(spec);
      const result = m.snap.runToEnd(play);
      const th = play.ai.threw;
      if (!th || !th.id || play.state.byId[th.id].routeKey !== "slant" || th.pressure !== "clean") continue;
      const beat = play.ai.log.find((e) => e.kind === "beat" && e.id === th.id);
      // (A beat is 0.7 s at most: he throws when the receiver is past the man, or looks anyway.)
      if (beat) assert.ok(th.t > beat.t && th.t < beat.t + 1.5, `waited from ${beat.t.toFixed(2)} s, threw at ${th.t.toFixed(2)} s`);
      (beat ? waited : atOnce).push(th.t);
      if (beat && result.kind === "complete") {
        const fb = m.feedback.explain(play, D.applyPlay(D.newDrive({ name: "t", quarter: 1, clock: 900, los: 30, timeouts: 3 }), result, {}), m.snap.gradeCall(spec, 2));
        if (fb.reasons.some((r) => /waited a beat/.test(r.text))) told += 1;
      }
    }
  }
  const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
  // (Of 100 snaps it measures 63 slants thrown after a wait, at 1.45 s on average, 24 thrown with nobody
  // in the lane when he came to them, and the card naming the wait on 34 completions.)
  assert.ok(waited.length >= 20, `${waited.length} slants thrown after a wait`);
  assert.ok(mean(waited) > 1.1 && mean(waited) < 1.7, `slants thrown after a wait come out at ${mean(waited).toFixed(2)} s`);
  assert.ok(atOnce.length >= 5, `${atOnce.length} slants thrown without a wait`);
  assert.ok(told >= 5, `the card names the wait on ${told} completions`);
});

test("Stick, Dagger-Stick and Burner Post are read off the move the key defender has made, Slant-Flat off his lean: he throws the route that man has left", async () => {
  const m = await modules();
  const D = m.drive;
  const stick = m.call.normalizeCall({ book: "johnson", personnel: "11", formation: "gunTrips", dir: 1, play: "stick" });
  const slantFlat = m.call.normalizeCall({ book: "johnson", personnel: "11", formation: "gunTrips", dir: 1, play: "shift-slant-flat" });
  const t = { reads: 0, right: 0, followed: 0, told: 0, arrowAt: [], moves: new Set() };
  // (Dagger-Stick's read has one move: the flat defender on the stick sends him to the backside dagger.)
  const daggerStick = m.call.normalizeCall({ book: "shanahan", personnel: "11", formation: "ucDoubles", dir: 1, play: "dagger-stick" });
  const burner = m.call.normalizeCall({ book: "shanahan", personnel: "12", formation: "aceTwins", dir: 1, play: "burner-post" });
  assert.deepEqual(m.qbAi.QB_PROFILE.madeKeys, ["stick", "daggerStick", "burnerPost"]);
  assert.deepEqual(m.qbAi.QB_PROFILE.keys, ["slantFlat"]);
  const readsOf = {};
  for (const [call, coverages] of [
    [stick, ["cover3", "cover2", "cover4", "cover3Match"]],
    [slantFlat, ["cover3", "cover2", "cover4"]],
    [daggerStick, ["cover3", "cover4"]],
    [burner, ["cover3", "cover1"]],
  ]) {
    for (const coverage of coverages) {
      for (let seed = 1; seed <= 25; seed++) {
        const spec = { call, defense: neutral({ coverage }), sit: SIT, seed };
        const play = m.snap.createPlay(spec);
        const s = play.state;
        const named = m.keys.keyDefender(s);
        assert.ok(named, `${call.play} against ${coverage} has a key defender`);
        const result = m.snap.runToEnd(play);
        const k = play.ai.key;
        const th = play.ai.threw;
        // (No read when the rush got to him first, or the key stayed between the two routes.)
        if (!k || !k.toId) continue;
        if (call === daggerStick && k.right) assert.equal(s.byId[k.toId].routeKey, "daggerDig", "the flat defender is on the stick: the dagger");
        t.reads += 1;
        readsOf[`${call.play} ${coverage}`] = (readsOf[`${call.play} ${coverage}`] || 0) + 1;
        t.moves.add(`${call.play}: ${k.move}`);
        assert.equal(k.job, call === burner ? "post" : "flat");
        assert.equal(k.id, named.id, "the man he read is the man the engine names");
        const read = keyReadOf(m.offense.CONCEPTS[s.concept]);
        const move = read.moves.find((x) => x.name === k.move);
        assert.ok(move, `"${k.move}" is one of the read's two moves`);
        // He goes to the route the key has left; on a misread, to the one the key is on.
        assert.equal(k.toId, s.byRole[k.right ? move.to : move.on].id);
        assert.equal(k.offId, s.byRole[k.right ? move.on : move.to].id);
        if (k.right) t.right += 1;
        if (th && th.id === k.toId) {
          t.followed += 1;
          if (s.byId[th.id].routeKey === "arrow") t.arrowAt.push(th.t);
          const fb = m.feedback.explain(play, D.applyPlay(D.newDrive({ name: "t", quarter: 1, clock: 900, los: 30, timeouts: 3 }), result, {}), m.snap.gradeCall(spec, 2));
          if (k.right && result.kind === "complete" && fb.reasons.some((r) => r.text.includes(`read the ${call === burner ? "post safety" : "flat defender"} ("${k.move}") and threw the`))) t.told += 1;
        }
      }
    }
  }
  const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
  // (Of 275 snaps it measures 196 reads, 188 of them right, 134 thrown where the read pointed, the card
  // naming the read on 70 completions, and the arrow leaving at 1.7 s where it left at 0.97 unkeyed.)
  assert.ok(t.reads >= 120, `${t.reads} reads of the key`);
  assert.ok(t.right / t.reads > 0.8 && t.right < t.reads, `he read it right ${t.right} times of ${t.reads}`);
  assert.ok(t.followed / t.reads > 0.6, `he threw where it pointed ${t.followed} times of ${t.reads}`);
  for (const mv of ["stick: sits", "shift-slant-flat: sinks", "shift-slant-flat: widens", "dagger-stick: sits", "burner-post: stays", "burner-post: comes down"]) assert.ok(t.moves.has(mv), `he saw "${mv}"`);
  assert.ok(t.told >= 40, `the card names the read on ${t.told} completions`);
  assert.ok(mean(t.arrowAt) > 1.15, `the arrow waits for the stick to break: thrown at ${mean(t.arrowAt).toFixed(2)} s`);

  // The move made, not the lean. Stick against Cover 3: the nickel leans to the stick and then to the
  // arrow, and by the time he looks has made neither move (he can't get to one and hasn't left the other),
  // so there is no key to read and he goes by the picture. Reading the lean, he read it on nearly every snap.
  assert.ok(!readsOf["stick cover3"], `Stick against Cover 3: ${readsOf["stick cover3"] || 0} reads of a move the nickel hadn't made`);
  assert.ok(readsOf["stick cover2"] >= 15 && readsOf["shift-slant-flat cover3"] >= 15);
  const onTheLean = { ...m.qbAi.QB_PROFILE, madeKeys: [], keys: ["stick"] };
  let leaned = 0;
  for (let seed = 1; seed <= 25; seed++) {
    const play = m.snap.createPlay({ call: stick, defense: neutral({ coverage: "cover3" }), sit: SIT, seed }, { profile: onTheLean });
    m.snap.runToEnd(play);
    if (play.ai.key && play.ai.key.toId) leaned += 1;
  }
  assert.ok(leaned >= 15, `on the lean he read the nickel on ${leaned} of 25`);

  // A misread that falls incomplete is on the card as one.
  let misread = 0;
  for (let seed = 26; seed <= 400 && !misread; seed++) {
    const spec = { call: stick, defense: neutral({ coverage: "cover2" }), sit: SIT, seed };
    const play = m.snap.createPlay(spec);
    const result = m.snap.runToEnd(play);
    const k = play.ai.key;
    const th = play.ai.threw;
    // (Thrown off the read, not late in the down after coming back to it.)
    if (!k || !k.toId || k.right || !th || th.id !== k.toId || th.t - k.t > 0.5 || result.kind !== "incomplete") continue;
    const fb = m.feedback.explain(play, D.applyPlay(D.newDrive({ name: "t", quarter: 1, clock: 900, los: 30, timeouts: 3 }), result, {}), m.snap.gradeCall(spec, 2));
    assert.ok(fb.reasons.some((r) => /He misread the flat defender and threw the (stick|arrow) to .*; the (stick|arrow) was the read\./.test(r.text)), fb.reasons.map((r) => r.text).join(" | "));
    misread += 1;
  }
  assert.equal(misread, 1, "a misread that fell incomplete, and the card said so");

  // No key on the snap: man coverage has no flat defender, and a concept he doesn't read by a key (Yankee
  // carries one in the engine) is worked by the picture as before.
  const yankee = m.call.normalizeCall({ book: "shanahan", personnel: "21", formation: "iPro", dir: 1, play: "yankee" });
  assert.ok(keyReadOf(m.offense.CONCEPTS.yankee), "Yankee carries a read in the engine");
  for (const [call, coverage] of [[stick, "cover1"], [slantFlat, "twoMan"], [yankee, "cover3"]]) {
    for (let seed = 1; seed <= 10; seed++) {
      const play = m.snap.createPlay({ call, defense: neutral({ coverage }), sit: SIT, seed });
      m.snap.runToEnd(play);
      assert.ok(!play.ai.key || !play.ai.key.toId, `${call.play} against ${coverage}: no key read`);
      assert.ok(!play.ai.log.some((e) => e.kind === "key"));
    }
  }
});

test("a key that points to the route that just broke is read at the break, not when his first read is ready", async () => {
  const m = await modules();
  // Smash is the one concept where it shows: his first read is the corner route, ready at about 1.85 s,
  // and against a deep-third corner the key says "bails" (throw the hitch) when the hitch breaks at 1.3 s.
  // Smash is off the key in his profile, so the test gives him a profile with it on (read off the lean).
  const profile = { ...m.qbAi.QB_PROFILE, keys: [...m.qbAi.QB_PROFILE.keys, "smash"] };
  assert.ok(!m.qbAi.QB_PROFILE.keys.includes("smash"), "Smash is off the key as he ships");
  const smash = m.call.normalizeCall({ book: "mccarthy", personnel: "11", formation: "gunDoubles", dir: 1, play: "smash" });
  const reads = (coverage) => {
    const out = [];
    for (let seed = 1; seed <= 25; seed++) {
      const play = m.snap.createPlay({ call: smash, defense: neutral({ coverage }), sit: SIT, seed }, { profile });
      m.snap.runToEnd(play);
      const k = play.ai.key;
      if (!k || !k.toId || !k.right) continue;
      const th = play.ai.threw;
      out.push({ move: k.move, at: k.t, lastBeat: play.state.lastBeat, threwIt: !!th && th.id === k.toId, threwAt: th ? th.t : null, route: play.state.byId[k.toId].routeKey });
    }
    return out;
  };
  const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
  // (Cover 3, 25 snaps: 22 right reads of "bails" at 1.30 s, the hitch thrown on 20 of them at 1.32 s.
  // Cover 2: 22 right reads of "squats" at 1.88 s.)
  const bails = reads("cover3").filter((r) => r.move === "bails");
  assert.ok(bails.length >= 15, `${bails.length} reads of a corner who bails`);
  for (const r of bails) assert.equal(r.route, "hitch");
  assert.ok(mean(bails.map((r) => r.at)) < 1.5, `he reads a corner who bails at ${mean(bails.map((r) => r.at)).toFixed(2)} s`);
  const thrown = bails.filter((r) => r.threwIt);
  assert.ok(thrown.length >= bails.length * 0.7, `the hitch thrown on ${thrown.length} of ${bails.length}`);
  assert.ok(mean(thrown.map((r) => r.threwAt)) < 1.6, `the hitch leaves at ${mean(thrown.map((r) => r.threwAt)).toFixed(2)} s`);
  // As he ships, Smash is read off its key on third and fourth and 3 to 5 only, where converting is the measure.
  const shipped = (sit) => {
    let n = 0;
    for (let seed = 1; seed <= 15; seed++) {
      const play = m.snap.createPlay({ call: smash, defense: neutral({ coverage: "cover3" }), sit, seed });
      m.snap.runToEnd(play);
      if (play.ai.key && play.ai.key.toId) n += 1;
    }
    return n;
  };
  assert.deepEqual(m.qbAi.QB_PROFILE.moneyKeys, ["smash"]);
  for (const down of [3, 4]) for (const togo of [3, 4, 5]) assert.ok(shipped({ ...SIT, down, togo }) >= 10, `${down} and ${togo}: Smash read off its key`);
  for (const sit of [SIT, { ...SIT, down: 2, togo: 4 }, { ...SIT, down: 3, togo: 2 }, { ...SIT, down: 3, togo: 6 }, { ...SIT, down: 3, togo: 8 }, { ...SIT, down: 4, togo: 2 }, { ...SIT, down: 4, togo: 6 }]) assert.equal(shipped(sit), 0, `${sit.down} and ${sit.togo}: Smash by the picture`);
  // A corner who squats points to the corner route, which hasn't broken: he reads that when it is ready.
  const squats = reads("cover2").filter((r) => r.move === "squats");
  assert.ok(squats.length >= 10, `${squats.length} reads of a corner who squats`);
  assert.ok(mean(squats.map((r) => r.at)) > 1.7, `he reads a corner who squats at ${mean(squats.map((r) => r.at)).toFixed(2)} s`);
});

test("third and short: an underneath defender cuts the crosser, and the card says so", async () => {
  const m = await modules();
  const D = m.drive;
  // What each converts is in CENTRES (about two in three). Sundays are about 50%: when the engine's third
  // and 3 comes down, the centres come down with it.
  for (const [book, id] of [["shanahan", "shallow"], ["mccarthy", "drive"]]) {
    const play = m.install.installFor(book).playById[id];
    const formation = play.formations[0];
    const call = m.call.normalizeCall({ book, personnel: m.install.FORMATIONS[formation].personnel, formation, dir: 1, play: id });
    // The engine's technique (qb/js/sim/coverage.js) is tested there; here the crossers stay in a sane range on the money down.
    const money = trial(m, call, { reps: 600 * BIG, sit: { ...SIT, down: 3, togo: 3 } });
    assert.ok(money.convert > 0.45 && money.convert < 0.8, `${play.name} on third and 3: ${money.convert.toFixed(2)}`);
    near(`${id} on third and 3`, money.convert, seOfRate(money.convert, money.reps));
  }
  // The rule is the money down's: nobody is cut on first down, somebody is on third and 3.
  const call = m.call.normalizeCall({ book: "shanahan", personnel: "11", formation: "gunDoubles", dir: 1, play: "shallow" });
  const first = m.snap.createPlay({ call, defense: neutral(), sit: SIT, seed: 3 });
  m.snap.runToEnd(first);
  assert.ok(!first.state.defense.some((d) => d.ai.cut));
  let told = 0;
  let cuts = 0;
  for (let seed = 1; seed <= 80; seed++) {
    const sit = { ...SIT, down: 3, togo: 3 };
    const spec = { call, defense: neutral(), sit, seed };
    const play = m.snap.createPlay(spec);
    const result = m.snap.runToEnd(play);
    if (play.state.defense.some((d) => d.ai.cut && d.ai.cut.collided)) cuts += 1;
    // (A snap that ends in a sack while a crosser is still being held up ends with the collision on.)
    for (const r of play.state.receivers) assert.ok((r.held === 1 && !r.contact) || (r.contact && r.contact.until >= play.state.t - 0.05), "the collision ends");
    const fb = m.feedback.explain(play, D.applyPlay(D.newDrive({ name: "t", quarter: 1, clock: 900, los: 30, timeouts: 3 }), result, {}), m.snap.gradeCall(spec, 2));
    if (fb.reasons.some((r) => /cut .*crossing route/.test(r.text))) told += 1;
  }
  assert.ok(cuts >= 20, `${cuts} of 80 snaps had a crosser cut`);
  assert.ok(told >= 1, "the card names the cut when it beat the throw");
});

test("short yardage converts about as often as it does on Sundays", async () => {
  const m = await modules();
  // Every run of every book, the same coordinators for each. The standard error is across coordinators (the
  // same one faces every run play), not across snaps.
  const REPS = 250 * BIG;
  const rate = (down, togo, back) => {
    const bySeed = new Array(REPS).fill(0);
    let n = 0;
    for (const book of m.install.PLAYBOOK_ORDER) {
      const inst = m.install.installFor(book);
      const formation = (inst.book.plays.find((p) => p.type === "run") || { formations: ["gunTrey"] }).formations[0];
      for (const play of inst.plays.filter((p) => p.type === "run")) {
        const call = m.call.normalizeCall({ book, personnel: m.install.FORMATIONS[formation].personnel, formation, dir: 1, play: play.id });
        const r = trial(m, call, { reps: REPS, sit: { ...SIT, down, togo }, back });
        n += 1;
        r.converts.forEach((c, i) => (bySeed[i] += c));
      }
    }
    const each = bySeed.map((v) => v / n);
    const mean = each.reduce((a, v) => a + v, 0) / REPS;
    const se = Math.sqrt(each.reduce((a, v) => a + (v - mean) ** 2, 0) / REPS / REPS);
    return { mean, se };
  };
  // Third and one is the power back's down: with him in it converts like Sundays, and the feature back
  // (a yard a carry better in the open field) is the worse choice there.
  const one = rate(3, 1, "rb3");
  const feature = rate(3, 1);
  const three = rate(3, 3);
  near("runs, third and one, the power back", one.mean, one.se);
  near("runs, third and one, the feature back", feature.mean, feature.se);
  near("runs, third and three", three.mean, three.se);
  assert.ok(one.mean > 0.55 && one.mean < 0.75, `third and one with the power back ${one.mean.toFixed(2)}`);
  assert.ok(feature.mean < one.mean, `third and one with the feature back ${feature.mean.toFixed(2)}, the power back ${one.mean.toFixed(2)}`);
  assert.ok(feature.mean > three.mean, `third and one ${feature.mean.toFixed(2)}, third and three ${three.mean.toFixed(2)}`);
});

test("the coordinator matches personnel and keeps a book on your tendencies", async () => {
  const m = await modules();
  const D = m.defenseAi;
  const fresh = () => D.createCoordinator(m.random.createRng(3));
  const dc = fresh();
  assert.equal(D.matchPersonnel(dc, SIT, "13"), "base");
  assert.equal(D.matchPersonnel(dc, SIT, "21"), "base");
  assert.equal(D.matchPersonnel(dc, SIT, "11"), "nickel");
  assert.equal(D.matchPersonnel(dc, SIT, "10"), "dime");
  assert.equal(D.matchPersonnel(dc, { ...SIT, down: 3, togo: 9 }, "11"), "dime");
  assert.equal(D.matchPersonnel(dc, SIT, "12"), "base");
  // Hurry-up: nobody substitutes.
  dc.lastPersonnel = "nickel";
  assert.equal(D.matchPersonnel(dc, SIT, "13", { hurry: true }), "nickel");
  // Run it every first down and he expects it; throw from 12 personnel and he goes nickel against it.
  const run = m.call.normalizeCall({ book: "mccarthy", personnel: "12", formation: "aceTwins", dir: 1, play: "inside-zone" });
  const pass = m.call.normalizeCall({ book: "mccarthy", personnel: "12", formation: "gunFlex12", dir: 1, play: "drive" });
  const before = D.expectRun(dc, SIT, { personnel: "12", formation: "aceTwins" });
  for (let i = 0; i < 5; i++) D.recordPlay(dc, SIT, run, { personnel: "base", coverage: "cover3" }, { kind: "run", yards: 4, success: true });
  const after = D.expectRun(dc, SIT, { personnel: "12", formation: "aceTwins" });
  assert.ok(after > before + 0.12, `${before.toFixed(2)} -> ${after.toFixed(2)}`);
  const passer = fresh();
  for (let i = 0; i < 6; i++) D.recordPlay(passer, SIT, pass, { personnel: "base", coverage: "cover3" }, { kind: "complete", yards: 8, success: true });
  assert.ok(D.expectRun(passer, SIT, { personnel: "12", formation: "gunFlex12" }) < 0.3);
  assert.equal(D.matchPersonnel(passer, SIT, "12"), "nickel");
  const scout = D.selfScout(passer);
  assert.equal(scout.plays, 6);
  assert.equal(scout.downs[0].runs, 0);
  // Expecting run, he plays single-high and the fake bites; expecting pass, two-high and it doesn't.
  const single = new Set(["cover3", "cover1", "cover3Match", "cover1Blitz", "cover1Dog", "fireZone", "cover0"]);
  const share = (book) => {
    let n = 0;
    for (let i = 0; i < 300; i++) if (single.has(D.callDefense(book, SIT, run, m.knobs.KNOBS).coverage)) n += 1;
    return n / 300;
  };
  assert.ok(share(dc) > share(passer) + 0.15, `${share(dc).toFixed(2)} vs ${share(passer).toFixed(2)}`);
  assert.ok(D.callDefense(dc, SIT, run, m.knobs.KNOBS).paBite > D.callDefense(passer, SIT, pass, m.knobs.KNOBS).paBite + 0.2);
});

test("a concept repeated from the same formation gets recognized; a new look gets a fresh answer", async () => {
  const m = await modules();
  const D = m.defenseAi;
  const dc = D.createCoordinator(m.random.createRng(9));
  const dagger = m.call.normalizeCall({ book: "mcvay", personnel: "11", formation: "ucDoubles", dir: 1, play: "dagger" });
  const fitShare = (call) => {
    let n = 0;
    for (let i = 0; i < 400; i++) if (m.defense.conceptBeats("dagger", D.callDefense(dc, SIT, call, m.knobs.KNOBS).coverage)) n += 1;
    return n / 400;
  };
  const first = fitShare(dagger);
  for (let i = 0; i < 3; i++) D.recordPlay(dc, SIT, dagger, { personnel: "nickel", coverage: "cover3" }, { kind: "complete", yards: 14, success: true });
  const d = D.callDefense(dc, SIT, dagger, m.knobs.KNOBS);
  assert.equal(d.seen, 3);
  assert.ok(d.mods.defReact < 1 && d.mods.ballHawk > 1);
  assert.ok(d.why.some((w) => /seen Dagger/.test(w)));
  assert.ok(fitShare(dagger) < first - 0.15, `${first.toFixed(2)} -> ${fitShare(dagger).toFixed(2)}`);
  const newLook = m.call.normalizeCall({ ...dagger, formation: "gunTrips" });
  assert.equal(D.callDefense(dc, SIT, newLook, m.knobs.KNOBS).seen, 0);
  assert.ok(fitShare(newLook) > fitShare(dagger) + 0.1);
});

test("runs answer the box, the side, and what the defense expects", async () => {
  const m = await modules();
  const R = m.runGame;
  const mean = (book, personnel, formation, play, defense, tag = "strong") => {
    const call = m.call.normalizeCall({ book, personnel, formation, dir: 1, play, tag });
    // The engine's run game, on the snap HC1 builds for the call.
    const s = m.snap.buildSnap({ call, defense, sit: SIT, seed: 11 });
    return R.runOutlook(s);
  };
  // Two tight ends against nickel is a lighter box than against base.
  const base = mean("mcvay", "12", "aceTwins", "duo", neutral({ personnel: "base" }));
  const nickel = mean("mcvay", "12", "aceTwins", "duo", neutral({ personnel: "nickel" }));
  assert.ok(nickel.mean > base.mean + 0.2, `${nickel.mean.toFixed(2)} vs ${base.mean.toFixed(2)}`);
  // A defense playing run stops the zone run; the draw needs one playing pass.
  const keyed = mean("mccarthy", "11", "gunTrey", "inside-zone", neutral({ pRun: 0.8 }));
  const loose = mean("mccarthy", "11", "gunTrey", "inside-zone", neutral({ pRun: 0.2 }));
  assert.ok(loose.mean > keyed.mean + 1);
  assert.ok(keyed.factors.some((f) => f.label === "keyed"));
  const drawVsPass = mean("mccarthy", "11", "gunDoubles", "draw", neutral({ pRun: 0.15, personnel: "dime" }));
  const drawVsRun = mean("mccarthy", "11", "gunDoubles", "draw", neutral({ pRun: 0.75 }));
  assert.ok(drawVsPass.mean > drawVsRun.mean + 2);
  // The model's yards are what the play returns, and a long one is possible.
  const rng = m.random.createRng(4);
  let long = 0;
  let sum = 0;
  for (let i = 0; i < 2000; i++) {
    const r = R.rollRun(rng, loose, SIT.los);
    assert.ok(r.yards >= -4 && r.yards <= 70);
    sum += r.yards;
    if (r.yards >= 15) long += 1;
  }
  // The roll sits above the model's mean: a run through the line adds a second-level gain one time in three.
  assert.ok(sum / 2000 > loose.mean && sum / 2000 < loose.mean + 3, `rolled ${(sum / 2000).toFixed(2)} on a mean of ${loose.mean.toFixed(2)}`);
  assert.ok(long > 10 && long < 400);
});

test("the Shovel Option: he flips it under an end who chases and lets it ride when the end sits", async () => {
  const m = await modules();
  const call = m.call.normalizeCall({ book: "reid", personnel: "11", formation: "gunTrey", dir: 1, play: "shovel-option" });
  // Re-centred on the 10,400-snap long-run mean (4.99 yd/call, width 0.8 kept: 4.6..5.4) with n = 600
  // so a regression back to pre-fix placement (4.48 on these 600 seeds) falls under the 4.6 floor.
  const t = { chased: 0, sat: 0, flipChased: 0, flipSat: 0, yards: 0, n: 600, flipAt: 0, flips: 0 };
  for (let i = 0; i < t.n; i++) {
    const dc = m.defenseAi.createCoordinator(m.random.createRng(`shovel${i}`));
    const defense = m.defenseAi.callDefense(dc, SIT, call, m.knobs.KNOBS);
    const play = m.snap.createPlay({ call, defense, sit: SIT, seed: 1000 + i * 7919 });
    const r = m.snap.runToEnd(play);
    // The engine decides at the snap whether the unblocked end chases the back.
    const chased = !!play.state.rpoBite;
    const flipped = !!play.state.throwInfo;
    assert.ok(flipped || r.kind === "run", `snap ${i}: ${r.kind}`);
    t[chased ? "chased" : "sat"] += 1;
    if (flipped) {
      t[chased ? "flipChased" : "flipSat"] += 1;
      t.flipAt += play.state.throwInfo.t;
      t.flips += 1;
      assert.equal(play.state.byId[play.state.throwInfo.targetId].routeKey, "shovel");
    }
    t.yards += m.snap.gainOf(r);
  }
  assert.ok(t.chased >= 30 && t.sat >= 30, `the end chased ${t.chased} and sat ${t.sat}`);
  // He reads it right about nine times in ten.
  assert.ok(t.flipChased / t.chased > 0.88, `end chasing: flipped ${t.flipChased} of ${t.chased}`);
  assert.ok(t.flipSat / t.sat < 0.2, `end sitting: flipped ${t.flipSat} of ${t.sat}`);
  // The engine flips it at the end of the ride.
  assert.ok(Math.abs(t.flipAt / t.flips - 1) < 0.08, `flipped at ${(t.flipAt / t.flips).toFixed(2)} s`);
  assert.ok(t.yards / t.n > 4.6 && t.yards / t.n < 5.4, `${(t.yards / t.n).toFixed(1)} yards a call`);
});

test("substitutions: traits reach the engine, legs tire and the bench recovers", async () => {
  const m = await modules();
  const R = m.roster;
  const team = R.createTeam();
  const lineup = R.lineupFor(team, "gunDoubles");
  assert.deepEqual(Object.keys(lineup).sort(), ["H", "RB", "X", "Y", "Z"]);
  assert.equal(new Set(Object.values(lineup).map((p) => p.id)).size, 5);
  assert.equal(lineup.Z.id, "wr2");
  const call = m.call.normalizeCall({ book: "mccarthy", personnel: "11", formation: "gunDoubles", dir: 1, play: "all-go" });
  const withBurner = m.snap.buildSnap({ call, defense: neutral(), sit: SIT, seed: 3, team, lineup });
  const plain = m.snap.buildSnap({ call, defense: neutral(), sit: SIT, seed: 3 });
  const z = (s) => s.offense.find((p) => p.label === "Z");
  assert.ok(z(withBurner).attrs.speed > z(plain).attrs.speed * 1.03);
  assert.equal(z(withBurner).hc.tag, "WR2");
  // Run him into the ground and the next man is up; the coach can pin a choice.
  for (let i = 0; i < 8; i++) R.spendEnergy(team, lineup, { routes: { Z: "go" } });
  assert.ok(team.energy.wr2 < 55);
  assert.ok(m.players.tiredLegs(team.energy.wr2) < 1);
  assert.notEqual(R.lineupFor(team, "gunDoubles").Z.id, "wr2");
  assert.equal(team.energy.te3, 100);
  R.cycleSlot(team, "gunDoubles", "RB");
  assert.equal(R.lineupFor(team, "gunDoubles").RB.id, "rb2");
  R.restAll(team, 100);
  assert.equal(R.lineupFor(team, "gunDoubles").Z.id, "wr2");
});

test("a drive keeps down, distance, field position and the clock", async () => {
  const m = await modules();
  const D = m.drive;
  const rng = m.random.createRng(2);
  const drive = D.newDrive({ name: "t", quarter: 4, clock: 200, los: 25, timeouts: 2, us: 10, them: 14 });
  assert.equal(D.downText(drive), "1st & 10");
  assert.equal(D.spotText(drive.los), "OWN 25");
  let e = D.applyPlay(drive, { kind: "run", yards: 4, t: 4 });
  assert.equal(drive.down, 2);
  assert.equal(drive.togo, 6);
  assert.ok(drive.running);
  // The clock runs between plays by tempo; a timeout or an incompletion stops it.
  const c0 = drive.clock;
  D.runoff(drive, "hurry");
  assert.equal(c0 - drive.clock, m.call.TEMPOS.hurry.runoff);
  e = D.applyPlay(drive, { kind: "incomplete", yards: 0, t: 3 });
  assert.ok(!drive.running);
  assert.equal(drive.down, 3);
  const c1 = drive.clock;
  D.runoff(drive, "milk");
  assert.equal(drive.clock, c1);
  e = D.applyPlay(drive, { kind: "complete", yards: 9.2, t: 4 });
  assert.ok(e.firstDown);
  assert.equal(drive.down, 1);
  assert.equal(drive.los, 38);
  assert.ok(D.callTimeout(drive));
  assert.equal(drive.timeouts, 1);
  assert.ok(!drive.running);
  // The two-minute warning stops it once.
  const warn = D.newDrive({ name: "t", quarter: 2, clock: 150, los: 40, timeouts: 3 });
  D.applyPlay(warn, { kind: "run", yards: 3, t: 5 });
  assert.equal(D.runoff(warn, "normal"), "twoMinute");
  assert.equal(warn.clock, 120);
  assert.ok(!warn.running);
  // Sacks move it back, fourth down failed is a turnover on downs.
  const stall = D.newDrive({ name: "t", quarter: 1, clock: 900, los: 50, timeouts: 3 });
  D.applyPlay(stall, { kind: "sack", yards: -7, t: 3 });
  assert.equal(stall.togo, 17);
  assert.equal(stall.los, 43);
  for (let i = 0; i < 3; i++) D.applyPlay(stall, { kind: "incomplete", yards: 0, t: 3 });
  assert.equal(stall.over.kind, "downs");
  // Touchdowns are seven; interceptions end it; kicks and punts are the coach's call.
  const score = D.newDrive({ name: "t", quarter: 1, clock: 900, los: 92, timeouts: 3 });
  assert.equal(D.downText(score), "1st & Goal");
  D.applyPlay(score, { kind: "complete", yards: 8, td: true, t: 4 });
  assert.deepEqual([score.over.kind, score.points, score.us], ["td", 7, 7]);
  const pick = D.newDrive({ name: "t", quarter: 1, clock: 900, los: 30, timeouts: 3 });
  D.applyPlay(pick, { kind: "int", yards: 0, turnover: true, t: 4 });
  assert.equal(pick.over.kind, "int");
  const kick = D.newDrive({ name: "t", quarter: 1, clock: 900, los: 80, timeouts: 3 });
  assert.equal(D.fieldGoal(kick).dist, 37);
  assert.ok(D.fieldGoal(kick).p > 0.9);
  D.kickFieldGoal(kick, rng);
  assert.ok(["fg", "fgMiss"].includes(kick.over.kind));
  const away = D.newDrive({ name: "t", quarter: 1, clock: 900, los: 30, timeouts: 3 });
  D.punt(away, rng);
  assert.equal(away.over.kind, "punt");
});

test("the daily game is four drives, the same for everyone with that playbook that day", async () => {
  const m = await modules();
  const D = m.drive;
  const a = D.createGame("2026-12-10", "mcvay");
  const b = D.createGame("2026-12-10", "mcvay");
  assert.deepEqual(a.plan, b.plan);
  assert.deepEqual(a.theirs, b.theirs);
  const names = [];
  while (!a.over) {
    const sc = D.nextScenario(a);
    names.push(sc.name);
    const drive = D.newDrive(sc);
    D.applyPlay(drive, { kind: "complete", yards: 100, td: true, t: 5 });
    D.finishDrive(a, drive);
  }
  assert.deepEqual(names.slice(0, 3), ["Opening drive", "Two-minute drill", "Third quarter"]);
  assert.ok(["Four-minute drill", "Final drive"].includes(names[3]), names[3]);
  assert.equal(a.us, 28);
  assert.equal(a.result, a.us > a.them ? "win" : a.us < a.them ? "loss" : "tie");
  assert.equal(a.drives.length, 4);
  assert.notDeepEqual(D.createGame("2026-12-11", "mcvay").plan, a.plan);
});

test("the play sheet opens on the right section with ready-made calls for every book", async () => {
  const m = await modules();
  const S = m.sheet;
  const D = m.drive;
  const d = (over) => ({ ...D.newDrive({ name: "t", quarter: 1, clock: 900, los: 40, timeouts: 3 }), ...over });
  assert.equal(S.sectionFor(d({ section: "openers" }), 0), "openers");
  assert.equal(S.sectionFor(d({}), 8), "normal");
  assert.equal(S.sectionFor(d({ down: 2, togo: 11 }), 8), "backOnTrack");
  assert.equal(S.sectionFor(d({ down: 3, togo: 1 }), 8), "thirdShort");
  assert.equal(S.sectionFor(d({ down: 3, togo: 5 }), 8), "thirdMedium");
  assert.equal(S.sectionFor(d({ down: 3, togo: 12 }), 8), "thirdLong");
  assert.equal(S.sectionFor(d({ down: 4, togo: 1 }), 8), "fourth");
  assert.equal(S.sectionFor(d({ los: 88 }), 8), "redZone");
  assert.equal(S.sectionFor(d({ los: 97 }), 8), "goalLine");
  assert.equal(S.sectionFor(d({ los: 6 }), 8), "backedUp");
  assert.equal(S.sectionFor(d({ quarter: 4, clock: 100, us: 3, them: 7 }), 8), "twoMinute");
  assert.equal(S.sectionFor(d({ quarter: 4, clock: 200, us: 7, them: 3 }), 8), "fourMinute");
  for (const book of m.install.PLAYBOOK_ORDER) {
    const inst = m.install.installFor(book);
    for (const section of Object.keys(S.SECTIONS)) {
      const calls = S.quickCalls(inst, section, SIT);
      assert.ok(calls.length >= 4, `${book} ${section}`);
      assert.equal(new Set(calls.map((c) => c.call.play)).size, calls.length);
      for (const c of calls) assert.deepEqual(m.call.normalizeCall(c.call), c.call, `${book} ${section} ${c.title}`);
      // A trick play is a run fake: it is offered on normal downs, where the line names it, and nowhere a
      // line's own choices aren't in the book.
      if (section !== "normal") assert.ok(!calls.some((c) => inst.playById[c.call.play].type === "trick"), `${book} ${section} offers a trick play`);
    }
    assert.ok(S.quickCalls(inst, "twoMinute", SIT).every((c) => c.call.tempo === "hurry"));
    assert.ok(S.quickCalls(inst, "fourMinute", SIT).every((c) => c.call.tempo === "milk"));
  }
  // Johnson's book has no straight dropback: its third and long and two-minute lines are its play-action
  // passes, and the Flea Flicker is on normal downs only.
  const johnson = m.install.installFor("johnson");
  const titles = (section) => S.quickCalls(johnson, section, SIT).map((c) => c.title);
  assert.deepEqual(titles("thirdLong"), ["Long-Fake Dig", "PA Crossers", "TE Screen", "Draw"]);
  assert.deepEqual(titles("twoMinute"), ["Shift Slant-Flat", "Long-Fake Dig", "PA Crossers", "TE Screen", "Draw"]);
  assert.ok(titles("normal").includes("Flea Flicker"));
});

test("before the snap HC1 runs a snappy sideline call flow with no play clock: radio, break, line (and fast muted flash)", async () => {
  const m = await modules();
  const { createPreSnap, AT_LINE_TIME, SILENT_LINE_TIME } = await load("hc/js/presnap.js");
  const { createGameEvents, EV } = await load("qb/js/app/game-events.js");
  const call = m.call.normalizeCall({ book: "reid", personnel: "11", formation: "gunTrips", dir: 1, play: "stick" });
  const run = (opts = {}, drive = (pre) => {
    let t = 0;
    while (!pre.step(1 / 60) && t < 60) t += 1 / 60;
    return t;
  }) => {
    const events = createGameEvents();
    const heard = [];
    const shown = [];
    events.on("*", (name, detail) => heard.push([name, detail]));
    const ui = { call: (lines) => shown.push(["call", lines.map((l) => l.text)]), relay: (lines) => shown.push(["relay", lines.map((l) => l.text)]), said: () => {}, hide: () => shown.push(["hide"]) };
    const pre = createPreSnap(events, { tokens: m.call.callTokens(call), sit: { down: 3, togo: 6, los: 44 }, mikeNum: 54, slide: -1, ui, ...opts });
    const seconds = drive(pre);
    return { pre, seconds, names: heard.map(([name]) => name).filter((n) => n !== EV.PHASE), stages: heard.filter(([n]) => n === EV.PHASE).map(([, d]) => d.to), heard, shown };
  };
  // Sideline huddle flow (voiced): headset call, crisp break, straight to the line (no duplicate word-for-word relay).
  const huddle = run();
  assert.deepEqual(huddle.names, [EV.DOWN_START, EV.CALL_START, EV.CALL_END, EV.HUDDLE_BREAK, EV.AT_LINE]);
  assert.deepEqual(huddle.stages, ["call", "break", "line"]);
  assert.ok(!huddle.names.includes(EV.RADIO_CUT), "no play clock: the radio is never cut off");
  const said = m.call.callTokens(call).map((t) => t.text);
  assert.deepEqual(huddle.shown[0], ["call", said]);
  assert.deepEqual(huddle.shown[1], ["hide"]);
  const line = huddle.heard.find(([n]) => n === EV.AT_LINE)[1];
  assert.equal(line.mikeNum, 54);
  assert.equal(line.slide, -1);
  assert.equal(line.playClock, null);
  assert.equal(huddle.heard[0][1].down, 3);
  assert.ok(huddle.pre.ready && huddle.seconds > 2 && huddle.seconds < 6, `voiced sideline flow takes ${huddle.seconds.toFixed(1)} s`);
  // Muted / silent flow: quick visual radio flash (< 1.4 s total, down from 11+ s of dead silence).
  const muted = run({ silent: true });
  assert.deepEqual(muted.names, [EV.DOWN_START, EV.CALL_START, EV.CALL_END, EV.HUDDLE_BREAK, EV.AT_LINE]);
  assert.ok(muted.pre.ready && muted.seconds >= 0.7 && muted.seconds <= 1.35, `silent flow takes ${muted.seconds.toFixed(2)} s`);
  assert.ok(Math.abs(muted.seconds - run({ silent: true, lineTime: 0 }).seconds - SILENT_LINE_TIME) < 0.05);
  // The hurry-up: no huddle, the call goes in at the line.
  const hurry = run({ noHuddle: true });
  assert.deepEqual(hurry.names, [EV.DOWN_START, EV.CALL_START, EV.CALL_END, EV.AT_LINE]);
  assert.ok(hurry.seconds < huddle.seconds, `no huddle ${hurry.seconds.toFixed(2)} s, huddle ${huddle.seconds.toFixed(2)} s`);
  // Opt-in full relay mode still preserves QB1's full call -> relay -> break -> line sequence.
  const fullRelay = run({ relay: true });
  assert.deepEqual(fullRelay.names, [EV.DOWN_START, EV.CALL_START, EV.CALL_END, EV.RELAY_START, EV.HUDDLE_BREAK, EV.RELAY_END, EV.AT_LINE]);
  assert.deepEqual(fullRelay.shown[1][1].slice(-2), ["On one", "Ready, break!"]);
  // With nothing to hear at the line he doesn't wait there.
  assert.ok(Math.abs(huddle.seconds - run({ lineTime: 0 }).seconds - AT_LINE_TIME) < 0.05);
  // Skip ahead during the call: straight to the line, ready to go.
  const skipped = run({}, (pre) => {
    for (let t = 0; t < 0.5; t += 1 / 60) pre.step(1 / 60);
    pre.skip();
    return 0.5;
  });
  assert.ok(skipped.pre.ready && skipped.pre.step(1 / 60));
  assert.equal(skipped.names[skipped.names.length - 1], EV.AT_LINE);
  assert.equal(skipped.names.filter((n) => n === EV.AT_LINE).length, 1);
  assert.ok(skipped.names.includes(EV.CALL_SKIP));
});

test("feedback says what the defense was in and why the call worked or didn't", async () => {
  const m = await modules();
  const D = m.drive;
  let seen = 0;
  for (const book of m.install.PLAYBOOK_ORDER) {
    const inst = m.install.installFor(book);
    const dc = m.defenseAi.createCoordinator(m.random.createRng(`f${book}`));
    for (const [i, q] of m.sheet.quickCalls(inst, "normal", SIT).concat(m.sheet.quickCalls(inst, "thirdLong", SIT)).entries()) {
      const drive = D.newDrive({ name: "t", quarter: 1, clock: 900, los: 30, timeouts: 3 });
      const defense = m.defenseAi.callDefense(dc, SIT, q.call, m.knobs.KNOBS);
      const spec = { call: q.call, defense, sit: SIT, seed: 40 + i };
      const play = m.snap.createPlay(spec);
      const result = m.snap.runToEnd(play);
      const entry = D.applyPlay(drive, result, {});
      const grade = m.snap.gradeCall(spec, 4);
      assert.ok(grade.success >= 0 && grade.success <= 1 && Number.isFinite(grade.yards));
      const fb = m.feedback.explain(play, entry, grade);
      assert.ok(fb.headline.text.length > 3);
      assert.ok(fb.reasons.length >= 1 && fb.reasons.length <= 4, `${q.title}: ${fb.reasons.length} reasons`);
      assert.ok(["A", "B", "C", "D"].includes(fb.letter));
      assert.ok(fb.verdict.length > 8);
      assert.ok(fb.defense.coverage && fb.defense.personnel);
      if (fb.letter === "A" || fb.letter === "B") assert.ok(fb.reasons.some((r) => r.tone === "good"), `${q.title} (${fb.letter}): expected good bullet`);
      if (fb.letter === "D") {
        assert.ok(fb.reasons.some((r) => r.tone === "bad"), `${q.title} (D): expected bad bullet`);
        assert.ok(!fb.reasons.some((r) => r.tone === "good"), `${q.title} (D): unexpected good bullet`);
      }
      for (const r of fb.reasons) assert.ok(!/undefined|NaN/.test(r.text), r.text);
      seen += 1;
    }
  }
  assert.ok(seen >= 40);
});

test("a screen plays out on QB1's convoy, is never thrown hot, and the card says why it went that way", async () => {
  const m = await modules();
  const D = m.drive;
  let thrown = 0;
  let caught = 0;
  let yards = 0;
  for (const [book, id, formation] of [["mcvay", "rb-screen", "ucDoubles"], ["shanahan", "jet-sweep-rb-screen", "gunTrey"], ["johnson", "te-screen", null], ["reid", "bubble-screen", null]]) {
    const play0 = m.install.installFor(book).playById[id];
    const f = formation || play0.formations[0];
    const call = m.call.normalizeCall({ book, personnel: m.install.FORMATIONS[f].personnel, formation: f, dir: 1, play: id, motion: "none" });
    // A play named for its motion carries it, whatever the coach picked.
    assert.equal(call.motion, id.startsWith("jet-sweep") ? "jet" : "none");
    for (const coverage of ["cover3", "cover2", "cover1", "cover0", "fireZone"]) {
      for (let seed = 1; seed <= 6; seed++) {
        const spec = { call, defense: neutral({ coverage }), sit: SIT, seed };
        const play = m.snap.createPlay(spec);
        const result = m.snap.runToEnd(play);
        const s = play.state;
        assert.ok(s.screen, "the engine set up the screen");
        if (id.endsWith("rb-screen")) assert.equal(s.screen.ol.length, 3, "three linemen release");
        assert.equal(play.screen, undefined, "no HC1 model after the catch");
        const man = s.byId[s.reads[0].id];
        if (s.throwInfo && s.throwInfo.targetId) {
          thrown += 1;
          assert.notEqual(play.ai.threw.why, "hot", "a screen is the answer to the rush, not a hot throw");
          if (man.route.key === "screen") assert.ok(s.throwInfo.t >= man.route.delay + 0.3, `thrown at ${s.throwInfo.t.toFixed(2)} before the back was out`);
        }
        if (result.kind === "complete") {
          caught += 1;
          yards += result.yards;
        }
        const fb = m.feedback.explain(play, D.applyPlay(D.newDrive({ name: "t", quarter: 1, clock: 900, los: 30, timeouts: 3 }), result, {}), m.snap.gradeCall(spec, 2));
        assert.ok(fb.reasons.length >= 1);
        for (const r of fb.reasons) assert.ok(!/undefined|NaN/.test(r.text), r.text);
        if (result.kind === "complete") assert.ok(fb.reasons.some((r) => /screen|convoy/i.test(r.text)), fb.reasons.map((r) => r.text).join(" / "));
      }
    }
  }
  assert.ok(caught / thrown > 0.74, `${caught} of ${thrown} caught`);
  // 9.7 yd/catch now that jet flat no longer loops back into the box (qb/js/sim/routes.js 0b0c6aa5).
  assert.ok(yards / caught > 9.0 && yards / caught < 10.4, `${(yards / caught).toFixed(1)} yards a catch`);
});

// What the language leaves to each JavaScript engine to round (the list the engine's own check uses,
// scripts/qb-sim-math.test.js). A last digit is enough to send a throw elsewhere, so a seed's game would
// differ between browsers.
const APPROXIMATED = ["acos", "acosh", "asin", "asinh", "atan", "atanh", "atan2", "cbrt", "cos", "cosh", "exp", "expm1", "hypot", "log", "log1p", "log10", "log2", "pow", "sin", "sinh", "tan", "tanh", "random"];
// The two files that only draw (the play diagram's arrowheads, the camera's scale): what they work out never reaches a play.
const DRAWS_ONLY = new Set(["diagram.js", "main.js"]);

test("a seed's game is the same in every browser: nothing that decides a play uses the engine's own rounding", async () => {
  const m = await modules();
  const D = m.drive;
  // The source: no file that decides a play names one of them, or uses the power operator.
  const dir = path.join(ROOT, "hc", "js");
  const named = new RegExp(`Math\\s*\\.\\s*(${APPROXIMATED.join("|")})\\b|Math\\s*\\[|\\*\\*`);
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".js") && !DRAWS_ONLY.has(x))) {
    const code = fs
      .readFileSync(path.join(dir, f), "utf8")
      .split("\n")
      .filter((line) => !/^\s*\/\//.test(line));
    const at = code.findIndex((line) => named.test(line));
    assert.equal(at, -1, `hc/js/${f}: ${at >= 0 ? code[at].trim() : ""}`);
  }
  assert.ok(named.test("const d = Math.hypot(a, b);") && named.test("x ** 2") && !named.test("Math.max(0, Math.round(x * y))"), "the check sees what it is for");
  // And played: every book's calls, the coordinator's answers, the play, the drive and the card, with every
  // one of them taken away.
  const real = Object.fromEntries(APPROXIMATED.map((n) => [n, Math[n]]));
  for (const n of APPROXIMATED) {
    Math[n] = () => {
      throw new Error(`the engine's Math.${n} was called`);
    };
  }
  let plays = 0;
  let throws = 0;
  try {
    for (const book of m.install.PLAYBOOK_ORDER) {
      const inst = m.install.installFor(book);
      const dc = m.defenseAi.createCoordinator(m.random.createRng(`math:${book}`));
      const pick = m.random.createRng(`math-pick:${book}`);
      const team = m.roster.createTeam();
      for (let i = 0; i < 14; i++) {
        const sit = { ...SIT, down: pick.int(1, 3), togo: pick.int(2, 11), los: pick.int(15, 75) };
        const section = m.sheet.sectionFor({ ...sit, us: 0, them: 0, section: "openers" }, i);
        const call = pick.pick(m.sheet.quickCalls(inst, section, sit)).call;
        const defense = m.defenseAi.callDefense(dc, sit, call, m.knobs.KNOBS);
        const lineup = m.roster.lineupFor(team, call.formation);
        const spec = { call, defense, sit, seed: 7000 + i, team, lineup };
        const play = m.snap.createPlay(spec);
        const result = m.snap.runToEnd(play);
        m.defenseAi.recordPlay(dc, sit, call, defense, { kind: result.kind, yards: m.snap.gainOf(result), success: m.snap.isSuccess(result, sit) });
        m.roster.spendEnergy(team, lineup, { routes: play.state.hc.routes, carrier: result.kind === "run" ? "RB" : null, hurry: false });
        const entry = D.applyPlay(D.newDrive({ name: "t", quarter: 1, clock: 900, los: sit.los, timeouts: 3 }), result, {});
        m.feedback.explain(play, entry, m.snap.gradeCall(spec, 2));
        plays += 1;
        if (play.ai.threw && play.ai.threw.id) throws += 1;
      }
    }
  } finally {
    Object.assign(Math, real);
  }
  assert.ok(plays === 70 && throws >= 25, `${plays} plays, ${throws} of them thrown`);
});

test("HC1 is its own page: strict CSP, QB1 imported not copied, and nothing on the site links to it", async () => {
  const html = fs.readFileSync(path.join(ROOT, "hc", "index.html"), "utf8");
  assert.match(html, /Content-Security-Policy/);
  assert.match(html, /default-src 'none'/);
  assert.match(html, /noindex/);
  assert.ok(!/<script(?![^>]*src=)/.test(html), "no inline scripts");
  const files = fs.readdirSync(path.join(ROOT, "hc", "js"));
  for (const f of files) {
    const src = fs.readFileSync(path.join(ROOT, "hc", "js", f), "utf8");
    for (const imp of src.matchAll(/from "([^"]+)"/g)) assert.ok(imp[1].startsWith("./") || imp[1].startsWith("../../qb/js/"), `${f} imports ${imp[1]}`);
  }
  assert.ok(!fs.existsSync(path.join(ROOT, "hc", "js", "sim")), "the simulation stays in /qb");
  for (const page of ["index.html", "home.js", "script.js", "resume/index.html", "qb/index.html"]) {
    const file = path.join(ROOT, page);
    if (fs.existsSync(file)) assert.ok(!/["'/]hc\//.test(fs.readFileSync(file, "utf8")), `${page} links to /hc/`);
  }
});

test("custom calls: every alignment, concept, half-field pair, route depth/break and run speaks only recorded coach and QB clips", async () => {
  const m = await modules();
  const C = m.custom;
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "qb", "audio", "manifest.json"), "utf8"));
  const has = (id) => !!manifest.clips[id];
  const checkCall = (call) => {
    const tokens = m.call.callTokens(call);
    assert.ok(tokens.length >= 2);
    const { groups, missing } = m.lexicon.callClipGroups(tokens, has);
    assert.deepEqual(missing, [], `${m.call.callText(call)}: missing coach clips ${missing.join(", ")}`);
    assert.ok(groups.length >= 2);
    for (const id of groups.flat()) {
      const rid = id.replace(/^c\./, "r.");
      assert.ok(has(rid), `${m.call.callText(call)}: missing relay clip ${rid}`);
    }
  };
  let checked = 0;
  for (const p of Object.keys(m.offense.PERSONNEL)) {
    for (const sh of C.SHELL_ORDER) {
      for (const qb of ["center", "pistol", "gun"]) {
        if (m.offense.alignmentIllegalReason({ personnel: p, shell: sh, qb })) continue;
        let base = C.createCustomCall("mcvay", { personnel: p, shell: sh, qb, condensed: true });
        checkCall(base);
        checked++;
        if (!C.actionIllegalReason(base, "run")) {
          for (const rt of C.RUN_ORDER) {
            checkCall(C.applyRunTemplate(base, rt, "weak"));
            checked++;
          }
        }
      }
    }
  }
  const gun11 = C.createCustomCall("mcvay", { personnel: "11", shell: "doubles", qb: "gun" });
  for (const co of C.ENGINE_CONCEPTS) {
    if (!C.conceptIllegalReason(gun11, co.id)) {
      checkCall(C.applyConceptTemplate(gun11, co.id));
      checked++;
    }
  }
  for (const fp of C.FRONT_ORDER) {
    for (const bp of C.BACK_ORDER.slice(0, 4)) {
      if (!C.backPairIllegalReason(gun11, bp)) {
        let c = C.applyHalfFieldTemplate(gun11, { frontPair: fp, backPair: bp });
        c = C.stepRouteDepth(c, "f1", 2);
        checkCall(c);
        checked++;
      }
    }
  }
  assert.ok(checked >= 500, `checked ${checked} custom calls for spoken clips`);
});

test("custom calls: illegal picks return clear short reasons and never silently mutate legal state", async () => {
  const m = await modules();
  const C = m.custom;
  const empty11 = C.createCustomCall("mcvay", { personnel: "11", shell: "empty", qb: "gun" });
  assert.ok(C.qbIllegalReason(empty11, "center"), "Empty under center rejected with reason");
  assert.ok(C.actionIllegalReason(empty11, "run"), "Run from Empty rejected with reason");
  assert.ok(C.actionIllegalReason(empty11, "pa"), "PA from Empty rejected with reason");
  assert.ok(C.actionIllegalReason(empty11, "rpo"), "RPO from Empty rejected with reason");
  assert.ok(C.backSideIllegalReason(empty11), "Back side in Empty rejected with reason");
  // Applying an illegal action leaves the call untouched.
  const same = C.applyActionChange(empty11, "run");
  assert.equal(same, empty11);

  const i21 = C.createCustomCall("shanahan", { personnel: "21", shell: "i", qb: "center" });
  assert.ok(C.personnelIllegalReason(i21, "11"), "11 personnel rejected for I-Form");
  assert.ok(C.qbIllegalReason(i21, "gun"), "Shotgun rejected for I-Form");

  const gun11 = C.createCustomCall("mcvay", { personnel: "11", shell: "doubles", qb: "gun" });
  assert.ok(C.routeIllegalReason(gun11, "rb", "post"), "RB cannot run a deep wideout post from backfield");
  assert.ok(C.routeIllegalReason(gun11, "f1", "stalk"), "Stalk rejected on non-run/screen pass");
  assert.equal(C.setCustomRoute(gun11, "rb", "post"), gun11, "Illegal route assignment does not mutate call");
  assert.ok(m.routes.routeDepthReason("go"), "Vertical go reports why depth cannot be edited");
  assert.ok(m.routes.routeBreakReason("go", false), "Vertical go reports why break side cannot flip");
  assert.equal(m.routes.routeDepthReason("dig"), null, "Dig accepts custom break depth");
  assert.equal(m.routes.routeBreakReason("dig", false), null, "Dig flips cleanly to Out");
  assert.equal(m.routes.routeBreakReason("flat", true), null, "Back flat flips cleanly L/R");
});

test("custom calls: route depth, break-side flips, pistol alignments, and saved calls run cleanly on the engine", async () => {
  const m = await modules();
  const C = m.custom;
  let custom = C.createCustomCall("reid", { personnel: "11", shell: "trips", qb: "pistol", condensed: true });
  custom = C.applyHalfFieldTemplate(custom, { frontPair: "flood", backPair: "isoSlant", backJob: "angle" });
  custom = C.stepRouteDepth(custom, "f2", 3); // Sail deeper by 3 yd
  custom = C.flipRouteBreak(custom, "b1"); // Slant -> Quick Out
  assert.equal(custom.custom.routes.b1, "quickOut", "Flipping WR slant swaps to defense-priced quickOut");
  custom = C.flipRouteBreak(custom, "rb"); // Flip RB release side
  assert.ok(custom.custom.routeMods.rb && (custom.custom.routeMods.rb.side === 1 || custom.custom.routeMods.rb.side === -1));

  // Saved call round-trip
  const saved = C.serializeSavedCall(custom, "Pistol Flood");
  const hydrated = C.hydrateSavedCall(saved, "reid", "normal");
  assert.ok(hydrated && C.validateCustomCall(hydrated).ok);
  assert.equal(hydrated.custom.qb, "pistol");
  assert.equal(hydrated.custom.routeMods.f2.depth, custom.custom.routeMods.f2.depth);
  assert.equal(hydrated.custom.routes.b1, "quickOut");

  // Run on the engine deterministically
  const team = m.roster.createTeam();
  const lu = m.roster.lineupFor(team, C.customFormDef(hydrated));
  const spec = { call: hydrated, defense: neutral({ coverage: "cover3" }), sit: SIT, seed: "custom-det-1", team, lineup: lu };
  const p1 = m.snap.createPlay(spec);
  const r1 = m.snap.runToEnd(p1);
  const p2 = m.snap.createPlay(spec);
  const r2 = m.snap.runToEnd(p2);
  assert.equal(p1.state.offense.length, 11);
  assert.equal(p1.state.defense.length, 11);
  assert.equal(r1.kind, r2.kind);
  assert.equal(m.snap.gainOf(r1), m.snap.gainOf(r2));
  assert.equal(p1.state.byRole.f2.routeMod.depth, hydrated.custom.routeMods.f2.depth);
});

test("custom calls: 200 random legal built calls execute against defense AI with zero crashes or illegal state", async () => {
  const m = await modules();
  const C = m.custom;
  const rng = m.random.createRng("hc1-ci-fuzz-200");
  const pick = (arr) => arr[Math.floor(rng.next() * arr.length)];
  const persList = Object.keys(m.offense.PERSONNEL);
  const team = m.roster.createTeam();
  let runs = 0;
  let passes = 0;
  for (let i = 0; i < 200; i++) {
    const p = pick(persList);
    const combos = [];
    for (const sh of C.SHELL_ORDER) for (const qb of ["center", "pistol", "gun"]) if (!m.offense.alignmentIllegalReason({ personnel: p, shell: sh, qb })) combos.push([sh, qb]);
    const [sh, qb] = pick(combos);
    let call = C.createCustomCall("mcvay", { personnel: p, shell: sh, qb, condensed: rng.chance(0.25), dir: rng.chance(0.5) ? 1 : -1 });
    const form = C.customFormDef(call);
    const roll = rng.next();
    if (roll < 0.18 && !C.actionIllegalReason(call, "run")) {
      call = C.applyRunTemplate(call, pick(C.RUN_ORDER), rng.chance(0.5) ? "strong" : "weak");
    } else if (roll < 0.5) {
      const co = pick(C.ENGINE_CONCEPTS.filter((x) => !C.conceptIllegalReason(call, x.id)));
      call = C.applyConceptTemplate(call, co.id);
    } else if (roll < 0.75) {
      const fp = pick(C.FRONT_ORDER);
      const bp = pick(C.BACK_ORDER.filter((id) => !C.backPairIllegalReason(call, id)));
      call = C.applyHalfFieldTemplate(call, { frontPair: fp, backPair: bp });
    } else {
      const act = pick(C.ACTION_ORDER.filter((a) => a !== "run" && !C.actionIllegalReason(call, a)));
      call = C.applyActionChange(call, act);
      for (const sk of form.skill) {
        const legal = C.ALL_ROUTE_KEYS.filter((rk) => !C.routeIllegalReason(call, sk.role, rk));
        if (legal.length) call = C.setCustomRoute(call, sk.role, pick(legal));
        if (!m.routes.routeDepthReason(call.custom.routes[sk.role]) && rng.chance(0.4)) call = C.stepRouteDepth(call, sk.role, pick([-2, -1, 1, 2]));
      }
    }
    const legalProts = m.call.PROTECTION_ORDER.filter((pr) => !C.customProtectionIllegalReason(call, pr));
    if (legalProts.length) call = { ...call, protection: pick(legalProts) };
    assert.equal(C.validateCustomCall(call).ok, true, `fuzz #${i} valid`);
    const dc = m.defenseAi.createCoordinator(m.random.createRng(`ci-dc:${i}`));
    const sit = { ...SIT, down: (i % 3) + 1, togo: i % 3 === 2 ? 6 : 10, los: 25 + (i % 55) };
    const def = m.defenseAi.callDefense(dc, sit, call, m.knobs.KNOBS);
    const lu = m.roster.lineupFor(team, C.customFormDef(call));
    const play = m.snap.createPlay({ call, defense: def, sit, seed: `ci-fuzz:${i}`, team, lineup: lu });
    const res = m.snap.runToEnd(play);
    assert.equal(play.state.offense.length, 11);
    assert.equal(play.state.defense.length, 11);
    assert.ok(Number.isFinite(m.snap.gainOf(res)));
    for (const pl of [...play.state.offense, ...play.state.defense]) assert.ok(Number.isFinite(pl.x) && Number.isFinite(pl.y));
    if (res.kind === "run") runs++;
    else passes++;
  }
  assert.ok(runs >= 10 && passes >= 100, `ran ${runs} runs and ${passes} passes`);
});

test("custom calls: coordinator learns repeated built calls from routes, drop, protection and results — never concept name", async () => {
  const m = await modules();
  const C = m.custom;
  const D = m.defenseAi;
  const team = m.roster.createTeam();

  // Build a 12-personnel PA double-move pass (sluggo) that burns squatting Cover 2 / Tampa 2.
  let sluggo = C.createCustomCall("shanahan", { personnel: "12", shell: "flex", qb: "gun" });
  sluggo = C.applyActionChange(sluggo, "pa");
  sluggo = C.setCustomRoute(sluggo, "f1", "sluggo");
  sluggo = C.setCustomRoute(sluggo, "f2", "checkdown");
  sluggo = C.setCustomRoute(sluggo, "b1", "speedOut");
  sluggo = C.setCustomRoute(sluggo, "b2", "snag");
  sluggo = C.setCustomRoute(sluggo, "rb", "shovel");
  sluggo = { ...sluggo, protection: "strong" };

  // Renaming or relabeling the concept must produce identical defensive calls.
  const renamed = { ...sluggo, custom: { ...sluggo.custom, name: "Mystery Play", concept: "custom_other" } };
  const dcA = D.createCoordinator(m.random.createRng("f1-rename-a"));
  const dcB = D.createCoordinator(m.random.createRng("f1-rename-a"));
  for (let rep = 0; rep < 4; rep++) {
    const dA = D.callDefense(dcA, SIT, sluggo, m.knobs.KNOBS);
    const dB = D.callDefense(dcB, SIT, renamed, m.knobs.KNOBS);
    assert.equal(dA.coverage, dB.coverage, `rep ${rep} coverage must not depend on concept name`);
    assert.equal(dA.personnel, dB.personnel, `rep ${rep} personnel must not depend on concept name`);
    assert.equal(dA.seen, rep);
    D.recordPlay(dcA, SIT, sluggo, dA, { kind: "complete", yards: 24, success: true });
    D.recordPlay(dcB, SIT, renamed, dB, { kind: "complete", yards: 24, success: true });
  }
  // Heavy 12 personnel repeatedly passing upgrades Base -> Nickel by repeat 3.
  assert.equal(D.matchPersonnel(dcA, SIT, "12"), "nickel", "repeated passing out of 12 personnel draws nickel");

  // By the 4th repeat (seen=3), the DC answers the double move away from Cover 2/Tampa 2
  // and holds the call well below its fresh Snap-1 average.
  const lu = m.roster.lineupFor(team, C.customFormDef(sluggo));
  let freshY = 0;
  let rep4Y = 0;
  let rep4Cover2 = 0;
  const N = 80;
  for (let k = 0; k < N; k++) {
    const dc = D.createCoordinator(m.random.createRng(`f1-sluggo:${k}`));
    for (let rep = 0; rep < 4; rep++) {
      const def = D.callDefense(dc, SIT, sluggo, m.knobs.KNOBS);
      const play = m.snap.createPlay({ call: sluggo, defense: def, sit: SIT, seed: `f1-s:${k}:${rep}`, team, lineup: lu });
      const r = m.snap.runToEnd(play);
      const y = m.snap.gainOf(r);
      D.recordPlay(dc, SIT, sluggo, def, { kind: r.kind, yards: y, success: m.snap.isSuccess(r, SIT) });
      if (rep === 0) freshY += y;
      if (rep === 3) {
        rep4Y += y;
        if (def.coverage === "cover2" || def.coverage === "tampa2") rep4Cover2 += 1;
      }
    }
  }
  assert.ok(rep4Cover2 / N < 0.08, `cover2/tampa2 share on 4th repeat ${(rep4Cover2 / N).toFixed(2)} must stay low`);
  assert.ok(rep4Y / N < freshY / N - 3, `4th repeat ${(rep4Y / N).toFixed(2)}y must drop cleanly below fresh ${(freshY / N).toFixed(2)}y`);
  assert.ok(rep4Y / N < 11.76, `4th repeat ${(rep4Y / N).toFixed(2)}y must stay under sheet repeat ceiling 11.76y`);

  // Bootleg with deep corner/sluggo is answered with contain/sim-pressure, not Cover 0.
  let boot = C.createCustomCall("shanahan", { personnel: "11", shell: "nub", qb: "gun" });
  boot = C.applyActionChange(boot, "boot");
  boot = C.setCustomRoute(boot, "f1", "corner");
  boot = C.setCustomRoute(boot, "f2", "sluggo");
  boot = C.setCustomRoute(boot, "b1", "slant");
  boot = C.setCustomRoute(boot, "f3", "angle");
  boot = C.setCustomRoute(boot, "rb", "stickOut");
  boot = { ...boot, protection: "max" };
  const dcBoot = D.createCoordinator(m.random.createRng("f1-boot"));
  for (let rep = 0; rep < 3; rep++) {
    const def = D.callDefense(dcBoot, SIT, boot, m.knobs.KNOBS);
    D.recordPlay(dcBoot, SIT, boot, def, { kind: "complete", yards: 18, success: true });
  }
  let bootContain = 0;
  let bootZero = 0;
  const containSet = new Set(["simPressure", "cover3", "cover3Match", "cover6", "fireZone", "cover4"]);
  for (let i = 0; i < 200; i++) {
    const c = D.callDefense(dcBoot, SIT, boot, m.knobs.KNOBS).coverage;
    if (containSet.has(c)) bootContain += 1;
    if (c === "cover0") bootZero += 1;
  }
  assert.ok(bootContain / 200 > 0.85, `boot repeat answered with contain/sim-pressure ${(bootContain / 200).toFixed(2)}`);
  assert.ok(bootZero / 200 < 0.03, `boot repeat avoids cover0 ${(bootZero / 200).toFixed(2)}`);
});

test("playtest broken #8/#9/#10: effective plan, screen transitions, call bar honesty and audio vocabulary", async () => {
  const m = await modules();
  const C = m.custom;
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "qb", "audio", "manifest.json"), "utf8"));
  const has = (id) => !!manifest.clips[id];
  const hasBothVoices = (toks) => {
    const { groups, missing } = m.lexicon.callClipGroups(toks, has);
    assert.deepEqual(missing, [], `missing coach clips for ${toks.map((t) => t.text).join(" | ")}: ${missing.join(", ")}`);
    for (const id of groups.flat()) {
      const rid = id.replace(/^c\./, "r.");
      assert.ok(has(rid), `missing relay clip ${rid} for ${toks.map((t) => t.text).join(" | ")}`);
    }
  };

  // Broken #8: Max protect and Scat update effective routes, read numbers, and Hot receiver.
  let cf = C.createCustomCall("shanahan", { personnel: "11", shell: "doubles", qb: "gun" });
  cf = C.applyConceptTemplate(cf, "curlFlat");
  const maxCall = { ...cf, protection: "max" };
  const effMax = C.effectiveCustomPlan(maxCall);
  assert.equal(effMax.routes.rb, "block");
  assert.equal(effMax.routes.f2, "block");
  assert.equal(effMax.lockedBy.rb, "max");
  assert.equal(effMax.lockedBy.f2, "max");
  assert.equal(effMax.reads.length, 3);
  assert.ok(!effMax.reads.includes("rb") && !effMax.reads.includes("f2"));
  assert.ok(effMax.hot && effMax.routes[effMax.hot] !== "block");
  // Moving the #2 visible read up swaps cleanly with #1 (not hidden blocked roles).
  const moved = C.moveReadOrder(maxCall, effMax.reads[1], -1);
  assert.equal(C.effectiveCustomPlan(moved).reads[0], effMax.reads[1]);

  const scatCall = { ...cf, protection: "scat" };
  const effScat = C.effectiveCustomPlan(scatCall);
  assert.equal(effScat.routes.rb, "swing");
  assert.equal(effScat.lockedBy.rb, "scat");

  // Broken #9: Screen -> Half-Field resets action to dropback; Screen -> Dropback/Quick/PA/Boot clears illegal screen routes;
  // validateCustomCall rejects any illegal route.
  let scr = C.applyActionChange(cf, "screen");
  assert.equal(scr.custom.action, "screen");
  const hfFromScr = C.applyHalfFieldTemplate(scr, { frontPair: "flood", backPair: "isoPost" });
  assert.equal(hfFromScr.custom.action, "dropback");
  assert.equal(C.validateCustomCall(hfFromScr).ok, true);
  for (const act of ["quick", "dropback", "pa", "boot", "rpo"]) {
    const out = C.applyActionChange(scr, act);
    assert.equal(C.validateCustomCall(out).ok, true, `Screen -> ${act} must stay valid`);
    assert.notEqual(out.custom.routes.rb, "screen", `Screen -> ${act} must clear screen route`);
  }
  const bogus = { ...cf, custom: { ...cf.custom, action: "dropback", routes: { ...cf.custom.routes, rb: "screen" } } };
  assert.equal(C.validateCustomCall(bogus).ok, false, "illegal screen route under dropback must fail validation");

  // Broken #10a: Concept + Boot Weak / PA / RPO / depth override appear in callTokens and match audio sprites.
  let ds = C.applyConceptTemplate(cf, "daggerStick");
  ds = C.applyActionChange(ds, "boot");
  ds = { ...ds, custom: { ...ds.custom, bootSide: -1 } };
  const bootToks = C.customCallTokens(ds);
  assert.ok(bootToks.some((t) => t.text === "Boot Weak"), `Boot Weak missing from ${bootToks.map((t) => t.text).join(" | ")}`);
  hasBothVoices(bootToks);

  let cfDeep = C.stepRouteDepth(C.stepRouteDepth(C.stepRouteDepth(cf, "f1", 1), "f1", 1), "f1", 1);
  const deepToks = C.customCallTokens(cfDeep);
  assert.ok(deepToks.some((t) => t.text === "Z Curl 15"), `Z Curl 15 missing from ${deepToks.map((t) => t.text).join(" | ")}`);
  hasBothVoices(deepToks);

  for (const act of ["pa", "rpo", "screen", "quick"]) {
    const edited = C.applyActionChange(C.applyConceptTemplate(cf, "daggerStick"), act);
    const toks = C.customCallTokens(edited);
    hasBothVoices(toks);
  }

  // Broken #10b: Drift in 21 iPro with Slide weak (7-man) describes 7-man protection honestly.
  const inst = m.install.installFor("shanahan");
  const driftPlay = inst.plays.find((p) => p.name === "Drift");
  const driftCall = m.call.normalizeCall({ book: "shanahan", personnel: "21", formation: "iPro", dir: -1, motion: "none", protection: "weak", play: driftPlay.id, tag: "none", tempo: "normal" });
  assert.equal(m.call.protectionCount(driftCall), 7);
  assert.match(m.call.glossary(driftCall).protection, /^Seven-man/i);

  // Broken #10c: Play Sheet tag (X Slant) is preserved when seeding Draw Up.
  const dsPlay = inst.plays.find((p) => p.name === "Dagger-Stick");
  const taggedSheet = m.call.normalizeCall({ book: "shanahan", personnel: "11", formation: "gunDoubles", dir: -1, motion: "none", protection: "weak", play: dsPlay.id, tag: "X:slant", tempo: "normal" });
  const seededTag = C.createCustomCall("shanahan", taggedSheet, m.call.playOf(taggedSheet));
  assert.equal(seededTag.custom.routes.b1, "slant");
  assert.equal(seededTag.custom.reads[0], "b1");

  // Broken #10d: Play Sheet motion man (H Jet on Jet Sweep RB Screen) is preserved when seeding Draw Up / Chalkboard.
  const jetPlay = inst.plays.find((p) => p.name === "Jet Sweep RB Screen");
  const jetSheet = m.call.normalizeCall({ book: "shanahan", personnel: "11", formation: "gunDoubles", dir: -1, motion: "jet", protection: "weak", play: jetPlay.id, tag: "none", tempo: "normal" });
  const sheetWho = m.call.motionWho(jetSheet);
  const seededJet = C.createCustomCall("shanahan", jetSheet, m.call.playOf(jetSheet));
  assert.equal(seededJet.motion, "jet");
  assert.equal(seededJet.motionRole, sheetWho.role);
});

test("playtest batch 2: clock stoppages, FG range cap, and Q2 two-minute section while leading", async () => {
  const m = await modules();
  const D = m.drive;

  // Broken #6: runoff signals twoMinute (Q2/Q4 crossing 2:00) and quarter (Q1/Q3 ending) cleanly with clock stopped.
  const d2m = D.newDrive({ name: "Two-minute crossing", goal: "", quarter: 4, clock: 130, los: 40, timeouts: 2, us: 7, them: 10 });
  d2m.running = true;
  assert.equal(D.runoff(d2m, "normal"), "twoMinute");
  assert.equal(d2m.clock, 120);
  assert.equal(d2m.running, false);

  const dq1 = D.newDrive({ name: "Quarter rollover", goal: "", quarter: 1, clock: 12, los: 35, timeouts: 3, us: 0, them: 0 });
  dq1.running = true;
  assert.equal(D.runoff(dq1, "normal"), "quarter");
  assert.equal(dq1.quarter, 2);
  assert.equal(dq1.clock, D.QUARTER);
  assert.equal(dq1.running, false);

  // Broken #7: Field goal range is capped at shared series.js MAX_FG_DIST (68 yd); kicks from OWN 1..OWN 48 are out of range.
  const seriesMod = await load("qb/js/sim/series.js");
  assert.equal(D.MAX_FG_DIST, seriesMod.MAX_FG_DIST);
  assert.equal(D.MAX_FG_DIST, 68);
  for (const los of [1, 24, 35, 45, 48]) {
    const fg = D.fieldGoal({ los });
    assert.equal(fg.inRange, false, `OWN ${los} (${fg.dist} yd) must be out of FG range`);
    assert.ok(fg.dist > D.MAX_FG_DIST, `OWN ${los} dist (${fg.dist}) exceeds MAX_FG_DIST`);
  }
  for (const los of [49, 55, 65, 80]) {
    const fg = D.fieldGoal({ los });
    assert.equal(fg.inRange, true, `los ${los} (${fg.dist} yd) must be in FG range`);
  }

  // Broken #11: Q2 Two-Minute Drill always uses the twoMinute section (hurry-up) even when leading.
  for (const [us, them] of [[0, 0], [7, 0], [14, 3], [0, 7]]) {
    const sec = m.sheet.sectionFor({ down: 1, togo: 10, los: 25, quarter: 2, clock: 115, us, them }, 0);
    assert.equal(sec, "twoMinute", `Q2 1:55 with score ${us}-${them} must be twoMinute`);
  }
  // Q4 when leading inside 2:00 stays fourMinute (run the clock out), trailing/tied uses twoMinute.
  assert.equal(m.sheet.sectionFor({ down: 1, togo: 10, los: 25, quarter: 4, clock: 115, us: 14, them: 7 }, 0), "fourMinute");
  assert.equal(m.sheet.sectionFor({ down: 1, togo: 10, los: 25, quarter: 4, clock: 115, us: 7, them: 14 }, 0), "twoMinute");
});

test("playtest batch 3: motion follower & post-shift set, pre-snap defender spacing, run-film separation, and non-contradictory repeat feedback", async () => {
  const m = await modules();
  const { COVERAGES } = await load("qb/js/sim/defense.js");
  const { FORMATIONS } = await load("qb/js/sim/offense.js");
  const { createRunFilm } = await load("qb/js/sim/run-film.js");
  const { DT } = await load("qb/js/sim/engine.js");
  const team = m.roster.createTeam();

  // Broken #2a: Man defender follows non-jet Zip motion across instead of freezing, and offense pauses before snapping.
  const zipCall = m.call.normalizeCall({ book: "shanahan", personnel: "11", formation: "aceTwins", dir: 1, motion: "across", protection: "weak", play: "dagger-stick", tempo: "normal" });
  let manFollowersChecked = 0;
  for (let seed = 1; seed <= 12; seed++) {
    const play = m.snap.createPlay({ call: zipCall, defense: neutral({ coverage: "cover1", personnel: "nickel" }), sit: SIT, seed, team, lineup: m.roster.lineupFor(team, FORMATIONS.aceTwins) });
    const s = play.state;
    let fid = null, fStartX = null, fEndX = null, motionEndT = null, snapT = null, maxOff = 0;
    for (let i = 0; i < 600; i++) {
      if (s.motion && s.motion.followerId && !fid) {
        fid = s.motion.followerId;
        fStartX = s.byId[fid].x;
      }
      if (s.motion && s.motion.done && motionEndT === null) {
        motionEndT = s.t;
        if (fid) fEndX = s.byId[fid].x;
      }
      const prevPhase = s.phase;
      const prevT = s.t;
      play.tick();
      if (prevPhase === "presnap" && s.phase === "live") {
        snapT = prevT;
        for (const d of s.defense) {
          const blitzer = d.ai.assign.t === "rush" && d.pos !== "DL" && d.pos !== "EDGE";
          const k = blitzer ? Math.min(1, (s.tell || 0) * 1.25) : s.tell || 0;
          const tx = d.show.x + (d.truePre.x - d.show.x) * k;
          const ty = d.show.y + (d.truePre.y - d.show.y) * k;
          maxOff = Math.max(maxOff, Math.hypot(d.x - tx, d.y - ty));
        }
        break;
      }
    }
    if (fid) {
      manFollowersChecked++;
      assert.ok(Math.abs(fEndX - fStartX) > 5, `seed ${seed}: follower moved ${Math.abs(fEndX - fStartX).toFixed(2)} yd`);
      assert.ok(snapT - motionEndT >= 0.58, `seed ${seed}: pause ${(snapT - motionEndT).toFixed(3)} s after Zip`);
      assert.ok(maxOff <= 0.75, `seed ${seed}: defender off landmark by ${maxOff.toFixed(2)} yd at snap`);
    }
  }
  assert.ok(manFollowersChecked >= 3, `checked ${manFollowersChecked} Zip man-follower snaps`);

  // Broken #2b: Shift holds the full 1.0 s legal set after setting and defense resets cleanly onto landmarks before snap.
  const shiftCall = m.call.normalizeCall({ book: "shanahan", personnel: "21", formation: "iPro", dir: 1, motion: "shift", protection: "weak", play: "drift", tempo: "normal" });
  const shiftPlay = m.snap.createPlay({ call: shiftCall, defense: neutral({ coverage: "cover3", personnel: "base" }), sit: SIT, seed: 7, team, lineup: m.roster.lineupFor(team, FORMATIONS.iPro) });
  let shiftEndT = null, shiftSnapT = null, shiftMaxOff = 0;
  for (let i = 0; i < 600; i++) {
    const s = shiftPlay.state;
    if (s.motion && s.motion.done && shiftEndT === null) shiftEndT = s.t;
    const prevPhase = s.phase;
    const prevT = s.t;
    shiftPlay.tick();
    if (prevPhase === "presnap" && s.phase === "live") {
      shiftSnapT = prevT;
      for (const d of s.defense) {
        const k = s.tell || 0;
        const tx = d.show.x + (d.truePre.x - d.show.x) * k;
        const ty = d.show.y + (d.truePre.y - d.show.y) * k;
        shiftMaxOff = Math.max(shiftMaxOff, Math.hypot(d.x - tx, d.y - ty));
      }
      break;
    }
  }
  assert.ok(shiftSnapT - shiftEndT >= 0.99 && shiftSnapT - shiftEndT <= 1.1, `shift pause ${(shiftSnapT - shiftEndT).toFixed(3)} s not ~1.0 s`);
  assert.ok(shiftMaxOff <= 0.25, `shift defender off landmark by ${shiftMaxOff.toFixed(2)} yd`);

  // Broken #2c: Milk tempo + any motion/shift never causes delay of game.
  for (const motion of ["orbit", "shift", "across", "return", "jet"]) {
    const form = motion === "shift" ? "iPro" : "gunDoubles";
    const pers = motion === "shift" ? "21" : "11";
    const c = m.call.normalizeCall({ book: "shanahan", personnel: pers, formation: form, dir: 1, motion, protection: "weak", play: motion === "shift" ? "drift" : "dagger-stick", tempo: "milk" });
    const p = m.snap.createPlay({ call: c, defense: neutral({ coverage: "cover3", personnel: pers === "21" ? "base" : "nickel" }), sit: SIT, seed: 11, team, lineup: m.roster.lineupFor(team, FORMATIONS[form]) });
    assert.notEqual(m.snap.runToEnd(p).kind, "delay", `milk + ${motion} must not delay`);
  }

  // Broken #3a: No defenders spawn stacked (engine guarantees >= 0.447 yd without HC1 pre-snap separation).
  for (const formKey of Object.keys(FORMATIONS)) {
    const f = FORMATIONS[formKey];
    for (const covKey of Object.keys(COVERAGES)) {
      for (const pers of ["base", "nickel", "dime"]) {
        const call = { book: "shanahan", personnel: f.personnel, formation: formKey, dir: 1, motion: "none", protection: "weak", play: "drift", tag: "none", tempo: "normal" };
        const st = m.snap.buildSnap({ call, defense: neutral({ coverage: covKey, personnel: pers }), sit: SIT, seed: 1, team, lineup: m.roster.lineupFor(team, f) });
        for (let i = 0; i < st.defense.length; i++) {
          for (let j = i + 1; j < st.defense.length; j++) {
            const d = Math.hypot(st.defense[i].x - st.defense[j].x, st.defense[i].y - st.defense[j].y);
            assert.ok(d >= 0.44, `${formKey} ${covKey} ${pers}: ${st.defense[i].role}/${st.defense[j].role} only ${d.toFixed(2)} yd apart`);
          }
        }
      }
    }
  }

  // Broken #3b: Run-film body separation prevents severe teammate/OL overlap without altering yardage.
  const wzCall = m.call.normalizeCall({ book: "shanahan", personnel: "21", formation: "iPro", dir: 1, motion: "none", protection: "weak", play: "wide-zone", tempo: "normal" });
  const wzPlay = m.snap.createPlay({ call: wzCall, defense: neutral({ coverage: "cover3", personnel: "base" }), sit: SIT, seed: 3, team, lineup: m.roster.lineupFor(team, FORMATIONS.iPro) });
  m.snap.runToEnd(wzPlay);
  const film = createRunFilm(wzPlay.state, wzPlay.run);
  let severe = 0;
  for (let i = 0; i < 600 && !film.step(DT); i++) {
    m.snap.separateRunFilm(wzPlay.state, film);
    const rb = wzPlay.state.byRole.rb;
    const all = [...wzPlay.state.offense, ...wzPlay.state.defense];
    for (let a = 0; a < all.length; a++) {
      for (let b = a + 1; b < all.length; b++) {
        if ((all[a].id === rb.id && all[b].id === film.tackler) || (all[b].id === rb.id && all[a].id === film.tackler)) continue;
        if (Math.hypot(all[a].x - all[b].x, all[a].y - all[b].y) < 0.35) severe++;
      }
    }
  }
  assert.ok(film.done, "run film finished cleanly");
  assert.equal(severe, 0, `${severe} severe overlap frames in run film`);

  // Broken #13: Result card never contradicts itself on repeated calls.
  const dc = m.defenseAi.createCoordinator(m.random.createRng("b13-test"));
  const driftCall = m.call.normalizeCall({ book: "shanahan", personnel: "21", formation: "iPro", dir: 1, motion: "none", protection: "weak", play: "drift", tempo: "normal" });
  for (let i = 0; i < 3; i++) {
    const d = m.defenseAi.callDefense(dc, SIT, driftCall, m.knobs.KNOBS, { coverage: "cover3" });
    m.defenseAi.recordPlay(dc, SIT, driftCall, d, { kind: "complete", yards: 9, success: true });
  }
  const repDef = m.defenseAi.callDefense(dc, SIT, driftCall, m.knobs.KNOBS, { coverage: "cover1" });
  const repPlay = m.snap.createPlay({ call: driftCall, defense: repDef, sit: SIT, seed: 42, team, lineup: m.roster.lineupFor(team, FORMATIONS.iPro) });
  const repRes = m.snap.runToEnd(repPlay);
  const repEntry = { gained: m.snap.gainOf(repRes), td: !!repRes.td, firstDown: m.snap.gainOf(repRes) >= 10 };
  const fbGood = m.feedback.explain(repPlay, repEntry, { n: 12, yards: 8.5, success: 0.58, sack: 0, int: 0, comp: 0.7 });
  const fbBad = m.feedback.explain(repPlay, repEntry, { n: 12, yards: 2.0, success: 0.25, sack: 0.1, int: 0, comp: 0.4 });
  assert.ok(!fbGood.reasons.some((r) => /is a look Drift beats/.test(r.text)), "non-fit coverage must not claim 'is a look Drift beats'");
  assert.ok(!fbGood.reasons.some((r) => /called a coverage to take it away/.test(r.text)), "A/B grade must not contradict with 'called a coverage to take it away'");
  assert.ok(fbBad.reasons.some((r) => /takes Drift away/.test(r.text)), "D grade reports coverage took call away");
  assert.ok(fbBad.reasons.some((r) => /called a coverage to take it away/.test(r.text)), "D grade repeat bullet matches");
});

test("playtest batch 4: async grader done/pendingExplain and snappy pre-snap on long custom calls", async () => {
  const m = await modules();
  const { createPreSnap } = await load("hc/js/presnap.js");
  const { createGameEvents } = await load("qb/js/app/game-events.js");
  const { FORMATIONS } = await load("qb/js/sim/offense.js");
  const team = m.roster.createTeam();

  // Slow #1: Even an 8-token custom call stays <= 1.35 s muted (down from 11+ s) and skips duplicate relay.
  const longTokens = [
    { kind: "personnel", text: "11" },
    { kind: "formation", text: "Gun Doubles Right" },
    { kind: "motion", text: "H Orbit" },
    { kind: "protection", text: "Slide Weak" },
    { kind: "concept", text: "Boot Strong" },
    { kind: "tag", text: "Z Post 16y" },
    { kind: "tag", text: "Y Over 12y" },
    { kind: "tag", text: "H Flat" },
  ];
  const ui = { call: () => {}, relay: () => {}, said: () => {}, hide: () => {} };
  const preMuted = createPreSnap(createGameEvents(), { tokens: longTokens, sit: { down: 2, togo: 8, los: 35 }, silent: true, ui });
  let tMuted = 0;
  while (!preMuted.step(1 / 60) && tMuted < 30) tMuted += 1 / 60;
  assert.ok(preMuted.ready && tMuted <= 1.35, `8-token silent pre-snap took ${tMuted.toFixed(2)} s`);

  // Slow #2: createGrader tracks done()/progress() and pendingExplain renders immediately before all 12 replays finish.
  const call = m.call.normalizeCall({ book: "shanahan", personnel: "21", formation: "iPro", dir: 1, motion: "none", protection: "weak", play: "drift", tempo: "normal" });
  const spec = { call, defense: neutral({ coverage: "cover3", personnel: "base" }), sit: SIT, seed: 9, team, lineup: m.roster.lineupFor(team, FORMATIONS.iPro) };
  const grader = m.snap.createGrader(spec, 12);
  assert.equal(grader.done(), false);
  assert.deepEqual(grader.progress(), { done: 0, total: 12 });
  assert.equal(grader.step(), false);
  assert.equal(grader.done(), false);
  assert.deepEqual(grader.progress(), { done: 1, total: 12 });
  const play = m.snap.createPlay(spec);
  const res = m.snap.runToEnd(play);
  const entry = { gained: m.snap.gainOf(res), td: !!res.td, firstDown: m.snap.gainOf(res) >= 10 };
  const pending = m.feedback.pendingExplain(play, entry, 12);
  assert.equal(pending.pending, true);
  assert.equal(pending.letter, "…");
  assert.ok(pending.headline.text.length > 0 && pending.defense.coverage.length > 0);
  const grade = grader.result();
  assert.equal(grader.done(), true);
  assert.equal(grade.n, 12);
});

test("playtest batch 5: resolveAlignmentSwitch unlocks alignment puzzle-box cleanly and preserves legality", async () => {
  const m = await modules();
  const C = m.custom;

  // Confusing #1: 21 I-Form Under Center -> every other personnel and QB depth switches shell cleanly.
  const i21 = C.createCustomCall("shanahan", { personnel: "21", shell: "i", qb: "center" });
  for (const p of ["10", "11", "12", "13"]) {
    const sw = C.resolveAlignmentSwitch(i21, { personnel: p });
    assert.equal(sw.ok, true, `21 I-Form -> ${p} must succeed`);
    assert.equal(sw.call.personnel, p);
    assert.ok(sw.switchedShell, `21 I-Form -> ${p} switches shell`);
    assert.ok(sw.notes.length > 0, `21 I-Form -> ${p} reports what switched`);
    assert.equal(C.validateCustomCall(sw.call).ok, true, `21 I-Form -> ${p} produces valid call`);
  }
  for (const qb of ["pistol", "gun"]) {
    const sw = C.resolveAlignmentSwitch(i21, { qb });
    assert.equal(sw.ok, true, `21 I-Form -> ${qb} must succeed`);
    assert.equal(sw.call.custom.qb, qb);
    assert.equal(sw.call.personnel, "21");
    assert.equal(C.validateCustomCall(sw.call).ok, true);
  }

  // Hurry-up lock must STILL block personnel changes.
  const locked = C.resolveAlignmentSwitch(i21, { personnel: "11" }, "21");
  assert.equal(locked.ok, false);
  assert.match(locked.reason, /Hurry-up/i);

  // Orbit motion + switching QB Under Center clears Orbit motion cleanly with a note.
  const orbitCall = { ...C.createCustomCall("mcvay", { personnel: "11", shell: "doubles", qb: "gun" }), motion: "orbit", motionRole: "b2" };
  const toCenter = C.resolveAlignmentSwitch(orbitCall, { qb: "center" });
  assert.equal(toCenter.ok, true);
  assert.equal(toCenter.call.custom.qb, "center");
  assert.equal(toCenter.call.motion, "none");
  assert.ok(toCenter.notes.some((n) => /Orbit/i.test(n)));
  assert.equal(C.validateCustomCall(toCenter.call).ok, true);

  // Clicking Empty from 11 Doubles Under Center switches QB to Shotgun; clicking I-Form from 11 refuses rather than changing personnel.
  const uc11 = C.createCustomCall("mcvay", { personnel: "11", shell: "doubles", qb: "center" });
  const toEmpty = C.resolveAlignmentSwitch(uc11, { shell: "empty" });
  assert.equal(toEmpty.ok, true);
  assert.equal(toEmpty.call.custom.shell, "empty");
  assert.equal(toEmpty.call.custom.qb, "gun");
  assert.equal(C.validateCustomCall(toEmpty.call).ok, true);
  const badShell = C.resolveAlignmentSwitch(uc11, { shell: "i" });
  assert.equal(badShell.ok, false);

  // 11 Empty -> Center / Pistol switches shell to Doubles cleanly.
  const empty11 = C.createCustomCall("mcvay", { personnel: "11", shell: "empty", qb: "gun" });
  const emptyToCenter = C.resolveAlignmentSwitch(empty11, { qb: "center" });
  assert.equal(emptyToCenter.ok, true);
  assert.equal(emptyToCenter.call.custom.qb, "center");
  assert.notEqual(emptyToCenter.call.custom.shell, "empty");
  assert.equal(C.validateCustomCall(emptyToCenter.call).ok, true);

  // 11 Trey -> 10 switches shell cleanly (10 has no TE).
  const trey11 = C.createCustomCall("mcvay", { personnel: "11", shell: "trey", qb: "gun" });
  const treyTo10 = C.resolveAlignmentSwitch(trey11, { personnel: "10" });
  assert.equal(treyTo10.ok, true);
  assert.equal(treyTo10.call.personnel, "10");
  assert.equal(C.validateCustomCall(treyTo10.call).ok, true);
});

test("hc1 situations: all 30 real NFL situations boot with shared rules and authentic team themes", async () => {
  const S = await import("../hc/js/situations.js");
  assert.equal(S.SITUATIONS.length, 30);
  assert.equal(S.listSituations("two-minute").length, 10);
  assert.equal(S.listSituations("run-out").length, 10);
  assert.equal(S.listSituations("comeback").length, 10);

  for (const sit of S.SITUATIONS) {
    const hcSit = S.createHcSituation(sit.id, "shanahan");
    assert.ok(hcSit, `failed to create ${sit.id}`);
    assert.equal(hcSit.situation.id, sit.id);
    assert.ok(hcSit.theme.home && hcSit.theme.away, `theme missing on ${sit.id}`);
    assert.notEqual(hcSit.theme.homeKey, hcSit.theme.awayKey, `duplicate team keys on ${sit.id}`);
    const s = S.activeSeries(hcSit);
    assert.equal(s.quarter, sit.start.quarter);
    assert.equal(s.clock, sit.start.clock);
    assert.equal(s.us, sit.start.us);
    assert.equal(s.them, sit.start.them);
    assert.equal(s.timeouts, sit.start.timeouts);
    assert.equal(s.oppTimeouts, sit.start.oppTimeouts);
  }

  // Super Bowl neutral site vs road game
  const sb34 = S.createHcSituation("sb34-titans-one-yard-short", "shanahan");
  assert.equal(sb34.neutralSite, true);
  assert.equal(sb34.theme.homeKey, "STL");
  assert.equal(sb34.theme.awayKey, "TEN");

  const balDen = S.createHcSituation("2012-div-ravens-mile-high-miracle", "shanahan");
  assert.equal(balDen.road, true);
  assert.equal(balDen.neutralSite, false);
  assert.equal(balDen.theme.homeKey, "DEN");
  assert.equal(balDen.theme.awayKey, "BAL");
});

test("hc1 situations: clock actions, kick/spike runoffs, trailing kneel guard, live 2-pt snap, onside & final whistle", async () => {
  const m = await modules();
  const S = await import("../hc/js/situations.js");

  // 1. Stopped-clock timeout wording + duplicate dead-ball block
  const vikes = S.createHcSituation("2018-wk2-vikings-td-plus-two", "mcvay");
  const to1 = S.executeTimeout(vikes);
  assert.equal(to1.ok, true);
  assert.equal(to1.wasRunning, false);
  assert.match(to1.note, /clock was already stopped/i);
  assert.equal(S.activeSeries(vikes).timeouts, 1);
  const to2 = S.executeTimeout(vikes);
  assert.equal(to2.ok, false);

  // 2. Trailing kneel blocked; tied/ahead kneel allowed + defense timeout check
  const sb34 = S.createHcSituation("sb34-titans-one-yard-short", "shanahan");
  const badKneel = S.executeKneel(sb34);
  assert.equal(badKneel.ok, false);
  assert.equal(badKneel.blocked, "trailing");
  assert.match(badKneel.reason, /when ahead/i);

  const pats = S.createHcSituation("2003-div-patriots-138-edge", "shanahan");
  const kn = S.executeKneel(pats);
  assert.equal(kn.ok, true);
  assert.equal(kn.knelt, true);
  assert.equal(kn.defTimeout, true, "trailing TEN with 1 TO calls timeout after kneel");
  assert.equal(S.activeSeries(pats).oppTimeouts, 0);
  assert.equal(S.hcSituationActions(pats).canKneelOut, false);

  // 3. Spike before 2:00 stops at 2MW without spiking; spike at 0:06 expires clock
  const afc = S.createHcSituation("2025-afccg-patriots-211-1to", "shanahan");
  const afcS = S.activeSeries(afc);
  afcS.running = true;
  afcS.clockStart = "running";
  afcS.clock = 125;
  afcS.twoMinute = false;
  const sp2mw = S.executeSpike(afc);
  assert.equal(sp2mw.ok, true);
  assert.equal(sp2mw.beforeSnap, "twoMinute");
  assert.equal(sp2mw.spiked, false);
  assert.equal(afcS.clock, 120);
  assert.equal(afcS.down, 1, "down preserved on pre-snap 2MW");

  afcS.running = true;
  afcS.clockStart = "running";
  afcS.clock = 6;
  const spExp = S.executeSpike(afc);
  assert.equal(spExp.ok, true);
  assert.equal(spExp.beforeSnap, "expired");
  assert.equal(spExp.over, true);

  // 4. Kick runoff on running clock (0:06 expires without kicking; 2:05 hits 2MW; OWN 48 out of 68-yd range; OWN 49 legal)
  const bears = S.createHcSituation("2025-div-bears-tying-td", "johnson");
  const bS = S.activeSeries(bears);
  bS.los = 48;
  assert.equal(S.hcSituationActions(bears).fg, false);
  assert.equal(S.executeKick(bears, "fg").ok, false);
  bS.los = 49;
  assert.equal(S.hcSituationActions(bears).fg, true);
  bS.los = 70;
  bS.running = true;
  bS.clockStart = "running";
  bS.clock = 125;
  bS.twoMinute = false;
  const fg2mw = S.executeKick(bears, "fg");
  assert.equal(fg2mw.ok, true);
  assert.equal(fg2mw.beforeSnap, "twoMinute");
  assert.equal(fg2mw.kicked, false);
  assert.equal(bS.down, 1);

  bS.running = true;
  bS.clockStart = "running";
  bS.clock = 6;
  const fgExp = S.executeKick(bears, "fg");
  assert.equal(fgExp.ok, true);
  assert.equal(fgExp.beforeSnap, "expired");
  assert.equal(fgExp.kicked, false);
  assert.equal(fgExp.over, true);

  // Stopped-clock FG executes immediately on 1st down (13 Seconds spot)
  const kc = S.createHcSituation("2021-div-chiefs-13-seconds-fg", "reid");
  const kcS = S.activeSeries(kc);
  kcS.los = 69;
  kcS.clock = 3;
  kcS.running = false;
  const kcFg = S.executeKick(kc, "fg");
  assert.equal(kcFg.ok, true);
  assert.equal(kcFg.kicked, true);
  assert.equal(kcFg.kind, "fg");

  // 5. Comeback: TD -> Try choice -> live 2-point snap via HC1 createPlay -> onside kick -> opponent possession -> final whistle
  const colts = S.createHcSituation("2003-mnf-colts-down-21-bucs", "shanahan");
  const cS = S.activeSeries(colts);
  S.applySituationPlay(colts, { kind: "complete", yards: 12, td: true, t: 4 });
  assert.ok(cS.pendingTry, "TD in comeback opens pendingTry");
  assert.equal(cS.us, 20);
  assert.equal(S.beginTwoPtTry(colts), true);
  const twoSit = S.snapSituationOf(colts);
  assert.equal(twoSit.los, 98);
  assert.equal(twoSit.togo, 2);
  assert.equal(twoSit.isTwoPt, true);
  assert.equal(S.hcSituationActions(colts).pendingTry, false, "pendingTry gated off during live 2-pt snap");
  const team = m.roster.createTeam();
  const twoCall = m.call.normalizeCall({ book: "shanahan", personnel: "11", formation: "gunTrey", dir: 1, motion: "none", protection: "weak", play: "stick", tempo: "normal" });
  const twoPlay = m.snap.createPlay({ call: twoCall, defense: neutral({ coverage: "cover1", personnel: "nickel" }), sit: twoSit, seed: "hc1:2pt:test", team, lineup: m.roster.lineupFor(team, m.install.FORMATIONS.gunTrey) });
  const twoRes = m.snap.runToEnd(twoPlay);
  const clockBeforeTwo = cS.clock;
  const tryOut = S.resolveTwoPtSnap(colts, twoRes);
  assert.ok(tryOut && tryOut.kind === "two");
  assert.equal(colts.pendingTwoPt, false);
  assert.equal(cS.clock, clockBeforeTwo, "2-pt try is untimed");
  assert.equal(S.hcSituationActions(colts).canOnside, true);

  // Declared onside kick advances game cleanly to next possession or final whistle
  const step = S.advanceSituationPossession(colts, { onside: true });
  assert.ok(["onsideRecovered", "nextPossession", "final"].includes(step.kind));
  assert.ok(step.kickoff && step.kickoff.kind === "onside");

  // 6. Q2 score_half badge never says "Overtime Forced"
  const gbHalf = S.createHcSituation("2016-wc-packers-q2-halftime-td", "mccarthy");
  const gbS = S.activeSeries(gbHalf);
  gbS.los = 75;
  gbS.clock = 3;
  gbS.running = false;
  S.executeKick(gbHalf, "fg");
  gbS.clock = 0;
  gbS.us = gbHalf.sitGame.startUs + 3;
  gbS.points = 3;
  gbS.over = { kind: "fg", points: 3, oppSpot: 35, note: "FG good." };
  const halfStep = S.advanceSituationPossession(gbHalf, { onside: false });
  assert.equal(halfStep.kind, "final");
  const halfVerdict = S.situationVerdict(gbHalf);
  assert.equal(halfVerdict.badgeText, "Short of Target");
  assert.notEqual(halfVerdict.badgeText, "Overtime Forced");
});

test("hc1 situations: football-authentic opening scripts, situation-only defense AI, short top-bar titles, and Daily isolation", async () => {
  const m = await modules();
  const S = await import("../hc/js/situations.js");
  const { sectionFor, quickCalls } = await import("../hc/js/sheet.js");
  const { createCoordinator, matchPersonnel, expectRun, situationDefenseRegime, situationAnswerLabel } = await import("../hc/js/defense-ai.js");
  const { createRng } = await import("../qb/js/sim/rng.js");

  // 1. Chiefs 13 Seconds across all 5 playbooks: Gun 11 pass opener, no draws/screens/21-under-center, Dime Prevent (~2-4% run)
  for (const book of m.install.PLAYBOOK_ORDER) {
    const kc = S.createHcSituation("2021-div-chiefs-13-seconds-fg", book);
    const s = S.snapSituationOf(kc);
    const sec = sectionFor(S.activeSeries(kc), 0, s);
    assert.equal(sec, "twoMinute");
    const q = quickCalls(m.install.installFor(book), sec, s);
    assert.equal(q.length, 5);
    for (const card of q) {
      assert.equal(card.call.personnel, "11", `${book} 13s quick card must use 11 personnel`);
      assert.equal(m.install.FORMATIONS[card.call.formation].qb, "gun", `${book} 13s quick card must be Shotgun`);
      assert.equal(card.call.tempo, "hurry", `${book} 13s quick card must be hurry-up`);
      assert.notEqual(card.kind, "run", `${book} 13s quick row must not include runs/draws`);
      assert.notEqual(card.kind, "screen", `${book} 13s quick row must not include screens`);
    }
    const dc = createCoordinator(createRng("13s-def"));
    const defPers = matchPersonnel(dc, s, q[0].call.personnel);
    const pRun = expectRun(dc, s, { personnel: q[0].call.personnel, formation: q[0].call.formation });
    assert.equal(defPers, "dime");
    assert.equal(situationAnswerLabel(defPers, s), "Dime Prevent");
    assert.ok(pRun <= 0.05, `${book} 13s pRun expected <= 0.05, got ${pRun}`);
    // Even if offense lines up in 21 personnel with 13 seconds left, defense stays in Dime Prevent!
    assert.equal(matchPersonnel(dc, s, "21"), "dime");
  }

  // 2. Four-minute Run-Out (2022 Bills): downhill run opener, Milk tempo, Base 4-3 heavy run read
  const bills = S.createHcSituation("2022-wc-bills-zero-def-to", "shanahan");
  const bs = S.snapSituationOf(bills);
  const bSec = sectionFor(S.activeSeries(bills), 0, bs);
  assert.equal(bSec, "fourMinute");
  const bq = quickCalls(m.install.installFor("shanahan"), bSec, bs);
  assert.equal(bq[0].kind, "run");
  assert.equal(bq[0].call.tempo, "milk");
  const bDc = createCoordinator(createRng("4min-def"));
  assert.equal(matchPersonnel(bDc, bs, bq[0].call.personnel), "base");
  assert.ok(expectRun(bDc, bs, { personnel: bq[0].call.personnel, formation: bq[0].call.formation }) >= 0.8);

  // 3. Comeback (Colts Down 21 & SB LI Down 19): Gun 11 pass opener, comeback section, pass-leaning defense
  for (const id of ["2003-mnf-colts-down-21-bucs", "sb51-patriots-down-19-falcons"]) {
    const cb = S.createHcSituation(id, "shanahan");
    const cs = S.snapSituationOf(cb);
    const cSec = sectionFor(S.activeSeries(cb), 0, cs);
    assert.equal(cSec, "comeback");
    const cq = quickCalls(m.install.installFor("shanahan"), cSec, cs);
    assert.equal(cq[0].call.personnel, "11");
    assert.equal(m.install.FORMATIONS[cq[0].call.formation].qb, "gun");
    const cDc = createCoordinator(createRng("cb-def"));
    assert.notEqual(matchPersonnel(cDc, cs, cq[0].call.personnel), "base");
    assert.ok(expectRun(cDc, cs, { personnel: cq[0].call.personnel, formation: cq[0].call.formation }) <= 0.28);
  }

  // 4. All 30 short top-bar titles stay concise and never duplicate round names
  for (const sit of S.SITUATIONS) {
    const short = S.shortSituationTitle(sit);
    assert.ok(short.length > 0 && short.length <= 46, `short title too long (${short.length}): ${short}`);
    assert.equal(/AFC Divisional|NFC Divisional|Super Bowl/i.test(short), false, `redundant prefix in: ${short}`);
  }

  // 5. Daily 4-drive game isolation: without situationMode, regime is null and defense AI is untouched
  const dailySit = { down: 1, togo: 10, los: 25, ballX: 26.65, quarter: 4, clock: 13, margin: -3, timeouts: 3, oppTimeouts: 1 };
  assert.equal(situationDefenseRegime(dailySit), null);
  const dDc = createCoordinator(createRng("daily-iso"));
  assert.equal(matchPersonnel(dDc, dailySit, "21"), "base", "Normal Daily game untouched when situationMode is absent");
});

test("hc1 situations playtest fixes: binary 2-pt grading, tryChoice on all 30, 4th-down AI & scripts, no play-clock copy, tied-win kneel block", async () => {
  const m = await modules();
  const S = await import("../hc/js/situations.js");
  const { sectionFor, quickCalls } = await import("../hc/js/sheet.js");
  const { createCoordinator, matchPersonnel, expectRun, situationAnswerNote } = await import("../hc/js/defense-ai.js");
  const { createRng } = await import("../qb/js/sim/rng.js");

  // Broken #1: Stopped-clock timeout tells the truth outside hurry-up (nothing locked) and keeps unlock copy inside hurry-up
  const vikes = S.createHcSituation("2018-wk2-vikings-td-plus-two", "mcvay");
  const toStoppedUnlocked = S.executeTimeout(vikes, { hurryLocked: false });
  assert.equal(toStoppedUnlocked.ok, true);
  assert.equal(/play clock|reset to 25|Chalkboard|unlocked/i.test(toStoppedUnlocked.note), false, `unexpected unlock/play-clock copy: ${toStoppedUnlocked.note}`);
  assert.match(toStoppedUnlocked.note, /nothing was locked/i);

  const vikesHurry = S.createHcSituation("2018-wk2-vikings-td-plus-two", "mcvay");
  const toStoppedHurry = S.executeTimeout(vikesHurry, { hurryLocked: true });
  assert.equal(toStoppedHurry.ok, true);
  assert.equal(/play clock|reset to 25/i.test(toStoppedHurry.note), false);
  assert.match(toStoppedHurry.note, /Hurry-up personnel.*Chalkboard/i);

  // Broken #3: 2-pt Try grades strictly as converted (>= 2 yd / TD) or failed, never 0.8-yd 1st-down bar
  const twoSit = { down: 1, togo: 2, los: 98, isTwoPt: true };
  assert.equal(m.snap.needFor(twoSit), 2);
  assert.equal(m.snap.isSuccess({ kind: "run", yards: 1, td: false }, twoSit), false, "1-yd 2-pt run is a failure");
  assert.equal(m.snap.isSuccess({ kind: "complete", yards: 1.5, td: false }, twoSit), false, "1.5-yd 2-pt pass is a failure");
  assert.equal(m.snap.isSuccess({ kind: "run", yards: 2, td: false }, twoSit), true, "2-yd 2-pt run converts");
  assert.equal(m.snap.isSuccess({ kind: "complete", yards: 2, td: true }, twoSit), true, "TD 2-pt pass converts");

  // Broken #5: Every one of the 30 situations enables tryChoice so the coach chooses 1 or 2 after every TD
  for (const sit of S.SITUATIONS) {
    const hc = S.createHcSituation(sit.id, "shanahan");
    assert.equal(hc.situation.goal.tryChoice, true, `${sit.id} must have tryChoice enabled`);
    assert.equal(S.activeSeries(hc).tryChoice, true, `${sit.id} initial series must have tryChoice`);
  }

  // Broken #6: 4th & 13 in Four-Minute predicts pass (Nickel/Dime, <= 25% run) and stays Milk tempo; 4th & Goal in Two-Minute stays Gun-11 Hurry
  const bills = S.createHcSituation("2022-wc-bills-zero-def-to", "shanahan");
  const bs = S.activeSeries(bills);
  bs.down = 4;
  bs.togo = 13;
  bs.los = 54;
  bs.clock = 77;
  const bSit = S.snapSituationOf(bills);
  const bDc = createCoordinator(createRng("bills-4th13"));
  assert.notEqual(matchPersonnel(bDc, bSit, "11"), "base");
  assert.ok(expectRun(bDc, bSit, { personnel: "11", formation: "gunDoubles" }) <= 0.25);
  const b4q = quickCalls(m.install.installFor("shanahan"), sectionFor(bs, 4, bSit), bSit);
  assert.equal(b4q[0].call.tempo, "milk");
  assert.notEqual(b4q[0].kind, "run", "4th & 13 four-minute opener should be a pass chain-mover");

  const bears = S.createHcSituation("2025-div-bears-tying-td", "shanahan");
  const brs = S.activeSeries(bears);
  brs.down = 4;
  brs.togo = 4;
  brs.los = 96;
  brs.clock = 18;
  const brSit = S.snapSituationOf(bears);
  const brQ = quickCalls(m.install.installFor("shanahan"), sectionFor(brs, 5, brSit), brSit);
  assert.equal(brQ[0].call.tempo, "hurry");
  assert.equal(brQ[0].call.personnel, "11");
  assert.equal(m.install.FORMATIONS[brQ[0].call.formation].qb, "gun");

  // Confusing #2 & #9: Colts 4:54 & Titans 4:34 open Hurry-up; red-zone scout note; Johnson 13s non-PA opener; McVay no 13-leak-shot in 11 pers
  for (const id of ["2003-mnf-colts-down-21-bucs", "2023-mnf-titans-down-14-dolphins"]) {
    const hc = S.createHcSituation(id, "shanahan");
    const s = S.snapSituationOf(hc);
    const q = quickCalls(m.install.installFor("shanahan"), sectionFor(S.activeSeries(hc), 0, s), s);
    assert.equal(q[0].call.tempo, "hurry", `${id} should open in Hurry-up`);
  }
  const coltsSit = S.snapSituationOf(S.createHcSituation("2003-mnf-colts-down-21-bucs", "shanahan"));
  const coltsNote = situationAnswerNote("nickel", 0.12, coltsSit);
  assert.match(coltsNote, /Red-zone/i);
  assert.equal(/keep explosives in front/i.test(coltsNote), false);

  const kcJohn = S.createHcSituation("2021-div-chiefs-13-seconds-fg", "johnson");
  const kcJSit = S.snapSituationOf(kcJohn);
  const kcJQ = quickCalls(m.install.installFor("johnson"), sectionFor(S.activeSeries(kcJohn), 0, kcJSit), kcJSit);
  assert.notEqual(kcJQ[0].call.play, "long-fake-dig", "Johnson 13s should not open on slow Long-Fake Dig PA");

  const kcMcvay = S.createHcSituation("2021-div-chiefs-13-seconds-fg", "mcvay");
  const kcMSit = S.snapSituationOf(kcMcvay);
  const kcMQ = quickCalls(m.install.installFor("mcvay"), sectionFor(S.activeSeries(kcMcvay), 0, kcMSit), kcMSit);
  assert.equal(kcMQ.some((c) => c.call.play === "13-leak-shot"), false, "McVay Gun-11 script should not include 13 Leak Shot");

  // Confusing #5: Leading victory-formation kneel-out records "Knelt out the clock."
  const billsKneel = S.createHcSituation("2022-wc-bills-zero-def-to", "shanahan");
  const bkS = S.activeSeries(billsKneel);
  bkS.clock = 25;
  bkS.running = true;
  bkS.clockStart = "running";
  bkS.twoMinute = true;
  const knEnd = S.executeKneel(billsKneel);
  assert.equal(knEnd.over, true);
  assert.equal(bkS.over.note, "Knelt out the clock.");

  // Confusing #6: Kneel hidden and blocked when tied on goal.kind === "win" drills (sb36 / sb38)
  const sb36 = S.createHcSituation("sb36-patriots-no-timeouts-fg", "shanahan");
  assert.equal(S.hcSituationActions(sb36).kneel, false);
  const tiedKneel = S.executeKneel(sb36);
  assert.equal(tiedKneel.ok, false);
  assert.equal(tiedKneel.blocked, "tied");
});

test("picture fixes: drawn separation keeps bodies apart without moving simulation state", async () => {
  if (!globalThis.location) globalThis.location = { search: "" };
  const m = await modules();
  const pic = await load("hc/js/picture.js");
  const { FORMATIONS } = m.offense;
  const team = m.roster.createTeam();

  // 1. Pre-snap: stacked LBs & crossing motion separate while under-center QB/C stays intact
  //    and underlying state coordinates are restored bit-for-bit after draw.
  const sep = pic.createDrawnSeparator();
  const state = {
    phase: "presnap",
    los: 30,
    ballX: 26.67,
    byId: {},
    motion: { id: "Z", done: false },
    offense: [
      { id: "C", side: "O", pos: "OL", label: "C", x: 26.67, y: 30.0 },
      { id: "QB", side: "O", pos: "QB", role: "qb", label: "QB", x: 26.67, y: 29.5 },
      { id: "Z", side: "O", pos: "WR", role: "f1", label: "Z", x: 26.67, y: 29.52 },
    ],
    defense: [
      { id: "MIKE", side: "D", pos: "LB", x: 26.67, y: 34.0 },
      { id: "SAM", side: "D", pos: "LB", x: 26.69, y: 34.0 },
    ],
  };
  const snapBefore = JSON.stringify(state);
  let drawn = null;
  for (let i = 0; i < 6; i++) {
    const restore = sep.apply(state, { figScale: 1.25, dt: 1 / 60 });
    try {
      drawn = {
        offense: state.offense.map((p) => ({ id: p.id, x: p.x, y: p.y })),
        defense: state.defense.map((p) => ({ id: p.id, x: p.x, y: p.y })),
      };
    } finally {
      restore();
    }
    assert.equal(JSON.stringify(state), snapBefore, "simulation coordinates must be untouched after draw");
  }
  const byId = (arr, id) => arr.find((p) => p.id === id);
  const dLB = Math.hypot(byId(drawn.defense, "MIKE").x - byId(drawn.defense, "SAM").x, byId(drawn.defense, "MIKE").y - byId(drawn.defense, "SAM").y);
  assert.ok(dLB >= 0.72, `stacked pre-snap LBs should separate visually, got ${dLB.toFixed(3)} yd`);
  const dQBC = Math.hypot(byId(drawn.offense, "QB").x - byId(drawn.offense, "C").x, byId(drawn.offense, "QB").y - byId(drawn.offense, "C").y);
  assert.ok(Math.abs(dQBC - 0.5) < 0.02, `under-center QB/C must stay together, got ${dQBC.toFixed(3)} yd`);
  const dZQB = Math.hypot(byId(drawn.offense, "Z").x - byId(drawn.offense, "QB").x, byId(drawn.offense, "Z").y - byId(drawn.offense, "QB").y);
  assert.ok(dZQB >= 0.65, `motion receiver must clear QB, got ${dZQB.toFixed(3)} yd`);
  assert.equal(byId(drawn.offense, "C").x, 26.67, "stationary center must not be shoved by motion man");

  // 2. Full live play bit-for-bit invariance: running sep.apply/restore every frame produces identical outcome.
  const call = m.call.normalizeCall({ book: "shanahan", personnel: "21", formation: "iPro", dir: 1, motion: "across", protection: "weak", play: "drift", tempo: "normal" });
  const spec = { call, defense: neutral({ coverage: "cover3", personnel: "base" }), sit: SIT, seed: 11, team, lineup: m.roster.lineupFor(team, FORMATIONS.iPro) };
  const refPlay = m.snap.createPlay(spec);
  const sepPlay = m.snap.createPlay(spec);
  const liveSep = pic.createDrawnSeparator();
  let minDrawnLive = Infinity;
  let steps = 0;
  while (!refPlay.result && steps < 900) {
    refPlay.tick();
    sepPlay.tick();
    const restore = liveSep.apply(sepPlay.state, { figScale: 1.25, dt: 1 / 60 });
    try {
      if (sepPlay.state.phase === "live") {
        const all = [...sepPlay.state.offense, ...sepPlay.state.defense].filter((p) => !(p.down > 0) || p.block);
        for (let i = 0; i < all.length; i++) {
          for (let j = i + 1; j < all.length; j++) {
            const d = Math.hypot(all[i].x - all[j].x, all[i].y - all[j].y);
            if (d < minDrawnLive) minDrawnLive = d;
          }
        }
      }
    } finally {
      restore();
    }
    steps += 1;
  }
  assert.equal(sepPlay.state.phase, refPlay.state.phase);
  assert.equal(m.snap.gainOf(sepPlay.state.result), m.snap.gainOf(refPlay.state.result));
  assert.deepEqual(
    sepPlay.state.offense.map((p) => [p.id, p.x, p.y]),
    refPlay.state.offense.map((p) => [p.id, p.x, p.y]),
    "live simulation offense coordinates must stay bit-for-bit identical"
  );
  assert.ok(minDrawnLive >= 0.55, `live drawn minimum distance should clear bodies, got ${minDrawnLive.toFixed(3)} yd`);
});

test("picture fixes: displayReadMap, backfield label placement, result framing, and 3D run-film separation", async () => {
  if (!globalThis.location) globalThis.location = { search: "" };
  const m = await modules();
  const pic = await load("hc/js/picture.js");
  const diag = await load("hc/js/diagram.js");
  const { FORMATIONS } = m.offense;
  const team = m.roster.createTeam();

  // 1. Custom PA Drift with check protection unlocks `4 RB` matching Draw Up Column 3.
  const basePaDrift = m.call.normalizeCall({ book: "shanahan", personnel: "21", formation: "iPro", dir: 1, motion: "none", protection: "check", play: "drift", tempo: "normal" });
  const customPaDrift = m.custom.createCustomCall("shanahan", basePaDrift);
  const customPlay = m.snap.createPlay({
    call: customPaDrift,
    defense: neutral({ coverage: "cover3", personnel: "base" }),
    sit: SIT,
    seed: 5,
    team,
    lineup: m.roster.lineupFor(team, m.custom.customFormDef(customPaDrift)),
  });
  const customReads = pic.displayReadMap(customPlay.state, customPaDrift);
  const rb = customPlay.state.offense.find((p) => p.role === "rb");
  assert.equal(customReads.get(rb.id), 4, "custom PA Drift must give RB read badge 4 matching Column 3");

  // 2. Named Play Sheet concept (Dagger-Stick) must NOT invent extra read numbers on Z/H.
  const namedDagger = m.call.normalizeCall({ book: "mcvay", personnel: "11", formation: "aceTwins", dir: 1, motion: "zip", protection: "half", play: "daggerStick", tempo: "normal" });
  const namedPlay = m.snap.createPlay({
    call: namedDagger,
    defense: neutral({ coverage: "cover3", personnel: "nickel" }),
    sit: SIT,
    seed: 5,
    team,
    lineup: m.roster.lineupFor(team, FORMATIONS.aceTwins),
  });
  const namedReads = pic.displayReadMap(namedPlay.state, namedDagger);
  assert.equal(namedReads.size, 3, `named Dagger-Stick should keep its 3 progression reads, got ${namedReads.size}`);

  // 3. Backfield label placement keeps RB/F beside their body (never pushed 10 yd downfield) and clear of blockers.
  const rbBox = diag.placeLabelBox({
    p: { id: "RB", pos: "RB", role: "rb" },
    w: 52,
    h: 20,
    head: { x: 640, y: 452 },
    mid: { x: 640, y: 472 },
    feet: { x: 640, y: 492 },
    placed: [{ x0: 610, y0: 400, x1: 670, y1: 440 }],
    bodies: [
      { id: "C", pos: "OL", x0: 580, y0: 350, x1: 700, y1: 392 },
      { id: "QB", pos: "QB", x0: 626, y0: 408, x1: 654, y1: 452 },
      { id: "RB", pos: "RB", x0: 626, y0: 452, x1: 654, y1: 492 },
    ],
    bounds: { x0: 10, x1: 1270, y0: 10, y1: 710 },
    preferSide: 1,
    backfield: true,
  });
  assert.ok(Math.hypot(rbBox.cx - 640, rbBox.y + 10 - 472) <= 95, `backfield label must stay near player, got (${rbBox.cx}, ${rbBox.y})`);
  assert.equal(diag.isBackfieldBehindLine({ los: 30, ballX: 26.67 }, { x: 26.67, y: 23.0, pos: "RB" }), true);
  assert.equal(diag.isBackfieldBehindLine({ los: 30, ballX: 26.67 }, { x: 8.0, y: 29.0, pos: "WR" }), false);

  // 4. Result framing includes all 11 defenders and lifts goal above bottom result card.
  const deadState = {
    los: 30,
    ballX: 26.67,
    offense: [{ id: "QB", pos: "QB", x: 26.67, y: 24 }, { id: "X", pos: "WR", x: 10, y: 44 }],
    defense: [
      { id: "CB1", pos: "CB", x: 6, y: 46 },
      { id: "CB2", pos: "CB", x: 47, y: 46 },
      { id: "FS", pos: "S", x: 26.67, y: 54 },
      { id: "DT", pos: "DL", x: 25, y: 27 },
    ],
    ball: { x: 10, y: 44 },
  };
  const pts = pic.deadPoints(deadState);
  assert.ok(pts.some(([x, y]) => Math.abs(x - 47) < 3 && y === 46), "deadPoints must include wide defenders");
  const goal = pic.fitResultGoal(
    { mode: "tv" },
    deadState,
    1280 / 720,
    { left: 0.045, right: 0.955, top: 0.12, bottom: 0.61, rawTop: 0.08 },
    1.25,
    true
  );
  assert.equal(goal.ok, true, "fitResultGoal must fit all 11 defenders + active offense strictly above .hc-result");

  // 5. 3D run-film separation is not skipped in gameday mode.
  const mainSrc = fs.readFileSync(path.join(ROOT, "hc", "js", "main.js"), "utf8");
  assert.ok(!/name\s*!==\s*["']gameday["'][\s\S]{0,60}separateRunFilm/.test(mainSrc), "separateRunFilm must run in 3D gameday as well as Classic 2D");
});

test("playtest batch 7: ~0.6 s post-motion snap and defenders on landmarks across huddle, hurry-up and Milk it", async () => {
  const m = await modules();
  const { COVERAGES } = await load("qb/js/sim/defense.js");
  const { FORMATIONS, motionAllowed } = await load("qb/js/sim/offense.js");
  const team = m.roster.createTeam();

  // Engine now handles pre-snap spacing, realignment, tellAtSpawn and man-follower integration; ensure workarounds stay removed.
  const snapSrc = fs.readFileSync(path.join(ROOT, "hc", "js", "snap.js"), "utf8");
  assert.ok(!snapSrc.includes("separatePreSnapDefense"), "separatePreSnapDefense workaround must stay removed");
  assert.ok(!snapSrc.includes("fSave"), "fSave follower workaround must stay removed");
  assert.ok(!snapSrc.includes("predictPostMotionSpots"), "HC1 local realign copy must stay removed");
  assert.ok(snapSrc.includes("tellAtSpawn: true"), "buildSnap must pass tellAtSpawn: true to createSnap");

  const coverages = ["cover3", "cover1", "cover0", "cover2", "simPressure"];
  const tempos = ["normal", "hurry", "milk"];
  const motions = ["across", "shift", "orbit", "return", "jet"];

  let gunDoublesAcrossC0Settled = false;

  for (const tempo of tempos) {
    for (const motion of motions) {
      for (const formKey of Object.keys(FORMATIONS)) {
        if (!motionAllowed(formKey, motion)) continue;
        const f = FORMATIONS[formKey];
        const playId = f.personnel === "11" ? "dagger-stick" : "drift";
        const defPers = f.personnel === "11" ? "nickel" : f.personnel === "10" ? "dime" : "base";
        const call = m.call.normalizeCall({ book: "shanahan", personnel: f.personnel, formation: formKey, dir: 1, motion, protection: "weak", play: playId, tempo });
        if (call.motion !== motion) continue;
        for (const cov of coverages) {
          const play = m.snap.createPlay({ call, defense: neutral({ coverage: cov, personnel: defPers }), sit: SIT, seed: 3, team, lineup: m.roster.lineupFor(team, f) });
          const s = play.state;
          let endT = null;
          let snapped = false;
          let sawRealign = false;
          for (let i = 0; i < 800; i++) {
            if (s.realign && s.realign.active) sawRealign = true;
            if (s.motion && s.motion.done && endT === null) endT = s.t;
            const prevPhase = s.phase;
            const prevT = s.t;
            const prevClock = s.playClock;
            play.tick();
            assert.notEqual(s.result && s.result.kind, "delay", `${tempo}/${motion}/${formKey}/${cov} delayed`);
            if (prevPhase === "presnap" && s.phase === "live") {
              snapped = true;
              if (tempo === "normal" && motion === "across" && formKey === "gunDoubles" && cov === "cover0" && sawRealign) {
                gunDoublesAcrossC0Settled = true;
              }
              if (motion !== "jet") {
                const pause = prevT - endT;
                const [lo, hi] = motion === "shift" ? [0.99, 1.1] : [0.58, 0.85];
                assert.ok(pause >= lo && pause <= hi, `${tempo}/${motion}/${formKey}/${cov}: pause ${pause.toFixed(2)} s outside ${motion === "shift" ? "~1.0 s" : "~0.6 s"} band`);
              }
              if (tempo === "milk") {
                assert.ok(prevClock <= 4.05, `${tempo}/${motion}/${formKey}/${cov}: Milk it snapped at clock ${prevClock.toFixed(2)} > 4.0`);
              }
              for (const d of s.defense) {
                if (motion === "jet" && s.motion && d.id === s.motion.followerId) continue;
                const blitzer = d.ai.assign.t === "rush" && d.pos !== "DL" && d.pos !== "EDGE";
                let k = s.tell || 0;
                if (blitzer) k = Math.min(1, k * 1.25);
                if (COVERAGES[s.coverageKey]?.fake && !blitzer && d.y - s.los < 3) k = 0;
                const off = Math.hypot(d.x - (d.show.x + (d.truePre.x - d.show.x) * k), d.y - (d.show.y + (d.truePre.y - d.show.y) * k));
                assert.ok(off <= 0.35, `${tempo}/${motion}/${formKey}/${cov}: ${d.role} off landmark by ${off.toFixed(2)} yd at snap`);
              }
              break;
            }
          }
          assert.ok(snapped, `${tempo}/${motion}/${formKey}/${cov} never snapped`);
        }
      }
    }
  }
  assert.ok(gunDoublesAcrossC0Settled, "normal/across/gunDoubles/cover0 must exercise continuous engine realignment and reach the live snap without deadlocking");
});

test("dead-ball separator keeps tackle piles and defender tags spaced through the whistle", async () => {
  if (!globalThis.location) globalThis.location = { search: "" };
  const m = await modules();
  const pic = await load("hc/js/picture.js");
  const overlay = await load("qb/js/gameday/overlay.js");
  const { FORMATIONS } = m.offense;
  const team = m.roster.createTeam();

  const SHORT = { LE: "DE", RE: "DE", LDT: "DT", RDT: "DT", LCB: "CB", RCB: "CB", NB: "NB", FS: "FS", SS: "SS", MIKE: "M", WILL: "W", SAM: "S", DIME: "DB" };
  const projectHead = (pose, W, H, x, y, z) => {
    const fx = pose.lx - pose.x;
    const fy = pose.ly - pose.y;
    const fz = pose.lz - pose.z;
    const fl = Math.hypot(fx, fy, fz) || 1;
    const F = [fx / fl, fy / fl, fz / fl];
    const rl = Math.hypot(F[0], F[1]) || 1;
    const R = [F[1] / rl, -F[0] / rl, 0];
    const U = [R[1] * F[2] - R[2] * F[1], R[2] * F[0] - R[0] * F[2], R[0] * F[1] - R[1] * F[0]];
    const tanHalf = Math.tan(((pose.fov || 42) * Math.PI) / 360);
    const dx = x - pose.x;
    const dy = y - pose.y;
    const dz = z - pose.z;
    const depth = dx * F[0] + dy * F[1] + dz * F[2];
    if (depth < 0.4) return null;
    const cx = dx * R[0] + dy * R[1] + dz * R[2];
    const cy = dx * U[0] + dy * U[1] + dz * U[2];
    return { x: (0.5 + cx / (2 * depth * tanHalf * (W / H))) * W, y: (0.5 - cy / (2 * depth * tanHalf)) * H };
  };

  // 1. Dense tackle pile with knocked-down bodies and DE + DB tags on the same screen row.
  const pile = {
    phase: "dead",
    los: 25,
    ballX: 26.67,
    carrier: "o_RB",
    byId: {},
    ball: { x: 26.8, y: 27.1 },
    offense: [
      { id: "o_QB", side: "O", pos: "QB", role: "qb", x: 26.67, y: 20.5, down: 0 },
      { id: "o_RB", side: "O", pos: "RB", role: "rb", x: 26.8, y: 27.1, down: 1 },
      { id: "o_LT", side: "O", pos: "OL", role: "lt", x: 26.6, y: 26.95, down: 0 },
    ],
    defense: [
      { id: "d_LE", side: "D", pos: "EDGE", role: "LE", x: 26.75, y: 27.15, down: 1 },
      { id: "d_DIME", side: "D", pos: "CB", role: "DIME", x: 27.15, y: 27.18, down: 0 },
      { id: "d_LDT", side: "D", pos: "DL", role: "LDT", x: 26.45, y: 27.08, down: 0 },
    ],
  };
  for (const p of [...pile.offense, ...pile.defense]) pile.byId[p.id] = p;
  const W = 1440;
  const H = 900;
  const safe = { left: 40 / W, right: 1 - 40 / W, top: 0.1, rawTop: 0.1, bottom: 0.68 };
  const goal = pic.fitResultGoal({ mode: "tv" }, pile, W / H, safe, 1.25, true);
  const rawSnap = JSON.stringify([...pile.offense, ...pile.defense].map((p) => [p.id, p.x, p.y]));

  const sep = pic.createDrawnSeparator();
  let drawn1 = null;
  const r1 = sep.apply(pile, { figScale: 1.25, dt: 1 / 60, pose: goal, W, H, on3d: true });
  try {
    drawn1 = [...pile.offense, ...pile.defense].map((p) => ({ id: p.id, side: p.side, role: p.role, x: p.x, y: p.y }));
  } finally {
    r1();
  }
  assert.equal(JSON.stringify([...pile.offense, ...pile.defense].map((p) => [p.id, p.x, p.y])), rawSnap, "dead-ball restore must leave simulation coordinates bit-for-bit intact");

  for (let i = 0; i < drawn1.length; i++) {
    for (let j = i + 1; j < drawn1.length; j++) {
      const d = Math.hypot(drawn1[i].x - drawn1[j].x, drawn1[i].y - drawn1[j].y);
      assert.ok(d >= 0.78, `dead-ball pile ${drawn1[i].id}/${drawn1[j].id} must clear bodies, got ${d.toFixed(3)} yd`);
    }
  }
  const defs = drawn1
    .filter((p) => p.side === "D")
    .map((d) => ({ d, sp: projectHead(goal, W, H, d.x, d.y, 2.0 * 1.25) }))
    .sort((a, b) => b.sp.y - a.sp.y || a.sp.x - b.sp.x);
  const placed = [];
  const boxes = defs.map(({ d, sp }) => {
    const lbl = SHORT[d.role] || d.role;
    return { lbl, box: overlay.placeTagBox(sp.x, sp.y, lbl.length * 6.8 + 10, 17, { placed, W, H }) };
  });
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i].box;
      const b = boxes[j].box;
      const gx = Math.max(b.x1 - a.x2, a.x1 - b.x2);
      const gy = Math.max(b.y1 - a.y2, a.y1 - b.y2);
      assert.ok(gx >= 5 || gy >= 5, `dead-ball tags ${boxes[i].lbl}/${boxes[j].lbl} must not sit flush side by side (gx=${gx.toFixed(1)}, gy=${gy.toFixed(1)})`);
    }
  }

  // 2. Settled dead-ball offsets hold steady with zero drift across subsequent frames.
  let maxDrift = 0;
  for (let f = 0; f < 15; f++) {
    const rf = sep.apply(pile, { figScale: 1.25, dt: 1 / 60, pose: goal, W, H, on3d: true });
    try {
      const cur = [...pile.offense, ...pile.defense];
      for (let i = 0; i < cur.length; i++) {
        maxDrift = Math.max(maxDrift, Math.hypot(cur[i].x - drawn1[i].x, cur[i].y - drawn1[i].y));
      }
    } finally {
      rf();
    }
  }
  assert.equal(maxDrift, 0, `dead-ball drawn positions must not drift across frames, got ${maxDrift}`);

  // 3. Real simulated plays (including sideline out-of-bounds tackles) keep every dead-ball pair clear.
  const cases = [
    { book: "shanahan", play: "bubbleScreen", formation: "gunTrips", motion: "none", protection: "slide", cov: "cover1", seed: 2 },
    { book: "shanahan", play: "inside-zone", formation: "gunTrips", motion: "none", protection: "slide", cov: "cover2", seed: 1 },
    { book: "mcvay", play: "drift", formation: "gunTrips", motion: "orbit", protection: "half", cov: "cover1", seed: 3 },
  ];
  for (const tc of cases) {
    const call = m.call.normalizeCall({ book: tc.book, personnel: "11", formation: tc.formation, dir: 1, motion: tc.motion, protection: tc.protection, play: tc.play, tempo: "normal" });
    const play = m.snap.createPlay({
      call,
      defense: neutral({ coverage: tc.cov, personnel: "base", front: "four", blitz: 5 }),
      sit: { ...SIT, los: 24 },
      seed: tc.seed,
      team,
      lineup: m.roster.lineupFor(team, FORMATIONS[call.formation]),
    });
    const liveSep = pic.createDrawnSeparator();
    for (let i = 0; i < 4000 && !play.result; i++) {
      play.tick();
      const r = liveSep.apply(play.state, { figScale: 1.25, dt: 1 / 60, on3d: true });
      r();
    }
    const s = play.state;
    assert.equal(s.phase, "dead");
    const { whoFalls } = await load("qb/js/gameday/motion.js");
    const fallers = whoFalls(s);
    const g = pic.fitResultGoal({ mode: "tv" }, s, W / H, safe, 1.25, true);
    const all = [...s.offense, ...s.defense];
    // Dead-ball easing runs at 6.0 yd/s so two non-fallers meeting at an
    // incomplete pass breakup settle apart over a few frames instead of snapping.
    let prevPos = null;
    for (let f = 0; f < 35; f++) {
      const rd = liveSep.apply(s, { figScale: 1.25, dt: 1 / 60, pose: g, W, H, on3d: true });
      try {
        if (prevPos) {
          for (const p of all) {
            const [px, py] = prevPos.get(p.id);
            const step = Math.hypot(p.x - px, p.y - py);
            assert.ok(step <= 0.25, `${tc.play} ${tc.cov} seed ${tc.seed}: ${p.id} dead-ball eased ${step.toFixed(3)} yd in 1 frame`);
          }
        }
        prevPos = new Map(all.map((p) => [p.id, [p.x, p.y]]));
        if (f === 34) {
          for (let i = 0; i < all.length; i++) {
            for (let j = i + 1; j < all.length; j++) {
              if (fallers.has(all[i].id) && fallers.has(all[j].id)) continue;
              const d = Math.hypot(all[i].x - all[j].x, all[i].y - all[j].y);
              assert.ok(d >= 0.78, `${tc.play} ${tc.cov} seed ${tc.seed}: ${all[i].id}/${all[j].id} crowded at ${d.toFixed(3)} yd`);
            }
          }
        }
      } finally {
        rd();
      }
    }
    const rHold = liveSep.apply(s, { figScale: 1.25, dt: 1 / 60, pose: g, W, H, on3d: true });
    try {
      for (const p of all) {
        const [px, py] = prevPos.get(p.id);
        assert.ok(Math.hypot(p.x - px, p.y - py) < 1e-6, `${tc.play} ${tc.cov} seed ${tc.seed}: ${p.id} drifted after dead-ball settle`);
      }
    } finally {
      rHold();
    }
  }
});

test("3D separator hands only tackle carry to engine while holding non-tackle live bodies, piles, and tags apart", async () => {
  if (!globalThis.location) globalThis.location = { search: "" };
  const m = await modules();
  const pic = await load("hc/js/picture.js");
  const overlay = await load("qb/js/gameday/overlay.js");
  const { createMotion, createAfter, createApart, createBefore, createCatchEase, createMeshEase, tacklePlan, tackleEase, shoveEase, whoFalls } = await load("qb/js/gameday/motion.js");
  const { createCaptured, parseClips } = await load("qb/js/gameday/captured.js");
  const { FORMATIONS } = m.offense;
  const team = m.roster.createTeam();
  const buf = fs.readFileSync(path.join(ROOT, "qb/js/gameday/assets/mocap.bin"));
  const lib = parseClips(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
  const W = 1280;
  const H = 720;
  const scale = 1.25;
  const safe = pic.resultSafeBand({ w: W, h: H, topPx: 110, resH: 220 });

  const run3d = (cfg, withSep) => {
    const call = m.call.normalizeCall({
      book: cfg.book,
      personnel: cfg.pers || "11",
      formation: cfg.formation,
      dir: 1,
      motion: cfg.motion || "none",
      protection: cfg.protection || "slide",
      play: cfg.play,
      tempo: "normal",
    });
    const play = m.snap.createPlay({
      call,
      defense: { coverage: cfg.cov, personnel: "base", front: "four", blitz: cfg.blitz || 5, press: 0, disguise: 0, shell: null, leverage: 0 },
      sit: { down: 1, toGo: 10, los: cfg.los || 35, quarter: 1, clock: 900, scoreDiff: 0, ballX: 26.67, hash: 0 },
      seed: cfg.seed,
      team,
      lineup: m.roster.lineupFor(team, FORMATIONS[call.formation]),
    });
    const sep = pic.createDrawnSeparator();
    const apart = createApart();
    const after = createAfter();
    const before = createBefore();
    const catchEase = createCatchEase();
    const meshEase = createMeshEase();
    const motion = createMotion();
    const cap = createCaptured(lib);

    let deadAt = null;
    let fallers = null;
    let wasLoose = false;
    const prevDrawn = new Map();
    const lying = [];
    let maxWhistleJump = 0;
    let tacklerWhistleJump = 0;
    let planSnap = null;
    let a0 = null;
    let aEnd = null;
    let head0 = null;
    let head25 = null;
    let tagOverlaps = 0;
    let liveClips = 0;
    let deadPiles10 = 0;

    for (let ticks = 0; ticks < 2000; ticks++) {
      if (!play.result) play.tick();
      const s = play.state;
      const now = ticks / 60;
      const dt = 1 / 60;
      const dead = s.phase === "dead";
      const presnap = s.phase === "presnap";
      const g = dead ? pic.fitResultGoal({ mode: "tv" }, s, W / H, safe, scale, true) : null;
      const restore = withSep ? sep.apply(s, { figScale: scale, dt, cut: ticks === 0, pose: g, W, H, on3d: true }) : null;
      try {
        if (dead && deadAt === null) {
          deadAt = now;
          fallers = whoFalls(s);
        }
        const deadFor = deadAt === null ? 0 : now - deadAt;
        const ctx = { state: s, lead: 0, huddle: false, fallers, deadFor, replay: false, snap: ticks === 0, eyes: undefined, eyesUp: 0, alone: false };
        const eased = catchEase.update(s, { now, lead: 0, replay: false, deadFor, cut: ticks === 0 });
        const meshed = meshEase.update(s, now, ticks === 0, false);
        const lunged = tackleEase(s, fallers, deadFor);
        const out = shoveEase(s, deadFor) || [];
        after.update(s, { deadFor, dt, replay: false, fallers, down: cap.down, bodies: lying, apart, scale, shoved: out, huddle: false, home: "O" });
        before.update(s, { now, cut: ticks === 0, scale });
        const moved = [eased, meshed, lunged, ...out];
        const list = [];
        for (const p of [...s.offense, ...s.defense]) {
          const run = out.find((e) => e.id === p.id) || null;
          const on = after.get(p.id) || run;
          const led = before.get(p.id);
          const it = { p, build: { h: 1, w: 1 }, pose: motion.pose(p, ctx, now, on, led), x: p.x, y: p.y, v: on ? [on.vx, on.vy] : null };
          if (on && on !== run) {
            it.x += on.dx;
            it.y += on.dy;
          }
          if (led) {
            it.x += led.dx;
            it.y += led.dy;
          }
          for (const e of moved) {
            if (!e || p.id !== e.id || (e !== on && out.includes(e))) continue;
            it.x += e.dx;
            it.y += e.dy;
          }
          list.push(it);
        }
        if (!dead) apart.update(list, scale, dt, ticks === 0 || wasLoose, !presnap);
        wasLoose = dead;
        lying.length = 0;
        const joints = new Map();
        for (const it of list) {
          it.J = cap.joints(it, ctx, now, scale);
          joints.set(it.p.id, it.J);
          if (cap.down(it.p.id) || it.pose.kind === "down") {
            const J = it.J;
            lying.push(J.head[0], J.head[1], J.pelvis[0], J.pelvis[1], (J.legs[0].ankle[0] + J.legs[1].ankle[0]) / 2, (J.legs[0].ankle[1] + J.legs[1].ankle[1]) / 2);
          }
        }

        if (!presnap && !dead) {
          const cid = s.carrier || (s.ball && s.ball.state === "held" && s.qb ? s.qb.id : null);
          for (let i = 0; i < list.length; i++) {
            const a = list[i];
            if (a.p.down > 0 && !a.p.block) continue;
            for (let j = i + 1; j < list.length; j++) {
              const b = list[j];
              if (b.p.down > 0 && !b.p.block) continue;
              if (a.p.block === b.p.id || b.p.block === a.p.id) continue;
              if ((a.p.block && a.p.block.rusherId === b.p.id) || (b.p.block && b.p.block.rusherId === a.p.id)) continue;
              if ((a.p.rush && a.p.rush.blockerId === b.p.id) || (b.p.rush && b.p.rush.blockerId === a.p.id)) continue;
              if (cid && ((a.p.id === cid && b.p.side === "D") || (b.p.id === cid && a.p.side === "D"))) continue;
              if (Math.hypot(a.x - b.x, a.y - b.y) < 0.5) liveClips++;
            }
          }
        }

        if (dead && deadFor === 0) {
          const plan = tacklePlan(s, fallers);
          if (plan) {
            planSnap = { carrier: plan.carrier, tackler: plan.tackler, back: plan.back, side: plan.side, way: +plan.way.toFixed(4), v0: +plan.carry.v0.toFixed(4) };
            const jc = joints.get(plan.carrier);
            const jt = joints.get(plan.tackler);
            const wx = Math.cos(plan.way);
            const wy = Math.sin(plan.way);
            a0 = (jt.pelvis[0] - jc.pelvis[0]) * wx + (jt.pelvis[1] - jc.pelvis[1]) * wy;
            head0 = jc.head[2];
          }
          for (const it of list) {
            const prev = prevDrawn.get(it.p.id);
            if (!prev) continue;
            const j = Math.hypot(it.x - prev[0], it.y - prev[1]);
            if (j > maxWhistleJump) maxWhistleJump = j;
            if (plan && it.p.id === plan.tackler) tacklerWhistleJump = j;
          }
          const fx = g.lx - g.x, fy = g.ly - g.y, fz = g.lz - g.z, fl = Math.hypot(fx, fy, fz) || 1;
          const F = [fx / fl, fy / fl, fz / fl];
          const rl = Math.hypot(F[0], F[1]) || 1;
          const R = [F[1] / rl, -F[0] / rl, 0];
          const U = [R[1] * F[2] - R[2] * F[1], R[2] * F[0] - R[0] * F[2], R[0] * F[1] - R[1] * F[0]];
          const tanHalf = Math.tan(((g.fov || 42) * Math.PI) / 360);
          const defs = list
            .filter((it) => it.p.side === "D")
            .map((it) => {
              const dx = it.J.head[0] - g.x, dy = it.J.head[1] - g.y, dz = it.J.head[2] + 0.2 - g.z;
              const dp = dx * F[0] + dy * F[1] + dz * F[2];
              return dp < 0.4 ? null : { x: (0.5 + (dx * R[0] + dy * R[1] + dz * R[2]) / (2 * dp * tanHalf * (W / H))) * W, y: (0.5 - (dx * U[0] + dy * U[1] + dz * U[2]) / (2 * dp * tanHalf)) * H };
            })
            .filter(Boolean)
            .sort((a, b) => b.y - a.y || a.x - b.x);
          const placed = [];
          const boxes = defs.map((sp) => overlay.placeTagBox(sp.x, sp.y, 24, 17, { placed, W, H }));
          for (let i = 0; i < boxes.length; i++) {
            for (let j = i + 1; j < boxes.length; j++) {
              const gx = Math.max(boxes[j].x1 - boxes[i].x2, boxes[i].x1 - boxes[j].x2);
              const gy = Math.max(boxes[j].y1 - boxes[i].y2, boxes[i].y1 - boxes[j].y2);
              if (gx < 0 && gy < 0) tagOverlaps++;
            }
          }
        }
        if (dead && Math.abs(deadFor - 1.0) < 0.01) {
          for (let i = 0; i < list.length; i++) {
            for (let j = i + 1; j < list.length; j++) {
              if (fallers && fallers.has(list[i].p.id) && fallers.has(list[j].p.id)) continue;
              if (Math.hypot(list[i].x - list[j].x, list[i].y - list[j].y) < 0.78) deadPiles10++;
            }
          }
        }
        if (dead && planSnap) {
          const jc = joints.get(planSnap.carrier);
          const jt = joints.get(planSnap.tackler);
          if (Math.abs(deadFor - 0.25) < 0.01) head25 = jc.head[2];
          if (deadFor >= 0.95 && aEnd === null) {
            const wx = Math.cos(planSnap.way);
            const wy = Math.sin(planSnap.way);
            aEnd = (jt.pelvis[0] - jc.pelvis[0]) * wx + (jt.pelvis[1] - jc.pelvis[1]) * wy;
          }
        }
        prevDrawn.clear();
        for (const it of list) prevDrawn.set(it.p.id, [it.x, it.y]);
        if (dead && deadFor >= 1.05) break;
      } finally {
        if (restore) restore();
      }
    }
    return { kind: play.result?.kind, planSnap, maxWhistleJump, tacklerWhistleJump, a0, aEnd, head0, head25, tagOverlaps, liveClips, deadPiles10 };
  };

  const cases = [
    { name: "sack_s110", book: "shanahan", formation: "gunTrips", play: "drift", cov: "cover1", blitz: 6, seed: 110, expectBack: true },
    { name: "sack_s28", book: "shanahan", formation: "gunTrips", play: "yankee", cov: "cover0", blitz: 6, seed: 28, expectBack: true },
    { name: "yac_jump_s6", book: "reid", formation: "gunTrips", play: "stick", cov: "cover2", blitz: 5, seed: 6, expectZeroClips: true },
    { name: "yac_headon_s14", book: "shanahan", formation: "gunTrips", play: "drift", cov: "cover1", blitz: 6, seed: 14, expectInFront: true, expectZeroClips: true },
    { name: "iPro_drift_s11", book: "shanahan", pers: "21", formation: "iPro", motion: "across", protection: "weak", play: "drift", cov: "cover3", blitz: 5, los: 30, seed: 11, expectZeroClips: true },
    { name: "bubble_s2", book: "shanahan", pers: "11", formation: "gunTrips", play: "bubbleScreen", cov: "cover1", blitz: 5, los: 24, seed: 2, expectZeroClips: true },
  ];
  for (const tc of cases) {
    const raw = run3d(tc, false);
    const withSep = run3d(tc, true);
    assert.deepEqual(withSep.planSnap, raw.planSnap, `${tc.name}: 3D HC1 separator must not alter engine tacklePlan`);
    assert.ok(withSep.maxWhistleJump < 0.3, `${tc.name}: pile jumped ${withSep.maxWhistleJump.toFixed(3)} yd at whistle`);
    assert.ok(withSep.tacklerWhistleJump < 0.25, `${tc.name}: tackler jumped ${withSep.tacklerWhistleJump.toFixed(3)} yd at whistle`);
    assert.equal(withSep.tagOverlaps, 0, `${tc.name}: dead-ball defender tags overlapped`);
    assert.equal(withSep.deadPiles10, 0, `${tc.name}: dead-ball non-tackle bodies stayed piled at 1.0s`);
    if (tc.expectZeroClips) {
      assert.equal(withSep.liveClips, 0, `${tc.name}: non-block/non-tackle live bodies clipped <0.50 yd (${withSep.liveClips} pair-ticks)`);
    }
    if (tc.expectBack) {
      assert.equal(withSep.planSnap.back, true, `${tc.name}: sacked QB must fall backward`);
      assert.ok(withSep.head25 < withSep.head0 - 0.35, `${tc.name}: sacked QB eyes must start dropping from whistle (${withSep.head0.toFixed(2)} -> ${withSep.head25.toFixed(2)})`);
    }
    if (tc.expectInFront) {
      assert.ok(withSep.a0 > 0 && withSep.aEnd > 0, `${tc.name}: head-on tackler must stay in front (a0=${withSep.a0.toFixed(2)}, aEnd=${withSep.aEnd.toFixed(2)})`);
    }
  }
});

test("2D skips the tackle settle beat and 3D live camera keeps deep-drop sacked QB and sacker whole at the whistle", async () => {
  if (!globalThis.location) globalThis.location = { search: "" };
  const m = await modules();
  const pic = await load("hc/js/picture.js");
  const { easePose } = await load("qb/js/gameday/rigs.js");
  const { createCamera, updateBasis, project } = await load("qb/js/render/camera.js");
  const { whoFalls, tacklePlan, tackleCarry } = await load("qb/js/gameday/motion.js");
  const { FORMATIONS } = m.offense;
  const team = m.roster.createTeam();

  const f = FORMATIONS.iPro;
  const call = m.call.normalizeCall({ book: "shanahan", personnel: f.personnel, formation: "iPro", dir: 1, motion: "none", protection: "weak", play: "yankee", tempo: "normal" });

  let checkedSacks = 0;
  for (const [W, H] of [[1440, 900], [1280, 720], [390, 844]]) {
    const aspect = W / H;
    const figScale = aspect < 1 ? 1.75 : W < 900 ? 1.3 : 1.14;
    const safe = pic.liveSafeBand({ w: W, h: H, topPx: 96 });
    for (const los of [5, 35, 75]) {
      const sit = { ...SIT, down: 3, togo: 10, los };
      let found = null;
      for (let seed = 1; seed <= 60; seed++) {
        const play = m.snap.createPlay({
          call,
          defense: neutral({ coverage: "cover0", personnel: "nickel", pRun: 0.15, paBite: 0.15 }),
          sit,
          seed: `deep-sack:${los}:${seed}`,
          team,
          lineup: m.roster.lineupFor(team, f),
        });
        const cam = createCamera();
        let init = false;
        for (let i = 0; i < 600; i++) {
          const done = play.tick();
          const g = pic.fitLive3dGoal(cam, play.state, { aspect, w: W, h: H, safe });
          easePose(cam, g, 1 / 60, !init);
          init = true;
          if (done) break;
        }
        if (play.state.result && play.state.result.kind === "sack") {
          found = { state: play.state, cam };
          break;
        }
      }
      assert.ok(found, `expected a deep-drop Yankee sack at LOS ${los}`);
      checkedSacks++;
      const { state: s, cam } = found;

      // 1. Settle beat runs only when 3D Gameday is active and drawing the fall — never in 2D Classic or pending 3D.
      assert.equal(pic.shouldSettleTackle(s, { name: "classic", pending: false }), false);
      assert.equal(pic.shouldSettleTackle(s, { name: "gameday", pending: true }), false);
      assert.equal(pic.shouldSettleTackle(s, { name: "gameday", pending: false }), true);
      assert.equal(pic.shouldSettleTackle({ ...s, result: { kind: "incomplete" } }, { name: "gameday", pending: false }), false);

      // 2. At the exact whistle (deadFor = 0) and across the entire 0.95 s settle, QB and sacker stay whole inside the 3D frame.
      const fallers = whoFalls(s);
      const plan = tacklePlan(s, fallers);
      const sacker = s.result.by ? s.byId[s.result.by] : null;
      assert.ok(sacker, "sack has a sacker");
      for (let step = 0; step <= 57; step++) {
        const deadFor = step / 60;
        const g = pic.fitLive3dGoal(cam, s, { aspect, w: W, h: H, safe });
        if (step > 0) easePose(cam, g, 1 / 60, false);
        updateBasis(cam, W, H);
        const cQb = plan ? tackleCarry(plan, s.qb.id, deadFor, figScale) : { dx: 0, dy: 0 };
        const wx = plan ? Math.cos(plan.way) : 0;
        const wy = plan ? Math.sin(plan.way) : -1;
        const sp = plan && plan.back ? 1.65 : 1.0;
        const fallFrac = Math.min(1, deadFor / 0.65);
        const cSk = plan ? tackleCarry(plan, sacker.id, deadFor, figScale) : { dx: 0, dy: 0 };
        const pts = [
          ["qbFeet", project(cam, s.qb.x + cQb.dx, s.qb.y + cQb.dy, 0)],
          ["qbHead", project(cam, s.qb.x + cQb.dx, s.qb.y + cQb.dy, 2.2 * figScale)],
          ["qbSprawl", project(cam, s.qb.x + cQb.dx + wx * sp * fallFrac, s.qb.y + cQb.dy + wy * sp * fallFrac, 0)],
          ["sackerFeet", project(cam, sacker.x + cSk.dx, sacker.y + cSk.dy, 0)],
          ["sackerHead", project(cam, sacker.x + cSk.dx, sacker.y + cSk.dy, 2.2 * figScale)],
        ];
        for (const [label, p] of pts) {
          assert.ok(p, `${W}x${H} LOS ${los} t=${deadFor.toFixed(2)} ${label} behind camera`);
          assert.ok(p.y >= H * 0.04 && p.y <= H * 0.90, `${W}x${H} LOS ${los} t=${deadFor.toFixed(2)} ${label} clipped vertically (${p.y.toFixed(0)}/${H})`);
          assert.ok(p.x >= W * 0.02 && p.x <= W * 0.98, `${W}x${H} LOS ${los} t=${deadFor.toFixed(2)} ${label} clipped horizontally (${p.x.toFixed(0)}/${W})`);
        }
      }
    }
  }
  assert.equal(checkedSacks, 9);

  const mainSrc = fs.readFileSync(path.join(ROOT, "hc", "js", "main.js"), "utf8");
  assert.ok(/else if\s*\(shouldSettleTackle\(s,\s*pic\.lookState\(\)\)\)/.test(mainSrc), "whistle() must gate tackle settle on shouldSettleTackle(s, pic.lookState())");
});

test("call results: matchup, built-to-beat, facts-only decider, built calls, and counter line", async () => {
  const m = await modules();
  const D = m.drive;
  const C = m.custom;
  const noJunk = (s) => assert.ok(typeof s === "string" && s.length > 0 && !/undefined|NaN/.test(s), `bad text: ${s}`);
  const checkShape = (fb) => {
    assert.ok(fb.call && Array.isArray(fb.call.tokens) && fb.call.tokens.length > 0);
    noJunk(fb.call.text);
    assert.ok(fb.built);
    noJunk(fb.built.target);
    noJunk(fb.built.badge);
    noJunk(fb.built.line);
    if (fb.decider !== null) {
      noJunk(fb.decider.part);
      noJunk(fb.decider.headline);
      assert.equal(fb.decider.detail, "", "facts-only decider prints no second prose line");
    }
    assert.ok(fb.counter);
    if (fb.counter.show) {
      noJunk(fb.counter.label);
      noJunk(fb.counter.text);
    }
  };

  // 1. Sheet pass + Decision vs Result quadrants (A/B miss -> "call it again", no counter; D win -> "change the call" + counter).
  const shan = m.install.installFor("shanahan");
  const passPlay = shan.plays.find((p) => !m.install.isRun(p) && p.type === "dropback");
  const passCall = m.call.normalizeCall({ book: "shanahan", personnel: "11", formation: passPlay.formations[0] || "gunDoubles", dir: 1, play: passPlay.id, motion: "none", protection: "weak" });
  const passSpec = { call: passCall, defense: neutral({ coverage: "cover3", personnel: "nickel", pRun: 0.3 }), sit: SIT, seed: 7 };
  const passRun = m.snap.createPlay(passSpec);
  const passRes = m.snap.runToEnd(passRun);
  const goodGrade = { n: 12, yards: 9.2, success: 0.75, sack: 0, int: 0, comp: 0.75 };
  const badGrade = { n: 12, yards: 1.8, success: 0.17, sack: 0.25, int: 0.17, comp: 0.33 };

  // Good call (A) whose snap failed -> verdict says "call it again", counter hidden, facts-only THROW decider!
  const failPlay = { ...passRun, result: { kind: "incomplete", yards: 0, why: "dropped", t: 2.1 } };
  const failEntry = D.applyPlay(D.newDrive({ name: "t", quarter: 1, clock: 900, los: 30, timeouts: 3 }), failPlay.result, { call: passCall });
  const fbExecMiss = m.feedback.explain(failPlay, failEntry, goodGrade);
  checkShape(fbExecMiss);
  assert.equal(fbExecMiss.letter, "A");
  assert.match(fbExecMiss.verdict, /call it again/i);
  assert.equal(fbExecMiss.decider.part, "THROW");
  assert.match(fbExecMiss.decider.headline, /incomplete, dropped/i);
  assert.ok(!/%/.test(fbExecMiss.built.line), `Built line should not repeat %: ${fbExecMiss.built.line}`);
  assert.equal(fbExecMiss.counter.show, false, "A/B execution miss says call it again and shows no counter");

  // Bad call (D) whose snap won -> verdict says "change the call", counter shown, facts-only decider!
  const bailPlay = { ...passRun, result: { kind: "complete", yards: 16, catcher: passRun.state.reads[0].id, t: 2.2 } };
  const bailEntry = D.applyPlay(D.newDrive({ name: "t", quarter: 1, clock: 900, los: 30, timeouts: 3 }), bailPlay.result, { call: passCall });
  const fbBail = m.feedback.explain(bailPlay, bailEntry, badGrade);
  checkShape(fbBail);
  assert.equal(fbBail.letter, "D");
  assert.match(fbBail.verdict, /change the call/i);
  assert.equal(fbBail.decider.tone, "info");
  assert.ok(!/%/.test(fbBail.built.line));
  assert.equal(fbBail.counter.strong, true);
  assert.equal(fbBail.counter.show, true);

  // Good call (A) + won -> facts-only decider, hides counter!
  const fbWin = m.feedback.explain(bailPlay, bailEntry, goodGrade);
  checkShape(fbWin);
  assert.ok(["Beat it", "Held up"].includes(fbWin.built.badge));
  assert.ok(!/%/.test(fbWin.built.line), `Win built line must not repeat %: ${fbWin.built.line}`);
  assert.equal(fbWin.counter.show, false);

  // Bad call (D) + lost -> Stopped pill, counter strong!
  const fbLoss = m.feedback.explain(failPlay, failEntry, badGrade);
  checkShape(fbLoss);
  assert.equal(fbLoss.built.badge, "Stopped");
  assert.equal(fbLoss.counter.strong, true);

  // 2. Pending explain populates neutral headline, call, built, GRADING decider, and hides counter.
  const fbPend = m.feedback.pendingExplain(passRun, D.applyPlay(D.newDrive({ name: "t", quarter: 1, clock: 900, los: 30, timeouts: 3 }), passRes, { call: passCall }), 12);
  checkShape(fbPend);
  assert.equal(fbPend.pending, true);
  assert.equal(fbPend.built.status, "pending");
  assert.equal(fbPend.decider.part, "GRADING");
  assert.equal(fbPend.counter.show, false);

  // 3. Built Draw Up call -> custom badge + describeCustomMatchup target + facts-only THROW decider!
  let customCall = C.createCustomCall("reid", { personnel: "11", shell: "doubles", qb: "gun" });
  customCall = C.applyHalfFieldTemplate(customCall, { frontPair: "smash", backPair: "slantFlat", backJob: "checkdown" });
  customCall = C.stepRouteDepth(customCall, "f2", 2);
  const customSpec = { call: customCall, defense: neutral({ coverage: "cover2", personnel: "nickel", pRun: 0.35 }), sit: SIT, seed: 11 };
  const customPlay = m.snap.createPlay(customSpec);
  m.snap.runToEnd(customPlay);
  const f2 = customPlay.state.byRole.f2;
  const customWinPlay = { ...customPlay, ai: { ...customPlay.ai, threw: { id: f2.id, why: "read", real: 0.85 } }, result: { kind: "complete", yards: 18, catcher: f2.id, t: 2.3 } };
  const customEntry = D.applyPlay(D.newDrive({ name: "t", quarter: 1, clock: 900, los: 30, timeouts: 3 }), customWinPlay.result, { call: customCall });
  const fbCustom = m.feedback.explain(customWinPlay, customEntry, goodGrade);
  checkShape(fbCustom);
  assert.equal(fbCustom.call.custom, true);
  assert.equal(fbCustom.decider.part, "THROW");
  assert.match(fbCustom.decider.headline, /complete for 18 yd/);

  // 4. Strip sack with free rusher (Scat vs Cover 1 Dog, D grade) -> TURNOVER decider + blitz counter!
  const scatCall = m.call.normalizeCall({ book: "reid", personnel: "11", formation: "gunDoubles", dir: 1, play: m.install.installFor("reid").plays.find((p) => m.call.protectionAllowed({ book: "reid", personnel: "11", formation: "gunDoubles", dir: 1, play: p.id, protection: "scat" }, "scat")).id, protection: "scat" });
  const blitzPlay = m.snap.createPlay({ call: scatCall, defense: neutral({ coverage: "cover1Dog", personnel: "nickel", pRun: 0.3 }), sit: SIT, seed: 19 });
  m.snap.runToEnd(blitzPlay);
  const sackPlay = { ...blitzPlay, state: { ...blitzPlay.state, protection: { ...(blitzPlay.state.protection || {}), free: ["d_MIKE"] } }, ai: { ...blitzPlay.ai, threw: null }, result: { kind: "sack", yards: -7, t: 1.7, turnover: true } };
  const sackEntry = D.applyPlay(D.newDrive({ name: "t", quarter: 1, clock: 900, los: 30, timeouts: 3 }), sackPlay.result, { call: scatCall });
  const fbSack = m.feedback.explain(sackPlay, sackEntry, badGrade);
  checkShape(fbSack);
  assert.equal(fbSack.decider.part, "TURNOVER");
  assert.match(fbSack.decider.headline, /strip sack at 1\.7 s.*fumble lost/i);
  assert.match(fbSack.counter.text, /6–7|blitz/i);

  // 5. Run play + Hurry-up tempo badge + BOX decider!
  const runPlayDef = shan.plays.find((p) => m.install.isRun(p));
  const runCall = m.call.normalizeCall({ book: "shanahan", personnel: "21", formation: "ucBrown", dir: 1, play: runPlayDef.id, tempo: "hurry" });
  const runObj = m.snap.createPlay({ call: runCall, defense: neutral({ coverage: "cover3", personnel: "base", pRun: 0.72 }), sit: SIT, seed: 23 });
  const runRes = m.snap.runToEnd(runObj);
  const runEntry = D.applyPlay(D.newDrive({ name: "t", quarter: 1, clock: 900, los: 30, timeouts: 3 }), runRes, { call: runCall });
  const fbRun = m.feedback.explain(runObj, runEntry, m.snap.gradeCall(runObj.spec, 4));
  checkShape(fbRun);
  assert.equal(fbRun.call.tempo, "Hurry-up");
  assert.equal(fbRun.decider.part, "BOX");
  assert.match(fbRun.decider.headline, /\d+ in the box, \d+ blockers/);
});

test("playtest-2 broken 13 & section 6: single built-to-beat source of truth and grade-aligned bullets (stills 26, 28, 34, 39)", async () => {
  const m = await modules();
  const D = m.drive;
  const shan = m.install.installFor("shanahan");

  // 1. Exhaustive check over ALL 33 concepts x 14 coverages x 3 situations:
  //    conceptTargetText() must NEVER name a coverage that conceptBeats() says it does NOT beat.
  const sits = [
    { down: 1, togo: 10 },
    { down: 3, togo: 3 },
    { down: 3, togo: 8 },
  ];
  const covKeys = Object.keys(m.defense.COVERAGES);
  for (const co of m.custom.ENGINE_CONCEPTS) {
    for (const sit of sits) {
      const target = m.install.conceptTargetText(co.id, sit);
      assert.ok(target && target.length > 0 && !/undefined|NaN/.test(target));
      const items = target.split(/,\s*and\s+|,\s*|\s+and\s+/);
      for (const ck of covKeys) {
        if (!m.defense.conceptBeats(co.id, ck, sit)) {
          const lbl = m.install.COV_LABELS[ck];
          assert.ok(!items.includes(lbl), `${co.id} (${sit.down}&${sit.togo}) target "${target}" must not include non-beaten coverage "${lbl}"`);
        }
      }
    }
  }
  // Glossary hint uses the same single source of truth as the card.
  const bootPlay = shan.plays.find((p) => p.concept === "paBoot");
  const bootCall = m.call.normalizeCall({ book: "shanahan", personnel: "21", formation: "ucBrown", dir: 1, play: bootPlay.id });
  assert.ok(!/Cover 3/.test(m.call.glossary(bootCall).play), `glossary for Boot Keeper must not claim Cover 3: ${m.call.glossary(bootCall).play}`);

  // 2. Still #26: Dagger-Stick vs Nickel Cover 1 Dog (+9 yd, Grade A 83%).
  const dsPlay = shan.plays.find((p) => p.concept === "daggerStick");
  const dsCall = m.call.normalizeCall({ book: "shanahan", personnel: "11", formation: "gunTrey", dir: 1, play: dsPlay.id, motion: "across" });
  const dsRun = m.snap.createPlay({ call: dsCall, defense: neutral({ coverage: "cover1Dog", personnel: "nickel", pRun: 0.45 }), sit: SIT, seed: 26 });
  m.snap.runToEnd(dsRun);
  const yTe = dsRun.state.byRole.f2 || dsRun.state.reads[0];
  const dsWin = { ...dsRun, state: { ...dsRun.state, protection: { ...(dsRun.state.protection || {}), free: [] } }, ai: { ...dsRun.ai, threw: { id: yTe.id, why: "read", real: 0.85 } }, result: { kind: "complete", yards: 9, catcher: yTe.id, t: 1.6 } };
  const dsEntry = D.applyPlay(D.newDrive({ name: "t", quarter: 1, clock: 900, los: 25, timeouts: 3 }), dsWin.result, { call: dsCall });
  const fb26 = m.feedback.explain(dsWin, dsEntry, { n: 12, yards: 6.3, success: 0.83, sack: 0, int: 0, comp: 0.83 });
  assert.equal(fb26.letter, "A");
  assert.ok(!/Cover 1 Dog|man/i.test(fb26.built.target), `Still #26 target must not contradict Cover 1 Dog: ${fb26.built.target}`);
  assert.ok(fb26.reasons.some((r) => r.tone === "good") && !fb26.reasons.some((r) => r.tone === "bad"), `Still #26 A-win bullets: ${JSON.stringify(fb26.reasons)}`);

  // 3. Still #28: 2nd & 1 Wide Zone vs Base 4-3 Cover 3 Sky (87% run read, 8 vs 7, +13 yd, Grade B 67% +1.8 yd/play).
  const wzPlay = shan.plays.find((p) => p.runType === "wideZone");
  const wzCall = m.call.normalizeCall({ book: "shanahan", personnel: "21", formation: "ucBrown", dir: 1, play: wzPlay.id });
  const sit28 = { ...SIT, down: 2, togo: 1, los: 34 };
  const wzRun = m.snap.createPlay({ call: wzCall, defense: neutral({ coverage: "cover3", personnel: "base", pRun: 0.87 }), sit: sit28, seed: 28 });
  m.snap.runToEnd(wzRun);
  const wzWin = { ...wzRun, run: { ...wzRun.run, roll: { ...wzRun.run.roll, yards: 13, broke: true } }, result: { kind: "run", yards: 13, t: 2.0 } };
  const wzEntry = D.applyPlay(D.newDrive({ name: "t", quarter: 1, clock: 865, los: 34, timeouts: 3 }), wzWin.result, { call: wzCall });
  const fb28 = m.feedback.explain(wzWin, wzEntry, { n: 12, yards: 1.8, success: 0.67, sack: 0, int: 0, comp: null });
  assert.equal(fb28.letter, "B");
  assert.ok(fb28.reasons.some((r) => r.tone === "good"), `Still #28 Grade B must have green explanation: ${JSON.stringify(fb28.reasons)}`);
  assert.ok(!fb28.reasons.some((r) => r.tone === "bad"), `Still #28 Grade B win must not sit over red bullets: ${JSON.stringify(fb28.reasons)}`);
  assert.equal(fb28.decider.tone, "good");

  // 4. Still #34: 1st & 10 Jet Sweep RB Screen vs Dime Quarters (+13 yd, Grade D 33% +2.9 yd/play).
  const scrPlay = shan.plays.find((p) => p.concept === "rbScreen");
  const scrCall = m.call.normalizeCall({ book: "shanahan", personnel: "11", formation: "gunTrey", dir: 1, play: scrPlay.id });
  const scrRun = m.snap.createPlay({ call: scrCall, defense: neutral({ coverage: "cover4", personnel: "dime", pRun: 0.25 }), sit: SIT, seed: 34 });
  m.snap.runToEnd(scrRun);
  const rb = scrRun.state.byRole.rb;
  const scrWin = { ...scrRun, ai: { ...scrRun.ai, threw: { id: rb.id, why: "read", real: 0.85 } }, result: { kind: "complete", yards: 13, catcher: rb.id, t: 1.5 } };
  const scrEntry = D.applyPlay(D.newDrive({ name: "t", quarter: 2, clock: 115, los: 25, timeouts: 3 }), scrWin.result, { call: scrCall });
  const fb34 = m.feedback.explain(scrWin, scrEntry, { n: 12, yards: 2.9, success: 0.33, sack: 0, int: 0, comp: 0.8 });
  assert.equal(fb34.letter, "D");
  assert.match(fb34.verdict, /change the call/i);
  assert.equal(fb34.decider.tone, "info");
  assert.ok(fb34.reasons.some((r) => r.tone === "bad"), `Still #34 Grade D screen must include red call-grade bullet: ${JSON.stringify(fb34.reasons)}`);
  assert.ok(!fb34.reasons.some((r) => r.tone === "good"), `Still #34 Grade D screen must not show green bullets: ${JSON.stringify(fb34.reasons)}`);
  assert.ok(!/Quarters takes .* away.*Quarters/i.test(fb34.built.line + " " + fb34.reasons.map((r) => r.text).join(" ")));

  // 5. Still #39: Boot Keeper repeated once vs Base 4-3 Cover 3 Sky (+6 yd, Grade B 50% +5.0 yd/play).
  const bkRun = m.snap.createPlay({ call: bootCall, defense: neutral({ coverage: "cover3", personnel: "base", pRun: 0.21, seen: 1, answered: true }), sit: SIT, seed: 39 });
  m.snap.runToEnd(bkRun);
  const fbTarget = bkRun.state.reads[0] ? bkRun.state.byId[bkRun.state.reads[0].id] : bkRun.state.offense[0];
  const bkWin = { ...bkRun, ai: { ...bkRun.ai, threw: { id: fbTarget.id, why: "read", real: 0.8 } }, result: { kind: "complete", yards: 6, catcher: fbTarget.id, t: 1.9 } };
  const bkEntry = D.applyPlay(D.newDrive({ name: "t", quarter: 3, clock: 585, los: 25, timeouts: 3 }), bkWin.result, { call: bootCall });
  const fb39 = m.feedback.explain(bkWin, bkEntry, { n: 12, yards: 5.0, success: 0.5, sack: 0, int: 0, comp: 0.67 });
  assert.equal(fb39.letter, "B");
  assert.ok(!/Cover 3/.test(fb39.built.target), `Still #39 Boot Keeper target must not mention Cover 3: ${fb39.built.target}`);
  assert.ok(fb39.reasons.some((r) => r.tone === "good"), `Still #39 Grade B must have green bullet: ${JSON.stringify(fb39.reasons)}`);
  assert.ok(!fb39.reasons.some((r) => r.tone === "bad"), `Still #39 Grade B win must not sit over red bullets: ${JSON.stringify(fb39.reasons)}`);
});

test("call results predicate audit: 400 live snaps across all 5 books + full synthetic result/clock/down matrix", async () => {
  const m = await modules();
  const D = m.drive;
  const C = m.custom;
  const panelsMod = await load("hc/js/panels.js");
  const { DECIDER_TEMPLATES, snapFacts } = m.feedback;

  const templateHits = Object.fromEntries(DECIDER_TEMPLATES.map((t) => [t.id, 0]));
  templateHits.NULL = 0;

  const counts = {
    decider_predicate_order: 0,
    decider_record_fidelity: 0,
    headline_result_fields: 0,
    built_for_replay_truth: 0,
    cross_line_agreement: 0,
    snap_notes_record_truth: 0,
    motion_record_truth: 0,
    no_banned_metaphor_or_prose: 0,
    box_and_rush_counts: 0,
    run_pass_lean: 0,
    built_verdict_and_notes: 0,
    counter_legality_and_situation: 0,
    alerts_and_pending_truth: 0,
    called_play_name_matches_header: 0,
  };
  const ROLE_NORM = { DIME: "DB", LCB: "CB", RCB: "CB", LE: "DE", RE: "DE", LDT: "DT", RDT: "DT", NT: "DT", LILB: "LB", RILB: "LB", LOLB: "OLB", ROLB: "OLB" };
  const normRole = (r) => ROLE_NORM[r] || r;
  const failures = [];
  const DEFLECTED_WHY = new Set(["tipped", "batted at the line", "broken up", "contested"]);
  const SHORT_SCREEN_FLAT = new Set(["screen", "bubble", "flat", "arrow", "checkdown", "swing"]);

  const BANNED_DECIDER_RE =
    /\b(moved the chains|blew it up|convoy could seal|no throwing lane|rallied to|soft box|winning box|bought time to hit|closed the window|stonewalled|blanketed|didn't connect|outnumbered up front|took .* away|shut down|ran straight into|swallowed|punished a|bailed it out)\b/i;

  const PAST_SNAP_BUILT_RE = /\b(still cleared the|won the front|took it away|met it|didn't hold up in this spot|held up vs|held up on the 2-pt try)\b/i;

  function auditCard(tag, { play, entry, grade, pend, fb, call, defense, sit, allPlayNames }) {
    const result = play.result;
    const s = play.state;
    const hcPlay = s.hc.play;
    const o = play.run && play.run.outlook;
    const bad = (type, msg) => failures.push(`[${type}] ${tag}: ${msg}`);

    const f = snapFacts(play, entry, fb.built, fb.letter);
    const decHeadline = fb.decider ? fb.decider.headline : "";
    const decPart = fb.decider ? fb.decider.part : "";
    const visibleSentences = [
      fb.headline.text,
      fb.verdict,
      fb.built.line,
      ...(fb.decider ? [fb.decider.part, fb.decider.headline] : []),
      ...fb.alerts.map((a) => a.text),
      ...(fb.counter.show ? [fb.counter.text] : []),
      fb.defense.blurb,
      ...fb.defense.why,
    ];
    const noteTexts = fb.reasons.map((r) => r.text);
    const allSentences = [...visibleSentences, ...noteTexts];
    const visibleBlob = visibleSentences.join(" | ");
    const allBlob = allSentences.join(" | ");
    const notesBlob = noteTexts.join(" | ");

    if (/undefined|NaN/.test(allBlob)) bad("decider_record_fidelity", `junk text: ${allBlob}`);
    if (/Screen Screen/i.test(`${fb.call.text} | ${allBlob}`)) bad("decider_record_fidelity", `Screen Screen duplicate`);

    // 1. decider_predicate_order: exact first-matching DECIDER_TEMPLATES entry (or null if none holds);
    //    never emit COVERAGE duplicate or let RESULT_TERMINAL swallow a real PROTECTION/BOX/THROW fact.
    counts.decider_predicate_order += 1;
    const expectedTpl = DECIDER_TEMPLATES.find((t) => t.predicate(f)) || null;
    if (!expectedTpl) {
      if (fb.decider !== null) bad("decider_predicate_order", `expected null decider, got ${fb.decider.id}`);
      else templateHits.NULL += 1;
    } else {
      if (!fb.decider) {
        bad("decider_predicate_order", `expected ${expectedTpl.id}, got null`);
      } else {
        templateHits[fb.decider.id] = (templateHits[fb.decider.id] || 0) + 1;
        if (fb.decider.id !== expectedTpl.id || fb.decider.part !== expectedTpl.part) {
          bad("decider_predicate_order", `got ${fb.decider.id}/${fb.decider.part}, expected ${expectedTpl.id}/${expectedTpl.part}`);
        }
        if (fb.decider.detail !== "") {
          bad("decider_predicate_order", `facts-only decider must have empty detail, got "${fb.decider.detail}"`);
        }
      }
    }
    if (decPart === "COVERAGE") {
      bad("decider_predicate_order", `decider must not duplicate Built-for with COVERAGE: "${decHeadline}"`);
    }
    if (decPart === "RESULT") {
      const hasPrimaryFact =
        (result.kind === "run" && f.hasBox) ||
        (result.kind === "sack" && f.isDropback && f.hasProtection) ||
        result.kind === "incomplete" ||
        (result.kind === "complete" && !!f.tgt);
      if (hasPrimaryFact) {
        bad("decider_predicate_order", `RESULT_TERMINAL swallowed primary PROTECTION/BOX/THROW fact: "${decHeadline}"`);
      }
    }

    // 2. decider_record_fidelity: every number/enum in decider matches the snap record
    counts.decider_record_fidelity += 1;
    if (fb.decider) {
      if (decPart === "SAFETY") {
        if (!f.isSafety) bad("decider_record_fidelity", `SAFETY decider when isSafety=false`);
        if (!decHeadline.includes("-2 pts") || !decHeadline.includes(f.beforeSpot)) {
          bad("decider_record_fidelity", `SAFETY missing -2 pts or spot ${f.beforeSpot}: "${decHeadline}"`);
        }
      }
      if (decPart === "TURNOVER") {
        if (!f.isTurnover) bad("decider_record_fidelity", `TURNOVER decider when isTurnover=false`);
        if (f.isInt && !/intercepted/i.test(decHeadline)) bad("decider_record_fidelity", `INT missing "intercepted": "${decHeadline}"`);
        if (f.isInt && /open by/i.test(decHeadline)) bad("decider_record_fidelity", `INT must not say "open by": "${decHeadline}"`);
        if (f.isInt && f.tgtSep !== null && !decHeadline.includes("at release")) {
          bad("decider_record_fidelity", `INT sep must say "at release": "${decHeadline}"`);
        }
        if (f.isPick6 && !f.isTwoPt && !/pick-six \(-7 pts\)/i.test(decHeadline)) bad("decider_record_fidelity", `pick6 missing "pick-six (-7 pts)": "${decHeadline}"`);
        if (f.isTwoPt && /pick-six \(-7 pts\)/i.test(decHeadline)) bad("decider_record_fidelity", `2-pt INT must NOT print "pick-six (-7 pts)": "${decHeadline}"`);
        if (f.isFumble && !/fumble lost/i.test(decHeadline)) bad("decider_record_fidelity", `fumble missing "fumble lost": "${decHeadline}"`);
      }
      if (decPart === "PROTECTION") {
        if (!f.isDropback || !f.hasProtection) bad("decider_record_fidelity", `PROTECTION fired on non-dropback (${hcPlay.type})`);
        const mPro = decHeadline.match(/(\d+) rushed, (\d+) blocked/);
        if (!mPro || Number(mPro[1]) !== f.rushers || Number(mPro[2]) !== f.blockers) {
          bad("decider_record_fidelity", `PROTECTION counts "${decHeadline}" != (${f.rushers} rushed, ${f.blockers} blocked)`);
        }
        if (result.kind === "sack" && f.resultT && !decHeadline.includes(`sacked at ${f.resultT} s`)) {
          bad("decider_record_fidelity", `PROTECTION sack time mismatch: "${decHeadline}" vs ${f.resultT} s`);
        }
      }
      if (decPart === "BOX") {
        if (result.kind !== "run" || !f.hasBox) bad("decider_record_fidelity", `BOX fired without run/box`);
        const mBox = decHeadline.match(/(\d+) in the box, (\d+) blockers/);
        if (!mBox || Number(mBox[1]) !== f.hats || Number(mBox[2]) !== f.blk) {
          bad("decider_record_fidelity", `BOX counts "${decHeadline}" != (${f.hats}, ${f.blk})`);
        }
      }
      if (decPart === "THROW") {
        if (result.kind === "complete" && !decHeadline.includes(`complete for ${f.gained} yd`)) {
          bad("decider_record_fidelity", `THROW complete yards mismatch: "${decHeadline}" vs ${f.gained}`);
        }
        if (result.kind === "incomplete" && !f.throwaway && DEFLECTED_WHY.has(result.why)) {
          if (/open by/i.test(decHeadline)) {
            bad("decider_record_fidelity", `deflected/contested pass printed "open by": "${decHeadline}"`);
          }
          if (result.why === "contested" ? !/\bcontested\b/i.test(decHeadline) : !/\bdeflected\b/i.test(decHeadline)) {
            bad("decider_record_fidelity", `deflected (${result.why}) pass missing deflection label: "${decHeadline}"`);
          }
          if (/\d+\.\d yd/.test(decHeadline) && !decHeadline.includes("at release")) {
            bad("decider_record_fidelity", `deflected/contested sep missing "at release": "${decHeadline}"`);
          }
        } else if (result.kind === "incomplete" && !f.throwaway) {
          if (!decHeadline.includes("incomplete")) bad("decider_record_fidelity", `THROW incomplete missing "incomplete": "${decHeadline}"`);
          if (result.why && !decHeadline.includes(result.why)) bad("decider_record_fidelity", `THROW incomplete missing why="${result.why}": "${decHeadline}"`);
        }
        const mOpen = decHeadline.match(/open by (\d+\.\d) yd/);
        if (mOpen) {
          if (DEFLECTED_WHY.has(result.why) || result.kind === "int") {
            bad("decider_record_fidelity", `"open by" printed on ${result.kind}/${result.why}: "${decHeadline}"`);
          }
          if (f.tgtSep === null || !f.tgtOpen || Number(mOpen[1]) !== Number(f.tgtSep.toFixed(1))) {
            bad("decider_record_fidelity", `THROW open-by mismatch: "${decHeadline}" vs sep=${f.tgtSep} open=${f.tgtOpen}`);
          }
        }
        // Short screen (< 5 yd or !won, non-TD/1st) or short flat/checkdown (<= 1 yd, non-TD/1st):
        // must explain why (convoy / tackler / oob / catch depth), never print misleading "open by"!
        const isScreenPlay = hcPlay.type === "screen" || !!s.screen;
        const isShortScreenOrFlat =
          result.kind === "complete" &&
          !f.isTd &&
          !f.isFirstDown &&
          ((isScreenPlay && (f.gained < 5 || !fb.won)) ||
            (!isScreenPlay && f.gained <= 1 && !!(f.tgt && SHORT_SCREEN_FLAT.has(f.tgt.routeKey))));
        if (isShortScreenOrFlat) {
          if (/open by/i.test(decHeadline)) {
            bad("decider_record_fidelity", `screen/flat for ${f.gained} yd printed misleading "open by": "${decHeadline}"`);
          }
          if (isScreenPlay && !/convoy/i.test(decHeadline)) {
            bad("decider_record_fidelity", `short screen for ${f.gained} yd missing convoy fact: "${decHeadline}"`);
          }
          if (!/(convoy|tackled by|out of bounds|caught at|stopped at catch)/i.test(decHeadline)) {
            bad("decider_record_fidelity", `screen/flat for ${f.gained} yd missing stop reason: "${decHeadline}"`);
          }
        }
        // R09: tackler labels must use normalized football positions (never raw DIME/LCB/RCB/LE/RE/LDT/RDT/NT/LILB/RILB/LOLB/ROLB)
        const rawTackler = decHeadline.match(/tackled by (DIME|LCB|RCB|LE|RE|LDT|RDT|NT|LILB|RILB|LOLB|ROLB)\b/);
        if (rawTackler) {
          bad("decider_record_fidelity", `un-normalized tackler role "${rawTackler[1]}": "${decHeadline}"`);
        }
      }
      if (decPart === "RESULT") {
        if (result.kind === "scramble" && !/rushed|blocked|at \d+\.\d s/i.test(decHeadline)) {
          bad("decider_record_fidelity", `scramble RESULT merely echoed headline without snap facts: "${decHeadline}"`);
        }
        if (result.kind === "sack" && !f.isDropback && /rushed.*blocked|slide/i.test(decHeadline)) {
          bad("decider_record_fidelity", `non-dropback sack mentioned dropback protection: "${decHeadline}"`);
        }
      }
      // Terminal markers preserved on whichever decider fired (except SAFETY/TURNOVER which already carry terminal points/outcome)
      if (decPart !== "SAFETY" && decPart !== "TURNOVER") {
        if (f.halfExpired && !decHeadline.includes("half expired")) bad("decider_record_fidelity", `missing "half expired": "${decHeadline}"`);
        if (f.gameExpired && !decHeadline.includes("time expired")) bad("decider_record_fidelity", `missing "time expired": "${decHeadline}"`);
        if (f.turnoverOnDowns && !decHeadline.includes("turnover on downs")) bad("decider_record_fidelity", `missing "turnover on downs": "${decHeadline}"`);
      }
    }

    // 3. headline_result_fields: headline text & tone come strictly from result fields
    counts.headline_result_fields += 1;
    const liveClockKillKind = result.kind === "run" || result.kind === "complete" || result.kind === "scramble" || result.kind === "kneel";
    const leadingClockWin = f.gameExpired && (sit.margin ?? 0) > 0 && !f.isTurnover && !f.isSafety && liveClockKillKind;
    const expectedTone = f.isTwoPt
      ? f.twoPtGood ? "good" : "bad"
      : f.isTd || leadingClockWin || (f.isFirstDown && !f.clockExpired)
        ? "good"
        : f.isTurnover || f.isSafety || f.turnoverOnDowns || result.kind === "sack"
          ? "bad"
          : "info";
    if (fb.headline.tone !== expectedTone) {
      bad("headline_result_fields", `headline tone="${fb.headline.tone}" != expected "${expectedTone}" for "${fb.headline.text}"`);
    }
    if (f.clockExpired && /: first down/i.test(fb.headline.text)) {
      bad("headline_result_fields", `clock-expired snap printed ": first down": "${fb.headline.text}"`);
    }
    if (leadingClockWin && !fb.won) {
      bad("headline_result_fields", `Q4 leading clock-kill play marked won=false (${fb.verdict})`);
    }
    if (f.gameExpired && (sit.margin ?? 0) > 0 && !liveClockKillKind && fb.won) {
      bad("headline_result_fields", `Q4 leading clock-expired ${result.kind} marked won=true (${fb.verdict})`);
    }
    if (f.turnoverOnDowns && result.kind === "sack" && !/turnover on downs/i.test(fb.headline.text)) {
      bad("headline_result_fields", `4th-down sack missing ": turnover on downs": "${fb.headline.text}"`);
    }
    if (f.isTd && result.kind === "run" && !new RegExp(`${f.gained}\\s*yd`, "i").test(fb.headline.text)) {
      bad("headline_result_fields", `run TD headline missing yardage (${f.gained} yd): "${fb.headline.text}"`);
    }
    if (f.isTwoPt && !/2-Pt Conversion (GOOD|Failed)/.test(fb.headline.text)) {
      bad("headline_result_fields", `2-pt try missing conversion headline: "${fb.headline.text}"`);
    }
    if (f.isSafety && !/^Safety \(-2\)/.test(fb.headline.text)) {
      bad("headline_result_fields", `safety missing "Safety (-2)" headline: "${fb.headline.text}"`);
    }
    if (f.isPick6 && !f.isTwoPt && !/Pick-Six \(-7\)/.test(fb.headline.text)) {
      bad("headline_result_fields", `pick-six missing "Pick-Six (-7)" headline: "${fb.headline.text}"`);
    }

    // 4. built_for_replay_truth: Built-for is explicitly worded as replay odds, never a past-tense claim about this snap
    counts.built_for_replay_truth += 1;
    if (!fb.pending) {
      if (!/\bin (2-pt )?replays\b/i.test(fb.built.line)) {
        bad("built_for_replay_truth", `Built-for line not labelled as replay odds: "${fb.built.line}"`);
      }
      if (PAST_SNAP_BUILT_RE.test(fb.built.line)) {
        bad("built_for_replay_truth", `Built-for line uses past-tense snap claim: "${fb.built.line}"`);
      }
    }
    if (result.kind === "run" && o && o.box.hats.count > o.box.blk.count && f.cov.pressure && fb.built.fits) {
      bad("built_for_replay_truth", `run marked fits=true against outnumbered blitz box (${o.box.hats.count} vs ${o.box.blk.count}, ${f.cov.name})`);
    }

    // 5. cross_line_agreement: no duplicate lines, no adjacent doubled words, no green headline over !won miss verdict
    counts.cross_line_agreement += 1;
    if (fb.headline.tone === "good" && !fb.won && f.clockExpired) {
      bad("cross_line_agreement", `green headline over !won verdict on clock expiry: "${fb.headline.text}" vs "${fb.verdict}"`);
    }
    if (fb.decider && /your call is built for/i.test(decHeadline)) {
      bad("cross_line_agreement", `decider repeats Built-for pill: "${decHeadline}"`);
    }
    const dupWord = allBlob.match(/\b(deep|screen|quick|short|long|flat|zone|man)\s+\1\b/i);
    if (dupWord) {
      bad("cross_line_agreement", `doubled word "${dupWord[0]}" in card: ${allBlob}`);
    }
    // Pass-5 follow-up #1: no fractional counts of men anywhere; box counts & leverage sentences MUST agree
    const fracMan = allBlob.match(/\b\d+\.\d+\s+(defenders?|blockers?|men|rushers?|in the box)\b/i);
    if (fracMan) {
      bad("cross_line_agreement", `fractional count of men "${fracMan[0]}": ${allBlob}`);
    }
    if (o) {
      if (o.box.hats.count === o.box.blk.count && (/an extra man/i.test(allBlob) || /outnumbered up front/i.test(allBlob))) {
        bad("cross_line_agreement", `even box (${o.box.hats.count} vs ${o.box.blk.count}) contradicted by extra-man/outnumbered prose: ${allBlob}`);
      }
      if (o.box.blk.count < o.box.hats.count && /a blocker for every man/i.test(allBlob)) {
        bad("cross_line_agreement", `outnumbered box (${o.box.hats.count} vs ${o.box.blk.count}) claimed blocker for every man: ${allBlob}`);
      }
      const defAdv = allBlob.match(/defense \+(\d+) in the box/i);
      if (defAdv && o.box.hats.count - o.box.blk.count !== Number(defAdv[1])) {
        bad("cross_line_agreement", `defense +${defAdv[1]} disagrees with ${o.box.hats.count} vs ${o.box.blk.count}`);
      }
      const offAdv = allBlob.match(/offense \+(\d+) in the box/i);
      if (offAdv && o.box.blk.count - o.box.hats.count !== Number(offAdv[1])) {
        bad("cross_line_agreement", `offense +${offAdv[1]} disagrees with ${o.box.hats.count} vs ${o.box.blk.count}`);
      }
    }
    // Pass-5 follow-up #2 (F07): on completed passes, headline receiver, decider receiver, and Snap-note receiver MUST agree!
    if (result.kind === "complete" && result.catcher && s.byId[result.catcher]) {
      const cLbl = s.byId[result.catcher].label;
      const intendedId = (play.ai && play.ai.threw && play.ai.threw.id) || (s.throwInfo && s.throwInfo.targetId) || null;
      const intendedLbl = intendedId && intendedId !== result.catcher && s.byId[intendedId] ? s.byId[intendedId].label : null;
      if (decPart === "THROW") {
        const cleanDec = decHeadline.replace(/^RPO pull,\s*/i, "");
        if (!cleanDec.startsWith(`${cLbl} `) && !cleanDec.startsWith(`${cLbl}(`) && !cleanDec.startsWith(`${cLbl},`)) {
          bad("cross_line_agreement", `headline catcher "${cLbl}" disagrees with THROW decider "${decHeadline}"`);
        }
        if (intendedLbl && /open by/i.test(decHeadline)) {
          bad("cross_line_agreement", `diverted catch (${cLbl} caught throw for ${intendedLbl}) must not quote intended target "open by": "${decHeadline}"`);
        }
        if (intendedLbl && !decHeadline.includes(`intended for ${intendedLbl}`)) {
          bad("cross_line_agreement", `diverted catch (${cLbl} caught throw for ${intendedLbl}) missing "intended for ${intendedLbl}": "${decHeadline}"`);
        }
      }
      if (intendedLbl && new RegExp(`(hit read \\d+|screen|throw|pass|route) to ${intendedLbl}\\b`, "i").test(notesBlob)) {
        bad("cross_line_agreement", `Snap note credits intended target "${intendedLbl}" instead of actual catcher "${cLbl}": ${notesBlob}`);
      }
    }

    // 6. snap_notes_record_truth: every Snap note in fb.reasons matches the snap record
    counts.snap_notes_record_truth += 1;
    if (result.kind === "run" && f.gained < 3 && /hit the gap it left/i.test(notesBlob)) {
      bad("snap_notes_record_truth", `run for ${f.gained} yd claimed "hit the gap it left": ${notesBlob}`);
    }
    if (/dropped under the throw/i.test(notesBlob)) {
      bad("snap_notes_record_truth", `ungrounded RPO prose "dropped under the throw": ${notesBlob}`);
    }
    if (/too few routes for the coverage/i.test(notesBlob) && f.tgtOpen && !f.throwaway) {
      bad("snap_notes_record_truth", `claimed "too few routes" when target was open (${result.why}): ${notesBlob}`);
    }
    if (/dropping into coverage/i.test(notesBlob) && (f.cov.pressure || m.defense.isMan(s.coverageKey))) {
      bad("snap_notes_record_truth", `claimed "dropping into coverage" vs ${f.cov.name}: ${notesBlob}`);
    }
    if (result.kind === "run" && play.run && play.run.roll && play.run.roll.broke && !/broke/i.test(notesBlob)) {
      bad("snap_notes_record_truth", `broken-tackle run missing broken-tackle note: ${notesBlob}`);
    }
    if (result.kind === "sack" && /blockers picked it up/i.test(notesBlob)) {
      bad("snap_notes_record_truth", `sack note claimed blockers picked it up: ${notesBlob}`);
    }
    // Pass-5 #1 (S43): pressured blitz throws (underPressure / muddy / hurried) must NOT claim "blockers picked it up"
    const ti = s.throwInfo;
    const thNow = play.ai && play.ai.threw;
    const pressuredThrow = !!(
      (ti && (ti.pressure === "muddy" || ti.pressure === "hurried")) ||
      (thNow && (thNow.why === "underPressure" || thNow.pressure === "muddy" || thNow.pressure === "hurried"))
    );
    if (pressuredThrow && /blockers picked it up/i.test(notesBlob)) {
      bad("snap_notes_record_truth", `pressured throw (${thNow?.why}/${ti?.pressure}) claimed blockers picked it up: ${notesBlob}`);
    }
    // Pass-5 #2: screenReasons uses rounded gained (>= 5 or firstDown), never contradicting a 5-yard completion
    if (hcPlay.type === "screen" && result.kind === "complete" && (f.gained >= 5 || f.isFirstDown)) {
      if (/sitting where the screen went|stayed with him|beat the block|rallied to it|front stayed home/i.test(notesBlob)) {
        bad("snap_notes_record_truth", `screen gaining ${f.gained} yd (1st=${f.isFirstDown}) printed negative screen note: ${notesBlob}`);
      }
    }
    // Pass-5 #5 (S30/S45) & Pass-6 R07: check actual visible Snap notes from panels.js supportingNotes()
    const visibleNotes = panelsMod.supportingNotes(fb);
    if (result.kind === "run" && o && visibleNotes.length === 0) {
      bad("snap_notes_record_truth", `run (${f.gained} yd, ${o.box.hats.count} vs ${o.box.blk.count}) left 0 visible Snap notes`);
    }
    const evenBoxNotes = visibleNotes.filter((r) => /\beven box\b/i.test(r.text));
    if (evenBoxNotes.length > 1) {
      bad("snap_notes_record_truth", `duplicate even-box notes survived panels.js dedup: ${evenBoxNotes.map((r) => r.text).join(" | ")}`);
    }

    // 7a. motion_record_truth: every motion claim verified against coverage man assignments, drawn positions,
    //     conserved side counts, peak travel, visible chip cleanliness (no counts), and zero double receiver names.
    counts.motion_record_truth += 1;
    const motionAlert = (fb.alerts || []).find((a) => a.tag === "Motion") || null;
    const motionNote = visibleNotes.find((r) => /^(man|zone|man \(passed off\)|man \(reset\)):/i.test(r.text)) || null;
    const covCountNote = visibleNotes.find((r) => /^Coverage alignment:/i.test(r.text)) || null;
    if (motionAlert && motionNote) {
      bad("motion_record_truth", `motion line duplicated in both alert and Snap notes: "${motionAlert.text}"`);
    }
    const motionText = motionAlert ? motionAlert.text : motionNote ? motionNote.text : null;
    if (!s.motion) {
      if (motionText) bad("motion_record_truth", `motion text printed when state.motion is null: "${motionText}"`);
      if (covCountNote) bad("motion_record_truth", `coverage split printed when state.motion is null: "${covCountNote.text}"`);
    } else {
      const preM = s.hc.preMotion;
      const postM = s.hc.postMotion;
      if (!preM || !postM) {
        bad("motion_record_truth", `state.motion active (${s.motion.type}) but preMotion/postMotion snapshot missing on state.hc`);
      } else {
        const moverId = s.motion.id;
        const whoLbl = s.byId[moverId] ? s.byId[moverId].label : null;
        const covIsMan = m.defense.isMan(s.coverageKey);
        const covDefs = s.defense.filter((d) => d.pos !== "DL" && d.pos !== "EDGE");
        const covTotal = covDefs.length;

        // 1) Visible chip must NEVER contain side counts ("left, ... right" or "→")
        if (motionAlert && (/left,\s*\d+\s*right|→/i.test(motionAlert.text))) {
          bad("motion_record_truth", `visible Motion chip must not carry side counts: "${motionAlert.text}"`);
        }

        // 1b) Visible Motion chip MUST name a traveling or shifted defender (never a bare "zone: nobody traveled" chip)
        if (motionAlert && !/\b(traveled with|shifted \d+\.\d yd)\b/.test(motionAlert.text)) {
          bad("motion_record_truth", `visible Motion chip names no defender: "${motionAlert.text}"`);
        }

        // 2) Drawn side counts must exist, be conserved (L + R === covTotal before AND after), and match drawn positions
        const preL = preM.defSides.L;
        const preR = preM.defSides.R;
        const postL = postM.defSides.L;
        const postR = postM.defSides.R;
        if (preL + preR !== covTotal || postL + postR !== covTotal) {
          bad("motion_record_truth", `side counts dropped defender(s): pre=${preL}+${preR} post=${postL}+${postR} vs covTotal=${covTotal}`);
        }
        if (preM.source !== "drawn" || postM.source !== "drawn") {
          bad("motion_record_truth", `motion snapshots must record drawn on-screen positions (pre=${preM.source}, post=${postM.source})`);
        }

        // Check any printed side counts anywhere in visible or collapsed notes
        const countTexts = [motionText, covCountNote ? covCountNote.text : null].filter(Boolean);
        for (const ct of countTexts) {
          const mOld = ct.match(/defense (\d+) left, (\d+) right → (\d+) and (\d+)/);
          if (mOld) {
            bad("motion_record_truth", `legacy non-conserved side-count wording "${mOld[0]}" in "${ct}"`);
          }
          const mNew = ct.match(/Coverage alignment: (\d+) left, (\d+) right → (\d+) left, (\d+) right \((\d+) coverage defenders\)/);
          if (mNew) {
            const [a, b, c, dCnt, tot] = [Number(mNew[1]), Number(mNew[2]), Number(mNew[3]), Number(mNew[4]), Number(mNew[5])];
            if (a + b !== tot || c + dCnt !== tot || tot !== covTotal || a !== preL || b !== preR || c !== postL || dCnt !== postR || (a === c && b === dCnt)) {
              bad("motion_record_truth", `coverage alignment counts mismatch "${mNew[0]}" vs (${preL},${preR}->${postL},${postR}, tot=${covTotal})`);
            }
          }
        }

        // 3) Check peakDist exists on postMotion snapshot
        const missingPeak = covDefs.some((d) => !postM.def[d.id] || !Number.isFinite(postM.def[d.id].peakDist));
        if (missingPeak) {
          bad("motion_record_truth", `postMotion missing peakDist on coverage defenders`);
        }

        // 4) Determine true man traveler from followerId OR shift man-assignment continuity
        const preMan = covDefs.find((d) => preM.def[d.id]?.assign?.t === "man" && preM.def[d.id]?.assign?.targetId === moverId) || null;
        const postMan = covDefs.find((d) => postM.def[d.id]?.assign?.t === "man" && postM.def[d.id]?.assign?.targetId === moverId) || null;
        let travelerId = s.motion.followerId || null;
        if (!travelerId && s.motion.type === "shift" && preMan && postMan && preMan.id === postMan.id) {
          const p0 = preM.def[preMan.id];
          const p1 = postM.def[preMan.id];
          if (p0 && p1 && Math.hypot(p1.x - p0.x, p1.y - p0.y) >= 3.0) travelerId = preMan.id;
        }
        const travelerRole = travelerId && s.byId[travelerId] ? normRole(s.byId[travelerId].role) : null;
        const bump = !!s.motion.bump;

        const targetCovIds = new Set();
        const tiM = s.throwInfo;
        const tSnapM = !f.divertedCatch && tiM && tiM.targetId && tiM.readSnapshot ? tiM.readSnapshot.find((x) => x.id === tiM.targetId) : null;
        const tgtLblM = tSnapM && s.byId[tiM.targetId] ? s.byId[tiM.targetId].label : null;
        if (tSnapM) {
          if (tSnapM.near) targetCovIds.add(tSnapM.near);
          if (tSnapM.contest) targetCovIds.add(tSnapM.contest);
        }

        const dirOf = (p0, p1) => {
          const dx = p1.x - p0.x;
          const inward = Math.abs(p1.x - s.ballX) - Math.abs(p0.x - s.ballX);
          if ((p0.x - s.ballX) * (p1.x - s.ballX) < 0 && Math.abs(dx) >= 4) return "across";
          if (inward <= -2.0) return "inside";
          if (inward >= 2.0) return "outside";
          return "across";
        };
        const moved = [];
        for (const d of covDefs) {
          const p0 = preM.def[d.id];
          const p1 = postM.def[d.id];
          if (!p0 || !p1) continue;
          const dist = Math.hypot(p1.x - p0.x, p1.y - p0.y);
          if (dist >= 2.0) {
            moved.push({ id: d.id, role: normRole(d.role), dist, dir: dirOf(p0, p1), onTarget: targetCovIds.has(d.id) });
          }
        }
        moved.sort((a, b) => (b.onTarget ? 1 : 0) - (a.onTarget ? 1 : 0) || b.dist - a.dist);
        const primary = moved[0] || null;
        const sidesChanged = preL !== postL || preR !== postR;

        const expectAny = !!(travelerId || bump || moved.length > 0 || sidesChanged);
        // Changed side counts alone MUST NOT promote the Motion chip: show it ONLY for a
        // traveling man, a defender who moved >= 3 yd, or one who ended on target.
        const expectMattered = !!(
          travelerId ||
          (primary && (primary.onTarget || primary.dist >= 3.0))
        );

        if (!expectAny) {
          if (motionText) bad("motion_record_truth", `expected silent motion when nothing moved, got "${motionText}"`);
        } else if (!motionText) {
          bad("motion_record_truth", `expected motion line (traveler=${travelerId}, covIsMan=${covIsMan}, topMove=${primary ? `${primary.role}:${primary.dist.toFixed(1)}` : "none"}), got none`);
        } else {
          // 5) Tell MUST NEVER contradict the coverage named on the card!
          if (covIsMan && /^zone:/i.test(motionText)) {
            bad("motion_record_truth", `man coverage (${s.coverageKey}) mislabeled as zone: "${motionText}"`);
          }
          if (!covIsMan && /^man\b/i.test(motionText)) {
            bad("motion_record_truth", `zone coverage (${s.coverageKey}) mislabeled as man: "${motionText}"`);
          }
          if (travelerId && !motionText.startsWith(`man: ${travelerRole} traveled with ${whoLbl}`)) {
            bad("motion_record_truth", `traveler tell mismatch: "${motionText}" (expected "man: ${travelerRole} traveled with ${whoLbl}")`);
          }

          // 6) No receiver named twice in one motion line ("traveled with H, onto H")
          for (const lbl of ["X", "Y", "Z", "H", "F", "RB"]) {
            const hits = motionText.match(new RegExp(`\\b${lbl}\\b`, "g"));
            if (hits && hits.length > 1) {
              bad("motion_record_truth", `receiver "${lbl}" named ${hits.length} times in motion line: "${motionText}"`);
            }
          }

          // 7) Shifted defender distance & direction match record
          const mShift = motionText.match(/\b([A-Z]+) shifted (\d+\.\d) yd (inside|outside|across)/);
          if (mShift) {
            const [, roleStr, distStr, dirStr] = mShift;
            const match = moved.find((x) => x.role === roleStr && x.dist.toFixed(1) === distStr && x.dir === dirStr);
            if (!match) {
              bad("motion_record_truth", `shift claim "${mShift[0]}" not substantiated by record moved=${JSON.stringify(moved)}`);
            }
          }

          // 8) "onto X" prints ONLY when named defender is near/contest on release target
          const mOnto = motionText.match(/\bonto ([A-Z0-9]+)\b/);
          if (mOnto) {
            const claimedTgt = mOnto[1];
            const okDef = !travelerId && !!(primary && primary.onTarget);
            if (!okDef || claimedTgt !== tgtLblM) {
              bad("motion_record_truth", `"onto ${claimedTgt}" unsubstantiated (tgtLbl=${tgtLblM}, okDef=${okDef}): "${motionText}"`);
            }
          }

          // 9) Placement check: mattered (incl. EVERY man traveler!) -> visible Motion alert unless Sub+Scouted took both slots
          const highPriorityCount = (fb.alerts || []).filter((a) => a.tag === "Sub" || a.tag === "Scouted").length;
          if (expectMattered && highPriorityCount < 2) {
            if (!motionAlert) bad("motion_record_truth", `material motion (traveler=${!!travelerId}) should be visible Motion alert, was in notes: "${motionText}"`);
          } else if (!expectMattered) {
            if (motionAlert) bad("motion_record_truth", `minor motion should be collapsed Snap note, not visible alert: "${motionText}"`);
            if (!motionNote || visibleNotes[0] !== motionNote) {
              bad("motion_record_truth", `minor motion note should be top collapsed Snap note (visibleNotes=${JSON.stringify(visibleNotes.map((x) => x.text))})`);
            }
          } else if (expectMattered && highPriorityCount >= 2) {
            if (motionAlert) bad("motion_record_truth", `Motion alert must sit below Sub + Scouted within 2-alert height budget`);
            if (!motionNote) bad("motion_record_truth", `demoted Motion fact missing from Snap notes when Sub + Scouted filled alerts`);
          }
        }
      }
    }

    // 7. no_banned_metaphor_or_prose: zero metaphor/intent strings in decider or headline; no false completion/depth notes
    counts.no_banned_metaphor_or_prose += 1;
    if (BANNED_DECIDER_RE.test(`${fb.headline.text} | ${decHeadline}`)) {
      bad("no_banned_metaphor_or_prose", `banned prose in headline/decider: "${fb.headline.text} | ${decHeadline}"`);
    }
    if (result.kind === "complete" && /didn't connect|missed off target|the throw missed|dropped an open|overthrew|sailed uncatchable/i.test(allBlob)) {
      bad("no_banned_metaphor_or_prose", `completed pass described as incompletion: ${allBlob}`);
    }
    if (result.kind === "incomplete" && /The quarterback hit read \d/i.test(allBlob)) {
      bad("no_banned_metaphor_or_prose", `incompletion note claimed QB hit read: ${allBlob}`);
    }
    if (/The deep (shallow|stick|flat|slant|hitch|checkdown|screen|arrow|whip|snag|quick out|speed out)/i.test(allBlob)) {
      bad("no_banned_metaphor_or_prose", `called short route deep: ${allBlob}`);
    }

    // 5. box_and_rush_counts: blurb rush count & run notes match actual numbers
    counts.box_and_rush_counts += 1;
    if (o && o.box.hats.count !== 6 && /six in the box/i.test(allBlob)) {
      bad("box_and_rush_counts", `said "six in the box" when hats=${o.box.hats.count}`);
    }
    if (fb.defense.rushers && fb.defense.rushers < 6 && /Six rushers|six or more/i.test(fb.defense.blurb)) {
      bad("box_and_rush_counts", `rushers=${fb.defense.rushers} contradicts blurb "${fb.defense.blurb}"`);
    }

    // 6. run_pass_lean: playing-run vs playing-pass claims match defense.pRun & never contradict
    counts.run_pass_lean += 1;
    const claimsRunLean = /Punish (the Base run box|them playing run)/i.test(visibleBlob);
    const claimsPassLean = /he was playing pass|playing pass first/i.test(visibleBlob);
    if (claimsRunLean && (defense.pRun ?? 0.5) < 0.55) {
      bad("run_pass_lean", `claimed playing run with pRun=${defense.pRun.toFixed(2)}: ${visibleBlob}`);
    }
    if (claimsRunLean && claimsPassLean) {
      bad("run_pass_lean", `card says both playing pass and punish playing run: ${visibleBlob}`);
    }
    if (/(Nickel|Dime) run box|light base box/i.test(allBlob)) {
      bad("run_pass_lean", `bad box personnel label: ${allBlob}`);
    }
    if (sit.isTwoPt && /\b1st down\b/i.test(fb.defense.why.join(" "))) {
      bad("run_pass_lean", `2-pt try defense.why says "1st down": ${fb.defense.why.join(" | ")}`);
    }

    // 7. built_verdict_and_notes: unified verdict, "call it again" vs counter, Beat-it includes beaten cov, aligned notes
    counts.built_verdict_and_notes += 1;
    if ((fb.letter === "A" || fb.letter === "B") && fb.counter.show) {
      bad("built_verdict_and_notes", `counter shown on ${fb.letter} grade`);
    }
    if ((fb.letter === "A" || fb.letter === "B") && !fb.won && !/call it again/i.test(fb.verdict)) {
      bad("built_verdict_and_notes", `A/B miss verdict missing "call it again": "${fb.verdict}"`);
    }
    if (!fb.run && fb.built.badge === "Beat it" && fb.built.target !== "heavy pressure and man coverage" && fb.built.target !== "off coverage") {
      const covLbl = m.install.COV_LABELS[s.coverageKey];
      if (!fb.built.target.includes(covLbl)) bad("built_verdict_and_notes", `Beat it target "${fb.built.target}" omits "${covLbl}"`);
    }
    if (fb.letter === "C" && fb.won && fb.decider && fb.decider.tone === "good") {
      bad("built_verdict_and_notes", `winning C card has green decider tone arguing with TOSS-UP`);
    }
    if (/%/.test(fb.built.line)) bad("built_verdict_and_notes", `built.line repeats %: ${fb.built.line}`);
    if (fb.letter === "A" || fb.letter === "B") {
      if (!fb.reasons.some((r) => r.tone === "good")) bad("built_verdict_and_notes", `${fb.letter} grade lacks good bullet`);
      if (fb.won && fb.reasons.some((r) => r.tone === "bad")) bad("built_verdict_and_notes", `${fb.letter} win has bad bullet`);
    }
    if (fb.letter === "D") {
      if (!fb.reasons.some((r) => r.tone === "bad")) bad("built_verdict_and_notes", `D grade lacks bad bullet`);
      if (fb.reasons.some((r) => r.tone === "good")) bad("built_verdict_and_notes", `D grade has good bullet`);
    }

    // 8. counter_legality_and_situation: every shown counter fits down/distance/clock, personnel, and conceptBeats
    counts.counter_legality_and_situation += 1;
    if (fb.counter.show) {
      const ct = fb.counter.text;
      const twoMin = (sit.quarter === 2 && sit.clock <= 150) || (sit.quarter === 4 && sit.clock <= 180 && (sit.margin ?? 0) <= 0);
      const longDown = (sit.down === 3 && sit.togo >= 7) || (sit.down === 4 && sit.togo >= 4);
      const noRunSpot = longDown || twoMin || call.tempo === "hurry" || result.kind === "run";
      if (noRunSpot && (/^Run /i.test(ct) || /\battack runs\b/i.test(ct))) {
        bad("counter_legality_and_situation", `suggested running in no-run spot (${sit.down}&${sit.togo} Q${sit.quarter} ${sit.clock}s tempo=${call.tempo}): "${ct}"`);
      }
      const forms = m.offense.formationsFor(call.personnel);
      for (const [name, p] of allPlayNames.entries()) {
        if (m.install.isRun(p)) continue;
        const esc = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        if (new RegExp(`\\b${esc}\\b`).test(ct)) {
          if (!m.defense.conceptBeats(p.concept, s.coverageKey, sit)) {
            bad("counter_legality_and_situation", `counter named "${name}" which fails conceptBeats vs ${s.coverageKey}`);
          }
          if (!forms.some((fDef) => !m.call.playAllowed(p, fDef))) {
            bad("counter_legality_and_situation", `counter named "${name}" illegal for ${call.personnel}`);
          }
        }
      }
    }

    // 9. alerts_and_pending_truth: actionable alerts never hidden; pending strictly neutral and matches headline text+tone
    counts.alerts_and_pending_truth += 1;
    if (pend) {
      if (
        pend.decider.part !== "GRADING" ||
        pend.built.badge !== "Grading" ||
        pend.counter.show !== false ||
        pend.headline.text !== fb.headline.text ||
        pend.headline.tone !== fb.headline.tone
      ) {
        bad(
          "alerts_and_pending_truth",
          `pending mismatch (dec=${pend.decider.part}, badge=${pend.built.badge}, counter=${pend.counter.show}, ph="${pend.headline.text}/${pend.headline.tone}" vs fh="${fb.headline.text}/${fb.headline.tone}")`
        );
      }
    }
    const alertBlob = fb.alerts.map((a) => a.text).join(" ").toLowerCase();
    if (defense.seen >= 1 && !/seen/.test(alertBlob)) {
      bad("alerts_and_pending_truth", `repeat warning hidden (seen=${defense.seen})`);
    }
    const cid = result.kind === "run" ? s.byRole?.rb?.id : result.catcher || (s.throwInfo && s.throwInfo.targetId) || (play.ai && play.ai.threw && play.ai.threw.id);
    const tiredMan = cid && s.byId[cid] && s.byId[cid].hc && s.byId[cid].hc.energy < 55;
    if (tiredMan && !/gassed/.test(alertBlob)) {
      bad("alerts_and_pending_truth", `gassed player warning hidden`);
    }

    // 10. called_play_name_matches_header: every mention of the called play on the card matches the header's fitted play name
    counts.called_play_name_matches_header += 1;
    if (!hcPlay.custom) {
      const conceptTok = fb.call.tokens.find((t) => t.kind === "concept");
      const headerPlayName = conceptTok
        ? m.install.isRun(hcPlay)
          ? conceptTok.text.replace(/^(?:18|19)\s+/, "").replace(/\s+(?:Right|Left)$/, "")
          : conceptTok.text
        : hcPlay.name;
      if (fb.call.playName !== headerPlayName) {
        bad("called_play_name_matches_header", `fb.call.playName "${fb.call.playName}" !== header "${headerPlayName}"`);
      }
      if (pend && pend.call.playName !== headerPlayName) {
        bad("called_play_name_matches_header", `pend.call.playName "${pend.call.playName}" !== header "${headerPlayName}"`);
      }
      const calledTexts = [
        fb.headline.text,
        fb.verdict,
        fb.built.line,
        ...(fb.decider ? [fb.decider.part, fb.decider.headline] : []),
        ...fb.alerts.map((a) => a.text),
        fb.defense.blurb,
        ...fb.defense.why,
        ...fb.reasons.map((r) => r.text),
      ];
      if (hcPlay.name !== headerPlayName) {
        const rawEsc = hcPlay.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const rawRe = new RegExp(`\\b${rawEsc}\\b`);
        for (const txt of calledTexts) {
          if (rawRe.test(txt)) {
            bad("called_play_name_matches_header", `raw name "${hcPlay.name}" leaked into card text (header is "${headerPlayName}"): "${txt}"`);
          }
        }
      }
      const namePatterns = [
        /^DC has seen (.+?) (?:once|\d+ times) here/,
        /^He has seen (.+?) from this formation /,
        /^Over \d+ (?:replays|tries): (?:even against [^,]+, |needing \d+ yd kept )?(.+?) (?:only )?(?:won|converted|ahead of par)\b/,
        / is a look (.+?) beats:/,
        /^(.+?) held up against [^:]+: it won /,
        /^(.+?) into .+ is close to a coin flip:/,
        / takes? (.+?) away:/,
        /^(.+?) beat [^:]+: it won /,
      ];
      for (const txt of calledTexts) {
        for (const re of namePatterns) {
          const match = txt.match(re);
          if (match && match[1] !== headerPlayName) {
            bad("called_play_name_matches_header", `card text named "${match[1]}", expected header "${headerPlayName}": "${txt}"`);
          }
        }
      }
      if (result.kind === "run" && hcPlay.type !== "rpo" && !fb.twoPt && !fb.headline.text.startsWith("Fumble")) {
        if (!fb.headline.text.includes(headerPlayName)) {
          bad("called_play_name_matches_header", `run headline "${fb.headline.text}" missing header play name "${headerPlayName}"`);
        }
      }
    }
  }

  // --- Part A: 400 live snaps across all 5 playbooks (80 each) ---
  const SITS = [
    { down: 1, togo: 10, los: 25, ballX: 160 / 6, quarter: 1, clock: 840, margin: 0 },
    { down: 2, togo: 6, los: 40, ballX: 160 / 6, quarter: 1, clock: 620, margin: 0 },
    { down: 2, togo: 1, los: 45, ballX: 160 / 6, quarter: 1, clock: 500, margin: 0 },
    { down: 3, togo: 7, los: 42, ballX: 160 / 6, quarter: 1, clock: 480, margin: 0 },
    { down: 3, togo: 8, los: 38, ballX: 160 / 6, quarter: 2, clock: 390, margin: 0 },
    { down: 3, togo: 9, los: 38, ballX: 160 / 6, quarter: 2, clock: 360, margin: -3 },
    { down: 3, togo: 12, los: 30, ballX: 160 / 6, quarter: 3, clock: 440, margin: 0 },
    { down: 4, togo: 10, los: 48, ballX: 160 / 6, quarter: 4, clock: 100, margin: -4 },
    { down: 1, togo: 10, los: 32, ballX: 160 / 6, quarter: 2, clock: 95, margin: -3 },
    { down: 1, togo: 2, los: 98, ballX: 160 / 6, quarter: 4, clock: 45, margin: -2, isTwoPt: true },
  ];

  let liveSnaps = 0;
  for (const book of m.install.PLAYBOOK_ORDER) {
    const inst = m.install.installFor(book);
    const dc = m.defenseAi.createCoordinator(m.random.createRng(`audit3:${book}`));
    const rosterTeam = m.roster.createTeam();
    const passPlays = inst.plays.filter((p) => !m.install.isRun(p));
    const runPlays = inst.plays.filter((p) => m.install.isRun(p));
    const allPlayNames = new Map(inst.plays.map((p) => [p.name, p]));

    for (let idx = 0; idx < 80; idx++) {
      const sit = SITS[idx % SITS.length];
      let call;
      if (idx % 7 === 0) {
        const base = C.createCustomCall(book, { personnel: "11", shell: "doubles", qb: "gun" });
        if (idx % 21 === 0) call = C.applyActionChange(base, "screen");
        else if (idx % 14 === 0) call = C.stepRouteDepth(C.applyHalfFieldTemplate(base, { frontPair: "smash", backPair: "slantFlat", backJob: "checkdown" }), "f2", 2);
        else call = C.setCustomRoute(base, "f1", "post");
      } else if (idx % 5 === 0) {
        const rp = runPlays[idx % runPlays.length];
        const pers = idx % 10 === 0 ? "21" : "11";
        const form = m.offense.formationsFor(pers).find((fDef) => !m.call.playAllowed(rp, fDef)) || m.offense.formationsFor(pers)[0];
        call = m.call.normalizeCall({ book, personnel: pers, formation: form, dir: idx % 2 ? 1 : -1, play: rp.id, tempo: idx % 15 === 0 && !sit.isTwoPt ? "hurry" : "normal" });
      } else {
        const pp = idx % 4 === 1 ? passPlays[0] : passPlays[idx % passPlays.length];
        const form = (pp.formations && pp.formations[0]) || "gunDoubles";
        const pers = m.offense.FORMATIONS[form].personnel;
        const tempo = idx % 9 === 0 && !sit.isTwoPt ? "hurry" : "normal";
        call = m.call.normalizeCall({ book, personnel: pers, formation: form, dir: idx % 2 ? 1 : -1, play: pp.id, tempo });
      }

      const defense = m.defenseAi.callDefense(dc, sit, call, m.knobs.KNOBS, { hurry: call.tempo === "hurry" && idx > 0 });
      const lu = m.roster.lineupFor(rosterTeam, m.call.formDefOf(call));
      for (const k of Object.keys(rosterTeam.energy)) rosterTeam.energy[k] = idx % 17 === 0 ? 38 : 95;
      const spec = { call, defense, sit, seed: `aud3:${book}:${idx}`, team: rosterTeam, lineup: lu };
      const play = m.snap.createPlay(spec);
      const result = m.snap.runToEnd(play);
      const drive = D.newDrive({ name: "audit", quarter: sit.quarter, clock: sit.clock, los: sit.los, down: sit.down, togo: sit.togo, timeouts: 2 });
      const entry = sit.isTwoPt
        ? {
            before: sit,
            result,
            gained: Math.round(m.snap.gainOf(result)),
            firstDown: false,
            td: m.snap.isSuccess(result, sit),
            turnover: result.kind === "int" || !!result.turnover,
            isTwoPt: true,
            tryRes: { good: m.snap.isSuccess(result, sit), note: m.snap.isSuccess(result, sit) ? "Converted." : "Failed." },
          }
        : D.applyPlay(drive, result, { call });
      const grade = m.snap.gradeCall(spec, 4);
      const pend = m.feedback.pendingExplain(play, entry, 4);
      const fb = m.feedback.explain(play, entry, grade);
      m.defenseAi.recordPlay(dc, sit, call, defense, { kind: result.kind, yards: m.snap.gainOf(result), success: fb.won });
      liveSnaps += 1;

      auditCard(`${book}#${idx} (${call.personnel} ${fb.call.playName} vs ${fb.defense.personnel} ${fb.defense.coverage} ${sit.down}&${sit.togo}${sit.isTwoPt ? " 2PT" : ""})`, {
        play,
        entry,
        grade,
        pend,
        fb,
        call,
        defense,
        sit,
        allPlayNames,
      });
    }
  }

  // --- Part B: Synthetic matrix covering EVERY result kind x down/distance/clock edge + Pass-2 & Pass-3 regressions ---
  const shan = m.install.installFor("shanahan");
  const shanNames = new Map(shan.plays.map((p) => [p.name, p]));
  const mcvay = m.install.installFor("mcvay");
  const mcvayNames = new Map(mcvay.plays.map((p) => [p.name, p]));
  const johnson = m.install.installFor("johnson");
  const johnsonNames = new Map(johnson.plays.map((p) => [p.name, p]));
  const reid = m.install.installFor("reid");
  const reidNames = new Map(reid.plays.map((p) => [p.name, p]));

  const gA = { n: 12, yards: 9.0, success: 0.75, sack: 0, int: 0, comp: 0.83 };
  const gB = { n: 12, yards: 6.4, success: 0.58, sack: 0, int: 0, comp: 0.75 };
  const gC = { n: 12, yards: 4.5, success: 0.42, sack: 0, int: 0, comp: 0.58 };
  const gD = { n: 12, yards: 1.5, success: 0.08, sack: 0.17, int: 0.08, comp: 0.25 };

  let synthCases = 0;
  function runSynth(tag, { book = "shanahan", call, def, sit, seed = 1001, grade = gD, mutate, expectedId = null, expectedTone = null }) {
    const names = book === "mcvay" ? mcvayNames : book === "johnson" ? johnsonNames : book === "reid" ? reidNames : shanNames;
    const p = m.snap.createPlay({ call, defense: def, sit, seed });
    m.snap.runToEnd(p);
    if (mutate) mutate(p);
    let entry;
    if (sit.isTwoPt) {
      const ok = !!(p.result.td || (m.snap.gainOf(p.result) >= (sit.togo ?? 2) && p.result.kind !== "int" && !p.result.turnover));
      entry = {
        before: sit,
        result: p.result,
        gained: Math.round(m.snap.gainOf(p.result)),
        firstDown: false,
        td: ok,
        turnover: p.result.kind === "int" || !!p.result.turnover,
        isTwoPt: true,
        tryRes: { good: ok, note: ok ? "2-point conversion good (+2)." : "2-point conversion failed." },
      };
    } else {
      const drive = D.newDrive({ name: "synth", quarter: sit.quarter, clock: sit.clock, los: sit.los, down: sit.down, togo: sit.togo, timeouts: 2, us: sit.margin > 0 ? 17 : 10, them: 14 });
      entry = D.applyPlay(drive, p.result, { call });
    }
    const pend = m.feedback.pendingExplain(p, entry, 12);
    const fb = m.feedback.explain(p, entry, grade);
    if (expectedId === "NULL") assert.equal(fb.decider, null, `${tag}: expected null decider, got ${JSON.stringify(fb.decider)}`);
    else if (expectedId) assert.equal(fb.decider && fb.decider.id, expectedId, `${tag}: expected decider ${expectedId}, got ${JSON.stringify(fb.decider)}`);
    if (expectedTone) assert.equal(fb.headline.tone, expectedTone, `${tag}: expected headline tone ${expectedTone}, got ${fb.headline.tone} ("${fb.headline.text}")`);
    auditCard(tag, { play: p, entry, grade, pend, fb, call, defense: def, sit, allPlayNames: names });
    synthCases += 1;
    return fb;
  }

  const cDrop = m.call.normalizeCall({ book: "shanahan", personnel: "11", formation: "gunDoubles", dir: 1, play: "dagger-stick" });
  const cRun = m.call.normalizeCall({ book: "shanahan", personnel: "21", formation: "ucBrown", dir: 1, play: "wide-zone" });
  const cScreen = m.call.normalizeCall({ book: "shanahan", personnel: "11", formation: "gunTrey", dir: 1, play: "jet-sweep-rb-screen" });
  const cRpo = m.call.normalizeCall({ book: "reid", personnel: "11", formation: "gunDoubles", dir: 1, play: reid.plays.find((p) => p.type === "rpo").id });
  let cCustom = C.createCustomCall("shanahan", { personnel: "11", shell: "doubles", qb: "gun" });
  cCustom = C.setCustomRoute(C.setCustomRoute(cCustom, "f2", "whip"), "f1", "bubble");

  // 1. SAFETY: run safety (S31 Still #93), dropback sack safety (Still #94), screen sack safety
  runSynth("SYN-safety-run-own1", {
    call: cRun,
    def: neutral({ coverage: "cover3", personnel: "nickel", pRun: 0.72 }),
    sit: { down: 3, togo: 10, los: 1, ballX: 160 / 6, quarter: 2, clock: 400, margin: 0 },
    grade: gD,
    expectedId: "SAFETY",
    expectedTone: "bad",
    mutate: (p) => { p.result = { kind: "run", yards: -2, t: 1.8 }; },
  });
  runSynth("SYN-safety-dropback-sack-own3", {
    call: cDrop,
    def: neutral({ coverage: "cover1Dog", personnel: "nickel", pRun: 0.25 }),
    sit: { down: 3, togo: 8, los: 3, ballX: 160 / 6, quarter: 1, clock: 600, margin: 0 },
    grade: gD,
    expectedId: "SAFETY",
    expectedTone: "bad",
    mutate: (p) => { p.ai.threw = null; p.result = { kind: "sack", yards: -8, t: 2.1 }; },
  });
  runSynth("SYN-safety-screen-sack-own2", {
    call: cScreen,
    def: neutral({ coverage: "fireZone", personnel: "nickel", pRun: 0.25 }),
    sit: { down: 2, togo: 10, los: 2, ballX: 160 / 6, quarter: 3, clock: 500, margin: 0 },
    grade: gD,
    expectedId: "SAFETY",
    expectedTone: "bad",
    mutate: (p) => { p.ai.threw = null; p.result = { kind: "sack", yards: -5, t: 1.9 }; },
  });

  // 2. TURNOVER: regular INT, pass pick-six, screen pick-six, dropback strip-sack, screen strip-sack, run fumble
  runSynth("SYN-int-regular", {
    call: cDrop,
    def: neutral({ coverage: "cover3", personnel: "nickel", pRun: 0.3 }),
    sit: SIT,
    grade: gD,
    expectedId: "TURNOVER_INT",
    expectedTone: "bad",
    mutate: (p) => {
      const r = p.state.reads[0] ? p.state.byId[p.state.reads[0].id] : p.state.byRole.f1;
      p.ai.threw = { id: r.id, why: "read", real: 0.25 };
      p.state.throwInfo = { t: 2.1, targetId: r.id, throwaway: false, pressure: "clean", readSnapshot: [{ id: r.id, label: r.label, readNum: 1, sep: 0.7, depth: 10, open: 0.25 }] };
      p.result = { kind: "int", yards: 0, turnover: true, t: 2.6 };
    },
  });
  runSynth("SYN-pick6-pass", {
    call: cDrop,
    def: neutral({ coverage: "cover2", personnel: "nickel", pRun: 0.3 }),
    sit: SIT,
    grade: gD,
    expectedId: "TURNOVER_INT",
    expectedTone: "bad",
    mutate: (p) => {
      const r = p.state.reads[0] ? p.state.byId[p.state.reads[0].id] : p.state.byRole.f1;
      p.ai.threw = { id: r.id, why: "read", real: 0.2 };
      p.state.throwInfo = { t: 1.9, targetId: r.id, throwaway: false, pressure: "clean", readSnapshot: [{ id: r.id, label: r.label, readNum: 1, sep: 0.6, depth: 8, open: 0.2 }] };
      p.result = { kind: "int", yards: 0, pick6: true, turnover: true, t: 2.5 };
    },
  });
  runSynth("SYN-pick6-screen", {
    call: cScreen,
    def: neutral({ coverage: "cover3", personnel: "nickel", pRun: 0.3 }),
    sit: SIT,
    grade: gD,
    expectedId: "TURNOVER_INT",
    expectedTone: "bad",
    mutate: (p) => {
      const rb = p.state.byRole.rb;
      p.ai.threw = { id: rb.id, why: "read", real: 0.3 };
      p.state.throwInfo = { t: 1.5, targetId: rb.id, throwaway: false, pressure: "clean", readSnapshot: [{ id: rb.id, label: rb.label, readNum: 1, sep: 0.8, depth: -1, open: 0.3 }] };
      p.result = { kind: "int", yards: 0, pick6: true, turnover: true, t: 2.1 };
    },
  });
  runSynth("SYN-strip-sack-dropback", {
    call: cDrop,
    def: neutral({ coverage: "cover1Dog", personnel: "nickel", pRun: 0.25 }),
    sit: SIT,
    grade: gD,
    expectedId: "TURNOVER_FUMBLE",
    expectedTone: "bad",
    mutate: (p) => { p.ai.threw = null; p.result = { kind: "sack", yards: -7, turnover: true, t: 1.8 }; },
  });
  runSynth("SYN-strip-sack-screen", {
    call: cScreen,
    def: neutral({ coverage: "fireZone", personnel: "nickel", pRun: 0.25 }),
    sit: SIT,
    grade: gD,
    expectedId: "TURNOVER_FUMBLE",
    expectedTone: "bad",
    mutate: (p) => { p.ai.threw = null; p.result = { kind: "sack", yards: -6, turnover: true, t: 1.9 }; },
  });
  runSynth("SYN-fumble-run", {
    call: cRun,
    def: neutral({ coverage: "cover3", personnel: "base", pRun: 0.65 }),
    sit: SIT,
    grade: gC,
    expectedId: "TURNOVER_FUMBLE",
    expectedTone: "bad",
    mutate: (p) => { p.result = { kind: "run", yards: 4, turnover: true, t: 2.2 }; },
  });

  // 3. Terminal/clock/downs/2pt/non-dropback-sack/scramble:
  //    PRIMARY fact templates (PROTECTION/BOX/THROW) stay in the decider slot with terminal tags;
  //    RESULT_TERMINAL handles ONLY non-dropback sacks & QB scrambles.
  runSynth("SYN-half-expired-S03", {
    call: cDrop,
    def: neutral({ coverage: "cover3", personnel: "nickel", pRun: 0.25 }),
    sit: { down: 2, togo: 10, los: 40, ballX: 160 / 6, quarter: 2, clock: 4, margin: -3 },
    grade: gB,
    expectedId: "THROW_COMPLETE",
    expectedTone: "info",
    mutate: (p) => {
      const rb = p.state.byRole.rb;
      p.ai.threw = { id: rb.id, why: "checkdown", real: 0.85 };
      p.result = { kind: "complete", yards: 6, catcher: rb.id, t: 3.0 };
    },
  });
  runSynth("SYN-q4-expired-trailing", {
    call: cDrop,
    def: neutral({ coverage: "cover4", personnel: "dime", pRun: 0.08 }),
    sit: { down: 4, togo: 10, los: 45, ballX: 160 / 6, quarter: 4, clock: 3, margin: -4 },
    grade: gD,
    expectedId: "THROW_INCOMPLETE",
    expectedTone: "info",
    mutate: (p) => {
      const r = p.state.byRole.f1;
      p.state.protection = { ...(p.state.protection || {}), free: [] };
      p.ai.threw = { id: r.id, why: "read", real: 0.4 };
      p.result = { kind: "incomplete", why: "broken up", yards: 0, t: 3.0 };
    },
  });
  runSynth("SYN-q4-expired-leading-run", {
    call: cRun,
    def: neutral({ coverage: "cover3", personnel: "base", pRun: 0.8 }),
    sit: { down: 3, togo: 5, los: 55, ballX: 160 / 6, quarter: 4, clock: 3, margin: 4 },
    grade: gC,
    expectedId: "BOX",
    expectedTone: "good",
    mutate: (p) => { p.result = { kind: "run", yards: 2, t: 3.0 }; },
  });
  runSynth("SYN-4th-stop-complete-S46", {
    call: cDrop,
    def: neutral({ coverage: "cover2", personnel: "dime", pRun: 0.05 }),
    sit: { down: 4, togo: 10, los: 55, ballX: 160 / 6, quarter: 3, clock: 400, margin: -3 },
    grade: gD,
    expectedId: "THROW_COMPLETE",
    expectedTone: "bad",
    mutate: (p) => {
      const r = p.state.byRole.f2 || p.state.reads[0];
      p.ai.threw = { id: r.id, why: "read", real: 0.8 };
      p.result = { kind: "complete", yards: 3, catcher: r.id, t: 1.4 };
    },
  });
  runSynth("SYN-4th-stop-rpo-pull-S60", {
    book: "reid",
    call: cRpo,
    def: neutral({ coverage: "cover1Blitz", personnel: "base", pRun: 0.7 }),
    sit: { down: 4, togo: 1, los: 60, ballX: 160 / 6, quarter: 3, clock: 500, margin: 0 },
    grade: gC,
    expectedId: "THROW_INCOMPLETE",
    expectedTone: "bad",
    mutate: (p) => {
      const r = p.state.reads[0] ? p.state.byId[p.state.reads[0].id] : p.state.byRole.f1;
      p.ai.threw = { id: r.id, why: "rpo", real: 0.8 };
      p.state.protection = { free: ["d_EDGE"] };
      p.result = { kind: "incomplete", why: "uncatchable", yards: 0, t: 1.5 };
    },
  });
  runSynth("SYN-screen-sack-3rd10", {
    call: cScreen,
    def: neutral({ coverage: "fireZone", personnel: "nickel", pRun: 0.15 }),
    sit: { down: 3, togo: 10, los: 35, ballX: 160 / 6, quarter: 2, clock: 450, margin: 0 },
    grade: gD,
    expectedId: "RESULT_TERMINAL",
    expectedTone: "bad",
    mutate: (p) => { p.ai.threw = null; p.result = { kind: "sack", yards: -6, t: 2.0 }; },
  });
  runSynth("SYN-scramble-win-vs-blitz", {
    call: cDrop,
    def: neutral({ coverage: "cover1Blitz", personnel: "nickel", pRun: 0.2 }),
    sit: SIT,
    grade: gA,
    expectedId: "RESULT_TERMINAL",
    expectedTone: "good",
    mutate: (p) => {
      p.state.protection = { ...(p.state.protection || {}), free: [] };
      p.ai.threw = null;
      p.result = { kind: "scramble", yards: 14, t: 2.9 };
    },
  });
  runSynth("SYN-scramble-short-3rd10", {
    call: cDrop,
    def: neutral({ coverage: "cover4", personnel: "dime", pRun: 0.1 }),
    sit: { down: 3, togo: 10, los: 40, ballX: 160 / 6, quarter: 2, clock: 500, margin: 0 },
    grade: gC,
    expectedId: "RESULT_TERMINAL",
    expectedTone: "info",
    mutate: (p) => { p.ai.threw = null; p.result = { kind: "scramble", yards: 4, t: 3.1 }; },
  });
  // 2-pt tries (show real THROW/BOX/PROTECTION fact, never redundant echo!)
  const sit2pt = { down: 1, togo: 2, los: 98, ballX: 160 / 6, quarter: 4, clock: 120, margin: -2, isTwoPt: true };
  runSynth("SYN-2pt-pass-good", {
    call: cDrop,
    def: neutral({ coverage: "cover1", personnel: "nickel", pRun: 0.45, why: ["2-pt try: balanced."] }),
    sit: sit2pt,
    grade: gA,
    expectedId: "THROW_COMPLETE",
    expectedTone: "good",
    mutate: (p) => {
      const r = p.state.byRole.f2 || p.state.reads[0];
      p.ai.threw = { id: r.id, why: "read", real: 0.85 };
      p.result = { kind: "complete", yards: 2, td: true, catcher: r.id, t: 1.5 };
    },
  });
  runSynth("SYN-2pt-pass-failed", {
    call: cDrop,
    def: neutral({ coverage: "cover1", personnel: "nickel", pRun: 0.45, why: ["2-pt try: balanced."] }),
    sit: sit2pt,
    grade: gD,
    expectedId: "THROW_INCOMPLETE",
    expectedTone: "bad",
    mutate: (p) => {
      const r = p.state.byRole.f1;
      p.state.protection = { ...(p.state.protection || {}), free: [] };
      p.ai.threw = { id: r.id, why: "read", real: 0.35 };
      p.result = { kind: "incomplete", why: "broken up", yards: 0, t: 1.7 };
    },
  });
  runSynth("SYN-2pt-run-bailout-Still87", {
    book: "johnson",
    call: m.call.normalizeCall({ book: "johnson", personnel: "12", formation: "ucTight", dir: 1, play: "duo" }),
    def: neutral({ coverage: "cover3", personnel: "base", pRun: 0.72, why: ["2-pt try with 12 personnel under center: he leaned run."] }),
    sit: sit2pt,
    grade: gD,
    expectedId: "BOX",
    expectedTone: "good",
    mutate: (p) => { p.result = { kind: "run", yards: 2, td: true, t: 1.8 }; },
  });
  runSynth("SYN-2pt-int", {
    call: cDrop,
    def: neutral({ coverage: "cover0", personnel: "nickel", pRun: 0.45, why: ["2-pt try: balanced."] }),
    sit: sit2pt,
    grade: gD,
    expectedId: "TURNOVER_INT",
    expectedTone: "bad",
    mutate: (p) => {
      const r = p.state.byRole.f1;
      p.ai.threw = { id: r.id, why: "read", real: 0.2 };
      p.result = { kind: "int", yards: 0, turnover: true, t: 1.6 };
    },
  });
  runSynth("SYN-2pt-sack", {
    call: cDrop,
    def: neutral({ coverage: "cover1Dog", personnel: "nickel", pRun: 0.45, why: ["2-pt try: balanced."] }),
    sit: sit2pt,
    grade: gD,
    expectedId: "PROTECTION_SACK",
    expectedTone: "bad",
    mutate: (p) => { p.ai.threw = null; p.result = { kind: "sack", yards: -6, t: 1.9 }; },
  });

  // 4. PROTECTION: dropback sack (free + 1-on-1), free-rusher incomplete, blitz-pickup complete
  runSynth("SYN-pro-sack-free", {
    call: cDrop,
    def: neutral({ coverage: "cover1Dog", personnel: "nickel", pRun: 0.25 }),
    sit: SIT,
    grade: gD,
    expectedId: "PROTECTION_SACK",
    expectedTone: "bad",
    mutate: (p) => {
      p.state.protection = { ...(p.state.protection || {}), free: ["d_MIKE"] };
      p.ai.threw = null;
      p.result = { kind: "sack", yards: -7, t: 1.7 };
    },
  });
  runSynth("SYN-pro-free-incomplete", {
    call: cDrop,
    def: neutral({ coverage: "cover0", personnel: "nickel", pRun: 0.25 }),
    sit: SIT,
    grade: gD,
    expectedId: "PROTECTION_FREE",
    expectedTone: "info",
    mutate: (p) => {
      p.state.protection = { ...(p.state.protection || {}), free: ["d_SAM"] };
      p.state.throwInfo = { t: 1.5, targetId: null, throwaway: true, pressure: "hurried", readSnapshot: [] };
      p.ai.threw = { id: null, why: "pressure" };
      p.result = { kind: "incomplete", why: "thrown away", yards: 0, t: 1.5 };
    },
  });
  runSynth("SYN-pro-blitz-pickup-complete", {
    call: cDrop,
    def: neutral({ coverage: "cover1Blitz", personnel: "nickel", pRun: 0.25 }),
    sit: SIT,
    grade: gA,
    expectedId: "PROTECTION_PICKUP",
    expectedTone: "good",
    mutate: (p) => {
      const r = p.state.byRole.f1;
      p.state.protection = { ...(p.state.protection || {}), free: [] };
      p.ai.threw = { id: r.id, why: "read", real: 0.9 };
      p.state.throwInfo = { t: 1.9, targetId: r.id, throwaway: false, pressure: "clean", readSnapshot: [{ id: r.id, label: r.label, readNum: 1, sep: 2.3, depth: 12, open: 0.9 }] };
      p.result = { kind: "complete", yards: 14, catcher: r.id, t: 2.1 };
    },
  });

  // 5. BOX: normal outnumbered 8 vs 7, tied 7 vs 7 (S33), RPO give outnumbered 7 vs 6 (S21/S23/S70), 3rd & 10 Duo in Dime (Still #90)
  runSynth("SYN-box-outnumbered-8v7", {
    call: cRun,
    def: neutral({ coverage: "cover3", personnel: "base", pRun: 0.7 }),
    sit: SIT,
    grade: gD,
    expectedId: "BOX",
    expectedTone: "info",
    mutate: (p) => {
      p.run = { ...p.run, outlook: { ...p.run.outlook, runRead: 0.7, box: { hats: { play: 4, back: 4, count: 8 }, blk: { play: 4, back: 3, count: 7 }, edge: -1 } } };
      p.result = { kind: "run", yards: 2, t: 1.9 };
    },
  });
  runSynth("SYN-box-tied-7v7-S33", {
    call: cRun,
    def: neutral({ coverage: "cover3", personnel: "base", pRun: 0.6 }),
    sit: SIT,
    grade: gD,
    expectedId: "BOX",
    expectedTone: "info",
    mutate: (p) => {
      p.run = { ...p.run, outlook: { ...p.run.outlook, runRead: 0.6, factors: [{ label: "outnumbered", v: -1.1 }], box: { hats: { play: 4.5, back: 2.5, count: 7 }, blk: { play: 3.5, back: 3.5, count: 7 }, edge: -0.5 } } };
      p.result = { kind: "run", yards: 1, t: 1.8 };
    },
  });
  runSynth("SYN-box-rpo-give-7v6-S21-S70", {
    book: "reid",
    call: cRpo,
    def: neutral({ coverage: "cover3", personnel: "nickel", pRun: 0.41 }),
    sit: SIT,
    grade: gA,
    expectedId: "BOX",
    expectedTone: "info",
    mutate: (p) => {
      p.state.rpoBite = false;
      p.run = {
        roll: { yards: 2, broke: false },
        outlook: { runRead: 0.41, factors: [{ label: "outnumbered", v: -0.8 }], box: { hats: { play: 4, back: 3, count: 7 }, blk: { play: 3, back: 3, count: 6 }, edge: -1 } },
      };
      p.result = { kind: "run", yards: 2, t: 1.7 };
    },
  });
  runSynth("SYN-box-dime-pass-lean-3rd10-Still90", {
    book: "mcvay",
    call: m.call.normalizeCall({ book: "mcvay", personnel: "11", formation: "gunDoubles", dir: 1, play: "duo" }),
    def: neutral({ coverage: "cover6", personnel: "dime", pRun: 0.04, why: ["3rd & long: he was playing pass."] }),
    sit: { down: 3, togo: 10, los: 40, ballX: 160 / 6, quarter: 1, clock: 897, margin: 0 },
    grade: gD,
    expectedId: "BOX",
    expectedTone: "info",
    mutate: (p) => {
      p.run = { ...p.run, outlook: { ...p.run.outlook, runRead: 0.04, box: { hats: { play: 4, back: 3, count: 7 }, blk: { play: 3, back: 3, count: 6 }, edge: -1 } } };
      p.result = { kind: "run", yards: 3, t: 2.0 };
    },
  });

  // 6. D-grade non-fit passes must show THROW fact, never COVERAGE duplicate!
  runSynth("SYN-d-mismatch-shows-throw", {
    call: m.call.normalizeCall({ book: "shanahan", personnel: "11", formation: "gunDoubles", dir: 1, play: "shallow" }),
    def: neutral({ coverage: "tampa2", personnel: "nickel", pRun: 0.25 }),
    sit: { down: 3, togo: 9, los: 40, ballX: 160 / 6, quarter: 2, clock: 500, margin: 0 },
    grade: gD,
    expectedId: "THROW_INCOMPLETE",
    expectedTone: "info",
    mutate: (p) => {
      const r = p.state.byRole.f1;
      p.state.protection = { ...(p.state.protection || {}), free: [] };
      p.ai.threw = { id: r.id, why: "read", real: 0.3 };
      p.state.throwInfo = { t: 2.2, targetId: r.id, throwaway: false, pressure: "clean", readSnapshot: [{ id: r.id, label: r.label, readNum: 1, sep: 0.9, depth: 5, open: 0.3 }] };
      p.result = { kind: "incomplete", why: "contested", yards: 0, t: 2.4 };
    },
  });

  // 7. THROW: throwaway, open overthrow on D custom (S41 Still #96), incomplete contested checkdown (S54),
  //    screen 7-8 yd short completion (S35/S52), 1st & 10 checkdown for 6 (S24), RPO pull complete & incomplete,
  //    float 9.94 rounded first down (Still #89), 3rd & 7/8/10 vs 2-Man counter check (Reg 8)
  runSynth("SYN-throw-throwaway", {
    call: cDrop,
    def: neutral({ coverage: "cover3", personnel: "nickel", pRun: 0.2 }),
    sit: SIT,
    grade: gC,
    expectedId: "THROW_THROWAWAY",
    expectedTone: "info",
    mutate: (p) => {
      p.state.protection = { ...(p.state.protection || {}), free: [] };
      p.ai.threw = { id: null, why: "pressure" };
      p.state.throwInfo = { t: 3.1, targetId: null, throwaway: true, pressure: "muddy", readSnapshot: [] };
      p.result = { kind: "incomplete", why: "thrown away", yards: 0, t: 3.1 };
    },
  });
  runSynth("SYN-throw-custom-D-open-overthrow-S41", {
    call: cCustom,
    def: neutral({ coverage: "cover1", personnel: "nickel", pRun: 0.3 }),
    sit: SIT,
    grade: gD,
    expectedId: "THROW_INCOMPLETE",
    expectedTone: "info",
    mutate: (p) => {
      const y = p.state.byRole.f2;
      p.state.protection = { ...(p.state.protection || {}), free: [] };
      p.ai.threw = { id: y.id, why: "read", real: 0.92 };
      p.state.throwInfo = { t: 1.9, targetId: y.id, throwaway: false, pressure: "clean", readSnapshot: [{ id: y.id, label: y.label, readNum: 1, sep: 2.1, depth: 6, open: 0.92 }] };
      p.result = { kind: "incomplete", why: "overthrown", yards: 0, t: 2.1 };
    },
  });
  runSynth("SYN-throw-checkdown-incomplete-contested-S54", {
    call: cDrop,
    def: neutral({ coverage: "cover2", personnel: "nickel", pRun: 0.3 }),
    sit: { down: 2, togo: 10, los: 35, ballX: 160 / 6, quarter: 1, clock: 600, margin: 0 },
    grade: gC,
    expectedId: "THROW_INCOMPLETE",
    expectedTone: "info",
    mutate: (p) => {
      const rb = p.state.byRole.rb;
      p.state.protection = { ...(p.state.protection || {}), free: [] };
      p.ai.threw = { id: rb.id, why: "checkdown", real: 0.35 };
      p.state.throwInfo = { t: 2.3, targetId: rb.id, throwaway: false, pressure: "clean", readSnapshot: [{ id: rb.id, label: rb.label, readNum: 4, sep: 0.9, depth: 2, open: 0.35 }] };
      p.result = { kind: "incomplete", why: "contested", yards: 0, t: 2.5 };
    },
  });
  runSynth("SYN-throw-screen-short-8yd-S35", {
    call: cScreen,
    def: neutral({ coverage: "fireZone", personnel: "nickel", pRun: 0.15 }),
    sit: { down: 3, togo: 12, los: 35, ballX: 160 / 6, quarter: 2, clock: 500, margin: 0 },
    grade: gC,
    expectedId: "THROW_COMPLETE",
    expectedTone: "info",
    mutate: (p) => {
      const rb = p.state.byRole.rb;
      p.ai.threw = { id: rb.id, why: "read", real: 0.9 };
      p.state.throwInfo = { t: 1.5, targetId: rb.id, throwaway: false, pressure: "clean", readSnapshot: [{ id: rb.id, label: rb.label, readNum: 1, sep: 3.1, depth: -1, open: 0.9 }] };
      p.result = { kind: "complete", yards: 8, catcher: rb.id, t: 2.6 };
    },
  });
  runSynth("SYN-throw-checkdown-1st10-6yd-S24", {
    call: cDrop,
    def: neutral({ coverage: "cover3", personnel: "nickel", pRun: 0.3 }),
    sit: SIT,
    grade: gB,
    expectedId: "THROW_COMPLETE",
    expectedTone: "info",
    mutate: (p) => {
      const rb = p.state.byRole.rb;
      p.ai.threw = { id: rb.id, why: "checkdown", real: 0.85 };
      p.state.throwInfo = { t: 2.1, targetId: rb.id, throwaway: false, pressure: "clean", readSnapshot: [{ id: rb.id, label: rb.label, readNum: 4, sep: 2.4, depth: 3, open: 0.85 }] };
      p.result = { kind: "complete", yards: 6, catcher: rb.id, t: 2.8 };
    },
  });
  runSynth("SYN-throw-rpo-pull-complete", {
    book: "reid",
    call: cRpo,
    def: neutral({ coverage: "cover3", personnel: "base", pRun: 0.65 }),
    sit: SIT,
    grade: gA,
    expectedId: "THROW_COMPLETE",
    expectedTone: "good",
    mutate: (p) => {
      const r = p.state.reads[0] ? p.state.byId[p.state.reads[0].id] : p.state.byRole.f1;
      p.state.rpoBite = true;
      p.ai.rpo = { throwIt: true, right: true };
      p.ai.threw = { id: r.id, why: "rpo", real: 0.88 };
      p.state.throwInfo = { t: 1.4, targetId: r.id, throwaway: false, pressure: "clean", readSnapshot: [{ id: r.id, label: r.label, readNum: 1, sep: 2.0, depth: 6, open: 0.88 }] };
      p.result = { kind: "complete", yards: 11, catcher: r.id, t: 2.1 };
    },
  });
  runSynth("SYN-throw-rpo-pull-incomplete", {
    book: "reid",
    call: cRpo,
    def: neutral({ coverage: "cover1", personnel: "base", pRun: 0.65 }),
    sit: SIT,
    grade: gB,
    expectedId: "THROW_INCOMPLETE",
    expectedTone: "info",
    mutate: (p) => {
      const r = p.state.reads[0] ? p.state.byId[p.state.reads[0].id] : p.state.byRole.f1;
      p.state.protection = { free: ["d_EDGE"] }; // must NOT trigger PROTECTION on RPO!
      p.ai.rpo = { throwIt: true, right: false };
      p.ai.threw = { id: r.id, why: "rpo", real: 0.45 };
      p.state.throwInfo = { t: 1.3, targetId: r.id, throwaway: false, pressure: "clean", readSnapshot: [{ id: r.id, label: r.label, readNum: 1, sep: 1.0, depth: 5, open: 0.45 }] };
      p.result = { kind: "incomplete", why: "broken up", yards: 0, t: 1.6 };
    },
  });
  runSynth("SYN-float-994-firstdown-Still89", {
    call: cDrop,
    def: neutral({ coverage: "cover1Dog", personnel: "dime", pRun: 0.12 }),
    sit: { down: 3, togo: 10, los: 40, ballX: 160 / 6, quarter: 1, clock: 800, margin: 0 },
    grade: gB,
    expectedId: "PROTECTION_PICKUP",
    expectedTone: "good",
    mutate: (p) => {
      const rb = p.state.byRole.rb;
      p.state.protection = { ...(p.state.protection || {}), free: [] };
      p.ai.threw = { id: rb.id, why: "checkdown", real: 0.85 };
      p.result = { kind: "complete", yards: 9.94, catcher: rb.id, t: 2.0 };
    },
  });
  for (const [togo, cov] of [[7, "cover3"], [8, "cover4"], [10, "twoMan"]]) {
    runSynth(`SYN-3rd-${togo}-vs-${cov}-no-run-counter`, {
      call: m.call.normalizeCall({ book: "shanahan", personnel: "11", formation: "gunDoubles", dir: 1, play: "shallow" }),
      def: neutral({ coverage: cov, personnel: "dime", pRun: 0.12, why: ["3rd & long: he was playing pass."] }),
      sit: { down: 3, togo, los: 35, ballX: 160 / 6, quarter: 1, clock: 600, margin: 0 },
      grade: gD,
      expectedTone: "info",
      mutate: (p) => {
        p.state.protection = { ...(p.state.protection || {}), free: [] };
        p.state.throwInfo = { t: 2.5, targetId: null, throwaway: true, pressure: "clean", readSnapshot: [] };
        p.ai.threw = { id: null, why: "coverage" };
        p.result = { kind: "incomplete", why: "thrown away", yards: 0, t: 2.5 };
      },
    });
  }

  // 8. Fourth-pass playtest probes (ALL 16 wrong cards + 15 low-signal/omission cases)
  // 8a. Deflected/broken-up/contested open at release (S26, S56, S70, S07, S12, S40, S58)
  for (const [id, why, sep] of [
    ["P4-S26-broken-up-open-release", "broken up", 3.8],
    ["P4-S56-wheel-broken-up", "broken up", 1.9],
    ["P4-S70-contested-flat-open-release", "contested", 4.5],
    ["P4-S07-tipped-release", "tipped", 3.7],
    ["P4-batted-at-line", "batted at the line", 2.5],
  ]) {
    runSynth(id, {
      call: cDrop,
      def: neutral({ coverage: "cover2", personnel: "nickel", pRun: 0.3 }),
      sit: SIT,
      grade: gB,
      expectedId: "THROW_INCOMPLETE",
      expectedTone: "info",
      mutate: (p) => {
        const rb = p.state.byRole.rb;
        p.state.protection = { ...(p.state.protection || {}), free: [] };
        p.ai.threw = { id: rb.id, why: "checkdown", real: 0.95 };
        p.state.throwInfo = { t: 1.9, targetId: rb.id, throwaway: false, pressure: "clean", readSnapshot: [{ id: rb.id, label: rb.label, readNum: 3, sep, depth: 3, open: 0.95 }] };
        p.result = { kind: "incomplete", why, yards: 0, t: 2.2 };
      },
    });
  }
  runSynth("P4-S58-int-release-sep", {
    call: cDrop,
    def: neutral({ coverage: "cover2", personnel: "nickel", pRun: 0.3 }),
    sit: SIT,
    grade: gC,
    expectedId: "TURNOVER_INT",
    expectedTone: "bad",
    mutate: (p) => {
      const z = p.state.byRole.f1;
      p.ai.threw = { id: z.id, why: "read", real: 0.8 };
      p.state.throwInfo = { t: 2.0, targetId: z.id, throwaway: false, pressure: "clean", readSnapshot: [{ id: z.id, label: z.label, readNum: 1, sep: 3.4, depth: 10, open: 0.8 }] };
      p.result = { kind: "int", yards: 0, turnover: true, t: 2.5 };
    },
  });

  // 8b. Built-for past-tense snap claims (S08 4th&1 Duo for 0, S29 2nd&2 Duo for 1, S30 Counter 0, S34 D 27-yd catch, S37 deep cross)
  runSynth("P4-S08-4th1-duo-0-B-grade", {
    book: "johnson",
    call: m.call.normalizeCall({ book: "johnson", personnel: "12", formation: "ucTight", dir: 1, play: "duo" }),
    def: neutral({ coverage: "cover3", personnel: "base", pRun: 0.88 }),
    sit: { down: 4, togo: 1, los: 55, ballX: 160 / 6, quarter: 2, clock: 400, margin: 0 },
    grade: gB,
    expectedId: "BOX",
    expectedTone: "bad",
    mutate: (p) => {
      p.run = { ...p.run, outlook: { ...p.run.outlook, runRead: 0.88, box: { hats: { play: 4, back: 4, count: 8 }, blk: { play: 4, back: 3, count: 7 }, edge: -1 } } };
      p.result = { kind: "run", yards: 0, t: 1.8 };
    },
  });
  runSynth("P4-S29-2nd2-duo-1-B-grade", {
    book: "johnson",
    call: m.call.normalizeCall({ book: "johnson", personnel: "12", formation: "ucTight", dir: 1, play: "duo" }),
    def: neutral({ coverage: "cover3", personnel: "base", pRun: 0.8 }),
    sit: { down: 2, togo: 2, los: 50, ballX: 160 / 6, quarter: 2, clock: 500, margin: 0 },
    grade: gB,
    expectedId: "BOX",
    expectedTone: "info",
    mutate: (p) => {
      p.run = { ...p.run, outlook: { ...p.run.outlook, runRead: 0.8, box: { hats: { play: 4, back: 4, count: 8 }, blk: { play: 4, back: 3, count: 7 }, edge: -1 } } };
      p.result = { kind: "run", yards: 1, t: 1.7 };
    },
  });
  runSynth("P4-S34-D-grade-27yd-catch", {
    call: m.call.normalizeCall({ book: "shanahan", personnel: "11", formation: "gunDoubles", dir: 1, play: "shallow" }),
    def: neutral({ coverage: "cover1", personnel: "nickel", pRun: 0.25 }),
    sit: SIT,
    grade: gD,
    expectedId: "THROW_COMPLETE",
    expectedTone: "good",
    mutate: (p) => {
      const y = p.state.byRole.f2 || p.state.reads[0];
      p.ai.threw = { id: y.id, why: "read", real: 0.88 };
      p.state.throwInfo = { t: 2.3, targetId: y.id, throwaway: false, pressure: "clean", readSnapshot: [{ id: y.id, label: y.label, readNum: 1, sep: 2.5, depth: 18, open: 0.88 }] };
      p.result = { kind: "complete", yards: 27, catcher: y.id, t: 3.1 };
    },
  });
  runSynth("P4-S37-deep-cross-overthrown-no-deep-deep", {
    call: m.call.normalizeCall({ book: "shanahan", personnel: "11", formation: "gunTrey", dir: 1, play: "drift" }),
    def: neutral({ coverage: "cover1", personnel: "nickel", pRun: 0.3 }),
    sit: SIT,
    grade: gD,
    expectedId: "THROW_INCOMPLETE",
    expectedTone: "info",
    mutate: (p) => {
      const dcRec = p.state.offense.find((x) => x.route && /deep/i.test(x.route.name)) || p.state.byRole.f1;
      dcRec.route = { ...(dcRec.route || {}), name: "Deep cross", depth: "deep" };
      p.state.protection = { ...(p.state.protection || {}), free: [] };
      p.ai.threw = { id: dcRec.id, why: "read", real: 0.95, deep: true };
      p.state.throwInfo = { t: 2.6, targetId: dcRec.id, throwaway: false, pressure: "clean", aim: { x: dcRec.x, y: p.state.los + 22 }, readSnapshot: [{ id: dcRec.id, label: dcRec.label, readNum: 1, sep: 6.0, depth: 20, open: 0.95 }] };
      p.result = { kind: "incomplete", why: "overthrown", yards: 0, t: 2.9 };
    },
  });

  // 8c. Snap notes prose contradictions (S01 wideZone blitz 0 yd, S18 RPO shovel open complete, S44 max protect open drop, S61 Draw vs Cover 0)
  runSynth("P4-S01-widezone-0yd-blitz-8v7", {
    call: cRun,
    def: neutral({ coverage: "cover1Dog", personnel: "base", pRun: 0.75 }),
    sit: SIT,
    grade: gD,
    expectedId: "BOX",
    expectedTone: "info",
    mutate: (p) => {
      p.run = { roll: { yards: 0, broke: false }, outlook: { runRead: 0.75, factors: [{ label: "blitzVacated", v: 0.8 }, { label: "outnumbered", v: -0.9 }], box: { hats: { play: 4, back: 4, count: 8 }, blk: { play: 4, back: 3, count: 7 }, edge: -1 } } };
      p.result = { kind: "run", yards: 0, t: 1.6 };
    },
  });
  runSynth("P4-S18-rpo-shovel-open-complete-misread", {
    book: "reid",
    call: cRpo,
    def: neutral({ coverage: "cover3", personnel: "base", pRun: 0.65 }),
    sit: { down: 3, togo: 1, los: 40, ballX: 160 / 6, quarter: 1, clock: 700, margin: 0 },
    grade: gA,
    expectedId: "THROW_COMPLETE",
    expectedTone: "good",
    mutate: (p) => {
      const y = p.state.reads[0] ? p.state.byId[p.state.reads[0].id] : p.state.byRole.f2;
      p.state.rpoBite = false;
      p.ai.rpo = { throwIt: true, right: false };
      p.ai.threw = { id: y.id, why: "rpo", real: 0.95 };
      p.state.throwInfo = { t: 1.2, targetId: y.id, throwaway: false, pressure: "clean", readSnapshot: [{ id: y.id, label: y.label, readNum: 1, sep: 4.4, depth: 1, open: 0.95 }] };
      p.result = { kind: "complete", yards: 1, catcher: y.id, t: 1.8 };
    },
  });
  runSynth("P4-S44-max-pro-4man-open-drop", {
    call: m.call.normalizeCall({ book: "shanahan", personnel: "11", formation: "gunDoubles", dir: 1, play: "dagger-stick", protection: "max" }),
    def: neutral({ coverage: "cover3", personnel: "nickel", pRun: 0.3 }),
    sit: SIT,
    grade: gB,
    expectedId: "THROW_INCOMPLETE",
    expectedTone: "info",
    mutate: (p) => {
      const z = p.state.byRole.f1;
      p.state.protection = { ...(p.state.protection || {}), free: [] };
      p.state.rushers = p.state.rushers.slice(0, 4);
      p.ai.threw = { id: z.id, why: "read", real: 0.88 };
      p.state.throwInfo = { t: 2.1, targetId: z.id, throwaway: false, pressure: "clean", readSnapshot: [{ id: z.id, label: z.label, readNum: 1, sep: 1.6, depth: 12, open: 0.88 }] };
      p.result = { kind: "incomplete", why: "dropped", yards: 0, t: 2.4 };
    },
  });
  runSynth("P4-S61-draw-vs-cover0-7rushed", {
    call: m.call.normalizeCall({ book: "shanahan", personnel: "11", formation: "gunDoubles", dir: 1, play: "draw" }),
    def: neutral({ coverage: "cover0", personnel: "nickel", pRun: 0.15 }),
    sit: SIT,
    grade: gC,
    expectedId: "BOX",
    expectedTone: "info",
    mutate: (p) => {
      p.run = { roll: { yards: 6, broke: false }, outlook: { runRead: 0.15, factors: [{ label: "drawVsPass", v: 1.0 }], box: { hats: { play: 4, back: 3, count: 7 }, blk: { play: 3, back: 3, count: 6 }, edge: -1 } } };
      p.result = { kind: "run", yards: 6, t: 2.0 };
    },
  });

  // 8d. Headline & clock/downs/2-pt edge probes (S10 Q2 expired 1st down, S28 Q4 trailing expired 1st down, 4th-down sack, 2pt pick-six)
  runSynth("P4-S10-q2-expired-firstdown-not-green", {
    call: cDrop,
    def: neutral({ coverage: "cover3", personnel: "nickel", pRun: 0.2 }),
    sit: { down: 1, togo: 10, los: 40, ballX: 160 / 6, quarter: 2, clock: 4, margin: 0 },
    grade: gA,
    expectedId: "THROW_COMPLETE",
    expectedTone: "info",
    mutate: (p) => {
      const h = p.state.byRole.f2 || p.state.byRole.f1;
      p.ai.threw = { id: h.id, why: "read", real: 0.9 };
      p.state.throwInfo = { t: 2.2, targetId: h.id, throwaway: false, pressure: "clean", readSnapshot: [{ id: h.id, label: h.label, readNum: 1, sep: 2.8, depth: 15, open: 0.9 }] };
      p.result = { kind: "complete", yards: 18, catcher: h.id, t: 3.0 };
    },
  });
  runSynth("P4-S28-q4-trailing-expired-firstdown-not-green", {
    call: cDrop,
    def: neutral({ coverage: "cover4", personnel: "dime", pRun: 0.08 }),
    sit: { down: 3, togo: 3, los: 45, ballX: 160 / 6, quarter: 4, clock: 1, margin: -3 },
    grade: gC,
    expectedId: "THROW_COMPLETE",
    expectedTone: "info",
    mutate: (p) => {
      const x = p.state.byRole.f1;
      p.ai.threw = { id: x.id, why: "read", real: 0.8 };
      p.state.throwInfo = { t: 1.9, targetId: x.id, throwaway: false, pressure: "clean", readSnapshot: [{ id: x.id, label: x.label, readNum: 1, sep: 1.8, depth: 4, open: 0.8 }] };
      p.result = { kind: "complete", yards: 4, catcher: x.id, t: 2.5 };
    },
  });
  runSynth("P4-4th-down-sack-turnover-on-downs", {
    call: cDrop,
    def: neutral({ coverage: "cover1Dog", personnel: "nickel", pRun: 0.1 }),
    sit: { down: 4, togo: 6, los: 50, ballX: 160 / 6, quarter: 3, clock: 500, margin: -3 },
    grade: gD,
    expectedId: "PROTECTION_SACK",
    expectedTone: "bad",
    mutate: (p) => { p.ai.threw = null; p.result = { kind: "sack", yards: -7, t: 1.9 }; },
  });
  runSynth("P4-2pt-pick6-no-minus7", {
    call: cDrop,
    def: neutral({ coverage: "cover0", personnel: "nickel", pRun: 0.45, why: ["2-pt try: balanced."] }),
    sit: sit2pt,
    grade: gD,
    expectedId: "TURNOVER_INT",
    expectedTone: "bad",
    mutate: (p) => {
      const r = p.state.byRole.f1;
      p.ai.threw = { id: r.id, why: "read", real: 0.2 };
      p.result = { kind: "int", yards: 0, pick6: true, turnover: true, t: 1.6 };
    },
  });

  // 8e. Screen/flat for 0/-1 reason + Run TD yardage + Broken-tackle run note (S04, S31, S13, S45)
  runSynth("P4-S04-screen-0yd-convoy-and-tackler", {
    call: cScreen,
    def: neutral({ coverage: "cover3", personnel: "nickel", pRun: 0.4 }),
    sit: SIT,
    grade: gC,
    expectedId: "THROW_COMPLETE",
    expectedTone: "info",
    mutate: (p) => {
      const rb = p.state.byRole.rb;
      const tackler = p.state.defense.find((d) => d.role === "NB") || p.state.defense[0];
      for (const oP of p.state.offense) if (oP.screenBlock) oP.screenBlock = { engaged: null, last: null, released: true };
      p.ai.threw = { id: rb.id, why: "read", real: 0.95 };
      p.state.throwInfo = { t: 1.5, targetId: rb.id, throwaway: false, pressure: "clean", readSnapshot: [{ id: rb.id, label: rb.label, readNum: 1, sep: 4.9, depth: -2, open: 0.95 }] };
      p.result = { kind: "complete", yards: 0, catcher: rb.id, by: tackler.id, t: 2.3 };
    },
  });
  runSynth("P4-S31-flat-neg1yd-tackler", {
    call: cDrop,
    def: neutral({ coverage: "cover3", personnel: "nickel", pRun: 0.35 }),
    sit: SIT,
    grade: gC,
    expectedId: "THROW_COMPLETE",
    expectedTone: "info",
    mutate: (p) => {
      const rb = p.state.byRole.rb;
      const tackler = p.state.defense.find((d) => d.role === "WILL") || p.state.defense[0];
      rb.routeKey = "flat";
      rb.route = { ...(rb.route || {}), name: "Flat", depth: "short" };
      p.ai.threw = { id: rb.id, why: "checkdown", real: 0.9 };
      p.state.throwInfo = { t: 1.6, targetId: rb.id, throwaway: false, pressure: "clean", readSnapshot: [{ id: rb.id, label: rb.label, readNum: 4, sep: 3.1, depth: -1, open: 0.9 }] };
      p.result = { kind: "complete", yards: -1, catcher: rb.id, by: tackler.id, t: 2.1 };
    },
  });
  runSynth("P4-S13-run-td-shows-yards", {
    book: "johnson",
    call: m.call.normalizeCall({ book: "johnson", personnel: "12", formation: "ucTight", dir: 1, play: "duo" }),
    def: neutral({ coverage: "cover3", personnel: "base", pRun: 0.7 }),
    sit: { down: 1, togo: 2, los: 98, ballX: 160 / 6, quarter: 2, clock: 300, margin: 0 },
    grade: gA,
    expectedId: "BOX",
    expectedTone: "good",
    mutate: (p) => { p.result = { kind: "run", yards: 2, td: true, t: 1.9 }; },
  });
  runSynth("P4-S45-run-broke-tackle-note", {
    book: "johnson",
    call: m.call.normalizeCall({ book: "johnson", personnel: "12", formation: "ucTight", dir: 1, play: "duo" }),
    def: neutral({ coverage: "cover3", personnel: "base", pRun: 0.55 }),
    sit: SIT,
    grade: gA,
    expectedId: "BOX",
    expectedTone: "good",
    mutate: (p) => {
      p.run = { ...p.run, roll: { yards: 20, broke: true } };
      p.result = { kind: "run", yards: 20, t: 2.8 };
    },
  });

  // 9. Fifth-pass follow-up probes (all 5 items from fifth 70 + 700-snap blind-spot hunter)
  // 9a. S43: Max protect vs 6-man Cover 0 blitz with underPressure/muddy -> must NOT claim "blockers picked it up"
  runSynth("P5-S43-max-pro-blitz-underPressure", {
    call: m.call.normalizeCall({ book: "shanahan", personnel: "11", formation: "gunDoubles", dir: 1, play: "dagger-stick", protection: "max" }),
    def: neutral({ coverage: "cover0", personnel: "nickel", pRun: 0.2 }),
    sit: SIT,
    grade: gC,
    expectedId: "THROW_INCOMPLETE",
    expectedTone: "info",
    mutate: (p) => {
      const fRec = p.state.byRole.f2 || p.state.byRole.f1;
      p.state.protection = { ...(p.state.protection || {}), free: [] };
      p.ai.threw = { id: fRec.id, why: "underPressure", real: 0.6, pressure: "muddy" };
      p.state.throwInfo = { t: 2.3, targetId: fRec.id, throwaway: false, pressure: "muddy", readSnapshot: [{ id: fRec.id, label: fRec.label, readNum: 1, sep: 1.4, depth: 8, open: 0.6 }] };
      p.result = { kind: "incomplete", why: "out of bounds", yards: 0, t: 2.5 };
    },
  });
  runSynth("P5-blitz-hurried-throwaway", {
    call: cDrop,
    def: neutral({ coverage: "fireZone", personnel: "nickel", pRun: 0.2 }),
    sit: SIT,
    grade: gC,
    expectedId: "THROW_THROWAWAY",
    expectedTone: "info",
    mutate: (p) => {
      p.state.protection = { ...(p.state.protection || {}), free: [] };
      p.ai.threw = { id: null, why: "pressure", pressure: "hurried" };
      p.state.throwInfo = { t: 3.3, targetId: null, throwaway: true, pressure: "hurried", readSnapshot: [] };
      p.result = { kind: "incomplete", why: "thrown away", yards: 0, t: 3.3 };
    },
  });
  // 9b. screenReasons float vs rounded: 4.8 yd displayed as 5 must NOT print negative screen failure note
  runSynth("P5-screen-48-rounded-to-5", {
    call: cScreen,
    def: neutral({ coverage: "simPressure", personnel: "nickel", pRun: 0.4 }),
    sit: SIT,
    grade: gB,
    expectedId: "THROW_COMPLETE",
    expectedTone: "info",
    mutate: (p) => {
      const rb = p.state.byRole.rb;
      p.ai.threw = { id: rb.id, why: "read", real: 0.9 };
      p.state.throwInfo = { t: 1.4, targetId: rb.id, throwaway: false, pressure: "clean", readSnapshot: [{ id: rb.id, label: rb.label, readNum: 1, sep: 4.0, depth: -1, open: 0.9 }] };
      p.result = { kind: "complete", yards: 4.8, catcher: rb.id, t: 2.2 };
    },
  });
  // 9c. Q4 leading clock expiration on incomplete pass or sack must NOT set won=true or green headline!
  runSynth("P5-q4-leading-incomplete-clock-expired", {
    call: cDrop,
    def: neutral({ coverage: "cover4", personnel: "dime", pRun: 0.2 }),
    sit: { down: 3, togo: 6, los: 55, ballX: 160 / 6, quarter: 4, clock: 3, margin: 4 },
    grade: gB,
    expectedId: "THROW_INCOMPLETE",
    expectedTone: "info",
    mutate: (p) => {
      const r = p.state.byRole.f1;
      p.state.protection = { ...(p.state.protection || {}), free: [] };
      p.ai.threw = { id: r.id, why: "read", real: 0.5 };
      p.state.throwInfo = { t: 2.1, targetId: r.id, throwaway: false, pressure: "clean", readSnapshot: [{ id: r.id, label: r.label, readNum: 1, sep: 1.2, depth: 8, open: 0.5 }] };
      p.result = { kind: "incomplete", why: "broken up", yards: 0, t: 3.0 };
    },
  });
  runSynth("P5-q4-leading-sack-clock-expired", {
    call: cDrop,
    def: neutral({ coverage: "cover1Dog", personnel: "nickel", pRun: 0.2 }),
    sit: { down: 3, togo: 6, los: 55, ballX: 160 / 6, quarter: 4, clock: 3, margin: 4 },
    grade: gD,
    expectedId: "PROTECTION_SACK",
    expectedTone: "bad",
    mutate: (p) => { p.ai.threw = null; p.result = { kind: "sack", yards: -7, t: 2.5 }; },
  });
  // 9d. S32: 3-yard screen stuff must show convoy blocks + tackler, NOT "open by 7.6 yd"
  runSynth("P5-S32-screen-3yd-convoy-tackler", {
    call: cScreen,
    def: neutral({ coverage: "cover3", personnel: "nickel", pRun: 0.66 }),
    sit: { down: 2, togo: 7, los: 35, ballX: 160 / 6, quarter: 2, clock: 500, margin: 0 },
    grade: gD,
    expectedId: "THROW_COMPLETE",
    expectedTone: "info",
    mutate: (p) => {
      const rb = p.state.byRole.rb;
      const tackler = p.state.defense.find((d) => d.role === "LCB") || p.state.defense[0];
      for (const oP of p.state.offense) if (oP.screenBlock) oP.screenBlock = { engaged: null, last: null, released: true };
      p.ai.threw = { id: rb.id, why: "read", real: 0.98 };
      p.state.throwInfo = { t: 1.3, targetId: rb.id, throwaway: false, pressure: "clean", readSnapshot: [{ id: rb.id, label: rb.label, readNum: 1, sep: 7.6, depth: -2, open: 0.98 }] };
      p.result = { kind: "complete", yards: 3, catcher: rb.id, by: tackler.id, t: 2.4 };
    },
  });
  // 9e. S30 (Counter for 0) & S45 (Duo for 20 without roll.broke): runs must keep a visible box-fact Snap note
  runSynth("P5-S30-counter-0yd-box-note", {
    call: cRun,
    def: neutral({ coverage: "cover3", personnel: "base", pRun: 0.65 }),
    sit: SIT,
    grade: gB,
    expectedId: "BOX",
    expectedTone: "info",
    mutate: (p) => {
      p.run = {
        roll: { yards: 0, broke: false },
        outlook: { runRead: 0.65, factors: [{ label: "keyed", v: -0.9 }, { label: "numbers", v: 0.4 }], box: { hats: { play: 4.5, back: 2.5, count: 7 }, blk: { play: 3.5, back: 3.5, count: 7 }, edge: -1 } },
      };
      p.result = { kind: "run", yards: 0, t: 1.7 };
    },
  });
  runSynth("P5-S45-duo-20yd-no-broke-box-note", {
    book: "johnson",
    call: m.call.normalizeCall({ book: "johnson", personnel: "12", formation: "ucTight", dir: 1, play: "duo" }),
    def: neutral({ coverage: "cover3", personnel: "base", pRun: 0.6 }),
    sit: SIT,
    grade: gC,
    expectedId: "BOX",
    expectedTone: "good",
    mutate: (p) => {
      p.run = {
        roll: { yards: 20, broke: false },
        outlook: { runRead: 0.6, factors: [{ label: "outnumbered", v: -0.7 }, { label: "keyed", v: -0.5 }], box: { hats: { play: 4, back: 3, count: 7 }, blk: { play: 3, back: 3, count: 6 }, edge: -1 } },
      };
      p.result = { kind: "run", yards: 20, t: 2.7 };
    },
  });

  // 9f. Fifth-pass follow-up re-check probes (F20/F28 fractional men & extra-man clash, F07 catcher vs intended target)
  runSynth("P5F-F20-7v7-float-box-and-extra-man", {
    call: cRun,
    def: neutral({ coverage: "cover3", personnel: "base", pRun: 0.65 }),
    sit: SIT,
    grade: gC,
    expectedId: "BOX",
    expectedTone: "info",
    mutate: (p) => {
      p.run = {
        roll: { yards: 2, broke: false },
        outlook: { runRead: 0.65, factors: [{ label: "outnumbered", v: -0.5 }], box: { hats: { play: 4.0, back: 3.0, count: 7 }, blk: { play: 3.9, back: 3.1, count: 7 }, edge: -0.3 } },
      };
      p.result = { kind: "run", yards: 2, t: 1.8 };
    },
  });
  runSynth("P5F-F28-6v6-float-box", {
    call: cRun,
    def: neutral({ coverage: "cover3", personnel: "nickel", pRun: 0.45 }),
    sit: SIT,
    grade: gA,
    expectedId: "BOX",
    expectedTone: "good",
    mutate: (p) => {
      p.run = {
        roll: { yards: 13, broke: false },
        outlook: { runRead: 0.45, factors: [{ label: "numbers", v: 0.8 }], box: { hats: { play: 2.5, back: 3.5, count: 6 }, blk: { play: 3.3, back: 2.7, count: 6 }, edge: 0.8 } },
      };
      p.result = { kind: "run", yards: 13, t: 2.4 };
    },
  });
  runSynth("P5F-F07-catcher-differs-from-target", {
    call: cScreen,
    def: neutral({ coverage: "cover3", personnel: "nickel", pRun: 0.35 }),
    sit: { down: 2, togo: 6, los: 35, ballX: 160 / 6, quarter: 1, clock: 700, margin: 0 },
    grade: gA,
    expectedId: "THROW_COMPLETE",
    expectedTone: "good",
    mutate: (p) => {
      const yRec = p.state.byRole.rb;
      const zRec = p.state.byRole.f1;
      p.ai.threw = { id: yRec.id, why: "read", real: 0.96 };
      p.state.throwInfo = {
        t: 1.3,
        targetId: yRec.id,
        throwaway: false,
        pressure: "clean",
        readSnapshot: [
          { id: yRec.id, label: yRec.label, readNum: 1, sep: 4.6, depth: -1, open: 0.96 },
          { id: zRec.id, label: zRec.label, readNum: 2, sep: 1.8, depth: 2, open: 0.72 },
        ],
      };
      p.result = { kind: "complete", yards: 8, catcher: zRec.id, t: 2.5 };
    },
  });

  // 9g. R07 (B-grade miss into even box with "On this snap:" prefix dedup) & R09 (DIME tackler normalized to DB)
  runSynth("P6-R07-B-miss-even-box-dedup", {
    call: cRun,
    def: neutral({ coverage: "cover3", personnel: "base", pRun: 0.65 }),
    sit: SIT,
    grade: gB,
    expectedId: "BOX",
    expectedTone: "info",
    mutate: (p) => {
      p.run = {
        roll: { yards: 1, broke: false },
        outlook: { runRead: 0.65, factors: [{ label: "outnumbered", v: -0.5 }], box: { hats: { play: 4.0, back: 3.0, count: 7 }, blk: { play: 3.9, back: 3.1, count: 7 }, edge: -0.3 } },
      };
      p.result = { kind: "run", yards: 1, t: 1.8 };
    },
  });
  runSynth("P6-R09-tackled-by-DIME-as-DB", {
    call: cScreen,
    def: neutral({ coverage: "cover3", personnel: "dime", pRun: 0.25 }),
    sit: SIT,
    grade: gC,
    expectedId: "THROW_COMPLETE",
    expectedTone: "info",
    mutate: (p) => {
      const rb = p.state.byRole.rb;
      const dimeDef = p.state.defense.find((d) => d.role === "DIME") || p.state.defense[0];
      dimeDef.role = "DIME";
      for (const oP of p.state.offense) if (oP.screenBlock) oP.screenBlock = { engaged: null, last: null, released: true };
      p.ai.threw = { id: rb.id, why: "read", real: 0.95 };
      p.state.throwInfo = { t: 1.4, targetId: rb.id, throwaway: false, pressure: "clean", readSnapshot: [{ id: rb.id, label: rb.label, readNum: 1, sep: 4.5, depth: -1, open: 0.95 }] };
      p.result = { kind: "complete", yards: 1, catcher: rb.id, by: dimeDef.id, t: 2.2 };
    },
  });

  // 9h. Motion probes (P7-M1..P7-M7): Leak Shot Zip vs Cover 3, Man follow, Man bump, Jet man follow,
  //     minor <3yd zone shift -> collapsed top note, silent shift, and Motion demoted below Sub + Scouted.
  {
    const cLeakZip = m.call.normalizeCall({ book: "mcvay", personnel: "13", formation: "tight13", dir: 1, play: "13-leak-shot", motion: "across", protection: "max" });
    runSynth("P7-M1-leak-shot-zip-cover3-cb-inside-onto-Z", {
      book: "mcvay",
      call: cLeakZip,
      def: neutral({ coverage: "cover3", personnel: "base", pRun: 0.45 }),
      sit: SIT,
      grade: gD,
      mutate: (p) => {
        const z = p.state.byRole.f1;
        const rcb = p.state.defense.find((d) => d.role === "RCB");
        p.ai.threw = { id: z.id, why: "read", real: 0.45 };
        p.state.throwInfo = { t: 2.5, targetId: z.id, throwaway: false, pressure: "clean", readSnapshot: [{ id: z.id, label: z.label, readNum: 2, sep: 1.4, depth: 15, open: 0.45, near: rcb.id, contest: rcb.id }] };
        p.result = { kind: "incomplete", why: "contested", yards: 0, t: 2.9 };
      },
    });
    const cDagZip = m.call.normalizeCall({ book: "shanahan", personnel: "11", formation: "gunTrey", dir: 1, play: "dagger-stick", motion: "across" });
    runSynth("P7-M2-man-follow-across-cover1", {
      call: cDagZip,
      def: neutral({ coverage: "cover1", personnel: "nickel", pRun: 0.3 }),
      sit: SIT,
      grade: gB,
      mutate: (p) => {
        const h = p.state.byId[p.state.motion.id];
        const nb = p.state.defense.find((d) => d.role === "NB") || p.state.defense[0];
        p.state.motion.followerId = nb.id;
        p.state.motion.bump = false;
        p.ai.threw = { id: h.id, why: "read", real: 0.8 };
        p.state.throwInfo = { t: 2.0, targetId: h.id, throwaway: false, pressure: "clean", readSnapshot: [{ id: h.id, label: h.label, readNum: 1, sep: 1.8, depth: 8, open: 0.8, near: nb.id, contest: nb.id }] };
        p.result = { kind: "complete", yards: 9, catcher: h.id, t: 2.4 };
      },
    });
    runSynth("P7-M3-man-bump-banjo", {
      call: cDagZip,
      def: neutral({ coverage: "cover1", personnel: "nickel", pRun: 0.3 }),
      sit: SIT,
      grade: gC,
      mutate: (p) => {
        const nb = p.state.defense.find((d) => d.role === "NB");
        const ss = p.state.defense.find((d) => d.role === "SS");
        p.state.motion.followerId = null;
        p.state.motion.bump = true;
        p.state.motion.read = "zone";
        if (p.state.hc.preMotion && p.state.hc.postMotion) {
          for (const d of p.state.defense) p.state.hc.postMotion.def[d.id] = { ...p.state.hc.preMotion.def[d.id] };
          if (nb) p.state.hc.postMotion.def[nb.id].x = p.state.hc.preMotion.def[nb.id].x - 1.2;
          if (ss) p.state.hc.postMotion.def[ss.id].x = p.state.hc.preMotion.def[ss.id].x - 4.2;
          p.state.hc.postMotion.defSides = { ...p.state.hc.preMotion.defSides };
        }
      },
    });
    const cJetScr = m.call.normalizeCall({ book: "shanahan", personnel: "11", formation: "gunTrey", dir: 1, play: "jet-sweep-rb-screen", motion: "jet" });
    runSynth("P7-M4-jet-man-follow", {
      call: cJetScr,
      def: neutral({ coverage: "cover1", personnel: "nickel", pRun: 0.35 }),
      sit: SIT,
      grade: gB,
    });
    runSynth("P7-M5-zone-small-shift-collapsed-note", {
      call: cDagZip,
      def: neutral({ coverage: "cover3", personnel: "nickel", pRun: 0.3 }),
      sit: SIT,
      grade: gB,
      mutate: (p) => {
        // Force a 2.7 yd SS shift only, not on target, sides unchanged -> top collapsed Snap note!
        const x = p.state.byRole.f1;
        const lcb = p.state.defense.find((d) => d.role === "LCB");
        const ss = p.state.defense.find((d) => d.role === "SS");
        if (p.state.hc.preMotion && p.state.hc.postMotion) {
          for (const d of p.state.defense) {
            p.state.hc.postMotion.def[d.id] = { ...p.state.hc.preMotion.def[d.id] };
          }
          p.state.hc.postMotion.def[ss.id].x = p.state.hc.preMotion.def[ss.id].x - 2.7;
          p.state.hc.postMotion.defSides = { ...p.state.hc.preMotion.defSides };
        }
        p.ai.threw = { id: x.id, why: "read", real: 0.85 };
        p.state.throwInfo = { t: 2.0, targetId: x.id, throwaway: false, pressure: "clean", readSnapshot: [{ id: x.id, label: x.label, readNum: 1, sep: 2.2, depth: 12, open: 0.85, near: lcb.id, contest: lcb.id }] };
        p.result = { kind: "complete", yards: 12, catcher: x.id, t: 2.5 };
      },
    });
    const cShift = m.call.normalizeCall({ book: "johnson", personnel: "12", formation: "ucTight", dir: 1, play: "pa-crossers", motion: "shift" });
    runSynth("P7-M6-zone-shift-no-movement-silent", {
      book: "johnson",
      call: cShift,
      def: neutral({ coverage: "cover3", personnel: "base", pRun: 0.55 }),
      sit: SIT,
      grade: gB,
      mutate: (p) => {
        if (p.state.hc.preMotion && p.state.hc.postMotion) {
          for (const d of p.state.defense) p.state.hc.postMotion.def[d.id] = { ...p.state.hc.preMotion.def[d.id] };
          p.state.hc.postMotion.defSides = { ...p.state.hc.preMotion.defSides };
        }
      },
    });
    runSynth("P7-M7-motion-below-sub-and-scouted", {
      book: "mcvay",
      call: cLeakZip,
      def: neutral({ coverage: "cover3", personnel: "base", pRun: 0.45, seen: 2, answered: true }),
      sit: SIT,
      grade: gD,
      mutate: (p) => {
        const z = p.state.byRole.f1;
        const rcb = p.state.defense.find((d) => d.role === "RCB");
        z.hc = { ...(z.hc || {}), energy: 35 };
        p.ai.threw = { id: z.id, why: "read", real: 0.45 };
        p.state.throwInfo = { t: 2.5, targetId: z.id, throwaway: false, pressure: "clean", readSnapshot: [{ id: z.id, label: z.label, readNum: 2, sep: 1.4, depth: 15, open: 0.45, near: rcb.id, contest: rcb.id }] };
        p.result = { kind: "incomplete", why: "contested", yards: 0, t: 2.9 };
      },
    });
    // 9i. Motion pass-1 regression probes (M10 Y Shift vs Cover 1 Man, M38 disguised Cover 1, Yo-yo vs Man peak travel)
    runSynth("P8-M10-y-shift-under-cover1-man", {
      book: "johnson",
      call: cShift,
      def: neutral({ coverage: "cover1", personnel: "nickel", pRun: 0.4 }),
      sit: SIT,
      grade: gB,
    });
    const cYoYo = m.call.normalizeCall({ book: "shanahan", personnel: "11", formation: "gunTrey", dir: 1, play: "dagger-stick", motion: "return" });
    runSynth("P8-yoyo-man-peak-travel-visible", {
      call: cYoYo,
      def: neutral({ coverage: "cover1", personnel: "nickel", pRun: 0.3 }),
      sit: SIT,
      grade: gB,
      mutate: (p) => {
        const x = p.state.byRole.f1;
        const lcb = p.state.defense.find((d) => d.role === "LCB");
        const nb = p.state.defense.find((d) => d.role === "NB");
        if (nb) p.state.motion.followerId = nb.id;
        p.state.motion.bump = false;
        // Throw away from H (to X) so ONLY peak travel / man tell promotes Yo-yo to visible chip!
        p.ai.threw = { id: x.id, why: "read", real: 0.85 };
        p.state.throwInfo = { t: 2.0, targetId: x.id, throwaway: false, pressure: "clean", readSnapshot: [{ id: x.id, label: x.label, readNum: 1, sep: 2.2, depth: 12, open: 0.85, near: lcb.id, contest: lcb.id }] };
        p.result = { kind: "complete", yards: 12, catcher: x.id, t: 2.5 };
      },
    });
    runSynth("P8-M38-disguised-cover1-drawn-counts", {
      call: cDagZip,
      def: neutral({ coverage: "cover1", personnel: "nickel", pRun: 0.3 }),
      sit: SIT,
      grade: gB,
      seed: 3838,
    });
    // 9j. C18 regression probes: side-count flip alone (no traveler, no >= 3 yd mover, not on target)
    //     must stay in collapsed Snap notes and never promote a bare "zone: nobody traveled" chip.
    const countDrawnSides = (defMap, defs, ballX) => {
      let L = 0;
      let R = 0;
      for (const d of defs) {
        if (d.pos === "DL" || d.pos === "EDGE") continue;
        if (defMap[d.id].x < ballX) L += 1;
        else R += 1;
      }
      return { L, R };
    };
    runSynth("P9-C18-zone-count-flip-only-no-mover-in-notes", {
      call: cDagZip,
      def: neutral({ coverage: "cover3", personnel: "nickel", pRun: 0.3 }),
      sit: SIT,
      grade: gB,
      mutate: (p) => {
        const x = p.state.byRole.f1;
        const lcb = p.state.defense.find((d) => d.role === "LCB");
        const fs = p.state.defense.find((d) => d.role === "FS") || p.state.defense.find((d) => d.pos !== "DL" && d.pos !== "EDGE");
        const preM = p.state.hc.preMotion;
        const postM = p.state.hc.postMotion;
        if (preM && postM && fs) {
          for (const d of p.state.defense) {
            postM.def[d.id] = { ...preM.def[d.id], peakDist: 0 };
          }
          // Middle defender drifts 0.8 yd across ballX: flips side count, zero >= 2 yd mover.
          preM.def[fs.id] = { ...preM.def[fs.id], x: p.state.ballX - 0.4 };
          postM.def[fs.id] = { ...postM.def[fs.id], x: p.state.ballX + 0.4, peakDist: 0.8 };
          preM.defSides = countDrawnSides(preM.def, p.state.defense, p.state.ballX);
          postM.defSides = countDrawnSides(postM.def, p.state.defense, p.state.ballX);
        }
        p.ai.threw = { id: x.id, why: "read", real: 0.85 };
        p.state.throwInfo = { t: 2.0, targetId: x.id, throwaway: false, pressure: "clean", readSnapshot: [{ id: x.id, label: x.label, readNum: 1, sep: 2.2, depth: 12, open: 0.85, near: lcb.id, contest: lcb.id }] };
        p.result = { kind: "complete", yards: 12, catcher: x.id, t: 2.5 };
      },
    });
    runSynth("P9-C18-zone-count-flip-small-shift-in-notes", {
      call: cDagZip,
      def: neutral({ coverage: "cover3", personnel: "nickel", pRun: 0.3 }),
      sit: SIT,
      grade: gB,
      mutate: (p) => {
        const x = p.state.byRole.f1;
        const lcb = p.state.defense.find((d) => d.role === "LCB");
        const fs = p.state.defense.find((d) => d.role === "FS") || p.state.defense.find((d) => d.pos !== "DL" && d.pos !== "EDGE");
        const preM = p.state.hc.preMotion;
        const postM = p.state.hc.postMotion;
        if (preM && postM && fs) {
          for (const d of p.state.defense) {
            postM.def[d.id] = { ...preM.def[d.id], peakDist: 0 };
          }
          // Middle defender shifts 2.4 yd (< 3.0 yd, not on target) across ballX: flips side count only.
          preM.def[fs.id] = { ...preM.def[fs.id], x: p.state.ballX - 1.2 };
          postM.def[fs.id] = { ...postM.def[fs.id], x: p.state.ballX + 1.2, peakDist: 2.4 };
          preM.defSides = countDrawnSides(preM.def, p.state.defense, p.state.ballX);
          postM.defSides = countDrawnSides(postM.def, p.state.defense, p.state.ballX);
        }
        p.ai.threw = { id: x.id, why: "read", real: 0.85 };
        p.state.throwInfo = { t: 2.0, targetId: x.id, throwaway: false, pressure: "clean", readSnapshot: [{ id: x.id, label: x.label, readNum: 1, sep: 2.2, depth: 12, open: 0.85, near: lcb.id, contest: lcb.id }] };
        p.result = { kind: "complete", yards: 12, catcher: x.id, t: 2.5 };
      },
    });
  }

  // --- Part C: 50 live motion snaps across all 5 books x all 5 motion types x man & zone coverages ---
  let liveMotionSnaps = 0;
  const MOTION_TYPES_LIVE = ["across", "jet", "orbit", "return", "shift"];
  const MOTION_COVS_LIVE = ["cover3", "cover1", "cover2", "cover4", "twoMan", "fireZone", "cover0", "cover6", "cover3Match", "palms"];
  for (let mi = 0; mi < 50; mi++) {
    const book = m.install.PLAYBOOK_ORDER[mi % m.install.PLAYBOOK_ORDER.length];
    const inst = m.install.installFor(book);
    const mot = MOTION_TYPES_LIVE[Math.floor(mi / 10) % MOTION_TYPES_LIVE.length];
    const covKey = MOTION_COVS_LIVE[mi % MOTION_COVS_LIVE.length];
    const allPlayNames = new Map(inst.plays.map((p) => [p.name, p]));
    const pp = inst.plays.find((p) => !m.install.isRun(p) && (p.formations || []).some((fn) => m.call.motionWho({ book, personnel: m.offense.FORMATIONS[fn].personnel, formation: fn, dir: 1, play: p.id, motion: mot }))) || inst.plays.find((p) => !m.install.isRun(p));
    const form = (pp.formations || ["gunTrey"]).find((fn) => m.call.motionWho({ book, personnel: m.offense.FORMATIONS[fn].personnel, formation: fn, dir: 1, play: pp.id, motion: mot })) || (pp.formations && pp.formations[0]) || "gunTrey";
    const pers = m.offense.FORMATIONS[form].personnel;
    const call = m.call.normalizeCall({ book, personnel: pers, formation: form, dir: mi % 2 ? 1 : -1, play: pp.id, motion: mot });
    const defPers = pers === "11" ? "nickel" : "base";
    const def = neutral({ coverage: covKey, personnel: defPers, pRun: 0.35 });
    const spec = { call, defense: def, sit: SIT, seed: `mot-live:${mi}` };
    const play = m.snap.createPlay(spec);
    const result = m.snap.runToEnd(play);
    const drive = D.newDrive({ name: "mot", quarter: 1, clock: 800, los: 30, down: 1, togo: 10, timeouts: 3 });
    const entry = D.applyPlay(drive, result, { call });
    const grade = m.snap.gradeCall(spec, 4);
    const pend = m.feedback.pendingExplain(play, entry, 4);
    const fb = m.feedback.explain(play, entry, grade);
    liveMotionSnaps += 1;
    auditCard(`MOT#${mi} (${book} ${mot} ${fb.call.playName} vs ${covKey})`, { play, entry, grade, pend, fb, call, defense: def, sit: SIT, allPlayNames });
  }

  // 9b. Fitted play names on the result card: header and every card mention agree when formation/personnel/motion strips a book prefix.
  const cReidMeshDoubles = m.call.normalizeCall({ book: "reid", personnel: "11", formation: "gunDoubles", dir: 1, motion: "none", play: "bunch-mesh" });
  const fbReidMesh = runSynth("SYN-fitted-reid-mesh-doubles", {
    book: "reid",
    call: cReidMeshDoubles,
    def: neutral({ coverage: "cover1", personnel: "nickel", pRun: 0.35, seen: 2, answered: true }),
    sit: SIT,
    grade: gD,
  });
  assert.equal(fbReidMesh.call.playName, "Mesh");
  assert.ok(fbReidMesh.call.text.includes("Mesh") && !fbReidMesh.call.text.includes("Bunch Mesh"));
  assert.ok(fbReidMesh.alerts.some((a) => a.text.includes("DC has seen Mesh 2 times here")));
  assert.ok(fbReidMesh.reasons.some((r) => r.text.includes("Mesh")));

  const cMcvayLeakDoubles = m.call.normalizeCall({ book: "mcvay", personnel: "11", formation: "gunDoubles", dir: 1, motion: "none", play: "13-leak-shot" });
  const fbMcvayLeak = runSynth("SYN-fitted-mcvay-leak-doubles", {
    book: "mcvay",
    call: cMcvayLeakDoubles,
    def: neutral({ coverage: "cover3", personnel: "nickel", pRun: 0.35 }),
    sit: SIT,
    grade: gB,
  });
  assert.equal(fbMcvayLeak.call.playName, "Leak Shot");
  assert.ok(fbMcvayLeak.reasons.some((r) => r.text.includes("Leak Shot")));

  const cShanScreenNoJet = {
    ...m.call.normalizeCall({ book: "shanahan", personnel: "11", formation: "ucDoubles", dir: 1, play: "jet-sweep-rb-screen" }),
    motion: "none",
  };
  const fbShanScreen = runSynth("SYN-fitted-shanahan-screen-no-jet", {
    book: "shanahan",
    call: cShanScreenNoJet,
    def: neutral({ coverage: "cover3", personnel: "nickel", pRun: 0.35 }),
    sit: SIT,
    grade: gB,
  });
  assert.equal(fbShanScreen.call.playName, "RB Screen");
  assert.ok(fbShanScreen.reasons.some((r) => r.text.includes("RB Screen")));

  // 10. NULL decider: when no predicate holds (run with no box outlook), decider MUST be null!
  runSynth("SYN-null-decider-run-no-box", {
    call: cRun,
    def: neutral({ coverage: "cover3", personnel: "base", pRun: 0.6 }),
    sit: SIT,
    grade: gC,
    expectedId: "NULL",
    expectedTone: "info",
    mutate: (p) => {
      p.run = null;
      p.result = { kind: "run", yards: 4, t: 2.0 };
    },
  });

  // Verify 100% template coverage across live + synthetic snaps.
  for (const tpl of DECIDER_TEMPLATES) {
    assert.ok(templateHits[tpl.id] >= 1, `template ${tpl.id} was never exercised (hits=${templateHits[tpl.id]})`);
  }
  assert.ok(templateHits.NULL >= 1, "null decider case was never exercised");
  assert.equal(liveSnaps, 400);
  assert.equal(liveMotionSnaps, 50);
  const totalChecked = Object.values(counts)[0];
  assert.equal(totalChecked, liveSnaps + liveMotionSnaps + synthCases);
  assert.deepEqual(failures, [], `${failures.length} / ${totalChecked} predicate/truth failures:\n${failures.slice(0, 20).join("\n")}`);
});

test("playtest batch 8: smooth pre-snap walks, screen-spaced dead-ball tags below HUD, and clean 13 Leak Shot", async () => {
  if (!globalThis.location) globalThis.location = { search: "" };
  const m = await modules();
  const pic = await load("hc/js/picture.js");
  const { createBefore } = await load("qb/js/gameday/motion.js");
  const overlay = await load("qb/js/gameday/overlay.js");
  const { FORMATIONS } = m.offense;
  const team = m.roster.createTeam();

  // 1. Pre-snap 3D (createBefore) and 2D (swayed) drawn steps stay smooth across
  // disguised shells and horizontal LB swaps with zero single-frame pops.
  const preCases = [
    { form: "aceTwins", mot: "shift", cov: "cover3", disguise: true },
    { form: "gunTrey", mot: "jet", cov: "cover1", disguise: true },
    { form: "iPro", mot: "across", cov: "cover3", disguise: true },
    { form: "iPro", mot: "shift", cov: "cover1", disguise: false },
    { form: "tight13", mot: "across", cov: "cover1", disguise: false },
    { form: "gunBunch", mot: "across", cov: "cover3", disguise: false },
  ];
  for (const tc of preCases) {
    const f = FORMATIONS[tc.form];
    const playId = f.personnel === "11" ? "dagger-stick" : "drift";
    const call = m.call.normalizeCall({ book: "shanahan", personnel: f.personnel, formation: tc.form, dir: 1, play: playId, motion: tc.mot, protection: "weak", tempo: "normal" });
    const play = m.snap.createPlay({
      call,
      defense: neutral({ coverage: tc.cov, disguise: tc.disguise, personnel: f.personnel === "11" ? "nickel" : "base" }),
      sit: SIT,
      seed: 3,
      team,
      lineup: m.roster.lineupFor(team, f),
    });
    const sep = pic.createDrawnSeparator();
    const bef = createBefore();
    const prev3 = new Map();
    const stand2 = new Map();
    const prev2 = new Map();
    let max3 = 0;
    let max2 = 0;
    for (let fr = 0; fr < 300 && play.state.phase === "presnap"; fr++) {
      play.tick();
      const now = (fr + 1) / 60;
      const r = sep.apply(play.state, { figScale: 1.25, dt: 1 / 60 });
      try {
        bef.update(play.state, { now, cut: fr === 0, scale: 1.25 });
        for (const d of play.state.defense) {
          const led = bef.get(d.id);
          const x3 = d.x + (led ? led.dx : 0);
          const y3 = d.y + (led ? led.dy : 0);
          const p3 = prev3.get(d.id);
          if (p3) max3 = Math.max(max3, Math.hypot(x3 - p3[0], y3 - p3[1]));
          prev3.set(d.id, [x3, y3]);

          let q = stand2.get(d.id);
          if (!q) {
            q = { simX: d.x, simY: d.y, offX: 0, offY: 0, offT: -1 };
            stand2.set(d.id, q);
          }
          const left = (t) => (q.offT >= 0 ? Math.max(0, 1 - (t - q.offT) / 0.45) : 0);
          if (Math.hypot(d.x - q.simX, d.y - q.simY) > 0.02) {
            const k = left(now);
            q.offX = q.offX * k + q.simX - d.x;
            q.offY = q.offY * k + q.simY - d.y;
            q.offT = now;
          }
          q.simX = d.x;
          q.simY = d.y;
          const k = left(now);
          const x2 = d.x + q.offX * k;
          const y2 = d.y + q.offY * k;
          const p2 = prev2.get(d.id);
          if (p2) max2 = Math.max(max2, Math.hypot(x2 - p2[0], y2 - p2[1]));
          prev2.set(d.id, [x2, y2]);
        }
      } finally {
        r();
      }
    }
    assert.ok(max3 <= 0.28, `${tc.form}/${tc.mot}/${tc.cov}: 3D drawn step ${max3.toFixed(3)} yd popped`);
    assert.ok(max2 <= 0.16, `${tc.form}/${tc.mot}/${tc.cov}: 2D drawn step ${max2.toFixed(3)} yd popped`);
  }

  // 2. Dead-ball sideline FS/CB > 6 yd apart in depth separate on screen, and deep-drop
  // sack safety tags stay strictly below the top HUD (.topbar / .scorebug).
  const projectHead = (pose, W, H, x, y, z) => {
    const fx = pose.lx - pose.x;
    const fy = pose.ly - pose.y;
    const fz = pose.lz - pose.z;
    const fl = Math.hypot(fx, fy, fz) || 1;
    const F = [fx / fl, fy / fl, fz / fl];
    const rl = Math.hypot(F[0], F[1]) || 1;
    const R = [F[1] / rl, -F[0] / rl, 0];
    const U = [R[1] * F[2] - R[2] * F[1], R[2] * F[0] - R[0] * F[2], R[0] * F[1] - R[1] * F[0]];
    const tanHalf = Math.tan(((pose.fov || 42) * Math.PI) / 360);
    const dx = x - pose.x;
    const dy = y - pose.y;
    const dz = z - pose.z;
    const depth = dx * F[0] + dy * F[1] + dz * F[2];
    if (depth < 0.4) return null;
    const cx = dx * R[0] + dy * R[1] + dz * R[2];
    const cy = dx * U[0] + dy * U[1] + dz * U[2];
    return { x: (0.5 + cx / (2 * depth * tanHalf * (W / H))) * W, y: (0.5 - cy / (2 * depth * tanHalf)) * H };
  };

  for (const [W, H, topPx, resH] of [[1440, 900, 110, 230], [1280, 720, 110, 220]]) {
    const safe = pic.resultSafeBand({ w: W, h: H, topPx, resH });
    const sideline = {
      phase: "dead",
      los: 30,
      ballX: 26.67,
      carrier: "o_H",
      byId: {},
      ball: { x: 4.8, y: 36 },
      offense: [
        { id: "o_QB", side: "O", pos: "QB", role: "qb", x: 24, y: 24, down: 0 },
        { id: "o_H", side: "O", pos: "WR", role: "f2", x: 4.8, y: 36, down: 1 },
      ],
      defense: [
        { id: "d_LCB", side: "D", pos: "CB", role: "LCB", x: 4.8, y: 36.8, down: 1 },
        { id: "d_FS", side: "D", pos: "S", role: "FS", x: 5.0, y: 44.8, down: 0 },
        { id: "d_SS", side: "D", pos: "S", role: "SS", x: 32, y: 44, down: 0 },
      ],
    };
    for (const p of [...sideline.offense, ...sideline.defense]) sideline.byId[p.id] = p;
    const gSid = pic.fitResultGoal({ mode: "tv" }, sideline, W / H, safe, 1.25, true);
    const sep = pic.createDrawnSeparator();
    const rs = sep.apply(sideline, { figScale: 1.25, dt: 1 / 60, pose: gSid, W, H });
    try {
      const pCB = projectHead(gSid, W, H, sideline.byId.d_LCB.x, sideline.byId.d_LCB.y, 2.0 * 1.25 + 0.2);
      const pFS = projectHead(gSid, W, H, sideline.byId.d_FS.x, sideline.byId.d_FS.y, 2.0 * 1.25 + 0.2);
      const placed = [];
      const bCB = overlay.placeTagBox(pCB.x, pCB.y, 2 * 6.8 + 10, 17, { placed, W, H });
      const bFS = overlay.placeTagBox(pFS.x, pFS.y, 2 * 6.8 + 10, 17, { placed, W, H });
      const gx = Math.max(bFS.x1 - bCB.x2, bCB.x1 - bFS.x2);
      const gy = Math.max(bFS.y1 - bCB.y2, bCB.y1 - bFS.y2);
      assert.ok(gx >= 5 || gy >= 5, `${W}x${H} sideline FS/CB tags (>6 yd apart) must separate on screen (gx=${gx.toFixed(1)}, gy=${gy.toFixed(1)})`);
    } finally {
      rs();
    }

    const sack = {
      phase: "dead",
      los: 30,
      ballX: 26.67,
      carrier: "o_QB",
      byId: {},
      ball: { x: 26.5, y: 22 },
      offense: [
        { id: "o_QB", side: "O", pos: "QB", role: "qb", x: 26.5, y: 22, down: 1 },
        { id: "o_X", side: "O", pos: "WR", role: "x", x: 9, y: 50, down: 0 },
      ],
      defense: [
        { id: "d_LE", side: "D", pos: "EDGE", role: "LE", x: 26.8, y: 22.4, down: 1 },
        { id: "d_FS", side: "D", pos: "S", role: "FS", x: 14, y: 54, down: 0 },
        { id: "d_SS", side: "D", pos: "S", role: "SS", x: 39, y: 52, down: 0 },
      ],
    };
    for (const p of [...sack.offense, ...sack.defense]) sack.byId[p.id] = p;
    const gSack = pic.fitResultGoal({ mode: "tv" }, sack, W / H, safe, 1.25, true);
    assert.equal(gSack.ok, true, `${W}x${H} deep-drop sack must frame cleanly`);
    const pDeep = projectHead(gSack, W, H, sack.byId.d_FS.x, sack.byId.d_FS.y, 2.0 * 1.25 + 0.2);
    assert.ok(pDeep.y - 22 >= topPx + 6, `${W}x${H} deep-drop sack FS tag top ${(pDeep.y - 22).toFixed(1)} must stay below HUD ${topPx}`);
  }

  // 3. Sheet never pairs deep-cross PA concepts (13 Leak Shot, Yankee, PA Crossers) with across (Zip)
  // motion, while leaving manual Zip callable on all three.
  const mcvay = m.install.installFor("mcvay");
  const shanahan = m.install.installFor("shanahan");
  const johnson = m.install.installFor("johnson");
  for (const sec of Object.keys(m.sheet.SECTIONS)) {
    for (const q of m.sheet.quickCalls(mcvay, sec, SIT)) {
      if (q.call.play === "13-leak-shot") assert.notEqual(q.call.motion, "across", `McVay ${sec} 13 Leak Shot must not carry Zip (across) motion`);
    }
    for (const q of m.sheet.quickCalls(shanahan, sec, SIT)) {
      if (q.call.play === "yankee") assert.notEqual(q.call.motion, "across", `Shanahan ${sec} Yankee must not carry Zip (across) motion`);
    }
    for (const q of m.sheet.quickCalls(johnson, sec, SIT)) {
      if (q.call.play === "pa-crossers") assert.notEqual(q.call.motion, "across", `Johnson ${sec} PA Crossers must not carry Zip (across) motion`);
    }
  }
  const paCrossers = m.sheet.quickCalls(johnson, "thirdLong", { ...SIT, down: 3, togo: 8 }).find((q) => q.call.play === "pa-crossers").call;
  assert.equal(paCrossers.motion, "none");
  assert.equal(m.call.normalizeCall({ ...paCrossers, motion: "across" }).motion, "across", "coach can still add Zip manually to PA Crossers");
  const leakCall = m.sheet.quickCalls(mcvay, "thirdLong", { ...SIT, down: 3, togo: 8 }).find((q) => q.call.play === "13-leak-shot").call;
  assert.equal(leakCall.motion, "none");
  assert.equal(leakCall.protection, "max");
  const c3 = trial(m, leakCall, { force: () => neutral({ coverage: "cover3", personnel: "base" }), reps: 80 });
  assert.ok(c3.yards >= 10.0, `McVay 3rd & Long 13 Leak Shot vs Cover 3 expected >= 10 YPA, got ${c3.yards.toFixed(1)}`);
  assert.ok(c3.away < 0.3, `McVay 3rd & Long 13 Leak Shot vs Cover 3 throwaways expected < 0.30, got ${c3.away.toFixed(2)}`);
});

test("Y Shift holds a full 1.0 s legal set in sim time while non-shift set motions stay at 0.6 s", async () => {
  const m = await modules();
  const { COVERAGES } = await load("qb/js/sim/defense.js");
  const { FORMATIONS } = await load("qb/js/sim/offense.js");
  const team = m.roster.createTeam();

  // Check shiftSystem (Johnson) + non-shiftSystem (Shanahan) across Huddle, Hurry-up and Milk it,
  // including iPro/dime where defenders walk farthest after the TE shifts.
  const shiftCases = [
    { book: "johnson", form: "tight13", play: "duo", pers: "base", cov: "cover3" },
    { book: "johnson", form: "aceTwins", play: "pa-crossers", pers: "nickel", cov: "cover1" },
    { book: "johnson", form: "iPro", play: "pa-crossers", pers: "dime", cov: "cover0" },
    { book: "shanahan", form: "iPro", play: "drift", pers: "dime", cov: "cover0" },
  ];
  for (const tempo of ["normal", "hurry", "milk"]) {
    for (const c of shiftCases) {
      const f = FORMATIONS[c.form];
      const call = m.call.normalizeCall({ book: c.book, personnel: f.personnel, formation: c.form, dir: 1, play: c.play, motion: "shift", tempo });
      const play = m.snap.createPlay({ call, defense: neutral({ coverage: c.cov, personnel: c.pers }), sit: SIT, seed: 101, team, lineup: m.roster.lineupFor(team, f) });
      const s = play.state;
      let doneT = null;
      let donePos = null;
      let sawDefRealign = false;
      let maxManDrift = 0;
      let preSnapMan = null;
      let snapped = false;
      for (let i = 0; i < 800; i++) {
        if (s.motion && s.motion.done && doneT === null) {
          doneT = s.t;
          const man = s.byId[s.motion.id];
          donePos = { x: man.x, y: man.y };
        }
        if (s.motion && s.phase === "presnap") {
          for (const d of s.defense) {
            if (Math.hypot(d.vx, d.vy) > 0.3) sawDefRealign = true;
          }
        }
        if (doneT !== null && s.phase === "presnap") {
          assert.equal(s.hc.postMotion, null, `${c.book}/${c.form}/${tempo}: postMotion snapshot must wait until snap after 1.0 s set`);
          const man = s.byId[s.motion.id];
          maxManDrift = Math.max(maxManDrift, Math.hypot(man.x - donePos.x, man.y - donePos.y));
          preSnapMan = { vx: man.vx, vy: man.vy, facing: man.facing };
        }
        const prevPhase = s.phase;
        const prevT = s.t;
        const prevClock = s.playClock;
        play.tick();
        assert.notEqual(s.result && s.result.kind, "delay", `${c.book}/${c.form}/${tempo} delayed`);
        if (prevPhase === "presnap" && s.phase === "live") {
          snapped = true;
          const pause = prevT - doneT;
          assert.ok(pause >= 1.0 && pause <= 1.05, `${c.book}/${c.form}/${tempo}: shift set pause ${pause.toFixed(3)} s must be >= 1.0 s`);
          assert.ok(prevClock > 0.85, `${c.book}/${c.form}/${tempo}: shift clipped near play-clock floor (${prevClock.toFixed(2)} s)`);
          assert.ok(maxManDrift <= 0.02, `${c.book}/${c.form}/${tempo}: shifting TE drifted ${maxManDrift.toFixed(3)} yd after setting`);
          assert.equal(Math.hypot(preSnapMan.vx, preSnapMan.vy), 0, `${c.book}/${c.form}/${tempo}: shifting TE still moving before snap`);
          const faceErr = Math.abs(Math.atan2(Math.sin(preSnapMan.facing - Math.PI / 2), Math.cos(preSnapMan.facing - Math.PI / 2)));
          assert.ok(faceErr < 0.05, `${c.book}/${c.form}/${tempo}: shifting TE not squared downfield (err ${faceErr.toFixed(2)} rad)`);
          assert.equal(s.hc.postMotion?.source, "drawn", `${c.book}/${c.form}/${tempo}: postMotion drawn snapshot captured at snap`);
          for (const d of s.defense) {
            const blitzer = d.ai.assign.t === "rush" && d.pos !== "DL" && d.pos !== "EDGE";
            let k = s.tell || 0;
            if (blitzer) k = Math.min(1, k * 1.25);
            if (COVERAGES[s.coverageKey]?.fake && !blitzer && d.y - s.los < 3) k = 0;
            const tx = d.show.x + (d.truePre.x - d.show.x) * k;
            const ty = d.show.y + (d.truePre.y - d.show.y) * k;
            const off = Math.hypot(d.x - tx, d.y - ty);
            assert.ok(off <= 0.25, `${c.book}/${c.form}/${tempo}: ${d.role} off landmark by ${off.toFixed(2)} yd at snap`);
            const snapD = s.hc.postMotion.def[d.id];
            const snapOff = Math.hypot(snapD.x - tx, snapD.y - ty);
            assert.ok(snapOff <= 0.25, `${c.book}/${c.form}/${tempo}: postMotion ${d.role} off settled landmark by ${snapOff.toFixed(2)} yd`);
          }
          break;
        }
      }
      assert.ok(snapped, `${c.book}/${c.form}/${tempo} never snapped`);
      if (c.form === "iPro" && c.pers === "dime") {
        assert.ok(sawDefRealign, `${c.book}/${c.form}/${tempo}: defenders must realign during the shift and settle within 0.25 yd`);
      }
    }
  }

  // Non-shift set motions stay at ~0.6 s.
  for (const [mot, form, playId] of [["across", "gunTrey", "dagger-stick"], ["return", "gunDoubles", "dagger-stick"], ["orbit", "gunDoubles", "dagger-stick"]]) {
    const f = FORMATIONS[form];
    const call = m.call.normalizeCall({ book: "shanahan", personnel: f.personnel, formation: form, dir: 1, play: playId, motion: mot, tempo: "normal" });
    const play = m.snap.createPlay({ call, defense: neutral({ coverage: "cover3", personnel: "nickel" }), sit: SIT, seed: 101, team, lineup: m.roster.lineupFor(team, f) });
    const s = play.state;
    let doneT = null;
    for (let i = 0; i < 800; i++) {
      if (s.motion && s.motion.done && doneT === null) doneT = s.t;
      const prevPhase = s.phase;
      const prevT = s.t;
      play.tick();
      if (prevPhase === "presnap" && s.phase === "live") {
        const pause = prevT - doneT;
        assert.ok(pause >= 0.58 && pause <= 0.68, `${mot}: set pause ${pause.toFixed(3)} s should stay ~0.6 s`);
        break;
      }
    }
  }

  // Cadence "Hut!" fires at 0.65 s after a shift sets and 0.25 s after other non-jet motions.
  const mainSrc = fs.readFileSync(path.join(ROOT, "hc", "js", "main.js"), "utf8");
  assert.ok(/m\.doneT\s*>=\s*\(m\.type === "shift" \? 0\.65 : 0\.25\)/.test(mainSrc), "Hut! cadence must trigger at 0.65 s for shifts and 0.25 s for other motions");
});

test("drawn separator keeps locked block pairs together, bounds 1-frame jumps across all 5 books (3D + 2D), and resolves inverted free pairs smoothly", async () => {
  if (!globalThis.location) globalThis.location = { search: "" };
  const m = await modules();
  const pic = await load("hc/js/picture.js");
  const { PLAYBOOK_ORDER } = await load("qb/js/sim/playbooks.js");
  const { FORMATIONS } = m.offense;
  const team = m.roster.createTeam();

  // Collect every unique play-sheet call across all 5 books and all sections.
  const defaultSit = { down: 1, togo: 10, los: 30, ballX: 26.67, quarter: 1, clock: 900, margin: 0, timeouts: 3 };
  const uniqueCalls = [];
  const seen = new Set();
  for (const bookId of PLAYBOOK_ORDER) {
    const inst = m.install.installFor(bookId);
    for (const sec of Object.keys(m.sheet.SECTIONS)) {
      const sit =
        sec === "redZone" ? { ...defaultSit, los: 85 } :
        sec === "goalLine" ? { ...defaultSit, los: 97 } :
        sec === "backedUp" ? { ...defaultSit, los: 6 } :
        sec === "thirdShort" ? { ...defaultSit, down: 3, togo: 2 } :
        sec === "thirdMedium" ? { ...defaultSit, down: 3, togo: 5 } :
        sec === "thirdLong" ? { ...defaultSit, down: 3, togo: 10 } :
        sec === "fourth" ? { ...defaultSit, down: 4, togo: 2 } :
        sec === "twoMinute" ? { ...defaultSit, quarter: 2, clock: 75 } :
        sec === "fourMinute" ? { ...defaultSit, quarter: 4, clock: 180, margin: 7 } :
        defaultSit;
      for (const qc of m.sheet.quickCalls(inst, sec, sit)) {
        const c = qc.call;
        const key = `${c.book}|${c.personnel}|${c.formation}|${c.play}|${c.motion}|${c.protection}|${c.tag}`;
        if (seen.has(key)) continue;
        seen.add(key);
        uniqueCalls.push(c);
      }
    }
  }
  assert.ok(uniqueCalls.length >= 100, `expected full 5-book play sheet (>=100 calls, got ${uniqueCalls.length})`);

  const covs = ["cover3", "cover1", "cover0"];
  const motionMod = await load("qb/js/gameday/motion.js");
  const { whoFalls, tacklePlan, createMotion, createAfter, createApart, createBefore, createCatchEase, createMeshEase, tackleEase, shoveEase } = motionMod;
  const { createCaptured, parseClips } = await load("qb/js/gameday/captured.js");
  const overlay = await load("qb/js/gameday/overlay.js");
  for (const mode of [
    { name: "3D-1.25", on3d: true, figScale: 1.25, seedOffsets: [100, 200], maxTotalApart: 4, maxCombRushApart: 48 },
    { name: "3D-1.14", on3d: true, figScale: 1.14, seedOffsets: [100, 200], maxTotalApart: 3, maxCombRushApart: 2 },
    { name: "2D", on3d: false, figScale: 1.25, seedOffsets: [100], maxTotalApart: 2, maxCombRushApart: 0 },
  ]) {
    let rushApartFrames = 0;
    let totalApartFrames = 0;
    let combRushApartFrames = 0;
    let peakOvershoot = 0;
    let maxSepJump = 0;
    let maxSepDelta = 0;
    let maxAirContactSepDelta = 0;
    let maxFallerWhistleSepDelta = 0;
    let tacklePlansChecked = 0;
    let tacklePlanMismatches = 0;
    let lockedPairTicks = 0;
    for (let ci = 0; ci < uniqueCalls.length; ci++) {
      const c = uniqueCalls[ci];
      const form = FORMATIONS[c.formation];
      const pers = ["21", "12", "13", "22"].includes(c.personnel) ? "base" : "nickel";
      for (const seedOffset of mode.seedOffsets) {
        const cov = covs[(ci + (seedOffset === 200 ? 1 : 0)) % covs.length];
        const play = m.snap.createPlay({
          call: c,
          defense: { coverage: cov, personnel: pers, front: "four", blitz: cov === "cover0" ? 6 : 5, press: 0, disguise: 0, shell: null, leverage: 0 },
          sit: { down: 1, toGo: 10, los: 30, quarter: 1, clock: 900, scoreDiff: 0, ballX: 26.67, hash: 0 },
          seed: seedOffset + ci,
          team,
          lineup: m.roster.lineupFor(team, form),
        });
        const sep = pic.createDrawnSeparator();
        const motion = mode.on3d ? createMotion() : null;
        const apart = mode.on3d ? createApart() : null;
        const engStart = new Map();
        const prevDrawn = new Map();
        const prevRaw = new Map();
        const prevOff = new Map();
        let prevPhase = null;
        let wasLoose = false;
        let liveTick = 0;
        let now = 1.0;
        for (let tick = 0; tick < 1200; tick++) {
          const done = play.tick();
          const s = play.state;
          now += 1 / 60;
          const all = [...s.offense, ...s.defense];
          const raw = new Map();
          for (const p of all) raw.set(p.id, [p.x, p.y]);
          const fallers = mode.on3d && s.phase === "dead" && s.result ? whoFalls(s) : null;
          const rawPlan = fallers ? tacklePlan(s, fallers) : null;
          const restore = sep.apply(s, { figScale: mode.figScale, dt: 1 / 60, cut: tick === 0, on3d: mode.on3d });
          if (mode.on3d && prevPhase !== "dead" && s.phase === "dead" && rawPlan) {
            tacklePlansChecked++;
            const drawPlan = tacklePlan(s, fallers);
            if (JSON.stringify(drawPlan) !== JSON.stringify(rawPlan)) tacklePlanMismatches++;
            for (const id of fallers) {
              const pl = s.byId[id];
              const po = prevOff.get(id);
              const r = raw.get(id);
              if (pl && po && r) {
                const sd = Math.hypot((pl.x - r[0]) - po[0], (pl.y - r[1]) - po[1]);
                if (sd > maxFallerWhistleSepDelta) maxFallerWhistleSepDelta = sd;
              }
            }
          }
          if (mode.on3d) {
            const dead = s.phase === "dead";
            const presnap = s.phase === "presnap";
            const ctx = { state: s, snap: tick === 0, deadFor: 0, replay: false, huddle: false, fallers };
            const list = all.map((p) => ({ p, pose: motion.pose(p, ctx, now, null, null), x: p.x, y: p.y, v: null, sepX: p.x, sepY: p.y }));
            if (!dead) {
              apart.update(list, mode.figScale, 1 / 60, tick === 0 || wasLoose, !presnap);
              if (!presnap && !s.hc?.runFilm) {
                const byIdItem = new Map(list.map((it) => [it.p.id, it]));
                let combRushApart = false;
                for (const b of s.offense) {
                  if (b.down > 0) continue;
                  if (b.block && b.block.engaged && b.block.rusherId) {
                    const d = s.byId[b.block.rusherId];
                    if (d && !(d.down > 0) && d.rush && d.rush.phase === "engaged" && d.rush.blockerId === b.id) {
                      const ra = raw.get(b.id);
                      const rb = raw.get(d.id);
                      const rawD = Math.hypot(rb[0] - ra[0], rb[1] - ra[1]);
                      const ib = byIdItem.get(b.id);
                      const idItem = byIdItem.get(d.id);
                      const combD = Math.hypot(idItem.x - ib.x, idItem.y - ib.y);
                      if (rawD <= 1.55 && combD > 1.55) combRushApart = true;
                      const pk = `${b.id}|${d.id}`;
                      if (!engStart.has(pk)) engStart.set(pk, s.t);
                      if (s.t - engStart.get(pk) <= 0.35) {
                        const ob = Math.hypot(ib.x - ib.sepX, ib.y - ib.sepY);
                        const od = Math.hypot(idItem.x - idItem.sepX, idItem.y - idItem.sepY);
                        if (ob > peakOvershoot) peakOvershoot = ob;
                        if (od > peakOvershoot) peakOvershoot = od;
                      }
                    }
                  }
                }
                if (combRushApart) combRushApartFrames++;
              }
            }
            wasLoose = dead;
          }
          if (s.phase !== "presnap" && s.phase !== "dead") {
            liveTick++;
            if (!s.hc?.runFilm) {
              let rushApart = false;
              let anyApart = false;
              for (const b of s.offense) {
                if (b.down > 0) continue;
                if (b.block && b.block.engaged && b.block.rusherId) {
                  const d = s.byId[b.block.rusherId];
                  if (d && !(d.down > 0) && d.rush && d.rush.phase === "engaged" && d.rush.blockerId === b.id) {
                    lockedPairTicks++;
                    const ra = raw.get(b.id);
                    const rb = raw.get(d.id);
                    const rawD = Math.hypot(rb[0] - ra[0], rb[1] - ra[1]);
                    const drawnD = Math.hypot(d.x - b.x, d.y - b.y);
                    if (rawD <= 1.55 && drawnD > 1.55) {
                      rushApart = true;
                      anyApart = true;
                    }
                  }
                }
                if (b.screenBlock && b.screenBlock.engaged) {
                  const d = s.byId[b.screenBlock.engaged];
                  if (d && !(d.down > 0)) {
                    lockedPairTicks++;
                    const ra = raw.get(b.id);
                    const rb = raw.get(d.id);
                    const rawD = Math.hypot(rb[0] - ra[0], rb[1] - ra[1]);
                    const drawnD = Math.hypot(d.x - b.x, d.y - b.y);
                    if (rawD <= 1.55 && drawnD > 1.55) anyApart = true;
                  }
                }
              }
              if (rushApart) rushApartFrames++;
              if (anyApart) totalApartFrames++;
            }
            if (liveTick > 1) {
              const airContact = s.phase === "air" || s.phase === "yac";
              for (const p of all) {
                const [rx, ry] = raw.get(p.id);
                const ox = p.x - rx;
                const oy = p.y - ry;
                const po = prevOff.get(p.id) || [0, 0];
                const pd = prevDrawn.get(p.id);
                const pr = prevRaw.get(p.id);
                if ((Math.hypot(ox, oy) > 1e-4 || Math.hypot(po[0], po[1]) > 1e-4) && pd && pr) {
                  const sd = Math.hypot(ox - po[0], oy - po[1]);
                  const rawStep = Math.hypot(rx - pr[0], ry - pr[1]);
                  const j = Math.hypot(p.x - pd[0], p.y - pd[1]);
                  if (sd > maxSepDelta) maxSepDelta = sd;
                  if (airContact && sd > maxAirContactSepDelta) maxAirContactSepDelta = sd;
                  if (j > rawStep && j > maxSepJump) maxSepJump = j;
                }
              }
            }
          }
          prevPhase = s.phase;
          prevDrawn.clear();
          prevRaw.clear();
          prevOff.clear();
          for (const p of all) {
            const [rx, ry] = raw.get(p.id);
            prevDrawn.set(p.id, [p.x, p.y]);
            prevRaw.set(p.id, [rx, ry]);
            prevOff.set(p.id, [p.x - rx, p.y - ry]);
          }
          restore();
          if (done) break;
        }
      }
    }
    assert.ok(lockedPairTicks > 20000, `${mode.name}: expected >20k locked pair-ticks, got ${lockedPairTicks}`);
    assert.equal(rushApartFrames, 0, `${mode.name}: rush/pass-block locked pairs must never be drawn apart (${rushApartFrames} frames)`);
    assert.ok(totalApartFrames <= mode.maxTotalApart, `${mode.name}: total locked-apart frames too high (${totalApartFrames} > ${mode.maxTotalApart})`);
    assert.ok(maxSepDelta <= 0.60, `${mode.name}: largest 1-frame separator delta ${maxSepDelta.toFixed(3)} yd must stay <= 0.60 yd`);
    assert.ok(maxAirContactSepDelta <= 0.60, `${mode.name}: largest 1-frame air/YAC contact separator delta ${maxAirContactSepDelta.toFixed(3)} yd must stay <= 0.60 yd`);
    assert.ok(maxSepJump <= 0.65, `${mode.name}: largest 1-frame separator-amplified jump ${maxSepJump.toFixed(3)} yd must stay <= 0.65 yd`);
    if (mode.on3d) {
      assert.ok(combRushApartFrames <= mode.maxCombRushApart, `${mode.name}: combined sep+createApart locked rush/pass-block apart frames ${combRushApartFrames} > ${mode.maxCombRushApart}`);
      assert.ok(peakOvershoot < 0.45, `${mode.name}: combined sep+createApart peak overshoot off target ${peakOvershoot.toFixed(3)} yd must stay < 0.45 yd`);
      assert.ok(tacklePlansChecked >= 30, `${mode.name}: expected >=30 tackled snaps checked, got ${tacklePlansChecked}`);
      assert.equal(tacklePlanMismatches, 0, `${mode.name}: separator must not alter engine tacklePlan (${tacklePlanMismatches} mismatches)`);
      assert.ok(maxFallerWhistleSepDelta <= 0.35, `${mode.name}: faller whistle separator jump ${maxFallerWhistleSepDelta.toFixed(3)} yd must stay <= 0.35 yd`);
    }
  }

  // Stalled-frame guard (dt = 0.05, 0.083, and a single 0.10 s hitch at contact):
  // zero locked rush/pass-block pairs drawn apart and no 1-frame separator step above 60 Hz.
  {
    const stallSnaps = [
      { call: m.call.normalizeCall({ book: "mccarthy", personnel: "11", formation: "gunDoubles", dir: 1, motion: "none", protection: "weak", play: "lion", tempo: "normal" }), cov: "cover3", pers: "nickel", seed: 250 },
      { call: m.call.normalizeCall({ book: "shanahan", personnel: "21", formation: "iPro", dir: 1, motion: "none", protection: "slide", play: "drift", tempo: "normal" }), cov: "cover3", pers: "base", seed: 11 },
      { call: m.call.normalizeCall({ book: "shanahan", personnel: "21", formation: "iPro", dir: 1, motion: "none", protection: "slide", play: "yankee", tempo: "normal" }), cov: "cover3", pers: "base", seed: "sj:yankee-c3:1" },
    ];
    const runStallMode = (stepMode) => {
      let lockedApart = 0;
      let maxSepStep = 0;
      for (const sc of stallSnaps) {
        const play = m.snap.createPlay({
          call: sc.call,
          defense: { coverage: sc.cov, personnel: sc.pers, front: "four", blitz: 5, press: 0, disguise: 0, shell: null, leverage: 0 },
          sit: { down: 1, toGo: 10, los: 30, quarter: 1, clock: 900, scoreDiff: 0, ballX: 26.67, hash: 0 },
          seed: sc.seed,
          team,
          lineup: m.roster.lineupFor(team, FORMATIONS[sc.call.formation]),
        });
        const sep = pic.createDrawnSeparator();
        const motion = createMotion();
        const apart = createApart();
        const prevOff = new Map();
        let hitchUsed = false;
        let wasLoose = false;
        let now = 1.0;
        for (let frame = 0; frame < 600; frame++) {
          let dt = 1 / 60;
          let ticks = 1;
          if (stepMode === "0.05") { dt = 0.05; ticks = 3; }
          else if (stepMode === "0.083") { dt = 5 / 60; ticks = 5; }
          else if (stepMode === "hitch") {
            const s0 = play.state;
            const nearContact = !hitchUsed && s0.phase === "live" && s0.defense.some((d) => d.rush && d.rush.phase === "engaged");
            if (nearContact) { hitchUsed = true; dt = 0.1; ticks = 6; }
          }
          let done = false;
          for (let k = 0; k < ticks; k++) {
            done = play.tick();
            if (done) break;
          }
          now += dt;
          const s = play.state;
          const all = [...s.offense, ...s.defense];
          const raw = new Map(all.map((p) => [p.id, [p.x, p.y]]));
          const restore = sep.apply(s, { figScale: 1.25, dt, cut: frame === 0, on3d: true });
          const dead = s.phase === "dead";
          const presnap = s.phase === "presnap";
          const ctx = { state: s, snap: frame === 0, deadFor: 0, replay: false, huddle: false, fallers: dead && s.result ? whoFalls(s) : null };
          const list = all.map((p) => ({ p, pose: motion.pose(p, ctx, now, null, null), x: p.x, y: p.y, v: null }));
          if (!dead) {
            apart.update(list, 1.25, dt, frame === 0 || wasLoose, !presnap);
            if (!presnap) {
              const byIdItem = new Map(list.map((it) => [it.p.id, it]));
              for (const b of s.offense) {
                if (b.down > 0 || !b.block?.engaged || !b.block.rusherId) continue;
                const d = s.byId[b.block.rusherId];
                if (!d || d.down > 0 || !d.rush || d.rush.phase !== "engaged" || d.rush.blockerId !== b.id) continue;
                const ra = raw.get(b.id), rb = raw.get(d.id);
                if (Math.hypot(rb[0] - ra[0], rb[1] - ra[1]) <= 1.55) {
                  if (Math.hypot(d.x - b.x, d.y - b.y) > 1.55) lockedApart++;
                  const ib = byIdItem.get(b.id), idIt = byIdItem.get(d.id);
                  if (Math.hypot(idIt.x - ib.x, idIt.y - ib.y) > 1.55) lockedApart++;
                }
              }
              if (frame > 0) {
                for (const p of all) {
                  const r = raw.get(p.id);
                  const ox = p.x - r[0], oy = p.y - r[1];
                  const po = prevOff.get(p.id);
                  if (po) {
                    const sd = Math.hypot(ox - po[0], oy - po[1]);
                    if (sd > maxSepStep) maxSepStep = sd;
                  }
                }
              }
            }
          }
          wasLoose = dead;
          prevOff.clear();
          for (const p of all) {
            const r = raw.get(p.id);
            prevOff.set(p.id, [p.x - r[0], p.y - r[1]]);
          }
          restore();
          if (done) break;
        }
      }
      return { lockedApart, maxSepStep };
    };
    const base60 = runStallMode("60hz");
    assert.equal(base60.lockedApart, 0, `60Hz stall baseline lockedApart=${base60.lockedApart}`);
    for (const sm of ["0.05", "0.083", "hitch"]) {
      const r = runStallMode(sm);
      assert.equal(r.lockedApart, 0, `stalled ${sm}: locked rush/pass-block pairs drawn apart (${r.lockedApart})`);
      assert.ok(r.maxSepStep <= base60.maxSepStep + 1e-4, `stalled ${sm}: max 1-frame separator step ${r.maxSepStep.toFixed(3)} exceeded 60 Hz ${base60.maxSepStep.toFixed(3)}`);
    }
  }

  // 16-snap 3D overlap, clip, dead-ball pile, and whistle-jump baselines (post-#181/#173).
  {
    const { createRunFilm } = await load("qb/js/sim/run-film.js");
    const buf = fs.readFileSync(path.join(ROOT, "qb/js/gameday/assets/mocap.bin"));
    const lib = parseClips(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
    const W = 1280, H = 720, scale = 1.25;
    const safe = pic.resultSafeBand({ w: W, h: H, topPx: 110, resH: 220 });
    const LINEMAN = { OL: 1, DL: 1, EDGE: 1 };
    const girth = (p) => (LINEMAN[p.pos] ? 0.45 : 0.31);
    const bench16 = [
      { name: "iPro_drift_s11", book: "shanahan", pers: "21", formation: "iPro", motion: "across", protection: "weak", play: "drift", cov: "cover3", blitz: 5, los: 30, seed: 11 },
      { name: "bubble_s2", book: "shanahan", pers: "11", formation: "gunTrips", play: "bubbleScreen", cov: "cover1", blitz: 5, los: 24, seed: 2 },
      { name: "insideZone_s1", book: "shanahan", pers: "11", formation: "gunTrips", play: "insideZone", cov: "cover2", blitz: 5, los: 24, seed: 1 },
      { name: "drift_orbit_s3", book: "mcvay", pers: "11", formation: "gunTrips", motion: "orbit", protection: "half", play: "drift", cov: "cover1", blitz: 5, los: 24, seed: 3 },
      { name: "sack_s8", book: "shanahan", pers: "11", formation: "gunTrips", play: "drift", cov: "cover1", blitz: 6, los: 35, seed: 8 },
      { name: "sack_s28", book: "shanahan", pers: "11", formation: "gunTrips", play: "yankee", cov: "cover0", blitz: 6, los: 35, seed: 28 },
      { name: "yac_jump_s6", book: "reid", pers: "11", formation: "gunTrips", play: "stick", cov: "cover2", blitz: 5, los: 35, seed: 6 },
      { name: "yac_headon_s47", book: "shanahan", pers: "11", formation: "gunDoubles", play: "paCrossers", cov: "fireZone", blitz: 6, los: 35, seed: 47 },
      { name: "yac_headon_s58", book: "shanahan", pers: "11", formation: "gunDoubles", play: "paCrossers", cov: "fireZone", blitz: 6, los: 35, seed: 58 },
      { name: "wideZone_brown_s4", book: "shanahan", pers: "21", formation: "iPro", play: "wideZone", cov: "cover3", blitz: 5, los: 30, seed: 4 },
      { name: "duo_iPro_s7", book: "mcvay", pers: "21", formation: "iPro", play: "duo", cov: "cover3", blitz: 5, los: 30, seed: 7 },
      { name: "dagger_trey_jet_s5", book: "shanahan", pers: "11", formation: "gunTrey", motion: "jet", play: "daggerStick", cov: "cover1", blitz: 5, los: 30, seed: 5 },
      { name: "mesh_bunch_s9", book: "mcvay", pers: "11", formation: "gunBunch", play: "mesh", cov: "cover3", blitz: 5, los: 30, seed: 9 },
      { name: "yankee_ace_s12", book: "shanahan", pers: "12", formation: "aceTwins", play: "yankee", cov: "cover3", blitz: 5, los: 30, seed: 12 },
      { name: "shallow_doubles_s14", book: "shanahan", pers: "11", formation: "gunDoubles", play: "drive", cov: "cover2", blitz: 5, los: 30, seed: 14 },
      { name: "leak_tight13_s16", book: "mcvay", pers: "13", formation: "tight13", protection: "max", play: "leakShot", cov: "cover3", blitz: 5, los: 30, seed: 16 },
    ];
    let totalOv = 0, totalSev = 0, totalClip = 0;
    let dead0Piles = 0, dead0TagOv = 0, dead05Piles = 0, dead05TagOv = 0;
    let maxWhistleJump = 0, maxTacklerJump = 0;
    for (const cfg of bench16) {
      const call = m.call.normalizeCall({
        book: cfg.book,
        personnel: cfg.pers || "11",
        formation: cfg.formation,
        dir: 1,
        motion: cfg.motion || "none",
        protection: cfg.protection || "slide",
        play: cfg.play,
        tempo: "normal",
      });
      const play = m.snap.createPlay({
        call,
        defense: { coverage: cfg.cov, personnel: "base", front: "four", blitz: cfg.blitz || 5, press: 0, disguise: 0, shell: null, leverage: 0 },
        sit: { down: 1, toGo: 10, los: cfg.los || 35, quarter: 1, clock: 900, scoreDiff: 0, ballX: 26.67, hash: 0 },
        seed: cfg.seed,
        team,
        lineup: m.roster.lineupFor(team, FORMATIONS[call.formation]),
      });
      const sep = pic.createDrawnSeparator();
      const motion = createMotion();
      const after = createAfter();
      const apart = createApart();
      const before = createBefore();
      const catchEase = createCatchEase();
      const meshEase = createMeshEase();
      const cap = createCaptured(lib);
      const lying = [];
      const prevDrawn = new Map();
      let deadAt = null, wasLoose = false, now = 0;
      for (let ticks = 0; ticks < 900; ticks++) {
        const dt = 1 / 60;
        if (!play.result) play.tick();
        now += dt;
        const s = play.state;
        const dead = s.phase === "dead";
        const presnap = s.phase === "presnap";
        if (dead && deadAt === null) deadAt = now;
        const g = dead ? pic.fitResultGoal({ mode: "tv" }, s, W / H, safe, scale, true) : null;
        const restore = sep.apply(s, { figScale: scale, dt, cut: ticks === 0, pose: g, W, H, on3d: true });
        try {
          const all = [...s.offense, ...s.defense];
          const fallers = dead && s.result ? whoFalls(s) : null;
          const deadFor = deadAt === null ? 0 : now - deadAt;
          const ctx = { state: s, lead: 0, huddle: false, fallers, deadFor, replay: false, snap: ticks === 0, eyes: undefined, eyesUp: 0, alone: false };
          const eased = catchEase.update(s, { now, lead: 0, replay: false, deadFor, cut: ticks === 0 });
          const meshed = meshEase.update(s, now, ticks === 0, false);
          const lunged = tackleEase(s, fallers, deadFor);
          const out = shoveEase(s, deadFor) || [];
          after.update(s, { deadFor, dt, replay: false, fallers, down: cap.down, bodies: lying, apart, scale, shoved: out, huddle: false, home: "O" });
          before.update(s, { now, cut: ticks === 0, scale });
          const moved = [eased, meshed, lunged, ...out];
          const list = [];
          for (const p of all) {
            const run = out.find((e) => e.id === p.id) || null;
            const on = after.get(p.id) || run;
            const led = before.get(p.id);
            const it = { p, build: { h: 1, w: 1 }, pose: motion.pose(p, ctx, now, on, led), x: p.x, y: p.y, v: on ? [on.vx, on.vy] : null };
            if (on && on !== run) { it.x += on.dx; it.y += on.dy; }
            if (led) { it.x += led.dx; it.y += led.dy; }
            for (const e of moved) {
              if (!e || p.id !== e.id || (e !== on && out.includes(e))) continue;
              it.x += e.dx;
              it.y += e.dy;
            }
            list.push(it);
          }
          if (!dead) apart.update(list, scale, dt, ticks === 0 || wasLoose, !presnap);
          wasLoose = dead;
          lying.length = 0;
          for (const it of list) {
            it.J = cap.joints(it, ctx, now, scale);
            if (cap.down(it.p.id) || it.pose.kind === "down") {
              const J = it.J;
              lying.push(J.head[0], J.head[1], J.pelvis[0], J.pelvis[1], (J.legs[0].ankle[0] + J.legs[1].ankle[0]) / 2, (J.legs[0].ankle[1] + J.legs[1].ankle[1]) / 2);
            }
          }
          if (!presnap && !dead) {
            const cid = s.carrier || (s.ball && s.ball.state === "held" && s.qb ? s.qb.id : null);
            for (let i = 0; i < list.length; i++) {
              const a = list[i];
              if (a.p.down > 0 && !a.p.block) continue;
              for (let j = i + 1; j < list.length; j++) {
                const b = list[j];
                if (b.p.down > 0 && !b.p.block) continue;
                if (a.p.block === b.p.id || b.p.block === a.p.id) continue;
                if ((a.p.block && a.p.block.rusherId === b.p.id) || (b.p.block && b.p.block.rusherId === a.p.id)) continue;
                if ((a.p.rush && a.p.rush.blockerId === b.p.id) || (b.p.rush && b.p.rush.blockerId === a.p.id)) continue;
                if (cid && ((a.p.id === cid && b.p.side === "D") || (b.p.id === cid && a.p.side === "D"))) continue;
                const d = Math.hypot(a.x - b.x, a.y - b.y);
                const minD = (girth(a.p) + girth(b.p)) * scale;
                if (d < minD) totalOv++;
                if (d < minD * 0.7) totalSev++;
                if (d < 0.5) totalClip++;
              }
            }
          }
          const checkDead = (is0) => {
            let pC = 0, tO = 0;
            for (let i = 0; i < list.length; i++) {
              for (let j = i + 1; j < list.length; j++) {
                if (fallers && fallers.has(list[i].p.id) && fallers.has(list[j].p.id)) continue;
                if (Math.hypot(list[i].x - list[j].x, list[i].y - list[j].y) < 0.78) pC++;
              }
            }
            const fx = g.lx - g.x, fy = g.ly - g.y, fz = g.lz - g.z, fl = Math.hypot(fx, fy, fz) || 1;
            const F = [fx / fl, fy / fl, fz / fl];
            const rl = Math.hypot(F[0], F[1]) || 1;
            const R = [F[1] / rl, -F[0] / rl, 0];
            const U = [R[1] * F[2] - R[2] * F[1], R[2] * F[0] - R[0] * F[2], R[0] * F[1] - R[1] * F[0]];
            const tanHalf = Math.tan(((g.fov || 42) * Math.PI) / 360);
            const defs = list.filter((it) => it.p.side === "D").map((it) => {
              const dx = it.J.head[0] - g.x, dy = it.J.head[1] - g.y, dz = it.J.head[2] + 0.2 - g.z;
              const dp = dx * F[0] + dy * F[1] + dz * F[2];
              return dp < 0.4 ? null : { x: (0.5 + (dx * R[0] + dy * R[1] + dz * R[2]) / (2 * dp * tanHalf * (W / H))) * W, y: (0.5 - (dx * U[0] + dy * U[1] + dz * U[2]) / (2 * dp * tanHalf)) * H };
            }).filter(Boolean).sort((a, b) => b.y - a.y || a.x - b.x);
            const placed = [];
            const boxes = defs.map((sp) => overlay.placeTagBox(sp.x, sp.y, 24, 17, { placed, W, H }));
            for (let i = 0; i < boxes.length; i++) {
              for (let j = i + 1; j < boxes.length; j++) {
                if (Math.max(boxes[j].x1 - boxes[i].x2, boxes[i].x1 - boxes[j].x2) < 0 && Math.max(boxes[j].y1 - boxes[i].y2, boxes[i].y1 - boxes[j].y2) < 0) tO++;
              }
            }
            if (is0) { dead0Piles += pC; dead0TagOv += tO; }
            else { dead05Piles += pC; dead05TagOv += tO; }
          };
          if (dead && deadFor === 0) {
            const plan = tacklePlan(s, fallers);
            for (const it of list) {
              const prev = prevDrawn.get(it.p.id);
              if (!prev) continue;
              const j = Math.hypot(it.x - prev[0], it.y - prev[1]);
              if (j > maxWhistleJump) maxWhistleJump = j;
              if (plan && it.p.id === plan.tackler && j > maxTacklerJump) maxTacklerJump = j;
            }
            checkDead(true);
          }
          if (dead && Math.abs(deadFor - 0.5) < 0.01) checkDead(false);
          prevDrawn.clear();
          for (const it of list) prevDrawn.set(it.p.id, [it.x, it.y]);
          if (dead && deadFor >= 0.55) break;
        } finally {
          restore();
        }
      }
    }
    // Known overlaps waiting on the shared picture's give-way fix:
    // - yac_headon_s58 o_RB:d_SAM (frames 249..265 severe, 252..263 hard clip), pushed together
    //   by motion.js createApart from raw/sep clearance of ~1.3 yd.
    // - yac_headon_s58 o_RT:o_RB (frames 281..299 severe, 286..294 hard clip), #192's cluster
    //   (motion.js exporting stepPlayClock); due back to 44 and 12 with the shared give-way fix.
    const hasStepPlayClock = typeof motionMod.stepPlayClock === "function";
    const maxSev = hasStepPlayClock ? 49 : 44;
    const maxClip = hasStepPlayClock ? 21 : 12;
    assert.ok(totalOv <= 1032, `16-snap 3D pipeline overlaps ${totalOv} > 1032`);
    assert.ok(totalSev <= maxSev, `16-snap 3D pipeline severe overlaps ${totalSev} > ${maxSev}`);
    assert.ok(totalClip <= maxClip, `16-snap 3D pipeline hard clips ${totalClip} > ${maxClip}`);
    assert.ok(dead0Piles <= 1 && dead0TagOv === 0, `16-snap Dead0 piles=${dead0Piles}, tagOv=${dead0TagOv}`);
    assert.ok(dead05Piles === 0 && dead05TagOv === 0, `16-snap Dead0.5 piles=${dead05Piles}, tagOv=${dead05TagOv}`);
    assert.ok(maxWhistleJump <= 0.265, `16-snap whistle jump ${maxWhistleJump.toFixed(3)} > 0.265`);
    assert.ok(maxTacklerJump <= 0.165, `16-snap tackler whistle jump ${maxTacklerJump.toFixed(3)} > 0.165`);

    const combCases = [
      { name: "iPro_drift_s11", book: "shanahan", personnel: "21", formation: "iPro", play: "drift", motion: "none", protection: "weak", cov: "cover3", dp: "base", blitz: 5, seed: 11 },
      { name: "bubble_s2", book: "shanahan", personnel: "11", formation: "gunTrips", play: "bubble-screen", motion: "none", protection: "weak", cov: "cover3", dp: "nickel", blitz: 5, seed: 2 },
      { name: "insideZone_s1", book: "shanahan", personnel: "11", formation: "gunDoubles", play: "inside-zone", motion: "none", protection: "weak", cov: "cover2", dp: "nickel", blitz: 4, seed: 1 },
      { name: "drift_orbit_s3", book: "shanahan", personnel: "11", formation: "gunTrey", play: "drift", motion: "orbit", protection: "weak", cov: "cover1", dp: "nickel", blitz: 5, seed: 3 },
      { name: "sack_s8", book: "shanahan", personnel: "21", formation: "iPro", play: "yankee", motion: "none", protection: "weak", cov: "cover0", dp: "base", blitz: 6, seed: 8 },
      { name: "sack_s28", book: "shanahan", personnel: "11", formation: "gunDoubles", play: "all-go", motion: "none", protection: "weak", cov: "cover0", dp: "nickel", blitz: 6, seed: 28 },
      { name: "yac_jump_s6", book: "shanahan", personnel: "11", formation: "gunDoubles", play: "dagger-stick", motion: "none", protection: "weak", cov: "cover3", dp: "nickel", blitz: 4, seed: 6 },
      { name: "yac_headon_s47", book: "shanahan", personnel: "11", formation: "gunDoubles", play: "dagger-stick", motion: "none", protection: "weak", cov: "cover3", dp: "nickel", blitz: 4, seed: 47 },
      { name: "yac_headon_s58", book: "shanahan", personnel: "11", formation: "gunDoubles", play: "dagger-stick", motion: "none", protection: "weak", cov: "cover3", dp: "nickel", blitz: 4, seed: 58 },
      { name: "wideZone_brown_s4", book: "shanahan", personnel: "21", formation: "iPro", play: "wide-zone", motion: "none", protection: "weak", cov: "cover3", dp: "base", blitz: 4, seed: 4 },
      { name: "duo_iPro_s7", book: "shanahan", personnel: "21", formation: "iPro", play: "duo", motion: "none", protection: "weak", cov: "cover3", dp: "base", blitz: 4, seed: 7 },
      { name: "dagger_trey_jet_s5", book: "shanahan", personnel: "11", formation: "gunTrey", play: "dagger-stick", motion: "jet", protection: "weak", cov: "cover3", dp: "nickel", blitz: 4, seed: 5 },
      { name: "mesh_bunch_s9", book: "reid", personnel: "11", formation: "gunBunch", play: "bunch-mesh", motion: "none", protection: "weak", cov: "cover1", dp: "nickel", blitz: 5, seed: 9 },
      { name: "yankee_ace_s12", book: "mcvay", personnel: "12", formation: "aceTwins", play: "yankee", motion: "none", protection: "weak", cov: "cover3", dp: "base", blitz: 4, seed: 12 },
      { name: "shallow_doubles_s14", book: "mccarthy", personnel: "11", formation: "gunDoubles", play: "shallow", motion: "none", protection: "weak", cov: "cover2", dp: "nickel", blitz: 4, seed: 14 },
      { name: "leak_tight13_s16", book: "shanahan", personnel: "13", formation: "tight13", play: "leak-shot", motion: "none", protection: "max", cov: "cover3", dp: "base", blitz: 4, seed: 16 },
    ];
    const bodiesApart = (a, b) => ((LINEMAN[a.pos] ? 0.44 : 0.30) + (LINEMAN[b.pos] ? 0.44 : 0.30)) * scale;
    const isEngagedPair = (a, b) =>
      (a.block?.engaged && a.block.rusherId === b.id) ||
      (b.block?.engaged && b.block.rusherId === a.id) ||
      a.screenBlock?.engaged === b.id ||
      b.screenBlock?.engaged === a.id;
    let combOv = 0, combSev = 0, combClip = 0, combMinD = Infinity;
    for (const tc of combCases) {
      const call = m.call.normalizeCall({ book: tc.book, personnel: tc.personnel, formation: tc.formation, dir: 1, motion: tc.motion, protection: tc.protection, play: tc.play, tempo: "normal" });
      const play = m.snap.createPlay({
        call,
        defense: { coverage: tc.cov, personnel: tc.dp, front: "four", blitz: tc.blitz, press: 0, disguise: 0, shell: null, leverage: 0 },
        sit: { down: 1, toGo: 10, los: 30, quarter: 1, clock: 900, scoreDiff: 0, ballX: 26.67, hash: 0 },
        seed: tc.seed,
        team,
        lineup: m.roster.lineupFor(team, FORMATIONS[tc.formation]),
      });
      const sep = pic.createDrawnSeparator();
      const motion = createMotion();
      const apart = createApart();
      let film = null;
      let now = 1.0;
      for (let tick = 0; tick < 1200; tick++) {
        let done = false;
        if (!film) {
          done = play.tick();
          if (done && play.run) {
            play.state.result = play.result;
            film = createRunFilm(play.state, play.run);
            done = false;
          }
        } else {
          done = film.step(1 / 60);
          if (!done) m.snap.separateRunFilm(play.state, film);
        }
        const s = play.state;
        now += 1 / 60;
        const all = [...s.offense, ...s.defense];
        const restore = sep.apply(s, { figScale: scale, dt: 1 / 60, cut: tick === 0, on3d: true });
        try {
          const presnap = s.phase === "presnap";
          const ctx = { state: s, snap: tick === 0, deadFor: 0, replay: false, huddle: false, fallers: s.phase === "dead" && s.result ? whoFalls(s) : null };
          const list = all.map((p) => ({ p, pose: motion.pose(p, ctx, now, null, null), x: p.x, y: p.y, v: null }));
          if (s.phase !== "dead") apart.update(list, scale, 1 / 60, tick === 0, !presnap);
          if (s.phase !== "presnap" && s.phase !== "dead") {
            const carrier = s.carrier || (s.ball?.state === "held" && s.qb ? s.qb.id : null);
            for (let i = 0; i < list.length; i++) {
              const a = list[i];
              if (a.p.down > 0) continue;
              for (let j = i + 1; j < list.length; j++) {
                const b = list[j];
                if (b.p.down > 0) continue;
                if (isEngagedPair(a.p, b.p)) continue;
                if ((a.p.id === carrier && b.p.side !== a.p.side) || (b.p.id === carrier && a.p.side !== b.p.side)) continue;
                const d = Math.hypot(b.x - a.x, b.y - a.y);
                const minD = bodiesApart(a.p, b.p);
                if (d < combMinD) combMinD = d;
                if (d < minD) combOv++;
                if (d < 0.7 * minD) combSev++;
                if (d < 0.5) combClip++;
              }
            }
          }
        } finally {
          restore();
        }
        if (done) break;
      }
    }
    assert.ok(combOv <= 418, `16-snap sep+createApart overlaps ${combOv} > 418`);
    assert.ok(combSev <= 63, `16-snap sep+createApart severe ${combSev} > 63`);
    assert.ok(combClip <= 10, `16-snap sep+createApart hard clips ${combClip} > 10`);
    assert.ok(combMinD >= 0.429, `16-snap sep+createApart min dist ${combMinD.toFixed(3)} < 0.429`);
  }

  // Yankee vs Cover 3 (seed sj:yankee-c3:1): secondary defender entering liveContact
  // near ball arrival must stay on its warm-start side and ease without jumping >= 1 yd.
  const yankeeCall = m.call.normalizeCall({ book: "shanahan", personnel: "21", formation: "iPro", dir: 1, motion: "none", protection: "slide", play: "yankee", tempo: "normal" });
  for (const figScale of [1.25, 1.14]) {
    const yPlay = m.snap.createPlay({
      call: yankeeCall,
      defense: { coverage: "cover3", personnel: "base", front: "four", blitz: 5, press: 0, disguise: 0, shell: null, leverage: 0 },
      sit: { down: 1, toGo: 10, los: 30, quarter: 1, clock: 900, scoreDiff: 0, ballX: 26.67, hash: 0 },
      seed: "sj:yankee-c3:1",
      team,
      lineup: m.roster.lineupFor(team, FORMATIONS.iPro),
    });
    const ySep = pic.createDrawnSeparator();
    const yPrevDrawn = new Map();
    const yPrevOff = new Map();
    let maxDrawnMove = 0;
    let maxYStepDelta = 0;
    let maxLcbAirMove = 0;
    let sawAirArrival = false;
    for (let tick = 0; tick < 800; tick++) {
      const done = yPlay.tick();
      const s = yPlay.state;
      const all = [...s.offense, ...s.defense];
      const raw = new Map();
      for (const p of all) raw.set(p.id, [p.x, p.y]);
      const restore = ySep.apply(s, { figScale, dt: 1 / 60, cut: tick === 0, on3d: true });
      if (tick > 0 && s.phase !== "presnap") {
        if (s.phase === "air" && s.t >= 5.05 && s.t <= 5.20) sawAirArrival = true;
        for (const p of all) {
          const pd = yPrevDrawn.get(p.id);
          const po = yPrevOff.get(p.id);
          const [rx, ry] = raw.get(p.id);
          const move = Math.hypot(p.x - pd[0], p.y - pd[1]);
          const sd = Math.hypot((p.x - rx) - po[0], (p.y - ry) - po[1]);
          if (move > maxDrawnMove) maxDrawnMove = move;
          if (sd > maxYStepDelta) maxYStepDelta = sd;
          if (p.id === "d_LCB" && s.phase === "air" && move > maxLcbAirMove) maxLcbAirMove = move;
        }
      }
      for (const p of all) {
        const [rx, ry] = raw.get(p.id);
        yPrevDrawn.set(p.id, [p.x, p.y]);
        yPrevOff.set(p.id, [p.x - rx, p.y - ry]);
      }
      restore();
      if (done) break;
    }
    assert.ok(sawAirArrival, `yankee-c3 (${figScale}): expected air arrival window around t=5.13s`);
    assert.ok(maxDrawnMove < 0.75, `yankee-c3 (${figScale}): max 1-frame drawn move ${maxDrawnMove.toFixed(3)} yd must stay < 0.75 yd`);
    assert.ok(maxYStepDelta <= 0.50, `yankee-c3 (${figScale}): max 1-frame separator delta ${maxYStepDelta.toFixed(3)} yd must stay <= 0.50 yd`);
    assert.ok(maxLcbAirMove < 0.35, `yankee-c3 (${figScale}): d_LCB air-phase 1-frame move ${maxLcbAirMove.toFixed(3)} yd must stay < 0.35 yd`);
  }

  // I Pro Drift 3D double-team check: RG and DT stay locked through C's slide with zero pop.
  const driftCall = m.call.normalizeCall({ book: "shanahan", personnel: "21", formation: "iPro", dir: 1, motion: "none", protection: "slide", play: "drift", tempo: "normal" });
  const driftPlay = m.snap.createPlay({
    call: driftCall,
    defense: { coverage: "cover3", personnel: "base", front: "four", blitz: 5, press: 0, disguise: 0, shell: null, leverage: 0 },
    sit: { down: 1, toGo: 10, los: 30, quarter: 1, clock: 900, scoreDiff: 0, ballX: 26.67, hash: 0 },
    seed: 11,
    team,
    lineup: m.roster.lineupFor(team, FORMATIONS.iPro),
  });
  const driftSep = pic.createDrawnSeparator();
  let cSlideFrames = 0;
  let prevRG = null;
  let prevDT = null;
  for (let tick = 0; tick < 500; tick++) {
    const done = driftPlay.tick();
    const s = driftPlay.state;
    const rg = s.byId.o_RG;
    const dt = s.byId[rg?.block?.rusherId || "d_RDT"];
    const c = s.byId.o_C;
    const rRG = [rg.x, rg.y];
    const rDT = [dt.x, dt.y];
    const restore = driftSep.apply(s, { figScale: 1.14, dt: 1 / 60, cut: tick === 0, on3d: true });
    if (s.phase !== "presnap" && s.phase !== "dead" && rg.block?.engaged && dt.rush?.phase === "engaged" && dt.rush.blockerId === rg.id) {
      const rawD = Math.hypot(rDT[0] - rRG[0], rDT[1] - rRG[1]);
      const drawnD = Math.hypot(dt.x - rg.x, dt.y - rg.y);
      if (Math.min(Math.hypot(c.x - rg.x, c.y - rg.y), Math.hypot(c.x - dt.x, c.y - dt.y)) < 1.5) {
        cSlideFrames++;
        if (rawD <= 1.15) assert.ok(drawnD <= 1.20, `iPro Drift: RG-DT opened to ${drawnD.toFixed(2)} yd while C slid (raw ${rawD.toFixed(2)})`);
      }
      if (prevRG) assert.ok(Math.hypot(rg.x - prevRG[0], rg.y - prevRG[1]) < 0.35, "iPro Drift: RG jumped during lock");
      if (prevDT) assert.ok(Math.hypot(dt.x - prevDT[0], dt.y - prevDT[1]) < 0.35, "iPro Drift: DT jumped during lock");
      prevRG = [rg.x, rg.y];
      prevDT = [dt.x, dt.y];
    }
    restore();
    if (done) break;
  }
  assert.ok(cSlideFrames >= 50, `iPro Drift: expected C slide near RG-DT for >=50 frames, got ${cSlideFrames}`);

  // Free-man inversion recovery: two unblocked men who pass each other in the sim
  // swing smoothly around to their true raw sides without sticking inverted or jumping.
  const freeSep = pic.createDrawnSeparator();
  const a = { id: "o_X", side: "O", pos: "WR", x: 26.0, y: 35.0, vx: 0, vy: 6, down: 0 };
  const b = { id: "d_CB1", side: "D", pos: "CB", x: 26.0, y: 35.6, vx: 0, vy: -6, down: 0 };
  const st = { phase: "live", los: 30, t: 1.0, offense: [a], defense: [b], byId: { o_X: a, d_CB1: b }, ball: { carrier: null } };
  let r0 = freeSep.apply(st, { figScale: 1.14, dt: 1 / 60, cut: true, on3d: true });
  let lastAx = a.x, lastAy = a.y, lastBx = b.x, lastBy = b.y;
  r0();
  let resolved = false;
  for (let f = 1; f <= 18; f++) {
    a.y += 0.10;
    b.y -= 0.10;
    st.t += 1 / 60;
    const rawDy = b.y - a.y;
    const restore = freeSep.apply(st, { figScale: 1.14, dt: 1 / 60, cut: false, on3d: true });
    const d = Math.hypot(b.x - a.x, b.y - a.y);
    assert.ok(d >= 0.55, `free crossing clipped to ${d.toFixed(2)} yd at frame ${f}`);
    assert.ok(Math.hypot(a.x - lastAx, a.y - lastAy) < 0.50, `free crossing jumped o_X at frame ${f}`);
    assert.ok(Math.hypot(b.x - lastBx, b.y - lastBy) < 0.50, `free crossing jumped d_CB1 at frame ${f}`);
    if (rawDy < -0.5 && (b.y - a.y) * rawDy > 0) resolved = true;
    lastAx = a.x; lastAy = a.y; lastBx = b.x; lastBy = b.y;
    restore();
  }
  assert.ok(resolved, "free crossing pair must flip to their true raw sides after passing");
});

test("freed edge rusher clears beaten tackle, portrait 1.75x locks stay tight, 2D Duo end eases smoothly, and 430px scorebug does not shrink", async () => {
  if (!globalThis.location) globalThis.location = { search: "" };
  const m = await modules();
  const pic = await load("hc/js/picture.js");
  const { createMotion, createApart, whoFalls } = await load("qb/js/gameday/motion.js");
  const { FORMATIONS } = m.offense;
  const team = m.roster.createTeam();

  // 1. Freed sacker arrival on Shanahan Drift (Gun Trips vs Cover 1, seed 8):
  //    hc/ leaves freed pairs to shared motion.js and keeps sacker/QB arrival offset at 0.000.
  const driftCall = m.call.normalizeCall({
    book: "shanahan",
    personnel: "11",
    formation: "gunTrips",
    dir: 1,
    motion: "none",
    protection: "slide",
    play: "drift",
    tempo: "normal",
  });
  for (const cfg of [
    { label: "nickel-pa04", dp: "nickel", blitz: 5, paBite: 0.4 },
    { label: "nickel-pa05", dp: "nickel", blitz: 5, paBite: 0.5 },
    { label: "base-b6", dp: "base", blitz: 6, paBite: null },
  ]) {
    const play = m.snap.createPlay({
      call: driftCall,
      defense: {
        coverage: "cover1",
        personnel: cfg.dp,
        front: "four",
        blitz: cfg.blitz,
        press: 0,
        disguise: 0,
        shell: null,
        leverage: 0,
        ...(cfg.paBite != null ? { paBite: cfg.paBite } : {}),
      },
      sit: { down: 1, togo: 10, los: 35, quarter: 1, clock: 900, margin: 0, ballX: 26.67, hash: 0 },
      seed: 8,
      team,
      lineup: m.roster.lineupFor(team, FORMATIONS.gunTrips),
    });
    const sep = pic.createDrawnSeparator();
    const motion = createMotion();
    const apart = createApart();
    let now = 0;
    let sawFree = false;
    let sackOff = 0;
    for (let f = 0; f < 900; f++) {
      if (!play.result) play.tick();
      now += 1 / 60;
      const s = play.state;
      const dead = s.phase === "dead";
      const presnap = s.phase === "presnap";
      const raw = new Map([...s.offense, ...s.defense].map((p) => [p.id, [p.x, p.y]]));
      const restore = sep.apply(s, { figScale: 1.14, dt: 1 / 60, cut: f === 0, on3d: true });
      try {
        const ctx = { state: s, snap: f === 0, deadFor: 0, replay: false, huddle: false, fallers: null };
        const list = [...s.offense, ...s.defense].map((p) => ({
          p,
          pose: motion.pose(p, ctx, now, null, null),
          x: p.x,
          y: p.y,
          v: null,
        }));
        if (!dead) apart.update(list, 1.14, 1 / 60, f === 0, !presnap);
        const le = list.find((it) => it.p.id === "d_LE");
        if (!presnap && !dead && le && le.p.rush && le.p.rush.phase === "free" && le.p.rush.blockerId === "o_LT") {
          sawFree = true;
        }
        if (dead && s.result && s.result.kind === "sack") {
          const qb = s.qb;
          const sacker = s.defense.reduce((best, d) => {
            const dist = Math.hypot(raw.get(d.id)[0] - raw.get(qb.id)[0], raw.get(d.id)[1] - raw.get(qb.id)[1]);
            return !best || dist < best.dist ? { id: d.id, dist } : best;
          }, null);
          const itS = list.find((it) => it.p.id === sacker.id);
          const itQ = list.find((it) => it.p.id === qb.id);
          sackOff = Math.max(
            Math.hypot(itS.x - raw.get(sacker.id)[0], itS.y - raw.get(sacker.id)[1]),
            Math.hypot(itQ.x - raw.get(qb.id)[0], itQ.y - raw.get(qb.id)[1])
          );
        }
      } finally {
        restore();
      }
      if (dead) break;
    }
    assert.ok(sawFree, `${cfg.label}: expected d_LE to beat o_LT into free phase`);
    assert.ok(sackOff <= 1e-4, `${cfg.label}: sack arrival offset ${sackOff.toFixed(4)} yd (> 0.000)`);
  }

  // 2. Portrait 3D figScale=1.75: engaged RG-RDT lock does not compound past motion.js's floor.
  {
    const play = m.snap.createPlay({
      call: driftCall,
      defense: { coverage: "cover1", personnel: "nickel", front: "four", blitz: 5, press: 0, disguise: 0, shell: null, leverage: 0, paBite: 0.4 },
      sit: { down: 1, togo: 10, los: 35, quarter: 1, clock: 900, margin: 0, ballX: 26.67, hash: 0 },
      seed: 8,
      team,
      lineup: m.roster.lineupFor(team, FORMATIONS.gunTrips),
    });
    const sep = pic.createDrawnSeparator();
    const motion = createMotion();
    const apart = createApart();
    let now = 0;
    let maxRgRdt = 0;
    let minRgRdt = Infinity;
    for (let tick = 0; tick < 900; tick++) {
      if (!play.result) play.tick();
      now += 1 / 60;
      const s = play.state;
      const dead = s.phase === "dead";
      const presnap = s.phase === "presnap";
      const restore = sep.apply(s, { figScale: 1.75, dt: 1 / 60, cut: tick === 0, on3d: true });
      try {
        const ctx = { state: s, snap: tick === 0, deadFor: 0, replay: false, huddle: false, fallers: null };
        const list = [...s.offense, ...s.defense].map((p) => ({
          p,
          pose: motion.pose(p, ctx, now, null, null),
          x: p.x,
          y: p.y,
          v: null,
        }));
        if (!dead) apart.update(list, 1.75, 1 / 60, tick === 0, !presnap);
        if (!presnap && !dead) {
          const rg = list.find((it) => it.p.id === "o_RG");
          const rdt = list.find((it) => it.p.id === "d_RDT");
          if (rg && rdt && rg.p.block?.engaged && rdt.p.rush?.phase === "engaged" && rdt.p.rush.blockerId === "o_RG") {
            const d = Math.hypot(rg.x - rdt.x, rg.y - rdt.y);
            if (d > maxRgRdt) maxRgRdt = d;
            if (d < minRgRdt) minRgRdt = d;
          }
        }
      } finally {
        restore();
      }
      if (dead) break;
    }
    assert.ok(maxRgRdt <= 1.80, `portrait 1.75x RG-RDT lock widened to ${maxRgRdt.toFixed(3)} yd (> 1.80 yd)`);
    assert.ok(minRgRdt >= 1.30, `portrait 1.75x RG-RDT lock clipped to ${minRgRdt.toFixed(3)} yd (< 1.30 yd)`);
  }

  // 3. 2D run films across all 5 books (Broadcast 1.25 + All-22 1.0, incl. Duo I-Pro s7):
  //    dead-ball spot matches last drawn live spot — <= 0.15 yd in one frame or in sum after whistle.
  {
    const { createRunFilm } = await load("qb/js/sim/run-film.js");
    const defaultForms = ["iPro", "aceTwins", "gunTrips"];
    const runCases = [{ book: "mcvay", pers: "21", form: "iPro", play: "duo", cov: "cover3", seed: 7, los: 30, name: "duo_iPro_s7" }];
    for (const b of m.install.PLAYBOOK_ORDER) {
      const inst = m.install.installFor(b);
      for (const pl of inst.plays.filter(m.install.isRun)) {
        const fms = (pl.formations?.length ? pl.formations : defaultForms).filter((f) => FORMATIONS[f]);
        for (const form of fms.slice(0, 2)) {
          const pers = FORMATIONS[form]?.personnel || "11";
          runCases.push({ book: b, pers, form, play: pl.id, cov: "cover3", seed: 7, los: 35, name: `${b}/${form}/${pl.id}/s7` });
        }
      }
    }
    assert.ok(runCases.length >= 40, `expected at least 40 run films, got ${runCases.length}`);
    const W = 1280;
    const H = 720;
    const safe = pic.resultSafeBand({ w: W, h: H, topPx: 110, resH: 220 });
    for (const figScale of [1.0, 1.25]) {
      let maxWhistle = 0;
      let maxPostSum = 0;
      let maxTotalFromLive = 0;
      let worst = "";
      for (const cfg of runCases) {
        const t = m.roster.createTeam(cfg.book);
        const runCall = m.call.normalizeCall({
          book: cfg.book,
          personnel: cfg.pers,
          formation: cfg.form,
          dir: 1,
          motion: "none",
          protection: "slide",
          play: cfg.play,
          tempo: "normal",
        });
        const play = m.snap.createPlay({
          call: runCall,
          defense: { coverage: cfg.cov, personnel: "base", front: "four", blitz: 5, press: 0, disguise: 0, shell: null, leverage: 0 },
          sit: { down: 1, togo: 10, los: cfg.los, quarter: 1, clock: 900, margin: 0, ballX: 26.67, hash: 0 },
          seed: cfg.seed,
          team: t,
          lineup: m.roster.lineupFor(t, FORMATIONS[runCall.formation]),
        });
        while (!play.result) play.tick();
        const s = play.state;
        s.result = play.result;
        const film = createRunFilm(s, play.run);
        assert.ok(film, `${cfg.name} must build a run film`);
        const sep = pic.createDrawnSeparator();
        let lastLive = null;
        let prev = null;
        let filmDone = false;
        let deadFrames = 0;
        const postSum = new Map();
        for (let tick = 0; tick < 600; tick++) {
          if (!filmDone) {
            filmDone = film.step(1 / 60);
            if (!filmDone) m.snap.separateRunFilm(s, film);
          }
          const dead = s.phase === "dead";
          const g = dead ? pic.fitResultGoal({ mode: "tv" }, s, W / H, safe, figScale, false) : null;
          const pose = g && deadFrames > 0 ? { ...g, x: g.x + deadFrames * 0.08, y: g.y + deadFrames * 0.04 } : g;
          const restore = sep.apply(s, { figScale, dt: 1 / 60, cut: tick === 0, pose, W, H, on3d: false });
          const cur = new Map([...s.offense, ...s.defense].map((p) => [p.id, [p.x, p.y]]));
          restore();
          if (!dead) {
            lastLive = cur;
            prev = cur;
          } else {
            for (const [id, [cx, cy]] of cur) {
              const [px, py] = prev.get(id);
              const mv = Math.hypot(cx - px, cy - py);
              if (deadFrames === 0) {
                if (mv > maxWhistle) {
                  maxWhistle = mv;
                  worst = `${cfg.name}:${id}@whistle`;
                }
              } else {
                const sum = (postSum.get(id) || 0) + mv;
                postSum.set(id, sum);
                if (sum > maxPostSum) maxPostSum = sum;
              }
            }
            prev = cur;
            if (++deadFrames >= 25) break;
          }
        }
        assert.equal(deadFrames, 25, `2D ${cfg.name} (${figScale}) must reach dead ball`);
        for (const [id, [cx, cy]] of prev) {
          const [lx, ly] = lastLive.get(id);
          const tot = Math.hypot(cx - lx, cy - ly);
          if (tot > maxTotalFromLive) {
            maxTotalFromLive = tot;
            worst = `${cfg.name}:${id}@sum`;
          }
        }
      }
      assert.ok(maxWhistle <= 0.15, `2D run films (${figScale}) whistle-frame jump ${maxWhistle.toFixed(3)} yd (${worst}) > 0.15 yd`);
      assert.ok(maxPostSum <= 1e-6, `2D run films (${figScale}) post-whistle slide sum ${maxPostSum.toFixed(4)} yd > 0`);
      assert.ok(maxTotalFromLive <= 0.15, `2D run films (${figScale}) total move from last live spot ${maxTotalFromLive.toFixed(3)} yd (${worst}) > 0.15 yd`);
    }

    // 3b. 2D post-whistle (+0.5 s) has 0 piles (< 0.50 yd), 0 defender label overlaps,
    //     and 0 scorebug/HUD hits across both run films and pass plays (desktop + 390px phone).
    const { createCamera, easeCamera, updateBasis } = await load("qb/js/render/camera.js");
    const { whoFalls } = await load("qb/js/gameday/motion.js");
    const boxOverlap = (a, b) => Math.min(a.x2, b.x2) > Math.max(a.x1, b.x1) && Math.min(a.y2, b.y2) > Math.max(a.y1, b.y1);
    const passCases = [];
    for (const b of m.install.PLAYBOOK_ORDER) {
      const inst = m.install.installFor(b);
      for (const pl of inst.plays.filter((p) => !m.install.isRun(p)).slice(0, 2)) {
        passCases.push({ book: b, pers: "12", form: "aceTwins", play: pl.id, cov: "cover3", seed: 7, los: 35, name: `${b}/aceTwins/${pl.id}/s7` });
      }
    }
    for (const [vW, vH] of [[1280, 720], [390, 844]]) {
      const topPx = vW < 500 ? 110 : 88;
      const obstacles = [
        { x1: 0, x2: vW, y1: 0, y2: 34 },
        { x1: 12, x2: vW - 12, y1: 38, y2: topPx },
        { x1: 12, x2: vW - 12, y1: vH - 150, y2: vH - 12 },
      ];
      const vSafe = pic.resultSafeBand({ w: vW, h: vH, topPx, resH: 150 });
      for (const figScale of [1.25, 1.0]) {
        for (const cfg of [...runCases.slice(0, 12), ...passCases]) {
          const t = m.roster.createTeam(cfg.book);
          const c = m.call.normalizeCall({
            book: cfg.book,
            personnel: cfg.pers,
            formation: cfg.form,
            dir: 1,
            motion: "none",
            protection: "slide",
            play: cfg.play,
            tempo: "normal",
          });
          const play = m.snap.createPlay({
            call: c,
            defense: { coverage: cfg.cov, personnel: "base", front: "four", blitz: 5, press: 0, disguise: 0, shell: null, leverage: 0 },
            sit: { down: 1, togo: 10, los: cfg.los, quarter: 1, clock: 900, margin: 0, ballX: 26.67, hash: 0 },
            seed: cfg.seed,
            team: t,
            lineup: m.roster.lineupFor(t, FORMATIONS[c.formation]),
          });
          const sep = pic.createDrawnSeparator();
          const cam = createCamera();
          const isRunCase = m.install.isRun(m.call.playOf(c));
          if (isRunCase) {
            while (!play.result) play.tick();
            const s = play.state;
            s.result = play.result;
            const film = createRunFilm(s, play.run);
            for (let f = 0; f < 400; f++) {
              const done = film.step(1 / 60);
              if (!done) m.snap.separateRunFilm(s, film);
              const r = sep.apply(s, { figScale, dt: 1 / 60, cut: f === 0, on3d: false });
              r();
              if (s.phase === "dead") break;
            }
          } else {
            let step = 0;
            while (!play.result && step < 480) {
              play.tick();
              const r = sep.apply(play.state, { figScale, dt: 1 / 60, cut: step === 0, on3d: false });
              r();
              step++;
            }
            play.state.result = play.result;
            play.state.phase = "dead";
          }
          const s = play.state;
          const g = pic.fitResultGoal(cam, s, vW / vH, vSafe, figScale, false);
          easeCamera(cam, g, 1 / 60, true);
          updateBasis(cam, vW, vH);
          let restore = null;
          for (let f = 0; f < 30; f++) {
            restore = sep.apply(s, { figScale, dt: 1 / 60, cut: false, pose: g, W: vW, H: vH, on3d: false });
            if (f < 29) restore();
          }
          try {
            const fall = whoFalls(s);
            const all = [...s.offense, ...s.defense];
            for (let i = 0; i < all.length; i++) {
              for (let j = i + 1; j < all.length; j++) {
                if (fall && fall.has(all[i].id) && fall.has(all[j].id)) continue;
                const d = Math.hypot(all[i].x - all[j].x, all[i].y - all[j].y);
                assert.ok(d >= 0.5, `2D dead pile on ${cfg.name} (${vW}x${vH}, fs=${figScale}): ${all[i].id}/${all[j].id} at ${d.toFixed(3)} yd`);
              }
            }
            const tags = pic.layout2dDefLabels(cam, s, { figScale, W: vW, H: vH, obstacles });
            for (let i = 0; i < tags.length; i++) {
              for (let j = i + 1; j < tags.length; j++) {
                assert.ok(!boxOverlap(tags[i].box, tags[j].box), `2D def label overlap on ${cfg.name} (${vW}x${vH}, fs=${figScale}): ${tags[i].id}/${tags[j].id}`);
              }
              for (const ob of obstacles) {
                assert.ok(!boxOverlap(tags[i].box, ob), `2D def label hit HUD on ${cfg.name} (${vW}x${vH}, fs=${figScale}): ${tags[i].id}`);
              }
            }
          } finally {
            if (restore) restore();
          }
        }
      }
    }
  }

  // 4. Narrow 360–430px gameday scorebug wraps cleanly without clipping chips off-screen.
  const css = fs.readFileSync(path.join(ROOT, "hc/styles.css"), "utf8");
  const scorebugRule = css.match(/html\[data-look="gameday"\]\s+\.hc\s+\.scorebug\s*\{([^}]+)\}/);
  assert.ok(scorebugRule, "expected gameday .hc .scorebug CSS rule");
  assert.match(scorebugRule[1], /flex-wrap\s*:\s*wrap/, "gameday .hc .scorebug must wrap onto rows instead of clipping nowrap chips");
  assert.match(scorebugRule[1], /height\s*:\s*auto/, "gameday .hc .scorebug must size height automatically for wrapped rows");
  assert.doesNotMatch(css, /html\[data-look="gameday"\]\s+\.hc\s+\.scorebug\s*\{[^}]*flex-wrap\s*:\s*nowrap/, "gameday .hc .scorebug must not force nowrap");
  const scorebugSpanRule = css.match(/html\[data-look="gameday"\]\s+\.hc\s+\.scorebug\s*>\s*span\s*\{([^}]+)\}/);
  assert.ok(scorebugSpanRule, "expected gameday .hc .scorebug > span CSS rule");
  assert.match(scorebugSpanRule[1], /flex\s*:\s*0\s+0\s+auto/, "scorebug spans must set flex: 0 0 auto");
  assert.match(scorebugSpanRule[1], /white-space\s*:\s*nowrap/, "scorebug spans must set white-space: nowrap");
});

test("buildSnap wires stopClock for two-minute pass drives and lets an open flat receiver step out of bounds", async () => {
  const m = await modules();
  const { FORMATIONS } = m.offense;
  const team = m.roster.createTeam();
  const twoMinSit = { down: 1, togo: 10, los: 40, ballX: 26.67, hash: 0, quarter: 4, clock: 55, margin: -4, us: 17, them: 21, timeouts: 0 };
  const normalSit = { down: 1, togo: 10, los: 40, ballX: 26.67, hash: 0, quarter: 1, clock: 600, margin: 0, us: 0, them: 0, timeouts: 3 };
  const passCall = m.call.normalizeCall({ book: "shanahan", personnel: "11", formation: "gunDoubles", dir: 1, motion: "none", protection: "slide", play: "slant-flat", tempo: "hurry" });
  const runCall = m.call.normalizeCall({ book: "shanahan", personnel: "11", formation: "gunDoubles", dir: 1, motion: "none", protection: "slide", play: "inside-zone", tempo: "hurry" });
  const def = { coverage: "cover3", personnel: "nickel", front: "four", blitz: 4, press: 0, disguise: 0, shell: null, leverage: 0, paBite: 0.5 };
  const lineup = m.roster.lineupFor(team, FORMATIONS.gunDoubles);

  const sPassTwoMin = m.snap.buildSnap({ call: passCall, defense: def, sit: twoMinSit, seed: 2, team, lineup });
  assert.equal(sPassTwoMin.stopClock, true, "trailing Q4 <1:00 pass play must set stopClock=true");
  const sRunTwoMin = m.snap.buildSnap({ call: runCall, defense: def, sit: twoMinSit, seed: 2, team, lineup });
  assert.equal(sRunTwoMin.stopClock, false, "run play must keep stopClock=false even in two-minute drill");
  const sTwoPt = m.snap.buildSnap({ call: passCall, defense: def, sit: { ...twoMinSit, isTwoPt: true }, seed: 2, team, lineup });
  assert.equal(sTwoPt.stopClock, false, "2-pt try must keep stopClock=false");
  const sNormal = m.snap.buildSnap({ call: passCall, defense: def, sit: normalSit, seed: 2, team, lineup });
  assert.equal(sNormal.stopClock, false, "Q1 normal drive must keep stopClock=false");

  const play = m.snap.createPlay({ call: passCall, defense: def, sit: twoMinSit, seed: 2, team, lineup });
  let catchX = null;
  let routeKey = null;
  for (let k = 0; k < 600 && !play.result; k++) {
    const prev = play.state.phase;
    play.tick();
    if (prev === "air" && play.state.phase === "yac" && play.state.carrier) {
      const rec = play.state.byId[play.state.carrier];
      catchX = rec.x;
      routeKey = rec.route?.key || rec.routeKey;
    }
  }
  assert.equal(routeKey, "flat", "two-minute slant-flat should hit the open flat outlet");
  assert.ok(catchX !== null && catchX > 0 && catchX < 160 / 3, `flat catch must be in bounds before stepping out (catchX=${catchX})`);
  assert.equal(play.result.kind, "complete", "open flat throw must complete");
  assert.equal(play.result.oob, true, "clock-stop flat receiver must step out of bounds");
});

test("2D dead-ball catch-tackle ease keeps downed tackle pairs smooth and paused separator freezes offsets verbatim", async () => {
  if (!globalThis.location) globalThis.location = { search: "" };
  const m = await modules();
  const pic = await load("hc/js/picture.js");
  const { FORMATIONS } = m.offense;
  const team = m.roster.createTeam();

  // 1. 2D catch-tackle ease: on dead pass plays, downed tackle pairs do not drift or pop apart after the whistle.
  const driftCall = m.call.normalizeCall({ book: "shanahan", personnel: "11", formation: "gunTrips", dir: 1, motion: "none", protection: "slide", play: "drift", tempo: "normal" });
  const play2d = m.snap.createPlay({
    call: driftCall,
    defense: { coverage: "cover1", personnel: "nickel", front: "four", blitz: 5, press: 0, disguise: 0, shell: null, leverage: 0, paBite: 0.4 },
    sit: { down: 1, togo: 10, los: 35, quarter: 1, clock: 900, margin: 0, ballX: 26.67, hash: 0 },
    seed: 14,
    team,
    lineup: m.roster.lineupFor(team, FORMATIONS.gunTrips),
  });
  const sep2d = pic.createDrawnSeparator();
  let prevOff2d = null;
  let maxWhistleSepDelta2d = 0;
  let postWhistleDrift2d = 0;
  for (let tick = 0; tick < 600; tick++) {
    const wasDead = play2d.state.phase === "dead";
    if (!play2d.result) play2d.tick();
    const s = play2d.state;
    const raw = new Map([...s.offense, ...s.defense].map((p) => [p.id, [p.x, p.y]]));
    const r = sep2d.apply(s, { figScale: 1.25, dt: 1 / 60, cut: tick === 0, on3d: false });
    const cur = new Map([...s.offense, ...s.defense].map((p) => [p.id, [p.x, p.y]]));
    const curOff = new Map([...s.offense, ...s.defense].map((p) => [p.id, [p.x - raw.get(p.id)[0], p.y - raw.get(p.id)[1]]]));
    r();
    if (!wasDead && s.phase === "dead" && prevOff2d) {
      for (const [id, [ox, oy]] of curOff) {
        const [pox, poy] = prevOff2d.get(id);
        const sd = Math.hypot(ox - pox, oy - poy);
        if (sd > maxWhistleSepDelta2d) maxWhistleSepDelta2d = sd;
      }
      let prevPos = cur;
      for (let f = 0; f < 30; f++) {
        const rd = sep2d.apply(s, { figScale: 1.25, dt: 1 / 60, on3d: false });
        for (const p of [...s.offense, ...s.defense]) {
          const [px, py] = prevPos.get(p.id);
          const d = Math.hypot(p.x - px, p.y - py);
          if (d > postWhistleDrift2d) postWhistleDrift2d = d;
        }
        prevPos = new Map([...s.offense, ...s.defense].map((p) => [p.id, [p.x, p.y]]));
        rd();
      }
      break;
    }
    prevOff2d = curOff;
  }
  assert.ok(maxWhistleSepDelta2d <= 0.15, `2D catch-tackle whistle separator delta ${maxWhistleSepDelta2d.toFixed(3)} yd must stay smooth`);
  assert.equal(postWhistleDrift2d, 0, `2D catch-tackle fallers must not ease apart post-whistle (got ${postWhistleDrift2d.toFixed(4)} yd)`);

  // 2. Paused separator freeze: once paused, offsets stay bit-for-bit frozen across wall-clock frames.
  const playPause = m.snap.createPlay({
    call: driftCall,
    defense: { coverage: "cover1", personnel: "nickel", front: "four", blitz: 5, press: 0, disguise: 0, shell: null, leverage: 0, paBite: 0.4 },
    sit: { down: 1, togo: 10, los: 35, quarter: 1, clock: 900, margin: 0, ballX: 26.67, hash: 0 },
    seed: 8,
    team,
    lineup: m.roster.lineupFor(team, FORMATIONS.gunTrips),
  });
  const sepPause = pic.createDrawnSeparator();
  for (let tick = 0; tick < 210 && !playPause.result; tick++) {
    playPause.tick();
    sepPause.apply(playPause.state, { figScale: 1.25, dt: 1 / 60, cut: tick === 0, on3d: true })();
  }
  const sP = playPause.state;
  const r0 = sepPause.apply(sP, { figScale: 1.25, dt: 0, paused: true, on3d: true });
  const snap0 = new Map([...sP.offense, ...sP.defense].map((p) => [p.id, [p.x, p.y]]));
  r0();
  let maxPausedDrift = 0;
  for (let f = 0; f < 25; f++) {
    const rf = sepPause.apply(sP, { figScale: 1.25, dt: f === 24 ? 0.1 : 1 / 60, paused: true, on3d: true });
    for (const p of [...sP.offense, ...sP.defense]) {
      const [x0, y0] = snap0.get(p.id);
      const d = Math.hypot(p.x - x0, p.y - y0);
      if (d > maxPausedDrift) maxPausedDrift = d;
    }
    rf();
  }
  assert.equal(maxPausedDrift, 0, `paused separator must hold drawn offsets verbatim (got drift=${maxPausedDrift})`);

  // 3. Paused camera ease: easeCamera receives dt=0 while an overlay is open so the 3D camera holds still.
  const { easePose } = await load("qb/js/gameday/rigs.js");
  const camStart = { x: 26.5, y: 20.0, z: 8.5, lx: 26.7, ly: 36.0, lz: 1.0, fov: 42 };
  const cam = { ...camStart };
  const camGoal = { x: 31.2, y: 25.4, z: 10.1, lx: 30.8, ly: 42.5, lz: 1.0, fov: 44 };
  for (let f = 0; f < 25; f++) easePose(cam, camGoal, 0, false);
  assert.deepEqual(cam, camStart, "3D camera pose must not move when dt=0 under a paused overlay");
  const picSrc = fs.readFileSync(path.join(ROOT, "hc/js/picture.js"), "utf8");
  assert.match(picSrc, /easeCamera\(cam,\s*goal,\s*paused\s*\?\s*0\s*:\s*dt,\s*snapNext\)/, "picture.js must pass paused ? 0 : dt to easeCamera");
});

test("Shovel Option flip from a clean pocket to an open man completes at least 85% at release", async () => {
  const m = await modules();
  const { FIELD_WIDTH } = await load("qb/js/sim/field.js");
  const COVS = [
    "cover0", "cover1", "cover1Blitz", "cover2", "tampa2", "twoMan", "cover3",
    "cover4", "cover6", "cover3Match", "palms", "cover1Dog", "fireZone", "simPressure",
  ];
  const sit = { down: 2, togo: 7, los: 35, ballX: FIELD_WIDTH / 2 };
  const call = m.call.normalizeCall({ book: "reid", personnel: "11", formation: "gunTrey", dir: 1, play: "shovel-option" });
  let relCleanOpen = 0;
  let relCleanComp = 0;
  let meshCleanOpen = 0;
  let meshCleanComp = 0;
  let ints = 0;
  for (let i = 0; i < 840; i++) {
    const cov = COVS[i % COVS.length];
    const defense = m.defenseAi.callDefense(m.defenseAi.createCoordinator(m.random.createRng(`shovelRule:dc:${i}`)), sit, call, m.knobs.KNOBS, { coverage: cov });
    const play = m.snap.createPlay({ call, defense, sit, seed: `shovelRule:${i}` });
    const r = m.snap.runToEnd(play);
    const ti = play.state.throwInfo;
    if (!ti || ti.throwaway) continue;
    const row = ti.readSnapshot ? ti.readSnapshot.find((x) => x.id === ti.targetId) : null;
    const sep = row ? row.sep : 0;
    if (sep < 3) continue;
    const aiP = play.ai.threw ? play.ai.threw.pressure : ti.pressure;
    if (ti.pressure === "clean") {
      relCleanOpen += 1;
      if (r.kind === "complete") relCleanComp += 1;
      if (r.kind === "int") ints += 1;
    }
    if (aiP === "clean") {
      meshCleanOpen += 1;
      if (r.kind === "complete") meshCleanComp += 1;
    }
  }
  assert.ok(relCleanOpen >= 25, `expected >= 25 clean-release open flips, got ${relCleanOpen}`);
  assert.ok(relCleanComp / relCleanOpen >= 0.85, `clean-release shovel flips: ${relCleanComp}/${relCleanOpen} (${((100 * relCleanComp) / relCleanOpen).toFixed(1)}%) < 85%`);
  assert.ok(meshCleanOpen >= 300, `expected >= 300 mesh-clean open flips, got ${meshCleanOpen}`);
  assert.ok(meshCleanComp / meshCleanOpen >= 0.78, `mesh-clean shovel flips: ${meshCleanComp}/${meshCleanOpen} (${((100 * meshCleanComp) / meshCleanOpen).toFixed(1)}%) < 78%`);
  assert.equal(ints, 0, `clean-release open shovel flips must not be intercepted (got ${ints})`);
});

test("Flea Flicker late checkdown against zone sees a waiting defender: <= 4% picked over 300 snaps", async () => {
  const m = await modules();
  const { FIELD_WIDTH } = await load("qb/js/sim/field.js");
  const ZONE_COVS = ["cover2", "tampa2", "cover3", "cover4", "cover6", "palms", "cover3Match"];
  const sit = { down: 2, togo: 7, los: 35, ballX: FIELD_WIDTH / 2 };
  const call = m.call.normalizeCall({ book: "johnson", personnel: "11", formation: "ucDoubles", dir: 1, play: "flea-flicker" });
  let checkdowns = 0;
  let checkdownComp = 0;
  let checkdownInts = 0;
  for (let i = 0; i < 300; i++) {
    const cov = ZONE_COVS[i % ZONE_COVS.length];
    const defense = m.defenseAi.callDefense(m.defenseAi.createCoordinator(m.random.createRng(`fleaE:${i}:dc`)), sit, call, m.knobs.KNOBS, { coverage: cov });
    const play = m.snap.createPlay({ call, defense, sit, seed: `fleaE:${i}` });
    const r = m.snap.runToEnd(play);
    const th = play.ai.threw;
    if (!th || !th.id) continue;
    const rec = play.state.byId[th.id];
    if (!rec || !rec.route || !rec.route.check) continue;
    checkdowns += 1;
    if (r.kind === "complete") checkdownComp += 1;
    else if (r.kind === "int") checkdownInts += 1;
  }
  assert.ok(checkdowns >= 100, `expected >= 100 Flea Flicker zone checkdowns, got ${checkdowns}`);
  assert.ok(checkdownInts <= 5, `Flea Flicker zone checkdowns intercepted ${checkdownInts} of ${checkdowns} (> 5)`);
  assert.ok(checkdownInts / checkdowns <= 0.04, `Flea Flicker zone checkdown INT rate ${checkdownInts}/${checkdowns} (${((100 * checkdownInts) / checkdowns).toFixed(2)}%) > 4%`);
  assert.ok(checkdownComp / checkdowns >= 0.55, `Flea Flicker zone checkdown completion ${checkdownComp}/${checkdowns} (${((100 * checkdownComp) / checkdowns).toFixed(1)}%) < 55%`);
});


