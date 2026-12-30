// Every play the Daily calls (qb/js/sim/daily-plays.js), in each of its
// formations: both voices have clips for its call, every surface gives it
// the same name, and it runs to the whistle. The plays are set up in spots
// the plan gives them, with no answer keys drawn. Whether the names fit the
// card's head and the audible menu is in those surfaces' own tests.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { dailyPlan, DAILY_PLAN_FROM } from "../qb/js/sim/daily-plan.js";
import { dailyPlays, dailyPlay, dailyKills, dailyPackage, dailyCoverages, dailyBookSetup, playFits, RARE_RUN_CREDIBILITY } from "../qb/js/sim/daily-plays.js";
import { createGame, buildScenario, snapSetup, startSnap, tendencies } from "../qb/js/sim/game.js";
import { createSnap, command, step, autoThrowType } from "../qb/js/sim/engine.js";
import { gradeSnap } from "../qb/js/sim/grading.js";
import { CONCEPTS, TERMINOLOGIES, fitPlayName, motionAllowed } from "../qb/js/sim/offense.js";
import { PLAYBOOKS, PLAYBOOK_ORDER } from "../qb/js/sim/playbooks.js";
import { AUDIBLE_PLAYS, CODE_BOOKS } from "../qb/js/sim/audible-codes.js";
import { createRng } from "../qb/js/sim/rng.js";
import { KNOBS } from "../qb/js/sim/knobs.js";
import { callClipGroups, qbIds } from "../qb/js/audio/lexicon.js";
import { planCall, relayId } from "../qb/js/audio/plan.js";
import { callTokens, callScript, relayTokens, CLOCK_PLANS } from "../qb/js/app/call-flow.js";
import { snapPlayName, wristbandRows } from "../qb/js/app/snap-flow.js";
import { huddleSheet } from "../qb/js/ui/qb1-sheet.js";
import { SNAP_OPTIONS } from "../qb/fp/js/options.js";
import { playDiagram, layoutCardMarkers } from "../qb/fp/js/play-card.js";
import { audibleModel, audiblePreview, conceptName } from "../qb/fp/js/hud/presnap-audibles-model.js";
import { callGroups } from "../qb/fp/js/hud/live-radio-words.js";
import { callOf } from "../qb/fp/js/menus/pause.js";
import { snapBall, BROKEN } from "./qb-sim/hud-snaps.mjs";

const manifest = JSON.parse(fs.readFileSync(new URL("../qb/audio/manifest.json", import.meta.url), "utf8"));
const has = (id) => id in manifest.clips;
const dur = (id) => manifest.clips[id].d;
const dateAt = (i) => new Date(Date.parse(`${DAILY_PLAN_FROM}T00:00:00Z`) + i * 864e5).toISOString().slice(0, 10);
const gameOf = (book, more = {}) => createGame("daily", KNOBS, { dateKey: DAILY_PLAN_FROM, playbook: book, terminology: "book", prebuilt: { scenarios: [], weather: null }, ...more });
const GAMES = Object.fromEntries(PLAYBOOK_ORDER.map((b) => [b, { qb1: gameOf(b), fp: gameOf(b, { snapOptions: { ...SNAP_OPTIONS, playerEyes: true } }) }]));

// Two calls of each play in each formation, one to either side, in the first
// spots the plan calls it or holds it in reserve.
const CALLS = [];
for (const book of PLAYBOOK_ORDER) {
  const slots = Array.from({ length: 64 }, (_, i) => dailyPlan(dateAt(i), book).slots).flat();
  for (const play of dailyPlays(book)) {
    for (const formation of play.formations) {
      const found = slots.filter((s) => [s, ...s.reserves].some((c) => c.concept === play.concept && c.formation === formation));
      if (!found.length) found.push(...slots.filter((s) => playFits(play, { ...s.situation, moment: s.moment })));
      assert.ok(found.length, `${book} ${play.name} has a spot`);
      const kills = dailyKills(book, play.concept, formation);
      [1, -1].forEach((dir, k) => {
        const slot = found[k % found.length];
        const n = CALLS.length;
        const sit = { daily: true, weather: null, ...slot.situation, moment: slot.moment, ...(play.rare ? { runCredibility: RARE_RUN_CREDIBILITY } : null) };
        const dice = createRng(`daily-plays:${book}:${play.concept}:${formation}:${k}`);
        const coverage = dice.weighted(dailyCoverages(tendencies(sit, KNOBS).calls, play, sit));
        const sc = buildScenario(dice, sit, KNOBS, { package: dailyPackage(book, { concept: play.concept, formation, kill: kills[n % kills.length] }), coverage, dir });
        CALLS.push({ book, play, formation, sc, k, n, where: `${book} ${play.name} from ${formation}` });
      });
    }
  }
  // And one call for each kill borrowed from the Daily's added plays.
  const borrowed = new Set();
  for (const slot of slots) {
    for (const { concept, formation, kill } of [slot, ...slot.reserves]) {
      if (dailyPlay(book, kill).own || borrowed.has(`${formation}:${kill}`)) continue;
      borrowed.add(`${formation}:${kill}`);
      const play = dailyPlay(book, concept);
      const n = CALLS.length;
      const sit = { daily: true, weather: null, ...slot.situation, moment: slot.moment };
      const dice = createRng(`daily-plays:${book}:${formation}:${kill}`);
      const drawn = dailyCoverages(tendencies(sit, KNOBS).calls, play, sit);
      const sc = buildScenario(dice, sit, KNOBS, { package: dailyPackage(book, { concept, formation, kill }), coverage: dice.weighted(drawn), dir: slot.dir, drawn });
      CALLS.push({ book, play, formation, sc, k: 0, n, where: `${book} ${play.name} from ${formation}, kill ${kill}` });
    }
  }
}

const token = (s, kind) => (s.call.find((t) => t.kind === kind) || {}).text || "";
const callText = (s) => s.call.map((t) => t.text).join(" | ");
// The name a concept goes by from a formation, with no motion in it.
const nameOf = (book, concept, formation) => fitPlayName((dailyPlay(book, concept) || CONCEPTS[concept]).name, { formation });
const isAdded = (book, concept) => !!dailyPlay(book, concept) && !dailyPlay(book, concept).own;
const relayOf = (s) => relayTokens(callTokens(s.call), s.snapCount).filter((t) => t.kind !== "count" && t.kind !== "break");

function spoken(s, where) {
  const coach = callClipGroups(s.call, has, { down: s.down, togo: s.togo });
  assert.deepEqual(coach.missing, [], `${where}: the coach has no clip (${callText(s)})`);
  assert.ok(coach.groups.length > 2, `${where}: the coach has a call to read`);
  assert.deepEqual(callClipGroups(relayOf(s), (id) => has(relayId(id))).missing, [], `${where}: the relay has no clip (${callText(s)})`);
}

test("the coach and the huddle relay have clips for every Daily play's call", () => {
  assert.ok(CALLS.length >= 160, `${CALLS.length} calls`);
  assert.ok(CALLS.some(({ book, sc }) => isAdded(book, sc.kill)), "a borrowed kill is among them");
  for (const book of PLAYBOOK_ORDER) {
    for (const p of dailyPlays(book)) {
      assert.deepEqual(callClipGroups(p.name, has).missing, [], `${book}: ${p.name}`);
      assert.deepEqual(callClipGroups(p.name, (id) => has(relayId(id))).missing, [], `${book}: ${p.name} relayed`);
    }
  }
  for (const { book, sc, where, k } of CALLS) {
    for (const [which, game] of Object.entries(GAMES[book])) {
      const s = startSnap(game, sc);
      spoken(s, `${where} (${which})`);
      const { duration } = planCall(callScript(callTokens(s.call)).lines, { has, dur }, { down: s.down, togo: s.togo }, () => 0.5);
      assert.ok(duration > 1 && duration < CLOCK_PLANS.standard.start - CLOCK_PLANS.standard.holdAt, `${where}: the call takes ${duration} s`);
      assert.ok(command(s, { type: "kill" }), `${where}: can be killed`);
      spoken(s, `${where} (${which}), killed`);
    }
    if (k === 0) {
      const setup = snapSetup(GAMES[book].fp, sc);
      for (const terminology of Object.keys(TERMINOLOGIES)) spoken(createSnap({ ...setup, terminology }), `${where} in ${terminology}`);
    }
  }
});

class FakeNode {
  constructor(tag, text = "") {
    Object.assign(this, { tag, textContent: text, className: "", children: [], dataset: {}, style: { setProperty() {} } });
  }
  get firstChild() { return this.children[0]; }
  setAttribute() {}
  addEventListener() {}
  append(...nodes) { for (const c of nodes) this.children.push(c instanceof FakeNode ? c : new FakeNode("#text", String(c))); }
  replaceChildren(...nodes) { this.children = []; this.append(...nodes); }
  all() { return this.children.flatMap((c) => [c, ...c.all()]); }
  text() { return this.textContent + this.children.map((c) => c.text()).join(""); }
  find(what) { return this.all().find((c) => c.tag === what || c.className === what); }
}

function withDom(run) {
  const was = [globalThis.document, globalThis.Node];
  globalThis.Node = FakeNode;
  globalThis.document = { createElement: (t) => new FakeNode(t), createTextNode: (t) => new FakeNode("#text", t) };
  try { run(); } finally { [globalThis.document, globalThis.Node] = was; }
}

test("no Daily play shares its name with another play or with a code said at the line", () => {
  const teams = /49ers|Rams|Steelers|Packers|Cowboys|Chiefs|Bears|Lions|Seahawks/;
  for (const book of PLAYBOOK_ORDER) {
    const codes = new Set([...CODE_BOOKS[book].kill, ...CODE_BOOKS[book].codes].map((w) => w.toLowerCase()));
    const names = dailyPlays(book).map((p) => p.name);
    assert.equal(new Set(names).size, names.length, `${book}: two plays share a name`);
    for (const p of dailyPlays(book)) {
      assert.ok(!teams.test(p.name) && !BROKEN.test(p.name), `${book}: ${p.name}`);
      assert.ok(!codes.has(p.name.toLowerCase()), `${book}: ${p.name} is a code`);
      if (/jet/i.test(p.name)) assert.equal(p.motion, "jet", `${book}: ${p.name} has the jet`);
      for (const formation of p.formations) {
        const menu = { book: dailyBookSetup(book, null, formation), formation };
        const said = [...new Set([p.concept, ...AUDIBLE_PLAYS, ...dailyKills(book, p.concept, formation)])].map((c) => {
          assert.equal(conceptName(menu, c), nameOf(book, c, formation), `${book} ${c} from ${formation}`);
          return conceptName(menu, c);
        });
        assert.equal(new Set(said).size, said.length, `${book} ${p.name} from ${formation}: ${said.join(", ")}`);
      }
    }
  }
});

test("every surface gives a Daily play the same name, called, killed or checked to", () => {
  let shifts = 0;
  let added = 0;
  withDom(() => {
    for (const { book, play, formation, sc, where, k, n } of CALLS) {
      const { qb1, fp } = GAMES[book];
      // The second call of a play takes a shift where the book has them.
      const shift = k && !play.motion && PLAYBOOKS[book].mechanics.includes("shiftSystem") && motionAllowed(formation, "shift");
      const setupOf = (game) => ({ ...snapSetup(game, sc), ...(shift ? { motion: { type: "shift" } } : null) });
      const kill = nameOf(book, sc.kill, formation);
      const tip = /kill to (.+)\.$/.exec(sc.tip || "");
      if (tip) assert.equal(tip[1], kill, `${where}: the coach's tip`);

      for (const [which, game] of [["qb1", qb1], ["fp", fp]]) {
        const at = `${where} (${which})`;
        const setup = setupOf(game);
        const s = createSnap(setup);
        const motion = s.motionMan ? s.motionType : null;
        if (motion === "shift") shifts++;
        const want = fitPlayName(play.name, { formation, motion, shift: motion === "shift" });
        const said = motion === "shift" ? want.replace(/^Shift\s+/i, "") : want;
        const app = { state: s, scenario: sc, game };
        const shown = (st) => (which === "qb1" ? huddleSheet({ ...app, state: st }).find("h2").text() : playDiagram(st, sc).title);

        assert.equal(snapPlayName(s, sc), want, `${at}: play name`);
        assert.equal(shown(s), want, `${at}: on screen`);
        assert.equal(token(s, "concept"), said, `${at}: the call`);
        assert.equal(token(s, "kill"), `Kill ${kill}`, `${at}: the kill in the call`);
        assert.equal(/\bshift\b/i.test(callText(s)), motion === "shift", `${at}: Shift is called only when a man shifts`);
        const tiles = wristbandRows(s, sc).rows;
        assert.equal(tiles.find((r) => r.real).name, want, `${at}: wristband`);
        assert.equal(new Set(tiles.map((r) => r.name)).size, 6, `${at}: six different wristband tiles`);

        const rows = audibleModel(s).rows;
        assert.equal(rows.length, 4, `${at}: four audibles`);
        assert.deepEqual(rows.map((r) => r.name), s.audibles.map((c) => nameOf(book, c, formation)), `${at}: audible menu`);
        for (const r of rows) assert.ok(r.code && has(qbIds.code(r.code)), `${at}: ${r.concept} has a spoken code`);

        if (which === "qb1") {
          const sheet = huddleSheet(app);
          assert.ok(sheet.find("codes-kill").text().endsWith(` flips to ${kill}`), `${at}: the codes name ${kill}`);
          assert.ok(sheet.find("small").text().endsWith(` → ${kill}`), `${at}: the folded codes name ${kill}`);
          assert.deepEqual(sheet.find("codes-list").all().filter((c) => c.tag === "li").map((c) => c.find("span").text()), rows.map((r) => r.name), `${at}: the codes list`);
          assert.equal(sheet.find("tok tok-concept").text(), said, `${at}: the sheet's call`);
          assert.doesNotMatch(sheet.all().map((c) => c.textContent).join("\n"), /undefined|NaN|\bnull\b/, at);
        } else {
          assert.equal(callOf(app).name, want, `${at}: pause menu`);
          const caption = callGroups(callScript(callTokens(s.call)).lines);
          assert.equal(caption.find((g) => g.id === "play").words[0].text, said, `${at}: radio caption`);
          assert.equal(caption.find((g) => g.id === "kill").words[0].text, kill, `${at}: radio caption's kill`);
        }

        const extra = rows.filter((r) => isAdded(book, r.concept));
        if (extra.length) added++;
        const from = extra.length ? extra : rows;
        const check = from[n % from.length];
        const checked = createSnap(setup);
        if (which === "fp") assert.equal(audiblePreview(checked, check.concept).title, check.name, `${at}: preview of ${check.name}`);
        assert.ok(command(checked, { type: "audible", concept: check.concept }), `${at}: can check`);
        assert.equal(shown(checked), check.name, `${at}: checked to ${check.name}`);
        assert.equal(token(checked, "concept"), `Audible → ${check.name}`, at);
        spoken(checked, `${at}, checked`);

        assert.ok(command(s, { type: "kill" }));
        assert.equal(shown(s), kill, `${at}: killed to ${kill}`);
        assert.equal(token(s, "concept"), `Kill → ${kill}`, at);
      }
    }
  });
  assert.ok(shifts > 10 && added > 50, `${shifts} shifts, ${added} menus with an added play`);
});

test("every Daily play fits the play card", () => {
  const apart = (a, b) => Math.abs(a.x - b.x) >= a.hw + b.hw - 0.5 || Math.abs(a.y - b.y) >= a.hh + b.hh - 0.5;
  const clean = (t, most, what) => assert.ok(typeof t === "string" && t && t === t.trim() && t.length <= most && !BROKEN.test(t), `${what}: "${t}"`);
  for (const { book, sc, where, k } of CALLS) {
    const d = playDiagram(startSnap(GAMES[book].fp, sc), sc);
    clean(d.title, 32, where);
    clean(d.formation, 28, where);
    for (const [what, v] of d.facts) clean(v, 24, `${where} ${what}`);
    const size = k ? { w: 238, h: 133 } : { w: 298, h: 167 };
    const L = layoutCardMarkers(d, size);
    const all = [...L.nodes, ...L.badges, L.qb];
    all.forEach((a, i) => {
      assert.ok(a.x - a.hw >= 0 && a.y - a.hh >= 0 && a.x + a.hw <= size.w && a.y + a.hh <= size.h, `${where}: marker inside the card`);
      assert.ok(apart(a, L.line), `${where}: marker clear of the line`);
      for (const b of all.slice(i + 1)) assert.ok(apart(a, b), `${where}: markers apart`);
    });
    assert.equal(L.badges.length, d.skills.filter((x) => x.badge && x.route.length > 1).length, `${where}: every read has its number`);
  }
});

test("every Daily play runs to the whistle and is graded", () => {
  const ran = new Set();
  let noted = 0;
  for (const { book, play, formation, sc, where, n } of CALLS) {
    if (ran.has(play)) continue;
    ran.add(play);
    const s = startSnap(GAMES[book].fp, sc);
    assert.ok(s.reads.length, `${where}: has reads`);
    // Now and then a check to an added play, so the grade has to name it.
    const check = n % 3 ? null : audibleModel(s).rows.find((r) => isAdded(book, r.concept));
    if (check) assert.ok(command(s, { type: "audible", concept: check.concept }));
    command(s, { type: "set" });
    snapBall(s);
    assert.equal(s.phase, "live", `${where}: snapped`);
    let thrown = false;
    for (let i = 0; i < 1500 && s.phase !== "dead"; i++) {
      if (!thrown && s.phase === "live" && s.t >= s.beats[0]) thrown = command(s, { type: "throw", id: s.reads[0].id, throwType: autoThrowType(s, s.byId[s.reads[0].id]) });
      step(s);
    }
    assert.equal(s.phase, "dead", `${where} never ended`);
    const g = gradeSnap(s);
    assert.ok(Number.isFinite(g.play) && Number.isFinite(s.result.yards), `${where}: graded`);
    if (check) {
      noted++;
      assert.ok(g.notes.includes(`"${check.code}" was the check to ${nameOf(book, check.concept, formation)}.`), `${where}: ${g.notes.join(" ")}`);
    }
  }
  assert.ok(noted > 5, `${noted} checks graded`);
});
