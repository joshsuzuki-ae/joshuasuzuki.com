// Finds the Daily snaps some tests are pinned to, and writes them to
// test-pins.json. The Dailies are redrawn whenever the engine moves the
// answer keys, so a pin can stop qualifying; its test then fails at once and
// names this command. The searches run here, not in verify.
//
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/qb-sim/find-test-pins.mjs [name ...]
//
// With no names, every pin is searched again.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createGame, snapSetup } from "../../qb/js/sim/game.js";
import { KNOBS } from "../../qb/js/sim/knobs.js";
import { analyzeSnap, callsChangePlay } from "../../qb/js/sim/oracle.js";
import { createSnap, command, step, readyToSnap, autoThrowType } from "../../qb/js/sim/engine.js";
import { gradeSnap, readWorth } from "../../qb/js/sim/grading.js";
import { SOUND_SHARE, LADDER, beatVerdict, soundBeat } from "../../qb/js/sim/read-ladder.js";
import { dailyPlan, DAILY_PLAN_FROM } from "../../qb/js/sim/daily-plan.js";
import { PLAYBOOKS, PLAYBOOK_ORDER, bookSetup } from "../../qb/js/sim/playbooks.js";
import { motionSetup } from "./pin-setups.mjs";
import { keyHasAnswer } from "../../qb/js/sim/key-answer.js";
import { COVERAGES } from "../../qb/js/sim/defense.js";

const FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), "test-pins.json");
const pins = fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, "utf8")) : {};
const december = (day) => `2026-12-${String(day).padStart(2, "0")}`;
const CALLS = { protectionCalls: true, scramble: true, fullCall: true };
const FIRST_PERSON = { ...CALLS, playerEyes: false };

// A plain key with none under the center's calls, keyed under calls that point a Mike.
function keyedUnderCalls(book, dateKey) {
  const game = createGame("daily", KNOBS, { dateKey, playbook: book, terminology: "book" });
  const fp = { ...game, options: { ...game.options, snapOptions: CALLS } };
  for (const sc of game.scenarios) {
    if (!COVERAGES[sc.coverage].pressure) continue;
    const an = analyzeSnap(snapSetup(fp, sc), { variants: 8 });
    if (an && an.calls && an.calls.mikeId) return { an, sc };
  }
  return null;
}

// Planned Dailies from the first one on, every book in turn. `wants(plan)`
// passes over a day before it is built.
function* plannedDailies(days, wants = () => true, books = PLAYBOOK_ORDER) {
  const t0 = Date.parse(`${DAILY_PLAN_FROM}T00:00:00Z`);
  for (let d = 0; d < days; d++) {
    const dateKey = new Date(t0 + d * 864e5).toISOString().slice(0, 10);
    for (const book of books) if (wants(dailyPlan(dateKey, book))) yield { book, dateKey, game: createGame("daily", KNOBS, { dateKey, playbook: book }) };
  }
}
const plainSnaps = (game) => [...game.scenarios.entries()].filter(([, sc]) => sc.analysis && sc.analysis.reads.length && !sc.analysis.inMotion && !sc.analysis.calls && !/^rpo|Screen$|shovel|fleaFlicker/.test(sc.concept));

// qb-sim.test.js playUnderCalls: the calls at the line and the key under
// them, then `play(pick)` as often as wanted.
function underCalls(game, sc, cmds) {
  const su = snapSetup(game, sc);
  const atLine = () => {
    const s = createSnap({ ...su, playClock: 20 });
    s.analysis = sc.analysis;
    command(s, { type: "set" });
    for (const cmd of cmds) command(s, cmd);
    return s;
  };
  const first = atLine();
  const made = first.callsMade.map((c) => ({ ...c }));
  let key;
  const keyed = () => (key === undefined ? (key = made.length && callsChangePlay(su, made) ? analyzeSnap({ ...su, callsMade: made }, { variants: 8 }) : sc.analysis) : key);
  const play = (pick = null) => {
    const s = atLine();
    if (made.length) Object.assign(s, { calledKey: sc.analysis, analysis: keyed(), keyCalls: made, keyUnderCalls: keyed() !== sc.analysis });
    while (s.phase === "presnap" && s.playClock > 12) step(s);
    for (let i = 0; i < 600 && s.phase === "presnap" && !readyToSnap(s); i++) step(s);
    for (let h = 0; h < s.snapCount && s.phase === "presnap"; h++) {
      command(s, { type: "hut" });
      for (let i = 0; i < 9 && s.phase === "presnap"; i++) step(s);
    }
    if (s.phase === "presnap") command(s, { type: "snap" });
    const want = pick || (s.analysis && s.analysis.reads[0] ? { id: s.analysis.reads[0].id, t: s.analysis.reads[0].idealT } : null);
    let thrown = false;
    for (let i = 0; i < 1500 && s.phase !== "dead"; i++) {
      if (want && !thrown && s.phase === "live" && s.t >= want.t) thrown = command(s, { type: "throw", id: want.id, throwType: autoThrowType(s, s.byId[want.id]) });
      step(s);
    }
    return s;
  };
  return { first, made, keyed, play };
}
const noAnswer = (an) => !!an && an.reads.length > 0 && !keyHasAnswer(an, { atTheLine: true });

const FINDERS = {
  // scripts/qb-sim.test.js "answer keys with protectionCalls: a snap the center's calls can't answer…":
  // two McVay December snaps keyed under calls and one from another book (Johnson's first).
  protectionCalls() {
    const out = [];
    const find = (book, want) => {
      for (let day = 1, n = 0; day <= 31 && n < want; day++) {
        const k = keyedUnderCalls(book, december(day));
        if (k) out.push([book, december(day), k.sc.concept]), n++;
      }
    };
    find("mcvay", 2);
    for (const book of ["johnson", "shanahan", "reid", "mccarthy"]) if (out.length < 3) find(book, 1);
    return out;
  },
  // "…the grade and the card carry the key's calls…": a McVay December snap keyed under a different
  // Mike (not the center's), with no max protect.
  differentMike() {
    for (let day = 1; day <= 31; day++) {
      const game = createGame("daily", KNOBS, { dateKey: december(day), playbook: "mcvay", terminology: "book" });
      const fp = { ...game, options: { ...game.options, snapOptions: CALLS } };
      for (const sc of game.scenarios) {
        if (!COVERAGES[sc.coverage].pressure) continue;
        const an = analyzeSnap(snapSetup(fp, sc), { variants: 8 });
        if (an && an.calls && an.calls.mikeId && an.calls.mikeId !== "d_MIKE" && !an.calls.protection) return ["mcvay", december(day), sc.concept];
      }
    }
    return null;
  },
  // "first person's Daily: every snap has a key under its options…": two Johnson Dailies with a
  // snap no call answers under first person's options.
  firstPersonKeyless() {
    const out = [];
    const dates = [
      ...Array.from({ length: 31 }, (_, i) => december(i + 1)),
      ...Array.from({ length: 31 }, (_, i) => `2027-01-${String(i + 1).padStart(2, "0")}`),
    ];
    for (const dateKey of dates) {
      if (out.length >= 2) break;
      const game = createGame("daily", KNOBS, { dateKey, playbook: "johnson", terminology: "book" });
      const fp = { ...game, options: { ...game.options, snapOptions: FIRST_PERSON } };
      if (game.scenarios.some((sc) => { const an = analyzeSnap(snapSetup(fp, sc), { variants: 8 }); return !(an && an.bestId); })) out.push(dateKey);
    }
    return out;
  },
  // scripts/qb-snap-flow.test.js "parity: …": McCarthy December days that between them have a
  // keyed snap on one, one on two and a silent one.
  parityDays() {
    const days = [];
    const kinds = new Set();
    for (let day = 1; day <= 31 && kinds.size < 3; day++) {
      const game = createGame("daily", KNOBS, { dateKey: december(day), playbook: "mccarthy", terminology: "book" });
      let adds = false;
      game.scenarios.forEach((sc, i) => {
        if (!(sc.analysis && sc.analysis.bestId)) return;
        game.index = i;
        const s = createSnap(snapSetup(game, sc));
        const k = s.silent ? "silent" : s.snapCount === 2 ? "two" : "one";
        if (!kinds.has(k)) (kinds.add(k), (adds = true));
      });
      if (adds) days.push(december(day));
    }
    return days;
  },
  // scripts/qb-sim.test.js "after an audible, the man the key under it didn't study…":
  // a Johnson December snap whose old answer isn't studied after audibling to Four Verts,
  // and throwing to him at the old answer's moment grades 0 (studied no throw).
  audibleUnstudied() {
    for (let day = 1; day <= 31; day++) {
      const dateKey = december(day);
      const game = createGame("daily", KNOBS, { dateKey, playbook: "johnson", terminology: "book" });
      for (let i = 0; i < game.scenarios.length; i++) {
        const sc = game.scenarios[i];
        if (!sc.analysis || !sc.analysis.reads.length || sc.concept === "verts") continue;
        const old = sc.analysis.reads[0];
        const su = snapSetup(game, sc);
        const s = createSnap({ ...su, playClock: 20 });
        s.analysis = sc.analysis;
        command(s, { type: "set" });
        command(s, { type: "audible", concept: "verts" });
        const made = s.callsMade.map((c) => ({ ...c }));
        const an = analyzeSnap({ ...su, callsMade: made }, { variants: 8 });
        if (an.reads.some((r) => r.id === old.id)) continue;
        s.calledKey = sc.analysis;
        s.analysis = an;
        s.keyCalls = made;
        s.keyUnderCalls = true;
        while (s.phase === "presnap" && s.playClock > 12) step(s);
        for (let k = 0; k < 600 && s.phase === "presnap" && !readyToSnap(s); k++) step(s);
        for (let h = 0; h < s.snapCount && s.phase === "presnap"; h++) {
          command(s, { type: "hut" });
          for (let k = 0; k < 9 && s.phase === "presnap"; k++) step(s);
        }
        if (s.phase === "presnap") command(s, { type: "snap" });
        let thrown = false;
        for (let k = 0; k < 2400 && s.phase !== "dead"; k++) {
          if (!thrown && s.phase === "live" && s.t >= old.idealT) thrown = command(s, { type: "throw", id: old.id, throwType: autoThrowType(s, s.byId[old.id]) });
          step(s);
        }
        if (!s.throwInfo || s.throwInfo.targetId !== old.id) continue;
        const g = gradeSnap(s);
        if (g.play === 0 && g.why === `The answer key studied no throw to ${s.byId[old.id].label}: the expected play.` && g.play <= g.ceiling) {
          return ["johnson", dateKey, i, "verts"];
        }
      }
    }
    return null;
  },
  // scripts/qb-calls.test.js "a game with its own options: a Daily snap whose key under them fails…":
  // two snaps (from different playbooks where available) whose key under first person's options
  // has a best read that fails keyHasAnswer.
  failsUnderOptions() {
    const out = [];
    for (const book of ["mcvay", "johnson", "shanahan", "reid", "mccarthy"]) {
      if (out.length >= 2) break;
      let got = 0;
      for (let day = 1; day <= 31 && got < 1; day++) {
        const dateKey = december(day);
        const daily = createGame("daily", KNOBS, { dateKey, playbook: book, terminology: "book" });
        const game = createGame("daily", KNOBS, { dateKey, playbook: book, terminology: "book", snapOptions: FIRST_PERSON, prebuilt: { scenarios: daily.scenarios.map((x) => ({ ...x, analysis: null })), weather: daily.weather } });
        for (let i = 0; i < game.scenarios.length && got < 1; i++) {
          const key = analyzeSnap({ ...snapSetup(game, game.scenarios[i]), playerEyes: false }, { variants: 8 });
          if (!keyHasAnswer(key) && key && key.bestId) {
            out.push([dateKey, book, i]);
            got++;
          }
        }
      }
    }
    return out;
  },
  // scripts/qb-sim.test.js "answer keys: the answer and each sound read worth a plus…":
  // a Shanahan Burner Post whose post is the answer and is gone a hitch late.
  laterPost() {
    for (const { book, dateKey, game } of plannedDailies(240, (plan) => plan.slots.some((s) => s.concept === "burnerPost"), ["shanahan"])) {
      const i = game.scenarios.findIndex((sc) => {
        const rd = sc.analysis && sc.analysis.reads[0];
        return sc.concept === "burnerPost" && rd && /post/i.test(rd.route) && rd.later && rd.later.value < SOUND_SHARE * rd.value;
      });
      if (i >= 0) return [book, dateKey, i];
    }
    return null;
  },
  // "a hot route that leaves no good answer…": the hot-routed man leads a key with no
  // best read, worth a plus on its own, and is the best of what was left on time and late.
  hotNoAnswer() {
    for (const { book, dateKey, game } of plannedDailies(60)) {
      for (const [i, sc] of plainSnaps(game)) {
        const id = sc.analysis.reads[0].id;
        for (const route of ["fade", "slant"]) {
          const u = underCalls(game, sc, [{ type: "hotRoute", id, route }]);
          if (!u.made.length) continue;
          const an = u.keyed();
          if (an === sc.analysis || !noAnswer(an) || an.bestId || an.reads[0].id !== id || an.reads[0].grade !== "C" || !(readWorth(sc, an.reads[0]).value > 0)) continue;
          const s = u.play();
          if (!s.throwInfo || s.throwInfo.targetId !== id) continue;
          const g = gradeSnap(s), who = s.byId[id].label;
          if (g.play !== 0 || g.why !== `No good answer with ${who} on a hot route. ${who} was the best of what was left: the expected play.` || g.release !== "The best of what was left.") continue;
          const late = gradeSnap(u.play({ id, t: an.reads[0].idealT + 0.3 }));
          if (late.play === 0 && late.release === "The best of what was left, a hair late.") return [book, dateKey, i, id, route];
        }
      }
    }
    return null;
  },
  // "the step, picked…": the answer pressed on the step before its moment and picked by a defender.
  stepPicked() {
    for (const { book, dateKey, game } of plannedDailies(120)) {
      for (const [i, sc] of plainSnaps(game)) {
        const a = sc.analysis.reads[0];
        const need = SOUND_SHARE * a.value;
        if (!a.other || a.other.t >= a.idealT || soundBeat(a, need)) continue;
        const u = underCalls(game, sc, []);
        for (let early = 0.39; early > 0.27; early -= 0.03) {
          const t = a.idealT - early;
          if (beatVerdict(u.first, a, t + 0.02, need).verdict !== "step") continue;
          const s = u.play({ id: a.id, t });
          if (s.result.kind !== "int" || !s.result.by || !s.throwInfo || s.throwInfo.targetId !== a.id) continue;
          const g = gradeSnap(s);
          if (g.checks.verdict === "step" && g.play === 0 && /^Picked by .+: the ball was out before/.test(g.notes[0]) && /^A shade early/.test(g.notes[1]) && (s.throwInfo.commandT ?? s.throwInfo.t) < a.idealT - 0.26) return [book, dateKey, i, +early.toFixed(2)];
        }
      }
    }
    return null;
  },
  // "max protect that keeps the called answer in…": three snaps under max protect. The
  // called answer kept in with a lesser answer left; kept in with none left (and a kill
  // that takes max protect too); still out with none left.
  maxProtectKept() {
    const got = [null, null, null];
    for (const { book, dateKey, game } of plannedDailies(60)) {
      for (const [i, sc] of plainSnaps(game)) {
        const a = sc.analysis.reads[0];
        const u = underCalls(game, sc, [{ type: "maxProtect" }]);
        if (!u.first.maxProtect) continue;
        const kept = u.first.byId[a.id].routeKey === "block";
        const was = readWorth(sc, a).value;
        if (kept ? (got[1] && (got[0] || was <= 0)) : got[2]) continue;
        const an = u.keyed();
        if (an === sc.analysis || !an || !an.reads.length) continue;
        const k = !kept ? 2 : noAnswer(an) ? 1 : 0;
        if (got[k] || (k === 2 && !noAnswer(an)) || (k === 0 && readWorth(sc, an.reads[0]).value >= was)) continue;
        const s = u.play();
        const g = gradeSnap(s);
        if (!g.best || !/^As called the answer was \S+ on the /.test(g.best.called || "") || !!g.best.none !== (k > 0)) continue;
        if (k === 0 && !(g.answerWorth < was)) continue;
        if (k === 1) {
          if (g.best.under !== "with max protect on") continue;
          const both = underCalls(game, sc, [{ type: "kill" }, { type: "maxProtect" }]).play();
          if (!both.maxProtect || !both.killed || !gradeSnap(both).best) continue;
        }
        got[k] = [book, dateKey, i];
        if (got.every(Boolean)) return got;
      }
    }
    return null;
  },
  // "play grades: a snap moment that changes the answer's route…": a seed and coverage
  // of Reid's All-Go Special (pin-setups.mjs) whose key throws H's seam once he is set,
  // worth more than the in-motion key's answer.
  motionSeam() {
    const book = bookSetup("reid", PLAYBOOKS.reid.plays.find((p) => p.name === "All-Go Special"));
    for (let seed = 1; seed <= 200; seed++) {
      for (const coverage of ["cover1", "cover3", "cover2", "cover1Blitz"]) {
        const su = motionSetup({ seed, coverage, knobs: KNOBS, book });
        const an = analyzeSnap(su);
        const rd = an && an.reads[0];
        if (!rd || rd.id !== "o_H" || rd.route !== "bendSeam" || rd.air < LADDER.deep || !an.inMotion || !an.inMotion.bestId) continue;
        const a = an.inMotion.reads[0];
        if (readWorth(su, rd).value > readWorth(su, a).value && readWorth(su, a).value <= 0.5) return [seed, coverage];
      }
    }
    return null;
  },
};

const names = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(FINDERS);
for (const name of names) {
  if (!FINDERS[name]) throw new Error(`no pin called ${name}: ${Object.keys(FINDERS).join(", ")}`);
  const t0 = Date.now();
  // (Read again: other finders may have run beside this one.)
  const found = FINDERS[name]();
  if (fs.existsSync(FILE)) Object.assign(pins, JSON.parse(fs.readFileSync(FILE, "utf8")));
  pins[name] = found;
  console.log(`${name}: ${JSON.stringify(pins[name])} (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
}
const line = (v) => JSON.stringify(v).replace(/","/g, '", "');
const body = Object.entries(pins).map(([k, v]) => `  "${k}": ${v && Array.isArray(v[0]) ? `[\n${v.map((x) => `    ${line(x)}`).join(",\n")}\n  ]` : line(v)}`);
fs.writeFileSync(FILE, `{\n${body.join(",\n")}\n}\n`);
console.log(`wrote ${path.relative(process.cwd(), FILE)}`);
