"use strict";

// The Daily's day in a page left open past midnight, and the saved progress
// and results that go with it (qb/js/app/daily-clock.js).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const ROOT = path.join(__dirname, "..");
const load = (file) => import(pathToFileURL(path.join(ROOT, "qb", file)).href);
const read = (file) => fs.readFileSync(path.join(ROOT, "qb", file), "utf8");

const DAY = "2026-12-29";
const NEXT = "2026-12-30";
const snap = (play = 0.5) => ({ concept: "Drive", coverage: "Cover 3", scenario: { down: 1, togo: 10, los: 30 }, result: { kind: "complete", yards: 8, td: false }, grade: { play, ceiling: 1.5, label: "" } });
const daily = (n = 2, dateKey = DAY, more = {}) => ({ mode: "daily", over: false, index: n, total: 5, snaps: Array.from({ length: n }, () => snap()), stats: { att: n, comp: n, yds: 8 * n, td: 0, ints: 0, sacks: 0 }, options: { dateKey, playbook: "mccarthy" }, ...more });
const memory = (init = {}) => {
  const m = new Map(Object.entries(init).map(([k, v]) => [k, JSON.stringify(v)]));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), get: (k) => JSON.parse(m.get(k) || "{}") };
};
const target = () => {
  const on = {};
  return { on, hidden: false, addEventListener: (k, f) => (on[k] = f), removeEventListener: (k) => delete on[k], fire: (k, ev = {}) => on[k] && on[k](ev) };
};

// Functions lifted out of a page's main.js and run with stand-ins.
function lift(file, names, env, head, tail) {
  const src = read(file);
  const code = names.map((re) => (src.match(re) || assert.fail(`${file} has no ${re}`))[0]).join("\n");
  return new Function(...Object.keys(env), `${head}\n${code}\nreturn ${tail};`)(...Object.values(env));
}
const fn = (name) => new RegExp(`(?:async )?function ${name}\\([^]*?\\n\\}\\n`);

test("only real dates written YYYY-MM-DD pin the day", async () => {
  const { validDateKey, createDailyClock, shiftDay } = await load("js/app/daily-clock.js");
  for (const k of [DAY, "2026-12-07", "2026-06-01", "2024-02-29", "1999-01-01"]) assert.equal(validDateKey(k), k);
  for (const k of ["", "abc", "tomorrow", "2027-1-5", "2027-02-31", "2027-13-45", "2027-02-29", "2027-00-10", " 2027-01-05", "2027-01-05T00:00", null, undefined, 20270105]) assert.equal(validDateKey(k), null, String(k));

  const warned = [];
  const now = () => new Date(2026, 11, 29, 12);
  const bad = createDailyClock({ pinned: "abc", now, warn: (t) => warned.push(t) });
  assert.deepEqual([bad.pinned, bad.today(), warned.length], [false, DAY, 1]);
  const none = createDailyClock({ pinned: "", now, warn: (t) => warned.push(t) });
  assert.deepEqual([none.pinned, none.today(), warned.length], [false, DAY, 1]);
  const held = createDailyClock({ pinned: "2026-06-01", now });
  assert.deepEqual([held.pinned, held.today()], [true, "2026-06-01"]);

  assert.equal(shiftDay("2027-01-01", -1), "2026-12-31");
  assert.equal(shiftDay("2027-03-15", -1), "2027-03-14");
  assert.equal(shiftDay("2028-02-28", 1), "2028-02-29");
});

test("the clock tells once each time the day turns", async () => {
  const { createDailyClock, WATCH_MS } = await load("js/app/daily-clock.js");
  let at = new Date(2026, 11, 29, 23, 59);
  const clock = createDailyClock({ now: () => at });
  const win = target(), doc = target();
  let tick = null, every = 0;
  const timers = { setInterval: (f, ms) => ((tick = f), (every = ms), 7), clearInterval: () => (tick = null) };
  const told = [];
  const stop = clock.watch((d, was) => told.push([d, was]), { win, doc, timers });
  assert.equal(every, WATCH_MS);
  tick();
  win.fire("focus");
  assert.deepEqual(told, []);

  at = new Date(2026, 11, 30, 0, 1);
  doc.hidden = true;
  doc.fire("visibilitychange");
  assert.deepEqual(told, [], "a hidden page waits");
  doc.hidden = false;
  doc.fire("visibilitychange");
  win.fire("focus");
  tick();
  assert.deepEqual(told, [[NEXT, DAY]]);

  at = new Date(2026, 11, 31, 9);
  win.fire("pageshow");
  at = new Date(2027, 0, 2, 9);
  tick();
  at = new Date(2027, 0, 3, 9);
  win.fire("focus");
  assert.deepEqual(told.map((t) => t[0]), [NEXT, "2026-12-31", "2027-01-02", "2027-01-03"]);
  stop();
  assert.deepEqual([Object.keys(win.on), Object.keys(doc.on), tick], [[], [], null]);

  createDailyClock({ pinned: DAY }).watch(() => assert.fail("pinned"), { win, doc, timers });
  assert.deepEqual([Object.keys(win.on), tick], [[], null]);
});

test("a stale tab keeps what other tabs saved", async () => {
  const { createDaySync } = await load("js/app/daily-clock.js");
  const store = memory({ k: { sound: true, daily: { "2026-12-27": { grade: 60, done: true } } } });
  const tab = (opts = { maps: ["daily", "dailyResume"] }) => {
    const prefs = store.get("k");
    return { prefs, ...createDaySync(prefs, "k", { ...opts, storage: () => store }) };
  };
  const a = tab(), b = tab();
  b.prefs.daily[DAY] = { grade: 80, done: true };
  b.prefs.daily[NEXT] = { grade: 50, done: false };
  b.prefs.dailyResume = { [NEXT]: { index: 1 } };
  b.save();

  a.prefs.sound = false;
  a.prefs.daily[DAY] = { grade: 40, done: true };
  a.prefs.daily["2026-12-28"] = { grade: 70, done: true };
  a.prefs.dailyResume = { [DAY]: { index: 2 } };
  a.save();
  const s = store.get("k");
  assert.equal(s.sound, false);
  assert.deepEqual(Object.keys(s.daily).sort(), ["2026-12-27", "2026-12-28", DAY, NEXT]);
  assert.equal(s.daily[DAY].grade, 80, "the first finish counts");
  assert.deepEqual(Object.keys(s.dailyResume).sort(), [DAY, NEXT]);

  const win = target();
  let heard = 0;
  b.watch(() => heard++, win);
  win.fire("storage", { key: "other" });
  win.fire("storage", { key: "k" });
  win.fire("storage", { key: "k" });
  assert.equal(heard, 1);
  assert.equal(b.prefs.daily["2026-12-28"].grade, 70);

  delete b.prefs.dailyResume[NEXT];
  b.prefs.daily[NEXT] = { grade: 55, done: true };
  b.save();
  a.save();
  assert.deepEqual(Object.keys(store.get("k").dailyResume), [DAY], "a cleared day stays cleared");
  assert.equal(store.get("k").daily[NEXT].grade, 55);

  // QB1 keeps one saved run.
  const c = tab({ slots: ["resume"] }), d = tab({ slots: ["resume"] });
  d.prefs.resume = { dateKey: DAY };
  d.save();
  c.save();
  assert.deepEqual(store.get("k").resume, { dateKey: DAY });
  delete d.prefs.resume;
  d.save();
  c.save();
  assert.equal(store.get("k").resume, undefined);

  // Unreadable storage leaves this tab's own.
  store.setItem("k", "{oops");
  assert.equal(a.pull(), false);
  a.save();
  assert.equal(store.get("k").daily[DAY].grade, 80);
  const empty = {};
  const e = createDaySync(empty, "none", { storage: () => store });
  e.save();
  assert.deepEqual(store.get("none"), {});
});

test("a saved Daily resumes only on its own draw and day", async () => {
  const { DAILY_DRAW } = await load("js/sim/game.js");
  const R = await load("fp/js/resume.js");
  const { dailyState } = await load("fp/js/menus/model.js");
  assert.ok(Number.isInteger(DAILY_DRAW) && DAILY_DRAW >= 2);

  const prefs = {};
  R.saveDailyResume(prefs, daily(2), DAY);
  const rec = prefs.dailyResume[DAY];
  assert.equal(rec.draw, DAILY_DRAW);
  assert.ok(R.savedDailyFor(prefs, DAY, "mccarthy"));
  for (const bad of [{ draw: undefined }, { draw: DAILY_DRAW + 1 }, { draw: String(DAILY_DRAW) }, { dateKey: NEXT }, { dateKey: undefined }]) {
    const odd = { ...rec, ...bad };
    const p = { dailyResume: { [DAY]: odd } };
    assert.equal(R.savedDailyFor(p, DAY, "mccarthy"), null, JSON.stringify(bad));
    assert.equal(dailyState(p, DAY, "reid").status, "new");
    const g = daily(0);
    assert.equal(R.applyDailyResume(g, odd), false);
    assert.equal(g.index, 0);
  }
  assert.equal(R.applyDailyResume(daily(0, NEXT), rec), false, "another day's game refuses it");
  assert.equal(R.applyDailyResume(daily(0), rec), true);

  const { keepDaily, keptDaily } = await load("js/ui/qb1-sheet.js");
  const kept = keepDaily(daily(2));
  assert.equal(kept.draw, DAILY_DRAW);
  assert.ok(keptDaily({ resume: kept }, DAY, "mccarthy"));
  for (const bad of [{ draw: undefined }, { draw: DAILY_DRAW + 1 }, { dateKey: NEXT }]) assert.equal(keptDaily({ resume: { ...kept, ...bad } }, DAY, "mccarthy"), null);
});

test("each day keeps its own saved Daily, and old ones are pruned", async () => {
  const R = await load("fp/js/resume.js");
  const { shiftDay } = await load("js/app/daily-clock.js");
  const prefs = {};
  R.saveDailyResume(prefs, daily(1), DAY);
  R.saveDailyResume(prefs, daily(3, "2026-12-20"), "2026-12-20");
  assert.equal(R.savedDailyFor(prefs, DAY, "mccarthy").index, 1);
  assert.equal(R.savedDailyFor(prefs, "2026-12-20", "mccarthy").index, 3);

  // A game carried past midnight is filed under its own day.
  R.saveDailyResume(prefs, daily(2), NEXT);
  assert.equal(prefs.dailyResume[NEXT], undefined);
  assert.equal(prefs.dailyResume[DAY].index, 2);
  R.saveDailyResume(prefs, daily(5, "2026-12-20", { over: true }), "2026-12-20");
  assert.deepEqual(Object.keys(prefs.dailyResume), [DAY]);

  prefs.dailyResume["2026-12-10"] = { ...prefs.dailyResume[DAY], dateKey: "2026-12-10", draw: undefined };
  for (let i = 1; i <= R.RESUME_DAYS + 2; i++) {
    R.saveDailyResume(prefs, daily(1, shiftDay("2026-06-01", i)), shiftDay("2026-06-01", i));
    R.saveDailyResume(prefs, daily(2), DAY);
  }
  const days = Object.keys(prefs.dailyResume);
  assert.equal(days.length, R.RESUME_DAYS);
  assert.ok(days.includes(DAY) && days.includes(shiftDay("2026-06-01", R.RESUME_DAYS + 2)));
  assert.ok(!days.includes("2026-06-02") && !days.includes("2026-12-10"));
});

test("days before the first Daily still get a featured situation", async () => {
  const { featuredFor, situationCards, gentle } = await load("fp/js/menus/model.js");
  const { featuredId } = await load("fp/js/menus/situations.js");
  const { dailyNumber } = await load("js/sim/game.js");
  const all = situationCards();
  for (const n of [-400, -31, -7, -1, 0, 1, 22]) {
    assert.ok(all.includes(featuredFor(all, n, false)), String(n));
    assert.ok(gentle(featuredFor(all, n, true)));
    assert.notEqual(featuredFor(all, n, false), featuredFor(all, n + 1, false));
  }
  assert.equal(featuredFor(all, 22), all[(22 * 7) % all.length]);
  assert.ok(featuredFor(all, NaN));
  const want = featuredFor(all, dailyNumber("2026-06-01")).id;
  const other = all.find((c) => c.id !== want).id;
  assert.equal(featuredId(all, { featured: other, at: other, dateKey: "2026-06-01" }), want);
});

test("leaving an earlier day's Daily says it can't be resumed", async () => {
  const { leaveAsk, gameState, pastDay } = await load("fp/js/menus/model.js");
  const g = daily(2);
  assert.equal(pastDay(g, DAY), false);
  assert.equal(pastDay(g, NEXT), true);
  assert.equal(gameState(g, null, DAY).kept, true);
  assert.equal(gameState(g, null, NEXT).kept, false);
  assert.equal(gameState(g, null, NEXT).over, "Daily No. 22");
  for (const what of ["quit", "main", "switch"]) {
    for (const more of [{}, { pending: true }, { filmed: true }]) {
      const q = leaveAsk(g, what, { dateKey: NEXT, to: "x", ...more });
      assert.equal(q.danger, true);
      assert.match(q.say, /can't come back to Daily No\. 22/);
      assert.doesNotMatch(q.say, /saved|Resume/);
    }
  }
  assert.match(leaveAsk(g, "quit", { dateKey: DAY }).say, /saved/);
  assert.match(leaveAsk(g, "restart", { dateKey: NEXT }).title, /No\. 22/);
  assert.match(leaveAsk(g, "book", { dateKey: NEXT, book: "reid" }).say, /No\. 22/);
  assert.equal(leaveAsk(daily(0), "quit", { dateKey: NEXT }).danger, false);
  assert.throws(() => leaveAsk(g, "nope", { dateKey: NEXT }));
});

test("leaving a replay of an earlier day's Daily says the finished result is safe", async () => {
  const { leaveAsk, isReplay } = await load("fp/js/menus/model.js");
  const done = { done: true, grade: 71.2 };
  const prefs = { daily: { [DAY]: done } };
  assert.equal(isReplay(daily(0), prefs), true, "known before the first snap");
  assert.equal(isReplay(daily(1, DAY, { kept: done }), {}), true);
  assert.equal(isReplay(daily(1), { daily: { [DAY]: { done: false } } }), false);
  assert.equal(isReplay(daily(1, NEXT), prefs), false);
  assert.equal(isReplay(daily(1, DAY, { mode: "situation" }), prefs), false);
  assert.equal(isReplay(null, prefs), false);
  for (const what of ["quit", "main", "switch"]) {
    for (const n of [0, 1, 3]) {
      for (const more of [{}, { pending: true }, { filmed: true }]) {
        const q = leaveAsk(daily(n), what, { dateKey: NEXT, to: "x", replay: true, ...more });
        assert.equal(q.danger, false, what);
        assert.match(q.say, /practice replay/);
        assert.match(q.say, /Daily No\. 22 is safe/);
        assert.doesNotMatch(q.say, /won't count|saved|Resume/);
        assert.equal(q.title, leaveAsk(daily(n), what, { dateKey: NEXT, to: "x" }).title);
      }
    }
  }
  assert.match(leaveAsk(daily(1, DAY, { kept: done }), "quit", { dateKey: NEXT }).say, /is safe/);
  assert.deepEqual(leaveAsk(daily(1), "quit", { dateKey: DAY, replay: true }), leaveAsk(daily(1), "quit", { dateKey: DAY }));
  assert.throws(() => leaveAsk(daily(1), "nope", { dateKey: NEXT, replay: true }));
  const calls = read("fp/js/menus/index.js").match(/leaveAsk\([^\n]*/g);
  assert.ok(calls.length && calls.every((c) => c.includes("isReplay(")), "every way out knows about replays");
});

test("the end screen leads on, and keeps the replay beside it", async () => {
  const { finalActs } = await load("fp/js/menus/model.js");
  const ids = (o) => finalActs(o).map((a) => a.id);
  assert.deepEqual(ids({}), ["situations", "again", "menu"]);
  assert.deepEqual(ids({ next: 23 }), ["daily", "situations", "again", "menu"]);
  assert.deepEqual(ids({ situations: false }), ["menu", "again"]);
  assert.equal(finalActs({ next: 23 })[0].label, "Play Daily No. 23");
  for (const o of [{}, { next: 23 }, { situations: false }]) assert.deepEqual(finalActs(o).map((a) => a.lead).indexOf(false), 1);
  const src = read("fp/js/menus/finals.js");
  assert.match(src, /first: \(\) => acts\.first,\s*go: \(\) => acts\.go\(\)/);
});

test("First Person starts a game on the one day it settled on", async () => {
  const R = await load("fp/js/resume.js");
  const noop = () => {};
  let now = DAY, land;
  const seen = { built: [], cleared: [], first: [], started: [], previews: 0 };
  const prefs = {};
  R.saveDailyResume(prefs, daily(2), DAY);
  const page = lift("fp/js/main.js", [/let dailyWarmed = false;[^]*?\nasync function newGame\([^]*?\n\}\n/, fn("resumeDaily")], {
    dailyClock: { today: () => now }, daySync: { pull: noop }, app: {}, prefs, overlayName: null,
    flow: { warmKeys: noop, buildDaily: (d) => seen.built.push(d), warmBooks: noop, currentBook: () => "mccarthy", newGame: (o) => seen.started.push(o.dateKey) },
    hasShippedForDate: noop, showPreview: () => seen.previews++, wired: { quiet: noop }, clipsDue: noop, showLoading: noop, savePrefs: noop,
    ensurePicture: () => new Promise((r) => (land = r)),
    clearDailyResume: (p, d) => (seen.cleared.push(d), R.clearDailyResume(p, d)), savedDailyFor: R.savedDailyFor,
    firstSnapFor: (v, d) => (seen.first.push(d), null), verdicts: null, verdictsIn: true, verdictsRead: null, VERDICTS_WAIT_MS: 1, snapOptions: {},
  }, `let dateKey = "${DAY}", pictureReady = true, firstFrameState, hudState;`, "{ newGame, resumeDaily, rollDay, warmDaily, pending: () => pendingResume, cold: () => (pictureReady = false) }");

  page.warmDaily();
  assert.equal(page.rollDay(), DAY);
  now = NEXT;
  assert.equal(page.rollDay(), NEXT);
  assert.deepEqual([seen.built, seen.previews], [[DAY, NEXT], 1], "the new day is warmed and drawn");

  // Pressed before midnight, under way after it.
  page.cold();
  const going = page.resumeDaily();
  now = "2026-12-31";
  page.rollDay();
  land(true);
  await going;
  assert.deepEqual([seen.cleared, seen.first, seen.started], [[NEXT], [NEXT], [NEXT]]);

  // Pressed just after midnight, before anything noticed.
  now = "2027-01-01";
  const late = page.newGame();
  land(true);
  await late;
  assert.equal(seen.started[1], "2027-01-01");

  const again = page.resumeDaily(DAY);
  land(true);
  await again;
  assert.equal(seen.started[2], DAY);
  assert.equal(page.pending().index, 2);
});

test("QB1 follows the day and offers the new one after an earlier day's game", async () => {
  const { shiftDay } = await load("js/app/daily-clock.js");
  const { dailyNumber } = await load("js/sim/game.js");
  const noop = () => {};
  let now = DAY;
  const started = [];
  const prefs = { daily: {} };
  const app = {};
  const button = (text, cls = "btn") => {
    const set = new Set(cls.split(" "));
    const b = { text, dataset: {}, classList: { toggle: (c, on) => (on ? set.add(c) : set.delete(c)), contains: (c) => set.has(c) } };
    return b;
  };
  const bar = { kids: [button("Copy result", "btn primary"), button("Play it again")], toggleAttribute: noop, querySelector: () => bar.kids.find((k) => k.dataset.nextDaily) || null, get firstElementChild() { return bar.kids[0]; }, prepend: (k) => bar.kids.unshift(k) };
  const node = { hasAttribute: () => true, querySelector: () => bar };
  const h = (tag, p) => {
    const b = { ...button(p.text, p.class), onclick: p.onclick, remove: () => bar.kids.splice(bar.kids.indexOf(b), 1) };
    b.dataset.nextDaily = p["data-next-daily"];
    return b;
  };
  const page = lift("js/main.js", [fn("rollDay"), /let resuming = null;[^]*?let resumeWait = null;/, fn("pastDays"), fn("offerNextDaily")], {
    dailyClock: { today: () => now }, daySync: { pull: noop }, activeGame: () => null, refreshPreview: noop, prefs, app, h, shiftDay, dailyNumber,
    keptDaily: () => null, currentBook: () => "mccarthy", savePrefs: noop, flow: { newGame: (o) => started.push(o.dateKey) },
  }, `let dateKey = "${DAY}";`, "{ rollDay, newGame, pastDays, offerNextDaily }");
  const shown = () => bar.kids.map((k) => (k.classList.contains("primary") ? "*" : "") + k.text).join(" / ");

  app.game = daily(5, DAY, { over: true });
  page.offerNextDaily(node);
  assert.equal(shown(), "*Copy result / Play it again");
  now = NEXT;
  assert.equal(page.pastDays()[0].key, DAY);
  page.offerNextDaily(node);
  page.offerNextDaily(node);
  assert.equal(shown(), "*Play Daily No. 23 / Copy result / Play it again");
  await bar.kids[0].onclick();
  await page.newGame({ dateKey: DAY });
  assert.deepEqual(started, [NEXT, DAY]);
  prefs.daily[NEXT] = { done: true };
  page.offerNextDaily(node);
  assert.equal(shown(), "*Copy result / Play it again");
});

test("a day finished in another tab counts as the first finish", async () => {
  const { createDaySync } = await load("js/app/daily-clock.js");
  assert.match(read("js/app/snap-flow.js"), /export function createSnapFlow\(\{[^}]*\bsyncPrefs = null\b/);
  for (const f of ["js/main.js", "fp/js/main.js"]) assert.match(read(f), /syncPrefs: daySync\.pull/);
  const store = memory({ k: { daily: {} } });
  const prefs = store.get("k");
  const sync = createDaySync(prefs, "k", { storage: () => store });
  const app = { game: daily(1) };
  const saveDaily = lift("js/app/snap-flow.js", [/function saveDaily\(\) \{[^]*?\n {2}\}\n/], {
    app, prefs, dateKey: NEXT, syncPrefs: sync.pull, savePrefs: sync.save, ui: {},
    gameGrade: () => 60, passerRating: () => 90, mark: () => "even",
  }, "", "saveDaily");
  saveDaily();
  assert.deepEqual(Object.keys(store.get("k").daily), [DAY], "saved under the game's own day");
  const theirs = { grade: 77, rating: 100, marks: [], done: true };
  store.setItem("k", JSON.stringify({ daily: { [DAY]: theirs } }));
  app.game = daily(5, DAY, { over: true });
  saveDaily();
  assert.deepEqual(app.game.kept, theirs);
  assert.deepEqual(store.get("k").daily[DAY], theirs);
});
